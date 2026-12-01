import {
    analyzeCashFlow,
    analyzePortfolioPerformance,
    type CashFlowAnalysis,
    type GoalProgressAnalysis,
    type PortfolioAnalysis,
    type PortfolioPerformanceAnalysis,
} from '@pfo/analytics';
import { Currency, Money } from '@pfo/models';
import { describe, expect, it } from 'vitest';

import {
    createDecisionSupportReport,
    renderDecisionSupportReportHtml,
    type DecisionSupportBacktestingSummary,
    type DecisionSupportFireScenario,
    type DecisionSupportReportInput,
} from '../src/DecisionSupportReport.js';

function makePortfolioAnalysis(overrides: Partial<PortfolioAnalysis> = {}): PortfolioAnalysis {
    const totalAssets = new Money(100_000, Currency.INR);
    const totalLiabilities = new Money(25_000, Currency.INR);
    return {
        portfolioId: 'portfolio-1',
        portfolioName: 'Household',
        currency: Currency.INR,
        positionCount: 3,
        netWorth: {
            currency: Currency.INR,
            totalAssets,
            totalLiabilities,
            netWorth: totalAssets.subtract(totalLiabilities),
        },
        assetAllocation: {
            currency: Currency.INR,
            totalValue: totalAssets,
            allocations: [
                { category: 'Cash', value: new Money(25_000, Currency.INR), weight: 0.25 },
                { category: 'Equity', value: new Money(75_000, Currency.INR), weight: 0.75 },
            ],
        },
        financialRatios: {
            liabilitiesToAssets: 0.25,
            netWorthToAssets: 0.75,
            assetsToLiabilities: 4,
        },
        diversification: {
            categoryCount: 2,
            concentrationIndex: 0.625,
            effectiveCategoryCount: 1.6,
            largestCategoryShare: 0.75,
        },
        ...overrides,
    };
}

function makePerformance(): PortfolioPerformanceAnalysis {
    return analyzePortfolioPerformance({
        currency: Currency.INR,
        cashFlows: [
            {
                amount: new Money(-100000, Currency.INR),
                date: new Date('2025-01-01T00:00:00.000Z'),
            },
            { amount: new Money(121000, Currency.INR), date: new Date('2026-01-01T00:00:00.000Z') },
        ],
        periodReturns: [
            { date: '2025-06-30', returnRate: 0.08 },
            { date: '2025-12-31', returnRate: 0.12 },
        ],
        periodsPerYear: 2,
        benchmark: {
            name: 'Nifty 50 TRI',
            returns: [
                { date: '2025-06-30', returnRate: 0.05 },
                { date: '2025-12-31', returnRate: 0.1 },
            ],
        },
        valuationEndpoints: {
            startDate: '2025-01-01',
            startValue: new Money(100000, Currency.INR),
            endDate: '2026-01-01',
            endValue: new Money(121000, Currency.INR),
        },
    });
}

function makeGoal(): GoalProgressAnalysis {
    return {
        goalId: 'goal-1',
        goalName: 'Retirement corpus',
        currency: Currency.INR,
        targetAmount: new Money(10_000_000, Currency.INR),
        currentAmount: new Money(2_500_000, Currency.INR),
        remainingAmount: new Money(7_500_000, Currency.INR),
        progressPercentage: 25,
        daysUntilTarget: 3650,
        targetReached: false,
        overdue: false,
    };
}

function makeCashFlow(): CashFlowAnalysis {
    return analyzeCashFlow({
        currency: Currency.INR,
        transactions: [
            {
                id: 't1',
                date: '2025-12-01',
                type: 'income',
                category: 'Salary',
                amount: new Money(200000, Currency.INR),
            },
            {
                id: 't2',
                date: '2025-12-05',
                type: 'expense',
                category: 'Living',
                amount: new Money(120000, Currency.INR),
            },
        ],
    });
}

