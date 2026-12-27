/**
 * Render caps for the investment cash workspace (Wave I2).
 *
 * Wave H3 made the cash-trace computation linear at 100k entries,
 * but the workspace still rendered every traced entry, checkpoint,
 * unlinked transaction (each with its own select + button),
 * movement / transfer / statement row and correction-target option
 * into the DOM on every render — a 100k-entry ledger froze the
 * panel even though the arithmetic was fast.
 *
 * These helpers window each list to a bounded slice for display
 * only. They never drop records from any computation: balances,
 * counts and reconciliation always cover every record, and every
 * capped list carries an explicit disclosure of how many records
 * are not rendered, so a capped view can never be mistaken for
 * the complete history. Checkpoint windowing additionally reports
 * how many omitted checkpoints carry a difference, so hiding an
 * old discrepancy behind the cap is impossible without saying so.
 *
 * Invalid input fails closed (throws) rather than guessing a cap:
 * a silently uncapped render is the freeze this module exists to
 * prevent, and a silently over-capped render would hide records.
 */

export const CASH_RENDER_LIMITS = Object.freeze({
    traceEntries: 200,
    checkpoints: 200,
    unlinkedTraceEntries: 50,
    unlinkedTransactionRows: 100,
    historyRows: 200,
    correctionOptions: 500,
});

/**
 * Window `items` (already in display order) to at most `limit`
 * entries. `keep: 'latest'` keeps the tail of an ascending list
 * (trace entries, checkpoints); `keep: 'earliest'` keeps the head
 * (actionable unlinked rows, oldest first). Lists already sorted
 * newest-first keep their head with `keep: 'earliest'`.
 * Returns { visible, total, omitted }.
 */
export function cashRenderWindow(items, limit, keep = 'latest') {
    if (!Array.isArray(items)) throw new Error('A list is required to window cash-ledger rendering.');
    if (!Number.isSafeInteger(limit) || limit <= 0) {
        throw new Error('A positive whole-number render limit is required; refusing to render uncapped.');
    }
    if (keep !== 'latest' && keep !== 'earliest') {
        throw new Error('Render window must keep the latest or the earliest entries.');
    }
    const total = items.length;
    if (total <= limit) return { visible: items, total, omitted: 0 };
    const visible = keep === 'latest' ? items.slice(total - limit) : items.slice(0, limit);
    return { visible, total, omitted: total - limit };
}

/**
 * Honest disclosure for a capped list, or '' when nothing was
 * omitted. `omittedPosition` names where the unrendered records
 * sit ('earlier' / 'later' / 'older' / 'newer'); `suffix` states
 * what the cap does not affect for that list.
 */
export function cashWindowDisclosure(window, noun, omittedPosition, suffix) {
    if (!window || !Number.isSafeInteger(window.omitted) || window.omitted < 0
        || !Number.isSafeInteger(window.total) || window.total < window.omitted
        || !Array.isArray(window.visible)) {
        throw new Error('A valid render window is required for its disclosure.');
    }
    if (window.omitted === 0) return '';
    return 'Showing ' + window.visible.length + ' of ' + window.total + ' ' + noun
        + ' (render cap): ' + window.omitted + ' ' + omittedPosition + ' ' + noun
        + ' not rendered. ' + suffix;
}

/**
 * Window statement checkpoints (ascending by statement date),
 * keeping the latest, and count differences both overall and
 * among the omitted checkpoints so an old discrepancy is
 * disclosed even when its row is not rendered.
 */
export function cashCheckpointWindow(checkpoints, limit) {
    const window = cashRenderWindow(checkpoints, limit, 'latest');
    const omittedCheckpoints = checkpoints.slice(0, window.omitted);
    return {
        ...window,
        totalDifferences: checkpoints.filter((item) => item.status === 'difference').length,
        omittedDifferences: omittedCheckpoints.filter((item) => item.status === 'difference').length,
    };
}
