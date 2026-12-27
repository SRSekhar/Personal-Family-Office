import { analyzeInvestmentPerformanceMath } from '@pfo/calculators';
import { InvestmentTransactionType } from '@pfo/models';

import {
    analyzeInvestmentLedger,
    analyzeInvestmentLedgerSeries,
    type InvestmentLedgerAnalysisInput,
    type InvestmentLedgerPosition,
} from './InvestmentLedgerAnalysis.js';

/**
 * Mission 10, workstream A: consolidated portfolio performance.
 *
 * One engine over the canonical ledger projection
 * (`analyzeInvestmentLedger`) and the canonical XIRR math
 * (`analyzeInvestmentPerformanceMath`). This module adds only the
 * consolidation layer the product was missing: external cash-flow
 * derivation with a disclosed basis, invested/current/realized/
 * unrealized totals in integer paise, account / asset-class /
 * instrument breakdowns, valuation-quality labels, time-weighted
 * return from caller-supplied historical snapshots, reproducible
 * as-of snapshots, and explicit unavailable states. A figure that
 * cannot be computed from the supplied records is `null` with a
 * reason — never estimated, never defaulted, never partial-as-total.
 */

export type ValuationQuality = 'actual' | 'estimated' | 'stale' | 'unavailable';

/**
 * Cash-flow basis, decided per account (Mission 10 A fix): an
 * account with Deposit/Withdrawal records is on the
 * `account-funding` basis, an account without them is on the
 * `transaction` basis, and a portfolio containing both is
 * `mixed`. One funded account must never flip unfunded accounts
 * to funding basis — their purchases would vanish from
 * contributions while still reducing cash.
 */
export type CashFlowBasis = 'account-funding' | 'transaction' | 'mixed';

/**
 * A disclosed caveat on the consolidated figures: something in
 * the supplied records may make a headline figure incomplete or
 * double-counted. Warnings are surfaced, never silently absorbed
 * and never auto-corrected; the owner resolves the records.
 */
export interface ConsolidatedPerformanceWarning {
    readonly kind:
        | 'possible-dividend-double-count'
        | 'unapplied-corporate-action'
        | 'negative-funded-cash'
        | 'reinvested-receipts'
        | 'unfunded-account';
    readonly message: string;
    readonly accountId?: string;
    readonly instrumentId?: string;
    readonly eventId?: string;
    readonly transactionId?: string;
    readonly amountPaise?: number;
}

export interface HistoricalValuationSnapshot {
    /** Valuation instant. */
    readonly date: Date;
    /** Total portfolio value (holdings + cash) in integer paise. */
    readonly valuePaise: number;
    /**
     * Net external flow (contributions positive, withdrawals
     * negative) that occurred AFTER the previous snapshot and on or
     * before this one, in integer paise. Required for TWR: without
     * it a value change cannot be separated from money moved in.
     */
    readonly netExternalFlowPaise: number;
}

export interface ConsolidatedPerformanceInput extends InvestmentLedgerAnalysisInput {
    /**
     * Caller-supplied asset class per instrument id (for example the
     * instrument's InvestmentType). Instruments absent from the map
     * are reported under `unclassified` — a class is never guessed.
     */
    readonly assetClassByInstrumentId?: Readonly<Record<string, string>>;
    /**
     * A valuation older than this many days before `asOfDate` is
     * labelled `stale`. Defaults to 30; the value used is echoed in
     * the result so the label is auditable.
     */
    readonly staleAfterDays?: number;
    /** Historical snapshots for time-weighted return. */
    readonly historicalSnapshots?: readonly HistoricalValuationSnapshot[];
    /**
     * Extra as-of dates at which to reproduce the consolidated
     * snapshot (same engine, bitemporal cutoff = that date). Dates
     * after `asOfDate` are refused.
     */
    readonly snapshotDates?: readonly Date[];
}

export interface PerformanceBreakdownRow {
    readonly key: string;
    readonly label: string;
    readonly positionCount: number;
    readonly openPositionCount: number;
    readonly unvaluedOpenPositionCount: number;
    readonly costBasisPaise: number;
    /** Market value of valued open positions; see `currentValuePaise`. */
    readonly valuedCurrentValuePaise: number;
    /** Total current value, or null when any open position is unvalued. */
    readonly currentValuePaise: number | null;
    readonly realizedGainPaise: number;
    /** Null when any open position is unvalued. */
    readonly unrealizedGainPaise: number | null;
    readonly dividendIncomePaise: number;
    readonly interestIncomePaise: number;
    readonly feesPaise: number;
    readonly taxesPaise: number;
    readonly valuationQuality: ValuationQuality;
}

export interface ExternalCashFlow {
    readonly date: string;
    /** Investor perspective: negative contribution, positive receipt. */
    readonly amountPaise: number;
    readonly kind: 'contribution' | 'receipt' | 'terminal-valuation';
}

export interface ReturnFigure {
    /** Decimal fraction (0.1 = 10%), or null when unavailable. */
    readonly value: number | null;
    readonly unavailableReason: string | null;
}

