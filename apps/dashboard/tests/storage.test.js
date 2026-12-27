import { describe, expect, it, vi } from 'vitest';
import {
    RESTORE_IN_PROGRESS_STORAGE_KEY,
    clearRestoreMarker,
    persistJson,
    readJsonArray,
    readRestoreMarker,
    restoreStorageSnapshot,
    writeRestoreMarker,
} from '../storage.js';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
    };
}

describe('persistJson', () => {
    it('writes the complete next value as JSON', () => {
        const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
        const value = [{ id: 'record-1', name: 'Savings', value: 1250 }];

        expect(persistJson(storage, 'pfo-records', value)).toBe(true);
        expect(storage.setItem).toHaveBeenCalledOnce();
        expect(storage.setItem).toHaveBeenCalledWith('pfo-records', JSON.stringify(value));
    });

    it('returns false when storage rejects a write', () => {
        const storage = { getItem: vi.fn(() => null), setItem: vi.fn(() => { throw new Error('Quota exceeded'); }) };

        expect(persistJson(storage, 'pfo-records', [{ id: 'record-1' }])).toBe(false);
    });

    it('returns false when the value cannot be serialized', () => {
        const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
        const value = {};
        value.self = value;

        expect(persistJson(storage, 'pfo-records', value)).toBe(false);
        expect(storage.setItem).not.toHaveBeenCalled();
    });
});

describe('readJsonArray', () => {
    const isRecord = (item) => item && typeof item.id === 'string' && item.id.trim() !== ''
        && Number.isFinite(item.value) && item.value >= 0;

    it('returns an empty array when no saved value exists', () => {
        expect(readJsonArray({ getItem: vi.fn(() => null) }, 'pfo-records', isRecord))
            .toEqual({ ok: true, records: [] });
    });

    it('reads a fully valid saved array', () => {
        const records = [{ id: 'record-1', value: 1250 }];
        expect(readJsonArray({ getItem: vi.fn(() => JSON.stringify(records)) }, 'pfo-records', isRecord))
            .toEqual({ ok: true, records });
    });

    it('rejects malformed JSON without returning a partial dataset', () => {
        expect(readJsonArray({ getItem: vi.fn(() => '{broken') }, 'pfo-records', isRecord))
            .toEqual({ ok: false, records: [] });
    });

    it('rejects a non-array root without returning a partial dataset', () => {
        expect(readJsonArray({ getItem: vi.fn(() => JSON.stringify({ id: 'record-1', value: 1 })) }, 'pfo-records', isRecord))
            .toEqual({ ok: false, records: [] });
    });

    it('rejects the entire dataset when any record is invalid', () => {
        const serialized = JSON.stringify([{ id: 'record-1', value: 1250 }, { id: '', value: -1 }]);
        expect(readJsonArray({ getItem: vi.fn(() => serialized) }, 'pfo-records', isRecord))
            .toEqual({ ok: false, records: [] });
    });

    it('rejects duplicate record identifiers', () => {
        const seenIds = new Set();
        const isUniqueRecord = (item) => {
            if (!isRecord(item) || seenIds.has(item.id)) return false;
            seenIds.add(item.id);
            return true;
        };
        const records = [{ id: 'record-1', value: 10 }, { id: 'record-1', value: 20 }];
        expect(readJsonArray({ getItem: vi.fn(() => JSON.stringify(records)) }, 'pfo-records', isUniqueRecord))
            .toEqual({ ok: false, records: [] });
    });

    it('fails closed when browser storage cannot be read', () => {
        const storage = { getItem: vi.fn(() => { throw new Error('Storage unavailable'); }) };
        expect(readJsonArray(storage, 'pfo-records', isRecord)).toEqual({ ok: false, records: [] });
    });
});

