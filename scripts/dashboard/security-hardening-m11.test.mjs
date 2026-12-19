/**
 * Mission 11 (workstream M) security hardening pins:
 * - bounded login-failure throttle (429 + Retry-After, success resets,
 *   throttled attempts do not flood the audit sink);
 * - duplicate session cookies fail closed;
 * - strict JSON media type (application/jsonx is not JSON);
 * - static serving refuses non-loopback Host (DNS rebinding) and
 *   never serves test files;
 * - Permissions-Policy / CORP / COOP headers on every response;
 * - explicit server connection timeouts;
 * - audit/log detail fields cannot override ts/event/level/message.
 */
/* global fetch */
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { createDashboardServer } from './serve.mjs';
import { createLoginFailureThrottle, parseOperatorSessionCookie } from './operator-session.mjs';
import { createAuditLogger } from './server-audit.mjs';
import { createServerLogger } from './server-log.mjs';

const TOKEN = 'm11-test-operator-token-0123456789abcdef';
const servers = [];
const directories = [];

async function start(options = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-m11-security-'));
    directories.push(directory);
    const root = join(directory, 'public');
    await mkdir(join(root, 'tests'), { recursive: true });
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local</title>', 'utf8');
    await writeFile(join(root, 'app.js'), 'export const ok = true;', 'utf8');
    await writeFile(join(root, 'tests', 'fixture.test.js'), 'export const secretFixture = 1;', 'utf8');
    const server = createDashboardServer(root, {
        operatorAuth: { enabled: true, token: TOKEN },
        logger: createServerLogger({ output: { write() {} } }),
        auditLogger: { record() {} },
        ...options,
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

afterEach(async () => {
    while (servers.length) {
        const server = servers.pop();
        await new Promise((resolve) => server.close(resolve));
    }
    while (directories.length) await rm(directories.pop(), { recursive: true, force: true });
});

function login(origin, token, headers = {}) {
    return fetch(`${origin}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ token }),
    });
}

describe('login failure throttle', () => {
    it('throttles after the failure budget, resets on success, audits the trip once', async () => {
        const audit = [];
        const { origin } = await start({
            auditLogger: { record: (event, detail) => audit.push({ event, detail }) },
            loginThrottle: { maxFailures: 3, windowMs: 60_000 },
        });
        for (let i = 0; i < 3; i += 1) {
            expect((await login(origin, 'wrong-token-value-0123456789abcdef')).status).toBe(401);
        }
        const throttled = await login(origin, TOKEN);
        expect(throttled.status).toBe(429);
        expect(Number(throttled.headers.get('retry-after'))).toBeGreaterThan(0);
        const failures = audit.filter((entry) => entry.event === 'auth.login.failure');
        expect(failures).toHaveLength(3);
        expect(failures.at(-1).detail.reason).toBe('throttle tripped');
    });

    it('unit: window expiry and success clear the counter', () => {
        let now = 1_000_000;
        const throttle = createLoginFailureThrottle({ maxFailures: 2, windowMs: 1000, now: () => now });
        throttle.recordFailure();
        throttle.recordSuccess();
        throttle.recordFailure();
        expect(throttle.retryAfterSeconds()).toBe(0);
        throttle.recordFailure();
        expect(throttle.retryAfterSeconds()).toBeGreaterThan(0);
        now += 1001;
        expect(throttle.retryAfterSeconds()).toBe(0);
    });
});

describe('session cookie parsing', () => {
    it('rejects duplicate session cookies instead of first-wins', () => {
        const id = 'A'.repeat(43);
        const request = { headers: { cookie: `pfo-operator-session=${id}; pfo-operator-session=${id}` } };
        expect(parseOperatorSessionCookie(request)).toBeNull();
        expect(parseOperatorSessionCookie({ headers: { cookie: `pfo-operator-session=${id}` } })).toBe(id);
    });
});

describe('static serving and headers', () => {
    it('refuses non-loopback Host, never serves tests, sets hardening headers', async () => {
        const { server, origin } = await start();
        const ok = await fetch(`${origin}/index.html`);
        expect(ok.status).toBe(200);
        expect(ok.headers.get('permissions-policy')).toContain('camera=()');
        expect(ok.headers.get('cross-origin-resource-policy')).toBe('same-origin');
        expect(ok.headers.get('cross-origin-opener-policy')).toBe('same-origin');
        expect((await fetch(`${origin}/tests/fixture.test.js`)).status).toBe(404);
        // fetch() forbids overriding Host; use a raw request for the
        // DNS-rebinding shape (non-loopback Host reaching loopback).
        const reboundStatus = await new Promise((resolve, reject) => {
            const req = http.request(`${origin}/index.html`, { headers: { host: 'evil.example' } }, (res) => {
                res.resume();
                res.on('end', () => resolve(res.statusCode));
            });
            req.on('error', reject);
            req.end();
        });
        expect(reboundStatus).toBe(403);
        expect(server.headersTimeout).toBe(30_000);
        expect(server.requestTimeout).toBe(300_000);
        expect(server.maxConnections).toBe(128);
    });

    it('rejects lookalike JSON media types on login', async () => {
        const { origin } = await start();
        const response = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/jsonx' },
            body: JSON.stringify({ token: TOKEN }),
        });
        expect(response.status).toBe(401);
        const good = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ token: TOKEN }),
        });
        expect(good.status).toBe(200);
    });
});

describe('audit and log integrity', () => {
    it('detail fields cannot override event, ts, level, or message', () => {
        const lines = [];
        const logger = createServerLogger({
            output: { write: (line) => lines.push(JSON.parse(line)) },
            now: () => '2026-12-19T00:00:00.000Z',
        });
        logger.info('real.message', { level: 'error', message: 'forged', ts: 'forged' });
        expect(lines[0]).toMatchObject({ level: 'info', message: 'real.message', ts: '2026-12-19T00:00:00.000Z' });

        const auditLines = [];
        const audit = createAuditLogger({
            output: { info: (message, fields) => auditLines.push({ message, fields }) },
            now: () => '2026-12-19T00:00:00.000Z',
        });
        audit.record('auth.login.failure', { event: 'forged', audit: false }, 'req-1');
        expect(auditLines[0].fields.event).toBe('auth.login.failure');
        expect(auditLines[0].fields.audit).toBe(true);
        expect(auditLines[0].fields.requestId).toBe('req-1');
    });
});
