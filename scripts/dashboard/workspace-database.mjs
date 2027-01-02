import { prepareDatabase, protectNewFile } from '../security/private-file.mjs';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, posix, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateBackupPayload } from '../../apps/dashboard/backup.js';

const SCHEMA_VERSION = 16;
const CURRENCY = 'INR';
/**
 * Owner ruling 8A (2026-12-19): workspace payload cap raised from
 * 10 MiB to 32 MiB with benchmark guardrails, instead of normalising
 * collections into tables. Evidence (scripts/ops/benchmark-workspace.mjs,
 * synthetic): 10,000 records + 20,000 transactions = 6.59 MiB payload,
 * save ~0.9-2.9 s / read ~0.6-1.8 s / online backup ~1.2-3.4 s across
 * sandbox runs; ~280 bytes/transaction, so 32 MiB holds roughly
 * 110,000 typical transactions. Near-cap drill measured same day:
 * 10,000 records + 100,000 transactions = 27.5 MiB payload,
 * save 6.9 s / read 3.2 s / online backup 8.7 s / restore 4.0 s —
 * single-digit seconds, far inside the server's 300 s timeout. Guardrails: the cap is a hard refusal
 * (never truncation), checked on the serialized validated payload
 * before any write; request bodies are separately bounded in
 * serve.mjs (cap + small envelope); transient memory is a few
 * copies of the body. Compatibility: no schema change — payloads
 * at or under the old 10 MiB cap behave identically; a workspace
 * grown past 10 MiB can be read by an older build but that build
 * will refuse to save it, so keep a verified backup before
 * downgrading. Re-run the benchmark on target hardware; its
 * headroom figure is the early-warning signal for the next review.
 */
export const WORKSPACE_PAYLOAD_MAX_BYTES = 32 * 1024 * 1024;
// Owner ruling 5A (2026-12-21): single-payload architecture retained;
// warn at 80% of cap so growth is visible long before hard refusal.
// Normalization into per-collection documents is a future scaling
// option (docs/architecture/ADR-0006-single-payload-capacity.md).
export const WORKSPACE_PAYLOAD_WARNING_PERCENT = 80;
export function payloadCapacity(payloadBytes) {
    const bytes = Number.isInteger(payloadBytes) && payloadBytes >= 0 ? payloadBytes : 0;
    const percent = Math.round((bytes / WORKSPACE_PAYLOAD_MAX_BYTES) * 1000) / 10;
    return {
        payloadBytes: bytes,
        maxBytes: WORKSPACE_PAYLOAD_MAX_BYTES,
        percent,
        warningThresholdPercent: WORKSPACE_PAYLOAD_WARNING_PERCENT,
        state: percent >= 100 ? 'over-capacity' : percent >= WORKSPACE_PAYLOAD_WARNING_PERCENT ? 'warning' : 'ok',
    };
}
function assertWithinPayloadCap(serialized, label) {
    if (Buffer.byteLength(serialized, 'utf8') > WORKSPACE_PAYLOAD_MAX_BYTES) {
        throw new WorkspaceValidationError(`The ${label} exceeds the 32 MiB database request limit. Nothing was written; the previous saved data is unchanged.`);
    }
}
export class WorkspaceValidationError extends Error { constructor(message) { super(message); this.name = 'WorkspaceValidationError'; } }
export class WorkspaceConflictError extends Error {
    constructor(message = 'The SQLite workspace changed since this browser last read it. Refresh and review the latest snapshot before saving again.') {
        super(message); this.name = 'WorkspaceConflictError'; this.statusCode = 409;
    }
}
export class WorkspaceCorruptionError extends Error {
    constructor(detail) {
        super(`The local database could not be opened (${detail}). The server did not start and the database file was not modified. Preserve the database file and restore from a verified backup; see docs/operations/LOCAL_BACKUP_AND_RECOVERY.md.`);
        this.name = 'WorkspaceCorruptionError';
    }
}
const SQLITE_CORRUPTION_CODES = new Set(['ERR_SQLITE_ERROR']);
function isSqliteCorruption(error) {
    // node:sqlite surfaces SQLITE_NOTADB (26) / SQLITE_CORRUPT (11) /
    // SQLITE_IOERR (10) as ERR_SQLITE_ERROR with a numeric errcode.
    return error && SQLITE_CORRUPTION_CODES.has(error.code) && [10, 11, 26].includes(error.errcode);
}
export function resolveDatabasePath(env = process.env, home = homedir(), platform = process.platform) {
    if (typeof env.PFO_DATABASE_PATH === 'string' && env.PFO_DATABASE_PATH.trim()) return resolve(env.PFO_DATABASE_PATH.trim());
    const pathApi = platform === 'win32' ? win32 : posix;
    if (platform === 'win32') {
        const base = typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim() ? env.LOCALAPPDATA : pathApi.join(home, 'AppData', 'Local');
        return pathApi.join(base, 'PFO-OS', 'pfo-os.sqlite');
    }
    return pathApi.join(home, '.local', 'share', 'PFO-OS', 'pfo-os.sqlite');
}
/**
 * Validate (and normalize) a complete workspace payload. Exported so
 * the restore route can derive the canonical family record from the
 * validated form restore actually stores, not the raw request body:
 * deriving from raw input could leave the family-wealth record
 * carrying untrimmed or extra fields the stored workspace snapshot
 * does not, diverging the two server records in one transaction.
 */
