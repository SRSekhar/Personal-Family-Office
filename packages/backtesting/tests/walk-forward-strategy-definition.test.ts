import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
    CorporateActionEvidence,
} from '../src/contracts.js';
import type { SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    compileStrategyDefinition,
    strategyDescriptorForDefinition,
} from '../src/strategy-definition.js';
import type { WalkForwardWindow, WalkForwardWindowResult } from '../src/walk-forward.js';
import { runWalkForwardEvaluation } from '../src/walk-forward.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Twelve synthetic NSE daily sessions in three four-day blocks, as in
// walk-forward.test.ts. Decisions are the first THREE decisions of
// each block (10:05), so every order placed in a window fills inside
// that window at the next session open — no fill crosses a window
// boundary. The compiled definition under test is a 2-bar
// moving-average rule (buy 10 when the latest visible close is above
// the 2-bar average of visible closes; sell-all when it is not).
//
// Hand-computed expectations for definition A (MA-2, buy 10, sell-all):
// Block 1 (closes 100, 110, 90, 120; opens 100, 100, 110, 90):
//   D0: 1 visible bar, rule not evaluable: no order.
//   D1: average (100+110)/2 = 105, 110 > 105: buy 10, filled at the
//       day-3 open (110): cash 890,000.
//   D2: average (110+90)/2 = 100, 90 < 100: sell-all 10, filled at
//       the day-4 open (90): cash 980,000. Final 980,000 (-2%).
// Block 2 (closes 100, 120, 130, 140; opens 100, 100, 120, 130):
//   D4: last two visible closes (120, 100), average 110, 100 < 110:
//       no order (history from block 1 is visible: point-in-time
//       history is history, and the rule reads only visible bars).
//   D5: last two (100, 120), average 110, 120 > 110: buy 10, filled
//       at the day-7 open (120): cash 880,000.
//   D6: last two (120, 130), average 125, 130 > 125: rule holds but
//       the holding is already 10: no order. Final cash 880,000 +
//       10 valued at the last visible close 130 = 1,010,000 (+1%).
// Block 3 (closes 100, 110, 100, 80; opens 100, 100, 110, 80):
//   D8: last two visible closes (140, 100), average 120, 100 < 120:
//       no order.
//   D9: last two (100, 110), average 105, 110 > 105: buy 10, filled
//       at the day-11 open (110): cash 890,000.
//   D10: last two (110, 100), average 105, 100 < 105: sell-all 10,
//       filled at the day-12 open (80): cash 970,000. Final 970,000
//       (-3%). Out-of-sample mean total return (-1%), population SD 2%.
//
// Definition B (previous-close rule, buy 5, sell-all) by the same
// arithmetic: block 1 final 990,000 (-1%), block 2 final 1,005,000
// (+0.5%), block 3 final 985,000 (-1.5%); out-of-sample mean -0.5%.
const digest = 'a'.repeat(64);
const implDigest = 'c'.repeat(64);

const DAYS = [
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04',
    '2026-01-05',
    '2026-01-06',
    '2026-01-07',
    '2026-01-08',
    '2026-01-09',
    '2026-01-10',
    '2026-01-11',
    '2026-01-12',
] as const;
const DAY_END = DAYS.map((day) => `${day}T10:00:00.000Z`);
const DECISION = DAYS.map((day) => `${day}T10:05:00.000Z`);
const PRICES: ReadonlyArray<readonly [number, number]> = [
    [100, 100],
    [100, 110],
    [110, 90],
    [90, 120],
    [100, 100],
    [100, 120],
    [120, 130],
    [130, 140],
    [100, 100],
    [100, 110],
    [110, 100],
    [80, 80],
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
        recordedAt: `${day}T11:00:00.000Z`,
    };
}

function membership(
    overrides: Partial<BacktestUniverseMembership> & { id: string },
): BacktestUniverseMembership {
    return {
        instrumentId: 'instrument-1',
        status: 'included',
        effectiveFrom: '2025-01-01T00:00:00.000Z',
        availableAt: '2025-01-01T00:00:00.000Z',
        recordedAt: '2026-01-01T00:00:00.000Z',
        sourceEvidenceId: 'synthetic-evidence-1',
        ...overrides,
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
    pointInTimeStatus: 'per-observation' as const,
};

function dataset(): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: {
            instrumentId: 'instrument-1',
            name: 'Synthetic Instrument',
            currency: Currency.INR,
            symbol: 'SYN',
            exchange: 'NSE',
        },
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
            expectedBarEndAt: [...DAY_END],
        },
        bars: DAYS.map((_, index) => bar(index)),
    };
}

function universe(): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })],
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
            expectedBarEndAt: [...DAY_END],
        },
    };
}

