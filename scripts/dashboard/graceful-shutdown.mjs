/**
 * Bounded graceful shutdown for the dashboard server.
 *
 * A bare `server.close()` waits for every connection to end on its
 * own. Idle keep-alive sockets and, worse, a slow or hung in-flight
 * request (the server allows a 300 s request timeout) can therefore
 * keep the process — and the SQLite database it closes on the server
 * 'close' event — alive long after the operator asked it to stop,
 * with no feedback and no bound. The previous signal wiring also
 * used `process.once`, so a second Ctrl+C fell through to the
 * default action and killed the process abruptly, possibly
 * mid-close, instead of forcing the drain the operator asked for.
 *
 * This helper makes the drain explicit and bounded:
 * - first stop request: stop accepting connections, close idle
 *   keep-alive sockets immediately, and let in-flight requests
 *   finish for up to `drainTimeoutMs`;
 * - drain timeout, or a second stop request: force-close the
 *   remaining connections so shutdown completes and the database
 *   close on 'close' still runs;
 * - further stop requests after shutdown completed are no-ops, so
 *   shutdown is idempotent.
 *
 * Forcing is reported through `onForced` (never silent): a forced
 * drain means in-flight requests were cut, which the operator must
 * be able to distinguish from a clean stop.
 */

import { clearTimeout, setTimeout } from 'node:timers';

export const DEFAULT_SHUTDOWN_DRAIN_TIMEOUT_MS = 10_000;

export function createGracefulShutdown(server, options = {}) {
    if (!server || typeof server.close !== 'function') {
        throw new TypeError('createGracefulShutdown requires an HTTP server with a close() method.');
    }
    const drainTimeoutMs = options.drainTimeoutMs ?? DEFAULT_SHUTDOWN_DRAIN_TIMEOUT_MS;
    if (!Number.isFinite(drainTimeoutMs) || drainTimeoutMs <= 0) {
        throw new TypeError('drainTimeoutMs must be a positive finite number of milliseconds.');
    }
    const onDrained = typeof options.onDrained === 'function' ? options.onDrained : () => {};
    const onForced = typeof options.onForced === 'function' ? options.onForced : () => {};

    let state = 'running'; // running -> draining -> forced -> done
    let drainTimer = null;

    function forceClose(reason) {
        if (state === 'done' || state === 'forced') return;
        state = 'forced';
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        onForced(reason);
    }

    function stop() {
        if (state === 'done') return;
        if (state === 'draining' || state === 'forced') {
            // The operator asked again: do not make them wait out
            // the drain bound, and do not fall through to an abrupt
            // default kill that could interrupt the database close.
            forceClose('second-signal');
            return;
        }
        state = 'draining';
        drainTimer = setTimeout(() => forceClose('drain-timeout'), drainTimeoutMs);
        // The listening socket / open connections keep the process
        // alive while draining; the timer alone must not.
        if (typeof drainTimer.unref === 'function') drainTimer.unref();
        server.close(() => {
            if (drainTimer !== null) clearTimeout(drainTimer);
            const wasForced = state === 'forced';
            state = 'done';
            if (!wasForced) onDrained();
        });
        if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    }

    return Object.freeze({
        stop,
        get state() { return state; },
    });
}
