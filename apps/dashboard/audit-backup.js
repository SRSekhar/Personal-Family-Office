/**
 * Audit & backup operations (Mission 7): one place to see the health
 * of everything the household depends on — the SQLite workspace, its
 * integrity, the verified online backups, the managed backtesting
 * backups, and the audit trails (reconciliation findings log and
 * correction proposals).
 *
 * Nothing here deletes, prunes or expires anything: the keep-all
 * policy stands. Restore only stages a verified candidate; the
 * active store is never switched automatically. Backtesting restore
 * is two-step — first click arms it, second click performs it — so a
 * stray click cannot start a restore.
 */

import { describeRestoreDrillRecord, readRestoreDrillRecord } from './restore-drill-record.js';

const $ = (selector) => document.querySelector(selector);

function showError(message) {
    const error = $('#audit-backup-error');
    if (!error) return;
    error.textContent = message;
    error.hidden = !message;
}

function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = text;
}

// Success outcomes must be visible: the message element starts
// hidden in the markup, and writing textContent alone left every
// "backup created / restored" confirmation invisible to the
// operator (only the text node changed).
function showMessage(message) {
    const node = $('#audit-backup-message');
    if (!node) return;
    node.textContent = message;
    node.hidden = !message;
}

async function fetchJson(path, options) {
    const response = await fetch(path, options);
    const body = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok, body };
}

// fetchJson that never rejects on a network failure: a background refresh
// (or a button click) while the server is unreachable must degrade to the
// same "unavailable" UI as an HTTP failure, never an unhandled rejection.
// An unhandled "Failed to fetch" is a page error and fails the browser
// journey's assertNoPageErrors — main CI run 47626602557 failed at step 2
// (line 378) because refreshStatus() awaited the integrity/backups fetches
// unguarded while the journey stopped the server mid-refresh.
async function fetchJsonWithNetworkFallback(path, options) {
    try {
        return await fetchJson(path, options);
    } catch {
        return { status: 0, ok: false, body: { error: 'The local server could not be reached. Start the dashboard server and refresh.' } };
    }
}

// Returns the stored count, 0 when nothing is stored, or null when
// something is stored but unreadable — corrupt data must never be
// reported as an empty (healthy-looking) trail.
function countStoredArray(key) {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null) return 0;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.length;
        if (parsed && Array.isArray(parsed.entries)) return parsed.entries.length;
        if (parsed && Array.isArray(parsed.proposals)) return parsed.proposals.length;
        return null;
    } catch {
        return null;
    }
}

function describeCount(count, label) {
    return count === null
        ? label + ' unreadable — stored data could not be parsed; it was left untouched. Import a valid backup to recover.'
        : count + ' ' + label;
}

