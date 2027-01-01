import {
    MAX_PLANNING_MONTHS,
    PLANNING_GOAL_PRIORITIES,
    wholeMonthsBetween,
    type PlanningGoalPriority,
} from './FinancialPlanning.js';
import { calculateGoalProgress } from './GoalProgress.js';

/**
 * Goal earmarking and conflict analysis, v1 (WP30-11).
 *
 * Package-level, deterministic analysis over caller-supplied allocations:
 * existing assets and planned monthly contributions are explicitly
 * earmarked to goals, and the analyzer reports funding progress plus the
 * conflicts those earmarks create (an asset promised beyond 100%, goals
 * competing for the same monthly cash flow, and shortfalls at each
 * goal's target date).
 *
 * Boundaries, by design:
 * - No return, inflation, tax, or fee assumption is invented or applied.
 *   Projected funding is earmarked value plus scheduled contributions
 *   only. Callers who want a return scenario use the canonical planning
 *   projection (`projectPlanningGoal`) with their own labelled return;
 *   this module is not a second FIRE/planning engine.
 * - Missing data is never treated as zero. An asset with no valuation
 *   (`valuePaise: null`), an omitted contribution plan, or unknown
 *   monthly cash-flow capacity makes the affected figures `null`
 *   (unknown), with a conflict explaining why.
 * - The same asset cannot be counted twice. Earmarks claiming more than
 *   100% of an asset are refused by default; in `report` mode the excess
 *   is flagged and only the recognised portion (allocated in caller
 *   priority order) counts toward goal funding.
 * - Priority order (high, then medium, then low; then earlier target
 *   date; then goal id) is the caller's stated order. It is used only to
 *   show how scarce asset value / cash flow would be absorbed; it is not
 *   a recommendation to fund one goal over another.
 *
 * All monetary values are integer paise (INR), matching
 * `FinancialPlanning.ts`. UI/API wiring is a follow-up: the dashboard
 * and serve surfaces are owned by other work packages, so v1 ships the
 * calculator, its public exports, tests, and documentation only.
 */

export const GOAL_EARMARKING_ASSUMPTIONS: readonly string[] = [
    'No investment return, inflation, tax, or fee is assumed: projected funding is earmarked asset value plus scheduled contributions only.',
    'Basis-point earmarks are converted to paise by rounding down, so recognised earmarks never exceed the asset value through rounding.',
    'Contributions are whole monthly amounts counted for whole calendar months from the later of the as-of date and the contribution start date to the earlier of the contribution end date and the goal target date, with no annual growth.',
    'Priority order is high, then medium, then low, then earlier target date, then goal id. It shows how scarce asset value and cash flow would be absorbed; it is not a recommendation.',
    'Missing valuations, an omitted contribution plan, and unknown cash-flow capacity are reported as unknown (null), never as zero.',
    'monthlyPaceNeededPaise is the total no-return monthly pace over the whole months to the target date, before already-scheduled contributions; it is not an additional amount on top of them.',
    'A goal whose known recognised earmarks already meet its target is funded even when another earmark or the contribution plan is unknown; unknown figures stay null.',
    'Cash-flow conflict segments follow the counted-month convention: a contribution competes in the calendar month its counted window starts and for each counted whole month after that.',
];

export interface EarmarkingGoal {
    /** Stable identifier unique within one analysis request. */
    readonly id: string;
    readonly name: string;
    readonly priority: PlanningGoalPriority;
    /** Nominal amount needed on the target date, in integer paise, greater than zero. */
    readonly targetAmountPaise: number;
    /** Target date in YYYY-MM-DD format. */
    readonly targetDate: string;
}

export interface EarmarkableAsset {
    /** Stable identifier unique within one analysis request. */
    readonly id: string;
    readonly label?: string;
    /**
     * Current value in integer paise, or `null` when no valuation is
     * available. `null` is unknown, not zero.
     */
    readonly valuePaise: number | null;
}

/**
 * An explicit caller allocation of one asset to one goal. Exactly one of
 * `allocationBasisPoints` (1..10000, where 10000 is 100%) and
 * `amountPaise` (a fixed integer-paise amount) must be supplied.
 */
export interface AssetEarmark {
    readonly assetId: string;
    readonly goalId: string;
    readonly allocationBasisPoints?: number;
    readonly amountPaise?: number;
}

/**
 * An explicit caller plan to contribute a fixed monthly amount to a
 * goal. `startDate` defaults to the as-of date and `endDate` to the
 * goal's target date; both are YYYY-MM-DD when supplied.
 */
export interface ContributionEarmark {
    readonly goalId: string;
    readonly monthlyAmountPaise: number;
    readonly startDate?: string;
    readonly endDate?: string;
}

