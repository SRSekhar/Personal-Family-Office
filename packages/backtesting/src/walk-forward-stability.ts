import type { WalkForwardEvaluationResult, WalkForwardMetricSummary } from './walk-forward.js';

/**
 * Configurable walk-forward stability assessment (Mission 6, analytics).
 *
 * This implements the mechanism proposed in
 * `docs/architecture/WALK-FORWARD-STABILITY-THRESHOLD-PROPOSAL.md` (§3,
 * forms T-1–T-4) — the mechanism only. The proposal's status is still
 * Proposed, not approved, and its decisions D1–D7 are still open: in
 * particular D2 (numeric values) has no owner-approved value anywhere in
 * this repository, and this module defines no default, no recommended
 * value, and no value of its own.
 *
 * Every threshold is supplied by the caller as a value plus a
 * `sourceDescription` naming where the value came from (for example
 * "owner decision 2026-12-01" or "illustrative test value — not evidence").
 * The assessment echoes each threshold's source with its verdict, so a
 * value invented for a test or a discussion can never be mistaken for an
 * approved threshold. A threshold with no stated source is rejected.
 *
 * Semantics are flag-only, as the proposal proposes for D4: a breached
 * threshold flags a parameter set (or, for T-4, the evaluation) for owner
 * review and reports the breach with its figures. It never auto-selects,
 * auto-rejects, auto-excludes, or removes any parameter set or result,
 * and it never changes a window result, a metric, an aggregate, or the
 * evaluation digest. Choosing a parameter set remains an explicit owner
 * decision.
 *
 * Judgement rules (fail-closed):
 *
 * - A form with no supplied threshold is not judged at all: no form is
 *   defaulted and no missing value becomes zero.
 * - A set with fewer available out-of-sample values than
 *   `minimumOutOfSampleValues` is reported unjudgeable with its reason,
 *   never treated as passing. The minimum is caller-supplied (an integer
 *   of at least 2, the code minimum for a standard deviation); there is
 *   no default minimum.
 * - A form whose observed statistic is unavailable (a null mean or null
 *   standard deviation in the aggregate) is reported unjudgeable with
 *   the reason the aggregate itself records, never judged on a guess.
 * - T-1 flags a set when its out-of-sample mean total return is below
 *   the floor. T-2 flags a set when the population standard deviation
 *   of its out-of-sample total returns exceeds the cap. T-3 flags a set
 *   when its out-of-sample mean maximum drawdown is worse (more
 *   negative) than the cap, which must be zero or negative. T-4 flags
 *   the evaluation (not any one set) when the population standard
 *   deviation of the per-set out-of-sample mean total returns exceeds
 *   the cap; it needs at least two parameter sets, otherwise the
 *   evaluation is unjudgeable for that form.
 * - Each form is judged and reported independently: breaches are never
 *   combined into one score, and one form's breach says nothing about
 *   another form.
 *
 * Evidence status: the only evaluations that have ever run in this
 * repository are synthetic fixtures (see the proposal §4). No numeric
 * threshold value in any test, example or document in this repository is
 * evidence for a threshold value on real data, and none is presented as
 * such. A value may only be adopted after the evidence bar in D3 is met.
 */

/** One candidate threshold form, from proposal §3. */
export type WalkForwardStabilityForm =
    'return-floor' | 'dispersion-cap' | 'drawdown-cap' | 'cross-set-dispersion-cap';

/**
 * One caller-supplied threshold value. `sourceDescription` names where
 * the value came from; it is echoed with every verdict so the value's
 * provenance is never separated from the verdict.
 */
export interface WalkForwardStabilityThresholdValue {
    /** The numeric threshold. Sign conventions: a return floor is compared as mean < value; a dispersion cap as SD > value; a drawdown cap (zero or negative) as mean < value. */
    readonly value: number;
    /** Where this value came from, for example "owner decision 2026-12-01" or "illustrative test value — not evidence". Must be non-empty. */
    readonly sourceDescription: string;
}

