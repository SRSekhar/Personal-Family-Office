# Design — Paper portfolio persistence

- **Status:** Design only — **NOT implemented as a store, NOT approved**.
  The only code this increment adds is the pure, I/O-free snapshot
  serialize/validate round-trip in
  `packages/backtesting/src/paper-portfolio-snapshot.ts`
  (`serializePaperPortfolioSnapshot()` /
  `parsePaperPortfolioSnapshot()` /
  `validatePaperPortfolioSnapshotRecord()`). There is no store, no file
  write, no dashboard route, no auto-save, and no delete/prune/expire
  API. Nothing here persists a paper portfolio.
- **Date:** 2026-11-30
- **Workstream:** 24h mission, cycle 5, ledger/portfolio follow-through
- **Related:** `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`
  (status Proposed, decisions D1–D8 open — **not approved**),
  `docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md`,
  `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md`,
  `docs/architecture/IPM-08-PAPER-PORTFOLIO.md`,
  `packages/backtesting/src/paper-portfolio.ts` (`PaperPortfolioReport`,
  `PaperCashMovement`),
  `packages/backtesting/src/paper-reporting.ts`
  (`validatePaperPortfolioReport()`),
  `packages/backtesting/src/run-storage.ts` (canonical JSON + SHA-256
  content addressing), `packages/backtesting/src/host-storage-paths.ts`
  (`resolveBacktestStoragePaths()` /
  `resolveBacktestRunStoragePaths()`).

## 1. Problem

Paper portfolios are in-memory only (`scripts/dashboard/paper-portfolio.mjs`):
restarting the dashboard server discards every account. There is no way
today for the operator to keep a paper portfolio across a restart, to
audit what a paper account held at a point in time, or to prove later
that a saved paper report is the report the portfolio actually produced.

## 2. What this design does NOT do

- It does **not** implement automatic storage. No timer, startup sweep,
  shutdown hook, auto-save on advance, or background job may write a
  paper portfolio snapshot. Saving is an explicit, per-account,
  operator-initiated act — and even that act is **not implemented** by
  this design; it is specified in §6 for a future, separately reviewed
  change.
- It does **not** add any delete, prune, expire, purge or retirement
  API, and it does not authorise any retention period. Until the
  retention/licensing policy (D1–D8) is approved, the effective rule is
  **retain everything, delete nothing** — the same default as the
  dataset and run-result stores. A snapshot store built from this
  design is keep-all by construction.
- It does **not** implement resume. A snapshot record (§3) is a
  verifiable point-in-time *record* of a paper portfolio, not a resume
  token: it does not carry the `PaperPortfolioConfiguration` (datasets,
  universe, calendar, decision times, execution assumptions, tax
  configuration, corporate-action opt-ins) that `createPaperPortfolio()`
  needs, so a tradable portfolio cannot be reconstructed from it. A
  resumable record would additionally need the full configuration plus
  the operator's order intents replayed through the simulator; that is
  a separate design and is out of scope here. Do not present a snapshot
  as a restorable account.
- It does **not** change the paper portfolio engine, the report shape,
  the cash-movement ledger, or any household ledger record.

## 3. Snapshot record shape (implemented as pure validation)

One snapshot record is the complete, already-validated paper report —
which already embeds the cash-movement ledger — inside a minimal
format envelope:

```ts
{
    format: 'PFO-PAPER-PORTFOLIO-SNAPSHOT',
    formatVersion: 1,
    report: PaperPortfolioReport, // as produced by PaperPortfolio.getReport()
}
```

- The record reuses `PaperPortfolioReport` as-is: positions, cash,
  realised/unrealised P&L, fees, taxes, slippage, income events and
  income by instrument, `orders`, `fills`, `events`, and the
  `cashMovements` ledger (initial capital, one signed movement per
  applied fill, one per dividend credit, each with the running cash
  balance after it, summing exactly to virtual cash). Nothing is
  duplicated or re-derived: the report is the record.
- No new financial figure is introduced. The snapshot adds no
  valuation, no income, no cost and no return of its own.
- The record's identity is the SHA-256 digest of its canonical JSON
  (§4), following the run-result content-addressing pattern
  (`run-storage.ts`): the digest is the record id, it is not stored
  inside the record, and a stored record is verified by recomputing
  the digest over the stored bytes.
- A `savedAt` / stored-at timestamp is **not** part of the record.
  The report already carries `asOf` (the paper time the figures
  describe). The future store records its own stored-at time in its
  catalog row, as the run store does — wall-clock time is a storage
  concern, not part of the content being addressed.

## 4. Serialize / validate round-trip (implemented, pure, no I/O)

`packages/backtesting/src/paper-portfolio-snapshot.ts`:

- `serializePaperPortfolioSnapshot(report)` — validates the report
  fail-closed first (`validatePaperPortfolioReport()`), then returns
  `{ record, canonicalJson, digest }`. Canonical JSON is
  `canonicalizeJsonValue()` from `run-storage.ts` (object keys sorted
  in code-unit order, arrays in order, `undefined` dropped); the
  digest is SHA-256 of the canonical bytes. Serializing the same
  report always yields the same bytes and digest.
- `parsePaperPortfolioSnapshot(canonicalJson)` — parses the JSON
  (10 MiB limit, matching the findings-log serializer precedent;
  larger inputs are rejected, never truncated), requires the bytes to
  be exactly the canonical form (re-canonicalizing must reproduce the
  input byte-for-byte), and validates the record fail-closed,
  including the full report validation and its cash-ledger
  reconciliation. A non-canonical, tampered, truncated or
  report-invalid input is rejected; it is never repaired or served.
