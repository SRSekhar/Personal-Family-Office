import {
    approveLedgerCorrectionProposalData,
    extendLedgerCorrectionProposalLog,
    ledgerCorrectionProposalCandidateSummary,
    ledgerCorrectionProposalsToCsv,
    parseLedgerCorrectionProposalLogJson,
    rejectLedgerCorrectionProposalData,
    serializeLedgerCorrectionProposalLogData,
    withdrawLedgerCorrectionProposalData,
} from './ledger-correction-proposals.js';

// Browser-storage namespace for correction proposals (not a credential).
const PROPOSALS_NAMESPACE = 'pfo-ledger-correction-proposals-v1';
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function readStoredLog() {
    const raw = localStorage.getItem(PROPOSALS_NAMESPACE);
    if (raw === null) return null;
    return parseLedgerCorrectionProposalLogJson(raw);
}
function readStoredRaw() {
    return localStorage.getItem(PROPOSALS_NAMESPACE);
}
function saveStoredLog(log) {
    const previous = readStoredRaw();
    try {
        localStorage.setItem(PROPOSALS_NAMESPACE, serializeLedgerCorrectionProposalLogData(log));
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(PROPOSALS_NAMESPACE);
            else localStorage.setItem(PROPOSALS_NAMESPACE, previous);
        } catch {
            throw new Error(
                'Correction proposals save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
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
function renderProposals(log) {
    const body = $('#ledger-correction-proposals-rows');
    body.replaceChildren();
    if (log === null || log.proposals.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 7;
        cell.textContent = 'No correction proposals have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    const reviewer = $('#ledger-correction-proposals-reviewer')?.value.trim() ?? '';
    for (const proposal of log.proposals) {
        const row = document.createElement('tr');
        for (const value of [
            proposal.proposalId,
            proposal.sourceKind,
            proposal.action,
            proposal.status,
            proposal.reason,
            ledgerCorrectionProposalCandidateSummary(proposal),
            proposal.appliedTransactionId ?? '—',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        if (proposal.status === 'proposed' || proposal.status === 'approved') {
            for (const [label, transition] of [
                ['Approve', approveLedgerCorrectionProposalData],
                ['Reject', rejectLedgerCorrectionProposalData],
                ['Withdraw', withdrawLedgerCorrectionProposalData],
            ]) {
                if (label === 'Approve' && proposal.status !== 'proposed') continue;
                if (label === 'Reject' && proposal.status !== 'proposed') continue;
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'button button-secondary button-small';
                button.textContent = label;
                button.addEventListener('click', () => {
                    try {
                        if (reviewer === '') {
                            showError(
                                'Enter your name in “Reviewed by” before approving, rejecting or withdrawing a proposal.',
                            );
                            return;
                        }
                        const updated = transition(
                            readStoredLog(),
                            proposal.proposalId,
                            reviewer,
                            new Date().toISOString(),
                        );
                        saveStoredLog(updated);
                        window.dispatchEvent(new Event('pfo:workspace-updated'));
                        render();
                        $('#ledger-correction-proposals-status').textContent =
                            `Proposal "${proposal.proposalId}" ${updated.proposals.find((item) => item.proposalId === proposal.proposalId).status}. No ledger record was changed.`;
                    } catch (error) {
                        showError(
                            error instanceof Error ? error.message : 'The proposal review failed.',
                        );
                    }
                });
                actions.append(button);
            }
        } else {
            actions.textContent = '—';
        }
        row.append(actions);
        body.append(row);
    }
}
function render() {
    const panel = $('#ledger-correction-proposals');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#ledger-correction-proposals-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#ledger-correction-proposals-error').hidden = true;
        $('#ledger-correction-proposals-summary').textContent = '';
        renderProposals(null);
        return;
    }
    try {
        const log = readStoredLog();
        if (log === null) {
            $('#ledger-correction-proposals-summary').textContent =
                'No correction proposals are stored in this workspace yet.';
        } else {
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
                ' withdrawn';
        }
        renderProposals(log);
        $('#ledger-correction-proposals-error').hidden = true;
    } catch (error) {
        $('#ledger-correction-proposals-error').textContent =
            'The stored correction proposals failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored correction proposals could not be validated.') +
            ' Nothing was changed or deleted. Restore the log from a backup; the stored text can still be downloaded below for recovery.';
        $('#ledger-correction-proposals-error').hidden = false;
        $('#ledger-correction-proposals-summary').textContent = '';
        renderProposals(null);
    }
    const hasStored = readStoredRaw() !== null;
    $('#ledger-correction-proposals-export-json').disabled = !enabled || !hasStored;
    $('#ledger-correction-proposals-export-csv').disabled = !enabled || !hasStored;
    $('#ledger-correction-proposals-download-raw').disabled = !enabled || !hasStored;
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
    $('#ledger-correction-proposals-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Correction proposals are available only in the local private workspace.',
                );
            }
            const incoming = parseLedgerCorrectionProposalLogJson(
                $('#ledger-correction-proposals-json').value,
            );
            const stored = readStoredLog();
            const merged = extendLedgerCorrectionProposalLog(stored, incoming);
            const added = merged.proposals.length - (stored === null ? 0 : stored.proposals.length);
            saveStoredLog(merged);
            $('#ledger-correction-proposals-json').value = '';
            $('#ledger-correction-proposals-file').value = '';
            window.dispatchEvent(new Event('pfo:workspace-updated'));
            render();
            $('#ledger-correction-proposals-status').textContent =
                added === 0
                    ? 'The pasted log matches the stored log; nothing new was recorded.'
                    : added + ' new correction proposal(s) recorded. No ledger record was changed.';
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Correction proposals import failed.',
            );
        }
    });
    $('#ledger-correction-proposals-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const log = readStoredLog();
            if (log === null) return;
            download(
                'pfo-ledger-correction-proposals.json',
                serializeLedgerCorrectionProposalLogData(log),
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
            if (!privateWorkspace()) return;
            const log = readStoredLog();
            if (log === null) return;
            download(
                'pfo-ledger-correction-proposals.csv',
                ledgerCorrectionProposalsToCsv(log),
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
    window.addEventListener('pfo:workspace-updated', () => {
        render();
    });
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
