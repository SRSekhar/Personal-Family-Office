import { describe, expect, it } from 'vitest';

import type {
    WalkForwardEvaluationResult,
    WalkForwardKindAggregate,
    WalkForwardMetricSummary,
    WalkForwardWindowKind,
} from '../src/walk-forward.js';
import type { WalkForwardRankingMetric } from '../src/walk-forward-ranking.js';
import { rankWalkForwardParameterSets } from '../src/walk-forward-ranking.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The aggregates below reuse the walk-forward fixture numbers from
// `walk-forward.test.ts` (tests 3-4): set A out-of-sample mean total
// return +0.5% with population SD 2.5%, set B +1.5% with SD 0.5% —
// synthetic values, used here only to exercise ordering, ties and
// unavailability, never as evidence for any threshold or selection.
const digest = 'a'.repeat(64);

function metricSummary(mean: number | null): WalkForwardMetricSummary {
    if (mean === null) {
        return {
            availableCount: 0,
            unavailableCount: 2,
            mean: null,
            standardDeviation: null,
            minimum: null,
            maximum: null,
            range: null,
            unavailableReason:
                'No window reported an available value for this metric, so no mean or dispersion can be computed.',
        };
    }
    return {
        availableCount: 2,
        unavailableCount: 0,
        mean,
        standardDeviation: null,
        minimum: mean,
        maximum: mean,
        range: 0,
        unavailableReason: null,
    };
}

function aggregate(
    parameterSetId: string,
    kind: WalkForwardWindowKind,
    means: Partial<Record<WalkForwardRankingMetric, number | null>>,
): WalkForwardKindAggregate {
    return {
        parameterSetId,
        kind,
        windowCount: 2,
        totalReturn: metricSummary(means.totalReturn ?? null),
        maxDrawdown: metricSummary(means.maxDrawdown ?? null),
        xirr: metricSummary(means.xirr ?? null),
        cagr: metricSummary(means.cagr ?? null),
    };
}

function evaluationResult(
    parameterSetIds: readonly string[],
    aggregates: readonly WalkForwardKindAggregate[],
): WalkForwardEvaluationResult {
    return {
        evaluationId: 'eval-1',
        evaluationDigest: digest,
        engineVersion: 'simulation-v2-next-bar-open',
        executionTiming: 'next-bar-open',
        executionTimingLimitation: 'Synthetic fixture limitation.',
        baseConfigurationId: 'run-1',
        recordedAtCutoff: '2026-01-20T00:00:00.000Z',
        datasetVersions: [],
        universe: { id: 'universe-1', version: 1 },
        calendar: { id: 'calendar-1', version: 1 },
        windows: [],
        parameterSetIds: [...parameterSetIds],
        results: [],
        aggregates: [...aggregates],
        parameterStability: {
            evaluatedParameterSetCount: parameterSetIds.length,
            outOfSampleMeanTotalReturn: null,
            outOfSampleMeanMaxDrawdown: null,
            unavailableReason: 'Synthetic fixture: stability not computed.',
        },
        survivorshipBiasStatement: 'Synthetic fixture statement.',
        corporateActionLimitation: 'Synthetic fixture limitation.',
        corporateActionAdjustments: {
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false,
        },
        corporateActionAdjustmentLimitation: 'Synthetic fixture limitation.',
        noOptimisationStatement: 'Synthetic fixture statement.',
        limitations: [],
    };
}

