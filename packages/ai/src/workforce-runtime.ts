/**
 * Persistent AI workforce runtime (Mission R closure, slice A).
 *
 * Builds a durable task runtime over the in-memory workforce registry
 * in {@link ./workforce.ts}: tasks survive process restarts through a
 * pluggable store (JSON file or in-memory), workers claim tasks under
 * a lease with heartbeat, and every transition is recorded in an
 * append-only audit log. Specialist handlers are pure functions over a
 * caller-supplied {@link FinancialContext}; the context itself is
 * never persisted, and missing data is reported, never invented.
 *
 * Safety posture (fail closed throughout):
 *
 * - The JSON store is checksum-sealed (SHA-256 over canonical JSON)
 *   and structurally validated on load. A tampered, truncated or
 *   malformed file throws; it is never silently reset to empty.
 * - Saves are atomic: write to a temp file in the same directory,
 *   fsync, rename over the target, fsync the directory. A crash
 *   mid-save leaves either the old or the new state, never a torn one.
 *   If a save fails, the in-memory mutation is rolled back.
 * - Submission is idempotent: the same idempotency key with the same
 *   payload returns the existing task; the same key with a different
 *   payload is a conflict, not a silent overwrite.
 * - A claimed task carries a lease. Heartbeats extend the lease but
 *   never the task timeout. An expired lease (crashed worker) or an
 *   exceeded timeout requeues the task while its bounded retry budget
 *   lasts, then dead-letters it. Recovery runs on construction, so a
 *   restarted process picks up exactly where the crashed one stopped.
 * - `write`, `paid` and `trade` tasks cannot be claimed without a
 *   recorded approval for that exact task and action class (the same
 *   gate as workforce.ts). Approval is a record, never an assumption.
 * - Cancellation is terminal: a cancelled task's worker can no longer
 *   heartbeat, complete or fail it.
 * - The audit log is append-only with contiguous sequence numbers;
 *   no update or delete operation exists, and snapshots are frozen.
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

import type {
    AnyBuiltFinancialContextSection,
    FinancialContext,
    FinancialContextSectionKind,
} from './financial-context.js';
import { APPROVAL_REQUIRED_ACTION_CLASSES, WORKFORCE_ACTION_CLASSES } from './workforce.js';
import type { WorkforceActionClass, WorkforceRoleId } from './workforce.js';

/** Specialists with a pure handler in this module. */
export type SpecialistId =
    | 'data-quality'
    | 'portfolio'
    | 'risk'
    | 'planner'
    | 'equity'
    | 'mutual-fund'
    | 'quant'
    | 'reconciliation'
    | 'chief-analyst';

export const SPECIALIST_IDS: readonly SpecialistId[] = [
    'data-quality',
    'portfolio',
    'risk',
    'planner',
    'equity',
    'mutual-fund',
    'quant',
    'reconciliation',
    'chief-analyst',
];

/** Each specialist is the runtime handler for one workforce role. */
export const SPECIALIST_ROLES: Readonly<Record<SpecialistId, WorkforceRoleId>> = {
    'data-quality': 'data-quality',
    portfolio: 'portfolio',
    risk: 'risk',
    planner: 'planner',
    equity: 'equity',
    'mutual-fund': 'mutual-fund',
    quant: 'quant',
    reconciliation: 'reconciliation',
    'chief-analyst': 'chief-analyst',
};

export type RuntimeTaskState = 'queued' | 'running' | 'completed' | 'cancelled' | 'dead-letter';

export const RUNTIME_TASK_STATES: readonly RuntimeTaskState[] = [
    'queued',
    'running',
    'completed',
    'cancelled',
    'dead-letter',
];

export interface SpecialistResult {
    readonly specialist: SpecialistId;
    /** `missing-data`: primary input absent. `partial`: some input absent. */
    readonly status: 'ok' | 'partial' | 'missing-data';
    readonly findings: readonly string[];
    /** Named gaps (sections or classifications) that were not supplied. */
    readonly missingData: readonly string[];
    /** Derived figures only; `null` where the input does not support one. */
    readonly metrics: Readonly<Record<string, number | null>>;
    readonly evidenceRefs: readonly string[];
}

export interface TaskLease {
    readonly workerId: string;
    readonly claimedAt: string;
    readonly heartbeatAt: string;
    readonly expiresAt: string;
    readonly attempt: number;
}

export interface RuntimeTask {
    readonly id: string;
    readonly idempotencyKey: string;
    readonly specialist: SpecialistId;
    readonly title: string;
    readonly actionClass: WorkforceActionClass;
    readonly state: RuntimeTaskState;
    /** Explicit retry budget: retries permitted after the first attempt. */
    readonly maxRetries: number;
    /** Attempts claimed so far (first attempt plus retries used). */
    readonly attempts: number;
    /** Hard per-attempt deadline from claim; heartbeat cannot extend it. */
    readonly timeoutMs: number;
    readonly createdAt: string;
    readonly updatedAt: string;
    /** Retry backoff gate: not claimable before this instant. */
    readonly availableAt: string;
    readonly lease?: TaskLease;
    readonly result?: SpecialistResult;
    readonly failureReason?: string;
    readonly cancelReason?: string;
}

export interface RuntimeApproval {
    readonly id: string;
    readonly taskId: string;
    readonly actionClass: WorkforceActionClass;
    readonly approvedBy: string;
    readonly approvedAt: string;
    readonly note?: string;
}

export type RuntimeAuditEventType =
    | 'task-submitted'
    | 'task-claimed'
    | 'task-heartbeat'
    | 'task-completed'
    | 'task-retry-queued'
    | 'task-dead-lettered'
    | 'task-cancelled'
    | 'task-recovered'
    | 'task-timed-out'
    | 'approval-recorded';

export interface RuntimeAuditEntry {
    /** Monotonic sequence number, starting at 1; entries are never edited. */
    readonly seq: number;
    readonly at: string;
    readonly type: RuntimeAuditEventType;
    readonly actor: string;
    readonly taskId?: string;
    readonly detail: string;
}

export interface WorkforceRuntimeState {
    readonly version: 1;
    readonly tasks: readonly RuntimeTask[];
    readonly approvals: readonly RuntimeApproval[];
    readonly audit: readonly RuntimeAuditEntry[];
}

/**
 * Persistence seam. `load` returns `null` only when no state exists
 * yet; corrupt state must throw (fail closed), never return empty.
 */
export interface WorkforceRuntimeStore {
    load(): WorkforceRuntimeState | null;
    save(state: WorkforceRuntimeState): void;
}

export type WorkforceRuntimeErrorCode =
    | 'invalid-config'
    | 'duplicate-id'
    | 'idempotency-conflict'
    | 'unknown-task'
    | 'invalid-state'
    | 'approval-required'
    | 'lease-not-held'
    | 'lease-expired'
    | 'store-corrupt'
    | 'store-write-failed';

export class WorkforceRuntimeError extends Error {
    public readonly code: WorkforceRuntimeErrorCode;

    public constructor(code: WorkforceRuntimeErrorCode, message: string) {
        super(message);
        this.name = 'WorkforceRuntimeError';
        this.code = code;
    }
}

function fail(code: WorkforceRuntimeErrorCode, message: string): never {
    throw new WorkforceRuntimeError(code, message);
}

