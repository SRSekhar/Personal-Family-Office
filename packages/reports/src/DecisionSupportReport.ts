import type {
    CashFlowAnalysis,
    GoalProgressAnalysis,
    PortfolioAnalysis,
    PortfolioPerformanceAnalysis,
} from '@pfo/analytics';

/**
 * Decision-support report (Mission 6, Workflow D).
 *
 * One versioned, serializable report that connects the pieces the
 * analytics and backtesting packages already compute into the view an
 * owner needs to judge a family portfolio: actual performance (XIRR,
 * absolute and annualised return), benchmark comparison, asset
 * allocation and concentration, volatility/drawdown/risk, goal
 * tracking, savings rate, FIRE projections under different return and
 * inflation assumptions, required contributions, and the latest
 * backtest / walk-forward evidence.
 *
 * The report assembles already-computed results; it computes no
 * financial figure itself beyond formatting and the consistency checks
 * below. Every figure arrives with the assumptions and limitations
 * that produced it, and the report always carries an explicit
 * Assumptions & Limitations section — including the distinction the
 * owner must not miss: FIRE projections use *assumed* returns and are
 * hypothetical scenarios, while the performance section reports
 * *actual* investment performance from supplied records. Hypothetical
 * results are never presented as guaranteed returns.
 *
 * All sections except performance and allocation are optional: a
 * section the caller did not supply renders as "Not included in this
 * report" rather than as a guessed or empty value.
 */

/** One FIRE scenario, supplied whole by the caller as plain data (assumptions plus the deterministic result). */
export interface DecisionSupportFireScenario {
    readonly id: string;
    readonly name: string;
    /** Assumed nominal annual portfolio return as a decimal (0.07 means 7%). An assumption, not observed performance. */
    readonly assumedAnnualReturn: number;
    /** Assumed annual inflation rate as a decimal. An assumption, not observed inflation. */
    readonly assumedAnnualInflationRate: number;
    /** Assumed initial withdrawal rate as a decimal. */
    readonly withdrawalRate: number;
    readonly yearsToRetirement: number;
    readonly projectedPortfolioAtRetirement: number;
    readonly projectedAnnualRetirementSpending: number;
    readonly targetCorpusAtRetirement: number;
    readonly surplusOrShortfall: number;
    readonly isOnTrack: boolean;
}

/** Required constant annual contribution under one set of FIRE assumptions, supplied whole by the caller. */
export interface DecisionSupportRequiredContribution {
    readonly requiredAnnualContribution: number;
    readonly projectedPortfolioAtRetirement: number;
    readonly targetCorpusAtRetirement: number;
    readonly surplusOrShortfall: number;
    readonly isOnTrack: boolean;
    /** The assumed annual return and inflation the required contribution was solved under. */
    readonly assumedAnnualReturn: number;
    readonly assumedAnnualInflationRate: number;
    readonly yearsToRetirement: number;
}

/** Plain-data summary of a finished walk-forward evaluation; no backtesting types cross into this package. */
export interface DecisionSupportBacktestingSummary {
    readonly evaluationId: string;
    readonly parameterSetIds: readonly string[];
    readonly inSampleWindowCount: number;
    readonly outOfSampleWindowCount: number;
    readonly outOfSample: ReadonlyArray<{
        readonly parameterSetId: string;
        readonly meanTotalReturn: number | null;
        readonly meanMaxDrawdown: number | null;
    }>;
    /** The flag-only stability assessment statement, or null when no stability assessment was applied. */
    readonly stabilityStatement: string | null;
    /** The descriptive ranking statement, or null when no ranking was requested. */
    readonly rankingStatement: string | null;
}

export interface DecisionSupportReportInput {
    readonly portfolio: PortfolioAnalysis;
    readonly performance: PortfolioPerformanceAnalysis;
    /** Valuation date/time represented by the selected domain records. */
    readonly asOfDate: Date;
    /** Explicit generation timestamp so report creation remains reproducible. */
    readonly generatedAt: Date;
    readonly goals?: readonly GoalProgressAnalysis[];
    readonly cashFlow?: CashFlowAnalysis;
    readonly fireScenarios?: readonly DecisionSupportFireScenario[];
    readonly requiredFireContribution?: DecisionSupportRequiredContribution | null;
    readonly backtesting?: DecisionSupportBacktestingSummary | null;
}

export interface DecisionSupportReportData {
    readonly schemaVersion: number;
    readonly portfolioId: string;
    readonly portfolioName: string;
    readonly currency: string;
    readonly asOfDate: string;
    readonly generatedAt: string;
    readonly performance: {
        readonly cashFlowCount: number;
        readonly startDate: string;
        readonly endDate: string;
        readonly grossContributions: number;
        readonly grossProceeds: number;
        readonly netGain: number;
        readonly netReturnOnContributionsPercentage: number;
        readonly annualizedMoneyWeightedReturn: number;
        readonly absoluteReturn: number | null;
        readonly absoluteReturnUnavailableReason: string | null;
        readonly annualizedReturn: number | null;
        readonly annualizedReturnUnavailableReason: string | null;
        readonly valuationElapsedYears: number | null;
    };
    readonly risk: {
        readonly observationCount: number;
        readonly cumulativeReturn: number | null;
        readonly annualizedVolatility: number | null;
        readonly maximumDrawdown: number | null;
        readonly worstPeriodReturn: number | null;
        readonly annualizedSharpeRatio: number | null;
        readonly annualizedSortinoRatio: number | null;
        readonly negativePeriodCount: number;
    };
    readonly benchmark: {
        readonly benchmarkName: string;
        readonly observationCount: number;
        readonly portfolioCumulativeReturn: number | null;
        readonly benchmarkCumulativeReturn: number | null;
        readonly alphaVsBenchmark: number | null;
        readonly meanActiveReturnAnnualised: number | null;
        readonly trackingErrorAnnualised: number | null;
        readonly informationRatio: number | null;
    } | null;
    readonly benchmarkUnavailableReason: string | null;
    readonly totalAssets: number;
    readonly totalLiabilities: number;
    readonly netWorth: number;
    readonly financialRatios: {
        readonly liabilitiesToAssets: number | null;
        readonly netWorthToAssets: number | null;
        readonly assetsToLiabilities: number | null;
    };
    readonly diversification: {
        readonly categoryCount: number;
        readonly concentrationIndex: number | null;
        readonly effectiveCategoryCount: number | null;
        readonly largestCategoryShare: number | null;
    };
    readonly allocations: ReadonlyArray<{
        readonly category: string;
        readonly value: number;
        readonly weight: number;
    }>;
    readonly goals: ReadonlyArray<{
        readonly goalId: string;
        readonly goalName: string;
        readonly targetAmount: number;
        readonly currentAmount: number;
        readonly remainingAmount: number;
        readonly progressPercentage: number;
        readonly daysUntilTarget: number;
        readonly targetReached: boolean;
        readonly overdue: boolean;
    }> | null;
    readonly cashFlow: {
        readonly transactionCount: number;
        readonly totalIncome: number;
        readonly totalExpenses: number;
        readonly netCashFlow: number;
        readonly savingsRate: number | null;
    } | null;
    readonly fireScenarios: readonly DecisionSupportFireScenario[] | null;
    readonly requiredFireContribution: DecisionSupportRequiredContribution | null;
    readonly backtesting: DecisionSupportBacktestingSummary | null;
    readonly assumptionsAndLimitations: readonly string[];
}

const FIRE_ASSUMPTION_NOTE =
    'FIRE projections below are deterministic scenarios under the assumed returns and inflation stated per scenario. ' +
    'Assumed returns are NOT actual investment performance: compare them with the actual annualised money-weighted return (XIRR) in the performance section. ' +
    'Hypothetical results are not guaranteed returns, forecasts, or promises of future performance. ' +
    'The scenarios exclude taxes, fees, investment volatility, sequence-of-returns risk, changing contributions, pension or benefit income, and longevity adjustments.';