describe('restore-in-progress marker', () => {
    it('round-trips phase and server timestamp, and clears verifiably', () => {
        const storage = memoryStorage();
        expect(readRestoreMarker(storage)).toBeNull();
        expect(writeRestoreMarker(storage, { phase: 'prepared' })).toBe(true);
        expect(readRestoreMarker(storage)).toMatchObject({ version: 1, phase: 'prepared', serverUpdatedAt: null });
        expect(writeRestoreMarker(storage, { phase: 'server-restored', serverUpdatedAt: '2026-12-22T00:00:00.000Z' })).toBe(true);
        expect(readRestoreMarker(storage)).toMatchObject({ phase: 'server-restored', serverUpdatedAt: '2026-12-22T00:00:00.000Z' });
        expect(clearRestoreMarker(storage)).toBe(true);
        expect(readRestoreMarker(storage)).toBeNull();
    });

    it('fails closed as an unknown marker when present but unreadable or malformed', () => {
        for (const raw of ['{broken', '"text"', JSON.stringify({ version: 2, phase: 'prepared' }),
            JSON.stringify({ version: 1, phase: 'done' })]) {
            const storage = memoryStorage({ [RESTORE_IN_PROGRESS_STORAGE_KEY]: raw });
            expect(readRestoreMarker(storage)).toMatchObject({ phase: 'unknown' });
        }
        const unreadable = {
            getItem: () => { throw new Error('Storage unavailable'); },
            setItem: vi.fn(),
            removeItem: vi.fn(),
        };
        expect(readRestoreMarker(unreadable)).toMatchObject({ phase: 'unknown' });
        expect(clearRestoreMarker(unreadable)).toBe(false);
    });

    it('reports a marker that cannot be written, so the restore can abort before committing', () => {
        const storage = {
            getItem: () => null,
            setItem: () => { throw new Error('Quota exceeded'); },
            removeItem: vi.fn(),
        };
        expect(writeRestoreMarker(storage, { phase: 'prepared' })).toBe(false);
    });
});

describe('restoreStorageSnapshot (mirror rollback)', () => {
    it('restores previous values and removes keys that were absent', () => {
        const storage = memoryStorage({ a: 'new-a', b: 'new-b', c: 'untouched' });
        const result = restoreStorageSnapshot(storage, [['a', 'old-a'], ['b', null]]);
        expect(result).toEqual({ ok: true, failedKeys: [] });
        expect(storage.getItem('a')).toBe('old-a');
        expect(storage.getItem('b')).toBeNull();
        expect(storage.getItem('c')).toBe('untouched');
    });

    it('retries a key that fails transiently while later keys still hold large restored values', () => {
        // Quota model: total stored bytes are capped. Rolling 'a'
        // back first cannot fit while 'b' still holds its large
        // restored value; once 'b' is rolled back, 'a' fits. A
        // single forward pass would leave 'a' restored (mixed
        // workspace); the multi-pass rollback must converge.
        const values = new Map([['a', 'x'.repeat(10)], ['b', 'y'.repeat(90)]]);
        const storage = {
            getItem: (key) => values.get(key) ?? null,
            setItem: (key, value) => {
                const next = new Map(values);
                next.set(key, value);
                const total = [...next.values()].reduce((sum, entry) => sum + entry.length, 0);
                if (total > 100) throw new Error('Quota exceeded');
                values.set(key, value);
            },
            removeItem: (key) => values.delete(key),
        };
        const result = restoreStorageSnapshot(storage, [['a', 'o'.repeat(50)], ['b', 'p'.repeat(10)]]);
        expect(result).toEqual({ ok: true, failedKeys: [] });
        expect(storage.getItem('a')).toBe('o'.repeat(50));
        expect(storage.getItem('b')).toBe('p'.repeat(10));
    });

    it('reports exactly the keys it could not verify instead of assuming rollback landed', () => {
        const storage = memoryStorage({ a: 'new-a', b: 'new-b' });
        const originalSet = storage.setItem;
        storage.setItem = (key, value) => {
            if (key === 'b') throw new Error('Quota exceeded');
            originalSet(key, value);
        };
        const result = restoreStorageSnapshot(storage, [['a', 'old-a'], ['b', 'old-b']]);
        expect(result.ok).toBe(false);
        expect(result.failedKeys).toEqual(['b']);
        expect(storage.getItem('a')).toBe('old-a');
        expect(storage.getItem('b')).toBe('new-b');
    });
});
