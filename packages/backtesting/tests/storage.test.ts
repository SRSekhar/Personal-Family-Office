import { rehearseOfflineCopy } from './offline-rehearsal.js';
import { assertPrivateFilePermissions } from '../../../scripts/tests/private-file-permissions.mjs';
import { createHash } from 'node:crypto';
import { symlinkSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { Identifier } from '@pfo/core';
import {
    appendImportOutcomeReportToCollection,
    commitInvestmentLedgerImportPartial,
    createImportOutcomeReportCollection,
    Currency,
    exportInvestmentLedgerToCsv,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentLedger,
    type InvestmentLedgerImportOutcomeCollection,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
    previewInvestmentLedgerCsvImport,
    serializeImportOutcomeReportCollection,
} from '@pfo/models';
import {
    appendReconciliationCheckToLog,
    createInvestmentLedgerReconciliationReport,
    createLedgerReconciliationFindingsLog,
    serializeLedgerReconciliationFindingsLog,
} from '@pfo/reports';

import type { BacktestDatasetCsvImportMetadata } from '../src/csv-import.js';
import type { BacktestStorageFaultPoint } from '../src/storage.js';
import { importBacktestDatasetCsv } from '../src/csv-import.js';
import { resolveBacktestRepositoryRoot } from '../src/host-storage-paths.js';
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

// Synthetic reconciliation fixtures for the findings-log backup tests,
// mirroring packages/reports/tests/LedgerReconciliationFindingsLog.test.ts.
const findingsSourceName = 'Synthetic reconciliation check';

function findingsAccount(id = 'account-1'): InvestmentAccount {
    return new InvestmentAccount(
        Identifier.create(id),
        `Account ${id}`,
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Synthetic Bank',
    );
}

function findingsInstrument(id = 'instrument-1'): InvestmentInstrument {
    return new InvestmentInstrument(
        Identifier.create(id),
        `Instrument ${id}`,
        InvestmentType.Equity,
        Currency.INR,
        { symbol: 'SYNTH' },
    );
}

function findingsPurchase(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
    });
}

function findingsDividend(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
    });
}

function findingsReportInput(
    overrides: Record<string, unknown> = {},
): Parameters<typeof createInvestmentLedgerReconciliationReport>[0] {
    return {
        transactions: [findingsPurchase('tx-1'), findingsDividend('tx-2')],
        accounts: [findingsAccount()],
        instruments: [findingsInstrument()],
        valuations: [
            {
                instrumentId: 'instrument-1',
                price: new Money(110, Currency.INR),
                asOf: new Date('2026-02-15T00:00:00.000Z'),
                recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                sourceType: 'manual',
                sourceName: 'Synthetic valuation',
            },
        ],
        asOf: new Date('2026-03-01T00:00:00.000Z'),
        generatedAt: new Date('2026-03-01T09:00:00.000Z'),
        sourceName: findingsSourceName,
        expectedHoldings: [
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                quantity: 10,
                costBasisPaise: 100_000,
                currency: Currency.INR,
            },
        ],
        expectedCash: [
            {
                accountId: 'account-1',
                currency: Currency.INR,
                openingBalancePaise: 500_000,
                expectedBalancePaise: 425_000,
            },
        ],
        ...overrides,
    };
}

const reconciledFindingsReport = createInvestmentLedgerReconciliationReport(findingsReportInput());
const differencesFindingsReport = createInvestmentLedgerReconciliationReport(
    findingsReportInput({
        generatedAt: new Date('2026-03-08T09:00:00.000Z'),
        expectedHoldings: [
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                quantity: 9,
                costBasisPaise: 100_000,
                currency: Currency.INR,
            },
        ],
    }),
);

function oneCheckFindingsLog(): ReturnType<typeof appendReconciliationCheckToLog> {
    const empty = createLedgerReconciliationFindingsLog(
        findingsSourceName,
        new Date('2026-03-01T00:00:00.000Z'),
    );
    return appendReconciliationCheckToLog(empty, reconciledFindingsReport, {
        checkedAt: new Date('2026-03-01T09:30:00.000Z'),
    });
}

function twoCheckFindingsLog(): ReturnType<typeof appendReconciliationCheckToLog> {
    return appendReconciliationCheckToLog(oneCheckFindingsLog(), differencesFindingsReport, {
        checkedAt: new Date('2026-03-08T09:30:00.000Z'),
        checkedBy: 'operator-a',
    });
}

