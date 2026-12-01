# Mission 7 — Architecture map (grounded in main `5a008a48`)

> Status: current as of 2026-12-01, verified against the `5a008a48` tree.
> The root `ARCHITECTURE.md` is aspirational and stale (it describes
> `data/`, `reports/`, `templates/`, `.ai/` and an Application layer that do
> not exist in this shape); this document is the grounded reference for
> Mission 7. Do not follow the root doc where it conflicts with this map.

## 1. Repository layout

```
apps/
  dashboard/        Browser app: 99 plain-JS modules + index.html (32 nav views)
                    + tests/ ; runtime copies of built calculators/analytics/
                    reports under calculators-runtime/, analytics-runtime/,
                    reports-runtime/ (via scripts/dashboard/prepare-calculators.mjs)
  cli/              TS CLI (ledger-input, portfolio-input); no store wiring
packages/
  core/             Generic utilities (collections, configuration, domain,
                    errors, guard, logging, result, time). Used by models,
                    analytics, calculators. The shared kernel — do not fork it.
  models/           Domain types + validation (Money, family-wealth,
                    investments, portfolio, goals, snapshot, ...). No I/O.
  calculators/      Pure money math: NetWorth, Xirr, Cagr, CompoundGrowth,
                    FireReadiness, FireScenarioComparison,
                    RequiredFireContribution, GoalProgress, LoanAmortization,
                    ProgressiveTax, RiskAdjustedMetrics, AssetAllocation...
  analytics/        Analysis over validated inputs: FamilyWealthAnalysis,
                    InvestmentPerformanceAnalysis, PortfolioPerformance,
                    BenchmarkComparison, RiskAnalysis, GoalProgressAnalysis,
                    DiversificationAnalysis, CashFlowAnalysis...
  reports/          Renderers (HTML/CSV): DecisionSupportReport,
                    FamilyWealthReport, FireScenarioReport, PortfolioReport,
                    StatementLedgerComparison, reconciliation findings log...
  market-data/      Provider registry + NSE bhavcopy provider + freshness /
                    quality checks. NSE data is licenseStatus 'restricted'.
  backtesting/      Simulation engine (next-bar-open v2), decision-time
                    projection (TIME-007/UNI-007), paper portfolio, run
                    storage, dataset workspace/catalog, consolidated
                    holdings, walk-forward, AI advisory/harness, research
                    screening — AND FamilyOfficeStore (see §3).
  research/         Research engine + contracts + repository + validation.
                    Real code, zero importers (Agent 8 owns).
  charts/           Empty stub: `export {}`. Zero importers (Agent 6 owns).
  shared/           Empty stub: `export {}`. Zero importers.
  prompts/          Empty stub: `export {}`. Zero importers (Agent 8 owns).
scripts/
  dashboard/        The live server: serve.mjs (node:http, loopback-only),
                    workspace-database.mjs, paper-portfolio.mjs,
                    backtesting-run.mjs, operator-auth.mjs,
                    operator-session.mjs, prepare-calculators.mjs.
  build/ config/ internal/ maintenance/ security/ tests/
docs/
  architecture/     IPM-08 design docs (per-feature), Mission 7 map + contracts
  mission7/         Live mission board (BOARD.md)
  operations/       Backup/recovery, ledger reconciliation, run diagnostics
  product/          Discovery / monetisation drafts (not product specs)
```

Dependency direction (enforced by package.json, not by tooling):

```
dashboard (JS, runtime copies) ──► calculators / analytics / reports (dist)
scripts/dashboard ──► workspace-database (SQLite) + backtesting (dist)
backtesting ──► calculators, market-data, models, reports
reports ──► analytics, models
analytics ──► calculators, models
calculators ──► models
models ──► core
market-data ──► models
research ──► (nothing)          charts/shared/prompts ──► (nothing)
```

## 2. Runtime topology (what actually runs)

