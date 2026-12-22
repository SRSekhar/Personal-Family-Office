# ADR: Shared workspace snapshot and targeted invalidation (ruling 4A, 2026-12-21)

Owner ruling 4A: shared snapshots and targeted invalidation without stale dashboard figures.

- `apps/dashboard/workspace-snapshot.js` caches one deep-frozen parsed value per storage key, keyed by the exact raw string. Repeated renders reuse it; any external write changes the raw string, so stale data cannot be served. Corrupt JSON still throws (unchanged semantics).
- `pfo:workspace-updated` may carry `detail.collections` (changed storage keys). Listeners with declared dependencies refresh only on intersection; absent/empty/malformed detail refreshes everything (fail-safe).
- Wired: consolidated performance and intelligence providers (ledger + classifications). Other workspaces keep full refresh until migrated; migration is safe incrementally because unknown scope always refreshes.
