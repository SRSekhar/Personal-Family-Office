import { describe, expect, it } from 'vitest';
import {
    announceWorkspaceUpdated,
    createWorkspaceSnapshot,
    shouldRefreshForEvent,
} from './workspace-snapshot.js';

function fakeStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
    };
}

describe('shared workspace snapshot (ruling 4A)', () => {
    it('parses once per raw value and shares the frozen result', () => {
        const storage = fakeStorage({ a: '[{"id":1}]' });
        const snapshot = createWorkspaceSnapshot(storage);
        const first = snapshot.read('a', []);
        expect(snapshot.read('a', [])).toBe(first);
        expect(Object.isFrozen(first)).toBe(true);
        expect(Object.isFrozen(first[0])).toBe(true);
    });

    it('never serves stale data after an external write', () => {
        const storage = fakeStorage({ a: '[1]' });
        const snapshot = createWorkspaceSnapshot(storage);
        expect(snapshot.read('a', [])).toEqual([1]);
        storage.setItem('a', '[1,2]');
        expect(snapshot.read('a', [])).toEqual([1, 2]);
        storage.removeItem('a');
        expect(snapshot.read('a', [])).toEqual([]);
    });

    it('invalidate forces re-parse; corrupt JSON still throws', () => {
        const storage = fakeStorage({ a: '[1]', b: '{bad' });
        const snapshot = createWorkspaceSnapshot(storage);
        const first = snapshot.read('a', []);
        snapshot.invalidate(['a']);
        expect(snapshot.read('a', [])).not.toBe(first);
        expect(() => snapshot.read('b', [])).toThrow();
    });

    it('targeted invalidation refreshes only dependents; unknown scope refreshes all', () => {
        const deps = ['pfo-os.investment-transactions.v1'];
        expect(shouldRefreshForEvent({ detail: { collections: deps } }, deps)).toBe(true);
        expect(shouldRefreshForEvent(
            { detail: { collections: ['pfo-os.goals.v1'] } }, deps,
        )).toBe(false);
        expect(shouldRefreshForEvent({}, deps)).toBe(true);
        expect(shouldRefreshForEvent({ detail: {} }, deps)).toBe(true);
        expect(shouldRefreshForEvent({ detail: { collections: 'x' } }, deps)).toBe(true);
        expect(shouldRefreshForEvent({ detail: { collections: [] } }, deps)).toBe(true);
    });

    it('announce carries scoped collections', () => {
        const seen = [];
        const target = { dispatchEvent: (e) => seen.push(e) };
        announceWorkspaceUpdated(target, ['k1']);
        announceWorkspaceUpdated(target);
        expect(seen[0].type).toBe('pfo:workspace-updated');
        expect(seen[0].detail).toEqual({ collections: ['k1'] });
        expect(seen[1].detail).toBeNull();
    });
});
