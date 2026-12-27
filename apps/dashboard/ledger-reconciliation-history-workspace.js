/**
 * Reconciliation history workspace (Mission 8): dashboard UI for the
 * append-only reconciliation-history log.
 *
 * The history is stored as an item array under
 * `pfo-os.ledger-reconciliation-history.v1` (Mission 8 v15 contract:
 * the payload stores item arrays, exactly like the other collections;
 * the model collection envelope is never stored). Each entry records
 * one reconciliation run — its kind, as-of date, source, outcome and
 * counts — with a SHA-256 digest of the canonical report text, so a
 * recorded run can be matched exactly to the report it came from.
 * Exact duplicates (same digest + source + as-of) are refused and
 * entries are never deleted, pruned or expired.
 *
 * The digest is computed here with Web Crypto (`crypto.subtle`,
 * available on secure contexts including loopback); a browser without
 * it refuses to record a run rather than recording one with a fake
 * digest. The server computes the same digest for its own route.
 *
 * Runs can be recorded two ways: from the statement workspace, which
 * dispatches `pfo:reconciliation-run-completed` after a run (the
 * "Record latest run" panel records one entry per statement in that
 * run), or manually, by pasting a report text with its counts.
 *
 * Validation lives in the dashboard mirror
 * (`ledger-reconciliation-history.js`, Agent A's canonical mirror);
 * this module only builds entries (digest + counts) and renders them.
 *
 * Private-workspace only, following the correction-proposals
 * workspace pattern: controls are disabled in demo mode, saves roll
 * back on failure, and every change re-renders on
 * `pfo:workspace-updated`.
 */
import { validateLedgerReconciliationHistory } from './ledger-reconciliation-history.js';
import { investmentStatementReconciliationReportToCsv } from './investment-statement-reconciliation.js';
import {
    createLedgerReconciliationHistoryEntry,
    reconciliationRunCountsFromStatementReport,
} from './ledger-review-operations.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const HISTORY_KEY = 'pfo-os.ledger-reconciliation-history.v1';
const EVIDENCE_KEY = 'pfo-os.investment-statement-evidence.v1';
const $ = (selector) => document.querySelector(selector);
let latestRun = null;
let latestRunIds = [];

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredEntries() {
    collectionGuard.note(HISTORY_KEY);
    return validateLedgerReconciliationHistory({
        ledgerReconciliationHistory: sharedWorkspaceSnapshot().read(HISTORY_KEY, []),
    }).ledgerReconciliationHistory;
}

function readStoredRaw() {
    return localStorage.getItem(HISTORY_KEY);
}

