# Family-office durable store (Mission 6, persistence)

- **Status:** Implemented (Mission 6, local branch `mission/m6-persistence`, not yet merged).
- **Date:** 2026-11-30
- **Workstream:** Database & Persistence (Mission 6, Agent 2)
- **Implementation:** `packages/backtesting/src/family-office-store.ts`,
  `packages/backtesting/src/host-storage-paths.ts`
  (`resolveFamilyOfficeStoragePaths()`), tests in
  `packages/backtesting/tests/family-office-store.test.ts` and
  `packages/backtesting/tests/host-storage-paths.test.ts`.
- **Related:** `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`
  (Proposed, NOT approved — nothing here implements it),
  `docs/architecture/IPM-08-PAPER-PORTFOLIO-PERSISTENCE.md`,
  `docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md`,
  `docs/architecture/ADR-0004-local-sqlite-workspace-persistence.md`,
  `packages/backtesting/src/storage.ts` (dataset store),
  `packages/backtesting/src/run-storage.ts` (run catalog),
  `packages/backtesting/src/versioned-universe-calendar-storage.ts`
  (versioned store), `scripts/dashboard/workspace-database.mjs`
  (household workspace snapshot, schema v13),
  `scripts/dashboard/operator-session.mjs` (in-memory sessions).

## 1. Problem

Durable state existed in fragments, each with a different home and a
different guarantee:

1. The household workspace (`workspace-database.mjs`) stores the whole
   profile and ledger as one validated JSON blob inside a single
   SQLite snapshot row. It is atomic and versioned (v4 → v13
   migrations), but it has no relational structure: no foreign keys,
   no per-entity queries, no append-only enforcement below the
   snapshot, and no audit trail of individual mutations.
2. Backtest runs, datasets and versioned universe/calendar records
   each have a dedicated SQLite catalog plus content-addressed
   artifacts (`run-storage.ts`, `storage.ts`,
   `versioned-universe-calendar-storage.ts`) — durable, but scoped to
   backtesting.
3. Paper-portfolio snapshots had a pure record format only
   (`paper-portfolio-snapshot.ts`): serialize/validate, no store.
   The store was design-only, blocked on retention/licensing
   decisions D1, D2, D6, D7, D8.
4. Research runs had a file-based JSON document
   (`packages/research/src/repository.ts`), 10 MiB, no SQLite
   integrity, no versioning.
5. Operator browser sessions lived only in server memory
   (`operator-session.mjs`): a restart ended every session.
6. There was no durable home at all for family members, ownership
   relationships, institutions as entities, or audit history.

This store is the single relational home for those entities. It does
not replace any of the above: the workspace snapshot, the run
catalog, the dataset catalog and the versioned store remain the
single sources of truth for their data, and this store links to them
by digest instead of duplicating them.

## 2. Layout

- One dedicated SQLite catalog, `family-office.sqlite`, resolved by
  `resolveFamilyOfficeStoragePaths()`:
  `PFO-OS/family-office-catalog/family-office.sqlite`, artifacts in
  `PFO-OS/family-office-artifacts`. Overrides
  `PFO_FAMILY_OFFICE_CATALOG_PATH` /
  `PFO_FAMILY_OFFICE_ARTIFACT_DIRECTORY` (both or neither).
- Same containment rules as the sibling stores: paths must be
  absolute, outside the repository, and the catalog and artifact
  directories must have separate directory trees.
- `PRAGMA journal_mode = WAL; synchronous = FULL; busy_timeout =
5000; foreign_keys = ON`. Catalog (and WAL/SHM/journal) files are
  `0600` on non-Windows; directories `0700`.
- Opened via `new FamilyOfficeStore({ catalogPath,
artifactDirectory, repositoryRoot?, faultInjector? })` or
  `FamilyOfficeStore.open()` for the default OS-resolved paths.

## 3. Schema and migrations

`FAMILY_OFFICE_SCHEMA_VERSION = 3`. Migrations are data
(`FAMILY_OFFICE_MIGRATIONS`): ordered, each applied at most once
inside one transaction, recorded in `schema_migrations` with the
SHA-256 of the canonical migration JSON. Opening a catalog verifies
every applied checksum, refuses a schema newer than the build, and
refuses a catalog with a `user_version` but no migrations table.

