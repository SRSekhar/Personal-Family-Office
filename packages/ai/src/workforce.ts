/**
 * AI workforce orchestration foundation (Mission R, Day 6).
 *
 * A deterministic, in-memory registry and task orchestrator for the
 * specialist agents that make up the PFO OS AI workforce. This module
 * performs no external call, holds no credential, executes no trade,
 * moves no money and invents no figure: it only records who may do
 * what, which tasks exist, how they move through their lifecycle, and
 * an append-only audit trail of every transition.
 *
 * Safety posture (fail closed throughout):
 *
 * - Fifteen specialist roles are pre-registered, one agent per role,
 *   and every agent starts **disabled**. Nothing runs until an
 *   operator explicitly enables an agent.
 * - Default tool permissions are read-only. Write, paid and trade
 *   access is never granted by default; it must be granted explicitly
 *   per agent and per tool, and can be revoked.
 * - A task whose action class is `write`, `paid` or `trade` cannot
 *   start without a recorded approval for that exact task and action
 *   class. Approval is a record, never an assumption.
 * - A task cannot start until every dependency has completed.
 * - Assignment requires an enabled agent that actually holds the
 *   task's required capability.
 * - Retry limits are explicit and required at task creation; a task
 *   that exhausts them ends `failed`, never silently retried forever.
 * - Emergency suspension halts the whole workforce (or one agent):
 *   no assignment or start is accepted while suspended, and running
 *   tasks are moved to `blocked` rather than left dangling. A
 *   suspended agent cannot be enabled or disabled directly — it must
 *   be resumed to `disabled` first, so suspension is never silently
 *   bypassed — and disabling an agent likewise blocks its running
 *   tasks instead of letting them complete under a disabled agent.
 * - Tool permission matching is exact per action class: a write,
 *   paid or trade grant never satisfies a read task (or vice versa).
 * - Capabilities are a closed set: registering an agent or creating
 *   a task with an unknown capability is refused, not left as a
 *   task that can never be assigned.
 * - Cost fields are zero unless the caller supplies them. No price,
 *   token count or currency is ever estimated or invented here.
 *
 * Determinism: identifiers are caller-supplied and timestamps come
 * from an injectable clock (or an explicit `at` per call), so tests
 * and replays produce identical state. Returned snapshots are frozen
 * copies; internal state cannot be mutated from outside, and the
 * audit log exposes no update or delete operation.
 */

export type WorkforceRoleId =
    | 'chief-analyst'
    | 'portfolio'
    | 'equity'
    | 'mutual-fund'
    | 'quant'
    | 'trading-strategy'
    | 'risk'
    | 'planner'
    | 'tax-research'
    | 'reconciliation'
    | 'market-intel'
    | 'data-quality'
    | 'compliance'
    | 'reporting'
    | 'operations';

export type WorkforceCapability =
    | 'synthesis'
    | 'prioritisation'
    | 'review'
    | 'portfolio-analysis'
    | 'allocation-review'
    | 'equity-research'
    | 'valuation'
    | 'fund-research'
    | 'fund-comparison'
    | 'quantitative-analysis'
    | 'backtest-review'
    | 'strategy-research'
    | 'paper-trading-review'
    | 'risk-analysis'
    | 'stress-testing'
    | 'financial-planning'
    | 'goal-planning'
    | 'tax-analysis'
    | 'reconciliation'
    | 'discrepancy-review'
    | 'market-intelligence'
    | 'news-synthesis'
    | 'data-validation'
    | 'data-quality-review'
    | 'compliance-review'
    | 'policy-check'
    | 'report-generation'
    | 'report-review'
    | 'operations'
    | 'scheduling';

/** What a task (or a tool permission) is allowed to touch. */
export type WorkforceActionClass = 'read' | 'write' | 'paid' | 'trade';

/** Closed capability set, derived from the specialist roles below. */
export const WORKFORCE_CAPABILITIES: readonly WorkforceCapability[] = [
    'synthesis',
    'prioritisation',
    'review',
    'portfolio-analysis',
    'allocation-review',
    'equity-research',
    'valuation',
    'fund-research',
    'fund-comparison',
    'quantitative-analysis',
    'backtest-review',
    'strategy-research',
    'paper-trading-review',
    'risk-analysis',
    'stress-testing',
    'financial-planning',
    'goal-planning',
    'tax-analysis',
    'reconciliation',
    'discrepancy-review',
    'market-intelligence',
    'news-synthesis',
    'data-validation',
    'data-quality-review',
    'compliance-review',
    'policy-check',
    'report-generation',
    'report-review',
    'operations',
    'scheduling',
];

export const WORKFORCE_ACTION_CLASSES: readonly WorkforceActionClass[] = [
    'read',
    'write',
    'paid',
    'trade',
];

/** Action classes that always require a recorded approval to start. */
export const APPROVAL_REQUIRED_ACTION_CLASSES: readonly WorkforceActionClass[] = [
    'write',
    'paid',
    'trade',
];

export interface WorkforceToolPermission {
    readonly tool: string;
    readonly access: WorkforceActionClass;
}

export interface WorkforceRole {
    readonly id: WorkforceRoleId;
    readonly displayName: string;
    readonly description: string;
    readonly capabilities: readonly WorkforceCapability[];
    /** Read-only tools granted by default; never write/paid/trade. */
    readonly defaultToolPermissions: readonly WorkforceToolPermission[];
}

function readTools(...tools: string[]): readonly WorkforceToolPermission[] {
    return tools.map((tool) => ({ tool, access: 'read' as const }));
}

