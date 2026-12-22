import { createHash } from 'node:crypto';

import type {
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    IsoTimestamp
} from './contracts.js';
import type {
    CorporateActionAdjustmentPolicies,
    CorporateActionAdjustmentRecord,
    ResolvedCorporateActionAdjustments
} from './corporate-action-adjustments.js';
import { resolveCorporateActionAdjustments } from './corporate-action-adjustments.js';
import type {
    SimulationExecutionAssumptions,
    SimulationRunResult,
    SimulationStrategy
} from './simulation.js';
import {
    FILL_EMBARGO_REJECTION_PREFIX,
    runSimulation,
    SIMULATION_ENGINE_VERSION,
    SIMULATION_EXECUTION_TIMING
} from './simulation.js';
import { canonicalizeJsonValue } from './run-storage.js';
import type { TerminalValuationBreakdown } from './terminal-valuation.js';
import { validateBacktestRunConfiguration } from './validation.js';
import type {
    WalkForwardParameterRanking,
    WalkForwardParameterRankingRequest,
} from './walk-forward-ranking.js';
import { rankWalkForwardParameterSets } from './walk-forward-ranking.js';
import type {
    WalkForwardStabilityAssessment,
    WalkForwardStabilityRequest,
} from './walk-forward-stability.js';
import {
    assessWalkForwardStability,
    validateWalkForwardStabilityRequest,
} from './walk-forward-stability.js';

/**
 * Walk-forward / out-of-sample evaluation over the deterministic
 * historical simulator (TIME-005/TIME-006, engine
 * `simulation-v2-next-bar-open`).
 *
 * The caller configures the split explicitly: every window is an
 * in-sample or out-of-sample period with its own start, end and decision
 * times. No split, window or parameter is invented here. Each window is
 * evaluated by a separate, independent `runSimulation()` call against
 * the TIME-007/UNI-007 decision-time projection, with its own decision
 * times and cutoff; each window restarts from the base initial capital,
 * so no cash, holding or decision state leaks between windows — in
 * particular, no out-of-sample window can inform an in-sample decision,
 * and no in-sample outcome can fund an out-of-sample window.
 *
 * Parameter stability is reported only as descriptive dispersion
 * (mean, population standard deviation, minimum, maximum, range) of the
 * metrics `runSimulation()` actually returns — total return, maximum
 * drawdown and XIRR — per window kind and, across candidate parameter
 * sets, of the per-set out-of-sample means. No stability threshold is
 * defined here: a dispersion number is not a pass/fail verdict, and no
 * threshold is invented to turn it into one.
 *
 * No parameter optimisation is performed. If the caller supplies
 * candidate parameter sets, each set is evaluated across every window
 * and reported side by side; the evaluation never selects a "best" set,
 * never ranks sets and never searches parameters. Choosing a parameter
 * set from these results is an explicit owner decision, recorded as
 * open work (see the module limitations).
 *
 * One narrow, caller-supplied exception exists (cycle 5): the caller may
 * request the descriptive ranking step in `./walk-forward-ranking.ts`
 * (`ranking` on the evaluation input). That step runs after the evaluation,
 * over the already-computed aggregates only — it re-runs no window, changes
 * no metric and selects, recommends or endorses nothing — and its result is
 * attached as `parameterRanking`. The evaluation itself still performs no
 * ranking: without the request the result carries no ranking at all, and
 * with it the no-optimisation statement says so. The ranking is not a
 * stability verdict: no stability threshold is defined here or in the
 * ranking module (see the threshold proposal in
 * `docs/architecture/WALK-FORWARD-STABILITY-THRESHOLD-PROPOSAL.md`).
 *
 * A second narrow, caller-supplied exception exists (Mission 6): the caller may request a
 * flag-only stability assessment in `./walk-forward-stability.ts` (`stability` on the
 * evaluation input). That step runs after the evaluation, over the already-computed
 * aggregates only, against thresholds the caller supplies whole — values plus a named
 * source for each, with no default value anywhere. A breach flags a set for owner review
 * and selects, recommends, excludes or rejects nothing; a set that cannot be judged is
 * reported unjudgeable, never treated as passing. The assessment does not enter the
 * evaluation digest, and without the request the result carries no assessment at all.
 * No threshold value in this repository is owner-approved: the proposal's decisions
 * D1–D7 remain open, and the mechanism endorses no value.
 *
 * Out-of-sample embargo (ruling 2A / DEC-0020): every out-of-sample
 * window run is given a fill-completion embargo at the window end
 * (`fillCompletionEmbargoEndAt` in `./simulation.ts`). A trade decided
 * inside the window whose fill session would not complete within the
 * window — the fill bar ends after the window end, so its open and
 * realised volume come from beyond the testing window — is refused at
 * fill scheduling and recorded rejected; it is never executed and
 * never merely disclosed. A fill session ending exactly at the window
 * end completes within the window and is allowed. Each out-of-sample
 * window result records the embargo end and every refusal reason
 * (`outOfSampleEmbargo`); in-sample windows carry no embargo and are
 * unaffected, so in-sample behaviour is exactly as before.
 *
 * Fail-closed: overlapping or non-chronological windows, windows outside
 * the base run window or the dataset/calendar coverage, a missing
 * in-sample or out-of-sample side, a window with insufficient history,
 * or a decision time outside its window all reject with an explicit
 * reason before any window is run. A failed evaluation returns no
 * partial result.
 *
 * Corporate-action adjustment opt-ins (CORP-007 split restatement,
 * CORP-008 dividend cash credit) are forwarded unchanged from the
 * evaluation input into every window's `runSimulation()` call, with
 * the same default-OFF behaviour and caller-assumption labelling as
 * a single run: an evaluation that does not supply them runs every
 * window with both adjustments disabled. The opt-ins are resolved
 * once, up front, so an invalid combination (enabled under
 * `reject-any-action`) rejects the whole evaluation before any
 * window runs. Each window result records the resolved opt-ins and
 * every adjustment actually applied in that window, so an
 * adjustment's effect on window results is visible per window.
 *
 * Determinism: no clock, randomness or network access. Identical inputs
 * produce identical results, including identical digests. Inputs are
 * never mutated.
 */