```
Browser (dashboard, loopback origin)
  │  localStorage is the PRIMARY store for dashboard user data
  │  (~20 keys: pfo-os.dashboard.private.v1, pfo-os.investment-*.v1,
  │   pfo-os.cash-flow*.v1, pfo-os.*goals*.v1, ... — see
  │   apps/dashboard/mission6-view-data.js MISSION6_STORAGE_KEYS)
  │  app.js saveWorkspaceToDatabase() serialises the workspace and
  │  PUTs it to the server (optimistic concurrency via expectedUpdatedAt)
  ▼
Server — scripts/dashboard/serve.mjs (node:http, 127.0.0.1 only)
  ├─ WorkspaceDatabase — SQLite, ONE table (workspace_snapshot JSON blob),
  │   schema v13, migrations v4→v13, WAL + synchronous=FULL.
  │   Routes: GET/PUT /api/v1/workspace, GET /api/v1/database/status,
  │   GET /api/v1/database/integrity, POST /api/v1/database/backup
  │   (online SQLite backup; no list/restore/delete).
  ├─ Backtest catalog — BacktestDatasetWorkspace (SQLite catalog +
  │   content-addressed artifacts, schema v1; backup bundle format v3,
  │   v1/v2 still restore). Routes under /api/v1/backtesting/*:
  │   datasets, integrity, import, runs, paper-portfolios (+ consolidated),
  │   backups, backup, restore (restore stages a verified candidate and
  │   returns restart commands; it does NOT switch the live workspace).
  └─ Operator auth — OFF by default. When enabled (env), every /api/v1/
     route needs Bearer token (≥32 chars) or a session cookie; plus a
     loopback-only request check on all API routes. Static files GET/HEAD.
  Dashboard JS is served as static files; calculators/analytics/reports
  reach the browser only as dist copies (prepare-calculators.mjs).
```

## 3. The three persistence planes (AD-M7-1)

| Plane | Store | Schema | Who writes | Who reads | Durable? |
|---|---|---|---|---|---|
| Browser workspace | localStorage `pfo-os.*.v1` | per-module JSON, unversioned keys | Dashboard modules (`*-workspace.js`) | Same modules | Per-browser only |
| Server snapshot | `WorkspaceDatabase`, `workspace_snapshot` | v13 JSON blob, migrations v4→v13 | `PUT /api/v1/workspace` (from browser) | `GET /api/v1/workspace`, backup | Yes, single-writer snapshot |
| Family-office relational | `FamilyOfficeStore` (`@pfo/backtesting`) | v3, WAL + FK + append-only triggers, migrations v1–v3 | **Nobody in production** | Its own tests only | Yes, unused |
| Backtest catalog | `BacktestDatasetWorkspace` | catalog v1; bundle v1–v3 | Server import/run/backup routes | Server routes, library | Yes |
| Family-wealth seam | `FamilyWealthStore` interface (`@pfo/models`) + in-memory adapter | Record v1 JSON | Tests / analysis only | `FamilyWealthAnalysis` | **No — in-memory only, by design note in the file** |

Consequences:

- There is **no single source of truth** for family data today. The
  browser workspace is the de-facto one; the server snapshot is a backup
  of it; the relational store is a parallel universe with no bridge.
- `FamilyOfficeStore` must be wired to the `FamilyWealthStore` seam
  (Agents 2/10) or explicitly retired — it must not remain a second
  unreferenced implementation. The migration path is: localStorage
  records → validated `FamilyWealthRecord` → durable store behind the
  seam, with the v13 snapshot kept as the compatibility bridge during
  migration. Do **not** silently switch the server to the relational
  store in Mission 7 without that bridge and a migration test.
- The backtest catalog stays separate: it is content-addressed research
  data, not family records. Do not merge it into the family store.

## 4. Package map — what lives where (and what does not belong)

- **Domain truth:** `@pfo/models` (types + validation). `@pfo/core`
  (generic kernel). Everything else consumes them.
- **Money math:** `@pfo/calculators` — pure functions over `Money`
  (integer paise). The dashboard's `financial-totals.js` is a separate
  float-based summation over legacy dashboard records; it is presentation
  aggregation, not a second net-worth implementation, but it must be
  reconciled to integer-paise inputs before any figure it produces is
  treated as canonical (Agents 4/6).
- **Analysis:** `@pfo/analytics` — takes validated inputs, returns
  results + reasons; never fetches data, never invents a value.
- **Reports:** `@pfo/reports` — rendering only (HTML/CSV, script-free).
- **Market data:** `@pfo/market-data` — provider registry, NSE bhavcopy
  (`licenseStatus: 'restricted'`), freshness/quality. The run-readiness
  gate (`@pfo/backtesting`) refuses any dataset whose `licenseStatus`
  is not `reviewed`.
- **Backtesting:** `@pfo/backtesting` — engine, projection, paper
  portfolio, runs, dataset workspace, walk-forward, AI harness. It also
  (incorrectly, historically) hosts `FamilyOfficeStore`,
  consolidated-holdings and the paper portfolio — domain code that
  belongs in `@pfo/models` / a portfolio package. **Do not move files in
  Mission 7**; record the target layering and let the coordinator plan
  the move (AD-M7-2).
- **Research:** `@pfo/research` — engine/contracts/repository/validation
  exist but nothing imports them. Agent 8 wires them to providers and
  the dashboard; until then they are dead code, not a capability.
- **CLI:** `apps/cli` — input parsers only; no store wiring.

## 5. Dashboard views (32 nav items) → owning workstream

