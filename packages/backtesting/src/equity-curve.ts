import type { IsoTimestamp } from './contracts.js';
import type { SimulationDecisionResult } from './simulation.js';

/**
 * Equity curve, drawdown path and cost drag for a finished run
 * (Mission R, Day 3 slice B).
 *
 * What already existed before this module, and is NOT recomputed
 * differently here: win rate / profit factor / FIFO trade statistics
 * (`./run-metrics.ts`), volatility / Sharpe / Sortino / turnover /
 * benchmark total return / alpha / tracking error / information
 * ratio (`./benchmark-metrics.ts`, explicit rates and benchmark
 * only), maximum drawdown with peak/trough/recovery, CAGR, XIRR and
 * total return (`SimulationMetrics`), and per-fill fixed fee /
 * proportional commission / slippage / tick adjustment with run
 * totals (`./simulation.ts`). Position sizing is explicit in the
 * strategy definition (fixed quantity, fixed cash, or fraction of
 * portfolio value; `./strategy-definition.ts`) and is reproducible
 * from the recorded strategy digests plus the registry entry.
 *
 * The genuine gaps this module fills are the series and the
 * attribution a chart or reviewer needs, which previously had to be
 * reconstructed ad hoc from the decision records:
 *
 * - One equity point per decision valuation, exactly as recorded:
 *   portfolio value, settled cash, holdings value (value minus
 *   cash), the simple period return versus the previous point, the
 *   cumulative return versus the explicitly supplied initial
 *   capital, the running peak, and the drawdown from that peak.
 *   No initial-capital point is synthesised at an invented time:
 *   the first point is the first decision valuation, its period
 *   return is null (there is no previous recorded valuation), and
 *   initial capital enters only as the named cumulative-return
 *   denominator. The terminal point is the last decision valuation;
 *   it carries the same cash-adjusted hybrid basis as every other
 *   decision valuation (ruling 1A) and is not a verified market
 *   price.
 * - Drawdown summary over that path: maximum drawdown (which
 *   reconciles with `SimulationMetrics.maxDrawdown` on the same
 *   decisions), its peak and trough, the current (last point)
 *   drawdown, and the longest underwater stretch measured in
 *   consecutive decision points below their running peak. Duration
 *   is counted in decision points, never converted to calendar
 *   time, because decision spacing is a caller choice.
 * - Best and worst period returns with the decision time each
 *   period ended at.
 * - Calmar ratio as a pure function of two already-computed
 *   figures: CAGR divided by the absolute maximum drawdown. It is
 *   unavailable, never infinite, when there was no drawdown.
 * - Cost drag attribution over filled orders: fixed fees,
 *   proportional commission, slippage and the signed tick-grid
 *   cost, split by side, with each total also expressed as a
 *   fraction of the explicitly supplied initial capital.
 *   `explicitCostsMinorUnits` (fees plus commission) reconciles
 *   with `SimulationMetrics.totalCostsMinorUnits` and
 *   `slippageMinorUnits` with `totalSlippageMinorUnits` on the
 *   same decisions. Slippage and tick adjustment are already
 *   embedded in the executed price; the all-in figure is an
 *   attribution of drag versus the reference open, not an
 *   additional cash deduction, and must never be subtracted from
 *   cash a second time.
 *
 * Fail-closed rules: malformed records throw `RangeError` and are
 * never repaired (non-integer or non-positive portfolio values,
 * negative cash, cash above portfolio value, decision times not
 * strictly increasing, non-finite order cost fields, a maximum
 * drawdown outside [-1, 0]). Figures that are merely unsupported
 * by the data (no decisions, one decision, no filled orders, no
 * drawdown for Calmar) are null with an explicit reason. Nothing
 * here assumes a trading calendar, a risk-free rate, a benchmark
 * or a cost schedule: every denominator is supplied by the caller.
 * Ratios are floating-point reports only, never cash inputs; cash
 * stays in integer paise in the simulator.
 */