export type WalkForwardWindowKind = 'in-sample' | 'out-of-sample';

/** One caller-configured evaluation window. No split is invented. */
export interface WalkForwardWindow {
    readonly id: string;
    readonly kind: WalkForwardWindowKind;
    readonly startAt: IsoTimestamp;
    readonly endAt: IsoTimestamp;
    /** Strictly increasing decision times, each inside this window. */
    readonly decisionTimes: readonly IsoTimestamp[];
}

/**
 * One candidate parameter set, supplied whole by the caller as a
 * fully-formed strategy (with its own id, version and digests). The
 * evaluation runs it; it never derives, varies or searches parameters.
 */
export interface WalkForwardParameterSet {
    readonly id: string;
    readonly strategy: SimulationStrategy;
}

export interface WalkForwardEvaluationInput {
    readonly evaluationId: string;
    /** Template run configuration; each window derives its own id, startAt, endAt and strategy descriptor from it. */
    readonly baseConfiguration: BacktestRunConfiguration;
    readonly context: BacktestRunValidationContext;
    /** Chronological, non-overlapping windows; at least one in-sample and at least one out-of-sample. */
    readonly windows: readonly WalkForwardWindow[];
    /** At least one candidate parameter set; the same set runs in every window. */
    readonly parameterSets: readonly WalkForwardParameterSet[];
    readonly executionAssumptions: SimulationExecutionAssumptions;
    /**
     * Corporate-action adjustment opt-ins (CORP-007 split restatement,
     * CORP-008 dividend cash credit, `./corporate-action-adjustments.ts`),
     * forwarded unchanged into every window's `runSimulation()` call.
     * When absent, both adjustments are disabled in every window —
     * the pre-existing behaviour. Enabling either is a labelled
     * caller assumption, recorded per window. Enabling an adjustment
     * under `reject-any-action` rejects the whole evaluation before
     * any window runs, exactly as it rejects a single run.
     */
    readonly corporateActionAdjustments?: CorporateActionAdjustmentPolicies;
    /**
     * Optional caller-supplied descriptive ranking step
     * (`./walk-forward-ranking.ts`). When absent — the default — the
     * evaluation performs no ranking and the result carries no
     * `parameterRanking`. When present, `rankWalkForwardParameterSets()`
     * runs after the evaluation over the already-computed aggregates
     * (one metric, one window kind, one direction, all caller-chosen,
     * none defaulted) and its result is attached as `parameterRanking`.
     * The ranking re-runs no window, changes no metric and selects,
     * recommends or endorses no parameter set; it is not a stability
     * verdict. The request is validated up front, before any window
     * runs, and it does not enter the evaluation digest.
     */
    readonly ranking?: WalkForwardParameterRankingRequest;
    /**
     * Optional caller-supplied flag-only stability assessment
     * (`./walk-forward-stability.ts`). When absent — the default — the
     * evaluation performs no stability assessment and the result carries
     * no `stabilityAssessment`. When present, `assessWalkForwardStability()`
     * runs after the evaluation over the already-computed aggregates
     * (thresholds supplied whole by the caller: value plus a named source
     * for each form, no defaults; a caller-supplied minimum number of
     * available out-of-sample values, at least 2) and its result is
     * attached as `stabilityAssessment`. A breach flags a set for owner
     * review only; it selects, recommends, excludes or rejects nothing.
     * The request is validated up front, before any window runs, and it
     * does not enter the evaluation digest.
     */
    readonly stability?: WalkForwardStabilityRequest;
}

/** Descriptive summary of one metric across a set of observations. */
export interface WalkForwardMetricSummary {
    /** Observations that reported an available value for the metric. */
    readonly availableCount: number;
    /** Observations that reported the metric unavailable. */
    readonly unavailableCount: number;
    readonly mean: number | null;
    /**
     * Population standard deviation (divided by N) of the available
     * values: a description of the observed dispersion, not an
     * estimator of an underlying population. Null with fewer than two
     * available values.
     */
    readonly standardDeviation: number | null;
    readonly minimum: number | null;
    readonly maximum: number | null;
    readonly range: number | null;
    /** Why the mean or the dispersion is unavailable, when either is. */
    readonly unavailableReason: string | null;
}

export interface WalkForwardWindowMetrics {
    readonly initialCapitalMinorUnits: number;
    /** Hybrid cash-adjusted terminal value for this window; not a verified market price (ruling 1A). */
    readonly finalPortfolioValueMinorUnits: number;
    readonly finalCashMinorUnits: number;
    readonly finalHoldingsValueMinorUnits: number;
    readonly terminalValuation: TerminalValuationBreakdown;
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
    readonly totalCostsMinorUnits: number;
    readonly totalSlippageMinorUnits: number;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    /** CAGR carried through from the window run (Mission 7). */
    readonly cagr: number | null;
    readonly cagrUnavailableReason: string | null;
}

