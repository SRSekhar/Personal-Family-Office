import { calculateFireReadiness, type FireReadinessResult } from './FireReadiness.js';
import { calculateLoanAmortizationMath } from './LoanAmortizationMath.js';

/**
 * Deterministic financial-planning calculators (Mission 7, Agent 7).
 *
 * All monetary values are integer paise (INR). Return rates are
 * effective annual decimals: 0.07 means 7%, converted monthly as
 * (1 + r)^(1/12) - 1 (not r/12). Nothing here is a forecast, a recommendation,
 * or a guarantee: every function is a scenario calculation under
 * caller-supplied assumptions, and callers must disclose those
 * assumptions alongside any result.
 *
 * Goal achievement *probability* is deliberately not computed: no
 * validated return distribution exists in this system, so any
 * probability would be invented. Instead, scenario functions report
 * how many of the evaluated deterministic scenarios reach the target
 * (`onTrackCount` of `scenarioCount`).
 *
 * Goal targets are nominal amounts needed on the target date. A target
 * stated in today's purchasing power must first pass through
 * `inflationAdjustedTargetPaise` to become the nominal target.
 */

export type PlanningGoalPriority = 'high' | 'medium' | 'low';

export const PLANNING_GOAL_PRIORITIES: readonly PlanningGoalPriority[] = ['high', 'medium', 'low'];

/** A financial goal with an explicit funding plan, in integer paise. */
export interface PlanningGoal {
    /** Stable identifier unique within one planning request. */
    readonly id: string;
    readonly name: string;
    readonly priority: PlanningGoalPriority;
    /** Nominal amount needed on the target date, in integer paise, greater than zero. */
    readonly targetAmountPaise: number;
    /** Amount already accumulated, in integer paise. */
    readonly currentAmountPaise: number;
    /** Target date in YYYY-MM-DD format. */
    readonly targetDate: string;
    /** Planned monthly contribution in integer paise (before any annual growth). */
    readonly monthlyContributionPaise: number;
    /** Annual growth applied to the monthly contribution, as a decimal (0.05 means 5%). */
    readonly annualContributionGrowthRate: number;
}

export interface PlanningGoalProjectionRow {
    /** Whole years elapsed since the as-of date at this row. */
    readonly year: number;
    /** Whole months elapsed since the as-of date at this row. */
    readonly months: number;
    readonly projectedPaise: number;
    readonly totalContributionsPaise: number;
    readonly estimatedGrowthPaise: number;
}

export interface PlanningGoalProjection {
    readonly goalId: string;
    readonly goalName: string;
    readonly asOfDate: string;
    readonly targetDate: string;
    /** Whole calendar months from the as-of date to the target date (0 when the target is not in the future). */
    readonly months: number;
    readonly targetAmountPaise: number;
    readonly projectedPaise: number;
    readonly totalContributionsPaise: number;
    readonly estimatedGrowthPaise: number;
    readonly shortfallPaise: number;
    readonly isOnTrack: boolean;
    readonly rows: readonly PlanningGoalProjectionRow[];
}

/** Maximum supported projection horizon, in whole months (100 years). */
export const MAX_PLANNING_MONTHS = 1200;

/**
 * Projects a goal's accumulated amount month by month.
 *
 * Each month the opening balance grows at the monthly rate derived from
 * the assumed effective annual return, then the month's contribution is
 * added (end-of-month contributions). Contributions grow annually by
 * `annualContributionGrowthRate` on each anniversary of the as-of date.
 * Every monthly balance is rounded to the nearest whole paise, so the
 * projection is deterministic and reproducible in integer paise.
 *
 * @throws RangeError when the goal or assumptions are invalid.
 */
