/**
 * In-process automation timer (WP30-17, owner ruling B, 1h).
 *
 * While the host process runs, tick the durable scheduler exactly
 * every 3,600 seconds — the ruled cadence, not a tunable default:
 * this module accepts no interval option, and a caller passing one
 * is refused. Changing cadence is an owner ruling, not code drift.
 *
 * Allowlist only. A timer tick is scoped (via `tick({ onlyJobIds })`)
 * to active jobs whose workflow kind is one of the five ruled safe
 * local templates, carrying no external-notification consent, and
 * supplying every owner-entered input the template requires. Every
 * other active job — non-allowlisted kinds (`failed-import`,
 * `risk-monitor`, `report`), legacy jobs with external consent, jobs
 * missing a required input — is listed as refused with its reason
 * and is never auto-run. Manual tick / run-now are unchanged and
 * remain the human-approved path for everything else. Nothing here
 * sends externally, trades, moves money, or mutates records beyond
 * each template's stated local report/prompt record.
 *
 * Serialisation precondition (17-0): the durable scheduler rejects
 * overlapping tick/run-now dispatch with `job-conflict` and keeps
 * cancellation terminal; that is verified by the dispatch and
 * cancellation tests on this base. This timer additionally guards
 * its own overlap: an interval firing while a timer tick is still
 * running is recorded and skipped, never overlapped. A manual tick
 * racing a timer tick surfaces as a recorded conflict, not a crash,
 * and the next hourly boundary still fires.
 *
 * Single-instance posture: one server process per data dir / store.
 * Cross-process tick safety is explicitly not claimed (side-store
 * single-writer limitation); do not run two timers, or two servers,
 * against one automation store.
 *
 * Missed runs: the first tick is at start + 1h (no start-up burst).
 * That first-tick timing and the snapshot template's prompt-only
 * behaviour are the §9.5 RECOMMENDED defaults, not yet an owner
 * ruling: they are implemented fail-closed (no burst, no automatic
 * snapshot capture) and the wiring slice must record the owner's
 * §9.5 decision before/at wiring rather than treating either as
 * decided. Jobs already due when the timer starts or resumes are
 * reported once per job in `missedReports` (not burst-caught-up);
 * the next tick then applies each job's own owner-chosen misfire
 * policy (run-once collapse or skip) exactly as a manual tick would.
 * Pause/resume is owner control, persisted in the durable store
 * (`timerPause`, audited `timer.paused`/`timer.resumed`) so a pause
 * survives restart and side-store backup/restore; `start()` on a
 * restored pause schedules nothing until explicit `resume()`, and
 * `stop()` (host shutdown) never clears a persisted pause. Pausing
 * does not cancel a tick already in flight, and an explicit manual
 * tick (`tickNow()` / the manual tick route) remains available
 * while paused through the same serialisation guard. The interval
 * handle is `unref`ed where the host supports it, so the timer
 * never keeps a draining process alive past graceful shutdown;
 * hosts must still call `stop()`.
 *
 * Opt-in wiring (17-B, after the serve.mjs owner slice merges) is
 * deliberately not done here: the host constructs the timer over
 * its existing durable automation instance, calls `start()` after
 * listen and `stop()` on graceful shutdown, and surfaces
 * `status()` (last/next tick, missed, refused) in the review desk.
 */

import { requireCanonicalTimestamp } from './contracts.js';
import {
    validateDurableJobDefinition,
    type AutomationWorkflowKind,
    type DurableAutomation,
    type DurableJob,
    type TickResult,
} from './durable-automation.js';

/** Ruled cadence: exactly one hour. Not configurable. */
export const AUTOMATION_TIMER_INTERVAL_SECONDS = 3_600;
export const AUTOMATION_TIMER_INTERVAL_MS = AUTOMATION_TIMER_INTERVAL_SECONDS * 1_000;

export type AutomationTimerTemplateId =
    | 'data-freshness-check'
    | 'snapshot-capture-prompt'
    | 'backup-verification'
    | 'reconciliation-report'
    | 'renewal-lookahead';

