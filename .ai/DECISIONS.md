# Executive Decisions

This document records significant engineering, architectural and product decisions.

---

## DEC-0001

Title

Repository is the Memory

Status

Accepted

Reason

Avoid dependency on AI conversation history.

---

## DEC-0002

Title

Repository Structure First

Status

Accepted

Reason

Create a maintainable long-term project.

---

## DEC-0003

Title

Data is the Source of Truth

Status

Accepted

Reason

Reports and dashboards should be generated rather than maintained manually.

---

## DEC-0004

Title

GitHub Flow

Status

Accepted

Reason

Simpler workflow for a single Principal project.

---

## DEC-0005

Title

Clean Architecture

Status

Accepted

Reason

Separate concerns and improve maintainability.

---

## DEC-0006

Title

Domain Driven Design

Status

Accepted

Reason

Represent the financial domain accurately.

---

## DEC-0007

Title

TypeScript Standard

Status

Accepted

Reason

Single language across the platform.

---

## DEC-0008

Title

AI-Native Repository

Status

Accepted

Reason

Allow any AI assistant to continue development.

---

## DEC-0009

Title

Production Quality Only

Status

Accepted

Reason

Avoid placeholders and technical debt.

---

## DEC-0010

Title

Conventional Commits

Status

Accepted

Reason

Maintain a clean project history.

---

## DEC-0011

Title

Local SQLite Persistence

Status

Accepted

Decision

Use Node.js built-in SQLite for the local dashboard's durable private-workspace persistence. Store one fully validated schema-v4 workspace snapshot in a single transaction, expose the API only through the loopback preview server, and keep explicit save/restore semantics for the first increment. The default database path is outside the repository. Protect database files with owner-only POSIX permissions; Windows relies on the current user's profile ACL.

Consequences

- No external database service, credentials, network upload, or new runtime dependency is required for local use.
- Browser edits are not automatically synchronized; users explicitly save and restore complete snapshots.
- The database file is not encrypted by this feature and must be protected by device security and separate backups.
- This is not a multi-user or cloud backend. A hosted database requires a separate deployment, authentication, tenancy, migration, and threat-model decision.

## DEC-0012

Title

Read-Only SQLite Integrity Diagnostics

Status

Accepted

Decision

Expose a loopback-origin-protected read-only SQLite integrity endpoint using `PRAGMA quick_check`. Return a compact pass/fail result and sanitized failure messages without changing the workspace snapshot.

Consequences

- Users and local diagnostics can check structural database health before relying on a saved workspace.
- A passing structural check does not prove financial values are accurate or that an external backup is restorable.
- Integrity diagnostics must remain local-only and must never expose raw database contents.

## DEC-0013

Title

Weighted Multi-Group Investment Exposure Classification

Status

Accepted — product owner selected Option B on 2026-11-13.

Decision

An investment instrument may be classified across multiple user-defined groups within one stable dimension. Each immutable classification snapshot carries provenance, effective-from date and recorded-at timestamp; allocation weights must reconcile to 100% within 0.01 percentage points. Exposure analysis uses weighted position market value within one currency and portfolio/account scope. Every positively held position must have a complete eligible valuation and classification; otherwise the entire result is unavailable. No FX conversion, nested fund recursion or inferred classifications are permitted.

Consequences

- Classification and group identities are user-authored and workspace-scoped; no default sector, issuer, geography or risk appetite is inferred.
- Historical analysis selects only snapshots both effective and recorded by the requested cutoffs.
- Weighted look-through results are descriptive and are not investment recommendations or trade instructions.
- Schema-v9 persistence preserves classification history; existing instruments receive no fabricated classifications.

## DEC-0014

Title

User-Configured Investment Exposure Limits

Status

Accepted — implemented and merged in PR #452 on 2026-11-13.

Decision

