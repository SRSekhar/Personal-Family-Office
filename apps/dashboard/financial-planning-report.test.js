import { describe, expect, it } from 'vitest';
import {
    buildFinancialPlanningReport,
    buildFinancialPlanningReportHtml,
    rupeesToPaise,
} from './financial-planning-report.js';

// Hand-computed reference figures (independent Python mirror):
// House-deposit goal: current ₹1,000, ₹100/month, 12% return, 12 months
//   -> projected ₹2,384.64, shortfall ₹15.36, required monthly ₹101.22.
//   Sensitivity: base ₹2,384.64; return 13% -> ₹2,399.94; return 11% ->
//   ₹2,369.35; contribution +10% -> ₹2,511.13 (only on-track scenario);
//   contribution -10% -> ₹2,258.19; inflation +1pp on target -> ₹2,568.
// Emergency reserve: ₹9,000 liquid / ₹3,000 monthly expenses -> 3 months;
//   6-month target shortfall ₹9,000. Savings rate on ₹10,000 income and
//   ₹3,000 expenses is 0.7.
// FIRE ages (age 40, portfolio ₹1,000,000, annual ₹100,000, 7% return,
// 4% inflation, spending ₹100,000/yr, 4% withdrawal): age 50 projected
// ₹3,348,796.15 vs target ₹3,700,610.71 (not on track); age 55 projected
// ₹5,271,933.74 vs ₹4,502,358.76 (on track); age 60 projected
// ₹7,969,233.69 vs ₹5,477,807.86 (on track).