export function projectPlanningGoal(
    goal: PlanningGoal,
    options: { asOfDate: Date; expectedAnnualReturn: number },
): PlanningGoalProjection {
    const validated = validatePlanningGoal(goal);
    const asOf = validatedAsOfDate(options.asOfDate);
    const expectedAnnualReturn = assertReturn('expectedAnnualReturn', options.expectedAnnualReturn);
    const months = wholeMonthsBetween(asOf, validated.target);
    if (months > MAX_PLANNING_MONTHS) {
        throw new RangeError(
            `Planning horizon must not exceed ${String(MAX_PLANNING_MONTHS)} months.`,
        );
    }

    const monthlyRate = monthlyRateFromAnnual(expectedAnnualReturn);
    let balance = validated.currentAmountPaise;
    let totalContributions = 0;
    // One row per whole year elapsed, plus a final row at the exact horizon
    // when the horizon is not a whole number of years. Each row states its
    // own month count so a partial final year is never mislabelled.
    const rows: PlanningGoalProjectionRow[] = [
        {
            year: 0,
            months: 0,
            projectedPaise: balance,
            totalContributionsPaise: 0,
            estimatedGrowthPaise: 0,
        },
    ];
    for (let month = 1; month <= months; month += 1) {
        const contribution = Math.round(
            validated.monthlyContributionPaise *
                Math.pow(1 + validated.annualContributionGrowthRate, Math.floor((month - 1) / 12)),
        );
        balance = Math.round(balance * (1 + monthlyRate)) + contribution;
        totalContributions += contribution;
        if (!Number.isFinite(balance) || !Number.isFinite(totalContributions)) {
            throw new RangeError('The goal projection is outside the supported numeric range.');
        }
        if (month % 12 === 0 || month === months) {
            rows.push({
                year: Math.floor(month / 12),
                months: month,
                projectedPaise: balance,
                totalContributionsPaise: totalContributions,
                estimatedGrowthPaise: balance - validated.currentAmountPaise - totalContributions,
            });
        }
    }
    const finalRows = rows;

    const shortfall = Math.max(0, validated.targetAmountPaise - balance);
    return {
        goalId: validated.id,
        goalName: validated.name,
        asOfDate: formatDate(asOf),
        targetDate: validated.targetDate,
        months,
        targetAmountPaise: validated.targetAmountPaise,
        projectedPaise: balance,
        totalContributionsPaise: totalContributions,
        estimatedGrowthPaise: balance - validated.currentAmountPaise - totalContributions,
        shortfallPaise: shortfall,
        isOnTrack: balance >= validated.targetAmountPaise,
        rows: finalRows,
    };
}

/**
 * Solves the smallest whole-paise monthly contribution that reaches the
 * goal's nominal target by its target date under the supplied return and
 * contribution-growth assumptions. The solved contribution is verified
 * by re-projecting: the returned projection always reaches the target.
 *
 * Returns zero when the current amount already meets the target.
 *
 * @throws RangeError when the goal or assumptions are invalid, or when a
 * shortfall cannot be closed because the target date is not in the future.
 */
export function requiredMonthlyContributionForGoal(
    goal: PlanningGoal,
    options: { asOfDate: Date; expectedAnnualReturn: number },
): { requiredMonthlyContributionPaise: number; projection: PlanningGoalProjection } {
    const validated = validatePlanningGoal(goal);
    const asOf = validatedAsOfDate(options.asOfDate);
    const expectedAnnualReturn = assertReturn('expectedAnnualReturn', options.expectedAnnualReturn);
    const months = wholeMonthsBetween(asOf, validated.target);
    if (validated.currentAmountPaise >= validated.targetAmountPaise) {
        return {
            requiredMonthlyContributionPaise: 0,
            projection: projectPlanningGoal(goal, { asOfDate: asOf, expectedAnnualReturn }),
        };
    }
    if (months === 0) {
        throw new RangeError(
            'A goal shortfall cannot be closed with future contributions when the target date is not in the future.',
        );
    }
    if (months > MAX_PLANNING_MONTHS) {
        throw new RangeError(
            `Planning horizon must not exceed ${String(MAX_PLANNING_MONTHS)} months.`,
        );
    }

    const projectsToTarget = (monthlyPaise: number): boolean =>
        projectPlanningGoal(
            { ...validated, monthlyContributionPaise: monthlyPaise },
            { asOfDate: asOf, expectedAnnualReturn },
        ).isOnTrack;

    let low = 0;
    // A contribution of the full target in the first month always reaches
    // the target (returns are non-negative in the monthly projection only
    // when the annual return is >= 0; with a negative return the balance
    // can shrink, so widen the bound until the projection reaches it).
    let high = validated.targetAmountPaise;
    while (!projectsToTarget(high)) {
        high *= 2;
        if (!Number.isFinite(high) || high > Number.MAX_SAFE_INTEGER) {
            throw new RangeError(
                'The required monthly contribution is outside the supported numeric range.',
            );
        }
    }
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (projectsToTarget(mid)) {
            high = mid;
        } else {
            low = mid + 1;
        }
    }
    const projection = projectPlanningGoal(
        { ...validated, monthlyContributionPaise: low },
        { asOfDate: asOf, expectedAnnualReturn },
    );
    if (!projection.isOnTrack) {
        throw new RangeError(
            'The required monthly contribution could not be represented accurately enough.',
        );
    }
    return { requiredMonthlyContributionPaise: low, projection };
}