/** Caller-supplied thresholds. Every form is optional; at least one must be present. No form has a default. */
export interface WalkForwardStabilityThresholds {
    /** T-1: flag a set whose out-of-sample mean total return is below this floor. */
    readonly returnFloor?: WalkForwardStabilityThresholdValue;
    /** T-2: flag a set whose out-of-sample total-return population SD exceeds this cap (must be >= 0). */
    readonly dispersionCap?: WalkForwardStabilityThresholdValue;
    /** T-3: flag a set whose out-of-sample mean maximum drawdown is worse than this cap (must be <= 0). */
    readonly drawdownCap?: WalkForwardStabilityThresholdValue;
    /** T-4: flag the evaluation when the cross-set SD of out-of-sample mean total returns exceeds this cap (must be >= 0). */
    readonly crossSetDispersionCap?: WalkForwardStabilityThresholdValue;
}

export interface WalkForwardStabilityRequest {
    /** Caller-supplied thresholds; at least one form must be present. */
    readonly thresholds: WalkForwardStabilityThresholds;
    /**
     * How many available out-of-sample values a set must have before any
     * form may judge it. Caller-supplied, an integer of at least 2; no
     * default. A set below the minimum is unjudgeable, never passing.
     */
    readonly minimumOutOfSampleValues: number;
}

/** One flag-only verdict for one form. */
export interface WalkForwardStabilityVerdict {
    /** The parameter set judged, or null for the evaluation-level T-4 form. */
    readonly parameterSetId: string | null;
    readonly form: WalkForwardStabilityForm;
    /** The observed statistic, or null when it was unavailable. */
    readonly observedValue: number | null;
    /** The caller-supplied threshold that was applied, with its stated source. */
    readonly threshold: WalkForwardStabilityThresholdValue;
    /** False when the set/evaluation could not be judged for this form; such a verdict is never a pass. */
    readonly judged: boolean;
    /** True when judged and breached, false when judged and not breached, null when unjudgeable. */
    readonly breached: boolean | null;
    /** What was observed and why the verdict is what it is. */
    readonly reason: string;
}

/** A flag-only stability assessment of a finished walk-forward evaluation. */
export interface WalkForwardStabilityAssessment {
    readonly evaluationId: string;
    readonly minimumOutOfSampleValues: number;
    /** One verdict per parameter set per supplied per-set form, plus one evaluation-level verdict when T-4 was supplied. */
    readonly verdicts: readonly WalkForwardStabilityVerdict[];
    readonly breachedCount: number;
    readonly unjudgeableCount: number;
    /** Plain-language statement of what this assessment is and is not. */
    readonly statement: string;
}

const FORM_LABELS: Record<WalkForwardStabilityForm, string> = {
    'return-floor': 'out-of-sample mean total return floor (T-1)',
    'dispersion-cap': 'out-of-sample total-return dispersion cap (T-2)',
    'drawdown-cap': 'out-of-sample mean maximum-drawdown cap (T-3)',
    'cross-set-dispersion-cap':
        'cross-set dispersion cap on out-of-sample mean total returns (T-4)',
};

function validateThresholdValue(
    value: unknown,
    form: WalkForwardStabilityForm,
): WalkForwardStabilityThresholdValue {
    if (typeof value !== 'object' || value === null) {
        throw new RangeError(
            `Walk-forward stability threshold for ${FORM_LABELS[form]} must be an object with a numeric value and a sourceDescription; no threshold is defaulted.`,
        );
    }
    const raw = value as { readonly value?: unknown; readonly sourceDescription?: unknown };
    if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) {
        throw new RangeError(
            `Walk-forward stability threshold for ${FORM_LABELS[form]} must be a finite number.`,
        );
    }
    if (form === 'dispersion-cap' || form === 'cross-set-dispersion-cap') {
        if (raw.value < 0) {
            throw new RangeError(
                `Walk-forward stability threshold for ${FORM_LABELS[form]} must be greater than or equal to zero.`,
            );
        }
    }
    if (form === 'drawdown-cap' && raw.value > 0) {
        throw new RangeError(
            'Walk-forward stability threshold for out-of-sample mean maximum-drawdown cap (T-3) must be zero or negative: a drawdown cap is stated as a worst acceptable mean drawdown.',
        );
    }
    if (typeof raw.sourceDescription !== 'string' || raw.sourceDescription.trim() === '') {
        throw new RangeError(
            `Walk-forward stability threshold for ${FORM_LABELS[form]} must name its source (sourceDescription must be a non-empty string); a threshold value with no stated provenance is never applied.`,
        );
    }
    return { value: raw.value, sourceDescription: raw.sourceDescription };
}