export interface WalkForwardWindowResult {
    readonly windowId: string;
    readonly kind: WalkForwardWindowKind;
    readonly startAt: IsoTimestamp;
    readonly endAt: IsoTimestamp;
    readonly decisionTimes: readonly IsoTimestamp[];
    readonly parameterSetId: string;
    /** The independent runSimulation() run id for this window (its derived configuration id). */
    readonly runId: string;
    /** SHA-256 digest of the derived run configuration, window and assumptions for this window. */
    readonly configurationDigest: string;
    readonly strategy: {
        readonly id: string;
        readonly version: string;
        readonly implementationDigest: string;
        readonly parametersDigest: string;
    };
    readonly metrics: WalkForwardWindowMetrics;
    /**
     * Resolved corporate-action adjustment opt-ins actually applied
     * to this window's run (CORP-007/008). Both are false by default;
     * an enabled adjustment is a labelled caller assumption.
     */
    readonly corporateActionAdjustments: ResolvedCorporateActionAdjustments;
    /**
     * Every corporate-action adjustment applied in this window, in
     * application order (one record per event, at most). Empty when
     * both opt-ins are disabled or no eligible event was visible
     * while a holding was held in this window.
     */
    readonly corporateActionAdjustmentsApplied: readonly CorporateActionAdjustmentRecord[];
    /**
     * Out-of-sample fill-completion embargo applied to this window
     * (ruling 2A / DEC-0020). Present for out-of-sample windows: the
     * embargo end (the window end) and the rejection reason of every
     * order refused because its fill session would not complete
     * within the window, in decision order. Null for in-sample
     * windows, which carry no embargo.
     */
    readonly outOfSampleEmbargo: {
        readonly endAt: IsoTimestamp;
        readonly rejectedOrderCount: number;
        readonly rejectionReasons: readonly string[];
    } | null;
    readonly survivorshipBiasStatement: string;
    /** Limitations carried from this window's run result. */
    readonly limitations: readonly string[];
}

/** Per-kind aggregates for one parameter set. Means are arithmetic means of per-window metrics, never compounded returns. */
export interface WalkForwardKindAggregate {
    readonly parameterSetId: string;
    readonly kind: WalkForwardWindowKind;
    readonly windowCount: number;
    readonly totalReturn: WalkForwardMetricSummary;
    readonly maxDrawdown: WalkForwardMetricSummary;
    readonly xirr: WalkForwardMetricSummary;
    readonly cagr: WalkForwardMetricSummary;
}

export interface WalkForwardParameterStability {
    readonly evaluatedParameterSetCount: number;
    /**
     * Dispersion of the per-set out-of-sample mean total returns across
     * candidate parameter sets. Null unless at least two parameter sets
     * were evaluated.
     */
    readonly outOfSampleMeanTotalReturn: WalkForwardMetricSummary | null;
    /** Dispersion of the per-set out-of-sample mean maximum drawdowns across candidate parameter sets. */
    readonly outOfSampleMeanMaxDrawdown: WalkForwardMetricSummary | null;
    readonly unavailableReason: string | null;
}

export interface WalkForwardEvaluationResult {
    readonly evaluationId: string;
    /** SHA-256 digest of the canonical evaluation definition (windows, parameter sets, base configuration, assumptions, dataset versions). */
    readonly evaluationDigest: string;
    readonly engineVersion: string;
    readonly executionTiming: typeof SIMULATION_EXECUTION_TIMING;
    readonly executionTimingLimitation: string;
    readonly baseConfigurationId: string;
    readonly recordedAtCutoff: IsoTimestamp;
    readonly datasetVersions: ReadonlyArray<{
        readonly id: string;
        readonly version: number;
        readonly contentDigest: string;
        readonly instrumentId: string;
    }>;
    readonly universe: { readonly id: string; readonly version: number };
    readonly calendar: { readonly id: string; readonly version: number };
    readonly windows: readonly WalkForwardWindow[];
    readonly parameterSetIds: readonly string[];
    readonly results: readonly WalkForwardWindowResult[];
    readonly aggregates: readonly WalkForwardKindAggregate[];
    readonly parameterStability: WalkForwardParameterStability;
    readonly survivorshipBiasStatement: string;
    readonly corporateActionLimitation: string;
    /**
     * Resolved corporate-action adjustment opt-ins forwarded into
     * every window of this evaluation (CORP-007/008). Both are false
     * by default; an enabled adjustment is a labelled caller
     * assumption.
     */
    readonly corporateActionAdjustments: ResolvedCorporateActionAdjustments;
    /** The adjustment limitation statement, as recorded by the window runs. */
    readonly corporateActionAdjustmentLimitation: string;
    readonly noOptimisationStatement: string;
    readonly limitations: readonly string[];
    /**
     * Descriptive ranking of the candidate parameter sets, present only
     * when the caller requested the ranking step (`ranking` on the
     * evaluation input). Absent by default: without the request the
     * evaluation performs no ranking. See `./walk-forward-ranking.ts`.
     */
    readonly parameterRanking?: WalkForwardParameterRanking;
    /**
     * Flag-only stability assessment, present only when the caller
     * requested the stability step (`stability` on the evaluation
     * input). Absent by default: without the request the evaluation
     * performs no stability assessment. See
     * `./walk-forward-stability.ts`.
     */
    readonly stabilityAssessment?: WalkForwardStabilityAssessment;
}

/**
 * Evaluation semantics version, bound into the evaluation digest.
 * v2 (ruling 2A / DEC-0020): out-of-sample windows run under a
 * fill-completion embargo at the window end, so an evaluation that
 * would previously have executed a spillover fill now refuses it and
 * must not share a digest with its v1 counterpart.
 */
export const WALK_FORWARD_EVALUATION_VERSION = 'walk-forward-v2' as const;

/** Out-of-sample embargo policy identifier, bound into both digests. */
export const WALK_FORWARD_OUT_OF_SAMPLE_EMBARGO_POLICY =
    'fill-completion-within-window-v1' as const;

const NO_OPTIMISATION_STATEMENT =
    'No parameter optimisation was performed: candidate parameter sets supplied by the caller were evaluated as given across every window, '
    + 'and this evaluation selects, ranks or recommends no parameter set. Choosing a parameter set from these results is an explicit owner decision; '
    + 'any future optimiser must be a separately reviewed contract, because searching parameters against in-sample results invites overfitting.';