describe('descriptive walk-forward parameter-set ranking', () => {
    it('orders sets by out-of-sample mean total return, higher first', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 }),
                    aggregate('params-b', 'out-of-sample', { totalReturn: 0.015 }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(ranking.evaluationId).toBe('eval-1');
        expect(ranking.kind).toBe('out-of-sample');
        expect(ranking.metric).toBe('totalReturn');
        expect(ranking.direction).toBe('higher-is-better');
        expect(ranking.ranked).toHaveLength(2);
        expect(ranking.ranked[0]).toMatchObject({
            rank: 1,
            parameterSetId: 'params-b',
            metricValue: 0.015,
            windowCount: 2,
            availableCount: 2,
            unavailableCount: 0,
        });
        expect(ranking.ranked[1]).toMatchObject({
            rank: 2,
            parameterSetId: 'params-a',
            metricValue: 0.005,
        });
        expect(ranking.unranked).toHaveLength(0);
        expect(ranking.statement).toMatch(/descriptive ranking/i);
        expect(ranking.statement).toMatch(/selects, recommends or endorses no parameter set/i);
        expect(ranking.statement).toMatch(/not a stability verdict/i);
    });

    it('orders by maximum drawdown, lower first, and by XIRR, higher first', () => {
        const evaluation = evaluationResult(
            ['params-a', 'params-b'],
            [
                aggregate('params-a', 'out-of-sample', { maxDrawdown: -0.02, xirr: 0.03 }),
                aggregate('params-b', 'out-of-sample', { maxDrawdown: -0.005, xirr: 0.01 }),
            ],
        );
        const byDrawdown = rankWalkForwardParameterSets({
            evaluation,
            kind: 'out-of-sample',
            metric: 'maxDrawdown',
            direction: 'lower-is-better',
        });
        expect(byDrawdown.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-a',
            'params-b',
        ]);
        expect(byDrawdown.ranked[0]?.metricValue).toBe(-0.02);
        const byXirr = rankWalkForwardParameterSets({
            evaluation,
            kind: 'out-of-sample',
            metric: 'xirr',
            direction: 'higher-is-better',
        });
        expect(byXirr.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-a',
            'params-b',
        ]);
        expect(byXirr.ranked[0]?.metricValue).toBe(0.03);
    });

    it('orders by CAGR, higher first, using the same descriptive statement', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { cagr: 0.04 }),
                    aggregate('params-b', 'out-of-sample', { cagr: 0.12 }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'cagr',
            direction: 'higher-is-better',
        });
        expect(ranking.metric).toBe('cagr');
        expect(ranking.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-b',
            'params-a',
        ]);
        expect(ranking.ranked[0]?.metricValue).toBe(0.12);
        expect(ranking.statement).toMatch(/selects, recommends or endorses no parameter set/i);
    });

    it('breaks ties deterministically by parameter-set id', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-b', 'params-a'],
                [
                    aggregate('params-b', 'out-of-sample', { totalReturn: 0.01 }),
                    aggregate('params-a', 'out-of-sample', { totalReturn: 0.01 }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        // Equal metric values: the alphabetically first id ranks first,
        // so no two sets share a rank and the order is deterministic
        // regardless of the order the sets were supplied in.
        expect(ranking.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-a',
            'params-b',
        ]);
        expect(ranking.ranked.map((entry) => entry.rank)).toEqual([1, 2]);
        const reversed = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { totalReturn: 0.01 }),
                    aggregate('params-b', 'out-of-sample', { totalReturn: 0.01 }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(reversed).toEqual(ranking);
    });

    it('ranks in-sample and out-of-sample aggregates separately', () => {
        const evaluation = evaluationResult(
            ['params-a', 'params-b'],
            [
                aggregate('params-a', 'in-sample', { totalReturn: -0.01 }),
                aggregate('params-b', 'in-sample', { totalReturn: 0.01 }),
                aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 }),
                aggregate('params-b', 'out-of-sample', { totalReturn: 0.015 }),
            ],
        );
        const inSample = rankWalkForwardParameterSets({
            evaluation,
            kind: 'in-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(inSample.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-b',
            'params-a',
        ]);
        expect(inSample.ranked[0]?.metricValue).toBe(0.01);
        const outOfSample = rankWalkForwardParameterSets({
            evaluation,
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(outOfSample.ranked.map((entry) => entry.parameterSetId)).toEqual([
            'params-b',
            'params-a',
        ]);
        expect(outOfSample.ranked[0]?.metricValue).toBe(0.015);
    });

    it('leaves a set with an unavailable metric unranked, with its reason', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 }),
                    aggregate('params-b', 'out-of-sample', { totalReturn: null }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(ranking.ranked).toHaveLength(1);
        expect(ranking.ranked[0]).toMatchObject({ rank: 1, parameterSetId: 'params-a' });
        expect(ranking.unranked).toHaveLength(1);
        expect(ranking.unranked[0]?.parameterSetId).toBe('params-b');
        expect(ranking.unranked[0]?.reason).toMatch(
            /no available out-of-sample mean total return/i,
        );
        expect(ranking.statement).toMatch(/1 set\(s\) could not be ranked/i);
    });

    it('leaves a set with no aggregate for the kind unranked, with its reason', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 })],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(ranking.ranked.map((entry) => entry.parameterSetId)).toEqual(['params-a']);
        expect(ranking.unranked).toHaveLength(1);
        expect(ranking.unranked[0]?.parameterSetId).toBe('params-b');
        expect(ranking.unranked[0]?.reason).toMatch(/no out-of-sample aggregate/i);
    });

    it('returns an empty ranking with reasons when no set can be ranked', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { totalReturn: null }),
                    aggregate('params-b', 'out-of-sample', { totalReturn: null }),
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(ranking.ranked).toHaveLength(0);
        expect(ranking.unranked).toHaveLength(2);
        expect(ranking.statement).toMatch(/no parameter set could be ranked/i);
        expect(ranking.statement).toMatch(/selects, recommends or endorses no parameter set/i);
    });

    it('treats a non-finite mean as unranked instead of ordering on it', () => {
        const ranking = rankWalkForwardParameterSets({
            evaluation: evaluationResult(
                ['params-a', 'params-b'],
                [
                    aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 }),
                    {
                        ...aggregate('params-b', 'out-of-sample', { totalReturn: 0.015 }),
                        totalReturn: {
                            availableCount: 2,
                            unavailableCount: 0,
                            mean: Number.NaN,
                            standardDeviation: null,
                            minimum: Number.NaN,
                            maximum: Number.NaN,
                            range: 0,
                            unavailableReason: null,
                        },
                    },
                ],
            ),
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(ranking.ranked.map((entry) => entry.parameterSetId)).toEqual(['params-a']);
        expect(ranking.unranked[0]?.parameterSetId).toBe('params-b');
        expect(ranking.unranked[0]?.reason).toMatch(/non-finite/i);
    });

    it('rejects malformed ranking requests instead of guessing', () => {
        const evaluation = evaluationResult(
            ['params-a'],
            [aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 })],
        );
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation,
                kind: 'out-of-sample',
                metric: 'sharpe' as WalkForwardRankingMetric,
                direction: 'higher-is-better',
            }),
        ).toThrow(/metric must be one of totalReturn, maxDrawdown, xirr or cagr/i);
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation,
                kind: 'out-of-sample',
                metric: 'totalReturn',
                direction: 'lower-is-better',
            }),
        ).not.toThrow();
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation,
                kind: 'out-of-sample',
                metric: 'totalReturn',
                direction: 'best-first' as 'higher-is-better',
            }),
        ).toThrow(/direction must be/i);
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation,
                kind: 'all' as WalkForwardWindowKind,
                metric: 'totalReturn',
                direction: 'higher-is-better',
            }),
        ).toThrow(/kind must be/i);
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation: null as unknown as WalkForwardEvaluationResult,
                kind: 'out-of-sample',
                metric: 'totalReturn',
                direction: 'higher-is-better',
            }),
        ).toThrow(/evaluation result object/i);
        expect(() =>
            rankWalkForwardParameterSets({
                evaluation: evaluationResult(
                    ['params-a', 'params-a'],
                    [aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 })],
                ),
                kind: 'out-of-sample',
                metric: 'totalReturn',
                direction: 'higher-is-better',
            }),
        ).toThrow(/must be unique/i);
    });

    it('is deterministic and does not mutate the evaluation', () => {
        const evaluation = evaluationResult(
            ['params-a', 'params-b'],
            [
                aggregate('params-a', 'out-of-sample', { totalReturn: 0.005 }),
                aggregate('params-b', 'out-of-sample', { totalReturn: 0.015 }),
            ],
        );
        const before = JSON.stringify(evaluation);
        const first = rankWalkForwardParameterSets({
            evaluation,
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        const second = rankWalkForwardParameterSets({
            evaluation,
            kind: 'out-of-sample',
            metric: 'totalReturn',
            direction: 'higher-is-better',
        });
        expect(second).toEqual(first);
        expect(JSON.stringify(evaluation)).toBe(before);
    });
});
