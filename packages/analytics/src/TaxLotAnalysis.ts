import type { Currency, InvestmentTransaction } from '@pfo/models';
import { InvestmentTransactionType } from '@pfo/models';

import {
    assertNoInterveningQuantityAction,
    resolveTradeCorrections,
    validateAndResolveCorporateActions,
} from './InvestmentLedgerAnalysis.js';
import type {
    InvestmentCorporateAction,
    InvestmentLedgerAccountRef,
    InvestmentLedgerInstrumentRef,
    InvestmentValuationObservation,
    UnappliedCorporateAction,
} from './InvestmentLedgerAnalysis.js';

/**
 * Mission 10, Workstream B — tax lots and capital gains.
 *
 * Deterministic, integer-paise tax-lot projection over the same
 * immutable ledger events and corporate-action inputs the canonical
 * FIFO engine (`analyzeInvestmentLedger`) consumes, with the same
 * event ordering (date, recordedAt, transactions before actions,
 * input order) and the same lot semantics: purchases open lots at
 * unit price, sales consume oldest-first, transfers relocate lots
 * oldest-first at existing unit costs booking no gain, splits scale
 * quantity and unit cost preserving basis, bonuses add zero-cost
 * lots, dividends are income. A consistency test pins realised
 * gain and open cost basis to the canonical engine so the two
 * cannot drift silently; this module adds lot identity, holding
 * periods, short/long-term classification and audit history, which
 * the position projection does not carry.
 *
 * Tax rules are CONFIGURABLE and VERSIONED. Nothing here asserts
 * what any jurisdiction's law is: a rule set is data supplied by
 * the caller, and the shipped default is explicitly an assumption
 * requiring owner confirmation (see
 * `ASSUMPTION_DEFAULT_TAX_RULE_SET`). Classification is therefore
 * always reported together with the rule-set id, version and
 * status that produced it.
 *
 * Money is integer paise throughout. A unit price or valuation
 * that is not a whole number of paise fails closed (named
 * transaction/instrument), never rounded — the same
 * representability discipline as the canonical engine. Fees and
 * taxes are NOT capitalised into lot cost, matching the canonical
 * cost basis; that treatment is surfaced as a report assumption.
 */

export type TaxHoldingClassification = 'short-term' | 'long-term';

export interface TaxHoldingPeriodRule {
    /**
     * Instrument type / asset-class key this rule applies to
     * (matched against the instrument reference's `assetClass`),
     * or `'*'` for the fallback rule. Exactly one `'*'` rule is
     * required so classification never falls through silently.
     */
    readonly assetClass: string;
    /**
     * A disposal is long-term when the holding period in whole
     * days is strictly greater than this threshold. The boundary
     * convention is part of the rule data, not hidden code.
     */
    readonly longTermAfterDays: number;
}

export interface TaxRuleSet {
    readonly id: string;
    readonly version: string;
    readonly jurisdiction: string;
    readonly label: string;
    /**
     * `assumption-requires-owner-confirmation` until the owner
     * confirms the rules against their actual tax position.
     * Reports must display this status next to every classified
     * figure.
     */
    readonly status: 'assumption-requires-owner-confirmation' | 'owner-confirmed';
    readonly holdingPeriods: readonly TaxHoldingPeriodRule[];
    /**
     * Acquisition date assigned to bonus shares: the bonus action
     * date, or the acquisition date of the lots that earned them.
     * Jurisdictions differ; this is rule data, labelled as an
     * assumption in every report.
     */
    readonly bonusAcquisitionDate: 'action-date' | 'original-lot-date';
    /**
     * Whether a transfer between the owner's own accounts
     * preserves each lot's acquisition date and cost (no disposal)
     * or is treated as a disposal and reacquisition. The canonical
     * ledger books no gain on transfer; `preserve` matches it.
     */
    readonly transferTreatment: 'preserve-lot-identity' | 'disposal-and-reacquisition';
}

/**
 * Shipped default rule set. These thresholds are PLACEHOLDER
 * ASSUMPTIONS for classification plumbing, not a statement of
 * Indian (or any) tax law: equity-like instruments use a 365-day
 * threshold and everything else 730 days purely so the report can
 * be exercised end to end. The owner must confirm or replace
 * them; the status field forces that disclosure in every report.
 */
export const ASSUMPTION_DEFAULT_TAX_RULE_SET: TaxRuleSet = {
    id: 'assumption-default',
    version: '1',
    jurisdiction: 'unspecified',
    label: 'Assumption defaults — NOT confirmed tax law',
    status: 'assumption-requires-owner-confirmation',
    holdingPeriods: [
        { assetClass: 'Equity', longTermAfterDays: 365 },
        { assetClass: 'MutualFund', longTermAfterDays: 365 },
        { assetClass: '*', longTermAfterDays: 730 },
    ],
    bonusAcquisitionDate: 'action-date',
    transferTreatment: 'preserve-lot-identity',
};

export interface TaxLotInstrumentRef extends InvestmentLedgerInstrumentRef {
    /** Instrument type / asset-class key for rule matching, when known. */
    readonly assetClass?: string;
}

export interface TaxLotAnalysisInput {
    readonly accounts: readonly InvestmentLedgerAccountRef[];
    readonly instruments: readonly TaxLotInstrumentRef[];
    readonly transactions: readonly InvestmentTransaction[];
    readonly valuations: readonly InvestmentValuationObservation[];
    readonly asOfDate: Date;
    readonly recordedAtCutoff?: Date;
    readonly corporateActions?: readonly InvestmentCorporateAction[];
    readonly unappliedCorporateActions?: readonly UnappliedCorporateAction[];
    /** Defaults to `ASSUMPTION_DEFAULT_TAX_RULE_SET`. */
    readonly taxRules?: TaxRuleSet;
}

