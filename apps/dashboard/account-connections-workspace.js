/**
 * Account connections workspace (Mission 8): dashboard UI for account
 * connection descriptors and their sync-run history.
 *
 * Connections and sync runs are dashboard-local: they live under
 * `pfo-os.account-connections.v1` and `pfo-os.account-sync-history.v1`
 * and are NOT part of the workspace backup. A connection is
 * configuration — where data comes from and how to reach it — never
 * a balance, a holding or a transaction, and never credential
 * material: a credential reference is an opaque handle minted by the
 * platform credential store, and this view never reads, stores or
 * displays the material behind it. No live provider credentials
 * exist here and no live sync runs from this view: runs are recorded
 * outcomes produced elsewhere (the accounts package, or a provider
 * sync the operator ran). A connection whose state is `connected`
 * here means the descriptor says so; it is not proof of a live
 * session.
 *
 * State transitions follow the model exactly (`disconnected` →
 * `connecting`/`revoked`, `connecting` → `connected`/`error`/
 * `disconnected`/`revoked`, `connected` → `expired`/`error`/
 * `disconnected`/`revoked`, `expired`/`error` → `connecting`/
 * `revoked`, `revoked` terminal). Sync history is append-only:
 * importing can only add runs, never drop or rewrite one.
 *
 * Private-workspace only, following the correction-proposals
 * workspace pattern: controls are disabled in demo mode, saves roll
 * back on failure, and every change re-renders on
 * `pfo:workspace-updated`.
 */
import {
    appendAccountSyncRun,
    assertAccountSyncHistoryExtends,
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncHistory,
    createAccountSyncRun,
    parseAccountConnectionCollection,
    parseAccountSyncHistory,
    recordConnectionSync,
    serializeAccountConnectionCollection,
    serializeAccountSyncHistory,
    transitionAccountConnection,
} from './account-connections.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const CONNECTIONS_KEY = 'pfo-os.account-connections.v1';
const SYNC_HISTORY_KEY = 'pfo-os.account-sync-history.v1';
const $ = (selector) => document.querySelector(selector);

const TRANSITION_CANDIDATES = [
    'connecting',
    'connected',
    'expired',
    'error',
    'disconnected',
    'revoked',
];

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredConnections() {
    const raw = localStorage.getItem(CONNECTIONS_KEY);
    collectionGuard.note(CONNECTIONS_KEY, raw);
    if (raw === null) return null;
    return parseAccountConnectionCollection(raw);
}

function readStoredConnectionsRaw() {
    return localStorage.getItem(CONNECTIONS_KEY);
}

