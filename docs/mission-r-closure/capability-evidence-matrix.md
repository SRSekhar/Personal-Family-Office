# Mission R Closure — Capability Evidence Matrix (Slice C)

Baseline: `main` `a99cc39b74079ff4fa0af9f3fbb68c71ca8c5c59`, PRs
#621–#629 merged, only open PR #620 (Dependabot dev-deps; Build failed
run `52227701373`, Secret Scan success — cause not inspected here).
Evidence is from source inspection of the local tree, not docs alone.
Companion narrative: `baseline-audit.md`.

Classes: **VERIFIED COMPLETE** (reachable execution path + persistence
where stateful + tests + disclosed limits) · **PARTIALLY COMPLETE**
(real tested code, missing product link) · **OWNER-GATED** (fail-closed
at owner/credential/licence boundary) · **NOT DELIVERED**.

Test counts are test-file case counts from source or the targeted
IST run (18 files / 233 tests passed, 2026-12-28); `~` = grep count,
exact where the targeted run reported it.

## Quant / backtesting / paper

| Capability | Class | Source / entry points | Persistence | Execution path / dashboard | Tests | Security / limitations |
|---|---|---|---|---|---|---|
| Indicator library (SMA/EMA/RSI/MACD/BB/ATR/ADX/VWAP/momentum/ROC/vol/OBV…) | PARTIALLY COMPLETE | `packages/backtesting/src/indicators.ts` (588L), exported via package index | n/a (pure) | No direct consumer; reachable only through indicator conditions in API-submitted strategy definitions. No indicator UI/API | `indicators.test.ts` 17 | Explicit params, warm-up `null`, absent volume throws. Library-only as a user capability |
| Indicator conditions + strategy definitions | PARTIALLY COMPLETE | `indicator-conditions.ts`, `strategy-definition.ts` (`validate/compileStrategyDefinition`) | Definition is caller JSON; not stored by dashboard | Server run route accepts `strategyDefinition` (`scripts/dashboard/backtesting-run.mjs`); dashboard UI is raw-JSON explicit-orders only — no strategy builder | 12 + ~35 (definition/sizing) | Tri-state warm-up; decision-time projection only. API-only product path |
| Append-only strategy registry | PARTIALLY COMPLETE | `strategy-registry.ts` (`StrategyRegistry`, `serialize/deserializeStrategyRegistry`) | Serializable `strategy-registry-v1` JSON, but stored nowhere; no backup coverage | No consumer outside tests + manifest module; no UI/API/CLI | 9 | Digest-unique, lifecycle replay, tamper fails closed. Orphan persistence format |
| Simulator (next-bar-open, costs, quantity policies, eligibility) | VERIFIED COMPLETE | `simulation.ts`, `decision-time-projection.ts`, `quantity-policies.ts`, `dataset-eligibility.ts` | Runs stored immutably (below) | `POST /api/v1/backtesting/runs`; dashboard run screen + report/CSV/HTML export | `simulation.test.ts` ~44 + eligibility ~29 + projection ~18 | Eligibility enforced pre-run; shorts rejected; fractional opt-in labelled; INR-only at dashboard boundary |
| Equity curve / drawdown path / cost drag / Calmar | PARTIALLY COMPLETE | `equity-curve.ts` (`buildEquityCurve`, `computeCostDrag`) | Derived from run records; not stored | No consumer. Dashboard quant screen draws its own geometry from stored decisions instead | 11 | Reconciles with run metrics; malformed valuations throw. Duplicate presentation logic in dashboard |
| Run metrics / benchmark metrics / trade statistics | VERIFIED COMPLETE | `run-metrics.ts`, `benchmark-metrics.ts` | Inside stored run records | Surfaced in run report + quant screen metric rows | ~16 + ~17 | Explicit rates/benchmark only; beta/correlation deliberately not estimated |
| Run storage, integrity, comparison | VERIFIED COMPLETE | `run-storage.ts`, `run-workspace.ts`, `run-comparison.ts`, `storage.ts` (datasets) | SQLite catalog + artifacts; backup/restore routes | `GET /runs`, `/runs/compare`, `/runs/:id`, `/datasets`, `/import`, `/integrity`, `/backup(s)`, `/restore`; run-history UI | ~26 + ~10 + ~54 (storage) | SHA-256 ids, tampered runs fail verification, no delete API |
| Strategy-run manifests / version comparison | PARTIALLY COMPLETE | `strategy-run-manifest.ts` | Manifest format only; not written by server | No consumer outside tests | 12 | Provenance-complete design, unwired |
| Walk-forward, ranking, stability | PARTIALLY COMPLETE | `walk-forward.ts`, `walk-forward-ranking.ts`, `walk-forward-stability.ts` | None | No UI/API/CLI consumer; dashboard only mentions it in a disclaimer | ~36 + ~11 + ~12 | OOS embargo enforced in engine; stability thresholds owner-unruled |
| Research screening | PARTIALLY COMPLETE | `research-screening.ts` (`screenInstruments`) | None | No consumer outside tests | ~15 | Eligibility-aware; library-only |
| Paper portfolio lifecycle | VERIFIED COMPLETE (in-memory scope) | `paper-portfolio.ts`, `paper-reporting.ts`, `scripts/dashboard/paper-portfolio.mjs` | **In-memory only** — restart discards accounts (disclosed); snapshot format exists (`paper-portfolio-snapshot.ts`) but dashboard does not persist accounts | `POST/GET /paper-portfolios`, orders/cancel/advance/report/consolidated; paper UI + report | ~19 + ~12 + ~17 + server tests | Never touches household ledger; explicit costs/tax; INR-only; max 100 accounts/session |
| Paper pre-trade risk, pause/kill, breach alerts, idempotent orders | PARTIALLY COMPLETE | `paper-risk.ts` integrated into `PaperPortfolio` | Trading state not persisted across snapshot restore | **Unreachable from dashboard**: create whitelist has no `riskLimits`; order input has no `clientOrderId`; no pause/kill/assessment routes; quant screen discloses limits unavailable | 19 | Fail-closed caps, exact bps math; UTC-day loss baseline; gapping fills breach post-fill (alerted); no limit/stop orders |
| Quant dashboard screen (Day 9B) | VERIFIED COMPLETE (presentation scope) | `apps/dashboard/backtesting-quant-screen.js` | Reads stored runs/paper payloads | Consumed by run, run-history, paper modules | 9 | `textContent`-only; unavailable disclosed, never estimated; descriptive shares labelled |

