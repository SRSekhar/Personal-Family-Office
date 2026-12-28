/**
 * AI intelligence command centre (Mission R, Day 9 slice C).
 *
 * Surfaces the Day 5 context / evidence / confidence / missing-data
 * concepts (`packages/ai/src/financial-context.ts` and
 * `anomaly-report.ts`) using only data the dashboard already holds:
 * persisted AI research records (`ai-research-records.js`) and the
 * provider selection/gate state (`ai-provider-selection.js`).
 *
 * Honesty rules, mirroring Day 5:
 * - Nothing is invented. The live financial context is built on
 *   explicit request by the loopback workforce API from the actual
 *   saved workspace payload (closure slice A) with provenance and a
 *   numeric confidence score; until loaded — or when the server
 *   refuses, e.g. no workspace saved — the seven context sections
 *   are listed as missing data here and explanation confidence stays
 *   a labelled qualitative derivation, never a fabricated number.
 * - Facts, assumptions and estimates stay separate; an assumption or
 *   an estimated-freshness fact is never promoted to a fact.
 * - Paid providers remain gated/off and that is disclosed per
 *   provider. The only network call is the same-origin loopback
 *   workforce context/workflows API on explicit request; it accepts
 *   no credential, calls no paid provider, and hosted generation
 *   stays refused in the dashboard (see
 *   `ai-explanation-workspace.js`).
 * - Evidence is read only in the private workspace, matching the
 *   explanation screen. Corrupt stored records are reported and left
 *   untouched.
 *
 * The panel and its compact nav item are mounted by
 * `ai-explanation-workspace.js` (the existing AI screen module), so
 * no `index.html` / `app.js` wiring is needed and every existing
 * destination is preserved. Rendering uses textContent only.
 */
import {
    AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, readAiResearchRecords,
} from './ai-research-records.js';
import { aiProviderGateStatuses, readAiProviderSelection } from './ai-provider-selection.js';
import { onWorkspaceUpdated } from './workspace-snapshot.js';
import {
    buildWorkforceContextView, buildWorkforceWorkflowsView,
} from './workforce-command-centre.js';

/** Day 5 canonical context sections, in canonical order. */
export const AI_CONTEXT_SECTIONS = [
    { kind: 'assets', label: 'Assets', description: 'Recorded asset values with provenance.' },
    { kind: 'liabilities', label: 'Liabilities', description: 'Outstanding liabilities and due dates.' },
    { kind: 'investments', label: 'Investments', description: 'Invested amounts; current value only when actually known.' },
    { kind: 'transactions', label: 'Transactions', description: 'Dated signed money movements.' },
    { kind: 'cashflows', label: 'Cashflows', description: 'Period inflows/outflows, recurring flagged.' },
    { kind: 'goals', label: 'Goals', description: 'Targets, saved amounts and target dates.' },
    { kind: 'allocation', label: 'Allocation', description: 'Asset-class values; weights only when complete.' },
];

/** Day 5 evidence kinds. The three are never merged. */
export const AI_EVIDENCE_KINDS = [
    { kind: 'fact', label: 'Fact', description: 'Observed/recorded value cited to a provenance source.' },
    { kind: 'assumption', label: 'Assumption', description: 'Caller-declared premise; never promoted to a fact.' },
    { kind: 'estimate', label: 'Estimate', description: 'Derived approximation of a value not directly observed.' },
];

/** Day 5 provenance source kinds every context item must cite. */
export const AI_PROVENANCE_KINDS = [
    'ledger', 'import', 'statement', 'manual-entry', 'calculation', 'external-document',
];

/** Day 5 anomaly finding kinds and severities (concept surface). */
export const AI_ANOMALY_KINDS = [
    'amount-multiple-of-median', 'duplicate-amount-date', 'missing-category',
    'allocation-drift', 'concentration-breach',
];
export const AI_ANOMALY_SEVERITIES = ['low', 'medium', 'high'];

export const AI_COMMAND_CENTRE_DISCLOSURE =
    'Advisory only. Paid AI providers remain gated off in this dashboard: selection is not '
    + 'activation, hosted generation is refused, and the only network call is the same-origin '
    + 'loopback workforce context/workflows API on explicit request. No figure, confidence '
    + 'score or missing section is invented.';

function requireRecords(records) {
    if (!records || !Array.isArray(records.explanations) || !Array.isArray(records.recommendations)) {
        throw new Error('AI research records must provide explanations and recommendations arrays.');
    }
    return records;
}

function providerRows(selection) {
    return aiProviderGateStatuses(selection).map((status) => ({
        kind: status.kind,
        selected: status.selected ? 'Selected' : 'Not selected',
        access: status.hosted ? 'Hosted (paid)' : 'Local / loopback',
        gate: !status.hosted
            ? 'No paid activation'
            : status.paidActivationReady
                ? 'Gate recorded ready — dashboard generation still refuses hosted providers'
                : 'Paid activation off — gated',
        detail: status.detail,
    }));
}

