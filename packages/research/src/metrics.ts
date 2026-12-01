/**
 * Deterministic financial-statement metrics.
 *
 * These functions calculate — they never fetch, estimate or invent.
 * Every input is caller-supplied (from evidence, filings or the
 * user's own records); every output is either a computed number or
 * `null` with the missing inputs named. Money is integer paise;
 * ratios are plain numbers. A missing or non-positive denominator
 * yields `null` with a reason, never a guessed value, never
 * infinity, never a silent zero.
 *
 * All figures here are descriptions of supplied data. A ratio
 * computed from a caller-supplied price is a provider-derived
 * metric (see `provenance.ts`): it is not a verified fact about the
 * company until its inputs are traced to evidence.
 */

export interface MetricResult {
    readonly value: number | null;
    readonly missingInputs: readonly string[];
    readonly reason?: string;
}

function ratio(
    numerator: number | undefined,
    denominator: number | undefined,
    numeratorName: string,
    denominatorName: string,
): MetricResult {
    const missing: string[] = [];
    if (numerator === undefined) {
        missing.push(numeratorName);
    }
    if (denominator === undefined) {
        missing.push(denominatorName);
    }
    if (missing.length > 0) {
        return {
            value: null,
            missingInputs: missing,
            reason: `Cannot compute: ${missing.join(', ')} not supplied.`,
        };
    }
    const num = numerator as number;
    const den = denominator as number;
    if (den === 0) {
        return {
            value: null,
            missingInputs: [],
            reason: `Cannot compute: ${denominatorName} is zero.`,
        };
    }
    return { value: num / den, missingInputs: [] };
}

function rejectNegative<T extends object>(input: T, names: ReadonlyArray<keyof T>): void {
    for (const name of names) {
        const value: unknown = input[name];
        if (typeof value === 'number' && value < 0) {
            throw new RangeError(`${String(name)} must not be negative.`);
        }
    }
}

function unavailable(missingInputs: readonly string[], reason?: string): MetricResult {
    return reason === undefined
        ? { value: null, missingInputs }
        : { value: null, missingInputs, reason };
}

export interface ProfitabilityInput {
    readonly revenuePaise?: number;
    readonly grossProfitPaise?: number;
    readonly operatingProfitPaise?: number;
    readonly netProfitPaise?: number;
    readonly equityPaise?: number;
    readonly totalAssetsPaise?: number;
    readonly capitalEmployedPaise?: number;
}

export interface ProfitabilityMetrics {
    readonly grossMargin: MetricResult;
    readonly operatingMargin: MetricResult;
    readonly netMargin: MetricResult;
    readonly returnOnEquity: MetricResult;
    readonly returnOnAssets: MetricResult;
    readonly returnOnCapitalEmployed: MetricResult;
}

export function analyzeProfitability(input: ProfitabilityInput): ProfitabilityMetrics {
    rejectNegative(input, [
        'revenuePaise',
        'grossProfitPaise',
        'operatingProfitPaise',
        'netProfitPaise',
        'equityPaise',
        'totalAssetsPaise',
        'capitalEmployedPaise',
    ]);
    return {
        grossMargin: ratio(
            input.grossProfitPaise,
            input.revenuePaise,
            'grossProfitPaise',
            'revenuePaise',
        ),
        operatingMargin: ratio(
            input.operatingProfitPaise,
            input.revenuePaise,
            'operatingProfitPaise',
            'revenuePaise',
        ),
        netMargin: ratio(
            input.netProfitPaise,
            input.revenuePaise,
            'netProfitPaise',
            'revenuePaise',
        ),
        returnOnEquity: ratio(
            input.netProfitPaise,
            input.equityPaise,
            'netProfitPaise',
            'equityPaise',
        ),
        returnOnAssets: ratio(
            input.netProfitPaise,
            input.totalAssetsPaise,
            'netProfitPaise',
            'totalAssetsPaise',
        ),
        returnOnCapitalEmployed: ratio(
            input.operatingProfitPaise,
            input.capitalEmployedPaise,
            'operatingProfitPaise',
            'capitalEmployedPaise',
        ),
    };
}

export interface LeverageInput {
    readonly totalDebtPaise?: number;
    readonly cashPaise?: number;
    readonly equityPaise?: number;
    readonly ebitPaise?: number;
    readonly interestExpensePaise?: number;
    readonly ebitdaPaise?: number;
}

