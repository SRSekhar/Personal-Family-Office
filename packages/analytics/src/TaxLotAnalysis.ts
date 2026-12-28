import type { Currency, InvestmentTransaction } from '@pfo/models';
import { InvestmentTransactionType } from '@pfo/models';

import {
    allocateBonusQuantityProRata,
    assertNoInterveningQuantityAction,
    BONUS_DATE_INHERITANCE_ASSUMPTION,
    BONUS_ZERO_COST_BASIS_DISCLOSURE,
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
 * sub-lots split pro-rata across the lots open at the action date
 * (each inheriting its source lot's acquisition date under the
 * shipped default; ruling 3A, labelled assumption pending tax-rule
 * confirmation under deferred ruling 4C), dividends are income.
 * A consistency test pins realised gain and open cost basis to
 * the canonical engine so the two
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
     * Acquisition date assigned to bonus shares. `original-lot-date`
     * (ruling 3A, the shipped default): the bonus quantity is split
     * pro-rata across the lots open at the action date and each
     * bonus sub-lot inherits its source lot's acquisition date, so
     * holding periods run from the inherited date; a fractional
     * per-lot allocation is ambiguous and fails closed.
     * `action-date`: one zero-cost lot dated the bonus action date.
     * Jurisdictions differ; this is rule data, and the inheritance
     * treatment is labelled an accounting assumption pending
     * tax-rule confirmation (ruling 4C deferred) in every report
     * that applies it. The zero cost itself is owner-confirmed
     * (ruling 2A) under either setting.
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
    // v2: bonus acquisition date defaults to pro-rata original-lot
    // inheritance (ruling 3A) instead of the action date.
    version: '2',
    jurisdiction: 'unspecified',
    label: 'Assumption defaults — NOT confirmed tax law',
    status: 'assumption-requires-owner-confirmation',
    holdingPeriods: [
        { assetClass: 'Equity', longTermAfterDays: 365 },
        { assetClass: 'MutualFund', longTermAfterDays: 365 },
        { assetClass: '*', longTermAfterDays: 730 },
    ],
    bonusAcquisitionDate: 'original-lot-date',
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
    /** Stored corporate-action evidence id, when the source carries one. */
    readonly evidenceId?: string;
    /** Split only: remaining quantity before/after restatement. */
    readonly quantityBefore?: number;
    readonly quantityAfter?: number;
    /** Split only: unit cost before restatement (after is unitCostPaise). */
    readonly unitCostPaiseBefore?: number;
    /**
     * Bonus/rights only: holdings quantity the entitlement was
     * measured from (bonus: open quantity at the action date;
     * rights: open quantity at the evidenced record date).
     */
    readonly basisQuantity?: number;
    /** Transfer only: the other account in the relocation. */
    readonly counterpartyAccountId?: string;
}

export type TaxLotSourceKind = 'purchase' | 'bonus' | 'rights' | 'transfer-split';

export interface TaxLot {
    readonly lotId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly assetClass: string | null;
    readonly currency: Currency;
    readonly acquisitionDate: string;
    readonly sourceTransactionId: string;
    /** How this lot came to exist; corporate-action lots name their event. */
    readonly sourceKind: TaxLotSourceKind;
    /** Stored evidence id for bonus/rights lots; null for purchases. */
    readonly evidenceId: string | null;
    /**
     * Source lot this lot was derived from, when any: for a lot
     * split off by a partial transfer, the lot whose history in
     * this report carries the acquisition and any corporate-action
     * adjustments (this lot's own history then reconciles —
     * quantity deltas sum to remainingQuantity — instead of
     * replaying the parent's full-quantity events); for a bonus
     * sub-lot under pro-rata date inheritance (ruling 3A), the open
     * lot whose quantity earned this sub-lot and whose acquisition
     * date it inherits. Null for purchases, rights lots and
     * action-date bonus lots.
     */
    readonly parentLotId: string | null;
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
    /** Rule threshold applied: long-term iff holdingDays exceeds this. */
    readonly longTermAfterDays: number;
    readonly quantity: number;
    readonly unitProceedsPaise: number;
    readonly unitCostPaise: number;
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
    /** Rule threshold applied: long-term iff holdingDays exceeds this. */
    readonly longTermAfterDays: number;
    readonly quantity: number;
    readonly unitCostPaise: number;
    readonly costBasisPaise: number;
    /** Null when no usable valuation exists — never invented. */
    readonly marketValuePaise: number | null;
    readonly unrealizedGainPaise: number | null;
    readonly valuationAsOf: string | null;
    readonly valuationUnitPricePaise: number | null;
    readonly valuationSourceName: string | null;
    readonly valuationSourceType: 'manual' | 'provider' | null;
}

