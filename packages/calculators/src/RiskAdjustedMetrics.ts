/**
 * Return-series risk-adjusted metrics — pure, deterministic calculators.
 *
 * Definitions (textbook, documented here because the ADR deferred them
 * until an explicit configuration existed — ADR-IPM-08 §5 item 8):
 *
 * - Daily returns are simple returns, r = V_t / V_{t-1} - 1, over the
 *   caller's valuation series. This module never invents a return series.
 * - Volatility is the annualised SAMPLE standard deviation (divisor n-1)
 *   of the daily returns, scaled by sqrt(tradingDaysPerYear). A series
 *   with fewer than two returns has no sample standard deviation.
 * - An annual rate (risk-free rate, minimum acceptable return) is
 *   converted to a daily rate by compounding:
 *   r_daily = (1 + r_annual) ^ (1 / tradingDaysPerYear) - 1.
 *   No simple-division (r_annual / N) approximation is used.
 * - Sharpe ratio = (mean daily return - daily risk-free rate)
 *   / daily sample standard deviation * sqrt(tradingDaysPerYear).
 * - Sortino ratio = (mean daily return - daily minimum acceptable
 *   return) / downside deviation * sqrt(tradingDaysPerYear), where the
 *   downside deviation is sqrt(mean(min(0, r_i - MAR_daily)^2)) — the
 *   population mean over all n returns, not only the losing ones.
 * - Tracking error = annualised sample standard deviation of the daily
 *   active returns (strategy return minus benchmark return).
 * - Information ratio = annualised mean active return / annualised
 *   tracking error, equivalently mean(active) / sd(active)
 *   * sqrt(tradingDaysPerYear).
 * - Turnover (see `calculateTurnoverRatio`) = total gross traded value
 *   (buys plus sells, before costs) / average portfolio value over the
 *   run. It is a per-run ratio, not annualised.
 *
 * Every metric that cannot be computed is reported unavailable with an
 * explicit reason, never guessed. In particular a zero daily variance
 * makes Sharpe unavailable (division by zero) while volatility itself
 * is computable and is reported as exactly 0; a zero downside deviation
 * makes Sortino unavailable; a zero tracking error makes the
 * information ratio unavailable. No risk-free rate or minimum
 * acceptable return is ever defaulted: the caller must supply them
 * when Sharpe or Sortino is requested, or those metrics are reported
 * unavailable. All ratios are floating-point reports only, never used
 * for cash accounting.
 */

export const RETURN_SERIES_RISK_METHODOLOGY = 'RETURN_SERIES_RISK_V1' as const;

export interface ReturnSeriesRiskMathInput {
    /** Simple daily (per-period) returns, in chronological order. */
    readonly dailyReturns: readonly number[];
    /** Explicit trading days per year used for annualisation (e.g. 252). No default. */
    readonly tradingDaysPerYear: number;
    /** Explicit annual risk-free rate as a decimal (0.06 = 6%). Required for Sharpe; never defaulted. */
    readonly riskFreeRateAnnual?: number;
    /** Explicit annual minimum acceptable return as a decimal. Required for Sortino; never defaulted. */
    readonly minimumAcceptableReturnAnnual?: number;
    /** Benchmark daily returns, aligned one-to-one with `dailyReturns`. Required for tracking error / information ratio. */
    readonly benchmarkDailyReturns?: readonly number[];
}

export interface ReturnSeriesRiskMathResult {
    readonly methodology: typeof RETURN_SERIES_RISK_METHODOLOGY;
    readonly returnCount: number;
    readonly tradingDaysPerYear: number;
    readonly volatility: number | null;
    readonly volatilityUnavailableReason: string | null;
    readonly sharpeRatio: number | null;
    readonly sharpeRatioUnavailableReason: string | null;
    readonly sortinoRatio: number | null;
    readonly sortinoRatioUnavailableReason: string | null;
    readonly trackingError: number | null;
    readonly trackingErrorUnavailableReason: string | null;
    readonly informationRatio: number | null;
    readonly informationRatioUnavailableReason: string | null;
}

/** Convert an annual rate to a per-trading-day rate by compounding. */
export function annualRateToDailyRate(annualRate: number, tradingDaysPerYear: number): number {
    if (!Number.isFinite(annualRate) || annualRate <= -1) {
        throw new RangeError('An annual rate must be a finite number greater than -1.');
    }
    if (!Number.isSafeInteger(tradingDaysPerYear) || tradingDaysPerYear < 1 || tradingDaysPerYear > 366) {
        throw new RangeError('Trading days per year must be a safe integer between 1 and 366.');
    }
    const daily = Math.pow(1 + annualRate, 1 / tradingDaysPerYear) - 1;
    if (!Number.isFinite(daily)) {
        throw new RangeError('The daily rate derived from the annual rate is outside the supported numeric range.');
    }
    return daily;
}

