> **Refresh head (2027-01-01, WP30-04):** still archived history.
> Baseline main is now `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); Sprint 3 integrated through #671
> after the Sprint 2 snapshot below. The sole current register
> remains [REMAINING_GAPS.md](REMAINING_GAPS.md); nothing below is
> a current outstanding-action list. The "Codex documents absent"
> statements in the historical snapshot are superseded — the
> originals are in this directory, preserved verbatim.

> Archived verbatim. Superseded by [current register](REMAINING_GAPS.md).

# Sprint 2 remaining gaps

- No settlement or conversion modelling for merger, spin-off, delisting or exchange suspension. CORP-006 stays enforced. Independent economic terms and owner-approved lot, tax, fraction and cash rules are prerequisites.
- A real second-device recovery drill and independent coverage of separately archived SQLite catalogs remain open. Automated tests use disposable directories. Rollback preserves concurrent changes for manual reconciliation.
- Windows process and storage timing can intermittently exceed the default five-second test limit. Keep normal concurrency in release validation and capture setup timing when failures recur.
- Strict JavaScript checks cover financial totals, paise input, operator authentication and private file setup. Remaining modules require incremental coverage.
- Committee briefs, provenance and paper configurations require operator-supplied structured evidence. Job pause and inspection are available. No unattended activation, provider use or live trading is authorized. Additional thesis editing and full configuration authoring remain open.
- The historical AUD-001 through AUD-086 corpus has not been supplied for independent cross-checking.

## Historical Sprint 1 snapshot

> Historical baseline. See [integrated audit register and handover](INTEGRATED_AUDIT.md) for later verification.

# Remaining gaps — remediation slice 1

Baseline `main` `69198be2` (2026-12-29). This register records gaps;
it closes none of them. Codex acceptance documents are absent, so no
Codex-confirmed closure is claimed (AUDIT_FINDINGS_STATUS.md).

## Evidence gaps (block closure claims)

1. Codex acceptance set missing: `CODEX_16_S1_RETEST_RESULTS.md`,
   `CODEX_FINDINGS_REGISTER.md`, `CODEX_RECOMMENDED_REMEDIATION_PLAN.md`
   and the fourth expected `CODEX_*.md` not found in repo, branches,
   PR artifacts, or workspace. Owner/Codex to supply into
   `acceptance/outputs/`.
2. 16-S1 delta retest not executed behaviourally (6 delta + 10
   standing). Static reads exist for C02-01/C03-01/C03-02/C04-01/
   C05-01/C05-02 only. Fresh verified copy now authorized; retest
   must run synthetic, IST, with actual results recorded.
3. Full-suite IST run on integrated main 69198be2 not on record
   (exact-head CI per PR is the current evidence).
4. Historical AUD-001…086 register unavailable; no closure claim
   possible until supplied.
5. 98/143 AUDIT-01 findings not independently re-verified.

## Functional gaps (standing, by area)

- Quant governance updated in Sprint 2. OD-05 A and OD-06 A accepted. Strategy exposure integrated in #658.
- Portfolio/risk: sector case-split (C04-03) evades concentration
  warning; zero-value stale-label edge unprobed.
- Ledger: fractional-share basis residual; duplicate-dividend
  matching; tax rules deferred fail-closed (owner gate).
- Persistence/backup: side-store JSON state absent from backups and
  can silently lose cross-instance state; retention/restore policy
  owner-gated.
- Automation: no timer/tick caller confirmed cured; cross-process
  exactly-once and no-timer UI residuals (#641/#645).
- AI/workforce: spend/approval/evidence guards are labels, not
  binding (pre-activation blockers; gates hold as shipped); paid
  activation owner-gated, Muse provider selected only.
- Product: mobile navigation absent ≤680px (C10-01);
  committee/automation/research API-only.
- Ops: parallel-agents workflow paused, canary denied_tools
  unverified (GitHub UI check owed); Windows diffs residual (#639);
  replay performance unbenchmarked (#643).
- Market data: NSE bhavcopy restricted (no systematic collection,
  redistribution, or simulation use without prior written
  permission); licensed-provider decision owner-gated.

## Programme shape (from AUDIT-01 / Tier A plan)

27 work packages, ≈275–460 engineer-days all-in. Tier A
(WP-01–06, WP-13–16, ≈84–135 engineer-days) is correctness/data-safety
first and does not depend on OD-05/OD-06 (those block Tier B WP-09/
WP-12). Live trading prohibited outright. Remediation proceeds in
focused PRs, CI green on exact head, no merge without review.
