import { describe, expect, it } from 'vitest';

import {
    analyzeGoalEarmarking,
    type EarmarkingGoal,
    type GoalEarmarkingInput,
} from '../src/index.js';

const AS_OF = new Date(Date.UTC(2027, 0, 1));

function must<T>(value: T | undefined): T {
    if (value === undefined) {
        throw new Error('expected a value to be present');
    }
    return value;
}

const EDUCATION: EarmarkingGoal = {
    id: 'education',
    name: 'Education',
    priority: 'high',
    targetAmountPaise: 1_200_000,
    targetDate: '2028-01-01',
};

const TRAVEL: EarmarkingGoal = {
    id: 'travel',
    name: 'Travel',
    priority: 'low',
    targetAmountPaise: 300_000,
    targetDate: '2027-07-01',
};

/**
 * Hand-computed base scenario (integer paise, no returns):
 * - Mutual fund 1,000,000: 60% to education (600,000), 10% to travel
 *   (100,000); 300,000 unearmarked.
 * - Cash 200,000: 50,000 to travel; 150,000 unearmarked.
 * - Education: earmarked 600,000 (50%), contributions 40,000 x 12
 *   months = 480,000, projected 1,080,000, shortfall 120,000.
 * - Travel: earmarked 150,000 (50%), contributions 25,000 x 6 months
 *   = 150,000, projected 300,000, on track.
 * - Cash flow 50,000/month vs 65,000 committed Jan-Jun 2027:
 *   over-committed by 15,000/month; priority order funds education's
 *   40,000 in full and 10,000 of travel's 25,000.
 */
function baseInput(overrides: Partial<GoalEarmarkingInput> = {}): GoalEarmarkingInput {
    return {
        asOfDate: AS_OF,
        goals: [EDUCATION, TRAVEL],
        assets: [
            { id: 'mutual-fund', label: 'Mutual fund', valuePaise: 1_000_000 },
            { id: 'cash', valuePaise: 200_000 },
        ],
        assetEarmarks: [
            { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 6_000 },
            { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 1_000 },
            { assetId: 'cash', goalId: 'travel', amountPaise: 50_000 },
        ],
        contributionEarmarks: [
            { goalId: 'education', monthlyAmountPaise: 40_000 },
            { goalId: 'travel', monthlyAmountPaise: 25_000 },
        ],
        monthlyCashflowPaise: 50_000,
        ...overrides,
    };
}

