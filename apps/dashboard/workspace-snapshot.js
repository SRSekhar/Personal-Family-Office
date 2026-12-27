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

// Nodes proven deep-frozen (by deepFreeze below, or by a full
// isDeepFrozen traversal), so repeat checks are O(1) instead of
// re-walking a 100k-record collection on every render.
const verifiedDeepFrozen = new WeakSet();

function childObjects(node, visit) {
    if (Array.isArray(node)) {
        for (let index = 0; index < node.length; index += 1) {
            const child = node[index];
            if (child !== null && typeof child === 'object') visit(child);
        }
    } else {
        for (const key in node) {
            const child = node[key];
            if (child !== null && typeof child === 'object') visit(child);
        }
    }
}

export function deepFreeze(value) {
    if (value === null || typeof value !== 'object' || verifiedDeepFrozen.has(value)) {
        return value;
    }
    const seen = new Set();
    const stack = [value];
    while (stack.length > 0) {
        const node = stack.pop();
        if (seen.has(node) || verifiedDeepFrozen.has(node)) continue;
        seen.add(node);
        // Traverse even already-frozen nodes: a shallow-frozen node
        // can still hold mutable children, and only a full walk
        // proves (and completes) the deep freeze.
        childObjects(node, (child) => stack.push(child));
        Object.freeze(node);
        verifiedDeepFrozen.add(node);
    }
    return value;
}

/**
 * Per-render re-validation memoization (Wave L3, ruling 4A).
 *
 * The shared snapshot already parses once per raw string, but every
 * render still re-ran the collection validators over the frozen
 * parse: each workspace's readLedger() re-validated the whole
 * investment ledger (40 call sites, transitive through the cash /
 * allocation / exposure / drawdown readers), so one
 * `pfo:workspace-updated` wave re-validated a 100k-transaction
 * ledger dozens of times at ~300 ms each.
 *
 * A validation memo caches a validator's result keyed by the exact
 * identity of its constituent input collections — never by time,
 * never by a hash that could collide. Caching is allowed only when
 * every constituent is deep-frozen (the snapshot's parse, or a
 * previously memoized frozen result): a frozen input cannot change
 * under its identity, so a hit can never serve a stale figure, and
 * any edit produces a new parse with a new identity, which
 * recomputes. Mutable inputs (persist paths, backup payloads,
 * imports) bypass the cache entirely and always re-validate, so
 * fail-closed semantics there are unchanged. A validation failure
 * is never cached: malformed input throws on every call. Cached
 * results are deep-frozen before they are shared, so no caller can
 * mutate another render's view or poison the cache.
 */
function isDeepFrozen(value) {
    if (value === null || typeof value !== 'object') return true;
    if (verifiedDeepFrozen.has(value)) return true;
    const seen = new Set();
    const stack = [value];
    const verified = [];
    while (stack.length > 0) {
        const node = stack.pop();
        if (seen.has(node) || verifiedDeepFrozen.has(node)) continue;
        if (!Object.isFrozen(node)) return false;
        seen.add(node);
        verified.push(node);
        childObjects(node, (child) => stack.push(child));
    }
    for (const node of verified) verifiedDeepFrozen.add(node);
    return true;
}

export function createValidationMemo() {
    const root = new WeakMap();
    return {
        /**
         * Result of `compute()` for the exact constituent `parts`,
         * memoized when every part is deep-frozen; computed fresh
         * (and never cached) otherwise.
         */
        run(parts, compute) {
            if (!Array.isArray(parts) || parts.length === 0
                || parts.some((part) => part === null || typeof part !== 'object' || !isDeepFrozen(part))) {
                return compute();
            }
            let node = root;
            for (const part of parts.slice(0, -1)) {
                let next = node.get(part);
                if (!next) { next = new WeakMap(); node.set(part, next); }
                node = next;
            }
            const last = parts[parts.length - 1];
            if (node.has(last)) return node.get(last);
            const result = deepFreeze(compute());
            node.set(last, result);
            return result;
        },
    };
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
