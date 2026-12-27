/**
 * Broker statement reconciliation workspace (Mission 9, sequence 3):
 * server-persisted reconciliation runs and finding rows.
 *
 * The server is the authority: it runs the statement engine against
 * the SQLite workspace, persists each run (matched / unmatched /
 * mismatch / ambiguous / duplicate rows with expected-vs-actual
 * integer paise), appends the history entry, and generates
 * correction proposals from findings. This workspace only imports
 * normalized evidence into the browser mirror (saved to SQLite with
 * the workspace), renders persisted runs, and asks the server to
 * generate proposals. No matching rule is re-implemented here, and
 * running reconciliation never alters the ledger.
 *
 * Private-workspace only: controls are disabled in demo mode with a
 * clear notice, no fetch is made, and mirrors are hydrated from the
 * server so a stale browser copy cannot win at workspace save.
 */
import {
    investmentStatementReconciliationReportToCsv,
    validateInvestmentStatementEvidence,
} from './investment-statement-reconciliation.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, prioritizedRenderWindow,
    renderWindow, renderWindowDisclosure,
} from './render-window.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const EVIDENCE_KEY = 'pfo-os.investment-statement-evidence.v1';
const RUNS_NAMESPACE = 'pfo-os.ledger-reconciliation-runs.v1';
const PROPOSALS_NAMESPACE = 'pfo-ledger-correction-proposals-v1';
const HISTORY_NAMESPACE = 'pfo-os.ledger-reconciliation-history.v1';
const TRANSACTIONS_NAMESPACE = 'pfo-os.investment-transactions.v1';
const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: TRANSACTIONS_NAMESPACE,
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const $ = (selector) => document.querySelector(selector);

let lastKnownUpdatedAt = null;
let runs = [];
let proposals = [];
let latestRuns = [];
let rendering = false;

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function showError(message) {
    $('#investment-statement-error').textContent = message;
    $('#investment-statement-error').hidden = false;
}

function clearError() {
    $('#investment-statement-error').hidden = true;
}

function setStatus(message) {
    $('#investment-statement-status').textContent = message;
}

function checkedBy() {
    const name = $('#investment-statement-checked-by').value.trim();
    if (name === '') {
        throw new Error(
            'Enter your name in "Checked by" — every persisted run and generated proposal records who checked it.',
        );
    }
    return name;
}

async function api(path, options = {}) {
    const response = await fetch(path, {
        headers: {
            Accept: 'application/json',
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...options,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(
            result.error || `Statement reconciliation request failed (HTTP ${response.status}).`,
        );
    }
    if (result.updatedAt !== undefined) {
        lastKnownUpdatedAt = result.updatedAt;
        // Run/generate advance the SQLite workspace version; keep
        // app.js's save concurrency token in sync.
        window.dispatchEvent(new CustomEvent('pfo:database-updated', {
            detail: { updatedAt: result.updatedAt },
        }));
    }
    return result;
}

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        const parsed = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(parsed)) throw new Error('Saved ' + name + ' data is not a collection.');
        collections[name] = parsed;
    }
    return validateInvestmentLedgerCollections(collections);
}

function readEvidence(ledger) {
    collectionGuard.note(EVIDENCE_KEY);
    const evidence = sharedWorkspaceSnapshot().read(EVIDENCE_KEY, []);
    if (!Array.isArray(evidence)) {
        throw new Error('Saved investment statement evidence is not a collection.');
    }
    return validateInvestmentStatementEvidence({
        ...ledger,
        investmentStatementEvidence: evidence,
    });
}

function hydrateMirrors(state) {
    runs = Array.isArray(state.runs) ? state.runs : [];
    proposals = Array.isArray(state.proposals) ? state.proposals : [];
    localStorage.setItem(RUNS_NAMESPACE, JSON.stringify(runs));
    if (state.proposalLog) {
        localStorage.setItem(PROPOSALS_NAMESPACE, JSON.stringify(state.proposalLog));
    } else {
        localStorage.removeItem(PROPOSALS_NAMESPACE);
    }
}

