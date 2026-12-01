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

## Workstreams

| # | Workstream | Owner | Status | Depends on | Branch / PR | Test evidence |
|---|---|---|---|---|---|---|
| 1 | Product architecture & integration lead | Agent 1 | In progress | — | `m7/architecture` / — | Acceptance suite 13/13 (workflows A–I); full suite 176 files / 2027 tests on branch |
| 2 | Real-world financial account integrations | Agent 2 | Launched | 1 (contracts), 5 (ledger) | — | — |
| 3 | Licensed market-data platform | Agent 3 | Launched | 1 (contracts), 9 (licensing gate) | — | — |
| 4 | Complete investment portfolio management | Agent 4 | Launched | 1 (contracts), 2 (accounts) | — | — |
| 5 | Complete financial ledger & reconciliation | Agent 5 | Launched | 1 (contracts) | — | — |
| 6 | Financial dashboard & UX + browser E2E | Agent 6 | Launched | 1 (contracts), 4, 5, 7 | — | — |
| 7 | FIRE, financial planning & decision support | Agent 7 | Launched | 1 (contracts), 4 | — | — |
| 8 | Investment research & AI architecture | Agent 8 | Launched | 1 (contracts), 3 (market data) | — | — |
| 9 | Paper portfolio & backtesting | Agent 9 | Launched | 1 (contracts), 3 (licensing) | — | — |
| 10 | Security, reliability, release & operations | Agent 10 | Launched | 1 (contracts), all | — | — |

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
