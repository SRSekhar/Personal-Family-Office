/**
 * Goal earmarking workspace (WP30-11, W2b stateless slice).
 *
 * Form + renderer over the proposed stateless
 * `POST /api/v1/goals/earmarking/analyze` route, which wraps
 * `@pfo/calculators` `analyzeGoalEarmarking`. This module computes
 * no funding figure itself, invents no goal, asset, return,
 * inflation or tax assumption, and persists nothing: earmarks are
 * proposed state only until a separate persisted-earmarks slice.
 *
 * Contracts carried from the wiring spec (§1, §5):
 * - Missing is never zero. A blank asset value is an unvalued asset
 *   (`valuePaise: null`), blank monthly cash flow is unknown
 *   capacity (`null`), and an unknown contribution plan omits
 *   `contributionEarmarks` entirely, while a known-but-empty plan
 *   sends `[]` (explicit zero). Entered zeros stay explicit zeros.
 * - Over-claiming an asset is refused by default. The capping
 *   `report` mode is sent only when explicitly chosen and is
 *   labelled as capped in the results.
 * - Money is entered in rupees and converted exactly to integer
 *   paise; sub-paise amounts are refused, never rounded.
 * - Every valued asset carries its valuation basis and as-of date,
 *   echoed back beside the figure. A figure whose provenance is
 *   absent renders "not recorded", never a guessed basis.
 * - Projected funding is earmarked value plus scheduled
 *   contributions only, labelled as such; it is not a return
 *   projection. The monthly pace is the total pace before
 *   already-scheduled contributions, labelled as such.
 * - Priority (high, then medium, then low; then earlier target
 *   date; then goal id) is the owner's stated order, used only to
 *   show how scarce asset value and cash flow would be absorbed.
 *   It is not a recommendation, and goals render in entered order.
 *
 * Shell/serve discipline: this module touches no shell or server
 * file. The shell slice mounts it via a host element carrying
 * `data-goal-earmarking-workspace` or `mountGoalEarmarkingWorkspace`,
 * and the serialised server slice adds the analyze route; until
 * then the pure builder/view-model functions are the tested
 * contract. Styling is scoped under `.goal-earmarking-workspace`,
 * uses only design-token variables, and keeps 320px containment
 * with a visible focus ring.
 */

import { parseExactPaiseText } from './exact-paise.js';

export const GOAL_EARMARKING_ENDPOINT = '/api/v1/goals/earmarking/analyze';

/**
 * Client-side count caps, proposed for the analyze route to enforce
 * identically (spec §1.4: caps before API exposure). The canonical
 * analyzer itself sets no count cap.
 */
export const MAX_EARMARKING_GOALS = 50;
export const MAX_EARMARKING_ASSETS = 100;
export const MAX_EARMARKING_ASSET_EARMARKS = 500;
export const MAX_EARMARKING_CONTRIBUTIONS = 200;

/** Mirrors `PLANNING_GOAL_PRIORITIES` in `@pfo/calculators` (pinned by test). */
export const GOAL_EARMARKING_PRIORITIES = Object.freeze(['high', 'medium', 'low']);

export const GOAL_EARMARKING_COPY = Object.freeze({
    heading: 'Goal earmarking',
    emptyState:
        'No goals or earmarks are defined yet. Enter your own goals, the assets you ' +
        'propose to earmark to them, and any planned monthly contributions — nothing ' +
        'is prefilled, and nothing you enter here is saved.',
    missingNote:
        'Leave an asset value blank when it has no valuation: blank stays unknown ' +
        'and is never treated as zero. Enter 0 only when the value is actually zero. ' +
        'The same rule applies to monthly cash flow, and an unknown contribution ' +
        'plan is different from a plan with no contributions.',
    noReturns:
        'Projected funding is earmarked value plus scheduled contributions only. ' +
        'No investment return, inflation, tax or fee is assumed, so it is not a ' +
        'return projection.',
    priorityNote:
        'Priority order is high, then medium, then low, then earlier target date, ' +
        'then goal id. It shows how scarce asset value and cash flow would be ' +
        'absorbed; it is not a recommendation to fund one goal over another.',
    refuseNote:
        'Earmarks claiming more than 100% of an asset are refused by default. ' +
        'Report mode, only when you explicitly choose it, caps recognition in ' +
        'your priority order and labels the result as capped.',
    paceNote:
        'Monthly pace needed is the total no-return pace over the whole months to ' +
        'the target date, before already-scheduled contributions; it is not an ' +
        'additional amount on top of them.',
});

