/**
 * Pending-review queue workspace (Mission 8): dashboard UI for the
 * ledger pending-review queue.
 *
 * The queue is stored as an item array under
 * `pfo-os.ledger-pending-review.v1` (Mission 8 v15 contract: the
 * payload stores item arrays, exactly like the other collections; the
 * model collection envelope is never stored). Candidates are canonical
 * export records (integer paise: `cashAmountPaise` / `unitPricePaise`
 * plus a separate `currency`) awaiting a human decision: approve,
 * reject (with a reason), withdraw, or commit the approved ones into
 * the ledger. Committing converts the candidate to a dashboard ledger
 * record (paise to rupees) and goes through the same duplicate
 * classification the import gate uses — hard duplicates are always
 * rejected, suspected duplicates only with an explicit reviewer
 * override — and rejected items stay approved with the reason
 * reported, never silently dropped.
 *
 * Validation lives in the dashboard mirror
 * (`ledger-pending-review.js`, Agent A's canonical mirror); this
 * module only builds transitions and the commit from the queue, and
 * renders it.
 *
 * Private-workspace only, following the correction-proposals
 * workspace pattern: controls are disabled in demo mode, saves roll
 * back on failure, and every change re-renders on
 * `pfo:workspace-updated`.
 */
import { validateLedgerPendingReviewQueue } from './ledger-pending-review.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { commitApprovedItems } from './ledger-review-operations.js';
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, prioritizedRenderWindow,
    renderWindowDisclosure,
} from './render-window.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { assertRecordFormUnchanged, captureRecordFormBaseline, createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const QUEUE_KEY = 'pfo-os.ledger-pending-review.v1';
const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredItems() {
    collectionGuard.note(QUEUE_KEY);
    return validateLedgerPendingReviewQueue({
        ledgerPendingReviewQueue: sharedWorkspaceSnapshot().read(QUEUE_KEY, []),
    }).ledgerPendingReviewQueue;
}

function readStoredRaw() {
    return localStorage.getItem(QUEUE_KEY);
}

function saveStoredItems(items) {
    const validated = validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: items });
    const previous = readStoredRaw();
    try {
        collectionGuard.write(QUEUE_KEY, JSON.stringify(validated.ledgerPendingReviewQueue), 'Ledger pending-review queue');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(QUEUE_KEY);
            else localStorage.setItem(QUEUE_KEY, previous);
        } catch {
            throw new Error(
                'Pending-review queue save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
}

function readLedgerCollections() {
    const input = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        collectionGuard.note(key);
        input[name] = sharedWorkspaceSnapshot().read(key, []);
    }
    return validateInvestmentLedgerCollections(input);
}

