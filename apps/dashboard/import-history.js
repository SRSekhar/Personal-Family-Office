import { noteCollectionBaseline, removeCollectionGuarded, writeCollectionGuarded } from './storage.js';
/**
 * Import history — the durable record of dashboard imports.
 *
 * Every import the dashboard performs (workspace backup, records CSV,
 * investment CSV, statement evidence, findings log, backtesting
 * dataset) appends one entry here: what was imported, whether it
 * succeeded, and why it failed. The log stores metadata only — never
 * file contents, never a token, never a financial value. It lives in
 * browser localStorage, is capped at 50 entries (newest first), and
 * can be cleared from the Import management view; clearing the log
 * never touches financial data.
 *
 * Entries are validated fail-closed: a corrupt stored log reads back
 * as `{ ok: false, entries: [] }` and is left untouched until the
 * operator clears it, and an invalid event is refused without
 * writing anything.
 */

export const IMPORT_HISTORY_KEY = 'pfo-os.import-history.v1';
export const MAX_IMPORT_HISTORY_ENTRIES = 50;

export const IMPORT_KINDS = [
    'workspace-backup',
    'records-csv',
    'cash-flow-csv',
    'investment-csv',
    'statement-evidence',
    'findings-log',
    'backtesting-dataset',
];

const MAX_LABEL_LENGTH = 200;
const MAX_DETAIL_LENGTH = 500;

function isCanonicalTimestamp(value) {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

/**
 * Validate one import-history entry. Returns true only when every
 * field is shaped exactly as `recordImportEvent` stores it.
 */
export function isValidImportEvent(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return false;
    if (typeof event.id !== 'string' || event.id.trim() === '') return false;
    if (!IMPORT_KINDS.includes(event.kind)) return false;
    if (
        typeof event.label !== 'string' ||
        event.label.trim() === '' ||
        event.label.length > MAX_LABEL_LENGTH
    ) {
        return false;
    }
    if (event.status !== 'success' && event.status !== 'failed') return false;
    if (typeof event.detail !== 'string' || event.detail.length > MAX_DETAIL_LENGTH) {
        return false;
    }
    if (!isCanonicalTimestamp(event.recordedAt)) return false;
    return true;
}

/**
 * Build a new import-history entry. The id is a fresh UUID and the
 * timestamp is now; callers supply the kind, a short human-readable
 * label (for example the file name), the outcome, and a short detail
 * (for example the record count or the refusal reason).
 */
export function createImportEvent({ kind, label, status, detail = '' }) {
    if (!IMPORT_KINDS.includes(kind)) {
        throw new RangeError('Import kind is not a known import route.');
    }
    if (typeof label !== 'string' || label.trim() === '' || label.length > MAX_LABEL_LENGTH) {
        throw new RangeError('Import label must be a non-empty string of at most 200 characters.');
    }
    if (status !== 'success' && status !== 'failed') {
        throw new RangeError("Import status must be 'success' or 'failed'.");
    }
    if (typeof detail !== 'string' || detail.length > MAX_DETAIL_LENGTH) {
        throw new RangeError('Import detail must be a string of at most 500 characters.');
    }
    return {
        id: crypto.randomUUID(),
        kind,
        label,
        status,
        detail,
        recordedAt: new Date().toISOString(),
    };
}

/**
 * Read the stored import history. A missing log reads as an empty
 * history; a corrupt log reads as `{ ok: false, entries: [] }` and
 * is left untouched.
 */
export function readImportHistory(storage) {
    try {
        const raw = storage.getItem(IMPORT_HISTORY_KEY);
        noteCollectionBaseline(storage, IMPORT_HISTORY_KEY, raw);
        if (raw === null) return { ok: true, entries: [] };
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || !parsed.every(isValidImportEvent)) {
            return { ok: false, entries: [] };
        }
        return { ok: true, entries: parsed };
    } catch {
        return { ok: false, entries: [] };
    }
}

/**
 * Prepend a validated event to the stored history, keeping at most
 * `MAX_IMPORT_HISTORY_ENTRIES` entries. Returns false (and writes
 * nothing) when the event is invalid, the stored log is corrupt, or
 * the write fails — the previous log is never partially overwritten.
 */
export function recordImportEvent(storage, event) {
    if (!isValidImportEvent(event)) return false;
    const current = readImportHistory(storage);
    if (!current.ok) return false;
    const next = [event, ...current.entries].slice(0, MAX_IMPORT_HISTORY_ENTRIES);
    try {
        writeCollectionGuarded(storage, IMPORT_HISTORY_KEY, JSON.stringify(next), 'Import history');
        return true;
    } catch {
        return false;
    }
}

/**
 * Clear the import history log only. Financial data is never
 * touched. Returns false when the removal fails.
 */
export function clearImportHistory(storage) {
    try {
        removeCollectionGuarded(storage, IMPORT_HISTORY_KEY, 'Import history');
        return true;
    } catch {
        return false;
    }
}
