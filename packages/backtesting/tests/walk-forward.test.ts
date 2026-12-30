import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
    CorporateActionEvidence
} from '../src/contracts.js';
import type { CorporateActionAdjustmentPolicies } from '../src/corporate-action-adjustments.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { WalkForwardEvaluationInput, WalkForwardEvaluationResult, WalkForwardWindow } from '../src/walk-forward.js';
import { runWalkForwardEvaluation } from '../src/walk-forward.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Twelve synthetic NSE daily sessions in three four-day blocks, each
// block one walk-forward window with four decisions (10:05) and fills
// at the next session open (00:00 the next day), as in simulation.test.ts.
//
// Block 1 (2026-01-01..04, in-sample): closes 100, 110, 90, 120;
//   opens 100, 100, 110, 90.
// Block 2 (2026-01-05..08, out-of-sample): closes 100, 120, 130, 140;
//   opens 100, 100, 120, 130.
// Block 3 (2026-01-09..12, out-of-sample): closes 100, 110, 100, 80;
//   opens 100, 100, 110, 80.
//
// Parameter set A buys 10 at the first decision of each window and
// sells 10 at the third: block 1 fills 100 -> 90 (final 9900, -1%),
// block 2 fills 100 -> 130 (final 10300, +3%), block 3 fills 100 -> 80
// (final 9800, -2%). Out-of-sample total returns [+3%, -2%]: mean +0.5%,
// population SD 2.5%, min -2%, max +3%, range 5%.
// Parameter set B buys 10 at the first decision and sells 10 at the
// second: block 1 fills 100 -> 110 (+1%), block 2 fills 100 -> 120
// (+2%), block 3 fills 100 -> 110 (+1%). Out-of-sample mean total
// return +1.5%, SD 0.5%. Cross-set dispersion of the out-of-sample
// mean total returns [+0.5%, +1.5%]: mean +1%, SD 0.5%.
const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);
const implDigest = 'c'.repeat(64);

const DAYS = [
    '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04',
    '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08',
    '2026-01-09', '2026-01-10', '2026-01-11', '2026-01-12'
] as const;
const DAY_END = DAYS.map((day) => `${day}T10:00:00.000Z`);
const DECISION = DAYS.map((day) => `${day}T10:05:00.000Z`);
// [open, close] per day, in DAYS order.
const PRICES: ReadonlyArray<readonly [number, number]> = [
    [100, 100], [100, 110], [110, 90], [90, 120],
    [100, 100], [100, 120], [120, 130], [130, 140],
    [100, 100], [100, 110], [110, 100], [80, 80]
];
const CUTOFF = '2026-01-20T00:00:00.000Z';

function bar(dayIndex: number): BacktestBarObservation {
    const prices = PRICES[dayIndex];
    if (prices === undefined) {
        throw new Error('Fixture day index out of range.');
    }
    const [open, close] = prices;
    const day = DAYS[dayIndex];
    const dayEnd = DAY_END[dayIndex];
    const decision = DECISION[dayIndex];
    if (day === undefined || dayEnd === undefined || decision === undefined) {
        throw new Error('Fixture day index out of range.');
    }
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        startAt: `${day}T00:00:00.000Z`,
        endAt: dayEnd,
        open,
        high: Math.max(open, close) + 10,
        low: Math.min(open, close) - 5,
        close,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: decision,
        recordedAt: `${day}T11:00:00.000Z`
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

function dataset(): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        contentDigest: digest,
        recordedAt: '2026-01-13T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-12T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [...DAY_END]
        },
        bars: DAYS.map((_, index) => bar(index))
    };
}

function universe(): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })]
    };
}

function calendar(): BacktestTradingCalendar {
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
            endAt: '2026-01-12T23:59:59.000Z',
            expectedBarEndAt: [...DAY_END]
        }
    };
}

