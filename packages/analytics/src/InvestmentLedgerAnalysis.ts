import type { Currency } from '@pfo/models';

import type {
    InvestmentTransaction,
    StoredCorporateAction,
} from '@pfo/models';
import {
    APPLICABLE_CORPORATE_ACTION_TYPES,
    InvestmentTransactionType,
    Money,
    corporateActionApplicationState,
    hasCompleteRightsEvidence,
    resolveCorporateActionEvents,
    unappliedCorporateActionReason,
} from '@pfo/models';

export type InvestmentValuationSourceType = 'manual' | 'provider';

export interface InvestmentValuationObservation {
    readonly instrumentId: string;
    readonly price: Money;
    readonly asOf: Date;
    readonly recordedAt: Date;
    readonly sourceType: InvestmentValuationSourceType;
    readonly sourceName: string;
}

/**
 * Structural account/instrument references (Mission 9, sequence
 * 6/7): the projection reads only identity, name and currency, so
 * callers may pass model entities or plain records with those
 * fields. Requiring full entities forced the dashboard adapter to
 * invent fields the projection never reads (institution, account
 * type); the structural contract keeps one engine for both.
 */
export interface InvestmentLedgerAccountRef {
    readonly id: { toString(): string };
    readonly currency: Currency;
}

export interface InvestmentLedgerInstrumentRef {
    readonly id: { toString(): string };
    readonly name: string;
    readonly currency: Currency;
}

export interface InvestmentLedgerAnalysisInput {
    readonly accounts: readonly InvestmentLedgerAccountRef[];
    readonly instruments: readonly InvestmentLedgerInstrumentRef[];
    readonly transactions: readonly InvestmentTransaction[];
    readonly valuations: readonly InvestmentValuationObservation[];
    readonly asOfDate: Date;
    /**
     * Bitemporal recorded-at cutoff (Mission 9, sequence 6/7):
     * events, actions and valuations recorded after this instant
     * are invisible even when their effective date is on or before
     * `asOfDate`. Defaults to `asOfDate`, preserving the original
     * single-cutoff behaviour for existing callers. The dashboard
     * portfolio view passes its own cutoff so it can delegate to
     * this engine instead of mirroring it.
     */
    readonly recordedAtCutoff?: Date;
    /** Splits and bonuses applied to open lots, in timeline order. */
    readonly corporateActions?: readonly InvestmentCorporateAction[];
    /**
     * Valid stored evidence whose economics are not modelled
     * (rights, merger, spin-off, delisting), from
     * `partitionStoredCorporateActionsForAnalysis`. Never applied;
     * flagged on every position in the affected instrument so the
     * omission is explicit, never silent. A symbol-change is not
     * unapplied (Mission 10): it is identity continuity — holdings
     * stay keyed by instrumentId — and partitions into
     * `symbolChanges`, never here.
     */
    readonly unappliedCorporateActions?: readonly UnappliedCorporateAction[];
}

/**
 * One valid corporate action that a projection deliberately did not
 * apply because its economics are not modelled. Carried on the
 * affected positions with the reason, so a reader can see exactly
 * what the numbers do not include.
 */
export interface UnappliedCorporateAction {
    readonly eventId: string;
    readonly evidenceId: string;
    readonly instrumentId: string;
    readonly type: StoredCorporateAction['type'];
    /** ISO effective date of the action. */
    readonly effectiveAt: string;
    /** Why it was not applied, in operator language. */
    readonly reason: string;
    /** Retained for display compatibility; symbol-changes partition separately. */
    readonly previousSymbol?: string;
    readonly newSymbol?: string;
}

/**
 * One valid symbol-change effective at or before the analysis
 * as-of date (Mission 10 identity continuity), from
 * `partitionStoredCorporateActionsForAnalysis`. Holdings stay
 * keyed by `instrumentId`, so continuity is inherent: this entry
 * only tells the caller which symbol was in force from
 * `effectiveAt`; quantities, lots and cost basis are untouched.
 */
export interface SymbolChangeContinuityEntry {
    readonly eventId: string;
    readonly evidenceId: string;
    readonly instrumentId: string;
    /** ISO effective date of the change. */
    readonly effectiveAt: string;
    readonly previousSymbol: string;
    readonly newSymbol: string;
}

/**
 * A dividend credited by a corporate action and a ledger `Dividend`
 * transaction that plausibly record the same payment: same account
 * and instrument, exactly equal whole-paise amounts, and the ledger
 * transaction dated within the documented window around the
 * action's effective date. Pairing is one-to-one (see
 * `possibleDividendDoubleCounts`): each credit and each ledger
 * transaction appears in at most one warning. This is a warning
 * only — neither record is removed or adjusted; the owner
 * resolves which one stands.
 */
export interface PossibleDividendDoubleCount {
    readonly eventId: string;
    readonly evidenceId?: string;
    readonly transactionId: string;
    /** The equal amount both records carry, in integer paise. */
    readonly amountPaise: number;
    /** ISO effective date of the dividend corporate action. */
    readonly corporateActionDate: string;
    /** ISO date of the ledger Dividend transaction. */
    readonly transactionDate: string;
}

/**
 * One dividend credited to a position by a corporate action
 * (Mission 10 A fix): the cash the action paid into the account,
 * exposed so performance consolidation can put it into funded
 * cash or transaction-basis receipts exactly once instead of
 * counting it only as income. `amountPaise` is the whole-paise
 * credit actually applied to this position.
 */
/**
 * Cash a rights action actually moved (allotment date): the
 * subscription payment for exercised shares and any evidenced
 * renunciation proceeds, in integer paise. Exposed so performance
 * consolidation can put both into funded cash or transaction-basis
 * flows exactly once — exercised shares enter holdings at
 * subscription cost, so omitting the payment would present them as
 * free shares and overstate return; omitting renunciation proceeds
 * would understate cash/receipts.
 */
export interface CorporateActionRightsCashFlow {
    readonly eventId?: string;
    readonly evidenceId?: string;
    /** ISO allotment date of the rights action. */
    readonly date: string;
    /** Exercised quantity x subscription price, integer paise (>= 0). */
    readonly subscriptionPaise: number;
    /** Evidenced renunciation proceeds, integer paise (>= 0). */
    readonly renunciationProceedsPaise: number;
}

export interface CorporateActionDividendCredit {
    readonly eventId?: string;
    readonly evidenceId?: string;
    /** ISO effective date of the dividend corporate action. */
    readonly date: string;
    readonly amountPaise: number;
}

/**
 * One applied rights issue, drilled to its evidence: entitlement is
 * reconstructed from holdings at the evidenced record date, and
 * exercised + renounced + lapsed always reconciles to that
 * entitlement. Lapsed entitlement carries no invented value;
 * renunciation proceeds are only the evidenced amount. An issue
 * that was entirely lapsed still appears here (exercised and
 * renounced zero) whenever a position evidences it, so a zero
 * figure is auditable rather than silently absent.
 */
export interface CorporateActionRightsEvent {
    readonly eventId?: string;
    readonly evidenceId?: string;
    /** ISO record/ex date at which entitlement was measured. */
    readonly recordDate: string;
    /** ISO allotment date; exercised shares are dated here. */
    readonly allotmentDate: string;
    /** Open quantity in the evidenced account at the record date. */
    readonly recordQuantity: number;
    readonly entitlementQuantity: number;
    readonly exercisedQuantity: number;
    readonly renouncedQuantity: number;
    readonly lapsedQuantity: number;
    readonly subscriptionPriceMinorUnits: number;
    /** exercisedQuantity x subscription price, integer paise. */
    readonly subscriptionCostMinorUnits: number;
    readonly renouncedProceedsMinorUnits: number;
}

/**
 * Ledger-dividend dates that plausibly belong to a dividend
 * corporate action: the action's `effectiveAt` is typically the
 * ex-date while the ledger transaction records the payment/credit
 * date, which follows days to weeks later. The window is generous
 * but bounded, and exact paise equality is required, so distinct
 * payments of different amounts never warn.
 */
const DIVIDEND_DOUBLE_COUNT_WINDOW_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;
const DIVIDEND_DOUBLE_COUNT_WINDOW_AFTER_MS = 45 * 24 * 60 * 60 * 1000;

/**
 * Labelled disclosure for the bonus cost-basis rule. This is the
 * owner-confirmed rule (ruling 2A, 2026-12-19), NOT an assumption:
 * reports must surface it as a disclosure/methodology note, never
 * bundled into an assumptions list. (The acquisition date assigned
 * to bonus shares in tax lots remains a rule-set assumption; see
 * `BONUS_DATE_INHERITANCE_ASSUMPTION`.)
 */
export const BONUS_ZERO_COST_BASIS_DISCLOSURE =
    'Bonus shares carry zero cost basis (owner-confirmed rule 2A, 2026-12-19): bonus shares are added as zero-cost lots, the original lots keep their cost basis, and total cost basis is unchanged. This is an owner-confirmed rule, not an assumption.';

/**
 * Labelled accounting assumption for bonus acquisition dates
 * (ruling 3A, bonus-date inheritance): the bonus quantity is split
 * pro-rata across the lots open at the action date and each bonus
 * sub-lot inherits its source lot's acquisition date, so holding
 * periods run from the inherited date. Unlike the zero-cost rule
 * above this is NOT owner-confirmed tax law: it stays an explicit
 * assumption pending tax-rule confirmation (ruling 4C deferred),
 * and tax reports must surface it in assumptions and warnings
 * whenever it is applied, never as a confirmed rule.
 */
export const BONUS_DATE_INHERITANCE_ASSUMPTION =
    'Bonus shares inherit acquisition dates pro-rata (accounting assumption pending tax-rule confirmation, ruling 4C deferred): the bonus quantity is split across the lots open at the action date in proportion to each lot\'s quantity, each bonus sub-lot carries its source lot\'s acquisition date, and holding periods run from the inherited date. This date inheritance is an assumption, not confirmed tax law.';

/**
 * Splits a bonus entitlement pro-rata across source lots (ruling
 * 3A): each source lot earns `quantity × ratio` bonus shares.
 * Every per-lot allocation must be a whole number of shares
 * (within 1e-6). A fractional per-lot allocation is ambiguous —
 * whole bonus shares cannot be assigned to source lots (and thus
 * to inherited acquisition dates) without an invented rounding or
 * reallocation rule — so it fails closed with a `RangeError`
 * naming the action, even when the position-level entitlement is
 * whole. Shared verbatim by the canonical ledger engine and the
 * tax-lot engine so the two can never allocate differently.
 */
export function allocateBonusQuantityProRata(
    sourceQuantities: readonly number[],
    ratio: number,
    label: string,
): number[] {
    if (!Number.isFinite(ratio) || ratio <= 0) {
        throw new RangeError(
            `Bonus corporate action ${label} ratio must be a positive finite number; refused.`,
        );
    }
    return sourceQuantities.map((quantity, index) => {
        if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new RangeError(
                `Bonus corporate action ${label} source lot ${String(index)} quantity must be a positive finite number; refused.`,
            );
        }
        const allocation = quantity * ratio;
        if (Math.abs(allocation - Math.round(allocation)) > 1e-6) {
            throw new RangeError(
                `Bonus corporate action ${label} pro-rata allocation for source lot ${String(index)} `
                + `(${String(quantity)} shares held) is ${String(allocation)} shares, not a whole number; `
                + 'the allocation to inherited acquisition dates is ambiguous and is refused '
                + 'without rounding or reallocation (fail closed).',
            );
        }
        return Math.round(allocation);
    });
}

