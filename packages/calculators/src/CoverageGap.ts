import { isFigureOriginChannel, type FigureOriginChannel } from '@pfo/models';

/**
 * Needs-based coverage-gap analysis, v1 (WP30-12, owner ruling A).
 *
 * Package-level, deterministic, decision-support arithmetic over
 * explicit caller-supplied inputs:
 *
 *     gapPaise = totalNeedsPaise
 *              - existingLifeCoverPaise
 *              - earmarkedAssetsPaise
 *
 * Boundaries, by design (no invented formula or default anywhere):
 * - Every needs line is owner-entered. There is no income multiple,
 *   human-life-value formula, adequacy band, or prefilled amount in
 *   this module; those views would need a separate owner ruling.
 * - A blank needs line is `null` (missing) and makes the life gap
 *   cannot-compute, naming the line. An explicit owner-entered zero
 *   is honoured and is structurally distinct from missing. Missing
 *   is never treated as zero.
 * - Only active recorded life / term-life policies net against the
 *   life gap; only active recorded health policies count toward the
 *   recorded health sum insured. Every other policy is listed as
 *   excluded with its reason — never silently counted, never
 *   silently dropped. Health cover never nets the life gap and life
 *   cover never nets the health comparison.
 * - Health is recorded sum insured versus an owner-set target only.
 *   No adequacy verdict is produced for either section: a negative
 *   life gap is arithmetic surplus, shown with the same formula, and
 *   the result carries no recommend / rank / verdict field.
 * - Earmarked assets are an analyzer input only. Selecting one here
 *   creates no goal earmark (WP30-11) and mutates no record.
 * - The insurance register in `apps/dashboard/obligations-register.js`
 *   is the real policy record; `packages/models` insurance is a thin
 *   record, so this analyzer deliberately does not build on it.
 *   Callers map recorded policies in, using the register's type and
 *   status vocabulary mirrored below. The calculator reads no
 *   register, storage, or clock.
 * - Provenance uses the WP30-08 `FigureOriginChannel` vocabulary
 *   from `@pfo/models`; it is consumed, not forked. Needs lines and
 *   the health target are owner-entered (`manual`). A policy or
 *   asset whose origin was not recorded keeps `origin: null` — it is
 *   never upgraded. Demo/fixture inputs are flagged and can never
 *   present as trustworthy household figures.
 *
 * All monetary values are integer paise (INR). UI, persistence, and
 * shell wiring are follow-up slices (WP30-12-B/C); v1 ships the
 * calculator, its public exports, tests, and documentation only.
 */

export const COVERAGE_GAP_DISCLAIMER =
    '⚠ professional validation required: have an insurance adviser validate these inputs ' +
    'and figures before acting on any gap. This analysis is decision support only; it does ' +
    'not recommend a policy, insurer, or purchase, and it is not insurance, tax, or legal advice.';

export const COVERAGE_GAP_FORMULA =
    'gapPaise = totalNeedsPaise - existingLifeCoverPaise - earmarkedAssetsPaise';

export const COVERAGE_GAP_HEALTH_FORMULA =
    'differencePaise = recordedHealthCoverPaise - ownerHealthTargetPaise';

export const COVERAGE_GAP_ASSUMPTIONS: readonly string[] = [
    'Every needs line and the health target are owner-entered per analysis; no income multiple, adequacy formula, threshold, or prefilled amount is applied.',
    'A missing (null) needs line, policy sum assured, or earmarked-asset value makes the affected figure cannot-compute (null) and is named; missing is never treated as zero. An explicit owner-entered zero is honoured.',
    'Only active life / term-life policies net against the life gap and only active health policies count toward recorded health cover; every other policy is listed as excluded with its reason.',
    'An empty policies list states that no recorded policies were supplied, and an empty earmarked-assets list states that the owner selected none; both are explicit caller statements, distinct from a missing value on a supplied record.',
    'A negative gap is arithmetic surplus under the same formula. It is not a verdict that cover is adequate, and no policy, insurer, or purchase is recommended.',
    'Earmarking an asset here is an analyzer input only; it creates no goal earmark and mutates no record.',
    'Per-insured-person grouping follows the insuredLabel exactly as recorded; labels are never mapped to family members.',
];