/* ------------------------------------------------------------------ */
/* Canonical JSON, checksum, structural validation                     */
/* ------------------------------------------------------------------ */

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
        .join(',')}}`;
}

function checksumOf(state: unknown): string {
    return createHash('sha256').update(canonicalJson(state), 'utf8').digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function corrupt(message: string): never {
    return fail('store-corrupt', `Workforce runtime store is corrupt: ${message}`);
}

function requireKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    what: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            corrupt(`${what} has unknown field "${key}"`);
        }
    }
}

function requireString(value: unknown, what: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        corrupt(`${what} must be a non-empty string`);
    }
    return value;
}

function requireTimestamp(value: unknown, what: string): string {
    const text = requireString(value, what);
    if (Number.isNaN(Date.parse(text))) {
        corrupt(`${what} must be an ISO timestamp`);
    }
    return text;
}

function requireNonNegativeInt(value: unknown, what: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        corrupt(`${what} must be a non-negative integer`);
    }
    return value;
}

function requireStringArray(value: unknown, what: string): string[] {
    if (!Array.isArray(value)) {
        corrupt(`${what} must be an array`);
    }
    return (value as unknown[]).map((entry, index) =>
        requireString(entry, `${what}[${String(index)}]`),
    );
}

function validateResult(raw: unknown, what: string): SpecialistResult {
    if (!isRecord(raw)) {
        corrupt(`${what} must be an object`);
    }
    const record = raw;
    requireKeys(
        record,
        ['specialist', 'status', 'findings', 'missingData', 'metrics', 'evidenceRefs'],
        what,
    );
    if (!SPECIALIST_IDS.includes(record['specialist'] as SpecialistId)) {
        corrupt(`${what}.specialist is unknown`);
    }
    if (!['ok', 'partial', 'missing-data'].includes(record['status'] as string)) {
        corrupt(`${what}.status is unknown`);
    }
    if (!isRecord(record['metrics'])) {
        corrupt(`${what}.metrics must be an object`);
    }
    const metrics: Record<string, number | null> = {};
    for (const [key, metric] of Object.entries(record['metrics'])) {
        if (metric !== null && (typeof metric !== 'number' || !Number.isFinite(metric))) {
            corrupt(`${what}.metrics.${key} must be a finite number or null`);
        }
        metrics[key] = metric;
    }
    return {
        specialist: record['specialist'] as SpecialistId,
        status: record['status'] as SpecialistResult['status'],
        findings: requireStringArray(record['findings'], `${what}.findings`),
        missingData: requireStringArray(record['missingData'], `${what}.missingData`),
        metrics,
        evidenceRefs: requireStringArray(record['evidenceRefs'], `${what}.evidenceRefs`),
    };
}

function validateLease(raw: unknown, what: string): TaskLease {
    if (!isRecord(raw)) {
        corrupt(`${what} must be an object`);
    }
    const record = raw;
    requireKeys(record, ['workerId', 'claimedAt', 'heartbeatAt', 'expiresAt', 'attempt'], what);
    const attempt = requireNonNegativeInt(record['attempt'], `${what}.attempt`);
    if (attempt < 1) {
        corrupt(`${what}.attempt must be at least 1`);
    }
    return {
        workerId: requireString(record['workerId'], `${what}.workerId`),
        claimedAt: requireTimestamp(record['claimedAt'], `${what}.claimedAt`),
        heartbeatAt: requireTimestamp(record['heartbeatAt'], `${what}.heartbeatAt`),
        expiresAt: requireTimestamp(record['expiresAt'], `${what}.expiresAt`),
        attempt,
    };
}

/**
 * Validate (and rebuild) persisted state. Any structural defect,
 * duplicate id, broken audit sequence or inconsistent lease rejects
 * the whole state — partial recovery of financial-workflow state
 * would be worse than refusing to start.
 */
export function validateWorkforceRuntimeState(raw: unknown): WorkforceRuntimeState {
    if (!isRecord(raw)) {
        corrupt('state must be an object');
    }
    const record = raw;
    requireKeys(record, ['version', 'tasks', 'approvals', 'audit'], 'state');
    if (record['version'] !== 1) {
        corrupt(`unsupported state version ${String(record['version'])}`);
    }
    if (
        !Array.isArray(record['tasks']) ||
        !Array.isArray(record['approvals']) ||
        !Array.isArray(record['audit'])
    ) {
        corrupt('state.tasks, state.approvals and state.audit must be arrays');
    }

    const taskIds = new Set<string>();
    const idempotencyKeys = new Set<string>();
    const tasks: RuntimeTask[] = (record['tasks'] as unknown[]).map((entry, index) => {
        const what = `tasks[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${what} must be an object`);
        }
        const task = entry;
        requireKeys(
            task,
            [
                'id',
                'idempotencyKey',
                'specialist',
                'title',
                'actionClass',
                'state',
                'maxRetries',
                'attempts',
                'timeoutMs',
                'createdAt',
                'updatedAt',
                'availableAt',
                'lease',
                'result',
                'failureReason',
                'cancelReason',
            ],
            what,
        );
        const id = requireString(task['id'], `${what}.id`);
        const idempotencyKey = requireString(task['idempotencyKey'], `${what}.idempotencyKey`);
        if (taskIds.has(id)) {
            corrupt(`duplicate task id "${id}"`);
        }
        if (idempotencyKeys.has(idempotencyKey)) {
            corrupt(`duplicate idempotency key "${idempotencyKey}"`);
        }
        taskIds.add(id);
        idempotencyKeys.add(idempotencyKey);
        if (!SPECIALIST_IDS.includes(task['specialist'] as SpecialistId)) {
            corrupt(`${what}.specialist is unknown`);
        }
        if (!WORKFORCE_ACTION_CLASSES.includes(task['actionClass'] as WorkforceActionClass)) {
            corrupt(`${what}.actionClass is unknown`);
        }
        if (!RUNTIME_TASK_STATES.includes(task['state'] as RuntimeTaskState)) {
            corrupt(`${what}.state is unknown`);
        }
        const maxRetries = requireNonNegativeInt(task['maxRetries'], `${what}.maxRetries`);
        const attempts = requireNonNegativeInt(task['attempts'], `${what}.attempts`);
        if (attempts > maxRetries + 1) {
            corrupt(`${what}.attempts exceeds its retry budget`);
        }
        const timeoutMs = requireNonNegativeInt(task['timeoutMs'], `${what}.timeoutMs`);
        if (timeoutMs < 1) {
            corrupt(`${what}.timeoutMs must be positive`);
        }
        const state = task['state'] as RuntimeTaskState;
        const lease =
            task['lease'] === undefined ? undefined : validateLease(task['lease'], `${what}.lease`);
        if (state === 'running' && lease === undefined) {
            corrupt(`${what} is running without a lease`);
        }
        if (state !== 'running' && lease !== undefined) {
            corrupt(`${what} holds a lease while ${state}`);
        }
        if (lease !== undefined && lease.attempt !== attempts) {
            corrupt(`${what}.lease.attempt does not match attempts`);
        }
        return {
            id,
            idempotencyKey,
            specialist: task['specialist'] as SpecialistId,
            title: requireString(task['title'], `${what}.title`),
            actionClass: task['actionClass'] as WorkforceActionClass,
            state,
            maxRetries,
            attempts,
            timeoutMs,
            createdAt: requireTimestamp(task['createdAt'], `${what}.createdAt`),
            updatedAt: requireTimestamp(task['updatedAt'], `${what}.updatedAt`),
            availableAt: requireTimestamp(task['availableAt'], `${what}.availableAt`),
            ...(lease !== undefined ? { lease } : {}),
            ...(task['result'] !== undefined
                ? { result: validateResult(task['result'], `${what}.result`) }
                : {}),
            ...(task['failureReason'] !== undefined
                ? { failureReason: requireString(task['failureReason'], `${what}.failureReason`) }
                : {}),
            ...(task['cancelReason'] !== undefined
                ? { cancelReason: requireString(task['cancelReason'], `${what}.cancelReason`) }
                : {}),
        };
    });

    const approvalIds = new Set<string>();
    const approvals: RuntimeApproval[] = (record['approvals'] as unknown[]).map((entry, index) => {
        const what = `approvals[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${what} must be an object`);
        }
        const approval = entry;
        requireKeys(
            approval,
            ['id', 'taskId', 'actionClass', 'approvedBy', 'approvedAt', 'note'],
            what,
        );
        const id = requireString(approval['id'], `${what}.id`);
        if (approvalIds.has(id)) {
            corrupt(`duplicate approval id "${id}"`);
        }
        approvalIds.add(id);
        const taskId = requireString(approval['taskId'], `${what}.taskId`);
        if (!taskIds.has(taskId)) {
            corrupt(`${what} references unknown task "${taskId}"`);
        }
        if (!WORKFORCE_ACTION_CLASSES.includes(approval['actionClass'] as WorkforceActionClass)) {
            corrupt(`${what}.actionClass is unknown`);
        }
        return {
            id,
            taskId,
            actionClass: approval['actionClass'] as WorkforceActionClass,
            approvedBy: requireString(approval['approvedBy'], `${what}.approvedBy`),
            approvedAt: requireTimestamp(approval['approvedAt'], `${what}.approvedAt`),
            ...(approval['note'] !== undefined
                ? { note: requireString(approval['note'], `${what}.note`) }
                : {}),
        };
    });

    const auditTypes: readonly string[] = [
        'task-submitted',
        'task-claimed',
        'task-heartbeat',
        'task-completed',
        'task-retry-queued',
        'task-dead-lettered',
        'task-cancelled',
        'task-recovered',
        'task-timed-out',
        'approval-recorded',
    ];
    const audit: RuntimeAuditEntry[] = (record['audit'] as unknown[]).map((entry, index) => {
        const what = `audit[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${what} must be an object`);
        }
        const auditEntry = entry;
        requireKeys(auditEntry, ['seq', 'at', 'type', 'actor', 'taskId', 'detail'], what);
        if (auditEntry['seq'] !== index + 1) {
            corrupt(`${what}.seq breaks the contiguous audit sequence`);
        }
        if (!auditTypes.includes(auditEntry['type'] as string)) {
            corrupt(`${what}.type is unknown`);
        }
        return {
            seq: index + 1,
            at: requireTimestamp(auditEntry['at'], `${what}.at`),
            type: auditEntry['type'] as RuntimeAuditEventType,
            actor: requireString(auditEntry['actor'], `${what}.actor`),
            ...(auditEntry['taskId'] !== undefined
                ? { taskId: requireString(auditEntry['taskId'], `${what}.taskId`) }
                : {}),
            detail: requireString(auditEntry['detail'], `${what}.detail`),
        };
    });

    return { version: 1, tasks, approvals, audit };
}

/* ------------------------------------------------------------------ */
/* Stores                                                              */
/* ------------------------------------------------------------------ */

/** Volatile store for tests and ephemeral runs; still validated. */
export function createInMemoryWorkforceRuntimeStore(
    initial?: WorkforceRuntimeState,
): WorkforceRuntimeStore {
    let held: WorkforceRuntimeState | null =
        initial === undefined ? null : validateWorkforceRuntimeState(structuredClone(initial));
    return {
        load(): WorkforceRuntimeState | null {
            return held === null ? null : structuredClone(held);
        },
        save(state: WorkforceRuntimeState): void {
            held = validateWorkforceRuntimeState(structuredClone(state));
        },
    };
}

let tempCounter = 0;

/**
 * JSON-file store. Envelope: `{version, checksum, state}` where the
 * checksum is SHA-256 over the canonical JSON of `state`. Any edit to
 * the file that does not recompute the checksum is detected on load
 * and refused; structural validation then runs regardless.
 */
export function createJsonFileWorkforceRuntimeStore(path: string): WorkforceRuntimeStore {
    if (typeof path !== 'string' || path.trim().length === 0) {
        fail('invalid-config', 'JSON store path must be a non-empty string.');
    }
    return {
        load(): WorkforceRuntimeState | null {
            if (!existsSync(path)) {
                return null;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
            } catch {
                return corrupt(`file ${path} is not valid JSON`);
            }
            if (!isRecord(parsed)) {
                return corrupt('envelope must be an object');
            }
            requireKeys(parsed, ['version', 'checksum', 'state'], 'envelope');
            if (parsed['version'] !== 1) {
                return corrupt(`unsupported envelope version ${String(parsed['version'])}`);
            }
            const checksum = parsed['checksum'];
            if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
                return corrupt('envelope checksum is malformed');
            }
            const expected = Buffer.from(checksumOf(parsed['state']), 'utf8');
            const actual = Buffer.from(checksum, 'utf8');
            if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
                return corrupt('checksum mismatch: file was tampered with or torn');
            }
            return validateWorkforceRuntimeState(parsed['state']);
        },
        save(state: WorkforceRuntimeState): void {
            const validated = validateWorkforceRuntimeState(structuredClone(state));
            const envelope = {
                version: 1,
                checksum: checksumOf(validated),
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
                // Best-effort directory fsync so the rename itself is
                // durable; unsupported on some platforms, where the
                // rename is still atomic.
                try {
                    const dirFd = openSync(directory, 'r');
                    try {
                        fsyncSync(dirFd);
                    } finally {
                        closeSync(dirFd);
                    }
                } catch {
                    /* atomicity already achieved via rename */
                }
            } catch (error) {
                try {
                    unlinkSync(tempPath);
                } catch {
                    /* temp file may never have been created */
                }
                fail(
                    'store-write-failed',
                    `Failed to persist workforce runtime state to ${path}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        },
    };
}

