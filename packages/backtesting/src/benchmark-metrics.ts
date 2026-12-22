import { analyzeReturnSeriesRiskMath, calculateTurnoverRatio } from '@pfo/calculators';

import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    IsoTimestamp
} from './contracts.js';
import type { SimulationDecisionResult } from './simulation.js';
import { assertEligibleForRun } from './dataset-eligibility.js';
import { validateBacktestDataset } from './validation.js';

/**
 * Benchmark and risk-adjusted metrics for the simulator (IPM-08.4).
 *
 * Nothing here invents a benchmark or a risk-free rate. Every input is
 * explicit in `SimulationMetricsConfiguration`:
 *
 * - The benchmark is a named, versioned `BacktestDataset` supplied as
 *   input, with its id/version/content-digest provenance recorded in
 *   every run result. A benchmark is never defaulted (there is no
 *   "market index" fallback) and no benchmark is assumed when none is
 *   supplied: requesting `benchmark-comparison` without one rejects
 *   the run.
 * - The risk-free rate is an explicit annual rate with its basis and
 *   the period it applies to. It must be supplied when Sharpe is
 *   requested; a missing rate rejects the run, never a default.
 * - The minimum acceptable return is an explicit annual target with
 *   the same shape. It must be supplied when Sortino is requested.
 * - Annualisation uses the explicitly configured trading days per
 *   year; there is no default (not even 252).
 *
 * Definitions (standard textbook, see also
 * `packages/calculators/src/RiskAdjustedMetrics.ts`):
 *
 * - Daily returns are simple returns over the per-decision portfolio
 *   valuations, r = V_t / V_{t-1} - 1. Volatility is the annualised
 *   sample standard deviation (divisor n-1) of those returns.
 * - Sharpe = (mean daily return - daily risk-free rate) / daily
 *   volatility * sqrt(tradingDaysPerYear); Sortino replaces the
 *   denominator with the downside deviation below the daily minimum
 *   acceptable return. Annual rates convert to daily rates by
 *   compounding: (1 + annual) ^ (1 / tradingDaysPerYear) - 1.
 * - Turnover = total gross traded value (buys plus sells, before
 *   costs, from filled quantities at executed prices) / average
 *   portfolio value over the run's decision valuations. Per-run, not
 *   annualised.
 * - Benchmark total return = (last visible benchmark level - first
 *   visible benchmark level) / first visible benchmark level, where
 *   the level at a decision time is the close of the latest visible
 *   benchmark bar. Alpha vs benchmark is the arithmetic difference:
 *   strategy total return minus benchmark total return. No regression
 *   alpha or beta is estimated.
 * - Tracking error = annualised sample standard deviation of the
 *   daily active returns (strategy minus benchmark); information
 *   ratio = annualised mean active return / annualised tracking
 *   error.
 *
 * Point-in-time visibility for benchmark bars mirrors the
 * decision-time projection (ADR-IPM-08 §2.5): a benchmark bar is
 * usable at a decision time T only when it has completed
 * (`endAt <= T`), its `availableAt` is present and `<= T`, and its
 * `recordedAt` is `<= recordedAtCutoff`. Among visible versions of
 * the same bar the latest `recordedAt` wins, then the latest
 * `availableAt`; an exact tie with conflicting closes withholds the
 * benchmark level and the benchmark metrics are reported unavailable.
 * A benchmark bar that is not yet available at a decision time is
 * never used for that decision — the level stays at the latest
 * visible close. Missing availability is never inferred.
 *
 * Every metric that cannot be computed is reported unavailable with
 * an explicit reason, never guessed or filled with a default. Ratios
 * are floating-point reports only, never used for cash accounting;
 * cash stays in integer paise (INR) in the simulator.
 */

export type RequestedRiskMetric = 'volatility' | 'sharpe' | 'sortino' | 'turnover' | 'benchmark-comparison';

export const REQUESTED_RISK_METRICS: readonly RequestedRiskMetric[] = [
    'volatility',
    'sharpe',
    'sortino',
    'turnover',
    'benchmark-comparison'
];