/**
 * Validate a stability request up front (thresholds present, values
 * finite with the right sign, sources named, minimum at least 2). Used
 * by `runWalkForwardEvaluation()` so a malformed request rejects the
 * whole evaluation before any window runs; `assessWalkForwardStability()`
 * validates again when it runs.
 */
export function validateWalkForwardStabilityRequest(request: unknown): WalkForwardStabilityRequest {
    return validateRequest(request);
}

function validateRequest(request: unknown): {
    thresholds: WalkForwardStabilityThresholds;
    minimumOutOfSampleValues: number;
} {
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
        throw new RangeError(
            'Walk-forward stability assessment requires a request object with thresholds.',
        );
    }
    const raw = request as {
        readonly thresholds?: unknown;
        readonly minimumOutOfSampleValues?: unknown;
    };
    if (
        typeof raw.thresholds !== 'object' ||
        raw.thresholds === null ||
        Array.isArray(raw.thresholds)
    ) {
        throw new RangeError(
            'Walk-forward stability assessment requires a thresholds object; no threshold is defaulted.',
        );
    }
    const supplied = raw.thresholds as Record<string, unknown>;
    for (const key of Object.keys(supplied)) {
        if (!['returnFloor', 'dispersionCap', 'drawdownCap', 'crossSetDispersionCap'].includes(key)) {
            throw new RangeError(
                `Walk-forward stability thresholds contain unknown form '${key}'; unknown forms are never silently ignored.`,
            );
        }
    }
    const thresholds: WalkForwardStabilityThresholds = {};
    let formCount = 0;
    for (const form of [
        'returnFloor',
        'dispersionCap',
        'drawdownCap',
        'crossSetDispersionCap',
    ] as const) {
        if (supplied[form] !== undefined) {
            const mappedForm: WalkForwardStabilityForm =
                form === 'returnFloor'
                    ? 'return-floor'
                    : form === 'dispersionCap'
                      ? 'dispersion-cap'
                      : form === 'drawdownCap'
                        ? 'drawdown-cap'
                        : 'cross-set-dispersion-cap';
            (thresholds as Record<string, WalkForwardStabilityThresholdValue>)[form] =
                validateThresholdValue(supplied[form], mappedForm);
            formCount += 1;
        }
    }
    if (formCount === 0) {
        throw new RangeError(
            'Walk-forward stability assessment requires at least one threshold form (returnFloor, dispersionCap, drawdownCap or crossSetDispersionCap); no form is defaulted.',
        );
    }
    if (
        !Number.isSafeInteger(raw.minimumOutOfSampleValues) ||
        (raw.minimumOutOfSampleValues as number) < 2
    ) {
        throw new RangeError(
            'Walk-forward stability assessment requires minimumOutOfSampleValues, a safe integer of at least 2; no minimum is defaulted. A set with fewer available out-of-sample values is unjudgeable, never treated as passing.',
        );
    }
    return { thresholds, minimumOutOfSampleValues: raw.minimumOutOfSampleValues as number };
}

function summaryAvailable(
    summary: WalkForwardMetricSummary | null | undefined,
    subject: string,
): { readonly available: false; readonly reason: string } | { readonly available: true } {
    if (summary === undefined || summary === null) {
        return {
            available: false,
            reason: `${subject} has no metric summary, so no statistic exists to judge it by.`,
        };
    }
    if (
        !Number.isSafeInteger(summary.availableCount) || summary.availableCount < 0
        || !Number.isSafeInteger(summary.unavailableCount) || summary.unavailableCount < 0
    ) {
        return {
            available: false,
            reason: `${subject} reports malformed available/unavailable counts, so no statistic exists to judge it by.`,
        };
    }
    if (summary.mean === null || !Number.isFinite(summary.mean)) {
        return {
            available: false,
            reason:
                `${subject} has no available mean (${String(summary.availableCount)} available of ` +
                `${String(summary.availableCount + summary.unavailableCount)} value(s))` +
                (summary.unavailableReason === null ? '.' : `: ${summary.unavailableReason}`),
        };
    }
    return { available: true };
}