/* ------------------------------------------------------------------ */
/* Specialist handlers (pure functions over a supplied context)        */
/* ------------------------------------------------------------------ */

type Context = FinancialContext | null | undefined;

function sectionOf(
    context: Context,
    kind: FinancialContextSectionKind,
): AnyBuiltFinancialContextSection | undefined {
    if (context === null || context === undefined) {
        return undefined;
    }
    return context.sections.find((section) => section.kind === kind);
}

function missingSections(
    context: Context,
    required: readonly FinancialContextSectionKind[],
): string[] {
    if (context === null || context === undefined) {
        return ['financial-context', ...required];
    }
    return required.filter((kind) => sectionOf(context, kind) === undefined);
}

function evidenceFor(context: Context, kinds: readonly FinancialContextSectionKind[]): string[] {
    if (context === null || context === undefined) {
        return [];
    }
    return context.evidence
        .filter((entry) => kinds.includes(entry.section))
        .map((entry) => entry.id);
}

function result(
    specialist: SpecialistId,
    primaryMissing: boolean,
    missingData: string[],
    findings: string[],
    metrics: Record<string, number | null>,
    evidenceRefs: string[],
): SpecialistResult {
    return {
        specialist,
        status: primaryMissing ? 'missing-data' : missingData.length > 0 ? 'partial' : 'ok',
        findings,
        missingData,
        metrics,
        evidenceRefs,
    };
}

function ratioBps(numerator: number, denominator: number): number | null {
    return denominator > 0 ? Math.floor((numerator * 10_000) / denominator) : null;
}

export type SpecialistHandler = (context: Context) => SpecialistResult;

const dataQualityHandler: SpecialistHandler = (context) => {
    const required: FinancialContextSectionKind[] = [
        'assets',
        'liabilities',
        'investments',
        'transactions',
        'cashflows',
        'goals',
        'allocation',
    ];
    const missing = missingSections(context, required);
    if (context === null || context === undefined) {
        return result(
            'data-quality',
            true,
            missing,
            ['No financial context was supplied; nothing can be validated.'],
            { confidenceBps: null, presentSections: 0, staleSections: null },
            [],
        );
    }
    const findings = [
        `${String(context.sections.length)} of ${String(required.length)} sections present; confidence ${String(context.confidence.scoreBps)} bps (completeness ${String(context.confidence.completenessBps)}, freshness ${String(context.confidence.freshnessBps)}).`,
    ];
    if (context.staleSections.length > 0) {
        findings.push(`Stale sections: ${context.staleSections.join(', ')}.`);
    }
    if (context.emptySections.length > 0) {
        findings.push(
            `Sections asserted empty by the caller: ${context.emptySections.join(', ')}.`,
        );
    }
    return result(
        'data-quality',
        context.sections.length === 0,
        missing,
        findings,
        {
            confidenceBps: context.confidence.scoreBps,
            presentSections: context.sections.length,
            staleSections: context.staleSections.length,
            evidenceCount: context.evidence.length,
        },
        evidenceFor(context, required),
    );
};