/**
 * An explicit annual rate assumption. `basis` is fixed to
 * `annual-compounded`: the daily rate is
 * (1 + annualRate) ^ (1 / tradingDaysPerYear) - 1. The stated period
 * must cover the run window; a rate for a different period is never
 * silently applied to this run. `sourceDescription` names what the
 * rate is (for example "91-day T-bill yield supplied by the caller
 * for 2026-01") — it is a caller-supplied label, not a fetched value.
 */
export interface AnnualRateAssumption {
    /** Annual rate as a decimal fraction (0.06 means 6% per year). Must be greater than -1. */
    readonly annualRate: number;
    readonly basis: 'annual-compounded';
    readonly appliesFrom: IsoTimestamp;
    readonly appliesTo: IsoTimestamp;
    readonly sourceDescription: string;
}

export interface SimulationMetricsConfiguration {
    /** Explicit trading days per year used for annualisation. Required whenever any metric is requested. No default. */
    readonly tradingDaysPerYear: number;
    /** Which metrics to compute. At least one must be listed; an unlisted metric is reported as not requested, never computed silently. */
    readonly requestedMetrics: readonly RequestedRiskMetric[];
    /** Explicit risk-free rate. Required when `sharpe` is requested; a missing rate rejects the run. */
    readonly riskFreeRate?: AnnualRateAssumption;
    /** Explicit minimum acceptable return. Required when `sortino` is requested; a missing target rejects the run. */
    readonly minimumAcceptableReturn?: AnnualRateAssumption;
    /**
     * Explicit benchmark series, supplied as a named, versioned,
     * point-in-time-visible dataset. Required when
     * `benchmark-comparison` is requested; a missing benchmark
     * rejects the run. The dataset is NOT added to the run's traded
     * universe: it is never shown to the strategy and no order can
     * reference its instrument.
     */
    readonly benchmark?: { readonly dataset: BacktestDataset };
}

export interface BenchmarkProvenance {
    readonly id: string;
    readonly version: number;
    readonly contentDigest: string;
    readonly instrumentId: string;
}

export interface MetricsConfigurationProvenance {
    readonly requestedMetrics: readonly RequestedRiskMetric[];
    readonly tradingDaysPerYear: number | null;
    readonly riskFreeRate: AnnualRateAssumption | null;
    readonly minimumAcceptableReturn: AnnualRateAssumption | null;
    readonly benchmark: BenchmarkProvenance | null;
}

export interface ComputedRiskMetrics {
    readonly volatility: number | null;
    readonly volatilityUnavailableReason: string | null;
    readonly sharpeRatio: number | null;
    readonly sharpeRatioUnavailableReason: string | null;
    readonly sortinoRatio: number | null;
    readonly sortinoRatioUnavailableReason: string | null;
    readonly turnover: number | null;
    readonly turnoverUnavailableReason: string | null;
    readonly benchmarkTotalReturn: number | null;
    readonly benchmarkTotalReturnUnavailableReason: string | null;
    readonly alphaVsBenchmark: number | null;
    readonly alphaVsBenchmarkUnavailableReason: string | null;
    readonly trackingError: number | null;
    readonly trackingErrorUnavailableReason: string | null;
    readonly informationRatio: number | null;
    readonly informationRatioUnavailableReason: string | null;
    readonly provenance: MetricsConfigurationProvenance;
}

const NOT_REQUESTED = 'Not requested in this run\'s metrics configuration.';
const NOT_CONFIGURED = 'No metrics configuration was supplied for this run; no benchmark or risk-adjusted metric was requested.';

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
}

