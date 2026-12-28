import type { AuditLog } from './audit-history.js';
import {
    AutomationError,
    requireCanonicalTimestamp,
    requireId,
    requireNonEmptyString,
    requirePayload,
    requirePositiveInteger,
    type AlertRecord,
    type Payload,
} from './contracts.js';

/**
 * Workflow definitions and a deterministic sequential executor.
 *
 * A workflow is an ordered list of steps, each naming a handler key
 * and a bounded retry policy. Execution is fail-closed: an unknown
 * handler, duplicate step id or out-of-bounds retry policy refuses
 * the run before any step executes. Retries use exponential backoff
 * through an injectable sleep/clock (tests never wait). A step that
 * exhausts its attempts fails the run, skips remaining steps, and
 * raises a local failure alert record — nothing is sent externally.
 * Every transition is written to the audit log when one is supplied.
 */

export interface RetryPolicy {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
}

export interface WorkflowStep {
    readonly stepId: string;
    readonly handler: string;
    readonly retry: RetryPolicy;
}

export interface WorkflowDefinition {
    readonly workflowId: string;
    readonly version: number;
    readonly description: string;
    readonly steps: readonly WorkflowStep[];
}

export interface StepAttempt {
    readonly attempt: number;
    readonly startedAt: string;
    readonly status: 'succeeded' | 'failed';
    readonly error?: string;
    readonly delayBeforeNextMs?: number;
}

export interface StepRun {
    readonly stepId: string;
    readonly handler: string;
    readonly status: 'succeeded' | 'failed' | 'skipped';
    readonly attempts: readonly StepAttempt[];
    readonly output?: Payload;
}

export interface WorkflowRun {
    readonly runId: string;
    readonly workflowId: string;
    readonly workflowVersion: number;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly status: 'succeeded' | 'failed';
    readonly steps: readonly StepRun[];
    /** Local record only; present iff the run failed. */
    readonly failureAlert: AlertRecord | null;
}

export interface StepContext {
    readonly workflowId: string;
    readonly runId: string;
    readonly stepId: string;
    readonly attempt: number;
    readonly input: Payload;
    readonly previousOutputs: Readonly<Record<string, Payload>>;
}

export type StepHandler = (context: StepContext) => Promise<Payload> | Payload;

/** Throw from a handler to stop retrying immediately. */
export class NonRetryableStepError extends Error {
    public constructor(message: string) {
        super(message);
        this.name = 'NonRetryableStepError';
    }
}

const MAX_STEPS = 64;
const MAX_ATTEMPTS = 5;
const MAX_DELAY_MS = 300_000;

export function defineWorkflow(input: WorkflowDefinition): WorkflowDefinition {
    const workflowId = requireId(input.workflowId, 'workflowId');
    if (input.steps.length === 0 || input.steps.length > MAX_STEPS) {
        throw new AutomationError(
            'invalid-definition',
            `Workflow ${workflowId} must have 1..${String(MAX_STEPS)} steps.`,
        );
    }
    const seen = new Set<string>();
    const steps = input.steps.map((step) => {
        const stepId = requireId(step.stepId, 'stepId');
        if (seen.has(stepId)) {
            throw new AutomationError(
                'invalid-definition',
                `Workflow ${workflowId} has duplicate stepId "${stepId}".`,
            );
        }
        seen.add(stepId);
        const retry: RetryPolicy = {
            maxAttempts: requirePositiveInteger(
                step.retry.maxAttempts,
                'maxAttempts',
                MAX_ATTEMPTS,
            ),
            baseDelayMs: requirePositiveInteger(
                step.retry.baseDelayMs,
                'baseDelayMs',
                MAX_DELAY_MS,
            ),
            maxDelayMs: requirePositiveInteger(step.retry.maxDelayMs, 'maxDelayMs', MAX_DELAY_MS),
        };
        if (retry.maxDelayMs < retry.baseDelayMs) {
            throw new AutomationError(
                'invalid-definition',
                `Step ${stepId}: maxDelayMs must be >= baseDelayMs.`,
            );
        }
        return Object.freeze({ stepId, handler: requireId(step.handler, 'handler'), retry });
    });
    return Object.freeze({
        workflowId,
        version: requirePositiveInteger(input.version, 'version', 1000),
        description: requireNonEmptyString(input.description, 'description'),
        steps: Object.freeze(steps),
    });
}

/** Deterministic exponential backoff (no jitter: reproducibility first). */
export function computeBackoffMs(policy: RetryPolicy, failedAttempt: number): number {
    return Math.min(policy.baseDelayMs * 2 ** (failedAttempt - 1), policy.maxDelayMs);
}

export interface RunWorkflowOptions {
    readonly definition: WorkflowDefinition;
    readonly handlers: Readonly<Record<string, StepHandler>>;
    readonly runId: string;
    readonly input?: Payload;
    readonly now?: () => string;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly audit?: AuditLog;
}