export interface GoalEarmarkingInput {
    readonly asOfDate: Date;
    readonly goals: readonly EarmarkingGoal[];
    readonly assets: readonly EarmarkableAsset[];
    readonly assetEarmarks: readonly AssetEarmark[];
    /**
     * Planned contributions. Omit (`undefined`) when no contribution
     * plan is known: projected funding is then unknown. Pass an empty
     * array to state explicitly that there are no planned contributions.
     */
    readonly contributionEarmarks?: readonly ContributionEarmark[];
    /**
     * Monthly cash flow available for goal contributions, in integer
     * paise. Omit or pass `null` when unknown: cash-flow competition is
     * then reported as unverifiable, never as zero capacity.
     */
    readonly monthlyCashflowPaise?: number | null;
    /**
     * What to do when earmarks claim more than 100% of an asset.
     * `refuse` (default) throws, fail-closed. `report` returns an
     * `asset-over-earmarked` conflict and recognises earmarks only up
     * to the asset value, in caller priority order.
     */
    readonly onOverAllocation?: 'refuse' | 'report';
}

/**
 * Funding status. `funded` / `on-track-by-contributions` are also
 * reported when the known recognised subtotal (plus known scheduled
 * contributions) already proves the target, even if another figure is
 * unknown. `on-track-by-contributions` describes arithmetic only: if
 * those contributions over-commit monthly cash flow, a separate
 * `cashflow-overcommitted` conflict says so and must be read with it.
 */
export type GoalFundingStatus =
    'funded' | 'on-track-by-contributions' | 'shortfall' | 'overdue-shortfall' | 'unknown';

export interface GoalEarmarkDetail {
    readonly assetId: string;
    readonly allocationBasisPoints: number | null;
    /** Amount claimed by this earmark, or null when the asset value is unknown. */
    readonly claimedPaise: number | null;
    /** Amount counted toward the goal after the 100% cap, or null when unknown. */
    readonly recognisedPaise: number | null;
    /** Claimed amount above the asset's remaining value (report mode), else 0/null. */
    readonly excessPaise: number | null;
}

export interface GoalFundingAnalysis {
    readonly goalId: string;
    readonly goalName: string;
    readonly priority: PlanningGoalPriority;
    readonly targetDate: string;
    readonly targetAmountPaise: number;
    readonly earmarks: readonly GoalEarmarkDetail[];
    /** Sum of recognised earmarks with known values (a partial subtotal when unknown). */
    readonly knownEarmarkedPaise: number;
    /** Recognised earmarked value, or null when any earmarked asset has no valuation. */
    readonly earmarkedPaise: number | null;
    /** Earmarked value as a percentage of target (uncapped), or null when unknown. */
    readonly progressPercent: number | null;
    /** Target minus earmarked value, floored at zero, or null when unknown. */
    readonly remainingPaise: number | null;
    /** Earmarked value above target, or null when unknown. */
    readonly excessAboveTargetPaise: number | null;
    /** Scheduled contributions counted toward this goal, or null when no plan was supplied. */
    readonly scheduledContributionsPaise: number | null;
    /** Earmarked value plus scheduled contributions (no returns), or null when unknown. */
    readonly projectedPaise: number | null;
    /** Target minus projected funding at the target date, floored at zero, or null when unknown. */
    readonly shortfallAtTargetPaise: number | null;
    /**
     * Whole-paise TOTAL monthly pace that would close the remaining gap
     * by the target date with no returns: remaining amount divided by
     * the whole months to the target date (the same counted-month
     * convention as scheduled contributions), rounded up. It is the
     * total pace before already-scheduled contributions, not an
     * additional amount on top of them. Null when the earmarked value
     * is unknown, or when no whole month remains and a gap remains.
     */
    readonly monthlyPaceNeededPaise: number | null;
    readonly monthsToTarget: number;
    readonly isOverdue: boolean;
    readonly status: GoalFundingStatus;
}

export interface AssetEarmarkingAnalysis {
    readonly assetId: string;
    readonly label: string | null;
    readonly valuePaise: number | null;
    /**
     * Basis-point portion claimed, summed over basis-point earmarks
     * only (0 when none). Fixed-amount earmarks are not converted;
     * the basis-point portion alone must stay within 10000 even when
     * mixed with fixed amounts or the asset is unvalued.
     */
    readonly claimedBasisPoints: number;
    readonly knownClaimedPaise: number;
    readonly recognisedPaise: number | null;
    /** Value not earmarked to any goal, or null when the value is unknown. */
    readonly unearmarkedPaise: number | null;
    readonly goalIds: readonly string[];
}

export interface CashflowAllocation {
    readonly goalId: string;
    /** Monthly contributions active in the as-of month. */
    readonly requestedMonthlyPaise: number;
    /**
     * Portion of the requested amount the stated cash-flow capacity
     * covers when capacity is absorbed in caller priority order, or
     * null when capacity is unknown.
     */
    readonly fundedMonthlyPaise: number | null;
    readonly unfundedMonthlyPaise: number | null;
}

