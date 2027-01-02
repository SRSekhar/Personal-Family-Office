import { execFile } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { contextPackEvidence, payloadSha256 } from './verify-backups.mjs';
import { WorkspaceDatabase } from '../dashboard/workspace-database.mjs';
import { createSideStoreBackup } from '../dashboard/side-store-backup.mjs';
import { BacktestDatasetWorkspace } from '../../packages/backtesting/dist/index.js';
import { Currency } from '../../packages/models/dist/index.js';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'verify-backups.mjs');
const temporaryDirectories = [];
afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

function runCli(args) {
    return new Promise((resolvePromise) => {
        execFile(process.execPath, [CLI, ...args], { timeout: 120000 }, (error, stdout, stderr) => {
            resolvePromise({
                code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
                stdout,
                stderr,
            });
        });
    });
}

const WORKSPACE_PAYLOAD = {
    schemaVersion: 16,
    currency: 'INR',
    exportedAt: '2026-10-28T00:00:00.000Z',
    records: [
        { id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 },
    ],
    goals: [],
    cashFlowEntries: [],
    budgets: [],
    historicalSnapshots: [],
    investmentAccounts: [],
    investmentInstruments: [],
    investmentTransactions: [],
    investmentValuations: [],
    investmentCashAccounts: [],
    investmentCashMovements: [],
    investmentCashTransfers: [],
    investmentCashStatements: [],
    investmentAllocationPolicies: [],
    investmentConcentrationPolicies: [],
    investmentExposureClassifications: [],
    investmentExposurePolicies: [],
    investmentDrawdownSnapshots: [],
    investmentDrawdownCalendars: [],
    investmentStatementEvidence: [],
    familyMembers: [],
    familyInstitutions: [],
    familyAccounts: [],
    familyManualHoldings: [],
    familyLiabilities: [],
    ledgerImportTemplates: [],
    ledgerPendingReviewQueue: [],
    ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
};

const CSV =
    [
        '#PFO-BACKTEST-DATASET,1,OHLCV',
        'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
        '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
        '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1',
    ].join('\r\n') + '\r\n';

const METADATA = {
    id: 'verify-fixture',
    version: 1,
    instrument: {
        instrumentId: 'instrument-1',
        name: 'Synthetic Instrument',
        currency: Currency.INR,
        symbol: 'SYN',
        exchange: 'NSE',
    },
    interval: '1d',
    adjustmentBasis: 'unadjusted',
    marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied',
        name: 'Synthetic fixture',
        licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed',
        attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation',
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z',
        endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
    },
};

async function makeSqliteBackup() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-verify-sqlite-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'workspace.sqlite');
    const database = new WorkspaceDatabase(databasePath);
    try {
        database.saveWorkspace(WORKSPACE_PAYLOAD, null);
        const backup = await database.createOnlineBackup();
        return { directory, databasePath, backup };
    } finally {
        database.close();
    }
}

async function makeManagedBackup() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-verify-managed-'));
    temporaryDirectories.push(directory);
    const root = join(directory, 'store');
    const workspace = BacktestDatasetWorkspace.open({
        env: {
            ...process.env,
            PFO_BACKTEST_CATALOG_PATH: join(root, 'catalog', 'catalog.sqlite'),
            PFO_BACKTEST_ARTIFACT_DIRECTORY: join(root, 'artifacts'),
        },
        repositoryRoot: process.cwd(),
    });
    try {
        await workspace.importCsv(Buffer.from(CSV, 'utf8'), METADATA);
        const managedDir = join(directory, 'managed-backups');
        const id = 'backup-' + Date.now() + '-11111111-2222-3333-4444-555555555555';
        await workspace.createBackup(join(managedDir, id));
        return { directory, managedDir, id };
    } finally {
        workspace.close();
    }
}