describe('analyzeGoalEarmarking funding progress', () => {
    it('reports partial funding, projected shortfall, and on-track goals with no returns', () => {
        const result = analyzeGoalEarmarking(baseInput());
        const education = must(result.goals.find((goal) => goal.goalId === 'education'));
        const travel = must(result.goals.find((goal) => goal.goalId === 'travel'));

        expect(result.asOfDate).toBe('2027-01-01');
        expect(education).toMatchObject({
            earmarkedPaise: 600_000,
            knownEarmarkedPaise: 600_000,
            progressPercent: 50,
            remainingPaise: 600_000,
            excessAboveTargetPaise: 0,
            scheduledContributionsPaise: 480_000,
            projectedPaise: 1_080_000,
            shortfallAtTargetPaise: 120_000,
            monthsToTarget: 12,
            isOverdue: false,
            status: 'shortfall',
        });
        expect(travel).toMatchObject({
            earmarkedPaise: 150_000,
            progressPercent: 50,
            remainingPaise: 150_000,
            scheduledContributionsPaise: 150_000,
            projectedPaise: 300_000,
            shortfallAtTargetPaise: 0,
            monthlyPaceNeededPaise: 25_000,
            monthsToTarget: 6,
            status: 'on-track-by-contributions',
        });
        expect(result.totals).toEqual({
            targetAmountPaise: 1_500_000,
            knownEarmarkedPaise: 750_000,
            earmarkedPaise: 750_000,
            knownUnearmarkedPaise: 450_000,
            unknownValuationAssetCount: 0,
            activeMonthlyContributionsPaise: 65_000,
            monthlyCashflowPaise: 50_000,
        });
        expect(result.assets.find((asset) => asset.assetId === 'mutual-fund')).toMatchObject({
            claimedBasisPoints: 7_000,
            knownClaimedPaise: 700_000,
            recognisedPaise: 700_000,
            unearmarkedPaise: 300_000,
        });
        expect(result.assumptions.length).toBeGreaterThan(0);
        expect(result.assumptions[0]).toContain('No investment return');
    });

    it('flags the shortfall by target date as a conflict', () => {
        const result = analyzeGoalEarmarking(baseInput());
        const shortfall = must(
            result.conflicts.find((conflict) => conflict.kind === 'goal-shortfall-at-target-date'),
        );
        expect(shortfall.goalIds).toEqual(['education']);
        expect(shortfall.detail).toContain('120000 paise short');
        expect(shortfall.detail).toContain('2028-01-01');
    });

    it('is deterministic, including under reversed input order', () => {
        const first = analyzeGoalEarmarking(baseInput());
        expect(analyzeGoalEarmarking(baseInput())).toEqual(first);
        const reversed = analyzeGoalEarmarking(
            baseInput({
                goals: [TRAVEL, EDUCATION],
                assets: [...baseInput().assets].reverse(),
                assetEarmarks: [...baseInput().assetEarmarks].reverse(),
                contributionEarmarks: [...(baseInput().contributionEarmarks ?? [])].reverse(),
            }),
        );
        expect(reversed.conflicts).toEqual(first.conflicts);
        expect(reversed.totals).toEqual(first.totals);
        for (const goal of first.goals) {
            expect(reversed.goals.find((item) => item.goalId === goal.goalId)).toEqual(goal);
        }
    });

    it('rounds basis-point earmarks down to whole paise', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [EDUCATION],
            assets: [{ id: 'odd', valuePaise: 101 }],
            assetEarmarks: [{ assetId: 'odd', goalId: 'education', allocationBasisPoints: 3_333 }],
            contributionEarmarks: [],
        });
        // floor(101 * 3333 / 10000) = floor(33.6633) = 33.
        expect(must(result.goals[0]).earmarkedPaise).toBe(33);
        expect(must(result.assets[0]).unearmarkedPaise).toBe(68);
    });

    it('marks a goal funded above target and flags the trapped excess', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [TRAVEL],
            assets: [{ id: 'cash', valuePaise: 400_000 }],
            assetEarmarks: [{ assetId: 'cash', goalId: 'travel', amountPaise: 350_000 }],
            contributionEarmarks: [],
        });
        expect(result.goals[0]).toMatchObject({
            status: 'funded',
            excessAboveTargetPaise: 50_000,
            remainingPaise: 0,
            monthlyPaceNeededPaise: 0,
            shortfallAtTargetPaise: 0,
        });
        expect(result.conflicts.map((conflict) => conflict.kind)).toEqual([
            'earmarked-above-target',
        ]);
        expect(must(result.conflicts[0]).excessPaise).toBe(50_000);
    });

    it('marks an incomplete past-due goal as an overdue shortfall with no monthly pace', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [{ ...TRAVEL, targetDate: '2026-12-01' }],
            assets: [{ id: 'cash', valuePaise: 100_000 }],
            assetEarmarks: [{ assetId: 'cash', goalId: 'travel', amountPaise: 100_000 }],
            contributionEarmarks: [],
        });
        expect(result.goals[0]).toMatchObject({
            status: 'overdue-shortfall',
            isOverdue: true,
            monthlyPaceNeededPaise: null,
            shortfallAtTargetPaise: 200_000,
        });
    });
});

