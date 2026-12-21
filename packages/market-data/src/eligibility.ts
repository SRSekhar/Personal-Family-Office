/**
 * Dataset eligibility (Mission 7, Agent 3 — licensed market-data platform).
 *
 * A dataset's eligibility states, per use, what the dataset's licence
 * actually permits. Eligibility is separate from the legacy
 * `licenseStatus` (`reviewed` / `unreviewed` / `restricted`) carried
 * on backtest dataset sources: that status records whether a human
 * reviewed the licence for backtest use at all, while eligibility
 * records what the licence permits. The two must agree before a
 * dataset is used — see `resolveDatasetEligibility` and the run
 * validator — and a permission for one use never implies a
 * permission for another:
 *
 * - `licensed_for_display` permits display only.
 * - `licensed_for_analysis` permits display and analysis, never
 *   backtesting/simulation.
 * - `licensed_for_backtesting` permits display, analysis and
 *   backtesting.
 * - `permission_required` means the licence position is known to
 *   need a further permission (for example the vendor's terms
 *   expressly forbid simulation, or the licence is personal-use
 *   only and the intended use is not yet confirmed). Nothing is
 *   permitted until a licence review records otherwise.
 * - `restricted` means the source's own terms forbid the relevant
 *   uses (NSE bhavcopy data is `restricted`: NSE's Terms of Use
 *   prohibit systematic collection and use for gaming, virtual
 *   trading or simulation — D-M6-MD-1).
 * - `unknown` means no licence position has been established.
 *   Nothing is permitted.
 *
 * Every predicate here fails closed: an unrecognised value, a
 * missing value, or a use outside the granted set is refused.
 * Eligibility is never inferred from a provider name, a free tier,
 * or a paid subscription — only an explicit value on the dataset,
 * or the documented legacy mapping in `resolveDatasetEligibility`,
 * counts.
 */

/** What a dataset's licence permits, per use. */
export type DatasetEligibility =
    | 'licensed_for_display'
    | 'licensed_for_analysis'
    | 'licensed_for_backtesting'
    | 'permission_required'
    | 'restricted'
    | 'unknown';

/** The uses a dataset may be put to. */
export type DatasetUse = 'display' | 'analysis' | 'backtesting';

export const DATASET_ELIGIBILITIES: readonly DatasetEligibility[] = [
    'licensed_for_display',
    'licensed_for_analysis',
    'licensed_for_backtesting',
    'permission_required',
    'restricted',
    'unknown',
];

export const DATASET_USES: readonly DatasetUse[] = ['display', 'analysis', 'backtesting'];

/**
 * The uses each eligibility grants. Backtesting implies analysis
 * and display; analysis implies display. Nothing else is implied:
 * in particular a display permission never grants simulation
 * eligibility.
 */
export const ELIGIBILITY_USES: Readonly<Record<DatasetEligibility, readonly DatasetUse[]>> = {
    licensed_for_display: ['display'],
    licensed_for_analysis: ['display', 'analysis'],
    licensed_for_backtesting: ['display', 'analysis', 'backtesting'],
    permission_required: [],
    restricted: [],
    unknown: [],
};

export function isDatasetEligibility(value: unknown): value is DatasetEligibility {
    return (
        typeof value === 'string' && (DATASET_ELIGIBILITIES as readonly string[]).includes(value)
    );
}

/**
 * True only when the eligibility explicitly grants the requested
 * use. Anything unrecognised — including `unknown`,
 * `permission_required` and `restricted` — is refused.
 */
export function isEligibleForUse(eligibility: unknown, use: DatasetUse): boolean {
    if (!isDatasetEligibility(eligibility)) {
        return false;
    }
    return ELIGIBILITY_USES[eligibility].includes(use);
}

/** Legacy licence statuses carried on backtest dataset sources. */
export type LegacyLicenseStatus = 'reviewed' | 'unreviewed' | 'restricted';

export interface DatasetEligibilitySource {
    /** Legacy status or any string read from stored data; unknown values resolve to `unknown`. */
    readonly licenseStatus?: string;
    /** Explicit eligibility or any string read from stored data; unknown values resolve to `unknown`. */
    readonly eligibility?: string;
    /**
     * Explicit permitted uses recorded from the licence terms
     * (`display` / `analysis` / `backtesting`). When present, the
     * effective eligibility is the more restrictive of this list's
     * state and the `eligibility` / legacy state — a dataset recorded
     * as `licensed_for_backtesting` whose permitted uses omit
     * backtesting is not eligible for simulation, and a dataset
     * whose permitted uses include backtesting but whose explicit
     * eligibility is display-only is not eligible either. Absent
     * means no permitted-uses constraint applies.
     */
    readonly permittedUses?: readonly string[];
}

/**
 * The eligibility state implied by an explicit permitted-uses list,
 * or `null` when no list is recorded (no constraint). A list that
 * includes `backtesting` implies the backtesting state; otherwise
 * the highest listed use decides; an empty list — or a malformed
 * one — resolves to `permission_required`: nothing may be assumed.
 * Never throws.
 */
export function eligibilityFromPermittedUses(
    permittedUses: readonly string[] | undefined,
): DatasetEligibility | null {
    if (permittedUses === undefined) {
        return null;
    }
    if (
        !Array.isArray(permittedUses) ||
        permittedUses.some((use) => typeof use !== 'string' || !DATASET_USES.includes(use as DatasetUse))
    ) {
        return 'permission_required';
    }
    if (permittedUses.includes('backtesting')) {
        return 'licensed_for_backtesting';
    }
    if (permittedUses.includes('analysis')) {
        return 'licensed_for_analysis';
    }
    if (permittedUses.includes('display')) {
        return 'licensed_for_display';
    }
    return 'permission_required';
}