/**
 * Converts an amount stated in today's purchasing power into the nominal
 * amount needed at a future date under an assumed annual inflation rate.
 * `months` is the whole-month horizon; years are months / 12. The result
 * is rounded to the nearest whole paise.
 */
export function inflationAdjustedTargetPaise(
    targetTodayPaise: number,
    annualInflationRate: number,
    months: number,
): number {
    assertIntegerPaise('targetTodayPaise', targetTodayPaise, { allowZero: true });
    if (!Number.isFinite(annualInflationRate) || annualInflationRate < 0) {
        throw new RangeError('annualInflationRate must be a finite non-negative decimal.');
    }
    if (!Number.isInteger(months) || months < 0 || months > MAX_PLANNING_MONTHS) {
        throw new RangeError(
            `months must be an integer from 0 through ${String(MAX_PLANNING_MONTHS)}.`,
        );
    }
    const adjusted = Math.round(targetTodayPaise * Math.pow(1 + annualInflationRate, months / 12));
    if (!Number.isFinite(adjusted)) {
        throw new RangeError(
            'The inflation-adjusted target is outside the supported numeric range.',
        );
    }
    return adjusted;
}

export interface EmergencyReserveAnalysis {
    /** Months of essential expenses the liquid cash covers (fractional). */
    readonly monthsCovered: number;
    /** Whole months fully covered. */
    readonly fullMonthsCovered: number;
    readonly targetReservePaise: number;
    readonly shortfallPaise: number;
    readonly isAdequate: boolean;
}

/**
 * Analyses an emergency reserve against caller-supplied essential monthly
 * expenses and a caller-supplied target number of months. No target is
 * invented: the caller states how many months the reserve should cover.
 */
export function analyzeEmergencyReserve({
    liquidCashPaise,
    monthlyEssentialExpensesPaise,
    targetMonths,
}: {
    liquidCashPaise: number;
    monthlyEssentialExpensesPaise: number;
    targetMonths: number;
}): EmergencyReserveAnalysis {
    assertIntegerPaise('liquidCashPaise', liquidCashPaise, { allowZero: true });
    assertIntegerPaise('monthlyEssentialExpensesPaise', monthlyEssentialExpensesPaise, {
        allowZero: true,
    });
    if (!Number.isInteger(targetMonths) || targetMonths < 0) {
        throw new RangeError('targetMonths must be a non-negative integer.');
    }
    const targetReservePaise = targetMonths * monthlyEssentialExpensesPaise;
    const monthsCovered =
        monthlyEssentialExpensesPaise === 0
            ? Number.POSITIVE_INFINITY
            : liquidCashPaise / monthlyEssentialExpensesPaise;
    const fullMonthsCovered =
        monthlyEssentialExpensesPaise === 0 ? targetMonths : Math.floor(monthsCovered);
    return {
        monthsCovered,
        fullMonthsCovered,
        targetReservePaise,
        shortfallPaise: Math.max(0, targetReservePaise - liquidCashPaise),
        isAdequate: liquidCashPaise >= targetReservePaise,
    };
}

