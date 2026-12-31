import { protectEmptyBundle, protectNewFile } from '../security/private-file.mjs';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
    chmodSync,
    closeSync,
    existsSync,
    fsyncSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';

import { canonicalJson } from './backtesting-run.mjs';

/**
 * Backup/restore symmetry for the five server side stores
 * (AUDIT-01 A01-C06-03): workforce runtime, paper portfolios,
 * investment committee, durable automation and research watchlist.
 * Each is a checksum-sealed JSON file written by atomic rename;
 * none was carried by the portable workspace export or the online
 * SQLite backup, and a workspace restore neither restored nor
 * rolled them back.
 *
 * A side-store bundle is a directory
 * `side-stores-<timestamp>-<uuid>/` in the same backups directory
 * as the online SQLite backups, holding a verbatim copy of every
 * present store file plus `manifest.json`. The manifest records,
 * per store, whether it was present, absent, or not configured on
 * the creating server, with byte length and SHA-256 of the copied
 * file; the manifest itself carries a SHA-256 checksum over its
 * canonical form. Verification re-checks the manifest checksum,
 * the exact file set (no extras, no symlinks, no path escapes),
 * every file digest, and every store's own internal checksum, so
 * tampering with a store file, the manifest, or both is detected
 * before anything is restored.
 *
 * Creation reads each store file (writers replace files by atomic
 * rename, so a read sees a complete old or new version, never a
 * torn one), then re-reads and compares digests: if any store
 * changed during the snapshot the attempt is retried a bounded
 * number of times and then refused, rather than bundling a
 * cross-store tear. This is per-store atomicity with a stability
 * check, not a cross-store transaction — no such transaction
 * exists across five independent files — and the manifest
 * timestamps say when the bundle was taken.
 *
 * Restore is deliberately not a live-server operation: the paper
 * and watchlist stores cache state in memory and would overwrite
 * restored files on their next mutation. Restore runs offline
 * (server stopped, enforced by the CLI's explicit confirmation
 * flag) and:
 * - verifies the bundle whole before touching anything; a tampered
 *   or legacy (manifest-less) bundle restores nothing;
 * - snapshots the current stores into a new pre-restore bundle
 *   first (verbatim, even if a current store is already corrupt,
 *   flagged as such) so the pre-restore state is never destroyed;
 * - stages every restored file beside its target, fsyncs, then
 *   renames each into place, re-checking that the target still
 *   holds the bytes captured before the restore (a concurrent
 *   writer aborts the restore);
 * - on any failure, rolls already-renamed stores back to their
 *   captured original bytes (or removes a file it created where
 *   none existed), so a failed restore leaves the original set;
 * - never deletes a store that was absent or not configured in
 *   the bundle: such stores are preserved and reported, because
 *   absence at backup time is not an instruction to destroy newer
 *   state. The result names restored and preserved stores and
 *   states that a server restart is required before use.
 *
 * Nothing here deletes or rotates bundles; retention stays an
 * operator decision, as with the online SQLite backups.
 */

export const SIDE_STORE_BACKUP_FORMAT = 'PFO-SIDE-STORE-BACKUP';
export const SIDE_STORE_BACKUP_FORMAT_VERSION = 1;
export const SIDE_STORE_BACKUP_ID_PATTERN =
    /^side-stores-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9-]+Z-[0-9a-f-]{36}$/u;
export const MAX_SIDE_STORE_BYTES = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const SNAPSHOT_ATTEMPTS = 3;

export const SIDE_STORE_DEFINITIONS = Object.freeze([
    Object.freeze({ id: 'workforceRuntime', fileName: 'workforce-runtime.json' }),
    Object.freeze({ id: 'paperPortfolios', fileName: 'paper-portfolios.json' }),
    Object.freeze({ id: 'investmentCommittee', fileName: 'investment-committee.json' }),
    Object.freeze({ id: 'durableAutomation', fileName: 'durable-automation.json' }),
    Object.freeze({ id: 'researchWatchlist', fileName: 'research-watchlist.json' }),
]);