function confidenceFor(latest, isPrivate) {
    if (!isPrivate) {
        return {
            label: 'Unavailable',
            detail: 'Switch to the private workspace to read persisted evidence. '
                + 'No confidence is shown for the sample workspace.',
        };
    }
    if (!latest) {
        return {
            label: 'Unavailable',
            detail: 'No persisted explanation exists yet, and no numeric Day 5 confidence '
                + 'score (completeness × freshness, in basis points) is shown until the live '
                + 'context is loaded below — none is invented.',
        };
    }
    const staleOrUnavailable = latest.facts
        .filter((fact) => fact.freshness === 'stale' || fact.freshness === 'unavailable').length;
    const label = latest.missingInformation.length > 0 || staleOrUnavailable > 0
        ? 'Limited'
        : latest.assumptions.length > 0
            ? 'Moderate (assumptions present)'
            : 'Evidence-backed';
    return {
        label,
        detail: `Qualitative label derived only from the latest persisted explanation: `
            + `${latest.citations.length} cited fact(s) of ${latest.facts.length} fact(s), `
            + `${latest.assumptions.length} assumption(s), `
            + `${latest.missingInformation.length} missing-information item(s), `
            + `${staleOrUnavailable} stale/unavailable fact(s). No numeric Day 5 confidence `
            + 'score is shown here; load the live context below for the computed score.',
    };
}

/**
 * Pure view model. `records` must already be parsed/validated
 * (`readAiResearchRecords`); `selection` is parsed again by the gate
 * status helper, which fails closed on unknown fields.
 */
