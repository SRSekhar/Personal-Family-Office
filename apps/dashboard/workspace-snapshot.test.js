import { describe, expect, it } from 'vitest';
import {
    announceWorkspaceUpdated,
    createValidationMemo,
    createWorkspaceSnapshot,
    deepFreeze,
    onWorkspaceUpdated,
    readStoredJson,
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

    it('onWorkspaceUpdated fires for dependents and unscoped events only', () => {
        const listeners = [];
        const target = { addEventListener: (type, fn) => listeners.push([type, fn]) };
        let calls = 0;
        onWorkspaceUpdated(['k1'], () => { calls += 1; }, target);
        expect(listeners[0][0]).toBe('pfo:workspace-updated');
        const fire = (detail) => listeners[0][1]({ detail });
        fire({ collections: ['k1'] });
        fire({ collections: ['other'] });
        fire(undefined);
        fire({ collections: 'malformed' });
        fire({ collections: [] });
        expect(calls).toBe(4);
    });

    it('readStoredJson parses injected storage and honours the fallback', () => {
        const storage = fakeStorage({ a: '[1,2]', bad: '{no' });
        expect(readStoredJson(storage, 'a', [])).toEqual([1, 2]);
        expect(readStoredJson(storage, 'missing', [])).toEqual([]);
        expect(readStoredJson(storage, 'missing')).toBeNull();
        expect(() => readStoredJson(storage, 'bad', [])).toThrow();
    });

    it('readStoredJson reuses the shared snapshot for localStorage', () => {
        const storage = fakeStorage({ a: '[{"id":1}]' });
        const previous = globalThis.localStorage;
        globalThis.localStorage = storage;
        try {
            const first = readStoredJson(storage, 'a', []);
            expect(readStoredJson(storage, 'a', [])).toBe(first);
            expect(Object.isFrozen(first)).toBe(true);
            storage.setItem('a', '[{"id":2}]');
            expect(readStoredJson(storage, 'a', [])).toEqual([{ id: 2 }]);
        } finally {
            if (previous === undefined) delete globalThis.localStorage;
            else globalThis.localStorage = previous;
        }
    });
});

describe('validation memoization (Wave L3)', () => {
    it('computes once for the same deep-frozen parts and shares the frozen result', () => {
        const memo = createValidationMemo();
        const parts = [deepFreeze([{ id: 1 }]), deepFreeze([{ id: 2 }])];
        let calls = 0;
        const compute = () => { calls += 1; return { total: 3, rows: [{ amount: 3 }] }; };
        const first = memo.run(parts, compute);
        expect(memo.run([...parts], compute)).toBe(first);
        expect(calls).toBe(1);
        expect(Object.isFrozen(first)).toBe(true);
        expect(Object.isFrozen(first.rows[0])).toBe(true);
    });

    it('recomputes when any constituent identity changes (no stale figure after edit)', () => {
        const memo = createValidationMemo();
        const accounts = deepFreeze([{ id: 'a' }]);
        let calls = 0;
        const computeFor = (amount) => () => { calls += 1; return { amount }; };
        const before = memo.run([accounts, deepFreeze([{ amount: 100 }])], computeFor(100));
        const after = memo.run([accounts, deepFreeze([{ amount: 250 }])], computeFor(250));
        expect(calls).toBe(2);
        expect(before.amount).toBe(100);
        expect(after.amount).toBe(250);
    });

    it('never caches mutable or shallow-frozen inputs', () => {
        const memo = createValidationMemo();
        let calls = 0;
        const mutable = [{ amount: 100 }];
        const compute = () => { calls += 1; return { amount: mutable[0].amount }; };
        expect(memo.run([mutable], compute).amount).toBe(100);
        mutable[0].amount = 999;
        // Same identity, mutated content: must recompute, never stale.
        expect(memo.run([mutable], compute).amount).toBe(999);
        const shallow = Object.freeze([{ amount: 1 }]);
        memo.run([shallow], compute);
        memo.run([shallow], compute);
        expect(calls).toBe(4);
    });

    it('does not cache failures: malformed input throws on every call', () => {
        const memo = createValidationMemo();
        const bad = deepFreeze([{ amount: 'x' }]);
        let calls = 0;
        const compute = () => { calls += 1; throw new Error('malformed'); };
        expect(() => memo.run([bad], compute)).toThrow('malformed');
        expect(() => memo.run([bad], compute)).toThrow('malformed');
        expect(calls).toBe(2);
    });
});