export class SideStoreBackupError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SideStoreBackupError';
    }
}

function fail(message) {
    throw new SideStoreBackupError(message);
}

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value, keys, label) {
    const actual = Object.keys(value).sort().join(',');
    const expected = [...keys].sort().join(',');
    if (actual !== expected) {
        fail(`${label} has unexpected fields (${actual}); refusing to trust it.`);
    }
}

/**
 * Verify one store document's own internal checksum. The five
 * stores use three envelope shapes, all SHA-256 over canonical
 * JSON: {version, checksum, state} (workforce, committee,
 * automation), {version, accounts, checksum} (paper) and
 * {version, watchlist, checksum} (research watchlist). Returns
 * true only when the envelope shape, version and checksum all
 * verify; structural validation of the state itself remains each
 * store's own load path, which fails closed on next startup.
 */
export function verifySideStoreDocument(storeId, bytes) {
    let document;
    try {
        document = JSON.parse(bytes.toString('utf8'));
    } catch {
        return false;
    }
    if (!isPlainObject(document) || document.version !== 1
        || typeof document.checksum !== 'string'
        || !/^[0-9a-f]{64}$/u.test(document.checksum)) {
        return false;
    }
    let payload;
    if (storeId === 'paperPortfolios') {
        if (Object.keys(document).sort().join(',') !== 'accounts,checksum,version'
            || !Array.isArray(document.accounts)) return false;
        payload = { version: document.version, accounts: document.accounts };
    } else if (storeId === 'researchWatchlist') {
        if (Object.keys(document).sort().join(',') !== 'checksum,version,watchlist'
            || !isPlainObject(document.watchlist)) return false;
        payload = { version: document.version, watchlist: document.watchlist };
    } else {
        if (Object.keys(document).sort().join(',') !== 'checksum,state,version'
            || !isPlainObject(document.state)) return false;
        payload = document.state;
    }
    const expected = Buffer.from(
        createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex'),
        'utf8',
    );
    const actual = Buffer.from(document.checksum, 'utf8');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function validateStorePaths(storePaths) {
    if (!isPlainObject(storePaths)) {
        fail('Side-store paths must be provided as an object keyed by store id.');
    }
    const seen = new Map();
    for (const definition of SIDE_STORE_DEFINITIONS) {
        const path = storePaths[definition.id] ?? null;
        if (path === null) continue;
        if (typeof path !== 'string' || !isAbsolute(path)) {
            fail(`Side-store path for ${definition.id} must be absolute or null.`);
        }
        if (seen.has(path)) {
            fail(
                `Side stores ${seen.get(path)} and ${definition.id} resolve to the same file; `
                + 'refusing to bundle or restore an ambiguous store set.',
            );
        }
        seen.set(path, definition.id);
    }
    for (const key of Object.keys(storePaths)) {
        if (!SIDE_STORE_DEFINITIONS.some((definition) => definition.id === key)) {
            fail(`Unknown side store '${key}'; refusing to guess its backup semantics.`);
        }
    }
}

function validateBackupDirectory(backupDirectory) {
    if (typeof backupDirectory !== 'string' || !isAbsolute(backupDirectory)) {
        fail('Side-store backup directory must be an absolute path.');
    }
}

/** Read one store file verbatim; null when it does not exist. */
function readStoreFile(definition, path) {
    let stat;
    try {
        stat = lstatSync(path);
    } catch (error) {
        if (error && error.code === 'ENOENT') return null;
        throw error;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
        fail(`Side store ${definition.id} at ${path} is not a regular file; refusing to follow it.`);
    }
    if (stat.size > MAX_SIDE_STORE_BYTES) {
        fail(`Side store ${definition.id} exceeds the ${MAX_SIDE_STORE_BYTES}-byte safety cap; refusing to bundle it.`);
    }
    const bytes = readFileSync(path);
    if (bytes.length > MAX_SIDE_STORE_BYTES) {
        fail(`Side store ${definition.id} exceeds the ${MAX_SIDE_STORE_BYTES}-byte safety cap; refusing to bundle it.`);
    }
    return bytes;
}

function snapshotStores(storePaths, { allowInvalidStores, hooks }) {
    for (let attempt = 1; attempt <= SNAPSHOT_ATTEMPTS; attempt += 1) {
        const snapshot = SIDE_STORE_DEFINITIONS.map((definition) => {
            const path = storePaths[definition.id] ?? null;
            if (path === null) return { definition, status: 'not-configured', bytes: null };
            const bytes = readStoreFile(definition, path);
            if (bytes === null) return { definition, status: 'absent', bytes: null };
            return { definition, status: 'present', bytes, sha256: sha256(bytes) };
        });
        // Test seam: lets a test mutate a store between the first
        // read and the stability re-read, as a concurrent writer
        // would. Production callers pass no hooks.
        hooks?.afterSnapshotRead?.(attempt);
        let stable = true;
        for (const entry of snapshot) {
            const path = storePaths[entry.definition.id] ?? null;
            if (path === null) continue;
            const again = readStoreFile(entry.definition, path);
            const againHash = again === null ? null : sha256(again);
            if ((entry.status === 'present' ? entry.sha256 : null) !== againHash) {
                stable = false;
                break;
            }
        }
        if (!stable) continue;
        for (const entry of snapshot) {
            if (entry.status !== 'present') continue;
            entry.internalChecksumValid = verifySideStoreDocument(entry.definition.id, entry.bytes);
            if (!entry.internalChecksumValid && !allowInvalidStores) {
                fail(
                    `Side store ${entry.definition.id} failed its internal checksum verification; `
                    + 'refusing to bundle corrupt state as a backup. Nothing was written.',
                );
            }
        }
        return snapshot;
    }
    fail(
        'A side store kept changing while the backup snapshot was being taken; '
        + 'refusing to bundle a cross-store tear. Nothing was written; retry when the server is quiet.',
    );
}

// The complete directory is published by one rename. Keep all exclusive
// descriptors open and protect every file before writing the first byte.
function writeStagedBundle(directory, entries) {
    const handles = [];
    const errors = [];
    try {
        for (const entry of entries) {
            handles.push(openSync(join(directory, entry.name), 'wx', 0o600));
        }
        protectEmptyBundle(directory, entries.map(entry => entry.name));
        for (const [index, entry] of entries.entries()) {
            writeFileSync(handles[index], entry.bytes);
            fsyncSync(handles[index]);
        }
    } catch (error) {
        errors.push(error);
    } finally {
        for (const handle of handles) {
            try { closeSync(handle); } catch (error) { errors.push(error); }
        }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, 'Failed to stage bundle files.');
}

function fsyncDirectory(directory) {
    try {
        const handle = openSync(directory, 'r');
        try {
            fsyncSync(handle);
        } finally {
            closeSync(handle);
        }
    } catch {
        /* rename atomicity already achieved; durability is best-effort here */
    }
}

function manifestChecksum(manifestWithoutChecksum) {
    return createHash('sha256')
        .update(canonicalJson(manifestWithoutChecksum), 'utf8')
        .digest('hex');
}

function summarizeBundle(manifest, directory) {
    return {
        id: manifest.id,
        kind: manifest.kind,
        createdAt: manifest.createdAt,
        directory,
        stores: manifest.stores.map((store) => ({
            id: store.id,
            fileName: store.fileName,
            status: store.status,
            ...(store.status === 'present'
                ? { bytes: store.bytes, sha256: store.sha256, internalChecksumValid: store.internalChecksumValid }
                : {}),
        })),
    };
}

/**
 * Create a verified side-store bundle. Never overwrites an
 * existing bundle; a failure leaves no partial bundle behind
 * (the staging directory is removed, and only a complete,
 * fsynced bundle is renamed into place).
 */
export function createSideStoreBackup({
    storePaths,
    backupDirectory,
    kind = 'backup',
    now = () => new Date(),
    allowInvalidStores = false,
    hooks = null,
} = {}) {
    validateStorePaths(storePaths);
    validateBackupDirectory(backupDirectory);
    if (kind !== 'backup' && kind !== 'pre-restore') {
        fail(`Unknown side-store bundle kind '${String(kind)}'.`);
    }
    const snapshot = snapshotStores(storePaths, { allowInvalidStores, hooks });
    const createdAt = now().toISOString();
    const id = `side-stores-${createdAt.replace(/[:.]/gu, '-')}-${randomUUID()}`;
    const manifestWithoutChecksum = {
        format: SIDE_STORE_BACKUP_FORMAT,
        formatVersion: SIDE_STORE_BACKUP_FORMAT_VERSION,
        id,
        kind,
        createdAt,
        stores: snapshot.map((entry) => ({
            id: entry.definition.id,
            fileName: entry.definition.fileName,
            status: entry.status,
            ...(entry.status === 'present'
                ? {
                    bytes: entry.bytes.length,
                    sha256: entry.sha256,
                    internalChecksumValid: entry.internalChecksumValid,
                }
                : {}),
        })),
    };
    const manifest = { ...manifestWithoutChecksum, checksum: manifestChecksum(manifestWithoutChecksum) };

    mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') chmodSync(backupDirectory, 0o700);
    const staging = join(backupDirectory, `.bundle-${randomUUID()}.tmp`);
    const destination = join(backupDirectory, id);
    mkdirSync(staging, { mode: 0o700 });
    try {
        const entries = snapshot.filter(entry => entry.status === 'present')
            .map(entry => ({ name: entry.definition.fileName, bytes: entry.bytes }));
        entries.push({ name: 'manifest.json', bytes: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') });
        writeStagedBundle(staging, entries);
        fsyncDirectory(staging);
        if (existsSync(destination)) {
            fail(`Side-store bundle ${id} already exists; refusing to overwrite it.`);
        }
        renameSync(staging, destination);
        fsyncDirectory(backupDirectory);
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
    // Read back what landed: a bundle that does not verify is
    // reported as a failure, never handed over as a backup.
    const verified = verifySideStoreBackup(destination);
    return summarizeBundle(verified, destination);
}

/**
 * Verify a bundle whole: manifest shape and checksum, exact file
 * set, per-file digests and each store's internal checksum.
 * Throws SideStoreBackupError naming the defect; returns the
 * parsed manifest on success. A directory without a manifest
 * (for example a legacy online-backup directory from before
 * side-store bundles existed) is refused by name, never treated
 * as an empty bundle.
 */
export function verifySideStoreBackup(bundleDirectory) {
    if (typeof bundleDirectory !== 'string' || !isAbsolute(bundleDirectory)) {
        fail('Side-store bundle directory must be an absolute path.');
    }
    let entries;
    try {
        entries = readdirSync(bundleDirectory, { withFileTypes: true });
    } catch (error) {
        if (error && error.code === 'ENOENT') {
            fail(`Side-store bundle ${basename(bundleDirectory)} was not found.`);
        }
        throw error;
    }
    const names = entries.map((entry) => entry.name);
    if (!names.includes('manifest.json')) {
        fail(
            `Directory ${basename(bundleDirectory)} carries no side-store manifest; `
            + 'it is not a side-store bundle (legacy backups predate side-store coverage and cannot restore the five side stores).',
        );
    }
    for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isFile()) {
            fail(`Side-store bundle contains a non-regular entry '${entry.name}'; refusing to trust it.`);
        }
    }
    const manifestPath = join(bundleDirectory, 'manifest.json');
    const manifestStat = lstatSync(manifestPath);
    if (manifestStat.size > MAX_MANIFEST_BYTES) {
        fail('Side-store bundle manifest exceeds the safety cap; refusing to trust it.');
    }
    let manifest;
    try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
        fail('Side-store bundle manifest is not valid JSON; refusing to trust it.');
    }
    if (!isPlainObject(manifest)) fail('Side-store bundle manifest must be a JSON object.');
    exactKeys(
        manifest,
        ['format', 'formatVersion', 'id', 'kind', 'createdAt', 'stores', 'checksum'],
        'Side-store bundle manifest',
    );
    if (manifest.format !== SIDE_STORE_BACKUP_FORMAT) {
        fail('Side-store bundle manifest format is not recognised; refusing to trust it.');
    }
    if (manifest.formatVersion !== SIDE_STORE_BACKUP_FORMAT_VERSION) {
        fail(
            `Side-store bundle format version ${String(manifest.formatVersion)} is not supported by this build `
            + `(expected ${SIDE_STORE_BACKUP_FORMAT_VERSION}); refusing to restore it partially.`,
        );
    }
    if (typeof manifest.id !== 'string' || !SIDE_STORE_BACKUP_ID_PATTERN.test(manifest.id)) {
        fail('Side-store bundle manifest id is malformed; refusing to trust it.');
    }
    if (manifest.kind !== 'backup' && manifest.kind !== 'pre-restore') {
        fail('Side-store bundle manifest kind is not recognised; refusing to trust it.');
    }
    if (typeof manifest.createdAt !== 'string'
        || !Number.isFinite(Date.parse(manifest.createdAt))
        || new Date(manifest.createdAt).toISOString() !== manifest.createdAt) {
        fail('Side-store bundle manifest createdAt is malformed; refusing to trust it.');
    }
    if (typeof manifest.checksum !== 'string' || !/^[0-9a-f]{64}$/u.test(manifest.checksum)) {
        fail('Side-store bundle manifest checksum is malformed; refusing to trust it.');
    }
    const { checksum, ...manifestWithoutChecksum } = manifest;
    const expectedChecksum = Buffer.from(manifestChecksum(manifestWithoutChecksum), 'utf8');
    const actualChecksum = Buffer.from(checksum, 'utf8');
    if (expectedChecksum.length !== actualChecksum.length
        || !timingSafeEqual(expectedChecksum, actualChecksum)) {
        fail('Side-store bundle manifest checksum mismatch: the manifest was modified or corrupted. Nothing was restored.');
    }
    if (!Array.isArray(manifest.stores) || manifest.stores.length !== SIDE_STORE_DEFINITIONS.length) {
        fail('Side-store bundle manifest must list exactly the five side stores; refusing to trust it.');
    }
    const expectedFiles = new Set(['manifest.json']);
    for (const [index, definition] of SIDE_STORE_DEFINITIONS.entries()) {
        const store = manifest.stores[index];
        if (!isPlainObject(store) || store.id !== definition.id || store.fileName !== definition.fileName) {
            fail(`Side-store bundle manifest store entry ${index} does not name ${definition.id}; refusing to trust it.`);
        }
        if (store.status === 'present') {
            exactKeys(store, ['id', 'fileName', 'status', 'bytes', 'sha256', 'internalChecksumValid'], `Manifest entry for ${definition.id}`);
            if (!Number.isSafeInteger(store.bytes) || store.bytes < 0 || store.bytes > MAX_SIDE_STORE_BYTES
                || typeof store.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(store.sha256)
                || typeof store.internalChecksumValid !== 'boolean') {
                fail(`Manifest entry for ${definition.id} is malformed; refusing to trust it.`);
            }
            expectedFiles.add(definition.fileName);
            const filePath = join(bundleDirectory, definition.fileName);
            const stat = lstatSync(filePath);
            if (stat.size !== store.bytes) {
                fail(`Side-store bundle file ${definition.fileName} has ${stat.size} bytes, manifest says ${store.bytes}; refusing to trust it.`);
            }
            const bytes = readFileSync(filePath);
            if (sha256(bytes) !== store.sha256) {
                fail(`Side-store bundle file ${definition.fileName} digest mismatch: the file was modified or corrupted. Nothing was restored.`);
            }
            const internalValid = verifySideStoreDocument(definition.id, bytes);
            if (internalValid !== store.internalChecksumValid) {
                fail(`Side-store bundle file ${definition.fileName} internal checksum state does not match its manifest; refusing to trust it.`);
            }
        } else if (store.status === 'absent' || store.status === 'not-configured') {
            exactKeys(store, ['id', 'fileName', 'status'], `Manifest entry for ${definition.id}`);
        } else {
            fail(`Manifest entry for ${definition.id} has unknown status '${String(store.status)}'; refusing to trust it.`);
        }
    }
    const unexpected = names.filter((name) => !expectedFiles.has(name));
    const missing = [...expectedFiles].filter((name) => !names.includes(name));
    if (unexpected.length > 0 || missing.length > 0) {
        fail(
            `Side-store bundle file set does not match its manifest `
            + `(unexpected: ${unexpected.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}); refusing to trust it.`,
        );
    }
    return manifest;
}

/**
 * List bundles in a backups directory. Verified bundles are
 * restore candidates; bundles that fail verification are named
 * with their defect instead of silently omitted, so a tampered
 * bundle is visible to the operator.
 */
export function listSideStoreBackups(backupDirectory) {
    validateBackupDirectory(backupDirectory);
    let entries;
    try {
        entries = readdirSync(backupDirectory, { withFileTypes: true });
    } catch (error) {
        if (error && error.code === 'ENOENT') return { backups: [], invalid: [] };
        throw error;
    }
    const backups = [];
    const invalid = [];
    for (const entry of entries) {
        if (!SIDE_STORE_BACKUP_ID_PATTERN.test(entry.name)) continue;
        const directory = join(backupDirectory, entry.name);
        if (!entry.isDirectory() || entry.isSymbolicLink()) {
            invalid.push({ id: entry.name, error: 'Bundle entry is not a regular directory.' });
            continue;
        }
        try {
            backups.push(summarizeBundle(verifySideStoreBackup(directory), directory));
        } catch (error) {
            invalid.push({
                id: entry.name,
                error: error instanceof Error ? error.message : 'Bundle verification failed.',
            });
        }
    }
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    invalid.sort((a, b) => a.id.localeCompare(b.id));
    return { backups, invalid };
}

function stageBesideTarget(targetPath, bytes) {
    const directory = dirname(targetPath);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `.${basename(targetPath)}.restore-${randomUUID()}.tmp`);
    const handle = openSync(temporary, 'wx', 0o600);
    try {
        protectNewFile(temporary);
        writeFileSync(handle, bytes);
        fsyncSync(handle);
    } finally {
        closeSync(handle);
    }
    return temporary;
}

