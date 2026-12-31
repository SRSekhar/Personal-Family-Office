import { hostname } from 'node:os';
import process from 'node:process';
import { protectEmptyBundle, protectNewFile } from '../security/private-file.mjs';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import {
    mkdirSync, linkSync, rmdirSync, fstatSync, lstatSync, unlinkSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
    fsyncSync,
    closeSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

import { canonicalJson } from './backtesting-run.mjs';

/**
 * Durable paper-portfolio state (Mission R closure, P1).
 *
 * Paper state is persisted event-sourced, not as a snapshot of
 * derived figures: the file records each account's original create
 * request (datasets referenced by id/version only) plus the ordered
 * action log (orders — including risk-refused attempts, so the
 * audit event replays — cancellations, advances, pause/resume/
 * kill-switch/reset and strategy-signal evaluations). On restart
 * the store rebuilds every account through the same validators and
 * the real `PaperPortfolio`, replaying actions in order, so cash,
 * positions, fills, risk state and event history are recomputed by
 * the deterministic simulator rather than trusted from disk.
 *
 * Fail-closed: the file carries a SHA-256 checksum over its
 * canonical payload; a checksum mismatch, unknown version/action,
 * missing dataset or an action that no longer replays as recorded
 * refuses startup instead of silently dropping or repairing an
 * account. Writes are atomic (temp file, fsync, rename, mode
 * 0600) and size-capped. Nothing here is a broker connection or a
 * household-ledger record: paper accounts only.
 */

export const PAPER_PORTFOLIO_STATE_VERSION = 1;
export const MAX_PAPER_PORTFOLIO_STATE_BYTES = 32 * 1024 * 1024;

function fail(message) {
    const error = new Error(message);
    error.statusCode = 500;
    throw error;
}

function checksum(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

/**
 * Serialise `{ accounts: [{ createRequest, actions }] }` with a
 * checksum. Pure; throws when the payload exceeds the size cap.
 */
export function serializePaperPortfolioState(state) {
    const payload = { version: PAPER_PORTFOLIO_STATE_VERSION, accounts: state.accounts };
    const document = { ...payload, checksum: checksum(payload) };
    const serialized = JSON.stringify(document);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PAPER_PORTFOLIO_STATE_BYTES) {
        fail(
            `Paper portfolio state exceeds the ${MAX_PAPER_PORTFOLIO_STATE_BYTES}-byte safety cap; refusing to persist a truncated state.`,
        );
    }
    return serialized;
}

/** Parse and verify a persisted state document. Throws fail-closed. */
export function parsePaperPortfolioState(serialized) {
    if (typeof serialized !== 'string' || serialized.trim() === '') {
        fail(
            'Paper portfolio state file is empty; refusing to start with silently discarded paper accounts.',
        );
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PAPER_PORTFOLIO_STATE_BYTES) {
        fail('Paper portfolio state file exceeds the safety cap; refusing to load it.');
    }
    let document;
    try {
        document = JSON.parse(serialized);
    } catch {
        fail(
            'Paper portfolio state file is not valid JSON; refusing to start rather than discarding paper accounts.',
        );
    }
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
        fail('Paper portfolio state file must contain a JSON object.');
    }
    const keys = Object.keys(document).sort().join(',');
    if (keys !== 'accounts,checksum,version') {
        fail(`Paper portfolio state file has unexpected fields (${keys}); refusing to load it.`);
    }
    if (document.version !== PAPER_PORTFOLIO_STATE_VERSION) {
        fail(
            `Paper portfolio state version ${String(document.version)} is not supported (expected ${PAPER_PORTFOLIO_STATE_VERSION}); refusing to load it.`,
        );
    }
    if (!Array.isArray(document.accounts)) {
        fail('Paper portfolio state accounts must be an array.');
    }
    const payload = { version: document.version, accounts: document.accounts };
    if (document.checksum !== checksum(payload)) {
        fail(
            'Paper portfolio state checksum mismatch: the file was modified or corrupted. Refusing to start rather than serving tampered paper state; restore the file from backup or remove it explicitly to start with no paper accounts.',
        );
    }
    const seen = new Set();
    for (const account of document.accounts) {
        if (!account || typeof account !== 'object' || Array.isArray(account)) {
            fail('Each persisted paper account must be an object.');
        }
        const accountKeys = Object.keys(account).sort().join(',');
        if (accountKeys !== 'actions,createRequest') {
            fail(`Persisted paper account has unexpected fields (${accountKeys}).`);
        }
        const id = account.createRequest?.paperAccountId;
        if (typeof id !== 'string' || id.trim() === '') {
            fail(
                'Persisted paper account createRequest.paperAccountId must be a non-empty string.',
            );
        }
        if (seen.has(id)) {
            fail(`Persisted paper state contains duplicate account id '${id}'.`);
        }
        seen.add(id);
        if (!Array.isArray(account.actions)) {
            fail(`Persisted paper account '${id}' actions must be an array.`);
        }
    }
    return payload;
}

