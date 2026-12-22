import {
    ELIGIBILITY_USES,
    eligibilityFromPermittedUses,
    isDatasetEligibility,
    resolveDatasetEligibility as resolveCanonicalEligibility,
} from '@pfo/market-data';
import type { DatasetEligibility } from '@pfo/market-data';
import type { BacktestDatasetSource, DatasetPermittedUse } from './contracts.js';

/**
 * Dataset use eligibility at the backtest run boundary (Mission 7).
 *
 * Mission 6 identified a material legal restriction: NSE Terms of Use
 * prohibit systematic collection and use of bhavcopy data for
 * simulation without prior written permission or a licensed vendor
 * (D-M6-MD-1). The bridge records NSE-sourced datasets as
 * `licenseStatus: 'restricted'`, and the run boundary refuses them.
 *
 * The eligibility STATE is resolved by exactly one canonical
 * implementation — `resolveDatasetEligibility` in `@pfo/market-data`
 * (the licensed market-data platform). It considers both recorded
 * fields and takes the more restrictive outcome: an explicit
 * `eligibility` (or, when absent, the legacy `licenseStatus`
 * mapping) intersected with an explicit `permittedUses` list when
 * one is recorded. This module only adapts that state into an
 * assessment (state + human-readable reason) and the fail-closed
 * run assertion. It never resolves eligibility itself, so the two
 * fields can never disagree between the market-data platform and
 * the run boundary again.
 *
 * The six states, fail-closed at every step:
 *
 * - `restricted` — the licence prohibits the use. A restricted
 *   dataset is never eligible for a run, whatever else is recorded.
 * - `unknown` — the licence has not been reviewed, so eligibility
 *   cannot be established. An unreviewed dataset is never eligible
 *   for a run.
 * - `permission_required` — the licence was reviewed but records no
 *   permitted use (an empty `permittedUses` list), or the licence
 *   position is known to need a further permission. Nothing may be
 *   assumed: the owner must obtain and record the permission first.
 * - `licensed_for_display` / `licensed_for_analysis` — the licence
 *   permits display or analysis only. A dataset permitted for display
 *   or analysis does NOT become eligible for simulation: only
 *   `licensed_for_backtesting` permits a run.
 * - `licensed_for_backtesting` — the licence permits simulation use.
 *   This is the only state that permits a run.
 *
 * Contradictory evidence fails closed at this boundary: the canonical
 * state is intersected with the `licenseStatus` mapping, so a source
 * recorded `restricted` or `unreviewed` (or with an unreadable status,
 * or a malformed explicit `eligibility`) is never eligible merely
 * because another field claims `licensed_for_backtesting`. A licence
 * review records both fields in agreement (`applyLicenceReview` sets
 * `reviewed` together with the eligibility), so consistent sources
 * are unaffected.
 *
 * Legacy meaning preserved: a dataset whose `licenseStatus` is
 * `reviewed` and which carries no explicit `eligibility` and no
 * explicit `permittedUses` keeps the meaning `reviewed` already had
 * before this module existed — the licence was reviewed for backtest
 * execution (see `validateBacktestRunConfiguration`, which has always
 * refused non-`reviewed` datasets for runs). Once a dataset records
 * explicit evidence, that evidence governs — and when both fields
 * are recorded, the more restrictive one governs.
 *
 * Nothing here fetches, invents or assumes a licence term.
 */

export type { DatasetPermittedUse } from './contracts.js';
export type { DatasetEligibility } from '@pfo/market-data';
export { DATASET_ELIGIBILITIES } from '@pfo/market-data';

export const DATASET_PERMITTED_USES: readonly DatasetPermittedUse[] = [
    'display',
    'analysis',
    'backtesting',
];

export interface DatasetEligibilityAssessment {
    readonly eligibility: DatasetEligibility;
    /** Human-readable reason naming the licence evidence behind the state. */
    readonly reason: string;
    readonly licenseStatus: BacktestDatasetSource['licenseStatus'];
    readonly permittedUses: readonly DatasetPermittedUse[] | null;
}