/** Input-validation caps only; they are not guidance or advice. */
export const MAX_COVERAGE_GAP_POLICIES = 500;
export const MAX_COVERAGE_GAP_EARMARKED_ASSETS = 500;
/**
 * Input-validation bound for the owner-entered income-replacement
 * years (0..100). It refuses implausible typing errors; it is not a
 * suggested horizon.
 */
export const MAX_COVERAGE_GAP_INCOME_REPLACEMENT_YEARS = 100;

/** Policy type vocabulary of the dashboard insurance register. */
export type CoveragePolicyType =
    | 'health'
    | 'life'
    | 'term-life'
    | 'vehicle'
    | 'home'
    | 'travel'
    | 'accident'
    | 'disability'
    | 'business'
    | 'other';

export const COVERAGE_POLICY_TYPES: readonly CoveragePolicyType[] = [
    'health',
    'life',
    'term-life',
    'vehicle',
    'home',
    'travel',
    'accident',
    'disability',
    'business',
    'other',
];

/** Policy status vocabulary of the dashboard insurance register. */
export type CoveragePolicyStatus = 'active' | 'lapsed' | 'matured' | 'closed';

export const COVERAGE_POLICY_STATUSES: readonly CoveragePolicyStatus[] = [
    'active',
    'lapsed',
    'matured',
    'closed',
];

/**
 * The four owner-entered life needs lines. Each field is required
 * and may be `null` to state "not entered yet" (blank), which makes
 * the gap cannot-compute. Enter an explicit `0` to state the owner
 * assessed that line as zero. Nothing is prefilled from income, the
 * liabilities register, or goals.
 */
export interface CoverageGapNeedsLines {
    /** Owner-entered annual income-replacement need, integer paise, or null when blank. */
    readonly incomeReplacementAnnualPaise: number | null;
    /** Owner-entered years of income replacement, 0..100, or null when blank. */
    readonly incomeReplacementYears: number | null;
    /** Owner-entered outstanding liabilities provision, integer paise, or null when blank. */
    readonly outstandingLiabilitiesPaise: number | null;
    /** Owner-entered goal / education provisions, integer paise, or null when blank. */
    readonly goalEducationProvisionsPaise: number | null;
    /** Owner-entered final-expenses provision, integer paise, or null when blank. */
    readonly finalExpensesPaise: number | null;
}

/** One recorded policy, mapped in by the caller from the register. */
export interface CoverageGapPolicyInput {
    readonly id: string;
    readonly policyType: CoveragePolicyType;
    readonly status: CoveragePolicyStatus;
    /** Insured person label exactly as recorded; never mapped to a family member. */
    readonly insuredLabel: string;
    /**
     * Recorded sum assured in integer paise, or `null` when the
     * record carries no sum assured. A missing sum on a counted
     * (active life/health) policy makes that section cannot-compute;
     * it is never read as zero.
     */
    readonly sumAssuredPaise: number | null;
    readonly policyName?: string;
    readonly insurer?: string;
    /**
     * WP30-08 origin of the recorded figure when known. Omit when
     * not recorded; the result preserves that absence as `null`.
     */
    readonly origin?: FigureOriginChannel;
}

/** One owner-selected recorded asset earmarked against the life gap. */
export interface CoverageGapEarmarkedAssetInput {
    readonly id: string;
    readonly label: string;
    /**
     * Recorded value in integer paise, or `null` when the selected
     * asset has no valuation. A selected-but-unvalued asset makes
     * the gap cannot-compute; it is never read as zero.
     */
    readonly valuePaise: number | null;
    /** Valuation basis as recorded (e.g. verified / manual-estimate), echoed verbatim. */
    readonly basis?: string;
    /** Valuation as-of calendar date (YYYY-MM-DD) as recorded, echoed verbatim. */
    readonly asOf?: string;
    /** WP30-08 origin of the recorded value when known; omit when not recorded. */
    readonly origin?: FigureOriginChannel;
}

export interface CoverageGapInput {
    readonly needs: CoverageGapNeedsLines;
    /**
     * Recorded policies mapped in by the caller. An empty list is an
     * explicit statement that no recorded policies were supplied.
     */
    readonly policies: readonly CoverageGapPolicyInput[];
    /**
     * Owner-selected earmarked assets. An empty list is an explicit
     * statement that the owner selected none.
     */
    readonly earmarkedAssets: readonly CoverageGapEarmarkedAssetInput[];
    /**
     * Owner-set health-cover target in integer paise, or `null` when
     * the owner has not set one: recorded health cover is still
     * shown and the comparison is cannot-compute. An explicit `0`
     * target is honoured as entered.
     */
    readonly ownerHealthTargetPaise: number | null;
}

