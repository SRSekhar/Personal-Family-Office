import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';

/**
 * Dashboard AI workforce service (Mission R closure, slice A wiring).
 *
 * Connects the persistent workforce runtime and the financial-context
 * integration in `packages/ai` (`workforce-runtime.ts`,
 * `financial-context-integration.ts`) to the loopback dashboard server.
 * The `@pfo/ai` dist is imported lazily, like the backtesting dist in
 * `serve.mjs`, so a missing build fails these routes (and an explicit
 * startup `ready()` check) instead of module loading.
 *
 * Persistence: tasks, approvals, results and the append-only audit log
 * live in the runtime's checksum-sealed JSON store file
 * (`createJsonFileWorkforceRuntimeStore`), beside the workspace
 * database by default or at `PFO_WORKFORCE_STORE_PATH`. State
 * therefore survives a server restart; a tampered or truncated store
 * throws on load and is never silently reset. The financial context
 * itself is never persisted: it is rebuilt per request from the
 * actual saved workspace payload (via the injected payload provider,
 * the SQLite workspace in `serve.mjs`) with its provenance sidecar.
 *
 * Safety posture (fail closed, no paid AI, nothing fabricated):
 * - Handlers are the deterministic local specialist functions from
 *   `packages/ai`; no provider is called, no credential is accepted,
 *   no order is placed and no money moves.
 * - `paid` and `trade` tasks can be submitted and can carry a
 *   recorded approval, but execution is refused while paid AI
 *   activation and live trading remain owner-gated off. `write`
 *   tasks execute only with a recorded approval for the exact task
 *   and action class (enforced by the runtime claim gate).
 * - Without a saved workspace payload, context building, workflows
 *   and handler execution refuse (409) rather than running over
 *   invented or empty data. Task submission and listing still work.
 * - Request bodies are strictly validated: unknown fields, unknown
 *   specialists/action classes and out-of-bound values are rejected,
 *   never ignored or coerced.
 */

export const WORKFORCE_API_PREFIX = '/api/v1/workforce/';
export const WORKFORCE_BODY_LIMIT_BYTES = 16 * 1024;
export const WORKFORCE_DEFAULT_MAX_AGE_DAYS = 7;
export const WORKFORCE_MAX_TASKS = 1000;
export const WORKFORCE_PROVENANCE_LIMIT = 200;
export const WORKFORCE_AUDIT_DEFAULT_LIMIT = 200;
export const WORKFORCE_AUDIT_MAX_LIMIT = 1000;

const WORKER_ID = 'dashboard-operator';
const ACTION_CLASSES = ['read', 'write', 'paid', 'trade'];
const TASK_STATES = ['queued', 'running', 'completed', 'cancelled', 'dead-letter'];

export class WorkforceServiceError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.name = 'WorkforceServiceError';
        this.statusCode = statusCode;
    }
}