export interface ConsolidatedSnapshot {
    readonly asOfDate: string;
    readonly costBasisPaise: number;
    readonly currentValuePaise: number | null;
    readonly valuedCurrentValuePaise: number;
    readonly unvaluedOpenPositionCount: number;
    readonly realizedGainPaise: number;
    readonly unrealizedGainPaise: number | null;
    readonly valuationQuality: ValuationQuality;
}

export interface ConsolidatedPerformance {
    readonly asOfDate: string;
    readonly currency: string;
    readonly cashFlowBasis: CashFlowBasis;
    readonly staleAfterDays: number;
    /** Gross external contributions (positive paise). */
    readonly investedPaise: number;
    /** Gross external receipts excluding terminal valuation. */
    readonly withdrawnPaise: number;
    /** invested - withdrawn; may be negative after large withdrawals. */
    readonly netInvestedPaise: number;
    readonly costBasisPaise: number;
    readonly currentValuePaise: number | null;
    readonly valuedCurrentValuePaise: number;
    readonly unvaluedOpenPositionCount: number;
    /**
     * Ledger cash of funded accounts, including corporate-action
     * dividend credits. Null when no account has funding records;
     * on a mixed basis it covers funded accounts only (unfunded
     * receipts are already in `withdrawnPaise`).
     */
    readonly cashBalancePaise: number | null;
    readonly realizedGainPaise: number;
    readonly unrealizedGainPaise: number | null;
    readonly dividendIncomePaise: number;
    readonly interestIncomePaise: number;
    readonly feesPaise: number;
    readonly taxesPaise: number;
    /** (receipts + terminal - contributions) / contributions. */
    readonly absoluteReturn: ReturnFigure;
    /** Money-weighted annualised return (XIRR). */
    readonly xirr: ReturnFigure;
    /** Time-weighted return over the supplied historical snapshots. */
    readonly timeWeightedReturn: ReturnFigure;
    /** Sub-periods chained into timeWeightedReturn; empty when unavailable. */
    readonly timeWeightedSubPeriods: ReadonlyArray<{ fromDate: string; toDate: string; startValuePaise: number; endValuePaise: number; netExternalFlowPaise: number; periodReturn: number }>;
    readonly valuationQuality: ValuationQuality;
    readonly externalCashFlows: readonly ExternalCashFlow[];
    /** Descriptive contribution cadence; no SIP is inferred. */
    readonly contributionCadence: {
        readonly contributionCount: number;
        readonly distinctContributionMonths: number;
        readonly averageMonthlyContributionPaise: number | null;
    };
    readonly byAccount: readonly PerformanceBreakdownRow[];
    readonly byAssetClass: readonly PerformanceBreakdownRow[];
    readonly byInstrument: readonly PerformanceBreakdownRow[];
    readonly snapshots: readonly ConsolidatedSnapshot[];
    /**
     * Caveats the figures carry: possible dividend double counts,
     * unapplied corporate actions, negative funded cash (including
     * over-withdrawal), reinvested receipts on the transaction
     * basis and (on a mixed basis) accounts without funding
     * records. Empty when the records raise none of these.
     */
    readonly warnings: readonly ConsolidatedPerformanceWarning[];
    readonly assumptionsAndLimitations: readonly string[];
}

const PAISE_TOLERANCE = 1e-6;
const DAY_MS = 86_400_000;
const QUALITY_RANK: Record<ValuationQuality, number> = {
    actual: 0,
    estimated: 1,
    stale: 2,
    unavailable: 3,
};

function toPaise(rupees: number, what: string): number {
    const paise = rupees * 100;
    const rounded = Math.round(paise);
    if (!Number.isFinite(paise) || Math.abs(paise - rounded) > PAISE_TOLERANCE) {
        throw new RangeError(
            `${what} is not a whole number of paise; consolidated performance refuses to round it.`,
        );
    }
    if (!Number.isSafeInteger(rounded)) {
        throw new RangeError(`${what} exceeds the supported integer-paise range.`);
    }
    return rounded;
}

function positionQuality(
    position: InvestmentLedgerPosition,
    asOfMs: number,
    staleAfterDays: number,
): ValuationQuality {
    if (position.quantity <= 0) {
        return 'actual';
    }
    if (position.marketValue === null || position.valuationAsOf === null) {
        return 'unavailable';
    }
    const ageDays = (asOfMs - Date.parse(position.valuationAsOf)) / DAY_MS;
    if (ageDays > staleAfterDays) {
        return 'stale';
    }
    return position.valuationSourceType === 'provider' ? 'actual' : 'estimated';
}

function worstQuality(qualities: readonly ValuationQuality[]): ValuationQuality {
    let worst: ValuationQuality = 'actual';
    for (const quality of qualities) {
        if (QUALITY_RANK[quality] > QUALITY_RANK[worst]) {
            worst = quality;
        }
    }
    return worst;
}

