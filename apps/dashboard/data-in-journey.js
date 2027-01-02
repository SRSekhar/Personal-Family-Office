/**
 * N2 household data-in journey stitching (Phase 3, D-N2 option A):
 * import -> reconcile -> wealth, read-only review only.
 *
 * This module computes no figure and resolves nothing. It names the
 * three existing surfaces in journey order and summarises the
 * persisted reconciliation runs the server already returns
 * (GET /api/v1/ledger/reconciliation) so unresolved items are
 * disclosed beside the wealth/provenance figures instead of being
 * netted away or hidden behind a clean status.
 *
 * Missing is not zero: no runs (or an unreadable runs payload) is
 * `incomplete` with a null unresolved count — never "0 unresolved".
 * Only the latest run per statement counts (by generatedAt, then
 * recordedAtCutoff); superseded runs neither create nor clear
 * findings. The clean state is `persisted-runs-reconciled`, never a
 * household-wide claim: statement/account/period coverage and run
 * freshness are unknown here and are disclosed as such. Resolution
 * actions (keep both / mark duplicate / correct) are deferred per
 * D-N2 A; nothing here auto-resolves, auto-removes or auto-merges.
 */

export const DATA_IN_JOURNEY_STEPS = Object.freeze([
    Object.freeze({
        id: 'import',
        href: '#import-management',
        label: 'Choose an import',
        note: 'Bring holdings, cash or statement evidence in through an existing importer; invalid rows are reported, never zero-filled.',
    }),
    Object.freeze({
        id: 'reconcile',
        href: '#investment-statement-reconciliation',
        label: 'Statement reconciliation',
        note: 'Compare the imported/declared side with the recorded ledger. Every candidate stays review-required; nothing is auto-resolved.',
    }),
    Object.freeze({
        id: 'wealth',
        href: '#figure-provenance',
        label: 'Figure provenance',
        note: 'Consolidated wealth totals with provenance badge and drill-down, or suppressed with the named missing-input reason — never ₹0.',
    }),
]);

/**
 * Summarise persisted reconciliation runs for disclosure beside the
 * wealth figures. `runs` is the server payload's runs array, or
 * null/undefined when it could not be read.
 *
 * Only the latest run per statementId counts, ordered by generatedAt
 * then recordedAtCutoff; a run lacking a readable statementId or
 * either timestamp makes the latest run indeterminable, so the whole
 * summary is `incomplete`. The unresolved count is findings summed
 * from the latest runs' counts (mismatched + unmatched statement +
 * unmatched ledger + ambiguous + duplicates); a latest run without
 * readable counts is `incomplete` with a null count, never zero.
 *
 * Returns { state, runCount, persistedRunCount, supersededCount,
 * unresolvedRunCount, unresolvedCount, message } where state is
 * 'incomplete' | 'review-required' | 'persisted-runs-reconciled'.
 * runCount is the number of latest runs (one per statement). Counts
 * that cannot be known are null, never 0.
 */
const FINDING_COUNT_KEYS = ['mismatched', 'unmatchedStatement', 'unmatchedLedger', 'ambiguous', 'duplicates'];
const COVERAGE_FRESHNESS_NOTE =
    'Coverage unknown: statements, accounts or periods without a persisted run are not covered by this. '
    + 'Freshness unknown: the latest persisted runs may predate newer imports or ledger changes.';

function incomplete(message) {
    return {
        state: 'incomplete',
        runCount: null,
        persistedRunCount: null,
        supersededCount: null,
        unresolvedRunCount: null,
        unresolvedCount: null,
        message,
    };
}

function readableTimestamp(value) {
    return typeof value === 'string' && value !== '' && Number.isFinite(Date.parse(value));
}

