# Mission 8 — Backup/restore verification report (Agent B)

- Branch: `m8/backup-restore`, base main `6f36572c` (Mission 7 merge)
- Date: 2026-12-01 (IST, `TZ=Asia/Calcutta`)
- Scope: P0 backup/restore integration for the three new ledger collections
  and the account-integration documents. No live trading, no money
  movement, no restricted market data, no invented data, no destructive
  migrations, no automatic backup pruning or deletion.

## What was built

Two separate backup systems — not conflated:

1. **Dashboard workspace backup (JSON payload + SQLite).** Schema v15.
   New payload keys `ledgerImportTemplates`, `ledgerPendingReviewQueue`,
   `ledgerReconciliationHistory` (flat arrays, collection schema version
   1, start empty). `validateBackupPayload` (`apps/dashboard/backup.js`)
   requires the three arrays at v15; v1–v14 payloads validate without
   them. `validateWorkspacePayload`
   (`scripts/dashboard/workspace-database.mjs`) requires exactly v15.
   `migrateSchemaV14` follows the v13→v14 pattern exactly (exact v14
   recovery artifact at 0600, transactional rename/recreate/insert/drop).
   Dashboard mirror validators in `apps/dashboard/ledger-backup-collections.js`
   (plain JS, mirroring `@pfo/models`).
2. **Backtesting managed bundle.** Format `PFO-BACKTEST-BACKUP`,
   formatVersion **4** (was 3). New manifest entries
   `accountConnections` and `accountSyncHistory`, each
   `{ file, schemaVersion: 1, sha256, byteLength } | null` plus a count,
   following the `findingsLog` / `importOutcomeReports` pattern (strict
   parse, SHA-256 pattern, version gating). 10 MiB per document.

## Where the account-integration documents live, and why

In the **backtesting managed bundle** (manifest entries above), not in
the workspace payload. Reasons:

- The documents already have a sanctioned export seam,
  `AccountIntegrationWorkspace.exportDocuments()` in
  `packages/backtesting/src/account-integration-workspace.ts`, which
  returns `{ file, sha256, byteLength }` descriptors (null when never
  saved) — exactly the shape the bundle manifest already uses for the
  findings log and outcome reports.
- The bundle already verifies every digest-listed file by SHA-256 on
  restore, stages copies before publishing, and rolls back on failure —
  the guarantees the documents need. The workspace payload has no
  digest-per-file mechanism.
- The documents are not workspace collections: they live beside the
  family-office catalog (`<appDataRoot>/account-integration` by
  default, overridable with `PFO_ACCOUNT_INTEGRATION_DIRECTORY`; new
  resolver `resolveAccountIntegrationPaths` in
  `packages/backtesting/src/host-storage-paths.ts`).
- Restore is fail-closed: a bundle carrying account documents but no
  configured account directory is refused, never silently discarded;
  destination files must not already exist; staged copies are
  digest-verified and strict-parsed before publication, and published
  pieces are rolled back if a later step fails. `checkIntegrity`
  reports the documents, and the server restore flow
  (`scripts/dashboard/serve.mjs`) restores them into
  `account-integration-restores/<generationId>` and returns the
  directory (and the shell commands to reuse it) only when documents
  were actually restored.

No credential material travels in the bundle: the connection document
holds only opaque credential references.

## Acceptance test — the mission's 9 steps

Automated in `tests/product-acceptance/m8-backup-restore.test.mjs`
(4 tests covering all 9 steps). All **pass**.

| Step | What is checked | Result |
| --- | --- | --- |
| 1 | Create financial records (records, goals, cash flow, investment ledger) | pass |
| 2 | Create import templates and pending-review records (via the real `@pfo/models` creators/serializers) | pass |
| 3 | Generate a backup (workspace SQLite backup + v4 managed bundle with account documents) | pass |
| 4 | Restore into a clean database (fresh `WorkspaceDatabase`; fresh catalog/artifact/account-integration trees) | pass |
| 5 | Compare source vs restored records — identical, including the three new collections and the account documents (byte-identical, digests verified) | pass |
| 6 | Audit history and reconciliation history survive (pending-review history entries and reconciliation entries round-trip exactly) | pass |
| 7 | Corrupted backup rejected (corrupted SQLite backup; tampered bundle manifest digest) — restore refuses, source data untouched | pass |
| 8 | Older backup compatibility — v14 workspace migrates to v15 on open (records preserved, three collections start empty); v1 and v3 managed bundles restore | pass |
| 9 | Interrupted restore recovery — a restore interrupted before catalog publication leaves no partial data; a clean retry into the same destinations succeeds | pass |

