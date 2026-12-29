/* global fetch */
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { parseFamilyWealthRecord } from '../../packages/models/dist/index.js';
import { createDashboardServer } from './serve.mjs';
import {
    WorkspaceConflictError,
    WorkspaceDatabase,
    deriveFamilyWealthRecord,
} from './workspace-database.mjs';

const directories = [];
const databases = [];
const servers = [];

async function createDatabase() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-restore-atomicity-'));
    directories.push(directory);
    const path = join(directory, 'workspace.sqlite');
    const database = new WorkspaceDatabase(path);
    databases.push(database);
    return { database, path, directory };
}

async function startServer(databasePath) {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-restore-atomicity-http-'));
    directories.push(directory);
    const root = join(directory, 'public');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    const server = createDashboardServer(root, { databasePath });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
}

afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
    for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function payload(overrides = {}) {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
        records: [{ id: 'r1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
        goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
        familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
        familyAccounts: [{
            id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
            type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        }],
        familyManualHoldings: [],
        familyLiabilities: [{ memberId: 'm1', institutionId: 'i1', description: 'Home loan', amountMinorUnits: 5000000, basis: 'verified' }],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
        investmentCorporateActions: [],
        accountLinks: [{
            id: '11111111-1111-4111-8111-111111111111',
            familyAccountId: 'fam-1', investmentAccountId: 'account-1',
            linkedAt: '2026-12-06T11:30:00.000Z', linkedBy: 'operator', status: 'linked',
            history: [{ at: '2026-12-06T11:30:00.000Z', by: 'operator', action: 'linked' }],
        }],
        ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        ...overrides,
    };
}

function familyRecordFor(database, candidate) {
    const existing = database.getFamilyWealth();
    return parseFamilyWealthRecord(JSON.stringify(
        deriveFamilyWealthRecord(candidate, existing?.record ?? null)));
}

describe('restore atomicity (wave B)', () => {
    it('refuses an incomplete family record before writing anything', async () => {
        const { database } = await createDatabase();
        // Previously this committed all three records and only threw
        // while building the result after COMMIT, misreporting a
        // landed restore as failed.
        expect(() => database.restoreWorkspace(
            payload(), { format: 'pfo-family-wealth-record-v1', version: 1 }, null,
        )).toThrow(/missing its members collection; nothing was written/);
        expect(database.getWorkspace()).toBeNull();
        expect(database.getFamilyWealth()).toBeNull();
        expect(database.getAccountLinks()).toBeNull();
        expect(database.getStatus()).toMatchObject({
            hasWorkspace: false, updatedAt: null,
            familyWealthUpdatedAt: null, accountLinksUpdatedAt: null,
        });
    });

    it('refuses a family record that diverges from the payload registry, preserving prior state', async () => {
        const { database } = await createDatabase();
        const candidate = payload();
        const restored = database.restoreWorkspace(candidate, familyRecordFor(database, candidate), null);
        const before = {
            workspace: database.getWorkspace(),
            family: database.getFamilyWealth(),
            links: database.getAccountLinks(),
        };
        const divergent = familyRecordFor(database, candidate);
        divergent.members = [{ id: 'other', name: 'Other', relationship: 'self' }];
        expect(() => database.restoreWorkspace(candidate, divergent, restored.updatedAt))
            .toThrow(/diverge from the workspace backup registry/);
        expect(database.getWorkspace()).toEqual(before.workspace);
        expect(database.getFamilyWealth()).toEqual(before.family);
        expect(database.getAccountLinks()).toEqual(before.links);
    });

    it('announces side-record tokens and enforces them inside the restore transaction', async () => {
        const { database } = await createDatabase();
        const candidate = payload();
        const restored = database.restoreWorkspace(candidate, familyRecordFor(database, candidate), null, {
            familyWealthUpdatedAt: null, accountLinksUpdatedAt: null,
        });
        expect(restored.familyWealthUpdatedAt).toBe(restored.updatedAt);
        expect(restored.accountLinksUpdatedAt).toBe(restored.updatedAt);
        expect(database.getStatus()).toMatchObject({
            updatedAt: restored.updatedAt,
            familyWealthUpdatedAt: restored.updatedAt,
            accountLinksUpdatedAt: restored.updatedAt,
        });

        // A family-wealth save after the caller read status advances
        // only the side token; restoring with the stale side token
        // must conflict instead of silently overwriting that save.
        const family = database.getFamilyWealth();
        const advanced = database.saveFamilyWealth(family.record, family.updatedAt);
        expect(advanced.updatedAt > restored.updatedAt).toBe(true);
        const before = database.getWorkspace();
        expect(() => database.restoreWorkspace(candidate, familyRecordFor(database, candidate), restored.updatedAt, {
            familyWealthUpdatedAt: restored.updatedAt,
            accountLinksUpdatedAt: restored.updatedAt,
        })).toThrow(WorkspaceConflictError);
        expect(database.getWorkspace()).toEqual(before);
        expect(database.getFamilyWealth().updatedAt).toBe(advanced.updatedAt);

        // The account-links token is enforced the same way.
        const links = database.getAccountLinks();
        const linksAdvanced = database.saveAccountLinks(links.accountLinks, links.updatedAt);
        expect(() => database.restoreWorkspace(candidate, familyRecordFor(database, candidate), restored.updatedAt, {
            familyWealthUpdatedAt: advanced.updatedAt,
            accountLinksUpdatedAt: restored.updatedAt,
        })).toThrow(/account-links record changed/);
        expect(database.getAccountLinks().updatedAt).toBe(linksAdvanced.updatedAt);

        // With every current token the restore lands and the
        // announced token strictly advances past all three records.
        const again = database.restoreWorkspace(candidate, familyRecordFor(database, candidate), restored.updatedAt, {
            familyWealthUpdatedAt: advanced.updatedAt,
            accountLinksUpdatedAt: linksAdvanced.updatedAt,
        });
        expect(again.updatedAt > linksAdvanced.updatedAt).toBe(true);
        expect(database.getStatus().familyWealthUpdatedAt).toBe(again.updatedAt);
    });

    it('rejects malformed side-record tokens before writing', async () => {
        const { database } = await createDatabase();
        const candidate = payload();
        expect(() => database.restoreWorkspace(candidate, familyRecordFor(database, candidate), null, {
            familyWealthUpdatedAt: 'not-a-timestamp',
        })).toThrow(/Expected family-wealth record version/);
        expect(database.getWorkspace()).toBeNull();
    });

    it('HTTP restore: stale side token creates no pre-restore backup; validated-form family derivation lands', async () => {
        const { path } = await createDatabase();
        const origin = await startServer(path);
        const post = (body) => fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });

        const status0 = await (await fetch(`${origin}/api/v1/database/status`)).json();
        expect(status0).toMatchObject({ updatedAt: null, familyWealthUpdatedAt: null, accountLinksUpdatedAt: null });

        // A member field validation strips must not make the family
        // derivation refuse a candidate the validator accepted: the
        // record is derived from the validated payload form.
        const candidate = payload({
            familyMembers: [{ id: 'm1', name: ' Self ', relationship: 'self', nickname: 'stripped' }],
        });
        const restore = await post({
            payload: candidate, expectedUpdatedAt: null,
            expectedFamilyWealthUpdatedAt: null, expectedAccountLinksUpdatedAt: null,
        });
        expect(restore.status).toBe(200);
        const restored = await restore.json();
        expect(restored.familyWealthUpdatedAt).toBe(restored.updatedAt);
        const family = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(family.record.members).toEqual([{ id: 'm1', name: 'Self', relationship: 'self' }]);
        const workspace = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(workspace.payload.familyMembers).toEqual(family.record.members);

        // Stale side token: 409 before the pre-restore backup, so no
        // backup file is created for a restore that cannot land. The
        // only entry is the side-store pre-restore bundle from the
        // first (landed) restore above (A01-C06-03); no SQLite
        // pre-restore backup exists yet.
        const stale = await post({
            payload: candidate, expectedUpdatedAt: restored.updatedAt,
            expectedFamilyWealthUpdatedAt: null, expectedAccountLinksUpdatedAt: restored.updatedAt,
        });
        expect(stale.status).toBe(409);
        expect((await stale.json()).error).toMatch(/family-wealth record changed/);
        expect(await readdir(path + '.backups')).toEqual([
            expect.stringMatching(/^side-stores-/),
        ]);

        // Malformed side token is a 400, not a silent ignore.
        const malformed = await post({
            payload: candidate, expectedUpdatedAt: restored.updatedAt,
            expectedAccountLinksUpdatedAt: 42,
        });
        expect(malformed.status).toBe(400);

        // Correct tokens land, with the verified pre-restore backup.
        const again = await post({
            payload: candidate, expectedUpdatedAt: restored.updatedAt,
            expectedFamilyWealthUpdatedAt: restored.updatedAt,
            expectedAccountLinksUpdatedAt: restored.updatedAt,
        });
        expect(again.status).toBe(200);
        const againBody = await again.json();
        expect(againBody.preRestoreBackup).toMatch(/^pfo-os-sqlite-.*\.sqlite$/);
        expect(againBody.updatedAt > restored.updatedAt).toBe(true);
    });
});
