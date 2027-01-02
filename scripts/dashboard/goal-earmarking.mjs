/**
 * Goal earmarking analyze server boundary (WP30-11, next-wave
 * spec §6.2 / sequencing S3).
 *
 * `POST /api/v1/goals/earmarking/analyze` runs the canonical
 * `@pfo/calculators` `analyzeGoalEarmarking` over proposed
 * earmarks. This boundary computes no funding figure itself,
 * invents no goal, asset value, contribution plan, cash-flow
 * capacity, return or inflation assumption, and persists nothing:
 * earmarks are proposed state only until a separate
 * persisted-earmarks slice.
 *
 * Contract (the #689 workspace body is a valid body unchanged):
 *
 * - Body keys are exactly a subset of `{ asOfDate, goals, assets,
 *   assetEarmarks, contributionEarmarks, monthlyCashflowPaise,
 *   onOverAllocation }`; `asOfDate` and `assetEarmarks` are
 *   required, unknown keys at every level are refused, and ids /
 *   names / labels are trimmed (the trimmed form is echoed, so a
 *   duplicate created by trimming is refused, never merged).
 * - Caller supplies the proposed earmarks and any contribution
 *   plans. `goals` / `assets` may be supplied explicitly (the
 *   workspace does) or omitted, in which case the server loads
 *   them from the stored workspace payload: saved goals
 *   (`payload.goals`) and family manual holdings
 *   (`payload.familyManualHoldings`, the stored asset values that
 *   carry a valuation basis and as-of date). Other stored wealth
 *   (financial records, investment holdings) is not auto-listed,
 *   so the same wealth is never presented twice under two ids;
 *   callers earmark those by supplying `assets` explicitly.
 *   A stored goal with no recorded priority is refused naming the
 *   goal: priority is the owner's stated order and is never
 *   defaulted. When goals are loaded from storage and no
 *   contribution plan is supplied, the stored monthly
 *   contributions are the plan only when every stored goal records
 *   one (an explicit zero is a recorded "none for this goal");
 *   if any goal has none recorded the plan stays unknown.
 * - Missing is never zero. An unvalued asset is
 *   `valuePaise: null`, unknown cash-flow capacity is
 *   `monthlyCashflowPaise: null` (or omitted: no stored capacity
 *   record exists in the workspace payload, and capacity is never
 *   derived from cash-flow history), and an unknown contribution
 *   plan omits `contributionEarmarks` while a known-but-empty
 *   plan is `[]`. Entered zeros stay explicit zeros.
 * - Over-claiming an asset beyond 100% is refused by default
 *   (`onOverAllocation: "refuse"`, also when omitted). The
 *   capping `report` mode runs only when explicitly requested;
 *   the mode and whether capping was actually applied are echoed
 *   so capped figures are always labelled capped.
 * - Caps on every caller-supplied array, identical to the #689
 *   workspace caps: goals ≤ 50, assets ≤ 100, asset earmarks
 *   ≤ 500, contributions ≤ 200. Stored goals/assets are held to
 *   the same caps. Integer paise only; sub-paise, non-finite and
 *   unsafe-integer amounts are refused, never rounded, and a
 *   result carrying an unsafe-integer figure is refused whole.
 * - Response echoes the effective inputs (with the source of each
 *   part: caller / stored / unknown / not-recorded), then the
 *   canonical analysis with each asset's valuation provenance
 *   echoed onto it, plus `advisoryOnly: true` and
 *   `persisted: false`. The analysis equals a direct
 *   `analyzeGoalEarmarking` call on the echoed effective input
 *   (unknown contribution plan echoed as `null`, meaning omit).
 *   There are no rank/recommended/verdict keys; priority order is
 *   the owner's stated order, not a recommendation.
 */

// Caps bound the largest legitimate body (500 earmarks, 200
// contributions, labels/provenance); 1 MiB matches the scenario
// compare analyze endpoint and stays far under the workspace cap.
export const GOAL_EARMARKING_BODY_LIMIT_BYTES = 1024 * 1024;

export const MAX_EARMARKING_GOALS = 50;
export const MAX_EARMARKING_ASSETS = 100;
export const MAX_EARMARKING_ASSET_EARMARKS = 500;
export const MAX_EARMARKING_CONTRIBUTIONS = 200;