- `validatePaperPortfolioSnapshotRecord(record, expectedDigest?)` —
  asserts the exact envelope keys, format and version, validates the
  report, and when an expected digest is supplied recomputes the
  record digest and rejects on mismatch.
- `paperPortfolioSnapshotDigest(record)` — recomputes the digest for a
  validated record.

Fail-closed rules, all test-pinned:

- Unknown fields at the envelope level are rejected.
- A report that fails `validatePaperPortfolioReport()` can never be
  serialized or parsed — including a cash-movement ledger that does
  not sum exactly to virtual cash, a broken P&L identity, or an
  income event that disagrees with the cash movements.
- A digest mismatch is a verification failure, not a warning: the
  record is rejected, never served under a recomputed digest.
- The module performs no I/O (no file, no SQLite, no network, no
  clock read) and exposes no store, save, load, delete, prune,
  expire or retire API. The no-deletion surface is test-pinned by
  asserting the module's export list.

## 5. Storage location (design only — not implemented)

When a store is built (after the retention decision, §7), it follows
the `resolveBacktestStoragePaths()` patterns exactly:

- A new resolver `resolveBacktestPaperPortfolioStoragePaths()` in
  `host-storage-paths.ts`, reusing
  `resolveBacktestStoragePathsWithNames()`:
  - sibling directories under the same OS-resolved app-data root
    (`PFO-OS/`): catalog directory
    `backtesting-paper-portfolio-catalog`, catalog file
    `paper-portfolios.sqlite`, artifact directory
    `backtesting-paper-portfolio-artifacts`;
  - env overrides `PFO_BACKTEST_PAPER_PORTFOLIO_CATALOG_PATH` and
    `PFO_BACKTEST_PAPER_PORTFOLIO_ARTIFACT_DIRECTORY`, which must be
    set together or not at all, must both be absolute, and must both
    lie outside the repository;
  - catalog and artifact directories must have separate directory
    trees, and the paper-portfolio catalog must be a separate SQLite
    database from the dataset catalog and the run catalog — no
    migration of either is involved.
- Artifacts are immutable canonical-JSON files addressed by digest,
  `sha256/<xx>/<yy>/<digest>.json`, following the run-artifact layout.
  Storing the identical snapshot again is idempotent (same digest);
  a later snapshot of the same account is a new record (new digest).
  Stored records are never updated in place.
- The catalog is append-only by the same trigger pattern as the
  dataset and run catalogs (triggers rejecting `UPDATE`/`DELETE` on
  the snapshot rows). The catalog row records the digest (the record
  id), `paperAccountId`, the report `asOf`, and the stored-at time.
- Backups follow the managed-backup pattern (`backtesting-backups/`
  or `PFO_BACKTEST_BACKUP_DIRECTORY`): a bundle contains the catalog
  snapshot plus the referenced artifacts and is verified by digest
  before it is offered. Backup/restore bundling for paper snapshots
  is future work, not part of this design's implementation.

## 6. Operator-kept snapshots only (design only — not implemented)

- Saving is explicit and per account: the operator chooses one paper
  account in the current server session and saves its current report
  as a snapshot record. There is no "save all", no save on advance,
  no save on shutdown, and no scheduled save.
- The dashboard route for saving (future, separately reviewed) must
  sit behind the same loopback-only + `PFO_BACKTESTING_ENABLED`
  guards as the existing paper-portfolio routes, must validate the
  snapshot with `parsePaperPortfolioSnapshot()` before storing it,
  and must return the digest so the operator can verify what was kept.
- Loading a snapshot is read-only verification: the stored bytes are
  parsed and digest-verified before anything is rendered, and a
  tampered record fails verification and is never repaired or served
  — mirroring the run store. Loading a snapshot does **not** recreate
  a tradable paper account (§2).
- The store refuses to open a dataset catalog or a run catalog file
  as its catalog (same guard as the run store).

## 7. Decisions blocked on the owner (D1–D8, retention policy)

No store, save route, backup bundling or restore activation may be
implemented until the owner approves the retention/licensing policy
in principle (D1) and the decisions this design depends on:

| # | Decision | Why it blocks the store |
|---|---|---|
| D1 | Approve the policy in principle (retain-everything default; no automatic deletion ever) | Any persistence with a retention implication |
| D2 | Backup retention: keep-all vs count/time limits | Backup bundling for snapshots (§5) |
| D6 | Deletion ledger format & location | Any future deletion — none is designed here |
| D7 | Retirement (non-deleting) as the preferred alternative | Any "retire a snapshot" behaviour — none is designed here |
| D8 | Whole-store retirement | Whole-store removal |

D3 (review thresholds/cadence), D4 (license categories) and D5
(orphan/staging review) do not directly block the snapshot store:
paper snapshots carry no third-party license (the report is derived
from user-supplied datasets whose own license evidence lives with the
dataset versions, cited by id/version/digest in the run
configuration — not in the snapshot record), and snapshots have no
orphan/staging lifecycle of their own beyond the artifact inventory
in §5.

## 8. Open items (not decided here)

- Resumable paper portfolios: configuration + event-log replay (§2).
  Needs its own design and its own retention decision; do not improvise
  it by editing a snapshot record.
- Snapshot backup/restore bundling (§5) and restore activation
  (companion design): specified as patterns only.
- Whether the dashboard should list saved snapshots, and under which
  operator-token-gate state: a future route decision (authenticated
  dashboard D-1–D-6).
- Storage-growth monitoring for snapshot artifacts (count/bytes per
  account): read-only reporting only, following the retention policy
  §6.2; no threshold may be wired to a deletion.