function makeFireScenarios(): DecisionSupportFireScenario[] {
    return [
        {
            id: 'conservative',
            name: 'Conservative',
            assumedAnnualReturn: 0.06,
            assumedAnnualInflationRate: 0.05,
            withdrawalRate: 0.04,
            yearsToRetirement: 20,
            projectedPortfolioAtRetirement: 8_000_000,
            projectedAnnualRetirementSpending: 1_200_000,
            targetCorpusAtRetirement: 30_000_000,
            surplusOrShortfall: -22_000_000,
            isOnTrack: false,
        },
        {
            id: 'base',
            name: 'Base case',
            assumedAnnualReturn: 0.09,
            assumedAnnualInflationRate: 0.05,
            withdrawalRate: 0.04,
            yearsToRetirement: 20,
            projectedPortfolioAtRetirement: 32_000_000,
            projectedAnnualRetirementSpending: 1_200_000,
            targetCorpusAtRetirement: 30_000_000,
            surplusOrShortfall: 2_000_000,
            isOnTrack: true,
        },
    ];
}

function makeBacktesting(): DecisionSupportBacktestingSummary {
    return {
        evaluationId: 'eval-1',
        parameterSetIds: ['params-a', 'params-b'],
        inSampleWindowCount: 1,
        outOfSampleWindowCount: 2,
        outOfSample: [
            { parameterSetId: 'params-a', meanTotalReturn: 0.005, meanMaxDrawdown: -0.0149 },
            { parameterSetId: 'params-b', meanTotalReturn: 0.015, meanMaxDrawdown: -0.01 },
        ],
        stabilityStatement:
            'Flag-only stability assessment of evaluation eval-1: 7 verdict(s), 2 breached, 0 unjudgeable.',
        rankingStatement:
            'Descriptive ranking of 2 of 2 candidate parameter set(s) by out-of-sample mean total return (higher-is-better) for evaluation eval-1.',
    };
}

function makeInput(
    overrides: Partial<DecisionSupportReportInput> = {},
): DecisionSupportReportInput {
    return {
        portfolio: makePortfolioAnalysis(),
        performance: makePerformance(),
        asOfDate: new Date('2026-01-01T00:00:00.000Z'),
        generatedAt: new Date('2026-01-10T06:00:00.000Z'),
        goals: [makeGoal()],
        cashFlow: makeCashFlow(),
        fireScenarios: makeFireScenarios(),
        requiredFireContribution: {
            requiredAnnualContribution: 500000,
            projectedPortfolioAtRetirement: 30_000_000,
            targetCorpusAtRetirement: 30_000_000,
            surplusOrShortfall: 0,
            isOnTrack: true,
            assumedAnnualReturn: 0.09,
            assumedAnnualInflationRate: 0.05,
            yearsToRetirement: 20,
        },
        backtesting: makeBacktesting(),
        ...overrides,
    };
}