export interface LeverageMetrics {
    readonly debtToEquity: MetricResult;
    readonly netDebtPaise: MetricResult;
    readonly netDebtToEbitda: MetricResult;
    readonly interestCoverage: MetricResult;
}

export function analyzeLeverage(input: LeverageInput): LeverageMetrics {
    rejectNegative(input, [
        'totalDebtPaise',
        'cashPaise',
        'equityPaise',
        'ebitPaise',
        'interestExpensePaise',
        'ebitdaPaise',
    ]);
    const netDebt: MetricResult =
        input.totalDebtPaise === undefined
            ? {
                  value: null,
                  missingInputs: ['totalDebtPaise'],
                  reason: 'Cannot compute: totalDebtPaise not supplied.',
              }
            : { value: input.totalDebtPaise - (input.cashPaise ?? 0), missingInputs: [] };
    const netDebtToEbitda: MetricResult =
        netDebt.value === null
            ? unavailable(netDebt.missingInputs, netDebt.reason)
            : ratio(netDebt.value, input.ebitdaPaise, 'netDebtPaise', 'ebitdaPaise');
    return {
        debtToEquity: ratio(
            input.totalDebtPaise,
            input.equityPaise,
            'totalDebtPaise',
            'equityPaise',
        ),
        netDebtPaise: netDebt,
        netDebtToEbitda,
        interestCoverage: ratio(
            input.ebitPaise,
            input.interestExpensePaise,
            'ebitPaise',
            'interestExpensePaise',
        ),
    };
}

export interface CashFlowInput {
    readonly operatingCashFlowPaise?: number;
    readonly capitalExpenditurePaise?: number;
    readonly netProfitPaise?: number;
}

export interface CashFlowMetrics {
    readonly freeCashFlowPaise: MetricResult;
    readonly freeCashFlowMargin: MetricResult;
    readonly operatingCashFlowToNetIncome: MetricResult;
}

export function analyzeCashFlow(input: CashFlowInput): CashFlowMetrics {
    rejectNegative(input, ['operatingCashFlowPaise', 'capitalExpenditurePaise', 'netProfitPaise']);
    const freeCashFlow: MetricResult =
        input.operatingCashFlowPaise === undefined
            ? {
                  value: null,
                  missingInputs: ['operatingCashFlowPaise'],
                  reason: 'Cannot compute: operatingCashFlowPaise not supplied.',
              }
            : {
                  value: input.operatingCashFlowPaise - (input.capitalExpenditurePaise ?? 0),
                  missingInputs: [],
              };
    return {
        freeCashFlowPaise: freeCashFlow,
        freeCashFlowMargin:
            freeCashFlow.value === null
                ? unavailable(freeCashFlow.missingInputs, freeCashFlow.reason)
                : ratio(
                      freeCashFlow.value,
                      input.operatingCashFlowPaise,
                      'freeCashFlowPaise',
                      'operatingCashFlowPaise',
                  ),
        operatingCashFlowToNetIncome: ratio(
            input.operatingCashFlowPaise,
            input.netProfitPaise,
            'operatingCashFlowPaise',
            'netProfitPaise',
        ),
    };
}

export interface ValuationInput {
    readonly marketPricePaise?: number;
    readonly earningsPerSharePaise?: number;
    readonly bookValuePerSharePaise?: number;
    readonly enterpriseValuePaise?: number;
    readonly ebitdaPaise?: number;
    readonly dividendPerSharePaise?: number;
}

export interface ValuationMetrics {
    readonly priceToEarnings: MetricResult;
    readonly priceToBook: MetricResult;
    readonly enterpriseValueToEbitda: MetricResult;
    readonly dividendYield: MetricResult;
}

export function analyzeValuation(input: ValuationInput): ValuationMetrics {
    rejectNegative(input, [
        'marketPricePaise',
        'earningsPerSharePaise',
        'bookValuePerSharePaise',
        'enterpriseValuePaise',
        'ebitdaPaise',
        'dividendPerSharePaise',
    ]);
    return {
        priceToEarnings: ratio(
            input.marketPricePaise,
            input.earningsPerSharePaise,
            'marketPricePaise',
            'earningsPerSharePaise',
        ),
        priceToBook: ratio(
            input.marketPricePaise,
            input.bookValuePerSharePaise,
            'marketPricePaise',
            'bookValuePerSharePaise',
        ),
        enterpriseValueToEbitda: ratio(
            input.enterpriseValuePaise,
            input.ebitdaPaise,
            'enterpriseValuePaise',
            'ebitdaPaise',
        ),
        dividendYield: ratio(
            input.dividendPerSharePaise,
            input.marketPricePaise,
            'dividendPerSharePaise',
            'marketPricePaise',
        ),
    };
}

