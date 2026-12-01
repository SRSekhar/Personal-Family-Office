/**
 * Financial-planning decision-support report (Mission 7, Agent 7).
 *
 * One versioned, serializable report that turns already-computed planning
 * results into the view an owner needs to judge a family plan: current
 * position, goal progress with required contributions, FIRE readiness at
 * several retirement ages, sensitivity of one goal to its assumptions,
 * emergency-reserve cover, a debt-versus-investing comparison, and a
 * narrative that explains strengths, risks, liquidity and improvement
 * areas — each statement citing the figure it rests on.
 *
 * The report assembles already-computed results; it computes no financial
 * figure itself beyond the narrative selection and the consistency checks
 * below. All monetary values are integer paise (INR). Every assumption the
 * caller used must be supplied as text, and the report always carries an
 * Assumptions & Limitations section — including the distinctions the owner
 * must not miss: projections use *assumed* returns and are hypothetical
 * scenarios, never guaranteed returns; actual historical performance is
 * separate from estimated future outcomes; and no goal-achievement
 * probability is calculated, because no validated return distribution
 * exists. The report contains no buy or sell instructions and is not
 * regulated investment advice.
 *
 * All sections except goals are optional: a section the caller did not
 * supply renders as "Not included in this report" rather than as a
 * guessed or empty value.
 */

export type FinancialPlanningGoalPriority = 'high' | 'medium' | 'low';

export interface FinancialPlanningReportGoal {
    readonly id: string;
    readonly name: string;
    readonly priority: FinancialPlanningGoalPriority;
    readonly targetAmountPaise: number;
    readonly currentAmountPaise: number;
    readonly targetDate: string;
    readonly monthlyContributionPaise: number;
    readonly requiredMonthlyContributionPaise: number;
    readonly projectedPaise: number;
    readonly shortfallPaise: number;
    readonly isOnTrack: boolean;
    /** Deterministic scenarios (not a probability) in which the goal reaches its target. */
    readonly scenariosOnTrack: number;
    readonly scenarioCount: number;
}

export interface FinancialPlanningReportFireAge {
    readonly retirementAge: number;
    readonly yearsToRetirement: number;
    readonly projectedPortfolioPaise: number;
    readonly targetCorpusPaise: number;
    readonly surplusOrShortfallPaise: number;
    readonly isOnTrack: boolean;
    readonly assumedAnnualReturn: number;
    readonly assumedAnnualInflationRate: number;
    readonly withdrawalRate: number;
}

export interface FinancialPlanningReportSensitivity {
    readonly label: string;
    readonly projectedPaise: number;
    readonly targetPaise: number;
    readonly shortfallPaise: number;
    readonly isOnTrack: boolean;
}

export interface FinancialPlanningReportReserve {
    readonly liquidCashPaise: number;
    readonly monthlyEssentialExpensesPaise: number;
    readonly targetMonths: number;
    readonly monthsCovered: number;
    readonly targetReservePaise: number;
    readonly shortfallPaise: number;
    readonly isAdequate: boolean;
}

export interface FinancialPlanningReportDebtComparison {
    readonly baselinePayments: number;
    readonly baselineTotalInterestPaise: number;
    readonly withExtraPayments: number;
    readonly withExtraTotalInterestPaise: number;
    readonly interestSavedPaise: number;
    readonly monthsSaved: number;
    readonly investedValuePaise: number;
    readonly investedContributionsPaise: number;
    readonly investedGrowthPaise: number;
    readonly investmentHorizonMonths: number;
    readonly assumedAnnualReturn: number;
}

export interface FinancialPlanningReportPosition {
    readonly netWorthPaise: number;
    readonly liquidAssetsPaise: number;
    readonly totalLiabilitiesPaise: number;
}

export interface FinancialPlanningReportInput {
    readonly currency: string;
    /** Valuation date represented by the supplied records. */
    readonly asOfDate: Date;
    /** Explicit generation timestamp so report creation remains reproducible. */
    readonly generatedAt: Date;
    readonly goals: readonly FinancialPlanningReportGoal[];
    readonly currentPosition?: FinancialPlanningReportPosition | null;
    readonly monthlyIncomePaise?: number | null;
    readonly monthlyExpensesPaise?: number | null;
    /** Savings rate as a decimal of income, or null when no income was supplied. */
    readonly savingsRate?: number | null;
    readonly fireByRetirementAge?: readonly FinancialPlanningReportFireAge[] | null;
    readonly sensitivityGoalId?: string | null;
    readonly sensitivity?: readonly FinancialPlanningReportSensitivity[] | null;
    readonly emergencyReserve?: FinancialPlanningReportReserve | null;
    readonly debtVsInvesting?: FinancialPlanningReportDebtComparison | null;
    readonly concentration?: {
        readonly largestCategory: string;
        readonly largestCategoryShare: number;
        /** Caller-supplied review threshold, as a decimal. */
        readonly threshold: number;
    } | null;
    /** Every assumption behind the supplied figures, as human-readable text. Required. */
    readonly assumptions: readonly string[];
}

export interface FinancialPlanningReportData {
    readonly schemaVersion: 1;
    readonly currency: string;
    readonly asOfDate: string;
    readonly generatedAt: string;
    readonly goals: readonly FinancialPlanningReportGoal[];
    readonly currentPosition: FinancialPlanningReportPosition | null;
    readonly monthlyIncomePaise: number | null;
    readonly monthlyExpensesPaise: number | null;
    readonly savingsRate: number | null;
    readonly fireByRetirementAge: readonly FinancialPlanningReportFireAge[] | null;
    readonly sensitivityGoalId: string | null;
    readonly sensitivity: readonly FinancialPlanningReportSensitivity[] | null;
    readonly emergencyReserve: FinancialPlanningReportReserve | null;
    readonly debtVsInvesting: FinancialPlanningReportDebtComparison | null;
    readonly concentration: {
        readonly largestCategory: string;
        readonly largestCategoryShare: number;
        readonly threshold: number;
    } | null;
    readonly narrative: {
        readonly strengths: readonly string[];
        readonly risks: readonly string[];
        readonly liquidity: readonly string[];
        readonly improvements: readonly string[];
    };
    readonly assumptionsAndLimitations: readonly string[];
}

