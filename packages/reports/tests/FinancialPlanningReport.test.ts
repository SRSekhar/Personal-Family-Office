import { describe, expect, it } from 'vitest';

import {
    createFinancialPlanningReport,
    parseFinancialPlanningReport,
    renderFinancialPlanningReportHtml,
    serializeFinancialPlanningReport,
    type FinancialPlanningReportInput,
} from '../src/index.js';

const AS_OF = new Date(Date.UTC(2026, 11, 1));
const GENERATED_AT = new Date(Date.UTC(2026, 11, 1, 4, 0, 0));

function buildInput(): FinancialPlanningReportInput {
    return {
        currency: 'INR',
        asOfDate: AS_OF,
        generatedAt: GENERATED_AT,
        goals: [
            {
                id: 'goal-house',
                name: 'House deposit',
                priority: 'high',
                targetAmountPaise: 240_000,
                currentAmountPaise: 100_000,
                targetDate: '2027-12-01',
                monthlyContributionPaise: 10_000,
                requiredMonthlyContributionPaise: 10_122,
                projectedPaise: 238_464,
                shortfallPaise: 1_536,
                isOnTrack: false,
                scenariosOnTrack: 1,
                scenarioCount: 6,
            },
            {
                id: 'goal-education',
                name: 'Education fund',
                priority: 'medium',
                targetAmountPaise: 1_300_000,
                currentAmountPaise: 0,
                targetDate: '2028-12-01',
                monthlyContributionPaise: 50_000,
                requiredMonthlyContributionPaise: 47_961,
                projectedPaise: 1_355_295,
                shortfallPaise: 0,
                isOnTrack: true,
                scenariosOnTrack: 6,
                scenarioCount: 6,
            },
        ],
        currentPosition: {
            netWorthPaise: 5_000_000,
            liquidAssetsPaise: 900_000,
            totalLiabilitiesPaise: 2_000_000,
        },
        monthlyIncomePaise: 1_000_000,
        monthlyExpensesPaise: 600_000,
        savingsRate: 0.4,
        fireByRetirementAge: [
            {
                retirementAge: 50,
                yearsToRetirement: 10,
                projectedPortfolioPaise: 334_879_615,
                targetCorpusPaise: 370_061_071,
                surplusOrShortfallPaise: -35_181_456,
                isOnTrack: false,
                assumedAnnualReturn: 0.07,
                assumedAnnualInflationRate: 0.04,
                withdrawalRate: 0.04,
            },
            {
                retirementAge: 55,
                yearsToRetirement: 15,
                projectedPortfolioPaise: 527_193_374,
                targetCorpusPaise: 450_235_876,
                surplusOrShortfallPaise: 76_957_498,
                isOnTrack: true,
                assumedAnnualReturn: 0.07,
                assumedAnnualInflationRate: 0.04,
                withdrawalRate: 0.04,
            },
            {
                retirementAge: 60,
                yearsToRetirement: 20,
                projectedPortfolioPaise: 796_923_369,
                targetCorpusPaise: 547_780_786,
                surplusOrShortfallPaise: 249_142_583,
                isOnTrack: true,
                assumedAnnualReturn: 0.07,
                assumedAnnualInflationRate: 0.04,
                withdrawalRate: 0.04,
            },
        ],
        sensitivityGoalId: 'goal-house',
        sensitivity: [
            {
                label: 'Base assumptions',
                projectedPaise: 238_464,
                targetPaise: 240_000,
                shortfallPaise: 1_536,
                isOnTrack: false,
            },
            {
                label: 'Return 13.00%',
                projectedPaise: 239_994,
                targetPaise: 240_000,
                shortfallPaise: 6,
                isOnTrack: false,
            },
            {
                label: 'Return 11.00%',
                projectedPaise: 236_935,
                targetPaise: 240_000,
                shortfallPaise: 3_065,
                isOnTrack: false,
            },
            {
                label: 'Contribution +10%',
                projectedPaise: 251_113,
                targetPaise: 240_000,
                shortfallPaise: 0,
                isOnTrack: true,
            },
            {
                label: 'Contribution -10%',
                projectedPaise: 225_819,
                targetPaise: 240_000,
                shortfallPaise: 14_181,
                isOnTrack: false,
            },
            {
                label: 'Inflation +1pp on target',
                projectedPaise: 238_464,
                targetPaise: 256_800,
                shortfallPaise: 18_336,
                isOnTrack: false,
            },
        ],
        emergencyReserve: {
            liquidCashPaise: 900_000,
            monthlyEssentialExpensesPaise: 300_000,
            targetMonths: 6,
            monthsCovered: 3,
            targetReservePaise: 1_800_000,
            shortfallPaise: 900_000,
            isAdequate: false,
        },
        debtVsInvesting: {
            baselinePayments: 23,
            baselineTotalInterestPaise: 121_348,
            withExtraPayments: 19,
            withExtraTotalInterestPaise: 99_455,
            interestSavedPaise: 21_893,
            monthsSaved: 4,
            investedValuePaise: 244_890,
            investedContributionsPaise: 230_000,
            investedGrowthPaise: 14_890,
            investmentHorizonMonths: 23,
            assumedAnnualReturn: 0.07,
        },
        concentration: { largestCategory: 'Equities', largestCategoryShare: 0.55, threshold: 0.4 },
        assumptions: [
            'Expected annual return 7% for FIRE scenarios and 12% for the house-deposit goal projection.',
            'Annual inflation 4% for FIRE scenarios and 6% for goal sensitivity.',
            'Withdrawal rate 4%. Monthly contributions grow 10% per year for the education fund.',
        ],
    };
}