function configuration(overrides: Partial<BacktestRunConfiguration> = {}): BacktestRunConfiguration {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-12T23:59:59.000Z',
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
            id: 'strategy-1', version: '1.0.0', implementationDigest: implDigest, parametersDigest: digest, supportedIntervals: ['1d']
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

const windows: readonly WalkForwardWindow[] = [
    {
        id: 'window-is', kind: 'in-sample',
        startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z',
        decisionTimes: DECISION.slice(0, 4)
    },
    {
        id: 'window-oos-1', kind: 'out-of-sample',
        startAt: '2026-01-05T00:00:00.000Z', endAt: '2026-01-08T23:59:59.000Z',
        decisionTimes: DECISION.slice(4, 8)
    },
    {
        id: 'window-oos-2', kind: 'out-of-sample',
        startAt: '2026-01-09T00:00:00.000Z', endAt: '2026-01-12T23:59:59.000Z',
        decisionTimes: DECISION.slice(8, 12)
    }
];

function scriptedStrategy(
    script: Readonly<Record<string, readonly SimulationOrderIntent[]>>,
    parametersDigestValue: string
): SimulationStrategy {
    return {
        id: 'strategy-1',
        version: '1.0.0',
        implementationDigest: implDigest,
        parametersDigest: parametersDigestValue,
        evaluate: (view) => script[view.decisionAt] ?? []
    };
}

const buySellThird = (first: string, third: string): Readonly<Record<string, readonly SimulationOrderIntent[]>> => ({
    [first]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
    [third]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
});

const buySellSecond = (first: string, second: string): Readonly<Record<string, readonly SimulationOrderIntent[]>> => ({
    [first]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
    [second]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
});

function strategyA(): SimulationStrategy {
    const script: Record<string, readonly SimulationOrderIntent[]> = {};
    for (const offset of [0, 4, 8] as const) {
        const first = DECISION[offset];
        const third = DECISION[offset + 2];
        if (first !== undefined && third !== undefined) {
            Object.assign(script, buySellThird(first, third));
        }
    }
    return scriptedStrategy(script, digest);
}

function strategyB(): SimulationStrategy {
    const script: Record<string, readonly SimulationOrderIntent[]> = {};
    for (const offset of [0, 4, 8] as const) {
        const first = DECISION[offset];
        const second = DECISION[offset + 1];
        if (first !== undefined && second !== undefined) {
            Object.assign(script, buySellSecond(first, second));
        }
    }
    return scriptedStrategy(script, otherDigest);
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const
};

function evaluate(overrides: Partial<WalkForwardEvaluationInput> = {}): WalkForwardEvaluationResult {
    return runWalkForwardEvaluation({
        evaluationId: 'eval-1',
        baseConfiguration: configuration(),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        windows,
        parameterSets: [{ id: 'params-a', strategy: strategyA() }],
        executionAssumptions: zeroAssumptions,
        ...overrides
    });
}

function standaloneRun(windowIndex: number, strategy: SimulationStrategy): SimulationRunResult {
    const window = windows[windowIndex];
    if (window === undefined) {
        throw new Error('Fixture window index out of range.');
    }
    return runSimulation({
        configuration: configuration({
            id: `run-1::${window.id}::params-a`,
            startAt: window.startAt,
            endAt: window.endAt
        }),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        decisionTimes: window.decisionTimes,
        strategy,
        executionAssumptions: zeroAssumptions
    });
}

describe('walk-forward / out-of-sample evaluation', () => {
    it('(1) evaluates in-sample and out-of-sample windows with exact per-window metrics, each restarting from initial capital', () => {
        const result = evaluate();
        expect(result.evaluationId).toBe('eval-1');
        expect(result.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(result.executionTiming).toBe('next-bar-open');
        expect(result.baseConfigurationId).toBe('run-1');
        expect(result.recordedAtCutoff).toBe(CUTOFF);
        expect(result.parameterSetIds).toEqual(['params-a']);
        expect(result.windows).toHaveLength(3);
        expect(result.results).toHaveLength(3);

        const [isResult, oos1, oos2] = result.results;
        expect(isResult?.windowId).toBe('window-is');
        expect(isResult?.kind).toBe('in-sample');
        expect(isResult?.runId).toBe('run-1::window-is::params-a');
        expect(isResult?.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(isResult?.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(isResult?.metrics.maxDrawdown).toBeCloseTo(9900 / 10100 - 1, 10);
        expect(isResult?.metrics.xirr).not.toBeNull();
        expect(isResult?.metrics.xirr ?? 0).toBeLessThan(0);

        // The out-of-sample window restarts from the same initial
        // capital: its +3% is not funded by, or reduced by, the
        // in-sample window's -1%.
        expect(oos1?.windowId).toBe('window-oos-1');
        expect(oos1?.kind).toBe('out-of-sample');
        expect(oos1?.runId).toBe('run-1::window-oos-1::params-a');
        expect(oos1?.metrics.initialCapitalMinorUnits).toBe(1_000_000);
        expect(oos1?.metrics.finalPortfolioValueMinorUnits).toBe(1_030_000);
        expect(oos1?.metrics.totalReturn).toBeCloseTo(0.03, 10);
        expect(oos1?.metrics.maxDrawdown).toBeCloseTo(0, 10);
        expect(oos1?.metrics.xirr).not.toBeNull();
        expect(oos1?.metrics.xirr ?? 0).toBeGreaterThan(0);

        expect(oos2?.windowId).toBe('window-oos-2');
        expect(oos2?.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
        expect(oos2?.metrics.totalReturn).toBeCloseTo(-0.02, 10);
        expect(oos2?.metrics.maxDrawdown).toBeCloseTo(9800 / 10100 - 1, 10);

        for (const windowResult of result.results) {
            expect(windowResult.configurationDigest).toMatch(/^[a-f0-9]{64}$/u);
            expect(windowResult.strategy.parametersDigest).toBe(digest);
            expect(windowResult.survivorshipBiasStatement).toMatch(/survivorship/i);
            expect(windowResult.limitations.join(' ')).toMatch(/next-bar-open/i);
        }
        expect(result.evaluationDigest).toMatch(/^[a-f0-9]{64}$/u);
        expect(result.datasetVersions).toEqual([{ id: 'dataset-1', version: 1, contentDigest: digest, instrumentId: 'instrument-1' }]);
        expect(result.corporateActionLimitation).toMatch(/Corporate actions are enforced from supplied evidence/);
        expect(result.corporateActionLimitation).toMatch(/No policy adjusts a price/);
        expect(result.survivorshipBiasStatement).toMatch(/survivorship/i);
    });

    it('(2) matches the standalone runSimulation for each window exactly, proving no state leaks between windows', () => {
        const result = evaluate();
        const strategy = strategyA();
        for (const [index, windowResult] of result.results.entries()) {
            const standalone = standaloneRun(index, strategy);
            expect(windowResult.runId).toBe(standalone.runId);
            expect(windowResult.metrics).toEqual({
                initialCapitalMinorUnits: standalone.metrics.initialCapitalMinorUnits,
                finalPortfolioValueMinorUnits: standalone.metrics.finalPortfolioValueMinorUnits,
                finalCashMinorUnits: standalone.metrics.finalCashMinorUnits,
                finalHoldingsValueMinorUnits: standalone.metrics.finalHoldingsValueMinorUnits,
                terminalValuation: standalone.metrics.terminalValuation,
                totalReturn: standalone.metrics.totalReturn,
                totalReturnUnavailableReason: standalone.metrics.totalReturnUnavailableReason,
                totalCostsMinorUnits: standalone.metrics.totalCostsMinorUnits,
                totalSlippageMinorUnits: standalone.metrics.totalSlippageMinorUnits,
                maxDrawdown: standalone.metrics.maxDrawdown,
                maxDrawdownUnavailableReason: standalone.metrics.maxDrawdownUnavailableReason,
                xirr: standalone.metrics.xirr,
                xirrUnavailableReason: standalone.metrics.xirrUnavailableReason,
                cagr: standalone.metrics.cagr,
                cagrUnavailableReason: standalone.metrics.cagrUnavailableReason
            });
            expect(windowResult.survivorshipBiasStatement).toBe(standalone.survivorshipBiasStatement);
        }
    });

    it('(3) aggregates per-kind dispersion exactly, with dispersion unavailable for a single-window kind', () => {
        const result = evaluate();
        expect(result.aggregates).toHaveLength(2);
        const isAggregate = result.aggregates.find((aggregate) => aggregate.kind === 'in-sample');
        const oosAggregate = result.aggregates.find((aggregate) => aggregate.kind === 'out-of-sample');
        expect(isAggregate?.windowCount).toBe(1);
        expect(isAggregate?.totalReturn.mean).toBeCloseTo(-0.01, 10);
        expect(isAggregate?.totalReturn.standardDeviation).toBeNull();
        expect(isAggregate?.totalReturn.unavailableReason).toMatch(/fewer than two/i);
        expect(isAggregate?.totalReturn.minimum).toBeCloseTo(-0.01, 10);
        expect(isAggregate?.totalReturn.maximum).toBeCloseTo(-0.01, 10);
        expect(isAggregate?.totalReturn.range).toBeCloseTo(0, 10);

        expect(oosAggregate?.windowCount).toBe(2);
        expect(oosAggregate?.totalReturn.availableCount).toBe(2);
        expect(oosAggregate?.totalReturn.unavailableCount).toBe(0);
        expect(oosAggregate?.totalReturn.mean).toBeCloseTo(0.005, 10);
        expect(oosAggregate?.totalReturn.standardDeviation).toBeCloseTo(0.025, 10);
        expect(oosAggregate?.totalReturn.minimum).toBeCloseTo(-0.02, 10);
        expect(oosAggregate?.totalReturn.maximum).toBeCloseTo(0.03, 10);
        expect(oosAggregate?.totalReturn.range).toBeCloseTo(0.05, 10);
        expect(oosAggregate?.totalReturn.unavailableReason).toBeNull();
        // Drawdowns [0, 9800/10100-1]: mean and SD are equal in magnitude.
        expect(oosAggregate?.maxDrawdown.mean).toBeCloseTo((9800 / 10100 - 1) / 2, 10);
        expect(oosAggregate?.maxDrawdown.standardDeviation).toBeCloseTo((1 - 9800 / 10100) / 2, 10);
    });

    it('(4) evaluates two candidate parameter sets side by side and reports cross-set parameter stability exactly', () => {
        const result = evaluate({
            parameterSets: [
                { id: 'params-a', strategy: strategyA() },
                { id: 'params-b', strategy: strategyB() }
            ]
        });
        expect(result.results).toHaveLength(6);
        const setB = result.results.filter((windowResult) => windowResult.parameterSetId === 'params-b');
        const setBReturns = setB.map((windowResult) => windowResult.metrics.totalReturn);
        expect(setBReturns).toHaveLength(3);
        expect(setBReturns[0]).toBeCloseTo(0.01, 10);
        expect(setBReturns[1]).toBeCloseTo(0.02, 10);
        expect(setBReturns[2]).toBeCloseTo(0.01, 10);
        const oosB = result.aggregates.find((aggregate) => aggregate.parameterSetId === 'params-b' && aggregate.kind === 'out-of-sample');
        expect(oosB?.totalReturn.mean).toBeCloseTo(0.015, 10);
        expect(oosB?.totalReturn.standardDeviation).toBeCloseTo(0.005, 10);
        expect(result.parameterStability.evaluatedParameterSetCount).toBe(2);
        expect(result.parameterStability.unavailableReason).toBeNull();
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.mean).toBeCloseTo(0.01, 10);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.standardDeviation).toBeCloseTo(0.005, 10);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.minimum).toBeCloseTo(0.005, 10);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.maximum).toBeCloseTo(0.015, 10);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.range).toBeCloseTo(0.01, 10);
    });

    it('(5) performs no optimisation: a single parameter set leaves cross-set stability unavailable and selects nothing', () => {
        const result = evaluate();
        expect(result.parameterStability.evaluatedParameterSetCount).toBe(1);
        expect(result.parameterStability.outOfSampleMeanTotalReturn).toBeNull();
        expect(result.parameterStability.outOfSampleMeanMaxDrawdown).toBeNull();
        expect(result.parameterStability.unavailableReason).toMatch(/at least two parameter sets/i);
        expect(result.noOptimisationStatement).toMatch(/no parameter optimisation was performed/i);
        expect(result.limitations.join(' ')).toMatch(/selects, ranks or recommends no parameter set/i);
        expect(result).not.toHaveProperty('bestParameterSetId');
    });

    it('(6) is deterministic and does not mutate its inputs', () => {
        const input: WalkForwardEvaluationInput = {
            evaluationId: 'eval-1',
            baseConfiguration: configuration(),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            windows,
            parameterSets: [{ id: 'params-a', strategy: strategyA() }],
            executionAssumptions: zeroAssumptions
        };
        const before = JSON.stringify({
            windows: input.windows,
            parameterSetIds: input.parameterSets.map((parameterSet) => parameterSet.id),
            baseConfigurationId: input.baseConfiguration.id
        });
        const first = runWalkForwardEvaluation(input);
        const second = runWalkForwardEvaluation(input);
        expect(second).toEqual(first);
        expect(second.evaluationDigest).toBe(first.evaluationDigest);
        const after = JSON.stringify({
            windows: input.windows,
            parameterSetIds: input.parameterSets.map((parameterSet) => parameterSet.id),
            baseConfigurationId: input.baseConfiguration.id
        });
        expect(after).toBe(before);
    });

    it('(7) rejects overlapping windows', () => {
        expect(() => evaluate({
            windows: [
                windows[0] as WalkForwardWindow,
                {
                    id: 'window-overlap', kind: 'out-of-sample',
                    startAt: '2026-01-04T00:00:00.000Z', endAt: '2026-01-08T23:59:59.000Z',
                    decisionTimes: DECISION.slice(4, 8)
                }
            ]
        })).toThrow(/overlap/i);
    });

    it('(8) rejects non-chronological windows', () => {
        expect(() => evaluate({
            windows: [windows[1] as WalkForwardWindow, windows[0] as WalkForwardWindow]
        })).toThrow(/chronological order/i);
    });

    it('(9) rejects a window outside the base run window', () => {
        expect(() => evaluate({
            windows: [
                windows[0] as WalkForwardWindow,
                {
                    id: 'window-late', kind: 'out-of-sample',
                    startAt: '2026-01-05T00:00:00.000Z', endAt: '2026-01-13T23:59:59.000Z',
                    decisionTimes: DECISION.slice(4, 8)
                }
            ]
        })).toThrow(/outside the base run window/i);
    });

    it('(10) rejects a window outside dataset coverage', () => {
        expect(() => evaluate({
            baseConfiguration: configuration({ endAt: '2026-01-13T23:59:59.000Z' }),
            windows: [
                windows[0] as WalkForwardWindow,
                {
                    id: 'window-late', kind: 'out-of-sample',
                    startAt: '2026-01-05T00:00:00.000Z', endAt: '2026-01-13T23:59:59.000Z',
                    decisionTimes: DECISION.slice(4, 8)
                }
            ]
        })).toThrow(/outside dataset .* coverage/i);
    });

    it('(11) rejects an evaluation missing either the in-sample or the out-of-sample side', () => {
        expect(() => evaluate({ windows: [windows[0] as WalkForwardWindow] }))
            .toThrow(/at least one out-of-sample window/i);
        expect(() => evaluate({ windows: [windows[1] as WalkForwardWindow, windows[2] as WalkForwardWindow] }))
            .toThrow(/at least one in-sample window/i);
        expect(() => evaluate({ windows: [] })).toThrow(/at least one configured window/i);
    });

    it('(12) rejects a window with insufficient history: fewer than two decision times', () => {
        expect(() => evaluate({
            windows: [
                { ...(windows[0] as WalkForwardWindow), decisionTimes: DECISION.slice(0, 1) },
                windows[1] as WalkForwardWindow
            ]
        })).toThrow(/insufficient history/i);
    });

    it('(13) rejects a window with insufficient history: no trading session inside the window', () => {
        expect(() => evaluate({
            windows: [
                windows[0] as WalkForwardWindow,
                {
                    id: 'window-empty', kind: 'out-of-sample',
                    startAt: '2026-01-05T11:00:00.000Z', endAt: '2026-01-05T12:00:00.000Z',
                    decisionTimes: ['2026-01-05T11:00:00.000Z', '2026-01-05T11:30:00.000Z']
                },
                windows[2] as WalkForwardWindow
            ]
        })).toThrow(/insufficient history/i);
    });

    it('(14) rejects a decision time outside its window', () => {
        expect(() => evaluate({
            windows: [
                { ...(windows[0] as WalkForwardWindow), decisionTimes: [...DECISION.slice(0, 3), '2026-01-05T10:05:00.000Z'] },
                windows[1] as WalkForwardWindow
            ]
        })).toThrow(/outside the window/i);
    });

    it('(15) rejects duplicate window ids and duplicate parameter set ids', () => {
        expect(() => evaluate({
            windows: [windows[0] as WalkForwardWindow, { ...(windows[1] as WalkForwardWindow), id: 'window-is' }]
        })).toThrow(/duplicated/i);
        expect(() => evaluate({
            parameterSets: [
                { id: 'params-a', strategy: strategyA() },
                { id: 'params-a', strategy: strategyB() }
            ]
        })).toThrow(/duplicated/i);
    });

    it('(16) rejects an evaluation with no candidate parameter set', () => {
        expect(() => evaluate({ parameterSets: [] })).toThrow(/at least one candidate parameter set/i);
    });

    it('(17) records the window definitions and per-window run ids and configuration digests', () => {
        const result = evaluate();
        expect(result.windows).toEqual(windows);
        expect(result.results.map((windowResult) => windowResult.runId)).toEqual([
            'run-1::window-is::params-a',
            'run-1::window-oos-1::params-a',
            'run-1::window-oos-2::params-a'
        ]);
        const digests = result.results.map((windowResult) => windowResult.configurationDigest);
        expect(new Set(digests).size).toBe(3);
        for (const windowResult of result.results) {
            expect(windowResult.decisionTimes).toHaveLength(4);
            expect(windowResult.limitations.join(' ')).toMatch(/corporate actions are enforced from supplied evidence/i);
        }
    });
});

