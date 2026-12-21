# Ledger statement import & reconciliation — operator note (Mission 6, 2026-11-30)

> **Current state (2026-12-12):** this Mission 6 note describes the domain path. The product workflow is now wired end to end: the dashboard Ledger import workspace (preview, partial commit, resume, history) and server-backed statement reconciliation with persisted runs and correction proposals generated from findings. See README.md and `.ai/PROJECT_STATE.md` (top section).

## What it is

The complete Workflow B path for the investment ledger: a broker or
bank statement CSV is mapped onto the ledger, previewed before
anything is committed, validated, duplicate-checked and committed;
the statement is then compared against the ledger to find missing
transactions, extra ledger entries and amount disagreements; and each
discrepancy is resolved through a correction proposal with a full
audit history — never by editing a historical record.

Implementation:

- Statement mapping — `InvestmentStatementImport` in `@pfo/models`
  (`packages/models/src/investments/InvestmentStatementImport.ts`).
- Statement-vs-ledger comparison — `StatementLedgerComparison` in
  `@pfo/reports`
  (`packages/reports/src/StatementLedgerComparison.ts`).
- Correction proposals — `LedgerCorrectionProposal` in `@pfo/models`
  (`packages/models/src/investments/LedgerCorrectionProposal.ts`).
- Import-outcome-report collection and backup bundle v3 —
  `InvestmentLedgerImportOutcomeCollection` in `@pfo/models`
  (`packages/models/src/investments/InvestmentLedgerImportOutcomeCollection.ts`)
  and `BacktestDatasetStore` in `@pfo/backtesting`
  (`packages/backtesting/src/storage.ts`).
- Dashboard review surface — `apps/dashboard/ledger-correction-proposals.js`
  and `apps/dashboard/ledger-correction-proposals-workspace.js`
  ("Correction proposals" section, private workspace only).

The canonical import, partial import with resume, reconciliation
report and findings log it builds on are unchanged: see
`docs/operations/ledger-reconciliation-findings-log.md` and the
`InvestmentLedgerImportExport` / `InvestmentLedgerImportRecovery`
modules.

## 1. Map a statement

A statement CSV never uses the ledger's canonical layout, so the
operator supplies a `StatementFieldMapping` naming, for every ledger
field, the statement column it comes from — plus the fixed account
and currency for the whole statement (no FX conversion is ever
performed) and the statement's date format (`iso`, `yyyy-mm-dd`,
`dd-mmm-yyyy`, `dd/mm/yyyy`, `dd-mm-yyyy`). Every header column must
be mapped or explicitly listed in `ignoredColumns`; an unmapped
column is refused, never silently dropped. A column may feed at most
one ledger field.

- **Type:** exactly one of `typeColumn` (source text resolved through
  `typeValues`, e.g. `DIVIDEND` → `Dividend`) or `sideColumn`
  (buy/sell indicator, default `BUY`/`SELL`).
- **Amount:** exactly one source — a signed amount column, a
  debit/credit column pair (debit is cash out, credit is cash in), or
  quantity × unit price for a pure trade file (sign from the side).
  Amounts are decimal rupees in the statement and become integer
  paise in the ledger: Indian grouping commas, a `₹` symbol and
  parenthesised negatives are accepted; anything that is not a whole
  number of paise is refused, never rounded.
- **Dates:** statement dates parse to canonical UTC-midnight
  instants. Statements carry no ledger `recordedAt`: every candidate
  gets the caller-supplied `recordedAt` (the import time).
- **Identity:** statements carry no ledger ids. A candidate's id is
  derived deterministically from account and external reference
  (`stmt:<accountId>:<externalReference>`), so re-importing the same
  statement hits the duplicate gate instead of double-counting. That
  is why the external-reference column is required: a row with no
  reference cannot be deduplicated and is refused.

`previewStatementImport` maps each row and runs the strict canonical
preview over the mapped rows, so duplicate detection, preview
checksums and the commit gates all apply unchanged. A row with an
unparseable date, an unknown type value, a non-whole-paise amount or
a missing required cell is reported in `mappingErrors` with its
source row number and excluded from the preview — never guessed,
never silently dropped. Committing uses the existing
`commitInvestmentLedgerImportPreview` /
`commitInvestmentLedgerImportPartial` functions on
`result.preview`; the mapping errors stay visible in the result and
must be fixed in the source and re-previewed.

## 2. Compare the statement against the ledger

`compareStatementToLedger` takes the mapped statement transactions
and the ledger over an explicit inclusive date window and reports,
per statement row:

- `matched` — same external reference and same amount in paise, or
  identical business fields.
- `missing-from-ledger` — no ledger counterpart. This is the finding
  a correction proposal is built from.
- `amount-mismatch` — same reference, different amount, with the
  difference in paise stated.
- `suspected-match` — the reference differs only by case or
  surrounding whitespace; reported, never auto-matched.
- `extra-in-ledger` — a ledger transaction inside the window with no
  statement row.
- `netted-to-zero` — a basis transaction whose append-only amount
  corrections net it to exactly zero, with no counterpart on the
  other side. Reported for audit, not a finding: the statement
  correctly omits an event that economically cancels.