## AI intelligence / workforce / providers

| Capability | Class | Source / entry points | Persistence | Execution path / dashboard | Tests | Security / limitations |
|---|---|---|---|---|---|---|
| Financial context / evidence layer (Day 5) | PARTIALLY COMPLETE | `packages/ai/src/financial-context.ts` (`buildFinancialContext`, `selectContextSections`) | None — no serialize/persist; dashboard stores no built context | **No consumer** outside tests. AI command centre mirrors vocabulary; all 7 sections render Missing | 27 | Integer paise, provenance-required, fact/assumption/estimate separated, stale flagged. Engine without a caller |
| Anomaly detection + AI report validation (Day 5) | PARTIALLY COMPLETE | `packages/ai/src/anomaly-report.ts` (`runAnomalyScan`, `validateAiReport`) | None | **No consumer**; command centre lists kinds/severities only | 35 | Explicit thresholds, missing-data warnings, `[evidence:id]` citation enforcement. Never run on household data in product |
| AI workforce registry/tasks/permissions/audit (Day 6) | PARTIALLY COMPLETE | `packages/ai/src/workforce.ts` (`createWorkforce`, 15 roles) | **In-memory only**, no serialize/parse, no backup | **No consumer**. Workforce command centre mirrors roles; all agents Disabled, tasks/audit "not recorded"; cannot enable/start/approve | 31 | Read-only defaults; write/paid/trade need recorded approval; suspension blocks running tasks. Orchestrator with nothing to orchestrate |
| AI + workforce command centres (Day 9C) | PARTIALLY COMPLETE | `apps/dashboard/ai-command-centre.js`, `workforce-command-centre.js`, mounted by `ai-explanation-workspace.js` | Reads AI research records + provider selection (both persisted, backup-covered) | Self-mounted sections + nav after Research; not in `index.html`/`app.js` inventory | 7 + 5 | Zero network, `textContent`-only, paid-gated disclosure; mirror drift guarded only by substring tests |
| AI explanation generation (local/Ollama) | VERIFIED COMPLETE | `ai-explanation-producer.js`, `ai-explanation-workspace.js`, `scripts/dashboard/ollama-proxy.mjs` | `pfo-os.ai-research-records.v1`, backup-covered (`backup.js`) | Dashboard form; `POST /api/v1/ai/ollama/generate` | dashboard + proxy tests | Private-workspace only; fabrication/citation guard on save; Ollama env-enabled + loopback-pinned; hosted refused in dashboard |
| Provider switcher + gates (Gemini/Muse/Claude/local/Ollama/Bedrock) | OWNER-GATED | `packages/ai/src/provider-selection.ts` + dashboard mirror `ai-provider-selection.js`; `providers.ts`, `enablement.ts`, `client.ts`, `usage.ts`, `logging.ts`, `retry.ts`, `registry.ts`, `operations.ts` | Selection `pfo-os.ai-provider-selection.v1`, backup-covered; credential fields refused | Switchable in dashboard, Muse selected; package providers have no production caller | ~17 providers + selection/enablement/usage/etc. | Triple gate (owner approval + spend limit + env key); pinned Claude/Gemini endpoints; selection ≠ activation; subscription tokens ≠ API credits. Paid activation needs key + pricing/data/spend approval |
| AI advisory / provider evaluation harness (backtesting pkg) | PARTIALLY COMPLETE | `ai-advisory.ts`, `ai-provider-evaluation.ts`, `ai-provider-harness.ts` | None | No dashboard/server consumer | ~13 + ~15 + ~14 | Ungrounded-reference and trade-language checks; library-only |

