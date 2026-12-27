import { describe, expect, it } from 'vitest';

import {
    OPERATOR_SESSION_COOKIE_NAME,
    OPERATOR_SESSION_TTL_MS,
    buildOperatorSessionCookie,
    clearOperatorSessionCookie,
    createOperatorSessionStore,
    isSessionAuthorized,
    parseOperatorSessionCookie,
} from './operator-session.mjs';

const TOKEN = 'operator-token-that-is-long-enough-0123456789';

function fakeClockStore(ttlMs = 60_000) {
    let now = 1_000_000;
    const store = createOperatorSessionStore({ ttlMs, now: () => now });
    return {
        store,
        advance: (ms) => {
            now += ms;
        },
        now: () => now,
    };
}

function requestWithCookie(cookie) {
    return { headers: cookie === undefined ? {} : { cookie } };
}

describe('operator session store', () => {
    it('issues a random 43-character session id expiring after the TTL', () => {
        const { store, now } = fakeClockStore();
        const first = store.create();
        const second = store.create();
        expect(first.id).toMatch(/^[A-Za-z0-9_-]{43}$/u);
        expect(first.id).not.toBe(second.id);
        expect(first.expiresAt).toBe(now() + 60_000);
        expect(store.count()).toBe(2);
    });

    it('validates a live session and rejects unknown, malformed and expired ids identically', () => {
        const { store, advance } = fakeClockStore();
        const { id } = store.create();
        expect(store.validate(id)).toBe(1_060_000);
        expect(store.validate('a'.repeat(43))).toBe(null);
        expect(store.validate('too-short')).toBe(null);
        expect(store.validate('not base64url!'.repeat(4))).toBe(null);
        expect(store.validate(42)).toBe(null);
        expect(store.validate(undefined)).toBe(null);
        advance(60_000);
        expect(store.validate(id)).toBe(null);
        expect(store.count()).toBe(0);
    });

    it('revokes one session and clears all of them', () => {
        const { store } = fakeClockStore();
        const first = store.create();
        const second = store.create();
        expect(store.revoke(first.id)).toBe(true);
        expect(store.revoke(first.id)).toBe(false);
        expect(store.validate(first.id)).toBe(null);
        expect(store.validate(second.id)).not.toBe(null);
        store.revokeAll();
        expect(store.validate(second.id)).toBe(null);
        expect(store.count()).toBe(0);
    });

    it('bounds live sessions, evicting the oldest past the cap', () => {
        const store = createOperatorSessionStore({ ttlMs: 60_000, maxSessions: 3 });
        const created = [store.create(), store.create(), store.create(), store.create()];
        expect(store.count()).toBe(3);
        expect(store.validate(created[0].id)).toBe(null);
        for (const session of created.slice(1)) {
            expect(store.validate(session.id)).not.toBe(null);
        }
        expect(() => createOperatorSessionStore({ maxSessions: 0 })).toThrow(/maxSessions/);
        expect(() => createOperatorSessionStore({ maxSessions: 1.5 })).toThrow(/maxSessions/);
    });

    it('uses the 30-minute production TTL by default', () => {
        expect(OPERATOR_SESSION_TTL_MS).toBe(30 * 60 * 1000);
        const store = createOperatorSessionStore();
        const { expiresAt } = store.create();
        expect(expiresAt - Date.now()).toBeGreaterThan(29 * 60 * 1000);
        expect(expiresAt - Date.now()).toBeLessThanOrEqual(30 * 60 * 1000);
    });
});

describe('operator session cookie', () => {
    it('parses the session cookie out of a Cookie header', () => {
        const { store } = fakeClockStore();
        const { id } = store.create();
        expect(
            parseOperatorSessionCookie(requestWithCookie(`${OPERATOR_SESSION_COOKIE_NAME}=${id}`)),
        ).toBe(id);
        expect(
            parseOperatorSessionCookie(
                requestWithCookie(`other=1; ${OPERATOR_SESSION_COOKIE_NAME}=${id}; another=2`),
            ),
        ).toBe(id);
        expect(
            parseOperatorSessionCookie(requestWithCookie(`${OPERATOR_SESSION_COOKIE_NAME}=${id} `)),
        ).toBe(id);
        expect(parseOperatorSessionCookie(requestWithCookie('other=1'))).toBe(null);
        expect(
            parseOperatorSessionCookie(requestWithCookie(`${OPERATOR_SESSION_COOKIE_NAME}=short`)),
        ).toBe(null);
        expect(parseOperatorSessionCookie(requestWithCookie(''))).toBe(null);
        expect(parseOperatorSessionCookie(requestWithCookie(undefined))).toBe(null);
        expect(parseOperatorSessionCookie({})).toBe(null);
        expect(parseOperatorSessionCookie({ headers: { cookie: 42 } })).toBe(null);
    });

    it('authorizes only a request carrying a live session', () => {
        const { store, advance } = fakeClockStore();
        const { id } = store.create();
        const cookie = `${OPERATOR_SESSION_COOKIE_NAME}=${id}`;
        expect(isSessionAuthorized(requestWithCookie(cookie), store)).toBe(true);
        expect(
            isSessionAuthorized(
                requestWithCookie(`${OPERATOR_SESSION_COOKIE_NAME}=${'b'.repeat(43)}`),
                store,
            ),
        ).toBe(false);
        expect(isSessionAuthorized(requestWithCookie(undefined), store)).toBe(false);
        expect(isSessionAuthorized(requestWithCookie(cookie), undefined)).toBe(false);
        expect(isSessionAuthorized(requestWithCookie(cookie), {})).toBe(false);
        advance(60_000);
        expect(isSessionAuthorized(requestWithCookie(cookie), store)).toBe(false);
    });

    it('issues an HttpOnly SameSite=Strict cookie whose lifetime matches the TTL', () => {
        const { store } = fakeClockStore();
        const session = store.create();
        const header = buildOperatorSessionCookie(session);
        expect(header).toBe(
            `${OPERATOR_SESSION_COOKIE_NAME}=${session.id}; HttpOnly; Path=/; SameSite=Strict; Max-Age=1800`,
        );
        expect(header).not.toContain('Secure');
        expect(header).not.toContain(TOKEN);
        expect(buildOperatorSessionCookie(session, 50)).toContain('Max-Age=0');
    });

    it('clears the cookie on logout without ever carrying a credential', () => {
        const header = clearOperatorSessionCookie();
        expect(header).toBe(
            `${OPERATOR_SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`,
        );
        expect(header).not.toContain(TOKEN);
    });
});
