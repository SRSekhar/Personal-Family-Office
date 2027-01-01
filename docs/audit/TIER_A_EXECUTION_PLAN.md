> **Refresh head (2027-01-01, WP30-04): dated plan, superseded as
> current status.** "Development remains paused" and the
> `eea0de6e` baseline below describe 2026-12-29. Baseline main is
> now `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671) (Sprint 2/3 through #658/#666/#671; zero open PRs at
> 2026-12-31 discovery, scoped to that check), the Codex originals
> are in `acceptance/outputs/`, OD-05/OD-06 were ruled A/A and
> applied (#660), and the 30-Day Transformation Programme governs
> sequencing. Package definitions and dependencies below are
> preserved; no package is marked done or open by this head —
> current summary: `acceptance/outputs/REMAINING_GAPS.md`.

# Post-Sprint 1 Review — Slice C: Tier A Remediation Packages (Dependency-Aware)

Docs-only slice, 2026-12-29 (Asia/Calcutta). **No implementation, no repo
changes.** Development remains paused pending owner review; this file only
sequences and specifies the Tier A packages so they can start safely when
the pause is lifted.

## 0. Sources, baseline, evidence limits

| Source | Contribution |
|---|---|
| `~/workspace/audit01/remediation-programme.md` (AUDIT-01 Part V) | 27 work packages, Tier A = WP-01…06 + WP-13…16, gates G0–G5, owner decisions OD-01…17, effort 275–460 engineer-days all-in |
| Merged docs audit on main `eea0de6e` (PR #646): `docs/audit/PFO_MASTER_REMEDIATION_ROADMAP.md`, `PFO_INDEPENDENT_AUDIT.md`, `PFO_CAPABILITY_EVIDENCE_MATRIX.md` (local copy `~/workspace/post-sprint1/tree/docs/audit/`) | Post-Sprint 1 baseline: zero open PRs; Sprint 1 #635–#643, #645, #647 merged; residuals R1–R5; "Tier A first: WP-01, WP-02→03→04/05/06, WP-13→14→15, WP-16" |
| `~/workspace/post-sprint1/slice-a.md`, `slice-b.md`, `slice-c.md` | Merge chain/SHAs, capability matrix, residual detail (R1–R5) |

Limits:

- AUDIT-01 evidence was gathered pre-Sprint 1 (pinned `e064b29d` /
  baseline `71b6e30b`). Sprint 1 already narrowed parts of WP-02 (#636
  XIRR), WP-03 (#642 reconciliation), WP-04 (#638 risk, #647 illiquidity),
  WP-15 (#645 automation fencing). **Every package below must re-verify its
  repros on current main `eea0de6e` before scheduling** — merged ≠ diff
  landed, and no finding is claimed closed here on merge evidence alone.
- Full suite was not re-run on final main in the sources (last full:
  356 files / 4,457 tests IST at #631). Targeted Sprint 1 IST evidence is
  recorded in the merged audit; it is not a G1/G2 gate pass.
- **OD numbering:** remediation-programme OD-01…17 is used throughout.
  `future-roadmap.md` has a colliding OD register (its OD-05 = retention,
  OD-06 = access model) — do not mix them. Consolidating registers is a
  WP-26 docs-truth task.

## 1. Headline verdict: OD-05/OD-06 do not block Tier A

Remediation-register definitions:

- **OD-05** — terminal valuation for post-decision fills (fill price vs
  extend window vs exclude; residual R1 / A01-C05-02). Blocks **WP-09**
  (Tier B, quant). Default if deferred: exclude + label; never mix instants.
- **OD-06** — volume-cap buy/sell netting; paper pending-sell haircut and
  default-on risk limits (residual R2 / A01-C05-12). Blocks **WP-09,
  WP-12** (Tier B, quant/paper). Default: gross cap; exclude pending
  proceeds.

**No Tier A package depends on OD-05 or OD-06.** The merged roadmap's
"Owner decisions OD-05/OD-06 first" is correct for the Sprint 1 quant/paper
residuals (policy-blocked, P1 distortion R1), but it must not be read as
gating Tier A correctness/data-safety work. Tier A has its own, different
owner decisions (OD-01…04, OD-07…10, OD-15), each blocking only a slice of
its package — see §2. The only Tier A↔OD-05/06 contact points are shared
files/conventions, handled by serialisation, not by waiting:

- WP-02's valuation-quality/tie conventions will later be consumed by
  WP-09 terminal valuation; WP-02 must not pre-decide the OD-05 method.
- WP-13's store contract is a WP-12 dependency (paper durability); WP-13
  proceeds on its own contract, WP-12's pending-sell policy waits for OD-06.
- WP-06 secondary finding C05-14 (cost rounding) is owned by WP-09; WP-06
  sets the rounding rule, WP-09 applies it in simulation after OD-05/06.

## 2. Package map — safe without OD-05/06 vs blocked (and by what)

Effort = engineer-days, one experienced engineer, incl. tests/docs,
excl. owner-decision wait (AUDIT-01 §3). Tier A total ≈ 84–135 days.

| WP | Package | Tier/gate | Effort | Depends on | Safe w/o OD-05/06? | Actual blocker (slice only) |
|---|---|---|---|---|---|---|
| WP-01 | Contain live workflow risk; correct status record | A / G0 | S 2–4 | — | **Yes, fully** | OD-15 blocks *resumption* only, not containment |
| WP-02 | Headline return & valuation integrity | A / G1 | M 6–10 | — | **Yes** | OD-04 stale-suppression threshold (label-only slice safe) |
| WP-03 | Reconciliation from canonical replay | A / G1 | M 5–8 | WP-02 tie rule | **Yes** | WP-02 ordering only |
| WP-04 | Risk disclosure: identity, denominators, enums | A / G1 | M 8–12 | OD-04 | **Yes** | OD-04 denominator convention (identity/enum/cap slices safe now) |
| WP-05 | Ledger semantics & tax-report completeness | A / G1 | L 10–16 | OD-01…03 | **Yes** | OD-01 entitlement, OD-02 transfer order, OD-03 tax presentation (fail-closed/parity slices safe now) |
| WP-06 | Exact-money invariant at core and aggregates | A / G1 | L 12–20 | OD-04 rounding | **Yes** | OD-04 projection-boundary rounding (aggregate-check slice safe now) |
| WP-13 | Side-store single-writer & workspace divergence | A / G2 | L 10–16 | — | **Yes, fully** | None |
| WP-14 | Backup bundle, restore symmetry, capacity/retention | A / G2 | L 12–20 | WP-13 | **Yes** | OD-08 bundle-vs-exclusion, OD-07 retention (caps/warnings/validate-before-commit safe now; no deletion without OD-07) |
| WP-15 | Automation serialisation, tick, lifecycle | A / G2 | M 8–12 | WP-13 | **Yes** | OD-09 cadence mechanism, OD-07 retention (serialisation/lifecycle safe now; #645 fencing already landed) |
| WP-16 | Operator perimeter & global permission UX | A / G2 | S–M 4–7 | OD-10 | **Yes** | OD-10 token-implies-on confirmation (banner/401-UX slices safe under existing opt-in ruling) |

Blocked outright by OD-05/06 (for contrast, **not Tier A**): WP-09 quant
aggregate constraints & terminal valuation (M 8–12, G3) and the
pending-sell/default-limits slice of WP-12 paper durability (M 6–10, G3).
Their non-policy slices (e.g. WP-09 aggregate-cap mechanics under the
gross-cap default, WP-12 durability on the WP-13 contract) could proceed
under the documented defaults, but only if the owner explicitly adopts
those defaults — engineering must not guess R1/R2 policy.

## 3. Dependency graph and safe order

```
Lane D (data/ops):   WP-01 ─────────────────────────────► G0
                     WP-13 ──► WP-14 ──┐
                          └──► WP-15 ──┴──► G2 (with WP-16, WP-21-store, WP-27)
                     WP-16 ────────────┘
