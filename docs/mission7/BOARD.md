# Mission 7 — Live board

> Owner: Sekhar. Starting main: `5a008a48` (verified 2026-12-01, 0 open PRs).
> Standing authorization: autonomous routine engineering; escalate only material
> financial assumptions, destructive operations, paid infrastructure, live
> trading, or irreversible changes.
>
> This board is maintained by Agent 1 (architecture / integration lead). It is
> the single coordination record: workstream status, dependencies, PR and test
> evidence. Update it when an agent reports; never report a workstream as done
> on the basis of a plan alone — PR + CI + test evidence required.
>
> Base evidence: Mission 6 handoff — main `9ecb0d4f` → `5a008a48`, PRs
> #496–#504 merged, full suite 175 files / 2014 tests, workflows A–E verified
> (A 11/11, B 21/21, C 20/20, D 17/17, E 21/21 after the #504 fix).

## Mission 7 — Closed (2026-12-01)

**PR #505 merged 2026-12-01 11:10:57Z by the owner (SRSekhar).** Merged as a
single commit `6f36572c` "Mission 7: productionize Personal Family Office OS"
(squash merge — sole parent `5a008a48`; the batch branch's own history is not
on main). Main `5a008a48` → `6f36572c`; diff 191 files, +37,435/−297, zero
`.github/workflows/` files in the merge; 0 open PRs at close.

Final verification on merged main (~16:50 IST): full suite **225 files /
2424 tests passed under IST**; product acceptance workflows A–I **13/13**;
CI on the final head `1ad737a1` (run 2273) — all 26 job steps passed
(Build, Secret Scan, Package success, Publish skipped). Handoff report:
`~/workspace/goals/personal-family-office-os-development/files/mission-7-final-handoff.md`.

Step-24 browser-smoke saga, for the record: the first failure was a
`networkidle` timeout in the FIRE-planner smoke; the `networkidle` → `load`
fix did **not** resolve it on re-run, disproving that theory. The real defect
was the SQLite recovery check omitting two schema-v14 collections
(`pfo-os.investment-statement-evidence.v1`,
`pfo-os.family-registry.v1`), so family-registry data survived the clear and
the app correctly showed no recovery prompt. Fixed in the smoke; CI green
afterwards. Lesson carried forward: a jsdom/local reproduction passing does
not prove a real-browser-only check, and a first theory must be re-tested,
not assumed.

**No genuine external integration is operational at Mission 7 close:** Kite
fixture-only, Alpha Vantage framework-only, no licensed provider, no broker,
AI local stub only. The mission's integration criterion is met only in the
qualified sense — implementations complete up to the external
permission/credential boundary, limitations demonstrated and documented.

All 10 workstreams below are `Merged` via PR #505. Known gaps carried into
Mission 8: ledger collections not persisted or backed up (templates, pending
queue, reconciliation history); no dashboard view for the portfolio snapshot
or account connections; no Agent 8 CHANGELOG entry (added 2026-12-01 by
Mission 8 Agent H); 4 workflow files (F4 pinning, Playwright wiring, hourly
fixes) never landed — owner-side route only.

## Mission 8 — Live board

> Owner: Sekhar. Starting main: `6f36572c` (verified 2026-12-01, 0 open PRs).
> Scope: persistence completion, production readiness & release hardening.
> Standing authorization as in Mission 7. Integration branch
> `integration/m8-batch`; PR #506. Workflow files are NOT in the PR —
> owner-side patch `~/workspace/m8-workflows.patch` only.

| # | Workstream | Status | Branch | Evidence |
|---|---|---|---|---|
| A | Ledger persistence (v15) | Complete, integrated | `m8/ledger-persistence` c6151482 | Suite 229/2488 under IST on branch |
| B | Backup / restore (v15 + bundle v4) | Complete, integrated | `m8/backup-restore` aebdf0cf | Suite 228/2492 under IST; 9-step acceptance all pass |
| C | Dashboard views + E2E journey | Complete, integrated | `m8/dashboard` 1532d411 | Suite 230/2477 under IST; HTTP journey passes |
| D | GitHub workflows (F4) | Complete, owner-side only | `m8/workflows` ae2a580c | Patch `~/workspace/m8-workflows.patch` (383 lines, applies cleanly); 4 workflow files NOT in PR #506; journey networkidle fix + route doc ARE in PR #506 |
| E | Investment data consistency | Complete, integrated | `m8/consistency` da9d849d | Suite 227/2435 under IST; fixed real ×100 snapshot unit bug |
| F | Integration readiness | Complete, integrated | `m8/integrations` 2d57d6f9 | Suite 228/2459 under IST; `GET /api/v1/integrations/status` |
| G | Security & reliability | Complete, integrated | `m8/security` 6afdb768 | Suite 226/2439 under IST; re-checks done at integration |
| H | Docs & tech debt | In progress | `m8/docs-debt` | This board, Mission 7 CHANGELOG entries, BACKLOG, dead-code review |

**Integration (coordinator):** merged A, B, C, E, F, G (+ D's non-workflow
files) onto `integration/m8-batch`; remote head `dae66576` on `m8/batch`;
93 files, +15,199/−353; full suite **242 files / 2634 tests passed under
IST**, A–I 13/13, tsc/ESLint clean, HTTP journey passes. Money-units conflict
resolved in favour of E (C's snapshot adapter double-converted; fix
`1e706c09`). One CI failure fixed on the branch: bare `@pfo/*` imports
outside vitest alias scope (fix `7a41cf56`).

**Current status (2026-12-01 ~21:02 IST): Mission 8.1 MERGED (PR #508).**
Merge commit `ee2e6a74` (main `5499134a` → `ee2e6a74`), final PR head
`5f273aed` (7 files, +420/−42). Final verification on the integrated
branch: full suite **242 files / 2637 tests passed under IST**, A–I
13/13, tsc clean, HTTP journey passes. CI on the PR (run 46679303107):
Build ✓ — steps 24, 25 and 26 (all three browser smokes) **success**,
the first green browser-smoke run since the Mission 8 merge; Secret
Scan ✓. The step-24 root cause was the stale `/25 collections/i`
assertion (description said 20); the authoritative count is 28 and the
smoke now derives it from the backup response. The 4 workflow files
are NOT in this merge — owner-side patch `~/workspace/m8.1-workflows.patch`
(177 lines, +94/−6) still pending; the App still lacks `workflows`
permission (403 re-probed in Mission 8.1). Mission 8.1 docs land as a
follow-up PR from merged main.

**Open owner decisions (unchanged from the Mission 7 register, plus one):**
sub-paise rounding policy (new — snapshot fails closed on fractional paise);
corporate-action storage/UI; NSE permission / licensed vendor (D-M6-MD-1);
Kite credentials (D-M7-AC-1); licensed market-data provider; GitHub App
`workflows` permission for F4; retention/restore activation; auth; walk-forward
thresholds; lot/tick rules; fractional shares; short-sale assumptions; AI
provider/cost; broker credentials.

## Workstreams

| # | Workstream | Owner | Status | Depends on | Branch / PR | Test evidence |
|---|---|---|---|---|---|---|
| 1 | Product architecture & integration lead | Agent 1 | Merged | — | `m7/architecture` / #505 | Acceptance suite 13/13 (workflows A–I); full suite 176 files / 2027 tests on branch |
| 2 | Real-world financial account integrations | Agent 2 | Merged | 1 (contracts), 5 (ledger) | `m7/account-integrations` / #505 | 71 new tests; full suite 183/2085 on branch (1 known contention flake, 7/7 standalone) |
| 3 | Licensed market-data platform | Agent 3 | Merged | 1 (contracts), 9 (licensing gate) | `m7/marketdata-platform` / #505 | 34 new tests; full suite 179/2048 on branch (2 known contention flakes, 7/7 standalone) |
| 4 | Complete investment portfolio management | Agent 4 | Merged | 1 (contracts), 2 (accounts) | `m7/portfolio` / #505 | 29 new tests; full suite 179/2043 on branch |
| 5 | Complete financial ledger & reconciliation | Agent 5 | Merged | 1 (contracts) | `m7/ledger` / #505 | 58 new tests; full suite 182/2072 on branch |
| 6 | Financial dashboard & UX + browser E2E | Agent 6 | Merged | 1 (contracts), 4, 5, 7 | `m7/dashboard` / #505 | 19 product areas with coherent UI; HTTP journey passed locally |
| 7 | FIRE, financial planning & decision support | Agent 7 | Merged | 1 (contracts), 4 | `m7/fire-planning` / #505 | 40 new tests; full suite 179/2054 on branch |
| 8 | Investment research & AI architecture | Agent 8 | Merged | 1 (contracts), 3 (market data) | `m7/research-ai` / #505 | `@pfo/ai` stub end-to-end; research metrics/provenance/thesis |
| 9 | Paper portfolio & backtesting | Agent 9 | Merged | 1 (contracts), 3 (licensing) | `m7/backtesting` / #505 | 45 new tests; full suite 179/2059 on branch |
| 10 | Security, reliability, release & operations | Agent 10 | Merged | 1 (contracts), all | `m7/security-ops` / #505 | Health/ready endpoints, audit log, backup verification |

Status values: `Launched` (agent running, nothing landed) · `In progress` ·
`In review` (PR open, CI pending) · `Merged` (PR merged, CI green on head) ·
`Blocked` (owner decision / external permission — name it).

## Integration sequence

Land in this order so each PR's diff narrows and later work builds on
earlier contracts:

1. **Agent 1 — architecture & contracts** (`m7/architecture`): architecture map,
   cross-package contracts, persistence-routing decision, product acceptance
   suite (workflows A–I, library/server level). No production behaviour change.
2. **Agent 10 — security/ops foundations** that others depend on (migration
   runner, health endpoints, F4 alternative) — coordinate with Agent 1.
3. **Agents 2, 3, 5** — provider framework, licensed market-data platform,
   ledger hardening (all behind the Agent 1 contracts; no live credentials).
4. **Agents 4, 7, 8, 9** — portfolio, FIRE, research/AI, paper/backtesting on
   top of 2/3/5.
5. **Agent 6 — dashboard & browser E2E** last for each feature slice, verifying
   the journeys through the real UI.
6. **Agent 1 — release candidate**: re-run the full product acceptance suite
   on the integrated main, verify workflows A–I, deliver the final handoff.

## Acceptance workflows → owners

| Workflow | Owner(s) | Evidence required |
|---|---|---|
| A — Set up a family office | 1, 2, 6 | Profile + members + accounts + assets/liabilities survive restart |
| B — Import and reconcile investments | 5, 2, 6 | Real-format CSV, mapping, duplicates, preview, idempotent re-import |
| C — Understand family wealth | 4, 6 | Net worth independently verified, ownership-adjusted, drill-down |
| D — Understand investment performance | 4, 9, 6 | Cost/value, realized/unrealized, XIRR/CAGR, benchmarks |
| E — Plan financial independence | 7, 6 | Goal, corpus, contributions, scenarios, decision-support report |
| F — Research an investment | 8, 3, 6 | Source-attributed report, facts vs interpretation separated |
| G — Paper portfolio & backtest | 9, 3, 6 | Eligible dataset only, licensing validated, export, persisted |
| H — Backup & disaster recovery | 10, 1 | Backup → isolated restore → records + audit history verified; v1/v2/v3 compat |
| I — Browser-based product journey | 6 | Critical journeys through the real UI (not library tests) |

## Architecture decisions (Agent 1)

Recorded in `docs/architecture/mission7-architecture-map.md` and
`docs/architecture/mission7-contracts.md`. Headline findings on main `5a008a48`:

- **AD-M7-1 — Three persistence planes, none unified.** (a) Browser
  localStorage (`pfo-os.*.v1`, ~20 keys) is the live dashboard's primary
  store. (b) `WorkspaceDatabase` (SQLite, JSON-blob snapshot, schema v13) is
  the server-side snapshot the dashboard syncs to (`PUT /api/v1/workspace`,
  optimistic concurrency). (c) `FamilyOfficeStore` (relational, schema v3,
  WAL + FK + append-only triggers) exists but has **no production caller** —
  only its package index re-export and its own tests. The backtest catalog
  (`BacktestDatasetWorkspace`) is a fourth, separate store. Mission 7 must
  not create a fifth store; the migration path (localStorage → relational
  store, with the snapshot as the compatibility bridge) is a cross-agent
  decision for Agents 1/2/10 — not a silent rewrite.
- **AD-M7-2 — Family-office domain lives in the wrong package.**
  `FamilyOfficeStore`, consolidated holdings and the paper portfolio live in
  `@pfo/backtesting`, while the domain models live in `@pfo/models`. Do not
  move files in Mission 7 without a coordinated plan; document the target
  layering instead.
- **AD-M7-3 — Empty placeholder packages.** `@pfo/charts`, `@pfo/shared`,
  `@pfo/prompts` are `export {}` stubs with zero importers; `@pfo/research`
  has real code but zero importers. Reserved for Agents 6/8 — do not delete,
  do not invent uses.
- **AD-M7-4 — Licensing gate is `reviewed`-only.** The run-readiness gate
  refuses any dataset whose `licenseStatus` is not `reviewed`; the
  Mission 7 eligibility states (`licensed_for_display`,
  `licensed_for_analysis`, `licensed_for_backtesting`, `permission_required`,
  `restricted`, `unknown`) are defined in the contracts doc and must be
  implemented by Agent 3 / enforced by Agent 9 — display eligibility must
  never imply backtest eligibility.
- **AD-M7-5 — No delete/prune/expire APIs.** Keep-all retention continues.
  Backup formats v1/v2/v3 remain restorable.

## Owner decisions & external dependencies (register)

| # | Decision | Impact | Safe default | Owner action needed |
|---|---|---|---|---|
| D-M7-1 | Licensed market-data provider + permitted usage | Which datasets may be displayed / analysed / backtested | NSE bhavcopy stays `restricted`; no backtest use | Choose/approve a vendor, or grant NSE written permission |
| D-M7-2 | BSE / intraday scope | Data coverage | NSE daily 1d only | Scope decision |
| D-M7-3 | NSE permission for simulation datasets | Backtest legality | Refuse restricted datasets | NSE written permission or licensed vendor |
| D-M7-4 | GitHub App `workflows` permission (F4) | CI/workflow automation | Owner-side dispatch / manual fallback (Agent 10) | Grant permission or approve token route |
| D-M7-5 | Retention / restore activation D1–D8 | Backup lifecycle | Keep-all; restore stages a verified candidate only | Approve a retention policy |
| D-M7-6 | Auth decisions D-1, D-3–D-6 | Dashboard gate | Gate off by default; secure defaults | Accept the operator-token gate? |
| D-M7-7 | Walk-forward stability thresholds D1–D7 | Strategy validation | Flag-only, caller-supplied, no defaults | Choose thresholds |
| D-M7-8 | NSE lot/tick values | Order policy | Fail closed without source + effective date | Provide values / source |
| D-M7-9 | Fractional-share permission | Order policy | Rejected by default | Explicit permission |
| D-M7-10 | Short-sale borrow / margin rules | Order policy | Shorts rejected, no opt-in | Borrow/margin rules |
| D-M7-11 | AI provider / model / operating cost | Research & advisory | Provider abstraction, no paid activation | Approve provider + budget |
| D-M7-12 | Broker credentials / read-only API access | Account sync | Connector framework + contract tests only | Credentials or approved sandbox |

- 2026-12-01 ~16:50 IST — **Mission 7 closed.** PR #505 merged by the
  owner; main `5a008a48` → `6f36572c` (single commit, squash merge). Final
  verification on merged main: full suite 225 files / 2424 tests passed under
  IST, acceptance A–I 13/13, CI run 2273 all 26 steps passed. All 10
  workstreams Merged. No genuine external integration operational (Kite
  fixture-only, Alpha Vantage framework-only, AI stub only). Handoff report
  delivered; see "Mission 7 — Closed" above.
- 2026-12-01 ~18:51 IST — **Mission 8 integration done, PR #506 open.**
  Branches A–G integrated onto `integration/m8-batch`, remote head `dae66576`,
  93 files +15,199/−353, full suite 242/2634 under IST, A–I 13/13. CI red on
  step 24 "Verify FIRE planner in a real browser" (run 46652213938); blocked
  on the owner reading the failing line from the admin-only job log. See
  "Mission 8 — Live board" above. Agent H (docs/debt) in progress on
  `m8/docs-debt`.
- 2026-12-01 ~19:28 IST — **PR #506 MERGED by the owner (merge commit
  `90289f66`, main `6f36572c` → `90289f66`).** Final verification on merged
  main: full suite 242/2634 under IST, HTTP journey passes, tsc clean. CI on
  merged main: Deploy ✓, Secret Scan ✓, CI step 24 still failing (run
  46662112615) — open follow-up. Agent H docs land as a follow-up PR from
  merged main.
- 2026-12-01 ~21:02 IST — **Mission 8.1: PR #508 MERGED (merge commit
  `ee2e6a74`, main `5499134a` → `ee2e6a74`).** FIRE smoke stale
  collection-count fix (25/20 → 28, derived from the backup response),
  journey evidence kept on failure, two new regression tests (populated
  28-collection backup round-trip; ledger audit events), workflow route doc
  updated. Final verification on the integrated branch: full suite 242/2637
  under IST, A–I 13/13. CI on the PR (run 46679303107): Build ✓, steps 24,
  25, 26 (all three browser smokes) success — first green since the Mission 8
  merge; Secret Scan ✓. Workflow files NOT in the merge — owner-side patch
  `~/workspace/m8.1-workflows.patch` (177 lines, +94/−6) still pending; the
  App still lacks `workflows` permission (403 re-probed). Mission 8.1 docs
  land as a follow-up PR from merged main.