/**
 * Variant used only when the caller requested the descriptive ranking
 * step: the evaluation still performs no optimisation, but the result
 * does carry a ranking (attached as `parameterRanking`), so the plain
 * statement that the evaluation "selects, ranks or recommends no
 * parameter set" would be false. The ranking itself is descriptive only —
 * it selects, recommends or endorses no parameter set — and the variant
 * says so.
 */
const NO_OPTIMISATION_STATEMENT_WITH_RANKING =
    'No parameter optimisation was performed: candidate parameter sets supplied by the caller were evaluated as given across every window. ' +
    'The attached parameter ranking (parameterRanking) is a descriptive ordering by the caller-chosen aggregate metric only — it selects, recommends or endorses no parameter set — ' +
    'and choosing a parameter set from these results is an explicit owner decision; ' +
    'any future optimiser must be a separately reviewed contract, because searching parameters against in-sample results invites overfitting.';

const WALK_FORWARD_STABILITY_LIMITATION_WITH_ASSESSMENT =
    'Caller-supplied stability thresholds were applied as a flag-only descriptive assessment (see stabilityAssessment): a breach flags a parameter set (or, for the cross-set form, the evaluation) for owner review and selects, recommends, excludes or rejects nothing; a set that could not be judged is reported unjudgeable, never treated as stable. No threshold value in the assessment is owner-approved unless its stated source says so.';

const WALK_FORWARD_LIMITATIONS: readonly string[] = [
    'Each window is an independent runSimulation() run that restarts from the base initial capital: cash, holdings and decisions never carry between windows, so aggregate means are arithmetic means of per-window metrics and are NOT a compounded portfolio return.',
    'In-sample results are not evidence of out-of-sample performance. Only the caller-configured out-of-sample windows are out-of-sample evidence, and they are limited to the windows and decision times supplied.',
    'Out-of-sample windows run under a fill-completion embargo at the window end (ruling 2A): a trade whose fill session would not complete within the window is refused and recorded rejected in that window result (outOfSampleEmbargo), never executed on beyond-window prices or volume and never merely disclosed. A fill session ending exactly at the window end completes within the window and is allowed. In-sample windows carry no embargo.',
    'Parameter-stability figures are descriptive dispersion (mean, population standard deviation, minimum, maximum, range) of total return, maximum drawdown and XIRR only — the metrics runSimulation() returns. No stability threshold is defined, so no dispersion value is presented as a pass/fail verdict.',
    'Every window inherits the simulator limitations recorded in its run result: next-bar-open execution, NSE daily (1d) OHLCV only, no broker or live trading, no household-ledger mutation, integer-paise INR accounting, explicit costs/slippage, and corporate actions enforced from supplied evidence under the configured policy (CORP-002–CORP-006). Split restatement and dividend cash credit apply only when the caller opts in (CORP-007/008) and are recorded per window; a run with no corporate-action evidence proceeds only with that limitation recorded. Total-return-adjusted prices are rejected.'
];

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function summarizeMetric(
    values: ReadonlyArray<number | null>,
    subject: string
): WalkForwardMetricSummary {
    const available = values.filter((value): value is number => value !== null && Number.isFinite(value));
    const unavailableCount = values.length - available.length;
    if (available.length === 0) {
        return {
            availableCount: 0,
            unavailableCount,
            mean: null,
            standardDeviation: null,
            minimum: null,
            maximum: null,
            range: null,
            unavailableReason: `No ${subject} reported an available value for this metric, so no mean or dispersion can be computed.`
        };
    }
    const mean = available.reduce((sum, value) => sum + value, 0) / available.length;
    const minimum = Math.min(...available);
    const maximum = Math.max(...available);
    if (available.length < 2) {
        return {
            availableCount: available.length,
            unavailableCount,
            mean,
            standardDeviation: null,
            minimum,
            maximum,
            range: maximum - minimum,
            unavailableReason: `Fewer than two ${subject} reported an available value, so dispersion (standard deviation) is unavailable; the mean covers ${String(available.length)} available value(s).`
        };
    }
    const variance = available.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / available.length;
    return {
        availableCount: available.length,
        unavailableCount,
        mean,
        standardDeviation: Math.sqrt(variance),
        minimum,
        maximum,
        range: maximum - minimum,
        unavailableReason: null
    };
}