export interface TaxLotHistoryEvent {
    readonly type:
        | 'acquired'
        | 'bonus-created'
        | 'rights-created'
        | 'split-adjusted'
        | 'transferred-out'
        | 'transferred-in'
        | 'partially-disposed'
        | 'disposed';
    readonly date: string;
    readonly quantityDelta: number;
    readonly unitCostPaise: number;
    /** Transaction id or corporate-action event id that caused this. */
    readonly sourceId: string;
    readonly note: string;
}

export interface TaxLot {
    readonly lotId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly assetClass: string | null;
    readonly currency: Currency;
    readonly acquisitionDate: string;
    readonly sourceTransactionId: string;
    readonly originalQuantity: number;
    readonly remainingQuantity: number;
    readonly unitCostPaise: number;
    readonly remainingCostBasisPaise: number;
    readonly history: readonly TaxLotHistoryEvent[];
}

export interface TaxDisposal {
    readonly disposalId: string;
    readonly saleTransactionId: string;
    readonly lotId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly assetClass: string | null;
    readonly currency: Currency;
    readonly acquisitionDate: string;
    readonly disposalDate: string;
    readonly holdingDays: number;
    readonly classification: TaxHoldingClassification;
    readonly quantity: number;
    readonly proceedsPaise: number;
    readonly costBasisPaise: number;
    readonly gainPaise: number;
}

export interface TaxUnrealizedLot {
    readonly lotId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly currency: Currency;
    readonly acquisitionDate: string;
    readonly holdingDays: number;
    /** Classification if disposed on the as-of date. */
    readonly classification: TaxHoldingClassification;
    readonly quantity: number;
    readonly costBasisPaise: number;
    /** Null when no usable valuation exists — never invented. */
    readonly marketValuePaise: number | null;
    readonly unrealizedGainPaise: number | null;
    readonly valuationAsOf: string | null;
}

/**
 * Gains totals for ONE currency, in that currency's minor units
 * (the `*Paise` names are the historical INR naming; no FX
 * conversion is ever performed to merge currencies).
 */
export interface TaxCurrencyGainsSummary {
    readonly currency: Currency;
    readonly realizedShortTermPaise: number;
    readonly realizedLongTermPaise: number;
    readonly unrealizedShortTermPaise: number;
    readonly unrealizedLongTermPaise: number;
    /** Open lots with no valuation: excluded from unrealized totals. */
    readonly unvaluedLotCount: number;
    readonly dividendIncomePaise: number;
}

/**
 * Headline summary. When every contributing figure is in a single
 * currency, `currency` names it and the totals are that currency's.
 * When figures span multiple currencies the totals are `null`
 * (fail closed — different currencies are never added together and
 * labelled paise); use `summaryByCurrency` on the report instead.
 * With no contributing figures, `currency` is null and totals are 0.
 */
export interface TaxGainsSummary {
    readonly currency: Currency | null;
    readonly realizedShortTermPaise: number | null;
    readonly realizedLongTermPaise: number | null;
    readonly unrealizedShortTermPaise: number | null;
    readonly unrealizedLongTermPaise: number | null;
    /** Open lots with no valuation: excluded from unrealized totals. */
    readonly unvaluedLotCount: number;
    readonly dividendIncomePaise: number | null;
}

export interface TaxLotReport {
    readonly asOfDate: string;
    readonly ruleSet: {
        readonly id: string;
        readonly version: string;
        readonly jurisdiction: string;
        readonly label: string;
        readonly status: TaxRuleSet['status'];
    };
    readonly lots: readonly TaxLot[];
    readonly disposals: readonly TaxDisposal[];
    readonly unrealized: readonly TaxUnrealizedLot[];
    readonly summary: TaxGainsSummary;
    /** Per-currency totals, sorted by currency; never FX-merged. */
    readonly summaryByCurrency: readonly TaxCurrencyGainsSummary[];
    readonly assumptions: readonly string[];
    readonly warnings: readonly string[];
}

const QUANTITY_TOLERANCE = 1e-10;
const PAISE_TOLERANCE = 1e-6;
const DAY_MS = 24 * 60 * 60 * 1000;

interface MutableLot {
    lotId: string;
    accountId: string;
    instrumentId: string;
    instrumentName: string;
    assetClass: string | null;
    currency: Currency;
    acquisitionDate: Date;
    sourceTransactionId: string;
    originalQuantity: number;
    remainingQuantity: number;
    unitCostPaise: number;
    history: TaxLotHistoryEvent[];
}

function wholePaise(rupees: number, what: string): number {
    const paise = rupees * 100;
    if (!Number.isFinite(paise) || Math.abs(paise - Math.round(paise)) > PAISE_TOLERANCE) {
        throw new RangeError(
            `${what} is not a whole number of paise (${String(rupees)} rupees); tax lots fail closed instead of rounding.`,
        );
    }
    return Math.round(paise);
}

