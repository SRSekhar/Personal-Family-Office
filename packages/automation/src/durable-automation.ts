/**
 * Durable automation integration (Mission R closure, slice B).
 *
 * Builds the persistent scheduler the Day-8 contracts deliberately
 * left to the host: job definitions and run history survive process
 * restarts in a checksum-sealed store (JSON file or in-memory,
 * atomic saves, structural validation on load, never silently reset
 * when corrupt), a scheduler `tick` fires due jobs, missed runs are
 * recovered under the job's misfire policy, failed attempts retry
 * with durable exponential backoff, jobs can be paused/resumed/
 * cancelled, queued or running runs can be cancelled, exhausted runs land in a
 * dead-letter list that can be requeued as a new linked run, and
 * every transition is written to an append-only audit log.
 *
 * Crash recovery: a run is persisted as `running` before its handler
 * is invoked. If the process dies mid-handler, the next construction
 * (single-writer assumption, documented on the factory) finds the
 * orphaned `running` run and requeues it while its retry budget
 * lasts, otherwise dead-letters it — the attempt is never lost and
 * never silently marked succeeded.
 *
 * Workflows: freshness, failed-import, snapshot, risk-monitor,
 * report, backup-verification and reconciliation-exceptions. Pure
 * evaluators over caller-supplied observations are exported, plus a
 * handler factory over caller-supplied observation providers.
 * Missing evidence is an attention outcome, never a silent pass, and
 * no threshold is invented: every budget comes from the caller.
 *
 * Notifications: failure/attention alerts are local records. An
 * external notification intent is created only when the job carries
 * an explicit, unexpired, unrevoked consent record, and it is handed
 * to an injected delivery adapter; with no adapter it stays
 * `blocked-no-delivery-adapter`. Nothing is sent externally by this
 * module itself, and a job naming an external channel without
 * consent is refused at definition time.
 *
 * `createAutomationRouteHandler` is a server-route-ready adapter: a
 * pure request/response function the dashboard server can mount
 * without this package depending on any HTTP framework.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
    closeSync,
    existsSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

import {
    AutomationError,
    canonicalJson,
    requireCanonicalTimestamp,
    requireId,
    requireNonEmptyString,
    requirePayload,
    requirePositiveInteger,
    type AlertRecord,
    type Payload,
} from './contracts.js';
import {
    defineScheduledJob,
    jobDueState,
    nextRunAfter,
    type JobSchedule,
    type ScheduledJob,
} from './scheduled-jobs.js';
import { computeBackoffMs, type RetryPolicy } from './workflow.js';

/* ------------------------------------------------------------------ */
/* Workflow kinds and pure evaluators                                  */
/* ------------------------------------------------------------------ */

export type AutomationWorkflowKind =
    | 'freshness'
    | 'failed-import'
    | 'snapshot'
    | 'risk-monitor'
    | 'report'
    | 'backup-verification'
    | 'reconciliation-exceptions'
    | 'renewal-lookahead';

export const AUTOMATION_WORKFLOW_KINDS: readonly AutomationWorkflowKind[] = [
    'freshness',
    'failed-import',
    'snapshot',
    'risk-monitor',
    'report',
    'backup-verification',
    'reconciliation-exceptions',
    'renewal-lookahead',
];

/** Handler output: flat payload; `alert: true` raises a local alert. */
export type AutomationOutcome = Payload;

function outcome(fields: Record<string, string | number | boolean | null>): AutomationOutcome {
    return requirePayload(fields, 'automation outcome');
}

function ageHours(observedAt: string, asOf: string): number {
    return Math.floor(((Date.parse(asOf) - Date.parse(observedAt)) / 3_600_000) * 1000) / 1000;
}

export interface FreshnessObservation {
    readonly subject: string;
    readonly observedAt: string | null;
    readonly maxAgeHours: number;
}

export function evaluateFreshness(
    observation: FreshnessObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    if (observation.observedAt === null) {
        return outcome({
            workflow: 'freshness',
            subject: observation.subject,
            status: 'evidence-missing',
            alert: true,
            ageHours: null,
            maxAgeHours: observation.maxAgeHours,
        });
    }
    requireCanonicalTimestamp(observation.observedAt, 'observedAt');
    const age = ageHours(observation.observedAt, asOf);
    const status = age < 0 ? 'future-dated' : age > observation.maxAgeHours ? 'stale' : 'fresh';
    return outcome({
        workflow: 'freshness',
        subject: observation.subject,
        status,
        alert: status !== 'fresh',
        ageHours: age,
        maxAgeHours: observation.maxAgeHours,
        observedAt: observation.observedAt,
    });
}

export interface FailedImportObservation {
    readonly importId: string;
    /** Caller-reported import status; unknown values never pass. */
    readonly status: string | null;
    readonly failedRowCount: number | null;
}

export function evaluateFailedImport(
    observation: FailedImportObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    const known = observation.status === 'succeeded' || observation.status === 'failed';
    const alert =
        !known || observation.status === 'failed' || (observation.failedRowCount ?? 0) > 0;
    return outcome({
        workflow: 'failed-import',
        importId: observation.importId,
        status: known ? observation.status : 'evidence-missing',
        alert,
        failedRowCount: observation.failedRowCount,
    });
}

export interface SnapshotObservation {
    readonly snapshotAt: string | null;
    readonly maxAgeHours: number;
    /** Null = checksum never verified; that is attention, not a pass. */
    readonly checksumVerified: boolean | null;
}

export function evaluateSnapshot(
    observation: SnapshotObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    if (observation.snapshotAt === null) {
        return outcome({
            workflow: 'snapshot',
            status: 'evidence-missing',
            alert: true,
            ageHours: null,
            checksumVerified: observation.checksumVerified,
        });
    }
    requireCanonicalTimestamp(observation.snapshotAt, 'snapshotAt');
    const age = ageHours(observation.snapshotAt, asOf);
    const status =
        age < 0
            ? 'future-dated'
            : observation.checksumVerified !== true
              ? 'checksum-unverified'
              : age > observation.maxAgeHours
                ? 'stale'
                : 'ok';
    return outcome({
        workflow: 'snapshot',
        status,
        alert: status !== 'ok',
        ageHours: age,
        maxAgeHours: observation.maxAgeHours,
        checksumVerified: observation.checksumVerified,
        snapshotAt: observation.snapshotAt,
    });
}

export interface RiskMonitorObservation {
    readonly subject: string;
    readonly driftBps: number | null;
    readonly maxDriftBps: number;
    readonly leverageBps: number | null;
    readonly maxLeverageBps: number | null;
}

export function evaluateRiskMonitor(
    observation: RiskMonitorObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    const driftBreach =
        observation.driftBps !== null && Math.abs(observation.driftBps) > observation.maxDriftBps;
    const leverageBreach =
        observation.leverageBps !== null &&
        observation.maxLeverageBps !== null &&
        observation.leverageBps > observation.maxLeverageBps;
    const missing =
        observation.driftBps === null ||
        (observation.maxLeverageBps !== null && observation.leverageBps === null);
    const status = driftBreach || leverageBreach ? 'breach' : missing ? 'evidence-missing' : 'ok';
    return outcome({
        workflow: 'risk-monitor',
        subject: observation.subject,
        status,
        alert: status !== 'ok',
        driftBps: observation.driftBps,
        maxDriftBps: observation.maxDriftBps,
        leverageBps: observation.leverageBps,
        maxLeverageBps: observation.maxLeverageBps,
    });
}

export interface ReportObservation {
    readonly periodLabel: string;
    readonly sectionsPresent: readonly string[];
    readonly sectionsRequired: readonly string[];
}

export function evaluateReport(observation: ReportObservation, asOf: string): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    const present = new Set(observation.sectionsPresent);
    const missing = observation.sectionsRequired.filter((section) => !present.has(section));
    return outcome({
        workflow: 'report',
        periodLabel: observation.periodLabel,
        status: missing.length === 0 ? 'complete' : 'incomplete',
        alert: missing.length > 0,
        sectionsPresentCount: observation.sectionsPresent.length,
        sectionsRequiredCount: observation.sectionsRequired.length,
        missingSections: missing.join(','),
    });
}

export interface BackupVerificationObservation {
    readonly verifiedAt: string | null;
    readonly maxAgeHours: number;
    /** Caller-reported verification status; unknown never passes. */
    readonly status: string | null;
}

export function evaluateBackupVerification(
    observation: BackupVerificationObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    if (observation.verifiedAt === null || observation.status === null) {
        return outcome({
            workflow: 'backup-verification',
            status: 'evidence-missing',
            alert: true,
            ageHours: null,
            maxAgeHours: observation.maxAgeHours,
        });
    }
    requireCanonicalTimestamp(observation.verifiedAt, 'verifiedAt');
    const age = ageHours(observation.verifiedAt, asOf);
    const status =
        observation.status !== 'verified'
            ? 'verification-failed'
            : age < 0
              ? 'future-dated'
              : age > observation.maxAgeHours
                ? 'stale'
                : 'verified';
    return outcome({
        workflow: 'backup-verification',
        status,
        alert: status !== 'verified',
        ageHours: age,
        maxAgeHours: observation.maxAgeHours,
        verifiedAt: observation.verifiedAt,
    });
}

export interface ReconciliationExceptionsObservation {
    readonly exceptionCount: number | null;
    readonly maxExceptions: number;
    readonly oldestExceptionAt: string | null;
    readonly maxAgeHours: number | null;
}

