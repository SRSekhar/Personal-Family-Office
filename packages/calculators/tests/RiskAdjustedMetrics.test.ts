import { describe, expect, it } from 'vitest';

import {
    analyzeReturnSeriesRiskMath,
    annualRateToDailyRate,
    calculateTurnoverRatio,
    sampleStandardDeviation
} from '../src/RiskAdjustedMetrics.js';

// Pure numeric fixtures only; no market data. Every expected value below
// is hand-computed (see the comments) from the textbook definitions in
// RiskAdjustedMetrics.ts: sample standard deviation (divisor n-1),
// annualisation by sqrt(tradingDaysPerYear), annual-to-daily rates by
// compounding, Sortino downside deviation as the population mean of
// squared downside deviations.
describe('return-series risk-adjusted metrics', () => {
    it('annualises volatility from daily returns with the sample standard deviation', () => {
        // Returns [0.01, -0.02, 0.03, -0.01, 0.02]: mean 0.006,
        // sample sd sqrt(0.00172 / 4) = 0.02073644135332772.
        // Annualised at 252 days: 0.02073644135332772 * sqrt(252) = 0.32918080138428485.
        expect(sampleStandardDeviation([0.01, -0.02, 0.03, -0.01, 0.02])).toBeCloseTo(0.02073644135332772, 10);
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, -0.02, 0.03, -0.01, 0.02],
            tradingDaysPerYear: 252
        });
        expect(result.returnCount).toBe(5);
        expect(result.volatility).toBeCloseTo(0.32918080138428485, 10);
        expect(result.volatilityUnavailableReason).toBeNull();
        // No risk-free rate supplied: Sharpe is unavailable, never defaulted.
        expect(result.sharpeRatio).toBeNull();
        expect(result.sharpeRatioUnavailableReason).toMatch(/risk-free rate/i);
        // No minimum acceptable return supplied: Sortino is unavailable.
        expect(result.sortinoRatio).toBeNull();
        expect(result.sortinoRatioUnavailableReason).toMatch(/minimum acceptable return/i);
        // No benchmark supplied: tracking error and information ratio are unavailable.
        expect(result.trackingError).toBeNull();
        expect(result.trackingErrorUnavailableReason).toMatch(/benchmark/i);
        expect(result.informationRatio).toBeNull();
        expect(result.informationRatioUnavailableReason).toMatch(/benchmark/i);
    });

    it('computes Sharpe from the compounded daily risk-free rate', () => {
        // Daily risk-free rate (1.06)^(1/252) - 1 = 0.00023125256064071564.
        expect(annualRateToDailyRate(0.06, 252)).toBeCloseTo(0.00023125256064071564, 12);
        // Sharpe = (0.006 - 0.00023125256064071564) / 0.02073644135332772 * sqrt(252) = 4.416188151329839.
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, -0.02, 0.03, -0.01, 0.02],
            tradingDaysPerYear: 252,
            riskFreeRateAnnual: 0.06
        });
        expect(result.sharpeRatio).toBeCloseTo(4.416188151329839, 10);
        expect(result.sharpeRatioUnavailableReason).toBeNull();
    });

    it('computes Sortino from the downside deviation below the explicit target', () => {
        // Target 0: downside deviations are the losing returns -0.02 and
        // -0.01; downside deviation = sqrt((0.0004 + 0.0001) / 5) = 0.01.
        // Sortino = (0.006 - 0) / 0.01 * sqrt(252) = 9.524704719832526.
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, -0.02, 0.03, -0.01, 0.02],
            tradingDaysPerYear: 252,
            minimumAcceptableReturnAnnual: 0
        });
        expect(result.sortinoRatio).toBeCloseTo(9.524704719832526, 10);
        expect(result.sortinoRatioUnavailableReason).toBeNull();
    });

    it('computes tracking error and information ratio from aligned benchmark returns', () => {
        // Benchmark [0.005, -0.01, 0.02, -0.005, 0.015]: active returns
        // [0.005, -0.01, 0.01, -0.005, 0.005], mean 0.001, sample sd
        // 0.008215838362577491. Tracking error = sd * sqrt(252) = 0.13042239071570497.
        // Information ratio = 0.001 / 0.008215838362577491 * sqrt(252) = 1.9321835661585915.
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, -0.02, 0.03, -0.01, 0.02],
            tradingDaysPerYear: 252,
            benchmarkDailyReturns: [0.005, -0.01, 0.02, -0.005, 0.015]
        });
        expect(result.trackingError).toBeCloseTo(0.13042239071570497, 10);
        expect(result.informationRatio).toBeCloseTo(1.9321835661585915, 10);
    });

    it('reports volatility as exactly zero for a flat series and Sharpe/Sortino as unavailable', () => {
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0, 0, 0],
            tradingDaysPerYear: 252,
            riskFreeRateAnnual: 0.05,
            minimumAcceptableReturnAnnual: 0
        });
        expect(result.volatility).toBe(0);
        expect(result.sharpeRatio).toBeNull();
        expect(result.sharpeRatioUnavailableReason).toMatch(/zero variance/i);
        expect(result.sortinoRatio).toBeNull();
        expect(result.sortinoRatioUnavailableReason).toMatch(/no downside deviation/i);
    });

    it('reports metrics unavailable with reasons when history is insufficient', () => {
        const single = analyzeReturnSeriesRiskMath({ dailyReturns: [0.01], tradingDaysPerYear: 252, riskFreeRateAnnual: 0.05, minimumAcceptableReturnAnnual: 0 });
        expect(single.volatility).toBeNull();
        expect(single.volatilityUnavailableReason).toMatch(/at least two daily returns/i);
        expect(single.sharpeRatio).toBeNull();
        expect(single.sortinoRatio).toBeNull();
        const empty = analyzeReturnSeriesRiskMath({ dailyReturns: [], tradingDaysPerYear: 252 });
        expect(empty.volatility).toBeNull();
        expect(empty.volatilityUnavailableReason).toMatch(/at least two daily returns/i);
    });

    it('reports the information ratio unavailable when tracking error is zero', () => {
        // Identical strategy and benchmark returns: active returns are all
        // zero, so tracking error is 0 and the information ratio cannot
        // be formed — but tracking error itself is computable and is 0.
        const result = analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, -0.02, 0.03],
            tradingDaysPerYear: 252,
            benchmarkDailyReturns: [0.01, -0.02, 0.03]
        });
        expect(result.trackingError).toBe(0);
        expect(result.informationRatio).toBeNull();
        expect(result.informationRatioUnavailableReason).toMatch(/tracking error is zero/i);
    });

    it('rejects invalid inputs instead of computing a number', () => {
        expect(() => analyzeReturnSeriesRiskMath({ dailyReturns: [0.01, Number.NaN], tradingDaysPerYear: 252 })).toThrow(/finite/i);
        expect(() => analyzeReturnSeriesRiskMath({ dailyReturns: [0.01, 0.02], tradingDaysPerYear: 0 })).toThrow(/trading days per year/i);
        expect(() => analyzeReturnSeriesRiskMath({ dailyReturns: [0.01, 0.02], tradingDaysPerYear: 252.5 })).toThrow(/trading days per year/i);
        expect(() => analyzeReturnSeriesRiskMath({ dailyReturns: [0.01, 0.02], tradingDaysPerYear: 252, riskFreeRateAnnual: -1 })).toThrow(/greater than -1/i);
        expect(() => analyzeReturnSeriesRiskMath({
            dailyReturns: [0.01, 0.02],
            tradingDaysPerYear: 252,
            benchmarkDailyReturns: [0.01]
        })).toThrow(/align one-to-one/i);
        expect(() => sampleStandardDeviation([0.01])).toThrow(/at least two values/i);
        expect(() => annualRateToDailyRate(0.06, 0)).toThrow(/trading days per year/i);
    });

    it('computes turnover as gross traded value over average portfolio value', () => {
        // Gross traded INR 1900 over an average portfolio value of INR 9975 = 0.19047619047619047.
        expect(calculateTurnoverRatio({ grossTradedMinorUnits: 190_000, averagePortfolioValueMinorUnits: 997_500 })).toBeCloseTo(0.19047619047619047, 12);
        expect(calculateTurnoverRatio({ grossTradedMinorUnits: 0, averagePortfolioValueMinorUnits: 997_500 })).toBe(0);
        expect(() => calculateTurnoverRatio({ grossTradedMinorUnits: 100, averagePortfolioValueMinorUnits: 0 })).toThrow(/positive/i);
        expect(() => calculateTurnoverRatio({ grossTradedMinorUnits: -100, averagePortfolioValueMinorUnits: 1000 })).toThrow(/non-negative/i);
    });
});

describe('overflow honesty (QA calc audit)', () => {
    it('fails closed when return magnitudes overflow the variance, never a silent zero ratio', () => {
        expect(() => analyzeReturnSeriesRiskMath({
            dailyReturns: [-1e308, 1e308, 0],
            tradingDaysPerYear: 252,
            minimumAcceptableReturnAnnual: 0,
        })).toThrow(/outside the supported numeric range/);
    });
});