function breakdown(
    positions: readonly InvestmentLedgerPosition[],
    keyOf: (position: InvestmentLedgerPosition) => { key: string; label: string },
    asOfMs: number,
    staleAfterDays: number,
): PerformanceBreakdownRow[] {
    const rows = new Map<string, {
        label: string;
        positions: InvestmentLedgerPosition[];
    }>();
    for (const position of positions) {
        const { key, label } = keyOf(position);
        const row = rows.get(key) ?? { label, positions: [] };
        row.positions.push(position);
        rows.set(key, row);
    }
    return [...rows.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, { label, positions: group }]) => {
            const open = group.filter((p) => p.quantity > 0);
            const unvalued = open.filter((p) => p.marketValue === null);
            const valuedCurrentValuePaise = open.reduce(
                (sum, p) => sum + (p.marketValue === null ? 0 : toPaise(p.marketValue.amount, 'Market value')),
                0,
            );
            const costBasisPaise = group.reduce(
                (sum, p) => sum + toPaise(p.costBasis.amount, 'Cost basis'),
                0,
            );
            const openCostBasisPaise = open.reduce(
                (sum, p) => sum + toPaise(p.costBasis.amount, 'Cost basis'),
                0,
            );
            return {
                key,
                label,
                positionCount: group.length,
                openPositionCount: open.length,
                unvaluedOpenPositionCount: unvalued.length,
                costBasisPaise,
                valuedCurrentValuePaise,
                currentValuePaise: unvalued.length === 0 ? valuedCurrentValuePaise : null,
                realizedGainPaise: group.reduce(
                    (sum, p) => sum + toPaise(p.realizedGain.amount, 'Realized gain'),
                    0,
                ),
                unrealizedGainPaise:
                    unvalued.length === 0 ? valuedCurrentValuePaise - openCostBasisPaise : null,
                dividendIncomePaise: group.reduce(
                    (sum, p) => sum + toPaise(p.dividendIncome.amount, 'Dividend income'),
                    0,
                ),
                interestIncomePaise: group.reduce(
                    (sum, p) => sum + toPaise(p.interestIncome.amount, 'Interest income'),
                    0,
                ),
                feesPaise: group.reduce((sum, p) => sum + toPaise(p.fees.amount, 'Fees'), 0),
                taxesPaise: group.reduce((sum, p) => sum + toPaise(p.taxes.amount, 'Taxes'), 0),
                valuationQuality: worstQuality(
                    open.map((p) => positionQuality(p, asOfMs, staleAfterDays)),
                ),
            };
        });
}

function snapshotOf(
    positions: readonly InvestmentLedgerPosition[],
    asOf: Date,
    staleAfterDays: number,
): ConsolidatedSnapshot {
    const open = positions.filter((p) => p.quantity > 0);
    const unvalued = open.filter((p) => p.marketValue === null);
    const valuedCurrentValuePaise = open.reduce(
        (sum, p) => sum + (p.marketValue === null ? 0 : toPaise(p.marketValue.amount, 'Market value')),
        0,
    );
    const openCostBasisPaise = open.reduce(
        (sum, p) => sum + toPaise(p.costBasis.amount, 'Cost basis'),
        0,
    );
    return {
        asOfDate: asOf.toISOString(),
        costBasisPaise: positions.reduce(
            (sum, p) => sum + toPaise(p.costBasis.amount, 'Cost basis'),
            0,
        ),
        currentValuePaise: unvalued.length === 0 ? valuedCurrentValuePaise : null,
        valuedCurrentValuePaise,
        unvaluedOpenPositionCount: unvalued.length,
        realizedGainPaise: positions.reduce(
            (sum, p) => sum + toPaise(p.realizedGain.amount, 'Realized gain'),
            0,
        ),
        unrealizedGainPaise:
            unvalued.length === 0 ? valuedCurrentValuePaise - openCostBasisPaise : null,
        valuationQuality: worstQuality(
            open.map((p) => positionQuality(p, asOf.getTime(), staleAfterDays)),
        ),
    };
}

