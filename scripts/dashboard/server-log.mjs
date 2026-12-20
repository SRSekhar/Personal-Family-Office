/**
 * Structured server logging and request correlation IDs for the local
 * dashboard server.
 *
 * Every log event is one JSON object per line: `{ ts, level, message,
 * ...fields }`. JSON lines are machine-readable without changing the
 * human-readable startup banner, which keeps its existing plain text.
 *
 * Privacy rules, pinned by tests:
 * - Never log request bodies, query strings, headers, tokens, session
 *   ids, or financial payloads. Request logs carry only method, path,
 *   status, duration and the correlation id.
 * - Field values are redacted defensively before writing: any key
 *   that looks like a credential, token, account identifier or
 *   personal identifier is replaced with `[redacted]`, strings are
 *   truncated, and nesting/cycles are bounded. Callers should still
 *   never pass household data; this is the second line of defence
 *   so a future call site cannot leak it into the log by accident.
 * - The correlation id is echoed to the caller in the `X-Request-Id`
 *   response header so an operator can match a reported error to the
 *   server log. An incoming `X-Request-Id` is honored only when it
 *   matches the safe pattern below; anything else is replaced with a
 *   fresh UUID, so a caller cannot inject log-breaking characters.
 */

import { randomUUID } from 'node:crypto';
import process from 'node:process';

export const REQUEST_ID_HEADER = 'X-Request-Id';

const SENSITIVE_KEY = /(?:token|secret|password|passwd|credential|api[-_]?key|authorization|cookie|session|pan|aadhaar|account|balance|holding|amount|email|phone|name|address|payload|body|header)/iu;
const MAX_LOG_STRING = 256;
const MAX_LOG_DEPTH = 4;

/**
 * Defensive redaction for log fields. Returns a JSON-safe copy:
 * sensitive keys become `[redacted]`, long strings are truncated
 * with a marker, and deep/cyclic structures are bounded instead of
 * throwing inside a request handler.
 */
export function redactLogFields(fields, depth = 0, seen = new WeakSet()) {
    if (fields === null || typeof fields !== 'object') {
        return typeof fields === 'string' && fields.length > MAX_LOG_STRING
            ? fields.slice(0, MAX_LOG_STRING) + '…[truncated]'
            : fields;
    }
    if (depth >= MAX_LOG_DEPTH) return '[truncated]';
    if (seen.has(fields)) return '[circular]';
    seen.add(fields);
    if (Array.isArray(fields)) {
        return fields.slice(0, 32).map((entry) => redactLogFields(entry, depth + 1, seen));
    }
    const copy = {};
    for (const [key, value] of Object.entries(fields)) {
        copy[key] = SENSITIVE_KEY.test(key)
            ? '[redacted]'
            : redactLogFields(value, depth + 1, seen);
    }
    return copy;
}
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/u;

/** True when `value` is safe to echo as a correlation id and to log. */
export function isSafeRequestId(value) {
    return typeof value === 'string' && SAFE_REQUEST_ID.test(value);
}

/**
 * Correlation id for one request: the caller's safe `X-Request-Id`
 * when present, otherwise a fresh UUID.
 */
export function newRequestId(request) {
    const presented = request?.headers?.[REQUEST_ID_HEADER.toLowerCase()];
    return isSafeRequestId(presented) ? presented : randomUUID();
}

/**
 * Minimal JSON-line logger. `output` needs only a `write(string)`
 * method, so tests can capture lines without touching stdout.
 * `now` is injectable for tests; production callers leave it alone.
 */
export function createServerLogger({
    output = process.stdout,
    now = () => new Date().toISOString(),
} = {}) {
    function write(level, message, fields = {}) {
        const event = { ...redactLogFields(fields), ts: now(), level, message };
        output.write(JSON.stringify(event) + '\n');
    }

    return {
        info(message, fields) {
            write('info', message, fields);
        },
        warn(message, fields) {
            write('warn', message, fields);
        },
        error(message, fields) {
            write('error', message, fields);
        },
    };
}

/** One request-completion line. Call after the response is finished. */
export function logRequest(logger, { requestId, method, path, status, durationMs }) {
    logger.info('http.request', { requestId, method, path, status, durationMs });
}