## Checksums verified

- Every digest-listed bundle file is re-computed (SHA-256) on restore:
  catalog, artifacts, findings log, import-outcome reports, and both
  account-integration documents.
- `scripts/ops/verify-backups.mjs` re-computes the catalog digest and
  every digest-listed file digest for managed bundles, and runs restore
  drills for both SQLite workspace backups and managed bundles into
  isolated temp storage. It now expects workspace schema v15 and bundle
  format v4, verifies the two account entries, and reports the three
  new collection counts for SQLite drills.
- Tamper cases covered by tests: tampered manifest digest, tampered
  account-document bytes with a recomputed digest (strict parse still
  refuses), tampered findings log, tampered outcome reports, corrupted
  SQLite backup.

## Version coverage

- Workspace: v1–v14 payloads still validate; v14 SQLite files migrate
  to v15 on open (records preserved, new collections start empty).
  `validateWorkspacePayload` accepts only v15 for new saves.
- Managed bundle: format versions 1, 2, 3 and 4 restore. v1/v2/v3
  bundles carry no account entries and restore with
  `accountIntegration: { present: false, valid: true }`. A forged
  pre-v4 bundle carrying a non-null account entry is refused.
- Explicit `null` for a newer manifest entry on an older bundle means
  the same as absent (no entry stored) and restores; only a non-null
  entry is a claim. (This was a real defect found by the suite — see
  below.)

## Verification results

- **Full suite, `TZ=Asia/Calcutta`: 228 files / 2492 tests passed,
  0 failed.** Baseline on main `6f36572c`: 225 files / 2424 tests.
  Net: +3 files, +68 tests. Command:
  `TZ=Asia/Calcutta ./node_modules/.bin/vitest run` (also preceded by
  `node scripts/dashboard/prepare-calculators.mjs`).
- Typecheck clean:
  `./node_modules/.bin/tsc -b packages/backtesting packages/calculators packages/models packages/reports`.
- ESLint clean on every changed file.
- New tests by file:
  - `apps/dashboard/tests/ledger-backup-collections.test.js` — 36
  - `apps/dashboard/tests/backup.test.js` — +4 v15 tests (48 total)
  - `scripts/dashboard/workspace-database.test.mjs` — +3 migration tests (30 total)
  - `packages/backtesting/tests/storage-backup-account-integration.test.ts` — 14
  - `packages/backtesting/tests/host-storage-paths.test.ts` — +7 resolver tests (26 total)
  - `tests/product-acceptance/m8-backup-restore.test.mjs` — 4 (the 9 steps)
- Updated (not weakened): `packages/backtesting/tests/storage.test.ts`
  (3 formatVersion assertions 3→4),
  `packages/backtesting/tests/no-automatic-deletion.test.ts` (public
  surface list gains the new `accountIntegrationWorkspace` member —
  not a deletion method; the forbidden-name test still passes).
- Not run locally (same as every Mission 7/8 workstream): Chromium
  browser smokes and CI. The two browser smoke scripts'
  schema-version assertions were updated v14→v15
  (`fire-planner-browser-smoke.mjs`, `statement-reconciliation-browser-smoke.mjs`).

## Real defects found and fixed while verifying

1. **Pending-review candidate shape.** The candidate stored by the
   model is the canonical investment-ledger JSON *record* (integer
   paise `cashAmountPaise` / `unitPricePaise`, `currency`), not Money
   objects. The first mirror version used the Money shape; the
   acceptance test (which builds collections with the real model
   creators) caught it. Mirror rewritten to match
   `parseJsonRow`/`recordFieldsToInput` exactly, including the exact
   paise reconciliation (`quantity × unitPricePaise ===
   |cashAmountPaise|`).
2. **Cash-sign rules run at creation, not only at commit.** The
   candidate is stored via `investmentTransactionInputToRecord`, which
   constructs an `InvestmentTransaction` — so purchase/fee/tax must be
   negative and sale/dividend/interest positive at item creation. The
   first mirror version (and its test) wrongly accepted a
   sign-violating candidate. Fixed against Agent A's landed contract
   (`m8/ledger-persistence` c6151482): the mirror now enforces the
   four sign rules, and the test now asserts rejection.
