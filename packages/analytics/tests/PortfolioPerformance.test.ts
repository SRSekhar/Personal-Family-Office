import { Currency, Money } from '@pfo/models';
import { describe, expect, it } from 'vitest';

import { analyzePortfolioPerformance } from '../src/PortfolioPerformance.js';
import type { InvestmentCashFlow } from '../src/InvestmentPerformanceAnalysis.js';

function flow(amount: number, date: string): InvestmentCashFlow {
    return { amount: new Money(amount, Currency.INR), date: new Date(date) };
}

describe('analyzePortfolioPerformance', () => {
    it('unifies XIRR, absolute/annualised return, risk and benchmark comparison', () => {
        const result = analyzePortfolioPerformance({
            currency: Currency.INR,
            cashFlows: [
                flow(-100000, '2025-01-01T00:00:00.000Z'),
                flow(121000, '2026-01-01T00:00:00.000Z'),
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

        expect(result.currency).toBe(Currency.INR);
        expect(result.cashFlowCount).toBe(2);
        expect(result.grossContributions.amount).toBe(100000);
        expect(result.grossProceeds.amount).toBe(121000);
        expect(result.netGain.amount).toBe(21000);
        expect(result.netReturnOnContributionsPercentage).toBe(21);
        // One contribution and one terminal receipt exactly one year apart: XIRR is 21%.
        expect(result.annualizedMoneyWeightedReturn).toBeCloseTo(0.21);
        // Endpoints: 100000 -> 121000 over exactly 365 days (2025 is not a leap year).
        expect(result.absoluteReturn).toBeCloseTo(0.21);
        expect(result.valuationElapsedYears).toBeCloseTo(365 / 365.25);
        expect(result.annualizedReturn).toBeCloseTo(Math.pow(1.21, 1 / (365 / 365.25)) - 1);
        expect(result.risk.observationCount).toBe(2);
        expect(result.risk.cumulativeReturn).toBeCloseTo(1.08 * 1.12 - 1);
        expect(result.risk.maximumDrawdown).toBe(0);
        expect(result.benchmark).not.toBeNull();
        expect(result.benchmark?.benchmarkName).toBe('Nifty 50 TRI');
        expect(result.benchmark?.portfolioCumulativeReturn).toBeCloseTo(1.08 * 1.12 - 1);
        expect(result.benchmark?.benchmarkCumulativeReturn).toBeCloseTo(1.05 * 1.1 - 1);
        expect(result.benchmark?.alphaVsBenchmark).toBeCloseTo(1.08 * 1.12 - 1 - (1.05 * 1.1 - 1));
        expect(result.benchmarkUnavailableReason).toBeNull();
        // Assumptions travel with the figures, including the endpoint caveat.
        expect(result.assumptionsAndLimitations.join(' ')).toMatch(/money-weighted/i);
        expect(result.assumptionsAndLimitations.join(' ')).toMatch(
            /do NOT adjust for contributions or withdrawals/i,
        );
        expect(result.assumptionsAndLimitations.join(' ')).toMatch(/not forecasts/i);
    });

    it('reports benchmark and endpoint returns unavailable with reasons when they are not supplied', () => {
        const result = analyzePortfolioPerformance({
            currency: Currency.INR,
            cashFlows: [
                flow(-1000, '2025-01-01T00:00:00.000Z'),
                flow(1100, '2026-01-01T00:00:00.000Z'),
            ],
            periodReturns: [{ date: '2025-12-31', returnRate: 0.1 }],
            periodsPerYear: 1,
        });
        expect(result.benchmark).toBeNull();
        expect(result.benchmarkUnavailableReason).toMatch(/no benchmark was supplied/i);
        expect(result.absoluteReturn).toBeNull();
        expect(result.annualizedReturn).toBeNull();
        expect(result.absoluteReturnUnavailableReason).toMatch(/no valuation endpoints/i);
        expect(result.valuationElapsedYears).toBeNull();
        expect(result.risk.observationCount).toBe(1);
        expect(result.risk.annualizedVolatility).toBeNull();
        expect(result.assumptionsAndLimitations.join(' ')).toMatch(
            /no benchmark comparison is reported/i,
        );
    });

    it('reports a total loss as -100% annualised return instead of failing on a zero ending value', () => {
        const result = analyzePortfolioPerformance({
            currency: Currency.INR,
            cashFlows: [
                flow(-1000, '2025-01-01T00:00:00.000Z'),
                flow(1, '2026-01-01T00:00:00.000Z'),
            ],
            periodReturns: [],
            periodsPerYear: 12,
            valuationEndpoints: {
                startDate: '2025-01-01',
                startValue: new Money(1000, Currency.INR),
                endDate: '2026-01-01',
                endValue: new Money(0, Currency.INR),
            },
        });
        expect(result.absoluteReturn).toBeCloseTo(-1);
        expect(result.annualizedReturn).toBeCloseTo(-1);
    });

    it('rejects malformed valuation endpoints and a zero starting valuation is unavailable, not a return', () => {
        const base = {
            currency: Currency.INR,
            cashFlows: [
                flow(-1000, '2025-01-01T00:00:00.000Z'),
                flow(1100, '2026-01-01T00:00:00.000Z'),
            ],
            periodReturns: [] as const,
            periodsPerYear: 12,
        };
        expect(() =>
            analyzePortfolioPerformance({
                ...base,
                valuationEndpoints: {
                    startDate: '2026-01-01',
                    startValue: new Money(1000, Currency.INR),
                    endDate: '2025-01-01',
                    endValue: new Money(1100, Currency.INR),
                },
            }),
        ).toThrow(/end date must be after the valuation start date/i);
        expect(() =>
            analyzePortfolioPerformance({
                ...base,
                valuationEndpoints: {
                    startDate: '2025-01-01',
                    startValue: new Money(1000, Currency.USD),
                    endDate: '2026-01-01',
                    endValue: new Money(1100, Currency.INR),
                },
            }),
        ).toThrow(/requested currency/);
        const zeroStart = analyzePortfolioPerformance({
            ...base,
            valuationEndpoints: {
                startDate: '2025-01-01',
                startValue: new Money(0, Currency.INR),
                endDate: '2026-01-01',
                endValue: new Money(1100, Currency.INR),
            },
        });
        expect(zeroStart.absoluteReturn).toBeNull();
        expect(zeroStart.absoluteReturnUnavailableReason).toMatch(/starting valuation is zero/i);
    });
});
