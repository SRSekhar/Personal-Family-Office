/**
 * Cross-tab whole-collection divergence guard (Wave N1).
 *
 * Most dashboard collections are saved whole: a workspace loads (or
 * renders) a collection, derives the next value from that in-memory
 * copy, and rewrites the entire stored value. The `storage` event
 * from another tab does not reload those in-memory copies, so a
 * save could silently overwrite a write made in another tab at any
 * point since this tab last synced — not only while a confirmation
 * dialog was open (the Wave M1 baselines covered only that window;
 * its residual was divergence predating the confirmation, including
 * append-imports built from in-memory entries).
 *
 * The guard closes that shape fail-closed. Each owning workspace
 * holds its own guard instance (baselines are per owner, never
 * global per key: one workspace re-reading a key must not mask
 * another workspace's stale copy of the same key). The owner
 * records a baseline — the exact raw stored string — whenever it
 * syncs its in-memory state from storage (load, render, or a fresh
 * read that the next value is derived from) and after its own
 * writes. Before a whole-collection write, the guard compares the
 * current stored raw string with the baseline: a mismatch means
 * the stored collection changed since this owner last synced and
 * the write is refused with reload guidance, never silently
 * applied over the other tab's data. An own write updates the
 * baseline, so consecutive saves in this tab proceed normally.
 *
 * Semantics by path shape:
 *  - Stateful owners (cash-flow entries/budgets, financial
 *    records, saved goals, obligations, render-closure deletes):
 *    baseline at load/render, assert at save. Divergence at any
 *    point since load refuses.
 *  - Fresh-read owners (handler re-reads storage, then writes):
 *    baseline at that read, assert at write. Divergence predating
 *    the read is incorporated into the next value, so it is not
 *    clobbered and must not refuse; divergence after the read
 *    (an async confirmation or fetch gap) refuses.
 *  - Deliberate whole-workspace restore: the preview captures a
 *    baseline snapshot of every key it will replace and refuses
 *    if any changed while confirming; only then does it sync
 *    baselines to the confirmed current state before writing.
 *  - Server-canonical mirrors (ledger import / statement
 *    reconciliation / correction proposals) hydrate from the
 *    server under its optimistic-concurrency token
 *    (`pfo:database-updated` / expectedUpdatedAt); that token
 *    semantics is unchanged and the mirror write is a sync from
 *    the canonical copy, not a whole-collection save of local
 *    state.
 *
 * A key with no baseline yet (this owner never synced it in this
 * tab) captures the current raw string at first assert: there is
 * no stale in-memory copy to protect, and refusing would break
 * first writes. Owners must therefore note baselines at load —
 * the wiring in each workspace does — for the guard to bite.
 */
export class CrossTabDivergenceError extends Error {
    constructor(label, key) {
        super(label + ' changed in another tab since this tab last loaded it, so nothing was saved. '
            + 'Reload the dashboard to see the current data, then try again if still intended.');
        this.name = 'CrossTabDivergenceError';
        this.key = key;
        this.label = label;
    }
}

/**
 * Record-level stale-form guard (Wave O2), the Wave N1 residual.
 *
 * The whole-collection guard above cannot see one shape: an edit
 * form populated from a record, then saved after that record
 * changed elsewhere. Fresh-read owners re-read (and re-baseline)
 * at save time and apply the stale form fields onto the fresh
 * collection, so the collection guard passes while the other
 * tab's edit to that record is silently overwritten. Stateful
 * owners have the same hole whenever a re-sync (restore reload,
 * workspace switch, a same-tab workspace update, a preview read)
 * re-baselines the collection while the form stays open.
 *
 * The record guard closes it fail-closed, per record: capture a
 * canonical baseline of the exact record when the form is
 * populated (or the row action is rendered), and assert at save
 * that the currently stored record is still identical. A changed
 * or vanished record refuses with reload guidance, storage
 * untouched; an unrelated record changing does not block a
 * fresh-read save. Append-only and immutable-version forms need
 * no baseline: they never overwrite the record they were
 * populated from, and their history is preserved either way
 * (investment ledger/cash/corporate-action appends, instrument
 * and exposure classifications, drawdown calendars/snapshots —
 * the calendar validator additionally refuses a double
 * supersede). Allocation/concentration/exposure policy forms
 * are the exception (Wave P2): they are populated from the
 * latest version and saving appends the next, so a version
 * saved elsewhere since populate would be silently superseded
 * by stale fields; those forms capture the latest record at
 * populate time and assert it is still latest at save.
 * Accepted residuals, by the same reasoning: intentional upserts
 * whose form is not populated from the record it replaces
 * (planning linked allocation by source id, budget add-replace
 * under the stateful collection guard), transitions a domain
 * state machine already refuses from fresh state (finding-
 * evidence discrepancy select/withdraw, settlement linking),
 * and server-token workspaces (family setup, ledger import,
 * correction proposals, Lab compare-and-swap).
 */