function currentTargetHash(definition, path) {
    const bytes = readStoreFile(definition, path);
    return bytes === null ? null : sha256(bytes);
}

/**
 * Restore a verified bundle over the configured store paths.
 * Offline only (see module header): callers must ensure the
 * server is stopped, because in-memory store caches would
 * otherwise overwrite the restored files.
 */
export function restoreSideStoreBackup({
    bundleDirectory,
    storePaths,
    backupDirectory,
    now = () => new Date(),
    hooks = null,
} = {}) {
    validateStorePaths(storePaths);
    validateBackupDirectory(backupDirectory);
    const manifest = verifySideStoreBackup(bundleDirectory);
    const toRestore = [];
    const preserved = [];
    for (const store of manifest.stores) {
        const definition = SIDE_STORE_DEFINITIONS.find((entry) => entry.id === store.id);
        if (store.status !== 'present') {
            preserved.push({ id: store.id, reason: `bundle records it as ${store.status}; current state preserved, never deleted` });
            continue;
        }
        if (store.internalChecksumValid !== true) {
            fail(
                `Side-store bundle records ${store.id} as internally corrupt (a pre-restore forensic copy); `
                + 'refusing to restore corrupt state. Nothing was changed.',
            );
        }
        const targetPath = storePaths[store.id] ?? null;
        if (targetPath === null) {
            fail(
                `Side-store bundle carries ${store.id} but no target path is configured for it on this machine; `
                + 'refusing a partial restore. Nothing was changed.',
            );
        }
        const bytes = readFileSync(join(bundleDirectory, store.fileName));
        if (sha256(bytes) !== store.sha256) {
            fail('Bundle changed after verification. Nothing was restored.');
        }
        toRestore.push({
            definition,
            targetPath,
            bytes,
            sha256: store.sha256,
        });
    }

    // Capture originals first: they are the rollback authority.
    for (const entry of toRestore) {
        entry.originalBytes = readStoreFile(entry.definition, entry.targetPath);
        entry.originalHash = entry.originalBytes === null ? null : sha256(entry.originalBytes);
    }
    // Preserve the pre-restore set as its own bundle before any
    // target changes, verbatim even if a current store is corrupt.
    const preRestore = createSideStoreBackup({
        storePaths,
        backupDirectory,
        kind: 'pre-restore',
        now,
        allowInvalidStores: true,
    });
    for (const entry of toRestore) {
        if (currentTargetHash(entry.definition, entry.targetPath) !== entry.originalHash) {
            fail(
                `Side store ${entry.definition.id} changed while the restore was being prepared; `
                + `nothing was restored. The pre-restore snapshot is ${preRestore.id}.`,
            );
        }
    }

    const staged = [];
    const renamed = [];
    try {
        for (const entry of toRestore) {
            entry.stagedPath = stageBesideTarget(entry.targetPath, entry.bytes);
            staged.push(entry);
        }
        for (const [index, entry] of toRestore.entries()) {
            // Test seam: simulate a failure (or a concurrent write)
            // part-way through the rename sequence.
            hooks?.beforeRename?.(entry.definition.id, index);
            if (currentTargetHash(entry.definition, entry.targetPath) !== entry.originalHash) {
                fail(`Side store ${entry.definition.id} changed during restore; aborting and rolling back.`);
            }
            renameSync(entry.stagedPath, entry.targetPath);
            entry.stagedPath = null;
            renamed.push(entry);
            fsyncDirectory(dirname(entry.targetPath));
        }
        for (const entry of toRestore) {
            if (currentTargetHash(entry.definition, entry.targetPath) !== entry.sha256) {
                fail(`Restored side store ${entry.definition.id} does not match the bundle digest; rolling back.`);
            }
        }
    } catch (error) {
        const rollbackFailures = [];
        for (const entry of [...renamed].reverse()) {
            try {
                // Another writer may have committed after our rename. Never
                // replace or delete bytes we cannot identify as our own.
                if (currentTargetHash(entry.definition, entry.targetPath) !== entry.sha256) {
                    fail('Concurrent change after publication. Preserve this store for manual reconciliation.');
                }
                if (entry.originalBytes === null) {
                    rmSync(entry.targetPath, { force: true });
                } else {
                    const rollbackPath = stageBesideTarget(entry.targetPath, entry.originalBytes);
                    try {
                        renameSync(rollbackPath, entry.targetPath);
                    } finally {
                        rmSync(rollbackPath, { force: true });
                    }
                }
                fsyncDirectory(dirname(entry.targetPath));
            } catch (rollbackError) {
                rollbackFailures.push(
                    `${entry.definition.id}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
                );
            }
        }
        if (rollbackFailures.length > 0) {
            fail(
                `Side-store restore failed (${error instanceof Error ? error.message : String(error)}) and rollback `
                + `also failed for ${rollbackFailures.join('; ')}. The pre-restore snapshot ${preRestore.id} `
                + 'holds the original stores. Keep the server stopped and reconcile newer changes before recovery.',
            );
        }
        throw error;
    } finally {
        for (const entry of staged) {
            if (entry.stagedPath) rmSync(entry.stagedPath, { force: true });
        }
    }

    return {
        bundleId: manifest.id,
        restored: toRestore.map((entry) => entry.definition.id),
        preserved,
        preRestoreBackupId: preRestore.id,
        restartRequired: true,
        note: 'Side stores were restored on disk. Start (or restart) the server before use so in-memory store caches load the restored state.',
    };
}