// ---------------------------------------------------------------------------
// Walk-forward forwarding of the corporate-action adjustment opt-ins
// (CORP-007 split restatement, CORP-008 dividend cash credit, cycle 3).
//
// A split 2:1 / dividend INR 5.00 per share effective at the open of
// 2026-01-03 (the third session of the in-sample window) and knowable
// from 2026-01-02 is first visible at the Jan-3 decision. The
// buy-and-hold strategy below buys 10 at the first decision of every
// window, so the in-sample window holds 10 shares across the event
// while the out-of-sample windows do not touch it:
//
// - Split opt-in, in-sample window: 10 -> 20 shares at the Jan-3
//   decision; final 900,000 + 20 x 12,000 (Jan-4 close 120) =
//   1,140,000 (+14%). Without the opt-in: 900,000 + 10 x 12,000 =
//   1,020,000 (+2%).
// - Dividend opt-in, in-sample window: 10 x 500 = 5,000 paise credited
//   at the Jan-3 decision; final 905,000 + 10 x 12,000 = 1,025,000
//   (+2.5%).
// - Out-of-sample windows: the event stays effective and knowable,
//   so under exclude-affected-periods the instrument is excluded
//   from orders at every out-of-sample decision and the buy is
//   rejected — those windows hold only cash (final 1,000,000, 0%).
//   Each window is still an independent run, so the adjustment
//   applies once per window run: at the first out-of-sample decision
//   it applies to zero holdings (a zero-quantity record, cash
//   unchanged), exactly as the single-run contract specifies for a
//   no-holding adjustment.
function splitEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-1',
        eventId: 'ca-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: '2026-01-03T00:00:00.000Z',
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        factor: 2,
        ...overrides
    };
}

function dividendEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-2',
        eventId: 'ca-dividend-1',
        instrumentId: 'instrument-1',
        type: 'dividend',
        effectiveAt: '2026-01-03T00:00:00.000Z',
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        amountPerShareMinorUnits: 500,
        ...overrides
    };
}

function buyHoldStrategy(): SimulationStrategy {
    const script: Record<string, readonly SimulationOrderIntent[]> = {};
    for (const offset of [0, 4, 8] as const) {
        const first = DECISION[offset];
        if (first !== undefined) {
            script[first] = [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }];
        }
    }
    return scriptedStrategy(script, digest);
}

function evaluateWithAdjustments(overrides: {
    events?: readonly CorporateActionEvidence[];
    adjustments?: CorporateActionAdjustmentPolicies;
    policy?: 'exclude-affected-periods' | 'require-complete-events' | 'reject-any-action';
} = {}): WalkForwardEvaluationResult {
    return runWalkForwardEvaluation({
        evaluationId: 'eval-1',
        baseConfiguration: configuration({
            corporateActionPolicy: overrides.policy ?? 'exclude-affected-periods'
        }),
        context: {
            datasets: [dataset()],
            universe: universe(),
            calendar: calendar(),
            corporateActions: overrides.events ?? []
        },
        windows,
        parameterSets: [{ id: 'params-a', strategy: buyHoldStrategy() }],
        executionAssumptions: zeroAssumptions,
        ...(overrides.adjustments !== undefined ? { corporateActionAdjustments: overrides.adjustments } : {})
    });
}