function saveStoredEntries(entries) {
    const validated = validateLedgerReconciliationHistory({
        ledgerReconciliationHistory: entries,
    });
    const previous = readStoredRaw();
    try {
        collectionGuard.write(
            HISTORY_KEY,
            JSON.stringify(validated.ledgerReconciliationHistory),
            'Ledger reconciliation history',
        );
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(HISTORY_KEY);
            else localStorage.setItem(HISTORY_KEY, previous);
        } catch {
            throw new Error(
                'Reconciliation history save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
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
    $('#ledger-reconciliation-history-error').textContent = message;
    $('#ledger-reconciliation-history-error').hidden = false;
}

function sourceNameForStatement(statementId) {
    try {
        if (localStorage.getItem(EVIDENCE_KEY) === null) return statementId;
        const evidence = sharedWorkspaceSnapshot().read(EVIDENCE_KEY, []);
        if (!Array.isArray(evidence)) return statementId;
        const found = evidence.find((item) => item.id === statementId);
        return found?.sourceName ?? statementId;
    } catch {
        return statementId;
    }
}

function renderHistory(entries) {
    const body = $('#ledger-reconciliation-history-rows');
    body.replaceChildren();
    if (entries.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent = 'No reconciliation runs have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    for (const entry of [...entries].sort((a, b) =>
        b.generatedAt.localeCompare(a.generatedAt))) {
        const row = document.createElement('tr');
        for (const value of [
            entry.entryId,
            entry.reportKind,
            entry.asOf.slice(0, 10),
            entry.generatedAt.slice(0, 19).replace('T', ' '),
            entry.sourceName,
            entry.status,
            `${entry.findingCount} (${entry.mismatchCount} mismatch · ${entry.unmatchedCount} unmatched · ${entry.ambiguousCount} ambiguous)`,
            `${entry.transactionCount} rows`,
            entry.reportDigest.slice(0, 12) + '…',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        body.append(row);
    }
}

function renderLatestRun() {
    const panel = $('#ledger-reconciliation-history-latest-run');
    const button = $('#ledger-reconciliation-history-record-latest-run');
    if (latestRun === null) {
        panel.textContent =
            'No reconciliation run has completed in this session yet. Run a statement reconciliation first, or record a run manually below.';
        button.disabled = true;
        return;
    }
    const statementCount = latestRun.reports.length;
    panel.textContent =
        `Latest run: ${statementCount} statement(s) · ${latestRun.summary.reconciled} reconciled · ${latestRun.summary.differences} with differences · ${latestRun.summary.incomplete} incomplete · cutoff ${latestRun.recordedAtCutoff.slice(0, 10)}. ` +
        'Server-persisted runs are already recorded in this history; recording again adds nothing for them. A statement already recorded is refused as a duplicate.';
    button.disabled = !privateWorkspace();
}

async function recordLatestRun() {
    if (latestRun === null) return;
    const now = new Date().toISOString();
    const entries = readStoredEntries();
    let recorded = 0;
    let skipped = 0;
    for (const [index, statement] of latestRun.reports.entries()) {
        // Sequence 3: the server already appended a history entry
        // (entryId = runId) for each persisted run; never duplicate it.
        if (latestRunIds[index] && entries.some((existing) => existing.entryId === latestRunIds[index])) {
            skipped += 1;
            continue;
        }
        const single = {
            recordedAtCutoff: latestRun.recordedAtCutoff,
            reports: [statement],
            summary: { statementCount: 1, reconciled: 0, differences: 0, incomplete: 0 },
        };
        const counts = reconciliationRunCountsFromStatementReport(single);
        const entry = await createLedgerReconciliationHistoryEntry(
            {
                entryId: `recon-${statement.statementId}-${statement.statementAsOf.slice(0, 10)}`,
                reportKind: 'statement-comparison',
                asOf: statement.statementAsOf,
                generatedAt: now,
                sourceName: sourceNameForStatement(statement.statementId),
                status: counts.status,
                transactionCount: counts.transactionCount,
                findingCount: counts.findingCount,
                mismatchCount: counts.mismatchCount,
                unmatchedCount: counts.unmatchedCount,
                ambiguousCount: counts.ambiguousCount,
            },
            investmentStatementReconciliationReportToCsv(single),
        );
        const duplicate = entries.some(
            (existing) =>
                existing.entryId === entry.entryId ||
                (existing.reportDigest === entry.reportDigest &&
                    existing.sourceName === entry.sourceName &&
                    existing.asOf === entry.asOf),
        );
        if (duplicate) {
            skipped += 1;
            continue;
        }
        entries.push(entry);
        recorded += 1;
    }
    saveStoredEntries(entries);
    announceWorkspaceUpdated(window, [HISTORY_KEY]);
    $('#ledger-reconciliation-history-status').textContent =
        recorded === 0
            ? 'Every statement in the latest run is already recorded; nothing new was added.'
            : `${recorded} reconciliation run(s) recorded.` +
              (skipped === 0 ? '' : ` ${skipped} already recorded and skipped.`);
}

function render() {
    const panel = $('#ledger-reconciliation-history');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#ledger-reconciliation-history-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#ledger-reconciliation-history-error').hidden = true;
        $('#ledger-reconciliation-history-summary').textContent = '';
        renderHistory([]);
        renderLatestRun();
        return;
    }
    try {
        const entries = readStoredEntries();
        const reconciled = entries.filter((entry) => entry.status === 'reconciled').length;
        const differences = entries.length - reconciled;
        const findings = entries.reduce((total, entry) => total + entry.findingCount, 0);
        $('#ledger-reconciliation-history-summary').textContent =
            entries.length === 0
                ? 'No reconciliation runs are stored in this workspace yet.'
                : `${entries.length} run(s) · ${reconciled} reconciled · ${differences} with differences · ${findings} finding(s) in total`;
        renderHistory(entries);
        $('#ledger-reconciliation-history-error').hidden = true;
    } catch (error) {
        $('#ledger-reconciliation-history-error').textContent =
            'The stored reconciliation history failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored reconciliation history could not be validated.') +
            ' Nothing was changed or deleted. Restore the history from a backup; the stored text can still be downloaded below for recovery.';
        $('#ledger-reconciliation-history-error').hidden = false;
        $('#ledger-reconciliation-history-summary').textContent = '';
        renderHistory([]);
    }
    renderLatestRun();
    const hasStored = readStoredRaw() !== null;
    $('#ledger-reconciliation-history-export-json').disabled = !enabled || !hasStored;
    $('#ledger-reconciliation-history-download-raw').disabled = !enabled || !hasStored;
}

function initialize() {
    const panel = $('#ledger-reconciliation-history');
    if (!panel) return;
    window.addEventListener('pfo:reconciliation-run-completed', (event) => {
        latestRun = event.detail?.report ?? null;
        latestRunIds = Array.isArray(event.detail?.runIds) ? event.detail.runIds : [];
        renderLatestRun();
    });
    $('#ledger-reconciliation-history-record-latest-run').addEventListener(
        'click',
        async () => {
            try {
                if (!privateWorkspace()) {
                    throw new Error(
                        'Reconciliation history is available only in the local private workspace.',
                    );
                }
                await recordLatestRun();
            } catch (error) {
                showError(
                    error instanceof Error
                        ? error.message
                        : 'The reconciliation run could not be recorded.',
                );
            }
        },
    );
    $('#ledger-reconciliation-history-record-form').addEventListener(
        'submit',
        async (event) => {
            event.preventDefault();
            try {
                if (!privateWorkspace()) {
                    throw new Error(
                        'Reconciliation history is available only in the local private workspace.',
                    );
                }
                const now = new Date().toISOString();
                const asOfDate = $('#ledger-reconciliation-history-as-of').value;
                if (asOfDate === '') {
                    throw new Error('Enter the run’s as-of date.');
                }
                const mismatchCount = Number.parseInt(
                    $('#ledger-reconciliation-history-mismatch-count').value,
                    10,
                );
                const unmatchedCount = Number.parseInt(
                    $('#ledger-reconciliation-history-unmatched-count').value,
                    10,
                );
                const ambiguousCount = Number.parseInt(
                    $('#ledger-reconciliation-history-ambiguous-count').value,
                    10,
                );
                const transactionCount = Number.parseInt(
                    $('#ledger-reconciliation-history-transaction-count').value,
                    10,
                );
                const entry = await createLedgerReconciliationHistoryEntry(
                    {
                        entryId: $('#ledger-reconciliation-history-entry-id').value.trim(),
                        reportKind: $('#ledger-reconciliation-history-report-kind').value,
                        asOf: new Date(asOfDate + 'T00:00:00.000Z').toISOString(),
                        generatedAt: now,
                        sourceName: $('#ledger-reconciliation-history-source-name').value.trim(),
                        status: $('#ledger-reconciliation-history-status-select').value,
                        transactionCount,
                        findingCount: mismatchCount + unmatchedCount + ambiguousCount,
                        mismatchCount,
                        unmatchedCount,
                        ambiguousCount,
                    },
                    $('#ledger-reconciliation-history-report-text').value,
                );
                const entries = readStoredEntries();
                saveStoredEntries([...entries, entry]);
                $('#ledger-reconciliation-history-record-form').reset();
                announceWorkspaceUpdated(window, [HISTORY_KEY]);
                $('#ledger-reconciliation-history-status').textContent =
                    `Reconciliation run "${entry.entryId}" recorded (${entry.status}, ${entry.findingCount} finding(s)).`;
            } catch (error) {
                showError(
                    error instanceof Error
                        ? error.message
                        : 'The reconciliation run could not be recorded.',
                );
            }
        },
    );
    $('#ledger-reconciliation-history-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const entries = readStoredEntries();
            download(
                'pfo-ledger-reconciliation-history.json',
                JSON.stringify(entries, null, 2) + '\n',
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error
                    ? error.message
                    : 'The reconciliation history export failed.',
            );
        }
    });
    $('#ledger-reconciliation-history-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download('pfo-ledger-reconciliation-history.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated([HISTORY_KEY, EVIDENCE_KEY], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