describe('createDecisionSupportReport', () => {
    it('assembles performance, risk, benchmark, allocation, goals, savings rate, FIRE and backtesting', () => {
        const report = createDecisionSupportReport(makeInput());

        expect(report.schemaVersion).toBe(1);
        expect(report.portfolioId).toBe('portfolio-1');
        expect(report.currency).toBe(Currency.INR);
        expect(report.totalAssets).toBe(100_000);
        expect(report.netWorth).toBe(75_000);
        expect(report.performance.annualizedMoneyWeightedReturn).toBeCloseTo(0.21);
        expect(report.performance.absoluteReturn).toBeCloseTo(0.21);
        expect(report.performance.netGain).toBe(21_000);
        expect(report.risk.cumulativeReturn).toBeCloseTo(1.08 * 1.12 - 1);
        expect(report.risk.annualizedVolatility).not.toBeNull();
        expect(report.benchmark?.benchmarkName).toBe('Nifty 50 TRI');
        expect(report.benchmark?.alphaVsBenchmark).toBeCloseTo(1.08 * 1.12 - 1 - (1.05 * 1.1 - 1));
        expect(report.allocations.map((item) => item.category)).toEqual(['Cash', 'Equity']);
        expect(report.goals?.[0]?.progressPercentage).toBe(25);
        expect(report.cashFlow?.savingsRate).toBe(40);
        expect(report.cashFlow?.netCashFlow).toBe(80_000);
        expect(report.fireScenarios?.map((scenario) => scenario.name)).toEqual([
            'Conservative',
            'Base case',
        ]);
        expect(report.fireScenarios?.[1]?.isOnTrack).toBe(true);
        expect(report.requiredFireContribution?.requiredAnnualContribution).toBe(500000);
        expect(report.backtesting?.evaluationId).toBe('eval-1');
        expect(report.backtesting?.outOfSample).toHaveLength(2);
        // Assumptions travel with the report, including the assumed-vs-actual FIRE distinction.
        const assumptions = report.assumptionsAndLimitations.join(' ');
        expect(assumptions).toMatch(/do NOT adjust for contributions or withdrawals/i);
        expect(assumptions).toMatch(/Assumed returns are NOT actual investment performance/i);
        expect(assumptions).toMatch(/not guaranteed returns/i);
        expect(assumptions).toMatch(/past performance does not guarantee future results/i);
    });

    it('renders every section in HTML and escapes dynamic text', () => {
        const report = createDecisionSupportReport(
            makeInput({
                portfolio: makePortfolioAnalysis({
                    portfolioName: 'Household <script>alert(1)</script>',
                }),
            }),
        );
        const html = renderDecisionSupportReportHtml(report);
        expect(html).toContain('Actual investment performance');
        expect(html).toContain('Benchmark comparison');
        expect(html).toContain('Asset allocation and concentration');
        expect(html).toContain('Goal tracking');
        expect(html).toContain('Cash flow and savings rate');
        expect(html).toContain('FIRE projections under different assumptions');
        expect(html).toContain('Backtesting evidence');
        expect(html).toContain('Assumptions and limitations');
        expect(html).toContain('Conservative');
        expect(html).toContain('Nifty 50 TRI');
        expect(html).toContain('Assumed returns are not actual investment performance');
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).not.toContain('<script');
    });

    it('renders optional sections as not included when they are not supplied', () => {
        const report = createDecisionSupportReport({
            portfolio: makePortfolioAnalysis(),
            performance: makePerformance(),
            asOfDate: new Date('2026-01-01T00:00:00.000Z'),
            generatedAt: new Date('2026-01-10T06:00:00.000Z'),
        });
        expect(report.goals).toBeNull();
        expect(report.cashFlow).toBeNull();
        expect(report.fireScenarios).toBeNull();
        expect(report.requiredFireContribution).toBeNull();
        expect(report.backtesting).toBeNull();
        const html = renderDecisionSupportReportHtml(report);
        expect(html).toContain('Goal tracking was not included in this report.');
        expect(html).toContain('Savings-rate analysis was not included in this report.');
        expect(html).toContain('FIRE projections were not included in this report.');
        expect(html).toContain('Backtesting evidence was not included in this report.');
        const assumptions = report.assumptionsAndLimitations.join(' ');
        expect(assumptions).toMatch(/Goal tracking was not included/i);
        expect(assumptions).toMatch(/FIRE projections were not included/i);
    });

    it('rejects currency mismatches, duplicate FIRE ids, unknown backtesting sets and invalid dates', () => {
        const usdPerformance = analyzePortfolioPerformance({
            currency: Currency.USD,
            cashFlows: [
                {
                    amount: new Money(-1000, Currency.USD),
                    date: new Date('2025-01-01T00:00:00.000Z'),
                },
                {
                    amount: new Money(1100, Currency.USD),
                    date: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            periodReturns: [],
            periodsPerYear: 12,
        });
        expect(() =>
            createDecisionSupportReport(makeInput({ performance: usdPerformance })),
        ).toThrow(/one consistent currency/);
        const duplicateScenarios = makeFireScenarios();
        duplicateScenarios[1] = { ...duplicateScenarios[1], id: 'conservative' };
        expect(() =>
            createDecisionSupportReport(makeInput({ fireScenarios: duplicateScenarios })),
        ).toThrow(/Duplicate FIRE scenario id/);
        expect(() =>
            createDecisionSupportReport(
                makeInput({
                    backtesting: {
                        ...makeBacktesting(),
                        outOfSample: [
                            {
                                parameterSetId: 'params-unknown',
                                meanTotalReturn: 0.01,
                                meanMaxDrawdown: -0.01,
                            },
                        ],
                    },
                }),
            ),
        ).toThrow(/unknown parameter set/);
        expect(() =>
            createDecisionSupportReport(makeInput({ asOfDate: new Date(Number.NaN) })),
        ).toThrow(/asOfDate must be a valid Date/);
        expect(() =>
            renderDecisionSupportReportHtml({
                ...createDecisionSupportReport(makeInput()),
                schemaVersion: 99,
            }),
        ).toThrow(/Unsupported decision-support report schema version/);
    });
});
