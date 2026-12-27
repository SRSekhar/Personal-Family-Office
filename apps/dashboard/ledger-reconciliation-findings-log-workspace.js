import {
    extendLedgerReconciliationFindingsLog,
    ledgerReconciliationFindingsLogToCsv,
    parseLedgerReconciliationFindingsLogJson,
    serializeLedgerReconciliationFindingsLogData,
} from './ledger-reconciliation-findings-log.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, renderWindow,
    renderWindowDisclosure,
} from './render-window.js';

const FINDINGS_LOG_KEY = 'pfo-os.ledger-reconciliation-findings-log.v1';
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function readStoredLog() {
    const raw = localStorage.getItem(FINDINGS_LOG_KEY);
    collectionGuard.note(FINDINGS_LOG_KEY, raw);
    if (raw === null) return null;
    return parseLedgerReconciliationFindingsLogJson(raw);
}
function readStoredRaw() {
    return localStorage.getItem(FINDINGS_LOG_KEY);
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
function renderEntries(log) {
    const body = $('#ledger-reconciliation-findings-log-entries-rows');
    body.replaceChildren();
    if (log === null || log.entries.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent = 'No reconciliation checks have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    // Display window only (Wave J1), latest checks in log order;
    // summary counts and CSV export cover every check.
    const entryWindow = renderWindow(log.entries, RENDER_WINDOW_LIMITS.rows, 'latest');
    for (const entry of entryWindow.visible) {
        const row = document.createElement('tr');
        for (const value of [
            entry.checkId,
            entry.asOf,
            entry.checkedAt,
            entry.checkedBy ?? '—',
            entry.status,
            String(entry.findingCount),
            String(entry.mismatchCount),
            String(entry.unmatchedCount),
            String(entry.ambiguousCount),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        body.append(row);
    }
    appendRenderDisclosureRow(document, body, 9, renderWindowDisclosure(
        entryWindow, 'checks', 'earlier',
        'Summary counts above and the CSV export include every check; '
        + 'no check was deleted.'));
}
function renderFindings(log) {
    const body = $('#ledger-reconciliation-findings-log-findings-rows');
    body.replaceChildren();
    const findings =
        log === null
            ? []
            : log.entries.flatMap((entry) =>
                  entry.findings.map((finding) => ({ checkId: entry.checkId, finding })),
              );
    if (findings.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 5;
        cell.textContent = 'No findings recorded.';
        row.append(cell);
        body.append(row);
        return;
    }
    // Display window only (Wave J1), latest findings in log order;
    // summary counts and CSV export cover every finding.
    const findingWindow = renderWindow(findings, RENDER_WINDOW_LIMITS.rows, 'latest');
    for (const { checkId, finding } of findingWindow.visible) {
        const row = document.createElement('tr');
        for (const value of [
            checkId,
            finding.kind,
            finding.category,
            finding.reason,
            finding.transactionIds.join(', ') || '—',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        body.append(row);
    }
    appendRenderDisclosureRow(document, body, 5, renderWindowDisclosure(
        findingWindow, 'findings', 'earlier',
        'Summary counts above and the CSV export include every finding; '
        + 'no finding was deleted.'));
}
function render() {
    const panel = $('#ledger-reconciliation-findings-log');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#ledger-reconciliation-findings-log-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#ledger-reconciliation-findings-log-error').hidden = true;
        $('#ledger-reconciliation-findings-log-summary').textContent = '';
        renderEntries(null);
        renderFindings(null);
        return;
    }
    try {
        const log = readStoredLog();
        if (log === null) {
            $('#ledger-reconciliation-findings-log-summary').textContent =
                'No reconciliation findings log is stored in this workspace yet.';
        } else {
            $('#ledger-reconciliation-findings-log-summary').textContent =
                log.totalChecks +
                ' checks · ' +
                log.reconciledChecks +
                ' reconciled · ' +
                log.checksWithFindings +
                ' with findings · ' +
                log.totalFindings +
                ' findings (' +
                log.totalMismatches +
                ' mismatch · ' +
                log.totalUnmatched +
                ' unmatched · ' +
                log.totalAmbiguous +
                ' ambiguous)';
        }
        renderEntries(log);
        renderFindings(log);
        $('#ledger-reconciliation-findings-log-error').hidden = true;
    } catch (error) {
        $('#ledger-reconciliation-findings-log-error').textContent =
            'The stored findings log failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored findings log could not be validated.') +
            ' Nothing was changed or deleted. Restore the log from a backup; the stored text can still be downloaded below for recovery.';
        $('#ledger-reconciliation-findings-log-error').hidden = false;
        $('#ledger-reconciliation-findings-log-summary').textContent = '';
        renderEntries(null);
        renderFindings(null);
    }
    const hasStored = readStoredRaw() !== null;
    $('#ledger-reconciliation-findings-log-export-json').disabled = !enabled || !hasStored;
    $('#ledger-reconciliation-findings-log-export-csv').disabled = !enabled || !hasStored;
    $('#ledger-reconciliation-findings-log-download-raw').disabled = !enabled || !hasStored;
}
function initialize() {
    const panel = $('#ledger-reconciliation-findings-log');
    if (!panel) return;
    $('#ledger-reconciliation-findings-log-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            $('#ledger-reconciliation-findings-log-error').textContent =
                'Findings log JSON exceeds the 10 MiB import limit.';
            $('#ledger-reconciliation-findings-log-error').hidden = false;
            return;
        }
        try {
            $('#ledger-reconciliation-findings-log-json').value = await file.text();
        } catch {
            $('#ledger-reconciliation-findings-log-error').textContent =
                'The selected findings log file could not be read.';
            $('#ledger-reconciliation-findings-log-error').hidden = false;
        }
    });
    $('#ledger-reconciliation-findings-log-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace())
                throw new Error(
                    'The findings log is available only in the local private workspace.',
                );
            const incoming = parseLedgerReconciliationFindingsLogJson(
                $('#ledger-reconciliation-findings-log-json').value,
            );
            const stored = readStoredLog();
            const merged = extendLedgerReconciliationFindingsLog(stored, incoming);
            const added = merged.entries.length - (stored === null ? 0 : stored.entries.length);
            const previous = readStoredRaw();
            try {
                collectionGuard.write(
                    FINDINGS_LOG_KEY,
                    serializeLedgerReconciliationFindingsLogData(merged),
                    'Ledger reconciliation findings log',
                );
            } catch (error) {
                try {
                    if (previous === null) localStorage.removeItem(FINDINGS_LOG_KEY);
                    else localStorage.setItem(FINDINGS_LOG_KEY, previous);
                } catch {
                    throw new Error(
                        'Findings log save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                        { cause: error },
                    );
                }
                throw error;
            }
            $('#ledger-reconciliation-findings-log-json').value = '';
            $('#ledger-reconciliation-findings-log-file').value = '';
            announceWorkspaceUpdated(window, [FINDINGS_LOG_KEY]);
            $('#ledger-reconciliation-findings-log-status').textContent =
                added === 0
                    ? 'The pasted log matches the stored log; nothing new was recorded.'
                    : added +
                      ' new reconciliation check(s) recorded. No ledger record was changed.';
        } catch (error) {
            $('#ledger-reconciliation-findings-log-error').textContent =
                error instanceof Error ? error.message : 'Findings log import failed.';
            $('#ledger-reconciliation-findings-log-error').hidden = false;
        }
    });
    $('#ledger-reconciliation-findings-log-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const log = readStoredLog();
            if (log === null) return;
            download(
                'pfo-ledger-reconciliation-findings-log.json',
                serializeLedgerReconciliationFindingsLogData(log),
                'application/json;charset=utf-8',
            );
        } catch (error) {
            $('#ledger-reconciliation-findings-log-error').textContent =
                error instanceof Error ? error.message : 'The findings log export failed.';
            $('#ledger-reconciliation-findings-log-error').hidden = false;
        }
    });
    $('#ledger-reconciliation-findings-log-export-csv').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const log = readStoredLog();
            if (log === null) return;
            download(
                'pfo-ledger-reconciliation-findings-log.csv',
                ledgerReconciliationFindingsLogToCsv(log),
                'text/csv;charset=utf-8',
            );
        } catch (error) {
            $('#ledger-reconciliation-findings-log-error').textContent =
                error instanceof Error ? error.message : 'The findings log export failed.';
            $('#ledger-reconciliation-findings-log-error').hidden = false;
        }
    });
    $('#ledger-reconciliation-findings-log-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download(
            'pfo-ledger-reconciliation-findings-log.raw.json',
            raw,
            'application/json;charset=utf-8',
        );
    });
    onWorkspaceUpdated([FINDINGS_LOG_KEY], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
