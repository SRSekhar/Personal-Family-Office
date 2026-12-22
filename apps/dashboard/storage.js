export function persistJson(storage, key, value) {
    try {
        storage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

export function readJsonArray(storage, key, isValidItem) {
    try {
        const serialized = storage.getItem(key);
        if (serialized === null) return { ok: true, records: [] };

        const parsed = JSON.parse(serialized);
        if (!Array.isArray(parsed) || !parsed.every(isValidItem)) {
            return { ok: false, records: [] };
        }

        return { ok: true, records: parsed };
    } catch {
        return { ok: false, records: [] };
    }
}

/**
 * Durable marker for a confirmed workspace restore that has not yet
 * landed in the browser mirrors. It is written before the server
 * restore (and before any mirror write) and cleared only after the
 * browser phase completes, so a tab close, crash or mirror failure
 * between the server commit and the browser writes leaves explicit,
 * reload- and cross-tab-visible evidence that browser and server may
 * diverge. While the marker exists, database saves (automatic and
 * manual, except an explicitly confirmed save-over) must pause:
 * the browser mirrors may still hold the pre-restore workspace while
 * the server holds the restored one, and a save in that state would
 * silently overwrite the restored server workspace. The marker
 * carries no financial data — only the restore phase and timestamps.
 */
export const RESTORE_IN_PROGRESS_STORAGE_KEY = 'pfo-os.restore-in-progress.v1';

const RESTORE_MARKER_PHASES = ['prepared', 'server-restored', 'unknown', 'browser-failed', 'rollback-incomplete'];

export function writeRestoreMarker(storage, marker) {
    try {
        storage.setItem(RESTORE_IN_PROGRESS_STORAGE_KEY, JSON.stringify({
            version: 1,
            phase: RESTORE_MARKER_PHASES.includes(marker?.phase) ? marker.phase : 'prepared',
            startedAt: typeof marker?.startedAt === 'string' ? marker.startedAt : new Date().toISOString(),
            serverUpdatedAt: typeof marker?.serverUpdatedAt === 'string' ? marker.serverUpdatedAt : null,
        }));
        return readRestoreMarker(storage) !== null;
    } catch {
        return false;
    }
}

/**
 * The current restore marker, or null when no restore is outstanding.
 * A present-but-unreadable or malformed marker fails closed as an
 * 'unknown' marker: it still blocks saves until the operator
 * explicitly recovers, because it may be the only evidence of a
 * diverged restore.
 */
export function readRestoreMarker(storage) {
    let raw;
    try {
        raw = storage.getItem(RESTORE_IN_PROGRESS_STORAGE_KEY);
    } catch {
        return { version: 1, phase: 'unknown', startedAt: null, serverUpdatedAt: null };
    }
    if (raw === null) return null;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1
            || !RESTORE_MARKER_PHASES.includes(parsed.phase)) {
            return { version: 1, phase: 'unknown', startedAt: null, serverUpdatedAt: null };
        }
        return {
            version: 1,
            phase: parsed.phase,
            startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
            serverUpdatedAt: typeof parsed.serverUpdatedAt === 'string' ? parsed.serverUpdatedAt : null,
        };
    } catch {
        return { version: 1, phase: 'unknown', startedAt: null, serverUpdatedAt: null };
    }
}

export function clearRestoreMarker(storage) {
    try {
        storage.removeItem(RESTORE_IN_PROGRESS_STORAGE_KEY);
        return storage.getItem(RESTORE_IN_PROGRESS_STORAGE_KEY) === null;
    } catch {
        return false;
    }
}

/**
 * Roll browser mirrors back to a snapshot of [key, serializedValue]
 * pairs (null means the key was absent). Every key is attempted on
 * every pass and verified by read-back: a single forward pass can
 * fail transiently on quota while later keys still hold large
 * restored values, then succeed once those keys have been rolled
 * back to their smaller previous values. Returns the keys that
 * could not be verified restored after all passes, so the caller
 * can fail closed instead of assuming the rollback landed.
 */
export function restoreStorageSnapshot(storage, entries, maxPasses = 3) {
    let pending = [...entries];
    for (let pass = 0; pass < maxPasses && pending.length > 0; pass += 1) {
        const stillPending = [];
        for (const [key, serializedValue] of pending) {
            try {
                if (serializedValue === null) storage.removeItem(key);
                else storage.setItem(key, serializedValue);
            } catch {
                // Verified by read-back below; a failed write may
                // still have left the previous value in place.
            }
            let verified;
            try {
                verified = storage.getItem(key) === serializedValue;
            } catch {
                verified = false;
            }
            if (!verified) stillPending.push([key, serializedValue]);
        }
        if (stillPending.length === pending.length && pass > 0) {
            pending = stillPending;
            break;
        }
        pending = stillPending;
    }
    return { ok: pending.length === 0, failedKeys: pending.map(([key]) => key) };
}