/**
 * Assess a finished walk-forward evaluation against caller-supplied
 * stability thresholds. Pure and deterministic: the same evaluation and
 * request always produce the same assessment, the evaluation is never
 * mutated, and no window is re-run. Verdicts are flag-only — a breach
 * flags a set for owner review and selects, recommends, excludes or
 * rejects nothing.
 */
export function assessWalkForwardStability(input: {
    readonly evaluation: WalkForwardEvaluationResult;
    readonly thresholds: WalkForwardStabilityThresholds;
    readonly minimumOutOfSampleValues: number;
}): WalkForwardStabilityAssessment {
    const evaluation: unknown = input.evaluation;
    if (evaluation === null || typeof evaluation !== 'object' || Array.isArray(evaluation)) {
        throw new RangeError(
            'Walk-forward stability assessment requires a walk-forward evaluation result object.',
        );
    }
    const result = evaluation as WalkForwardEvaluationResult;
    if (typeof result.evaluationId !== 'string' || result.evaluationId.trim() === '') {
        throw new RangeError(
            'Walk-forward stability assessment requires an evaluation with a non-empty evaluation id.',
        );
    }
    const parameterSetIdsInput: unknown = result.parameterSetIds;
    if (!Array.isArray(parameterSetIdsInput) || result.parameterSetIds.length === 0) {
        throw new RangeError(
            'Walk-forward stability assessment requires an evaluation with at least one parameter set.',
        );
    }
    const aggregatesInput: unknown = result.aggregates;
    if (!Array.isArray(aggregatesInput)) {
        throw new RangeError(
            'Walk-forward stability assessment requires an evaluation with a per-kind aggregates list.',
        );
    }
    const seenParameterSetIds = new Set<string>();
    for (const parameterSetId of result.parameterSetIds) {
        if (typeof parameterSetId !== 'string' || parameterSetId.trim() === '') {
            throw new RangeError(
                'Walk-forward stability assessment requires every parameter set id to be a non-empty string.',
            );
        }
        if (seenParameterSetIds.has(parameterSetId)) {
            throw new RangeError(
                `Walk-forward stability assessment cannot judge parameter set ${parameterSetId} twice; parameter set ids must be unique.`,
            );
        }
        seenParameterSetIds.add(parameterSetId);
    }
    const aggregateKeys = new Set<string>();
    for (const aggregate of result.aggregates) {
        const aggregateValue: unknown = aggregate;
        if (
            typeof aggregateValue !== 'object' || aggregateValue === null
            || typeof (aggregateValue as { parameterSetId?: unknown }).parameterSetId !== 'string'
            || !seenParameterSetIds.has((aggregateValue as { parameterSetId: string }).parameterSetId)
        ) {
            throw new RangeError(
                'Walk-forward stability assessment requires every aggregate to belong to a parameter set of the evaluation.',
            );
        }
        const key = `${aggregate.parameterSetId}::${aggregate.kind}`;
        if (aggregateKeys.has(key)) {
            throw new RangeError(
                `Walk-forward stability assessment found duplicate aggregates for parameter set ${aggregate.parameterSetId} (${aggregate.kind}); each set has exactly one aggregate per kind.`,
            );
        }
        aggregateKeys.add(key);
    }
    const { thresholds, minimumOutOfSampleValues } = validateRequest({
        thresholds: input.thresholds,
        minimumOutOfSampleValues: input.minimumOutOfSampleValues,
    });

    const verdicts: WalkForwardStabilityVerdict[] = [];
    for (const parameterSetId of result.parameterSetIds) {
        const aggregate = result.aggregates.find(
            (item) => item.parameterSetId === parameterSetId && item.kind === 'out-of-sample',
        );
        if (aggregate === undefined) {
            for (const [form, threshold] of suppliedPerSetForms(thresholds)) {
                verdicts.push(
                    unjudgeableVerdict(
                        parameterSetId,
                        form,
                        threshold,
                        `Parameter set ${parameterSetId} has no out-of-sample aggregate in evaluation ${result.evaluationId}, so no out-of-sample statistic exists to judge it by.`,
                    ),
                );
            }
            continue;
        }
        if (thresholds.returnFloor !== undefined) {
            verdicts.push(
                judgeReturnFloor(
                    parameterSetId,
                    aggregate.totalReturn,
                    thresholds.returnFloor,
                    minimumOutOfSampleValues,
                ),
            );
        }
        if (thresholds.dispersionCap !== undefined) {
            verdicts.push(
                judgeDispersionCap(
                    parameterSetId,
                    aggregate.totalReturn,
                    thresholds.dispersionCap,
                    minimumOutOfSampleValues,
                ),
            );
        }
        if (thresholds.drawdownCap !== undefined) {
            verdicts.push(
                judgeDrawdownCap(
                    parameterSetId,
                    aggregate.maxDrawdown,
                    thresholds.drawdownCap,
                    minimumOutOfSampleValues,
                ),
            );
        }
    }

    if (thresholds.crossSetDispersionCap !== undefined) {
        const threshold = thresholds.crossSetDispersionCap;
        // Read through unknown: the caller-supplied evaluation may carry
        // any runtime shape, and a missing stability summary must be
        // reported unjudgeable, never dereferenced.
        const stabilityValue: unknown = result.parameterStability;
        const subject = `Evaluation ${result.evaluationId} (cross-set, ${String(result.parameterSetIds.length)} parameter set(s))`;
        if (stabilityValue === null || typeof stabilityValue !== 'object') {
            verdicts.push(
                unjudgeableVerdict(
                    null,
                    'cross-set-dispersion-cap',
                    threshold,
                    `${subject} has no parameter-stability summary, so no cross-set dispersion exists to judge it by.`,
                ),
            );
        } else {
            const stability = stabilityValue as {
                readonly outOfSampleMeanTotalReturn: WalkForwardMetricSummary | null;
                readonly unavailableReason: string | null;
            };
            if (stability.outOfSampleMeanTotalReturn === null) {
                verdicts.push(
                    unjudgeableVerdict(
                        null,
                        'cross-set-dispersion-cap',
                        threshold,
                        `${subject} has no cross-set dispersion of out-of-sample mean total returns` +
                            (stability.unavailableReason === null
                                ? '.'
                                : `: ${stability.unavailableReason}`),
                    ),
                );
            } else {
                const summary = stability.outOfSampleMeanTotalReturn;
                const belowMinimumSets = result.parameterSetIds.filter((parameterSetId) => {
                    const aggregate = result.aggregates.find(
                        (item) => item.parameterSetId === parameterSetId && item.kind === 'out-of-sample',
                    );
                    return aggregate === undefined
                        || !Number.isSafeInteger(aggregate.totalReturn.availableCount)
                        || aggregate.totalReturn.availableCount < minimumOutOfSampleValues
                        || aggregate.totalReturn.mean === null
                        || !Number.isFinite(aggregate.totalReturn.mean);
                });
                if (belowMinimumSets.length > 0) {
                    verdicts.push(
                        unjudgeableVerdict(
                            null,
                            'cross-set-dispersion-cap',
                            threshold,
                            `${subject} cannot be judged cross-set: parameter set(s) ${belowMinimumSets.join(', ')} have fewer than ${String(minimumOutOfSampleValues)} available out-of-sample total return value(s) or no available mean.`,
                        ),
                    );
                } else if (summary.standardDeviation === null || !Number.isFinite(summary.standardDeviation) || summary.standardDeviation < 0) {
                    verdicts.push(
                        unjudgeableVerdict(
                            null,
                            'cross-set-dispersion-cap',
                            threshold,
                            `${subject} has no cross-set dispersion (standard deviation unavailable)` +
                                (summary.unavailableReason === null
                                    ? '.'
                                    : `: ${summary.unavailableReason}`),
                        ),
                    );
                } else {
                    const breached = summary.standardDeviation > threshold.value;
                    verdicts.push({
                        parameterSetId: null,
                        form: 'cross-set-dispersion-cap',
                        observedValue: summary.standardDeviation,
                        threshold,
                        judged: true,
                        breached,
                        reason: breached
                            ? `${subject}: cross-set population SD of out-of-sample mean total returns is ${formatRate(summary.standardDeviation)}, above the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}); the candidate sets disagree strongly out of sample, so any selection from this evaluation deserves extra scrutiny.`
                            : `${subject}: cross-set population SD of out-of-sample mean total returns is ${formatRate(summary.standardDeviation)}, within the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`,
                    });
                }
            }
        }
    }

    const breachedCount = verdicts.filter((verdict) => verdict.breached === true).length;
    const unjudgeableCount = verdicts.filter((verdict) => !verdict.judged).length;
    const statement =
        `Flag-only stability assessment of evaluation ${result.evaluationId}: ${String(verdicts.length)} verdict(s), ` +
        `${String(breachedCount)} breached, ${String(unjudgeableCount)} unjudgeable. ` +
        'A breach flags a parameter set (or, for T-4, the evaluation) for owner review only; it selects, recommends, excludes or rejects nothing, and choosing a parameter set remains an explicit owner decision. ' +
        'Every threshold value was supplied by the caller with its stated source; this assessment endorses no threshold value, and no value in it is owner-approved unless its source says so. ' +
        'Unjudgeable verdicts are not passes: a set that could not be judged is reported with its reason, never treated as stable.';

    return {
        evaluationId: result.evaluationId,
        minimumOutOfSampleValues,
        verdicts: Object.freeze(verdicts),
        breachedCount,
        unjudgeableCount,
        statement,
    };
}

