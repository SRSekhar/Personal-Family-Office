/**
 * Browser sessions for the operator-token gate (D-2).
 *
 * The operator-token gate (`operator-auth.mjs`) verifies a bearer token
 * per API request, which an API client can do but a browser dashboard
 * cannot — the token must never live in browser storage, a URL or
 * JavaScript. This module adds the narrow browser half: the operator
 * types the same operator token once into a login form, the server
 * verifies it with the same timing-safe compare, and issues a short
 * random session id in an HttpOnly cookie. The browser then calls the
 * API exactly as before; the cookie authorizes it the same way the
 * bearer token does.
 *
 * Design and open decisions: see
 * `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` (§6A, D-1/D-2).
 *
 * Rules, all pinned by tests:
 * - Sessions exist only while the gate is enabled. The login, logout
 *   and session endpoints answer 404 while the gate is off, and no
 *   session is ever created or accepted then.
 * - The credential is the operator token itself — no password, no
 *   password setup/change/lockout, no second secret to manage. The
 *   login form sends the token once in a JSON request body; the server
 *   verifies it and never stores, logs or echoes it, and the browser
 *   clears the field immediately after submitting.
 * - The session id is 32 random bytes (base64url), generated with
 *   `randomBytes`; it is not derived from the token and reveals
 *   nothing about it. Sessions live only in server memory: restarting
 *   the server (including rotating the token) ends every session.
 * - Sessions are short-lived: 30 minutes absolute from login, no
 *   sliding renewal and no refresh endpoint. An expired session is
 *   rejected exactly like no session.
 * - The cookie is `HttpOnly`, `Path=/`, `SameSite=Strict` with a
 *   `Max-Age` matching the session TTL. It is readable by no script
 *   (`HttpOnly`) and sent only to this same-site origin
 *   (`SameSite=Strict`, plus the server's existing loopback +
 *   origin/`sec-fetch-site` checks on every API route). There is no
 *   `Secure` flag: the server binds loopback-only plain HTTP, and
 *   TLS is out of scope while that binding holds; the cookie is host
 *   bound to 127.0.0.1 and is never sent anywhere else. If a
 *   non-loopback listener were ever contemplated, TLS and `Secure`
 *   would be mandatory first (D-6, default no).
 * - A failed login is the same generic 401 as the bearer gate, for a
 *   missing, malformed or wrong credential alike, and sets no cookie.
 *   Brute force is not a practical threat to a 32+ character random
 *   token, so there is no account lockout; a bounded failure
 *   throttle (10 failures / 5 minutes, resets on success) only
 *   stops unbounded guessing and audit-log flooding (Mission 11 M).
 * - Logout revokes the session server-side and clears the cookie.
 *   Logout is idempotent: it succeeds even when no session exists.
 */

import { randomBytes } from 'node:crypto';

export const OPERATOR_SESSION_COOKIE_NAME = 'pfo-operator-session';
/** Absolute session lifetime: 30 minutes from login, no renewal. */
export const OPERATOR_SESSION_TTL_MS = 30 * 60 * 1000;
export const OPERATOR_SESSION_LOGIN_PATH = '/api/v1/auth/login';
export const OPERATOR_SESSION_LOGOUT_PATH = '/api/v1/auth/logout';
export const OPERATOR_SESSION_PATH = '/api/v1/auth/session';

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

/**
 * In-memory operator session store. `now` is injectable for tests;
 * production callers leave it at `Date.now`. Sessions are never
 * persisted: they end when the server stops.
 */