/**
 * A corporate action that changes the quantity of a held instrument,
 * or credits dividend income on it.
 *
 * `ratio` is the new (split) or additional (bonus) quantity per 1 unit
 * held, and must be positive. A split scales every open lot — quantity
 * × ratio, unit cost ÷ ratio — so the cost basis is preserved exactly.
 * A bonus adds zero-cost sub-lots for the additional quantity,
 * split pro-rata across the lots open at the action date (ruling
 * 3A): the owner-confirmed zero-cost rule (ruling 2A, 2026-12-19;
 * Mission 10), not an invented market value — total cost basis is
 * unchanged and average cost per share dilutes; a fractional
 * entitlement, including a fractional per-lot pro-rata allocation,
 * is refused. In tax lots each sub-lot inherits its source lot's
 * acquisition date (labelled assumption, ruling 4C deferred); this
 * position projection carries no lot dates, so here the split only
 * fixes lot count and FIFO relief order (sub-lots relieve after the
 * pre-bonus lots, in source-lot order, as the single bonus lot did). A dividend
 * credits `amountPerShareMinorUnits` paise per share held at the
 * action's date, as dividend income; the credit must be a whole
 * number of paise or the action is refused. Actions dated after the
 * as-of date, and actions on a position that has already been
 * exited, are no-ops; an action never creates a position.
 *
 * Ordering with same-day transactions is deterministic: events sort by
 * (date, recordedAt), transactions before actions, then input order.
 *
 * `eventId` / `evidenceId` identify the stored evidence record this
 * projection input came from, when applicable (see
 * `storedCorporateActionToLedgerAction`); refusal errors name them so
 * the operator can find the action that failed.
 */
export interface InvestmentCorporateAction {
    readonly instrumentId: string;
    readonly kind: 'split' | 'bonus' | 'dividend' | 'rights';
    /** Split/bonus only: new (split) or additional (bonus) quantity per 1 unit held. */
    readonly ratio?: number;
    /** Dividend only: evidenced dividend per share, in integer paise. */
    readonly amountPerShareMinorUnits?: number;
    /** Rights only: account that exercised/renounced. */
    readonly accountId?: string;
    /** Rights only: whole shares subscribed at subscription price. */
    readonly exercisedQuantity?: number;
    /** Rights only: subscription price per share, integer paise. */
    readonly subscriptionPriceMinorUnits?: number;
    /** Rights only: evidenced renunciation. */
    readonly renouncedQuantity?: number;
    readonly renouncedProceedsMinorUnits?: number;
    /**
     * Rights only, REQUIRED: record/ex date at which entitlement is
     * measured. Entitlement is reconstructed from holdings at this
     * date (engine ordering: after same-day transactions and actions),
     * never from the open quantity at allotment (`date`), which
     * trades between record date and allotment would distort. A
     * rights action without a record date fails closed: the
     * entitlement basis is not evidenced and is never guessed.
     */
    readonly recordDate?: Date;
    /** Allotment date for rights; effective date for other kinds. */
    readonly date: Date;
    readonly recordedAt: Date;
    readonly eventId?: string;
    readonly evidenceId?: string;
}

/** Runtime set for the fail-closed kind check on untrusted input. */
const CORPORATE_ACTION_KINDS: ReadonlySet<string> = new Set(['split', 'bonus', 'dividend', 'rights']);

/**
 * Governing conversion tolerance, in paise: the same 1e-6 paise the
 * snapshot boundary (`PortfolioSnapshot.ts:215`), the simulation and
 * paper-portfolio `toMinorUnits`, `InvestmentLedger.cashTotal` and
 * `accounts/contracts.ts` apply. A value further than this from a
 * whole paise is not representable and fails closed, never rounded.
 */
const MINOR_UNIT_TOLERANCE_PAISE = 1e-6;

export interface InvestmentLedgerPosition {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly currency: Currency;
    readonly quantity: number;
    readonly openLotCount: number;
    readonly costBasis: Money;
    readonly realizedGain: Money;
    readonly dividendIncome: Money;
    readonly interestIncome: Money;
    /** Positive expense totals, derived from negative ledger cash movements. */
    readonly fees: Money;
    readonly taxes: Money;
    readonly marketPrice: Money | null;
    readonly marketValue: Money | null;
    readonly unrealizedGain: Money | null;
    readonly valuationAsOf: string | null;
    readonly valuationSource: string | null;
    readonly valuationSourceType: InvestmentValuationSourceType | null;
    /** Valid unmodelled actions on this instrument, explicitly not applied. */
    readonly unappliedCorporateActions: readonly UnappliedCorporateAction[];
    /** Dividend credits that may duplicate a ledger Dividend transaction. */
    readonly possibleDividendDoubleCounts: readonly PossibleDividendDoubleCount[];
    /** Dividend cash credited by corporate actions, in timeline order. */
    readonly corporateActionDividendCredits: readonly CorporateActionDividendCredit[];
    /** Rights subscription payments / renunciation proceeds, in timeline order. */
    readonly corporateActionRightsCashFlows: readonly CorporateActionRightsCashFlow[];
    /** Evidenced rights renunciation proceeds credited, integer paise. */
    readonly rightsRenunciationProceedsPaise: number;
    /** Rights shares subscribed in this position. */
    readonly rightsExercisedQuantity: number;
    /** Every applied rights issue on this position, in timeline order. */
    readonly rightsEvents: readonly CorporateActionRightsEvent[];
}

interface CostLot {
    remainingQuantity: number;
    unitCost: number;
}

interface MutablePosition {
    readonly account: InvestmentLedgerAccountRef;
    readonly instrument: InvestmentLedgerInstrumentRef;
    readonly lots: CostLot[];
    /**
     * Index of the first lot that may still hold quantity. Lots
     * before the cursor are fully consumed and never regain
     * quantity (splits/bonuses scale remaining quantities, so zero
     * stays zero; new lots append), so FIFO consumption scans from
     * the cursor instead of rescanning every consumed lot — the
     * difference between linear and quadratic behaviour at 100k
     * transactions (measured 2026-12-20: 50k buys + 50k sells took
     * ~76 s before this cursor; see
     * docs/operations/PERFORMANCE_AND_RELIABILITY.md).
     */
    lotCursor: number;
    /** Maintained open quantity; avoids an O(lots) reduce per sale. */
    openQuantity: number;
    /**
     * Maintained cost basis (major units), updated per lot event
     * in timeline order; avoids an O(lots) reduce per snapshot
     * date in a series replay. Splits/bonuses leave it unchanged
     * (split restates quantity and unit cost inversely; bonus
     * sub-lots are zero-cost).
     */
    costBasisAmount: number;
    /** Maintained count of lots holding more than the quantity tolerance. */
    openLotCount: number;
    realizedGain: number;
    dividendIncome: number;
    interestIncome: number;
    fees: number;
    taxes: number;
    /** Dividend credits applied by corporate actions, for the double-count guard. */
    readonly dividendCredits: Array<{
        readonly eventId: string;
        readonly evidenceId?: string;
        readonly dateMs: number;
        readonly creditPaise: number;
    }>;
    /** Ledger Dividend transactions, for the double-count guard. */
    rightsRenunciationProceedsPaise: number;
    rightsExercisedQuantity: number;
    readonly rightsEvents: CorporateActionRightsEvent[];
    readonly rightsCashFlows: Array<{
        readonly eventId: string;
        readonly evidenceId?: string;
        readonly dateMs: number;
        readonly subscriptionPaise: number;
        readonly renunciationProceedsPaise: number;
    }>;
    readonly ledgerDividends: Array<{
        readonly transactionId: string;
        readonly dateMs: number;
        readonly amountPaise: number | null;
    }>;
    /**
     * Whole-paise ledger dividends bucketed by amount, maintained
     * on append so the double-count guard is O(credits + matches)
     * per snapshot instead of rebuilding buckets per date.
     */
    readonly ledgerDividendsByAmount: Map<number, Array<{
        readonly transactionId: string;
        readonly dateMs: number;
        readonly amountPaise: number | null;
    }>>;
}

const QUANTITY_TOLERANCE = 1e-10;

/**
 * Fail-closed corporate-action validation shared by the canonical
 * ledger engine and the tax-lot engine, so the two can never drift
 * on which actions are admissible. Returns the actions to apply:
 *
 * - Every action is shape-checked (kind, positive finite ratio for
 *   split/bonus/rights, positive integer paise for dividend,
 *   complete rights evidence, no fields belonging to another kind,
 *   known instrument/account, valid dates, non-empty ids).
 * - Supersession is preserved: records sharing an `eventId` are
 *   versions of one event (the stored-evidence correction model);
 *   only the latest version recorded at or before
 *   `recordedAtCutoff` is applied. Two versions recorded at the
 *   same instant with different economics are ambiguous and refused.
 * - Semantic duplicates fail closed: two distinct events (different
 *   or absent `eventId`) with the same instrument, kind, effective
 *   calendar date (UTC) and economics are refused regardless of
 *   `recordedAt`/`evidenceId`, so re-importing the same split,
 *   bonus, dividend or rights evidence under a new event id cannot
 *   restate or credit holdings twice.
 */