const BACKTESTING_NOTE =
    'Backtest and walk-forward figures are historical simulations on supplied datasets, not live results. ' +
    'Each walk-forward window restarts from the base capital, so aggregate means are arithmetic means of per-window metrics, not a compounded portfolio return. ' +
    'In-sample results are not evidence of out-of-sample performance. Past performance does not guarantee future results.';

/**
 * Creates a versioned, serializable decision-support report model from
 * validated analysis results. Dates are serialized as ISO-8601 UTC
 * timestamps. Throws (fail-closed) on currency mismatches, invalid
 * dates, duplicate FIRE scenario ids, or a backtesting summary that
 * references unknown parameter sets.
 */
export function createDecisionSupportReport(
    input: DecisionSupportReportInput,
): DecisionSupportReportData {
    assertValidDate('asOfDate', input.asOfDate);
    assertValidDate('generatedAt', input.generatedAt);
    // Read through unknown: a caller-supplied report input may carry any
    // runtime shape, and a missing analysis result must be refused with
    // a RangeError, never dereferenced.
    const portfolioValue: unknown = input.portfolio;
    const performanceValue: unknown = input.performance;
    if (
        portfolioValue === null ||
        typeof portfolioValue !== 'object' ||
        performanceValue === null ||
        typeof performanceValue !== 'object'
    ) {
        throw new RangeError(
            'Decision-support report requires portfolio analysis and portfolio performance results.',
        );
    }
    const { portfolio, performance } = input;
    if (portfolio.currency !== performance.currency) {
        throw new RangeError(
            'Portfolio analysis and portfolio performance must use one consistent currency.',
        );
    }
    if (portfolio.assetAllocation.totalValue.amount !== portfolio.netWorth.totalAssets.amount) {
        throw new RangeError(
            'Portfolio analysis asset-allocation total must equal net-worth total assets.',
        );
    }

    const goals = input.goals === undefined ? null : [...input.goals];
    if (goals !== null) {
        for (const goal of goals) {
            if (goal.currency !== portfolio.currency) {
                throw new RangeError(
                    'Every goal in a decision-support report must use the report currency.',
                );
            }
        }
    }
    const cashFlow = input.cashFlow === undefined ? null : input.cashFlow;
    if (cashFlow !== null && cashFlow.currency !== portfolio.currency) {
        throw new RangeError(
            'Cash-flow analysis in a decision-support report must use the report currency.',
        );
    }

    const fireScenarios = input.fireScenarios === undefined ? null : [...input.fireScenarios];
    if (fireScenarios !== null) {
        const seenIds = new Set<string>();
        for (const scenario of fireScenarios) {
            if (typeof scenario.id !== 'string' || scenario.id.trim() === '') {
                throw new RangeError(
                    'Every FIRE scenario in a decision-support report must have a non-empty id.',
                );
            }
            if (seenIds.has(scenario.id)) {
                throw new RangeError(`Duplicate FIRE scenario id: ${scenario.id}.`);
            }
            seenIds.add(scenario.id);
            if (typeof scenario.name !== 'string' || scenario.name.trim() === '') {
                throw new RangeError(
                    'Every FIRE scenario in a decision-support report must have a non-empty name.',
                );
            }
            for (const [label, value] of [
                ['assumedAnnualReturn', scenario.assumedAnnualReturn],
                ['assumedAnnualInflationRate', scenario.assumedAnnualInflationRate],
                ['withdrawalRate', scenario.withdrawalRate],
                ['projectedPortfolioAtRetirement', scenario.projectedPortfolioAtRetirement],
                ['projectedAnnualRetirementSpending', scenario.projectedAnnualRetirementSpending],
                ['targetCorpusAtRetirement', scenario.targetCorpusAtRetirement],
                ['surplusOrShortfall', scenario.surplusOrShortfall],
            ] as const) {
                if (typeof value !== 'number' || !Number.isFinite(value)) {
                    throw new RangeError(`FIRE scenario ${scenario.id} has a non-finite ${label}.`);
                }
            }
            if (!Number.isInteger(scenario.yearsToRetirement) || scenario.yearsToRetirement < 0) {
                throw new RangeError(
                    `FIRE scenario ${scenario.id} yearsToRetirement must be a non-negative integer.`,
                );
            }
        }
    }

    const requiredFireContribution =
        input.requiredFireContribution === undefined ? null : input.requiredFireContribution;
    if (requiredFireContribution !== null) {
        for (const [label, value] of [
            ['requiredAnnualContribution', requiredFireContribution.requiredAnnualContribution],
            [
                'projectedPortfolioAtRetirement',
                requiredFireContribution.projectedPortfolioAtRetirement,
            ],
            ['targetCorpusAtRetirement', requiredFireContribution.targetCorpusAtRetirement],
            ['surplusOrShortfall', requiredFireContribution.surplusOrShortfall],
            ['assumedAnnualReturn', requiredFireContribution.assumedAnnualReturn],
            ['assumedAnnualInflationRate', requiredFireContribution.assumedAnnualInflationRate],
        ] as const) {
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                throw new RangeError(`Required FIRE contribution has a non-finite ${label}.`);
            }
        }
    }

    const backtesting = input.backtesting === undefined ? null : input.backtesting;
    if (backtesting !== null) {
        if (
            typeof backtesting.evaluationId !== 'string' ||
            backtesting.evaluationId.trim() === ''
        ) {
            throw new RangeError('Backtesting summary requires a non-empty evaluation id.');
        }
        if (
            !Array.isArray(backtesting.parameterSetIds) ||
            backtesting.parameterSetIds.length === 0
        ) {
            throw new RangeError('Backtesting summary requires at least one parameter set id.');
        }
        const known = new Set(backtesting.parameterSetIds);
        for (const entry of backtesting.outOfSample) {
            if (!known.has(entry.parameterSetId)) {
                throw new RangeError(
                    `Backtesting summary references unknown parameter set ${entry.parameterSetId}; out-of-sample entries must belong to the evaluation.`,
                );
            }
        }
    }

    const assumptionsAndLimitations: string[] = [
        ...performance.assumptionsAndLimitations,
        'Asset allocation and concentration reflect the supplied valuations and categories only; concentration is not a correlation-aware risk or diversification score.',
        goals === null
            ? 'Goal tracking was not included in this report: no goal progress was supplied.'
            : 'Goal progress is a point-in-time description of supplied targets and current amounts; it does not infer contribution schedules, forecast returns, or recommend actions.',
        cashFlow === null
            ? 'Savings-rate analysis was not included in this report: no cash-flow analysis was supplied.'
            : 'Savings rate is (income - expenses) / income over the supplied transactions; it is null when income is zero and can be negative when expenses exceed income. Only months containing transactions are counted; missing months are not synthesized.',
        fireScenarios === null && requiredFireContribution === null
            ? 'FIRE projections were not included in this report: no FIRE scenarios were supplied.'
            : FIRE_ASSUMPTION_NOTE,
        backtesting === null
            ? 'Backtesting evidence was not included in this report: no walk-forward evaluation summary was supplied.'
            : BACKTESTING_NOTE,
        'Informational summary based on the supplied records and their stated assumptions. Not investment, tax, or legal advice.',
    ];

    const report: DecisionSupportReportData = {
        schemaVersion: 1,
        portfolioId: portfolio.portfolioId,
        portfolioName: portfolio.portfolioName,
        currency: portfolio.currency,
        asOfDate: input.asOfDate.toISOString(),
        generatedAt: input.generatedAt.toISOString(),
        performance: {
            cashFlowCount: performance.cashFlowCount,
            startDate: performance.startDate,
            endDate: performance.endDate,
            grossContributions: performance.grossContributions.amount,
            grossProceeds: performance.grossProceeds.amount,
            netGain: performance.netGain.amount,
            netReturnOnContributionsPercentage: performance.netReturnOnContributionsPercentage,
            annualizedMoneyWeightedReturn: performance.annualizedMoneyWeightedReturn,
            absoluteReturn: performance.absoluteReturn,
            absoluteReturnUnavailableReason: performance.absoluteReturnUnavailableReason,
            annualizedReturn: performance.annualizedReturn,
            annualizedReturnUnavailableReason: performance.annualizedReturnUnavailableReason,
            valuationElapsedYears: performance.valuationElapsedYears,
        },
        risk: { ...performance.risk },
        benchmark:
            performance.benchmark === null
                ? null
                : {
                      benchmarkName: performance.benchmark.benchmarkName,
                      observationCount: performance.benchmark.observationCount,
                      portfolioCumulativeReturn: performance.benchmark.portfolioCumulativeReturn,
                      benchmarkCumulativeReturn: performance.benchmark.benchmarkCumulativeReturn,
                      alphaVsBenchmark: performance.benchmark.alphaVsBenchmark,
                      meanActiveReturnAnnualised: performance.benchmark.meanActiveReturnAnnualised,
                      trackingErrorAnnualised: performance.benchmark.trackingErrorAnnualised,
                      informationRatio: performance.benchmark.informationRatio,
                  },
        benchmarkUnavailableReason: performance.benchmarkUnavailableReason,
        totalAssets: portfolio.netWorth.totalAssets.amount,
        totalLiabilities: portfolio.netWorth.totalLiabilities.amount,
        netWorth: portfolio.netWorth.netWorth.amount,
        financialRatios: { ...portfolio.financialRatios },
        diversification: { ...portfolio.diversification },
        allocations: portfolio.assetAllocation.allocations
            .map((allocation) => ({
                category: allocation['category'],
                value: allocation['value'].amount,
                weight: allocation['weight'],
            }))
            .sort(compareAllocationCategory),
        goals:
            goals === null
                ? null
                : goals.map((goal) => ({
                      goalId: goal.goalId,
                      goalName: goal.goalName,
                      targetAmount: goal.targetAmount.amount,
                      currentAmount: goal.currentAmount.amount,
                      remainingAmount: goal.remainingAmount.amount,
                      progressPercentage: goal.progressPercentage,
                      daysUntilTarget: goal.daysUntilTarget,
                      targetReached: goal.targetReached,
                      overdue: goal.overdue,
                  })),
        cashFlow:
            cashFlow === null
                ? null
                : {
                      transactionCount: cashFlow.transactionCount,
                      totalIncome: cashFlow.totalIncome.amount,
                      totalExpenses: cashFlow.totalExpenses.amount,
                      netCashFlow: cashFlow.netCashFlow.amount,
                      savingsRate: cashFlow.savingsRate,
                  },
        fireScenarios,
        requiredFireContribution,
        backtesting,
        assumptionsAndLimitations: Object.freeze(assumptionsAndLimitations),
    };
    validateDecisionSupportReport(report);
    return report;
}