const portfolioHandler: SpecialistHandler = (context) => {
    const allocation = sectionOf(context, 'allocation');
    const investments = sectionOf(context, 'investments');
    const missing = missingSections(context, ['allocation', 'investments']);
    const findings: string[] = [];
    const metrics: Record<string, number | null> = {
        allocationTotalPaise: null,
        largestWeightBps: null,
        investedPaise: null,
        currentValuePaise: null,
    };
    if (allocation?.kind === 'allocation') {
        metrics['allocationTotalPaise'] = allocation.totals.totalValuePaise;
        const weights = allocation.items
            .map((item) => item.weightBps)
            .filter((weight): weight is number => weight !== undefined);
        metrics['largestWeightBps'] = weights.length > 0 ? Math.max(...weights) : null;
        if (weights.length === 0 && allocation.items.length > 0) {
            missing.push('allocation-weights');
        }
        findings.push(
            `Allocation covers ${String(allocation.items.length)} asset classes totalling ${String(allocation.totals.totalValuePaise)} paise.`,
        );
    }
    if (investments?.kind === 'investments') {
        metrics['investedPaise'] = investments.totals.totalInvestedPaise;
        metrics['currentValuePaise'] = investments.totals.totalCurrentValuePaise;
        if (investments.totals.totalCurrentValuePaise === null && investments.items.length > 0) {
            missing.push('investment-current-values');
            findings.push(
                `Current value is known for ${String(investments.totals.currentValueKnownCount)} of ${String(investments.totals.itemCount)} investments; no total is asserted.`,
            );
        }
    }
    if (findings.length === 0) {
        findings.push('No allocation or investment data was supplied.');
    }
    return result(
        'portfolio',
        allocation === undefined && investments === undefined,
        missing,
        findings,
        metrics,
        evidenceFor(context, ['allocation', 'investments']),
    );
};

const riskHandler: SpecialistHandler = (context) => {
    const assets = sectionOf(context, 'assets');
    const liabilities = sectionOf(context, 'liabilities');
    const allocation = sectionOf(context, 'allocation');
    const missing = missingSections(context, ['assets', 'liabilities', 'allocation']);
    const findings: string[] = [];
    const metrics: Record<string, number | null> = {
        assetsPaise: null,
        liabilitiesPaise: null,
        leverageBps: null,
        largestWeightBps: null,
    };
    if (assets?.kind === 'assets') {
        metrics['assetsPaise'] = assets.totals.totalValuePaise;
    }
    if (liabilities?.kind === 'liabilities') {
        metrics['liabilitiesPaise'] = liabilities.totals.totalOutstandingPaise;
    }
    if (assets?.kind === 'assets' && liabilities?.kind === 'liabilities') {
        metrics['leverageBps'] = ratioBps(
            liabilities.totals.totalOutstandingPaise,
            assets.totals.totalValuePaise,
        );
        findings.push(
            metrics['leverageBps'] === null
                ? 'Assets total zero, so a leverage ratio is undefined and is not asserted.'
                : `Liabilities are ${String(metrics['leverageBps'])} bps of assets.`,
        );
    }
    if (allocation?.kind === 'allocation') {
        const weights = allocation.items
            .map((item) => item.weightBps)
            .filter((weight): weight is number => weight !== undefined);
        metrics['largestWeightBps'] = weights.length > 0 ? Math.max(...weights) : null;
        if (weights.length === 0 && allocation.items.length > 0) {
            missing.push('allocation-weights');
        } else if (weights.length > 0) {
            findings.push(
                `Largest single allocation weight is ${String(metrics['largestWeightBps'])} bps.`,
            );
        }
    }
    if (context !== null && context !== undefined && context.staleSections.length > 0) {
        findings.push(`Risk inputs include stale sections: ${context.staleSections.join(', ')}.`);
    }
    if (findings.length === 0) {
        findings.push('No asset, liability or allocation data was supplied.');
    }
    return result(
        'risk',
        assets === undefined && liabilities === undefined,
        missing,
        findings,
        metrics,
        evidenceFor(context, ['assets', 'liabilities', 'allocation']),
    );
};

const plannerHandler: SpecialistHandler = (context) => {
    const goals = sectionOf(context, 'goals');
    const cashflows = sectionOf(context, 'cashflows');
    const missing = missingSections(context, ['goals', 'cashflows']);
    const findings: string[] = [];
    const metrics: Record<string, number | null> = {
        goalTargetPaise: null,
        goalSavedPaise: null,
        goalRemainingPaise: null,
        goalFundedBps: null,
        cashflowNetPaise: null,
    };
    if (goals?.kind === 'goals') {
        metrics['goalTargetPaise'] = goals.totals.totalTargetPaise;
        metrics['goalSavedPaise'] = goals.totals.totalSavedPaise;
        metrics['goalRemainingPaise'] = goals.totals.remainingPaise;
        metrics['goalFundedBps'] = ratioBps(
            goals.totals.totalSavedPaise,
            goals.totals.totalTargetPaise,
        );
        findings.push(
            `${String(goals.items.length)} goals: ${String(goals.totals.totalSavedPaise)} of ${String(goals.totals.totalTargetPaise)} paise saved, ${String(goals.totals.remainingPaise)} paise remaining. Projections require caller-supplied return assumptions and are not made here.`,
        );
    }
    if (cashflows?.kind === 'cashflows') {
        metrics['cashflowNetPaise'] = cashflows.totals.netPaise;
        findings.push(
            `Recorded cashflow net is ${String(cashflows.totals.netPaise)} paise over the supplied periods.`,
        );
    }
    if (findings.length === 0) {
        findings.push('No goal or cashflow data was supplied.');
    }
    return result(
        'planner',
        goals === undefined,
        missing,
        findings,
        metrics,
        evidenceFor(context, ['goals', 'cashflows']),
    );
};

/**
 * Equity and mutual-fund handlers share an honest limitation: the
 * financial context records investments by instrument label but does
 * not classify them by type, so neither handler claims a subset it
 * cannot identify. The classification gap is reported as missing data.
 */
function investmentsHandler(specialist: 'equity' | 'mutual-fund'): SpecialistHandler {
    return (context) => {
        const investments = sectionOf(context, 'investments');
        const missing = missingSections(context, ['investments']);
        const metrics: Record<string, number | null> = {
            holdingCount: null,
            investedPaise: null,
            currentValuePaise: null,
            currentValueKnownCount: null,
        };
        const findings: string[] = [];
        if (investments?.kind === 'investments') {
            metrics['holdingCount'] = investments.totals.itemCount;
            metrics['investedPaise'] = investments.totals.totalInvestedPaise;
            metrics['currentValuePaise'] = investments.totals.totalCurrentValuePaise;
            metrics['currentValueKnownCount'] = investments.totals.currentValueKnownCount;
            if (investments.items.length > 0) {
                missing.push('instrument-type-classification');
                findings.push(
                    `Holdings supplied: ${investments.items.map((item) => item.instrument).join(', ')}. The context does not classify instruments as equity or mutual fund, so no ${specialist === 'equity' ? 'equity-only' : 'fund-only'} subset, price or valuation is asserted.`,
                );
            } else {
                findings.push('The caller asserted no investments.');
            }
            if (
                investments.totals.totalCurrentValuePaise === null &&
                investments.items.length > 0
            ) {
                missing.push('investment-current-values');
            }
        } else {
            findings.push('No investment data was supplied.');
        }
        return result(
            specialist,
            investments === undefined,
            missing,
            findings,
            metrics,
            evidenceFor(context, ['investments']),
        );
    };
}