Lane F (finance):    WP-02 ──► WP-03 ──┐
                          └──► WP-04 ──┼──► G1 ──► (WP-08, WP-19 consume)
                               WP-05 ──┤
                               WP-06 ──┘   (WP-07 consumes WP-06 rounding)
Lane Q (quant, B):   [OD-05 + OD-06] ──► WP-09 ──► WP-10 ; WP-12 after WP-13
```

Rules:

- **Two independent Tier A chains** (finance G1, data-safety G2) plus WP-01
  containment; they parallelise across lanes with disjoint primary files.
- Within Lane F, WP-02's tie/quality rule lands before WP-03 and freezes
  conventions for WP-04; WP-05/WP-06 can run beside WP-03/WP-04 once
  hotspot ownership (§5) is respected.
- Within Lane D, WP-13's store contract lands before WP-14/WP-15 build on
  it. Serialise automation (WP-15) **before** any timer widening — #645
  fencing helps; lifecycle completion still precedes cadence changes.
- Owner decisions block only their slice; independent slices continue.
  Defaults in §2/§4 are fail-closed and labelled, never silent guesses.
- Each WP = own PR (or short stack) from fresh current main, exact-head CI
  green incl. browser journey + Secret Scan, IST leg for date/money,
  merged pinned, markers **read back on main**. Partial stays labelled
  partial; no check weakened to get green; dependency bumps co-update
  license pins in the same PR.

## 4. Packages in detail

### WP-01 — Contain live workflow risk; correct the status record (A, P0, G0, S 2–4d)

- **Findings:** A01-C09-03 primary; C10-07 counts, C01-14 secondary.
- **Root cause:** tree contradicted the recorded paused/Calculator-only
  parallel-agents gate (RC-12): hourly cron + 3-agent matrix + publisher
  with no path guard and broad `Bash(...)` tools. Status record can claim
  a gate the tree does not enforce.
- **Files:** `.github/workflows/parallel-agent-scheduler.yml`,
  `.github/workflows/parallel-agents.yml`,
  `docs/mission-r-closure/capability-evidence-matrix.md` (counts).
  Workflow files are owner-side sensitive: verify live GitHub state first
  (canary run `52107087063` `denied_tools` still unverified via connector);
  do not modify workflow YAML to chase permissions.
- **Target behaviour:** tree matches gate (cron/non-Calculator matrix
  removed or commented until canary verified) **or** GitHub-side disable
  recorded as the control with a named owner check; publisher diff guard
  refuses `.github/workflows/**` and out-of-scope paths; matrix summary
  counts recomputed from rows. No paid-agent run triggerable from tree
  state alone.
- **Acceptance/regression:** diff-reviewed workflow files; synthetic agent
  branch touching workflow paths refused by publisher guard; matrix counts
  match rows; live disable state evidenced, not assumed.
- **Migration/backup:** none. Rollback = revert PR (re-opens P0; requires
  owner note).
- **Dependencies/ownership:** none for containment; OD-15 gates resumption
  only. Lane D, single owner, owner-reviewed (workflow surface).
- **OD-05/06:** safe, unrelated.

### WP-02 — Headline return & valuation integrity (A, P1, G1, M 6–10d)

- **Findings:** A01-C02-01/02/15, C03-06, C04-01/08/09; secondary C04-07,
  C08-10. Sprint 1 #636 (XIRR endpoint isolation) and #638 (valuation
  quality) narrowed this — re-verify residuals on `eea0de6e` first.
- **Root cause:** XIRR root-isolation bounds mis-derived
  (`Xirr.ts:220-221`; coded interval excluded the true root → false
  "no root" on SIP+dividend streams); valuation tie/quality semantics
  diverge per engine (RC-04/05), stale prices present as current,
  annualisation day-count inconsistent.
- **Files:** `packages/calculators/src/Xirr.ts`,
  `packages/analytics/src/InvestmentLedgerAnalysis.ts` (hotspot),
  `TaxLotAnalysis.ts`, `ConsolidatedPerformance.ts`,
  `PortfolioPerformance.ts`, `apps/dashboard/portfolio-risk.js`,
  `investment-portfolio-overview.js`.
- **Target behaviour:** corrected bounds `(log(ratio)+1)/gap` with
  half-line clamps; accurate no-root wording; bracket policy for extreme
  short-horizon roots (labelled extreme vs unavailable); **one**
  valuation-selection rule — exact `asOf`+`recordedAt` tie = conflict
  (unavailable/warning naming both prices), identical in canonical and tax
  engines, input-order independent; zero price on open position =
  suspect/unavailable unless confirmed; worst-status propagation on account
  merge (unavailable > stale > estimated > verified); valuation age/quality
  propagated to every total-bearing surface incl. overview; one labelled
  annualisation day-count.
- **Acceptance/regression:** monthly-SIP+dividend regression + seeded fuzz
  (≥500 streams, NPV-residual check; target 0 false no-root, true no-root
  still fail-closed); tie repro identical across engines/orders; half-stale
  position reads 50% stale in both account orders; 5-year-old price cannot
  present as current (stale label now; suppression threshold per OD-04).
- **Migration/backup:** no stored-data migration; figures may change
  (XIRR becomes available, stale totals labelled/suppressed) — release-note
  as correctness fix. Rollback = revert.
- **Dependencies/ownership:** OD-04 only for stale-suppression threshold.
  Lane F lead package; its tie rule is WP-03's dependency and WP-04/WP-08/
  WP-19 convention source. Must not pre-decide OD-05 terminal method.
- **OD-05/06:** safe. (WP-09 later consumes these conventions.)

### WP-03 — Reconciliation from canonical replay (A, HIGH, G1, M 5–8d)

- **Findings:** A01-C03-01 (quantity leg), C03-02 (cash leg) — separate
  tests required — C03-11. Sprint 1 #642 (corporate-action reconciliation)
  narrowed this; residual R5 duplicate-dividend matching is WP-05-adjacent
  (OD-01/03) — re-verify scope on current main.
- **Root cause:** parallel quantity scan + transaction-only cash in the
  report re-derive what canonical replay already knows (RC-05), ignoring
  corporate-action legs → false breaks / workaround double-booking.
- **Files:** `packages/reports/src/InvestmentLedgerReconciliationReport.ts`
  (`:405,425-441,588-600`); canonical replay in
  `InvestmentLedgerAnalysis.ts` (read/consume, hotspot-owned by Lane F).
- **Target behaviour:** oversell, holdings, cash (incl.
  `corporateActionDividendCredits`, `corporateActionRightsCashFlows`)
  derived from the same replay with actions + corrections, same ordering
  and as-of/recorded-at visibility; expected cost basis compared even at
  zero quantity. No quantity-only patch (re-diverges on corrections/rights).
  Exposure note: exported reports API, no dashboard caller today — HIGH for
  the capability claim, not a live-UI break.
- **Acceptance/regression:** split/bonus disposal, correction variant,
  dividend and rights exercise/renunciation repros reconcile against true
  balances; genuine oversell still flagged; double-booking workaround no
  longer needed and double-count warning still fires if booked.
- **Migration/backup:** report output changes only. Rollback = revert.
  Dashboard statement path unchanged unless wired later (WP-25).
- **Dependencies/ownership:** WP-02 tie rule. Lane F, after WP-02.
- **OD-05/06:** safe.

### WP-04 — Risk disclosure: identity, denominators, enums (A, P1/P2, G1, M 8–12d)

- **Findings:** A01-C04-02/03/04/07/13/14/16/17/19, C03-12; secondary
  C04-01/08 (WP-02), C04-15 (WP-06). Sprint 1 #638/#647 narrowed
  stale-share, sector, illiquidity legs — re-verify.
- **Root cause:** identity not canonicalised (`Banking` ≠ `banking` splits
  concentration), denominators differ per surface, plain-JS boundary
  trusts enums (RC-01/05).
- **Files:** `PortfolioRiskSummary.ts`, `InstrumentClassification.ts`,
  `InstrumentClassificationRisk.ts`, `RiskAnalysis.ts`, `SharedOwnership.ts`,
  `MonthlyFamilyOfficeReport.ts`, `apps/dashboard/investment-allocation.js`,
  `investment-portfolio-overview.js`.
- **Target behaviour:** case-fold sector canonicalisation at classification
  write **and** every grouping/target boundary; explicit `liquid:false`
  wins over cash bucket; cap exposure mirrors sector fail-closed rule or
  all-equity denominator with unclassified row rendered beside shares (this
  slice must not wait for OD-04); then one denominator convention per
  OD-04 with denominator value printed; whitelist-validate
  bucket/kind/capBand/valuationStatus; history-spacing derived/checked,
  invalid periods-per-year degrades to unavailable; valued-floor + unvalued
  flag in coverage; inception-peak label + epsilon recovery; no invented
  currency, no null-unrealized-as-zero; allocator enforces share validity
  itself (duplicates, negative/>10000bp refused, exact-sum invariant).
- **Acceptance/regression:** `Banking`/`banking` 25+25% fires 50%
  concentration warning, target drift matches; cap repro no bare 100%;
  same sector one share (or printed denominators) across
  overview/policy/risk/monthly; bogus enums refused, distribution sums to
  total; yearly history annualises as yearly.
- **Migration/backup:** sector canonicalisation **is** a data migration —
  dry-run report of merged labels, backup first, reversible mapping
  retained; never silently rename owner labels without the report.
  Rollback = restore mapping + revert.
- **Dependencies/ownership:** OD-04 for denominator convention only;
  identity/enum/cap/allocator slices safe now. Lane F, conventions from
  WP-02.
- **OD-05/06:** safe.

### WP-05 — Ledger semantics & tax-report completeness (A, G1, L 10–16d)

- **Findings:** A01-C03-03/04/05/07/08/10/13; secondary C03-09 (WP-06),
  C04-11. Includes residual R5 (duplicate-dividend matching keys/tolerance
  + post-#642 repro still missing — capture before scheduling that slice).
- **Root cause:** bitemporal/entitlement semantics locally reasonable,
  mutually inconsistent (RC-04/05); tax engine weaker fail-closed checks;
  plain-object caller trust (RC-01).
- **Files:** `InvestmentLedgerAnalysis.ts` (hotspot, `:626,644,953,974,982,
  1237-1268,2199`), `TaxLotAnalysis.ts`, `CorporateActionCollection.ts`.
- **Target behaviour:** effective-date filter + position-independent
  surfacing for unapplied merger/spin-off/delisting, stale valuation
  suppressed/flagged after effective date, engines agree; entitlement
  basis per OD-01 (record date required, fail closed like rights, if
  ex-date chosen — never guess economics); transferred-lot order per
  OD-02, stated in tax assumptions either way; invisible/future actions
  cannot brick or leak into point-in-time views (visibility before
  duplicate/ambiguity checks); tax report shows interest/fees/taxes
  explicitly per OD-03 (default: separately, never omit); tax parity —
  currency validation, unapplied-type refusal, rule-set validation;
  engines re-validate `cashAmount` sign/consistency for plain-object
  callers. Tax-rule confirmation itself stays owner-gated/deferred
  fail-closed; rules configurable + versioned, never hardcoded when unsure.
- **Acceptance/regression:** future merger invisible at earlier as-of,
  surfaced without a position; same-day buy/sell entitlement matches OD-01
  in split/bonus/dividend; transfer repro gain/class matches OD-02 and is
  disclosed; post-cutoff duplicate does not break historical snapshot; tax
  repro shows ₹30 interest / ₹70 charges; USD deposit, bogus rule set,
  plain-object cash mismatch all refused.
- **Migration/backup:** historical figures may restate under OD-01/02 —
  version the semantics, label reports with rule-set version, keep prior
  reports reproducible. Rollback = prior rule-set version, not data rewrite.
- **Dependencies/ownership:** OD-01/02/03 block their semantic slices;
  fail-closed parity, visibility ordering, unapplied surfacing safe now.
  Lane F; serialise `InvestmentLedgerAnalysis.ts` with WP-02/03.
- **OD-05/06:** safe.

### WP-06 — Exact-money invariant at core and aggregates (A, G1, L 12–20d)

- **Findings:** A01-C02-05/06/07/09/11/12, C03-09, C04-15/18; secondary
  C08-10 `ratioBps`, C05-14 (WP-09). Includes residual R3 fractional
  total-basis rounding (#635) — exact repro still to capture from Codex
  review; root confirmed (float `Money`, sub-paise accepted).
- **Root cause:** float `Money` core; invariant asserted at inputs, not at
  core/aggregates (RC-03) → `0.1+0.2 ≠ 0.3`, binary-repr rounding
  (`2.675 → INR 2.67`), overflow digits invented, surfaces disagree by a
  paise.
- **Files:** `packages/models/src/common/Money.ts`,
  `LoanAmortizationMath.ts`, `FinancialPlanning.ts`, `FireSimulator.ts`,
  `FireWithdrawalSimulation.ts`, `PlanningAnalysis.ts`,
  `PortfolioOverlapAnalysis.ts`, `apps/dashboard/portfolio-risk.js`.
- **Target behaviour:** decided core representation (integer-paise `Money`
  or paise-validated constructor, half-up formatting; sub-paise refused
  per standing ruling); one disclosed rounding rule at the ledger
  projection boundary (risk/consolidated/overview/tax agree; fractional
  basis allocation sums exactly to total, remainder deterministic +
  disclosed); every paise **output** safe-integer checked incl. aggregates
  and derived fields (cancellation must not mask overflow); loan schedule
  paise policy or explicit fractional-paise labelling with reconciling
  totals; phantom-principal guard (balance strictly decreases);
  minimum-quantity refusal closing sub-tolerance gain/quantity (C03-09);
  overlap ids trimmed, zero-value holdings excluded/disclosed.
- **Acceptance/regression:** `0.1+0.2 = 0.3` in Money terms; sub-paise
  refused everywhere or rounded by the one rule; MAX_SAFE repros fail
  closed; loan identity `totalPrincipalPaid = principal −
  remainingBalance`; same position totals identically on
  risk/consolidated/overview/tax; R3 allocation repro sums exactly.
- **Migration/backup:** persisted amounts unchanged if already paise; any
  float-rupee stored values need conversion report with paise-difference
  listing, backup first. Rollback = revert + restore if converted.
  Split: aggregate checks first (shippable), core `Money` change is the
  long pole.
- **Dependencies/ownership:** OD-04 projection-boundary rounding; WP-07
  consumes the policy. Lane F; core change touches many callers — single
  owner, no parallel `Money` edits.
- **OD-05/06:** safe. (WP-09 applies the rule in simulation later.)

### WP-13 — Side-store single-writer & workspace divergence (A, G2, L 10–16d)

- **Findings:** A01-C06-01/02, C08-12, C09-06, C07-02; secondary C05-11,
  C09-01.
- **Root cause:** side JSON stores (workforce/paper/committee/automation/
  research) are a second, weaker database (RC-07): no single-writer/CAS,
  silent cross-instance loss, stale-tab save can regress registry/links.
  Workspace SQLite store itself is verified sound — do not re-open its
  atomicity.
- **Files:** `packages/ai/src/workforce-runtime.ts` (hotspot),
  `investment-committee.ts`, `packages/automation/src/durable-automation.ts`,
  `scripts/dashboard/paper-portfolio-persistence.mjs`,
  `workspace-database.mjs`, `scripts/dashboard/serve.mjs` (hotspot,
  preserve-merge).
- **Target behaviour:** one store-hardening pattern for all five stores:
  exclusive lockfile/singleton refusal at startup (cheapest, first) and/or
  compare-and-swap on generation/checksum re-read before rename, fail
  closed on mismatch; deep cross-field validation on load (checksum-valid
  bogus state refused); notification intent persisted before delivery; temp
  files `wx` + random suffix + `0o700` mkdir everywhere. Workspace save
  pins side-record tokens (or server-derived family/links, shared
  generation advance) so stale-tab save cannot regress registry/links.
- **Acceptance/regression:** two instances on one store → second refused
  or CAS conflict, zero silent loss (workforce/paper/automation repros);
  stale non-empty mirror cannot regress family/links in payload or backup;
  symlink-preplant test; bogus-enum automation state refused on load.
- **Migration/backup:** store files gain generation field — dual-read v1,
  write v2, refuse downgrade writes. Rollback = stop all instances,
  restore store copies, revert. Pre-change store copies retained.
- **Dependencies/ownership:** none. Lane D lead; its contract unblocks
  WP-14, WP-15, WP-17, WP-21 and WP-12 (paper) — freeze contract early,
  serialise `serve.mjs`/`workforce-runtime.ts`.
- **OD-05/06:** safe, fully. (Enables WP-12 durability; OD-06 policy slice
  of WP-12 still waits.)

### WP-14 — Backup bundle, restore symmetry, capacity/retention (A, G2, L 12–20d)

- **Findings:** A01-C06-03/04/05/06/08/09; secondary C09-05/06, C08-14.
- **Root cause:** backup scope ≠ product state (side stores absent from
  backups, false "everything else is in the payload" claim); growth
  without lifecycle/caps (RC-07).
- **Files:** `createOnlineBackup()`, `apps/dashboard/backup.js`,
  `docs/operations/LOCAL_BACKUP_AND_RECOVERY.md`, `workforce-service.mjs`,
  `investment-committee.ts`, `paper-portfolio-persistence.mjs`,
  `workspace-database.mjs`, `serve.mjs` (hotspot).
- **Target behaviour:** per OD-08 — recommended: backup bundle incl. all
  five side stores with manifest + deep verification; restore rolls them
  back symmetrically (post-backup approvals/paper never live beside a
  restored workspace). Minimum fallback: explicit exclusion list + runbook
  manual-copy + restore-order warnings + removal of the false claim, UI
  disclosed. Caps in runtime/store (tasks, approvals-per-task with dedupe,
  file bytes on load+save, committee path cannot bypass); paper directory
  fsync + capacity warning + compaction/export before the 32 MiB cliff;
  validate-before-COMMIT in `saveFamilyWealth`; deep-validate side records
  in backup verify; backup-dir size/count in status; aggregate DB capacity
  reporting; bounded free-text metadata; import-session
  retention/compaction policy. Retention per OD-07 — **no automatic
  deletion of financial records without explicit ruling** (default: caps +
  warnings + manual export, no prune).
- **Acceptance/regression:** bundle manifest covers all five side stores
  (or exclusion explicit in UI/doc); restore test — post-backup task/paper
  account absent after restore; 1,005 committee tasks / 50 duplicate
  approvals refused or deduped with bounded cost; malformed family record
  throws **before** commit and backup verify rejects it; capacity warnings
  fire before cliffs.
- **Migration/backup:** bundle format versioned; old backups restore with
  explicit side-store-absent warning; pre-restore backup always taken.
  Rollback = restore pre-change bundle.
- **Dependencies/ownership:** WP-13 contract first; OD-08 (scope) and
  OD-07 (retention) block only those slices — caps, warnings,
  validate-before-commit, claim correction safe now. Lane D.
- **OD-05/06:** safe. (Note: future-roadmap's colliding "OD-05 retention"
  is this package's OD-07 — do not confuse registers.)

### WP-15 — Automation serialisation, tick, lifecycle (A, G2, M 8–12d)

- **Findings:** A01-C09-01/02/04/05; secondary C10-02 panel (WP-25),
  C09-06 (WP-13). Sprint 1 #645 landed concurrency fencing/cancellation +
  scheduler (automation 26/26 ×3); lifecycle/UI/growth bounds remain —
  re-verify which legs stand on `eea0de6e`.
- **Root cause:** aggregate/race pattern + built-not-wired (RC-06/10);
  overlapping ticks, orphan recovery resurrecting runs, poison-pill jobs.
  Order matters: serialise **before** scheduling — a timer widens the
  concurrency window.
- **Files:** `packages/automation/src/durable-automation.ts`,
  `scripts/dashboard/committee-automation-service.mjs`, `serve.mjs`
  (hotspot).
- **Target behaviour:** mutex/queue per instance for tick/runNow; in-flight
  run ids excluded from orphan recovery; settle conditional on
  still-`running` at same attempt (cancelled/superseded recorded, never
  resurrected); per-job error isolation (missing handler / past `asOf`
  cannot poison-pill or mutate before validation); handler
  timeout/AbortSignal with abandonment semantics; then tick caller per
  OD-09 (unref'd overlap-guarded interval or shipped external-scheduler
  example; default: external example + overdue alerting) + runbook env
  vars + last-tick/next-due/overdue in monitoring; retention/pagination
  per OD-07, dead-letter acknowledge/resolve, `countMissed` truncation
  disclosed, list/tick benchmark at 50k runs.
- **Acceptance/regression:** deferred-handler test — overlapping ticks
  execute once; cancel-while-running stays cancelled; maxAttempts=1
  concurrent tick cannot dead-letter + duplicate; poison job does not
  starve later jobs; overdue job alerts when pump stopped; `listRuns` not
  quadratic at benchmark scale.
- **Migration/backup:** run/audit schema additions dual-read; retention
  never deletes without OD-07. Rollback = disable timer, revert. Do not
  close the automation-panel finding (C10-02) when only the tick lands.
- **Dependencies/ownership:** WP-13; OD-09 cadence, OD-07 retention block
  only those slices. Lane D, after WP-13 contract.
- **OD-05/06:** safe.

### WP-16 — Operator perimeter & global permission UX (A, G2, S–M 4–7d)

- **Findings:** A01-C07-01/09/10, C10-05; secondary C08-02/03 shipped
  exposure.
- **Root cause:** operator gate off by default by ruling, but
  token-set-yet-gate-off is a fail-open trap; permission state fragmented
  per panel (RC-08/13).
- **Files:** `scripts/dashboard/operator-auth.mjs`, `operator-session.mjs`,
  `serve.mjs` (hotspot), `apps/dashboard/app.js` + `index.html` (hotspot).
- **Target behaviour:** per OD-10 — token-present-implies-gate-on (closes
  fail-open trap; default recommendation, no change to the opt-in ruling
  assumed); shared-machine warning in launch banner at point of launch;
  topbar auth status/sign-in driven by `/api/v1/auth/status`; shared 401
  handler raising one actionable banner (signed-out/expired/gate-off tested
  per panel family); browser-profile/localStorage boundary documented;
  CSP/escaping/hostname gate retained; global throttle accepted/documented,
  operator reset only if owner asks. Loopback-only posture unchanged —
  any LAN/hosted exposure is a separate owner decision, out of scope.
- **Acceptance/regression:** token set + flag absent = gate on; banner
  states gate + shared-machine warning; expired session yields one banner
  with sign-in path, not per-panel scatter; existing CSRF/rebinding/session
  probes still pass.
- **Migration/backup:** config-semantics change — release note + startup
  log line. Rollback = revert (fail-open returns; owner note required).
- **Dependencies/ownership:** OD-10 confirms token-implies-on; banner and
  401-UX slices safe under existing ruling now. Lane D; serialise
  `serve.mjs`/`app.js` with WP-13/14/15.
- **OD-05/06:** safe. (Future-roadmap's colliding "OD-06 access model" is
  this package's OD-10.)

## 5. Ownership and merge-conflict hotspots

One owner per package at a time; lanes run concurrently only where primary
files are disjoint. Serialise edits (single writer, rebase on fresh main,
verify previous package's markers survive) on:

| Hotspot | Packages contending |
|---|---|
| `scripts/dashboard/serve.mjs` | WP-13, WP-14, WP-15, WP-16 (later WP-22/25) |
| `packages/analytics/src/InvestmentLedgerAnalysis.ts` | WP-02, WP-03, WP-05 |
| `packages/ai/src/workforce-runtime.ts` | WP-13, WP-14 (later WP-17/21) |
| `apps/dashboard/app.js` + `index.html` | WP-16 (later WP-25) |
| `packages/models/src/common/Money.ts` | WP-06 only — freeze other `Money` edits during core change |
| `.github/workflows/**` | WP-01 only, owner-reviewed |

Suggested lane ownership (roles, not people): Lane F finance owner
(WP-02→03, then WP-04/05/06 sequenced by hotspot), Lane D data/ops owner
(WP-01, WP-13→14/15, WP-16). Independent review per PR; reviewer ≠ author;
no self-merge of workflow/auth surfaces without owner note. Sprint 1
Codex-authored areas are merged history now — coordinate, don't duplicate;
residuals R1/R2 remain Codex-review items until OD-05/06 are ruled.

## 6. Recommended sequence once the pause lifts

1. **WP-01** containment + live-state verification (G0) — smallest, P0.
2. In parallel: **WP-13** contract (Lane D) and **WP-02** conventions
   (Lane F), each starting with repro re-verification on current main.
3. Lane D: WP-14 (caps/validate/claim slices first; bundle on OD-08),
   WP-15 lifecycle, WP-16 banner/401 (token-implies-on on OD-10) → G2.
4. Lane F: WP-03, WP-04 identity/enum/cap slices, WP-05 fail-closed slices,
   WP-06 aggregate slice → OD-01…04 rulings unlock semantic slices → G1.
5. OD-05/OD-06 ruling whenever the owner is ready — it unlocks Tier B
   WP-09/WP-12 (R1/R2) and nothing in Tier A waits on it; conversely Tier A
   completion must not be claimed as curing R1/R2 quant/paper distortion.

Gate claims: G1 (household figures) requires WP-02…06 acceptance green
under IST on Node 22 + full suite + browser journey with golden fixtures;
G2 (data safety) requires WP-13…16 (+ WP-21 store part, WP-27) two-instance,
stale-tab, backup/restore-symmetry and concurrent-tick tests. Until then:
figures/backup/automation stay PARTIALLY COMPLETE, live trading prohibited,
paid AI / licensed data / broker remain owner-gated fail-closed.