function baseInput(overrides = {}) {
    return {
        goals: [
            {
                id: 'goal-1',
                name: 'House deposit',
                targetAmount: 2400,
                currentAmount: 1000,
                targetDate: '2027-12-01',
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                priority: 'high',
                monthlyContributionPaise: 10000,
                annualContributionGrowthRate: 0,
            },
        ],
        records: [
            { id: 'r-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 9000 },
            {
                id: 'r-2',
                name: 'Home loan',
                category: 'Home loan',
                type: 'liability',
                value: 25000,
            },
        ],
        cashFlowEntries: [
            {
                id: 'c-1',
                date: '2026-12-01',
                type: 'income',
                category: 'Salary',
                description: 'Pay',
                amount: 10000,
                recurring: true,
            },
            {
                id: 'c-2',
                date: '2026-12-05',
                type: 'expense',
                category: 'Groceries',
                description: 'Food',
                amount: 3000,
                recurring: false,
            },
        ],
        assumptions: { expectedAnnualReturn: 0.12, annualInflationRate: 0.06 },
        asOfDate: '2026-12-01',
        generatedAt: '2026-12-01T00:00:00.000Z',
        ...overrides,
    };
}

describe('financial planning report adapter', () => {
    it('converts rupees to paise exactly and refuses sub-paise amounts', () => {
        expect(rupeesToPaise(19.99, 'amount')).toBe(1999);
        expect(() => rupeesToPaise(100.005, 'amount')).toThrow(RangeError);
        expect(() => rupeesToPaise(-1, 'amount')).toThrow(RangeError);
    });

    it('builds the report with hand-computed goal, reserve and savings figures', () => {
        const report = buildFinancialPlanningReport(baseInput());
        const goal = report.goals[0];
        expect(goal.projectedPaise).toBe(238464);
        expect(goal.shortfallPaise).toBe(1536);
        expect(goal.requiredMonthlyContributionPaise).toBe(10122);
        expect(goal.isOnTrack).toBe(false);
        // 7 one-at-a-time rows (incl. symmetric inflation -1pp); on
        // track: contribution +10% and inflation -1pp. Inflation rows
        // move the nominal target by the delta only (242,264), not the
        // old double-counted absolute-rate target (256,800).
        expect(goal.scenariosOnTrack).toBe(2);
        expect(goal.scenarioCount).toBe(7);
        expect(report.sensitivityGoalId).toBe('goal-1');
        expect(report.sensitivity).toHaveLength(7);
        expect(
            report.sensitivity.find((row) => row.label.startsWith('Contribution +10.00%')).projectedPaise,
        ).toBe(251113);
        expect(
            report.sensitivity.find((row) => row.label.startsWith('Inflation +1.00pp')).targetPaise,
        ).toBe(242264);
        expect(report.emergencyReserve.monthsCovered).toBe(3);
        expect(report.emergencyReserve.shortfallPaise).toBe(900000);
        expect(report.emergencyReserve.isAdequate).toBe(false);
        expect(report.currentPosition.netWorthPaise).toBe(900000 - 2500000);
        expect(report.currentPosition.liquidAssetsPaise).toBe(900000);
        expect(report.monthlyIncomePaise).toBe(1000000);
        expect(report.monthlyExpensesPaise).toBe(300000);
        expect(report.savingsRate).toBeCloseTo(0.7, 10);
        expect(report.fireByRetirementAge).toBeNull();
        expect(report.debtVsInvesting).toBeNull();
        expect(report.concentration).toBeNull();
    });

    it('includes FIRE ages when a current age and FIRE assumptions are supplied', () => {
        const report = buildFinancialPlanningReport(
            baseInput({
                assumptions: { expectedAnnualReturn: 0.07, annualInflationRate: 0.04 },
                currentAge: 40,
                fire: {
                    currentPortfolio: 1000000,
                    annualContribution: 100000,
                    annualRetirementSpendingToday: 100000,
                    withdrawalRate: 0.04,
                },
            }),
        );
        expect(report.fireByRetirementAge).toHaveLength(3);
        expect(report.fireByRetirementAge[0]).toMatchObject({
            retirementAge: 50,
            projectedPortfolioPaise: 334879615,
            targetCorpusPaise: 370061071,
            isOnTrack: false,
        });
        expect(report.fireByRetirementAge[1]).toMatchObject({
            retirementAge: 55,
            projectedPortfolioPaise: 527193374,
            targetCorpusPaise: 450235876,
            isOnTrack: true,
        });
        expect(report.fireByRetirementAge[2]).toMatchObject({
            retirementAge: 60,
            projectedPortfolioPaise: 796923369,
            targetCorpusPaise: 547780786,
            isOnTrack: true,
        });
    });

    it('reports the largest asset category when a concentration threshold is supplied', () => {
        const report = buildFinancialPlanningReport(
            baseInput({
                records: [
                    {
                        id: 'r-1',
                        name: 'Savings',
                        category: 'Cash & deposits',
                        type: 'asset',
                        value: 9000,
                    },
                    {
                        id: 'r-2',
                        name: 'Equity fund',
                        category: 'Mutual funds',
                        type: 'asset',
                        value: 21000,
                    },
                ],
                concentrationThreshold: 0.5,
            }),
        );
        expect(report.concentration).toMatchObject({
            largestCategory: 'Mutual funds',
            threshold: 0.5,
        });
        expect(report.concentration.largestCategoryShare).toBeCloseTo(0.7, 10);
    });

    it('defaults missing planning fields and uses the latest cash-flow month', () => {
        const report = buildFinancialPlanningReport(
            baseInput({
                goals: [
                    {
                        id: 'goal-1',
                        name: 'House deposit',
                        targetAmount: 2400,
                        currentAmount: 1000,
                        targetDate: '2027-12-01',
                    },
                ],
                cashFlowEntries: [
                    {
                        id: 'c-1',
                        date: '2026-11-01',
                        type: 'income',
                        category: 'Salary',
                        description: 'Pay',
                        amount: 5000,
                        recurring: true,
                    },
                    {
                        id: 'c-2',
                        date: '2026-12-01',
                        type: 'income',
                        category: 'Salary',
                        description: 'Pay',
                        amount: 10000,
                        recurring: true,
                    },
                ],
            }),
        );
        expect(report.goals[0].priority).toBe('medium');
        expect(report.goals[0].monthlyContributionPaise).toBe(0);
        expect(report.monthlyIncomePaise).toBe(1000000);
    });

    it('refuses an overdue goal instead of projecting it', () => {
        expect(() =>
            buildFinancialPlanningReport(
                baseInput({
                    goals: [
                        {
                            id: 'goal-1',
                            name: 'House deposit',
                            targetAmount: 2400,
                            currentAmount: 1000,
                            targetDate: '2026-11-01',
                        },
                    ],
                }),
            ),
        ).toThrow(/target date on or before the report date/);
    });

    it('refuses a sub-paise goal amount', () => {
        expect(() =>
            buildFinancialPlanningReport(
                baseInput({
                    goals: [
                        {
                            id: 'goal-1',
                            name: 'House deposit',
                            targetAmount: 2400.005,
                            currentAmount: 1000,
                            targetDate: '2027-12-01',
                        },
                    ],
                }),
            ),
        ).toThrow(RangeError);
    });

    it('renders HTML that names the goal and states the projection is an estimate', () => {
        const html = buildFinancialPlanningReportHtml(baseInput());
        expect(html).toContain('House deposit');
        expect(html).toContain('₹2,384.64');
        expect(html).toContain('estimate');
    });
});
