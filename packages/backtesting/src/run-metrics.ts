import type { IsoTimestamp } from './contracts.js';
import type { CorporateActionAdjustmentRecord } from './corporate-action-adjustments.js';
import type { SimulationDecisionResult, SimulationRunResult } from './simulation.js';
import type { TerminalValuationBreakdown } from './terminal-valuation.js';
import { buildCashAdjustedValuationBreakdown } from './terminal-valuation.js';

/**
 * Run-level metrics computed from a finished `SimulationRunResult`
 * (Mission 7): CAGR, win rate, FIFO trade statistics and exposure.
 *
 * Definitions (all values are reports, never cash-accounting inputs;
 * cash stays in integer paise in the simulator):
 *
 * - CAGR = (final value / initial capital) ^ (1 / years) - 1, where
 *   years is the elapsed time from the run start to the last decision
 *   time measured in 365.25-day years. Requires positive initial and
 *   final values and a last decision strictly after the run start.
 *   (XIRR, already in `SimulationMetrics`, uses its own day-count
 *   convention over the same two cash flows; the two are different
 *   annualisations of the same outcome and are reported side by
 *   side, never substituted for each other.)
 * - Trade statistics are reconstructed from filled orders with FIFO
 *   lot matching, in decision order. A buy fill opens a lot whose
 *   cost basis is the cash actually paid (`-netCashMinorUnits`,
 *   which includes fees, commission and slippage); a sell fill
 *   closes lots oldest-first at the cash actually received
 *   (`netCashMinorUnits`, net of costs). One closed trade is one sell
 *   fill event aggregated across the lots it closes; its realised
 *   P&L is the sell proceeds minus the matched cost basis, rounded
 *   to whole paise. A trade wins when its realised P&L is positive,
 *   loses when negative, and breaks even at exactly zero.
 *   Profit factor is gross winning P&L divided by the absolute gross
 *   losing P&L; it is unavailable when there are no losing trades.
 *   Lots still held at the last decision are open trades; their value
 *   is final portfolio value minus final cash.
 * - Terminal valuation (ruling 1A): CAGR, XIRR and total return rest
 *   on the hybrid cash-adjusted final value (cash plus holdings at
 *   the latest visible close, or the latest fill price where no bar
 *   is visible). That total is not a verified market price; the
 *   methodology label and cash vs holdings breakdown are carried
 *   through in `terminalValuation` so no consumer has to infer them.
 * - Exposure is measured per decision: invested fraction =
 *   (portfolio value - cash) / portfolio value. Average exposure is
 *   the mean over decisions, maximum exposure the largest, and time
 *   in market the share of decisions holding at least one position.
 *
 * Every metric that cannot be computed is null with an explicit
 * reason, never guessed. A sell fill that cannot be matched to a buy
 * lot (short sales are rejected by the engine, so this should not
 * happen) is counted in `unmatchedSellQuantity` and excluded from
 * realised P&L rather than invented into a lot.
 */

export interface RunTradeStatistics {
    /** Closed trades (one per sell fill event that matched buy lots). */
    readonly closedTradeCount: number;
    readonly winningTradeCount: number;
    readonly losingTradeCount: number;
    readonly breakevenTradeCount: number;
    /** Winning closed trades / closed trades; null with no closed trade. */
    readonly winRate: number | null;
    readonly winRateUnavailableReason: string | null;
    /** Net realised P&L in paise (sum of rounded per-trade P&L; may be negative). */
    readonly totalRealizedMinorUnits: number;
    /** Sum of positive per-trade P&L, in paise. */
    readonly grossWinningMinorUnits: number;
    /** Sum of negative per-trade P&L, in paise (a negative number or zero). */
    readonly grossLosingMinorUnits: number;
    /** Gross wins / absolute gross losses; null when there are no losing trades. */
    readonly profitFactor: number | null;
    readonly profitFactorUnavailableReason: string | null;
    readonly averageWinMinorUnits: number | null;
    readonly averageWinMinorUnitsUnavailableReason: string | null;
    /** Mean losing P&L, in paise (a negative number); null with no losing trade. */
    readonly averageLossMinorUnits: number | null;
    readonly averageLossMinorUnitsUnavailableReason: string | null;
    readonly largestWinMinorUnits: number | null;
    readonly largestWinMinorUnitsUnavailableReason: string | null;
    /** Most negative per-trade P&L, in paise; null with no losing trade. */
    readonly largestLossMinorUnits: number | null;
    readonly largestLossMinorUnitsUnavailableReason: string | null;
    /**
     * Expectancy: mean realised P&L per closed trade in paise
     * (total realised / closed trades, breakeven trades included in
     * the denominator); null with no closed trade. Mission R Day 3.
     */
    readonly expectancyMinorUnits: number | null;
    readonly expectancyMinorUnitsUnavailableReason: string | null;
    /**
     * Payoff ratio: average win / absolute average loss. Null when
     * there is no winning or no losing trade; never infinite.
     */
    readonly payoffRatio: number | null;
    readonly payoffRatioUnavailableReason: string | null;
    /**
     * Longest run of consecutive winning / losing closed trades in
     * execution order. A breakeven trade breaks both streaks. Zero
     * when there is no such trade (a count, like the trade counts).
     */
    readonly maxConsecutiveWinningTrades: number;
    readonly maxConsecutiveLosingTrades: number;
    /** Lots still held at the last decision. */
    readonly openTradeCount: number;
    /** Final portfolio value minus final cash, in paise. */
    readonly openPositionValueMinorUnits: number;
    /** Sell quantity with no matching buy lot; zero in a valid run. */
    readonly unmatchedSellQuantity: number;
    /** Remaining FIFO cost basis of open lots, in paise. */
    readonly openCostBasisMinorUnits: number;
    /** Open position value minus open cost basis, in paise (may be negative). */
    readonly unrealizedMinorUnits: number;
    /**
     * Dividend cash credits applied during the run, in paise, from the
     * supplied adjustment records. Attribution identity for a run with
     * no unmatched sells: totalRealized + unrealized + dividend
     * credits = final portfolio value - initial capital.
     */
    readonly totalDividendCreditMinorUnits: number;
}

