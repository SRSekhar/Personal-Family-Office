## Current state — 30-Day Programme baseline (2027-01-01, WP30-04)

**Read this section first. Everything below is dated history; where a
dated section below contradicts this head, this head governs.**

- Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); zero open PRs at 30-Day Programme discovery
  (2026-12-31). That zero-open-PRs statement is scoped to the
  discovery check; this docs-only refresh did not re-verify live PR
  state and makes no claim about PRs opened since.
- Integration since the 2026-12-29 head below: #658 integrated
  #650–#657, then #659–#661/#663/#664 merged, #666 integrated
  #662/#665, and Sprint 3 (#667/#668 and the journey/paper work)
  integrated through #671. The 4,590-test figure for #671 is PR-body
  evidence (Windows and Linux CI) reported to this refresh, **not
  re-run** here; the physical two-device recovery drill was not
  performed.
- The Codex original acceptance documents are now on main in
  `acceptance/outputs/` (`CODEX_INDEPENDENT_REVIEW.md`,
  `CODEX_FINDINGS_REGISTER.md`, `CODEX_16_S1_RETEST_RESULTS.md`,
  `CODEX_RECOMMENDED_REMEDIATION_PLAN.md`), pinned to historical
  baseline `69198be2` and preserved verbatim. Earlier "not found" /
  provisional-register statements below are superseded. The sole
  current acceptance summary is `acceptance/outputs/REMAINING_GAPS.md`.
