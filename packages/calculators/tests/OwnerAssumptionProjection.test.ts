import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { OWNER_ASSUMPTION_LABEL, projectOwnerAssumptionWhatIf } from '../src/index.js';

const base = {
    openingBalancePaise: 100_000,
    openingBalanceBasis: 'owner-entered',
    openingBalanceAsOf: '2027-01-01',
    contributionAmountPaise: 10_000,
    contributionFrequency: 'annual',
    contributionTiming: 'period-start',
    startDate: '2027-01-01',
    horizonMonths: 24,
    assumedAnnualRateBasisPoints: 1000,
    creditingConvention: 'annual',
};

describe('owner-assumption what-if projection (WP30-07)', () => {
    it('golden math: annual contribution at period start, annual crediting', () => {
        // Year 1: (100000 + 10000) * 1.10 = 121000.
        // Year 2: (121000 + 10000) * 1.10 = 144100.
        const result = projectOwnerAssumptionWhatIf(base);
        expect(result.periods).toEqual([
            {
                periodIndex: 1,
                periodEndDate: '2028-01-01',
                contributionPaise: 10_000,
                interestCreditedPaise: 11_000,
                closingBalancePaise: 121_000,
            },
            {
                periodIndex: 2,
                periodEndDate: '2029-01-01',
                contributionPaise: 10_000,
                interestCreditedPaise: 13_100,
                closingBalancePaise: 144_100,
            },
        ]);
        expect(result.finalValuePaise).toBe(144_100);
        expect(result.totalContributionsPaise).toBe(20_000);
        expect(result.totalInterestCreditedPaise).toBe(24_100);
        expect(result.assumptionLabel).toBe(OWNER_ASSUMPTION_LABEL);
        expect(result.assumptions).toEqual(base);
        expect(result.advisoryOnly).toBe(true);
    });

    it('golden math: monthly contributions, quarterly crediting, exact paise rounding', () => {
        // Opening 0, 10000/month at period start, 1200bp nominal,
        // credited quarterly at 3% of the balance at quarter end.
        // Q1 steps: 10000, 20000, 30000 -> interest 900 -> 30900.
        // Q2: 40900, 50900, 60900 -> interest 1827 -> 62727.
        const result = projectOwnerAssumptionWhatIf({
            ...base,
            openingBalancePaise: 0,
            contributionFrequency: 'monthly',
            horizonMonths: 6,
            assumedAnnualRateBasisPoints: 1200,
            creditingConvention: 'quarterly',
        });
        expect(result.periods.map((row) => row.closingBalancePaise)).toEqual([
            10_000, 20_000, 30_900, 40_900, 50_900, 62_727,
        ]);
        expect(result.totalInterestCreditedPaise).toBe(2727);
    });

    it('explicit zero contribution and zero rate are valid owner scenarios', () => {
        const result = projectOwnerAssumptionWhatIf({
            ...base,
            contributionAmountPaise: 0,
            assumedAnnualRateBasisPoints: 0,
        });
        expect(result.finalValuePaise).toBe(100_000);
        expect(result.totalContributionsPaise).toBe(0);
    });

    it('refuses every missing parameter by name; nothing is defaulted or prefilled', () => {
        for (const key of Object.keys(base)) {
            const input: Record<string, unknown> = Object.fromEntries(
                Object.entries(base).filter(([name]) => name !== key),
            );
            expect(() => projectOwnerAssumptionWhatIf(input), key).toThrow(key);
        }
        expect(() => projectOwnerAssumptionWhatIf({ ...base, contributionFrequency: '' })).toThrow(
            'contributionFrequency',
        );
        expect(() => projectOwnerAssumptionWhatIf({ ...base, creditingConvention: null })).toThrow(
            'creditingConvention',
        );
    });

    it('one-off contribution at period end earns nothing; at start it compounds', () => {
        const atEnd = projectOwnerAssumptionWhatIf({
            ...base,
            contributionFrequency: 'one-off',
            contributionTiming: 'period-end',
            horizonMonths: 12,
        });
        expect(atEnd.finalValuePaise).toBe(120_000);
        const atStart = projectOwnerAssumptionWhatIf({
            ...base,
            contributionFrequency: 'one-off',
            contributionTiming: 'period-start',
            horizonMonths: 12,
        });
        expect(atStart.finalValuePaise).toBe(121_000);
    });

    it('calendar dates anchor on start day across IST month boundaries', () => {
        const result = projectOwnerAssumptionWhatIf({
            ...base,
            startDate: '2027-01-31',
            openingBalanceAsOf: '2027-01-31',
            contributionFrequency: 'monthly',
            creditingConvention: 'monthly',
            horizonMonths: 3,
        });
        expect(result.periods.map((row) => row.periodEndDate)).toEqual([
            '2027-02-28',
            '2027-03-31',
            '2027-04-30',
        ]);
        expect(result.endDate).toBe('2027-04-30');
    });

    it('refuses a horizon that cuts an interval, unknown and statutory fields', () => {
        expect(() => projectOwnerAssumptionWhatIf({ ...base, horizonMonths: 18 })).toThrow(
            'never silently truncated',
        );
        expect(() => projectOwnerAssumptionWhatIf({ ...base, maturityDate: '2042-01-01' })).toThrow(
            'unknown field',
        );
        const result = projectOwnerAssumptionWhatIf(base);
        for (const forbidden of ['maturity', 'withdrawal', 'annuity', 'tax', 'limit', 'tier']) {
            expect(Object.keys(result).join(' ')).not.toContain(forbidden);
            expect(Object.keys(result.assumptions).join(' ')).not.toContain(forbidden);
        }
    });

    it('module source carries no scheme constants or statutory vocabulary as logic', () => {
        const source = readFileSync(
            new URL('../src/OwnerAssumptionProjection.ts', import.meta.url),
            'utf8',
        );
        // The header explains the absence; assert no scheme identifiers
        // or scheme numbers exist outside comments.
        const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(/ppf|nps/i);
        expect(code).not.toMatch(/150000|1_50_000|7\.1|8\.25/);
    });
});
