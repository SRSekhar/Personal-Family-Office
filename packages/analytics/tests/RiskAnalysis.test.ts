import { describe, expect, it } from 'vitest';

import { analyzeReturnSeries } from '../src/RiskAnalysis.js';

describe('analyzeReturnSeries', () => {
    it('calculates annualized sample volatility, drawdown, and downside counts', () => {
        const result = analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [
                { date: '2026-01-31', returnRate: 0.1 },
                { date: '2026-02-28', returnRate: -0.2 },
                { date: '2026-03-31', returnRate: 0.05 }
            ]
        });
        const returns = [0.1, -0.2, 0.05];
        const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
        const sampleVariance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 2;

        expect(result.observationCount).toBe(3);
        expect(result.cumulativeReturn).toBeCloseTo((1.1 * 0.8 * 1.05) - 1);
        expect(result.annualizedVolatility).toBeCloseTo(Math.sqrt(sampleVariance) * Math.sqrt(12));
        expect(result.maximumDrawdown).toBeCloseTo(0.2);
        expect(result.worstPeriodReturn).toBe(-0.2);
        expect(result.annualizedSharpeRatio).toBeNull();
        expect(result.annualizedSortinoRatio).toBeNull();
        expect(result.negativePeriodCount).toBe(1);
    });

    it('returns null metrics for empty input and volatility for one observation', () => {
        expect(analyzeReturnSeries({ periodsPerYear: 12, observations: [] })).toEqual({
            observationCount: 0,
            cumulativeReturn: null,
            annualizedVolatility: null,
            maximumDrawdown: null,
            worstPeriodReturn: null,
            annualizedSharpeRatio: null,
            annualizedSortinoRatio: null,
            negativePeriodCount: 0,
            series: [],
            maximumDrawdownPeakDate: null,
            maximumDrawdownTroughDate: null,
            maximumDrawdownRecoveryDate: null
        });
        expect(analyzeReturnSeries({
            periodsPerYear: 252,
            observations: [{ date: '2026-01-02', returnRate: -1 }]
        })).toEqual({
            observationCount: 1,
            cumulativeReturn: -1,
            annualizedVolatility: null,
            maximumDrawdown: 1,
            worstPeriodReturn: -1,
            annualizedSharpeRatio: null,
            annualizedSortinoRatio: null,
            negativePeriodCount: 1,
            series: [{ date: '2026-01-02', returnRate: -1, wealthIndex: 0, peakWealthIndex: 1, drawdown: 1 }],
            maximumDrawdownPeakDate: null,
            maximumDrawdownTroughDate: '2026-01-02',
            maximumDrawdownRecoveryDate: null
        });
    });

    it('calculates cumulative return by compounding the supplied period returns', () => {
        const result = analyzeReturnSeries({
            periodsPerYear: 4,
            observations: [
                { date: '2026-01-01', returnRate: 0.1 },
                { date: '2026-04-01', returnRate: -0.05 },
                { date: '2026-07-01', returnRate: 0.2 }
            ]
        });
        expect(result.cumulativeReturn).toBeCloseTo((1.1 * 0.95 * 1.2) - 1);
    });
    it('returns zero drawdown for a non-negative rising series', () => {
        const result = analyzeReturnSeries({
            periodsPerYear: 2,
            observations: [
                { date: '2026-01-01', returnRate: 0.1 },
                { date: '2026-02-01', returnRate: 0.2 }
            ]
        });
        expect(result.maximumDrawdown).toBe(0);
        expect(result.negativePeriodCount).toBe(0);
    });

    it('calculates an annualized Sharpe ratio only when an explicit risk-free rate is supplied', () => {
        const observations = [
            { date: '2026-01-31', returnRate: 0.1 },
            { date: '2026-02-28', returnRate: 0.2 },
            { date: '2026-03-31', returnRate: 0.15 }
        ];
        const result = analyzeReturnSeries({
            periodsPerYear: 12,
            riskFreeRatePerPeriod: 0.01,
            observations
        });
        const excessReturns = [0.09, 0.19, 0.14];
        const mean = excessReturns.reduce((sum, value) => sum + value, 0) / excessReturns.length;
        const variance = excessReturns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 2;

        expect(result.annualizedSharpeRatio).toBeCloseTo((mean / Math.sqrt(variance)) * Math.sqrt(12));
        expect(analyzeReturnSeries({ periodsPerYear: 12, observations }).annualizedSharpeRatio).toBeNull();
    });

    it('returns null Sharpe ratio when excess-return volatility is zero and validates risk-free rates', () => {
        expect(analyzeReturnSeries({
            periodsPerYear: 12,
            riskFreeRatePerPeriod: 0.01,
            observations: [
                { date: '2026-01-31', returnRate: 0.05 },
                { date: '2026-02-28', returnRate: 0.05 }
            ]
        }).annualizedSharpeRatio).toBeNull();
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            riskFreeRatePerPeriod: -1.01,
            observations: []
        })).toThrow('Risk-free return per period must be finite');
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            riskFreeRatePerPeriod: Number.POSITIVE_INFINITY,
            observations: []
        })).toThrow('Risk-free return per period must be finite');
    });

    it('calculates Sortino ratio only with an explicit minimum acceptable return', () => {
        const observations = [
            { date: '2026-01-31', returnRate: 0.1 },
            { date: '2026-02-28', returnRate: -0.2 },
            { date: '2026-03-31', returnRate: 0.05 }
        ];
        const result = analyzeReturnSeries({
            periodsPerYear: 12,
            minimumAcceptableReturnPerPeriod: 0,
            observations
        });
        expect(result.annualizedSortinoRatio).toBeCloseTo(-0.5);
        expect(analyzeReturnSeries({ periodsPerYear: 12, observations }).annualizedSortinoRatio).toBeNull();
    });

    it('returns null Sortino ratio when there are no returns below the target and validates targets', () => {
        expect(analyzeReturnSeries({
            periodsPerYear: 12,
            minimumAcceptableReturnPerPeriod: 0,
            observations: [
                { date: '2026-01-31', returnRate: 0.05 },
                { date: '2026-02-28', returnRate: 0.1 }
            ]
        }).annualizedSortinoRatio).toBeNull();
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            minimumAcceptableReturnPerPeriod: -1.01,
            observations: []
        })).toThrow('Minimum acceptable return per period must be finite');
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            minimumAcceptableReturnPerPeriod: Number.POSITIVE_INFINITY,
            observations: []
        })).toThrow('Minimum acceptable return per period must be finite');
    });

    it('requires a positive integer annualization frequency', () => {
        expect(() => analyzeReturnSeries({ periodsPerYear: 0, observations: [] }))
            .toThrow('Periods per year must be a positive integer.');
        expect(() => analyzeReturnSeries({ periodsPerYear: 12.5, observations: [] }))
            .toThrow('Periods per year must be a positive integer.');
    });

    it('rejects invalid dates, duplicate dates, and out-of-order observations', () => {
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [{ date: '2026-02-30', returnRate: 0.1 }]
        })).toThrow('valid YYYY-MM-DD date');
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [
                { date: '2026-01-31', returnRate: 0.1 },
                { date: '2026-01-31', returnRate: 0.2 }
            ]
        })).toThrow('unique dates in ascending order');
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [
                { date: '2026-02-28', returnRate: 0.1 },
                { date: '2026-01-31', returnRate: 0.2 }
            ]
        })).toThrow('unique dates in ascending order');
    });

    it('rejects returns below negative 100 percent and non-finite returns', () => {
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [{ date: '2026-01-31', returnRate: -1.01 }]
        })).toThrow('finite decimal values greater than or equal to -1');
        expect(() => analyzeReturnSeries({
            periodsPerYear: 12,
            observations: [{ date: '2026-01-31', returnRate: Number.POSITIVE_INFINITY }]
        })).toThrow('finite decimal values greater than or equal to -1');
    });

    it('rejects compounded wealth overflow and missing input', () => {
        expect(() => analyzeReturnSeries({
            periodsPerYear: 2,
            observations: [
                { date: '2026-01-01', returnRate: 1e308 },
                { date: '2026-02-01', returnRate: 1e308 }
            ]
        })).toThrow('Compounded wealth index exceeds the supported numeric range.');
        expect(() => analyzeReturnSeries(null)).toThrow('A return-series input is required.');
    });

    it('drills maximum drawdown to series, peak, trough and recovery dates', () => {
        const result = analyzeReturnSeries({ periodsPerYear: 12, observations: [
            { date: '2026-01-31', returnRate: 0.2 },
            { date: '2026-02-28', returnRate: -0.25 },
            { date: '2026-03-31', returnRate: 0.1 },
            { date: '2026-04-30', returnRate: 0.25 },
        ]});
        expect(result.maximumDrawdown).toBeCloseTo(0.25, 10);
        expect(result.maximumDrawdownPeakDate).toBe('2026-01-31');
        expect(result.maximumDrawdownTroughDate).toBe('2026-02-28');
        expect(result.maximumDrawdownRecoveryDate).toBe('2026-04-30');
        expect(result.series).toHaveLength(4);
        expect(result.series[1]?.drawdown).toBeCloseTo(0.25, 10);
        expect(result.series[3]?.wealthIndex).toBeCloseTo(1.2375, 10);
    });
});