// Each test builds real backups and spawns the CLI as a child process,
// so they run well past the 5 s default under full-suite CPU contention
// (the three heaviest timed out at ~5 s in the full run). The 30 s budget
// follows the existing convention in backtesting-run-report.test.js; it
// changes no assertion, only the time allowed for real I/O.
describe('contextPackEvidence and payloadSha256 (raw-payload evidence)', () => {
    it('reports present bridge records with counts and hash-only share log', () => {
        expect(
            contextPackEvidence({
                contextPackBridgeRecords: {
                    shareLog: [{ packHash: 'abc' }, { packHash: 'def' }],
                    inbox: [{ status: 'quarantined' }, { status: 'accepted' }, { status: 'quarantined' }],
                },
            }),
        ).toEqual({
            bridgeRecordsPresent: true,
            bridgeRecordsMalformed: false,
            shareLogEntryCount: 2,
            inboxRecordCount: 3,
            quarantinedCount: 2,
            hashOnlyShareLog: true,
            exportEnablementCarried: false,
        });
    });

    it('reports hashOnlyShareLog false when a share-log entry carries pack content', () => {
        const evidence = contextPackEvidence({
            contextPackBridgeRecords: {
                shareLog: [{ packHash: 'abc', pack: { fields: [] } }],
                inbox: [],
            },
        });
        expect(evidence.hashOnlyShareLog).toBe(false);
        expect(evidence.shareLogEntryCount).toBe(1);
        expect(evidence.inboxRecordCount).toBe(0);
        expect(evidence.quarantinedCount).toBe(0);
    });

    it('does not overstate malformed bridge records: malformed, null counts, hash-only unknown', () => {
        for (const malformed of [null, 'records', [], {}, { shareLog: 'nope', inbox: [] }, { shareLog: [] }]) {
            const evidence = contextPackEvidence({ contextPackBridgeRecords: malformed });
            expect(evidence.bridgeRecordsPresent).toBe(true);
            expect(evidence.bridgeRecordsMalformed).toBe(true);
        }
        expect(contextPackEvidence({ contextPackBridgeRecords: null })).toEqual({
            bridgeRecordsPresent: true,
            bridgeRecordsMalformed: true,
            shareLogEntryCount: null,
            inboxRecordCount: null,
            quarantinedCount: null,
            hashOnlyShareLog: null,
            exportEnablementCarried: false,
        });
        // A non-object share-log entry is not hash-only evidence
        // (and must not throw on the `in` checks).
        expect(
            contextPackEvidence({
                contextPackBridgeRecords: { shareLog: ['abc', null], inbox: [] },
            }).hashOnlyShareLog,
        ).toBe(false);
        // Absent is absent, not malformed and not zero.
        expect(contextPackEvidence({})).toEqual({
            bridgeRecordsPresent: false,
            bridgeRecordsMalformed: false,
            shareLogEntryCount: null,
            inboxRecordCount: null,
            quarantinedCount: null,
            hashOnlyShareLog: null,
            exportEnablementCarried: false,
        });
    });

    it('canonical hash refuses undefined and non-finite numbers instead of colliding', () => {
        expect(() => payloadSha256({ a: undefined })).toThrow(TypeError);
        expect(() => payloadSha256({ a: Number.NaN })).toThrow(TypeError);
        expect(() => payloadSha256([Number.POSITIVE_INFINITY])).toThrow(TypeError);
        expect(() => payloadSha256({ a: () => 1 })).toThrow(TypeError);
        // Key order does not matter; -0 stays distinct from 0.
        expect(payloadSha256({ b: 1, a: 2 })).toBe(payloadSha256({ a: 2, b: 1 }));
        expect(payloadSha256({ a: -0 })).not.toBe(payloadSha256({ a: 0 }));
        // Unknown fields are part of the raw hash.
        expect(payloadSha256({ a: 1, unknownField: true })).not.toBe(payloadSha256({ a: 1 }));
    });
});