const PRIORITY_SET = new Set(GOAL_EARMARKING_PRIORITIES);
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function isCalendarDate(value) {
    if (!CALENDAR_DATE.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

/**
 * Parse a rupee input to exact integer paise. Blank returns
 * `undefined` so each caller can decide whether blank means
 * missing, unknown, or a named error; an entered 0 returns 0.
 */
function parseRupees(raw, label, errors) {
    const trimmed = text(raw);
    if (trimmed === '') return undefined;
    try {
        return parseExactPaiseText(trimmed, label);
    } catch (error) {
        errors.push(error.message);
        return undefined;
    }
}

/**
 * Build the exact analyze body from form state, or collect every
 * named problem. Pure: no defaults are filled in (the as-of date,
 * priorities and plan-known choice must all be stated), ids and
 * names are trimmed, caller order is preserved, and every rule the
 * canonical analyzer enforces is named here first so a refusal is
 * explained before anything is sent.
 */
export function buildGoalEarmarkingRequest(form) {
    const errors = [];

    const asOfDate = text(form?.asOfDate);
    if (asOfDate === '') {
        errors.push('As-of date is required; it is never defaulted to today.');
    } else if (!isCalendarDate(asOfDate)) {
        errors.push('As-of date must be a valid calendar date in YYYY-MM-DD format.');
    }

    const mode = text(form?.onOverAllocation);
    if (mode !== '' && mode !== 'refuse' && mode !== 'report') {
        errors.push('Over-allocation handling must be "refuse" or "report".');
    }

    const rawGoals = Array.isArray(form?.goals) ? form.goals : [];
    if (rawGoals.length === 0) errors.push('Add at least one goal; none is supplied for you.');
    if (rawGoals.length > MAX_EARMARKING_GOALS) {
        errors.push(`At most ${String(MAX_EARMARKING_GOALS)} goals are supported per analysis.`);
    }
    const goalIds = new Set();
    const goals = rawGoals.map((raw, index) => {
        const label = `Goal ${String(index + 1)}`;
        const id = text(raw?.id);
        if (id === '') errors.push(`${label}: goal id is required.`);
        if (id !== '' && goalIds.has(id)) errors.push(`${label}: goal id "${id}" is duplicated.`);
        goalIds.add(id);
        const name = text(raw?.name);
        if (name === '') errors.push(`${label}: goal name is required.`);
        if (name.length > 80) {
            errors.push(`${label}: goal name must be at most 80 characters.`);
        }
        const priority = text(raw?.priority);
        if (!PRIORITY_SET.has(priority)) {
            errors.push(
                `${label}: priority must be "high", "medium", or "low" — your stated order.`,
            );
        }
        const targetAmountPaise = parseRupees(raw?.targetAmount, `${label} target amount`, errors);
        if (targetAmountPaise === undefined && text(raw?.targetAmount) === '') {
            errors.push(`${label}: target amount is required; no target is supplied for you.`);
        } else if (targetAmountPaise !== undefined && targetAmountPaise <= 0) {
            errors.push(`${label}: target amount must be greater than zero.`);
        }
        const targetDate = text(raw?.targetDate);
        if (!isCalendarDate(targetDate)) {
            errors.push(
                `${label}: target date must be a valid calendar date in YYYY-MM-DD format.`,
            );
        }
        return { id, name, priority, targetAmountPaise, targetDate };
    });

    const rawAssets = Array.isArray(form?.assets) ? form.assets : [];
    if (rawAssets.length > MAX_EARMARKING_ASSETS) {
        errors.push(`At most ${String(MAX_EARMARKING_ASSETS)} assets are supported per analysis.`);
    }
    const assetIds = new Set();
    const assets = rawAssets.map((raw, index) => {
        const label = `Asset ${String(index + 1)}`;
        const id = text(raw?.id);
        if (id === '') errors.push(`${label}: asset id is required.`);
        if (id !== '' && assetIds.has(id)) {
            errors.push(`${label}: asset id "${id}" is duplicated.`);
        }
        assetIds.add(id);
        const assetLabel = text(raw?.label);
        const parsedValue = parseRupees(raw?.value, `${label} value`, errors);
        const valuePaise = text(raw?.value) === '' ? null : parsedValue;
        if (valuePaise !== null && valuePaise !== undefined && valuePaise < 0) {
            errors.push(`${label}: value must not be negative.`);
        }
        const basis = text(raw?.valuationBasis);
        const valuationAsOf = text(raw?.valuationAsOf);
        let valuationProvenance;
        if (valuePaise !== null && valuePaise !== undefined) {
            if (basis === '') {
                errors.push(`${label}: valuation basis is required beside a stated value.`);
            }
            if (!isCalendarDate(valuationAsOf)) {
                errors.push(
                    `${label}: valuation as-of date must be a valid calendar date in YYYY-MM-DD format.`,
                );
            }
            if (basis !== '' && isCalendarDate(valuationAsOf)) {
                valuationProvenance = { basis, asOfDate: valuationAsOf };
            }
        } else if (basis !== '' || valuationAsOf !== '') {
            errors.push(
                `${label}: valuation basis/as-of were stated but the value is blank (unknown); ` +
                    'state the value or clear the provenance.',
            );
        }
        const asset = { id, valuePaise };
        if (assetLabel !== '') asset.label = assetLabel;
        if (valuationProvenance !== undefined) asset.valuationProvenance = valuationProvenance;
        return asset;
    });

    const rawEarmarks = Array.isArray(form?.assetEarmarks) ? form.assetEarmarks : [];
    if (rawEarmarks.length > MAX_EARMARKING_ASSET_EARMARKS) {
        errors.push(
            `At most ${String(MAX_EARMARKING_ASSET_EARMARKS)} asset earmarks are supported per analysis.`,
        );
    }
    const earmarkPairs = new Set();
    const assetEarmarks = rawEarmarks.map((raw, index) => {
        const label = `Asset earmark ${String(index + 1)}`;
        const assetId = text(raw?.assetId);
        const goalId = text(raw?.goalId);
        if (!assetIds.has(assetId)) {
            errors.push(`${label}: references unknown asset "${assetId}".`);
        }
        if (!goalIds.has(goalId)) errors.push(`${label}: references unknown goal "${goalId}".`);
        const pair = JSON.stringify([assetId, goalId]);
        if (earmarkPairs.has(pair)) {
            errors.push(
                `${label}: asset "${assetId}" is already earmarked to goal "${goalId}"; ` +
                    'combine them into one explicit allocation.',
            );
        }
        earmarkPairs.add(pair);
        const claimKind = text(raw?.claimKind);
        if (claimKind === 'basis-points') {
            if (text(raw?.amount) !== '') {
                errors.push(
                    `${label}: both basis points and a fixed amount were stated; ` +
                        'exactly one claim kind counts, so clear the other.',
                );
            }
            const bpText = text(raw?.basisPoints);
            const allocationBasisPoints = bpText === '' ? Number.NaN : Number(bpText);
            if (
                !Number.isSafeInteger(allocationBasisPoints) ||
                allocationBasisPoints < 1 ||
                allocationBasisPoints > 10_000
            ) {
                errors.push(
                    `${label}: basis points must be a whole number from 1 through 10000 (10000 is 100%).`,
                );
            }
            return { assetId, goalId, allocationBasisPoints };
        }
        if (claimKind === 'fixed-amount') {
            if (text(raw?.basisPoints) !== '') {
                errors.push(
                    `${label}: both a fixed amount and basis points were stated; ` +
                        'exactly one claim kind counts, so clear the other.',
                );
            }
            const amountPaise = parseRupees(raw?.amount, `${label} fixed amount`, errors);
            if (amountPaise === undefined && text(raw?.amount) === '') {
                errors.push(`${label}: fixed amount is required.`);
            } else if (amountPaise !== undefined && amountPaise <= 0) {
                errors.push(`${label}: fixed amount must be greater than zero.`);
            }
            return { assetId, goalId, amountPaise };
        }
        errors.push(`${label}: choose exactly one claim kind, "basis points" or "fixed amount".`);
        return { assetId, goalId };
    });

    const planKnown = text(form?.contributionPlan);
    let contributionEarmarks;
    if (planKnown === 'unknown') {
        const statedRows = (Array.isArray(form?.contributions) ? form.contributions : []).filter(
            (raw) =>
                text(raw?.goalId) !== '' ||
                text(raw?.monthlyAmount) !== '' ||
                text(raw?.startDate) !== '' ||
                text(raw?.endDate) !== '',
        );
        if (statedRows.length > 0) {
            errors.push(
                'Contribution rows were stated but the plan is marked unknown; ' +
                    'mark the plan known or clear the rows — stated rows are never silently dropped.',
            );
        }
        contributionEarmarks = undefined;
    } else if (planKnown === 'known') {
        const rawContributions = Array.isArray(form?.contributions) ? form.contributions : [];
        if (rawContributions.length > MAX_EARMARKING_CONTRIBUTIONS) {
            errors.push(
                `At most ${String(MAX_EARMARKING_CONTRIBUTIONS)} contribution plans are supported per analysis.`,
            );
        }
        contributionEarmarks = rawContributions.map((raw, index) => {
            const label = `Contribution ${String(index + 1)}`;
            const goalId = text(raw?.goalId);
            if (!goalIds.has(goalId)) {
                errors.push(`${label}: references unknown goal "${goalId}".`);
            }
            const monthlyAmountPaise = parseRupees(
                raw?.monthlyAmount,
                `${label} monthly amount`,
                errors,
            );
            if (monthlyAmountPaise === undefined && text(raw?.monthlyAmount) === '') {
                errors.push(
                    `${label}: monthly amount is required; remove the row for no contribution.`,
                );
            } else if (monthlyAmountPaise !== undefined && monthlyAmountPaise <= 0) {
                errors.push(`${label}: monthly amount must be greater than zero.`);
            }
            const startDate = text(raw?.startDate);
            const endDate = text(raw?.endDate);
            if (startDate !== '' && !isCalendarDate(startDate)) {
                errors.push(
                    `${label}: start date must be a valid calendar date in YYYY-MM-DD format.`,
                );
            }
            if (endDate !== '' && !isCalendarDate(endDate)) {
                errors.push(
                    `${label}: end date must be a valid calendar date in YYYY-MM-DD format.`,
                );
            }
            if (isCalendarDate(startDate) && isCalendarDate(endDate) && endDate < startDate) {
                errors.push(`${label}: end date must not be before its start date.`);
            }
            const contribution = { goalId, monthlyAmountPaise };
            if (startDate !== '') contribution.startDate = startDate;
            if (endDate !== '') contribution.endDate = endDate;
            return contribution;
        });
    } else {
        errors.push(
            'State whether a contribution plan is known: "known" (possibly no contributions) ' +
                'or "unknown" — unknown is never treated as zero.',
        );
    }

    const parsedCashflow = parseRupees(form?.monthlyCashflow, 'Monthly cash flow', errors);
    const monthlyCashflowPaise = text(form?.monthlyCashflow) === '' ? null : parsedCashflow;
    if (
        monthlyCashflowPaise !== null &&
        monthlyCashflowPaise !== undefined &&
        monthlyCashflowPaise < 0
    ) {
        errors.push('Monthly cash flow must not be negative; leave it blank when unknown.');
    }

    if (errors.length > 0) return { ok: false, errors };
    const body = { asOfDate, goals, assets, assetEarmarks, monthlyCashflowPaise };
    if (contributionEarmarks !== undefined) body.contributionEarmarks = contributionEarmarks;
    if (mode !== '') body.onOverAllocation = mode;
    return { ok: true, body };
}

const INR_WHOLE_RUPEES_FORMAT = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
});

