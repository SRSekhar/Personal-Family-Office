/**
 * Mission 8 backup/restore acceptance — the mission's 9 steps, all automated.
 *
 * Every fixture is synthetic (see fixtures.mjs and the model builders
 * below). No live market data, no real household records. The ledger
 * collections are built with the `@pfo/models` creators and serializers,
 * so the dashboard mirror validators are checked against genuine model
 * output, not hand-written shapes.
 *
 * The two backup systems are exercised separately and together:
 * - the SQLite workspace backup (schema v16, with the three ledger
 *   collections and the five Mission 9 collections) via `WorkspaceDatabase.createOnlineBackup`;
 * - the managed backtesting bundle (format v4, with the
 *   account-integration documents) via `BacktestDatasetStore`.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';
import {
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncRun,
} from '@pfo/accounts';
import {
    AccountIntegrationWorkspace,
    BacktestDatasetStore,
    importBacktestDatasetCsv,
} from '@pfo/backtesting';
import {
    Currency,
    InvestmentTransactionType,
    Money,
    appendLedgerImportTemplateToCollection,
    appendLedgerPendingReviewItemToQueue,
    appendLedgerReconciliationHistoryEntry,
    createLedgerImportTemplate,
    createLedgerImportTemplateCollection,
    createLedgerPendingReviewItem,
    createLedgerPendingReviewQueue,
    createLedgerReconciliationHistory,
    createLedgerReconciliationHistoryEntry,
    serializeLedgerImportTemplateCollection,
    serializeLedgerPendingReviewQueue,
    serializeLedgerReconciliationHistory,
} from '@pfo/models';
import { WorkspaceDatabase } from '../../scripts/dashboard/workspace-database.mjs';
import {
    OHLCV_CSV,
    makeTempRoot,
    ohlcvMetadata,
    removeTempRoot,
    workspacePayload,
} from './fixtures.mjs';

const SOURCE_NAME = 'Synthetic broker statement';
const CREATED_AT = new Date('2026-12-01T04:00:00.000Z');

const roots = [];
const databases = [];
const stores = [];
const accountWorkspaces = [];

afterEach(async () => {
    for (const store of stores.splice(0)) store.close();
    for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
    for (const workspace of accountWorkspaces.splice(0)) workspace.close();
    for (const root of roots.splice(0)) await removeTempRoot(root);
});

async function tempRoot(prefix) {
    const root = await makeTempRoot(prefix);
    roots.push(root);
    return root;
}

/** Ledger collections built with the model creators, returned as plain JSON arrays. */
function ledgerCollections() {
    const template = createLedgerImportTemplate({
        templateId: 'template-1',
        name: 'Synthetic Broker',
        providerId: 'synthetic-broker',
        providerName: 'Synthetic Broker',
        mapping: {
            accountId: 'account-1', currency: Currency.INR, dateColumn: 'TradeDate',
            dateFormat: 'dd-mmm-yyyy', instrumentColumn: 'Symbol', externalReferenceColumn: 'OrderId',
            sideColumn: 'Side', quantityColumn: 'Qty', unitPriceColumn: 'Price', amountColumn: 'Amount',
        },
        createdAt: CREATED_AT,
        createdBy: 'operator-1',
    });
    const templates = JSON.parse(serializeLedgerImportTemplateCollection(
        appendLedgerImportTemplateToCollection(
            createLedgerImportTemplateCollection({ sourceName: SOURCE_NAME, createdAt: CREATED_AT }),
            template,
        ),
    )).templates;
    const candidate = {
        id: 'tx-review-0001', accountId: 'account-1', instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase, quantity: 10,
        unitPrice: new Money(100, Currency.INR), cashAmount: new Money(-1000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'), recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        externalReference: 'EXT-tx-review-0001',
    };
    const pendingItem = createLedgerPendingReviewItem({
        itemId: 'review-0001', candidate, sourceName: SOURCE_NAME, sourceRowIndex: 0,
        templateId: 'template-1', importBatchId: 'batch-1', createdAt: CREATED_AT, createdBy: 'operator-1',
    });
    const queue = JSON.parse(serializeLedgerPendingReviewQueue(
        appendLedgerPendingReviewItemToQueue(
            createLedgerPendingReviewQueue({ sourceName: SOURCE_NAME, createdAt: CREATED_AT }),
            pendingItem,
        ),
    )).items;
    const historyEntry = createLedgerReconciliationHistoryEntry({
        entryId: 'history-1', reportKind: 'income', asOf: new Date('2026-01-31T00:00:00.000Z'),
        generatedAt: new Date('2026-02-01T00:00:00.000Z'), sourceName: SOURCE_NAME,
        status: 'reconciled', transactionCount: 5, findingCount: 0, mismatchCount: 0,
        unmatchedCount: 0, ambiguousCount: 0, reportText: 'Synthetic income reconciliation report.',
    });
    const history = JSON.parse(serializeLedgerReconciliationHistory(
        appendLedgerReconciliationHistoryEntry(
            createLedgerReconciliationHistory({ sourceName: SOURCE_NAME, createdAt: CREATED_AT }),
            historyEntry,
        ),
    )).entries;
    return { templates, queue, history };
}

function sourcePayload() {
    const { templates, queue, history } = ledgerCollections();
    return workspacePayload({
        schemaVersion: 16,
        investmentTransactions: [{
            id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -200, currency: 'INR' }, quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z',
        }],
        ledgerImportTemplates: templates,
        ledgerPendingReviewQueue: queue,
        ledgerReconciliationHistory: history,
    });
}

