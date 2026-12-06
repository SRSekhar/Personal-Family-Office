# Mission 9 — Shared schema decisions S1–S12

Status: **decided 2026-12-06** (hour 3–4, Mission 9). Base: main `862ac5a7`.
Owner: Mission 9 coordinator. No feature PR (C/D/E/F/G/H/I/J/K) may land before the
decision it depends on is recorded here. Where the mission brief says "do not
invent", the decision below records the **fail-closed rule** instead of a policy.

Conventions used throughout: integer-paise INR accounting; `Money.amount` is
major units (rupees) and a float — integer paise exist only at conversion
boundaries, which refuse non-whole paise rather than rounding. Synthetic data
only in the public repository. No live broker orders, no money movement, no
unlicensed NSE/BSE data for systematic backtesting, no invented market data,
corporate actions, or financial assumptions. Corporate actions must never
silently rewrite ledger transactions. Account links are explicit and
user-confirmed, never matched by similar names.

Evidence style: every decision cites the code or document it rests on
(`file:line` at base `862ac5a7`). The assessments that fed these decisions are
`/tmp/m9-plan-c-corporate-actions.md` (C), `/tmp/m9-plan-de-linking-ledger.md`
(D+E), `/tmp/m9-plan-fghijk.md` (F–K), and the workstream plan
`~/workspace/goals/mission-9-pfo-os-72-hour-product-completion/hidden_files/m9-workstream-plan.md`.

## S1 — Workspace schema: v15 → v16, one bump for the whole mission

**Decision: v16, single migration step.** The v15-extension ("absent = empty")
option is rejected for these collections. The migration chain is the established
pattern (v4→v15, eleven additive steps, each validating the old payload and
writing a pre-migration backup first), and the new collections each have their
own validator, so they belong in the versioned schema rather than in an
unversioned extension. One bump covers the whole mission: no workstream may
introduce a v17.

**New collections in v16 (five):**

| Workspace payload key | localStorage key | Validator (dashboard) | Model (packages/models) | Owner |
|---|---|---|---|---|
| `investmentCorporateActions` | `pfo-os.investment-corporate-actions.v1` | NEW `apps/dashboard/investment-corporate-actions.js` | NEW `packages/models/src/investments/CorporateActionCollection.ts` | C |
| `accountLinks` | `pfo-os.account-links.v1` | NEW `apps/dashboard/account-linking.js` | NEW `packages/models/src/family-wealth/AccountLink.ts` | D |
| `ledgerCorrectionProposals` | existing `pfo-ledger-correction-proposals-v1` | existing `apps/dashboard/ledger-correction-proposals.js` | existing `packages/models/src/investments/LedgerCorrectionProposal.ts` | E |
| `ledgerReconciliationFindings` | existing `pfo-os.ledger-reconciliation-findings-log.v1` | existing `apps/dashboard/ledger-reconciliation-findings-log.js` | existing `packages/reports/src/LedgerReconciliationFindingsLog.ts` | E |
| `investmentLedgerImportOutcomes` | NEW `pfo-os.investment-ledger-import-outcomes.v1` | NEW (E-owned, alongside `InvestmentLedgerImportOutcomeCollection.ts`) | existing `packages/models/src/investments/InvestmentLedgerImportOutcomeCollection.ts` | E |

The last two rows close a known gap: the correction-proposal log and the
reconciliation-findings log live only in localStorage today and are **not** in
the v15 backup at all (zero hits in `apps/dashboard/backup.js`). The outcome
collection is required by S6 (resume after restart needs persisted outcome
reports). Each collection follows the established collection pattern —
`schemaVersion: 1`, `create/append/validate/serialize/parse`, 10 MiB cap
(cf. `LedgerImportTemplate.ts:33,69,425-575`,
`InvestmentLedgerImportOutcomeCollection.ts:35-188`).

**Migration mechanics** (`scripts/dashboard/workspace-database.mjs`, G owns):
follow the v14→v15 step exactly (`migrateSchemaV14`, lines 686–714): validate
the old payload with `validateBackupPayload`; write a pre-migration backup via
a new `writePreV16MigrationBackup` (same convention as
`writePreV15MigrationBackup`, lines 665–684); `ALTER TABLE … RENAME`,
`createSnapshotTable(database, 16)`, insert the migrated payload with the five
new collections as `[]`, `DROP` the old table, `COMMIT`; `ROLLBACK` on any
error. `SCHEMA_VERSION` 15 → 16 (line 10); the required-keys list (lines
28–30, currently 28 collections) gains the five keys; the v15 error strings
("schema-v15 workspace", line 859) become v16; `getStatus()` gains one count
per new collection (lines 788–799 pattern). `apps/dashboard/backup.js` must
accept `schemaVersion: 16` and require the five new keys at v16 only, each
through its validator, following the version-gated pattern at lines 20–40 and
67–79. `apps/dashboard/app.js` gains the five localStorage keys in the
storage-keys list (line 2438) and in payload assembly / restore (lines
1980–1991, 2870–2894, 2987).

