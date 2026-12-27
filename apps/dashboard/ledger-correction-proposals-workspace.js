/**
 * Correction proposals workspace (Mission 9, sequence 3):
 * server-backed review and apply for ledger correction proposals.
 *
 * The server is the authority for every transition: approve /
 * reject / withdraw record the reviewer in the proposal's
 * append-only history, and apply commits an approved
 * add-transaction candidate through the ledger import gate after
 * the stale-proposal guard, saving the new transaction and the
 * applied proposal atomically. This workspace renders the stored
 * log the server returns (why, what changes if approved, basis,
 * history, status), collects the reviewer identity, and never
 * re-implements a lifecycle or duplicate rule client-side.
 * Importing an externally produced log goes through the server
 * extend rule; export uses the dashboard mirror serializers.
 *
 * Private-workspace only: controls are disabled in demo mode with
 * a clear notice and no fetch is made. Mirrors are hydrated from
 * the server on load and after every mutation.
 */
import {
    ledgerCorrectionProposalCandidateSummary,
    ledgerCorrectionProposalsToCsv,
    parseLedgerCorrectionProposalLogJson,
    serializeLedgerCorrectionProposalLogData,
} from './ledger-correction-proposals.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, prioritizedRenderWindow,
    renderWindowDisclosure,
} from './render-window.js';

const PROPOSALS_NAMESPACE = 'pfo-ledger-correction-proposals-v1';
const RUNS_NAMESPACE = 'pfo-os.ledger-reconciliation-runs.v1';
const HISTORY_NAMESPACE = 'pfo-os.ledger-reconciliation-history.v1';
const TRANSACTIONS_NAMESPACE = 'pfo-os.investment-transactions.v1';
const $ = (selector) => document.querySelector(selector);

let lastKnownUpdatedAt = null;
let proposalLog = null;
let rendering = false;

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredRaw() {
    return localStorage.getItem(PROPOSALS_NAMESPACE);
}

function download(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showError(message) {
    $('#ledger-correction-proposals-error').textContent = message;
    $('#ledger-correction-proposals-error').hidden = false;
}

function clearError() {
    $('#ledger-correction-proposals-error').hidden = true;
}

function setStatus(message) {
    $('#ledger-correction-proposals-status').textContent = message;
}

function reviewerName() {
    const name = $('#ledger-correction-proposals-reviewer').value.trim();
    if (name === '') {
        throw new Error(
            'Enter your name in "Reviewed / applied by" before approving, rejecting, withdrawing or applying a proposal.',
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
            result.error || `Correction proposal request failed (HTTP ${response.status}).`,
        );
    }
    if (result.updatedAt !== undefined) {
        lastKnownUpdatedAt = result.updatedAt;
        // Approve/reject/withdraw/apply advance the SQLite workspace
        // version; keep app.js's save concurrency token in sync.
        window.dispatchEvent(new CustomEvent('pfo:database-updated', {
            detail: { updatedAt: result.updatedAt },
        }));
    }
    return result;
}

function hydrateMirror(log) {
    proposalLog = log;
    if (log) localStorage.setItem(PROPOSALS_NAMESPACE, JSON.stringify(log));
    else localStorage.removeItem(PROPOSALS_NAMESPACE);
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
        hydrateMirror(
            payload.ledgerCorrectionProposals.length === 0
                ? null
                : payload.ledgerCorrectionProposals[0],
        );
    }
    if (workspace.updatedAt !== undefined) lastKnownUpdatedAt = workspace.updatedAt;
}

async function refresh() {
    const state = await api('/api/v1/ledger/correction-proposals');
    hydrateMirror(state.proposalLog ?? null);
    renderProposals();
}

function whatChanges(proposal) {
    if (proposal.action === 'flag-for-review') {
        return 'Flag for review only — applying is impossible; resolve the finding by hand, then re-run reconciliation. No ledger record changes.';
    }
    const candidate = proposal.candidate;
    return (
        ledgerCorrectionProposalCandidateSummary(proposal) +
        ` · account ${candidate.accountId} · date ${candidate.date.slice(0, 10)}` +
        (candidate.externalReference ? ` · reference ${candidate.externalReference}` : '') +
        ` · new transaction ${candidate.id}. Approving alone changes nothing; applying appends exactly this transaction through the import gate.`
    );
}

function historyLabel(proposal) {
    return proposal.history
        .map(
            (entry) =>
                `${entry.action} by ${entry.by} at ${entry.at.slice(0, 19).replace('T', ' ')}` +
                (entry.note ? ` (${entry.note})` : ''),
        )
        .join(' · ');
}