export interface EquityCurvePoint {
    readonly decisionAt: IsoTimestamp;
    readonly portfolioValueMinorUnits: number;
    readonly cashMinorUnits: number;
    /** Portfolio value minus cash, in paise (never negative in a valid run). */
    readonly holdingsValueMinorUnits: number;
    /** Simple return versus the previous point; null at the first point. */
    readonly periodReturn: number | null;
    /** Portfolio value versus the supplied initial capital, minus one. */
    readonly cumulativeReturnVsInitialCapital: number;
    /** Largest portfolio value at or before this point, in paise. */
    readonly runningPeakMinorUnits: number;
    /** Decision time at which the running peak was first reached. */
    readonly runningPeakAt: IsoTimestamp;
    /** Value / running peak - 1; zero at a peak, negative underwater. */
    readonly drawdownFromPeak: number;
}

export interface EquityCurve {
    readonly initialCapitalMinorUnits: number;
    readonly points: readonly EquityCurvePoint[];
    /** Most negative drawdownFromPeak; null with fewer than two points. */
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    /** Peak preceding the maximum-drawdown trough; null when max drawdown is 0 or unavailable. */
    readonly maxDrawdownPeakAt: IsoTimestamp | null;
    readonly maxDrawdownTroughAt: IsoTimestamp | null;
    /** Drawdown at the last point; null with no points. */
    readonly currentDrawdown: number | null;
    readonly currentDrawdownUnavailableReason: string | null;
    /**
     * Longest run of consecutive points below their running peak,
     * counted in decision points (0 when never underwater); null
     * with no points.
     */
    readonly longestUnderwaterPoints: number | null;
    readonly longestUnderwaterUnavailableReason: string | null;
    readonly longestUnderwaterStartAt: IsoTimestamp | null;
    readonly longestUnderwaterEndAt: IsoTimestamp | null;
    readonly bestPeriodReturn: number | null;
    readonly bestPeriodReturnAt: IsoTimestamp | null;
    readonly worstPeriodReturn: number | null;
    readonly worstPeriodReturnAt: IsoTimestamp | null;
    readonly periodReturnUnavailableReason: string | null;
}

function requirePositiveSafeInteger(value: number, label: string): void {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new RangeError(
            label + ' must be a positive safe integer number of minor units (paise).',
        );
    }
}

