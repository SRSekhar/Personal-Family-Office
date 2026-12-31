import { execFileSync } from 'node:child_process';
import { URL } from 'node:url';
import { assertPrivateFilePermissions } from '../tests/private-file-permissions.mjs';
import { DatabaseSync } from 'node:sqlite';
import { constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { join, win32 } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKSPACE_PAYLOAD_MAX_BYTES, WORKSPACE_PAYLOAD_WARNING_PERCENT, payloadCapacity, WorkspaceConflictError, WorkspaceDatabase, WorkspaceValidationError, resolveDatabasePath } from './workspace-database.mjs';

const directories = [];
const databases = [];
async function createDatabase() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-test-'));
    directories.push(directory);
    const database = new WorkspaceDatabase(join(directory, 'workspace.sqlite'));
    databases.push(database);
    return database;
}
function payload(overrides = {}) {
    const schemaVersion = overrides.schemaVersion ?? 16;
    return {
        schemaVersion, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
        records: [
            { id: 'record-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 125000 },
            { id: 'record-2', name: 'Home loan', category: 'Home loan', type: 'liability', value: 25000 }
        ],
        goals: [], cashFlowEntries: [{ id: 'cash-1', date: '2026-10-01', type: 'income', category: 'Salary', description: 'Monthly salary', amount: 100000, recurring: true }],
        budgets: [{ month: '2026-10', category: 'Groceries', amount: 12000 }],
        historicalSnapshots: [{ date: '2026-09-30', currency: 'INR',
            records: [{ id: 'history-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 100000 }],
            totals: { assets: 100000, liabilities: 0, netWorth: 100000 } }],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [{ id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -200, currency: 'INR' }, quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z' }],
        investmentValuations: [{ instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
            asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [],
        ...(schemaVersion >= 8 ? { investmentConcentrationPolicies: [] } : {}),
        ...(schemaVersion >= 9 ? { investmentExposureClassifications: [] } : {}),
        ...(schemaVersion >= 10 ? { investmentExposurePolicies: [] } : {}),
        ...(schemaVersion >= 11 ? { investmentDrawdownSnapshots: [] } : {}),
        ...(schemaVersion >= 12 ? { investmentDrawdownCalendars: [] } : {}),
        ...(schemaVersion >= 13 ? { investmentStatementEvidence: [] } : {}),
        ...(schemaVersion >= 14 ? { familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [] } : {}),
        ...(schemaVersion >= 15 ? { ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] } : {}),
        // Mission 9 v16 (S1): the five new collections. Scaffolding carries
        // them as arrays only; per-record validators land with C1/D1/E.
        ...(schemaVersion >= 16 ? { investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] } : {}),
        ...overrides
    };
}
afterEach(async () => {
    for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('SQLite workspace persistence schema v16', () => {
    it('persists all twenty-eight collections atomically and preserves IDs and valuation provenance after reopen', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-reopen-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const first = new WorkspaceDatabase(path); databases.push(first);
        const saved = first.saveWorkspace(payload());
        expect(saved).toMatchObject({ database: 'SQLite', configured: true, hasWorkspace: true, schemaVersion: 16,
            recordCount: 2, goalCount: 0, cashFlowTransactionCount: 1, budgetCount: 1, historicalSnapshotCount: 1,
            investmentAccountCount: 1, investmentInstrumentCount: 1, investmentTransactionCount: 1, investmentValuationCount: 1, investmentCashAccountCount: 0, investmentCashMovementCount: 0,
            investmentCashTransferCount: 0, investmentCashStatementCount: 0, investmentAllocationPolicyCount: 0, investmentConcentrationPolicyCount: 0, investmentExposureClassificationCount: 0, investmentExposurePolicyCount: 0, investmentDrawdownSnapshotCount: 0, investmentDrawdownCalendarCount: 0, investmentStatementEvidenceCount: 0,
            familyMemberCount: 0, familyInstitutionCount: 0, familyAccountCount: 0, familyManualHoldingCount: 0, familyLiabilityCount: 0,
            ledgerImportTemplateCount: 0, ledgerPendingReviewItemCount: 0, ledgerReconciliationHistoryEntryCount: 0 });
        first.close(); databases.splice(databases.indexOf(first), 1);
        const reopened = new WorkspaceDatabase(path); databases.push(reopened);
        expect(reopened.getWorkspace().payload).toEqual(payload());
        expect(reopened.getWorkspace().payload.investmentTransactions[0].id).toBe('transaction-1');
        expect(reopened.getWorkspace().payload.investmentValuations[0].sourceName).toBe('User-entered');
        expect(reopened.getStatus().updatedAt).toBe(saved.updatedAt);
    });
    it('preserves goal planning fields (priority, monthly contribution, growth rate, owner) after reopen', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-goal-planning-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const plannedGoal = {
            id: 'goal-1', name: 'House deposit', targetAmount: 240000, currentAmount: 100000,
            targetDate: '2027-12-01', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
            priority: 'high', monthlyContributionPaise: 10000, annualContributionGrowthRate: 0.1, ownerMemberId: 'member-1'
        };
        const savedPayload = payload({ goals: [plannedGoal] });
        const first = new WorkspaceDatabase(path); databases.push(first);
        const saved = first.saveWorkspace(savedPayload);
        expect(saved.goalCount).toBe(1);
        first.close(); databases.splice(databases.indexOf(first), 1);
        const reopened = new WorkspaceDatabase(path); databases.push(reopened);
        expect(reopened.getWorkspace().payload.goals).toEqual([plannedGoal]);
    });
    it('migrates an existing v4 SQLite snapshot without losing legacy collections or stable IDs', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v4-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 4 });
        delete legacy.investmentAccounts; delete legacy.investmentInstruments;
        delete legacy.investmentTransactions; delete legacy.investmentValuations;
        delete legacy.investmentCashAccounts; delete legacy.investmentCashMovements; delete legacy.investmentCashTransfers; delete legacy.investmentCashStatements; delete legacy.investmentAllocationPolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 4),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 4, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-10-28T12:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        const result = migrated.getWorkspace();
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-10-28T12:00:00.000Z' });
        expect(result.payload.records.map((item) => item.id)).toEqual(['record-1', 'record-2']);
        expect(result.payload.cashFlowEntries).toEqual(legacy.cashFlowEntries);
        expect(result.payload.historicalSnapshots).toEqual(legacy.historicalSnapshots);
        expect(result.payload.investmentAccounts).toEqual([]);
        expect(result.payload.investmentTransactions).toEqual([]);
        const backupFiles = readdirSync(directory).filter((name) => name.includes('.pre-v5-') && name.endsWith('.json'));
        expect(backupFiles).toHaveLength(1);
        const recovery = JSON.parse(readFileSync(join(directory, backupFiles[0]), 'utf8'));
        expect(recovery).toMatchObject({ schemaVersion: 4, currency: 'INR', exportedAt: legacy.exportedAt });
        expect(recovery.records.map((item) => item.id)).toEqual(['record-1', 'record-2']);
        expect(recovery.cashFlowEntries).toEqual(legacy.cashFlowEntries);
        expect(recovery.historicalSnapshots).toEqual(legacy.historicalSnapshots);
        expect(recovery).not.toHaveProperty('investmentAccounts');
        if (process.platform !== 'win32') expect(statSync(join(directory, backupFiles[0])).mode & 0o777).toBe(0o600);
    });
    it('leaves a v4 database untouched when migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v4-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 4, currency: 'USD' });
        delete invalidLegacy.investmentAccounts; delete invalidLegacy.investmentInstruments;
        delete invalidLegacy.investmentTransactions; delete invalidLegacy.investmentValuations;
        delete invalidLegacy.investmentCashAccounts; delete invalidLegacy.investmentCashMovements; delete invalidLegacy.investmentCashTransfers; delete invalidLegacy.investmentCashStatements;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 4),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 4, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 4/i);
        expect(row).toMatchObject({ schema_version: 4, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v5-'))).toHaveLength(0);
    });

    it('migrates a v5 SQLite workspace through v6 to v7 with exact recovery backups and no inferred cash', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v5-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 5 });
        delete legacy.investmentCashAccounts; delete legacy.investmentCashMovements;
        delete legacy.investmentCashTransfers; delete legacy.investmentCashStatements; delete legacy.investmentAllocationPolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 5),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 5, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-10-28T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentTransactions).toEqual(legacy.investmentTransactions);
        expect(saved.investmentValuations).toEqual(legacy.investmentValuations);
        expect(saved.investmentCashAccounts).toEqual([]);
        expect(saved.investmentCashMovements).toEqual([]);
        expect(saved.investmentCashTransfers).toEqual([]);
        expect(saved.investmentCashStatements).toEqual([]);
        expect(saved.allocationPoliciesMigratedFromV6).toBe(true);
        expect(saved.investmentConcentrationPolicies).toEqual([]);
        expect(saved.investmentExposureClassifications).toEqual([]);
        expect(saved.exposureClassificationsMigratedFromV8).toBe(true);
        expect(saved.investmentExposurePolicies).toEqual([]);
        expect(saved.exposurePoliciesMigratedFromV9).toBe(true);
        expect(saved.investmentDrawdownSnapshots).toEqual([]);
        expect(saved.investmentExposurePolicies).toEqual([]);
        expect(saved.exposurePoliciesMigratedFromV9).toBe(true);
        expect(saved.concentrationPoliciesMigratedFromV7).toBe(true);

        const backupFiles = readdirSync(directory).filter((name) => name.includes('.pre-v6-') && name.endsWith('.json'));
        expect(backupFiles).toHaveLength(1);
        const recovery = JSON.parse(readFileSync(join(directory, backupFiles[0]), 'utf8'));
        expect(recovery).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backupFiles[0])).mode & 0o777).toBe(0o600);
    });

    it('leaves a v5 database untouched when v6 validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v5-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 5, currency: 'USD' });
        delete invalidLegacy.investmentCashAccounts; delete invalidLegacy.investmentCashMovements;
        delete invalidLegacy.investmentCashTransfers; delete invalidLegacy.investmentCashStatements;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 5),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 5, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 5/i);
        expect(row).toMatchObject({ schema_version: 5, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v6-'))).toHaveLength(0);
    });

    it('migrates a v6 SQLite workspace to v7 with an exact v6 recovery backup and empty policy collection', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v6-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 6 });
        delete legacy.investmentAllocationPolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 6),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 6, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-10-28T12:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-10-28T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentAllocationPolicies).toEqual([]);
        expect(saved.allocationPoliciesMigratedFromV6).toBe(true);
        expect(saved.investmentTransactions).toEqual(legacy.investmentTransactions);
        const backupFiles = readdirSync(directory).filter((name) => name.includes('.pre-v7-') && name.endsWith('.json'));
        expect(backupFiles).toHaveLength(1);
        const recovery = JSON.parse(readFileSync(join(directory, backupFiles[0]), 'utf8'));
        expect(recovery).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backupFiles[0])).mode & 0o777).toBe(0o600);
    });
    it('leaves a v6 database untouched when schema-v7 migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v6-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 6, currency: 'USD' });
        delete invalidLegacy.investmentAllocationPolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 6),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 6, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-10-28T12:00:00.000Z');
        raw.close();
        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 6/i);
        expect(row).toMatchObject({ schema_version: 6, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v7-'))).toHaveLength(0);
    });

    it('migrates a v7 workspace to v8 with a verified recovery artifact and no inferred concentration limits', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v7-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({
            schemaVersion: 7,
            investmentAllocationPolicies: [{
                id: 'allocation-existing-v1', policySetId: 'existing-allocation', version: 1, name: 'Existing allocation',
                currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-01T00:00:00.000Z', targets: [{ key: 'MutualFund', weightPercent: 100 }]
            }]
        });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 7),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 7, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-10-28T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentAllocationPolicies).toEqual(legacy.investmentAllocationPolicies);
        expect(saved.investmentConcentrationPolicies).toEqual([]);
        expect(saved.concentrationPoliciesMigratedFromV7).toBe(true);

        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v8-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
    });

    it('leaves a v7 database untouched when concentration-policy migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v7-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 7, currency: 'USD' });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 7),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 7, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 7/i);
        expect(row).toMatchObject({ schema_version: 7, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v8-'))).toHaveLength(0);
    });

    it('migrates a v8 workspace through schema v16 while preserving the v9 recovery artifact', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v8-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 8, investmentConcentrationPolicies: [{
            id: 'concentration-v1', policySetId: 'existing-limits', version: 1, name: 'Existing limits',
            currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
            recordedAt: '2026-01-01T00:00:00.000Z', rules: [{ key: 'MutualFund', maxWeightPercent: 70, operator: '>' }]
        }] });
        delete legacy.investmentExposureClassifications;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 8),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 8, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-10-28T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentConcentrationPolicies).toEqual(legacy.investmentConcentrationPolicies);
        expect(saved.investmentExposureClassifications).toEqual([]);
        expect(saved.exposureClassificationsMigratedFromV8).toBe(true);
        expect(saved.investmentExposurePolicies).toEqual([]);
        expect(saved.exposurePoliciesMigratedFromV9).toBe(true);

        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v9-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
    });

    it('leaves a v8 database untouched when exposure-classification migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v8-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 8, currency: 'USD' });
        delete invalidLegacy.investmentExposureClassifications;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 8),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 8, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-10-28T12:00:00.000Z');
        raw.close();

        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 8/i);
        expect(row).toMatchObject({ schema_version: 8, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v9-'))).toHaveLength(0);
    });

    it('migrates a v9 workspace to v10 with a verified recovery artifact and no inferred policies', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v9-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 9, investmentExposureClassifications: [{
            id: 'sector-v1', instrumentId: 'instrument-1', dimensionId: 'sector', dimensionName: 'Sector',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            sourceType: 'manual', sourceName: 'User-entered',
            allocations: [{ groupId: 'technology', groupName: 'Technology', weightPercent: 100 }]
        }] });
        delete legacy.investmentExposurePolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 9),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 9, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-01T12:00:00.000Z');
        raw.close();

        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-01T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentExposureClassifications).toEqual(legacy.investmentExposureClassifications);
        expect(saved.investmentExposurePolicies).toEqual([]);
        expect(saved.exposurePoliciesMigratedFromV9).toBe(true);

        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v10-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        const recovery = JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'));
        expect(recovery).toMatchObject({ schemaVersion: 9, investmentExposureClassifications: legacy.investmentExposureClassifications });
        expect(recovery).not.toHaveProperty('investmentExposurePolicies');
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
    });

    it('leaves a v9 database untouched when exposure-policy migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v9-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 9, currency: 'USD' });
        delete invalidLegacy.investmentExposurePolicies;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 9),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 9, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-11-01T12:00:00.000Z');
        raw.close();

        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 9/i);
        expect(row).toMatchObject({ schema_version: 9, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v10-'))).toHaveLength(0);
    });

    it('rejects stale database versions without replacing a newer committed snapshot', async () => {
        const database = await createDatabase();
        const first = database.saveWorkspace(payload(), null);
        const second = database.saveWorkspace(payload({ records: [{ id: 'record-new', name: 'Updated savings', category: 'Cash & deposits', type: 'asset', value: 200000 }] }), first.updatedAt);
        expect(() => database.saveWorkspace(payload(), first.updatedAt)).toThrow(WorkspaceConflictError);
        expect(database.getWorkspace().payload.records[0].id).toBe('record-new');
        expect(database.getStatus().updatedAt).toBe(second.updatedAt);
    });
    it('reports healthy integrity without changing its snapshot', async () => {
        const database = await createDatabase(); const saved = database.saveWorkspace(payload());
        expect(database.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        expect(database.getWorkspace().payload).toEqual(payload());
        expect(database.getStatus().updatedAt).toBe(saved.updatedAt);
    });
    it('migrates a v10 workspace through schema v16 with exact recovery artifacts at every step', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v10-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 10 });
        delete legacy.investmentDrawdownSnapshots;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 10),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 10, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-13T12:00:00.000Z');
        raw.close();

        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-13T12:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved.schemaVersion).toBe(16);
        expect(saved.investmentDrawdownSnapshots).toEqual([]);
        expect(saved.investmentExposurePolicies).toEqual(legacy.investmentExposurePolicies);
        expect(saved.familyMembers).toEqual([]);
        expect(saved.familyInstitutions).toEqual([]);
        expect(saved.familyAccounts).toEqual([]);
        expect(saved.familyManualHoldings).toEqual([]);
        expect(saved.familyLiabilities).toEqual([]);
        const preV11 = readdirSync(directory).filter((name) => name.includes('.pre-v11-') && name.endsWith('.json'));
        const preV12 = readdirSync(directory).filter((name) => name.includes('.pre-v12-') && name.endsWith('.json'));
        const preV13 = readdirSync(directory).filter((name) => name.includes('.pre-v13-') && name.endsWith('.json'));
        const preV14 = readdirSync(directory).filter((name) => name.includes('.pre-v14-') && name.endsWith('.json'));
        expect(preV11).toHaveLength(1);
        expect(preV12).toHaveLength(1);
        expect(preV13).toHaveLength(1);
        expect(preV14).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, preV11[0]), 'utf8'))).toEqual(legacy);
        expect(JSON.parse(readFileSync(join(directory, preV12[0]), 'utf8'))).toMatchObject({
            schemaVersion: 11, investmentDrawdownSnapshots: []
        });
        expect(JSON.parse(readFileSync(join(directory, preV13[0]), 'utf8'))).toMatchObject({
            schemaVersion: 12, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: []
        });
        expect(JSON.parse(readFileSync(join(directory, preV14[0]), 'utf8'))).toMatchObject({
            schemaVersion: 13, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: []
        });
        const preV15 = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(preV15).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, preV15[0]), 'utf8'))).toMatchObject({
            schemaVersion: 14, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: []
        });
        expect(JSON.parse(readFileSync(join(directory, preV15[0]), 'utf8'))).not.toHaveProperty('ledgerImportTemplates');
        expect(saved.ledgerImportTemplates).toEqual([]);
        expect(saved.ledgerPendingReviewQueue).toEqual([]);
        expect(saved.ledgerReconciliationHistory).toEqual([]);
        // Mission 9 v16: the chain continues through v16, adding the five
        // new collections empty and leaving a v15 recovery artifact.
        expect(saved.investmentCorporateActions).toEqual([]);
        expect(saved.accountLinks).toEqual([]);
        expect(saved.ledgerCorrectionProposals).toEqual([]);
        expect(saved.ledgerReconciliationFindings).toEqual([]);
        expect(saved.investmentLedgerImportOutcomes).toEqual([]);
        const preV16 = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(preV16).toHaveLength(1);
        const preV16Payload = JSON.parse(readFileSync(join(directory, preV16[0]), 'utf8'));
        expect(preV16Payload).toMatchObject({
            schemaVersion: 15, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: []
        });
        expect(preV16Payload).not.toHaveProperty('investmentCorporateActions');
        if (process.platform !== 'win32') {
            for (const name of [preV11[0], preV12[0], preV13[0], preV14[0], preV15[0], preV16[0]]) {
                expect(statSync(join(directory, name)).mode & 0o777).toBe(0o600);
            }
        }
    });

    it('migrates a v11 workspace through v12 and v13 to v16 with protected recovery artifacts and empty new collections', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v11-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 11 });
        delete legacy.investmentDrawdownCalendars;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 11),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 11, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-14T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-14T10:00:00.000Z' });
        expect(migrated.getWorkspace().payload).toMatchObject({ schemaVersion: 16, investmentDrawdownCalendars: [], investmentDrawdownSnapshots: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        const preV12 = readdirSync(directory).filter((name) => name.includes('.pre-v12-') && name.endsWith('.json'));
        const preV13 = readdirSync(directory).filter((name) => name.includes('.pre-v13-') && name.endsWith('.json'));
        const preV14 = readdirSync(directory).filter((name) => name.includes('.pre-v14-') && name.endsWith('.json'));
        expect(preV12).toHaveLength(1);
        expect(preV13).toHaveLength(1);
        expect(preV14).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, preV12[0]), 'utf8'))).toEqual(legacy);
        expect(JSON.parse(readFileSync(join(directory, preV13[0]), 'utf8'))).toMatchObject({
            schemaVersion: 12, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: []
        });
        expect(JSON.parse(readFileSync(join(directory, preV14[0]), 'utf8'))).toMatchObject({
            schemaVersion: 13, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: []
        });
        const preV15 = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(preV15).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, preV15[0]), 'utf8'))).toMatchObject({
            schemaVersion: 14, investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: []
        });
        expect(JSON.parse(readFileSync(join(directory, preV15[0]), 'utf8'))).not.toHaveProperty('ledgerImportTemplates');
        const preV16v11 = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(preV16v11).toHaveLength(1);
        const preV16PayloadV11 = JSON.parse(readFileSync(join(directory, preV16v11[0]), 'utf8'));
        expect(preV16PayloadV11).toMatchObject({ schemaVersion: 15, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] });
        expect(preV16PayloadV11).not.toHaveProperty('investmentCorporateActions');
        if (process.platform !== 'win32') {
            for (const name of [preV12[0], preV13[0], preV14[0], preV15[0], preV16v11[0]]) {
                expect(statSync(join(directory, name)).mode & 0o777).toBe(0o600);
            }
        }
    });
    it('migrates a v12 workspace to v16 with protected recovery artifacts and empty statement evidence and family registry', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v12-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 12 });
        delete legacy.investmentStatementEvidence;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 12),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 12, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-15T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-15T10:00:00.000Z' });
        expect(migrated.getWorkspace().payload).toMatchObject({ schemaVersion: 16, investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v13-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
        const v14Backups = readdirSync(directory).filter((name) => name.includes('.pre-v14-') && name.endsWith('.json'));
        expect(v14Backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, v14Backups[0]), 'utf8'))).toMatchObject({
            schemaVersion: 13, investmentStatementEvidence: []
        });
        if (process.platform !== 'win32') expect(statSync(join(directory, v14Backups[0])).mode & 0o777).toBe(0o600);
        const v15Backups = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(v15Backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, v15Backups[0]), 'utf8'))).toMatchObject({
            schemaVersion: 14, investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: []
        });
        expect(JSON.parse(readFileSync(join(directory, v15Backups[0]), 'utf8'))).not.toHaveProperty('ledgerImportTemplates');
        if (process.platform !== 'win32') expect(statSync(join(directory, v15Backups[0])).mode & 0o777).toBe(0o600);
        const v16BackupsV12 = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(v16BackupsV12).toHaveLength(1);
        const preV16PayloadV12 = JSON.parse(readFileSync(join(directory, v16BackupsV12[0]), 'utf8'));
        expect(preV16PayloadV12).toMatchObject({ schemaVersion: 15, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] });
        expect(preV16PayloadV12).not.toHaveProperty('investmentCorporateActions');
        if (process.platform !== 'win32') expect(statSync(join(directory, v16BackupsV12[0])).mode & 0o777).toBe(0o600);
    });
    it('migrates a v13 workspace to v16 with a protected recovery artifact and an empty family registry', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v13-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 13 });
        delete legacy.familyMembers; delete legacy.familyInstitutions; delete legacy.familyAccounts;
        delete legacy.familyManualHoldings; delete legacy.familyLiabilities;
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 13),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 13, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-16T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-16T10:00:00.000Z' });
        expect(migrated.getWorkspace().payload).toMatchObject({ schemaVersion: 16, investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v14-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
        const v15Backups = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(v15Backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, v15Backups[0]), 'utf8'))).toMatchObject({
            schemaVersion: 14, investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: []
        });
        expect(JSON.parse(readFileSync(join(directory, v15Backups[0]), 'utf8'))).not.toHaveProperty('ledgerImportTemplates');
        if (process.platform !== 'win32') expect(statSync(join(directory, v15Backups[0])).mode & 0o777).toBe(0o600);
        const v16BackupsV13 = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(v16BackupsV13).toHaveLength(1);
        const preV16PayloadV13 = JSON.parse(readFileSync(join(directory, v16BackupsV13[0]), 'utf8'));
        expect(preV16PayloadV13).toMatchObject({ schemaVersion: 15, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] });
        expect(preV16PayloadV13).not.toHaveProperty('investmentCorporateActions');
        if (process.platform !== 'win32') expect(statSync(join(directory, v16BackupsV13[0])).mode & 0o777).toBe(0o600);
    });
    it('migrates a v14 workspace to v16 with a protected recovery artifact, empty ledger collections and all pre-existing collections unchanged', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v14-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 14, familyMembers: [{ id: 'member-1', name: 'Self' }] });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 14),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 14, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-12-01T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-12-01T10:00:00.000Z' });
        expect(migrated.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        expect(migrated.getWorkspace().payload).toEqual({ ...legacy, schemaVersion: 16, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
        // Mission 9 v16: the v15→v16 step leaves its own recovery artifact —
        // the v15 payload exactly as the v14→v15 step committed it.
        const v16BackupsV14 = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(v16BackupsV14).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, v16BackupsV14[0]), 'utf8'))).toEqual({ ...legacy, schemaVersion: 15, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] });
        if (process.platform !== 'win32') expect(statSync(join(directory, v16BackupsV14[0])).mode & 0o777).toBe(0o600);
    });
    it('starts empty and reports schema v16', async () => {
        const database = await createDatabase();
        expect(database.getWorkspace()).toBeNull();
        expect(database.getStatus()).toMatchObject({ database: 'SQLite', configured: true, hasWorkspace: false, schemaVersion: 16, currency: 'INR', updatedAt: null });
    });
    it('rejects incomplete, wrong-currency, duplicate-ID and invalid financial snapshots', async () => {
        const database = await createDatabase();
        expect(() => database.saveWorkspace({ schemaVersion: 9, currency: 'INR' })).toThrow(WorkspaceValidationError);
        expect(() => database.saveWorkspace(payload({ currency: 'USD' }))).toThrow(/currency must be INR/i);
        expect(() => database.saveWorkspace(payload({ records: [
            { id: 'same', name: 'Savings', category: 'Cash', type: 'asset', value: 10 },
            { id: 'same', name: 'Other', category: 'Other', type: 'asset', value: 20 }
        ] }))).toThrow(/unique, non-empty identifiers/i);
        expect(() => database.saveWorkspace(payload({ investmentTransactions: [{ id: 'bad', accountId: 'missing', instrumentId: 'missing', type: 'Purchase',
            cashAmount: { amount: -2, currency: 'INR' }, quantity: 1, unitPrice: { amount: 2, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z' }] }))).toThrow(/unknown account/i);
        expect(database.getWorkspace()).toBeNull();
    });
    it('rolls back a failed SQLite update and retains the previous committed snapshot', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-write-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const database = new WorkspaceDatabase(path); databases.push(database);
        const firstPayload = payload();
        const saved = database.saveWorkspace(firstPayload, null);

        const triggerConnection = new DatabaseSync(path);
        triggerConnection.exec(`CREATE TRIGGER reject_workspace_snapshot_update
            BEFORE UPDATE ON workspace_snapshot
            BEGIN
                SELECT RAISE(ABORT, 'simulated SQLite write failure');
            END;`);
        triggerConnection.close();

        const changedPayload = payload({
            records: [{ id: 'record-revised', name: 'Revised savings', category: 'Cash & deposits', type: 'asset', value: 999 }]
        });
        expect(() => database.saveWorkspace(changedPayload, saved.updatedAt)).toThrow(/simulated SQLite write failure/i);
        expect(database.getWorkspace()).toEqual({ payload: firstPayload, updatedAt: saved.updatedAt });
        expect(database.getStatus().updatedAt).toBe(saved.updatedAt);
    });
    it('preserves the previous committed snapshot when a later write is invalid', async () => {
        const database = await createDatabase(); database.saveWorkspace(payload());
        expect(() => database.saveWorkspace(payload({ investmentValuations: [{ instrumentId: 'missing', price: { amount: 2, currency: 'INR' },
            asOf: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z', sourceType: 'manual', sourceName: 'User' }] }))).toThrow();
        expect(database.getWorkspace().payload).toEqual(payload());
    });
    it('restricts database and sidecar permissions on POSIX systems', async () => {
        if (process.platform === 'win32') return;
        const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-permissions-')); directories.push(directory);
        const path = join(directory, 'private.sqlite'); const database = new WorkspaceDatabase(path); databases.push(database);
        database.saveWorkspace(payload());
        expect(statSync(path).mode & 0o777).toBe(0o600);
        for (const suffix of ['-wal', '-shm', '-journal']) if (existsSync(path + suffix)) expect(statSync(path + suffix).mode & 0o777).toBe(0o600);
    });
    it('resolves explicit paths and keeps defaults outside the repository', () => {
        expect(resolveDatabasePath({ PFO_DATABASE_PATH: './private-data/pfo.sqlite' }, '/home/test', 'linux')).toBe(join(process.cwd(), 'private-data', 'pfo.sqlite'));
        expect(resolveDatabasePath({}, '/home/test', 'linux')).toBe('/home/test/.local/share/PFO-OS/pfo-os.sqlite');
        expect(resolveDatabasePath({ LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local' }, 'C:\\Users\\test', 'win32'))
            .toBe(win32.join('C:\\Users\\test\\AppData\\Local', 'PFO-OS', 'pfo-os.sqlite'));
    });
    it('creates and restores a verified online SQLite backup across all 33 collections with stable IDs', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-recovery-drill-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const original = payload({
            goals: [{
                id: 'goal-recovery-1', name: 'Emergency reserve', targetAmount: 500000, currentAmount: 125000,
                targetDate: '2027-12-31', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z'
            }],
            investmentCashAccounts: [
                { id: 'cash-recovery-1', investmentAccountId: 'account-1', name: 'Primary cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                { id: 'cash-recovery-2', investmentAccountId: 'account-1', name: 'Secondary cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' }
            ],
            investmentCashMovements: [
                { id: 'cash-opening-1', cashAccountId: 'cash-recovery-1', type: 'OpeningBalance',
                    amount: { amount: 1000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                    recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'statement' },
                { id: 'cash-opening-2', cashAccountId: 'cash-recovery-2', type: 'OpeningBalance',
                    amount: { amount: 250, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                    recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'statement' }
            ],
            investmentCashTransfers: [{
                id: 'cash-transfer-recovery-1', sourceCashAccountId: 'cash-recovery-1', destinationCashAccountId: 'cash-recovery-2',
                amount: { amount: 100, currency: 'INR' }, effectiveAt: '2026-10-02T00:00:00.000Z',
                recordedAt: '2026-10-02T00:00:00.000Z'
            }],
            investmentAllocationPolicies: [{
                id: 'allocation-policy-recovery-1', policySetId: 'recovery-policy', version: 1, name: 'Recovery allocation',
                currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
                recordedAt: '2026-10-01T00:00:00.000Z', targets: [{ key: 'MutualFund', weightPercent: 100 }]
            }],
            investmentConcentrationPolicies: [{
                id: 'concentration-policy-recovery-1', policySetId: 'recovery-concentration', version: 1, name: 'Recovery concentration',
                currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
                recordedAt: '2026-10-01T00:00:00.000Z',
                rules: [{ key: 'MutualFund', maxWeightPercent: 65, operator: '>' }]
            }],
            investmentCashStatements: [
                { id: 'cash-statement-1', cashAccountId: 'cash-recovery-1', closingBalance: { amount: 900, currency: 'INR' },
                    periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T00:00:00.000Z',
                    statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-10-31T00:00:00.000Z', sourceName: 'Primary statement' },
                { id: 'cash-statement-2', cashAccountId: 'cash-recovery-2', closingBalance: { amount: 350, currency: 'INR' },
                    periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T00:00:00.000Z',
                    statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-10-31T00:00:00.000Z', sourceName: 'Secondary statement' }
            ],
            investmentStatementEvidence: [{
                id: 'statement-evidence-recovery-1', kind: 'transactions', accountId: 'account-1', currency: 'INR',
                periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T23:59:59.000Z',
                statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-11-01T00:00:00.000Z',
                sourceName: 'Broker statement', statementReference: 'broker-oct-2026',
                rows: [{ sourceRowId: 'broker-line-1', effectiveAt: '2026-10-01T00:00:00.000Z',
                    instrumentId: 'instrument-1', type: 'Purchase', cashAmount: { amount: -200, currency: 'INR' },
                    quantity: 2, unitPrice: { amount: 100, currency: 'INR' } }]
            }]
        });
        const first = new WorkspaceDatabase(path); databases.push(first);
        const committed = first.saveWorkspace(original, null);
        const backup = await first.createOnlineBackup();
        expect(backup).toMatchObject({
            filename: expect.stringMatching(/^pfo-os-sqlite-.*\.sqlite$/), directory: path + '.backups',
            path: expect.stringContaining('.backups'), bytes: expect.any(Number), updatedAt: committed.updatedAt,
            schemaVersion: 16, collectionCounts: {
                records: 2, goals: 1, cashFlowEntries: 1, budgets: 1, historicalSnapshots: 1,
                investmentAccounts: 1, investmentInstruments: 1, investmentTransactions: 1, investmentValuations: 1,
                investmentCashAccounts: 2, investmentCashMovements: 2, investmentCashTransfers: 1, investmentCashStatements: 2, investmentAllocationPolicies: 1, investmentConcentrationPolicies: 1, investmentExposureClassifications: 0, investmentExposurePolicies: 0, investmentDrawdownSnapshots: 0, investmentDrawdownCalendars: 0, investmentStatementEvidence: 1,
                familyMembers: 0, familyInstitutions: 0, familyAccounts: 0, familyManualHoldings: 0, familyLiabilities: 0,
                ledgerImportTemplates: 0, ledgerPendingReviewQueue: 0, ledgerReconciliationHistory: 0,
                investmentCorporateActions: 0, accountLinks: 0, ledgerCorrectionProposals: 0, ledgerReconciliationFindings: 0, investmentLedgerImportOutcomes: 0
            }
        });
        expect(backup.bytes).toBeGreaterThan(0);
        expect(existsSync(backup.path)).toBe(true);
        await assertPrivateFilePermissions(backup.path, true);
        if (process.platform !== 'win32') expect(statSync(backup.path).mode & 0o777).toBe(0o600);
        expect(committed).toMatchObject({
            recordCount: 2, goalCount: 1, cashFlowTransactionCount: 1, budgetCount: 1, historicalSnapshotCount: 1,
            investmentAccountCount: 1, investmentInstrumentCount: 1, investmentTransactionCount: 1, investmentValuationCount: 1,
            investmentCashAccountCount: 2, investmentCashMovementCount: 2, investmentCashTransferCount: 1, investmentCashStatementCount: 2, investmentAllocationPolicyCount: 1, investmentConcentrationPolicyCount: 1, investmentExposureClassificationCount: 0, investmentExposurePolicyCount: 0, investmentDrawdownSnapshotCount: 0, investmentDrawdownCalendarCount: 0,
            familyMemberCount: 0, familyInstitutionCount: 0, familyAccountCount: 0, familyManualHoldingCount: 0, familyLiabilityCount: 0,
            ledgerImportTemplateCount: 0, ledgerPendingReviewItemCount: 0, ledgerReconciliationHistoryEntryCount: 0,
            investmentCorporateActionCount: 0, accountLinkCount: 0, ledgerCorrectionProposalCount: 0, ledgerReconciliationFindingCount: 0, investmentLedgerImportOutcomeCount: 0
        });
        first.close(); databases.splice(databases.indexOf(first), 1);

        const restored = new WorkspaceDatabase(backup.path); databases.push(restored);
        const recovered = restored.getWorkspace();
        expect(recovered.updatedAt).toBe(committed.updatedAt);
        expect(restored.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        const stableIds = {
            records: recovered.payload.records.map((item) => item.id),
            goals: recovered.payload.goals.map((item) => item.id),
            cashFlowEntries: recovered.payload.cashFlowEntries.map((item) => item.id),
            budgets: recovered.payload.budgets.map((item) => item.month + ':' + item.category),
            historicalSnapshots: recovered.payload.historicalSnapshots.map((item) => item.date),
            investmentAccounts: recovered.payload.investmentAccounts.map((item) => item.id),
            investmentInstruments: recovered.payload.investmentInstruments.map((item) => item.id),
            investmentTransactions: recovered.payload.investmentTransactions.map((item) => item.id),
            investmentValuations: recovered.payload.investmentValuations.map((item) => item.instrumentId + ':' + item.asOf),
            investmentCashAccounts: recovered.payload.investmentCashAccounts.map((item) => item.id),
            investmentCashMovements: recovered.payload.investmentCashMovements.map((item) => item.id),
            investmentCashTransfers: recovered.payload.investmentCashTransfers.map((item) => item.id),
            investmentCashStatements: recovered.payload.investmentCashStatements.map((item) => item.id),
            investmentAllocationPolicies: recovered.payload.investmentAllocationPolicies.map((item) => item.id),
            investmentConcentrationPolicies: recovered.payload.investmentConcentrationPolicies.map((item) => item.id),
            investmentExposureClassifications: recovered.payload.investmentExposureClassifications.map((item) => item.id),
            investmentDrawdownSnapshots: recovered.payload.investmentDrawdownSnapshots.map((item) => item.id),
            investmentDrawdownCalendars: recovered.payload.investmentDrawdownCalendars.map((item) => item.id),
            investmentStatementEvidence: recovered.payload.investmentStatementEvidence.map((item) => item.id),
            familyMembers: recovered.payload.familyMembers.map((item) => item.id),
            familyInstitutions: recovered.payload.familyInstitutions.map((item) => item.id),
            familyAccounts: recovered.payload.familyAccounts.map((item) => item.id),
            familyManualHoldings: recovered.payload.familyManualHoldings.map((item) => item.id),
            familyLiabilities: recovered.payload.familyLiabilities.map((item) => item.description),
            ledgerImportTemplates: recovered.payload.ledgerImportTemplates.map((item) => item.templateId),
            ledgerPendingReviewQueue: recovered.payload.ledgerPendingReviewQueue.map((item) => item.itemId),
            ledgerReconciliationHistory: recovered.payload.ledgerReconciliationHistory.map((item) => item.entryId)
        };
        expect(stableIds).toEqual({
            records: ['record-1', 'record-2'], goals: ['goal-recovery-1'], cashFlowEntries: ['cash-1'],
            budgets: ['2026-10:Groceries'], historicalSnapshots: ['2026-09-30'],
            investmentAccounts: ['account-1'], investmentInstruments: ['instrument-1'],
            investmentTransactions: ['transaction-1'], investmentValuations: ['instrument-1:2026-10-03T00:00:00.000Z'],
            investmentCashAccounts: ['cash-recovery-1', 'cash-recovery-2'],
            investmentCashMovements: ['cash-opening-1', 'cash-opening-2'],
            investmentCashTransfers: ['cash-transfer-recovery-1'],
            investmentCashStatements: ['cash-statement-1', 'cash-statement-2'],
            investmentAllocationPolicies: ['allocation-policy-recovery-1'],
            investmentConcentrationPolicies: ['concentration-policy-recovery-1'], investmentExposureClassifications: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: ['statement-evidence-recovery-1'],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: []
        });
        expect(recovered.payload.investmentCashTransfers[0].amount).toEqual({ amount: 100, currency: 'INR' });
        expect(recovered.payload.investmentValuations[0].sourceName).toBe('User-entered');
    });
    it('reports every workspace collection in online-backup counts, derived from the payload itself', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-backup-counts-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const database = new WorkspaceDatabase(path); databases.push(database);
        database.saveWorkspace(payload());
        const backup = await database.createOnlineBackup();
        const saved = database.getWorkspace().payload;
        // The authoritative collection list is the validated payload's own
        // array-valued keys — not a hardcoded number — so adding or dropping
        // a collection breaks this test instead of drifting silently.
        const expectedCollections = Object.keys(saved).filter((key) => Array.isArray(saved[key])).sort();
        expect(Object.keys(backup.collectionCounts).sort()).toEqual(expectedCollections);
        for (const collection of expectedCollections) {
            expect(backup.collectionCounts[collection]).toBe(saved[collection].length);
        }
        // The schema-v16 workspace carries 33 collections; keep the literal
        // visible so a schema change must update it consciously.
        expect(expectedCollections).toHaveLength(33);
    });
    it('backs up and restores one valid record in every one of the 33 collections', async () => {
        // Regression: the 33-collection backup test above asserts counts for
        // all 28 keys, but the family, exposure-policy, drawdown and ledger
        // collections were all empty there — a validator silently dropping a
        // populated collection would not have been caught. This test puts one
        // valid record in every collection and proves the whole payload
        // survives a backup round-trip byte-for-byte (up to save-time
        // normalization, which is identity for these fixtures).
        const directory = await mkdtemp(join(tmpdir(), 'pfo-sqlite-all-collections-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const original = payload({
            goals: [{
                id: 'goal-recovery-1', name: 'Emergency reserve', targetAmount: 500000, currentAmount: 125000,
                targetDate: '2027-12-31', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z'
            }],
            investmentCashAccounts: [
                { id: 'cash-recovery-1', investmentAccountId: 'account-1', name: 'Primary cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                { id: 'cash-recovery-2', investmentAccountId: 'account-1', name: 'Secondary cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' }
            ],
            investmentCashMovements: [
                { id: 'cash-opening-1', cashAccountId: 'cash-recovery-1', type: 'OpeningBalance',
                    amount: { amount: 1000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                    recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'statement' },
                { id: 'cash-opening-2', cashAccountId: 'cash-recovery-2', type: 'OpeningBalance',
                    amount: { amount: 250, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                    recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'statement' }
            ],
            investmentCashTransfers: [{
                id: 'cash-transfer-recovery-1', sourceCashAccountId: 'cash-recovery-1', destinationCashAccountId: 'cash-recovery-2',
                amount: { amount: 100, currency: 'INR' }, effectiveAt: '2026-10-02T00:00:00.000Z',
                recordedAt: '2026-10-02T00:00:00.000Z'
            }],
            investmentAllocationPolicies: [{
                id: 'allocation-policy-recovery-1', policySetId: 'recovery-policy', version: 1, name: 'Recovery allocation',
                currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
                recordedAt: '2026-10-01T00:00:00.000Z', targets: [{ key: 'MutualFund', weightPercent: 100 }]
            }],
            investmentConcentrationPolicies: [{
                id: 'concentration-policy-recovery-1', policySetId: 'recovery-concentration', version: 1, name: 'Recovery concentration',
                currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01',
                recordedAt: '2026-10-01T00:00:00.000Z',
                rules: [{ key: 'MutualFund', maxWeightPercent: 65, operator: '>' }]
            }],
            investmentCashStatements: [
                { id: 'cash-statement-1', cashAccountId: 'cash-recovery-1', closingBalance: { amount: 900, currency: 'INR' },
                    periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T00:00:00.000Z',
                    statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-10-31T00:00:00.000Z', sourceName: 'Primary statement' },
                { id: 'cash-statement-2', cashAccountId: 'cash-recovery-2', closingBalance: { amount: 350, currency: 'INR' },
                    periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T00:00:00.000Z',
                    statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-10-31T00:00:00.000Z', sourceName: 'Secondary statement' }
            ],
            investmentStatementEvidence: [{
                id: 'statement-evidence-recovery-1', kind: 'transactions', accountId: 'account-1', currency: 'INR',
                periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T23:59:59.000Z',
                statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-11-01T00:00:00.000Z',
                sourceName: 'Broker statement', statementReference: 'broker-oct-2026',
                rows: [{ sourceRowId: 'broker-line-1', effectiveAt: '2026-10-01T00:00:00.000Z',
                    instrumentId: 'instrument-1', type: 'Purchase', cashAmount: { amount: -200, currency: 'INR' },
                    quantity: 2, unitPrice: { amount: 100, currency: 'INR' } }]
            }],
            investmentExposureClassifications: [{
                id: 'sector-v1', instrumentId: 'instrument-1', dimensionId: 'sector', dimensionName: 'Sector',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
                sourceType: 'manual', sourceName: 'User-entered',
                allocations: [{ groupId: 'technology', groupName: 'Technology', weightPercent: 60 },
                    { groupId: 'healthcare', groupName: 'Healthcare', weightPercent: 40 }]
            }],
            investmentExposurePolicies: [{
                id: 'policy-v1', policySetId: 'sector-limits', version: 1, name: 'Sector exposure limits',
                currency: 'INR', scope: 'portfolio', dimensionId: 'sector', dimensionName: 'Sector',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
                rules: [{ groupId: 'technology', maxWeightPercent: 35, operator: '>' },
                    { groupId: 'healthcare', maxWeightPercent: 25, operator: '>=' }]
            }],
            investmentDrawdownSnapshots: [{
                id: 'snapshot-1', scope: 'portfolio', currency: 'INR', kind: 'DailyClose',
                effectiveAt: '2026-01-05T16:00:00.000Z', recordedAt: '2026-01-05T17:00:00.000Z',
                sourceType: 'manual', sourceName: 'Manual capture', complete: true,
                components: [
                    { id: 'position-component-1', type: 'position', accountId: 'account-1', instrumentId: 'instrument-1',
                        quantity: 1.5, unitPrice: { amount: 100, currency: 'INR' }, value: { amount: 150, currency: 'INR' },
                        valuedAt: '2026-01-05T16:00:00.000Z', sourceType: 'manual', sourceName: 'Manual valuation' },
                    { id: 'cash-component-1', type: 'cash', cashAccountId: 'cash-recovery-1',
                        value: { amount: 1360, currency: 'INR' }, valuedAt: '2026-01-05T16:00:00.000Z',
                        sourceType: 'manual', sourceName: 'Bank balance' }
                ],
                totalValue: { amount: 1510, currency: 'INR' }
            }],
            investmentDrawdownCalendars: [{
                id: 'calendar-1', calendarSetId: 'portfolio-inr-2026', version: 1,
                scope: 'portfolio', currency: 'INR',
                startAt: '2026-11-02T00:00:00.000Z', endAt: '2026-11-04T23:59:59.999Z',
                recordedAt: '2026-11-05T10:00:00.000Z',
                expectedDailyCloseAt: [
                    '2026-11-02T15:30:00.000Z',
                    '2026-11-03T15:30:00.000Z',
                    '2026-11-04T15:30:00.000Z'
                ]
            }],
            familyMembers: [{ id: 'member-1', name: 'Self' }],
            familyInstitutions: [{ id: 'institution-1', name: 'Example Bank', kind: 'bank' }],
            familyAccounts: [{ id: 'family-account-1', name: 'Self brokerage', memberId: 'member-1',
                institutionId: 'institution-1', type: 'Brokerage', currency: 'INR',
                ownershipBasis: 'actual', fractionalSharesAllowed: false }],
            familyManualHoldings: [{ id: 'manual-holding-1', memberId: 'member-1', accountId: 'family-account-1',
                assetClass: 'Equity', description: 'Unlisted shares', valueMinorUnits: 500000,
                ownershipBasis: 'actual', valuationBasis: 'manual-estimate', valuationSource: 'User estimate',
                asOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-10-31T00:00:00.000Z' }],
            familyLiabilities: [{ memberId: 'member-1', accountId: 'family-account-1', institutionId: 'institution-1',
                description: 'Personal loan', amountMinorUnits: 250000, basis: 'verified' }],
            ledgerImportTemplates: [{
                templateId: 'template-1', name: 'Synthetic Broker', providerId: 'synthetic-broker',
                providerName: 'Synthetic Broker',
                mapping: { accountId: 'account-1', currency: 'INR', dateColumn: 'TradeDate',
                    dateFormat: 'dd-mmm-yyyy', instrumentColumn: 'Symbol', externalReferenceColumn: 'OrderId',
                    sideColumn: 'Side', quantityColumn: 'Qty', unitPriceColumn: 'Price', amountColumn: 'Amount' },
                createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
                updatedAt: '2026-12-01T04:00:00.000Z'
            }],
            ledgerPendingReviewQueue: [{
                itemId: 'review-0001',
                candidate: { id: 'tx-review-0001', accountId: 'account-1', instrumentId: 'instrument-1',
                    type: 'Purchase', quantity: 10, unitPricePaise: 10000,
                    cashAmountPaise: -100000, currency: 'INR',
                    date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z',
                    externalReference: 'EXT-tx-review-0001' },
                sourceName: 'Synthetic broker statement', sourceRowIndex: 0, templateId: 'template-1',
                importBatchId: 'batch-1', status: 'pending',
                createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
                history: [{ at: '2026-12-01T04:00:00.000Z', by: 'operator-1', action: 'created' }]
            }],
            ledgerReconciliationHistory: [{
                entryId: 'history-1', reportKind: 'income', asOf: '2026-01-31T00:00:00.000Z',
                generatedAt: '2026-02-01T00:00:00.000Z', sourceName: 'Synthetic broker statement',
                status: 'reconciled', transactionCount: 5, findingCount: 0, mismatchCount: 0,
                unmatchedCount: 0, ambiguousCount: 0, reportDigest: '0123456789abcdef'.repeat(4)
            }],
            // Mission 9 v16 records. The corporate-action record is a
            // real S2 stored record (split, factor 2, caller-assumption
            // evidence, confirmed); the link is a real S3 record; the
            // three ledger collections carry real append-only log /
            // outcome-report records — all five are validated per record
            // by validateBackupPayload, so placeholder shapes are
            // rejected on the SQLite save path too.
            investmentCorporateActions: [{
                id: 'ca-1', eventId: 'event-ca-1', instrumentId: 'instrument-1', type: 'split',
                effectiveAt: '2026-01-10T00:00:00.000Z', availableAt: '2026-01-09T00:00:00.000Z',
                recordedAt: '2026-01-09T00:00:00.000Z', sourceKind: 'user-supplied',
                sourceEvidenceId: 'scaffolding-fixture-split', factor: 2,
                validationStatus: 'valid', evidenceKind: 'caller-assumption',
                history: [
                    { action: 'created', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
                    { action: 'confirmed', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
                ],
            }],
            accountLinks: [{
                id: '11111111-1111-4111-8111-111111111111', familyAccountId: 'family-account-1', investmentAccountId: 'account-1',
                linkedAt: '2026-12-06T00:00:00.000Z', linkedBy: 'operator-1', status: 'linked',
                history: [{ at: '2026-12-06T00:00:00.000Z', by: 'operator-1', action: 'linked' }]
            }],
            ledgerCorrectionProposals: [{
                schemaVersion: 1, sourceName: 'PFO correction proposals',
                createdAt: '2026-12-12T00:00:00.000Z', proposalCount: 0, proposedCount: 0,
                approvedCount: 0, appliedCount: 0, rejectedCount: 0, withdrawnCount: 0,
                proposals: []
            }],
            ledgerReconciliationFindings: [{
                schemaVersion: 1, sourceName: 'PFO reconciliation findings',
                createdAt: '2026-12-12T00:00:00.000Z', totalChecks: 0, reconciledChecks: 0,
                checksWithFindings: 0, totalFindings: 0, totalMismatches: 0,
                totalUnmatched: 0, totalAmbiguous: 0, entries: []
            }],
            investmentLedgerImportOutcomes: [{
                schemaVersion: 1, format: 'json', sourceName: 'broker-statement.json',
                parsedAt: '2026-12-12T00:00:00.000Z', committedAt: '2026-12-12T00:01:00.000Z',
                candidateCount: 0, rows: [], committedCount: 0, committedWithReviewCount: 0,
                skippedInvalidCount: 0, skippedDuplicateCount: 0, skippedSuspectedCount: 0,
                alreadyCommittedCount: 0, sessionChecksum: 'a1b2c3d4'
            }]
        });
        const expectedCounts = {
            records: 2, goals: 1, cashFlowEntries: 1, budgets: 1, historicalSnapshots: 1,
            investmentAccounts: 1, investmentInstruments: 1, investmentTransactions: 1, investmentValuations: 1,
            investmentCashAccounts: 2, investmentCashMovements: 2, investmentCashTransfers: 1, investmentCashStatements: 2,
            investmentAllocationPolicies: 1, investmentConcentrationPolicies: 1,
            investmentExposureClassifications: 1, investmentExposurePolicies: 1,
            investmentDrawdownSnapshots: 1, investmentDrawdownCalendars: 1, investmentStatementEvidence: 1,
            familyMembers: 1, familyInstitutions: 1, familyAccounts: 1, familyManualHoldings: 1, familyLiabilities: 1,
            ledgerImportTemplates: 1, ledgerPendingReviewQueue: 1, ledgerReconciliationHistory: 1,
            investmentCorporateActions: 1, accountLinks: 1, ledgerCorrectionProposals: 1, ledgerReconciliationFindings: 1, investmentLedgerImportOutcomes: 1
        };
        const first = new WorkspaceDatabase(path); databases.push(first);
        const committed = first.saveWorkspace(original, null);
        expect(committed).toMatchObject({ schemaVersion: 16,
            recordCount: 2, goalCount: 1, cashFlowTransactionCount: 1, budgetCount: 1, historicalSnapshotCount: 1,
            investmentAccountCount: 1, investmentInstrumentCount: 1, investmentTransactionCount: 1, investmentValuationCount: 1,
            investmentCashAccountCount: 2, investmentCashMovementCount: 2, investmentCashTransferCount: 1, investmentCashStatementCount: 2,
            investmentAllocationPolicyCount: 1, investmentConcentrationPolicyCount: 1,
            investmentExposureClassificationCount: 1, investmentExposurePolicyCount: 1,
            investmentDrawdownSnapshotCount: 1, investmentDrawdownCalendarCount: 1, investmentStatementEvidenceCount: 1,
            familyMemberCount: 1, familyInstitutionCount: 1, familyAccountCount: 1, familyManualHoldingCount: 1, familyLiabilityCount: 1,
            ledgerImportTemplateCount: 1, ledgerPendingReviewItemCount: 1, ledgerReconciliationHistoryEntryCount: 1,
            investmentCorporateActionCount: 1, accountLinkCount: 1, ledgerCorrectionProposalCount: 1, ledgerReconciliationFindingCount: 1, investmentLedgerImportOutcomeCount: 1 });
        const backup = await first.createOnlineBackup();
        // Exact key set AND exact counts: a dropped or renamed collection
        // must fail here, not just a wrong total.
        expect(Object.keys(backup.collectionCounts).sort()).toEqual(Object.keys(expectedCounts).sort());
        expect(backup.collectionCounts).toEqual(expectedCounts);
        const savedPayload = first.getWorkspace().payload;
        first.close(); databases.splice(databases.indexOf(first), 1);
        const restored = new WorkspaceDatabase(backup.path); databases.push(restored);
        expect(restored.getWorkspace().payload).toEqual(savedPayload);
        expect(restored.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        expect(restored.getWorkspace().payload.familyAccounts[0].id).toBe('family-account-1');
        expect(restored.getWorkspace().payload.investmentExposurePolicies[0].id).toBe('policy-v1');
        expect(restored.getWorkspace().payload.investmentDrawdownSnapshots[0].id).toBe('snapshot-1');
        expect(restored.getWorkspace().payload.ledgerImportTemplates[0].templateId).toBe('template-1');
    });
    it('migrates a v14 workspace to v16 with a protected recovery artifact and empty ledger collections', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v14-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 14 });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 14),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 14, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-17T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-11-17T10:00:00.000Z' });
        const saved = migrated.getWorkspace().payload;
        expect(saved).toMatchObject({ schemaVersion: 16, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        expect(saved.investmentTransactions).toEqual(legacy.investmentTransactions);
        expect(saved.records).toEqual(legacy.records);
        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v15-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
        const v16BackupsBackupSection = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(v16BackupsBackupSection).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, v16BackupsBackupSection[0]), 'utf8'))).toEqual({ ...legacy, schemaVersion: 15, ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [] });
        if (process.platform !== 'win32') expect(statSync(join(directory, v16BackupsBackupSection[0])).mode & 0o777).toBe(0o600);
    });
    it('persists populated ledger collections and preserves them exactly after reopen', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-ledger-collections-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const populated = payload({
            ledgerImportTemplates: [{
                templateId: 'template-1', name: 'Synthetic Broker', providerId: 'synthetic-broker',
                providerName: 'Synthetic Broker',
                mapping: { accountId: 'account-1', currency: 'INR', dateColumn: 'TradeDate',
                    dateFormat: 'dd-mmm-yyyy', instrumentColumn: 'Symbol', externalReferenceColumn: 'OrderId',
                    sideColumn: 'Side', quantityColumn: 'Qty', unitPriceColumn: 'Price', amountColumn: 'Amount' },
                createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
                updatedAt: '2026-12-01T04:00:00.000Z'
            }],
            ledgerPendingReviewQueue: [{
                itemId: 'review-0001',
                candidate: { id: 'tx-review-0001', accountId: 'account-1', instrumentId: 'instrument-1',
                    type: 'Purchase', quantity: 10, unitPricePaise: 10000,
                    cashAmountPaise: -100000, currency: 'INR',
                    date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z',
                    externalReference: 'EXT-tx-review-0001' },
                sourceName: 'Synthetic broker statement', sourceRowIndex: 0, templateId: 'template-1',
                importBatchId: 'batch-1', status: 'pending',
                createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
                history: [{ at: '2026-12-01T04:00:00.000Z', by: 'operator-1', action: 'created' }]
            }],
            ledgerReconciliationHistory: [{
                entryId: 'history-1', reportKind: 'income', asOf: '2026-01-31T00:00:00.000Z',
                generatedAt: '2026-02-01T00:00:00.000Z', sourceName: 'Synthetic broker statement',
                status: 'reconciled', transactionCount: 5, findingCount: 0, mismatchCount: 0,
                unmatchedCount: 0, ambiguousCount: 0, reportDigest: '0123456789abcdef'.repeat(4)
            }]
        });
        const first = new WorkspaceDatabase(path); databases.push(first);
        const saved = first.saveWorkspace(populated);
        expect(saved).toMatchObject({ schemaVersion: 16,
            ledgerImportTemplateCount: 1, ledgerPendingReviewItemCount: 1, ledgerReconciliationHistoryEntryCount: 1,
            investmentCorporateActionCount: 0, accountLinkCount: 0, ledgerCorrectionProposalCount: 0, ledgerReconciliationFindingCount: 0, investmentLedgerImportOutcomeCount: 0 });
        first.close(); databases.splice(databases.indexOf(first), 1);
        const reopened = new WorkspaceDatabase(path); databases.push(reopened);
        const recovered = reopened.getWorkspace().payload;
        expect(recovered.ledgerImportTemplates).toEqual(populated.ledgerImportTemplates);
        expect(recovered.ledgerPendingReviewQueue).toEqual(populated.ledgerPendingReviewQueue);
        expect(recovered.ledgerReconciliationHistory).toEqual(populated.ledgerReconciliationHistory);
        expect(reopened.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
    });
    it('rejects a v14 payload on save: the store only accepts complete schema-v16 snapshots', async () => {
        const database = await createDatabase();
        expect(() => database.saveWorkspace(payload({ schemaVersion: 14 }))).toThrow(/schema-v16/i);
        expect(database.getWorkspace()).toBeNull();
    });
    it('migrates a populated v15 workspace to v16 with the five new collections empty and all pre-existing collections unchanged', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v15-migration-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const legacy = payload({ schemaVersion: 15, familyMembers: [{ id: 'member-1', name: 'Self' }] });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 15),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 15, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-12-06T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(path); databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16, updatedAt: '2026-12-06T10:00:00.000Z' });
        expect(migrated.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        // Every one of the 28 pre-existing collections survives byte-identical;
        // only the version stamp and the five new empty collections change.
        expect(migrated.getWorkspace().payload).toEqual({ ...legacy, schemaVersion: 16, investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [] });
        const backups = readdirSync(directory).filter((name) => name.includes('.pre-v16-') && name.endsWith('.json'));
        expect(backups).toHaveLength(1);
        expect(JSON.parse(readFileSync(join(directory, backups[0]), 'utf8'))).toEqual(legacy);
        if (process.platform !== 'win32') expect(statSync(join(directory, backups[0])).mode & 0o777).toBe(0o600);
    });
    it('leaves a v15 database untouched when schema-v16 migration validation fails', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-v15-rollback-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const invalidLegacy = payload({ schemaVersion: 15, currency: 'USD' });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 15),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 15, ?, ?, ?)').run('INR', JSON.stringify(invalidLegacy), '2026-12-06T10:00:00.000Z');
        raw.close();
        expect(() => new WorkspaceDatabase(path)).toThrow(/currency/i);
        const unchanged = new DatabaseSync(path);
        const table = unchanged.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
        const row = unchanged.prepare('SELECT schema_version, currency, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(table.sql).toMatch(/schema_version = 15/i);
        expect(row).toMatchObject({ schema_version: 15, currency: 'INR', payload_json: JSON.stringify(invalidLegacy) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v16-'))).toHaveLength(0);
    });
    it('fails closed on a newer database version instead of opening it', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-newer-version-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const newer = payload({ schemaVersion: 17 });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 17),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 17, ?, ?, ?)').run('INR', JSON.stringify(newer), '2026-12-06T10:00:00.000Z');
        raw.close();
        expect(() => new WorkspaceDatabase(path)).toThrow(/newer than this build/i);
        const unchanged = new DatabaseSync(path);
        const row = unchanged.prepare('SELECT schema_version, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(row).toMatchObject({ schema_version: 17, payload_json: JSON.stringify(newer) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v'))).toHaveLength(0);
    });
    it('fails closed on a database older than schema v4 instead of opening it', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-older-version-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const older = payload({ schemaVersion: 3 });
        const raw = new DatabaseSync(path);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 3),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 3, ?, ?, ?)').run('INR', JSON.stringify(older), '2026-12-06T10:00:00.000Z');
        raw.close();
        expect(() => new WorkspaceDatabase(path)).toThrow(/older than this build supports/i);
        const unchanged = new DatabaseSync(path);
        const row = unchanged.prepare('SELECT schema_version, payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        expect(row).toMatchObject({ schema_version: 3, payload_json: JSON.stringify(older) });
        unchanged.close();
        expect(readdirSync(directory).filter((name) => name.includes('.pre-v'))).toHaveLength(0);
    });


    it('capacity warns at 80% of cap (ruling 5A)', () => {
        expect(WORKSPACE_PAYLOAD_WARNING_PERCENT).toBe(80);
        expect(payloadCapacity(0)).toMatchObject({ percent: 0, state: 'ok' });
        expect(payloadCapacity(Math.floor(WORKSPACE_PAYLOAD_MAX_BYTES * 0.799))).toMatchObject({ state: 'ok' });
        expect(payloadCapacity(Math.ceil(WORKSPACE_PAYLOAD_MAX_BYTES * 0.8))).toMatchObject({ state: 'warning' });
        expect(payloadCapacity(WORKSPACE_PAYLOAD_MAX_BYTES)).toMatchObject({ percent: 100, state: 'over-capacity' });
        expect(payloadCapacity(-5).payloadBytes).toBe(0);
        expect(payloadCapacity(Number.NaN).state).toBe('ok');
    });

    it('accepts a payload past the old 10 MiB cap and refuses past 32 MiB without truncation (ruling 8A)', async () => {
        expect(WORKSPACE_PAYLOAD_MAX_BYTES).toBe(32 * 1024 * 1024);
        const database = await createDatabase();
        const bigRecord = (id, chars) => ({ id, name: 'x'.repeat(chars), category: 'Cash', type: 'asset', value: 1 });
        // ~12 MiB of record names: beyond the old cap, within the new one.
        const large = payload({ records: Array.from({ length: 12 }, (_, i) => bigRecord(`big-${i}`, 1024 * 1024)) });
        const saved = database.saveWorkspace(large, null);
        expect(database.getWorkspace().payload.records).toHaveLength(12);
        // ~40 MiB: refused by name, previous workspace untouched.
        const oversized = payload({ records: Array.from({ length: 40 }, (_, i) => bigRecord(`huge-${i}`, 1024 * 1024)) });
        expect(() => database.saveWorkspace(oversized, saved.updatedAt)).toThrow(/32 MiB/);
        const after = database.getWorkspace();
        expect(after.updatedAt).toBe(saved.updatedAt);
        expect(after.payload.records).toHaveLength(12);
    }, 30000);

});

describe('aiProviderSelection server round-trip (integrity audit)', () => {
    it('preserves the selection through SQLite save/reopen and counts it', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-ai-selection-')); directories.push(directory);
        const path = join(directory, 'workspace.sqlite');
        const selection = { selectedProvider: 'claude', providers: { claude: { model: 'claude-sonnet', keyEnvVar: 'ANTHROPIC_API_KEY' } } };
        const first = new WorkspaceDatabase(path); databases.push(first);
        first.saveWorkspace(payload({ aiProviderSelection: selection }));
        first.close(); databases.splice(databases.indexOf(first), 1);
        const reopened = new WorkspaceDatabase(path); databases.push(reopened);
        expect(reopened.getWorkspace().payload.aiProviderSelection).toEqual({ selectedProvider: 'claude', providers: { claude: { model: 'claude-sonnet', keyEnvVar: 'ANTHROPIC_API_KEY' } } });
        expect(reopened.saveWorkspace(reopened.getWorkspace().payload, reopened.getWorkspace().updatedAt).aiSelectedProvider).toBe('claude');
    });
});

it('does not publish a backup or change committed history after a denied backup ACL', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-backup-acl-'));
    directories.push(directory);
    const path = join(directory, 'history.sqlite');
    const db = new WorkspaceDatabase(path);
    try {
        db.saveWorkspace(payload(), null);
        const before = db.getWorkspace();
        const moduleUrl = new URL('./workspace-database.mjs', import.meta.url).href;
        execFileSync(process.execPath, ['--input-type=module', '-e', `
            import cp from 'node:child_process';
            import assert from 'node:assert/strict';
            import { syncBuiltinESMExports } from 'node:module';
            import { WorkspaceDatabase } from ${JSON.stringify(moduleUrl)};
            const db = new WorkspaceDatabase(process.argv[1]);
            try {
                process.env.SystemRoot ||= '/windows';
                Object.defineProperty(process, 'platform', { value: 'win32' });
                cp.execFileSync = (name, args) => {
                    if (name.endsWith('whoami.exe')) return 'S-1-5-18';
                    assert(args[0].includes('.initializing-'));
                    throw Error('backup ACL denied');
                };
                syncBuiltinESMExports();
                await assert.rejects(db.createOnlineBackup(), /backup ACL denied/);
            } finally {
                db.close();
            }
        `, path]);
        expect(db.getWorkspace()).toEqual(before);
        const files = readdirSync(path + '.backups');
        expect(files).toHaveLength(1);
        expect(files[0]).toContain('.initializing-');
        expect(statSync(join(path + '.backups', files[0])).size).toBe(0);
    } finally {
        db.close();
    }
}, 20000);

it('reopens an independently copied online backup and refuses to replace committed history', async () => {
    const source = await createDatabase();
    source.saveWorkspace(payload(), null);
    const original = source.getWorkspace();
    const backup = await source.createOnlineBackup();
    const target = await mkdtemp(join(tmpdir(), 'pfo-restore-drill-'));
    directories.push(target);
    const path = join(target, 'restored.sqlite');
    await copyFile(backup.path, path, constants.COPYFILE_EXCL);
    const restored = new WorkspaceDatabase(path);
    databases.push(restored);
    expect(restored.getWorkspace()).toEqual(original);
    await expect(copyFile(backup.path, path, constants.COPYFILE_EXCL)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(restored.getWorkspace()).toEqual(original);
    expect(source.getWorkspace()).toEqual(original);
}, 20000);
