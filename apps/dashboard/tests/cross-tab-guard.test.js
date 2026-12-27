import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    CrossTabDivergenceError,
    assertCollectionUnchanged,
    createCollectionGuard,
    noteCollectionBaseline,
    persistJson,
    restoreStorageSnapshot,
} from '../storage.js';

/**
 * Wave N1 regression coverage: whole-collection saves must refuse
 * over cross-tab divergence that predates any confirmation (the
 * Wave M1 residual), including append-imports built from in-memory
 * entries. A direct setItem on the shared storage simulates the
 * other tab's write; the guard under test is this tab's owner.
 */

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
    };
}

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

describe('createCollectionGuard', () => {
    it('refuses a whole-collection save over divergence predating the save, leaving storage untouched', () => {
        const storage = memoryStorage({ entries: '[{"id":"a"}]' });
        const guard = createCollectionGuard(storage);
        guard.note('entries'); // load/last-sync in this tab
        storage.setItem('entries', '[{"id":"a"},{"id":"b"}]'); // other tab
        expect(() => guard.write('entries', '[{"id":"a"},{"id":"c"}]', 'Cash-flow transactions'))
            .toThrow(CrossTabDivergenceError);
        expect(() => guard.write('entries', '[]', 'Cash-flow transactions'))
            .toThrow(/changed in another tab since this tab last loaded it, so nothing was saved\. Reload the dashboard/);
        expect(storage.getItem('entries')).toBe('[{"id":"a"},{"id":"b"}]');
        expect(guard.diverged('entries')).toBe(true);
    });

    it('allows consecutive own writes (own write adopts the new baseline)', () => {
        const storage = memoryStorage();
        const guard = createCollectionGuard(storage);
        guard.note('entries', null);
        guard.write('entries', '[{"id":"a"}]', 'Entries');
        guard.write('entries', '[{"id":"a"},{"id":"b"}]', 'Entries');
        expect(storage.getItem('entries')).toBe('[{"id":"a"},{"id":"b"}]');
        expect(guard.diverged('entries')).toBe(false);
    });

    it('fresh-read owners incorporate predating divergence instead of refusing', () => {
        const storage = memoryStorage({ policies: '[{"id":"p1"}]' });
        const guard = createCollectionGuard(storage);
        guard.note('policies'); // render
        storage.setItem('policies', '[{"id":"p1"},{"id":"p2"}]'); // other tab
        // Handler re-reads storage and derives next from the fresh
        // value: noting that read syncs the baseline.
        const fresh = JSON.parse(storage.getItem('policies'));
        guard.note('policies');
        guard.write('policies', JSON.stringify([...fresh, { id: 'p3' }]), 'Policies');
        expect(JSON.parse(storage.getItem('policies')).map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    });

    it('baselines are per owner: another workspace syncing the same key does not mask staleness', () => {
        const storage = memoryStorage({ links: '[]' });
        const staleOwner = createCollectionGuard(storage);
        const freshOwner = createCollectionGuard(storage);
        staleOwner.note('links');
        freshOwner.note('links');
        freshOwner.write('links', '[{"id":"x"}]', 'Account links'); // same-tab other workspace
        expect(() => staleOwner.write('links', '[]', 'Account links'))
            .toThrow(CrossTabDivergenceError);
        expect(storage.getItem('links')).toBe('[{"id":"x"}]');
        // Re-syncing (render/re-read) unblocks the stale owner.
        staleOwner.note('links');
        staleOwner.write('links', '[{"id":"x"},{"id":"y"}]', 'Account links');
        expect(storage.getItem('links')).toBe('[{"id":"x"},{"id":"y"}]');
    });

    it('guarded removal refuses over divergence and adopts absence after own removal', () => {
        const storage = memoryStorage({ log: '[{"id":1}]' });
        const guard = createCollectionGuard(storage);
        guard.note('log');
        storage.setItem('log', '[{"id":1},{"id":2}]');
        expect(() => guard.remove('log', 'Import history')).toThrow(CrossTabDivergenceError);
        expect(storage.getItem('log')).toBe('[{"id":1},{"id":2}]');
        guard.note('log');
        guard.remove('log', 'Import history');
        expect(storage.getItem('log')).toBeNull();
        guard.write('log', '[]', 'Import history');
    });

    it('first sight of a key captures the current raw string (no stale copy to protect)', () => {
        const storage = memoryStorage({ fresh: '[{"id":"a"}]' });
        const guard = createCollectionGuard(storage);
        guard.assertUnchanged('fresh', 'Fresh');
        guard.write('fresh', '[{"id":"a"},{"id":"b"}]', 'Fresh');
        expect(storage.getItem('fresh')).toBe('[{"id":"a"},{"id":"b"}]');
    });

    it('append-import from in-memory entries refuses, then preserves the other tab entry after reload', () => {
        const storage = memoryStorage({ entries: '[{"id":"a"}]' });
        const guard = createCollectionGuard(storage);
        guard.note('entries'); // cash-flow load
        const entriesInMemory = [{ id: 'a' }];
        storage.setItem('entries', '[{"id":"a"},{"id":"other-tab"}]');
        const appendNext = [...entriesInMemory, { id: 'imported' }];
        expect(() => guard.write('entries', JSON.stringify(appendNext), 'Cash-flow transactions'))
            .toThrow(/Reload the dashboard/);
        expect(JSON.parse(storage.getItem('entries')).map((e) => e.id)).toEqual(['a', 'other-tab']);
        // Reload: state re-syncs from storage, append now preserves both.
        guard.note('entries');
        const reloaded = JSON.parse(storage.getItem('entries'));
        guard.write('entries', JSON.stringify([...reloaded, { id: 'imported' }]), 'Cash-flow transactions');
        expect(JSON.parse(storage.getItem('entries')).map((e) => e.id))
            .toEqual(['a', 'other-tab', 'imported']);
    });

    it('multi-collection assert-all-first refuses before any write lands', () => {
        const storage = memoryStorage({ a: '[1]', b: '[2]' });
        const guard = createCollectionGuard(storage);
        guard.note('a');
        guard.note('b');
        storage.setItem('b', '[2,3]'); // other tab touched only b
        expect(() => {
            for (const key of ['a', 'b']) guard.assertUnchanged(key, 'Ledger');
            guard.write('a', '[1,9]', 'Ledger');
            guard.write('b', '[2,9]', 'Ledger');
        }).toThrow(CrossTabDivergenceError);
        expect(storage.getItem('a')).toBe('[1]');
        expect(storage.getItem('b')).toBe('[2,3]');
    });
});

describe('persistJson cross-tab guard (default guard)', () => {
    it('throws a labelled divergence error instead of overwriting, and writes after re-sync', () => {
        const storage = memoryStorage({ records: '[{"id":"a"}]' });
        noteCollectionBaseline(storage, 'records');
        storage.setItem('records', '[{"id":"a"},{"id":"b"}]');
        expect(() => persistJson(storage, 'records', [{ id: 'a' }], 'Financial records'))
            .toThrow(/Financial records changed in another tab/);
        expect(storage.getItem('records')).toBe('[{"id":"a"},{"id":"b"}]');
        noteCollectionBaseline(storage, 'records');
        expect(persistJson(storage, 'records', [{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'Financial records'))
            .toBe(true);
        expect(() => assertCollectionUnchanged(storage, 'records', 'Financial records')).not.toThrow();
    });

    it('still returns false (not a divergence throw) for quota and unreadable storage', () => {
        const quota = {
            getItem: () => null,
            setItem: () => { throw new Error('Quota exceeded'); },
            removeItem: () => {},
        };
        expect(persistJson(quota, 'records', [{ id: 'a' }])).toBe(false);
        const unreadable = {
            getItem: () => { throw new Error('Storage unavailable'); },
            setItem: () => {},
            removeItem: () => {},
        };
        expect(persistJson(unreadable, 'records', [{ id: 'a' }])).toBe(false);
    });
});

describe('Wave O1 audit: restore rollback never clobbers cross-tab writes', () => {
    it('preserves a divergence on a key the restore never wrote, rolls back own writes, and does not mask the divergence', () => {
        const storage = memoryStorage({ records: 'old-records', goals: 'old-goals' });
        // Restore confirm syncs baselines to the previewed state.
        noteCollectionBaseline(storage, 'records');
        noteCollectionBaseline(storage, 'goals');
        // Browser phase writes records, then the goals write
        // refuses over a cross-tab write from the server-fetch gap.
        expect(persistJson(storage, 'records', ['restored'], 'Financial records')).toBe(true);
        storage.setItem('goals', 'other-tab-goals');
        expect(() => persistJson(storage, 'goals', ['restored'], 'Saved goals'))
            .toThrow(CrossTabDivergenceError);
        // Rollback restores our records write but must leave the
        // other tab's goals standing, not overwrite them with the
        // pre-restore value.
        const rollback = restoreStorageSnapshot(storage, [['records', 'old-records'], ['goals', 'old-goals']]);
        expect(rollback).toEqual({ ok: true, failedKeys: [] });
        expect(storage.getItem('records')).toBe('old-records');
        expect(storage.getItem('goals')).toBe('other-tab-goals');
        // The divergence is not masked: a save from the stale
        // pre-restore state still refuses until re-sync, then works.
        expect(() => persistJson(storage, 'goals', ['stale'], 'Saved goals'))
            .toThrow(CrossTabDivergenceError);
        noteCollectionBaseline(storage, 'goals');
        expect(persistJson(storage, 'goals', ['other-tab-goals', 'new'], 'Saved goals')).toBe(true);
    });

    it('reports failed and preserves the other tab value when it overwrote a key this restore wrote', () => {
        const storage = memoryStorage({ records: 'old-records' });
        noteCollectionBaseline(storage, 'records');
        expect(persistJson(storage, 'records', ['restored'], 'Financial records')).toBe(true);
        storage.setItem('records', 'other-tab-records');
        const rollback = restoreStorageSnapshot(storage, [['records', 'old-records']]);
        expect(rollback).toEqual({ ok: false, failedKeys: ['records'] });
        expect(storage.getItem('records')).toBe('other-tab-records');
    });

    it('still rolls back own writes normally when nothing diverged', () => {
        const storage = memoryStorage({ records: 'old-records', goals: 'old-goals' });
        noteCollectionBaseline(storage, 'records');
        noteCollectionBaseline(storage, 'goals');
        expect(persistJson(storage, 'records', ['restored'], 'Financial records')).toBe(true);
        expect(persistJson(storage, 'goals', ['restored'], 'Saved goals')).toBe(true);
        const rollback = restoreStorageSnapshot(storage, [['records', 'old-records'], ['goals', 'old-goals']]);
        expect(rollback).toEqual({ ok: true, failedKeys: [] });
        expect(storage.getItem('records')).toBe('old-records');
        expect(storage.getItem('goals')).toBe('old-goals');
        // Rolled-back state is the sync point: the next save proceeds.
        expect(persistJson(storage, 'records', ['old-records', 'new'], 'Financial records')).toBe(true);
    });
});

describe('Wave O1 audit wiring', () => {
    it('sync-run rollback restores absence for the first-ever history instead of serializing null', () => {
        const connections = read('account-connections-workspace.js');
        expect(connections).toContain("collectionGuard.remove(SYNC_HISTORY_KEY, 'Account sync history')");
        expect(connections).toContain('if (history === null)');
    });

    it('import-history clear syncs the guard baseline to the confirmed log before removing', () => {
        const mission6 = read('mission6-views.js');
        const confirmCheck = mission6.indexOf('localStorage.getItem(IMPORT_HISTORY_KEY) !== historyBaseline');
        const sync = mission6.indexOf('noteCollectionBaseline(localStorage, IMPORT_HISTORY_KEY, historyBaseline)');
        const clear = mission6.indexOf('clearImportHistory(localStorage)');
        expect(confirmCheck).toBeGreaterThan(-1);
        expect(sync).toBeGreaterThan(confirmCheck);
        expect(clear).toBeGreaterThan(sync);
    });
});

describe('Wave N1 wiring', () => {
    it('cash-flow entries/budgets baseline at load and guard every whole-collection save', () => {
        const cashflow = read('cashflow.js');
        expect(cashflow).toContain('collectionGuard.note(STORAGE_KEY, raw)');
        expect(cashflow).toContain('collectionGuard.note(BUDGET_STORAGE_KEY, raw)');
        expect(cashflow).toContain("collectionGuard.write(STORAGE_KEY, JSON.stringify(validated), 'Cash-flow transactions')");
        expect(cashflow).toContain("collectionGuard.write(BUDGET_STORAGE_KEY, JSON.stringify(validated), 'Saved budgets')");
        // Append-import builds next from in-memory entries and goes
        // through the guarded save().
        expect(cashflow).toContain('const next = appendMode ? [...entries, ...imported] : imported;');
        expect(cashflow).toContain('if (!save(next))');
    });

    it('investment CSV append/replace baselines at preview and asserts at commit', () => {
        const csv = read('investment-csv-workspace.js');
        expect(csv).toContain('for (const key of Object.values(STORAGE_KEYS)) collectionGuard.note(key);');
        expect(csv).toContain('collectionGuard.assertUnchanged(STORAGE_KEYS[collection]');
        expect(csv.indexOf('collectionGuard.assertUnchanged'))
            .toBeLessThan(csv.indexOf('collectionGuard.write(STORAGE_KEYS[collection]'));
    });

    it('restore preview baselines every replaceable key, refuses on change, then syncs baselines', () => {
        const app = read('app.js');
        expect(app).toContain('function restoreGuardedKeys()');
        expect(app).toContain('const restorePreviewBaseline = new Map(');
        const confirm = app.indexOf('const replacementConfirmed = await restorePreviewConfirmer.confirm');
        const refuse = app.indexOf('Workspace data changed in another tab while the restore preview was open');
        const marker = app.indexOf("markRestorePhase('prepared')");
        const sync = app.indexOf('for (const key of restoreGuardedKeys()) noteCollectionBaseline(localStorage, key);');
        expect(confirm).toBeGreaterThan(-1);
        expect(refuse).toBeGreaterThan(confirm);
        expect(sync).toBeGreaterThan(refuse);
        expect(marker).toBeGreaterThan(sync);
        // Preview divergence is computed from a fresh records read,
        // not the possibly stale in-memory copy — and that read
        // must not sync the guard baseline (Wave O1), or cancelling
        // the preview would mask predating divergence.
        expect(app).toContain('compareBackupWithCurrent(backup, readPrivateRecords({ syncBaseline: false }))');
        expect(app).toContain('function readPrivateRecords({ syncBaseline = true } = {})');
    });

    it('app records/goals sync points note baselines and surface divergence with reload guidance', () => {
        const app = read('app.js');
        expect(app).toContain('noteCollectionBaseline(localStorage, STORAGE_KEY)');
        expect(app).toContain('noteCollectionBaseline(localStorage, GOALS_STORAGE_KEY)');
        expect(app).toContain('error instanceof CrossTabDivergenceError');
    });

    it('every whole-collection workspace save goes through its owner guard', () => {
        for (const file of [
            'account-connections-workspace.js',
            'account-linking-workspace.js',
            'family-shared-ownership-workspace.js',
            'illiquid-assets-workspace.js',
            'instrument-classification-workspace.js',
            'investment-cash-workspace.js',
            'investment-corporate-actions-workspace.js',
            'investment-exposure-policy-workspace.js',
            'investment-exposure-workspace.js',
            'investment-statement-reconciliation-workspace.js',
            'investment-workspace.js',
            'ledger-finding-evidence-workspace.js',
            'ledger-import-templates-workspace.js',
            'ledger-pending-review-workspace.js',
            'ledger-reconciliation-findings-log-workspace.js',
            'ledger-reconciliation-history-workspace.js',
            'obligations-register-workspace.js',
        ]) {
            const source = read(file);
            expect(source, file).toContain('createCollectionGuard');
            expect(source, file).toContain('collectionGuard.note(');
            expect(source, file).toContain('collectionGuard.write(');
        }
    });

    it('allocation/concentration keep prepare-baseline semantics through the guard', () => {
        const allocation = read('investment-allocation-workspace.js');
        expect(allocation).toContain('collectionGuard.note(POLICY_KEY, policyStorageBaseline)');
        expect(allocation).toContain("collectionGuard.write(POLICY_KEY, JSON.stringify(validated), 'Allocation policies')");
        const concentration = read('investment-concentration-workspace.js');
        expect(concentration).toContain('collectionGuard.note(POLICY_KEY, baseline)');
        expect(concentration).toContain("collectionGuard.write(POLICY_KEY, JSON.stringify(validated), 'Concentration policies')");
    });

    it('server concurrency token semantics are preserved', () => {
        const app = read('app.js');
        expect(app).toContain("window.addEventListener('pfo:database-updated'");
        expect(app).toContain('databaseLastKnownUpdatedAt = event.detail.updatedAt;');
        expect(app).toContain('expectedUpdatedAt: databaseLastKnownUpdatedAt');
    });
});
