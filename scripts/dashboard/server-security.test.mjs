/**
 * Security and reliability coverage for the local dashboard server
 * (Mission 8, Agent G — security & reliability).
 *
 * What this file pins, beyond scripts/dashboard/serve.test.mjs:
 * - Malformed and oversized bodies are rejected on the routes the
 *   main suite does not exercise at the boundary (operator login,
 *   managed-backup restore, family-wealth writes) without changing
 *   committed state.
 * - Error responses never leak internals: no stack frames, no
 *   absolute filesystem paths, no `node:` module references, and a
 *   caller-supplied correlation id is only ever echoed when safe.
 * - Startup fails closed on a corrupt database file; a saved
 *   workspace and family-wealth record survive a server restart and
 *   a SIGKILL crash (WAL recovery); the CLI exits promptly on SIGINT
 *   even with an idle keep-alive connection open.
 * - The operator-auth helpers never throw on a malformed config
 *   (they deny instead); session cookies carry the documented flags
 *   and never the token; the audit file sink never records
 *   credentials.
 * - A tampered managed backup is rejected by the restore checksum
 *   gate at the HTTP layer; the verified online SQLite backup also
 *   verifies the family-wealth record it carries.
 *
 * The new P0 ledger routes (Agent A, Mission 8) get the same treatment
 * at integration: the boundary test below covers malformed, oversized
 * and invalid writes to `/api/v1/ledger/*` (same helpers — readJsonRequest
 * size caps, strict model parsing, BEGIN IMMEDIATE + rollback,
 * optimistic concurrency), so the pattern is pinned on the new routes
 * themselves, not only on the older ones that share the helpers.
 *
 * Mission 9, K adds: the CSP no longer allows `style-src
 * 'unsafe-inline'` (the three report style hashes are pinned to the
 * rendered output and the live page carries no inline style
 * attributes); sec-fetch-site is hardened for mutating methods
 * (present must be `same-origin`, absent stays allowed for
 * non-browser API callers, GET rules unchanged); the newer-version
 * guard is covered at the HTTP PUT layer (v17 and v15 rejected, v16
 * accepted, committed snapshot untouched); the Mission 9 audit events
 * (corporate-action create/transition, workspace restore) are defined
 * with their exact values and recorded identifier-only and
 * append-only; and repeated failed logins each produce an audit
 * event, so credential probing is observable (there is no lockout by
 * design — IPM-08 §6A; see SECURITY.md).
 */
/* global fetch */
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { CONTENT_SECURITY_POLICY, createDashboardServer, DASHBOARD_STYLE_HASHES } from './serve.mjs';
import { isOperatorAuthorized, verifyOperatorToken } from './operator-auth.mjs';
import { AUDIT_EVENTS, createAuditLogger } from './server-audit.mjs';
import { renderInvestmentDrawdownReportHtml } from '../../apps/dashboard/investment-drawdown-report.js';
import { renderInvestmentPeriodComparisonHtml } from '../../apps/dashboard/investment-period-comparison-report.js';
import { renderFinancialReportHtml } from '../../apps/dashboard/financial-report.js';
import { createServerLogger } from './server-log.mjs';
import { BacktestDatasetWorkspace } from '../../packages/backtesting/dist/index.js';
import { Currency } from '../../packages/models/dist/index.js';

const OPERATOR_TOKEN = 'm8-security-test-token-0123456789abcdef';
const temporaryDirectories = [];
const servers = [];
const children = [];

function validWorkspacePayload() {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
        records: [{ id: 'sec-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
        goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [], investmentInstruments: [], investmentTransactions: [],
        investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [],
        investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [],
        familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
    };
}

function validFamilyWealthRecord() {
    return {
        format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'family-wealth-sec-1',
        recordedAt: '2026-12-01T00:00:00.000Z', asOf: '2026-11-30T00:00:00.000Z', currency: 'INR',
        members: [{ id: 'member-self', name: 'Self', relationship: 'self' }],
        institutions: [{ id: 'inst-hdfc', name: 'HDFC Bank', kind: 'bank' }],
        accounts: [{
            id: 'acct-savings', name: 'Savings account', memberId: 'member-self',
            institutionId: 'inst-hdfc', type: 'Other', currency: 'INR',
            ownershipBasis: 'actual', fractionalSharesAllowed: false
        }],
        manualHoldings: [{
            id: 'holding-flat', memberId: 'member-self', accountId: 'acct-savings',
            assetClass: 'Real estate', description: 'Family flat', valueMinorUnits: 500000000,
            ownershipBasis: 'actual', valuationBasis: 'verified',
            valuationSource: 'Registered sale deed', asOf: '2026-11-30T00:00:00.000Z',
            recordedAt: '2026-12-01T00:00:00.000Z'
        }]
    };
}

// Synthetic two-bar dataset for the tampered-backup test. No live
// market data; prices are synthetic INR values.
const TAMPER_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1'
].join('\r\n') + '\r\n';

