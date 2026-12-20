import { Currency } from '@pfo/models';
import { describe, expect, it } from 'vitest';

import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
} from '../src/contracts.js';
import type { SimulationOrderIntent, SimulationStrategy } from '../src/simulation.js';
import type {
    WalkForwardEvaluationInput,
    WalkForwardEvaluationResult,
    WalkForwardKindAggregate,
    WalkForwardMetricSummary,
    WalkForwardWindow,
} from '../src/walk-forward.js';
import { runWalkForwardEvaluation } from '../src/walk-forward.js';
import type { WalkForwardStabilityThresholdValue } from '../src/walk-forward-stability.js';
import { assessWalkForwardStability } from '../src/walk-forward-stability.js';

// ---------------------------------------------------------------------------
// Standalone assessment tests on hand-built evaluations.
//
// The figures below are the synthetic figures worked in §4 of
// docs/architecture/WALK-FORWARD-STABILITY-THRESHOLD-PROPOSAL.md
// (two candidate sets, two out-of-sample windows): params-a OOS total
// returns +3% and -2% (mean +0.5%, population SD 2.5%), params-b +2% and
// +1% (mean +1.5%, SD 0.5%), cross-set SD of the OOS means 0.5%. They
// are synthetic fixtures only: they show the forms are computable, and
// no threshold value used here is evidence for a value on real data.
// ---------------------------------------------------------------------------

const ILLUSTRATIVE_SOURCE = 'illustrative test value — not evidence (synthetic fixture)';

function threshold(value: number): WalkForwardStabilityThresholdValue {
    return { value, sourceDescription: ILLUSTRATIVE_SOURCE };
}

function summary(
    mean: number | null,
    standardDeviation: number | null,
    availableCount = 2,
    unavailableCount = 0,
): WalkForwardMetricSummary {
    const values = mean === null ? [] : [mean];
    return {
        availableCount,
        unavailableCount,
        mean,
        standardDeviation,
        minimum: values.length === 0 ? null : Math.min(...values),
        maximum: values.length === 0 ? null : Math.max(...values),
        range: null,
        unavailableReason:
            mean === null
                ? 'No window reported an available value for this metric.'
                : standardDeviation === null
                  ? 'Fewer than two windows reported an available value, so dispersion is unavailable.'
                  : null,
    };
}

function aggregate(
    parameterSetId: string,
    kind: 'in-sample' | 'out-of-sample',
    totalReturn: WalkForwardMetricSummary,
    maxDrawdown: WalkForwardMetricSummary,
): WalkForwardKindAggregate {
    return {
        parameterSetId,
        kind,
        windowCount: 2,
        totalReturn,
        maxDrawdown,
        xirr: summary(null, null, 0, 2),
    };
}

function syntheticEvaluation(): WalkForwardEvaluationResult {
    return {
        evaluationId: 'eval-synthetic',
        evaluationDigest: 'd'.repeat(64),
        engineVersion: 'simulation-v2-next-bar-open',
        executionTiming: 'next-bar-open',
        executionTimingLimitation: 'synthetic',
        baseConfigurationId: 'run-1',
        recordedAtCutoff: '2026-01-20T00:00:00.000Z',
        datasetVersions: [],
        universe: { id: 'universe-1', version: 1 },
        calendar: { id: 'calendar-1', version: 1 },
        windows: [],
        parameterSetIds: ['params-a', 'params-b'],
        results: [],
        aggregates: [
            aggregate('params-a', 'out-of-sample', summary(0.005, 0.025), summary(-0.0149, 0.0149)),
            aggregate('params-b', 'out-of-sample', summary(0.015, 0.005), summary(-0.01, 0.004)),
            aggregate(
                'params-a',
                'in-sample',
                summary(-0.01, null, 1, 0),
                summary(-0.02, null, 1, 0),
            ),
            aggregate(
                'params-b',
                'in-sample',
                summary(0.01, null, 1, 0),
                summary(-0.005, null, 1, 0),
            ),
        ],
        parameterStability: {
            evaluatedParameterSetCount: 2,
            outOfSampleMeanTotalReturn: summary(0.01, 0.005),
            outOfSampleMeanMaxDrawdown: summary(-0.01245, 0.00245),
            unavailableReason: null,
        },
        survivorshipBiasStatement: 'synthetic',
        corporateActionLimitation: 'synthetic',
        corporateActionAdjustments: { splitRestatement: false, dividendCashCredit: false },
        corporateActionAdjustmentLimitation: 'synthetic',
        noOptimisationStatement: 'synthetic',
        limitations: [],
    } as WalkForwardEvaluationResult;
}