/**
 * Format integer paise exactly, or name what is missing. `null`
 * never renders as ₹0; an explicit zero renders as ₹0.00.
 * Sub-paise, non-finite and unsafe-integer values are refused
 * rather than rounded. The rupee/paise split is BigInt arithmetic,
 * so values at Number.MAX_SAFE_INTEGER paise render to the paise
 * (a float `paise / 100` silently moves the last paise there).
 */
export function formatEarmarkingPaise(paise, missingReason = 'value not recorded') {
    if (paise === null || paise === undefined) {
        return `Cannot compute — missing ${missingReason}`;
    }
    if (!Number.isSafeInteger(paise)) {
        throw new RangeError(
            'Earmarking amount must be a safe integer number of paise; ' +
                'sub-paise, non-finite or unsafe values are refused, not rounded.',
        );
    }
    const negative = paise < 0;
    const magnitude = BigInt(negative ? -paise : paise);
    const rupees = magnitude / 100n;
    const remainder = magnitude % 100n;
    return (
        `${negative ? '-' : ''}${INR_WHOLE_RUPEES_FORMAT.format(rupees)}` +
        `.${String(remainder).padStart(2, '0')}`
    );
}

const STATUS_LABELS = Object.freeze({
    funded: 'Funded by recognised earmarks',
    'on-track-by-contributions': 'On track by scheduled contributions (no returns assumed)',
    shortfall: 'Shortfall at target date',
    'overdue-shortfall': 'Overdue with shortfall',
    unknown: 'Unknown — a needed figure is missing',
});

const CONFLICT_LABELS = Object.freeze({
    'asset-over-earmarked': 'Asset over-earmarked (capped in report mode)',
    'unverifiable-asset-allocation': 'Allocation cannot be verified without a valuation',
    'missing-asset-valuation': 'Missing asset valuation',
    'cashflow-overcommitted': 'Monthly cash flow over-committed',
    'missing-cashflow-capacity': 'Missing cash-flow capacity',
    'goal-shortfall-at-target-date': 'Goal shortfall at target date',
    'earmarked-above-target': 'Earmarked above target',
    'contribution-outside-goal-window': 'Contribution outside the goal window',
});

