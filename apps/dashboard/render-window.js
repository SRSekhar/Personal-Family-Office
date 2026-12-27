/**
 * Shared render caps for dashboard workspaces (Wave J1).
 *
 * Wave I2 capped the investment cash workspace after Wave H3 made
 * its computation linear at 100k entries but left the DOM
 * unbounded. The Wave J1 audit found the same freeze pattern in
 * the other transaction-scale workspaces: cash-flow entries (three
 * buttons + listeners per row), ledger-import session/outcome rows
 * (a checkbox per row from a 10 MiB file), statement-reconciliation
 * result rows (a button + listener per non-matched row),
 * pending-review and correction-proposal queues (action buttons per
 * item), reconciliation findings, and tax-lot tables whose 500-row
 * slice was only disclosed for two of five tables. Lists bounded
 * by accounts, instruments, categories, months or members were
 * audited and left uncapped; they cannot reach ledger scale.
 *
 * These helpers window each list to a bounded slice for display
 * only. They never drop records from any computation: totals,
 * counts, exports and reconciliation always cover every record,
 * and every capped list carries an explicit disclosure of how
 * many records are not rendered, so a capped view can never be
 * mistaken for the complete history.
 *
 * Actionable lists (approval checkboxes, review buttons,
 * non-matched findings) use prioritizedRenderWindow: records that
 * still need a human decision render first, in their original
 * order, so resolving the visible rows reveals the next ones and
 * a discrepancy can never hide silently behind already-settled
 * rows. The window reports how many priority records were omitted
 * so the disclosure can say so exactly. Capping an approval list
 * also fails closed financially: unrendered rows are not approved
 * by a commit click — they stay eligible for the next batch.
 *
 * Invalid input fails closed (throws) rather than guessing a cap:
 * a silently uncapped render is the freeze this module exists to
 * prevent, and a silently over-capped render would hide records.
 */

export const RENDER_WINDOW_LIMITS = Object.freeze({
    /** Interactive/history rows in transaction-scale workspaces. */
    rows: 200,
    /** Read-only report tables that already used a 500-row slice. */
    tableRows: 500,
});

function requireLimit(limit) {
    if (!Number.isSafeInteger(limit) || limit <= 0) {
        throw new Error('A positive whole-number render limit is required; refusing to render uncapped.');
    }
}

function requireList(items) {
    if (!Array.isArray(items)) throw new Error('A list is required to window rendering.');
}

/**
 * Window `items` (already in display order) to at most `limit`
 * entries. `keep: 'latest'` keeps the tail of an ascending list;
 * `keep: 'earliest'` keeps the head (actionable rows oldest
 * first, or the head of an already newest-first list).
 * Returns { visible, total, omitted }.
 */
export function renderWindow(items, limit, keep = 'latest') {
    requireList(items);
    requireLimit(limit);
    if (keep !== 'latest' && keep !== 'earliest') {
        throw new Error('Render window must keep the latest or the earliest entries.');
    }
    const total = items.length;
    if (total <= limit) return { visible: items, total, omitted: 0 };
    const visible = keep === 'latest' ? items.slice(total - limit) : items.slice(0, limit);
    return { visible, total, omitted: total - limit };
}

/**
 * Window `items` keeping priority records (still needing a human
 * decision) first, preserving the original order within the
 * priority and non-priority groups. Returns the renderWindow
 * fields plus { priorityTotal, visiblePriority, omittedPriority }
 * so a disclosure can state exactly how many actionable records
 * are not rendered.
 */
export function prioritizedRenderWindow(items, limit, isPriority) {
    requireList(items);
    requireLimit(limit);
    if (typeof isPriority !== 'function') {
        throw new Error('A priority predicate is required to window actionable rendering.');
    }
    const priority = [];
    const settled = [];
    for (const item of items) {
        (isPriority(item) ? priority : settled).push(item);
    }
    const ordered = priority.concat(settled);
    const window = renderWindow(ordered, limit, 'earliest');
    const visiblePriority = Math.min(priority.length, limit);
    return {
        ...window,
        priorityTotal: priority.length,
        visiblePriority,
        omittedPriority: priority.length - visiblePriority,
    };
}

/**
 * Honest disclosure for a capped list, or '' when nothing was
 * omitted. `omittedPosition` names where the unrendered records
 * sit ('earlier' / 'later' / 'older' / 'further'); `suffix`
 * states what the cap does not affect for that list.
 */
export function renderWindowDisclosure(window, noun, omittedPosition, suffix) {
    if (!window || !Number.isSafeInteger(window.omitted) || window.omitted < 0
        || !Number.isSafeInteger(window.total) || window.total < window.omitted
        || !Array.isArray(window.visible)
        || window.visible.length + window.omitted !== window.total) {
        throw new Error('A valid render window is required for its disclosure.');
    }
    if (typeof noun !== 'string' || noun.trim() === ''
        || typeof omittedPosition !== 'string' || omittedPosition.trim() === ''
        || typeof suffix !== 'string' || suffix.trim() === '') {
        throw new Error('A disclosure noun, omitted position and suffix are required; refusing a silent cap.');
    }
    if (window.omitted === 0) return '';
    return 'Showing ' + window.visible.length + ' of ' + window.total + ' ' + noun
        + ' (render cap): ' + window.omitted + ' ' + omittedPosition + ' ' + noun
        + ' not rendered. ' + suffix;
}

/**
 * Append a render-cap disclosure row (textContent only, never
 * markup) so a capped table states exactly how much it omits.
 * No-op when nothing was omitted.
 */
export function appendRenderDisclosureRow(documentRef, tbody, colspan, disclosure) {
    if (!disclosure) return;
    if (!documentRef || typeof documentRef.createElement !== 'function' || !tbody
        || !Number.isSafeInteger(colspan) || colspan <= 0) {
        throw new Error('A document, table body and positive colspan are required for a disclosure row.');
    }
    const row = documentRef.createElement('tr');
    const cell = documentRef.createElement('td');
    cell.colSpan = colspan;
    cell.textContent = disclosure;
    row.append(cell);
    tbody.append(row);
}