describe('assessWalkForwardStability', () => {
    it('judges each form independently from the out-of-sample aggregates', () => {
        const assessment = assessWalkForwardStability({
            evaluation: syntheticEvaluation(),
            thresholds: {
                returnFloor: threshold(0),
                dispersionCap: threshold(0.01),
                drawdownCap: threshold(-0.02),
                crossSetDispersionCap: threshold(0.01),
            },
            minimumOutOfSampleValues: 2,
        });

        expect(assessment.evaluationId).toBe('eval-synthetic');
        expect(assessment.breachedCount).toBe(1);
        expect(assessment.unjudgeableCount).toBe(0);
        const byKey = new Map(
            assessment.verdicts.map((verdict) => [
                `${verdict.parameterSetId ?? 'evaluation'}::${verdict.form}`,
                verdict,
            ]),
        );
        // T-1 floor 0: both means are positive, neither breaches.
        expect(byKey.get('params-a::return-floor')?.breached).toBe(false);
        expect(byKey.get('params-b::return-floor')?.breached).toBe(false);
        // T-2 cap 1%: params-a SD 2.5% breaches; params-b SD 0.5% does not.
        expect(byKey.get('params-a::dispersion-cap')?.breached).toBe(true);
        expect(byKey.get('params-a::dispersion-cap')?.observedValue).toBeCloseTo(0.025);
        expect(byKey.get('params-b::dispersion-cap')?.breached).toBe(false);
        // T-3 cap -2%: neither mean drawdown is worse than -2%.
        expect(byKey.get('params-a::drawdown-cap')?.breached).toBe(false);
        expect(byKey.get('params-b::drawdown-cap')?.breached).toBe(false);
        // T-4 cap 1%: cross-set SD 0.5% does not breach.
        expect(byKey.get('evaluation::cross-set-dispersion-cap')?.breached).toBe(false);
        expect(byKey.get('evaluation::cross-set-dispersion-cap')?.parameterSetId).toBeNull();
        // Every verdict echoes the threshold source; the statement is flag-only.
        for (const verdict of assessment.verdicts) {
            expect(verdict.threshold.sourceDescription).toBe(ILLUSTRATIVE_SOURCE);
            expect(verdict.judged).toBe(true);
        }
        expect(assessment.statement).toMatch(/flag-only/i);
        expect(assessment.statement).toMatch(/selects, recommends, excludes or rejects nothing/i);
        expect(assessment.statement).toMatch(/endorses no threshold value/i);
    });

    it('flags a set below a return floor and a set worse than a drawdown cap', () => {
        const assessment = assessWalkForwardStability({
            evaluation: syntheticEvaluation(),
            thresholds: {
                returnFloor: threshold(0.01),
                drawdownCap: threshold(-0.01),
            },
            minimumOutOfSampleValues: 2,
        });
        const byKey = new Map(
            assessment.verdicts.map((verdict) => [
                `${verdict.parameterSetId ?? 'evaluation'}::${verdict.form}`,
                verdict,
            ]),
        );
        // Floor 1%: params-a mean +0.5% breaches; params-b mean +1.5% does not.
        expect(byKey.get('params-a::return-floor')?.breached).toBe(true);
        expect(byKey.get('params-b::return-floor')?.breached).toBe(false);
        // Cap -1%: params-a mean drawdown -1.49% breaches; params-b -1% does not (equal is not worse).
        expect(byKey.get('params-a::drawdown-cap')?.breached).toBe(true);
        expect(byKey.get('params-b::drawdown-cap')?.breached).toBe(false);
        expect(assessment.verdicts).toHaveLength(4);
    });

    it('flags the evaluation when the cross-set dispersion exceeds the cap', () => {
        const assessment = assessWalkForwardStability({
            evaluation: syntheticEvaluation(),
            thresholds: { crossSetDispersionCap: threshold(0.004) },
            minimumOutOfSampleValues: 2,
        });
        expect(assessment.verdicts).toHaveLength(1);
        expect(assessment.verdicts[0]?.breached).toBe(true);
        expect(assessment.verdicts[0]?.observedValue).toBeCloseTo(0.005);
        expect(assessment.breachedCount).toBe(1);
    });

    it('reports sets below the minimum as unjudgeable, never as passing', () => {
        const evaluation = syntheticEvaluation();
        const thin = {
            ...evaluation,
            aggregates: evaluation.aggregates.map((item) =>
                item.parameterSetId === 'params-a' && item.kind === 'out-of-sample'
                    ? aggregate(
                          'params-a',
                          'out-of-sample',
                          summary(0.03, null, 1, 1),
                          summary(-0.02, null, 1, 1),
                      )
                    : item,
            ),
        } as WalkForwardEvaluationResult;
        const assessment = assessWalkForwardStability({
            evaluation: thin,
            thresholds: { returnFloor: threshold(0), dispersionCap: threshold(0.01) },
            minimumOutOfSampleValues: 2,
        });
        const paramsA = assessment.verdicts.filter(
            (verdict) => verdict.parameterSetId === 'params-a',
        );
        expect(paramsA).toHaveLength(2);
        for (const verdict of paramsA) {
            expect(verdict.judged).toBe(false);
            expect(verdict.breached).toBeNull();
            expect(verdict.reason).toMatch(/unjudgeable, not a pass/i);
        }
        expect(assessment.unjudgeableCount).toBe(2);
        expect(assessment.breachedCount).toBe(0);
    });

    it('reports a missing aggregate statistic as unjudgeable with the aggregate reason', () => {
        const evaluation = syntheticEvaluation();
        const missing = {
            ...evaluation,
            aggregates: evaluation.aggregates.map((item) =>
                item.parameterSetId === 'params-b' && item.kind === 'out-of-sample'
                    ? aggregate(
                          'params-b',
                          'out-of-sample',
                          summary(null, null, 0, 2),
                          summary(-0.01, 0.004),
                      )
                    : item,
            ),
        } as WalkForwardEvaluationResult;
        const assessment = assessWalkForwardStability({
            evaluation: missing,
            thresholds: { returnFloor: threshold(0), dispersionCap: threshold(0.01) },
            minimumOutOfSampleValues: 2,
        });
        const paramsB = assessment.verdicts.filter(
            (verdict) => verdict.parameterSetId === 'params-b',
        );
        for (const verdict of paramsB) {
            expect(verdict.judged).toBe(false);
            expect(verdict.breached).toBeNull();
            expect(verdict.reason).toMatch(/no available mean/i);
        }
    });

    it('reports a single-set evaluation as unjudgeable for the cross-set form', () => {
        const evaluation = {
            ...syntheticEvaluation(),
            parameterSetIds: ['params-a'],
            aggregates: syntheticEvaluation().aggregates.filter(
                (item) => item.parameterSetId === 'params-a',
            ),
            parameterStability: {
                evaluatedParameterSetCount: 1,
                outOfSampleMeanTotalReturn: null,
                outOfSampleMeanMaxDrawdown: null,
                unavailableReason:
                    'Parameter stability across candidate sets requires at least two parameter sets; only 1 was supplied.',
            },
        } as WalkForwardEvaluationResult;
        const assessment = assessWalkForwardStability({
            evaluation,
            thresholds: { crossSetDispersionCap: threshold(0.01) },
            minimumOutOfSampleValues: 2,
        });
        expect(assessment.verdicts).toHaveLength(1);
        expect(assessment.verdicts[0]?.judged).toBe(false);
        expect(assessment.verdicts[0]?.reason).toMatch(/at least two parameter sets/i);
    });

    it('rejects missing thresholds, unsourced values, wrong-sign caps and a minimum below two', () => {
        const evaluation = syntheticEvaluation();
        expect(() =>
            assessWalkForwardStability({
                evaluation,
                thresholds: {},
                minimumOutOfSampleValues: 2,
            }),
        ).toThrow(/at least one threshold form/);
        expect(() =>
            assessWalkForwardStability({
                evaluation,
                thresholds: { returnFloor: { value: 0, sourceDescription: '  ' } },
                minimumOutOfSampleValues: 2,
            }),
        ).toThrow(/must name its source/);
        expect(() =>
            assessWalkForwardStability({
                evaluation,
                thresholds: { drawdownCap: threshold(0.01) },
                minimumOutOfSampleValues: 2,
            }),
        ).toThrow(/zero or negative/);
        expect(() =>
            assessWalkForwardStability({
                evaluation,
                thresholds: { dispersionCap: threshold(-0.01) },
                minimumOutOfSampleValues: 2,
            }),
        ).toThrow(/greater than or equal to zero/);
        expect(() =>
            assessWalkForwardStability({
                evaluation,
                thresholds: { returnFloor: threshold(0) },
                minimumOutOfSampleValues: 1,
            }),
        ).toThrow(/at least 2/);
    });
});

