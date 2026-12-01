import type {
    WalkForwardEvaluationResult,
    WalkForwardMetricSummary,
    WalkForwardWindowKind,
} from './walk-forward.js';

/**
 * Descriptive walk-forward parameter-set ranking (cycle 5, 24h mission
 * market-data/AI) — groundwork only, advisory, no live provider.
 *
 * `rankWalkForwardParameterSets()` orders already-computed per-kind
 * aggregates from a finished `WalkForwardEvaluationResult`. It computes
 * nothing new about the market: for each candidate parameter set it reads
 * the aggregate mean of one metric, for one window kind, and sorts the
 * sets by that mean. That is all it does.
 *
 * The caller supplies everything that could be a judgement:
 *
 * - `metric` — which of the three walk-forward metrics to order by
 *   (`totalReturn`, `maxDrawdown` or `xirr`). There is no default metric:
 *   the module does not know which metric matters for a decision, and it
 *   does not guess.
 * - `direction` — whether a higher value or a lower value orders first
 *   (`higher-is-better` or `lower-is-better`). There is no default
 *   direction either: the module does not know that a higher total return
 *   is better than a lower one, or that a lower drawdown is better than a
 *   higher one. The caller states the direction; the module applies it.
 * - `kind` — which window kind's aggregates to rank (`in-sample` or
 *   `out-of-sample`). In-sample and out-of-sample aggregates are never
 *   mixed: a ranking over in-sample means is not out-of-sample evidence,
 *   and the result says which kind it ranked.
 *
 * The ranking is descriptive, not a recommendation. It selects, recommends
 * or endorses no parameter set, and it is not a stability verdict: no
 * stability threshold is defined anywhere in this module (see the
 * threshold proposal in
 * `docs/architecture/WALK-FORWARD-STABILITY-THRESHOLD-PROPOSAL.md`, status
 * Proposed, not approved). A set that ranks first on the caller-chosen
 * metric may still be unstable, may still have lost money out of sample
 * on another metric, and must still be chosen by an explicit owner
 * decision. Every ranking carries that statement.
 *
 * Determinism and fail-closed behaviour:
 *
 * - Ties on the metric are broken by parameter-set id (code-unit order),
 *   so the order is total and deterministic: no two sets share a rank and
 *   the same inputs always produce the same ranking.
 * - A set whose aggregate mean for the chosen metric is unavailable
 *   (`null`, non-finite, or no aggregate at all for the kind) is not
 *   ranked: it is listed in `unranked` with the reason the aggregate
 *   itself reports (or a constructed reason when there is no aggregate).
 *   An unavailable metric never becomes a zero, a rank or a guess.
 * - A ranking with no rankable set is still returned — with an empty
 *   `ranked` list, every set in `unranked` with its reason, and a
 *   statement that says so. It is never presented as a ranking of nothing.
 * - Malformed input (unknown metric, direction or kind, a non-object
 *   evaluation, duplicate parameter-set ids, an aggregate for an unknown
 *   set) throws `RangeError` before any ranking is produced.
 *
 * The ranking is computed over the evaluation's aggregates, never over
 * individual window results and never over the simulator: it cannot change
 * a window result, a metric or an aggregate, and it does not enter the
 * evaluation digest, which names the evaluation definition (windows,
 * parameter sets, base configuration, assumptions, dataset versions), not
 * this derived view of its aggregates.
 */

/** One of the four metrics a walk-forward evaluation reports per window. */
export type WalkForwardRankingMetric = 'totalReturn' | 'maxDrawdown' | 'xirr' | 'cagr';

/** Which end of the chosen metric orders first. Supplied by the caller; no default. */
export type WalkForwardRankingDirection = 'higher-is-better' | 'lower-is-better';