export function validateAndResolveCorporateActions(
    corporateActions: readonly InvestmentCorporateAction[],
    accountById: ReadonlyMap<string, InvestmentLedgerAccountRef>,
    instrumentById: ReadonlyMap<string, InvestmentLedgerInstrumentRef>,
    recordedAtCutoff: Date,
): InvestmentCorporateAction[] {
    for (const [index, action] of corporateActions.entries()) {
        if (!instrumentById.has(action.instrumentId)) {
            throw new RangeError(
                `Corporate action ${String(index)} references unknown instrument "${action.instrumentId}".`,
            );
        }
        if (!CORPORATE_ACTION_KINDS.has(action.kind)) {
            throw new RangeError(
                `Corporate action ${String(index)} kind must be 'split', 'bonus', 'dividend' or 'rights'.`,
            );
        }
        const carriesRightsFields = action.accountId !== undefined
            || action.exercisedQuantity !== undefined
            || action.subscriptionPriceMinorUnits !== undefined
            || action.renouncedQuantity !== undefined
            || action.renouncedProceedsMinorUnits !== undefined;
        if (action.kind === 'rights') {
            if (typeof action.ratio !== 'number' || !Number.isFinite(action.ratio) || action.ratio <= 0
                || typeof action.accountId !== 'string' || action.accountId.trim().length === 0
                || !Number.isSafeInteger(action.exercisedQuantity) || (action.exercisedQuantity as number) < 0
                || !Number.isSafeInteger(action.subscriptionPriceMinorUnits) || (action.subscriptionPriceMinorUnits as number) <= 0
                || action.amountPerShareMinorUnits !== undefined
                || (action.renouncedQuantity === undefined) !== (action.renouncedProceedsMinorUnits === undefined)
                || (action.renouncedQuantity !== undefined
                    && (!Number.isSafeInteger(action.renouncedQuantity) || action.renouncedQuantity < 0
                        || !Number.isSafeInteger(action.renouncedProceedsMinorUnits)
                        || (action.renouncedProceedsMinorUnits as number) < 0
                        // Proceeds with no renounced entitlement are
                        // unevidenced cash, never credited (the stored
                        // evidence model refuses this shape too).
                        || (action.renouncedQuantity === 0
                            && (action.renouncedProceedsMinorUnits as number) !== 0)))) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind rights requires complete evidence: positive entitlement ratio, accountId, whole exercisedQuantity, positive integer subscriptionPriceMinorUnits, and evidenced renunciation fields together.`,
                );
            }
            if (!accountById.has(action.accountId)) {
                throw new RangeError(`Corporate action ${String(index)} references unknown account "${action.accountId}".`);
            }
            if (!(action.recordDate instanceof Date) || !Number.isFinite(action.recordDate.getTime())) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind rights requires an evidenced recordDate: entitlement is measured from holdings at the record date, never guessed from the allotment-date position.`,
                );
            }
            if (action.date instanceof Date && Number.isFinite(action.date.getTime())
                && action.recordDate.getTime() > action.date.getTime()) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind rights recordDate must not be after the allotment date.`,
                );
            }
        } else if (action.kind === 'dividend') {
            if (action.ratio !== undefined) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind dividend must not carry ratio.`,
                );
            }
            if (carriesRightsFields || action.recordDate !== undefined) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind dividend must not carry rights-only fields.`,
                );
            }
            if (typeof action.amountPerShareMinorUnits !== 'number'
                || !Number.isSafeInteger(action.amountPerShareMinorUnits)
                || action.amountPerShareMinorUnits <= 0) {
                throw new RangeError(
                    `Corporate action ${String(index)} amountPerShareMinorUnits must be a positive integer number of paise.`,
                );
            }
        } else {
            if (typeof action.ratio !== 'number' || !Number.isFinite(action.ratio) || action.ratio <= 0) {
                throw new RangeError(
                    `Corporate action ${String(index)} ratio must be a positive finite number.`,
                );
            }
            if (action.amountPerShareMinorUnits !== undefined) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind ${action.kind} must not carry amountPerShareMinorUnits.`,
                );
            }
            if (carriesRightsFields || action.recordDate !== undefined) {
                throw new RangeError(
                    `Corporate action ${String(index)} of kind ${action.kind} must not carry rights-only fields.`,
                );
            }
        }
        if (!(action.date instanceof Date) || !Number.isFinite(action.date.getTime())
            || !(action.recordedAt instanceof Date) || !Number.isFinite(action.recordedAt.getTime())) {
            throw new RangeError(`Corporate action ${String(index)} dates must be valid.`);
        }
        if (action.eventId !== undefined
            && (typeof action.eventId !== 'string' || action.eventId.trim().length === 0)) {
            throw new RangeError(`Corporate action ${String(index)} eventId must be a non-empty string.`);
        }
        if (action.evidenceId !== undefined
            && (typeof action.evidenceId !== 'string' || action.evidenceId.trim().length === 0)) {
            throw new RangeError(`Corporate action ${String(index)} evidenceId must be a non-empty string.`);
        }
    }

    const semanticKey = (action: InvestmentCorporateAction): string => JSON.stringify([
        action.instrumentId,
        action.kind,
        action.date.toISOString().slice(0, 10),
        action.ratio ?? null,
        action.amountPerShareMinorUnits ?? null,
        action.accountId ?? null,
        action.exercisedQuantity ?? null,
        action.subscriptionPriceMinorUnits ?? null,
        action.renouncedQuantity ?? null,
        action.renouncedProceedsMinorUnits ?? null,
        action.recordDate instanceof Date && Number.isFinite(action.recordDate.getTime())
            ? action.recordDate.toISOString()
            : null,
    ]);

    // Supersession: one current version per eventId, kept at its
    // own input position so same-instant ordering is deterministic.
    const byEventId = new Map<string, Array<{ action: InvestmentCorporateAction; index: number }>>();
    const resolvedWithIndex: Array<{ action: InvestmentCorporateAction; index: number }> = [];
    for (const [index, action] of corporateActions.entries()) {
        if (action.eventId === undefined) {
            resolvedWithIndex.push({ action, index });
        } else {
            const versions = byEventId.get(action.eventId) ?? [];
            versions.push({ action, index });
            byEventId.set(action.eventId, versions);
        }
    }
    for (const [eventId, versions] of byEventId) {
        const visibleVersions = versions.filter(
            (version) => version.action.recordedAt.getTime() <= recordedAtCutoff.getTime(),
        );
        const candidates = visibleVersions.length > 0 ? visibleVersions : versions;
        const latestRecordedAt = Math.max(...candidates.map((v) => v.action.recordedAt.getTime()));
        const latest = candidates.filter((v) => v.action.recordedAt.getTime() === latestRecordedAt);
        if (new Set(latest.map((v) => semanticKey(v.action))).size > 1) {
            throw new RangeError(
                `Corporate action event "${eventId}" has ambiguous corrections recorded at the same instant with different economics; refused.`,
            );
        }
        resolvedWithIndex.push(latest[0] as { action: InvestmentCorporateAction; index: number });
    }
    const resolved = resolvedWithIndex
        .sort((a, b) => a.index - b.index)
        .map((entry) => entry.action);

    // Semantic duplicates across distinct events fail closed.
    const seen = new Map<string, InvestmentCorporateAction>();
    for (const action of resolved) {
        const key = semanticKey(action);
        if (seen.has(key)) {
            throw new RangeError(
                `Corporate action duplicates an earlier ${action.kind} action for instrument "${action.instrumentId}" on the same date; identical corporate-action arguments must not be applied twice, regardless of recorded-at or event id.`,
            );
        }
        seen.set(key, action);
    }
    return resolved;
}


/**
 * One basis trade restated by its visible amount corrections
 * (owner ruling 1C). `correctedQuantity` is the quantity the basis
 * event economically represents once every visible correction
 * linked to it is folded in; `correctionIds` names the folded
 * correction transactions in input order.
 */
export interface ResolvedTradeCorrection {
    readonly basisTransactionId: string;
    readonly correctedQuantity: number;
    readonly correctionIds: readonly string[];
}

/**
 * Fold append-only trade amount corrections into their basis trade
 * (fix2 slice B). A correction candidate is a Purchase/Sale quantity
 * delta at the basis unit price, dated the basis date, linked by
 * `correctionOfTransactionId`. Treating it as an ordinary trade
 * books spurious FIFO economics: an excess-sale correction opens a
 * new lot at the sale price with a reset acquisition date instead
 * of restoring the lots the basis sale consumed, and an
 * excess-purchase correction books a disposal (consuming earlier
 * lots when they exist) instead of shrinking the basis lot. The
 * engines therefore process the basis event once, at its corrected
 * quantity, and skip the correction events as lot events. Cash is
 * untouched: correction cash remains a real ledger cash movement
 * for cash/performance consumers, which read transactions directly.
 *
 * Fail closed, never guessed: a visible correction whose basis is
 * absent or not yet visible, corrects another correction, mismatches
 * account/instrument/currency/date/type, carries a different unit
 * price than the basis (a price/cost-basis correction has no
 * approved lot allocation), or drives the corrected quantity
 * negative is refused with the correction named. Corrections to
 * non-trade events (dividend/fee/tax/interest/deposit/withdrawal
 * amount deltas) are not folded: they keep their type
 * classification and are processed ordinarily. A correction that is
 * not visible at the as-of/recorded-at cutoff does not restate the
 * basis, preserving point-in-time reproducibility.
 */
export function resolveTradeCorrections(
    transactions: readonly InvestmentTransaction[],
    asOfDate: Date,
    recordedAtCutoff: Date,
): {
    readonly byBasisId: ReadonlyMap<string, ResolvedTradeCorrection>;
    readonly correctionTransactionIds: ReadonlySet<string>;
} {
    const byId = new Map(transactions.map((t) => [t.id.toString(), t] as const));
    const visible = (t: InvestmentTransaction): boolean =>
        t.date instanceof Date && Number.isFinite(t.date.getTime())
        && t.recordedAt instanceof Date && Number.isFinite(t.recordedAt.getTime())
        && t.date.getTime() <= asOfDate.getTime()
        && t.recordedAt.getTime() <= recordedAtCutoff.getTime();
    const isTrade = (t: InvestmentTransaction): boolean =>
        t.type === InvestmentTransactionType.Purchase
        || t.type === InvestmentTransactionType.Sale;
    const folded = new Map<string, { correctedQuantity: number; correctionIds: string[] }>();
    const correctionTransactionIds = new Set<string>();
    for (const transaction of transactions) {
        const basisId = transaction.correctionOfTransactionId;
        if (basisId === undefined || !visible(transaction)) {
            continue;
        }
        const correctionId = transaction.id.toString();
        const basis = byId.get(basisId);
        if (basis === undefined) {
            throw new RangeError(
                `Correction transaction "${correctionId}" corrects unknown basis transaction "${basisId}"; the correction is refused rather than treated as an ordinary trade.`,
            );
        }
        if (basis.correctionOfTransactionId !== undefined) {
            throw new RangeError(
                `Correction transaction "${correctionId}" corrects another correction "${basisId}"; correct the original basis instead.`,
            );
        }
        if (!isTrade(basis)) {
            if (transaction.type !== basis.type) {
                throw new RangeError(
                    `Correction transaction "${correctionId}" type must match its non-trade basis "${basisId}" type.`,
                );
            }
            continue;
        }
        if (!visible(basis)) {
            throw new RangeError(
                `Correction transaction "${correctionId}" is visible but its basis "${basisId}" is not visible at the recorded-at cutoff; the correction is refused rather than applied without its basis.`,
            );
        }
        if (!isTrade(transaction)
            || transaction.accountId !== basis.accountId
            || transaction.instrumentId !== basis.instrumentId
            || transaction.currency !== basis.currency
            || transaction.date.getTime() !== basis.date.getTime()) {
            throw new RangeError(
                `Correction transaction "${correctionId}" must be a Purchase/Sale quantity delta matching basis "${basisId}" account, instrument, currency and event date.`,
            );
        }
        const basisQuantity = basis.quantity;
        const correctionQuantity = transaction.quantity;
        const basisPrice = basis.unitPrice?.amount;
        const correctionPrice = transaction.unitPrice?.amount;
        if (basisQuantity === undefined || !Number.isFinite(basisQuantity) || basisQuantity <= 0
            || correctionQuantity === undefined || !Number.isFinite(correctionQuantity)
            || correctionQuantity <= 0
            || basisPrice === undefined || !Number.isFinite(basisPrice)
            || correctionPrice === undefined || !Number.isFinite(correctionPrice)) {
            throw new RangeError(
                `Correction transaction "${correctionId}" and basis "${basisId}" require positive finite quantities and unit prices.`,
            );
        }
        if (Math.abs(correctionPrice - basisPrice) > 1e-9) {
            throw new RangeError(
                `Correction transaction "${correctionId}" unit price differs from basis "${basisId}": a unit-price/cost-basis correction has no approved lot allocation and remains flag-for-review.`,
            );
        }
        // Holdings delta of the correction, restated in basis terms:
        // excess purchase (Sale correction) and excess sale
        // (Purchase correction) shrink the basis quantity; shortfall
        // corrections grow it.
        const holdingsDelta = transaction.type === InvestmentTransactionType.Purchase
            ? correctionQuantity
            : -correctionQuantity;
        const basisDelta = basis.type === InvestmentTransactionType.Purchase
            ? holdingsDelta
            : -holdingsDelta;
        const entry = folded.get(basisId) ?? {
            correctedQuantity: basisQuantity,
            correctionIds: [],
        };
        entry.correctedQuantity += basisDelta;
        entry.correctionIds.push(correctionId);
        folded.set(basisId, entry);
        correctionTransactionIds.add(correctionId);
    }
    const byBasisId = new Map<string, ResolvedTradeCorrection>();
    for (const [basisId, entry] of folded) {
        if (entry.correctedQuantity < -QUANTITY_TOLERANCE) {
            throw new RangeError(
                `Corrections ${entry.correctionIds.join(', ')} drive basis transaction "${basisId}" to a negative corrected quantity ${String(entry.correctedQuantity)}; refused rather than inventing lots.`,
            );
        }
        byBasisId.set(basisId, {
            basisTransactionId: basisId,
            correctedQuantity: Math.abs(entry.correctedQuantity) <= QUANTITY_TOLERANCE
                ? 0
                : entry.correctedQuantity,
            correctionIds: entry.correctionIds,
        });
    }
    return { byBasisId, correctionTransactionIds };
}

/**
 * Refuse a rights application whose entitlement basis was restated
 * between record date and allotment by a split/bonus: the evidenced
 * exercised quantity and the record-date entitlement would be in
 * different share terms, and no conversion is invented.
 */
export function assertNoInterveningQuantityAction(
    action: InvestmentCorporateAction,
    effectiveCorporateActions: readonly InvestmentCorporateAction[],
    asOfDate: Date,
    recordedAtCutoff: Date,
): void {
    const recordDate = action.recordDate as Date;
    for (const other of effectiveCorporateActions) {
        if (other === action || other.instrumentId !== action.instrumentId) {
            continue;
        }
        if (other.kind !== 'split' && other.kind !== 'bonus') {
            continue;
        }
        if (other.date.getTime() > recordDate.getTime()
            && other.date.getTime() <= action.date.getTime()
            && other.date.getTime() <= asOfDate.getTime()
            && other.recordedAt.getTime() <= recordedAtCutoff.getTime()) {
            throw new RangeError(
                `Rights corporate action ${action.eventId === undefined ? `for instrument "${action.instrumentId}"` : `event "${action.eventId}"`} cannot be applied: a ${other.kind} between the record date and allotment restates share terms, so record-date entitlement and evidenced exercised quantity are not comparable; refused rather than converting without evidenced adjusted terms.`,
            );
        }
    }
}

