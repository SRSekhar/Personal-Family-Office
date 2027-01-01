## Current handoff — 30-Day Programme baseline (2027-01-01, WP30-04)

**Read this section first. Everything below is dated history; where a
dated section below contradicts this head, this head governs.**

- Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); zero open PRs at 30-Day Programme discovery
  (2026-12-31), scoped to that check — this docs-only refresh did
  not re-verify live PR state.
- The Codex independent review is no longer "pending/unavailable":
  the original Codex documents are on main in `acceptance/outputs/`
  (historical pin `69198be2`, preserved verbatim), Sprint 2/3
  integration landed through #658/#666/#671, and the sole current
  acceptance summary is `acceptance/outputs/REMAINING_GAPS.md`.
  Muse's own audit/review is still not independent acceptance.
- OD-05/OD-06 are no longer pending: the owner ruled A/A and the
  rulings were applied (#660; see
  `docs/audit/OWNER_DECISION_CARDS_OD05_OD06.md` head and
  `REMAINING_GAPS.md`). Safe defaults elsewhere remain
  fail-closed/labelled.
- Evidence limits carried forward: #671's 4,590 tests are PR-body
  evidence (Windows and Linux CI), reported not re-run in this
  refresh; the physical two-device drill was not performed; the
  AUD-001…AUD-086 register remains unavailable within the searched
  scope in `acceptance/outputs/SPRINT3_ASSURANCE.md`.
- Operating mode: 30-Day Transformation Programme (launched
  2026-12-31). Implementation and PR opening proceed without
  waiting; PR completion/merging waits for the owner. Shared-file
  hotspot ownership is recorded in `.ai/PROJECT_STATE.md`
  (2027-01-01 head) and `acceptance/outputs/PARALLEL_REGISTER.md`.

---

## Current handoff — independent review / owner decisions (2026-12-29)

**Read this section first. Everything below is dated history.**

- Live main verified `00bbe4a5311845970769b34a831833608108ef5b`
  (docs PR #648); code baseline `eea0de6e1006aa949eea790f43c56112f699787f`
  is its ancestor, delta docs-only. Zero open PRs at refresh.
- Codex independent review: formal handoff in
  `docs/audit/CODEX_INDEPENDENT_REVIEW_HANDOFF.md`; review itself
  pending/unavailable — Muse audit is not independent acceptance.
- Owner decisions pending: OD-05 terminal timing, OD-06 pending-sell
  buying power — cards in `docs/audit/OWNER_DECISION_CARDS_OD05_OD06.md`,
  both recommend option A, safe defaults fail-closed/labelled.
- Tier A plan: `docs/audit/TIER_A_EXECUTION_PLAN.md`; no Tier A package
  depends on OD-05/OD-06. Development/remediation paused pending owner
  authorization and Codex findings.

---

## Current handoff — post-Sprint 1 (2026-12-29)

**Read this section first. Everything below is dated history.**

- Exact SHA for independent Codex review:
  `eea0de6e1006aa949eea790f43c56112f699787f`, zero open PRs.
- Codex: independently inspect merged #635-#647 diffs/tests/behaviour,
  AUDIT-01 Tier A and Sprint 1 residuals; do not duplicate Muse
  implementation; coordinate file ownership before remediation.
- Muse: primary developer/delivery owner, paused for feature work
  pending owner review of `docs/audit/` package and Codex findings.
- Next mission recommendation: Tier A remediation (WP-01, WP-02-06,
  WP-13-16) after owner decisions OD-05/OD-06 and Codex review.
- Ownership hotspots (one editor at a time): `serve.mjs`,
  `InvestmentLedgerAnalysis.ts`, `simulation.ts`,
  `workforce-runtime.ts`, dashboard `app.js`/`index.html`.
- Gates unchanged fail-closed; live trading prohibited; no paid
  activation, licensed data, broker, RSS or transfers without approval.

---

## PAUSED - autonomous development halted (2026-12-28)

**Read this section first. Everything below it is dated history.**

- Owner instruction 2026-12-28: complete current work only, no new
  missions/features/scope, pause autonomous and scheduled development
  agents, await further instructions. A comprehensive independent audit
  and master remediation roadmap will precede any resumption.
- Final integrated main before this documentation update:
  `71b6e30b0de2709d2888e12724b725e56495b25f` (PR #631 merge, Mission R
  Closure P1). Closure P0 PR #630 -> main `559c194f`; Mission R Days
  1-10 PRs #621-#629 -> main `a99cc39b`. CI Build + Secret Scan +
  Package success on exact merged heads (Publish skipped).
- Tests at PR #631 head (IST): full suite 356 files / 4,457 tests
  pass, `eslint .` clean, HTTP journey PASS; browser steps 24/25/28
  CI-verified on exact head.
- Open PRs: only Dependabot #620 (dev-dependencies group: globals,
  rimraf, typescript-eslint). Its Build check failed in ~15s on
  2026-12-28 (run 52227701373; Secret Scan success); not merged, left
  for the audit/remediation phase. No other open PRs; no unmerged
  prepared engineering work outstanding.
- Scheduler state: parallel-agents hourly scheduling remains paused,
  worker matrix Calculator-only, canary run 52107087063 diagnostics
  unverified via connector; do not resume until verified. No Muse
  development cron jobs are enabled (system feed/heartbeat only).
  Workflow YAML unchanged by this pause.
- Status honesty: workforce/financial-context/paper VERIFIED COMPLETE
  (local scope, backup limits disclosed in
  `docs/mission-r-closure/capability-evidence-matrix.md`);
  committee/automation/research PARTIALLY COMPLETE (API-only, no UI;
  automation explicit tick, no timer); whole product PARTIAL at
  owner/external gates, all fail-closed: tax confirmation, paid AI
  activation, licensed market data, broker/live trading, RSS/external
  consent, production policy, transfers, merger/spin-off/delisting
  economics, unruled policy flags.
- Outstanding risks: PR #620 red Build; committee/automation/research
  UI gaps; automation has no autonomous timer; workforce/paper state
  backup coverage limits as disclosed; intermittent smoke root cause
  historically uncaptured (watchdog retained); probe branch
  `muse/write-probe-20261227` remains (no delete tool).
- Next: none. Await owner instructions after independent audit.

# Handoff - 2026-12-28 (Mission R Days 1-9, Day 10 docs slice)

## Mission R Days 1-10 - current state (2026-12-28)

**Read this section first. Everything below it is dated history.**