const TAMPER_METADATA = {
    id: 'tamper-fixture', version: 1,
    instrument: {
        instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR,
        symbol: 'SYN', exchange: 'NSE'
    },
    interval: '1d', adjustmentBasis: 'unadjusted', marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied', name: 'Synthetic fixture', licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed', attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z', licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation'
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete', expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
    }
};

async function createRoot() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-security-test-'));
    temporaryDirectories.push(directory);
    const root = join(directory, 'public');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    await writeFile(join(root, 'app.js'), 'export const localOnly = true;', 'utf8');
    return root;
}

async function startServer(root, options = {}) {
    const server = createDashboardServer(root, options);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind to a TCP port.');
    return `http://127.0.0.1:${address.port}`;
}

function closeServer(server) {
    const index = servers.indexOf(server);
    if (index >= 0) servers.splice(index, 1);
    return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
}

async function freePort() {
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    return port;
}

async function startCliServer(databasePath, signalHarness = false) {
    const port = await freePort();
    const preload = new URL('../tests/signal-test-preload.mjs', import.meta.url).href;
    const child = spawn(process.execPath, [
        ...(signalHarness && process.platform === 'win32' ? ['--import', preload] : []),
        'scripts/dashboard/serve.mjs',
    ], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            PFO_DATABASE_PATH: databasePath,
            PFO_DASHBOARD_PORT: String(port),
            PFO_AUDIT_LOG_PATH: ''
        },
        stdio: ['ignore', 'pipe', 'pipe', ...(signalHarness && process.platform === 'win32' ? ['ipc'] : [])]
    });
    children.push(child);
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const deadline = Date.now() + 15000;
    while (!output.includes('PFO dashboard:')) {
        if (Date.now() > deadline) throw new Error('CLI server did not start: ' + output);
        if (child.exitCode !== null) throw new Error('CLI server exited early: ' + output);
        await sleep(50);
    }
    return { child, origin: `http://127.0.0.1:${port}`, output: () => output };
}

function waitForExit(child, timeoutMs = 10000) {
    return Promise.race([
        once(child, 'exit').then(([code, signal]) => ({ code, signal })),
        sleep(timeoutMs).then(() => null)
    ]);
}

afterEach(async () => {
    for (const child of children.splice(0)) {
        if (child.exitCode === null) {
            child.kill('SIGKILL');
            await waitForExit(child, 5000);
        }
    }
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => {
        server.close(() => resolve());
    })));
    await Promise.all(temporaryDirectories.splice(0).map((directory) =>
        rm(directory, { recursive: true, force: true })));
});