export function buildEquityCurve(input: {
    readonly decisions: readonly SimulationDecisionResult[];
    readonly initialCapitalMinorUnits: number;
}): EquityCurve {
    requirePositiveSafeInteger(input.initialCapitalMinorUnits, 'Initial capital');
    const points: EquityCurvePoint[] = [];
    let previousValue: number | null = null;
    let runningPeak = 0;
    let runningPeakAt: IsoTimestamp | null = null;
    let previousDecisionAt: IsoTimestamp | null = null;
    for (const decision of input.decisions) {
        if (!Number.isFinite(Date.parse(decision.decisionAt))) {
            throw new RangeError('Equity curve decisionAt must be a valid ISO timestamp.');
        }
        if (previousDecisionAt !== null && decision.decisionAt <= previousDecisionAt) {
            throw new RangeError(
                'Equity curve decision times must be strictly increasing; a duplicated or out-of-order valuation is never re-sorted or merged.',
            );
        }
        requirePositiveSafeInteger(decision.portfolioValueMinorUnits, 'Decision portfolio value');
        if (!Number.isSafeInteger(decision.cashMinorUnits) || decision.cashMinorUnits < 0) {
            throw new RangeError(
                'Decision cash must be a non-negative safe integer number of minor units (paise).',
            );
        }
        if (decision.cashMinorUnits > decision.portfolioValueMinorUnits) {
            throw new RangeError(
                'Decision cash exceeds portfolio value, implying a negative holdings value; short positions are rejected by the engine, so this record is refused rather than charted.',
            );
        }
        if (decision.portfolioValueMinorUnits > runningPeak) {
            runningPeak = decision.portfolioValueMinorUnits;
            runningPeakAt = decision.decisionAt;
        }
        points.push({
            decisionAt: decision.decisionAt,
            portfolioValueMinorUnits: decision.portfolioValueMinorUnits,
            cashMinorUnits: decision.cashMinorUnits,
            holdingsValueMinorUnits: decision.portfolioValueMinorUnits - decision.cashMinorUnits,
            periodReturn:
                previousValue === null
                    ? null
                    : decision.portfolioValueMinorUnits / previousValue - 1,
            cumulativeReturnVsInitialCapital:
                decision.portfolioValueMinorUnits / input.initialCapitalMinorUnits - 1,
            runningPeakMinorUnits: runningPeak,
            // runningPeakAt is set on the first point because every
            // valid value is positive and therefore above the initial 0.
            runningPeakAt: runningPeakAt ?? decision.decisionAt,
            drawdownFromPeak: decision.portfolioValueMinorUnits / runningPeak - 1,
        });
        previousValue = decision.portfolioValueMinorUnits;
        previousDecisionAt = decision.decisionAt;
    }

    if (points.length === 0) {
        const reason = 'Equity curve requires at least one decision valuation.';
        return {
            initialCapitalMinorUnits: input.initialCapitalMinorUnits,
            points,
            maxDrawdown: null,
            maxDrawdownUnavailableReason: reason,
            maxDrawdownPeakAt: null,
            maxDrawdownTroughAt: null,
            currentDrawdown: null,
            currentDrawdownUnavailableReason: reason,
            longestUnderwaterPoints: null,
            longestUnderwaterUnavailableReason: reason,
            longestUnderwaterStartAt: null,
            longestUnderwaterEndAt: null,
            bestPeriodReturn: null,
            bestPeriodReturnAt: null,
            worstPeriodReturn: null,
            worstPeriodReturnAt: null,
            periodReturnUnavailableReason: reason,
        };
    }

    let maxDrawdown = 0;
    let maxDrawdownPeakAt: IsoTimestamp | null = null;
    let maxDrawdownTroughAt: IsoTimestamp | null = null;
    let bestPeriodReturn: number | null = null;
    let bestPeriodReturnAt: IsoTimestamp | null = null;
    let worstPeriodReturn: number | null = null;
    let worstPeriodReturnAt: IsoTimestamp | null = null;
    let underwaterRun = 0;
    let underwaterStartAt: IsoTimestamp | null = null;
    let longestUnderwaterPoints = 0;
    let longestUnderwaterStartAt: IsoTimestamp | null = null;
    let longestUnderwaterEndAt: IsoTimestamp | null = null;
    for (const point of points) {
        if (point.drawdownFromPeak < maxDrawdown) {
            maxDrawdown = point.drawdownFromPeak;
            maxDrawdownPeakAt = point.runningPeakAt;
            maxDrawdownTroughAt = point.decisionAt;
        }
        if (point.periodReturn !== null) {
            if (bestPeriodReturn === null || point.periodReturn > bestPeriodReturn) {
                bestPeriodReturn = point.periodReturn;
                bestPeriodReturnAt = point.decisionAt;
            }
            if (worstPeriodReturn === null || point.periodReturn < worstPeriodReturn) {
                worstPeriodReturn = point.periodReturn;
                worstPeriodReturnAt = point.decisionAt;
            }
        }
        if (point.drawdownFromPeak < 0) {
            if (underwaterRun === 0) {
                underwaterStartAt = point.decisionAt;
            }
            underwaterRun += 1;
            if (underwaterRun > longestUnderwaterPoints) {
                longestUnderwaterPoints = underwaterRun;
                longestUnderwaterStartAt = underwaterStartAt;
                longestUnderwaterEndAt = point.decisionAt;
            }
        } else {
            underwaterRun = 0;
            underwaterStartAt = null;
        }
    }
    const lastPoint = points[points.length - 1];
    const periodReason =
        points.length < 2
            ? 'Period returns and maximum drawdown require at least two decision valuations.'
            : null;
    return {
        initialCapitalMinorUnits: input.initialCapitalMinorUnits,
        points,
        maxDrawdown: points.length < 2 ? null : maxDrawdown,
        maxDrawdownUnavailableReason: periodReason,
        maxDrawdownPeakAt: points.length < 2 ? null : maxDrawdownPeakAt,
        maxDrawdownTroughAt: points.length < 2 ? null : maxDrawdownTroughAt,
        currentDrawdown: lastPoint?.drawdownFromPeak ?? null,
        currentDrawdownUnavailableReason: null,
        longestUnderwaterPoints,
        longestUnderwaterUnavailableReason: null,
        longestUnderwaterStartAt,
        longestUnderwaterEndAt,
        bestPeriodReturn,
        bestPeriodReturnAt,
        worstPeriodReturn,
        worstPeriodReturnAt,
        periodReturnUnavailableReason: periodReason,
    };
}

