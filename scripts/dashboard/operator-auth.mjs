/**
 * Optional operator-token gate for the local dashboard API.
 *
 * The dashboard is loopback-only by design and ships with NO
 * authentication: anyone who can reach 127.0.0.1 on this machine can
 * call the local API. This module adds one narrow, explicitly opted-in
 * layer on top of that boundary — a single shared operator token
 * checked on every `/api/v1/` route — and nothing else. It is NOT a
 * login system, NOT a session system, and NOT a substitute for the
 * loopback-only binding: the server still binds 127.0.0.1, still
 * rejects non-loopback and cross-origin API requests, and must still
 * never be exposed on a LAN or publicly.
 *
 * Design and open decisions: see
 * `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` (D-1).
 * The browser session + login form (D-2) lives in
 * `operator-session.mjs` and reuses `verifyOperatorToken` below, so
 * the token is still checked in exactly one place.
 *
 * Fail-closed rules, all pinned by tests:
 * - Disabled by default. `PFO_DASHBOARD_OPERATOR_AUTH_ENABLED` must
 *   be exactly `true` to enable the gate and exactly `false` (or
 *   unset/empty) to leave it off. Any other non-empty value is a
 *   misconfiguration (e.g. `yes`, `1`, a typo) and refuses startup
 *   instead of silently starting with the gate off — the operator
 *   who set it plainly intended something, and guessing "off" would
 *   fail open. While disabled the token (if present) is ignored.
 * - When enabled, `PFO_DASHBOARD_OPERATOR_TOKEN` must be present, at
 *   least 32 characters, contain no whitespace, and use at least 8
 *   distinct characters. A missing, short, whitespace-containing or
 *   trivially repetitive token (e.g. one character repeated 32
 *   times, which length alone would accept) throws at startup
 *   instead of starting a server whose only credential is guessable.
 *   The distinct-character floor is a tripwire against degenerate
 *   tokens, not an entropy estimate: the documented generation
 *   command (32 random bytes, base64url) clears it by a wide margin.
 * - The token is never logged, never echoed in a response, and never
 *   stored anywhere (no file, no cookie, no browser storage). The
 *   operator supplies it per request as `Authorization: Bearer <token>`.
 * - Comparison is timing-safe: both sides are SHA-256 digests compared
 *   with `timingSafeEqual`, so a wrong token of any length takes the
 *   same path as a right one. Missing, malformed and wrong credentials
 *   all receive the same generic 401 body.
 * - Static files are NOT gated (see the design doc, §5): the dashboard
 *   HTML/JS/CSS contain no household data. The API is the data
 *   boundary. A full static + browser-session gate is a deferred,
 *   separately reviewed design (D-2), not approximated here.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import process from 'node:process';

export const OPERATOR_AUTH_ENV_ENABLED = 'PFO_DASHBOARD_OPERATOR_AUTH_ENABLED';
export const OPERATOR_AUTH_ENV_TOKEN = 'PFO_DASHBOARD_OPERATOR_TOKEN';
export const OPERATOR_AUTH_STATUS_PATH = '/api/v1/auth/status';
export const MIN_OPERATOR_TOKEN_LENGTH = 32;
export const MIN_OPERATOR_TOKEN_DISTINCT_CHARACTERS = 8;

/**
 * Validate a resolved `{ enabled, token }` pair. Returns the
 * normalized config: `{ enabled: false, token: null }` when disabled
 * (any supplied token is dropped), or `{ enabled: true, token }`
 * when enabled. Throws when enabled without a usable token, and
 * when `enabled` is present but not a boolean: a truthy non-boolean
 * (`'true'`, `1`, `'yes'`) plainly meant the gate on, so silently
 * resolving it to disabled would fail open. An absent/`undefined`
 * `enabled` keeps the documented disabled-by-default meaning.
 */
/**
 * @typedef {{enabled?: unknown, token?: unknown}} AuthInput
 * @param {AuthInput | null} [value]
 * @returns {{enabled: true, token: string} | {enabled: false, token: null}}
 */