/**
 * Renders a self-contained, script-free HTML decision-support report.
 * All dynamic text is HTML-escaped. The report contains no remote assets,
 * scripts, tracking, or external stylesheets and can be opened offline.
 */
export function renderDecisionSupportReportHtml(report: DecisionSupportReportData): string {
    validateDecisionSupportReport(report);
    const performance = report.performance;
    const risk = report.risk;

    const performanceRows: ReadonlyArray<readonly [string, string]> = [
        ['Period', `${formatDate(performance.startDate)} – ${formatDate(performance.endDate)}`],
        ['Cash flows', String(performance.cashFlowCount)],
        ['Gross contributions', formatMoney(performance.grossContributions, report.currency)],
        ['Gross proceeds', formatMoney(performance.grossProceeds, report.currency)],
        ['Net gain', formatMoney(performance.netGain, report.currency)],
        [
            'Net return on contributions',
            formatPercentagePoints(performance.netReturnOnContributionsPercentage),
        ],
        [
            'Annualised money-weighted return (XIRR)',
            formatRate(performance.annualizedMoneyWeightedReturn),
        ],
        [
            'Absolute return',
            performance.absoluteReturn === null
                ? `Unavailable — ${performance.absoluteReturnUnavailableReason ?? 'no reason recorded'}`
                : formatRate(performance.absoluteReturn),
        ],
        [
            'Annualised return (CAGR)',
            performance.annualizedReturn === null
                ? `Unavailable — ${performance.annualizedReturnUnavailableReason ?? 'no reason recorded'}`
                : `${formatRate(performance.annualizedReturn)}${performance.valuationElapsedYears === null ? '' : ` over ${performance.valuationElapsedYears.toFixed(2)} years`}`,
        ],
    ];
    const riskRows: ReadonlyArray<readonly [string, string]> = [
        ['Observations', String(risk.observationCount)],
        [
            'Cumulative return',
            risk.cumulativeReturn === null
                ? 'Unavailable (no observations)'
                : formatRate(risk.cumulativeReturn),
        ],
        [
            'Annualised volatility',
            risk.annualizedVolatility === null
                ? 'Unavailable (fewer than two observations)'
                : formatRate(risk.annualizedVolatility),
        ],
        [
            'Maximum drawdown',
            risk.maximumDrawdown === null
                ? 'Unavailable (no observations)'
                : formatRate(risk.maximumDrawdown),
        ],
        [
            'Worst period return',
            risk.worstPeriodReturn === null
                ? 'Unavailable (no observations)'
                : formatRate(risk.worstPeriodReturn),
        ],
        [
            'Annualised Sharpe ratio',
            risk.annualizedSharpeRatio === null
                ? 'Unavailable (no risk-free rate, fewer than two observations, or zero excess-return volatility)'
                : formatRatio(risk.annualizedSharpeRatio),
        ],
        [
            'Annualised Sortino ratio',
            risk.annualizedSortinoRatio === null
                ? 'Unavailable (no target return, no observations, or no downside deviation)'
                : formatRatio(risk.annualizedSortinoRatio),
        ],
        ['Negative periods', String(risk.negativePeriodCount)],
    ];
    const benchmarkSection =
        report.benchmark === null
            ? `<p class="empty-state">${escapeHtml(report.benchmarkUnavailableReason ?? 'No benchmark comparison was included.')}</p>`
            : `<table>
                <caption>Comparison against ${escapeHtml(report.benchmark.benchmarkName)} over the same ${String(report.benchmark.observationCount)} period(s). Alpha is the arithmetic difference of compounded returns, not a regression alpha.</caption>
                <tbody>
                    <tr><th scope="row">Portfolio cumulative return</th><td class="numeric">${report.benchmark.portfolioCumulativeReturn === null ? 'Unavailable' : escapeHtml(formatRate(report.benchmark.portfolioCumulativeReturn))}</td></tr>
                    <tr><th scope="row">Benchmark cumulative return</th><td class="numeric">${report.benchmark.benchmarkCumulativeReturn === null ? 'Unavailable' : escapeHtml(formatRate(report.benchmark.benchmarkCumulativeReturn))}</td></tr>
                    <tr><th scope="row">Alpha vs benchmark</th><td class="numeric">${report.benchmark.alphaVsBenchmark === null ? 'Unavailable' : escapeHtml(formatRate(report.benchmark.alphaVsBenchmark))}</td></tr>
                    <tr><th scope="row">Annualised mean active return</th><td class="numeric">${report.benchmark.meanActiveReturnAnnualised === null ? 'Unavailable' : escapeHtml(formatRate(report.benchmark.meanActiveReturnAnnualised))}</td></tr>
                    <tr><th scope="row">Tracking error (annualised)</th><td class="numeric">${report.benchmark.trackingErrorAnnualised === null ? 'Unavailable' : escapeHtml(formatRate(report.benchmark.trackingErrorAnnualised))}</td></tr>
                    <tr><th scope="row">Information ratio</th><td class="numeric">${report.benchmark.informationRatio === null ? 'Unavailable' : escapeHtml(formatRatio(report.benchmark.informationRatio))}</td></tr>
                </tbody>
            </table>`;
    const allocationRows =
        report.allocations.length === 0
            ? '<p class="empty-state">No asset positions were selected for allocation.</p>'
            : `<table>
                <caption>Asset allocation by category</caption>
                <thead><tr><th scope="col">Category</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Allocation</th></tr></thead>
                <tbody>
                    ${report.allocations
                        .map(
                            (allocation) => `<tr>
                        <th scope="row">${escapeHtml(allocation.category)}</th>
                        <td class="numeric">${escapeHtml(formatMoney(allocation.value, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatPercentage(allocation.weight))}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;
    const goalsSection =
        report.goals === null
            ? '<p class="empty-state">Goal tracking was not included in this report.</p>'
            : report.goals.length === 0
              ? '<p class="empty-state">No goals were supplied.</p>'
              : `<table>
                <caption>Goal progress at the report date; progress is current amount divided by target amount.</caption>
                <thead><tr><th scope="col">Goal</th><th scope="col" class="numeric">Target</th><th scope="col" class="numeric">Current</th><th scope="col" class="numeric">Remaining</th><th scope="col" class="numeric">Progress</th><th scope="col" class="numeric">Days to target</th><th scope="col">Status</th></tr></thead>
                <tbody>
                    ${report.goals
                        .map(
                            (goal) => `<tr>
                        <th scope="row">${escapeHtml(goal.goalName)}</th>
                        <td class="numeric">${escapeHtml(formatMoney(goal.targetAmount, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(goal.currentAmount, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(goal.remainingAmount, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatPercentagePoints(goal.progressPercentage))}</td>
                        <td class="numeric">${String(goal.daysUntilTarget)}</td>
                        <td>${escapeHtml(goal.targetReached ? 'Reached' : goal.overdue ? 'Overdue' : 'In progress')}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;
    const cashFlowSection =
        report.cashFlow === null
            ? '<p class="empty-state">Savings-rate analysis was not included in this report.</p>'
            : `<table>
                <caption>Cash flow over the supplied transactions; savings rate is (income − expenses) / income.</caption>
                <tbody>
                    <tr><th scope="row">Transactions</th><td class="numeric">${String(report.cashFlow.transactionCount)}</td></tr>
                    <tr><th scope="row">Total income</th><td class="numeric">${escapeHtml(formatMoney(report.cashFlow.totalIncome, report.currency))}</td></tr>
                    <tr><th scope="row">Total expenses</th><td class="numeric">${escapeHtml(formatMoney(report.cashFlow.totalExpenses, report.currency))}</td></tr>
                    <tr><th scope="row">Net cash flow</th><td class="numeric">${escapeHtml(formatMoney(report.cashFlow.netCashFlow, report.currency))}</td></tr>
                    <tr><th scope="row">Savings rate</th><td class="numeric">${report.cashFlow.savingsRate === null ? 'Unavailable (zero income)' : escapeHtml(formatPercentagePoints(report.cashFlow.savingsRate))}</td></tr>
                </tbody>
            </table>`;
    const fireSection =
        report.fireScenarios === null && report.requiredFireContribution === null
            ? '<p class="empty-state">FIRE projections were not included in this report.</p>'
            : `${
                  report.fireScenarios === null || report.fireScenarios.length === 0
                      ? ''
                      : `<table>
                <caption>Deterministic FIRE scenarios. Assumed returns are assumptions, not actual investment performance; hypothetical results are not guaranteed returns.</caption>
                <thead><tr><th scope="col">Scenario</th><th scope="col" class="numeric">Assumed return</th><th scope="col" class="numeric">Assumed inflation</th><th scope="col" class="numeric">Withdrawal rate</th><th scope="col" class="numeric">Years</th><th scope="col" class="numeric">Projected portfolio</th><th scope="col" class="numeric">Target corpus</th><th scope="col" class="numeric">Surplus / shortfall</th><th scope="col">On track</th></tr></thead>
                <tbody>
                    ${report.fireScenarios
                        .map(
                            (scenario) => `<tr>
                        <th scope="row">${escapeHtml(scenario.name)}</th>
                        <td class="numeric">${escapeHtml(formatRate(scenario.assumedAnnualReturn))}</td>
                        <td class="numeric">${escapeHtml(formatRate(scenario.assumedAnnualInflationRate))}</td>
                        <td class="numeric">${escapeHtml(formatRate(scenario.withdrawalRate))}</td>
                        <td class="numeric">${String(scenario.yearsToRetirement)}</td>
                        <td class="numeric">${escapeHtml(formatMoney(scenario.projectedPortfolioAtRetirement, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(scenario.targetCorpusAtRetirement, report.currency))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(scenario.surplusOrShortfall, report.currency))}</td>
                        <td>${scenario.isOnTrack ? 'Yes' : 'No'}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`
              }
            ${
                report.requiredFireContribution === null
                    ? ''
                    : `<p>Required constant annual contribution under the stated assumptions (${escapeHtml(formatRate(report.requiredFireContribution.assumedAnnualReturn))} return, ${escapeHtml(formatRate(report.requiredFireContribution.assumedAnnualInflationRate))} inflation, ${String(report.requiredFireContribution.yearsToRetirement)} years): <strong>${escapeHtml(formatMoney(report.requiredFireContribution.requiredAnnualContribution, report.currency))}</strong> per year. Projected portfolio ${escapeHtml(formatMoney(report.requiredFireContribution.projectedPortfolioAtRetirement, report.currency))} against a target corpus of ${escapeHtml(formatMoney(report.requiredFireContribution.targetCorpusAtRetirement, report.currency))} (${report.requiredFireContribution.isOnTrack ? 'on track' : 'shortfall'} under those assumptions).</p>`
            }`;
    const backtestingSection =
        report.backtesting === null
            ? '<p class="empty-state">Backtesting evidence was not included in this report.</p>'
            : `<p>Walk-forward evaluation <strong>${escapeHtml(report.backtesting.evaluationId)}</strong>: ${String(report.backtesting.parameterSetIds.length)} parameter set(s), ${String(report.backtesting.inSampleWindowCount)} in-sample window(s), ${String(report.backtesting.outOfSampleWindowCount)} out-of-sample window(s).</p>
            ${
                report.backtesting.outOfSample.length === 0
                    ? ''
                    : `<table>
                    <caption>Out-of-sample means per parameter set (arithmetic means of per-window metrics, not a compounded portfolio return).</caption>
                    <thead><tr><th scope="col">Parameter set</th><th scope="col" class="numeric">Mean total return</th><th scope="col" class="numeric">Mean max drawdown</th></tr></thead>
                    <tbody>
                        ${report.backtesting.outOfSample
                            .map(
                                (entry) => `<tr>
                            <th scope="row">${escapeHtml(entry.parameterSetId)}</th>
                            <td class="numeric">${entry.meanTotalReturn === null ? 'Unavailable' : escapeHtml(formatRate(entry.meanTotalReturn))}</td>
                            <td class="numeric">${entry.meanMaxDrawdown === null ? 'Unavailable' : escapeHtml(formatRate(entry.meanMaxDrawdown))}</td>
                        </tr>`,
                            )
                            .join('')}
                    </tbody>
                </table>`
            }
            ${report.backtesting.stabilityStatement === null ? '' : `<p>${escapeHtml(report.backtesting.stabilityStatement)}</p>`}
            ${report.backtesting.rankingStatement === null ? '' : `<p>${escapeHtml(report.backtesting.rankingStatement)}</p>`}`;
    const assumptionsList = report.assumptionsAndLimitations
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join('');

    const rows = (entries: ReadonlyArray<readonly [string, string]>): string =>
        entries
            .map(
                ([label, value]) =>
                    `<tr><th scope="row">${escapeHtml(label)}</th><td class="numeric">${escapeHtml(value)}</td></tr>`,
            )
            .join('');

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Decision Support — ${escapeHtml(report.portfolioName)}</title>
    <style>
        :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
        main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
        header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
        .eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); overflow-wrap: anywhere; }
        h2 { margin-top: 0; font-size: 1.25rem; }
        .metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
        .metric { border: 1px solid #e4e9ef; border-radius: 8px; padding: 1rem; min-width: 0; }
        .metric-label { display: block; color: #526579; font-size: .85rem; }
        .metric-value { display: block; margin-top: .35rem; font-size: clamp(1.15rem, 2.8vw, 1.55rem); font-weight: 700; overflow-wrap: anywhere; }
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p, section p { margin: .25rem 0; }
        ul { margin: .5rem 0; padding-left: 1.25rem; }
        li { margin-bottom: .5rem; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Decision Support</p>
            <h1 id="report-title">${escapeHtml(report.portfolioName)}</h1>
            <div class="metadata">
                <span>As of <time datetime="${escapeHtml(report.asOfDate)}">${escapeHtml(formatDate(report.asOfDate))}</time></span>
                <span>Currency: ${escapeHtml(report.currency)}</span>
            </div>
        </header>
        <section aria-labelledby="net-worth-heading">
            <h2 id="net-worth-heading">Net worth summary</h2>
            <div class="metrics">
                <div class="metric"><span class="metric-label">Total assets</span><span class="metric-value">${escapeHtml(formatMoney(report.totalAssets, report.currency))}</span></div>
                <div class="metric"><span class="metric-label">Total liabilities</span><span class="metric-value">${escapeHtml(formatMoney(report.totalLiabilities, report.currency))}</span></div>
                <div class="metric"><span class="metric-label">Net worth</span><span class="metric-value">${escapeHtml(formatMoney(report.netWorth, report.currency))}</span></div>
            </div>
        </section>
        <section aria-labelledby="performance-heading">
            <h2 id="performance-heading">Actual investment performance</h2>
            <table>
                <caption>Historical performance from the supplied cash flows and valuations. XIRR is money-weighted; absolute and annualised return compare two valuations only and ignore interim cash flows.</caption>
                <tbody>${rows(performanceRows)}</tbody>
            </table>
        </section>
        <section aria-labelledby="risk-heading">
            <h2 id="risk-heading">Volatility, drawdown and risk</h2>
            <table>
                <caption>Descriptive risk figures for the supplied period returns; they describe past variability, not future risk.</caption>
                <tbody>${rows(riskRows)}</tbody>
            </table>
        </section>
        <section aria-labelledby="benchmark-heading">
            <h2 id="benchmark-heading">Benchmark comparison</h2>
            ${benchmarkSection}
        </section>
        <section aria-labelledby="allocation-heading">
            <h2 id="allocation-heading">Asset allocation and concentration</h2>
            ${allocationRows}
            <table>
                <caption>Concentration reflects supplied allocation categories only; it is not a correlation-aware risk or diversification score.</caption>
                <tbody>
                    <tr><th scope="row">Categories</th><td class="numeric">${String(report.diversification.categoryCount)}</td></tr>
                    <tr><th scope="row">Concentration index (HHI)</th><td class="numeric">${report.diversification.concentrationIndex === null ? 'Unavailable' : escapeHtml(formatRatio(report.diversification.concentrationIndex))}</td></tr>
                    <tr><th scope="row">Effective category count</th><td class="numeric">${report.diversification.effectiveCategoryCount === null ? 'Unavailable' : escapeHtml(formatRatio(report.diversification.effectiveCategoryCount))}</td></tr>
                    <tr><th scope="row">Largest category share</th><td class="numeric">${report.diversification.largestCategoryShare === null ? 'Unavailable' : escapeHtml(formatPercentage(report.diversification.largestCategoryShare))}</td></tr>
                </tbody>
            </table>
        </section>
        <section aria-labelledby="goals-heading">
            <h2 id="goals-heading">Goal tracking</h2>
            ${goalsSection}
        </section>
        <section aria-labelledby="cashflow-heading">
            <h2 id="cashflow-heading">Cash flow and savings rate</h2>
            ${cashFlowSection}
        </section>
        <section aria-labelledby="fire-heading">
            <h2 id="fire-heading">FIRE projections under different assumptions</h2>
            <p><strong>Assumed returns are not actual investment performance.</strong> These are hypothetical scenarios; they are not guaranteed returns.</p>
            ${fireSection}
        </section>
        <section aria-labelledby="backtesting-heading">
            <h2 id="backtesting-heading">Backtesting evidence</h2>
            ${backtestingSection}
        </section>
        <section aria-labelledby="assumptions-heading">
            <h2 id="assumptions-heading">Assumptions and limitations</h2>
            <ul>${assumptionsList}</ul>
        </section>
        <footer>
            <p>Generated <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(formatTimestamp(report.generatedAt))}</time> (UTC).</p>
            <p>Informational summary based on the supplied records and their stated assumptions. Not investment, tax, or legal advice.</p>
        </footer>
    </main>
</body>
</html>`;
}

function validateDecisionSupportReport(value: unknown): void {
    if (value === null || typeof value !== 'object') {
        throw new RangeError('Decision-support report must be an object.');
    }
    const report = value as DecisionSupportReportData;
    if (report.schemaVersion !== 1) {
        throw new RangeError('Unsupported decision-support report schema version.');
    }
    if (
        typeof report.portfolioId !== 'string' ||
        typeof report.portfolioName !== 'string' ||
        report.portfolioId.trim().length === 0 ||
        report.portfolioName.trim().length === 0
    ) {
        throw new RangeError('Decision-support report requires a portfolio ID and name.');
    }
    if (typeof report.currency !== 'string' || !/^[A-Z]{3}$/.test(report.currency)) {
        throw new RangeError(
            'Decision-support report currency must be a three-letter uppercase code.',
        );
    }
    assertValidDateString('asOfDate', report.asOfDate);
    assertValidDateString('generatedAt', report.generatedAt);
    if (
        typeof report.totalAssets !== 'number' ||
        typeof report.totalLiabilities !== 'number' ||
        typeof report.netWorth !== 'number' ||
        ![report.totalAssets, report.totalLiabilities, report.netWorth].every(Number.isFinite) ||
        report.totalAssets < 0 ||
        report.totalLiabilities < 0
    ) {
        throw new RangeError(
            'Decision-support report totals must be finite; assets and liabilities cannot be negative.',
        );
    }
    if (report.netWorth !== report.totalAssets - report.totalLiabilities) {
        throw new RangeError(
            'Decision-support report net worth must equal total assets minus total liabilities.',
        );
    }
    const performanceValue: unknown = report.performance;
    if (performanceValue === null || typeof performanceValue !== 'object') {
        throw new RangeError('Decision-support report performance must be an object.');
    }
    const performance = performanceValue as DecisionSupportReportData['performance'];
    if (
        !Number.isFinite(performance.annualizedMoneyWeightedReturn) ||
        !Number.isFinite(performance.netGain) ||
        !Number.isFinite(performance.grossContributions) ||
        !Number.isFinite(performance.grossProceeds)
    ) {
        throw new RangeError(
            'Decision-support report performance must carry finite money-weighted figures.',
        );
    }
    if (
        (performance.absoluteReturn === null) ===
            (performance.absoluteReturnUnavailableReason === null) ||
        (performance.annualizedReturn === null) ===
            (performance.annualizedReturnUnavailableReason === null)
    ) {
        throw new RangeError(
            'Decision-support report absolute/annualised return must pair each value with its unavailability reason.',
        );
    }
    // Array.isArray narrows a typed array to any[], so the check runs
    // against an unknown-typed copy and the typed original is used for
    // the totals below.
    const allocationsValue: unknown = report.allocations;
    if (
        !Array.isArray(allocationsValue) ||
        !allocationsValue.every(isValidDecisionSupportReportAllocation)
    ) {
        throw new RangeError('Decision-support report allocations contain invalid values.');
    }
    const allocationValueTotal = report.allocations.reduce(
        (total, allocation) => total + allocation.value,
        0,
    );
    if (report.allocations.length === 0) {
        if (report.totalAssets !== 0) {
            throw new RangeError(
                'Decision-support report allocation values must equal total assets.',
            );
        }
    } else {
        const valueTolerance =
            Math.max(Math.abs(report.totalAssets), Math.abs(allocationValueTotal)) *
            Number.EPSILON *
            report.allocations.length *
            8;
        if (Math.abs(allocationValueTotal - report.totalAssets) > valueTolerance) {
            throw new RangeError(
                'Decision-support report allocation values must equal total assets.',
            );
        }
        const weightTotal = report.allocations.reduce(
            (total, allocation) => total + allocation.weight,
            0,
        );
        if (Math.abs(weightTotal - 1) > Number.EPSILON * report.allocations.length * 8) {
            throw new RangeError('Decision-support report allocation weights must sum to 1.');
        }
    }
    if (
        !Array.isArray(report.assumptionsAndLimitations) ||
        report.assumptionsAndLimitations.length === 0 ||
        report.assumptionsAndLimitations.some(
            (item) => typeof item !== 'string' || item.trim().length === 0,
        )
    ) {
        throw new RangeError(
            'Decision-support report requires a non-empty assumptions and limitations list.',
        );
    }
    // Every rendered section is re-validated and, where an identity
    // exists, recomputed: a deserialized or tampered report must fail
    // closed rather than render NaN, stale or contradictory figures.
    const close = (actual: number, expected: number): boolean =>
        Number.isFinite(actual) &&
        Math.abs(actual - expected) <= Number.EPSILON * Math.max(1, Math.abs(expected)) * 16;
    const finiteOrNull = (value: unknown): value is number | null =>
        value === null || (typeof value === 'number' && Number.isFinite(value));

    if (
        !Number.isInteger(performance.cashFlowCount) ||
        performance.cashFlowCount < 0 ||
        typeof performance.startDate !== 'string' ||
        typeof performance.endDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(performance.startDate) ||
        !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(performance.endDate) ||
        Number.isNaN(Date.parse(performance.startDate)) ||
        Number.isNaN(Date.parse(performance.endDate)) ||
        performance.startDate > performance.endDate ||
        performance.grossContributions < 0 ||
        performance.grossProceeds < 0 ||
        !Number.isFinite(performance.netReturnOnContributionsPercentage) ||
        !finiteOrNull(performance.absoluteReturn) ||
        !finiteOrNull(performance.annualizedReturn) ||
        !finiteOrNull(performance.valuationElapsedYears) ||
        (performance.valuationElapsedYears !== null && performance.valuationElapsedYears < 0)
    ) {
        throw new RangeError('Decision-support report performance figures are invalid.');
    }
    if (!close(performance.netGain, performance.grossProceeds - performance.grossContributions)) {
        throw new RangeError(
            'Decision-support report performance net gain does not reconcile to gross proceeds minus gross contributions.',
        );
    }
    if (
        performance.grossContributions > 0 &&
        !close(
            performance.netReturnOnContributionsPercentage,
            (performance.netGain / performance.grossContributions) * 100,
        )
    ) {
        throw new RangeError(
            'Decision-support report net return on contributions does not reconcile to net gain divided by gross contributions.',
        );
    }

    const riskValue: unknown = report.risk;
    if (riskValue === null || typeof riskValue !== 'object') {
        throw new RangeError('Decision-support report risk must be an object.');
    }
    const risk = report.risk;
    if (
        !Number.isInteger(risk.observationCount) ||
        risk.observationCount < 0 ||
        !Number.isInteger(risk.negativePeriodCount) ||
        risk.negativePeriodCount < 0 ||
        risk.negativePeriodCount > risk.observationCount ||
        !finiteOrNull(risk.cumulativeReturn) ||
        !finiteOrNull(risk.annualizedVolatility) ||
        !finiteOrNull(risk.maximumDrawdown) ||
        !finiteOrNull(risk.worstPeriodReturn) ||
        !finiteOrNull(risk.annualizedSharpeRatio) ||
        !finiteOrNull(risk.annualizedSortinoRatio) ||
        (risk.cumulativeReturn !== null && risk.cumulativeReturn < -1) ||
        (risk.annualizedVolatility !== null && risk.annualizedVolatility < 0) ||
        (risk.maximumDrawdown !== null && (risk.maximumDrawdown < 0 || risk.maximumDrawdown > 1)) ||
        (risk.worstPeriodReturn !== null && risk.worstPeriodReturn < -1) ||
        (risk.observationCount === 0 &&
            (risk.cumulativeReturn !== null ||
                risk.annualizedVolatility !== null ||
                risk.maximumDrawdown !== null ||
                risk.worstPeriodReturn !== null ||
                risk.annualizedSharpeRatio !== null ||
                risk.annualizedSortinoRatio !== null)) ||
        (risk.observationCount > 0 &&
            (risk.cumulativeReturn === null ||
                risk.maximumDrawdown === null ||
                risk.worstPeriodReturn === null)) ||
        (risk.observationCount < 2 &&
            (risk.annualizedVolatility !== null || risk.annualizedSharpeRatio !== null))
    ) {
        throw new RangeError(
            'Decision-support report risk figures are invalid or inconsistent with the observation count; unavailable risk metrics must stay unavailable.',
        );
    }

    if (report.benchmark === null) {
        if (
            report.benchmarkUnavailableReason !== null &&
            (typeof report.benchmarkUnavailableReason !== 'string' ||
                report.benchmarkUnavailableReason.trim() === '')
        ) {
            throw new RangeError(
                'Decision-support report benchmark unavailable reason must be non-empty when present.',
            );
        }
    } else {
        const benchmark = report.benchmark;
        if (
            typeof benchmark.benchmarkName !== 'string' ||
            benchmark.benchmarkName.trim() === '' ||
            !Number.isInteger(benchmark.observationCount) ||
            benchmark.observationCount < 0 ||
            !finiteOrNull(benchmark.portfolioCumulativeReturn) ||
            !finiteOrNull(benchmark.benchmarkCumulativeReturn) ||
            !finiteOrNull(benchmark.alphaVsBenchmark) ||
            !finiteOrNull(benchmark.meanActiveReturnAnnualised) ||
            !finiteOrNull(benchmark.trackingErrorAnnualised) ||
            !finiteOrNull(benchmark.informationRatio) ||
            (benchmark.trackingErrorAnnualised !== null && benchmark.trackingErrorAnnualised < 0)
        ) {
            throw new RangeError('Decision-support report benchmark figures are invalid.');
        }
        if (benchmark.observationCount === 0) {
            if (
                benchmark.portfolioCumulativeReturn !== null ||
                benchmark.benchmarkCumulativeReturn !== null ||
                benchmark.alphaVsBenchmark !== null ||
                benchmark.meanActiveReturnAnnualised !== null ||
                benchmark.trackingErrorAnnualised !== null ||
                benchmark.informationRatio !== null
            ) {
                throw new RangeError(
                    'Decision-support report benchmark with no observations must report every figure unavailable.',
                );
            }
        } else {
            if (
                benchmark.portfolioCumulativeReturn === null ||
                benchmark.benchmarkCumulativeReturn === null ||
                benchmark.alphaVsBenchmark === null ||
                !close(
                    benchmark.alphaVsBenchmark,
                    benchmark.portfolioCumulativeReturn - benchmark.benchmarkCumulativeReturn,
                )
            ) {
                throw new RangeError(
                    'Decision-support report benchmark alpha does not reconcile to portfolio minus benchmark cumulative return.',
                );
            }
            if (benchmark.observationCount < 2) {
                if (
                    benchmark.meanActiveReturnAnnualised !== null ||
                    benchmark.trackingErrorAnnualised !== null ||
                    benchmark.informationRatio !== null
                ) {
                    throw new RangeError(
                        'Decision-support report benchmark annualised figures must stay unavailable with fewer than two observations.',
                    );
                }
            } else if (
                benchmark.meanActiveReturnAnnualised === null ||
                benchmark.trackingErrorAnnualised === null ||
                (benchmark.trackingErrorAnnualised === 0) !==
                    (benchmark.informationRatio === null) ||
                (benchmark.informationRatio !== null &&
                    benchmark.trackingErrorAnnualised !== 0 &&
                    !close(
                        benchmark.informationRatio,
                        benchmark.meanActiveReturnAnnualised / benchmark.trackingErrorAnnualised,
                    ))
            ) {
                throw new RangeError(
                    'Decision-support report benchmark information ratio does not reconcile to mean active return divided by tracking error.',
                );
            }
        }
    }

    // Ratios, allocation weights and concentration recomputed.
    const divideOrNull = (numerator: number, denominator: number): number | null =>
        denominator === 0 ? null : numerator / denominator;
    const expectedRatios = {
        liabilitiesToAssets: divideOrNull(report.totalLiabilities, report.totalAssets),
        netWorthToAssets: divideOrNull(report.netWorth, report.totalAssets),
        assetsToLiabilities: divideOrNull(report.totalAssets, report.totalLiabilities),
    };
    const financialRatiosValue: unknown = report.financialRatios;
    const diversificationValue: unknown = report.diversification;
    if (
        financialRatiosValue === null ||
        typeof financialRatiosValue !== 'object' ||
        diversificationValue === null ||
        typeof diversificationValue !== 'object'
    ) {
        throw new RangeError(
            'Decision-support report financial ratios and diversification must be objects.',
        );
    }
    for (const key of ['liabilitiesToAssets', 'netWorthToAssets', 'assetsToLiabilities'] as const) {
        const actual = report.financialRatios[key];
        const expected = expectedRatios[key];
        if (
            !finiteOrNull(actual) ||
            (actual === null) !== (expected === null) ||
            (actual !== null && expected !== null && !close(actual, expected))
        ) {
            throw new RangeError(
                'Decision-support report financial ratios do not reconcile to total assets, total liabilities and net worth.',
            );
        }
    }
    const seenCategories = new Set<string>();
    for (const allocation of report.allocations) {
        const category = allocation.category.trim();
        if (seenCategories.has(category)) {
            throw new RangeError(
                `Decision-support report allocations contain a duplicate category "${category}"; categories must be unique.`,
            );
        }
        seenCategories.add(category);
    }
    const diversification = report.diversification;
    if (diversification.categoryCount !== report.allocations.length) {
        throw new RangeError(
            'Decision-support report diversification categoryCount does not match its allocations.',
        );
    }
    if (report.allocations.length === 0) {
        if (
            diversification.concentrationIndex !== null ||
            diversification.effectiveCategoryCount !== null ||
            diversification.largestCategoryShare !== null
        ) {
            throw new RangeError(
                'Decision-support report empty allocations must have unavailable concentration metrics.',
            );
        }
    } else {
        const weightTolerance = Number.EPSILON * Math.max(8, report.allocations.length * 4);
        let concentrationIndex = 0;
        let largestCategoryShare = 0;
        for (const allocation of report.allocations) {
            const expectedWeight =
                report.totalAssets === 0 ? 0 : allocation.value / report.totalAssets;
            if (Math.abs(allocation.weight - expectedWeight) > weightTolerance) {
                throw new RangeError(
                    'Decision-support report allocation weights do not reconcile to allocation values divided by total assets.',
                );
            }
            concentrationIndex += allocation.weight * allocation.weight;
            largestCategoryShare = Math.max(largestCategoryShare, allocation.weight);
        }
        if (
            diversification.concentrationIndex === null ||
            !close(diversification.concentrationIndex, concentrationIndex) ||
            diversification.effectiveCategoryCount === null ||
            !close(diversification.effectiveCategoryCount, 1 / concentrationIndex) ||
            diversification.largestCategoryShare === null ||
            !close(diversification.largestCategoryShare, largestCategoryShare)
        ) {
            throw new RangeError(
                'Decision-support report diversification concentration metrics do not reconcile to its allocation weights.',
            );
        }
    }

    if (report.goals !== null) {
        const goalsValue: unknown = report.goals;
        if (!Array.isArray(goalsValue)) {
            throw new RangeError('Decision-support report goals must be a list or null.');
        }
        const seenGoalIds = new Set<string>();
        for (const goal of report.goals) {
            if (
                typeof goal.goalId !== 'string' ||
                goal.goalId.trim() === '' ||
                seenGoalIds.has(goal.goalId) ||
                typeof goal.goalName !== 'string' ||
                goal.goalName.trim() === '' ||
                !Number.isFinite(goal.targetAmount) ||
                goal.targetAmount <= 0 ||
                !Number.isFinite(goal.currentAmount) ||
                goal.currentAmount < 0 ||
                !Number.isFinite(goal.remainingAmount) ||
                !Number.isFinite(goal.progressPercentage) ||
                !Number.isInteger(goal.daysUntilTarget) ||
                typeof goal.targetReached !== 'boolean' ||
                typeof goal.overdue !== 'boolean' ||
                !close(goal.remainingAmount, Math.max(0, goal.targetAmount - goal.currentAmount)) ||
                !close(goal.progressPercentage, (goal.currentAmount / goal.targetAmount) * 100) ||
                goal.targetReached !== goal.currentAmount >= goal.targetAmount ||
                goal.overdue !== (goal.daysUntilTarget < 0 && !goal.targetReached)
            ) {
                throw new RangeError(
                    'Decision-support report goal figures do not reconcile to target and current amounts.',
                );
            }
            seenGoalIds.add(goal.goalId);
        }
    }

    if (report.cashFlow !== null) {
        const cashFlow = report.cashFlow;
        if (
            !Number.isInteger(cashFlow.transactionCount) ||
            cashFlow.transactionCount < 0 ||
            !Number.isFinite(cashFlow.totalIncome) ||
            cashFlow.totalIncome < 0 ||
            !Number.isFinite(cashFlow.totalExpenses) ||
            cashFlow.totalExpenses < 0 ||
            !Number.isFinite(cashFlow.netCashFlow) ||
            !finiteOrNull(cashFlow.savingsRate) ||
            !close(cashFlow.netCashFlow, cashFlow.totalIncome - cashFlow.totalExpenses) ||
            (cashFlow.totalIncome === 0) !== (cashFlow.savingsRate === null) ||
            (cashFlow.savingsRate !== null &&
                !close(
                    cashFlow.savingsRate,
                    ((cashFlow.totalIncome - cashFlow.totalExpenses) / cashFlow.totalIncome) * 100,
                ))
        ) {
            throw new RangeError(
                'Decision-support report cash-flow and savings-rate figures do not reconcile to income and expenses.',
            );
        }
    }

    if (report.fireScenarios !== null) {
        const fireScenariosValue: unknown = report.fireScenarios;
        if (!Array.isArray(fireScenariosValue)) {
            throw new RangeError('Decision-support report FIRE scenarios must be a list or null.');
        }
        const seenIds = new Set<string>();
        for (const scenario of report.fireScenarios) {
            if (seenIds.has(scenario.id)) {
                throw new RangeError(`Duplicate FIRE scenario id: ${scenario.id}.`);
            }
            seenIds.add(scenario.id);
            if (
                typeof scenario.id !== 'string' ||
                scenario.id.trim() === '' ||
                typeof scenario.name !== 'string' ||
                scenario.name.trim() === '' ||
                !Number.isFinite(scenario.assumedAnnualReturn) ||
                scenario.assumedAnnualReturn <= -1 ||
                !Number.isFinite(scenario.assumedAnnualInflationRate) ||
                scenario.assumedAnnualInflationRate < 0 ||
                !Number.isFinite(scenario.withdrawalRate) ||
                scenario.withdrawalRate <= 0 ||
                scenario.withdrawalRate > 1 ||
                !Number.isInteger(scenario.yearsToRetirement) ||
                scenario.yearsToRetirement < 0 ||
                !Number.isFinite(scenario.projectedPortfolioAtRetirement) ||
                scenario.projectedPortfolioAtRetirement < 0 ||
                !Number.isFinite(scenario.projectedAnnualRetirementSpending) ||
                scenario.projectedAnnualRetirementSpending < 0 ||
                !Number.isFinite(scenario.targetCorpusAtRetirement) ||
                scenario.targetCorpusAtRetirement < 0 ||
                !Number.isFinite(scenario.surplusOrShortfall) ||
                typeof scenario.isOnTrack !== 'boolean' ||
                !close(
                    scenario.surplusOrShortfall,
                    scenario.projectedPortfolioAtRetirement - scenario.targetCorpusAtRetirement,
                ) ||
                scenario.isOnTrack !== scenario.surplusOrShortfall >= 0
            ) {
                throw new RangeError(
                    'Decision-support report FIRE scenario figures do not reconcile to projected portfolio minus target corpus.',
                );
            }
        }
    }
    if (report.requiredFireContribution !== null) {
        const required = report.requiredFireContribution;
        if (
            !Number.isFinite(required.requiredAnnualContribution) ||
            required.requiredAnnualContribution < 0 ||
            !Number.isFinite(required.projectedPortfolioAtRetirement) ||
            required.projectedPortfolioAtRetirement < 0 ||
            !Number.isFinite(required.targetCorpusAtRetirement) ||
            required.targetCorpusAtRetirement < 0 ||
            !Number.isFinite(required.surplusOrShortfall) ||
            typeof required.isOnTrack !== 'boolean' ||
            !Number.isFinite(required.assumedAnnualReturn) ||
            required.assumedAnnualReturn <= -1 ||
            !Number.isFinite(required.assumedAnnualInflationRate) ||
            required.assumedAnnualInflationRate < 0 ||
            !Number.isInteger(required.yearsToRetirement) ||
            required.yearsToRetirement < 0 ||
            !close(
                required.surplusOrShortfall,
                required.projectedPortfolioAtRetirement - required.targetCorpusAtRetirement,
            ) ||
            required.isOnTrack !== required.surplusOrShortfall >= 0
        ) {
            throw new RangeError(
                'Decision-support report required FIRE contribution figures do not reconcile to projected portfolio minus target corpus.',
            );
        }
    }
    if (report.backtesting !== null) {
        const backtesting = report.backtesting;
        const parameterSetIdsValue: unknown = backtesting.parameterSetIds;
        const outOfSampleValue: unknown = backtesting.outOfSample;
        if (
            typeof backtesting.evaluationId !== 'string' ||
            backtesting.evaluationId.trim() === '' ||
            !Array.isArray(parameterSetIdsValue) ||
            backtesting.parameterSetIds.length === 0 ||
            backtesting.parameterSetIds.some((id) => typeof id !== 'string' || id.trim() === '') ||
            new Set(backtesting.parameterSetIds).size !== backtesting.parameterSetIds.length ||
            !Number.isInteger(backtesting.inSampleWindowCount) ||
            backtesting.inSampleWindowCount < 0 ||
            !Number.isInteger(backtesting.outOfSampleWindowCount) ||
            backtesting.outOfSampleWindowCount < 0 ||
            !Array.isArray(outOfSampleValue) ||
            (backtesting.stabilityStatement !== null &&
                (typeof backtesting.stabilityStatement !== 'string' ||
                    backtesting.stabilityStatement.trim() === '')) ||
            (backtesting.rankingStatement !== null &&
                (typeof backtesting.rankingStatement !== 'string' ||
                    backtesting.rankingStatement.trim() === ''))
        ) {
            throw new RangeError('Decision-support report backtesting summary is invalid.');
        }
        const known = new Set(backtesting.parameterSetIds);
        const seenEntries = new Set<string>();
        for (const entry of backtesting.outOfSample) {
            if (!known.has(entry.parameterSetId)) {
                throw new RangeError(
                    `Backtesting summary references unknown parameter set ${entry.parameterSetId}.`,
                );
            }
            if (
                seenEntries.has(entry.parameterSetId) ||
                !finiteOrNull(entry.meanTotalReturn) ||
                !finiteOrNull(entry.meanMaxDrawdown)
            ) {
                throw new RangeError(
                    'Decision-support report backtesting out-of-sample entries must be unique per parameter set with finite or unavailable means.',
                );
            }
            seenEntries.add(entry.parameterSetId);
        }
    }
}

function isValidDecisionSupportReportAllocation(value: unknown): value is {
    readonly category: string;
    readonly value: number;
    readonly weight: number;
} {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const allocation = value as Record<string, unknown>;
    return (
        typeof allocation['category'] === 'string' &&
        allocation['category'].trim().length > 0 &&
        typeof allocation['value'] === 'number' &&
        Number.isFinite(allocation['value']) &&
        allocation['value'] >= 0 &&
        typeof allocation['weight'] === 'number' &&
        Number.isFinite(allocation['weight']) &&
        allocation['weight'] >= 0 &&
        allocation['weight'] <= 1
    );
}

function compareAllocationCategory(
    left: { readonly category: string },
    right: { readonly category: string },
): number {
    return left.category < right.category ? -1 : left.category > right.category ? 1 : 0;
}

function assertValidDate(name: string, value: Date): void {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new RangeError(`${name} must be a valid Date.`);
    }
}

function assertValidDateString(name: string, value: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${name} must be a valid ISO-8601 UTC timestamp.`);
    }
    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString() !== value) {
        throw new RangeError(`${name} must be a valid ISO-8601 UTC timestamp.`);
    }
}

function formatMoney(amount: number, currency: string): string {
    return `${currency} ${new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amount)}`;
}

function formatRate(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(value);
}

function formatPercentage(weight: number): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'percent',
        maximumFractionDigits: 2,
    }).format(weight);
}

function formatPercentagePoints(value: number): string {
    return `${new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(value)}%`;
}

function formatRatio(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 4,
    }).format(value);
}

function formatDate(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function formatTimestamp(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}