export function createOperatorSessionStore({
    ttlMs = OPERATOR_SESSION_TTL_MS,
    now = () => Date.now(),
} = {}) {
    const sessions = new Map();

    function pruneExpired() {
        const current = now();
        for (const [id, session] of sessions) {
            if (session.expiresAt <= current) sessions.delete(id);
        }
    }

    return {
        /** Create a session; returns `{ id, expiresAt }` (ms since epoch). */
        create() {
            pruneExpired();
            const id = randomBytes(32).toString('base64url');
            const expiresAt = now() + ttlMs;
            sessions.set(id, { expiresAt });
            return { id, expiresAt };
        },

        /**
         * The session's expiry (ms since epoch) when `id` names a live
         * session, otherwise `null`. Unknown, malformed and expired ids
         * are indistinguishable; expired entries are removed.
         */
        validate(id) {
            if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) return null;
            const session = sessions.get(id);
            if (!session) return null;
            if (session.expiresAt <= now()) {
                sessions.delete(id);
                return null;
            }
            return session.expiresAt;
        },

        /** Revoke one session; true when it existed. */
        revoke(id) {
            if (typeof id !== 'string') return false;
            return sessions.delete(id);
        },

        /** Revoke every session (token rotation is a restart, which does this implicitly). */
        revokeAll() {
            sessions.clear();
        },

        /** Number of live sessions, after dropping expired ones. */
        count() {
            pruneExpired();
            return sessions.size;
        },
    };
}

/**
 * Extract the session id from a request's `Cookie` header, or null
 * when the cookie is absent or malformed. Never throws.
 */
export function parseOperatorSessionCookie(request) {
    const header = request?.headers?.cookie;
    if (typeof header !== 'string') return null;
    let found = null;
    for (const part of header.split(';')) {
        const trimmed = part.trim();
        if (!trimmed.startsWith(OPERATOR_SESSION_COOKIE_NAME + '=')) continue;
        // Duplicate session cookies are ambiguous (cookie tossing from
        // another loopback origin); fail closed instead of first-wins.
        if (found !== null) return null;
        const value = trimmed.slice(OPERATOR_SESSION_COOKIE_NAME.length + 1).trim();
        found = SESSION_ID_PATTERN.test(value) ? value : '';
    }
    return found || null;
}

/**
 * True when the request carries a live session cookie. A missing or
 * unusable store never authorizes. This is consulted only while the
 * operator-token gate is enabled; the bearer check stays the API
 * client path and either credential authorizes a gated route.
 */
export function isSessionAuthorized(request, store) {
    if (!store || typeof store.validate !== 'function') return false;
    const sessionId = parseOperatorSessionCookie(request);
    if (sessionId === null) return false;
    return store.validate(sessionId) !== null;
}

/** `Set-Cookie` value issuing a session; the cookie never carries the token. */
export function buildOperatorSessionCookie(session, ttlMs = OPERATOR_SESSION_TTL_MS) {
    const maxAgeSeconds = Math.max(0, Math.floor(ttlMs / 1000));
    return (
        `${OPERATOR_SESSION_COOKIE_NAME}=${session.id}; ` +
        `HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAgeSeconds}`
    );
}

/** `Set-Cookie` value clearing the session cookie (logout). */
export function clearOperatorSessionCookie() {
    return `${OPERATOR_SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`;
}

/** Login failures allowed per window before throttling (not a lockout). */
export const OPERATOR_LOGIN_MAX_FAILURES = 10;
export const OPERATOR_LOGIN_WINDOW_MS = 5 * 60 * 1000;

/**
 * Bounded in-memory login-failure throttle. Single-operator loopback
 * server, so one global counter is the right scope: after
 * `maxFailures` failures inside `windowMs`, further login attempts
 * are refused until the oldest failure leaves the window. A success
 * clears the counter. This bounds online guessing and audit-log
 * flooding; it never locks the operator out permanently and does
 * not change the token, session TTL, or any auth default (D-1).
 */
export function createLoginFailureThrottle({
    maxFailures = OPERATOR_LOGIN_MAX_FAILURES,
    windowMs = OPERATOR_LOGIN_WINDOW_MS,
    now = () => Date.now(),
} = {}) {
    let failures = [];
    function prune() {
        const cutoff = now() - windowMs;
        failures = failures.filter((at) => at > cutoff);
    }
    return {
        /** Seconds to wait before another attempt, or 0 when allowed. */
        retryAfterSeconds() {
            prune();
            if (failures.length < maxFailures) return 0;
            return Math.max(1, Math.ceil((failures[0] + windowMs - now()) / 1000));
        },
        recordFailure() {
            prune();
            failures.push(now());
            return failures.length >= maxFailures;
        },
        recordSuccess() {
            failures = [];
        },
    };
}