export interface DebtVsInvestingComparison {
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
}

/**
 * Compares two uses of the same extra monthly amount, in integer paise:
 *
 * - paying it against a loan (interest saved and months saved, from the
 *   canonical amortization calculator), and
 * - investing it at an assumed annual return for the baseline payoff
 *   horizon (end-of-month contributions, monthly rounding like the goal
 *   projection).
 *
 * The comparison reports figures only. It does not recommend either use:
 * the loan figures exclude prepayment penalties and tax effects, and the
 * investment figures are a hypothetical scenario under an assumed return,
 * not a forecast. The caller must disclose those limits.
 */
export function compareDebtVsInvesting({
    outstandingPrincipalPaise,
    annualInterestRatePercent,
    currentMonthlyPaymentPaise,
    extraMonthlyPaise,
    assumedAnnualReturn,
    firstPaymentDate,
}: {
    outstandingPrincipalPaise: number;
    annualInterestRatePercent: number;
    currentMonthlyPaymentPaise: number;
    extraMonthlyPaise: number;
    assumedAnnualReturn: number;
    firstPaymentDate: Date;
}): DebtVsInvestingComparison {
    assertIntegerPaise('outstandingPrincipalPaise', outstandingPrincipalPaise, { allowZero: true });
    assertIntegerPaise('currentMonthlyPaymentPaise', currentMonthlyPaymentPaise, {
        allowZero: true,
    });
    assertIntegerPaise('extraMonthlyPaise', extraMonthlyPaise, { allowZero: true });
    assertReturn('assumedAnnualReturn', assumedAnnualReturn);
    if (!(firstPaymentDate instanceof Date) || !Number.isFinite(firstPaymentDate.getTime())) {
        throw new RangeError('firstPaymentDate must be a valid Date.');
    }
    const baseline = calculateLoanAmortizationMath({
        outstandingPrincipal: outstandingPrincipalPaise,
        annualInterestRatePercent,
        monthlyPayment: currentMonthlyPaymentPaise,
        firstPaymentDate,
    });
    const withExtra = calculateLoanAmortizationMath({
        outstandingPrincipal: outstandingPrincipalPaise,
        annualInterestRatePercent,
        monthlyPayment: currentMonthlyPaymentPaise + extraMonthlyPaise,
        firstPaymentDate,
    });
    const baselineTotalInterestPaise = Math.round(baseline.totalInterest);
    const withExtraTotalInterestPaise = Math.round(withExtra.totalInterest);
    const horizonMonths = baseline.schedule.length;
    const monthlyRate = monthlyRateFromAnnual(assumedAnnualReturn);
    let investedValue = 0;
    for (let month = 1; month <= horizonMonths; month += 1) {
        investedValue = Math.round(investedValue * (1 + monthlyRate)) + extraMonthlyPaise;
    }
    const investedContributionsPaise = extraMonthlyPaise * horizonMonths;
    return {
        baselinePayments: baseline.schedule.length,
        baselineTotalInterestPaise,
        withExtraPayments: withExtra.schedule.length,
        withExtraTotalInterestPaise,
        interestSavedPaise: baselineTotalInterestPaise - withExtraTotalInterestPaise,
        monthsSaved: baseline.schedule.length - withExtra.schedule.length,
        investedValuePaise: investedValue,
        investedContributionsPaise,
        investedGrowthPaise: investedValue - investedContributionsPaise,
        investmentHorizonMonths: horizonMonths,
    };
}

export interface RetirementAgeRow {
    readonly retirementAge: number;
    readonly yearsToRetirement: number;
    readonly result: FireReadinessResult;
}

/**
 * Evaluates FIRE readiness at several caller-supplied retirement ages.
 * Each age is evaluated independently with the same portfolio, spending
 * and withdrawal assumptions; no age is recommended over another.
 */