function configuration(
    overrides: Partial<BacktestRunConfiguration> = {},
): BacktestRunConfiguration {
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
            id: 'strategy-1',
            version: '1.0.0',
            implementationDigest: implDigest,
            parametersDigest: digest,
            supportedIntervals: ['1d'],
        },
        execution: {
            signalTiming: 'bar-close',
            fillTiming: 'next-bar-open',
            orderType: 'market',
            slippageBasisPoints: 0,
            maxVolumeParticipation: 1,
            missingVolumePolicy: 'reject-order',
            insufficientVolumePolicy: 'partial-fill',
            unfilledRemainderPolicy: 'expire',
        },
        costModel: {
            id: 'costs-1',
            version: '1',
            currency: Currency.INR,
            implementationDigest: digest,
            parametersDigest: digest,
        },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
        ...overrides,
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const,
};

const windows: readonly WalkForwardWindow[] = [
    {
        id: 'window-is',
        kind: 'in-sample',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        decisionTimes: DECISION.slice(0, 3),
    },
    {
        id: 'window-oos-1',
        kind: 'out-of-sample',
        startAt: '2026-01-05T00:00:00.000Z',
        endAt: '2026-01-08T23:59:59.000Z',
        decisionTimes: DECISION.slice(4, 7),
    },
    {
        id: 'window-oos-2',
        kind: 'out-of-sample',
        startAt: '2026-01-09T00:00:00.000Z',
        endAt: '2026-01-12T23:59:59.000Z',
        decisionTimes: DECISION.slice(8, 11),
    },
];

const definitionA: StrategyDefinition = {
    id: 'strategy-ma-2',
    version: '1.0.0',
    interval: '1d',
    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-moving-average', windowBars: 2 }],
    sizing: { mode: 'fixed-quantity', quantity: 10 },
    exitOnRuleFalse: 'sell-all',
};

const definitionB: StrategyDefinition = {
    id: 'strategy-prev-close',
    version: '1.0.0',
    interval: '1d',
    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
    sizing: { mode: 'fixed-quantity', quantity: 5 },
    exitOnRuleFalse: 'sell-all',
};

function compiledStrategy(definition: StrategyDefinition): SimulationStrategy {
    return compileStrategyDefinition(definition);
}

function baseConfigurationFor(definition: StrategyDefinition): BacktestRunConfiguration {
    return configuration({ strategy: strategyDescriptorForDefinition(definition) });
}