function suppliedPerSetForms(
    thresholds: WalkForwardStabilityThresholds,
): ReadonlyArray<readonly [WalkForwardStabilityForm, WalkForwardStabilityThresholdValue]> {
    const forms: Array<readonly [WalkForwardStabilityForm, WalkForwardStabilityThresholdValue]> =
        [];
    if (thresholds.returnFloor !== undefined) {
        forms.push(['return-floor', thresholds.returnFloor]);
    }
    if (thresholds.dispersionCap !== undefined) {
        forms.push(['dispersion-cap', thresholds.dispersionCap]);
    }
    if (thresholds.drawdownCap !== undefined) {
        forms.push(['drawdown-cap', thresholds.drawdownCap]);
    }
    return forms;
}

function unjudgeableVerdict(
    parameterSetId: string | null,
    form: WalkForwardStabilityForm,
    threshold: WalkForwardStabilityThresholdValue,
    reason: string,
): WalkForwardStabilityVerdict {
    return {
        parameterSetId,
        form,
        observedValue: null,
        threshold,
        judged: false,
        breached: null,
        reason: `${reason} This verdict is unjudgeable, not a pass.`,
    };
}

function belowMinimum(
    summary: WalkForwardMetricSummary,
    minimumOutOfSampleValues: number,
): boolean {
    return summary.availableCount < minimumOutOfSampleValues;
}