- Live `main` at Day 9 merge: `3173c442` (PR #628). Mission R
  PRs #621-#628 merged in day order (Days 1-2, 3, 4, 5, 6, 7, 8, 9);
  verified in day reports: #624 head `1f17abb4` -> main `ea74caea`,
  #625 head `ea9ea897` -> main `e469da5f`, #627 head `a62d7910` ->
  main `6b57c6ce`, Build + Secret Scan success on exact heads.
  Heads/mains for #621-#623/#626 are not in the report files.
- Day 9 premium UX: PR #628 merged, head `5911c3fc`, main `3173c442`, 15 files =
  manifest, Build + Secret Scan + Package success on exact head
  (320px panel-tag wrap fix), merged pinned, main read back.
  COMPLETE (slice).
- Day 7 read-back gap: watchlist, portfolio-overlap and FIRE
  withdrawal-simulation files (6 manifest files incl. tests) are
  absent from the Day 9 integrated tree. PARTIAL; land or descope.
- Day 10 docs/release slice (this change) is local, PARTIAL until
  merged the same way. Release verdict: NOT release-complete.
  Evidence: `docs/product/MISSION-R-RELEASE-READINESS-2026-12-28.md`,
  `docs/product/PRODUCT_ASSESSMENT_2026-12-25.md` (Days 1-9 refresh),
  `docs/architecture/MISSION-R-QUANT-PLATFORM.md` (Days 5-10 status).
- Owner/external gates unchanged, all fail-closed: tax confirmation,
  paid AI activation, licensed market data, broker/live trading,
  external account/RSS consent, production policy, transfers,
  merger/spin-off/delisting economics, parallel-agents canary,
  unruled policy flags. No live trades, money movement, paid
  activation, restricted data or invented figures.
- Next: Day 10 PR CI green -> merge pinned -> read back -> final
  Mission R report; owner/external gates remain fail-closed.

# Handoff — 2026-12-19 (Mission 10 A–J + next wave P–R/F-persistence merged, PR #542–#562)

## Mission 10 + maximum-execution next wave — current state (2026-12-19)

**Read this section first. Everything below it is dated history.**

- **Merged to main (live-verified):** Mission 9 closed with increment 10
  documentation (PR #541, main `8d5d1079`). Mission 10 (Financial
  Intelligence & Decision Support) workstreams **A–J** then merged as
  PR #542–#551, followed by the independent review-fix PR #552. The
  maximum-execution next wave merged as PR #553–#563 (docs refresh last): **P** reporting/
  intelligence wiring, **M** security hardening, **N** database/ops,
  **O** import/reconciliation evidence (#557; #556 closed superseded),
  **Q** insurance/estate/obligations/alerts, **L** property/illiquid
  assets, **K** goals/budget/cashflow, **R** instrument classification,
  and **F persistence** (shared-ownership records in backup, workspace
  UI and consolidation). Gap waves **S/T/U** then merged as PR
  #564–#566: **S** UI/wiring completion (illiquid editor, EMI/SIP
  forecast rules, allocation editing, policy edit/delete, stale-valuation
  feed, beneficial-ownership selector, classification→risk wiring,
  drill-down consumption, monthly-report sections), **T** AI-record
  persistence, outcome-report endpoint, future-schema rollback drill and
  beneficial/legal-title split, **U** AI explanation producer
  (stub/Ollama-loopback only, fabrication guard), illiquid subcollection
  editing, multi-nominee editing and classification-conflict surfacing.
  Main head: `0e6dfab6` (PR #566 merge), zero open PRs at last live
  verification; CI and Secret Scan green on every merged head, including
  FIRE browser smoke (step 24) and browser product journey (step 28).
  Rights/merger/spin-off/delisting corporate-action economics remain
  explicitly unapplied pending owner decisions.
- **Maximum-execution mode (owner mandate 2026-12-19):** continue through
  the roadmap in dependency order without waiting for routine approval;
  merge green PRs autonomously where repository policy permits; never
  bypass CI, branch protection, or security scans; escalate only material
  financial assumptions, destructive operations, paid commitments, live
  trading, or irreversible changes. Approval cards remain a platform gate.
- **Owner decisions still open (fail-closed meanwhile):** tax-rule
  confirmation (shipped defaults are labelled assumptions), FIRE
  planner prefills,
  parallel-agents workflow probe log, payload-cap (10 MiB reached
  around 35k transactions) raise-vs-normalise, backup
  scheduling/encryption, licensed market-data provider / NSE
  permission, broker read-only access, AI provider activation.
- Workspace schema remains **v16** (33 required + 13 optional collections);
  FIRE online-backup tripwire 37; license-artifact pins 7. No paid
  providers, broker connections, live trading, or unlicensed market data.

**Read this section first. Everything below it is dated history.**

**Current state (2026-12-18, live-verified):** main head
`325cbabb` (PR #540), zero open PRs. Workspace schema v16 (33 required +
5 optional collections). Mission 9 merged so far: #513 family-setup
hardening, #514 schema v16 scaffolding (`fd955b45`), #515 corporate
actions (`5d9984dd`), #521 baseline cleanup (`2f63ba31`), #523 Sprint 1
initializer hardening (`71db9bc2`), #522 family account linking
(`c5c90e21`), #526 ledger-collections backup persistence (`4c0dd1a2`).
Start from [.ai/START_HERE.md](START_HERE.md).

**Merged 2026-12-13** (each verified under `TZ=Asia/Calcutta` with full
suite, typecheck, lint, HTTP journey, and merged only on green CI on the
exact head including browser-journey step 28): increments 1–9 as
PR #527–#535, then double-render sweep #537 and dependency/license-pin
fix #540. Increment 10 is this documentation refresh:

| # | Commit | Increment | Suite |
|---|--------|-----------|-------|
| 1 | `37056bf1` | #526 restore defect fix + v16 per-record validation | 250 / 2813 |
| 2 | `ada2a5b4` | Import session endpoints + restart-safe persistence | 251 / 2830 |
| 3 | `f8e7ff5a` | Dashboard Ledger import workspace | 252 / 2843 |
| 4 | `7166592b` | Reconciliation/correction loop closed | 252 / 2866 |
| 5 | `53cbe184` | Corporate-actions hardening | 252 / 2885 |
| 6 | `c2ecbc81` | Family wealth: liabilities + links server records | 252 / 2897 |
| 7 | `56f9a038` | S7 lifecycle + provenance + reporting dedupe | 253 / 2969 |
| 8 | `650bb600` | Backup/restore acceptance | 254 / 2977 |
| 9 | `a154a8d6` | Security hardening + product acceptance | 255 / 2985 |
| 10 | (this docs commit) | Documentation refresh | — |

**Exact next task:** owner rulings on the pending decisions (BACKLOG top
section / decision sheet items 1–7); queue implementation in ruling
order, fail-closed paths holding meanwhile. Standing merge discipline
unchanged: fresh branch from current main, PR, merge only on green CI on
the exact head (browser-journey step 28 arbitrates; it has both a flake
history and a record of real defects — never weaken assertions on a
hypothesis), verify main after each merge.

---

## Historical handoffs (superseded; kept for the record)

# Handoff — 2026-11-30 (24h mission FINAL: cycles 1–5 complete, main `353638cf`)

**Mission status (2026-11-30 ~22:10 IST / 16:40 UTC):** the 24-hour autonomous mission is complete. Main head `353638cfafd9ee448c5a464d65a5aee90793aaf3` (merge of PR #494). Mission starting main was `0ef67113` (merge of #464); ending main is `353638cf`. Full suite on main, re-verified locally on the exact head: **153 files / 1762 tests passed** (was 124 / 1292 at mission start; +29 files, +470 tests). Open PRs: 0. The mission authorization (PR create/merge without per-action approval) expires ~2026-12-01 03:09 UTC / ~08:39 IST — after expiry, re-confirm before merging or pushing unsupervised rather than assuming the waiver continues.

**All mission merges (each after CI green on its exact PR head, unless noted):**
- Cycle 1: #465 (Dependabot dev deps, merge `52350996`), #466 (claude-code-action 1.0.290, `7773c296`), #467 (docs: record merged PR #458 head, `72ba6710`), #468 (paper portfolio, ledger duplicate detection, market-data validation, AI advisory, portfolio dashboard, stale-PR automation; merge `d93f33c5`).
- Cycle 2: #469–#474 (paper reporting exports; ledger reconciliation + import/export; paper dashboard routes; CORP-007/008 opt-ins + AI provider-layer evaluation; historical-data validation + instrument master; security fixes F1–F3; docs close-out), main `d6727d5f` then `0849b442`, suite 133 / 1424.
- Cycle 3: #476 (docs, merge `a4af737a`), #477 (security F-S1–F-S5, `e8d15cd5`), #478 (market-data quality gate + walk-forward, `5ab0f4d5`), #479 (ledger findings + import recovery, `66a4b414`), #480 (consolidated family holdings, `9b36adb5`), #481 (dashboard operator-token gate, `6c24342b`).
- Cycle 4: #482 (security C4-1/C4-2, `49922f9c`), #483 (versioned universe/calendar, `b8538dcd`), #484 (ledger round-trip hardening + findings log, `11ef4312`), #485 (portfolio cash ledger + CORP-008 dividends, `f38ea7c6`), #486 (exportable backtest reports, `0ce251a3`), #487 (strategy-definition contract + AI harness, `5d320735`), #488 (docs close-out cycles 3–4, `adeaffbc`).
- Cycle 5: #489 (auth session + login form D-2, `267a0004`; CI 46443971252 / Secret Scan 46443971280 / Deploy 46443971357), #490 (versioned-store disk persistence, `805905a6`; CI 46453756113 / Secret Scan 46453756072), #491 (findings log in backup bundle v2, `4b25823d`; CI 46456814216 / Secret Scan 46456814354), #492 (security C5-1–C5-4, `621ca5b8`; CI verified via authenticated connector, mergeable_state clean — public API rate-limited, run IDs not retrieved), #493 (per-real-account cash splitting + paper snapshot round-trip, `6a264e11`; CI 46460950922 / Secret Scan 46460950303 / Deploy 46460950175), #494 (dataset content-digest gate verification + walk-forward ranking groundwork, `353638cf`; CI 46463210698 / Secret Scan 46463210676).

**What was built across the mission (highlights):** backtesting contracts + decision-time projection + next-bar-open simulator (PR #458 era, pre-mission); paper portfolio with cash-movement ledger and CORP-008 dividend income; consolidated family holdings; combined data-quality gate; versioned universe/calendar with disk persistence; findings log with backup/restore bundling; strategy-definition contract + walk-forward forwarding + ranking groundwork; operator-token gate + browser session/login; exportable run reports; security fixes F1–F3, F-S1–F-S5, C4-1/C4-2, C5-1–C5-4.

**Remaining limitations / open owner decisions:** F4 workflow-action pinning blocked (GitHub App lacks `workflows` permission, 403 — owner-actionable only); retention/licensing policy D1–D8 and restore-activation design still Proposed, NOT approved (gates paper-portfolio persistence store, run backup/restore bundling, restore activation, any deletion/pruning); authenticated-dashboard D-1 (accept the gate?) plus D-3–D-6 open (D-2 implemented); walk-forward stability-threshold proposal Proposed, NOT approved (D1–D7, no numeric value); live AI provider/model/endpoint/cost approval open; FIRE-planner browser smoke flake (run 46355421535) has not recurred since; hourly parallel-agents runs 140–144 failing at the agent step — owner log review needed; actual NSE lot/tick values, fractional-share permission, short-sale borrow/margin rules still open; no dashboard route/CLI for the versioned store yet; findings-log dashboard surfacing and partial-import outcome reports still out of backup/restore.

**Next highest-priority work:** owner decisions first (D-1 auth gate, retention D1–D8, stability-threshold D1–D7, live AI provider), then versioned-store dashboard/CLI wiring, paper-portfolio persistence store once retention approves, F4 once the App permission is granted.

**Integration lessons recorded this cycle (see `.ai/CURRENT_SPRINT.md` cycle-5 section):** `github push-files` reads the working tree, not the branch — check out the exact branch head before pushing, or docs from later stacked work leak into the push (happened on #489, docs-only, verified by tree diff); `pnpm build` intermittently fails in this sandbox leaving a stale `dist/` — explicit `tsc -b` on the packages is the reliable rebuild; the unauthenticated public API rate-limits at 60/hour on shared egress IPs — verify via the authenticated connector when it does.

# Handoff — 2026-11-30 (24h mission cycles 3–4: PRs #476–#487 merged, main 5d320735)

**Cycle 3–4 status (2026-11-30 ~17:45 IST / 12:15 UTC):** main head `5d32073517394a53cdbc7644f06d6413fb72fd9b` (merge of PR #487). Mission starting main was `0ef67113`; cycle-3 starting main was `0849b442`; cycle-4 starting main was `9b36adb5` (merge of #480). Full suite on main, re-verified locally by the cycle-4 integration coordinator: **148 files / 1656 tests passed** (was 133 / 1424 at cycle-3 start; +15 files, +232 tests). Open PRs: 0. Note: the cycle-3 docs close-out written earlier in `~/workspace/pfo-os-cycle3-docsclose` (main `66a4b414`, #480 still open) was never pushed and is superseded by this close-out.

**Cycle 3 merges:** #476 (docs: F4 findings, FIRE smoke analysis, stale-PR guide; merge `a4af737a`), #477 (security fixes F-S1–F-S5; merge `e8d15cd5`), #478 (combined data-quality gate + walk-forward CORP-007/008 forwarding + screening; merge `5ab0f4d5`), #479 (ledger reconciliation findings log + import recovery; merge `66a4b414`), #480 (consolidated family holdings; merge `9b36adb5`), #481 (dashboard operator-token gate; merge `6c24342b`).

**Cycle 4 merges (all after CI green on their exact PR heads):**
- #482 (merge `49922f9c`) — security fixes C4-1/C4-2 (quality-gate null-instrument TypeError, benchmark corporate-action evidence in screening). Full suite 141 / 1536. CI on head `1f072be9`: CI run 46397629002, Secret Scan run 46397629084, both success (verified via the authenticated connector; the unauthenticated public API was rate-limited at the time).
- #483 (merge `b8538dcd`) — versioned universe snapshots + trading-calendar versions with provenance, 8 quality-gate gaps closed (stores in-memory only, no disk persistence). Full suite 142 / 1556. CI on head `8b8fa7ab`: CI run 46402443505, Secret Scan run 46402443535, both success.
- #484 (merge `11ef4312`) — ledger import/export round-trip hardening (3 real bugs fixed) + durable reconciliation findings log with dashboard read view. Full suite 143 / 1597. CI on head `ca532c95`: CI run 46407103371, Secret Scan run 46407100845, Deploy run 46407100618 (Package success / Publish skipped), all success.
- #485 (merge `f38ea7c6`) — paper cash-movement ledger + CORP-008 dividend income. Integration fix: `paperReportToConsolidatedAccount()` now forwards the paper report's dividend/interest income instead of hard-coding 0, with a new regression test (19). Full suite 144 / 1609. CI on head `385ed4fa`: CI run 46411335124, Secret Scan run 46411335041, Deploy run 46411335007 (Package success / Publish skipped), all success.
- #486 (merge `0ce251a3`) — exportable backtest run reports (script-free HTML + 28-column CSV), nav reachability, privacy-copy correction. Full suite 145 / 1616. CI on head `55ddb5ab`: CI run 46413313438, Secret Scan run 46413313450, Deploy run 46413313456 (Package success / Publish skipped), all success.
- #487 (merge `5d320735`) — strategy-definition contract (hand-computed test: final INR 9,800, −2%), walk-forward strategy forwarding, AI advisory harness config (advisory only, no credentials/outbound calls). Full suite 148 / 1656. CI on head `2895a652`: CI run 46415705843, Secret Scan run 46415705848, both success.

**Still open:** F4 workflow-action pinning (Muse GitHub App lacks `workflows` permission, 403; `PFO_AUTOMATION_TOKEN` scope lists no Workflows permission); hourly parallel-agents runs 140–144 failing at the agent step (owner log review needed); retention/licensing and restore-activation proposals still Proposed, not approved; authenticated-dashboard decisions D-1–D-6 open (operator-token gate off by default); versioned universe/calendar stores are in-memory only; findings log not yet in the backup/restore bundle.

# Handoff — 2026-11-30 (24h mission cycle 2: PRs #469–#474 merged, main d6727d5f, CI green)

**Cycle 2 status (2026-11-30 ~06:30 IST / 01:00 UTC):** main head `d6727d5f6639dd698d6c072fe3da60a51750a498` (merge of PR #474). Starting main at cycle 2 was `d93f33c5` (PR #468); mission starting main was `0ef67113`. Cycle 1 merged #465–#468; cycle 2 merged #469–#474 (below), all after CI green on their exact PR heads. Open PRs: 0. Full suite on main, re-verified locally by the coordinator: **133 files / 1424 tests passed** (was 124 / 1292 at cycle-2 start; +9 files, +132 tests). Main CI verified green on `d6727d5f` via the public GitHub API: CI run 46366115145 (run #2203), Secret Scan run 46366115170, both completed/success 2026-11-30. (Deploy runs on PR heads only for this cycle; Deploy was green on #471 head 8f52c5a5: run 46359605684.)

**Cycle 2 merges:**
- #469 (merge `9f36a710`) — paper portfolio reporting exports IPM-08.6 (`paper-reporting.ts`: fail-closed validation, standalone HTML + CSV exports). Backtesting 18 files / 277 tests. CI on head `6aabe834`: CI 46354741384, Secret Scan 46354741325, both success.
- #470 (merge `6d49f39e`) — ledger reconciliation report + strict JSON/CSV import/export (preview-before-commit, identity-aware duplicate gate, round-trip export). Full suite 127 / 1338. CI on head `c2bc3218`: CI 46356137681, Secret Scan 46356137697, both success.
- #471 (merge `08982974`) — paper portfolio dashboard routes + `#paper-portfolio` view, real-ledger overview (total return on open cost, drawdown-unavailable statement), misleading corporate-action footer fixed. Full suite 129 / 1355. CI on head `8f52c5a5`: CI 46359605682, Secret Scan 46359605683, Deploy 46359605684, all success. Integration fix: the dashboard work added `xirr`/`xirrUnavailableReason` to `PaperPortfolioReport` on a base predating the paper-reporting validator, which fail-closed on the unknown field (17 tests failed on merge); the coordinator taught the validator the XIRR pair and rendered XIRR in both exports (+2 regression tests). Dashboard `.mjs` tests import `packages/backtesting/dist/index.js`, so the coordinator rebuilt `dist/` before testing — stale `dist/` fails them.
- #472 (merge `b1d28ddb`) — corporate-action adjustment opt-ins CORP-007/008 (split restatement of holdings only, dividend cash credit; both default OFF, labelled caller assumptions) + AI provider-independent layer evaluation doc + advisory-only harness (Bedrock/Claude, no credentials, no outbound calls). Full suite 131 / 1378. CI on head `85c3efc7`: CI 46360190005, Secret Scan 46360190020, both success.
- #473 (merge `668f85d0`) — historical-data validation cross-checks (adjustment ambiguity / double-counting, calendar mismatch, conflicting duplicates), instrument-master registry, corporate-action evidence reporting. Full suite 133 / 1416. CI on head `661c37c8`: CI 46362046938, Secret Scan 46362046923, both success.
- #474 (merge `d6727d5f`) — security fixes F1–F3 (ledger composite-key collision, market-data validation never-throws contract, advisory URL-credential rejection). Full suite 133 / 1424. CI on head `2fc64ba4`: CI 46364820525, Secret Scan 46364820599, both success. License-artifact inspector re-run by the coordinator: all 9 pins MATCH the lockfile.

**Known issues / open items:**
- Main CI run #2193 on merge `9f36a710` (PR #469) failed at "Verify FIRE planner in a real browser" although the identical tree passed CI #2192 on the PR head 6 minutes earlier (`git diff 6aabe834 9f36a710` empty; merged diff touches no dashboard/browser code). Pattern matches earlier intermittent CI failures (runs 46350047831, 46346863862). CI logs return 403 via the public API, so the exact browser error is unobservable here; the connector exposes no workflow re-run tool. Main CI has been green since (#2203 on `d6727d5f`). If the FIRE smoke failure repeats on a different tree, the smoke test itself needs a flakiness fix.
- F4 (pin 5 unpinned actions in `.github/workflows/deploy-dashboard.yml` to commit SHAs) is NOT merged: the Muse GitHub App token returns `403 Resource not accessible by integration` when creating a tree containing `.github/workflows/` changes (App lacks the `workflows` permission; verified twice). Needs the App granted workflow permission or a push via the repo automation token.
- The repo's own hourly parallel-agent scheduler (cron `7 * * * *`, `parallel-agents.yml`) keeps dispatching Claude Code batches on main into `agent/pfo-hourly-*` branches + PRs; the integration lead watches those PRs in the loop.
- Remaining deferred work: authenticated/private dashboard routes, stored/versioned universe and calendar workflow, general strategy authoring, owner-gated decisions (retention/activation D1–D8, NSE lot/tick values, short-sale rules, walk-forward stability threshold, run-record retention/bundling, dashboard auto-store policy), live AI provider decisions (doc §7), combined dataset+master+evidence quality gate, walk-forward forwarding of the new corporate-action opt-ins.

# Handoff — 2026-11-30 (PR #458 merged; HANDOFF correction reconciled onto main)

**HANDOFF head correction (2026-11-30):** the 2026-11-29 coordinator entry below names delivered head `ac5f4cf58d62a98ba625c787ecdf175f9b1ce1e0`, states PR #458 is open/ready/unmerged, and states nothing has been pushed yet with owner approval needed to retry the push. All three claims are superseded: the integrated 10-hour-session increment (all seven workstreams F + A + C + G + H + I + J; 45 files; full suite 116 files / 1175 tests passed) was pushed 2026-11-30 as delivered head `c59e6e5ce3f2ed1ec5a3380bdec3af7ae1c4f884`, and PR #458 is now **closed/merged** (merged 2026-11-30T03:03:47Z, merge commit `07f7c5d95ca5ac408622d28c852f91579c2eb08e`). CI verified green on the delivered head via the public GitHub API: CI run 46337658623, Secret Scan run 46337658636, Deploy PFO OS Dashboard run 46337658619 — all completed/success 2026-11-30. PR #464 is also **closed/merged** (merged 2026-11-30T03:03:54Z, merge commit `0ef671131bbf4c567c8fa647b0da658a9ee29e61`); `main` head is now `7773c296` (after #466 merged 2026-11-30). Do not retry the 2026-11-29 push — it already landed.

### Next steps
- Open PRs at this check: #465 (Dependabot dev-deps bump) — its CI failed at "Inspect packed dependency license artifacts"; the minimatch pin fix (10.2.6 → 11.0.9) was pushed to the #465 branch as `9bec38b4` on 2026-11-30 and CI is re-running. #466 (Dependabot bump of `anthropics/claude-code-action` 1.0.284 → 1.0.290) was merged 2026-11-30 as `7773c296`. No merge decisions are pending on #458.
- Remaining deferred work is unchanged from the 2026-11-29 entry (authenticated/private dashboard routes, stored/versioned universe and calendar workflow, general strategy authoring, owner-gated decisions on retention/activation D1s, NSE lot/tick values, short-sale rules, split restatement / dividend cash credit, walk-forward stability threshold and parameter-set selection, run-record retention/bundling, dashboard auto-store policy).

# Handoff — 2026-11-29 (Coordinator: all 7 workstreams F + A + C + G + H + I + J integrated, unpushed — push needs owner approval to retry)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains open, ready for review, unmerged (do NOT merge). Previous delivered head: `ac5f4cf58d62a98ba625c787ecdf175f9b1ce1e0` (CI green: CI 46283061673, Secret Scan 46283061561, Deploy 46283061572). This increment integrates all seven 10-hour-session workstreams into the main clone `~/workspace/pfo-os` (F was already integrated; A, C, G, I, H and J were merged in by the coordinator with manual conflict resolution in `simulation.ts`, ADR §5/§6/§7/§8/§9, acceptance §J/§K/§L/§M, BACKLOG, CHANGELOG and the `.ai` docs). **Nothing in this increment has been pushed yet**: the earlier push attempt for the F increment timed out on approval (`approval_expired` / `timed_out`) and, per the standing instruction, must not be retried unless the user asks to send it again. The new head SHA will be recorded in the next increment after that push.

### Integrated — Workstream H: lot-size / tick-size / fractional-share / short-position policies (SIM-021–SIM-031, added after the F + A + C + G + I integration)
- `SimulationQuantityPolicies` on `SimulationRunInput` (`packages/backtesting/src/quantity-policies.ts`, ~459 lines changed in `simulation.ts`): explicit per-instrument lot-size rules (`reject-order` / `round-down-to-lot`, enforced at placement, rounding recorded) and tick-size rules (`reject-order` / `round-to-nearest-tick`, constraining only the executed slippage-adjusted fill price on a grid anchored at zero, rounding recorded per fill as `tickAdjustmentMinorUnits` so reported slippage stays pure slippage). No NSE value is hardcoded or assumed. Fractional shares stay rejected by default; the explicit opt-in (1–6 decimal places) is labelled a caller assumption, quantities are held as scaled integers, and fills reduce to the largest paise-representable quantity (recorded as a shortfall) — never rounded silently. Short positions stay rejected with no opt-in (borrow/margin/buy-in semantics cannot be modelled without inventing them). All policies validated fail-closed and recorded in every run result. 20 new tests (11 simulator tests 28–38 + 9 unit tests).
- Coordinator merge notes: 7 conflicts in `simulation.ts`, all keep-both (imports, input/result fields, Throws doc, corp-disclosure block + `placementRejectedOrder` helper, corp-exclusion rejection + lot enforcement, result object). Two coordinator fixes were needed: the merged file dropped the opening `/**` of the quantity-policies doc comment (parse error) and the closing `}` of the corporate-exclusion `if` block (EOF parse error) — both restored; the corp-exclusion order literal also gained the `tickAdjustmentMinorUnits: 0` field H's `SimulationOrderResult` requires. ADR §5 items 7 and 8 are now both decided (H's item 7 + C's item 8).

### Integrated — Workstream J: run-result persistence under a reviewed contract (RUN-001–RUN-020, added after H)
- Reviewed persistence contract in `docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md` (ADR §9, acceptance §M) and implementation in `packages/backtesting/src/run-storage.ts` (`BacktestRunStore`) + `run-workspace.ts` (`BacktestRunWorkspace`) + run-path resolution in `host-storage-paths.ts`: one run record holds the complete `SimulationRunResult` plus the complete `BacktestRunConfiguration`; the run-record id is the SHA-256 digest of the canonical JSON; dedicated SQLite run catalog (`runs.sqlite`, schema v1) with immutable canonical-JSON artifacts, following the dataset-storage patterns with no dataset-catalog migration; storing the identical run is idempotent, a different re-run is a new record, stored runs are never updated in place (SQLite immutability triggers) and never automatically deleted/pruned/expired (no delete/prune/expire API, test-pinned; keep-all until the proposed retention policy is approved). Fail-closed validation before storage and on every load (engine/timing, INR, canonical timestamps, digests, result/configuration coherence, dataset provenance binding, full money reconciliation); tampered/missing runs fail verification explicitly and are never repaired or served. No dashboard route, backup/restore bundle or restore activation. 26 new tests (23 run-storage + 3 run-path tests; stored results are genuine `runSimulation()` outputs).
- Coordinator merge notes: J's ADR §7 / acceptance §K collided with C's §7/§K, so J's sections are renumbered to ADR §9 / acceptance §M everywhere (ADR §4 bullet, persistence doc, README, CHANGELOG, BACKLOG, acceptance intro). The acceptance "remaining simulator gaps" line now lists only dashboard integration as open.

### Integrated — Workstream I: walk-forward / out-of-sample evaluation (WF-001–WF-012, added after the F + A + C + G integration)
- `runWalkForwardEvaluation()` in `packages/backtesting/src/walk-forward.ts` (evaluation version `walk-forward-v1`), exported from `@pfo/backtesting`: composes the existing `runSimulation()` only — `simulation.ts` was not touched. Caller-configured windows only (id, in-sample/out-of-sample kind, start, end, decision times; at least one of each kind); each window is an independent run restarting from the base initial capital, so no cash, holding or decision state leaks between windows and no out-of-sample window can inform an in-sample decision. Fail-closed before any window runs (overlapping/non-chronological windows, decision times outside their window, windows outside the base run window or dataset/calendar coverage, missing side, insufficient history). Parameter stability is descriptive dispersion only (mean, population SD, min, max, range) of total return, max drawdown and XIRR; no stability threshold, no optimiser, no set selected/ranked/recommended. 17 new tests in `packages/backtesting/tests/walk-forward.test.ts`.
- Coordinator merge notes: both C and I had added an ADR §7 and an acceptance §K in their own clones; in the integrated tree the benchmark metrics keep §7/§K and walk-forward is renumbered to ADR §8 / acceptance §L (CHANGELOG and BACKLOG references updated to match). Two of I's tests asserted the old corporate-action limitation text ("Corporate actions are NOT supported") and were updated to the enforced wording from Workstream A (same strengthening applied earlier to the F dashboard tests). One coordinator copy error briefly left `walk-forward.ts`/`walk-forward.test.ts` at `packages/backtesting/` root (365 lint errors); the strays were removed and the files live only in `src/`/`tests/`. Full suite after I: **114 files / 1129 tests passed** (see Verification below).

### Integrated — Workstream F: simulator dashboard integration
- `POST /api/v1/backtesting/runs` (`scripts/dashboard/backtesting-run.mjs`, `apps/dashboard/backtesting-run.js`, `#backtesting-runs` view) behind `PFO_BACKTESTING_ENABLED=true` and the loopback-only check; explicit run configuration without `strategy`, dataset references by `{ id, version }`, server-derived `explicit-orders` strategy digests; no file input, no auth/fake login, runs not persisted. 15 new tests; live smoke check returned 201, engine `simulation-v2-next-bar-open`, final 990,000 paise, total return −1%.

### Integrated — Workstream A: corporate-action evidence contract and enforcement (CORP-002–CORP-006)
- `CorporateActionEvidence` in `packages/backtesting/src/contracts.ts` (split, dividend, rights, merger, spin-off, delisting; `effectiveAt`, required `availableAt`, `recordedAt`, source evidence, per-type numeric field where defined), validated in `validation.ts`, exposed point-in-time in the TIME-007/UNI-007 projection (visible only when knowable AND effective; corrections latest-`recordedAt`-wins; ambiguous corrections fail closed), enforced in `simulation.ts` (split/dividend exclusion re-checked at the fill session open; `reject-any-action` rejects for any in-window event; rights/merger/spin-off/delisting reject under exclude/require-complete; CORP-005 double counting rejected; CORP-004 late-knowledge rejection under require-complete). No policy adjusts a price, holding quantity or cash — split restatement and dividend cash credit remain open business decisions; absent evidence cannot be detected (recorded as a limitation in every run result). 18 new tests in `packages/backtesting/tests/corporate-actions.test.ts`.

### Integrated — Workstream C: benchmark and risk-adjusted metrics (IPM-08.4, MET-001–MET-012)
- `SimulationMetricsConfiguration` on `runSimulation()` (`packages/backtesting/src/benchmark-metrics.ts`) and pure calculators in `packages/calculators/src/RiskAdjustedMetrics.ts`: volatility (annualised sample sd), Sharpe (explicit risk-free rate), Sortino (explicit minimum acceptable return), turnover, benchmark comparison (total return, arithmetic alpha, tracking error, information ratio) — all explicit-configuration only, nothing defaulted or invented; fail-closed rejection for missing benchmark/rate/target or uncovered rate period; uncomputable metrics reported unavailable with reasons. 21 new tests (9 calculators, 12 backtesting).

### Integrated — Workstream G: retention/licensing policy proposal + crash-safe restore activation design (PROPOSED, not approved)
- `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md` and `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md` (both status Proposed; 8 open decisions D1–D8 each; D1 gates any implementation). Fail-safe code only: pure `generation-manifest.ts` validator (no I/O, no switching) plus 16 new tests (13 generation-manifest, 3 no-automatic-deletion). No deletion, pruning, rotation, pointer, lock or activation code.

### Coordinator integration fixes (in the main clone, not in any workstream clone)
- Resolved the C merge conflicts in `simulation.ts` (kept A's `corporateActionEvents` block and C's `baseMetrics`/`computeRiskMetrics` assembly), ADR §6 (kept A's enforced corporate-actions bullet, merged C's benchmark sentence into the Metrics bullet, dropped C's stale "NOT supported" bullet), acceptance §J (both A and C now recorded done) and BACKLOG (kept F, C and G sections).
- Restored C's `packages/calculators/src/index.ts`, `packages/backtesting/src/index.ts` and `packages/calculators/README.md` changes, which the first `--3way` apply had silently dropped when other files failed; rebuilt `dist/` so the new calculators export resolves.
- Fixed root-lint failures in C's `benchmark-metrics.test.ts` (removed unused `OPEN2`/`OPEN3`/`OPEN4` constants; C's own lint run covered `src` only).
- Updated the two F dashboard tests that asserted the old corporate-action limitation text ("Corporate actions are NOT supported") to assert the new enforced wording ("Corporate actions are enforced from supplied evidence" + "No policy adjusts a price") — a strengthening, not a weakening; both tests still verify the limitation is recorded and the route result matches a direct `runSimulation()` call.

### Verification (local, main clone, Node v24.22.1 / pnpm 11.25.0)
- `pnpm build` passed; `pnpm typecheck` passed; `pnpm lint` (whole repo) passed, exit 0.
- Full suite: **116 test files / 1175 tests passed** (baseline 107 / 1042; +9 files, +133 tests: F +15, A +18, C +21, G +16, H +20, I +17, J +26). No existing test weakened.
- Chromium browser smoke not run locally; `pnpm audit` blocked by sandbox registry policy; CI not run — no push yet, so no CI runs exist for this increment.

### Next steps
- **Owner approval needed to retry the push** of this integrated increment (all 7 workstreams: F + A + C + G + H + I + J, one consolidated snapshot push via `github push-files`); after push, verify remote HEAD and empty diff, reset local branch, verify GitHub Actions via the public API for the exact pushed SHA, and record the run IDs in the next HANDOFF.
- All 7 planned workstreams are now integrated. Remaining deferred work (only after the push lands and the owner decides): authenticated/private dashboard routes and safe browser upload/file-selection boundary, stored/versioned universe and calendar workflow, general strategy authoring beyond explicit orders, and any implementation gated on owner decisions (retention/activation D1s, NSE lot/tick values, short-sale rules, split restatement / dividend cash credit, walk-forward stability threshold and parameter-set selection, run-record retention/bundling, dashboard auto-store policy).
- Open decisions awaiting the owner: retention D1–D8, activation D1–D8, split restatement / dividend cash credit semantics, announced-but-not-yet-effective action visibility, record/pay-date modelling, walk-forward stability threshold and parameter-set selection, actual NSE lot/tick values, fractional-share permission, short-sale borrow/margin rules, run-record retention/bundling/restore activation, whether the dashboard run route stores every run automatically or only operator-kept runs. No implementation may start on those until the relevant D1 is approved.

# Handoff — 2026-11-29 (Workstream G: retention/licensing policy proposal + crash-safe restore activation design)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged (ready for review; do NOT merge). Base head: `ac5f4cf58d62a98ba625c787ecdf175f9b1ce1e0`. **This workstream did not push anything** — it worked only in the isolated copy `~/workspace/pfo-gov`; the coordinator integrates and pushes sequentially. There is therefore no new implementation head SHA to record here; a commit cannot name its own SHA, and the push SHA will be recorded by the coordinator after integration.

### Delivered — documents first (both PROPOSED, not approved)
- **Retention/licensing policy proposal** (`docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`): license categories (`reviewed-permissive` / `reviewed-restricted` / `reviewed-prohibited` / `unreviewed` / `unknown`; evidence, not proof; no provider terms claimed), retention proposed per artifact type (source artifacts, dataset versions, catalog, managed backups, restore generations, orphans, staging — indefinite by default, keep-all backups recommended), provenance, backup retention, storage growth (resource ceilings, review thresholds that trigger review never deletion), the only permitted manual deletion process (explicit, per-item, owner-confirmed, auditable, never automatic), auditability (existing provenance + deletion-ledger gap), legal/operational constraints, and a destructive-operation inventory of `storage.ts`. Records 8 open decisions (D1–D8) and the owner approval needed before any implementation.
- **Crash-safe restore activation design** (`docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md`): UUID generation identifiers (never reused), `PFO-BACKTEST-GENERATION` v1 manifest, atomic switching via a pointer file + atomic rename + fsync (recommended over symlink / env-var / in-place-copy, with reasons), the activation sequence and its preconditions, recovery after interruption at every step (one atomic commit point; pointer authoritative; no auto-rollback; fail closed on startup), rollback as re-activation of the superseded generation, single-writer lock concurrency, backup/generation visibility, failure recovery, and a test plan for the future implementation. Records 8 open decisions (D1–D8); D1 (approve the pointer-file design) gates any activation code.
- **No ADR was created.** Both documents are proposals, not decisions; an ADR should be written only after the owner approves them (or the relevant parts). Creating an ADR now would imply approval that does not exist.

### Delivered — fail-safe code only
- `packages/backtesting/src/generation-manifest.ts` (new, pure, no I/O): `parseGenerationManifest()` (strict `PFO-BACKTEST-GENERATION` v1 validation — rejects unknown fields, wrong format/version, malformed UUIDs/digests/paths/timestamps, negative counts, inconsistent integrity records), `validateActivationPreconditions()` (checks every activation precondition and fails closed with all reasons), `isGenerationId()`. Exported from `@pfo/backtesting`. There is no activation/switching function anywhere in the package.
- `packages/backtesting/tests/generation-manifest.test.ts` (new, 13 tests): valid-manifest acceptance, rejection of each malformed field class, the full fail-closed precondition matrix, and a pinned export list proving no `activate*`/`switchStore` function exists.
- `packages/backtesting/tests/no-automatic-deletion.test.ts` (new, 3 tests): no delete/prune/expire/purge API on the `BacktestDatasetStore` or `BacktestDatasetWorkspace` surface (instance + static), pinned prototype surface for both classes, and a behavioural proof that `checkIntegrity()` reports an orphan artifact without deleting it. Two of the 16 new tests initially failed on my own fixture bugs (a wrong UUID-group pattern in the backup-id regex — first UUID group is 8 hex, not 4 — and private store methods missing from the expected surface list); both were fixed in the test/helper, no production behaviour was weakened.
- No deletion, pruning, expiry, rotation, pointer, lock, endpoint or active-store switching code was added. No change to `simulation.ts` or any other engine. Docs updated: `.ai/BACKLOG.md`, `.ai/PROJECT_STATE.md`, `.ai/CURRENT_SPRINT.md`, this HANDOFF, `CHANGELOG.md`, `packages/backtesting/README.md`.

### Tests
- Backtesting package: 9 files / 126 tests passed (was 7 files / 110 tests; +2 files, +16 tests).
- Full suite: **109 test files / 1058 tests passed** (was 107 / 1042; +2 files, +16 tests). No existing test weakened.

### Verification (local, Node v24.22.1, pnpm 11.25.0)
- `pnpm build` passed; `pnpm typecheck` passed; `pnpm lint` (ESLint, whole repo) passed — clean, exit 0. (One lint finding during development — missing return type on a test helper — was fixed; the final run is clean.)
- `pnpm test` — **109 test files / 1058 tests passed**.
- Chromium browser smoke not run locally; `pnpm audit` blocked by sandbox registry policy (403 `policy_denied`); CI not run from this environment (no push from this workstream — CI runs after the coordinator integrates and pushes).
- Nothing was pushed, merged, or marked ready; PR #458 state is unchanged by this workstream.

### Limitations / next steps
- Owner decisions still open: retention D1–D8 and activation D1–D8 (see §11/§13 of the two documents). D1 of each gates any implementation. Until then: no deletion code, no retention timer, no backup rotation, no pointer/lock/activation code.
- The generation-manifest validator is usable by a future implementation but does not enable one by itself; the §14 test plan (pointer round-trip, crash injection at every activation step, rollback, concurrency, startup validation) must be built with that implementation.
- Retirement (marking a version ineligible for new runs without deleting it) is recommended in the policy as the preferred alternative to deletion, but is not designed or implemented; it needs its own design.
- Keep PR #458 draft/open/unmerged absent explicit owner approval.
# Handoff — 2026-11-29 (simulator dashboard integration, Workstream F)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 is now ready for review (draft: false, open, unmerged). Previous delivered implementation head: `ac5f4cf58d62a98ba625c787ecdf175f9b1ce1e0` (docs HANDOFF correction naming `7858735a`). This increment's own push SHA cannot be named here — a commit cannot accurately name its own SHA in its own tree — and will be recorded in the next increment after push, per the established pattern.

### Delivered — simulator dashboard integration
- `POST /api/v1/backtesting/runs` (`scripts/dashboard/backtesting-run.mjs`, `scripts/dashboard/serve.mjs`) and a Simulation runs dashboard view (`apps/dashboard/backtesting-run.js`, `#backtesting-runs` in `index.html`) behind the existing `PFO_BACKTESTING_ENABLED=true` opt-in and the loopback-only API check. Runs take an explicit configuration (without `strategy`), explicit universe/calendar JSON, dataset references by `{ id, version }`, decision times, explicit per-decision order intents and explicit execution assumptions, and return the `runSimulation()` result (engine `simulation-v2-next-bar-open`). No file input or filesystem path is accepted; a caller-supplied `strategy` is rejected and the server derives the `explicit-orders` strategy digests (SHA-256 of canonical orders JSON). Run results are not persisted. No auth/session system is introduced; the dashboard stays loopback-only.
- Docs: `docs/architecture/IPM-08-SIMULATION-DASHBOARD.md`, simulation-runs section in `packages/backtesting/README.md`, `.ai/BACKLOG.md`, `CHANGELOG.md`, `.ai/CURRENT_SPRINT.md`, `.ai/PROJECT_STATE.md`.
- Tests: 15 new (11 request-boundary in `scripts/dashboard/backtesting-run.test.mjs`, 4 HTTP integration in `scripts/dashboard/serve.test.mjs`), all passing; synthetic fixtures only. Full suite 108 files / 1057 tests passed (baseline 107 / 1042), build/typecheck/ESLint passed. CI on this head to be verified via the public GitHub API after push and recorded in the next increment; do not claim CI passed until that verification lands.

# Handoff — 2026-11-29 (next-bar-open execution engine, TIME-006/EXEC-001)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Implementation head: `7858735abb8c7ea9ed0ae31622ec876b70e1c1a7` ("feat(backtesting): implement next-bar-open execution engine (TIME-006/EXEC-001)"). Previous head: `9752be5e8edbb632e9a479471a58115dcaa212ad` (TIME-005/TIME-006 simulator).

**HANDOFF head correction (2026-11-29):** the previous HANDOFF named implementation head `9752be5e8edbb632e9a479471a58115dcaa212ad` (the simulator head) as the prior delivered head; this corrects it to the delivered, pushed head `7858735abb8c7ea9ed0ae31622ec876b70e1c1a7`, verified against the remote branch and PR #458 (head `7858735a`, base `main`). CI verified independently via the public GitHub API on this exact head: CI run 46271406109 (run 2175, `.github/workflows/ci.yml`, completed/success, updated 2026-11-29T14:13:20Z), Secret Scan run 46271406019 (run 1971, completed/success, updated 2026-11-29T14:11:12Z), Deploy PFO OS Dashboard run 46271406032 (run 1258, completed/success, updated 2026-11-29T14:11:23Z); all three created 2026-11-29T14:11:01Z. This correction commit's own SHA cannot be named here — a commit cannot accurately name its own SHA in its own tree — and will be recorded in the next increment after push, per the established pattern.

### Delivered
- **Next-bar-open execution engine** (`packages/backtesting/src/simulation.ts`, `runSimulation()`, engine `simulation-v2-next-bar-open`): the v1 same-bar-close slice is superseded and no same-bar-close execution remains in the code. Fills execute at the open of the next eligible trading session after the decision, per the configured calendar — never on the signal bar. TIME-006 and EXEC-001 are satisfied.
- **Fill-bar visibility rule (documented in code, ADR §2.5/§6, acceptance §J):** the fill session must open strictly after the decision time and be listed in the configured calendar; the fill bar must have `recordedAt` within the run `recordedAtCutoff` and an `availableAt` present (never inferred, but not required to precede the fill, because the bar-level `availableAt` attests publication of the complete daily bar while the fill consumes only the `open`, observable at the session open); only the `open` is used for the fill price; fill-bar versions resolve from the run knowledge state (latest `recordedAt` wins, disclosed — so a correction recorded before the cutoff may change the fill open relative to what was observable at the open, while the decision itself never sees the fill bar); the volume-participation cap is a retrospective check against the fill bar's realised volume. A session that had already opened by the decision time is skipped to the following calendar session; a missing or unusable bar for the next session rejects the order outright (never skips ahead to hide missing data, never substitutes a price).
- **Chronological settlement:** orders are pending until their fill session opens; pending fills settle before the next decision at or after their session open (in fill-time order), fills still pending after the last decision settle before metrics, and affordability is evaluated at settlement time — so a later decision made before an earlier order's fill session opens cannot spend or sell what has not yet filled. Membership is checked at the decision time and again at the fill session open.
- **Audit trail:** every execution record retains signal time (`signalAt`), execution time (`executionAt`, the fill session open), reference (fill) bar, fill price and rejection reasons. Costs/slippage apply to the actual open fill price. Holdings with no visible bar are valued at their latest fill price with disclosure (never a stale or later price).
- **EXEC-001 passes exactly** (test 19: final INR 981, −1.9%); EXEC-002, holiday/weekend calendars, fill-time membership, corrected fill-bar opens, pending fills, missing-availability and ambiguous fill-bar rejections covered by tests 20–27. ADR §2.5/§5/§6 and acceptance §B/§D/§J updated to the v2 semantics; the v1 deviation is retained only as history.
- No provider, broker, live data, household-ledger, storage or retention change. No market data invented; all tests use synthetic fixtures.

### Tests
- `packages/backtesting/tests/simulation.test.ts`: 27 tests, all passing — the 18 v1 tests rewritten for next-bar-open semantics plus 9 new tests (EXEC-001 fixture, EXEC-002, holiday calendar, fill-time membership, corrected fill-bar open, pending fills, missing availability, ambiguous correction, fill-bar close never used). No existing test weakened outside the superseded v1 semantics.

### Verification (local, Node v24.22.1, pnpm 11.25.0)
- `pnpm build` passed; `pnpm typecheck` passed (whole repo via `pnpm test` chain); ESLint clean on changed files (two findings in the new code — array-type style, `prefer-const` — fixed).
- `pnpm test` — **107 test files / 1042 tests passed** (was 107/1033; +9 tests). Backtesting package alone: 7 files / 110 tests passed.
- Dashboard smoke tests: `scripts/dashboard/serve.test.mjs` passed inside the suite. The three Chromium browser smoke tests were NOT run locally — Chromium download failed in this sandbox — so they are covered by CI only.
- `pnpm audit --audit-level=high` could not run here — the sandbox registry policy denies the audit endpoint (403 `policy_denied`); CI's audit step covers it.
- CI verified independently via the public GitHub API on the pushed head `7858735abb8c7ea9ed0ae31622ec876b70e1c1a7`: CI run 46271406109 (run 2175, completed/success, updated 2026-11-29T14:13:20Z), Secret Scan run 46271406019 (run 1971, completed/success, updated 2026-11-29T14:11:12Z), Deploy PFO OS Dashboard run 46271406032 (run 1258, completed/success, updated 2026-11-29T14:11:23Z); all three created 2026-11-29T14:11:01Z.

### PR #458 review (2026-11-29)
- PR #458 verified via the public GitHub API: state open, draft, head `9752be5e8edbb632e9a479471a58115dcaa212ad`, base `main`, mergeable, 0 reviews, 0 issue comments, 0 review comments — there is no outstanding actionable PR feedback. `pull_request_read` via the GitHub connector could not be used in this environment (its approval card timed out; not retried, per the approval-timeout rule) — the review above uses the public API and the local diff vs `main` instead.
- Full audit against the remote: no TODO/FIXME/placeholder implementations on this branch; the only known deviation (same-bar-close) is resolved by this increment.

### Limitations / next steps
- Corporate-action event evidence and enforcement (CORP-002–CORP-006 beyond total-return rejection), lot/tick-size and short/fractional policies, benchmark and risk-adjusted metrics beyond total return/drawdown/XIRR, walk-forward/out-of-sample evaluation, run-result persistence and dashboard integration remain open — each needs a separately reviewed contract or a genuine business decision (benchmark/risk-free-rate selection, corporate-action semantics); they are documented as deferred with reasons in `.ai/BACKLOG.md` and are NOT invented here.
- Retention/licensing/pruning policy still needs a product decision before any deletion behavior; no backups are automatically deleted. Crash-safe restore activation remains a separate design.
- Keep PR #458 draft/open/unmerged absent explicit owner approval.

# Handoff — 2026-11-29 (decision-time projection, TIME-007/UNI-007)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Implementation head: `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb` ("feat(backtesting): add pure deterministic decision-time projection (TIME-007/UNI-007)"). Previous head: `69419bc2f967aae3fabde1c33236e63f9cfb50c4` (dashboard build/test/preview reliability). The local commits `312a954d`, `c7cfcea5` and `5952e22c` were consolidated by the GitHub `push_files` snapshot push into remote commit `d90d6ee1`; the local branch was reset to that remote head, so the tree is identical.

**HANDOFF head correction (2026-11-29):** the previous HANDOFF named implementation head `c7cfcea5` (a local-only commit); this corrects it to the delivered, pushed head `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb`, verified against the remote branch and PR #458 (head `d90d6ee1`, base `main`). CI verified independently via the public GitHub API on this exact head: CI run 46262299865 (run 2172, `.github/workflows/ci.yml`, completed/success, updated 2026-11-29T12:29:35Z), Secret Scan run 46262299837 (run 1968, completed/success, updated 2026-11-29T12:27:00Z), Deploy PFO OS Dashboard run 46262299867 (run 1255, completed/success, updated 2026-11-29T12:27:19Z); all three created 2026-11-29T12:26:47Z. This correction commit's own SHA cannot be named here — a commit cannot accurately name its own SHA in its own tree — and will be recorded in the next increment after push, per the established pattern.

### Delivered
- **Pure, deterministic decision-time projection** (`packages/backtesting/src/decision-time-projection.ts`, exported from `@pfo/backtesting`): `projectDecisionView()` resolves one decision timestamp, `projectDecisionTimeline()` resolves a strictly increasing timeline, and `buildDecisionTimeViews()` is the contract-validated run entry point a future simulator calls before any decision.
- **Market data (TIME-007):** a bar version is visible at decision time T only when it completed (`endAt <= T`), its `availableAt` is present and `<= T`, and its `recordedAt` is within the run `recordedAtCutoff`. Late-arriving bars and later corrections are withheld from earlier decisions; among visible versions of the same bar the latest `recordedAt` wins, then the latest `availableAt`. Historical versions are preserved in the input and never rewritten.
- **Universe membership (UNI-007):** a fact is visible only when `availableAt <= T` and `recordedAt <= cutoff`, and covers T under the half-open window `[effectiveFrom, effectiveTo)`. Retroactive corrections supersede earlier facts once knowable, without rewriting historical knowledge. Future-dated and not-yet-known membership is excluded from earlier decisions.
- **Fail-closed:** missing `availableAt` withholds the bar/fact and discloses it — availability is never inferred. Visible versions conflicting at identical `recordedAt` and `availableAt` withhold the bar (or the instrument's membership) instead of guessing. Boundaries are inclusive on the knowable side (`availableAt == T` visible, `recordedAt == cutoff` eligible, `endAt == T` complete) and half-open on the effective side (`effectiveFrom == T` included, `effectiveTo == T` excluded).
- **Survivorship-bias disclosure:** every view carries an explicit `survivorshipBiasStatement`; static exploratory universes can never be described as survivorship-bias-free, and unknown membership is named per instrument. `buildDecisionTimeViews()` validates the run configuration first (reusing `validateBacktestRunConfiguration`) and fail-closes point-in-time-required runs with a withheld/missing expected bar or a non-member instrument at any decision time.
- No provider, broker, live data, household-ledger, storage or retention change. No market data invented; all tests use synthetic fixtures.

### Architectural decision recorded
- `recordedAt` is NOT required to precede the decision time. `recordedAt` is when PFO imported the observation; `availableAt` is when it became available to market participants. Requiring `recordedAt <= T` would conflate PFO import lag with market availability and hide a bar at its own availability time. The historical decision-maker is modelled on market availability; the run cutoff bounds which PFO revisions may be replayed. Alternative (strict `recordedAt <= T`) was considered and rejected for that reason; it is documented in the module header and in `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md` §2.5.

### Tests
- New `packages/backtesting/tests/decision-time-projection.test.ts`: 17 tests, all passing — the 12 mandated cases (normal visibility, late-arriving bars, corrected bars, future-dated membership, retroactive corrections, membership effective before known, exact boundaries, missing availability, recorded-time cutoff, multi-decision timeline, survivorship disclosure, determinism including input-order independence) plus an ambiguous-correction case and 4 run-entry-point integration tests proving `buildDecisionTimeViews()` validates first and fail-closes. No existing test was weakened.

### Verification on exact head `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb` (pushed, Node v24.22.1, pnpm 11.25.0)
- `pnpm build` passed; `pnpm typecheck` passed; `pnpm lint` (ESLint, whole repo) passed.
- `pnpm test` — **106 test files / 1015 tests passed** (was 105/998; +1 file, +17 tests). Backtesting package alone: 6 files / 83 tests passed.
- Dashboard smoke tests: `scripts/dashboard/serve.test.mjs` passed inside the suite. The three Chromium browser smoke tests were NOT run locally — Chromium download failed twice in this sandbox (no system Chromium; Playwright download error), so they are covered by CI only.
- `pnpm audit --audit-level=high` could not run here — the sandbox registry policy denies the audit endpoint (403 `policy_denied`); CI's audit step covers it.
- CI verified independently via the public GitHub API on the pushed head `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb`: CI run 46262299865 (run 2172, completed/success, updated 2026-11-29T12:29:35Z), Secret Scan run 46262299837 (run 1968, completed/success, updated 2026-11-29T12:27:00Z), Deploy PFO OS Dashboard run 46262299867 (run 1255, completed/success, updated 2026-11-29T12:27:19Z); all three created 2026-11-29T12:26:47Z.

### Limitations / next steps
- The simulator is implemented in this increment (`packages/backtesting/src/simulation.ts`, `runSimulation()`, engine `simulation-v1-visible-bar-close`; 18 new tests, full suite 107 files / 1033 tests passed locally) and is recorded in `.ai/PROJECT_STATE.md`, `.ai/CURRENT_SPRINT.md`, `.ai/BACKLOG.md` and `CHANGELOG.md`. It deliberately fills at the visible bar close and does NOT satisfy TIME-006/EXEC-001; a next-bar-open engine remains open. This HANDOFF's implementation head still names `d90d6ee1` (the TIME-007/UNI-007 head); the head for this simulator increment will be recorded in the next increment after push, per the established pattern — a commit cannot name its own SHA.
- Push landed 2026-11-29 as consolidated remote commit `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb` (from local `312a954d`, `c7cfcea5`, `5952e22c`); local branch reset to the remote head, tree identical. CI green on that head (see Verification above).
- Keep PR #458 draft/open/unmerged absent explicit owner approval.

# Handoff — 2026-11-29 (dashboard build/test/preview reliability)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Implementation head: `69419bc2f967aae3fabde1c33236e63f9cfb50c4` ("fix(dashboard): make tests and preview work from a fresh checkout").

**HANDOFF head correction (Phase 1, 2026-11-29):** the previous HANDOFF named implementation head `33622b492e8141fbe227043d92044cd7cab3ba6d` (the earlier hardening commit); this corrects it to the delivered, pushed head `69419bc2f967aae3fabde1c33236e63f9cfb50c4`, verified against the remote branch and PR #458 (head `69419bc2`, base `main`). CI verified independently via the public GitHub API on this exact head: CI run 46244101499 (run 2171, `.github/workflows/ci.yml`, completed/success, updated 2026-11-29T08:47:27Z), Secret Scan run 46244101491 (run 1967, `secret-scan.yml`, completed/success, updated 2026-11-29T08:45:36Z), Deploy PFO OS Dashboard run 46244101496 (run 1254, `deploy-dashboard.yml`, completed/success, updated 2026-11-29T08:45:51Z); all three created 2026-11-29T08:45:24Z. This correction commit's own SHA cannot be named here — a commit cannot accurately name its own SHA in its own tree — and will be recorded in the next increment after push, per the established pattern.

### Reported failures investigated — all reproduced from a fresh-checkout state
- (1) Dashboard analytics runtime modules missing (`RiskAnalysis.js`, `DiversificationAnalysis.js`): reproduced — `apps/dashboard/*-runtime/` are generated, untracked files; a fresh checkout has none and nothing generated them before tests or the preview server except the CI steps and `pnpm dashboard:serve`.
- (2) Analytics/calculator tests receiving undefined exports (`InvestmentAccountType`, `analyzeInvestmentPerformanceMath`): reproduced in the same state — Vitest resolved `@pfo/*` through each package's `exports` entry (`./dist/index.js`), so with `dist/` missing every cross-package test failed with `Failed to resolve entry for package "@pfo/core"/"@pfo/models"`; a stale `dist/` would instead serve outdated or undefined exports. The exports themselves exist in source; nothing was missing from the source modules.
- (3) Dashboard preview endpoints returning 404 instead of 200: reproduced — the local preview server returned 200 for `/`, `/index.html` and `/app.js` but 404 for every `*-runtime/*.js` path until the preparation step ran.
- (4) Windows/Linux path normalization incompatibility: no separate defect found. All path handling inspected (`serve.mjs` containment via `realpath` + `sep`, `storage.ts` canonicalization, `host-storage-paths.ts`, `workspace-database.mjs`, `prepare-calculators.mjs`) uses platform-native `node:path` APIs; the win32 resolver tests pass. The Windows-side symptoms are explained by (1), (2) and (5). Hardened with a symlinked-root preview regression test.
- (5) Workspace build command reporting no projects match the configured filters: reproduced mechanism — passing literal single quotes in filter arguments (`pnpm --filter "'./packages/**'" ...`) yields `No projects matched the filters`; on Windows `cmd.exe` (pnpm's default script shell) does not strip single quotes, so the single-quoted filters in the root `build`/`typecheck` scripts failed there.
- (6) Additional failure found during investigation: a sandbox-only `pnpm install` EPERM (`chown` of `node_modules/.pnpm/lock.yaml` to gid `65534`, unmapped in this user namespace) blocked every `pnpm` command after the `package.json` edit; fixed in the environment by `chown 0:0` on the three pnpm state files. Not a repo defect; no repo change for it.

### Root causes fixed
- Tests resolved workspace packages to build output instead of source, and no repo command guaranteed the build/generation preconditions before tests or the preview server.
- Root `build`/`typecheck` scripts used single-quoted `pnpm --filter` globs, which `cmd.exe` passes literally.
- The preparation step failed with a bare ENOENT when `dist/` was missing, and the preview server 404'd generated modules silently.

### Delivered
- **Tests resolve workspace packages to source:** new shared `vitest.workspace-alias.ts` maps every `@pfo/*` package to its `packages/*/src/index.ts` (matching the tsconfig `paths` mapping). Each test project's own `vitest.config.ts` imports it — workspace projects run their own Vite server and do not inherit `resolve.alias`/`test.alias` from the root config (verified empirically). New configs created for `packages/analytics`, `packages/calculators`, `packages/reports` and `apps/cli`, which had tests but no config.
- **`pnpm test`/`test:watch`/`test:coverage` now chain `pnpm build && node scripts/dashboard/prepare-calculators.mjs && vitest ...`**, so a fresh checkout regenerates `dist/` and the runtime modules before any test runs. CI keeps its existing explicit build → prepare → test order.
- **Root `build`/`typecheck` scripts use double-quoted filters** (`"./packages/**"`, `"./apps/cli"`), which `cmd.exe`, PowerShell and `sh` all strip.
- **`prepare-calculators.mjs` fails with an actionable message** listing every missing built file and telling the user to run `pnpm build` first, instead of a bare ENOENT.
- **Preview server names the problem:** `startDashboardServer` warns on startup listing missing runtime modules with the regeneration command; a missing `*-runtime/` request returns 404 with the same regeneration hint in the body. New `findMissingRuntimeModules()` helper is exported for tests.
- **Generated runtime dirs are now gitignored** (`apps/dashboard/{analytics,calculators,reports}-runtime/`), so they no longer show as untracked clutter.
- No test was suppressed or weakened, no assertion relaxed, no mock added, no financial logic touched.

### Files
- `vitest.workspace-alias.ts` (new), `vitest.config.ts`
- `packages/{analytics,calculators,reports}/vitest.config.ts`, `apps/cli/vitest.config.ts` (new), `packages/{backtesting,core,market-data,models,research}/vitest.config.ts`
- `package.json`, `.gitignore`
- `scripts/dashboard/prepare-calculators.mjs`, `scripts/dashboard/serve.mjs`, `scripts/dashboard/serve.test.mjs`
- Docs: `.ai/HANDOFF.md`, `.ai/PROJECT_STATE.md`, `.ai/CURRENT_SPRINT.md`, `.ai/BACKLOG.md`, `CHANGELOG.md`

### Tests
- New coverage in `scripts/dashboard/serve.test.mjs`: missing runtime module returns 404 naming the regeneration step; dashboard serves 200 through a symlinked root; `findMissingRuntimeModules()` lists missing modules and shrinks as they appear; server warns on startup when runtime modules are missing.
- The alias was verified in isolation: with `dist/` deleted, all 54 package/CLI test files (417 tests) pass via source resolution; before the fix the same state failed 46 files.

### Verification on exact head
- Local (Node v24.22.1, pnpm 11.25.0 installed via npm; repo engine range unchanged): from a clean state (`packages/*/dist`, `apps/cli/dist`, `apps/dashboard/*-runtime/` deleted), `pnpm test` — **105 test files / 998 tests passed** (was 994; +4 new serve tests), `pnpm typecheck` passed, `pnpm lint` (ESLint) passed. Preview server (prepared state): `/`, `/index.html`, `/app.js`, `/calculators-runtime/InvestmentPerformanceMath.js`, `/calculators-runtime/Cagr.js`, `/analytics-runtime/RiskAnalysis.js`, `/analytics-runtime/DiversificationAnalysis.js`, `/reports-runtime/FireScenarioReport.js` all return 200 with no startup warning; with runtime files removed the server warns on startup and the runtime 404 carries the regeneration hint. CI verified independently via the public GitHub API on this exact head: CI run 46244101499 (run 2171, `.github/workflows/ci.yml`, completed/success, updated 2026-11-29T08:47:27Z), Secret Scan run 46244101491 (run 1967, `secret-scan.yml`, completed/success, updated 2026-11-29T08:45:36Z), Deploy PFO OS Dashboard run 46244101496 (run 1254, `deploy-dashboard.yml`, completed/success, updated 2026-11-29T08:45:51Z); all three created 2026-11-29T08:45:24Z.
- Before the fix, the same clean state failed 46 test files (59 passed; 1 failed test / 635 passed). Secret Scan / dashboard packaging / browser smoke not run locally.

### Limitations / next steps
- No simulation engine, provider, broker, live orders, household-ledger or backup/restore changes. Backtesting stays isolated from household data.
- Retention/licensing/pruning policy still needs a product decision before any deletion behavior; crash-safe restore activation remains a separate design.
- `pnpm test` now builds first, so it is slower on a cold checkout (incremental `tsc -b` is fast on repeat runs). CI duplicates the build (explicit build step plus the chained test script); harmless but could be simplified later.
- The next major backlog item is the bitemporal decision-time projection (TIME-007/UNI-007): per-decision `availableAt` filtering and per-decision universe membership — run-level `recordedAt` cutoff alone is insufficient. The retention/licensing policy proposal remains open alongside it.
- Keep PR #458 draft/open/unmerged absent explicit owner approval.

# Handoff — 2026-11-29 (IPM-08 hardening)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Implementation head: `5ee1d0db094aa94a8cbbbc2348fcb843321a4bbd`.

**Naming note:** this increment is called "IPM-08 hardening", not "IPM-08.6" — that number already denotes paper reporting in the original IPM-08 plan (see the sub-numbering note in `.ai/BACKLOG.md`). The delivered increments so far are 08.2 = storage hardening/path resolution, 08.3 = dataset workflow, 08.4 = managed backup/restore, 08.5 = browser acceptance, plus this hardening increment; the original plan's engine/analytics/paper items remain open.

### Delivered — security hardening of backtesting storage + dashboard restore
- **Catalog file permissions (0600):** `BacktestDatasetStore` now chmods the catalog SQLite file and its `-wal`/`-shm`/`-journal` sidecars to owner-only `0600` (non-Windows) on store open, after staging a backup catalog snapshot, and after staging and publishing a restored catalog — mirroring `scripts/dashboard/workspace-database.mjs`.
- **Path canonicalization:** catalog, artifact, backup-destination and restore-bundle paths are canonicalized with `realpath` (nearest existing ancestor + remaining segments when the path does not exist yet) before any repository-containment check, so symlinked paths resolving inside the repository are rejected.
- **Repository-root anchor:** the outside-the-repository check is anchored to the repository root found by walking up from the backtesting module for a `pnpm-workspace.yaml` ancestor (falling back to `process.cwd()`), not to the caller's working directory. An explicit `repositoryRoot` override was added to `BacktestDatasetStorageOptions`, threaded through `BacktestDatasetWorkspace.open()`/`restoreBackup()` and `resolveBacktestStoragePaths()`; the anchor walk uses the module's real filesystem path, never a caller-supplied platform path API, so the win32-platform test cases are unaffected.
- **Content-Type parity on `/restore`:** `POST /api/v1/backtesting/restore` now requires `Content-Type: application/json` and returns 415 with the same message as `/import` before reading the body. `/backup` takes no request body, so no check applies there.

### Files
- `packages/backtesting/src/storage.ts`, `src/host-storage-paths.ts`, `src/dataset-workspace.ts`
- `packages/backtesting/tests/storage.test.ts`, `tests/host-storage-paths.test.ts`
- `scripts/dashboard/serve.mjs`, `scripts/dashboard/serve.test.mjs`
- Docs: `.ai/HANDOFF.md`, `.ai/PROJECT_STATE.md`, `.ai/CURRENT_SPRINT.md`, `.ai/BACKLOG.md`, `packages/backtesting/README.md`, `docs/architecture/IPM-08-HISTORICAL-DATASET-STORAGE.md`, `CHANGELOG.md`

### Tests
- New coverage: catalog/backup/restored catalog mode is `0600` under umask `022`; symlinked catalog, artifact-dir, backup-destination and restore-bundle paths resolving inside the repository are rejected; explicit-`repositoryRoot` exclusion is not cwd-dependent; the default anchor resolves to the real checkout when cwd is changed.
- Existing test at `storage.test.ts` (catalog under `process.cwd()` rejected) still passes, as do all `host-storage-paths` tests that pass `repositoryRoot` explicitly.

### Verification on exact head
- Local (Node v24.22.1, pnpm 11.25.0 installed via npm because `npx pnpm` refused the repo's Node `>=22.16 <23` engine range; repo engine requirements unchanged): `pnpm install --frozen-lockfile`, `pnpm build`, full `pnpm test` — **105 test files / 994 tests passed** (was 984 at `0b0f4144`; +10 new tests), `@pfo/backtesting` typecheck passed, ESLint clean on changed files. The first full-suite run failed 7 dashboard files only because the generated `apps/dashboard/*-runtime/` files were missing; running `node scripts/dashboard/prepare-calculators.mjs` (the step CI runs before tests) fixed it — a local-environment gap, not a code failure. CI was not run from here (no Actions access); do not claim CI passed.
- Secret Scan / dashboard packaging not run locally.

### Limitations / next steps
- No automatic backup pruning/deletion, no active-store switching, no auth-token system, no backup-count cap, no retention-policy deletion logic, no simulation engine, no BSE/intraday, no broker/live orders, no household-ledger changes. Backtesting stays isolated from household data.
- Retention/licensing/pruning policy still needs a product decision before any deletion behavior.
- Restore candidate still requires manual restart with the displayed environment commands; crash-safe activation remains a separate design.
- Keep PR #458 draft/open/unmerged absent explicit owner approval.

# Handoff — 2026-11-24

## Active branch and PR
- Repository: `SRSekhar/Personal-Family-Office`
- Branch: `feature/ipm-08-backtesting-contracts`
- Latest verified implementation head: `097d3e7ef43a1ee091011429c43b6adbd2afb56e`.
- PR #458 remains draft/open/unmerged. Do not mark ready or merge without explicit owner approval.

## Sprint 20 — explicit local dataset-management workflow (complete and verified)
- Added `BacktestDatasetWorkspace` as the host-facing library boundary.
- `open()` explicitly initializes the separate catalog using `resolveBacktestStoragePaths()`; no auto-startup initialization.
- `importCsv(bytes, metadata)` snapshots exact original bytes, rejects oversized/malformed UTF-8, requires explicit provenance/instrument/coverage/knowledge-time metadata and uses the strict NSE daily importer.
- Exposes immutable dataset listing, verified dataset loading, integrity report, standalone backup, non-overwriting restore and explicit close.
- Added tests for import/list/load/integrity, malformed UTF-8, BSE rejection, backup/restore round-trip, non-overwrite and disjoint paths.
- This is a library API only. No HTTP route, dashboard UI, browser file-picker, arbitrary filesystem path exposure, provider or simulation engine is added.
- No retention purge or source-artifact deletion is implemented.

## Verification on exact implementation head
- CI #2153: **passed** — lint, typecheck, package build, 105 test files / 979 tests, synthetic storage benchmark, and both Chromium browser smoke tests.
- Secret Scan #1949: **passed**.
- Earlier intermediate lint failures were fixed; the final run on `097d3e7ef43a1ee091011429c43b6adbd2afb56e` is green.

## Remaining gated work
- Authenticated private dashboard routes and safe upload/file-picker integration.
- Retention/licensing lifecycle; no deletion before policy is approved.
- Simulator-specific calendar source, corporate actions, fill/execution, costs, tick/lot and position constraints.
- Keep PR #458 draft/open/unmerged. Synthetic fixtures only; no real market data/provider/broker/ledger mutation.


## Handoff — 2026-11-24 (IPM-08.3)

Current branch `feature/ipm-08-backtesting-contracts`, PR #458 (draft/open/unmerged), final verified code head `265178639eb4d0d81a753da5ec883a743a273afe`.

### Completed this increment
- Explicit environment opt-in `PFO_BACKTESTING_ENABLED=true` opens the separate local backtesting dataset workspace at host-resolved paths. Default dashboard startup does not initialize it.
- Local dashboard endpoints list dataset versions, run integrity checks and import canonical PFO OHLCV CSV bytes with explicit metadata. Local-origin guard and bounded request body are enforced.
- Dashboard UI provides a local file picker, editable explicit metadata JSON, import status, dataset listing and integrity action. Metadata example fields are placeholders only.
- Root dashboard serve script builds backtesting package and dependencies.

### Verification
- CI #2159 passed: lint, typecheck, package build, 105 test files / 982 tests, synthetic 10,000-row storage benchmark and both Chromium smoke tests.
- Secret Scan #1955 passed.
- Dashboard packaging/deploy workflow #1242 passed.

### Boundaries and next work
- No market data provider, download, simulator, strategy execution, backtest-run persistence, broker, orders or household-ledger writes.
- Dataset catalog/artifacts remain separate from household workspace database and backup.
- No authentication/session layer was added; server binds to loopback and API checks local host/origin/fetch-site. Do not expose on LAN/public interfaces without a separately reviewed security design.
- Next gated decisions: retention/licensing, filesystem permissions, instrument universe, calendar evidence, corporate actions, execution/cost assumptions and point-in-time per-decision engine requirements.
- Do not merge PR #458 or mark ready without user approval; remaining design assumptions are not approved.


## Handoff — 2026-11-25 (IPM-08.4)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Backup/restore implementation head: `e550989da792fdd1179cb93098add8a575d7ef0e`.

### Delivered
- Dashboard creates verified immutable backup bundles under a managed local backup directory and lists their manifests.
- Restore accepts only a generated managed backup ID, validates full bundle/catalog/artifact consistency through `BacktestDatasetWorkspace.restoreBackup`, and writes a new isolated catalog/artifact generation.
- Restore never overwrites the active catalog and does not auto-activate the candidate. UI returns exact PowerShell/Bash environment commands for restarting against the restored paths.
- `PFO_BACKTEST_BACKUP_DIRECTORY` optionally selects an absolute backup root; default is sibling `backtesting-backups` beside the active artifact directory.

### Verification
- CI #2160 passed: lint, typecheck, build, 105 test files / 984 tests, synthetic storage benchmark, both Chromium smoke tests.
- Secret Scan #1956 passed; dashboard packaging/deploy #1243 passed.
- Synthetic 10k benchmark: import 712.61 ms / 14,033 obs/s; load 333.30 ms; integrity 333.27 ms; backup 395.64 ms. One CI-runner observation only.

### Next / safety boundaries
- Add end-to-end browser coverage for the new controls; current browser smoke checks are the existing FIRE and statement-reconciliation checks.
- Define retention/licensing and backup pruning before any automated deletion.
- A verified restore candidate is separate from active storage. Do not add automatic activation without a crash-safe generation switch and explicit user confirmation.
- Keep provider, simulator, broker and ledger mutation out of scope. Keep PR #458 draft/unmerged absent user approval.


## Handoff — 2026-11-27 (IPM-08.5 browser acceptance)

Branch `feature/ipm-08-backtesting-contracts`, PR #458 remains draft/open/unmerged. Verified implementation head: `0b0f4144bd77e833e8fd61c0b03cd4769bbf4ee3`.

### Delivered
- Added `scripts/dashboard/backtesting-backup-browser-smoke.mjs` using Playwright/Chromium and an injected synthetic workspace.
- The browser test opens the real dashboard page, verifies the dataset and empty managed-backup list, creates a managed backup through the UI, verifies the backup card, invokes restore, checks the verified-candidate message and both restart command blocks, and confirms the active dataset list remains unchanged.
- Verifies a cross-origin restore request is rejected without invoking the restore operation.
- CI now runs this smoke after the FIRE planner and investment statement reconciliation browser tests.

### Verification on exact head
- CI #2168: **passed** — lint, typecheck, package build, 105 test files / 984 tests, synthetic storage benchmark, bootstrap safety, and all three Chromium browser smoke tests, including the new backup/restore flow.
- Secret Scan #1964: **passed**.
- Dashboard packaging #1251: **passed**.

### Boundaries / next work
- Test uses synthetic workspace metadata and temporary files; it does not load real market data.
- Restore remains a candidate and never switches the active catalog. No automated deletion, retention pruning, provider, simulator, broker or household-ledger mutation.
- Loopback/local-origin checks are not authentication. Do not expose the dashboard beyond loopback without a separately reviewed security design.
- Next: approve retention/licensing/pruning policy before deletion; separately design crash-safe restore activation and obtain the remaining simulator assumptions.
- Keep PR #458 draft/open/unmerged absent explicit owner approval.

## Merge-sequence addendum (2027-01-01)

Owner-authorized merge sequence completed for code PRs #674, #672, #675, #677, #679, #680, #682, #681, #678, #684 and #685, each refreshed onto then-current main with Build + Secret Scan success on its exact head and read back on main; main reached eae85edc7aa111bfe1448cdfb50cd238f3cc9a37 before docs PRs #673/#676. Registers in this PR describe the 4649cbaa baseline; this addendum supersedes stale open-PR counts. Next programme work: shell/UI wiring specs in workspace pfo-30day (next-shell-wiring-spec.md, next-ui-wiring-spec.md); gated WP30-07/12/15/17/18 remain fail-closed pending owner rulings.