type LedgerEvent =
    | { readonly kind: 'transaction'; readonly date: Date; readonly recordedAt: Date; readonly order: number; readonly index: number; readonly transaction: InvestmentTransaction }
    | { readonly kind: 'action'; readonly date: Date; readonly recordedAt: Date; readonly order: number; readonly index: number; readonly action: InvestmentCorporateAction }
    | { readonly kind: 'rights-record'; readonly date: Date; readonly recordedAt: Date; readonly order: number; readonly index: number; readonly action: InvestmentCorporateAction };

function newMutablePosition(
    account: InvestmentLedgerAccountRef,
    instrument: InvestmentLedgerInstrumentRef,
): MutablePosition {
    return {
        account,
        instrument,
        lots: [],
        lotCursor: 0,
        openQuantity: 0,
        costBasisAmount: 0,
        openLotCount: 0,
        realizedGain: 0,
        dividendIncome: 0,
        interestIncome: 0,
        fees: 0,
        taxes: 0,
        dividendCredits: [],
        rightsRenunciationProceedsPaise: 0,
        rightsExercisedQuantity: 0,
        rightsEvents: [],
        rightsCashFlows: [],
        ledgerDividends: [],
        ledgerDividendsByAmount: new Map(),
    };
}

/**
 * One FIFO ledger replay over a fixed event timeline (Wave K3).
 *
 * The event list is built and sorted once; `advanceTo` applies the
 * prefix of events dated on or before a frontier date, so a series
 * of ascending as-of dates costs one pass over the ledger instead
 * of one full replay per date. Lot identity is preserved across
 * frontiers: the same lot objects are mutated in timeline order,
 * exactly as a from-scratch replay to that date would mutate its
 * own copies. Scalar accumulators (realised gain, income, fees,
 * taxes) and the maintained aggregates (`openQuantity`,
 * `costBasisAmount`, `openLotCount`) are updated per event in the
 * same order a replay accumulates them, so paise results are
 * identical; only float associativity of the cost-basis aggregate
 * can differ from a lot-by-lot reduce in the last ulp, far inside
 * the 1e-6-paise tolerance every paise consumer already applies.
 *
 * `analyzeInvestmentLedger` is one replay run to completion;
 * `analyzeInvestmentLedgerSeries` advances one replay across
 * dates when that is provably equivalent to per-date replay and
 * falls back to per-date replay otherwise.
 */
class LedgerReplay {
    private readonly accountById: ReadonlyMap<string, InvestmentLedgerAccountRef>;
    private readonly instrumentById: ReadonlyMap<string, InvestmentLedgerInstrumentRef>;
    private readonly positions = new Map<string, MutablePosition>();
    private readonly effectiveCorporateActions: InvestmentCorporateAction[];
    private readonly tradeCorrections: ReturnType<typeof resolveTradeCorrections>;
    /** Record-date open quantity per rights action (by index into effectiveCorporateActions). */
    private readonly rightsRecordQuantity = new Map<number, number>();
    private readonly unappliedByInstrumentId = new Map<string, UnappliedCorporateAction[]>();
    private readonly events: LedgerEvent[];
    private eventIndex = 0;
    private asOfDate: Date;
    private recordedAtCutoff: Date;

    public constructor(input: InvestmentLedgerAnalysisInput) {
        const {
            accounts,
            instruments,
            transactions,
            asOfDate,
            recordedAtCutoff = asOfDate,
            corporateActions = [],
            unappliedCorporateActions = [],
        } = input;
        if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) {
            throw new RangeError('Investment ledger analysis requires a valid as-of date.');
        }
        if (!(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
            throw new RangeError('Investment ledger analysis requires a valid recorded-at cutoff.');
        }
        this.asOfDate = asOfDate;
        this.recordedAtCutoff = recordedAtCutoff;
        assertUnique(accounts.map((item) => item.id.toString()), 'account');
        assertUnique(instruments.map((item) => item.id.toString()), 'instrument');
        assertUnique(transactions.map((item) => item.id.toString()), 'transaction');

        this.accountById = new Map(accounts.map((item) => [item.id.toString(), item] as const));
        this.instrumentById = new Map(instruments.map((item) => [item.id.toString(), item] as const));

        this.effectiveCorporateActions = validateAndResolveCorporateActions(
            corporateActions, this.accountById, this.instrumentById, recordedAtCutoff,
        );
        this.tradeCorrections = resolveTradeCorrections(
            transactions, asOfDate, recordedAtCutoff,
        );

        for (const [index, unapplied] of unappliedCorporateActions.entries()) {
            // Runtime guard for untrusted (plain-JS) callers: the static
            // type promises these fields, the projection must not trust it.
            if (typeof unapplied.eventId !== 'string' || unapplied.eventId.trim().length === 0
                || typeof unapplied.evidenceId !== 'string' || unapplied.evidenceId.trim().length === 0
                || typeof unapplied.instrumentId !== 'string' || unapplied.instrumentId.trim().length === 0
                || typeof unapplied.type !== 'string' || unapplied.type.trim().length === 0
                || typeof unapplied.reason !== 'string' || unapplied.reason.trim().length === 0
                || typeof unapplied.effectiveAt !== 'string'
                || !Number.isFinite(Date.parse(unapplied.effectiveAt))) {
                throw new RangeError(
                    `Unapplied corporate action ${String(index)} must carry eventId, evidenceId, instrumentId, type, a valid effectiveAt and a reason.`,
                );
            }
            if (APPLICABLE_CORPORATE_ACTION_TYPES.has(unapplied.type)) {
                throw new RangeError(
                    `Unapplied corporate action ${String(index)} has applicable type "${unapplied.type}": an applicable action must be applied or refused, never parked as unapplied.`,
                );
            }
            if (unapplied.type === 'symbol-change') {
                throw new RangeError(
                    `Unapplied corporate action ${String(index)} has identity-continuity type "symbol-change": holdings stay keyed by instrumentId, so a symbol change is never parked as unapplied.`,
                );
            }
            const bucket = this.unappliedByInstrumentId.get(unapplied.instrumentId) ?? [];
            bucket.push(unapplied);
            this.unappliedByInstrumentId.set(unapplied.instrumentId, bucket);
        }

        const effectiveCorporateActions = this.effectiveCorporateActions;
        this.events = [
            ...transactions.map((transaction, index) => ({
                kind: 'transaction' as const,
                date: transaction.date,
                recordedAt: transaction.recordedAt,
                order: 0,
                index,
                transaction,
            })),
            ...effectiveCorporateActions.map((action, index) => ({
                kind: 'action' as const,
                date: action.date,
                recordedAt: action.recordedAt,
                order: 1,
                index,
                action,
            })),
            // Entitlement snapshot at the record date, after same-day
            // transactions and actions (order 2). Sorting uses the
            // record date itself, not the later evidence recorded-at.
            ...effectiveCorporateActions.flatMap((action, index) =>
                action.kind === 'rights'
                    ? [{
                        kind: 'rights-record' as const,
                        date: action.recordDate as Date,
                        recordedAt: action.recordDate as Date,
                        order: 2,
                        index,
                        action,
                    }]
                    : []),
        ];
        // Same-day ordering: transactions, then corporate actions,
        // then the rights record-date snapshot, so entitlement sees
        // every same-day event regardless of recorded-at times.
        this.events.sort((left, right) =>
            left.date.getTime() - right.date.getTime()
            || left.order - right.order
            || left.recordedAt.getTime() - right.recordedAt.getTime()
            || left.index - right.index,
        );
    }

    /** Apply every remaining event (single-date replay). */
    public runAll(onOversell?: (error: InvestmentLedgerOversellError) => void): void {
        let firstOversell: InvestmentLedgerOversellError | undefined;
        while (this.eventIndex < this.events.length) {
            try {
                this.processEvent(this.events[this.eventIndex] as LedgerEvent);
            } catch (error) {
                // Only reconciliation requests further diagnostics. An oversell
                // is refused before any lot moves. Never return partial positions.
                if (!onOversell || !(error instanceof InvestmentLedgerOversellError)) {
                    throw error;
                }
                firstOversell ??= error;
                onOversell(error);
            }
            this.eventIndex += 1;
        }
        if (firstOversell) {throw firstOversell;}
    }

    /**
     * Advance the frontier to `date` (as-of and recorded-at cutoff
     * both move to it, the bitemporal snapshot semantics): apply
     * every not-yet-applied event dated on or before it. Events are
     * sorted by date first, so the applied set is always a prefix
     * and each event is applied exactly once across a series.
     * Only valid under the series eligibility conditions (every
     * event recorded on or before its date), which guarantee no
     * event in the prefix is cutoff-invisible.
     */
    public advanceTo(date: Date): void {
        this.asOfDate = date;
        this.recordedAtCutoff = date;
        while (this.eventIndex < this.events.length) {
            const event = this.events[this.eventIndex] as LedgerEvent;
            if (event.date.getTime() > date.getTime()) {
                break;
            }
            this.processEvent(event);
            this.eventIndex += 1;
        }
    }

    /**
     * Shape-validate every not-yet-applied transaction without
     * applying it. A from-scratch replay to the first series date
     * validates future-dated transactions too (known account and
     * instrument, matching currencies) even though it skips their
     * economics, so the incremental path performs the same checks
     * once, after advancing to the first date — applied events sort
     * before future ones, preserving which error is thrown first.
     */
    public validateRemainingTransactions(): void {
        for (let index = this.eventIndex; index < this.events.length; index += 1) {
            const event = this.events[index] as LedgerEvent;
            if (event.kind === 'transaction') {
                this.validateTransaction(event.transaction);
            }
        }
    }

    public results(
        latestValuation: ReadonlyMap<string, InvestmentValuationObservation>,
        materialize: 'lots' | 'aggregates',
    ): InvestmentLedgerPosition[] {
        return [...this.positions.values()]
            .map((position) => toPositionResult(
                position,
                latestValuation.get(position.instrument.id.toString()),
                [...(this.unappliedByInstrumentId.get(position.instrument.id.toString()) ?? [])],
                materialize,
            ))
            .sort((left, right) =>
                left.instrumentName.localeCompare(right.instrumentName)
                || left.accountId.localeCompare(right.accountId),
            );
    }

    /**
     * The checks a replay performs for every transaction, applied
     * or cutoff-skipped: valid dates, known account, and (for
     * funding events) matching currency, otherwise known
     * instrument and matching account/instrument/transaction
     * currencies. Returns the resolved references for application.
     */
    private validateTransaction(transaction: InvestmentTransaction): {
        readonly account: InvestmentLedgerAccountRef;
        readonly instrument: InvestmentLedgerInstrumentRef | null;
    } {
        if (!(transaction.date instanceof Date) || !Number.isFinite(transaction.date.getTime())
            || !(transaction.recordedAt instanceof Date) || !Number.isFinite(transaction.recordedAt.getTime())) {
            throw new RangeError('Investment transaction dates must be valid.');
        }
        const account = this.accountById.get(transaction.accountId);
        if (account === undefined) {
            throw new RangeError(`Investment transaction references unknown account "${transaction.accountId}".`);
        }
        // Mission 9 S7: Deposit/Withdrawal are cash-only funding
        // events. They have no instrument and no position, so they
        // are validated (known account, matching currency, as-of
        // cutoff) and skipped before any instrument lookup. Their
        // cash effect is visible through the cash reconciliation,
        // not through a position.
        if (
            transaction.type === InvestmentTransactionType.Deposit
            || transaction.type === InvestmentTransactionType.Withdrawal
        ) {
            if (transaction.currency !== account.currency) {
                throw new RangeError('Investment account and transaction currencies must match; FX conversion is not performed.');
            }
            return { account, instrument: null };
        }
        const instrument = this.instrumentById.get(transaction.instrumentId);
        if (instrument === undefined) {
            throw new RangeError(`Investment transaction references unknown instrument "${transaction.instrumentId}".`);
        }
        if (account.currency !== instrument.currency || transaction.currency !== instrument.currency) {
            throw new RangeError('Investment account, instrument and transaction currencies must match; FX conversion is not performed.');
        }
        return { account, instrument };
    }