export async function runWorkflow(options: RunWorkflowOptions): Promise<WorkflowRun> {
    const definition = defineWorkflow(options.definition);
    const runId = requireNonEmptyString(options.runId, 'runId');
    const input = requirePayload(options.input ?? {}, 'input');
    const now = options.now ?? ((): string => new Date().toISOString());
    const sleep =
        options.sleep ??
        ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));

    // Fail closed before any step runs if a handler is missing. The
    // check must be own-property + function: a handler named e.g.
    // "constructor" would otherwise resolve through Object.prototype
    // on an empty registry and be mistaken for a registered handler.
    for (const step of definition.steps) {
        if (
            !Object.hasOwn(options.handlers, step.handler) ||
            typeof options.handlers[step.handler] !== 'function'
        ) {
            throw new AutomationError(
                'unknown-handler',
                `Workflow ${definition.workflowId} step ${step.stepId} handler ` +
                    `"${step.handler}" is not registered; refusing to start.`,
            );
        }
    }

    const startedAt = requireCanonicalTimestamp(now(), 'now()');
    options.audit?.append({
        recordedAt: startedAt,
        actor: 'automation.workflow',
        action: 'workflow.run.started',
        subject: definition.workflowId,
        detail: { runId, version: definition.version },
    });

    const outputs: Record<string, Payload> = {};
    const stepRuns: StepRun[] = [];
    let failedStep: string | null = null;
    let failureMessage = '';

    for (const step of definition.steps) {
        if (failedStep !== null) {
            stepRuns.push(
                Object.freeze({
                    stepId: step.stepId,
                    handler: step.handler,
                    status: 'skipped' as const,
                    attempts: Object.freeze([]),
                }),
            );
            continue;
        }
        const handler = options.handlers[step.handler] as StepHandler;
        const attempts: StepAttempt[] = [];
        let output: Payload | undefined;
        for (let attempt = 1; attempt <= step.retry.maxAttempts; attempt += 1) {
            const attemptStartedAt = requireCanonicalTimestamp(now(), 'now()');
            try {
                const result = await handler({
                    workflowId: definition.workflowId,
                    runId,
                    stepId: step.stepId,
                    attempt,
                    input,
                    previousOutputs: Object.freeze({ ...outputs }),
                });
                output = requirePayload(result, `step ${step.stepId} output`);
                attempts.push(
                    Object.freeze({
                        attempt,
                        startedAt: attemptStartedAt,
                        status: 'succeeded' as const,
                    }),
                );
                break;
            } catch (error) {
                // Bound recorded error text: it lands in attempt
                // records, the audit payload and the failure alert,
                // none of which may grow without limit.
                const rawMessage = error instanceof Error ? error.message : String(error);
                const message =
                    rawMessage.length > 1024
                        ? `${rawMessage.slice(0, 1024)}…[truncated]`
                        : rawMessage;
                const retryable =
                    !(error instanceof NonRetryableStepError) && attempt < step.retry.maxAttempts;
                const delay = retryable ? computeBackoffMs(step.retry, attempt) : undefined;
                attempts.push(
                    Object.freeze({
                        attempt,
                        startedAt: attemptStartedAt,
                        status: 'failed' as const,
                        error: message,
                        ...(delay === undefined ? {} : { delayBeforeNextMs: delay }),
                    }),
                );
                options.audit?.append({
                    recordedAt: attemptStartedAt,
                    actor: 'automation.workflow',
                    action: 'workflow.step.attempt-failed',
                    subject: definition.workflowId,
                    detail: { runId, stepId: step.stepId, attempt, error: message },
                });
                if (!retryable) {
                    failedStep = step.stepId;
                    failureMessage = message;
                    break;
                }
                await sleep(delay as number);
            }
        }
        if (output !== undefined) {
            outputs[step.stepId] = output;
        }
        stepRuns.push(
            Object.freeze({
                stepId: step.stepId,
                handler: step.handler,
                status: output === undefined ? ('failed' as const) : ('succeeded' as const),
                attempts: Object.freeze(attempts),
                ...(output === undefined ? {} : { output }),
            }),
        );
    }

    const finishedAt = requireCanonicalTimestamp(now(), 'now()');
    const status = failedStep === null ? ('succeeded' as const) : ('failed' as const);
    const failureAlert: AlertRecord | null =
        failedStep === null
            ? null
            : Object.freeze({
                  alertId: `workflow-failure:${definition.workflowId}:${runId}`,
                  ruleId: 'workflow.failure',
                  kind: 'workflow-failure',
                  severity: 'critical' as const,
                  channel: 'local-record' as const,
                  raisedAt: finishedAt,
                  subject: definition.workflowId,
                  message:
                      `Workflow ${definition.workflowId} run ${runId} failed at step ` +
                      `${failedStep}: ${failureMessage}`,
                  evidence: Object.freeze({ runId, stepId: failedStep, error: failureMessage }),
              });
    options.audit?.append({
        recordedAt: finishedAt,
        actor: 'automation.workflow',
        action: 'workflow.run.completed',
        subject: definition.workflowId,
        detail: { runId, status, ...(failedStep === null ? {} : { failedStep }) },
    });

    return Object.freeze({
        runId,
        workflowId: definition.workflowId,
        workflowVersion: definition.version,
        startedAt,
        finishedAt,
        status,
        steps: Object.freeze(stepRuns),
        failureAlert,
    });
}