export type GoalEarmarkingConflictKind =
    | 'asset-over-earmarked'
    | 'unverifiable-asset-allocation'
    | 'missing-asset-valuation'
    | 'cashflow-overcommitted'
    | 'missing-cashflow-capacity'
    | 'goal-shortfall-at-target-date'
    | 'earmarked-above-target'
    | 'contribution-outside-goal-window';

export interface GoalEarmarkingConflict {
    readonly kind: GoalEarmarkingConflictKind;
    readonly assetId: string | null;
    readonly goalIds: readonly string[];
    /** Human-readable, deterministic explanation with the figures involved. */
    readonly detail: string;
    readonly excessPaise: number | null;
    readonly excessBasisPoints: number | null;
    /** First month (YYYY-MM) of a cash-flow conflict segment, else null. */
    readonly periodStart: string | null;
    /** Last month (YYYY-MM) of a cash-flow conflict segment, else null. */
    readonly periodEnd: string | null;
}

export interface GoalEarmarkingAnalysis {
    readonly asOfDate: string;
    readonly assumptions: readonly string[];
    readonly goals: readonly GoalFundingAnalysis[];
    readonly assets: readonly AssetEarmarkingAnalysis[];
    readonly cashflowAllocations: readonly CashflowAllocation[];
    readonly conflicts: readonly GoalEarmarkingConflict[];
    readonly totals: {
        readonly targetAmountPaise: number;
        readonly knownEarmarkedPaise: number;
        /** Null when any earmarked asset has no valuation. */
        readonly earmarkedPaise: number | null;
        /** Sum of known asset values not earmarked to any goal. */
        readonly knownUnearmarkedPaise: number;
        readonly unknownValuationAssetCount: number;
        /** Monthly contributions active in the as-of month, or null when no plan was supplied. */
        readonly activeMonthlyContributionsPaise: number | null;
        readonly monthlyCashflowPaise: number | null;
    };
}

const PRIORITY_RANK: Readonly<Record<PlanningGoalPriority, number>> = {
    high: 0,
    medium: 1,
    low: 2,
};

interface ValidatedGoal extends EarmarkingGoal {
    readonly target: Date;
}

interface ValidatedContribution {
    readonly goalId: string;
    readonly monthlyAmountPaise: number;
    readonly start: Date;
    readonly end: Date;
    readonly countedMonths: number;
    /** Month index (from the as-of month) of the first counted month. */
    readonly firstCountedMonthIndex: number;
    readonly activeAtAsOf: boolean;
    readonly outsideWindow: boolean;
}

/**
 * Analyses explicit asset/contribution earmarks against goals.
 *
 * @throws RangeError on invalid input, unknown goal/asset references,
 * duplicate identifiers or duplicate asset-to-goal earmarks, and (in the
 * default `refuse` mode) earmarks claiming more than 100% of an asset.
 */