describe('verify-backups CLI', () => {
    it('verifies a real SQLite backup and passes a restore drill', async () => {
        const { databasePath } = await makeSqliteBackup();
        const verified = await runCli(['--database-path', databasePath]);
        expect(verified.code).toBe(0);
        expect(verified.stdout).toContain('PASS sqlite');
        expect(verified.stdout).toContain('RESULT: OK');

        const drilled = await runCli(['--database-path', databasePath, '--drill', 'latest']);
        expect(drilled.code).toBe(0);
        expect(drilled.stdout).toContain('PASS drill sqlite');
        expect(drilled.stdout).toContain('restored in isolation, integrity ok');
        expect(drilled.stdout).toContain('1 records, 0 investment transactions');
    }, 30000);

    it('fails a corrupted SQLite backup without touching the live database', async () => {
        const { databasePath, backup } = await makeSqliteBackup();
        const corruptRoot = await mkdtemp(join(tmpdir(), 'pfo-verify-corrupt-'));
        temporaryDirectories.push(corruptRoot);
        const corruptDir = join(corruptRoot, 'backups');
        const { mkdir } = await import('node:fs/promises');
        await mkdir(corruptDir, { recursive: true });
        const bytes = await readFile(backup.path);
        // Truncation deterministically breaks the SQLite image.
        await writeFile(
            join(corruptDir, backup.filename),
            bytes.subarray(0, Math.floor(bytes.byteLength / 2)),
        );
        const result = await runCli(['--database-path', databasePath, '--backups-dir', corruptDir]);
        expect(result.code).toBe(1);
        expect(result.stdout).toContain('FAIL sqlite');
        // The live database still opens and validates afterwards.
        const live = new WorkspaceDatabase(databasePath);
        try {
            expect(live.checkIntegrity().ok).toBe(true);
            expect(live.getWorkspace().payload.records).toHaveLength(1);
        } finally {
            live.close();
        }
    }, 30000);

    it('fails verification when a record inside the payload is corrupted', async () => {
        const { databasePath, backup } = await makeSqliteBackup();
        const corruptRoot = await mkdtemp(join(tmpdir(), 'pfo-verify-record-'));
        temporaryDirectories.push(corruptRoot);
        const corruptDir = join(corruptRoot, 'backups');
        const { copyFile, mkdir } = await import('node:fs/promises');
        const { DatabaseSync } = await import('node:sqlite');
        await mkdir(corruptDir, { recursive: true });
        const copyPath = join(corruptDir, backup.filename);
        await copyFile(backup.path, copyPath);
        // Valid SQLite image, one corrupted record: shape-only
        // verification would pass this; per-record validation must not.
        const database = new DatabaseSync(copyPath);
        try {
            const row = database.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get();
            const payload = JSON.parse(row.payload_json);
            payload.records[0].value = -1;
            database.prepare('UPDATE workspace_snapshot SET payload_json = ? WHERE singleton = 1')
                .run(JSON.stringify(payload));
        } finally {
            database.close();
        }
        const result = await runCli(['--database-path', databasePath, '--backups-dir', corruptDir, '--json']);
        expect(result.code).toBe(1);
        const report = JSON.parse(result.stdout);
        expect(report.sqlite[0].ok).toBe(false);
        expect(report.sqlite[0].problems.join(' ')).toMatch(/per-record validation/);
        expect(report.sqlite[0].collectionCounts.records).toBe(1);
    }, 30000);

    it('exits non-zero when no backups exist', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-verify-empty-'));
        temporaryDirectories.push(directory);
        const result = await runCli(['--database-path', join(directory, 'workspace.sqlite')]);
        expect(result.code).toBe(1);
        expect(result.stdout).toContain('No SQLite backups found');
    }, 30000);

    it('verifies a real managed backup, drills it, and fails a tampered manifest', async () => {
        const sqlite = await makeSqliteBackup();
        const managed = await makeManagedBackup();
        const args = [
            '--database-path',
            sqlite.databasePath,
            '--managed-backups-dir',
            managed.managedDir,
        ];
        const verified = await runCli(args);
        expect(verified.code).toBe(0);
        expect(verified.stdout).toContain(`PASS managed ${managed.id}`);

        const drilled = await runCli([...args, '--managed-drill', 'latest']);
        expect(drilled.code).toBe(0);
        expect(drilled.stdout).toContain(`PASS drill managed ${managed.id}`);
        expect(drilled.stdout).toContain('1 datasets');

        const manifestPath = join(managed.managedDir, managed.id, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        manifest.catalogSha256 =
            (manifest.catalogSha256[0] === 'a' ? 'b' : 'a') + manifest.catalogSha256.slice(1);
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
        const tampered = await runCli(args);
        expect(tampered.code).toBe(1);
        expect(tampered.stdout).toContain(`FAIL managed ${managed.id}`);
        expect(tampered.stdout).toContain('digest does not match');
    }, 30000);

    it('requires digest and byteLength on every entry and contains listed paths', async () => {
        const sqlite = await makeSqliteBackup();
        const managed = await makeManagedBackup();
        const args = [
            '--database-path',
            sqlite.databasePath,
            '--managed-backups-dir',
            managed.managedDir,
            '--json',
        ];
        const manifestPath = join(managed.managedDir, managed.id, 'manifest.json');
        const original = await readFile(manifestPath, 'utf8');
        const tamper = async (mutate) => {
            const manifest = JSON.parse(original);
            mutate(manifest);
            await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
            const result = await runCli(args);
            expect(result.code).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.managed[0].ok).toBe(false);
            return report.managed[0].problems.join(' ');
        };
        // Catalog without a byte length verifies nothing: fail.
        expect(await tamper((m) => { delete m.catalogByteLength; })).toMatch(/Catalog.*byteLength/);
        expect(await tamper((m) => { delete m.catalogSha256; })).toMatch(/Catalog.*digest/);
        // Artifact without a digest: fail, not pass by omission.
        expect(await tamper((m) => { delete m.artifacts[0].digest; })).toMatch(/Artifact.*digest/);
        expect(await tamper((m) => { m.artifacts[0].byteLength = 'many'; })).toMatch(/Artifact.*byteLength/);
        // A listed path escaping the bundle is refused unread.
        expect(
            await tamper((m) => { m.artifacts[0].relativePath = '../../manifest.json'; }),
        ).toMatch(/escapes the backup directory/);
        expect(
            await tamper((m) => { m.catalogFile = '../catalog.sqlite'; }),
        ).toMatch(/catalogFile is not catalog\.sqlite/);
        // Restored manifest verifies again.
        await writeFile(manifestPath, original, 'utf8');
        expect((await runCli(args)).code).toBe(0);
    }, 60000);

    it('reports a throwing drill inside the JSON report instead of crashing', async () => {
        const { databasePath, backup } = await makeSqliteBackup();
        const bytes = await readFile(backup.path);
        await writeFile(backup.path, bytes.subarray(0, Math.floor(bytes.byteLength / 2)));
        const result = await runCli([
            '--database-path',
            databasePath,
            '--drill',
            'latest',
            '--json',
        ]);
        expect(result.code).toBe(1);
        const report = JSON.parse(result.stdout);
        expect(report.ok).toBe(false);
        expect(report.drills).toHaveLength(1);
        expect(report.drills[0].ok).toBe(false);
        expect(report.drills[0].problems.length).toBeGreaterThan(0);
    }, 30000);

    it('emits machine-readable JSON and rejects unknown arguments', async () => {
        const { databasePath } = await makeSqliteBackup();
        const result = await runCli(['--database-path', databasePath, '--json']);
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.stdout);
        expect(parsed.ok).toBe(true);
        expect(parsed.sqlite).toHaveLength(1);
        expect(parsed.sqlite[0].ok).toBe(true);

        const usage = await runCli(['--nope']);
        expect(usage.code).toBe(2);
        expect(usage.stderr).toContain('Unknown argument');
    }, 30000);

    it('verifies side-store bundles beside the SQLite backup and fails a tampered one', async () => {
        const { databasePath } = await makeSqliteBackup();
        const bundle = createSideStoreBackup({
            storePaths: {},
            backupDirectory: databasePath + '.backups',
        });
        const ok = await runCli(['--database-path', databasePath, '--json']);
        expect(ok.code).toBe(0);
        const okReport = JSON.parse(ok.stdout);
        expect(okReport.sideStores).toEqual([
            expect.objectContaining({ id: bundle.id, ok: true, status: 'verified' }),
        ]);

        await writeFile(join(bundle.directory, 'manifest.json'), '{"tampered":true}');
        const tampered = await runCli(['--database-path', databasePath, '--json']);
        expect(tampered.code).toBe(1);
        const report = JSON.parse(tampered.stdout);
        expect(report.sideStores[0].ok).toBe(false);
        expect(report.sideStores[0].status).toBe('invalid');
        expect(report.sideStores[0].problems.join(' ')).toMatch(/manifest/u);
    }, 30000);

    it('reports N9 disclosures, round-trip evidence and 15C absence (missing is not zero)', async () => {
        const { databasePath } = await makeSqliteBackup();
        createSideStoreBackup({ storePaths: {}, backupDirectory: databasePath + '.backups' });
        const result = await runCli(['--database-path', databasePath, '--drill', 'latest', '--json']);
        expect(result.code).toBe(0);
        const report = JSON.parse(result.stdout);
        expect(report.disclosures.join(' ')).toMatch(/two-device drill NOT performed/u);
        expect(report.disclosures.join(' ')).toMatch(/never delete, rotate, prune/u);
        expect(report.disclosures.join(' ')).toMatch(/Restore never enables 15C/u);
        expect(report.disclosures.join(' ')).toMatch(/single-writer\/CAS/u);
        expect(report.sqlite[0].payloadSha256).toMatch(/^[a-f0-9]{64}$/u);
        expect(report.sqlite[0].payloadSha256Basis).toBe('canonical-json-of-raw-payload-json');
        // No bridge records in this fixture: null counts, not zero,
        // and no export enablement carried.
        expect(report.sqlite[0].contextPack).toEqual({
            bridgeRecordsPresent: false,
            bridgeRecordsMalformed: false,
            shareLogEntryCount: null,
            inboxRecordCount: null,
            quarantinedCount: null,
            hashOnlyShareLog: null,
            exportEnablementCarried: false,
        });
        expect(report.drills[0].roundTrip.payloadHashMatches).toBe(true);
        expect(report.drills[0].roundTrip.payloadSha256Basis).toBe('canonical-json-of-raw-payload-json');
        expect(report.drills[0].roundTrip.collectionCountsMatch).toBe(true);
        expect(report.drills[0].roundTrip.drilledCopyExportEnablementCarried).toBe(false);
        expect(report.drills[0].roundTrip.rebackupExportEnablementCarried).toBe(false);
        expect(report.drills[0].roundTrip.exportEnablementCarried).toBe(false);
        expect(report.drills[0].roundTrip.payloadSha256).toBe(report.sqlite[0].payloadSha256);
        expect(report.drills[0].roundTrip.rebackupPayloadSha256).toBe(report.sqlite[0].payloadSha256);
        // Automation store status is reported as recorded in the
        // bundle (not-configured here), never a guessed pause verdict.
        expect(report.sideStores[0].durableAutomationStoreStatus).toBe('not-configured');
        const text = await runCli(['--database-path', databasePath, '--drill', 'latest']);
        expect(text.stdout).toContain('round-trip raw-payload hash/counts match');
        expect(text.stdout).toContain('NOTE Physical two-device drill NOT performed');
    }, 30000);

    it('fails verification when a backup carries 15C export enablement', async () => {
        const { databasePath, backup } = await makeSqliteBackup();
        const corruptRoot = await mkdtemp(join(tmpdir(), 'pfo-verify-enable-'));
        temporaryDirectories.push(corruptRoot);
        const corruptDir = join(corruptRoot, 'backups');
        const { copyFile, mkdir } = await import('node:fs/promises');
        const { DatabaseSync } = await import('node:sqlite');
        await mkdir(corruptDir, { recursive: true });
        const copyPath = join(corruptDir, backup.filename);
        await copyFile(backup.path, copyPath);
        const database = new DatabaseSync(copyPath);
        try {
            const row = database.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get();
            const payload = JSON.parse(row.payload_json);
            payload.contextPackExportEnablement = { history: [] };
            database.prepare('UPDATE workspace_snapshot SET payload_json = ? WHERE singleton = 1')
                .run(JSON.stringify(payload));
        } finally {
            database.close();
        }
        const result = await runCli(['--database-path', databasePath, '--backups-dir', corruptDir, '--json']);
        expect(result.code).toBe(1);
        const report = JSON.parse(result.stdout);
        expect(report.sqlite[0].ok).toBe(false);
        expect(report.sqlite[0].problems.join(' ')).toMatch(/restore must never enable 15C export/u);
        expect(report.sqlite[0].contextPack.exportEnablementCarried).toBe(true);

        // BLOCK regression: with --drill the drill must not pass.
        // Validated-form opening strips the enablement key, so a
        // drill judged on the validated payload would PASS beside
        // the failed verification. The drill is refused, carries
        // the raw evidence, and no PASS drill line is printed.
        const drilled = await runCli(['--database-path', databasePath, '--backups-dir', corruptDir, '--drill', 'latest', '--json']);
        expect(drilled.code).toBe(1);
        const drilledReport = JSON.parse(drilled.stdout);
        expect(drilledReport.ok).toBe(false);
        expect(drilledReport.drills).toHaveLength(1);
        expect(drilledReport.drills[0].ok).toBe(false);
        expect(drilledReport.drills[0].problems.join(' ')).toMatch(/Drill refused/u);
        expect(drilledReport.drills[0].contextPack.exportEnablementCarried).toBe(true);
        const text = await runCli(['--database-path', databasePath, '--backups-dir', corruptDir, '--drill', 'latest']);
        expect(text.code).toBe(1);
        expect(text.stdout).not.toContain('PASS drill');
        expect(text.stdout).toContain('FAIL drill sqlite');
        expect(text.stdout).toContain('RESULT: FAILED');
    }, 30000);

    it('hashes the raw stored payload on both drill sides (stored exportedAt, not regenerated)', async () => {
        const { databasePath, backup } = await makeSqliteBackup();
        const rawRoot = await mkdtemp(join(tmpdir(), 'pfo-verify-rawhash-'));
        temporaryDirectories.push(rawRoot);
        const rawDir = join(rawRoot, 'backups');
        const { copyFile, mkdir } = await import('node:fs/promises');
        const { DatabaseSync } = await import('node:sqlite');
        await mkdir(rawDir, { recursive: true });
        const copyPath = join(rawDir, backup.filename);
        await copyFile(backup.path, copyPath);
        // An unusable stored exportedAt is regenerated by
        // validated-form opening; the reported hash must still be
        // the raw payload's, identical in verification, drill and
        // re-backup, or the comparison is not like with like.
        let rawPayload;
        const database = new DatabaseSync(copyPath);
        try {
            const row = database.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get();
            rawPayload = JSON.parse(row.payload_json);
            rawPayload.exportedAt = 'not-a-date';
            database.prepare('UPDATE workspace_snapshot SET payload_json = ? WHERE singleton = 1')
                .run(JSON.stringify(rawPayload));
        } finally {
            database.close();
        }
        const result = await runCli(['--database-path', databasePath, '--backups-dir', rawDir, '--drill', 'latest', '--json']);
        expect(result.code).toBe(0);
        const report = JSON.parse(result.stdout);
        expect(report.sqlite[0].ok).toBe(true);
        expect(report.sqlite[0].payloadSha256).toBe(payloadSha256(rawPayload));
        expect(report.drills[0].ok).toBe(true);
        expect(report.drills[0].payloadSha256).toBe(payloadSha256(rawPayload));
        expect(report.drills[0].roundTrip.rebackupPayloadSha256).toBe(payloadSha256(rawPayload));
        expect(report.drills[0].roundTrip.payloadHashMatches).toBe(true);
        // No side-store bundle in this directory: distinguished
        // from a failed bundle, and the run still passes.
        expect(report.sideStores[0].status).toBe('no-bundle');
        expect(report.sideStores[0].ok).toBe(false);
    }, 30000);

    it('refuses a drill target that does not exist', async () => {
        const { databasePath } = await makeSqliteBackup();
        const result = await runCli([
            '--database-path',
            databasePath,
            '--drill',
            'pfo-os-sqlite-nope.sqlite',
        ]);
        expect(result.code).toBe(1);
        expect(result.stdout).toContain('Drill target');
    }, 30000);
});
