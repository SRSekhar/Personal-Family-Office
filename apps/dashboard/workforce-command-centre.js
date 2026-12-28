/**
 * AI workforce command centre (Mission R closure, slice A wiring).
 *
 * Live panel over the loopback workforce API
 * (`scripts/dashboard/workforce-service.mjs`, routes under
 * `/api/v1/workforce/`): the fifteen specialist roles, task
 * submission, deterministic local handler execution, persisted
 * tasks/results/approvals/audit (server-side store file, survives
 * restart), financial-context building from the actual saved
 * workspace payload with provenance, and the deterministic financial
 * workflows.
 *
 * Honesty / safety rules:
 * - Only the nine specialists with a deterministic handler in
 *   `packages/ai/src/workforce-runtime.ts` can be submitted; the
 *   other roles are registry-only and labelled as such.
 * - No paid provider is called, no credential is accepted, no order
 *   is placed and no money moves. `paid`/`trade` tasks can be
 *   submitted and approved on record but execution is refused while
 *   those owner gates are off; `write` tasks need a recorded
 *   approval for the exact task and action class.
 * - Context and workflows are built server-side from the actual
 *   saved workspace payload; when none is saved the server refuses
 *   and this panel says so instead of inventing figures.
 * - Same-origin loopback API only (operator gate applies when
 *   enabled). Rendering uses textContent only.
 */

function readTools(...tools) {
    return tools.map((tool) => ({ tool, access: 'read' }));
}

