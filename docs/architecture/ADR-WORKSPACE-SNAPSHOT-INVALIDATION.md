# ADR: Shared workspace snapshot and targeted invalidation (ruling 4A, 2026-12-21)

Owner ruling 4A: shared snapshots and targeted invalidation without stale dashboard figures.

- `apps/dashboard/workspace-snapshot.js` caches one deep-frozen parsed value per storage key, keyed by the exact raw string. Repeated renders reuse it; any external write changes the raw string, so stale data cannot be served. Corrupt JSON still throws (unchanged semantics).
- `pfo:workspace-updated` may carry `detail.collections` (changed storage keys). Listeners with declared dependencies refresh only on intersection; absent/empty/malformed detail refreshes everything (fail-safe).
- Wired: consolidated performance and intelligence providers (ledger + classifications). Other workspaces keep full refresh until migrated; migration is safe incrementally because unknown scope always refreshes.

## Migration of the remaining workspaces (2026-12-22)

- Readers: every dashboard workspace render path that parsed
  `localStorage` JSON per render now reads through
  `sharedWorkspaceSnapshot()` (or `readStoredJson(storage, …)` for
  storage-parameterised domain readers — illiquid assets, family
  shared-ownership records, obligations register, AI research
  records, planning cash-flow/budgets — which keeps injected-storage
  semantics for tests/CLI and only uses the snapshot for the
  browser localStorage). Snapshot values are deep-frozen, so they
  are only fed to validators/analysers that return fresh objects;
  write paths keep their raw-string baselines and rollback reads.
  Raw-text domain parsers with byte-size guards (account
  connections/sync history, account links, reconciliation findings
  log) keep parsing the stored text so the size limit still applies.
  The Market Intelligence Lab already had an equivalent raw-keyed
  cache. `readStoredCorporateActions` reads through the snapshot,
  so every corporate-action consumer shares one parse.
- Listeners: `onWorkspaceUpdated(dependencies, handler)` registers
  the targeted listener. Dependencies name every key the render
  reads, including transitive reads (corporate actions behind
  `partitionedCorporateActions`, AI research records behind the
  intelligence research slot — both were missing from the first
  two wired listeners and are now declared). Duplicate identical
  listeners were collapsed to one targeted listener.
- Dispatchers: workspace-originated writes announce
  `detail.collections` naming the keys written (a superset where a
  save also refreshes server mirrors). `app.js` announcements
  (workspace switch, save/restore) stay unscoped, so every listener
  refreshes on switch — private figures never survive it.
- Deliberately full-refresh listeners: financial-intelligence shell
  (provider invalidation is the privacy/staleness guard),
  investment-csv and portfolio-snapshot (render only toggles
  controls by workspace label; no collection read), mission6 views
  (net-worth/reports/import-history span many collections plus the
  server), and `app.js` itself. Asset-class views previously loaded
  once and went stale after ledger edits; it now has a targeted
  listener (ledger + corporate actions + family registry).

## Remaining readers: finding evidence + app.js payload (2026-12-22, Wave C)

- `ledger-finding-evidence-workspace.js` was the last workspace
  render path parsing `localStorage` per render, and its `readJson`
  swallowed corrupt JSON into the fallback (an empty collection /
  empty audit trail). It now reads the evidence collection,
  duplicate-scan transactions and every audit-trail source through
  `sharedWorkspaceSnapshot()` — corrupt JSON throws and surfaces in
  the workspace error / duplicate-scan panel — announces
  `detail.collections` on persist, and registers a targeted listener
  naming all six keys it reads.
- `app.js` payload readers (the `read*Collections` /
  `read*Policies` / family-registry / account-links /
  corporate-actions readers, historical snapshots, cash-flow and
  budgets in export, monthly/annual/planning reports and financial
  health, the optional backup collections, the
  preserved-collection validation reads on backup import, and the
  browser-data presence check) now read through the shared
  snapshot, so payload assembly shares the one parse each workspace
  render already made and can never carry stale figures after an
  external write. `ledger-workspace-collections.js` (the six v16
  ledger collections in every payload) reads through
  `readStoredJson(storage, …)`, keeping injected-storage semantics
  and its labelled corrupt-JSON error.
- Presence checks stay raw `getItem` where absent must be
  distinguished from a stored `null` (which must still fail
  validation, not read as absent); the size-guarded raw-text
  account-connection/sync parsers, rollback baselines and the
  non-JSON auto-save preference also keep raw reads. Records and
  goals stay on `readJsonArray`: mutable in-memory editing state
  with deliberate `ok:false` health semantics, not frozen snapshot
  values.
- `app.js` single-collection writes (records, goals, historical
  capture/removal — removal previously announced nothing) now
  announce scoped `detail.collections`; the workspace switch and
  full restore stay unscoped, and the `app.js` listener itself
  stays full-refresh because it schedules the database auto-save
  for any scoped change.