/** Same FNV-1a as the findings-log module: rebuilds a valid checksum after a deliberate edit. */
function findingsFNV1aHex(text: string): string {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function recheckFindingsEntry(entry: Record<string, unknown>): Record<string, unknown> {
    const checksum = findingsFNV1aHex(
        JSON.stringify({
            sequence: entry['sequence'],
            sourceName: entry['sourceName'],
            asOf: entry['asOf'],
            generatedAt: entry['generatedAt'],
            checkedAt: entry['checkedAt'],
            checkedBy: entry['checkedBy'] ?? null,
            status: entry['status'],
            positionsAvailable: entry['positionsAvailable'],
            mismatchCount: entry['mismatchCount'],
            unmatchedCount: entry['unmatchedCount'],
            ambiguousCount: entry['ambiguousCount'],
            findingCount: (entry['findings'] as readonly unknown[]).length,
            findings: entry['findings'],
        }),
    );
    return {
        ...entry,
        entryChecksum: checksum,
        checkId: `REC-${String(entry['sequence'])}-${checksum}`,
    };
}

const directories: string[] = [];
const stores: BacktestDatasetStore[] = [];

async function createStore(
    faultInjector?: (point: BacktestStorageFaultPoint) => void
): Promise<{ store: BacktestDatasetStore; root: string; artifactDirectory: string }> {
    const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-store-'));
    directories.push(root);
    const catalogDirectory = join(root, 'catalog');
    const artifactDirectory = join(root, 'artifacts');
    await mkdir(catalogDirectory, { recursive: true });
    const store = new BacktestDatasetStore({
        catalogPath: join(catalogDirectory, 'datasets.sqlite'),
        artifactDirectory,
        ...(faultInjector ? { faultInjector } : {})
    });
    stores.push(store);
    return { store, root, artifactDirectory };
}

afterEach(async () => {
    for (const store of stores.splice(0)) {
        store.close();
    }
    for (const directory of directories.splice(0)) {
        await rm(directory, { recursive: true, force: true });
    }
});

// A real partial-import outcome-report collection: one report, one
// committed row, produced by the ledger recovery module — not a
// hand-built shape.
const outcomeSourceName = 'Synthetic broker statement';

function outcomeReportCollection(): InvestmentLedgerImportOutcomeCollection {
    const ledger = new InvestmentLedger([findingsPurchase('tx-1')]);
    const csv = exportInvestmentLedgerToCsv(ledger, {
        sourceName: outcomeSourceName,
        exportedAt: new Date('2026-03-01T04:00:00.000Z'),
    });
    const preview = previewInvestmentLedgerCsvImport(csv, {
        sourceName: outcomeSourceName,
        parsedAt: new Date('2026-03-01T04:05:00.000Z'),
    });
    const { report } = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
        sourceName: outcomeSourceName,
        importedAt: new Date('2026-03-01T04:10:00.000Z'),
    });
    return appendImportOutcomeReportToCollection(
        createImportOutcomeReportCollection({
            sourceName: outcomeSourceName,
            createdAt: new Date('2026-03-01T04:00:00.000Z'),
        }),
        report,
    );
}