function mean(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0) / values.length;
}

/** Sample standard deviation (divisor n-1). Requires at least two values. */
export function sampleStandardDeviation(values: readonly number[]): number {
    if (values.length < 2) {
        throw new RangeError('A sample standard deviation requires at least two values.');
    }
    const average = mean(values);
    const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / (values.length - 1);
    const deviation = Math.sqrt(variance);
    if (!Number.isFinite(deviation)) {
        throw new RangeError('The sample standard deviation is outside the supported numeric range.');
    }
    return deviation;
}

function validateReturns(values: readonly number[], label: string): void {
    if (!Array.isArray(values)) {
        throw new TypeError(label + ' must be an array.');
    }
    for (const value of values as readonly unknown[]) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new RangeError(label + ' must contain only finite numbers.');
        }
    }
}

function validateTradingDays(tradingDaysPerYear: number): void {
    if (!Number.isSafeInteger(tradingDaysPerYear) || tradingDaysPerYear < 1 || tradingDaysPerYear > 366) {
        throw new RangeError('Trading days per year must be a safe integer between 1 and 366.');
    }
}

function validateAnnualRate(value: number | undefined, label: string): void {
    if (value !== undefined && (!Number.isFinite(value) || value <= -1)) {
        throw new RangeError(label + ' must be a finite number greater than -1 when supplied.');
    }
}

/**
 * Analyse one aligned return series. Invalid inputs throw (fail closed);
 * insufficient data for a single metric reports that metric unavailable
 * with its reason while the computable metrics are still returned.
 */
