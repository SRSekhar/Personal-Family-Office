import type { PeriodReturn } from './RiskAnalysis.js';

export interface BenchmarkComparisonInput {
    /** Portfolio period returns, chronologically ordered, one per period. */
    readonly portfolioReturns: readonly PeriodReturn[];
    /** Benchmark period returns over exactly the same dates, in the same order. */
    readonly benchmarkReturns: readonly PeriodReturn[];
    /** Number of regular return periods represented by one year (for example, 12 for monthly). */
    readonly periodsPerYear: number;
    /** Caller-supplied benchmark name (for example "Nifty 50 TRI"); no benchmark is defaulted. */
    readonly benchmarkName: string;
}

export interface BenchmarkComparison {
    readonly benchmarkName: string;
    readonly observationCount: number;
    /** Compounded total return of the supplied portfolio returns; null with no observations. */
    readonly portfolioCumulativeReturn: number | null;
    /** Compounded total return of the supplied benchmark returns; null with no observations. */
    readonly benchmarkCumulativeReturn: number | null;
    /**
     * Arithmetic difference: portfolio cumulative return minus benchmark
     * cumulative return. This is a descriptive gap, not a regression alpha;
     * no beta is estimated and no risk adjustment is applied.
     */
    readonly alphaVsBenchmark: number | null;
    /** Annualised mean active return (portfolio minus benchmark per period); null with fewer than two observations. */
    readonly meanActiveReturnAnnualised: number | null;
    /** Annualised sample standard deviation of the per-period active returns; null with fewer than two observations. */
    readonly trackingErrorAnnualised: number | null;
    /** Annualised mean active return divided by tracking error; null without a non-zero tracking error. */
    readonly informationRatio: number | null;
    /** Why a value is unavailable, when any is; null when every value is available. */
    readonly unavailableReason: string | null;
}

/**
 * Compares caller-supplied portfolio period returns against a
 * caller-supplied benchmark over exactly the same dates.
 *
 * The two series must carry identical date sequences: a missing, extra or
 * misaligned benchmark date rejects the comparison instead of silently
 * aligning, interpolating or dropping observations, because an aligned
 * comparison on mismatched dates would report a benchmark gap that was
 * never observed. No market data is fetched, no benchmark is defaulted,
 * and no FX conversion is performed — both series must already be in the
 * same currency and period convention.
 *
 * The comparison is descriptive and historical: alpha here is the
 * arithmetic difference of compounded returns, tracking error is the
 * annualised sample standard deviation (divisor n-1) of the active
 * returns, and the information ratio is the annualised mean active
 * return over that tracking error. None of these is a forecast, a risk
 * rating, or an investment recommendation.
 */
