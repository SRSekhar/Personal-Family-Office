import { describe, expect, it } from 'vitest';

import { applyLinkedAllocation, forecastRuleEntry, goalPlanInputs, loadBudgetsOrThrow, loadCashFlowEntriesOrThrow, loadSavedGoalsOrThrow, recurringRulesFromEntries, removeLinkedAllocation, renderPlanningSummary, rupeesToPaiseExact } from './planning-workspace.js';
import { GOALS_STORAGE_KEY, isValidSavedGoal, saveSavedGoals } from './goals-storage.js';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, value),
        values,
    };
}

const savedGoal = {
    id: 'g1', name: 'Home', targetAmount: 1000, currentAmount: 400,
    targetDate: '2027-12-31', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('planning workspace adapter', () => {
    it('converts rupees to paise exactly and rejects sub-paise', () => {
        expect(rupeesToPaiseExact(1234.56)).toBe(123456);
        expect(rupeesToPaiseExact(10.001)).toBeNull();
    });

    it('uses linked allocations when present, labelled unlinked otherwise', () => {
        const { inputs } = goalPlanInputs([
            { id: 'a', name: 'A', targetAmount: 1000, currentAmount: 400, targetDate: '2027-12-31',
                linkedAllocations: [{ sourceId: 'savings', label: 'Savings', allocatedPaise: 45000 }] },
            { id: 'b', name: 'B', targetAmount: 2000, currentAmount: 500, targetDate: '2028-06-30' }
        ]);
        expect(inputs[0].allocations[0].sourceId).toBe('savings');
        expect(inputs[0].deadlineMonth).toBe('2027-12');
        expect(inputs[1].allocations[0].allocatedPaise).toBe(50000);
        expect(inputs[1].allocations[0].label).toContain('unlinked');
    });

    it('builds forecast rules from the latest recurring-tagged entry per item', () => {
        const { rules, basisMonth } = recurringRulesFromEntries([
            { id: '1', date: '2027-01-01', type: 'income', category: 'Salary', description: 'Pay', amount: 100000, recurring: true },
            { id: '2', date: '2027-02-01', type: 'income', category: 'Salary', description: 'Pay', amount: 110000, recurring: true },
            { id: '3', date: '2027-02-05', type: 'expense', category: 'Rent', description: 'Rent', amount: 30000, recurring: true },
            { id: '4', date: '2027-02-06', type: 'expense', category: 'Travel', description: 'Trip', amount: 5000, recurring: false }
        ]);
        expect(basisMonth).toBe('2027-02');
        expect(rules).toHaveLength(2);
        expect(rules.find((rule) => rule.kind === 'income').amountPaise).toBe(11000000);
    });

    it('EMI/SIP categories become their own forecast kinds; latest per identity wins', () => {
        const { rules } = recurringRulesFromEntries([
            { id: '1', date: '2026-11-01', type: 'income', category: 'Salary', description: 'Pay', amount: 100000, recurring: true },
            { id: '2', date: '2026-12-01', type: 'expense', category: 'EMI', description: 'Home loan', amount: 25000, recurring: true },
            { id: '3', date: '2026-12-05', type: 'expense', category: 'SIP', description: 'Index fund', amount: 10000, recurring: true },
        ]);
        // Salary rule survives even though it is not from the latest month.
        expect(rules.map((rule) => rule.kind).sort()).toEqual(['emi', 'income', 'sip']);
        const entry = forecastRuleEntry({
            id: 'r1', kind: 'emi', label: 'Car loan', amountRupees: 12345.67, startMonth: '2027-01',
        });
        expect(entry).toMatchObject({ date: '2027-01-01', category: 'EMI', amount: 12345.67, recurring: true });
        expect(() => forecastRuleEntry({
            id: 'r2', kind: 'emi', label: 'X', amountRupees: 10.001, startMonth: '2027-01',
        })).toThrow(/exact to paise/);
    });

    it('linked allocations add, replace by source, and remove', () => {
        const goals = [{ id: 'g1', name: 'Home', targetAmount: 1000, currentAmount: 0,
            targetDate: '2028-01-31', createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z' }];
        const added = applyLinkedAllocation(goals, 'g1',
            { sourceId: 'savings', label: 'Savings', allocatedPaise: 40000 });
        const replaced = applyLinkedAllocation(added, 'g1',
            { sourceId: 'savings', label: 'Savings', allocatedPaise: 45000 });
        expect(replaced[0].linkedAllocations).toEqual(
            [{ sourceId: 'savings', label: 'Savings', allocatedPaise: 45000 }]);
        const removed = removeLinkedAllocation(replaced, 'g1', 'savings');
        expect(removed[0].linkedAllocations).toBeUndefined();
        expect(() => applyLinkedAllocation(goals, 'nope',
            { sourceId: 's', label: 'S', allocatedPaise: 1 })).toThrow(/No saved goal/);
        expect(() => removeLinkedAllocation(goals, 'g1', 'savings')).toThrow(/no allocation/);
    });

    it('supplies recorded source balances (trimmed) for the double-count guard', () => {
        const { inputs, sourceBalancesPaise, warnings } = goalPlanInputs([
            { id: 'a', name: 'A', targetAmount: 100, currentAmount: 0, targetDate: '2027-12-31',
                linkedAllocations: [{ sourceId: ' acct ', label: 'Acct', allocatedPaise: 10000, sourceBalancePaise: 10000 }] },
            { id: 'b', name: 'B', targetAmount: 100, currentAmount: 0, targetDate: '2027-12-31',
                linkedAllocations: [{ sourceId: 'acct', label: 'Acct', allocatedPaise: 10000, sourceBalancePaise: 10000 }] },
            { id: 'c', name: 'C', targetAmount: 100, currentAmount: 50, targetDate: '2027-12-31' },
        ]);
        expect(inputs[0].allocations[0].sourceId).toBe('acct');
        expect(sourceBalancesPaise).toEqual({ acct: 10000, 'goal-current:c': 5000 });
        expect(warnings).toEqual([]);
    });

    it('conflicting recorded balances drop the source and warn, never guess', () => {
        const { sourceBalancesPaise, warnings } = goalPlanInputs([
            { id: 'a', name: 'A', targetAmount: 100, currentAmount: 0, targetDate: '2027-12-31',
                linkedAllocations: [{ sourceId: 'acct', label: 'Acct', allocatedPaise: 1, sourceBalancePaise: 10000 }] },
            { id: 'b', name: 'B', targetAmount: 100, currentAmount: 0, targetDate: '2027-12-31',
                linkedAllocations: [{ sourceId: ' acct', label: 'Acct', allocatedPaise: 1, sourceBalancePaise: 20000 }] },
        ]);
        expect(sourceBalancesPaise).toEqual({});
        expect(warnings.join(' ')).toMatch(/conflicting recorded balances/);
    });

    it('saved-goal validation accepts a source balance and refuses a bad one', () => {
        const goal = { id: 'g', name: 'G', targetAmount: 100, currentAmount: 0,
            targetDate: '2027-12-31', createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            linkedAllocations: [{ sourceId: 'acct', label: 'Acct', allocatedPaise: 1, sourceBalancePaise: 100 }] };
        expect(isValidSavedGoal(goal)).toBe(true);
        expect(isValidSavedGoal({ ...goal, linkedAllocations: [
            { ...goal.linkedAllocations[0], sourceBalancePaise: -1 }] })).toBe(false);
    });
});

describe('planning workspace storage wiring', () => {
    it('unwraps { ok, records } so saved goals actually reach the plan', () => {
        const storage = memoryStorage();
        expect(saveSavedGoals(storage, [savedGoal])).toBe(true);
        const goals = loadSavedGoalsOrThrow(storage);
        expect(goals).toEqual([savedGoal]);
        // Allocation CRUD round-trips through persistence.
        const withAllocation = applyLinkedAllocation(goals, 'g1',
            { sourceId: 'savings', label: 'Savings', allocatedPaise: 40000, sourceBalancePaise: 50000 });
        expect(saveSavedGoals(storage, withAllocation)).toBe(true);
        expect(loadSavedGoalsOrThrow(storage)[0].linkedAllocations)
            .toEqual([{ sourceId: 'savings', label: 'Savings', allocatedPaise: 40000, sourceBalancePaise: 50000 }]);
        const removed = removeLinkedAllocation(loadSavedGoalsOrThrow(storage), 'g1', 'savings');
        expect(saveSavedGoals(storage, removed)).toBe(true);
        expect(loadSavedGoalsOrThrow(storage)[0].linkedAllocations).toBeUndefined();
    });

    it('fails closed on unreadable goals instead of treating them as none', () => {
        const storage = memoryStorage({ [GOALS_STORAGE_KEY]: '[{"id":' });
        expect(() => loadSavedGoalsOrThrow(storage)).toThrow(/left untouched/);
        const invalid = memoryStorage({ [GOALS_STORAGE_KEY]: JSON.stringify([{ ...savedGoal, targetAmount: 0 }]) });
        expect(() => loadSavedGoalsOrThrow(invalid)).toThrow(/left untouched/);
    });

    it('fails closed on corrupt cash-flow and budget data', () => {
        expect(() => loadCashFlowEntriesOrThrow(memoryStorage({ 'pfo-os.cash-flow.v1': 'not json' })))
            .toThrow(/left untouched/);
        expect(() => loadCashFlowEntriesOrThrow(memoryStorage({
            'pfo-os.cash-flow.v1': JSON.stringify([{ id: 'e', date: '2026-02-30', type: 'expense', category: 'Food', description: 'x', amount: 1, recurring: false }]),
        }))).toThrow(/left untouched/);
        expect(() => loadBudgetsOrThrow(memoryStorage({ 'pfo-os.cash-flow-budgets.v1': '{"month":1}' })))
            .toThrow(/left untouched/);
        expect(loadCashFlowEntriesOrThrow(memoryStorage())).toEqual([]);
        expect(loadBudgetsOrThrow(memoryStorage())).toEqual([]);
    });

    it('rejects unsafe paise magnitudes instead of poisoning the plan', () => {
        expect(rupeesToPaiseExact(1e20)).toBeNull();
        expect(rupeesToPaiseExact(90071992547410.92)).toBeNull();
    });

    it('renders goal, budget and forecast lines from persisted records', () => {
        const storage = memoryStorage({
            [GOALS_STORAGE_KEY]: JSON.stringify([savedGoal]),
            'pfo-os.cash-flow-budgets.v1': JSON.stringify([{ month: '2026-12', category: 'Food', amount: 10000 }]),
            'pfo-os.cash-flow.v1': JSON.stringify([
                { id: 'e1', date: '2026-12-05', type: 'expense', category: 'Food', description: 'Groceries', amount: 12000, recurring: false },
                { id: 'e2', date: '2026-12-01', type: 'income', category: 'Salary', description: 'Pay', amount: 100000, recurring: true },
            ]),
        });
        const elements = new Map();
        const makeElement = () => ({
            children: [], dataset: {}, value: '', textContent: '',
            replaceChildren() { this.children = []; },
            append(...nodes) { this.children.push(...nodes); },
        });
        for (const selector of ['#planning-summary', '#planning-allocation-goal', '#planning-allocation-rows']) {
            elements.set(selector, makeElement());
        }
        const documentRef = {
            querySelector: (selector) => elements.get(selector) ?? null,
            createElement: () => makeElement(),
        };
        renderPlanningSummary(documentRef, storage, new Date(2026, 11, 20));
        const lines = elements.get('#planning-summary').children.map((item) => item.textContent);
        expect(lines.join('\n')).toMatch(/Home: ₹400\.00 of ₹1,000\.00 \(40\.0%\)/);
        expect(lines.join('\n')).toMatch(/Budget 2026-12: ₹12,000\.00 spent of ₹10,000\.00 budgeted/);
        expect(lines.join('\n')).toMatch(/Food over budget by ₹2,000\.00/);
        expect(lines.join('\n')).toMatch(/Forecast .*12-month net/);
        // Goal is offered in the allocation editor.
        expect(elements.get('#planning-allocation-goal').children.map((option) => option.value)).toEqual(['g1']);
    });

    it('states unreadable data and sub-paise storage refusal instead of hiding them', () => {
        const storage = memoryStorage({
            [GOALS_STORAGE_KEY]: 'corrupt',
            'pfo-os.cash-flow-budgets.v1': JSON.stringify([{ month: '2026-12', category: 'Food', amount: 10.001 }]),
            'pfo-os.cash-flow.v1': JSON.stringify([
                { id: 'e1', date: '2026-12-05', type: 'expense', category: 'Food', description: 'x', amount: 10.001, recurring: false },
            ]),
        });
        const elements = new Map();
        const makeElement = () => ({
            children: [], dataset: {}, value: '', textContent: '',
            replaceChildren() { this.children = []; },
            append(...nodes) { this.children.push(...nodes); },
        });
        for (const selector of ['#planning-summary', '#planning-allocation-goal', '#planning-allocation-rows']) {
            elements.set(selector, makeElement());
        }
        renderPlanningSummary({
            querySelector: (selector) => elements.get(selector) ?? null,
            createElement: () => makeElement(),
        }, storage, new Date(2026, 11, 20));
        const text = elements.get('#planning-summary').children.map((item) => item.textContent).join('\n');
        expect(text).toMatch(/Goals: unavailable/);
        expect(text).not.toMatch(/none recorded yet/);
        // Ruling 5B: sub-paise budgets/entries now fail storage
        // validation outright, so they surface as unavailable data
        // (left untouched for backup recovery), not excluded rows.
        expect(text).toMatch(/Budget 2026-12: unavailable — Saved budget data could not be validated/);
        expect(text).toMatch(/Cash flow: unavailable — Saved cash-flow data could not be validated/);
    });
});