export function analyzeRetirementAges({
    currentAge,
    retirementAges,
    currentPortfolioPaise,
    annualContributionPaise,
    expectedAnnualReturn,
    annualInflationRate,
    annualRetirementSpendingTodayPaise,
    withdrawalRate,
    contributionTiming = 'end',
}: {
    currentAge: number;
    retirementAges: readonly number[];
    currentPortfolioPaise: number;
    annualContributionPaise: number;
    expectedAnnualReturn: number;
    annualInflationRate: number;
    annualRetirementSpendingTodayPaise: number;
    withdrawalRate: number;
    contributionTiming?: 'beginning' | 'end';
}): readonly RetirementAgeRow[] {
    if (!Number.isInteger(currentAge) || currentAge < 0) {
        throw new RangeError('currentAge must be a non-negative integer.');
    }
    if (retirementAges.length === 0) {
        throw new RangeError('At least one retirement age is required.');
    }
    const seen = new Set<number>();
    return retirementAges.map((retirementAge) => {
        if (!Number.isInteger(retirementAge) || retirementAge <= currentAge) {
            throw new RangeError(
                'Each retirement age must be an integer greater than the current age.',
            );
        }
        if (seen.has(retirementAge)) {
            throw new RangeError(`Duplicate retirement age: ${String(retirementAge)}.`);
        }
        seen.add(retirementAge);
        const yearsToRetirement = retirementAge - currentAge;
        return {
            retirementAge,
            yearsToRetirement,
            result: calculateFireReadiness({
                currentPortfolio: currentPortfolioPaise,
                annualContribution: annualContributionPaise,
                yearsToRetirement,
                expectedAnnualReturn,
                annualInflationRate,
                annualRetirementSpendingToday: annualRetirementSpendingTodayPaise,
                withdrawalRate,
                contributionTiming,
            }),
        };
    });
}

export interface PlanningSensitivityScenario {
    readonly label: string;
    readonly projectedPaise: number;
    readonly targetPaise: number;
    readonly shortfallPaise: number;
    readonly isOnTrack: boolean;
}

export interface PlanningSensitivityAnalysis {
    readonly scenarios: readonly PlanningSensitivityScenario[];
    readonly onTrackCount: number;
    readonly scenarioCount: number;
    /** Base assumptions and the exact deltas actually applied (defaults included). */
    readonly assumptions: {
        readonly expectedAnnualReturn: number;
        readonly annualInflationRate: number;
        readonly returnDelta: number;
        readonly contributionDelta: number;
        readonly inflationDelta: number;
    };
    /**
     * Variations omitted because they would leave the valid range
     * (return at or below -100%, inflation below 0%), each named with
     * the value it would have taken; empty when the table is
     * symmetric. Omitted rows are never clamped, and
     * `onTrackCount`/`scenarioCount` count only evaluated rows, so
     * the denominator shrinks when this list is non-empty.
     */
    readonly omittedScenarios: readonly string[];
    /** How to read the rows: one-at-a-time variations, not bounds or probabilities. */
    readonly disclosure: string;
}

function variedInflationTargetPaise(
    targetPaise: number,
    baseInflationRate: number,
    variedInflationRate: number,
    months: number,
): number {
    const adjusted = Math.round(
        targetPaise *
            Math.pow((1 + variedInflationRate) / (1 + baseInflationRate), months / 12),
    );
    if (!Number.isSafeInteger(adjusted)) {
        throw new RangeError('The varied inflation target is outside the supported numeric range.');
    }
    return adjusted;
}

