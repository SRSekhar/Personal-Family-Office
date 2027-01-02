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
 * `incomplete` with a null unresolved count — never "0 unresolved"
 * and never `reconciled`. An explicit all-reconciled run set is the
 * only state that reports a zero unresolved count. Resolution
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
 * Returns { state, runCount, unresolvedCount, message } where state
 * is 'incomplete' | 'review-required' | 'reconciled'. Counts that
 * cannot be known are null, never 0.
 */
export function summarizeReconciliationReview(runs) {
    if (!Array.isArray(runs)) {
        return {
            state: 'incomplete',
            runCount: null,
            unresolvedCount: null,
            message:
                'Cannot compute — the persisted reconciliation runs could not be read, '
                + 'so the unresolved-item count beside these figures is missing, not zero. '
                + 'Review state is incomplete until reconciliation can be read.',
        };
    }
    const invalid = runs.some(
        (run) => !run || typeof run !== 'object' || typeof run.status !== 'string' || run.status === '',
    );
    if (invalid) {
        return {
            state: 'incomplete',
            runCount: null,
            unresolvedCount: null,
            message:
                'Cannot compute — a persisted reconciliation run carries no readable status, '
                + 'so no reconciled claim is made and the unresolved count is missing, not zero.',
        };
    }
    if (runs.length === 0) {
        return {
            state: 'incomplete',
            runCount: 0,
            unresolvedCount: null,
            message:
                'Reconciliation incomplete — no persisted reconciliation run exists yet, '
                + 'so there is no declared-side comparison behind these figures. '
                + 'That is missing evidence, not zero unresolved items: import statement '
                + 'evidence and run reconciliation to review candidates.',
        };
    }
    const unresolvedCount = runs.filter((run) => run.status !== 'reconciled').length;
    if (unresolvedCount > 0) {
        return {
            state: 'review-required',
            runCount: runs.length,
            unresolvedCount,
            message:
                unresolvedCount + ' of ' + runs.length + ' persisted reconciliation run(s) '
                + 'have unresolved findings — review-required. They are disclosed beside '
                + 'these figures, not netted away, and nothing has been auto-resolved, '
                + 'auto-removed or auto-merged. Open Statement reconciliation to review each candidate.',
        };
    }
    return {
        state: 'reconciled',
        runCount: runs.length,
        unresolvedCount: 0,
        message:
            'All ' + runs.length + ' persisted reconciliation run(s) are reconciled; '
            + '0 runs have unresolved findings. This describes the persisted runs only — '
            + 'it does not upgrade the provenance of any figure above.',
    };
}