function validateAnnualRateAssumption(
    value: unknown,
    label: string,
    configuration: BacktestRunConfiguration
): asserts value is AnnualRateAssumption {
    // Validate the assumption's fields as unknown values before
    // narrowing: a caller-supplied object may carry any runtime shape,
    // and a missing or mistyped field must reject the run, never be
    // assumed.
    if (typeof value !== 'object' || value === null) {
        throw new RangeError(label + ' must be an object with an explicit annual rate, basis and period.');
    }
    const raw = value as {
        readonly annualRate?: unknown;
        readonly basis?: unknown;
        readonly appliesFrom?: unknown;
        readonly appliesTo?: unknown;
        readonly sourceDescription?: unknown;
    };
    if (typeof raw.annualRate !== 'number' || !Number.isFinite(raw.annualRate) || raw.annualRate <= -1) {
        throw new RangeError(label + ' annual rate must be a finite number greater than -1.');
    }
    if (raw.basis !== 'annual-compounded') {
        throw new RangeError(label + ' basis must be annual-compounded: the daily rate is (1 + annual rate) ^ (1 / trading days per year) - 1.');
    }
    requireTimestamp(raw.appliesFrom, label + ' appliesFrom');
    requireTimestamp(raw.appliesTo, label + ' appliesTo');
    if (raw.appliesFrom >= raw.appliesTo) {
        throw new RangeError(label + ' period must have appliesFrom strictly before appliesTo.');
    }
    if (raw.appliesFrom > configuration.startAt || raw.appliesTo < configuration.endAt) {
        throw new RangeError(
            label + ' period must cover the run window '
            + `(${configuration.startAt} to ${configuration.endAt}); a rate for a different period is never silently applied to this run.`
        );
    }
    if (typeof raw.sourceDescription !== 'string' || raw.sourceDescription.trim() === '') {
        throw new RangeError(label + ' must name its source (sourceDescription must be a non-empty string).');
    }
}

/**
 * Fail-closed validation of an explicit metrics configuration. Throws
 * on: an empty or unknown requested-metrics list, a missing or invalid
 * trading-days-per-year, a Sharpe request without a risk-free rate, a
 * Sortino request without a minimum acceptable return, a
 * benchmark-comparison request without a benchmark dataset, a rate
 * assumption that does not cover the run window, or a benchmark
 * dataset that fails validation or is incompatible with the run
 * (non-INR currency, non-daily interval, total-return-adjusted
 * prices). Missing benchmark BARS are not a configuration error:
 * they make the benchmark metrics unavailable with a reason instead.
 */
export function validateMetricsConfiguration(
    metricsConfiguration: unknown,
    configuration: BacktestRunConfiguration
): asserts metricsConfiguration is SimulationMetricsConfiguration {
    if (typeof metricsConfiguration !== 'object' || metricsConfiguration === null) {
        throw new RangeError('Metrics configuration must be an object when supplied.');
    }
    const raw = metricsConfiguration as {
        readonly requestedMetrics?: unknown;
        readonly tradingDaysPerYear?: unknown;
        readonly riskFreeRate?: unknown;
        readonly minimumAcceptableReturn?: unknown;
        readonly benchmark?: unknown;
    };
    if (!Array.isArray(raw.requestedMetrics) || raw.requestedMetrics.length === 0) {
        throw new RangeError('Metrics configuration must request at least one metric.');
    }
    for (const metric of raw.requestedMetrics as readonly unknown[]) {
        if (typeof metric !== 'string' || !(REQUESTED_RISK_METRICS as readonly string[]).includes(metric)) {
            throw new RangeError(
                `Unknown requested metric ${JSON.stringify(metric)}; supported metrics are ${REQUESTED_RISK_METRICS.join(', ')}.`
            );
        }
    }
    const requested = new Set(raw.requestedMetrics as readonly RequestedRiskMetric[]);
    if (!Number.isSafeInteger(raw.tradingDaysPerYear)
        || (raw.tradingDaysPerYear as number) < 1 || (raw.tradingDaysPerYear as number) > 366) {
        throw new RangeError('Metrics configuration tradingDaysPerYear must be a safe integer between 1 and 366; no value is defaulted.');
    }
    if (requested.has('sharpe')) {
        if (raw.riskFreeRate === undefined) {
            throw new RangeError('Sharpe ratio requires an explicitly supplied annual risk-free rate; no rate is assumed.');
        }
        validateAnnualRateAssumption(raw.riskFreeRate, 'Risk-free rate', configuration);
    } else if (raw.riskFreeRate !== undefined) {
        validateAnnualRateAssumption(raw.riskFreeRate, 'Risk-free rate', configuration);
    }
    if (requested.has('sortino')) {
        if (raw.minimumAcceptableReturn === undefined) {
            throw new RangeError('Sortino ratio requires an explicitly supplied annual minimum acceptable return; no target is assumed.');
        }
        validateAnnualRateAssumption(raw.minimumAcceptableReturn, 'Minimum acceptable return', configuration);
    } else if (raw.minimumAcceptableReturn !== undefined) {
        validateAnnualRateAssumption(raw.minimumAcceptableReturn, 'Minimum acceptable return', configuration);
    }
    if (requested.has('benchmark-comparison')) {
        if (raw.benchmark === undefined) {
            throw new RangeError('Benchmark comparison requires an explicitly supplied benchmark dataset; no benchmark is assumed.');
        }
        validateBenchmarkDataset(benchmarkDatasetFrom(raw.benchmark), configuration);
    } else if (raw.benchmark !== undefined) {
        validateBenchmarkDataset(benchmarkDatasetFrom(raw.benchmark), configuration);
    }
}