describe('security: malformed and oversized request bodies', () => {
    it('rejects oversized, non-JSON and array login bodies with the same generic 401 and no cookie', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { operatorAuth: { enabled: true, token: OPERATOR_TOKEN } });
        const loginUrl = `${origin}/api/v1/auth/login`;

        const oversized = await fetch(loginUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(4 * 1024 + 1).fill(0x20)
        });
        expect(oversized.status).toBe(401);
        expect(await oversized.json()).toEqual({ error: 'Operator authentication is required for this local API.' });
        expect(oversized.headers.getSetCookie()).toHaveLength(0);

        const nonJson = await fetch(loginUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"token":'
        });
        expect(nonJson.status).toBe(401);
        expect(nonJson.headers.getSetCookie()).toHaveLength(0);

        const arrayBody = await fetch(loginUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([OPERATOR_TOKEN])
        });
        expect(arrayBody.status).toBe(401);
        expect(arrayBody.headers.getSetCookie()).toHaveLength(0);

        // The gate still accepts a well-formed login afterwards.
        const good = await fetch(loginUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: OPERATOR_TOKEN })
        });
        expect(good.status).toBe(200);
        expect(good.headers.getSetCookie().join(' ')).toContain('HttpOnly');
    });

    it('rejects an oversized restore body with 413 and never invokes restore', async () => {
        const root = await createRoot();
        let restoreCalls = 0;
        const origin = await startServer(root, {
            backtestWorkspace: { listDatasets: () => [], checkIntegrity: async () => ({ ok: true }), importCsv: async () => ({}), close: () => {} },
            backtestBackupDirectory: join(root, '..', 'backups'),
            createBacktestBackup: async () => ({}),
            restoreBacktestBackup: async () => { restoreCalls += 1; return {}; }
        });
        const response = await fetch(`${origin}/api/v1/backtesting/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(16 * 1024 + 1).fill(0x20)
        });
        expect(response.status).toBe(413);
        expect((await response.json()).error).toContain('MiB limit');
        expect(restoreCalls).toBe(0);
    });

    it('rejects malformed and wrongly shaped family-wealth writes without changing the stored record', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'sec-family.sqlite') });
        const record = validFamilyWealthRecord();
        const save = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/family-wealth`)).json();

        const malformed = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"record":'
        });
        expect(malformed.status).toBe(400);

        const wrongShape = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: { ...record, version: 99 }, expectedUpdatedAt: committed.updatedAt })
        });
        expect(wrongShape.status).toBe(400);

        const arrayBody = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([{ record, expectedUpdatedAt: committed.updatedAt }])
        });
        expect(arrayBody.status).toBe(400);

        const after = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(after).toEqual(committed);
    });

    it('rejects a non-object workspace body without changing the committed snapshot', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'sec-workspace.sqlite') });
        const payload = validWorkspacePayload();
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/workspace`)).json();

        const arrayBody = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([{ payload, expectedUpdatedAt: committed.updatedAt }])
        });
        expect(arrayBody.status).toBe(400);
        const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(after).toEqual(committed);
    });

    it('rejects malformed, oversized and invalid ledger writes without changing the committed collections', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'sec-ledger.sqlite') });
        const template = {
            templateId: 'sec-template-1', name: 'Zerodha statement', providerId: 'zerodha', providerName: 'Zerodha',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'dd-mmm-yyyy',
            },
            createdBy: 'operator',
        };
        const created = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(created.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/ledger/collections`)).json();
        expect(committed.templates).toHaveLength(1);

        const malformed = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"template":'
        });
        expect(malformed.status).toBe(400);
        expect((await malformed.json()).error).toContain('valid JSON');

        const oversized = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(10 * 1024 * 1024 + 1).fill(0x20)
        });
        expect(oversized.status).toBe(413);
        expect((await oversized.json()).error).toContain('10 MiB limit');

        const arrayBody = await fetch(`${origin}/api/v1/ledger/pending-review`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([{ item: {}, expectedUpdatedAt: committed.updatedAt }])
        });
        expect(arrayBody.status).toBe(400);

        const invalidTemplate = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                template: { ...template, templateId: 'sec-template-2', mapping: { ...template.mapping, amountColumn: 'Qty', quantityColumn: 'Qty' } },
                expectedUpdatedAt: committed.updatedAt,
            }),
        });
        expect(invalidTemplate.status).toBe(400);

        const after = await (await fetch(`${origin}/api/v1/ledger/collections`)).json();
        expect(after).toEqual(committed);
    });
});

describe('security: error responses never leak internals', () => {
    it('returns generic errors without stack frames, filesystem paths or module names', async () => {
        const root = await createRoot();
        const logLines = [];
        const logger = createServerLogger({ output: { write: (line) => { logLines.push(line); } } });
        const databasePath = join(root, '..', 'leak-check.sqlite');
        const origin = await startServer(root, { databasePath, logger });
        const payload = validWorkspacePayload();
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);

        const probes = [
            fetch(`${origin}/api/v1/no-such-endpoint`),
            fetch(`${origin}/api/v1/workspace`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"payload":'
            }),
            fetch(`${origin}/api/v1/workspace`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: new Uint8Array(32 * 1024 * 1024 + 64 * 1024 + 1).fill(0x20)
            }),
            fetch(`${origin}/`, { method: 'POST' }),
            fetch(`${origin}/..%2fsecret.txt`),
            fetch(`${origin}/api/v1/backtesting/runs/compare?ids=only-one`)
        ];
        const responses = await Promise.all(probes);
        expect(responses.map((response) => response.status)).toEqual([404, 400, 413, 405, 404, 503]);
        for (const response of responses) {
            const text = await response.text();
            expect(text).not.toMatch(/\n\s+at\s/);
            expect(text).not.toContain('/home/');
            expect(text).not.toContain('/workspace/');
            expect(text).not.toContain('node:');
            expect(text).not.toMatch(/Error: /);
            expect(response.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9-]{36}$/u);
        }

        // A damaged status read answers with the same generic 500 body.
        const damage = new DatabaseSync(databasePath);
        try { damage.exec('DROP TABLE workspace_snapshot'); } finally { damage.close(); }
        const damaged = await fetch(`${origin}/api/v1/database/status`);
        expect(damaged.status).toBe(500);
        const damagedText = await damaged.text();
        expect(damagedText).toBe(JSON.stringify({ error: 'The database status could not be read.' }));
        expect(damagedText).not.toContain('sqlite');
    });

    it('never echoes an unsafe caller-supplied correlation id in headers or logs', async () => {
        const root = await createRoot();
        const logLines = [];
        const logger = createServerLogger({ output: { write: (line) => { logLines.push(line); } } });
        const origin = await startServer(root, { logger });
        const injected = '"><svg onload=alert(1)>';
        const response = await fetch(`${origin}/api/v1/health`, { headers: { 'X-Request-Id': injected } });
        expect(response.status).toBe(200);
        const echoed = response.headers.get('x-request-id');
        expect(echoed).toMatch(/^[A-Za-z0-9-]{36}$/u);
        expect(echoed).not.toBe(injected);
        expect(logLines.join('\n')).not.toContain('<svg');

        const safe = await fetch(`${origin}/api/v1/health`, { headers: { 'X-Request-Id': 'operator-note-123' } });
        expect(safe.headers.get('x-request-id')).toBe('operator-note-123');
    });
});

