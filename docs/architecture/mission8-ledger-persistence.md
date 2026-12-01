# Mission 8 — Ledger persistence design decision (P0)

**Decision: extend the workspace payload with three new arrays under a v15
migration. Do NOT create normalized tables for the three ledger collections.**

## The three collections

| Payload key (v15) | Items | Collection schema |
|---|---|---|
| `ledgerImportTemplates` | `LedgerImportTemplate` | v1 (`LedgerImportTemplateCollection`) |
| `ledgerPendingReviewQueue` | `LedgerPendingReviewItem` | v1 (`LedgerPendingReviewQueue`) |
| `ledgerReconciliationHistory` | `LedgerReconciliationHistoryEntry` | v1 (`LedgerReconciliationHistory`) |

The payload stores **item arrays**, exactly like the other 25 collections.
The TypeScript model envelopes (`schemaVersion`, `sourceName`, `createdAt`,
recomputed counts) are **never stored**; the server repository synthesizes
them on demand with `sourceName: 'pfo-os-workspace'`, `createdAt` = the
earliest item timestamp (or `now` when empty), and counts recomputed from
the items. New collections start as empty arrays — nothing was ever
persisted, so there is no old data to migrate.

## Why payload extension, not normalized tables

1. **Consistency.** All 10 prior migrations (v5–v14) added payload keys the
   same way. One atomic snapshot write; backup, restore, integrity and
   optimistic concurrency already cover the whole payload.
2. **Backup coverage.** The JSON bundle, the SQLite online backup and the
   workspace snapshot all carry the new keys with no new backup path.
   Normalized tables would leave the browser-generated JSON bundle unable
   to include them without a new server-side bundle export.
3. **Scale.** These are small, operator-curated configuration/audit
   collections (templates, a review queue, a run history), not
   high-volume transactional data. No indexed-query requirement exists.
4. **The multi-writer question was examined and is not a reason for
   tables.** The browser builds its snapshot from localStorage and the
   server routes write through the same singleton, so the two writers
   share one `updatedAt`. That is the system's existing coordination
   contract — the same as two browser tabs — enforced by `saveWorkspace`
   (`BEGIN IMMEDIATE` + `expectedUpdatedAt` → 409 on stale writes, no
   lost update). Three rules close the remaining gaps:
   - The browser mirrors the three arrays in localStorage
     (`pfo-os.ledger-import-templates.v1`,
     `pfo-os.ledger-pending-review.v1`,
     `pfo-os.ledger-reconciliation-history.v1`), exactly like the
     family registry, so file exports and restores round-trip them.
   - The browser hydrates absent mirrors from the server on load
     (`GET /api/v1/ledger/collections`); a failed hydration marks the
     collections unhealthy and pauses export/save, so an incomplete
     backup fails closed instead of silently omitting data.
   - The server `PUT /api/v1/workspace` handler preserves the stored
     arrays when the incoming payload carries empty arrays for these
     keys (the browser has no intent for data it never saw); a
     non-empty incoming array is authoritative, and staleness is still
     caught by the 409 check.
5. **Escape hatch.** If a collection later grows to thousands of rows or
   needs indexed queries, a v16 normalized-table migration can move it
   out of the payload without breaking v15 payloads — the migration
   pattern supports it.

## What changes

- `apps/dashboard/ledger-import-templates.js`,
  `apps/dashboard/ledger-pending-review.js`,
  `apps/dashboard/ledger-reconciliation-history.js` (new): plain-JS
  validators mirroring the TypeScript models, for `backup.js` (which
  runs in the browser and in Node). Full mapping-rule validation for
  templates; history-transition rules for pending items; digest rules
  for history entries.
- `apps/dashboard/backup.js`: schema v15 accepted; the three arrays
  required at v15; `includesLedgerImportTemplates` /
  `includesLedgerPendingReviewQueue` /
  `includesLedgerReconciliationHistory` flags; counts in
  `summarizeValidatedBackup`.
