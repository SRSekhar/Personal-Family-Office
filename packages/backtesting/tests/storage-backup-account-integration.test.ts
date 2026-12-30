import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncRun,
    type AccountConnection,
    type AccountSyncRun,
} from '@pfo/accounts';
import { Currency } from '@pfo/models';

import { AccountIntegrationWorkspace } from '../src/account-integration-workspace.js';
import type { BacktestDatasetCsvImportMetadata } from '../src/csv-import.js';
import { importBacktestDatasetCsv } from '../src/csv-import.js';
import { BacktestDatasetStore } from '../src/storage.js';

const manifest = '#PFO-BACKTEST-DATASET,1,OHLCV';
const headers = 'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId';
const first = '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1';
const second = '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1';
const csv = [manifest, headers, first, second].join('\r\n') + '\r\n';
const metadata: BacktestDatasetCsvImportMetadata = {
    id: 'storage-fixture-1',
    version: 1,
    instrument: {
        instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR,
        symbol: 'SYN', exchange: 'NSE'
    },
    interval: '1d',
    adjustmentBasis: 'unadjusted',
    marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied', name: 'Synthetic fixture', licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed', attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z', licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation'
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
    }
};

function connection(): AccountConnection {
    return createAccountConnection({
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        providerName: 'Zerodha Kite Connect',
        familyAccountId: 'family-acc-1',
        providerAccountId: 'kite:AB1234',
        displayName: 'Zerodha Kite — Test User',
        kind: 'broker',
        currency: 'INR',
        createdAt: new Date('2026-12-01T09:00:00.000Z'),
    });
}

function run(runId: string): AccountSyncRun {
    return createAccountSyncRun({
        runId,
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        startedAt: new Date('2026-12-01T09:00:00.000Z'),
        finishedAt: new Date('2026-12-01T09:00:05.000Z'),
        status: 'succeeded',
        accountsDiscovered: 1,
        holdingsFetched: 2,
        transactionsFetched: 2,
        transactionsImported: 2,
        transactionsRejected: 0,
        duplicatesSkipped: 0,
        proposalsCreated: 0,
        errors: [],
    });
}

const directories: string[] = [];
const stores: BacktestDatasetStore[] = [];
const accountWorkspaces: AccountIntegrationWorkspace[] = [];

async function createStoreWithAccountDocs(): Promise<{
    store: BacktestDatasetStore; root: string; accountDirectory: string; accountWorkspace: AccountIntegrationWorkspace;
}> {
    const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-account-backup-'));
    directories.push(root);
    const catalogDirectory = join(root, 'catalog');
    const artifactDirectory = join(root, 'artifacts');
    const accountDirectory = join(root, 'account-integration');
    await mkdir(catalogDirectory, { recursive: true });
    const store = new BacktestDatasetStore({
        catalogPath: join(catalogDirectory, 'datasets.sqlite'),
        artifactDirectory,
        accountIntegrationDirectory: accountDirectory
    });
    stores.push(store);
    const accountWorkspace = new AccountIntegrationWorkspace({ directory: accountDirectory });
    accountWorkspaces.push(accountWorkspace);
    return { store, root, accountDirectory, accountWorkspace };
}

function seedAccountDocs(accountWorkspace: AccountIntegrationWorkspace): void {
    accountWorkspace.saveConnections(createAccountConnectionCollection(
        [connection()],
        new Date('2026-12-01T09:00:00.000Z'),
    ));
    accountWorkspace.appendSyncRun(run('run-1'));
    accountWorkspace.appendSyncRun(run('run-2'));
}

async function seedDataset(store: BacktestDatasetStore): Promise<void> {
    const dataset = importBacktestDatasetCsv(csv, metadata);
    await store.importDataset(dataset, Buffer.from(csv, 'utf8'));
}

afterEach(async () => {
    for (const store of stores.splice(0)) {
        store.close();
    }
    for (const workspace of accountWorkspaces.splice(0)) {
        workspace.close();
    }
    for (const directory of directories.splice(0)) {
        await rm(directory, { recursive: true, force: true });
    }
});