describe('security: startup and restart reliability', () => {
    it('fails closed at startup on a corrupt database file and never listens', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'corrupt.sqlite');
        await writeFile(databasePath, Buffer.from('this is not a sqlite database at all, just garbage bytes', 'utf8'));
        expect(() => createDashboardServer(root, { databasePath })).toThrow();
        // Nothing is listening on a port for this server: a fresh server
        // on the same path still fails closed rather than serving.
        expect(() => createDashboardServer(root, { databasePath })).toThrow();
    });

    it('keeps a saved workspace and family-wealth record across a server restart', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'restart.sqlite');
        let origin = await startServer(root, { databasePath });
        const payload = validWorkspacePayload();
        const record = validFamilyWealthRecord();
        expect((await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        })).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record, expectedUpdatedAt: null })
        })).status).toBe(200);
        const beforeWorkspace = await (await fetch(`${origin}/api/v1/workspace`)).json();
        const beforeFamily = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        const [server] = servers.splice(servers.length - 1, 1);
        await closeServer(server);

        origin = await startServer(root, { databasePath });
        const integrity = await fetch(`${origin}/api/v1/database/integrity`);
        expect(integrity.status).toBe(200);
        expect(await integrity.json()).toEqual({ ok: true, messages: ['ok'] });
        expect(await (await fetch(`${origin}/api/v1/workspace`)).json()).toEqual(beforeWorkspace);
        expect(await (await fetch(`${origin}/api/v1/family-wealth`)).json()).toEqual(beforeFamily);
    });

    it('recovers a committed workspace after a SIGKILL crash', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-security-crash-'));
        temporaryDirectories.push(directory);
        const databasePath = join(directory, 'crash.sqlite');
        const payload = validWorkspacePayload();

        let cli = await startCliServer(databasePath);
        const saved = await fetch(`${cli.origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(saved.status).toBe(200);
        const committed = await (await fetch(`${cli.origin}/api/v1/workspace`)).json();
        cli.child.kill('SIGKILL');
        const killed = await waitForExit(cli.child, 10000);
        expect(killed).not.toBeNull();
        children.splice(children.indexOf(cli.child), 1);

        cli = await startCliServer(databasePath);
        const integrity = await fetch(`${cli.origin}/api/v1/database/integrity`);
        expect(integrity.status).toBe(200);
        expect(await integrity.json()).toEqual({ ok: true, messages: ['ok'] });
        const recovered = await (await fetch(`${cli.origin}/api/v1/workspace`)).json();
        expect(recovered).toEqual(committed);
        expect(recovered.payload).toEqual(payload);
    }, 60000);

    it('exits promptly on SIGINT with an idle keep-alive connection open', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-security-shutdown-'));
        temporaryDirectories.push(directory);
        const databasePath = join(directory, 'shutdown.sqlite');
        const { child, origin } = await startCliServer(databasePath, true);
        const socket = net.connect(new URL(origin).port, '127.0.0.1');
        const socketErrors = [];
        socket.on('error', (error) => socketErrors.push(error));
        await once(socket, 'connect');
        socket.write('GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
        await new Promise((resolve) => {
            let buffer = '';
            socket.on('data', (chunk) => {
                buffer += chunk;
                if (buffer.includes('}')) resolve();
            });
        });
        expect(socket.destroyed).toBe(false);
        const startedAt = Date.now();
        const closed = new Promise((resolve) => socket.once('close', resolve));
        if (process.platform === 'win32') {
            child.send('test-sigint');
        } else {
            child.kill('SIGINT');
        }
        const exited = await waitForExit(child, 10000);
        const elapsedMs = Date.now() - startedAt;
        expect(exited).not.toBeNull();
        expect(exited.code).toBe(0);
        expect(elapsedMs).toBeLessThan(5000);
        await closed;
        expect(socketErrors.filter((error) => error.code !== 'ECONNRESET')).toEqual([]);
        children.splice(children.indexOf(child), 1);
        socket.destroy();
    }, 30000);
});

describe('security: operator auth hardening', () => {
    it('never throws on a malformed operator config; it denies instead', () => {
        // Malformed ENABLED configs must deny, never throw: the check
        // runs on the request path, where an exception would turn an
        // authentication decision into a 500.
        for (const config of [
            { enabled: true },
            { enabled: true, token: 'short' },
            { enabled: true, token: 42 }
        ]) {
            expect(() => verifyOperatorToken('a'.repeat(40), config)).not.toThrow();
            expect(verifyOperatorToken('a'.repeat(40), config)).toBe(false);
            expect(() => isOperatorAuthorized({ headers: {} }, config)).not.toThrow();
            expect(isOperatorAuthorized({ headers: {} }, config)).toBe(false);
        }
        // Absent or disabled configs are a different, documented case:
        // verifyToken has nothing valid to check (false), while the
        // bearer gate is open by design when disabled (true).
        for (const config of [null, undefined, 'enabled', { enabled: false }]) {
            expect(() => verifyOperatorToken('a'.repeat(40), config)).not.toThrow();
            expect(verifyOperatorToken('a'.repeat(40), config)).toBe(false);
            expect(() => isOperatorAuthorized({ headers: {} }, config)).not.toThrow();
            expect(isOperatorAuthorized({ headers: {} }, config)).toBe(true);
        }
        // A well-formed config still verifies, and the bearer path works.
        expect(verifyOperatorToken(OPERATOR_TOKEN, { enabled: true, token: OPERATOR_TOKEN })).toBe(true);
        expect(isOperatorAuthorized(
            { headers: { authorization: `Bearer ${OPERATOR_TOKEN}` } },
            { enabled: true, token: OPERATOR_TOKEN }
        )).toBe(true);
        expect(isOperatorAuthorized(
            { headers: { authorization: 'Bearer wrong' } },
            { enabled: true, token: OPERATOR_TOKEN }
        )).toBe(false);
    });

    it('issues a session cookie with HttpOnly, SameSite=Strict, Path and Max-Age, never the token', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { operatorAuth: { enabled: true, token: OPERATOR_TOKEN } });
        const login = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: OPERATOR_TOKEN })
        });
        expect(login.status).toBe(200);
        const setCookie = login.headers.getSetCookie().join('; ');
        expect(setCookie).toContain('HttpOnly');
        expect(setCookie).toContain('SameSite=Strict');
        expect(setCookie).toContain('Path=/');
        expect(setCookie).toContain('Max-Age=1800');
        expect(setCookie).not.toContain(OPERATOR_TOKEN);
        expect(setCookie).not.toContain('Secure');
    });

    it('never records the token or session id in the audit file sink', async () => {
        const root = await createRoot();
        const auditPath = join(root, '..', 'audit.log');
        const auditLogger = createAuditLogger({ filePath: auditPath });
        const origin = await startServer(root, {
            operatorAuth: { enabled: true, token: OPERATOR_TOKEN },
            auditLogger
        });
        const wrongToken = 'wrong-token-value-0123456789abcdef';
        const failed = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: wrongToken })
        });
        expect(failed.status).toBe(401);
        const succeeded = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: OPERATOR_TOKEN })
        });
        expect(succeeded.status).toBe(200);
        const sessionId = succeeded.headers.getSetCookie().join('; ').split(';')[0].split('=')[1];
        expect(sessionId).toMatch(/^[A-Za-z0-9_-]{43}$/u);

        const auditText = await readFile(auditPath, 'utf8');
        const events = auditText.trim().split('\n').map((line) => JSON.parse(line));
        expect(events.map((event) => event.event)).toEqual(
            expect.arrayContaining(['auth.login.failure', 'auth.login.success'])
        );
        for (const event of events) {
            expect(JSON.stringify(event)).not.toContain(wrongToken);
            expect(JSON.stringify(event)).not.toContain(OPERATOR_TOKEN);
            expect(JSON.stringify(event)).not.toContain(sessionId);
        }
    });
});

describe('security: backup integrity', () => {
    it('rejects a tampered managed backup at the HTTP restore gate and leaves source data intact', async () => {
        const root = await createRoot();
        const storageRoot = await mkdtemp(join(tmpdir(), 'pfo-security-tamper-'));
        temporaryDirectories.push(storageRoot);
        const backupDirectory = join(storageRoot, 'managed-backups');
        const restoreRoot = join(storageRoot, 'restores');
        const workspace = BacktestDatasetWorkspace.open({
            env: {
                PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
                PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts')
            },
            repositoryRoot: process.cwd()
        });
        let restoredWorkspace = null;
        try {
            await workspace.importCsv(Buffer.from(TAMPER_CSV, 'utf8'), TAMPER_METADATA);
            const origin = await startServer(root, {
                backtestWorkspace: workspace,
                backtestBackupDirectory: backupDirectory,
                restoreBacktestBackup: async (backupId) => {
                    const generation = randomUUID();
                    const catalogPath = join(restoreRoot, generation, 'catalog', 'catalog.sqlite');
                    const artifactDirectory = join(restoreRoot, generation, 'artifacts');
                    const candidate = await BacktestDatasetWorkspace.restoreBackup(join(backupDirectory, backupId), {
                        env: { PFO_BACKTEST_CATALOG_PATH: catalogPath, PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory },
                        repositoryRoot: process.cwd()
                    });
                    try {
                        const integrity = await candidate.checkIntegrity();
                        if (!integrity.ok) throw new Error('Restored candidate failed its final integrity check.');
                    } finally { candidate.close(); }
                    return { backupId, catalogPath, artifactDirectory, verified: true };
                }
            });
            const created = await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST' });
            expect(created.status).toBe(201);
            const backup = (await created.json()).backup;
            const backupPath = join(backupDirectory, backup.id);
            const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8'));
            expect(manifest.catalogSha256).toMatch(/^[0-9a-f]{64}$/u);

            // Tamper with the backed-up catalog bytes: the stored
            // catalog checksum must no longer match the manifest.
            const catalogBytes = await readFile(join(backupPath, 'catalog.sqlite'));
            const tampered = Buffer.from(catalogBytes);
            tampered[100] = tampered[100] ^ 0xff;
            await writeFile(join(backupPath, 'catalog.sqlite'), tampered);

            const restore = await fetch(`${origin}/api/v1/backtesting/restore`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backupId: backup.id })
            });
            expect(restore.status).toBe(400);
            expect((await restore.json()).error).toContain('Backup validation');
            expect(workspace.listDatasets()).toMatchObject([{ id: TAMPER_METADATA.id, version: 1 }]);
        } finally {
            restoredWorkspace?.close();
            workspace.close();
        }
    }, 30000);

    it('refuses a verified online backup when the family-wealth record it carries is unreadable', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'sec-backup-family.sqlite');
        const origin = await startServer(root, { databasePath });
        const payload = validWorkspacePayload();
        const record = validFamilyWealthRecord();
        expect((await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        })).status).toBe(200);
        expect((await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record, expectedUpdatedAt: null })
        })).status).toBe(200);

        const good = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(good.status).toBe(201);
        const goodBackup = await good.json();
        const backupDirectory = goodBackup.directory;
        const before = await readdir(backupDirectory);

        // Corrupt the family-wealth row out from under the running
        // server: the next backup must fail verification instead of
        // handing the operator a backup with an unreadable registry.
        const direct = new DatabaseSync(databasePath);
        try {
            direct.exec("UPDATE family_wealth_record SET payload_json = 'not json' WHERE singleton = 1");
        } finally {
            direct.close();
        }
        const refused = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(refused.status).toBe(500);
        expect((await refused.json()).error).toContain('verified online SQLite backup could not be created');
        expect(await readdir(backupDirectory)).toEqual(before);

        // Repair the row and the backup succeeds again, carrying a
        // readable family-wealth record.
        const repair = new DatabaseSync(databasePath);
        try {
            repair.prepare('UPDATE family_wealth_record SET payload_json = ? WHERE singleton = 1')
                .run(JSON.stringify(record));
        } finally {
            repair.close();
        }
        const repaired = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(repaired.status).toBe(201);
        const repairedBackup = await repaired.json();
        const copied = new DatabaseSync(repairedBackup.path);
        try {
            const row = copied.prepare('SELECT payload_json FROM family_wealth_record WHERE singleton = 1').get();
            const stored = JSON.parse(row.payload_json);
            expect(stored.format).toBe('pfo-family-wealth-record-v1');
            expect(stored.recordId).toBe('family-wealth-sec-1');
        } finally {
            copied.close();
        }
    }, 30000);
});

describe('security: Mission 9, K — CSP, origin checks, version guard, audit events', () => {
    it('serves a CSP without unsafe-inline styles and pins the three report style hashes', async () => {
        const root = await createRoot();
        const origin = await startServer(root);
        const response = await fetch(`${origin}/`);
        expect(response.status).toBe(200);
        const csp = response.headers.get('content-security-policy');
        expect(csp).toBe(CONTENT_SECURITY_POLICY);
        expect(csp).not.toContain("'unsafe-inline'");
        for (const hash of Object.values(DASHBOARD_STYLE_HASHES)) {
            expect(csp).toContain(`'sha256-${hash}'`);
        }
        // The live page carries no inline style attributes at all: the
        // two report-preview iframes use a CSS class and the allocation
        // bar styles through the CSSOM (element.style.*), which the
        // CSP style-src directive does not govern.
        const [html, app] = await Promise.all([
            readFile(new URL('../../apps/dashboard/index.html', import.meta.url), 'utf8'),
            readFile(new URL('../../apps/dashboard/app.js', import.meta.url), 'utf8')
        ]);
        expect(html).not.toContain('style="');
        expect(app).not.toContain('style="');
    });

    it('pins each report style hash to the rendered report output', async () => {
        // The hashes are recomputed from the rendered <style> content,
        // so any edit to the report CSS fails this test until the CSP
        // hash in serve.mjs is updated to match. The fixtures are the
        // minimal valid inputs each renderer accepts.
        const drawdown = renderInvestmentDrawdownReportHtml({
            analysis: {
                status: 'unavailable', maximumDrawdown: null, points: [], completeness: [], currency: 'INR',
                startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-31T00:00:00.000Z',
                recordedAtCutoff: '2026-01-31T00:00:00.000Z', scope: 'portfolio',
                coverageStartAt: null, coverageEndAt: null, reason: 'No data',
                observationCount: 0, flowBoundaryCount: 0
            },
            scope: 'portfolio', currency: 'INR', startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2026-01-31T00:00:00.000Z', recordedAtCutoff: '2026-01-31T00:00:00.000Z',
            generatedAt: '2026-02-01T00:00:00.000Z'
        });
        const period = {
            label: 'P1', status: 'unavailable', reason: 'No data',
            startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-15T00:00:00.000Z',
            calendarId: 'cal-1', calendarVersion: 1, observationCount: 0, flowBoundaryCount: 0,
            overlapsPrevious: false, periodReturn: null, maximumDrawdown: null,
            coverageStartAt: null, coverageEndAt: null, peakAt: null, troughAt: null,
            recoveryAt: null, recovered: null
        };
        const comparison = renderInvestmentPeriodComparisonHtml({
            comparison: {
                status: 'partially-unavailable', scope: 'portfolio', currency: 'INR',
                methodology: 'TWR_CHAIN_LINKED_FLOW_ADJUSTED_V1',
                recordedAtCutoff: '2026-01-31T00:00:00.000Z',
                periods: [period, { ...period, label: 'P2', startAt: '2026-01-16T00:00:00.000Z', endAt: '2026-01-31T00:00:00.000Z' }]
            },
            generatedAt: '2026-02-01T00:00:00.000Z'
        });
        const financial = renderFinancialReportHtml({
            records: [], currency: 'INR', generatedAt: new Date('2026-02-01T00:00:00.000Z')
        });
        const styleHash = (html) => {
            const match = /<style>([\s\S]*?)<\/style>/.exec(html);
            expect(match).not.toBeNull();
            return createHash('sha256').update(match[1], 'utf8').digest('base64');
        };
        expect(styleHash(drawdown)).toBe(DASHBOARD_STYLE_HASHES.investmentDrawdownReport);
        expect(styleHash(comparison)).toBe(DASHBOARD_STYLE_HASHES.investmentPeriodComparison);
        expect(styleHash(financial)).toBe(DASHBOARD_STYLE_HASHES.financialReport);
    });

    it('rejects mutating requests whose sec-fetch-site is not same-origin, and keeps GET rules unchanged', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'sec-k-origin.sqlite') });
        const payload = validWorkspacePayload();
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/workspace`)).json();

        // Re-read the snapshot before each PUT: a successful save
        // advances updatedAt, and a stale expectedUpdatedAt is a 409.
        const put = async (headers) => {
            const current = await (await fetch(`${origin}/api/v1/workspace`)).json();
            return fetch(`${origin}/api/v1/workspace`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ payload, expectedUpdatedAt: current.updatedAt })
            });
        };

        // The dashboard itself is always same-origin: a mutating
        // request from the live page carries sec-fetch-site:
        // same-origin and still saves.
        const sameOrigin = await put({ 'sec-fetch-site': 'same-origin' });
        expect(sameOrigin.status).toBe(200);

        // A present sec-fetch-site that is anything else fails closed
        // for mutations: same-site names a different loopback origin
        // (another local app), cross-site is a cross-site browser
        // request, and an unknown value is not a same-origin fetch.
        for (const fetchSite of ['same-site', 'cross-site', 'none', 'bogus']) {
            const rejected = await put({ 'sec-fetch-site': fetchSite });
            expect(rejected.status).toBe(403);
            expect((await rejected.json()).error).toContain('only from this local dashboard origin');
            const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
            expect(after.payload).toEqual(committed.payload);
        }

        // Absent: a non-browser API caller (curl, scripts, the HTTP
        // journey) sends neither sec-fetch-site nor Origin and must
        // keep working; it is governed by the loopback binding plus
        // the operator gate, not by this header.
        const absent = await put({});
        expect(absent.status).toBe(200);

        // GET rules unchanged: a same-site read is allowed and a
        // cross-site read is rejected, exactly as before.
        const getSameSite = await fetch(`${origin}/api/v1/workspace`, {
            headers: { 'sec-fetch-site': 'same-site' }
        });
        expect(getSameSite.status).toBe(200);
        const getCrossSite = await fetch(`${origin}/api/v1/workspace`, {
            headers: { 'sec-fetch-site': 'cross-site' }
        });
        expect(getCrossSite.status).toBe(403);
    });

    it('rejects a same-site login POST while a same-origin login still succeeds', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { operatorAuth: { enabled: true, token: OPERATOR_TOKEN } });
        const login = (headers) => fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ token: OPERATOR_TOKEN })
        });
        const sameSite = await login({ 'sec-fetch-site': 'same-site' });
        expect(sameSite.status).toBe(403);
        expect(sameSite.headers.getSetCookie()).toHaveLength(0);
        const good = await login({ 'sec-fetch-site': 'same-origin' });
        expect(good.status).toBe(200);
        expect(good.headers.getSetCookie().join(' ')).toContain('HttpOnly');
    });

    it('rejects newer (v17) and older (v15) workspace PUTs with 400 and leaves the committed snapshot untouched', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'sec-k-version.sqlite') });
        const payload = validWorkspacePayload();
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/workspace`)).json();
        const putVersion = (schemaVersion) => fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: { ...payload, schemaVersion }, expectedUpdatedAt: committed.updatedAt })
        });
        const newer = await putVersion(17);
        expect(newer.status).toBe(400);
        const older = await putVersion(15);
        expect(older.status).toBe(400);
        const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(after).toEqual(committed);
        // The v16 control still saves.
        const control = await putVersion(16);
        expect(control.status).toBe(200);
    });

    it('defines the Mission 9 audit events and records them identifier-only and append-only', async () => {
        expect(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_CREATE).toBe('ledger.corporate-action.create');
        expect(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_TRANSITION).toBe('ledger.corporate-action.transition');
        expect(AUDIT_EVENTS.WORKSPACE_RESTORE).toBe('workspace.restore');
        const root = await createRoot();
        const auditPath = join(root, '..', 'audit-k.log');
        const auditLogger = createAuditLogger({ filePath: auditPath });
        auditLogger.record(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_CREATE, {
            recordId: 'ca-1', eventId: 'evt-1', action: 'create', status: 'valid',
            updatedAt: '2026-12-06T00:00:00.000Z'
        });
        auditLogger.record(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_TRANSITION, {
            recordId: 'ca-1', eventId: 'evt-1', action: 'validate', status: 'valid',
            updatedAt: '2026-12-06T00:01:00.000Z'
        });
        auditLogger.record(AUDIT_EVENTS.WORKSPACE_RESTORE, {
            schemaVersion: 16, recordCount: 12, updatedAt: '2026-12-06T00:02:00.000Z',
            preRestoreBackup: 'workspace-backup-2026-12-06.sqlite'
        });
        const firstLines = (await readFile(auditPath, 'utf8')).trim().split('\n');
        expect(firstLines).toHaveLength(3);
        const events = firstLines.map((line) => JSON.parse(line));
        expect(events.map((event) => event.event)).toEqual([
            'ledger.corporate-action.create', 'ledger.corporate-action.transition', 'workspace.restore'
        ]);
        // Identifier-only: each line carries exactly the documented
        // identifier fields (plus ts/event) and no payload, body or
        // token material.
        expect(Object.keys(events[0]).sort()).toEqual(
            ['action', 'event', 'eventId', 'recordId', 'status', 'ts', 'updatedAt']
        );
        expect(Object.keys(events[2]).sort()).toEqual(
            ['event', 'preRestoreBackup', 'recordCount', 'schemaVersion', 'ts', 'updatedAt']
        );
        // Append-only: a fourth record leaves the first three lines
        // byte-identical.
        auditLogger.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'invalid token' });
        const later = (await readFile(auditPath, 'utf8')).trim().split('\n');
        expect(later).toHaveLength(4);
        expect(later.slice(0, 3)).toEqual(firstLines);
    });

    it('records one audit event per failed login, so credential probing is observable (no lockout by design)', async () => {
        const root = await createRoot();
        const auditPath = join(root, '..', 'audit-k-login.log');
        const auditLogger = createAuditLogger({ filePath: auditPath });
        const origin = await startServer(root, {
            operatorAuth: { enabled: true, token: OPERATOR_TOKEN },
            auditLogger
        });
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const failed = await fetch(`${origin}/api/v1/auth/login`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: `wrong-token-${attempt}-0123456789abcdef` })
            });
            expect(failed.status).toBe(401);
        }
        const auditText = await readFile(auditPath, 'utf8');
        const failures = auditText.trim().split('\n').map((line) => JSON.parse(line))
            .filter((event) => event.event === 'auth.login.failure');
        expect(failures).toHaveLength(3);
        // A correct login still succeeds afterwards: there is no
        // lockout (IPM-08 §6A records "no lockout (and none was
        // added)" as a design decision; see SECURITY.md).
        const good = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: OPERATOR_TOKEN })
        });
        expect(good.status).toBe(200);
    });
});