- OD-05 and OD-06 were ruled A/A by the owner and applied (#660);
  the "pending" wording below is superseded. The historical
  AUD-001…AUD-086 register remains unavailable within the searched
  scope recorded in `acceptance/outputs/SPRINT3_ASSURANCE.md`; no
  closure claim is made for it.
- Operating mode: the 30-Day Personal Family Office Transformation
  Programme launched 2026-12-31 from this baseline. Implementation
  and PR opening proceed without waiting for the owner; PR
  completion/merging waits for the owner. The 2026-12-28 pause
  sections below are superseded for this programme. Owner gates
  remain fail-closed: tax rules, paid AI activation, licensed
  market data, broker/live trading (prohibited), external accounts,
  RSS/external-source consent, production policy, and
  transfers/irreversible actions.
- Mobile navigation (A01-C10-01): the ≤680px disclosure is in this
  baseline (via #653/#658), but at this baseline it has no
  behavioural browser-journey test at 320/375px; WP30-03 adds that
  coverage separately and is not part of this baseline.

### Shared-file hotspot ownership (standing)

One owner per hotspot per work package; coordinate before editing,
never edit another package's hotspot concurrently, and re-check
ownership when a package is reassigned. Hotspots:
`apps/dashboard/app.js`, `apps/dashboard/index.html`,
`apps/dashboard/styles.css`,
`scripts/dashboard/e2e-product-journey.mjs`,
`scripts/dashboard/serve.mjs`, the workspace storage/snapshot
modules, each `packages/*/src` public surface, and the status
registers themselves (`.ai/PROJECT_STATE.md`, `.ai/HANDOFF.md`,
`.ai/CURRENT_SPRINT.md`, `.ai/BACKLOG.md`,
`acceptance/outputs/REMAINING_GAPS.md`). Register heads are updated
in a docs-only change, preserving the dated history below them.

---

## Current state — post-Sprint 1 audit preparation (2026-12-29)

**Read this section first. Everything below is dated history.**

- Live main verified 2026-12-29: `eea0de6e1006aa949eea790f43c56112f699787f`,
  zero open PRs. Sprint 1 #635-#643/#645, replacement #647, and #646
  operating model merged CI-green exact head, pinned, read back.
  Dependabot #620 closed superseded by #634 (main `499b65e4`).
- Development paused: no new feature missions, no scheduled autonomous
  development, parallel-agents hourly paused, canary unverified.
- Audit package: `docs/audit/PFO_INDEPENDENT_AUDIT.md`,
  `PFO_CAPABILITY_EVIDENCE_MATRIX.md`,
  `PFO_MASTER_REMEDIATION_ROADMAP.md`. AUDIT-01: 143 findings,
  not production-certifiable as a whole. Codex independent review of
  exact SHA `eea0de6e` pending; Muse work is not self-accepted.
- Residuals: A01-C05-02 (OD-05), pending-sell cash (OD-06),
  fractional basis, replay performance, duplicate-dividend matching.
- Owner gates fail-closed: tax, paid AI, licensed market data, broker/
  live trading (prohibited), RSS consent, transfers, production policy.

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

# Project State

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

## Mission 9 product completion — current state (2026-12-18)

**Read this section first. Everything below it is dated history** (cycle-5 /
schema-v13 figures and older are superseded).

- **Main head `325cbabb`** (PR #540, dev-dependency bumps + license-pin
  update), **zero open PRs** at last live verification (2026-12-18).
  Mission 9 started from main `862ac5a7` (2026-12-06); the ten-increment
  product-completion stack merged 2026-12-13 as PR #527–#535, followed by
  the double-render sweep (#537, merge `7d1dc2d1`) and the
  dependency/license-pin fix (#540, merge `325cbabb`). Full suite on main:
  255 files / 2991 tests (IST); browser journey (CI step 28) green.
- **Merged to main during Mission 9:** family-setup hardening (#513),
  workspace schema v16 scaffolding (#514, merge `fd955b45`), corporate
  actions (#515, merge `5d9984dd` — stored evidence, split/dividend
  application, review, backup), baseline cleanup (#521 superseding #512,
  merge `2f63ba31`), Sprint 1 bootstrap initializer hardening (#523, merge
  `71db9bc2`), family account linking (#522, merge `c5c90e21`), dependabot
  updates, and #526 (main `4c0dd1a2`).
- **Workspace schema is v16**: 33 required collections plus 5 optional
  collections (`investmentLedgerImportSessions`,
  `ledgerReconciliationRuns`, `accountConnections`, `accountSyncHistory`,
  `dashboardImportHistory`). Optional collections follow the
  optional-v16-collection pattern (DEC-0015): present → strict per-record
  validation everywhere; absent → older backups stay valid and existing
  values are preserved. Schema decisions S1–S12:
  `docs/mission9/shared-schema-decisions.md`.
- **Merged to main** — the ten-increment stack landed in order
  2026-12-13 (increments 1–9 as PR #527–#535; this documentation refresh
  is increment 10). Each increment was verified locally under
  `TZ=Asia/Calcutta` (full suite, typecheck, lint, HTTP journey) and merged
  only on green CI on the exact head, including browser-journey step 28:
  1. `37056bf1` — restore fix for the #526 defect (restore never persisted
     three v16 collections while reporting success) + per-record
     validation. Suite 250 files / 2813 tests.
  2. `ada2a5b4` — import session endpoints + restart-safe session
     persistence (partial commit, checksum-bound resume). 251 / 2830.
  3. `f8e7ff5a` — dashboard Ledger import workspace (upload, preview,
     duplicate distinction, rejected-row correction, resume, history).
     252 / 2843.
  4. `7166592b` — reconciliation/correction loop closed (persisted runs,
     proposal generation/review/apply with stale-basis guard, double-match
     fix, integer paise). 252 / 2866.
  5. `53cbe184` — corporate-actions hardening (unmodelled actions surfaced
     explicitly unapplied instead of bricking projections, dividend
     double-count warning, symbol-change evidence). 252 / 2885.
  6. `c2ecbc81` — family wealth completion (liabilities in the canonical
     server record, account-links server endpoint, owner/basis display;
     re-link validation defect fixed). 252 / 2897.
  7. `56f9a038` — transaction lifecycle (S7 Transfer/Deposit/Withdrawal,
     provenance, cash trace) + reporting dedupe (dashboard delegates to
     canonical package analytics). 253 / 2969.
  8. `650bb600` — backup/restore acceptance (export self-validation,
     disclosed exclusions, atomic server restore endpoint, round-trip
     identity proof). 254 / 2977.
  9. `a154a8d6` — security hardening (CSP without `unsafe-inline` styles,
     sec-fetch-site strictness, html-sinks pin) + product acceptance.
     255 / 2985.
  10. This documentation refresh (increment 10).
- **Workflows as built on the stack:** family setup with server-canonical
  registry and liabilities; explicit account linking with tombstones and
  duplicate guards (no name matching, no double-counting); ledger import
  with preview, per-row approval, partial commit, explicit outcome
  reports, restart-safe resume, and history; statement reconciliation
  with persisted findings and a correction-proposal lifecycle
  (generate → review → approve/reject → apply → re-reconcile, originals
  never modified); corporate actions with split/dividend application and
  explicit unapplied surfacing for unmodelled types; family wealth and
  net-worth reporting with disclosed exclusions and unavailable states;
  backup/restore with self-validating export and atomic server restore.
- **Honesty boundaries unchanged:** Kite is read-only and never called
  (fixture-only in effect); AI is a local stub / config-only hosted
  providers / Ollama loopback, advisory only; NSE-sourced data is
  `restricted` and refused for simulation without documented permission or
  a licence; no live trading, money movement, or paid external APIs.
- **Owner decisions pending** (see BACKLOG top section):
  rights/merger/spin-off/delisting economics;
  symbol-change identity continuity; fractional/joint ownership;
  parallel-agents
  workflow probe; licensed market-data provider; AI provider/cost; broker
  read-only credentials.
- **Exact next step:** owner rulings on the pending decisions above
  (decision sheet items 1–7); implementation queues in ruling order.
  Fail-closed paths hold meanwhile. See HANDOFF top section.

---

## Historical entries (superseded; kept for the record)

## 24h mission cycle 5 — PRs #489–#494 merged (2026-11-30)

- Main head `353638cf` (merge of #494). Cycle 5 merged #489–#494 (auth session + login form D-2, versioned-store disk persistence, findings log in backup bundle v2, security fixes C5-1–C5-4, per-real-account cash splitting + paper-portfolio snapshot round-trip, dataset content-digest gate verification + walk-forward ranking groundwork). Full suite on main: **153 files / 1762 tests passed** (was 148 / 1656 at cycle-5 start; 124 / 1292 at mission start `0ef67113`). Open PRs: 0. Known open items: F4 workflow pinning blocked by the App lacking `workflows` permission; retention/licensing and restore-activation proposals still Proposed (D1–D8 open); authenticated-dashboard decisions D-1–D-6 open (D-2 implemented); walk-forward stability-threshold proposal Proposed, NOT approved (D1–D7 open); live AI provider decisions still open; FIRE-planner smoke flake has not recurred since run 46355421535.

## 24h mission cycles 3–4 — PRs #476–#487 merged (2026-11-30)

- Main head `5d320735` (merge of #487). Cycle 3 merged #476–#481 (docs, security F-S1–F-S5, data-quality gate, ledger findings log, consolidated family holdings, dashboard operator-token gate). Cycle 4 merged #482–#487 (security C4-1/C4-2, versioned universe/calendar, ledger round-trip hardening + findings-log home, paper cash ledger + CORP-008 dividends, exportable backtest reports, strategy-definition contract + AI harness config). Full suite on main: **148 files / 1656 tests passed** (was 133 / 1424 at cycle-3 start). Open PRs: 0. Known open items: F4 workflow pinning blocked by the App lacking `workflows` permission; retention/licensing and restore-activation proposals still Proposed; authenticated-dashboard decisions D-1–D-6 open; versioned stores in-memory only; findings log not yet in backup/restore.


- Main head `d6727d5f` (merge of #474). Cycle 2 delivered: paper portfolio reporting exports (IPM-08.6, #469), ledger reconciliation + strict import/export (#470), paper portfolio dashboard + reporting views (#471), corporate-action adjustment opt-ins CORP-007/008 + AI provider-layer evaluation (#472), historical-data validation cross-checks + instrument master + corporate-action reporting (#473), security fixes F1–F3 (#474). Full suite on main: **133 files / 1424 tests passed** (was 124 / 1292 at cycle-2 start). Main CI green on `d6727d5f`: CI run 46366115145, Secret Scan run 46366115170, both completed/success. Open PRs: 0. Known open items: F4 workflow-action pinning blocked by the GitHub App lacking `workflows` permission (403); main CI #2193 FIRE-planner browser smoke failure on an identical tree (flaky, not repeated since); live AI provider decisions still open.

## Project

- **Name:** PFO OS
- **Full Name:** Personal Family Office Operating System
- **Version:** 0.1.0
- **Status:** Active Development

## Current Milestone

**M1 — Technical Foundation**  
Status: Complete — repository bootstrap and CI are implemented and validated. Public-release safety decisions remain open.

## Current Work

- **Sprint 16 / integration complete (2026-11-15):** PRs #453–#457 have been sequentially merged into `main` in dependency order using merge commits. All PR-head CI and Secret Scan checks passed before merge; PR #455 also passed dashboard packaging.
- **Main integration merge:** `7db56531b353baa45983e88ed0ef54517740c414`; main closeout HEAD after documentation updates: `db739ff0d38fb0da965fd063de4560c54a85a9f6`. Workspace persistence is schema v13 with 20 collections. The integrated capabilities are flow-adjusted drawdown, performance review and historical comparison, transaction/holdings statement reconciliation, provider-neutral market-data contracts, and evidence-grounded research/AI review.
- **Latest integration verification:** CI #2025 and Secret Scan #1819 passed on main closeout head `db739ff0d38fb0da965fd063de4560c54a85a9f6`.
- **Sprint 17–20 / IPM-08 historical dataset foundation:** validated NSE daily CSV contracts, immutable SQLite/artifact persistence, recovery/resource limits, OS-specific path resolution and an explicit local dataset-management workflow are implemented on PR #458 (merged 2026-11-30; see the 2026-11-30 entry below). The workflow is a library API only; no dashboard route, provider, simulator or real market-data feed is wired. The architecture ADR and acceptance scenarios are in `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md` and `docs/architecture/IPM-08-BACKTESTING-ACCEPTANCE.md`. The ADR is Proposed; exchange scope, calendar source, corporate-action handling, execution/fill policy, costs and lot-size rules remain unresolved. `@pfo/backtesting` now includes validated contracts, CSV import, immutable SQLite/artifact persistence, host path resolution and an explicit dataset-management library workflow. No simulation engine, provider integration or household workspace schema change has been made.
- **Latest IPM-08.3 verification:** implementation head `097d3e7ef43a1ee091011429c43b6adbd2afb56e`; CI #2153 and Secret Scan #1949 passed. CI passed lint, typecheck, package build, 105 test files / 979 tests, synthetic storage benchmark and both Chromium browser smoke tests.
- **IPM-08.5 browser acceptance (2026-11-27):** end-to-end Chromium browser coverage for managed backup creation and restore candidate presentation was added (`scripts/dashboard/backtesting-backup-browser-smoke.mjs`); implementation head `0b0f4144bd77e833e8fd61c0b03cd4769bbf4ee3`, CI #2168 passed (105 test files / 984 tests, lint, typecheck, package build, synthetic benchmark and all three Chromium browser smoke tests), Secret Scan #1964 passed, dashboard packaging #1251 passed.
- **IPM-08 hardening (2026-11-29, this increment):** security hardening of backtesting storage and dashboard restore on draft PR #458 — owner-only `0600` catalog file permissions (catalog + WAL/SHM/journal, on open/backup-staging/restore), `realpath` canonicalization before repository-containment checks, repository-root anchoring via a `pnpm-workspace.yaml` ancestor instead of `process.cwd()` (with an explicit `repositoryRoot` override), and Content-Type parity on `POST /api/v1/backtesting/restore` (415 without `application/json`). Called "IPM-08 hardening", not "IPM-08.6" — that number already denotes paper reporting in the original plan. Local verification only (Node v24.22.1 / pnpm 11.25.0): full test suite 105 files / 994 tests passed, backtesting typecheck passed, ESLint clean on changed files; CI not run from this environment.
- **Dashboard build/test/preview reliability (2026-11-29):** fixed the reported fresh-checkout failures on draft PR #458 — tests now resolve `@pfo/*` to TypeScript source via a shared Vitest alias instead of `dist/` build output; `pnpm test` chains `pnpm build` and the dashboard runtime preparation step first; root `build`/`typecheck` scripts use double-quoted `pnpm --filter` globs (single quotes are passed literally by Windows `cmd.exe`); the preparation step reports missing built files actionably; the preview server warns on startup and names the regeneration step in missing-runtime 404s; generated `apps/dashboard/*-runtime/` dirs are gitignored. No separate Windows/Linux path-normalization defect was found. Local verification only (Node v24.22.1 / pnpm 11.25.0): from a clean state, full test suite 105 files / 998 tests passed (+4 new serve tests), typecheck and ESLint passed, all probed preview endpoints return 200. CI verified via the public GitHub API on head `69419bc2`: CI run 46244101499 (run 2171, success), Secret Scan run 46244101491 (run 1967, success), Deploy PFO OS Dashboard run 46244101496 (run 1254, success).
- **Decision-time projection TIME-007/UNI-007 (2026-11-29):** pure, deterministic bitemporal projection in `@pfo/backtesting` (`packages/backtesting/src/decision-time-projection.ts`): per-decision `availableAt` filtering with run `recordedAtCutoff` eligibility, latest-visible-version correction resolution preserving history, per-decision universe membership on effective AND knowable time, fail-closed withholding (missing `availableAt`, ambiguous corrections) with disclosure, explicit survivorship-bias statements, and the contract-validated `buildDecisionTimeViews()` run entry point that fail-closes point-in-time-required runs on withheld/missing bars or non-members. Implementation head `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb` (pushed consolidated commit from local `312a954d`, `c7cfcea5`, `5952e22c`). Local verification: full suite 106 files / 1015 tests passed (+1 file, +17 tests), backtesting 6 files / 83 tests, build/typecheck/ESLint passed; Chromium browser smoke not run locally (Chromium download failed in sandbox) and `pnpm audit` blocked by sandbox registry policy; CI verified green on the pushed head via the public GitHub API: CI run 46262299865 (run 2172, success), Secret Scan run 46262299837 (run 1968, success), Deploy PFO OS Dashboard run 46262299867 (run 1255, success), all created 2026-11-29T12:26:47Z. No simulator, provider, broker, live data, household-ledger, storage or retention change.
- **Historical simulation engine TIME-005/TIME-006 (2026-11-29):** deterministic simulator in `@pfo/backtesting` (`packages/backtesting/src/simulation.ts`, `runSimulation()`, engine `simulation-v1-visible-bar-close`): its only information source is the TIME-007/UNI-007 projection via `buildDecisionTimeViews()`; strategy callbacks receive one projected view per decision plus a portfolio snapshot. Same-bar-close fills at the latest visible session bar's close (deliberate, documented deviation from the ADR's next-bar-open proposal — TIME-006/EXEC-001 NOT satisfied, next-bar engine remains open); partial fills with explicit shortfalls, volume cap `floor(volume * maxVolumeParticipation)`, integer-paise INR cash accounting, explicit fixed fee / proportional commission / slippage (missing fields reject the run, zero never assumed), max drawdown via `analyzeInvestmentDrawdownMath` and XIRR via `calculateXirr` with unavailable-reason reporting, corporate actions NOT supported (contracts carry no event evidence; total-return-adjusted prices rejected). 18 new synthetic-fixture tests. Local verification: full suite 107 files / 1033 tests passed (+1 file, +18 tests), backtesting 7 files / 101 tests, build/typecheck/ESLint passed; Chromium browser smoke not run locally and `pnpm audit` blocked by sandbox registry policy; CI on this head not yet run. No provider, broker, live data, household-ledger, storage or retention change.
- **Next-bar-open execution engine TIME-006/EXEC-001 (2026-11-29, supersedes the v1 same-bar-close slice):** `runSimulation()` rewritten as engine `simulation-v2-next-bar-open` — fills at the open of the next eligible calendar session after the decision, never on the signal bar; decisions use only the TIME-007/UNI-007 projection; fill-bar visibility rule documented in code, ADR §2.5/§6 and acceptance §J (calendar session opening after the decision, `recordedAt` within the run cutoff, `availableAt` present, only the `open` used; versions resolve from the run knowledge state with disclosure; volume cap is a retrospective check against realised fill-bar volume); membership checked at decision and at fill open; fills settle chronologically with pending fills invisible to later decisions; missing/ambiguous fill bars and absent next sessions reject explicitly; every execution record retains signal time, execution time, fill bar, fill price and rejection reasons; costs/slippage apply to the actual open fill price. EXEC-001 fixture passes exactly (test 19: final INR 981, −1.9%); 27 synthetic-fixture tests (9 new). Local verification: full suite 107 files / 1042 tests passed (+9 tests), backtesting 7 files / 110 tests, build/typecheck/ESLint passed; Chromium browser smoke not run locally (Chromium download failed in sandbox) and `pnpm audit` blocked by sandbox registry policy; CI verified green on the pushed head `7858735abb8c7ea9ed0ae31622ec876b70e1c1a7` via the public GitHub API: CI run 46271406109 (run 2175, success), Secret Scan run 46271406019 (run 1971, success), Deploy PFO OS Dashboard run 46271406032 (run 1258, success), all created 2026-11-29T14:11:01Z. No provider, broker, live data, household-ledger, storage or retention change. Still open: corporate-action evidence/enforcement, lot/tick/short/fractional policies, benchmark/risk-adjusted metrics, walk-forward evaluation, run-result persistence, dashboard integration, retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation. PR #458 remains draft/open/unmerged.
- **Simulator dashboard integration (Workstream F, 2026-11-29):** `POST /api/v1/backtesting/runs` and a Simulation runs dashboard view (`#backtesting-runs`) behind the existing `PFO_BACKTESTING_ENABLED=true` opt-in and the loopback-only API check. A run takes an explicit run configuration (without `strategy`), explicit universe/calendar JSON, dataset references by `{ id, version }` to already-imported immutable datasets, decision times, explicit per-decision order intents and explicit execution assumptions, and returns the `runSimulation()` result (engine `simulation-v2-next-bar-open`): per-decision audit trail, fills, costs, portfolio value, total return/drawdown/XIRR with unavailable reasons, limitations/disclosures and the survivorship statement. No file input or filesystem path is accepted on the run route; the server derives the `explicit-orders` strategy descriptor digests (SHA-256 of the canonical orders JSON) so the recorded digests describe exactly what ran, and a caller-supplied `strategy` is rejected. Run results are not persisted. No auth/session system is introduced and no fake login is added — the dashboard stays loopback-only and must not be exposed on LAN/public. 15 new tests (11 request-boundary, 4 HTTP integration). Local verification: full suite 108 files / 1057 tests passed (baseline 107 / 1042), build, typecheck and full ESLint passed; a live smoke check of the real server wiring returned 201 with engine `simulation-v2-next-bar-open`, final 990,000 paise, total return −1%. CI on this head to be verified via the public GitHub API after push. PR #458 is now ready for review (draft: false, head `ac5f4cf5`); do not merge — the user makes the final merge decision.
- **Workstream G — retention/licensing policy proposal + crash-safe restore activation design (2026-11-29, both PROPOSED, not approved):** `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md` proposes license categories, indefinite-by-default retention per artifact type (keep-all managed backups recommended), storage-growth review thresholds that trigger review never deletion, and the only permitted manual deletion process (explicit, per-item, owner-confirmed, auditable, never automatic), with 8 open owner decisions (D1–D8). `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md` designs generation identifiers (UUID), a `PFO-BACKTEST-GENERATION` v1 manifest, atomic switching via a pointer file + atomic rename + fsync, the activation sequence/preconditions, recovery after interruption at every step (one atomic commit point, pointer authoritative, no auto-rollback), rollback as re-activation, single-writer locking, and backup/generation visibility, with 8 open owner decisions (D1–D8). Fail-safe code only: pure generation-manifest validation helper `packages/backtesting/src/generation-manifest.ts` (`parseGenerationManifest`, `validateActivationPreconditions`, `isGenerationId`; no I/O, no switching function) plus `tests/generation-manifest.test.ts` (13 tests) and `tests/no-automatic-deletion.test.ts` (3 tests pinning no delete/prune/expire/purge API and that `checkIntegrity()` reports orphans without deleting them). No deletion, pruning, expiry, rotation, pointer, lock, endpoint or active-store switching code; no simulation engine changed. Local verification (Node v24.22.1 / pnpm 11.25.0): full suite 109 files / 1058 tests passed (+2 files, +16 tests vs 107/1042), backtesting 9 files / 126 tests, build/typecheck passed, ESLint clean repo-wide. Chromium browser smoke not run locally; `pnpm audit` blocked by sandbox registry policy. CI not run from this environment (this workstream does not push; the coordinator integrates and pushes sequentially). PR #458 remains draft/open/unmerged.
- **Next milestone — private host integration:** design authenticated local dashboard routes and a safe upload/file-selection boundary for the dataset workflow; do not expose arbitrary filesystem paths. Retention/licensing and simulator assumptions remain gated. 
- **Corporate-action evidence/enforcement (Workstream A, 2026-11-29) and benchmark/risk-adjusted metrics (Workstream C, 2026-11-29) — integrated by the coordinator, unpushed:** A adds the `CorporateActionEvidence` contract and fail-closed enforcement (CORP-002–CORP-006) in the contracts, validation, TIME-007/UNI-007 projection and simulator, with no price/holding/cash adjustment (split restatement and dividend cash credit remain open business decisions); 18 new tests. C adds `SimulationMetricsConfiguration` on `runSimulation()` (volatility, Sharpe, Sortino, turnover, benchmark comparison) under explicit configuration only, with pure calculators in `@pfo/calculators`; 21 new tests (9 calculators, 12 backtesting). Combined local verification after coordinator integration: full suite 113 files / 1112 tests passed (baseline 107 / 1042), build/typecheck/lint passed; CI not run (no push yet — push retry needs owner approval). PR #458 remains open, ready for review, unmerged.
- **Walk-forward evaluation (Workstream I), lot/tick/fractional/short policies (Workstream H) and run-result persistence (Workstream J) — integrated by the coordinator, unpushed (2026-11-29):** I adds `runWalkForwardEvaluation()` (ADR §8, acceptance §L, WF-001–WF-012; 17 new tests; no optimiser, no stability threshold); H adds explicit fail-closed quantity policies (ADR §5 item 7 / §6, acceptance §J SIM-021–SIM-031; 20 new tests; no NSE value hardcoded, shorts rejected with no opt-in); J adds the reviewed run-result persistence contract and `BacktestRunStore`/`BacktestRunWorkspace` (ADR §9, acceptance §M, RUN-001–RUN-020; 26 new tests; digest-addressed immutable records, no delete/prune/expire API, keep-all until the retention policy is approved). Combined local verification after coordinator integration: full suite 116 files / 1175 tests passed (baseline 107 / 1042), build/typecheck/lint passed; CI not run (no push yet — push retry needs owner approval). PR #458 remains open, ready for review, unmerged.
- **PR #458 merged; 10-hour-session increment delivered (2026-11-30):** the integrated increment described in the A/C/I/H/J entries above (all seven workstreams F + A + C + G + H + I + J; 45 files; full suite 116 files / 1175 tests passed) was pushed 2026-11-30 as delivered head `c59e6e5ce3f2ed1ec5a3380bdec3af7ae1c4f884`, and PR #458 is now **closed/merged** (merged 2026-11-30T03:03:47Z, merge commit `07f7c5d95ca5ac408622d28c852f91579c2eb08e`). Those entries' "unpushed / CI not run / push retry needs owner approval" claims are superseded — the push already landed; do not retry it. CI verified green on the delivered head via the public GitHub API: CI run 46337658623, Secret Scan run 46337658636, Deploy PFO OS Dashboard run 46337658619, all completed/success 2026-11-30. PR #464 is also **closed/merged** (merged 2026-11-30T03:03:54Z, merge commit `0ef671131bbf4c567c8fa647b0da658a9ee29e61`); `main` head is now `0ef67113`. The retention/licensing and restore-activation proposals remain PROPOSED, not approved; no deletion, pruning, broker or live-trading change.
- **Gated:** no vendor-specific market-data adapter, credentials, outbound network calls, automatic valuation import, broker integration or live order routing. Paper portfolio must remain a separate domain from real investment holdings and transactions.
- **Privacy and operational limits:** repository is public; synthetic fixtures only. Local SQLite and JSON research exports are not encrypted. Backups/retention remain host-managed; do not commit private household data, statements, credentials or reports.

## Foundation Verified

- Repository, GitHub Flow, AI onboarding, architecture, and project documentation established.
- Configuration-driven PowerShell bootstrap merged.
- CI uses a frozen pnpm lockfile.
- CI runs initialization, validation, doctor, WhatIf/no-overwrite/path-safety tests, lint, typecheck, build, and tests.
- Pull-request CI passed for the foundation and initial analytics capabilities.

## Implemented Calculator Capabilities

- CAGR calculation with input validation and edge-case tests.
- Annual compound-growth projection with explicit contribution timing, input validation, overflow checks, and tests.
- Deterministic FIRE-readiness scenario: projected investable portfolio, inflation-adjusted annual retirement spending, target corpus from an explicit withdrawal-rate assumption, and surplus/shortfall; assumptions and limitations are documented and tested.
- Deterministic FIRE scenario comparison: evaluates independently specified assumptions in caller-supplied order, preserves inputs/results, rejects blank/duplicate identifiers, and does not rank or recommend scenarios (PR #113).
- Required annual FIRE contribution solver: solves the constant nominal annual contribution needed to meet the inflation-adjusted target, returns zero when the current portfolio is sufficient, and rejects an unmet target with zero years remaining (PR #114).
- XIRR for dated cash flows using ACT/365 and bisection, with date/amount validation and explicit rejection of multi-sign-change cash-flow series.

These are mathematical utilities, not investment advice or guaranteed forecasts. XIRR currently supports cash-flow streams with exactly one sign change to avoid ambiguous roots.

## Current Product Direction\n\n- Option B — full investment portfolio management — approved. Architecture/research ADR is committed at `docs/architecture/PORTFOLIO_MANAGEMENT_RESEARCH_AND_ARCHITECTURE.md`. Delivery is phased and must preserve existing financial workflows and schema-v4 backup compatibility.\n- Research patterns reviewed: TradingAgents specialist research, adversarial challenge, point-in-time correctness and reproducibility; OpenBB provider-neutral typed extension architecture; Maybe self-hosted personal-finance workflows (AGPL-3.0 code reuse prohibited absent licensing approval); vn.py event-driven portfolio/risk/data modules. Microsoft organization URL requires a specific repository before code review.\n- No third-party source code copied. Root project remains UNLICENSED; license review required before any reuse.\n\n## Current Portfolio Management Delivery\n\n- IPM-01 investment ledger domain foundation merged in PR #422. It adds accounts, instruments and immutable signed transactions with currency/date/sign and trade amount reconciliation invariants.\n- IPM-02 FIFO position projection and manual valuation provenance is implemented in PR #424, pending CI/merge. It reports cost basis, realised/unrealised gain, income, fees and taxes, with explicit unavailable values when no as-of valuation exists.\n- Remaining portfolio management scope and acceptance criteria are tracked under Epic 6 in `.ai/BACKLOG.md`; see `docs/architecture/PORTFOLIO_MANAGEMENT_RESEARCH_AND_ARCHITECTURE.md`.\n\n## Current Sprint 9 Deliverables

- Accepted Option B weighted look-through contract in `docs/architecture/ADR-INVESTMENT-EXPOSURE-CLASSIFICATION.md`.
- Implemented immutable exposure classifications, provenance, bitemporal selection and complete weighted exposure aggregation.
- Implemented schema-v9 SQLite migration, JSON backup compatibility and private-workspace UI; PR #450 merged. PR-head CI, Chromium browser smoke, deployment and Secret Scan passed; post-merge CI/deployment are running.

## Next Deliverables

1. Design the separate user-defined exposure-limit policy contract, including explicit thresholds, comparison operators, bitemporal history and schema/backup compatibility. No defaults or inferred risk appetite.
2. Continue functional development using the prioritized product backlog and validate workflows with synthetic acceptance scenarios before expanding scope.
3. Run the planned 8–10 customer interviews and seek two paid-pilot commitments; record only anonymized evidence and do not infer demand from implementation completion.
4. Validate shipped financial-health, return-risk, concentration, and report outputs against user workflows; avoid adding KPIs before needs are validated.
5. Keep historical snapshot guarantees intact: explicit valuation dates, no fabricated history, local-first storage, schema-compatible backup/restore, and transactional recovery.
6. **LOW PRIORITY / DEFERRED:** manual screen-reader and real browser-chrome 400% zoom reviews. Automated keyboard/focus and selected 320 CSS-pixel checks remain in CI.
7. Evaluate SQLite online-backup/checkpoint behavior, encryption, and automated rotation only after explicit operational/security requirements are approved; these are future enhancements, not current completion gaps.

## Blockers and Risks

- The GitHub repository is public; do not commit real financial data or private configuration.
- The repository does not yet have a valid open-source license.
- Historical repository content and commit metadata have not been fully scanned.
- The Anthropic application draft is prepared but has not been submitted.
- No revenue, customer demand, or product-market fit has been validated.
- The nine dependency-license inventory flags passed packed-tarball integrity, root-license-file, and upstream license-text hash checks in CI. Current manifests/lockfile indicate development/build/test-only dependency paths, but the final distribution artifact and legal disposition remain outstanding.
- GitHub Pages deployment is blocked by the repository-level Pages setting; the workflow token cannot create the site automatically.


## Latest Follow-up (2026-10-18)

- PR #139 merged the local-only FIRE planner after CI, dashboard packaging, and Secret Scan passed.
- PR #141 merged the ordered three-scenario comparison UI after CI, dashboard packaging, and Secret Scan passed.
- PR #142 merged validated, self-contained FIRE scenario HTML reports and explicit download actions after CI, dashboard packaging, and Secret Scan passed. Manual browser/accessibility verification remains open.
- PR #145 merged a deterministic goal-progress calculator and session-only Goal Tracker UI after CI, Secret Scan, and dashboard packaging passed. It does not persist goals or project returns.
- PR #147 merged static accessibility-contract regression checks for FIRE and Goal Tracker after CI, Secret Scan, and dashboard packaging passed. These assertions do not constitute interactive browser, keyboard, screen-reader, responsive, or 400% zoom verification.
- PR #149 clarified Goal Tracker progress-indicator accessible value text as a percentage of target, including above-target values. CI, Secret Scan, and dashboard packaging passed; actual screen-reader behavior remains unverified.
- Product priority remains complete user workflows and customer validation; autonomous engineering workflow work is intentionally deferred.

- PR #107 merged: hourly autonomous-development workflow committed; first end-to-end agent run is not yet verified.
- PR #108 merged: optional HCNSEC gateway authentication documented alongside Claude Code OAuth; live gateway authentication remains unverified.
- PR #109 merged: the autonomous agent receives read-only GitHub context, and the repository write token is only used by a post-agent publishing step. CI and full-history secret scanning passed before merge.
- PR #110 merged: deterministic FIRE-readiness calculator added to `@pfo/calculators`, with focused validation tests and documented assumptions. The broader FIRE planner remains unfinished.
- PR #112 merged: added native Claude Code file tools to the allowed-tools list, raised the turn budget from 25 to 40, fixed the missing-token diagnostic quoting, and removed a stray trailing quote from the allowed-tools argument. PR CI and secret scan passed.
- PR #113 merged: added tested deterministic FIRE scenario comparison with explicit assumptions and no automatic ranking/recommendation. Full CI and secret scan passed.
- PR #114 merged: added the required annual FIRE contribution solver with boundary/invalid-input tests and documented assumptions. Full CI and secret scan passed.
- HCNSEC and `PFO_AUTOMATION_TOKEN` are configured. The previous manual run authenticated and initialized the gateway but failed before publishing a PR due to agent tool/turn limits. PR #112 fixes those defects; the first end-to-end run on the corrected workflow remains unverified until a run publishes a valid PR and its CI passes.
- Product validation and paid-pilot evidence remain open. GitHub Pages setup and legal/distribution review remain release gates, not reasons to stop safe local-first product development.

## Latest Product Delivery — 2026-11-08

- PRs #425–#441 are merged; main schema is v8 with 15 persisted collections.
- PR #443 delivered user-configured concentration limits. Each workspace stores immutable policy versions; each rule has a user-entered maximum weight and explicit comparison operator. No household-specific limits or product defaults are embedded.
- CI, Chromium browser smoke, dashboard deployment and Secret Scan passed for PR #443; main merge commit is `4230be3513d1243ea9e4f82fbd2208701ceaa27c`.
- Remaining risk families: liquidity, issuer/sector/geography exposure and drawdown. Implement only after their input data, formulas, scope and missing-data semantics are agreed.
- Public repository: synthetic data only. Local SQLite/JSON backups remain unencrypted and manual. Hosted multi-user access is not implemented.

## Last Updated

2026-11-29

- PR #116 added a main-push trigger, but its first run failed immediately with `Unsupported event type: push` before the agent executed. PR #117 removed that unsupported trigger and changed the schedule to twice hourly at minutes 17 and 47 UTC; PR CI and Secret Scan passed.
- End-to-end autonomous delivery remains unverified. The next scheduled/manual run must reach the agent, create a focused commit, publish a PR, and pass PR CI before the workflow is considered operational.


## Latest Follow-up (2026-10-25)

- PRs #304–#316 delivered historical snapshot requirements, validated snapshot model, local capture/table/trend/detail/CSV, schema v4 backup and rollback, duplicate-date protection, explicit removal, keyboard focus handling, and narrow-viewport checks.
- PRs #317–#321 added offline browser verification for the financial summary, FIRE reports, scenario comparison, monthly financial review, and HTML escaping of user-controlled goal/category text.
- PRs #322–#325 added keyboard removal coverage, duplicate-date capture rejection, malformed-history fail-closed behavior, and full-workspace backup recovery from malformed history.
- PR #326 added keyboard activation coverage for FIRE readiness and Goal Tracker calculations. CI and Secret Scan passed before merge for these PRs.
- LOW PRIORITY / DEFERRED: manual screen-reader and browser zoom review; keep automated accessibility and responsive regression coverage, and revisit during release readiness if warranted.
- Remaining: anonymized customer discovery.
- Release gates: review repository history for exposed credentials, decide distribution/licensing, and complete owner-side Pages configuration.


## Latest Follow-up (2026-10-28)

- PR #377 merged: hardened CSV imports and full-workspace schema-v4 backup/restore coverage, including cancellation safety and rollback protection.
- PRs #378–#380 and #382 merged: strengthened financial-health, return-risk, asset-allocation, and FIRE comparison report fidelity checks.
- PR #383 merged: invalid-date and cancelled CSV replacement flows preserve the existing cash-flow ledger.
- PR #384 merged: added aggregate-total validation to backup validation and exercised atomic restore rollback for all five workspace collections (records, goals, cash flow, budgets, and history). CI, dashboard packaging, and Secret Scan passed.
- PR #385 merged: financial health now compares the selected reporting month with the immediately previous calendar month for recorded income, expenses, net cash flow, and savings rate. It handles year boundaries and does not invent a baseline when no prior-month transactions exist. Unit tests, Chromium smoke, CI, dashboard packaging, and Secret Scan passed.
- Product priority remains useful financial workflows, trustworthy calculations, privacy, and customer validation. Accessibility remains low priority/deferred as directed; automated checks remain in place.


## Latest Follow-up (2026-10-28 — SQLite persistence in progress)

- Major next deliverable: opt-in local SQLite persistence for the private dashboard workspace.
- The proposed implementation uses Node.js built-in `node:sqlite` to avoid a native third-party database dependency and lockfile churn. The database defaults outside the Git checkout and can be relocated with `PFO_DATABASE_PATH`.
- The local loopback server exposes a JSON API for status and full-workspace save/read. A single schema-v4 snapshot row is written in one SQLite transaction; records, goals, cash-flow transactions, budgets, and historical snapshots are validated as a unit.
- The dashboard adds explicit save and restore actions. Restore reuses the established backup preview and atomic browser-storage recovery flow; browser edits are not automatically synchronized in this increment.
- Security boundaries: loopback-only server, local-origin validation, no CORS, 10 MiB request limit, no remote database, no automatic cloud sync, and SQLite database files ignored by Git. This feature does not encrypt the database file.
- Status: local SQLite persistence and POSIX file-permission hardening are merged to main in PR #390. CI run #1093 and Secret Scan run #1049 passed. Chromium browser smoke is included in CI. The backend is local-only and explicitly saved; it is not a cloud or multi-user service.


## Latest Follow-up (2026-10-28 — SQLite persistence)

- Local SQLite persistence is implemented in the loopback dashboard preview using Node.js built-in `node:sqlite`; no external database service or runtime dependency is required.
- The API stores and retrieves a complete validated schema-v4 INR snapshot containing financial records, saved goals, cash-flow transactions, budgets, and historical snapshots. A single SQL transaction keeps each snapshot atomic.
- Save and restore are explicit user actions. Restore goes through the existing backup preview, confirmation, validation, and rollback path; stable record identifiers are retained.
- The database file defaults outside the repository. POSIX database and sidecar files use owner-only permissions; Windows relies on profile ACLs. The file is not encrypted, so device protection and separate backups remain necessary.
- Scope limitation: this is a local single-user persistence backend, not a cloud or multi-user service; automatic synchronization is not included.


## Latest Follow-up (2026-10-28 — SQLite persistence complete)

- PR #390 merged as `4260e1f80cf30e3e597ff1f932be1a48c35b8eca`. It hardens SQLite database/WAL/SHM/journal permissions to owner-only on POSIX and adds a regression test for file modes.
- CI run #1093 and Secret Scan run #1049 passed. CI includes lint, typecheck, unit/API tests, and Chromium browser smoke covering a full five-collection SQLite save/restore round trip.
- SQLite is the chosen local backend for the current local-first dashboard. Explicit save/restore is supported; cloud hosting, multi-user access, encryption, and automatic synchronization remain future decisions, not shipped capabilities.


## Latest Follow-up (2026-10-28 — automatic SQLite saves in progress)

- The local SQLite backend and explicit full-workspace save/restore were merged in PR #390. The database file is local, outside the repository by default, and not encrypted by this feature.
- Follow-up PR #393 adds opt-in automatic saves. The user must successfully save a full snapshot before enabling automatic mode; subsequent successful workspace changes schedule serialized, debounced snapshots. Database failures are surfaced as possible database lag; browser-local storage remains the immediate recovery copy.
- Do not mark the follow-up complete until CI, Chromium browser smoke, dashboard packaging, and Secret Scan pass on the final head commit.


## Latest Follow-up (2026-10-28 — SQLite persistence complete)

- PR #390 hardened SQLite database and sidecar file permissions on POSIX systems and ensured a permission-hardening failure prevents a candidate snapshot from committing.
- PR #394 merged opt-in automatic SQLite saves. The user must save the complete workspace successfully before enabling automatic mode; subsequent successful record, goal, cash-flow, budget, history, import, and restore changes schedule serialized, 450 ms debounced full-workspace snapshots.
- CI run #1097, dashboard packaging run #493, and Secret Scan run #1053 passed for the automatic-save PR before merge. Chromium smoke verified the database contains a cash-flow transaction created through the UI.
- Browser-local storage remains the immediate recovery copy. The database is local and not encrypted; no cloud provider or multi-user service is included.


## Latest Follow-up (2026-10-28 — SQLite startup recovery guard)

- Added startup detection for the specific recovery case where a saved SQLite snapshot exists but all five browser workspace collections are missing or empty.
- Automatic writes wait until database status is checked and remain paused while recovery is required; the UI directs the user to the existing preview-and-confirm restore flow. A manual save remains an explicit user choice.
- Unreadable browser storage is treated as potentially recoverable data, not as an empty workspace. This is a recovery guard, not cross-device synchronization or full optimistic concurrency control.
- PR #397 merged as `cbf778274e83d37970eef299a53d2c6c914d5584`. CI run #1103, dashboard packaging run #495, and Secret Scan run #1059 passed, including the Chromium startup-recovery regression.


## Latest Follow-up (2026-10-28 — SQLite optimistic concurrency)

- Added version-checked writes to the local SQLite API: clients supply the last observed `updatedAt` timestamp (or `null` for an empty database); the database checks it inside the write transaction.
- Stale writes return HTTP 409 without replacing the latest snapshot. Automatic saves pause after a conflict, and manual overwrite requires confirmation. Version timestamps remain monotonic at millisecond boundaries.
- PR #400 merged as `3cda51c617360ae056fd3fe82b3cf8cf6ad6d554`. CI run #1112 and dashboard packaging run #500 passed on the final head; Secret Scan run #1065 passed on the code changes before the documentation-only update.


## Latest Follow-up (2026-10-30 — SQLite and recovery assurance closed)

- PR #408 merged as 7aa369a4a91bcd0d2432833b51b9e71a074fcef9: oversized full-workspace JSON imports are rejected before file decoding. Chromium tests prove truncated and oversized imports preserve all five browser collections and financial totals. Final CI run #1133, dashboard packaging run #510, and Secret Scan run #1089 passed.
- PR #409 merged as 43066794750b139f15fc8b6e4d8f81e5dcafefec: malformed and >10 MiB SQLite API request bodies return 400/413 and leave the committed workspace payload/version unchanged. Final CI run #1134 and Secret Scan run #1090 passed.
- Together with PRs #406–#407, full-content round-trip verification and operator recovery guidance are complete. Clean database close/reopen, transactional snapshot persistence, optimistic concurrency, and read-only integrity diagnostics are already covered.
- Local SQLite persistence and backup/recovery assurance are complete for the current single-user local-first scope. Encryption, remote backup, cloud sync, multi-user support, and automatic rotation remain explicitly unimplemented.

## Latest Follow-up (2026-10-31 — import size limits and budget-overrun regression)

- PR #412 merged: Chromium browser regression covers repeated monthly budget overruns, category filtering, cumulative/average overrun values, and the no-repeat state. Test fixtures restore pre-existing localStorage state to avoid contaminating subsequent browser checks.
- PR #413 merged as `649014ee22cc62bfb5453c89e2690bc2984f8e07`: cash-flow CSV replacement/append, cash-flow JSON restore, and category-budget JSON restore reject files larger than 10 MiB before FileReader decoding.
- PR #414 merged as `bd9fd6eafca6bd2e4743e28b74a83c01f596c4c7`: investment cash-flow CSV import now has the same 10 MiB pre-read guard.
- PR #413 CI, Secret Scan, and dashboard deployment passed. PR #414 CI, Secret Scan, and dashboard deployment passed. PR #412 CI and Secret Scan passed.
- The primary records CSV and full-workspace JSON imports already had 10 MiB guards; the SQLite API separately enforces its request-body cap. The reviewed FileReader-backed import flows are now bounded consistently. This does not imply that all P1 backlog work is complete: the backlog has no explicit P1 priority inventory, and product validation/release gates remain open.

## P1 Scope Closure (2026-10-31)

- Consolidated the P1 commitments made in prior project conversations into `.ai/P1_ACCEPTANCE_MATRIX.md`, with acceptance criteria and concrete test/PR evidence.
- The committed engineering P1 scope is complete: data integrity and atomic rollback, corrupt/truncated/oversized backup rejection, SQLite persistence/recovery/reopen, import/export limits, calculator correctness, FIRE/Goal Tracker browser workflows, historical data, financial-health/budget insights, offline report verification, and automated keyboard/browser regressions.
- Manual screen-reader and actual browser-chrome 400% zoom reviews remain deferred as directed. Customer discovery, legal/distribution, history-exposure review, and owner-side Pages configuration remain open external/release gates. Cloud sync, encryption, automatic backup rotation, and Portfolio Health/recommendations remain out of scope or requirements-gated.

## Follow-up Validation (2026-10-31)

- PR #417 adds a real Chromium regression for an investment cash-flow CSV one byte above 10 MiB, verifying pre-read rejection behavior at the user workflow, file-input reset, and preservation of previously imported cash flows.
- PR #418 adds synthetic Chromium acceptance scenarios for no-activity months, missing prior-month baselines, no-income savings-rate unavailability, no-budget states, and expense-only unbudgeted activity. Temporary fixtures are removed before subsequent report checks.
- Both PRs passed CI (including the complete Chromium smoke) and Secret Scan before merge.
- Backlog status corrected: repeated budget-overrun browser interaction coverage is complete (PR #412); FIRE Goal Gap Analysis is merged (PR #290); historical net-worth timeline is implemented from captured snapshots, while additional cash-flow charts remain requirements/customer-validation gated.


## Portfolio Review reporting increment (2026-10-31)

- Portfolio report schema v2 carries the existing analytics results for balance-sheet ratios and category concentration into the offline HTML artifact.
- The report labels ratios as descriptive, displays zero-denominator values as unavailable, and documents that HHI/category concentration is not correlation-aware risk or a recommendation.
- No persistence schema, holdings model, market-data integration, thresholds, or AI recommendation behavior is changed.
- Validation status: pending PR CI and Secret Scan.


## Investment Portfolio Management — IPM-03 implementation update (2026-10-31)

- PR #425 is open as a draft; schema-v5 persistence and the dashboard ledger entry workflows are being integrated.
- Added strict backup validation for the four investment collections while preserving schema-v1 through schema-v4 backup compatibility.
- Added a transactional SQLite schema-v4 to schema-v5 migration. It preserves the original five collections, record IDs and saved timestamp, then initializes investment collections empty. A failed migration rolls back its table replacement.
- Added local browser persistence and append-only forms for investment accounts, instruments, transactions and manual valuation observations. No market prices are inferred.
- Integrated the new collections into full-workspace v5 backup/export and SQLite save/restore. Older backups that omit the investment ledger preserve the existing ledger.
- Added a durable schema-v4 JSON recovery artifact before table replacement; it uses exclusive file creation, flush-to-disk, and owner-only POSIX permissions. Migration aborts if backup creation fails. Tests verify recovery payload preservation and invalid-v4 rollback.
- Chromium smoke coverage now verifies ledger entry, reload persistence, schema-v5 JSON export/import, and exact SQLite save/restore equality across all nine workspace collections. Import preview reports the investment collection counts and replacement scope.
- API-level stale-client concurrency coverage uses an investment valuation and verifies HTTP 409 prevents a stale write from overwriting the latest committed valuation.
- Added a Chromium two-tab workflow with isolated browser contexts seeded from the same baseline. The first tab commits a manual valuation; the stale second tab must display the conflict state and leave the newer SQLite valuation intact.
- CI exposed and drove fixes to stale backup-preview assertions and date-dependent cash-flow CSV/budget smoke assertions. Final acceptance passed on commit `1b5a45eb5910f275118ede1657d8b39916fe539a`: lint, typecheck, build, unit tests, Chromium smoke (including isolated two-tab conflict), Secret Scan and dashboard packaging all succeeded. IPM-03 implementation is complete; PR #425 remains draft and unmerged pending review and explicit user approval.


## Current Workstream — IPM-04

Investment Portfolio Management is in progress on feature/investment-portfolio-reconciliation, stacked on PR #425's schema-v5 persistence branch. Dashboard FIFO positions and valuation/reconciliation visibility are being implemented. PR #425 remains open and unmerged.


## 2026-11-01 — IPM-04 FIFO portfolio projection

- PR #426 adds the schema-v5 dashboard portfolio projection: FIFO positions, realised/unrealised gain, recorded income/expenses, point-in-time valuation selection, currency-separated totals, missing-valuation states and oversell rejection.
- Latest head: `e8b7878245bcd1f13e71171cd3e06649ff08608c`.
- CI run `41269575836` passed lint, typecheck, build, tests and real Chromium browser smoke; dashboard packaging/deploy run `41269575813` passed.
- Portfolio XIRR and cash reconciliation remain gated on a domain design for external contributions/withdrawals, cash-account balances and internal transfers. Purchases and sales alone do not establish investor cash flows. No assumptions or schema changes are being made until these semantics are explicit.
- PR #425 remains the schema-v5 dependency and PR #426 remains stacked on it; both are open and unmerged.


## 2026-11-01 — IPM-04 cash ledger design

- Added proposed accounting contract in `docs/architecture/ADR_INVESTMENT_CASH_LEDGER_AND_XIRR.md`.
- Design separates cash-account balance movements from investor cash flows, explicitly records external contributions/withdrawals, represents internal transfers atomically, and reconciles to statement observations without auto-balancing.
- Portfolio XIRR uses only external investor flows and a complete terminal value, by currency. Trades and portfolio income/expenses are internal events and are excluded from external-flow inputs.
- Proposed schema-v6 collection additions and migration acceptance are documented. This commit changes documentation only; no live schema or personal financial data was modified.


## 2026-11-01 — IPM-04 cash-ledger engine increment

- Added a pure cash-ledger domain engine and unit coverage on `feature/investment-cash-ledger-engine`, stacked after the cash-ledger design ADR.
- The engine validates explicit cash accounts, cash movements, correction references, same-currency transfers, statement observations and optional investment-transaction cash-account links.
- Reconciliation requires explicit opening balance and statement evidence, respects effective/recorded timestamps, counts unlinked investment transactions as incomplete, and never inserts a balancing adjustment.
- External investor cash-flow projection treats opening capital/contributions as negative and withdrawals as positive; trade and income/expense transactions plus internal transfers are excluded.
- Scope remains partial: no schema-v6 SQLite migration, backup/export integration, cash UI, terminal valuation aggregation or portfolio-wide XIRR calculation is delivered in this increment.


## 2026-11-01 — IPM-04 schema-v6 persistence increment

- Added schema-v6 validation and SQLite v5→v6 migration for four investment cash collections.
- Migration preserves existing v5 records, writes a portable pre-v6 schema-v5 recovery artifact before DDL, and applies the snapshot-table replacement transactionally. Invalid migration data leaves the v5 table unchanged.
- No cash accounts, opening balances or external flows are generated during migration. New cash collections are explicitly empty pending user entry.
- Updated browser JSON backup/restore and SQLite persistence payloads to carry the cash collections. v1-v5 backup import remains supported, and v5 backups do not claim to include cash ledger records.
- Added migration and backup compatibility tests. CI verification is pending; no merge or deployment is claimed.


## 2026-11-01 — IPM-04 cash-ledger workflow UI increment

- Added private-only dashboard forms for explicit cash accounts, opening balances, external funding/withdrawals, corrections, internal transfers and statement observations.
- Added optional cash-account links to newly entered investment transactions. Existing unlinked transactions are not changed; the reconciliation engine marks them incomplete.
- Added cash reconciliation status and append-only history tables. Browser cash-ledger collections are saved separately with best-effort rollback if storage writes fail.
- Added isolated Chromium integration coverage for the signed movement and linked-trade reconciliation path using synthetic test data.
- Portfolio-wide XIRR/terminal value is not yet delivered; the next increment must use the existing XIRR calculator and require complete cash/holding valuations.


## 2026-11-01 — IPM-04 portfolio XIRR increment

- Added per-currency portfolio XIRR using the repository's existing calculator runtime and shared XIRR solver.
- External investor flows are explicit opening balances, contributions, withdrawals and correction adjustments only. Internal investment transactions and transfers are excluded.
- Terminal value requires reconciled cash statements and valued open holdings; statement cash is rolled forward using subsequent movements, transfers and linked settlements.
- Missing cash/valuation evidence, unlinked transactions, reconciliation differences, non-positive terminal value or ambiguous XIRR makes the result unavailable; partial portfolio returns are never presented.
- Historical cash/position calculations use the same effective-date and recorded-at cutoff. Append-only corrections and a single opening baseline are validated.
- Demo mode clears private cash-ledger selectors/history and portfolio XIRR output.
- Unit and Chromium smoke coverage expanded. Latest CI verification remains in progress; no merge or deployment is claimed.


## 2026-11-01 — IPM-04 cash-ledger acceptance verified

- Added and validated the schema-v6 cash-ledger persistence, private-only workflows, historical settlement association, cash reconciliation and per-currency portfolio XIRR across stacked PRs #429 and #430.
- Zero opening balances are accepted only when explicitly entered. They are excluded from XIRR flow arrays rather than passed as zero-valued calculator inputs.
- XIRR uses the shared repository calculator and refuses ambiguous sign-change patterns. Cash and open-position terminal values must be complete; no partial XIRR is shown.
- Vitest now includes all dashboard root-level tests in addition to `apps/dashboard/tests/**`, ensuring investment-ledger and cash-ledger validator tests run in CI.
- PR #430 head `786ded49daa9655fcc09d50da4562c4f682cb5c1`: CI run 41289104534 success; dashboard package run 41289104460 success (publish skipped). PR #429 CI and packaging also passed.
- No PR has been merged. Merge order remains #425 → #426 → #427 → #428 → #429 → #430 and requires explicit user approval.


## 2026-11-06 — Investment allocation policy foundation

- Draft PR #435 adds the pure allocation-policy and drift engine on top of PR #432.
- Domain and unit-test files plus an ADR are present. Saved policy persistence, migration and dashboard CRUD remain outstanding.
- Do not merge the stacked PR chain without explicit approval.

## Investment allocation persistence update — 2026-11-06

PR #435 now includes the schema-v7 persistence foundation on the existing stacked branch. The workspace has 14 collections, adding `investmentAllocationPolicies`. v6→v7 migration is transactional and creates a protected pre-migration recovery artifact. Schema-v7 backup validation checks policy references and targets. Browser-local storage and SQLite payload assembly include the collection. Legacy v1–v6 backups remain compatible and do not overwrite allocation policies when absent. The policy CRUD/dashboard workflow is implemented. CI, Secret Scan, dashboard deployment and real Chromium end-to-end acceptance passed on verified tree `0a21c20638e4e4a192ae73554f7b3732806c714f` (2026-11-06). The PR remains draft/open/unmerged and the stacked dependency chain remains intact; no merge has been authorized.

## Allocation dashboard follow-up — 2026-11-06

The private allocation-policy dashboard is now implemented on PR #435. Users can create policy sets, append immutable versions, review saved policy history and analyze actual-vs-target drift using existing FIFO positions and eligible valuations. The dashboard is private-workspace only and requires confirmation before saving. CSV imports are blocked if they would invalidate existing policy references. Legacy v1–v6 investment backup imports preserve current policy data only when references remain valid against the incoming ledger. Browser smoke coverage passed along with CI, Secret Scan and dashboard deployment on 2026-11-06. The feature remains unmerged and the stacked dependency chain must be preserved.


## Latest Verified Repository State — 2026-11-08

This section supersedes older milestone snapshots above where they conflict with the current investment-management delivery status. Historical entries are retained for traceability.

### Investment-management delivery (stacked, not merged)

The following pull requests are currently **open, draft and unmerged**. They form one dependency chain; do not retarget or merge individual children out of order:

- PR #425 — investment workspace persistence, schema v5; base `main`.
- PR #426 — FIFO portfolio reconciliation; based on #425.
- PR #427 — investment cash ledger/XIRR design; based on #426.
- PR #428 — investment cash ledger reconciliation engine; based on #427.
- PR #429 — cash-ledger persistence, schema v6; based on #428.
- PR #430 — investment cash-ledger dashboard workflows; based on #429.
- PR #432 — validated investment-ledger CSV interchange; based on #430.
- PR #435 — allocation targets, immutable policy versions and actual-vs-target drift; based on #432. Latest head `ae4fd8669f0222754e95dabbf2df14f588d381a7`. CI #1528, Secret Scan #1321 and dashboard deployment #856 passed.

PR #436 is a documentation/readiness child of #435. It records the input/metric gaps that must be resolved before implementing portfolio risk policies. Its latest head at this update is `cf60d21b84ea87897a2e6d16c2245a2bb8822ac3`; CI #1529 and Secret Scan #1322 were still running when this status was recorded. Do not call PR #436 verified until both finish successfully.

### Current investment domain state on the feature chain

- Investment ledger domain, FIFO position projection, valuation provenance, investment cash ledger, CSV interchange and allocation policy/drift are implemented on the stacked feature branches.
- SQLite workspace schema is v7 with 14 collections on the current feature chain; this is not yet the main-branch state while the dependency PRs remain unmerged.
- Allocation policy versions are immutable and bitemporal. Allocation is currency-separated, valuation completeness is enforced, and HHI remains descriptive rather than a risk score.
- No FX conversion, inferred market prices, investment recommendations, rebalancing orders or autonomous trades are introduced.
- Risk-policy implementation is not yet approved for coding: liquidity inputs are absent, drawdown-series rules are undefined, and exposure dimensions beyond instrument type/instrument need explicit requirements. See `docs/architecture/INVESTMENT-RISK-POLICY-READINESS.md` in PR #436.

### Bootstrap status

The repository already contains `scripts/build/Initialize-PFO.ps1` and its modular implementation under `scripts/internal/`. It supports initialization, `-Validate`, `-Doctor`, and `-WhatIf`; CI exercises no-overwrite and configured-path traversal safety. The uploaded continuation note's requested script is therefore not missing. Any further bootstrap change must be based on a concrete review finding and preserve the existing module/configuration architecture.

### Governance

- Keep all investment PRs draft/open/unmerged until the dependency chain is reviewed and the repository owner explicitly authorizes merging.
- Never commit real household financial data, statements, credentials or private reports; use synthetic fixtures.
- Do not mark risk policy, cloud sync, encryption, backup rotation or production readiness complete unless their separate acceptance gates pass.


## Latest Verified Repository State — 2026-11-08 (post-merge)

The investment-management delivery chain is now merged to `main` in dependency order: #425, #426, #427, #428, #429, #430, #432, #435 and #436. Main now contains the investment ledger (schema v5), FIFO position projection, cash ledger (schema v6), cash dashboard/XIRR, PFO-native CSV interchange, and allocation policies/drift (schema v7). The main workspace schema is v7 with 14 persisted collections.

PR #437 is merged and fixes the main-only ESLint failure in `apps/dashboard/investment-portfolio-xirr.js` by importing the existing FIFO projection. PR-head CI #1541, Secret Scan #1334 and dashboard packaging #864 passed. Main push CI #1542 passed on merged main commit `4ee5fadc936758cea4ada0f1c7ec903bf3bd5081`.

Risk-policy implementation is not shipped. The merged readiness assessment at `docs/architecture/INVESTMENT-RISK-POLICY-READINESS.md` documents missing liquidity metadata, undefined drawdown sampling/cash-flow rules and unresolved exposure semantics. No hidden thresholds, risk scores, recommendations, rebalancing instructions or trades are introduced.

Operational limitations remain: SQLite files and exports are not encrypted; backups are manual and have no automated rotation, retention enforcement or remote copy. The repository is public, so only synthetic data may be committed. Use the loopback dashboard on a secured device for private household records.


## Latest Verified Repository State — 2026-11-10

- Main: `590e05c921829fedecb770c5cdd2ef3098f5aa03`.
- Workspace persistence is schema v8 with 15 collections. Concentration policy engine, user-configurable private-workspace UI, v7→v8 migration, pre-migration recovery artifact and JSON backup/restore are merged (#441, #443). Browser storage failure preservation is covered by #446. Pinned Claude Code Action update #447 is merged after CI and Secret Scan passed.
- Each workspace can define its own concentration policy versions, per-group maximum market-value weights and `>` / `>=` boundaries. No application-wide thresholds or inferred risk appetite exist.
- Sprint 9 is focused on exposure classification data-contract discovery. The next decision is whether an instrument maps to one group per dimension or weighted multi-group look-through allocations. No issuer/sector/geography exposure calculations are claimed yet.
- Liquidity and drawdown remain deferred until their respective data, provenance, time and missing-data contracts are approved.
- Repository is public; synthetic fixtures only. The local workspace remains loopback-only and does not provide hosted multi-user authentication/authorization.


## Latest Verified Repository State — 2026-11-13

- PR #449 merged to `main` as `464491871b74c57eaa8eb77d73131f9e05819e4b`; documentation-only exposure-classification decision ADR added at `docs/architecture/ADR-INVESTMENT-EXPOSURE-CLASSIFICATION.md`.
- PR #449 CI run #1579 passed, and the independent Secret Scan passed on head `fd7196cf74a6742f82eeb773c27ca5b8075ce827` before merge.
- Main investment workspace remains schema v8 with 15 persisted collections. No classification collection or exposure calculation has been implemented.
- Sprint 9 remains in discovery. Single-group classification versus weighted multi-group look-through is not yet decided. Weighted look-through is documented as a recommendation only; implementation is gated on explicit owner approval and hand-calculated examples.
- Existing boundaries remain: local-first, user-controlled workspace policies, synthetic public-repository fixtures, explicit currency separation/no implicit FX, no investment advice or trading automation. Local SQLite and backups are not encrypted; dashboard is loopback-only, not a hosted multi-user service.


## Latest Feature State — 2026-11-14 (PR #453)

- Main remains schema v10; PR #453 branch adds schema v12 / 19 collections and is not merged.
- Drawdown uses Option B: time-weighted, external-cash-flow-adjusted performance. The pure calculator kernel and immutable snapshot contract are implemented.
- Ledger-derived acquisition now derives open FIFO positions at effective/recorded cutoffs and cash balances from explicit opening balances plus bitemporal movements, transfers and linked investment settlements.
- Snapshot completeness checks missing/extra components, position quantities and cash balances. It does not fabricate valuation prices; manual/provider evidence must exist at the exact snapshot effective timestamp.
- Existing-ledger flow taxonomy distinguishes owner contributions/withdrawals, opening baselines, internal transfers, account-scope-crossing transfers, investment transactions and corrections. Ambiguous corrections fail closed; later-recorded corrections do not alter as-known historical output.
- In-kind contributions/withdrawals and corporate actions are not represented by the current ledger schema and remain unsupported.
- New files: `apps/dashboard/investment-drawdown-acquisition.js` and `apps/dashboard/investment-drawdown-acquisition.test.js`.
- The current Option B drawdown deliverable is complete on PR #453: private manual snapshot capture, paired flow-boundary authoring, explicit calendar management, independent end-to-end financial acceptance and private descriptive HTML/CSV reporting are implemented and CI-green. In-kind flows and corporate actions remain deferred pending a separate ledger-model decision.
- Public repository: synthetic fixtures only. Do not commit household financial data. PR #453 remains open/draft/unmerged; validate latest checks before any merge.


## Latest Drawdown State — 2026-11-14

- PR #453 remains open, draft and unmerged on `feature/ipm-drawdown-contract-discovery`.
- The explicit calendar contract is append-only, versioned and bitemporal. It stores user-authored UTC close timestamps and never infers trading days or holidays.
- Workspace schema v12 contains 19 collections. The v11→v12 migration is transactional, writes a protected pre-v12 recovery artifact and initializes calendars empty. JSON/SQLite backup and restore include the new collection; schema v1–v11 JSON backups remain supported.
- Private browser workspace persistence and SQLite workspace persistence are wired for the calendar collection. The private calendar authoring UI is implemented, and the series orchestrator selects the persisted revision by recorded-at cutoff with calendar ID/version provenance.
- Initial CI on the schema-v12 integration failed on five stale schema-v11 HTTP fixtures, one static source assertion and one overly specific error assertion. The fixtures/assertions were updated. Check the current PR head for final CI, Secret Scan and dashboard packaging status.
- Calendar authoring, series wiring, manual component snapshot capture/import, paired pre/post-flow authoring, independent financial acceptance and private descriptive reporting/export are now implemented on the PR branch. Do not add in-kind or corporate-action behavior without an explicit ledger-model decision.
- Use synthetic fixtures only. Never commit real household financial data or private reports.


## Calendar UI and series wiring — 2026-11-14

- Added private-only calendar authoring at `#investment-drawdown-calendar`. Users enter the exact UTC window and every expected close timestamp; the app never generates a schedule.
- Corrections append a new immutable version and supersede the previous current revision. Scope, account, currency and window remain locked during correction; close timestamps can be amended.
- Calendar validation requires unique sequential versions, valid supersession, known investment-account references and currency alignment for account-scoped calendars.
- Save emits the workspace update event so configured SQLite autosave persists the calendar. JSON backup/restore and SQLite save/restore preserve it.
- The series orchestrator now requires the persisted calendar collection, selects by exact scope/currency/window and recorded-at cutoff, passes the selected explicit close timestamps to the pure calculator and returns calendar ID/version provenance.
- Browser smoke confirms synthetic calendar creation and JSON/SQLite round-trip. CI #1831, Secret Scan #1625 and dashboard packaging #1067 passed on code head `a0fbbf8bcebb1056fac2b8d293a8bc2aca876265`.
- Remaining production gates: manual snapshot capture/import, paired flow-boundary authoring, independent end-to-end financial acceptance and private reporting/export.


## Latest Drawdown Acquisition State — 2026-11-14

- PR #453 remains open, draft and unmerged on `feature/ipm-drawdown-contract-discovery`; main remains schema v10. The PR branch is schema v12 with 19 persisted collections.
- Added private-only manual observation capture/import for exact daily closes and paired external-flow boundaries. Users provide explicit position quantities, unit prices, cash balances and source references. Position values are quantity × user-entered unit price; no prices or balances are inferred.
- Flow-boundary capture selects only authoritative external cash-ledger flow IDs at the exact effective timestamp and recorded-at cutoff. Pre/post observations must share the same component universe and are persisted together.
- Browser smoke verifies daily-close and paired contribution capture, independent FIFO/cash reconciliation, private/demo isolation, JSON backup/restore and SQLite workspace persistence.
- CI #1854, Secret Scan #1648 and dashboard packaging #1090 passed on head `e91cfb79d557251c27b2a2a13914c463d773bde5`.
- Completed: independent hand-calculated acceptance fixtures and private descriptive HTML/CSV reporting/export. Future scope only: separate contract decision for in-kind flows/corporate actions.
- No thresholds, alerts, risk scores, recommendations, rebalancing or trading behavior. Public repository fixtures remain synthetic only.

## Latest Drawdown Delivery State — 2026-11-14

- PR #453 remains open, draft and unmerged on `feature/ipm-drawdown-contract-discovery`; main remains schema v10. The PR branch is schema v12 with 19 persisted collections.
- Delivered manual-first private daily-close valuation capture/import and paired pre-flow/post-flow capture bound to authoritative cash-ledger flow IDs. Component values reconcile against bitemporal FIFO positions and cash roll-forward; missing evidence fails closed.
- Explicit immutable daily-close calendars and bitemporal as-of selection are persisted and included in JSON/SQLite backups.
- Added independent hand-calculated acceptance for a same-time external-flow correction, contribution, withdrawal, scope-crossing transfer, fees, taxes, a position closed by sale, and a missing expected daily close. The expected drawdown is independently calculated from the fixture NAV path.
- Added private-only descriptive HTML and spreadsheet-safe CSV reports with scope, currency, methodology, window, observed coverage, recorded-at cutoff, calendar provenance, peak/trough/recovery, completeness evidence and unavailable reasons. No partial statistic is emitted for unavailable analyses.
- Browser smoke verifies manual capture, paired flow boundaries, HTML/CSV report downloads, private/demo isolation, JSON backup/restore and SQLite workspace persistence.
- Snapshot contract rejects `recordedAt` earlier than `effectiveAt`.
- CI #1889, Secret Scan #1683 and dashboard packaging #1125 passed on head `06b0c14bdef50f8550a92e67167a0e00bdd68b2c`.
- Future scope only: decide and model in-kind contributions/withdrawals and corporate actions. No thresholds, alerts, risk scores, recommendations, rebalancing or trading actions are introduced. Synthetic data only.

## IPM-04 Performance Analytics Discovery — 2026-11-14

- Inspected the existing ledger, FIFO projection, cash reconciliation, XIRR, drawdown series and private reporting contracts on `feature/ipm-performance-review`.
- Discovery record: `docs/architecture/IPM-04-PERFORMANCE-ANALYTICS-DISCOVERY.md`.
- Existing outputs include FIFO open cost basis and realized/unrealized P&L, recorded income/fees/taxes, explicit valuation provenance, cash reconciliation, per-currency XIRR, and a separate historical flow-adjusted wealth/drawdown series.
- Historical period comparison is not yet a delivered user workflow. Its safe candidate contract derives period return only from endpoints of independently available wealth-index series and requires matching scope, currency, methodology and recorded-at cutoff, with explicit persisted calendars per period.
- Transaction-to-position statement reconciliation and cost-basis adjustment/corporate-action event models remain gaps. No new formulas, assumptions or schema changes were made.
- Next engineering increment: pure period-comparison adapter and independent tests; no report/UI until the adapter is validated.


## Historical Period Comparison Adapter — 2026-11-14

- Added a pure adapter in `apps/dashboard/investment-period-comparison.js` that consumes existing available/unavailable drawdown analyses.
- Period return uses only the first/last wealth-index endpoints; drawdown and recovery metrics are reused unchanged.
- Enforces common scope/account/currency/methodology/recorded-at cutoff, explicit calendar provenance, canonical time windows, positive strictly ordered wealth-index points, unique labels and fail-closed unavailable rows.
- Overlapping windows are retained and explicitly flagged.
- Added independent hand-calculated and contract tests in `apps/dashboard/investment-period-comparison.test.js`.
- No UI, report, schema migration, provider, new market data or private financial data added. CI validation is pending.
- Next: validate CI, then implement private-only comparison workspace and exports.
 
## 2026-11-21 — IPM-08.1 historical OHLCV CSV ingestion

- Implemented importBacktestDatasetCsv in packages/backtesting/src/csv-import.ts and exported it from @pfo/backtesting.
- The importer requires the versioned #PFO-BACKTEST-DATASET,1,OHLCV manifest and exact column sequence: startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId.
- Instrument identity, interval, currency, adjustment basis, timezone, source/license metadata, dataset recorded-at timestamp, coverage window/status and complete expected-bar schedule are explicit caller inputs. The importer does not infer them from CSV symbols or dates.
- Computes separate SHA-256 digests for the original source artifact and canonical normalized dataset content. Raw artifact digest preserves line-ending/BOM differences; normalized digest is stable across equivalent line-ending conventions.
- Missing availability, volume and provider IDs remain absent. A source claiming per-observation point-in-time evidence is rejected if any bar lacks availability evidence.
- Malformed CSV, unsupported manifest/header, invalid numeric/timestamp fields, duplicate or unsorted bars, impossible OHLC, mixed metadata and incomplete declared coverage fail closed. Input rows are never silently sorted, filled or interpolated.
- CI #2056 passed on head 05731ffa7f758195aa96da679d05a307d3982180: lint, typecheck, package build, 102 test files / 945 tests, repository bootstrap safety, FIRE planner Chromium smoke and investment statement reconciliation Chromium smoke. Secret Scan #1851 passed on the same head.
- PR #458 remains draft/open/unmerged. ADR remains Proposed. No engine, provider integration, dataset persistence, schema migration, UI workflow, broker connection or real-ledger mutation has been introduced.
- Next gate: decide dataset persistence and workspace/backup boundary before adding an import UI or simulation engine. Engine-specific choices (exchange scope, calendar source, corporate actions, execution, costs, tick/lot rules and short/fractional positions) remain unresolved and must not be guessed.

 
## 2026-11-21 — IPM-08.2 approved local historical dataset persistence

- User approved the separate SQLite catalog + immutable SHA-256-addressed original CSV artifact architecture, with normalized observations stored as indexed rows in the separate SQLite catalog.
- Implemented and exported `BacktestDatasetStore` in `packages/backtesting/src/storage.ts`.
- Catalog is separate from the household workspace DB and requires explicit absolute paths outside the repository and outside each other's directory trees. Directory creation uses private permissions; no household ledger or workspace collection is written.
- Catalog schema v1 uses strict SQLite tables, foreign keys, WAL and FULL synchronous durability. Dataset ID/version records are append-only through the store API; duplicate versions are rejected. Exact raw artifacts are deduplicated by SHA-256 while separate dataset versions retain distinct provenance.
- Import verifies exact raw-byte SHA-256, valid UTF-8, re-parses the original CSV against supplied metadata, and confirms it reproduces the normalized semantic digest before catalog insertion. The import is confirmed only after a catalog/source round-trip check.
- Load verifies the raw artifact digest and byte length, source digest metadata, row count, normalized digest and exact observation equality against a fresh parse of the immutable source CSV. Tampered catalog observations fail closed.
- Integrity check reports missing/corrupt artifacts, catalog/foreign-key/observation mismatches, orphan artifacts and staging residue. It never auto-deletes orphan/staging files.
- Added verified standalone backup bundles using the Node SQLite online-backup API, with catalog SHA-256, dataset manifest and copies of every referenced artifact. Restore validates manifest/catalog/artifact consistency in staging, publishes artifacts before the catalog, refuses existing destinations, and performs a final integrity check.
- Added storage tests for round-trip persistence, provenance-preserving artifact deduplication, immutable-version rejection, source mismatch, row tampering, missing/orphan artifacts, backup verification, successful restore and incomplete-bundle rejection.
- Latest implementation head: `8b824466be22b5155d9c2053083eccdd24d9e6bf`. CI #2121 passed: bootstrap safety, lint, typecheck, package build, unit tests, FIRE planner Chromium smoke and investment statement reconciliation Chromium smoke. Secret Scan #1916 passed.
- PR #458 remains draft/open/unmerged. No provider, market-data downloads, simulator, strategy runner, broker integration, live orders, workspace schema migration or real investment-ledger mutation.
- Remaining storage release gates: database-level append-only enforcement, crash-injection at filesystem/SQLite boundaries, resource/size limits, measured performance baselines, explicit retention/license policy and default application path/configuration. No performance claim is made yet.
- Next dependency order: finish storage hardening/benchmark acceptance, then design a private import/backup UI; separately resolve calendar source, corporate actions, execution/fill assumptions, costs, tick/lot and position constraints before any simulator.


## Sprint 19 — Host-side backtesting storage path resolution (2026-11-22)

- Added and exported `resolveBacktestStoragePaths()` from `@pfo/backtesting`.
- Defaults: Windows uses `LOCALAPPDATA` (or `~/AppData/Local`); macOS uses `~/Library/Application Support`; Linux/other Unix uses absolute `XDG_DATA_HOME` or `~/.local/share`. Catalog and artifact directories are sibling roots.
- Explicit overrides are `PFO_BACKTEST_CATALOG_PATH` and `PFO_BACKTEST_ARTIFACT_DIRECTORY`; both are mandatory together, non-empty and absolute. Platform data-root environment variables must also be absolute when set.
- Resolver rejects repository-contained paths and overlapping catalog/artifact directory trees, mirroring the store's independent path guard.
- Added cross-platform resolver tests for Windows, macOS, Linux, overrides, partial/relative/empty configuration, repository containment and nested paths.
- Resolver only returns configuration. It does not create directories, instantiate SQLite, start storage on dashboard boot, or integrate with household backups.
- Code commits: `1a08472e1366dca478318466f0167eddb206d21a` and `82079c038317799f86a881a74c69d8254f309d88`; relative LOCALAPPDATA/XDG_DATA_HOME validation is included in the verified final resolver head.
- Retention/licensing policy remains deliberately unresolved; no source artifact deletion or invented license terms.


## 2026-11-24 — IPM-08.3 local dashboard dataset workflow

- Added explicit `PFO_BACKTESTING_ENABLED=true` startup opt-in for the separate historical-data SQLite catalog; default dashboard startup remains disabled.
- `pnpm dashboard:serve` builds `@pfo/backtesting` and its workspace dependencies before server startup.
- Added local-origin-guarded dataset list, integrity and strict base64 CSV import endpoints. Import request body is bounded for the 64 MiB source limit plus JSON/base64 overhead.
- Added a dashboard dataset-management panel with local CSV file selection, explicit metadata JSON, import status, persisted dataset listing and integrity check. Metadata template placeholders are labelled as examples and not market evidence.
- Catalog display uses persisted observation count, source byte length, import timestamp and raw/normalized SHA-256 digests.
- Verification on final implementation head `265178639eb4d0d81a753da5ec883a743a273afe`: CI #2159 passed (lint, typecheck, package build, 105 test files / 982 tests, synthetic 10,000-observation storage benchmark and both Chromium smoke tests); Secret Scan #1955 passed; dashboard packaging/deploy workflow #1242 passed.
- No provider, live/historical network download, simulator, strategy execution, broker, order routing, backtest-run persistence or household-ledger mutation. PR #458 remains draft/open/unmerged.


## 2026-11-25 — IPM-08.4 managed backup and restore controls

- Added local dashboard endpoints and controls to create verified, non-overwriting historical dataset backups and list managed backup manifests.
- Default backup root is `backtesting-backups` beside the active artifact directory; optional `PFO_BACKTEST_BACKUP_DIRECTORY` override must be absolute. Storage enforces repository and active-store separation before creating the bundle.
- Added managed restore action that accepts only generated backup IDs (never browser filesystem paths), validates the backup through the existing manifest/catalog/artifact digest checks, and restores to fresh generated catalog/artifact paths.
- Restore is deliberately a verified candidate, not an automatic activation: existing active datasets are not overwritten. UI displays PowerShell/Bash environment commands to start a new dashboard session against the candidate.
- CI #2160 passed on `e550989da792fdd1179cb93098add8a575d7ef0e`: 105 test files / 984 tests, lint, typecheck, build, synthetic 10,000-observation storage benchmark and both Chromium smoke tests. Secret Scan #1956 passed; dashboard packaging/deploy #1243 passed.
- Benchmark on Node v22.23.5 Linux x64 (synthetic only): 10,000 observations; import 712.61 ms (14,033 observations/s), load 333.30 ms, integrity 333.27 ms, backup 395.64 ms. Single CI runner measurement, not SLA.
- No automatic retention/deletion, no active-store replacement, no market data provider, simulator, broker or household-ledger integration. PR #458 remains draft/open/unmerged.
