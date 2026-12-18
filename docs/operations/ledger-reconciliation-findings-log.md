# Ledger reconciliation findings log — operator note (cycle 4, 2026-11-30)

> **Current state (2026-12-12):** reconciliation findings are also persisted as server reconciliation runs (`ledgerReconciliationRuns`) with correction-proposal generation from findings. See README.md and `.ai/PROJECT_STATE.md` (top section).


## What it is

The findings log is the durable, append-only record of periodic
investment-ledger reconciliation checks. Each check is one entry with
its status, counts and the full findings snapshot. It records findings
only: it never auto-corrects, and it has no delete, prune, expire,
remove or clear operation. A finding that was resolved stays recorded
at its check, beside the later clean check.

Implementation: `LedgerReconciliationFindingsLog` in `@pfo/reports`
(`packages/reports/src/LedgerReconciliationFindingsLog.ts`).

## Where it lives

- **Dashboard (durable home):** localStorage key
  `pfo-os.ledger-reconciliation-findings-log.v1`, shown in the
  "Reconciliation findings log" section (private workspace only).
  The view is read-only: it never runs a check and never edits,
  resolves or deletes an entry.
- **Text form:** `serializeLedgerReconciliationFindingsLog` /
  `parseLedgerReconciliationFindingsLog` move a log to and from JSON
  (10 MiB limit). Parsing validates strictly — unknown fields at the
  log, entry and finding levels, invented finding kinds, forbidden
  kind/category pairings, recomputed counts, entry checksums and
  content-bound check ids are all refused. Nothing is repaired.
- **Printable form:** `renderLedgerReconciliationFindingsLogHtml`
  renders a validated log as a self-contained, script-free page.

## How to record a check

1. Run a reconciliation check with `@pfo/reports`
   (`createInvestmentLedgerReconciliationReport`) and append it to
   the log (`appendReconciliationCheckToLog`).
2. In the dashboard, paste the resulting log JSON (or a log file)
   into the "Record a findings log" form and submit.

The pasted log must **extend** the stored log: same source and
creation time, with every stored check present unchanged. A log that
drops, reorders or rewrites a stored check is refused, as is a log
from a different source. Pasting the same log twice records nothing
new.

## Export and recovery

- Download the stored log as JSON or spreadsheet-safe CSV from the
  section. The CSV has one row per finding (one row per finding-less
  check), with formula-like text neutralized.
- If the stored log ever fails validation, the dashboard shows the
  error, changes nothing, and offers "Download stored text (as
  saved)" so the text can be recovered. Restore the log from a
  backup; a stored log that fails validation cannot be repaired from
  the dashboard view.
- The findings log is not yet included in the workspace backup /
  restore bundle; keep a copy of the exported JSON with backups
  until that is wired in.

## Related hardening (same cycle)

- Ledger import previews now carry a `previewChecksum` over the full
  export record of every candidate plus errors and duplicate groups;
  both commit paths (strict and partial/resume) recompute it and
  refuse a preview changed after previewing.
- `duplicateCandidateCount` now counts candidate events only: an
  against-existing duplicate group no longer counts the existing
  ledger transaction as a candidate.
- CSV round-trip fidelity: a text value starting with a single quote
  is now escaped on export (the quote is the escape, so a literal
  leading quote is no longer lost), and quantities are written in
  plain decimal notation, so a tiny fractional quantity such as
  `0.0000001` re-imports instead of failing as exponent notation.
- `verifyInvestmentLedgerRoundTrip` checks a ledger's JSON and CSV
  round-trips end to end and fails closed on any drift.