**Newer-version guard (G2, decided here, implemented with the scaffolding):**
the workspace constructor must reject a database whose `schema_version` is
greater than `SCHEMA_VERSION` with a clear error ("newer than this build;
upgrade the app, do not open"). Today no such guard exists — a v16 file would
fall through every migration guard silently. Pre-v4 databases remain
unsupported by design and must fail closed with the same clarity, not be
silently skipped. Downgrade is not supported by design.

**Blocks:** C, D, E persistence. The G-owned v16 scaffolding PR (empty
collections + migration + backup keys, no feature behaviour) lands first; C/D
branch from it and never bump the version themselves.

## S2 — Corporate-action record shape: unify on the backtesting evidence contract

**Decision: ONE stored record type, unified on `CorporateActionEvidence`.**
The two existing models are incompatible and must not both become stored
types: backtesting `CorporateActionEvidence`
(`packages/backtesting/src/contracts.ts:112-178`) is a complete, bitemporal,
correction-aware, fail-closed record; the ledger `InvestmentCorporateAction`
(`packages/analytics/src/InvestmentLedgerAnalysis.ts:47-54`) is a 5-field
call-time argument (`instrumentId, kind: 'split'|'bonus', ratio, date,
recordedAt`) with no id, no source, no status, no dividend. A mapping between
them does not exist and the vocabularies already conflict (`type` vs `kind`,
`factor` vs `ratio`, `effectiveAt` vs `date`, 6 types vs 2 kinds). Unify; do
not bridge.

**Stored record** (new `packages/models/src/investments/CorporateActionCollection.ts`,
C owns; exported from `packages/models/src/index.ts` alongside the other
investment collections): the `CorporateActionEvidence` fields verbatim, plus
two ledger-lifecycle fields:

```ts
interface StoredCorporateAction {
    // CorporateActionEvidence, verbatim (contracts.ts:161-178)
    readonly id: string;                    // unique evidence-record id
    readonly eventId: string;               // identity of the action; corrections share it
    readonly instrumentId: string;
    readonly type: CorporateActionType;     // 'split' | 'dividend' | 'rights' | 'merger' | 'spin-off' | 'delisting'
    readonly effectiveAt: string;           // ISO; ex-date / effective date
    readonly availableAt: string;           // ISO; REQUIRED, never inferred
    readonly recordedAt: string;            // ISO; availableAt <= recordedAt
    readonly sourceKind: 'provider' | 'exchange' | 'issuer' | 'user-supplied' | 'other';
    readonly sourceEvidenceId: string;
    readonly factor?: number;               // split only: new shares per old share; finite, positive, != 1
    readonly amountPerShareMinorUnits?: number; // dividend only: integer paise per share
    // Ledger-lifecycle fields (new)
    readonly validationStatus: 'pending' | 'valid' | 'ambiguous' | 'invalid';
    readonly evidenceKind: 'verified' | 'caller-assumption';
    readonly history: readonly CorporateActionAuditEntry[]; // append-only, {action, at, by, note?}
}
```

**Rules (all already enforced in backtesting; the ledger adopts them):**
- Bitemporal fields wholesale. `availableAt` is REQUIRED — evidence without
  a knowability time cannot be placed point-in-time, so it is rejected, never
  inferred (`contracts.ts:120-124, 140-146`). `availableAt <= recordedAt`.
- Identity/correction: a correction is a further record with the same
  `eventId` and a later `recordedAt`; the earlier record is preserved, never
  rewritten (`contracts.ts:114-118`). Duplicate `id` is rejected
  (`validation.ts:300-360`). Tied timestamps with differing content
  (`corporateActionFingerprint`, `decision-time-projection.ts:327-334`) make
  the event ambiguous and it is withheld.
- Per-type numerics: split requires `factor`; dividend requires
  `amountPerShareMinorUnits` (integer paise); any other numeric field for any
  type is rejected. `rights`/`merger`/`spin-off`/`delisting` carry no numeric
  field and no policy may "apply" them — they fail closed (CORP-006).
- **Kind vocabulary for v1:** `split` and `dividend` are the only stored
  types that can be *applied*. The other four types are valid stored evidence
  and fail closed on application. `bonus` is **not** a stored type in v1: it
  exists only in the ledger projection input and is unknown to backtesting
  (`corporate-actions.test.ts:325-327` rejects it). The existing bonus
  projection semantics are preserved for engine inputs; no stored bonus
  record may be created until an owner decision adds the type.
- **Validation status is stored, not recomputed-only.** `pending` is the
  initial state for an imported candidate; `valid` means
  `validateCorporateActionEvidenceSet()` returned no defects for the record at
  confirmation time (`corporate-action-validation.ts:60-130`); `ambiguous`
  means the record participates in an ambiguous event; `invalid` means a
  defect was found and the record is never applied. Status changes are
  append-only audited in `history[]` (pattern:
  `LedgerPendingReviewItem.history`, `LedgerPendingReview.ts:46-57`). The
  pending-review queue remains the holding pen for import *candidates*
  (rows); the record's own `validationStatus` is authoritative once created.
- **Verified vs caller-assumption (stored flag).** `verified` only when
  `sourceKind` is `provider` | `exchange` | `issuer`, a
  `sourceEvidenceId` is present, and validation passed. Anything
  `user-supplied` | `other`, or hand-created without external evidence, is
  `caller-assumption`. Applying a caller-assumption record is allowed, but
  every output that uses it must label it (precedent: adjustment opt-ins
  labelled in every run result, `corporate-action-adjustments.ts:149-150`,
  `CALLER_ASSUMPTION_LABEL`). No silent application of assumed evidence.
- **Ledger application:** `InvestmentLedgerAnalysis.ts` gains an adapter from
  the stored record to its projection input — split maps to
  `{kind: 'split', ratio: factor}`; dividend has no projection input today
  and its credit path is new C work (see S5). The projection never rewrites
  transactions: actions restate lots in the projection only; the ledger
  stays append-only (`InvestmentLedger.ts:295-360`).
- **Names:** workspace key `investmentCorporateActions`; localStorage
  `pfo-os.investment-corporate-actions.v1`; server routes under the existing
  ledger namespace, `GET/POST /api/v1/ledger/corporate-actions` (+
  preview/confirm/review sub-routes as C needs), mirroring
  `/api/v1/ledger/collections|templates|pending-review|reconciliation-history`
  (`serve.mjs:853-1006`). C's handlers must use G's existing
  validation/409 helpers without modifying them.
- **Backtest bundle:** corporate actions live ONLY in the workspace (v16)
  backup. No bundle entry, no `BACKUP_FORMAT_VERSION` 4 → 5
  (`packages/backtesting/src/storage.ts:235`). A stored CA collection is
  household ledger data; when a run uses evidence, the run result already
  carries it verbatim (`simulation.ts:1775,1881`). If H later needs CA
  evidence inside a bundle, that is a separate decision.

**Blocks:** C. H reviews the evidence bridge (a stored record converts to
`CorporateActionEvidence` for runs; `bonus` does not map).

## S3 — Account-link record shape + home: new top-level collection `accountLinks`

**Decision: option (a) — a new top-level collection.** Options (b)/(c)
(embedding `linkedLedgerAccountId` on the family account, or
`linkedFamilyAccountId` on the ledger account) are rejected: both validators
reject unknown fields, and embedding a cross-domain reference inside a
record owned by one side forces the server family record and the ledger
localStorage collections to change in lock-step. A top-level collection keeps
both sides untouched, makes link/unlink a single-collection change, and
matches the closest existing precedent — the account-connection record
(`apps/dashboard/account-connections.js:73-115`: explicit ids both sides +
timestamps + state + append-only sync history).

**Record** (new `packages/models/src/family-wealth/AccountLink.ts`, D owns;
dashboard mirror validator NEW `apps/dashboard/account-linking.js`; UI NEW
`apps/dashboard/account-linking-workspace.js`):

```ts
interface AccountLink {
    readonly id: string;                    // UUID, required, unique
    readonly familyAccountId: string;       // must reference a known family account
    readonly investmentAccountId: string;   // must reference a known ledger account
    readonly linkedAt: string;              // canonical ISO timestamp
    readonly linkedBy: string;              // free text, required (same convention as pending-review `reviewedBy`)
    readonly status: 'linked' | 'unlinked';
    readonly history: readonly AccountLinkAuditEntry[]; // append-only, {action: 'linked'|'unlinked', at, by, note?}
}
```

**Rules:**
- Both ids are validated against their collections at link time and at every
  validation; unknown ids fail closed (the existing fail-closed validators on
  both sides: `family-registry.js:158-164`, `investment-ledger.js:70-72`).
- **Cardinality: 1 family : N ledger.** One family account may link to many
  ledger accounts. One ledger account links to **at most one** family
  account: a second `linked` record with the same `investmentAccountId` is
  rejected, as is a duplicate `(familyAccountId, investmentAccountId)` pair.
  This is the double-counting guard — one ledger account's positions must
  never flow into two family accounts. Joint ownership is expressed on the
  family account's `ownershipBasis` (`actual` | `beneficial`), never by
  double-linking a ledger account.
- **Unlink tombstones, never deletes.** Unlink sets `status: 'unlinked'` and
  appends to `history[]`. Audit needs tombstones; a deleted record would
  erase the audit trail. Household scale makes the storage cost irrelevant.
- `linkedBy` is free text because there is no operator identity in the
  dashboard today. No identity is invented here; if operator identity is
  ever introduced (auth decisions D-1/D-3–D-6, all open), this field is
  revisited then.
- Link-time compatibility checks (D6 in the D+E assessment): currency and
  ownership basis are checked at link time (see S4/S9 for the currency rule).
  A link that would be useless or wrong is refused at link time, not
  silently allowed-and-excluded.
- **Names:** workspace key `accountLinks`; localStorage
  `pfo-os.account-links.v1`.

**Blocks:** D. The snapshot join (`investment-portfolio-snapshot.js:255-268`,
today coincidental id equality) is replaced by a link lookup in D3; D owns
the join and nothing else in that file.

## S4 — Server family record vs registry collections, and the currency rule for links

**Decision: links live only in localStorage + workspace backup (v16).**
No new server endpoint and no extension of the SQLite family-wealth record
in Mission 9. The link collection is a registry collection like the five
family registry collections (`family-registry.js` pattern: localStorage +
backup); the server family record (`pfo-family-wealth-record-v1`, v1,
`packages/models/src/family-wealth/FamilyWealthStore.ts:87-99`) is a separate
store with its own version and optimistic-concurrency contract, and extending
it would couple link writes to the family-record 409 contract for no benefit.

**Consequence, stated explicitly:** the snapshot must read links from
localStorage even when family data comes from the server record.
`investment-portfolio-snapshot.js` already reads the registry fallback
(`investment-portfolio-snapshot-workspace.js:80-125`); D extends it to always
read `accountLinks` from localStorage. The two sources are versioned together
by the workspace backup (v16 carries both), so backup/restore keeps them
consistent. A server-record-only restore (`PUT /api/v1/family-wealth`) does
not carry links and must not silently drop them — the snapshot's link read is
independent of the family-record source.

**Liabilities in the server record: NOT added in Mission 9.** The divergence
is pre-existing — the server record has no liabilities field while the
registry collections do (`familyLiabilities`), so a snapshot built from the
server path silently reports zero liabilities and only the localStorage
fallback includes them. That is a known limitation, recorded here, not fixed
inside D. F may propose adding liabilities to the server record as a
separate, later change with its own family-wealth record format version bump.
Do not change it silently inside D.

**Currency rule for links (D7): linked accounts must share a currency.**
A cross-currency link is refused at link time. The snapshot is
single-currency and excludes currency-mismatched family accounts today
(`investment-portfolio-snapshot.js:135-148`); a linkable-but-useless
cross-currency link would only create a second exclusion path. Refusing at
link time is the simpler, fail-closed rule and matches every existing
currency check (transaction currency must equal account and instrument
currency, `investment-ledger.js:81`; cash-account currency must equal its
owning ledger account, `investment-cash-ledger.js:52`).

**Ownership-basis rule for links (D8):** a `beneficial`-ownership family
account MAY link to a ledger account. Linking validates that the basis is a
known value (`actual` | `beneficial`, `family-setup-data.js:24,127`); it does
not forbid either. Ownership affects totals only through the existing
actual/beneficial split in `FamilyWealthAnalysis` — linking does not change
any total by itself.

**Blocks:** D, F. The per-account table rendering and per-account XIRR supply
(the adapter leaves `accountCashFlows`/`priorSnapshot` absent,
`investment-portfolio-snapshot.js:443-447`) are I/F work, not D's.

## S5 — Precision representation: fail closed at the action site; no rounding policy invented

**Decision: no new numeric type in Mission 9; the fail-closed rule moves from
the snapshot to the action site; tolerances harmonise on 1e-6 paise.**

Representation today (verified): `Money.amount` is major-unit float with no
integer-paise invariant (`packages/models/src/common/Money.ts:10-30,88-96`).
Integer paise exist only at boundaries, converted by `amount * 100` + a
tolerance check, in at least six places with **two different tolerances**
(assessment §3a). Quantities are floats in the ledger and scaled integers in
backtesting (`quantity-policies.ts:99,161,294,376-414`).

**Rules:**
- **Factor/ratio stays a float** (`factor` in the stored record, `ratio` in
  the projection input). A 3-for-1 split factor (3) is exactly
  representable; the *unit cost* ₹100/3 is not representable in paise. The
  record does not store a rational pair in Mission 9.
- **The fail-closed rule moves to the action site.** Today a split divides
  the lot unit cost silently (`lot.unitCost /= action.ratio`,
  `InvestmentLedgerAnalysis.ts:286-287`; dashboard mirror
  `investment-portfolio.js:84`) and the failure surfaces later, at the
  snapshot boundary (`PortfolioSnapshot.ts:217-230` `toMinorUnits`), as a
  whole-snapshot rejection blaming the amount, not the action. From C on,
  when a split is applied (analytics `applyCorporateAction` + dashboard
  mirror), the engine checks representability **at the action** and refuses
  the action with an error naming the action (`eventId`, `instrumentId`) if
  the resulting unit cost is not representable in whole paise within the
  governing tolerance. The action is refused, never rounded. The snapshot
  `toMinorUnits` gate stays as the backstop.
- **Governing tolerance: 1e-6 paise.** This is the tolerance in
  `PortfolioSnapshot.ts:215` (`MINOR_UNIT_TOLERANCE = 1e-6`), simulation and
  paper-portfolio `toMinorUnits` (`simulation.ts:603-616`,
  `paper-portfolio.ts:222-235`), `InvestmentLedger.cashTotal`
  (`InvestmentLedger.ts:355-375`), and `accounts/contracts.ts:244-263`
  (`rupeesToPaise`/`paiseToRupees`). The dashboard's `rupeesToPaise`
  0.01-paise tolerance (`investment-portfolio-snapshot.js:499-518`) is a
  **bug** — its own comment claims to match the analytics package and it
  does not — and C fixes it to 1e-6 paise with its own regression test.
  The 1-paise cost-basis tolerance in the reconciliation report
  (`InvestmentLedgerReconciliationReport.ts:50-53`) and the 0.01-rupee trade
  tolerance (`investment-portfolio.js:113-122`) are **comparison**
  tolerances, not conversion tolerances, and are not harmonised: different
  purpose, recorded here so a later reader does not "fix" them into the
  conversion tolerance.
- **Dividend credit adopts the backtesting rule for the ledger:**
  `credit = quantity × amountPerShareMinorUnits` must be a whole number of
  paise or the credit is refused (fail closed), computed on the integer
  path (holdings quantity × integer paise), never from a float total
  (`computeDividendCreditMinorUnits`,
  `corporate-action-adjustments.ts:296-330`: `creditScaled % quantityScale
  !== 0` throws).
- **Quantity representability:** a ledger split restatement must pass the
  backtesting representability check (`computeSplitRestatedQuantityScaled`,
  `corporate-action-adjustments.ts:267-290`, 1e-6 tolerance). A split that
  would produce fractional shares is refused unless the instrument's
  quantity policy explicitly allows fractional shares (whole shares by
  default; fractional opt-in is a caller assumption, shared with
  `quantity-policies.ts`). The ledger engine has no such check today; C
  adds it at the action site.
- **Residual:** where a split/dividend produces a non-representable value,
  the engine exposes the residual (the exact unrepresentable amount) in the
  refusal error and in the reconciliation outcome. It is never silently
  dropped or rounded. What happens to the residual — who absorbs it, what
  the settlement policy is — is an **open owner decision** (sub-paise
  settlement policy; Mission 7 decision register). The product fails closed
  until it is decided.
- **Cost-lot representation:** `CostLot {remainingQuantity, unitCost}`
  stays float in Mission 9 (`InvestmentLedgerAnalysis.ts:80-84`). A
  rational or scaled unit-cost representation is a future design decision,
  not invented here.

**Blocks:** C, E. No rounding, tax, lot-size, tick-size, or short-selling
policy is invented anywhere in this section.

## S6 — Import semantics: ONE product rule — partial commit with per-row outcomes and resume

**Decision: partial commit wins; the dashboard canonical-CSV import is
changed to match it.** The two behaviours in the codebase contradict each
other and the new statement-import UI must not ship two behaviours by file
type:
- Models rule (adopted): per-candidate import gate — accept valid rows,
  reject invalid/duplicate rows with reasons
  (`InvestmentLedger.ts:435-571`); partial commit + resume with per-row
  outcomes (`InvestmentLedgerImportRecovery.ts:109-186`,
  `commitInvestmentLedgerImportPartial`, `resumeInvestmentLedgerImport`;
  row outcomes `committed | committed-with-review | skipped-invalid |
  skipped-duplicate | skipped-suspected-duplicate | already-committed`).
- Dashboard rule (replaced): canonical-CSV import blocks the entire batch on
  any row error — "The entire batch is blocked; no valid rows will be
  partially imported" (`investment-csv-workspace.js:82`). That message and
  behaviour are removed in E2 and replaced with partial-commit reporting.
  This is a deliberate behaviour change, flagged here so it is not mistaken
  for a regression.

**Rule, applying to every import path** (canonical CSV, broker-statement CSV,
XLSX, ledger JSON/CSV): valid rows commit; invalid/duplicate rows are
rejected with per-row reasons; an outcome report is recorded for every import;
resume from a prior outcome report is supported. Hard duplicates (same id,
same account-scoped `externalReference`) are always rejected, never
committed. Suspected duplicates require `reviewedBy` to commit (existing
import-gate rule). Outcome reports persist in the v16 collection
`investmentLedgerImportOutcomes` (S1) so resume works after restart.

**Blocks:** E. E2 (statement-import UI wiring) must not land before this
decision is recorded — it is recorded here.

## S7 — Transaction types: add Transfer, Deposit, Withdrawal; no Other

**Decision: exactly three types are added in Mission 9. No `Other` type.**
The current enum is exactly six (`InvestmentTransactionType.ts`):
`Purchase, Sale, Dividend, Interest, Fee, Tax`. The mission brief requires
buy, sell, deposit, withdrawal, transfer, dividend, interest, fees, taxes,
and other supported cash movements. `Other` is refused as a type: it would
become an untyped escape hatch defeating the exhaustive switch (both
analyses throw on anything else, `InvestmentLedgerAnalysis.ts:262-266`,
`investment-portfolio.js:159`). Free-text `notes` remains the escape hatch.

- **`Transfer` (new): ONE event, not a pair.** Fields: `accountId` (source),
  `destinationAccountId` (required, must differ from `accountId`, same
  currency, both must exist), `quantity` (positive, required),
  `cashAmount.amount === 0`, no `unitPrice`. It moves a holding between
  ledger accounts in specie: the specified quantity of lots moves oldest
  first from source to destination **at their existing unit costs**, and it
  must **not** book realised gain in either FIFO implementation (explicit
  rule, tested in both `InvestmentLedgerAnalysis.ts` and the dashboard
  mirror `investment-portfolio.js`). A transfer faked as Sale + Purchase
  today books a spurious realised gain; this type exists to stop that.
  Cash-leg transfers stay in the cash ledger (existing
  `investmentCashTransfers`); a `Transfer` event carries no cash.
- **`Deposit` / `Withdrawal` (new): YES, as ledger types.** Cash movements
  (`ExternalContribution` / `ExternalWithdrawal`,
  `investment-cash-ledger.js:2,69-70`) are cash-ledger events with no
  instrument and do not cover funding an investment account as a ledger
  event. Deposit: cash positive, no instrument/quantity/unitPrice, linkable
  to a cash account via `cashAccountId` like other transactions. Withdrawal:
  cash negative, same shape. "Other supported cash movements" in the brief
  refers to the existing cash-ledger movement types (`OpeningBalance`,
  `ExternalContribution`, `ExternalWithdrawal`, `Correction`) — no new
  cash-movement types in Mission 9.
- **Owner:** `InvestmentTransactionType.ts` is the sole owner of which types
  exist. The dashboard mirror validator (`investment-ledger.js`), both FIFO
  implementations, the CSV schema, the statement importer, and the
  import/export models change together in E1.

**Blocks:** E.

## S8 — Labelling vocabulary: F's convention, plus stale, derived, user-entered

**Decision: adopt F's convention unchanged across F/H/I/J, extended with
three labels the brief requires.** The existing convention is thorough for
verified vs estimated: verified and "including estimates" totals are shown
separately and estimates never sit inside verified totals
(`FamilyWealthReport.ts:76-80,311,318-355`); missing figures are
`unavailable` with an `unavailableReason`, never zero or an estimate
(`FamilyWealthAnalysis.ts:427-443,922-969`). The shared vocabulary is:

| Label | Meaning |
|---|---|
| `verified` | Externally evidenced (statement, provider, valuation with a source). |
| `user-entered` | Supplied by the operator without external evidence. (Today this is the implicit default; from F2 on it is labelled. Manual holdings already carry `valuationBasis: verified \| manual-estimate`; `manual-estimate` is the user-entered estimate case.) |
| `estimate` | A modelled or approximate value; never inside verified totals. |
| `stale` | A value whose valuation date precedes the reporting as-of date. The label always shows the valuation date. No freshness threshold is invented: staleness is defined as valuation date < report date. |
| `derived` | Computed from other values (totals, ratios, XIRR) — distinguishable from a directly evidenced figure. |
| `unavailable` | Missing, with `unavailableReason`; never shown as zero or an estimate. |

A figure may carry more than one label (e.g. `user-entered` + `stale`); the
renderer shows all applicable labels. F owns the convention and the
valuation-date rules; H (run/dataset reports), I (views), and J (renderers)
adopt it unchanged. No report may present an estimate as a verified
financial fact.

**Blocks:** F, H, I, J.

## S9 — Currency / minor units: INR-only, paise, no FX — unchanged

**Decision: no change.** INR-only, paise as minor units, no FX conversion —
already enforced in G (`currency = 'INR'` CHECK,
`workspace-database.mjs:75`) and H (INR-only runs). Any multi-currency work
reopens this explicitly. Recorded tension, not resolved here: the family
registry validator accepts 10 currencies (`family-registry.js:27-38`)
while family-setup hard-codes INR and the workspace enforces INR; a
non-INR family account is validated but excluded from the INR snapshot
(`investment-portfolio-snapshot.js:135-148`). The USD account in the D
acceptance fixture exercises that exclusion path. No FX rate input, no
reporting currency, no multi-currency roll-up in Mission 9.

**Blocks:** all (as a constraint, not a change).

## S10 — Backup formats stay distinct; workspace restore is replace-file + verify

**Decision: the two formats stay distinct and are never merged.**
- **Workspace backup** (G): whole SQLite file backup; format is the workspace
  payload schema (v16 after S1); verified whole-file copy with fsync, atomic
  rename, `0600` perms (`createOnlineBackup`,
  `workspace-database.mjs:833-928`).
- **Backtesting managed bundle** (H): manifest format `PFO-BACKTEST-BACKUP`,
  versions 1–4 (`BACKUP_FORMAT_VERSION = 4`, `BACKUP_FORMAT_VERSION_MIN = 1`,
  `packages/backtesting/src/storage.ts:235-236`; manifest validation rejects
  `formatVersion > 4`, lines 848–849). No v5 bump in Mission 9 (S2).
- **Workspace restore (G1, decided here): replace-file + verify, never
  in-place mutation.** A restore candidate is validated first (schema
  version ≤ 16, currency INR, full payload validation via
  `validateBackupPayload`, integrity check), then the live file is replaced
  atomically (temp file + rename, the same pattern as `createOnlineBackup`).
  Activation ownership: G owns the restore endpoint and the activation; K
  owns the audit events. The **retention/restore activation policy**
  (Mission 7 decision 5) remains an owner decision: the restore *mechanism*
  is built; no automatic retention, pruning, or deletion policy is activated.
- **JSON-vs-SQL verdict (recorded, from the G assessment): do not normalize
  the JSON workspace payload into per-collection SQL tables wholesale.** The
  blob is a deliberate, tested design (single atomic snapshot, one validation
  entry point, trivial backup/restore); household scale makes query
  performance a non-problem, and no slow-query evidence exists. Normalize
  only on a demonstrated trigger (a collection exceeding the 10 MiB cap,
  per-collection concurrency conflicts observed in use, or a query
  requirement the blob cannot serve). First candidate if triggered: the
  three ledger collections (they already have separate server routes and
  their own repository `scripts/dashboard/ledger-persistence.mjs` but still
  live inside the blob — which forces the merge hack in `serve.mjs:776-790`
  that silently re-injects stored templates/pending-review/history when the
  incoming payload has them empty).

**Blocks:** G (restore), K (audit). The backtesting restore path already
exists (`POST /api/v1/backtesting/restore`, `serve.mjs:685-700`,
non-overwriting, audited) and is unchanged.

## S11 — AI data boundary: no private financial data leaves the machine except to loopback Ollama

**Decision: unchanged from the as-built posture, recorded as the rule.**
- The local deterministic stub (`pfo-local-stub`) stays the **default**
  provider: no model call, no network access, zero tokens, labelled stub
  (`packages/ai/src/providers.ts:128-172`).
- The three hosted adapters (Bedrock, Claude, OpenAI-compatible) stay
  **configuration-only**: `complete()` rejects with `provider-unavailable`
  and makes no network call (`providers.ts:233-315`). Live hosted wiring
  needs an owner decision (Mission 7 decision 11: AI provider, model,
  operating cost), a credential flow through the platform secure credential
  flow (the AI layer accepts no credentials in config — `providers.ts:46`,
  `requireCredentialFree`), and a data-minimisation review by K.
- **Ollama is the only live model path**, and only to a loopback URL
  (default `http://127.0.0.1:11434`; remote hosts refused, no credentials
  accepted — `providers.ts:325-395`, `validateLoopbackBaseUrl`).
- Advisory-only outputs, labelled as such ("research assistance, not
  investment advice, not a recommendation to buy, sell or hold",
  `packages/backtesting/src/ai-advisory.ts:58,126-127,552-583`). AI never
  executes trades or mutates financial records. Sensitive-content rejection
  happens **before** any provider sees the prompt (`client.ts:184`).
- J owns the AI enablement config and the rule that no hosted provider is
  ever called; K reviews.

**Blocks:** J.

## S12 — Licence-eligibility source of truth: H owns it; legacy mapping frozen

**Decision: `packages/market-data/src/eligibility.ts`
(`resolveDatasetEligibility`) and
`packages/backtesting/src/dataset-eligibility.ts` are the single source of
truth; H owns them.** The six states and their uses are unchanged
(`eligibility.ts:41-73`; `ELIGIBILITY_USES`: backtesting implies analysis
and display; analysis implies display; **display never implies
simulation**). Only `licensed_for_backtesting` permits a run
(`dataset-eligibility.ts:228-243`); `restricted`, `permission_required`,
and `unknown` permit nothing and fail closed.

- **Legacy mapping frozen as-is:** `reviewed → licensed_for_backtesting`
  (`eligibility.ts:166-196`) applies only to datasets whose `licenseStatus`
  is literally `reviewed` with a `licenseReviewedAt` evidencing a human
  review **specifically for backtest execution**. It must never be applied
  to a display-only licence, and **no new dataset source may rely on it** —
  any new source must carry an explicit `eligibility` field. Any change to
  the mapping needs an explicit owner decision (Mission 7 decisions 1/3).
- **NSE stays `restricted`** (D-M6-MD-1: NSE Terms of Use updated
  29/10/2025 prohibit systematic/automated collection, redistribution
  without prior written permission, and use for gaming, virtual trading or
  simulation). No NSE-sourced dataset is eligible for any use. Before any
  bhavcopy-sourced dataset is used in a backtest, the owner must obtain
  NSE's prior written permission or direct a licensed vendor.

**Blocks:** H.

## Explicitly NOT decided (open owner decisions — recorded, not resolved)

These are not decided by this note and must not be treated as decided by any
feature PR. Where a feature touches one, it implements the safe configurable
contract and the fail-closed behaviour, and records the block.

1. **Sub-paise settlement policy** — what happens to a residual when a
   split/dividend cannot land on whole paise (S5). Fail closed until decided.
2. **Walk-forward stability thresholds** (Mission 7 decision 7) — flag-only
   with caller-supplied thresholds; H2 must not implement thresholds without
   the decision.
3. **Exchange lot sizes and tick rules** (decision 8); **fractional-share
   permissions** (decision 9) beyond the existing opt-in labelled a caller
   assumption; **short-sale borrow and margin assumptions** (decision 10).
4. **BSE and intraday scope** (decision 2) — backtesting first release stays
   NSE, daily OHLCV, interval `1d`.
5. **Licensed market-data provider and permitted usage** (decision 1);
   **NSE permission or licensed vendor for simulation datasets**
   (decision 3).
6. **Retention and restore activation** (decision 5) — the restore mechanism
   (S10) is built; no retention/pruning/deletion policy is activated.
7. **Remaining authentication decisions** (decision 6: D-1, D-3–D-6) —
   auth stays off by default; do not change it to make a checklist green.
8. **AI provider, model, and operating cost** (decision 11); **broker
   credentials and read-only API access** (decision 12).
9. **GitHub App workflow permission** (decision 4) — workflow files remain
   owner-side; the App cannot push them (403).
10. **Paper-portfolio persistence** — design-only; needs an explicit scope
    decision before implementation (paper portfolios are discarded on server
    restart by design today).
11. **Record date / pay date model for dividends** — not modelled anywhere
    (`corporate-action-adjustments.ts:52-56,88-90`); dividend evidence
    credits at the evidenced effective (ex-) date.
12. **Family-wealth record format liabilities** (S4) and **multi-currency /
    FX** (S9) — deferred, recorded as known limitations.

## Change log

- 2026-12-06 (hour 3–4): S1–S12 decided as above. Note created at
  `docs/mission9/shared-schema-decisions.md`. (The workstream plan drafted
  this note for `docs/architecture/m9-schema-decisions.md`; the Mission 9
  brief names `docs/mission9/shared-schema-decisions.md` — this path is the
  one used. If a later decision moves it, record the move here, do not
  silently duplicate it.)
- 2026-12-06 (v16 scaffolding, G): corrected three S1 table entries against
  the code at base `862ac5a7` — the correction-proposal localStorage key is
  `pfo-ledger-correction-proposals-v1`
  (`apps/dashboard/ledger-correction-proposals-workspace.js:13`, also
  `audit-backup.js:148`), not `pfo-os.ledger-correction-proposals.v1`; the
  findings localStorage key is
  `pfo-os.ledger-reconciliation-findings-log.v1`
  (`apps/dashboard/ledger-reconciliation-findings-log-workspace.js:8`, also
  `audit-backup.js:147`, `docs/operations/ledger-reconciliation-findings-log.md:18`),
  not `pfo-os.ledger-reconciliation-findings.v1`; the findings-log model
  lives at `packages/reports/src/LedgerReconciliationFindingsLog.ts`, not
  `packages/models/src/investments/LedgerReconciliationFindingsLog.ts`
  (no such file). The scaffolding implements the actual key strings; the
  scaffolding design doc's §1 table still carries the old strings and must
  be corrected with this note, not the other way round.