Append-only amount corrections (`correctionOfTransactionId`) are
netted into their basis transaction before matching, on both sides,
so a discrepancy an owner-approved correction already resolved is
not reported again as an `amount-mismatch` plus a false
`extra-in-ledger` duplicate. Rows name the basis transaction and
list the folded correction ids, and amounts are the net paise
values. Correction links are validated fail-closed: an in-scope
correction whose basis is absent, corrects another correction, or
mismatches the basis account, instrument, currency, event date or
type (Purchase/Sale quantity corrections excepted) refuses the
comparison, as do a trade correction at a different unit price
than its basis and corrections driving the net quantity negative.

Ledger transactions outside the window are out of scope, and a
statement row outside the window refuses the comparison instead of
comparing a partial period. The comparison serializes to JSON
(`serializeStatementLedgerComparison` /
`parseStatementLedgerComparison`, strict validation, recomputed
counts) and renders as HTML or spreadsheet-safe CSV
(`renderStatementLedgerComparisonHtml` /
`renderStatementLedgerComparisonCsv`). It is schema version 2;
version 1 comparisons, which did not net corrections, are refused
on parse — re-run the comparison to regenerate them.

## 3. Propose, review, apply — never edit

A correction proposal (`createLedgerCorrectionProposal`) records the
finding it answers (`sourceKind` + `sourceReference`), the action and
the reason. Two actions exist:

- `add-transaction` carries a full candidate transaction — for
  example the missing statement row, via
  `proposeMissingStatementTransaction`. Applying it commits the
  candidate through the import gate, so duplicate detection and the
  sign/consistency checks all apply; the original transaction, if
  one existed, is untouched.
- `flag-for-review` carries no candidate and only records that a
  finding needs a human decision (for example an amount mismatch,
  where inventing a compensating amount would be a financial
  assumption). It can never be applied.

Lifecycle, enforced by every transition function and by the
validator: `proposed` → `approved` → `applied`, with `rejected` and
`withdrawn` as terminal exits. The audit history is append-only
inside a proposal: every status change appends an entry (`at`, `by`,
`action`, optional `note`), starting with `created`, and a history
that was rewritten — a dropped entry, a changed reviewer, an
`applied` before `approved`, anything after a terminal action —
fails validation. A proposal whose candidate the ledger rejects
stays `approved`, so the operator can resolve the conflict and
apply again.

Proposals live in a `LedgerCorrectionProposalLog` (JSON, recomputed
counts, unique proposal ids). In the dashboard ("Correction
proposals", private workspace only) the log is imported, listed with
candidate summaries, and approved / rejected / withdrawn with the
reviewer's name recorded on each decision; it exports as JSON or
spreadsheet-safe CSV. Importing a log must keep every stored
proposal's immutable fields unchanged and its audit history as a
prefix — a log that drops or rewrites a stored proposal is refused.
Applying a proposal happens in the ledger workflow, never from the
dashboard.

## 4. Import outcomes in the backup bundle (format version 3)

Partial-import outcome reports now have a durable home. An
`InvestmentLedgerImportOutcomeCollection` is the append-only
collection of outcome reports for a source (one JSON document,
10 MiB limit, recomputed counts). One import session (source, parse
time, `sessionChecksum`) produces a report per partial commit /
resume / re-run, each covering every submitted row; an exact
duplicate report (same session and `committedAt`) is refused, and
reports of one session must describe the same submitted rows.
Collection committed/skipped counts are each row's final outcome
across its session's reports — never a sum over reports, which
would double-count rows across a partial commit and its resume.
Collections stored with the old per-report-sum counts still
validate and restore; the next append rewrites final-outcome
counts.
`BacktestDatasetStore.saveImportOutcomeReports()` /
`loadImportOutcomeReports()` persist it beside the catalog as
`import-outcome-reports.json` (owner-only 0600, atomic staging +
rename); a replacement must extend the stored collection, so saving
can only append reports. `BacktestDatasetWorkspace` exposes the same
two methods.

Backup bundle format version 3 adds a digest-listed
`importOutcomeReports` manifest entry (file, collection schema
version 1, SHA-256, byte length, report/committed/skipped counts).
`createBackup` bundles the stored collection when one exists;
`restoreBackup` verifies it before publishing (digest, strict
parse, manifest counts) and publishes it before the catalog, so an
interrupted restore rolls it back. `checkIntegrity()` validates the
stored collection and reports its state; a tampered stored
collection blocks backup. Format-version-1 and -2 bundles still
restore, with no stored outcome reports, and the catalog schema
version is unchanged (the collection is a bundle file, not a
catalog row).

## What is still not here

- No broker-specific statement layouts are blessed: the mapping
  engine is generic and every layout is an explicit operator mapping.
  A layout that needs a field the engine cannot express (for
  example a statement that nets fees into the trade amount instead
  of listing them separately) is refused at the row level — record
  fees and taxes as separate events.
- No automatic correction: an amount mismatch never generates a
  compensating transaction on its own. It is flagged for review, and
  the operator proposes the correction explicitly.
- No delete, prune or expire operation exists for proposals, outcome
  reports or findings-log entries; keep-all until the retention
  policy is approved. No automatic restore activation.
