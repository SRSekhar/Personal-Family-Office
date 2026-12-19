import { describe, expect, it } from 'vitest';

import { goalPlanInputs, recurringRulesFromEntries, rupeesToPaiseExact } from './planning-workspace.js';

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

    it('builds forecast rules only from latest-month recurring-tagged entries', () => {
        const { rules, basisMonth } = recurringRulesFromEntries([
            { id: '1', date: '2027-01-01', type: 'income', category: 'Salary', description: 'Pay', amount: 100000, recurring: true },
            { id: '2', date: '2027-02-01', type: 'income', category: 'Salary', description: 'Pay', amount: 110000, recurring: true },
            { id: '3', date: '2027-02-05', type: 'expense', category: 'Rent', description: 'Rent', amount: 30000, recurring: true },
            { id: '4', date: '2027-02-06', type: 'expense', category: 'Travel', description: 'Trip', amount: 5000, recurring: false }
        ]);
        expect(basisMonth).toBe('2027-02');
        expect(rules).toHaveLength(2);
        expect(rules[0].amountPaise).toBe(11000000);
    });
});