/** The state implied by the explicit `eligibility` field or the legacy `licenseStatus` mapping. */
function eligibilityFromLegacyFields(
    recorded: Partial<BacktestDatasetSource> & Record<string, unknown>,
): DatasetEligibility {
    if (isDatasetEligibility(recorded.eligibility)) {
        return recorded.eligibility;
    }
    switch (recorded.licenseStatus) {
        case 'restricted':
            return 'restricted';
        case 'unreviewed':
            return 'unknown';
        case 'reviewed':
            return 'licensed_for_backtesting';
        default:
            return 'unknown';
    }
}

/**
 * Resolve the eligibility of one dataset source. Pure and total: any
 * source shape resolves to a state, never throws, and the reason
 * always names the evidence used so a refusal can be explained to
 * the operator without guessing. A source that is not a readable
 * object (missing, null, or a non-object value) resolves to
 * `unknown`: no licence evidence, no use permitted.
 */
export function resolveDatasetEligibility(source: unknown): DatasetEligibilityAssessment {
    const canonicalEligibility = resolveCanonicalEligibility(
        source as Parameters<typeof resolveCanonicalEligibility>[0],
    );
    // Fail-closed intersection with the licence-status evidence, as
    // defence in depth at the run boundary: the canonical resolver
    // already refuses a granting eligibility recorded without a
    // reviewed licence (and lets `restricted` govern), and this
    // step re-applies the same rule so a source recorded
    // `restricted`/`unreviewed` (or with an unreadable status, or a
    // malformed explicit eligibility) can never resolve eligible on
    // the strength of one field while another field forbids or
    // fails to establish the use. The more restrictive state
    // governs; `restricted` names the outcome whenever it is
    // recorded, whatever else is claimed.
    const recordedFields = (typeof source === 'object' && source !== null)
        ? source as Partial<BacktestDatasetSource> & Record<string, unknown>
        : null;
    const statusEligibility: DatasetEligibility =
        recordedFields?.licenseStatus === 'restricted'
            ? 'restricted'
            : recordedFields?.licenseStatus === 'reviewed'
                ? 'licensed_for_backtesting'
                : 'unknown';
    let eligibility: DatasetEligibility =
        statusEligibility === 'restricted'
            || ELIGIBILITY_USES[statusEligibility].length < ELIGIBILITY_USES[canonicalEligibility].length
            ? statusEligibility
            : canonicalEligibility;
    if (
        recordedFields !== null
        && recordedFields.eligibility !== undefined
        && !isDatasetEligibility(recordedFields.eligibility)
        && eligibility !== 'restricted'
    ) {
        eligibility = 'unknown';
    }
    if (typeof source !== 'object' || source === null) {
        return {
            eligibility,
            reason: 'Dataset source is missing or unreadable, so no licence evidence exists; eligibility cannot be established and no use is permitted.',
            licenseStatus: 'unreviewed',
            permittedUses: null,
        };
    }
    // Past the guard the source is an object; read its licence
    // fields through the recorded shape. A malformed object (no
    // readable licenseStatus) resolves to `unknown` below — it never
    // throws and never invents a licence.
    const recorded = source as Partial<BacktestDatasetSource> & Record<string, unknown>;
    const name = typeof recorded.name === 'string' ? recorded.name : 'unnamed source';
    const licenseName =
        typeof recorded.licenseName === 'string' ? recorded.licenseName : 'unnamed licence';
    const permittedUses = Array.isArray(recorded.permittedUses)
        ? [...(recorded.permittedUses as readonly DatasetPermittedUse[])]
        : null;
    const licenseStatus = recorded.licenseStatus;
    // The assessment reports a readable status even for malformed
    // sources (which the canonical state already refuses): an
    // unreadable status is reported as `unreviewed`.
    const statusForAssessment: BacktestDatasetSource['licenseStatus'] =
        licenseStatus === 'restricted' ||
        licenseStatus === 'unreviewed' ||
        licenseStatus === 'reviewed'
            ? licenseStatus
            : 'unreviewed';
    const fromLegacy = eligibilityFromLegacyFields(recorded);
    const fromPermittedUses = eligibilityFromPermittedUses(recorded.permittedUses);
    // The governing evidence is the more restrictive of the two
    // derivations (fewest granted uses); on a tie the explicit /
    // legacy state names the outcome. The canonical resolver applies
    // the same rule, so the reason always matches the state.
    const governedByPermittedUses =
        fromPermittedUses !== null &&
        ELIGIBILITY_USES[fromPermittedUses].length < ELIGIBILITY_USES[fromLegacy].length;
    if (
        licenseStatus !== 'restricted' &&
        licenseStatus !== 'unreviewed' &&
        licenseStatus !== 'reviewed'
    ) {
        return {
            eligibility,
            reason: `Dataset source '${name}' has no readable licenseStatus under '${licenseName}'; eligibility cannot be established and no use is permitted.`,
            licenseStatus: 'unreviewed',
            permittedUses,
        };
    }
    if (recorded.eligibility !== undefined && !isDatasetEligibility(recorded.eligibility)) {
        return {
            eligibility,
            reason: `Dataset source '${name}' records a malformed eligibility under '${licenseName}'; eligibility cannot be established and no use is permitted.`,
            licenseStatus: statusForAssessment,
            permittedUses,
        };
    }
    // Only a reviewed licence can be governed by its permitted uses:
    // a restricted/unreviewed status refuses outright below, whatever
    // the other fields claim, and its reason must say so.
    if (governedByPermittedUses && licenseStatus === 'reviewed') {
        if (fromPermittedUses === 'licensed_for_backtesting') {
            return {
                eligibility,
                reason: `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' with permitted uses including 'backtesting'.`,
                licenseStatus: statusForAssessment,
                permittedUses,
            };
        }
        if (fromPermittedUses === 'licensed_for_analysis') {
            return {
                eligibility,
                reason: `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' with permitted uses establishing display and analysis only; simulation use is not established.`,
                licenseStatus: statusForAssessment,
                permittedUses,
            };
        }
        if (fromPermittedUses === 'licensed_for_display') {
            return {
                eligibility,
                reason: `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' with permitted uses establishing display only (a non-nested list such as display+backtesting without analysis establishes no more); analysis and simulation use are not established.`,
                licenseStatus: statusForAssessment,
                permittedUses,
            };
        }
        return {
            eligibility,
            reason:
                Array.isArray(recorded.permittedUses) && recorded.permittedUses.length === 0
                    ? `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' but records no permitted uses; no use may be assumed until the permitted use is obtained and recorded.`
                    : `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' but its permitted uses establish no nested display/analysis/backtesting grant (malformed, or a higher use recorded without display); no use may be assumed until a permitted use is obtained and recorded.`,
            licenseStatus: statusForAssessment,
            permittedUses,
        };
    }
    if (licenseStatus === 'restricted') {
        return {
            eligibility,
            reason: `Dataset source '${name}' is licenseStatus 'restricted' under '${licenseName}'; restricted datasets are never eligible for display, analysis or backtesting until the restriction is lifted and recorded.`,
            licenseStatus: statusForAssessment,
            permittedUses,
        };
    }
    if (licenseStatus === 'unreviewed') {
        return {
            eligibility,
            reason: `Dataset source '${name}' is licenseStatus 'unreviewed' under '${licenseName}'; eligibility cannot be established for an unreviewed licence, so no use is permitted.`,
            licenseStatus: statusForAssessment,
            permittedUses,
        };
    }
    if (isDatasetEligibility(recorded.eligibility)) {
        return {
            eligibility,
            reason: `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' with explicit eligibility '${recorded.eligibility}'.`,
            licenseStatus: statusForAssessment,
            permittedUses,
        };
    }
    return {
        eligibility,
        reason: `Dataset source '${name}' is licenseStatus '${statusForAssessment}' under '${licenseName}' with no explicit permitted uses recorded; reviewed datasets keep their pre-existing meaning and are eligible for backtesting.`,
        licenseStatus: statusForAssessment,
        permittedUses,
    };
}

/** Only `licensed_for_backtesting` permits a run. Every other state fails closed. */
export function isEligibleForRun(eligibility: DatasetEligibility): boolean {
    return eligibility === 'licensed_for_backtesting';
}

/**
 * Fail-closed run gate: throws unless the dataset is
 * `licensed_for_backtesting`. The error names the eligibility state
 * and the reason, so a refused run can be explained without guessing
 * at the licence.
 */
export function assertEligibleForRun(source: BacktestDatasetSource): void {
    const assessment = resolveDatasetEligibility(source);
    if (!isEligibleForRun(assessment.eligibility)) {
        throw new RangeError(
            `Dataset is not eligible for backtest execution (eligibility is '${assessment.eligibility}', not 'licensed_for_backtesting'): ${assessment.reason}`,
        );
    }
}
