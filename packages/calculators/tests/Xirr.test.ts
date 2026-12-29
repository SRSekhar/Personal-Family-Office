import { describe, expect, it } from 'vitest';

import { calculateXirr, type XirrCashFlow } from '../src/index.js';

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;
const DAYS_PER_YEAR = 365;

describe('calculateXirr', () => {
    it('refuses to round an isolated multi-sign root to exactly minus 100 percent', () => {
        const flows = [-10000, 100, -10000, 5000].map((amount, i) => ({
            amount,
            date: new Date(Date.UTC(2025, 0, 1 + i * 5)),
        }));
        expect(() => calculateXirr(flows)).toThrow(/representable rate domain/);
    });

    it('keeps short endpoint gaps from excluding a dividend stream root in either time direction', () => {
        const days = [0, 181, 365, 396];
        const amounts = [-10000, 500, -10000, 30000];
        // Independent reference: evaluate dated NPV directly in rate space.
        const npv = (rate: number): number => amounts.reduce((sum, amount, i) =>
            sum + amount / (1 + rate) ** ((days[i] as number) / 365), 0);
        let lo = 0;
        let hi = 1;
        expect(npv(lo)).toBeGreaterThan(0);
        expect(npv(hi)).toBeLessThan(0);
        for (let i = 0; i < 60; i++) {
            const mid = (lo + hi) / 2;
            if (npv(mid) > 0) {lo = mid;} else {hi = mid;}
        }
        for (const reverse of [true, false]) {
            for (const sign of [1, -1]) {
                const flows = days.map((day, i) => ({
                    date: new Date(Date.UTC(2025, 0, 1 + (reverse ? 396 - day : day))),
                    amount: sign * (amounts[i] as number),
                }));
                if (reverse) {flows.reverse();}
                expect(calculateXirr(flows)).toBeCloseTo(reverse ? 1 / (1 + lo) - 1 : lo, 8);
            }
        }
    });

    it('calculates an annualized return for a one-year investment', () => {
        expect(calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -1000 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 1210 }
        ])).toBeCloseTo(0.21, 9);
    });

    it('supports a negative return close to -100%', () => {
        expect(calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -1000 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 100 }
        ])).toBeCloseTo(-0.9, 9);
    });

    it('handles multiple contributions before a terminal inflow', () => {
        const cashFlows: XirrCashFlow[] = [
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -500 },
            { date: new Date('2021-07-02T00:00:00.000Z'), amount: -500 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 1100 }
        ];

        const rate = calculateXirr(cashFlows);
        expect(Math.abs(calculateNetPresentValue(cashFlows, rate))).toBeLessThan(1e-7);
    });

    it('nets cash flows that occur on the same date', () => {
        expect(calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: 25 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 100 }
        ])).toBeCloseTo(1 / 3, 9);
    });

    it('expands the bracket to solve a high positive return', () => {
        expect(calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 1100 }
        ])).toBeCloseTo(10, 8);
    });

    it('solves dividend reinvestment (three sign changes) when the root is unique', () => {
        // Hand-derived: at 10%, future values are
        // -1000*1.331 + 100*1.21 - 100*1.1 + 1320 = 0 exactly, and
        // NPV'(x) in discount factor x has no real root, so the
        // 10% root is the only one. Dates are exact ACT/365 years.
        expect(calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -1000 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 100 },
            { date: new Date('2023-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2024-01-01T00:00:00.000Z'), amount: 1320 }
        ])).toBeCloseTo(0.1, 9);
    });

    it('rejects a multi-sign-change stream with two distinct roots as ambiguous', () => {
        // Classic two-IRR stream: NPV = 0 at both 10% and 20%
        // (-100 + 230/1.1 - 132/1.21 = 0; -100 + 230/1.2 - 132/1.44 = 0).
        // Neither root may be silently chosen.
        expect(() => calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 230 },
            { date: new Date('2023-01-01T00:00:00.000Z'), amount: -132 }
        ])).toThrow(/2 distinct roots/);
    });

    it('rejects a multi-sign-change stream with no root instead of inventing one', () => {
        // -100 + 200/sqrt(1+r) - 110/(1+r): discriminant of the
        // quadratic in 1/sqrt(1+r) is negative, NPV < 0 everywhere.
        expect(() => calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2021-07-02T00:00:00.000Z'), amount: 200 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: -110 }
        ])).toThrow(/has no root/);
    });

    it('rejects a tangent (double) root as uncertifiable rather than guessing', () => {
        // -100 + 200/(1+r) - 100/(1+r)^2 = -100 * (r/(1+r))^2 <= 0,
        // touching zero only at r = 0 without crossing.
        expect(() => calculateXirr([
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 200 },
            { date: new Date('2023-01-01T00:00:00.000Z'), amount: -100 }
        ])).toThrow(/unique root could not be certified/);
    });

    it.each([
        ['fewer than two cash flows', [{ date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 }]],
        ['no positive cash flow', [
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: -110 }
        ]],
        ['no negative cash flow', [
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: 100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 110 }
        ]],
        ['invalid date', [
            { date: new Date('not-a-date'), amount: -100 },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 110 }
        ]],
        ['non-finite amount', [
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: Number.NaN },
            { date: new Date('2022-01-01T00:00:00.000Z'), amount: 110 }
        ]],
        ['all cash flows on one date', [
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: -100 },
            { date: new Date('2021-01-01T00:00:00.000Z'), amount: 110 }
        ]]
    ])('rejects invalid input: %s', (_description, cashFlows) => {
        expect(() => calculateXirr(cashFlows)).toThrow(RangeError);
    });
});

function calculateNetPresentValue(cashFlows: readonly XirrCashFlow[], rate: number): number {
    const baseTimestamp = Math.min(...cashFlows.map((flow) => flow.date.getTime()));

    return cashFlows.reduce((value, flow) => {
        const years = (flow.date.getTime() - baseTimestamp) / DAY_IN_MILLISECONDS / DAYS_PER_YEAR;
        return value + (flow.amount / Math.pow(1 + rate, years));
    }, 0);
}