function benchmarkDatasetFrom(value: unknown): BacktestDataset {
    if (typeof value !== 'object' || value === null) {
        throw new RangeError('Benchmark must be an object carrying an explicit benchmark dataset.');
    }
    const raw = value as { readonly dataset?: unknown };
    if (typeof raw.dataset !== 'object' || raw.dataset === null) {
        throw new RangeError('Benchmark must carry an explicit benchmark dataset.');
    }
    return raw.dataset as BacktestDataset;
}

function validateBenchmarkDataset(dataset: BacktestDataset, configuration: BacktestRunConfiguration): void {
    validateBacktestDataset(dataset);
    // The benchmark is a dataset put to backtesting/analysis use, so
    // it passes the same fail-closed eligibility gate as strategy
    // datasets: a restricted (e.g. NSE bhavcopy) or display-only
    // benchmark must not enter a run through the metrics side door.
    assertEligibleForRun(dataset.source);
    // Benchmark comparison is an analysis use of the benchmark
    // dataset on top of the run use: an explicit permitted-uses
    // list must name `analysis` exactly — a list granting only
    // `backtesting` does not silently grant the analysis the
    // benchmark return, alpha and tracking error are computed from.
    if (
        dataset.source.permittedUses !== undefined &&
        !dataset.source.permittedUses.includes('analysis')
    ) {
        throw new RangeError(
            `Benchmark dataset ${dataset.id} recorded permitted uses do not include 'analysis'; benchmark comparison is an analysis use and an explicit grant for another use never implies it.`
        );
    }
    if (dataset.instrument.currency !== configuration.currency) {
        throw new RangeError(
            `Benchmark dataset ${dataset.id} currency ${dataset.instrument.currency} does not match the run currency ${configuration.currency}; no FX conversion is performed.`
        );
    }
    if (dataset.interval !== '1d') {
        throw new RangeError(`Benchmark dataset ${dataset.id} interval must be 1d for this NSE daily-only release.`);
    }
    if (dataset.adjustmentBasis === 'total-return-adjusted') {
        throw new RangeError(
            `Benchmark dataset ${dataset.id} uses total-return-adjusted prices, which cannot be treated as executable market prices (CORP-002).`
        );
    }
}

/**
 * Resolve the benchmark level (latest visible close) at one decision
 * time under the point-in-time rules. Returns the level, or a reason
 * when no level can be established without guessing.
 */