export function evaluateReconciliationExceptions(
    observation: ReconciliationExceptionsObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    if (observation.exceptionCount === null) {
        return outcome({
            workflow: 'reconciliation-exceptions',
            status: 'evidence-missing',
            alert: true,
            exceptionCount: null,
            maxExceptions: observation.maxExceptions,
            oldestAgeHours: null,
        });
    }
    let oldestAge: number | null = null;
    if (observation.oldestExceptionAt !== null) {
        requireCanonicalTimestamp(observation.oldestExceptionAt, 'oldestExceptionAt');
        oldestAge = ageHours(observation.oldestExceptionAt, asOf);
    }
    const overCount = observation.exceptionCount > observation.maxExceptions;
    const overAge =
        observation.exceptionCount > 0 &&
        observation.maxAgeHours !== null &&
        (oldestAge === null || oldestAge > observation.maxAgeHours);
    const status = overCount || overAge ? 'exceptions-open' : 'ok';
    return outcome({
        workflow: 'reconciliation-exceptions',
        status,
        alert: status !== 'ok',
        exceptionCount: observation.exceptionCount,
        maxExceptions: observation.maxExceptions,
        oldestAgeHours: oldestAge,
        maxAgeHours: observation.maxAgeHours,
    });
}

export interface RenewalLookaheadEvent {
    /** Calendar date (YYYY-MM-DD) in the caller's local calendar. */
    readonly date: string;
    readonly label: string;
    readonly kind?: string;
}

export interface RenewalLookaheadObservation {
    /**
     * Caller's local calendar date (YYYY-MM-DD), e.g. the IST date.
     * Date-only arithmetic: no timezone is assumed by this package,
     * so the caller owns the local-date derivation.
     */
    readonly asOfDate: string;
    /** Owner-entered lookahead window in days; never defaulted here. */
    readonly windowDays: number;
    readonly events: readonly RenewalLookaheadEvent[];
}

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_RENEWAL_EVENTS = 5_000;

function calendarDateMs(value: string, label: string): number {
    const match = CALENDAR_DATE.exec(value);
    if (match === null) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(value)}.`,
        );
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const ms = Date.UTC(year, month - 1, day);
    const roundTrip = new Date(ms);
    if (
        roundTrip.getUTCFullYear() !== year ||
        roundTrip.getUTCMonth() !== month - 1 ||
        roundTrip.getUTCDate() !== day
    ) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be a real calendar date, got ${JSON.stringify(value)}.`,
        );
    }
    return ms;
}

/**
 * Renewal lookahead (WP30-17 allowlisted template): a local report
 * over caller-supplied calendar events (e.g. derived from the
 * obligations calendar by the host). Reads only; sends nothing and
 * mutates no record beyond the run outcome the scheduler stores.
 */
export function evaluateRenewalLookahead(
    observation: RenewalLookaheadObservation,
    asOf: string,
): AutomationOutcome {
    requireCanonicalTimestamp(asOf, 'asOf');
    const asOfMs = calendarDateMs(observation.asOfDate, 'asOfDate');
    if (
        !Number.isSafeInteger(observation.windowDays) ||
        observation.windowDays < 1 ||
        observation.windowDays > 3_660
    ) {
        throw new AutomationError(
            'invalid-definition',
            'windowDays must be an owner-entered integer between 1 and 3660.',
        );
    }
    const rawEvents: unknown = observation.events;
    if (!Array.isArray(rawEvents) || rawEvents.length > MAX_RENEWAL_EVENTS) {
        throw new AutomationError(
            'invalid-definition',
            `events must be an array of at most ${String(MAX_RENEWAL_EVENTS)} entries.`,
        );
    }
    const windowEndMs = asOfMs + observation.windowDays * 86_400_000;
    const dated = (rawEvents as readonly RenewalLookaheadEvent[]).map((rawEvent, index) => {
        const event: unknown = rawEvent;
        if (typeof event !== 'object' || event === null || Array.isArray(event)) {
            throw new AutomationError(
                'invalid-definition',
                `events[${String(index)}] must be an object with date and label.`,
            );
        }
        const { date, label } = event as RenewalLookaheadEvent;
        if (typeof label !== 'string' || label.trim().length === 0) {
            throw new AutomationError(
                'invalid-definition',
                `events[${String(index)}].label must be a non-empty string.`,
            );
        }
        return {
            date,
            label: label.trim(),
            ms: calendarDateMs(date, `events[${String(index)}].date`),
        };
    });
    dated.sort((a, b) => a.ms - b.ms || a.label.localeCompare(b.label));
    const overdue = dated.filter((event) => event.ms < asOfMs);
    const due = dated.filter((event) => event.ms >= asOfMs && event.ms <= windowEndMs);
    const next = due[0];
    const status = overdue.length > 0 ? 'overdue' : due.length > 0 ? 'renewals-due' : 'none-due';
    return outcome({
        workflow: 'renewal-lookahead',
        status,
        alert: status !== 'none-due',
        asOfDate: observation.asOfDate,
        windowDays: observation.windowDays,
        windowEndDate: new Date(windowEndMs).toISOString().slice(0, 10),
        overdueCount: overdue.length,
        dueWithinWindowCount: due.length,
        nextDueDate: next?.date ?? null,
        nextDueLabel: next === undefined ? null : next.label.slice(0, 512),
    });
}

/* ------------------------------------------------------------------ */
/* Job definitions, runs, audit, notifications                         */
/* ------------------------------------------------------------------ */

export interface ExternalNotificationConsent {
    readonly channel: string;
    readonly consentedBy: string;
    readonly consentedAt: string;
    readonly expiresAt?: string;
    readonly revokedAt?: string;
}

export interface DurableJobDefinition {
    readonly jobId: string;
    readonly workflowKind: AutomationWorkflowKind;
    readonly schedule: JobSchedule;
    readonly overlapPolicy: 'skip' | 'fail';
    readonly misfirePolicy: 'run-once' | 'skip';
    readonly retry: RetryPolicy;
    /** Flat caller input handed to the handler on every run. */
    readonly input?: Payload;
    /**
     * External notification consent. Absent means local records only.
     * Present-but-expired/revoked consent also means local only.
     */
    readonly externalConsent?: ExternalNotificationConsent;
}

export type DurableJobStatus = 'active' | 'paused' | 'cancelled';

export interface DurableJob {
    readonly definition: DurableJobDefinition;
    readonly status: DurableJobStatus;
    readonly createdAt: string;
    readonly updatedAt: string;
    /** Last scheduled instant accounted for (fired or skipped). */
    readonly lastScheduledFor: string | null;
    readonly nextRunAt: string;
}

export type DurableRunStatus =
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'dead-letter'
    | 'cancelled'
    | 'skipped-overlap'
    | 'skipped-misfire';

export type DurableRunTrigger = 'schedule' | 'manual' | 'missed-recovery' | 'requeue';

export interface DurableRunAttempt {
    readonly attempt: number;
    readonly startedAt: string;
    readonly finishedAt?: string;
    readonly status: 'running' | 'succeeded' | 'failed' | 'recovered' | 'cancelled';
    readonly error?: string;
    readonly nextRetryAt?: string;
}

export interface DurableRun {
    readonly runId: string;
    readonly jobId: string;
    readonly workflowKind: AutomationWorkflowKind;
    readonly scheduledFor: string;
    readonly trigger: DurableRunTrigger;
    readonly status: DurableRunStatus;
    readonly attempts: readonly DurableRunAttempt[];
    /** Retry gate: a queued run is not executable before this instant. */
    readonly availableAt: string;
    readonly output?: Payload;
    readonly failureAlert?: AlertRecord;
    readonly missedCount?: number;
    readonly requeueOf?: string;
    readonly cancelReason?: string;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface DurableAuditEntry {
    readonly seq: number;
    readonly at: string;
    readonly actor: string;
    readonly action: string;
    readonly jobId?: string;
    readonly runId?: string;
    readonly detail: string;
}

export interface NotificationIntent {
    readonly intentId: string;
    readonly jobId: string;
    readonly runId: string;
    readonly channel: string;
    readonly createdAt: string;
    readonly status: 'delivered' | 'blocked-no-delivery-adapter' | 'delivery-failed';
    readonly detail: string;
}

/**
 * Owner pause of the in-process timer (WP30-17B prep). Persisted in
 * the same checksum-sealed store as jobs/runs/audit so pause survives
 * restart and travels with the side-store backup/restore of
 * `durable-automation.json`. Absent = not paused (legacy stores load
 * unchanged, preserve-if-absent); a malformed record is corruption
 * and is refused, never silently treated as unpaused.
 */
export interface DurableTimerPause {
    readonly pausedAt: string;
    readonly actor: string;
}

export interface DurableAutomationState {
    readonly version: 1;
    readonly jobs: readonly DurableJob[];
    readonly runs: readonly DurableRun[];
    readonly audit: readonly DurableAuditEntry[];
    readonly notifications: readonly NotificationIntent[];
    readonly timerPause?: DurableTimerPause;
}

export interface DurableAutomationStore {
    load(): DurableAutomationState | null;
    save(state: DurableAutomationState): void;
}

export type DurableAutomationErrorCode =
    | 'invalid-definition'
    | 'unknown-job'
    | 'unknown-run'
    | 'invalid-state'
    | 'job-conflict'
    | 'unknown-handler'
    | 'external-delivery-not-authorized'
    | 'store-corrupt'
    | 'store-write-failed';

export class DurableAutomationError extends Error {
    public readonly code: DurableAutomationErrorCode;

    public constructor(code: DurableAutomationErrorCode, message: string) {
        super(message);
        this.name = 'DurableAutomationError';
        this.code = code;
    }
}

function fail(code: DurableAutomationErrorCode, message: string): never {
    throw new DurableAutomationError(code, message);
}

/** Throw from a handler to dead-letter immediately without retries. */
export class NonRetryableAutomationError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'NonRetryableAutomationError';
    }
}

export interface AutomationHandlerContext {
    readonly jobId: string;
    readonly runId: string;
    readonly workflowKind: AutomationWorkflowKind;
    readonly scheduledFor: string;
    readonly attempt: number;
    readonly input: Payload;
    readonly asOf: string;
}

export type AutomationHandler = (
    context: AutomationHandlerContext,
) => Promise<AutomationOutcome> | AutomationOutcome;

