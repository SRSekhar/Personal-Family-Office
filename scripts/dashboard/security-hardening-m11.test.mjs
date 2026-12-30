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
 *
 * Audit fix B additions:
 * - one shared auth-failure budget across login + bearer
 *   credentials (429 after the budget, valid session unaffected,
 *   credential-less probes not counted);
 * - audit coalescing for unauthorized / no-session logout events;
 * - cookie tossing: duplicate-cookie logout revokes all sessions,
 *   login/logout clear the narrower cookie paths;
 * - static exclusion case-insensitive on the resolved real path
 *   (symlinks into tests/, *.test.js, dotfiles; TESTS/ spelling);
 * - shared backup-creation quota (database + backtest), over-quota
 *   and stale-restore attempts create no file;
 * - aiProviderSelection preserve-merge on workspace save.
 *
 * Wave H auth-audit additions:
 * - monitoring + integrations status sit behind the operator gate
 *   when it is enabled (health/readiness probes stay ungated);
 * - signing in again rotates (revokes) the presented session.
 */
/* global fetch */
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';
import { createLabIdea } from '../../apps/dashboard/market-intelligence-lab.js';

import { createDashboardServer } from './serve.mjs';
import { createLoginFailureThrottle, parseOperatorSessionCookie } from './operator-session.mjs';
import { createAuditCoalescer, createAuditLogger } from './server-audit.mjs';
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
    return { server, root, directory, origin: `http://127.0.0.1:${server.address().port}` };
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

const WRONG = 'wrong-token-value-0123456789abcdef';

function minimalWorkspace(overrides = {}) {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-20T00:00:00.000Z',
        records: [{ id: 'r1', name: 'Savings', category: 'Cash', type: 'asset', value: 100 }],
        goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [], investmentInstruments: [], investmentTransactions: [],
        investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [],
        investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [],
        familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [],
        ledgerReconciliationHistory: [], investmentCorporateActions: [],
        accountLinks: [], ledgerCorrectionProposals: [],
        ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        ...overrides,
    };
}

async function saveWorkspace(origin, payload, expectedUpdatedAt) {
    return fetch(`${origin}/api/v1/workspace`, {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload, expectedUpdatedAt }),
    });
}