/** Day 6 specialist registry, mirrored from `WORKFORCE_ROLES`. */
export const WORKFORCE_ROLES = [
    {
        id: 'chief-analyst', displayName: 'Chief Analyst',
        description: 'Synthesises specialist findings, sets priorities and reviews conclusions before they reach the owner.',
        capabilities: ['synthesis', 'prioritisation', 'review'],
        defaultToolPermissions: readTools('reports.read', 'portfolio.read', 'documents.read'),
    },
    {
        id: 'portfolio', displayName: 'Portfolio Analyst',
        description: 'Analyses consolidated holdings, allocation and drift across the household portfolio.',
        capabilities: ['portfolio-analysis', 'allocation-review'],
        defaultToolPermissions: readTools('portfolio.read', 'holdings.read'),
    },
    {
        id: 'equity', displayName: 'Equity Analyst',
        description: 'Researches listed equities and prepares valuation work for owner review.',
        capabilities: ['equity-research', 'valuation'],
        defaultToolPermissions: readTools('holdings.read', 'market-data.read', 'documents.read'),
    },
    {
        id: 'mutual-fund', displayName: 'Mutual Fund Analyst',
        description: 'Researches and compares mutual funds held or considered by the household.',
        capabilities: ['fund-research', 'fund-comparison'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'quant', displayName: 'Quant Analyst',
        description: 'Runs quantitative analysis and reviews backtest methodology and results.',
        capabilities: ['quantitative-analysis', 'backtest-review'],
        defaultToolPermissions: readTools('market-data.read', 'reports.read'),
    },
    {
        id: 'trading-strategy', displayName: 'Trading Strategy Analyst',
        description: 'Researches strategies and reviews paper-trading outcomes. Never places a live order.',
        capabilities: ['strategy-research', 'paper-trading-review'],
        defaultToolPermissions: readTools('market-data.read', 'reports.read'),
    },
    {
        id: 'risk', displayName: 'Risk Analyst',
        description: 'Assesses concentration, drawdown and scenario risk across the household position.',
        capabilities: ['risk-analysis', 'stress-testing'],
        defaultToolPermissions: readTools('portfolio.read', 'holdings.read'),
    },
    {
        id: 'planner', displayName: 'Financial Planner',
        description: 'Maintains goal-based plans and FIRE scenarios, labelled as simulations.',
        capabilities: ['financial-planning', 'goal-planning'],
        defaultToolPermissions: readTools('portfolio.read', 'reports.read'),
    },
    {
        id: 'tax-research', displayName: 'Tax Research Analyst',
        description: 'Researches tax treatment for owner confirmation; never files or asserts a rule as settled.',
        capabilities: ['tax-analysis'],
        defaultToolPermissions: readTools('documents.read', 'reports.read'),
    },
    {
        id: 'reconciliation', displayName: 'Reconciliation Analyst',
        description: 'Reconciles imports against records and surfaces discrepancies for owner decision.',
        capabilities: ['reconciliation', 'discrepancy-review'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'market-intel', displayName: 'Market Intelligence Analyst',
        description: 'Synthesises permitted market intelligence sources with consent records attached.',
        capabilities: ['market-intelligence', 'news-synthesis'],
        defaultToolPermissions: readTools('market-data.read', 'documents.read'),
    },
    {
        id: 'data-quality', displayName: 'Data Quality Analyst',
        description: 'Validates imported and derived data and flags stale, missing or inconsistent records.',
        capabilities: ['data-validation', 'data-quality-review'],
        defaultToolPermissions: readTools('holdings.read', 'documents.read'),
    },
    {
        id: 'compliance', displayName: 'Compliance Analyst',
        description: 'Checks proposed actions against owner policy, licensing limits and approval gates.',
        capabilities: ['compliance-review', 'policy-check'],
        defaultToolPermissions: readTools('documents.read', 'reports.read'),
    },
    {
        id: 'reporting', displayName: 'Reporting Analyst',
        description: 'Generates and reviews household reports whose figures drill down to source data.',
        capabilities: ['report-generation', 'report-review'],
        defaultToolPermissions: readTools('reports.read', 'portfolio.read'),
    },
    {
        id: 'operations', displayName: 'Operations Analyst',
        description: 'Coordinates schedules, backups verification and routine operational checks.',
        capabilities: ['operations', 'scheduling'],
        defaultToolPermissions: readTools('reports.read', 'documents.read'),
    },
];

export const WORKFORCE_AGENT_STATUSES = ['enabled', 'disabled', 'suspended'];
export const WORKFORCE_TASK_STATES = ['queued', 'running', 'blocked', 'completed', 'failed'];
export const WORKFORCE_ACTION_CLASSES = ['read', 'write', 'paid', 'trade'];
export const WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES = ['write', 'paid', 'trade'];
export const WORKFORCE_AUDIT_EVENT_TYPES = [
    'agent-registered', 'agent-enabled', 'agent-disabled', 'agent-suspended',
    'agent-resumed', 'tool-permission-granted', 'tool-permission-revoked',
    'workforce-suspended', 'workforce-resumed', 'task-created', 'task-assigned',
    'task-started', 'task-blocked', 'task-unblocked', 'task-completed',
    'task-failed', 'task-retry-queued', 'approval-recorded',
];

/** Specialists with a deterministic handler; mirrored from SPECIALIST_IDS. */
export const WORKFORCE_SPECIALIST_IDS = [
    'data-quality', 'portfolio', 'risk', 'planner', 'equity',
    'mutual-fund', 'quant', 'reconciliation', 'chief-analyst',
];

export const WORKFORCE_RUNTIME_TASK_STATES = [
    'queued', 'running', 'completed', 'cancelled', 'dead-letter',
];

export const WORKFORCE_COMMAND_CENTRE_DISCLOSURE =
    'Live local runtime: tasks, results, approvals and audit persist in the server-side '
    + 'store file and survive restart. Handlers are deterministic and local — no paid '
    + 'provider is called, no credential is accepted, no order is placed and no money '
    + 'moves. Paid and trade execution remain owner-gated off.';

const ACTION_CLASS_DETAIL = {
    read: 'Only class that needs no approval; the sole default grant.',
    write: 'Never granted by default; recorded approval required to run.',
    paid: 'Recorded approval may be noted, but execution is refused while paid AI is gated off.',
    trade: 'Recorded approval may be noted, but execution is refused while live trading is disabled.',
};

function taskCountsText(counts) {
    if (!counts) return '—';
    return WORKFORCE_RUNTIME_TASK_STATES
        .map((state) => `${state} ${counts[state] ?? 0}`)
        .join(' · ');
}

/**
 * Pure live view model over a server snapshot
 * `{ status, agents, tasks, results, approvals, audit }` as returned
 * by the workforce API. Missing snapshot parts render as labelled
 * unavailable rows, never as invented state.
 */
export function buildWorkforceLiveView(snapshot = {}) {
    const agents = Array.isArray(snapshot.agents) ? snapshot.agents : null;
    const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : null;
    const results = Array.isArray(snapshot.results) ? snapshot.results : null;
    const approvals = Array.isArray(snapshot.approvals) ? snapshot.approvals : null;
    const audit = Array.isArray(snapshot.audit) ? snapshot.audit : null;
    return {
        disclosure: WORKFORCE_COMMAND_CENTRE_DISCLOSURE,
        statusLine: snapshot.status
            ? `Persisted runtime · paid AI ${snapshot.status.paidAi} · live trading `
                + `${snapshot.status.liveTrading} · tasks ${taskCountsText(snapshot.status.taskCounts)}`
            : 'Workforce runtime status unavailable from the local server.',
        registry: (agents ?? WORKFORCE_ROLES.map((role) => ({
            ...role, handlerAvailable: WORKFORCE_SPECIALIST_IDS.includes(role.id), taskCounts: null,
        }))).map((agent) => ({
            id: agent.id,
            displayName: agent.displayName,
            description: agent.description,
            capabilities: [...agent.capabilities],
            defaultToolPermissions: agent.defaultToolPermissions
                .map((permission) => `${permission.tool} (${permission.access})`),
            handler: agent.handlerAvailable
                ? 'Deterministic handler available — submittable'
                : 'Registry only — no handler, cannot be submitted',
            taskCounts: taskCountsText(agent.taskCounts),
        })),
        tasks: (tasks ?? []).map((task) => ({
            id: task.id,
            specialist: task.specialist,
            title: task.title,
            actionClass: task.actionClass,
            state: task.state,
            attempts: `${task.attempts} (max retries ${task.maxRetries})`,
            updatedAt: task.updatedAt,
            detail: task.result
                ? `${task.result.status}: ${task.result.findings.join(' ')}`
                : (task.failureReason ?? task.cancelReason ?? ''),
            canRun: task.state === 'queued',
            canCancel: task.state === 'queued' || task.state === 'running',
            canApprove: WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES.includes(task.actionClass)
                && task.state === 'queued',
        })),
        tasksUnavailable: tasks === null,
        results: (results ?? []).map((entry) => ({
            taskId: entry.taskId,
            specialist: entry.specialist,
            title: entry.title,
            status: entry.result.status,
            findings: entry.result.findings.join(' '),
            missingData: entry.result.missingData.join(', ') || 'none',
            evidenceRefs: entry.result.evidenceRefs.join(', ') || 'none',
        })),
        approvals: (approvals ?? []).map((approval) => ({
            id: approval.id,
            taskId: approval.taskId,
            actionClass: approval.actionClass,
            approvedBy: approval.approvedBy,
            approvedAt: approval.approvedAt,
            note: approval.note ?? '',
        })),
        audit: (audit ?? []).map((entry) => ({
            seq: String(entry.seq),
            at: entry.at,
            type: entry.type,
            actor: entry.actor,
            taskId: entry.taskId ?? '',
            detail: entry.detail,
        })),
        permissions: WORKFORCE_ACTION_CLASSES.map((actionClass) => ({
            actionClass,
            approvalRequired: WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES.includes(actionClass),
            detail: ACTION_CLASS_DETAIL[actionClass],
        })),
    };
}

/** Pure view rows for a built financial context summary. */
export function buildWorkforceContextView(context) {
    if (!context) return null;
    return {
        summary: `${context.currency} · generated ${context.generatedAt} · workspace saved `
            + `${context.workspaceUpdatedAt ?? 'unknown'} · max age ${context.maxAgeDays} day(s) · `
            + `confidence ${context.confidence.scoreBps} bps (completeness `
            + `${context.confidence.completenessBps}, freshness ${context.confidence.freshnessBps})`,
        sections: context.sections.map((section) => ({
            kind: section.kind,
            itemCount: String(section.itemCount),
            asOf: section.asOf,
            state: section.empty ? 'asserted empty' : (section.stale ? 'stale' : 'fresh'),
        })),
        missingData: context.missingData.map((entry) => entry.section),
        provenance: context.provenance.map((entry) => ({
            evidenceId: entry.evidenceId,
            collection: entry.collection,
            source: entry.source,
            quality: entry.quality,
            effectiveDate: entry.effectiveDate ?? 'undated',
        })),
        provenanceNote: context.provenanceTruncated
            ? `Showing ${context.provenance.length} of ${context.provenanceTotal} provenance entries.`
            : `${context.provenanceTotal} provenance entries.`,
        warnings: context.warnings.map((warning) => `${warning.code}: ${warning.message}`),
        disclosure: context.disclosure,
    };
}

/** Pure view rows for deterministic workflow results. */
export function buildWorkforceWorkflowsView(workflows) {
    return (workflows ?? []).map((workflow) => ({
        kind: workflow.kind,
        status: workflow.status,
        summary: workflow.summary,
        missingData: workflow.missingData.join('; ') || 'none',
        findings: workflow.findings.map((finding) => finding.message).join(' ') || 'none',
    }));
}

/* ------------------------------------------------------------------ */
/* DOM mounting (textContent only; no HTML sinks)                      */
/* ------------------------------------------------------------------ */

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function note(text) {
    return el('p', 'form-note', text);
}

function table(caption, headers, rows) {
    const wrap = el('div', 'table-wrap');
    const tableEl = document.createElement('table');
    const captionEl = el('caption', 'sr-only', caption);
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const header of headers) {
        const th = el('th', '', header);
        th.scope = 'col';
        headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement('tbody');
    for (const row of rows) {
        const tr = document.createElement('tr');
        for (const cell of row) {
            const td = el('td', '', cell);
            td.style.whiteSpace = 'normal';
            td.style.overflowWrap = 'anywhere';
            tr.append(td);
        }
        tbody.append(tr);
    }
    tableEl.append(captionEl, thead, tbody);
    wrap.append(tableEl);
    return wrap;
}

async function workforceApi(path, options = {}) {
    const response = await fetch(path, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
        ...options,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(payload?.error ?? `Workforce API answered ${response.status}.`);
    }
    return payload;
}

function labelledField(labelText, control) {
    const label = el('label', 'field-label', labelText);
    label.append(control);
    return label;
}

function selectWith(id, values, selected) {
    const select = document.createElement('select');
    select.id = id;
    for (const value of values) {
        const option = el('option', '', value);
        option.value = value;
        if (value === selected) option.selected = true;
        select.append(option);
    }
    return select;
}

/**
 * Mount the live panel after the AI command centre (falling back to
 * Research) and a compact nav item after the AI command centre nav
 * item (falling back to Research). Idempotent; existing destinations
 * are untouched. Server state loads on mount and on refresh; context
 * and workflows build only on explicit request.
 */
export function mountWorkforceCommandCentre() {
    if (typeof document === 'undefined') return null;
    const existing = document.querySelector('#workforce-command-centre');
    if (existing) return existing;
    const anchor = document.querySelector('#ai-command-centre')
        ?? document.querySelector('#research');
    if (!anchor) return null;

    const section = el('section', 'panel');
    section.id = 'workforce-command-centre';
    section.setAttribute('aria-labelledby', 'workforce-command-centre-heading');
    section.style.marginTop = '17px';
    section.style.padding = '20px 21px';
    section.style.minWidth = '0';
    section.style.overflowWrap = 'anywhere';

    const header = el('div', 'panel-header');
    header.style.flexWrap = 'wrap';
    const titleWrap = document.createElement('div');
    titleWrap.append(el('p', 'eyebrow', 'AI WORKFORCE · PERSISTED LOCAL RUNTIME'));
    const heading = el('h2', '', 'AI workforce command centre');
    heading.id = 'workforce-command-centre-heading';
    titleWrap.append(heading);
    const tag = el('span', 'panel-tag', 'Loading workforce state…');
    tag.id = 'workforce-command-centre-status';
    tag.setAttribute('aria-live', 'polite');
    header.append(titleWrap, tag);

    const body = document.createElement('div');
    body.id = 'workforce-command-centre-body';
    body.setAttribute('aria-live', 'polite');

    // Submit controls.
    const controls = document.createElement('div');
    const specialistSelect = selectWith(
        'workforce-command-centre-specialist', WORKFORCE_SPECIALIST_IDS, 'data-quality',
    );
    const titleInput = document.createElement('input');
    titleInput.id = 'workforce-command-centre-title';
    titleInput.type = 'text';
    titleInput.maxLength = 200;
    titleInput.placeholder = 'Task title';
    const actionSelect = selectWith(
        'workforce-command-centre-action-class', WORKFORCE_ACTION_CLASSES, 'read',
    );
    const retriesSelect = selectWith(
        'workforce-command-centre-max-retries', ['0', '1', '2', '3', '4', '5'], '1',
    );
    const approvedByInput = document.createElement('input');
    approvedByInput.id = 'workforce-command-centre-approved-by';
    approvedByInput.type = 'text';
    approvedByInput.maxLength = 128;
    approvedByInput.placeholder = 'Approved by (for approval records)';
    const grid = el('div', 'field-grid');
    grid.append(
        labelledField('Specialist', specialistSelect),
        labelledField('Task title', titleInput),
        labelledField('Action class', actionSelect),
        labelledField('Max retries', retriesSelect),
        labelledField('Approved by', approvedByInput),
    );
    controls.append(grid);

    const actions = el('div', 'button-row');
    const submit = el('button', 'button button-primary button-small', 'Submit task');
    submit.type = 'button';
    submit.id = 'workforce-command-centre-submit';
    const runNext = el('button', 'button button-secondary button-small', 'Run next queued task');
    runNext.type = 'button';
    runNext.id = 'workforce-command-centre-run-next';
    const buildContext = el(
        'button', 'button button-secondary button-small', 'Build financial context',
    );
    buildContext.type = 'button';
    buildContext.id = 'workforce-command-centre-context';
    const runWorkflows = el(
        'button', 'button button-secondary button-small', 'Run deterministic workflows',
    );
    runWorkflows.type = 'button';
    runWorkflows.id = 'workforce-command-centre-workflows';
    const refresh = el(
        'button', 'button button-secondary button-small', 'Refresh workforce command centre',
    );
    refresh.type = 'button';
    refresh.id = 'workforce-command-centre-refresh';
    actions.append(submit, runNext, buildContext, runWorkflows, refresh);

    const contextBody = document.createElement('div');
    contextBody.id = 'workforce-command-centre-context-body';
    contextBody.setAttribute('aria-live', 'polite');

    section.append(header, controls, actions, body, contextBody);
    anchor.after(section);

    const navAnchor = document.querySelector('.nav-item[href="#ai-command-centre"]')
        ?? document.querySelector('.nav-item[href="#research"]');
    if (navAnchor && !document.querySelector('.nav-item[href="#workforce-command-centre"]')) {
        const link = el('a', 'nav-item');
        link.href = '#workforce-command-centre';
        const icon = el('span', 'nav-icon', '▦');
        link.append(icon, document.createTextNode(' AI workforce'));
        navAnchor.after(link);
    }

    const renderSnapshot = (snapshot, errorMessage) => {
        const view = buildWorkforceLiveView(snapshot);
        body.replaceChildren();
        body.append(note(view.disclosure));
        body.append(note(errorMessage ?? view.statusLine));
        tag.textContent = errorMessage
            ? 'Workforce runtime unavailable'
            : 'Persisted local runtime · paid AI gated off';

        body.append(el('h3', '', 'Specialist registry'));
        body.append(table(
            'AI workforce specialist registry',
            ['Role', 'Responsibility', 'Capabilities', 'Default tool permissions', 'Handler', 'Tasks'],
            view.registry.map((row) => [
                `${row.displayName} (${row.id})`,
                row.description,
                row.capabilities.join(', '),
                row.defaultToolPermissions.join(', '),
                row.handler,
                row.taskCounts,
            ]),
        ));

        body.append(el('h3', '', 'Tasks (persisted)'));
        if (view.tasksUnavailable) {
            body.append(note('Tasks unavailable from the local server.'));
        } else if (view.tasks.length === 0) {
            body.append(note('No tasks submitted yet.'));
        } else {
            body.append(table(
                'AI workforce tasks',
                ['Task', 'Specialist', 'Class', 'State', 'Attempts', 'Updated', 'Detail'],
                view.tasks.map((row) => [
                    `${row.title} (${row.id})`, row.specialist, row.actionClass,
                    row.state, row.attempts, row.updatedAt, row.detail,
                ]),
            ));
            const taskActions = el('div', 'button-row');
            for (const row of view.tasks) {
                if (row.canRun) {
                    const run = el('button', 'button button-secondary button-small', `Run ${row.id}`);
                    run.type = 'button';
                    run.addEventListener('click', () => act(async () => {
                        await workforceApi(
                            `/api/v1/workforce/tasks/${encodeURIComponent(row.id)}/run`,
                            { method: 'POST', body: JSON.stringify({}) },
                        );
                    }));
                    taskActions.append(run);
                }
                if (row.canApprove) {
                    const approve = el(
                        'button', 'button button-secondary button-small', `Record approval ${row.id}`,
                    );
                    approve.type = 'button';
                    approve.addEventListener('click', () => act(async () => {
                        await workforceApi(
                            `/api/v1/workforce/tasks/${encodeURIComponent(row.id)}/approvals`,
                            {
                                method: 'POST',
                                body: JSON.stringify({
                                    actionClass: row.actionClass,
                                    approvedBy: approvedByInput.value.trim(),
                                }),
                            },
                        );
                    }));
                    taskActions.append(approve);
                }
                if (row.canCancel) {
                    const cancel = el(
                        'button', 'button button-secondary button-small', `Cancel ${row.id}`,
                    );
                    cancel.type = 'button';
                    cancel.addEventListener('click', () => act(async () => {
                        await workforceApi(
                            `/api/v1/workforce/tasks/${encodeURIComponent(row.id)}/cancel`,
                            { method: 'POST', body: JSON.stringify({ reason: 'Cancelled by operator.' }) },
                        );
                    }));
                    taskActions.append(cancel);
                }
            }
            body.append(taskActions);
        }

        body.append(el('h3', '', 'Results'));
        body.append(view.results.length === 0
            ? note('No completed results yet.')
            : table(
                'AI workforce results',
                ['Task', 'Specialist', 'Status', 'Findings', 'Missing data', 'Evidence'],
                view.results.map((row) => [
                    `${row.title} (${row.taskId})`, row.specialist, row.status,
                    row.findings, row.missingData, row.evidenceRefs,
                ]),
            ));

        body.append(el('h3', '', 'Approvals'));
        body.append(view.approvals.length === 0
            ? note('No approvals recorded.')
            : table(
                'AI workforce approvals',
                ['Approval', 'Task', 'Class', 'Approved by', 'At', 'Note'],
                view.approvals.map((row) => [
                    row.id, row.taskId, row.actionClass, row.approvedBy, row.approvedAt, row.note,
                ]),
            ));

        body.append(el('h3', '', 'Permissions and approvals'));
        body.append(table(
            'AI workforce action classes and approval requirements',
            ['Action class', 'Recorded approval required', 'Rule'],
            view.permissions.map((row) => [
                row.actionClass,
                row.approvalRequired ? 'Yes — exact task and action class' : 'No',
                row.detail,
            ]),
        ));

        body.append(el('h3', '', 'Audit trail (append-only, persisted)'));
        body.append(view.audit.length === 0
            ? note('No audit entries yet.')
            : table(
                'AI workforce audit trail',
                ['Seq', 'At', 'Event', 'Actor', 'Task', 'Detail'],
                view.audit.map((row) => [
                    row.seq, row.at, row.type, row.actor, row.taskId, row.detail,
                ]),
            ));
    };

    const load = async () => {
        try {
            const [status, agents, tasks, results, approvals, audit] = await Promise.all([
                workforceApi('/api/v1/workforce/status'),
                workforceApi('/api/v1/workforce/agents'),
                workforceApi('/api/v1/workforce/tasks'),
                workforceApi('/api/v1/workforce/results'),
                workforceApi('/api/v1/workforce/approvals'),
                workforceApi('/api/v1/workforce/audit?limit=100'),
            ]);
            renderSnapshot({
                status, agents: agents.agents, tasks: tasks.tasks,
                results: results.results, approvals: approvals.approvals, audit: audit.audit,
            }, null);
        } catch (error) {
            renderSnapshot({}, `Workforce runtime unavailable: ${error.message}`);
        }
    };

    const act = async (operation) => {
        try {
            await operation();
        } catch (error) {
            tag.textContent = `Refused: ${error.message}`;
        }
        await load();
    };

    submit.addEventListener('click', () => act(async () => {
        await workforceApi('/api/v1/workforce/tasks', {
            method: 'POST',
            body: JSON.stringify({
                specialist: specialistSelect.value,
                title: titleInput.value.trim(),
                actionClass: actionSelect.value,
                maxRetries: Number(retriesSelect.value),
            }),
        });
        titleInput.value = '';
    }));
    runNext.addEventListener('click', () => act(async () => {
        const result = await workforceApi('/api/v1/workforce/tasks/run-next', {
            method: 'POST', body: JSON.stringify({}),
        });
        if (!result.task) tag.textContent = result.detail ?? 'No claimable queued task.';
    }));
    refresh.addEventListener('click', load);

    buildContext.addEventListener('click', async () => {
        contextBody.replaceChildren(note('Building financial context from the saved workspace payload…'));
        try {
            const view = buildWorkforceContextView(
                await workforceApi('/api/v1/workforce/context'),
            );
            contextBody.replaceChildren();
            contextBody.append(el('h3', '', 'Financial context (actual saved payload)'));
            contextBody.append(note(view.summary));
            contextBody.append(table(
                'Financial context sections',
                ['Section', 'Items', 'As of', 'State'],
                view.sections.map((row) => [row.kind, row.itemCount, row.asOf, row.state]),
            ));
            contextBody.append(note(
                `Missing sections: ${view.missingData.join(', ') || 'none'}. ${view.provenanceNote}`,
            ));
            contextBody.append(table(
                'Financial context provenance',
                ['Evidence', 'Collection', 'Source', 'Quality', 'Effective'],
                view.provenance.slice(0, 50).map((row) => [
                    row.evidenceId, row.collection, row.source, row.quality, row.effectiveDate,
                ]),
            ));
            for (const warning of view.warnings) contextBody.append(note(warning));
            contextBody.append(note(view.disclosure));
        } catch (error) {
            contextBody.replaceChildren(note(`Financial context unavailable: ${error.message}`));
        }
    });

    runWorkflows.addEventListener('click', async () => {
        contextBody.replaceChildren(note('Running deterministic financial workflows…'));
        try {
            const payload = await workforceApi('/api/v1/workforce/workflows');
            const rows = buildWorkforceWorkflowsView(payload.workflows);
            contextBody.replaceChildren();
            contextBody.append(el('h3', '', 'Deterministic financial workflows (no AI call)'));
            contextBody.append(table(
                'Deterministic financial workflows',
                ['Workflow', 'Status', 'Summary', 'Missing data', 'Findings'],
                rows.map((row) => [row.kind, row.status, row.summary, row.missingData, row.findings]),
            ));
        } catch (error) {
            contextBody.replaceChildren(note(`Workflows unavailable: ${error.message}`));
        }
    });

    load();
    return section;
}