describe('walk-forward forwarding of compiled strategy definitions', () => {
    it('(1) the same compiled definition runs in every window with identical strategy digests and hand-computed metrics', () => {
        const strategy = compiledStrategy(definitionA);
        const result = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: baseConfigurationFor(definitionA),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            windows,
            parameterSets: [{ id: 'params-a', strategy }],
            executionAssumptions: zeroAssumptions,
        });
        expect(result.parameterSetIds).toEqual(['params-a']);
        expect(result.results).toHaveLength(3);
        for (const windowResult of result.results) {
            expect(windowResult.strategy).toEqual({
                id: strategy.id,
                version: strategy.version,
                implementationDigest: strategy.implementationDigest,
                parametersDigest: strategy.parametersDigest,
            });
            expect(windowResult.parameterSetId).toBe('params-a');
        }
        // The strategy is identical in every window, but the derived
        // configuration (window + assumptions) differs per window.
        const digests = new Set(
            result.results.map((windowResult) => windowResult.configurationDigest),
        );
        expect(digests.size).toBe(3);
        expect(result.results[0]?.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
        expect(result.results[0]?.metrics.totalReturn).toBeCloseTo(-0.02, 10);
        expect(result.results[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_010_000);
        expect(result.results[1]?.metrics.totalReturn).toBeCloseTo(0.01, 10);
        expect(result.results[2]?.metrics.finalPortfolioValueMinorUnits).toBe(970_000);
        expect(result.results[2]?.metrics.totalReturn).toBeCloseTo(-0.03, 10);
        const outOfSample = result.aggregates.find(
            (aggregate) =>
                aggregate.parameterSetId === 'params-a' && aggregate.kind === 'out-of-sample',
        );
        expect(outOfSample?.totalReturn.mean).toBeCloseTo(-0.01, 10);
        expect(outOfSample?.totalReturn.standardDeviation).toBeCloseTo(0.02, 10);
        expect(outOfSample?.totalReturn.minimum).toBeCloseTo(-0.03, 10);
        expect(outOfSample?.totalReturn.maximum).toBeCloseTo(0.01, 10);
        // Determinism: the same evaluation twice gives the same digests.
        const again = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: baseConfigurationFor(definitionA),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            windows,
            parameterSets: [{ id: 'params-a', strategy: compiledStrategy(definitionA) }],
            executionAssumptions: zeroAssumptions,
        });
        expect(again.evaluationDigest).toBe(result.evaluationDigest);
        expect(again.results.map((windowResult) => windowResult.configurationDigest)).toEqual(
            result.results.map((windowResult) => windowResult.configurationDigest),
        );
    });

    it('(2) no state leaks between windows: each window restarts from the base capital and re-buys', () => {
        const result = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: baseConfigurationFor(definitionA),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            windows,
            parameterSets: [{ id: 'params-a', strategy: compiledStrategy(definitionA) }],
            executionAssumptions: zeroAssumptions,
        });
        // Every window starts from 1,000,000 paise: the in-sample buy
        // does not fund the out-of-sample windows, and the out-of-sample
        // buy in window 2 (10 shares at the day-7 open) is placed again
        // from cash, not from a carried holding.
        for (const windowResult of result.results) {
            expect(windowResult.metrics.initialCapitalMinorUnits).toBe(1_000_000);
        }
        // Window 2 ends holding 10 shares (bought, never sold): its
        // final value exceeds its final cash by exactly the holding value.
        expect(result.results[1]?.metrics.finalCashMinorUnits).toBe(880_000);
        expect(result.results[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_010_000);
    });

    it('(3) two compiled definitions as two parameter sets: distinct digests, distinct results, descriptive stability only', () => {
        const strategyA = compiledStrategy(definitionA);
        const strategyB = compiledStrategy(definitionB);
        const result = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: baseConfigurationFor(definitionA),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            windows,
            parameterSets: [
                { id: 'params-a', strategy: strategyA },
                { id: 'params-b', strategy: strategyB },
            ],
            executionAssumptions: zeroAssumptions,
        });
        expect(result.parameterSetIds).toEqual(['params-a', 'params-b']);
        expect(strategyA.parametersDigest).not.toBe(strategyB.parametersDigest);
        const bySet = (setId: string): readonly WalkForwardWindowResult[] =>
            result.results.filter((windowResult) => windowResult.parameterSetId === setId);
        expect(bySet('params-a')[0]?.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
        expect(bySet('params-b')[0]?.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(bySet('params-b')[1]?.metrics.finalPortfolioValueMinorUnits).toBe(1_005_000);
        expect(bySet('params-b')[1]?.metrics.totalReturn).toBeCloseTo(0.005, 10);
        expect(bySet('params-b')[2]?.metrics.finalPortfolioValueMinorUnits).toBe(985_000);
        expect(bySet('params-b')[2]?.metrics.totalReturn).toBeCloseTo(-0.015, 10);
        // Per-window configuration digests differ between the two
        // definitions: the definition is part of the recorded config.
        expect(bySet('params-a')[0]?.configurationDigest).not.toBe(
            bySet('params-b')[0]?.configurationDigest,
        );
        // Stability is descriptive dispersion of the per-set
        // out-of-sample means (-1% and -0.5%): mean -0.75%, SD 0.25%.
        // No set is selected, ranked or recommended.
        expect(result.parameterStability.evaluatedParameterSetCount).toBe(2);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.mean).toBeCloseTo(-0.0075, 10);
        expect(result.parameterStability.outOfSampleMeanTotalReturn?.standardDeviation).toBeCloseTo(
            0.0025,
            10,
        );
        expect(result.noOptimisationStatement).toMatch(
            /selects, ranks or recommends no parameter set/i,
        );
        expect(result.limitations).toContain(result.noOptimisationStatement);
    });
});