describe('analyzeGoalEarmarking over-allocation', () => {
    const overAllocated = (overrides: Partial<GoalEarmarkingInput> = {}): GoalEarmarkingInput => ({
        asOfDate: AS_OF,
        goals: [EDUCATION, TRAVEL],
        assets: [{ id: 'mutual-fund', valuePaise: 1_000_000 }],
        assetEarmarks: [
            { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 7_000 },
            { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 4_000 },
        ],
        contributionEarmarks: [],
        ...overrides,
    });

    it('refuses earmarks claiming more than 100% of an asset by default', () => {
        expect(() => analyzeGoalEarmarking(overAllocated())).toThrow(RangeError);
        expect(() => analyzeGoalEarmarking(overAllocated())).toThrow(/beyond 100%/);
        expect(() => analyzeGoalEarmarking(overAllocated())).toThrow(/11000 basis points/);
    });

    it('refuses fixed-amount earmarks exceeding the asset value', () => {
        expect(() =>
            analyzeGoalEarmarking(
                overAllocated({
                    assetEarmarks: [
                        { assetId: 'mutual-fund', goalId: 'education', amountPaise: 800_000 },
                        { assetId: 'mutual-fund', goalId: 'travel', amountPaise: 300_000 },
                    ],
                }),
            ),
        ).toThrow(/1100000 paise claimed against a value of 1000000 paise/);
    });

    it('in report mode caps recognition at 100% in priority order and flags the excess', () => {
        const result = analyzeGoalEarmarking(overAllocated({ onOverAllocation: 'report' }));
        const education = must(result.goals.find((goal) => goal.goalId === 'education'));
        const travel = must(result.goals.find((goal) => goal.goalId === 'travel'));
        // High-priority education is recognised in full; low-priority
        // travel keeps only the remaining 300,000 of its 400,000 claim,
        // so the asset is never double-counted.
        expect(education.earmarkedPaise).toBe(700_000);
        expect(travel.earmarkedPaise).toBe(300_000);
        expect(travel.earmarks[0]).toMatchObject({
            claimedPaise: 400_000,
            recognisedPaise: 300_000,
            excessPaise: 100_000,
        });
        expect(result.totals.earmarkedPaise).toBe(1_000_000);
        const conflict = must(
            result.conflicts.find((item) => item.kind === 'asset-over-earmarked'),
        );
        expect(conflict).toMatchObject({
            assetId: 'mutual-fund',
            goalIds: ['education', 'travel'],
            excessPaise: 100_000,
            excessBasisPoints: 1_000,
        });
    });
});

describe('analyzeGoalEarmarking cash-flow competition', () => {
    it('detects competing goals over-committing the same cash flow, by segment', () => {
        const result = analyzeGoalEarmarking(baseInput());
        const conflict = must(
            result.conflicts.find((item) => item.kind === 'cashflow-overcommitted'),
        );
        expect(conflict).toMatchObject({
            goalIds: ['education', 'travel'],
            excessPaise: 15_000,
            periodStart: '2027-01',
            periodEnd: '2027-06',
        });
    });

    it('shows priority-order absorption of scarce cash flow', () => {
        const result = analyzeGoalEarmarking(baseInput());
        expect(result.cashflowAllocations).toEqual([
            {
                goalId: 'education',
                requestedMonthlyPaise: 40_000,
                fundedMonthlyPaise: 40_000,
                unfundedMonthlyPaise: 0,
            },
            {
                goalId: 'travel',
                requestedMonthlyPaise: 25_000,
                fundedMonthlyPaise: 10_000,
                unfundedMonthlyPaise: 15_000,
            },
        ]);
    });

    it('reports unknown capacity as unverifiable, never as zero', () => {
        const input = baseInput();
        delete (input as { monthlyCashflowPaise?: number }).monthlyCashflowPaise;
        const result = analyzeGoalEarmarking(input);
        expect(result.totals.monthlyCashflowPaise).toBeNull();
        expect(result.conflicts.map((conflict) => conflict.kind)).toContain(
            'missing-cashflow-capacity',
        );
        expect(result.conflicts.map((conflict) => conflict.kind)).not.toContain(
            'cashflow-overcommitted',
        );
        expect(result.cashflowAllocations[0]).toMatchObject({
            fundedMonthlyPaise: null,
            unfundedMonthlyPaise: null,
        });
    });

    it('flags a contribution that falls outside the goal window and counts it as zero', () => {
        const result = analyzeGoalEarmarking(
            baseInput({
                contributionEarmarks: [
                    { goalId: 'travel', monthlyAmountPaise: 25_000, startDate: '2027-08-01' },
                ],
            }),
        );
        const travel = must(result.goals.find((goal) => goal.goalId === 'travel'));
        expect(travel.scheduledContributionsPaise).toBe(0);
        expect(result.conflicts.map((conflict) => conflict.kind)).toContain(
            'contribution-outside-goal-window',
        );
    });
});