    private processEvent(event: LedgerEvent): void {
        const { asOfDate, recordedAtCutoff, positions } = this;
        if (event.kind === 'rights-record') {
            if (event.action.recordedAt.getTime() <= recordedAtCutoff.getTime()
                && event.date.getTime() <= asOfDate.getTime()) {
                const position = [...positions.values()].find(
                    (candidate) => candidate.instrument.id.toString() === event.action.instrumentId
                        && candidate.account.id.toString() === event.action.accountId,
                );
                this.rightsRecordQuantity.set(
                    event.index,
                    position === undefined ? 0 : position.openQuantity,
                );
            }
            return;
        }
        if (event.kind === 'action') {
            if (event.action.kind === 'rights'
                && event.action.date.getTime() <= asOfDate.getTime()
                && event.action.recordedAt.getTime() <= recordedAtCutoff.getTime()) {
                assertNoInterveningQuantityAction(
                    event.action, this.effectiveCorporateActions, asOfDate, recordedAtCutoff,
                );
            }
            applyCorporateAction(
                event.action, positions, asOfDate, recordedAtCutoff,
                this.rightsRecordQuantity.get(event.index),
            );
            return;
        }
        const { transaction } = event;
        const { account, instrument } = this.validateTransaction(transaction);
        if (instrument === null
            || transaction.type === InvestmentTransactionType.Deposit
            || transaction.type === InvestmentTransactionType.Withdrawal) {
            // Funding event: validated, no position (see
            // validateTransaction). The type checks also narrow
            // the switch below to position-bearing types.
            return;
        }
        if (transaction.date.getTime() > asOfDate.getTime()
            || transaction.recordedAt.getTime() > recordedAtCutoff.getTime()) {
            return;
        }
        // Folded trade corrections are not lot events: the basis
        // event below is processed at its corrected quantity.
        if (this.tradeCorrections.correctionTransactionIds.has(transaction.id.toString())) {
            return;
        }
        const corrected = this.tradeCorrections.byBasisId.get(transaction.id.toString());
        if (corrected !== undefined && corrected.correctedQuantity === 0
            && !positions.has(positionKey(transaction.accountId, transaction.instrumentId))) {
            return;
        }

        const key = positionKey(transaction.accountId, transaction.instrumentId);
        let position = positions.get(key);
        if (position === undefined) {
            position = newMutablePosition(account, instrument);
            positions.set(key, position);
        }

        switch (transaction.type) {
            case InvestmentTransactionType.Purchase: {
                const quantity = corrected?.correctedQuantity ?? requiredQuantity(transaction);
                const unitPrice = requiredUnitPrice(transaction).amount;
                if (quantity > QUANTITY_TOLERANCE) {
                    position.lots.push({ remainingQuantity: quantity, unitCost: unitPrice });
                    position.openQuantity += quantity;
                    position.costBasisAmount += quantity * unitPrice;
                    position.openLotCount += 1;
                }
                break;
            }
            case InvestmentTransactionType.Sale: {
                const quantity = corrected?.correctedQuantity ?? requiredQuantity(transaction);
                const salePrice = requiredUnitPrice(transaction).amount;
                const cost = consumeFifoLots(position, quantity, transaction);
                position.costBasisAmount -= cost;
                position.realizedGain += (salePrice * quantity) - cost;
                break;
            }
            case InvestmentTransactionType.Dividend: {
                position.dividendIncome += transaction.cashAmount.amount;
                const amountPaise = transaction.cashAmount.amount * 100;
                const entry = {
                    transactionId: transaction.id.toString(),
                    dateMs: transaction.date.getTime(),
                    amountPaise: Math.abs(amountPaise - Math.round(amountPaise)) <= MINOR_UNIT_TOLERANCE_PAISE
                        ? Math.round(amountPaise)
                        : null,
                };
                position.ledgerDividends.push(entry);
                if (entry.amountPaise !== null) {
                    const bucket = position.ledgerDividendsByAmount.get(entry.amountPaise) ?? [];
                    bucket.push(entry);
                    position.ledgerDividendsByAmount.set(entry.amountPaise, bucket);
                }
                break;
            }
            case InvestmentTransactionType.Interest:
                position.interestIncome += transaction.cashAmount.amount;
                break;
            case InvestmentTransactionType.Fee:
                position.fees += -transaction.cashAmount.amount;
                break;
            case InvestmentTransactionType.Tax:
                position.taxes += -transaction.cashAmount.amount;
                break;
            case InvestmentTransactionType.Transfer: {
                // Mission 9 S7: a transfer relocates lots between two
                // accounts of the same currency at their existing unit
                // costs. It books NO realised gain in either account:
                // the destination inherits the moved lots, and the
                // source keeps only what was not moved. Lots move
                // oldest-first from the source. Moved lots are
                // appended after the destination's existing lots, so
                // FIFO in the destination consumes its own purchases
                // first: a lot's FIFO order is its entry into that
                // account, and the moved lots enter the destination
                // at the transfer date.
                const quantity = requiredQuantity(transaction);
                const destinationAccountId = transaction.destinationAccountId as string;
                if (destinationAccountId === transaction.accountId) {
                    throw new RangeError('Investment transfer destination account must differ from the source account.');
                }
                const destinationAccount = this.accountById.get(destinationAccountId);
                if (destinationAccount === undefined) {
                    throw new RangeError(`Investment transfer references unknown destination account "${destinationAccountId}".`);
                }
                if (destinationAccount.currency !== transaction.currency) {
                    throw new RangeError('Investment transfer source and destination accounts must share a currency; FX conversion is not performed.');
                }
                const destinationKey = positionKey(destinationAccountId, transaction.instrumentId);
                let destination = positions.get(destinationKey);
                if (destination === undefined) {
                    destination = newMutablePosition(destinationAccount, instrument);
                    positions.set(destinationKey, destination);
                }
                const moved = moveFifoLots(position, quantity, transaction);
                const movedCost = moved.reduce(
                    (total, lot) => total + (lot.remainingQuantity * lot.unitCost),
                    0,
                );
                position.costBasisAmount -= movedCost;
                destination.lots.push(...moved);
                destination.openQuantity += quantity;
                destination.costBasisAmount += movedCost;
                destination.openLotCount += moved.filter(
                    (lot) => lot.remainingQuantity > QUANTITY_TOLERANCE,
                ).length;
                break;
            }
            default: {
                const exhaustiveType: never = transaction.type;
                throw new RangeError(`Unsupported investment transaction type: ${String(exhaustiveType)}`);
            }
        }
    }
}

/**
 * Builds deterministic account/instrument positions from immutable ledger
 * events using FIFO cost basis. Prices are selected only from observations
 * dated on or before asOfDate. No market-data lookup, FX conversion, tax
 * calculation, or investment recommendation is performed.
 *
 * Money amounts are major units (rupees); the returned positions carry
 * the same unit. Consumers that report integer paise must convert with
 * `amount * 100` and reject values that are not whole paise.
 */
export function analyzeInvestmentLedger(
    input: InvestmentLedgerAnalysisInput & {
        /** Collect each FIFO rejection for reconciliation. The projection still throws. */
        readonly onOversell?: (error: InvestmentLedgerOversellError) => void;
    },
): InvestmentLedgerPosition[] {
    const replay = new LedgerReplay(input);
    replay.runAll(input.onOversell);
    const latestValuation = selectLatestValuations(
        input.valuations,
        new Map(input.instruments.map((item) => [item.id.toString(), item] as const)),
        input.asOfDate,
        input.recordedAtCutoff ?? input.asOfDate,
    );
    return replay.results(latestValuation, 'lots');
}

/** Ledger input for a dated series; each date is its own as-of/recorded-at cutoff. */
export type InvestmentLedgerSeriesInput = Omit<
    InvestmentLedgerAnalysisInput,
    'asOfDate' | 'recordedAtCutoff'
>;

/**
 * Whether advancing one replay across ascending snapshot dates is
 * provably identical to replaying from scratch at each date
 * (as-of = recorded-at cutoff = snapshot date). Incremental
 * replay is exact only when visibility is monotone in event date:
 *
 * - Every transaction and corporate action is recorded on or
 *   before its effective date (rights: on or before the record
 *   date, when entitlement is captured), so an event is visible
 *   at a snapshot exactly when its date is on or before it, and
 *   events apply in timeline order as the frontier advances. A
 *   late-recorded early event would have to be inserted before
 *   already-applied later events (restating FIFO relief), which a
 *   forward frontier cannot do.
 * - No trade corrections: correction folding is resolved against
 *   the cutoff, so a correction becoming visible restates its
 *   basis trade's quantity retroactively.
 * - No corporate-action eventId repeats: supersession resolves
 *   the latest version recorded at or before the cutoff, so the
 *   applied version can change as the frontier advances.
 *
 * Anything else — including malformed dates, which the per-date
 * replay refuses with its own errors — falls back to exact
 * per-date replay. The check only reads; it never throws and
 * never relaxes a refusal.
 */
function canReplayIncrementally(input: InvestmentLedgerSeriesInput): boolean {
    for (const transaction of input.transactions) {
        if (transaction.correctionOfTransactionId !== undefined) {
            return false;
        }
        if (!(transaction.date instanceof Date) || !Number.isFinite(transaction.date.getTime())
            || !(transaction.recordedAt instanceof Date) || !Number.isFinite(transaction.recordedAt.getTime())
            || transaction.recordedAt.getTime() > transaction.date.getTime()) {
            return false;
        }
    }
    const seenEventIds = new Set<string>();
    for (const action of input.corporateActions ?? []) {
        if (!(action.date instanceof Date) || !Number.isFinite(action.date.getTime())
            || !(action.recordedAt instanceof Date) || !Number.isFinite(action.recordedAt.getTime())
            || action.recordedAt.getTime() > action.date.getTime()) {
            return false;
        }
        if (action.kind === 'rights'
            && (!(action.recordDate instanceof Date) || !Number.isFinite(action.recordDate.getTime())
                || action.recordedAt.getTime() > action.recordDate.getTime())) {
            return false;
        }
        if (action.eventId !== undefined) {
            if (seenEventIds.has(action.eventId)) {
                return false;
            }
            seenEventIds.add(action.eventId);
        }
    }
    return true;
}

/**
 * Positions at each of `dates`, with bitemporal snapshot
 * semantics: at date D only events effective and recorded on or
 * before D are visible — exactly
 * `analyzeInvestmentLedger({...input, asOfDate: D, recordedAtCutoff: D})`
 * per date, including paise results, lot identity/order,
 * corporate actions (split/bonus pro-rata inheritance of relief
 * order, dividend credits, rights entitlement) and fail-closed
 * refusals.
 *
 * When `canReplayIncrementally` holds, one replay advances across
 * the ascending distinct dates: O(transactions + actions +
 * valuations + dates × positions) instead of
 * O(dates × ledger). Per-date materialisation copies each
 * position's credit/event lists, so output size still bounds the
 * per-date cost. Otherwise each distinct date is replayed from
 * scratch, preserving the retroactive semantics (late-recorded
 * events, correction folding, action supersession) exactly.
 * Duplicate dates share one result; results align with `dates`
 * order. No dates means no replay and no validation, matching
 * per-date replay over an empty date list.
 */