/**
 * Resolve the effective eligibility of a dataset source.
 *
 * An explicit `eligibility` value is authoritative over the legacy
 * mapping — unless an explicit `permittedUses` list is also
 * recorded, in which case the effective eligibility is the more
 * restrictive of the two states (fewest granted uses wins, so a
 * display-only explicit eligibility is never upgraded by a
 * backtesting permitted use, and a backtesting explicit eligibility
 * is never honoured when the permitted uses omit backtesting).
 * When a dataset carries no explicit eligibility (datasets created
 * before Mission 7 have none), the legacy `licenseStatus` is
 * mapped — and only this mapping is ever applied:
 *
 * - `restricted` → `restricted` (NSE bhavcopy and any other source
 *   whose terms forbid the use).
 * - `unreviewed` → `unknown` (no licence position established).
 * - `reviewed` → `licensed_for_backtesting`. This is the one
 *   legacy grant, and it is narrow: `reviewed` was never a display
 *   permission. It records a human review of the licence
 *   specifically for backtest execution (the run validator's own
 *   wording: "a dataset license must be reviewed before backtest
 *   execution"), with `licenseReviewedAt` as evidence. A dataset
 *   that was reviewed only for display must carry an explicit
 *   `eligibility` of `licensed_for_display` — it must never be
 *   recorded as `reviewed`.
 *
 * A source with neither field resolves to `unknown`.
 */
export function resolveDatasetEligibility(
    source: DatasetEligibilitySource | undefined | null,
): DatasetEligibility {
    if (source === undefined || source === null || typeof source !== 'object') {
        return 'unknown';
    }
    // A malformed explicit eligibility is contradictory evidence, not
    // an absent field: it must not fall through to the legacy
    // `reviewed` grant and become eligible on the strength of the
    // other field (the backtesting wrapper already refused this;
    // the canonical resolver must agree at every entry point).
    if (source.eligibility !== undefined && !isDatasetEligibility(source.eligibility)) {
        return 'unknown';
    }
    let effective: DatasetEligibility;
    if (isDatasetEligibility(source.eligibility)) {
        effective = source.eligibility;
    } else {
        switch (source.licenseStatus) {
            case 'restricted':
                effective = 'restricted';
                break;
            case 'unreviewed':
                effective = 'unknown';
                break;
            case 'reviewed':
                effective = 'licensed_for_backtesting';
                break;
            default:
                effective = 'unknown';
                break;
        }
    }
    const fromPermittedUses = eligibilityFromPermittedUses(source.permittedUses);
    if (fromPermittedUses === null) {
        return effective;
    }
    // More restrictive wins: fewest granted uses. On a tie the
    // explicit/legacy state names the outcome.
    return ELIGIBILITY_USES[fromPermittedUses].length < ELIGIBILITY_USES[effective].length
        ? fromPermittedUses
        : effective;
}

export interface LicenceReview {
    /** The eligibility the reviewer determined the licence permits. */
    readonly eligibility: DatasetEligibility;
    /** Canonical UTC ISO-8601 timestamp of the review. */
    readonly reviewedAt: string;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

const INELIGIBLE_REASONS: Readonly<Record<DatasetEligibility, string>> = {
    licensed_for_display: 'the licence permits display only',
    licensed_for_analysis: 'the licence permits display and analysis, never backtesting',
    // Unreachable in practice — this state grants every use — but the
    // map is total so a future state cannot slip through unnamed.
    licensed_for_backtesting: 'the licence permits every use',
    permission_required: 'a further permission is required before any use',
    restricted: "the source's own terms forbid this use",
    unknown: 'no licence position has been established',
};

/**
 * Fail-closed gate for one requested use. Returns the resolved
 * eligibility when the use is permitted; throws a `RangeError`
 * naming the use and the resolved state otherwise. Callers at
 * every layer — display, analysis and backtesting entry points —
 * use this one gate so a restricted or unknown dataset cannot
 * enter any use through a layer that forgot to check.
 */
export function requireEligibleForUse(
    source: DatasetEligibilitySource | undefined | null,
    use: DatasetUse,
): DatasetEligibility {
    const eligibility = resolveDatasetEligibility(source);
    if (!isEligibleForUse(eligibility, use)) {
        throw new RangeError(
            `Dataset is not eligible for ${use}: eligibility is '${eligibility}' — ${INELIGIBLE_REASONS[eligibility]}.`,
        );
    }
    return eligibility;
}

/**
 * Record a human licence review on a dataset source, returning a
 * new source object. This is the ONLY way an eligibility is ever
 * raised: no provider, tier, subscription or automatic step calls
 * it. The review sets `licenseStatus: 'reviewed'` together with
 * `licenseReviewedAt` and the reviewed `eligibility`, so the two
 * fields can never disagree afterwards. An invalid eligibility or
 * a non-canonical review timestamp is refused, never recorded.
 */
export function applyLicenceReview<T extends DatasetEligibilitySource>(
    source: T,
    review: LicenceReview,
): T & {
    readonly licenseStatus: 'reviewed';
    readonly licenseReviewedAt: string;
    readonly eligibility: DatasetEligibility;
} {
    if (!isDatasetEligibility(review.eligibility)) {
        throw new RangeError('Licence review eligibility is unsupported.');
    }
    if (!isCanonicalTimestamp(review.reviewedAt)) {
        throw new RangeError(
            'Licence review reviewedAt must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    return {
        ...source,
        licenseStatus: 'reviewed',
        licenseReviewedAt: review.reviewedAt,
        eligibility: review.eligibility,
    };
}