function accountConnection() {
    return createAccountConnection({
        connectionId: 'conn-1', providerId: 'kite-connect', providerName: 'Zerodha Kite Connect',
        familyAccountId: 'family-acc-1', providerAccountId: 'kite:AB1234',
        displayName: 'Zerodha Kite — Test User', kind: 'broker', currency: 'INR',
        createdAt: new Date('2026-12-01T09:00:00.000Z'),
    });
}

function syncRun(runId) {
    return createAccountSyncRun({
        runId, connectionId: 'conn-1', providerId: 'kite-connect',
        startedAt: new Date('2026-12-01T09:00:00.000Z'), finishedAt: new Date('2026-12-01T09:00:05.000Z'),
        status: 'succeeded', accountsDiscovered: 1, holdingsFetched: 2, transactionsFetched: 2,
        transactionsImported: 2, transactionsRejected: 0, duplicatesSkipped: 0, proposalsCreated: 0, errors: [],
    });
}

/** Steps 1–3: source workspace + managed store with data, then both backups. */
async function buildSource(root) {
    const payload = sourcePayload();
    const database = new WorkspaceDatabase(join(root, 'workspace.sqlite'));
    databases.push(database);
    const saved = database.saveWorkspace(payload);
    const backup = await database.createOnlineBackup();

    const store = new BacktestDatasetStore({
        catalogPath: join(root, 'catalog', 'datasets.sqlite'),
        artifactDirectory: join(root, 'artifacts'),
        accountIntegrationDirectory: join(root, 'account-integration'),
    });
    stores.push(store);
    const dataset = importBacktestDatasetCsv(OHLCV_CSV, ohlcvMetadata());
    await store.importDataset(dataset, Buffer.from(OHLCV_CSV, 'utf8'));
    const accountWorkspace = new AccountIntegrationWorkspace({ directory: join(root, 'account-integration') });
    accountWorkspaces.push(accountWorkspace);
    accountWorkspace.saveConnections(createAccountConnectionCollection(
        [accountConnection()], new Date('2026-12-01T09:00:00.000Z'),
    ));
    accountWorkspace.appendSyncRun(syncRun('run-1'));
    accountWorkspace.appendSyncRun(syncRun('run-2'));
    const bundlePath = join(root, 'managed-bundle');
    const bundleResult = await store.createBackup(bundlePath);
    return { payload, saved, backup, store, dataset, accountWorkspace, bundlePath, bundleResult };
}