export function analyzeGoalEarmarking(input: GoalEarmarkingInput): GoalEarmarkingAnalysis {
    const asOf = validatedAsOfDate(input.asOfDate);
    const onOverAllocation: string = input.onOverAllocation ?? 'refuse';
    if (onOverAllocation !== 'refuse' && onOverAllocation !== 'report') {
        throw new RangeError('onOverAllocation must be "refuse" or "report".');
    }
    const goals = validateGoals(input.goals);
    const goalById = new Map(goals.map((goal) => [goal.id, goal]));
    const assets = validateAssets(input.assets);
    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    const earmarks = validateAssetEarmarks(input.assetEarmarks, goalById, assetById);
    const contributionsKnown = input.contributionEarmarks !== undefined;
    const contributions = contributionsKnown
        ? validateContributions(input.contributionEarmarks, goalById, asOf)
        : [];
    const monthlyCashflowPaise = validateCashflow(input.monthlyCashflowPaise);

    const conflicts: GoalEarmarkingConflict[] = [];

    // --- Asset earmarks: claim, cap at 100%, recognise in priority order.
    const detailsByGoal = new Map<string, GoalEarmarkDetail[]>(goals.map((goal) => [goal.id, []]));
    const assetAnalyses: AssetEarmarkingAnalysis[] = [];
    let anyUnknownEarmarkedValue = false;

    for (const asset of assets) {
        const assetEarmarks = earmarks
            .filter((earmark) => earmark.assetId === asset.id)
            .sort((a, b) =>
                compareGoals(requireGoal(goalById, a.goalId), requireGoal(goalById, b.goalId)),
            );
        const goalIds = assetEarmarks.map((earmark) => earmark.goalId);
        const allBasisPoints = assetEarmarks.every(
            (earmark) => earmark.allocationBasisPoints !== undefined,
        );
        // The basis-point portion is always summed on its own (review
        // P1): mixing in a fixed amount, or lacking a valuation, must
        // not let basis-point claims beyond 100% escape refusal.
        const claimedBasisPoints = assetEarmarks.reduce(
            (sum, earmark) => sum + (earmark.allocationBasisPoints ?? 0),
            0,
        );

        let knownClaimedPaise = 0;
        let recognisedTotal = 0;
        let remainingValue = asset.valuePaise;
        let excessPaise = 0;
        let hasUnknownClaim = false;

        for (const earmark of assetEarmarks) {
            const claimedPaise =
                earmark.amountPaise ??
                (asset.valuePaise === null
                    ? null
                    : Math.floor(
                          (asset.valuePaise * (earmark.allocationBasisPoints ?? 0)) / 10_000,
                      ));
            if (claimedPaise === null) {
                hasUnknownClaim = true;
                requireDetails(detailsByGoal, earmark.goalId).push({
                    assetId: asset.id,
                    allocationBasisPoints: earmark.allocationBasisPoints ?? null,
                    claimedPaise: null,
                    recognisedPaise: null,
                    excessPaise: null,
                });
                continue;
            }
            knownClaimedPaise += claimedPaise;
            if (remainingValue === null) {
                // No valuation: the claim is stated, but whether the
                // asset covers it cannot be verified, so nothing is
                // recognised toward funding (unknown, not the claim).
                hasUnknownClaim = true;
                requireDetails(detailsByGoal, earmark.goalId).push({
                    assetId: asset.id,
                    allocationBasisPoints: earmark.allocationBasisPoints ?? null,
                    claimedPaise,
                    recognisedPaise: null,
                    excessPaise: null,
                });
                continue;
            }
            const recognisedPaise = Math.min(claimedPaise, remainingValue);
            const excess = claimedPaise - recognisedPaise;
            excessPaise += excess;
            recognisedTotal += recognisedPaise;
            remainingValue -= recognisedPaise;
            requireDetails(detailsByGoal, earmark.goalId).push({
                assetId: asset.id,
                allocationBasisPoints: earmark.allocationBasisPoints ?? null,
                claimedPaise,
                recognisedPaise,
                excessPaise: excess,
            });
        }

        const excessBasisPoints = Math.max(0, claimedBasisPoints - 10_000);
        const overEarmarked = excessBasisPoints > 0 || excessPaise > 0;
        if (overEarmarked) {
            if (onOverAllocation === 'refuse') {
                throw new RangeError(
                    `Asset "${asset.id}" is earmarked beyond 100%: ` +
                        (excessBasisPoints > 0
                            ? `${String(claimedBasisPoints)} basis points claimed across goals ${goalIds.join(', ')}.`
                            : `${String(knownClaimedPaise)} paise claimed against a value of ${String(asset.valuePaise)} paise across goals ${goalIds.join(', ')}.`),
                );
            }
            conflicts.push({
                kind: 'asset-over-earmarked',
                assetId: asset.id,
                goalIds,
                detail:
                    `Asset "${asset.id}" is claimed beyond 100% by goals ${goalIds.join(', ')}; ` +
                    'only the recognised portion, allocated in caller priority order, counts toward funding.',
                excessPaise: asset.valuePaise === null ? null : excessPaise,
                excessBasisPoints,
                periodStart: null,
                periodEnd: null,
            });
        }

        if (asset.valuePaise === null && assetEarmarks.length > 0) {
            anyUnknownEarmarkedValue = true;
            conflicts.push({
                kind: 'missing-asset-valuation',
                assetId: asset.id,
                goalIds,
                detail:
                    `Asset "${asset.id}" has no valuation, so the amount earmarked to goals ` +
                    `${goalIds.join(', ')} is unknown, not zero.`,
                excessPaise: null,
                excessBasisPoints: null,
                periodStart: null,
                periodEnd: null,
            });
            // A fixed-amount claim (alone or mixed with basis points)
            // cannot be checked against 100% without a valuation.
            if (!allBasisPoints) {
                conflicts.push({
                    kind: 'unverifiable-asset-allocation',
                    assetId: asset.id,
                    goalIds,
                    detail:
                        `Asset "${asset.id}" has fixed-amount earmarks but no valuation, so ` +
                        'whether total claims stay within 100% cannot be verified.',
                    excessPaise: null,
                    excessBasisPoints: null,
                    periodStart: null,
                    periodEnd: null,
                });
            }
        }

        assetAnalyses.push({
            assetId: asset.id,
            label: asset.label ?? null,
            valuePaise: asset.valuePaise,
            claimedBasisPoints,
            knownClaimedPaise,
            recognisedPaise: hasUnknownClaim ? null : recognisedTotal,
            unearmarkedPaise: asset.valuePaise === null ? null : asset.valuePaise - recognisedTotal,
            goalIds,
        });
    }

    // --- Contributions: scheduled totals and window conflicts.
    const scheduledByGoal = new Map<string, number>(goals.map((goal) => [goal.id, 0]));
    for (const contribution of contributions) {
        scheduledByGoal.set(
            contribution.goalId,
            (scheduledByGoal.get(contribution.goalId) ?? 0) +
                contribution.monthlyAmountPaise * contribution.countedMonths,
        );
        if (contribution.outsideWindow) {
            conflicts.push({
                kind: 'contribution-outside-goal-window',
                assetId: null,
                goalIds: [contribution.goalId],
                detail:
                    `A monthly contribution of ${String(contribution.monthlyAmountPaise)} paise to goal ` +
                    `"${contribution.goalId}" falls outside the window ending at its target date ` +
                    `${requireGoal(goalById, contribution.goalId).targetDate} and counts 0 toward that goal.`,
                excessPaise: null,
                excessBasisPoints: null,
                periodStart: null,
                periodEnd: null,
            });
        }
    }

    // --- Per-goal funding progress (canonical goal-progress arithmetic).
    const goalAnalyses: GoalFundingAnalysis[] = goals.map((goal) => {
        const earmarkDetails = [...(detailsByGoal.get(goal.id) ?? [])].sort((a, b) =>
            a.assetId.localeCompare(b.assetId),
        );
        const knownEarmarkedPaise = earmarkDetails.reduce(
            (sum, detail) => sum + (detail.recognisedPaise ?? 0),
            0,
        );
        const hasUnknown = earmarkDetails.some((detail) => detail.recognisedPaise === null);
        const earmarkedPaise = hasUnknown ? null : knownEarmarkedPaise;
        const scheduledContributionsPaise = contributionsKnown
            ? (scheduledByGoal.get(goal.id) ?? 0)
            : null;
        const projectedPaise =
            earmarkedPaise === null || scheduledContributionsPaise === null
                ? null
                : earmarkedPaise + scheduledContributionsPaise;
        const monthsToTarget = wholeMonthsBetween(asOf, goal.target);
        const isOverdue = goal.target.getTime() < asOf.getTime();

        let progressPercent: number | null = null;
        let remainingPaise: number | null = null;
        let excessAboveTargetPaise: number | null = null;
        let monthlyPaceNeededPaise: number | null = null;
        if (earmarkedPaise !== null) {
            // Noon UTC keeps the canonical calculator's local-calendar
            // reading on the intended date in half-hour-offset zones.
            const progress = calculateGoalProgress({
                targetAmount: goal.targetAmountPaise,
                currentAmount: earmarkedPaise,
                targetDate: goal.targetDate,
                asOfDate: new Date(asOf.getTime() + 12 * 3_600_000),
            });
            progressPercent = progress.progressPercent;
            remainingPaise = progress.amountRemaining;
            excessAboveTargetPaise = Math.max(0, earmarkedPaise - goal.targetAmountPaise);
            // Pace uses this module's counted whole months (review
            // P1), not the canonical calculator's average-month
            // horizon, which can count a 31-day horizon as two
            // months while only one monthly contribution fits.
            monthlyPaceNeededPaise =
                remainingPaise === 0
                    ? 0
                    : monthsToTarget > 0
                      ? Math.ceil(remainingPaise / monthsToTarget)
                      : null;
            if (excessAboveTargetPaise > 0) {
                conflicts.push({
                    kind: 'earmarked-above-target',
                    assetId: null,
                    goalIds: [goal.id],
                    detail:
                        `Goal "${goal.id}" is earmarked ${String(excessAboveTargetPaise)} paise above ` +
                        'its target; that excess is not available to other goals until re-earmarked.',
                    excessPaise: excessAboveTargetPaise,
                    excessBasisPoints: null,
                    periodStart: null,
                    periodEnd: null,
                });
            }
        }

        const shortfallAtTargetPaise =
            projectedPaise === null ? null : Math.max(0, goal.targetAmountPaise - projectedPaise);
        if (shortfallAtTargetPaise !== null && shortfallAtTargetPaise > 0) {
            conflicts.push({
                kind: 'goal-shortfall-at-target-date',
                assetId: null,
                goalIds: [goal.id],
                detail:
                    `Goal "${goal.id}" is projected ${String(shortfallAtTargetPaise)} paise short of its ` +
                    `${String(goal.targetAmountPaise)} paise target on ${goal.targetDate} ` +
                    '(earmarked value plus scheduled contributions, no returns assumed).',
                excessPaise: null,
                excessBasisPoints: null,
                periodStart: null,
                periodEnd: null,
            });
        }

        // Proven funding is not erased by an unknown elsewhere
        // (review fix): the known recognised subtotal is real money
        // already earmarked, so meeting the target on known figures
        // alone is funded/on-track even when another earmark is
        // unvalued or the contribution plan was omitted. The unknown
        // figures themselves stay null above.
        const status: GoalFundingStatus =
            knownEarmarkedPaise >= goal.targetAmountPaise
                ? 'funded'
                : scheduledContributionsPaise !== null &&
                    knownEarmarkedPaise + scheduledContributionsPaise >= goal.targetAmountPaise
                  ? 'on-track-by-contributions'
                  : earmarkedPaise === null || projectedPaise === null
                    ? 'unknown'
                    : isOverdue
                      ? 'overdue-shortfall'
                      : 'shortfall';

        return {
            goalId: goal.id,
            goalName: goal.name,
            priority: goal.priority,
            targetDate: goal.targetDate,
            targetAmountPaise: goal.targetAmountPaise,
            earmarks: earmarkDetails,
            knownEarmarkedPaise,
            earmarkedPaise,
            progressPercent,
            remainingPaise,
            excessAboveTargetPaise,
            scheduledContributionsPaise,
            projectedPaise,
            shortfallAtTargetPaise,
            monthlyPaceNeededPaise,
            monthsToTarget,
            isOverdue: isOverdue && status !== 'funded',
            status,
        };
    });

    // --- Cash-flow competition over the contribution horizon.
    const cashflowAllocations = buildCashflowAllocations(
        goals,
        contributions,
        contributionsKnown,
        monthlyCashflowPaise,
    );
    if (contributionsKnown && contributions.length > 0) {
        if (monthlyCashflowPaise === null) {
            conflicts.push({
                kind: 'missing-cashflow-capacity',
                assetId: null,
                goalIds: [...new Set(contributions.map((item) => item.goalId))].sort(),
                detail:
                    'Monthly cash-flow capacity is unknown, so whether the scheduled ' +
                    'contributions compete for the same cash flow cannot be verified.',
                excessPaise: null,
                excessBasisPoints: null,
                periodStart: null,
                periodEnd: null,
            });
        } else {
            conflicts.push(...cashflowConflicts(asOf, contributions, monthlyCashflowPaise));
        }
    }

    conflicts.sort(compareConflicts);

    const knownEarmarkedPaise = goalAnalyses.reduce(
        (sum, goal) => sum + goal.knownEarmarkedPaise,
        0,
    );
    return {
        asOfDate: formatDate(asOf),
        assumptions: GOAL_EARMARKING_ASSUMPTIONS,
        goals: goalAnalyses,
        assets: assetAnalyses,
        cashflowAllocations,
        conflicts,
        totals: {
            targetAmountPaise: goals.reduce((sum, goal) => sum + goal.targetAmountPaise, 0),
            knownEarmarkedPaise,
            earmarkedPaise: anyUnknownEarmarkedValue ? null : knownEarmarkedPaise,
            knownUnearmarkedPaise: assetAnalyses.reduce(
                (sum, asset) => sum + (asset.unearmarkedPaise ?? 0),
                0,
            ),
            unknownValuationAssetCount: assets.filter((asset) => asset.valuePaise === null).length,
            activeMonthlyContributionsPaise: contributionsKnown
                ? contributions
                      .filter((item) => item.activeAtAsOf)
                      .reduce((sum, item) => sum + item.monthlyAmountPaise, 0)
                : null,
            monthlyCashflowPaise,
        },
    };
}