// ---------------------------------------------------------------------------
// Wiring: the assessment runs inside runWalkForwardEvaluation() over the
// same synthetic fixtures the proposal §4 works from (copied from
// walk-forward.test.ts). Block 2 OOS returns are +3% for params-a and +2%
// for params-b; block 3 are -2% and +1%.
// ---------------------------------------------------------------------------

const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);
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

const windows: readonly WalkForwardWindow[] = [
    {
        id: 'window-is',
        kind: 'in-sample',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        decisionTimes: DECISION.slice(0, 4),
    },
    {
        id: 'window-oos-1',
        kind: 'out-of-sample',
        startAt: '2026-01-05T00:00:00.000Z',
        endAt: '2026-01-08T23:59:59.000Z',
        decisionTimes: DECISION.slice(4, 8),
    },
    {
        id: 'window-oos-2',
        kind: 'out-of-sample',
        startAt: '2026-01-09T00:00:00.000Z',
        endAt: '2026-01-12T23:59:59.000Z',
        decisionTimes: DECISION.slice(8, 12),
    },
];

function scriptedStrategy(
    script: Readonly<Record<string, readonly SimulationOrderIntent[]>>,
    parametersDigestValue: string,
): SimulationStrategy {
    return {
        id: 'strategy-1',
        version: '1.0.0',
        implementationDigest: implDigest,
        parametersDigest: parametersDigestValue,
        evaluate: (view) => script[view.decisionAt] ?? [],
    };
}

