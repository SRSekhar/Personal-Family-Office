import { describe, expect, it } from 'vitest';

import { compareToBenchmark } from '../src/BenchmarkComparison.js';
import type { PeriodReturn } from '../src/RiskAnalysis.js';

function series(rates: readonly number[]): PeriodReturn[] {
    return rates.map((returnRate, index) => ({
        date: `2026-0${String(index + 1)}-28`,
        returnRate,
    }));
}

describe('compareToBenchmark', () => {
    it('computes cumulative returns, alpha, tracking error and information ratio over aligned dates', () => {
        const result = compareToBenchmark({
            portfolioReturns: series([0.02, -0.01, 0.03]),
            benchmarkReturns: series([0.01, -0.01, 0.02]),
            periodsPerYear: 12,
            benchmarkName: 'Nifty 50 TRI',
        });

        expect(result.benchmarkName).toBe('Nifty 50 TRI');
        expect(result.observationCount).toBe(3);
        expect(result.portfolioCumulativeReturn).toBeCloseTo(1.02 * 0.99 * 1.03 - 1);
        expect(result.benchmarkCumulativeReturn).toBeCloseTo(1.01 * 0.99 * 1.02 - 1);
        expect(result.alphaVsBenchmark).toBeCloseTo(
            (result.portfolioCumulativeReturn as number) -
                (result.benchmarkCumulativeReturn as number),
        );
        // Active returns are [0.01, 0, 0.01]: mean 1/150, sample SD sqrt(1/30000).
        const active = [0.01, 0, 0.01];
        const meanActive = active.reduce((sum, value) => sum + value, 0) / active.length;
        const sampleSd = Math.sqrt(
            active.reduce((sum, value) => sum + (value - meanActive) ** 2, 0) / 2,
        );
        expect(result.trackingErrorAnnualised).toBeCloseTo(sampleSd * Math.sqrt(12));
        expect(result.meanActiveReturnAnnualised).toBeCloseTo(meanActive * 12);
        expect(result.informationRatio).toBeCloseTo((meanActive * 12) / (sampleSd * Math.sqrt(12)));
        expect(result.unavailableReason).toBeNull();
    });

    it('reports cumulative returns and alpha with a single observation and null annualised metrics', () => {
        const result = compareToBenchmark({
            portfolioReturns: series([0.05]),
            benchmarkReturns: series([0.02]),
            periodsPerYear: 12,
            benchmarkName: 'Nifty 50 TRI',
        });
        expect(result.portfolioCumulativeReturn).toBeCloseTo(0.05);
        expect(result.benchmarkCumulativeReturn).toBeCloseTo(0.02);
        expect(result.alphaVsBenchmark).toBeCloseTo(0.03);
        expect(result.trackingErrorAnnualised).toBeNull();
        expect(result.informationRatio).toBeNull();
        expect(result.unavailableReason).toMatch(/fewer than two observations/i);
    });

    it('reports every metric unavailable with no observations', () => {
        const result = compareToBenchmark({
            portfolioReturns: [],
            benchmarkReturns: [],
            periodsPerYear: 12,
            benchmarkName: 'Nifty 50 TRI',
        });
        expect(result.observationCount).toBe(0);
        expect(result.portfolioCumulativeReturn).toBeNull();
        expect(result.alphaVsBenchmark).toBeNull();
        expect(result.unavailableReason).toMatch(/no return observations/i);
    });

    it('reports a null information ratio when the portfolio tracks the benchmark exactly', () => {
        const result = compareToBenchmark({
            portfolioReturns: series([0.02, -0.01]),
            benchmarkReturns: series([0.02, -0.01]),
            periodsPerYear: 12,
            benchmarkName: 'Nifty 50 TRI',
        });
        expect(result.alphaVsBenchmark).toBeCloseTo(0);
        expect(result.trackingErrorAnnualised).toBe(0);
        expect(result.informationRatio).toBeNull();
        expect(result.unavailableReason).toMatch(/tracking error is zero/i);
    });

    it('rejects mismatched, misaligned and unordered series instead of aligning them silently', () => {
        const portfolio = series([0.02, -0.01, 0.03]);
        const shorter = series([0.01, -0.01]);
        expect(() =>
            compareToBenchmark({
                portfolioReturns: portfolio,
                benchmarkReturns: shorter,
                periodsPerYear: 12,
                benchmarkName: 'Nifty 50 TRI',
            }),
        ).toThrow(/exactly the same dates/);
        const misaligned = series([0.01, -0.01, 0.02]);
        misaligned[1] = { date: '2026-02-15', returnRate: -0.01 };
        expect(() =>
            compareToBenchmark({
                portfolioReturns: portfolio,
                benchmarkReturns: misaligned,
                periodsPerYear: 12,
                benchmarkName: 'Nifty 50 TRI',
            }),
        ).toThrow(/same date at position 1/);
        const unordered = [portfolio[1], portfolio[0], portfolio[2]] as PeriodReturn[];
        expect(() =>
            compareToBenchmark({
                portfolioReturns: unordered,
                benchmarkReturns: unordered,
                periodsPerYear: 12,
                benchmarkName: 'Nifty 50 TRI',
            }),
        ).toThrow(/ascending order/);
        expect(() =>
            compareToBenchmark({
                portfolioReturns: portfolio,
                benchmarkReturns: portfolio,
                periodsPerYear: 12,
                benchmarkName: '  ',
            }),
        ).toThrow(/non-empty benchmark name/);
        expect(() =>
            compareToBenchmark({
                portfolioReturns: portfolio,
                benchmarkReturns: portfolio,
                periodsPerYear: 0,
                benchmarkName: 'Nifty 50 TRI',
            }),
        ).toThrow(/positive integer/);
    });
});