function validateEvaluationInput(input: WalkForwardEvaluationInput): void {
    if (typeof input.evaluationId !== 'string' || input.evaluationId.trim() === '') {
        throw new RangeError('Walk-forward evaluation id must be a non-empty string.');
    }
    // Array.isArray narrows a typed array to any[], so the check runs
    // against an unknown-typed copy and the typed original is used below.
    const windowsInput: unknown = input.windows;
    if (!Array.isArray(windowsInput) || input.windows.length === 0) {
        throw new RangeError('Walk-forward evaluation requires at least one configured window; no split is invented.');
    }
    const parameterSetsInput: unknown = input.parameterSets;
    if (!Array.isArray(parameterSetsInput) || input.parameterSets.length === 0) {
        throw new RangeError('Walk-forward evaluation requires at least one candidate parameter set; no strategy or parameter is invented.');
    }
    const parameterSetIds = new Set<string>();
    for (const parameterSet of input.parameterSets) {
        if (typeof parameterSet.id !== 'string' || parameterSet.id.trim() === '') {
            throw new RangeError('Every walk-forward parameter set id must be a non-empty string.');
        }
        if (parameterSetIds.has(parameterSet.id)) {
            throw new RangeError(`Walk-forward parameter set id ${parameterSet.id} is duplicated; parameter set ids must be unique.`);
        }
        parameterSetIds.add(parameterSet.id);
        const strategyValue: unknown = parameterSet.strategy;
        if (typeof strategyValue !== 'object' || strategyValue === null
            || typeof (strategyValue as { readonly evaluate?: unknown }).evaluate !== 'function') {
            throw new RangeError(`Walk-forward parameter set ${parameterSet.id} must supply a strategy with an evaluate function.`);
        }
    }

    const { baseConfiguration, context } = input;
    const calendarEnds = [...context.calendar.coverage.expectedBarEndAt].sort();
    const windowIds = new Set<string>();
    let previousWindow: WalkForwardWindow | undefined;
    let hasInSample = false;
    let hasOutOfSample = false;
    let firstInSampleIndex: number | undefined;
    let firstOutOfSampleIndex: number | undefined;
    let firstOutOfSampleId: string | undefined;
    let windowIndex = -1;
    for (const window of input.windows) {
        windowIndex += 1;
        if (typeof window.id !== 'string' || window.id.trim() === '') {
            throw new RangeError('Every walk-forward window id must be a non-empty string.');
        }
        if (windowIds.has(window.id)) {
            throw new RangeError(`Walk-forward window id ${window.id} is duplicated; window ids must be unique.`);
        }
        windowIds.add(window.id);
        const kind: unknown = window.kind;
        if (kind !== 'in-sample' && kind !== 'out-of-sample') {
            throw new RangeError(`Walk-forward window ${window.id} kind must be 'in-sample' or 'out-of-sample'.`);
        }
        if (kind === 'in-sample') {
            hasInSample = true;
            if (firstInSampleIndex === undefined) { firstInSampleIndex = windowIndex; }
        } else {
            hasOutOfSample = true;
            if (firstOutOfSampleIndex === undefined) {
                firstOutOfSampleIndex = windowIndex;
                firstOutOfSampleId = window.id;
            }
        }
        requireTimestamp(window.startAt, `Walk-forward window ${window.id} startAt`);
        requireTimestamp(window.endAt, `Walk-forward window ${window.id} endAt`);
        if (window.endAt <= window.startAt) {
            throw new RangeError(`Walk-forward window ${window.id} endAt must be later than startAt.`);
        }
        if (previousWindow !== undefined) {
            if (window.startAt < previousWindow.startAt) {
                throw new RangeError(
                    `Walk-forward windows must be supplied in chronological order: window ${window.id} starts at ${window.startAt}, `
                    + `before window ${previousWindow.id} starts at ${previousWindow.startAt}.`
                );
            }
            if (window.startAt < previousWindow.endAt) {
                throw new RangeError(
                    `Walk-forward windows overlap: window ${window.id} starts at ${window.startAt}, `
                    + `before window ${previousWindow.id} ends at ${previousWindow.endAt}. Windows must not overlap.`
                );
            }
            const previousDecisions = previousWindow.decisionTimes;
            const previousLast = previousDecisions[previousDecisions.length - 1];
            const firstDecision = window.decisionTimes[0];
            if (previousLast !== undefined && firstDecision !== undefined && firstDecision <= previousLast) {
                throw new RangeError(
                    `Walk-forward decision times must be strictly increasing across windows: window ${window.id} starts with decision ${firstDecision}, `
                    + `not after window ${previousWindow.id} ends with decision ${previousLast}.`
                );
            }
        }
        if (window.startAt < baseConfiguration.startAt || window.endAt > baseConfiguration.endAt) {
            throw new RangeError(
                `Walk-forward window ${window.id} [${window.startAt}, ${window.endAt}] lies outside the base run window `
                + `[${baseConfiguration.startAt}, ${baseConfiguration.endAt}]; windows must split the run window, not extend it.`
            );
        }
        for (const dataset of context.datasets) {
            if (window.startAt < dataset.coverage.startAt || window.endAt > dataset.coverage.endAt) {
                throw new RangeError(
                    `Walk-forward window ${window.id} [${window.startAt}, ${window.endAt}] lies outside dataset ${dataset.id} coverage `
                    + `[${dataset.coverage.startAt}, ${dataset.coverage.endAt}]; a window outside dataset coverage is rejected, never evaluated on missing data.`
                );
            }
        }
        if (window.startAt < context.calendar.coverage.startAt || window.endAt > context.calendar.coverage.endAt) {
            throw new RangeError(
                `Walk-forward window ${window.id} [${window.startAt}, ${window.endAt}] lies outside trading calendar ${context.calendar.id} coverage `
                + `[${context.calendar.coverage.startAt}, ${context.calendar.coverage.endAt}].`
            );
        }
        const decisionTimesInput: unknown = window.decisionTimes;
        if (!Array.isArray(decisionTimesInput) || window.decisionTimes.length === 0) {
            throw new RangeError(`Walk-forward window ${window.id} requires at least one decision time; no decision times are invented.`);
        }
        let previousDecision: IsoTimestamp | undefined;
        for (const decisionAt of window.decisionTimes) {
            requireTimestamp(decisionAt, `Walk-forward window ${window.id} decision time`);
            if (decisionAt < window.startAt || decisionAt > window.endAt) {
                throw new RangeError(
                    `Walk-forward window ${window.id} decision time ${decisionAt} lies outside the window [${window.startAt}, ${window.endAt}].`
                );
            }
            if (previousDecision !== undefined && decisionAt <= previousDecision) {
                throw new RangeError(`Walk-forward window ${window.id} decision times must be strictly increasing.`);
            }
            previousDecision = decisionAt;
        }
        if (window.decisionTimes.length < 2) {
            throw new RangeError(
                `Walk-forward window ${window.id} has insufficient history: ${String(window.decisionTimes.length)} decision time(s); `
                + 'at least two decision times are required so per-window drawdown and XIRR can be computed from more than one valuation.'
            );
        }
        const firstDecision = window.decisionTimes[0];
        const sessionsInWindow = calendarEnds.filter((endAt) => endAt > window.startAt && endAt <= window.endAt);
        if (sessionsInWindow.length === 0) {
            throw new RangeError(
                `Walk-forward window ${window.id} has insufficient history: no trading-calendar session ends inside `
                + `[${window.startAt}, ${window.endAt}], so no decision in the window could observe a completed bar.`
            );
        }
        if (firstDecision !== undefined
            && !calendarEnds.some((endAt) => endAt > firstDecision && endAt <= window.endAt)) {
            throw new RangeError(
                `Walk-forward window ${window.id} has insufficient history: no trading-calendar session ends after its first decision time ${firstDecision} `
                + `within the window, so no decision in the window could fill at a next-bar open.`
            );
        }
        previousWindow = window;
    }
    if (!hasInSample) {
        throw new RangeError('Walk-forward evaluation requires at least one in-sample window; no in-sample configuration was supplied.');
    }
    if (!hasOutOfSample) {
        throw new RangeError('Walk-forward evaluation requires at least one out-of-sample window; no out-of-sample configuration was supplied.');
    }
    // An out-of-sample window that precedes every in-sample window is
    // not out-of-sample evidence for anything: no in-sample period
    // exists before it, and a later in-sample window would be fitted
    // on data after the claimed out-of-sample period (look-ahead in
    // the labelling). Alternating folds (IS, OOS, IS, OOS) remain
    // allowed. Checked after the chronological/missing-side errors so
    // those more basic defects are reported first.
    if (firstOutOfSampleIndex !== undefined && firstInSampleIndex !== undefined
        && firstOutOfSampleIndex < firstInSampleIndex) {
        throw new RangeError(
            `Walk-forward window ${String(firstOutOfSampleId)} is out-of-sample but no in-sample window precedes it; `
            + 'an in-sample window must come before the first out-of-sample window.'
        );
    }
    // The optional descriptive ranking step is validated up front, before
    // any window runs, so a malformed request rejects the whole
    // evaluation instead of running every window and then failing to
    // rank. The ranking itself is validated again when it runs (see
    // `./walk-forward-ranking.ts`); there is no default metric, kind or
    // direction anywhere.
    const rankingInput: unknown = input.ranking;
    if (rankingInput !== undefined) {
        if (
            typeof rankingInput !== 'object' ||
            rankingInput === null ||
            Array.isArray(rankingInput)
        ) {
            throw new RangeError('Walk-forward ranking request must be an object.');
        }
        const ranking = rankingInput as Partial<WalkForwardParameterRankingRequest>;
        if (ranking.kind !== 'in-sample' && ranking.kind !== 'out-of-sample') {
            throw new RangeError(
                "Walk-forward ranking kind must be 'in-sample' or 'out-of-sample'.",
            );
        }
        if (
            ranking.metric !== 'totalReturn' &&
            ranking.metric !== 'maxDrawdown' &&
            ranking.metric !== 'xirr' &&
            ranking.metric !== 'cagr'
        ) {
            throw new RangeError(
                'Walk-forward ranking metric must be one of totalReturn, maxDrawdown, xirr or cagr; no metric is defaulted.',
            );
        }
        if (ranking.direction !== 'higher-is-better' && ranking.direction !== 'lower-is-better') {
            throw new RangeError(
                "Walk-forward ranking direction must be 'higher-is-better' or 'lower-is-better'; no direction is defaulted.",
            );
        }
    }
    // The optional flag-only stability assessment is validated up front,
    // before any window runs, for the same reason: a malformed threshold
    // request rejects the whole evaluation instead of running every
    // window and then failing to assess. The assessment itself validates
    // again when it runs (see `./walk-forward-stability.ts`); there is
    // no default threshold value, form or minimum anywhere.
    if (input.stability !== undefined) {
        validateWalkForwardStabilityRequest(input.stability);
    }
}