const FIXED_LIMITATIONS: readonly string[] = [
    'Projections in this report are deterministic scenarios under the stated assumptions. They are not forecasts, guarantees, or promises of future returns.',
    'Assumed returns are not actual investment performance: actual historical performance is reported separately from estimated future outcomes.',
    'Goal achievement probability is not calculated: no validated return distribution is available, so no probability is invented. Scenario counts state how many of the evaluated deterministic scenarios reach the target.',
    'The scenarios exclude taxes, fees, investment volatility, sequence-of-returns risk, changing contributions beyond the stated growth rate, pension or benefit income, and longevity adjustments.',
    'This report contains no buy or sell instructions and is not regulated investment advice.',
];

const DEBT_LIMITATION =
    'The debt comparison excludes prepayment penalties and tax effects, and its investment leg is a hypothetical scenario under an assumed return, not a forecast.';

/**
 * Creates a versioned, serializable financial-planning report from
 * validated planning results. Dates are serialized as ISO-8601 UTC
 * timestamps. Throws (fail-closed) on currency mismatches, invalid dates,
 * duplicate goal ids, or any figure that does not reconcile with the
 * figures it was derived from.
 */
export function createFinancialPlanningReport(
    input: FinancialPlanningReportInput,
): FinancialPlanningReportData {
    if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency)) {
        throw new RangeError(
            'Financial planning report currency must be a three-letter uppercase code.',
        );
    }
    if (!(input.asOfDate instanceof Date) || !Number.isFinite(input.asOfDate.getTime())) {
        throw new RangeError('asOfDate must be a valid Date.');
    }
    if (!(input.generatedAt instanceof Date) || !Number.isFinite(input.generatedAt.getTime())) {
        throw new RangeError('generatedAt must be a valid Date.');
    }
    if (
        input.assumptions.length === 0 ||
        input.assumptions.some((item) => typeof item !== 'string' || item.trim() === '')
    ) {
        throw new RangeError('At least one assumption must be supplied as non-empty text.');
    }
    const goals = validateGoals(input.goals);
    const fireByRetirementAge = validateFireAges(input.fireByRetirementAge ?? null);
    const sensitivity = validateSensitivity(input.sensitivity ?? null);
    const emergencyReserve = validateReserve(input.emergencyReserve ?? null);
    const debtVsInvesting = validateDebtComparison(input.debtVsInvesting ?? null);
    const currentPosition = validatePosition(input.currentPosition ?? null);
    const { monthlyIncomePaise, monthlyExpensesPaise, savingsRate } = validateCashFlow(input);
    const concentration = validateConcentration(input.concentration ?? null);

    if (
        sensitivity !== null &&
        (input.sensitivityGoalId === undefined || input.sensitivityGoalId === null)
    ) {
        throw new RangeError('A sensitivity analysis must name the goal it applies to.');
    }
    if (
        sensitivity !== null &&
        input.sensitivityGoalId !== null &&
        !goals.some((goal) => goal.id === input.sensitivityGoalId)
    ) {
        throw new RangeError('Sensitivity analysis names a goal that is not in this report.');
    }

    const report: FinancialPlanningReportData = {
        schemaVersion: 1,
        currency: input.currency,
        asOfDate: input.asOfDate.toISOString(),
        generatedAt: input.generatedAt.toISOString(),
        goals,
        currentPosition,
        monthlyIncomePaise,
        monthlyExpensesPaise,
        savingsRate,
        fireByRetirementAge,
        sensitivityGoalId: sensitivity === null ? null : (input.sensitivityGoalId ?? null),
        sensitivity,
        emergencyReserve,
        debtVsInvesting,
        concentration,
        narrative: deriveNarrative({
            goals,
            fireByRetirementAge,
            sensitivity,
            emergencyReserve,
            debtVsInvesting,
            currentPosition,
            savingsRate,
            monthlyIncomePaise,
            monthlyExpensesPaise,
            concentration,
            currency: input.currency,
        }),
        assumptionsAndLimitations: [
            ...input.assumptions.map((item) => item.trim()),
            ...FIXED_LIMITATIONS,
            ...(debtVsInvesting !== null ? [DEBT_LIMITATION] : []),
        ],
    };
    validateFinancialPlanningReportData(report);
    return report;
}

/** Serializes a validated report to JSON. */
export function serializeFinancialPlanningReport(report: FinancialPlanningReportData): string {
    validateFinancialPlanningReportData(report);
    return JSON.stringify(report);
}

/** Parses and strictly validates a serialized report; tampered figures or narrative are refused. */
export function parseFinancialPlanningReport(text: string): FinancialPlanningReportData {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch {
        throw new RangeError('Financial planning report is not valid JSON.');
    }
    validateFinancialPlanningReportData(parsed);
    const report = parsed;
    const rederived = deriveNarrative({
        goals: report.goals,
        fireByRetirementAge: report.fireByRetirementAge,
        sensitivity: report.sensitivity,
        emergencyReserve: report.emergencyReserve,
        debtVsInvesting: report.debtVsInvesting,
        currentPosition: report.currentPosition,
        savingsRate: report.savingsRate,
        monthlyIncomePaise: report.monthlyIncomePaise,
        monthlyExpensesPaise: report.monthlyExpensesPaise,
        concentration: report.concentration,
        currency: report.currency,
    });
    if (JSON.stringify(rederived) !== JSON.stringify(report.narrative)) {
        throw new RangeError('Financial planning report narrative does not match its figures.');
    }
    const fixed = [
        ...FIXED_LIMITATIONS,
        ...(report.debtVsInvesting !== null ? [DEBT_LIMITATION] : []),
    ];
    if (!fixed.every((item) => report.assumptionsAndLimitations.includes(item))) {
        throw new RangeError('Financial planning report is missing required limitations.');
    }
    return report;
}

