import type { Currency } from '@pfo/models';
import type { SimulationRunResult } from './simulation.js';

/**
 * Side-by-side comparison of finished backtest runs (Mission 7).
 *
 * A comparison never invents a winner: every row carries each run's
 * value (or its unavailable reason), the arithmetic delta against
 * the first run, and whether higher is better for that metric
 * (`null` where the direction is a matter of preference, for
 * example turnover or time in market). Runs must share a currency;
 * comparing runs in different currencies is refused, because no FX
 * conversion is performed anywhere in this repository. Runs that
 * differ in strategy, engine version or dataset versions are
 * compared anyway — the difference is the point of comparing — but
 * every such difference is listed in `warnings` so a delta is never
 * mistaken for a like-for-like result.
 *
 * Walk-forward validation is deliberately NOT an approval here: a
 * comparison reports what ran, and `walk-forward-stability.ts` is
 * the only place a stability verdict is formed, from
 * caller-supplied thresholds. Nothing in this module enables,
 * recommends or ranks a strategy for use.
 */

export interface RunComparisonRow {
    /** Stable metric key, for example `totalReturn` or `maxDrawdown`. */
    readonly metric: string;
    readonly label: string;
    /** One value per run, in run order; null when that run reports it unavailable. */
    readonly values: ReadonlyArray<number | null>;
    /** One unavailable reason per run; null when the value is available. */
    readonly unavailableReasons: ReadonlyArray<string | null>;
    /** Value minus the first run's value; null when either side is unavailable. */
    readonly deltasVsFirst: ReadonlyArray<number | null>;
    /** True when higher is better, false when lower is better, null when directional preference is not defined. */
    readonly higherIsBetter: boolean | null;
}

export interface RunComparison {
    readonly runIds: readonly string[];
    readonly runLabels: readonly string[];
    readonly currency: Currency;
    readonly rows: readonly RunComparisonRow[];
    readonly warnings: readonly string[];
}

interface MetricSpec {
    readonly metric: string;
    readonly label: string;
    readonly higherIsBetter: boolean | null;
    readonly read: (run: SimulationRunResult) => {
        readonly value: number | null;
        readonly reason: string | null;
    };
}

const METRIC_SPECS: readonly MetricSpec[] = [
    {
        metric: 'totalReturn',
        label: 'Total return',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.totalReturn,
            reason: run.metrics.totalReturnUnavailableReason,
        }),
    },
    {
        metric: 'cagr',
        label: 'CAGR',
        higherIsBetter: true,
        read: (run) => ({ value: run.metrics.cagr, reason: run.metrics.cagrUnavailableReason }),
    },
    {
        metric: 'xirr',
        label: 'XIRR',
        higherIsBetter: true,
        read: (run) => ({ value: run.metrics.xirr, reason: run.metrics.xirrUnavailableReason }),
    },
    {
        metric: 'maxDrawdown',
        label: 'Maximum drawdown',
        // Drawdown is signed in [-1, 0]: -5% is better than -20%, so
        // higher (closer to zero) is better.
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.maxDrawdown,
            reason: run.metrics.maxDrawdownUnavailableReason,
        }),
    },
    {
        metric: 'volatility',
        label: 'Volatility (annualised)',
        higherIsBetter: false,
        read: (run) => ({
            value: run.metrics.volatility,
            reason: run.metrics.volatilityUnavailableReason,
        }),
    },
    {
        metric: 'sharpeRatio',
        label: 'Sharpe ratio',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.sharpeRatio,
            reason: run.metrics.sharpeRatioUnavailableReason,
        }),
    },
    {
        metric: 'sortinoRatio',
        label: 'Sortino ratio',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.sortinoRatio,
            reason: run.metrics.sortinoRatioUnavailableReason,
        }),
    },
    {
        metric: 'winRate',
        label: 'Win rate (closed trades)',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.winRate,
            reason: run.metrics.winRateUnavailableReason,
        }),
    },
    {
        metric: 'turnover',
        label: 'Turnover (per run)',
        higherIsBetter: null,
        read: (run) => ({
            value: run.metrics.turnover,
            reason: run.metrics.turnoverUnavailableReason,
        }),
    },
    {
        metric: 'averageExposure',
        label: 'Average exposure',
        higherIsBetter: null,
        read: (run) => ({
            value: run.metrics.averageExposure,
            reason: run.metrics.averageExposureUnavailableReason,
        }),
    },
    {
        metric: 'timeInMarket',
        label: 'Time in market',
        higherIsBetter: null,
        read: (run) => ({
            value: run.metrics.timeInMarket,
            reason: run.metrics.timeInMarketUnavailableReason,
        }),
    },
    {
        metric: 'benchmarkTotalReturn',
        label: 'Benchmark total return',
        higherIsBetter: null,
        read: (run) => ({
            value: run.metrics.benchmarkTotalReturn,
            reason: run.metrics.benchmarkTotalReturnUnavailableReason,
        }),
    },
    {
        metric: 'alphaVsBenchmark',
        label: 'Alpha vs benchmark',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.alphaVsBenchmark,
            reason: run.metrics.alphaVsBenchmarkUnavailableReason,
        }),
    },
    {
        metric: 'trackingError',
        label: 'Tracking error (annualised)',
        higherIsBetter: false,
        read: (run) => ({
            value: run.metrics.trackingError,
            reason: run.metrics.trackingErrorUnavailableReason,
        }),
    },
    {
        metric: 'totalCostsMinorUnits',
        label: 'Total costs (paise)',
        higherIsBetter: false,
        read: (run) => ({ value: run.metrics.totalCostsMinorUnits, reason: null }),
    },
    {
        metric: 'totalSlippageMinorUnits',
        label: 'Total slippage (paise)',
        higherIsBetter: false,
        read: (run) => ({ value: run.metrics.totalSlippageMinorUnits, reason: null }),
    },
    {
        metric: 'closedTradeCount',
        label: 'Closed trades',
        higherIsBetter: null,
        read: (run) => ({ value: run.metrics.tradeStatistics.closedTradeCount, reason: null }),
    },
    {
        metric: 'totalRealizedMinorUnits',
        label: 'Total realised P&L (paise)',
        higherIsBetter: true,
        read: (run) => ({
            value: run.metrics.tradeStatistics.totalRealizedMinorUnits,
            reason: null,
        }),
    },
];