function holdingDays(from: Date, to: Date): number {
    return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

function validateRuleSet(rules: TaxRuleSet): void {
    if (!rules.id.trim() || !rules.version.trim() || !rules.jurisdiction.trim()) {
        throw new RangeError('Tax rule set requires id, version and jurisdiction.');
    }
    const fallbacks = rules.holdingPeriods.filter((rule) => rule.assetClass === '*');
    if (fallbacks.length !== 1) {
        throw new RangeError('Tax rule set requires exactly one fallback ("*") holding-period rule.');
    }
    const seen = new Set<string>();
    for (const rule of rules.holdingPeriods) {
        if (!rule.assetClass.trim() || seen.has(rule.assetClass)) {
            throw new RangeError(`Tax holding-period rule asset class "${rule.assetClass}" is empty or duplicated.`);
        }
        seen.add(rule.assetClass);
        if (!Number.isSafeInteger(rule.longTermAfterDays) || rule.longTermAfterDays < 0) {
            throw new RangeError(
                `Tax holding-period threshold for "${rule.assetClass}" must be a non-negative whole number of days.`,
            );
        }
    }
}

function classify(rules: TaxRuleSet, assetClass: string | null, days: number): TaxHoldingClassification {
    const rule = rules.holdingPeriods.find((entry) => entry.assetClass === assetClass)
        ?? rules.holdingPeriods.find((entry) => entry.assetClass === '*');
    // validateRuleSet guarantees the fallback exists.
    return days > (rule as TaxHoldingPeriodRule).longTermAfterDays ? 'long-term' : 'short-term';
}

export function analyzeTaxLots(input: TaxLotAnalysisInput): TaxLotReport {
    const {
        accounts,
        instruments,
        transactions,
        valuations,
        asOfDate,
        recordedAtCutoff = asOfDate,
        corporateActions = [],
        unappliedCorporateActions = [],
        taxRules = ASSUMPTION_DEFAULT_TAX_RULE_SET,
    } = input;
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) {
        throw new RangeError('Tax lot analysis requires a valid as-of date.');
    }
    if (!(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Tax lot analysis requires a valid recorded-at cutoff.');
    }
    validateRuleSet(taxRules);

    const accountById = new Map(accounts.map((a) => [a.id.toString(), a] as const));
    const instrumentById = new Map(instruments.map((i) => [i.id.toString(), i] as const));
    if (accountById.size !== accounts.length || instrumentById.size !== instruments.length) {
        throw new RangeError('Tax lot analysis requires unique account and instrument ids.');
    }
    if (new Set(transactions.map((t) => t.id.toString())).size !== transactions.length) {
        throw new RangeError('Investment ledger contains duplicate transaction IDs.');
    }

    // The canonical engine's fail-closed corporate-action guards,
    // shared verbatim (kind, ratio, dividend paise, complete rights
    // evidence, known instrument/account, semantic-duplicate refusal
    // with eventId supersession preserved) so the two engines cannot
    // disagree on admissible actions.
    const effectiveCorporateActions = validateAndResolveCorporateActions(
        corporateActions, accountById, instrumentById, recordedAtCutoff,
    );
    // Trade amount corrections fold into their basis trade (shared
    // resolver with the canonical engine): no spurious disposal lot
    // or reset acquisition date from a correction event.
    const warnings: string[] = [];
    const tradeCorrections = resolveTradeCorrections(
        transactions, asOfDate, recordedAtCutoff,
    );
    for (const resolved of tradeCorrections.byBasisId.values()) {
        warnings.push(
            `Trade correction(s) ${resolved.correctionIds.join(', ')} folded into basis transaction ${resolved.basisTransactionId}: basis quantity restated to ${String(resolved.correctedQuantity)} at the basis unit price and acquisition/disposal date; no separate correction lot or disposal is booked.`,
        );
    }
    const rightsRecordQuantity = new Map<number, number>();

    // Per-position FIFO state. The cursor skips lots that can never
    // be consumed again (fully disposed, within tolerance, or
    // transferred out) and openQuantity is maintained incrementally,
    // so repeated sales/transfers are linear in the number of lots
    // touched instead of rescanning every consumed lot each time
    // (quadratic at 100k transactions; see
    // docs/operations/PERFORMANCE_AND_RELIABILITY.md).
    interface PositionState {
        lots: MutableLot[];
        cursor: number;
        openQuantity: number;
        /**
         * Tombstones for lots transferred to another account: the
         * lot object lives on in the destination position, so the
         * source entry must never be consumed or restated again.
         * Per-position (not a lot field) because the same object is
         * live in the destination. Replaces splice/indexOf removal,
         * which made repeated transfers quadratic.
         */
        transferredOut: WeakSet<MutableLot>;
    }
    const lotsByPosition = new Map<string, PositionState>();
    const allLots: MutableLot[] = [];
    const disposals: TaxDisposal[] = [];
    const dividendIncomeByCurrency = new Map<Currency, number>();
    const addDividendIncome = (currency: Currency, paise: number): void => {
        dividendIncomeByCurrency.set(currency, (dividendIncomeByCurrency.get(currency) ?? 0) + paise);
    };
    let lotSequence = 0;

    const positionState = (accountId: string, instrumentId: string): PositionState => {
        const key = `${accountId} ${instrumentId}`;
        let state = lotsByPosition.get(key);
        if (state === undefined) {
            state = { lots: [], cursor: 0, openQuantity: 0, transferredOut: new WeakSet() };
            lotsByPosition.set(key, state);
        }
        return state;
    };

    const openQuantity = (lots: readonly MutableLot[]): number =>
        lots.reduce((sum, lot) => sum + lot.remainingQuantity, 0);

    type Event =
        | { kind: 'transaction'; date: Date; recordedAt: Date; order: number; index: number; transaction: InvestmentTransaction }
        | { kind: 'action'; date: Date; recordedAt: Date; order: number; index: number; action: InvestmentCorporateAction }
        | { kind: 'rights-record'; date: Date; recordedAt: Date; order: number; index: number; action: InvestmentCorporateAction };
    const events: Event[] = [
        ...transactions.map((transaction, index) => ({
            kind: 'transaction' as const, date: transaction.date,
            recordedAt: transaction.recordedAt, order: 0, index, transaction,
        })),
        ...effectiveCorporateActions.map((action, index) => ({
            kind: 'action' as const, date: action.date,
            recordedAt: action.recordedAt, order: 1, index, action,
        })),
        // Record-date entitlement snapshot, after same-day
        // transactions and actions; sorted by record date itself.
        ...effectiveCorporateActions.flatMap((action, index) =>
            action.kind === 'rights'
                ? [{
                    kind: 'rights-record' as const,
                    date: action.recordDate as Date,
                    recordedAt: action.recordDate as Date,
                    order: 2, index, action,
                }]
                : []),
    ].sort((a, b) => a.date.getTime() - b.date.getTime()
        || a.order - b.order
        || a.recordedAt.getTime() - b.recordedAt.getTime()
        || a.index - b.index);

    const visible = (date: Date, recordedAt: Date): boolean =>
        date.getTime() <= asOfDate.getTime() && recordedAt.getTime() <= recordedAtCutoff.getTime();

    for (const event of events) {
        if (event.kind === 'rights-record') {
            if (event.action.recordedAt.getTime() <= recordedAtCutoff.getTime()
                && event.date.getTime() <= asOfDate.getTime()) {
                const recordState = positionState(
                    event.action.accountId as string, event.action.instrumentId,
                );
                rightsRecordQuantity.set(
                    event.index,
                    openQuantity(recordState.lots.filter(
                        (lot) => !recordState.transferredOut.has(lot)
                            && lot.remainingQuantity > QUANTITY_TOLERANCE,
                    )),
                );
            }
            continue;
        }
        if (event.kind === 'action') {
            const { action } = event;
            const instrument = instrumentById.get(action.instrumentId);
            if (instrument === undefined) {
                throw new RangeError(`Corporate action references unknown instrument "${action.instrumentId}".`);
            }
            if (!visible(action.date, action.recordedAt)) {continue;}
            const sourceId = action.eventId ?? `corporate-action-${String(event.index)}`;
            if (action.kind === 'rights') {
                // Ruling 3A: complete evidence only; new lot at
                // subscription cost dated allotment (action.date).
                // Entitlement is reconstructed from holdings at the
                // evidenced record date, never the allotment-date
                // open quantity (trades in between do not change it).
                assertNoInterveningQuantityAction(
                    action, effectiveCorporateActions, asOfDate, recordedAtCutoff,
                );
                const accountId = action.accountId as string;
                const state = positionState(accountId, action.instrumentId);
                const lots = state.lots;
                const recordQuantity = rightsRecordQuantity.get(event.index);
                if (recordQuantity === undefined) {
                    throw new RangeError(
                        `Rights corporate action ${sourceId} has no record-date holdings snapshot; entitlement is not evidenced and is refused rather than measured at allotment.`,
                    );
                }
                const entitlement = recordQuantity * (action.ratio as number);
                if (Math.abs(entitlement - Math.round(entitlement)) > 1e-6) {
                    throw new RangeError(`Rights corporate action ${sourceId} entitlement is not a whole number of shares; refused without rounding.`);
                }
                const exercised = action.exercisedQuantity as number;
                const renounced = action.renouncedQuantity ?? 0;
                if (!Number.isSafeInteger(exercised) || exercised < 0
                    || !Number.isSafeInteger(action.subscriptionPriceMinorUnits)
                    || (action.subscriptionPriceMinorUnits as number) <= 0
                    || exercised + renounced > Math.round(entitlement)) {
                    throw new RangeError(`Rights corporate action ${sourceId} exercised plus renounced exceeds evidenced entitlement or evidence is incomplete; refused.`);
                }
                if (exercised > 0) {
                    const lot: MutableLot = {
                        lotId: `${sourceId}#rights-${String(++lotSequence)}`,
                        accountId,
                        instrumentId: action.instrumentId,
                        instrumentName: instrument.name,
                        assetClass: instrument.assetClass ?? null,
                        currency: instrument.currency,
                        acquisitionDate: action.date,
                        sourceTransactionId: sourceId,
                        originalQuantity: exercised,
                        remainingQuantity: exercised,
                        unitCostPaise: action.subscriptionPriceMinorUnits as number,
                        history: [{
                            type: 'rights-created',
                            date: action.date.toISOString(),
                            quantityDelta: exercised,
                            unitCostPaise: action.subscriptionPriceMinorUnits as number,
                            sourceId,
                            note: `Rights exercised ${String(exercised)} of ${String(Math.round(entitlement))} entitled (record-date holdings ${String(recordQuantity)} at ${(action.recordDate as Date).toISOString()}) at subscription price; lapsed ${String(Math.round(entitlement) - exercised - renounced)} carries no invented value.`,
                        }],
                    };
                    lots.push(lot);
                    state.openQuantity += exercised;
                    allLots.push(lot);
                }
                if (renounced > 0) {
                    warnings.push(`Rights ${sourceId}: renounced ${String(renounced)} entitlement for evidenced proceeds ${String(action.renouncedProceedsMinorUnits ?? 0)} paise; proceeds are disclosed, not treated as a lot disposal.`);
                }
                continue;
            }
            for (const state of lotsByPosition.values()) {
                const affected = state.lots.filter(
                    (lot) => !state.transferredOut.has(lot) && lot.instrumentId === action.instrumentId && lot.remainingQuantity > QUANTITY_TOLERANCE,
                );
                if (affected.length === 0) {continue;}
                if (action.kind === 'dividend') {
                    const perShare = action.amountPerShareMinorUnits as number;
                    const qty = openQuantity(affected);
                    const credit = qty * perShare;
                    if (Math.abs(credit - Math.round(credit)) > PAISE_TOLERANCE) {
                        throw new RangeError(
                            `Dividend corporate action ${sourceId} credit is not a whole number of paise; refused.`,
                        );
                    }
                    addDividendIncome(instrument.currency, Math.round(credit));
                } else if (action.kind === 'split') {
                    const ratio = action.ratio as number;
                    // Two-phase: validate every lot before mutating any.
                    for (const lot of affected) {
                        const newQty = lot.remainingQuantity * ratio;
                        const newUnit = lot.unitCostPaise / ratio;
                        if (Math.abs(newQty - Math.round(newQty)) > 1e-6
                            || Math.abs(newUnit - Math.round(newUnit)) > PAISE_TOLERANCE) {
                            throw new RangeError(
                                `Split corporate action ${sourceId} does not restate lot ${lot.lotId} to whole shares and whole paise; refused without rounding.`,
                            );
                        }
                    }
                    for (const lot of affected) {
                        const before = lot.remainingQuantity;
                        lot.remainingQuantity = Math.round(before * ratio);
                        state.openQuantity += lot.remainingQuantity - before;
                        lot.originalQuantity = Math.round(lot.originalQuantity * ratio);
                        lot.unitCostPaise = Math.round(lot.unitCostPaise / ratio);
                        lot.history.push({
                            type: 'split-adjusted',
                            date: action.date.toISOString(),
                            quantityDelta: lot.remainingQuantity - before,
                            unitCostPaise: lot.unitCostPaise,
                            sourceId,
                            note: `Split ratio ${String(ratio)}: quantity and unit cost restated, cost basis preserved.`,
                        });
                    }
                } else {
                    // Bonus: zero-cost lot per account position. The
                    // upfront kind check already refused unknown kinds;
                    // re-check widened to string so an untrusted caller
                    // can never reach the bonus branch by fall-through.
                    const kind: string = action.kind;
                    if (kind !== 'bonus') {
                        throw new RangeError(
                            `Corporate action kind must be 'split', 'bonus', 'dividend' or 'rights'.`,
                        );
                    }
                    const ratio = action.ratio as number;
                    const byAccount = new Map<string, MutableLot[]>();
                    for (const lot of affected) {
                        const list = byAccount.get(lot.accountId) ?? [];
                        list.push(lot);
                        byAccount.set(lot.accountId, list);
                    }
                    for (const [accountId, accountLots] of byAccount) {
                        const bonusQty = openQuantity(accountLots) * ratio;
                        if (Math.abs(bonusQty - Math.round(bonusQty)) > 1e-6) {
                            throw new RangeError(
                                `Bonus corporate action ${sourceId} entitlement is not a whole number of shares; refused without rounding.`,
                            );
                        }
                        const earliest = accountLots.reduce(
                            (min, lot) => (lot.acquisitionDate < min ? lot.acquisitionDate : min),
                            accountLots[0]?.acquisitionDate as Date,
                        );
                        const lot: MutableLot = {
                            lotId: `${sourceId}#bonus-${String(++lotSequence)}`,
                            accountId,
                            instrumentId: action.instrumentId,
                            instrumentName: instrument.name,
                            assetClass: instrument.assetClass ?? null,
                            currency: instrument.currency,
                            acquisitionDate: taxRules.bonusAcquisitionDate === 'original-lot-date'
                                ? earliest
                                : action.date,
                            sourceTransactionId: sourceId,
                            originalQuantity: Math.round(bonusQty),
                            remainingQuantity: Math.round(bonusQty),
                            unitCostPaise: 0,
                            history: [{
                                type: 'bonus-created',
                                date: action.date.toISOString(),
                                quantityDelta: Math.round(bonusQty),
                                unitCostPaise: 0,
                                sourceId,
                                note: `Bonus ratio ${String(ratio)} at zero cost; acquisition date per rule set (${taxRules.bonusAcquisitionDate}).`,
                            }],
                        };
                        const bonusState = positionState(accountId, action.instrumentId);
                        bonusState.lots.push(lot);
                        bonusState.openQuantity += Math.round(bonusQty);
                        allLots.push(lot);
                    }
                }
            }
            continue;
        }

        const { transaction } = event;
        const account = accountById.get(transaction.accountId);
        if (account === undefined) {
            throw new RangeError(`Investment transaction references unknown account "${transaction.accountId}".`);
        }
        if (transaction.type === InvestmentTransactionType.Deposit
            || transaction.type === InvestmentTransactionType.Withdrawal) {
            continue;
        }
        const instrument = instrumentById.get(transaction.instrumentId);
        if (instrument === undefined) {
            throw new RangeError(`Investment transaction references unknown instrument "${transaction.instrumentId}".`);
        }
        if (account.currency !== instrument.currency || transaction.currency !== instrument.currency) {
            throw new RangeError('Investment account, instrument and transaction currencies must match; FX conversion is not performed.');
        }
        if (!visible(transaction.date, transaction.recordedAt)) {continue;}
        if (tradeCorrections.correctionTransactionIds.has(transaction.id.toString())) {
            continue;
        }
        const corrected = tradeCorrections.byBasisId.get(transaction.id.toString());

        const state = positionState(transaction.accountId, transaction.instrumentId);
        const lots = state.lots;
        const txId = transaction.id.toString();
        switch (transaction.type) {
            case InvestmentTransactionType.Purchase: {
                const quantity = corrected?.correctedQuantity ?? transaction.quantity ?? 0;
                if (quantity <= QUANTITY_TOLERANCE) {break;}
                const unitCostPaise = wholePaise(
                    (transaction.unitPrice as { amount: number }).amount,
                    `Purchase ${txId} unit price`,
                );
                const lot: MutableLot = {
                    lotId: `${txId}#lot`,
                    accountId: transaction.accountId,
                    instrumentId: transaction.instrumentId,
                    instrumentName: instrument.name,
                    assetClass: instrument.assetClass ?? null,
                    currency: instrument.currency,
                    acquisitionDate: transaction.date,
                    sourceTransactionId: txId,
                    originalQuantity: quantity,
                    remainingQuantity: quantity,
                    unitCostPaise,
                    history: [{
                        type: 'acquired',
                        date: transaction.date.toISOString(),
                        quantityDelta: quantity,
                        unitCostPaise,
                        sourceId: txId,
                        note: corrected === undefined
                            ? 'Acquired by purchase at unit price; fees/taxes not capitalised (canonical cost basis).'
                            : `Acquired by purchase at unit price, quantity restated by correction(s) ${corrected.correctionIds.join(', ')} folded into this basis lot; fees/taxes not capitalised (canonical cost basis).`,
                    }],
                };
                lots.push(lot);
                state.openQuantity += quantity;
                allLots.push(lot);
                break;
            }
            case InvestmentTransactionType.Sale: {
                let remaining = corrected?.correctedQuantity ?? transaction.quantity ?? 0;
                if (remaining <= QUANTITY_TOLERANCE) {break;}
                const saleUnitPaise = wholePaise(
                    (transaction.unitPrice as { amount: number }).amount,
                    `Sale ${txId} unit price`,
                );
                if (state.openQuantity + QUANTITY_TOLERANCE < remaining) {
                    throw new RangeError(
                        `Sale ${txId} quantity ${String(remaining)} exceeds open quantity ${String(state.openQuantity)} for instrument "${transaction.instrumentId}"; oversold positions fail closed.`,
                    );
                }
                const saleQuantity = remaining;
                while (state.cursor < lots.length && remaining > QUANTITY_TOLERANCE) {
                    const lot = lots[state.cursor] as MutableLot;
                    if (state.transferredOut.has(lot) || lot.remainingQuantity <= QUANTITY_TOLERANCE) {state.cursor += 1; continue;}
                    const slice = Math.min(lot.remainingQuantity, remaining);
                    const proceeds = slice * saleUnitPaise;
                    const cost = slice * lot.unitCostPaise;
                    if (Math.abs(proceeds - Math.round(proceeds)) > PAISE_TOLERANCE
                        || Math.abs(cost - Math.round(cost)) > PAISE_TOLERANCE) {
                        throw new RangeError(
                            `Sale ${txId} slice of lot ${lot.lotId} is not a whole number of paise; refused without rounding.`,
                        );
                    }
                    const days = holdingDays(lot.acquisitionDate, transaction.date);
                    disposals.push({
                        disposalId: `${txId}#${lot.lotId}`,
                        saleTransactionId: txId,
                        lotId: lot.lotId,
                        accountId: transaction.accountId,
                        instrumentId: transaction.instrumentId,
                        instrumentName: instrument.name,
                        assetClass: instrument.assetClass ?? null,
                        currency: instrument.currency,
                        acquisitionDate: lot.acquisitionDate.toISOString(),
                        disposalDate: transaction.date.toISOString(),
                        holdingDays: days,
                        classification: classify(taxRules, instrument.assetClass ?? null, days),
                        quantity: slice,
                        proceedsPaise: Math.round(proceeds),
                        costBasisPaise: Math.round(cost),
                        gainPaise: Math.round(proceeds) - Math.round(cost),
                    });
                    lot.remainingQuantity -= slice;
                    remaining -= slice;
                    lot.history.push({
                        type: lot.remainingQuantity <= QUANTITY_TOLERANCE ? 'disposed' : 'partially-disposed',
                        date: transaction.date.toISOString(),
                        quantityDelta: -slice,
                        unitCostPaise: lot.unitCostPaise,
                        sourceId: txId,
                        note: corrected === undefined
                                ? `FIFO disposal of ${String(slice)} units; holding ${String(days)} days.`
                                : `FIFO disposal of ${String(slice)} units (basis quantity restated by correction(s) ${corrected.correctionIds.join(', ')}); holding ${String(days)} days.`,
                    });
                    if (lot.remainingQuantity <= QUANTITY_TOLERANCE) {state.cursor += 1;}
                }
                state.openQuantity -= saleQuantity - remaining;
                break;
            }
            case InvestmentTransactionType.Transfer: {
                let remaining = transaction.quantity as number;
                const destinationId = transaction.destinationAccountId as string;
                const destinationAccount = accountById.get(destinationId);
                if (destinationAccount === undefined) {
                    throw new RangeError(`Investment transfer references unknown destination account "${destinationId}".`);
                }
                if (destinationAccount.currency !== transaction.currency) {
                    throw new RangeError('Investment transfer source and destination accounts must share a currency; FX conversion is not performed.');
                }
                if (state.openQuantity + QUANTITY_TOLERANCE < remaining) {
                    throw new RangeError(`Transfer ${txId} exceeds open quantity; refused.`);
                }
                const transferQuantity = remaining;
                const destinationState = positionState(destinationId, transaction.instrumentId);
                const destinationLots = destinationState.lots;
                while (state.cursor < lots.length && remaining > QUANTITY_TOLERANCE) {
                    const lot = lots[state.cursor] as MutableLot;
                    if (state.transferredOut.has(lot) || lot.remainingQuantity <= QUANTITY_TOLERANCE) {state.cursor += 1; continue;}
                    const slice = Math.min(lot.remainingQuantity, remaining);
                    const wholeLot = slice >= lot.remainingQuantity - QUANTITY_TOLERANCE;
                    lot.history.push({
                        type: 'transferred-out',
                        date: transaction.date.toISOString(),
                        quantityDelta: -slice,
                        unitCostPaise: lot.unitCostPaise,
                        sourceId: txId,
                        note: `Transferred to account ${destinationId}; treatment per rule set (${taxRules.transferTreatment}).`,
                    });
                    if (wholeLot && taxRules.transferTreatment === 'disposal-and-reacquisition') {
                        // No market price exists on a transfer, so the
                        // deemed disposal is at cost (zero gain) and
                        // the holding period restarts at transfer.
                        lot.acquisitionDate = transaction.date;
                    }
                    if (wholeLot) {
                        lot.accountId = destinationId;
                        state.transferredOut.add(lot);
                        destinationLots.push(lot);
                        destinationState.openQuantity += slice;
                        state.cursor += 1;
                        lot.history.push({
                            type: 'transferred-in',
                            date: transaction.date.toISOString(),
                            quantityDelta: slice,
                            unitCostPaise: lot.unitCostPaise,
                            sourceId: txId,
                            note: 'Lot identity, acquisition date and cost preserved across transfer.',
                        });
                    } else {
                        lot.remainingQuantity -= slice;
                        const moved: MutableLot = {
                            ...lot,
                            acquisitionDate: taxRules.transferTreatment === 'disposal-and-reacquisition'
                                ? transaction.date
                                : lot.acquisitionDate,
                            lotId: `${lot.lotId}#transfer-${String(++lotSequence)}`,
                            accountId: destinationId,
                            originalQuantity: slice,
                            remainingQuantity: slice,
                            history: [...lot.history, {
                                type: 'transferred-in',
                                date: transaction.date.toISOString(),
                                quantityDelta: slice,
                                unitCostPaise: lot.unitCostPaise,
                                sourceId: txId,
                                note: 'Split from source lot on partial transfer; acquisition date and cost preserved.',
                            }],
                        };
                        destinationLots.push(moved);
                        destinationState.openQuantity += slice;
                        allLots.push(moved);
                    }
                    remaining -= slice;
                }
                state.openQuantity -= transferQuantity - remaining;
                break;
            }
            case InvestmentTransactionType.Dividend:
                addDividendIncome(instrument.currency, wholePaise(transaction.cashAmount.amount, `Dividend ${txId} amount`));
                break;
            case InvestmentTransactionType.Interest:
            case InvestmentTransactionType.Fee:
            case InvestmentTransactionType.Tax:
                break;
            default: {
                const exhaustive: never = transaction.type;
                throw new RangeError(`Unsupported investment transaction type: ${String(exhaustive)}`);
            }
        }
    }

    for (const unapplied of unappliedCorporateActions) {
        warnings.push(
            `Unmodelled corporate action ${unapplied.type} (${unapplied.eventId}) on instrument ${unapplied.instrumentId} effective ${unapplied.effectiveAt} was not applied to tax lots: ${unapplied.reason} Gains for this instrument may be misstated until its economics are modelled or reviewed.`,
        );
    }

    // Latest usable valuation per instrument.
    const valuationByInstrument = new Map<string, InvestmentValuationObservation>();
    for (const valuation of valuations) {
        const valuedInstrument = instrumentById.get(valuation.instrumentId);
        if (valuedInstrument === undefined) {
            throw new RangeError(`Valuation references unknown instrument "${valuation.instrumentId}".`);
        }
        const price: unknown = valuation.price;
        if (price === null || typeof price !== 'object'
            || !Number.isFinite((price as { amount?: unknown }).amount)
            || (price as { amount: number }).amount < 0) {
            throw new RangeError('Investment valuation price must be a non-negative finite Money value.');
        }
        if (valuation.price.currency !== valuedInstrument.currency) {
            throw new RangeError('Investment valuation currency must match the instrument currency.');
        }
        if (!(valuation.asOf instanceof Date) || !Number.isFinite(valuation.asOf.getTime())
            || !(valuation.recordedAt instanceof Date) || !Number.isFinite(valuation.recordedAt.getTime())) {
            throw new RangeError('Investment valuation dates must be valid.');
        }
        if (!visible(valuation.asOf, valuation.recordedAt)) {continue;}
        const existing = valuationByInstrument.get(valuation.instrumentId);
        if (existing === undefined
            || valuation.asOf.getTime() > existing.asOf.getTime()
            || (valuation.asOf.getTime() === existing.asOf.getTime()
                && valuation.recordedAt.getTime() >= existing.recordedAt.getTime())) {
            valuationByInstrument.set(valuation.instrumentId, valuation);
        }
    }

    const openLots = allLots.filter((lot) => lot.remainingQuantity > QUANTITY_TOLERANCE);
    const unrealized: TaxUnrealizedLot[] = openLots.map((lot) => {
        const valuation = valuationByInstrument.get(lot.instrumentId);
        const days = holdingDays(lot.acquisitionDate, asOfDate);
        const costBasisPaise = Math.round(lot.remainingQuantity * lot.unitCostPaise);
        if (valuation === undefined) {
            return {
                lotId: lot.lotId, accountId: lot.accountId, instrumentId: lot.instrumentId,
                instrumentName: lot.instrumentName, currency: lot.currency,
                acquisitionDate: lot.acquisitionDate.toISOString(),
                holdingDays: days, classification: classify(taxRules, lot.assetClass, days),
                quantity: lot.remainingQuantity, costBasisPaise,
                marketValuePaise: null, unrealizedGainPaise: null, valuationAsOf: null,
            };
        }
        const pricePaise = wholePaise(valuation.price.amount, `Valuation for instrument ${lot.instrumentId}`);
        const marketValue = lot.remainingQuantity * pricePaise;
        if (Math.abs(marketValue - Math.round(marketValue)) > PAISE_TOLERANCE) {
            throw new RangeError(`Valuation of lot ${lot.lotId} is not a whole number of paise; refused.`);
        }
        return {
            lotId: lot.lotId, accountId: lot.accountId, instrumentId: lot.instrumentId,
            instrumentName: lot.instrumentName, currency: lot.currency,
            acquisitionDate: lot.acquisitionDate.toISOString(),
            holdingDays: days, classification: classify(taxRules, lot.assetClass, days),
            quantity: lot.remainingQuantity, costBasisPaise,
            marketValuePaise: Math.round(marketValue),
            unrealizedGainPaise: Math.round(marketValue) - costBasisPaise,
            valuationAsOf: valuation.asOf.toISOString(),
        };
    });

    const unvalued = unrealized.filter((entry) => entry.unrealizedGainPaise === null);
    if (unvalued.length > 0) {
        warnings.push(
            `${String(unvalued.length)} open lot(s) have no usable valuation as of ${asOfDate.toISOString()}; their unrealized gain is unavailable and excluded from totals, never estimated.`,
        );
    }
    if (taxRules.status !== 'owner-confirmed') {
        warnings.push(
            `Tax rule set "${taxRules.id}" v${taxRules.version} is an assumption requiring owner confirmation; short/long-term classification must not be filed from this report until the owner confirms the rules.`,
        );
    }

    const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
    const summaryCurrencies = new Set<Currency>([
        ...disposals.map((d) => d.currency),
        ...unrealized.map((u) => u.currency),
        ...dividendIncomeByCurrency.keys(),
    ]);
    const summaryByCurrency: TaxCurrencyGainsSummary[] = [...summaryCurrencies]
        .sort((a, b) => a.localeCompare(b))
        .map((currency) => ({
            currency,
            realizedShortTermPaise: sum(disposals.filter((d) => d.currency === currency && d.classification === 'short-term').map((d) => d.gainPaise)),
            realizedLongTermPaise: sum(disposals.filter((d) => d.currency === currency && d.classification === 'long-term').map((d) => d.gainPaise)),
            unrealizedShortTermPaise: sum(unrealized.filter((u) => u.currency === currency && u.classification === 'short-term').map((u) => u.unrealizedGainPaise ?? 0)),
            unrealizedLongTermPaise: sum(unrealized.filter((u) => u.currency === currency && u.classification === 'long-term').map((u) => u.unrealizedGainPaise ?? 0)),
            unvaluedLotCount: unvalued.filter((u) => u.currency === currency).length,
            dividendIncomePaise: dividendIncomeByCurrency.get(currency) ?? 0,
        }));
    if (summaryByCurrency.length > 1) {
        warnings.push(
            `Tax figures span ${summaryByCurrency.map((entry) => entry.currency).join(', ')}; totals are reported per currency in summaryByCurrency and are never added together or converted (no FX rate is assumed).`,
        );
    }
    const onlySummary = summaryByCurrency.length === 1 ? summaryByCurrency[0] : undefined;
    const summary: TaxGainsSummary = summaryByCurrency.length === 0
        ? {
            currency: null, realizedShortTermPaise: 0, realizedLongTermPaise: 0,
            unrealizedShortTermPaise: 0, unrealizedLongTermPaise: 0,
            unvaluedLotCount: 0, dividendIncomePaise: 0,
        }
        : onlySummary !== undefined
            ? { ...onlySummary }
            : {
                currency: null, realizedShortTermPaise: null, realizedLongTermPaise: null,
                unrealizedShortTermPaise: null, unrealizedLongTermPaise: null,
                unvaluedLotCount: unvalued.length, dividendIncomePaise: null,
            };
    return {
        asOfDate: asOfDate.toISOString(),
        ruleSet: {
            id: taxRules.id, version: taxRules.version, jurisdiction: taxRules.jurisdiction,
            label: taxRules.label, status: taxRules.status,
        },
        lots: allLots.map((lot) => ({
            lotId: lot.lotId, accountId: lot.accountId, instrumentId: lot.instrumentId,
            instrumentName: lot.instrumentName, assetClass: lot.assetClass, currency: lot.currency,
            acquisitionDate: lot.acquisitionDate.toISOString(),
            sourceTransactionId: lot.sourceTransactionId,
            originalQuantity: lot.originalQuantity, remainingQuantity: lot.remainingQuantity,
            unitCostPaise: lot.unitCostPaise,
            remainingCostBasisPaise: Math.round(lot.remainingQuantity * lot.unitCostPaise),
            history: lot.history,
        })),
        disposals,
        unrealized,
        summary,
        summaryByCurrency,
        assumptions: [
            `FIFO lot relief, matching the canonical ledger projection.`,
            `Fees and taxes are not capitalised into lot cost basis (canonical treatment).`,
            `Bonus shares carry zero cost; acquisition date rule: ${taxRules.bonusAcquisitionDate}.`,
            `Transfers between own accounts: ${taxRules.transferTreatment}.`,
            `Holding period is whole days from acquisition date to disposal/as-of date; long-term when strictly greater than the rule threshold for the instrument asset class.`,
            `Trade amount corrections fold into their basis trade at the basis price/date; correction events book no separate lot or disposal.`,
            `Rights entitlement is measured from holdings at the evidenced record date; exercised shares are a subscription-cost lot dated allotment.`,
            `No indexation, grandfathering, loss carry-forward, or tax-rate computation is performed; this report classifies gains only.`,
        ],
        warnings,
    };
}