## Automation

| Capability | Class | Source / entry points | Persistence | Execution path / dashboard | Tests | Security / limitations |
|---|---|---|---|---|---|---|
| Event registry (Day 8) | PARTIALLY COMPLETE | `packages/automation/src/event-registry.ts` (7 default events) | None | **No producer/consumer** in product; import/backup/drift events never emitted | (shared) 7 | Unregistered/undeclared payload fails closed |
| Workflow executor + bounded retries | PARTIALLY COMPLETE | `workflow.ts` (`defineWorkflow`, executor) | Run records not persisted | No host runs workflows; no UI/API | 7 | Unknown handler refuses pre-run; failure = local alert record only |
| Scheduled-job contracts | PARTIALLY COMPLETE | `scheduled-jobs.ts` (`nextRunAfter`, `jobDueState`) | None | Computes due state only; **no scheduler fires jobs** (backup-verification cron script is separate, pre-existing) | 4 | Fixed UTC offset, no tz database; overlap/misfire are host obligations |
| Alert rules | PARTIALLY COMPLETE | `alert-rules.ts` (drift/stale/import/backup) | Alert records not persisted | Never evaluated on real observations; no alert UI | 5 | Missing evidence alerts; external channels refused |
| Hash-chained audit history | PARTIALLY COMPLETE | `audit-history.ts` | Serialize/parse exists; stored nowhere | Only workflow executor optionally writes it | (shared) 7 | SHA-256 chain, tamper refused, never repaired |
| External alert delivery (email/push/webhook) | NOT DELIVERED (by design) | `contracts.ts` `requireLocalChannel` refuses non-local | n/a | n/a | covered in alert tests | OWNER-GATED if ever wanted: needs owner-approved channel integration |
| Quant event backlog (`indicator.computed`, `signal.evaluated`, `run.*`, `ai.commentary-attached`, `risk.cap-breached`) | NOT DELIVERED | Backlog table in `docs/architecture/MISSION-R-QUANT-PLATFORM.md` only | None | None | None | Type/backlog only; explicitly not delivery per its own contract |

## Research / planning / wealth / risk