export interface GrowthPoint {
    readonly period: string;
    readonly value: number;
}

export interface GrowthMetrics {
    readonly cagr: MetricResult;
    readonly totalGrowth: MetricResult;
    readonly periods: number;
}

/**
 * Compound annual growth rate between the first and last points of
 * a series, with the elapsed years supplied by the caller. A
 * non-positive start value, a negative end value, or fewer than two
 * points yields `null` with a reason — a CAGR over such a series is
 * not defined, and this function does not pretend otherwise.
 */
export function analyzeGrowth(series: readonly GrowthPoint[], years: number): GrowthMetrics {
    if (series.length < 2) {
        return {
            cagr: {
                value: null,
                missingInputs: [],
                reason: 'Cannot compute: at least two series points are required.',
            },
            totalGrowth: {
                value: null,
                missingInputs: [],
                reason: 'Cannot compute: at least two series points are required.',
            },
            periods: series.length,
        };
    }
    if (!(years > 0) || !Number.isFinite(years)) {
        throw new RangeError('Growth analysis requires a positive finite number of years.');
    }
    const first = series[0] as GrowthPoint;
    const last = series[series.length - 1] as GrowthPoint;
    if (first.value <= 0) {
        return {
            cagr: {
                value: null,
                missingInputs: [],
                reason: 'Cannot compute: the starting value must be positive.',
            },
            totalGrowth: ratio(last.value - first.value, first.value, 'change', 'startingValue'),
            periods: series.length,
        };
    }
    if (last.value < 0) {
        return {
            cagr: {
                value: null,
                missingInputs: [],
                reason: 'Cannot compute: the ending value must not be negative.',
            },
            totalGrowth: ratio(last.value - first.value, first.value, 'change', 'startingValue'),
            periods: series.length,
        };
    }
    return {
        cagr: { value: Math.pow(last.value / first.value, 1 / years) - 1, missingInputs: [] },
        totalGrowth: ratio(last.value - first.value, first.value, 'change', 'startingValue'),
        periods: series.length,
    };
}

export interface FinancialStatementInput
    extends ProfitabilityInput, LeverageInput, CashFlowInput, ValuationInput {
    readonly revenueSeries?: readonly GrowthPoint[];
    readonly revenueSeriesYears?: number;
    readonly epsSeries?: readonly GrowthPoint[];
    readonly epsSeriesYears?: number;
}

export interface FinancialStatementMetrics {
    readonly profitability: ProfitabilityMetrics;
    readonly leverage: LeverageMetrics;
    readonly cashFlow: CashFlowMetrics;
    readonly valuation: ValuationMetrics;
    readonly revenueGrowth: GrowthMetrics | undefined;
    readonly epsGrowth: GrowthMetrics | undefined;
    /** Every input that was needed but not supplied, across all sections. */
    readonly missingInputs: readonly string[];
}

export function analyzeFinancialStatements(
    input: FinancialStatementInput,
): FinancialStatementMetrics {
    const profitability = analyzeProfitability(input);
    const leverage = analyzeLeverage(input);
    const cashFlow = analyzeCashFlow(input);
    const valuation = analyzeValuation(input);
    const revenueGrowth =
        input.revenueSeries !== undefined && input.revenueSeriesYears !== undefined
            ? analyzeGrowth(input.revenueSeries, input.revenueSeriesYears)
            : undefined;
    const epsGrowth =
        input.epsSeries !== undefined && input.epsSeriesYears !== undefined
            ? analyzeGrowth(input.epsSeries, input.epsSeriesYears)
            : undefined;
    const missing = new Set<string>();
    for (const section of [profitability, leverage, cashFlow, valuation]) {
        for (const metric of Object.values(section)) {
            for (const name of (metric as MetricResult).missingInputs) {
                missing.add(name);
            }
        }
    }
    for (const growth of [revenueGrowth, epsGrowth]) {
        if (growth !== undefined) {
            for (const name of growth.cagr.missingInputs) {
                missing.add(name);
            }
        }
    }
    return {
        profitability,
        leverage,
        cashFlow,
        valuation,
        revenueGrowth,
        epsGrowth,
        missingInputs: [...missing].sort(),
    };
}