export function buildAiCommandCentreView({ records, selection, isPrivate }) {
    requireRecords(records);
    const latest = isPrivate ? (records.explanations.at(-1) ?? null) : null;
    const contextSections = AI_CONTEXT_SECTIONS.map((section) => ({
        ...section,
        status: 'Missing — live context not loaded yet',
        detail: 'Load the live context below to build this section server-side from the '
            + 'actual saved workspace payload; until then it is missing data, never '
            + 'defaulted to zero or an estimate.',
    }));
    const missingData = [
        ...contextSections.map((section) => ({
            item: `Context section: ${section.label}`,
            source: 'Day 5 context (not persisted in dashboard)',
        })),
        ...(latest
            ? latest.missingInformation.map((item) => ({
                item,
                source: `Latest explanation ${latest.createdAt.slice(0, 10)}`,
            }))
            : []),
    ];
    return {
        disclosure: AI_COMMAND_CENTRE_DISCLOSURE,
        isPrivate: Boolean(isPrivate),
        providers: providerRows(selection),
        contextSections,
        evidenceKinds: AI_EVIDENCE_KINDS,
        provenanceKinds: AI_PROVENANCE_KINDS,
        anomalyKinds: AI_ANOMALY_KINDS,
        anomalySeverities: AI_ANOMALY_SEVERITIES,
        confidence: confidenceFor(latest, Boolean(isPrivate)),
        missingData,
        latestExplanation: latest
            ? {
                createdAt: latest.createdAt,
                portfolioLabel: latest.portfolioLabel,
                asOf: latest.asOf,
                providerKind: latest.providerKind,
                modelId: latest.modelId,
                promptVersion: latest.promptVersion,
                advisoryOnly: latest.advisoryOnly,
                facts: latest.facts.map((fact) => ({
                    label: fact.label,
                    displayValue: fact.displayValue,
                    evidenceLabel: fact.freshness === 'estimated'
                        ? 'Estimate (estimated freshness)'
                        : 'Fact',
                    freshness: fact.freshness,
                    sourceName: fact.sourceName,
                    asOf: fact.asOf,
                    cited: latest.citations.includes(fact.id),
                })),
                assumptions: latest.assumptions.map((assumption) => ({
                    evidenceLabel: 'Assumption',
                    text: assumption.text,
                    sourceName: assumption.sourceName,
                })),
                missingInformation: [...latest.missingInformation],
            }
            : null,
        explanationCount: isPrivate ? records.explanations.length : null,
        recommendations: isPrivate
            ? records.recommendations.map((record) => ({
                title: record.title,
                action: record.action,
                status: record.status,
                expiresAt: record.expiresAt,
                factCount: record.factIds.length,
                assumptionCount: record.assumptions.length,
                riskCount: record.risks.length,
                execution: record.execution,
            }))
            : [],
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

    body.append(el('h3', '', 'Provider gates (paid activation)'));
    body.append(table(
        'AI provider gate status',
        ['Provider', 'Selection', 'Access', 'Gate', 'Detail'],
        view.providers.map((row) => [row.kind, row.selected, row.access, row.gate, row.detail]),
    ));

    body.append(el('h3', '', 'Evidence confidence'));
    body.append(note(`Confidence: ${view.confidence.label}. ${view.confidence.detail}`));

    body.append(el('h3', '', 'Day 5 financial context sections'));
    body.append(table(
        'Day 5 financial context section coverage',
        ['Section', 'What it holds', 'Status', 'Why'],
        view.contextSections.map((row) => [row.label, row.description, row.status, row.detail]),
    ));
    body.append(note(
        'Evidence kinds stay separate: '
        + view.evidenceKinds.map((kind) => `${kind.label} — ${kind.description}`).join(' ')
        + ` Every context item must cite provenance (${view.provenanceKinds.join(', ')}); `
        + 'uncited or dangling figures reject the whole Day 5 build.',
    ));
    body.append(note(
        'Anomaly checks (Day 5, concept surface — no scan result is persisted in the '
        + `dashboard): kinds ${view.anomalyKinds.join(', ')}; severities `
        + `${view.anomalySeverities.join(', ')}. A check that cannot run reports missing `
        + 'data; absence of a finding is not evidence of absence.',
    ));

    body.append(el('h3', '', 'Latest persisted explanation evidence'));
    if (!view.isPrivate) {
        body.append(note('Switch to the private workspace to read persisted AI evidence.'));
    } else if (!view.latestExplanation) {
        body.append(note(
            'No explanation persisted yet. Generate one in Research; its cited facts, '
            + 'assumptions and missing information will appear here.',
        ));
    } else {
        const latest = view.latestExplanation;
        body.append(note(
            `${latest.portfolioLabel} · as of ${latest.asOf} · generated `
            + `${latest.createdAt.slice(0, 10)} · provider ${latest.providerKind} · model `
            + `${latest.modelId} · ${latest.promptVersion} · advisory only · `
            + `${view.explanationCount} persisted explanation(s)`,
        ));
        body.append(table(
            'Latest explanation facts with evidence labels',
            ['Evidence', 'Fact', 'Value', 'Freshness', 'Source', 'As of', 'Cited'],
            latest.facts.map((fact) => [
                fact.evidenceLabel, fact.label, fact.displayValue, fact.freshness,
                fact.sourceName, fact.asOf, fact.cited ? 'Cited' : 'Not cited',
            ]),
        ));
        if (latest.assumptions.length > 0) {
            body.append(table(
                'Latest explanation assumptions',
                ['Evidence', 'Assumption', 'Source'],
                latest.assumptions.map((row) => [row.evidenceLabel, row.text, row.sourceName]),
            ));
        } else {
            body.append(note('Assumptions: none recorded in the latest explanation.'));
        }
    }

    body.append(el('h3', '', 'Missing data'));
    body.append(table(
        'Missing AI context and explanation data',
        ['Missing item', 'Source'],
        view.missingData.map((row) => [row.item, row.source]),
    ));

    body.append(el('h3', '', 'Persisted recommendations (advisory only)'));
    if (!view.isPrivate) {
        body.append(note('Switch to the private workspace to read persisted recommendations.'));
    } else if (view.recommendations.length === 0) {
        body.append(note('No recommendations persisted yet. Nothing here executes.'));
    } else {
        body.append(table(
            'Persisted AI recommendations',
            ['Title', 'Action', 'Status', 'Expires', 'Facts', 'Assumptions', 'Risks', 'Execution'],
            view.recommendations.map((row) => [
                row.title, row.action, row.status, row.expiresAt.slice(0, 10),
                String(row.factCount), String(row.assumptionCount), String(row.riskCount),
                row.execution,
            ]),
        ));
    }
}

function isPrivateWorkspace() {
    return document.querySelector('#workspace-label')?.textContent.includes('PRIVATE') ?? false;
}

/**
 * Mount the panel after Research and a compact nav item after the
 * Research nav item. Idempotent; existing destinations are untouched.
 */
export function mountAiCommandCentre() {
    if (typeof document === 'undefined') return null;
    const existing = document.querySelector('#ai-command-centre');
    if (existing) return existing;
    const research = document.querySelector('#research');
    if (!research) return null;

    const section = el('section', 'panel');
    section.id = 'ai-command-centre';
    section.setAttribute('aria-labelledby', 'ai-command-centre-heading');
    section.style.marginTop = '17px';
    section.style.padding = '20px 21px';
    section.style.minWidth = '0';
    section.style.overflowWrap = 'anywhere';

    const header = el('div', 'panel-header');
    header.style.flexWrap = 'wrap';
    const titleWrap = document.createElement('div');
    titleWrap.append(el('p', 'eyebrow', 'AI INTELLIGENCE · EVIDENCE FIRST'));
    const heading = el('h2', '', 'AI command centre');
    heading.id = 'ai-command-centre-heading';
    titleWrap.append(heading);
    const tag = el('span', 'panel-tag', 'Paid providers gated off');
    tag.id = 'ai-command-centre-status';
    tag.setAttribute('aria-live', 'polite');
    header.append(titleWrap, tag);

    const body = document.createElement('div');
    body.id = 'ai-command-centre-body';
    body.setAttribute('aria-live', 'polite');

    const actions = el('div', 'button-row');
    const refresh = el('button', 'button button-secondary button-small', 'Refresh AI command centre');
    refresh.type = 'button';
    refresh.id = 'ai-command-centre-refresh';
    const loadLive = el(
        'button', 'button button-secondary button-small', 'Load live context and workflows',
    );
    loadLive.type = 'button';
    loadLive.id = 'ai-command-centre-load-live';
    actions.append(refresh, loadLive);

    const liveBody = document.createElement('div');
    liveBody.id = 'ai-command-centre-live-body';
    liveBody.setAttribute('aria-live', 'polite');
    liveBody.append(note(
        'Live financial context and deterministic workflows build server-side from the '
        + 'actual saved workspace payload on request; nothing is persisted or invented.',
    ));

    section.append(header, body, actions, liveBody);
    research.after(section);

    const researchNav = document.querySelector('.nav-item[href="#research"]');
    if (researchNav && !document.querySelector('.nav-item[href="#ai-command-centre"]')) {
        const link = el('a', 'nav-item');
        link.href = '#ai-command-centre';
        const icon = el('span', 'nav-icon', '▤');
        link.append(icon, document.createTextNode(' AI command centre'));
        researchNav.after(link);
    }

    const render = () => {
        try {
            const view = buildAiCommandCentreView({
                records: readAiResearchRecords(window.localStorage),
                selection: readAiProviderSelection(window.localStorage),
                isPrivate: isPrivateWorkspace(),
            });
            renderView(body, view);
            tag.textContent = view.isPrivate
                ? 'Private workspace · paid providers gated off'
                : 'Sample workspace · paid providers gated off';
        } catch (error) {
            body.replaceChildren(note(
                'Stored AI data is invalid and was left untouched: '
                + `${error instanceof Error ? error.message : 'unknown error'} `
                + AI_COMMAND_CENTRE_DISCLOSURE,
            ));
            tag.textContent = 'Stored AI data invalid — left untouched';
        }
    };
    refresh.addEventListener('click', render);
    loadLive.addEventListener('click', async () => {
        liveBody.replaceChildren(note('Building live context from the saved workspace payload…'));
        try {
            const response = await fetch('/api/v1/workforce/workflows', {
                credentials: 'same-origin',
                headers: { Accept: 'application/json' },
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                throw new Error(payload?.error ?? `Workforce API answered ${response.status}.`);
            }
            const contextView = buildWorkforceContextView(payload.context);
            const workflowRows = buildWorkforceWorkflowsView(payload.workflows);
            liveBody.replaceChildren();
            liveBody.append(el('h3', '', 'Live financial context (actual saved payload)'));
            liveBody.append(note(contextView.summary));
            liveBody.append(table(
                'Live financial context sections',
                ['Section', 'Items', 'As of', 'State'],
                contextView.sections.map((row) => [row.kind, row.itemCount, row.asOf, row.state]),
            ));
            liveBody.append(note(
                `Missing sections: ${contextView.missingData.join(', ') || 'none'}. `
                + contextView.provenanceNote,
            ));
            liveBody.append(table(
                'Live financial context provenance',
                ['Evidence', 'Collection', 'Source', 'Quality', 'Effective'],
                contextView.provenance.slice(0, 50).map((row) => [
                    row.evidenceId, row.collection, row.source, row.quality, row.effectiveDate,
                ]),
            ));
            for (const warning of contextView.warnings) liveBody.append(note(warning));
            liveBody.append(el('h3', '', 'Deterministic financial workflows (no AI call)'));
            liveBody.append(table(
                'Deterministic financial workflows',
                ['Workflow', 'Status', 'Summary', 'Missing data', 'Findings'],
                workflowRows.map((row) => [
                    row.kind, row.status, row.summary, row.missingData, row.findings,
                ]),
            ));
            liveBody.append(note(contextView.disclosure));
        } catch (error) {
            liveBody.replaceChildren(note(
                `Live context unavailable: ${error instanceof Error ? error.message : 'unknown error'}`,
            ));
        }
    });
    render();
    onWorkspaceUpdated([AI_RESEARCH_RECORDS_STORAGE_NAMESPACE], render);
    return section;
}