| Capability | Class | Source / entry points | Persistence | Execution path / dashboard | Tests | Security / limitations |
|---|---|---|---|---|---|---|
| Household wealth core (family, ledger, cashflow, goals, consolidated analytics, drill-down) | VERIFIED COMPLETE | `packages/models`, `analytics`, `calculators`, `reports`; `apps/dashboard/app.js` + workspaces | SQLite workspace payload; backup/restore | Full dashboard (61 nav destinations) + server routes | Extensive (348 test files repo-wide) | Integer paise; stale/missing disclosed; private vs sample workspace |
| FIRE planning + scenario compare + records | VERIFIED COMPLETE | `FireSimulator.js` runtime, `fire-simulator-workspace.js`, `fire-simulation-records.js` | `pfo-os.fire-simulation-records.v1`, backup-covered | Dashboard FIRE screens | workspace + records tests | No assumed return/inflation/withdrawal (empty prefills); labelled simulation; >45d staleness policy unruled |
| FIRE withdrawal/inflation simulation (Day 7) | PARTIALLY COMPLETE | `packages/calculators/src/FireWithdrawalSimulation.ts` (`simulateRetirementWithdrawal`) | None | Runtime file copied by prepare script, imported by nothing; not in `EXPECTED_RUNTIME_MODULES` | ~calculator tests | Library-only; dead runtime payload |
| Portfolio risk & concentration | VERIFIED COMPLETE | `packages/analytics/src/PortfolioRiskSummary.ts` → `portfolio-risk.js`/`portfolio-risk-workspace.js` | Derived from workspace data | `#portfolio-risk` dashboard section | `portfolio-risk.test.js` + analytics tests | Classification-master based; unclassified disclosed |
| Portfolio overlap (Day 7) | PARTIALLY COMPLETE | `packages/analytics/src/PortfolioOverlapAnalysis.ts` | None | Copied to runtime, unimported, unpinned | analytics test file | Library-only |
| Watchlist + thesis revisions (Day 7) | PARTIALLY COMPLETE | `packages/research/src/watchlist.ts`, `thesis.ts` | Versioned serialize/parse; stored nowhere, no backup | No UI/API/CLI | 10 + (shared) 6 | Staleness policy explicit; orphan persistence format |
| Peer comparison (Day 7) | PARTIALLY COMPLETE | `packages/research/src/peers.ts` (`comparePeers`) | None | No UI/API | (shared) 10/6 | Caller-supplied metrics; missing stays missing, no ranking judgement |
| Research engine/report/records/recommendations | PARTIALLY COMPLETE | `packages/research/src/engine.ts`, `report.ts`, `research-records.ts`, `advisory-recommendation.ts`, `metrics.ts`, `provenance.ts` | Dashboard AI research records persisted + backup-covered; file repository used in acceptance tests | No research-run UI; explanations/recommendations surface via AI screen | ~70 across 9 files | Evidence/claim validation; duplicate eligibility implementation vs `market-data` (drift risk) |
| Market Intelligence Lab | PARTIALLY COMPLETE | Dashboard mirror `market-intelligence-lab.js` + workspace; package `packages/market-intelligence` (no consumer) | `pfo-os.market-intelligence-lab.v1`, backup-covered | Dashboard lab screen, synthetic registry only | lab + package tests (~14 + ~18) | Consent records, quarantine on revoke/expire, private Telegram refused; live/RSS/X/Telegram ingestion OWNER-GATED (consent + source approval) |
| Tax estimation / tax lots | PARTIALLY COMPLETE | `TaxLotAnalysis`, `tax-estimator.js`, progressive-tax calculators | Derived; rules configurable/versioned | Dashboard tax screens | analytics + dashboard tests | OWNER-GATED: tax-rule confirmation outstanding; bonus-lot date inheritance is labelled assumption |
| Corporate actions | PARTIALLY COMPLETE | `investment-corporate-actions.js`, models collection, ledger routes | Persisted, backup-covered | Dashboard workspace + preview/confirm routes | extensive | Bonus/split/dividend/rights-evidence paths exist; merger/spin-off/delisting economics OWNER-GATED, unapplied, values never invented |

## Data infrastructure / providers / platform

