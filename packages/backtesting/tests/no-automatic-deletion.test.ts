import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type { BacktestDatasetCsvImportMetadata } from '../src/csv-import.js';
import { importBacktestDatasetCsv } from '../src/csv-import.js';
import { BacktestDatasetWorkspace } from '../src/dataset-workspace.js';
import { BacktestDatasetStore } from '../src/storage.js';

const FORBIDDEN_METHOD = /delete|prune|expire|purge|destroy|removeDataset|retireDataset/iu;

const manifest = '#PFO-BACKTEST-DATASET,1,OHLCV';
const headers = 'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId';
const first = '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1';
const csv = [manifest, headers, first].join('\r\n') + '\r\n';
const metadata: BacktestDatasetCsvImportMetadata = {
    id: 'no-delete-fixture-1',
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
        startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-01T23:59:59.000Z',
        status: 'complete', expectedBarEndAt: ['2026-01-01T10:00:00.000Z']
    }
};

const directories: string[] = [];
const stores: BacktestDatasetStore[] = [];

afterEach(async () => {
    for (const store of stores.splice(0)) { store.close(); }
    for (const directory of directories.splice(0)) {
        await rm(directory, { recursive: true, force: true });
    }
});

function prototypeMethodNames(target: object): string[] {
    const names: string[] = [];
    let current: object | null = target;
    while (current !== null && current !== Object.prototype) {
        names.push(...Object.getOwnPropertyNames(current));
        current = Object.getPrototypeOf(current) as object | null;
    }
    return [...new Set(names)];
}

describe('no automatic deletion', () => {
    it('exposes no delete/prune/expire/purge API on the store or workspace surface', () => {
        for (const target of [BacktestDatasetStore.prototype, BacktestDatasetWorkspace.prototype]) {
            const forbidden = prototypeMethodNames(target).filter((name) => FORBIDDEN_METHOD.test(name));
            expect(forbidden).toEqual([]);
        }
        // Static surface too: restore is the only lifecycle operation besides open/import/list/load/backup.
        expect(prototypeMethodNames(BacktestDatasetStore).filter((name) => FORBIDDEN_METHOD.test(name))).toEqual([]);
        expect(prototypeMethodNames(BacktestDatasetWorkspace).filter((name) => FORBIDDEN_METHOD.test(name))).toEqual([]);
    });

    it('documents the complete public surface so a future deletion method cannot slip in unnoticed', () => {
        expect(prototypeMethodNames(BacktestDatasetStore.prototype).sort()).toEqual([
            'accountIntegrationWorkspace', 'artifactPath', 'assertOpen', 'checkIntegrity', 'close', 'constructor', 'createBackup',
            'importDataset', 'initializeSchema', 'listDatasets', 'loadDataset', 'loadFindingsLog',
            'loadImportOutcomeReports', 'publishArtifact', 'saveFindingsLog', 'saveImportOutcomeReports',
            'verifyArtifact'
        ]);
        expect(prototypeMethodNames(BacktestDatasetWorkspace.prototype).sort()).toEqual([
            'checkIntegrity', 'close', 'constructor', 'createBackup', 'importCsv', 'listDatasets', 'loadDataset',
            'loadFindingsLog', 'loadImportOutcomeReports', 'saveFindingsLog', 'saveImportOutcomeReports'
        ]);
    });

    it('checkIntegrity reports an orphan artifact without deleting it', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-no-delete-'));
        directories.push(root);
        const catalogDirectory = join(root, 'catalog');
        const artifactDirectory = join(root, 'artifacts');
        await mkdir(catalogDirectory, { recursive: true });
        const store = new BacktestDatasetStore({
            catalogPath: join(catalogDirectory, 'datasets.sqlite'), artifactDirectory
        });
        stores.push(store);
        const dataset = importBacktestDatasetCsv(csv, metadata);
        await store.importDataset(dataset, Buffer.from(csv, 'utf8'));

        const orphanDigest = 'b'.repeat(64);
        const orphanPath = join(artifactDirectory, 'sha256', orphanDigest.slice(0, 2), orphanDigest.slice(2, 4), orphanDigest + '.csv');
        await mkdir(join(artifactDirectory, 'sha256', orphanDigest.slice(0, 2), orphanDigest.slice(2, 4)), { recursive: true });
        await writeFile(orphanPath, 'orphan bytes\n', 'utf8');

        const report = await store.checkIntegrity();
        expect(report.orphanArtifacts).toContain(orphanDigest);
        expect(existsSync(orphanPath)).toBe(true);
        expect(report.referencedArtifacts).toBe(1);
        expect(report.verifiedArtifacts).toBe(1);
        expect(await store.loadDataset('no-delete-fixture-1', 1)).toBeTruthy();
    });
});