export function analyzeConsolidatedPerformance(
    input: ConsolidatedPerformanceInput,
): ConsolidatedPerformance {
    const staleAfterDays = input.staleAfterDays ?? 30;
    if (!Number.isFinite(staleAfterDays) || staleAfterDays < 0) {
        throw new RangeError('staleAfterDays must be a non-negative finite number.');
    }
    const positions = analyzeInvestmentLedger(input);
    const asOfMs = input.asOfDate.getTime();
    const recordedAtCutoff = input.recordedAtCutoff ?? input.asOfDate;

    const visible = input.transactions.filter(
        (t) => t.date.getTime() <= asOfMs && t.recordedAt.getTime() <= recordedAtCutoff.getTime(),
    );

    // Single-currency check over everything that enters a figure:
    // positions and every visible flow (a foreign-currency deposit
    // into an account with no position must not be summed 1:1).
    const currencies = new Set<string>(positions.map((p) => p.currency));
    for (const t of visible) {
        currencies.add(t.cashAmount.currency);
        if (t.unitPrice !== undefined) {
            currencies.add(t.unitPrice.currency);
        }
    }
    if (currencies.size > 1) {
        throw new RangeError(
            `Consolidated performance requires a single currency (found ${[...currencies].sort().join(', ')}); FX conversion is not performed.`,
        );
    }
    const currency =
        [...currencies][0] ?? input.accounts[0]?.currency ?? 'INR';

    // External cash flows, basis decided PER ACCOUNT and disclosed.
    // An account with Deposit/Withdrawal records is funding-basis:
    // those are its only external flows, purchases/sales are
    // internal, and its ledger cash (including corporate-action
    // dividend credits) joins terminal value. An account without
    // funding records is transaction-basis: purchases/fees/taxes
    // are contributions, sale/dividend/interest receipts and
    // corporate-action dividend credits are receipts, and no cash
    // balance is formed for it. A dividend credit therefore enters
    // exactly once — funded cash or a receipt, never both, never
    // neither. (If the owner also recorded a Dividend transaction
    // for the same payment, both records remain included, per the
    // ledger contract, and a double-count warning is surfaced.)
    const fundedAccountIds = new Set(
        visible
            .filter(
                (t) =>
                    t.type === InvestmentTransactionType.Deposit ||
                    t.type === InvestmentTransactionType.Withdrawal,
            )
            .map((t) => t.accountId),
    );
    const dividendCredits = positions.flatMap((position) =>
        position.corporateActionDividendCredits.map((credit) => ({
            accountId: position.accountId,
            date: credit.date,
            amountPaise: credit.amountPaise,
        })),
    );
    // Rights cash actually moved at allotment: subscription payment
    // out, renunciation proceeds in. Exercised shares are already in
    // holdings/cost basis, so the payment must leave funded cash (or
    // count as a transaction-basis contribution) exactly once, and
    // proceeds must enter cash/receipts exactly once — otherwise
    // rights shares look free and return is overstated.
    const rightsCashFlows = positions.flatMap((position) =>
        position.corporateActionRightsCashFlows.map((flow) => ({
            accountId: position.accountId,
            date: flow.date,
            subscriptionPaise: flow.subscriptionPaise,
            renunciationProceedsPaise: flow.renunciationProceedsPaise,
        })),
    );
    const activeAccountIds = new Set<string>([
        ...visible.map((t) => t.accountId),
        ...dividendCredits.map((credit) => credit.accountId),
        ...rightsCashFlows.map((flow) => flow.accountId),
    ]);
    const unfundedAccountIds = [...activeAccountIds]
        .filter((accountId) => !fundedAccountIds.has(accountId))
        .sort();
    const cashFlowBasis: CashFlowBasis =
        fundedAccountIds.size === 0
            ? 'transaction'
            : unfundedAccountIds.length === 0
              ? 'account-funding'
              : 'mixed';

    const flows: ExternalCashFlow[] = [];
    const fundedCashByAccount = new Map<string, number>();
    // Per funded account, two cash timelines. The investment
    // timeline excludes withdrawals: if it ends negative,
    // purchases exceeded recorded funding and internal receipts —
    // a contribution is missing (or margin was used), so the
    // return denominator cannot be trusted. The actual timeline
    // includes withdrawals: if it goes negative the account was
    // over-withdrawn (more cash left than was ever in it), which
    // is flagged even when the return identity still holds.
    const fundedTimelines = new Map<
        string,
        Array<{ dateMs: number; recordedMs: number; paise: number }>
    >();
    const actualCashTimelines = new Map<
        string,
        Array<{ dateMs: number; recordedMs: number; paise: number }>
    >();
    // Transaction-basis accounts: receipts followed by later
    // contributions may be reinvested income counted again as
    // fresh external money in the absolute-return denominator.
    const unfundedFlowEvents = new Map<
        string,
        Array<{ dateMs: number; paise: number }>
    >();
    const noteUnfundedFlow = (accountId: string, dateMs: number, paise: number): void => {
        const events = unfundedFlowEvents.get(accountId) ?? [];
        events.push({ dateMs, paise });
        unfundedFlowEvents.set(accountId, events);
    };
    const noteFundedCash = (
        accountId: string,
        dateMs: number,
        recordedMs: number,
        paise: number,
        countsTowardInvestmentCash: boolean,
    ): void => {
        fundedCashByAccount.set(
            accountId,
            (fundedCashByAccount.get(accountId) ?? 0) + paise,
        );
        const actual = actualCashTimelines.get(accountId) ?? [];
        actual.push({ dateMs, recordedMs, paise });
        actualCashTimelines.set(accountId, actual);
        if (countsTowardInvestmentCash) {
            const timeline = fundedTimelines.get(accountId) ?? [];
            timeline.push({ dateMs, recordedMs, paise });
            fundedTimelines.set(accountId, timeline);
        }
    };

    for (const t of visible) {
        const paise = toPaise(t.cashAmount.amount, 'Transaction cash amount');
        if (fundedAccountIds.has(t.accountId)) {
            noteFundedCash(
                t.accountId,
                t.date.getTime(),
                t.recordedAt.getTime(),
                paise,
                t.type !== InvestmentTransactionType.Withdrawal,
            );
            if (t.type === InvestmentTransactionType.Deposit) {
                flows.push({ date: t.date.toISOString(), amountPaise: -Math.abs(paise), kind: 'contribution' });
            } else if (t.type === InvestmentTransactionType.Withdrawal) {
                flows.push({ date: t.date.toISOString(), amountPaise: Math.abs(paise), kind: 'receipt' });
            }
        } else if (t.type !== InvestmentTransactionType.Transfer && paise !== 0) {
            // Ledger sign convention: purchases/fees/taxes negative,
            // sales/dividends/interest positive. Investor perspective
            // is the same sign: money out negative, money back positive.
            flows.push({
                date: t.date.toISOString(),
                amountPaise: paise,
                kind: paise < 0 ? 'contribution' : 'receipt',
            });
            noteUnfundedFlow(t.accountId, t.date.getTime(), paise);
        }
    }
    for (const credit of dividendCredits) {
        if (fundedAccountIds.has(credit.accountId)) {
            const dateMs = Date.parse(credit.date);
            noteFundedCash(credit.accountId, dateMs, dateMs, credit.amountPaise, true);
        } else {
            flows.push({
                date: credit.date,
                amountPaise: credit.amountPaise,
                kind: 'receipt',
            });
            noteUnfundedFlow(credit.accountId, Date.parse(credit.date), credit.amountPaise);
        }
    }
    for (const flow of rightsCashFlows) {
        const dateMs = Date.parse(flow.date);
        if (fundedAccountIds.has(flow.accountId)) {
            if (flow.subscriptionPaise > 0) {
                noteFundedCash(flow.accountId, dateMs, dateMs, -flow.subscriptionPaise, true);
            }
            if (flow.renunciationProceedsPaise > 0) {
                noteFundedCash(flow.accountId, dateMs, dateMs, flow.renunciationProceedsPaise, true);
            }
        } else {
            if (flow.subscriptionPaise > 0) {
                flows.push({
                    date: flow.date,
                    amountPaise: -flow.subscriptionPaise,
                    kind: 'contribution',
                });
                noteUnfundedFlow(flow.accountId, dateMs, -flow.subscriptionPaise);
            }
            if (flow.renunciationProceedsPaise > 0) {
                flows.push({
                    date: flow.date,
                    amountPaise: flow.renunciationProceedsPaise,
                    kind: 'receipt',
                });
                noteUnfundedFlow(flow.accountId, dateMs, flow.renunciationProceedsPaise);
            }
        }
    }
    flows.sort((a, b) => a.date.localeCompare(b.date));
    const cashBalancePaise: number | null =
        fundedAccountIds.size === 0
            ? null
            : [...fundedCashByAccount.values()].reduce((sum, paise) => sum + paise, 0);

    // Negative funded cash. Investment cash (excluding
    // withdrawals) ending negative refuses the return figures; a
    // temporary dip that later recovered only warns, because
    // recorded funding may simply have landed after a purchase
    // date. Actual cash (including withdrawals) going negative is
    // an over-withdrawal: flagged with a warning, but the return
    // identity still holds while terminal value stays
    // non-negative, so figures are formed and labelled, not
    // silently clean. A negative terminal value refuses returns
    // below and is never emitted as a terminal-valuation flow.
    const warnings: ConsolidatedPerformanceWarning[] = [];
    const underfundedAccountIds: string[] = [];
    const timelineStats = (
        timeline: Array<{ dateMs: number; recordedMs: number; paise: number }> | undefined,
    ): { end: number; minimum: number } => {
        let running = 0;
        let minimum = 0;
        for (const entry of [...(timeline ?? [])].sort(
            (a, b) => a.dateMs - b.dateMs || a.recordedMs - b.recordedMs || b.paise - a.paise,
        )) {
            running += entry.paise;
            minimum = Math.min(minimum, running);
        }
        return { end: running, minimum };
    };
    for (const accountId of [...fundedAccountIds].sort()) {
        const { end: running, minimum } = timelineStats(fundedTimelines.get(accountId));
        const actual = timelineStats(actualCashTimelines.get(accountId));
        if (running < 0) {
            underfundedAccountIds.push(accountId);
            warnings.push({
                kind: 'negative-funded-cash',
                accountId,
                amountPaise: -running,
                message:
                    `Account ${accountId} spent ${String(-running)} paise more than its recorded deposits and internal receipts, so a contribution may be missing from the records (or margin was used). Absolute return and XIRR are unavailable until the funding records are complete.`,
            });
        } else if (actual.end < 0) {
            warnings.push({
                kind: 'negative-funded-cash',
                accountId,
                amountPaise: -actual.end,
                message:
                    `Account ${accountId} was over-withdrawn: withdrawals took its cash to ${String(actual.end)} paise, ${String(-actual.end)} paise more than its recorded deposits and internal receipts ever held. A deposit or receipt may be missing from the records (or margin was used); the return figures include the negative cash exactly as recorded.`,
            });
        } else if (minimum < 0) {
            warnings.push({
                kind: 'negative-funded-cash',
                accountId,
                amountPaise: -minimum,
                message:
                    `Account ${accountId} investment cash was temporarily negative by up to ${String(-minimum)} paise before later deposits or receipts covered it; if that shortfall was owner money rather than settlement timing, the return figures are misstated.`,
            });
        } else if (actual.minimum < 0) {
            warnings.push({
                kind: 'negative-funded-cash',
                accountId,
                amountPaise: -actual.minimum,
                message:
                    `Account ${accountId} cash was temporarily over-withdrawn by up to ${String(-actual.minimum)} paise before later deposits or receipts covered it; if a funding record is missing rather than settlement timing, the return figures are misstated.`,
            });
        }
    }
    // Reinvested receipts on the transaction basis: a receipt
    // (sale/dividend/interest/dividend credit) followed by a later
    // contribution may be the same money reinvested, yet the
    // absolute-return denominator counts the contribution as
    // fresh external money, diluting the figure. XIRR is
    // money-weighted and unaffected in kind; warn, never adjust.
    for (const accountId of [...unfundedFlowEvents.keys()].sort()) {
        const events = [...(unfundedFlowEvents.get(accountId) ?? [])]
            .sort((a, b) => a.dateMs - b.dateMs);
        let receiptsPaise = 0;
        let reinvestedPaise = 0;
        for (const event of events) {
            if (event.paise > 0) {
                receiptsPaise += event.paise;
            } else if (receiptsPaise > 0) {
                const reinvested = Math.min(receiptsPaise, -event.paise);
                reinvestedPaise += reinvested;
                receiptsPaise -= reinvested;
            }
        }
        if (reinvestedPaise > 0) {
            warnings.push({
                kind: 'reinvested-receipts',
                accountId,
                amountPaise: reinvestedPaise,
                message:
                    `Account ${accountId} has no Deposit/Withdrawal funding records, and up to ${String(reinvestedPaise)} paise of contributions follow earlier receipts (sales/dividends/interest), so reinvested income may be counted as fresh external money in the absolute-return denominator, diluting it. XIRR remains money-weighted over the same flows; record funding events for account-level absolute return.`,
            });
        }
    }
    if (cashFlowBasis === 'mixed') {
        warnings.push({
            kind: 'unfunded-account',
            message:
                `No Deposit/Withdrawal funding records exist for account(s) ${unfundedAccountIds.join(', ')}, so those accounts use the transaction basis (purchases as contributions, receipts as withdrawn) while funded accounts use deposits/withdrawals. Record funding events for account-level XIRR.`,
        });
    }
    const seenDoubleCounts = new Set<string>();
    for (const position of positions) {
        for (const doubleCount of position.possibleDividendDoubleCounts) {
            const key = `${position.accountId}|${doubleCount.eventId}|${doubleCount.transactionId}`;
            if (seenDoubleCounts.has(key)) {
                continue;
            }
            seenDoubleCounts.add(key);
            warnings.push({
                kind: 'possible-dividend-double-count',
                accountId: position.accountId,
                instrumentId: position.instrumentId,
                eventId: doubleCount.eventId,
                transactionId: doubleCount.transactionId,
                amountPaise: doubleCount.amountPaise,
                message:
                    `Possible dividend double count in account ${position.accountId}: corporate action ${doubleCount.eventId} (${doubleCount.corporateActionDate}) and Dividend transaction ${doubleCount.transactionId} (${doubleCount.transactionDate}) both record ${String(doubleCount.amountPaise)} paise. Both remain included in dividend income and cash/receipts; remove one record if they are the same payment.`,
            });
        }
    }
    const seenUnapplied = new Set<string>();
    for (const unapplied of input.unappliedCorporateActions ?? []) {
        if (Date.parse(unapplied.effectiveAt) > asOfMs || seenUnapplied.has(unapplied.eventId)) {
            continue;
        }
        seenUnapplied.add(unapplied.eventId);
        warnings.push({
            kind: 'unapplied-corporate-action',
            instrumentId: unapplied.instrumentId,
            eventId: unapplied.eventId,
            message:
                `Corporate action ${unapplied.eventId} (${unapplied.type}, effective ${unapplied.effectiveAt}) on instrument ${unapplied.instrumentId} is not applied to these figures: ${unapplied.reason}`,
        });
    }

    const totals = snapshotOf(positions, input.asOfDate, staleAfterDays);
    const investedPaise = flows
        .filter((f) => f.kind === 'contribution')
        .reduce((sum, f) => sum + Math.abs(f.amountPaise), 0);
    const withdrawnPaise = flows
        .filter((f) => f.kind === 'receipt')
        .reduce((sum, f) => sum + f.amountPaise, 0);

    const terminalPaise =
        totals.currentValuePaise === null
            ? null
            : totals.currentValuePaise + (cashBalancePaise ?? 0);

    let absoluteReturn: ReturnFigure;
    let xirr: ReturnFigure;
    if (terminalPaise === null) {
        const reason =
            'Current value is unavailable because at least one open position has no valuation on or before the as-of date; no return is formed from a partial total.';
        absoluteReturn = { value: null, unavailableReason: reason };
        xirr = { value: null, unavailableReason: reason };
    } else if (underfundedAccountIds.length > 0) {
        const reason = `Account(s) ${underfundedAccountIds.join(', ')} spent more than their recorded deposits and internal receipts, so contributions are understated and no return is formed until the funding records are complete.`;
        absoluteReturn = { value: null, unavailableReason: reason };
        xirr = { value: null, unavailableReason: reason };
    } else if (terminalPaise < 0) {
        const reason = `Terminal value is negative (${String(terminalPaise)} paise: holdings plus funded cash), which no portfolio can be worth; withdrawals or spending exceed the recorded funding and holdings, so no return is formed until the records are complete.`;
        absoluteReturn = { value: null, unavailableReason: reason };
        xirr = { value: null, unavailableReason: reason };
    } else if (investedPaise === 0) {
        const reason = 'No external contributions are recorded, so no return denominator exists.';
        absoluteReturn = { value: null, unavailableReason: reason };
        xirr = { value: null, unavailableReason: reason };
    } else {
        absoluteReturn = {
            value: (withdrawnPaise + terminalPaise - investedPaise) / investedPaise,
            unavailableReason: null,
        };
        const xirrFlows = [
            ...flows.map((f) => ({ amount: f.amountPaise / 100, date: new Date(f.date) })),
            ...(terminalPaise === 0
                ? []
                : [{ amount: terminalPaise / 100, date: input.asOfDate }]),
        ];
        try {
            const result = analyzeInvestmentPerformanceMath({ cashFlows: xirrFlows });
            xirr = { value: result.annualizedMoneyWeightedReturn, unavailableReason: null };
        } catch (error) {
            xirr = {
                value: null,
                unavailableReason: `XIRR is unavailable for this cash-flow stream: ${error instanceof Error ? error.message : 'unsupported stream'}`,
            };
        }
    }
    if (terminalPaise !== null && terminalPaise > 0) {
        flows.push({
            date: input.asOfDate.toISOString(),
            amountPaise: terminalPaise,
            kind: 'terminal-valuation',
        });
    }

    // Time-weighted return: chain sub-period returns between
    // snapshots, removing each period's net external flow from the
    // ending value (flow assumed at period end — disclosed).
    let timeWeightedReturn: ReturnFigure;
    const timeWeightedSubPeriods: Array<{ fromDate: string; toDate: string; startValuePaise: number; endValuePaise: number; netExternalFlowPaise: number; periodReturn: number }> = [];
    const history = [...(input.historicalSnapshots ?? [])].sort(
        (a, b) => a.date.getTime() - b.date.getTime(),
    );
    if (history.length < 2) {
        timeWeightedReturn = {
            value: null,
            unavailableReason:
                'Time-weighted return needs at least two historical valuation snapshots with their net external flows; none are invented.',
        };
    } else {
        let chained = 1;
        let failure: string | null = null;
        for (const snapshot of history) {
            if (
                !Number.isSafeInteger(snapshot.valuePaise) ||
                !Number.isSafeInteger(snapshot.netExternalFlowPaise)
            ) {
                throw new RangeError('Historical snapshots must carry integer paise values.');
            }
            if (!(snapshot.date instanceof Date) || !Number.isFinite(snapshot.date.getTime())) {
                failure = 'A historical snapshot has an invalid date, so no time-weighted return is formed.';
                break;
            }
            if (snapshot.date.getTime() > asOfMs) {
                // A snapshot after the as-of date is future
                // information: chaining it would report a return
                // from after the analysis date (look-ahead).
                failure = 'A historical snapshot is dated after the as-of date, so no time-weighted return is formed from future valuations.';
                break;
            }
        }
        for (let i = 1; failure === null && i < history.length; i += 1) {
            const prev = history[i - 1] as HistoricalValuationSnapshot;
            const curr = history[i] as HistoricalValuationSnapshot;
            if (prev.valuePaise <= 0) {
                failure = 'A historical snapshot has a non-positive value, so no sub-period return can be formed from it.';
                break;
            }
            if (curr.date.getTime() <= prev.date.getTime()) {
                failure = 'Historical snapshots must have strictly increasing dates, so no sub-period return can be formed from equal or out-of-order dates.';
                break;
            }
            // The pre-flow ending value (curr - flow) cannot be
            // negative for a portfolio that cannot be worth less
            // than nothing: that would be a sub-period return below
            // -100%, which means the snapshot values or flows are
            // inconsistent, not that the portfolio lost more than
            // everything.
            if (curr.valuePaise < 0 || curr.valuePaise - curr.netExternalFlowPaise < 0) {
                failure = 'A historical snapshot implies a negative pre-flow portfolio value (a sub-period return below -100%), so the snapshot values or external flows are inconsistent and no time-weighted return is formed.';
                break;
            }
            const periodReturn = (curr.valuePaise - curr.netExternalFlowPaise) / prev.valuePaise - 1;
            chained *= 1 + periodReturn;
            if (!Number.isFinite(chained)) {
                failure = 'The chained time-weighted return is outside the supported numeric range, so no time-weighted return is formed.';
                break;
            }
            timeWeightedSubPeriods.push({ fromDate: prev.date.toISOString(), toDate: curr.date.toISOString(),
                startValuePaise: prev.valuePaise, endValuePaise: curr.valuePaise,
                netExternalFlowPaise: curr.netExternalFlowPaise, periodReturn });
        }
        if (failure !== null) { timeWeightedSubPeriods.length = 0; }
        timeWeightedReturn =
            failure === null
                ? { value: chained - 1, unavailableReason: null }
                : { value: null, unavailableReason: failure };
    }

    const contributionMonths = new Set(
        flows.filter((f) => f.kind === 'contribution').map((f) => f.date.slice(0, 7)),
    );
    const contributionCount = flows.filter((f) => f.kind === 'contribution').length;

    // Snapshot dates share one incremental ledger replay
    // (Wave K3): a single pass advances across the ascending
    // distinct dates instead of replaying the full ledger per
    // date — O(transactions + dates × positions), not
    // O(dates × transactions) at 100k scale. The series engine
    // falls back to exact per-date bitemporal replay whenever
    // incremental advance is not provably identical (late-recorded
    // events, trade corrections, corporate-action supersession),
    // so snapshot figures are unchanged. Duplicate dates share
    // one result. Date validation keeps its original precedence:
    // dates are checked in sorted order, and the valid prefix is
    // replayed before an invalid or future date is refused, so a
    // ledger refusal at an earlier date still surfaces first.
    const sortedSnapshotDates = [...(input.snapshotDates ?? [])]
        .sort((a, b) => a.getTime() - b.getTime());
    const validSnapshotDates: Date[] = [];
    let snapshotDateRefusal: RangeError | null = null;
    for (const date of sortedSnapshotDates) {
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
            snapshotDateRefusal = new RangeError('Snapshot dates must be valid dates.');
            break;
        }
        if (date.getTime() > asOfMs) {
            snapshotDateRefusal = new RangeError('Snapshot dates must not be after the as-of date.');
            break;
        }
        validSnapshotDates.push(date);
    }
    const snapshotPositions = analyzeInvestmentLedgerSeries(input, validSnapshotDates);
    if (snapshotDateRefusal !== null) {
        throw snapshotDateRefusal;
    }
    const snapshots = validSnapshotDates.map((date, index) =>
        snapshotOf(snapshotPositions[index] as InvestmentLedgerPosition[], date, staleAfterDays));

    const assetClass = input.assetClassByInstrumentId ?? {};
    return {
        asOfDate: input.asOfDate.toISOString(),
        currency,
        cashFlowBasis,
        staleAfterDays,
        investedPaise,
        withdrawnPaise,
        netInvestedPaise: investedPaise - withdrawnPaise,
        costBasisPaise: totals.costBasisPaise,
        currentValuePaise: totals.currentValuePaise,
        valuedCurrentValuePaise: totals.valuedCurrentValuePaise,
        unvaluedOpenPositionCount: totals.unvaluedOpenPositionCount,
        cashBalancePaise,
        realizedGainPaise: totals.realizedGainPaise,
        unrealizedGainPaise: totals.unrealizedGainPaise,
        dividendIncomePaise: positions.reduce(
            (sum, p) => sum + toPaise(p.dividendIncome.amount, 'Dividend income'),
            0,
        ),
        interestIncomePaise: positions.reduce(
            (sum, p) => sum + toPaise(p.interestIncome.amount, 'Interest income'),
            0,
        ),
        feesPaise: positions.reduce((sum, p) => sum + toPaise(p.fees.amount, 'Fees'), 0),
        taxesPaise: positions.reduce((sum, p) => sum + toPaise(p.taxes.amount, 'Taxes'), 0),
        absoluteReturn,
        xirr,
        timeWeightedReturn,
        timeWeightedSubPeriods,
        valuationQuality: totals.valuationQuality,
        externalCashFlows: Object.freeze(flows),
        contributionCadence: {
            contributionCount,
            distinctContributionMonths: contributionMonths.size,
            averageMonthlyContributionPaise:
                contributionMonths.size === 0
                    ? null
                    : Math.round(investedPaise / contributionMonths.size),
        },
        byAccount: breakdown(
            positions,
            (p) => ({ key: p.accountId, label: p.accountId }),
            asOfMs,
            staleAfterDays,
        ),
        byAssetClass: breakdown(
            positions,
            (p) => {
                const label = assetClass[p.instrumentId] ?? 'unclassified';
                return { key: label, label };
            },
            asOfMs,
            staleAfterDays,
        ),
        byInstrument: breakdown(
            positions,
            (p) => ({ key: p.instrumentId, label: p.instrumentName }),
            asOfMs,
            staleAfterDays,
        ),
        snapshots,
        warnings: Object.freeze(warnings),
        assumptionsAndLimitations: Object.freeze([
            cashFlowBasis === 'account-funding'
                ? 'External cash flows are account Deposits/Withdrawals; purchases and sales inside funded accounts are internal movements. Terminal value is holdings market value plus ledger cash, which includes corporate-action dividend credits.'
                : cashFlowBasis === 'mixed'
                  ? 'Cash-flow basis is per account: funded accounts use Deposits/Withdrawals with purchases/sales internal and ledger cash (including corporate-action dividend credits) in terminal value; accounts without funding records treat purchases/fees/taxes as contributions and sales/dividends/interest plus corporate-action dividend credits as receipts. Ledger cash covers funded accounts only.'
                  : 'No Deposit/Withdrawal funding records exist, so purchases/fees/taxes are treated as contributions and sales/dividends/interest plus corporate-action dividend credits as receipts. Record funding events for account-level XIRR.',
            'Warnings list possible dividend double counts, unapplied corporate actions, negative funded cash (including over-withdrawal), reinvested receipts on the transaction basis and unfunded accounts; warned records remain included exactly as supplied and are never auto-corrected.',
            `Valuation quality: provider valuations within ${String(staleAfterDays)} days are "actual", manual ones "estimated", older ones "stale", missing ones "unavailable". The portfolio label is the worst open-position label.`,
            'XIRR is money-weighted and reflects contribution timing (SIP-aware); absolute return is (receipts + current value - contributions) / contributions and is not annualised. Time-weighted return chains snapshot sub-periods with each period\'s net external flow removed at period end.',
            'All amounts are integer paise from the canonical FIFO ledger projection; sub-paise values are refused, never rounded. Historical figures describe supplied records only — not forecasts or advice.',
        ]),
    };
}