function conflictView(conflict) {
    return {
        kind: conflict.kind,
        kindLabel: CONFLICT_LABELS[conflict.kind] ?? conflict.kind,
        assetId: conflict.assetId ?? null,
        goalIds: [...conflict.goalIds],
        detail: conflict.detail,
        excessText:
            conflict.excessPaise === null || conflict.excessPaise === undefined
                ? null
                : formatEarmarkingPaise(conflict.excessPaise),
        excessBasisPoints: conflict.excessBasisPoints ?? null,
        periodText:
            conflict.periodStart && conflict.periodEnd
                ? conflict.periodStart === conflict.periodEnd
                    ? conflict.periodStart
                    : `${conflict.periodStart} to ${conflict.periodEnd}`
                : null,
    };
}

/**
 * View model for one analyze response payload
 * (`{ advisoryOnly: true, onOverAllocation, analysis }`, where
 * `analysis` is the canonical analyzer result with each asset's
 * `valuationProvenance` echoed by the server). Goal and asset
 * order is the analysis order (entered order); conflicts are
 * cross-referenced onto each affected goal card as well as listed
 * in full; every null figure renders as a named cannot-compute.
 */
export function goalEarmarkingAnalysisView(payload) {
    // The mode decides whether capped figures are labelled capped;
    // a missing or unknown mode is refused, never defaulted, so a
    // capped result can never render without its capped label.
    if (payload?.onOverAllocation !== 'refuse' && payload?.onOverAllocation !== 'report') {
        throw new Error(
            'Goal earmarking response did not state a valid onOverAllocation mode ' +
                '("refuse" or "report") and was not rendered.',
        );
    }
    const analysis = payload.analysis;
    const conflicts = analysis.conflicts.map(conflictView);
    const cashflowByGoal = new Map(
        (analysis.cashflowAllocations ?? []).map((entry) => [entry.goalId, entry]),
    );
    return {
        asOfDate: analysis.asOfDate,
        onOverAllocation: payload.onOverAllocation,
        capped: payload.onOverAllocation === 'report',
        assumptions: [...analysis.assumptions],
        goals: analysis.goals.map((goal) => {
            const goalConflicts = conflicts.filter((conflict) =>
                conflict.goalIds.includes(goal.goalId),
            );
            const cashflow = cashflowByGoal.get(goal.goalId);
            return {
                goalId: goal.goalId,
                goalName: goal.goalName,
                priority: goal.priority,
                targetDate: goal.targetDate,
                monthsToTarget: goal.monthsToTarget,
                isOverdue: goal.isOverdue,
                status: goal.status,
                statusLabel: STATUS_LABELS[goal.status] ?? goal.status,
                hasConflicts: goalConflicts.length > 0,
                conflicts: goalConflicts,
                targetText: formatEarmarkingPaise(goal.targetAmountPaise),
                earmarkedText: formatEarmarkingPaise(goal.earmarkedPaise, 'asset valuation'),
                knownEarmarkedText: formatEarmarkingPaise(goal.knownEarmarkedPaise),
                progressText:
                    goal.progressPercent === null || goal.progressPercent === undefined
                        ? 'Cannot compute — missing asset valuation'
                        : // Truncate, never round up: 99.999% must not render as 100%.
                          `${(Math.trunc(goal.progressPercent * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}% of target earmarked`,
                remainingText: formatEarmarkingPaise(goal.remainingPaise, 'asset valuation'),
                scheduledText: formatEarmarkingPaise(
                    goal.scheduledContributionsPaise,
                    'contribution plan (unknown is not zero)',
                ),
                projectedText: formatEarmarkingPaise(
                    goal.projectedPaise,
                    goal.earmarkedPaise === null ? 'asset valuation' : 'contribution plan',
                ),
                shortfallText: formatEarmarkingPaise(
                    goal.shortfallAtTargetPaise,
                    goal.earmarkedPaise === null ? 'asset valuation' : 'contribution plan',
                ),
                paceText: formatEarmarkingPaise(
                    goal.monthlyPaceNeededPaise,
                    goal.earmarkedPaise === null
                        ? 'asset valuation'
                        : 'a whole month before the target date',
                ),
                earmarks: goal.earmarks.map((detail) => ({
                    assetId: detail.assetId,
                    claimText:
                        detail.allocationBasisPoints === null ||
                        detail.allocationBasisPoints === undefined
                            ? formatEarmarkingPaise(detail.claimedPaise, 'asset valuation')
                            : `${String(detail.allocationBasisPoints)} basis points (${formatEarmarkingPaise(detail.claimedPaise, 'asset valuation')})`,
                    recognisedText: formatEarmarkingPaise(
                        detail.recognisedPaise,
                        'asset valuation',
                    ),
                    excessText:
                        detail.excessPaise === null || detail.excessPaise === undefined
                            ? 'Cannot compute — missing asset valuation'
                            : formatEarmarkingPaise(detail.excessPaise),
                })),
                cashflowText:
                    cashflow === undefined
                        ? 'Cannot compute — missing cash-flow allocation'
                        : cashflow.fundedMonthlyPaise === null
                          ? `${formatEarmarkingPaise(cashflow.requestedMonthlyPaise)} per month requested; ` +
                            'cannot compute funded portion — missing monthly cash-flow capacity'
                          : `${formatEarmarkingPaise(cashflow.requestedMonthlyPaise)} per month requested, ` +
                            `${formatEarmarkingPaise(cashflow.fundedMonthlyPaise)} covered by stated cash flow, ` +
                            `${formatEarmarkingPaise(cashflow.unfundedMonthlyPaise)} not covered`,
            };
        }),
        assets: analysis.assets.map((asset) => ({
            assetId: asset.assetId,
            label: asset.label ?? null,
            valueText: formatEarmarkingPaise(asset.valuePaise, 'asset valuation'),
            provenanceText:
                asset.valuePaise === null
                    ? 'No valuation recorded'
                    : asset.valuationProvenance
                      ? `${asset.valuationProvenance.basis} · as of ${asset.valuationProvenance.asOfDate}`
                      : 'Provenance not recorded',
            claimedBasisPoints: asset.claimedBasisPoints,
            recognisedText: formatEarmarkingPaise(asset.recognisedPaise, 'asset valuation'),
            unearmarkedText: formatEarmarkingPaise(asset.unearmarkedPaise, 'asset valuation'),
            goalIds: [...asset.goalIds],
        })),
        conflicts,
        totals: {
            targetText: formatEarmarkingPaise(analysis.totals.targetAmountPaise),
            earmarkedText: formatEarmarkingPaise(analysis.totals.earmarkedPaise, 'asset valuation'),
            knownEarmarkedText: formatEarmarkingPaise(analysis.totals.knownEarmarkedPaise),
            knownUnearmarkedText: formatEarmarkingPaise(analysis.totals.knownUnearmarkedPaise),
            unknownValuationAssetCount: analysis.totals.unknownValuationAssetCount,
            activeMonthlyContributionsText: formatEarmarkingPaise(
                analysis.totals.activeMonthlyContributionsPaise,
                'contribution plan (unknown is not zero)',
            ),
            monthlyCashflowText: formatEarmarkingPaise(
                analysis.totals.monthlyCashflowPaise,
                'monthly cash-flow capacity',
            ),
        },
    };
}

