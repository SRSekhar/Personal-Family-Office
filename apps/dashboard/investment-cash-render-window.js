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
 * The windowing itself is the shared dashboard pattern in
 * render-window.js (Wave J1 generalized it to the other
 * transaction-scale workspaces); this module keeps the cash
 * limits, the cash-named aliases the workspace and its tests use,
 * and checkpoint windowing, which additionally reports how many
 * omitted checkpoints carry a difference, so hiding an old
 * discrepancy behind the cap is impossible without saying so.
 * Display only, fail-closed, omitted counts always disclosed —
 * see render-window.js for the full contract.
 * The correction-target cap bounds rendered options while
 * the Wave J2 picker searches every correctable movement.
 */
import { renderWindow, renderWindowDisclosure } from './render-window.js';

export const CASH_RENDER_LIMITS = Object.freeze({
    traceEntries: 200,
    checkpoints: 200,
    unlinkedTraceEntries: 50,
    unlinkedTransactionRows: 100,
    historyRows: 200,
    correctionOptions: 500,
});

export const cashRenderWindow = renderWindow;
export const cashWindowDisclosure = renderWindowDisclosure;

/**
 * Window statement checkpoints (ascending by statement date),
 * keeping the latest, and count differences both overall and
 * among the omitted checkpoints so an old discrepancy is
 * disclosed even when its row is not rendered.
 */
export function cashCheckpointWindow(checkpoints, limit) {
    const window = renderWindow(checkpoints, limit, 'latest');
    const omittedCheckpoints = checkpoints.slice(0, window.omitted);
    return {
        ...window,
        totalDifferences: checkpoints.filter((item) => item.status === 'difference').length,
        omittedDifferences: omittedCheckpoints.filter((item) => item.status === 'difference').length,
    };
}
