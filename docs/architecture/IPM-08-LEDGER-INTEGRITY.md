# IPM-08 — Ledger Integrity: Duplicate Detection on Transaction Import

**Status:** Implemented in the ledger worktree (branch `mission/ledger-integrity`), awaiting integration and CI on the merged branch
**Decision date:** 2026-11-30
**Scope:** `packages/models`, `packages/reports`, `apps/cli` only. No persistence, dashboard, backtesting, or calculator changes.

## Gap chosen and evidence

**Chosen gap: (a) duplicate detection on transaction import.**

Evidence that the gap was real and reproducible, found by inspection before implementing:

- `InvestmentTransaction` (`packages/models`) validates a single event only
  (sign, trade arithmetic, currency, timestamps). Nothing in scope owned a
  collection of transactions, a fingerprint, or any import path for them:
  a repo-wide search for `duplicate|reconciliation|ledger` across
  `packages/models`, `packages/reports` and `apps/cli` found duplicate
  handling only for portfolio position ids and dashboard-backup record ids —
  never for transactions.
- The FIFO analysis (`packages/analytics`, out of scope) asserts only unique
  transaction **ids**. A re-imported row with a fresh UUID but identical
  business fields passes that check and is double-counted in quantity and
  cash. Two `InvestmentTransaction`s with different ids and identical
  account / instrument / type / date / cash amount / quantity / unit price
  both constructed successfully, and no API in scope could tell them apart.

**Why not (b) or (c):**

- (b) Reconciliation completeness — broker-statement reconciliation already
  exists as IPM-05 (`docs/architecture/IPM-05-STATEMENT-RECONCILIATION.md`),
  including duplicate-statement references, ambiguous matches, and
  unmatched rows, implemented in analytics/persistence/dashboard. A second
  cash-plus-holdings tie-out in this scope would duplicate that contract
  and would need market valuations and cash balances that do not exist in
  `packages/models`. Not a gap.
- (c) Import-validation hardening — transaction construction validation was
  already thorough (sign, arithmetic, currency, timestamps). The missing
  piece was not per-row validation but cross-row identity, which is (a).

## Decision

Add a duplicate-detection and import gate in three layers. Nothing is
auto-corrected, nothing is deleted, and no existing record is mutated.

### 1. Identity: exact-match fingerprint (`packages/models`)

`investmentTransactionFingerprint(tx)` is a deterministic canonical key
over account, instrument, type, date (ISO-8601 UTC), currency, cash amount,
quantity, unit price, and external reference. Ledger id, `recordedAt`,
cash-account linkage, and notes are provenance, not identity, and are
excluded — a re-imported row gets a fresh id and `recordedAt` but keeps the
same fingerprint.

There is **no tolerance** in identity: a one-paise difference is a
different event. The 0.01 comparison tolerance in IPM-05 is for matching
external statement rows, not for deciding whether two ledger events are
one event.

### 2. Classification: hard duplicates vs suspected duplicates

`detectDuplicateInvestmentTransactions(transactions)` returns groups, each
transaction in at most one group (strongest classification wins), sorted
deterministically so results do not depend on input order:

| Classification                 | Meaning                                                                                                                                                                      | Treatment                                                                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `duplicate-id`                 | Same ledger id more than once.                                                                                                                                               | Always an error.                                                                                                                                    |
| `duplicate-external-reference` | Same non-empty external reference more than once within one account. Broker references identify one event. The same reference in a different account is **not** a duplicate. | Always an error.                                                                                                                                    |
| `suspected-identical-fields`   | Every business field matches, ids differ, no reference shared.                                                                                                               | Suspicion, not proof. A household can legitimately buy the same quantity at the same price on the same day twice. Reported, never silently counted. |

### 3. Append-only ledger and import gate (`packages/models`)

- `InvestmentLedger` is an immutable, append-only collection: `append`
  returns a new ledger; there is no delete or update API, so a correction
  is a new event, never a rewrite. Construction and `append` reject hard
  duplicates (repeated id or account-scoped external reference) with an
  explicit `RangeError` naming the offending id/reference.
- `InvestmentLedger` deliberately **allows** suspected identical-field
  pairs to be appended: legitimate repeated trades exist, and the ledger
  must be able to hold history that was reviewed and accepted. Detection
  and the import gate report them.