/**
 * Deterministic sensitivity analysis for one goal: the base projection
 * plus one-at-a-time variations of the return, the monthly contribution
 * and the inflation-adjusted target. The result counts how many of the
 * evaluated scenarios reach the target; it is not a probability, because
 * no return distribution is assumed.
 *
 * Deltas are caller-supplied with documented defaults: return ±1
 * percentage point, contribution ±10%, inflation ±1 percentage point.
 * The applied deltas are echoed in `assumptions` so a default is never
 * silent. Rows vary one assumption at a time; they are not
 * adverse/base/best cases or bounds on outcomes.
 *
 * Inflation rows move the nominal target by the delta only: the base
 * target is treated as already embedding base inflation over the
 * horizon, so the varied target is
 * target * ((1 + base + delta) / (1 + base))^(months/12). Applying the
 * absolute varied rate to the nominal target would double-count base
 * inflation (AUDIT-01 A01-C02-04).
 */
export function analyzePlanningSensitivity(
    goal: PlanningGoal,
    options: {
        asOfDate: Date;
        expectedAnnualReturn: number;
        annualInflationRate: number;
        returnDelta?: number;
        contributionDelta?: number;
        inflationDelta?: number;
    },
): PlanningSensitivityAnalysis {
    const validated = validatePlanningGoal(goal);
    const asOf = validatedAsOfDate(options.asOfDate);
    const expectedAnnualReturn = assertReturn('expectedAnnualReturn', options.expectedAnnualReturn);
    if (!Number.isFinite(options.annualInflationRate) || options.annualInflationRate < 0) {
        throw new RangeError('annualInflationRate must be a finite non-negative decimal.');
    }
    const returnDelta = options.returnDelta ?? 0.01;
    const contributionDelta = options.contributionDelta ?? 0.1;
    const inflationDelta = options.inflationDelta ?? 0.01;
    for (const [name, value] of [
        ['returnDelta', returnDelta],
        ['contributionDelta', contributionDelta],
        ['inflationDelta', inflationDelta],
    ] as const) {
        if (!Number.isFinite(value) || value < 0) {
            throw new RangeError(`${name} must be a finite non-negative decimal.`);
        }
    }
    if (contributionDelta > 1) {
        throw new RangeError(
            'contributionDelta must be at most 1: a larger delta would make the lowered ' +
            'contribution negative, which is not a sensitivity scenario.',
        );
    }
    const months = wholeMonthsBetween(asOf, validated.target);
    const base = projectPlanningGoal(goal, { asOfDate: asOf, expectedAnnualReturn });
    const scenario = (
        label: string,
        projectedPaise: number,
        targetPaise: number,
    ): PlanningSensitivityScenario => ({
        label,
        projectedPaise,
        targetPaise,
        shortfallPaise: Math.max(0, targetPaise - projectedPaise),
        isOnTrack: projectedPaise >= targetPaise,
    });
    const scenarios: PlanningSensitivityScenario[] = [
        scenario(
            `Base assumptions (return ${formatDeltaPercent(expectedAnnualReturn)}, ` +
                `inflation ${formatDeltaPercent(options.annualInflationRate)})`,
            base.projectedPaise,
            validated.targetAmountPaise,
        ),
        scenario(
            `Return +${(returnDelta * 100).toFixed(2)}pp (to ${formatDeltaPercent(expectedAnnualReturn + returnDelta)})`,
            projectPlanningGoal(goal, {
                asOfDate: asOf,
                expectedAnnualReturn: expectedAnnualReturn + returnDelta,
            }).projectedPaise,
            validated.targetAmountPaise,
        ),
    ];
    const omittedScenarios: string[] = [];
    // A lowered return below -100% is not a scenario at all: it is omitted
    // rather than reported with a substituted value, and named in
    // `omittedScenarios` so the asymmetry is disclosed in the result.
    if (expectedAnnualReturn - returnDelta > -1) {
        scenarios.push(
            scenario(
                `Return -${(returnDelta * 100).toFixed(2)}pp (to ${formatDeltaPercent(expectedAnnualReturn - returnDelta)})`,
                projectPlanningGoal(goal, {
                    asOfDate: asOf,
                    expectedAnnualReturn: expectedAnnualReturn - returnDelta,
                }).projectedPaise,
                validated.targetAmountPaise,
            ),
        );
    } else {
        omittedScenarios.push(
            `Return -${(returnDelta * 100).toFixed(2)}pp omitted: it would be ` +
                `${formatDeltaPercent(expectedAnnualReturn - returnDelta)} (at or below -100%), ` +
                'which is not a scenario; it was not clamped.',
        );
    }
    scenarios.push(
        scenario(
            `Contribution +${(contributionDelta * 100).toFixed(2)}% (to ${String(Math.round(validated.monthlyContributionPaise * (1 + contributionDelta)))} paise/month)`,
            projectPlanningGoal(
                {
                    ...validated,
                    monthlyContributionPaise: Math.round(
                        validated.monthlyContributionPaise * (1 + contributionDelta),
                    ),
                },
                { asOfDate: asOf, expectedAnnualReturn },
            ).projectedPaise,
            validated.targetAmountPaise,
        ),
        scenario(
            `Contribution -${(contributionDelta * 100).toFixed(2)}% (to ${String(Math.round(validated.monthlyContributionPaise * (1 - contributionDelta)))} paise/month)`,
            projectPlanningGoal(
                {
                    ...validated,
                    monthlyContributionPaise: Math.round(
                        validated.monthlyContributionPaise * (1 - contributionDelta),
                    ),
                },
                { asOfDate: asOf, expectedAnnualReturn },
            ).projectedPaise,
            validated.targetAmountPaise,
        ),
        scenario(
            `Inflation +${(inflationDelta * 100).toFixed(2)}pp on target ` +
                `(${formatDeltaPercent(options.annualInflationRate)} to ` +
                `${formatDeltaPercent(options.annualInflationRate + inflationDelta)}; delta only)`,
            base.projectedPaise,
            variedInflationTargetPaise(
                validated.targetAmountPaise,
                options.annualInflationRate,
                options.annualInflationRate + inflationDelta,
                months,
            ),
        ),
    );
    // Symmetric lowered-inflation row when it stays within the valid
    // non-negative range; omitted (never clamped) below 0% and named
    // in `omittedScenarios`.
    if (options.annualInflationRate - inflationDelta >= 0) {
        scenarios.push(
            scenario(
                `Inflation -${(inflationDelta * 100).toFixed(2)}pp on target ` +
                    `(${formatDeltaPercent(options.annualInflationRate)} to ` +
                    `${formatDeltaPercent(options.annualInflationRate - inflationDelta)}; delta only)`,
                base.projectedPaise,
                variedInflationTargetPaise(
                    validated.targetAmountPaise,
                    options.annualInflationRate,
                    options.annualInflationRate - inflationDelta,
                    months,
                ),
            ),
        );
    } else {
        omittedScenarios.push(
            `Inflation -${(inflationDelta * 100).toFixed(2)}pp omitted: it would be ` +
                `${formatDeltaPercent(options.annualInflationRate - inflationDelta)} (below 0%); ` +
                'it was not clamped to 0%.',
        );
    }
    return {
        scenarios,
        onTrackCount: scenarios.filter((item) => item.isOnTrack).length,
        scenarioCount: scenarios.length,
        assumptions: {
            expectedAnnualReturn,
            annualInflationRate: options.annualInflationRate,
            returnDelta,
            contributionDelta,
            inflationDelta,
        },
        omittedScenarios,
        disclosure:
            'One assumption varied at a time around the stated base; rows are not ' +
            'adverse/best-case bounds, a combined stress, or probabilities. Inflation ' +
            'rows move the nominal target by the delta only (base inflation is treated ' +
            'as already embedded in the target). ' +
            (omittedScenarios.length === 0
                ? 'No variation was omitted. '
                : `Omitted, not clamped: ${omittedScenarios.join(' ')} ` +
                  'onTrackCount/scenarioCount count only the evaluated rows, so the ' +
                  'denominator excludes the omitted variation(s). ') +
            'Simulation under stated assumptions, not a forecast or guarantee.',
    };
}

