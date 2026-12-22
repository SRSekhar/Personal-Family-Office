import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership
} from '../src/contracts.js';
import type { SimulationMetricsConfiguration } from '../src/benchmark-metrics.js';
import { computeRiskMetrics } from '../src/benchmark-metrics.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// All prices are synthetic INR values; every expected metric below is
// hand-computed in the test comments from the definitions in
// packages/backtesting/src/benchmark-metrics.ts and
// packages/calculators/src/RiskAdjustedMetrics.ts.
//
// The strategy run reused across tests is the simulation.test.ts test-1
// shape: buy 10 at the D1 decision (fills D2 open 100), sell 10 at the
// D3 decision (fills D4 open 90). Per-decision portfolio values are
// 10000, 10100, 9900, 9900, so the daily simple returns are
// 0.01, -0.0198019801980198, 0. The benchmark fixture closes are
// 100, 110, 90, 120, so the benchmark daily returns are
// 0.10, -0.18181818181818182, 0.3333333333333333.
const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 100,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: '2026-01-01T10:05:00.000Z',
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides
    };
}

function membership(overrides: Partial<BacktestUniverseMembership> & { id: string }): BacktestUniverseMembership {
    return {
        instrumentId: 'instrument-1',
        status: 'included',
        effectiveFrom: '2025-01-01T00:00:00.000Z',
        availableAt: '2025-01-01T00:00:00.000Z',
        recordedAt: '2026-01-01T00:00:00.000Z',
        sourceEvidenceId: 'synthetic-evidence-1',
        ...overrides
    };
}

const source = {
    kind: 'user-supplied' as const,
    name: 'Synthetic fixture',
    licenseName: 'Synthetic fixture terms',
    licenseStatus: 'reviewed' as const,
    attributionText: 'Synthetic test data; not live market data.',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    contentDigest: digest,
    licenseReviewedAt: '2026-01-01T00:00:00.000Z',
    pointInTimeStatus: 'per-observation' as const
};

function dataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        contentDigest: digest,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        bars: [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ],
        ...overrides
    };
}

function benchmarkBar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
    return bar({ instrumentId: 'benchmark-1', ...overrides });
}

/** Synthetic benchmark series: closes 100, 110, 90, 120. Labelled synthetic; not a real index. */
function benchmarkDataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return dataset({
        id: 'benchmark-1',
        instrument: { instrumentId: 'benchmark-1', name: 'Synthetic Benchmark', currency: Currency.INR, symbol: 'BENCH', exchange: 'NSE' },
        bars: [
            benchmarkBar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, open: 100, high: 110, low: 95, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            benchmarkBar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            benchmarkBar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            benchmarkBar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ],
        ...overrides
    });
}

function universe(overrides: Partial<BacktestUniverse> = {}): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })],
        ...overrides
    };
}

function calendar(overrides: Partial<BacktestTradingCalendar> = {}): BacktestTradingCalendar {
    return {
        id: 'calendar-1',
        version: 1,
        exchange: 'NSE',
        interval: '1d',
        marketTimeZone: 'Asia/Kolkata',
        sourceName: 'Synthetic calendar',
        sourceEvidenceId: 'synthetic-calendar-evidence',
        recordedAt: '2026-01-01T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        ...overrides
    };
}

function configuration(overrides: Partial<BacktestRunConfiguration> = {}): BacktestRunConfiguration {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        recordedAtCutoff: CUTOFF,
        currency: Currency.INR,
        initialCapital: { amount: 10000, currency: Currency.INR },
        datasetIds: ['dataset-1'],
        universeId: 'universe-1',
        universeVersion: 1,
        universeSelection: 'point-in-time',
        survivorshipBiasAcknowledged: false,
        calendarId: 'calendar-1',
        calendarVersion: 1,
        strategy: {
            id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest, supportedIntervals: ['1d']
        },
        execution: {
            signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0,
            maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire'
        },
        costModel: { id: 'costs-1', version: '1', currency: Currency.INR, implementationDigest: digest, parametersDigest: digest },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
        ...overrides
    };
}

const strategyDescriptor = {
    id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest
};