/** Caller-supplied request for the optional descriptive ranking step. No field has a default. */
export interface WalkForwardParameterRankingRequest {
    /** Which window kind's aggregates to rank. In-sample and out-of-sample are never mixed. */
    readonly kind: WalkForwardWindowKind;
    /** Which aggregate metric to order by. No default: the caller must choose. */
    readonly metric: WalkForwardRankingMetric;
    /** Which end of the metric orders first. No default: the caller must choose. */
    readonly direction: WalkForwardRankingDirection;
}

export interface RankWalkForwardParameterSetsInput extends WalkForwardParameterRankingRequest {
    /** A finished walk-forward evaluation result; its aggregates are ranked, never recomputed. */
    readonly evaluation: WalkForwardEvaluationResult;
}

/** One parameter set placed in the descriptive order. */
export interface WalkForwardRankedParameterSet {
    /** 1-based position in the descriptive order. Ties on the metric are broken by parameter-set id, so no two sets share a rank. */
    readonly rank: number;
    readonly parameterSetId: string;
    /** The aggregate mean of the chosen metric for the chosen kind. Always finite. */
    readonly metricValue: number;
    /** Windows of the chosen kind evaluated for this set. */
    readonly windowCount: number;
    /** Windows that reported an available value for the chosen metric. */
    readonly availableCount: number;
    /** Windows that reported the chosen metric unavailable. */
    readonly unavailableCount: number;
}

/** One parameter set that could not be ranked, with its reason. */
export interface WalkForwardUnrankedParameterSet {
    readonly parameterSetId: string;
    /** Why this set has no rankable value for the chosen metric and kind. */
    readonly reason: string;
}

/** A descriptive ranking of already-computed walk-forward aggregates. */
export interface WalkForwardParameterRanking {
    readonly evaluationId: string;
    readonly kind: WalkForwardWindowKind;
    readonly metric: WalkForwardRankingMetric;
    readonly direction: WalkForwardRankingDirection;
    /** Sets ordered by the chosen metric, best-first under the caller-chosen direction. */
    readonly ranked: readonly WalkForwardRankedParameterSet[];
    /** Sets with no rankable value for the chosen metric and kind, each with its reason. */
    readonly unranked: readonly WalkForwardUnrankedParameterSet[];
    /**
     * Plain-language statement of what this ranking is and is not: a
     * descriptive ordering by the caller-chosen metric only, which
     * selects, recommends or endorses no parameter set and is not a
     * stability verdict.
     */
    readonly statement: string;
}

const RANKING_METRICS: readonly WalkForwardRankingMetric[] = [
    'totalReturn',
    'maxDrawdown',
    'xirr',
    'cagr',
];

function metricSummary(
    aggregate: WalkForwardEvaluationResult['aggregates'][number] | undefined,
    metric: WalkForwardRankingMetric,
): WalkForwardMetricSummary | undefined {
    if (aggregate === undefined) {
        return undefined;
    }
    return aggregate[metric];
}

function metricLabel(metric: WalkForwardRankingMetric): string {
    return metric === 'totalReturn'
        ? 'total return'
        : metric === 'maxDrawdown'
          ? 'maximum drawdown'
          : metric === 'xirr'
            ? 'XIRR'
            : 'CAGR';
}

/**
 * Rank the candidate parameter sets of a finished walk-forward evaluation
 * by the aggregate mean of one caller-chosen metric, for one caller-chosen
 * window kind, in one caller-chosen direction. Pure and deterministic:
 * the same evaluation and request always produce the same ranking, the
 * evaluation is never mutated, and no window is re-run. Sets with no
 * available mean for the metric are listed as unranked with reasons,
 * never ranked on a guessed value.
 */