function requireNoRecovery(lockPath) {
    try {
        lstatSync(lockPath + '.recovery');
    } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    throw new Error('Paper recovery guard present. Verify offline recovery before writing.');
}

function verifyOwner(path, fd, expected) {
    const held = fstatSync(fd, { bigint: true });
    const current = lstatSync(path, { bigint: true });
    if (!current.isFile() || held.dev !== current.dev || held.ino !== current.ino ||
        (expected !== undefined && readFileSync(path, 'utf8') !== expected)) {
        throw new Error('Paper lock ownership changed. Refusing cleanup or publication.');
    }
}

function releaseOwned(path, fd, expected) {
    try {
        verifyOwner(path, fd, expected);
        unlinkSync(path);
    } finally {
        closeSync(fd);
    }
}

// The parent must be private and trusted, as for SQLite backups. Protect
// both empty files together before writing metadata or portfolio bytes.
// linkSync claims the normal lock name atomically without replacing it.
function withPrivatePair(filePath, lockPath, publish) {
    const directory = join(dirname(filePath), '.bundle-' + randomUUID() + '.tmp');
    const marker = join(directory, 'owner.tmp');
    const temporary = join(directory, 'state.tmp');
    mkdirSync(directory, { mode: 0o700 });
    let lock;
    let handle;
    try {
        lock = openSync(marker, 'wx', 0o600);
        handle = openSync(temporary, 'wx', 0o600);
        protectEmptyBundle(directory, ['owner.tmp', 'state.tmp']);
        verifyOwner(marker, lock);
        verifyOwner(temporary, handle);
        linkSync(marker, lockPath);
        // publish owns release of the acquired lock, including on failure.
        const acquired = lock;
        lock = undefined;
        publish(acquired, temporary, () => {
            const owned = handle;
            handle = undefined;
            return owned;
        });
    } finally {
        if (lock !== undefined) closeSync(lock);
        if (handle !== undefined) closeSync(handle);
        rmSync(marker, { force: true });
        rmSync(temporary, { force: true });
        rmdirSync(directory);
    }
}

/**
 * File-backed persister for `createPaperPortfolioStore`'s
 * `persist(state)` hook. Synchronous atomic write; any failure
 * throws so the store can poison further mutations rather than
 * diverge from disk.
 */