export interface PlanningSavingsRate {
    readonly monthlySavingsPaise: number;
    /** Savings rate as a decimal of income, or null when monthly income is zero. */
    readonly savingsRate: number | null;
}

/** Savings rate from monthly income and expenses, in integer paise. */
export function calculatePlanningSavingsRate({
    monthlyIncomePaise,
    monthlyExpensesPaise,
}: {
    monthlyIncomePaise: number;
    monthlyExpensesPaise: number;
}): PlanningSavingsRate {
    assertIntegerPaise('monthlyIncomePaise', monthlyIncomePaise, { allowZero: true });
    assertIntegerPaise('monthlyExpensesPaise', monthlyExpensesPaise, { allowZero: true });
    return {
        monthlySavingsPaise: monthlyIncomePaise - monthlyExpensesPaise,
        savingsRate:
            monthlyIncomePaise === 0
                ? null
                : (monthlyIncomePaise - monthlyExpensesPaise) / monthlyIncomePaise,
    };
}

/** Whole calendar months from the as-of date to the target date (never negative). */
export function wholeMonthsBetween(asOfDate: Date, targetDate: Date): number {
    const months =
        (targetDate.getUTCFullYear() - asOfDate.getUTCFullYear()) * 12 +
        (targetDate.getUTCMonth() - asOfDate.getUTCMonth()) -
        (targetDate.getUTCDate() < asOfDate.getUTCDate() ? 1 : 0);
    return Math.max(0, months);
}