function strategyA(): SimulationStrategy {
    const script: Record<string, readonly SimulationOrderIntent[]> = {};
    for (const offset of [0, 4, 8] as const) {
        const first = DECISION[offset];
        const third = DECISION[offset + 2];
        if (first !== undefined && third !== undefined) {
            script[first] = [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }];
            script[third] = [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }];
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
            script[first] = [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }];
            script[second] = [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }];
        }
    }
    return scriptedStrategy(script, otherDigest);
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const,
};

function evaluate(
    overrides: Partial<WalkForwardEvaluationInput> = {},
): WalkForwardEvaluationResult {
    return runWalkForwardEvaluation({
        evaluationId: 'eval-1',
        baseConfiguration: configuration(),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        windows,
        parameterSets: [
            { id: 'params-a', strategy: strategyA() },
            { id: 'params-b', strategy: strategyB() },
        ],
        executionAssumptions: zeroAssumptions,
        ...overrides,
    });
}

describe('runWalkForwardEvaluation with a stability request', () => {
    it('attaches a flag-only assessment computed from the real aggregates without changing the digest', () => {
        const plain = evaluate();
        const assessed = evaluate({
            stability: {
                thresholds: {
                    returnFloor: threshold(0),
                    dispersionCap: threshold(0.01),
                    drawdownCap: threshold(-0.01),
                    crossSetDispersionCap: threshold(0.01),
                },
                minimumOutOfSampleValues: 2,
            },
        });

        expect(plain.stabilityAssessment).toBeUndefined();
        // The assessment does not enter the evaluation digest.
        expect(assessed.evaluationDigest).toBe(plain.evaluationDigest);
        expect(assessed.aggregates).toEqual(plain.aggregates);
        const assessment = assessed.stabilityAssessment;
        expect(assessment).toBeDefined();
        expect(assessment?.evaluationId).toBe('eval-1');
        const byKey = new Map(
            (assessment?.verdicts ?? []).map((verdict) => [
                `${verdict.parameterSetId ?? 'evaluation'}::${verdict.form}`,
                verdict,
            ]),
        );
        // Proposal §4 figures, recomputed by the real evaluation: params-a
        // OOS mean +0.5% (no floor breach at 0), SD 2.5% (breaches the 1%
        // cap), mean drawdown about -1.49% (breaches the -1% cap);
        // params-b OOS mean +1.5%, SD 0.5% (neither breaches).
        expect(byKey.get('params-a::return-floor')?.breached).toBe(false);
        expect(byKey.get('params-a::dispersion-cap')?.breached).toBe(true);
        expect(byKey.get('params-a::drawdown-cap')?.breached).toBe(true);
        expect(byKey.get('params-b::return-floor')?.breached).toBe(false);
        expect(byKey.get('params-b::dispersion-cap')?.breached).toBe(false);
        expect(byKey.get('params-b::drawdown-cap')?.breached).toBe(false);
        // Cross-set SD 0.5% is within the 1% cap.
        expect(byKey.get('evaluation::cross-set-dispersion-cap')?.breached).toBe(false);
        expect(assessment?.breachedCount).toBe(2);
        expect(assessment?.unjudgeableCount).toBe(0);
        expect(assessment?.statement).toMatch(/flag-only/i);
        // The stability limitation replaces the "no threshold is defined"
        // line only when an assessment was requested.
        expect(assessed.limitations.join(' ')).toMatch(/flag-only descriptive assessment/i);
        expect(plain.limitations.join(' ')).toMatch(/No stability threshold is defined/i);
        expect(assessed.noOptimisationStatement).toBe(plain.noOptimisationStatement);
    });

    it('rejects a malformed stability request before running any window', () => {
        expect(() =>
            evaluate({
                stability: {
                    thresholds: {},
                    minimumOutOfSampleValues: 2,
                },
            }),
        ).toThrow(/at least one threshold form/);
        expect(() =>
            evaluate({
                stability: {
                    thresholds: { returnFloor: threshold(0) },
                    minimumOutOfSampleValues: 1,
                },
            }),
        ).toThrow(/at least 2/);
    });
});

