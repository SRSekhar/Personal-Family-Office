import { calculateCagr } from '@pfo/calculators';
import type { Currency } from '@pfo/models';
import { Money } from '@pfo/models';

import { compareToBenchmark, type BenchmarkComparison } from './BenchmarkComparison.js';
import {
    analyzeInvestmentPerformance,
    type InvestmentCashFlow,
} from './InvestmentPerformanceAnalysis.js';
import { analyzeReturnSeries, type PeriodReturn, type RiskAnalysisResult } from './RiskAnalysis.js';

export interface PortfolioValuationEndpoints {
    /** First valuation date, in YYYY-MM-DD form. */
    readonly startDate: string;
    /** Portfolio value on the start date. Must be positive; a zero or negative start value cannot be a return denominator. */
    readonly startValue: Money;
    /** Last valuation date, in YYYY-MM-DD form; must be after the start date. */
    readonly endDate: string;
    /** Portfolio value on the end date. */
    readonly endValue: Money;
}

export interface PortfolioPerformanceInput {
    readonly currency: Currency;
    /**
     * Investor-perspective cash flows (negative for contributions, positive
     * for receipts), including the current/terminal valuation as a positive
     * cash flow on its valuation date when an as-of-date XIRR is wanted.
     */
    readonly cashFlows: readonly InvestmentCashFlow[];
    /** Regular period returns of the portfolio, for volatility/drawdown/risk. May be empty. */
    readonly periodReturns: readonly PeriodReturn[];
    /** Number of regular return periods represented by one year (for example, 12 for monthly). */
    readonly periodsPerYear: number;
    /** Optional risk-free return per period; required for a Sharpe ratio. */
    readonly riskFreeRatePerPeriod?: number;
    /** Optional minimum acceptable return per period; required for a Sortino ratio. */
    readonly minimumAcceptableReturnPerPeriod?: number;
    /**
     * Optional benchmark comparison: a caller-supplied benchmark name and
     * period returns over exactly the same dates as `periodReturns`. No
     * benchmark is defaulted; without this the benchmark section is
     * reported unavailable with a reason.
     */
    readonly benchmark?: {
        readonly name: string;
        readonly returns: readonly PeriodReturn[];
    };
    /**
     * Optional start/end valuations for absolute and annualised return.
     * These compare the two valuations only and do NOT adjust for
     * contributions or withdrawals between the dates — see the
     * assumptions and limitations in the result.
     */
    readonly valuationEndpoints?: PortfolioValuationEndpoints;
}

export interface PortfolioPerformanceAnalysis {
    readonly currency: Currency;
    readonly cashFlowCount: number;
    readonly startDate: string;
    readonly endDate: string;
    readonly grossContributions: Money;
    readonly grossProceeds: Money;
    readonly netGain: Money;
    /** Simple net gain divided by gross contributions; not annualized and not a substitute for XIRR. */
    readonly netReturnOnContributionsPercentage: number;
    /** Annualized money-weighted return (XIRR) as a decimal fraction (0.1 means 10%). */
    readonly annualizedMoneyWeightedReturn: number;
    /** (End value - start value) / start value; null when no valuation endpoints were supplied. */
    readonly absoluteReturn: number | null;
    readonly absoluteReturnUnavailableReason: string | null;
    /** Annualised (CAGR) return from the valuation endpoints; null when no endpoints were supplied. */
    readonly annualizedReturn: number | null;
    readonly annualizedReturnUnavailableReason: string | null;
    /** Elapsed years between the valuation endpoints (day count / 365.25); null when no endpoints were supplied. */
    readonly valuationElapsedYears: number | null;
    readonly risk: RiskAnalysisResult;
    readonly benchmark: BenchmarkComparison | null;
    readonly benchmarkUnavailableReason: string | null;
    /** Plain-language assumptions and limitations that must travel with every figure in this result. */
    readonly assumptionsAndLimitations: readonly string[];
}