describe('walk-forward forwarding of the corporate-action adjustment opt-ins (CORP-007/008)', () => {
    it('(18) default OFF: no adjustment is applied in any window and the opt-ins are recorded as disabled', () => {
        const result = evaluateWithAdjustments({ events: [splitEvent(), dividendEvent()] });
        expect(result.corporateActionAdjustments).toEqual({
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false
        });
        expect(result.corporateActionAdjustmentLimitation).toMatch(/both disabled/i);
        for (const windowResult of result.results) {
            expect(windowResult.corporateActionAdjustments).toEqual({
                splitRestatementEnabled: false,
                dividendCashCreditEnabled: false
            });
            expect(windowResult.corporateActionAdjustmentsApplied).toEqual([]);
        }
        // Buy-and-hold with no adjustment: in-sample final 1,020,000.
        expect(result.results[0]?.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
        expect(result.results[0]?.metrics.totalReturn).toBeCloseTo(0.02, 10);
        // The event excludes the instrument from orders at/after its
        // effective time, so the out-of-sample windows cannot buy it
        // and hold only cash.
        expect(result.results[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(result.results[1]?.metrics.totalReturn).toBeCloseTo(0, 10);
        expect(result.results[2]?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(result.results[2]?.metrics.totalReturn).toBeCloseTo(0, 10);
    });

    it('(19) split opt-in: the in-sample window restates 10 -> 20 shares (+14% vs +2% without it); later windows record the zero-holding restatement once each', () => {
        const result = evaluateWithAdjustments({
            events: [splitEvent()],
            adjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.corporateActionAdjustments).toEqual({
            splitRestatementEnabled: true,
            dividendCashCreditEnabled: false
        });
        expect(result.corporateActionAdjustmentLimitation).toMatch(/caller assumption/i);
        expect(result.corporateActionAdjustmentLimitation).toMatch(/split restatement is enabled/i);

        const [isResult, oos1, oos2] = result.results;
        expect(isResult?.windowId).toBe('window-is');
        expect(isResult?.corporateActionAdjustments.splitRestatementEnabled).toBe(true);
        expect(isResult?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(isResult?.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-split-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: '2026-01-03T00:00:00.000Z',
            appliedAt: DECISION[2],
            quantityBeforeShares: 10,
            quantityAfterShares: 20,
            cashCreditMinorUnits: 0,
            factor: 2,
            amountPerShareMinorUnits: null
        });
        expect(isResult?.metrics.finalPortfolioValueMinorUnits).toBe(1_140_000);
        expect(isResult?.metrics.totalReturn).toBeCloseTo(0.14, 10);

        // No event falls in the out-of-sample windows, but the event
        // stays effective and knowable there: each window is an
        // independent run, so the restatement applies once per window
        // run — to zero holdings, since the exclusion rejects the buy
        // — and the windows hold only cash.
        expect(oos1?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(oos1?.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-split-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: '2026-01-03T00:00:00.000Z',
            appliedAt: DECISION[4],
            quantityBeforeShares: 0,
            quantityAfterShares: 0,
            cashCreditMinorUnits: 0,
            factor: 2,
            amountPerShareMinorUnits: null
        });
        expect(oos1?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos1?.metrics.totalReturn).toBeCloseTo(0, 10);
        expect(oos2?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(oos2?.corporateActionAdjustmentsApplied[0]?.appliedAt).toBe(DECISION[8]);
        expect(oos2?.corporateActionAdjustmentsApplied[0]?.quantityBeforeShares).toBe(0);
        expect(oos2?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos2?.metrics.totalReturn).toBeCloseTo(0, 10);

        // The opt-in changes the evaluation digest: the recorded
        // definition now includes the adjustment configuration.
        const withoutOptIn = evaluateWithAdjustments({ events: [splitEvent()] });
        expect(result.evaluationDigest).not.toBe(withoutOptIn.evaluationDigest);
        expect(isResult?.configurationDigest).not.toBe(withoutOptIn.results[0]?.configurationDigest);
    });

    it('(20) dividend opt-in: the in-sample window credits 5,000 paise (+2.5% vs +2% without it)', () => {
        const result = evaluateWithAdjustments({
            events: [dividendEvent()],
            adjustments: { dividendCashCredit: { enabled: true } }
        });
        expect(result.corporateActionAdjustments).toEqual({
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: true
        });
        const isResult = result.results[0];
        expect(isResult?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(isResult?.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-dividend-1',
            instrumentId: 'instrument-1',
            type: 'dividend',
            effectiveAt: '2026-01-03T00:00:00.000Z',
            appliedAt: DECISION[2],
            quantityBeforeShares: 10,
            quantityAfterShares: 10,
            cashCreditMinorUnits: 5000,
            factor: null,
            amountPerShareMinorUnits: 500
        });
        expect(isResult?.metrics.finalCashMinorUnits).toBe(905_000);
        expect(isResult?.metrics.finalPortfolioValueMinorUnits).toBe(1_025_000);
        expect(isResult?.metrics.totalReturn).toBeCloseTo(0.025, 10);
        // Later windows record the zero-holding dividend once each
        // (no cash is credited on zero holdings) and hold only cash,
        // because the exclusion rejects their buys.
        expect(result.results[1]?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(result.results[1]?.corporateActionAdjustmentsApplied[0]?.appliedAt).toBe(DECISION[4]);
        expect(result.results[1]?.corporateActionAdjustmentsApplied[0]?.cashCreditMinorUnits).toBe(0);
        expect(result.results[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(result.results[2]?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(result.results[2]?.corporateActionAdjustmentsApplied[0]?.appliedAt).toBe(DECISION[8]);
        expect(result.results[2]?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(21) per-window applied records match a standalone runSimulation of that window with the same opt-ins', () => {
        const result = evaluateWithAdjustments({
            events: [splitEvent()],
            adjustments: { splitRestatement: { enabled: true } }
        });
        const standalone = runSimulation({
            configuration: configuration({
                id: 'run-1::window-is::params-a',
                startAt: windows[0]?.startAt as string,
                endAt: windows[0]?.endAt as string,
                corporateActionPolicy: 'exclude-affected-periods'
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()]
            },
            decisionTimes: windows[0]?.decisionTimes ?? [],
            strategy: buyHoldStrategy(),
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.results[0]?.runId).toBe(standalone.runId);
        expect(result.results[0]?.corporateActionAdjustmentsApplied)
            .toEqual([...standalone.corporateActionAdjustmentsApplied]);
        expect(result.results[0]?.metrics.finalPortfolioValueMinorUnits)
            .toBe(standalone.metrics.finalPortfolioValueMinorUnits);
    });

    it('(22) an opt-in enabled under reject-any-action rejects the whole evaluation before any window runs', () => {
        expect(() => evaluateWithAdjustments({
            events: [splitEvent()],
            adjustments: { splitRestatement: { enabled: true } },
            policy: 'reject-any-action'
        })).toThrow(/reject-any-action/i);
        expect(() => evaluateWithAdjustments({
            events: [dividendEvent()],
            adjustments: { dividendCashCredit: { enabled: true } },
            policy: 'reject-any-action'
        })).toThrow(/reject-any-action/i);
    });

    it('(23) an unknown adjustment field rejects the evaluation before any window runs', () => {
        expect(() => evaluateWithAdjustments({
            events: [splitEvent()],
            adjustments: {
                splitRestatement: { enabled: true },
                unknown: true
            } as unknown as CorporateActionAdjustmentPolicies
        })).toThrow(/unknown field/i);
    });
});

describe('walk-forward optional descriptive ranking step (cycle 5)', () => {
    it('(24) a requested ranking orders the sets by the caller-chosen metric and changes nothing else', () => {
        const parameterSets = [
            { id: 'params-a', strategy: strategyA() },
            { id: 'params-b', strategy: strategyB() }
        ];
        const ranked = evaluate({
            parameterSets,
            ranking: {
                kind: 'out-of-sample',
                metric: 'totalReturn',
                direction: 'higher-is-better',
            },
        });
        const unranked = evaluate({ parameterSets });
        // The ranking is present only when requested, and it orders the
        // sets by their out-of-sample mean total return: set B +1.5%
        // ranks ahead of set A +0.5%.
        expect(ranked.parameterRanking).toBeDefined();
        expect(ranked.parameterRanking?.kind).toBe('out-of-sample');
        expect(ranked.parameterRanking?.metric).toBe('totalReturn');
        expect(ranked.parameterRanking?.direction).toBe('higher-is-better');
        expect(ranked.parameterRanking?.ranked).toHaveLength(2);
        expect(ranked.parameterRanking?.ranked[0]).toMatchObject({
            rank: 1,
            parameterSetId: 'params-b',
        });
        expect(ranked.parameterRanking?.ranked[0]?.metricValue).toBeCloseTo(0.015, 10);
        expect(ranked.parameterRanking?.ranked[1]).toMatchObject({
            rank: 2,
            parameterSetId: 'params-a',
        });
        expect(ranked.parameterRanking?.ranked[1]?.metricValue).toBeCloseTo(0.005, 10);
        expect(ranked.parameterRanking?.unranked).toHaveLength(0);
        expect(ranked.parameterRanking?.statement).toMatch(
            /selects, recommends or endorses no parameter set/i,
        );
        // The ranking changes nothing else: the same evaluation without
        // the request has the same digest, the same window results and
        // the same aggregates.
        expect(ranked.evaluationDigest).toBe(unranked.evaluationDigest);
        expect(ranked.results).toEqual(unranked.results);
        expect(ranked.aggregates).toEqual(unranked.aggregates);
        expect(ranked.parameterStability).toEqual(unranked.parameterStability);
        // The no-optimisation statement is the ranking-aware variant:
        // it still says no optimisation was performed, but it no longer
        // claims the evaluation ranks no set, because one is attached.
        expect(ranked.noOptimisationStatement).toMatch(/no parameter optimisation was performed/i);
        expect(ranked.noOptimisationStatement).toMatch(/attached parameter ranking/i);
        expect(ranked.noOptimisationStatement).not.toMatch(/selects, ranks or recommends no parameter set/i);
    });

    it('(25) without a ranking request the result carries no ranking', () => {
        const result = evaluate({
            parameterSets: [
                { id: 'params-a', strategy: strategyA() },
                { id: 'params-b', strategy: strategyB() }
            ]
        });
        expect(result).not.toHaveProperty('parameterRanking');
        expect(result.noOptimisationStatement).toMatch(/no parameter optimisation was performed/i);
        expect(result.noOptimisationStatement).toMatch(/selects, ranks or recommends no parameter set/i);
        expect(result.limitations.join(' ')).toMatch(/selects, ranks or recommends no parameter set/i);
    });

    it('(26) a malformed ranking request rejects the evaluation before any window runs', () => {
        expect(() =>
            evaluate({
                ranking: {
                    kind: 'out-of-sample',
                    metric: 'sharpe',
                    direction: 'higher-is-better',
                } as never,
            }),
        ).toThrow(/metric must be one of totalReturn, maxDrawdown, xirr or cagr/i);
        expect(() =>
            evaluate({
                ranking: { kind: 'out-of-sample', metric: 'totalReturn' } as never,
            }),
        ).toThrow(/direction must be/i);
        expect(() =>
            evaluate({
                ranking: {
                    kind: 'all',
                    metric: 'totalReturn',
                    direction: 'higher-is-better',
                } as never,
            }),
        ).toThrow(/kind must be/i);
    });
});

describe('walk-forward audit probes (leakage + digest reproducibility)', () => {
    it('rejects an out-of-sample window before any in-sample window', () => {
        const [firstWindow, secondWindow, thirdWindow] = windows;
        if (!firstWindow || !secondWindow || !thirdWindow) { throw new Error('fixture windows missing'); }
        const reordered = [
            { ...firstWindow, id: 'window-oos-first', kind: 'out-of-sample' as const },
            { ...secondWindow, id: 'window-is-late', kind: 'in-sample' as const },
            thirdWindow
        ];
        expect(() => evaluate({ windows: reordered })).toThrow(/in-sample.*before|before.*out-of-sample/i);
    });

    it('evaluation digest changes when initial capital changes under the same ids', () => {
        const base = evaluate();
        const richer = evaluate({
            baseConfiguration: configuration({ initialCapital: { amount: 20000, currency: Currency.INR } })
        });
        expect(richer.results[0]?.metrics.initialCapitalMinorUnits).toBe(2_000_000);
        expect(richer.evaluationDigest).not.toBe(base.evaluationDigest);
    });

    it('evaluation digest is invariant to base-configuration key order', () => {
        const config = configuration();
        const reordered = Object.fromEntries(Object.entries(config).reverse()) as typeof config;
        expect(evaluate({ baseConfiguration: reordered }).evaluationDigest)
            .toBe(evaluate().evaluationDigest);
    });
});

describe('walk-forward out-of-sample fill-completion embargo (ruling 2A)', () => {
    // A strategy that buys 10 at the last decision of every window.
    // In-sample: last decision 2026-01-04T10:05 fills in the
    // 2026-01-05 session (open 100), beyond the in-sample window end —
    // in-sample windows carry no embargo, so it still executes and the
    // holding is valued at the last in-sample close (120):
    // 10000 - 1000 + 1200 = 10200.
    // Out-of-sample 1: last decision 2026-01-08T10:05 would fill in
    // the 2026-01-09 session, which does not complete within the
    // window ending 2026-01-08T23:59:59 — refused, never executed.
    // Out-of-sample 2: last decision has no next session at all, an
    // ordinary no-fill rejection, not an embargo refusal.
    function lastDecisionBuyer(): SimulationStrategy {
        const script: Record<string, readonly SimulationOrderIntent[]> = {};
        for (const index of [3, 7, 11] as const) {
            const decisionAt = DECISION[index];
            if (decisionAt !== undefined) {
                script[decisionAt] = [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }];
            }
        }
        return scriptedStrategy(script, digest);
    }

    it('refuses an out-of-sample fill spilling beyond the window end instead of executing it', () => {
        const result = evaluate({ parameterSets: [{ id: 'params-a', strategy: lastDecisionBuyer() }] });
        const oos1 = result.results[1];
        expect(oos1?.kind).toBe('out-of-sample');
        expect(oos1?.outOfSampleEmbargo?.endAt).toBe('2026-01-08T23:59:59.000Z');
        expect(oos1?.outOfSampleEmbargo?.rejectedOrderCount).toBe(1);
        expect(oos1?.outOfSampleEmbargo?.rejectionReasons[0]).toMatch(/Fill-completion embargo:/);
        expect(oos1?.outOfSampleEmbargo?.rejectionReasons[0]).toMatch(/does not complete within/);
        // Not executed: no cash spent, no holding, no costs — the
        // beyond-window 2026-01-09 open (100) never enters the result.
        expect(oos1?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos1?.metrics.finalCashMinorUnits).toBe(1_000_000);
        expect(oos1?.metrics.totalReturn).toBeCloseTo(0, 10);
        expect(oos1?.metrics.totalCostsMinorUnits).toBe(0);
        expect(result.limitations.join(' ')).toMatch(/fill-completion embargo/i);
    });

    it('leaves in-sample windows unaffected: a spillover fill still executes there', () => {
        const result = evaluate({ parameterSets: [{ id: 'params-a', strategy: lastDecisionBuyer() }] });
        const isResult = result.results[0];
        expect(isResult?.kind).toBe('in-sample');
        expect(isResult?.outOfSampleEmbargo).toBeNull();
        expect(isResult?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(isResult?.metrics.finalCashMinorUnits).toBe(1_000_000);
    });

    it('does not count an ordinary no-next-session rejection as an embargo refusal', () => {
        const result = evaluate({ parameterSets: [{ id: 'params-a', strategy: lastDecisionBuyer() }] });
        const oos2 = result.results[2];
        expect(oos2?.outOfSampleEmbargo?.rejectedOrderCount).toBe(0);
        expect(oos2?.outOfSampleEmbargo?.rejectionReasons).toEqual([]);
        expect(oos2?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('records the embargo with zero refusals when every out-of-sample fill completes inside the window', () => {
        const result = evaluate();
        for (const windowResult of result.results) {
            if (windowResult.kind === 'out-of-sample') {
                expect(windowResult.outOfSampleEmbargo?.endAt).toBe(windowResult.endAt);
                expect(windowResult.outOfSampleEmbargo?.rejectedOrderCount).toBe(0);
            } else {
                expect(windowResult.outOfSampleEmbargo).toBeNull();
            }
        }
        // Existing in-window fills are unchanged (block 2 +3%, block 3 -2%).
        expect(result.results[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_030_000);
        expect(result.results[2]?.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
    });

    // Edge: the fill session ends exactly at the window end. The
    // out-of-sample window ends at the 2026-01-08 session end
    // (10:00); buying at the 2026-01-07 decision fills in that
    // session (open 130), completing exactly at the window end, so
    // it is allowed. A fixed fee makes execution observable:
    // 10000 - 1300 - 5 + 10*130 (last visible close) = 9995.
    function exactEndWindows(endAt: string): readonly WalkForwardWindow[] {
        const [isWindow] = windows;
        if (isWindow === undefined) { throw new Error('fixture windows missing'); }
        return [
            isWindow,
            {
                id: 'window-oos-exact', kind: 'out-of-sample',
                startAt: '2026-01-05T00:00:00.000Z', endAt,
                decisionTimes: DECISION.slice(4, 7)
            }
        ];
    }

    function exactEndStrategy(): SimulationStrategy {
        const decisionAt = DECISION[6];
        if (decisionAt === undefined) { throw new Error('fixture decision missing'); }
        return scriptedStrategy(
            { [decisionAt]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] },
            digest
        );
    }

    const feeAssumptions = { ...zeroAssumptions, fixedFeeMinorUnits: 500 };

    it('allows a fill whose session completes exactly at the out-of-sample window end', () => {
        const result = evaluate({
            windows: exactEndWindows('2026-01-08T10:00:00.000Z'),
            parameterSets: [{ id: 'params-a', strategy: exactEndStrategy() }],
            executionAssumptions: feeAssumptions
        });
        const oos = result.results[1];
        expect(oos?.outOfSampleEmbargo?.rejectedOrderCount).toBe(0);
        expect(oos?.metrics.totalCostsMinorUnits).toBe(0);
        expect(oos?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos?.metrics.finalCashMinorUnits).toBe(1_000_000);
    });

    it('refuses the same fill when the window ends 1ms before the fill session completes', () => {
        const result = evaluate({
            windows: exactEndWindows('2026-01-08T09:59:59.999Z'),
            parameterSets: [{ id: 'params-a', strategy: exactEndStrategy() }],
            executionAssumptions: feeAssumptions
        });
        const oos = result.results[1];
        expect(oos?.outOfSampleEmbargo?.rejectedOrderCount).toBe(1);
        expect(oos?.metrics.totalCostsMinorUnits).toBe(0);
        expect(oos?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos?.metrics.finalCashMinorUnits).toBe(1_000_000);
    });

    it('rejects a malformed embargo end fail-closed at the simulation boundary', () => {
        expect(() => runSimulation({
            configuration: configuration(),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            decisionTimes: DECISION.slice(0, 2),
            strategy: strategyA(),
            executionAssumptions: zeroAssumptions,
            fillCompletionEmbargoEndAt: '2026-01-08 10:00'
        })).toThrow(/Fill-completion embargo end must be a canonical UTC ISO-8601 timestamp/);
    });
});
