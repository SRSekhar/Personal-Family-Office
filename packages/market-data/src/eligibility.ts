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
     * eligibility is display-only is not eligible either. The list
     * is an exact grant, not a hierarchy seed: `['backtesting']`
     * alone does not grant display or analysis, and `['analysis']`
     * alone does not grant display — use gates check the list
     * exactly (see `requireEligibleForUse`). Absent means no
     * permitted-uses constraint applies.
     */
    readonly permittedUses?: readonly string[];
}

/**
 * The eligibility state implied by an explicit permitted-uses list,
 * or `null` when no list is recorded (no constraint). Eligibility
 * states are nested (`display` ⊂ `analysis` ⊂ `backtesting`), so a
 * list maps only to the largest nested state it fully contains:
 * `['display', 'analysis', 'backtesting']` is the backtesting
 * state, `['display', 'analysis']` the analysis state and
 * `['display']` the display state. A non-nested list never upgrades
 * to a state granting a use it omits — `['backtesting']` alone does
 * not grant display/analysis, `['analysis']` alone does not grant
 * display, and `['display', 'backtesting']` establishes display
 * only. An empty list, a list with no display use, or a malformed
 * list resolves to `permission_required`: nothing may be assumed.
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
    if (
        permittedUses.includes('display') &&
        permittedUses.includes('analysis') &&
        permittedUses.includes('backtesting')
    ) {
        return 'licensed_for_backtesting';
    }
    if (permittedUses.includes('display') && permittedUses.includes('analysis')) {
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
 * Contradictory evidence fails closed — every recorded field must
 * agree before any use is granted, and the most restrictive
 * evidence governs:
 *
 * - `licenseStatus: 'restricted'` resolves to `restricted`
 *   whatever explicit `eligibility` or `permittedUses` claim.
 * - A granting explicit `eligibility` (`licensed_for_display` /
 *   `licensed_for_analysis` / `licensed_for_backtesting`) is
 *   honoured only with `licenseStatus: 'reviewed'` — the recorded
 *   human licence review. With `unreviewed`, a missing status or
 *   an unreadable status it resolves to `unknown`: one field
 *   claiming a grant never overrides another field that forbids
 *   the use or fails to establish it. (A non-granting explicit
 *   state — `restricted`, `permission_required`, `unknown` — is
 *   preserved as recorded, since it grants nothing.)
 * - With `licenseStatus: 'reviewed'` and no explicit eligibility,
 *   the legacy mapping applies — and only this mapping:
 *   `reviewed` → `licensed_for_backtesting`. This is the one
 *   legacy grant, and it is narrow: `reviewed` was never a display
 *   permission. It records a human review of the licence
 *   specifically for backtest execution (the run validator's own
 *   wording: "a dataset license must be reviewed before backtest
 *   execution"), with `licenseReviewedAt` as evidence. A dataset
 *   that was reviewed only for display must carry an explicit
 *   `eligibility` of `licensed_for_display` — it must never be
 *   recorded as `reviewed` alone.
 * - `unreviewed` with no explicit eligibility resolves to
 *   `unknown`; a source with neither field resolves to `unknown`.
 * - An explicit `permittedUses` list then intersects with the
 *   state above (more restrictive wins, so a display-only explicit
 *   eligibility is never upgraded by a backtesting permitted use,
 *   and a backtesting explicit eligibility is never honoured when
 *   the permitted uses do not establish backtesting).
 */
export function resolveDatasetEligibility(
    source: DatasetEligibilitySource | undefined | null,
): DatasetEligibility {
    if (source === undefined || source === null || typeof source !== 'object') {
        return 'unknown';
    }
    if (source.licenseStatus === 'restricted') {
        return 'restricted';
    }
    // A malformed explicit eligibility is contradictory evidence, not
    // an absent field: it must not fall through to the legacy
    // `reviewed` grant and become eligible on the strength of the
    // other field (the backtesting wrapper already refused this;
    // the canonical resolver must agree at every entry point).
    if (source.eligibility !== undefined && !isDatasetEligibility(source.eligibility)) {
        return 'unknown';
    }
    // `restricted` already returned above: it governs whatever
    // else is claimed.
    let effective: DatasetEligibility;
    if (isDatasetEligibility(source.eligibility)) {
        // A granting eligibility needs the recorded review behind
        // it; a non-granting state is preserved as recorded.
        effective =
            ELIGIBILITY_USES[source.eligibility].length === 0 ||
            source.licenseStatus === 'reviewed'
                ? source.eligibility
                : 'unknown';
    } else if (source.licenseStatus === 'reviewed') {
        effective = 'licensed_for_backtesting';
    } else {
        effective = 'unknown';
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
    // An explicit permitted-uses list is an exact grant: the named
    // state may imply lower uses, but the list does not. A dataset
    // whose licence was recorded as permitting only `backtesting`
    // is not thereby permitted for display or analysis, and one
    // recorded as permitting only `analysis` is not permitted for
    // display. (A malformed list already resolved to
    // `permission_required` above and is refused either way.)
    if (
        source !== undefined &&
        source !== null &&
        typeof source === 'object' &&
        source.permittedUses !== undefined &&
        (!Array.isArray(source.permittedUses) || !source.permittedUses.includes(use))
    ) {
        throw new RangeError(
            `Dataset is not eligible for ${use}: the recorded permitted uses do not include '${use}' (eligibility is '${eligibility}'); an explicit grant for another use never implies this one.`,
        );
    }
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
 * `licenseReviewedAt`, the reviewed `eligibility` and a
 * `permittedUses` list naming exactly the uses that eligibility
 * grants (empty for non-granting states), so no field can disagree
 * afterwards — a stale permitted-uses list from before the review
 * must never keep granting a use the review withdrew. An invalid
 * eligibility or
 * a non-canonical review timestamp is refused, never recorded.
 */
export function applyLicenceReview<T extends DatasetEligibilitySource>(
    source: T,
    review: LicenceReview,
): T & {
    readonly licenseStatus: 'reviewed';
    readonly licenseReviewedAt: string;
    readonly eligibility: DatasetEligibility;
    readonly permittedUses: readonly DatasetUse[];
} {
    const rawSource: unknown = source;
    if (typeof rawSource !== 'object' || rawSource === null || Array.isArray(rawSource)) {
        throw new RangeError('Licence review source must be a dataset source object.');
    }
    const rawReview: unknown = review;
    if (
        typeof rawReview !== 'object' ||
        rawReview === null ||
        !isDatasetEligibility(review.eligibility)
    ) {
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
        permittedUses: [...ELIGIBILITY_USES[review.eligibility]],
    };
}