const BODY_KEYS = [
    'asOfDate',
    'assetEarmarks',
    'assets',
    'contributionEarmarks',
    'goals',
    'monthlyCashflowPaise',
    'onOverAllocation',
];
const GOAL_KEYS = ['id', 'name', 'priority', 'targetAmountPaise', 'targetDate'];
const ASSET_KEYS = ['id', 'label', 'valuationProvenance', 'valuePaise'];
const PROVENANCE_KEYS = ['asOfDate', 'basis'];
const CONTRIBUTION_KEYS = ['endDate', 'goalId', 'monthlyAmountPaise', 'startDate'];
const PRIORITIES = ['high', 'medium', 'low'];
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertExactKeys(value, allowed, required, label) {
    if (!isPlainObject(value)) fail(`${label} must be a JSON object.`);
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) fail(`${label} has unknown field "${key}".`);
    }
    for (const key of required) {
        if (!Object.hasOwn(value, key)) fail(`${label} must contain "${key}".`);
    }
}

function isCalendarDate(value) {
    if (typeof value !== 'string' || !CALENDAR_DATE.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

function trimmedText(value, label, maxLength) {
    if (typeof value !== 'string' || value.trim() === '') {
        fail(`${label} must be a non-empty string.`);
    }
    const trimmed = value.trim();
    if (maxLength !== undefined && trimmed.length > maxLength) {
        fail(`${label} must be at most ${String(maxLength)} characters.`);
    }
    return trimmed;
}

function safePaise(value, label, { allowZero }) {
    if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
        fail(
            `${label} must be a safe integer number of paise ` +
                `${allowZero ? 'greater than or equal to zero' : 'greater than zero'}; ` +
                'sub-paise and unsafe-integer amounts are refused, not rounded.',
        );
    }
    return value;
}

function cappedArray(value, label, cap) {
    if (!Array.isArray(value)) fail(`${label} must be an array.`);
    if (value.length > cap) fail(`At most ${String(cap)} ${label} are supported per analysis.`);
    return value;
}

function validateCallerGoals(rawGoals) {
    return cappedArray(rawGoals, 'goals', MAX_EARMARKING_GOALS).map((raw, index) => {
        const label = `goals[${String(index)}]`;
        assertExactKeys(raw, GOAL_KEYS, GOAL_KEYS, label);
        if (!PRIORITIES.includes(raw.priority)) {
            fail(`${label}.priority must be "high", "medium", or "low".`);
        }
        if (!isCalendarDate(raw.targetDate)) {
            fail(`${label}.targetDate must be a valid calendar date in YYYY-MM-DD format.`);
        }
        return {
            id: trimmedText(raw.id, `${label}.id`),
            name: trimmedText(raw.name, `${label}.name`, 80),
            priority: raw.priority,
            targetAmountPaise: safePaise(raw.targetAmountPaise, `${label}.targetAmountPaise`, {
                allowZero: false,
            }),
            targetDate: raw.targetDate,
        };
    });
}

function validateProvenance(raw, label) {
    assertExactKeys(raw, PROVENANCE_KEYS, PROVENANCE_KEYS, label);
    if (!isCalendarDate(raw.asOfDate)) {
        fail(`${label}.asOfDate must be a valid calendar date in YYYY-MM-DD format.`);
    }
    return { basis: trimmedText(raw.basis, `${label}.basis`, 120), asOfDate: raw.asOfDate };
}

function validateCallerAssets(rawAssets) {
    return cappedArray(rawAssets, 'assets', MAX_EARMARKING_ASSETS).map((raw, index) => {
        const label = `assets[${String(index)}]`;
        assertExactKeys(raw, ASSET_KEYS, ['id', 'valuePaise'], label);
        const valuePaise =
            raw.valuePaise === null
                ? null
                : safePaise(raw.valuePaise, `${label}.valuePaise`, { allowZero: true });
        let valuationProvenance = null;
        if (Object.hasOwn(raw, 'valuationProvenance') && raw.valuationProvenance !== null) {
            if (valuePaise === null) {
                fail(
                    `${label} states valuation provenance but its value is null (unknown); ` +
                        'state the value or clear the provenance.',
                );
            }
            valuationProvenance = validateProvenance(
                raw.valuationProvenance,
                `${label}.valuationProvenance`,
            );
        }
        const asset = { id: trimmedText(raw.id, `${label}.id`), valuePaise, valuationProvenance };
        if (Object.hasOwn(raw, 'label') && raw.label !== null) {
            const assetLabel = trimmedText(raw.label, `${label}.label`, 120);
            asset.label = assetLabel;
        }
        return asset;
    });
}

function validateAssetEarmarks(rawEarmarks) {
    return cappedArray(rawEarmarks, 'assetEarmarks', MAX_EARMARKING_ASSET_EARMARKS).map(
        (raw, index) => {
            const label = `assetEarmarks[${String(index)}]`;
            assertExactKeys(
                raw,
                ['allocationBasisPoints', 'amountPaise', 'assetId', 'goalId'],
                ['assetId', 'goalId'],
                label,
            );
            const hasBasisPoints = Object.hasOwn(raw, 'allocationBasisPoints');
            const hasAmount = Object.hasOwn(raw, 'amountPaise');
            if (hasBasisPoints === hasAmount) {
                fail(
                    `${label} must supply exactly one of allocationBasisPoints and amountPaise.`,
                );
            }
            const earmark = {
                assetId: trimmedText(raw.assetId, `${label}.assetId`),
                goalId: trimmedText(raw.goalId, `${label}.goalId`),
            };
            if (hasBasisPoints) {
                if (
                    !Number.isSafeInteger(raw.allocationBasisPoints) ||
                    raw.allocationBasisPoints < 1 ||
                    raw.allocationBasisPoints > 10_000
                ) {
                    fail(`${label}.allocationBasisPoints must be an integer from 1 through 10000.`);
                }
                earmark.allocationBasisPoints = raw.allocationBasisPoints;
            } else {
                earmark.amountPaise = safePaise(raw.amountPaise, `${label}.amountPaise`, {
                    allowZero: false,
                });
            }
            return earmark;
        },
    );
}

function validateContributions(rawContributions) {
    return cappedArray(rawContributions, 'contributionEarmarks', MAX_EARMARKING_CONTRIBUTIONS).map(
        (raw, index) => {
            const label = `contributionEarmarks[${String(index)}]`;
            assertExactKeys(raw, CONTRIBUTION_KEYS, ['goalId', 'monthlyAmountPaise'], label);
            const contribution = {
                goalId: trimmedText(raw.goalId, `${label}.goalId`),
                monthlyAmountPaise: safePaise(
                    raw.monthlyAmountPaise,
                    `${label}.monthlyAmountPaise`,
                    { allowZero: false },
                ),
            };
            for (const key of ['startDate', 'endDate']) {
                if (Object.hasOwn(raw, key)) {
                    if (!isCalendarDate(raw[key])) {
                        fail(`${label}.${key} must be a valid calendar date in YYYY-MM-DD format.`);
                    }
                    contribution[key] = raw[key];
                }
            }
            return contribution;
        },
    );
}

/** Exact rupees-to-paise for a stored goal target; sub-paise refuses. */
function storedRupeesToPaise(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        fail(`Stored goal ${label} has no valid target amount; supply goals explicitly.`);
    }
    const paise = Math.round(value * 100);
    if (!Number.isSafeInteger(paise) || Math.abs(value * 100 - paise) > 1e-6) {
        fail(
            `Stored goal ${label} target is not exact to paise; ` +
                'sub-paise amounts are refused, not rounded. Supply goals explicitly.',
        );
    }
    return paise;
}