describe('shared auth-failure budget (audit fix B)', () => {
    it('counts bearer and login failures in one budget, then 429s both', async () => {
        const audit = [];
        const { origin } = await start({
            auditLogger: { record: (event, detail) => audit.push({ event, detail }) },
            loginThrottle: { maxFailures: 3, windowMs: 60_000 },
        });
        const bearer = (token) => fetch(`${origin}/api/v1/database/status`,
            { headers: { Authorization: `Bearer ${token}` } });
        expect((await bearer(WRONG)).status).toBe(401);
        expect((await bearer(WRONG)).status).toBe(401);
        // Third failure via login trips the shared budget.
        expect((await login(origin, WRONG)).status).toBe(401);
        const throttledBearer = await bearer(TOKEN);
        expect(throttledBearer.status).toBe(429);
        expect(Number(throttledBearer.headers.get('retry-after'))).toBeGreaterThan(0);
        expect((await login(origin, TOKEN)).status).toBe(429);
        expect((await fetch(`${origin}/api/v1/database/status`)).status).toBe(429);
        // Unauthorized audit lines coalesce: two bearer failures, one line.
        expect(audit.filter((e) => e.event === 'auth.unauthorized')).toHaveLength(1);
        expect(audit.filter((e) => e.event === 'auth.login.failure')).toHaveLength(1);
    });

    it('keeps a valid session working while tripped; credential-less probes do not count', async () => {
        const { origin } = await start({ loginThrottle: { maxFailures: 2, windowMs: 60_000 } });
        for (let i = 0; i < 5; i += 1) {
            expect((await fetch(`${origin}/api/v1/database/status`)).status).toBe(401);
        }
        const signedIn = await login(origin, TOKEN);
        expect(signedIn.status).toBe(200);
        const cookie = signedIn.headers.getSetCookie()[0].split(';')[0];
        // Expired/forged session cookies do not consume the budget.
        for (let i = 0; i < 5; i += 1) {
            const forged = await fetch(`${origin}/api/v1/database/status`,
                { headers: { Cookie: `pfo-operator-session=${'d'.repeat(43)}` } });
            expect(forged.status).toBe(401);
        }
        for (let i = 0; i < 2; i += 1) {
            const wrongBearer = await fetch(`${origin}/api/v1/database/status`,
                { headers: { Authorization: `Bearer ${WRONG}` } });
            expect(wrongBearer.status).toBe(401);
        }
        // Budget tripped: correct bearer 429s, the live session passes
        // the gate (503 = no database configured on this test server).
        const bearer = await fetch(`${origin}/api/v1/database/status`,
            { headers: { Authorization: `Bearer ${TOKEN}` } });
        expect(bearer.status).toBe(429);
        const session = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(session.status).toBe(503);
    });

    it('cross-origin bearer failures are 403 and do not consume the budget', async () => {
        const { origin } = await start({ loginThrottle: { maxFailures: 2, windowMs: 60_000 } });
        const crossOrigin = (token) => fetch(`${origin}/api/v1/database/status`, {
            headers: { Authorization: `Bearer ${token}`, Origin: 'http://evil.example' },
        });
        // Loopback/origin check runs before the budget: forged
        // cross-origin bearer headers cannot trip the throttle.
        for (let i = 0; i < 3; i += 1) {
            expect((await crossOrigin(WRONG)).status).toBe(403);
        }
        const local = (token) => fetch(`${origin}/api/v1/database/status`,
            { headers: { Authorization: `Bearer ${token}` } });
        expect((await local(WRONG)).status).toBe(401);
        expect((await local(WRONG)).status).toBe(401);
        // Budget now tripped for local callers; cross-origin still
        // gets the origin refusal, not the budget's 429.
        expect((await local(TOKEN)).status).toBe(429);
        expect((await crossOrigin(TOKEN)).status).toBe(403);
    });

    it('coalesces unauthorized and no-session logout audit lines, counts suppressed', async () => {
        const audit = [];
        const { origin } = await start({
            auditLogger: { record: (event, detail) => audit.push({ event, detail }) },
        });
        for (let i = 0; i < 4; i += 1) await fetch(`${origin}/api/v1/database/status`);
        for (let i = 0; i < 3; i += 1) {
            expect((await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST' })).status).toBe(200);
        }
        expect(audit.filter((e) => e.event === 'auth.unauthorized')).toHaveLength(1);
        expect(audit.filter((e) => e.event === 'auth.logout')).toHaveLength(1);
        // A real session logout is always audited, window or not.
        const signedIn = await login(origin, TOKEN);
        const cookie = signedIn.headers.getSetCookie()[0].split(';')[0];
        await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
        const logouts = audit.filter((e) => e.event === 'auth.logout');
        expect(logouts).toHaveLength(2);
        expect(logouts.at(-1).detail.revoked).toBe(true);

        let now = 1_000_000;
        const coalescer = createAuditCoalescer({ windowMs: 1000, now: () => now });
        expect(coalescer.check('k')).toEqual({ record: true, suppressed: 0 });
        expect(coalescer.check('k').record).toBe(false);
        expect(coalescer.check('k').record).toBe(false);
        now += 1001;
        expect(coalescer.check('k')).toEqual({ record: true, suppressed: 2 });
    });
});

describe('cookie tossing (audit fix B)', () => {
    it('duplicate-cookie logout revokes every session and clears all paths', async () => {
        const { origin } = await start();
        const first = await login(origin, TOKEN);
        const cookie1 = first.headers.getSetCookie()[0].split(';')[0];
        const second = await login(origin, TOKEN);
        const cookie2 = second.headers.getSetCookie()[0].split(';')[0];
        const status = (cookie) => fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect((await (await status(cookie1)).json()).authenticated).toBe(true);
        expect((await (await status(cookie2)).json()).authenticated).toBe(true);
        // Tossed narrower-path duplicate rides along on logout.
        const logout = await fetch(`${origin}/api/v1/auth/logout`, {
            method: 'POST',
            headers: { Cookie: `${cookie1}; pfo-operator-session=${'e'.repeat(43)}` },
        });
        expect(logout.status).toBe(200);
        expect(logout.headers.getSetCookie()).toEqual([
            'pfo-operator-session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0',
            'pfo-operator-session=; HttpOnly; Path=/api/v1; SameSite=Strict; Max-Age=0',
            'pfo-operator-session=; HttpOnly; Path=/api/v1/auth; SameSite=Strict; Max-Age=0',
        ]);
        expect((await (await status(cookie1)).json()).authenticated).toBe(false);
        expect((await (await status(cookie2)).json()).authenticated).toBe(false);
    });

    it('duplicate-cookie logout without a valid session revokes nothing', async () => {
        const { origin } = await start();
        const signedIn = await login(origin, TOKEN);
        const cookie = signedIn.headers.getSetCookie()[0].split(';')[0];
        // Two forged duplicates: no live session presented, so the
        // unauthenticated caller must not force-logout the operator.
        const logout = await fetch(`${origin}/api/v1/auth/logout`, {
            method: 'POST',
            headers: {
                Cookie: `pfo-operator-session=${'a'.repeat(43)}; pfo-operator-session=${'b'.repeat(43)}`,
            },
        });
        expect(logout.status).toBe(200);
        const status = await fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect((await status.json()).authenticated).toBe(true);
    });

    it('login with duplicates revokes prior sessions and clears narrower paths', async () => {
        const { origin } = await start();
        const first = await login(origin, TOKEN);
        const cookie1 = first.headers.getSetCookie()[0].split(';')[0];
        const relogin = await login(origin, TOKEN, {
            Cookie: `${cookie1}; pfo-operator-session=${'f'.repeat(43)}`,
        });
        expect(relogin.status).toBe(200);
        const cookies = relogin.headers.getSetCookie();
        expect(cookies).toHaveLength(3);
        expect(cookies[1]).toContain('Path=/api/v1;');
        expect(cookies[2]).toContain('Path=/api/v1/auth;');
        const cookie2 = cookies[0].split(';')[0];
        const status = (cookie) => fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect((await (await status(cookie1)).json()).authenticated).toBe(false);
        expect((await (await status(cookie2)).json()).authenticated).toBe(true);
    });
});

describe('static exclusion on resolved real path (audit fix B)', () => {
    it('refuses symlinks and case variants of excluded files', async () => {
        const { origin, root } = await start();
        await mkdir(join(root, 'TESTS'), { recursive: true });
        await writeFile(join(root, 'TESTS', 'fixture.js'), 'export const x = 1;', 'utf8');
        await writeFile(join(root, 'Fixture.TEST.JS'), 'export const x = 1;', 'utf8');
        await writeFile(join(root, '.hidden.js'), 'export const x = 1;', 'utf8');
        await symlink(join(root, 'tests', 'fixture.test.js'), join(root, 'innocent.js'));
        await symlink(join(root, 'tests'), join(root, 'dirlink'), 'junction');
        await symlink(join(root, '.hidden.js'), join(root, 'dotlink.js'));
        await symlink(join(root, 'app.js'), join(root, 'alias.js'));
        for (const path of ['/TESTS/fixture.js', '/Fixture.TEST.JS', '/innocent.js',
            '/dirlink/fixture.test.js', '/dotlink.js', '/.hidden.js', '/tests/fixture.test.js']) {
            expect((await fetch(`${origin}${path}`)).status, path).toBe(404);
        }
        expect((await fetch(`${origin}/app.js`)).status).toBe(200);
        expect((await fetch(`${origin}/alias.js`)).status).toBe(200);
    });
});

describe('backup-creation quota and restore pre-backup (audit fix B)', () => {
    it('shares one quota across database and backtest backups; over-quota creates no file', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-b-'));
        directories.push(directory);
        const { origin } = await start({
            operatorAuth: { enabled: false },
            databasePath: join(directory, 'ws.sqlite'),
            backtestWorkspace: { close() {} },
            backtestBackupDirectory: join(directory, 'bt-backups'),
            createBacktestBackup: async (destination) => {
                await mkdir(destination, { recursive: true });
                await writeFile(join(destination, 'manifest.json'), '{}', 'utf8');
                return { datasetVersions: 1, artifacts: 1, artifactBytes: 2, catalogSha256: 'b'.repeat(64) };
            },
            backupQuota: { maxCreations: 2, windowMs: 60_000 },
        });
        expect((await saveWorkspace(origin, minimalWorkspace(), null)).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' })).status).toBe(201);
        expect((await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST' })).status).toBe(201);
        const overDb = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(overDb.status).toBe(429);
        expect(Number(overDb.headers.get('retry-after'))).toBeGreaterThan(0);
        expect((await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST' })).status).toBe(429);
        // One online SQLite backup plus its side-store bundle (A01-C06-03).
        expect((await readdir(join(directory, 'ws.sqlite.backups'))).sort()).toEqual([
            expect.stringMatching(/^pfo-os-sqlite-.*\.sqlite$/),
            expect.stringMatching(/^side-stores-/),
        ]);
        expect(await readdir(join(directory, 'bt-backups'))).toHaveLength(1);
    }, 30_000);

    it('a failed backup creation does not consume quota', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-b-'));
        directories.push(directory);
        const { origin } = await start({
            operatorAuth: { enabled: false },
            databasePath: join(directory, 'ws.sqlite'),
            backupQuota: { maxCreations: 1, windowMs: 60_000 },
        });
        expect((await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' })).status).toBe(500);
        expect((await saveWorkspace(origin, minimalWorkspace(), null)).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' })).status).toBe(201);
        expect((await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' })).status).toBe(429);
        // One online SQLite backup plus its side-store bundle (A01-C06-03).
        expect((await readdir(join(directory, 'ws.sqlite.backups'))).sort()).toEqual([
            expect.stringMatching(/^pfo-os-sqlite-.*\.sqlite$/),
            expect.stringMatching(/^side-stores-/),
        ]);
    }, 30_000);

    it('stale restore creates no pre-backup file; aiProviderSelection preserve-merges', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-b-'));
        directories.push(directory);
        const { origin } = await start({
            operatorAuth: { enabled: false },
            databasePath: join(directory, 'ws.sqlite'),
        });
        const selection = { selectedProvider: 'gemini', providers: { gemini: { keyEnvVar: 'GEMINI_API_KEY', ownerApprovedActivation: false } } };
        const labRecords = { version: 1, runs: [], ideas: [createLabIdea({
            id: 'lab-idea-1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'SYNALPHA',
            thesis: 'Synthetic thesis', sources: ['synthetic fixture'],
            assumptions: ['demand holds'], risks: ['valuation'], counterarguments: ['growth may slow'],
        })] };
        const saved = await saveWorkspace(origin, minimalWorkspace({ aiProviderSelection: selection, marketIntelligenceRecords: labRecords }), null);
        expect(saved.status).toBe(200);
        const savedBody = await saved.json();
        expect(savedBody.selectedAiProvider).toBe('gemini');

        // Save without the selection: preserve-merge keeps it.
        const resaved = await saveWorkspace(origin, minimalWorkspace(), savedBody.updatedAt);
        expect(resaved.status).toBe(200);
        const resavedBody = await resaved.json();
        const read = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(read.payload.aiProviderSelection).toEqual(selection);
        // Ideas-only Lab records (runs empty) preserve-merge too.
        expect(read.payload.marketIntelligenceRecords).toEqual(labRecords);

        // Stale restore: 409 and no backup file written.
        const stale = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: minimalWorkspace(), expectedUpdatedAt: null }),
        });
        expect(stale.status).toBe(409);
        await expect(readdir(join(directory, 'ws.sqlite.backups'))).rejects.toMatchObject({ code: 'ENOENT' });

        // Current restore: pre-backup written, selection preserved.
        const restored = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: minimalWorkspace(), expectedUpdatedAt: resavedBody.updatedAt }),
        });
        expect(restored.status).toBe(200);
        expect((await restored.json()).preRestoreBackup).toMatch(/^pfo-os-sqlite-.*\.sqlite$/);
        // One online SQLite backup plus its side-store bundle (A01-C06-03).
        expect((await readdir(join(directory, 'ws.sqlite.backups'))).sort()).toEqual([
            expect.stringMatching(/^pfo-os-sqlite-.*\.sqlite$/),
            expect.stringMatching(/^side-stores-/),
        ]);
        const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(after.payload.aiProviderSelection).toEqual(selection);
        expect(after.payload.marketIntelligenceRecords).toEqual(labRecords);
    }, 30_000);

    it('over-cap restore candidate fails validation and creates no pre-restore backup', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-b-'));
        directories.push(directory);
        const { origin } = await start({
            operatorAuth: { enabled: false },
            databasePath: join(directory, 'ws.sqlite'),
        });
        const saved = await saveWorkspace(origin, minimalWorkspace(), null);
        expect(saved.status).toBe(200);
        const { updatedAt } = await saved.json();
        // Payload serialized just past the 32 MiB cap, while the
        // request body stays inside the cap + envelope bound, so
        // only the candidate cap-check can refuse it.
        const cap = 32 * 1024 * 1024;
        const oversized = minimalWorkspace();
        const baseBytes = Buffer.byteLength(JSON.stringify(oversized), 'utf8');
        oversized.records = [{
            id: 'r1', name: 'x'.repeat(cap + 1024 - baseBytes + 'Savings'.length),
            category: 'Cash', type: 'asset', value: 100,
        }];
        expect(Buffer.byteLength(JSON.stringify(oversized), 'utf8')).toBe(cap + 1024);

        const validate = await fetch(`${origin}/api/v1/database/restore/validate`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: oversized }),
        });
        expect(validate.status).toBe(200);
        const verdict = await validate.json();
        expect(verdict.ok).toBe(false);
        expect(verdict.failures.join(' ')).toContain('32 MiB');

        const restore = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: oversized, expectedUpdatedAt: updatedAt }),
        });
        expect(restore.status).toBe(400);
        expect((await restore.json()).error).toContain('32 MiB');
        // Refused before the pre-restore backup: no backup file,
        // committed workspace untouched.
        await expect(readdir(join(directory, 'ws.sqlite.backups'))).rejects.toMatchObject({ code: 'ENOENT' });
        const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(after.updatedAt).toBe(updatedAt);
        expect(after.payload.records[0].name).toBe('Savings');
    }, 120_000);
});