function saveStoredConnections(collection) {
    const previous = readStoredConnectionsRaw();
    try {
        collectionGuard.write(CONNECTIONS_KEY, serializeAccountConnectionCollection(collection), 'Account connections');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(CONNECTIONS_KEY);
            else localStorage.setItem(CONNECTIONS_KEY, previous);
        } catch {
            throw new Error(
                'Account connections save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
}

function readStoredSyncHistory() {
    const raw = localStorage.getItem(SYNC_HISTORY_KEY);
    collectionGuard.note(SYNC_HISTORY_KEY, raw);
    if (raw === null) return null;
    return parseAccountSyncHistory(raw);
}

function readStoredSyncHistoryRaw() {
    return localStorage.getItem(SYNC_HISTORY_KEY);
}

function saveStoredSyncHistory(history) {
    const previous = readStoredSyncHistoryRaw();
    try {
        collectionGuard.write(SYNC_HISTORY_KEY, serializeAccountSyncHistory(history), 'Account sync history');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(SYNC_HISTORY_KEY);
            else localStorage.setItem(SYNC_HISTORY_KEY, previous);
        } catch {
            throw new Error(
                'Account sync history save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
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
    $('#account-connections-error').textContent = message;
    $('#account-connections-error').hidden = false;
}

function allowedTransitions(connection, at) {
    return TRANSITION_CANDIDATES.filter((state) => {
        try {
            transitionAccountConnection(connection, state, at);
            return true;
        } catch {
            return false;
        }
    });
}

function renderConnections(collection) {
    const body = $('#account-connections-rows');
    body.replaceChildren();
    if (collection === null || collection.connections.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 8;
        cell.textContent = 'No account connections have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    const now = new Date().toISOString();
    for (const connection of collection.connections) {
        const row = document.createElement('tr');
        for (const value of [
            connection.connectionId,
            `${connection.providerName} (${connection.providerId})`,
            connection.familyAccountId,
            connection.kind,
            connection.state,
            connection.lastSyncAt === undefined
                ? '—'
                : `${connection.lastSyncAt.slice(0, 19).replace('T', ' ')} (${connection.lastSyncStatus ?? '—'})`,
            connection.credentialReference === undefined
                ? 'none'
                : `stored ${connection.credentialReference.storedAt.slice(0, 10)}`,
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        for (const state of allowedTransitions(connection, now)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button button-secondary button-small';
            button.textContent = `→ ${state}`;
            button.addEventListener('click', () => {
                try {
                    const updated = transitionAccountConnection(
                        connection,
                        state,
                        new Date().toISOString(),
                    );
                    const next = createAccountConnectionCollection(
                        collection.connections.map((item) =>
                            item.connectionId === connection.connectionId ? updated : item),
                        collection.createdAt,
                    );
                    saveStoredConnections(next);
                    announceWorkspaceUpdated(window, [CONNECTIONS_KEY, SYNC_HISTORY_KEY]);
                    $('#account-connections-status').textContent =
                        `Connection "${connection.connectionId}" is now ${state}.`;
                } catch (error) {
                    showError(
                        error instanceof Error ? error.message : 'The transition failed.',
                    );
                }
            });
            actions.append(button);
        }
        row.append(actions);
        body.append(row);
    }
}

function renderSyncRuns(history) {
    const body = $('#account-sync-runs-rows');
    body.replaceChildren();
    if (history === null || history.runs.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 8;
        cell.textContent = 'No sync runs have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    for (const run of [...history.runs].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt))) {
        const row = document.createElement('tr');
        for (const value of [
            run.runId,
            run.connectionId,
            run.startedAt.slice(0, 19).replace('T', ' '),
            run.finishedAt.slice(0, 19).replace('T', ' '),
            run.status,
            `${run.transactionsImported} imported · ${run.transactionsRejected} rejected · ${run.duplicatesSkipped} duplicates skipped`,
            run.errors.length === 0
                ? '—'
                : run.errors.map((entry) => `${entry.code}: ${entry.message}`).join('; '),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        actions.textContent = '—';
        row.append(actions);
        body.append(row);
    }
}

function render() {
    const panel = $('#account-connections');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#account-connections-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#account-connections-error').hidden = true;
        $('#account-connections-summary').textContent = '';
        renderConnections(null);
        renderSyncRuns(null);
        return;
    }
    try {
        const collection = readStoredConnections();
        const history = readStoredSyncHistory();
        const summaryParts = [];
        if (collection === null) {
            summaryParts.push('No account connections are stored in this workspace yet.');
        } else {
            summaryParts.push(
                `${collection.connectionCount} connection(s): ` +
                ['connected', 'disconnected', 'connecting', 'expired', 'error', 'revoked']
                    .map((state) =>
                        `${collection.connections.filter((item) => item.state === state).length} ${state}`)
                    .join(' · '),
            );
        }
        if (history === null) {
            summaryParts.push('No sync runs recorded.');
        } else {
            summaryParts.push(
                `${history.runCount} sync run(s): ` +
                ['succeeded', 'partial', 'failed']
                    .map((status) =>
                        `${history.runs.filter((item) => item.status === status).length} ${status}`)
                    .join(' · '),
            );
        }
        $('#account-connections-summary').textContent = summaryParts.join(' — ');
        renderConnections(collection);
        renderSyncRuns(history);
        $('#account-connections-error').hidden = true;
    } catch (error) {
        $('#account-connections-error').textContent =
            'The stored account connections or sync history failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored account data could not be validated.') +
            ' Nothing was changed or deleted. Restore from a backup; the stored text can still be downloaded below for recovery.';
        $('#account-connections-error').hidden = false;
        $('#account-connections-summary').textContent = '';
        renderConnections(null);
        renderSyncRuns(null);
    }
    $('#account-connections-export-json').disabled =
        !enabled || readStoredConnectionsRaw() === null;
    $('#account-connections-download-raw').disabled =
        !enabled || readStoredConnectionsRaw() === null;
    $('#account-sync-history-export-json').disabled =
        !enabled || readStoredSyncHistoryRaw() === null;
    $('#account-sync-history-download-raw').disabled =
        !enabled || readStoredSyncHistoryRaw() === null;
}

function initialize() {
    const panel = $('#account-connections');
    if (!panel) return;
    $('#account-connections-create-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account connections are available only in the local private workspace.',
                );
            }
            const now = new Date().toISOString();
            const referenceId = $('#account-connections-credential-reference-id').value.trim();
            const referenceKind = $('#account-connections-credential-kind').value.trim();
            const referenceStoredAt = $('#account-connections-credential-stored-at').value.trim();
            if (
                (referenceId !== '' || referenceKind !== '' || referenceStoredAt !== '')
                && (referenceId === '' || referenceKind === '' || referenceStoredAt === '')
            ) {
                throw new Error(
                    'A credential reference needs all three fields — reference id, kind and stored-at — or none. The reference is an opaque handle; never paste credential material here.',
                );
            }
            const note = $('#account-connections-note').value.trim();
            const connection = createAccountConnection({
                connectionId: $('#account-connections-connection-id').value.trim(),
                providerId: $('#account-connections-provider-id').value.trim(),
                providerName: $('#account-connections-provider-name').value.trim(),
                familyAccountId: $('#account-connections-family-account-id').value.trim(),
                providerAccountId: $('#account-connections-provider-account-id').value.trim(),
                displayName: $('#account-connections-display-name').value.trim(),
                kind: $('#account-connections-kind').value,
                currency: $('#account-connections-currency').value.trim(),
                ...(referenceId === ''
                    ? {}
                    : {
                        credentialReference: {
                            referenceId,
                            kind: referenceKind,
                            storedAt: new Date(referenceStoredAt).toISOString(),
                        },
                    }),
                createdAt: now,
                ...(note === '' ? {} : { note }),
            });
            const stored = readStoredConnections();
            const updated = createAccountConnectionCollection(
                [...(stored?.connections ?? []), connection],
                stored?.createdAt ?? now,
            );
            saveStoredConnections(updated);
            $('#account-connections-create-form').reset();
            announceWorkspaceUpdated(window, [CONNECTIONS_KEY, SYNC_HISTORY_KEY]);
            $('#account-connections-status').textContent =
                `Connection "${connection.connectionId}" recorded as disconnected. No live provider session was opened.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The connection could not be saved.',
            );
        }
    });
    $('#account-connections-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Account connections JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#account-connections-json').value = await file.text();
        } catch {
            showError('The selected account connections file could not be read.');
        }
    });
    $('#account-connections-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account connections are available only in the local private workspace.',
                );
            }
            const incoming = parseAccountConnectionCollection(
                $('#account-connections-json').value,
            );
            const stored = readStoredConnections();
            const known = new Set((stored?.connections ?? []).map((item) => item.connectionId));
            const fresh = incoming.connections.filter((item) => !known.has(item.connectionId));
            const merged = createAccountConnectionCollection(
                [...(stored?.connections ?? []), ...fresh],
                stored?.createdAt ?? incoming.createdAt,
            );
            saveStoredConnections(merged);
            $('#account-connections-json').value = '';
            $('#account-connections-file').value = '';
            announceWorkspaceUpdated(window, [CONNECTIONS_KEY, SYNC_HISTORY_KEY]);
            $('#account-connections-status').textContent =
                fresh.length === 0
                    ? 'Every connection in the pasted collection is already stored; nothing new was recorded.'
                    : `${fresh.length} new account connection(s) recorded.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Account connections import failed.',
            );
        }
    });
    $('#account-sync-history-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Account sync history JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#account-sync-history-json').value = await file.text();
        } catch {
            showError('The selected account sync history file could not be read.');
        }
    });
    $('#account-sync-history-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account sync history is available only in the local private workspace.',
                );
            }
            const incoming = parseAccountSyncHistory($('#account-sync-history-json').value);
            const stored = readStoredSyncHistory();
            if (stored === null) {
                saveStoredSyncHistory(incoming);
            } else {
                const known = new Map(stored.runs.map((run) => [run.runId, run]));
                const fresh = incoming.runs.filter((run) => !known.has(run.runId));
                const merged = createAccountSyncHistory(
                    [...stored.runs, ...fresh],
                    stored.createdAt,
                );
                assertAccountSyncHistoryExtends(stored, merged);
                saveStoredSyncHistory(merged);
            }
            $('#account-sync-history-json').value = '';
            $('#account-sync-history-file').value = '';
            announceWorkspaceUpdated(window, [CONNECTIONS_KEY, SYNC_HISTORY_KEY]);
            $('#account-connections-status').textContent =
                'Sync history imported. Runs are append-only: nothing stored was dropped or rewritten.';
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Account sync history import failed.',
            );
        }
    });
    $('#account-sync-run-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account sync history is available only in the local private workspace.',
                );
            }
            const now = new Date().toISOString();
            const connectionId = $('#account-sync-run-connection-id').value.trim();
            const stored = readStoredConnections();
            const connection = stored?.connections.find(
                (item) => item.connectionId === connectionId,
            );
            if (connection === undefined) {
                throw new Error(`No stored connection has id "${connectionId}".`);
            }
            const startedAt = $('#account-sync-run-started-at').value.trim();
            const finishedAt = $('#account-sync-run-finished-at').value.trim();
            const errors = $('#account-sync-run-errors').value
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line !== '')
                .map((line) => {
                    const colon = line.indexOf(':');
                    if (colon === -1) {
                        throw new Error(
                            'Each sync error line must be "CODE: message", for example "RATE_LIMITED: provider asked to retry after 60s".',
                        );
                    }
                    return {
                        code: line.slice(0, colon).trim(),
                        message: line.slice(colon + 1).trim(),
                    };
                });
            const run = createAccountSyncRun({
                runId: $('#account-sync-run-run-id').value.trim(),
                connectionId,
                providerId: connection.providerId,
                startedAt: startedAt === '' ? now : new Date(startedAt).toISOString(),
                finishedAt: finishedAt === '' ? now : new Date(finishedAt).toISOString(),
                status: $('#account-sync-run-status').value,
                accountsDiscovered: Number.parseInt($('#account-sync-run-accounts-discovered').value, 10),
                holdingsFetched: Number.parseInt($('#account-sync-run-holdings-fetched').value, 10),
                transactionsFetched: Number.parseInt($('#account-sync-run-transactions-fetched').value, 10),
                transactionsImported: Number.parseInt($('#account-sync-run-transactions-imported').value, 10),
                transactionsRejected: Number.parseInt($('#account-sync-run-transactions-rejected').value, 10),
                duplicatesSkipped: Number.parseInt($('#account-sync-run-duplicates-skipped').value, 10),
                proposalsCreated: Number.parseInt($('#account-sync-run-proposals-created').value, 10),
                errors,
            });
            const history = readStoredSyncHistory();
            const updatedHistory = history === null
                ? createAccountSyncHistory([run], now)
                : appendAccountSyncRun(history, run);
            const updatedConnection = recordConnectionSync(connection, {
                at: run.finishedAt,
                status: run.status,
            });
            const updatedCollection = createAccountConnectionCollection(
                stored.connections.map((item) =>
                    item.connectionId === connectionId ? updatedConnection : item),
                stored.createdAt,
            );
            saveStoredSyncHistory(updatedHistory);
            try {
                saveStoredConnections(updatedCollection);
            } catch (error) {
                try {
                    // Wave O1: rolling back the first-ever sync run
                    // means restoring absence; serializing a null
                    // history throws, which left the run saved
                    // while reporting rollback incomplete.
                    if (history === null) {
                        collectionGuard.remove(SYNC_HISTORY_KEY, 'Account sync history');
                    } else {
                        saveStoredSyncHistory(history);
                    }
                } catch {
                    throw new Error(
                        'Sync run saved the history but the connection update failed and its rollback was incomplete. Stop editing and recover the workspace.',
                        { cause: error },
                    );
                }
                throw error;
            }
            $('#account-sync-run-form').reset();
            announceWorkspaceUpdated(window, [CONNECTIONS_KEY, SYNC_HISTORY_KEY]);
            $('#account-connections-status').textContent =
                `Sync run "${run.runId}" recorded (${run.status}). The connection's last-sync pointer was updated; no live sync was performed.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The sync run could not be recorded.',
            );
        }
    });
    $('#account-connections-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const collection = readStoredConnections();
            if (collection === null) return;
            download(
                'pfo-account-connections.json',
                serializeAccountConnectionCollection(collection),
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The account connections export failed.',
            );
        }
    });
    $('#account-connections-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredConnectionsRaw();
        if (raw === null) return;
        download('pfo-account-connections.raw.json', raw, 'application/json;charset=utf-8');
    });
    $('#account-sync-history-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const history = readStoredSyncHistory();
            if (history === null) return;
            download(
                'pfo-account-sync-history.json',
                serializeAccountSyncHistory(history),
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The account sync history export failed.',
            );
        }
    });
    $('#account-sync-history-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredSyncHistoryRaw();
        if (raw === null) return;
        download('pfo-account-sync-history.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated([CONNECTIONS_KEY, SYNC_HISTORY_KEY], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