export type CoverageGapNeedsLineKey =
    'income-replacement' | 'outstanding-liabilities' | 'goal-education' | 'final-expenses';

export interface CoverageGapNeedsLineResult {
    readonly key: CoverageGapNeedsLineKey;
    readonly label: string;
    /** Line amount in paise, or null when any input of the line is missing. */
    readonly amountPaise: number | null;
    /** Income-replacement inputs echoed beside the product; null on other lines. */
    readonly annualPaise: number | null;
    readonly years: number | null;
    readonly origin: 'manual';
    readonly provenanceLabel: 'Owner-entered needs line';
}

export interface CoverageGapPolicyResult {
    readonly id: string;
    readonly policyType: CoveragePolicyType;
    readonly status: CoveragePolicyStatus;
    readonly insuredLabel: string;
    readonly policyName: string | null;
    readonly insurer: string | null;
    readonly sumAssuredPaise: number | null;
    /** Section this policy counts toward, or null when excluded. */
    readonly countedToward: 'life' | 'health' | null;
    /** Why the policy does not count; null when it counts. */
    readonly exclusionReason: string | null;
    readonly origin: FigureOriginChannel | null;
    readonly provenanceLabel: string;
}

export interface CoverageGapEarmarkedAssetResult {
    readonly id: string;
    readonly label: string;
    readonly valuePaise: number | null;
    readonly basis: string | null;
    readonly asOf: string | null;
    readonly origin: FigureOriginChannel | null;
    readonly provenanceLabel: string;
}

/** Cover grouped by the recorded insuredLabel, exactly as recorded. */
export interface CoverageGapInsuredLabelCover {
    readonly insuredLabel: string;
    /** Sum of counted life policies for this label, or null when one lacks a sum assured. */
    readonly lifeCoverPaise: number | null;
    /** Sum of counted health policies for this label, or null when one lacks a sum assured. */
    readonly healthCoverPaise: number | null;
    readonly lifePolicyIds: readonly string[];
    readonly healthPolicyIds: readonly string[];
}

export type CoverageGapMissingCode =
    | 'needs-line-missing'
    | 'policy-sum-assured-missing'
    | 'earmarked-asset-value-missing'
    | 'health-target-missing';

export interface CoverageGapMissingInput {
    readonly code: CoverageGapMissingCode;
    /** Input field (or record id) that is missing, for UI naming. */
    readonly field: string;
    readonly label: string;
}

export interface CoverageGapHealthResult {
    readonly formula: typeof COVERAGE_GAP_HEALTH_FORMULA;
    /** Recorded active health sum insured, or null when a counted policy lacks a sum. */
    readonly recordedHealthCoverPaise: number | null;
    readonly ownerHealthTargetPaise: number | null;
    /**
     * Recorded minus owner target, arithmetic only (no adequacy
     * verdict), or null when either side is missing.
     */
    readonly differencePaise: number | null;
    readonly canComputeComparison: boolean;
    readonly missingInputs: readonly CoverageGapMissingInput[];
    readonly targetOrigin: 'manual';
    readonly targetProvenanceLabel: 'Owner-set health target';
}

export interface CoverageGapResult {
    readonly advisoryOnly: true;
    readonly professionalValidationRequired: true;
    readonly disclaimer: typeof COVERAGE_GAP_DISCLAIMER;
    readonly formula: typeof COVERAGE_GAP_FORMULA;
    readonly assumptions: readonly string[];
    readonly needsLines: readonly CoverageGapNeedsLineResult[];
    /** Sum of the four needs lines, or null when any line is missing. */
    readonly totalNeedsPaise: number | null;
    /** Sum of counted active life / term-life cover, or null when a counted policy lacks a sum. */
    readonly existingLifeCoverPaise: number | null;
    /** Sum of owner-selected earmarked assets, or null when a selected asset is unvalued. */
    readonly earmarkedAssetsPaise: number | null;
    /**
     * totalNeeds - existingLifeCover - earmarkedAssets. Negative is
     * arithmetic surplus under the same formula, not a verdict.
     * Null when any term cannot be computed.
     */
    readonly gapPaise: number | null;
    readonly canComputeLifeGap: boolean;
    readonly lifeMissingInputs: readonly CoverageGapMissingInput[];
    /** Every supplied policy, counted or excluded with reason, sorted by id. */
    readonly policies: readonly CoverageGapPolicyResult[];
    readonly earmarkedAssets: readonly CoverageGapEarmarkedAssetResult[];
    readonly coverByInsuredLabel: readonly CoverageGapInsuredLabelCover[];
    readonly health: CoverageGapHealthResult;
    /** True when a counted policy or earmarked asset is demo/fixture data. */
    readonly containsDemoOrFixtureInputs: boolean;
    readonly inputOriginWarnings: readonly string[];
}