## Update log

- 2026-12-01 ~10:00 IST — Board seeded by Agent 1 on main `5a008a48`.
  Workstreams 1–10 launched; no PRs landed yet.
- 2026-12-01 ~10:30 IST — Agent 1 acceptance suite green on branch
  `m7/architecture`: `tests/product-acceptance/workflows-a-i.test.mjs`,
  13/13 tests covering workflows A–I at library/server level (browser E2E
  stays with Agent 6). Hand-computed fixtures verified: family verified net
  worth 3,500,000 paise (actual 3,000,000 + beneficial 500,000, split not
  double-counted), XIRR exactly 0.10, benchmark alpha 3.18%, EXEC-001 run
  final 990,000 paise (−1%), FIRE base case not on track.
- 2026-12-01 ~10:40 IST — Agent 1 full suite green on branch
  `m7/architecture`: 176 files / 2027 tests passed (main `5a008a48` was
  175/2014; +1 file, +13 tests = the acceptance suite). No other agent
  reports received yet; all workstreams 2–10 remain `Launched`.
- 2026-12-01 ~10:45 IST — Agent 1 domain-API inspection (workflows B–G)
  report received and cross-checked against the committed acceptance
  suite: no contradictions, no suite changes required. Corroborated:
  Money amounts in rupees with no `fromPaise` factory (suite divides by
  100 inline, per repo convention); two-step statement import; comparison
  match priority and `differencePaise = statement − ledger`; correction
  lifecycle; family-wealth verified/estimate split and ownership split;
  XIRR ACT/365; FIRE calculator→report `input`→`assumptions` rename and
  the verbatim "not guaranteed" language; research ports +
  `FileResearchRunRepository` only (no real provider) with exact-request
  idempotency; paper `placeOrder`/`advanceTo` with no `buy()`/`sell()`;
  licensing refused in two places (validator throw + gate error finding)
  for any non-`reviewed` status. Flags carried forward: NSE `restricted`
  marking is a caller convention, not code (no function sets it); family
  XIRR is structurally unavailable; `DecisionSupportReport` needs a
  `PortfolioAnalysis` input whose exact shape was not inspected — open
  gap for Agent 7. Still no reports from Agents 2–10.