describe('walk-forward forwarding of CORP-007/008 opt-ins with a compiled strategy definition', () => {
    function splitEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
        return {
            id: 'evt-ca-1',
            eventId: 'ca-split-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: '2026-01-04T00:00:00.000Z',
            availableAt: '2026-01-03T00:00:00.000Z',
            recordedAt: '2026-01-03T00:00:00.000Z',
            sourceKind: 'exchange',
            sourceEvidenceId: 'synthetic-ca-evidence-1',
            factor: 2,
            ...overrides,
        };
    }

    // The in-sample window uses all four decisions here, so the split
    // (effective day 4) is visible at the fourth decision, after the
    // buy at the second decision filled on day 3 and the sell at the
    // third decision was rejected at its day-4 fill (the fill session
    // opens exactly at the split effective time, so the instrument is
    // excluded at settlement). The holding of 10 is therefore still
    // held when the split restates it to 20 at the fourth decision:
    // final cash 890,000 + 20 valued at the last visible close 120 =
    // 1,130,000 (+13%). The out-of-sample windows record the
    // zero-holding restatement once each and hold only cash, because
    // the exclusion rejects their buys at placement.
    const windowsWithFourthDecision: readonly WalkForwardWindow[] = [
        { ...(windows[0] as WalkForwardWindow), decisionTimes: DECISION.slice(0, 4) },
        windows[1] as WalkForwardWindow,
        windows[2] as WalkForwardWindow,
    ];

    it('(4) split opt-in plus compiled definition: the in-sample window restates 10 -> 20 shares; later windows record the zero-holding restatement', () => {
        const strategy = compiledStrategy(definitionA);
        const result = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: configuration({
                strategy: strategyDescriptorForDefinition(definitionA),
                corporateActionPolicy: 'exclude-affected-periods',
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()],
            },
            windows: windowsWithFourthDecision,
            parameterSets: [{ id: 'params-a', strategy }],
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { splitRestatement: { enabled: true } },
        });
        expect(result.corporateActionAdjustments).toEqual({
            splitRestatementEnabled: true,
            dividendCashCreditEnabled: false,
        });
        expect(result.corporateActionAdjustmentLimitation).toMatch(/caller assumption/i);
        const [isResult, oos1, oos2] = result.results;
        expect(isResult?.strategy.parametersDigest).toBe(strategy.parametersDigest);
        expect(isResult?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(isResult?.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-split-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: '2026-01-04T00:00:00.000Z',
            appliedAt: DECISION[3],
            quantityBeforeShares: 10,
            quantityAfterShares: 20,
            cashCreditMinorUnits: 0,
            factor: 2,
            amountPerShareMinorUnits: null,
        });
        expect(isResult?.metrics.finalPortfolioValueMinorUnits).toBe(1_130_000);
        expect(isResult?.metrics.totalReturn).toBeCloseTo(0.13, 10);
        expect(oos1?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(oos1?.corporateActionAdjustmentsApplied[0]?.appliedAt).toBe(DECISION[4]);
        expect(oos1?.corporateActionAdjustmentsApplied[0]?.quantityBeforeShares).toBe(0);
        expect(oos1?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(oos2?.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(oos2?.corporateActionAdjustmentsApplied[0]?.appliedAt).toBe(DECISION[8]);
        expect(oos2?.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(5) the per-window applied records match a standalone runSimulation of that window with the same definition and opt-ins', () => {
        const strategy = compiledStrategy(definitionA);
        const result = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: configuration({
                strategy: strategyDescriptorForDefinition(definitionA),
                corporateActionPolicy: 'exclude-affected-periods',
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()],
            },
            windows: windowsWithFourthDecision,
            parameterSets: [{ id: 'params-a', strategy }],
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { splitRestatement: { enabled: true } },
        });
        const standalone = runSimulation({
            configuration: configuration({
                id: 'run-1::window-is::params-a',
                startAt: windowsWithFourthDecision[0]?.startAt as string,
                endAt: windowsWithFourthDecision[0]?.endAt as string,
                strategy: strategyDescriptorForDefinition(definitionA),
                corporateActionPolicy: 'exclude-affected-periods',
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()],
            },
            decisionTimes: windowsWithFourthDecision[0]?.decisionTimes ?? [],
            strategy: compiledStrategy(definitionA),
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { splitRestatement: { enabled: true } },
        });
        expect(result.results[0]?.runId).toBe(standalone.runId);
        expect(result.results[0]?.corporateActionAdjustmentsApplied).toEqual([
            ...standalone.corporateActionAdjustmentsApplied,
        ]);
        expect(result.results[0]?.metrics.finalPortfolioValueMinorUnits).toBe(
            standalone.metrics.finalPortfolioValueMinorUnits,
        );
    });

    it('(6) the opt-in changes the evaluation digest when the definition is held fixed', () => {
        const withOptIn = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: configuration({
                strategy: strategyDescriptorForDefinition(definitionA),
                corporateActionPolicy: 'exclude-affected-periods',
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()],
            },
            windows: windowsWithFourthDecision,
            parameterSets: [{ id: 'params-a', strategy: compiledStrategy(definitionA) }],
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { splitRestatement: { enabled: true } },
        });
        const withoutOptIn = runWalkForwardEvaluation({
            evaluationId: 'eval-1',
            baseConfiguration: configuration({
                strategy: strategyDescriptorForDefinition(definitionA),
                corporateActionPolicy: 'exclude-affected-periods',
            }),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [splitEvent()],
            },
            windows: windowsWithFourthDecision,
            parameterSets: [{ id: 'params-a', strategy: compiledStrategy(definitionA) }],
            executionAssumptions: zeroAssumptions,
        });
        expect(withOptIn.evaluationDigest).not.toBe(withoutOptIn.evaluationDigest);
        expect(withOptIn.results[0]?.configurationDigest).not.toBe(
            withoutOptIn.results[0]?.configurationDigest,
        );
        // Without the opt-in the split never restates the holding:
        // the in-sample window ends with 10 shares at 120 plus
        // 890,000 cash = 1,010,000.
        expect(withoutOptIn.results[0]?.metrics.finalPortfolioValueMinorUnits).toBe(1_010_000);
        expect(withoutOptIn.results[0]?.corporateActionAdjustmentsApplied).toEqual([]);
    });
});