export function summarizeReconciliationReview(runs) {
    if (!Array.isArray(runs)) {
        return incomplete(
            'Cannot compute — the persisted reconciliation runs could not be read, '
            + 'so the unresolved-item count beside these figures is missing, not zero. '
            + 'Review state is incomplete until reconciliation can be read.');
    }
    if (runs.length === 0) {
        return {
            ...incomplete(
                'Reconciliation incomplete — no persisted reconciliation run exists yet, '
                + 'so there is no declared-side comparison behind these figures. '
                + 'That is missing evidence, not zero unresolved items: import statement '
                + 'evidence and run reconciliation to review candidates.'),
            runCount: 0,
            persistedRunCount: 0,
            supersededCount: 0,
        };
    }
    const indeterminable = runs.some((run) => !run || typeof run !== 'object'
        || typeof run.statementId !== 'string' || run.statementId.trim() === ''
        || !readableTimestamp(run.generatedAt)
        || !readableTimestamp(run.recordedAtCutoff));
    if (indeterminable) {
        return incomplete(
            'Cannot compute — a persisted reconciliation run lacks a readable statementId, '
            + 'generatedAt or recordedAtCutoff, so the latest run per statement cannot be '
            + 'determined. No reconciled claim is made and the unresolved count is missing, not zero.');
    }
    const byStatement = new Map();
    for (const run of runs) {
        const group = byStatement.get(run.statementId) ?? [];
        group.push(run);
        byStatement.set(run.statementId, group);
    }
    const latest = [];
    for (const group of byStatement.values()) {
        const sorted = [...group].sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt)
            || Date.parse(b.recordedAtCutoff) - Date.parse(a.recordedAtCutoff));
        if (sorted.length > 1
            && Date.parse(sorted[0].generatedAt) === Date.parse(sorted[1].generatedAt)
            && Date.parse(sorted[0].recordedAtCutoff) === Date.parse(sorted[1].recordedAtCutoff)) {
            return incomplete(
                'Cannot compute — two persisted runs for one statement share the same '
                + 'generatedAt and recordedAtCutoff, so which is latest cannot be determined. '
                + 'No reconciled claim is made and the unresolved count is missing, not zero.');
        }
        latest.push(sorted[0]);
    }
    const unreadableLatest = latest.some((run) => typeof run.status !== 'string' || run.status === ''
        || !run.counts || typeof run.counts !== 'object' || Array.isArray(run.counts)
        || FINDING_COUNT_KEYS.some((key) => !Number.isSafeInteger(run.counts[key]) || run.counts[key] < 0));
    if (unreadableLatest) {
        return incomplete(
            'Cannot compute — the latest persisted run for a statement carries no readable '
            + 'status or finding counts (mismatched/unmatched/ambiguous/duplicates), '
            + 'so no reconciled claim is made and the unresolved count is missing, not zero.');
    }
    const supersededCount = runs.length - latest.length;
    const findingsOf = (run) => FINDING_COUNT_KEYS.reduce((sum, key) => sum + run.counts[key], 0);
    const unresolvedCount = latest.reduce((sum, run) => sum + findingsOf(run), 0);
    const unresolvedRuns = latest.filter((run) => run.status !== 'reconciled' || findingsOf(run) > 0);
    const base = {
        runCount: latest.length,
        persistedRunCount: runs.length,
        supersededCount,
        unresolvedRunCount: unresolvedRuns.length,
        unresolvedCount,
    };
    if (unresolvedRuns.length > 0) {
        return {
            state: 'review-required',
            ...base,
            message:
                unresolvedCount + ' unresolved finding(s) (mismatched, unmatched, ambiguous and '
                + 'duplicate counts summed from run counts) in the latest persisted run(s) for '
                + unresolvedRuns.length + ' of ' + latest.length + ' statement(s) with a persisted '
                + 'run — review-required. Superseded earlier runs are excluded. They are disclosed '
                + 'beside these figures, not netted away, and nothing has been auto-resolved, '
                + 'auto-removed or auto-merged. ' + COVERAGE_FRESHNESS_NOTE
                + ' Open Statement reconciliation to review each candidate.',
        };
    }
    return {
        state: 'persisted-runs-reconciled',
        ...base,
        message:
            'The latest persisted run for each of the ' + latest.length + ' statement(s) with a '
            + 'persisted run is reconciled, with 0 unresolved findings in those latest runs; '
            + 'superseded earlier runs are excluded. This is not a household-wide clean claim. '
            + COVERAGE_FRESHNESS_NOTE
            + ' It does not upgrade the provenance of any figure above.',
    };
}