async function refreshMirrorsFromServer() {
    const workspace = await api('/api/v1/workspace');
    const payload = workspace.payload ?? workspace;
    if (Array.isArray(payload.investmentTransactions)) {
        localStorage.setItem(TRANSACTIONS_NAMESPACE, JSON.stringify(payload.investmentTransactions));
    }
    if (Array.isArray(payload.ledgerReconciliationHistory)) {
        localStorage.setItem(HISTORY_NAMESPACE, JSON.stringify(payload.ledgerReconciliationHistory));
    }
    if (Array.isArray(payload.ledgerReconciliationRuns)) {
        localStorage.setItem(RUNS_NAMESPACE, JSON.stringify(payload.ledgerReconciliationRuns));
    }
    if (Array.isArray(payload.ledgerCorrectionProposals)) {
        if (payload.ledgerCorrectionProposals.length === 0) {
            localStorage.removeItem(PROPOSALS_NAMESPACE);
        } else {
            localStorage.setItem(
                PROPOSALS_NAMESPACE,
                JSON.stringify(payload.ledgerCorrectionProposals[0]),
            );
        }
    }
    if (workspace.updatedAt !== undefined) lastKnownUpdatedAt = workspace.updatedAt;
}

function downloadCsv(selectedRuns) {
    const report = {
        recordedAtCutoff: selectedRuns[0]?.recordedAtCutoff ?? new Date().toISOString(),
        reports: selectedRuns.map((run) => ({
            statementId: run.statementId,
            kind: run.kind,
            accountId: run.accountId,
            currency: run.currency,
            statementAsOf: run.statementAsOf,
            status: run.status,
            rows: run.rows,
        })),
        summary: { statementCount: selectedRuns.length, reconciled: 0, differences: 0, incomplete: 0 },
    };
    const csv = investmentStatementReconciliationReportToCsv(report);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pfo-investment-statement-reconciliation.csv';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderEvidence(evidence) {
    const body = $('#investment-statement-evidence-rows');
    body.replaceChildren();
    // Display window only (Wave J1), newest first; reconciliation
    // always runs over every imported statement.
    const evidenceWindow = renderWindow(
        evidence.slice().sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)),
        RENDER_WINDOW_LIMITS.rows, 'earliest');
    for (const item of evidenceWindow.visible) {
        const row = document.createElement('tr');
        for (const value of [
            item.kind,
            item.sourceName,
            item.statementReference ?? '—',
            item.accountId,
            item.statementAsOf,
            String(item.rows.length),
            item.recordedAt,
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        body.append(row);
    }
    appendRenderDisclosureRow(document, body, 7, renderWindowDisclosure(
        evidenceWindow, 'statements', 'older',
        'Reconciliation includes every imported statement; no evidence was deleted.'));
    if (!evidence.length) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 7;
        cell.textContent = 'No transaction or holdings statement evidence has been imported.';
        row.append(cell);
        body.append(row);
    }
}

function paiseLabel(value) {
    return value === undefined || value === null ? '—' : `${value} paise`;
}

function expectedLabel(row) {
    if (row.expectedPaise !== undefined) {
        const quantity =
            row.expectedQuantity === undefined ? '' : ` · qty ${row.expectedQuantity}`;
        const unit =
            row.expectedUnitPricePaise === undefined
                ? ''
                : ` · unit ${row.expectedUnitPricePaise} paise`;
        return paiseLabel(row.expectedPaise) + quantity + unit;
    }
    if (row.statementQuantity !== undefined) {
        return row.statementQuantity === null ? '—' : `qty ${row.statementQuantity}`;
    }
    return '—';
}

function actualLabel(row) {
    if (row.actualPaise !== undefined) {
        const quantity = row.actualQuantity === undefined ? '' : ` · qty ${row.actualQuantity}`;
        const unit =
            row.actualUnitPricePaise === undefined
                ? ''
                : ` · unit ${paiseLabel(row.actualUnitPricePaise)}`;
        return paiseLabel(row.actualPaise) + quantity + unit;
    }
    if (row.ledgerQuantity !== undefined) return `qty ${row.ledgerQuantity}`;
    return '—';
}