function requireGoal(goalById: ReadonlyMap<string, ValidatedGoal>, goalId: string): ValidatedGoal {
    const goal = goalById.get(goalId);
    if (goal === undefined) {
        throw new RangeError(`Unknown goal: ${goalId}.`);
    }
    return goal;
}

function requireDetails(
    detailsByGoal: ReadonlyMap<string, GoalEarmarkDetail[]>,
    goalId: string,
): GoalEarmarkDetail[] {
    const details = detailsByGoal.get(goalId);
    if (details === undefined) {
        throw new RangeError(`Unknown goal: ${goalId}.`);
    }
    return details;
}

function compareGoals(a: ValidatedGoal, b: ValidatedGoal): number {
    return (
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        a.target.getTime() - b.target.getTime() ||
        a.id.localeCompare(b.id)
    );
}

function compareConflicts(a: GoalEarmarkingConflict, b: GoalEarmarkingConflict): number {
    return (
        a.kind.localeCompare(b.kind) ||
        (a.assetId ?? '').localeCompare(b.assetId ?? '') ||
        a.goalIds.join(',').localeCompare(b.goalIds.join(',')) ||
        (a.periodStart ?? '').localeCompare(b.periodStart ?? '')
    );
}

function buildCashflowAllocations(
    goals: readonly ValidatedGoal[],
    contributions: readonly ValidatedContribution[],
    contributionsKnown: boolean,
    monthlyCashflowPaise: number | null,
): CashflowAllocation[] {
    const requestedByGoal = new Map<string, number>(goals.map((goal) => [goal.id, 0]));
    if (contributionsKnown) {
        for (const contribution of contributions) {
            if (contribution.activeAtAsOf) {
                requestedByGoal.set(
                    contribution.goalId,
                    (requestedByGoal.get(contribution.goalId) ?? 0) +
                        contribution.monthlyAmountPaise,
                );
            }
        }
    }
    let remainingCapacity = monthlyCashflowPaise;
    const fundedByGoal = new Map<string, number | null>();
    for (const goal of [...goals].sort(compareGoals)) {
        const requested = requestedByGoal.get(goal.id) ?? 0;
        if (remainingCapacity === null) {
            fundedByGoal.set(goal.id, null);
        } else {
            const funded = Math.min(requested, remainingCapacity);
            remainingCapacity -= funded;
            fundedByGoal.set(goal.id, funded);
        }
    }
    return goals.map((goal) => {
        const requestedMonthlyPaise = requestedByGoal.get(goal.id) ?? 0;
        const fundedMonthlyPaise = fundedByGoal.get(goal.id) ?? null;
        return {
            goalId: goal.id,
            requestedMonthlyPaise,
            fundedMonthlyPaise,
            unfundedMonthlyPaise:
                fundedMonthlyPaise === null ? null : requestedMonthlyPaise - fundedMonthlyPaise,
        };
    });
}