- **v1 — core household profile and ledger:** `users`, `sessions`,
  `family_members`, `ownerships`, `institutions`, `accounts`,
  `instruments`, `holdings`, `transactions`, `cash_accounts`,
  `cash_movements`, `reconciliation_findings`, `audit_log`,
  `store_meta`, `schema_migrations`.
- **v2 — paper and research:** `paper_portfolios`,
  `paper_portfolio_snapshots`, `research_records`,
  `backtest_run_registry`.
- **v3 — corrections and evidence:** `transaction_corrections`,
  `cash_statements`.

Money is integer paise (INR only — `currency CHECK (currency =
'INR')` on every money table). Quantities are whole units only:
fractional units are rejected fail-closed (no fractional-share
decision exists yet). Instruments are NSE only.

## 4. Integrity rules

- **Foreign keys** on every reference (account → institution and
  owner member, holding → account and instrument, transaction →
  account and instrument, movement → cash account, finding →
  account, snapshot → portfolio, registry → portfolio/research).
  `PRAGMA foreign_key_check` runs on open and inside
  `verifyIntegrity()`; a violation fails open closed.
- **Unique constraints:** institution name, instrument symbol and
  ISIN, transaction and cash-movement idempotency keys, cash
  statement id, snapshot digest, `(portfolio_id, version)`,
  `(record_id, version)`, run digest, `(member_id, account_id)`.
- **Append-only triggers** reject `DELETE` on every profile and
  ledger table and `UPDATE` on the evidence tables, even through
  raw SQL (pinned by tests): `transactions` (only `corrected_by`
  may change), `cash_movements` (no update at all — a correction is
  a new offsetting movement), `reconciliation_findings` (only
  `status`, `resolved_at`, `resolution_note`, `updated_at`),
  `audit_log`, snapshots, research records, corrections,
  statements (no update at all), run registry (only `verified_at`).
- **Ownership ceiling:** `setOwnership()` upserts one share and
  checks the account total stays ≤ 10000 bps in the same
  transaction; an over-allocation rolls the upsert back.
- **Cash balance:** `recordCashMovement()` inserts the movement and
  updates the cash-account balance in one transaction; an outward
  movement that would take the balance below zero is refused.
- **Idempotency:** replaying a transaction or cash movement with
  the same idempotency key and identical business payload returns
  the stored row; the same key with a different payload is a
  conflict and is refused.
- **Corrections never rewrite history:** `recordTransactionCorrection()`
  records a new transaction, links it in `transaction_corrections`,
  and sets the original's `corrected_by` — the one column the
  trigger allows to change. A transaction can be corrected once.
- **Findings lifecycle:** `open → acknowledged → resolved` only;
  resolving requires a note. There is no dismiss/delete that could
  hide a finding.

## 5. Users and sessions

- `users` are identity/attribution records only (id, display name,
  role `operator` | `viewer`). **No credential material is stored:**
  operator authentication remains the environment operator token
  (`scripts/dashboard/operator-auth.mjs`, decisions D-1/D-2). A user
  row exists so audit entries and session ownership have a stable,
  foreign-keyed identity.
- Sessions follow the cycle-5 operator-session rules: 30-minute
  absolute TTL by default (cap 24 h), no sliding renewal, no refresh
  endpoint. Only the SHA-256 of the session id is stored; the raw id
  is returned exactly once, at creation, and is never logged or
  persisted. `validateSession()` is read-only and timing-safe.
- Revocation sets `revoked_at` (soft, audited). `purgeExpiredSessions()`
  deletes only rows past their absolute expiry and audits the count.
  Sessions are not financial records, so this is session hygiene,
  not a financial-record deletion — pinned by a test that also
  asserts no other delete/purge/expire API exists on the store.

## 6. Paper snapshots, research records, run registry

- **Snapshots** follow the run-catalog pattern: the snapshot
  record's identity is the SHA-256 of its canonical JSON
  (`serializePaperPortfolioSnapshot()`), stored as an immutable
  artifact (`<digest>.json`, 0600) and verified on every load
  (artifact digest, then record digest, then full report
  re-validation). Versions per portfolio are exactly 1..N with
  `supersedesVersion` exactly the previous version; re-storing the
  identical snapshot is idempotent; a different snapshot under a
  stored version is refused, never overwritten. A fault injected
  between artifact publication and catalog commit leaves an orphan
  artifact (reported, never deleted) and no catalog row.