- `scripts/dashboard/workspace-database.mjs`: `SCHEMA_VERSION = 15`;
  `migrateSchemaV14` copied from the v13 pattern (pre-migration
  `.pre-v15-` recovery artifact, 0600); `validateWorkspacePayload`
  requires exactly v15; save/backup counts extended.
- `scripts/dashboard/ledger-persistence.mjs` (new): server repository.
  Thin wrappers over the model functions; storage is `saveWorkspace`
  with `expectedUpdatedAt` (409 on mismatch — no new concurrency
  mechanism).
- `scripts/dashboard/serve.mjs`: routes under `/api/v1/ledger/…`
  (see contract below). Loopback-only, strict parse, `RangeError` →
  400, `WorkspaceConflictError` → 409.
- `apps/dashboard/app.js`: storage keys, read helpers, health flags,
  payload build, file export, file import, `hasBrowserWorkspaceData`,
  hydration on load.

## v15 contract (for the backup / dashboard / consistency agents)

- **Payload keys:** `ledgerImportTemplates`,
  `ledgerPendingReviewQueue`, `ledgerReconciliationHistory` — arrays,
  required at schema v15, must be present (possibly empty) in every
  stored snapshot and every v15 backup file. v1–v14 backups restore
  unchanged (new collections start empty after migration).
- **Collection schema versions:** all three are model schema v1.
- **Size caps:** the whole workspace stays under the existing 10 MiB
  cap; each model collection additionally enforces its own 10 MiB cap
  on standalone documents.
- **Routes** (all under the operator-token gate and loopback check,
  same as `/api/v1/workspace`):
  - `GET /api/v1/ledger/collections` → `{ templates, pendingReviewItems, reconciliationEntries, updatedAt }`
    (also the hydration + backup read path).
  - `GET /api/v1/ledger/templates` → `{ templates, updatedAt }`
  - `POST /api/v1/ledger/templates` — body `{ template, expectedUpdatedAt }`
    (template fields without `templateId`/`createdAt` are rejected;
    duplicate id or identical provider mapping → 400).
  - `PUT /api/v1/ledger/templates/:templateId` — body `{ changes, expectedUpdatedAt }`
    (update-by-supersede; same id, new `updatedAt`; unknown id → 404).
  - `GET /api/v1/ledger/pending-review` → `{ items, updatedAt }`
  - `POST /api/v1/ledger/pending-review` — body `{ item, expectedUpdatedAt }`
    (candidate is a canonical ledger record; duplicate itemId → 400).
  - `POST /api/v1/ledger/pending-review/:itemId/approve|reject|withdraw` —
    body `{ by, note?, at?, expectedUpdatedAt }` (illegal transition → 400,
    unknown id → 404; each transition appends one audit entry).
  - `POST /api/v1/ledger/pending-review/commit` — body
    `{ committedBy, expectedUpdatedAt, note? }` (commits approved items
    through the import gate; gate-rejected items stay `approved` with
    the reason in the response; returns `{ committed, rejected }`).
  - `GET /api/v1/ledger/reconciliation-history` → `{ entries, updatedAt }`
  - `POST /api/v1/ledger/reconciliation-history` — body
    `{ entry, expectedUpdatedAt }` (`entry` carries `reportText`;
    the server computes the SHA-256 digest; duplicate entryId or
    duplicate run → 400).
- **409 semantics:** every mutating route requires `expectedUpdatedAt`
  (the `updatedAt` from the last read, or `null` when no snapshot
  exists). A stale value → 409 with the workspace-conflict message and
  no write. The browser's `PUT /api/v1/workspace` keeps the same rule
  for the whole snapshot.
- **Audit:** pending-review audit history is append-only inside each
  item (`history[0]` is always `created`); every transition appends
  exactly one entry. Reconciliation history is append-only; entries
  are never edited or deleted. Templates have no delete: supersede
  by update.
- **Money:** integer paise throughout; the pending-review candidate is
  re-validated as a canonical ledger record on every read.