async function transition(proposal, action) {
    const by = reviewerName();
    const saved = await api(
        `/api/v1/ledger/correction-proposals/${encodeURIComponent(proposal.proposalId)}/${action}`,
        {
            method: 'POST',
            body: JSON.stringify({ by, expectedUpdatedAt: lastKnownUpdatedAt }),
        },
    );
    await refreshMirrorsFromServer();
    await refresh();
    announceWorkspaceUpdated(window, [PROPOSALS_NAMESPACE, RUNS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
    setStatus(
        `Proposal "${proposal.proposalId}" ${saved.proposal.status} by ${by}. No ledger record was changed.` +
            (saved.proposal.status === 'approved' && saved.proposal.action === 'add-transaction'
                ? ' Apply it explicitly to append the candidate transaction.'
                : ''),
    );
}

async function applyProposal(proposal) {
    const appliedBy = reviewerName();
    const body = {
        appliedBy,
        expectedUpdatedAt: lastKnownUpdatedAt,
        ...($('#ledger-correction-proposals-allow-suspected').checked
            ? { allowSuspectedDuplicates: true, reviewedBy: appliedBy }
            : {}),
    };
    const saved = await api(
        `/api/v1/ledger/correction-proposals/${encodeURIComponent(proposal.proposalId)}/apply`,
        { method: 'POST', body: JSON.stringify(body) },
    );
    await refreshMirrorsFromServer();
    await refresh();
    announceWorkspaceUpdated(window, [PROPOSALS_NAMESPACE, RUNS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
    setStatus(
        `Proposal "${proposal.proposalId}" applied by ${appliedBy}: transaction "${saved.appliedTransactionId}" appended through the import gate. Original history is preserved. Re-run reconciliation in Statement reconciliation to see the finding resolved.`,
    );
}

function renderProposals() {
    const log = proposalLog;
    const body = $('#ledger-correction-proposals-rows');
    body.replaceChildren();
    if (log === null || log.proposals.length === 0) {
        $('#ledger-correction-proposals-summary').textContent =
            'No correction proposals are stored in this workspace yet. Generate one from a finding in Statement reconciliation, or import a proposals log above.';
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent = 'No correction proposals have been recorded yet.';
        row.append(cell);
        body.append(row);
    } else {
        const unresolved = log.proposedCount + log.approvedCount;
        $('#ledger-correction-proposals-summary').textContent =
            log.proposalCount +
            ' proposals · ' +
            log.proposedCount +
            ' proposed · ' +
            log.approvedCount +
            ' approved · ' +
            log.appliedCount +
            ' applied · ' +
            log.rejectedCount +
            ' rejected · ' +
            log.withdrawnCount +
            ' withdrawn · ' +
            unresolved +
            ' unresolved';
        // Display window only (Wave J1): unresolved proposals
        // render first in log order so a cap can never hide work
        // still to decide behind settled proposals; resolving the
        // visible ones reveals the next. Counts above and exports
        // always cover every proposal.
        const proposalWindow = prioritizedRenderWindow(
            log.proposals, RENDER_WINDOW_LIMITS.rows,
            (proposal) => proposal.status === 'proposed' || proposal.status === 'approved');
        for (const proposal of proposalWindow.visible) {
            const row = document.createElement('tr');
            for (const value of [
                proposal.proposalId,
                `${proposal.sourceKind} · ${proposal.sourceReference}`,
                proposal.action,
                proposal.status,
                proposal.reason,
                whatChanges(proposal),
                proposal.appliedTransactionId ??
                    proposal.basisTransactionId ??
                    '—',
                historyLabel(proposal),
            ]) {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.append(cell);
            }
            const actions = document.createElement('td');
            const buttons = [];
            if (proposal.status === 'proposed') {
                buttons.push(['Approve', () => transition(proposal, 'approve')]);
                buttons.push(['Reject', () => transition(proposal, 'reject')]);
                buttons.push(['Withdraw', () => transition(proposal, 'withdraw')]);
            } else if (proposal.status === 'approved') {
                if (proposal.action === 'add-transaction') {
                    buttons.push(['Apply', () => applyProposal(proposal)]);
                }
                buttons.push(['Withdraw', () => transition(proposal, 'withdraw')]);
            }
            if (buttons.length === 0) {
                actions.textContent =
                    proposal.status === 'applied'
                        ? 'Applied — re-run reconciliation to confirm resolution.'
                        : '—';
            }
            for (const [label, handler] of buttons) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'button button-secondary button-small';
                button.textContent = label;
                button.dataset.ledgerCorrectionProposalAction = label.toLowerCase();
                button.dataset.ledgerCorrectionProposalId = proposal.proposalId;
                button.addEventListener('click', () => {
                    clearError();
                    handler().catch((error) =>
                        showError(
                            error instanceof Error
                                ? error.message
                                : 'The proposal action failed. Nothing was changed.',
                        ),
                    );
                });
                actions.append(button);
            }
            row.append(actions);
            body.append(row);
        }
        appendRenderDisclosureRow(document, body, 9, renderWindowDisclosure(
            proposalWindow, 'proposals', 'further',
            proposalWindow.omittedPriority + ' of the omitted proposal(s) are still '
            + 'unresolved; unresolved proposals render first and resolving them '
            + 'reveals the next ones. Counts above and exports include every '
            + 'proposal; no proposal was changed.'));
    }
    const hasStored = readStoredRaw() !== null;
    const enabled = privateWorkspace();
    $('#ledger-correction-proposals-export-json').disabled = !enabled || !hasStored;
    $('#ledger-correction-proposals-export-csv').disabled = !enabled || !hasStored;
    $('#ledger-correction-proposals-download-raw').disabled = !enabled || !hasStored;
}

async function render() {
    const panel = $('#ledger-correction-proposals');
    if (!panel || rendering) return;
    rendering = true;
    try {
        const enabled = privateWorkspace();
        $('#ledger-correction-proposals-demo-note').hidden = enabled;
        panel.querySelectorAll('input, textarea, button').forEach((control) => {
            control.disabled = !enabled;
        });
        if (!enabled) {
            clearError();
            $('#ledger-correction-proposals-summary').textContent = '';
            proposalLog = null;
            renderProposals();
            $('#ledger-correction-proposals-summary').textContent = '';
            return;
        }
        await refresh();
        clearError();
    } catch (error) {
        showError(
            'Correction proposals could not be loaded: ' +
                (error instanceof Error ? error.message : String(error)) +
                ' Nothing was changed or deleted. If no workspace has been saved to SQLite yet, save it first from the overview; the stored text can still be downloaded below for recovery.',
        );
        renderProposals();
    } finally {
        rendering = false;
    }
}

function initialize() {
    const panel = $('#ledger-correction-proposals');
    if (!panel) return;
    $('#ledger-correction-proposals-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Correction proposals JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#ledger-correction-proposals-json').value = await file.text();
        } catch {
            showError('The selected correction proposals file could not be read.');
        }
    });
    $('#ledger-correction-proposals-import-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Correction proposals are available only in the local private workspace.',
                );
            }
            clearError();
            const incoming = parseLedgerCorrectionProposalLogJson(
                $('#ledger-correction-proposals-json').value,
            );
            await refresh();
            const saved = await api('/api/v1/ledger/correction-proposals/import', {
                method: 'POST',
                body: JSON.stringify({ log: incoming, expectedUpdatedAt: lastKnownUpdatedAt }),
            });
            hydrateMirror(saved.proposalLog);
            await refreshMirrorsFromServer();
            await refresh();
            $('#ledger-correction-proposals-json').value = '';
            $('#ledger-correction-proposals-file').value = '';
            announceWorkspaceUpdated(window, [PROPOSALS_NAMESPACE, RUNS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE]);
            setStatus(
                saved.added === 0
                    ? 'The pasted log matches the stored log; nothing new was recorded.'
                    : saved.added +
                          ' new correction proposal(s) recorded. No ledger record was changed.',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Correction proposals import failed.',
            );
        }
    });
    $('#ledger-correction-proposals-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace() || proposalLog === null) return;
            download(
                'pfo-ledger-correction-proposals.json',
                serializeLedgerCorrectionProposalLogData(proposalLog),
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The correction proposals export failed.',
            );
        }
    });
    $('#ledger-correction-proposals-export-csv').addEventListener('click', () => {
        try {
            if (!privateWorkspace() || proposalLog === null) return;
            download(
                'pfo-ledger-correction-proposals.csv',
                ledgerCorrectionProposalsToCsv(proposalLog),
                'text/csv;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The correction proposals export failed.',
            );
        }
    });
    $('#ledger-correction-proposals-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download('pfo-ledger-correction-proposals.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated(
        [PROPOSALS_NAMESPACE, RUNS_NAMESPACE, HISTORY_NAMESPACE, TRANSACTIONS_NAMESPACE],
        render);
    render();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else initialize();