function scriptedStrategy(script: Readonly<Record<string, readonly SimulationOrderIntent[]>>): SimulationStrategy {
    return {
        ...strategyDescriptor,
        evaluate: (view) => script[view.decisionAt] ?? []
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const
};

const riskFreeRate = {
    annualRate: 0.06,
    basis: 'annual-compounded' as const,
    appliesFrom: '2026-01-01T00:00:00.000Z',
    appliesTo: '2026-01-05T00:00:00.000Z',
    sourceDescription: 'Synthetic 6% annual risk-free rate supplied by the test caller.'
};

const minimumAcceptableReturn = {
    annualRate: 0,
    basis: 'annual-compounded' as const,
    appliesFrom: '2026-01-01T00:00:00.000Z',
    appliesTo: '2026-01-05T00:00:00.000Z',
    sourceDescription: 'Synthetic 0% annual minimum acceptable return supplied by the test caller.'
};

function metricsConfiguration(overrides: Partial<SimulationMetricsConfiguration> = {}): SimulationMetricsConfiguration {
    return {
        tradingDaysPerYear: 252,
        requestedMetrics: ['volatility', 'sharpe', 'sortino', 'turnover', 'benchmark-comparison'],
        riskFreeRate,
        minimumAcceptableReturn,
        benchmark: { dataset: benchmarkDataset() },
        ...overrides
    };
}

const buySellStrategy = scriptedStrategy({
    [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
    [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
});

function run(overrides: {
    config?: BacktestRunConfiguration;
    datasets?: readonly BacktestDataset[];
    decisionTimes?: readonly string[];
    strategy?: SimulationStrategy;
    metrics?: SimulationMetricsConfiguration;
} = {}): SimulationRunResult {
    return runSimulation({
        configuration: overrides.config ?? configuration(),
        context: {
            datasets: overrides.datasets ?? [dataset()],
            universe: universe(),
            calendar: calendar()
        },
        decisionTimes: overrides.decisionTimes ?? [DEC1, DEC2, DEC3, DEC4],
        strategy: overrides.strategy ?? buySellStrategy,
        executionAssumptions: zeroAssumptions,
        metricsConfiguration: overrides.metrics
    });
}

describe('benchmark and risk-adjusted metrics (IPM-08.4)', () => {
    it('(1) computes volatility, Sharpe, Sortino and turnover from the per-decision valuations', () => {
        // Daily returns [0.01, -0.0198019801980198, 0]: mean -0.0032673267326732663,
        // sample sd 0.015167269824009925. Volatility = sd * sqrt(252) = 0.24077294413286798.
        // Daily risk-free rate (1.06)^(1/252) - 1 = 0.00023125256064071564.
        // Sharpe = (-0.0032673267326732663 - 0.00023125256064071564) / 0.015167269824009925 * sqrt(252) = -3.661715335542846.
        // Downside deviation below MAR 0 = sqrt((0.0198019801980198^2) / 3) = 0.011432678597814369.
        // Sortino = -0.0032673267326732663 / 0.011432678597814369 * sqrt(252) = -4.536749938006282.
        // Turnover: gross traded = buy 10*100 + sell 10*90 = 1900; average
        // decision value = (10000 + 10100 + 9900 + 9900) / 4 = 9975; 1900 / 9975 = 0.19047619047619047.
        const result = run({ metrics: metricsConfiguration() });
        expect(result.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(result.metrics.volatility).toBeCloseTo(0.24077294413286798, 10);
        expect(result.metrics.volatilityUnavailableReason).toBeNull();
        expect(result.metrics.sharpeRatio).toBeCloseTo(-3.661715335542846, 10);
        expect(result.metrics.sharpeRatioUnavailableReason).toBeNull();
        expect(result.metrics.sortinoRatio).toBeCloseTo(-4.536749938006282, 10);
        expect(result.metrics.sortinoRatioUnavailableReason).toBeNull();
        expect(result.metrics.turnover).toBeCloseTo(0.19047619047619047, 12);
        expect(result.metrics.turnoverUnavailableReason).toBeNull();
        expect(result.metrics.metricsConfiguration.requestedMetrics).toEqual(
            ['volatility', 'sharpe', 'sortino', 'turnover', 'benchmark-comparison']
        );
        expect(result.metrics.metricsConfiguration.tradingDaysPerYear).toBe(252);
        expect(result.metrics.metricsConfiguration.riskFreeRate?.annualRate).toBe(0.06);
        expect(result.metrics.metricsConfiguration.minimumAcceptableReturn?.annualRate).toBe(0);
        expect(result.metrics.metricsConfiguration.benchmark).toEqual({
            id: 'benchmark-1', version: 1, contentDigest: digest, instrumentId: 'benchmark-1'
        });
        expect(result.limitations.join(' ')).toMatch(/risk-adjusted metrics/i);
        expect(result.limitations.join(' ')).toMatch(/never shown to the strategy/i);
    });

    it('(2) compares against the explicit benchmark: total return, alpha, tracking error and information ratio', () => {
        // Benchmark levels 100, 110, 90, 120: total return (120 - 100) / 100 = 0.20.
        // Strategy total return -0.01, so alpha = -0.01 - 0.20 = -0.21.
        // Active returns [-0.09, 0.16201620161620162, -0.3333333333333333]:
        // mean -0.0871057105710571, sample sd 0.2477440780631378,
        // tracking error = sd * sqrt(252) = 3.9319163811416433,
        // information ratio = mean / sd * sqrt(252) = -5.582682065464718.
        const result = run({ metrics: metricsConfiguration() });
        expect(result.metrics.benchmarkTotalReturn).toBeCloseTo(0.2, 10);
        expect(result.metrics.benchmarkTotalReturnUnavailableReason).toBeNull();
        expect(result.metrics.alphaVsBenchmark).toBeCloseTo(-0.21, 10);
        expect(result.metrics.alphaVsBenchmarkUnavailableReason).toBeNull();
        expect(result.metrics.trackingError).toBeCloseTo(3.9319163811416433, 10);
        expect(result.metrics.trackingErrorUnavailableReason).toBeNull();
        expect(result.metrics.informationRatio).toBeCloseTo(-5.582682065464718, 10);
        expect(result.metrics.informationRatioUnavailableReason).toBeNull();
    });

    it('(3) reports every benchmark/risk-adjusted metric unavailable when no metrics configuration is supplied', () => {
        const result = run();
        expect(result.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(result.metrics.maxDrawdown).not.toBeNull();
        expect(result.metrics.volatility).toBeNull();
        expect(result.metrics.volatilityUnavailableReason).toMatch(/no metrics configuration was supplied/i);
        expect(result.metrics.sharpeRatio).toBeNull();
        expect(result.metrics.sortinoRatio).toBeNull();
        expect(result.metrics.turnover).toBeNull();
        expect(result.metrics.benchmarkTotalReturn).toBeNull();
        expect(result.metrics.alphaVsBenchmark).toBeNull();
        expect(result.metrics.trackingError).toBeNull();
        expect(result.metrics.informationRatio).toBeNull();
        expect(result.metrics.metricsConfiguration.requestedMetrics).toEqual([]);
        expect(result.metrics.metricsConfiguration.benchmark).toBeNull();
        expect(result.limitations.join(' ')).toMatch(/were not requested for this run/i);
    });

    it('(4) reports unrequested metrics as not requested, never computed silently', () => {
        const result = run({ metrics: metricsConfiguration({ requestedMetrics: ['volatility'] }) });
        expect(result.metrics.volatility).toBeCloseTo(0.24077294413286798, 10);
        expect(result.metrics.sharpeRatio).toBeNull();
        expect(result.metrics.sharpeRatioUnavailableReason).toMatch(/not requested/i);
        expect(result.metrics.sortinoRatio).toBeNull();
        expect(result.metrics.sortinoRatioUnavailableReason).toMatch(/not requested/i);
        expect(result.metrics.turnover).toBeNull();
        expect(result.metrics.benchmarkTotalReturn).toBeNull();
        expect(result.metrics.alphaVsBenchmark).toBeNull();
        expect(result.metrics.trackingError).toBeNull();
    });

    it('(5) rejects a missing benchmark, a missing risk-free rate and a missing minimum acceptable return', () => {
        const noBenchmark = metricsConfiguration({ benchmark: undefined });
        expect(() => run({ metrics: noBenchmark })).toThrow(/benchmark comparison requires an explicitly supplied benchmark dataset/i);
        const noRiskFree = metricsConfiguration({ riskFreeRate: undefined, requestedMetrics: ['sharpe'] });
        expect(() => run({ metrics: noRiskFree })).toThrow(/sharpe ratio requires an explicitly supplied annual risk-free rate/i);
        const noMar = metricsConfiguration({ minimumAcceptableReturn: undefined, requestedMetrics: ['sortino'] });
        expect(() => run({ metrics: noMar })).toThrow(/sortino ratio requires an explicitly supplied annual minimum acceptable return/i);
        expect(() => run({ metrics: metricsConfiguration({ tradingDaysPerYear: 0 }) })).toThrow(/tradingDaysPerYear/i);
        expect(() => run({ metrics: metricsConfiguration({ tradingDaysPerYear: 252.5 }) })).toThrow(/tradingDaysPerYear/i);
        expect(() => run({ metrics: metricsConfiguration({ requestedMetrics: [] }) })).toThrow(/at least one metric/i);
        expect(() => run({
            metrics: metricsConfiguration({ requestedMetrics: ['volatility', 'beta' as never] })
        })).toThrow(/unknown requested metric/i);
        const shortPeriod = metricsConfiguration({
            riskFreeRate: { ...riskFreeRate, appliesTo: '2026-01-02T00:00:00.000Z' },
            requestedMetrics: ['sharpe']
        });
        expect(() => run({ metrics: shortPeriod })).toThrow(/must cover the run window/i);
    });

    it('(6) reports risk metrics unavailable when history is insufficient, while turnover stays computable', () => {
        // One decision only: no daily return can be formed. The buy still
        // fills after the last decision (gross 10*100 = 1000) against the
        // single decision valuation 10000, so turnover is 1000 / 10000 = 0.1.
        // Benchmark total return over one level is 0 and alpha is 0 - 0 = 0.
        const result = run({
            decisionTimes: [DEC1],
            metrics: metricsConfiguration()
        });
        expect(result.metrics.volatility).toBeNull();
        expect(result.metrics.volatilityUnavailableReason).toMatch(/at least two decision valuations/i);
        expect(result.metrics.sharpeRatio).toBeNull();
        expect(result.metrics.sharpeRatioUnavailableReason).toMatch(/at least two decision valuations/i);
        expect(result.metrics.sortinoRatio).toBeNull();
        expect(result.metrics.sortinoRatioUnavailableReason).toMatch(/at least two decision valuations/i);
        expect(result.metrics.trackingError).toBeNull();
        expect(result.metrics.trackingErrorUnavailableReason).toMatch(/at least two decision valuations/i);
        expect(result.metrics.informationRatio).toBeNull();
        expect(result.metrics.turnover).toBeCloseTo(0.1, 10);
        expect(result.metrics.benchmarkTotalReturn).toBeCloseTo(0, 10);
        expect(result.metrics.alphaVsBenchmark).toBeCloseTo(0, 10);
    });

    it('(7) produces identical metrics on deterministic reruns', () => {
        const config = metricsConfiguration();
        const first = run({ metrics: config });
        const second = run({ metrics: config });
        expect(second).toEqual(first);
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    });

    it('(8) never uses a benchmark bar that is not yet available at a decision time', () => {
        // The D4 benchmark bar (close 120) is available only on 2026-01-05,
        // after the last decision: at DEC4 the latest visible close is
        // still the D3 close 90, so the benchmark total return is
        // (90 - 100) / 100 = -0.10, not the 0.20 a leaked D4 close would give.
        const lateBenchmark = benchmarkDataset({
            recordedAt: '2026-01-06T00:00:00.000Z',
            bars: [
                benchmarkBar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, open: 100, high: 110, low: 95, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: '2026-01-05T10:05:00.000Z', recordedAt: '2026-01-05T11:00:00.000Z' })
            ]
        });
        const result = run({ metrics: metricsConfiguration({ benchmark: { dataset: lateBenchmark } }) });
        expect(result.metrics.benchmarkTotalReturn).toBeCloseTo(-0.1, 10);
        expect(result.metrics.alphaVsBenchmark).toBeCloseTo(-0.01 - -0.1, 10);
    });

    it('(9) reports benchmark metrics unavailable when no benchmark bar carries availability evidence', () => {
        // Every benchmark bar lacks availableAt (source is snapshot-only,
        // so dataset validation admits the bars): no level can be
        // established at any decision time, so the benchmark metrics are
        // unavailable instead of guessed.
        const noAvailability = benchmarkDataset({
            source: { ...source, pointInTimeStatus: 'snapshot-only' as const },
            bars: [
                benchmarkBar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, open: 100, high: 110, low: 95, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ].map((item) => {
                const copy = { ...item };
                delete (copy as unknown as Record<string, unknown>).availableAt;
                return copy;
            })
        });
        const result = run({ metrics: metricsConfiguration({ benchmark: { dataset: noAvailability } }) });
        expect(result.metrics.benchmarkTotalReturn).toBeNull();
        expect(result.metrics.benchmarkTotalReturnUnavailableReason).toMatch(/no benchmark bar is visible/i);
        expect(result.metrics.alphaVsBenchmark).toBeNull();
        expect(result.metrics.trackingError).toBeNull();
        expect(result.metrics.informationRatio).toBeNull();
        // The strategy metrics are unaffected by the benchmark gap.
        expect(result.metrics.volatility).toBeCloseTo(0.24077294413286798, 10);
        expect(result.metrics.turnover).toBeCloseTo(0.19047619047619047, 12);
    });

    it('(10) reports volatility as zero and Sharpe/Sortino as unavailable for a flat, untraded run', () => {
        const result = run({
            strategy: scriptedStrategy({}),
            metrics: metricsConfiguration()
        });
        expect(result.metrics.volatility).toBe(0);
        expect(result.metrics.sharpeRatio).toBeNull();
        expect(result.metrics.sharpeRatioUnavailableReason).toMatch(/zero variance/i);
        expect(result.metrics.sortinoRatio).toBeNull();
        expect(result.metrics.sortinoRatioUnavailableReason).toMatch(/no downside deviation/i);
        expect(result.metrics.turnover).toBe(0);
        expect(result.metrics.benchmarkTotalReturn).toBeCloseTo(0.2, 10);
        expect(result.metrics.alphaVsBenchmark).toBeCloseTo(-0.2, 10);
    });

    it('(11) rejects an incompatible benchmark dataset instead of converting or relabelling it', () => {
        const usdBenchmark = benchmarkDataset({
            instrument: { instrumentId: 'benchmark-1', name: 'Synthetic Benchmark', currency: Currency.USD, symbol: 'BENCH', exchange: 'NSE' },
            bars: benchmarkDataset().bars.map((item) => ({ ...item, currency: Currency.USD }))
        });
        expect(() => run({ metrics: metricsConfiguration({ benchmark: { dataset: usdBenchmark } }) })).toThrow(/does not match the run currency/i);
        const totalReturnBenchmark = benchmarkDataset({
            adjustmentBasis: 'total-return-adjusted',
            bars: benchmarkDataset().bars.map((item) => ({ ...item, adjustmentBasis: 'total-return-adjusted' as const }))
        });
        expect(() => run({ metrics: metricsConfiguration({ benchmark: { dataset: totalReturnBenchmark } }) })).toThrow(/total-return-adjusted/i);
        const intradayBenchmark = benchmarkDataset({
            interval: '1h',
            bars: benchmarkDataset().bars.map((item) => ({ ...item, interval: '1h' as const }))
        });
        expect(() => run({ metrics: metricsConfiguration({ benchmark: { dataset: intradayBenchmark } }) })).toThrow(/interval must be 1d/i);
    });

    it('(12) does not use a corrected benchmark close before it is knowable', () => {
        // The supplied benchmark version corrects the D2 close from 110
        // to 115, knowable only from D3. At DEC2 the corrected bar is
        // not yet available, so the level stays at the D1 close 100;
        // at DEC3 the latest visible bar is the D3 close 90. Levels are
        // therefore 100, 100, 90, 120 and the total return is still
        // (120 - 100) / 100 = 0.20 — but the daily benchmark returns are
        // [0, -0.10, 0.3333333333333333], not the uncorrected
        // [0.10, -0.18181818181818182, 0.3333333333333333], so the
        // tracking error differs from test 2. Active returns are
        // [0.01, 0.0801980198019802, -0.3333333333333333]: mean
        // -0.08104510451045104, sample sd 0.22128929774837744, tracking
        // error = sd * sqrt(252) = 3.5128586978539933, information
        // ratio = mean / sd * sqrt(252) = -5.8138878028627525.
        const corrected = benchmarkDataset({
            id: 'benchmark-1-v2', version: 2, contentDigest: otherDigest,
            bars: [
                benchmarkBar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, open: 100, high: 110, low: 95, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 116, low: 100, close: 115, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                benchmarkBar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({ metrics: metricsConfiguration({ benchmark: { dataset: corrected } }) });
        expect(result.metrics.benchmarkTotalReturn).toBeCloseTo(0.2, 10);
        expect(result.metrics.trackingError).toBeCloseTo(3.5128586978539933, 10);
        expect(result.metrics.informationRatio).toBeCloseTo(-5.8138878028627525, 10);
        expect(result.metrics.metricsConfiguration.benchmark?.version).toBe(2);
        expect(result.metrics.metricsConfiguration.benchmark?.contentDigest).toBe(otherDigest);
    });
});

describe('benchmark eligibility gate (QA calc audit)', () => {
    it('refuses a restricted benchmark dataset instead of computing alpha from it', () => {
        const restricted = benchmarkDataset({
            source: { ...source, licenseStatus: 'restricted' as const },
        });
        expect(() => run({ metrics: metricsConfiguration({ benchmark: { dataset: restricted } }) }))
            .toThrow(/not eligible for backtest execution/);
    });
    it('refuses a display-only benchmark dataset', () => {
        const displayOnly = benchmarkDataset({
            source: { ...source, eligibility: 'licensed_for_display' as const },
        });
        expect(() => run({ metrics: metricsConfiguration({ benchmark: { dataset: displayOnly } }) }))
            .toThrow(/not eligible for backtest execution/);
    });
});

describe('computeRiskMetrics entry-point gate (Wave B eligibility audit)', () => {
    function direct(metrics: SimulationMetricsConfiguration): ReturnType<typeof computeRiskMetrics> {
        const result = run({ metrics: metricsConfiguration() });
        return computeRiskMetrics({
            configuration: configuration(),
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            decisions: result.decisions,
            totalReturn: -0.01,
            totalReturnUnavailableReason: null,
            metricsConfiguration: metrics,
        });
    }
    it('computes from an eligible benchmark when called directly', () => {
        expect(direct(metricsConfiguration()).benchmarkTotalReturn).toBeCloseTo(0.2, 10);
    });
    it('refuses ineligible benchmarks even when the caller skips validation', () => {
        const cases = [
            { ...source, licenseStatus: 'restricted' as const, eligibility: 'restricted' as const },
            { ...source, eligibility: 'licensed_for_display' as const },
            { ...source, eligibility: 'licensed_for_analysis' as const },
            { ...source, eligibility: 'permission_required' as const },
            { ...source, eligibility: 'unknown' as const },
            { ...source, licenseStatus: 'unreviewed' as const, eligibility: 'licensed_for_backtesting' as const },
            { ...source, licenseStatus: 'restricted' as const, eligibility: 'licensed_for_backtesting' as const },
        ];
        for (const benchSource of cases) {
            const bench = benchmarkDataset({ source: benchSource });
            expect(() => direct(metricsConfiguration({ benchmark: { dataset: bench } }))).toThrow(
                /not eligible/,
            );
        }
    });
    it('requires an explicit analysis grant for benchmark comparison', () => {
        const backtestingOnly = benchmarkDataset({
            source: { ...source, permittedUses: ['backtesting'] as const },
        });
        expect(() =>
            direct(metricsConfiguration({ benchmark: { dataset: backtestingOnly } })),
        ).toThrow(/permission_required/);
        expect(() =>
            run({ metrics: metricsConfiguration({ benchmark: { dataset: backtestingOnly } }) }),
        ).toThrow(/permission_required/);
    });
});