Overview, Net worth, Financial records, History, FIRE planner,
Goal tracker, Cash flow, Loan calculator, Investment returns, Portfolio
overview, Family wealth, Investment ledger, Investment cash ledger,
Allocation targets, Look-through exposure, Exposure limits, Portfolio
drawdown, Historical comparison, Backtesting data, Simulation runs, Paper
portfolio, Statement reconciliation, Reconciliation findings log,
Correction proposals, Import management, Research, Return risk analysis,
Growth projection, CAGR calculator, Tax estimator, Reports,
Settings & data. (See `apps/dashboard/index.html:35-66`.)

Mapping to Mission 7 agents: 1 (contracts/board), 2 (accounts/import),
4 (portfolio/wealth), 5 (ledger/reconciliation), 6 (all views + E2E),
7 (FIRE/goals), 8 (research), 9 (backtesting/paper), 10 (settings/backup/
audit/security).

## 6. Duplication / disconnection register

| # | Finding | Verdict |
|---|---|---|
| DUP-1 | `FamilyOfficeStore` (relational, unused) vs `WorkspaceDatabase` (JSON blob, live) vs localStorage (live, browser) | **Not safe to delete either.** Decide the migration (AD-M7-1); Agents 2/10 own. |
| DUP-2 | `FamilyWealthStore` seam + in-memory adapter vs `FamilyOfficeStore` | Wire the seam to the durable store; keep the interface. |
| DUP-3 | `financial-totals.js` (float sums) vs `calculateNetWorth` (Money) | Different numeric domains; do not merge blindly. Agents 4/6 reconcile inputs to integer paise first. |
| DUP-4 | `@pfo/charts`, `@pfo/shared`, `@pfo/prompts` empty stubs | Reserved scaffolding for Agents 6/8. Do not delete, do not invent uses. |
| DUP-5 | `@pfo/research` real but unimported | Dead code until Agent 8 wires providers. Do not claim research works. |
| DUP-6 | `FamilyOfficeStore` / consolidated holdings / paper portfolio inside `@pfo/backtesting` | Wrong layer (AD-M7-2). Document; move only via coordinated plan. |
| DUP-7 | Root `ARCHITECTURE.md` vs this map | Root doc is stale/aspirational. This map governs Mission 7; root doc gets a pointer note (safe doc fix). |
| DUP-8 | Dashboard `*-workspace.js` × ~18 localStorage modules | One pattern, repeated per module — consistent, not duplicated logic. Consolidate only via the persistence migration (AD-M7-1). |
| DUP-9 | XIRR/CAGR referenced by analytics, backtesting and calculators | Single implementations in `@pfo/calculators` (`Xirr`, `Cagr`); others consume. No action. |
| DUP-10 | FIRE math in `@pfo/calculators` vs `GoalProgressAnalysis` (`@pfo/analytics`) vs `FireScenarioReport` (`@pfo/reports`) | Layered (math → analysis → render), not duplicated. No action. |

## 7. Workflows A–I → code paths (acceptance evidence)

- **A (family setup):** `FamilyOfficeStore` create member/institution/
  account (+ `FamilyWealthRecord` seam) → close/reopen → identical
  export; live server `PUT`/`GET /api/v1/workspace` across restart.
- **B (import + reconcile):** `InvestmentStatementImport` →
  `compareStatementToLedger` → `LedgerCorrectionProposal` approve/apply
  → re-import idempotent (see contracts doc §B).
- **C (family wealth):** `FamilyWealthAnalysis` over a validated
  `FamilyWealthRecord`; hand-computed figures in tests.
- **D (performance):** `InvestmentPerformanceAnalysis` /
  `PortfolioPerformance` + `calculateXirr`; benchmark comparison.
- **E (FIRE):** `FireReadiness` / `FireScenarioComparison` /
  `RequiredFireContribution` + `FireScenarioReport` /
  `DecisionSupportReport` (assumptions + not-guaranteed language).
- **F (research):** `@pfo/research` engine + provider (Agent 8);
  source + date on every claim.
- **G (paper + backtest):** `PaperPortfolio` + `runSimulation` via
  `POST /api/v1/backtesting/runs`; run-readiness gate refuses
  non-`reviewed` datasets.
- **H (backup + recovery):** backtest bundle v1–v3 create/list/restore
  (library + server, #504 fix); `FamilyOfficeStore` backup/restore
  (format v1, schema v3 — strict); `WorkspaceDatabase` online backup
  (no restore API — restore is manual file replacement, documented).
- **I (browser journey):** Agent 6 owns; library/server tests are not a
  substitute.

## 8. What Agent 1 did NOT change

No production behaviour was changed in this branch. The map, contracts,
board and acceptance suite are additive; the only code-level change is
the acceptance test suite plus a pointer note in the root
`ARCHITECTURE.md`. Persistence migration, package moves and provider
wiring belong to the owning agents and the integration coordinator.