function fail(message, statusCode = 400) {
    throw new WorkforceServiceError(message, statusCode);
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireBodyObject(body, label) {
    if (!isPlainObject(body)) fail(`${label} must be a JSON object.`);
    return body;
}

function requireAllowedKeys(body, allowedKeys, label) {
    for (const key of Object.keys(body)) {
        if (!allowedKeys.includes(key)) {
            fail(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}

function requireText(value, label, maxLength) {
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
        fail(`${label} must be a non-empty string of at most ${maxLength} characters.`);
    }
    return value.trim();
}

function optionalText(value, label, maxLength) {
    if (value === undefined) return undefined;
    return requireText(value, label, maxLength);
}

/**
 * Resolve the workforce store file. An explicit
 * `PFO_WORKFORCE_STORE_PATH` must be absolute (fail closed, mirroring
 * `PFO_BACKTEST_BACKUP_DIRECTORY`); otherwise the store sits beside
 * the workspace database so one backup of that directory covers both.
 */
export function resolveWorkforceStorePath(env = process.env, databasePath = null) {
    const configured = env['PFO_WORKFORCE_STORE_PATH'];
    if (typeof configured === 'string' && configured.trim() !== '') {
        const path = configured.trim();
        if (!isAbsolute(path)) {
            throw new Error('PFO_WORKFORCE_STORE_PATH must be an absolute path.');
        }
        return path;
    }
    if (typeof databasePath === 'string' && databasePath.trim() !== '') {
        return join(dirname(databasePath), 'workforce-runtime.json');
    }
    return null;
}

export function validateSubmitTaskBody(body) {
    requireBodyObject(body, 'Task submission');
    requireAllowedKeys(
        body,
        ['specialist', 'title', 'idempotencyKey', 'actionClass', 'maxRetries'],
        'Task submission',
    );
    const specialist = requireText(body.specialist, 'specialist', 64);
    const title = requireText(body.title, 'title', 200);
    const idempotencyKey = optionalText(body.idempotencyKey, 'idempotencyKey', 128);
    if (idempotencyKey !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(idempotencyKey)) {
        fail('idempotencyKey may contain only letters, digits and . _ : - and must start alphanumeric.');
    }
    const actionClass = body.actionClass === undefined ? 'read' : body.actionClass;
    if (!ACTION_CLASSES.includes(actionClass)) {
        fail(`actionClass must be one of: ${ACTION_CLASSES.join(', ')}.`);
    }
    // Explicit retry budget, mirroring the runtime contract: the
    // server never assumes one.
    if (!Number.isInteger(body.maxRetries) || body.maxRetries < 0 || body.maxRetries > 5) {
        fail('maxRetries is required and must be an integer between 0 and 5.');
    }
    return { specialist, title, idempotencyKey, actionClass, maxRetries: body.maxRetries };
}

export function validateApprovalBody(body) {
    requireBodyObject(body, 'Approval');
    requireAllowedKeys(body, ['actionClass', 'approvedBy', 'note'], 'Approval');
    if (!ACTION_CLASSES.includes(body.actionClass)) {
        fail(`actionClass must be one of: ${ACTION_CLASSES.join(', ')}.`);
    }
    return {
        actionClass: body.actionClass,
        approvedBy: requireText(body.approvedBy, 'approvedBy', 128),
        note: optionalText(body.note, 'note', 500),
    };
}

export function validateCancelBody(body) {
    if (body === undefined || body === null) return { reason: 'Cancelled by operator.' };
    requireBodyObject(body, 'Cancellation');
    requireAllowedKeys(body, ['reason'], 'Cancellation');
    return { reason: optionalText(body.reason, 'reason', 500) ?? 'Cancelled by operator.' };
}

export function validateRunNextBody(body) {
    if (body === undefined || body === null) return {};
    requireBodyObject(body, 'Run-next request');
    requireAllowedKeys(body, ['specialist'], 'Run-next request');
    return { specialist: optionalText(body.specialist, 'specialist', 64) };
}

/** Bounded `maxAgeDays` query value; absent means the disclosed default. */
export function parseMaxAgeDays(value) {
    if (value === null || value === undefined || value === '') {
        return WORKFORCE_DEFAULT_MAX_AGE_DAYS;
    }
    const days = Number(value);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
        fail('maxAgeDays must be an integer between 1 and 365.');
    }
    return days;
}

export function parseAuditLimit(value) {
    if (value === null || value === undefined || value === '') {
        return WORKFORCE_AUDIT_DEFAULT_LIMIT;
    }
    const limit = Number(value);
    if (!Number.isInteger(limit) || limit < 1 || limit > WORKFORCE_AUDIT_MAX_LIMIT) {
        fail(`limit must be an integer between 1 and ${WORKFORCE_AUDIT_MAX_LIMIT}.`);
    }
    return limit;
}

export function parseTaskStateFilter(value) {
    if (value === null || value === undefined || value === '') return undefined;
    if (!TASK_STATES.includes(value)) {
        fail(`state must be one of: ${TASK_STATES.join(', ')}.`);
    }
    return value;
}

/** Map runtime/integration errors to HTTP status without leaking internals. */
function mapDomainError(error) {
    if (error instanceof WorkforceServiceError) return error;
    const code = error && typeof error === 'object' ? error.code : undefined;
    const message = error instanceof Error ? error.message : 'Workforce request failed.';
    switch (code) {
        case 'unknown-task':
            return new WorkforceServiceError(message, 404);
        case 'approval-required':
            return new WorkforceServiceError(message, 403);
        case 'idempotency-conflict':
        case 'duplicate-id':
        case 'invalid-state':
        case 'lease-not-held':
        case 'lease-expired':
            return new WorkforceServiceError(message, 409);
        case 'invalid-config':
        case 'invalid-pfo-payload':
        case 'invalid-financial-context':
            return new WorkforceServiceError(message, 400);
        case 'store-corrupt':
        case 'store-write-failed':
            return new WorkforceServiceError(
                'The workforce store could not be read or written safely; no state was reset. '
                + 'Inspect the store file before retrying.',
                500,
            );
        default:
            return error instanceof Error ? error : new WorkforceServiceError(message, 500);
    }
}

/**
 * Create the workforce service. `payloadProvider` returns
 * `{ payload, updatedAt }` for the actual saved workspace (the
 * `WorkspaceDatabase.getWorkspace()` shape) or null when none is
 * saved. `loadAi` is injectable for tests; production lazily imports
 * the built `@pfo/ai` dist.
 */
export function createWorkforceService({
    storePath,
    payloadProvider = () => null,
    now = () => new Date().toISOString(),
    loadAi = () => import('../../packages/ai/dist/index.js'),
} = {}) {
    if (typeof storePath !== 'string' || !isAbsolute(storePath)) {
        throw new Error('Workforce service requires an absolute storePath.');
    }
    if (typeof payloadProvider !== 'function') {
        throw new TypeError('Workforce service requires a payloadProvider function.');
    }

    let readyPromise = null;
    let ai = null;
    let runtime = null;

    async function ready() {
        if (!readyPromise) {
            readyPromise = (async () => {
                ai = await loadAi();
                // Construction loads and validates the persisted store
                // (checksum + structure) and runs crash recovery; a
                // corrupt store throws here, fail closed.
                runtime = ai.createWorkforceRuntime({
                    store: ai.createJsonFileWorkforceRuntimeStore(storePath),
                    now,
                    defaultActor: 'operator',
                });
                return { ai, runtime };
            })();
            // A failed init (missing build, corrupt store) must keep
            // failing closed on every request, never half-initialise.
            readyPromise.catch(() => {});
        }
        try {
            return await readyPromise;
        } catch (error) {
            throw mapDomainError(error);
        }
    }

    async function call(operation) {
        const context = await ready();
        try {
            return await operation(context);
        } catch (error) {
            throw mapDomainError(error);
        }
    }

    function buildIntegrated({ ai: aiModule }, maxAgeDays) {
        const workspace = payloadProvider();
        if (!workspace || !isPlainObject(workspace.payload)) {
            fail(
                'No workspace payload has been saved to the local database yet, so no financial '
                + 'context can be built. Save the workspace first; nothing is invented here.',
                409,
            );
        }
        return {
            integrated: aiModule.buildFinancialContextFromPfoPayload(workspace.payload, {
                now: now(),
                maxAgeMs: maxAgeDays * 24 * 60 * 60 * 1000,
                // The workspace save instant is the effective date for
                // undated collections when the payload carries no
                // exportedAt: a recorded fact, not "now".
                ...(typeof workspace.updatedAt === 'string'
                    ? { payloadAsOf: workspace.updatedAt }
                    : {}),
            }),
            workspaceUpdatedAt: typeof workspace.updatedAt === 'string' ? workspace.updatedAt : null,
        };
    }

    function contextSummary({ integrated, workspaceUpdatedAt }, maxAgeDays) {
        const { context } = integrated;
        return {
            currency: integrated.currency,
            generatedAt: context.generatedAt,
            workspaceUpdatedAt,
            maxAgeDays,
            confidence: context.confidence,
            sections: context.sections.map((section) => ({
                kind: section.kind,
                itemCount: section.items.length,
                asOf: section.asOf,
                ageMs: section.ageMs,
                stale: section.stale,
                empty: context.emptySections.includes(section.kind),
                totals: section.totals,
                sources: section.sources,
            })),
            missingData: context.missingData,
            staleSections: context.staleSections,
            emptySections: context.emptySections,
            evidenceCounts: {
                facts: context.facts.length,
                assumptions: context.assumptions.length,
                estimates: context.estimates.length,
                total: context.evidence.length,
            },
            provenance: integrated.provenance.slice(0, WORKFORCE_PROVENANCE_LIMIT),
            provenanceTotal: integrated.provenance.length,
            provenanceTruncated: integrated.provenance.length > WORKFORCE_PROVENANCE_LIMIT,
            warnings: integrated.warnings,
            excludedForeignCurrency: integrated.excludedForeignCurrency,
            unconsumedCollections: integrated.unconsumedCollections,
            unrecognisedCollections: integrated.unrecognisedCollections,
            allocationPolicy: integrated.allocationPolicy,
            concentrationPolicy: integrated.concentrationPolicy,
            fireRun: integrated.fireRun === null ? null : {
                id: integrated.fireRun.id,
                recordedAt: integrated.fireRun.recordedAt,
                asOfDate: integrated.fireRun.input.asOfDate,
            },
            reconciliation: integrated.reconciliation,
            disclosure: 'Built per request from the actual saved workspace payload; '
                + 'the context is not persisted and no figure is invented. '
                + 'Missing or stale data is reported, never filled in.',
        };
    }

    function assertExecutable(task) {
        if (task.actionClass === 'paid') {
            fail(
                'Paid AI activation is owner-gated off; this task cannot execute. '
                + 'Its approval record, if any, does not activate a paid provider.',
                403,
            );
        }
        if (task.actionClass === 'trade') {
            fail(
                'Live trading is disabled; this task cannot execute. '
                + 'No order is placed from the workforce runtime.',
                403,
            );
        }
    }

    function executeClaimed({ ai: aiModule, runtime: rt }, task, integrated) {
        const handler = aiModule.SPECIALIST_HANDLERS[task.specialist];
        if (typeof handler !== 'function') {
            fail(`No deterministic handler exists for specialist '${task.specialist}'.`, 400);
        }
        let result;
        try {
            result = handler(integrated.context);
        } catch (error) {
            const reason = error instanceof Error ? error.message : 'Specialist handler failed.';
            return rt.fail(task.id, WORKER_ID, reason, { retryable: true });
        }
        return rt.complete(task.id, WORKER_ID, result);
    }

    return {
        storePath,
        ready: async () => { await ready(); },
        // Shared persistent runtime for the investment-committee
        // wiring (slice B): committee role tasks persist in this
        // same store. Internal server use only, never serialised.
        runtimeContext: () => call((context) => context),

        status: () => call(({ runtime: rt }) => {
            const tasks = rt.listTasks();
            const byState = Object.fromEntries(TASK_STATES.map((state) => [state, 0]));
            for (const task of tasks) byState[task.state] += 1;
            return {
                enabled: true,
                persisted: true,
                storeConfigured: true,
                paidAi: 'gated-off',
                liveTrading: 'disabled',
                taskCounts: byState,
                approvalCount: rt.listApprovals().length,
                auditCount: rt.auditLog().length,
                disclosure: 'Deterministic local specialist handlers only; no paid provider '
                    + 'is called, no credential is accepted, no order is placed and no money moves. '
                    + 'Tasks, results, approvals and audit persist in the server-side store file '
                    + 'and survive restart.',
            };
        }),

        agents: () => call(({ ai: aiModule, runtime: rt }) => {
            const tasks = rt.listTasks();
            return {
                agents: aiModule.WORKFORCE_ROLES.map((role) => ({
                    id: role.id,
                    displayName: role.displayName,
                    description: role.description,
                    capabilities: role.capabilities,
                    defaultToolPermissions: role.defaultToolPermissions,
                    handlerAvailable: aiModule.SPECIALIST_IDS.includes(role.id),
                    taskCounts: Object.fromEntries(TASK_STATES.map((state) => [
                        state,
                        tasks.filter((task) => task.specialist === role.id && task.state === state).length,
                    ])),
                })),
                specialists: aiModule.SPECIALIST_IDS,
                disclosure: 'Roles without a deterministic handler cannot be submitted; '
                    + 'they are listed for registry completeness, never presented as operating.',
            };
        }),

        submitTask: (body) => call(({ ai: aiModule, runtime: rt }) => {
            const input = validateSubmitTaskBody(body);
            if (!aiModule.SPECIALIST_IDS.includes(input.specialist)) {
                fail(
                    `Unknown or handler-less specialist '${input.specialist}'. `
                    + `Submittable specialists: ${aiModule.SPECIALIST_IDS.join(', ')}.`,
                );
            }
            const idempotencyKey = input.idempotencyKey ?? `dashboard-${randomUUID()}`;
            const existing = rt.listTasks().find((task) => task.idempotencyKey === idempotencyKey);
            if (!existing && rt.listTasks().length >= WORKFORCE_MAX_TASKS) {
                fail(
                    `Workforce task store is at its ${WORKFORCE_MAX_TASKS}-task bound; `
                    + 'no task was created. Nothing is pruned automatically.',
                    409,
                );
            }
            const task = rt.submit({
                idempotencyKey,
                specialist: input.specialist,
                title: input.title,
                actionClass: input.actionClass,
                maxRetries: input.maxRetries,
                actor: 'operator',
            });
            return { task, replayed: Boolean(existing) };
        }),

        listTasks: (state) => call(({ runtime: rt }) => ({ tasks: rt.listTasks(state) })),

        getTask: (taskId) => call(({ runtime: rt }) => {
            const task = rt.getTask(taskId);
            if (!task) fail(`Unknown task: ${taskId}`, 404);
            return { task, approvals: rt.listApprovals(taskId) };
        }),

        listResults: () => call(({ runtime: rt }) => ({
            results: rt.listTasks('completed')
                .filter((task) => task.result !== undefined)
                .map((task) => ({
                    taskId: task.id,
                    specialist: task.specialist,
                    title: task.title,
                    actionClass: task.actionClass,
                    completedAt: task.updatedAt,
                    attempts: task.attempts,
                    result: task.result,
                })),
        })),

        listApprovals: (taskId) => call(({ runtime: rt }) => ({
            approvals: rt.listApprovals(taskId),
        })),

        recordApproval: (taskId, body) => call(({ runtime: rt }) => {
            const input = validateApprovalBody(body);
            const task = rt.getTask(taskId);
            if (!task) fail(`Unknown task: ${taskId}`, 404);
            if (input.actionClass !== task.actionClass) {
                fail(
                    `Approval action class '${input.actionClass}' does not match the task's `
                    + `'${task.actionClass}'; approvals are recorded for the exact task and class only.`,
                );
            }
            const approval = rt.recordApproval({
                id: `approval-${randomUUID()}`,
                taskId,
                actionClass: input.actionClass,
                approvedBy: input.approvedBy,
                ...(input.note !== undefined ? { note: input.note } : {}),
            });
            return { approval };
        }),

        cancelTask: (taskId, body) => call(({ runtime: rt }) => {
            const { reason } = validateCancelBody(body);
            return { task: rt.cancel(taskId, reason, { actor: 'operator' }) };
        }),

        runTask: (taskId, maxAgeDays = WORKFORCE_DEFAULT_MAX_AGE_DAYS) => call((context) => {
            const task = context.runtime.getTask(taskId);
            if (!task) fail(`Unknown task: ${taskId}`, 404);
            assertExecutable(task);
            // Build the context before claiming so a missing/invalid
            // payload never consumes an attempt.
            const { integrated } = buildIntegrated(context, maxAgeDays);
            const claimed = context.runtime.claimTask(taskId, WORKER_ID);
            return { task: executeClaimed(context, claimed, integrated) };
        }),

        runNext: (body, maxAgeDays = WORKFORCE_DEFAULT_MAX_AGE_DAYS) => call((context) => {
            const { specialist } = validateRunNextBody(body);
            if (specialist !== undefined && !context.ai.SPECIALIST_IDS.includes(specialist)) {
                fail(`Unknown or handler-less specialist '${specialist}'.`);
            }
            const nowMs = Date.parse(now());
            const approvals = context.runtime.listApprovals();
            const claimable = context.runtime.listTasks('queued').filter((task) =>
                (specialist === undefined || task.specialist === specialist)
                && Date.parse(task.availableAt) <= nowMs
                && (task.actionClass === 'read'
                    || approvals.some((approval) =>
                        approval.taskId === task.id && approval.actionClass === task.actionClass)));
            if (claimable.length === 0) {
                return { task: null, detail: 'No claimable queued task (approval-gated tasks without a recorded approval and tasks in retry backoff are skipped).' };
            }
            // Fail closed on the oldest claimable task rather than
            // silently skipping a gated paid/trade task.
            assertExecutable(claimable[0]);
            const { integrated } = buildIntegrated(context, maxAgeDays);
            const claimed = context.runtime.claimTask(claimable[0].id, WORKER_ID);
            return { task: executeClaimed(context, claimed, integrated) };
        }),

        audit: (limit) => call(({ runtime: rt }) => {
            const entries = rt.auditLog();
            return {
                audit: entries.slice(-limit),
                total: entries.length,
                truncated: entries.length > limit,
            };
        }),

        context: (maxAgeDays = WORKFORCE_DEFAULT_MAX_AGE_DAYS) => call((context) =>
            contextSummary(buildIntegrated(context, maxAgeDays), maxAgeDays)),

        workflows: (maxAgeDays = WORKFORCE_DEFAULT_MAX_AGE_DAYS) => call((context) => {
            const built = buildIntegrated(context, maxAgeDays);
            return {
                workflows: context.ai.runDeterministicFinancialWorkflows(built.integrated),
                context: contextSummary(built, maxAgeDays),
            };
        }),

        workflow: (kind, maxAgeDays = WORKFORCE_DEFAULT_MAX_AGE_DAYS) => call((context) => {
            if (!context.ai.FINANCIAL_WORKFLOW_KINDS.includes(kind)) {
                fail(
                    `Unknown financial workflow '${kind}'. `
                    + `Known workflows: ${context.ai.FINANCIAL_WORKFLOW_KINDS.join(', ')}.`,
                    404,
                );
            }
            const built = buildIntegrated(context, maxAgeDays);
            return {
                workflow: context.ai.runFinancialWorkflow(built.integrated, kind),
                context: contextSummary(built, maxAgeDays),
            };
        }),
    };
}