const INPUT_KEYS = new Set(['needs', 'policies', 'earmarkedAssets', 'ownerHealthTargetPaise']);
const NEEDS_KEYS = new Set([
    'incomeReplacementAnnualPaise',
    'incomeReplacementYears',
    'outstandingLiabilitiesPaise',
    'goalEducationProvisionsPaise',
    'finalExpensesPaise',
]);
const POLICY_KEYS = new Set([
    'id',
    'policyType',
    'status',
    'insuredLabel',
    'sumAssuredPaise',
    'policyName',
    'insurer',
    'origin',
]);
const ASSET_KEYS = new Set(['id', 'label', 'valuePaise', 'basis', 'asOf', 'origin']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertOnlyKeys(
    value: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    what: string,
): void {
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${what}: unknown field "${key}". Unknown fields are refused rather than ` +
                    'ignored, so a misspelled input cannot silently drop out.',
            );
        }
    }
}

function requireField(value: Record<string, unknown>, field: string, what: string): unknown {
    const fieldValue = value[field];
    if (fieldValue === undefined) {
        throw new RangeError(
            `${what}: ${field} is required. Supply it explicitly; use null for a ` +
                'known-missing value so missing is never read as zero.',
        );
    }
    return fieldValue;
}

function requireText(value: unknown, field: string, what: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${what}: ${field} must be non-empty text.`);
    }
    return value.trim();
}

function optionalText(value: unknown, field: string, what: string): string | undefined {
    return value === undefined ? undefined : requireText(value, field, what);
}

/** Integer paise >= 0, or null for an explicitly missing value. */
function paiseOrNull(value: unknown, field: string, what: string): number | null {
    if (value === null) {
        return null;
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(
            `${what}: ${field} must be a non-negative integer number of paise, ` +
                'or null when the value is missing. Sub-paise amounts are refused, not rounded.',
        );
    }
    return value;
}

function yearsOrNull(value: unknown, what: string): number | null {
    if (value === null) {
        return null;
    }
    if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 0 ||
        value > MAX_COVERAGE_GAP_INCOME_REPLACEMENT_YEARS
    ) {
        throw new RangeError(
            `${what}: incomeReplacementYears must be a whole number of years between 0 and ` +
                `${String(MAX_COVERAGE_GAP_INCOME_REPLACEMENT_YEARS)} (input validation only, not a ` +
                'suggested horizon), or null when blank.',
        );
    }
    return value;
}

function optionalOrigin(value: unknown, what: string): FigureOriginChannel | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (!isFigureOriginChannel(value)) {
        throw new RangeError(
            `${what}: origin must be a recognised figure origin; an unrecognised ` +
                'origin is refused, never defaulted.',
        );
    }
    return value;
}

function optionalCalendarDate(value: unknown, what: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        throw new RangeError(`${what}: asOf must be a calendar date (YYYY-MM-DD).`);
    }
    const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError(`${what}: asOf must be a real calendar date (YYYY-MM-DD).`);
    }
    return value;
}

function checkedSum(values: readonly number[], what: string): number {
    let total = 0;
    for (const value of values) {
        total += value;
        if (!Number.isSafeInteger(total)) {
            throw new RangeError(`${what} exceeds the safe integer paise range.`);
        }
    }
    return total;
}