/**
 * Groups consecutive months with the same over-committed total and goal
 * set into one conflict segment each, from the as-of month to the last
 * counted contribution month.
 */
function cashflowConflicts(
    asOf: Date,
    contributions: readonly ValidatedContribution[],
    monthlyCashflowPaise: number,
): GoalEarmarkingConflict[] {
    const horizonMonths = Math.max(
        0,
        ...contributions.map(
            (contribution) => contribution.firstCountedMonthIndex + contribution.countedMonths,
        ),
    );
    if (horizonMonths > MAX_PLANNING_MONTHS) {
        throw new RangeError(
            `Contribution horizon must not exceed ${String(MAX_PLANNING_MONTHS)} months.`,
        );
    }

    interface Segment {
        startMonth: number;
        endMonth: number;
        committedPaise: number;
        goalIds: string[];
    }
    const segments: Segment[] = [];
    for (let month = 0; month < horizonMonths; month += 1) {
        // Activity follows the counted-month convention (review fix):
        // a contribution starting mid-month competes in that calendar
        // month and for each counted whole month, exactly the months
        // its scheduled total credits.
        const active = contributions.filter(
            (contribution) =>
                month >= contribution.firstCountedMonthIndex &&
                month < contribution.firstCountedMonthIndex + contribution.countedMonths,
        );
        const committedPaise = active.reduce((sum, item) => sum + item.monthlyAmountPaise, 0);
        if (committedPaise <= monthlyCashflowPaise) {
            continue;
        }
        const goalIds = [...new Set(active.map((item) => item.goalId))].sort();
        const last = segments[segments.length - 1];
        if (
            last !== undefined &&
            last.endMonth === month - 1 &&
            last.committedPaise === committedPaise &&
            last.goalIds.join(',') === goalIds.join(',')
        ) {
            last.endMonth = month;
        } else {
            segments.push({ startMonth: month, endMonth: month, committedPaise, goalIds });
        }
    }

    return segments.map((segment) => ({
        kind: 'cashflow-overcommitted' as const,
        assetId: null,
        goalIds: segment.goalIds,
        detail:
            `Scheduled contributions of ${String(segment.committedPaise)} paise per month to goals ` +
            `${segment.goalIds.join(', ')} exceed the stated monthly cash flow of ` +
            `${String(monthlyCashflowPaise)} paise by ` +
            `${String(segment.committedPaise - monthlyCashflowPaise)} paise per month.`,
        excessPaise: segment.committedPaise - monthlyCashflowPaise,
        excessBasisPoints: null,
        periodStart: formatMonth(addMonths(asOf, segment.startMonth)),
        periodEnd: formatMonth(addMonths(asOf, segment.endMonth)),
    }));
}