function storedGoals(payload) {
    if (!isPlainObject(payload) || !Array.isArray(payload.goals)) {
        fail(
            'No stored workspace goals are available to load; supply goals explicitly. ' +
                'Nothing was persisted.',
        );
    }
    if (payload.goals.length === 0) {
        fail('No goals are stored in the workspace; supply goals explicitly. Nothing was persisted.');
    }
    if (payload.goals.length > MAX_EARMARKING_GOALS) {
        fail(`At most ${String(MAX_EARMARKING_GOALS)} goals are supported per analysis.`);
    }
    return payload.goals.map((goal) => {
        const id = typeof goal?.id === 'string' ? goal.id.trim() : '';
        const label = id === '' ? '(no id)' : `"${id}"`;
        if (id === '') fail('A stored goal has no id; supply goals explicitly.');
        if (!PRIORITIES.includes(goal.priority)) {
            fail(
                `Stored goal ${label} has no recorded priority, so its place in the ` +
                    'owner-stated order is unknown and is never defaulted; ' +
                    'record a priority or supply goals explicitly.',
            );
        }
        if (!isCalendarDate(goal.targetDate)) {
            fail(`Stored goal ${label} has no valid target date; supply goals explicitly.`);
        }
        return {
            id,
            name: trimmedText(goal.name, `Stored goal ${label} name`, 80),
            priority: goal.priority,
            targetAmountPaise: storedRupeesToPaise(goal.targetAmount, label),
            targetDate: goal.targetDate,
            monthlyContributionPaise: goal.monthlyContributionPaise,
        };
    });
}