- **Research records** use the same pattern for arbitrary JSON
  records (`{ id, title, kind, ... }`): content-addressed artifacts,
  versions 1..N per record id, idempotent replay.
- **Run registry** links run digests to portfolios/research records.
  Run results stay in the run catalog (`run-storage.ts`), the single
  source of truth; the registry never claims a run exists that it
  has not checked. `verified_at` is set by the host after checking
  the digest against the run catalog (`markBacktestRunVerified()`).

## 7. Audit history

Every mutation writes an `audit_log` row in the same transaction:
`occurred_at`, `actor_user_id` (nullable), `entity_type`,
`entity_id`, `action`, canonical `detail_json` and its SHA-256
`detail_digest`. The table is append-only by trigger. `getAuditLog()`
filters by entity type/id with an optional limit.

## 8. Backup and restore

- `createBackup(destination)` writes a portable JSON bundle
  (`PFO-FAMILY-OFFICE-BACKUP`, format version 1): every table's rows
  in primary-key order, a SHA-256 per table, a bundle digest over
  the whole bundle, and every referenced snapshot/research artifact
  inline as base64 (64 MiB artifact cap, 128 MiB bundle cap).
  Refuses an existing destination; writes via temp file + fsync +
  rename at 0600.
- `FamilyOfficeStore.restoreBackup(bundlePath, options)` refuses an
  existing catalog destination, validates the format, the bundle
  digest, every table digest and every artifact digest, requires
  the bundle schema version to equal the current store version
  (older bundles are restored by opening the original store — which
  migrates it — and re-exporting), imports in foreign-key order
  inside one transaction (transactions in two passes for the
  self-referencing correction link), then verifies the restored
  state matches the bundle exactly and that foreign-key checks are
  clean. `exportState()` is deterministic (rows ordered by primary
  key; `schema_migrations` without its volatile `applied_at`),
  so the round-trip test compares original and restored state with
  `toEqual`.

## 9. What this does NOT do

- **No deletion, pruning, expiry or retention behaviour for
  financial records.** Retention/licensing decisions D1–D8 remain
  Proposed, not approved; the effective rule is retain everything,
  delete nothing. The only deletion is expired-session hygiene (§5).
- **No restore activation / active-store switching.** Restore
  writes a new catalog at an explicit destination that does not
  exist yet; nothing here swaps a live store.
- **No dashboard UI, no portfolio business logic, no ledger import
  logic.** This module owns the storage layer and migrations only;
  other agents consume its API.
- **No live trading, no broker, no market-data fetching.** All
  fixtures in tests are synthetic; no real market data is used.
- **No migration of the workspace snapshot (schema v13).** The
  snapshot store keeps its own migrations; a future integration may
  read the snapshot into this store, but that mapping is not built
  here.

## 10. Verification (Mission 6)

- 26 new tests in `packages/backtesting/tests/family-office-store.test.ts`
  plus 4 in `host-storage-paths.test.ts` (resolver: defaults,
  overrides, disjointness from dataset/run/versioned paths,
  inside-repo refusal), all synthetic fixtures.
- Migration: fresh store at v3 with checksummed rows; a hand-built
  v1-only catalog migrates to v3 with its rows intact; a tampered
  migration checksum refuses to open.
- Restart recovery: full household fixture (profile, ownership,
  transaction, cash movement, snapshot, research, run) exported,
  store closed and reopened, `exportState()` identical.
- Concurrency: two store instances on one catalog interleave
  writes; a held write lock makes a store write wait out its 5 s
  busy timeout and fail cleanly (`database is locked`); WAL mode
  verified.
- Backup/restore: backup → restore → `exportState()` identical,
  `verifyIntegrity()` clean, snapshot and research artifacts
  loadable from the restored store; restore into an existing
  catalog and a tampered bundle are both refused.
- Triggers: raw-SQL `UPDATE`/`DELETE` against transactions,
  cash movements, findings and `audit_log` all throw; `DELETE`
  against every financial table throws.
- Full suite counts: see CHANGELOG (Unreleased, Mission 6
  persistence entry).
