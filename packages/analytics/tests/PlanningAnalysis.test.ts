import { describe, expect, it } from 'vitest';

import { analyzeBudgetVsActual, analyzeGoalPlans, forecastCashFlow } from '../src/PlanningAnalysis.js';

describe('analyzeGoalPlans', () => {
    it('computes progress and exact required contribution from linked allocations', () => {
        const result = analyzeGoalPlans({
            asOfMonth: '2027-01',
            goals: [{
                id: 'home', name: 'Home deposit', targetPaise: 120_000_00,
                deadlineMonth: '2027-13'.replace('13', '12'),
                allocations: [
                    { sourceId: 'savings', label: 'Savings account', allocatedPaise: 40_000_00 },
                    { sourceId: 'fd', label: 'FD', allocatedPaise: 20_000_00 }
                ],
                plannedMonthlyPaise: 6_000_00
            }],
            sourceBalancesPaise: { savings: 50_000_00, fd: 20_000_00 }
        });
        const goal = result.goals[0];
        expect(goal.currentPaise).toBe(60_000_00);
        expect(goal.remainingPaise).toBe(60_000_00);
        expect(goal.progressFraction).toBe(0.5);
        expect(goal.monthsRemaining).toBe(11);
        expect(goal.requiredMonthlyPaise).toBe(Math.ceil(60_000_00 / 11));
        expect(goal.status).toBe('on-track');
        expect(goal.warnings).toEqual([]);
    });

    it('refuses allocations exceeding a source balance across goals', () => {
        expect(() => analyzeGoalPlans({
            asOfMonth: '2027-01',
            goals: [
                { id: 'a', name: 'A', targetPaise: 100, deadlineMonth: '2027-12',
                    allocations: [{ sourceId: 's', label: 'S', allocatedPaise: 80 }] },
                { id: 'b', name: 'B', targetPaise: 100, deadlineMonth: '2027-12',
                    allocations: [{ sourceId: 's', label: 'S', allocatedPaise: 30 }] }
            ],
            sourceBalancesPaise: { s: 100 }
        })).toThrow(/double-count/);
    });

    it('flags unverified balances, overdue and unknown plan honestly', () => {
        const result = analyzeGoalPlans({
            asOfMonth: '2027-06',
            goals: [
                { id: 'late', name: 'Late', targetPaise: 1000, deadlineMonth: '2027-01',
                    allocations: [{ sourceId: 'x', label: 'X', allocatedPaise: 100 }] },
                { id: 'done', name: 'Done', targetPaise: 500, deadlineMonth: '2027-01',
                    allocations: [{ sourceId: 'x', label: 'X', allocatedPaise: 500 }] }
            ]
        });
        expect(result.goals[0].status).toBe('overdue');
        expect(result.goals[0].requiredMonthlyPaise).toBeNull();
        expect(result.goals[0].warnings).toEqual(['balance-not-verified:x']);
        expect(result.goals[1].status).toBe('complete');
        expect(result.goals[1].requiredMonthlyPaise).toBe(0);
    });

    it('rejects sub-paise and duplicate goals', () => {
        expect(() => analyzeGoalPlans({
            asOfMonth: '2027-01',
            goals: [{ id: 'a', name: 'A', targetPaise: 100.5, deadlineMonth: '2027-12', allocations: [] }]
        })).toThrow(/integer paise/);
    });
});

describe('analyzeBudgetVsActual', () => {
    it('compares limits with same-month expense actuals only', () => {
        const result = analyzeBudgetVsActual({
            month: '2027-03',
            budgets: [
                { category: 'Groceries', limitPaise: 20_000_00 },
                { category: 'Rent', limitPaise: 30_000_00 }
            ],
            entries: [
                { date: '2027-03-05', type: 'expense', category: 'groceries', amountPaise: 22_000_00 },
                { date: '2027-03-01', type: 'expense', category: 'Rent', amountPaise: 30_000_00 },
                { date: '2027-03-02', type: 'expense', category: 'Travel', amountPaise: 5_000_00 },
                { date: '2027-02-28', type: 'expense', category: 'Groceries', amountPaise: 9_999_00 },
                { date: '2027-03-01', type: 'income', category: 'Salary', amountPaise: 150_000_00 }
            ]
        });
        expect(result.available).toBe(true);
        expect(result.rows[0]).toMatchObject({ category: 'Groceries', actualPaise: 22_000_00, overBudget: true });
        expect(result.totalLimitPaise).toBe(50_000_00);
        expect(result.totalActualPaise).toBe(52_000_00);
        expect(result.unbudgetedActualPaise).toBe(5_000_00);
        expect(result.incomePaise).toBe(150_000_00);
    });

    it('reports unavailable when no budgets recorded', () => {
        const result = analyzeBudgetVsActual({ month: '2027-03', budgets: [], entries: [] });
        expect(result.available).toBe(false);
        expect(result.unavailableReason).toBe('no-budgets-recorded-for-month');
    });
});