function proposalSourceReference(run, row) {
    const identity = row.sourceRowId
        ? `row:${row.sourceRowId}`
        : row.transactionId
          ? `transaction:${row.transactionId}`
          : `instrument:${row.instrumentId}`;
    return `run:${run.runId}:${identity}`;
}

async function generateProposal(run, row) {
    const body = {
        createdBy: checkedBy(),
        expectedUpdatedAt: lastKnownUpdatedAt,
        ...(row.sourceRowId ? { sourceRowId: row.sourceRowId } : {}),
        ...(!row.sourceRowId && row.transactionId ? { transactionId: row.transactionId } : {}),
        ...(!row.sourceRowId && !row.transactionId && row.instrumentId
            ? { instrumentId: row.instrumentId }
            : {}),
    };
    const saved = await api(
        `/api/v1/ledger/reconciliation/runs/${encodeURIComponent(run.runId)}/proposals`,
        { method: 'POST', body: JSON.stringify(body) },
    );
    await refreshMirrorsFromServer();
    await refreshState();
    renderRuns(latestRuns);
    announceWorkspaceUpdated(window, [EVIDENCE_KEY, RUNS_NAMESPACE, PROPOSALS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
    setStatus(
        saved.created
            ? `Correction proposal "${saved.proposal.proposalId}" generated (${saved.proposal.action}, ${saved.proposal.status}). Review, approve and apply it in Correction proposals — the ledger has not changed yet.`
            : `Correction proposal "${saved.proposal.proposalId}" already exists for this finding (${saved.proposal.status}); nothing was duplicated.`,
    );
}

function renderRuns(selectedRuns) {
    latestRuns = selectedRuns;
    const body = $('#investment-statement-result-rows');
    body.replaceChildren();
    const reconciled = selectedRuns.filter((run) => run.status === 'reconciled').length;
    const differences = selectedRuns.filter((run) => run.status === 'difference').length;
    const incomplete = selectedRuns.length - reconciled - differences;
    $('#investment-statement-result-summary').textContent =
        selectedRuns.length +
        ' statements · ' +
        reconciled +
        ' reconciled · ' +
        differences +
        ' with differences · ' +
        incomplete +
        ' incomplete';
    // Display window only (Wave J1): rows needing attention render
    // first (run order preserved) so a discrepancy can never hide
    // behind matched rows; the summary above and the CSV export
    // always cover every row. The proposal lookup is a Map built
    // once (first proposal per source reference wins, as the
    // previous per-row find behaved) — a find per row made a
    // 100k-row run quadratic.
    const proposalBySourceReference = new Map();
    for (const proposal of proposals) {
        if (!proposalBySourceReference.has(proposal.sourceReference)) {
            proposalBySourceReference.set(proposal.sourceReference, proposal);
        }
    }
    const resultWindow = prioritizedRenderWindow(
        selectedRuns.flatMap((run) => run.rows.map((rowData) => ({ run, rowData }))),
        RENDER_WINDOW_LIMITS.rows,
        ({ rowData }) => rowData.status !== 'matched');
    for (const { run, rowData } of resultWindow.visible) {
        {
            const row = document.createElement('tr');
            const values = [
                run.kind,
                run.statementId,
                rowData.sourceRowId ?? rowData.transactionId ?? '—',
                rowData.instrumentId ?? '—',
                expectedLabel(rowData),
                actualLabel(rowData),
                rowData.status,
                rowData.reason ??
                    (rowData.status === 'matched'
                        ? 'Matched — no attention needed.'
                        : 'Needs attention.'),
            ];
            for (const value of values) {
                const cell = document.createElement('td');
                cell.textContent = String(value);
                row.append(cell);
            }
            const action = document.createElement('td');
            if (rowData.status === 'matched') {
                action.textContent = '—';
            } else {
                const existing = proposalBySourceReference.get(proposalSourceReference(run, rowData));
                if (existing) {
                    action.textContent = `${existing.proposalId} (${existing.status}) `;
                }
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'button button-secondary button-small';
                button.textContent = existing ? 'Generate again' : 'Generate proposal';
                button.dataset.investmentStatementGenerate = run.runId;
                button.addEventListener('click', () => {
                    clearError();
                    generateProposal(run, rowData).catch((error) =>
                        showError(
                            error instanceof Error
                                ? error.message
                                : 'The correction proposal could not be generated.',
                        ),
                    );
                });
                action.append(button);
            }
            row.append(action);
            body.append(row);
        }
    }
    appendRenderDisclosureRow(document, body, 9, renderWindowDisclosure(
        resultWindow, 'reconciliation rows', 'further',
        resultWindow.omittedPriority + ' of the omitted row(s) need attention '
        + '(not matched); rows needing attention render first. The summary above '
        + 'and the CSV export include every row, and proposals can be generated '
        + 'for rendered rows — resolve or export to reach the rest.'));
    if (selectedRuns.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent =
            'No reconciliation run selected yet. Run reconciliation above, or inspect a persisted run below.';
        row.append(cell);
        body.append(row);
    }
    $('#investment-statement-result-panel').hidden = false;
    $('#investment-statement-export-csv').disabled = selectedRuns.length === 0;
}

function renderRunHistory() {
    const body = $('#investment-statement-run-rows');
    body.replaceChildren();
    const sorted = [...runs].sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    // Display window only (Wave J1): runs with unresolved findings
    // render first (newest first within each group); the summary
    // below always counts every persisted run.
    const historyWindow = prioritizedRenderWindow(
        sorted, RENDER_WINDOW_LIMITS.rows, (run) => run.status !== 'reconciled');
    for (const run of historyWindow.visible) {
        const row = document.createElement('tr');
        const attention = run.rows.length - run.counts.matched;
        for (const value of [
            run.runId,
            run.statementId,
            run.sourceName,
            run.checkedBy,
            run.generatedAt.slice(0, 19).replace('T', ' '),
            run.status,
            String(run.counts.matched),
            String(attention),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const action = document.createElement('td');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button button-secondary button-small';
        button.textContent = 'Inspect';
        button.dataset.investmentStatementInspect = run.runId;
        button.addEventListener('click', () => {
            clearError();
            renderRuns([run]);
            setStatus(
                `Persisted run "${run.runId}" for statement "${run.statementId}" (${run.status}): ${run.counts.matched} matched, ${run.rows.length - run.counts.matched} needing attention. Findings are inspectable above; generate a proposal from any non-matched row.`,
            );
        });
        action.append(button);
        row.append(action);
        body.append(row);
    }
    appendRenderDisclosureRow(document, body, 9, renderWindowDisclosure(
        historyWindow, 'persisted runs', 'further',
        historyWindow.omittedPriority + ' of the omitted run(s) have unresolved '
        + 'findings; unresolved runs render first and the summary below counts '
        + 'every run. No run was deleted.'));
    if (sorted.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent =
            'No persisted reconciliation runs yet. Import statement evidence, save the workspace to SQLite, then run reconciliation.';
        row.append(cell);
        body.append(row);
    }
    $('#investment-statement-runs-summary').textContent =
        sorted.length === 0
            ? 'No persisted reconciliation runs yet.'
            : `${sorted.length} persisted run(s) · ${sorted.filter((run) => run.status === 'reconciled').length} reconciled · ${sorted.filter((run) => run.status !== 'reconciled').length} with unresolved findings. Runs are retained as evidence and survive restart.`;
}

async function refreshState() {
    const state = await api('/api/v1/ledger/reconciliation');
    hydrateMirrors(state);
    renderRunHistory();
    return state;
}

async function render() {
    const panel = $('#investment-statement-reconciliation');
    if (!panel || rendering) return;
    rendering = true;
    try {
        const enabled = privateWorkspace();
        $('#investment-statement-demo-note').hidden = enabled;
        panel.querySelectorAll('input, textarea, button').forEach((control) => {
            control.disabled = !enabled;
        });
        if (!enabled) {
            clearError();
            $('#investment-statement-evidence-rows').replaceChildren();
            $('#investment-statement-run-rows').replaceChildren();
            $('#investment-statement-runs-summary').textContent = '';
            $('#investment-statement-result-panel').hidden = true;
            latestRuns = [];
            return;
        }
        const ledger = readLedger();
        const evidence = readEvidence(ledger).investmentStatementEvidence;
        renderEvidence(evidence);
        await refreshState();
        if (latestRuns.length > 0) {
            const refreshed = latestRuns
                .map((run) => runs.find((item) => item.runId === run.runId) ?? run)
                .filter(Boolean);
            renderRuns(refreshed);
        }
        clearError();
    } catch (error) {
        showError(
            (error instanceof Error ? error.message : 'Statement evidence could not be validated.') +
                ' Nothing was changed. If no workspace has been saved to SQLite yet, save it first from the overview.',
        );
    } finally {
        rendering = false;
    }
}

function initialize() {
    const panel = $('#investment-statement-reconciliation');
    if (!panel) return;
    const cutoff = $('#investment-statement-cutoff');
    cutoff.value = new Date().toISOString();
    $('#investment-statement-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Statement JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#investment-statement-json').value = await file.text();
        } catch {
            showError('The selected statement file could not be read.');
        }
    });
    $('#investment-statement-evidence-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error('Statement evidence is available only in the local private workspace.');
            }
            const ledger = readLedger();
            const current = readEvidence(ledger).investmentStatementEvidence;
            const parsed = JSON.parse($('#investment-statement-json').value);
            const incoming = Array.isArray(parsed) ? parsed : [parsed];
            if (incoming.length === 0) {
                throw new Error('Statement evidence JSON contains no documents; nothing was imported.');
            }
            const validated = validateInvestmentStatementEvidence({
                ...ledger,
                investmentStatementEvidence: [...current, ...incoming],
            }).investmentStatementEvidence;
            const previous = localStorage.getItem(EVIDENCE_KEY);
            try {
                collectionGuard.write(EVIDENCE_KEY, JSON.stringify(validated), 'Investment statement evidence');
            } catch (error) {
                try {
                    if (previous === null) localStorage.removeItem(EVIDENCE_KEY);
                    else localStorage.setItem(EVIDENCE_KEY, previous);
                } catch {
                    throw new Error(
                        'Statement evidence save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                        { cause: error },
                    );
                }
                throw error;
            }
            $('#investment-statement-json').value = '';
            $('#investment-statement-file').value = '';
            latestRuns = [];
            $('#investment-statement-result-panel').hidden = true;
            announceWorkspaceUpdated(window, [EVIDENCE_KEY, RUNS_NAMESPACE, PROPOSALS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
            setStatus(
                incoming.length +
                    ' statement evidence document(s) saved. Ledger transactions and positions were not changed. Save the workspace to SQLite, then run reconciliation.',
            );
        } catch (error) {
            showError(error instanceof Error ? error.message : 'Statement evidence import failed.');
        }
    });
    $('#investment-statement-run').addEventListener('click', async () => {
        try {
            if (!privateWorkspace()) {
                throw new Error('Reconciliation is available only in the local private workspace.');
            }
            clearError();
            const operator = checkedBy();
            const ledger = readLedger();
            const evidence = readEvidence(ledger).investmentStatementEvidence;
            if (evidence.length === 0) {
                throw new Error('Import statement evidence before running reconciliation.');
            }
            // The server reconciles against the saved SQLite ledger
            // and evidence. If the browser mirror holds records the
            // server does not, running now would silently reconcile
            // against stale data — fail closed and ask for a save.
            const workspace = await api('/api/v1/workspace');
            const serverPayload = workspace.payload ?? workspace;
            const mirrorAhead = [];
            for (const [collection, mirrorRecords] of [
                ['investmentAccounts', ledger.investmentAccounts],
                ['investmentInstruments', ledger.investmentInstruments],
                ['investmentTransactions', ledger.investmentTransactions],
                ['investmentStatementEvidence', evidence],
            ]) {
                const serverIds = new Set(
                    (Array.isArray(serverPayload[collection]) ? serverPayload[collection] : [])
                        .map((record) => record.id),
                );
                for (const record of mirrorRecords) {
                    if (!serverIds.has(record.id)) mirrorAhead.push(`${collection}:${record.id}`);
                }
            }
            if (mirrorAhead.length > 0) {
                throw new Error(
                    'The browser workspace has unsaved records the server does not (' +
                        mirrorAhead.join(', ') +
                        '). Save the workspace to SQLite first, then run reconciliation.',
                );
            }
            await refreshState();
            const selected = [];
            const failures = [];
            let created = 0;
            for (const statement of evidence) {
                // One statement that cannot run (e.g. a holdings
                // projection blocked by an unmodelled corporate
                // action) must not block the others: failures are
                // named explicitly below, successes still persist
                // and render.
                try {
                    const saved = await api('/api/v1/ledger/reconciliation/run', {
                        method: 'POST',
                        body: JSON.stringify({
                            statementId: statement.id,
                            checkedBy: operator,
                            recordedAtCutoff: cutoff.value,
                            expectedUpdatedAt: lastKnownUpdatedAt,
                        }),
                    });
                    selected.push(saved.run);
                    if (saved.created) created += 1;
                } catch (error) {
                    failures.push(
                        `Statement "${statement.id}" could not be reconciled: ` +
                            (error instanceof Error ? error.message : 'unknown error'),
                    );
                }
            }
            if (selected.length === 0) {
                throw new Error(failures.join(' '));
            }
            await refreshMirrorsFromServer();
            await refreshState();
            renderRuns(selected);
            window.dispatchEvent(
                new CustomEvent('pfo:reconciliation-run-completed', {
                    detail: {
                        runIds: selected.map((run) => run.runId),
                        report: {
                            recordedAtCutoff: cutoff.value,
                            reports: selected.map((run) => ({
                                statementId: run.statementId,
                                kind: run.kind,
                                accountId: run.accountId,
                                currency: run.currency,
                                statementAsOf: run.statementAsOf,
                                status: run.status,
                                rows: run.rows,
                            })),
                            summary: {
                                statementCount: selected.length,
                                reconciled: selected.filter((run) => run.status === 'reconciled')
                                    .length,
                                differences: selected.filter((run) => run.status === 'difference')
                                    .length,
                                incomplete: selected.filter(
                                    (run) =>
                                        run.status !== 'reconciled' && run.status !== 'difference',
                                ).length,
                            },
                        },
                    },
                }),
            );
            announceWorkspaceUpdated(window, [EVIDENCE_KEY, RUNS_NAMESPACE, PROPOSALS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
            setStatus(
                (created === 0
                    ? 'Reconciliation complete: identical evidence and ledger returned the existing persisted run(s); nothing was duplicated and the ledger was not changed.'
                    : `Reconciliation complete: ${created} new persisted run(s) recorded. Matched, unmatched and discrepant rows are inspectable above; generate a correction proposal from any row needing attention. The ledger was not changed.`) +
                    (failures.length === 0 ? '' : ' ' + failures.join(' ')),
            );
            if (failures.length > 0) showError(failures.join(' '));
        } catch (error) {
            showError(
                (error instanceof Error ? error.message : 'Statement reconciliation failed.') +
                    ' If the statement is not on the server yet, save the workspace to SQLite first, then run again.',
            );
        }
    });
    $('#investment-statement-refresh').addEventListener('click', () => {
        clearError();
        render().catch((error) =>
            showError(error instanceof Error ? error.message : 'Persisted runs could not be refreshed.'),
        );
    });
    $('#investment-statement-export-csv').addEventListener('click', () => {
        if (!privateWorkspace() || latestRuns.length === 0) return;
        try {
            downloadCsv(latestRuns);
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The reconciliation export failed.');
        }
    });
    onWorkspaceUpdated([
        ...Object.values(LEDGER_KEYS), EVIDENCE_KEY, RUNS_NAMESPACE,
        PROPOSALS_NAMESPACE, HISTORY_NAMESPACE,
    ], render);
    render();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else initialize();