export function analyzeInvestmentLedgerSeries(
    input: InvestmentLedgerSeriesInput,
    dates: readonly Date[],
): InvestmentLedgerPosition[][] {
    for (const date of dates) {
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
            throw new RangeError('Investment ledger analysis requires a valid as-of date.');
        }
    }
    if (dates.length === 0) {
        return [];
    }
    const distinctDates = [...new Map(dates.map((date) => [date.getTime(), date] as const)).values()]
        .sort((left, right) => left.getTime() - right.getTime());
    const byTime = new Map<number, InvestmentLedgerPosition[]>();
    if (!canReplayIncrementally(input)) {
        for (const date of distinctDates) {
            byTime.set(date.getTime(), analyzeInvestmentLedger({
                ...input,
                asOfDate: date,
                recordedAtCutoff: date,
            }));
        }
    } else {
        const maxDate = distinctDates[distinctDates.length - 1] as Date;
        const replay = new LedgerReplay({
            ...input,
            asOfDate: maxDate,
            recordedAtCutoff: maxDate,
        });
        const instrumentById = new Map(
            input.instruments.map((item) => [item.id.toString(), item] as const),
        );
        const valuations = new ValuationCursor(input.valuations);
        for (const [index, date] of distinctDates.entries()) {
            replay.advanceTo(date);
            if (index === 0) {
                // Match first-date replay error precedence: future
                // transactions are shape-validated, then valuations,
                // before any snapshot is emitted.
                replay.validateRemainingTransactions();
                validateValuations(input.valuations, instrumentById);
            }
            valuations.advanceTo(date.getTime());
            byTime.set(date.getTime(), replay.results(valuations.selection, 'aggregates'));
        }
    }
    return dates.map((date) => byTime.get(date.getTime()) as InvestmentLedgerPosition[]);
}

/**
 * Applies one corporate action to every open position in the instrument.
 * An action dated after the as-of date, or on a position with no open
 * quantity, is a no-op and never creates a position.
 *
 * Fail-closed at the action site (Mission 9, S5): a split is checked
 * before anything is mutated — every affected lot's restated quantity
 * must be a whole number of shares and its restated unit cost a whole
 * number of paise, both within 1e-6 — and a dividend's credit must be
 * a whole number of paise. A failing action is refused with an error
 * naming the action (`eventId`, `instrumentId`) and exposing the
 * residual; nothing is rounded, dropped or partially applied. The
 * owner-confirmed sub-paise rule (ruling 5B, 2026-12-19) is to
 * refuse: no residual is rounded away or absorbed.
 */