const MILLISECONDS_PER_DAY = 86_400_000;

/**
 * Unifies the actual-performance figures for one portfolio from
 * caller-supplied records: money-weighted return (XIRR) and net gain from
 * investment cash flows, absolute and annualised return from start/end
 * valuations, descriptive risk from the period-return series, and an
 * optional benchmark comparison over the same dates.
 *
 * This composes the existing calculators — it performs no valuation lookup,
 * FX conversion, tax/fee adjustment, market-data fetch, or investment
 * recommendation. Every section states what it does and does not account
 * for in `assumptionsAndLimitations`; a figure that cannot be computed is
 * reported unavailable with a reason, never guessed.
 *
 * The two return families answer different questions and must not be
 * conflated: XIRR is money-weighted and reflects when cash moved in and
 * out, while absolute/annualised return compares two valuations only and
 * ignores every contribution and withdrawal between them.
 */
export function analyzePortfolioPerformance(
    input: PortfolioPerformanceInput | null | undefined,
): PortfolioPerformanceAnalysis {
    if (input === null || input === undefined || typeof input !== 'object') {
        throw new TypeError('A portfolio performance input is required.');
    }
    const {
        currency,
        cashFlows,
        periodReturns,
        periodsPerYear,
        riskFreeRatePerPeriod,
        minimumAcceptableReturnPerPeriod,
        benchmark,
        valuationEndpoints,
    } = input;

    const performance = analyzeInvestmentPerformance({ currency, cashFlows });
    const risk = analyzeReturnSeries({
        observations: periodReturns,
        periodsPerYear,
        ...(riskFreeRatePerPeriod === undefined ? {} : { riskFreeRatePerPeriod }),
        ...(minimumAcceptableReturnPerPeriod === undefined
            ? {}
            : { minimumAcceptableReturnPerPeriod }),
    });

    const benchmarkResult: BenchmarkComparison | null =
        benchmark === undefined
            ? null
            : compareToBenchmark({
                  portfolioReturns: periodReturns,
                  benchmarkReturns: benchmark.returns,
                  periodsPerYear,
                  benchmarkName: benchmark.name,
              });
    const benchmarkUnavailableReason: string | null =
        benchmarkResult === null
            ? 'No benchmark was supplied, so no benchmark comparison is reported; no benchmark is defaulted.'
            : benchmarkResult.unavailableReason;

    let absoluteReturn: number | null = null;
    let absoluteReturnUnavailableReason: string | null = null;
    let annualizedReturn: number | null = null;
    let annualizedReturnUnavailableReason: string | null = null;
    let valuationElapsedYears: number | null = null;
    if (valuationEndpoints === undefined) {
        absoluteReturnUnavailableReason =
            'No valuation endpoints were supplied, so absolute and annualised return are unavailable.';
        annualizedReturnUnavailableReason = absoluteReturnUnavailableReason;
    } else {
        const { startDate, startValue, endDate, endValue } = valuationEndpoints;
        if (
            typeof startDate !== 'string' ||
            !isValidDate(startDate) ||
            typeof endDate !== 'string' ||
            !isValidDate(endDate)
        ) {
            throw new RangeError('Valuation endpoint dates must be valid YYYY-MM-DD dates.');
        }
        if (endDate <= startDate) {
            throw new RangeError('Valuation end date must be after the valuation start date.');
        }
        if (!(startValue instanceof Money) || !(endValue instanceof Money)) {
            throw new RangeError('Valuation endpoint values must be Money values.');
        }
        if (startValue.currency !== currency || endValue.currency !== currency) {
            throw new RangeError('Valuation endpoint values must use the requested currency.');
        }
        if (
            !Number.isFinite(startValue.amount) ||
            !Number.isFinite(endValue.amount) ||
            startValue.amount < 0 ||
            endValue.amount < 0
        ) {
            throw new RangeError('Valuation endpoint values must be finite and non-negative.');
        }
        if (startValue.amount === 0) {
            absoluteReturnUnavailableReason =
                'The starting valuation is zero, so no return can be formed from it as a denominator.';
            annualizedReturnUnavailableReason = absoluteReturnUnavailableReason;
        } else {
            const elapsedDays =
                (Date.parse(`${endDate}T00:00:00.000Z`) -
                    Date.parse(`${startDate}T00:00:00.000Z`)) /
                MILLISECONDS_PER_DAY;
            valuationElapsedYears = elapsedDays / 365.25;
            absoluteReturn = (endValue.amount - startValue.amount) / startValue.amount;
            annualizedReturn =
                endValue.amount === 0
                    ? // A zero ending valuation is a total loss: it annualises
                      // to -100%. calculateCagr rejects a zero ending value, so
                      // this boundary is handled explicitly rather than guessed.
                      -1
                    : calculateCagr({
                          beginningValue: startValue.amount,
                          endingValue: endValue.amount,
                          periods: valuationElapsedYears,
                      });
            if (!Number.isFinite(absoluteReturn) || !Number.isFinite(annualizedReturn)) {
                throw new RangeError(
                    'Valuation-endpoint returns exceed the supported numeric range.',
                );
            }
        }
    }

    const assumptionsAndLimitations: string[] = [
        `Money-weighted return (XIRR, ${(performance.annualizedMoneyWeightedReturn * 100).toFixed(2)}% annualised) is computed from the ${String(performance.cashFlowCount)} supplied cash flow(s) from ${performance.startDate.slice(0, 10)} to ${performance.endDate.slice(0, 10)}; it reflects the timing of contributions and withdrawals, not the return of a buy-and-hold portfolio, and it depends on the terminal valuation the caller included as a cash flow.`,
        absoluteReturn === null
            ? 'Absolute and annualised return are unavailable: no usable valuation endpoints were supplied.'
            : `Absolute return (${(absoluteReturn * 100).toFixed(2)}%) and annualised return (${((annualizedReturn as number) * 100).toFixed(2)}% over ${(valuationElapsedYears as number).toFixed(2)} years) compare the starting and ending valuations only. They do NOT adjust for contributions or withdrawals between those dates: a portfolio that received contributions will show a higher endpoint return than the return earned on invested money. Use the money-weighted return (XIRR) when cash moved in or out during the period.`,
        `Risk figures describe only the ${String(risk.observationCount)} supplied period return(s): volatility is the annualised sample standard deviation, maximum drawdown is the largest peak-to-trough decline of the compounded return index, and Sharpe/Sortino ratios are reported only when their required rates were supplied. They describe past variability, not future risk, and they are not a risk rating.`,
        benchmarkResult === null
            ? 'No benchmark comparison is reported: no benchmark was supplied and none is defaulted.'
            : `Benchmark comparison is against ${benchmarkResult.benchmarkName} over the same ${String(benchmarkResult.observationCount)} period(s). Alpha is the arithmetic difference of compounded returns, not a regression alpha; no beta is estimated.`,
        'All figures are historical descriptions of the supplied records. They are not forecasts, guarantees of future returns, or investment advice.',
    ];

    return {
        currency,
        cashFlowCount: performance.cashFlowCount,
        startDate: performance.startDate,
        endDate: performance.endDate,
        grossContributions: performance.grossContributions,
        grossProceeds: performance.grossProceeds,
        netGain: performance.netGain,
        netReturnOnContributionsPercentage: performance.netReturnOnContributionsPercentage,
        annualizedMoneyWeightedReturn: performance.annualizedMoneyWeightedReturn,
        absoluteReturn,
        absoluteReturnUnavailableReason,
        annualizedReturn,
        annualizedReturnUnavailableReason,
        valuationElapsedYears,
        risk,
        benchmark: benchmarkResult,
        benchmarkUnavailableReason,
        assumptionsAndLimitations: Object.freeze(assumptionsAndLimitations),
    };
}

function isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