export class StaleRecordFormError extends Error {
    constructor(label) {
        super(label + ' changed since you opened it for editing (in another tab or workspace), '
            + 'so nothing was saved. Reload the dashboard to see the current record, '
            + 'then edit it again if still intended.');
        this.name = 'StaleRecordFormError';
        this.label = label;
    }
}

// Canonical JSON: object keys sorted recursively, undefined object
// values dropped (JSON semantics), so a record read back through a
// validator that rebuilds objects in a different key order still
// compares equal to the baseline captured from the same record.
function canonicalRecordJson(value) {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value) ?? 'null';
    }
    if (Array.isArray(value)) {
        return '[' + value.map((item) => canonicalRecordJson(item)).join(',') + ']';
    }
    const entries = Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonicalRecordJson(value[key]));
    return '{' + entries.join(',') + '}';
}

/**
 * Baseline for one record about to be edited, or null when the
 * form creates a new record (nothing to overwrite, never refuses).
 */
export function captureRecordFormBaseline(record) {
    return record === null || record === undefined ? null : canonicalRecordJson(record);
}

/**
 * Refuse (throw StaleRecordFormError) when the currently stored
 * record no longer matches the form-open baseline, including when
 * it has vanished or storage could not be verified (undefined).
 */
export function assertRecordFormUnchanged(baseline, currentRecord, label) {
    if (baseline === null || baseline === undefined) return;
    if (currentRecord === null || currentRecord === undefined
        || canonicalRecordJson(currentRecord) !== baseline) {
        throw new StaleRecordFormError(label);
    }
}

/**
 * Find one record in a stored JSON-array collection WITHOUT noting
 * a collection-guard baseline: stateful owners asserting a form
 * baseline must not re-sync (and thereby mask) the whole-
 * collection divergence the Wave N1 guard exists to catch.
 * Returns the record, null when absent, or undefined when storage
 * is unreadable or not a JSON array (assert then fails closed).
 */