async function refreshStatus() {
    const status = $('#audit-backup-status');
    if (status) status.textContent = 'Checking…';
    showError('');
    let database;
    try {
        database = await fetchJson('/api/v1/database/status');
    } catch {
        if (status) status.textContent = 'Unavailable';
        showError('The local server could not be reached. Start the dashboard server and refresh.');
        return;
    }
    if (!database.ok) {
        if (status) status.textContent = 'Unavailable';
        showMessage('');
        showError('The local database status could not be read.');
        return;
    }
    const info = database.body;
    setText('#audit-backup-workspace', info.hasWorkspace
        ? 'Saved · schema v' + info.schemaVersion + ' · ' + info.currency
            + (info.updatedAt ? ' · updated ' + String(info.updatedAt).slice(0, 10) : '')
        : 'No workspace saved to the local database yet.');
    const integrity = await fetchJsonWithNetworkFallback('/api/v1/database/integrity');
    setText('#audit-backup-integrity', integrity.ok && integrity.body.ok
        ? 'OK — SQLite quick check passed. (Integrity alone does not prove a backup can be restored; run the restore drill.)'
        : integrity.status === 0
            ? 'Integrity unknown — the local server could not be reached, so no check ran. Start the dashboard server and refresh; do not assume the database is healthy.'
            : 'Check failed — do not restore from an unverified copy; export a workspace backup first.');
    if (status) status.textContent = info.hasWorkspace ? 'Workspace saved' : 'No workspace yet';

    const backups = await fetchJsonWithNetworkFallback('/api/v1/backtesting/backups');
    const list = $('#audit-backup-list');
    const empty = $('#audit-backup-empty');
    if (list) {
        list.replaceChildren();
        const items = backups.ok && Array.isArray(backups.body.backups) ? backups.body.backups : [];
        if (items.length === 0) {
            if (empty) empty.hidden = false;
        } else {
            if (empty) empty.hidden = true;
            for (const backup of items) {
                const row = document.createElement('div');
                row.className = 'family-row';
                const info2 = document.createElement('div');
                const title = document.createElement('strong');
                title.textContent = backup.id;
                const detail = document.createElement('p');
                detail.textContent = 'Created ' + String(backup.createdAt).slice(0, 10)
                    + ' · ' + backup.datasetVersions + ' dataset version' + (backup.datasetVersions === 1 ? '' : 's')
                    + ' · ' + backup.artifacts + ' artifact' + (backup.artifacts === 1 ? '' : 's');
                info2.append(title, detail);
                const restore = document.createElement('button');
                restore.type = 'button';
                restore.className = 'button button-secondary button-small';
                restore.textContent = 'Restore';
                let disarmTimer = null;
                const disarm = () => {
                    if (disarmTimer !== null) clearTimeout(disarmTimer);
                    disarmTimer = null;
                    if (restore.textContent === 'Confirm restore') restore.textContent = 'Restore';
                };
                restore.addEventListener('click', async () => {
                    if (restore.textContent !== 'Confirm restore') {
                        // Only one restore stays armed at a time, and
                        // an armed button disarms itself: a confirm
                        // left armed indefinitely turns a later stray
                        // click into a restore.
                        for (const other of list.querySelectorAll('button')) {
                            if (other !== restore && other.textContent === 'Confirm restore') other.textContent = 'Restore';
                        }
                        restore.textContent = 'Confirm restore';
                        if (disarmTimer !== null) clearTimeout(disarmTimer);
                        disarmTimer = setTimeout(disarm, 15000);
                        return;
                    }
                    disarm();
                    restore.disabled = true;
                    restore.textContent = 'Restoring…';
                    const result = await fetchJsonWithNetworkFallback('/api/v1/backtesting/restore', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ backupId: backup.id }),
                    });
                    if (!result.ok) {
                        showError(result.body.error ?? 'This backup could not be restored.');
                        restore.disabled = false;
                        restore.textContent = 'Restore';
                        return;
                    }
                    showError('');
                    showMessage('Backup ' + backup.id + ' restored and verified as a staged candidate. The active store was not switched.');
                    restore.disabled = false;
                    restore.textContent = 'Restore';
                    refreshStatus();
                });
                row.append(info2, restore);
                list.append(row);
            }
        }
    }

    // Wave J3: last landed restore, fail-closed — absent is "not
    // recorded" and corrupt is "unknown", never a proven restore.
    setText('#audit-backup-last-drill',
        describeRestoreDrillRecord(readRestoreDrillRecord(localStorage)));
    setText('#audit-backup-findings', describeCount(countStoredArray('pfo-os.ledger-reconciliation-findings-log.v1'), 'findings logged'));
    setText('#audit-backup-proposals', describeCount(countStoredArray('pfo-ledger-correction-proposals-v1'), 'correction proposals'));
}

const workspaceBackupButton = $('#audit-backup-workspace-button');
if (workspaceBackupButton) {
    workspaceBackupButton.addEventListener('click', async () => {
        workspaceBackupButton.disabled = true;
        const result = await fetchJsonWithNetworkFallback('/api/v1/database/backup', { method: 'POST' });
        workspaceBackupButton.disabled = false;
        if (!result.ok) {
            showError(result.body.error ?? 'A verified online backup could not be created.');
            return;
        }
        showError('');
        showMessage('Verified SQLite backup created: ' + (result.body.filename ?? 'see the backups folder') + '. Copy it to separate protected storage — it is not encrypted or rotated automatically — and keep a portable JSON export as an independent format.');
    });
}

const backtestingBackupButton = $('#audit-backup-backtesting-button');
if (backtestingBackupButton) {
    backtestingBackupButton.addEventListener('click', async () => {
        backtestingBackupButton.disabled = true;
        const result = await fetchJsonWithNetworkFallback('/api/v1/backtesting/backup', { method: 'POST' });
        backtestingBackupButton.disabled = false;
        if (!result.ok) {
            showError(result.body.error ?? 'A backtesting backup could not be created.');
            return;
        }
        showError('');
        showMessage('Backtesting backup created: ' + (result.body.backup?.id ?? 'listed below') + '.');
        refreshStatus();
    });
}

const refreshButton = $('#audit-backup-refresh');
if (refreshButton) refreshButton.addEventListener('click', () => refreshStatus());

refreshStatus();