describe('Wave H auth audit: gated operator-detail endpoints', () => {
    it('requires auth for monitoring and integrations when the gate is on, probes stay open', async () => {
        const { origin } = await start();
        for (const path of ['/api/v1/monitoring', '/api/v1/integrations/status']) {
            const unauthenticated = await fetch(`${origin}${path}`);
            expect(unauthenticated.status).toBe(401);
            expect((await unauthenticated.json()).error)
                .toBe('Operator authentication is required for this local API.');
            const bearer = await fetch(`${origin}${path}`, {
                headers: { Authorization: `Bearer ${TOKEN}` },
            });
            expect(bearer.status).toBe(200);
        }
        // Liveness/readiness remain credential-free probes, and
        // (Wave K2) minimal ones: exactly one field each, no uptime,
        // metric aggregates, workspace/schema metadata or paths.
        const health = await fetch(`${origin}/api/v1/health`);
        expect(health.status).toBe(200);
        expect(health.headers.get('cache-control')).toBe('no-store');
        expect(await health.json()).toEqual({ status: 'ok' });
        const ready = await fetch(`${origin}/api/v1/ready`);
        expect(ready.status).not.toBe(401);
        expect(ready.headers.get('cache-control')).toBe('no-store');
        const readyBody = await ready.json();
        expect(Object.keys(readyBody)).toEqual(['ready']);
        expect(typeof readyBody.ready).toBe('boolean');
        // A signed-in browser session authorizes them like any route.
        const signedIn = await login(origin, TOKEN);
        const cookie = signedIn.headers.getSetCookie()[0].split(';')[0];
        for (const path of ['/api/v1/monitoring', '/api/v1/integrations/status']) {
            expect((await fetch(`${origin}${path}`, { headers: { Cookie: cookie } })).status)
                .toBe(200);
        }
    });

    it('keeps monitoring and integrations open while the gate is off', async () => {
        const { origin } = await start({ operatorAuth: { enabled: false } });
        expect((await fetch(`${origin}/api/v1/monitoring`)).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/integrations/status`)).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/monitoring`, { method: 'POST' })).status).toBe(405);
    });

    it('rotates the session on re-login: the presented session is revoked', async () => {
        const { origin } = await start();
        const first = await login(origin, TOKEN);
        const firstCookie = first.headers.getSetCookie()[0].split(';')[0];
        expect((await fetch(`${origin}/api/v1/auth/session`, {
            headers: { Cookie: firstCookie },
        })).status).toBe(200);
        const second = await login(origin, TOKEN, { Cookie: firstCookie });
        expect(second.status).toBe(200);
        const secondCookie = second.headers.getSetCookie()[0].split(';')[0];
        expect(secondCookie).not.toBe(firstCookie);
        const oldSession = await (await fetch(`${origin}/api/v1/auth/session`, {
            headers: { Cookie: firstCookie },
        })).json();
        expect(oldSession.authenticated).toBe(false);
        expect((await fetch(`${origin}/api/v1/monitoring`, {
            headers: { Cookie: firstCookie },
        })).status).toBe(401);
        const newSession = await (await fetch(`${origin}/api/v1/auth/session`, {
            headers: { Cookie: secondCookie },
        })).json();
        expect(newSession.authenticated).toBe(true);
    });
});