export function compareToBenchmark(
    input: BenchmarkComparisonInput | null | undefined,
): BenchmarkComparison {
    if (input === null || input === undefined || typeof input !== 'object') {
        throw new TypeError('A benchmark comparison input is required.');
    }
    const { portfolioReturns, benchmarkReturns, periodsPerYear, benchmarkName } = input;
    if (typeof benchmarkName !== 'string' || benchmarkName.trim() === '') {
        throw new RangeError('Benchmark comparison requires a non-empty benchmark name.');
    }
    if (!Number.isInteger(periodsPerYear) || periodsPerYear <= 0) {
        throw new RangeError('Periods per year must be a positive integer.');
    }
    if (!Array.isArray(portfolioReturns) || !Array.isArray(benchmarkReturns)) {
        throw new TypeError('Portfolio and benchmark returns must be arrays.');
    }
    if (portfolioReturns.length !== benchmarkReturns.length) {
        throw new RangeError(
            `Portfolio returns (${String(portfolioReturns.length)} observations) and benchmark returns ` +
                `(${String(benchmarkReturns.length)} observations) must cover exactly the same dates; ` +
                'a benchmark comparison is never computed over mismatched series.',
        );
    }

    const portfolio: number[] = [];
    const benchmark: number[] = [];
    let previousDate: string | null = null;
    for (let index = 0; index < portfolioReturns.length; index += 1) {
        const portfolioObservation = validateObservation(
            portfolioReturns[index],
            'Portfolio',
            index,
        );
        const benchmarkObservation = validateObservation(
            benchmarkReturns[index],
            'Benchmark',
            index,
        );
        if (portfolioObservation.date !== benchmarkObservation.date) {
            throw new RangeError(
                `Portfolio and benchmark returns must share the same date at position ${String(index)}: ` +
                    `portfolio has ${portfolioObservation.date}, benchmark has ${benchmarkObservation.date}.`,
            );
        }
        if (previousDate !== null && portfolioObservation.date <= previousDate) {
            throw new RangeError('Return observations must have unique dates in ascending order.');
        }
        previousDate = portfolioObservation.date;
        portfolio.push(portfolioObservation.returnRate);
        benchmark.push(benchmarkObservation.returnRate);
    }

    if (portfolio.length === 0) {
        return {
            benchmarkName,
            observationCount: 0,
            portfolioCumulativeReturn: null,
            benchmarkCumulativeReturn: null,
            alphaVsBenchmark: null,
            meanActiveReturnAnnualised: null,
            trackingErrorAnnualised: null,
            informationRatio: null,
            unavailableReason:
                'No return observations were supplied, so no benchmark comparison can be computed.',
        };
    }

    const portfolioCumulativeReturn = compound(portfolio) - 1;
    const benchmarkCumulativeReturn = compound(benchmark) - 1;
    const alphaVsBenchmark = portfolioCumulativeReturn - benchmarkCumulativeReturn;
    if (
        ![portfolioCumulativeReturn, benchmarkCumulativeReturn, alphaVsBenchmark].every(
            Number.isFinite,
        )
    ) {
        throw new RangeError('Benchmark comparison totals exceed the supported numeric range.');
    }

    if (portfolio.length < 2) {
        return {
            benchmarkName,
            observationCount: portfolio.length,
            portfolioCumulativeReturn,
            benchmarkCumulativeReturn,
            alphaVsBenchmark,
            meanActiveReturnAnnualised: null,
            trackingErrorAnnualised: null,
            informationRatio: null,
            unavailableReason:
                'Fewer than two observations were supplied, so tracking error and information ratio are unavailable; cumulative returns and alpha are reported.',
        };
    }

    const activeReturns = portfolio.map((value, index) => value - (benchmark[index] as number));
    const meanActiveReturn =
        activeReturns.reduce((sum, value) => sum + value, 0) / activeReturns.length;
    const squaredDeviationTotal = activeReturns.reduce(
        (sum, value) => sum + (value - meanActiveReturn) ** 2,
        0,
    );
    const sampleStandardDeviation = Math.sqrt(squaredDeviationTotal / (activeReturns.length - 1));
    const trackingErrorAnnualised = sampleStandardDeviation * Math.sqrt(periodsPerYear);
    const meanActiveReturnAnnualised = meanActiveReturn * periodsPerYear;
    const informationRatio =
        trackingErrorAnnualised === 0 ? null : meanActiveReturnAnnualised / trackingErrorAnnualised;
    if (
        ![meanActiveReturnAnnualised, trackingErrorAnnualised].every(Number.isFinite) ||
        (informationRatio !== null && !Number.isFinite(informationRatio))
    ) {
        throw new RangeError(
            'Benchmark comparison annualised values exceed the supported numeric range.',
        );
    }

    return {
        benchmarkName,
        observationCount: portfolio.length,
        portfolioCumulativeReturn,
        benchmarkCumulativeReturn,
        alphaVsBenchmark,
        meanActiveReturnAnnualised,
        trackingErrorAnnualised,
        informationRatio,
        unavailableReason:
            informationRatio === null
                ? 'Tracking error is zero, so the information ratio is undefined (a zero tracking error means the portfolio tracked the benchmark exactly in every supplied period).'
                : null,
    };
}

function validateObservation(value: unknown, label: string, index: number): PeriodReturn {
    if (typeof value !== 'object' || value === null) {
        throw new RangeError(
            `Every ${label.toLowerCase()} return observation must be an object (position ${String(index)}).`,
        );
    }
    const observation = value as { readonly date?: unknown; readonly returnRate?: unknown };
    if (typeof observation.date !== 'string' || !isValidDate(observation.date)) {
        throw new RangeError(
            `Every ${label.toLowerCase()} return observation must have a valid YYYY-MM-DD date (position ${String(index)}).`,
        );
    }
    if (
        typeof observation.returnRate !== 'number' ||
        !Number.isFinite(observation.returnRate) ||
        observation.returnRate < -1
    ) {
        throw new RangeError(
            `Period returns must be finite decimal values greater than or equal to -1 (position ${String(index)}).`,
        );
    }
    return { date: observation.date, returnRate: observation.returnRate };
}

function compound(returns: readonly number[]): number {
    let wealthIndex = 1;
    for (const value of returns) {
        wealthIndex *= 1 + value;
        if (!Number.isFinite(wealthIndex)) {
            throw new RangeError('Compounded wealth index exceeds the supported numeric range.');
        }
    }
    return wealthIndex;
}

function isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