const quantHandler: SpecialistHandler = (context) => {
    const transactions = sectionOf(context, 'transactions');
    const cashflows = sectionOf(context, 'cashflows');
    const missing = missingSections(context, ['transactions', 'cashflows']);
    const findings: string[] = [];
    const metrics: Record<string, number | null> = {
        transactionCount: null,
        transactionNetPaise: null,
        cashflowNetPaise: null,
        cashflowInflowPaise: null,
        cashflowOutflowPaise: null,
    };
    if (transactions?.kind === 'transactions') {
        metrics['transactionCount'] = transactions.items.length;
        metrics['transactionNetPaise'] = transactions.totals.netPaise;
        findings.push(
            `${String(transactions.items.length)} transactions netting ${String(transactions.totals.netPaise)} paise. No return, volatility or backtest figure is computed without a licensed price series, which the context does not carry.`,
        );
        missing.push('licensed-price-series');
    }
    if (cashflows?.kind === 'cashflows') {
        metrics['cashflowNetPaise'] = cashflows.totals.netPaise;
        metrics['cashflowInflowPaise'] = cashflows.totals.inflowPaise;
        metrics['cashflowOutflowPaise'] = cashflows.totals.outflowPaise;
    }
    if (findings.length === 0) {
        findings.push('No transaction or cashflow data was supplied.');
    }
    return result(
        'quant',
        transactions === undefined && cashflows === undefined,
        missing,
        findings,
        metrics,
        evidenceFor(context, ['transactions', 'cashflows']),
    );
};

const reconciliationHandler: SpecialistHandler = (context) => {
    const transactions = sectionOf(context, 'transactions');
    const cashflows = sectionOf(context, 'cashflows');
    const missing = missingSections(context, ['transactions', 'cashflows']);
    const findings: string[] = [];
    const metrics: Record<string, number | null> = {
        transactionNetPaise: null,
        cashflowNetPaise: null,
        netDifferencePaise: null,
    };
    if (transactions?.kind === 'transactions') {
        metrics['transactionNetPaise'] = transactions.totals.netPaise;
    }
    if (cashflows?.kind === 'cashflows') {
        metrics['cashflowNetPaise'] = cashflows.totals.netPaise;
    }
    if (transactions?.kind === 'transactions' && cashflows?.kind === 'cashflows') {
        const difference = transactions.totals.netPaise - cashflows.totals.netPaise;
        metrics['netDifferencePaise'] = difference;
        findings.push(
            difference === 0
                ? 'Transaction net and cashflow net agree exactly.'
                : `Transaction net differs from cashflow net by ${String(difference)} paise; the discrepancy is surfaced for owner decision, not adjusted.`,
        );
    } else {
        findings.push(
            'Both transactions and cashflows are required to reconcile; the absent side is not assumed to be zero.',
        );
    }
    return result(
        'reconciliation',
        transactions === undefined || cashflows === undefined,
        missing,
        findings,
        metrics,
        evidenceFor(context, ['transactions', 'cashflows']),
    );
};

const chiefHandler: SpecialistHandler = (context) => {
    const required: FinancialContextSectionKind[] = [
        'assets',
        'liabilities',
        'investments',
        'transactions',
        'cashflows',
        'goals',
        'allocation',
    ];
    const missing = missingSections(context, required);
    if (context === null || context === undefined) {
        return result(
            'chief-analyst',
            true,
            missing,
            ['No financial context was supplied; no synthesis is possible.'],
            { confidenceBps: null, presentSections: 0 },
            [],
        );
    }
    const findings = [
        `Synthesis over ${String(context.sections.length)} present sections at ${String(context.confidence.scoreBps)} bps confidence; ${String(context.facts.length)} facts, ${String(context.assumptions.length)} assumptions and ${String(context.estimates.length)} estimates kept separate.`,
    ];
    if (missing.length > 0) {
        findings.push(`Missing sections limit this synthesis: ${missing.join(', ')}.`);
    }
    if (context.staleSections.length > 0) {
        findings.push(
            `Stale sections should be refreshed before decisions: ${context.staleSections.join(', ')}.`,
        );
    }
    return result(
        'chief-analyst',
        context.sections.length === 0,
        missing,
        findings,
        {
            confidenceBps: context.confidence.scoreBps,
            presentSections: context.sections.length,
            factCount: context.facts.length,
            assumptionCount: context.assumptions.length,
            estimateCount: context.estimates.length,
        },
        evidenceFor(context, required),
    );
};

/** Pure specialist handlers, keyed by specialist id. */
export const SPECIALIST_HANDLERS: Readonly<Record<SpecialistId, SpecialistHandler>> = {
    'data-quality': dataQualityHandler,
    portfolio: portfolioHandler,
    risk: riskHandler,
    planner: plannerHandler,
    equity: investmentsHandler('equity'),
    'mutual-fund': investmentsHandler('mutual-fund'),
    quant: quantHandler,
    reconciliation: reconciliationHandler,
    'chief-analyst': chiefHandler,
};

/* ------------------------------------------------------------------ */
/* Runtime                                                             */
/* ------------------------------------------------------------------ */

export interface SubmitTaskInput {
    /** Optional; derived deterministically from the idempotency key. */
    readonly id?: string;
    readonly idempotencyKey: string;
    readonly specialist: SpecialistId;
    readonly title: string;
    /** Defaults to 'read', the only class that needs no approval. */
    readonly actionClass?: WorkforceActionClass;
    /** Required and explicit: retries permitted after the first attempt. */
    readonly maxRetries: number;
    /** Per-attempt timeout; defaults to the runtime default. */
    readonly timeoutMs?: number;
    readonly at?: string;
    readonly actor?: string;
}

export interface RecordRuntimeApprovalInput {
    readonly id: string;
    readonly taskId: string;
    readonly actionClass: WorkforceActionClass;
    readonly approvedBy: string;
    readonly note?: string;
    readonly at?: string;
}

export interface WorkforceRuntimeOptions {
    readonly store: WorkforceRuntimeStore;
    /** Injectable clock returning an ISO timestamp; defaults to wall clock. */
    readonly now?: () => string;
    readonly defaultActor?: string;
    /** Lease duration granted on claim/heartbeat. Default 30s. */
    readonly defaultLeaseMs?: number;
    /** Per-attempt timeout when a task does not set one. Default 5min. */
    readonly defaultTimeoutMs?: number;
    /** Base retry backoff; attempt n waits backoff * n. Default 1s. */
    readonly retryBackoffMs?: number;
}