export interface RunMetrics {
    /**
     * Terminal valuation methodology + cash/holdings breakdown
     * (ruling 1A), carried through from the run result. For a legacy
     * result that recorded final cash/value but no breakdown, the
     * breakdown is reconstructed arithmetically (holdings = final
     * value - final cash) with `holdingsBasisRecorded: false`.
     */
    readonly terminalValuation: TerminalValuationBreakdown;
    readonly finalCashMinorUnits: number;
    readonly finalHoldingsValueMinorUnits: number;
    readonly cagr: number | null;
    readonly cagrUnavailableReason: string | null;
    readonly winRate: number | null;
    readonly winRateUnavailableReason: string | null;
    readonly tradeStatistics: RunTradeStatistics;
    readonly averageExposure: number | null;
    readonly averageExposureUnavailableReason: string | null;
    readonly maxExposure: number | null;
    readonly maxExposureUnavailableReason: string | null;
    /** Share of decisions holding at least one position. */
    readonly timeInMarket: number | null;
    readonly timeInMarketUnavailableReason: string | null;
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

export function computeCagr(input: {
    readonly initialCapitalMinorUnits: number;
    readonly finalPortfolioValueMinorUnits: number;
    readonly startAt: IsoTimestamp;
    readonly endAt: IsoTimestamp;
}): { readonly cagr: number | null; readonly cagrUnavailableReason: string | null } {
    const { initialCapitalMinorUnits, finalPortfolioValueMinorUnits, startAt, endAt } = input;
    if (initialCapitalMinorUnits <= 0) {
        return { cagr: null, cagrUnavailableReason: 'CAGR requires positive initial capital.' };
    }
    if (finalPortfolioValueMinorUnits <= 0) {
        return {
            cagr: null,
            cagrUnavailableReason: 'CAGR requires a positive final portfolio value.',
        };
    }
    const startMs = Date.parse(startAt);
    const endMs = Date.parse(endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return {
            cagr: null,
            cagrUnavailableReason: 'CAGR requires a final valuation strictly after the run start.',
        };
    }
    const years = (endMs - startMs) / MS_PER_YEAR;
    const cagr = Math.pow(finalPortfolioValueMinorUnits / initialCapitalMinorUnits, 1 / years) - 1;
    if (!Number.isFinite(cagr)) {
        return {
            cagr: null,
            cagrUnavailableReason: 'CAGR is outside the supported numeric range for this window.',
        };
    }
    return { cagr, cagrUnavailableReason: null };
}

interface Lot {
    quantity: number;
    /** Remaining cost basis of this lot in paise (cash actually paid, costs included). */
    costBasisRemainingMinorUnits: number;
}

export function computeTradeStatistics(input: {
    readonly decisions: readonly SimulationDecisionResult[];
    readonly finalPortfolioValueMinorUnits: number;
    readonly finalCashMinorUnits: number;
    /**
     * Corporate-action adjustments actually applied in the run
     * (CORP-007/008 records). A split restates open lot quantities
     * (cost basis unchanged) at its application time, after fills
     * executing at that instant, so a post-split sell matches the restated
     * holding instead of reporting unmatched quantity and a fabricated
     * loss. Dividend credits are totalled for the attribution
     * identity. Callers that omit this for a run with applied
     * adjustments get statistics that do not describe that run; the
     * run-record validator recomputes with the records and refuses a
     * mismatch.
     */
    readonly corporateActionAdjustmentsApplied?: readonly CorporateActionAdjustmentRecord[];
}): RunTradeStatistics {
    const lotsByInstrument = new Map<string, Lot[]>();
    const closedRealized: number[] = [];
    let unmatchedSellQuantity = 0;
    let totalDividendCreditMinorUnits = 0;
    // Fills are matched in EXECUTION order, not decision order: a
    // buy signalled earlier can fill after a later-signalled sell
    // (different next sessions), and matching in decision order
    // would close the sell against a lot that had not filled yet,
    // misstating realised P&L and open cost. Split adjustments
    // restate lots at their application time, after fills executing
    // at that same instant (the simulator settles due fills before
    // applying adjustments at a decision).
    type TradeEvent =
        | { readonly at: string; readonly kind: 'fill'; readonly decisionIndex: number; readonly orderIndex: number; readonly order: SimulationDecisionResult['orders'][number] }
        | { readonly at: string; readonly kind: 'adjustment'; readonly decisionIndex: number; readonly orderIndex: number; readonly record: CorporateActionAdjustmentRecord };
    const events: TradeEvent[] = [];
    input.decisions.forEach((decision, decisionIndex) => {
        decision.orders.forEach((order, orderIndex) => {
            if (order.filledQuantity > 0) {
                events.push({
                    at: order.executionAt ?? decision.decisionAt,
                    kind: 'fill', decisionIndex, orderIndex, order,
                });
            }
        });
    });
    (input.corporateActionAdjustmentsApplied ?? []).forEach((record, index) => {
        events.push({
            at: record.appliedAt, kind: 'adjustment',
            decisionIndex: Number.MAX_SAFE_INTEGER, orderIndex: index, record,
        });
    });
    events.sort((a, b) => {
        if (a.at !== b.at) { return a.at < b.at ? -1 : 1; }
        if (a.kind !== b.kind) { return a.kind === 'fill' ? -1 : 1; }
        if (a.decisionIndex !== b.decisionIndex) { return a.decisionIndex - b.decisionIndex; }
        return a.orderIndex - b.orderIndex;
    });
    for (const event of events) {
        if (event.kind === 'adjustment') {
            const record = event.record;
            if (record.type === 'split' && record.factor !== null && Number.isFinite(record.factor) && record.factor > 0) {
                for (const lot of lotsByInstrument.get(record.instrumentId) ?? []) {
                    lot.quantity *= record.factor;
                }
            } else if (record.type === 'dividend') {
                totalDividendCreditMinorUnits += record.cashCreditMinorUnits;
            }
            continue;
        }
        const order = event.order;
        if (order.side === 'buy') {
            const lots = lotsByInstrument.get(order.instrumentId) ?? [];
            lots.push({
                quantity: order.filledQuantity,
                costBasisRemainingMinorUnits: -order.netCashMinorUnits,
            });
            lotsByInstrument.set(order.instrumentId, lots);
        } else {
            const lots = lotsByInstrument.get(order.instrumentId) ?? [];
            let remaining = order.filledQuantity;
            let allocatedCostMinorUnits = 0;
            while (remaining > 0 && lots.length > 0) {
                const lot = lots[0];
                if (lot === undefined) {
                    break;
                }
                const matched = Math.min(remaining, lot.quantity);
                const allocated = matched >= lot.quantity
                    ? lot.costBasisRemainingMinorUnits
                    : Math.round(lot.costBasisRemainingMinorUnits * (matched / lot.quantity));
                allocatedCostMinorUnits += allocated;
                lot.costBasisRemainingMinorUnits -= allocated;
                lot.quantity -= matched;
                remaining -= matched;
                if (lot.quantity <= 0) {
                    lots.shift();
                }
            }
            if (remaining > 0) {
                unmatchedSellQuantity += remaining;
            }
            const matchedQuantity = order.filledQuantity - remaining;
            if (matchedQuantity > 0) {
                const matchedProceedsMinorUnits = remaining === 0
                    ? order.netCashMinorUnits
                    : Math.round(order.netCashMinorUnits * (matchedQuantity / order.filledQuantity));
                closedRealized.push(matchedProceedsMinorUnits - allocatedCostMinorUnits);
            }
        }
    }
    const wins = closedRealized.filter((value) => value > 0);
    const losses = closedRealized.filter((value) => value < 0);
    const breakeven = closedRealized.filter((value) => value === 0);
    let maxConsecutiveWinningTrades = 0;
    let maxConsecutiveLosingTrades = 0;
    let winStreak = 0;
    let lossStreak = 0;
    for (const value of closedRealized) {
        winStreak = value > 0 ? winStreak + 1 : 0;
        lossStreak = value < 0 ? lossStreak + 1 : 0;
        maxConsecutiveWinningTrades = Math.max(maxConsecutiveWinningTrades, winStreak);
        maxConsecutiveLosingTrades = Math.max(maxConsecutiveLosingTrades, lossStreak);
    }
    const totalRealizedMinorUnits = closedRealized.reduce((total, value) => total + value, 0);
    const grossWinning = wins.reduce((total, value) => total + value, 0);
    const grossLosing = losses.reduce((total, value) => total + value, 0);
    let openTradeCount = 0;
    let openCostBasisMinorUnits = 0;
    for (const lots of lotsByInstrument.values()) {
        openTradeCount += lots.length;
        for (const lot of lots) {
            openCostBasisMinorUnits += lot.costBasisRemainingMinorUnits;
        }
    }
    const openPositionValueMinorUnits =
        input.finalPortfolioValueMinorUnits - input.finalCashMinorUnits;
    return {
        closedTradeCount: closedRealized.length,
        winningTradeCount: wins.length,
        losingTradeCount: losses.length,
        breakevenTradeCount: breakeven.length,
        winRate: closedRealized.length === 0 ? null : wins.length / closedRealized.length,
        winRateUnavailableReason:
            closedRealized.length === 0 ? 'Win rate requires at least one closed trade.' : null,
        totalRealizedMinorUnits,
        grossWinningMinorUnits: grossWinning,
        grossLosingMinorUnits: grossLosing,
        profitFactor: losses.length === 0 ? null : grossWinning / Math.abs(grossLosing),
        profitFactorUnavailableReason:
            losses.length === 0 ? 'Profit factor requires at least one losing trade.' : null,
        averageWinMinorUnits: wins.length === 0 ? null : grossWinning / wins.length,
        averageWinMinorUnitsUnavailableReason:
            wins.length === 0 ? 'Average win requires at least one winning trade.' : null,
        averageLossMinorUnits: losses.length === 0 ? null : grossLosing / losses.length,
        averageLossMinorUnitsUnavailableReason:
            losses.length === 0 ? 'Average loss requires at least one losing trade.' : null,
        largestWinMinorUnits: wins.length === 0 ? null : Math.max(...wins),
        largestWinMinorUnitsUnavailableReason:
            wins.length === 0 ? 'Largest win requires at least one winning trade.' : null,
        largestLossMinorUnits: losses.length === 0 ? null : Math.min(...losses),
        largestLossMinorUnitsUnavailableReason:
            losses.length === 0 ? 'Largest loss requires at least one losing trade.' : null,
        expectancyMinorUnits:
            closedRealized.length === 0 ? null : totalRealizedMinorUnits / closedRealized.length,
        expectancyMinorUnitsUnavailableReason:
            closedRealized.length === 0 ? 'Expectancy requires at least one closed trade.' : null,
        payoffRatio:
            wins.length === 0 || losses.length === 0
                ? null
                : grossWinning / wins.length / Math.abs(grossLosing / losses.length),
        payoffRatioUnavailableReason:
            wins.length === 0
                ? 'Payoff ratio requires at least one winning trade.'
                : losses.length === 0
                  ? 'Payoff ratio requires at least one losing trade.'
                  : null,
        maxConsecutiveWinningTrades,
        maxConsecutiveLosingTrades,
        openTradeCount,
        openPositionValueMinorUnits,
        unmatchedSellQuantity,
        openCostBasisMinorUnits,
        unrealizedMinorUnits: openPositionValueMinorUnits - openCostBasisMinorUnits,
        totalDividendCreditMinorUnits,
    };
}

export function computeExposure(input: {
    readonly decisions: readonly SimulationDecisionResult[];
}): {
    readonly averageExposure: number | null;
    readonly averageExposureUnavailableReason: string | null;
    readonly maxExposure: number | null;
    readonly maxExposureUnavailableReason: string | null;
    readonly timeInMarket: number | null;
    readonly timeInMarketUnavailableReason: string | null;
} {
    if (input.decisions.length === 0) {
        const reason = 'Exposure requires at least one decision valuation.';
        return {
            averageExposure: null,
            averageExposureUnavailableReason: reason,
            maxExposure: null,
            maxExposureUnavailableReason: reason,
            timeInMarket: null,
            timeInMarketUnavailableReason: reason,
        };
    }
    if (input.decisions.some((decision) => decision.portfolioValueMinorUnits <= 0)) {
        const reason = 'Exposure requires a positive portfolio valuation at every decision.';
        return {
            averageExposure: null,
            averageExposureUnavailableReason: reason,
            maxExposure: null,
            maxExposureUnavailableReason: reason,
            timeInMarket: null,
            timeInMarketUnavailableReason: reason,
        };
    }
    const fractions = input.decisions.map(
        (decision) =>
            (decision.portfolioValueMinorUnits - decision.cashMinorUnits) /
            decision.portfolioValueMinorUnits,
    );
    const averageExposure = fractions.reduce((total, value) => total + value, 0) / fractions.length;
    const decisionsWithHoldings = input.decisions.filter(
        (decision) => decision.holdings.length > 0,
    ).length;
    return {
        averageExposure,
        averageExposureUnavailableReason: null,
        maxExposure: Math.max(...fractions),
        maxExposureUnavailableReason: null,
        timeInMarket: decisionsWithHoldings / input.decisions.length,
        timeInMarketUnavailableReason: null,
    };
}

/**
 * Compute the full run-metrics set from a finished run result.
 *
 * `startAt` is the run window start from the run configuration: the
 * result itself does not carry it, and the first decision time is not
 * a substitute (decisions happen after the window opens, so using it
 * would understate the period and overstate CAGR). A caller that
 * cannot name the run start must not call this for CAGR; the
 * simulator computes the in-run CAGR itself in `computeMetrics`,
 * where the configuration start is available.
 */
export function computeRunMetrics(result: SimulationRunResult, startAt: IsoTimestamp): RunMetrics {
    const decisionTimes = result.decisions.map((decision) => decision.decisionAt);
    const lastDecisionAt = decisionTimes[decisionTimes.length - 1];
    const cagr =
        lastDecisionAt === undefined
            ? {
                  cagr: null,
                  cagrUnavailableReason: 'CAGR requires at least one decision valuation.',
              }
            : computeCagr({
                  initialCapitalMinorUnits: result.metrics.initialCapitalMinorUnits,
                  finalPortfolioValueMinorUnits: result.metrics.finalPortfolioValueMinorUnits,
                  startAt,
                  endAt: lastDecisionAt,
              });
    const tradeStatistics = computeTradeStatistics({
        decisions: result.terminalTimingPolicy === 'last-decision-v1' && lastDecisionAt
            ? result.decisions.map((decision) => ({
                ...decision,
                orders: decision.orders.filter((order) => !order.executionAt || order.executionAt <= lastDecisionAt)
            }))
            : result.decisions,
        finalPortfolioValueMinorUnits: result.metrics.finalPortfolioValueMinorUnits,
        finalCashMinorUnits: result.metrics.finalCashMinorUnits,
        corporateActionAdjustmentsApplied: result.corporateActionAdjustmentsApplied,
    });
    const exposure = computeExposure({ decisions: result.decisions });
    const recorded = (result.metrics as { terminalValuation?: TerminalValuationBreakdown })
        .terminalValuation;
    const terminalValuation = recorded ?? buildCashAdjustedValuationBreakdown({
        totalValueMinorUnits: result.metrics.finalPortfolioValueMinorUnits,
        cashMinorUnits: result.metrics.finalCashMinorUnits,
        holdingsValueMinorUnits:
            result.metrics.finalPortfolioValueMinorUnits - result.metrics.finalCashMinorUnits,
        holdingsBasisRecorded: false
    });
    return {
        terminalValuation,
        finalCashMinorUnits: terminalValuation.cashMinorUnits,
        finalHoldingsValueMinorUnits: terminalValuation.holdingsValueMinorUnits,
        cagr: cagr.cagr,
        cagrUnavailableReason: cagr.cagrUnavailableReason,
        winRate: tradeStatistics.winRate,
        winRateUnavailableReason: tradeStatistics.winRateUnavailableReason,
        tradeStatistics,
        averageExposure: exposure.averageExposure,
        averageExposureUnavailableReason: exposure.averageExposureUnavailableReason,
        maxExposure: exposure.maxExposure,
        maxExposureUnavailableReason: exposure.maxExposureUnavailableReason,
        timeInMarket: exposure.timeInMarket,
        timeInMarketUnavailableReason: exposure.timeInMarketUnavailableReason,
    };
}
