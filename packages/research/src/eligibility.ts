/**
 * Dataset eligibility for research use.
 *
 * Research may only use permitted data. A dataset carries the
 * licence state recorded by the market-data layer
 * (`BacktestLicenseStatus`: `reviewed` | `unreviewed` |
 * `restricted`) plus the uses the licence was verified to permit.
 * This module maps that into one explicit eligibility state and
 * enforces it fail-closed:
 *
 * - `licensed_for_display` — may be shown, never analysed or simulated.
 * - `licensed_for_analysis` — may be used for research analysis.
 * - `licensed_for_backtesting` — may be used for analysis and backtests.
 * - `permission_required` — licence not reviewed; the owner must
 *   obtain permission or a licence before any use.
 * - `restricted` — explicitly restricted (for example NSE bhavcopy
 *   data, whose terms prohibit systematic collection and use for
 *   simulation without prior written permission). No use is
 *   permitted.
 * - `unknown` — no licence information at all; no use is permitted.
 *
 * A dataset permitted for display must not automatically become
 * eligible for analysis or simulation: each use is checked
 * separately, and `checkDatasetEligibility()` throws for any use
 * the state does not permit. Research never upgrades a licence.
 * When the caller also carries the explicit eligibility state
 * recorded by the market-data layer, it is intersected with the
 * verified permitted uses — a display-only state is never widened
 * by a permitted-uses list naming analysis or backtesting, and a
 * non-granting state (`permission_required` / `restricted` /
 * `unknown`) permits nothing whatever the list claims.
 */

export type DatasetEligibilityState =
    | 'licensed_for_display'
    | 'licensed_for_analysis'
    | 'licensed_for_backtesting'
    | 'permission_required'
    | 'restricted'
    | 'unknown';

export type DatasetUse = 'display' | 'analysis' | 'backtesting';

export type DatasetLicenseStatus = 'reviewed' | 'unreviewed' | 'restricted';

export interface DatasetLicenseInput {
    readonly datasetId: string;
    readonly licenseStatus: DatasetLicenseStatus;
    /**
     * Explicit eligibility state recorded by the market-data layer,
     * when the caller carries it. Intersected with `permittedUses`:
     * it can only narrow the verified uses, never widen them.
     */
    readonly eligibility?: DatasetEligibilityState;
    /** Uses the licence was verified to permit; empty means none were verified. */
    readonly permittedUses?: readonly DatasetUse[];
    readonly licenseNote?: string;
}

export interface DatasetEligibility {
    readonly datasetId: string;
    readonly state: DatasetEligibilityState;
    readonly permittedUses: readonly DatasetUse[];
    readonly reason: string;
}

const USE_RANK: Record<DatasetUse, number> = { display: 1, analysis: 2, backtesting: 3 };

/** Uses each explicit eligibility state grants (same hierarchy as `@pfo/market-data`). */
const ELIGIBILITY_USES: Record<DatasetEligibilityState, readonly DatasetUse[]> = {
    licensed_for_display: ['display'],
    licensed_for_analysis: ['display', 'analysis'],
    licensed_for_backtesting: ['display', 'analysis', 'backtesting'],
    permission_required: [],
    restricted: [],
    unknown: [],
};

export function assessDatasetEligibility(input: DatasetLicenseInput): DatasetEligibility {
    const raw: unknown = input;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new RangeError('Dataset licence input must be an object.');
    }
    const record = raw as Record<string, unknown>;
    if (typeof record['datasetId'] !== 'string' || record['datasetId'].length === 0) {
        throw new RangeError('Dataset licence input datasetId must be a non-empty string.');
    }
    if (!['reviewed', 'unreviewed', 'restricted'].includes(record['licenseStatus'] as string)) {
        throw new RangeError(
            `Dataset licence status must be 'reviewed', 'unreviewed' or 'restricted'.`,
        );
    }
    if (
        record['eligibility'] !== undefined &&
        !Object.hasOwn(ELIGIBILITY_USES, record['eligibility'] as string)
    ) {
        throw new RangeError(
            `Dataset eligibility must be one of ${Object.keys(ELIGIBILITY_USES).join(', ')}, got a value that is not a recognised eligibility state.`,
        );
    }
    if (record['permittedUses'] !== undefined && !Array.isArray(record['permittedUses'])) {
        throw new RangeError('Dataset permitted uses must be an array when supplied.');
    }
    const declared = input.permittedUses ?? [];
    for (const use of declared) {
        if (!['display', 'analysis', 'backtesting'].includes(use)) {
            throw new RangeError(
                `Dataset permitted use must be 'display', 'analysis' or 'backtesting', got '${use}'.`,
            );
        }
    }
    if (input.licenseStatus === 'restricted') {
        return {
            datasetId: input.datasetId,
            state: 'restricted',
            permittedUses: [],
            reason: 'Dataset is restricted: its licence prohibits use without prior written permission. No research use is permitted.',
        };
    }
    if (input.licenseStatus === 'unreviewed') {
        return {
            datasetId: input.datasetId,
            state: 'permission_required',
            permittedUses: [],
            reason: 'Dataset licence has not been reviewed: the owner must obtain permission or a licence before any research use.',
        };
    }
    // Reviewed: eligibility is exactly the verified permitted uses,
    // intersected with the explicit eligibility state when one is
    // recorded — neither field may widen the other.
    const stateCap =
        input.eligibility === undefined ? null : ELIGIBILITY_USES[input.eligibility];
    const permitted = [...new Set(declared)]
        .filter((use) => stateCap === null || stateCap.includes(use))
        .sort((a, b) => USE_RANK[a] - USE_RANK[b]);
    if (permitted.length === 0) {
        const emptyState: DatasetEligibilityState =
            input.eligibility === 'permission_required' ||
            input.eligibility === 'restricted' ||
            input.eligibility === 'unknown'
                ? input.eligibility
                : 'unknown';
        return {
            datasetId: input.datasetId,
            state: emptyState,
            permittedUses: [],
            reason:
                input.eligibility === undefined
                    ? 'Dataset licence was reviewed but no permitted use was verified; no research use is permitted until one is recorded.'
                    : `Dataset eligibility is '${input.eligibility}' and its verified permitted uses grant no use within that state; no research use is permitted.`,
        };
    }
    const highest = permitted[permitted.length - 1] as DatasetUse;
    const state: DatasetEligibilityState =
        highest === 'backtesting'
            ? 'licensed_for_backtesting'
            : highest === 'analysis'
              ? 'licensed_for_analysis'
              : 'licensed_for_display';
    return {
        datasetId: input.datasetId,
        state,
        permittedUses: permitted,
        reason:
            input.eligibility === undefined
                ? `Dataset licence permits: ${permitted.join(', ')}.`
                : `Dataset licence permits: ${permitted.join(', ')} (verified permitted uses intersected with explicit eligibility '${input.eligibility}').`,
    };
}

/**
 * Fail-closed eligibility check for one requested use. Throws
 * `RangeError` naming the dataset, the requested use and the
 * eligibility state whenever the use is not permitted. Display
 * permission never implies analysis or backtesting permission.
 */
export function checkDatasetEligibility(
    input: DatasetLicenseInput,
    use: DatasetUse,
): DatasetEligibility {
    const eligibility = assessDatasetEligibility(input);
    if (!eligibility.permittedUses.includes(use)) {
        throw new RangeError(
            `Dataset '${input.datasetId}' may not be used for ${use}: eligibility state is '${eligibility.state}'. ${eligibility.reason}`,
        );
    }
    return eligibility;
}
