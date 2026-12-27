# Ledger import templates, spreadsheet import & pending review — operator note (Mission 7, 2026-12-01)

> **Current state (2026-12-24):** import templates execute through the dashboard Ledger import workspace for statement CSV and statement spreadsheet (`.xlsx`, first sheet, header in row 1) alike: template mapping, preview with spreadsheet row numbers, duplicate classification, partial commit, checksum-bound resume and corrected-file re-preview. See README.md.


## What it is

The Workflow B path grows three operator-facing pieces on top of the
Mission 6 statement import: saved import templates, spreadsheet
(`.xlsx`) statements, and a pending-review queue between preview and
commit. Alongside them, dividend & interest reconciliation and an
append-only reconciliation history close the remaining gaps in the
ledger as the system of record. Nothing here edits a historical
transaction: corrections still go through `LedgerCorrectionProposal`,
and there are no delete, prune or expire APIs anywhere in this work.

Implementation:

- Import templates — `LedgerImportTemplate` in `@pfo/models`
  (`packages/models/src/investments/LedgerImportTemplate.ts`).
- Spreadsheet import — `LedgerSpreadsheetImport` in `@pfo/models`
  (`packages/models/src/investments/LedgerSpreadsheetImport.ts`),
  built on `@e965/xlsx@0.20.3` (pinned exact). The npm `xlsx`
  package stops at 0.18.5, which carries two HIGH advisories with no
  npm fix (GHSA-4r6h-8v6p-xvw6 prototype pollution, GHSA-5pgg-2g8v-p4x9
  ReDoS); `@e965/xlsx@0.20.3` is the vendor's 0.20.3 build republished
  to npm, verified byte-identical to the official SheetJS CDN tarball
  except for the package name and README, and it audits clean. See the
  note at the top of `LedgerSpreadsheetImport.ts`.
- Pending review — `LedgerPendingReview` in `@pfo/models`
  (`packages/models/src/investments/LedgerPendingReview.ts`).
- Dividend & interest reconciliation —
  `LedgerIncomeReconciliationReport` in `@pfo/reports`
  (`packages/reports/src/LedgerIncomeReconciliationReport.ts`).
- Reconciliation history — `LedgerReconciliationHistory` in
  `@pfo/models`
  (`packages/models/src/investments/LedgerReconciliationHistory.ts`).
- Unified transaction view — `LedgerUnifiedTransaction` in
  `@pfo/models`
  (`packages/models/src/investments/LedgerUnifiedTransaction.ts`).
- End-to-end evidence —
  `packages/reports/tests/LedgerImportReconciliationEndToEnd.test.ts`
  (template → workbook → preview → review → commit → holdings/cash
    - income reconciliation → history → export round-trip, all on
      synthetic data with hand-computed figures).

The Mission 6 pieces are unchanged: statement mapping and the
canonical import gate (`InvestmentStatementImport`,
`InvestmentLedgerImportExport`), statement-vs-ledger comparison
(`StatementLedgerComparison`), correction proposals
(`LedgerCorrectionProposal`), the holdings/cash reconciliation
report (`InvestmentLedgerReconciliationReport`), the findings log
(`LedgerReconciliationFindingsLog`) and the duplicate report
(`InvestmentLedgerDuplicateReport`). See
`docs/operations/ledger-statement-import-reconciliation.md` and
`docs/operations/ledger-reconciliation-findings-log.md`.

## 1. Import templates