function validateNeeds(value: unknown): CoverageGapNeedsLines {
    if (!isRecord(value)) {
        throw new RangeError('needs: the four owner-entered needs lines are required.');
    }
    assertOnlyKeys(value, NEEDS_KEYS, 'needs');
    return Object.freeze({
        incomeReplacementAnnualPaise: paiseOrNull(
            requireField(value, 'incomeReplacementAnnualPaise', 'needs'),
            'incomeReplacementAnnualPaise',
            'needs',
        ),
        incomeReplacementYears: yearsOrNull(
            requireField(value, 'incomeReplacementYears', 'needs'),
            'needs',
        ),
        outstandingLiabilitiesPaise: paiseOrNull(
            requireField(value, 'outstandingLiabilitiesPaise', 'needs'),
            'outstandingLiabilitiesPaise',
            'needs',
        ),
        goalEducationProvisionsPaise: paiseOrNull(
            requireField(value, 'goalEducationProvisionsPaise', 'needs'),
            'goalEducationProvisionsPaise',
            'needs',
        ),
        finalExpensesPaise: paiseOrNull(
            requireField(value, 'finalExpensesPaise', 'needs'),
            'finalExpensesPaise',
            'needs',
        ),
    });
}

function validatePolicies(value: unknown): readonly CoverageGapPolicyInput[] {
    if (!Array.isArray(value)) {
        throw new RangeError(
            'policies: a list of recorded policies is required (empty states none supplied).',
        );
    }
    if (value.length > MAX_COVERAGE_GAP_POLICIES) {
        throw new RangeError(
            `policies: at most ${String(MAX_COVERAGE_GAP_POLICIES)} policies per analysis ` +
                '(input-validation cap).',
        );
    }
    const seen = new Set<string>();
    return Object.freeze(
        value.map((entry, index) => {
            const what = `policies[${String(index)}]`;
            if (!isRecord(entry)) {
                throw new RangeError(`${what}: each policy must be an object.`);
            }
            assertOnlyKeys(entry, POLICY_KEYS, what);
            const id = requireText(requireField(entry, 'id', what), 'id', what);
            if (seen.has(id)) {
                throw new RangeError(`policies: duplicate policy id "${id}".`);
            }
            seen.add(id);
            const policyType = requireField(entry, 'policyType', what);
            if (!(COVERAGE_POLICY_TYPES as readonly unknown[]).includes(policyType)) {
                throw new RangeError(
                    `${what}: policyType must be one of ${COVERAGE_POLICY_TYPES.join(', ')}.`,
                );
            }
            const status = requireField(entry, 'status', what);
            if (!(COVERAGE_POLICY_STATUSES as readonly unknown[]).includes(status)) {
                throw new RangeError(
                    `${what}: status must be one of ${COVERAGE_POLICY_STATUSES.join(', ')}.`,
                );
            }
            const policyName = optionalText(entry['policyName'], 'policyName', what);
            const insurer = optionalText(entry['insurer'], 'insurer', what);
            const origin = optionalOrigin(entry['origin'], what);
            return Object.freeze({
                id,
                policyType: policyType as CoveragePolicyType,
                status: status as CoveragePolicyStatus,
                insuredLabel: requireText(
                    requireField(entry, 'insuredLabel', what),
                    'insuredLabel',
                    what,
                ),
                sumAssuredPaise: paiseOrNull(
                    requireField(entry, 'sumAssuredPaise', what),
                    'sumAssuredPaise',
                    what,
                ),
                ...(policyName === undefined ? {} : { policyName }),
                ...(insurer === undefined ? {} : { insurer }),
                ...(origin === undefined ? {} : { origin }),
            });
        }),
    );
}