/** Observation providers for the built-in workflows; null = missing. */
export interface BuiltinObservationProviders {
    readonly freshness?: (
        context: AutomationHandlerContext,
    ) => Promise<FreshnessObservation | null> | FreshnessObservation | null;
    readonly 'failed-import'?: (
        context: AutomationHandlerContext,
    ) => Promise<FailedImportObservation | null> | FailedImportObservation | null;
    readonly snapshot?: (
        context: AutomationHandlerContext,
    ) => Promise<SnapshotObservation | null> | SnapshotObservation | null;
    readonly 'risk-monitor'?: (
        context: AutomationHandlerContext,
    ) => Promise<RiskMonitorObservation | null> | RiskMonitorObservation | null;
    readonly report?: (
        context: AutomationHandlerContext,
    ) => Promise<ReportObservation | null> | ReportObservation | null;
    readonly 'backup-verification'?: (
        context: AutomationHandlerContext,
    ) => Promise<BackupVerificationObservation | null> | BackupVerificationObservation | null;
    readonly 'reconciliation-exceptions'?: (
        context: AutomationHandlerContext,
    ) =>
        | Promise<ReconciliationExceptionsObservation | null>
        | ReconciliationExceptionsObservation
        | null;
    readonly 'renewal-lookahead'?: (
        context: AutomationHandlerContext,
    ) => Promise<RenewalLookaheadObservation | null> | RenewalLookaheadObservation | null;
}

/**
 * Built-in handlers over caller providers. A kind with no provider,
 * or a provider returning null, produces an `evidence-missing`
 * attention outcome — never a fabricated pass. (A job whose kind has
 * no handler at all is refused by the scheduler before it fires;
 * this factory registers every kind so missing providers surface as
 * attention instead of silence.)
 */
export function createBuiltinAutomationHandlers(
    providers: BuiltinObservationProviders,
): Readonly<Record<AutomationWorkflowKind, AutomationHandler>> {
    const missing = (kind: AutomationWorkflowKind): AutomationOutcome =>
        outcome({ workflow: kind, status: 'evidence-missing', alert: true });
    return {
        freshness: async (context): Promise<AutomationOutcome> => {
            const observation = await providers.freshness?.(context);
            return observation === null || observation === undefined
                ? missing('freshness')
                : evaluateFreshness(observation, context.asOf);
        },
        'failed-import': async (context): Promise<AutomationOutcome> => {
            const observation = await providers['failed-import']?.(context);
            return observation === null || observation === undefined
                ? missing('failed-import')
                : evaluateFailedImport(observation, context.asOf);
        },
        snapshot: async (context): Promise<AutomationOutcome> => {
            const observation = await providers.snapshot?.(context);
            return observation === null || observation === undefined
                ? missing('snapshot')
                : evaluateSnapshot(observation, context.asOf);
        },
        'risk-monitor': async (context): Promise<AutomationOutcome> => {
            const observation = await providers['risk-monitor']?.(context);
            return observation === null || observation === undefined
                ? missing('risk-monitor')
                : evaluateRiskMonitor(observation, context.asOf);
        },
        report: async (context): Promise<AutomationOutcome> => {
            const observation = await providers.report?.(context);
            return observation === null || observation === undefined
                ? missing('report')
                : evaluateReport(observation, context.asOf);
        },
        'backup-verification': async (context): Promise<AutomationOutcome> => {
            const observation = await providers['backup-verification']?.(context);
            return observation === null || observation === undefined
                ? missing('backup-verification')
                : evaluateBackupVerification(observation, context.asOf);
        },
        'reconciliation-exceptions': async (context): Promise<AutomationOutcome> => {
            const observation = await providers['reconciliation-exceptions']?.(context);
            return observation === null || observation === undefined
                ? missing('reconciliation-exceptions')
                : evaluateReconciliationExceptions(observation, context.asOf);
        },
        'renewal-lookahead': async (context): Promise<AutomationOutcome> => {
            const observation = await providers['renewal-lookahead']?.(context);
            return observation === null || observation === undefined
                ? missing('renewal-lookahead')
                : evaluateRenewalLookahead(observation, context.asOf);
        },
    };
}

/* ------------------------------------------------------------------ */
/* Definition validation                                               */
/* ------------------------------------------------------------------ */

const MAX_ATTEMPTS = 10;
const MAX_DELAY_MS = 86_400_000;

export function validateDurableJobDefinition(raw: unknown): DurableJobDefinition {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        fail('invalid-definition', 'Job definition must be an object.');
    }
    const input = raw as Record<string, unknown>;
    let jobId: string;
    try {
        jobId = requireId(input['jobId'], 'jobId');
    } catch (error) {
        fail('invalid-definition', error instanceof Error ? error.message : String(error));
    }
    const workflowKind = input['workflowKind'];
    if (!AUTOMATION_WORKFLOW_KINDS.includes(workflowKind as AutomationWorkflowKind)) {
        fail(
            'invalid-definition',
            `Job ${jobId}: workflowKind must be one of ${AUTOMATION_WORKFLOW_KINDS.join(', ')}.`,
        );
    }
    // Reuse the Day-8 schedule contract validation verbatim.
    let scheduled: ScheduledJob;
    try {
        scheduled = defineScheduledJob({
            jobId,
            workflowId: workflowKind as string,
            schedule: input['schedule'] as JobSchedule,
            enabled: true,
            overlapPolicy: input['overlapPolicy'] as 'skip' | 'fail',
            misfirePolicy: input['misfirePolicy'] as 'run-once' | 'skip',
        });
    } catch (error) {
        if (error instanceof AutomationError) {
            fail('invalid-definition', error.message);
        }
        throw error;
    }
    const retryRaw = input['retry'];
    if (typeof retryRaw !== 'object' || retryRaw === null || Array.isArray(retryRaw)) {
        fail('invalid-definition', `Job ${jobId}: retry policy is required and explicit.`);
    }
    const retryRecord = retryRaw as Record<string, unknown>;
    let retry: RetryPolicy;
    try {
        retry = {
            maxAttempts: requirePositiveInteger(
                retryRecord['maxAttempts'],
                'maxAttempts',
                MAX_ATTEMPTS,
            ),
            baseDelayMs: requirePositiveInteger(
                retryRecord['baseDelayMs'],
                'baseDelayMs',
                MAX_DELAY_MS,
            ),
            maxDelayMs: requirePositiveInteger(
                retryRecord['maxDelayMs'],
                'maxDelayMs',
                MAX_DELAY_MS,
            ),
        };
    } catch (error) {
        fail('invalid-definition', error instanceof Error ? error.message : String(error));
    }
    if (retry.maxDelayMs < retry.baseDelayMs) {
        fail('invalid-definition', `Job ${jobId}: retry.maxDelayMs must be >= baseDelayMs.`);
    }
    let jobInput: Payload | undefined;
    if (input['input'] !== undefined) {
        try {
            jobInput = requirePayload(input['input'], `job ${jobId} input`);
        } catch (error) {
            fail('invalid-definition', error instanceof Error ? error.message : String(error));
        }
    }
    let externalConsent: ExternalNotificationConsent | undefined;
    if (input['externalConsent'] !== undefined) {
        const consent = input['externalConsent'];
        if (typeof consent !== 'object' || consent === null || Array.isArray(consent)) {
            fail('invalid-definition', `Job ${jobId}: externalConsent must be an object.`);
        }
        const record = consent as Record<string, unknown>;
        try {
            externalConsent = {
                channel: requireNonEmptyString(record['channel'], 'externalConsent.channel'),
                consentedBy: requireNonEmptyString(
                    record['consentedBy'],
                    'externalConsent.consentedBy',
                ),
                consentedAt: requireCanonicalTimestamp(
                    record['consentedAt'],
                    'externalConsent.consentedAt',
                ),
                ...(record['expiresAt'] === undefined
                    ? {}
                    : {
                          expiresAt: requireCanonicalTimestamp(
                              record['expiresAt'],
                              'externalConsent.expiresAt',
                          ),
                      }),
                ...(record['revokedAt'] === undefined
                    ? {}
                    : {
                          revokedAt: requireCanonicalTimestamp(
                              record['revokedAt'],
                              'externalConsent.revokedAt',
                          ),
                      }),
            };
        } catch (error) {
            fail('invalid-definition', error instanceof Error ? error.message : String(error));
        }
        if (externalConsent.channel === 'local-record') {
            fail(
                'invalid-definition',
                `Job ${jobId}: externalConsent.channel must name an external channel; local records need no consent.`,
            );
        }
    }
    // A bare external channel request without a consent record is
    // refused outright — consent is never assumed.
    if (
        input['notificationChannel'] !== undefined &&
        input['notificationChannel'] !== 'local-record'
    ) {
        if (externalConsent === undefined) {
            fail(
                'external-delivery-not-authorized',
                `Job ${jobId}: notification channel ${JSON.stringify(input['notificationChannel'])} ` +
                    'would send externally and no consent record was supplied.',
            );
        }
    }
    return Object.freeze({
        jobId,
        workflowKind: workflowKind as AutomationWorkflowKind,
        schedule: scheduled.schedule,
        overlapPolicy: scheduled.overlapPolicy,
        misfirePolicy: scheduled.misfirePolicy,
        retry: Object.freeze(retry),
        ...(jobInput === undefined ? {} : { input: jobInput }),
        ...(externalConsent === undefined
            ? {}
            : { externalConsent: Object.freeze(externalConsent) }),
    });
}

function consentActive(consent: ExternalNotificationConsent | undefined, at: string): boolean {
    if (consent === undefined) {
        return false;
    }
    if (consent.revokedAt !== undefined && consent.revokedAt <= at) {
        return false;
    }
    if (consent.expiresAt !== undefined && consent.expiresAt <= at) {
        return false;
    }
    return consent.consentedAt <= at;
}

/* ------------------------------------------------------------------ */
/* State validation and stores                                         */
/* ------------------------------------------------------------------ */

