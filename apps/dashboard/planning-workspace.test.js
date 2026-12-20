import { describe, expect, it } from 'vitest';

import { applyLinkedAllocation, forecastRuleEntry, goalPlanInputs, recurringRulesFromEntries, removeLinkedAllocation, rupeesToPaiseExact } from './planning-workspace.js';
import { isValidSavedGoal } from './goals-storage.js';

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