Exposure limits are immutable, bitemporal, user-authored policy versions scoped to one currency, portfolio/account and weighted-classification dimension. Each policy rule contains an explicit maximum group weight and an explicitly selected strict (>) or inclusive (>=) comparator. The product supplies no default thresholds, risk appetite, severity bands, advice or trade actions. Evaluation uses only complete weighted look-through results; configured groups absent from a complete result have zero exposure, while missing classifications/valuations and empty results remain unavailable/empty rather than passing.

Consequences

- Policy history is stored in schema-v10 SQLite and full-workspace JSON backup/restore.
- v9→v10 migration starts with an empty policy collection and writes a pre-v10 recovery artifact; it does not infer thresholds.
- Legacy backup imports preserve existing policy history only when its references remain valid; incompatible imports are rejected before workspace writes.
- Liquidity and drawdown remain separate gated capabilities with their own data and metric contracts.

## DEC-0015

Title

Optional v16 Collections for Additive Workspace Data

Status

Accepted — implemented across the Mission 9 stack (merged 2026-12-13, PR #527–#535): `investmentLedgerImportSessions`,
`ledgerReconciliationRuns`, `accountConnections`, `accountSyncHistory`,
`dashboardImportHistory`.

Decision

New workspace collections that older backups cannot contain are added as
optional keys within schema v16 instead of bumping the schema version.
When present, a collection faces strict per-record validation on every
path (backup validator, SQLite save, dashboard mirror, restore); when
absent, older payloads remain valid and byte-stable, restore preserves
existing values, and workspace saves preserve-merge stored values so a
stale or empty browser mirror cannot clobber server data. Unknown
top-level keys are refused by name, so a backup from a newer build fails
closed instead of restoring partially while reporting success.

Consequences

- Additive features ship without invalidating existing backups or forcing
  a migration.
- Every optional collection must wire the full discipline: validation,
  export, restore preview/rollback, preserve-merge, hydration.
- A future schema bump is reserved for changes that alter required
  collections or record semantics.

---

## DEC-0016

Title

Unmodelled Corporate Actions Surface Explicitly as Unapplied

Status

Accepted — implemented in the Mission 9 stack (merged 2026-12-13, PR #527–#535).

Decision

A valid corporate-action record whose economics are not modelled (rights,
merger, spin-off, delisting, symbol change) no longer fails every
portfolio projection. Resolution partitions evidence: modelled split and
dividend actions apply; valid unmodelled actions become explicit
`unapplied` entries with operator-language reasons, flagged on the
affected positions in portfolio, overview, analysis, snapshot notes, and
the corporate-actions workspace. Unrelated instruments are unaffected.
Direct application of an unmodelled record still refuses (CORP-006),
ambiguous corrections still fail closed, and parking an applicable action
as unapplied is refused. No economics are invented; bonus remains
projection-only per schema decision S2 until the owner adopts a stored
type and cost-basis rule.

Consequences

- Confirming a rights issue or symbol change is safe: the position shows
  exactly what was not applied and why.
- Figures for an affected position are knowingly incomplete and labelled
  as such, never silently wrong.
- Modelling each action type remains an owner decision (bonus first).

---

## DEC-0017

Title

Dividend Double-Count Guard Is a Warning, Never an Adjustment

Status

Accepted — implemented in the Mission 9 stack (merged 2026-12-13, PR #527–#535).

Decision

When a corporate-action dividend credit and a ledger `Dividend`
transaction for the same account and instrument have exactly equal
whole-paise amounts and the transaction is dated from 7 days before to 45
days after the action's effective date, projections emit a
`possibleDividendDoubleCounts` warning naming the event, transaction,
amount, and both dates. Neither record is removed or adjusted; both remain
in dividend income until the owner resolves which record stands.

Consequences

- The −7d/+45d exact-paise window is a documented heuristic: a genuine
  second dividend of identical amount inside the window warns (false
  positive by design), and a duplicate outside the window does not.
- Resolution is a per-occurrence owner decision; no automatic deletion or
  voiding exists.

---

## DEC-0018

Title

S7 Transaction Vocabulary Implemented: Transfer, Deposit, Withdrawal

Status

Accepted — schema decision S7 implemented end to end in the Mission 9
stack (merged 2026-12-13, PR #527–#535).

Decision

`Transfer`, `Deposit`, and `Withdrawal` are first-class investment
transaction types alongside `Purchase`, `Sale`, `Dividend`, `Interest`,
`Fee`, and `Tax`. There is no `Other` type. A Transfer is one event:
destination account required, different from source, same currency, zero
cash, lots move oldest-first at existing unit costs, no realised gain.
Deposit and Withdrawal are cash-only movements (no instrument), never
income or expense; linked to a cash account they are external investor
flows for XIRR. Every transaction may carry optional provenance
(`manual`, `import-session`, `reconciliation-proposal`, `provider-sync`,
`pending-review`) stamped at the committing boundary; legacy records
without provenance display "Not recorded" and are never guessed.

Consequences

- Ledger export format is v2 (17 CSV columns); v1 import remains accepted.
- Cash traceability is per-account with statement checkpoints, so
  offsetting errors cannot reconcile cleanly in aggregate.
- Recording the same funding as both a Deposit and an
  ExternalContribution breaks statement reconciliation and makes XIRR
  unavailable, by design.

---

## DEC-0019

Title

CSP Without Unsafe-Inline Styles, Hash-Pinned Report Styles

Status

Accepted — implemented in the Mission 9 stack (merged 2026-12-13, PR #527–#535).

Decision

The dashboard Content-Security-Policy is `style-src 'self'` plus SHA-256
hashes for the only constant `<style>` blocks that render inside a
CSP-governed context (drawdown and period-comparison srcdoc previews,
financial-report print window). `style-src 'unsafe-inline'` is removed;
`script-src` remains `'self'` plus the import-map hash. A hash-pinning
test recomputes each hash from rendered report output, so editing report
CSS fails loudly instead of silently un-styling a preview. State-changing
requests with a present `sec-fetch-site` header must be exactly
`same-origin`. A scanner test pins every dashboard HTML sink: adding an
unreviewed `innerHTML`-class sink fails until its fragments are proven
escaped.

Consequences

- Inline style attributes are eliminated from the live page (classes and
  CSSOM instead); standalone Blob-download reports are outside server CSP.
- Authentication defaults are unchanged (gate off by default, no Secure
  flag, no lockout) — recorded owner decisions, documented in SECURITY.md.

---

## DEC-0020

Title

Walk-Forward Out-of-Sample Fill-Completion Embargo (Ruling 2A)

Status

Accepted — owner ruling 2A, implemented in
`packages/backtesting/src/walk-forward.ts` and
`packages/backtesting/src/simulation.ts`.

Decision

Every out-of-sample walk-forward window runs under a fill-completion
embargo at the window end. A trade decided inside the window whose
fill session would not complete within the window — the fill bar ends
after the window end, so its open and realised volume come from
beyond the testing window — is refused at fill scheduling and
recorded as a rejected order with an explicit embargo reason. It is
never executed and never merely disclosed. Completion is judged by
the fill session end, not its open, because the volume-participation
cap consumes the session's realised volume, knowable only at that
session's close; a fill session ending exactly at the window end
completes within the window and is allowed. In-sample windows carry
no embargo and are unaffected. Each out-of-sample window result
records the embargo end and every refusal reason
(`outOfSampleEmbargo`); the embargo policy
(`fill-completion-within-window-v1`) is bound into the window
configuration digest and the evaluation digest, and the evaluation
semantics version is `walk-forward-v2`.

Consequences

- Out-of-sample metrics can no longer include a fill priced or
  volume-capped by a session beyond the testing window; a strategy
  trading at the last out-of-sample decision may now show that order
  refused instead of filled.
- Standalone simulations are unchanged unless the caller explicitly
  supplies `fillCompletionEmbargoEndAt`; a malformed embargo end is
  rejected fail-closed.
- Evaluation and window digests differ from `walk-forward-v1`
  evaluations of the same inputs, by design.

---

## Future Decisions

Every significant architectural or product decision shall be recorded here before implementation.