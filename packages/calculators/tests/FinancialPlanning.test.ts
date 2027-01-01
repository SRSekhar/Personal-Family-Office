import { describe, expect, it } from 'vitest';

import {
    analyzeEmergencyReserve,
    analyzePlanningSensitivity,
    analyzeRetirementAges,
    calculatePlanningSavingsRate,
    compareDebtVsInvesting,
    inflationAdjustedTargetPaise,
    projectPlanningGoal,
    requiredMonthlyContributionForGoal,
    wholeMonthsBetween,
    type PlanningGoal,
} from '../src/index.js';

const AS_OF = new Date(Date.UTC(2026, 11, 1));

const GOAL: PlanningGoal = {
    id: 'goal-1',
    name: 'House deposit',
    priority: 'high',
    targetAmountPaise: 240_000,
    currentAmountPaise: 100_000,
    targetDate: '2027-12-01',
    monthlyContributionPaise: 10_000,
    annualContributionGrowthRate: 0,
};

describe('wholeMonthsBetween', () => {
    it('counts whole calendar months and drops a partial final month', () => {
        expect(
            wholeMonthsBetween(new Date(Date.UTC(2026, 11, 1)), new Date(Date.UTC(2027, 11, 1))),
        ).toBe(12);
        expect(
            wholeMonthsBetween(new Date(Date.UTC(2026, 11, 15)), new Date(Date.UTC(2027, 11, 1))),
        ).toBe(11);
        expect(
            wholeMonthsBetween(new Date(Date.UTC(2026, 11, 1)), new Date(Date.UTC(2026, 11, 1))),
        ).toBe(0);
        expect(
            wholeMonthsBetween(new Date(Date.UTC(2027, 0, 1)), new Date(Date.UTC(2026, 11, 1))),
        ).toBe(0);
    });
});