/**
 * Calmar ratio = CAGR / |maximum drawdown|, over figures the caller
 * already computed (for example `SimulationMetrics.cagr` and
 * `SimulationMetrics.maxDrawdown` from the same run). Unavailable
 * with a reason when either input is unavailable or the drawdown
 * is zero: a run with no drawdown has no finite Calmar ratio, and
 * reporting infinity or a large invented number would misstate it.
 */
export function computeCalmarRatio(input: {
    readonly cagr: number | null;
    readonly cagrUnavailableReason: string | null;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
}): { readonly calmarRatio: number | null; readonly calmarRatioUnavailableReason: string | null } {
    if (input.cagr !== null && !Number.isFinite(input.cagr)) {
        throw new RangeError('Calmar ratio CAGR input must be finite when available.');
    }
    if (
        input.maxDrawdown !== null &&
        (!Number.isFinite(input.maxDrawdown) || input.maxDrawdown > 0 || input.maxDrawdown < -1)
    ) {
        throw new RangeError(
            'Calmar ratio maximum drawdown input must be between -1 and 0 when available.',
        );
    }
    if (input.cagr === null) {
        return {
            calmarRatio: null,
            calmarRatioUnavailableReason:
                'Calmar ratio requires CAGR: ' +
                (input.cagrUnavailableReason ?? 'CAGR is unavailable.'),
        };
    }
    if (input.maxDrawdown === null) {
        return {
            calmarRatio: null,
            calmarRatioUnavailableReason:
                'Calmar ratio requires maximum drawdown: ' +
                (input.maxDrawdownUnavailableReason ?? 'Maximum drawdown is unavailable.'),
        };
    }
    if (input.maxDrawdown === 0) {
        return {
            calmarRatio: null,
            calmarRatioUnavailableReason:
                'Calmar ratio is undefined when maximum drawdown is zero; it is never reported as infinite.',
        };
    }
    return {
        calmarRatio: input.cagr / Math.abs(input.maxDrawdown),
        calmarRatioUnavailableReason: null,
    };
}

export interface CostDragSide {
    readonly filledOrderCount: number;
    readonly grossMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    readonly slippageMinorUnits: number;
    /**
     * Signed tick-grid cost in paise: positive when the tick
     * adjustment moved the executed price against the trader
     * (buy rounded up, sell rounded down), negative when it moved
     * in the trader's favour.
     */
    readonly tickCostMinorUnits: number;
}

export interface CostDrag {
    readonly initialCapitalMinorUnits: number;
    readonly filledOrderCount: number;
    readonly grossTradedMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    /** Fixed fees plus commission; reconciles with SimulationMetrics.totalCostsMinorUnits. */
    readonly explicitCostsMinorUnits: number;
    /** Reconciles with SimulationMetrics.totalSlippageMinorUnits. */
    readonly slippageMinorUnits: number;
    readonly tickCostMinorUnits: number;
    /**
     * Explicit costs plus slippage plus signed tick cost: total
     * drag versus the reference open. Attribution only; slippage
     * and tick adjustment are already in the executed price.
     */
    readonly allInDragMinorUnits: number;
    readonly explicitCostsFractionOfInitialCapital: number;
    readonly slippageFractionOfInitialCapital: number;
    readonly allInDragFractionOfInitialCapital: number;
    readonly buy: CostDragSide;
    readonly sell: CostDragSide;
}