export interface WorkforceRuntime {
    submit(input: SubmitTaskInput): RuntimeTask;
    getTask(taskId: string): RuntimeTask | undefined;
    listTasks(state?: RuntimeTaskState): readonly RuntimeTask[];
    listDeadLetter(): readonly RuntimeTask[];
    recordApproval(input: RecordRuntimeApprovalInput): RuntimeApproval;
    listApprovals(taskId?: string): readonly RuntimeApproval[];
    /**
     * Claim the oldest claimable queued task (optionally for one
     * specialist). Approval-gated tasks without an approval, and tasks
     * in retry backoff, are skipped. Returns null when none is claimable.
     */
    claimNext(
        workerId: string,
        options?: { specialist?: SpecialistId; leaseMs?: number; at?: string },
    ): RuntimeTask | null;
    /** Claim one named task; approval gate violations throw. */
    claimTask(
        taskId: string,
        workerId: string,
        options?: { leaseMs?: number; at?: string },
    ): RuntimeTask;
    heartbeat(
        taskId: string,
        workerId: string,
        options?: { leaseMs?: number; at?: string },
    ): RuntimeTask;
    complete(
        taskId: string,
        workerId: string,
        result: SpecialistResult,
        options?: { at?: string },
    ): RuntimeTask;
    fail(
        taskId: string,
        workerId: string,
        reason: string,
        options?: { retryable?: boolean; at?: string },
    ): RuntimeTask;
    cancel(taskId: string, reason: string, options?: { at?: string; actor?: string }): RuntimeTask;
    /**
     * Sweep expired leases and timed-out attempts: requeue while the
     * retry budget lasts, otherwise dead-letter. Runs automatically on
     * construction (crash recovery) and before every claim. Returns
     * the ids of tasks whose state changed.
     */
    recover(options?: { at?: string; actor?: string }): readonly string[];
    /**
     * Claim the next task and run its pure specialist handler over the
     * supplied context, completing (or failing, retry-bounded) it.
     * Returns the finished task, or null when nothing is claimable.
     */
    runNext(
        workerId: string,
        context: Context,
        options?: { specialist?: SpecialistId; leaseMs?: number; at?: string },
    ): RuntimeTask | null;
    /** Append-only audit log, oldest first. No update/delete exists. */
    auditLog(): readonly RuntimeAuditEntry[];
}

interface MutableTask {
    id: string;
    idempotencyKey: string;
    specialist: SpecialistId;
    title: string;
    actionClass: WorkforceActionClass;
    state: RuntimeTaskState;
    maxRetries: number;
    attempts: number;
    timeoutMs: number;
    createdAt: string;
    updatedAt: string;
    availableAt: string;
    lease: TaskLease | undefined;
    result: SpecialistResult | undefined;
    failureReason: string | undefined;
    cancelReason: string | undefined;
}