function validateEarmarkedAssets(value: unknown): readonly CoverageGapEarmarkedAssetInput[] {
    if (!Array.isArray(value)) {
        throw new RangeError(
            'earmarkedAssets: a list of owner-selected assets is required ' +
                '(empty states the owner selected none).',
        );
    }
    if (value.length > MAX_COVERAGE_GAP_EARMARKED_ASSETS) {
        throw new RangeError(
            `earmarkedAssets: at most ${String(MAX_COVERAGE_GAP_EARMARKED_ASSETS)} assets per ` +
                'analysis (input-validation cap).',
        );
    }
    const seen = new Set<string>();
    return Object.freeze(
        value.map((entry, index) => {
            const what = `earmarkedAssets[${String(index)}]`;
            if (!isRecord(entry)) {
                throw new RangeError(`${what}: each earmarked asset must be an object.`);
            }
            assertOnlyKeys(entry, ASSET_KEYS, what);
            const id = requireText(requireField(entry, 'id', what), 'id', what);
            if (seen.has(id)) {
                throw new RangeError(`earmarkedAssets: duplicate asset id "${id}".`);
            }
            seen.add(id);
            const basis = optionalText(entry['basis'], 'basis', what);
            const asOf = optionalCalendarDate(entry['asOf'], what);
            const origin = optionalOrigin(entry['origin'], what);
            return Object.freeze({
                id,
                label: requireText(requireField(entry, 'label', what), 'label', what),
                valuePaise: paiseOrNull(
                    requireField(entry, 'valuePaise', what),
                    'valuePaise',
                    what,
                ),
                ...(basis === undefined ? {} : { basis }),
                ...(asOf === undefined ? {} : { asOf }),
                ...(origin === undefined ? {} : { origin }),
            });
        }),
    );
}

/**
 * Validate and normalise a coverage-gap input. Exact keys only;
 * invalid values are refused, while explicitly missing values
 * (`null`) pass through so the analyzer can report cannot-compute
 * instead of inventing a zero.
 */
export function validateCoverageGapInput(input: unknown): CoverageGapInput {
    if (!isRecord(input)) {
        throw new RangeError('Coverage-gap input is required.');
    }
    assertOnlyKeys(input, INPUT_KEYS, 'coverage-gap input');
    return Object.freeze({
        needs: validateNeeds(requireField(input, 'needs', 'coverage-gap input')),
        policies: validatePolicies(requireField(input, 'policies', 'coverage-gap input')),
        earmarkedAssets: validateEarmarkedAssets(
            requireField(input, 'earmarkedAssets', 'coverage-gap input'),
        ),
        ownerHealthTargetPaise: paiseOrNull(
            requireField(input, 'ownerHealthTargetPaise', 'coverage-gap input'),
            'ownerHealthTargetPaise',
            'coverage-gap input',
        ),
    });
}