describe('BacktestDatasetStore', () => {
    it('persists a validated dataset separately from the household workspace and reloads exact observations', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv, 'utf8'));

        expect(saved).toMatchObject({
            id: dataset.id, version: 1, rawArtifactDigest: createHash('sha256').update(csv).digest('hex'),
            normalizedContentDigest: dataset.contentDigest, byteLength: Buffer.byteLength(csv), observationCount: 2
        });
        expect(await store.loadDataset(dataset.id, 1)).toEqual(dataset);
        expect(store.listDatasets()).toHaveLength(1);
        expect(root).not.toBe(process.cwd());
        expect(await readFile(join(root, 'catalog', 'datasets.sqlite'))).toBeInstanceOf(Buffer);
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true, referencedArtifacts: 1, verifiedArtifacts: 1,
            missingArtifacts: [], corruptArtifacts: [], orphanArtifacts: []
        });
    });

    it('deduplicates exact source bytes while preserving separate dataset-version provenance', async () => {
        const { store } = await createStore();
        const firstDataset = importBacktestDatasetCsv(csv, metadata);
        const secondDataset = importBacktestDatasetCsv(csv, {
            ...metadata, id: 'storage-fixture-2', source: { ...metadata.source, name: 'Second explicit import' }
        });
        const firstSaved = await store.importDataset(firstDataset, Buffer.from(csv));
        const secondSaved = await store.importDataset(secondDataset, Buffer.from(csv));

        expect(secondSaved.rawArtifactDigest).toBe(firstSaved.rawArtifactDigest);
        expect(store.listDatasets()).toHaveLength(2);
        expect((await store.checkIntegrity()).referencedArtifacts).toBe(1);
        expect((await store.loadDataset('storage-fixture-2', 1)).source.name).toBe('Second explicit import');
    });

    it('refuses to overwrite an existing immutable dataset version', async () => {
        const { store } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        await expect(store.importDataset(dataset, Buffer.from(csv))).rejects.toThrow(/unique constraint/i);
        expect(store.listDatasets()).toHaveLength(1);
    });

    it('rejects source bytes whose exact digest differs before catalog publication', async () => {
        const { store } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await expect(store.importDataset(dataset, Buffer.from(csv + '#tampered'))).rejects.toThrow(/do not match/i);
        expect(store.listDatasets()).toHaveLength(0);
    });

    it('rejects catalog observations that no longer match the immutable CSV source', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const connection = new DatabaseSync(join(root, 'catalog', 'datasets.sqlite'));
        try {
            const firstBar = dataset.bars[0];
            if (!firstBar) {
                throw new Error('Synthetic dataset fixture is missing its first observation.');
            }
            // Simulate offline catalog tampering by deliberately removing the database guard.
            connection.exec('DROP TRIGGER trg_dataset_bars_no_update;');
            connection.prepare(`
                UPDATE dataset_bars SET close_price = ?
                WHERE dataset_id = ? AND dataset_version = ? AND end_at = ?
            `).run(106, dataset.id, dataset.version, firstBar.endAt);
        } finally {
            connection.close();
        }
        await expect(store.loadDataset(dataset.id, dataset.version)).rejects.toThrow(/do not match the immutable source/i);
        const integrity = await store.checkIntegrity();
        expect(integrity.ok).toBe(false);
        expect(integrity.catalogErrors.some((error) => /do not match the immutable source/i.test(error))).toBe(true);
    });

    it('enforces append-only artifacts, dataset versions and observations at the SQLite boundary', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv));
        const connection = new DatabaseSync(join(root, 'catalog', 'datasets.sqlite'));
        try {
            const artifactUpdate = (): unknown => connection.prepare(
                'UPDATE dataset_artifacts SET byte_length = byte_length + 1 WHERE raw_digest = ?'
            ).run(saved.rawArtifactDigest);
            const artifactDelete = (): unknown => connection.prepare(
                'DELETE FROM dataset_artifacts WHERE raw_digest = ?'
            ).run(saved.rawArtifactDigest);
            const versionUpdate = (): unknown => connection.prepare(
                'UPDATE dataset_versions SET metadata_json = ? WHERE dataset_id = ? AND version = ?'
            ).run('{}', dataset.id, dataset.version);
            const versionDelete = (): unknown => connection.prepare(
                'DELETE FROM dataset_versions WHERE dataset_id = ? AND version = ?'
            ).run(dataset.id, dataset.version);
            const observationUpdate = (): unknown => connection.prepare(
                'UPDATE dataset_bars SET close_price = close_price + 1 WHERE dataset_id = ? AND dataset_version = ?'
            ).run(dataset.id, dataset.version);
            const observationDelete = (): unknown => connection.prepare(
                'DELETE FROM dataset_bars WHERE dataset_id = ? AND dataset_version = ?'
            ).run(dataset.id, dataset.version);

            expect(artifactUpdate).toThrow(/dataset artifacts are immutable/i);
            expect(artifactDelete).toThrow(/dataset artifacts are immutable/i);
            expect(versionUpdate).toThrow(/dataset versions are immutable/i);
            expect(versionDelete).toThrow(/dataset versions are immutable/i);
            expect(observationUpdate).toThrow(/dataset observations are immutable/i);
            expect(observationDelete).toThrow(/dataset observations are immutable/i);
        } finally {
            connection.close();
        }
        expect(await store.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
    });

    it('recovers cleanly from interruptions after artifact publication and before SQLite commit', async () => {
        const { store, root, artifactDirectory } = await createStore((point) => {
            if (point === 'before-import-commit') { throw new Error('simulated process interruption'); }
        });
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await expect(store.importDataset(dataset, Buffer.from(csv))).rejects.toThrow(/simulated process interruption/i);
        expect(store.listDatasets()).toHaveLength(0);
        const digest = createHash('sha256').update(csv).digest('hex');
        const artifactPath = join(artifactDirectory, 'sha256', digest.slice(0, 2), digest.slice(2, 4), digest + '.csv');
        expect(await readFile(artifactPath, 'utf8')).toBe(csv);

        store.close();
        const reopened = new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'), artifactDirectory
        });
        stores.push(reopened);
        const report = await reopened.checkIntegrity();
        expect(report.ok).toBe(true);
        expect(report.orphanArtifacts).toEqual([digest]);
        expect(reopened.listDatasets()).toHaveLength(0);
    });

    it('rolls back an interrupted backup publication and leaves no visible partial bundle', async () => {
        const { store, root } = await createStore((point) => {
            if (point === 'before-backup-publish') { throw new Error('simulated backup interruption'); }
        });
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const destination = join(root, 'interrupted-backup');
        await expect(store.createBackup(destination)).rejects.toThrow(/simulated backup interruption/i);
        await expect(readFile(join(destination, 'manifest.json'))).rejects.toThrow();
        const entries = await (await import('node:fs/promises')).readdir(root);
        expect(entries.some((entry) => entry.startsWith('interrupted-backup.staging-'))).toBe(false);
    });

    it('cleans a restore interrupted after artifact publication before catalog publication', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'restore-fault-source');
        await store.createBackup(backupPath);
        const restoreRoot = join(root, 'restore-fault-target');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            faultInjector: (point) => {
                if (point === 'restore-artifacts-published') { throw new Error('simulated restore interruption'); }
            }
        })).rejects.toThrow(/simulated restore interruption/i);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'artifacts'))).rejects.toThrow();
    });

    it('rejects source files and datasets that exceed explicit resource limits before publication', async () => {
        const { store } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const oversizedBytes = new Uint8Array(64 * 1024 * 1024 + 1);
        await expect(store.importDataset(dataset, oversizedBytes)).rejects.toThrow(/64 MiB/i);
        const firstBar = dataset.bars[0];
        if (!firstBar) { throw new Error('Synthetic benchmark fixture is missing its first observation.'); }
        const oversizedDataset = { ...dataset, bars: Array(1_000_001).fill(firstBar) };
        await expect(store.importDataset(oversizedDataset, Buffer.from(csv))).rejects.toThrow(/one-million/i);
        expect(store.listDatasets()).toHaveLength(0);
    });

    it('reports a missing referenced artifact and blocks loading it', async () => {
        const { store, artifactDirectory } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv));
        const path = join(artifactDirectory, 'sha256', saved.rawArtifactDigest.slice(0, 2),
            saved.rawArtifactDigest.slice(2, 4), saved.rawArtifactDigest + '.csv');
        await unlink(path);

        await expect(store.loadDataset(dataset.id, dataset.version)).rejects.toThrow(/missing or corrupt/i);
        expect(await store.checkIntegrity()).toMatchObject({
            ok: false, missingArtifacts: [saved.rawArtifactDigest], corruptArtifacts: []
        });
    });

    it('detects unreferenced immutable objects without deleting them', async () => {
        const { store, artifactDirectory } = await createStore();
        const orphanBytes = Buffer.from('orphan fixture');
        const digest = createHash('sha256').update(orphanBytes).digest('hex');
        const path = join(artifactDirectory, 'sha256', digest.slice(0, 2), digest.slice(2, 4), digest + '.csv');
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, orphanBytes, { flag: 'wx', mode: 0o600 });

        const report = await store.checkIntegrity();
        expect(report.orphanArtifacts).toEqual([digest]);
        expect(await readFile(path)).toEqual(orphanBytes);
    });

    it('creates a verified standalone catalog-and-artifact backup without overwriting an existing bundle', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'backup-bundle');

        const result = await store.createBackup(backupPath);
        expect(result).toMatchObject({ path: backupPath, datasetVersions: 1, artifacts: 1, artifactBytes: Buffer.byteLength(csv), findingsLog: null });
        const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as unknown as {
            format: string; formatVersion: number; catalogSha256: string; findingsLog: unknown; artifacts: Array<{ digest: string; byteLength: number; relativePath: string }>;
        };
        expect(manifest).toMatchObject({ format: 'PFO-BACKTEST-BACKUP', formatVersion: 4, catalogSha256: result.catalogSha256, findingsLog: null, importOutcomeReports: null, accountConnections: null, accountSyncHistory: null });
        expect(manifest.artifacts).toEqual([{
            digest: saved.rawArtifactDigest, byteLength: Buffer.byteLength(csv),
            relativePath: join('sha256', saved.rawArtifactDigest.slice(0, 2), saved.rawArtifactDigest.slice(2, 4), saved.rawArtifactDigest + '.csv')
        }]);
        const backedUpArtifact = manifest.artifacts[0];
        expect(backedUpArtifact).toBeDefined();
        if (!backedUpArtifact) {
            throw new Error('Backup manifest did not contain its source artifact.');
        }
        expect(await readFile(join(backupPath, 'artifacts', backedUpArtifact.relativePath), 'utf8')).toBe(csv);
        await expect(store.createBackup(backupPath)).rejects.toThrow(/already exists/i);
    });

    it('restores a verified bundle and makes the complete dataset available only after publication', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'restore-source');
        await store.createBackup(backupPath);

        const restoreRoot = join(root, 'restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true, referencedArtifacts: 1, verifiedArtifacts: 1 });
    });

    it('refuses a backup catalog carrying extra schema objects, without mutating the source', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'rogue-schema-source');
        await store.createBackup(backupPath);

        // Inject a rogue trigger and view, then recompute the manifest
        // digest so only the exact-schema fingerprint can catch it.
        const catalogPath = join(backupPath, 'catalog.sqlite');
        const rogue = new DatabaseSync(catalogPath);
        rogue.exec(`
            CREATE VIEW rogue_view AS SELECT dataset_id FROM dataset_versions;
            CREATE TRIGGER rogue_trigger AFTER INSERT ON dataset_bars
            BEGIN SELECT 1; END;
        `);
        rogue.close();
        const manifestPath = join(backupPath, 'manifest.json');
        const bundleManifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { catalogSha256: string };
        bundleManifest.catalogSha256 = createHash('sha256')
            .update(await readFile(catalogPath)).digest('hex');
        await writeFile(manifestPath, JSON.stringify(bundleManifest, null, 2) + '\n', 'utf8');
        const sourceBefore = await readFile(catalogPath);

        const restoreRoot = join(root, 'rogue-schema-restore');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/schema does not exactly match/i);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        // The source catalog was opened read-only: byte-identical afterwards.
        expect(await readFile(catalogPath)).toEqual(sourceBefore);
    });

    it('rejects an incomplete backup bundle without publishing a catalog', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'incomplete-source');
        await store.createBackup(backupPath);
        await unlink(join(backupPath, 'artifacts', 'sha256', saved.rawArtifactDigest.slice(0, 2),
            saved.rawArtifactDigest.slice(2, 4), saved.rawArtifactDigest + '.csv'));

        const restoreRoot = join(root, 'rejected-restore');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'artifacts', 'sha256', saved.rawArtifactDigest.slice(0, 2),
            saved.rawArtifactDigest.slice(2, 4), saved.rawArtifactDigest + '.csv'))).rejects.toThrow();
    });

    it('refuses to back up a missing source artifact and does not publish a partial bundle', async () => {
        const { store, root, artifactDirectory } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        const saved = await store.importDataset(dataset, Buffer.from(csv));
        await unlink(join(artifactDirectory, 'sha256', saved.rawArtifactDigest.slice(0, 2),
            saved.rawArtifactDigest.slice(2, 4), saved.rawArtifactDigest + '.csv'));
        const backupPath = join(root, 'must-not-publish');
        await expect(store.createBackup(backupPath)).rejects.toThrow(/integrity check failed/i);
        await expect(readFile(join(backupPath, 'manifest.json'))).rejects.toThrow();
    });

    it('rejects relative paths and paths inside the repository', () => {
        expect(() => new BacktestDatasetStore({
            catalogPath: './catalog.sqlite', artifactDirectory: '/tmp/pfo-artifacts'
        })).toThrow(/absolute/i);
        expect(() => new BacktestDatasetStore({
            catalogPath: join(process.cwd(), 'catalog', 'datasets.sqlite'),
            artifactDirectory: '/tmp/pfo-artifacts'
        })).toThrow(/outside the repository/i);
    });

    it('creates the catalog with owner-only (0600) permissions under umask 022', async () => {
        const previousUmask = process.umask(0o022);
        try {
            const { root } = await createStore();
            await assertPrivateFilePermissions(join(root, 'catalog', 'datasets.sqlite'), true);
        } finally {
            process.umask(previousUmask);
        }
    });

    it('creates backup catalog snapshots with owner-only (0600) permissions under umask 022', async () => {
        const previousUmask = process.umask(0o022);
        try {
            const { store, root } = await createStore();
            const dataset = importBacktestDatasetCsv(csv, metadata);
            await store.importDataset(dataset, Buffer.from(csv, 'utf8'));
            const backupPath = join(root, 'backup-bundle');
            await store.createBackup(backupPath);
            await assertPrivateFilePermissions(join(backupPath, 'catalog.sqlite'), true);
        } finally {
            process.umask(previousUmask);
        }
    });

    it('restores a catalog with owner-only (0600) permissions under umask 022', async () => {
        const previousUmask = process.umask(0o022);
        try {
            const { store, root } = await createStore();
            const dataset = importBacktestDatasetCsv(csv, metadata);
            await store.importDataset(dataset, Buffer.from(csv, 'utf8'));
            const backupPath = join(root, 'restore-source');
            await store.createBackup(backupPath);
            const restoreRoot = join(root, 'restored');
            const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
                catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(restoreRoot, 'artifacts')
            });
            stores.push(restored);
            await assertPrivateFilePermissions(join(restoreRoot, 'catalog', 'datasets.sqlite'), true);
        } finally {
            process.umask(previousUmask);
        }
    });

    it('rejects symlinked catalog and artifact paths that resolve inside the repository', async () => {
        const repositoryRoot = resolveBacktestRepositoryRoot();
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-symlink-'));
        directories.push(root);
        const catalogLink = join(root, 'catalog-link.sqlite');
        symlinkSync(join(repositoryRoot, 'package.json'), catalogLink);
        expect(() => new BacktestDatasetStore({
            catalogPath: catalogLink, artifactDirectory: join(root, 'artifacts')
        })).toThrow(/outside the repository/i);
        const artifactLink = join(root, 'artifact-link');
        symlinkSync(join(repositoryRoot, 'packages'), artifactLink);
        expect(() => new BacktestDatasetStore({
            catalogPath: join(root, 'catalog', 'datasets.sqlite'), artifactDirectory: artifactLink
        })).toThrow(/outside the repository/i);
    });

    it('rejects a symlinked backup destination that resolves inside the repository', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv, 'utf8'));
        const destinationLink = join(root, 'backup-link');
        symlinkSync(join(resolveBacktestRepositoryRoot(), 'packages'), destinationLink);
        await expect(store.createBackup(destinationLink)).rejects.toThrow(/outside the repository/i);
    });

    it('rejects a symlinked restore bundle that resolves inside the repository', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv, 'utf8'));
        const backupPath = join(root, 'restore-source');
        await store.createBackup(backupPath);
        const bundleLink = join(root, 'bundle-link');
        symlinkSync(join(resolveBacktestRepositoryRoot(), 'packages'), bundleLink);
        const restoreRoot = join(root, 'restored');
        await expect(BacktestDatasetStore.restoreBackup(bundleLink, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/outside the repository/i);
    });

    it('anchors repository exclusion to the explicit repositoryRoot, not the working directory', async () => {
        const repositoryRoot = await mkdtemp(join(tmpdir(), 'pfo-backtest-repo-'));
        const cwdDirectory = await mkdtemp(join(tmpdir(), 'pfo-backtest-cwd-'));
        directories.push(repositoryRoot, cwdDirectory);
        const previousCwd = process.cwd();
        process.chdir(cwdDirectory);
        try {
            expect(() => new BacktestDatasetStore({
                catalogPath: join(repositoryRoot, 'catalog.sqlite'),
                artifactDirectory: join(cwdDirectory, 'artifacts'),
                repositoryRoot
            })).toThrow(/outside the repository/i);
            const store = new BacktestDatasetStore({
                catalogPath: join(cwdDirectory, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(cwdDirectory, 'artifacts'),
                repositoryRoot
            });
            stores.push(store);
            expect(store.listDatasets()).toHaveLength(0);
        } finally {
            process.chdir(previousCwd);
        }
    });

    it('anchors the default repository root to the real checkout, not the working directory', async () => {
        const repositoryRoot = resolveBacktestRepositoryRoot();
        const cwdDirectory = await mkdtemp(join(tmpdir(), 'pfo-backtest-cwd-'));
        directories.push(cwdDirectory);
        const previousCwd = process.cwd();
        process.chdir(cwdDirectory);
        try {
            expect(() => new BacktestDatasetStore({
                catalogPath: join(repositoryRoot, 'catalog', 'datasets.sqlite'),
                artifactDirectory: join(cwdDirectory, 'artifacts')
            })).toThrow(/outside the repository/i);
        } finally {
            process.chdir(previousCwd);
        }
    });

    it('loads no findings log and reports none stored before any save', async () => {
        const { store } = await createStore();
        expect(await store.loadFindingsLog()).toBeNull();
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            findingsLog: { present: false, valid: true, totalChecks: 0, totalFindings: 0 }
        });
    });

    it('saves and reloads a findings log exactly, and refuses a shorter or edited replacement', async () => {
        const { store, root } = await createStore();
        const log = twoCheckFindingsLog();
        await store.saveFindingsLog(log);

        const reloaded = await store.loadFindingsLog();
        expect(reloaded).toEqual(log);
        if (reloaded === null) {
            throw new Error('Stored findings log was not reloaded.');
        }
        expect(serializeLedgerReconciliationFindingsLog(reloaded)).toBe(
            serializeLedgerReconciliationFindingsLog(log),
        );
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            findingsLog: { present: true, valid: true, totalChecks: 2, totalFindings: 1 }
        });
        expect((await stat(join(root, 'catalog', 'findings-log.json'))).isFile()).toBe(true);

        await expect(store.saveFindingsLog(oneCheckFindingsLog())).rejects.toThrow(/must not drop stored checks/);
        const otherSource = createLedgerReconciliationFindingsLog(
            'Another ledger',
            new Date('2026-03-01T00:00:00.000Z'),
        );
        await expect(store.saveFindingsLog(otherSource)).rejects.toThrow(/must keep the stored sourceName/);
        const edited = recheckFindingsEntry({
            ...(log.entries[1] as unknown as Record<string, unknown>),
            findings: [
                {
                    ...((log.entries[1] as unknown as Record<string, unknown>)['findings'] as Array<Record<string, unknown>>)[0],
                    reason: 'Edited reason.',
                },
            ],
        });
        await expect(
            store.saveFindingsLog({ ...log, entries: [log.entries[0], edited] } as unknown as typeof log),
        ).rejects.toThrow(/must keep every stored check unchanged/);
        expect(await store.loadFindingsLog()).toEqual(log);
    });

    it('stores the findings log with owner-only (0600) permissions under umask 022', async () => {
        const previousUmask = process.umask(0o022);
        try {
            const { store, root } = await createStore();
            await store.saveFindingsLog(twoCheckFindingsLog());
            await assertPrivateFilePermissions(join(root, 'catalog', 'findings-log.json'));
        } finally {
            process.umask(previousUmask);
        }
    });

    it('reports a tampered stored findings log in checkIntegrity and refuses to back it up', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const storedPath = join(root, 'catalog', 'findings-log.json');
        await writeFile(storedPath, '{"schemaVersion":1,"tampered":true}\n', 'utf8');

        const report = await store.checkIntegrity();
        expect(report.ok).toBe(false);
        expect(report.findingsLog).toMatchObject({ present: true, valid: false });
        expect(report.catalogErrors.some((error) => /findings log is invalid/i.test(error))).toBe(true);
        await expect(store.loadFindingsLog()).rejects.toThrow();
        await expect(store.createBackup(join(root, 'must-not-publish'))).rejects.toThrow(/integrity check failed/i);
        await expect(readFile(join(root, 'must-not-publish', 'manifest.json'))).rejects.toThrow();
    });

    it('backs up and restores a stored findings log with exact byte fidelity', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const log = twoCheckFindingsLog();
        await store.saveFindingsLog(log);
        const backupPath = join(root, 'findings-backup');

        const result = await store.createBackup(backupPath);
        expect(result).toMatchObject({ path: backupPath, datasetVersions: 1, artifacts: 1, findingsLog: { totalChecks: 2, totalFindings: 1 } });
        const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as unknown as {
            format: string; formatVersion: number; catalogSchemaVersion: number;
            findingsLog: { file: string; schemaVersion: number; sha256: string; byteLength: number; totalChecks: number; totalFindings: number } | null;
        };
        expect(manifest).toMatchObject({ format: 'PFO-BACKTEST-BACKUP', formatVersion: 4, catalogSchemaVersion: 1 });
        expect(manifest.findingsLog).toMatchObject({
            file: 'findings-log.json', schemaVersion: 1,
            sha256: createHash('sha256').update(serializeLedgerReconciliationFindingsLog(log)).digest('hex'),
            byteLength: Buffer.byteLength(serializeLedgerReconciliationFindingsLog(log)),
            totalChecks: 2, totalFindings: 1
        });
        expect(await readFile(join(backupPath, 'findings-log.json'), 'utf8')).toBe(
            serializeLedgerReconciliationFindingsLog(log),
        );

        const restoreRoot = join(root, 'findings-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        const restoredLog = await restored.loadFindingsLog();
        expect(restoredLog).toEqual(log);
        if (restoredLog === null) {
            throw new Error('Restored findings log was not loaded.');
        }
        expect(serializeLedgerReconciliationFindingsLog(restoredLog)).toBe(
            serializeLedgerReconciliationFindingsLog(log),
        );
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true, findingsLog: { present: true, valid: true, totalChecks: 2, totalFindings: 1 }
        });
    });

    it('backs up without a findings log and restores with none stored', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'no-log-backup');

        const result = await store.createBackup(backupPath);
        expect(result.findingsLog).toBeNull();
        const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as unknown as {
            findingsLog: unknown;
        };
        expect(manifest.findingsLog).toBeNull();
        await expect(readFile(join(backupPath, 'findings-log.json'))).rejects.toThrow();

        const restoreRoot = join(root, 'no-log-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadFindingsLog()).toBeNull();
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
    });

    it('restores a format-version-1 bundle without a findings log', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'v1-bundle');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        delete manifest['findingsLog'];
        delete manifest['importOutcomeReports'];
        manifest['formatVersion'] = 1;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'v1-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadFindingsLog()).toBeNull();
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true });
    });

    it('rejects a format-version-1 bundle that claims a findings log', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'v1-claims-log');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        manifest['formatVersion'] = 1;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/must not carry a findings log/);
    });

    it('rejects a bundle whose findings-log bytes were tampered', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'tampered-bytes');
        await store.createBackup(backupPath);
        const logPath = join(backupPath, 'findings-log.json');
        const text = await readFile(logPath, 'utf8');
        await writeFile(logPath, text.replace('quantity-mismatch', 'quantity-mismatcx'), 'utf8');

        const restoreRoot = join(root, 'tampered-rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/digest verification failed/);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'catalog', 'findings-log.json'))).rejects.toThrow();
    });

    it('rejects a bundle whose findings log carries an invented kind even with recomputed checksums', async () => {
        const { store, root } = await createStore();
        const log = twoCheckFindingsLog();
        await store.saveFindingsLog(log);
        const backupPath = join(root, 'invented-kind');
        await store.createBackup(backupPath);
        const logPath = join(backupPath, 'findings-log.json');
        const parsed = JSON.parse(await readFile(logPath, 'utf8')) as {
            entries: Array<Record<string, unknown>>;
            totalChecks: number;
            totalFindings: number;
        };
        const entry = parsed.entries[1] as Record<string, unknown>;
        const findings = entry['findings'] as Array<Record<string, unknown>>;
        parsed.entries[1] = recheckFindingsEntry({
            ...entry,
            findings: [{ ...findings[0], kind: 'invented-kind' }],
        });
        const tamperedText = JSON.stringify(parsed, null, 2) + '\n';
        await writeFile(logPath, tamperedText, 'utf8');
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            findingsLog: { sha256: string; byteLength: number };
        };
        manifest.findingsLog.sha256 = createHash('sha256').update(tamperedText).digest('hex');
        manifest.findingsLog.byteLength = Buffer.byteLength(tamperedText);
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        const restoreRoot = join(root, 'invented-rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/unsupported kind/);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'catalog', 'findings-log.json'))).rejects.toThrow();
    });

    it('rejects a bundle whose findings-log manifest counts disagree with the log', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'wrong-counts');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            findingsLog: { totalFindings: number };
        };
        manifest.findingsLog.totalFindings = 99;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/do not match/);
    });

    it('rejects a bundle whose findings-log schema version is not 1', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'wrong-schema');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            findingsLog: { schemaVersion: number };
        };
        manifest.findingsLog.schemaVersion = 2;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/unsupported schema version/);
    });

    it('rejects a bundle whose findings-log file is missing', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'missing-log');
        await store.createBackup(backupPath);
        await unlink(join(backupPath, 'findings-log.json'));

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/missing from the bundle/);
    });

    it('refuses to restore over an existing findings log', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'log-restore-source');
        await store.createBackup(backupPath);
        const firstRoot = join(root, 'first-restore');
        const first = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(firstRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(firstRoot, 'artifacts')
        });
        stores.push(first);

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(firstRoot, 'catalog', 'other.sqlite'),
            artifactDirectory: join(root, 'second-artifacts')
        })).rejects.toThrow(/findings-log destination already exists/);
    });

    it('loads no import outcome reports and reports none stored before any save', async () => {
        const { store } = await createStore();
        expect(await store.loadImportOutcomeReports()).toBeNull();
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            importOutcomeReports: { present: false, valid: true, reportCount: 0, committedCount: 0, skippedCount: 0 }
        });
    });

    it('saves and reloads an import outcome collection exactly, and refuses a shorter or edited replacement', async () => {
        const { store, root } = await createStore();
        const collection = outcomeReportCollection();
        await store.saveImportOutcomeReports(collection);

        const reloaded = await store.loadImportOutcomeReports();
        expect(reloaded).toEqual(collection);
        if (reloaded === null) {
            throw new Error('Stored import outcome reports were not reloaded.');
        }
        expect(serializeImportOutcomeReportCollection(reloaded)).toBe(
            serializeImportOutcomeReportCollection(collection),
        );
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true,
            importOutcomeReports: { present: true, valid: true, reportCount: 1, committedCount: 1, skippedCount: 0 }
        });
        expect((await stat(join(root, 'catalog', 'import-outcome-reports.json'))).isFile()).toBe(true);
        await assertPrivateFilePermissions(join(root, 'catalog', 'import-outcome-reports.json'));

        const empty = createImportOutcomeReportCollection({
            sourceName: outcomeSourceName,
            createdAt: new Date('2026-03-01T04:00:00.000Z'),
        });
        await expect(store.saveImportOutcomeReports(empty)).rejects.toThrow(/must not drop stored reports/);
        const otherSource = createImportOutcomeReportCollection({
            sourceName: 'Another statement',
            createdAt: new Date('2026-03-01T04:00:00.000Z'),
        });
        await expect(store.saveImportOutcomeReports(otherSource)).rejects.toThrow(/must keep the stored sourceName/);
    });

    it('reports a tampered stored outcome collection in checkIntegrity and refuses to back it up', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const storedPath = join(root, 'catalog', 'import-outcome-reports.json');
        const text = await readFile(storedPath, 'utf8');
        await writeFile(storedPath, text.replace('"committedCount": 1', '"committedCount": 99'), 'utf8');

        const report = await store.checkIntegrity();
        expect(report.ok).toBe(false);
        expect(report.importOutcomeReports).toMatchObject({ present: true, valid: false });
        expect(report.catalogErrors.some((error) => error.includes('Import outcome report collection is invalid'))).toBe(true);
        await expect(store.createBackup(join(root, 'refused'))).rejects.toThrow(/integrity check failed/);
    });

    it('backs up and restores a stored outcome collection with exact byte fidelity', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const collection = outcomeReportCollection();
        await store.saveImportOutcomeReports(collection);
        const backupPath = join(root, 'reports-bundle');
        const result = await store.createBackup(backupPath);
        expect(result).toMatchObject({
            path: backupPath, datasetVersions: 1, artifacts: 1,
            importOutcomeReports: { reportCount: 1, committedCount: 1, skippedCount: 0 }
        });
        const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as {
            format: string; formatVersion: number; catalogSchemaVersion: number;
            importOutcomeReports: { file: string; schemaVersion: number; sha256: string; byteLength: number; reportCount: number; committedCount: number; skippedCount: number } | null;
        };
        expect(manifest).toMatchObject({ format: 'PFO-BACKTEST-BACKUP', formatVersion: 4, catalogSchemaVersion: 1 });
        expect(manifest.importOutcomeReports).toMatchObject({
            file: 'import-outcome-reports.json', schemaVersion: 1,
            reportCount: 1, committedCount: 1, skippedCount: 0,
        });
        expect(await readFile(join(backupPath, 'import-outcome-reports.json'), 'utf8')).toBe(
            serializeImportOutcomeReportCollection(collection),
        );

        const restoreRoot = join(root, 'reports-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadImportOutcomeReports()).toEqual(collection);
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true, importOutcomeReports: { present: true, valid: true, reportCount: 1, committedCount: 1, skippedCount: 0 }
        });
    });

    it('backs up without an outcome collection and restores with none stored', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        const backupPath = join(root, 'no-reports-bundle');
        const result = await store.createBackup(backupPath);
        expect(result.importOutcomeReports).toBeNull();
        const manifest = JSON.parse(await readFile(join(backupPath, 'manifest.json'), 'utf8')) as {
            importOutcomeReports: unknown;
        };
        expect(manifest.importOutcomeReports).toBeNull();
        await expect(readFile(join(backupPath, 'import-outcome-reports.json'))).rejects.toThrow();

        const restoreRoot = join(root, 'no-reports-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadImportOutcomeReports()).toBeNull();
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
    });

    it('restores a format-version-2 bundle without an outcome collection', async () => {
        const { store, root } = await createStore();
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv));
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'v2-bundle');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        delete manifest['importOutcomeReports'];
        manifest['formatVersion'] = 2;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
        await unlink(join(backupPath, 'import-outcome-reports.json'));

        const restoreRoot = join(root, 'v2-restored');
        const restored = await BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        });
        stores.push(restored);
        expect(await restored.loadImportOutcomeReports()).toBeNull();
        expect(await restored.loadDataset(dataset.id, dataset.version)).toEqual(dataset);
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true });
    });

    it('rejects a format-version-2 bundle that claims outcome reports', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'v2-claims-reports');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        manifest['formatVersion'] = 2;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/must not carry an import outcome reports entry/);
    });

    it('rejects a bundle whose outcome-reports bytes were tampered', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'reports-tampered-bytes');
        await store.createBackup(backupPath);
        const reportsPath = join(backupPath, 'import-outcome-reports.json');
        const text = await readFile(reportsPath, 'utf8');
        await writeFile(reportsPath, text.replace('"committed"', '"committxd"'), 'utf8');

        const restoreRoot = join(root, 'reports-tampered-rejected');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/digest verification failed/);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'catalog', 'import-outcome-reports.json'))).rejects.toThrow();
    });

    it('rejects a bundle whose outcome-reports manifest counts disagree with the collection', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'reports-wrong-counts');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            importOutcomeReports: { committedCount: number };
        };
        manifest.importOutcomeReports.committedCount = 99;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/do not match/);
    });

    it('rejects a bundle whose outcome-reports schema version is not 1', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'reports-wrong-schema');
        await store.createBackup(backupPath);
        const manifestPath = join(backupPath, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            importOutcomeReports: { schemaVersion: number };
        };
        manifest.importOutcomeReports.schemaVersion = 2;
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'rejected', 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(root, 'rejected', 'artifacts')
        })).rejects.toThrow(/unsupported schema version/);
    });

    it('refuses to restore over an existing outcome collection', async () => {
        const { store, root } = await createStore();
        await store.saveImportOutcomeReports(outcomeReportCollection());
        const backupPath = join(root, 'reports-overwrite-source');
        await store.createBackup(backupPath);

        const restoreRoot = join(root, 'reports-overwrite-target');
        await mkdir(join(restoreRoot, 'catalog'), { recursive: true });
        await writeFile(join(restoreRoot, 'catalog', 'import-outcome-reports.json'), '{}\n', 'utf8');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts')
        })).rejects.toThrow(/import-outcome-reports destination already exists/);
    });

    it('cleans a restore interrupted before catalog publication without leaving a published findings log', async () => {
        const { store, root } = await createStore();
        await store.saveFindingsLog(twoCheckFindingsLog());
        const backupPath = join(root, 'log-fault-source');
        await store.createBackup(backupPath);
        const restoreRoot = join(root, 'log-fault-target');
        await expect(BacktestDatasetStore.restoreBackup(backupPath, {
            catalogPath: join(restoreRoot, 'catalog', 'datasets.sqlite'),
            artifactDirectory: join(restoreRoot, 'artifacts'),
            faultInjector: (point) => {
                if (point === 'before-restore-catalog-publish') { throw new Error('simulated restore interruption'); }
            }
        })).rejects.toThrow(/simulated restore interruption/i);
        await expect(readFile(join(restoreRoot, 'catalog', 'datasets.sqlite'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'catalog', 'findings-log.json'))).rejects.toThrow();
        await expect(readFile(join(restoreRoot, 'artifacts'))).rejects.toThrow();
    });
});

it('recovers synthetic datasets and its artifacts from a verified offline transfer', async () => {
    const { store, root } = await createStore();
    await store.importDataset(importBacktestDatasetCsv(csv, metadata), Buffer.from(csv));
    const before = store.listDatasets();
    expect(before).toHaveLength(1);
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const target = rehearseOfflineCopy(root, join('catalog', 'datasets.sqlite'));
    const restored = new BacktestDatasetStore({
        catalogPath: join(target, 'catalog', 'datasets.sqlite'),
        artifactDirectory: join(target, 'artifacts')
    });
    stores.push(restored);
    expect(restored.listDatasets()).toEqual(before);
    expect((await restored.checkIntegrity()).ok).toBe(true);
});