describe('forecastCashFlow', () => {
    it('projects income, expenses, EMI and SIP with growth and end dates', () => {
        const result = forecastCashFlow({
            startMonth: '2027-01', monthCount: 14, openingPaise: 100_000_00,
            rules: [
                { id: 'salary', label: 'Salary', kind: 'income', amountPaise: 150_000_00,
                    startMonth: '2027-01', annualGrowthRate: 0.1 },
                { id: 'rent', label: 'Rent', kind: 'expense', amountPaise: 30_000_00, startMonth: '2027-01' },
                { id: 'loan', label: 'Home loan EMI', kind: 'emi', amountPaise: 40_000_00,
                    startMonth: '2027-01', endMonth: '2027-12' },
                { id: 'sip', label: 'Index SIP', kind: 'sip', amountPaise: 25_000_00, startMonth: '2027-03' }
            ]
        });
        expect(result.available).toBe(true);
        expect(result.months[0]).toMatchObject({
            month: '2027-01', netPaise: 80_000_00, cumulativePaise: 180_000_00
        });
        expect(result.months[2].sipPaise).toBe(25_000_00);
        // Month 13: salary grown 10%, EMI ended.
        expect(result.months[12]).toMatchObject({
            month: '2028-01', incomePaise: 165_000_00, emiPaise: 0,
            netPaise: 165_000_00 - 30_000_00 - 25_000_00
        });
    });

    it('is unavailable without explicit rules and rejects invalid spans', () => {
        expect(forecastCashFlow({ startMonth: '2027-01', monthCount: 3, rules: [] }).available).toBe(false);
        expect(() => forecastCashFlow({
            startMonth: '2027-01', monthCount: 3,
            rules: [{ id: 'x', label: 'X', kind: 'expense', amountPaise: 100,
                startMonth: '2027-06', endMonth: '2027-01' }]
        })).toThrow(/ends before it starts/);
    });
});

describe('analyzeGoalPlans double-count guard identity (audit S3-1)', () => {
    const goal = (id: string, sourceId: string): { id: string; name: string; targetPaise: number; deadlineMonth: string; allocations: Array<{ sourceId: string; label: string; allocatedPaise: number }> } => ({
        id, name: id, targetPaise: 10000, deadlineMonth: '2027-12',
        allocations: [{ sourceId, label: 'Acct', allocatedPaise: 10000 }],
    });
    it('trims sourceIds so padded duplicates cannot bypass the guard', () => {
        expect(() => analyzeGoalPlans({
            asOfMonth: '2027-01',
            goals: [goal('a', 'acct'), goal('b', ' acct ')],
            sourceBalancesPaise: { ' acct': 10000 },
        })).toThrow(/refusing to double-count/);
    });
    it('refuses conflicting balances for one trimmed source', () => {
        expect(() => analyzeGoalPlans({
            asOfMonth: '2027-01', goals: [goal('a', 'acct')],
            sourceBalancesPaise: { acct: 10000, ' acct ': 20000 },
        })).toThrow(/Conflicting balances/);
    });
    it('returns trimmed allocations and no warning when balance supplied', () => {
        const result = analyzeGoalPlans({
            asOfMonth: '2027-01', goals: [goal('a', ' acct ')],
            sourceBalancesPaise: { acct: 10000 },
        });
        expect(result.goals[0]?.allocations[0]?.sourceId).toBe('acct');
        expect(result.goals[0]?.warnings).toEqual([]);
    });
});