describe('Mission 8 backup/restore acceptance (9 steps)', () => {
    it('steps 1–6: records, templates and pending-review data back up and restore identically', async () => {
        const root = await tempRoot('pfo-m8-acceptance-');
        // Steps 1–3: create records, templates/pending-review records, generate backups.
        const { payload, backup, dataset, accountWorkspace, bundlePath } = await buildSource(root);
        expect(backup.schemaVersion).toBe(16);
        expect(backup.collectionCounts).toMatchObject({
            records: 2, investmentTransactions: 1,
            ledgerImportTemplates: 1, ledgerPendingReviewQueue: 1, ledgerReconciliationHistory: 1,
            investmentCorporateActions: 0, accountLinks: 0, ledgerCorrectionProposals: 0,
            ledgerReconciliationFindings: 0, investmentLedgerImportOutcomes: 0,
        });
        const bundleManifest = JSON.parse(await readFile(join(bundlePath, 'manifest.json'), 'utf8'));
        expect(bundleManifest.formatVersion).toBe(4);
        expect(bundleManifest.accountConnections.connectionCount).toBe(1);
        expect(bundleManifest.accountSyncHistory.runCount).toBe(2);

        // Step 4: restore into clean databases.
        const restoredDatabase = new WorkspaceDatabase(backup.path);
        databases.push(restoredDatabase);
        const restoredPayload = restoredDatabase.getWorkspace().payload;
        const restoreRoot = join(root, 'managed-restored');
        const restoredStore = await BacktestDatasetStore.restoreBackup(bundlePath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
        });
        stores.push(restoredStore);
        const restoredAccountWorkspace = new AccountIntegrationWorkspace({
            directory: join(restoreRoot, 'account-integration'),
        });
        accountWorkspaces.push(restoredAccountWorkspace);

        // Step 5: source vs restored records are identical.
        expect(restoredPayload.records).toEqual(payload.records);
        expect(restoredPayload.investmentTransactions).toEqual(payload.investmentTransactions);
        expect(restoredPayload.ledgerImportTemplates).toEqual(payload.ledgerImportTemplates);
        expect(restoredPayload.ledgerPendingReviewQueue).toEqual(payload.ledgerPendingReviewQueue);
        expect(restoredPayload.ledgerReconciliationHistory).toEqual(payload.ledgerReconciliationHistory);
        expect(await restoredStore.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(restoredAccountWorkspace.loadConnections()).toEqual(accountWorkspace.loadConnections());
        expect(restoredAccountWorkspace.loadSyncHistory()).toEqual(accountWorkspace.loadSyncHistory());

        // Step 6: audit history and reconciliation history survive.
        expect(restoredPayload.ledgerPendingReviewQueue[0].history)
            .toEqual(payload.ledgerPendingReviewQueue[0].history);
        expect(restoredPayload.ledgerPendingReviewQueue[0].history[0]).toMatchObject({
            action: 'created', by: 'operator-1', at: '2026-12-01T04:00:00.000Z',
        });
        expect(restoredPayload.ledgerReconciliationHistory[0].reportDigest)
            .toBe(payload.ledgerReconciliationHistory[0].reportDigest);
        expect(restoredAccountWorkspace.loadSyncHistory().runs.map((item) => item.runId))
            .toEqual(['run-1', 'run-2']);
        expect(await restoredStore.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: { present: true, valid: true, connectionCount: 1, runCount: 2 },
        });
    });

    it('step 7: a corrupted backup is rejected and the source is untouched', async () => {
        const root = await tempRoot('pfo-m8-corrupt-');
        const { payload, backup, store, bundlePath } = await buildSource(root);

        // Corrupt the SQLite backup copy: the source database must keep working.
        // Damage the stored payload itself (not an arbitrary file offset):
        // the payload JSON text is embedded in the file, so corrupting bytes
        // inside a known payload key deterministically breaks the snapshot,
        // whatever the page layout. (Corrupting the file midpoint used to
        // work, but the v16 payload shifted the layout so the midpoint now
        // lands in unused page space and the copy still opens — a test
        // artefact, not a product defect.)
        const corruptedSqlite = join(root, 'corrupted.sqlite');
        await copyFile(backup.path, corruptedSqlite);
        const bytes = await readFile(corruptedSqlite);
        const payloadMarker = Buffer.from('"ledgerReconciliationHistory"', 'utf8');
        const payloadAt = bytes.indexOf(payloadMarker);
        if (payloadAt < 0) throw new Error('Corruption fixture could not find the stored workspace payload in the backup copy.');
        bytes.fill(0xff, payloadAt, payloadAt + 64);
        await writeFile(corruptedSqlite, bytes);
        let rejected = false;
        let damaged = null;
        try {
            damaged = new WorkspaceDatabase(corruptedSqlite);
            databases.push(damaged);
            try {
                damaged.getWorkspace();
            } catch {
                rejected = true;
            }
        } catch {
            rejected = true;
        } finally {
            if (damaged) {
                try { damaged.close(); } catch { /* already closed */ }
                databases.splice(databases.indexOf(damaged), 1);
            }
        }
        expect(rejected).toBe(true);
        expect(store.listDatasets()).toHaveLength(1);
        expect(payload.records).toHaveLength(2);

        // Corrupt the managed bundle manifest digest: restore must refuse it.
        const bundleManifest = JSON.parse(await readFile(join(bundlePath, 'manifest.json'), 'utf8'));
        bundleManifest.catalogSha256 = createHash('sha256').update('forged').digest('hex');
        await writeFile(join(bundlePath, 'manifest.json'), JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');
        const restoreRoot = join(root, 'corrupt-restored');
        await expect(BacktestDatasetStore.restoreBackup(bundlePath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
        })).rejects.toThrow(/digest verification failed/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-connections.json'))).toBe(false);
    });

    it('step 8: older backups restore — v14 workspace and v1/v3 managed bundles', async () => {
        const root = await tempRoot('pfo-m8-legacy-');
        // A v14 workspace file migrates to v16 on open: records survive,
        // the three ledger collections and the five Mission 9 collections
        // start empty, nothing is discarded.
        // The shared fixture is v16, so build the v14 payload explicitly
        // (v14 carried no ledger collections at all).
        const legacy = Object.fromEntries(Object.entries(workspacePayload()).filter(
            ([key]) => !['ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'].includes(key),
        ));
        legacy.schemaVersion = 14;
        expect(legacy.schemaVersion).toBe(14);
        const legacyPath = join(root, 'legacy-v14.sqlite');
        const raw = new DatabaseSync(legacyPath);
        raw.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = 14),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        raw.prepare('INSERT INTO workspace_snapshot VALUES (1, 14, ?, ?, ?)').run('INR', JSON.stringify(legacy), '2026-11-17T10:00:00.000Z');
        raw.close();
        const migrated = new WorkspaceDatabase(legacyPath);
        databases.push(migrated);
        expect(migrated.getStatus()).toMatchObject({ schemaVersion: 16 });
        const migratedPayload = migrated.getWorkspace().payload;
        expect(migratedPayload.records).toEqual(legacy.records);
        expect(migratedPayload.investmentTransactions).toEqual(legacy.investmentTransactions);
        expect(migratedPayload.ledgerImportTemplates).toEqual([]);
        expect(migratedPayload.ledgerPendingReviewQueue).toEqual([]);
        expect(migratedPayload.ledgerReconciliationHistory).toEqual([]);
        expect(migratedPayload.investmentCorporateActions).toEqual([]);
        expect(migratedPayload.accountLinks).toEqual([]);
        expect(migratedPayload.ledgerCorrectionProposals).toEqual([]);
        expect(migratedPayload.ledgerReconciliationFindings).toEqual([]);
        expect(migratedPayload.investmentLedgerImportOutcomes).toEqual([]);

        // Managed bundles: rewrite a v4 manifest as v1 and as v3.
        const { bundlePath } = await buildSource(root);
        for (const formatVersion of [1, 3]) {
            const manifestPath = join(bundlePath, 'manifest.json');
            const bundleManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
            delete bundleManifest.accountConnections;
            delete bundleManifest.accountSyncHistory;
            if (formatVersion === 1) {
                delete bundleManifest.findingsLog;
                delete bundleManifest.importOutcomeReports;
            }
            bundleManifest.formatVersion = formatVersion;
            await writeFile(manifestPath, JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');
            const restoreRoot = join(root, `v${formatVersion}-restored`);
            const restored = await BacktestDatasetStore.restoreBackup(bundlePath, {
                catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(restoreRoot, 'artifacts'),
                accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
            });
            stores.push(restored);
            expect(await restored.checkIntegrity()).toMatchObject({
                ok: true,
                accountIntegration: { present: false, valid: true },
            });
            expect(restored.listDatasets()).toHaveLength(1);
            // Restore the v4 manifest for the next loop iteration.
            const current = JSON.parse(await readFile(manifestPath, 'utf8'));
            current.formatVersion = 4;
            current.accountConnections = null;
            current.accountSyncHistory = null;
            if (formatVersion === 1) {
                current.findingsLog = null;
                current.importOutcomeReports = null;
            }
            await writeFile(manifestPath, JSON.stringify(current, null, 2) + '\n', 'utf8');
        }
    });

    it('step 9: an interrupted restore leaves no partial data and a clean retry succeeds', async () => {
        const root = await tempRoot('pfo-m8-interrupted-');
        const { bundlePath, dataset } = await buildSource(root);
        const restoreRoot = join(root, 'interrupted-restored');
        await expect(BacktestDatasetStore.restoreBackup(bundlePath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
            faultInjector: (point) => {
                if (point === 'before-restore-catalog-publish') { throw new Error('simulated restore interruption'); }
            },
        })).rejects.toThrow(/simulated restore interruption/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'artifacts'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-connections.json'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-sync-runs.json'))).toBe(false);

        // The same destinations accept a clean retry: nothing partial was left behind.
        const restored = await BacktestDatasetStore.restoreBackup(bundlePath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
        });
        stores.push(restored);
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true });
        const restoredAccountWorkspace = new AccountIntegrationWorkspace({
            directory: join(restoreRoot, 'account-integration'),
        });
        accountWorkspaces.push(restoredAccountWorkspace);
        expect(restoredAccountWorkspace.loadConnections().connectionCount).toBe(1);
        expect(restoredAccountWorkspace.loadSyncHistory().runCount).toBe(2);
    });
});