function emptySide(): {
    filledOrderCount: number;
    grossMinorUnits: number;
    fixedFeeMinorUnits: number;
    proportionalCommissionMinorUnits: number;
    slippageMinorUnits: number;
    tickCostMinorUnits: number;
} {
    return {
        filledOrderCount: 0,
        grossMinorUnits: 0,
        fixedFeeMinorUnits: 0,
        proportionalCommissionMinorUnits: 0,
        slippageMinorUnits: 0,
        tickCostMinorUnits: 0,
    };
}

export function computeCostDrag(input: {
    readonly decisions: readonly SimulationDecisionResult[];
    readonly initialCapitalMinorUnits: number;
}): CostDrag {
    requirePositiveSafeInteger(input.initialCapitalMinorUnits, 'Initial capital');
    const buy = emptySide();
    const sell = emptySide();
    for (const decision of input.decisions) {
        for (const order of decision.orders) {
            if (!Number.isFinite(order.filledQuantity) || order.filledQuantity < 0) {
                throw new RangeError(
                    'Cost drag requires a non-negative finite filled quantity on every order.',
                );
            }
            if (order.filledQuantity === 0) {
                continue;
            }
            for (const [label, value] of [
                ['gross value', order.grossMinorUnits],
                ['fixed fee', order.fixedFeeMinorUnits],
                ['proportional commission', order.proportionalCommissionMinorUnits],
                ['slippage', order.slippageMinorUnits],
                ['tick adjustment', order.tickAdjustmentMinorUnits],
            ] as const) {
                if (!Number.isFinite(value)) {
                    throw new RangeError(
                        'Cost drag requires a finite ' + label + ' on every filled order.',
                    );
                }
            }
            if (
                order.grossMinorUnits < 0 ||
                order.fixedFeeMinorUnits < 0 ||
                order.proportionalCommissionMinorUnits < 0 ||
                order.slippageMinorUnits < 0
            ) {
                throw new RangeError(
                    'Cost drag gross value, fees, commission and slippage must be non-negative on a filled order; a negative cost is refused, never netted silently.',
                );
            }
            const side = order.side === 'buy' ? buy : sell;
            side.filledOrderCount += 1;
            side.grossMinorUnits += order.grossMinorUnits;
            side.fixedFeeMinorUnits += order.fixedFeeMinorUnits;
            side.proportionalCommissionMinorUnits += order.proportionalCommissionMinorUnits;
            side.slippageMinorUnits += order.slippageMinorUnits;
            side.tickCostMinorUnits +=
                (order.side === 'buy' ? 1 : -1) *
                order.tickAdjustmentMinorUnits *
                order.filledQuantity;
        }
    }
    const fixedFeeMinorUnits = buy.fixedFeeMinorUnits + sell.fixedFeeMinorUnits;
    const proportionalCommissionMinorUnits =
        buy.proportionalCommissionMinorUnits + sell.proportionalCommissionMinorUnits;
    const explicitCostsMinorUnits = fixedFeeMinorUnits + proportionalCommissionMinorUnits;
    const slippageMinorUnits = buy.slippageMinorUnits + sell.slippageMinorUnits;
    const tickCostMinorUnits = buy.tickCostMinorUnits + sell.tickCostMinorUnits;
    const allInDragMinorUnits = explicitCostsMinorUnits + slippageMinorUnits + tickCostMinorUnits;
    return {
        initialCapitalMinorUnits: input.initialCapitalMinorUnits,
        filledOrderCount: buy.filledOrderCount + sell.filledOrderCount,
        grossTradedMinorUnits: buy.grossMinorUnits + sell.grossMinorUnits,
        fixedFeeMinorUnits,
        proportionalCommissionMinorUnits,
        explicitCostsMinorUnits,
        slippageMinorUnits,
        tickCostMinorUnits,
        allInDragMinorUnits,
        explicitCostsFractionOfInitialCapital:
            explicitCostsMinorUnits / input.initialCapitalMinorUnits,
        slippageFractionOfInitialCapital: slippageMinorUnits / input.initialCapitalMinorUnits,
        allInDragFractionOfInitialCapital: allInDragMinorUnits / input.initialCapitalMinorUnits,
        buy,
        sell,
    };
}