function monthlyRateFromAnnual(annualRate: number): number {
    return Math.pow(1 + annualRate, 1 / 12) - 1;
}

function formatDeltaPercent(rate: number): string {
    return `${(rate * 100).toFixed(2)}%`;
}

function formatDate(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function validatedAsOfDate(value: Date): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError('asOfDate must be a valid Date.');
    }
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

function parseTargetDate(value: string): Date {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new RangeError('targetDate must be a valid calendar date in YYYY-MM-DD format.');
    }
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError('targetDate must be a valid calendar date in YYYY-MM-DD format.');
    }
    return date;
}

function assertIntegerPaise(name: string, value: number, options: { allowZero: boolean }): void {
    if (!Number.isInteger(value) || value < 0 || (!options.allowZero && value === 0)) {
        throw new RangeError(
            `${name} must be an integer number of paise${options.allowZero ? ' greater than or equal to zero' : ' greater than zero'}.`,
        );
    }
}

function assertReturn(name: string, value: number): number {
    if (!Number.isFinite(value) || value <= -1) {
        throw new RangeError(`${name} must be a finite decimal greater than -1.`);
    }
    return value;
}

interface ValidatedPlanningGoal extends PlanningGoal {
    readonly target: Date;
}

function validatePlanningGoal(goal: PlanningGoal): ValidatedPlanningGoal {
    if (typeof goal.id !== 'string' || goal.id.trim().length === 0) {
        throw new RangeError('Planning goal id must be a non-empty string.');
    }
    if (typeof goal.name !== 'string' || goal.name.trim().length === 0 || goal.name.length > 80) {
        throw new RangeError(
            'Planning goal name must be a non-empty string of at most 80 characters.',
        );
    }
    if (!PLANNING_GOAL_PRIORITIES.includes(goal.priority)) {
        throw new RangeError('Planning goal priority must be "high", "medium", or "low".');
    }
    assertIntegerPaise('targetAmountPaise', goal.targetAmountPaise, { allowZero: false });
    assertIntegerPaise('currentAmountPaise', goal.currentAmountPaise, { allowZero: true });
    assertIntegerPaise('monthlyContributionPaise', goal.monthlyContributionPaise, {
        allowZero: true,
    });
    if (
        !Number.isFinite(goal.annualContributionGrowthRate) ||
        goal.annualContributionGrowthRate < 0
    ) {
        throw new RangeError('annualContributionGrowthRate must be a finite non-negative decimal.');
    }
    const target = parseTargetDate(goal.targetDate);
    return { ...goal, target };
}