- `importInvestmentTransactions(existingLedger, candidates, options)`
  validates candidates one by one. A malformed candidate is reported as a
  rejection (`invalid-transaction`, with the constructor's reason) and does
  not abort the rest of the batch. Hard duplicates and, by default,
  suspected duplicates are rejected with an explicit reason; the input
  ledger is never mutated. Options require `sourceName` (provenance: where
  the candidates came from) and an explicit `importedAt` timestamp.
  Accepting suspected duplicates requires `allowSuspectedDuplicates: true`
  **and** `reviewedBy` — a named human reviewer who confirmed they are
  distinct events. Accepted-with-review transactions are listed separately
  in the result (`acceptedWithReview`, `suspected` with disposition
  `accepted-with-review`).
- `InvestmentLedger.cashTotal(currency)` sums signed cash in **integer
  minor units** (paise for INR) so totals are exact, and fails closed
  instead of silently rounding: an amount that is not a whole minor unit
  throws naming the offending transaction. Amounts in other currencies are
  ignored; no FX conversion is performed. Whole-minor-unit enforcement
  applies to totals only — `Money` itself and transaction construction keep
  their existing contract, so no existing valid data is newly rejected.

### 4. Duplicate report (`packages/reports`)

`createInvestmentLedgerDuplicateReport({ transactions, detectedAt, sourceName })`
produces a versioned (`schemaVersion: 1`), serializable report with
`transactionCount`, `duplicateGroupCount`, `affectedTransactionCount`,
`excessTransactionCount` (sum of `count - 1` per group: the minimum number
of double-counted events), and `status` (`clean` | `duplicates-found`).
Validation recomputes every count, so a hand-edited report claiming
`clean` while listing groups is rejected. `renderInvestmentLedgerDuplicateReportHtml`
renders a self-contained, script-free, HTML-escaped report with a
fail-closed banner when duplicates are found. This required adding
`@pfo/models` as a runtime dependency of `@pfo/reports` (previously a
devDependency) and a `../models` project reference in
`packages/reports/tsconfig.json`.

### 5. CLI gate (`apps/cli`)

`pfo-report check-duplicates --input <transactions.json> --output <report.html>
[--generated-at <UTC timestamp>] [--force]` parses a versioned envelope
(`schemaVersion` 1, `sourceName`, `transactions` in `InvestmentTransaction`
shape; canonical UTC timestamps; unknown fields rejected), writes the
duplicate report, prints a one-line summary, and exits **0** when clean,
**1** when any duplicate group is found — so an import can be gated on it.
Malformed rows fail the parse with a path-qualified reason and no report
is written. Example fixture: `apps/cli/examples/sample-transactions.json`
(synthetic data only: one suspected pair, one hard reference duplicate,
one legitimate same-trade-different-day).

## What this does not do

- No persistence or schema change: no SQLite collection, no migration, no
  backup-format change. A persistence contract for the ledger (if wanted)
  is a separate decision; this layer is pure domain/report/CLI and works
  on whatever transaction list the caller supplies.
- No broker connection, CSV/PDF parsing, or column guessing. Import input
  is the explicit JSON contract above; broker-specific formats need an
  explicit mapping step (as in IPM-05).
- No auto-correction, auto-merge, or deletion of suspected duplicates.
- No cash/holdings tie-out, valuation, cost-basis, tax, or FX work.
- No change to `InvestmentTransaction` validation, `Money`, FIFO analysis,
  or statement reconciliation (IPM-05).

## Limitations and open decisions

1. **Suspected duplicates need a human.** The gate cannot distinguish a
   re-import from a legitimate repeated trade when neither row carries an
   external reference. The `reviewedBy` override is the escape hatch; the
   open question for the owner is whether reviewed acceptances should also
   be persisted as an audit record alongside the ledger (no persistence
   exists in this scope to hold one).
2. **External references are only as good as the source.** A broker that
   reuses references across events, or an import that drops them, weakens
   the hard-duplicate tier to the suspected tier. Importers should preserve
   `externalReference` whenever the source provides one.
3. **One-sided references cannot prove duplication.** Two rows with
   identical fields where only one carries a reference are not grouped:
   the fingerprints differ. Statement reconciliation (IPM-05) is the tool
   for matching those against broker evidence.
4. **Cash totals are per-currency and ignore other currencies.**
   Cross-currency ledgers need an explicit FX decision; none is made here.
5. **No case-folding or whitespace normalization of references.**
   `externalReference` is compared exactly after trimming (the
   `InvestmentTransaction` constructor trims it). A broker that varies
   reference casing across exports would evade the hard tier; normalizing
   casing would be an invented assumption about broker semantics and was
   not done.

## Files changed

- `packages/models/src/investments/InvestmentLedger.ts` (new) — fingerprint,
  detection, `InvestmentLedger`, import gate.
- `packages/models/src/index.ts` — export the new module.
- `packages/models/tests/InvestmentLedgerDuplicates.test.ts` (new) — 23 tests.
- `packages/reports/src/InvestmentLedgerDuplicateReport.ts` (new) — report
  model, validation, HTML renderer.
- `packages/reports/src/index.ts` — export the new report.
- `packages/reports/package.json`, `packages/reports/tsconfig.json` —
  `@pfo/models` runtime dependency and project reference.
- `packages/reports/tests/InvestmentLedgerDuplicateReport.test.ts` (new) —
  7 tests.
- `apps/cli/src/ledger-input.ts` (new) — transaction import envelope parsing.
- `apps/cli/src/index.ts` — `check-duplicates` command (shared flag parser).
- `apps/cli/examples/sample-transactions.json` (new) — synthetic fixture.
- `apps/cli/tests/ledger-duplicates.test.ts` (new) — 9 tests.
- `apps/cli/README.md` — `check-duplicates` usage.
- `docs/architecture/IPM-08-LEDGER-INTEGRITY.md` (this file).