function corrupt(message: string): never {
    return fail('store-corrupt', `Durable automation store is corrupt: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const RUN_STATUSES: readonly DurableRunStatus[] = [
    'queued',
    'running',
    'succeeded',
    'failed',
    'dead-letter',
    'cancelled',
    'skipped-overlap',
    'skipped-misfire',
];

export function validateDurableAutomationState(raw: unknown): DurableAutomationState {
    if (!isRecord(raw) || raw['version'] !== 1) {
        corrupt('state must be {version: 1, jobs, runs, audit, notifications}');
    }
    for (const key of ['jobs', 'runs', 'audit', 'notifications'] as const) {
        if (!Array.isArray(raw[key])) {
            corrupt(`state.${key} must be an array`);
        }
    }
    const jobIds = new Set<string>();
    const jobs = (raw['jobs'] as unknown[]).map((entry, index) => {
        const label = `jobs[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${label} must be an object`);
        }
        let definition: DurableJobDefinition;
        try {
            definition = validateDurableJobDefinition(entry['definition']);
        } catch {
            return corrupt(`${label}.definition is invalid`);
        }
        if (jobIds.has(definition.jobId)) {
            corrupt(`duplicate jobId "${definition.jobId}"`);
        }
        jobIds.add(definition.jobId);
        if (!['active', 'paused', 'cancelled'].includes(entry['status'] as string)) {
            corrupt(`${label}.status is unknown`);
        }
        for (const field of ['createdAt', 'updatedAt', 'nextRunAt'] as const) {
            try {
                requireCanonicalTimestamp(entry[field], `${label}.${field}`);
            } catch {
                corrupt(`${label}.${field} must be a canonical timestamp`);
            }
        }
        if (entry['lastScheduledFor'] !== null) {
            try {
                requireCanonicalTimestamp(entry['lastScheduledFor'], `${label}.lastScheduledFor`);
            } catch {
                corrupt(`${label}.lastScheduledFor must be null or a canonical timestamp`);
            }
        }
        return structuredClone(entry) as unknown as DurableJob;
    });
    const runIds = new Set<string>();
    const runs = (raw['runs'] as unknown[]).map((entry, index) => {
        const label = `runs[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${label} must be an object`);
        }
        const runId = entry['runId'];
        if (typeof runId !== 'string' || runId.trim().length === 0) {
            corrupt(`${label}.runId must be a non-empty string`);
        }
        if (runIds.has(runId)) {
            corrupt(`duplicate runId "${runId}"`);
        }
        runIds.add(runId);
        if (typeof entry['jobId'] !== 'string' || !jobIds.has(entry['jobId'])) {
            corrupt(`${label}.jobId does not reference a known job`);
        }
        if (!RUN_STATUSES.includes(entry['status'] as DurableRunStatus)) {
            corrupt(`${label}.status is unknown`);
        }
        if (!Array.isArray(entry['attempts'])) {
            corrupt(`${label}.attempts must be an array`);
        }
        (entry['attempts'] as unknown[]).forEach((attempt, attemptIndex) => {
            if (!isRecord(attempt) || attempt['attempt'] !== attemptIndex + 1) {
                corrupt(`${label}.attempts must be numbered contiguously from 1`);
            }
        });
        for (const field of ['scheduledFor', 'availableAt', 'createdAt', 'updatedAt'] as const) {
            try {
                requireCanonicalTimestamp(entry[field], `${label}.${field}`);
            } catch {
                corrupt(`${label}.${field} must be a canonical timestamp`);
            }
        }
        if (entry['output'] !== undefined) {
            try {
                requirePayload(entry['output'], `${label}.output`);
            } catch {
                corrupt(`${label}.output is not a valid payload`);
            }
        }
        return structuredClone(entry) as unknown as DurableRun;
    });
    const audit = (raw['audit'] as unknown[]).map((entry, index) => {
        if (!isRecord(entry) || entry['seq'] !== index + 1) {
            corrupt('audit sequence must be contiguous from 1');
        }
        return structuredClone(entry) as unknown as DurableAuditEntry;
    });
    const notifications = (raw['notifications'] as unknown[]).map((entry, index) => {
        if (!isRecord(entry) || typeof entry['intentId'] !== 'string') {
            corrupt(`notifications[${String(index)}] is malformed`);
        }
        return structuredClone(entry) as unknown as NotificationIntent;
    });
    let timerPause: DurableTimerPause | undefined;
    if (raw['timerPause'] !== undefined) {
        const pause = raw['timerPause'];
        if (!isRecord(pause)) {
            corrupt('timerPause must be an object {pausedAt, actor}');
        }
        try {
            requireCanonicalTimestamp(pause['pausedAt'], 'timerPause.pausedAt');
        } catch {
            corrupt('timerPause.pausedAt must be a canonical timestamp');
        }
        if (typeof pause['actor'] !== 'string' || pause['actor'].trim().length === 0) {
            corrupt('timerPause.actor must be a non-empty string');
        }
        timerPause = {
            pausedAt: pause['pausedAt'] as string,
            actor: pause['actor'],
        };
    }
    return {
        version: 1,
        jobs,
        runs,
        audit,
        notifications,
        ...(timerPause === undefined ? {} : { timerPause }),
    };
}

export function createInMemoryDurableAutomationStore(
    initial?: DurableAutomationState,
): DurableAutomationStore {
    let held: DurableAutomationState | null =
        initial === undefined ? null : validateDurableAutomationState(structuredClone(initial));
    return {
        load(): DurableAutomationState | null {
            return held === null ? null : structuredClone(held);
        },
        save(state: DurableAutomationState): void {
            held = validateDurableAutomationState(structuredClone(state));
        },
    };
}

let tempCounter = 0;

export function createJsonFileDurableAutomationStore(path: string): DurableAutomationStore {
    if (typeof path !== 'string' || path.trim().length === 0) {
        fail('invalid-definition', 'Durable automation store path must be a non-empty string.');
    }
    return {
        load(): DurableAutomationState | null {
            if (!existsSync(path)) {
                return null;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
            } catch {
                return corrupt(`file ${path} is not valid JSON`);
            }
            if (!isRecord(parsed) || parsed['version'] !== 1) {
                return corrupt('envelope must be {version: 1, checksum, state}');
            }
            const checksum = parsed['checksum'];
            if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
                return corrupt('envelope checksum is malformed');
            }
            const expected = Buffer.from(
                createHash('sha256').update(canonicalJson(parsed['state']), 'utf8').digest('hex'),
                'utf8',
            );
            const actual = Buffer.from(checksum, 'utf8');
            if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
                return corrupt('checksum mismatch: file was tampered with or torn');
            }
            return validateDurableAutomationState(parsed['state']);
        },
        save(state: DurableAutomationState): void {
            const validated = validateDurableAutomationState(structuredClone(state));
            const envelope = {
                version: 1,
                checksum: createHash('sha256')
                    .update(canonicalJson(validated), 'utf8')
                    .digest('hex'),
                state: validated,
            };
            const directory = dirname(path);
            tempCounter += 1;
            const tempPath = `${path}.tmp-${String(process.pid)}-${String(tempCounter)}`;
            try {
                mkdirSync(directory, { recursive: true });
                const fd = openSync(tempPath, 'w', 0o600);
                try {
                    writeFileSync(fd, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
                    fsyncSync(fd);
                } finally {
                    closeSync(fd);
                }
                renameSync(tempPath, path);
                try {
                    const dirFd = openSync(directory, 'r');
                    try {
                        fsyncSync(dirFd);
                    } finally {
                        closeSync(dirFd);
                    }
                } catch {
                    /* rename already atomic */
                }
            } catch (error) {
                try {
                    unlinkSync(tempPath);
                } catch {
                    /* temp may not exist */
                }
                fail(
                    'store-write-failed',
                    `Failed to persist durable automation state to ${path}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        },
    };
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */

export interface NotificationDeliveryAdapter {
    deliver(intent: {
        readonly channel: string;
        readonly jobId: string;
        readonly runId: string;
        readonly alert: AlertRecord;
    }): Promise<void> | void;
}

export interface DurableAutomationOptions {
    readonly store: DurableAutomationStore;
    readonly handlers: Readonly<Partial<Record<AutomationWorkflowKind, AutomationHandler>>>;
    readonly now?: () => string;
    readonly defaultActor?: string;
    /** Only ever invoked for consented external intents. */
    readonly notificationAdapter?: NotificationDeliveryAdapter;
}

export interface TickResult {
    readonly asOf: string;
    readonly executedRunIds: readonly string[];
    readonly skippedRunIds: readonly string[];
    readonly recoveredRunIds: readonly string[];
}

export interface DurableAutomation {
    defineJob(definition: unknown, options?: { at?: string; actor?: string }): DurableJob;
    getJob(jobId: string): DurableJob | undefined;
    listJobs(): readonly DurableJob[];
    pauseJob(jobId: string, options?: { at?: string; actor?: string }): DurableJob;
    resumeJob(jobId: string, options?: { at?: string; actor?: string }): DurableJob;
    cancelJob(jobId: string, options?: { at?: string; actor?: string }): DurableJob;
    /** Execute manually. Concurrent tick/runNow calls on this instance return a conflict. */
    runNow(jobId: string, options?: { at?: string; actor?: string }): Promise<DurableRun>;
    /**
     * Scheduler tick: recover orphaned running runs, execute due
     * retries, then fire due jobs under overlap/misfire policy.
     * Callers drive this from their own timer/cron; the tick itself
     * is deterministic given `asOf`. A concurrent dispatch returns a conflict.
     */
    tick(options?: {
        asOf?: string;
        actor?: string;
        /**
         * Scope this tick to exactly these jobs (WP30-17 timer
         * allowlist): due retries, scheduled firing and orphan
         * recovery for every other job are left untouched. Absent =
         * all jobs (manual tick, unchanged). Unknown ids are refused.
         */
        onlyJobIds?: readonly string[];
    }): Promise<TickResult>;
    /** Suppress pending results and retries. Effects already started by a handler cannot be undone. */
    cancelRun(runId: string, reason: string, options?: { at?: string; actor?: string }): DurableRun;
    /** Requeue a dead-letter/failed run as a new linked run. */
    requeueRun(runId: string, options?: { at?: string; actor?: string }): DurableRun;
    getRun(runId: string): DurableRun | undefined;
    listRuns(jobId?: string): readonly DurableRun[];
    listDeadLetter(): readonly DurableRun[];
    auditLog(): readonly DurableAuditEntry[];
    listNotifications(): readonly NotificationIntent[];
    /** Persisted owner timer pause instant, or null when not paused. */
    timerPausedAt(): string | null;
    /**
     * Persist/clear the owner timer pause (WP30-17B). Audited on
     * transition only (`timer.paused` / `timer.resumed`); pausing an
     * already-paused timer keeps the original instant, resuming a
     * timer that is not paused is a no-op. Returns the pause instant
     * now in force, or null.
     */
    setTimerPaused(
        pausedAt: string | null,
        options?: { actor?: string; at?: string },
    ): string | null;
}

interface MutableJob {
    definition: DurableJobDefinition;
    status: DurableJobStatus;
    createdAt: string;
    updatedAt: string;
    lastScheduledFor: string | null;
    nextRunAt: string;
}

interface MutableRun {
    runId: string;
    jobId: string;
    workflowKind: AutomationWorkflowKind;
    scheduledFor: string;
    trigger: DurableRunTrigger;
    status: DurableRunStatus;
    attempts: DurableRunAttempt[];
    availableAt: string;
    output: Payload | undefined;
    failureAlert: AlertRecord | undefined;
    missedCount: number | undefined;
    requeueOf: string | undefined;
    cancelReason: string | undefined;
    createdAt: string;
    updatedAt: string;
}

interface MutableState {
    version: 1;
    jobs: MutableJob[];
    runs: MutableRun[];
    audit: DurableAuditEntry[];
    notifications: NotificationIntent[];
    timerPause?: DurableTimerPause;
}

function frozenCopy<T>(value: T): T {
    const copy = structuredClone<T>(value);
    const freeze = (node: unknown): void => {
        if (typeof node === 'object' && node !== null) {
            for (const child of Object.values(node)) {
                freeze(child);
            }
            Object.freeze(node);
        }
    };
    freeze(copy);
    return copy;
}

function scheduledJobOf(job: MutableJob): ScheduledJob {
    return {
        jobId: job.definition.jobId,
        workflowId: job.definition.workflowKind,
        schedule: job.definition.schedule,
        enabled: job.status === 'active',
        overlapPolicy: job.definition.overlapPolicy,
        misfirePolicy: job.definition.misfirePolicy,
    };
}

const MAX_MISSED_COUNT = 10_000;

function countMissed(job: MutableJob, lastScheduledFor: string | null, asOf: string): number {
    let count = 0;
    let cursor = lastScheduledFor;
    for (;;) {
        const next =
            cursor === null
                ? job.definition.schedule.kind === 'interval'
                    ? job.definition.schedule.anchorAt
                    : nextRunAfter(
                          scheduledJobOf(job),
                          new Date(Date.parse(asOf) - 86_400_000).toISOString(),
                      )
                : nextRunAfter(scheduledJobOf(job), cursor);
        if (next > asOf || count >= MAX_MISSED_COUNT) {
            return count;
        }
        count += 1;
        cursor = next;
    }
}

/**
 * Create the durable scheduler. Single-writer: one process owns a
 * store at a time (the dashboard server). Construction recovers any
 * run left `running` by a crashed predecessor.
 */
export function createDurableAutomation(options: DurableAutomationOptions): DurableAutomation {
    const now = options.now ?? ((): string => new Date().toISOString());
    const defaultActor = options.defaultActor ?? 'automation.scheduler';
    const loaded = options.store.load();
    let state: MutableState =
        loaded === null
            ? { version: 1, jobs: [], runs: [], audit: [], notifications: [] }
            : (structuredClone(loaded) as unknown as MutableState);

    function timestamp(at: string | undefined): string {
        const iso = at ?? now();
        try {
            return requireCanonicalTimestamp(iso, 'timestamp');
        } catch {
            return fail(
                'invalid-definition',
                `Timestamp must be canonical UTC ISO-8601, got ${iso}.`,
            );
        }
    }

    function appendAudit(entry: Omit<DurableAuditEntry, 'seq'>): void {
        state.audit.push({ ...entry, seq: state.audit.length + 1 });
    }

    function persisted(): DurableAutomationState {
        return {
            version: 1,
            jobs: state.jobs.map((job) => ({ ...job })),
            runs: state.runs.map((run) => ({
                runId: run.runId,
                jobId: run.jobId,
                workflowKind: run.workflowKind,
                scheduledFor: run.scheduledFor,
                trigger: run.trigger,
                status: run.status,
                attempts: run.attempts,
                availableAt: run.availableAt,
                ...(run.output === undefined ? {} : { output: run.output }),
                ...(run.failureAlert === undefined ? {} : { failureAlert: run.failureAlert }),
                ...(run.missedCount === undefined ? {} : { missedCount: run.missedCount }),
                ...(run.requeueOf === undefined ? {} : { requeueOf: run.requeueOf }),
                ...(run.cancelReason === undefined ? {} : { cancelReason: run.cancelReason }),
                createdAt: run.createdAt,
                updatedAt: run.updatedAt,
            })),
            audit: state.audit,
            notifications: state.notifications,
            ...(state.timerPause === undefined ? {} : { timerPause: { ...state.timerPause } }),
        };
    }

    function transact<T>(mutate: () => T): T {
        const snapshot = structuredClone(state);
        try {
            const outcome = mutate();
            options.store.save(persisted());
            return outcome;
        } catch (error) {
            state = snapshot;
            throw error;
        }
    }

    function requireJob(jobId: string): MutableJob {
        const job = state.jobs.find((candidate) => candidate.definition.jobId === jobId);
        if (job === undefined) {
            fail('unknown-job', `Unknown job: ${jobId}`);
        }
        return job;
    }

    function requireRun(runId: string): MutableRun {
        const run = state.runs.find((candidate) => candidate.runId === runId);
        if (run === undefined) {
            fail('unknown-run', `Unknown run: ${runId}`);
        }
        return run;
    }

    function jobSnapshot(job: MutableJob): DurableJob {
        return frozenCopy({ ...job });
    }

    function runSnapshot(run: MutableRun): DurableRun {
        const persistedRun = persisted().runs.find((candidate) => candidate.runId === run.runId);
        return frozenCopy(persistedRun as DurableRun);
    }

    function handlerFor(kind: AutomationWorkflowKind): AutomationHandler {
        const handler = options.handlers[kind];
        if (typeof handler !== 'function') {
            fail(
                'unknown-handler',
                `No handler registered for workflow kind "${kind}"; refusing to fire.`,
            );
        }
        return handler;
    }

    function makeAlert(
        job: MutableJob,
        run: MutableRun,
        at: string,
        message: string,
        evidence: Payload,
    ): AlertRecord {
        return Object.freeze({
            alertId: `automation:${job.definition.jobId}:${run.runId}`,
            ruleId: `automation.${job.definition.workflowKind}`,
            kind: job.definition.workflowKind,
            severity: 'critical' as const,
            channel: 'local-record' as const,
            raisedAt: at,
            subject: job.definition.jobId,
            message,
            evidence: Object.freeze(evidence),
        });
    }

    async function notifyIfConsented(
        job: MutableJob,
        run: MutableRun,
        alert: AlertRecord,
        at: string,
        actor: string,
    ): Promise<void> {
        const consent = job.definition.externalConsent;
        if (consent === undefined) {
            return;
        }
        if (!consentActive(consent, at)) {
            transact(() => {
                appendAudit({
                    at,
                    actor,
                    action: 'notification.external-refused',
                    jobId: job.definition.jobId,
                    runId: run.runId,
                    detail:
                        `External notification to ${consent.channel} refused: consent is ` +
                        'expired, revoked or not yet effective. Local alert record stands.',
                });
            });
            return;
        }
        const intentId = `notify:${run.runId}:${consent.channel}`;
        if (state.notifications.some((entry) => entry.intentId === intentId)) {
            return;
        }
        let status: NotificationIntent['status'];
        let detail: string;
        if (options.notificationAdapter === undefined) {
            status = 'blocked-no-delivery-adapter';
            detail = 'Consent is active but no delivery adapter is configured; nothing was sent.';
        } else {
            try {
                await options.notificationAdapter.deliver({
                    channel: consent.channel,
                    jobId: job.definition.jobId,
                    runId: run.runId,
                    alert,
                });
                status = 'delivered';
                detail = `Delivered via injected adapter to ${consent.channel} under consent by ${consent.consentedBy}.`;
            } catch (error) {
                status = 'delivery-failed';
                detail = `Delivery adapter failed: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
        transact(() => {
            state.notifications.push({
                intentId,
                jobId: job.definition.jobId,
                runId: run.runId,
                channel: consent.channel,
                createdAt: at,
                status,
                detail,
            });
            appendAudit({
                at,
                actor,
                action: 'notification.external-intent',
                jobId: job.definition.jobId,
                runId: run.runId,
                detail,
            });
        });
    }

    /** Execute one queued run attempt; persists running before handler. */
    async function executeRun(runId: string, asOf: string, actor: string): Promise<DurableRun> {
        const prepared = transact(() => {
            const run = requireRun(runId);
            const job = requireJob(run.jobId);
            if (run.status !== 'queued') {
                fail('invalid-state', `Run ${runId} in state ${run.status} cannot execute.`);
            }
            const attemptNumber = run.attempts.length + 1;
            run.status = 'running';
            run.updatedAt = asOf;
            run.attempts = [
                ...run.attempts,
                { attempt: attemptNumber, startedAt: asOf, status: 'running' as const },
            ];
            appendAudit({
                at: asOf,
                actor,
                action: 'run.attempt-started',
                jobId: run.jobId,
                runId,
                detail: `Run ${runId} attempt ${String(attemptNumber)} started for ${run.workflowKind}.`,
            });
            return { job: structuredClone(job), attemptNumber };
        });

        const runBefore = requireRun(runId);
        let output: Payload | undefined;
        let failure: { message: string; retryable: boolean } | undefined;
        try {
            const handler = handlerFor(runBefore.workflowKind);
            const result = await handler({
                jobId: runBefore.jobId,
                runId,
                workflowKind: runBefore.workflowKind,
                scheduledFor: runBefore.scheduledFor,
                attempt: prepared.attemptNumber,
                input: prepared.job.definition.input ?? {},
                asOf,
            });
            output = requirePayload(result, `run ${runId} output`);
        } catch (error) {
            const raw = error instanceof Error ? error.message : String(error);
            failure = {
                message: raw.length > 1024 ? `${raw.slice(0, 1024)}…[truncated]` : raw,
                retryable: !(error instanceof NonRetryableAutomationError),
            };
        }

        const finishedAt = timestamp(undefined) >= asOf ? timestamp(undefined) : asOf;
        // Cancellation remains available while the handler awaits. Read the
        // current state, since another transaction may have rolled back by
        // replacing it. No await separates this check from the settlement.
        const currentRun = requireRun(runId);
        const currentAttempt = currentRun.attempts.at(-1);
        if (
            currentRun.status !== 'running' ||
            currentAttempt?.status !== 'running' ||
            currentAttempt.attempt !== prepared.attemptNumber
        ) {
            return runSnapshot(currentRun);
        }
        const settled = transact(() => {
            const run = requireRun(runId);
            const job = requireJob(run.jobId);
            const attempts = run.attempts.map((attempt) =>
                attempt.attempt === prepared.attemptNumber
                    ? {
                          ...attempt,
                          finishedAt,
                          status:
                              failure === undefined ? ('succeeded' as const) : ('failed' as const),
                          ...(failure === undefined ? {} : { error: failure.message }),
                      }
                    : attempt,
            );
            run.attempts = attempts;
            run.updatedAt = finishedAt;
            let alert: AlertRecord | undefined;
            if (failure === undefined) {
                run.status = 'succeeded';
                run.output = output;
                appendAudit({
                    at: finishedAt,
                    actor,
                    action: 'run.succeeded',
                    jobId: run.jobId,
                    runId,
                    detail: `Run ${runId} succeeded on attempt ${String(prepared.attemptNumber)} with status ${String(output?.['status'] ?? 'ok')}.`,
                });
                if (output?.['alert'] === true) {
                    alert = makeAlert(
                        job,
                        run,
                        finishedAt,
                        `Workflow ${run.workflowKind} for job ${run.jobId} needs attention: status ${String(output['status'] ?? 'attention')}.`,
                        { runId, status: String(output['status'] ?? 'attention') },
                    );
                    run.failureAlert = alert;
                }
            } else if (
                failure.retryable &&
                prepared.attemptNumber < job.definition.retry.maxAttempts
            ) {
                const delay = computeBackoffMs(job.definition.retry, prepared.attemptNumber);
                const nextRetryAt = new Date(Date.parse(finishedAt) + delay).toISOString();
                run.status = 'queued';
                run.availableAt = nextRetryAt;
                run.attempts = attempts.map((attempt) =>
                    attempt.attempt === prepared.attemptNumber
                        ? { ...attempt, nextRetryAt }
                        : attempt,
                );
                appendAudit({
                    at: finishedAt,
                    actor,
                    action: 'run.retry-queued',
                    jobId: run.jobId,
                    runId,
                    detail:
                        `Run ${runId} attempt ${String(prepared.attemptNumber)} failed (${failure.message}); ` +
                        `retry ${String(prepared.attemptNumber + 1)} of ${String(job.definition.retry.maxAttempts)} at ${nextRetryAt} (backoff ${String(delay)}ms).`,
                });
            } else {
                run.status = 'dead-letter';
                alert = makeAlert(
                    job,
                    run,
                    finishedAt,
                    `Workflow ${run.workflowKind} for job ${run.jobId} dead-lettered after ${String(prepared.attemptNumber)} attempt(s): ${failure.message}`,
                    { runId, error: failure.message },
                );
                run.failureAlert = alert;
                appendAudit({
                    at: finishedAt,
                    actor,
                    action: 'run.dead-lettered',
                    jobId: run.jobId,
                    runId,
                    detail: `Run ${runId} dead-lettered after ${String(prepared.attemptNumber)} attempt(s): ${failure.message}`,
                });
            }
            return { snapshot: runSnapshot(run), alert, job: structuredClone(job) };
        });
        if (settled.alert !== undefined) {
            const run = requireRun(runId);
            await notifyIfConsented(settled.job, run, settled.alert, finishedAt, actor);
        }
        return settled.snapshot;
    }

    function recoverOrphanedRunning(
        at: string,
        actor: string,
        onlyJobIds?: ReadonlySet<string>,
    ): string[] {
        const orphaned = state.runs.filter(
            (run) =>
                run.status === 'running' && (onlyJobIds === undefined || onlyJobIds.has(run.jobId)),
        );
        if (orphaned.length === 0) {
            return [];
        }
        return transact(() => {
            const recovered: string[] = [];
            for (const run of state.runs) {
                if (
                    run.status !== 'running' ||
                    (onlyJobIds !== undefined && !onlyJobIds.has(run.jobId))
                ) {
                    continue;
                }
                const job = requireJob(run.jobId);
                run.attempts = run.attempts.map((attempt) =>
                    attempt.status === 'running'
                        ? {
                              ...attempt,
                              finishedAt: at,
                              status: 'recovered' as const,
                              error: 'process died mid-attempt; recovered on restart',
                          }
                        : attempt,
                );
                run.updatedAt = at;
                if (run.attempts.length < job.definition.retry.maxAttempts) {
                    const delay = computeBackoffMs(job.definition.retry, run.attempts.length);
                    run.status = 'queued';
                    run.availableAt = new Date(Date.parse(at) + delay).toISOString();
                    appendAudit({
                        at,
                        actor,
                        action: 'run.recovered',
                        jobId: run.jobId,
                        runId: run.runId,
                        detail: `Run ${run.runId} was running when the process died; requeued for attempt ${String(run.attempts.length + 1)} at ${run.availableAt}.`,
                    });
                } else {
                    run.status = 'dead-letter';
                    run.failureAlert = makeAlert(
                        job,
                        run,
                        at,
                        `Workflow ${run.workflowKind} for job ${run.jobId} dead-lettered: process died mid-attempt and the retry budget is exhausted.`,
                        { runId: run.runId, error: 'recovered-after-crash' },
                    );
                    appendAudit({
                        at,
                        actor,
                        action: 'run.dead-lettered',
                        jobId: run.jobId,
                        runId: run.runId,
                        detail: `Run ${run.runId} was running when the process died and its retry budget is exhausted; dead-lettered.`,
                    });
                }
                recovered.push(run.runId);
            }
            return recovered;
        });
    }

    // Crash recovery on construction.
    recoverOrphanedRunning(timestamp(undefined), 'automation.recovery');

    function createRun(
        job: MutableJob,
        scheduledFor: string,
        trigger: DurableRunTrigger,
        at: string,
        actor: string,
        extra?: { missedCount?: number; requeueOf?: string },
    ): MutableRun {
        const base = `run:${job.definition.jobId}:${scheduledFor}:${trigger}`;
        let runId = extra?.requeueOf === undefined ? base : `${base}:requeue-of:${extra.requeueOf}`;
        let suffix = 2;
        while (state.runs.some((run) => run.runId === runId)) {
            runId = `${base}#${String(suffix)}`;
            suffix += 1;
        }
        const run: MutableRun = {
            runId,
            jobId: job.definition.jobId,
            workflowKind: job.definition.workflowKind,
            scheduledFor,
            trigger,
            status: 'queued',
            attempts: [],
            availableAt: at,
            output: undefined,
            failureAlert: undefined,
            missedCount: extra?.missedCount,
            requeueOf: extra?.requeueOf,
            cancelReason: undefined,
            createdAt: at,
            updatedAt: at,
        };
        state.runs.push(run);
        appendAudit({
            at,
            actor,
            action: 'run.created',
            jobId: run.jobId,
            runId,
            detail:
                `Run ${runId} created (${trigger}) for scheduled instant ${scheduledFor}` +
                (extra?.missedCount === undefined
                    ? '.'
                    : `; ${String(extra.missedCount)} missed instant(s) collapsed by misfire policy.`),
        });
        return run;
    }

    function markCancelled(run: MutableRun, reason: string, at: string): void {
        run.status = 'cancelled';
        run.cancelReason = reason;
        run.updatedAt = at;
        run.attempts = run.attempts.map((attempt) =>
            attempt.status === 'running'
                ? { ...attempt, status: 'cancelled' as const, finishedAt: at }
                : attempt,
        );
    }

    const automation: DurableAutomation = {
        defineJob(definition, defineOptions = {}): DurableJob {
            const validated = validateDurableJobDefinition(definition);
            const at = timestamp(defineOptions.at);
            const actor = defineOptions.actor ?? defaultActor;
            const existing = state.jobs.find((job) => job.definition.jobId === validated.jobId);
            if (existing !== undefined) {
                if (canonicalJson(existing.definition) === canonicalJson(validated)) {
                    return jobSnapshot(existing);
                }
                fail(
                    'job-conflict',
                    `Job "${validated.jobId}" already exists with a different definition; cancel it and use a new job id instead of rewriting history.`,
                );
            }
            return transact(() => {
                const job: MutableJob = {
                    definition: validated,
                    status: 'active',
                    createdAt: at,
                    updatedAt: at,
                    lastScheduledFor: null,
                    nextRunAt: '',
                };
                job.nextRunAt = nextRunAfter(scheduledJobOf(job), at);
                state.jobs.push(job);
                appendAudit({
                    at,
                    actor,
                    action: 'job.defined',
                    jobId: validated.jobId,
                    detail: `Job ${validated.jobId} (${validated.workflowKind}) defined; next run ${job.nextRunAt}.`,
                });
                return jobSnapshot(job);
            });
        },

        getJob(jobId): DurableJob | undefined {
            const job = state.jobs.find((candidate) => candidate.definition.jobId === jobId);
            return job === undefined ? undefined : jobSnapshot(job);
        },

        listJobs(): readonly DurableJob[] {
            return Object.freeze(state.jobs.map(jobSnapshot));
        },

        pauseJob(jobId, pauseOptions = {}): DurableJob {
            const at = timestamp(pauseOptions.at);
            return transact(() => {
                const job = requireJob(jobId);
                if (job.status === 'cancelled') {
                    fail('invalid-state', `Job ${jobId} is cancelled and cannot be paused.`);
                }
                if (job.status !== 'paused') {
                    job.status = 'paused';
                    job.updatedAt = at;
                    appendAudit({
                        at,
                        actor: pauseOptions.actor ?? defaultActor,
                        action: 'job.paused',
                        jobId,
                        detail: `Job ${jobId} paused; scheduled instants while paused are governed by its misfire policy on resume.`,
                    });
                }
                return jobSnapshot(job);
            });
        },

        resumeJob(jobId, resumeOptions = {}): DurableJob {
            const at = timestamp(resumeOptions.at);
            return transact(() => {
                const job = requireJob(jobId);
                if (job.status === 'cancelled') {
                    fail('invalid-state', `Job ${jobId} is cancelled and cannot be resumed.`);
                }
                if (job.status !== 'active') {
                    job.status = 'active';
                    job.updatedAt = at;
                    job.nextRunAt = nextRunAfter(scheduledJobOf(job), at);
                    appendAudit({
                        at,
                        actor: resumeOptions.actor ?? defaultActor,
                        action: 'job.resumed',
                        jobId,
                        detail: `Job ${jobId} resumed; next tick applies misfire policy ${job.definition.misfirePolicy} to instants missed while paused.`,
                    });
                }
                return jobSnapshot(job);
            });
        },

        cancelJob(jobId, cancelOptions = {}): DurableJob {
            const at = timestamp(cancelOptions.at);
            return transact(() => {
                const job = requireJob(jobId);
                if (job.status !== 'cancelled') {
                    job.status = 'cancelled';
                    job.updatedAt = at;
                    appendAudit({
                        at,
                        actor: cancelOptions.actor ?? defaultActor,
                        action: 'job.cancelled',
                        jobId,
                        detail: `Job ${jobId} cancelled; queued and running runs are cancelled with it.`,
                    });
                    for (const run of state.runs) {
                        if (
                            run.jobId === jobId &&
                            (run.status === 'queued' || run.status === 'running')
                        ) {
                            markCancelled(run, 'job cancelled', at);
                            appendAudit({
                                at,
                                actor: cancelOptions.actor ?? defaultActor,
                                action: 'run.cancelled',
                                jobId,
                                runId: run.runId,
                                detail: `Run ${run.runId} cancelled with its job.`,
                            });
                        }
                    }
                }
                return jobSnapshot(job);
            });
        },

        async runNow(jobId, runOptions = {}): Promise<DurableRun> {
            const at = timestamp(runOptions.at);
            const actor = runOptions.actor ?? defaultActor;
            const runId = transact(() => {
                const job = requireJob(jobId);
                if (job.status !== 'active') {
                    fail(
                        'invalid-state',
                        `Job ${jobId} is ${job.status}; manual runs require an active job.`,
                    );
                }
                handlerFor(job.definition.workflowKind);
                const overlapping = state.runs.some(
                    (run) =>
                        run.jobId === jobId &&
                        (run.status === 'queued' || run.status === 'running'),
                );
                if (overlapping && job.definition.overlapPolicy === 'skip') {
                    fail(
                        'invalid-state',
                        `Job ${jobId} already has a queued/running run and its overlap policy is skip.`,
                    );
                }
                return createRun(job, at, 'manual', at, actor).runId;
            });
            return executeRun(runId, at, actor);
        },

        async tick(tickOptions = {}): Promise<TickResult> {
            const asOf = timestamp(tickOptions.asOf);
            const actor = tickOptions.actor ?? defaultActor;
            let onlyJobIds: ReadonlySet<string> | undefined;
            if (tickOptions.onlyJobIds !== undefined) {
                if (
                    !Array.isArray(tickOptions.onlyJobIds) ||
                    tickOptions.onlyJobIds.some(
                        (jobId) => typeof jobId !== 'string' || jobId.length === 0,
                    )
                ) {
                    fail('invalid-definition', 'onlyJobIds must be an array of job ids.');
                }
                onlyJobIds = new Set(tickOptions.onlyJobIds);
                for (const jobId of onlyJobIds) {
                    requireJob(jobId);
                }
            }
            const recoveredRunIds = recoverOrphanedRunning(asOf, actor, onlyJobIds);
            const executedRunIds: string[] = [];
            const skippedRunIds: string[] = [];

            // 1) Due retries / queued runs of active jobs, oldest first.
            const dueQueued = state.runs
                .filter(
                    (run) =>
                        run.status === 'queued' &&
                        run.availableAt <= asOf &&
                        (onlyJobIds === undefined || onlyJobIds.has(run.jobId)),
                )
                .filter((run) => requireJob(run.jobId).status === 'active')
                .map((run) => run.runId);
            for (const runId of dueQueued) {
                const run = requireRun(runId);
                if (
                    run.status !== 'queued' ||
                    run.availableAt > asOf ||
                    requireJob(run.jobId).status !== 'active'
                ) {
                    continue;
                }
                await executeRun(runId, asOf, actor);
                executedRunIds.push(runId);
            }

            // 2) Due scheduled jobs.
            // Re-read each job after earlier handlers yield, including when
            // a concurrent cancellation or pause followed a rolled-back edit.
            for (const jobId of state.jobs.map((job) => job.definition.jobId)) {
                if (onlyJobIds !== undefined && !onlyJobIds.has(jobId)) {
                    continue;
                }
                const job = requireJob(jobId);
                if (job.status !== 'active') {
                    continue;
                }
                const due = jobDueState(scheduledJobOf(job), {
                    asOf,
                    lastRunAt: job.lastScheduledFor,
                });
                if (due.missedRunAt === null) {
                    transact(() => {
                        const current = requireJob(job.definition.jobId);
                        current.nextRunAt = due.nextRunAt;
                    });
                    continue;
                }
                const missedRunAt = due.missedRunAt;
                const missed = countMissed(job, job.lastScheduledFor, asOf);
                if (due.action === 'skip-misfire') {
                    const skippedId = transact(() => {
                        const current = requireJob(job.definition.jobId);
                        const run = createRun(
                            current,
                            missedRunAt,
                            'missed-recovery',
                            asOf,
                            actor,
                            {
                                missedCount: missed,
                            },
                        );
                        run.status = 'skipped-misfire';
                        run.updatedAt = asOf;
                        current.lastScheduledFor = missedRunAt;
                        current.nextRunAt = due.nextRunAt;
                        current.updatedAt = asOf;
                        appendAudit({
                            at: asOf,
                            actor,
                            action: 'run.skipped-misfire',
                            jobId: current.definition.jobId,
                            runId: run.runId,
                            detail: `Job ${current.definition.jobId} missed ${String(missed)} instant(s); misfire policy skip, latest ${missedRunAt} recorded as skipped.`,
                        });
                        return run.runId;
                    });
                    skippedRunIds.push(skippedId);
                    continue;
                }
                // Overlap: a queued/running run already exists.
                const overlapping = state.runs.some(
                    (run) =>
                        run.jobId === job.definition.jobId &&
                        (run.status === 'queued' || run.status === 'running'),
                );
                if (overlapping) {
                    const skippedId = transact(() => {
                        const current = requireJob(job.definition.jobId);
                        const run = createRun(current, missedRunAt, 'schedule', asOf, actor, {
                            missedCount: missed,
                        });
                        run.updatedAt = asOf;
                        if (current.definition.overlapPolicy === 'skip') {
                            run.status = 'skipped-overlap';
                            appendAudit({
                                at: asOf,
                                actor,
                                action: 'run.skipped-overlap',
                                jobId: current.definition.jobId,
                                runId: run.runId,
                                detail: `Job ${current.definition.jobId} instant ${missedRunAt} skipped: previous run still queued/running (overlap policy skip).`,
                            });
                        } else {
                            run.status = 'dead-letter';
                            run.failureAlert = makeAlert(
                                current,
                                run,
                                asOf,
                                `Job ${current.definition.jobId} instant ${missedRunAt} failed: previous run still queued/running (overlap policy fail).`,
                                { runId: run.runId, error: 'overlap' },
                            );
                            appendAudit({
                                at: asOf,
                                actor,
                                action: 'run.dead-lettered',
                                jobId: current.definition.jobId,
                                runId: run.runId,
                                detail: `Job ${current.definition.jobId} instant ${missedRunAt} dead-lettered: overlap policy fail.`,
                            });
                        }
                        current.lastScheduledFor = missedRunAt;
                        current.nextRunAt = due.nextRunAt;
                        current.updatedAt = asOf;
                        return run.runId;
                    });
                    skippedRunIds.push(skippedId);
                    continue;
                }
                handlerFor(job.definition.workflowKind);
                const trigger: DurableRunTrigger =
                    due.action === 'run-once-after-misfire' ? 'missed-recovery' : 'schedule';
                const runId = transact(() => {
                    const current = requireJob(job.definition.jobId);
                    const run = createRun(current, missedRunAt, trigger, asOf, actor, {
                        missedCount: missed,
                    });
                    current.lastScheduledFor = missedRunAt;
                    current.nextRunAt = due.nextRunAt;
                    current.updatedAt = asOf;
                    return run.runId;
                });
                await executeRun(runId, asOf, actor);
                executedRunIds.push(runId);
            }

            return Object.freeze({
                asOf,
                executedRunIds: Object.freeze(executedRunIds),
                skippedRunIds: Object.freeze(skippedRunIds),
                recoveredRunIds: Object.freeze(recoveredRunIds),
            });
        },

        cancelRun(runId, reason, cancelOptions = {}): DurableRun {
            const at = timestamp(cancelOptions.at);
            const cancelReason = requireNonEmptyString(reason, 'cancel reason');
            return transact(() => {
                const run = requireRun(runId);
                if (run.status !== 'queued' && run.status !== 'running') {
                    fail(
                        'invalid-state',
                        `Run ${runId} in state ${run.status} cannot be cancelled.`,
                    );
                }
                markCancelled(run, cancelReason, at);
                appendAudit({
                    at,
                    actor: cancelOptions.actor ?? defaultActor,
                    action: 'run.cancelled',
                    jobId: run.jobId,
                    runId,
                    detail: `Run ${runId} cancelled: ${cancelReason}`,
                });
                return runSnapshot(run);
            });
        },

        requeueRun(runId, requeueOptions = {}): DurableRun {
            const at = timestamp(requeueOptions.at);
            const actor = requeueOptions.actor ?? defaultActor;
            return transact(() => {
                const original = requireRun(runId);
                if (original.status !== 'dead-letter' && original.status !== 'failed') {
                    fail(
                        'invalid-state',
                        `Run ${runId} in state ${original.status} cannot be requeued; only dead-letter/failed runs can.`,
                    );
                }
                const job = requireJob(original.jobId);
                if (job.status === 'cancelled') {
                    fail('invalid-state', `Job ${job.definition.jobId} is cancelled.`);
                }
                const run = createRun(job, original.scheduledFor, 'requeue', at, actor, {
                    requeueOf: runId,
                });
                appendAudit({
                    at,
                    actor,
                    action: 'run.requeued',
                    jobId: run.jobId,
                    runId: run.runId,
                    detail: `Dead-letter run ${runId} requeued as ${run.runId} with a fresh retry budget; original history preserved.`,
                });
                return runSnapshot(run);
            });
        },

        getRun(runId): DurableRun | undefined {
            const run = state.runs.find((candidate) => candidate.runId === runId);
            return run === undefined ? undefined : runSnapshot(run);
        },

        listRuns(jobId?): readonly DurableRun[] {
            return Object.freeze(
                state.runs
                    .filter((run) => jobId === undefined || run.jobId === jobId)
                    .map(runSnapshot),
            );
        },

        listDeadLetter(): readonly DurableRun[] {
            return Object.freeze(
                state.runs.filter((run) => run.status === 'dead-letter').map(runSnapshot),
            );
        },

        auditLog(): readonly DurableAuditEntry[] {
            return Object.freeze(state.audit.map((entry) => frozenCopy(entry)));
        },

        listNotifications(): readonly NotificationIntent[] {
            return Object.freeze(state.notifications.map((entry) => frozenCopy(entry)));
        },

        timerPausedAt(): string | null {
            return state.timerPause?.pausedAt ?? null;
        },

        setTimerPaused(pausedAt, pauseOptions = {}): string | null {
            const actor = pauseOptions.actor ?? defaultActor;
            if (pausedAt !== null) {
                const at = timestamp(pausedAt);
                if (state.timerPause !== undefined) {
                    return state.timerPause.pausedAt;
                }
                return transact(() => {
                    state.timerPause = { pausedAt: at, actor };
                    appendAudit({
                        at,
                        actor,
                        action: 'timer.paused',
                        detail:
                            'In-process automation timer paused by owner control; ' +
                            'pause persists across restart until explicitly resumed. ' +
                            'Manual tick remains available.',
                    });
                    return at;
                });
            }
            if (state.timerPause === undefined) {
                return null;
            }
            const at = timestamp(pauseOptions.at);
            return transact(() => {
                delete state.timerPause;
                appendAudit({
                    at,
                    actor,
                    action: 'timer.resumed',
                    detail:
                        'In-process automation timer resumed by owner control; ' +
                        'cadence restarts from resume, missed instants are ' +
                        'reported once per job, never burst-caught-up.',
                });
                return null;
            });
        },
    };

    // One instance owns the store. Reject overlapping dispatch rather than
    // queuing stale manual requests or deadlocking a handler that calls back
    // into the scheduler. The guard spans recovery, attempts and notification.
    // Synchronous cancellation, pause and reads remain available.
    let dispatching = false;
    async function dispatch<T>(operation: () => Promise<T>): Promise<T> {
        if (dispatching) {
            fail('job-conflict', 'An automation tick or manual run is already in progress.');
        }
        dispatching = true;
        try {
            return await operation();
        } finally {
            dispatching = false;
        }
    }

    return {
        ...automation,
        runNow: (jobId, runOptions) => dispatch(() => automation.runNow(jobId, runOptions)),
        tick: (tickOptions) => dispatch(() => automation.tick(tickOptions)),
    };
}

/* ------------------------------------------------------------------ */
/* Server-route-ready adapter                                          */
/* ------------------------------------------------------------------ */

export interface AutomationRouteRequest {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
}

export interface AutomationRouteResponse {
    readonly status: number;
    readonly body: unknown;
}

/**
 * Pure route handler for mounting in the dashboard server:
 * - `POST /api/v1/automation/validate` checks a draft without registering it.
 * - `GET  /api/v1/automation/jobs` · `POST /api/v1/automation/jobs`
 * - `POST /api/v1/automation/jobs/:jobId/pause|resume|cancel|run`
 * - `POST /api/v1/automation/tick` `{asOf?}`
 * - `GET  /api/v1/automation/runs` · `GET /api/v1/automation/runs/:runId`
 * - `POST /api/v1/automation/runs/:runId/cancel|requeue`
 * - `GET  /api/v1/automation/dead-letter|audit|notifications`
 * Errors are `{error: {code, message}}` with 400/404/409 as fits.
 * Authentication/authorization stays with the host server.
 */
export function createAutomationRouteHandler(
    automation: DurableAutomation,
): (request: AutomationRouteRequest) => Promise<AutomationRouteResponse> {
    return async (request: AutomationRouteRequest): Promise<AutomationRouteResponse> => {
        try {
            const path = request.path.split('?')[0] ?? request.path;
            const segments = path.split('/').filter((segment) => segment.length > 0);
            const isBase =
                segments[0] === 'api' && segments[1] === 'v1' && segments[2] === 'automation';
            if (!isBase) {
                return {
                    status: 404,
                    body: { error: { code: 'not-found', message: 'Unknown route.' } },
                };
            }
            const body: Record<string, unknown> = isRecord(request.body) ? request.body : {};
            const at = typeof body['at'] === 'string' ? body['at'] : undefined;
            const actor = typeof body['actor'] === 'string' ? body['actor'] : undefined;
            const timing = {
                ...(at === undefined ? {} : { at }),
                ...(actor === undefined ? {} : { actor }),
            };

            if (segments[3] === 'validate' && segments.length === 4 && request.method === 'POST') {
                const definition = validateDurableJobDefinition(body['definition']);
                return { status: 200, body: { definition, registered: false } };
            }
            if (segments[3] === 'jobs' && segments.length === 4) {
                if (request.method === 'GET') {
                    return { status: 200, body: { jobs: automation.listJobs() } };
                }
                if (request.method === 'POST') {
                    return {
                        status: 201,
                        body: { job: automation.defineJob(body['definition'] ?? body, timing) },
                    };
                }
            }
            if (segments[3] === 'jobs' && segments.length === 6 && request.method === 'POST') {
                const jobId = decodeURIComponent(segments[4] as string);
                switch (segments[5]) {
                    case 'pause':
                        return { status: 200, body: { job: automation.pauseJob(jobId, timing) } };
                    case 'resume':
                        return { status: 200, body: { job: automation.resumeJob(jobId, timing) } };
                    case 'cancel':
                        return { status: 200, body: { job: automation.cancelJob(jobId, timing) } };
                    case 'run':
                        return {
                            status: 200,
                            body: { run: await automation.runNow(jobId, timing) },
                        };
                    default:
                        break;
                }
            }
            if (segments[3] === 'tick' && segments.length === 4 && request.method === 'POST') {
                const asOf = typeof body['asOf'] === 'string' ? body['asOf'] : at;
                return {
                    status: 200,
                    body: {
                        tick: await automation.tick({
                            ...(asOf === undefined ? {} : { asOf }),
                            ...(actor === undefined ? {} : { actor }),
                        }),
                    },
                };
            }
            if (segments[3] === 'runs' && segments.length === 4 && request.method === 'GET') {
                return { status: 200, body: { runs: automation.listRuns() } };
            }
            if (segments[3] === 'runs' && segments.length === 5 && request.method === 'GET') {
                const runId = decodeURIComponent(segments[4] as string);
                const run = automation.getRun(runId);
                if (run === undefined) {
                    fail('unknown-run', `Unknown run: ${runId}`);
                }
                return { status: 200, body: { run } };
            }
            if (segments[3] === 'runs' && segments.length === 6 && request.method === 'POST') {
                const runId = decodeURIComponent(segments[4] as string);
                if (segments[5] === 'cancel') {
                    const reason =
                        typeof body['reason'] === 'string' ? body['reason'] : 'cancelled via API';
                    return {
                        status: 200,
                        body: { run: automation.cancelRun(runId, reason, timing) },
                    };
                }
                if (segments[5] === 'requeue') {
                    return { status: 201, body: { run: automation.requeueRun(runId, timing) } };
                }
            }
            if (request.method === 'GET' && segments.length === 4) {
                if (segments[3] === 'dead-letter') {
                    return { status: 200, body: { runs: automation.listDeadLetter() } };
                }
                if (segments[3] === 'audit') {
                    return { status: 200, body: { audit: automation.auditLog() } };
                }
                if (segments[3] === 'notifications') {
                    return { status: 200, body: { notifications: automation.listNotifications() } };
                }
            }
            return {
                status: 404,
                body: { error: { code: 'not-found', message: 'Unknown route.' } },
            };
        } catch (error) {
            if (error instanceof DurableAutomationError) {
                const status =
                    error.code === 'unknown-job' || error.code === 'unknown-run'
                        ? 404
                        : error.code === 'invalid-state' || error.code === 'job-conflict'
                          ? 409
                          : 400;
                return { status, body: { error: { code: error.code, message: error.message } } };
            }
            throw error;
        }
    };
}