describe('stability audit probes (fail-closed on malformed aggregates)', () => {
    it('reports a non-finite mean unjudgeable, never passing', () => {
        const evaluation = syntheticEvaluation();
        const aggregates = evaluation.aggregates.map((item) =>
            item.parameterSetId === 'params-a' && item.kind === 'out-of-sample'
                ? { ...item, totalReturn: summary(Number.NaN, Number.NaN) }
                : item);
        const assessment = assessWalkForwardStability({
            evaluation: { ...evaluation, aggregates },
            thresholds: { returnFloor: threshold(0), dispersionCap: threshold(0.01) },
            minimumOutOfSampleValues: 2,
        });
        const verdicts = assessment.verdicts.filter((v) => v.parameterSetId === 'params-a');
        expect(verdicts).toHaveLength(2);
        expect(verdicts.every((v) => !v.judged && v.breached === null)).toBe(true);
    });

    it('rejects duplicate parameter-set ids and unknown threshold forms', () => {
        const evaluation = syntheticEvaluation();
        expect(() => assessWalkForwardStability({
            evaluation: { ...evaluation, parameterSetIds: ['params-a', 'params-a'] },
            thresholds: { returnFloor: threshold(0) },
            minimumOutOfSampleValues: 2,
        })).toThrow(/unique|twice/i);
        expect(() => assessWalkForwardStability({
            evaluation,
            thresholds: { returnFloor: threshold(0), returnfloor: threshold(0) } as never,
            minimumOutOfSampleValues: 2,
        })).toThrow(/unknown/i);
    });

    it('cross-set form is unjudgeable when a set is below the minimum values', () => {
        const evaluation = syntheticEvaluation();
        const aggregates = evaluation.aggregates.map((item) =>
            item.kind === 'out-of-sample'
                ? { ...item, totalReturn: { ...item.totalReturn, availableCount: 2 } }
                : item);
        const assessment = assessWalkForwardStability({
            evaluation: { ...evaluation, aggregates },
            thresholds: { crossSetDispersionCap: threshold(0.01) },
            minimumOutOfSampleValues: 5,
        });
        expect(assessment.verdicts).toHaveLength(1);
        expect(assessment.verdicts[0]?.judged).toBe(false);
        expect(assessment.verdicts[0]?.breached).toBeNull();
    });
});