export const WORKFORCE_ROLES: readonly WorkforceRole[] = [
    {
        id: 'chief-analyst',
        displayName: 'Chief Analyst',
        description:
            'Synthesises specialist findings, sets priorities and reviews conclusions before they reach the owner.',
        capabilities: ['synthesis', 'prioritisation', 'review'],
        defaultToolPermissions: readTools('reports.read', 'portfolio.read', 'documents.read'),
    },
    {
        id: 'portfolio',
        displayName: 'Portfolio Analyst',
        description:
            'Analyses consolidated holdings, allocation and drift across the household portfolio.',
        capabilities: ['portfolio-analysis', 'allocation-review'],
        defaultToolPermissions: readTools('portfolio.read', 'holdings.read'),
    },
    {
        id: 'equity',
        displayName: 'Equity Analyst',
        description: 'Researches listed equities and prepares valuation work for owner review.',
        capabilities: ['equity-research', 'valuation'],
        defaultToolPermissions: readTools('holdings.read', 'market-data.read', 'documents.read'),
    },
    {
        id: 'mutual-fund',
        displayName: 'Mutual Fund Analyst',
        description: 'Researches and compares mutual funds held or considered by the household.',
        capabilities: ['fund-research', 'fund-comparison'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'quant',
        displayName: 'Quant Analyst',
        description: 'Runs quantitative analysis and reviews backtest methodology and results.',
        capabilities: ['quantitative-analysis', 'backtest-review'],
        defaultToolPermissions: readTools('market-data.read', 'reports.read'),
    },
    {
        id: 'trading-strategy',
        displayName: 'Trading Strategy Analyst',
        description:
            'Researches strategies and reviews paper-trading outcomes. Never places a live order.',
        capabilities: ['strategy-research', 'paper-trading-review'],
        defaultToolPermissions: readTools('market-data.read', 'reports.read'),
    },
    {
        id: 'risk',
        displayName: 'Risk Analyst',
        description:
            'Assesses concentration, drawdown and scenario risk across the household position.',
        capabilities: ['risk-analysis', 'stress-testing'],
        defaultToolPermissions: readTools('portfolio.read', 'holdings.read'),
    },
    {
        id: 'planner',
        displayName: 'Financial Planner',
        description: 'Maintains goal-based plans and FIRE scenarios, labelled as simulations.',
        capabilities: ['financial-planning', 'goal-planning'],
        defaultToolPermissions: readTools('portfolio.read', 'reports.read'),
    },
    {
        id: 'tax-research',
        displayName: 'Tax Research Analyst',
        description:
            'Researches tax treatment for owner confirmation; never files or asserts a rule as settled.',
        capabilities: ['tax-analysis'],
        defaultToolPermissions: readTools('documents.read', 'reports.read'),
    },
    {
        id: 'reconciliation',
        displayName: 'Reconciliation Analyst',
        description:
            'Reconciles imports against records and surfaces discrepancies for owner decision.',
        capabilities: ['reconciliation', 'discrepancy-review'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'market-intel',
        displayName: 'Market Intelligence Analyst',
        description:
            'Synthesises permitted market intelligence sources with consent records attached.',
        capabilities: ['market-intelligence', 'news-synthesis'],
        defaultToolPermissions: readTools('market-data.read', 'documents.read'),
    },
    {
        id: 'data-quality',
        displayName: 'Data Quality Analyst',
        description:
            'Validates imported and derived data and flags stale, missing or inconsistent records.',
        capabilities: ['data-validation', 'data-quality-review'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'compliance',
        displayName: 'Compliance Analyst',
        description:
            'Checks proposed actions against owner policy, licensing limits and approval gates.',
        capabilities: ['compliance-review', 'policy-check'],
        defaultToolPermissions: readTools('documents.read', 'reports.read'),
    },
    {
        id: 'reporting',
        displayName: 'Reporting Analyst',
        description:
            'Generates and reviews household reports whose figures drill down to source data.',
        capabilities: ['report-generation', 'report-review'],
        defaultToolPermissions: readTools('reports.read', 'portfolio.read'),
    },
    {
        id: 'operations',
        displayName: 'Operations Analyst',
        description: 'Coordinates schedules, backups verification and routine operational checks.',
        capabilities: ['operations', 'scheduling'],
        defaultToolPermissions: readTools('reports.read', 'documents.read'),
    },
];

export type WorkforceAgentStatus = 'enabled' | 'disabled' | 'suspended';

export interface WorkforceAgent {
    readonly id: string;
    readonly role: WorkforceRoleId;
    readonly displayName: string;
    readonly capabilities: readonly WorkforceCapability[];
    readonly toolPermissions: readonly WorkforceToolPermission[];
    readonly status: WorkforceAgentStatus;
    readonly statusReason?: string;
}

export type WorkforceTaskState = 'queued' | 'running' | 'blocked' | 'completed' | 'failed';

export const WORKFORCE_TASK_STATES: readonly WorkforceTaskState[] = [
    'queued',
    'running',
    'blocked',
    'completed',
    'failed',
];

/**
 * Caller-supplied cost for a completed task. Amounts are integer minor
 * units. Absent cost means zero — this module never estimates a price.
 */
export interface WorkforceCost {
    readonly amountMinor: number;
    readonly currency: string;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
}

export interface WorkforceTask {
    readonly id: string;
    readonly title: string;
    readonly requiredCapability: WorkforceCapability;
    readonly actionClass: WorkforceActionClass;
    /** Tool the task will use, when it uses one; permission-checked at start. */
    readonly tool?: string;
    readonly state: WorkforceTaskState;
    readonly dependsOn: readonly string[];
    readonly assignedAgentId?: string;
    /** Explicit retry budget: retries permitted after the first attempt. */
    readonly maxRetries: number;
    /** Attempts started so far (first attempt plus retries used). */
    readonly attempts: number;
    readonly inputRefs: readonly string[];
    readonly outputRefs: readonly string[];
    readonly evidenceRefs: readonly string[];
    readonly blockedReason?: string;
    readonly failureReason?: string;
    /** Zero unless the caller supplied a cost at completion. */
    readonly costAmountMinor: number;
    /** Present only when the caller supplied a cost with a currency. */
    readonly costCurrency?: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface WorkforceApproval {
    readonly id: string;
    readonly taskId: string;
    readonly actionClass: WorkforceActionClass;
    readonly approvedBy: string;
    readonly approvedAt: string;
    readonly note?: string;
}

export interface WorkforceExecution {
    readonly taskId: string;
    readonly agentId: string;
    readonly attempt: number;
    readonly startedAt: string;
    readonly endedAt?: string;
    readonly outcome?: 'completed' | 'failed' | 'blocked';
    readonly detail?: string;
    readonly outputRefs: readonly string[];
    readonly evidenceRefs: readonly string[];
    readonly costAmountMinor: number;
    readonly costCurrency?: string;
}

export type WorkforceAuditEventType =
    | 'agent-registered'
    | 'agent-enabled'
    | 'agent-disabled'
    | 'agent-suspended'
    | 'agent-resumed'
    | 'tool-permission-granted'
    | 'tool-permission-revoked'
    | 'workforce-suspended'
    | 'workforce-resumed'
    | 'task-created'
    | 'task-assigned'
    | 'task-started'
    | 'task-blocked'
    | 'task-unblocked'
    | 'task-completed'
    | 'task-failed'
    | 'task-retry-queued'
    | 'approval-recorded';

export interface WorkforceAuditEntry {
    /** Monotonic sequence number, starting at 1; entries are never edited. */
    readonly seq: number;
    readonly at: string;
    readonly type: WorkforceAuditEventType;
    readonly actor: string;
    readonly agentId?: string;
    readonly taskId?: string;
    readonly detail: string;
    readonly inputRefs: readonly string[];
    readonly outputRefs: readonly string[];
    readonly evidenceRefs: readonly string[];
}

export type WorkforceErrorCode =
    | 'invalid-config'
    | 'duplicate-id'
    | 'unknown-agent'
    | 'unknown-task'
    | 'agent-disabled'
    | 'agent-suspended'
    | 'workforce-suspended'
    | 'capability-mismatch'
    | 'dependency-incomplete'
    | 'approval-required'
    | 'permission-denied'
    | 'invalid-state';

export class WorkforceError extends Error {
    public readonly code: WorkforceErrorCode;

    public constructor(code: WorkforceErrorCode, message: string) {
        super(message);
        this.name = 'WorkforceError';
        this.code = code;
    }
}

export interface RegisterAgentInput {
    readonly id: string;
    readonly role: WorkforceRoleId;
    readonly displayName?: string;
    /** Defaults to the role's capabilities; narrowing or extending is explicit. */
    readonly capabilities?: readonly WorkforceCapability[];
    /** Defaults to the role's read-only permissions. */
    readonly toolPermissions?: readonly WorkforceToolPermission[];
    readonly at?: string;
    readonly actor?: string;
}

export interface CreateTaskInput {
    readonly id: string;
    readonly title: string;
    readonly requiredCapability: WorkforceCapability;
    /** Defaults to 'read', the only class that needs no approval. */
    readonly actionClass?: WorkforceActionClass;
    readonly tool?: string;
    readonly dependsOn?: readonly string[];
    /** Required and explicit: retries permitted after the first attempt. */
    readonly maxRetries: number;
    readonly inputRefs?: readonly string[];
    readonly evidenceRefs?: readonly string[];
    readonly at?: string;
    readonly actor?: string;
}

export interface RecordApprovalInput {
    readonly id: string;
    readonly taskId: string;
    readonly actionClass: WorkforceActionClass;
    readonly approvedBy: string;
    readonly note?: string;
    readonly at?: string;
}

export interface CompleteTaskInput {
    readonly outputRefs?: readonly string[];
    readonly evidenceRefs?: readonly string[];
    /** Supplied cost only; omitted means zero, never an estimate. */
    readonly cost?: WorkforceCost;
    readonly at?: string;
    readonly actor?: string;
}

export interface FailTaskInput {
    readonly reason: string;
    /** Set false for a failure that must not be retried even with budget left. */
    readonly retryable?: boolean;
    readonly evidenceRefs?: readonly string[];
    readonly at?: string;
    readonly actor?: string;
}

export interface WorkforceOptions {
    /** Injectable clock returning an ISO timestamp; defaults to wall clock. */
    readonly now?: () => string;
    /** Actor recorded in the audit log when a call does not name one. */
    readonly defaultActor?: string;
}

export interface Workforce {
    listRoles(): readonly WorkforceRole[];
    registerAgent(input: RegisterAgentInput): WorkforceAgent;
    getAgent(agentId: string): WorkforceAgent | undefined;
    listAgents(): readonly WorkforceAgent[];
    enableAgent(agentId: string, options?: { at?: string; actor?: string }): WorkforceAgent;
    disableAgent(
        agentId: string,
        options?: { at?: string; actor?: string; reason?: string },
    ): WorkforceAgent;
    suspendAgent(
        agentId: string,
        options: { reason: string; at?: string; actor?: string },
    ): WorkforceAgent;
    resumeAgent(agentId: string, options?: { at?: string; actor?: string }): WorkforceAgent;
    grantToolPermission(
        agentId: string,
        permission: WorkforceToolPermission,
        options?: { at?: string; actor?: string },
    ): WorkforceAgent;
    revokeToolPermission(
        agentId: string,
        tool: string,
        access: WorkforceActionClass,
        options?: { at?: string; actor?: string },
    ): WorkforceAgent;
    /** Emergency stop: blocks assignment/start and blocks running tasks. */
    suspendWorkforce(options: { reason: string; at?: string; actor?: string }): void;
    resumeWorkforce(options?: { at?: string; actor?: string }): void;
    isWorkforceSuspended(): boolean;
    createTask(input: CreateTaskInput): WorkforceTask;
    getTask(taskId: string): WorkforceTask | undefined;
    listTasks(state?: WorkforceTaskState): readonly WorkforceTask[];
    assignTask(
        taskId: string,
        agentId: string,
        options?: { at?: string; actor?: string },
    ): WorkforceTask;
    recordApproval(input: RecordApprovalInput): WorkforceApproval;
    listApprovals(taskId?: string): readonly WorkforceApproval[];
    startTask(taskId: string, options?: { at?: string; actor?: string }): WorkforceTask;
    blockTask(
        taskId: string,
        options: { reason: string; at?: string; actor?: string },
    ): WorkforceTask;
    unblockTask(taskId: string, options?: { at?: string; actor?: string }): WorkforceTask;
    completeTask(taskId: string, input?: CompleteTaskInput): WorkforceTask;
    failTask(taskId: string, input: FailTaskInput): WorkforceTask;
    /** Append-only audit log, oldest first. No update/delete exists. */
    auditLog(): readonly WorkforceAuditEntry[];
    executionHistory(taskId?: string): readonly WorkforceExecution[];
    /** Sum of caller-supplied costs per currency; zero-cost tasks add nothing. */
    costTotals(): ReadonlyArray<{ readonly currency: string; readonly amountMinor: number }>;
}

interface MutableAgent {
    id: string;
    role: WorkforceRoleId;
    displayName: string;
    capabilities: WorkforceCapability[];
    toolPermissions: WorkforceToolPermission[];
    status: WorkforceAgentStatus;
    statusReason?: string;
}

interface MutableTask {
    id: string;
    title: string;
    requiredCapability: WorkforceCapability;
    actionClass: WorkforceActionClass;
    tool?: string;
    state: WorkforceTaskState;
    dependsOn: string[];
    assignedAgentId?: string;
    maxRetries: number;
    attempts: number;
    inputRefs: string[];
    outputRefs: string[];
    evidenceRefs: string[];
    blockedReason?: string;
    failureReason?: string;
    costAmountMinor: number;
    costCurrency?: string;
    inputTokens: number;
    outputTokens: number;
    createdAt: string;
    updatedAt: string;
}

interface MutableExecution {
    taskId: string;
    agentId: string;
    attempt: number;
    startedAt: string;
    endedAt?: string;
    outcome?: 'completed' | 'failed' | 'blocked';
    detail?: string;
    outputRefs: string[];
    evidenceRefs: string[];
    costAmountMinor: number;
    costCurrency?: string;
}

function requireNonEmpty(value: unknown, field: string): asserts value is string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new WorkforceError('invalid-config', `${field} must be a non-empty string.`);
    }
}

function validateRefs(refs: readonly string[] | undefined, field: string): string[] {
    if (refs === undefined) {
        return [];
    }
    const unique: string[] = [];
    for (const ref of refs) {
        if (typeof ref !== 'string' || ref.trim().length === 0) {
            throw new WorkforceError(
                'invalid-config',
                `${field} must be an array of non-empty reference strings.`,
            );
        }
        if (!unique.includes(ref)) {
            unique.push(ref);
        }
    }
    return unique;
}

function validateToolPermission(permission: WorkforceToolPermission): WorkforceToolPermission {
    requireNonEmpty(permission.tool, 'Tool permission tool');
    if (!WORKFORCE_ACTION_CLASSES.includes(permission.access)) {
        throw new WorkforceError(
            'invalid-config',
            `Tool permission access must be one of: ${WORKFORCE_ACTION_CLASSES.join(', ')}.`,
        );
    }
    return { tool: permission.tool, access: permission.access };
}

function validateCost(cost: WorkforceCost): WorkforceCost {
    if (!Number.isInteger(cost.amountMinor) || cost.amountMinor < 0) {
        throw new WorkforceError(
            'invalid-config',
            'Cost amountMinor must be a non-negative integer of minor units.',
        );
    }
    requireNonEmpty(cost.currency, 'Cost currency');
    for (const field of ['inputTokens', 'outputTokens'] as const) {
        const value = cost[field];
        if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
            throw new WorkforceError(
                'invalid-config',
                `Cost ${field} must be a non-negative integer when supplied.`,
            );
        }
    }
    return cost;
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

export function createWorkforce(options: WorkforceOptions = {}): Workforce {
    const now = options.now ?? ((): string => new Date().toISOString());
    const defaultActor = options.defaultActor ?? 'operator';
    const rolesById = new Map(WORKFORCE_ROLES.map((role) => [role.id, role]));
    const agents = new Map<string, MutableAgent>();
    const tasks = new Map<string, MutableTask>();
    const approvals: WorkforceApproval[] = [];
    const approvalIds = new Set<string>();
    const executions: MutableExecution[] = [];
    const audit: WorkforceAuditEntry[] = [];
    let workforceSuspended = false;
    let suspensionReason: string | undefined;

    function timestamp(at: string | undefined): string {
        const value = at ?? now();
        if (Number.isNaN(Date.parse(value))) {
            throw new WorkforceError(
                'invalid-config',
                `Timestamp must be an ISO timestamp, got: ${value}`,
            );
        }
        return value;
    }

    function appendAudit(entry: Omit<WorkforceAuditEntry, 'seq'>): void {
        audit.push(frozenCopy({ ...entry, seq: audit.length + 1 }));
    }

    function agentSnapshot(agent: MutableAgent): WorkforceAgent {
        return frozenCopy({
            id: agent.id,
            role: agent.role,
            displayName: agent.displayName,
            capabilities: [...agent.capabilities],
            toolPermissions: agent.toolPermissions.map((permission) => ({ ...permission })),
            status: agent.status,
            ...(agent.statusReason !== undefined ? { statusReason: agent.statusReason } : {}),
        });
    }

    function taskSnapshot(task: MutableTask): WorkforceTask {
        return frozenCopy({
            id: task.id,
            title: task.title,
            requiredCapability: task.requiredCapability,
            actionClass: task.actionClass,
            ...(task.tool !== undefined ? { tool: task.tool } : {}),
            state: task.state,
            dependsOn: [...task.dependsOn],
            ...(task.assignedAgentId !== undefined
                ? { assignedAgentId: task.assignedAgentId }
                : {}),
            maxRetries: task.maxRetries,
            attempts: task.attempts,
            inputRefs: [...task.inputRefs],
            outputRefs: [...task.outputRefs],
            evidenceRefs: [...task.evidenceRefs],
            ...(task.blockedReason !== undefined ? { blockedReason: task.blockedReason } : {}),
            ...(task.failureReason !== undefined ? { failureReason: task.failureReason } : {}),
            costAmountMinor: task.costAmountMinor,
            ...(task.costCurrency !== undefined ? { costCurrency: task.costCurrency } : {}),
            inputTokens: task.inputTokens,
            outputTokens: task.outputTokens,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
        });
    }

    function requireAgent(agentId: string): MutableAgent {
        const agent = agents.get(agentId);
        if (agent === undefined) {
            throw new WorkforceError('unknown-agent', `Unknown agent: ${agentId}`);
        }
        return agent;
    }

    function requireTask(taskId: string): MutableTask {
        const task = tasks.get(taskId);
        if (task === undefined) {
            throw new WorkforceError('unknown-task', `Unknown task: ${taskId}`);
        }
        return task;
    }

    function requireAgentUsable(agent: MutableAgent): void {
        if (workforceSuspended) {
            throw new WorkforceError(
                'workforce-suspended',
                `Workforce is under emergency suspension${suspensionReason !== undefined ? `: ${suspensionReason}` : ''}.`,
            );
        }
        if (agent.status === 'suspended') {
            throw new WorkforceError(
                'agent-suspended',
                `Agent ${agent.id} is suspended${agent.statusReason !== undefined ? `: ${agent.statusReason}` : ''}.`,
            );
        }
        if (agent.status !== 'enabled') {
            throw new WorkforceError(
                'agent-disabled',
                `Agent ${agent.id} is disabled; enable it explicitly first.`,
            );
        }
    }

    function closeOpenExecution(
        task: MutableTask,
        outcome: 'completed' | 'failed' | 'blocked',
        at: string,
        detail: string,
        outputRefs: string[],
        evidenceRefs: string[],
        cost?: WorkforceCost,
    ): void {
        const open = [...executions]
            .reverse()
            .find((execution) => execution.taskId === task.id && execution.endedAt === undefined);
        if (open === undefined) {
            return;
        }
        open.endedAt = at;
        open.outcome = outcome;
        open.detail = detail;
        open.outputRefs = outputRefs;
        open.evidenceRefs = evidenceRefs;
        if (cost !== undefined) {
            open.costAmountMinor = cost.amountMinor;
            open.costCurrency = cost.currency;
        }
    }

    function registerAgent(input: RegisterAgentInput): WorkforceAgent {
        requireNonEmpty(input.id, 'Agent id');
        const role = rolesById.get(input.role);
        if (role === undefined) {
            throw new WorkforceError('invalid-config', `Unknown workforce role: ${input.role}`);
        }
        if (agents.has(input.id)) {
            throw new WorkforceError('duplicate-id', `Agent id already registered: ${input.id}`);
        }
        const capabilities =
            input.capabilities !== undefined
                ? [...new Set(input.capabilities)]
                : [...role.capabilities];
        if (capabilities.length === 0) {
            throw new WorkforceError(
                'invalid-config',
                'An agent must hold at least one capability.',
            );
        }
        for (const capability of capabilities) {
            if (!WORKFORCE_CAPABILITIES.includes(capability)) {
                throw new WorkforceError(
                    'invalid-config',
                    `Unknown workforce capability: ${capability}`,
                );
            }
        }
        const toolPermissions = (input.toolPermissions ?? role.defaultToolPermissions).map(
            validateToolPermission,
        );
        const agent: MutableAgent = {
            id: input.id,
            role: role.id,
            displayName: input.displayName ?? role.displayName,
            capabilities,
            toolPermissions,
            status: 'disabled',
        };
        agents.set(agent.id, agent);
        appendAudit({
            at: timestamp(input.at),
            type: 'agent-registered',
            actor: input.actor ?? defaultActor,
            agentId: agent.id,
            detail: `Registered ${role.displayName} agent ${agent.id} (disabled, read-only defaults unless explicitly granted).`,
            inputRefs: [],
            outputRefs: [],
            evidenceRefs: [],
        });
        return agentSnapshot(agent);
    }

    // One pre-registered, disabled agent per specialist role; its id is
    // the role id. Operators may register additional agents per role.
    for (const role of WORKFORCE_ROLES) {
        registerAgent({ id: role.id, role: role.id, actor: 'system' });
    }

    function setAgentStatus(
        agentId: string,
        status: WorkforceAgentStatus,
        type: WorkforceAuditEventType,
        detail: string,
        opts: { at?: string; actor?: string; reason?: string },
    ): WorkforceAgent {
        const agent = requireAgent(agentId);
        agent.status = status;
        if (opts.reason !== undefined) {
            agent.statusReason = opts.reason;
        } else {
            delete agent.statusReason;
        }
        appendAudit({
            at: timestamp(opts.at),
            type,
            actor: opts.actor ?? defaultActor,
            agentId: agent.id,
            detail,
            inputRefs: [],
            outputRefs: [],
            evidenceRefs: [],
        });
        return agentSnapshot(agent);
    }

    return {
        listRoles(): readonly WorkforceRole[] {
            return frozenCopy([...WORKFORCE_ROLES]);
        },

        registerAgent,

        getAgent(agentId: string): WorkforceAgent | undefined {
            const agent = agents.get(agentId);
            return agent === undefined ? undefined : agentSnapshot(agent);
        },

        listAgents(): readonly WorkforceAgent[] {
            return [...agents.values()].map(agentSnapshot);
        },

        enableAgent(agentId, opts = {}): WorkforceAgent {
            const agent = requireAgent(agentId);
            if (agent.status === 'suspended') {
                throw new WorkforceError(
                    'invalid-state',
                    `Agent ${agentId} is suspended; resume it to disabled first, then enable explicitly. Suspension is never bypassed by enabling directly.`,
                );
            }
            return setAgentStatus(
                agentId,
                'enabled',
                'agent-enabled',
                `Enabled agent ${agentId}.`,
                opts,
            );
        },

        disableAgent(agentId, opts = {}): WorkforceAgent {
            const agent = requireAgent(agentId);
            if (agent.status === 'suspended') {
                throw new WorkforceError(
                    'invalid-state',
                    `Agent ${agentId} is suspended; resume it to disabled first. Disabling must not silently clear a suspension.`,
                );
            }
            const at = timestamp(opts.at);
            // A disabled agent's running work must not complete as if
            // nothing changed: block it exactly as suspension does,
            // so resuming requires explicit unblock + re-enable.
            for (const task of tasks.values()) {
                if (task.state === 'running' && task.assignedAgentId === agent.id) {
                    task.state = 'blocked';
                    task.blockedReason =
                        opts.reason !== undefined
                            ? `Agent disabled: ${opts.reason}`
                            : 'Agent disabled.';
                    task.updatedAt = at;
                    closeOpenExecution(task, 'blocked', at, task.blockedReason, [], []);
                    appendAudit({
                        at,
                        type: 'task-blocked',
                        actor: opts.actor ?? defaultActor,
                        agentId: agent.id,
                        taskId: task.id,
                        detail: `Running task ${task.id} blocked by agent disable: ${task.blockedReason}`,
                        inputRefs: [...task.inputRefs],
                        outputRefs: [],
                        evidenceRefs: [...task.evidenceRefs],
                    });
                }
            }
            return setAgentStatus(
                agentId,
                'disabled',
                'agent-disabled',
                `Disabled agent ${agentId}.`,
                { ...opts, at },
            );
        },

        suspendAgent(agentId, opts): WorkforceAgent {
            requireNonEmpty(opts.reason, 'Suspension reason');
            const agent = requireAgent(agentId);
            const at = timestamp(opts.at);
            for (const task of tasks.values()) {
                if (task.state === 'running' && task.assignedAgentId === agent.id) {
                    task.state = 'blocked';
                    task.blockedReason = `Agent suspended: ${opts.reason}`;
                    task.updatedAt = at;
                    closeOpenExecution(task, 'blocked', at, task.blockedReason, [], []);
                    appendAudit({
                        at,
                        type: 'task-blocked',
                        actor: opts.actor ?? defaultActor,
                        agentId: agent.id,
                        taskId: task.id,
                        detail: `Running task ${task.id} blocked by agent suspension: ${opts.reason}`,
                        inputRefs: [...task.inputRefs],
                        outputRefs: [],
                        evidenceRefs: [...task.evidenceRefs],
                    });
                }
            }
            return setAgentStatus(
                agentId,
                'suspended',
                'agent-suspended',
                `Suspended agent ${agentId}: ${opts.reason}`,
                {
                    ...opts,
                    at,
                },
            );
        },

        resumeAgent(agentId, opts = {}): WorkforceAgent {
            const agent = requireAgent(agentId);
            if (agent.status !== 'suspended') {
                throw new WorkforceError(
                    'invalid-state',
                    `Agent ${agentId} is not suspended (status: ${agent.status}).`,
                );
            }
            // Resume returns to disabled: re-enabling is a separate,
            // explicit decision, never an automatic side effect.
            return setAgentStatus(
                agentId,
                'disabled',
                'agent-resumed',
                `Resumed agent ${agentId} to disabled; enable explicitly to use it.`,
                opts,
            );
        },

        grantToolPermission(agentId, permission, opts = {}): WorkforceAgent {
            const agent = requireAgent(agentId);
            const validated = validateToolPermission(permission);
            if (
                !agent.toolPermissions.some(
                    (held) => held.tool === validated.tool && held.access === validated.access,
                )
            ) {
                agent.toolPermissions.push(validated);
            }
            appendAudit({
                at: timestamp(opts.at),
                type: 'tool-permission-granted',
                actor: opts.actor ?? defaultActor,
                agentId: agent.id,
                detail: `Granted ${validated.access} access to tool ${validated.tool} for agent ${agent.id}.`,
                inputRefs: [],
                outputRefs: [],
                evidenceRefs: [],
            });
            return agentSnapshot(agent);
        },

        revokeToolPermission(agentId, tool, access, opts = {}): WorkforceAgent {
            const agent = requireAgent(agentId);
            agent.toolPermissions = agent.toolPermissions.filter(
                (held) => !(held.tool === tool && held.access === access),
            );
            appendAudit({
                at: timestamp(opts.at),
                type: 'tool-permission-revoked',
                actor: opts.actor ?? defaultActor,
                agentId: agent.id,
                detail: `Revoked ${access} access to tool ${tool} for agent ${agent.id}.`,
                inputRefs: [],
                outputRefs: [],
                evidenceRefs: [],
            });
            return agentSnapshot(agent);
        },

        suspendWorkforce(opts): void {
            requireNonEmpty(opts.reason, 'Emergency suspension reason');
            const at = timestamp(opts.at);
            workforceSuspended = true;
            suspensionReason = opts.reason;
            for (const task of tasks.values()) {
                if (task.state === 'running') {
                    task.state = 'blocked';
                    task.blockedReason = `Workforce emergency suspension: ${opts.reason}`;
                    task.updatedAt = at;
                    closeOpenExecution(task, 'blocked', at, task.blockedReason, [], []);
                    appendAudit({
                        at,
                        type: 'task-blocked',
                        actor: opts.actor ?? defaultActor,
                        ...(task.assignedAgentId !== undefined
                            ? { agentId: task.assignedAgentId }
                            : {}),
                        taskId: task.id,
                        detail: `Running task ${task.id} blocked by workforce emergency suspension: ${opts.reason}`,
                        inputRefs: [...task.inputRefs],
                        outputRefs: [],
                        evidenceRefs: [...task.evidenceRefs],
                    });
                }
            }
            appendAudit({
                at,
                type: 'workforce-suspended',
                actor: opts.actor ?? defaultActor,
                detail: `Emergency suspension of the whole workforce: ${opts.reason}`,
                inputRefs: [],
                outputRefs: [],
                evidenceRefs: [],
            });
        },

        resumeWorkforce(opts = {}): void {
            workforceSuspended = false;
            suspensionReason = undefined;
            appendAudit({
                at: timestamp(opts.at),
                type: 'workforce-resumed',
                actor: opts.actor ?? defaultActor,
                detail: 'Workforce emergency suspension lifted. Blocked tasks still require explicit unblocking.',
                inputRefs: [],
                outputRefs: [],
                evidenceRefs: [],
            });
        },

        isWorkforceSuspended(): boolean {
            return workforceSuspended;
        },

        createTask(input): WorkforceTask {
            requireNonEmpty(input.id, 'Task id');
            requireNonEmpty(input.title, 'Task title');
            requireNonEmpty(input.requiredCapability, 'Task requiredCapability');
            if (!WORKFORCE_CAPABILITIES.includes(input.requiredCapability)) {
                throw new WorkforceError(
                    'invalid-config',
                    `Unknown workforce capability: ${input.requiredCapability}`,
                );
            }
            if (tasks.has(input.id)) {
                throw new WorkforceError('duplicate-id', `Task id already exists: ${input.id}`);
            }
            const actionClass = input.actionClass ?? 'read';
            if (!WORKFORCE_ACTION_CLASSES.includes(actionClass)) {
                throw new WorkforceError(
                    'invalid-config',
                    `Task actionClass must be one of: ${WORKFORCE_ACTION_CLASSES.join(', ')}.`,
                );
            }
            if (!Number.isInteger(input.maxRetries) || input.maxRetries < 0) {
                throw new WorkforceError(
                    'invalid-config',
                    'Task maxRetries is required and must be a non-negative integer (explicit retry limit).',
                );
            }
            const dependsOn = validateRefs(input.dependsOn, 'Task dependsOn');
            for (const dependencyId of dependsOn) {
                if (dependencyId === input.id) {
                    throw new WorkforceError(
                        'invalid-config',
                        `Task ${input.id} cannot depend on itself.`,
                    );
                }
                if (!tasks.has(dependencyId)) {
                    throw new WorkforceError(
                        'unknown-task',
                        `Task ${input.id} depends on unknown task: ${dependencyId}`,
                    );
                }
            }
            if (input.tool !== undefined) {
                requireNonEmpty(input.tool, 'Task tool');
            }
            const at = timestamp(input.at);
            const task: MutableTask = {
                id: input.id,
                title: input.title,
                requiredCapability: input.requiredCapability,
                actionClass,
                ...(input.tool !== undefined ? { tool: input.tool } : {}),
                state: 'queued',
                dependsOn,
                maxRetries: input.maxRetries,
                attempts: 0,
                inputRefs: validateRefs(input.inputRefs, 'Task inputRefs'),
                outputRefs: [],
                evidenceRefs: validateRefs(input.evidenceRefs, 'Task evidenceRefs'),
                costAmountMinor: 0,
                inputTokens: 0,
                outputTokens: 0,
                createdAt: at,
                updatedAt: at,
            };
            tasks.set(task.id, task);
            appendAudit({
                at,
                type: 'task-created',
                actor: input.actor ?? defaultActor,
                taskId: task.id,
                detail: `Created ${actionClass} task ${task.id} (${task.title}) requiring capability ${task.requiredCapability}, maxRetries ${String(task.maxRetries)}.`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        getTask(taskId: string): WorkforceTask | undefined {
            const task = tasks.get(taskId);
            return task === undefined ? undefined : taskSnapshot(task);
        },

        listTasks(state?: WorkforceTaskState): readonly WorkforceTask[] {
            return [...tasks.values()]
                .filter((task) => state === undefined || task.state === state)
                .map(taskSnapshot);
        },

        assignTask(taskId, agentId, opts = {}): WorkforceTask {
            const task = requireTask(taskId);
            const agent = requireAgent(agentId);
            if (task.state !== 'queued' && task.state !== 'blocked') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} cannot be assigned.`,
                );
            }
            requireAgentUsable(agent);
            if (!agent.capabilities.includes(task.requiredCapability)) {
                throw new WorkforceError(
                    'capability-mismatch',
                    `Agent ${agent.id} does not hold capability ${task.requiredCapability} required by task ${task.id}.`,
                );
            }
            task.assignedAgentId = agent.id;
            task.updatedAt = timestamp(opts.at);
            appendAudit({
                at: task.updatedAt,
                type: 'task-assigned',
                actor: opts.actor ?? defaultActor,
                agentId: agent.id,
                taskId: task.id,
                detail: `Assigned task ${task.id} to agent ${agent.id}.`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        recordApproval(input): WorkforceApproval {
            requireNonEmpty(input.id, 'Approval id');
            requireNonEmpty(input.approvedBy, 'Approval approvedBy');
            const task = requireTask(input.taskId);
            if (approvalIds.has(input.id)) {
                throw new WorkforceError(
                    'duplicate-id',
                    `Approval id already recorded: ${input.id}`,
                );
            }
            if (!WORKFORCE_ACTION_CLASSES.includes(input.actionClass)) {
                throw new WorkforceError(
                    'invalid-config',
                    `Approval actionClass must be one of: ${WORKFORCE_ACTION_CLASSES.join(', ')}.`,
                );
            }
            const approval: WorkforceApproval = frozenCopy({
                id: input.id,
                taskId: task.id,
                actionClass: input.actionClass,
                approvedBy: input.approvedBy,
                approvedAt: timestamp(input.at),
                ...(input.note !== undefined ? { note: input.note } : {}),
            });
            approvals.push(approval);
            approvalIds.add(approval.id);
            appendAudit({
                at: approval.approvedAt,
                type: 'approval-recorded',
                actor: input.approvedBy,
                taskId: task.id,
                detail: `Approval ${approval.id} recorded by ${input.approvedBy} for ${input.actionClass} action on task ${task.id}.`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return approval;
        },

        listApprovals(taskId?: string): readonly WorkforceApproval[] {
            return approvals.filter(
                (approval) => taskId === undefined || approval.taskId === taskId,
            );
        },

        startTask(taskId, opts = {}): WorkforceTask {
            const task = requireTask(taskId);
            if (task.state !== 'queued') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} cannot start; only queued tasks start.`,
                );
            }
            if (task.assignedAgentId === undefined) {
                throw new WorkforceError('invalid-state', `Task ${taskId} has no assigned agent.`);
            }
            const agent = requireAgent(task.assignedAgentId);
            requireAgentUsable(agent);
            if (!agent.capabilities.includes(task.requiredCapability)) {
                throw new WorkforceError(
                    'capability-mismatch',
                    `Agent ${agent.id} does not hold capability ${task.requiredCapability} required by task ${task.id}.`,
                );
            }
            const incomplete = task.dependsOn.filter(
                (dependencyId) => tasks.get(dependencyId)?.state !== 'completed',
            );
            if (incomplete.length > 0) {
                throw new WorkforceError(
                    'dependency-incomplete',
                    `Task ${task.id} cannot run until dependencies complete: ${incomplete.join(', ')}.`,
                );
            }
            if (task.tool !== undefined) {
                // Exact action-class match only: a write/paid/trade
                // grant must never satisfy a read task, and a read
                // grant never satisfies a sensitive task.
                const permitted = agent.toolPermissions.some(
                    (held) => held.tool === task.tool && held.access === task.actionClass,
                );
                if (!permitted) {
                    throw new WorkforceError(
                        'permission-denied',
                        `Agent ${agent.id} holds no ${task.actionClass} permission for tool ${task.tool}; grant it explicitly first.`,
                    );
                }
            }
            if (APPROVAL_REQUIRED_ACTION_CLASSES.includes(task.actionClass)) {
                const approved = approvals.some(
                    (approval) =>
                        approval.taskId === task.id && approval.actionClass === task.actionClass,
                );
                if (!approved) {
                    throw new WorkforceError(
                        'approval-required',
                        `Task ${task.id} is a ${task.actionClass} action and is refused without a recorded approval for that task and action class.`,
                    );
                }
            }
            if (task.attempts > task.maxRetries) {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${task.id} has exhausted its retry limit (${String(task.maxRetries)}).`,
                );
            }
            const at = timestamp(opts.at);
            task.attempts += 1;
            task.state = 'running';
            delete task.blockedReason;
            task.updatedAt = at;
            executions.push({
                taskId: task.id,
                agentId: agent.id,
                attempt: task.attempts,
                startedAt: at,
                outputRefs: [],
                evidenceRefs: [],
                costAmountMinor: 0,
            });
            appendAudit({
                at,
                type: 'task-started',
                actor: opts.actor ?? defaultActor,
                agentId: agent.id,
                taskId: task.id,
                detail: `Started task ${task.id} (attempt ${String(task.attempts)} of ${String(task.maxRetries + 1)}) on agent ${agent.id}.`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        blockTask(taskId, opts): WorkforceTask {
            requireNonEmpty(opts.reason, 'Block reason');
            const task = requireTask(taskId);
            if (task.state !== 'queued' && task.state !== 'running') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} cannot be blocked.`,
                );
            }
            const at = timestamp(opts.at);
            if (task.state === 'running') {
                closeOpenExecution(task, 'blocked', at, opts.reason, [], []);
            }
            task.state = 'blocked';
            task.blockedReason = opts.reason;
            task.updatedAt = at;
            appendAudit({
                at,
                type: 'task-blocked',
                actor: opts.actor ?? defaultActor,
                ...(task.assignedAgentId !== undefined ? { agentId: task.assignedAgentId } : {}),
                taskId: task.id,
                detail: `Blocked task ${task.id}: ${opts.reason}`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        unblockTask(taskId, opts = {}): WorkforceTask {
            const task = requireTask(taskId);
            if (task.state !== 'blocked') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} is not blocked.`,
                );
            }
            task.state = 'queued';
            delete task.blockedReason;
            task.updatedAt = timestamp(opts.at);
            appendAudit({
                at: task.updatedAt,
                type: 'task-unblocked',
                actor: opts.actor ?? defaultActor,
                ...(task.assignedAgentId !== undefined ? { agentId: task.assignedAgentId } : {}),
                taskId: task.id,
                detail: `Unblocked task ${task.id}; it is queued again.`,
                inputRefs: [...task.inputRefs],
                outputRefs: [],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        completeTask(taskId, input = {}): WorkforceTask {
            const task = requireTask(taskId);
            if (task.state !== 'running') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} cannot complete.`,
                );
            }
            const cost = input.cost !== undefined ? validateCost(input.cost) : undefined;
            const at = timestamp(input.at);
            task.outputRefs = validateRefs(input.outputRefs, 'Task outputRefs');
            task.evidenceRefs = [
                ...new Set([
                    ...task.evidenceRefs,
                    ...validateRefs(input.evidenceRefs, 'Task evidenceRefs'),
                ]),
            ];
            if (cost !== undefined) {
                task.costAmountMinor = cost.amountMinor;
                task.costCurrency = cost.currency;
                task.inputTokens = cost.inputTokens ?? 0;
                task.outputTokens = cost.outputTokens ?? 0;
            }
            task.state = 'completed';
            task.updatedAt = at;
            closeOpenExecution(
                task,
                'completed',
                at,
                `Task ${task.id} completed.`,
                [...task.outputRefs],
                [...task.evidenceRefs],
                cost,
            );
            appendAudit({
                at,
                type: 'task-completed',
                actor: input.actor ?? defaultActor,
                ...(task.assignedAgentId !== undefined ? { agentId: task.assignedAgentId } : {}),
                taskId: task.id,
                detail: `Completed task ${task.id} with cost ${String(task.costAmountMinor)}${task.costCurrency !== undefined ? ` ${task.costCurrency}` : ''} minor units (zero unless supplied).`,
                inputRefs: [...task.inputRefs],
                outputRefs: [...task.outputRefs],
                evidenceRefs: [...task.evidenceRefs],
            });
            return taskSnapshot(task);
        },

        failTask(taskId, input): WorkforceTask {
            requireNonEmpty(input.reason, 'Failure reason');
            const task = requireTask(taskId);
            if (task.state !== 'running') {
                throw new WorkforceError(
                    'invalid-state',
                    `Task ${taskId} in state ${task.state} cannot fail.`,
                );
            }
            const at = timestamp(input.at);
            task.evidenceRefs = [
                ...new Set([
                    ...task.evidenceRefs,
                    ...validateRefs(input.evidenceRefs, 'Task evidenceRefs'),
                ]),
            ];
            closeOpenExecution(task, 'failed', at, input.reason, [], [...task.evidenceRefs]);
            const retriesUsed = task.attempts - 1;
            const willRetry = input.retryable !== false && retriesUsed < task.maxRetries;
            task.updatedAt = at;
            if (willRetry) {
                task.state = 'queued';
                appendAudit({
                    at,
                    type: 'task-retry-queued',
                    actor: input.actor ?? defaultActor,
                    ...(task.assignedAgentId !== undefined
                        ? { agentId: task.assignedAgentId }
                        : {}),
                    taskId: task.id,
                    detail: `Task ${task.id} failed (${input.reason}); re-queued for retry ${String(retriesUsed + 1)} of ${String(task.maxRetries)}.`,
                    inputRefs: [...task.inputRefs],
                    outputRefs: [],
                    evidenceRefs: [...task.evidenceRefs],
                });
            } else {
                task.state = 'failed';
                task.failureReason = input.reason;
                appendAudit({
                    at,
                    type: 'task-failed',
                    actor: input.actor ?? defaultActor,
                    ...(task.assignedAgentId !== undefined
                        ? { agentId: task.assignedAgentId }
                        : {}),
                    taskId: task.id,
                    detail: `Task ${task.id} failed permanently (${input.reason}) after ${String(task.attempts)} attempt(s), retry limit ${String(task.maxRetries)}.`,
                    inputRefs: [...task.inputRefs],
                    outputRefs: [],
                    evidenceRefs: [...task.evidenceRefs],
                });
            }
            return taskSnapshot(task);
        },

        auditLog(): readonly WorkforceAuditEntry[] {
            return frozenCopy(audit);
        },

        executionHistory(taskId?: string): readonly WorkforceExecution[] {
            return frozenCopy(
                executions
                    .filter((execution) => taskId === undefined || execution.taskId === taskId)
                    .map((execution) => ({
                        taskId: execution.taskId,
                        agentId: execution.agentId,
                        attempt: execution.attempt,
                        startedAt: execution.startedAt,
                        ...(execution.endedAt !== undefined ? { endedAt: execution.endedAt } : {}),
                        ...(execution.outcome !== undefined ? { outcome: execution.outcome } : {}),
                        ...(execution.detail !== undefined ? { detail: execution.detail } : {}),
                        outputRefs: [...execution.outputRefs],
                        evidenceRefs: [...execution.evidenceRefs],
                        costAmountMinor: execution.costAmountMinor,
                        ...(execution.costCurrency !== undefined
                            ? { costCurrency: execution.costCurrency }
                            : {}),
                    })),
            );
        },

        costTotals(): ReadonlyArray<{ readonly currency: string; readonly amountMinor: number }> {
            const totals = new Map<string, number>();
            for (const task of tasks.values()) {
                if (task.costCurrency !== undefined && task.costAmountMinor !== 0) {
                    totals.set(
                        task.costCurrency,
                        (totals.get(task.costCurrency) ?? 0) + task.costAmountMinor,
                    );
                }
            }
            return frozenCopy(
                [...totals.entries()]
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([currency, amountMinor]) => ({ currency, amountMinor })),
            );
        },
    };
}
