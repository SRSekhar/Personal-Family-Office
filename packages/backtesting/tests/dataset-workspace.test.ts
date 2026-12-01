import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
import { BacktestDatasetWorkspace } from '../src/dataset-workspace.js';

const csv = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1'
].join('\r\n') + '\r\n';

const metadata: BacktestDatasetCsvImportMetadata = {
    id: 'workspace-fixture',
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

const roots: string[] = [];
const workspaces: BacktestDatasetWorkspace[] = [];

function makeOptions(root: string, env: NodeJS.ProcessEnv = {}): {
    env: NodeJS.ProcessEnv;
    repositoryRoot: string;
} {
    const catalogPath = join(root, 'catalog', 'catalog.sqlite');
    const artifactDirectory = join(root, 'artifacts');
    return {
        env: {
            ...env,
            PFO_BACKTEST_CATALOG_PATH: catalogPath,
            PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory
        },
        repositoryRoot: process.cwd()
    };
}

async function createWorkspace(): Promise<{ workspace: BacktestDatasetWorkspace; root: string }> {
    const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-workflow-'));
    roots.push(root);
    const workspace = BacktestDatasetWorkspace.open(makeOptions(root));
    workspaces.push(workspace);
    return { workspace, root };
}

afterEach(async (): Promise<void> => {
    for (const workspace of workspaces.splice(0)) {
        workspace.close();
    }
    for (const root of roots.splice(0)) {
        await rm(root, { recursive: true, force: true });
    }
});

describe('BacktestDatasetWorkspace', () => {
    it('explicitly initializes storage, imports exact CSV bytes, lists and reloads the dataset', async (): Promise<void> => {
        const { workspace } = await createWorkspace();
        const bytes = Buffer.from(csv, 'utf8');
        const imported = await workspace.importCsv(bytes, metadata);

        expect(imported).toMatchObject({ id: metadata.id, version: 1, observationCount: 2 });
        expect(workspace.listDatasets()).toEqual([imported]);
        const loaded = await workspace.loadDataset(metadata.id, 1);
        expect(loaded).toMatchObject({ id: metadata.id, version: 1 });
        expect(loaded.bars).toHaveLength(2);
        expect(loaded.bars[0]?.close).toBe(105);
        expect(await workspace.checkIntegrity()).toMatchObject({ ok: true, referencedArtifacts: 1, verifiedArtifacts: 1 });
    });

    it('rejects malformed UTF-8 before creating a dataset version', async (): Promise<void> => {
        const { workspace } = await createWorkspace();
        await expect(workspace.importCsv(Uint8Array.from([0xc3, 0x28]), metadata))
            .rejects.toThrow('valid UTF-8');
        expect(workspace.listDatasets()).toEqual([]);
    });

    it('enforces NSE daily-only scope through the host import workflow', async (): Promise<void> => {
        const { workspace } = await createWorkspace();
        await expect(workspace.importCsv(Buffer.from(csv), {
            ...metadata, instrument: { ...metadata.instrument, exchange: 'BSE' }
        })).rejects.toThrow('NSE instruments only');
        expect(workspace.listDatasets()).toEqual([]);
    });

    it('creates and restores a standalone backup without overwriting either destination', async (): Promise<void> => {
        const { workspace, root } = await createWorkspace();
        await workspace.importCsv(Buffer.from(csv), metadata);
        const backupDirectory = join(root, 'backup-bundle');
        const backup = await workspace.createBackup(backupDirectory);
        expect(backup).toMatchObject({ datasetVersions: 1, artifacts: 1 });

        const restoreRoot = join(root, 'restored');
        const restored = await BacktestDatasetWorkspace.restoreBackup(
            backupDirectory, makeOptions(restoreRoot)
        );
        workspaces.push(restored);
        expect(restored.listDatasets()).toHaveLength(1);
        expect(await restored.loadDataset(metadata.id, 1)).toEqual(await workspace.loadDataset(metadata.id, 1));
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true, referencedArtifacts: 1, verifiedArtifacts: 1 });

        await expect(BacktestDatasetWorkspace.restoreBackup(
            backupDirectory, makeOptions(restoreRoot)
        )).rejects.toThrow('already exists');
    });

    it('keeps catalog and artifact paths isolated from the repository and each other', async (): Promise<void> => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-workflow-paths-'));
        roots.push(root);
        const nestedOptions = {
            env: {
                PFO_BACKTEST_CATALOG_PATH: join(root, 'catalog', 'catalog.sqlite'),
                PFO_BACKTEST_ARTIFACT_DIRECTORY: join(root, 'catalog', 'artifacts')
            },
            repositoryRoot: process.cwd()
        };
        expect(() => BacktestDatasetWorkspace.open(nestedOptions)).toThrow('separate directory trees');
    });

    it('saves a findings log through the workspace and restores it from a backup', async (): Promise<void> => {
        const { workspace, root } = await createWorkspace();
        await workspace.importCsv(Buffer.from(csv), metadata);
        const report = createInvestmentLedgerReconciliationReport({
            transactions: [
                new InvestmentTransaction({
                    id: Identifier.create('tx-1'),
                    accountId: 'account-1',
                    instrumentId: 'instrument-1',
                    type: InvestmentTransactionType.Purchase,
                    quantity: 10,
                    unitPrice: new Money(100, Currency.INR),
                    cashAmount: new Money(-1_000, Currency.INR),
                    date: new Date('2026-01-15T00:00:00.000Z'),
                    recordedAt: new Date('2026-01-15T00:00:00.000Z'),
                }),
            ],
            accounts: [
                new InvestmentAccount(
                    Identifier.create('account-1'),
                    'Account account-1',
                    InvestmentAccountType.Brokerage,
                    Currency.INR,
                    'Synthetic Bank',
                ),
            ],
            instruments: [
                new InvestmentInstrument(
                    Identifier.create('instrument-1'),
                    'Instrument instrument-1',
                    InvestmentType.Equity,
                    Currency.INR,
                    { symbol: 'SYNTH' },
                ),
            ],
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
            sourceName: 'Synthetic reconciliation check',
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
                    expectedBalancePaise: 400_000,
                },
            ],
        });
        const log = appendReconciliationCheckToLog(
            createLedgerReconciliationFindingsLog(
                'Synthetic reconciliation check',
                new Date('2026-03-01T00:00:00.000Z'),
            ),
            report,
            { checkedAt: new Date('2026-03-01T09:30:00.000Z') },
        );
        await workspace.saveFindingsLog(log);
        expect(await workspace.loadFindingsLog()).toEqual(log);

        const backupDirectory = join(root, 'findings-backup');
        const backup = await workspace.createBackup(backupDirectory);
        expect(backup).toMatchObject({ findingsLog: { totalChecks: 1, totalFindings: 0 } });

        const restoreRoot = join(root, 'findings-restored');
        const restored = await BacktestDatasetWorkspace.restoreBackup(
            backupDirectory, makeOptions(restoreRoot)
        );
        workspaces.push(restored);
        const restoredLog = await restored.loadFindingsLog();
        expect(restoredLog).toEqual(log);
        if (restoredLog === null) {
            throw new Error('Restored findings log was not loaded.');
        }
        expect(serializeLedgerReconciliationFindingsLog(restoredLog)).toBe(
            serializeLedgerReconciliationFindingsLog(log),
        );
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true, findingsLog: { present: true, valid: true, totalChecks: 1, totalFindings: 0 }
        });
    });

    it('saves, backs up and restores an import outcome collection through the workspace', async () => {
        const { workspace, root } = await createWorkspace();
        const ledger = new InvestmentLedger([
            new InvestmentTransaction({
                id: Identifier.create('tx-1'),
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: InvestmentTransactionType.Purchase,
                quantity: 10,
                unitPrice: new Money(100, Currency.INR),
                cashAmount: new Money(-1_000, Currency.INR),
                date: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-01-15T00:00:00.000Z'),
            }),
        ]);
        const csvText = exportInvestmentLedgerToCsv(ledger, {
            sourceName: 'Synthetic broker statement',
            exportedAt: new Date('2026-03-01T04:00:00.000Z'),
        });
        const preview = previewInvestmentLedgerCsvImport(csvText, {
            sourceName: 'Synthetic broker statement',
            parsedAt: new Date('2026-03-01T04:05:00.000Z'),
        });
        const { report } = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName: 'Synthetic broker statement',
            importedAt: new Date('2026-03-01T04:10:00.000Z'),
        });
        const collection = appendImportOutcomeReportToCollection(
            createImportOutcomeReportCollection({
                sourceName: 'Synthetic broker statement',
                createdAt: new Date('2026-03-01T04:00:00.000Z'),
            }),
            report,
        );
        await workspace.saveImportOutcomeReports(collection);
        expect(await workspace.loadImportOutcomeReports()).toEqual(collection);

        const backupDirectory = join(root, 'reports-backup');
        const backup = await workspace.createBackup(backupDirectory);
        expect(backup).toMatchObject({
            importOutcomeReports: { reportCount: 1, committedCount: 1, skippedCount: 0 },
        });

        const restoreRoot = join(root, 'reports-restored');
        const restored = await BacktestDatasetWorkspace.restoreBackup(
            backupDirectory, makeOptions(restoreRoot)
        );
        workspaces.push(restored);
        const restoredCollection = await restored.loadImportOutcomeReports();
        expect(restoredCollection).toEqual(collection);
        if (restoredCollection === null) {
            throw new Error('Restored import outcome reports were not loaded.');
        }
        expect(serializeImportOutcomeReportCollection(restoredCollection)).toBe(
            serializeImportOutcomeReportCollection(collection),
        );
        expect(await restored.checkIntegrity()).toMatchObject({
            ok: true,
            importOutcomeReports: { present: true, valid: true, reportCount: 1, committedCount: 1, skippedCount: 0 },
        });
    });
});