function storedAssets(payload) {
    if (!isPlainObject(payload) || !Array.isArray(payload.familyManualHoldings)) {
        fail(
            'No stored workspace asset values are available to load; supply assets explicitly. ' +
                'Nothing was persisted.',
        );
    }
    if (payload.familyManualHoldings.length > MAX_EARMARKING_ASSETS) {
        fail(`At most ${String(MAX_EARMARKING_ASSETS)} assets are supported per analysis.`);
    }
    return payload.familyManualHoldings.map((holding) => {
        const id = typeof holding?.id === 'string' ? holding.id.trim() : '';
        if (id === '') fail('A stored manual holding has no id; supply assets explicitly.');
        const asOfDate =
            typeof holding.asOf === 'string' ? holding.asOf.slice(0, 10) : '';
        if (!isCalendarDate(asOfDate) || typeof holding.valuationBasis !== 'string') {
            fail(
                `Stored manual holding "${id}" has no recorded valuation basis/as-of; ` +
                    'supply assets explicitly.',
            );
        }
        return {
            id,
            label: trimmedText(holding.description, `Stored manual holding "${id}" description`, 120),
            valuePaise: safePaise(holding.valueMinorUnits, `Stored manual holding "${id}" value`, {
                allowZero: true,
            }),
            valuationProvenance: {
                basis: trimmedText(holding.valuationBasis, `Stored manual holding "${id}" basis`, 120),
                asOfDate,
            },
        };
    });
}

/**
 * Stored contribution plan, or `undefined` (unknown) when any
 * stored goal has no recorded monthly contribution. Explicit
 * zeros are recorded "none for this goal" and produce no row.
 */
function storedContributions(goalsWithPlans) {
    const contributions = [];
    for (const goal of goalsWithPlans) {
        if (!Number.isSafeInteger(goal.monthlyContributionPaise) || goal.monthlyContributionPaise < 0) {
            return undefined;
        }
        if (goal.monthlyContributionPaise > 0) {
            contributions.push({
                goalId: goal.id,
                monthlyAmountPaise: goal.monthlyContributionPaise,
            });
        }
    }
    return contributions;
}

function assertSafeFigures(value, path = 'analysis') {
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
            fail(
                `Goal earmarking result figure at ${path} is outside the safe-integer range; ` +
                    'the analysis was refused whole rather than rounded.',
            );
        }
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((entry, index) => assertSafeFigures(entry, `${path}[${String(index)}]`));
        return;
    }
    if (isPlainObject(value)) {
        for (const [key, entry] of Object.entries(value)) {
            assertSafeFigures(entry, `${path}.${key}`);
        }
    }
}

/**
 * Validate the exact body shape, resolve stored inputs where the
 * caller omitted them, then delegate to the canonical package.
 * Deeper validation (duplicate ids/earmarks, unknown references,
 * over-100% refusal, contribution windows) is the package's, and
 * its refusal message is surfaced unchanged by the route.
 * `loadStoredPayload` and `loadCalculators` are injectable for
 * tests; production callers get the SQLite workspace payload (or
 * null) and the built `@pfo/calculators` dist.
 */