function byId<T extends { readonly id: string }>(a: T, b: T): number {
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function recordedProvenanceLabel(
    kind: 'policy' | 'asset',
    origin: FigureOriginChannel | undefined,
): string {
    return origin === undefined
        ? `Recorded ${kind} — origin not recorded`
        : `Recorded ${kind} — origin: ${origin}`;
}

/**
 * Analyse the needs-based life coverage gap and the recorded-health
 * versus owner-target comparison. Deterministic under policy and
 * asset reordering: echoes are sorted by id and grouping by label.
 */
export function analyzeCoverageGap(input: CoverageGapInput): CoverageGapResult {
    const validated = validateCoverageGapInput(input);
    const { needs } = validated;
    const lifeMissingInputs: CoverageGapMissingInput[] = [];
    const healthMissingInputs: CoverageGapMissingInput[] = [];

    const incomeAmountPaise =
        needs.incomeReplacementAnnualPaise === null || needs.incomeReplacementYears === null
            ? null
            : needs.incomeReplacementAnnualPaise * needs.incomeReplacementYears;
    if (incomeAmountPaise !== null && !Number.isSafeInteger(incomeAmountPaise)) {
        throw new RangeError('Income-replacement line exceeds the safe integer paise range.');
    }
    if (needs.incomeReplacementAnnualPaise === null) {
        lifeMissingInputs.push({
            code: 'needs-line-missing',
            field: 'incomeReplacementAnnualPaise',
            label: 'Income replacement — annual need',
        });
    }
    if (needs.incomeReplacementYears === null) {
        lifeMissingInputs.push({
            code: 'needs-line-missing',
            field: 'incomeReplacementYears',
            label: 'Income replacement — years',
        });
    }
    const simpleLines: ReadonlyArray<{
        key: CoverageGapNeedsLineKey;
        label: string;
        field: string;
        amountPaise: number | null;
    }> = [
        {
            key: 'outstanding-liabilities',
            label: 'Outstanding liabilities',
            field: 'outstandingLiabilitiesPaise',
            amountPaise: needs.outstandingLiabilitiesPaise,
        },
        {
            key: 'goal-education',
            label: 'Goal / education provisions',
            field: 'goalEducationProvisionsPaise',
            amountPaise: needs.goalEducationProvisionsPaise,
        },
        {
            key: 'final-expenses',
            label: 'Final expenses',
            field: 'finalExpensesPaise',
            amountPaise: needs.finalExpensesPaise,
        },
    ];
    for (const line of simpleLines) {
        if (line.amountPaise === null) {
            lifeMissingInputs.push({
                code: 'needs-line-missing',
                field: line.field,
                label: line.label,
            });
        }
    }
    const needsLines: readonly CoverageGapNeedsLineResult[] = Object.freeze([
        Object.freeze({
            key: 'income-replacement' as const,
            label: 'Income replacement',
            amountPaise: incomeAmountPaise,
            annualPaise: needs.incomeReplacementAnnualPaise,
            years: needs.incomeReplacementYears,
            origin: 'manual' as const,
            provenanceLabel: 'Owner-entered needs line' as const,
        }),
        ...simpleLines.map((line) =>
            Object.freeze({
                key: line.key,
                label: line.label,
                amountPaise: line.amountPaise,
                annualPaise: null,
                years: null,
                origin: 'manual' as const,
                provenanceLabel: 'Owner-entered needs line' as const,
            }),
        ),
    ]);
    const totalNeedsPaise = needsLines.some((line) => line.amountPaise === null)
        ? null
        : checkedSum(
              needsLines.map((line) => line.amountPaise as number),
              'Total needs',
          );

    const policies: readonly CoverageGapPolicyResult[] = Object.freeze(
        [...validated.policies].sort(byId).map((policy) => {
            let countedToward: 'life' | 'health' | null = null;
            let exclusionReason: string | null = null;
            if (policy.status !== 'active') {
                exclusionReason = `Status is ${policy.status}; only active policies count.`;
            } else if (policy.policyType === 'life' || policy.policyType === 'term-life') {
                countedToward = 'life';
            } else if (policy.policyType === 'health') {
                countedToward = 'health';
            } else {
                exclusionReason =
                    `Type is ${policy.policyType}; only life / term-life nets the life gap ` +
                    'and only health counts toward recorded health cover.';
            }
            return Object.freeze({
                id: policy.id,
                policyType: policy.policyType,
                status: policy.status,
                insuredLabel: policy.insuredLabel,
                policyName: policy.policyName ?? null,
                insurer: policy.insurer ?? null,
                sumAssuredPaise: policy.sumAssuredPaise,
                countedToward,
                exclusionReason,
                origin: policy.origin ?? null,
                provenanceLabel: recordedProvenanceLabel('policy', policy.origin),
            });
        }),
    );

    const countedSum = (
        section: 'life' | 'health',
        missing: CoverageGapMissingInput[],
        what: string,
    ): number | null => {
        const counted = policies.filter((policy) => policy.countedToward === section);
        let complete = true;
        for (const policy of counted) {
            if (policy.sumAssuredPaise === null) {
                complete = false;
                missing.push({
                    code: 'policy-sum-assured-missing',
                    field: policy.id,
                    label:
                        `Sum assured for counted ${section} policy "${policy.id}" ` +
                        `(${policy.insuredLabel})`,
                });
            }
        }
        return complete
            ? checkedSum(
                  counted.map((policy) => policy.sumAssuredPaise as number),
                  what,
              )
            : null;
    };
    const existingLifeCoverPaise = countedSum('life', lifeMissingInputs, 'Existing life cover');
    const recordedHealthCoverPaise = countedSum(
        'health',
        healthMissingInputs,
        'Recorded health cover',
    );

    const earmarkedAssets: readonly CoverageGapEarmarkedAssetResult[] = Object.freeze(
        [...validated.earmarkedAssets].sort(byId).map((asset) =>
            Object.freeze({
                id: asset.id,
                label: asset.label,
                valuePaise: asset.valuePaise,
                basis: asset.basis ?? null,
                asOf: asset.asOf ?? null,
                origin: asset.origin ?? null,
                provenanceLabel: recordedProvenanceLabel('asset', asset.origin),
            }),
        ),
    );
    let earmarkedComplete = true;
    for (const asset of earmarkedAssets) {
        if (asset.valuePaise === null) {
            earmarkedComplete = false;
            lifeMissingInputs.push({
                code: 'earmarked-asset-value-missing',
                field: asset.id,
                label: `Value for earmarked asset "${asset.id}" (${asset.label})`,
            });
        }
    }
    const earmarkedAssetsPaise = earmarkedComplete
        ? checkedSum(
              earmarkedAssets.map((asset) => asset.valuePaise as number),
              'Earmarked assets',
          )
        : null;

    const gapPaise =
        totalNeedsPaise === null || existingLifeCoverPaise === null || earmarkedAssetsPaise === null
            ? null
            : totalNeedsPaise - existingLifeCoverPaise - earmarkedAssetsPaise;
    if (gapPaise !== null && !Number.isSafeInteger(gapPaise)) {
        throw new RangeError('Coverage gap exceeds the safe integer paise range.');
    }

    const byLabel = new Map<
        string,
        {
            life: CoverageGapPolicyResult[];
            health: CoverageGapPolicyResult[];
        }
    >();
    for (const policy of policies) {
        if (policy.countedToward === null) {
            continue;
        }
        const group = byLabel.get(policy.insuredLabel) ?? { life: [], health: [] };
        group[policy.countedToward].push(policy);
        byLabel.set(policy.insuredLabel, group);
    }
    const coverByInsuredLabel: readonly CoverageGapInsuredLabelCover[] = Object.freeze(
        [...byLabel.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([insuredLabel, group]) => {
                const groupSum = (list: readonly CoverageGapPolicyResult[]): number | null =>
                    list.some((policy) => policy.sumAssuredPaise === null)
                        ? null
                        : checkedSum(
                              list.map((policy) => policy.sumAssuredPaise as number),
                              `Cover for insured label "${insuredLabel}"`,
                          );
                return Object.freeze({
                    insuredLabel,
                    lifeCoverPaise: groupSum(group.life),
                    healthCoverPaise: groupSum(group.health),
                    lifePolicyIds: Object.freeze(group.life.map((policy) => policy.id)),
                    healthPolicyIds: Object.freeze(group.health.map((policy) => policy.id)),
                });
            }),
    );

    if (validated.ownerHealthTargetPaise === null) {
        healthMissingInputs.push({
            code: 'health-target-missing',
            field: 'ownerHealthTargetPaise',
            label: 'Owner-set health target',
        });
    }
    const healthDifferencePaise =
        recordedHealthCoverPaise === null || validated.ownerHealthTargetPaise === null
            ? null
            : recordedHealthCoverPaise - validated.ownerHealthTargetPaise;

    const inputOriginWarnings: string[] = [];
    for (const policy of policies) {
        if (
            policy.countedToward !== null &&
            (policy.origin === 'demo' || policy.origin === 'fixture')
        ) {
            inputOriginWarnings.push(
                `Counted policy "${policy.id}" is ${policy.origin} data, not a household ` +
                    'figure; figures resting on it are not trustworthy.',
            );
        }
    }
    for (const asset of earmarkedAssets) {
        if (asset.origin === 'demo' || asset.origin === 'fixture') {
            inputOriginWarnings.push(
                `Earmarked asset "${asset.id}" is ${asset.origin} data, not a household ` +
                    'figure; figures resting on it are not trustworthy.',
            );
        }
    }

    return Object.freeze({
        advisoryOnly: true as const,
        professionalValidationRequired: true as const,
        disclaimer: COVERAGE_GAP_DISCLAIMER,
        formula: COVERAGE_GAP_FORMULA,
        assumptions: COVERAGE_GAP_ASSUMPTIONS,
        needsLines,
        totalNeedsPaise,
        existingLifeCoverPaise,
        earmarkedAssetsPaise,
        gapPaise,
        canComputeLifeGap: gapPaise !== null,
        lifeMissingInputs: Object.freeze(lifeMissingInputs),
        policies,
        earmarkedAssets,
        coverByInsuredLabel,
        health: Object.freeze({
            formula: COVERAGE_GAP_HEALTH_FORMULA,
            recordedHealthCoverPaise,
            ownerHealthTargetPaise: validated.ownerHealthTargetPaise,
            differencePaise: healthDifferencePaise,
            canComputeComparison: healthDifferencePaise !== null,
            missingInputs: Object.freeze(healthMissingInputs),
            targetOrigin: 'manual' as const,
            targetProvenanceLabel: 'Owner-set health target' as const,
        }),
        containsDemoOrFixtureInputs: inputOriginWarnings.length > 0,
        inputOriginWarnings: Object.freeze(inputOriginWarnings),
    });
}
