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
 * - Signing in again rotates the session: a session cookie
 *   presented at login is revoked before the fresh one is issued,
 *   so the pre-login session id never survives authentication.
 * - The store is bounded (`OPERATOR_SESSION_MAX_SESSIONS`): creating
 *   a session past the cap evicts the oldest live session, so
 *   repeated logins cannot grow server memory without bound. This
 *   is a single-operator server; the cap is far above any real
 *   browser count and eviction only ever ends the oldest sign-in.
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
 *   token, so there is no permanent account lockout; a bounded
 *   failure throttle (10 failures / 5 minutes, shared between login
 *   and presented-but-invalid bearer credentials, resets on
 *   login success) only stops unbounded guessing and audit-log
 *   flooding (Mission 11 M; shared budget audit fix B). While the
 *   budget is tripped, login and unauthenticated API calls answer
 *   429 with `Retry-After`; an already-valid session still works.
 * - Logout revokes the session server-side and clears the cookie.
 *   Logout is idempotent: it succeeds even when no session exists.
 * - Cookie tossing: cookies ignore ports, so another loopback app
 *   can plant a same-name cookie on a narrower path (`/api/v1`,
 *   `/api/v1/auth`) and make the browser send duplicates. Duplicates
 *   fail closed, login/logout clear the narrower paths (login also
 *   overwrites `Path=/`), and a logout carrying duplicates revokes
 *   every session when one of the duplicates is a live session —
 *   the real session id cannot be told apart from the planted one,
 *   so none of them may survive that logout. Duplicates with no
 *   live session among them revoke nothing: an unauthenticated
 *   caller must not force-logout every session with forged cookies.
 */

import { randomBytes } from 'node:crypto';

export const OPERATOR_SESSION_COOKIE_NAME = 'pfo-operator-session';
/** Absolute session lifetime: 30 minutes from login, no renewal. */
export const OPERATOR_SESSION_TTL_MS = 30 * 60 * 1000;
/** Hard bound on live sessions; the oldest is evicted past this. */
export const OPERATOR_SESSION_MAX_SESSIONS = 32;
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
    maxSessions = OPERATOR_SESSION_MAX_SESSIONS,
    now = () => Date.now(),
} = {}) {
    if (!Number.isInteger(maxSessions) || maxSessions < 1) {
        throw new Error('Operator session store requires a positive integer maxSessions.');
    }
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
            // Bounded store: evict oldest-first (Map insertion order)
            // so the cap holds even under repeated logins.
            while (sessions.size >= maxSessions) {
                sessions.delete(sessions.keys().next().value);
            }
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
 * Every session-cookie value in a request's `Cookie` header, in
 * order (possibly empty, possibly several when a narrower-path
 * cookie was tossed by another loopback origin). Never throws.
 */
export function operatorSessionCookieValues(request) {
    const header = request?.headers?.cookie;
    if (typeof header !== 'string') return [];
    const values = [];
    for (const part of header.split(';')) {
        const trimmed = part.trim();
        if (!trimmed.startsWith(OPERATOR_SESSION_COOKIE_NAME + '=')) continue;
        values.push(trimmed.slice(OPERATOR_SESSION_COOKIE_NAME.length + 1).trim());
    }
    return values;
}

/** True when the request carries duplicate session cookies (tossing). */
export function hasDuplicateOperatorSessionCookie(request) {
    return operatorSessionCookieValues(request).length > 1;
}

/**
 * Extract the session id from a request's `Cookie` header, or null
 * when the cookie is absent or malformed. Never throws.
 */
export function parseOperatorSessionCookie(request) {
    const values = operatorSessionCookieValues(request);
    // Duplicate session cookies are ambiguous (cookie tossing from
    // another loopback origin); fail closed instead of first-wins.
    if (values.length !== 1) return null;
    return SESSION_ID_PATTERN.test(values[0]) ? values[0] : null;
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

/**
 * Paths a tossed same-name cookie can hide on: the issued cookie is
 * `Path=/`, and a narrower-path duplicate shadows it on API calls
 * (the browser sends both, longest path first). Login and logout
 * clear every one of these so a planted cookie cannot outlive the
 * operator's own sign-in/sign-out.
 */
export const OPERATOR_SESSION_COOKIE_PATHS = Object.freeze(['/', '/api/v1', '/api/v1/auth']);

/** `Set-Cookie` value clearing the session cookie on one path. */
export function clearOperatorSessionCookie(path = '/') {
    return `${OPERATOR_SESSION_COOKIE_NAME}=; HttpOnly; Path=${path}; SameSite=Strict; Max-Age=0`;
}

/** `Set-Cookie` values clearing the session cookie on every path. */
export function clearOperatorSessionCookies() {
    return OPERATOR_SESSION_COOKIE_PATHS.map((path) => clearOperatorSessionCookie(path));
}

/** Auth failures allowed per window before throttling (not a lockout). */
export const OPERATOR_LOGIN_MAX_FAILURES = 10;
export const OPERATOR_LOGIN_WINDOW_MS = 5 * 60 * 1000;

/**
 * Bounded in-memory auth-failure throttle, shared by the login
 * endpoint and presented-but-invalid bearer credentials on
 * gated API routes (one budget, so guessing cannot dodge the login
 * throttle by switching to the bearer header). Single-operator
 * loopback server, so one global counter is the right scope: after
 * `maxFailures` failures inside `windowMs`, further login attempts
 * and unauthenticated API calls are refused (429) until the oldest
 * failure leaves the window. A login success clears the counter;
 * bearer success deliberately does not, so an automated client's
 * routine successes cannot keep resetting an attacker's budget.
 * Requests presenting no bearer credential are not counted (the
 * dashboard legitimately probes before sign-in, and an expired
 * session cookie polling must not lock the next login out; session
 * ids are random, not the token) but are still refused with 429
 * while the budget is tripped and no valid session is presented. This bounds online
 * guessing and audit-log flooding; it never locks the operator out
 * permanently (a valid session keeps working, and the window
 * expires) and does not change the token, session TTL, or any auth
 * default (D-1).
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
