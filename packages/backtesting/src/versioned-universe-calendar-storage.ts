import { prepareDatabase } from '../../../scripts/security/private-file.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { link, mkdir, open, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { resolveBacktestRepositoryRoot } from './host-storage-paths.js';
import { canonicalizeJsonValue } from './run-storage.js';
import type {
    CalendarVersion,
    CalendarVersionStore,
    UniverseSnapshot,
    UniverseSnapshotStore,
} from './versioned-universe-calendar.js';
import {
    createCalendarVersionStore,
    createUniverseSnapshotStore,
    validateCalendarVersion,
    validateUniverseSnapshot,
} from './versioned-universe-calendar.js';

export type VersionedUniverseCalendarStorageFaultPoint =
    | 'artifact-published'
    | 'before-version-commit';

export interface VersionedUniverseCalendarStorageOptions {
    /** Absolute path to a dedicated versioned-store SQLite database, never the household workspace, dataset or run catalog. */
    readonly catalogPath: string;
    /** Absolute path to the immutable version-artifact directory, outside the repository. */
    readonly artifactDirectory: string;
    /**
     * Repository root for the outside-the-repository containment checks. Defaults to
     * the `pnpm-workspace.yaml` ancestor of this module (falling back to
     * `process.cwd()`), so the check does not depend on the caller's working directory.
     */
    readonly repositoryRoot?: string;
    /** Optional deterministic interruption hook for host recovery tests; omit in production. */
    readonly faultInjector?: (point: VersionedUniverseCalendarStorageFaultPoint) => void;
}

/** Conservative first-release resource ceilings; deliberately fail closed rather than truncate. */
export const VERSIONED_STORE_LIMITS = Object.freeze({
    maxUniverseSnapshotBytes: 16 * 1024 * 1024,
    maxCalendarVersionBytes: 16 * 1024 * 1024,
});

export const VERSIONED_STORE_RECORD_FORMAT = 'PFO-VERSIONED-UNIVERSE-CALENDAR';
export const VERSIONED_STORE_RECORD_FORMAT_VERSION = 1;

export interface StoredUniverseSnapshot {
    /** SHA-256 content digest of the stored snapshot itself (its cycle-4 content address). */
    readonly contentDigest: string;
    readonly id: string;
    readonly version: number;
    readonly recordedAt: string;
    readonly supersedesVersion: number | null;
    readonly byteLength: number;
    readonly storedAt: string;
}

export interface StoredCalendarVersion {
    /** SHA-256 content digest of the stored calendar version itself (its cycle-4 content address). */
    readonly contentDigest: string;
    readonly id: string;
    readonly version: number;
    readonly exchange: string;
    readonly interval: string;
    readonly recordedAt: string;
    readonly supersedesVersion: number | null;
    readonly byteLength: number;
    readonly storedAt: string;
}

export interface VersionedStoreVerification {
    readonly ok: boolean;
    readonly reason?: string;
}

export interface VersionedStoreIntegrityReport {
    readonly ok: boolean;
    readonly referencedArtifacts: number;
    readonly verifiedArtifacts: number;
    readonly missingArtifacts: readonly string[];
    readonly corruptArtifacts: readonly string[];
    readonly catalogErrors: readonly string[];
    readonly orphanArtifacts: readonly string[];
    readonly stagingFiles: readonly string[];
}

interface ArtifactRecord {
    readonly artifact_digest: string;
    readonly byte_length: number;
    readonly relative_path: string;
}

interface StoredUniverseSnapshotRow {
    readonly universe_id: string;
    readonly version: number;
    readonly content_digest: string;
    readonly artifact_digest: string;
    readonly recorded_at: string;
    readonly supersedes_version: number | null;
    readonly byte_length: number;
    readonly stored_at: string;
}

interface StoredCalendarVersionRow {
    readonly calendar_id: string;
    readonly version: number;
    readonly content_digest: string;
    readonly artifact_digest: string;
    readonly exchange: string;
    readonly interval: string;
    readonly recorded_at: string;
    readonly supersedes_version: number | null;
    readonly byte_length: number;
    readonly stored_at: string;
}

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const SCHEMA_VERSION = 1;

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
 * along it exists yet. (Mirrors `./run-storage.ts`.)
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
 * owner-only access (0600), mirroring the dataset catalog in
 * `./storage.ts` and the run catalog in `./run-storage.ts`. No-op on
 * win32, where POSIX permission bits do not apply.
 */
function secureCatalogFilePermissions(catalogPath: string): void {
    if (process.platform === 'win32') { return; }
    for (const filePath of [catalogPath, catalogPath + '-wal', catalogPath + '-shm', catalogPath + '-journal']) {
        if (existsSync(filePath)) { chmodSync(filePath, 0o600); }
    }
}

function validatePaths(options: VersionedUniverseCalendarStorageOptions): { catalogPath: string; artifactDirectory: string; repositoryRoot: string } {
    if (!isAbsolute(options.catalogPath) || !isAbsolute(options.artifactDirectory)) {
        throw new RangeError('Versioned universe/calendar storage paths must be absolute.');
    }
    const catalogPath = canonicalizePath(options.catalogPath);
    const artifactDirectory = canonicalizePath(options.artifactDirectory);
    const repositoryRoot = canonicalizePath(options.repositoryRoot ?? resolveBacktestRepositoryRoot());
    if (isWithin(repositoryRoot, catalogPath) || isWithin(repositoryRoot, artifactDirectory)) {
        throw new RangeError('Versioned universe/calendar catalog and artifacts must be stored outside the repository.');
    }
    if (isWithin(dirname(catalogPath), artifactDirectory) || isWithin(artifactDirectory, dirname(catalogPath))) {
        throw new RangeError('Versioned universe/calendar catalog and artifact directories must have separate directory trees.');
    }
    return { catalogPath, artifactDirectory, repositoryRoot };
}