export interface AutomationTimerRequiredInput {
    readonly key: string;
    readonly kind: 'positive-number' | 'positive-integer' | 'non-negative-integer';
    readonly description: string;
    /** Inclusive upper bound where the evaluator enforces one. */
    readonly max?: number;
}

export interface AutomationTimerTemplate {
    readonly id: AutomationTimerTemplateId;
    readonly workflowKind: AutomationWorkflowKind;
    /** Owner-entered inputs; absent/invalid fails closed, never defaulted. */
    readonly requiredInputs: readonly AutomationTimerRequiredInput[];
    /** The only record a run may write, beyond scheduler run/audit state. */
    readonly statedOutput: string;
    readonly mutationScope: 'local-report-record-only' | 'local-prompt-record-only';
}

/** Closed allowlist: the five ruled templates and nothing else. */
export const AUTOMATION_TIMER_TEMPLATES: readonly AutomationTimerTemplate[] = Object.freeze([
    Object.freeze({
        id: 'data-freshness-check',
        workflowKind: 'freshness',
        requiredInputs: Object.freeze([
            Object.freeze({
                key: 'maxAgeHours',
                kind: 'positive-number',
                description: 'Owner-entered staleness budget in hours.',
            }),
        ]),
        statedOutput:
            'Freshness report run record (ages vs owner budget); local alert on attention.',
        mutationScope: 'local-report-record-only',
    }),
    Object.freeze({
        id: 'snapshot-capture-prompt',
        workflowKind: 'snapshot',
        requiredInputs: Object.freeze([
            Object.freeze({
                key: 'maxAgeHours',
                kind: 'positive-number',
                description: 'Owner-entered snapshot-age budget in hours.',
            }),
        ]),
        statedOutput:
            'Prompt record only (run/alert in the review desk). No snapshot is captured automatically.',
        mutationScope: 'local-prompt-record-only',
    }),
    Object.freeze({
        id: 'backup-verification',
        workflowKind: 'backup-verification',
        requiredInputs: Object.freeze([
            Object.freeze({
                key: 'maxAgeHours',
                kind: 'positive-number',
                description: 'Owner-entered verification-age budget in hours.',
            }),
        ]),
        statedOutput:
            'Non-destructive verification report run record. Backups are never deleted, pruned or rotated.',
        mutationScope: 'local-report-record-only',
    }),
    Object.freeze({
        id: 'reconciliation-report',
        workflowKind: 'reconciliation-exceptions',
        requiredInputs: Object.freeze([
            Object.freeze({
                key: 'maxExceptions',
                kind: 'non-negative-integer',
                description: 'Owner-entered open-exception budget (explicit zero allowed).',
            }),
        ]),
        statedOutput:
            'Reconciliation report run record; candidates stay review-required, nothing auto-resolved.',
        mutationScope: 'local-report-record-only',
    }),
    Object.freeze({
        id: 'renewal-lookahead',
        workflowKind: 'renewal-lookahead',
        requiredInputs: Object.freeze([
            Object.freeze({
                key: 'lookaheadWindowDays',
                kind: 'positive-integer',
                description: 'Owner-entered lookahead window in days (1-3660).',
                max: 3_660,
            }),
        ]),
        statedOutput: 'Local renewal lookahead report run record; no external notification.',
        mutationScope: 'local-report-record-only',
    }),
] satisfies readonly AutomationTimerTemplate[]);

const TEMPLATE_BY_KIND: ReadonlyMap<AutomationWorkflowKind, AutomationTimerTemplate> = new Map(
    AUTOMATION_TIMER_TEMPLATES.map((template) => [template.workflowKind, template]),
);

export class AutomationTimerError extends Error {
    public readonly code: 'invalid-definition' | 'invalid-state' | 'not-allowlisted';

    public constructor(
        code: 'invalid-definition' | 'invalid-state' | 'not-allowlisted',
        message: string,
    ) {
        super(message);
        this.name = 'AutomationTimerError';
        this.code = code;
    }
}

function fail(
    code: 'invalid-definition' | 'invalid-state' | 'not-allowlisted',
    message: string,
): never {
    throw new AutomationTimerError(code, message);
}