describe('analyzeGoalEarmarking missing data', () => {
    it('treats a missing valuation as unknown, not zero', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [EDUCATION],
            assets: [
                { id: 'unvalued', valuePaise: null },
                { id: 'cash', valuePaise: 100_000 },
            ],
            assetEarmarks: [
                { assetId: 'unvalued', goalId: 'education', allocationBasisPoints: 5_000 },
                { assetId: 'cash', goalId: 'education', amountPaise: 100_000 },
            ],
            contributionEarmarks: [],
        });
        expect(result.goals[0]).toMatchObject({
            knownEarmarkedPaise: 100_000,
            earmarkedPaise: null,
            progressPercent: null,
            remainingPaise: null,
            projectedPaise: null,
            shortfallAtTargetPaise: null,
            status: 'unknown',
        });
        expect(result.totals.earmarkedPaise).toBeNull();
        expect(result.totals.unknownValuationAssetCount).toBe(1);
        expect(result.conflicts.map((conflict) => conflict.kind)).toContain(
            'missing-asset-valuation',
        );
    });

    it('flags fixed-amount claims on an unvalued asset as unverifiable against 100%', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [EDUCATION],
            assets: [{ id: 'unvalued', valuePaise: null }],
            assetEarmarks: [{ assetId: 'unvalued', goalId: 'education', amountPaise: 10_000 }],
            contributionEarmarks: [],
        });
        expect(result.conflicts.map((conflict) => conflict.kind)).toEqual(
            expect.arrayContaining(['missing-asset-valuation', 'unverifiable-asset-allocation']),
        );
        expect(must(result.goals[0]).earmarkedPaise).toBeNull();
    });

    it('distinguishes an omitted contribution plan (unknown) from an empty one (zero)', () => {
        const omitted = analyzeGoalEarmarking(
            baseInput({ contributionEarmarks: undefined, monthlyCashflowPaise: null }),
        );
        expect(omitted.goals[0]).toMatchObject({
            scheduledContributionsPaise: null,
            projectedPaise: null,
            status: 'unknown',
        });
        expect(omitted.totals.activeMonthlyContributionsPaise).toBeNull();

        const empty = analyzeGoalEarmarking(baseInput({ contributionEarmarks: [] }));
        expect(empty.goals[0]).toMatchObject({
            scheduledContributionsPaise: 0,
            projectedPaise: 600_000,
            status: 'shortfall',
        });
        expect(empty.totals.activeMonthlyContributionsPaise).toBe(0);
    });
});

describe('analyzeGoalEarmarking review fixes', () => {
    it('refuses over-100% basis points mixed with a fixed amount on an unvalued asset (P1)', () => {
        const mixed: GoalEarmarkingInput = {
            asOfDate: AS_OF,
            goals: [EDUCATION, TRAVEL, { ...TRAVEL, id: 'car', name: 'Car' }],
            assets: [{ id: 'unvalued', valuePaise: null }],
            assetEarmarks: [
                { assetId: 'unvalued', goalId: 'education', allocationBasisPoints: 7_000 },
                { assetId: 'unvalued', goalId: 'travel', allocationBasisPoints: 7_000 },
                { assetId: 'unvalued', goalId: 'car', amountPaise: 1 },
            ],
            contributionEarmarks: [],
        };
        expect(() => analyzeGoalEarmarking(mixed)).toThrow(/14000 basis points/);
        const reported = analyzeGoalEarmarking({ ...mixed, onOverAllocation: 'report' });
        expect(must(reported.assets[0]).claimedBasisPoints).toBe(14_000);
        expect(
            must(reported.conflicts.find((item) => item.kind === 'asset-over-earmarked')),
        ).toMatchObject({ excessBasisPoints: 4_000, excessPaise: null });
    });

    it('paces over counted whole months on a one-month horizon (P1)', () => {
        // 1 Mar -> 1 Apr is 31 days but one counted monthly
        // contribution; pace must close the whole gap in that month.
        const result = analyzeGoalEarmarking({
            asOfDate: new Date(Date.UTC(2027, 2, 1)),
            goals: [{ ...TRAVEL, targetDate: '2027-04-01' }],
            assets: [{ id: 'cash', valuePaise: 100_000 }],
            assetEarmarks: [{ assetId: 'cash', goalId: 'travel', amountPaise: 100_000 }],
            contributionEarmarks: [],
        });
        expect(must(result.goals[0])).toMatchObject({
            monthsToTarget: 1,
            remainingPaise: 200_000,
            monthlyPaceNeededPaise: 200_000,
        });
    });

    it('includes a mid-month contribution start in that month segment (P2)', () => {
        const result = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [EDUCATION, TRAVEL],
            assets: [],
            assetEarmarks: [],
            contributionEarmarks: [
                { goalId: 'education', monthlyAmountPaise: 40_000, startDate: '2027-01-15' },
                { goalId: 'travel', monthlyAmountPaise: 25_000, startDate: '2027-01-15' },
            ],
            monthlyCashflowPaise: 50_000,
        });
        const conflict = must(
            result.conflicts.find((item) => item.kind === 'cashflow-overcommitted'),
        );
        expect(conflict).toMatchObject({
            goalIds: ['education', 'travel'],
            excessPaise: 15_000,
            periodStart: '2027-01',
        });
        expect(result.totals.activeMonthlyContributionsPaise).toBe(65_000);
    });

    it('reports funded when known earmarks meet target despite unknowns (P2)', () => {
        // Contribution plan omitted.
        const omittedPlan = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [TRAVEL],
            assets: [{ id: 'cash', valuePaise: 400_000 }],
            assetEarmarks: [{ assetId: 'cash', goalId: 'travel', amountPaise: 300_000 }],
        });
        expect(must(omittedPlan.goals[0])).toMatchObject({
            status: 'funded',
            projectedPaise: null,
            scheduledContributionsPaise: null,
        });
        // Another earmarked asset unvalued; known subtotal meets target.
        const unvaluedOther = analyzeGoalEarmarking({
            asOfDate: AS_OF,
            goals: [TRAVEL],
            assets: [
                { id: 'cash', valuePaise: 400_000 },
                { id: 'unvalued', valuePaise: null },
            ],
            assetEarmarks: [
                { assetId: 'cash', goalId: 'travel', amountPaise: 300_000 },
                { assetId: 'unvalued', goalId: 'travel', allocationBasisPoints: 5_000 },
            ],
            contributionEarmarks: [],
        });
        expect(must(unvaluedOther.goals[0])).toMatchObject({
            status: 'funded',
            knownEarmarkedPaise: 300_000,
            earmarkedPaise: null,
            projectedPaise: null,
        });
    });
});