/**
 * One dividend income figure drilled to its source. Corporate-action
 * dividends carry the shares held and evidenced amount per share;
 * ledger Dividend transactions carry only their cash amount, so
 * quantity/per-share are null rather than reconstructed. The
 * events sum exactly to the summary dividend income per currency.
 */
export interface TaxDividendEvent {
    readonly sourceKind: 'ledger-transaction' | 'corporate-action';
    /** Transaction id or corporate-action event id. */
    readonly sourceId: string;
    readonly evidenceId: string | null;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly currency: Currency;
    readonly date: string;
    readonly quantity: number | null;
    readonly amountPerSharePaise: number | null;
    readonly amountPaise: number;
}

/**
 * One applied rights issue drilled to its evidence, including an
 * issue that was entirely lapsed or only renounced (no lot is
 * created then, but the figure must not vanish). Exercised +
 * renounced + lapsed reconciles to the record-date entitlement;
 * lapsed carries no invented value and renunciation proceeds are
 * reported separately, never netted into gains or classified —
 * their tax treatment is unconfirmed (see rule-set status).
 */
export interface TaxRightsEvent {
    readonly eventId: string;
    readonly evidenceId: string | null;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly currency: Currency;
    readonly recordDate: string;
    readonly allotmentDate: string;
    readonly recordQuantity: number;
    readonly ratio: number;
    readonly entitlementQuantity: number;
    readonly exercisedQuantity: number;
    readonly renouncedQuantity: number;
    readonly lapsedQuantity: number;
    readonly subscriptionPricePaise: number;
    readonly subscriptionCostPaise: number;
    readonly renouncedProceedsPaise: number;
    /** Lot created by exercise; null when nothing was exercised. */
    readonly lotId: string | null;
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
    /** Evidenced renunciation proceeds; not a gain classification. */
    readonly rightsRenunciationProceedsPaise: number;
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
    /** Evidenced renunciation proceeds; not a gain classification. */
    readonly rightsRenunciationProceedsPaise: number | null;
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
    /** Drilldown for summary dividend income, in timeline order. */
    readonly dividendEvents: readonly TaxDividendEvent[];
    /** Drilldown for every applied rights issue, in timeline order. */
    readonly rightsEvents: readonly TaxRightsEvent[];
    readonly summary: TaxGainsSummary;
    /** Per-currency totals, sorted by currency; never FX-merged. */
    readonly summaryByCurrency: readonly TaxCurrencyGainsSummary[];
    /**
     * Labelled disclosures that are NOT assumptions — currently the
     * owner-confirmed bonus zero-cost basis rule (ruling 2A). Kept
     * out of `assumptions` so a confirmed rule is never presented
     * as an unconfirmed assumption.
     */
    readonly disclosures: readonly string[];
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
    sourceKind: TaxLotSourceKind;
    evidenceId: string | null;
    parentLotId: string | null;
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
    // JS/dashboard callers can supply values outside the TypeScript unions.
    // Reject unknown assumptions before projecting any lots.
    const status: string = rules.status;
    if (status !== 'assumption-requires-owner-confirmation' && status !== 'owner-confirmed') {
        throw new RangeError("Tax rule set status must be 'assumption-requires-owner-confirmation' or 'owner-confirmed'.");
    }
    const transferTreatment: string = rules.transferTreatment;
    if (transferTreatment !== 'preserve-lot-identity' && transferTreatment !== 'disposal-and-reacquisition') {
        throw new RangeError("Tax rule set transferTreatment must be 'preserve-lot-identity' or 'disposal-and-reacquisition'.");
    }
    const bonusAcquisitionDate: string = rules.bonusAcquisitionDate;
    if (bonusAcquisitionDate !== 'action-date' && bonusAcquisitionDate !== 'original-lot-date') {
        throw new RangeError(
            `Tax rule set bonusAcquisitionDate must be 'action-date' or 'original-lot-date'; got "${bonusAcquisitionDate}".`,
        );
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

function classifyWithThreshold(
    rules: TaxRuleSet, assetClass: string | null, days: number,
): { classification: TaxHoldingClassification; longTermAfterDays: number } {
    const rule = rules.holdingPeriods.find((entry) => entry.assetClass === assetClass)
        ?? rules.holdingPeriods.find((entry) => entry.assetClass === '*');
    // validateRuleSet guarantees the fallback exists.
    const longTermAfterDays = (rule as TaxHoldingPeriodRule).longTermAfterDays;
    return {
        classification: days > longTermAfterDays ? 'long-term' : 'short-term',
        longTermAfterDays,
    };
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
        accountId: string;
        instrumentId: string;
        lots: MutableLot[];
        cursor: number;
        openQuantity: number;
    }
    const lotsByPosition = new Map<string, PositionState>();
    const allLots: MutableLot[] = [];
    const disposals: TaxDisposal[] = [];
    const dividendEvents: TaxDividendEvent[] = [];
    const rightsEvents: TaxRightsEvent[] = [];
    const dividendIncomeByCurrency = new Map<Currency, number>();
    const addDividendIncome = (currency: Currency, paise: number): void => {
        dividendIncomeByCurrency.set(currency, (dividendIncomeByCurrency.get(currency) ?? 0) + paise);
    };
    let lotSequence = 0;
    // Set when a bonus is applied under pro-rata date inheritance,
    // so the report warnings label the assumption (ruling 4C
    // deferred) exactly when it affected the figures.
    let bonusDateInheritanceApplied = false;

    const positionState = (accountId: string, instrumentId: string): PositionState => {
        const key = JSON.stringify([accountId, instrumentId]);
        let state = lotsByPosition.get(key);
        if (state === undefined) {
            state = { accountId, instrumentId, lots: [], cursor: 0, openQuantity: 0 };
            lotsByPosition.set(key, state);
        }
        return state;
    };

    // Whole-lot moves retire a FIFO entry, not the lot identity. A
    // returning lot is active only at its newly appended index.
    const activeLots = (state: PositionState): MutableLot[] =>
        state.lots.filter((lot, index) => index >= state.cursor && lot.remainingQuantity > QUANTITY_TOLERANCE);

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
                    openQuantity(activeLots(recordState)),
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
                let rightsLotId: string | null = null;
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
                        sourceKind: 'rights',
                        evidenceId: action.evidenceId ?? null,
                        parentLotId: null,
                        originalQuantity: exercised,
                        remainingQuantity: exercised,
                        unitCostPaise: action.subscriptionPriceMinorUnits as number,
                        history: [{
                            type: 'rights-created',
                            date: action.date.toISOString(),
                            quantityDelta: exercised,
                            unitCostPaise: action.subscriptionPriceMinorUnits as number,
                            sourceId,
                            ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                            basisQuantity: recordQuantity,
                            note: `Rights exercised ${String(exercised)} of ${String(Math.round(entitlement))} entitled (record-date holdings ${String(recordQuantity)} at ${(action.recordDate as Date).toISOString()}) at subscription price; lapsed ${String(Math.round(entitlement) - exercised - renounced)} carries no invented value.`,
                        }],
                    };
                    lots.push(lot);
                    state.openQuantity += exercised;
                    allLots.push(lot);
                    rightsLotId = lot.lotId;
                }
                // Every applied issue is drilled, including partial,
                // renounced-only and entirely lapsed outcomes: a zero
                // exercised figure must be auditable, not absent.
                rightsEvents.push({
                    eventId: sourceId,
                    evidenceId: action.evidenceId ?? null,
                    accountId,
                    instrumentId: action.instrumentId,
                    instrumentName: instrument.name,
                    currency: instrument.currency,
                    recordDate: (action.recordDate as Date).toISOString(),
                    allotmentDate: action.date.toISOString(),
                    recordQuantity,
                    ratio: action.ratio as number,
                    entitlementQuantity: Math.round(entitlement),
                    exercisedQuantity: exercised,
                    renouncedQuantity: renounced,
                    lapsedQuantity: Math.round(entitlement) - exercised - renounced,
                    subscriptionPricePaise: action.subscriptionPriceMinorUnits as number,
                    subscriptionCostPaise: exercised * (action.subscriptionPriceMinorUnits as number),
                    renouncedProceedsPaise: action.renouncedProceedsMinorUnits ?? 0,
                    lotId: rightsLotId,
                });
                if (renounced > 0) {
                    warnings.push(`Rights ${sourceId}: renounced ${String(renounced)} entitlement for evidenced proceeds ${String(action.renouncedProceedsMinorUnits ?? 0)} paise; proceeds are disclosed, not treated as a lot disposal.`);
                }
                continue;
            }
            for (const state of lotsByPosition.values()) {
                if (state.instrumentId !== action.instrumentId) {continue;}
                if (action.kind === 'dividend') {
                    if (state.openQuantity <= QUANTITY_TOLERANCE) {continue;}
                    const affected = [{ accountId: state.accountId }] as MutableLot[];
                    const perShare = action.amountPerShareMinorUnits as number;
                    const qty = state.openQuantity;
                    const credit = qty * perShare;
                    if (Math.abs(credit - Math.round(credit)) > PAISE_TOLERANCE) {
                        throw new RangeError(
                            `Dividend corporate action ${sourceId} credit is not a whole number of paise; refused.`,
                        );
                    }
                    addDividendIncome(instrument.currency, Math.round(credit));
                    dividendEvents.push({
                        sourceKind: 'corporate-action',
                        sourceId,
                        evidenceId: action.evidenceId ?? null,
                        accountId: (affected[0] as MutableLot).accountId,
                        instrumentId: action.instrumentId,
                        instrumentName: instrument.name,
                        currency: instrument.currency,
                        date: action.date.toISOString(),
                        quantity: qty,
                        amountPerSharePaise: perShare,
                        amountPaise: Math.round(credit),
                    });
                }
                const affected = activeLots(state);
                if (affected.length === 0) {continue;}
                if (action.kind === 'dividend') {
                    continue;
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
                        const unitCostBefore = lot.unitCostPaise;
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
                            ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                            quantityBefore: before,
                            quantityAfter: lot.remainingQuantity,
                            unitCostPaiseBefore: unitCostBefore,
                            note: `Split ratio ${String(ratio)}: quantity ${String(before)} to ${String(lot.remainingQuantity)} and unit cost ${String(unitCostBefore)} to ${String(lot.unitCostPaise)} paise restated, cost basis preserved.`,
                        });
                    }
                } else {
                    // Bonus: zero-cost sub-lots per account position
                    // (ruling 2A zero cost; ruling 3A pro-rata date
                    // inheritance under the shipped default). The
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
                    // Two-phase per account: every pro-rata allocation
                    // is validated whole before any sub-lot is created,
                    // so an ambiguous allocation creates nothing.
                    for (const [accountId, accountLots] of byAccount) {
                        const heldQuantity = openQuantity(accountLots);
                        const allocations = allocateBonusQuantityProRata(
                            accountLots.map((lot) => lot.remainingQuantity),
                            ratio,
                            sourceId,
                        );
                        const inheritDates = taxRules.bonusAcquisitionDate === 'original-lot-date';
                        const bonusState = positionState(accountId, action.instrumentId);
                        if (!inheritDates) {
                            const bonusQty = allocations.reduce((sum, qty) => sum + qty, 0);
                            if (bonusQty > 0) {
                                const lot: MutableLot = {
                                    lotId: `${sourceId}#bonus-${String(++lotSequence)}`,
                                    accountId,
                                    instrumentId: action.instrumentId,
                                    instrumentName: instrument.name,
                                    assetClass: instrument.assetClass ?? null,
                                    currency: instrument.currency,
                                    acquisitionDate: action.date,
                                    sourceTransactionId: sourceId,
                                    sourceKind: 'bonus',
                                    evidenceId: action.evidenceId ?? null,
                                    parentLotId: null,
                                    originalQuantity: bonusQty,
                                    remainingQuantity: bonusQty,
                                    unitCostPaise: 0,
                                    history: [{
                                        type: 'bonus-created',
                                        date: action.date.toISOString(),
                                        quantityDelta: bonusQty,
                                        unitCostPaise: 0,
                                        sourceId,
                                        ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                                        basisQuantity: heldQuantity,
                                        note: `Bonus ratio ${String(ratio)} on ${String(heldQuantity)} shares held at zero cost; acquisition date per rule set (action-date).`,
                                    }],
                                };
                                bonusState.lots.push(lot);
                                bonusState.openQuantity += bonusQty;
                                allLots.push(lot);
                            }
                            continue;
                        }
                        bonusDateInheritanceApplied = true;
                        // Sub-lots append in source-lot (FIFO) order
                        // after the pre-bonus lots, preserving relief
                        // order; the inherited date drives the holding
                        // period, not a reordering of FIFO relief.
                        for (const [index, sourceLot] of accountLots.entries()) {
                            const quantity = allocations[index] as number;
                            if (quantity <= 0) {continue;}
                            const lot: MutableLot = {
                                lotId: `${sourceId}#bonus-${String(++lotSequence)}`,
                                accountId,
                                instrumentId: action.instrumentId,
                                instrumentName: instrument.name,
                                assetClass: instrument.assetClass ?? null,
                                currency: instrument.currency,
                                acquisitionDate: sourceLot.acquisitionDate,
                                sourceTransactionId: sourceId,
                                sourceKind: 'bonus',
                                evidenceId: action.evidenceId ?? null,
                                parentLotId: sourceLot.lotId,
                                originalQuantity: quantity,
                                remainingQuantity: quantity,
                                unitCostPaise: 0,
                                history: [{
                                    type: 'bonus-created',
                                    date: action.date.toISOString(),
                                    quantityDelta: quantity,
                                    unitCostPaise: 0,
                                    sourceId,
                                    ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                                    basisQuantity: sourceLot.remainingQuantity,
                                    note: `Bonus ratio ${String(ratio)} on ${String(heldQuantity)} shares held at zero cost; allocated ${String(quantity)} shares pro-rata from source lot ${sourceLot.lotId} (${String(sourceLot.remainingQuantity)} shares) inheriting its acquisition date ${sourceLot.acquisitionDate.toISOString()} (accounting assumption pending tax-rule confirmation, ruling 4C deferred).`,
                                }],
                            };
                            bonusState.lots.push(lot);
                            bonusState.openQuantity += quantity;
                            allLots.push(lot);
                        }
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
                if (!Number.isFinite(quantity) || quantity < 0
                    || (corrected === undefined && quantity <= QUANTITY_TOLERANCE)) {
                    throw new RangeError(`Purchase ${txId} quantity must be a positive finite number.`);
                }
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
                    sourceKind: 'purchase',
                    evidenceId: null,
                    parentLotId: null,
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
                if (!Number.isFinite(remaining) || remaining < 0
                    || (corrected === undefined && remaining <= QUANTITY_TOLERANCE)) {
                    throw new RangeError(`Sale ${txId} quantity must be a positive finite number.`);
                }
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
                    if (lot.remainingQuantity <= QUANTITY_TOLERANCE) {state.cursor += 1; continue;}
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
                    const classified = classifyWithThreshold(taxRules, instrument.assetClass ?? null, days);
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
                        classification: classified.classification,
                        longTermAfterDays: classified.longTermAfterDays,
                        quantity: slice,
                        unitProceedsPaise: saleUnitPaise,
                        unitCostPaise: lot.unitCostPaise,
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
                if (remaining > QUANTITY_TOLERANCE) {
                    throw new RangeError(`Sale ${txId} could not consume the full FIFO quantity.`);
                }
                state.openQuantity -= saleQuantity - remaining;
                break;
            }
            case InvestmentTransactionType.Transfer: {
                let remaining = transaction.quantity as number;
                if (!Number.isFinite(remaining) || remaining <= QUANTITY_TOLERANCE) {
                    throw new RangeError(`Transfer ${txId} quantity must be a positive finite number.`);
                }
                const destinationId = transaction.destinationAccountId as string;
                if (destinationId === transaction.accountId) {
                    throw new RangeError(`Transfer ${txId} destination account must differ from the source account.`);
                }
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
                    if (lot.remainingQuantity <= QUANTITY_TOLERANCE) {state.cursor += 1; continue;}
                    const slice = Math.min(lot.remainingQuantity, remaining);
                    const wholeLot = slice >= lot.remainingQuantity - QUANTITY_TOLERANCE;
                    if (!wholeLot) {
                        // A partial transfer creates two independently reportable
                        // lots. Never round two fractional bases into extra paise.
                        const movedBasis = slice * lot.unitCostPaise;
                        const retainedBasis = (lot.remainingQuantity - slice) * lot.unitCostPaise;
                        const totalBasis = lot.remainingQuantity * lot.unitCostPaise;
                        if (![movedBasis, retainedBasis, totalBasis].every((basis) =>
                            Number.isSafeInteger(Math.round(basis)) && Math.abs(basis - Math.round(basis)) <= PAISE_TOLERANCE)
                            || Math.round(movedBasis) + Math.round(retainedBasis) !== Math.round(totalBasis)) {
                            throw new RangeError(`Transfer ${txId} cannot conserve lot ${lot.lotId} cost basis in whole paise.`);
                        }
                    }
                    lot.history.push({
                        type: 'transferred-out',
                        date: transaction.date.toISOString(),
                        quantityDelta: -slice,
                        unitCostPaise: lot.unitCostPaise,
                        sourceId: txId,
                        counterpartyAccountId: destinationId,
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
                        destinationLots.push(lot);
                        destinationState.openQuantity += slice;
                        state.cursor += 1;
                        lot.history.push({
                            type: 'transferred-in',
                            date: transaction.date.toISOString(),
                            quantityDelta: slice,
                            unitCostPaise: lot.unitCostPaise,
                            sourceId: txId,
                            counterpartyAccountId: transaction.accountId,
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
                            sourceKind: 'transfer-split',
                            parentLotId: lot.lotId,
                            originalQuantity: slice,
                            remainingQuantity: slice,
                            // History starts at the split so its
                            // quantity deltas reconcile to this lot;
                            // acquisition and corporate-action
                            // adjustments drill through parentLotId
                            // to the source lot in the same report
                            // instead of replaying full-quantity
                            // parent events against a partial slice.
                            history: [{
                                type: 'transferred-in',
                                date: transaction.date.toISOString(),
                                quantityDelta: slice,
                                unitCostPaise: lot.unitCostPaise,
                                sourceId: txId,
                                counterpartyAccountId: transaction.accountId,
                                note: `Split from source lot ${lot.lotId} on partial transfer; acquisition date, cost and corporate-action history drill through the parent lot.`,
                            }],
                        };
                        destinationLots.push(moved);
                        destinationState.openQuantity += slice;
                        allLots.push(moved);
                    }
                    remaining -= slice;
                }
                if (remaining > QUANTITY_TOLERANCE) {
                    throw new RangeError(`Transfer ${txId} could not move the full FIFO quantity.`);
                }
                state.openQuantity -= transferQuantity - remaining;
                break;
            }
            case InvestmentTransactionType.Dividend: {
                const amountPaise = wholePaise(transaction.cashAmount.amount, `Dividend ${txId} amount`);
                addDividendIncome(instrument.currency, amountPaise);
                dividendEvents.push({
                    sourceKind: 'ledger-transaction',
                    sourceId: txId,
                    evidenceId: null,
                    accountId: transaction.accountId,
                    instrumentId: transaction.instrumentId,
                    instrumentName: instrument.name,
                    currency: instrument.currency,
                    date: transaction.date.toISOString(),
                    quantity: null,
                    amountPerSharePaise: null,
                    amountPaise,
                });
                break;
            }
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

    // A corporate-action dividend and a ledger Dividend transaction
    // for the same account/instrument and exact paise amount, with
    // the ledger date in the canonical guard window (-7/+45 days
    // around the action date), plausibly record one payment twice.
    // Warn naming both sources; neither figure is removed.
    const ledgerDividendsByKey = new Map<string, TaxDividendEvent[]>();
    for (const ledger of dividendEvents) {
        if (ledger.sourceKind !== 'ledger-transaction') {continue;}
        const key = `${ledger.accountId}\u0000${ledger.instrumentId}\u0000${String(ledger.amountPaise)}`;
        const list = ledgerDividendsByKey.get(key) ?? [];
        list.push(ledger);
        ledgerDividendsByKey.set(key, list);
    }
    for (const credit of dividendEvents) {
        if (credit.sourceKind !== 'corporate-action') {continue;}
        const candidates = ledgerDividendsByKey.get(
            `${credit.accountId}\u0000${credit.instrumentId}\u0000${String(credit.amountPaise)}`,
        ) ?? [];
        for (const ledger of candidates) {
            const deltaMs = Date.parse(ledger.date) - Date.parse(credit.date);
            if (deltaMs < -7 * DAY_MS || deltaMs > 45 * DAY_MS) {continue;}
            warnings.push(
                `Possible dividend double count: corporate action ${credit.sourceId} credited ${String(credit.amountPaise)} paise on ${credit.date.slice(0, 10)} and ledger dividend transaction ${ledger.sourceId} records the same amount on ${ledger.date.slice(0, 10)} for the same account and instrument; both are included in dividend income until the owner resolves which record stands.`,
            );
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
        // Valuation provenance is surfaced on every unrealised
        // figure, so it is validated like the canonical engine:
        // an unnamed or untyped source fails closed.
        const sourceType: unknown = valuation.sourceType;
        if (sourceType !== 'manual' && sourceType !== 'provider') {
            throw new RangeError('Investment valuation source type must be manual or provider.');
        }
        if (typeof valuation.sourceName !== 'string' || valuation.sourceName.trim().length === 0) {
            throw new RangeError('Investment valuation source name cannot be empty.');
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
        const classified = classifyWithThreshold(taxRules, lot.assetClass, days);
        const costBasisPaise = Math.round(lot.remainingQuantity * lot.unitCostPaise);
        if (valuation === undefined) {
            return {
                lotId: lot.lotId, accountId: lot.accountId, instrumentId: lot.instrumentId,
                instrumentName: lot.instrumentName, currency: lot.currency,
                acquisitionDate: lot.acquisitionDate.toISOString(),
                holdingDays: days, classification: classified.classification,
                longTermAfterDays: classified.longTermAfterDays,
                quantity: lot.remainingQuantity, unitCostPaise: lot.unitCostPaise, costBasisPaise,
                marketValuePaise: null, unrealizedGainPaise: null, valuationAsOf: null,
                valuationUnitPricePaise: null, valuationSourceName: null, valuationSourceType: null,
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
            holdingDays: days, classification: classified.classification,
            longTermAfterDays: classified.longTermAfterDays,
            quantity: lot.remainingQuantity, unitCostPaise: lot.unitCostPaise, costBasisPaise,
            marketValuePaise: Math.round(marketValue),
            unrealizedGainPaise: Math.round(marketValue) - costBasisPaise,
            valuationAsOf: valuation.asOf.toISOString(),
            valuationUnitPricePaise: pricePaise,
            valuationSourceName: valuation.sourceName,
            valuationSourceType: valuation.sourceType,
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
    if (bonusDateInheritanceApplied) {
        warnings.push(BONUS_DATE_INHERITANCE_ASSUMPTION);
    }

    const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
    const summaryCurrencies = new Set<Currency>([
        ...disposals.map((d) => d.currency),
        ...unrealized.map((u) => u.currency),
        ...dividendIncomeByCurrency.keys(),
        // A renounced-only rights issue creates no lot, disposal or
        // dividend; its proceeds must still reach a summary figure.
        ...rightsEvents.map((e) => e.currency),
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
            rightsRenunciationProceedsPaise: sum(
                rightsEvents.filter((e) => e.currency === currency).map((e) => e.renouncedProceedsPaise),
            ),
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
            unvaluedLotCount: 0, dividendIncomePaise: 0, rightsRenunciationProceedsPaise: 0,
        }
        : onlySummary !== undefined
            ? { ...onlySummary }
            : {
                currency: null, realizedShortTermPaise: null, realizedLongTermPaise: null,
                unrealizedShortTermPaise: null, unrealizedLongTermPaise: null,
                unvaluedLotCount: unvalued.length, dividendIncomePaise: null,
                rightsRenunciationProceedsPaise: null,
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
            sourceKind: lot.sourceKind, evidenceId: lot.evidenceId, parentLotId: lot.parentLotId,
            originalQuantity: lot.originalQuantity, remainingQuantity: lot.remainingQuantity,
            unitCostPaise: lot.unitCostPaise,
            remainingCostBasisPaise: Math.round(lot.remainingQuantity * lot.unitCostPaise),
            history: lot.history,
        })),
        disposals,
        unrealized,
        dividendEvents,
        rightsEvents,
        summary,
        summaryByCurrency,
        disclosures: [BONUS_ZERO_COST_BASIS_DISCLOSURE],
        assumptions: [
            `FIFO lot relief, matching the canonical ledger projection.`,
            `Fees and taxes are not capitalised into lot cost basis (canonical treatment).`,
            taxRules.bonusAcquisitionDate === 'original-lot-date'
                ? BONUS_DATE_INHERITANCE_ASSUMPTION
                : `Bonus shares acquisition date rule: action-date (rule-set assumption requiring owner confirmation; pro-rata original-lot inheritance not applied).`,
            `Transfers between own accounts: ${taxRules.transferTreatment}.`,
            `Holding period is whole days from acquisition date to disposal/as-of date; long-term when strictly greater than the rule threshold for the instrument asset class.`,
            `Trade amount corrections fold into their basis trade at the basis price/date; correction events book no separate lot or disposal.`,
            `Rights entitlement is measured from holdings at the evidenced record date; exercised shares are a subscription-cost lot dated allotment.`,
            `Renounced rights proceeds are reported separately from gains and are not classified; lapsed entitlement carries no value. Their tax treatment is unconfirmed until the owner confirms the rule set.`,
            `No indexation, grandfathering, loss carry-forward, or tax-rate computation is performed; this report classifies gains only.`,
        ],
        warnings,
    };
}