describe('projectPlanningGoal', () => {
    it('projects a 12-month goal with hand-computed monthly compounding', () => {
        // Independent hand calculation (monthly rate (1.12)^(1/12) - 1,
        // end-of-month contributions, nearest-paise rounding each month):
        // final 238,464 paise; contributions 120,000; growth 18,464.
        const result = projectPlanningGoal(GOAL, { asOfDate: AS_OF, expectedAnnualReturn: 0.12 });
        expect(result.months).toBe(12);
        expect(result.projectedPaise).toBe(238_464);
        expect(result.totalContributionsPaise).toBe(120_000);
        expect(result.estimatedGrowthPaise).toBe(18_464);
        expect(result.shortfallPaise).toBe(1_536);
        expect(result.isOnTrack).toBe(false);
        expect(result.rows).toEqual([
            {
                year: 0,
                months: 0,
                projectedPaise: 100_000,
                totalContributionsPaise: 0,
                estimatedGrowthPaise: 0,
            },
            {
                year: 1,
                months: 12,
                projectedPaise: 238_464,
                totalContributionsPaise: 120_000,
                estimatedGrowthPaise: 18_464,
            },
        ]);
    });

    it('grows contributions annually and reports a partial final year honestly', () => {
        // 24 months, 8% return, 10% annual contribution growth:
        // final 1,355,295; contributions 1,260,000; growth 95,295.
        const result = projectPlanningGoal(
            {
                id: 'goal-2',
                name: 'Education fund',
                priority: 'medium',
                targetAmountPaise: 2_000_000,
                currentAmountPaise: 0,
                targetDate: '2028-12-01',
                monthlyContributionPaise: 50_000,
                annualContributionGrowthRate: 0.1,
            },
            { asOfDate: AS_OF, expectedAnnualReturn: 0.08 },
        );
        expect(result.months).toBe(24);
        expect(result.projectedPaise).toBe(1_355_295);
        expect(result.totalContributionsPaise).toBe(1_260_000);
        expect(result.estimatedGrowthPaise).toBe(95_295);
        expect(result.rows).toHaveLength(3);
        expect(result.rows[2]).toEqual({
            year: 2,
            months: 24,
            projectedPaise: 1_355_295,
            totalContributionsPaise: 1_260_000,
            estimatedGrowthPaise: 95_295,
        });
    });

    it('adds no growth at a zero return and handles a past target date', () => {
        const zeroReturn = projectPlanningGoal(
            {
                ...GOAL,
                targetDate: '2027-06-01',
                currentAmountPaise: 250_000,
                monthlyContributionPaise: 20_000,
            },
            { asOfDate: AS_OF, expectedAnnualReturn: 0 },
        );
        expect(zeroReturn.months).toBe(6);
        expect(zeroReturn.projectedPaise).toBe(370_000);
        expect(zeroReturn.estimatedGrowthPaise).toBe(0);

        const overdue = projectPlanningGoal(
            { ...GOAL, targetDate: '2026-06-01' },
            { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
        );
        expect(overdue.months).toBe(0);
        expect(overdue.projectedPaise).toBe(100_000);
        expect(overdue.isOnTrack).toBe(false);
    });

    it('fails closed on invalid goals and returns', () => {
        expect(() =>
            projectPlanningGoal(
                { ...GOAL, targetAmountPaise: 10_000.5 },
                { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
            ),
        ).toThrow(RangeError);
        expect(() =>
            projectPlanningGoal(
                { ...GOAL, priority: 'urgent' as never },
                { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
            ),
        ).toThrow(RangeError);
        expect(() =>
            projectPlanningGoal(GOAL, { asOfDate: AS_OF, expectedAnnualReturn: -1 }),
        ).toThrow(RangeError);
        expect(() =>
            projectPlanningGoal(
                { ...GOAL, targetDate: '2027-02-30' },
                { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
            ),
        ).toThrow(RangeError);
    });
});

describe('requiredMonthlyContributionForGoal', () => {
    it('solves the smallest whole-paise contribution that reaches the target', () => {
        // Hand-computed by bisection over the monthly projection:
        // 94,888 paise/month reaches 1,200,000 in 12 months at 12%.
        const { requiredMonthlyContributionPaise, projection } = requiredMonthlyContributionForGoal(
            {
                id: 'goal-3',
                name: 'New car',
                priority: 'low',
                targetAmountPaise: 1_200_000,
                currentAmountPaise: 0,
                targetDate: '2027-12-01',
                monthlyContributionPaise: 0,
                annualContributionGrowthRate: 0,
            },
            { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
        );
        expect(requiredMonthlyContributionPaise).toBe(94_888);
        expect(projection.projectedPaise).toBe(1_200_001);
        expect(projection.isOnTrack).toBe(true);
    });

    it('is exactly the shortfall divided by months at a zero return', () => {
        const { requiredMonthlyContributionPaise } = requiredMonthlyContributionForGoal(
            {
                id: 'goal-3',
                name: 'New car',
                priority: 'low',
                targetAmountPaise: 1_200_000,
                currentAmountPaise: 0,
                targetDate: '2027-12-01',
                monthlyContributionPaise: 0,
                annualContributionGrowthRate: 0,
            },
            { asOfDate: AS_OF, expectedAnnualReturn: 0 },
        );
        expect(requiredMonthlyContributionPaise).toBe(100_000);
    });

    it('solves a top-up for a partially funded goal and returns zero when funded', () => {
        const { requiredMonthlyContributionPaise } = requiredMonthlyContributionForGoal(GOAL, {
            asOfDate: AS_OF,
            expectedAnnualReturn: 0.12,
        });
        // Hand-computed: 10,122 paise/month closes the 140,000-paise gap.
        expect(requiredMonthlyContributionPaise).toBe(10_122);

        const funded = requiredMonthlyContributionForGoal(
            { ...GOAL, currentAmountPaise: 240_000 },
            { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
        );
        expect(funded.requiredMonthlyContributionPaise).toBe(0);
    });

    it('refuses a shortfall whose target date is not in the future', () => {
        expect(() =>
            requiredMonthlyContributionForGoal(
                { ...GOAL, targetDate: '2026-06-01' },
                { asOfDate: AS_OF, expectedAnnualReturn: 0.12 },
            ),
        ).toThrow(RangeError);
    });
});

describe('inflationAdjustedTargetPaise', () => {
    it('compounds a today-purchasing-power target to its nominal future amount', () => {
        // 10,000,000 paise today at 6% for 10 years: 10,000,000 x 1.06^10 = 17,908,477 paise.
        expect(inflationAdjustedTargetPaise(10_000_000, 0.06, 120)).toBe(17_908_477);
        expect(inflationAdjustedTargetPaise(10_000_000, 0, 120)).toBe(10_000_000);
        expect(inflationAdjustedTargetPaise(10_000_000, 0.06, 0)).toBe(10_000_000);
    });

    it('fails closed on invalid inputs', () => {
        expect(() => inflationAdjustedTargetPaise(10_000_000.5, 0.06, 120)).toThrow(RangeError);
        expect(() => inflationAdjustedTargetPaise(10_000_000, -0.01, 120)).toThrow(RangeError);
    });
});

describe('analyzeEmergencyReserve', () => {
    it('reports months covered and the shortfall against a caller-supplied target', () => {
        // 900,000 paise of liquid cash against 300,000/month essentials:
        // 3 months covered; a 6-month target is short by 900,000 paise.
        const result = analyzeEmergencyReserve({
            liquidCashPaise: 900_000,
            monthlyEssentialExpensesPaise: 300_000,
            targetMonths: 6,
        });
        expect(result.monthsCovered).toBe(3);
        expect(result.fullMonthsCovered).toBe(3);
        expect(result.targetReservePaise).toBe(1_800_000);
        expect(result.shortfallPaise).toBe(900_000);
        expect(result.isAdequate).toBe(false);

        const adequate = analyzeEmergencyReserve({
            liquidCashPaise: 1_800_000,
            monthlyEssentialExpensesPaise: 300_000,
            targetMonths: 6,
        });
        expect(adequate.isAdequate).toBe(true);
        expect(adequate.shortfallPaise).toBe(0);
    });
});

describe('compareDebtVsInvesting', () => {
    it('compares extra loan payments with investing the same amount', () => {
        // Loan 1,000,000 paise at 12% with 50,000/month: 23 payments,
        // total interest 121,348 paise. Paying 60,000/month: 19 payments,
        // total interest 99,455 paise — 21,893 saved, 4 months sooner.
        // Investing 10,000/month at 7% for the 23-month baseline horizon:
        // 244,890 paise (230,000 contributed, 14,890 growth).
        const result = compareDebtVsInvesting({
            outstandingPrincipalPaise: 1_000_000,
            annualInterestRatePercent: 12,
            currentMonthlyPaymentPaise: 50_000,
            extraMonthlyPaise: 10_000,
            assumedAnnualReturn: 0.07,
            firstPaymentDate: new Date(Date.UTC(2027, 0, 1)),
        });
        expect(result.baselinePayments).toBe(23);
        expect(result.baselineTotalInterestPaise).toBe(121_348);
        expect(result.withExtraPayments).toBe(19);
        expect(result.withExtraTotalInterestPaise).toBe(99_455);
        expect(result.interestSavedPaise).toBe(21_893);
        expect(result.monthsSaved).toBe(4);
        expect(result.investmentHorizonMonths).toBe(23);
        expect(result.investedValuePaise).toBe(244_890);
        expect(result.investedContributionsPaise).toBe(230_000);
        expect(result.investedGrowthPaise).toBe(14_890);
    });
});

describe('analyzeRetirementAges', () => {
    it('evaluates FIRE readiness at several retirement ages with shared assumptions', () => {
        const rows = analyzeRetirementAges({
            currentAge: 40,
            retirementAges: [50, 55, 60],
            currentPortfolioPaise: 100_000_000,
            annualContributionPaise: 10_000_000,
            expectedAnnualReturn: 0.07,
            annualInflationRate: 0.04,
            annualRetirementSpendingTodayPaise: 10_000_000,
            withdrawalRate: 0.04,
        });
        expect(rows).toHaveLength(3);
        expect(rows[0].retirementAge).toBe(50);
        expect(rows[0].yearsToRetirement).toBe(10);
        expect(rows[0].result.projectedPortfolioAtRetirement).toBeCloseTo(334_879_615, 0);
        expect(rows[0].result.targetCorpusAtRetirement).toBeCloseTo(370_061_071, 0);
        expect(rows[0].result.isOnTrack).toBe(false);
        expect(rows[1].result.isOnTrack).toBe(true);
        expect(rows[2].result.isOnTrack).toBe(true);
        expect(rows[2].result.projectedPortfolioAtRetirement).toBeCloseTo(796_923_369.46, 0);
    });

    it('fails closed on duplicate or non-future ages', () => {
        const base = {
            currentAge: 40,
            currentPortfolioPaise: 100_000_000,
            annualContributionPaise: 10_000_000,
            expectedAnnualReturn: 0.07,
            annualInflationRate: 0.04,
            annualRetirementSpendingTodayPaise: 10_000_000,
            withdrawalRate: 0.04,
        };
        expect(() => analyzeRetirementAges({ ...base, retirementAges: [50, 50] })).toThrow(
            RangeError,
        );
        expect(() => analyzeRetirementAges({ ...base, retirementAges: [40] })).toThrow(RangeError);
    });
});

describe('analyzePlanningSensitivity', () => {
    it('varies return, contribution and inflation one at a time and counts on-track scenarios', () => {
        // Base projection 238,464 against a 240,000 target: short by 1,536.
        // Return 13%: 239,994. Return 11%: 236,935.
        // Contribution +10%: 251,113 (on track). Contribution -10%: 225,819.
        // Inflation rows move the nominal target by the delta only
        // (A01-C02-04): +1pp target 240,000 x 1.07/1.06 = 242,264;
        // -1pp target 240,000 x 1.05/1.06 = 237,736 (on track). The old
        // absolute-rate row double-counted base inflation (256,800).
        const analysis = analyzePlanningSensitivity(GOAL, {
            asOfDate: AS_OF,
            expectedAnnualReturn: 0.12,
            annualInflationRate: 0.06,
        });
        expect(analysis.scenarioCount).toBe(7);
        expect(analysis.onTrackCount).toBe(2);
        expect(analysis.scenarios[0]).toEqual({
            label: 'Base assumptions (return 12.00%, inflation 6.00%)',
            projectedPaise: 238_464,
            targetPaise: 240_000,
            shortfallPaise: 1_536,
            isOnTrack: false,
        });
        expect(analysis.scenarios[1]).toEqual({
            label: 'Return +1.00pp (to 13.00%)',
            projectedPaise: 239_994,
            targetPaise: 240_000,
            shortfallPaise: 6,
            isOnTrack: false,
        });
        expect(analysis.scenarios[2]).toEqual({
            label: 'Return -1.00pp (to 11.00%)',
            projectedPaise: 236_935,
            targetPaise: 240_000,
            shortfallPaise: 3_065,
            isOnTrack: false,
        });
        expect(analysis.scenarios[3]).toEqual({
            label: 'Contribution +10.00% (to 11000 paise/month)',
            projectedPaise: 251_113,
            targetPaise: 240_000,
            shortfallPaise: 0,
            isOnTrack: true,
        });
        expect(analysis.scenarios[4]).toEqual({
            label: 'Contribution -10.00% (to 9000 paise/month)',
            projectedPaise: 225_819,
            targetPaise: 240_000,
            shortfallPaise: 14_181,
            isOnTrack: false,
        });
        expect(analysis.scenarios[5]).toEqual({
            label: 'Inflation +1.00pp on target (6.00% to 7.00%; delta only)',
            projectedPaise: 238_464,
            targetPaise: 242_264,
            shortfallPaise: 3_800,
            isOnTrack: false,
        });
        expect(analysis.scenarios[6]).toEqual({
            label: 'Inflation -1.00pp on target (6.00% to 5.00%; delta only)',
            projectedPaise: 238_464,
            targetPaise: 237_736,
            shortfallPaise: 0,
            isOnTrack: true,
        });
        // Defaults are echoed, never silent; rows are not bounds.
        expect(analysis.assumptions).toEqual({
            expectedAnnualReturn: 0.12,
            annualInflationRate: 0.06,
            returnDelta: 0.01,
            contributionDelta: 0.1,
            inflationDelta: 0.01,
        });
        expect(analysis.disclosure).toMatch(/not.*adverse\/best-case bounds/);
        expect(analysis.disclosure).toMatch(/not a forecast/);
        expect(analysis.omittedScenarios).toEqual([]);
        expect(analysis.disclosure).toMatch(/No variation was omitted/);
    });

    it('names omitted variations and the shrunken denominator instead of clamping', () => {
        // Inflation 0.50% - 1.00pp would be -0.50%: omitted, named,
        // and scenarioCount counts only the 6 evaluated rows.
        const lowInflation = analyzePlanningSensitivity(GOAL, {
            asOfDate: AS_OF,
            expectedAnnualReturn: 0.12,
            annualInflationRate: 0.005,
        });
        expect(lowInflation.scenarios.some((row) => row.label.startsWith('Inflation -'))).toBe(false);
        expect(lowInflation.omittedScenarios).toEqual([
            'Inflation -1.00pp omitted: it would be -0.50% (below 0%); it was not clamped to 0%.',
        ]);
        expect(lowInflation.scenarioCount).toBe(6);
        expect(lowInflation.disclosure).toMatch(/Omitted, not clamped: Inflation -1\.00pp omitted/);
        expect(lowInflation.disclosure).toMatch(/denominator excludes the omitted/);
        // Return -99.50% - 1.00pp would be -100.50%: same treatment.
        const lowReturn = analyzePlanningSensitivity(GOAL, {
            asOfDate: AS_OF,
            expectedAnnualReturn: -0.995,
            annualInflationRate: 0.06,
        });
        expect(lowReturn.scenarios.some((row) => row.label.startsWith('Return -'))).toBe(false);
        expect(lowReturn.omittedScenarios.join(' '))
            .toMatch(/Return -1\.00pp omitted: it would be -100\.50% \(at or below -100%\)/);
        expect(lowReturn.scenarioCount).toBe(6);
    });

    it('inflation sensitivity does not double-count base inflation (A01-C02-04 repro)', () => {
        // Audit repro shape: 100,000 target, 12 months, 6% base, +1pp.
        // Delta-only target is 100,000 x 1.07/1.06 = 100,943, not the
        // old absolute-rate 107,000 and not the base 100,000.
        const analysis = analyzePlanningSensitivity(
            { ...GOAL, targetAmountPaise: 100_000 },
            { asOfDate: AS_OF, expectedAnnualReturn: 0.12, annualInflationRate: 0.06 },
        );
        const up = analysis.scenarios.find((row) => row.label.startsWith('Inflation +'));
        expect(up?.targetPaise).toBe(100_943);
    });

    it('refuses a contribution delta above 100% instead of a negative contribution', () => {
        expect(() =>
            analyzePlanningSensitivity(GOAL, {
                asOfDate: AS_OF,
                expectedAnnualReturn: 0.12,
                annualInflationRate: 0.06,
                contributionDelta: 1.5,
            }),
        ).toThrow(/contributionDelta must be at most 1/);
    });
});

describe('calculatePlanningSavingsRate', () => {
    it('computes the savings rate from monthly income and expenses', () => {
        expect(
            calculatePlanningSavingsRate({
                monthlyIncomePaise: 1_000_000,
                monthlyExpensesPaise: 600_000,
            }),
        ).toEqual({
            monthlySavingsPaise: 400_000,
            savingsRate: 0.4,
        });
        expect(
            calculatePlanningSavingsRate({ monthlyIncomePaise: 0, monthlyExpensesPaise: 0 }),
        ).toEqual({
            monthlySavingsPaise: 0,
            savingsRate: null,
        });
    });
});