function inputSatisfied(
    input: Readonly<Record<string, unknown>> | undefined,
    required: AutomationTimerRequiredInput,
): boolean {
    const value = input?.[required.key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return false;
    }
    if (required.max !== undefined && value > required.max) {
        return false;
    }
    switch (required.kind) {
        case 'positive-number':
            return value > 0;
        case 'positive-integer':
            return Number.isSafeInteger(value) && value >= 1;
        case 'non-negative-integer':
            return Number.isSafeInteger(value) && value >= 0;
    }
}

export interface TimerJobEligibility {
    readonly jobId: string;
    readonly eligible: boolean;
    readonly templateId: AutomationTimerTemplateId | null;
    /** Empty when eligible; otherwise every refusal reason, named. */
    readonly reasons: readonly string[];
}

/**
 * Whether the timer may auto-run this job. Paused/cancelled jobs are
 * not eligible (owner state), with that stated as the reason.
 */
export function timerJobEligibility(job: DurableJob): TimerJobEligibility {
    const reasons: string[] = [];
    const template = TEMPLATE_BY_KIND.get(job.definition.workflowKind);
    if (job.status !== 'active') {
        reasons.push(`job is ${job.status}`);
    }
    if (template === undefined) {
        reasons.push(
            `workflow kind "${job.definition.workflowKind}" is not on the WP30-17 timer allowlist`,
        );
    }
    if (job.definition.externalConsent !== undefined) {
        reasons.push('job carries external-notification consent; timer jobs are local-record only');
    }
    if (template !== undefined) {
        for (const required of template.requiredInputs) {
            if (!inputSatisfied(job.definition.input, required)) {
                reasons.push(
                    `missing or invalid owner-entered input "${required.key}" (${required.description})`,
                );
            }
        }
    }
    return Object.freeze({
        jobId: job.definition.jobId,
        eligible: reasons.length === 0,
        templateId: template?.id ?? null,
        reasons: Object.freeze(reasons),
    });
}

/**
 * Define a job the timer may auto-run. Refuses, at creation time,
 * non-allowlisted kinds, external consent/channels, and missing
 * owner inputs — the same checks `timerJobEligibility` re-applies
 * at every tick for legacy/pre-existing jobs (defence in depth).
 */
export function defineAllowlistedTimerJob(
    automation: DurableAutomation,
    definition: unknown,
    options?: { at?: string; actor?: string },
): DurableJob {
    const validated = validateDurableJobDefinition(definition);
    const template = TEMPLATE_BY_KIND.get(validated.workflowKind);
    if (template === undefined) {
        fail(
            'not-allowlisted',
            `Job ${validated.jobId}: workflow kind "${validated.workflowKind}" is not on the ` +
                'WP30-17 timer allowlist; it may only be run by explicit manual tick.',
        );
    }
    if (validated.externalConsent !== undefined) {
        fail(
            'not-allowlisted',
            `Job ${validated.jobId}: timer jobs are local-record only; external-notification ` +
                'consent is refused.',
        );
    }
    for (const required of template.requiredInputs) {
        if (!inputSatisfied(validated.input, required)) {
            fail(
                'invalid-definition',
                `Job ${validated.jobId}: template "${template.id}" requires owner-entered ` +
                    `input "${required.key}" (${required.description}); no default is applied.`,
            );
        }
    }
    return automation.defineJob(validated, options);
}

export interface AutomationTimerMissedReport {
    readonly jobId: string;
    readonly templateId: AutomationTimerTemplateId;
    /** Earliest scheduled instant already due when reported. */
    readonly dueSince: string;
    readonly reportedAt: string;
    readonly context: 'timer-start' | 'timer-resume';
}

export interface AutomationTimerTickSummary {
    readonly asOf: string;
    readonly eligibleJobIds: readonly string[];
    readonly refusedJobs: readonly TimerJobEligibility[];
    readonly executedRunIds: readonly string[];
    readonly skippedRunIds: readonly string[];
    readonly recoveredRunIds: readonly string[];
}

export type AutomationTimerState = 'stopped' | 'running' | 'paused';

