/* global fetch */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { canonicalJson } from './backtesting-run.mjs';
import { createDashboardServer } from './serve.mjs';
import { SIDE_STORE_DEFINITIONS } from './side-store-backup.mjs';

const directories = [];
const servers = [];

afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function checksum(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

function storeDocument(id) {
    if (id === 'paperPortfolios') {
        const payload = { version: 1, accounts: [] };
        return JSON.stringify({ ...payload, checksum: checksum(payload) });
    }
    if (id === 'researchWatchlist') {
        const payload = { version: 1, watchlist: { entries: [] } };
        return JSON.stringify({ ...payload, checksum: checksum(payload) });
    }
    const payload = { records: [] };
    return JSON.stringify({ version: 1, checksum: checksum(payload), state: payload });
}

function minimalWorkspace() {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-29T00:00:00.000Z',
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
    };
}

async function startWithSideStores() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-side-store-api-'));
    directories.push(directory);
    const root = join(directory, 'public');
    mkdirSync(root);
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    const sideStorePaths = {};
    for (const definition of SIDE_STORE_DEFINITIONS) {
        sideStorePaths[definition.id] = join(directory, definition.fileName);
        writeFileSync(sideStorePaths[definition.id], storeDocument(definition.id));
    }
    const server = createDashboardServer(root, {
        databasePath: join(directory, 'workspace.sqlite'),
        sideStorePaths,
        operatorAuth: { enabled: false },
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { directory, sideStorePaths, origin: `http://127.0.0.1:${server.address().port}` };
}

async function saveWorkspace(origin) {
    const response = await fetch(`${origin}/api/v1/workspace`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload: minimalWorkspace(), expectedUpdatedAt: null }),
    });
    expect(response.status).toBe(200);
    return response.json();
}

describe('side-store backup symmetry API (A01-C06-03)', () => {
    it('bundles all five side stores beside the online SQLite backup and lists the bundle', async () => {
        const { origin } = await startWithSideStores();
        await saveWorkspace(origin);
        const response = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(response.status).toBe(201);
        const backup = await response.json();
        expect(backup.filename).toMatch(/^pfo-os-sqlite-.*\.sqlite$/u);
        expect(backup.sideStoreBackup.id).toMatch(/^side-stores-/u);
        expect(backup.sideStoreBackup.stores).toHaveLength(5);
        expect(backup.sideStoreBackup.stores.every((store) => store.status === 'present')).toBe(true);

        const listed = await (await fetch(`${origin}/api/v1/database/side-store-backups`)).json();
        expect(listed.invalid).toEqual([]);
        expect(listed.backups.map((entry) => entry.id)).toEqual([backup.sideStoreBackup.id]);
    });

    it('names the SQLite backup and fails closed when a side store is corrupt', async () => {
        const { origin, sideStorePaths } = await startWithSideStores();
        await saveWorkspace(origin);
        writeFileSync(sideStorePaths.durableAutomation, '{"version":1,"checksum":"' + '0'.repeat(64) + '","state":{}}');
        const response = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(response.status).toBe(500);
        const body = await response.json();
        expect(body.backup.filename).toMatch(/^pfo-os-sqlite-.*\.sqlite$/u);
        expect(body.error).toContain('side stores are not covered');
        const listed = await (await fetch(`${origin}/api/v1/database/side-store-backups`)).json();
        expect(listed.backups).toEqual([]);
    });

    it('snapshots side stores before a workspace restore and discloses they are not rolled back', async () => {
        const { origin } = await startWithSideStores();
        const saved = await saveWorkspace(origin);
        const response = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: minimalWorkspace(), expectedUpdatedAt: saved.updatedAt }),
        });
        expect(response.status).toBe(200);
        const restored = await response.json();
        expect(restored.preRestoreBackup).toMatch(/^pfo-os-sqlite-.*\.sqlite$/u);
        expect(restored.sideStorePreRestoreBackup).toMatch(/^side-stores-/u);
        expect(restored.sideStoresRolledBack).toBe(false);
        const listed = await (await fetch(`${origin}/api/v1/database/side-store-backups`)).json();
        expect(listed.backups).toHaveLength(1);
        expect(listed.backups[0]).toMatchObject({ id: restored.sideStorePreRestoreBackup, kind: 'pre-restore' });
    });
});
