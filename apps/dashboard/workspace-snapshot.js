/**
 * Shared workspace snapshot + targeted invalidation (ruling 4A).
 *
 * One parsed snapshot per storage key, keyed by the exact raw
 * string: repeated renders reuse the parsed value instead of
 * re-parsing (100k-transaction payloads), and any external write
 * changes the raw string, so a stale figure can never be served
 * from cache. Parsed values are deep-frozen so one workspace
 * cannot mutate another's view.
 *
 * Targeted invalidation: dispatchers may announce
 * `pfo:workspace-updated` with `detail.collections` naming the
 * storage keys that changed. Listeners with declared dependencies
 * refresh only when a dependency changed. Absent, empty or
 * malformed detail refreshes everything — fail-safe, never stale.
 */

function deepFreeze(value) {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) deepFreeze(child);
        Object.freeze(value);
    }
    return value;
}

export function createWorkspaceSnapshot(storage) {
    const cache = new Map();
    let generation = 0;
    return {
        get generation() { return generation; },
        /** Parsed value for key, or fallback when absent. Throws on corrupt JSON (unchanged semantics). */
        read(key, fallback = null) {
            const raw = storage.getItem(key);
            if (raw === null) {
                cache.delete(key);
                return fallback;
            }
            const hit = cache.get(key);
            if (hit && hit.raw === raw) return hit.value;
            const value = deepFreeze(JSON.parse(raw));
            cache.set(key, { raw, value });
            generation += 1;
            return value;
        },
        /** Drop cached parses (all, or named keys). Next read re-parses from storage. */
        invalidate(keys) {
            generation += 1;
            if (!keys) { cache.clear(); return; }
            for (const key of keys) cache.delete(key);
        },
        cachedKeys() { return [...cache.keys()]; },
    };
}

/** Shared singleton bound to localStorage in the browser. */
let shared = null;
export function sharedWorkspaceSnapshot() {
    if (!shared) shared = createWorkspaceSnapshot(globalThis.localStorage);
    return shared;
}

/**
 * Should a listener with `dependencies` (storage keys) refresh for
 * this event? Unknown scope always refreshes.
 */
export function shouldRefreshForEvent(event, dependencies) {
    const collections = event?.detail?.collections;
    if (!Array.isArray(collections) || collections.length === 0) return true;
    if (!Array.isArray(dependencies) || dependencies.length === 0) return true;
    return collections.some((key) => dependencies.includes(key));
}

/** Announce a workspace change, optionally scoped to changed storage keys. */
export function announceWorkspaceUpdated(target, collections) {
    const scoped = Array.isArray(collections) && collections.length > 0;
    target.dispatchEvent(new CustomEvent('pfo:workspace-updated', {
        detail: scoped ? { collections: [...collections] } : undefined,
    }));
}

/**
 * Register a targeted `pfo:workspace-updated` listener: `handler`
 * runs only when the announced collections intersect
 * `dependencies`, and always when the announcement is unscoped or
 * malformed (fail-safe — a workspace switch or full restore is
 * announced unscoped, so private figures never survive it).
 * `dependencies` must name every storage key the render reads,
 * including transitive reads (e.g. corporate actions behind
 * `partitionedCorporateActions`); an omitted key would go stale
 * on a scoped announcement.
 */
export function onWorkspaceUpdated(dependencies, handler, target = globalThis) {
    target.addEventListener('pfo:workspace-updated', (event) => {
        if (shouldRefreshForEvent(event, dependencies)) handler(event);
    });
}

/**
 * Parsed JSON for `key` from a storage-parameterised reader: the
 * shared snapshot when `storage` is the browser localStorage
 * (parsed once, deep-frozen — feed it to a validator, never
 * mutate it), a plain parse for any other storage (unit tests,
 * CLI), so injected-storage semantics are unchanged. Absent key
 * returns `fallback`; corrupt JSON throws, as a direct parse did.
 */
export function readStoredJson(storage, key, fallback = null) {
    if (storage && storage === globalThis.localStorage) {
        return sharedWorkspaceSnapshot().read(key, fallback);
    }
    const raw = storage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
}