function judgeReturnFloor(
    parameterSetId: string,
    summary: WalkForwardMetricSummary,
    threshold: WalkForwardStabilityThresholdValue,
    minimumOutOfSampleValues: number,
): WalkForwardStabilityVerdict {
    const subject = `Parameter set ${parameterSetId}`;
    const availability = summaryAvailable(summary, `${subject} out-of-sample total return`);
    if (!availability.available) {
        return unjudgeableVerdict(parameterSetId, 'return-floor', threshold, availability.reason);
    }
    if (belowMinimum(summary, minimumOutOfSampleValues)) {
        return unjudgeableVerdict(
            parameterSetId,
            'return-floor',
            threshold,
            `${subject} has only ${String(summary.availableCount)} available out-of-sample total return value(s); at least ${String(minimumOutOfSampleValues)} are required before this form may judge it.`,
        );
    }
    const mean = summary.mean as number;
    const breached = mean < threshold.value;
    return {
        parameterSetId,
        form: 'return-floor',
        observedValue: mean,
        threshold,
        judged: true,
        breached,
        reason: breached
            ? `${subject}: out-of-sample mean total return is ${formatRate(mean)}, below the floor ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`
            : `${subject}: out-of-sample mean total return is ${formatRate(mean)}, at or above the floor ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`,
    };
}

