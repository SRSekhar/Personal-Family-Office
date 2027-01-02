#!/usr/bin/env node
/**
 * Verify PFO OS backups and run restore drills — without touching live data.
 *
 * Two backup kinds:
 * - SQLite workspace backups (`pfo-os-sqlite-*.sqlite` under
 *   `<database path>.backups`, created by "Create verified SQLite file
 *   backup"): verification opens the file read-only, runs SQLite
 *   `integrity_check`, and checks schema version, currency and payload
 *   shape. A drill copies the backup into an isolated temp directory,
 *   opens it as a live `WorkspaceDatabase` (migrations + full payload
 *   validation), and runs the integrity check there.
 * - Side-store bundles (`side-stores-<timestamp>-<uuid>` in the
 *   same backups directory as the SQLite backups, A01-C06-03):
 *   every bundle present is verified whole (manifest checksum,
 *   per-file digests, each store's internal checksum) and an
 *   invalid bundle fails the run. Absence of any bundle is
 *   reported in the JSON report but does not fail the run: legacy
 *   backup directories predate side-store coverage, and the next
 *   online backup creates the first bundle.
 * - Managed backtesting backups (`backup-<ts>-<uuid>` under the
 *   managed-backups directory): verification checks the manifest
 *   (format, supported version 1..4, timestamps) and re-computes the
 *   SHA-256 (streamed, capped at the declared length) of the catalog
 *   and of every digest-listed file. Every entry — catalog included —
 *   must carry a valid digest and byte length, and every listed path
 *   must stay inside the bundle (symlinks included); an entry that
 *   omits its digest verifies nothing and fails. A drill
 *   restores the bundle into isolated temp storage with the library's
 *   own `restoreBackup` and runs its integrity check.
 *
 * The live database, the live catalog and every backup file are never
 * modified; all drill work happens in temp directories that are
 * removed afterwards. Exit code is 0 only when every checked backup
 * verifies (and every requested drill passes); 1 when any check fails
 * or no backups are found; 2 for a usage error.
 *
 * Usage:
 *   node scripts/ops/verify-backups.mjs [--database-path <path.sqlite>]
 *     [--backups-dir <dir>] [--drill <latest|filename>]
 *     [--managed-backups-dir <dir>] [--managed-drill <latest|backupId>]
 *     [--json]
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const SQLITE_BACKUP_PATTERN = /^pfo-os-sqlite-.*\.sqlite$/u;
const MANAGED_BACKUP_PATTERN = /^backup-[0-9]{13}-[0-9a-f-]{36}$/u;
const MANAGED_BACKUP_FORMAT = 'PFO-BACKTEST-BACKUP';
const MANAGED_BACKUP_FORMAT_VERSION_MIN = 1;
const MANAGED_BACKUP_FORMAT_VERSION_CURRENT = 4;
// Workspace schema version verified for SQLite backups. Keep in step
// with SCHEMA_VERSION in scripts/dashboard/workspace-database.mjs
// (v15 added the three ledger collections: import templates, pending-review queue, reconciliation history;
//  v16 added the five Mission 9 collections: corporate actions, account links, correction proposals,
//  reconciliation findings, ledger import outcomes).
const EXPECTED_WORKSPACE_SCHEMA_VERSION = 16;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

/**
 * N9 disclosures carried in every report (JSON and text). A passing
 * same-machine verification/drill is software evidence only: it is
 * not the physical two-device drill, it deletes nothing, and it
 * never enables 15C context-pack export.
 */
export const BACKUP_VERIFICATION_DISCLOSURES = Object.freeze([
    'Physical two-device drill NOT performed by this check; same-machine isolated rehearsal only, never a second-device pass.',
    'Non-destructive: verification and drills never delete, rotate, prune or overwrite backups; retention stays a manual owner decision.',
    'Restore never enables 15C context-pack export: export enablement is not carried in a backup and restoring one is not owner approval.',
    'Side stores have no single-writer/CAS guarantee (A01-C06-01 disclosure): run one writer; a verified bundle does not prove concurrent writers were safe.',
]);

/**
 * Canonical JSON for hashing. Only JSON-representable values are
 * accepted: undefined, functions, symbols, bigints and non-finite
 * numbers throw instead of silently canonicalising to ''/'null'
 * (which would collide distinct payloads under one hash). -0 is
 * kept distinct from 0, as JSON.parse preserves it.
 */
function canonicalJson(value) {
    if (value === null) return 'null';
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw new TypeError('canonicalJson: non-finite numbers have no JSON representation.');
        return Object.is(value, -0) ? '-0' : JSON.stringify(value);
    }
    if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (typeof value === 'object')
        return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
    throw new TypeError(`canonicalJson: ${typeof value} has no JSON representation.`);
}

/**
 * SHA-256 basis label carried beside every payloadSha256 in the
 * report: the hash is over the canonical JSON of the RAW stored
 * payload_json, exactly as parsed — unknown fields included and
 * exportedAt as stored. It is never the hash of the validated
 * payload (validation strips unknown keys such as
 * contextPackExportEnablement and regenerates an unusable
 * exportedAt, so a validated-payload hash could neither detect
 * carried enablement nor be compared across the drill boundary).
 */