function benchmarkLevelAt(
    bars: readonly BacktestBarObservation[],
    decisionAt: IsoTimestamp,
    recordedAtCutoff: IsoTimestamp
): { readonly level: number } | { readonly reason: string } {
    const visible = bars.filter((bar) => bar.endAt <= decisionAt
        && bar.availableAt !== undefined && bar.availableAt <= decisionAt
        && bar.recordedAt <= recordedAtCutoff);
    if (visible.length === 0) {
        return {
            reason: `No benchmark bar is visible at ${decisionAt}: every benchmark bar either ends after the decision time, has no availableAt evidence at or before it, or was recorded after the run recordedAt cutoff ${recordedAtCutoff}; a level is never inferred.`
        };
    }
    // One winner per bar identity (startAt): latest recordedAt, then
    // latest availableAt; an exact tie with conflicting closes
    // withholds the level instead of guessing.
    const byStartAt = new Map<string, typeof visible>();
    for (const bar of visible) {
        const group = byStartAt.get(bar.startAt) ?? [];
        group.push(bar);
        byStartAt.set(bar.startAt, group);
    }
    const winners: typeof visible = [];
    for (const [startAt, versions] of [...byStartAt.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const sorted = [...versions].sort((a, b) => {
            if (a.recordedAt !== b.recordedAt) {
                return a.recordedAt < b.recordedAt ? 1 : -1;
            }
            if ((a.availableAt ?? '') !== (b.availableAt ?? '')) {
                return (a.availableAt ?? '') < (b.availableAt ?? '') ? 1 : -1;
            }
            return 0;
        });
        const winner = sorted[0];
        if (!winner) {
            return { reason: `No benchmark bar version could be resolved for the session starting ${startAt}.` };
        }
        const tied = sorted.filter((bar) => bar.recordedAt === winner.recordedAt
            && (bar.availableAt ?? '') === (winner.availableAt ?? ''));
        if (new Set(tied.map((bar) => bar.close)).size > 1) {
            return {
                reason: `Benchmark bars for the session starting ${startAt} have ${String(tied.length)} conflicting versions sharing recordedAt ${winner.recordedAt} and availableAt ${winner.availableAt ?? 'unknown'}; no close can be chosen without guessing, so no benchmark level is established.`
            };
        }
        winners.push(winner);
    }
    const latest = [...winners].sort((a, b) => {
        if (a.endAt !== b.endAt) {
            return a.endAt < b.endAt ? 1 : -1;
        }
        return a.startAt < b.startAt ? 1 : -1;
    })[0];
    if (!latest) {
        return { reason: `No benchmark bar is visible at ${decisionAt}.` };
    }
    return { level: latest.close };
}

function simpleReturns(values: readonly number[]): readonly number[] {
    const returns: number[] = [];
    for (let index = 1; index < values.length; index += 1) {
        const current = values[index];
        const previous = values[index - 1];
        if (current === undefined || previous === undefined) {
            throw new RangeError('A return cannot be formed from a missing valuation.');
        }
        returns.push(current / previous - 1);
    }
    return returns;
}

export interface RiskMetricsComputationInput {
    readonly configuration: BacktestRunConfiguration;
    readonly decisionTimes: readonly IsoTimestamp[];
    readonly decisions: readonly SimulationDecisionResult[];
    /** Strategy total return from the simulator (null when it could not be computed). */
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
    readonly metricsConfiguration: SimulationMetricsConfiguration | undefined;
}

export function computeRiskMetrics(input: RiskMetricsComputationInput): ComputedRiskMetrics {
    const { configuration, decisions, metricsConfiguration } = input;
    // Fail closed at this entry point too, not only in callers that
    // remember to validate first: a direct caller must not compute
    // benchmark returns/alpha from a restricted, display-only or
    // otherwise ineligible benchmark dataset by skipping
    // `validateMetricsConfiguration`. Validation is pure, so the
    // simulator/paper paths validating beforehand is harmless.
    if (metricsConfiguration !== undefined) {
        validateMetricsConfiguration(metricsConfiguration, configuration);
    }
    const notConfigured = metricsConfiguration === undefined;
    const requested = new Set(metricsConfiguration?.requestedMetrics ?? []);
    const provenance: MetricsConfigurationProvenance = {
        requestedMetrics: [...(metricsConfiguration?.requestedMetrics ?? [])],
        tradingDaysPerYear: metricsConfiguration?.tradingDaysPerYear ?? null,
        riskFreeRate: metricsConfiguration?.riskFreeRate ?? null,
        minimumAcceptableReturn: metricsConfiguration?.minimumAcceptableReturn ?? null,
        benchmark: metricsConfiguration?.benchmark === undefined
            ? null
            : {
                id: metricsConfiguration.benchmark.dataset.id,
                version: metricsConfiguration.benchmark.dataset.version,
                contentDigest: metricsConfiguration.benchmark.dataset.contentDigest,
                instrumentId: metricsConfiguration.benchmark.dataset.instrument.instrumentId
            }
    };
    const unavailable = (reason: string): ComputedRiskMetrics => ({
        volatility: null,
        volatilityUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        sharpeRatio: null,
        sharpeRatioUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        sortinoRatio: null,
        sortinoRatioUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        turnover: null,
        turnoverUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        benchmarkTotalReturn: null,
        benchmarkTotalReturnUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        alphaVsBenchmark: null,
        alphaVsBenchmarkUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        trackingError: null,
        trackingErrorUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        informationRatio: null,
        informationRatioUnavailableReason: notConfigured ? NOT_CONFIGURED : reason,
        provenance
    });
    if (metricsConfiguration === undefined) {
        return unavailable(NOT_CONFIGURED);
    }

    // Strategy daily returns from the per-decision portfolio values.
    const values = decisions.map((decision) => decision.portfolioValueMinorUnits);
    let dailyReturns: readonly number[] | null = null;
    let returnsUnavailableReason: string | null = null;
    if (values.length < 2) {
        returnsUnavailableReason = 'At least two decision valuations are required to form a daily return series.';
    } else if (values.some((value) => value <= 0)) {
        returnsUnavailableReason = 'A non-positive portfolio valuation cannot be used as a return denominator.';
    } else {
        dailyReturns = simpleReturns(values);
    }

    // Benchmark levels, resolved per decision under point-in-time rules.
    let benchmarkUnavailableReason: string | null = null;
    let benchmarkDailyReturns: readonly number[] | null = null;
    let benchmarkTotalReturn: number | null = null;
    if (requested.has('benchmark-comparison')) {
        const dataset = metricsConfiguration.benchmark?.dataset;
        if (dataset === undefined) {
            benchmarkUnavailableReason = 'Benchmark comparison was requested but no benchmark dataset was supplied.';
        } else {
            const levels: number[] = [];
            for (const decisionAt of input.decisionTimes) {
                const resolved = benchmarkLevelAt(dataset.bars, decisionAt, configuration.recordedAtCutoff);
                if ('reason' in resolved) {
                    benchmarkUnavailableReason = resolved.reason;
                    break;
                }
                levels.push(resolved.level);
            }
            if (benchmarkUnavailableReason === null) {
                const firstLevel = levels[0];
                const lastLevel = levels[levels.length - 1];
                if (firstLevel === undefined || lastLevel === undefined) {
                    benchmarkUnavailableReason = 'No benchmark level could be established: no decision time was supplied.';
                } else {
                    benchmarkTotalReturn = (lastLevel - firstLevel) / firstLevel;
                    benchmarkDailyReturns = simpleReturns(levels);
                }
            }
        }
    }

    const wantsRisk = requested.has('volatility') || requested.has('sharpe') || requested.has('sortino');
    const risk = wantsRisk || (requested.has('benchmark-comparison') && benchmarkDailyReturns !== null)
        ? analyzeReturnSeriesRiskMath({
            dailyReturns: dailyReturns ?? [],
            tradingDaysPerYear: metricsConfiguration.tradingDaysPerYear,
            ...(metricsConfiguration.riskFreeRate === undefined
                ? {}
                : { riskFreeRateAnnual: metricsConfiguration.riskFreeRate.annualRate }),
            ...(metricsConfiguration.minimumAcceptableReturn === undefined
                ? {}
                : { minimumAcceptableReturnAnnual: metricsConfiguration.minimumAcceptableReturn.annualRate }),
            ...(benchmarkDailyReturns === null ? {} : { benchmarkDailyReturns })
        })
        : null;

    // Turnover: gross traded value over filled orders / average decision valuation.
    let turnover: number | null = null;
    let turnoverUnavailableReason: string | null = null;
    if (requested.has('turnover')) {
        const grossTradedMinorUnits = decisions
            .flatMap((decision) => decision.orders)
            .filter((order) => order.filledQuantity > 0)
            .reduce((total, order) => total + order.grossMinorUnits, 0);
        const averageValue = values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
        if (values.length === 0 || averageValue <= 0) {
            turnoverUnavailableReason = 'Turnover requires a positive average portfolio value over the run.';
        } else {
            turnover = calculateTurnoverRatio({ grossTradedMinorUnits, averagePortfolioValueMinorUnits: averageValue });
        }
    }

    let alphaVsBenchmark: number | null = null;
    let alphaVsBenchmarkUnavailableReason: string | null = null;
    if (requested.has('benchmark-comparison')) {
        if (benchmarkTotalReturn === null) {
            alphaVsBenchmarkUnavailableReason = benchmarkUnavailableReason;
        } else if (input.totalReturn === null) {
            alphaVsBenchmarkUnavailableReason = `Strategy total return is unavailable: ${input.totalReturnUnavailableReason ?? 'no reason recorded.'}`;
        } else {
            alphaVsBenchmark = input.totalReturn - benchmarkTotalReturn;
        }
    }

    const pick = <T>(wanted: boolean, value: T | null, reason: string | null): { value: T | null; reason: string | null } => {
        if (!wanted) {
            return { value: null, reason: NOT_REQUESTED };
        }
        return { value, reason };
    };
    const volatility = pick(requested.has('volatility'), dailyReturns === null ? null : risk?.volatility ?? null,
        dailyReturns === null ? returnsUnavailableReason : risk?.volatilityUnavailableReason ?? null);
    const sharpe = pick(requested.has('sharpe'), dailyReturns === null ? null : risk?.sharpeRatio ?? null,
        dailyReturns === null ? returnsUnavailableReason : risk?.sharpeRatioUnavailableReason ?? null);
    const sortino = pick(requested.has('sortino'), dailyReturns === null ? null : risk?.sortinoRatio ?? null,
        dailyReturns === null ? returnsUnavailableReason : risk?.sortinoRatioUnavailableReason ?? null);
    const trackingError = pick(requested.has('benchmark-comparison'),
        dailyReturns === null || benchmarkDailyReturns === null ? null : risk?.trackingError ?? null,
        benchmarkUnavailableReason ?? (dailyReturns === null ? returnsUnavailableReason : risk?.trackingErrorUnavailableReason ?? null));
    const informationRatio = pick(requested.has('benchmark-comparison'),
        dailyReturns === null || benchmarkDailyReturns === null ? null : risk?.informationRatio ?? null,
        benchmarkUnavailableReason ?? (dailyReturns === null ? returnsUnavailableReason : risk?.informationRatioUnavailableReason ?? null));
    const benchmarkReturn = pick(requested.has('benchmark-comparison'), benchmarkTotalReturn, benchmarkUnavailableReason);
    const turnoverPicked = pick(requested.has('turnover'), turnover, turnoverUnavailableReason);

    return {
        volatility: volatility.value,
        volatilityUnavailableReason: volatility.reason,
        sharpeRatio: sharpe.value,
        sharpeRatioUnavailableReason: sharpe.reason,
        sortinoRatio: sortino.value,
        sortinoRatioUnavailableReason: sortino.reason,
        turnover: turnoverPicked.value,
        turnoverUnavailableReason: turnoverPicked.reason,
        benchmarkTotalReturn: benchmarkReturn.value,
        benchmarkTotalReturnUnavailableReason: benchmarkReturn.reason,
        alphaVsBenchmark,
        alphaVsBenchmarkUnavailableReason: requested.has('benchmark-comparison') ? alphaVsBenchmarkUnavailableReason : NOT_REQUESTED,
        trackingError: trackingError.value,
        trackingErrorUnavailableReason: trackingError.reason,
        informationRatio: informationRatio.value,
        informationRatioUnavailableReason: informationRatio.reason,
        provenance
    };
}
