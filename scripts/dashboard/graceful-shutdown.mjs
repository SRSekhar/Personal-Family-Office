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
 * When `signalTarget` is given (the CLI passes `process`), SIGINT and
 * SIGTERM handlers are installed on it and removed again — exactly
 * the handlers installed here, and only once — when the server
 * closes or shutdown completes, whichever comes first. Leaving them
 * installed after close would swallow a later Ctrl+C/SIGTERM meant
 * for whatever the process does next, because `stop()` is a no-op
 * once shutdown is done. Removal is deliberately not done on the
 * first signal: the second signal must still reach `stop()` so it
 * can force the drain instead of falling through to an abrupt
 * default kill.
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
    const signalTarget = options.signalTarget ?? null;
    if (signalTarget !== null
        && (typeof signalTarget.on !== 'function' || typeof signalTarget.removeListener !== 'function')) {
        throw new TypeError('signalTarget must be an event emitter with on() and removeListener() methods.');
    }

    let state = 'running'; // running -> draining -> forced -> done
    let drainTimer = null;
    let signalHandlersInstalled = false;

    // A wrapper unique to this installation, so removal takes out
    // exactly the handler installed here and never another listener
    // (including a later registration of `stop` itself).
    function handleSignal() {
        stop();
    }

    function removeSignalHandlers() {
        if (!signalHandlersInstalled) return;
        signalHandlersInstalled = false;
        signalTarget.removeListener('SIGINT', handleSignal);
        signalTarget.removeListener('SIGTERM', handleSignal);
        if (typeof server.removeListener === 'function') {
            server.removeListener('close', removeSignalHandlers);
        }
    }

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
            // Shutdown is complete (clean or forced): a later signal
            // must reach the process default action or other
            // handlers, not this finished shutdown.
            removeSignalHandlers();
            if (!wasForced) onDrained();
        });
        if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    }

    if (signalTarget !== null) {
        signalHandlersInstalled = true;
        signalTarget.on('SIGINT', handleSignal);
        signalTarget.on('SIGTERM', handleSignal);
        // A close that bypasses stop() (external server.close())
        // must not leave the handlers behind either.
        if (typeof server.once === 'function') server.once('close', removeSignalHandlers);
    }

    return Object.freeze({
        stop,
        removeSignalHandlers,
        get state() { return state; },
    });
}
