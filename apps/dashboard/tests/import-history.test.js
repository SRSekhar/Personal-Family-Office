import { describe, expect, it } from 'vitest';
import { noteCollectionBaseline } from '../storage.js';
import {
    IMPORT_HISTORY_KEY,
    MAX_IMPORT_HISTORY_ENTRIES,
    clearImportHistory,
    createImportEvent,
    isValidImportEvent,
    readImportHistory,
    recordImportEvent,
} from '../import-history.js';

function memoryStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => {
            store.set(key, String(value));
        },
        removeItem: (key) => {
            store.delete(key);
        },
    };
}

function throwingStorage() {
    return {
        getItem: () => null,
        setItem: () => {
            throw new Error('storage unavailable');
        },
        removeItem: () => {
            throw new Error('storage unavailable');
        },
    };
}

describe('import history', () => {
    it('creates a valid event with a UUID id and a canonical timestamp', () => {
        const event = createImportEvent({
            kind: 'workspace-backup',
            label: 'pfo-os-full-workspace-backup.json',
            status: 'success',
            detail: 'Restored full workspace: 6 records, 2 goals.',
        });
        expect(isValidImportEvent(event)).toBe(true);
        expect(event.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        expect(new Date(event.recordedAt).toISOString()).toBe(event.recordedAt);
    });

    it('refuses unknown kinds, empty labels, bad statuses and overlong details', () => {
        expect(() =>
            createImportEvent({ kind: 'broker-sync', label: 'x', status: 'success' }),
        ).toThrow(RangeError);
        expect(() =>
            createImportEvent({ kind: 'records-csv', label: '', status: 'success' }),
        ).toThrow(RangeError);
        expect(() =>
            createImportEvent({ kind: 'records-csv', label: 'x', status: 'done' }),
        ).toThrow(RangeError);
        expect(() =>
            createImportEvent({
                kind: 'records-csv',
                label: 'x',
                status: 'failed',
                detail: 'x'.repeat(501),
            }),
        ).toThrow(RangeError);
    });

    it('reads a missing log as empty and records entries newest first', () => {
        const storage = memoryStorage();
        expect(readImportHistory(storage)).toEqual({ ok: true, entries: [] });
        const first = createImportEvent({
            kind: 'records-csv',
            label: 'records.csv',
            status: 'success',
            detail: 'Imported 6 financial records from CSV.',
        });
        const second = createImportEvent({
            kind: 'workspace-backup',
            label: 'backup.json',
            status: 'failed',
            detail: 'Could not import this backup.',
        });
        expect(recordImportEvent(storage, first)).toBe(true);
        expect(recordImportEvent(storage, second)).toBe(true);
        const result = readImportHistory(storage);
        expect(result.ok).toBe(true);
        expect(result.entries.map((entry) => entry.id)).toEqual([second.id, first.id]);
    });

    it('caps the log at 50 entries, dropping the oldest', () => {
        const storage = memoryStorage();
        for (let index = 0; index < MAX_IMPORT_HISTORY_ENTRIES + 5; index += 1) {
            expect(
                recordImportEvent(
                    storage,
                    createImportEvent({
                        kind: 'investment-csv',
                        label: 'batch-' + index + '.csv',
                        status: 'success',
                    }),
                ),
            ).toBe(true);
        }
        const result = readImportHistory(storage);
        expect(result.entries).toHaveLength(MAX_IMPORT_HISTORY_ENTRIES);
        expect(result.entries[0].label).toBe('batch-54.csv');
        expect(result.entries[MAX_IMPORT_HISTORY_ENTRIES - 1].label).toBe('batch-5.csv');
    });

    it('reads a corrupt log as not-ok and refuses to append to it', () => {
        const storage = memoryStorage({
            [IMPORT_HISTORY_KEY]: '{"not": "an array"}',
        });
        expect(readImportHistory(storage)).toEqual({ ok: false, entries: [] });
        expect(
            recordImportEvent(
                storage,
                createImportEvent({ kind: 'records-csv', label: 'x.csv', status: 'success' }),
            ),
        ).toBe(false);
        expect(storage.getItem(IMPORT_HISTORY_KEY)).toBe('{"not": "an array"}');
    });

    it('reads a log with an invalid entry as not-ok', () => {
        const storage = memoryStorage({
            [IMPORT_HISTORY_KEY]: JSON.stringify([
                {
                    id: 'x',
                    kind: 'records-csv',
                    label: 'x.csv',
                    status: 'success',
                    detail: '',
                    recordedAt: 'not-a-timestamp',
                },
            ]),
        });
        expect(readImportHistory(storage)).toEqual({ ok: false, entries: [] });
    });

    it('refuses an invalid event without writing anything', () => {
        const storage = memoryStorage();
        expect(recordImportEvent(storage, { kind: 'records-csv' })).toBe(false);
        expect(storage.getItem(IMPORT_HISTORY_KEY)).toBeNull();
    });

    it('returns false when storage cannot be written, and clears only the log', () => {
        const storage = throwingStorage();
        expect(
            recordImportEvent(
                storage,
                createImportEvent({ kind: 'records-csv', label: 'x.csv', status: 'success' }),
            ),
        ).toBe(false);
        expect(clearImportHistory(storage)).toBe(false);

        const working = memoryStorage({
            [IMPORT_HISTORY_KEY]: JSON.stringify([
                createImportEvent({ kind: 'records-csv', label: 'x.csv', status: 'success' }),
            ]),
            'pfo-os.dashboard.private.v1': JSON.stringify([{ id: 'keep-me' }]),
        });
        expect(clearImportHistory(working)).toBe(true);
        expect(working.getItem(IMPORT_HISTORY_KEY)).toBeNull();
        expect(working.getItem('pfo-os.dashboard.private.v1')).toContain('keep-me');
    });

    it('clear refuses over an unseen cross-tab append, then clears the confirmed log (Wave O1)', () => {
        const storage = memoryStorage();
        expect(recordImportEvent(storage, createImportEvent({
            kind: 'records-csv', label: 'a.csv', status: 'success',
        }))).toBe(true);
        // Render-time read syncs the guard baseline.
        expect(readImportHistory(storage).entries).toHaveLength(1);
        // Another tab appends; clearing against the stale baseline
        // must refuse and leave the unseen entry standing.
        const otherTab = JSON.parse(storage.getItem(IMPORT_HISTORY_KEY));
        otherTab.unshift(createImportEvent({
            kind: 'records-csv', label: 'other-tab.csv', status: 'success',
        }));
        storage.setItem(IMPORT_HISTORY_KEY, JSON.stringify(otherTab));
        expect(clearImportHistory(storage)).toBe(false);
        expect(JSON.parse(storage.getItem(IMPORT_HISTORY_KEY))).toHaveLength(2);
        // The clear handler confirms against the current log and
        // syncs the baseline to that confirmed raw value; the
        // clear then proceeds instead of refusing silently.
        noteCollectionBaseline(storage, IMPORT_HISTORY_KEY, storage.getItem(IMPORT_HISTORY_KEY));
        expect(clearImportHistory(storage)).toBe(true);
        expect(storage.getItem(IMPORT_HISTORY_KEY)).toBeNull();
    });
});