/** Renders a self-contained, script-free HTML report that can be opened offline. */
export function renderFinancialPlanningReportHtml(report: FinancialPlanningReportData): string {
    validateFinancialPlanningReportData(report);
    const money = (paise: number): string => formatMoneyPaise(paise, report.currency);
    const percent = (rate: number): string => formatPercentage(rate);

    const goalRows = report.goals
        .map(
            (goal) => `<tr>
            <th scope="row">${escapeHtml(goal.name)}<p class="assumptions">Priority: ${escapeHtml(goal.priority)} · Target date: ${escapeHtml(goal.targetDate)} · Monthly contribution: ${money(goal.monthlyContributionPaise)}</p></th>
            <td>${money(goal.targetAmountPaise)}</td>
            <td>${money(goal.currentAmountPaise)}</td>
            <td>${money(goal.projectedPaise)}</td>
            <td>${goal.shortfallPaise === 0 ? '—' : money(goal.shortfallPaise)}</td>
            <td>${money(goal.requiredMonthlyContributionPaise)}</td>
            <td>${String(goal.scenariosOnTrack)} of ${String(goal.scenarioCount)} scenarios</td>
            <td><span class="status ${goal.isOnTrack ? 'on-track' : 'shortfall'}">${goal.isOnTrack ? 'On track under assumptions' : 'Shortfall under assumptions'}</span></td>
        </tr>`,
        )
        .join('');

    const fireRows =
        report.fireByRetirementAge === null
            ? '<tr><td colspan="6">Not included in this report</td></tr>'
            : report.fireByRetirementAge
                  .map(
                      (row) => `<tr>
            <th scope="row">Age ${String(row.retirementAge)}<p class="assumptions">Assumed return: ${percent(row.assumedAnnualReturn)} · Inflation: ${percent(row.assumedAnnualInflationRate)} · Withdrawal rate: ${percent(row.withdrawalRate)}</p></th>
            <td>${String(row.yearsToRetirement)}</td>
            <td>${money(row.projectedPortfolioPaise)}</td>
            <td>${money(row.targetCorpusPaise)}</td>
            <td>${row.surplusOrShortfallPaise < 0 ? '−' : '+'}${money(Math.abs(row.surplusOrShortfallPaise))}</td>
            <td><span class="status ${row.isOnTrack ? 'on-track' : 'shortfall'}">${row.isOnTrack ? 'On track under assumptions' : 'Shortfall under assumptions'}</span></td>
        </tr>`,
                  )
                  .join('');

    const sensitivitySection =
        report.sensitivity === null
            ? '<p>Not included in this report</p>'
            : `<div class="table-wrap"><table><caption>One assumption varied at a time for the named goal. Scenario counts are not probabilities.</caption><thead><tr><th scope="col">Variation</th><th scope="col">Projected</th><th scope="col">Target</th><th scope="col">Shortfall</th><th scope="col">Status</th></tr></thead><tbody>${report.sensitivity
                  .map(
                      (item) => `<tr>
            <th scope="row">${escapeHtml(item.label)}</th><td>${money(item.projectedPaise)}</td><td>${money(item.targetPaise)}</td><td>${item.shortfallPaise === 0 ? '—' : money(item.shortfallPaise)}</td>
            <td><span class="status ${item.isOnTrack ? 'on-track' : 'shortfall'}">${item.isOnTrack ? 'On track' : 'Shortfall'}</span></td></tr>`,
                  )
                  .join('')}</tbody></table></div>`;

    const reserveSection =
        report.emergencyReserve === null
            ? '<p>Not included in this report</p>'
            : `<p>Liquid cash ${money(report.emergencyReserve.liquidCashPaise)} covers ${formatNumber(report.emergencyReserve.monthsCovered)} months of essential expenses (${money(report.emergencyReserve.monthlyEssentialExpensesPaise)} per month) against a target of ${String(report.emergencyReserve.targetMonths)} months (${money(report.emergencyReserve.targetReservePaise)}). ${report.emergencyReserve.isAdequate ? 'The reserve meets its target.' : `Shortfall: ${money(report.emergencyReserve.shortfallPaise)}.`}</p>`;

    const debtSection =
        report.debtVsInvesting === null
            ? '<p>Not included in this report</p>'
            : `<p>Paying the extra amount against the loan saves ${money(report.debtVsInvesting.interestSavedPaise)} of interest and finishes ${String(report.debtVsInvesting.monthsSaved)} months sooner (${String(report.debtVsInvesting.withExtraPayments)} payments instead of ${String(report.debtVsInvesting.baselinePayments)}; interest ${money(report.debtVsInvesting.withExtraTotalInterestPaise)} instead of ${money(report.debtVsInvesting.baselineTotalInterestPaise)}). Investing the same extra amount at an assumed ${percent(report.debtVsInvesting.assumedAnnualReturn)} for ${String(report.debtVsInvesting.investmentHorizonMonths)} months would reach ${money(report.debtVsInvesting.investedValuePaise)} (${money(report.debtVsInvesting.investedContributionsPaise)} contributed, ${money(report.debtVsInvesting.investedGrowthPaise)} estimated growth). Neither use is recommended over the other by this report.</p>`;

    const positionSection =
        report.currentPosition === null
            ? '<p>Not included in this report</p>'
            : `<p>Net worth ${money(report.currentPosition.netWorthPaise)} · Liquid assets ${money(report.currentPosition.liquidAssetsPaise)} · Total liabilities ${money(report.currentPosition.totalLiabilitiesPaise)}.</p>
        <p>Monthly income ${report.monthlyIncomePaise === null ? 'not supplied' : money(report.monthlyIncomePaise)} · Monthly expenses ${report.monthlyExpensesPaise === null ? 'not supplied' : money(report.monthlyExpensesPaise)} · Savings rate ${report.savingsRate === null ? 'not calculable (no income supplied)' : percent(report.savingsRate)}.</p>`;

    const concentrationSection =
        report.concentration === null
            ? '<p>Not included in this report</p>'
            : `<p>Largest category: ${escapeHtml(report.concentration.largestCategory)} at ${percent(report.concentration.largestCategoryShare)} of the portfolio (review threshold ${percent(report.concentration.threshold)}).</p>`;

    const narrativeList = (title: string, items: readonly string[]): string =>
        `<h3>${title}</h3>${items.length === 0 ? '<p>Nothing to report under the supplied figures.</p>' : `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`}`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Financial Planning Report</title>
<style>
:root{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1d3025;background:#f4f7f4}
body{margin:0;line-height:1.55}main{max-width:1200px;margin:0 auto;padding:2rem 1.25rem 3rem}
header,section,footer{background:#fff;border:1px solid #dce6dc;border-radius:12px;padding:1.4rem;margin-bottom:1rem}
.eyebrow{font-size:.78rem;font-weight:750;letter-spacing:.08em;color:#627568;text-transform:uppercase}
h1{font-size:clamp(1.7rem,4vw,2.4rem);margin:.3rem 0 .6rem;overflow-wrap:anywhere}h2{font-size:1.25rem;margin-top:0}h3{font-size:1.05rem;margin:1rem 0 .4rem}
.metadata{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;color:#637268;font-size:.9rem}
.table-wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:950px}caption{text-align:left;padding:.5rem 0 1rem;color:#637268}
th,td{border-bottom:1px solid #e5ece5;text-align:left;vertical-align:top;padding:.8rem .6rem;overflow-wrap:anywhere}
thead th{font-size:.78rem;color:#637268;text-transform:uppercase;letter-spacing:.04em}
.assumptions{font-weight:400;font-size:.78rem;color:#637268;max-width:360px;margin:.35rem 0 0}
.status{display:inline-block;padding:.3rem .5rem;border-radius:5px;font-size:.78rem;font-weight:700}.on-track{background:#e7f4ea;color:#236d49}.shortfall{background:#fff0e7;color:#995426}
ul{margin:.4rem 0;padding-left:1.2rem}li{margin:.35rem 0}
footer{font-size:.9rem;color:#637268}footer p{margin:.25rem 0}
@media print{body{background:#fff}main{max-width:none;padding:0}header,section,footer{break-inside:avoid;border-color:#cfd8cf}.table-wrap{overflow:visible}table{min-width:0;font-size:9pt}.assumptions{font-size:8pt}}
@media(forced-colors:active){.status{border:1px solid currentColor}}
</style>
</head>
<body><main>
<header><p class="eyebrow">PFO OS · Financial planning</p><h1>Financial planning report</h1><div class="metadata"><span>As of <time datetime="${escapeHtml(report.asOfDate)}">${escapeHtml(formatTimestamp(report.asOfDate))} UTC</time></span><span>Generated <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(formatTimestamp(report.generatedAt))} UTC</time></span><span>Currency: ${escapeHtml(report.currency)}</span><span>Goals: ${String(report.goals.length)}</span></div></header>
<section aria-labelledby="position-heading"><h2 id="position-heading">Current position</h2>${positionSection}</section>
<section aria-labelledby="goals-heading"><h2 id="goals-heading">Goals</h2><div class="table-wrap"><table><caption>Projected amounts use the stated assumptions; scenario counts are deterministic scenario counts, not probabilities.</caption><thead><tr><th scope="col">Goal</th><th scope="col">Target</th><th scope="col">Current</th><th scope="col">Projected</th><th scope="col">Shortfall</th><th scope="col">Required monthly</th><th scope="col">Scenarios on track</th><th scope="col">Status</th></tr></thead><tbody>${goalRows}</tbody></table></div></section>
<section aria-labelledby="fire-heading"><h2 id="fire-heading">Financial independence by retirement age</h2><div class="table-wrap"><table><caption>Each age is evaluated independently with the same spending and withdrawal assumptions.</caption><thead><tr><th scope="col">Retirement age</th><th scope="col">Years away</th><th scope="col">Projected portfolio</th><th scope="col">Target corpus</th><th scope="col">Surplus / shortfall</th><th scope="col">Status</th></tr></thead><tbody>${fireRows}</tbody></table></div></section>
<section aria-labelledby="sensitivity-heading"><h2 id="sensitivity-heading">Sensitivity${report.sensitivityGoalId === null ? '' : ` — ${escapeHtml(report.goals.find((goal) => goal.id === report.sensitivityGoalId)?.name ?? report.sensitivityGoalId)}`}</h2>${sensitivitySection}</section>
<section aria-labelledby="reserve-heading"><h2 id="reserve-heading">Emergency reserve</h2>${reserveSection}</section>
<section aria-labelledby="debt-heading"><h2 id="debt-heading">Debt repayment versus investing</h2>${debtSection}</section>
<section aria-labelledby="concentration-heading"><h2 id="concentration-heading">Concentration</h2>${concentrationSection}</section>
<section aria-labelledby="narrative-heading"><h2 id="narrative-heading">What this means</h2>
${narrativeList('Strengths', report.narrative.strengths)}
${narrativeList('Risks', report.narrative.risks)}
${narrativeList('Liquidity', report.narrative.liquidity)}
${narrativeList('Possible improvements', report.narrative.improvements)}
</section>
<section aria-labelledby="assumptions-heading"><h2 id="assumptions-heading">Assumptions and limitations</h2><ul>${report.assumptionsAndLimitations.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></section>
<footer><p>Deterministic illustrations based only on the assumptions shown. Not a forecast, investment recommendation, or guarantee.</p><p>This report is a downloaded local file. PFO OS does not upload or automatically save these assumptions.</p></footer>
</main></body></html>`;
}

function deriveNarrative(sections: {
    goals: readonly FinancialPlanningReportGoal[];
    fireByRetirementAge: readonly FinancialPlanningReportFireAge[] | null;
    sensitivity: readonly FinancialPlanningReportSensitivity[] | null;
    emergencyReserve: FinancialPlanningReportReserve | null;
    debtVsInvesting: FinancialPlanningReportDebtComparison | null;
    currentPosition: FinancialPlanningReportPosition | null;
    savingsRate: number | null;
    monthlyIncomePaise: number | null;
    monthlyExpensesPaise: number | null;
    concentration: {
        largestCategory: string;
        largestCategoryShare: number;
        threshold: number;
    } | null;
    currency: string;
}): FinancialPlanningReportData['narrative'] {
    const money = (paise: number): string => formatMoneyPaise(paise, sections.currency);
    const percent = (rate: number): string => formatPercentage(rate);
    const strengths: string[] = [];
    const risks: string[] = [];
    const liquidity: string[] = [];
    const improvements: string[] = [];

    const onTrackGoals = sections.goals.filter((goal) => goal.isOnTrack);
    if (onTrackGoals.length > 0) {
        strengths.push(
            `${String(onTrackGoals.length)} of ${String(sections.goals.length)} goal${sections.goals.length === 1 ? '' : 's'} ${onTrackGoals.length === 1 ? 'is' : 'are'} projected to reach ${onTrackGoals.length === 1 ? 'its' : 'their'} target under the stated assumptions.`,
        );
    }
    for (const goal of sections.goals.filter((item) => !item.isOnTrack)) {
        risks.push(
            `Goal '${goal.name}' is short by ${money(goal.shortfallPaise)} under the stated assumptions (projected ${money(goal.projectedPaise)} against a target of ${money(goal.targetAmountPaise)} by ${goal.targetDate}).`,
        );
        if (goal.requiredMonthlyContributionPaise > goal.monthlyContributionPaise) {
            improvements.push(
                `Raising the monthly contribution for '${goal.name}' from ${money(goal.monthlyContributionPaise)} to ${money(goal.requiredMonthlyContributionPaise)} would close its shortfall under the stated assumptions.`,
            );
        }
    }

    if (sections.fireByRetirementAge !== null && sections.fireByRetirementAge.length > 0) {
        const onTrack = sections.fireByRetirementAge.filter((row) => row.isOnTrack);
        if (onTrack.length > 0) {
            const earliest = onTrack[0];
            if (earliest !== undefined) {
                strengths.push(
                    `Financial independence is reached under the stated assumptions at retirement age ${String(earliest.retirementAge)} (projected portfolio ${money(earliest.projectedPortfolioPaise)} against a target corpus of ${money(earliest.targetCorpusPaise)}).`,
                );
            }
        } else {
            risks.push(
                'No evaluated retirement age reaches financial independence under the stated assumptions.',
            );
        }
        const firstShort = sections.fireByRetirementAge.find((row) => !row.isOnTrack);
        const firstOnTrack = onTrack[0];
        if (
            firstShort !== undefined &&
            firstOnTrack !== undefined &&
            firstOnTrack.retirementAge > firstShort.retirementAge
        ) {
            improvements.push(
                `Retiring at age ${String(firstOnTrack.retirementAge)} instead of ${String(firstShort.retirementAge)} reaches the target under the stated assumptions.`,
            );
        }
    }

    if (sections.emergencyReserve !== null) {
        const reserve = sections.emergencyReserve;
        if (reserve.isAdequate) {
            strengths.push(
                `The emergency reserve covers ${formatNumber(reserve.monthsCovered)} months of essential expenses against a target of ${String(reserve.targetMonths)} months.`,
            );
        } else {
            risks.push(
                `The emergency reserve is short by ${money(reserve.shortfallPaise)} against the ${String(reserve.targetMonths)}-month target (${money(reserve.targetReservePaise)}).`,
            );
            improvements.push(
                `Adding ${money(reserve.shortfallPaise)} to the emergency reserve would restore the stated ${String(reserve.targetMonths)}-month cover.`,
            );
        }
        liquidity.push(
            `Liquid cash of ${money(reserve.liquidCashPaise)} covers ${formatNumber(reserve.monthsCovered)} months of essential expenses of ${money(reserve.monthlyEssentialExpensesPaise)} per month.`,
        );
    }
    if (sections.currentPosition !== null) {
        liquidity.push(
            `Liquid assets of ${money(sections.currentPosition.liquidAssetsPaise)} stand against total liabilities of ${money(sections.currentPosition.totalLiabilitiesPaise)}.`,
        );
    }
    if (sections.emergencyReserve === null && sections.currentPosition === null) {
        liquidity.push(
            'Liquidity could not be assessed: no liquid-asset or expense figures were supplied.',
        );
    }

    if (sections.savingsRate !== null) {
        if (sections.savingsRate > 0) {
            strengths.push(`Monthly savings are ${percent(sections.savingsRate)} of income.`);
        } else if (sections.savingsRate < 0) {
            risks.push(
                `Monthly expenses exceed income by ${money((sections.monthlyExpensesPaise ?? 0) - (sections.monthlyIncomePaise ?? 0))}.`,
            );
        }
    }

    if (sections.concentration !== null) {
        if (sections.concentration.largestCategoryShare > sections.concentration.threshold) {
            risks.push(
                `The largest category, ${sections.concentration.largestCategory}, is ${percent(sections.concentration.largestCategoryShare)} of the portfolio, above the stated ${percent(sections.concentration.threshold)} review threshold.`,
            );
        } else {
            strengths.push(
                `The largest category, ${sections.concentration.largestCategory}, is ${percent(sections.concentration.largestCategoryShare)} of the portfolio, within the stated ${percent(sections.concentration.threshold)} review threshold.`,
            );
        }
    }

    if (sections.sensitivity !== null && sections.sensitivity.length > 0) {
        const base = sections.sensitivity[0];
        const onTrack = sections.sensitivity.filter((item) => item.isOnTrack).length;
        let largestEffect = '';
        let largestDelta = -1;
        if (base !== undefined) {
            for (const item of sections.sensitivity.slice(1)) {
                const delta = Math.abs(item.projectedPaise - base.projectedPaise);
                if (delta > largestDelta) {
                    largestDelta = delta;
                    largestEffect = item.label;
                }
            }
        }
        improvements.push(
            `Under the evaluated sensitivity scenarios the goal reaches its target in ${String(onTrack)} of ${String(sections.sensitivity.length)} cases${largestEffect === '' ? '' : `; the '${largestEffect}' variation moves the projected amount most`}.`,
        );
    }

    return { strengths, risks, liquidity, improvements };
}

function validateGoals(
    goals: readonly FinancialPlanningReportGoal[],
): readonly FinancialPlanningReportGoal[] {
    const ids = new Set<string>();
    return goals.map((goal) => {
        if (
            typeof goal.id !== 'string' ||
            goal.id.trim() === '' ||
            typeof goal.name !== 'string' ||
            goal.name.trim() === '' ||
            goal.name.length > 80
        ) {
            throw new RangeError('Each planning report goal requires a non-empty ID and name.');
        }
        if (ids.has(goal.id)) {
            throw new RangeError(`Duplicate planning report goal ID: ${goal.id}.`);
        }
        ids.add(goal.id);
        if (!(['high', 'medium', 'low'] as const).includes(goal.priority)) {
            throw new RangeError(
                'Planning report goal priority must be "high", "medium", or "low".',
            );
        }
        for (const field of [
            'targetAmountPaise',
            'currentAmountPaise',
            'monthlyContributionPaise',
            'requiredMonthlyContributionPaise',
            'projectedPaise',
            'shortfallPaise',
        ] as const) {
            if (!isIntegerPaise(goal[field])) {
                throw new RangeError(
                    `Planning report goal ${field} must be an integer number of paise greater than or equal to zero.`,
                );
            }
        }
        if (goal.targetAmountPaise <= 0) {
            throw new RangeError(
                'Planning report goal targetAmountPaise must be greater than zero.',
            );
        }
        if (!isCalendarDate(goal.targetDate)) {
            throw new RangeError(
                'Planning report goal targetDate must be a valid calendar date in YYYY-MM-DD format.',
            );
        }
        if (
            goal.shortfallPaise !== Math.max(0, goal.targetAmountPaise - goal.projectedPaise) ||
            goal.isOnTrack !== goal.projectedPaise >= goal.targetAmountPaise ||
            typeof goal.isOnTrack !== 'boolean'
        ) {
            throw new RangeError(
                'Planning report goal shortfall and on-track status do not reconcile with its target and projection.',
            );
        }
        if (
            !Number.isInteger(goal.scenariosOnTrack) ||
            !Number.isInteger(goal.scenarioCount) ||
            goal.scenariosOnTrack < 0 ||
            goal.scenarioCount <= 0 ||
            goal.scenariosOnTrack > goal.scenarioCount
        ) {
            throw new RangeError('Planning report goal scenario counts are invalid.');
        }
        return { ...goal };
    });
}

function validateFireAges(
    rows: readonly FinancialPlanningReportFireAge[] | null,
): readonly FinancialPlanningReportFireAge[] | null {
    if (rows === null) {
        return null;
    }
    const ages = new Set<number>();
    return rows.map((row) => {
        if (
            !Number.isInteger(row.retirementAge) ||
            row.retirementAge <= 0 ||
            !Number.isInteger(row.yearsToRetirement) ||
            row.yearsToRetirement < 0
        ) {
            throw new RangeError(
                'Each FIRE age row requires a positive integer retirement age and non-negative years to retirement.',
            );
        }
        if (ages.has(row.retirementAge)) {
            throw new RangeError(`Duplicate FIRE retirement age: ${String(row.retirementAge)}.`);
        }
        ages.add(row.retirementAge);
        for (const field of ['projectedPortfolioPaise', 'targetCorpusPaise'] as const) {
            if (!isIntegerPaise(row[field])) {
                throw new RangeError(
                    `FIRE age row ${field} must be an integer number of paise greater than or equal to zero.`,
                );
            }
        }
        if (
            !Number.isInteger(row.surplusOrShortfallPaise) ||
            row.surplusOrShortfallPaise !== row.projectedPortfolioPaise - row.targetCorpusPaise ||
            typeof row.isOnTrack !== 'boolean' ||
            row.isOnTrack !== row.surplusOrShortfallPaise >= 0
        ) {
            throw new RangeError(
                'FIRE age row surplus and on-track status do not reconcile with its portfolio and target corpus.',
            );
        }
        for (const field of [
            'assumedAnnualReturn',
            'assumedAnnualInflationRate',
            'withdrawalRate',
        ] as const) {
            if (!isFiniteNumber(row[field])) {
                throw new RangeError(`FIRE age row ${field} must be a finite number.`);
            }
        }
        if (
            row.assumedAnnualReturn <= -1 ||
            row.assumedAnnualInflationRate < 0 ||
            row.withdrawalRate <= 0 ||
            row.withdrawalRate > 1
        ) {
            throw new RangeError('FIRE age row rates are outside supported ranges.');
        }
        return { ...row };
    });
}

function validateSensitivity(
    rows: readonly FinancialPlanningReportSensitivity[] | null,
): readonly FinancialPlanningReportSensitivity[] | null {
    if (rows === null) {
        return null;
    }
    if (rows.length === 0) {
        throw new RangeError(
            'Financial planning report sensitivity must be a non-empty array or null.',
        );
    }
    return rows.map((row) => {
        if (typeof row.label !== 'string' || row.label.trim() === '') {
            throw new RangeError('Each sensitivity row requires a non-empty label.');
        }
        for (const field of ['projectedPaise', 'targetPaise', 'shortfallPaise'] as const) {
            if (!isIntegerPaise(row[field])) {
                throw new RangeError(
                    `Sensitivity row ${field} must be an integer number of paise greater than or equal to zero.`,
                );
            }
        }
        if (
            row.shortfallPaise !== Math.max(0, row.targetPaise - row.projectedPaise) ||
            typeof row.isOnTrack !== 'boolean' ||
            row.isOnTrack !== row.projectedPaise >= row.targetPaise
        ) {
            throw new RangeError(
                'Sensitivity row shortfall and on-track status do not reconcile with its projection and target.',
            );
        }
        return { ...row };
    });
}

function validateReserve(
    reserve: FinancialPlanningReportReserve | null,
): FinancialPlanningReportReserve | null {
    if (reserve === null) {
        return null;
    }
    for (const field of [
        'liquidCashPaise',
        'monthlyEssentialExpensesPaise',
        'targetReservePaise',
        'shortfallPaise',
    ] as const) {
        if (!isIntegerPaise(reserve[field])) {
            throw new RangeError(
                `Emergency reserve ${field} must be an integer number of paise greater than or equal to zero.`,
            );
        }
    }
    if (
        !Number.isInteger(reserve.targetMonths) ||
        reserve.targetMonths < 0 ||
        !isFiniteNumber(reserve.monthsCovered) ||
        reserve.monthsCovered < 0
    ) {
        throw new RangeError('Emergency reserve months are invalid.');
    }
    if (
        reserve.targetReservePaise !==
            reserve.targetMonths * reserve.monthlyEssentialExpensesPaise ||
        reserve.shortfallPaise !==
            Math.max(0, reserve.targetReservePaise - reserve.liquidCashPaise) ||
        typeof reserve.isAdequate !== 'boolean' ||
        reserve.isAdequate !== reserve.liquidCashPaise >= reserve.targetReservePaise
    ) {
        throw new RangeError('Emergency reserve figures do not reconcile.');
    }
    return { ...reserve };
}

function validateDebtComparison(
    comparison: FinancialPlanningReportDebtComparison | null,
): FinancialPlanningReportDebtComparison | null {
    if (comparison === null) {
        return null;
    }
    for (const field of [
        'baselineTotalInterestPaise',
        'withExtraTotalInterestPaise',
        'interestSavedPaise',
        'investedValuePaise',
        'investedContributionsPaise',
        'investedGrowthPaise',
    ] as const) {
        if (!isIntegerPaise(comparison[field])) {
            throw new RangeError(
                `Debt comparison ${field} must be an integer number of paise greater than or equal to zero.`,
            );
        }
    }
    for (const field of [
        'baselinePayments',
        'withExtraPayments',
        'monthsSaved',
        'investmentHorizonMonths',
    ] as const) {
        if (!Number.isInteger(comparison[field]) || comparison[field] < 0) {
            throw new RangeError(`Debt comparison ${field} must be a non-negative integer.`);
        }
    }
    if (
        comparison.interestSavedPaise !==
            comparison.baselineTotalInterestPaise - comparison.withExtraTotalInterestPaise ||
        comparison.monthsSaved !== comparison.baselinePayments - comparison.withExtraPayments ||
        comparison.investedGrowthPaise !==
            comparison.investedValuePaise - comparison.investedContributionsPaise ||
        comparison.investmentHorizonMonths !== comparison.baselinePayments ||
        !isFiniteNumber(comparison.assumedAnnualReturn) ||
        comparison.assumedAnnualReturn <= -1
    ) {
        throw new RangeError('Debt comparison figures do not reconcile.');
    }
    return { ...comparison };
}

function validatePosition(
    position: FinancialPlanningReportPosition | null,
): FinancialPlanningReportPosition | null {
    if (position === null) {
        return null;
    }
    for (const field of ['netWorthPaise', 'liquidAssetsPaise', 'totalLiabilitiesPaise'] as const) {
        if (!Number.isInteger(position[field])) {
            throw new RangeError(`Current position ${field} must be an integer number of paise.`);
        }
        if (field !== 'netWorthPaise' && position[field] < 0) {
            throw new RangeError(`Current position ${field} must not be negative.`);
        }
    }
    return { ...position };
}

function validateCashFlow(input: FinancialPlanningReportInput): {
    monthlyIncomePaise: number | null;
    monthlyExpensesPaise: number | null;
    savingsRate: number | null;
} {
    const monthlyIncomePaise = input.monthlyIncomePaise ?? null;
    const monthlyExpensesPaise = input.monthlyExpensesPaise ?? null;
    const savingsRate = input.savingsRate ?? null;
    if (monthlyIncomePaise !== null && !isIntegerPaise(monthlyIncomePaise)) {
        throw new RangeError(
            'monthlyIncomePaise must be an integer number of paise greater than or equal to zero or null.',
        );
    }
    if (monthlyExpensesPaise !== null && !isIntegerPaise(monthlyExpensesPaise)) {
        throw new RangeError(
            'monthlyExpensesPaise must be an integer number of paise greater than or equal to zero or null.',
        );
    }
    if (savingsRate !== null && (!isFiniteNumber(savingsRate) || savingsRate < -1)) {
        throw new RangeError('savingsRate must be a finite decimal greater than -1 or null.');
    }
    if (monthlyIncomePaise !== null && monthlyExpensesPaise !== null && savingsRate !== null) {
        const expected =
            monthlyIncomePaise === 0
                ? null
                : (monthlyIncomePaise - monthlyExpensesPaise) / monthlyIncomePaise;
        if (expected === null || Math.abs(savingsRate - expected) > 1e-9) {
            throw new RangeError(
                'savingsRate does not reconcile with monthly income and expenses.',
            );
        }
    }
    if (monthlyIncomePaise === 0 && savingsRate !== null) {
        throw new RangeError('savingsRate must be null when monthly income is zero.');
    }
    return { monthlyIncomePaise, monthlyExpensesPaise, savingsRate };
}

function validateConcentration(
    concentration: FinancialPlanningReportInput['concentration'],
): FinancialPlanningReportData['concentration'] {
    if (concentration === null || concentration === undefined) {
        return null;
    }
    if (
        typeof concentration.largestCategory !== 'string' ||
        concentration.largestCategory.trim() === ''
    ) {
        throw new RangeError('Concentration requires a non-empty largest category.');
    }
    if (
        !isFiniteNumber(concentration.largestCategoryShare) ||
        concentration.largestCategoryShare < 0 ||
        concentration.largestCategoryShare > 1 ||
        !isFiniteNumber(concentration.threshold) ||
        concentration.threshold <= 0 ||
        concentration.threshold > 1
    ) {
        throw new RangeError(
            'Concentration share and threshold must be decimals in their supported ranges.',
        );
    }
    return { ...concentration };
}

function validateFinancialPlanningReportData(
    value: unknown,
): asserts value is FinancialPlanningReportData {
    if (!isRecord(value) || value['schemaVersion'] !== 1) {
        throw new RangeError('Financial planning report must use schema version 1.');
    }
    if (typeof value['currency'] !== 'string' || !/^[A-Z]{3}$/.test(value['currency'])) {
        throw new RangeError(
            'Financial planning report currency must be a three-letter uppercase code.',
        );
    }
    for (const field of ['asOfDate', 'generatedAt'] as const) {
        if (typeof value[field] !== 'string') {
            throw new RangeError(
                `Financial planning report ${field} must be an ISO-8601 UTC timestamp string.`,
            );
        }
        assertValidDateString(value[field]);
    }
    validateGoals(value['goals'] as readonly FinancialPlanningReportGoal[]);
    validateFireAges(
        value['fireByRetirementAge'] as readonly FinancialPlanningReportFireAge[] | null,
    );
    validateSensitivity(
        value['sensitivity'] as readonly FinancialPlanningReportSensitivity[] | null,
    );
    validateReserve(value['emergencyReserve'] as FinancialPlanningReportReserve | null);
    validateDebtComparison(
        value['debtVsInvesting'] as FinancialPlanningReportDebtComparison | null,
    );
    validatePosition(value['currentPosition'] as FinancialPlanningReportPosition | null);
    validateCashFlow({
        monthlyIncomePaise: value['monthlyIncomePaise'] as number | null,
        monthlyExpensesPaise: value['monthlyExpensesPaise'] as number | null,
        savingsRate: value['savingsRate'] as number | null,
    } as FinancialPlanningReportInput);
    validateConcentration(value['concentration'] as FinancialPlanningReportInput['concentration']);
    if (value['sensitivity'] !== null && typeof value['sensitivityGoalId'] !== 'string') {
        throw new RangeError('A sensitivity analysis must name the goal it applies to.');
    }
    if (
        value['sensitivity'] !== null &&
        !(value['goals'] as readonly FinancialPlanningReportGoal[]).some(
            (goal) => goal.id === value['sensitivityGoalId'],
        )
    ) {
        throw new RangeError('Sensitivity analysis names a goal that is not in this report.');
    }
    const narrative = value['narrative'];
    if (
        !isRecord(narrative) ||
        !['strengths', 'risks', 'liquidity', 'improvements'].every(
            (key) =>
                Array.isArray(narrative[key]) &&
                (narrative[key] as unknown[]).every((item) => typeof item === 'string'),
        )
    ) {
        throw new RangeError('Financial planning report narrative must contain string arrays.');
    }
    if (
        !Array.isArray(value['assumptionsAndLimitations']) ||
        value['assumptionsAndLimitations'].length === 0 ||
        (value['assumptionsAndLimitations'] as unknown[]).some(
            (item) => typeof item !== 'string' || item.trim() === '',
        )
    ) {
        throw new RangeError(
            'Financial planning report assumptions and limitations must be non-empty text.',
        );
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function isIntegerPaise(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isCalendarDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

function assertValidDateString(value: string): void {
    const parsed = new Date(value);
    if (value.trim() === '' || Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
        throw new RangeError('Date must be a valid ISO-8601 UTC timestamp.');
    }
}

function formatMoneyPaise(paise: number, currency: string): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(paise / 100);
}

function formatPercentage(rate: number): string {
    return new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 }).format(
        rate,
    );
}

function formatNumber(value: number): string {
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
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