export function findStoredCollectionRecord(storage, key, match) {
    let parsed;
    try {
        const raw = storage.getItem(key);
        if (raw === null) return null;
        parsed = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (!Array.isArray(parsed)) return undefined;
    return parsed.find(match) ?? null;
}

export function createCollectionGuard(storageOrResolver) {
    const baselines = new Map();
    const storage = () => (typeof storageOrResolver === 'function'
        ? storageOrResolver() : storageOrResolver);
    const guard = {
        /** Record the raw string this owner's state was synced from. */
        note(key, raw) {
            baselines.set(key, raw === undefined ? storage().getItem(key) : raw);
        },
        /** True when a baseline exists and storage no longer matches it. */
        diverged(key) {
            return baselines.has(key) && storage().getItem(key) !== baselines.get(key);
        },
        /**
         * The baseline raw string for a key, or undefined when this
         * owner never synced it (a synced absence is null, never
         * undefined). Rollback uses it to tell this tab's own
         * writes (baseline adopted the written value) from a
         * divergence it must not overwrite.
         */
        baseline(key) {
            return baselines.get(key);
        },
        /**
         * Refuse (throw CrossTabDivergenceError) when storage has
         * diverged from the baseline. First sight of a key captures
         * the current raw string as its baseline (see header).
         */
        assertUnchanged(key, label) {
            if (!baselines.has(key)) {
                baselines.set(key, storage().getItem(key));
                return;
            }
            if (storage().getItem(key) !== baselines.get(key)) {
                throw new CrossTabDivergenceError(label, key);
            }
        },
        /** Assert, write the whole collection, adopt it as baseline. */
        write(key, serialized, label) {
            guard.assertUnchanged(key, label);
            storage().setItem(key, serialized);
            baselines.set(key, serialized);
        },
        /** Assert, remove the collection, adopt absence as baseline. */
        remove(key, label) {
            guard.assertUnchanged(key, label);
            storage().removeItem(key);
            baselines.set(key, null);
        },
    };
    return guard;
}

// Default per-storage guard behind persistJson and the app-level
// collection helpers. Workspaces with their own in-memory state
// hold separate guard instances (see header); the default guard
// covers the app-owned collections (records, goals, historical
// snapshots, restore/hydrate persist helpers), whose sync points
// note baselines through noteCollectionBaseline.
const defaultGuards = new WeakMap();

function defaultGuard(storage) {
    let guard = defaultGuards.get(storage);
    if (!guard) {
        guard = createCollectionGuard(storage);
        defaultGuards.set(storage, guard);
    }
    return guard;
}

/** Note a sync baseline for the default (app-owned) guard. */
export function noteCollectionBaseline(storage, key, raw) {
    defaultGuard(storage).note(key, raw);
}

/** Assert a default-guard baseline; throws on cross-tab divergence. */
export function assertCollectionUnchanged(storage, key, label) {
    defaultGuard(storage).assertUnchanged(key, label);
}

/** Guarded whole-collection write on the default guard. */
export function writeCollectionGuarded(storage, key, serialized, label) {
    defaultGuard(storage).write(key, serialized, label);
}

/** Guarded whole-collection removal on the default guard. */
export function removeCollectionGuarded(storage, key, label) {
    defaultGuard(storage).remove(key, label);
}

export function persistJson(storage, key, value, label = 'Saved data') {
    let serialized;
    try {
        serialized = JSON.stringify(value);
    } catch {
        return false;
    }
    // Divergence is not a storage failure: it throws with reload
    // guidance so callers surface it instead of a generic
    // "could not save" that invites a blind retry over the other
    // tab's data. An unreadable store fails closed as false,
    // matching the previous write-failure semantics.
    try {
        defaultGuard(storage).assertUnchanged(key, label);
    } catch (error) {
        if (error instanceof CrossTabDivergenceError) throw error;
        return false;
    }
    try {
        storage.setItem(key, serialized);
    } catch {
        return false;
    }
    defaultGuard(storage).note(key, serialized);
    return true;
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
    // Wave O1 audit: rollback must never clobber a cross-tab write
    // that landed while the restore was in flight (e.g. during the
    // server-restore fetch, before the browser phase refused on
    // that very divergence). The default guard tells the cases
    // apart: an own write adopted the written value as baseline,
    // so storage matching the baseline is ours to roll back; a
    // key whose baseline still equals the rollback target was
    // never written by this restore, so a diverged stored value
    // is another tab's and stands (rollback of our writes is
    // still complete, and the baseline is left stale so the next
    // whole-collection save refuses until re-sync); a key this
    // restore wrote and another tab then overwrote is neither
    // ours to overwrite nor verified rolled back, so it is
    // reported failed and the caller fails closed.
    const guard = defaultGuard(storage);
    const divergedFailed = new Set();
    let pending = [...entries];
    for (let pass = 0; pass < maxPasses && pending.length > 0; pass += 1) {
        const stillPending = [];
        for (const [key, serializedValue] of pending) {
            let current;
            let readable = true;
            try {
                current = storage.getItem(key);
            } catch {
                readable = false;
            }
            const baseline = guard.baseline(key);
            if (readable && baseline !== undefined
                && current !== baseline && current !== serializedValue) {
                if (baseline !== serializedValue) divergedFailed.add(key);
                continue;
            }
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
            // A verified rollback is a sync point for the default
            // guard: the stored value is again the pre-restore one
            // this tab's state was derived from.
            if (verified) guard.note(key, serializedValue);
            if (!verified) stillPending.push([key, serializedValue]);
        }
        if (stillPending.length === pending.length && pass > 0) {
            pending = stillPending;
            break;
        }
        pending = stillPending;
    }
    const failed = new Set([...divergedFailed, ...pending.map(([key]) => key)]);
    return {
        ok: failed.size === 0,
        failedKeys: entries.map(([key]) => key).filter((key) => failed.has(key)),
    };
}