function applyCorporateAction(
    action: InvestmentCorporateAction,
    positions: ReadonlyMap<string, MutablePosition>,
    asOfDate: Date,
    recordedAtCutoff: Date,
    rightsRecordQuantity?: number
): void {
    if (action.date.getTime() > asOfDate.getTime()
        || action.recordedAt.getTime() > recordedAtCutoff.getTime()) {
        return;
    }
    const label = action.eventId === undefined
        ? `instrument "${action.instrumentId}"`
        : `event "${action.eventId}" for instrument "${action.instrumentId}"`;
    if (action.kind === 'split') {
        const ratio = action.ratio as number;
        // Phase 1: check every affected lot before mutating any of them.
        const refusals: string[] = [];
        for (const position of positions.values()) {
            if (position.instrument.id.toString() !== action.instrumentId) {
                continue;
            }
            const openQuantity = position.openQuantity;
            if (openQuantity <= QUANTITY_TOLERANCE) {
                continue;
            }
            for (const lot of position.lots) {
                if (lot.remainingQuantity <= QUANTITY_TOLERANCE) {
                    continue;
                }
                const restatedQuantity = lot.remainingQuantity * ratio;
                const quantityResidual = restatedQuantity - Math.round(restatedQuantity);
                if (Math.abs(quantityResidual) > 1e-6) {
                    refusals.push(
                        `restated quantity ${String(restatedQuantity)} shares leaves a residual of ${String(quantityResidual)} shares`,
                    );
                }
                const restatedUnitCostPaise = (lot.unitCost / ratio) * 100;
                const paiseResidual = restatedUnitCostPaise - Math.round(restatedUnitCostPaise);
                if (Math.abs(paiseResidual) > MINOR_UNIT_TOLERANCE_PAISE) {
                    refusals.push(
                        `restated unit cost ${formatRupees(lot.unitCost / ratio)} leaves a residual of ${String(paiseResidual)} paise`,
                    );
                }
            }
        }
        if (refusals.length > 0) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: ${refusals.join('; ')}. `
                + 'The action is refused rather than rounding a holding or a cost basis to fit the split.',
            );
        }
        // Phase 2: all lots representable; restate them.
        for (const position of positions.values()) {
            if (position.instrument.id.toString() !== action.instrumentId) {
                continue;
            }
            const openQuantity = position.openQuantity;
            if (openQuantity <= QUANTITY_TOLERANCE) {
                continue;
            }
            for (const lot of position.lots) {
                lot.remainingQuantity *= ratio;
                lot.unitCost /= ratio;
            }
            position.openQuantity *= ratio;
            // Restatement can move a residual lot across the
            // quantity tolerance; recount exactly (this loop is
            // already O(lots) for the split itself). Cost basis is
            // unchanged: quantity and unit cost scale inversely.
            position.openLotCount = position.lots.filter(
                (lot) => lot.remainingQuantity > QUANTITY_TOLERANCE,
            ).length;
        }
        return;
    }
    if (action.kind === 'dividend') {
        const amountPerShareMinorUnits = action.amountPerShareMinorUnits as number;
        // Phase 1: check every affected position's credit before crediting any of them.
        const credits: Array<{ position: MutablePosition; creditPaise: number }> = [];
        const refusals: string[] = [];
        for (const position of positions.values()) {
            if (position.instrument.id.toString() !== action.instrumentId) {
                continue;
            }
            const openQuantity = position.openQuantity;
            if (openQuantity <= QUANTITY_TOLERANCE) {
                continue;
            }
            const creditPaise = openQuantity * amountPerShareMinorUnits;
            const paiseResidual = creditPaise - Math.round(creditPaise);
            if (Math.abs(paiseResidual) > MINOR_UNIT_TOLERANCE_PAISE) {
                refusals.push(
                    `dividend credit for ${String(openQuantity)} shares at ${String(amountPerShareMinorUnits)} paise per share `
                    + `is ${String(creditPaise)} paise, leaving a residual of ${String(paiseResidual)} paise`,
                );
            } else {
                credits.push({ position, creditPaise: Math.round(creditPaise) });
            }
        }
        if (refusals.length > 0) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: ${refusals.join('; ')}. `
                + 'The action is refused rather than rounding the dividend credit to fit whole paise.',
            );
        }
        // Phase 2: credit each position in whole paise.
        for (const { position, creditPaise } of credits) {
            position.dividendIncome += creditPaise / 100;
            position.dividendCredits.push({
                eventId: action.eventId ?? '',
                ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                dateMs: action.date.getTime(),
                creditPaise,
            });
        }
        return;
    }
    if (action.kind === 'rights') {
        const position = [...positions.values()].find(
            (candidate) => candidate.instrument.id.toString() === action.instrumentId
                && candidate.account.id.toString() === action.accountId,
        );
        if (rightsRecordQuantity === undefined) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: no record-date holdings snapshot was captured, so entitlement is not evidenced; refused rather than measuring from the allotment-date position.`,
            );
        }
        const entitlement = rightsRecordQuantity * (action.ratio as number);
        const residual = entitlement - Math.round(entitlement);
        if (Math.abs(residual) > 1e-6) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: rights entitlement ${String(entitlement)} shares leaves a residual of ${String(residual)} shares. `
                + 'The action is refused rather than rounding a fractional rights entitlement.',
            );
        }
        const exercised = action.exercisedQuantity as number;
        const renounced = action.renouncedQuantity ?? 0;
        if (exercised + renounced > Math.round(entitlement)) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: exercised ${String(exercised)} plus renounced ${String(renounced)} exceeds evidenced entitlement ${String(Math.round(entitlement))} shares for account "${String(action.accountId)}".`,
            );
        }
        if (position === undefined) {
            if (exercised > 0 || renounced > 0) {
                throw new RangeError(
                    `Corporate action ${label} cannot be applied: no open position for account "${String(action.accountId)}" evidences the entitlement.`,
                );
            }
            return;
        }
        // Lapsed entitlement (entitlement - exercised - renounced)
        // carries no invented value. Exercised shares are a new lot
        // at subscription cost; renunciation proceeds are credited
        // only as evidenced, in whole paise.
        if (exercised > 0) {
            position.lots.push({
                remainingQuantity: exercised,
                unitCost: (action.subscriptionPriceMinorUnits as number) / 100,
            });
            position.openQuantity += exercised;
            position.costBasisAmount += exercised
                * ((action.subscriptionPriceMinorUnits as number) / 100);
            position.openLotCount += 1;
            position.rightsExercisedQuantity += exercised;
        }
        position.rightsRenunciationProceedsPaise += action.renouncedProceedsMinorUnits ?? 0;
        position.rightsEvents.push({
            ...(action.eventId === undefined ? {} : { eventId: action.eventId }),
            ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
            recordDate: (action.recordDate as Date).toISOString(),
            allotmentDate: action.date.toISOString(),
            recordQuantity: rightsRecordQuantity,
            entitlementQuantity: Math.round(entitlement),
            exercisedQuantity: exercised,
            renouncedQuantity: renounced,
            lapsedQuantity: Math.round(entitlement) - exercised - renounced,
            subscriptionPriceMinorUnits: action.subscriptionPriceMinorUnits as number,
            subscriptionCostMinorUnits: exercised * (action.subscriptionPriceMinorUnits as number),
            renouncedProceedsMinorUnits: action.renouncedProceedsMinorUnits ?? 0,
        });
        const subscriptionPaise = exercised * (action.subscriptionPriceMinorUnits as number);
        if (!Number.isSafeInteger(subscriptionPaise)) {
            throw new RangeError(
                `Corporate action ${label} subscription payment exceeds the supported integer-paise range; refused.`,
            );
        }
        if (subscriptionPaise > 0 || (action.renouncedProceedsMinorUnits ?? 0) > 0) {
            position.rightsCashFlows.push({
                eventId: action.eventId ?? '',
                ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                dateMs: action.date.getTime(),
                subscriptionPaise,
                renunciationProceedsPaise: action.renouncedProceedsMinorUnits ?? 0,
            });
        }
        return;
    }
    // Bonus (owner-confirmed zero-cost rule, ruling 2A, 2026-12-19;
    // Mission 10; pro-rata split ruling 3A): zero-cost sub-lots for
    // the additional quantity, split across the lots open at the
    // action date in proportion to each lot's quantity, so total
    // cost basis is unchanged and average cost dilutes — no market
    // value is invented. Each per-lot allocation must be a whole
    // number of shares (checked for every affected position before
    // any lot is added): a fractional entitlement or an ambiguous
    // fractional pro-rata allocation is refused, exactly like a
    // split — never rounded away or reallocated (ruling 5B).
    // Sub-lots append in source-lot order, so FIFO relief order is
    // unchanged from the former single bonus lot.
    const bonusRefusals: string[] = [];
    const bonusLots: Array<{ position: MutablePosition; quantities: number[] }> = [];
    for (const position of positions.values()) {
        if (position.instrument.id.toString() !== action.instrumentId) {
            continue;
        }
        const openQuantity = position.openQuantity;
        if (openQuantity <= QUANTITY_TOLERANCE) {
            continue;
        }
        const sourceQuantities = position.lots
            .filter((lot) => lot.remainingQuantity > QUANTITY_TOLERANCE)
            .map((lot) => lot.remainingQuantity);
        try {
            bonusLots.push({
                position,
                quantities: allocateBonusQuantityProRata(
                    sourceQuantities, action.ratio as number, label,
                ),
            });
        } catch (error) {
            bonusRefusals.push(error instanceof Error ? error.message : String(error));
        }
    }
    if (bonusRefusals.length > 0) {
        throw new RangeError(
            `Corporate action ${label} cannot be applied: ${bonusRefusals.join('; ')}. `
            + 'The action is refused rather than rounding a fractional bonus entitlement.',
        );
    }
    for (const { position, quantities } of bonusLots) {
        for (const quantity of quantities) {
            if (quantity <= 0) {continue;}
            position.lots.push({ remainingQuantity: quantity, unitCost: 0 });
            position.openQuantity += quantity;
            position.openLotCount += 1;
        }
    }
}

function formatRupees(amount: number): string {
    return `₹${amount.toFixed(2)}`;
}

/**
 * Shape-validate every valuation, visible or not: a replay
 * refuses malformed evidence even when its dates fall after the
 * cutoff. Iterates in input order so the first refusal matches
 * the interleaved validate-and-select this was split from.
 */
function validateValuations(
    valuations: readonly InvestmentValuationObservation[],
    instruments: ReadonlyMap<string, InvestmentLedgerInstrumentRef>,
): void {
    for (const valuation of valuations) {
        const instrument = instruments.get(valuation.instrumentId);
        if (instrument === undefined) {
            throw new RangeError(`Valuation references unknown instrument "${valuation.instrumentId}".`);
        }
        // Structural Money check, not instanceof: the bundled
        // dashboard runtime carries its own copy of the Money
        // class, so class identity differs across module graphs
        // while the value contract (finite non-negative amount,
        // matching currency) is what must hold.
        const price: unknown = valuation.price;
        if (price === null || typeof price !== 'object'
            || !Number.isFinite((price as { amount?: unknown }).amount)
            || (price as { amount: number }).amount < 0) {
            throw new RangeError('Investment valuation price must be a non-negative finite Money value.');
        }
        if (valuation.price.currency !== instrument.currency) {
            throw new RangeError('Investment valuation currency must match the instrument currency.');
        }
        if (!(valuation.asOf instanceof Date) || !Number.isFinite(valuation.asOf.getTime())
            || !(valuation.recordedAt instanceof Date) || !Number.isFinite(valuation.recordedAt.getTime())) {
            throw new RangeError('Investment valuation dates must be valid.');
        }
        const sourceType: unknown = valuation.sourceType;
        if (sourceType !== 'manual' && sourceType !== 'provider') {
            throw new RangeError('Investment valuation source type must be manual or provider.');
        }
        if (typeof valuation.sourceName !== 'string' || valuation.sourceName.trim().length === 0) {
            throw new RangeError('Investment valuation source name cannot be empty.');
        }
    }
}

function selectLatestValuations(
    valuations: readonly InvestmentValuationObservation[],
    instruments: ReadonlyMap<string, InvestmentLedgerInstrumentRef>,
    asOfDate: Date,
    recordedAtCutoff: Date
): Map<string, InvestmentValuationObservation> {
    validateValuations(valuations, instruments);
    const selected = new Map<string, InvestmentValuationObservation>();
    for (const valuation of valuations) {
        // Both the valuation's effective date and the date it entered the
        // system must be visible at the requested point in time.
        if (valuation.asOf.getTime() > asOfDate.getTime()
            || valuation.recordedAt.getTime() > recordedAtCutoff.getTime()) {
            continue;
        }

        const current = selected.get(valuation.instrumentId);
        if (current === undefined
            || valuation.asOf.getTime() > current.asOf.getTime()
            || (valuation.asOf.getTime() === current.asOf.getTime()
                && valuation.recordedAt.getTime() > current.recordedAt.getTime())) {
            selected.set(valuation.instrumentId, valuation);
        }
    }
    return selected;
}

/**
 * Incremental latest-valuation selection for a snapshot series
 * (as-of = recorded-at cutoff = snapshot date): a valuation
 * becomes visible at max(asOf, recordedAt) and then competes on
 * (asOf, recordedAt) with input order breaking exact ties —
 * the same winner `selectLatestValuations` picks from the
 * visible set at each date, without rescanning every valuation
 * per date. Construction only reads dates defensively (malformed
 * evidence gets NaN visibility and is never inserted);
 * `validateValuations` remains the fail-closed check and runs
 * before the first selection is read.
 */
class ValuationCursor {
    public readonly selection = new Map<string, InvestmentValuationObservation>();
    private readonly entries: Array<{
        readonly valuation: InvestmentValuationObservation;
        readonly index: number;
        readonly visibleMs: number;
    }>;
    private readonly bestIndexByInstrumentId = new Map<string, number>();
    private entryIndex = 0;

    public constructor(valuations: readonly InvestmentValuationObservation[]) {
        const timeMs = (value: unknown): number =>
            value instanceof Date && Number.isFinite(value.getTime()) ? value.getTime() : Number.NaN;
        this.entries = valuations
            .map((valuation, index) => ({
                valuation,
                index,
                visibleMs: Math.max(timeMs(valuation.asOf), timeMs(valuation.recordedAt)),
            }))
            .sort((left, right) => left.visibleMs - right.visibleMs || left.index - right.index);
    }

    public advanceTo(dateMs: number): void {
        while (this.entryIndex < this.entries.length) {
            const entry = this.entries[this.entryIndex] as {
                readonly valuation: InvestmentValuationObservation;
                readonly index: number;
                readonly visibleMs: number;
            };
            if (!(entry.visibleMs <= dateMs)) {
                break;
            }
            this.entryIndex += 1;
            const { valuation } = entry;
            const current = this.selection.get(valuation.instrumentId);
            if (current === undefined
                || valuation.asOf.getTime() > current.asOf.getTime()
                || (valuation.asOf.getTime() === current.asOf.getTime()
                    && (valuation.recordedAt.getTime() > current.recordedAt.getTime()
                        || (valuation.recordedAt.getTime() === current.recordedAt.getTime()
                            && entry.index
                                < (this.bestIndexByInstrumentId.get(valuation.instrumentId) as number))))) {
                this.selection.set(valuation.instrumentId, valuation);
                this.bestIndexByInstrumentId.set(valuation.instrumentId, entry.index);
            }
        }
    }
}

/**
 * One-to-one matching between corporate-action dividend credits
 * and ledger `Dividend` transactions of exactly equal whole-paise
 * amount inside the documented window. A credit can duplicate at
 * most one ledger payment and a ledger payment at most one credit,
 * so two legitimate equal entitlements with two ledger payments
 * warn twice — never as the four-pair cross product a many-to-many
 * scan produced — and duplicate source records on either side warn
 * at most once per record on the other side. Neither record is
 * removed or adjusted; this only pairs the warnings.
 *
 * Deterministic, input-order independent pairing, per amount:
 * credits are taken in (date, eventId, evidenceId) order and each
 * consumes the earliest still-unmatched ledger dividend in its
 * window, ledger dividends ordered by (date, transactionId).
 * Every window has the same length, so credit date order is also
 * window-end order, and earliest-available assignment is the
 * classic maximum matching for points against intervals: no
 * pairing warns more entitlements, and an early credit cannot
 * consume the only ledger payment a later credit could match
 * while leaving its own earlier alternative unmatched. Warnings
 * are returned sorted by (corporate-action date, eventId,
 * transaction date, transactionId).
 */
function possibleDividendDoubleCounts(
    position: MutablePosition,
): PossibleDividendDoubleCount[] {
    const warnings: PossibleDividendDoubleCount[] = [];
    const creditsByAmount = new Map<number, MutablePosition['dividendCredits']>();
    for (const credit of position.dividendCredits) {
        if (credit.eventId === '') {
            continue;
        }
        const bucket = creditsByAmount.get(credit.creditPaise) ?? [];
        bucket.push(credit);
        creditsByAmount.set(credit.creditPaise, bucket);
    }
    for (const [amountPaise, credits] of creditsByAmount) {
        const ledgerDividends = [...(position.ledgerDividendsByAmount.get(amountPaise) ?? [])]
            .sort((left, right) => left.dateMs - right.dateMs
                || left.transactionId.localeCompare(right.transactionId));
        const orderedCredits = [...credits].sort((left, right) => left.dateMs - right.dateMs
            || left.eventId.localeCompare(right.eventId)
            || (left.evidenceId ?? '').localeCompare(right.evidenceId ?? ''));
        let nextLedgerIndex = 0;
        for (const credit of orderedCredits) {
            const windowStartMs = credit.dateMs - DIVIDEND_DOUBLE_COUNT_WINDOW_BEFORE_MS;
            const windowEndMs = credit.dateMs + DIVIDEND_DOUBLE_COUNT_WINDOW_AFTER_MS;
            // Credits ascend by date, so window starts never move
            // backwards: a ledger dividend before this window start
            // is before every later window start too.
            while (nextLedgerIndex < ledgerDividends.length
                && (ledgerDividends[nextLedgerIndex] as { dateMs: number }).dateMs < windowStartMs) {
                nextLedgerIndex += 1;
            }
            const ledgerDividend = ledgerDividends[nextLedgerIndex];
            if (ledgerDividend === undefined || ledgerDividend.dateMs > windowEndMs) {
                continue;
            }
            nextLedgerIndex += 1;
            warnings.push({
                eventId: credit.eventId,
                ...(credit.evidenceId === undefined ? {} : { evidenceId: credit.evidenceId }),
                transactionId: ledgerDividend.transactionId,
                amountPaise,
                corporateActionDate: new Date(credit.dateMs).toISOString(),
                transactionDate: new Date(ledgerDividend.dateMs).toISOString(),
            });
        }
    }
    return warnings.sort((left, right) =>
        left.corporateActionDate.localeCompare(right.corporateActionDate)
        || left.eventId.localeCompare(right.eventId)
        || left.transactionDate.localeCompare(right.transactionDate)
        || left.transactionId.localeCompare(right.transactionId));
}

function toPositionResult(
    position: MutablePosition,
    valuation: InvestmentValuationObservation | undefined,
    unappliedCorporateActions: readonly UnappliedCorporateAction[],
    materialize: 'lots' | 'aggregates'
): InvestmentLedgerPosition {
    // 'lots' (single-date replay) reduces the lot list exactly as
    // before; 'aggregates' (series replay) reads the maintained
    // per-event aggregates so materialising a snapshot date is
    // O(positions), not O(lots). Both describe the same lots; see
    // LedgerReplay for the float-associativity note.
    const quantity = materialize === 'lots'
        ? position.lots.reduce((total, lot) => total + lot.remainingQuantity, 0)
        : position.openQuantity;
    const costBasisAmount = materialize === 'lots'
        ? position.lots.reduce(
            (total, lot) => total + (lot.remainingQuantity * lot.unitCost),
            0
        )
        : position.costBasisAmount;
    const currency = position.instrument.currency;
    const marketValueAmount = valuation === undefined
        ? null
        : quantity * valuation.price.amount;
    const costBasis = new Money(costBasisAmount, position.instrument.currency);

    return {
        accountId: position.account.id.toString(),
        instrumentId: position.instrument.id.toString(),
        instrumentName: position.instrument.name,
        currency,
        quantity: normalizeQuantity(quantity),
        openLotCount: materialize === 'lots'
            ? position.lots.filter((lot) => lot.remainingQuantity > QUANTITY_TOLERANCE).length
            : position.openLotCount,
        costBasis,
        realizedGain: new Money(position.realizedGain, currency),
        dividendIncome: new Money(position.dividendIncome, currency),
        interestIncome: new Money(position.interestIncome, currency),
        fees: new Money(position.fees, currency),
        taxes: new Money(position.taxes, currency),
        marketPrice: valuation?.price ?? null,
        marketValue: marketValueAmount === null ? null : new Money(marketValueAmount, currency),
        unrealizedGain: marketValueAmount === null
            ? null
            : new Money(marketValueAmount - costBasisAmount, currency),
        valuationAsOf: valuation?.asOf.toISOString() ?? null,
        valuationSource: valuation?.sourceName ?? null,
        valuationSourceType: valuation?.sourceType ?? null,
        unappliedCorporateActions,
        possibleDividendDoubleCounts: possibleDividendDoubleCounts(position),
        rightsRenunciationProceedsPaise: position.rightsRenunciationProceedsPaise,
        rightsExercisedQuantity: position.rightsExercisedQuantity,
        // Copied, not aliased: a series replay keeps appending to
        // the position's list after earlier snapshots are emitted.
        rightsEvents: [...position.rightsEvents],
        corporateActionRightsCashFlows: position.rightsCashFlows.map((flow) => ({
            ...(flow.eventId === '' ? {} : { eventId: flow.eventId }),
            ...(flow.evidenceId === undefined ? {} : { evidenceId: flow.evidenceId }),
            date: new Date(flow.dateMs).toISOString(),
            subscriptionPaise: flow.subscriptionPaise,
            renunciationProceedsPaise: flow.renunciationProceedsPaise,
        })),
        corporateActionDividendCredits: position.dividendCredits.map((credit) => ({
            ...(credit.eventId === '' ? {} : { eventId: credit.eventId }),
            ...(credit.evidenceId === undefined ? {} : { evidenceId: credit.evidenceId }),
            date: new Date(credit.dateMs).toISOString(),
            amountPaise: credit.creditPaise,
        }))
    };
}

/** Preserve the canonical FIFO shortfall, including any corrected quantity, for reconciliation. */
export class InvestmentLedgerOversellError extends RangeError {
    public readonly transactionId: string;
    public readonly type: InvestmentTransactionType;
    public readonly accountId: string;
    public readonly instrumentId: string;
    public readonly quantity: number;
    public readonly available: number;

    public constructor(transaction: InvestmentTransaction, quantity: number, available: number) {
        super(transaction.type === InvestmentTransactionType.Transfer
            ? 'Investment transfer quantity exceeds the available FIFO position.'
            : 'Investment sale quantity exceeds the available FIFO position.');
        this.transactionId = transaction.id.toString();
        this.type = transaction.type;
        this.accountId = transaction.accountId;
        this.instrumentId = transaction.instrumentId;
        this.quantity = quantity;
        this.available = available;
    }
}

function consumeFifoLots(position: MutablePosition, quantity: number, transaction: InvestmentTransaction): number {
    if (quantity - position.openQuantity > QUANTITY_TOLERANCE) {
        throw new InvestmentLedgerOversellError(transaction, quantity, position.openQuantity);
    }

    let remaining = quantity;
    let costBasis = 0;
    const lots = position.lots;
    let index = position.lotCursor;
    while (index < lots.length && remaining > QUANTITY_TOLERANCE) {
        const lot = lots[index] as CostLot;
        if (lot.remainingQuantity === 0) {
            index += 1;
            continue;
        }
        const consumed = Math.min(lot.remainingQuantity, remaining);
        costBasis += consumed * lot.unitCost;
        const beforeQuantity = lot.remainingQuantity;
        lot.remainingQuantity -= consumed;
        if (beforeQuantity > QUANTITY_TOLERANCE
            && lot.remainingQuantity <= QUANTITY_TOLERANCE) {
            position.openLotCount -= 1;
        }
        remaining -= consumed;
        if (lot.remainingQuantity === 0) {
            index += 1;
        }
    }
    position.lotCursor = index;
    position.openQuantity -= quantity - remaining;
    return costBasis;
}

/**
 * Moves lots oldest-first from `lots` to the caller, returning fresh
 * lot objects for the moved quantities at their existing unit costs.
 * A fully consumed source lot is left at zero remaining in place; a
 * partially consumed lot keeps its remainder. The moved lots carry no
 * realised gain: the caller (a transfer destination) inherits them at
 * cost. Throws when the quantity exceeds the available position.
 */
function moveFifoLots(position: MutablePosition, quantity: number, transaction: InvestmentTransaction): CostLot[] {
    if (quantity - position.openQuantity > QUANTITY_TOLERANCE) {
        throw new InvestmentLedgerOversellError(transaction, quantity, position.openQuantity);
    }

    let remaining = quantity;
    const moved: CostLot[] = [];
    const lots = position.lots;
    let index = position.lotCursor;
    while (index < lots.length && remaining > QUANTITY_TOLERANCE) {
        const lot = lots[index] as CostLot;
        if (lot.remainingQuantity === 0) {
            index += 1;
            continue;
        }
        const taken = Math.min(lot.remainingQuantity, remaining);
        moved.push({ remainingQuantity: taken, unitCost: lot.unitCost });
        const beforeQuantity = lot.remainingQuantity;
        lot.remainingQuantity -= taken;
        if (beforeQuantity > QUANTITY_TOLERANCE
            && lot.remainingQuantity <= QUANTITY_TOLERANCE) {
            position.openLotCount -= 1;
        }
        remaining -= taken;
        if (lot.remainingQuantity === 0) {
            index += 1;
        }
    }
    position.lotCursor = index;
    position.openQuantity -= quantity - remaining;
    return moved;
}

function requiredQuantity(transaction: InvestmentTransaction): number {
    // Defence in depth for plain-object (dashboard/JSON) callers that
    // bypass the InvestmentTransaction constructor: a non-positive or
    // non-finite quantity must fail closed here, never book a
    // negative-quantity sale's invented realised gain or a transfer
    // that drives a destination's open quantity negative.
    if (transaction.quantity === undefined
        || !Number.isFinite(transaction.quantity)
        || transaction.quantity <= 0) {
        throw new RangeError('Trade transaction quantity must be a positive finite number.');
    }
    return transaction.quantity;
}

function requiredUnitPrice(transaction: InvestmentTransaction): Money {
    if (transaction.unitPrice === undefined
        || !Number.isFinite(transaction.unitPrice.amount)
        || transaction.unitPrice.amount <= 0) {
        throw new RangeError('Trade transaction unit price must be a positive finite amount.');
    }
    return transaction.unitPrice;
}

function assertUnique(values: readonly string[], label: string): void {
    if (new Set(values).size !== values.length) {
        throw new RangeError(`Investment ledger contains duplicate ${label} IDs.`);
    }
}

function positionKey(accountId: string, instrumentId: string): string {
    // JSON tuple, not a separator join: ids containing the separator
    // (account "a::b" + instrument "c" vs account "a" + instrument
    // "b::c") must never merge two positions into one.
    return JSON.stringify([accountId, instrumentId]);
}

function normalizeQuantity(quantity: number): number {
    return Math.abs(quantity) <= QUANTITY_TOLERANCE ? 0 : quantity;
}

/**
 * Adapt one stored corporate-action evidence record to a ledger
 * projection input (Mission 9, S2; bonus added Mission 10). A
 * split maps to `{kind: 'split', ratio: factor}`; a bonus maps to
 * `{kind: 'bonus', ratio: factor}` where `factor` is additional
 * shares per 1 held; a dividend maps to the dividend credit
 * input. Only a `valid` record may be applied; any other status
 * is refused, a symbol-change is refused as identity continuity
 * (never a quantity action), and a stored type that cannot be
 * applied (`rights`, `merger`, `spin-off`, `delisting`) fails
 * closed (CORP-006) naming the event instead of being
 * approximated.
 *
 * The projection never rewrites transactions: actions restate lots
 * in the projection only; the ledger stays append-only.
 */
export function storedCorporateActionToLedgerAction(
    record: StoredCorporateAction,
): InvestmentCorporateAction {
    if (record.type === 'symbol-change') {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type symbol-change cannot be applied to ledger holdings: `
            + 'it is identity continuity (holdings stay keyed by instrumentId), not a quantity action.',
        );
    }
    if (record.type === 'rights' && !hasCompleteRightsEvidence(record)) {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type rights cannot be applied: complete exercise evidence is required (entitlement factor, subscription price, account, exercised quantity, payment, allotment date; owner ruling 3A). Incomplete rights evidence stays explicitly unapplied.`,
        );
    }
    if (record.type !== 'rights' && !APPLICABLE_CORPORATE_ACTION_TYPES.has(record.type)) {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type ${record.type} cannot be applied to ledger holdings: `
            + 'its economics are not modelled, so no policy may apply it (CORP-006).',
        );
    }
    if (record.validationStatus !== 'valid') {
        throw new RangeError(
            `Corporate action event "${record.eventId}" cannot be applied while its validation status is ${record.validationStatus}: `
            + 'only valid evidence is applied; confirm the record first.',
        );
    }
    if (record.type === 'split' || record.type === 'bonus') {
        return {
            instrumentId: record.instrumentId,
            kind: record.type,
            ratio: record.factor as number,
            date: new Date(record.effectiveAt),
            recordedAt: new Date(record.recordedAt),
            eventId: record.eventId,
            evidenceId: record.id,
        };
    }
    if (record.type === 'rights') {
        return {
            instrumentId: record.instrumentId,
            kind: 'rights',
            ratio: record.factor as number,
            accountId: record.rightsAccountId as string,
            exercisedQuantity: record.exercisedQuantity as number,
            subscriptionPriceMinorUnits: record.subscriptionPriceMinorUnits as number,
            ...(record.renouncedQuantity === undefined ? {} : {
                renouncedQuantity: record.renouncedQuantity,
                renouncedProceedsMinorUnits: record.renouncedProceedsMinorUnits as number,
            }),
            // effectiveAt is the evidenced record/ex date:
            // entitlement is reconstructed from holdings then, not
            // from the open quantity at allotment.
            recordDate: new Date(record.effectiveAt),
            date: new Date(record.allotmentAt as string),
            recordedAt: new Date(record.recordedAt),
            eventId: record.eventId,
            evidenceId: record.id,
        };
    }
    return {
        instrumentId: record.instrumentId,
        kind: 'dividend',
        amountPerShareMinorUnits: record.amountPerShareMinorUnits as number,
        date: new Date(record.effectiveAt),
        recordedAt: new Date(record.recordedAt),
        eventId: record.eventId,
        evidenceId: record.id,
    };
}

