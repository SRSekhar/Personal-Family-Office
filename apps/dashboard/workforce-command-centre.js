/**
 * AI workforce command centre (Mission R, Day 9 slice C).
 *
 * Surfaces the Day 6 workforce registry / tasks / permissions / audit
 * concepts (`packages/ai/src/workforce.ts`) in the dashboard. The
 * fifteen specialist roles, their capabilities and their default
 * read-only tool permissions are mirrored exactly from that module.
 *
 * Honesty rules, mirroring Day 6:
 * - No workforce state (agents, tasks, approvals, executions, audit
 *   entries, costs) is persisted in the dashboard, so none is shown
 *   as live: every agent is labelled with its Day 6 default,
 *   disabled, and tasks/audit are labelled not recorded here rather
 *   than presented as an operating workforce.
 * - Default tool permissions are read-only. Write, paid and trade
 *   access is never granted by default and always requires a
 *   recorded approval for the exact task and action class.
 * - This screen enables no agent, starts no task, grants no
 *   permission, makes zero network calls, accepts no credential,
 *   places no order and moves no money. Paid providers remain gated
 *   off (see the AI command centre).
 *
 * The panel and its compact nav item are mounted by
 * `ai-explanation-workspace.js` after the AI command centre, so no
 * `index.html` / `app.js` wiring is needed and every existing
 * destination is preserved. Rendering uses textContent only.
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

export const WORKFORCE_COMMAND_CENTRE_DISCLOSURE =
    'Registry concept surface only: no workforce state is persisted in this dashboard, '
    + 'every agent starts disabled, and nothing here enables an agent, starts a task, '
    + 'grants a permission, calls a paid provider, places an order or moves money.';

const ACTION_CLASS_DETAIL = {
    read: 'Only class that needs no approval; the sole default grant.',
    write: 'Never granted by default; recorded approval required to start.',
    paid: 'Never granted by default; recorded approval required, and paid providers remain gated off.',
    trade: 'Never granted by default; recorded approval required, and live trading remains disabled.',
};

/**
 * Pure view model. There is deliberately no input: the dashboard
 * persists no workforce state, so the view can only state the Day 6
 * defaults and label live state as not recorded here.
 */
export function buildWorkforceCommandCentreView() {
    return {
        disclosure: WORKFORCE_COMMAND_CENTRE_DISCLOSURE,
        persistedState: 'none-recorded-in-dashboard',
        registry: WORKFORCE_ROLES.map((role) => ({
            id: role.id,
            displayName: role.displayName,
            description: role.description,
            capabilities: [...role.capabilities],
            defaultToolPermissions: role.defaultToolPermissions
                .map((permission) => `${permission.tool} (${permission.access})`),
            status: 'Disabled (Day 6 default; no dashboard state persisted)',
        })),
        agentStatuses: WORKFORCE_AGENT_STATUSES,
        tasks: WORKFORCE_TASK_STATES.map((state) => ({
            state,
            status: 'No persisted tasks recorded in this dashboard',
        })),
        permissions: WORKFORCE_ACTION_CLASSES.map((actionClass) => ({
            actionClass,
            approvalRequired: WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES.includes(actionClass),
            detail: ACTION_CLASS_DETAIL[actionClass],
        })),
        auditEventTypes: WORKFORCE_AUDIT_EVENT_TYPES,
        auditStatus: 'Append-only in Day 6 (no update or delete); no audit entries are persisted in this dashboard.',
        lifecycleNotes: [
            'Assignment requires an enabled agent that holds the task capability.',
            'A task cannot start until every dependency has completed.',
            'Retry limits are explicit at task creation; exhausting them ends the task failed.',
            'Emergency suspension halts the workforce (or one agent) and blocks running tasks.',
            'Costs are zero unless the caller supplies them; no price or token count is estimated.',
        ],
    };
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

function renderView(body, view) {
    body.replaceChildren();
    body.append(note(view.disclosure));

    body.append(el('h3', '', 'Specialist registry (all disabled by default)'));
    body.append(table(
        'AI workforce specialist registry',
        ['Role', 'Responsibility', 'Capabilities', 'Default tool permissions', 'Status'],
        view.registry.map((row) => [
            `${row.displayName} (${row.id})`,
            row.description,
            row.capabilities.join(', '),
            row.defaultToolPermissions.join(', '),
            row.status,
        ]),
    ));
    body.append(note(
        `Agent statuses in Day 6: ${view.agentStatuses.join(', ')}. Nothing runs until an `
        + 'operator explicitly enables an agent; this screen cannot enable one.',
    ));

    body.append(el('h3', '', 'Tasks by state'));
    body.append(table(
        'AI workforce tasks by state',
        ['Task state', 'Dashboard record'],
        view.tasks.map((row) => [row.state, row.status]),
    ));
    for (const lifecycleNote of view.lifecycleNotes) {
        body.append(note(lifecycleNote));
    }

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

    body.append(el('h3', '', 'Audit trail'));
    body.append(note(view.auditStatus));
    body.append(note(`Audit event types: ${view.auditEventTypes.join(', ')}.`));
}

/**
 * Mount the panel after the AI command centre (falling back to
 * Research) and a compact nav item after the AI command centre nav
 * item (falling back to Research). Idempotent; existing destinations
 * are untouched.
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
    titleWrap.append(el('p', 'eyebrow', 'AI WORKFORCE · DISABLED BY DEFAULT'));
    const heading = el('h2', '', 'AI workforce command centre');
    heading.id = 'workforce-command-centre-heading';
    titleWrap.append(heading);
    const tag = el('span', 'panel-tag', 'No live workforce state');
    tag.id = 'workforce-command-centre-status';
    tag.setAttribute('aria-live', 'polite');
    header.append(titleWrap, tag);

    const body = document.createElement('div');
    body.id = 'workforce-command-centre-body';
    body.setAttribute('aria-live', 'polite');

    const actions = el('div', 'button-row');
    const refresh = el(
        'button', 'button button-secondary button-small', 'Refresh workforce command centre',
    );
    refresh.type = 'button';
    refresh.id = 'workforce-command-centre-refresh';
    actions.append(refresh);

    section.append(header, body, actions);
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

    const render = () => {
        renderView(body, buildWorkforceCommandCentreView());
        tag.textContent = 'All agents disabled by default · no live state';
    };
    refresh.addEventListener('click', render);
    render();
    return section;
}