export const PAYLOAD_SHA256_BASIS = 'canonical-json-of-raw-payload-json';

export function payloadSha256(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

/**
 * 15C evidence for a RAW workspace payload (as stored in
 * payload_json, before validation strips unknown keys). Absent
 * bridge records report null counts (missing is not zero).
 * Present-but-malformed records are named as malformed with null
 * counts for the malformed parts — never overstated as usable
 * records, and hashOnlyShareLog is null (unknown), not true, when
 * there is no share-log array to judge. Enablement must never be
 * carried: its presence is reported so verification can fail closed.
 */
export function contextPackEvidence(payload) {
    const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    const records = isObject(payload) ? payload.contextPackBridgeRecords : undefined;
    const present = records !== undefined;
    const shareLog = isObject(records) && Array.isArray(records.shareLog) ? records.shareLog : null;
    const inbox = isObject(records) && Array.isArray(records.inbox) ? records.inbox : null;
    return {
        bridgeRecordsPresent: present,
        bridgeRecordsMalformed: present && (shareLog === null || inbox === null),
        shareLogEntryCount: shareLog === null ? null : shareLog.length,
        inboxRecordCount: inbox === null ? null : inbox.length,
        quarantinedCount: inbox === null ? null : inbox.filter((r) => r?.status === 'quarantined').length,
        hashOnlyShareLog: shareLog === null ? null : shareLog.every((e) => isObject(e) && typeof e.packHash === 'string' && e.packHash.length > 0 && !('pack' in e) && !('fields' in e) && !('content' in e)),
        exportEnablementCarried: isObject(payload) && Object.prototype.hasOwnProperty.call(payload, 'contextPackExportEnablement'),
    };
}

/**
 * Parse the RAW stored workspace payload_json of a SQLite backup
 * file, read-only, without opening it as a live WorkspaceDatabase
 * (whose validation strips unknown keys and whose migrations may
 * rewrite the row). Returns null when there is no readable
 * snapshot row. This is the only payload form enablement and
 * hash evidence may be judged on.
 */
function readRawWorkspacePayload(filePath) {
    let database;
    try {
        database = new DatabaseSync(filePath, { readOnly: true });
        const row = database
            .prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1')
            .get();
        if (!row) return null;
        const parsed = JSON.parse(row.payload_json);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    } finally {
        try {
            database?.close();
        } catch {
            /* already closed */
        }
    }
}

function usageError(message) {
    return { usage: message };
}

function parseArgs(argv) {
    const args = {
        databasePath: null,
        backupsDir: null,
        drill: null,
        managedBackupsDir: null,
        managedDrill: null,
        json: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const value = argv[i + 1];
        const takeValue = (name) => {
            if (value === undefined || value.startsWith('--'))
                throw usageError(`${name} requires a value.`);
            i += 1;
            return value;
        };
        if (arg === '--database-path') args.databasePath = takeValue(arg);
        else if (arg === '--backups-dir') args.backupsDir = takeValue(arg);
        else if (arg === '--drill') args.drill = takeValue(arg);
        else if (arg === '--managed-backups-dir') args.managedBackupsDir = takeValue(arg);
        else if (arg === '--managed-drill') args.managedDrill = takeValue(arg);
        else if (arg === '--json') args.json = true;
        else if (arg === '--help' || arg === '-h') throw usageError('help');
        else throw usageError(`Unknown argument: ${arg}`);
    }
    return args;
}

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;

/**
 * Stream-hash a file under a byte cap: hashing never buffers the
 * file, and reading stops (stream destroyed) as soon as more than
 * `capBytes` arrive, so a file that grew past its manifest-declared
 * length cannot force unbounded I/O or memory.
 */
async function sha256FileCapped(path, capBytes) {
    const hash = createHash('sha256');
    let byteLength = 0;
    const stream = createReadStream(path);
    for await (const chunk of stream) {
        byteLength += chunk.length;
        if (byteLength > capBytes) {
            stream.destroy();
            throw new Error('file exceeds its manifest-declared byte length');
        }
        hash.update(chunk);
    }
    return { digest: hash.digest('hex'), byteLength };
}

function isContainedIn(directory, candidate) {
    const rel = relative(directory, candidate);
    return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

async function listFiles(directory, pattern) {
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
    return entries
        .filter((entry) => entry.isFile() && pattern.test(entry.name))
        .map((entry) => entry.name)
        .sort();
}

async function listDirectories(directory, pattern) {
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
    return entries
        .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
        .map((entry) => entry.name)
        .sort();
}

function checkDigestEntry(entry, label, problems) {
    if (entry === null || entry === undefined) return null;
    if (typeof entry !== 'object' || Array.isArray(entry)) {
        problems.push(`${label}: malformed manifest entry.`);
        return null;
    }
    // Two shapes exist in the bundle: artifact entries carry
    // `{ relativePath, digest, byteLength }`, while the findings-log
    // and import-outcome-reports entries carry
    // `{ file, sha256, byteLength }`. Both are digest-listed the same
    // way, and BOTH fields are mandatory: an entry without a digest
    // or a byte length verifies nothing and must fail, not pass by
    // omission.
    const file =
        typeof entry.file === 'string'
            ? entry.file
            : typeof entry.relativePath === 'string'
              ? entry.relativePath
              : null;
    const digest =
        typeof entry.sha256 === 'string'
            ? entry.sha256
            : typeof entry.digest === 'string'
              ? entry.digest
              : null;
    let valid = true;
    if (file === null || file.length === 0) {
        problems.push(`${label}: malformed manifest entry (no file path).`);
        valid = false;
    }
    if (digest === null || !DIGEST_PATTERN.test(digest)) {
        problems.push(`${label}: manifest entry has no valid SHA-256 digest.`);
        valid = false;
    }
    if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength < 0) {
        problems.push(`${label}: manifest entry has no valid byteLength.`);
        valid = false;
    }
    return valid ? { file, digest, byteLength: entry.byteLength } : null;
}

/** Verify one digest-listed file inside a managed backup directory. */
async function verifyDigestFile(backupDirectory, entry, label, problems) {
    const checked = checkDigestEntry(entry, label, problems);
    if (!checked) return;
    // Path containment, lexical first: a manifest entry must never
    // point verification (or a later restore) outside the bundle.
    if (isAbsolute(checked.file)) {
        problems.push(`${label}: listed file ${checked.file} is an absolute path.`);
        return;
    }
    const base = resolve(backupDirectory);
    const path = resolve(base, checked.file);
    if (!isContainedIn(base, path)) {
        problems.push(`${label}: listed file ${checked.file} escapes the backup directory.`);
        return;
    }
    let details;
    try {
        details = await stat(path);
    } catch {
        problems.push(`${label}: listed file ${checked.file} is missing.`);
        return;
    }
    if (!details.isFile()) {
        problems.push(`${label}: listed file ${checked.file} is not a regular file.`);
        return;
    }
    // Symlink containment: the real location must also stay inside
    // the real bundle directory.
    try {
        const [realBase, realPath] = await Promise.all([realpath(base), realpath(path)]);
        if (!isContainedIn(realBase, realPath)) {
            problems.push(`${label}: listed file ${checked.file} escapes the backup directory.`);
            return;
        }
    } catch {
        problems.push(`${label}: listed file ${checked.file} is missing.`);
        return;
    }
    if (details.size !== checked.byteLength) {
        problems.push(
            `${label}: ${checked.file} is ${details.size} bytes, manifest says ${checked.byteLength}.`,
        );
        return;
    }
    let hashed;
    try {
        hashed = await sha256FileCapped(path, checked.byteLength);
    } catch {
        problems.push(`${label}: ${checked.file} could not be hashed within its declared length.`);
        return;
    }
    if (hashed.byteLength !== checked.byteLength) {
        problems.push(
            `${label}: ${checked.file} is ${hashed.byteLength} bytes, manifest says ${checked.byteLength}.`,
        );
    }
    if (hashed.digest !== checked.digest) {
        problems.push(`${label}: ${checked.file} digest does not match the manifest.`);
    }
}

async function verifyManagedBackup(backupDirectory, id) {
    const problems = [];
    let manifest;
    try {
        const manifestPath = join(backupDirectory, 'manifest.json');
        const details = await stat(manifestPath);
        if (!details.isFile() || details.size > MAX_MANIFEST_BYTES)
            throw new Error('manifest is missing or oversized');
        manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch {
        return { id, ok: false, problems: ['Manifest is missing, unreadable or oversized.'] };
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        return { id, ok: false, problems: ['Manifest is not a JSON object.'] };
    }
    if (manifest.format !== MANAGED_BACKUP_FORMAT)
        problems.push(
            `Manifest format is ${String(manifest.format)}, expected ${MANAGED_BACKUP_FORMAT}.`,
        );
    if (
        !Number.isInteger(manifest.formatVersion) ||
        manifest.formatVersion < MANAGED_BACKUP_FORMAT_VERSION_MIN ||
        manifest.formatVersion > MANAGED_BACKUP_FORMAT_VERSION_CURRENT
    ) {
        problems.push(
            `Manifest formatVersion ${String(manifest.formatVersion)} is outside the supported range ${MANAGED_BACKUP_FORMAT_VERSION_MIN}..${MANAGED_BACKUP_FORMAT_VERSION_CURRENT}.`,
        );
    }
    if (typeof manifest.createdAt !== 'string')
        problems.push('Manifest has no createdAt timestamp.');
    if (!Array.isArray(manifest.datasetVersions))
        problems.push('Manifest has no datasetVersions list.');
    if (!Array.isArray(manifest.artifacts)) problems.push('Manifest has no artifacts list.');
    // The catalog is a digest-listed entry like every other: file,
    // digest AND byte length are all required. Bundles written
    // before catalogByteLength was recorded fail here by design —
    // verification must not pass what it cannot check; restore
    // (which tolerates the older shape) is the path for those.
    if (manifest.catalogFile !== 'catalog.sqlite') {
        problems.push('Manifest catalogFile is not catalog.sqlite.');
    } else {
        await verifyDigestFile(
            backupDirectory,
            {
                file: manifest.catalogFile,
                sha256: manifest.catalogSha256,
                byteLength: manifest.catalogByteLength,
            },
            'Catalog',
            problems,
        );
        // Full SQLite integrity_check of the catalog image, read-only.
        let catalog;
        try {
            catalog = new DatabaseSync(join(backupDirectory, 'catalog.sqlite'), {
                readOnly: true,
            });
            const messages = catalog
                .prepare('PRAGMA integrity_check')
                .all()
                .map((row) => String(row.integrity_check));
            if (messages.length !== 1 || messages[0] !== 'ok') {
                problems.push(`Catalog integrity_check failed: ${messages.join('; ')}`);
            }
        } catch (error) {
            problems.push(
                `Catalog could not be opened read-only: ${error instanceof Error ? error.message : String(error)}`,
            );
        } finally {
            try {
                catalog?.close();
            } catch {
                /* already closed */
            }
        }
    }
    // Entries introduced by later format versions must be present
    // (null when nothing was stored), not silently absent.
    const requiredEntries = [
        [2, 'findingsLog'],
        [3, 'importOutcomeReports'],
        [4, 'accountConnections'],
        [4, 'accountSyncHistory'],
    ];
    for (const [sinceVersion, key] of requiredEntries) {
        if (
            Number.isInteger(manifest.formatVersion) &&
            manifest.formatVersion >= sinceVersion &&
            !(key in manifest)
        ) {
            problems.push(`Manifest format v${manifest.formatVersion} has no ${key} entry.`);
        }
    }
    if (Array.isArray(manifest.artifacts)) {
        // Artifact paths are relative to the bundle's artifacts/
        // subdirectory; the findings log and outcome reports live at
        // the bundle root under their manifest `file` names.
        for (const entry of manifest.artifacts) {
            await verifyDigestFile(join(backupDirectory, 'artifacts'), entry, 'Artifact', problems);
        }
    }
    await verifyDigestFile(backupDirectory, manifest.findingsLog ?? null, 'Findings log', problems);
    await verifyDigestFile(
        backupDirectory,
        manifest.importOutcomeReports ?? null,
        'Import outcome reports',
        problems,
    );
    await verifyDigestFile(
        backupDirectory,
        manifest.accountConnections ?? null,
        'Account connections',
        problems,
    );
    await verifyDigestFile(
        backupDirectory,
        manifest.accountSyncHistory ?? null,
        'Account sync history',
        problems,
    );
    return {
        id,
        ok: problems.length === 0,
        problems,
        formatVersion: manifest.formatVersion,
        createdAt: manifest.createdAt,
        datasetVersions: Array.isArray(manifest.datasetVersions)
            ? manifest.datasetVersions.length
            : 0,
        artifacts: Array.isArray(manifest.artifacts) ? manifest.artifacts.length : 0,
    };
}

async function drillManagedBackup(backupDirectory, id) {
    const { BacktestDatasetWorkspace } = await import('../../packages/backtesting/dist/index.js');
    const scratch = await mkdtemp(join(tmpdir(), 'pfo-managed-drill-'));
    try {
        const catalogPath = join(scratch, 'catalog', 'catalog.sqlite');
        const artifactDirectory = join(scratch, 'artifacts');
        // The drill restores account-integration documents into the same
        // isolated scratch tree, never the operator's real account
        // directory: without an explicit override the resolver would
        // default to the application data root.
        const accountIntegrationDirectory = join(scratch, 'account-integration');
        const restored = await BacktestDatasetWorkspace.restoreBackup(backupDirectory, {
            env: {
                ...process.env,
                PFO_BACKTEST_CATALOG_PATH: catalogPath,
                PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory,
                PFO_ACCOUNT_INTEGRATION_DIRECTORY: accountIntegrationDirectory,
            },
        });
        try {
            const integrity = await restored.checkIntegrity();
            const datasets = restored.listDatasets();
            if (!integrity.ok)
                return {
                    id,
                    ok: false,
                    problems: ['Restored candidate failed its integrity check.'],
                };
            return {
                id,
                ok: true,
                datasetCount: datasets.length,
                accountIntegrationPresent: integrity.accountIntegration.present,
                accountConnectionCount: integrity.accountIntegration.connectionCount,
                accountSyncRunCount: integrity.accountIntegration.runCount,
            };
        } finally {
            restored.close();
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

/** Read-only structural verification of one SQLite workspace backup file. */
/** Verify one singleton record table when present; absence is not a failure. */
function verifySingletonRecord(database, table, problems, isValid) {
    const exists = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
    if (!exists) return { present: false, parsed: null };
    const row = database.prepare(`SELECT payload_json FROM ${table} WHERE singleton = 1`).get();
    if (!row) return { present: false, parsed: null };
    let parsed;
    try {
        parsed = JSON.parse(row.payload_json);
    } catch {
        problems.push(`Backup ${table} record is unreadable.`);
        return { present: true, parsed: null };
    }
    if (!isValid(parsed)) problems.push(`Backup ${table} record has an unsupported format.`);
    return { present: true, parsed };
}

async function verifySqliteBackup(filePath, filename) {
    const problems = [];
    let database;
    try {
        database = new DatabaseSync(filePath, { readOnly: true });
        const messages = database
            .prepare('PRAGMA integrity_check')
            .all()
            .map((row) => String(row.integrity_check));
        if (messages.length !== 1 || messages[0] !== 'ok')
            problems.push(`SQLite integrity_check failed: ${messages.join('; ')}`);
        const row = database
            .prepare(
                'SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1',
            )
            .get();
        if (!row) problems.push('Backup contains no workspace snapshot.');
        else {
            if (row.schema_version !== EXPECTED_WORKSPACE_SCHEMA_VERSION)
                problems.push(`Schema version is ${row.schema_version}, expected ${EXPECTED_WORKSPACE_SCHEMA_VERSION}.`);
            if (row.currency !== 'INR') problems.push(`Currency is ${row.currency}, expected INR.`);
            let payload;
            try {
                payload = JSON.parse(row.payload_json);
            } catch {
                payload = null;
            }
            if (!payload || payload.schemaVersion !== EXPECTED_WORKSPACE_SCHEMA_VERSION || !Array.isArray(payload.records)) {
                problems.push(`Workspace payload does not parse as a schema-v${EXPECTED_WORKSPACE_SCHEMA_VERSION} snapshot.`);
            } else {
                // Mission 9 sequence 8: verification is per record, not
                // shape-only. The same validator restore uses runs over
                // every collection, so a corrupted record anywhere
                // fails verification with its location named.
                const { validateBackupPayload } = await import('../../apps/dashboard/backup.js');
                try {
                    validateBackupPayload(payload, 'INR');
                } catch (error) {
                    problems.push(`Workspace payload failed per-record validation: ${error instanceof Error ? error.message : String(error)}`);
                }
                if (contextPackEvidence(payload).exportEnablementCarried) {
                    problems.push('Workspace payload carries contextPackExportEnablement; restore must never enable 15C export, so this backup fails verification.');
                }
                const recordIds = new Set();
                for (const record of payload.records) {
                    if (!record || typeof record.id !== 'string' || !record.id.trim() || recordIds.has(record.id)) {
                        problems.push('Workspace payload financial records do not have unique, non-empty identifiers.');
                        break;
                    }
                    recordIds.add(record.id);
                }
            }
            // The canonical family-wealth and account-links records
            // travel in the same file: a present-but-unreadable record
            // fails verification instead of surfacing at restore time.
            const familyWealth = verifySingletonRecord(database, 'family_wealth_record', problems, (parsed) =>
                parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                && parsed.format === 'pfo-family-wealth-record-v1' && parsed.version === 1
                && Array.isArray(parsed.members) && Array.isArray(parsed.accounts));
            const accountLinks = verifySingletonRecord(database, 'account_links_record', problems, (parsed) =>
                Array.isArray(parsed));
            const { workspaceCollectionCounts } = await import('../dashboard/workspace-database.mjs');
            return {
                filename,
                ok: problems.length === 0,
                problems,
                bytes: (await stat(filePath)).size,
                updatedAt: row.updated_at ?? null,
                schemaVersion: row.schema_version,
                recordCount:
                    payload && Array.isArray(payload.records) ? payload.records.length : null,
                collectionCounts: payload ? workspaceCollectionCounts(payload) : null,
                familyWealthPresent: familyWealth.present,
                familyLiabilityCount: familyWealth.present && Array.isArray(familyWealth.parsed?.liabilities)
                    ? familyWealth.parsed.liabilities.length : null,
                accountLinksPresent: accountLinks.present,
                accountLinkCount: accountLinks.present ? accountLinks.parsed.length : null,
                // Raw stored payload (see PAYLOAD_SHA256_BASIS):
                // unknown fields and stored exportedAt included.
                payloadSha256: payload ? payloadSha256(payload) : null,
                payloadSha256Basis: PAYLOAD_SHA256_BASIS,
                contextPack: payload ? contextPackEvidence(payload) : null,
                restoreDrillRecordPresent: Boolean(payload?.restoreDrillRecord),
            };
        }
    } catch (error) {
        problems.push(
            `Backup could not be opened read-only: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
        try {
            database?.close();
        } catch {
            /* already closed */
        }
    }
    return { filename, ok: false, problems };
}

/**
 * Restore drill for one SQLite backup: copy it into an isolated temp
 * directory, open it as a live WorkspaceDatabase (migrations + full
 * payload validation), and run the integrity check there. The source
 * file and the live database are never touched.
 */
async function drillSqliteBackup(filePath, filename, WorkspaceDatabase) {
    const scratch = await mkdtemp(join(tmpdir(), 'pfo-sqlite-drill-'));
    try {
        const copyPath = join(scratch, filename);
        await copyFile(filePath, copyPath);
        // Judge enablement and the round-trip hash on the RAW
        // stored payload_json of the drilled copy, read before
        // opening it live: getWorkspace() returns the validated
        // payload, which strips contextPackExportEnablement and
        // every other unknown key and regenerates an unusable
        // exportedAt — checking that form could never fail, and
        // hashing it would not compare like with like.
        const rawPayload = readRawWorkspacePayload(copyPath);
        if (!rawPayload)
            return {
                filename,
                ok: false,
                problems: ['Restored workspace contains no readable raw snapshot payload.'],
            };
        const rawContextPack = contextPackEvidence(rawPayload);
        if (rawContextPack.exportEnablementCarried)
            return {
                filename,
                ok: false,
                problems: [
                    'Drill refused: the backup raw payload carries contextPackExportEnablement; restore must never enable 15C export.',
                ],
                payloadSha256: payloadSha256(rawPayload),
                payloadSha256Basis: PAYLOAD_SHA256_BASIS,
                contextPack: rawContextPack,
            };
        const database = new WorkspaceDatabase(copyPath);
        try {
            const integrity = database.checkIntegrity();
            if (!integrity.ok)
                return {
                    filename,
                    ok: false,
                    problems: [
                        `Restored workspace failed its integrity check: ${integrity.messages.join('; ')}`,
                    ],
                };
            const workspace = database.getWorkspace();
            if (!workspace)
                return {
                    filename,
                    ok: false,
                    problems: ['Restored workspace contains no snapshot.'],
                };
            const status = database.getStatus();
            const { workspaceCollectionCounts } = await import('../dashboard/workspace-database.mjs');
            const familyWealth = database.getFamilyWealth();
            const accountLinks = database.getAccountLinks();
            // N9 round-trip evidence: re-backup the drilled copy and
            // reopen that backup in isolation; the RAW payload hash
            // (both sides raw payload_json — unknown fields and
            // stored exportedAt included, no validated-form
            // regeneration) and collection counts must match
            // exactly, and neither raw payload may carry export
            // enablement.
            const beforeHash = payloadSha256(rawPayload);
            const beforeCounts = workspaceCollectionCounts(workspace.payload);
            const rebackup = await database.createOnlineBackup();
            // Raw re-backup payload first, before reopening it live
            // can migrate/rewrite the row.
            const rawRebackupPayload = readRawWorkspacePayload(rebackup.path);
            const reopened = new WorkspaceDatabase(rebackup.path);
            let roundTrip;
            try {
                const reopenedWorkspace = reopened.getWorkspace();
                const afterHash = rawRebackupPayload ? payloadSha256(rawRebackupPayload) : null;
                const afterCounts = reopenedWorkspace ? workspaceCollectionCounts(reopenedWorkspace.payload) : null;
                const rebackupEnablement = rawRebackupPayload
                    ? contextPackEvidence(rawRebackupPayload).exportEnablementCarried
                    : null;
                roundTrip = {
                    payloadSha256: beforeHash,
                    rebackupPayloadSha256: afterHash,
                    payloadSha256Basis: PAYLOAD_SHA256_BASIS,
                    payloadHashMatches: afterHash !== null && afterHash === beforeHash,
                    collectionCountsMatch: JSON.stringify(afterCounts) === JSON.stringify(beforeCounts),
                    drilledCopyExportEnablementCarried: rawContextPack.exportEnablementCarried,
                    rebackupExportEnablementCarried: rebackupEnablement,
                    exportEnablementCarried:
                        rawContextPack.exportEnablementCarried || rebackupEnablement,
                };
            } finally {
                reopened.close();
            }
            if (!roundTrip.payloadHashMatches || !roundTrip.collectionCountsMatch || roundTrip.exportEnablementCarried) {
                return { filename, ok: false, problems: ['Restore round-trip evidence mismatch: re-backup raw payload hash/counts differ or export enablement is carried.'], roundTrip };
            }
            return {
                filename,
                ok: true,
                schemaVersion: status.schemaVersion,
                recordCount: workspace.payload.records.length,
                investmentTransactionCount: workspace.payload.investmentTransactions.length,
                ledgerImportTemplateCount: workspace.payload.ledgerImportTemplates.length,
                ledgerPendingReviewItemCount: workspace.payload.ledgerPendingReviewQueue.length,
                ledgerReconciliationHistoryEntryCount: workspace.payload.ledgerReconciliationHistory.length,
                collectionCounts: workspaceCollectionCounts(workspace.payload),
                familyWealthPresent: Boolean(familyWealth),
                familyLiabilityCount: familyWealth && Array.isArray(familyWealth.record.liabilities)
                    ? familyWealth.record.liabilities.length : null,
                accountLinksPresent: Boolean(accountLinks),
                accountLinkCount: accountLinks ? accountLinks.accountLinks.length : null,
                payloadSha256: beforeHash,
                payloadSha256Basis: PAYLOAD_SHA256_BASIS,
                contextPack: rawContextPack,
                restoreDrillRecordPresent: Boolean(workspace.payload.restoreDrillRecord),
                roundTrip,
            };
        } finally {
            database.close();
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    } catch (error) {
        if (error?.usage === 'help') {
            process.stdout.write(
                'Verify PFO OS backups and run restore drills.\n\nUsage:\n  node scripts/ops/verify-backups.mjs [--database-path <path.sqlite>]\n    [--backups-dir <dir>] [--drill <latest|filename>]\n    [--managed-backups-dir <dir>] [--managed-drill <latest|backupId>]\n    [--json]\n',
            );
            return 0;
        }
        process.stderr.write(`Usage error: ${error?.usage ?? error}\n`);
        return 2;
    }

    const { resolveDatabasePath, WorkspaceDatabase } =
        await import('../dashboard/workspace-database.mjs');
    const databasePath = args.databasePath ? resolve(args.databasePath) : resolveDatabasePath();
    const backupsDir = args.backupsDir ? resolve(args.backupsDir) : databasePath + '.backups';
    const report = { sqlite: [], sideStores: [], managed: [], drills: [], disclosures: [...BACKUP_VERIFICATION_DISCLOSURES] };
    let failed = false;

    const sqliteFiles = await listFiles(backupsDir, SQLITE_BACKUP_PATTERN);
    if (sqliteFiles.length === 0) {
        report.sqlite.push({ ok: false, problems: [`No SQLite backups found in ${backupsDir}.`] });
        failed = true;
    }
    for (const filename of sqliteFiles) {
        let result;
        try {
            result = await verifySqliteBackup(join(backupsDir, filename), filename);
        } catch (error) {
            result = {
                filename,
                ok: false,
                problems: [
                    `Verification failed: ${error instanceof Error ? error.message : String(error)}`,
                ],
            };
        }
        report.sqlite.push(result);
        if (!result.ok) failed = true;
    }
    {
        const { listSideStoreBackups } = await import('../dashboard/side-store-backup.mjs');
        const listed = listSideStoreBackups(backupsDir);
        for (const bundle of listed.backups) {
            report.sideStores.push({
                id: bundle.id,
                kind: bundle.kind,
                createdAt: bundle.createdAt,
                ok: true,
                status: 'verified',
                stores: bundle.stores.map((store) => ({ id: store.id, status: store.status })),
                // Automation pause state travels verbatim inside the
                // durable-automation store; report its bundle status
                // (present/absent/not-configured), never a guessed
                // paused/running verdict when the store is absent.
                durableAutomationStoreStatus: bundle.stores.find((store) => store.id === 'durableAutomation')?.status ?? null,
            });
        }
        for (const invalid of listed.invalid) {
            report.sideStores.push({ id: invalid.id, ok: false, status: 'invalid', problems: [invalid.error] });
            failed = true;
        }
        if (listed.backups.length === 0 && listed.invalid.length === 0) {
            // No bundle yet (legacy directory) is not a failed
            // bundle: status 'no-bundle' distinguishes it from
            // 'invalid' so summaries never read as 0/1 passed
            // beside an overall PASS. ok stays false — coverage
            // is absent, not verified — but the run does not fail.
            report.sideStores.push({
                ok: false,
                status: 'no-bundle',
                problems: [`No side-store bundles found in ${backupsDir}; the five server side stores are not covered until the next online backup creates one.`],
            });
        }
    }
    if (args.drill) {
        const target = args.drill === 'latest' ? sqliteFiles[sqliteFiles.length - 1] : args.drill;
        if (!target || !sqliteFiles.includes(target)) {
            report.drills.push({
                kind: 'sqlite',
                ok: false,
                problems: [`Drill target ${args.drill} was not found among verified backups.`],
            });
            failed = true;
        } else if (!report.sqlite.find((entry) => entry.filename === target)?.ok) {
            // Never drill (and never PASS-drill) a backup that
            // failed verification — e.g. one carrying 15C export
            // enablement, which validated-form opening would
            // silently strip. Same refusal as managed drills.
            const verified = report.sqlite.find((entry) => entry.filename === target);
            report.drills.push({
                kind: 'sqlite',
                filename: target,
                ok: false,
                problems: [
                    `Drill refused: the backup failed verification${verified?.problems?.length ? ` (${verified.problems.join(' ')})` : ''}.`,
                ],
                payloadSha256: verified?.payloadSha256 ?? null,
                payloadSha256Basis: PAYLOAD_SHA256_BASIS,
                contextPack: verified?.contextPack ?? null,
            });
            failed = true;
        } else {
            // A drill that throws is a failed drill in the report
            // (JSON included), never a crashed process with no report.
            let result;
            try {
                result = await drillSqliteBackup(
                    join(backupsDir, target),
                    target,
                    WorkspaceDatabase,
                );
            } catch (error) {
                result = {
                    filename: target,
                    ok: false,
                    problems: [
                        `Restore drill failed: ${error instanceof Error ? error.message : String(error)}`,
                    ],
                };
            }
            report.drills.push({ kind: 'sqlite', ...result });
            if (!result.ok) failed = true;
        }
    }

    if (args.managedBackupsDir) {
        const managedDir = resolve(args.managedBackupsDir);
        const ids = await listDirectories(managedDir, MANAGED_BACKUP_PATTERN);
        if (ids.length === 0) {
            report.managed.push({
                ok: false,
                problems: [`No managed backtesting backups found in ${managedDir}.`],
            });
            failed = true;
        }
        const verified = new Map();
        for (const id of ids) {
            let result;
            try {
                result = await verifyManagedBackup(join(managedDir, id), id);
            } catch (error) {
                result = {
                    id,
                    ok: false,
                    problems: [
                        `Verification failed: ${error instanceof Error ? error.message : String(error)}`,
                    ],
                };
            }
            verified.set(id, result);
            report.managed.push(result);
            if (!result.ok) failed = true;
        }
        if (args.managedDrill) {
            const target = args.managedDrill === 'latest' ? ids[ids.length - 1] : args.managedDrill;
            if (!target || !ids.includes(target)) {
                report.drills.push({
                    kind: 'managed',
                    ok: false,
                    problems: [
                        `Drill target ${args.managedDrill} was not found among managed backups.`,
                    ],
                });
                failed = true;
            } else if (!verified.get(target)?.ok) {
                report.drills.push({
                    kind: 'managed',
                    id: target,
                    ok: false,
                    problems: ['Drill refused: the backup failed manifest verification.'],
                });
                failed = true;
            } else {
                try {
                    const result = await drillManagedBackup(join(managedDir, target), target);
                    report.drills.push({ kind: 'managed', ...result });
                    if (!result.ok) failed = true;
                } catch (error) {
                    report.drills.push({
                        kind: 'managed',
                        id: target,
                        ok: false,
                        problems: [
                            `Restore drill failed: ${error instanceof Error ? error.message : String(error)}`,
                        ],
                    });
                    failed = true;
                }
            }
        }
    } else if (args.managedDrill) {
        process.stderr.write('Usage error: --managed-drill requires --managed-backups-dir.\n');
        return 2;
    }

    if (args.json) {
        process.stdout.write(JSON.stringify({ ok: !failed, ...report }, null, 2) + '\n');
    } else {
        const lines = [];
        for (const result of report.sqlite) {
            lines.push(
                result.ok
                    ? `PASS sqlite ${result.filename} (${result.bytes} bytes, schema v${result.schemaVersion}, updated ${result.updatedAt}, ${result.recordCount} records)`
                    : `FAIL sqlite ${result.filename}: ${result.problems.join(' ')}`,
            );
        }
        for (const result of report.sideStores) {
            lines.push(
                result.ok
                    ? `PASS side-stores ${result.id} (${result.kind}, created ${result.createdAt})`
                    : result.status === 'no-bundle'
                      ? `NOTE side-stores: no bundle yet (not a failed bundle): ${result.problems.join(' ')}`
                      : `FAIL side-stores ${result.id ?? ''}: ${result.problems.join(' ')}`,
            );
        }
        for (const result of report.managed) {
            lines.push(
                result.ok
                    ? `PASS managed ${result.id} (format v${result.formatVersion}, created ${result.createdAt}, ${result.datasetVersions} datasets, ${result.artifacts} artifacts)`
                    : `FAIL managed ${result.id}: ${result.problems.join(' ')}`,
            );
        }
        for (const result of report.drills) {
            if (result.kind === 'sqlite') {
                lines.push(
                    result.ok
                        ? `PASS drill sqlite ${result.filename}: restored in isolation, integrity ok, round-trip raw-payload hash/counts match, schema v${result.schemaVersion}, ${result.recordCount} records, ${result.investmentTransactionCount} investment transactions, ${result.ledgerImportTemplateCount} import templates, ${result.ledgerPendingReviewItemCount} pending-review items, ${result.ledgerReconciliationHistoryEntryCount} reconciliation-history entries`
                        : `FAIL drill sqlite ${result.filename ?? ''}: ${result.problems.join(' ')}`,
                );
            } else {
                lines.push(
                    result.ok
                        ? `PASS drill managed ${result.id}: restored in isolation, integrity ok, ${result.datasetCount} datasets${result.accountIntegrationPresent ? `, account docs: ${result.accountConnectionCount} connections, ${result.accountSyncRunCount} sync runs` : ', no account docs'}`
                        : `FAIL drill managed ${result.id ?? ''}: ${result.problems.join(' ')}`,
                );
            }
        }
        for (const disclosure of report.disclosures) lines.push(`NOTE ${disclosure}`);
        lines.push(
            failed
                ? 'RESULT: FAILED — see failures above.'
                : 'RESULT: OK — every checked backup verifies.',
        );
        process.stdout.write(lines.join('\n') + '\n');
    }
    return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

export { main, parseArgs };