describe('BacktestDatasetStore account-integration backup (format v4)', () => {
    it('bundles account documents as digest-listed v4 manifest entries', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'backup-bundle');

        const result = await store.createBackup(backupPath);
        expect(result.accountIntegration).toEqual({
            connections: { connectionCount: 1 },
            syncHistory: { runCount: 2 }
        });
        const manifestText = await readFile(join(backupPath, 'manifest.json'), 'utf8');
        const bundleManifest = JSON.parse(manifestText) as {
            format: string; formatVersion: number;
            accountConnections: { file: string; schemaVersion: number; sha256: string; byteLength: number; connectionCount: number } | null;
            accountSyncHistory: { file: string; schemaVersion: number; sha256: string; byteLength: number; runCount: number } | null;
        };
        expect(bundleManifest.format).toBe('PFO-BACKTEST-BACKUP');
        expect(bundleManifest.formatVersion).toBe(4);
        expect(bundleManifest.accountConnections?.file).toBe('account-connections.json');
        expect(bundleManifest.accountConnections?.schemaVersion).toBe(1);
        expect(bundleManifest.accountConnections?.connectionCount).toBe(1);
        expect(bundleManifest.accountSyncHistory?.file).toBe('account-sync-runs.json');
        expect(bundleManifest.accountSyncHistory?.schemaVersion).toBe(1);
        expect(bundleManifest.accountSyncHistory?.runCount).toBe(2);
        for (const entry of [bundleManifest.accountConnections, bundleManifest.accountSyncHistory]) {
            if (!entry) { throw new Error('Backup manifest is missing an account-integration entry.'); }
            const bytes = await readFile(join(backupPath, entry.file));
            expect(bytes.byteLength).toBe(entry.byteLength);
            expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
        }
    });

    it('restores account documents byte-identically with digests verified', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'restore-source');
        await store.createBackup(backupPath);

        const restoreRoot = join(root, 'restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        });
        stores.push(restored);
        expect(await restored.loadDataset(metadata.id, metadata.version)).toBeDefined();
        const restoredWorkspace = new AccountIntegrationWorkspace({
            directory: join(restoreRoot, 'account-integration')
        });
        accountWorkspaces.push(restoredWorkspace);
        expect(restoredWorkspace.loadConnections()).toEqual(accountWorkspace.loadConnections());
        expect(restoredWorkspace.loadSyncHistory()).toEqual(accountWorkspace.loadSyncHistory());
        expect(await readFile(join(restoreRoot, 'account-integration', 'account-connections.json'), 'utf8'))
            .toBe(await readFile(join(root, 'account-integration', 'account-connections.json'), 'utf8'));
        expect(await readFile(join(restoreRoot, 'account-integration', 'account-sync-runs.json'), 'utf8'))
            .toBe(await readFile(join(root, 'account-integration', 'account-sync-runs.json'), 'utf8'));
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: {
                present: true, valid: true, connections: 'ok', syncHistory: 'ok',
                connectionCount: 1, runCount: 2
            }
        });
    });

    it('bundles no account documents when none were ever saved', async () => {
        const { store, root } = await createStoreWithAccountDocs();
        await seedDataset(store);
        const backupPath = join(root, 'no-docs-bundle');
        const result = await store.createBackup(backupPath);
        expect(result.accountIntegration).toBeNull();
        const bundleManifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as {
            formatVersion: number; accountConnections: unknown; accountSyncHistory: unknown;
        };
        expect(bundleManifest.formatVersion).toBe(4);
        expect(bundleManifest.accountConnections).toBeNull();
        expect(bundleManifest.accountSyncHistory).toBeNull();
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: {
                present: false, valid: true, connections: 'absent', syncHistory: 'absent',
                connectionCount: 0, runCount: 0
            }
        });
    });

    it('reports no account documents when no account directory is configured', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-no-account-dir-'));
        directories.push(root);
        const store = new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts')
        });
        stores.push(store);
        await seedDataset(store);
        const backupPath = join(root, 'backup-bundle');
        const result = await store.createBackup(backupPath);
        expect(result.accountIntegration).toBeNull();
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: { present: false, valid: true, connections: 'absent', syncHistory: 'absent' }
        });
    });

    it('fails closed when a bundle carries account documents but no directory is configured', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'docs-source');
        await store.createBackup(backupPath);

        const restoreRoot = join(root, 'refused');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/no account-integration directory is configured/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'artifacts'))).toBe(false);
    });

    it('rejects a bundle whose account document fails digest verification', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'tampered-digest-source');
        await store.createBackup(backupPath);
        await writeFile(
            join(backupPath, 'account-connections.json'),
            await readFile(join(backupPath, 'account-connections.json'), 'utf8') + ' ',
            'utf8',
        );

        const restoreRoot = join(root, 'rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        })).rejects.toThrow(/unexpected byte length|digest verification failed/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-connections.json'))).toBe(false);
    });

    it('rejects a bundle whose account document fails strict parsing even with a recomputed digest', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'tampered-content-source');
        await store.createBackup(backupPath);
        const forged = '{"schemaVersion":1,"createdAt":"2026-12-01T09:00:00.000Z","connectionCount":99,"connections":[]}';
        await writeFile(join(backupPath, 'account-connections.json'), forged, 'utf8');
        const bundleManifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as Record<string, unknown>;
        const entry = bundleManifest['accountConnections'] as { sha256: string; byteLength: number };
        entry.sha256 = createHash('sha256').update(forged, 'utf8').digest('hex');
        entry.byteLength = Buffer.byteLength(forged, 'utf8');
        await writeFile(join(backupPath, 'manifest.json'), JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        })).rejects.toThrow(/does not match/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-connections.json'))).toBe(false);
    });

    it('restores a version 3 bundle with no account documents', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-v3-bundle-'));
        directories.push(root);
        const store = new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts')
        });
        stores.push(store);
        await seedDataset(store);
        const backupPath = join(root, 'v3-source');
        await store.createBackup(backupPath);
        // Rewrite the v4 manifest as the v3 writer would have produced
        // it: formatVersion 3 and no account-integration entries at all.
        const bundleManifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as Record<string, unknown>;
        delete bundleManifest['accountConnections'];
        delete bundleManifest['accountSyncHistory'];
        bundleManifest['formatVersion'] = 3;
        await writeFile(join(backupPath, 'manifest.json'), JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        });
        stores.push(restored);
        expect(await restored.loadDataset(metadata.id, metadata.version)).toBeDefined();
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: { present: false, valid: true, connections: 'absent', syncHistory: 'absent' }
        });
    });

    it('restores a version 1 bundle whose newer manifest entries are explicit nulls', async () => {
        // Regression: the version gates once rejected any defined value,
        // including an explicit null, so a v4 manifest relabelled v1 —
        // with findingsLog, importOutcomeReports, accountConnections and
        // accountSyncHistory all null — failed restore. Null means "no
        // entry stored" in every version, so it must restore exactly like
        // a manifest with the keys absent.
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-v1-nulls-'));
        directories.push(root);
        const store = new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts')
        });
        stores.push(store);
        await seedDataset(store);
        const backupPath = join(root, 'v1-nulls-source');
        await store.createBackup(backupPath);
        const bundleManifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as Record<string, unknown>;
        bundleManifest['findingsLog'] = null;
        bundleManifest['importOutcomeReports'] = null;
        bundleManifest['accountConnections'] = null;
        bundleManifest['accountSyncHistory'] = null;
        bundleManifest['formatVersion'] = 1;
        await writeFile(join(backupPath, 'manifest.json'), JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        });
        stores.push(restored);
        expect(await restored.loadDataset(metadata.id, metadata.version)).toBeDefined();
        expect(await restored.loadFindingsLog()).toBeNull();
        expect(await restored.loadImportOutcomeReports()).toBeNull();
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true,
            accountIntegration: { present: false, valid: true }
        });
    });

    it('refuses a version 3 bundle that carries an account entry', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'v3-forged-source');
        await store.createBackup(backupPath);
        const bundleManifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as Record<string, unknown>;
        bundleManifest['formatVersion'] = 3;
        await writeFile(join(backupPath, 'manifest.json'), JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration')
        })).rejects.toThrow(/must not carry an account/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
    });

    it('rolls back account documents when restore is interrupted before catalog publication', async () => {
        const { store, root, accountWorkspace } = await createStoreWithAccountDocs();
        await seedDataset(store);
        seedAccountDocs(accountWorkspace);
        const backupPath = join(root, 'interrupt-source');
        await store.createBackup(backupPath);

        const restoreRoot = join(root, 'interrupted');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            accountIntegrationDirectory: join(restoreRoot, 'account-integration'),
            faultInjector: (point) => {
                if (point === 'before-restore-catalog-publish') { throw new Error('simulated restore interruption'); }
            }
        })).rejects.toThrow(/simulated restore interruption/i);
        expect(existsSync(join(restoreRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'artifacts'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-connections.json'))).toBe(false);
        expect(existsSync(join(restoreRoot, 'account-integration', 'account-sync-runs.json'))).toBe(false);
    });

    describe('existing account destination', () => {
        let root: string;
        let backupPath: string;
        let firstRoot: string;

        // Finish the real initial restore before exercising the conflicting
        // restore. A timed-out assertion must never race initial publication.
        beforeEach(async () => {
            const { store, root: fixtureRoot, accountWorkspace } = await createStoreWithAccountDocs();
            root = fixtureRoot;
            await seedDataset(store);
            seedAccountDocs(accountWorkspace);
            backupPath = join(root, 'exists-source');
            await store.createBackup(backupPath);

            firstRoot = join(root, 'first');
            const first = await BacktestDatasetStore.restoreBackup(backupPath, {
                catalogPath: join(firstRoot, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(firstRoot, 'artifacts'),
                accountIntegrationDirectory: join(firstRoot, 'account-integration')
            });
            stores.push(first);
        });

        it('refuses to restore when the account document destination already exists', async () => {
            const secondRoot = join(root, 'second');
            await expect(BacktestDatasetStore.restoreBackup(backupPath, {
                catalogPath: join(secondRoot, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(secondRoot, 'artifacts'),
                accountIntegrationDirectory: join(firstRoot, 'account-integration')
            })).rejects.toThrow(/account-connections destination already exists/i);
            expect(existsSync(join(secondRoot, 'catalog', 'datasets.sqlite'))).toBe(false);
            expect(existsSync(join(secondRoot, 'artifacts'))).toBe(false);
        });
    });

    it('reports a tampered stored account document in integrity without repairing it', async () => {
        const { store, accountWorkspace } = await createStoreWithAccountDocs();
        seedAccountDocs(accountWorkspace);
        await writeFile(
            join(accountWorkspace.getDirectory(), 'account-connections.json'),
            '{"schemaVersion":1,"createdAt":"2026-12-01T09:00:00.000Z","connectionCount":99,"connections":[]}',
            'utf8',
        );
        const report = await store.checkIntegrity();
        expect(report.ok).toBe(false);
        expect(report.accountIntegration).toMatchObject({
            present: true, valid: false, connections: 'corrupt', syncHistory: 'ok',
            connectionCount: 0, runCount: 2
        });
        expect(report.catalogErrors.some((error) => /Account integration documents are invalid/i.test(error))).toBe(true);
        // The tampered file is left exactly as found: no repair, no delete.
        expect(await readFile(join(accountWorkspace.getDirectory(), 'account-connections.json'), 'utf8'))
            .toContain('"connectionCount":99');
    });

    it('rejects an account directory inside the catalog or artifact trees, or inside the repository', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-account-paths-'));
        directories.push(root);
        expect(() => new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
            accountIntegrationDirectory: join(root, 'artifacts', 'account-integration')
        })).toThrow(/separate directory tree/i);
        expect(() => new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
            accountIntegrationDirectory: join(root, 'catalog', 'account-integration')
        })).toThrow(/separate directory tree/i);
        expect(() => new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
            accountIntegrationDirectory: join(process.cwd(), 'private-data', 'account-integration')
        })).toThrow(/outside the repository/i);
    });
});
