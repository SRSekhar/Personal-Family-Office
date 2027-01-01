## Current sprint — 30-Day Transformation Programme (2027-01-01, WP30-04)

**Read this section first. Everything below is dated history; where a
dated section below contradicts this head, this head governs.**

- Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); zero open PRs at programme discovery
  (2026-12-31), scoped to that check. In particular the
  2026-12-28 head below ("only Dependabot #620 open", main
  `71b6e30b`, development paused) is superseded: #620 was closed
  superseded by #634, Sprint 1–3 integration landed through
  #658/#666/#671, and the owner launched the 30-Day Transformation
  Programme on 2026-12-31.
- Programme shape: one integrated family-office platform; success
  measured by complete journeys, correctness and evidence, not PR
  volume. Implementation and PR opening proceed without waiting
  for the owner; PR completion/merging waits for the owner.
  Classify packages honestly (implemented+tested / awaiting
  validation / designed / blocked / awaiting owner); do not claim
  every advanced capability fits in 30 days.
- Evidence limits: #671's 4,590 tests are PR-body evidence
  (Windows and Linux CI), reported not re-run in this refresh;
  physical two-device drill not performed; AUD-001…AUD-086
  register unavailable within the searched scope in
  `acceptance/outputs/SPRINT3_ASSURANCE.md`. Current acceptance
  summary: `acceptance/outputs/REMAINING_GAPS.md`. OD-05/OD-06
  ruled A/A and applied (#660).
- Owner gates fail-closed: tax, paid AI, licensed market data,
  broker/live trading (prohibited), external accounts, RSS
  consent, production policy, transfers/irreversible actions.
  Shared-file hotspot ownership: `.ai/PROJECT_STATE.md`
  (2027-01-01 head).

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

## Mission 9 — Product completion board (2026-12-18, complete)

**Read this section first. Everything below it is dated history** (the
Mission 6 board and older are superseded).

Starting state was main `4c0dd1a2` (PR #526). Current main: `325cbabb`
(PR #540), zero open PRs at last live verification (2026-12-18). Workspace
schema v16 (33 required + 5 optional collections). Full suite on main:
255 files / 2991 tests.

Mission 9 mandate: complete the product workflows end to end — import with
partial commit and restart-safe resume, reconciliation/correction loop,
corporate actions, family wealth, transaction lifecycle, reporting,
backup/restore, security — each verified as a user workflow, not merely as
models or components. Work proceeded as a sequential local stack (shared
dashboard files make parallel increments collide), each increment fully
verified locally under `TZ=Asia/Calcutta`, then merged in order
2026-12-13, each only on green CI on the exact head including
browser-journey step 28.

| # | Increment | Local commit | Suite (IST) | Status |
|---|-----------|--------------|-------------|--------|
| 1 | #526 restore defect fix + v16 validation | `37056bf1` | 250 / 2813 | Merged PR #527 |
| 2 | Import session endpoints + persistence | `ada2a5b4` | 251 / 2830 | Merged PR #528 |
| 3 | Dashboard Ledger import workspace | `f8e7ff5a` | 252 / 2843 | Merged PR #529 |
| 4 | Reconciliation/correction loop | `7166592b` | 252 / 2866 | Merged PR #530 |
| 5 | Corporate-actions hardening | `53cbe184` | 252 / 2885 | Merged PR #531 |
| 6 | Family wealth completion | `c2ecbc81` | 252 / 2897 | Merged PR #532 |
| 7 | S7 lifecycle + provenance + reporting | `56f9a038` | 253 / 2969 | Merged PR #533 |
| 8 | Backup/restore acceptance | `650bb600` | 254 / 2977 | Merged PR #534 |
| 9 | Security hardening + acceptance | `a154a8d6` | 255 / 2985 | Merged PR #535 |
| 10 | Documentation refresh | (this commit) | — | This PR |

Follow-ups merged after the stack: double-render sweep (#537, merge
`7d1dc2d1`) and dev-dependency bumps + license-pin update (#540, merge
`325cbabb`; FIRE collection-count tripwire now 36, license pins 7).
Next: owner rulings on pending decisions (BACKLOG top section).

Standing boundaries: synthetic data only; no live trading or money
movement; no unlicensed market data (NSE restricted); no invented
financial facts; fail closed; integer-paise INR; dashboard loopback-only;
AI advisory only; never weaken validation/auth/integrity checks.

---

## Historical boards (superseded; kept for the record)

## Mission 6 — Integration & Release board (2026-11-30, Agent 1)

Starting state (verified 2026-11-30 ~22:35 IST, re-checked by the coordinator):
main head `9ecb0d4ff56861b07d602de26c35dcaf0457d259` (merge of PR #495).
Full suite **153 files / 1762 tests passed** on that head. **0 open PRs.**
Local clone `~/workspace/pfo-os` is on `integration/cycle3-dashboard` at
`0668cb95` — do not disturb it. Integration worktree:
`~/workspace/pfo-os-m6-integration`, branch `mission/m6-integration`, off
main `9ecb0d4f`. Work locally only — commit locally, do NOT push or open PRs;
the Mission 6 coordinator integrates and merges.

Standing authorization: Mission 6 autonomous authorization — no routine
approvals; escalate only material financial assumptions, destructive
operations, paid infrastructure, live trading, or irreversible changes. No
live trades, no deletion of financial records, no destructive retention
policies, no public exposure of sensitive services. NSE daily OHLCV 1d scope;
no fabricated market data, no invented financial assumptions, no weakening
tests, no hiding failing checks, no unnecessary dependencies. Integer-paise
INR accounting, fail-closed. AI advisory only.

### Workstreams

| #   | Workstream                     | Agent / branch                     | PR                                 | Status                                                                 | Tests                                                                                                                                          | Dependencies / blockers                                                                                                                  |
| --- | ------------------------------ | ---------------------------------- | ---------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Integration & Release          | Agent 1 / `mission/m6-integration` | — (local only; coordinator merges) | In progress — workflow fixes + diagnosis doc + board committed locally | Final verification full suite in this worktree: **153 files / 1762 tests passed** (flake from the baseline run did not recur — see note below) | F4 workflow-push block; runs 140–145 diagnosis (below)                                                                                   |
| 2   | Database / Persistence         | `mission/m6-persistence`           | —                                  | Not yet reported                                                       | —                                                                                                                                              | Retention/licensing D1–D8 (Proposed, not approved) gates any store/save route, backup/restore bundling, restore activation               |
| 3   | Portfolio                      | `mission/m6-portfolio`             | —                                  | Not yet reported                                                       | —                                                                                                                                              | Needs ledger cash-split + market-data gate interfaces stable                                                                             |
| 4   | Ledger / Imports               | `mission/m6-ledger`                | —                                  | Not yet reported                                                       | —                                                                                                                                              | Findings-log surfacing is dashboard work, not ledger                                                                                     |
| 5   | Dashboard                      | `mission/m6-dashboard`             | —                                  | Not yet reported                                                       | —                                                                                                                                              | Auth decisions D-1, D-3–D-6 open (gate off by default); no non-loopback access                                                           |
| 6   | Market data / Research         | `mission/m6-marketdata`            | —                                  | Not yet reported                                                       | —                                                                                                                                              | Walk-forward stability threshold D1–D7 (Proposed, no numeric value); live AI provider/model/endpoint/cost open; NSE lot/tick values open |
| 7   | Analytics / FIRE / Backtesting | `mission/m6-analytics`             | —                                  | Not yet reported                                                       | —                                                                                                                                              | Depends on market-data gate + portfolio reports; fractional-share permission + short-sale rules open                                     |
| 8   | Security / Testing             | `mission/m6-security`              | —                                  | Not yet reported                                                       | —                                                                                                                                              | Regression-reviews all increments; fixes land as its own increment via the integration queue                                             |

### Integration order (dependency order; follow cycle 3–4 precedent)

Persistence → market-data → ledger → portfolio → analytics → dashboard →
security regression review → integration/docs close-out. Security fixes that
block another workstream merge first when identified. If a merge approval
times out on an increment, leave that PR open and CI-green and move on to
the next increment rather than stalling (cycle-4 coordinator fallback).
Each increment rebases onto the then-current main before its final
verification; the final verification (full suite + CI) is always on the
exact PR head that gets merged.

### File ownership / conflict-avoidance rules

- **Integration only:** `.ai/CURRENT_SPRINT.md`, `.ai/HANDOFF.md`,
  `.ai/PROJECT_STATE.md`, `.ai/BACKLOG.md`, `CHANGELOG.md`,
  `.github/workflows/**`, `docs/operations/**`. Workstream agents do NOT
  edit these — they report completion evidence to the coordinator, and
  integration writes the docs. (This is the cycle-5 lesson: a push that
  carried another increment's BACKLOG/CHANGELOG sections caused doc
  collisions; each agent's docs live in its own report, not in shared files.)
- **Persistence:** `packages/backtesting/src/` versioned stores, storage,
  generation-manifest, `resolveBacktest*Paths`; retention/restore design docs.
- **Market data:** `packages/market-data/**`;
  `packages/backtesting/src/` validation, instrument-master, quality gate,
  dataset-content-digest, walk-forward ranking.
- **Ledger:** `packages/models/src/investments/**`,
  `packages/reports/src/` reconciliation/findings-log.
- **Portfolio:** `packages/backtesting/src/` consolidated-holdings,
  paper-portfolio snapshot/reports; dashboard portfolio-overview,
  consolidated-holdings, paper-portfolio views.
- **Analytics:** `packages/analytics/**`, `packages/calculators/**`,
  `packages/backtesting/src/` simulation, decision-time projection,
  walk-forward evaluation.
- **Dashboard:** `apps/dashboard/**`, `scripts/dashboard/**` (route modules
  and views). `scripts/dashboard/serve.mjs` wiring conflicts go to
  integration — dashboard agents keep route changes in their own module
  files and flag the `serve.mjs` touch.
- **Security:** review-only across all areas; a confirmed finding is fixed
  in the security increment (or handed to the owning agent with a repro),
  never by silently editing another agent's branch.
- **No new dependencies** without coordinator approval.
  `package.json` / `pnpm-lock.yaml` changes go through integration.
- **No agent edits another agent's files.** Cross-scope needs are documented
  as dependencies in the report, not fixed by reaching across the boundary.

### CI / merge discipline

- Every merge is based on the **exact tested commit**: full local suite +
  CI green (CI, Secret Scan, Deploy where triggered) on the exact PR head
  before merge; record the CI run IDs in the board. A rebase invalidates
  the verification — re-run on the new head.
- Merge commits (GitHub Flow, as in cycles 1–5), never squash, so the
  delivered head is traceable. No merge on a stale head; no merge with
  failing or skipped required checks.
- **Branch protection: NOT verified and NOT claimed configured.** A check
  from this environment on 2026-11-30 returned 401 "Requires
  authentication" from the branch-protection API endpoint — it cannot be
  read unauthenticated, and the GitHub MCP exposes no branch-protection
  tool. Desired configuration for the owner/coordinator to apply with
  authenticated access: protect `main` — require a pull request before
  merging; require status checks `CI`, `Secret Scan`, `Deploy PFO OS
Dashboard` to pass; require branches to be up to date before merging; do
  not allow direct pushes or force-pushes to `main`; do not allow deletions.
  Until that is confirmed in place, the discipline above (exact-head
  verification + coordinator-only merges) is the enforced control.
- Local test mechanics: rebuild `dist` first with
  `tsc -b packages/backtesting packages/calculators packages/models packages/reports`
  (no root `tsconfig.json` — do not run bare `tsc -b`; `pnpm build`
  intermittently fails in this sandbox), then run
  `./node_modules/.bin/vitest run` (symlink `node_modules` from
  `~/workspace/pfo-os/node_modules` if needed; keep the symlink out of
  commits). `pnpm` may not be on PATH in this sandbox.

### Hourly parallel-agents runs 140–145 — diagnosed, partially fixed

- **All 145 runs of `parallel-agents.yml` have failed (0 successes) since
  run #1 (2026-10-25); runs 140–144 are not a new regression.** Step-level
  API evidence (run #144, id `46346931532`): preflight `success` (~2 s),
  checkout `success`, all three agent jobs `failure` at "Run isolated
  engineering agent" after ~90–151 s; no `agent/pfo-hourly-*` branch ever
  created. The scheduler is healthy (its runs complete `success`).
- Actor/permission/OIDC/env gates in `claude-code-action` v1.0.290 were
  each verified against the action's source and **pass** for this setup
  (`allowed_bots` normalizes `[bot]`; write check is skipped for
  `workflow_dispatch`; provided `github_token` skips OIDC; mixed
  credentials are not rejected). Remaining cause class: Claude Code CLI
  startup/auth — expired/revoked `CLAUDE_CODE_OAUTH_TOKEN`, invalid
  `HCNSEC_API_KEY`, unreachable gateway, or retired model `kimi-k3`.
  The exact error is only in the job logs, which require admin rights
  (verified 403 "Must have admin rights to Repository") — **owner must
  read the agent-step log in the GitHub UI** for run #145
  (id `46377221060`) or the next run.
- Full evidence + owner actions:
  `docs/operations/parallel-agents-run-failure-diagnosis.md`.
- **In-repo fixes on `mission/m6-integration` (local commit, NOT pushed —
  workflow files need the owner-side push route, F4):** (1) Node.js 22 +
  pnpm 11.25.0 setup steps (same SHAs/versions as `ci.yml`) added to the
  agent jobs in `parallel-agents.yml` and `autonomous-development.yml` —
  the runners never had pnpm, so every agent `pnpm` command would fail
  even after auth is fixed; (2) a diagnostic-only gateway probe in the
  `parallel-agents.yml` preflight (hcnsec mode only; records HTTP status +
  model-listed flag, never fails the job, never prints secrets).

### Other open blockers (carried from the 24h mission)

- F4 workflow-action pinning: Muse GitHub App lacks `workflows` permission
  (403); needs App permission grant or a repo-automation-token trial push.
  Applies to the workflow fixes above as well.
- Retention/licensing D1–D8 + restore activation: Proposed, not approved.
- Authenticated-dashboard D-1, D-3–D-6 open (D-2 implemented; gate off by
  default). Walk-forward stability threshold D1–D7: Proposed, no numeric
  value. Live AI provider/model/endpoint/cost: open. NSE lot/tick values,
  fractional-share permission, short-sale borrow/margin rules: open.

### Full-suite flake observed in this worktree (2026-11-30, not a fix)

- Baseline full run on `9ecb0d4f` (after `tsc -b` + prepare-calculators):
  **1 failed / 1761 passed, 153 files** — the failure was
  `apps/dashboard/tests/backtesting-run-report.test.js`, test "validates,
  renders and exports a real simulator run with its exact figures". The
  test is deterministic pure computation (no server, timers, or wall
  clock), takes ~4 s alone (near Vitest's 5 s default test timeout), and
  passes 7/7 in isolation — consistent with a load flake under the
  153-worker parallel run (315 s on a 1.5-CPU sandbox). Not reproduced,
  no test changed, no timeout loosened on a hypothesis; **final
  verification re-run after the changes: 153 files / 1762 tests passed —
  the flake did not recur**, consistent with a one-off load flake.

## Cycle 5 closeout (2026-11-30)

- PRs #489–#494 merged into main (`353638cf`); full suite 153 files / 1762 tests passed (re-verified locally on the exact main head). Open PRs: 0. Mission starting main was `0ef67113`; cycle-5 starting main was `adeaffbc` (merge of #488).
- #489 (auth: browser session + login form D-2; head `a1b4d78b`, merge `267a0004`): in-memory sessions, HttpOnly SameSite=Strict cookie, token itself is the credential; D-1 still an open owner decision, gate off by default. CI on head: CI 46443971252 (#2232), Secret Scan 46443971280, Deploy 46443971357, all success.
- #490 (versioned-store disk persistence; head `f383f580`, merge `805905a6`): SQLite catalog + content-addressed artifacts, same lineage guarantees, no delete/prune/expire API. CI on head: CI 46453756113 (#2234), Secret Scan 46453756072, both success (no Deploy run triggered for this backtesting-only head).
- #491 (findings log in backup bundle v2; head `dfe681fa`, merge `4b25823d`): findings-log.json beside the catalog, digest-listed manifest entry, fail-closed restore, v1 bundles still restore. CI on head: CI 46456814216 (#2236), Secret Scan 46456814354, both success.
- #492 (security fixes C5-1–C5-4; head `6cc696ce`, merge `621ca5b8`): NUL-key collisions (real-ledger + dashboard report), advisory cyclic-input TypeError, versioned-store cycle stack overflow. CI verified via the authenticated connector (mergeable_state clean at merge time); the unauthenticated public API was rate-limited, so run IDs were not retrieved. FIRE-planner smoke: no recurrence, script untouched.
- #493 (per-real-account cash splitting + paper-portfolio snapshot round-trip; head `d6731670`, merge `6a264e11`): evidence-only cash split, fail-closed cross-checks; snapshot serialize/parse only, store/save route design-only pending retention-policy approval. CI on head: CI 46460950922 (#2240), Secret Scan 46460950303, Deploy 46460950175, all success.
- #494 (dataset content-digest gate verification + walk-forward ranking groundwork; head `f154b386`, merge `353638cf`): digest scheme already existed (importer's normalizedDatasetDigest), now shared and gate-verified; stability-threshold proposal Proposed, NOT approved (D1–D7 open, no numeric value proposed); ranking descriptive only. CI on head: CI 46463210698 (#2242), Secret Scan 46463210676, both success.
- Integration notes: the auth push initially read the full-stack working tree, so merge `267a0004` also carried the cycle-5 BACKLOG/CHANGELOG sections for all six increments (docs only — source files were auth-only; verified by tree diff). Later increments were rebased keeping main's docs versions, so no section was duplicated. The ledger refactor of the real-ledger aggregation into `buildRealHoldings()` was merged with the C5-1 JSON-array key (no NUL-joined keys remain). `pnpm build` intermittently fails in this sandbox (runDepsStatusCheck error) leaving a stale `dist/` — explicit `tsc -b` on the packages is the reliable rebuild. The unauthenticated public API rate-limits at 60/hour on shared egress IPs; verify via the authenticated connector when it does.
- Next highest-priority work (owner decisions first): authenticated-dashboard D-1 (accept the gate?) and D-2 follow-ups, D-3–D-6; retention/licensing policy D1–D8 (gates paper-portfolio persistence store, run backup/restore bundling, restore activation); walk-forward stability-threshold decisions D1–D7; F4 workflow-action pinning once the App gains `workflows` permission; dashboard route/CLI for the versioned store; live AI provider decisions; FIRE smoke flakiness watch.

## Cycles 3–4 closeout (2026-11-30)

- PRs #476–#487 merged into main (`5d320735`); full suite 148 files / 1656 tests passed. Open PRs: 0. Next cycle: pick the next highest-value backlog items (authenticated-dashboard decisions D-1–D-6, versioned-store disk persistence, findings log in backup/restore, F4 once App permission is granted, FIRE smoke flakiness if it repeats).

## Cycle 2 closeout (2026-11-30)

- PRs #469–#474 merged into main (`d6727d5f`); full suite 133 files / 1424 tests passed; main CI green (CI 46366115145, Secret Scan 46366115170). Open PRs: 0. Next cycle: pick the next highest-value backlog items (authenticated dashboard routes, stored/versioned universe+calendar workflow, combined data-quality gate, walk-forward opt-in forwarding, F4 workflow pinning once App permission is granted, FIRE smoke flakiness if it repeats).

## PR #458 merged — 10-hour-session increment delivered (2026-11-30)

- The integrated 10-hour-session increment (workstreams F + A + C + G + H + I + J; 45 files; full suite 116 files / 1175 tests passed) was pushed 2026-11-30 as delivered head `c59e6e5ce3f2ed1ec5a3380bdec3af7ae1c4f884`. PR #458 is now **closed/merged** (merged 2026-11-30T03:03:47Z, merge commit `07f7c5d95ca5ac408622d28c852f91579c2eb08e`); the "PR #458 remains draft/open/unmerged" and "do not merge" notes in the 2026-11-29 sections below are superseded. CI verified green on the delivered head via the public GitHub API: CI run 46337658623, Secret Scan run 46337658636, Deploy PFO OS Dashboard run 46337658619, all completed/success 2026-11-30. PR #464 is also **closed/merged** (merged 2026-11-30T03:03:54Z, merge commit `0ef671131bbf4c567c8fa647b0da658a9ee29e61`); `main` head is now `0ef67113`. The retention/licensing and restore-activation proposals remain PROPOSED, not approved.

## Simulator dashboard integration (Workstream F) (2026-11-29)

- `POST /api/v1/backtesting/runs` and a Simulation runs dashboard view (`#backtesting-runs`) behind the existing `PFO_BACKTESTING_ENABLED=true` opt-in and the loopback-only API check. A run takes an explicit run configuration (without `strategy`), explicit universe/calendar JSON, dataset references by `{ id, version }` to already-imported immutable datasets, decision times, explicit per-decision order intents and explicit execution assumptions, and returns the `runSimulation()` result (engine `simulation-v2-next-bar-open`): per-decision audit trail, fills, costs, portfolio value, total return/drawdown/XIRR with unavailable reasons, limitations/disclosures and the survivorship statement. No file input or filesystem path is accepted on the run route; the server derives the `explicit-orders` strategy descriptor digests (SHA-256 of the canonical orders JSON) so the recorded digests describe exactly what ran, and a caller-supplied `strategy` is rejected. Run results are not persisted. No auth/session system is introduced and no fake login is added — the dashboard stays loopback-only and must not be exposed on LAN/public. 15 new tests (11 request-boundary, 4 HTTP integration). Local verification: full suite 108 files / 1057 tests passed (baseline 107 / 1042), build, typecheck and full ESLint passed; a live smoke check of the real server wiring returned 201 with engine `simulation-v2-next-bar-open`, final 990,000 paise, total return −1%. CI was not run from this environment. PR #458 is now ready for review (draft: false, head `ac5f4cf5`); do not merge — the user makes the final merge decision.
## Workstream G — Retention/licensing policy proposal + crash-safe restore activation design (2026-11-29, PROPOSED, not approved)

- Retention/licensing policy proposal (`docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`, status Proposed): license categories, indefinite-by-default retention per artifact type (keep-all managed backups recommended), provenance, backup retention, storage growth with review thresholds that trigger review never deletion, and the only permitted manual deletion process (explicit, per-item, owner-confirmed, auditable, never automatic). 8 open owner decisions (D1–D8). No deletion, expiry, pruning or rotation code.
- Crash-safe restore activation design (`docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md`, status Proposed): UUID generation identifiers, `PFO-BACKTEST-GENERATION` v1 manifest, atomic switching via a pointer file + atomic rename + fsync, activation sequence/preconditions, recovery after interruption at every step, rollback as re-activation, single-writer lock, backup/generation visibility. 8 open owner decisions (D1–D8). No pointer, lock, endpoint or active-store switching code.
- Fail-safe code only: pure generation-manifest validation helper (`packages/backtesting/src/generation-manifest.ts`, no I/O, no switching function) with 13 new tests, and a no-automatic-deletion test (3 tests) pinning the absence of any delete/prune/expire/purge API and proving `checkIntegrity()` reports orphans without deleting them.
- Local verification (Node v24.22.1 / pnpm 11.25.0): full suite 109 files / 1058 tests passed (+2 files, +16 tests), backtesting 9 files / 126 tests, build/typecheck passed, ESLint clean repo-wide. Chromium browser smoke not run locally; `pnpm audit` blocked by sandbox registry policy; CI not run from this environment (coordinator integrates and pushes). PR #458 remains draft/open/unmerged.
- Still open: owner decisions on both proposals (D1 of each gates any implementation), corporate-action evidence/enforcement, lot/tick/short/fractional policies, benchmark/risk-adjusted metrics, walk-forward evaluation, run-result persistence, dashboard integration. PR #458 remains draft/open/unmerged.

## Next-bar-open execution engine (TIME-006/EXEC-001) (2026-11-29)

- Deterministic `runSimulation()` in `@pfo/backtesting` rewritten as engine `simulation-v2-next-bar-open`, superseding the v1 same-bar-close slice (no same-bar-close execution remains in the code). Fills execute at the open of the next eligible trading session after the decision, per the configured calendar — never on the signal bar. Decisions use only `buildDecisionTimeViews()`; the fill bar is resolved under the documented fill-bar visibility rule (calendar session opening strictly after the decision, `recordedAt` within the run cutoff, `availableAt` present, only the `open` used for the fill price; versions resolve from the run knowledge state, disclosed; volume cap is a retrospective check against the fill bar's realised volume). Membership is checked at the decision time and again at the fill session open. Fills settle chronologically — pending until their session opens, invisible to later decisions made before the fill — and fills still pending after the last decision settle before metrics. Missing/ambiguous fill bars and absent next sessions reject explicitly with reasons; every execution record retains signal time, execution time, fill bar, fill price and rejection reasons. Costs/slippage apply to the actual open fill price. Corporate actions still not supported (no event evidence; total-return-adjusted prices rejected).
- New tests: 9 in `packages/backtesting/tests/simulation.test.ts` (27 total, synthetic fixtures only), all passing; no existing test weakened — the 18 v1 tests were rewritten for next-bar-open semantics. EXEC-001 fixture passes exactly (test 19: final INR 981, −1.9%). Two lint findings in the new code (array-type style, `prefer-const`) fixed, lint clean.
- Local verification (Node v24.22.1 / pnpm 11.25.0): full suite 107 files / 1042 tests passed (+9), backtesting 7 files / 110 tests, build/typecheck/ESLint passed. Chromium browser smoke not run locally (Chromium download failed in sandbox); `pnpm audit` blocked by sandbox registry policy. CI verified green on the pushed head `7858735abb8c7ea9ed0ae31622ec876b70e1c1a7` via the public GitHub API: CI run 46271406109 (run 2175, success), Secret Scan run 46271406019 (run 1971, success), Deploy PFO OS Dashboard run 46271406032 (run 1258, success), all created 2026-11-29T14:11:01Z.
- Still open: corporate-action evidence/enforcement, lot/tick/short/fractional policies, benchmark/risk-adjusted metrics, walk-forward evaluation, run-result persistence, dashboard integration, retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation. PR #458 remains draft/open/unmerged.

## Historical simulation engine (TIME-005/TIME-006) (2026-11-29)

- Deterministic `runSimulation()` in `@pfo/backtesting` (`packages/backtesting/src/simulation.ts`, engine `simulation-v1-visible-bar-close`), exported from the package; its only information source is `buildDecisionTimeViews()` — the strategy sees one projected view per decision time plus a portfolio snapshot, never unprojected data.
- Same-bar-close execution at the latest visible session bar's close — a deliberate, documented deviation from the ADR §2.5 next-bar-open proposal; TIME-006/EXEC-001 are NOT satisfied by this slice and a next-bar-open engine remains open. Partial fills with explicit shortfalls, volume-participation caps, integer-paise INR cash accounting, explicit costs/slippage (missing fields reject the run), max drawdown and XIRR reused from `@pfo/calculators` with unavailable-reason reporting, corporate actions not supported (no event evidence in the contracts; total-return-adjusted prices rejected).
- New tests: 18 in `packages/backtesting/tests/simulation.test.ts` (synthetic fixtures only), all passing; no existing test weakened. One lint fix was needed after implementation (unsafe `any` from indexed access, a tautological side check after casting, and dead initial assignments in the fill path) — fixed, lint clean.
- Local verification (Node v24.22.1 / pnpm 11.25.0): full suite 107 files / 1033 tests passed (+1 file, +18), backtesting 7 files / 101 tests, build/typecheck/ESLint passed. Chromium browser smoke not run locally (Chromium download failed in sandbox); `pnpm audit` blocked by sandbox registry policy. CI on this head not yet run.
- Still open: corporate-action evidence/enforcement, lot/tick/short/fractional policies, benchmark/risk-adjusted metrics, walk-forward evaluation, run-result persistence, dashboard integration, retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation. (Next-bar-open execution TIME-006/EXEC-001 is now implemented — see the section above; the v1 same-bar-close slice is superseded.) PR #458 remains draft/open/unmerged.

## Decision-time projection (TIME-007/UNI-007) (2026-11-29)

- Pure, deterministic projection layer in `@pfo/backtesting` (`projectDecisionView`, `projectDecisionTimeline`, `buildDecisionTimeViews`): a decision at T sees only bars completed with `availableAt <= T` and `recordedAt` within the run cutoff, and only membership effective and knowable at T; corrections resolve to the latest visible version without rewriting history; missing `availableAt` and ambiguous corrections fail closed with disclosure; every view carries an explicit survivorship-bias statement.
- Architectural decision: `recordedAt` is not required to precede the decision time (it is PFO import time, not market availability); the stricter alternative was considered and rejected — see the module header and ADR §2.5.
- New tests: 17 in `packages/backtesting/tests/decision-time-projection.test.ts` (12 mandated cases + ambiguous correction + 4 run-entry-point integration tests), all passing; no existing test weakened.
- Local verification (Node v24.22.1 / pnpm 11.25.0): full suite 106 files / 1015 tests passed (+1 file, +17), backtesting 6 files / 83 tests, build/typecheck/ESLint passed. Chromium browser smoke not run locally (Chromium download failed in sandbox); `pnpm audit` blocked by sandbox registry policy. CI verified green on the pushed head `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb` via the public GitHub API: CI run 46262299865 (run 2172, success), Secret Scan run 46262299837 (run 1968, success), Deploy PFO OS Dashboard run 46262299867 (run 1255, success). The simulator (TIME-005/TIME-006) is now implemented on top of this projection; see the section above.
- Still open: retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation, simulator (TIME-005/TIME-006). PR #458 remains draft/open/unmerged.

## Dashboard build/test/preview reliability (2026-11-29)

- Reproduced all reported failures from a fresh-checkout state (deleted `dist/` and `apps/dashboard/*-runtime/`): 46 test files failed (59 passed; 1 failed test / 635 passed) with `Failed to resolve entry for package "@pfo/core"/"@pfo/models"` and ENOENT on `analytics-runtime/DiversificationAnalysis.js`; the preview server returned 404 for every `*-runtime/*.js` path.
- Root causes: tests resolved `@pfo/*` through `dist/` (build output) instead of source, nothing guaranteed the build/generation preconditions before `pnpm test` or the preview server, and the root `build`/`typecheck` scripts used single-quoted `pnpm --filter` globs that Windows `cmd.exe` passes literally (`No projects matched the filters`). No separate Windows/Linux path-normalization defect was found; all inspected path handling uses platform-native `node:path` APIs.
- Fixed by: a shared `vitest.workspace-alias.ts` resolving `@pfo/*` to TypeScript source in every test project (new configs for analytics, calculators, reports, CLI); `pnpm test`/`test:watch`/`test:coverage` now chain `pnpm build` and the runtime preparation step first; double-quoted workspace filters; an actionable missing-`dist` error in `prepare-calculators.mjs`; a preview-server startup warning plus regeneration hint in missing-runtime 404s; generated runtime dirs gitignored.
- New serve tests: missing-runtime 404 hint, symlinked-root 200, missing-module listing, startup warning. Local verification only (Node v24.22.1 / pnpm 11.25.0): from a clean state, full test suite 105 files / 998 tests passed (+4 new), typecheck and ESLint passed; all probed preview endpoints return 200. CI verified via the public GitHub API on head `69419bc2`: CI run 46244101499 (run 2171, success), Secret Scan run 46244101491 (run 1967, success), Deploy PFO OS Dashboard run 46244101496 (run 1254, success).
- Still open: retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation, simulator assumptions, and the bitemporal decision-time projection (TIME-007/UNI-007). PR #458 remains draft/open/unmerged.

## IPM-08 hardening — security hardening of backtesting storage + dashboard restore (2026-11-29)

- Catalog SQLite files and their `-wal`/`-shm`/`-journal` sidecars are restricted to owner-only `0600` (non-Windows) on store open, backup staging and restore staging/publication, mirroring the household workspace database.
- Catalog, artifact, backup-destination and restore-bundle paths are canonicalized with `realpath` before repository-containment checks; symlinked paths resolving inside the repository are rejected.
- Repository exclusion is anchored to the repository root located by walking up from the backtesting module for a `pnpm-workspace.yaml` ancestor (falling back to `process.cwd()`), not to the caller's working directory; an explicit `repositoryRoot` override is threaded through `BacktestDatasetWorkspace.open()`/`restoreBackup()` and `resolveBacktestStoragePaths()`.
- `POST /api/v1/backtesting/restore` requires `Content-Type: application/json` (415 otherwise), matching `/import`; `/backup` takes no body, so no check applies there.
- Named "IPM-08 hardening", not "IPM-08.6" — that number already denotes paper reporting in the original IPM-08 plan (see the sub-numbering note in `.ai/BACKLOG.md`).
- Local verification only (Node v24.22.1 / pnpm 11.25.0): full test suite 105 files / 994 tests passed, backtesting typecheck passed, ESLint clean on changed files. CI was not run from this environment; do not claim CI passed.
- Still open: retention/licensing/pruning policy (product decision required before any deletion), crash-safe restore activation, simulator assumptions. PR #458 remains draft/open/unmerged.

## IPM-08.5 — browser acceptance for managed backup and restore (complete and verified, 2026-11-27)

- Added `scripts/dashboard/backtesting-backup-browser-smoke.mjs` using Playwright/Chromium and an injected synthetic workspace: opens the real dashboard page, verifies the dataset and empty managed-backup list, creates a managed backup through the UI, verifies the backup card, invokes restore, checks the verified-candidate message and both restart command blocks, and confirms the active dataset list remains unchanged.
- Verifies a cross-origin restore request is rejected without invoking the restore operation.
- CI now runs this smoke after the FIRE planner and investment statement reconciliation browser tests.
- Verified implementation head `0b0f4144bd77e833e8fd61c0b03cd4769bbf4ee3`; CI #2168 passed (lint, typecheck, package build, 105 test files / 984 tests, synthetic storage benchmark, bootstrap safety, all three Chromium browser smoke tests), Secret Scan #1964 passed, dashboard packaging #1251 passed.
- Restore remains a candidate and never switches the active catalog. No automated deletion, retention pruning, provider, simulator, broker or household-ledger mutation.

## Sprint 20 — IPM-08.3 explicit local dataset-management workflow (complete and verified, 2026-11-24)

- Added `BacktestDatasetWorkspace` as a single explicit host-facing library API for opening the dedicated local catalog, importing exact UTF-8 CSV bytes with explicit metadata, listing immutable versions, verified loading, integrity checks, standalone backup and non-overwriting restore.
- Import snapshots the input bytes and enforces the existing 64 MiB ceiling before decode/parse; malformed UTF-8 and non-NSE data fail closed.
- Added tests for workflow initialization/import/list/load/integrity, malformed UTF-8, BSE rejection, backup/restore round-trip, no-overwrite and path separation.
- This does not add dashboard auto-initialization, HTTP routes, browser file-picker, arbitrary filesystem path exposure, providers, real market data or simulator execution.
- CI #2153 and Secret Scan #1949 passed on exact implementation head `097d3e7ef43a1ee091011429c43b6adbd2afb56e`. Lint, typecheck, package build, 105 test files / 979 tests, synthetic benchmark and both Chromium browser smoke tests passed.

## Sprint 19 — IPM-08.2 host storage path resolution (complete and verified, 2026-11-22)

- Added `resolveBacktestStoragePaths()` with OS-aware defaults for Windows, macOS and Linux/Unix.
- Added paired explicit environment overrides; rejects incomplete, empty, relative, repository-contained and overlapping paths.
- Added cross-platform unit tests and package README guidance. Resolver does not initialize storage or change dashboard startup/household backup.
- Latest resolver code includes explicit rejection of relative LOCALAPPDATA/XDG_DATA_HOME values. CI #2145 and Secret Scan #1940 passed on exact code head `30f302edcb9db5489657ffcbda776f8d3527d56e`; lint, typecheck, build, all 974 tests, synthetic benchmark and both Chromium smoke tests passed.
- Retention/licensing policy remains open; no purge or auto-delete behavior.

# Current Sprint

## Sprint 18 — IPM-08.2 storage recovery, resource boundaries and benchmark (verified 2026-11-22)

**Implementation delivered:**
1. **Interruption/recovery:** deterministic fault points cover import after artifact publication and before SQLite commit, backup before publication, and restore after artifact-tree publication but before catalog publication. Tests reopen the catalog after an interrupted import and verify that no dataset rows leak into the catalog, the immutable source remains discoverable as an orphan, backup staging is cleaned, and incomplete restore publication is rolled back. These are injected software fault simulations, not physical power-loss testing.
2. **Resource limits:** import rejects CSVs over 64 MiB and datasets over 1,000,000 observations before parsing/validation work. Backup/restore enforce 16 MiB manifests, 512 MiB catalogs, 100,000 artifacts/versions, 64 MiB per source artifact and 2 GiB aggregate artifact bytes. Limits fail closed; data is never truncated.
3. **Benchmark harness:** synthetic 10,000-row default benchmark measures import throughput, reload, integrity verification and backup; row count is configurable up to 100,000. CI runs the benchmark on each PR. Results are environment-specific and not a production throughput guarantee.
4. **CI correction:** fixed Node globals in ESLint configuration and normalized a type-only import in storage tests. These changes removed the CI failures encountered during the first benchmark-enabled run.

**Verified implementation head:** `38f9b6c934ad11a764c810b7671e650b873c03b5`.
- CI #2134: **passed** — lint, typecheck, package build, automated tests, benchmark and both Chromium browser smoke tests.
- Secret Scan #1929: **passed**.

**Observed synthetic benchmark sample from CI #2134** (Node v22.23.5, Linux x64): 10,000 observations; source CSV 1,340,007 bytes; import 739.51 ms (13,522 observations/s); reload 324.32 ms; integrity check 338.26 ms (ok); backup 383.59 ms / 1,340,007 bytes. This is one CI-runner sample only, not an SLA or representative market-data performance claim.

**Remaining:** retention/licensing policy and host application catalog/artifact path configuration. No automatic deletion of source evidence. Keep the dataset catalog and immutable artifacts separate from the household workspace database and backup snapshot. PR #458 remains draft/open/unmerged.

**Scope guardrails:** NSE daily OHLCV only. BSE and intraday deferred. No real market data, provider, simulation engine, broker, live orders or household-ledger mutation.

## Sprint 17 — IPM-08.2 historical dataset storage hardening (2026-11-22)

- Added SQLite-level append-only enforcement for source-artifact records, dataset-version records and normalized OHLCV observations. UPDATE and DELETE are rejected by database triggers even when a caller bypasses the TypeScript store API.
- Added regression coverage for all six mutation paths. The deliberate catalog-tampering test now drops only its observation-update guard to verify that load/integrity checks still detect offline corruption.
- Commit: `1dec6e58a070a02928fcbf1ec4534568423f700b`.
- Secret Scan #1920 passed. CI #2125 is still running on this exact code head; do not claim full validation until it completes.
- Still outstanding: crash-boundary injection/recovery tests, resource limits, measured performance, retention/licensing policy and application path/configuration. No simulator, provider, real market data or household-ledger mutation.


## Sprint 16 — Integration and consolidation (2026-11-15)

**Completed:** PRs #453–#457 have all been sequentially merged into `main` using merge commits, preserving the dependency history. Each PR was retargeted to `main` only after its predecessor merged, made ready for review, and merged only after its own CI and Secret Scan passed.

| PR | Delivered scope | Merge commit |
|---|---|---|
| #453 | Flow-adjusted drawdown | `676de0e57d02c4e69053fc2c156482c2c7cb254f` |
| #454 | Performance review and historical period comparison | `3657e018f1734550a8256852319275efb37d9ac8` |
| #455 | Transaction and holdings statement reconciliation | `26e2f3f7d611e4f4079748a93cea19c9e38aae5c` |
| #456 | Provider-neutral market-data boundary | `78783e948926791d8d4280ebaf080e00739ad61e` |
| #457 | Evidence-grounded research and AI review | `7db56531b353baa45983e88ed0ef54517740c414` |

PR #457's final migration-chain test improvement verifies every protected recovery artifact across v10→v11→v12→v13. CI #2013 and Secret Scan #1807 passed on its final head `ed0b6a6fbce2ee4acaae123968f769586d509858`.

**Integrated main state:** schema v13, 20 persisted workspace collections, and all five investment-management increments are now in main. The post-merge main CI #2018 is being run against merge commit `7db56531b353baa45983e88ed0ef54517740c414`; do not treat the integration as fully regression-verified until that run succeeds.

### Sprint 17 — IPM-08 backtesting architecture and acceptance contracts

Next deliverable: `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md` plus typed domain contracts and independent acceptance scenarios.

Scope:
1. Historical market-data evidence contract: instrument/exchange identity, OHLCV, currency, adjustment basis, source/licensing, publication/availability/retrieval/knowledge timestamps, and explicit point-in-time guarantees.
2. Strategy contract: entry/exit rules, sizing, rebalance, universe membership, cash handling, parameters and effective dates.
3. Execution assumptions: capital, trading calendar, order/fill timing, brokerage, taxes, slippage, liquidity, corporate actions, benchmark and currency.
4. Bias controls: look-ahead, survivorship, publication delay, revised fundamentals, future corporate-action knowledge, missing sessions and out-of-sample discipline.
5. Acceptance cases with hand-calculated portfolios and deterministic expected fills/returns.
6. No backtest engine or provider adapter until the contracts and acceptance cases are reviewed against existing market-data and portfolio domains.

Sprint 18 is normalized historical CSV import and validation. Sprint 19 is the deterministic engine. Sprint 20 is analytics. Sprint 21 is walk-forward/out-of-sample. Sprints 22–24 cover the separate paper-portfolio domain, simulated execution and reporting.

**Guardrails:** no fabricated history, no default data provider, no live broker orders, no mixing paper positions with real ledger holdings, and no AI-generated financial calculation. Existing deterministic calculators remain authoritative.

---



## Sprint 15 — IPM-07 Evidence-grounded research and AI review

Implementation is complete on `feature/ipm-evidence-research`, stacked on PR #456. Three milestones are delivered:

1. **IPM-07.1 — Research engine foundation:** new `@pfo/research` package with specialist ports for fundamentals, technicals, news/macro and portfolio risk; evidence provenance and content-digest contracts; explicit as-of/recorded-at timestamps; model/provider/adapter/prompt version tracking; strict claim citation validation.
2. **IPM-07.2 — Bull/bear challenge:** independent bullish and bearish model-port calls over the same findings/evidence; strict structured-output validation; known-claim reference checks; structured prompt envelopes that identify evidence excerpts as untrusted data; stale and non-point-in-time warnings; no unsupported factual claims can complete a run.
3. **IPM-07.3 — Reproducible persistence:** explicit-path local JSON repository with atomic replacement, restrictive permissions, schema/size validation; idempotency-key protection; incremental specialist result persistence and retry/resume; reports retain source references/digests and provider/model/prompt versions.

No LLM vendor, SDK, endpoint, API key, network request, scheduled invocation, dashboard UI, remote data transmission or ledger/valuation/order mutation. Hosts explicitly inject adapters and invoke the engine. The local repository is not encrypted; private path, backup and retention remain host responsibilities.

ADR: `docs/architecture/ADR-IPM-07-EVIDENCE-GROUNDED-RESEARCH.md`. **Validation passed on implementation head `88338ede3d0d64b8454c3fe979e76bd584020fa7` (2026-11-15):** CI #2011 (100 test files / 922 tests, lint, typecheck, build, repository safety and both Chromium browser smoke workflows) and Secret Scan #1805 passed. PR #457 was merged into main in merge commit `7db56531b353baa45983e88ed0ef54517740c414` after CI #2013 and Secret Scan #1807 passed.

Provider-specific specialists/model adapters and user-facing research UI are intentionally not enabled: no LLM vendor, data-source licensing or provider API contract has been approved. This is a verified orchestration/persistence foundation, not a live market-research feed.



## Sprint 14 — IPM-06 market-data provider boundary

Three increments implemented on `feature/ipm-market-data-boundary`, stacked on PR #455:

1. **IPM-06.1 — Normalized contracts:** independent identity, quote, historical-bar, fundamentals and corporate-action data contracts; source/license/attribution, market timezone, delay, freshness, coverage, adjustment basis and explicit point-in-time metadata.
2. **IPM-06.2 — Capability ports:** typed optional provider ports and conformance validation. Synthetic test fixtures only; no provider selected, no SDK or endpoint.
3. **IPM-06.3 — Safe execution:** explicit bounded timeout/retry/cache policy, transient-only retries, cancellation, bounded in-memory TTL cache and sanitized errors. No default provider and no startup/network calls.

ADR: `docs/architecture/ADR-INVESTMENT-MARKET-DATA-BOUNDARY.md`. Existing manual valuation entry and ledger/FIFO calculations are unchanged. Provider-specific implementation remains gated on exact official API docs, authentication, terms, license and point-in-time guarantees.

**Verified on final code head 6b136b4e4e27f92209a2005df6c143ae29e6048d (2026-11-15):** CI #2006 passed (98 test files / 912 tests, lint, typecheck, build, repository safety checks and both Chromium browser smoke workflows); Secret Scan #1800 passed. All three IPM-06 boundary milestones are complete. PR #456 was merged into main in merge commit `78783e948926791d8d4280ebaf080e00739ad61e` after CI and Secret Scan passed. No schema migration or persisted market-data collection is included.


## Sprint 13 — Broker statement reconciliation (Option B)

Implementation is on `feature/ipm-statement-reconciliation`, stacked on PR #454. Three increments are included:

1. **IPM-05.1 — Evidence contract:** immutable, account/currency-scoped transaction and holdings statement documents with source provenance, canonical UTC effective/recorded timestamps, stable source-row IDs and strict row validation. ADR: `docs/architecture/IPM-05-STATEMENT-RECONCILIATION.md`.
2. **IPM-05.2 — Reconciliation engine:** exact external-reference matching; conservative exact-date fallback; explicit matched, mismatch, ambiguous, duplicate and unmatched outcomes; holdings quantities compared with the existing FIFO projection. No ledger mutation or invented values.
3. **IPM-05.3 — Private workflow and persistence:** normalized JSON evidence import, private reconciliation table and formula-safe CSV export; JSON backup schema v13; SQLite schema v13 / 20 collections; transactional v12→v13 migration with protected pre-v13 recovery artifact.

**Verified on final code head dc9a66c30296a9e0e001f5b295f95482fa163d17 (2026-11-15):** CI #2000 passed (95 test files / 900 tests, lint, typecheck, build, repository safety and both Chromium browser smoke workflows); Secret Scan #1794 passed; dashboard packaging #1236 passed. All three Sprint 13 milestones are complete. PR #455 was merged into main in merge commit `26e2f3f7d611e4f4079748a93cea19c9e38aae5c` after CI, Secret Scan and dashboard packaging passed.


## Current status — 2026-11-15

### Sprint 11 — Flow-adjusted portfolio drawdown: implementation complete on PR #453

- Option B time-weighted, external-flow-adjusted drawdown is implemented end-to-end on `feature/ipm-drawdown-contract-discovery`: pure calculator, bitemporal snapshot contract, ledger-derived completeness, authoritative external-flow classification, persisted explicit daily-close calendar, manual private capture/import, paired pre/post-flow authoring, series orchestration and private descriptive reporting.
- SQLite schema v12 contains 19 collections; transactional v10→v11→v12 migrations, protected recovery artifacts, JSON backup/restore and SQLite persistence are covered.
- Independent hand-calculated acceptance covers a same-time correction, multiple flows, scope-crossing transfer, fees, taxes, a fully closed position and a missing expected daily close.
- Private HTML and spreadsheet-safe CSV reports include scope, currency, methodology, analysis window, observed coverage, recorded-at cutoff, peak/trough/recovery, completeness evidence and unavailable reasons. Unavailable analyses emit no partial statistics.
- Browser smoke covers manual capture, paired flow boundaries, report downloads, demo/private isolation, JSON backup/restore and SQLite persistence.
- Code head `06b0c14bdef50f8550a92e67167a0e00bdd68b2c` passed CI #1889, Secret Scan #1683 and dashboard packaging #1125. Documentation-only follow-ups bring the PR head to `53f7979bbcd3b2ec0f8480c61ee0a352a7190250`; CI #1893 was queued at the last check, while Secret Scan #1687 and dashboard packaging #1129 passed.
- PR #453 was merged into main in merge commit `676de0e57d02c4e69053fc2c156482c2c7cb254f`; main subsequently advanced through schema v13.
- In-kind contributions/withdrawals and corporate actions remain unsupported pending a separate ledger-model decision. Liquidity remains separately gated.


### Sprint 12 increment — Private portfolio performance review: complete on PR #454

- Added standalone HTML and spreadsheet-safe CSV exports to the private portfolio positions/reconciliation view.
- Report reuses the existing FIFO projection and ledger-backed per-currency XIRR; no new performance formula or schema collection was introduced.
- Currency-separated report summaries include open cost basis, market value, realized/unrealized P&L, dividends, interest, recorded fees/taxes and net gain/loss, plus per-position valuation provenance and XIRR terminal-value details.
- Exports carry the exact selected as-of timestamp and recorded-at cutoff. Missing open-position valuations suppress market value, unrealized P&L and net-gain totals for the affected currency; closed positions show unrealized P&L as not applicable.
- HTML is standalone and script-free. CSV text fields are escaped and formula-injection protected. No cross-currency aggregation or FX conversion.
- Export controls are disabled in demo mode and cleared on workspace/data changes. Chromium smoke verifies HTML/CSV downloads and private/demo isolation.
- CI #1900 passed (lint, typecheck, package build, unit tests and Chromium browser smoke); Secret Scan #1694 passed; dashboard packaging #1136 passed on code head ec32db25dd22c822965727e8648b7092f87b7c5c.
- PR #454 is open, draft and stacked on PR #453. Neither PR is merged. Do not merge without explicit owner approval.

### Sprint 12 — IPM-04 historical performance comparison: complete

- Completed the discovery inventory across the investment ledger, FIFO projection, cash reconciliation, XIRR, drawdown series and private reports. Existing supported metrics are reused; no duplicate XIRR or drawdown formula was added.
- Added a pure comparison adapter that accepts independently available drawdown-series analyses, enforces identical scope/account/currency/methodology/recorded-at cutoff, validates persisted calendar provenance and observation ordering, preserves unavailable periods without partial metrics, sorts periods and flags overlaps.
- Added a private-only historical comparison workspace. Users enter explicit period labels and exact UTC start/end timestamps; each period independently selects its matching persisted calendar and runs the existing drawdown-series orchestrator.
- Added standalone script-free HTML and spreadsheet-safe CSV reports with period return, maximum drawdown, peak/trough/recovery timestamps, actual coverage, observation and flow-boundary counts, calendar provenance, snapshot-level completeness evidence, limitations, overlap flags and unavailable reasons.
- Added source-data signature verification before export, workspace-change invalidation, demo-mode disablement, report unit tests and Chromium smoke for private/demo isolation, exports and stale-source export blocking.
- No schema migration, persistence collection, price provider, generated calendar, missing observation, FX conversion, tax treatment or financial-data fixture was introduced.
- Final verified PR #454 head: `01131e7c3f36901aeabd5ffe8f0673cec08c3d05`; CI #1980, Secret Scan #1774 and dashboard packaging #1216 all passed on this exact head (2026-11-15). CI includes frozen dependency install, repository bootstrap/doctor/safety checks, lint, typecheck, package build, full tests and Chromium browser smoke.
- PR #454 remains open/draft/unmerged and stacked on PR #453. Neither PR may be merged without explicit owner approval.

### Remaining gated work — not safe to implement in this sprint without a domain decision

- Transaction-to-position statement reconciliation requires an approved statement-evidence contract (source identity, period, account/currency, reference matching, duplicate/unmatched/ambiguous rows, opening baseline, closing quantity comparison, corrections and recorded-at cutoff). Do not auto-create or mutate ledger transactions.
- Cost-basis adjustments, corporate actions and in-kind contributions/withdrawals require explicit event types, quantity/cost allocation, effective/recorded-at behavior, reversal/restatement and migration/backup decisions.
- No assumptions about broker statement formats, tax treatment, external prices, FX or corporate-action semantics are permitted. These are tracked as separate gated backlog work, not silently marked complete.


## Historical planning snapshot — Sprint 11: Flow-adjusted portfolio drawdown (superseded by completion record below)

- Sprint 10 exposure limits remain complete and merged in PR #452.
- Approved Option B: time-weighted, external-flow-adjusted drawdown; raw NAV and Modified Dietz fallback are rejected.
- Implemented a pure calculator kernel with chain-linked wealth index, paired pre/post external-flow boundaries, authoritative flow-event matching, scope/currency validation, bitemporal cutoffs, maximum drawdown, peak/trough/recovery and explicit unavailable states.
- Added hand-calculated tests for market movement, contribution neutrality, withdrawal neutrality, costs, missing/incomplete boundaries, flow timestamp mismatch, simultaneous flow ambiguity, mixed scope/currency and recorded-at cutoff.
- Added a component-level snapshot contract and validator for position/cash references, component provenance, exact effective timestamps, component-total reconciliation, incomplete states, paired flow-boundary component universes, immutable supersession and recorded-at selection. This does not yet independently prove that every open holding/cash account is included.
- Added SQLite schema v11 for drawdown snapshots and schema v12 for the explicit daily-close calendar (19 collections), with transactional v10→v11→v12 migrations and protected pre-v11/pre-v12 recovery artifacts. JSON and SQLite backup/restore now carry the calendar collection while schemas v1–v11 remain importable. Legacy v1–v10 JSON backups remain supported; old backups preserve existing drawdown snapshots only if their references remain valid.
- Added deterministic snapshot-contract, backup compatibility and migration tests. Verified latest head `c84c2305c30de50e6678081f537a65fe4cf304d9`: CI run #1759 passed (86 test files / 833 tests, lint, typecheck, package build and Chromium browser smoke); Secret Scan #1553 passed; dashboard deployment workflow #995 passed.
- Production delivery is not complete: private manual snapshot capture/import, paired flow-boundary authoring, calendar authoring UI, independent end-to-end financial acceptance and private reporting/export remain required. Do not present drawdown as an end-user feature yet.

### Next gated work

Next: implement the manual-first, provider-neutral capture/import workflow and independently verify complete position/cash component coverage against the immutable ledgers at both effective-time and recorded-at cutoffs. Then add authoritative external-flow taxonomy, explicit daily observation calendar, integration acceptance and private UI/export. Do not add a provider or external transmission. Liquidity remains separately gated.

- Sprint 9 weighted multi-group look-through was approved as Option B and merged in PR #450.
- Completed immutable, bitemporal exposure policy versions with stable policy-set identity, currency, portfolio/account scope and classification dimension.
- Completed explicit per-group maximum percentages and user-selected strict (>) / inclusive (>=) boundaries. No default thresholds or risk appetite.
- Completed private-workspace authoring, immutable history and point-in-time evaluation. Sample workspace controls remain disabled.
- Completed complete-data evaluation: configured groups absent from a complete result measure as zero; missing classifications/valuations and empty portfolios remain unavailable/empty and never pass. Available source exposure must reconcile to 100%.
- Completed SQLite schema v10 with 17 collections, transactional v9→v10 migration and mode-restricted pre-v10 recovery artifact.
- Completed JSON schema-v10 backup/restore, legacy schemas 1–9 import, and preservation/rejection checks for existing policy references.
- Completed deterministic domain/backup/migration/static UI tests and Chromium browser smoke for policy creation, breach evaluation, invalid/valid legacy import, JSON backup/restore and SQLite round-trip.
- PR #452 merged 2026-11-13. CI #1670, dashboard packaging #955 and Secret Scan #1464 all passed. Superseded draft PR #451 was closed; no open PRs remain.

### Next gated work

Liquidity and drawdown remain separate backlog items. Do not implement them until their input/provenance, metric, scope, denominator, missing-data and time-series contracts are explicitly defined and tested.

## Completed — Sprint 9: Weighted investment exposure (PR #450 merged)

- Product owner selected Option B — weighted multi-group look-through.
- Implemented immutable user-authored instrument/dimension classifications with source provenance, optional evidence reference, effective-from date and recorded-at timestamp.
- Enforced 100% reconciliation within 0.01 percentage points, unique group IDs, stable dimension identity/display names, and bitemporal selection. Accepted rounding tolerance is normalized during aggregation so the full position value is allocated.
- Implemented complete exposure aggregation by currency and portfolio/account scope. Missing classifications or valuations suppress partial results; no silent denominator exclusions, FX conversion or nested fund recursion.
- Implemented private-workspace classification authoring/history and analysis controls for dimension, currency, scope, as-of date and recorded-at cutoff.
- Added SQLite schema v9 with transactional v8→v9 migration and a mode-restricted pre-v9 recovery artifact. Existing instruments receive no inferred classifications.
- Added schema-v9 JSON backup/restore with backward compatibility for schemas 1–8 and tests for preserving existing classifications only when references remain valid.
- Liquidity and drawdown remain separately gated on validated input and metric contracts.

## Previous Sprint — Sprint 7 (historical, completed 2026-10-30)

## Version

0.1.0

## Goal

Prove that local SQLite persistence and portable backup/recovery preserve the complete private workspace under valid, malformed, truncated, wrong-schema, and oversized inputs.

## Completed — Opt-in automatic SQLite saves (PR #394)

- Added an explicit control to enable/disable automatic SQLite saves after a successful initial snapshot.
- Successful records, goals, cash-flow, budgets, historical snapshots, imports, and restores schedule a serialized, 450 ms debounced full-workspace save.
- Database failures are surfaced as possible database lag; browser-local data remains intact as the immediate recovery copy.
- Chromium smoke enables automatic saves, creates a cash-flow transaction through the UI, and verifies the transaction persisted through the SQLite API. CI run #1097, dashboard packaging run #493, and Secret Scan run #1053 passed before merge.

## Completed — SQLite startup recovery guard (PR #397 merged)

- Detects when a valid SQLite snapshot exists but all five browser workspace collections are absent or empty.
- Pauses automatic database writes until the user reviews recovery or explicitly saves the current workspace, preventing a cleared browser profile from silently replacing a recoverable SQLite snapshot.
- The recovery action reuses the validated backup preview and confirmation; unreadable browser values are treated as existing data rather than empty.
- Chromium smoke verifies that startup recovery is offered and the SQLite snapshot remains unchanged. CI run #1103, dashboard packaging run #495, and Secret Scan run #1059 passed before merge.

## Completed — SQLite optimistic concurrency protection (PR #400 merged)

- Every browser save includes the last-read database timestamp; SQLite compares it transactionally before replacing the snapshot.
- Stale writes return HTTP 409 without changing the newer snapshot. Automatic saves pause on conflict; replacing a newer snapshot requires explicit confirmation.
- Added unit/API tests for stale version rejection and strictly increasing timestamp versions. CI run #1112, dashboard packaging run #500, and Secret Scan run #1065 passed on the code changes; a subsequent documentation-only update also passed CI.

## Completed — Portable SQLite backup export

- Added a dedicated action to export the currently committed SQLite snapshot as a dated, schema-v4 JSON full-workspace backup, independent of unsaved browser-local edits.
- Export is available only on the local private dashboard and only when a database snapshot exists; the browser revalidates the payload before download.
- Chromium smoke checks the download filename, schema version, and all five workspace collections.
- This creates a portable recovery artifact, not an encrypted backup; store exports securely.

## Completed — Read-only SQLite integrity diagnostics (PR #403 merged)

- Added a loopback-protected API check using SQLite `PRAGMA quick_check`, with sanitized failure responses.
- Unit/API tests verify a healthy database passes and its saved workspace/version remains unchanged.
- CI and Secret Scan passed. A passing structural check does not prove financial accuracy or backup restorability.

## Completed — Dashboard-visible SQLite integrity check (PR #404 merged)

- Added a local-dashboard control to run the read-only integrity endpoint and show a clear pass/fail result.
- Chromium smoke verifies a successful check after a validated workspace snapshot is saved.
- CI run #1122, dashboard packaging run #506, and Secret Scan run #1078 passed before merge.

## Completed — Sprint 6: Local SQLite Persistence

The local SQLite persistence milestone is complete. The dashboard supports validated full-workspace snapshots, explicit save/restore, opt-in automatic saves, startup recovery protection, optimistic concurrency, portable JSON backup export, and read-only integrity diagnostics exposed in the UI.

## Completed — Sprint 7: Backup and Recovery Assurance (PRs #406–#409)

- PR #406 verifies exact full-content equality between the portable JSON export and the committed SQLite workspace, then verifies restored browser data across all five collections, stable IDs, and nested historical records.
- PR #407 adds operator guidance for backup cadence, manual retention, encryption responsibility, same-device recovery, portable JSON recovery, and device migration. Exports are explicitly not encrypted; SQLite persistence is not an independent backup.
- PR #408 rejects oversized JSON backup files before `FileReader` reads or decodes them. Chromium regression tests prove truncated and oversized imports preserve all five browser collections and visible financial totals.
- PR #409 verifies malformed JSON and request bodies over 10 MiB are rejected by the SQLite API (400/413) without changing the committed payload/version.
- Existing database tests cover validated atomic writes, stale-version conflicts, `PRAGMA quick_check`, POSIX owner-only database/sidecar permissions, and clean close/reopen persistence.
- Final CI and Secret Scan passed for PRs #408 and #409; dashboard packaging passed for #408. Both PRs are merged to main.

The current local SQLite persistence and portable backup/recovery scope is complete. Keep the product local-first and user-controlled. Do not claim encryption, remote backup, cloud sync, or automated rotation.

## Next — Operational hardening (backlog)

Evaluate SQLite online-backup/checkpoint behavior and backup automation only after a concrete retention, encryption, and restore policy is approved. These are not blockers for the completed local persistence/recovery milestone.

## Completed — Sprint 6: Local SQLite Persistence

- Local SQLite backend is integrated with the loopback dashboard server. It persists the complete schema-v4 workspace (records, goals, cash-flow transactions, budgets, and historical snapshots) as one validated transactional snapshot.
- Dashboard controls explicitly save and restore the private workspace. Restore reuses the existing preview, confirmation, validation, and rollback flow; record IDs remain stable.
- Default database path is outside the repository. POSIX database and SQLite sidecar files are restricted to owner-only permissions. Windows relies on the user's profile ACL.
- The backend has request-size limits, loopback host/origin checks, no CORS, and server/API tests for persistence, validation, and rejected cross-origin writes.
- Browser smoke verifies a full five-collection save/restore round trip and an automatic cash-flow save. Explicit and opt-in automatic persistence are complete; database encryption, cloud hosting, and multi-user access remain out of scope.

## Previous Completed Deliverables

- PR #384 — closed the current data-integrity batch: aggregate financial-total validation, CSV and backup validation edge cases, and atomic restore rollback tests across records, goals, cash flow, budgets, and historical snapshots. CI, dashboard packaging, and Secret Scan passed.
- PR #385 — added prior-calendar-month comparison to the financial-health overview for income, expenses, net cash flow, and savings rate; correctly handles year boundaries and marks comparison unavailable when the previous month has no recorded transactions. Existing CSV and offline HTML exports include the displayed comparison. CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed.

- PR #139 — local-only FIRE planner UI with validated assumptions, readiness outputs, required annual contribution action, reset, and ephemeral inputs/results.
- PR #141 — three-scenario comparison using the existing tested calculator; user-entered order and assumptions are preserved, and scenarios are not ranked or recommended.
- PR #142 — validated, self-contained, script-free FIRE scenario HTML report for single scenarios and comparisons, with XSS-safe rendering and explicit download actions.
- PR #145 — deterministic single-goal progress calculator and session-only dashboard Goal Tracker; reports progress, amount remaining, target date, and completion/overdue state without persistence or return projections.
- CI, full-history Secret Scan, and dashboard packaging passed on each feature PR before merge.
- PR #147 — CI static accessibility-contract regression checks for FIRE/Goal Tracker form labels, validation alerts, live regions, section naming, and progress indicator. These are structural checks, not interactive browser verification.
- PR #149 — corrected Goal Tracker progress indicator's accessible value wording to report the percentage of target, including when the accumulated amount exceeds 100%; CI, Secret Scan, and dashboard packaging passed.
- Product improvement log is maintained in `docs/product/IMPROVEMENT_LOG.md`.

## Completed Historical Data Deliverables

- PR #304 — documented multi-year historical financial data requirements and local-first privacy rules.
- PR #305 — validated snapshot domain model, chronological summaries, and duplicate-date protection.
- PR #307 — private snapshot capture, fictional development-only history, accessible history table, and CSV export.
- PR #308 — schema v4 full-workspace backup/restore with validated history, legacy v1–v3 compatibility, and transactional rollback.
- PR #309–#312 — browser checks for sample/private isolation, restore rollback, trend rendering, detail inspection, and reload persistence.
- PR #313 — synchronized historical-data milestone status.
- PR #314–#316 — snapshot-detail focus restoration, confirmed removal workflow, and 320 CSS-pixel responsive/focus checks.
- PR #317–#318 — offline browser verification for financial summary, FIRE reports, comparison reports, and monthly financial review.
- PR #319 — over-target Goal Tracker progress and accessible native progress semantics.
- PR #320–#321 — monthly-review HTML escaping checks for user-controlled goal names and budget/transaction categories.
- PR #322 — keyboard activation and focus restoration for snapshot removal, cancellation, and storage failures.
- PR #323 — duplicate-date capture rejection without replacing or duplicating history.
- PR #324–#325 — malformed-history fail-closed behavior and recovery through full-workspace backup import.
- PR #326 — keyboard activation of FIRE readiness and Goal Tracker calculations.
- PR #331 — Chromium keyboard submission of invalid FIRE contribution assumptions clears stale results and moves focus to the invalid required field.
- PR #332 — Chromium keyboard submission of an invalid Goal Tracker target clears stale results and focuses the missing required field.
- PR #352 — offline tax estimate report with exact supplied brackets, validation, and offline browser coverage.
- PR #355 — compound-growth offline report with reconciled assumptions and annual schedule.
- PR #356 — loan amortization offline report with validated assumptions, totals, and complete monthly schedule.
- PR #358 — CAGR offline report with canonical recalculation and stale-export protection.
- PR #360 — balance-sheet ratios offline report with reconciled totals and interpretation limits.
- PR #362 — asset allocation offline report with category concentration metrics.
- PR #364 — historical net worth offline report using only captured snapshots and honest date gaps.
- PR #367 — annual financial review year-over-year comparison with explicit zero-baseline handling.
- PR #370 — narrow-viewport Chromium regression checks for the FIRE planner, Goal Tracker, and return-risk analysis; no runtime behavior changed.
- PR #375 — added a local reporting-month selector to the financial-health overview. Cash-flow, savings-rate, budget-control, and budget-coverage metrics recalculate for the selected month; balance-sheet totals and saved-goal progress remain current. Chromium smoke verified September/October 2026 selection; CI, dashboard packaging, and Secret Scan passed.
- PR #365 and #366 — synchronized historical-report validation, roadmap, and project-state documentation.

## In Progress

- LOW PRIORITY / DEFERRED: Manual screen-reader and real browser 400% zoom audits. These are not current sprint blockers. Keep existing automated accessibility, keyboard/focus, and narrow-viewport tests; revisit the manual audits during release readiness or if customer requirements justify them.
- Historical trend and snapshot-detail panels have Chromium checks at a 320 CSS-pixel viewport for single-column reflow, contained content, and focus restoration. PR #370 also verifies the FIRE planner, Goal Tracker, and return-risk panels remain contained without document-level horizontal overflow at that viewport. These checks are not a substitute for browser zoom or manual screen-reader testing.
- Customer demand remains unvalidated; the documented plan is 8–10 anonymized interviews and two paid-pilot commitments. Do not claim demand or revenue until evidence exists.
- Release gates remain open for historical repository exposure review, dependency licensing/distribution disposition, the product licensing decision, and owner-side GitHub Pages setup.

## Next Deliverables

1. Validate startup recovery and autosave conflict protection through Chromium and CI; decide whether optimistic concurrency is required before any multi-tab workflow.
2. Validate existing financial-health, return-risk, concentration, and report outputs with synthetic acceptance scenarios and user workflows before adding more KPIs.
3. Run customer-discovery interviews using the existing non-leading script; record anonymized evidence and update the product log.
4. Review historical repository content and commit metadata for accidental secrets, then resolve licensing/distribution and public/private product-boundary decisions.
5. LOW PRIORITY / DEFERRED: manual screen-reader and real browser 400% zoom reviews. Keep automated keyboard/focus and narrow-viewport regression checks; revisit during release readiness.
6. Configure GitHub Pages only after the repository owner confirms the public sample-only deployment and required settings.

## Release Gates and Constraints

- The dashboard package builds successfully in pull-request CI, but publishing requires the repository owner to configure Settings → Pages with Source set to GitHub Actions.
- The repository is public and has no valid open-source license yet. Do not change visibility or license automatically.
- Historical repository content and commit metadata require a separate credential-exposure review.
- Dependency licensing/distribution disposition remains open.
- Historical net-worth trends must come from explicitly dated user-captured snapshots. Never reconstruct or imply historical balances from today's records.
- Preserve a multi-year history in local storage and full-workspace backups; validate migration and rollback behavior before release.
- Do not add automatic FIRE persistence, external financial data, telemetry, AI calls, investment recommendations, or Monte Carlo analysis without a separately reviewed decision.
- Autonomous engineering workflow improvements are intentionally deprioritized until core product functionality and customer validation are substantially further along.


## 2026-10-25 — Keyboard-submit regression coverage
- Chromium browser smoke covers keyboard submission for the FIRE planner, Goal Tracker, CAGR, investment-performance calculator, and return-risk analysis.
- Invalid required inputs clear stale results and use native validation/focus behavior where applicable; return-risk keyboard submission verifies the result summary and calculated metrics.
- Status: implemented in `scripts/dashboard/fire-planner-browser-smoke.mjs`; CI browser smoke passes.

## 2026-10-26 — Tax estimate report
- Added a self-contained offline HTML report for the caller-defined progressive tax estimate; the report reuses the CSV validation contract and includes the exact supplied brackets and explicit limitations.
- Added browser smoke coverage for the download, report content, script/remote-asset absence, and opening the report without network access.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #352.

## 2026-10-26 — Return risk report
- Add a self-contained offline HTML report for the existing descriptive return-risk calculator, revalidating the exact observation series and metrics before export.
- Include supplied assumptions and dated returns; no market data, forecasts, risk rating, or investment recommendation.
- Validation: CI, Chromium browser smoke, and dashboard packaging passed before merge. The scheduled Secret Scan also runs independently and has three existing historical/documentation-pattern findings; the push-triggered scan passed.


## 2026-10-26 — Loan and growth stale-result protection
- Editing any loan amortization input now invalidates the prior schedule and hides its CSV export until recalculation; failed submissions cannot leave an old schedule exportable.
- Editing any growth projection input now clears prior results and disables CSV export until recalculation.
- Chromium regression checks verify both calculators invalidate stale outputs immediately after input changes.
- Validation: CI, Chromium browser smoke, dashboard packaging, and push-triggered Secret Scan passed on main.


## 2026-10-26 — Compound growth offline report
- Added a standalone HTML report with the exact caller-supplied annual return, contribution amount, duration, timing, and full annual schedule.
- Recalculates the supplied assumptions and rejects a schedule that does not exactly reconcile before rendering.
- Report is script-free and self-contained; no forecasts, external market data, or network requests.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #355.


## 2026-10-26 — Loan amortization offline report
- Added a standalone HTML download for the existing loan amortization calculator, including assumptions, summary totals, payoff status, and the full monthly schedule.
- Recalculates with the existing deterministic calculator and rejects stale or mismatched result summaries before export.
- Keeps the report script-free and offline-capable; preserves the existing CSV export and local-only assumptions.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #356.


## 2026-10-26 — CAGR offline HTML report
- Added a standalone HTML report to the existing CAGR calculator with the exact beginning value, ending value, elapsed years, annualized result, and limitations around interim cash flows.
- Recalculates the rate with the canonical CAGR calculator and rejects a mismatched supplied result.
- Preserves the CSV export; both exports are disabled when assumptions change. The HTML report opens from a local file without scripts or network dependencies.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #358.


## 2026-10-26 — Balance-sheet ratios offline HTML report
- Added a standalone HTML report for the three existing balance-sheet ratios, with reconciled assets, liabilities, net worth, numerator/denominator values, and explicit interpretation limits.
- Recalculates ratios with the existing analytics function and rejects mismatched totals or stale ratios before export.
- Preserves the existing CSV export; the report opens from a local file without scripts or network requests.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #360.


## 2026-10-26 — Asset allocation offline HTML report
- Added a standalone report for the existing category allocation with recorded amounts, category shares, HHI, effective category count, and largest-category share.
- Recalculates concentration using the existing analytics function and escapes user-controlled category names.
- Preserves CSV export; the downloaded report opens offline without scripts or remote requests.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed; merged as PR #362.


## 2026-10-27 — Historical net worth offline HTML report (PR #364 merged)
- Delivered a standalone HTML report for explicitly captured balance-sheet snapshots, including assets, liabilities, net worth, record counts, adjacent-snapshot changes, and first/latest comparison.
- Reuses snapshot validation and summary logic; does not interpolate missing dates or imply that net-worth changes are investment returns.
- Preserves the history CSV export. Unit and Chromium browser tests verify validation, Indian numeric formatting, honest date gaps, download behavior, and offline opening without scripts or remote assets.
- Validation: CI, Chromium browser smoke, dashboard packaging, and Secret Scan passed before merge.


## 2026-10-30 — Backup and recovery assurance progress

- PR #406 merged: Chromium smoke now compares the portable JSON export with the committed SQLite workspace using full deep equality, then verifies the restored browser workspace matches every field across all five collections, including stable IDs and nested historical records.
- CI run #1126 and Secret Scan run #1082 passed before merge. The CI job includes Chromium browser smoke.
- Added an operator-facing local backup/recovery guide covering recommended cadence, manual retention, encryption responsibility, SQLite and JSON recovery, and device migration. These are recommendations and procedures; automated rotation, remote backup, and encryption are not implemented.
- Sprint 7 negative-restore acceptance criteria are now covered by PRs #408–#409. Clean close/reopen persistence is covered by the existing database test suite. Online-backup/checkpoint evaluation and any rotation remain deferred operational enhancements.


## Sprint 7 closure — 2026-10-30

The backup/recovery assurance acceptance criteria are complete. All five workspace collections are covered by exact round-trip tests; invalid, truncated, oversized, malformed API, and oversized API inputs are rejected without replacing existing workspace data. Clean database reopen and integrity checks are tested. Operational guidance is published in `docs/operations/LOCAL_BACKUP_AND_RECOVERY.md`. PRs #406–#409 are merged; CI and Secret Scan passed on the final heads, and dashboard packaging passed for the UI change in PR #408.

## 2026-10-31 — Import size-boundary hardening

- PR #412 merged: Chromium regression coverage for repeated monthly budget overruns, including fixture isolation and empty-state behavior.
- PR #413 merged: 10 MiB pre-read limits for cash-flow CSV replacement/append, cash-flow JSON restore, and category-budget JSON restore.
- PR #414 merged: 10 MiB pre-read limit for investment cash-flow CSV imports.
- The existing primary records CSV and full-workspace JSON import paths already enforce the same 10 MiB browser-side limit. The SQLite API independently enforces its request-body limit.
- Validation for PR #413: CI, Secret Scan, and dashboard deployment passed. Validation for PR #414: CI, Secret Scan, and dashboard deployment passed. PR #412 CI and Secret Scan passed.
- Import-size audit covered the dashboard's FileReader-backed imports in the records, full-workspace backup, cash-flow CSV/JSON, category-budget JSON, and investment cash-flow CSV flows. Each applicable import rejects oversized files before decoding and preserves existing data.

## P1 engineering scope closure — 2026-10-31

The previously committed P1 engineering deliverables are complete and mapped to acceptance criteria and evidence in `.ai/P1_ACCEPTANCE_MATRIX.md`. This includes financial integrity/rollback, SQLite persistence and recovery, import/export hardening, calculator correctness, FIRE and Goal Tracker browser regressions, historical data, financial-health/budget workflows, offline report verification, and automated keyboard/browser checks. Manual accessibility review remains deferred. Customer validation and release/legal/repository-owner tasks remain open and are not represented as completed engineering work.

## Follow-up validation — investment CSV size guard (2026-10-31)

- Added a real Chromium scenario for an investment cash-flow CSV one byte above 10 MiB. It verifies rejection, file-input reset, and preservation of previously imported cash flows. This strengthens PR #414's static pre-read-order regression with an end-to-end user workflow check.

## Follow-up validation — financial-health unavailable states (2026-10-31)

- Added Chromium acceptance scenarios for no recorded transactions/no expenses, no income, no saved budgets, and expense-only unbudgeted activity. Assertions verify unavailable states and prevent zero-activity baselines or savings rates from being fabricated. The temporary synthetic transaction is removed and the reporting month restored before report export checks.

## Validation follow-up — 2026-10-31

- PR #417 merged: Chromium rejects investment cash-flow CSV files over 10 MiB, resets the file input, and preserves previously imported cash flows.
- PR #418 merged: Chromium verifies financial-health unavailable states for empty months, missing prior-month activity, zero income, no budgets, and unbudgeted expense-only months.
- CI (including the full browser smoke) and Secret Scan passed for both PRs. No real financial data was used.


## 2026-10-31 — Portfolio Review report analysis

- Portfolio offline HTML report is being expanded to include existing validated balance-sheet ratios and category-concentration measures.
- The report will preserve unavailable values for zero denominators/empty allocations and explicitly explain that category concentration is not correlation-aware portfolio risk.
- No holdings schema, market-data provider, performance assumptions, risk thresholds, or recommendations are added.
- Validation status: pending PR CI and Secret Scan.


## Current Focus — Investment Portfolio Management (Option B)

- PR #422 merged: typed investment accounts, instruments and immutable transaction events with explicit signed cash movements, currency/date validation, and trade amount reconciliation.
- PR #424 in progress: deterministic FIFO position projection, cost basis, realised/unrealised gain, income/expense tracking, and manual valuation provenance with strict as-of-date selection.
- The approved investment portfolio management backlog is IPM-01 through IPM-10 in `.ai/BACKLOG.md`. Next phases are SQLite workspace migration and dashboard ledger workflows, performance reconciliation, user-defined allocation targets, provider contracts, evidence-grounded research, point-in-time backtesting, and isolated paper portfolios.
- Preserve legacy portfolio records, local-first operation, SQLite schema-v4 backup compatibility, all existing reports/imports/exports, and existing dashboard features. No live broker execution, FX conversion, hidden risk thresholds, or AI ledger writes.


## 2026-11-01 — Investment workspace persistence (IPM-03)

- PR #425 remains open and draft. SQLite schema v5 adds four investment collections while preserving the five existing workspace collections.
- Delivered in branch: transactional v4-to-v5 migration, v1-v4 backup compatibility, browser-local ledger persistence, account/instrument/transaction/manual valuation forms, and v5 JSON/SQLite backup integration.
- A durable schema-v4 JSON recovery artifact is written with exclusive creation and flush-to-disk before schema replacement; POSIX permissions are owner-only. Migration aborts if backup creation fails. Migration tests cover artifact contents/permissions and invalid-v4 rollback.
- Chromium smoke coverage now exercises investment entry, reload persistence, v5 JSON export/import, and exact SQLite save/restore equality for all nine collections. The import preview includes investment counts and replacement scope.
- Added an API-level two-client stale-write test using investment ledger data; it verifies a stale valuation write receives HTTP 409 and cannot replace the latest committed valuation.
- Added a Chromium two-tab scenario using isolated browser contexts with the same initial local workspace: one tab commits a new manual valuation; the stale tab must receive a visible SQLite conflict and must not overwrite the newer valuation.
- Acceptance passed on commit `1b5a45eb5910f275118ede1657d8b39916fe539a`: CI (lint, typecheck, build, unit tests and Chromium smoke), Secret Scan and dashboard packaging are green. The browser suite verified the isolated two-tab conflict scenario and preserved the latest valuation. IPM-03 implementation is complete; PR #425 remains draft pending review/merge. Accessibility remains secondary as directed.


## Next Workstream — IPM-04

Investment portfolio FIFO projection and valuation reconciliation are in progress on feature/investment-portfolio-reconciliation, stacked on schema-v5 persistence PR #425. Acceptance requires lint, typecheck, unit tests and real Chromium browser smoke. Do not merge dependent work independently into main before PR #425.


## 2026-11-01 — IPM-04 FIFO portfolio acceptance

- Implemented the schema-v5 ledger portfolio projection on `feature/investment-portfolio-reconciliation`, stacked on PR #425.
- Added FIFO positions, cost basis, realised/unrealised P&L, recorded income/expenses, point-in-time valuation selection, currency-separated totals, missing-price states and oversell rejection.
- CI run `41269575836` passed, including lint, typecheck, build, unit tests and real Chromium smoke. Dashboard packaging/deploy run `41269575813` passed.
- Cash reconciliation and portfolio XIRR are deliberately not guessed from purchase/sale cash movements. The existing schema has no explicit external contribution/withdrawal or cash-account/transfer events. Next step is to define those semantics before changing the domain model or schema.
- PR #426 remains draft and stacked on PR #425; do not merge it independently.


## 2026-11-01 — IPM-04 cash ledger domain contract

- Added `docs/architecture/ADR_INVESTMENT_CASH_LEDGER_AND_XIRR.md` defining the proposed schema-v6 cash-account, cash-movement, atomic-transfer and statement-observation model.
- Explicitly separates cash-account balance signs from investor XIRR signs. Purchases/sales/dividends/interest/fees/taxes remain internal portfolio events; only external funding/withdrawals are XIRR flows. Internal transfers net to zero at consolidated portfolio scope.
- Defines incomplete/reconciled/difference states, opening-balance evidence, append-only corrections, recorded-at cutoffs and no auto-balancing.
- No data model or database migration has been changed yet. The ADR is on `feature/investment-cash-ledger-design`; implementation follows only after design review and schema-v6 migration/backup test planning.


## 2026-11-01 — IPM-04 cash-ledger engine increment

- Added pure browser-compatible cash-account validation, statement reconciliation and external investor cash-flow projection on `feature/investment-cash-ledger-engine`, stacked after the ADR branch.
- Preserved optional `cashAccountId` on existing investment transactions without requiring it for schema-v5 compatibility; explicit cash validation checks ownership and currency when supplied.
- Tests cover explicit opening balances, reconciliation, incomplete missing-opening state, contribution/withdrawal/XIRR signs, opening capital, cross-currency transfer rejection and recorded-at backfill cutoffs.
- Not yet wired to schema-v6 persistence or dashboard UI. Next delivery is schema-v6 backup/SQLite integration with transactional pre-migration recovery and v1-v5 backup compatibility; then cash workflows and portfolio XIRR.


## 2026-11-01 — IPM-04 schema-v6 persistence increment

- Added schema-v6 backup validation and additive SQLite v5 → v6 migration for investment cash accounts, movements, transfers and statements.
- The migration first writes a schema-v5 recovery JSON artifact (exclusive create, fsync, POSIX 0600), then transactionally replaces the snapshot table. Existing investment records and IDs are preserved; new cash collections start empty and are never inferred.
- v1-v5 JSON backup compatibility is retained. A v5 import does not replace cash-ledger data because it did not contain those collections.
- Browser JSON export/import, local storage and SQLite save payloads now include schema-v6 cash collections; restore rollback snapshots include the additional storage keys.
- Added tests for v5 migration, v5 recovery artifact, rollback on invalid migration, v6 validation and legacy backup compatibility. CI must confirm all changes before acceptance.
- Next: cash ledger entry forms, statement reconciliation UI, and complete per-currency portfolio XIRR with terminal value only when both cash and holdings are complete.


## 2026-11-01 — IPM-04 cash-ledger workflow UI increment

- Added private-only UI for cash sub-account creation, opening balance evidence, external contribution/withdrawal, correction reference/reason, same-currency internal transfer and statement observations.
- Added optional cash settlement-account selection to new investment transactions, enabling cash reconciliation. Legacy transactions without a link are not rewritten and keep the cash account incomplete.
- Added reconciliation status and cash movement/transfer/statement histories. Browser multi-key persistence attempts rollback on write failure.
- Extended isolated Chromium smoke to verify a synthetic opening balance + contribution + withdrawal + purchase reconciles to an explicit statement.
- Next: portfolio-wide per-currency XIRR and complete terminal value checks; do not count internal trades or transfers as external flows.


## 2026-11-01 — IPM-04 portfolio XIRR increment

- Integrated portfolio-wide, per-currency XIRR using the existing calculator runtime. No duplicate XIRR implementation.
- Only explicit opening balances, external contributions, external withdrawals and correction adjustments are investor cash flows. Purchases/sales/distributions/fees/taxes and internal transfers are excluded from external flows.
- Terminal value combines statement-reconciled cash (rolled forward for later cash events and linked trades) with valued open holdings.
- XIRR is unavailable if cash statements/opening evidence are missing, transaction links are incomplete, reconciliation differs, an open holding lacks valuation, terminal value is non-positive, or the XIRR cash-flow pattern is ambiguous. No partial result is emitted.
- Historical calculations use a consistent effective-date and recorded-at cutoff across cash and positions.
- Enforced a single explicit opening balance per cash account; linked trades/transfers cannot predate it. Corrections must reference a prior, non-correction event in the same account.
- Private cash and XIRR UI content is cleared when switching to demo mode.
- Expanded unit and Chromium smoke coverage. CI verification pending for the latest commit.


## 2026-11-01 — historical settlement link integrity

- Added a way to link legacy unlinked investment transactions to cash sub-accounts without editing their financial values or original transaction recordedAt.
- Added `cashAccountLinkedAt` as a separate bitemporal association timestamp in the domain model and browser backup validation. Reconciliation and XIRR require that timestamp to be visible at the selected recorded-at cutoff.
- Demo mode clears all private investment history, counts, selectors, cash rows and XIRR output. Returning to private mode restores the local records.
- Added model, validator, cash reconciliation, portfolio performance and Chromium smoke coverage. Latest CI is pending.


## 2026-11-01 — IPM-04 final cash-ledger acceptance

- Accepted explicit zero opening balance as valid evidence; omitted zero-valued events from XIRR inputs to comply with the shared calculator contract.
- Enabled all dashboard root-level `*.test.js` suites in Vitest; previously these files were outside the configured include glob.
- Added/updated coverage for zero opening balances, historical transaction-link preservation, XIRR flow chronology, backup round-trips and full browser reload.
- Latest PR #430 head `786ded49daa9655fcc09d50da4562c4f682cb5c1`: CI run 41289104534 success; dashboard package run 41289104460 success (publish skipped for PR). PR #429's schema-v6 persistence CI and packaging checks also passed.
- Investment cash ledger, reconciliation, settlement linking and per-currency portfolio XIRR are implemented on stacked branches. All PRs remain open/unmerged pending explicit approval.


## 2026-11-01 — IPM-05 investment CSV interchange

- Draft PR #432 is on `feature/investment-ledger-csv-interchange`, stacked on PR #430. Latest verified head: `fba75ccd29667b0e52dbcb2252f7b33f079765b9`.
- Added typed PFO-native CSV import/export for all eight investment/cash collections, with versioned manifests and human-readable text cells plus reversible safe-text encoding for formula-like/reserved-prefix values.
- Added strict parsing, whole-workspace validation, append/replace preview and private-workspace UI. No writes occur before explicit confirmation; selected browser storage keys are rolled back if a write fails.
- Import success dispatches workspace events so the existing optional/debounced SQLite autosave path can run. This is not a synchronous atomic browser-storage-plus-SQLite transaction; JSON full-workspace backup remains authoritative.
- Unit tests cover all eight collection round trips, Unicode/special characters, BOM, LF, empty collections, malformed JSON/numbers, formula safety, invalid references, duplicate IDs and preview behavior.
- **Verified on current head:** CI run `41305848173` passed lint, typecheck, build, full unit tests and the real Chromium browser smoke. Dashboard packaging run `41305848152` passed; Pages publishing was skipped for this PR.
- PFO-native interchange, row-level downloadable error reports, reload/export-reimport equality, browser-storage rollback, SQLite transaction rollback, and transient autosave failure/retry recovery are implemented and CI-green. Issue #431 remains open for provider-specific explicit mapping (requires actual redacted samples and confirmed semantics) and cross-store atomicity; Secret Scan is now enabled for `feature/**` PR targets and run 1196 passed on the latest documentation head. Do not claim cross-store atomicity.
- External broker layouts remain blocked on exact, redacted provider CSV samples. Do not infer transaction types, signs, cash links, opening balances, FX or valuation data.
- PR #432 remains draft and unmerged. Preserve dependency chain #425 → #426 → #427 → #428 → #429 → #430 → #432; no merge without explicit approval.


## 2026-11-01 — IPM-05 CSV row diagnostics (in progress)

- PR #432 remains draft/open/unmerged on `feature/investment-ledger-csv-interchange`, stacked on PR #430.
- Added detailed row parsing and a downloadable spreadsheet-safe error report containing source file, collection, logical CSV row, field, error message and raw row JSON.
- Any row-level error blocks the complete import batch; valid rows are never partially committed. Correct the source file and retry.
- Unit and Chromium smoke coverage verifies report download and disabled confirmation. CI run 1402 passed on code head `b7d53a8638a2c5451e11c8208bdaddfc5d67f705` (80 test files / 715 tests, real Chromium smoke); dashboard packaging run 732 passed; Secret Scan run 1194 passed after enabling scans for stacked feature PRs.
- External provider mappings remain blocked pending actual redacted provider CSV samples and explicit user-confirmed field/type/sign conventions. SQLite autosave is optional/debounced and is not atomic with localStorage.


## 2026-11-01 — IPM-05 CSV row diagnostics verified

- Added row-level error collection and a downloadable spreadsheet-safe report. Any invalid row blocks the entire batch; valid rows are not partially imported.
- Unit tests and Chromium smoke verify the report and disabled confirmation behavior.
- Verified on `a1a7fc784d286be06432544311991eb2e6460e1e`: CI run 1392 and dashboard packaging run 722 passed. CI includes dependency audit, lint, typecheck, package build, Vitest, Chromium installation and real-browser smoke. Pages publishing skipped for PR.
- Issue #431 remains open for explicit external-provider mapping (requires redacted source samples and confirmed transaction/sign conventions) and further SQLite autosave failure/consistency acceptance. Do not claim cross-store atomicity.


## 2026-11-01 — SQLite persistence failure and recovery verified

- Added a SQLite transaction rollback test using a controlled failing update trigger; the previous committed payload and timestamp remain unchanged after the failed write.
- Added Chromium smoke coverage for a transient 503 during automatic SQLite save. Browser-local data remains intact, the failed snapshot is absent from SQLite, and the next automatic save persists both the earlier edit and the new triggering edit.
- Verified code head `7c456e075b1fa3c1bb3d8e564413c0d86c147a8d`: CI run 1397 passed (80 test files, 715 tests, dependency audit, lint, typecheck, build and full Chromium smoke). Dashboard packaging run 727 passed; Pages publishing skipped for PR.
- Row-level CSV diagnostics and downloadable error reports are also verified. Remaining issue #431 work is external-provider mapping (requires redacted samples and confirmed semantics) and independent Secret Scan verification. Browser localStorage and SQLite are not a single atomic transaction.


## 2026-11-01 — Latest persistence acceptance status

- CI-green code head: `7c456e075b1fa3c1bb3d8e564413c0d86c147a8d`; CI run 1397 passed 80 test files / 715 tests and complete real Chromium smoke. Dashboard packaging run 727 passed.
- Added SQLite write-failure rollback test and transient API failure/retry browser test. Browser-local data is retained after failed autosave; subsequent automatic save persists both the earlier unsynced edit and the new edit.
- Provider-specific CSV mapping remains blocked on actual redacted broker samples and explicit semantic confirmation. Independent Secret Scan was not present in the PR-triggered workflow list inspected.
- LocalStorage and SQLite remain separate persistence systems; no cross-store atomicity claim.


## 2026-11-01 — Secret Scan enabled for stacked PRs and verified

- Updated `.github/workflows/secret-scan.yml` pull-request base filters to include `feature/**` as well as `main`, so stacked PRs receive Gitleaks scanning.
- Secret Scan run 1194 passed on `b7d53a8638a2c5451e11c8208bdaddfc5d67f705`.
- CI run 1402 passed (80 test files / 715 tests, full Chromium smoke); dashboard packaging run 732 passed.


## 2026-11-01 — bounded SQLite autosave retry verified

- Automatic SQLite autosave now retries transient HTTP 408/429/5xx and network failures using bounded 1s, 2s and 4s backoff (three retries maximum after the initial attempt).
- Does not retry validation failures, ordinary 4xx responses or 409 stale-write conflicts. Retry scheduling stops if autosave is disabled, workspace is not private/local, or recovery/conflict protection is active.
- Retry exhaustion pauses automatic retries without discarding browser-local data. A later edit starts a fresh retry window; manual save supersedes a pending retry.
- Real Chromium smoke verifies automatic recovery without another edit, maximum four total attempts under repeated 503s, retained local data and successful recovery after a later edit.
- Verified head `4389b2ad109f50d98474b97fc73980241b699469`: CI run 1410 passed (80 test files / 715 tests and full Chromium smoke); Secret Scan run 1202 passed; dashboard packaging run 740 passed (publish skipped for PR).
- PR #432 remains draft/open/unmerged. No stacked PR merge is authorized.


## 2026-11-01 — SQLite recovery documentation aligned

- Updated `docs/operations/LOCAL_BACKUP_AND_RECOVERY.md` and ADR-0004 to reflect schema-v7 and all 14 persisted collections.
- Clarified that portable JSON export represents the last committed SQLite snapshot, not unsaved browser-local edits.
- Documented WAL sidecar caution, bounded retry behavior, and the fact that browser localStorage and SQLite are not one atomic transaction.
- No runtime code changed; prior CI/Secret Scan/dashboard packaging results remain applicable to code, not a new code change.


## 2026-11-01 — Online SQLite backup and restore verification

- Added a local private-workspace UI action to create a verified online SQLite file backup. The loopback/origin-protected API does not accept a caller-supplied path.
- Backup artifacts are uniquely named under the configured database path's `.backups` sibling directory; integrity and full schema-v6 validation plus fsync precede publication.
- Expanded the recovery drill to restore from the actual online backup file and verify all 13 collections, stable IDs, valuation provenance and SQLite integrity.
- Raised the supported Node.js minimum to 22.16.0 and added a CI guard for `sqlite.backup()`. Await latest CI before claiming verification.
- Automated scheduling, rotation, retention, encryption and remote backup remain deferred.


## 2026-11-01 — Online SQLite backup acceptance passed

- Verified head `59b2b60ad1efcc5e205555095710564028ebd254`: CI run 41326075282 passed, including 80 test files / 718 tests and real Chromium smoke; dashboard packaging run 41326075250 passed; Secret Scan run 41326075278 passed.
- Browser smoke confirms the user-facing online SQLite backup action creates a verified file and reports its location and 13-collection coverage.
- The database recovery drill restores the actual backup file and checks all 14 persisted collections, stable identifiers, valuation provenance and SQLite integrity.
- Node runtime floor is 22.16.0. Backups remain manual and are not encrypted, rotated, retained by policy or copied remotely.


## 2026-11-06 — Investment allocation policy domain foundation

- Started IPM allocation targets on draft PR #435, stacked on PR #432. No merge is authorized.
- Added immutable versioned policy validation, portfolio/account scopes, currency-specific instrument-type/instrument targets, 100% weight reconciliation and bitemporal policy selection.
- Added deterministic actual-vs-target drift, value drift and descriptive concentration metrics using the existing FIFO position projection.
- Missing valuation on any open position suppresses partial allocation results. No FX, inferred price, recommendation, rebalance or trade behavior.
- Added ADR and unit tests in the initial domain-only checkpoint; subsequent work on this branch completed schema-v7 persistence, backup compatibility, private policy CRUD and browser acceptance.

## 2026-11-06 — Investment allocation persistence

Implementation complete and verified on draft PR #435 (stacked on PR #432; no merge authorization).

- Schema-v7 extends the SQLite/JSON workspace from 13 to 14 collections with `investmentAllocationPolicies`.
- Added recovery-safe v6→v7 migration and pre-migration schema-v6 JSON artifact.
- Added schema-v7 backup validation and policy collection validation against ledger account/instrument references.
- Private browser storage and SQLite payload assembly now carry allocation policy versions.
- Private policy CRUD, append-only version UI, backup compatibility and browser smoke are implemented. CI run 42169616949, Secret Scan 42169616950 and dashboard deployment 42169616957 passed on verified tree `0a21c20638e4e4a192ae73554f7b3732806c714f`.

## Follow-up — Allocation dashboard implementation (2026-11-06)

Implemented on draft PR #435:
- Private-only policy creation and append-only version workflow with explicit confirmation.
- Policy history table and bitemporal actual-vs-target allocation analysis over FIFO positions and valuations.
- CSV import guard prevents orphaning existing policy references.
- Legacy investment backups preserve policies only when the imported ledger remains reference-compatible.
- Browser smoke covers policy creation, append-only v2, allocation analysis, backup and legacy restore; CI, Secret Scan and deployment passed on 2026-11-06.


## 2026-11-08 — Investment-management chain merged to main

- Merged PRs #425, #426, #427, #428, #429, #430, #432, #435 and #436 in dependency order using merge commits; the full stack is now on `main`.
- Main workspace schema is v7 with 14 collections. Delivered ledger persistence, FIFO portfolio projection, valuation provenance, cash ledger and statement reconciliation, per-currency XIRR, PFO-native CSV interchange, immutable allocation policies and actual-vs-target drift.
- PR #437 fixed the main-branch lint failure in `investment-portfolio-xirr.js` by importing the existing FIFO projection as `analyzePortfolio`. Its PR CI (including lint, typecheck, build, unit tests and Chromium browser smoke), Secret Scan and dashboard packaging passed before merge.
- Risk-policy readiness documentation is merged via #436. Risk thresholds, liquidity scores, exposure limits and drawdown policies remain unimplemented pending approved metric/data contracts.
- Operational residuals remain explicit: local SQLite and exports are not encrypted; backups are manual, with no automated rotation/retention or remote copy. Use synthetic data in the public repository and loopback-only private workspace for household records.

- Post-merge main push CI run #1542 passed on `4ee5fadc936758cea4ada0f1c7ec903bf3bd5081` after PR #437 was merged.


## 2026-11-14 — Drawdown acquisition milestones

On the existing PR #453 branch:

- Added ledger-derived snapshot requirements using bitemporal FIFO quantities and a cash-account roll-forward from explicit opening balances, movements, transfers and linked investment transactions.
- Added snapshot completeness verification for missing/extra components, position quantity mismatches and cash balance mismatches. Missing baselines and unlinked transactions return an incomplete result; no zero balance or price is inferred.
- Added external-flow classification: contributions/withdrawals are flows; opening balances are excluded; transfers are internal when both endpoints are in scope and external when crossing an account scope; investment transactions are not external flows.
- Same-effective-time corrections restate the original external event without a duplicate flow. A correction with a different effective timestamp makes the affected flow unavailable. Corrections after the knowledge cutoff do not rewrite the as-known view.
- Added acquisition tests for FIFO partial sales, cash roll-forward, missing components/baselines, transaction links, scope-crossing transfers, correction netting and bitemporal cutoffs.
- In-kind events and corporate actions are not represented by the current cash-ledger schema and remain gated.

Next: manual snapshot capture/import and flow-boundary authoring, followed by explicit daily-close calendar management and independent end-to-end financial acceptance fixtures. PR #453 remains open and unmerged; run status for the latest code commit must be checked before calling this increment verified.


## 2026-11-14 — Drawdown series orchestration increment

- Added `apps/dashboard/investment-drawdown-series.js` to join the approved calculator to the validated snapshot and acquisition contracts.
- The orchestration independently rechecks each selected snapshot against the bitemporal FIFO/cash ledger before invoking the math kernel.
- It obtains external flows only from the authoritative cash-ledger classifier and passes the caller-supplied explicit daily-close calendar unchanged to the pure calculator.
- Missing calculator dependency, missing calendar, failed component reconciliation or unavailable flow classification fails closed; no partial statistic is returned.
- Added deterministic orchestration tests using synthetic INR ledger and valuation fixtures.
- This is calculation-pipeline wiring only. Manual capture UI, a persisted calendar contract, export/reporting, broader financial acceptance cases and CI validation of the new commits remain outstanding.


## 2026-11-14 — Explicit daily-close calendar persistence (schema v12)

- Added `apps/dashboard/investment-drawdown-calendars.js` with an immutable, versioned and bitemporal calendar contract.
- Each calendar explicitly stores its scope, account (when applicable), currency, exact analysis window, recorded-at timestamp and ordered `expectedDailyCloseAt` timestamps. No weekdays, holidays, trading sessions or missing dates are generated.
- Calendar corrections are append-only: a new version supersedes one prior version, preserves its identity/scope/currency/window and has a later recorded-at timestamp.
- Added as-of selection by recorded-at cutoff. Missing or ambiguous calendars fail closed.
- Added SQLite schema v12 (19 workspace collections), transactional v11→v12 migration and a protected pre-v12 JSON recovery artifact. Existing schema-v11 workspaces receive an empty calendar collection; no historical calendar is fabricated.
- JSON backup/restore, private browser workspace state and SQLite save/restore/online backup now include the calendar collection. Legacy schemas v1–v11 remain accepted; legacy imports preserve existing calendars only when their account references remain valid.
- Added calendar contract and schema migration/backup round-trip tests. After correcting schema-v11 dashboard fixtures and browser smoke expectations, implementation head `a0fbbf8bcebb1056fac2b8d293a8bc2aca876265` passed CI #1831, Secret Scan #1625 and dashboard packaging #1067. Later commits are documentation-only.
- PR #453 remains open, draft and unmerged. No merge is authorized.

Delivered: private manual daily-close calendar authoring, persisted calendar selection in `analyzeInvestmentDrawdownSeries`, manual valuation snapshot capture/import, and paired pre-flow/post-flow boundary authoring tied to authoritative cash-ledger flow IDs. Browser smoke now verifies daily-close capture, paired cash-flow boundaries, demo/private isolation, and JSON/SQLite backup compatibility.

Completed on PR #453: independent hand-calculated end-to-end acceptance covers a same-time correction, multiple external flows, a scope-crossing transfer, fees, taxes, a fully closed position and missing daily-close fail-closed behavior. Private descriptive HTML and spreadsheet-safe CSV reports include scope, currency, methodology, analysis window, observed coverage, recorded-at cutoff, peak/trough/recovery, completeness evidence and unavailable reasons.

Remaining future scope: in-kind contributions/withdrawals and corporate actions require a separate ledger-model decision; they are not inferred or part of the current Option B contract.


## 2026-11-14 — Manual drawdown observation acquisition delivered

- Added `apps/dashboard/investment-drawdown-snapshot-workspace.js` and private-only manual capture/import UI.
- Supports explicit daily-close observations and paired pre-flow/post-flow observations. Flow choices are sourced from the authoritative cash-ledger classifier at the exact effective timestamp and recorded-at cutoff.
- Position values are calculated only from user-entered quantity × unit price; cash balances are explicitly entered. Every component records exact effective timestamp and manual source provenance.
- Completeness is derived from FIFO position quantities and cash roll-forward. Incomplete observations remain incomplete; no price, balance, position or missing observation is fabricated.
- Browser smoke verifies a ledger-reconciled daily close, paired contribution boundaries, demo/private isolation, and JSON/SQLite backup round-trips.
- Verified head `e91cfb79d557251c27b2a2a13914c463d773bde5`: CI #1854, Secret Scan #1648 and dashboard packaging #1090 passed.
- PR #453 remains open, draft and unmerged. Do not merge without explicit approval.

## 2026-11-14 — Drawdown acceptance and reporting delivered

- Added independent hand-calculated series acceptance for a corrected contribution, withdrawal, account-scope transfer, fees, taxes, a sale that closes the position and a missing expected daily close. The expected maximum drawdown is calculated independently from the fixture NAVs.
- Snapshot validation now rejects a valuation recorded before its effective timestamp.
- Added private-only descriptive HTML and CSV reporting with exact scope, currency, window, observed coverage, recorded-at cutoff, methodology, calendar provenance, peak/trough/recovery, per-snapshot completeness and unavailable reasons.
- HTML preview is sandboxed and contains no remote assets or scripts. CSV text cells are protected against spreadsheet formula injection. Report data and downloads are cleared/disabled when switching to demo mode or when source data changes.
- Browser smoke verifies manual capture, paired flow boundaries, report generation and HTML/CSV downloads, demo/private isolation, JSON backup/restore and SQLite persistence.
- Verified head `06b0c14bdef50f8550a92e67167a0e00bdd68b2c`: CI #1889, Secret Scan #1683 and dashboard packaging #1125 passed.
- PR #453 remains open, draft and unmerged. No merge is authorized.

## 2026-11-14 — IPM-04 performance analytics discovery

- Reviewed the existing investment transaction validator, FIFO position projection, cash-ledger reconciliation, per-currency XIRR, drawdown series orchestration, calculator and private reports.
- Recorded the supported-versus-missing capability matrix and the proposed historical period-comparison input/validation contract in `docs/architecture/IPM-04-PERFORMANCE-ANALYTICS-DISCOVERY.md`.
- Existing single-date portfolio review and historical flow-adjusted drawdown are supported; no second XIRR/drawdown formula is needed.
- A historical period return may be derived only from the first/last wealth-index points of a separately available drawdown analysis, with identical scope, currency, methodology and recorded-at cutoff. Each period must use its persisted explicit calendar; no automatic windows or missing observations.
- Transaction-to-position statement reconciliation, cost-basis adjustment events, corporate actions and in-kind flows remain separate gaps requiring explicit source/event contracts. No new metric, schema or accounting assumption was introduced in this discovery increment.
- Next: implement the pure comparison adapter against already validated drawdown analyses, with hand-calculated endpoint-return tests and fail-closed mismatch/unavailable handling. Keep the UI/report integration separate until the adapter contract is proven.


## 2026-11-14 — Historical period comparison adapter

- Added `apps/dashboard/investment-period-comparison.js`, a pure adapter over separately validated drawdown-series results. It does not acquire observations or recalculate daily returns.
- Period return is derived only from the existing first/last positive wealth-index values. Existing maximum drawdown and peak/trough/recovery fields are passed through unchanged.
- Enforces canonical timestamps, persisted calendar provenance, supported methodology, positive ordered endpoint values, matching scope/account/currency/recorded-at cutoff, unique labels and explicit unavailable reasons.
- Unavailable periods remain visible with null numeric statistics. Overlapping windows are allowed only with an explicit overlap flag; they are not described as disjoint/additive.
- Added independent tests for hand-calculated +25% and -10% endpoint returns, chronology/overlap, unavailable periods, mismatched provenance, malformed wealth-index values, calendar metadata and duplicate labels.
- This is the pure calculation/contract layer only. No UI, exports, schema, migration or actual financial data was added. CI is required to validate the pushed code.
- Next: inspect CI results, correct any issues, then add private-only period comparison workflow and safe HTML/CSV exports using the existing drawdown workspace patterns.


## IPM-08.3 — local dashboard dataset workflow (completed 2026-11-24)

- Explicit `PFO_BACKTESTING_ENABLED=true` opt-in initializes the separate catalog; disabled by default.
- Local list/integrity/import API plus CSV file-picker UI and explicit metadata JSON delivered.
- Request-size limit aligned with 64 MiB CSV cap and base64 envelope.
- Catalog list renders persisted counts and both SHA-256 evidence digests.
- Final head `265178639eb4d0d81a753da5ec883a743a273afe`: CI #2159, Secret Scan #1955, dashboard package/deploy #1242 all passed; 105 test files / 982 tests.
- Follow-up: retention/licensing and filesystem permission/threat-model review; keep provider and simulator work gated on explicit decisions.


## IPM-08.4 — managed backup and restore controls (completed 2026-11-25)

- Added local API/UI to create verified non-overwriting dataset backups and list managed bundles.
- Added restore by generated backup ID only; restore validates catalog, manifest and artifacts, and writes to fresh isolated catalog/artifact paths.
- Restore is a candidate only; active datasets are untouched. UI provides PowerShell/Bash commands to start against the restored candidate.
- CI #2160 passed (105 test files / 984 tests); Secret Scan #1956 and dashboard deploy #1243 passed on `e550989da792fdd1179cb93098add8a575d7ef0e`.
- Next: browser end-to-end coverage, retention policy, and carefully reviewed candidate activation design. No auto-deletion or auto-activation.