export interface AutomationTimerStatus {
    readonly state: AutomationTimerState;
    readonly intervalSeconds: typeof AUTOMATION_TIMER_INTERVAL_SECONDS;
    readonly templates: readonly AutomationTimerTemplateId[];
    readonly startedAt: string | null;
    readonly pausedAt: string | null;
    readonly lastTickAt: string | null;
    readonly nextTickAt: string | null;
    readonly tickInFlight: boolean;
    /** Interval firings skipped because a tick was still running. */
    readonly overlapSkips: number;
    readonly lastOverlapAt: string | null;
    readonly lastTick: AutomationTimerTickSummary | null;
    /** Last tick failure (e.g. manual-tick conflict); timer keeps running. */
    readonly lastError: string | null;
    readonly missedReports: readonly AutomationTimerMissedReport[];
    /** Active jobs the timer will not auto-run, with reasons (live view). */
    readonly refusedJobs: readonly TimerJobEligibility[];
}

export interface AutomationTimer {
    start(): AutomationTimerStatus;
    pause(): AutomationTimerStatus;
    resume(): AutomationTimerStatus;
    stop(): AutomationTimerStatus;
    status(): AutomationTimerStatus;
    /**
     * Run one allowlist-scoped tick now (the same code path the
     * interval fires). Exposed for hosts/tests; cadence is unaffected.
     * Rejects with `invalid-state` if a timer tick is already running.
     */
    tickNow(): Promise<AutomationTimerTickSummary>;
}

export interface AutomationTimerOptions {
    readonly automation: DurableAutomation;
    readonly now?: () => string;
    readonly actor?: string;
    /** Injectable for fake-timer tests; defaults to the global timers. */
    readonly setIntervalFn?: (callback: () => void, ms: number) => unknown;
    readonly clearIntervalFn?: (handle: unknown) => void;
    readonly onTick?: (summary: AutomationTimerTickSummary) => void;
    readonly onError?: (error: unknown) => void;
}

