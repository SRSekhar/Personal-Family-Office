import { describe, expect, it } from 'vitest';

import {
    analyzeCashFlow,
    analyzeFinancialStatements,
    analyzeGrowth,
    analyzeLeverage,
    analyzeProfitability,
    analyzeValuation,
} from '../src/metrics.js';

describe('profitability', () => {
    it('computes hand-checked margins and returns', () => {
        // Revenue 10,00,000 paise; gross profit 4,00,000; operating 2,00,000; net 1,00,000;
        // equity 5,00,000; assets 20,00,000; capital employed 15,00,000.
        const result = analyzeProfitability({
            revenuePaise: 1_000_000,
            grossProfitPaise: 400_000,
            operatingProfitPaise: 200_000,
            netProfitPaise: 100_000,
            equityPaise: 500_000,
            totalAssetsPaise: 2_000_000,
            capitalEmployedPaise: 1_500_000,
        });
        expect(result.grossMargin.value).toBeCloseTo(0.4, 10);
        expect(result.operatingMargin.value).toBeCloseTo(0.2, 10);
        expect(result.netMargin.value).toBeCloseTo(0.1, 10);
        expect(result.returnOnEquity.value).toBeCloseTo(0.2, 10);
        expect(result.returnOnAssets.value).toBeCloseTo(0.05, 10);
        expect(result.returnOnCapitalEmployed.value).toBeCloseTo(200_000 / 1_500_000, 10);
    });

    it('returns null with named missing inputs instead of guessing', () => {
        const result = analyzeProfitability({ revenuePaise: 1_000_000 });
        expect(result.grossMargin.value).toBeNull();
        expect(result.grossMargin.missingInputs).toEqual(['grossProfitPaise']);
        expect(result.grossMargin.reason).toContain('not supplied');
    });

    it('returns null for a zero denominator', () => {
        const result = analyzeProfitability({ revenuePaise: 0, netProfitPaise: 100_000 });
        expect(result.netMargin.value).toBeNull();
        expect(result.netMargin.reason).toContain('zero');
    });
});

describe('leverage, cash flow and valuation', () => {
    it('computes hand-checked leverage and cash-flow figures', () => {
        const leverage = analyzeLeverage({
            totalDebtPaise: 300_000,
            cashPaise: 50_000,
            equityPaise: 500_000,
            ebitPaise: 150_000,
            interestExpensePaise: 50_000,
            ebitdaPaise: 250_000,
        });
        expect(leverage.debtToEquity.value).toBeCloseTo(0.6, 10);
        expect(leverage.netDebtPaise.value).toBe(250_000);
        expect(leverage.netDebtToEbitda.value).toBeCloseTo(1, 10);
        expect(leverage.interestCoverage.value).toBeCloseTo(3, 10);
        const cashFlow = analyzeCashFlow({
            operatingCashFlowPaise: 200_000,
            capitalExpenditurePaise: 50_000,
            netProfitPaise: 100_000,
        });
        expect(cashFlow.freeCashFlowPaise.value).toBe(150_000);
        expect(cashFlow.freeCashFlowMargin.value).toBeCloseTo(0.75, 10);
        expect(cashFlow.operatingCashFlowToNetIncome.value).toBeCloseTo(2, 10);
    });

    it('computes hand-checked valuation multiples', () => {
        // Price Rs 200 (20,000 paise); EPS Rs 10 (1,000 paise); BVPS Rs 50; EV Rs 1,000 crore in paise terms below; EBITDA 2,00,000; DPS Rs 4.
        const valuation = analyzeValuation({
            marketPricePaise: 20_000,
            earningsPerSharePaise: 1_000,
            bookValuePerSharePaise: 5_000,
            enterpriseValuePaise: 10_000_000,
            ebitdaPaise: 250_000,
            dividendPerSharePaise: 400,
        });
        expect(valuation.priceToEarnings.value).toBeCloseTo(20, 10);
        expect(valuation.priceToBook.value).toBeCloseTo(4, 10);
        expect(valuation.enterpriseValueToEbitda.value).toBeCloseTo(40, 10);
        expect(valuation.dividendYield.value).toBeCloseTo(0.02, 10);
    });
});

describe('growth', () => {
    it('computes CAGR for a hand-checked series', () => {
        // 100 -> 121 over 2 years is exactly 10% CAGR.
        const growth = analyzeGrowth(
            [
                { period: 'FY24', value: 100 },
                { period: 'FY25', value: 110 },
                { period: 'FY26', value: 121 },
            ],
            2,
        );
        expect(growth.cagr.value).toBeCloseTo(0.1, 10);
        expect(growth.totalGrowth.value).toBeCloseTo(0.21, 10);
        expect(growth.periods).toBe(3);
    });

    it('refuses a CAGR over a non-positive start or a single point', () => {
        expect(analyzeGrowth([{ period: 'FY26', value: 121 }], 1).cagr.value).toBeNull();
        expect(
            analyzeGrowth(
                [
                    { period: 'FY24', value: 0 },
                    { period: 'FY26', value: 121 },
                ],
                2,
            ).cagr.reason,
        ).toContain('positive');
        expect(() =>
            analyzeGrowth(
                [
                    { period: 'FY24', value: 100 },
                    { period: 'FY26', value: 121 },
                ],
                0,
            ),
        ).toThrow('positive finite');
    });
});

describe('financial statements', () => {
    it('composes all sections and aggregates missing inputs', () => {
        const result = analyzeFinancialStatements({
            revenuePaise: 1_000_000,
            netProfitPaise: 100_000,
            revenueSeries: [
                { period: 'FY24', value: 100 },
                { period: 'FY26', value: 121 },
            ],
            revenueSeriesYears: 2,
        });
        expect(result.profitability.netMargin.value).toBeCloseTo(0.1, 10);
        expect(result.revenueGrowth?.cagr.value).toBeCloseTo(0.1, 10);
        expect(result.epsGrowth).toBeUndefined();
        expect(result.missingInputs).toContain('grossProfitPaise');
        expect(result.missingInputs).toContain('marketPricePaise');
    });
});