export function resolveOperatorAuthConfig(value = {}) {
    const enabled = value?.enabled;
    if (enabled !== undefined && typeof enabled !== 'boolean') {
        throw new Error(
            'Operator authentication "enabled" must be a boolean (true or false); ' +
                'refusing to start instead of silently leaving the operator gate off.',
        );
    }
    if (!enabled) return { enabled: false, token: null };
    const token = value?.token;
    if (typeof token !== 'string' || token.length < MIN_OPERATOR_TOKEN_LENGTH) {
        throw new Error(
            `Operator authentication is enabled but ${OPERATOR_AUTH_ENV_TOKEN} is missing or shorter than ${MIN_OPERATOR_TOKEN_LENGTH} characters.`,
        );
    }
    if (/\s/u.test(token)) {
        throw new Error(
            `Operator authentication is enabled but ${OPERATOR_AUTH_ENV_TOKEN} contains whitespace.`,
        );
    }
    if (new Set(token).size < MIN_OPERATOR_TOKEN_DISTINCT_CHARACTERS) {
        throw new Error(
            `Operator authentication is enabled but ${OPERATOR_AUTH_ENV_TOKEN} uses fewer than ${MIN_OPERATOR_TOKEN_DISTINCT_CHARACTERS} distinct characters; generate a random token instead of a repetitive one.`,
        );
    }
    return { enabled: true, token };
}

/**
 * Read the gate configuration from the environment. Throws
 * fail-closed: enabled without a usable token, and any unrecognised
 * non-empty enable flag, both refuse startup. The flag value itself
 * is never echoed in the error (it is operator input, not a secret,
 * but errors stay generic on principle).
 */
export function parseOperatorAuthConfig(env = process.env) {
    const raw = String(env?.[OPERATOR_AUTH_ENV_ENABLED] ?? '')
        .trim()
        .toLowerCase();
    if (raw !== '' && raw !== 'true' && raw !== 'false') {
        throw new Error(
            `${OPERATOR_AUTH_ENV_ENABLED} must be exactly "true" or "false" (or unset); ` +
                'refusing to start with an unrecognised value instead of silently leaving the operator gate off.',
        );
    }
    return resolveOperatorAuthConfig({
        enabled: raw === 'true',
        token: env?.[OPERATOR_AUTH_ENV_TOKEN],
    });
}

/** @param {string} value */
function sha256(value) {
    return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Timing-safe check of one presented token against the configured
 * one. Returns false (never throws, never distinguishes the failure)
 * for a missing, non-string or wrong value, and when the gate is
 * disabled — a login form must not accept anything while the gate is
 * off. The bearer check and the session login both use this.
 */
/** @param {unknown} presented @param {AuthInput} config */
export function verifyOperatorToken(presented, config) {
    // A malformed config must fail closed as "not verified", never throw:
    // this check runs on the request path, where an exception would turn
    // an authentication decision into a 500. Startup fail-closed
    // (resolveOperatorAuthConfig throwing) is unchanged and stays in
    // the config-resolution path, not here.
    let resolved;
    try {
        resolved = resolveOperatorAuthConfig(config ?? {});
    } catch {
        return false;
    }
    if (!resolved.enabled) return false;
    if (typeof presented !== 'string' || presented.length === 0 || /\s/u.test(presented))
        return false;
    return timingSafeEqual(sha256(presented), sha256(resolved.token));
}

/**
 * True when the request carries the operator token. Returns false
 * (never throws, never distinguishes the failure) for a missing,
 * malformed or wrong credential. When the gate is disabled every
 * request is authorized — the loopback-only check still applies.
 */
/** @param {{headers?: {authorization?: unknown}}} request @param {AuthInput} config */
export function isOperatorAuthorized(request, config) {
    // Same fail-closed rule as verifyOperatorToken: a malformed config
    // denies access instead of throwing on the request path.
    let resolved;
    try {
        resolved = resolveOperatorAuthConfig(config ?? {});
    } catch {
        return false;
    }
    if (!resolved.enabled) return true;
    const header = request?.headers?.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    const presented = header.slice('Bearer '.length);
    return verifyOperatorToken(presented, resolved);
}

/** Public status payload: reveals only whether the gate is on, never the token. */
/** @param {AuthInput} config */
export function operatorAuthStatus(config) {
    return { operatorAuthEnabled: resolveOperatorAuthConfig(config ?? {}).enabled };
}