interface MutableState {
    version: 1;
    tasks: MutableTask[];
    approvals: RuntimeApproval[];
    audit: RuntimeAuditEntry[];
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

function toMutable(state: WorkforceRuntimeState): MutableState {
    return {
        version: 1,
        tasks: state.tasks.map((task) => ({
            ...structuredClone(task),
            lease: task.lease === undefined ? undefined : { ...task.lease },
            result: task.result === undefined ? undefined : structuredClone(task.result),
            failureReason: task.failureReason,
            cancelReason: task.cancelReason,
        })),
        approvals: state.approvals.map((approval) => ({ ...approval })),
        audit: state.audit.map((entry) => ({ ...entry })),
    };
}

function toPersisted(state: MutableState): WorkforceRuntimeState {
    return {
        version: 1,
        tasks: state.tasks.map((task) => ({
            id: task.id,
            idempotencyKey: task.idempotencyKey,
            specialist: task.specialist,
            title: task.title,
            actionClass: task.actionClass,
            state: task.state,
            maxRetries: task.maxRetries,
            attempts: task.attempts,
            timeoutMs: task.timeoutMs,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
            availableAt: task.availableAt,
            ...(task.lease !== undefined ? { lease: task.lease } : {}),
            ...(task.result !== undefined ? { result: task.result } : {}),
            ...(task.failureReason !== undefined ? { failureReason: task.failureReason } : {}),
            ...(task.cancelReason !== undefined ? { cancelReason: task.cancelReason } : {}),
        })),
        approvals: state.approvals,
        audit: state.audit,
    };
}

export function createWorkforceRuntime(options: WorkforceRuntimeOptions): WorkforceRuntime {
    const now = options.now ?? ((): string => new Date().toISOString());
    const defaultActor = options.defaultActor ?? 'operator';
    const defaultLeaseMs = options.defaultLeaseMs ?? 30_000;
    const defaultTimeoutMs = options.defaultTimeoutMs ?? 300_000;
    const retryBackoffMs = options.retryBackoffMs ?? 1_000;
    for (const [name, value] of [
        ['defaultLeaseMs', defaultLeaseMs],
        ['defaultTimeoutMs', defaultTimeoutMs],
    ] as const) {
        if (!Number.isSafeInteger(value) || value < 1) {
            fail('invalid-config', `${name} must be a positive integer of milliseconds.`);
        }
    }
    if (!Number.isSafeInteger(retryBackoffMs) || retryBackoffMs < 0) {
        fail('invalid-config', 'retryBackoffMs must be a non-negative integer of milliseconds.');
    }

    const loaded = options.store.load();
    let state: MutableState =
        loaded === null
            ? { version: 1, tasks: [], approvals: [], audit: [] }
            : toMutable(validateWorkforceRuntimeState(loaded));

    function timestamp(at: string | undefined): { iso: string; ms: number } {
        const iso = at ?? now();
        const ms = Date.parse(iso);
        if (Number.isNaN(ms)) {
            fail('invalid-config', `Timestamp must be an ISO timestamp, got: ${iso}`);
        }
        return { iso, ms };
    }

    function requireNonEmpty(value: unknown, field: string): string {
        if (typeof value !== 'string' || value.trim().length === 0) {
            fail('invalid-config', `${field} must be a non-empty string.`);
        }
        return value;
    }

    function appendAudit(entry: Omit<RuntimeAuditEntry, 'seq'>): void {
        state.audit.push({ ...entry, seq: state.audit.length + 1 });
    }

    /**
     * Run a mutation and persist it; on any failure (including the
     * store write) roll the in-memory state back so memory and disk
     * never diverge silently.
     */
    function transact<T>(mutate: () => T): T {
        const snapshot = structuredClone(state);
        try {
            const outcome = mutate();
            options.store.save(toPersisted(state));
            return outcome;
        } catch (error) {
            state = snapshot;
            throw error;
        }
    }

    function taskSnapshot(task: MutableTask): RuntimeTask {
        const persisted = toPersisted({ version: 1, tasks: [task], approvals: [], audit: [] });
        return frozenCopy(persisted.tasks[0] as RuntimeTask);
    }

    function requireTask(taskId: string): MutableTask {
        const task = state.tasks.find((candidate) => candidate.id === taskId);
        if (task === undefined) {
            fail('unknown-task', `Unknown task: ${taskId}`);
        }
        return task;
    }

    function hasApproval(task: MutableTask): boolean {
        if (!APPROVAL_REQUIRED_ACTION_CLASSES.includes(task.actionClass)) {
            return true;
        }
        return state.approvals.some(
            (approval) => approval.taskId === task.id && approval.actionClass === task.actionClass,
        );
    }

    /** Requeue or dead-letter a task whose attempt has ended badly. */
    function endAttemptBadly(
        task: MutableTask,
        reason: string,
        retryable: boolean,
        atIso: string,
        atMs: number,
        actor: string,
        auditType: RuntimeAuditEventType,
    ): void {
        task.lease = undefined;
        task.updatedAt = atIso;
        if (retryable && task.attempts <= task.maxRetries) {
            task.state = 'queued';
            task.availableAt = new Date(atMs + retryBackoffMs * task.attempts).toISOString();
            appendAudit({
                at: atIso,
                type: auditType,
                actor,
                taskId: task.id,
                detail: `Task ${task.id} attempt ${String(task.attempts)} ended (${reason}); re-queued for retry ${String(task.attempts)} of ${String(task.maxRetries)}, claimable at ${task.availableAt}.`,
            });
        } else {
            task.state = 'dead-letter';
            task.failureReason = reason;
            appendAudit({
                at: atIso,
                type: 'task-dead-lettered',
                actor,
                taskId: task.id,
                detail: `Task ${task.id} dead-lettered after ${String(task.attempts)} attempt(s): ${reason}`,
            });
        }
    }

    function sweep(atIso: string, atMs: number, actor: string): string[] {
        const changed: string[] = [];
        for (const task of state.tasks) {
            if (task.state !== 'running' || task.lease === undefined) {
                continue;
            }
            const timeoutAt = Date.parse(task.lease.claimedAt) + task.timeoutMs;
            if (atMs >= timeoutAt) {
                endAttemptBadly(
                    task,
                    `attempt timed out after ${String(task.timeoutMs)}ms`,
                    true,
                    atIso,
                    atMs,
                    actor,
                    'task-timed-out',
                );
                changed.push(task.id);
            } else if (atMs >= Date.parse(task.lease.expiresAt)) {
                endAttemptBadly(
                    task,
                    `lease of worker ${task.lease.workerId} expired (crash recovery)`,
                    true,
                    atIso,
                    atMs,
                    actor,
                    'task-recovered',
                );
                changed.push(task.id);
            }
        }
        return changed;
    }

    function claim(
        task: MutableTask,
        workerId: string,
        leaseMs: number,
        atIso: string,
        atMs: number,
    ): RuntimeTask {
        task.attempts += 1;
        task.state = 'running';
        task.updatedAt = atIso;
        task.lease = {
            workerId,
            claimedAt: atIso,
            heartbeatAt: atIso,
            expiresAt: new Date(atMs + leaseMs).toISOString(),
            attempt: task.attempts,
        };
        appendAudit({
            at: atIso,
            type: 'task-claimed',
            actor: workerId,
            taskId: task.id,
            detail: `Worker ${workerId} claimed task ${task.id} (attempt ${String(task.attempts)} of ${String(task.maxRetries + 1)}), lease until ${task.lease.expiresAt}.`,
        });
        return taskSnapshot(task);
    }

    function requireLease(task: MutableTask, workerId: string, atMs: number): TaskLease {
        if (task.state !== 'running' || task.lease === undefined) {
            fail('invalid-state', `Task ${task.id} in state ${task.state} holds no lease.`);
        }
        const lease = task.lease;
        if (lease.workerId !== workerId) {
            fail(
                'lease-not-held',
                `Task ${task.id} is leased to worker ${lease.workerId}, not ${workerId}.`,
            );
        }
        if (atMs >= Date.parse(lease.claimedAt) + task.timeoutMs) {
            fail(
                'lease-expired',
                `Task ${task.id} attempt has timed out; recovery will requeue or dead-letter it.`,
            );
        }
        if (atMs >= Date.parse(lease.expiresAt)) {
            fail(
                'lease-expired',
                `Lease on task ${task.id} expired at ${lease.expiresAt}; recovery will requeue or dead-letter it.`,
            );
        }
        return lease;
    }

    function validLeaseMs(leaseMs: number | undefined): number {
        const value = leaseMs ?? defaultLeaseMs;
        if (!Number.isSafeInteger(value) || value < 1) {
            fail('invalid-config', 'leaseMs must be a positive integer of milliseconds.');
        }
        return value;
    }

    // Crash recovery on construction: a previous process may have died
    // holding leases. Expired/timed-out attempts are requeued (or
    // dead-lettered) and persisted before any new work is accepted.
    {
        const { iso, ms } = timestamp(undefined);
        if (state.tasks.some((task) => task.state === 'running')) {
            transact(() => sweep(iso, ms, 'system'));
        }
    }

    const runtime: WorkforceRuntime = {
        submit(input: SubmitTaskInput): RuntimeTask {
            const idempotencyKey = requireNonEmpty(input.idempotencyKey, 'Task idempotencyKey');
            const title = requireNonEmpty(input.title, 'Task title');
            if (!SPECIALIST_IDS.includes(input.specialist)) {
                fail('invalid-config', `Unknown specialist: ${input.specialist}`);
            }
            const actionClass = input.actionClass ?? 'read';
            if (!WORKFORCE_ACTION_CLASSES.includes(actionClass)) {
                fail(
                    'invalid-config',
                    `Task actionClass must be one of: ${WORKFORCE_ACTION_CLASSES.join(', ')}.`,
                );
            }
            if (!Number.isSafeInteger(input.maxRetries) || input.maxRetries < 0) {
                fail(
                    'invalid-config',
                    'Task maxRetries is required and must be a non-negative integer (explicit retry limit).',
                );
            }
            const timeoutMs = input.timeoutMs ?? defaultTimeoutMs;
            if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
                fail(
                    'invalid-config',
                    'Task timeoutMs must be a positive integer of milliseconds.',
                );
            }
            const id =
                input.id !== undefined
                    ? requireNonEmpty(input.id, 'Task id')
                    : `task-${createHash('sha256').update(idempotencyKey, 'utf8').digest('hex').slice(0, 16)}`;

            const existing = state.tasks.find((task) => task.idempotencyKey === idempotencyKey);
            if (existing !== undefined) {
                const samePayload =
                    existing.id === id &&
                    existing.specialist === input.specialist &&
                    existing.title === title &&
                    existing.actionClass === actionClass &&
                    existing.maxRetries === input.maxRetries &&
                    existing.timeoutMs === timeoutMs;
                if (!samePayload) {
                    fail(
                        'idempotency-conflict',
                        `Idempotency key "${idempotencyKey}" was already submitted with a different payload (task ${existing.id}).`,
                    );
                }
                // Duplicate-safe replay: no new task, no audit entry.
                return taskSnapshot(existing);
            }
            if (state.tasks.some((task) => task.id === id)) {
                fail('duplicate-id', `Task id already exists: ${id}`);
            }
            const { iso } = timestamp(input.at);
            return transact(() => {
                const task: MutableTask = {
                    id,
                    idempotencyKey,
                    specialist: input.specialist,
                    title,
                    actionClass,
                    state: 'queued',
                    maxRetries: input.maxRetries,
                    attempts: 0,
                    timeoutMs,
                    createdAt: iso,
                    updatedAt: iso,
                    availableAt: iso,
                    lease: undefined,
                    result: undefined,
                    failureReason: undefined,
                    cancelReason: undefined,
                };
                state.tasks.push(task);
                appendAudit({
                    at: iso,
                    type: 'task-submitted',
                    actor: input.actor ?? defaultActor,
                    taskId: task.id,
                    detail: `Submitted ${actionClass} task ${task.id} (${title}) for specialist ${input.specialist}, maxRetries ${String(input.maxRetries)}${APPROVAL_REQUIRED_ACTION_CLASSES.includes(actionClass) ? '; approval required before claim' : ''}.`,
                });
                return taskSnapshot(task);
            });
        },

        getTask(taskId: string): RuntimeTask | undefined {
            const task = state.tasks.find((candidate) => candidate.id === taskId);
            return task === undefined ? undefined : taskSnapshot(task);
        },

        listTasks(taskState?: RuntimeTaskState): readonly RuntimeTask[] {
            return state.tasks
                .filter((task) => taskState === undefined || task.state === taskState)
                .map(taskSnapshot);
        },

        listDeadLetter(): readonly RuntimeTask[] {
            return runtime.listTasks('dead-letter');
        },

        recordApproval(input: RecordRuntimeApprovalInput): RuntimeApproval {
            const id = requireNonEmpty(input.id, 'Approval id');
            const approvedBy = requireNonEmpty(input.approvedBy, 'Approval approvedBy');
            if (!WORKFORCE_ACTION_CLASSES.includes(input.actionClass)) {
                fail(
                    'invalid-config',
                    `Approval actionClass must be one of: ${WORKFORCE_ACTION_CLASSES.join(', ')}.`,
                );
            }
            const existing = state.approvals.find((approval) => approval.id === id);
            if (existing !== undefined) {
                if (
                    existing.taskId === input.taskId &&
                    existing.actionClass === input.actionClass &&
                    existing.approvedBy === approvedBy
                ) {
                    return frozenCopy(existing);
                }
                fail('duplicate-id', `Approval id already recorded with different details: ${id}`);
            }
            const task = requireTask(input.taskId);
            if (task.actionClass !== input.actionClass) {
                fail(
                    'invalid-config',
                    `Approval actionClass ${input.actionClass} does not match task ${task.id} actionClass ${task.actionClass}; approvals are exact.`,
                );
            }
            const { iso } = timestamp(input.at);
            return transact(() => {
                const approval: RuntimeApproval = {
                    id,
                    taskId: task.id,
                    actionClass: input.actionClass,
                    approvedBy,
                    approvedAt: iso,
                    ...(input.note !== undefined
                        ? { note: requireNonEmpty(input.note, 'Approval note') }
                        : {}),
                };
                state.approvals.push(approval);
                appendAudit({
                    at: iso,
                    type: 'approval-recorded',
                    actor: approvedBy,
                    taskId: task.id,
                    detail: `Approval ${id} recorded by ${approvedBy} for ${input.actionClass} action on task ${task.id}.`,
                });
                return frozenCopy(approval);
            });
        },

        listApprovals(taskId?: string): readonly RuntimeApproval[] {
            return state.approvals
                .filter((approval) => taskId === undefined || approval.taskId === taskId)
                .map((approval) => frozenCopy(approval));
        },

        claimNext(workerId, claimOptions = {}): RuntimeTask | null {
            requireNonEmpty(workerId, 'Worker id');
            if (
                claimOptions.specialist !== undefined &&
                !SPECIALIST_IDS.includes(claimOptions.specialist)
            ) {
                fail('invalid-config', `Unknown specialist: ${claimOptions.specialist}`);
            }
            const leaseMs = validLeaseMs(claimOptions.leaseMs);
            const { iso, ms } = timestamp(claimOptions.at);
            return transact(() => {
                sweep(iso, ms, 'system');
                const candidate = state.tasks.find(
                    (task) =>
                        task.state === 'queued' &&
                        (claimOptions.specialist === undefined ||
                            task.specialist === claimOptions.specialist) &&
                        Date.parse(task.availableAt) <= ms &&
                        hasApproval(task),
                );
                return candidate === undefined
                    ? null
                    : claim(candidate, workerId, leaseMs, iso, ms);
            });
        },

        claimTask(taskId, workerId, claimOptions = {}): RuntimeTask {
            requireNonEmpty(workerId, 'Worker id');
            const leaseMs = validLeaseMs(claimOptions.leaseMs);
            const { iso, ms } = timestamp(claimOptions.at);
            return transact(() => {
                sweep(iso, ms, 'system');
                const task = requireTask(taskId);
                if (task.state !== 'queued') {
                    fail(
                        'invalid-state',
                        `Task ${taskId} in state ${task.state} cannot be claimed.`,
                    );
                }
                if (Date.parse(task.availableAt) > ms) {
                    fail(
                        'invalid-state',
                        `Task ${taskId} is in retry backoff until ${task.availableAt}.`,
                    );
                }
                if (!hasApproval(task)) {
                    fail(
                        'approval-required',
                        `Task ${task.id} is a ${task.actionClass} action and is refused without a recorded approval for that task and action class.`,
                    );
                }
                return claim(task, workerId, leaseMs, iso, ms);
            });
        },

        heartbeat(taskId, workerId, heartbeatOptions = {}): RuntimeTask {
            requireNonEmpty(workerId, 'Worker id');
            const leaseMs = validLeaseMs(heartbeatOptions.leaseMs);
            const { iso, ms } = timestamp(heartbeatOptions.at);
            return transact(() => {
                const task = requireTask(taskId);
                const lease = requireLease(task, workerId, ms);
                task.lease = {
                    ...lease,
                    heartbeatAt: iso,
                    expiresAt: new Date(ms + leaseMs).toISOString(),
                };
                task.updatedAt = iso;
                appendAudit({
                    at: iso,
                    type: 'task-heartbeat',
                    actor: workerId,
                    taskId: task.id,
                    detail: `Worker ${workerId} heartbeat on task ${task.id}; lease extended to ${task.lease.expiresAt} (timeout deadline unchanged).`,
                });
                return taskSnapshot(task);
            });
        },

        complete(taskId, workerId, taskResult, completeOptions = {}): RuntimeTask {
            requireNonEmpty(workerId, 'Worker id');
            const validated = validateResult(taskResult, 'result');
            const { iso, ms } = timestamp(completeOptions.at);
            return transact(() => {
                const task = requireTask(taskId);
                requireLease(task, workerId, ms);
                if (validated.specialist !== task.specialist) {
                    fail(
                        'invalid-config',
                        `Result specialist ${validated.specialist} does not match task specialist ${task.specialist}.`,
                    );
                }
                task.state = 'completed';
                task.result = validated;
                task.lease = undefined;
                task.updatedAt = iso;
                appendAudit({
                    at: iso,
                    type: 'task-completed',
                    actor: workerId,
                    taskId: task.id,
                    detail: `Task ${task.id} completed by worker ${workerId} with status ${validated.status}${validated.missingData.length > 0 ? `; missing data: ${validated.missingData.join(', ')}` : ''}.`,
                });
                return taskSnapshot(task);
            });
        },

        fail(taskId, workerId, reason, failOptions = {}): RuntimeTask {
            requireNonEmpty(workerId, 'Worker id');
            requireNonEmpty(reason, 'Failure reason');
            const { iso, ms } = timestamp(failOptions.at);
            return transact(() => {
                const task = requireTask(taskId);
                requireLease(task, workerId, ms);
                endAttemptBadly(
                    task,
                    reason,
                    failOptions.retryable !== false,
                    iso,
                    ms,
                    workerId,
                    'task-retry-queued',
                );
                return taskSnapshot(task);
            });
        },

        cancel(taskId, reason, cancelOptions = {}): RuntimeTask {
            requireNonEmpty(reason, 'Cancel reason');
            const { iso } = timestamp(cancelOptions.at);
            return transact(() => {
                const task = requireTask(taskId);
                if (
                    task.state === 'completed' ||
                    task.state === 'cancelled' ||
                    task.state === 'dead-letter'
                ) {
                    fail(
                        'invalid-state',
                        `Task ${taskId} in terminal state ${task.state} cannot be cancelled.`,
                    );
                }
                const wasRunning = task.state === 'running';
                task.state = 'cancelled';
                task.cancelReason = reason;
                task.lease = undefined;
                task.updatedAt = iso;
                appendAudit({
                    at: iso,
                    type: 'task-cancelled',
                    actor: cancelOptions.actor ?? defaultActor,
                    taskId: task.id,
                    detail: `Task ${task.id} cancelled${wasRunning ? ' while running; its lease is void' : ''}: ${reason}`,
                });
                return taskSnapshot(task);
            });
        },

        recover(recoverOptions = {}): readonly string[] {
            const { iso, ms } = timestamp(recoverOptions.at);
            return transact(() => sweep(iso, ms, recoverOptions.actor ?? 'system'));
        },

        runNext(workerId, context, runOptions = {}): RuntimeTask | null {
            const claimed = runtime.claimNext(workerId, runOptions);
            if (claimed === null) {
                return null;
            }
            try {
                const handlerResult = SPECIALIST_HANDLERS[claimed.specialist](context);
                return runtime.complete(
                    claimed.id,
                    workerId,
                    handlerResult,
                    runOptions.at !== undefined ? { at: runOptions.at } : {},
                );
            } catch (error) {
                return runtime.fail(
                    claimed.id,
                    workerId,
                    `specialist handler failed: ${error instanceof Error ? error.message : String(error)}`,
                    runOptions.at !== undefined ? { at: runOptions.at } : {},
                );
            }
        },

        auditLog(): readonly RuntimeAuditEntry[] {
            return state.audit.map((entry) => frozenCopy(entry));
        },
    };

    return runtime;
}