export async function analyzeGoalEarmarkingRequest(
    body,
    {
        loadStoredPayload = () => null,
        loadCalculators = () => import('../../packages/calculators/dist/index.js'),
    } = {},
) {
    if (!isPlainObject(body)) fail('Goal earmarking body must be a JSON object.');
    for (const key of Object.keys(body)) {
        if (!BODY_KEYS.includes(key)) {
            fail(
                `Goal earmarking body has unknown field "${key}"; allowed keys are: ` +
                    `${BODY_KEYS.join(',')}.`,
            );
        }
    }
    if (!Object.hasOwn(body, 'asOfDate') || !Object.hasOwn(body, 'assetEarmarks')) {
        fail('Goal earmarking body must contain "asOfDate" and "assetEarmarks".');
    }
    if (!isCalendarDate(body.asOfDate)) {
        fail('asOfDate must be a valid calendar date in YYYY-MM-DD format.');
    }
    const onOverAllocation = Object.hasOwn(body, 'onOverAllocation')
        ? body.onOverAllocation
        : 'refuse';
    if (onOverAllocation !== 'refuse' && onOverAllocation !== 'report') {
        fail('onOverAllocation must be "refuse" or "report".');
    }
    const assetEarmarks = validateAssetEarmarks(body.assetEarmarks);

    const needsStored =
        !Object.hasOwn(body, 'goals') || !Object.hasOwn(body, 'assets');
    let payload = null;
    if (needsStored) {
        try {
            payload = loadStoredPayload();
        } catch {
            fail(
                'Stored workspace could not be read, so stored goals/asset values ' +
                    'cannot be loaded; supply them explicitly. Nothing was persisted.',
                500,
            );
        }
    }

    let goals;
    let goalsSource;
    let storedPlan;
    if (Object.hasOwn(body, 'goals')) {
        goals = validateCallerGoals(body.goals);
        goalsSource = 'caller';
    } else {
        const loaded = storedGoals(payload);
        storedPlan = storedContributions(loaded);
        goals = loaded.map((goal) => ({
            id: goal.id,
            name: goal.name,
            priority: goal.priority,
            targetAmountPaise: goal.targetAmountPaise,
            targetDate: goal.targetDate,
        }));
        goalsSource = 'stored';
    }

    let assets;
    let assetsSource;
    if (Object.hasOwn(body, 'assets')) {
        assets = validateCallerAssets(body.assets);
        assetsSource = 'caller';
    } else {
        assets = storedAssets(payload);
        assetsSource = 'stored';
    }

    let contributionEarmarks;
    let contributionsSource;
    if (Object.hasOwn(body, 'contributionEarmarks')) {
        contributionEarmarks = validateContributions(body.contributionEarmarks);
        contributionsSource = 'caller';
    } else if (storedPlan !== undefined) {
        contributionEarmarks = storedPlan;
        contributionsSource = 'stored';
    } else {
        contributionEarmarks = undefined;
        contributionsSource = 'unknown';
    }

    let monthlyCashflowPaise;
    let cashflowSource;
    if (Object.hasOwn(body, 'monthlyCashflowPaise')) {
        monthlyCashflowPaise =
            body.monthlyCashflowPaise === null
                ? null
                : safePaise(body.monthlyCashflowPaise, 'monthlyCashflowPaise', {
                      allowZero: true,
                  });
        cashflowSource = 'caller';
    } else {
        // No stored monthly cash-flow capacity record exists, and
        // deriving one from cash-flow history would invent it.
        monthlyCashflowPaise = null;
        cashflowSource = 'not-recorded';
    }

    // Basis-point claims are converted by the analyzer as
    // floor(value * bp / 10000); refuse a product outside the
    // safe-integer range, where that float arithmetic could move
    // the recognised amount by paise.
    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    for (const earmark of assetEarmarks) {
        const asset = assetById.get(earmark.assetId);
        if (
            asset !== undefined &&
            asset.valuePaise !== null &&
            earmark.allocationBasisPoints !== undefined &&
            BigInt(asset.valuePaise) * BigInt(earmark.allocationBasisPoints) >
                BigInt(Number.MAX_SAFE_INTEGER)
        ) {
            fail(
                `Asset "${asset.id}" value is too large for an exact basis-point claim ` +
                    'within the safe-integer range; use a fixed-amount earmark instead.',
            );
        }
    }

    let calculators;
    try {
        calculators = await loadCalculators();
    } catch {
        fail(
            'Goal earmarking is unavailable: the calculators package build could not be ' +
                'loaded. Rebuild the workspace packages and retry; nothing was persisted.',
            500,
        );
    }

    const analysis = calculators.analyzeGoalEarmarking({
        asOfDate: new Date(`${body.asOfDate}T00:00:00Z`),
        goals,
        assets: assets.map((asset) =>
            asset.label === undefined
                ? { id: asset.id, valuePaise: asset.valuePaise }
                : { id: asset.id, label: asset.label, valuePaise: asset.valuePaise },
        ),
        assetEarmarks,
        ...(contributionEarmarks === undefined ? {} : { contributionEarmarks }),
        monthlyCashflowPaise,
        onOverAllocation,
    });
    assertSafeFigures(analysis);

    const provenanceById = new Map(assets.map((asset) => [asset.id, asset.valuationProvenance]));
    return {
        advisoryOnly: true,
        persisted: false,
        onOverAllocation,
        cappingApplied: analysis.conflicts.some(
            (conflict) =>
                conflict.kind === 'asset-over-earmarked' &&
                ((conflict.excessPaise ?? 0) > 0 || (conflict.excessBasisPoints ?? 0) > 0),
        ),
        effectiveInputs: {
            asOfDate: body.asOfDate,
            goals,
            assets,
            assetEarmarks,
            // Null means the contribution plan is unknown (omit it
            // when calling the analyzer directly); [] is a known
            // plan with no contributions. The two never merge.
            contributionEarmarks: contributionEarmarks ?? null,
            monthlyCashflowPaise,
            onOverAllocation,
            sources: {
                goals: goalsSource,
                assets: assetsSource,
                contributionEarmarks: contributionsSource,
                monthlyCashflowPaise: cashflowSource,
            },
        },
        analysis: {
            ...analysis,
            assets: analysis.assets.map((asset) => ({
                ...asset,
                valuationProvenance: provenanceById.get(asset.assetId) ?? null,
            })),
        },
    };
}