describe('analyzeGoalEarmarking validation', () => {
    it.each([
        ['no goals', { goals: [] }],
        ['duplicate goal id', { goals: [EDUCATION, EDUCATION] }],
        ['zero target', { goals: [{ ...EDUCATION, targetAmountPaise: 0 }] }],
        ['impossible target date', { goals: [{ ...EDUCATION, targetDate: '2027-02-29' }] }],
        [
            'duplicate asset id',
            {
                assets: [
                    { id: 'cash', valuePaise: 1 },
                    { id: 'cash', valuePaise: 2 },
                ],
            },
        ],
        ['negative asset value', { assets: [{ id: 'cash', valuePaise: -1 }] }],
        [
            'unknown asset reference',
            { assetEarmarks: [{ assetId: 'nope', goalId: 'education', amountPaise: 1 }] },
        ],
        [
            'unknown goal reference',
            { assetEarmarks: [{ assetId: 'cash', goalId: 'nope', amountPaise: 1 }] },
        ],
        [
            'duplicate asset-to-goal earmark',
            {
                assetEarmarks: [
                    { assetId: 'cash', goalId: 'travel', amountPaise: 1 },
                    { assetId: 'cash', goalId: 'travel', amountPaise: 2 },
                ],
            },
        ],
        [
            'both basis points and amount',
            {
                assetEarmarks: [
                    {
                        assetId: 'cash',
                        goalId: 'travel',
                        amountPaise: 1,
                        allocationBasisPoints: 100,
                    },
                ],
            },
        ],
        [
            'neither basis points nor amount',
            { assetEarmarks: [{ assetId: 'cash', goalId: 'travel' }] },
        ],
        [
            'basis points above 10000',
            {
                assetEarmarks: [
                    { assetId: 'cash', goalId: 'travel', allocationBasisPoints: 10_001 },
                ],
            },
        ],
        [
            'contribution to unknown goal',
            { contributionEarmarks: [{ goalId: 'nope', monthlyAmountPaise: 1 }] },
        ],
        [
            'contribution ending before it starts',
            {
                contributionEarmarks: [
                    {
                        goalId: 'travel',
                        monthlyAmountPaise: 1,
                        startDate: '2027-06-01',
                        endDate: '2027-01-01',
                    },
                ],
            },
        ],
        ['negative cash-flow capacity', { monthlyCashflowPaise: -1 }],
        ['invalid as-of date', { asOfDate: new Date(Number.NaN) }],
    ])('rejects %s', (_label, overrides) => {
        expect(() => analyzeGoalEarmarking(baseInput(overrides))).toThrow(RangeError);
    });
});
