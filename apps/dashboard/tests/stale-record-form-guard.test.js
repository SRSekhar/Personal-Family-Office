import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    StaleRecordFormError,
    assertRecordFormUnchanged,
    captureRecordFormBaseline,
    createCollectionGuard,
    findStoredCollectionRecord,
} from '../storage.js';

/**
 * Wave O2 regression coverage: record-level stale-form overwrites,
 * the Wave N1 residual. A form populated from a record must refuse
 * to save over a version of that record changed since the form was
 * opened — the shape the whole-collection guard cannot see when
 * the save handler fresh-reads (re-baselining) or a re-sync
 * re-baselined the collection while the form stayed open. A direct
 * setItem on the shared storage simulates the other tab's write.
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

describe('captureRecordFormBaseline / assertRecordFormUnchanged', () => {
    it('allows an unchanged record, including validator key-order rebuilds', () => {
        const baseline = captureRecordFormBaseline({
            id: 'a', name: 'Policy', nominees: [{ name: 'N', shareBasisPoints: 5000 }],
            notes: undefined,
        });
        expect(() => assertRecordFormUnchanged(baseline, {
            nominees: [{ shareBasisPoints: 5000, name: 'N' }], name: 'Policy', id: 'a',
        }, 'This policy')).not.toThrow();
    });

    it('refuses a changed, vanished or unverifiable record with reload guidance', () => {
        const baseline = captureRecordFormBaseline({ id: 'a', amount: 100 });
        for (const current of [{ id: 'a', amount: 200 }, null, undefined]) {
            expect(() => assertRecordFormUnchanged(baseline, current, 'This obligation'))
                .toThrow(StaleRecordFormError);
            expect(() => assertRecordFormUnchanged(baseline, current, 'This obligation'))
                .toThrow(/changed since you opened it for editing \(in another tab or workspace\), so nothing was saved\. Reload the dashboard/);
        }
    });

    it('a new-record form (null baseline) never refuses', () => {
        expect(captureRecordFormBaseline(null)).toBeNull();
        expect(captureRecordFormBaseline(undefined)).toBeNull();
        expect(() => assertRecordFormUnchanged(null, { id: 'x' }, 'This record')).not.toThrow();
        expect(() => assertRecordFormUnchanged(null, null, 'This record')).not.toThrow();
    });

    it('nested and array changes are detected', () => {
        const baseline = captureRecordFormBaseline({ id: 'a', shares: [{ memberId: 'm', basisPoints: 5000 }] });
        expect(() => assertRecordFormUnchanged(baseline,
            { id: 'a', shares: [{ memberId: 'm', basisPoints: 6000 }] }, 'This asset'))
            .toThrow(StaleRecordFormError);
        expect(() => assertRecordFormUnchanged(baseline,
            { id: 'a', shares: [] }, 'This asset')).toThrow(StaleRecordFormError);
    });
});

describe('findStoredCollectionRecord', () => {
    it('finds, reports absence, and fails closed (undefined) on corrupt storage', () => {
        const storage = memoryStorage({ goals: '[{"id":"g1","name":"A"}]' });
        expect(findStoredCollectionRecord(storage, 'goals', (g) => g.id === 'g1'))
            .toEqual({ id: 'g1', name: 'A' });
        expect(findStoredCollectionRecord(storage, 'goals', (g) => g.id === 'nope')).toBeNull();
        expect(findStoredCollectionRecord(storage, 'absent', () => true)).toBeNull();
        storage.setItem('goals', '{not json');
        expect(findStoredCollectionRecord(storage, 'goals', () => true)).toBeUndefined();
        storage.setItem('goals', '{"id":"g1"}');
        expect(findStoredCollectionRecord(storage, 'goals', () => true)).toBeUndefined();
    });

    it('does not note a collection baseline, so N1 divergence stays visible', () => {
        const storage = memoryStorage({ records: '[{"id":"a","value":1}]' });
        const guard = createCollectionGuard(storage);
        guard.note('records'); // load in this tab
        storage.setItem('records', '[{"id":"a","value":2}]'); // other tab
        // The form assert reads the fresh record without syncing…
        const current = findStoredCollectionRecord(storage, 'records', (r) => r.id === 'a');
        expect(current.value).toBe(2);
        // …so the whole-collection save still refuses.
        expect(guard.diverged('records')).toBe(true);
        expect(() => guard.write('records', '[{"id":"a","value":1}]', 'Financial records'))
            .toThrow(/changed in another tab/);
        expect(storage.getItem('records')).toBe('[{"id":"a","value":2}]');
    });
});

describe('stale-form save shapes', () => {
    it('fresh-read owner: stale form fields refuse over the other tab edit, storage untouched', () => {
        const storage = memoryStorage({
            policies: JSON.stringify([{ id: 'p1', sumAssuredPaise: 100 }, { id: 'p2', sumAssuredPaise: 50 }]),
        });
        const guard = createCollectionGuard(storage);
        // Form opened from the stored policy.
        const opened = JSON.parse(storage.getItem('policies')).find((p) => p.id === 'p1');
        const baseline = captureRecordFormBaseline(opened);
        // Other tab edits the same policy.
        storage.setItem('policies', JSON.stringify(
            [{ id: 'p1', sumAssuredPaise: 200 }, { id: 'p2', sumAssuredPaise: 50 }]));
        // Save handler fresh-reads (collection guard re-baselines and
        // would pass) — the record assert is what refuses.
        const fresh = JSON.parse(storage.getItem('policies'));
        guard.note('policies');
        expect(() => {
            assertRecordFormUnchanged(baseline, fresh.find((p) => p.id === 'p1'), 'This policy');
            guard.write('policies', JSON.stringify(
                fresh.map((p) => (p.id === 'p1' ? { ...p, sumAssuredPaise: 100 } : p))), 'Policies');
        }).toThrow(StaleRecordFormError);
        expect(JSON.parse(storage.getItem('policies'))[0].sumAssuredPaise).toBe(200);
    });

    it('fresh-read owner: an unrelated record changing does not block the save', () => {
        const storage = memoryStorage({
            policies: JSON.stringify([{ id: 'p1', sumAssuredPaise: 100 }, { id: 'p2', sumAssuredPaise: 50 }]),
        });
        const guard = createCollectionGuard(storage);
        const baseline = captureRecordFormBaseline({ id: 'p1', sumAssuredPaise: 100 });
        storage.setItem('policies', JSON.stringify(
            [{ id: 'p1', sumAssuredPaise: 100 }, { id: 'p2', sumAssuredPaise: 75 }]));
        const fresh = JSON.parse(storage.getItem('policies'));
        guard.note('policies');
        assertRecordFormUnchanged(baseline, fresh.find((p) => p.id === 'p1'), 'This policy');
        guard.write('policies', JSON.stringify(
            fresh.map((p) => (p.id === 'p1' ? { ...p, sumAssuredPaise: 150 } : p))), 'Policies');
        expect(JSON.parse(storage.getItem('policies')))
            .toEqual([{ id: 'p1', sumAssuredPaise: 150 }, { id: 'p2', sumAssuredPaise: 75 }]);
    });

    it('stateful owner re-synced while the form stayed open still refuses', () => {
        const storage = memoryStorage({ entries: '[{"id":"e1","amount":10}]' });
        const guard = createCollectionGuard(storage);
        guard.note('entries'); // load
        const baseline = captureRecordFormBaseline({ id: 'e1', amount: 10 }); // form opened
        storage.setItem('entries', '[{"id":"e1","amount":20}]'); // other tab / restore
        guard.note('entries'); // reload re-syncs state + baseline; form fields stay stale
        const current = findStoredCollectionRecord(storage, 'entries', (e) => e.id === 'e1');
        expect(() => assertRecordFormUnchanged(baseline, current, 'This cash-flow transaction'))
            .toThrow(StaleRecordFormError);
        expect(storage.getItem('entries')).toBe('[{"id":"e1","amount":20}]');
    });

    it('own-tab legitimate edit flow: save, re-open, save again', () => {
        const storage = memoryStorage({ goals: '[{"id":"g1","targetAmount":100}]' });
        const guard = createCollectionGuard(storage);
        guard.note('goals');
        let baseline = captureRecordFormBaseline({ id: 'g1', targetAmount: 100 });
        assertRecordFormUnchanged(baseline,
            findStoredCollectionRecord(storage, 'goals', (g) => g.id === 'g1'), 'This saved goal');
        guard.write('goals', '[{"id":"g1","targetAmount":150}]', 'Saved goals');
        // Re-opening captures the saved record; the next edit saves.
        baseline = captureRecordFormBaseline({ id: 'g1', targetAmount: 150 });
        assertRecordFormUnchanged(baseline,
            findStoredCollectionRecord(storage, 'goals', (g) => g.id === 'g1'), 'This saved goal');
        guard.write('goals', '[{"id":"g1","targetAmount":200}]', 'Saved goals');
        expect(storage.getItem('goals')).toBe('[{"id":"g1","targetAmount":200}]');
    });
});

describe('Wave O2 wiring', () => {
    it('app records/goals capture at form-open and assert against fresh storage at save/delete', () => {
        const app = read('app.js');
        expect(app).toContain('editingRecordBaseline = captureRecordFormBaseline(record);');
        expect(app).toContain('editingGoalBaseline = captureRecordFormBaseline(goal);');
        expect(app).toContain('assertRecordFormUnchanged(editingRecordBaseline,');
        expect(app).toContain('assertRecordFormUnchanged(editingGoalBaseline,');
        expect(app).toContain('findStoredCollectionRecord(localStorage, STORAGE_KEY');
        expect(app).toContain('findStoredCollectionRecord(localStorage, GOALS_STORAGE_KEY');
        // Restore-preview read must not re-baseline records it does
        // not sync into memory.
        expect(app).toContain('compareBackupWithCurrent(backup, readPrivateRecords({ syncBaseline: false }))');
        // Historical snapshot capture refuses over diverged records;
        // removal baselines history across the confirmation.
        expect(app).toContain("assertCollectionUnchanged(localStorage, STORAGE_KEY, 'Financial records');");
        expect(app).toContain('const historyBaseline = localStorage.getItem(HISTORICAL_STORAGE_KEY);');
    });

    it('cash-flow entry and budget edits capture at begin-edit and assert at submit', () => {
        const cashflow = read('cashflow.js');
        expect(cashflow).toContain('editingEntryBaseline = captureRecordFormBaseline(entry);');
        expect(cashflow).toContain('editingBudgetBaseline = captureRecordFormBaseline(budgets.find(');
        expect(cashflow).toContain('assertRecordFormUnchanged(editingEntryBaseline,');
        expect(cashflow).toContain('assertRecordFormUnchanged(editingBudgetBaseline,');
        // Fresh lookup goes through the same validators, without
        // noting a collection baseline.
        expect(cashflow).toContain('validateCashFlowEntries(JSON.parse(raw)).find((item) => item.id === id)');
        expect(cashflow).not.toContain('collectionGuard.note(STORAGE_KEY, windowRef.localStorage.getItem');
    });

    it('fresh-read edit forms assert the opened record before overwriting it', () => {
        const obligations = read('obligations-register-workspace.js');
        expect(obligations).toContain('editingPolicyBaseline = captureRecordFormBaseline(policy);');
        expect(obligations).toContain('editingNominationBaseline = captureRecordFormBaseline(nomination);');
        expect(obligations).toContain('editingObligationBaseline = captureRecordFormBaseline(obligation);');
        expect(obligations).toContain('assertRecordFormUnchanged(baseline, existing,');
        // Deletes assert the record as last rendered.
        expect(obligations).toContain("renderedBaselines.get('policy:' + policy.id)");
        expect(obligations).toContain("renderedBaselines.get('nomination:' + nomination.id)");
        expect(obligations).toContain("renderedBaselines.get('obligation:' + obligation.id)");

        const illiquid = read('illiquid-assets-workspace.js');
        expect(illiquid).toContain('editingAssetBaseline = captureRecordFormBaseline(asset);');
        expect(illiquid).toContain('assertRecordFormUnchanged(editingAssetBaseline, existing,');
        expect(illiquid).toContain('SUBCOLLECTION_REPLACE_KINDS.includes(kind)');
        expect(illiquid).toContain('assertRecordFormUnchanged(subcollectionAssetBaseline, current,');
        expect(illiquid).toContain('renderedItemBaselines.get(button.dataset.itemId)');

        const templates = read('ledger-import-templates-workspace.js');
        expect(templates).toContain('editingTemplateBaseline = captureRecordFormBaseline(template);');
        expect(templates).toContain('assertRecordFormUnchanged(editingTemplateBaseline, existing,');
    });

    it('pending-review decides from the fresh item after asserting the rendered baseline', () => {
        const pending = read('ledger-pending-review-workspace.js');
        const assertAt = pending.indexOf('assertRecordFormUnchanged(captureRecordFormBaseline(item), current,');
        const transitionAt = pending.indexOf('const updatedItem = transitionItem(current, action,');
        expect(assertAt).toBeGreaterThan(-1);
        expect(transitionAt).toBeGreaterThan(assertAt);
        expect(pending).not.toContain('= transitionItem(item, action,');
    });

    it('planning allocation removal asserts the rendered allocation', () => {
        const planning = read('planning-workspace.js');
        expect(planning).toContain('renderedAllocationBaselines.set(goal.id');
        expect(planning).toContain('renderedAllocationBaselines.get(button.dataset.allocationGoal');
        expect(planning).toContain('currentAllocation, \'This linked allocation\');');
    });
});

describe('Wave P2 stale-latest policy forms', () => {
    it('refuses to append a stale version over a newer latest, allows unchanged latest', () => {
        const v2 = { id: 'p2', policySetId: 'set-1', version: 2, targets: [{ key: 'Equity', weightPercent: 60 }] };
        const baseline = captureRecordFormBaseline(v2);
        const latestOf = (policies) => [...policies].sort((a, b) => b.version - a.version)[0] ?? null;
        // Unchanged latest: the append proceeds.
        expect(() => assertRecordFormUnchanged(baseline, latestOf([v2]),
            'The latest allocation policy version')).not.toThrow();
        // Another tab appended v3 since the form was populated from
        // v2: saving the stale form would make it v4 and silently
        // supersede v3, so it refuses.
        const v3 = { ...v2, id: 'p3', version: 3, targets: [{ key: 'Equity', weightPercent: 70 }] };
        expect(() => assertRecordFormUnchanged(baseline, latestOf([v2, v3]),
            'The latest allocation policy version')).toThrow(StaleRecordFormError);
        // The set vanished entirely: also refuses.
        expect(() => assertRecordFormUnchanged(baseline, latestOf([]),
            'The latest allocation policy version')).toThrow(StaleRecordFormError);
    });

    it('wires capture-at-populate and assert-at-save in all three policy workspaces', () => {
        for (const [file, label] of [
            ['investment-allocation-workspace.js', 'The latest allocation policy version'],
            ['investment-concentration-workspace.js', 'The latest concentration policy version'],
            ['investment-exposure-policy-workspace.js', 'The latest exposure policy version'],
        ]) {
            const source = read(file);
            expect(source, file).toContain('populatedPolicyBaseline');
            expect(source, file).toMatch(/captureRecordFormBaseline\((selected|latest)\)/);
            expect(source, file).toContain("assertRecordFormUnchanged(populatedPolicyBaseline.baseline");
            expect(source, file).toContain(label);
        }
        // Exposure loads by policy id, so it captures the latest of
        // the set, not the loaded (possibly older) version, and
        // clears the baseline after its own save + form reset.
        const exposure = read('investment-exposure-policy-workspace.js');
        expect(exposure).toContain('captureRecordFormBaseline(latest)');
        expect(exposure).toContain('populatedPolicyBaseline = null;');
    });
});
