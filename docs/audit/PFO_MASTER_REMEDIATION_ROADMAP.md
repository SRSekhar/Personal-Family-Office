> **Refresh head (2027-01-01, WP30-04): dated roadmap, superseded
> as current status.** Baseline `eea0de6e` and "development paused
> pending owner review and independent Codex review" below describe
> 2026-12-29. Since then the Codex originals landed in
> `acceptance/outputs/`, Sprint 2/3 integrated through
> #658/#666/#671 to baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671), OD-05/OD-06 were ruled
> A/A and applied (#660), and the owner launched the 30-Day
> Transformation Programme (2026-12-31), which governs sequencing
> now. Work-package definitions below are preserved as the
> AUDIT-01 record; their completion state is **not** re-stated
> here — see `acceptance/outputs/REMAINING_GAPS.md`.

# PFO Master Remediation Roadmap — 2026-12-29

Baseline main `eea0de6e`, zero open PRs. Source: AUDIT-01 143 findings /
27 work packages (≈275–460 engineer-days all-in), Sprint 1 residuals,
30-day roadmap. Development paused pending owner review and independent
Codex review of exact SHA `eea0de6e`. Confirmed defects, suspected risks
and missing capabilities are separated; P4 is a proposed band for
owner-gated enablement/deferred work (absent from source taxonomies).

## P0 — Critical correctness, data-loss, security

- WP-01 contain live workflow risk, correct status record (S, G0).
- WP-13 side-store single-writer & workspace divergence (L, G2).
- WP-14 backup bundle/restore symmetry incl. side stores (L, WP-13).
- WP-15 automation serialisation before any timer (M, WP-13); #645
  fencing landed, lifecycle/UI remain.
- WP-16 operator perimeter & permission UX (S–M, G2).

## P1 — Major financial correctness / broken core workflows

- WP-02 headline return & valuation integrity (M, G1).
- WP-03 reconciliation from canonical replay (M, WP-02).
- WP-04 risk disclosure identity/denominators/enums (M, OD-04).
- WP-05 ledger semantics & tax-report completeness (L, OD-01…03).
- WP-06 exact-money invariant (L, OD-04); includes #635 fractional-basis
  residual (float Money/sub-paise confirmed; exact repro to add).
- WP-09 quant aggregate constraints & terminal valuation (M, OD-05/06);
  residual R1 A01-C05-02 confirmed P1, disclosure in #637, distortion
  uncured, blocked OD-05. Residual R2 pending-sell cash credit
  (`paper-risk.ts`, cash-0 + pending sell funds buy), blocked OD-06.
- WP-25 P1 slices: mobile navigation, committee/automation/research UI.

## P2 — Important gaps and reliability

- WP-07 planning/FIRE/loan semantics; WP-08 attribution/benchmark/overlap.
- WP-10 point-in-time/walk-forward; WP-11 market-data licensing gate
  (NSE restricted, fail-closed); WP-12 paper durability/risk binding.
- WP-17 workforce governance binding; WP-18 AI spend/transport gates;
  WP-19 typed evidence/numeric guards; WP-20 consent/privacy/injection;
  WP-21 provenance/audit integrity. All pre-activation blockers.
- WP-24 CI reproducibility/toolchain; WP-26 generated status/docs.
- Residual R5 duplicate-dividend matching (hazard confirmed pre-#642;
  keys/tolerance and post-#642 repro missing; OD-01/03).

## P3 — UX, performance, maintainability

- WP-22 declared server package/API contract (incremental, XL).
- WP-23 package decomposition/dead code (XL, on next touch).
- WP-25 remaining product surface; WP-27 catalog/Windows/ops residuals.
- Residual R4 large-replay performance: suspected O(n²), unbenchmarked;
  benchmark and budget required before rating above P3.

## P4 — Future / owner-gated enablement (proposed band)

Paid AI activation, licensed market data, broker read-only, parallel-
agents resumption (canary verified first), RSS/external consent, hosted
deployment, tax filing claims, retention pruning, chat-token bridge L2.
Live trading prohibited outright without separate authorization.
Each requires explicit owner decision, pricing/data/spending review
where applicable, and gates G4/R4 cleared first.

## Sequencing

Tier A first: WP-01, WP-02→03→04/05/06, WP-13→14→15, WP-16.
Parallel lanes: finance, quant, data/ops, AI/security (after WP-13
contract), product/docs. Serialise hotspots `serve.mjs`,
`InvestmentLedgerAnalysis.ts`, `simulation.ts`, `workforce-runtime.ts`,
dashboard `app.js`/`index.html`. Each package: own PR from fresh main,
regression tests, exact-head CI, merge pinned, markers read back.
Owner decisions OD-05/OD-06 first — Sprint 1 residuals are
policy-blocked, not engineering-blocked. Never drop verification,
WP-13/14 data-safety, or automation serialisation to meet a date.
