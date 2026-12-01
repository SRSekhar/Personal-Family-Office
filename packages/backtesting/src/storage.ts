import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, constants, createReadStream, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, open, link, unlink, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { backup, DatabaseSync } from 'node:sqlite';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
    Currency,
    INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_MAX_BYTES,
    parseImportOutcomeReportCollection,
    serializeImportOutcomeReportCollection,
    validateInvestmentLedgerImportOutcomeCollection,
    type InvestmentLedgerImportOutcomeCollection,
} from '@pfo/models';
import {
    LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES,
    parseLedgerReconciliationFindingsLog,
    serializeLedgerReconciliationFindingsLog,
    validateLedgerReconciliationFindingsLog,
    type LedgerReconciliationFindingsLog,
} from '@pfo/reports';

import type { BacktestBarObservation, BacktestDataset } from './contracts.js';
import { importBacktestDatasetCsv } from './csv-import.js';
import { resolveBacktestRepositoryRoot } from './host-storage-paths.js';
import { validateBacktestDataset } from './validation.js';

export type BacktestStorageFaultPoint =
    | 'artifact-published'
    | 'before-import-commit'
    | 'backup-staged'
    | 'before-backup-publish'
    | 'restore-artifacts-published'
    | 'before-restore-catalog-publish';

export interface BacktestDatasetStorageOptions {
    /** Absolute path to a dedicated catalog SQLite database, never the household workspace database. */
    readonly catalogPath: string;
    /** Absolute path to the immutable source-artifact directory, outside the repository. */
    readonly artifactDirectory: string;
    /**
     * Repository root for the outside-the-repository containment checks. Defaults to
     * the `pnpm-workspace.yaml` ancestor of this module (falling back to
     * `process.cwd()`), so the check does not depend on the caller's working directory.
     */
    readonly repositoryRoot?: string;
    /** Optional deterministic interruption hook for host recovery tests; omit in production. */
    readonly faultInjector?: (point: BacktestStorageFaultPoint) => void;
}

/** Conservative first-release resource ceilings; deliberately fail closed rather than truncate. */
export const BACKTEST_STORAGE_LIMITS = Object.freeze({
    maxSourceCsvBytes: 64 * 1024 * 1024,
    maxObservationsPerDataset: 1_000_000,
    maxBackupManifestBytes: 16 * 1024 * 1024,
    maxBackupCatalogBytes: 512 * 1024 * 1024,
    maxBackupArtifacts: 100_000,
    maxBackupArtifactBytes: 2 * 1024 * 1024 * 1024
});

export interface StoredBacktestDataset {
    readonly id: string;
    readonly version: number;
    readonly rawArtifactDigest: string;
    readonly normalizedContentDigest: string;
    readonly byteLength: number;
    readonly observationCount: number;
    readonly importedAt: string;
}

export interface BacktestDatasetBackupResult {
    readonly path: string;
    readonly datasetVersions: number;
    readonly artifacts: number;
    readonly artifactBytes: number;
    readonly catalogSha256: string;
    /**
     * Findings-log summary when a stored ledger reconciliation findings log
     * was bundled, or null when no log was stored at backup time.
     */
    readonly findingsLog: {
        readonly totalChecks: number;
        readonly totalFindings: number;
    } | null;
    /**
     * Import-outcome-report summary when a stored collection of
     * partial-import outcome reports was bundled, or null when none
     * was stored at backup time.
     */
    readonly importOutcomeReports: {
        readonly reportCount: number;
        readonly committedCount: number;
        readonly skippedCount: number;
    } | null;
}

export interface BacktestStorageIntegrityReport {
    readonly ok: boolean;
    readonly referencedArtifacts: number;
    readonly verifiedArtifacts: number;
    readonly missingArtifacts: readonly string[];
    readonly corruptArtifacts: readonly string[];
    readonly catalogErrors: readonly string[];
    readonly orphanArtifacts: readonly string[];
    readonly stagingFiles: readonly string[];
    /**
     * Stored ledger reconciliation findings log state: absent (`present`
     * false), or present and strictly valid with its totals. A stored log
     * that fails validation also appears in `catalogErrors` and makes
     * `ok` false.
     */
    readonly findingsLog: {
        readonly present: boolean;
        readonly valid: boolean;
        readonly totalChecks: number;
        readonly totalFindings: number;
    };
    /**
     * Stored import-outcome-report collection state: absent (`present`
     * false), or present and strictly valid with its totals. A stored
     * collection that fails validation also appears in `catalogErrors`
     * and makes `ok` false.
     */
    readonly importOutcomeReports: {
        readonly present: boolean;
        readonly valid: boolean;
        readonly reportCount: number;
        readonly committedCount: number;
        readonly skippedCount: number;
    };
}

type DatasetMetadata = Omit<BacktestDataset, 'bars'>;

interface ArtifactRecord {
    readonly raw_digest: string;
    readonly byte_length: number;
    readonly relative_path: string;
}

interface StoredVersionRecord {
    readonly dataset_id: string;
    readonly version: number;
    readonly metadata_json: string;
    readonly raw_digest: string;
    readonly normalized_digest: string;
    readonly byte_length: number;
    readonly observation_count: number;
    readonly imported_at: string;
}

interface StoredBarRecord {
    readonly instrument_id: string;
    readonly provider_instrument_id: string | null;
    readonly interval: string;
    readonly start_at: string;
    readonly end_at: string;
    readonly open_price: number;
    readonly high_price: number;
    readonly low_price: number;
    readonly close_price: number;
    readonly currency: string;
    readonly volume: number | null;
    readonly adjustment_basis: string;
    readonly market_time_zone: string;
    readonly available_at: string | null;
    readonly recorded_at: string;
}

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const SCHEMA_VERSION = 1;

/**
 * Backup bundle (`PFO-BACKTEST-BACKUP`) format versions. Version 1 bundles
 * carry no findings log. Version 2 adds the `findingsLog` manifest entry
 * (null when no log was stored). Version 3 adds the
 * `importOutcomeReports` manifest entry (null when no outcome-report
 * collection was stored). Restore still accepts version 1 and 2 bundles,
 * which restore with no stored log and no stored outcome reports. The
 * catalog schema version is unchanged: both are bundle files, not
 * catalog rows.
 */
const BACKUP_FORMAT = 'PFO-BACKTEST-BACKUP';
const BACKUP_FORMAT_VERSION = 3;
const BACKUP_FORMAT_VERSION_MIN = 1;
/** Findings-log file name inside a backup bundle and beside the catalog. */
const BACKUP_FINDINGS_LOG_FILE = 'findings-log.json';
/** Findings-log schema version recorded in the bundle manifest (see `@pfo/reports`). */
const FINDINGS_LOG_SCHEMA_VERSION = 1;
/** Import-outcome-reports file name inside a backup bundle and beside the catalog. */
const BACKUP_IMPORT_OUTCOME_REPORTS_FILE = 'import-outcome-reports.json';
/** Import-outcome-reports schema version recorded in the bundle manifest (see `@pfo/models`). */
const IMPORT_OUTCOME_REPORTS_SCHEMA_VERSION = 1;

interface BackupFindingsLogEntry {
    readonly file: string;
    readonly schemaVersion: number;
    readonly sha256: string;
    readonly byteLength: number;
    readonly totalChecks: number;
    readonly totalFindings: number;
}

interface BackupImportOutcomeReportsEntry {
    readonly file: string;
    readonly schemaVersion: number;
    readonly sha256: string;
    readonly byteLength: number;
    readonly reportCount: number;
    readonly committedCount: number;
    readonly skippedCount: number;
}

/**
 * Strictly validate a backup manifest's `importOutcomeReports` entry.
 * Version 1 and 2 bundles must not carry one; version 3 bundles must
 * carry either null (no collection stored) or a complete entry.
 * Unknown fields, a wrong file name, a wrong collection schema
 * version, a malformed digest or out-of-range size or counts all fail
 * closed here, before any bundle file is read.
 */