export function createAutomationTimer(options: AutomationTimerOptions): AutomationTimer {
    const rawOptions: unknown = options;
    const rawAutomation: unknown =
        typeof rawOptions === 'object' && rawOptions !== null
            ? (rawOptions as Record<string, unknown>)['automation']
            : null;
    if (
        typeof rawOptions !== 'object' ||
        rawOptions === null ||
        typeof rawAutomation !== 'object' ||
        rawAutomation === null ||
        typeof options.automation.tick !== 'function' ||
        typeof options.automation.listJobs !== 'function' ||
        typeof options.automation.timerPausedAt !== 'function' ||
        typeof options.automation.setTimerPaused !== 'function'
    ) {
        fail('invalid-definition', 'createAutomationTimer requires a durable automation instance.');
    }
    // Cadence is ruled, not configurable: refuse smuggled overrides.
    for (const key of ['intervalMs', 'intervalSeconds', 'cadenceMs', 'everyMs']) {
        if (key in options) {
            fail(
                'invalid-definition',
                `Automation timer cadence is fixed at ${String(AUTOMATION_TIMER_INTERVAL_SECONDS)}s ` +
                    `(WP30-17 ruling B); option "${key}" is refused.`,
            );
        }
    }
    const automation = options.automation;
    const now = options.now ?? ((): string => new Date().toISOString());
    const actor = options.actor ?? 'automation.timer';
    const setIntervalFn =
        options.setIntervalFn ??
        ((callback: () => void, ms: number): unknown => setInterval(callback, ms));
    const clearIntervalFn =
        options.clearIntervalFn ??
        ((handle: unknown): void => {
            clearInterval(handle as ReturnType<typeof setInterval>);
        });

    // A persisted owner pause is restored, never silently dropped:
    // the timer constructs paused and start() schedules nothing
    // until explicit resume().
    const restoredPauseAt = automation.timerPausedAt();
    let state: AutomationTimerState = restoredPauseAt === null ? 'stopped' : 'paused';
    let pauseRestored = restoredPauseAt !== null;
    let handle: unknown = null;
    let startedAt: string | null = null;
    let pausedAt: string | null = restoredPauseAt;
    let lastTickAt: string | null = null;
    let nextTickAt: string | null = null;
    let tickInFlight = false;
    let overlapSkips = 0;
    let lastOverlapAt: string | null = null;
    let lastTick: AutomationTimerTickSummary | null = null;
    let lastError: string | null = null;
    const missedReports: AutomationTimerMissedReport[] = [];
    const MAX_MISSED_REPORTS = 200;

    function timestamp(): string {
        try {
            return requireCanonicalTimestamp(now(), 'now');
        } catch {
            return fail('invalid-definition', 'Timer clock must return a canonical UTC timestamp.');
        }
    }

    function refusedJobs(): TimerJobEligibility[] {
        return automation
            .listJobs()
            .filter((job) => job.status === 'active')
            .map(timerJobEligibility)
            .filter((entry) => !entry.eligible);
    }

    function reportMissed(at: string, context: 'timer-start' | 'timer-resume'): void {
        for (const job of automation.listJobs()) {
            const eligibility = timerJobEligibility(job);
            if (!eligibility.eligible || eligibility.templateId === null) {
                continue;
            }
            if (job.nextRunAt <= at) {
                missedReports.push(
                    Object.freeze({
                        jobId: job.definition.jobId,
                        templateId: eligibility.templateId,
                        dueSince: job.nextRunAt,
                        reportedAt: at,
                        context,
                    }),
                );
                if (missedReports.length > MAX_MISSED_REPORTS) {
                    missedReports.splice(0, missedReports.length - MAX_MISSED_REPORTS);
                }
            }
        }
    }

    async function runTick(): Promise<AutomationTimerTickSummary> {
        const asOf = timestamp();
        const jobs = automation.listJobs();
        const eligibleJobIds = jobs
            .map(timerJobEligibility)
            .filter((entry) => entry.eligible)
            .map((entry) => entry.jobId);
        const refused = refusedJobs();
        const result: TickResult = await automation.tick({
            asOf,
            actor,
            onlyJobIds: eligibleJobIds,
        });
        const summary: AutomationTimerTickSummary = Object.freeze({
            asOf,
            eligibleJobIds: Object.freeze(eligibleJobIds),
            refusedJobs: Object.freeze(refused),
            executedRunIds: result.executedRunIds,
            skippedRunIds: result.skippedRunIds,
            recoveredRunIds: result.recoveredRunIds,
        });
        lastTickAt = asOf;
        lastTick = summary;
        lastError = null;
        // A host callback fault must not reclassify a completed tick
        // as failed (or crash the interval path below).
        try {
            options.onTick?.(summary);
        } catch {
            // Recorded tick state above stands; callback is host code.
        }
        return summary;
    }

    function fire(): void {
        if (state !== 'running') {
            return;
        }
        let firedAt: string;
        try {
            firedAt = timestamp();
        } catch (error) {
            // A broken host clock must not throw out of the interval
            // callback into the host process. Record it, keep the
            // anchored boundary advancing, and let the next hourly
            // firing retry with a (presumably repaired) clock.
            lastError = error instanceof Error ? error.message : String(error);
            if (nextTickAt !== null) {
                nextTickAt = new Date(
                    Date.parse(nextTickAt) + AUTOMATION_TIMER_INTERVAL_MS,
                ).toISOString();
            }
            try {
                options.onError?.(error);
            } catch {
                // Host callback fault; the recorded error stands.
            }
            return;
        }
        // Boundaries stay anchored to start/resume + k * 1h.
        nextTickAt = new Date(
            Date.parse(nextTickAt ?? firedAt) + AUTOMATION_TIMER_INTERVAL_MS,
        ).toISOString();
        if (tickInFlight) {
            overlapSkips += 1;
            lastOverlapAt = firedAt;
            return;
        }
        tickInFlight = true;
        void runTick()
            .catch((error: unknown) => {
                // Includes job-conflict from a racing manual tick:
                // recorded, never fatal, next boundary still fires.
                lastError = error instanceof Error ? error.message : String(error);
                try {
                    options.onError?.(error);
                } catch {
                    // Host callback fault; never an unhandled rejection.
                }
            })
            .finally(() => {
                tickInFlight = false;
            });
    }

    function schedule(from: string): void {
        nextTickAt = new Date(Date.parse(from) + AUTOMATION_TIMER_INTERVAL_MS).toISOString();
        handle = setIntervalFn(fire, AUTOMATION_TIMER_INTERVAL_MS);
        const maybeUnref = (handle as { unref?: unknown } | null)?.unref;
        if (typeof maybeUnref === 'function') {
            (maybeUnref as () => void).call(handle);
        }
    }

    function unschedule(): void {
        if (handle !== null) {
            clearIntervalFn(handle);
            handle = null;
        }
        nextTickAt = null;
    }

    function status(): AutomationTimerStatus {
        return Object.freeze({
            state,
            intervalSeconds: AUTOMATION_TIMER_INTERVAL_SECONDS,
            templates: Object.freeze(AUTOMATION_TIMER_TEMPLATES.map((template) => template.id)),
            startedAt,
            pausedAt,
            lastTickAt,
            nextTickAt,
            tickInFlight,
            overlapSkips,
            lastOverlapAt,
            lastTick,
            lastError,
            missedReports: Object.freeze([...missedReports]),
            refusedJobs: Object.freeze(refusedJobs()),
        });
    }

    return {
        start(): AutomationTimerStatus {
            if (state === 'running') {
                return status();
            }
            if (state === 'paused') {
                if (pauseRestored) {
                    // Host start under a persisted owner pause:
                    // respect it, schedule nothing, do not crash
                    // the host. Explicit resume() is the only exit.
                    return status();
                }
                fail(
                    'invalid-state',
                    'Automation timer is paused; resume() it instead of start().',
                );
            }
            // A pause persisted after construction (e.g. restored
            // store) is likewise respected, never scheduled over.
            const persistedAt = automation.timerPausedAt();
            if (persistedAt !== null) {
                state = 'paused';
                pausedAt = persistedAt;
                pauseRestored = true;
                return status();
            }
            const at = timestamp();
            // Schedule before committing state: if the host timer
            // throws, the timer must not claim to be running with no
            // interval behind it (a later start() would no-op).
            state = 'running';
            try {
                schedule(at);
            } catch (error) {
                state = 'stopped';
                handle = null;
                nextTickAt = null;
                throw error;
            }
            startedAt = at;
            pausedAt = null;
            reportMissed(at, 'timer-start');
            return status();
        },
        pause(): AutomationTimerStatus {
            if (state !== 'running') {
                fail('invalid-state', `Automation timer is ${state}; only a running timer pauses.`);
            }
            // Timestamp first: a broken clock must not strand a
            // running-labelled timer with its interval already cleared.
            const at = timestamp();
            // Persist before unscheduling: if the store write fails
            // the timer stays truthfully running rather than
            // claiming a pause a restart would silently drop.
            const persistedAt = automation.setTimerPaused(at, { actor, at });
            unschedule();
            pausedAt = persistedAt ?? at;
            pauseRestored = false;
            state = 'paused';
            return status();
        },
        resume(): AutomationTimerStatus {
            if (state !== 'paused') {
                fail('invalid-state', `Automation timer is ${state}; only a paused timer resumes.`);
            }
            const at = timestamp();
            state = 'running';
            try {
                schedule(at);
                // Clear the persisted pause only once scheduling
                // succeeded; if clearing fails, roll back to paused
                // so store and timer never disagree.
                automation.setTimerPaused(null, { actor, at });
            } catch (error) {
                unschedule();
                state = 'paused';
                throw error;
            }
            pausedAt = null;
            pauseRestored = false;
            startedAt ??= at;
            reportMissed(at, 'timer-resume');
            return status();
        },
        stop(): AutomationTimerStatus {
            unschedule();
            // Host shutdown is not an owner resume: a persisted
            // pause survives stop() and the next start().
            const persistedAt = automation.timerPausedAt();
            if (persistedAt !== null) {
                state = 'paused';
                pausedAt = persistedAt;
                pauseRestored = true;
            } else {
                state = 'stopped';
                pausedAt = null;
                pauseRestored = false;
            }
            return status();
        },
        status,
        async tickNow(): Promise<AutomationTimerTickSummary> {
            if (tickInFlight) {
                fail('invalid-state', 'An automation timer tick is already in progress.');
            }
            tickInFlight = true;
            try {
                return await runTick();
            } catch (error) {
                lastError = error instanceof Error ? error.message : String(error);
                throw error;
            } finally {
                tickInFlight = false;
            }
        },
    };
}