function judgeDispersionCap(
    parameterSetId: string,
    summary: WalkForwardMetricSummary,
    threshold: WalkForwardStabilityThresholdValue,
    minimumOutOfSampleValues: number,
): WalkForwardStabilityVerdict {
    const subject = `Parameter set ${parameterSetId}`;
    const availability = summaryAvailable(summary, `${subject} out-of-sample total return`);
    if (!availability.available) {
        return unjudgeableVerdict(parameterSetId, 'dispersion-cap', threshold, availability.reason);
    }
    if (belowMinimum(summary, minimumOutOfSampleValues)) {
        return unjudgeableVerdict(
            parameterSetId,
            'dispersion-cap',
            threshold,
            `${subject} has only ${String(summary.availableCount)} available out-of-sample total return value(s); at least ${String(minimumOutOfSampleValues)} are required before this form may judge it.`,
        );
    }
    if (summary.standardDeviation === null || !Number.isFinite(summary.standardDeviation) || summary.standardDeviation < 0) {
        return unjudgeableVerdict(
            parameterSetId,
            'dispersion-cap',
            threshold,
            `${subject} has no out-of-sample total-return dispersion (standard deviation unavailable)` +
                (summary.unavailableReason === null ? '.' : `: ${summary.unavailableReason}`),
        );
    }
    const dispersion = summary.standardDeviation;
    const breached = dispersion > threshold.value;
    return {
        parameterSetId,
        form: 'dispersion-cap',
        observedValue: dispersion,
        threshold,
        judged: true,
        breached,
        reason: breached
            ? `${subject}: out-of-sample total-return population SD is ${formatRate(dispersion)}, above the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}); its out-of-sample windows disagree with each other.`
            : `${subject}: out-of-sample total-return population SD is ${formatRate(dispersion)}, within the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`,
    };
}

function judgeDrawdownCap(
    parameterSetId: string,
    summary: WalkForwardMetricSummary,
    threshold: WalkForwardStabilityThresholdValue,
    minimumOutOfSampleValues: number,
): WalkForwardStabilityVerdict {
    const subject = `Parameter set ${parameterSetId}`;
    const availability = summaryAvailable(summary, `${subject} out-of-sample maximum drawdown`);
    if (!availability.available) {
        return unjudgeableVerdict(parameterSetId, 'drawdown-cap', threshold, availability.reason);
    }
    if (belowMinimum(summary, minimumOutOfSampleValues)) {
        return unjudgeableVerdict(
            parameterSetId,
            'drawdown-cap',
            threshold,
            `${subject} has only ${String(summary.availableCount)} available out-of-sample maximum drawdown value(s); at least ${String(minimumOutOfSampleValues)} are required before this form may judge it.`,
        );
    }
    const mean = summary.mean as number;
    if (mean > 0 || mean < -1) {
        return unjudgeableVerdict(
            parameterSetId,
            'drawdown-cap',
            threshold,
            `${subject} reports an out-of-sample mean maximum drawdown of ${formatRate(mean)}, outside the signed drawdown range [-100%, 0%], so it cannot be judged.`,
        );
    }
    const breached = mean < threshold.value;
    return {
        parameterSetId,
        form: 'drawdown-cap',
        observedValue: mean,
        threshold,
        judged: true,
        breached,
        reason: breached
            ? `${subject}: out-of-sample mean maximum drawdown is ${formatRate(mean)}, worse than the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`
            : `${subject}: out-of-sample mean maximum drawdown is ${formatRate(mean)}, within the cap ${formatRate(threshold.value)} (source: ${threshold.sourceDescription}).`,
    };
}

function formatRate(value: number): string {
    return `${(value * 100).toFixed(2)}%`;
}
