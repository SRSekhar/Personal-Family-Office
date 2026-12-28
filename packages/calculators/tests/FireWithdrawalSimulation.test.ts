import { describe, expect, it } from 'vitest';
import {
    compareRetirementWithdrawalInflationScenarios,
    simulateRetirementWithdrawal,
    type RetirementWithdrawalInput,
} from '../src/FireWithdrawalSimulation.js';

// Synthetic fixture, paise. Corpus ₹12,000, withdrawal ₹1,000/month.
const base: RetirementWithdrawalInput = {
    startingCorpusPaise: 1_200_000,
    retirementAgeYears: 60,
    horizonYears: 1,
    withdrawalMode: 'inflation-indexed-amount',
    monthlyWithdrawalTodayPaise: 100_000,
    expectedAnnualReturn: 0,
    annualInflationRate: 0,
    withdrawalTiming: 'end-of-month',
};

describe('simulateRetirementWithdrawal', () => {
    it('exact zero-return/zero-inflation: corpus lasts exactly the horizon, then depletes', () => {
        const r = simulateRetirementWithdrawal(base);
        expect(r.kind).toBe('simulation');
        expect(r.disclaimer).toMatch(/not a forecast/);
        expect(r.endingBalancePaise).toBe(0);
        expect(r.totalWithdrawalsPaidPaise).toBe(1_200_000);
        expect(r.totalUnmetWithdrawalsPaise).toBe(0);
        expect(r.depletionMonth).toBeNull();
        expect(r.lastedFullHorizon).toBe(true);
        expect(r.rows).toHaveLength(1);
        expect(r.rows[0]?.withdrawalsPaidPaise).toBe(1_200_000);

        const longer = simulateRetirementWithdrawal({ ...base, horizonYears: 2 });
        expect(longer.depletionMonth).toBe(13);
        expect(longer.depletionAgeYears).toBeCloseTo(60 + 13 / 12, 12);
        expect(longer.totalWithdrawalsPaidPaise).toBe(1_200_000);
        expect(longer.totalUnmetWithdrawalsPaise).toBe(1_200_000);
        expect(longer.endingBalancePaise).toBe(0); // floored, never negative
        expect(longer.lastedFullHorizon).toBe(false);
        expect(longer.warnings.join(' ')).toMatch(/unmet withdrawals/);
    });

    it('partial final withdrawal pays what remains and records the shortfall paise-exactly', () => {
        const r = simulateRetirementWithdrawal({
            ...base,
            startingCorpusPaise: 1_150_000,
        });
        // 11 full months (1,100,000), month 12 pays 50,000 of 100,000.
        expect(r.depletionMonth).toBe(12);
        expect(r.totalWithdrawalsPaidPaise).toBe(1_150_000);
        expect(r.totalUnmetWithdrawalsPaise).toBe(50_000);
        expect(r.totalDesiredWithdrawalsPaise).toBe(1_200_000);
    });

    it('inflation indexes withdrawals monthly and deflates the ending balance to today', () => {
        const r = simulateRetirementWithdrawal({
            ...base,
            startingCorpusPaise: 100_000_000,
            annualInflationRate: 0.1,
        });
        // Month m (0-based) desired = round(100,000 × 1.1^(m/12)).
        const expectedDesired = Array.from({ length: 12 }, (_, m) =>
            Math.round(100_000 * Math.pow(1.1, m / 12)),
        ).reduce((a, b) => a + b, 0);
        expect(r.totalDesiredWithdrawalsPaise).toBe(expectedDesired);
        expect(r.endingBalancePaise).toBe(100_000_000 - expectedDesired);
        expect(r.endingBalanceTodayPaise).toBe(Math.round(r.endingBalancePaise / 1.1));
        expect(r.assumptions.annualInflationRate).toBe(0.1);
    });

    it('withdrawal timing is caller-chosen and changes the outcome under positive return', () => {
        const monthlyOnePercent = Math.pow(1.01, 12) - 1;
        const end = simulateRetirementWithdrawal({
            ...base,
            expectedAnnualReturn: monthlyOnePercent,
        });
        const start = simulateRetirementWithdrawal({
            ...base,
            expectedAnnualReturn: monthlyOnePercent,
            withdrawalTiming: 'start-of-month',
        });
        // Withdrawing before growth forgoes a month of return on each
        // withdrawal, so the start-of-month corpus ends lower.
        expect(start.endingBalancePaise).toBeLessThan(end.endingBalancePaise);
        expect(end.lastedFullHorizon).toBe(true);
    });

    it('percentage-of-balance withdraws rate/12 of the balance and shrinks with it', () => {
        const { monthlyWithdrawalTodayPaise: _omitted, ...rest } = base;
        const r = simulateRetirementWithdrawal({
            ...rest,
            withdrawalMode: 'percentage-of-balance',
            annualWithdrawalRate: 0.12,
        });
        // Month 1 pays 1% of 1,200,000 = 12,000; balance decays ×0.99
        // monthly (paise-rounded), never depleting.
        expect(r.depletionMonth).toBeNull();
        expect(r.endingBalancePaise).toBeGreaterThan(1_060_000);
        expect(r.endingBalancePaise).toBeLessThan(1_070_000);
        expect(r.totalWithdrawalsPaidPaise).toBe(1_200_000 - r.endingBalancePaise);
        expect(r.warnings.join(' ')).toMatch(/shrink as the balance falls/);
    });

    it('other income offsets the desired withdrawal only when supplied', () => {
        const r = simulateRetirementWithdrawal({
            ...base,
            startingCorpusPaise: 480_000,
            monthlyOtherIncomeTodayPaise: 60_000,
        });
        // Net 40,000/month × 12 = 480,000 exactly.
        expect(r.endingBalancePaise).toBe(0);
        expect(r.totalOtherIncomePaise).toBe(720_000);
        expect(r.lastedFullHorizon).toBe(true);
        expect(simulateRetirementWithdrawal(base).warnings.join(' ')).toMatch(/No other income/);
    });

    it('fails closed: no default return, inflation, timing or withdrawal basis', () => {
        const omit = (key: keyof RetirementWithdrawalInput): RetirementWithdrawalInput => {
            return Object.fromEntries(
                Object.entries(base).filter(([name]) => name !== key),
            ) as RetirementWithdrawalInput;
        };
        expect(() => simulateRetirementWithdrawal(omit('expectedAnnualReturn'))).toThrow(
            /expectedAnnualReturn is required.*no default/,
        );
        expect(() => simulateRetirementWithdrawal(omit('annualInflationRate'))).toThrow(
            /annualInflationRate is required.*no default/,
        );
        expect(() => simulateRetirementWithdrawal(omit('withdrawalTiming'))).toThrow(
            /withdrawalTiming is required.*no default/,
        );
        expect(() => simulateRetirementWithdrawal(omit('monthlyWithdrawalTodayPaise'))).toThrow(
            /monthlyWithdrawalTodayPaise is required/,
        );
        expect(() => simulateRetirementWithdrawal({ ...base, annualWithdrawalRate: 0.04 })).toThrow(
            /ambiguous/,
        );
        expect(() =>
            simulateRetirementWithdrawal({
                ...base,
                withdrawalMode: 'percentage-of-balance',
            }),
        ).toThrow(/ambiguous|annualWithdrawalRate is required/);
        expect(() => simulateRetirementWithdrawal({ ...base, startingCorpusPaise: 1.5 })).toThrow(
            /integer paise/,
        );
        expect(() => simulateRetirementWithdrawal({ ...base, horizonYears: 0 })).toThrow(
            /horizonYears/,
        );
    });
});