3. **Template key order defeats duplicate detection.** The model
   detects duplicate `(providerId, mapping)` pairs with
   `JSON.stringify`, which is key-order sensitive, and clones mappings
   order-preserving. The first mirror version normalized mappings to a
   fixed key order and compared normalized mappings — so two mappings
   differing only in key order looked identical to the mirror but
   distinct to the model. Fixed (same fix as Agent A): the normalized
   mapping keeps input key order, and duplicate detection compares the
   raw input mappings.
4. **Strings are stored untrimmed.** The model checks
   `trim().length === 0` but stores the value as given. The first
   mirror version trimmed text fields, silently altering data on a
   backup round-trip. Fixed: require non-empty, return as given.
5. **Pre-introduction manifest entries: explicit `null` rejected.**
   The four bundle-entry parsers (`findingsLog`,
   `importOutcomeReports`, `accountConnections`,
   `accountSyncHistory`) rejected any defined value on older format
   versions, including an explicit `null` — but `null` is the canonical
   "no entry stored" value, and the v1/v2 restore tests relabel a v4
   manifest (which carries explicit nulls). Fixed: pre-introduction
   versions accept absent or `null`, refuse only a non-null entry.
   Regression test added.
6. **Dashboard export/save stamped v14.** `exportData()` and
   `buildDatabaseWorkspacePayload()` in `apps/dashboard/app.js` built
   v14 payloads, which the v15 store rejects — every dashboard SQLite
   save would have failed. Fixed: both stamp v15 and carry the three
   keys. They carry empty arrays on this branch because the browser
   has no ledger-collection storage yet; Agent A's landed branch owns
   the real readers (see seams below). Agent A's server also merges an
   empty incoming ledger array with the stored snapshot on PUT
   `/api/v1/workspace`, so the placeholders cannot wipe server data.

## Alignment with Agent A (`m8/ledger-persistence` c6151482)

Agent A's final v15 contract was confirmed against this branch; the
payload keys, `SCHEMA_VERSION = 15`, `validateWorkspacePayload`
(requires exactly v15), and `validateBackupPayload` (requires the three
arrays at v15) all match. Fixes applied for this contract:

- Candidate cash-sign rules (defect 2 above).
- Template key-order duplicate detection (defect 3 above).
- No-trim string handling (defect 4 above).
- Summary/count field names aligned to Agent A's:
  `ledgerPendingReviewItemCount` (not `…QueueCount`) and
  `ledgerReconciliationHistoryEntryCount` (not
  `…HistoryCount`) in `summarizeValidatedBackup`,
  `createOnlineBackup` counts, the verify-backups drill report, and
  the dashboard import preview.
- `verify-backups.mjs` comment updated to Agent A's wording.

## Known limitations and integration seams (for the coordinator)

- **Duplicated dashboard mirrors.** This branch validates the three
  collections from one combined file,
  `apps/dashboard/ledger-backup-collections.js`. Agent A landed three
  per-collection files (`ledger-import-templates.js`,
  `ledger-pending-review.js`, `ledger-reconciliation-history.js`) with
  the same validation rules plus localStorage readers/writers, which
  the routes and `app.js` already import. Keep one set — prefer
  Agent A's three files (they are the ones wired into the product),
  re-point `backup.js` at them, and delete the combined file. Do not
  keep both: they will drift.
- **Dashboard export/save/readers.** On this branch `app.js` carries
  the three collections as empty arrays (no browser storage exists
  here). Agent A's `app.js` wires the real readers, hydration from
  `GET /api/v1/ledger/collections`, older-backup preservation, and
  import preview lines. Take Agent A's `app.js` wholesale for the
  ledger parts; the only B-side addition is the import-preview line
  (already updated to Agent A's count names).
- **Browser import of a v15 file** validates the ledger collections
  but has no browser storage to write them into on this branch (Agent
  A's mirrors own that). Server-side SQLite restore and the managed
  bundle path are complete.
- **v14 SQLite files and the static check.** `verify-backups.mjs`
  expects schema v15 for the static read-only check, so a v14 SQLite
  backup file fails that check — exactly as v13 files did after the
  v14 bump. v14 files remain restorable via the restore drill and the
  v14→v15 migration; this is intended, not a regression.
- **Serve route overlap.** This branch changed `serve.mjs` only for
  the bundle format version (3→4) and the restore account directory.
  Agent A added the ledger routes and the PUT `/api/v1/workspace`
  clobber-protection merge in the same file; both apply cleanly.
- **No genuine external integration is involved in this work.** No
  broker, live trading, household-ledger mutation outside the existing
  import gate, market-data, schema (beyond v15), or dependency change.
  No backup pruning, deletion, or retention was introduced anywhere.