| Capability | Class | Source / entry points | Persistence | Execution path / dashboard | Tests | Security / limitations |
|---|---|---|---|---|---|---|
| Workspace persistence, backup/restore, integrity | VERIFIED COMPLETE | `scripts/dashboard/workspace-database.mjs`, `backup.js`, `serve.mjs` routes | SQLite single-payload (32 MiB cap, 80% warning), encrypted export, scheduled verification script | Dashboard + `/api/v1/database/*`, `/workspace` | workspace-database/backup/restore suites | Atomic restore, unknown keys refused, no automatic deletion; normalization deferred by ruling |
| Dataset import + eligibility enforcement | VERIFIED COMPLETE | `packages/market-data/src/eligibility.ts`, backtesting `dataset-eligibility.ts`, `storage.ts` | Immutable dataset store + catalog | `/datasets`, `/import`, `/integrity`; import UI | eligibility ~14 + ~29 | Six eligibility states; display ≠ simulation; fail-closed |
| Licensed market-data feed (live) | OWNER-GATED | `alpha-vantage.ts`, `nse-bhavcopy.ts`, `service.ts`, `transport.ts`, `provider-bars-dataset.ts` | Provider bars can become datasets if eligible | No scheduled polling; no live call in product path; integrations status `not-configured` | ~86 across market-data | NSE bhavcopy `restricted` (no systematic collection/simulation without written permission); Alpha Vantage needs key + licence review |
| Broker / account connectors (Kite read-only) | OWNER-GATED | `packages/accounts/src/kite-connect.ts`, `connections.ts`, `sync.ts`, account-integration workspace | Connection/sync records via backtesting workspace files | Account-connections dashboard (manual/fixture paths); Kite never live-called | accounts + dashboard tests | No order-placement method exists; live use needs owner app credentials + login; live trading/money movement out of scope without separate authorization |
| Premium UX / home (Day 9A) | VERIFIED COMPLETE | `home-visualisations.js` in `app.js`, `styles.css` | Recorded snapshots only | Home trajectory + allocation donut; 61 destinations preserved | `home-visualisations.test.js` | No interpolation/forecast; <2 points cannot draw a line |
| Operator auth + server security | PARTIALLY COMPLETE | `operator-auth.mjs`, `operator-session.mjs`, `serve.mjs` headers/CSP | Session store in-memory (30 min) | Loopback bind; auth opt-in gates `/api/v1/*` | auth/session/security suites | Auth disabled by default (loopback-only disclosed); remote/production deployment NOT DELIVERED |
| Ops: release readiness, rollback drill, backup verification, monitoring/health/metrics/audit | VERIFIED COMPLETE (local scope) | `scripts/ops/*`, `server-health/monitoring/metrics/audit/log.mjs`, `package.json` `ops:*` | Status files; audit log | CLI scripts + `/health`, readiness, monitoring, integrations routes | ops + server suites | Local only; scheduling is host cron/systemd/Task Scheduler |
| Parallel-agents GitHub workflow | OWNER-GATED | `.github/workflows/parallel-agents.yml`, scheduler (paused, Calculator-only matrix) | n/a | Not resumed | canary diagnostics unverified via connector | Blocked until canary `denied_tools` verified in GitHub UI; no bypassPermissions |
| Dependency currency (PR #620) | PARTIALLY COMPLETE | `package.json`/`pnpm-lock.yaml` at baseline | n/a | Dependabot PR open, Build red (run `52227701373`), Secret Scan green | n/a | Cause uninspected in this slice; license-pin lesson applies to pinned-package bumps |

## Summary counts (this matrix)

- VERIFIED COMPLETE: 13 rows — concentrated in the pre-Mission-R
  household core, simulator/run storage, paper lifecycle, explanation
  generation, dataset eligibility, persistence/backup, home UX, ops.
- PARTIALLY COMPLETE: 28 rows — including every Day 5/6/8 layer, paper
  risk product path, registry/manifests/walk-forward/screening,
  watchlist/peers/overlap/withdrawal, command centres, auth.
- OWNER-GATED: 4 rows — paid AI, licensed market data, broker/Kite,
  parallel agents, plus gated sub-parts noted inside partial rows
  (tax confirmation, merger/spin-off/delisting, Lab live sources).
- NOT DELIVERED: 2 rows — external alert delivery (by design) and the
  quant event backlog; plus remote/production deployment inside the
  auth row.

Overall: **Mission R is PARTIALLY COMPLETE as a product** at this
baseline — verified-complete core and quant execution path, tested but
unwired AI-workforce/automation/research layers, and correctly
fail-closed owner gates. No row was upgraded on documentation alone.