/**
 * Resolve stored corporate-action evidence for an analysis at
 * `asOfDate`, partitioned by application state: one current
 * version per event (latest `recordedAt` at or before the as-of
 * date wins, then the latest `availableAt`); `valid`
 * split/dividend/bonus records become projection `actions` in
 * timeline order (an action effective after `asOfDate` is still
 * returned and is a no-op in the projection, preserving as-of
 * reproducibility); `valid` records of an unmodelled type
 * (rights, merger, spin-off, delisting) become `unapplied`
 * entries the caller must surface on the affected positions —
 * confirming one no longer bricks the whole projection, and it is
 * never silently omitted either. A `valid` symbol-change
 * effective at or before `asOfDate` becomes a `symbolChanges`
 * identity-continuity entry (Mission 10), sorted by `effectiveAt`
 * then `eventId`; it is never in `unapplied`, and holdings keyed
 * by `instrumentId` need no renaming. Records that are pending,
 * ambiguous or invalid are in no list; the evidence-set validator
 * reports them. An ambiguous correction still throws fail-closed
 * (see `resolveCorporateActionEvents`).
 */
export function partitionStoredCorporateActionsForAnalysis(
    records: readonly StoredCorporateAction[],
    asOfDate: Date,
): {
    readonly actions: InvestmentCorporateAction[];
    readonly unapplied: UnappliedCorporateAction[];
    readonly symbolChanges: SymbolChangeContinuityEntry[];
} {
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) {
        throw new RangeError('Corporate-action resolution requires a valid as-of date.');
    }
    const resolved = resolveCorporateActionEvents(records, {
        asOf: asOfDate.toISOString(),
    });
    const actions: InvestmentCorporateAction[] = [];
    const unapplied: UnappliedCorporateAction[] = [];
    const symbolChanges: SymbolChangeContinuityEntry[] = [];
    const asOfISO = asOfDate.toISOString();
    for (const record of resolved.values()) {
        const state = corporateActionApplicationState(record);
        if (state === 'applicable') {
            actions.push(storedCorporateActionToLedgerAction(record));
        } else if (state === 'identity-continuity') {
            if (record.effectiveAt <= asOfISO) {
                symbolChanges.push({
                    eventId: record.eventId,
                    evidenceId: record.id,
                    instrumentId: record.instrumentId,
                    effectiveAt: record.effectiveAt,
                    previousSymbol: record.previousSymbol as string,
                    newSymbol: record.newSymbol as string,
                });
            }
        } else if (state === 'unapplied-unmodelled') {
            unapplied.push({
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
                type: record.type,
                effectiveAt: record.effectiveAt,
                reason: unappliedCorporateActionReason(record.type),
                ...(record.previousSymbol === undefined
                    ? {}
                    : { previousSymbol: record.previousSymbol }),
                ...(record.newSymbol === undefined
                    ? {}
                    : { newSymbol: record.newSymbol }),
            });
        }
    }
    actions.sort(
        (left, right) =>
            left.date.getTime() - right.date.getTime()
            || left.recordedAt.getTime() - right.recordedAt.getTime(),
    );
    unapplied.sort(
        (left, right) =>
            left.effectiveAt.localeCompare(right.effectiveAt)
            || left.eventId.localeCompare(right.eventId),
    );
    symbolChanges.sort(
        (left, right) =>
            left.effectiveAt.localeCompare(right.effectiveAt)
            || left.eventId.localeCompare(right.eventId),
    );
    return { actions, unapplied, symbolChanges };
}