function artifactRelativePath(digest: string): string {
    if (!DIGEST_PATTERN.test(digest)) { throw new RangeError('Invalid SHA-256 version artifact digest.'); }
    return join('sha256', digest.slice(0, 2), digest.slice(2, 4), digest + '.json');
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

/**
 * Local-first durable storage for the versioned universe snapshots and
 * trading-calendar versions defined in `./versioned-universe-calendar.ts`
 * (cycle 4, in-memory only). This store moves the same lineage to disk
 * with the same guarantees — it does not relax any of them:
 *
 * - Every snapshot / calendar version is stored as a canonical JSON
 *   artifact addressed by the SHA-256 digest of its own bytes
 *   (`artifact_digest`); the snapshot's own cycle-4 `contentDigest`
 *   is recorded alongside it and re-verified on every load, so the
 *   artifact digest proves the bytes and the content digest proves
 *   the version. The catalog is only an index over those artifacts.
 *   A stored version whose bytes do not digest to its recorded
 *   artifact digest, or whose content does not digest to its recorded
 *   content digest, is tampered and is never served.
 * - The catalog enforces the lineage at the row level as well as in
 *   TypeScript: versions are appended one at a time and each append
 *   must be exactly the next version for its id, with `recordedAt`
 *   never backwards and `supersedesVersion` exactly the previous
 *   version (absent for v1). A version already stored under a different
 *   content digest is a lineage conflict and is refused, never
 *   overwritten.
 * - Append-only triggers make every table immutable even to callers
 *   that bypass the TypeScript API. There is no update, delete, prune
 *   or expiry operation, and no active-store switching: loading a
 *   lineage always re-validates every version from its artifact bytes
 *   and rebuilds the in-memory store through `createUniverseSnapshotStore()`
 *   / `createCalendarVersionStore()`, so the disk lineage and the
 *   in-memory lineage obey exactly the same rules. A correction is a
 *   new version; old versions stay resolvable so an old run reproduces
 *   exactly.
 * - Point-in-time resolution is unchanged: it happens on the rebuilt
 *   in-memory store (`resolveAtCutoff`), latest at-or-before the cutoff,
 *   never "latest overall".
 *
 * The catalog is deliberately separate from the dataset catalog, the
 * run catalog and the household workspace database. The store never
 * writes investment-ledger records, never fetches market data and never
 * invents membership or session content: every version is
 * caller-supplied and digest-verified.
 */
export class VersionedUniverseCalendarStore {
    private readonly database: DatabaseSync;
    private readonly catalogPath: string;
    private readonly artifactDirectory: string;
    private readonly repositoryRoot: string;
    private readonly faultInjector: ((point: VersionedUniverseCalendarStorageFaultPoint) => void) | undefined;
    private closed = false;

    constructor(options: VersionedUniverseCalendarStorageOptions) {
        const paths = validatePaths(options);
        this.catalogPath = paths.catalogPath;
        this.artifactDirectory = paths.artifactDirectory;
        this.repositoryRoot = paths.repositoryRoot;
        this.faultInjector = options.faultInjector;
        mkdirSyncPrivate(dirname(this.catalogPath));
        mkdirSyncPrivate(this.artifactDirectory);
        mkdirSyncPrivate(join(this.artifactDirectory, '.staging'));
        mkdirSyncPrivate(join(this.artifactDirectory, 'sha256'));
        prepareDatabase(this.catalogPath);
        this.database = new DatabaseSync(this.catalogPath);
        this.database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
        this.initializeSchema();
        secureCatalogFilePermissions(this.catalogPath);
    }

    private initializeSchema(): void {
        const foreignTables = this.database.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN "
            + "('dataset_versions', 'dataset_artifacts', 'dataset_bars', 'run_artifacts', 'run_records')"
        ).all() as Array<{ name: string }>;
        if (foreignTables.length > 0) {
            this.database.close();
            throw new RangeError(
                'Versioned universe/calendar catalog must be separate from the dataset and run catalogs; refusing to share a catalog file.'
            );
        }
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS versioned_store_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS universe_snapshot_artifacts (
                artifact_digest TEXT PRIMARY KEY CHECK(length(artifact_digest) = 64),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                relative_path TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS universe_snapshots (
                universe_id TEXT NOT NULL,
                version INTEGER NOT NULL CHECK(version >= 1),
                content_digest TEXT NOT NULL CHECK(length(content_digest) = 64),
                artifact_digest TEXT NOT NULL REFERENCES universe_snapshot_artifacts(artifact_digest),
                recorded_at TEXT NOT NULL,
                supersedes_version INTEGER,
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                stored_at TEXT NOT NULL,
                PRIMARY KEY (universe_id, version)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS calendar_version_artifacts (
                artifact_digest TEXT PRIMARY KEY CHECK(length(artifact_digest) = 64),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                relative_path TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS calendar_versions (
                calendar_id TEXT NOT NULL,
                version INTEGER NOT NULL CHECK(version >= 1),
                content_digest TEXT NOT NULL CHECK(length(content_digest) = 64),
                artifact_digest TEXT NOT NULL REFERENCES calendar_version_artifacts(artifact_digest),
                exchange TEXT NOT NULL CHECK(exchange = 'NSE'),
                interval TEXT NOT NULL CHECK(interval = '1d'),
                recorded_at TEXT NOT NULL,
                supersedes_version INTEGER,
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                stored_at TEXT NOT NULL,
                PRIMARY KEY (calendar_id, version)
            ) STRICT;

            -- Versioned snapshots and calendars are append-only even when callers bypass the TypeScript API.
            CREATE TRIGGER IF NOT EXISTS trg_universe_snapshot_artifacts_no_update
                BEFORE UPDATE ON universe_snapshot_artifacts
                BEGIN SELECT RAISE(ABORT, 'universe snapshot artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_universe_snapshot_artifacts_no_delete
                BEFORE DELETE ON universe_snapshot_artifacts
                BEGIN SELECT RAISE(ABORT, 'universe snapshot artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_universe_snapshots_no_update
                BEFORE UPDATE ON universe_snapshots
                BEGIN SELECT RAISE(ABORT, 'universe snapshots are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_universe_snapshots_no_delete
                BEFORE DELETE ON universe_snapshots
                BEGIN SELECT RAISE(ABORT, 'universe snapshots are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_calendar_version_artifacts_no_update
                BEFORE UPDATE ON calendar_version_artifacts
                BEGIN SELECT RAISE(ABORT, 'calendar version artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_calendar_version_artifacts_no_delete
                BEFORE DELETE ON calendar_version_artifacts
                BEGIN SELECT RAISE(ABORT, 'calendar version artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_calendar_versions_no_update
                BEFORE UPDATE ON calendar_versions
                BEGIN SELECT RAISE(ABORT, 'calendar versions are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_calendar_versions_no_delete
                BEFORE DELETE ON calendar_versions
                BEGIN SELECT RAISE(ABORT, 'calendar versions are immutable'); END;
        `);
        const existing = this.database.prepare(
            "SELECT value FROM versioned_store_meta WHERE key = 'schema_version'"
        ).get() as { value?: string } | undefined;
        if (existing && Number(existing.value) !== SCHEMA_VERSION) {
            throw new RangeError('Unsupported versioned universe/calendar catalog schema version.');
        }
        this.database.prepare(
            "INSERT OR IGNORE INTO versioned_store_meta(key, value) VALUES ('schema_version', ?)"
        ).run(String(SCHEMA_VERSION));
    }

    private assertOpen(): void {
        if (this.closed) { throw new Error('Versioned universe/calendar store is closed.'); }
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
            throw new Error('An existing content-addressed version artifact failed integrity verification; refusing to overwrite it.');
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
                throw new Error('A concurrent content-addressed version artifact failed integrity verification.', { cause: error });
            }
        } finally {
            await unlink(stagingPath).catch(() => undefined);
        }
        return { path: relativePath, byteLength };
    }

    private universeSnapshotFromRow(row: StoredUniverseSnapshotRow): StoredUniverseSnapshot {
        return {
            contentDigest: row.content_digest,
            id: row.universe_id,
            version: row.version,
            recordedAt: row.recorded_at,
            supersedesVersion: row.supersedes_version,
            byteLength: row.byte_length,
            storedAt: row.stored_at
        };
    }

    private calendarVersionFromRow(row: StoredCalendarVersionRow): StoredCalendarVersion {
        return {
            contentDigest: row.content_digest,
            id: row.calendar_id,
            version: row.version,
            exchange: row.exchange,
            interval: row.interval,
            recordedAt: row.recorded_at,
            supersedesVersion: row.supersedes_version,
            byteLength: row.byte_length,
            storedAt: row.stored_at
        };
    }

    private latestUniverseRow(id: string): StoredUniverseSnapshotRow | undefined {
        return this.database.prepare(
            'SELECT universe_id, version, content_digest, artifact_digest, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM universe_snapshots WHERE universe_id = ? ORDER BY version DESC LIMIT 1'
        ).get(id) as StoredUniverseSnapshotRow | undefined;
    }

    private latestCalendarRow(id: string): StoredCalendarVersionRow | undefined {
        return this.database.prepare(
            'SELECT calendar_id, version, content_digest, artifact_digest, exchange, interval, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM calendar_versions WHERE calendar_id = ? ORDER BY version DESC LIMIT 1'
        ).get(id) as StoredCalendarVersionRow | undefined;
    }

    /**
     * Validate and durably append one universe snapshot. The snapshot
     * must be the exact next version for its universe id (v1 when the
     * universe is new), with `recordedAt` not before the previous
     * version's and `supersedesVersion` exactly the previous version
     * (absent for v1). Storing the identical snapshot again is
     * idempotent: the same content digest already exists, so the
     * original record (with its original `storedAt`) is returned and
     * nothing is rewritten. A different snapshot under an already
     * stored version is a lineage conflict and is refused, never
     * overwritten. There is no update, delete, prune or expiry
     * operation: a correction is a new version.
     */
    async storeUniverseSnapshot(snapshot: unknown): Promise<StoredUniverseSnapshot> {
        this.assertOpen();
        validateUniverseSnapshot(snapshot);
        const canonicalJson = canonicalizeJsonValue({
            format: VERSIONED_STORE_RECORD_FORMAT,
            formatVersion: VERSIONED_STORE_RECORD_FORMAT_VERSION,
            kind: 'universe-snapshot',
            snapshot
        });
        const canonicalBytes = Buffer.from(canonicalJson, 'utf8');
        if (canonicalBytes.byteLength > VERSIONED_STORE_LIMITS.maxUniverseSnapshotBytes) {
            throw new RangeError('Universe snapshot exceeds the 16 MiB first-release storage limit.');
        }
        // The artifact address is the digest of the canonical envelope
        // bytes; the snapshot's own contentDigest is recorded alongside
        // it and re-verified on load. The two digests are different
        // values and must not be conflated.
        const artifactDigest = sha256(canonicalBytes);
        const contentDigest = snapshot.contentDigest;
        const existing = this.database.prepare(
            'SELECT universe_id, version, content_digest, artifact_digest, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM universe_snapshots WHERE universe_id = ? AND version = ?'
        ).get(snapshot.id, snapshot.version) as StoredUniverseSnapshotRow | undefined;
        if (existing) {
            if (existing.content_digest !== contentDigest) {
                throw new RangeError(
                    `Universe ${snapshot.id} version ${String(snapshot.version)} is already stored with a different content digest; `
                    + 'a stored version is never overwritten — record the correction as a new version.'
                );
            }
            const verified = await this.loadUniverseSnapshot(snapshot.id, snapshot.version);
            if (verified.contentDigest !== contentDigest) {
                throw new Error('Existing universe snapshot failed post-commit verification.');
            }
            return this.universeSnapshotFromRow(existing);
        }
        const latest = this.latestUniverseRow(snapshot.id);
        if (latest === undefined) {
            if (snapshot.version !== 1) {
                throw new RangeError(
                    `Universe ${snapshot.id} has no stored versions; the first stored version must be version 1, not version ${String(snapshot.version)}.`
                );
            }
            if (snapshot.supersedesVersion !== undefined) {
                throw new RangeError(
                    `Universe ${snapshot.id} version 1 cannot supersede any earlier version.`
                );
            }
        } else {
            if (snapshot.version !== latest.version + 1) {
                throw new RangeError(
                    `Universe ${snapshot.id} latest stored version is ${String(latest.version)}; `
                    + `the next stored version must be ${String(latest.version + 1)}, not version ${String(snapshot.version)} — versions are stored in order with no gaps.`
                );
            }
            if (snapshot.recordedAt < latest.recorded_at) {
                throw new RangeError(
                    `Universe ${snapshot.id} version ${String(snapshot.version)} was recorded at ${snapshot.recordedAt}, `
                    + `before version ${String(latest.version)} at ${latest.recorded_at}; recordedAt must not go backwards with version.`
                );
            }
            if (snapshot.supersedesVersion !== latest.version) {
                throw new RangeError(
                    `Universe ${snapshot.id} version ${String(snapshot.version)} must supersede version ${String(latest.version)}; `
                    + `it supersedes ${snapshot.supersedesVersion === undefined ? 'no version' : `version ${String(snapshot.supersedesVersion)}`}.`
                );
            }
        }

        const artifact = await this.publishArtifact(canonicalBytes, artifactDigest);
        this.faultInjector?.('artifact-published');
        const storedAt = new Date().toISOString();
        this.database.exec('BEGIN IMMEDIATE;');
        try {
            this.database.prepare(`
                INSERT INTO universe_snapshot_artifacts(artifact_digest, byte_length, relative_path, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(artifact_digest) DO NOTHING
            `).run(artifactDigest, artifact.byteLength, artifact.path, storedAt);
            const artifactRow = this.database.prepare(
                'SELECT artifact_digest, byte_length, relative_path FROM universe_snapshot_artifacts WHERE artifact_digest = ?'
            ).get(artifactDigest) as ArtifactRecord | undefined;
            if (!artifactRow || artifactRow.byte_length !== artifact.byteLength || artifactRow.relative_path !== artifact.path) {
                throw new Error('Catalog universe snapshot artifact metadata conflicts with the immutable version artifact.');
            }
            this.database.prepare(`
                INSERT INTO universe_snapshots(
                    universe_id, version, content_digest, artifact_digest, recorded_at,
                    supersedes_version, byte_length, stored_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(snapshot.id, snapshot.version, contentDigest, artifactDigest, snapshot.recordedAt,
                snapshot.supersedesVersion ?? null, artifact.byteLength, storedAt);
            this.faultInjector?.('before-version-commit');
            this.database.exec('COMMIT;');
        } catch (error) {
            this.database.exec('ROLLBACK;');
            throw error;
        }

        if (!await this.verifyArtifact(this.artifactPath(artifactDigest), artifactDigest, artifact.byteLength)) {
            throw new Error('Published universe snapshot artifact failed post-commit integrity verification.');
        }
        const persisted = await this.loadUniverseSnapshot(snapshot.id, snapshot.version);
        if (persisted.contentDigest !== contentDigest) {
            throw new Error('Persisted universe snapshot failed post-commit verification.');
        }
        return {
            contentDigest,
            id: snapshot.id,
            version: snapshot.version,
            recordedAt: snapshot.recordedAt,
            supersedesVersion: snapshot.supersedesVersion ?? null,
            byteLength: artifact.byteLength,
            storedAt
        };
    }

    /**
     * Validate and durably append one trading-calendar version. Same
     * lineage rules as `storeUniverseSnapshot`: exactly the next
     * version for its calendar id, `recordedAt` never backwards,
     * `supersedesVersion` exactly the previous version (absent for
     * v1). Idempotent for the identical version; a different version
     * under an already stored version number is refused, never
     * overwritten. NSE daily (1d) calendars only, enforced by the
     * calendar validator and by the catalog CHECK constraints.
     */
    async storeCalendarVersion(calendar: unknown): Promise<StoredCalendarVersion> {
        this.assertOpen();
        validateCalendarVersion(calendar);
        const canonicalJson = canonicalizeJsonValue({
            format: VERSIONED_STORE_RECORD_FORMAT,
            formatVersion: VERSIONED_STORE_RECORD_FORMAT_VERSION,
            kind: 'calendar-version',
            calendar
        });
        const canonicalBytes = Buffer.from(canonicalJson, 'utf8');
        if (canonicalBytes.byteLength > VERSIONED_STORE_LIMITS.maxCalendarVersionBytes) {
            throw new RangeError('Trading-calendar version exceeds the 16 MiB first-release storage limit.');
        }
        const artifactDigest = sha256(canonicalBytes);
        const contentDigest = calendar.contentDigest;
        const existing = this.database.prepare(
            'SELECT calendar_id, version, content_digest, artifact_digest, exchange, interval, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM calendar_versions WHERE calendar_id = ? AND version = ?'
        ).get(calendar.id, calendar.version) as StoredCalendarVersionRow | undefined;
        if (existing) {
            if (existing.content_digest !== contentDigest) {
                throw new RangeError(
                    `Calendar ${calendar.id} version ${String(calendar.version)} is already stored with a different content digest; `
                    + 'a stored version is never overwritten — record the correction as a new version.'
                );
            }
            const verified = await this.loadCalendarVersion(calendar.id, calendar.version);
            if (verified.contentDigest !== contentDigest) {
                throw new Error('Existing calendar version failed post-commit verification.');
            }
            return this.calendarVersionFromRow(existing);
        }
        const latest = this.latestCalendarRow(calendar.id);
        if (latest === undefined) {
            if (calendar.version !== 1) {
                throw new RangeError(
                    `Calendar ${calendar.id} has no stored versions; the first stored version must be version 1, not version ${String(calendar.version)}.`
                );
            }
            if (calendar.supersedesVersion !== undefined) {
                throw new RangeError(
                    `Calendar ${calendar.id} version 1 cannot supersede any earlier version.`
                );
            }
        } else {
            if (calendar.version !== latest.version + 1) {
                throw new RangeError(
                    `Calendar ${calendar.id} latest stored version is ${String(latest.version)}; `
                    + `the next stored version must be ${String(latest.version + 1)}, not version ${String(calendar.version)} — versions are stored in order with no gaps.`
                );
            }
            if (calendar.recordedAt < latest.recorded_at) {
                throw new RangeError(
                    `Calendar ${calendar.id} version ${String(calendar.version)} was recorded at ${calendar.recordedAt}, `
                    + `before version ${String(latest.version)} at ${latest.recorded_at}; recordedAt must not go backwards with version.`
                );
            }
            if (calendar.supersedesVersion !== latest.version) {
                throw new RangeError(
                    `Calendar ${calendar.id} version ${String(calendar.version)} must supersede version ${String(latest.version)}; `
                    + `it supersedes ${calendar.supersedesVersion === undefined ? 'no version' : `version ${String(calendar.supersedesVersion)}`}.`
                );
            }
        }

        const artifact = await this.publishArtifact(canonicalBytes, artifactDigest);
        this.faultInjector?.('artifact-published');
        const storedAt = new Date().toISOString();
        this.database.exec('BEGIN IMMEDIATE;');
        try {
            this.database.prepare(`
                INSERT INTO calendar_version_artifacts(artifact_digest, byte_length, relative_path, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(artifact_digest) DO NOTHING
            `).run(artifactDigest, artifact.byteLength, artifact.path, storedAt);
            const artifactRow = this.database.prepare(
                'SELECT artifact_digest, byte_length, relative_path FROM calendar_version_artifacts WHERE artifact_digest = ?'
            ).get(artifactDigest) as ArtifactRecord | undefined;
            if (!artifactRow || artifactRow.byte_length !== artifact.byteLength || artifactRow.relative_path !== artifact.path) {
                throw new Error('Catalog calendar version artifact metadata conflicts with the immutable version artifact.');
            }
            this.database.prepare(`
                INSERT INTO calendar_versions(
                    calendar_id, version, content_digest, artifact_digest, exchange, interval,
                    recorded_at, supersedes_version, byte_length, stored_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(calendar.id, calendar.version, contentDigest, artifactDigest, calendar.exchange, calendar.interval,
                calendar.recordedAt, calendar.supersedesVersion ?? null, artifact.byteLength, storedAt);
            this.faultInjector?.('before-version-commit');
            this.database.exec('COMMIT;');
        } catch (error) {
            this.database.exec('ROLLBACK;');
            throw error;
        }

        if (!await this.verifyArtifact(this.artifactPath(artifactDigest), artifactDigest, artifact.byteLength)) {
            throw new Error('Published calendar version artifact failed post-commit integrity verification.');
        }
        const persisted = await this.loadCalendarVersion(calendar.id, calendar.version);
        if (persisted.contentDigest !== contentDigest) {
            throw new Error('Persisted calendar version failed post-commit verification.');
        }
        return {
            contentDigest,
            id: calendar.id,
            version: calendar.version,
            exchange: calendar.exchange,
            interval: calendar.interval,
            recordedAt: calendar.recordedAt,
            supersedesVersion: calendar.supersedesVersion ?? null,
            byteLength: artifact.byteLength,
            storedAt
        };
    }

    /** Read the verified canonical JSON bytes of a stored universe snapshot, exactly as written. */
    async loadUniverseSnapshotJson(id: string, version: number): Promise<string> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            throw new RangeError('Universe id must be a non-empty string.');
        }
        if (!Number.isSafeInteger(version) || version < 1) {
            throw new RangeError('Universe snapshot version must be a positive safe integer.');
        }
        const row = this.database.prepare(
            'SELECT universe_id, version, content_digest, artifact_digest, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM universe_snapshots WHERE universe_id = ? AND version = ?'
        ).get(id, version) as StoredUniverseSnapshotRow | undefined;
        if (!row) { throw new RangeError(`Universe snapshot ${id} version ${String(version)} was not found.`); }
        const artifactRow = this.database.prepare(
            'SELECT artifact_digest, byte_length, relative_path FROM universe_snapshot_artifacts WHERE artifact_digest = ?'
        ).get(row.artifact_digest) as ArtifactRecord | undefined;
        if (!artifactRow || artifactRow.byte_length !== row.byte_length
            || artifactRow.relative_path !== artifactRelativePath(row.artifact_digest)
            || !await this.verifyArtifact(this.artifactPath(row.artifact_digest), row.artifact_digest, row.byte_length)) {
            throw new Error('Universe snapshot artifact is missing or corrupt; snapshot is unavailable.');
        }
        const canonicalJson = await readFile(this.artifactPath(row.artifact_digest), 'utf8');
        if (sha256(Buffer.from(canonicalJson, 'utf8')) !== row.artifact_digest) {
            throw new Error('Stored universe snapshot artifact digest does not match its recorded artifact digest; snapshot is unavailable.');
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(canonicalJson) as unknown;
        } catch {
            throw new Error('Stored universe snapshot artifact is not valid JSON; snapshot is unavailable.');
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('Stored universe snapshot artifact is not a record object; snapshot is unavailable.');
        }
        const payload = parsed as {
            format?: unknown; formatVersion?: unknown; kind?: unknown; snapshot?: unknown;
        };
        if (payload.format !== VERSIONED_STORE_RECORD_FORMAT
            || payload.formatVersion !== VERSIONED_STORE_RECORD_FORMAT_VERSION
            || payload.kind !== 'universe-snapshot') {
            throw new Error('Stored universe snapshot artifact has an unsupported record format; snapshot is unavailable.');
        }
        if (canonicalizeJsonValue(payload) !== canonicalJson) {
            throw new Error('Stored universe snapshot artifact is not in canonical form; snapshot is unavailable.');
        }
        return canonicalJson;
    }

    /**
     * Load one stored universe snapshot, verifying its artifact digest
     * and re-validating its contents (including the SHA-256 content
     * digest over the snapshot itself). Never serves corrupt data.
     */
    async loadUniverseSnapshot(id: string, version: number): Promise<UniverseSnapshot> {
        const canonicalJson = await this.loadUniverseSnapshotJson(id, version);
        const payload = JSON.parse(canonicalJson) as { snapshot: UniverseSnapshot };
        validateUniverseSnapshot(payload.snapshot);
        const row = this.database.prepare(
            'SELECT content_digest FROM universe_snapshots WHERE universe_id = ? AND version = ?'
        ).get(id, version) as { content_digest: string } | undefined;
        if (!row || payload.snapshot.id !== id || payload.snapshot.version !== version
            || payload.snapshot.contentDigest !== row.content_digest) {
            throw new Error('Stored universe snapshot id/version/digest does not match its catalog entry; snapshot is unavailable.');
        }
        return payload.snapshot;
    }

    /** Read the verified canonical JSON bytes of a stored calendar version, exactly as written. */
    async loadCalendarVersionJson(id: string, version: number): Promise<string> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            throw new RangeError('Calendar id must be a non-empty string.');
        }
        if (!Number.isSafeInteger(version) || version < 1) {
            throw new RangeError('Calendar version must be a positive safe integer.');
        }
        const row = this.database.prepare(
            'SELECT calendar_id, version, content_digest, artifact_digest, exchange, interval, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM calendar_versions WHERE calendar_id = ? AND version = ?'
        ).get(id, version) as StoredCalendarVersionRow | undefined;
        if (!row) { throw new RangeError(`Calendar version ${id} version ${String(version)} was not found.`); }
        const artifactRow = this.database.prepare(
            'SELECT artifact_digest, byte_length, relative_path FROM calendar_version_artifacts WHERE artifact_digest = ?'
        ).get(row.artifact_digest) as ArtifactRecord | undefined;
        if (!artifactRow || artifactRow.byte_length !== row.byte_length
            || artifactRow.relative_path !== artifactRelativePath(row.artifact_digest)
            || !await this.verifyArtifact(this.artifactPath(row.artifact_digest), row.artifact_digest, row.byte_length)) {
            throw new Error('Calendar version artifact is missing or corrupt; calendar version is unavailable.');
        }
        const canonicalJson = await readFile(this.artifactPath(row.artifact_digest), 'utf8');
        if (sha256(Buffer.from(canonicalJson, 'utf8')) !== row.artifact_digest) {
            throw new Error('Stored calendar version artifact digest does not match its recorded artifact digest; calendar version is unavailable.');
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(canonicalJson) as unknown;
        } catch {
            throw new Error('Stored calendar version artifact is not valid JSON; calendar version is unavailable.');
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('Stored calendar version artifact is not a record object; calendar version is unavailable.');
        }
        const payload = parsed as {
            format?: unknown; formatVersion?: unknown; kind?: unknown; calendar?: unknown;
        };
        if (payload.format !== VERSIONED_STORE_RECORD_FORMAT
            || payload.formatVersion !== VERSIONED_STORE_RECORD_FORMAT_VERSION
            || payload.kind !== 'calendar-version') {
            throw new Error('Stored calendar version artifact has an unsupported record format; calendar version is unavailable.');
        }
        if (canonicalizeJsonValue(payload) !== canonicalJson) {
            throw new Error('Stored calendar version artifact is not in canonical form; calendar version is unavailable.');
        }
        return canonicalJson;
    }

    /**
     * Load one stored trading-calendar version, verifying its artifact
     * digest and re-validating its contents. Never serves corrupt data.
     */
    async loadCalendarVersion(id: string, version: number): Promise<CalendarVersion> {
        const canonicalJson = await this.loadCalendarVersionJson(id, version);
        const payload = JSON.parse(canonicalJson) as { calendar: CalendarVersion };
        validateCalendarVersion(payload.calendar);
        const row = this.database.prepare(
            'SELECT content_digest FROM calendar_versions WHERE calendar_id = ? AND version = ?'
        ).get(id, version) as { content_digest: string } | undefined;
        if (!row || payload.calendar.id !== id || payload.calendar.version !== version
            || payload.calendar.contentDigest !== row.content_digest) {
            throw new Error('Stored calendar version id/version/digest does not match its catalog entry; calendar version is unavailable.');
        }
        return payload.calendar;
    }

    /**
     * Rebuild the complete in-memory universe snapshot store for one
     * universe id from disk. Every version is loaded from its artifact
     * bytes, digest-verified and re-validated, and the lineage is
     * rebuilt through `createUniverseSnapshotStore()`, so the disk
     * lineage obeys exactly the same rules as the in-memory lineage.
     * A missing or corrupt version fails the whole load: a partial
     * lineage is never served, because a gap would silently change
     * which version a cutoff resolves to.
     */
    async loadUniverseSnapshotStore(id: string): Promise<UniverseSnapshotStore> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            throw new RangeError('Universe id must be a non-empty string.');
        }
        const rows = this.database.prepare(
            'SELECT universe_id, version, content_digest, artifact_digest, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM universe_snapshots WHERE universe_id = ? ORDER BY version ASC'
        ).all(id) as unknown as StoredUniverseSnapshotRow[];
        if (rows.length === 0) {
            throw new RangeError(`No stored universe snapshots were found for universe ${id}.`);
        }
        const snapshots: UniverseSnapshot[] = [];
        for (const row of rows) {
            snapshots.push(await this.loadUniverseSnapshot(row.universe_id, row.version));
        }
        return createUniverseSnapshotStore(snapshots);
    }

    /**
     * Rebuild the complete in-memory trading-calendar version store
     * for one calendar id from disk, with the same fail-closed
     * guarantees as `loadUniverseSnapshotStore()`: every version is
     * digest-verified and re-validated, and a missing or corrupt
     * version fails the whole load rather than serving a partial
     * lineage.
     */
    async loadCalendarVersionStore(id: string): Promise<CalendarVersionStore> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            throw new RangeError('Calendar id must be a non-empty string.');
        }
        const rows = this.database.prepare(
            'SELECT calendar_id, version, content_digest, artifact_digest, exchange, interval, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM calendar_versions WHERE calendar_id = ? ORDER BY version ASC'
        ).all(id) as unknown as StoredCalendarVersionRow[];
        if (rows.length === 0) {
            throw new RangeError(`No stored calendar versions were found for calendar ${id}.`);
        }
        const versions: CalendarVersion[] = [];
        for (const row of rows) {
            versions.push(await this.loadCalendarVersion(row.calendar_id, row.version));
        }
        return createCalendarVersionStore(versions);
    }

    listUniverseSnapshots(): readonly StoredUniverseSnapshot[] {
        this.assertOpen();
        const rows = this.database.prepare(
            'SELECT universe_id, version, content_digest, artifact_digest, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM universe_snapshots ORDER BY universe_id ASC, version ASC'
        ).all() as unknown as StoredUniverseSnapshotRow[];
        return rows.map((row) => this.universeSnapshotFromRow(row));
    }

    listCalendarVersions(): readonly StoredCalendarVersion[] {
        this.assertOpen();
        const rows = this.database.prepare(
            'SELECT calendar_id, version, content_digest, artifact_digest, exchange, interval, recorded_at, supersedes_version, byte_length, stored_at '
            + 'FROM calendar_versions ORDER BY calendar_id ASC, version ASC'
        ).all() as unknown as StoredCalendarVersionRow[];
        return rows.map((row) => this.calendarVersionFromRow(row));
    }

    listUniverseIds(): readonly string[] {
        this.assertOpen();
        const rows = this.database.prepare(
            'SELECT DISTINCT universe_id FROM universe_snapshots ORDER BY universe_id ASC'
        ).all() as unknown as Array<{ universe_id: string }>;
        return rows.map((row) => row.universe_id);
    }

    listCalendarIds(): readonly string[] {
        this.assertOpen();
        const rows = this.database.prepare(
            'SELECT DISTINCT calendar_id FROM calendar_versions ORDER BY calendar_id ASC'
        ).all() as unknown as Array<{ calendar_id: string }>;
        return rows.map((row) => row.calendar_id);
    }

    /**
     * Verify one stored universe snapshot without serving it: the
     * catalog entry must exist, the artifact must be present with the
     * recorded byte length and digest, the bytes must be canonical JSON
     * for the recorded format, and the contents must re-validate.
     * Returns a report instead of throwing so callers can distinguish
     * "unknown id" from "corrupt".
     */
    async verifyUniverseSnapshot(id: string, version: number): Promise<VersionedStoreVerification> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            return { ok: false, reason: 'Universe id must be a non-empty string.' };
        }
        if (!Number.isSafeInteger(version) || version < 1) {
            return { ok: false, reason: 'Universe snapshot version must be a positive safe integer.' };
        }
        try {
            await this.loadUniverseSnapshot(id, version);
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : 'Unknown universe snapshot verification error.' };
        }
    }

    /** Same non-throwing verification as `verifyUniverseSnapshot()`, for one stored calendar version. */
    async verifyCalendarVersion(id: string, version: number): Promise<VersionedStoreVerification> {
        this.assertOpen();
        if (typeof id !== 'string' || id.trim() === '') {
            return { ok: false, reason: 'Calendar id must be a non-empty string.' };
        }
        if (!Number.isSafeInteger(version) || version < 1) {
            return { ok: false, reason: 'Calendar version must be a positive safe integer.' };
        }
        try {
            await this.loadCalendarVersion(id, version);
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : 'Unknown calendar version verification error.' };
        }
    }

    /** Detect missing/corrupt references and unreferenced artifacts. Never deletes anything. */
    async checkIntegrity(): Promise<VersionedStoreIntegrityReport> {
        this.assertOpen();
        const universeArtifactRows = this.database.prepare(
            'SELECT artifact_digest, byte_length, relative_path FROM universe_snapshot_artifacts ORDER BY artifact_digest'
        ).all() as unknown as ArtifactRecord[];
        const calendarArtifactRows = this.database.prepare(
            'SELECT artifact_digest, byte_length, relative_path FROM calendar_version_artifacts ORDER BY artifact_digest'
        ).all() as unknown as ArtifactRecord[];
        const referenced = new Set([
            ...universeArtifactRows.map((row) => row.artifact_digest),
            ...calendarArtifactRows.map((row) => row.artifact_digest),
        ]);
        const missingArtifacts: string[] = [];
        const corruptArtifacts: string[] = [];
        const catalogErrors: string[] = [];
        let verifiedArtifacts = 0;
        for (const row of [...universeArtifactRows, ...calendarArtifactRows]) {
            const path = this.artifactPath(row.artifact_digest);
            try {
                await stat(path);
            } catch {
                missingArtifacts.push(row.artifact_digest);
                continue;
            }
            if (row.relative_path !== artifactRelativePath(row.artifact_digest)
                || !await this.verifyArtifact(path, row.artifact_digest, row.byte_length)) {
                corruptArtifacts.push(row.artifact_digest);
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
        for (const row of this.listUniverseSnapshots()) {
            try {
                await this.loadUniverseSnapshot(row.id, row.version);
            } catch (error) {
                const detail = error instanceof Error ? error.message : 'Unknown catalog validation error.';
                catalogErrors.push(`universe ${row.id} v${String(row.version)}: ${detail}`);
            }
        }
        for (const row of this.listCalendarVersions()) {
            try {
                await this.loadCalendarVersion(row.id, row.version);
            } catch (error) {
                const detail = error instanceof Error ? error.message : 'Unknown catalog validation error.';
                catalogErrors.push(`calendar ${row.id} v${String(row.version)}: ${detail}`);
            }
        }

        const orphanArtifacts: string[] = [];
        const digestRoot = join(this.artifactDirectory, 'sha256');
        for (const first of await safeDirectories(digestRoot)) {
            for (const second of await safeDirectories(join(digestRoot, first))) {
                for (const file of await readdir(join(digestRoot, first, second), { withFileTypes: true })) {
                    if (!file.isFile() || !file.name.endsWith('.json')) { continue; }
                    const digest = file.name.slice(0, -5);
                    if (DIGEST_PATTERN.test(digest) && !referenced.has(digest)) { orphanArtifacts.push(digest); }
                }
            }
        }
        const stagingFiles = (await readdir(join(this.artifactDirectory, '.staging'))).sort();
        return {
            ok: missingArtifacts.length === 0 && corruptArtifacts.length === 0
                && catalogErrors.length === 0 && stagingFiles.length === 0,
            referencedArtifacts: universeArtifactRows.length + calendarArtifactRows.length,
            verifiedArtifacts,
            missingArtifacts,
            corruptArtifacts,
            catalogErrors,
            orphanArtifacts: orphanArtifacts.sort(),
            stagingFiles
        };
    }

    close(): void {
        if (this.closed) { return; }
        this.database.close();
        this.closed = true;
    }
}