export function compareRuns(runs: readonly SimulationRunResult[]): RunComparison {
    if (runs.length < 2) {
        throw new RangeError('Run comparison requires at least two runs.');
    }
    const first = runs[0];
    if (first === undefined) {
        throw new RangeError('Run comparison requires at least two runs.');
    }
    if (runs.some((run) => run.currency !== first.currency)) {
        throw new RangeError(
            'Run comparison requires every run to use the same currency; no FX conversion is performed.',
        );
    }
    const warnings: string[] = [];
    const strategyKeys = new Set(runs.map((run) => `${run.strategy.id}@${run.strategy.version}`));
    if (strategyKeys.size > 1) {
        warnings.push(
            `Compared runs use different strategies: ${[...strategyKeys].sort().join(', ')}.`,
        );
    }
    const engineVersions = new Set(runs.map((run) => run.engineVersion));
    if (engineVersions.size > 1) {
        warnings.push(
            `Compared runs use different engine versions: ${[...engineVersions].sort().join(', ')}.`,
        );
    }
    const datasetKeys = new Set(
        runs.map((run) =>
            run.datasetVersions
                .map(
                    (dataset) =>
                        `${dataset.id}@${String(dataset.version)}:${dataset.contentDigest}`,
                )
                .sort()
                .join('|'),
        ),
    );
    if (datasetKeys.size > 1) {
        warnings.push(
            'Compared runs use different dataset versions; deltas may reflect different data, not only different strategies.',
        );
    }
    const configurationIds = new Set(runs.map((run) => run.configurationId));
    if (configurationIds.size > 1) {
        warnings.push(
            `Compared runs use different run configurations: ${[...configurationIds].sort().join(', ')}.`,
        );
    }
    const strategyDigests = new Set(
        runs.map((run) => `${run.strategy.implementationDigest}:${run.strategy.parametersDigest}`),
    );
    if (strategyDigests.size > 1) {
        warnings.push(
            'Compared runs use different strategy implementation/parameter digests; deltas may reflect different strategy code or parameters.',
        );
    }
    if (new Set(runs.map((run) => run.metrics.initialCapitalMinorUnits)).size > 1) {
        warnings.push(
            'Compared runs use different initial capital; absolute paise deltas are not like-for-like.',
        );
    }
    if (new Set(runs.map((run) => run.recordedAtCutoff)).size > 1) {
        warnings.push(
            'Compared runs use different recorded-at cutoffs; deltas may reflect different knowledge states.',
        );
    }
    const windowKeys = new Set(runs.map((run) => {
        const firstDecision = run.decisions[0]?.decisionAt ?? 'none';
        const lastDecision = run.decisions[run.decisions.length - 1]?.decisionAt ?? 'none';
        return `${firstDecision}..${lastDecision}`;
    }));
    if (windowKeys.size > 1) {
        warnings.push(
            'Compared runs cover different decision windows; deltas may reflect different periods.',
        );
    }
    const assumptionKeys = new Set(runs.map((run) => JSON.stringify(run.executionAssumptions)));
    if (assumptionKeys.size > 1) {
        warnings.push(
            'Compared runs use different execution assumptions (fees, commission, slippage or fill policy).',
        );
    }
    const adjustmentKeys = new Set(runs.map((run) => JSON.stringify(run.corporateActionAdjustments)));
    if (adjustmentKeys.size > 1) {
        warnings.push(
            'Compared runs use different corporate-action adjustment opt-ins.',
        );
    }
    if (new Set(runs.map((run) => run.runId)).size !== runs.length) {
        warnings.push('The same run id appears more than once in this comparison.');
    }
    const rows: RunComparisonRow[] = METRIC_SPECS.map((spec) => {
        const values = runs.map((run) => {
            const value = spec.read(run).value;
            return value !== null && Number.isFinite(value) ? value : null;
        });
        const unavailableReasons = runs.map((run, index) => {
            const read = spec.read(run);
            if (read.value !== null && !Number.isFinite(read.value)) {
                return `Metric value is non-finite (${String(read.value)}), so it is unavailable for comparison.`;
            }
            return values[index] === null && read.reason === null
                ? 'Metric value is unavailable and no reason was recorded.'
                : read.reason;
        });
        const firstValue = values[0] ?? null;
        return {
            metric: spec.metric,
            label: spec.label,
            values,
            unavailableReasons,
            deltasVsFirst: values.map((value) =>
                value === null || firstValue === null ? null : value - firstValue,
            ),
            higherIsBetter: spec.higherIsBetter,
        };
    });
    return {
        runIds: runs.map((run) => run.runId),
        runLabels: runs.map(
            (run) => `${run.strategy.id} ${run.strategy.version} (${run.configurationId})`,
        ),
        currency: first.currency,
        rows,
        warnings,
    };
}