function isPaiseOrNull(value) {
    return value === null || Number.isSafeInteger(value);
}

function isStringArray(value) {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/**
 * Every field the view reads is validated here, so a malformed
 * payload is refused with the shape error rather than throwing a
 * TypeError (or rendering a rounded figure) inside the view.
 * Duplicate cash-flow allocations are refused, never last-wins.
 */
function hasAnalysisShape(payload) {
    const analysis = payload?.analysis;
    if (
        payload?.advisoryOnly !== true ||
        (payload?.onOverAllocation !== 'refuse' && payload?.onOverAllocation !== 'report') ||
        analysis === null ||
        typeof analysis !== 'object' ||
        typeof analysis.asOfDate !== 'string' ||
        !Array.isArray(analysis.goals) ||
        !Array.isArray(analysis.assets) ||
        !Array.isArray(analysis.conflicts) ||
        !Array.isArray(analysis.cashflowAllocations) ||
        !isStringArray(analysis.assumptions) ||
        analysis.totals === null ||
        typeof analysis.totals !== 'object'
    ) {
        return false;
    }
    const totals = analysis.totals;
    if (
        !Number.isSafeInteger(totals.targetAmountPaise) ||
        !Number.isSafeInteger(totals.knownEarmarkedPaise) ||
        !Number.isSafeInteger(totals.knownUnearmarkedPaise) ||
        !isPaiseOrNull(totals.earmarkedPaise) ||
        !isPaiseOrNull(totals.activeMonthlyContributionsPaise) ||
        !isPaiseOrNull(totals.monthlyCashflowPaise) ||
        !Number.isSafeInteger(totals.unknownValuationAssetCount) ||
        totals.unknownValuationAssetCount < 0
    ) {
        return false;
    }
    const cashflowGoalIds = new Set();
    for (const entry of analysis.cashflowAllocations) {
        if (
            typeof entry?.goalId !== 'string' ||
            cashflowGoalIds.has(entry.goalId) ||
            !Number.isSafeInteger(entry?.requestedMonthlyPaise) ||
            !isPaiseOrNull(entry?.fundedMonthlyPaise) ||
            !isPaiseOrNull(entry?.unfundedMonthlyPaise)
        ) {
            return false;
        }
        cashflowGoalIds.add(entry.goalId);
    }
    return (
        analysis.goals.every(
            (goal) =>
                typeof goal?.goalId === 'string' &&
                typeof goal?.goalName === 'string' &&
                typeof goal?.priority === 'string' &&
                typeof goal?.targetDate === 'string' &&
                Number.isSafeInteger(goal?.monthsToTarget) &&
                typeof goal?.isOverdue === 'boolean' &&
                typeof goal?.status === 'string' &&
                Number.isSafeInteger(goal?.targetAmountPaise) &&
                Number.isSafeInteger(goal?.knownEarmarkedPaise) &&
                isPaiseOrNull(goal?.earmarkedPaise) &&
                isPaiseOrNull(goal?.remainingPaise) &&
                isPaiseOrNull(goal?.scheduledContributionsPaise) &&
                isPaiseOrNull(goal?.projectedPaise) &&
                isPaiseOrNull(goal?.shortfallAtTargetPaise) &&
                isPaiseOrNull(goal?.monthlyPaceNeededPaise) &&
                (goal?.progressPercent === null ||
                    (typeof goal?.progressPercent === 'number' &&
                        Number.isFinite(goal.progressPercent))) &&
                Array.isArray(goal?.earmarks) &&
                goal.earmarks.every(
                    (detail) =>
                        typeof detail?.assetId === 'string' &&
                        (detail?.allocationBasisPoints === null ||
                            Number.isSafeInteger(detail?.allocationBasisPoints)) &&
                        isPaiseOrNull(detail?.claimedPaise) &&
                        isPaiseOrNull(detail?.recognisedPaise) &&
                        isPaiseOrNull(detail?.excessPaise),
                ),
        ) &&
        analysis.assets.every(
            (asset) =>
                typeof asset?.assetId === 'string' &&
                (asset?.label === null ||
                    asset?.label === undefined ||
                    typeof asset?.label === 'string') &&
                isPaiseOrNull(asset?.valuePaise) &&
                isPaiseOrNull(asset?.recognisedPaise) &&
                isPaiseOrNull(asset?.unearmarkedPaise) &&
                Number.isSafeInteger(asset?.claimedBasisPoints) &&
                isStringArray(asset?.goalIds) &&
                (asset?.valuationProvenance === null ||
                    asset?.valuationProvenance === undefined ||
                    (typeof asset.valuationProvenance?.basis === 'string' &&
                        typeof asset.valuationProvenance?.asOfDate === 'string')),
        ) &&
        analysis.conflicts.every(
            (conflict) =>
                typeof conflict?.kind === 'string' &&
                (conflict?.assetId === null ||
                    conflict?.assetId === undefined ||
                    typeof conflict?.assetId === 'string') &&
                isStringArray(conflict?.goalIds) &&
                typeof conflict?.detail === 'string' &&
                (conflict?.excessPaise === undefined || isPaiseOrNull(conflict?.excessPaise)) &&
                (conflict?.excessBasisPoints === null ||
                    conflict?.excessBasisPoints === undefined ||
                    Number.isSafeInteger(conflict?.excessBasisPoints)) &&
                (conflict?.periodStart === null ||
                    conflict?.periodStart === undefined ||
                    typeof conflict?.periodStart === 'string') &&
                (conflict?.periodEnd === null ||
                    conflict?.periodEnd === undefined ||
                    typeof conflict?.periodEnd === 'string'),
        )
    );
}

/**
 * POST the built body to the analyze route. A refusal surfaces the
 * server's reason unchanged (an over-100% claim in refuse mode is
 * refused whole, with no partial analysis); a response that is not
 * the advisory analysis shape is refused rather than rendered.
 */
export async function runGoalEarmarking(body, fetchImpl = globalThis.fetch) {
    let response;
    try {
        response = await fetchImpl(GOAL_EARMARKING_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (error) {
        throw new Error(
            `Goal earmarking request could not be sent (${error.message}). Nothing was saved.`,
            { cause: error },
        );
    }
    let payload;
    try {
        payload = await response.json();
    } catch {
        throw new Error('Goal earmarking response was not readable JSON. Nothing was saved.');
    }
    if (!response.ok) {
        const reason =
            typeof payload?.error === 'string' && payload.error !== ''
                ? payload.error
                : `Request refused (HTTP ${String(response.status)}).`;
        throw new Error(`${reason} No partial analysis was produced and nothing was saved.`);
    }
    if (!hasAnalysisShape(payload)) {
        throw new Error(
            'Goal earmarking response did not carry the expected advisory analysis shape and was not rendered.',
        );
    }
    return goalEarmarkingAnalysisView(payload);
}

/** Scoped workspace rules (token-only); the shell carries these in its
 * stylesheet because its CSP blocks injected style elements. */
export const GOAL_EARMARKING_WORKSPACE_CSS = `
.goal-earmarking-workspace{box-sizing:border-box;max-width:100%;color:var(--pfo-color-ink);font-family:var(--pfo-font-family);overflow-wrap:anywhere}
.goal-earmarking-workspace *{box-sizing:border-box}
.goal-earmarking-workspace .ge-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px}
.goal-earmarking-workspace label{display:grid;gap:4px;font-size:12px;color:var(--pfo-color-muted)}
.goal-earmarking-workspace input,.goal-earmarking-workspace select{width:100%;max-width:100%;min-height:40px;padding:8px;border:1px solid var(--pfo-color-line-strong);border-radius:var(--pfo-radius-medium);background:var(--pfo-color-panel);color:var(--pfo-color-ink);font:inherit}
.goal-earmarking-workspace :focus-visible{outline:3px solid var(--pfo-color-focus-ring);outline-offset:2px}
.goal-earmarking-workspace button{min-height:40px;padding:8px 16px;border:1px solid var(--pfo-color-accent);border-radius:var(--pfo-radius-medium);background:var(--pfo-color-accent-soft);color:var(--pfo-color-ink);font:inherit;cursor:pointer}
.goal-earmarking-workspace fieldset{border:1px solid var(--pfo-color-line);border-radius:var(--pfo-radius-large);padding:16px;margin:16px 0;min-width:0}
.goal-earmarking-workspace .ge-note{color:var(--pfo-color-muted)}
.goal-earmarking-workspace .ge-status{display:inline-block;padding:2px 8px;border:1px solid var(--pfo-color-line-strong);border-radius:var(--pfo-radius-medium);font-weight:700}
.goal-earmarking-workspace .ge-status-unknown,.goal-earmarking-workspace .ge-conflict-badge{background:var(--pfo-color-warning-soft);border-style:dotted}
.goal-earmarking-workspace .ge-table-wrap{overflow-x:auto;max-width:100%}
.goal-earmarking-workspace table{border-collapse:collapse;width:100%}
.goal-earmarking-workspace th,.goal-earmarking-workspace td{border-bottom:1px solid var(--pfo-color-line);padding:8px;text-align:left;vertical-align:top}
.goal-earmarking-workspace .ge-error{color:var(--pfo-color-danger)}
.goal-earmarking-workspace .ge-card{border:1px solid var(--pfo-color-line);border-radius:var(--pfo-radius-large);padding:16px;margin:16px 0}
`;

function element(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
}

function labelledInput(labelText, input) {
    const label = element('label', null, labelText);
    label.append(input);
    return label;
}

function fieldInput(field, type = 'text', placeholder) {
    const input = element('input');
    input.type = type;
    input.dataset.field = field;
    if (placeholder) input.placeholder = placeholder;
    return input;
}

function fieldSelect(field, options) {
    const select = element('select');
    select.dataset.field = field;
    for (const [value, label] of options) {
        const option = element('option', null, label);
        option.value = value;
        select.append(option);
    }
    return select;
}

function rowSection(list, datasetKey, fields, removeLabel) {
    const row = element('div', 'ge-grid');
    row.dataset[datasetKey] = 'true';
    for (const [label, control] of fields) row.append(labelledInput(label, control));
    const remove = element('button', null, removeLabel);
    remove.type = 'button';
    remove.addEventListener('click', () => row.remove());
    row.append(remove);
    list.append(row);
    return row;
}

/**
 * Mount the goal earmarking workspace into `root`. All state lives
 * in the form controls; nothing is persisted and no figure, date,
 * priority or plan choice is prefilled. Results focus moves to the
 * results region so keyboard and screen reader users land on the
 * outcome of a run, and conflicts render before any apply
 * affordance could exist — v1 has none, by design.
 */
export function mountGoalEarmarkingWorkspace(root, { fetchImpl } = {}) {
    root.classList.add('goal-earmarking-workspace');
    root.replaceChildren();
    // No injected style element: the shell CSP (style-src 'self',
    // no unsafe-inline) blocks it, so the scoped rules above are
    // carried by the shell stylesheet, pinned by test. Recorded
    // mount defect, fixed in WP30-05B-4.

    root.append(element('h2', null, GOAL_EARMARKING_COPY.heading));
    for (const note of [
        GOAL_EARMARKING_COPY.emptyState,
        GOAL_EARMARKING_COPY.missingNote,
        GOAL_EARMARKING_COPY.noReturns,
        GOAL_EARMARKING_COPY.priorityNote,
        GOAL_EARMARKING_COPY.refuseNote,
        GOAL_EARMARKING_COPY.paceNote,
    ]) {
        root.append(element('p', 'ge-note', note));
    }

    const basisFieldset = element('fieldset');
    basisFieldset.append(element('legend', null, 'Analysis basis (yours)'));
    const basisGrid = element('div', 'ge-grid');
    const asOfInput = fieldInput('asOfDate', 'date');
    const modeSelect = fieldSelect('onOverAllocation', [
        ['', 'Refuse over-100% claims (default)'],
        ['refuse', 'Refuse over-100% claims'],
        ['report', 'Report mode: cap over-100% claims in priority order'],
    ]);
    const cashflowInput = fieldInput('monthlyCashflow', 'text', 'Blank = unknown capacity');
    cashflowInput.inputMode = 'decimal';
    const planSelect = fieldSelect('contributionPlan', [
        ['', 'Choose: is a contribution plan known?'],
        ['known', 'Known (rows below, possibly none)'],
        ['unknown', 'Unknown — not zero'],
    ]);
    basisGrid.append(
        labelledInput('As-of date', asOfInput),
        labelledInput('Over-100% asset claims', modeSelect),
        labelledInput('Monthly cash flow available (₹)', cashflowInput),
        labelledInput('Contribution plan', planSelect),
    );
    basisFieldset.append(basisGrid);
    root.append(basisFieldset);

    function addSection(legend, addLabel, addRow) {
        const fieldset = element('fieldset');
        fieldset.append(element('legend', null, legend));
        const list = element('div');
        fieldset.append(list);
        const add = element('button', null, addLabel);
        add.type = 'button';
        add.addEventListener('click', () => addRow(list));
        fieldset.append(add);
        root.append(fieldset);
        addRow(list);
        return list;
    }

    const goalsList = addSection('Your goals', 'Add goal', (list) =>
        rowSection(
            list,
            'goalRow',
            [
                ['Goal id (yours)', fieldInput('id', 'text', 'e.g. education')],
                ['Goal name', fieldInput('name')],
                [
                    'Priority (your stated order)',
                    fieldSelect('priority', [
                        ['', 'Choose priority'],
                        ['high', 'High'],
                        ['medium', 'Medium'],
                        ['low', 'Low'],
                    ]),
                ],
                ['Target amount (₹)', fieldInput('targetAmount', 'text', 'Exact to paise')],
                ['Target date', fieldInput('targetDate', 'date')],
            ],
            'Remove goal',
        ),
    );

    const assetsList = addSection('Assets you may earmark', 'Add asset', (list) =>
        rowSection(
            list,
            'assetRow',
            [
                ['Asset id (yours)', fieldInput('id', 'text', 'e.g. mutual-fund')],
                ['Asset label (optional)', fieldInput('label')],
                ['Value (₹, blank = no valuation)', fieldInput('value', 'text', 'Blank = unknown')],
                ['Valuation basis', fieldInput('valuationBasis', 'text', 'e.g. statement value')],
                ['Valuation as-of date', fieldInput('valuationAsOf', 'date')],
            ],
            'Remove asset',
        ),
    );

    const earmarksList = addSection('Proposed asset earmarks', 'Add asset earmark', (list) =>
        rowSection(
            list,
            'earmarkRow',
            [
                ['Asset id', fieldInput('assetId')],
                ['Goal id', fieldInput('goalId')],
                [
                    'Claim kind',
                    fieldSelect('claimKind', [
                        ['', 'Choose claim kind'],
                        ['basis-points', 'Basis points (10000 = 100%)'],
                        ['fixed-amount', 'Fixed amount (₹)'],
                    ]),
                ],
                ['Basis points', fieldInput('basisPoints', 'text', '1 to 10000')],
                ['Fixed amount (₹)', fieldInput('amount', 'text', 'Exact to paise')],
            ],
            'Remove earmark',
        ),
    );

    const contributionsList = addSection(
        'Planned monthly contributions (when the plan is known)',
        'Add contribution',
        (list) =>
            rowSection(
                list,
                'contributionRow',
                [
                    ['Goal id', fieldInput('goalId')],
                    ['Monthly amount (₹)', fieldInput('monthlyAmount', 'text', 'Exact to paise')],
                    ['Start date (blank = as-of date)', fieldInput('startDate', 'date')],
                    ['End date (blank = goal target date)', fieldInput('endDate', 'date')],
                ],
                'Remove contribution',
            ),
    );

    const runButton = element('button', null, 'Analyse earmarking');
    runButton.type = 'button';
    const status = element('p', 'ge-note');
    status.setAttribute('aria-live', 'polite');
    const results = element('section');
    results.tabIndex = -1;
    results.setAttribute('aria-label', 'Goal earmarking results');
    root.append(runButton, status, results);

    function readRows(list, selector, fields) {
        return [...list.querySelectorAll(selector)].map((row) =>
            Object.fromEntries(
                fields.map((field) => [field, row.querySelector(`[data-field="${field}"]`).value]),
            ),
        );
    }

    function readForm() {
        return {
            asOfDate: asOfInput.value,
            onOverAllocation: modeSelect.value,
            monthlyCashflow: cashflowInput.value,
            contributionPlan: planSelect.value,
            goals: readRows(goalsList, '[data-goal-row]', [
                'id',
                'name',
                'priority',
                'targetAmount',
                'targetDate',
            ]),
            assets: readRows(assetsList, '[data-asset-row]', [
                'id',
                'label',
                'value',
                'valuationBasis',
                'valuationAsOf',
            ]),
            assetEarmarks: readRows(earmarksList, '[data-earmark-row]', [
                'assetId',
                'goalId',
                'claimKind',
                'basisPoints',
                'amount',
            ]),
            contributions: readRows(contributionsList, '[data-contribution-row]', [
                'goalId',
                'monthlyAmount',
                'startDate',
                'endDate',
            ]),
        };
    }

    function definitionList(pairs) {
        const list = element('dl');
        for (const [term, value] of pairs) {
            list.append(element('dt', null, term), element('dd', null, value));
        }
        return list;
    }

    function renderResults(view) {
        results.replaceChildren();
        results.append(element('h3', null, `Results as of ${view.asOfDate}, in entered order`));
        results.append(element('p', 'ge-note', GOAL_EARMARKING_COPY.noReturns));
        results.append(element('p', 'ge-note', GOAL_EARMARKING_COPY.priorityNote));
        if (view.capped) {
            results.append(
                element(
                    'p',
                    'ge-note',
                    'Report mode: over-100% claims were capped in your priority order; ' +
                        'only recognised amounts count toward funding.',
                ),
            );
        }
        for (const goal of view.goals) {
            const card = element('section', 'ge-card');
            card.append(element('h4', null, `${goal.goalName} (${goal.goalId})`));
            const statusLine = element('p');
            statusLine.append(
                element('span', `ge-status ge-status-${goal.status}`, goal.statusLabel),
            );
            if (goal.hasConflicts) {
                statusLine.append(
                    element('span', 'ge-status ge-conflict-badge', 'Conflicts to review'),
                );
            }
            card.append(statusLine);
            card.append(
                definitionList([
                    ['Priority (your stated order)', goal.priority],
                    [
                        'Target',
                        `${goal.targetText} by ${goal.targetDate} (${String(goal.monthsToTarget)} whole months)`,
                    ],
                    ['Recognised earmarked value', goal.earmarkedText],
                    ['Known recognised subtotal', goal.knownEarmarkedText],
                    ['Progress', goal.progressText],
                    ['Remaining gap', goal.remainingText],
                    ['Scheduled contributions', goal.scheduledText],
                    [
                        'Projected funding (earmarked + scheduled contributions, not a return projection)',
                        goal.projectedText,
                    ],
                    ['Shortfall at target date', goal.shortfallText],
                    [
                        'Total monthly pace needed (before already-scheduled contributions)',
                        goal.paceText,
                    ],
                    ['Monthly cash flow for this goal', goal.cashflowText],
                ]),
            );
            if (goal.earmarks.length > 0) {
                const wrap = element('div', 'ge-table-wrap');
                const table = element('table');
                const head = element('tr');
                for (const heading of ['Asset', 'Claim', 'Recognised', 'Excess over asset value']) {
                    head.append(element('th', null, heading));
                }
                table.append(head);
                for (const detail of goal.earmarks) {
                    const tr = element('tr');
                    tr.append(
                        element('td', null, detail.assetId),
                        element('td', null, detail.claimText),
                        element('td', null, detail.recognisedText),
                        element('td', null, detail.excessText),
                    );
                    table.append(tr);
                }
                wrap.append(table);
                card.append(wrap);
            }
            if (goal.conflicts.length > 0) {
                card.append(element('h5', null, 'Conflicts affecting this goal'));
                const list = element('ul');
                for (const conflict of goal.conflicts) {
                    list.append(element('li', null, `${conflict.kindLabel}: ${conflict.detail}`));
                }
                card.append(list);
            }
            results.append(card);
        }

        results.append(element('h4', null, 'Assets and valuation provenance'));
        const assetWrap = element('div', 'ge-table-wrap');
        const assetTable = element('table');
        const assetHead = element('tr');
        for (const heading of [
            'Asset',
            'Value',
            'Valuation provenance',
            'Claimed basis points',
            'Recognised',
            'Unearmarked',
            'Goals',
        ]) {
            assetHead.append(element('th', null, heading));
        }
        assetTable.append(assetHead);
        for (const asset of view.assets) {
            const tr = element('tr');
            tr.append(
                element(
                    'td',
                    null,
                    asset.label ? `${asset.label} (${asset.assetId})` : asset.assetId,
                ),
                element('td', null, asset.valueText),
                element('td', null, asset.provenanceText),
                element('td', null, String(asset.claimedBasisPoints)),
                element('td', null, asset.recognisedText),
                element('td', null, asset.unearmarkedText),
                element('td', null, asset.goalIds.join(', ') || 'None'),
            );
            assetTable.append(tr);
        }
        assetWrap.append(assetTable);
        results.append(assetWrap);

        results.append(element('h4', null, 'All conflicts'));
        if (view.conflicts.length === 0) {
            results.append(element('p', null, 'No conflicts were reported for these earmarks.'));
        } else {
            const list = element('ul');
            for (const conflict of view.conflicts) {
                const period = conflict.periodText ? ` (${conflict.periodText})` : '';
                list.append(
                    element('li', null, `${conflict.kindLabel}${period}: ${conflict.detail}`),
                );
            }
            results.append(list);
        }

        results.append(element('h4', null, 'Totals'));
        results.append(
            definitionList([
                ['Total target', view.totals.targetText],
                ['Recognised earmarked', view.totals.earmarkedText],
                ['Known recognised subtotal', view.totals.knownEarmarkedText],
                ['Known unearmarked', view.totals.knownUnearmarkedText],
                ['Assets without a valuation', String(view.totals.unknownValuationAssetCount)],
                ['Active monthly contributions', view.totals.activeMonthlyContributionsText],
                ['Stated monthly cash flow', view.totals.monthlyCashflowText],
            ]),
        );

        results.append(element('h4', null, 'Assumptions'));
        const assumptions = element('ul');
        for (const assumption of view.assumptions) {
            assumptions.append(element('li', null, assumption));
        }
        results.append(assumptions);
        results.focus();
    }

    runButton.addEventListener('click', async () => {
        const built = buildGoalEarmarkingRequest(readForm());
        if (!built.ok) {
            results.replaceChildren();
            const list = element('ul', 'ge-error');
            for (const error of built.errors) list.append(element('li', null, error));
            results.append(element('h3', null, 'Not sent — fix these first'), list);
            status.textContent = 'Nothing was sent; the problems above name what is missing.';
            results.focus();
            return;
        }
        runButton.disabled = true;
        status.textContent = 'Analysing your proposed earmarks…';
        try {
            const view = await runGoalEarmarking(built.body, fetchImpl);
            renderResults(view);
            status.textContent = 'Analysis complete. Nothing was saved.';
        } catch (error) {
            results.replaceChildren();
            results.append(
                element('h3', null, 'Analysis refused'),
                element('p', 'ge-error', error.message),
            );
            status.textContent = 'The analysis was refused; no partial results were produced.';
            results.focus();
        } finally {
            runButton.disabled = false;
        }
    });

    return { readForm };
}

if (typeof document !== 'undefined') {
    const host = document.querySelector('[data-goal-earmarking-workspace]');
    if (host) mountGoalEarmarkingWorkspace(host);
}