A template saves one operator-defined `StatementFieldMapping` under
a name, so a repeat statement from the same provider is imported
with the same mapping every time instead of being re-typed. The
mapping itself is validated exactly as a one-off mapping is (header
columns aside: a template is not bound to one file's headers).

- A template names a `providerId` and `providerName` for display
  only. **No broker-specific layout is blessed or shipped.** The
  operator defines the mapping from the statement they actually
  hold; a template that claims to be "the Zerodha layout" or "the
  HDFC layout" does not exist in this codebase and must not be
  invented by filling in a guessed column set.
- Updating a template supersedes it: same `templateId`, new
  `updatedAt`/`updatedBy`, and the collection keeps one entry per
  id. The old mapping is not retained as history — if the old
  mapping matters, keep the old template under a new id instead.
- A collection refuses a duplicate `templateId` and refuses two
  templates with the same provider and the same mapping. The stored
  `templateCount` is recomputed on parse, so a hand-edited count is
  refused rather than trusted.

## 2. Spreadsheet import

`previewSpreadsheetStatementImport` reads an `.xlsx` workbook and
runs it through exactly the same mapping, preview and commit gates
as a CSV statement — a spreadsheet is a different container for the
same statement, not a different import path. The first sheet is used
unless `sheetName` names another.

- **Cells:** numbers become exact decimal text; Excel dates become
  `yyyy-mm-dd` from their local calendar components; booleans become
  `TRUE`/`FALSE`; empty cells become `''`. A formula cell is used
  only through its cached value — formulas are never evaluated — and
  a formula with no cached value is refused, as is any error cell.
- **CSV conversion:** the grid is rendered to CSV text with the
  same formula-safe quoting as the canonical ledger exporter, except
  that a plain decimal number is rendered bare: the statement
  parser reads amounts as plain decimals, so a negative amount must
  never arrive carrying the formula marker (`'-15002.5` is refused
  by the amount parser). Non-numeric text keeps the marker.
- **Limits (mirroring the CSV importer):** 10 MiB, 100,000 data
  rows, 256 columns, 32 sheets. Input that is not a ZIP archive is
  refused as "not a readable .xlsx workbook" — the reader would
  otherwise parse plain text as a one-cell CSV workbook.
- A repeat import is idempotent in the same way a CSV repeat is:
  the preview reports every repeated row in
  `duplicateCandidateCount` / `duplicateGroups`, and committing the
  repeat adds nothing — each repeated candidate is rejected at
  commit with an explicit reason (`duplicate-id` or
  `duplicate-external-reference`). `validCount` still counts rows
  that parsed; duplicates are a commit decision, not a parse
  failure.

## 3. Pending review

`createPendingReviewQueueFromPreview` holds every valid preview
candidate for review before anything reaches the ledger. Each item
carries the candidate as a canonical ledger record (re-validated on
read), the source name, source row, template and batch ids, a status
and an append-only history.

- Lifecycle: `pending` → `approved` → `applied`. `rejected` and
  `withdrawn` are terminal. Every transition appends a history
  entry; the first entry must be `created` at the item's `createdAt`
  by its `createdBy`, history timestamps never go backwards, and the
  status must match the history. A tampered history is refused on
  parse.
- `commitApprovedPendingReviewItems` commits approved items as one
  batch through `importInvestmentTransactions` — the same gate a
  direct preview commit uses. Committed items become `applied` with
  the ledger transaction id and timestamp. An item the gate rejects
  (for example a duplicate approved twice) **stays `approved`** and
  the rejection reason is reported in the commit result — it is
  never swallowed, and it is never silently dropped from the queue.
- The queue is a JSON document with recomputed counts. There is no
  delete: withdrawing an item is a status change with history, not a
  removal.

## 4. Dividend & interest reconciliation

`createLedgerIncomeReconciliationReport` compares ledger Dividend
and Interest transactions against expected income entries for an
inclusive window, by account, instrument, type and currency.

- A ledger transaction counts only when its `date` is inside the
  window **and** its `recordedAt` is not after the window end —
  the same bitemporal rule the holdings/cash report uses. Income
  dated inside the window but recorded after it is reported as
  excluded, not as missing.
- Expected entries are validated: known account and instrument,
  currency matching the account, non-negative integer paise.
  Duplicate expectations for one scope are `ambiguous-expected`,
  and mixing account-level and instrument-level expectations for
  one account/type/currency is refused as ambiguous — the same
  income would be counted twice.
- Comparisons are `matched`, `mismatch` (with the paise
  difference), `missing-expected` (expected with no ledger income)
  and `unexpected-ledger` (ledger income with no expectation).
  Equal zeros are `matched`, not missing. Ledger transactions
  naming an unknown account/instrument, in the wrong currency, or
  with a non-whole-paise amount are findings and are excluded from
  the sums, never rounded into them.
- The report renders as script-free HTML and spreadsheet-safe CSV,
  and serializes to JSON with recomputed totals, so a hand-edited
  difference is refused on parse.

## 5. Reconciliation history

`LedgerReconciliationHistory` is the append-only record of
reconciliation runs, one entry per run, for the `holdings-cash`,
`income` and `statement-comparison` report kinds. Each entry
carries the run's status and counts plus a `reportDigest`: the
lowercase 64-hex SHA-256 of the canonical serialized report text,
so a later reader can prove the recorded counts describe the exact
report that was run.

- Recording the same run twice (same digest, source and as-of) is
  refused, as is a duplicate entry id. Counts are recomputed on
  parse; a hand-edited count is refused.
- History is evidence, not a second ledger: it records that a
  reconciliation ran and what it found. It never changes a
  transaction and never stands in for the ledger itself.

## 6. Unified transaction view

`LedgerUnifiedTransaction` is a read-only projection over the
investment ledger and the durable store's cash-movement rows — not
a second source of truth. It gives one sorted list (by date, then
`recordedAt`, then id) and per-account/currency summaries
(in/out/net, integer paise) for views that need both sides of a
settlement together.

- Investment events project their signed cash amount to integer
  paise; cash movements are signed by direction. Sign rules are
  validated (Purchase/Fee/Tax negative, Sale/Dividend/Interest
  positive); a cash view must not carry an `instrumentId`.
- A cash account's currency is supplied by the caller through a
  map; an unknown account is refused — fail closed, never guessed.
  The summary keeps investment and cash sources separate so a
  settlement is not double-counted: the same money appears once as
  the investment event and once as the cash movement, and the
  summary reports both lines.

## 7. Persistence (Mission 8, 2026-12-01)

- **Workspace schema v16 (v15 in Mission 8).** The three collections live in the same
  workspace snapshot as every other collection — there is no second
  store. Payload keys: `ledgerImportTemplates`,
  `ledgerPendingReviewQueue`, `ledgerReconciliationHistory` (arrays;
  each collection's own schema version is 1). `scripts/dashboard/workspace-database.mjs`
  migrates v14 → v15 transactionally, writing a protected
  `.pre-v15-*.json` recovery artifact first (and v15 → v16 the same way,
  with a `.pre-v16-*.json` artifact for the five Mission 9 collections);
  the collections start empty — nothing was ever persisted, so no old data
  is migrated. `apps/dashboard/backup.js` accepts schema v15 and v16,
  requires the three arrays at v15 and v16, and defaults them to empty
  for v14 and earlier (an
  older backup never invents templates, a queue, or history). Backup
  bundles v1–v3 remain restorable.
- **Server routes** (`scripts/dashboard/serve.mjs`, loopback-only,
  strict parse, 10 MiB body cap): `GET /api/v1/ledger/collections`
  (all three + `updatedAt`); `GET /api/v1/ledger/templates` and
  `POST /api/v1/ledger/templates` (`{ template, expectedUpdatedAt }`);
  `PUT /api/v1/ledger/templates/:templateId`
  (`{ changes, expectedUpdatedAt }`, update-by-supersede, `providerId`
  cannot change); `GET /api/v1/ledger/pending-review` and
  `POST /api/v1/ledger/pending-review` (`{ item, expectedUpdatedAt }`);
  `POST /api/v1/ledger/pending-review/:itemId/approve|reject|withdraw`
  (`{ by, note?, at?, expectedUpdatedAt }`); `POST
  /api/v1/ledger/pending-review/commit`
  (`{ committedBy, note?, expectedUpdatedAt }`, returns
  `{ committed, rejected, updatedAt }`); `GET /api/v1/ledger/reconciliation-history`
  and `POST /api/v1/ledger/reconciliation-history`
  (`{ entry, expectedUpdatedAt }`; the server computes the SHA-256
  digest from `reportText`). Every mutating route requires
  `expectedUpdatedAt` (the `updatedAt` from the last read, or `null`
  when no snapshot exists); a stale value returns **409** and no
  write happens. Unknown ids return 404; illegal transitions and
  domain violations return 400. A commit that cannot apply an item
  leaves it `approved` with a reason — it never silently drops it.
  A candidate whose account or instrument is unknown is refused at
  creation (400) and again at commit.
- **Browser mirrors.** The dashboard keeps the collections in
  localStorage under `pfo-os.ledger-import-templates.v1`,
  `pfo-os.ledger-pending-review.v1` and
  `pfo-os.ledger-reconciliation-history.v1`, validated on read by
  the JS mirrors `apps/dashboard/ledger-import-templates.js`,
  `ledger-pending-review.js` and `ledger-reconciliation-history.js`
  (the browser cannot import the TS models, so the validators are
  duplicated in JS exactly as the ledger validators are). An
  unreadable stored collection pauses export and database save
  rather than being repaired. On load, when all three mirrors are
  absent, the dashboard hydrates them from
  `GET /api/v1/ledger/collections` (re-run on database refresh); a
  failed hydration pauses export/save with a clear message. Older
  backups restore without the collections and preserve the existing
  mirrors; a `PUT /api/v1/workspace` save whose ledger arrays are
  empty while the stored ones are non-empty keeps the stored arrays
  (clobber protection, only when `expectedUpdatedAt` matches).
- **Audit.** Every route writes a server audit event:
  `LEDGER_TEMPLATE_CREATE`, `LEDGER_TEMPLATE_UPDATE`,
  `LEDGER_PENDING_REVIEW_CREATE`, `LEDGER_PENDING_REVIEW_TRANSITION`,
  `LEDGER_PENDING_REVIEW_COMMIT`, `LEDGER_RECONCILIATION_HISTORY_APPEND`.

## What is still not here

- **Dashboard surface.** There is no dashboard UI for templates or
  the pending-review queue in this increment; that is the
  dashboard/UX workstream's area. The domain modules and their
  JSON documents are ready for it to read.
- **Broker presets.** None, by design (see §1).
- **Live data.** Every fixture in the tests is synthetic and
  labelled as such. No broker, bank or market data was used.