export function analyzeReturnSeriesRiskMath(input: ReturnSeriesRiskMathInput): ReturnSeriesRiskMathResult {
    validateReturns(input.dailyReturns, 'Daily returns');
    validateTradingDays(input.tradingDaysPerYear);
    validateAnnualRate(input.riskFreeRateAnnual, 'Risk-free rate (annual)');
    validateAnnualRate(input.minimumAcceptableReturnAnnual, 'Minimum acceptable return (annual)');
    if (input.benchmarkDailyReturns !== undefined) {
        validateReturns(input.benchmarkDailyReturns, 'Benchmark daily returns');
        if (input.benchmarkDailyReturns.length !== input.dailyReturns.length) {
            throw new RangeError('Benchmark daily returns must align one-to-one with the strategy daily returns.');
        }
    }
    const { dailyReturns, tradingDaysPerYear } = input;
    const annualisation = Math.sqrt(tradingDaysPerYear);
    const base: Omit<ReturnSeriesRiskMathResult, 'volatility' | 'volatilityUnavailableReason' | 'sharpeRatio' | 'sharpeRatioUnavailableReason' | 'sortinoRatio' | 'sortinoRatioUnavailableReason' | 'trackingError' | 'trackingErrorUnavailableReason' | 'informationRatio' | 'informationRatioUnavailableReason'> = {
        methodology: RETURN_SERIES_RISK_METHODOLOGY,
        returnCount: dailyReturns.length,
        tradingDaysPerYear
    };

    let volatility: number | null = null;
    let volatilityUnavailableReason: string | null = null;
    let dailyDeviation: number | null = null;
    if (dailyReturns.length < 2) {
        volatilityUnavailableReason = 'At least two daily returns are required to compute volatility (sample standard deviation).';
    } else {
        dailyDeviation = sampleStandardDeviation(dailyReturns);
        volatility = dailyDeviation * annualisation;
        if (!Number.isFinite(volatility)) {
            volatility = null;
            volatilityUnavailableReason = 'Volatility is unavailable: the annualised value is outside the supported numeric range.';
        }
    }

    let sharpeRatio: number | null = null;
    let sharpeRatioUnavailableReason: string | null = null;
    if (input.riskFreeRateAnnual === undefined) {
        sharpeRatioUnavailableReason = 'Sharpe ratio requires an explicitly supplied annual risk-free rate; no rate is assumed.';
    } else if (dailyDeviation === null) {
        sharpeRatioUnavailableReason = 'At least two daily returns are required to compute the Sharpe ratio.';
    } else if (dailyDeviation === 0) {
        sharpeRatioUnavailableReason = 'Sharpe ratio is unavailable: the daily returns have zero variance, so the excess return cannot be scaled by volatility.';
    } else {
        const dailyRiskFree = annualRateToDailyRate(input.riskFreeRateAnnual, tradingDaysPerYear);
        sharpeRatio = ((mean(dailyReturns) - dailyRiskFree) / dailyDeviation) * annualisation;
        if (!Number.isFinite(sharpeRatio)) {
            sharpeRatio = null;
            sharpeRatioUnavailableReason = 'Sharpe ratio is unavailable: the value is outside the supported numeric range.';
        }
    }

    let sortinoRatio: number | null = null;
    let sortinoRatioUnavailableReason: string | null = null;
    if (input.minimumAcceptableReturnAnnual === undefined) {
        sortinoRatioUnavailableReason = 'Sortino ratio requires an explicitly supplied annual minimum acceptable return; no target is assumed.';
    } else if (dailyReturns.length < 2) {
        sortinoRatioUnavailableReason = 'At least two daily returns are required to compute the Sortino ratio.';
    } else {
        const dailyTarget = annualRateToDailyRate(input.minimumAcceptableReturnAnnual, tradingDaysPerYear);
        const downsideDeviation = Math.sqrt(
            dailyReturns.reduce((total, value) => total + Math.min(0, value - dailyTarget) ** 2, 0) / dailyReturns.length
        );
        if (downsideDeviation === 0) {
            sortinoRatioUnavailableReason = 'Sortino ratio is unavailable: there is no downside deviation below the minimum acceptable return.';
        } else if (!Number.isFinite(downsideDeviation)) {
            // Squared shortfalls overflowed: dividing by Infinity
            // would silently report a Sortino ratio of zero.
            sortinoRatioUnavailableReason = 'Sortino ratio is unavailable: the downside deviation is outside the supported numeric range.';
        } else {
            sortinoRatio = ((mean(dailyReturns) - dailyTarget) / downsideDeviation) * annualisation;
            if (!Number.isFinite(sortinoRatio)) {
                sortinoRatio = null;
                sortinoRatioUnavailableReason = 'Sortino ratio is unavailable: the value is outside the supported numeric range.';
            }
        }
    }

    let trackingError: number | null = null;
    let trackingErrorUnavailableReason: string | null = null;
    let activeReturns: readonly number[] | null = null;
    let activeDeviation: number | null = null;
    if (input.benchmarkDailyReturns === undefined) {
        trackingErrorUnavailableReason = 'Tracking error requires aligned benchmark daily returns; no benchmark series was supplied.';
    } else if (dailyReturns.length < 2) {
        trackingErrorUnavailableReason = 'At least two daily returns are required to compute tracking error.';
    } else {
        const benchmarkReturns = input.benchmarkDailyReturns;
        activeReturns = dailyReturns.map((value, index) => {
            const benchmarkReturn = benchmarkReturns[index];
            if (benchmarkReturn === undefined) {
                throw new RangeError('Benchmark daily returns must align one-to-one with the strategy daily returns.');
            }
            return value - benchmarkReturn;
        });
        activeDeviation = sampleStandardDeviation(activeReturns);
        trackingError = activeDeviation * annualisation;
        if (!Number.isFinite(trackingError)) {
            trackingError = null;
            trackingErrorUnavailableReason = 'Tracking error is unavailable: the annualised value is outside the supported numeric range.';
        }
    }

    let informationRatio: number | null = null;
    let informationRatioUnavailableReason: string | null = null;
    if (activeReturns === null || activeDeviation === null) {
        informationRatioUnavailableReason = trackingErrorUnavailableReason;
    } else if (activeDeviation === 0) {
        informationRatioUnavailableReason = 'Information ratio is unavailable: tracking error is zero, so the active return cannot be scaled by it.';
    } else {
        informationRatio = (mean(activeReturns) / activeDeviation) * annualisation;
        if (!Number.isFinite(informationRatio)) {
            informationRatio = null;
            informationRatioUnavailableReason = 'Information ratio is unavailable: the value is outside the supported numeric range.';
        }
    }

    return {
        ...base,
        volatility,
        volatilityUnavailableReason,
        sharpeRatio,
        sharpeRatioUnavailableReason,
        sortinoRatio,
        sortinoRatioUnavailableReason,
        trackingError,
        trackingErrorUnavailableReason,
        informationRatio,
        informationRatioUnavailableReason
    };
}

/**
 * Turnover for one run: total gross traded value (buys plus sells, before
 * costs) divided by the average portfolio value over the run. A per-run
 * ratio, not annualised. Both inputs are in the same minor units.
 */
export function calculateTurnoverRatio(input: {
    readonly grossTradedMinorUnits: number;
    readonly averagePortfolioValueMinorUnits: number;
}): number {
    const { grossTradedMinorUnits, averagePortfolioValueMinorUnits } = input;
    if (!Number.isFinite(grossTradedMinorUnits) || grossTradedMinorUnits < 0) {
        throw new RangeError('Gross traded value must be a finite non-negative number of minor units.');
    }
    if (!Number.isFinite(averagePortfolioValueMinorUnits) || averagePortfolioValueMinorUnits <= 0) {
        throw new RangeError('Average portfolio value must be a finite positive number of minor units to compute turnover.');
    }
    const turnover = grossTradedMinorUnits / averagePortfolioValueMinorUnits;
    if (!Number.isFinite(turnover)) {
        throw new RangeError('Turnover is outside the supported numeric range.');
    }
    return turnover;
}