function addMonths(date: Date, months: number): Date {
    const targetMonth = date.getUTCMonth() + months;
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), targetMonth + 1, 0)).getUTCDate();
    return new Date(
        Date.UTC(date.getUTCFullYear(), targetMonth, Math.min(date.getUTCDate(), lastDay)),
    );
}

function formatDate(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function formatMonth(date: Date): string {
    return date.toISOString().slice(0, 7);
}

function validatedAsOfDate(value: Date): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError('asOfDate must be a valid Date.');
    }
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

function parseCalendarDate(name: string, value: string): Date {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new RangeError(`${name} must be a valid calendar date in YYYY-MM-DD format.`);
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
        throw new RangeError(`${name} must be a valid calendar date in YYYY-MM-DD format.`);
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

function assertId(name: string, value: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${name} must be a non-empty string.`);
    }
}

function validateGoals(goals: readonly EarmarkingGoal[]): ValidatedGoal[] {
    if (goals.length === 0) {
        throw new RangeError('At least one goal is required.');
    }
    const seen = new Set<string>();
    return goals.map((goal) => {
        assertId('Goal id', goal.id);
        if (seen.has(goal.id)) {
            throw new RangeError(`Duplicate goal id: ${goal.id}.`);
        }
        seen.add(goal.id);
        if (
            typeof goal.name !== 'string' ||
            goal.name.trim().length === 0 ||
            goal.name.length > 80
        ) {
            throw new RangeError('Goal name must be a non-empty string of at most 80 characters.');
        }
        if (!PLANNING_GOAL_PRIORITIES.includes(goal.priority)) {
            throw new RangeError('Goal priority must be "high", "medium", or "low".');
        }
        assertIntegerPaise('targetAmountPaise', goal.targetAmountPaise, { allowZero: false });
        return { ...goal, target: parseCalendarDate('targetDate', goal.targetDate) };
    });
}

function validateAssets(assets: readonly EarmarkableAsset[]): EarmarkableAsset[] {
    const seen = new Set<string>();
    for (const asset of assets) {
        assertId('Asset id', asset.id);
        if (seen.has(asset.id)) {
            throw new RangeError(`Duplicate asset id: ${asset.id}.`);
        }
        seen.add(asset.id);
        if (asset.valuePaise !== null) {
            assertIntegerPaise('valuePaise', asset.valuePaise, { allowZero: true });
        }
    }
    return [...assets];
}

function validateAssetEarmarks(
    earmarks: readonly AssetEarmark[],
    goalById: ReadonlyMap<string, ValidatedGoal>,
    assetById: ReadonlyMap<string, EarmarkableAsset>,
): AssetEarmark[] {
    const seen = new Set<string>();
    for (const earmark of earmarks) {
        if (!assetById.has(earmark.assetId)) {
            throw new RangeError(`Asset earmark references unknown asset: ${earmark.assetId}.`);
        }
        if (!goalById.has(earmark.goalId)) {
            throw new RangeError(`Asset earmark references unknown goal: ${earmark.goalId}.`);
        }
        const key = JSON.stringify([earmark.assetId, earmark.goalId]);
        if (seen.has(key)) {
            throw new RangeError(
                `Duplicate earmark for asset "${earmark.assetId}" to goal "${earmark.goalId}"; combine them into one explicit allocation.`,
            );
        }
        seen.add(key);
        const hasBasisPoints = earmark.allocationBasisPoints !== undefined;
        const hasAmount = earmark.amountPaise !== undefined;
        if (hasBasisPoints === hasAmount) {
            throw new RangeError(
                'Each asset earmark must supply exactly one of allocationBasisPoints and amountPaise.',
            );
        }
        if (
            hasBasisPoints &&
            (!Number.isInteger(earmark.allocationBasisPoints) ||
                (earmark.allocationBasisPoints ?? 0) < 1 ||
                (earmark.allocationBasisPoints ?? 0) > 10_000)
        ) {
            throw new RangeError('allocationBasisPoints must be an integer from 1 through 10000.');
        }
        if (hasAmount) {
            assertIntegerPaise('amountPaise', earmark.amountPaise ?? 0, { allowZero: false });
        }
    }
    return [...earmarks];
}

function validateContributions(
    contributions: readonly ContributionEarmark[],
    goalById: ReadonlyMap<string, ValidatedGoal>,
    asOf: Date,
): ValidatedContribution[] {
    return contributions.map((contribution) => {
        const goal = goalById.get(contribution.goalId);
        if (goal === undefined) {
            throw new RangeError(
                `Contribution earmark references unknown goal: ${contribution.goalId}.`,
            );
        }
        assertIntegerPaise('monthlyAmountPaise', contribution.monthlyAmountPaise, {
            allowZero: false,
        });
        const start =
            contribution.startDate === undefined
                ? asOf
                : parseCalendarDate('startDate', contribution.startDate);
        const end =
            contribution.endDate === undefined
                ? goal.target
                : parseCalendarDate('endDate', contribution.endDate);
        if (
            contribution.startDate !== undefined &&
            contribution.endDate !== undefined &&
            end.getTime() < start.getTime()
        ) {
            throw new RangeError('Contribution endDate must not be before its startDate.');
        }
        const windowStart = new Date(Math.max(asOf.getTime(), start.getTime()));
        const windowEnd = new Date(Math.min(end.getTime(), goal.target.getTime()));
        const countedMonths = wholeMonthsBetween(windowStart, windowEnd);
        if (countedMonths > MAX_PLANNING_MONTHS) {
            throw new RangeError(
                `Contribution horizon must not exceed ${String(MAX_PLANNING_MONTHS)} months.`,
            );
        }
        const firstCountedMonthIndex = Math.max(0, wholeMonthsBetween(asOf, windowStart));
        return {
            goalId: contribution.goalId,
            monthlyAmountPaise: contribution.monthlyAmountPaise,
            start,
            end,
            countedMonths,
            firstCountedMonthIndex,
            // Active in the as-of month when its first counted month
            // is the as-of month, including a mid-month start.
            activeAtAsOf: countedMonths > 0 && firstCountedMonthIndex === 0,
            outsideWindow: windowEnd.getTime() <= windowStart.getTime(),
        };
    });
}

function validateCashflow(value: number | null | undefined): number | null {
    if (value === undefined || value === null) {
        return null;
    }
    assertIntegerPaise('monthlyCashflowPaise', value, { allowZero: true });
    return value;
}