function saveLedgerCollections(ledger) {
    const previous = {};
    for (const key of Object.values(LEDGER_KEYS)) {
        previous[key] = localStorage.getItem(key);
    }
    for (const key of Object.values(LEDGER_KEYS)) collectionGuard.assertUnchanged(key, 'Investment ledger');
    try {
        for (const [name, key] of Object.entries(LEDGER_KEYS)) {
            collectionGuard.write(key, JSON.stringify(ledger[name]), 'Investment ledger');
        }
    } catch (error) {
        try {
            for (const key of Object.values(LEDGER_KEYS)) {
                if (previous[key] === null) localStorage.removeItem(key);
                else localStorage.setItem(key, previous[key]);
                collectionGuard.note(key, previous[key]);
            }
        } catch {
            throw new Error(
                'Ledger save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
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
    $('#ledger-pending-review-error').textContent = message;
    $('#ledger-pending-review-error').hidden = false;
}

function formatMoneyPaise(paise, currency) {
    return `${currency} ${(paise / 100).toFixed(2)}`;
}

function actionToStatus(action) {
    if (action === 'approved') return 'approved';
    if (action === 'rejected') return 'rejected';
    if (action === 'applied') return 'applied';
    if (action === 'withdrawn') return 'withdrawn';
    return 'pending';
}

function transitionItem(item, action, { by, note, at }) {
    return {
        ...item,
        status: actionToStatus(action),
        history: [
            ...item.history,
            { at, by, action, ...(note === undefined ? {} : { note }) },
        ],
    };
}

function renderQueue(items) {
    const body = $('#ledger-pending-review-rows');
    body.replaceChildren();
    if (items.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 9;
        cell.textContent = 'No pending-review items have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    const reviewer = () => $('#ledger-pending-review-reviewer')?.value.trim() ?? '';
    const reason = () => $('#ledger-pending-review-reason')?.value.trim() ?? '';
    // Display window only (Wave J1): pending items render first in
    // queue order so a cap can never hide undecided work behind
    // settled items; deciding the visible items reveals the next
    // ones. Status counts and commit always cover the full queue.
    const queueWindow = prioritizedRenderWindow(
        items, RENDER_WINDOW_LIMITS.rows, (item) => item.status === 'pending');
    for (const item of queueWindow.visible) {
        const candidate = item.candidate;
        const row = document.createElement('tr');
        for (const value of [
            item.itemId,
            candidate.accountId,
            candidate.instrumentId,
            candidate.type,
            candidate.date.slice(0, 10),
            formatMoneyPaise(candidate.cashAmountPaise, candidate.currency),
            item.status,
            item.history[item.history.length - 1]?.note ?? '',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        if (item.status === 'pending') {
            for (const [label, action, needsReason] of [
                ['Approve', 'approved', false],
                ['Reject', 'rejected', true],
                ['Withdraw', 'withdrawn', true],
            ]) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'button button-secondary button-small';
                button.textContent = label;
                button.addEventListener('click', () => {
                    try {
                        if (reviewer() === '') {
                            showError(
                                'Enter your name in “Reviewed by” before approving, rejecting or withdrawing an item.',
                            );
                            return;
                        }
                        if (needsReason && reason() === '') {
                            showError(
                                `Enter a reason in “Reason” before ${label.toLowerCase()}ing an item.`,
                            );
                            return;
                        }
                        // Wave O2: decide from the fresh item, and
                        // refuse if it changed since this row was
                        // rendered — transitioning the stale render
                        // copy and mapping it over the fresh queue
                        // would overwrite another tab's decision.
                        const stored = readStoredItems();
                        const current = stored.find((entry) => entry.itemId === item.itemId) ?? null;
                        assertRecordFormUnchanged(captureRecordFormBaseline(item), current,
                            'This pending-review item');
                        const updatedItem = transitionItem(current, action, {
                            by: reviewer(),
                            ...(needsReason ? { note: reason() } : {}),
                            at: new Date().toISOString(),
                        });
                        saveStoredItems(
                            stored.map((entry) =>
                                entry.itemId === item.itemId ? updatedItem : entry,
                            ),
                        );
                        announceWorkspaceUpdated(window, [QUEUE_KEY]);
                        $('#ledger-pending-review-status').textContent =
                            `Item "${item.itemId}" ${updatedItem.status}. No ledger record was changed.`;
                    } catch (error) {
                        showError(
                            error instanceof Error ? error.message : 'The review failed.',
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
    appendRenderDisclosureRow(document, body, 9, renderWindowDisclosure(
        queueWindow, 'queue items', 'further',
        queueWindow.omittedPriority + ' of the omitted item(s) are still pending; '
        + 'pending items render first and deciding them reveals the next ones. '
        + 'Status counts above include every item; no item was changed.'));
}

function render() {
    const panel = $('#ledger-pending-review');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#ledger-pending-review-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#ledger-pending-review-error').hidden = true;
        $('#ledger-pending-review-summary').textContent = '';
        renderQueue([]);
        return;
    }
    try {
        const items = readStoredItems();
        const counts = { pending: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
        for (const item of items) counts[item.status] += 1;
        $('#ledger-pending-review-summary').textContent =
            items.length === 0
                ? 'No pending-review items are stored in this workspace yet.'
                : `${counts.pending} pending · ${counts.approved} approved · ${counts.applied} applied · ${counts.rejected} rejected · ${counts.withdrawn} withdrawn`;
        renderQueue(items);
        $('#ledger-pending-review-error').hidden = true;
    } catch (error) {
        $('#ledger-pending-review-error').textContent =
            'The stored pending-review queue failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored pending-review queue could not be validated.') +
            ' Nothing was changed or deleted. Restore the queue from a backup; the stored text can still be downloaded below for recovery.';
        $('#ledger-pending-review-error').hidden = false;
        $('#ledger-pending-review-summary').textContent = '';
        renderQueue([]);
    }
    const hasStored = readStoredRaw() !== null;
    $('#ledger-pending-review-export-json').disabled = !enabled || !hasStored;
    $('#ledger-pending-review-download-raw').disabled = !enabled || !hasStored;
    let approvedCount = 0;
    try {
        approvedCount = readStoredItems().filter((item) => item.status === 'approved').length;
    } catch {
        // A failed read means no approved items are known; keep 0.
    }
    $('#ledger-pending-review-commit').disabled = !enabled || approvedCount === 0;
}

function initialize() {
    const panel = $('#ledger-pending-review');
    if (!panel) return;
    $('#ledger-pending-review-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Pending-review queue JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#ledger-pending-review-json').value = await file.text();
        } catch {
            showError('The selected pending-review queue file could not be read.');
        }
    });
    $('#ledger-pending-review-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'The pending-review queue is available only in the local private workspace.',
                );
            }
            const parsed = JSON.parse($('#ledger-pending-review-json').value);
            const incoming = validateLedgerPendingReviewQueue(
                Array.isArray(parsed) ? { ledgerPendingReviewQueue: parsed } : parsed,
            ).ledgerPendingReviewQueue;
            const stored = readStoredItems();
            const known = new Set(stored.map((item) => item.itemId));
            const fresh = incoming.filter((item) => !known.has(item.itemId));
            saveStoredItems([...stored, ...fresh]);
            $('#ledger-pending-review-json').value = '';
            $('#ledger-pending-review-file').value = '';
            announceWorkspaceUpdated(window, [QUEUE_KEY]);
            $('#ledger-pending-review-status').textContent =
                fresh.length === 0
                    ? 'Every item in the pasted queue is already stored; nothing new was recorded.'
                    : `${fresh.length} new pending-review item(s) recorded. No ledger record was changed.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Pending-review queue import failed.',
            );
        }
    });
    $('#ledger-pending-review-commit-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'The pending-review queue is available only in the local private workspace.',
                );
            }
            const reviewedBy = $('#ledger-pending-review-reviewed-by').value.trim();
            if (reviewedBy === '') {
                throw new Error('Enter your name in “Reviewed by” before committing.');
            }
            const items = readStoredItems();
            if (items.filter((item) => item.status === 'approved').length === 0) {
                throw new Error('There are no approved items to commit.');
            }
            const ledger = readLedgerCollections();
            const result = commitApprovedItems(items, ledger, {
                allowSuspectedDuplicates:
                    $('#ledger-pending-review-allow-suspected').checked,
                reviewedBy,
                at: new Date().toISOString(),
            });
            // Save the ledger first, then the queue; if the queue save
            // fails the ledger save is rolled back so the two never
            // disagree about what was committed.
            saveLedgerCollections(result.ledger);
            try {
                saveStoredItems(result.items);
            } catch (error) {
                try {
                    saveLedgerCollections(ledger);
                } catch {
                    throw new Error(
                        'Pending-review commit saved the ledger but the queue save failed and the ledger rollback was incomplete. Stop editing and recover the workspace.',
                        { cause: error },
                    );
                }
                throw error;
            }
            announceWorkspaceUpdated(window, [QUEUE_KEY, ...Object.values(LEDGER_KEYS)]);
            const rejectedNote =
                result.rejected.length === 0
                    ? ''
                    : ` ${result.rejected.length} approved item(s) were not committed: ` +
                      result.rejected
                          .map((entry) => `${entry.itemId} (${entry.classification})`)
                          .join('; ') +
                      '. They stay approved with the reason recorded.';
            $('#ledger-pending-review-status').textContent =
                `${result.committed.length} approved item(s) committed to the ledger.` +
                rejectedNote;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The pending-review commit failed.',
            );
        }
    });
    $('#ledger-pending-review-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const items = readStoredItems();
            download(
                'pfo-ledger-pending-review-queue.json',
                JSON.stringify(items, null, 2) + '\n',
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The pending-review export failed.',
            );
        }
    });
    $('#ledger-pending-review-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download('pfo-ledger-pending-review-queue.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated([QUEUE_KEY, ...Object.values(LEDGER_KEYS)], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