export function createPaperPortfolioStateFile(filePath) {
    if (typeof filePath !== 'string' || !isAbsolute(filePath)) {
        throw new Error('Paper portfolio state path must be an absolute path.');
    }
    const fingerprint = () => {
        try {
            return createHash('sha256').update(readFileSync(filePath)).digest('hex');
        } catch (error) {
            if (error && error.code === 'ENOENT') return null;
            throw error;
        }
    };
    // Each in-memory store must retain the version it loaded. Refreshing this
    // token on a later read could bless a stale in-memory state.
    let expected = fingerprint();
    return {
        filePath,
        /** Returns the verified persisted state, or null when no file exists yet. */
        load() {
            let serialized;
            try {
                serialized = readFileSync(filePath, 'utf8');
            } catch (error) {
                if (error && error.code === 'ENOENT') {
                    if (expected !== null) {
                        throw new Error('Paper portfolio state changed; restart and reload before continuing.', { cause: error });
                    }
                    return null;
                }
                throw error;
            }
            const parsed = parsePaperPortfolioState(serialized);
            if (createHash('sha256').update(serialized).digest('hex') !== expected) {
                throw new Error('Paper portfolio state changed; restart and reload before continuing.');
            }
            return parsed;
        },
        persist(state) {
            const serialized = serializePaperPortfolioState(state);
            mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
            const lockPath = `${filePath}.lock`;
            function publish(lock, temporary, takeHandle) {
                let metadata;
                try {
                    requireNoRecovery(lockPath);
                    verifyOwner(lockPath, lock);
                    metadata = JSON.stringify({ host: hostname(), pid: process.pid,
                        acquired: new Date().toISOString(), token: randomUUID() });
                    writeFileSync(lock, metadata);
                    fsyncSync(lock);
                    if (fingerprint() !== expected) {
                        throw new Error('Paper portfolio state changed; restart and reload before continuing.');
                    }
                    const handle = takeHandle();
                    try {
                        writeFileSync(handle, serialized, 'utf8');
                        fsyncSync(handle);
                    } finally {
                        closeSync(handle);
                    }
                    requireNoRecovery(lockPath);
                    verifyOwner(lockPath, lock, metadata);
                    if (fingerprint() !== expected) throw new Error('Paper state changed during publication.');
                    renameSync(temporary, filePath);
                    expected = createHash('sha256').update(serialized).digest('hex');
                } finally {
                    releaseOwned(lockPath, lock, metadata);
                }
            }
            if (process.platform === 'win32') {
                withPrivatePair(filePath, lockPath, publish);
            } else {
                const temporary = `${filePath}.${randomUUID()}.tmp`;
                try {
                    publish(openSync(lockPath, 'wx', 0o600), temporary, () => openSync(temporary, 'wx', 0o600));
                } finally {
                    rmSync(temporary, { force: true });
                }
            }
        },
    };
}

// Offline only. A second recovery cannot race the owner check and unlink.
// A normal writer cannot acquire the original lock until the last step.
export function recoverPaperLock(path, token) {
    if (!isAbsolute(path)) throw new Error('Absolute state path required.');
    const lock = path + '.lock';
    const guard = lock + '.recovery';
    const guardFd = openSync(guard, 'wx', 0o600);
    let held;
    let guardMetadata;
    try {
        protectNewFile(guard);
        guardMetadata = JSON.stringify({ host: hostname(), pid: process.pid, token: randomUUID() });
        writeFileSync(guardFd, guardMetadata);
        fsyncSync(guardFd);
        verifyOwner(guard, guardFd, guardMetadata);
        held = openSync(lock, 'r');
        const original = readFileSync(held, 'utf8');
        const owner = JSON.parse(original);
        if (!token || owner.token !== token || owner.host !== hostname() ||
            !Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error('Unverified lock owner.');
        try {
            process.kill(owner.pid, 0);
            throw new Error('Lock owner is still alive.');
        } catch (error) {
            if (error.code !== 'ESRCH') throw error;
        }
        const bytes = readFileSync(path);
        parsePaperPortfolioState(bytes.toString('utf8'));
        const archive = path + '.recovered-' + randomUUID();
        const fd = openSync(archive, 'wx', 0o600);
        try {
            protectNewFile(archive);
            writeFileSync(fd, bytes);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        if (!readFileSync(archive).equals(bytes) || !readFileSync(path).equals(bytes) ||
            readFileSync(lock, 'utf8') !== original) throw new Error('Recovery inputs changed.');
        verifyOwner(guard, guardFd, guardMetadata);
        verifyOwner(lock, held, original);
        unlinkSync(lock);
        return archive;
    } finally {
        try {
            if (held !== undefined) closeSync(held);
        } finally {
            releaseOwned(guard, guardFd, guardMetadata);
        }
    }
}