export function validateWorkspacePayload(payload, options = {}) {
    try {
        const required = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots', 'investmentAccounts',
            'investmentInstruments', 'investmentTransactions', 'investmentValuations', 'investmentCashAccounts',
            'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications', 'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory',
            'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];
        if (!payload || payload.schemaVersion !== SCHEMA_VERSION || required.some((key) => !Array.isArray(payload[key]))) {
            throw new Error('SQLite workspace persistence requires a complete schema-v16 workspace backup.');
        }
        if (payload.currency !== CURRENCY) throw new Error(`Workspace currency must be ${CURRENCY}; this snapshot uses ${String(payload.currency ?? 'no currency')}.`);
        const ids = new Set();
        for (const record of payload.records) {
            if (!record || typeof record.id !== 'string' || !record.id.trim() || ids.has(record.id)) throw new Error('Financial records must have unique, non-empty identifiers before database persistence.');
            ids.add(record.id);
        }
        const validated = validateBackupPayload(payload, CURRENCY, { forRestore: options.forRestore === true });
        return {
            schemaVersion: SCHEMA_VERSION, currency: CURRENCY,
            exportedAt: typeof payload.exportedAt === 'string' && Number.isFinite(Date.parse(payload.exportedAt)) ? payload.exportedAt : new Date().toISOString(),
            records: validated.records.map((record, index) => ({ id: payload.records[index].id.trim(), ...record })),
            goals: validated.goals, cashFlowEntries: validated.cashFlowEntries, budgets: validated.budgets,
            historicalSnapshots: validated.historicalSnapshots, investmentAccounts: validated.investmentAccounts,
            investmentInstruments: validated.investmentInstruments, investmentTransactions: validated.investmentTransactions,
            investmentValuations: validated.investmentValuations, investmentCashAccounts: validated.investmentCashAccounts,
            investmentCashMovements: validated.investmentCashMovements, investmentCashTransfers: validated.investmentCashTransfers,
            investmentCashStatements: validated.investmentCashStatements,
            investmentAllocationPolicies: validated.investmentAllocationPolicies,
            investmentConcentrationPolicies: validated.investmentConcentrationPolicies,
            investmentExposureClassifications: validated.investmentExposureClassifications,
            investmentExposurePolicies: validated.investmentExposurePolicies,
            investmentDrawdownSnapshots: validated.investmentDrawdownSnapshots,
            investmentDrawdownCalendars: validated.investmentDrawdownCalendars,
            investmentStatementEvidence: validated.investmentStatementEvidence,
            familyMembers: validated.familyMembers, familyInstitutions: validated.familyInstitutions,
            familyAccounts: validated.familyAccounts, familyManualHoldings: validated.familyManualHoldings,
            familyLiabilities: validated.familyLiabilities,
            ledgerImportTemplates: validated.ledgerImportTemplates,
            ledgerPendingReviewQueue: validated.ledgerPendingReviewQueue,
            ledgerReconciliationHistory: validated.ledgerReconciliationHistory,
            investmentCorporateActions: validated.investmentCorporateActions,
            accountLinks: validated.accountLinks,
            ledgerCorrectionProposals: validated.ledgerCorrectionProposals,
            ledgerReconciliationFindings: validated.ledgerReconciliationFindings,
            investmentLedgerImportOutcomes: validated.investmentLedgerImportOutcomes,
            // Optional v16 collection: absence is preserved so older
            // payloads round-trip unchanged; presence is validated.
            ...(validated.investmentLedgerImportSessions === undefined
                ? {}
                : { investmentLedgerImportSessions: validated.investmentLedgerImportSessions }),
            ...(validated.ledgerReconciliationRuns === undefined
                ? {}
                : { ledgerReconciliationRuns: validated.ledgerReconciliationRuns }),
            ...(validated.ledgerFindingEvidence === undefined
                ? {}
                : { ledgerFindingEvidence: validated.ledgerFindingEvidence }),
            // Optional v16 collections (Mission 9 sequence 8): account
            // connections, sync history and dashboard import history.
            // Absence is preserved; presence is validated per record.
            ...(validated.accountConnections === undefined
                ? {}
                : { accountConnections: validated.accountConnections }),
            ...(validated.accountSyncHistory === undefined
                ? {}
                : { accountSyncHistory: validated.accountSyncHistory }),
            ...(validated.dashboardImportHistory === undefined
                ? {}
                : { dashboardImportHistory: validated.dashboardImportHistory }),
            ...(validated.insurancePolicies === undefined
                ? {}
                : { insurancePolicies: validated.insurancePolicies }),
            ...(validated.estateNominations === undefined
                ? {}
                : { estateNominations: validated.estateNominations }),
            ...(validated.familyObligations === undefined
                ? {}
                : { familyObligations: validated.familyObligations }),
            ...(validated.illiquidAssets === undefined
                ? {}
                : { illiquidAssets: validated.illiquidAssets }),
            ...(validated.instrumentClassifications === undefined
                ? {}
                : { instrumentClassifications: validated.instrumentClassifications }),
            // Optional v16 collection (Mission 10 F persistence):
            // shared-ownership records; absence preserved.
            ...(validated.consolidatedFamilyWealthRecords === undefined
                ? {}
                : { consolidatedFamilyWealthRecords: validated.consolidatedFamilyWealthRecords }),
            ...(validated.aiResearchRecords === undefined
                ? {}
                : { aiResearchRecords: validated.aiResearchRecords }),
            // Optional v16 document (owner ruling 2026-12-19 switcher):
            // selected AI provider + per-provider gate config. Absence
            // is preserved; presence was strict-validated by
            // validateBackupPayload (credential fields refused), so it
            // must be stored, not silently dropped on save/restore.
            ...(validated.aiProviderSelection === undefined
                ? {}
                : { aiProviderSelection: validated.aiProviderSelection }),
            ...(validated.marketIntelligenceRecords === undefined
                ? {}
                : { marketIntelligenceRecords: validated.marketIntelligenceRecords }),
            // Optional v16 collection (Wave C slice 2): saved FIRE
            // runs/assumptions; absence preserved, presence was
            // strict-validated (result recomputed) by
            // validateBackupPayload.
            ...(validated.fireSimulationRecords === undefined
                ? {}
                : { fireSimulationRecords: validated.fireSimulationRecords }),
            // Optional v16 document (Wave J3): last successful
            // restore record; absence preserved, presence was
            // strict-validated by validateBackupPayload.
            ...(validated.restoreDrillRecord === undefined
                ? {}
                : { restoreDrillRecord: validated.restoreDrillRecord }),
            // Optional v16 collection (WP30-07): smallcase baskets,
            // PPF/NPS account records, saved owner-assumption what-if
            // runs; absence preserved, presence was strict-validated
            // (saved results recomputed) by validateBackupPayload, so
            // it must be stored, not silently dropped on save/restore.
            ...(validated.smallcasePpfNpsRecords === undefined
                ? {}
                : { smallcasePpfNpsRecords: validated.smallcasePpfNpsRecords }),
            // Optional v16 collection (WP30-15C prep): context-pack
            // share log + import inbox; absence preserved, presence
            // was strict-validated (hash-chained log) by
            // validateBackupPayload, so it must be stored, not
            // silently dropped on save/restore. The export
            // enablement flag is never stored here.
            ...(validated.contextPackBridgeRecords === undefined
                ? {}
                : { contextPackBridgeRecords: validated.contextPackBridgeRecords }),
            // Optional v16 collection (WP30-12-B): owner-entered
            // coverage-gap inputs; absence preserved, presence was
            // strict-validated by validateBackupPayload, so it must
            // be stored, not silently dropped on save/restore.
            ...(validated.coverageGapInputs === undefined
                ? {}
                : { coverageGapInputs: validated.coverageGapInputs }),
            ...(validated.excludedCollections === undefined
                ? {}
                : { excludedCollections: validated.excludedCollections }),
            ...(payload.allocationPoliciesMigratedFromV6 === true ? { allocationPoliciesMigratedFromV6: true } : {}),
            ...(payload.concentrationPoliciesMigratedFromV7 === true ? { concentrationPoliciesMigratedFromV7: true } : {}),
            ...(payload.exposureClassificationsMigratedFromV8 === true ? { exposureClassificationsMigratedFromV8: true } : {}),
            ...(payload.exposurePoliciesMigratedFromV9 === true ? { exposurePoliciesMigratedFromV9: true } : {})
        };
    } catch (error) { throw new WorkspaceValidationError(error instanceof Error ? error.message : 'The supplied workspace is invalid.'); }
}
function createSnapshotTable(database, version = 5) {
    database.exec(`CREATE TABLE workspace_snapshot (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        schema_version INTEGER NOT NULL CHECK (schema_version = ${version}),
        currency TEXT NOT NULL CHECK (currency = 'INR'),
        payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
}
/** Persist a portable v4 JSON recovery artifact before changing the live database. */
function writePreMigrationBackup(databasePath, oldPayload, validated) {
    const backupPayload = {
        schemaVersion: 4, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
        records: validated.records.map((record, index) => ({ id: oldPayload.records[index].id, ...record })),
        goals: validated.goals, cashFlowEntries: validated.cashFlowEntries, budgets: validated.budgets,
        historicalSnapshots: validated.historicalSnapshots
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v5-' + stamp;
    let backupPath;
    let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(backupPayload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve the original write error */ }
        try { unlinkSync(backupPath); } catch { /* keep an incomplete artifact visible */ }
        throw new Error('The required pre-migration v4 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v4 -> v5 migration. Existing five collections and IDs are retained. */
function migrateSchemaV4(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table) { createSnapshotTable(database); return; }
    if (!/schema_version\s*=\s*4/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 4 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 4) throw new Error('The saved SQLite payload does not match its v4 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            writePreMigrationBackup(databasePath, oldPayload, validated);
            migrated = {
                schemaVersion: 5, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: validated.records.map((record, index) => ({ id: oldPayload.records[index].id, ...record })),
                goals: validated.goals, cashFlowEntries: validated.cashFlowEntries, budgets: validated.budgets,
                historicalSnapshots: validated.historicalSnapshots, investmentAccounts: [], investmentInstruments: [],
                investmentTransactions: [], investmentValuations: []
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v4_migration');
        createSnapshotTable(database);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 5, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v4_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist a portable schema-v5 recovery artifact before the additive v5 -> v6 migration. */
function writePreV6MigrationBackup(databasePath, payload) {
    const backupPayload = {
        schemaVersion: 5, currency: CURRENCY, exportedAt: payload.exportedAt,
        records: payload.records, goals: payload.goals, cashFlowEntries: payload.cashFlowEntries,
        budgets: payload.budgets, historicalSnapshots: payload.historicalSnapshots,
        investmentAccounts: payload.investmentAccounts, investmentInstruments: payload.investmentInstruments,
        investmentTransactions: payload.investmentTransactions, investmentValuations: payload.investmentValuations
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v6-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(backupPayload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original write error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v5 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v5 -> v6 migration. No cash accounts or balances are inferred. */
function migrateSchemaV5(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*5/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 5 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 5) throw new Error('The saved SQLite payload does not match its v5 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            writePreV6MigrationBackup(databasePath, oldPayload);
            migrated = {
                schemaVersion: 6, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts ?? [], investmentCashMovements: validated.investmentCashMovements ?? [],
                investmentCashTransfers: validated.investmentCashTransfers ?? [], investmentCashStatements: validated.investmentCashStatements ?? []
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v5_migration');
        createSnapshotTable(database, 6);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 6, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v5_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}


/** Persist the exact schema-v6 snapshot before the additive v6 -> v7 migration. */
function writePreV7MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v7-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete artifact remains visible */ }
        throw new Error('The required pre-migration v6 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v6 -> v7 migration. Allocation policies start empty; none are inferred. */
function migrateSchemaV6(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*6/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 6 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 6) throw new Error('The saved SQLite payload does not match its v6 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            writePreV7MigrationBackup(databasePath, {
                schemaVersion: 6, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements
            });
            migrated = {
                schemaVersion: 7, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements,
                investmentAllocationPolicies: [], allocationPoliciesMigratedFromV6: true
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v6_migration');
        createSnapshotTable(database, 7);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 7, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v6_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist a portable schema-v7 recovery artifact before adding user-defined concentration policies. */
function writePreV8MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v8-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v7 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v7 -> v8 migration. Concentration policies start empty; no risk limits are inferred. */
function migrateSchemaV7(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*7/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 7 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 7) throw new Error('The saved SQLite payload does not match its v7 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            const recovery = {
                schemaVersion: 7, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements,
                investmentAllocationPolicies: validated.investmentAllocationPolicies,
                ...(oldPayload.allocationPoliciesMigratedFromV6 === true ? { allocationPoliciesMigratedFromV6: true } : {})
            };
            writePreV8MigrationBackup(databasePath, recovery);
            migrated = {
                ...recovery, schemaVersion: 8, investmentConcentrationPolicies: [],
                concentrationPoliciesMigratedFromV7: true
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v7_migration');
        createSnapshotTable(database, 8);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 8, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v7_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist a portable schema-v8 recovery artifact before the additive v8 -> v9 migration. */
function writePreV9MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v9-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v8 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v8 -> v9 migration. Exposure classifications start empty; none are inferred. */
function migrateSchemaV8(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*8/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 8 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 8) throw new Error('The saved SQLite payload does not match its v8 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            const recovery = {
                schemaVersion: 8, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements,
                investmentAllocationPolicies: validated.investmentAllocationPolicies,
                investmentConcentrationPolicies: validated.investmentConcentrationPolicies,
                ...(oldPayload.allocationPoliciesMigratedFromV6 === true ? { allocationPoliciesMigratedFromV6: true } : {}),
                ...(oldPayload.concentrationPoliciesMigratedFromV7 === true ? { concentrationPoliciesMigratedFromV7: true } : {})
            };
            writePreV9MigrationBackup(databasePath, recovery);
            migrated = { ...recovery, schemaVersion: 9, investmentExposureClassifications: [], exposureClassificationsMigratedFromV8: true };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v8_migration');
        createSnapshotTable(database, 9);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 9, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v8_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist a portable schema-v9 recovery artifact before adding user-defined exposure policies. */
function writePreV10MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v10-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete artifact remains visible */ }
        throw new Error('The required pre-migration v9 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v9 -> v10 migration. Exposure policies start empty; no thresholds are inferred. */
function migrateSchemaV9(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*9/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 9 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 9) throw new Error('The saved SQLite payload does not match its v9 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            const recovery = {
                schemaVersion: 9, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements,
                investmentAllocationPolicies: validated.investmentAllocationPolicies,
                investmentConcentrationPolicies: validated.investmentConcentrationPolicies,
                investmentExposureClassifications: validated.investmentExposureClassifications,
                ...(oldPayload.allocationPoliciesMigratedFromV6 === true ? { allocationPoliciesMigratedFromV6: true } : {}),
                ...(oldPayload.concentrationPoliciesMigratedFromV7 === true ? { concentrationPoliciesMigratedFromV7: true } : {}),
                ...(oldPayload.exposureClassificationsMigratedFromV8 === true ? { exposureClassificationsMigratedFromV8: true } : {})
            };
            writePreV10MigrationBackup(databasePath, recovery);
            migrated = { ...recovery, schemaVersion: 10, investmentExposurePolicies: [], exposurePoliciesMigratedFromV9: true };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v9_migration');
        createSnapshotTable(database, 10);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 10, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v9_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}


/** Persist an exact schema-v10 recovery artifact before adding drawdown observations. */
function writePreV11MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v11-' + stamp;
    let backupPath;
    let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try {
        protectNewFile(backupPath);
        writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
    } catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete artifact remains visible */ }
        throw new Error('The required pre-migration v10 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v10 -> v11 migration. Drawdown observations start empty; no history is fabricated. */
function migrateSchemaV10(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*10/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 10 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 10) throw new Error('The saved SQLite payload does not match its v10 database schema; migration was not applied.');
            const validated = validateBackupPayload(oldPayload, CURRENCY);
            const recovery = {
                schemaVersion: 10, currency: CURRENCY, exportedAt: oldPayload.exportedAt,
                records: oldPayload.records, goals: validated.goals, cashFlowEntries: validated.cashFlowEntries,
                budgets: validated.budgets, historicalSnapshots: validated.historicalSnapshots,
                investmentAccounts: validated.investmentAccounts, investmentInstruments: validated.investmentInstruments,
                investmentTransactions: validated.investmentTransactions, investmentValuations: validated.investmentValuations,
                investmentCashAccounts: validated.investmentCashAccounts, investmentCashMovements: validated.investmentCashMovements,
                investmentCashTransfers: validated.investmentCashTransfers, investmentCashStatements: validated.investmentCashStatements,
                investmentAllocationPolicies: validated.investmentAllocationPolicies,
                investmentConcentrationPolicies: validated.investmentConcentrationPolicies,
                investmentExposureClassifications: validated.investmentExposureClassifications,
                investmentExposurePolicies: validated.investmentExposurePolicies,
                ...(oldPayload.allocationPoliciesMigratedFromV6 === true ? { allocationPoliciesMigratedFromV6: true } : {}),
                ...(oldPayload.concentrationPoliciesMigratedFromV7 === true ? { concentrationPoliciesMigratedFromV7: true } : {}),
                ...(oldPayload.exposureClassificationsMigratedFromV8 === true ? { exposureClassificationsMigratedFromV8: true } : {}),
                ...(oldPayload.exposurePoliciesMigratedFromV9 === true ? { exposurePoliciesMigratedFromV9: true } : {})
            };
            writePreV11MigrationBackup(databasePath, recovery);
            migrated = { ...recovery, schemaVersion: 11, investmentDrawdownSnapshots: [] };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v10_migration');
        createSnapshotTable(database, 11);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 11, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v10_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist a protected schema-v11 recovery artifact before adding explicit drawdown calendars. */
function writePreV12MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v12-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try { protectNewFile(backupPath); writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8'); fsyncSync(descriptor); }
    catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v11 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v11 -> v12 migration. Calendars start empty; no market sessions are inferred. */
function migrateSchemaV11(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*11/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 11 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 11) throw new Error('The saved SQLite payload does not match its v11 database schema; migration was not applied.');
            validateBackupPayload(oldPayload, CURRENCY);
            writePreV12MigrationBackup(databasePath, oldPayload);
            migrated = { ...oldPayload, schemaVersion: 12, investmentDrawdownCalendars: [] };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v11_migration');
        createSnapshotTable(database, 12);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 12, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v11_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist an exact schema-v12 recovery artifact before adding investment statement evidence. */
function writePreV13MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v13-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try { protectNewFile(backupPath); writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8'); fsyncSync(descriptor); }
    catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v12 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v12 -> v13 migration. Statement evidence starts empty; no broker history is inferred. */
function migrateSchemaV12(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*12/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 12 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 12) throw new Error('The saved SQLite payload does not match its v12 database schema; migration was not applied.');
            validateBackupPayload(oldPayload, CURRENCY);
            writePreV13MigrationBackup(databasePath, oldPayload);
            migrated = { ...oldPayload, schemaVersion: 13, investmentStatementEvidence: [] };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v12_migration');
        createSnapshotTable(database, 13);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 13, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v12_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist an exact schema-v13 recovery artifact before adding the family registry. */
function writePreV14MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v14-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try { protectNewFile(backupPath); writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8'); fsyncSync(descriptor); }
    catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v13 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v13 -> v14 migration. Family registry collections start empty; no family data is inferred. */
function migrateSchemaV13(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*13/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 13 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 13) throw new Error('The saved SQLite payload does not match its v13 database schema; migration was not applied.');
            validateBackupPayload(oldPayload, CURRENCY);
            writePreV14MigrationBackup(databasePath, oldPayload);
            migrated = {
                ...oldPayload, schemaVersion: 14,
                familyMembers: [], familyInstitutions: [], familyAccounts: [],
                familyManualHoldings: [], familyLiabilities: [],
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v13_migration');
        createSnapshotTable(database, 14);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 14, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v13_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist an exact schema-v14 recovery artifact before adding the ledger collections. */
function writePreV15MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v15-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try { protectNewFile(backupPath); writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8'); fsyncSync(descriptor); }
    catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v14 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v14 -> v15 migration. Ledger collections start empty; nothing was ever persisted. */
function migrateSchemaV14(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*14/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 14 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 14) throw new Error('The saved SQLite payload does not match its v14 database schema; migration was not applied.');
            validateBackupPayload(oldPayload, CURRENCY);
            writePreV15MigrationBackup(databasePath, oldPayload);
            migrated = {
                ...oldPayload, schemaVersion: 15,
                ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v14_migration');
        createSnapshotTable(database, 15);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 15, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v14_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Persist an exact schema-v15 recovery artifact before adding the Mission 9 collections. */
function writePreV16MigrationBackup(databasePath, payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basePath = databasePath + '.pre-v16-' + stamp;
    let backupPath; let descriptor;
    for (let suffix = 0; ; suffix += 1) {
        backupPath = basePath + (suffix ? '-' + suffix : '') + '.json';
        try { descriptor = openSync(backupPath, 'wx', 0o600); break; }
        catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    try { protectNewFile(backupPath); writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n', 'utf8'); fsyncSync(descriptor); }
    catch (error) {
        try { closeSync(descriptor); } catch { /* preserve original error */ }
        try { unlinkSync(backupPath); } catch { /* incomplete recovery artifact remains visible */ }
        throw new Error('The required pre-migration v15 backup could not be completed; the database migration was cancelled.', { cause: error });
    }
    closeSync(descriptor);
    if (process.platform !== 'win32') chmodSync(backupPath, 0o600);
    return backupPath;
}

/** Transactional v15 -> v16 migration. Mission 9 collections start empty; nothing was ever persisted. */
function migrateSchemaV15(database, databasePath) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table || !/schema_version\s*=\s*15/i.test(table.sql ?? '')) return;
    database.exec('BEGIN IMMEDIATE');
    try {
        const row = database.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        let migrated = null;
        if (row) {
            if (row.schema_version !== 15 || row.currency !== CURRENCY) throw new Error('The existing SQLite workspace has an unsupported schema or currency; migration was not applied.');
            const oldPayload = JSON.parse(row.payload_json);
            if (oldPayload.schemaVersion !== 15) throw new Error('The saved SQLite payload does not match its v15 database schema; migration was not applied.');
            validateBackupPayload(oldPayload, CURRENCY);
            writePreV16MigrationBackup(databasePath, oldPayload);
            migrated = {
                ...oldPayload, schemaVersion: 16,
                investmentCorporateActions: [], accountLinks: [],
                ledgerCorrectionProposals: [], ledgerReconciliationFindings: [],
                investmentLedgerImportOutcomes: [],
            };
        }
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v15_migration');
        createSnapshotTable(database, 16);
        if (migrated) database.prepare('INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, 16, ?, ?, ?)')
            .run(CURRENCY, JSON.stringify(migrated), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v15_migration');
        database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
}

/** Mission 9 (S1/S10): fail closed on a database newer than this build, or older than the migration chain supports. Without this guard a v17 file would fall through every migration silently and fail later with a misleading validation error. */
function assertSupportedSchemaVersion(database) {
    const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'").get();
    if (!table) return; // Fresh database; migrateSchemaV4 creates the table.
    const match = /schema_version\s*=\s*(\d+)/i.exec(table.sql ?? '');
    const version = match ? Number(match[1]) : null;
    if (version === null) throw new Error('The SQLite workspace has an unsupported schema; the database was not modified.');
    if (version > SCHEMA_VERSION) throw new Error(`The SQLite workspace uses schema version ${version}, which is newer than this build (schema version ${SCHEMA_VERSION}). Upgrade the app to open it; do not open it with this build.`);
    if (version < 4) throw new Error(`The SQLite workspace uses schema version ${version}, which is older than this build supports (schema version 4 and later). The database was not modified.`);
}

/** Every array collection a complete schema-v16 workspace payload carries. */
export const WORKSPACE_COLLECTION_KEYS = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots', 'investmentAccounts',
    'investmentInstruments', 'investmentTransactions', 'investmentValuations', 'investmentCashAccounts',
    'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications', 'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory',
    'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];

/** Optional v16 collections: absent in older backups, preserved on restore. */
export const WORKSPACE_OPTIONAL_COLLECTION_KEYS = ['investmentLedgerImportSessions', 'ledgerReconciliationRuns',
    'accountConnections', 'accountSyncHistory', 'dashboardImportHistory', 'ledgerFindingEvidence',
    'insurancePolicies', 'estateNominations', 'familyObligations', 'illiquidAssets',
    'instrumentClassifications', 'consolidatedFamilyWealthRecords', 'aiResearchRecords',
    'aiProviderSelection', 'marketIntelligenceRecords', 'fireSimulationRecords', 'restoreDrillRecord',
    'smallcasePpfNpsRecords', 'coverageGapInputs', 'contextPackBridgeRecords', 'excludedCollections'];

/** Per-collection record counts; null when a collection is absent. */
export function workspaceCollectionCounts(payload) {
    const counts = {};
    for (const key of WORKSPACE_COLLECTION_KEYS) counts[key] = Array.isArray(payload?.[key]) ? payload[key].length : null;
    for (const key of WORKSPACE_OPTIONAL_COLLECTION_KEYS) {
        const value = payload?.[key];
        counts[key] = Array.isArray(value) ? value.length
            : Array.isArray(value?.connections) ? value.connections.length
                : Array.isArray(value?.ideas)
                    ? (value.runs?.length ?? 0) + value.ideas.length
                        + (value.documents?.length ?? 0) + (value.registry?.length ?? 0)
                        + (value.researchDocs?.length ?? 0) + (value.virtualPositions?.length ?? 0)
                        + (value.costLedger?.length ?? 0) + (value.providerGate ? 1 : 0)
                    : Array.isArray(value?.runs) ? value.runs.length
                    : Array.isArray(value?.sharedAssets)
                        ? value.sharedAssets.length + (value.sharedLiabilities?.length ?? 0)
                            + (value.interFamilyBalances?.length ?? 0)
                        : Array.isArray(value?.explanations)
                            ? value.explanations.length + (value.recommendations?.length ?? 0)
                            // aiProviderSelection is one selection
                            // document, counted as 1 when present.
                            : typeof value?.selectedProvider === 'string'
                                ? 1
                                // restoreDrillRecord is one record
                                // document, counted as 1 when present.
                                : value?.outcome === 'success'
                                    ? 1
                                    // smallcasePpfNpsRecords is one
                                    // collection document holding three
                                    // arrays; count all of its records.
                                    : Array.isArray(value?.baskets)
                                        ? value.baskets.length
                                            + (value.accountRecords?.length ?? 0)
                                            + (value.savedWhatIfRuns?.length ?? 0)
                                        // contextPackBridgeRecords is one
                                        // collection document holding the
                                        // share log and the inbox; count
                                        // both.
                                        : Array.isArray(value?.shareLog)
                                            ? value.shareLog.length
                                                + (value.inbox?.length ?? 0)
                                        // coverageGapInputs is one
                                        // owner-inputs document,
                                        // counted as 1 when present.
                                        : Array.isArray(value?.earmarkedAssetIds)
                                            ? 1
                                            : null;
    }
    return counts;
}

/**
 * Validate a restore candidate without applying anything (Mission 9
 * sequence 8, G harvest adapted to the current stack). Never throws
 * for candidate problems: every failure is collected so the operator
 * sees all of them at once. Only a complete schema-v16 payload is
 * restorable through the server path; older backups import through
 * the dashboard import action, which migrates them and preserves
 * collections they do not carry.
 */
export function validateRestoreCandidate(candidate, storedPayload = null) {
    const failures = [];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        return { ok: false, schemaVersion: null, supported: false, currency: null, exportedAt: null,
            collectionCounts: workspaceCollectionCounts(candidate),
            failures: ['Restore candidate must be a JSON workspace backup object.'] };
    }
    const schemaVersion = Number.isInteger(candidate.schemaVersion) ? candidate.schemaVersion : null;
    if (schemaVersion === null) failures.push(`Restore candidate schema version must be an integer; received ${String(candidate.schemaVersion ?? 'no version')}.`);
    else if (schemaVersion > SCHEMA_VERSION) failures.push(`Restore candidate uses schema version ${schemaVersion}, which is newer than this build (schema version ${SCHEMA_VERSION}). Upgrade the app to restore it; do not restore it with this build.`);
    else if (schemaVersion !== SCHEMA_VERSION) failures.push(`Restore candidate uses schema version ${schemaVersion}; only complete schema v${SCHEMA_VERSION} backups can be restored through the server path. Older backups import through the dashboard import action, which migrates them.`);
    if (candidate.currency !== CURRENCY) failures.push(`Restore candidate currency must be ${CURRENCY}; this candidate uses ${String(candidate.currency ?? 'no currency')}.`);
    for (const key of WORKSPACE_COLLECTION_KEYS) {
        if (!Array.isArray(candidate[key])) failures.push(`Restore candidate is missing the ${key} collection.`);
    }
    // Cap-check the serialized candidate here, not only inside
    // restoreWorkspace: the restore route creates a verified
    // pre-restore backup before applying, so an over-cap candidate
    // must be refused by validation — before that backup is written —
    // instead of validating clean and failing only at apply time.
    // The request-body bound (cap + envelope) deliberately admits
    // bodies whose payload alone is past the cap, so this check is
    // the one that enforces it. Never throws: an unserializable
    // candidate (circular, BigInt) is a validation failure too.
    let serializedCandidate = null;
    try {
        serializedCandidate = JSON.stringify(candidate);
    } catch {
        failures.push('Restore candidate must be a JSON-serializable workspace backup object.');
    }
    if (serializedCandidate !== null
        && Buffer.byteLength(serializedCandidate, 'utf8') > WORKSPACE_PAYLOAD_MAX_BYTES) {
        failures.push('The restore candidate exceeds the 32 MiB database request limit. Nothing was written; the previous saved data is unchanged.');
    }
    if (failures.length === 0) {
        try {
            // The validated form is what restore actually stores, so
            // it must fit the cap too (validation can add defaults);
            // refusing here keeps that failure ahead of the
            // pre-restore backup as well.
            validatedRestorePayload(candidate, storedPayload);
        } catch (error) {
            failures.push(error instanceof Error ? error.message : 'The restore candidate failed workspace validation.');
        }
    }
    return {
        ok: failures.length === 0,
        schemaVersion,
        supported: schemaVersion === SCHEMA_VERSION,
        currency: typeof candidate.currency === 'string' ? candidate.currency : null,
        exportedAt: typeof candidate.exportedAt === 'string' ? candidate.exportedAt : null,
        collectionCounts: workspaceCollectionCounts(candidate),
        failures,
    };
}

/**
 * Derive the canonical family-wealth server record from a validated
 * workspace payload's family registry collections, so a restore
 * writes the server record the rest of the product reads instead of
 * leaving a stale registry behind (Mission 9 sequence 5 flag). The
 * existing record's identity (recordId, asOf) is preserved when one
 * exists; recordedAt is the restore time. The caller strict-validates
 * the derived record with the models parser before applying.
 */
export function deriveFamilyWealthRecord(payload, existingRecord, now = new Date()) {
    const recordedAt = now.toISOString();
    const existingAsOf = typeof existingRecord?.asOf === 'string' && Number.isFinite(Date.parse(existingRecord.asOf))
        ? existingRecord.asOf : null;
    return {
        format: 'pfo-family-wealth-record-v1',
        version: 1,
        recordId: typeof existingRecord?.recordId === 'string' && existingRecord.recordId.trim()
            ? existingRecord.recordId : `family-${randomUUID()}`,
        recordedAt,
        asOf: existingAsOf && existingAsOf <= recordedAt ? existingAsOf : recordedAt,
        currency: CURRENCY,
        members: payload.familyMembers,
        institutions: payload.familyInstitutions,
        accounts: payload.familyAccounts,
        manualHoldings: payload.familyManualHoldings,
        liabilities: payload.familyLiabilities,
    };
}

/**
 * The exact payload a restore would store: the candidate with any
 * optional collections it omits preserved from the stored snapshot,
 * validated in restore mode and cap-checked. The restore route
 * derives the canonical family record from THIS form, never from the
 * raw request body — raw collections can carry fields validation
 * strips or untrimmed text, so deriving from the body could refuse
 * (or worse, store) a registry that differs from the workspace
 * snapshot written beside it. Throws WorkspaceValidationError.
 */
export function validatedRestorePayload(candidate, storedPayload = null) {
    const merged = { ...candidate };
    if (storedPayload) {
        for (const key of WORKSPACE_OPTIONAL_COLLECTION_KEYS) {
            if (merged[key] === undefined && storedPayload[key] !== undefined) merged[key] = storedPayload[key];
        }
    }
    const validated = validateWorkspacePayload(merged, { forRestore: true });
    assertWithinPayloadCap(JSON.stringify(validated), 'restore candidate');
    return validated;
}

/** Key-order-insensitive JSON form for divergence comparison. */
function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort()
            .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
    }
    return JSON.stringify(value) ?? 'null';
}

/**
 * Pre-validate everything restoreWorkspace will write, before the
 * transaction opens (wave B restore atomicity): the family record
 * must be structurally complete AND carry exactly the registry the
 * validated workspace payload carries. A divergent or incomplete
 * family record is refused whole here — previously a record without
 * a members array was committed and only failed while building the
 * result after COMMIT, reporting failure for a restore that had in
 * fact landed, and a record naming different members than the
 * snapshot was stored beside it without complaint.
 */
function assertRestoreFamilyRecord(familyRecord, validatedPayload) {
    if (!familyRecord || typeof familyRecord !== 'object' || Array.isArray(familyRecord)
        || familyRecord.format !== 'pfo-family-wealth-record-v1' || familyRecord.version !== 1) {
        throw new WorkspaceValidationError('Restore requires a validated pfo-family-wealth-record-v1 document derived from the backup registry.');
    }
    for (const key of ['members', 'institutions', 'accounts', 'manualHoldings', 'liabilities']) {
        if (!Array.isArray(familyRecord[key])) {
            throw new WorkspaceValidationError(`Restore family-wealth record is missing its ${key} collection; nothing was written.`);
        }
    }
    if (typeof familyRecord.recordId !== 'string' || !familyRecord.recordId.trim()
        || !Number.isFinite(Date.parse(familyRecord.recordedAt))
        || !Number.isFinite(Date.parse(familyRecord.asOf))
        || familyRecord.currency !== CURRENCY) {
        throw new WorkspaceValidationError('Restore family-wealth record identity, timestamps or currency are invalid; nothing was written.');
    }
    const pairs = [
        ['members', 'familyMembers'], ['institutions', 'familyInstitutions'],
        ['accounts', 'familyAccounts'], ['manualHoldings', 'familyManualHoldings'],
        ['liabilities', 'familyLiabilities'],
    ];
    for (const [recordKey, payloadKey] of pairs) {
        if (canonicalJson(familyRecord[recordKey]) !== canonicalJson(validatedPayload[payloadKey])) {
            throw new WorkspaceValidationError(
                `Restore family-wealth record ${recordKey} diverge from the workspace backup registry; the restore was refused whole and nothing was written.`);
        }
    }
}

function assertExpectedTimestamp(value, label) {
    if (value !== null && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))) {
        throw new WorkspaceValidationError(`Expected ${label} version must be null or a valid saved timestamp.`);
    }
}

/** SQLite persistence stores a complete validated workspace snapshot atomically. */
export class WorkspaceDatabase {
    #database; #databasePath; #closed = false;
    constructor(databasePath) {
        if (typeof databasePath !== 'string' || !databasePath.trim()) throw new TypeError('A SQLite database path is required.');
        const path = resolve(databasePath); this.#databasePath = path;
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        // Zero-byte file is truncation/corruption, not a fresh database (integrity audit).
        if (existsSync(path) && statSync(path).size === 0) {
            throw new WorkspaceCorruptionError('The SQLite workspace file is empty (zero bytes); it may have been truncated.');
        }
        try {
            prepareDatabase(path);
            this.#database = new DatabaseSync(path);
        } catch (error) {
            if (isSqliteCorruption(error)) throw new WorkspaceCorruptionError(error.message);
            throw error;
        }
        try {
            // Schema check before WAL conversion/chmod (integrity audit).
            assertSupportedSchemaVersion(this.#database);
            this.#secureFilePermissions();
            this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
            migrateSchemaV4(this.#database, this.#databasePath);
            migrateSchemaV5(this.#database, this.#databasePath);
            migrateSchemaV6(this.#database, this.#databasePath);
            migrateSchemaV7(this.#database, this.#databasePath);
            migrateSchemaV8(this.#database, this.#databasePath);
            migrateSchemaV9(this.#database, this.#databasePath);
            migrateSchemaV10(this.#database, this.#databasePath);
            migrateSchemaV11(this.#database, this.#databasePath);
            migrateSchemaV12(this.#database, this.#databasePath);
            migrateSchemaV13(this.#database, this.#databasePath);
            migrateSchemaV14(this.#database, this.#databasePath);
            migrateSchemaV15(this.#database, this.#databasePath);
            // Family-wealth registry (Mission 7): a separate singleton
            // table so the registry survives restart without touching the
            // schema-v13 workspace payload or its migrations. The record
            // itself is strictly validated by the server route before it
            // is stored; the table only enforces shape and size here.
            this.#database.exec(`CREATE TABLE IF NOT EXISTS family_wealth_record (
                singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );`);
            // Account links (Mission 9 sequence 5): same singleton
            // pattern, so links survive restart and browser-origin
            // change without touching the schema-v16 workspace
            // payload. The workspace payload still carries its
            // `accountLinks` copy for backup portability; the two
            // are reconciled by the append-only merge in
            // `apps/dashboard/account-linking.js`, never by silent
            // overwrite. The collection is strictly validated by
            // the server route before it is stored.
            this.#database.exec(`CREATE TABLE IF NOT EXISTS account_links_record (
                singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );`);
            this.#secureFilePermissions();
        } catch (error) {
            try { this.#database.close(); } catch { /* handle may already be unusable */ }
            // A corrupt/truncated file must fail closed with a recovery
            // pointer, never a raw SQLite error and never a silent
            // reinitialisation over the damaged file.
            if (isSqliteCorruption(error)) throw new WorkspaceCorruptionError(error.message);
            throw error;
        }
    }
    #secureFilePermissions() {
        if (process.platform === 'win32') return;
        for (const filePath of [this.#databasePath, this.#databasePath + '-wal', this.#databasePath + '-shm', this.#databasePath + '-journal']) if (existsSync(filePath)) chmodSync(filePath, 0o600);
    }
    getStatus() {
        const row = this.#database.prepare('SELECT schema_version, currency, updated_at, length(CAST(payload_json AS BLOB)) AS payload_bytes FROM workspace_snapshot WHERE singleton = 1').get();
        // Concurrency tokens for the two canonical side records a
        // restore also replaces. Announcing them lets a restore
        // prove, inside its transaction, that neither record moved
        // since the caller read status — a family/links save racing
        // the restore's pre-backup window then aborts the restore
        // instead of being silently overwritten (wave B).
        const familyRow = this.#database.prepare('SELECT updated_at FROM family_wealth_record WHERE singleton = 1').get();
        const linksRow = this.#database.prepare('SELECT updated_at FROM account_links_record WHERE singleton = 1').get();
        return { database: 'SQLite', configured: true, hasWorkspace: Boolean(row), schemaVersion: row?.schema_version ?? SCHEMA_VERSION,
            currency: row?.currency ?? CURRENCY, updatedAt: row?.updated_at ?? null, payloadBytes: row?.payload_bytes ?? 0, capacity: payloadCapacity(row?.payload_bytes ?? 0),
            familyWealthUpdatedAt: familyRow?.updated_at ?? null, accountLinksUpdatedAt: linksRow?.updated_at ?? null };
    }
    checkIntegrity() {
        // Full integrity_check (not quick_check): the workspace payload
        // is capped at 10 MiB, so the thorough scan — including index
        // content — is cheap, and quick_check can miss index corruption.
        // foreign_key_check is included so a future FK-bearing table is
        // covered without another call-site change.
        const messages = this.#database.prepare('PRAGMA integrity_check').all().map((row) => String(row.integrity_check));
        const foreignKeyViolations = this.#database.prepare('PRAGMA foreign_key_check').all()
            .map((row) => `foreign key violation in ${String(row.table)} row ${String(row.rowid)}`);
        const all = [...messages, ...foreignKeyViolations];
        return { ok: messages.length === 1 && messages[0] === 'ok' && foreignKeyViolations.length === 0, messages: all };
    }
    getWorkspace() {
        const row = this.#database.prepare('SELECT payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        if (!row) return null;
        let parsed; try { parsed = JSON.parse(row.payload_json); }
        catch { throw new Error('The saved SQLite workspace is unreadable. The database was not modified.'); }
        return { payload: validateWorkspacePayload(parsed), updatedAt: row.updated_at };
    }
    saveWorkspace(payload, expectedUpdatedAt = null) {
        const validated = validateWorkspacePayload(payload);
        if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt)))) throw new WorkspaceValidationError('Expected database version must be null or a valid saved timestamp.');
        const serialized = JSON.stringify(validated);
        assertWithinPayloadCap(serialized, 'workspace');
        let updatedAt = new Date().toISOString();
        this.#database.exec('BEGIN IMMEDIATE');
        try {
            const current = this.#database.prepare('SELECT updated_at FROM workspace_snapshot WHERE singleton = 1').get();
            if ((current?.updated_at ?? null) !== expectedUpdatedAt) throw new WorkspaceConflictError();
            if (current?.updated_at && updatedAt <= current.updated_at) updatedAt = new Date(Date.parse(current.updated_at) + 1).toISOString();
            this.#database.prepare(`INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at)
                VALUES (1, ?, ?, ?, ?) ON CONFLICT(singleton) DO UPDATE SET schema_version = excluded.schema_version,
                currency = excluded.currency, payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(SCHEMA_VERSION, CURRENCY, serialized, updatedAt);
            // Read the new row and build every receipt field under the same
            // write lock. A failed status read must roll back the candidate,
            // and a later writer must never supply this receipt's metadata.
            const receipt = this.#workspaceReceipt(validated, updatedAt);
            this.#secureFilePermissions();
            this.#database.exec('COMMIT');
            return receipt;
        } catch (error) { try { this.#database.exec('ROLLBACK'); } catch { /* COMMIT may already have landed; never mask the original error */ } throw error; }
    }
    #workspaceReceipt(validated, updatedAt) {
        const status = this.getStatus();
        return { ...status, updatedAt, recordCount: validated.records.length, goalCount: validated.goals.length,
            cashFlowTransactionCount: validated.cashFlowEntries.length, budgetCount: validated.budgets.length,
            historicalSnapshotCount: validated.historicalSnapshots.length, investmentAccountCount: validated.investmentAccounts.length,
            investmentInstrumentCount: validated.investmentInstruments.length, investmentTransactionCount: validated.investmentTransactions.length,
            investmentValuationCount: validated.investmentValuations.length, investmentCashAccountCount: validated.investmentCashAccounts.length,
            investmentCashMovementCount: validated.investmentCashMovements.length, investmentCashTransferCount: validated.investmentCashTransfers.length,
            investmentCashStatementCount: validated.investmentCashStatements.length,
            investmentAllocationPolicyCount: validated.investmentAllocationPolicies.length,
            investmentConcentrationPolicyCount: validated.investmentConcentrationPolicies.length,
            investmentExposureClassificationCount: validated.investmentExposureClassifications.length,
            investmentExposurePolicyCount: validated.investmentExposurePolicies.length,
            investmentDrawdownSnapshotCount: validated.investmentDrawdownSnapshots.length,
            investmentDrawdownCalendarCount: validated.investmentDrawdownCalendars.length,
            investmentStatementEvidenceCount: validated.investmentStatementEvidence.length,
            familyMemberCount: validated.familyMembers.length,
            familyInstitutionCount: validated.familyInstitutions.length,
            familyAccountCount: validated.familyAccounts.length,
            familyManualHoldingCount: validated.familyManualHoldings.length,
            familyLiabilityCount: validated.familyLiabilities.length,
            ledgerImportTemplateCount: validated.ledgerImportTemplates.length,
            ledgerPendingReviewItemCount: validated.ledgerPendingReviewQueue.length,
            ledgerReconciliationHistoryEntryCount: validated.ledgerReconciliationHistory.length,
            investmentCorporateActionCount: validated.investmentCorporateActions.length,
            accountLinkCount: validated.accountLinks.length,
            ledgerCorrectionProposalCount: validated.ledgerCorrectionProposals.length,
            ledgerReconciliationFindingCount: validated.ledgerReconciliationFindings.length,
            investmentLedgerImportOutcomeCount: validated.investmentLedgerImportOutcomes.length,
            investmentLedgerImportSessionCount: (validated.investmentLedgerImportSessions ?? []).length,
            ledgerReconciliationRunCount: (validated.ledgerReconciliationRuns ?? []).length,
            accountConnectionCount: validated.accountConnections?.connections.length ?? null,
            accountSyncRunCount: validated.accountSyncHistory?.runs.length ?? null,
            dashboardImportHistoryEntryCount: validated.dashboardImportHistory?.length ?? null,
            insurancePolicyCount: validated.insurancePolicies?.length ?? null,
            estateNominationCount: validated.estateNominations?.length ?? null,
            familyObligationCount: validated.familyObligations?.length ?? null,
            illiquidAssetCount: validated.illiquidAssets?.length ?? null,
            instrumentClassificationCount: validated.instrumentClassifications?.length ?? null,
            sharedAssetCount: validated.consolidatedFamilyWealthRecords?.sharedAssets.length ?? null,
            sharedLiabilityCount: validated.consolidatedFamilyWealthRecords?.sharedLiabilities.length ?? null,
            interFamilyBalanceCount: validated.consolidatedFamilyWealthRecords?.interFamilyBalances.length ?? null,
            aiExplanationCount: validated.aiResearchRecords?.explanations.length ?? null,
            aiRecommendationCount: validated.aiResearchRecords?.recommendations.length ?? null,
            selectedAiProvider: validated.aiProviderSelection?.selectedProvider ?? null,
            aiSelectedProvider: validated.aiProviderSelection?.selectedProvider ?? null,
            marketIntelligenceRunCount: validated.marketIntelligenceRecords?.runs.length ?? null,
            marketIntelligenceIdeaCount: validated.marketIntelligenceRecords?.ideas.length ?? null,
            marketIntelligenceRecordCount: validated.marketIntelligenceRecords
                ? workspaceCollectionCounts(validated).marketIntelligenceRecords : null,
            fireSimulationRunCount: validated.fireSimulationRecords?.runs.length ?? null,
            latestFireSimulationAsOfDate: validated.fireSimulationRecords?.runs.at(-1)?.input.asOfDate ?? null,
            lastSuccessfulRestoreAt: validated.restoreDrillRecord?.restoredAt ?? null,
            lastSuccessfulRestoreSource: validated.restoreDrillRecord?.source ?? null };
    }
    getFamilyWealth() {
        const row = this.#database.prepare('SELECT payload_json, updated_at FROM family_wealth_record WHERE singleton = 1').get();
        if (!row) return null;
        let parsed; try { parsed = JSON.parse(row.payload_json); }
        catch { throw new Error('The saved family-wealth record is unreadable. The database was not modified.'); }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
            || parsed.format !== 'pfo-family-wealth-record-v1' || parsed.version !== 1) {
            throw new Error('The saved family-wealth record has an unsupported format. The database was not modified.');
        }
        return { record: parsed, updatedAt: row.updated_at };
    }
    saveFamilyWealth(record, expectedUpdatedAt = null) {
        if (!record || typeof record !== 'object' || Array.isArray(record)
            || record.format !== 'pfo-family-wealth-record-v1' || record.version !== 1) {
            throw new WorkspaceValidationError('Family-wealth record must be a validated pfo-family-wealth-record-v1 document.');
        }
        if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt)))) throw new WorkspaceValidationError('Expected database version must be null or a valid saved timestamp.');
        const serialized = JSON.stringify(record);
        assertWithinPayloadCap(serialized, 'family-wealth record');
        let updatedAt = new Date().toISOString();
        this.#database.exec('BEGIN IMMEDIATE');
        try {
            const current = this.#database.prepare('SELECT updated_at FROM family_wealth_record WHERE singleton = 1').get();
            if ((current?.updated_at ?? null) !== expectedUpdatedAt) throw new WorkspaceConflictError('The family-wealth record changed since this browser last read it. Refresh and review the latest record before saving again.');
            if (current?.updated_at && updatedAt <= current.updated_at) updatedAt = new Date(Date.parse(current.updated_at) + 1).toISOString();
            this.#database.prepare(`INSERT INTO family_wealth_record (singleton, payload_json, updated_at)
                VALUES (1, ?, ?) ON CONFLICT(singleton) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(serialized, updatedAt);
            this.#secureFilePermissions(); this.#database.exec('COMMIT');
        } catch (error) { try { this.#database.exec('ROLLBACK'); } catch { /* COMMIT may already have landed; never mask the original error */ } throw error; }
        return { updatedAt, memberCount: record.members.length, institutionCount: record.institutions.length,
            accountCount: record.accounts.length, manualHoldingCount: record.manualHoldings.length,
            liabilityCount: Array.isArray(record.liabilities) ? record.liabilities.length : null,
            asOf: record.asOf, currency: record.currency };
    }
    getAccountLinks() {
        const row = this.#database.prepare('SELECT payload_json, updated_at FROM account_links_record WHERE singleton = 1').get();
        if (!row) return null;
        let parsed; try { parsed = JSON.parse(row.payload_json); }
        catch { throw new Error('The saved account-links record is unreadable. The database was not modified.'); }
        if (!Array.isArray(parsed)) {
            throw new Error('The saved account-links record has an unsupported format. The database was not modified.');
        }
        return { accountLinks: parsed, updatedAt: row.updated_at };
    }
    saveAccountLinks(accountLinks, expectedUpdatedAt = null) {
        if (!Array.isArray(accountLinks)) {
            throw new WorkspaceValidationError('Account links must be a validated collection array.');
        }
        if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt)))) throw new WorkspaceValidationError('Expected database version must be null or a valid saved timestamp.');
        const serialized = JSON.stringify(accountLinks);
        assertWithinPayloadCap(serialized, 'account-links record');
        let updatedAt = new Date().toISOString();
        this.#database.exec('BEGIN IMMEDIATE');
        try {
            const current = this.#database.prepare('SELECT updated_at FROM account_links_record WHERE singleton = 1').get();
            if ((current?.updated_at ?? null) !== expectedUpdatedAt) throw new WorkspaceConflictError('The account-links record changed since this browser last read it. Refresh and review the latest links before saving again.');
            if (current?.updated_at && updatedAt <= current.updated_at) updatedAt = new Date(Date.parse(current.updated_at) + 1).toISOString();
            this.#database.prepare(`INSERT INTO account_links_record (singleton, payload_json, updated_at)
                VALUES (1, ?, ?) ON CONFLICT(singleton) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(serialized, updatedAt);
            this.#secureFilePermissions(); this.#database.exec('COMMIT');
        } catch (error) { try { this.#database.exec('ROLLBACK'); } catch { /* COMMIT may already have landed; never mask the original error */ } throw error; }
        return { updatedAt, accountLinkCount: accountLinks.length,
            linkedCount: accountLinks.filter((link) => link?.status === 'linked').length };
    }
    /**
     * Restore a complete validated workspace payload atomically
     * (Mission 9 sequence 8; wave B atomicity): the workspace
     * snapshot, the canonical family-wealth record derived from its
     * registry collections (liabilities included) and the
     * account-links record are written in one transaction, so a
     * failure rolls back all three and the previous state survives
     * untouched. Everything that can be checked is checked BEFORE
     * the transaction opens — payload, family-record structure and
     * its exact agreement with the payload registry, serialized
     * sizes, and the shape of every concurrency token — and the
     * result object is built before COMMIT, so nothing after the
     * commit can throw and misreport a landed restore as failed.
     * Restore is an explicit operator-confirmed replace: account
     * links become exactly the backup's collection (tombstones
     * included), bypassing the extend-only merge that guards
     * ordinary saves against stale browsers. Optional collections
     * absent from the backup are preserved from the stored
     * snapshot, matching the established older-backup semantics.
     * The caller strict-validates `familyRecord` with the models
     * parser before calling.
     *
     * `expectedSideRecords` optionally pins the family-wealth and
     * account-links concurrency tokens (`familyWealthUpdatedAt` /
     * its alias `familyUpdatedAt`, and `accountLinksUpdatedAt`;
     * each null when no record exists). Those records have their
     * own save endpoints and do not advance the workspace
     * timestamp, so without this check a family/links save landing
     * while the caller creates the (asynchronous) pre-restore
     * backup would be silently overwritten by the restore and
     * might not even be in that backup. Every token present is
     * checked inside the transaction; a mismatch refuses the whole
     * restore. Omitting a token keeps the established
     * workspace-token-only behaviour for direct callers.
     */
    restoreWorkspace(payload, familyRecord, expectedUpdatedAt = null, expectedSideRecords = null) {
        const validated = validateWorkspacePayload(payload, { forRestore: true });
        assertRestoreFamilyRecord(familyRecord, validated);
        assertExpectedTimestamp(expectedUpdatedAt, 'database');
        const sideRecords = expectedSideRecords !== null
            && typeof expectedSideRecords === 'object' ? expectedSideRecords : {};
        // Both token namings are honoured and every present token
        // is enforced, so a caller pinning either spelling gets the
        // same fail-closed check.
        const familyTokens = ['familyWealthUpdatedAt', 'familyUpdatedAt']
            .filter((key) => Object.hasOwn(sideRecords, key))
            .map((key) => sideRecords[key]);
        const linksTokens = Object.hasOwn(sideRecords, 'accountLinksUpdatedAt')
            ? [sideRecords.accountLinksUpdatedAt] : [];
        for (const token of familyTokens) assertExpectedTimestamp(token, 'family-wealth record');
        for (const token of linksTokens) assertExpectedTimestamp(token, 'account-links record');
        const serializedFamily = JSON.stringify(familyRecord);
        assertWithinPayloadCap(serializedFamily, 'restored family-wealth record');
        assertWithinPayloadCap(JSON.stringify(validated.accountLinks), 'restored account-links record');
        let updatedAt = new Date().toISOString();
        this.#database.exec('BEGIN IMMEDIATE');
        try {
            const current = this.#database.prepare('SELECT payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
            if ((current?.updated_at ?? null) !== expectedUpdatedAt) throw new WorkspaceConflictError('The SQLite workspace changed since this browser last read it. Review the latest snapshot before restoring over it.');
            const currentFamily = this.#database.prepare('SELECT updated_at FROM family_wealth_record WHERE singleton = 1').get();
            const currentLinks = this.#database.prepare('SELECT updated_at FROM account_links_record WHERE singleton = 1').get();
            for (const token of familyTokens) {
                if ((currentFamily?.updated_at ?? null) !== token) {
                    throw new WorkspaceConflictError('The family-wealth record changed since this browser last read it. Review the latest registry before restoring over it.');
                }
            }
            for (const token of linksTokens) {
                if ((currentLinks?.updated_at ?? null) !== token) {
                    throw new WorkspaceConflictError('The account-links record changed since this browser last read it. Review the latest links before restoring over them.');
                }
            }
            // The announced token must strictly advance past every
            // record it replaces, even under a same-millisecond or
            // backwards clock, so no listener can mistake the
            // restored state for the state it replaces, and the
            // family/links concurrency tokens never move backwards.
            for (const previous of [current?.updated_at, currentFamily?.updated_at, currentLinks?.updated_at]) {
                if (previous && updatedAt <= previous) updatedAt = new Date(Date.parse(previous) + 1).toISOString();
            }
            const restored = { ...validated };
            if (current) {
                let stored = null;
                try { stored = JSON.parse(current.payload_json); } catch {
                    throw new WorkspaceValidationError('Stored workspace is corrupt; restore refused rather than silently dropping preserved collections.');
                }
                if (stored) {
                    for (const key of WORKSPACE_OPTIONAL_COLLECTION_KEYS) {
                        if (restored[key] === undefined && stored[key] !== undefined) restored[key] = stored[key];
                    }
                }
            }
            // Re-validate after preservation so nothing unvalidated is stored.
            const finalPayload = validateWorkspacePayload(restored, { forRestore: true });
            const serialized = JSON.stringify(finalPayload);
            assertWithinPayloadCap(serialized, 'restored workspace');
            const serializedLinks = JSON.stringify(finalPayload.accountLinks);
            assertWithinPayloadCap(serializedLinks, 'restored account-links record');
            // Build the complete result before COMMIT: after the
            // commit there is no fallible work left, so a returned
            // success always means the restore landed and a thrown
            // error always means it did not.
            const result = {
                updatedAt, schemaVersion: SCHEMA_VERSION,
                collectionCounts: workspaceCollectionCounts(finalPayload),
                familyMemberCount: familyRecord.members.length,
                familyLiabilityCount: familyRecord.liabilities.length,
                accountLinkCount: finalPayload.accountLinks.length,
                familyWealthUpdatedAt: updatedAt,
                accountLinksUpdatedAt: updatedAt,
            };
            this.#database.prepare(`INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at)
                VALUES (1, ?, ?, ?, ?) ON CONFLICT(singleton) DO UPDATE SET schema_version = excluded.schema_version,
                currency = excluded.currency, payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(SCHEMA_VERSION, CURRENCY, serialized, updatedAt);
            this.#database.prepare(`INSERT INTO family_wealth_record (singleton, payload_json, updated_at)
                VALUES (1, ?, ?) ON CONFLICT(singleton) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(serializedFamily, updatedAt);
            this.#database.prepare(`INSERT INTO account_links_record (singleton, payload_json, updated_at)
                VALUES (1, ?, ?) ON CONFLICT(singleton) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
                .run(serializedLinks, updatedAt);
            this.#secureFilePermissions();
            this.#database.exec('COMMIT');
            return result;
        } catch (error) {
            // Roll back without masking the original failure: if the
            // error came from COMMIT itself there may be no active
            // transaction left, and a secondary "cannot rollback"
            // error must never replace the real cause.
            try { this.#database.exec('ROLLBACK'); } catch { /* no active transaction */ }
            throw error;
        }
    }
    async createOnlineBackup() {
        if (!this.getWorkspace()) throw new Error('No committed SQLite workspace exists to back up.');
        const backupDirectory = this.#databasePath + '.backups';
        mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
        if (process.platform !== 'win32') chmodSync(backupDirectory, 0o700);
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `pfo-os-sqlite-${timestamp}-${randomUUID()}.sqlite`;
        const destinationPath = join(backupDirectory, filename);
        const temporaryPath = join(backupDirectory, `.${filename}.tmp`);
        let verificationDatabase;
        try {
            prepareDatabase(temporaryPath);
            await sqliteBackup(this.#database, temporaryPath, { rate: 100 });
            verificationDatabase = new DatabaseSync(temporaryPath);
            const messages = verificationDatabase.prepare('PRAGMA integrity_check').all().map((row) => String(row.integrity_check));
            if (messages.length !== 1 || messages[0] !== 'ok') throw new Error('SQLite backup integrity verification failed.');
            const row = verificationDatabase.prepare('SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
            if (!row || row.schema_version !== SCHEMA_VERSION || row.currency !== CURRENCY) throw new Error('SQLite backup does not contain a schema-v16 workspace.');
            const payload = validateWorkspacePayload(JSON.parse(row.payload_json));
            // The backup is a copy of the whole database file, so the
            // family-wealth record travels with it: verify it too, when
            // one is present, instead of handing the operator a backup
            // whose registry row is unreadable. A missing table (a
            // database created before the registry existed) is not a
            // failure — only a present-but-unreadable record is.
            const familyTable = verificationDatabase.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'family_wealth_record'").get();
            if (familyTable) {
                const familyRow = verificationDatabase.prepare('SELECT payload_json FROM family_wealth_record WHERE singleton = 1').get();
                if (familyRow) {
                    let familyParsed;
                    try {
                        familyParsed = JSON.parse(familyRow.payload_json);
                    } catch {
                        throw new Error('SQLite backup family-wealth record is unreadable.');
                    }
                    if (!familyParsed || typeof familyParsed !== 'object' || Array.isArray(familyParsed)
                        || familyParsed.format !== 'pfo-family-wealth-record-v1' || familyParsed.version !== 1) {
                        throw new Error('SQLite backup family-wealth record has an unsupported format.');
                    }
                }
            }
            // Same rule for the account-links record (Mission 9
            // sequence 5): present-but-unreadable fails verification.
            const linksTable = verificationDatabase.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'account_links_record'").get();
            if (linksTable) {
                const linksRow = verificationDatabase.prepare('SELECT payload_json FROM account_links_record WHERE singleton = 1').get();
                if (linksRow) {
                    let linksParsed;
                    try {
                        linksParsed = JSON.parse(linksRow.payload_json);
                    } catch {
                        throw new Error('SQLite backup account-links record is unreadable.');
                    }
                    if (!Array.isArray(linksParsed)) {
                        throw new Error('SQLite backup account-links record has an unsupported format.');
                    }
                }
            }
            verificationDatabase.close(); verificationDatabase = undefined;
            const descriptor = openSync(temporaryPath, 'r+');
            try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
            if (process.platform !== 'win32') chmodSync(temporaryPath, 0o600);
            renameSync(temporaryPath, destinationPath);
            if (process.platform !== 'win32') {
                const directoryDescriptor = openSync(backupDirectory, 'r');
                try { fsyncSync(directoryDescriptor); } finally { closeSync(directoryDescriptor); }
            }
            const file = statSync(destinationPath);
            return {
                filename, directory: backupDirectory, path: destinationPath, bytes: file.size,
                updatedAt: row.updated_at, schemaVersion: SCHEMA_VERSION,
                collectionCounts: {
                    records: payload.records.length, goals: payload.goals.length, cashFlowEntries: payload.cashFlowEntries.length,
                    budgets: payload.budgets.length, historicalSnapshots: payload.historicalSnapshots.length,
                    investmentAccounts: payload.investmentAccounts.length, investmentInstruments: payload.investmentInstruments.length,
                    investmentTransactions: payload.investmentTransactions.length, investmentValuations: payload.investmentValuations.length,
                    investmentCashAccounts: payload.investmentCashAccounts.length, investmentCashMovements: payload.investmentCashMovements.length,
                    investmentCashTransfers: payload.investmentCashTransfers.length, investmentCashStatements: payload.investmentCashStatements.length,
                    investmentAllocationPolicies: payload.investmentAllocationPolicies.length,
                    investmentConcentrationPolicies: payload.investmentConcentrationPolicies.length,
                    investmentExposureClassifications: payload.investmentExposureClassifications.length,
                    investmentExposurePolicies: payload.investmentExposurePolicies.length,
                    investmentDrawdownSnapshots: payload.investmentDrawdownSnapshots.length,
                    investmentDrawdownCalendars: payload.investmentDrawdownCalendars.length,
                    investmentStatementEvidence: payload.investmentStatementEvidence.length,
                    familyMembers: payload.familyMembers.length,
                    familyInstitutions: payload.familyInstitutions.length,
                    familyAccounts: payload.familyAccounts.length,
                    familyManualHoldings: payload.familyManualHoldings.length,
                    familyLiabilities: payload.familyLiabilities.length,
                    ledgerImportTemplates: payload.ledgerImportTemplates.length,
                    ledgerPendingReviewQueue: payload.ledgerPendingReviewQueue.length,
                    ledgerReconciliationHistory: payload.ledgerReconciliationHistory.length,
                    investmentCorporateActions: payload.investmentCorporateActions.length,
                    accountLinks: payload.accountLinks.length,
                    ledgerCorrectionProposals: payload.ledgerCorrectionProposals.length,
                    ledgerReconciliationFindings: payload.ledgerReconciliationFindings.length,
                    investmentLedgerImportOutcomes: payload.investmentLedgerImportOutcomes.length,
                    ...(payload.investmentLedgerImportSessions === undefined
                        ? {}
                        : { investmentLedgerImportSessions: payload.investmentLedgerImportSessions.length }),
                    ...(payload.ledgerReconciliationRuns === undefined
                        ? {}
                        : { ledgerReconciliationRuns: payload.ledgerReconciliationRuns.length }),
                    ...(payload.ledgerFindingEvidence === undefined
                        ? {}
                        : { ledgerFindingEvidence: payload.ledgerFindingEvidence.length }),
                    ...(payload.accountConnections === undefined
                        ? {}
                        : { accountConnections: payload.accountConnections.connections.length }),
                    ...(payload.accountSyncHistory === undefined
                        ? {}
                        : { accountSyncHistory: payload.accountSyncHistory.runs.length }),
                    ...(payload.dashboardImportHistory === undefined
                        ? {}
                        : { dashboardImportHistory: payload.dashboardImportHistory.length }),
                    ...(payload.insurancePolicies === undefined
                        ? {}
                        : { insurancePolicies: payload.insurancePolicies.length }),
                    ...(payload.estateNominations === undefined
                        ? {}
                        : { estateNominations: payload.estateNominations.length }),
                    ...(payload.familyObligations === undefined
                        ? {}
                        : { familyObligations: payload.familyObligations.length }),
                    ...(payload.illiquidAssets === undefined
                        ? {}
                        : { illiquidAssets: payload.illiquidAssets.length }),
                    ...(payload.instrumentClassifications === undefined
                        ? {}
                        : { instrumentClassifications: payload.instrumentClassifications.length }),
                    // Always carried by current payload assembly (empty
                    // records when none recorded), so the online-backup
                    // collection tripwire is 37: 33 required + sessions +
                    // runs + dashboardImportHistory + this collection.
                    ...(payload.consolidatedFamilyWealthRecords === undefined
                        ? {}
                        : { consolidatedFamilyWealthRecords: payload.consolidatedFamilyWealthRecords.sharedAssets.length
                            + payload.consolidatedFamilyWealthRecords.sharedLiabilities.length
                            + payload.consolidatedFamilyWealthRecords.interFamilyBalances.length }),
                    // Optional, absent-preserved: only counted when present,
                    // so the online-backup tripwire stays 37.
                    ...(payload.aiResearchRecords === undefined
                        ? {}
                        : { aiResearchRecords: payload.aiResearchRecords.explanations.length
                            + payload.aiResearchRecords.recommendations.length }),
                    // Optional, absent-preserved: only counted (as the
                    // one selection document) when present, so the
                    // online-backup tripwire stays 37 for payloads
                    // that never carried a selection.
                    ...(payload.aiProviderSelection === undefined
                        ? {}
                        : { aiProviderSelection: 1 }),
                    // Optional, absent-preserved: only counted when
                    // present, so the tripwire stays 37 otherwise.
                    ...(payload.marketIntelligenceRecords === undefined
                        ? {}
                        : { marketIntelligenceRecords: workspaceCollectionCounts(payload).marketIntelligenceRecords }),
                    // Optional, absent-preserved: only counted when
                    // present, so the tripwire stays 37 otherwise.
                    ...(payload.fireSimulationRecords === undefined
                        ? {}
                        : { fireSimulationRecords: payload.fireSimulationRecords.runs.length }),
                    // Optional, absent-preserved: only counted (as
                    // the one record document) when present, so the
                    // tripwire stays 37 otherwise.
                    ...(payload.restoreDrillRecord === undefined
                        ? {}
                        : { restoreDrillRecord: 1 }),
                    // Optional, absent-preserved: only counted when
                    // present, so the tripwire is unchanged otherwise.
                    ...(payload.smallcasePpfNpsRecords === undefined
                        ? {}
                        : { smallcasePpfNpsRecords: workspaceCollectionCounts(payload).smallcasePpfNpsRecords }),
                    // Optional, absent-preserved: only counted when
                    // present, so the tripwire is unchanged otherwise.
                    ...(payload.contextPackBridgeRecords === undefined
                        ? {}
                        : { contextPackBridgeRecords: workspaceCollectionCounts(payload).contextPackBridgeRecords }),
                    ...(payload.coverageGapInputs === undefined
                        ? {}
                        : { coverageGapInputs: workspaceCollectionCounts(payload).coverageGapInputs })
                }
            };
        } catch (error) {
            try { verificationDatabase?.close(); } catch { /* preserve original error */ }
            for (const candidate of [temporaryPath, temporaryPath + '-wal', temporaryPath + '-shm', temporaryPath + '-journal']) {
                try { unlinkSync(candidate); } catch { /* temporary artifact may not exist */ }
            }
            throw error;
        }
    }
    close() {
        // Idempotent: server shutdown paths (signal handler, server
        // 'close' listener, startup-failure cleanup) can race, and a
        // throw here would mask the original shutdown reason. The WAL
        // checkpoint is best-effort so a clean stop leaves a single
        // self-contained database file; committed data is already
        // durable under synchronous=FULL either way.
        if (this.#closed) return;
        this.#closed = true;
        try { this.#database.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* closing anyway */ }
        try { this.#database.close(); } catch { /* already closed by SQLite */ }
    }
}