describe('compareRetirementWithdrawalInflationScenarios', () => {
    it('caller-labelled inflation scenarios, unranked, exact assumptions recorded', () => {
        const scenarios = compareRetirementWithdrawalInflationScenarios(
            { ...base, startingCorpusPaise: 100_000_000, horizonYears: 10 },
            [
                { id: 'flat', name: 'No inflation (yours)', annualInflationRate: 0 },
                { id: 'high', name: 'High inflation (yours)', annualInflationRate: 0.08 },
            ],
        );
        expect(scenarios.map((s) => s.id)).toEqual(['flat', 'high']);
        const [flat, high] = scenarios as [
            NonNullable<(typeof scenarios)[0]>,
            NonNullable<(typeof scenarios)[1]>,
        ];
        expect(flat.expectedAnnualReturn).toBe(0); // base caller return held, not defaulted
        expect(high.result.totalDesiredWithdrawalsPaise).toBeGreaterThan(
            flat.result.totalDesiredWithdrawalsPaise,
        );
        expect(high.result.endingBalancePaise).toBeLessThan(flat.result.endingBalancePaise);
        expect(high.result.kind).toBe('simulation');
        expect(high.result.assumptions.annualInflationRate).toBe(0.08);
    });

    it('scenario return override is caller-supplied; missing inflation refused', () => {
        const [scenario] = compareRetirementWithdrawalInflationScenarios(base, [
            {
                id: 's',
                name: 'S',
                annualInflationRate: 0.05,
                expectedAnnualReturn: 0.07,
            },
        ]);
        expect(scenario?.expectedAnnualReturn).toBe(0.07);
        expect(() =>
            compareRetirementWithdrawalInflationScenarios(base, [{ id: 's', name: 'S' } as never]),
        ).toThrow(/annualInflationRate is required.*no default/);
        expect(() =>
            compareRetirementWithdrawalInflationScenarios(base, [
                { id: 's', name: 'S', annualInflationRate: 0 },
                { id: 's', name: 'S again', annualInflationRate: 0.01 },
            ]),
        ).toThrow(/Duplicate/);
        expect(() => compareRetirementWithdrawalInflationScenarios(base, [])).toThrow(
            /At least one/,
        );
    });
});