function parseBackupImportOutcomeReportsEntry(
    value: unknown,
    formatVersion: number,
): BackupImportOutcomeReportsEntry | null {
    if (formatVersion < BACKUP_FORMAT_VERSION) {
        if (value !== undefined) {
            throw new RangeError('Backtest backup format versions 1 and 2 must not carry an import outcome reports entry.');
        }
        return null;
    }
    if (value === null) { return null; }
    if (!isRecord(value)) {
        throw new RangeError('Backtest backup import outcome reports entry must be an object or null.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) => !['file', 'schemaVersion', 'sha256', 'byteLength', 'reportCount', 'committedCount', 'skippedCount'].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Backtest backup import outcome reports entry has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['file'] !== BACKUP_IMPORT_OUTCOME_REPORTS_FILE) {
        throw new RangeError('Backtest backup import outcome reports entry file must be import-outcome-reports.json.');
    }
    if (value['schemaVersion'] !== IMPORT_OUTCOME_REPORTS_SCHEMA_VERSION) {
        throw new RangeError('Backtest backup import outcome reports entry has an unsupported schema version.');
    }
    if (typeof value['sha256'] !== 'string' || !DIGEST_PATTERN.test(value['sha256'])) {
        throw new RangeError('Backtest backup import outcome reports entry sha256 must be a SHA-256 hex digest.');
    }
    if (
        !isNonNegativeSafeInteger(value['byteLength']) || value['byteLength'] < 1
        || value['byteLength'] > INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_MAX_BYTES
    ) {
        throw new RangeError('Backtest backup import outcome reports entry byteLength is outside the supported size limit.');
    }
    if (!isNonNegativeSafeInteger(value['reportCount'])
        || !isNonNegativeSafeInteger(value['committedCount'])
        || !isNonNegativeSafeInteger(value['skippedCount'])) {
        throw new RangeError('Backtest backup import outcome reports entry counts must be non-negative integers.');
    }
    return {
        file: BACKUP_IMPORT_OUTCOME_REPORTS_FILE,
        schemaVersion: IMPORT_OUTCOME_REPORTS_SCHEMA_VERSION,
        sha256: value['sha256'],
        byteLength: value['byteLength'],
        reportCount: value['reportCount'],
        committedCount: value['committedCount'],
        skippedCount: value['skippedCount'],
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Strictly validate a backup manifest's `findingsLog` entry. Version 1
 * bundles must not carry one; version 2 bundles must carry either null
 * (no log stored) or a complete entry. Unknown fields, a wrong file name,
 * a wrong log schema version, a malformed digest or an out-of-range size
 * or count all fail closed here, before any bundle file is read.
 */
function parseBackupFindingsLogEntry(value: unknown, formatVersion: number): BackupFindingsLogEntry | null {
    if (formatVersion === BACKUP_FORMAT_VERSION_MIN) {
        if (value !== undefined) {
            throw new RangeError('Backtest backup format version 1 must not carry a findings log entry.');
        }
        return null;
    }
    if (value === null) { return null; }
    if (!isRecord(value)) {
        throw new RangeError('Backtest backup findings log entry must be an object or null.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) => !['file', 'schemaVersion', 'sha256', 'byteLength', 'totalChecks', 'totalFindings'].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Backtest backup findings log entry has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['file'] !== BACKUP_FINDINGS_LOG_FILE) {
        throw new RangeError('Backtest backup findings log entry file must be findings-log.json.');
    }
    if (value['schemaVersion'] !== FINDINGS_LOG_SCHEMA_VERSION) {
        throw new RangeError('Backtest backup findings log entry has an unsupported schema version.');
    }
    if (typeof value['sha256'] !== 'string' || !DIGEST_PATTERN.test(value['sha256'])) {
        throw new RangeError('Backtest backup findings log entry sha256 must be a SHA-256 hex digest.');
    }
    if (
        !isNonNegativeSafeInteger(value['byteLength']) || value['byteLength'] < 1
        || value['byteLength'] > LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES
    ) {
        throw new RangeError('Backtest backup findings log entry byteLength is outside the supported size limit.');
    }
    if (!isNonNegativeSafeInteger(value['totalChecks']) || !isNonNegativeSafeInteger(value['totalFindings'])) {
        throw new RangeError('Backtest backup findings log entry counts must be non-negative integers.');
    }
    return {
        file: BACKUP_FINDINGS_LOG_FILE,
        schemaVersion: FINDINGS_LOG_SCHEMA_VERSION,
        sha256: value['sha256'],
        byteLength: value['byteLength'],
        totalChecks: value['totalChecks'],
        totalFindings: value['totalFindings'],
    };
}

/**
 * Append-only guard for a stored findings log: a replacement log must be
 * the same log (same sourceName and createdAt) with the stored entries as
 * an exact prefix, extended by zero or more new checks. Anything shorter,
 * reordered or edited is refused — there is no delete, prune or expire
 * path for log entries.
 */
function assertFindingsLogExtends(
    existing: LedgerReconciliationFindingsLog,
    next: LedgerReconciliationFindingsLog,
): void {
    if (next.sourceName !== existing.sourceName || next.createdAt !== existing.createdAt) {
        throw new RangeError('Ledger reconciliation findings log replacement must keep the stored sourceName and createdAt.');
    }
    if (next.entries.length < existing.entries.length) {
        throw new RangeError('Ledger reconciliation findings log replacement must not drop stored checks.');
    }
    for (let index = 0; index < existing.entries.length; index += 1) {
        if (JSON.stringify(next.entries[index]) !== JSON.stringify(existing.entries[index])) {
            throw new RangeError('Ledger reconciliation findings log replacement must keep every stored check unchanged.');
        }
    }
}

/**
 * Append-only guard for a stored import-outcome-report collection: a
 * replacement must be the same collection (same sourceName and
 * createdAt) with the stored reports as an exact prefix, extended by
 * zero or more new reports. Anything shorter, reordered or edited is
 * refused — there is no delete, prune or expire path for outcome
 * reports.
 */
function assertImportOutcomeReportsExtend(
    existing: InvestmentLedgerImportOutcomeCollection,
    next: InvestmentLedgerImportOutcomeCollection,
): void {
    if (next.sourceName !== existing.sourceName || next.createdAt !== existing.createdAt) {
        throw new RangeError('Import outcome report collection replacement must keep the stored sourceName and createdAt.');
    }
    if (next.reports.length < existing.reports.length) {
        throw new RangeError('Import outcome report collection replacement must not drop stored reports.');
    }
    for (let index = 0; index < existing.reports.length; index += 1) {
        if (JSON.stringify(next.reports[index]) !== JSON.stringify(existing.reports[index])) {
            throw new RangeError('Import outcome report collection replacement must keep every stored report unchanged.');
        }
    }
}

/**
 * Restrict one file to owner-only access (0600), mirroring the catalog
 * treatment in `secureCatalogFilePermissions`. No-op on win32, where POSIX
 * permission bits do not apply.
 */
function secureFilePermissions(path: string): void {
    if (process.platform === 'win32') { return; }
    if (existsSync(path)) { chmodSync(path, 0o600); }
}

function assertBackupManifestLimits(manifest: {
    artifacts: Array<{ byteLength: number }>;
    datasetVersions: Array<{ observation_count: number; byte_length: number }>;
}): void {
    if (manifest.artifacts.length > BACKTEST_STORAGE_LIMITS.maxBackupArtifacts
        || manifest.datasetVersions.length > BACKTEST_STORAGE_LIMITS.maxBackupArtifacts) {
        throw new RangeError('Backtest backup exceeds the supported artifact or dataset-version count.');
    }
    let totalBytes = 0;
    for (const artifact of manifest.artifacts) {
        if (!Number.isSafeInteger(artifact.byteLength) || artifact.byteLength < 0
            || artifact.byteLength > BACKTEST_STORAGE_LIMITS.maxSourceCsvBytes) {
            throw new RangeError('Backtest backup contains an artifact outside the supported size limit.');
        }
        totalBytes += artifact.byteLength;
        if (!Number.isSafeInteger(totalBytes) || totalBytes > BACKTEST_STORAGE_LIMITS.maxBackupArtifactBytes) {
            throw new RangeError('Backtest backup exceeds the total artifact-byte limit.');
        }
    }
    for (const version of manifest.datasetVersions) {
        if (!Number.isSafeInteger(version.observation_count) || version.observation_count < 1
            || version.observation_count > BACKTEST_STORAGE_LIMITS.maxObservationsPerDataset
            || !Number.isSafeInteger(version.byte_length) || version.byte_length < 1
            || version.byte_length > BACKTEST_STORAGE_LIMITS.maxSourceCsvBytes) {
            throw new RangeError('Backtest backup contains a dataset outside the supported resource limits.');
        }
    }
}

function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

async function hashFile(path: string): Promise<{ digest: string; byteLength: number }> {
    const hash = createHash('sha256');
    let byteLength = 0;
    const stream = createReadStream(path);
    for await (const chunk of stream as AsyncIterable<Buffer>) {
        byteLength += chunk.length;
        hash.update(chunk);
    }
    return { digest: hash.digest('hex'), byteLength };
}

function isWithin(parent: string, candidate: string): boolean {
    const path = relative(parent, candidate);
    return path === '' || (!path.startsWith('..' + sep) && path !== '..' && !isAbsolute(path));
}

/**
 * Canonicalize a path for containment checks: resolve it lexically, then
 * resolve symlinks with `realpathSync`. When the path itself does not exist
 * yet, canonicalize the nearest existing ancestor and append the remaining
 * segments, so a symlinked parent directory cannot smuggle a repository
 * path past the check. Returns the lexically resolved path when nothing
 * along it exists yet.
 */
function canonicalizePath(path: string): string {
    const resolved = resolve(path);
    try {
        return realpathSync(resolved);
    } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
    }
    const segments: string[] = [];
    let current = resolved;
    for (;;) {
        if (existsSync(current)) {
            return segments.length === 0 ? realpathSync(current) : join(realpathSync(current), ...segments);
        }
        const parent = dirname(current);
        if (parent === current) { return resolved; }
        segments.unshift(basename(current));
        current = parent;
    }
}

/**
 * Restrict a catalog SQLite file and its WAL/SHM/journal sidecars to
 * owner-only access (0600), mirroring the household workspace database in
 * `scripts/dashboard/workspace-database.mjs`. No-op on win32, where POSIX
 * permission bits do not apply.
 */
function secureCatalogFilePermissions(catalogPath: string): void {
    if (process.platform === 'win32') { return; }
    for (const filePath of [catalogPath, catalogPath + '-wal', catalogPath + '-shm', catalogPath + '-journal']) {
        if (existsSync(filePath)) { chmodSync(filePath, 0o600); }
    }
}

function validatePaths(options: BacktestDatasetStorageOptions): { catalogPath: string; artifactDirectory: string; repositoryRoot: string } {
    if (!isAbsolute(options.catalogPath) || !isAbsolute(options.artifactDirectory)) {
        throw new RangeError('Backtest storage paths must be absolute.');
    }
    const catalogPath = canonicalizePath(options.catalogPath);
    const artifactDirectory = canonicalizePath(options.artifactDirectory);
    const repositoryRoot = canonicalizePath(options.repositoryRoot ?? resolveBacktestRepositoryRoot());
    if (isWithin(repositoryRoot, catalogPath) || isWithin(repositoryRoot, artifactDirectory)) {
        throw new RangeError('Backtest catalog and artifacts must be stored outside the repository.');
    }
    if (isWithin(dirname(catalogPath), artifactDirectory) || isWithin(artifactDirectory, dirname(catalogPath))) {
        throw new RangeError('Backtest catalog and artifact directories must have separate directory trees.');
    }
    return { catalogPath, artifactDirectory, repositoryRoot };
}

function artifactRelativePath(digest: string): string {
    if (!DIGEST_PATTERN.test(digest)) { throw new RangeError('Invalid SHA-256 artifact digest.'); }
    return join('sha256', digest.slice(0, 2), digest.slice(2, 4), digest + '.csv');
}

function toMetadata(dataset: BacktestDataset): DatasetMetadata {
    const { bars: _bars, ...metadata } = dataset;
    return metadata;
}

function parseCurrency(value: string): Currency {
    switch (value) {
        case 'INR': return Currency.INR;
        case 'USD': return Currency.USD;
        case 'EUR': return Currency.EUR;
        case 'GBP': return Currency.GBP;
        case 'AED': return Currency.AED;
        case 'SGD': return Currency.SGD;
        case 'JPY': return Currency.JPY;
        case 'AUD': return Currency.AUD;
        case 'CAD': return Currency.CAD;
        case 'CHF': return Currency.CHF;
        default: throw new RangeError('Stored dataset contains an unsupported currency.');
    }
}

function mapBar(row: StoredBarRecord): BacktestBarObservation {
    return {
        instrumentId: row.instrument_id,
        ...(row.provider_instrument_id === null ? {} : { providerInstrumentId: row.provider_instrument_id }),
        interval: row.interval as BacktestBarObservation['interval'],
        startAt: row.start_at,
        endAt: row.end_at,
        open: row.open_price,
        high: row.high_price,
        low: row.low_price,
        close: row.close_price,
        currency: parseCurrency(row.currency),
        ...(row.volume === null ? {} : { volume: row.volume }),
        adjustmentBasis: row.adjustment_basis as BacktestBarObservation['adjustmentBasis'],
        marketTimeZone: row.market_time_zone,
        ...(row.available_at === null ? {} : { availableAt: row.available_at }),
        recordedAt: row.recorded_at
    };
}

/**
 * Local-first historical dataset persistence. This catalog is deliberately independent
 * from the household workspace database and never writes investment-ledger records.
 */
export class BacktestDatasetStore {
    private readonly database: DatabaseSync;
    private readonly catalogPath: string;
    private readonly findingsLogPath: string;
    private readonly importOutcomeReportsPath: string;
    private readonly artifactDirectory: string;
    private readonly repositoryRoot: string;
    private readonly faultInjector: ((point: BacktestStorageFaultPoint) => void) | undefined;
    private closed = false;

    /** Restore a verified backup bundle into previously unused catalog and artifact paths. */
    static async restoreBackup(
        backupDirectory: string,
        options: BacktestDatasetStorageOptions
    ): Promise<BacktestDatasetStore> {
        if (!isAbsolute(backupDirectory)) { throw new RangeError('Backtest restore source must be an absolute path.'); }
        const bundlePath = canonicalizePath(backupDirectory);
        const repositoryRoot = canonicalizePath(options.repositoryRoot ?? resolveBacktestRepositoryRoot());
        if (isWithin(repositoryRoot, bundlePath)) {
            throw new RangeError('Backtest restore source must be outside the repository.');
        }
        const paths = validatePaths(options);
        try {
            await stat(paths.catalogPath);
            throw new Error('Restore catalog destination already exists; restore never overwrites existing data.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }
        try {
            await stat(paths.artifactDirectory);
            throw new Error('Restore artifact destination already exists; restore never overwrites existing data.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }
        const findingsLogDestination = join(dirname(paths.catalogPath), BACKUP_FINDINGS_LOG_FILE);
        try {
            await stat(findingsLogDestination);
            throw new Error('Restore findings-log destination already exists; restore never overwrites existing data.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }
        const importOutcomeReportsDestination = join(dirname(paths.catalogPath), BACKUP_IMPORT_OUTCOME_REPORTS_FILE);
        try {
            await stat(importOutcomeReportsDestination);
            throw new Error('Restore import-outcome-reports destination already exists; restore never overwrites existing data.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }

        const manifestPath = join(bundlePath, 'manifest.json');
        const manifestDetails = await stat(manifestPath);
        if (!manifestDetails.isFile() || manifestDetails.size > BACKTEST_STORAGE_LIMITS.maxBackupManifestBytes) {
            throw new RangeError('Backtest backup manifest exceeds the supported size limit.');
        }
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
            format: string;
            formatVersion: number;
            catalogSchemaVersion: number;
            catalogFile: string;
            catalogSha256: string;
            datasetVersions: Array<{
                dataset_id: string; version: number; raw_digest: string; normalized_digest: string;
                byte_length: number; observation_count: number; imported_at: string;
            }>;
            artifacts: Array<{ digest: string; byteLength: number; relativePath: string }>;
            findingsLog?: unknown;
            importOutcomeReports?: unknown;
        };
        if (manifest.format !== BACKUP_FORMAT || manifest.formatVersion < BACKUP_FORMAT_VERSION_MIN
            || manifest.formatVersion > BACKUP_FORMAT_VERSION
            || manifest.catalogSchemaVersion !== SCHEMA_VERSION || manifest.catalogFile !== 'catalog.sqlite'
            || !DIGEST_PATTERN.test(manifest.catalogSha256) || !Array.isArray(manifest.artifacts)
            || !Array.isArray(manifest.datasetVersions)) {
            throw new RangeError('Backtest backup manifest is invalid or unsupported.');
        }
        const findingsLogEntry = parseBackupFindingsLogEntry(manifest.findingsLog, manifest.formatVersion);
        const importOutcomeReportsEntry = parseBackupImportOutcomeReportsEntry(manifest.importOutcomeReports, manifest.formatVersion);
        assertBackupManifestLimits(manifest);
        const backupCatalogPath = join(bundlePath, 'catalog.sqlite');
        const catalogDetails = await stat(backupCatalogPath);
        if (!catalogDetails.isFile() || catalogDetails.size > BACKTEST_STORAGE_LIMITS.maxBackupCatalogBytes) {
            throw new RangeError('Backtest backup catalog exceeds the supported size limit.');
        }
        if ((await hashFile(backupCatalogPath)).digest !== manifest.catalogSha256) {
            throw new Error('Backtest backup catalog digest verification failed.');
        }

        const backupDatabase = new DatabaseSync(backupCatalogPath);
        try {
            const integrity = backupDatabase.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
            const foreignKeyErrors = backupDatabase.prepare('PRAGMA foreign_key_check').all();
            const schema = backupDatabase.prepare(
                "SELECT value FROM backtest_storage_meta WHERE key = 'schema_version'"
            ).get() as { value?: string } | undefined;
            const databaseArtifacts = backupDatabase.prepare(
                'SELECT raw_digest, byte_length, relative_path FROM dataset_artifacts ORDER BY raw_digest'
            ).all() as unknown as ArtifactRecord[];
            const databaseVersions = backupDatabase.prepare(`
                SELECT dataset_id, version, raw_digest, normalized_digest, byte_length,
                       observation_count, imported_at
                FROM dataset_versions ORDER BY dataset_id, version
            `).all() as unknown as typeof manifest.datasetVersions;
            if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok'
                || foreignKeyErrors.length > 0 || Number(schema?.value) !== SCHEMA_VERSION
                || JSON.stringify(databaseArtifacts.map((item) => ({
                    digest: item.raw_digest, byteLength: item.byte_length, relativePath: item.relative_path
                }))) !== JSON.stringify(manifest.artifacts)
                || JSON.stringify(databaseVersions) !== JSON.stringify(manifest.datasetVersions)) {
                throw new Error('Backtest backup catalog does not match its manifest or failed SQLite integrity checks.');
            }
        } finally {
            backupDatabase.close();
        }

        const restoreId = randomUUID();
        const stagedCatalogPath = join(dirname(paths.catalogPath), '.' + basename(paths.catalogPath) + '.restore-' + restoreId);
        const stagedArtifactDirectory = join(dirname(paths.artifactDirectory), '.' + basename(paths.artifactDirectory) + '.restore-' + restoreId);
        await mkdir(dirname(paths.catalogPath), { recursive: true, mode: 0o700 });
        await mkdir(dirname(paths.artifactDirectory), { recursive: true, mode: 0o700 });
        await mkdir(stagedArtifactDirectory, { recursive: false, mode: 0o700 });
        let artifactsPublished = false;
        let catalogPublished = false;
        let stagedFindingsLogPath: string | null = null;
        let findingsLogPublished = false;
        let stagedImportOutcomeReportsPath: string | null = null;
        let importOutcomeReportsPublished = false;
        try {
            await copyFile(backupCatalogPath, stagedCatalogPath, constants.COPYFILE_EXCL);
            secureCatalogFilePermissions(stagedCatalogPath);
            for (const artifact of manifest.artifacts) {
                const expectedRelativePath = artifactRelativePath(artifact.digest);
                if (artifact.relativePath !== expectedRelativePath || !Number.isSafeInteger(artifact.byteLength)
                    || artifact.byteLength < 0) {
                    throw new RangeError('Backtest backup contains an invalid artifact reference.');
                }
                const source = join(bundlePath, 'artifacts', expectedRelativePath);
                const target = join(stagedArtifactDirectory, expectedRelativePath);
                await mkdir(dirname(target), { recursive: true, mode: 0o700 });
                await copyFile(source, target, constants.COPYFILE_EXCL);
                const details = await stat(target);
                if (!details.isFile() || details.size !== artifact.byteLength
                    || (await hashFile(target)).digest !== artifact.digest) {
                    throw new Error('Restored source artifact failed digest or byte-length verification.');
                }
            }

            // The bundled findings log is verified before anything is
            // published: digest against the manifest entry, then the
            // strict log parser (an invented kind is refused even with a
            // recomputed entry checksum), then the manifest counts. A
            // version-mismatched log never reaches the staged copy.
            if (findingsLogEntry !== null) {
                const bundleFindingsLogPath = join(bundlePath, BACKUP_FINDINGS_LOG_FILE);
                let bundleFindingsLogDetails;
                try {
                    bundleFindingsLogDetails = await stat(bundleFindingsLogPath);
                } catch (error) {
                    throw new RangeError('Backtest backup findings log is missing from the bundle.', { cause: error });
                }
                if (!bundleFindingsLogDetails.isFile()
                    || bundleFindingsLogDetails.size !== findingsLogEntry.byteLength) {
                    throw new RangeError('Backtest backup findings log has an unexpected byte length.');
                }
                const bundleFindingsLogBytes = await readFile(bundleFindingsLogPath);
                if (sha256(bundleFindingsLogBytes) !== findingsLogEntry.sha256) {
                    throw new Error('Backtest backup findings log digest verification failed.');
                }
                const bundledLog = parseLedgerReconciliationFindingsLog(bundleFindingsLogBytes.toString('utf8'));
                if (bundledLog.totalChecks !== findingsLogEntry.totalChecks
                    || bundledLog.totalFindings !== findingsLogEntry.totalFindings) {
                    throw new Error('Backtest backup findings log counts do not match its manifest entry.');
                }
                stagedFindingsLogPath = join(dirname(paths.catalogPath), '.' + basename(paths.catalogPath) + '.findings-log.restore-' + restoreId);
                await copyFile(bundleFindingsLogPath, stagedFindingsLogPath, constants.COPYFILE_EXCL);
                secureFilePermissions(stagedFindingsLogPath);
                if ((await hashFile(stagedFindingsLogPath)).digest !== findingsLogEntry.sha256) {
                    throw new Error('Staged restored findings log failed digest verification.');
                }
            }

            // The bundled import-outcome-report collection is verified
            // before anything is published: digest against the manifest
            // entry, then the strict collection parser (a report with
            // invented counts is refused even with a recomputed entry
            // checksum), then the manifest counts. A version-mismatched
            // collection never reaches the staged copy.
            if (importOutcomeReportsEntry !== null) {
                const bundleReportsPath = join(bundlePath, BACKUP_IMPORT_OUTCOME_REPORTS_FILE);
                let bundleReportsDetails;
                try {
                    bundleReportsDetails = await stat(bundleReportsPath);
                } catch (error) {
                    throw new RangeError('Backtest backup import outcome reports are missing from the bundle.', { cause: error });
                }
                if (!bundleReportsDetails.isFile()
                    || bundleReportsDetails.size !== importOutcomeReportsEntry.byteLength) {
                    throw new RangeError('Backtest backup import outcome reports have an unexpected byte length.');
                }
                const bundleReportsBytes = await readFile(bundleReportsPath);
                if (sha256(bundleReportsBytes) !== importOutcomeReportsEntry.sha256) {
                    throw new Error('Backtest backup import outcome reports digest verification failed.');
                }
                const bundledReports = parseImportOutcomeReportCollection(bundleReportsBytes.toString('utf8'));
                if (bundledReports.reportCount !== importOutcomeReportsEntry.reportCount
                    || bundledReports.committedCount !== importOutcomeReportsEntry.committedCount
                    || bundledReports.skippedCount !== importOutcomeReportsEntry.skippedCount) {
                    throw new Error('Backtest backup import outcome reports counts do not match their manifest entry.');
                }
                stagedImportOutcomeReportsPath = join(dirname(paths.catalogPath), '.' + basename(paths.catalogPath) + '.import-outcome-reports.restore-' + restoreId);
                await copyFile(bundleReportsPath, stagedImportOutcomeReportsPath, constants.COPYFILE_EXCL);
                secureFilePermissions(stagedImportOutcomeReportsPath);
                if ((await hashFile(stagedImportOutcomeReportsPath)).digest !== importOutcomeReportsEntry.sha256) {
                    throw new Error('Staged restored import outcome reports failed digest verification.');
                }
            }

            const stagedDatabase = new DatabaseSync(stagedCatalogPath);
            try {
                const integrity = stagedDatabase.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
                const foreignKeyErrors = stagedDatabase.prepare('PRAGMA foreign_key_check').all();
                if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok' || foreignKeyErrors.length > 0) {
                    throw new Error('Staged restored catalog failed SQLite integrity verification.');
                }
            } finally {
                stagedDatabase.close();
            }

            // Publish the complete artifact tree first; the findings log
            // and the import-outcome-report collection next; the catalog
            // becomes visible only afterwards.
            await rename(stagedArtifactDirectory, paths.artifactDirectory);
            artifactsPublished = true;
            options.faultInjector?.('restore-artifacts-published');
            if (stagedFindingsLogPath !== null) {
                await rename(stagedFindingsLogPath, findingsLogDestination);
                findingsLogPublished = true;
                stagedFindingsLogPath = null;
                secureFilePermissions(findingsLogDestination);
            }
            if (stagedImportOutcomeReportsPath !== null) {
                await rename(stagedImportOutcomeReportsPath, importOutcomeReportsDestination);
                importOutcomeReportsPublished = true;
                stagedImportOutcomeReportsPath = null;
                secureFilePermissions(importOutcomeReportsDestination);
            }
            options.faultInjector?.('before-restore-catalog-publish');
            await link(stagedCatalogPath, paths.catalogPath);
            catalogPublished = true;
            await unlink(stagedCatalogPath);
            secureCatalogFilePermissions(paths.catalogPath);
            const restored = new BacktestDatasetStore(options);
            const report = await restored.checkIntegrity();
            if (!report.ok || report.referencedArtifacts !== report.verifiedArtifacts) {
                restored.close();
                throw new Error('Restored backtest storage failed its final integrity check.');
            }
            return restored;
        } catch (error) {
            await unlink(stagedCatalogPath).catch(() => undefined);
            if (stagedFindingsLogPath !== null) {
                await unlink(stagedFindingsLogPath).catch(() => undefined);
            }
            if (stagedImportOutcomeReportsPath !== null) {
                await unlink(stagedImportOutcomeReportsPath).catch(() => undefined);
            }
            await rm(stagedArtifactDirectory, { recursive: true, force: true }).catch(() => undefined);
            if (artifactsPublished && !catalogPublished) {
                await rm(paths.artifactDirectory, { recursive: true, force: true }).catch(() => undefined);
            }
            if (findingsLogPublished && !catalogPublished) {
                await unlink(findingsLogDestination).catch(() => undefined);
            }
            if (importOutcomeReportsPublished && !catalogPublished) {
                await unlink(importOutcomeReportsDestination).catch(() => undefined);
            }
            throw error;
        }
    }

    constructor(options: BacktestDatasetStorageOptions) {
        const paths = validatePaths(options);
        this.catalogPath = paths.catalogPath;
        this.findingsLogPath = join(dirname(paths.catalogPath), BACKUP_FINDINGS_LOG_FILE);
        this.importOutcomeReportsPath = join(dirname(paths.catalogPath), BACKUP_IMPORT_OUTCOME_REPORTS_FILE);
        this.artifactDirectory = paths.artifactDirectory;
        this.repositoryRoot = paths.repositoryRoot;
        this.faultInjector = options.faultInjector;
        mkdirSyncPrivate(dirname(this.catalogPath));
        mkdirSyncPrivate(this.artifactDirectory);
        mkdirSyncPrivate(join(this.artifactDirectory, '.staging'));
        mkdirSyncPrivate(join(this.artifactDirectory, 'sha256'));
        this.database = new DatabaseSync(this.catalogPath);
        this.database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
        this.initializeSchema();
        secureCatalogFilePermissions(this.catalogPath);
    }

    private initializeSchema(): void {
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS backtest_storage_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS dataset_artifacts (
                raw_digest TEXT PRIMARY KEY CHECK(length(raw_digest) = 64),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                relative_path TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS dataset_versions (
                dataset_id TEXT NOT NULL,
                version INTEGER NOT NULL CHECK(version > 0),
                metadata_json TEXT NOT NULL,
                raw_digest TEXT NOT NULL REFERENCES dataset_artifacts(raw_digest),
                normalized_digest TEXT NOT NULL CHECK(length(normalized_digest) = 64),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                observation_count INTEGER NOT NULL CHECK(observation_count > 0),
                imported_at TEXT NOT NULL,
                PRIMARY KEY(dataset_id, version)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS dataset_bars (
                dataset_id TEXT NOT NULL,
                dataset_version INTEGER NOT NULL,
                instrument_id TEXT NOT NULL,
                provider_instrument_id TEXT,
                interval TEXT NOT NULL CHECK(interval = '1d'),
                start_at TEXT NOT NULL,
                end_at TEXT NOT NULL,
                open_price REAL NOT NULL,
                high_price REAL NOT NULL,
                low_price REAL NOT NULL,
                close_price REAL NOT NULL,
                currency TEXT NOT NULL,
                volume REAL,
                adjustment_basis TEXT NOT NULL,
                market_time_zone TEXT NOT NULL,
                available_at TEXT,
                recorded_at TEXT NOT NULL,
                PRIMARY KEY(dataset_id, dataset_version, instrument_id, end_at),
                FOREIGN KEY(dataset_id, dataset_version)
                    REFERENCES dataset_versions(dataset_id, version) ON DELETE RESTRICT
            ) STRICT;
            CREATE INDEX IF NOT EXISTS idx_backtest_bars_instrument_end
                ON dataset_bars(instrument_id, end_at);

            -- Dataset records are append-only even when callers bypass the TypeScript API.
            CREATE TRIGGER IF NOT EXISTS trg_dataset_artifacts_no_update
                BEFORE UPDATE ON dataset_artifacts
                BEGIN SELECT RAISE(ABORT, 'dataset artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_dataset_artifacts_no_delete
                BEFORE DELETE ON dataset_artifacts
                BEGIN SELECT RAISE(ABORT, 'dataset artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_dataset_versions_no_update
                BEFORE UPDATE ON dataset_versions
                BEGIN SELECT RAISE(ABORT, 'dataset versions are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_dataset_versions_no_delete
                BEFORE DELETE ON dataset_versions
                BEGIN SELECT RAISE(ABORT, 'dataset versions are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_dataset_bars_no_update
                BEFORE UPDATE ON dataset_bars
                BEGIN SELECT RAISE(ABORT, 'dataset observations are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_dataset_bars_no_delete
                BEFORE DELETE ON dataset_bars
                BEGIN SELECT RAISE(ABORT, 'dataset observations are immutable'); END;
        `);
        const existing = this.database.prepare(
            "SELECT value FROM backtest_storage_meta WHERE key = 'schema_version'"
        ).get() as { value?: string } | undefined;
        if (existing && Number(existing.value) !== SCHEMA_VERSION) {
            throw new RangeError('Unsupported backtest catalog schema version.');
        }
        this.database.prepare(
            "INSERT OR IGNORE INTO backtest_storage_meta(key, value) VALUES ('schema_version', ?)"
        ).run(String(SCHEMA_VERSION));
    }

    private assertOpen(): void {
        if (this.closed) { throw new Error('Backtest dataset store is closed.'); }
    }

    private artifactPath(digest: string): string {
        return join(this.artifactDirectory, artifactRelativePath(digest));
    }

    private async verifyArtifact(path: string, expectedDigest: string, expectedLength: number): Promise<boolean> {
        try {
            const details = await stat(path);
            if (!details.isFile() || details.size !== expectedLength) { return false; }
            const actual = await hashFile(path);
            return actual.byteLength === expectedLength && actual.digest === expectedDigest;
        } catch {
            return false;
        }
    }

    private async publishArtifact(bytes: Uint8Array, digest: string): Promise<{ path: string; byteLength: number }> {
        const byteLength = bytes.byteLength;
        const relativePath = artifactRelativePath(digest);
        const destination = this.artifactPath(digest);
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        if (await this.verifyArtifact(destination, digest, byteLength)) { return { path: relativePath, byteLength }; }
        try {
            await stat(destination);
            throw new Error('An existing content-addressed artifact failed integrity verification; refusing to overwrite it.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }

        const stagingPath = join(this.artifactDirectory, '.staging', randomUUID() + '.part');
        const handle = await open(stagingPath, 'wx', 0o600);
        try {
            await handle.writeFile(bytes);
            await handle.sync();
        } finally {
            await handle.close();
        }
        try {
            // A hard link publishes the fully flushed file atomically and never replaces an existing digest.
            await link(stagingPath, destination);
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') { throw error; }
            if (!await this.verifyArtifact(destination, digest, byteLength)) {
                throw new Error('A concurrent content-addressed artifact failed integrity verification.', { cause: error });
            }
        } finally {
            await unlink(stagingPath).catch(() => undefined);
        }
        return { path: relativePath, byteLength };
    }

    /** Persist validated observations and the exact original UTF-8 CSV bytes as one immutable version. */
    async importDataset(dataset: BacktestDataset, rawCsvBytes: Uint8Array): Promise<StoredBacktestDataset> {
        this.assertOpen();
        if (dataset.bars.length > BACKTEST_STORAGE_LIMITS.maxObservationsPerDataset) {
            throw new RangeError('Dataset exceeds the one-million-observation first-release limit.');
        }
        validateBacktestDataset(dataset);
        if (dataset.instrument.exchange !== 'NSE' || dataset.interval !== '1d') {
            throw new RangeError('The first backtesting release accepts NSE daily datasets only.');
        }
        if (!(rawCsvBytes instanceof Uint8Array) || rawCsvBytes.byteLength === 0) {
            throw new RangeError('A non-empty original CSV byte artifact is required.');
        }
        if (rawCsvBytes.byteLength > BACKTEST_STORAGE_LIMITS.maxSourceCsvBytes) {
            throw new RangeError('Original CSV exceeds the 64 MiB first-release import limit.');
        }
        if (dataset.bars.length > BACKTEST_STORAGE_LIMITS.maxObservationsPerDataset) {
            throw new RangeError('Dataset exceeds the one-million-observation first-release limit.');
        }
        const rawDigest = sha256(rawCsvBytes);
        if (dataset.source.contentDigest !== rawDigest) {
            throw new RangeError('Original CSV bytes do not match the dataset source content digest.');
        }
        if (!DIGEST_PATTERN.test(dataset.contentDigest)) {
            throw new RangeError('Dataset normalized content digest must be a SHA-256 value.');
        }
        let decodedCsv: string;
        try {
            decodedCsv = new TextDecoder('utf-8', { fatal: true }).decode(rawCsvBytes);
        } catch {
            throw new RangeError('Original CSV artifact must contain valid UTF-8.');
        }
        const { contentDigest: _rawDigest, ...sourceMetadata } = dataset.source;
        const reparsed = importBacktestDatasetCsv(decodedCsv, {
            id: dataset.id,
            version: dataset.version,
            instrument: dataset.instrument,
            interval: dataset.interval,
            adjustmentBasis: dataset.adjustmentBasis as Exclude<typeof dataset.adjustmentBasis, 'unknown'>,
            marketTimeZone: dataset.marketTimeZone,
            source: sourceMetadata,
            recordedAt: dataset.recordedAt,
            coverage: dataset.coverage
        });
        if (reparsed.contentDigest !== dataset.contentDigest) {
            throw new RangeError('Original CSV bytes do not reproduce the supplied normalized dataset digest.');
        }

        const artifact = await this.publishArtifact(rawCsvBytes, rawDigest);
        this.faultInjector?.('artifact-published');
        const importedAt = new Date().toISOString();
        const metadataJson = JSON.stringify(toMetadata(dataset));
        this.database.exec('BEGIN IMMEDIATE;');
        try {
            this.database.prepare(`
                INSERT INTO dataset_artifacts(raw_digest, byte_length, relative_path, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(raw_digest) DO NOTHING
            `).run(rawDigest, artifact.byteLength, artifact.path, importedAt);
            const artifactRow = this.database.prepare(
                'SELECT byte_length, relative_path FROM dataset_artifacts WHERE raw_digest = ?'
            ).get(rawDigest) as { byte_length: number; relative_path: string } | undefined;
            if (!artifactRow || artifactRow.byte_length !== artifact.byteLength || artifactRow.relative_path !== artifact.path) {
                throw new Error('Catalog artifact metadata conflicts with the immutable source object.');
            }
            this.database.prepare(`
                INSERT INTO dataset_versions(
                    dataset_id, version, metadata_json, raw_digest, normalized_digest,
                    byte_length, observation_count, imported_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(dataset.id, dataset.version, metadataJson, rawDigest, dataset.contentDigest,
                artifact.byteLength, dataset.bars.length, importedAt);

            const insertBar = this.database.prepare(`
                INSERT INTO dataset_bars(
                    dataset_id, dataset_version, instrument_id, provider_instrument_id, interval,
                    start_at, end_at, open_price, high_price, low_price, close_price, currency,
                    volume, adjustment_basis, market_time_zone, available_at, recorded_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const bar of dataset.bars) {
                insertBar.run(
                    dataset.id, dataset.version, bar.instrumentId, bar.providerInstrumentId ?? null, bar.interval,
                    bar.startAt, bar.endAt, bar.open, bar.high, bar.low, bar.close, bar.currency,
                    bar.volume ?? null, bar.adjustmentBasis, bar.marketTimeZone, bar.availableAt ?? null, bar.recordedAt
                );
            }
            this.faultInjector?.('before-import-commit');
            this.database.exec('COMMIT;');
        } catch (error) {
            this.database.exec('ROLLBACK;');
            throw error;
        }

        if (!await this.verifyArtifact(this.artifactPath(rawDigest), rawDigest, artifact.byteLength)) {
            throw new Error('Published source artifact failed post-commit integrity verification.');
        }
        const persisted = await this.loadDataset(dataset.id, dataset.version);
        if (persisted.contentDigest !== dataset.contentDigest) {
            throw new Error('Persisted dataset failed post-commit normalized-content verification.');
        }
        return {
            id: dataset.id,
            version: dataset.version,
            rawArtifactDigest: rawDigest,
            normalizedContentDigest: dataset.contentDigest,
            byteLength: artifact.byteLength,
            observationCount: dataset.bars.length,
            importedAt
        };
    }

    listDatasets(): readonly StoredBacktestDataset[] {
        this.assertOpen();
        const rows = this.database.prepare(`
            SELECT dataset_id, version, raw_digest, normalized_digest, byte_length,
                   observation_count, imported_at
            FROM dataset_versions ORDER BY dataset_id, version
        `).all() as unknown as Array<{
            dataset_id: string; version: number; raw_digest: string; normalized_digest: string;
            byte_length: number; observation_count: number; imported_at: string;
        }>;
        return rows.map((row) => ({
            id: row.dataset_id, version: row.version, rawArtifactDigest: row.raw_digest,
            normalizedContentDigest: row.normalized_digest, byteLength: row.byte_length,
            observationCount: row.observation_count, importedAt: row.imported_at
        }));
    }

    async loadDataset(id: string, version: number): Promise<BacktestDataset> {
        this.assertOpen();
        const row = this.database.prepare(`
            SELECT dataset_id, version, metadata_json, raw_digest, normalized_digest,
                   byte_length, observation_count, imported_at
            FROM dataset_versions WHERE dataset_id = ? AND version = ?
        `).get(id, version) as StoredVersionRecord | undefined;
        if (!row) { throw new RangeError('Backtest dataset version was not found.'); }
        const artifactRow = this.database.prepare(
            'SELECT raw_digest, byte_length, relative_path FROM dataset_artifacts WHERE raw_digest = ?'
        ).get(row.raw_digest) as ArtifactRecord | undefined;
        if (!artifactRow || artifactRow.byte_length !== row.byte_length
            || artifactRow.relative_path !== artifactRelativePath(row.raw_digest)
            || !await this.verifyArtifact(this.artifactPath(row.raw_digest), row.raw_digest, row.byte_length)) {
            throw new Error('Backtest dataset source artifact is missing or corrupt; dataset is unavailable.');
        }
        const metadata = JSON.parse(row.metadata_json) as DatasetMetadata;
        if (metadata.source.contentDigest !== row.raw_digest) {
            throw new Error('Stored source digest metadata does not match its catalog artifact reference.');
        }
        const bars = this.database.prepare(`
            SELECT instrument_id, provider_instrument_id, interval, start_at, end_at,
                   open_price, high_price, low_price, close_price, currency, volume,
                   adjustment_basis, market_time_zone, available_at, recorded_at
            FROM dataset_bars WHERE dataset_id = ? AND dataset_version = ?
            ORDER BY end_at ASC
        `).all(id, version) as unknown as StoredBarRecord[];
        if (bars.length !== row.observation_count) {
            throw new Error('Backtest dataset observation count does not match its immutable catalog manifest.');
        }
        const loadedBars = bars.map(mapBar);
        const { contentDigest: _normalizedDigest, source, ...importMetadata } = metadata;
        const { contentDigest: _rawDigest, ...sourceMetadata } = source;
        if (metadata.adjustmentBasis === 'unknown') {
            throw new Error('Stored dataset has an unknown adjustment basis and is unavailable.');
        }
        const sourceCsv = await readFile(this.artifactPath(row.raw_digest), 'utf8');
        const reparsed = importBacktestDatasetCsv(sourceCsv, {
            ...importMetadata, adjustmentBasis: metadata.adjustmentBasis, source: sourceMetadata
        });
        if (reparsed.contentDigest !== row.normalized_digest
            || JSON.stringify(reparsed.bars) !== JSON.stringify(loadedBars)) {
            throw new Error('Stored observations do not match the immutable source artifact and normalized content digest.');
        }
        const dataset: BacktestDataset = { ...metadata, contentDigest: row.normalized_digest, bars: loadedBars };
        validateBacktestDataset(dataset);
        return dataset;
    }

    /**
     * Persist a validated ledger reconciliation findings log beside the
     * catalog (`findings-log.json`, owner-only). The log is the durable
     * home the cycle-4 log lacked: it is what `createBackup` bundles and
     * `restoreBackup` restores. A replacement must extend the stored log —
     * same source and creation time, every stored check unchanged — so
     * saving can only append checks, never drop, reorder or rewrite one.
     * There is no delete, prune or expire operation for the log.
     */
    async saveFindingsLog(log: LedgerReconciliationFindingsLog): Promise<void> {
        this.assertOpen();
        validateLedgerReconciliationFindingsLog(log);
        const serialized = serializeLedgerReconciliationFindingsLog(log);
        const bytes = Buffer.from(serialized, 'utf8');
        if (bytes.byteLength > LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES) {
            throw new RangeError('Ledger reconciliation findings log exceeds the 10 MiB size limit.');
        }
        const existing = await this.loadFindingsLog();
        if (existing !== null) {
            assertFindingsLogExtends(existing, log);
        }
        const stagingPath = join(
            dirname(this.findingsLogPath),
            '.' + basename(this.findingsLogPath) + '.save-' + randomUUID(),
        );
        const handle = await open(stagingPath, 'wx', 0o600);
        try {
            await handle.writeFile(bytes);
            await handle.sync();
        } finally {
            await handle.close();
        }
        try {
            await rename(stagingPath, this.findingsLogPath);
        } catch (error) {
            await unlink(stagingPath).catch(() => undefined);
            throw error;
        }
        secureFilePermissions(this.findingsLogPath);
    }

    /**
     * Load the stored ledger reconciliation findings log, or null when
     * none has been saved yet. A stored log that fails strict validation
     * (tampered entry, invented kind, broken sequence) is refused, never
     * repaired or partially returned.
     */
    async loadFindingsLog(): Promise<LedgerReconciliationFindingsLog | null> {
        this.assertOpen();
        let text: string;
        try {
            text = await readFile(this.findingsLogPath, 'utf8');
        } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return null; }
            throw error;
        }
        return parseLedgerReconciliationFindingsLog(text);
    }

    /**
     * Persist a validated import-outcome-report collection beside the
     * catalog (`import-outcome-reports.json`, owner-only). The
     * collection is the durable home the partial-import outcome
     * reports lacked: it is what `createBackup` bundles and
     * `restoreBackup` restores. A replacement must extend the stored
     * collection — same source and creation time, every stored report
     * unchanged — so saving can only append reports, never drop,
     * reorder or rewrite one. There is no delete, prune or expire
     * operation for outcome reports.
     */
    async saveImportOutcomeReports(
        collection: InvestmentLedgerImportOutcomeCollection,
    ): Promise<void> {
        this.assertOpen();
        validateInvestmentLedgerImportOutcomeCollection(collection);
        const serialized = serializeImportOutcomeReportCollection(collection);
        const bytes = Buffer.from(serialized, 'utf8');
        if (bytes.byteLength > INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_MAX_BYTES) {
            throw new RangeError('Import outcome report collection exceeds the 10 MiB size limit.');
        }
        const existing = await this.loadImportOutcomeReports();
        if (existing !== null) {
            assertImportOutcomeReportsExtend(existing, collection);
        }
        const stagingPath = join(
            dirname(this.importOutcomeReportsPath),
            '.' + basename(this.importOutcomeReportsPath) + '.save-' + randomUUID(),
        );
        const handle = await open(stagingPath, 'wx', 0o600);
        try {
            await handle.writeFile(bytes);
            await handle.sync();
        } finally {
            await handle.close();
        }
        try {
            await rename(stagingPath, this.importOutcomeReportsPath);
        } catch (error) {
            await unlink(stagingPath).catch(() => undefined);
            throw error;
        }
        secureFilePermissions(this.importOutcomeReportsPath);
    }

    /**
     * Load the stored import-outcome-report collection, or null when
     * none has been saved yet. A stored collection that fails strict
     * validation (tampered report, invented counts, broken sequence)
     * is refused, never repaired or partially returned.
     */
    async loadImportOutcomeReports(): Promise<InvestmentLedgerImportOutcomeCollection | null> {
        this.assertOpen();
        let text: string;
        try {
            text = await readFile(this.importOutcomeReportsPath, 'utf8');
        } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return null; }
            throw error;
        }
        return parseImportOutcomeReportCollection(text);
    }

    /** Detect missing/corrupt references and unreferenced artifacts. Never deletes anything. */
    async checkIntegrity(): Promise<BacktestStorageIntegrityReport> {
        this.assertOpen();
        const artifactRows = this.database.prepare(
            'SELECT raw_digest, byte_length, relative_path FROM dataset_artifacts ORDER BY raw_digest'
        ).all() as unknown as ArtifactRecord[];
        const referenced = new Set(artifactRows.map((row) => row.raw_digest));
        const missingArtifacts: string[] = [];
        const corruptArtifacts: string[] = [];
        const catalogErrors: string[] = [];
        let verifiedArtifacts = 0;
        for (const row of artifactRows) {
            const path = this.artifactPath(row.raw_digest);
            try {
                await stat(path);
            } catch {
                missingArtifacts.push(row.raw_digest);
                continue;
            }
            if (row.relative_path !== artifactRelativePath(row.raw_digest)
                || !await this.verifyArtifact(path, row.raw_digest, row.byte_length)) {
                corruptArtifacts.push(row.raw_digest);
            } else {
                verifiedArtifacts += 1;
            }
        }

        const integrityRows = this.database.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
        if (integrityRows.length !== 1 || integrityRows[0]?.integrity_check !== 'ok') {
            catalogErrors.push('SQLite integrity_check failed.');
        }
        const foreignKeyErrors = this.database.prepare('PRAGMA foreign_key_check').all();
        if (foreignKeyErrors.length > 0) { catalogErrors.push('SQLite foreign-key check failed.'); }
        const datasetVersions = this.database.prepare(
            'SELECT dataset_id, version FROM dataset_versions ORDER BY dataset_id, version'
        ).all() as unknown as Array<{ dataset_id: string; version: number }>;
        for (const version of datasetVersions) {
            try {
                await this.loadDataset(version.dataset_id, version.version);
            } catch (error) {
                const detail = error instanceof Error ? error.message : 'Unknown catalog validation error.';
                catalogErrors.push(`${version.dataset_id}@${String(version.version)}: ${detail}`);
            }
        }

        const orphanArtifacts: string[] = [];
        const digestRoot = join(this.artifactDirectory, 'sha256');
        for (const first of await safeDirectories(digestRoot)) {
            for (const second of await safeDirectories(join(digestRoot, first))) {
                for (const file of await readdir(join(digestRoot, first, second), { withFileTypes: true })) {
                    if (!file.isFile() || !file.name.endsWith('.csv')) { continue; }
                    const digest = file.name.slice(0, -4);
                    if (DIGEST_PATTERN.test(digest) && !referenced.has(digest)) { orphanArtifacts.push(digest); }
                }
            }
        }
        const stagingFiles = (await readdir(join(this.artifactDirectory, '.staging'))).sort();
        let findingsLogPresent = false;
        let findingsLogValid = true;
        let findingsLogTotalChecks = 0;
        let findingsLogTotalFindings = 0;
        try {
            const storedLog = await this.loadFindingsLog();
            if (storedLog !== null) {
                findingsLogPresent = true;
                findingsLogTotalChecks = storedLog.totalChecks;
                findingsLogTotalFindings = storedLog.totalFindings;
            }
        } catch (error) {
            findingsLogPresent = true;
            findingsLogValid = false;
            catalogErrors.push(
                `Ledger reconciliation findings log is invalid: ${error instanceof Error ? error.message : 'Unknown findings-log validation error.'}`,
            );
        }
        let importOutcomeReportsPresent = false;
        let importOutcomeReportsValid = true;
        let importOutcomeReportCount = 0;
        let importOutcomeCommittedCount = 0;
        let importOutcomeSkippedCount = 0;
        try {
            const storedReports = await this.loadImportOutcomeReports();
            if (storedReports !== null) {
                importOutcomeReportsPresent = true;
                importOutcomeReportCount = storedReports.reportCount;
                importOutcomeCommittedCount = storedReports.committedCount;
                importOutcomeSkippedCount = storedReports.skippedCount;
            }
        } catch (error) {
            importOutcomeReportsPresent = true;
            importOutcomeReportsValid = false;
            catalogErrors.push(
                `Import outcome report collection is invalid: ${error instanceof Error ? error.message : 'Unknown import-outcome-reports validation error.'}`,
            );
        }
        return {
            ok: missingArtifacts.length === 0 && corruptArtifacts.length === 0
                && catalogErrors.length === 0 && stagingFiles.length === 0 && findingsLogValid
                && importOutcomeReportsValid,
            referencedArtifacts: artifactRows.length,
            verifiedArtifacts,
            missingArtifacts,
            corruptArtifacts,
            catalogErrors,
            orphanArtifacts: orphanArtifacts.sort(),
            stagingFiles,
            findingsLog: {
                present: findingsLogPresent,
                valid: findingsLogValid,
                totalChecks: findingsLogTotalChecks,
                totalFindings: findingsLogTotalFindings
            },
            importOutcomeReports: {
                present: importOutcomeReportsPresent,
                valid: importOutcomeReportsValid,
                reportCount: importOutcomeReportCount,
                committedCount: importOutcomeCommittedCount,
                skippedCount: importOutcomeSkippedCount
            }
        };
    }


    /**
     * Create a standalone backup bundle containing a consistent SQLite catalog snapshot,
     * all referenced immutable CSV artifacts, the stored ledger reconciliation
     * findings log when one exists, the stored import-outcome-report
     * collection when one exists, and a digest manifest. The bundle is published
     * only after every copied artifact, the findings log, the outcome-report
     * collection and the backup database have passed verification.
     */
    async createBackup(destinationDirectory: string): Promise<BacktestDatasetBackupResult> {
        this.assertOpen();
        const integrity = await this.checkIntegrity();
        if (!integrity.ok) { throw new Error('Backtest storage integrity check failed; refusing to create a backup.'); }
        if (!isAbsolute(destinationDirectory)) {
            throw new RangeError('Backtest backup destination must be an absolute path.');
        }
        const destination = canonicalizePath(destinationDirectory);
        if (isWithin(this.repositoryRoot, destination)
            || isWithin(this.artifactDirectory, destination)
            || isWithin(dirname(this.catalogPath), destination)) {
            throw new RangeError('Backtest backup destination must be outside the repository and active storage directories.');
        }
        try {
            await stat(destination);
            throw new Error('Backtest backup destination already exists; backups are never overwritten.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }

        const stagingDirectory = destination + '.staging-' + randomUUID();
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        await mkdir(stagingDirectory, { recursive: false, mode: 0o700 });
        try {
            const catalogBackupPath = join(stagingDirectory, 'catalog.sqlite');
            await backup(this.database, catalogBackupPath);
            secureCatalogFilePermissions(catalogBackupPath);
            const catalogDigest = (await hashFile(catalogBackupPath)).digest;
            const backupDatabase = new DatabaseSync(catalogBackupPath);
            let artifactRows: ArtifactRecord[];
            let datasetRows: Array<{
                dataset_id: string; version: number; raw_digest: string; normalized_digest: string;
                byte_length: number; observation_count: number; imported_at: string;
            }>;
            try {
                const integrity = backupDatabase.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
                const foreignKeyErrors = backupDatabase.prepare('PRAGMA foreign_key_check').all();
                if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok' || foreignKeyErrors.length > 0) {
                    throw new Error('Backtest catalog snapshot failed SQLite integrity verification.');
                }
                artifactRows = backupDatabase.prepare(
                    'SELECT raw_digest, byte_length, relative_path FROM dataset_artifacts ORDER BY raw_digest'
                ).all() as unknown as ArtifactRecord[];
                datasetRows = backupDatabase.prepare(`
                    SELECT dataset_id, version, raw_digest, normalized_digest, byte_length,
                           observation_count, imported_at
                    FROM dataset_versions ORDER BY dataset_id, version
                `).all() as unknown as typeof datasetRows;
            } finally {
                backupDatabase.close();
            }

            assertBackupManifestLimits({
                artifacts: artifactRows.map((row) => ({ byteLength: row.byte_length })),
                datasetVersions: datasetRows
            });
            const artifactBackupRoot = join(stagingDirectory, 'artifacts');
            await mkdir(artifactBackupRoot, { recursive: true, mode: 0o700 });
            let artifactBytes = 0;
            const manifestArtifacts: Array<{ digest: string; byteLength: number; relativePath: string }> = [];
            for (const artifact of artifactRows) {
                const relativePath = artifactRelativePath(artifact.raw_digest);
                if (artifact.relative_path !== relativePath
                    || !await this.verifyArtifact(this.artifactPath(artifact.raw_digest), artifact.raw_digest, artifact.byte_length)) {
                    throw new Error('Cannot back up a missing or corrupt referenced source artifact.');
                }
                const target = join(artifactBackupRoot, relativePath);
                await mkdir(dirname(target), { recursive: true, mode: 0o700 });
                await copyFile(this.artifactPath(artifact.raw_digest), target, constants.COPYFILE_EXCL);
                if (!await this.verifyArtifact(target, artifact.raw_digest, artifact.byte_length)) {
                    throw new Error('Copied source artifact failed backup verification.');
                }
                artifactBytes += artifact.byte_length;
                manifestArtifacts.push({
                    digest: artifact.raw_digest, byteLength: artifact.byte_length, relativePath
                });
            }

            // The stored findings log, when one exists, rides in the bundle
            // as its own digest-listed file; the catalog snapshot is
            // untouched, so the catalog schema version does not change.
            let findingsLogEntry: BackupFindingsLogEntry | null = null;
            let findingsLogSummary: BacktestDatasetBackupResult['findingsLog'] = null;
            const storedLog = await this.loadFindingsLog();
            if (storedLog !== null) {
                const serializedLog = serializeLedgerReconciliationFindingsLog(storedLog);
                const logBytes = Buffer.from(serializedLog, 'utf8');
                if (logBytes.byteLength > LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES) {
                    throw new RangeError('Stored ledger reconciliation findings log exceeds the 10 MiB size limit.');
                }
                const stagedLogPath = join(stagingDirectory, BACKUP_FINDINGS_LOG_FILE);
                const logHandle = await open(stagedLogPath, 'wx', 0o600);
                try {
                    await logHandle.writeFile(logBytes);
                    await logHandle.sync();
                } finally {
                    await logHandle.close();
                }
                findingsLogEntry = {
                    file: BACKUP_FINDINGS_LOG_FILE,
                    schemaVersion: FINDINGS_LOG_SCHEMA_VERSION,
                    sha256: sha256(logBytes),
                    byteLength: logBytes.byteLength,
                    totalChecks: storedLog.totalChecks,
                    totalFindings: storedLog.totalFindings
                };
                findingsLogSummary = {
                    totalChecks: storedLog.totalChecks,
                    totalFindings: storedLog.totalFindings
                };
            }

            // The stored import-outcome-report collection, when one
            // exists, rides in the bundle as its own digest-listed file,
            // next to the findings log; the catalog snapshot is
            // untouched, so the catalog schema version does not change.
            let importOutcomeReportsEntry: BackupImportOutcomeReportsEntry | null = null;
            let importOutcomeReportsSummary: BacktestDatasetBackupResult['importOutcomeReports'] = null;
            const storedReports = await this.loadImportOutcomeReports();
            if (storedReports !== null) {
                const serializedReports = serializeImportOutcomeReportCollection(storedReports);
                const reportsBytes = Buffer.from(serializedReports, 'utf8');
                if (reportsBytes.byteLength > INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_MAX_BYTES) {
                    throw new RangeError('Stored import outcome report collection exceeds the 10 MiB size limit.');
                }
                const stagedReportsPath = join(stagingDirectory, BACKUP_IMPORT_OUTCOME_REPORTS_FILE);
                const reportsHandle = await open(stagedReportsPath, 'wx', 0o600);
                try {
                    await reportsHandle.writeFile(reportsBytes);
                    await reportsHandle.sync();
                } finally {
                    await reportsHandle.close();
                }
                importOutcomeReportsEntry = {
                    file: BACKUP_IMPORT_OUTCOME_REPORTS_FILE,
                    schemaVersion: IMPORT_OUTCOME_REPORTS_SCHEMA_VERSION,
                    sha256: sha256(reportsBytes),
                    byteLength: reportsBytes.byteLength,
                    reportCount: storedReports.reportCount,
                    committedCount: storedReports.committedCount,
                    skippedCount: storedReports.skippedCount
                };
                importOutcomeReportsSummary = {
                    reportCount: storedReports.reportCount,
                    committedCount: storedReports.committedCount,
                    skippedCount: storedReports.skippedCount
                };
            }

            const manifest = {
                format: BACKUP_FORMAT,
                formatVersion: BACKUP_FORMAT_VERSION,
                catalogSchemaVersion: SCHEMA_VERSION,
                createdAt: new Date().toISOString(),
                catalogFile: 'catalog.sqlite',
                catalogSha256: catalogDigest,
                datasetVersions: datasetRows,
                artifacts: manifestArtifacts,
                findingsLog: findingsLogEntry,
                importOutcomeReports: importOutcomeReportsEntry
            };
            this.faultInjector?.('backup-staged');
            const manifestText = JSON.stringify(manifest, null, 2) + '\n';
            if (Buffer.byteLength(manifestText, 'utf8') > BACKTEST_STORAGE_LIMITS.maxBackupManifestBytes) {
                throw new RangeError('Generated backtest backup manifest exceeds the supported size limit.');
            }
            const manifestHandle = await open(join(stagingDirectory, 'manifest.json'), 'wx', 0o600);
            try {
                await manifestHandle.writeFile(manifestText, 'utf8');
                await manifestHandle.sync();
            } finally {
                await manifestHandle.close();
            }
            this.faultInjector?.('before-backup-publish');
            await rename(stagingDirectory, destination);
            return {
                path: destination,
                datasetVersions: datasetRows.length,
                artifacts: artifactRows.length,
                artifactBytes,
                catalogSha256: catalogDigest,
                findingsLog: findingsLogSummary,
                importOutcomeReports: importOutcomeReportsSummary
            };
        } catch (error) {
            await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }
    }

    close(): void {
        if (this.closed) { return; }
        this.database.close();
        this.closed = true;
    }
}

function mkdirSyncPrivate(path: string): void {
    mkdirSync(path, { recursive: true, mode: 0o700 });
}

async function safeDirectories(path: string): Promise<string[]> {
    try {
        const entries = await readdir(path, { withFileTypes: true });
        return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    } catch {
        return [];
    }
}