function derivedConfiguration(
    base: BacktestRunConfiguration,
    window: WalkForwardWindow,
    parameterSet: WalkForwardParameterSet
): BacktestRunConfiguration {
    return {
        ...base,
        id: `${base.id}::${window.id}::${parameterSet.id}`,
        startAt: window.startAt,
        endAt: window.endAt,
        strategy: {
            id: parameterSet.strategy.id,
            version: parameterSet.strategy.version,
            implementationDigest: parameterSet.strategy.implementationDigest,
            parametersDigest: parameterSet.strategy.parametersDigest,
            supportedIntervals: base.strategy.supportedIntervals
        }
    };
}

/**
 * Run a walk-forward / out-of-sample evaluation: one independent
 * `runSimulation()` call per window per candidate parameter set, with
 * per-window and aggregate results and parameter-stability dispersion
 * over total return, maximum drawdown and XIRR. Throws (fail-closed,
 * no partial result) on any invalid window, parameter set or run.
 */
export function runWalkForwardEvaluation(input: WalkForwardEvaluationInput): WalkForwardEvaluationResult {
    validateEvaluationInput(input);
    const { baseConfiguration, context } = input;

    // Resolve the corporate-action adjustment opt-ins (CORP-007/008)
    // once, up front, against the base policy: an invalid opt-in
    // (for example enabled under reject-any-action) rejects the whole
    // evaluation before any window runs, so no partial result is ever
    // returned. The resolved opt-ins are then forwarded unchanged
    // into every window's runSimulation() call.
    const corporateActionAdjustments = resolveCorporateActionAdjustments(
        input.corporateActionAdjustments,
        baseConfiguration.corporateActionPolicy
    );

    // Derive and contract-validate every window configuration before
    // running any window, so a bad later window fails the whole
    // evaluation instead of returning a partial result.
    // Provenance that determines window outcomes but is not part of
    // the derived configuration: the exact dataset versions (content
    // digests), universe and calendar. Both digests bind it, so the
    // same ids over different data can never share a digest.
    const contextProvenance = {
        datasetVersions: [...context.datasets]
            .map((dataset) => ({
                id: dataset.id,
                version: dataset.version,
                contentDigest: dataset.contentDigest,
                instrumentId: dataset.instrument.instrumentId
            }))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.version - b.version)),
        universe: { id: context.universe.id, version: context.universe.version },
        calendar: { id: context.calendar.id, version: context.calendar.version },
        corporateActions: context.corporateActions ?? []
    };
    const planned: ReadonlyArray<{
        readonly window: WalkForwardWindow;
        readonly parameterSet: WalkForwardParameterSet;
        readonly configuration: BacktestRunConfiguration;
        readonly configurationDigest: string;
    }> = input.windows.flatMap((window) => input.parameterSets.map((parameterSet) => {
        const configuration = derivedConfiguration(baseConfiguration, window, parameterSet);
        validateBacktestRunConfiguration(configuration, context);
        const configurationDigest = sha256Hex(canonicalizeJsonValue({
            configuration,
            window: {
                id: window.id,
                kind: window.kind,
                startAt: window.startAt,
                endAt: window.endAt,
                decisionTimes: window.decisionTimes
            },
            parameterSetId: parameterSet.id,
            executionAssumptions: input.executionAssumptions,
            // The embargo determines which orders may fill in this
            // window, so it is bound into the window digest: the same
            // window with and without the embargo (or with a different
            // embargo end) can never share a digest.
            outOfSampleEmbargo: window.kind === 'out-of-sample'
                ? { policy: WALK_FORWARD_OUT_OF_SAMPLE_EMBARGO_POLICY, endAt: window.endAt }
                : null,
            corporateActionAdjustments,
            datasetVersions: contextProvenance.datasetVersions,
            universe: contextProvenance.universe,
            calendar: contextProvenance.calendar,
            corporateActions: contextProvenance.corporateActions
        }));
        return { window, parameterSet, configuration, configurationDigest };
    }));

    const results: WalkForwardWindowResult[] = [];
    let firstRun: SimulationRunResult | undefined;
    for (const { window, parameterSet, configuration, configurationDigest } of planned) {
        const run = runSimulation({
            configuration,
            context,
            decisionTimes: window.decisionTimes,
            strategy: parameterSet.strategy,
            executionAssumptions: input.executionAssumptions,
            // Ruling 2A embargo: out-of-sample windows only. In-sample
            // windows pass no embargo and schedule fills exactly as
            // before.
            ...(window.kind === 'out-of-sample'
                ? { fillCompletionEmbargoEndAt: window.endAt }
                : {}),
            ...(input.corporateActionAdjustments !== undefined
                ? { corporateActionAdjustments: input.corporateActionAdjustments }
                : {})
        });
        if (firstRun === undefined) {
            firstRun = run;
        }
        const embargoRejectionReasons: readonly string[] = window.kind === 'out-of-sample'
            ? run.decisions.flatMap((decision) =>
                decision.orders.flatMap((order) =>
                    order.shortfallReasons.filter((reason) =>
                        reason.startsWith(FILL_EMBARGO_REJECTION_PREFIX))))
            : [];
        results.push({
            windowId: window.id,
            kind: window.kind,
            startAt: window.startAt,
            endAt: window.endAt,
            decisionTimes: [...window.decisionTimes],
            parameterSetId: parameterSet.id,
            runId: run.runId,
            configurationDigest,
            strategy: { ...run.strategy },
            metrics: {
                initialCapitalMinorUnits: run.metrics.initialCapitalMinorUnits,
                finalPortfolioValueMinorUnits: run.metrics.finalPortfolioValueMinorUnits,
                finalCashMinorUnits: run.metrics.finalCashMinorUnits,
                finalHoldingsValueMinorUnits: run.metrics.finalHoldingsValueMinorUnits,
                terminalValuation: run.metrics.terminalValuation,
                totalReturn: run.metrics.totalReturn,
                totalReturnUnavailableReason: run.metrics.totalReturnUnavailableReason,
                totalCostsMinorUnits: run.metrics.totalCostsMinorUnits,
                totalSlippageMinorUnits: run.metrics.totalSlippageMinorUnits,
                maxDrawdown: run.metrics.maxDrawdown,
                maxDrawdownUnavailableReason: run.metrics.maxDrawdownUnavailableReason,
                xirr: run.metrics.xirr,
                xirrUnavailableReason: run.metrics.xirrUnavailableReason,
                cagr: run.metrics.cagr,
                cagrUnavailableReason: run.metrics.cagrUnavailableReason
            },
            corporateActionAdjustments: { ...run.corporateActionAdjustments },
            corporateActionAdjustmentsApplied: [...run.corporateActionAdjustmentsApplied],
            outOfSampleEmbargo: window.kind === 'out-of-sample'
                ? {
                    endAt: window.endAt,
                    rejectedOrderCount: embargoRejectionReasons.length,
                    rejectionReasons: embargoRejectionReasons
                }
                : null,
            survivorshipBiasStatement: run.survivorshipBiasStatement,
            limitations: [...run.limitations]
        });
    }

    const aggregates: WalkForwardKindAggregate[] = input.parameterSets.flatMap((parameterSet) => (
        (['in-sample', 'out-of-sample'] as const).map((kind) => {
            const kindResults = results.filter((result) => result.parameterSetId === parameterSet.id && result.kind === kind);
            return {
                parameterSetId: parameterSet.id,
                kind,
                windowCount: kindResults.length,
                totalReturn: summarizeMetric(kindResults.map((result) => result.metrics.totalReturn), 'window'),
                maxDrawdown: summarizeMetric(kindResults.map((result) => result.metrics.maxDrawdown), 'window'),
                xirr: summarizeMetric(kindResults.map((result) => result.metrics.xirr), 'window'),
                cagr: summarizeMetric(kindResults.map((result) => result.metrics.cagr), 'window')
            };
        })
    ));

    const outOfSampleAggregates = aggregates.filter((aggregate) => aggregate.kind === 'out-of-sample');
    const parameterStability: WalkForwardParameterStability = input.parameterSets.length < 2
        ? {
            evaluatedParameterSetCount: input.parameterSets.length,
            outOfSampleMeanTotalReturn: null,
            outOfSampleMeanMaxDrawdown: null,
            unavailableReason: `Parameter stability across candidate sets requires at least two parameter sets; only ${String(input.parameterSets.length)} was supplied.`
        }
        : {
            evaluatedParameterSetCount: input.parameterSets.length,
            outOfSampleMeanTotalReturn: summarizeMetric(
                outOfSampleAggregates.map((aggregate) => aggregate.totalReturn.mean), 'candidate parameter set'
            ),
            outOfSampleMeanMaxDrawdown: summarizeMetric(
                outOfSampleAggregates.map((aggregate) => aggregate.maxDrawdown.mean), 'candidate parameter set'
            ),
            unavailableReason: null
        };

    if (firstRun === undefined) {
        throw new RangeError('Walk-forward evaluation produced no window results; the evaluation cannot continue.');
    }
    const evaluationDigest = sha256Hex(canonicalizeJsonValue({
        evaluationId: input.evaluationId,
        evaluationVersion: WALK_FORWARD_EVALUATION_VERSION,
        // The whole base configuration (initial capital, execution and
        // cost policies, dataset/universe/calendar selection), not
        // just its id: two evaluations that differ in any of these
        // must not share a digest.
        baseConfiguration,
        recordedAtCutoff: baseConfiguration.recordedAtCutoff,
        windows: input.windows.map((window) => ({
            id: window.id,
            kind: window.kind,
            startAt: window.startAt,
            endAt: window.endAt,
            decisionTimes: window.decisionTimes
        })),
        parameterSets: input.parameterSets.map((parameterSet) => ({
            id: parameterSet.id,
            strategy: {
                id: parameterSet.strategy.id,
                version: parameterSet.strategy.version,
                implementationDigest: parameterSet.strategy.implementationDigest,
                parametersDigest: parameterSet.strategy.parametersDigest
            }
        })),
        executionAssumptions: input.executionAssumptions,
        outOfSampleEmbargoPolicy: WALK_FORWARD_OUT_OF_SAMPLE_EMBARGO_POLICY,
        corporateActionAdjustments,
        datasetVersions: firstRun.datasetVersions,
        universe: contextProvenance.universe,
        calendar: contextProvenance.calendar,
        corporateActions: contextProvenance.corporateActions
    }));

    // The no-optimisation statement is the ranking-aware variant only
    // when the caller requested the descriptive ranking step; the
    // default result (no ranking requested) is identical to before,
    // including the statement that the evaluation selects, ranks or
    // recommends no parameter set.
    const noOptimisationStatement =
        input.ranking === undefined
            ? NO_OPTIMISATION_STATEMENT
            : NO_OPTIMISATION_STATEMENT_WITH_RANKING;
    const result: WalkForwardEvaluationResult = {
        evaluationId: input.evaluationId,
        evaluationDigest,
        engineVersion: SIMULATION_ENGINE_VERSION,
        executionTiming: SIMULATION_EXECUTION_TIMING,
        executionTimingLimitation: firstRun.executionTimingLimitation,
        baseConfigurationId: baseConfiguration.id,
        recordedAtCutoff: baseConfiguration.recordedAtCutoff,
        datasetVersions: [...firstRun.datasetVersions],
        universe: { id: context.universe.id, version: context.universe.version },
        calendar: { id: context.calendar.id, version: context.calendar.version },
        windows: input.windows.map((window) => ({
            id: window.id,
            kind: window.kind,
            startAt: window.startAt,
            endAt: window.endAt,
            decisionTimes: [...window.decisionTimes]
        })),
        parameterSetIds: input.parameterSets.map((parameterSet) => parameterSet.id),
        results,
        aggregates,
        parameterStability,
        survivorshipBiasStatement: [...new Set(results.map((result) => result.survivorshipBiasStatement))].join(' '),
        corporateActionLimitation: firstRun.corporateActionLimitation,
        corporateActionAdjustments: { ...corporateActionAdjustments },
        corporateActionAdjustmentLimitation: firstRun.corporateActionAdjustmentLimitation,
        noOptimisationStatement,
        limitations: [
            ...WALK_FORWARD_LIMITATIONS.map((limitation) =>
                limitation.startsWith('Parameter-stability figures are descriptive dispersion')
                    && input.stability !== undefined
                    ? WALK_FORWARD_STABILITY_LIMITATION_WITH_ASSESSMENT
                    : limitation),
            noOptimisationStatement
        ]
    };
    if (input.ranking === undefined && input.stability === undefined) {
        return result;
    }
    // The ranking runs over the finished result's aggregates only: it
    // re-runs no window, changes no metric and does not enter the
    // evaluation digest. The request was validated up front, so a
    // failure here would mean the just-computed aggregates are malformed;
    // the evaluation throws rather than returning a result with a
    // silently missing ranking.
    let assessed = result;
    if (input.ranking !== undefined) {
        const parameterRanking = rankWalkForwardParameterSets({
            evaluation: assessed,
            kind: input.ranking.kind,
            metric: input.ranking.metric,
            direction: input.ranking.direction,
        });
        assessed = { ...assessed, parameterRanking };
    }
    // The stability assessment runs over the finished result's aggregates
    // only, under the same rules as the ranking: it re-runs no window,
    // changes no metric, selects nothing, and does not enter the
    // evaluation digest.
    if (input.stability !== undefined) {
        const stabilityAssessment = assessWalkForwardStability({
            evaluation: assessed,
            thresholds: input.stability.thresholds,
            minimumOutOfSampleValues: input.stability.minimumOutOfSampleValues,
        });
        assessed = { ...assessed, stabilityAssessment };
    }
    return assessed;
}