export function rankWalkForwardParameterSets(
    input: RankWalkForwardParameterSetsInput,
): WalkForwardParameterRanking {
    const evaluation: unknown = input.evaluation;
    if (evaluation === null || typeof evaluation !== 'object' || Array.isArray(evaluation)) {
        throw new RangeError(
            'Walk-forward ranking requires a walk-forward evaluation result object.',
        );
    }
    const kind: unknown = input.kind;
    if (kind !== 'in-sample' && kind !== 'out-of-sample') {
        throw new RangeError("Walk-forward ranking kind must be 'in-sample' or 'out-of-sample'.");
    }
    const metric: unknown = input.metric;
    if (typeof metric !== 'string' || !(RANKING_METRICS as readonly string[]).includes(metric)) {
        throw new RangeError(
            'Walk-forward ranking metric must be one of totalReturn, maxDrawdown, xirr or cagr; no metric is defaulted.',
        );
    }
    const rankingMetric = metric as WalkForwardRankingMetric;
    const direction: unknown = input.direction;
    if (direction !== 'higher-is-better' && direction !== 'lower-is-better') {
        throw new RangeError(
            "Walk-forward ranking direction must be 'higher-is-better' or 'lower-is-better'; no direction is defaulted.",
        );
    }
    const result = evaluation as WalkForwardEvaluationResult;
    if (typeof result.evaluationId !== 'string' || result.evaluationId.trim() === '') {
        throw new RangeError(
            'Walk-forward ranking requires an evaluation with a non-empty evaluation id.',
        );
    }
    // Array.isArray narrows a typed array to any[], so the checks run
    // against unknown-typed copies and the typed originals are used below.
    const parameterSetIdsInput: unknown = result.parameterSetIds;
    if (!Array.isArray(parameterSetIdsInput) || result.parameterSetIds.length === 0) {
        throw new RangeError(
            'Walk-forward ranking requires an evaluation with at least one parameter set.',
        );
    }
    const aggregatesInput: unknown = result.aggregates;
    if (!Array.isArray(aggregatesInput)) {
        throw new RangeError(
            'Walk-forward ranking requires an evaluation with a per-kind aggregates list.',
        );
    }
    const seenParameterSetIds = new Set<string>();
    for (const parameterSetId of result.parameterSetIds) {
        if (typeof parameterSetId !== 'string' || parameterSetId.trim() === '') {
            throw new RangeError(
                'Walk-forward ranking requires every parameter set id to be a non-empty string.',
            );
        }
        if (seenParameterSetIds.has(parameterSetId)) {
            throw new RangeError(
                `Walk-forward ranking cannot rank parameter set ${parameterSetId} twice; parameter set ids must be unique.`,
            );
        }
        seenParameterSetIds.add(parameterSetId);
    }
    for (const aggregate of result.aggregates) {
        // The evaluation is caller-supplied and cast from unknown, so
        // each aggregate is re-checked at runtime through unknown-typed
        // reads (the same pattern `walk-forward.ts` uses for windows).
        const aggregateValue: unknown = aggregate;
        if (
            typeof aggregateValue !== 'object' ||
            aggregateValue === null ||
            typeof (aggregateValue as { parameterSetId?: unknown }).parameterSetId !== 'string' ||
            !seenParameterSetIds.has((aggregateValue as { parameterSetId: string }).parameterSetId)
        ) {
            throw new RangeError(
                'Walk-forward ranking requires every aggregate to belong to a parameter set of the evaluation.',
            );
        }
        const aggregateKind: unknown = (aggregateValue as { kind?: unknown }).kind;
        if (aggregateKind !== 'in-sample' && aggregateKind !== 'out-of-sample') {
            throw new RangeError(
                "Walk-forward ranking requires every aggregate kind to be 'in-sample' or 'out-of-sample'.",
            );
        }
    }
    const aggregateKeys = new Set<string>();
    for (const aggregate of result.aggregates) {
        const key = `${aggregate.parameterSetId}::${aggregate.kind}`;
        if (aggregateKeys.has(key)) {
            throw new RangeError(
                `Walk-forward ranking found duplicate aggregates for parameter set ${aggregate.parameterSetId} (${aggregate.kind}); each set has exactly one aggregate per kind.`,
            );
        }
        aggregateKeys.add(key);
    }

    const label = metricLabel(rankingMetric);
    const ranked: WalkForwardRankedParameterSet[] = [];
    const unranked: WalkForwardUnrankedParameterSet[] = [];
    for (const parameterSetId of result.parameterSetIds) {
        const aggregate = result.aggregates.find(
            (item) => item.parameterSetId === parameterSetId && item.kind === kind,
        );
        if (aggregate === undefined) {
            unranked.push({
                parameterSetId,
                reason:
                    `Parameter set ${parameterSetId} has no ${kind} aggregate in evaluation ${result.evaluationId}, ` +
                    `so no ${kind} mean ${label} exists to rank it by.`,
            });
            continue;
        }
        const summary = metricSummary(aggregate, rankingMetric);
        if (summary === undefined) {
            unranked.push({
                parameterSetId,
                reason:
                    `Parameter set ${parameterSetId} has no ${label} summary in its ${kind} aggregate, ` +
                    'so no value exists to rank it by.',
            });
            continue;
        }
        if (summary.mean === null) {
            unranked.push({
                parameterSetId,
                reason:
                    `Parameter set ${parameterSetId} has no available ${kind} mean ${label} ` +
                    `(available ${String(summary.availableCount)} of ` +
                    `${String(summary.availableCount + summary.unavailableCount)} window(s))` +
                    (summary.unavailableReason === null
                        ? '; no reason was recorded.'
                        : `: ${summary.unavailableReason}`),
            });
            continue;
        }
        if (!Number.isFinite(summary.mean)) {
            unranked.push({
                parameterSetId,
                reason:
                    `Parameter set ${parameterSetId} has a non-finite ${kind} mean ${label} (${String(summary.mean)}), ` +
                    'so it cannot be ordered and is left unranked.',
            });
            continue;
        }
        ranked.push({
            rank: 0,
            parameterSetId,
            metricValue: summary.mean,
            windowCount: aggregate.windowCount,
            availableCount: summary.availableCount,
            unavailableCount: summary.unavailableCount,
        });
    }

    ranked.sort((a, b) => {
        if (a.metricValue !== b.metricValue) {
            return direction === 'higher-is-better'
                ? b.metricValue - a.metricValue
                : a.metricValue - b.metricValue;
        }
        // Deterministic tie-break: equal metric values order by
        // parameter-set id (code-unit order), so the ranking is total —
        // no two sets share a rank — and identical inputs always produce
        // the same order.
        return a.parameterSetId < b.parameterSetId
            ? -1
            : a.parameterSetId > b.parameterSetId
              ? 1
              : 0;
    });
    const ordered: WalkForwardRankedParameterSet[] = ranked.map((entry, index) => ({
        ...entry,
        rank: index + 1,
    }));

    const statement =
        ordered.length === 0
            ? `Descriptive ranking of ${kind} mean ${label} (${direction}) for evaluation ${result.evaluationId}: ` +
              `no parameter set could be ranked — every set is listed as unranked with its reason. ` +
              'This ranking orders already-computed results only; it selects, recommends or endorses no parameter set, ' +
              'and it is not a stability verdict — no stability threshold is defined.'
            : `Descriptive ranking of ${String(ordered.length)} of ${String(result.parameterSetIds.length)} ` +
              `candidate parameter set(s) by ${kind} mean ${label} (${direction}) for evaluation ${result.evaluationId}` +
              (unranked.length > 0
                  ? `; ${String(unranked.length)} set(s) could not be ranked and are listed as unranked with reasons`
                  : '') +
              '. This ranking orders already-computed results only; it selects, recommends or endorses no parameter set, ' +
              'and it is not a stability verdict — no stability threshold is defined.';

    return {
        evaluationId: result.evaluationId,
        kind,
        metric: rankingMetric,
        direction,
        ranked: Object.freeze(ordered),
        unranked: Object.freeze(unranked),
        statement,
    };
}