describe('createFinancialPlanningReport', () => {
    it('builds a narrative that cites the figures it rests on', () => {
        const report = createFinancialPlanningReport(buildInput());
        expect(report.schemaVersion).toBe(1);
        expect(report.currency).toBe('INR');
        expect(report.narrative.strengths).toEqual([
            '1 of 2 goals is projected to reach its target under the stated assumptions.',
            'Financial independence is reached under the stated assumptions at retirement age 55 (projected portfolio ₹52,71,933.74 against a target corpus of ₹45,02,358.76).',
            'Monthly savings are 40% of income.',
        ]);
        expect(report.narrative.risks).toEqual([
            "Goal 'House deposit' is short by ₹15.36 under the stated assumptions (projected ₹2,384.64 against a target of ₹2,400.00 by 2027-12-01).",
            'The emergency reserve is short by ₹9,000.00 against the 6-month target (₹18,000.00).',
            'The largest category, Equities, is 55% of the portfolio, above the stated 40% review threshold.',
        ]);
        expect(report.narrative.liquidity).toEqual([
            'Liquid cash of ₹9,000.00 covers 3 months of essential expenses of ₹3,000.00 per month.',
            'Liquid assets of ₹9,000.00 stand against total liabilities of ₹20,000.00.',
        ]);
        expect(report.narrative.improvements).toEqual([
            "Raising the monthly contribution for 'House deposit' from ₹100.00 to ₹101.22 would close its shortfall under the stated assumptions.",
            'Retiring at age 55 instead of 50 reaches the target under the stated assumptions.',
            'Adding ₹9,000.00 to the emergency reserve would restore the stated 6-month cover.',
            "Under the evaluated sensitivity scenarios the goal reaches its target in 1 of 6 cases; the 'Contribution +10%' variation moves the projected amount most.",
        ]);
        expect(report.assumptionsAndLimitations).toContain(
            'Goal achievement probability is not calculated: no validated return distribution is available, so no probability is invented. Scenario counts state how many of the evaluated deterministic scenarios reach the target.',
        );
        expect(report.assumptionsAndLimitations).toContain(
            'This report contains no buy or sell instructions and is not regulated investment advice.',
        );
    });

    it('renders optional sections as not included instead of guessing', () => {
        const minimal = createFinancialPlanningReport({
            currency: 'INR',
            asOfDate: AS_OF,
            generatedAt: GENERATED_AT,
            goals: [buildInput().goals[0]],
            assumptions: ['Expected annual return 12% for the house-deposit goal projection.'],
        });
        expect(minimal.fireByRetirementAge).toBeNull();
        expect(minimal.emergencyReserve).toBeNull();
        expect(minimal.narrative.liquidity).toEqual([
            'Liquidity could not be assessed: no liquid-asset or expense figures were supplied.',
        ]);
        const html = renderFinancialPlanningReportHtml(minimal);
        expect(html).toContain('Not included in this report');
        expect(html).not.toContain('<script');
        expect(html).toContain('House deposit');
    });

    it('round-trips through JSON and refuses tampered figures or narrative', () => {
        const report = createFinancialPlanningReport(buildInput());
        const parsed = parseFinancialPlanningReport(serializeFinancialPlanningReport(report));
        expect(parsed).toEqual(report);

        const tamperedFigures = { ...report, goals: [{ ...report.goals[0], shortfallPaise: 999 }] };
        expect(() => parseFinancialPlanningReport(JSON.stringify(tamperedFigures))).toThrow(
            RangeError,
        );

        const tamperedNarrative = {
            ...report,
            narrative: { ...report.narrative, risks: ['Invented risk.'] },
        };
        expect(() => parseFinancialPlanningReport(JSON.stringify(tamperedNarrative))).toThrow(
            RangeError,
        );
    });

    it('fails closed on inconsistent figures, duplicate goals and missing assumptions', () => {
        const input = buildInput();
        expect(() =>
            createFinancialPlanningReport({
                ...input,
                goals: [{ ...input.goals[0], shortfallPaise: 999 }],
            }),
        ).toThrow(RangeError);
        expect(() =>
            createFinancialPlanningReport({
                ...input,
                goals: [input.goals[0], input.goals[0]],
            }),
        ).toThrow(RangeError);
        expect(() => createFinancialPlanningReport({ ...input, assumptions: [] })).toThrow(
            RangeError,
        );
        expect(() =>
            createFinancialPlanningReport({
                ...input,
                fireByRetirementAge: [
                    {
                        retirementAge: 50,
                        yearsToRetirement: 10,
                        projectedPortfolioPaise: 334_879_615,
                        targetCorpusPaise: 370_061_071,
                        surplusOrShortfallPaise: 0,
                        isOnTrack: false,
                        assumedAnnualReturn: 0.07,
                        assumedAnnualInflationRate: 0.04,
                        withdrawalRate: 0.04,
                    },
                ],
            }),
        ).toThrow(RangeError);
        expect(() =>
            createFinancialPlanningReport({
                ...input,
                monthlyIncomePaise: 1_000_000,
                monthlyExpensesPaise: 600_000,
                savingsRate: 0.5,
            }),
        ).toThrow(RangeError);
    });

    it('renders a script-free HTML report with the key figures', () => {
        const html = renderFinancialPlanningReportHtml(createFinancialPlanningReport(buildInput()));
        expect(html).toContain('Financial planning report');
        expect(html).toContain('₹2,384.64');
        expect(html).toContain('Age 55');
        expect(html).toContain('Contribution +10%');
        expect(html).toContain('not a forecast');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('Buy');
    });
});
