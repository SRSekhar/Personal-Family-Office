# Mission R Closure — Baseline Audit (Slice C)

Date: 2026-12-28. Auditor slice: C (baseline audit + dashboard wiring
inspection). This document and `capability-evidence-matrix.md` are the
only files owned by this slice. No GitHub writes were made.

## Baseline (as supplied by the orchestrator, not re-verified remotely)

- `main` = `a99cc39b74079ff4fa0af9f3fbb68c71ca8c5c59`
- PRs #621–#629 merged (Mission R Days 1–10).
- Only open PR: #620, Dependabot dev-dependency update. Its Build check
  failed (run `52227701373`); Secret Scan succeeded. The failure cause
  was not inspected in this slice (no GitHub access used); it must not
  be assumed to be a license-pin, audit, or code defect without reading
  that run. Nothing in the local tree proves or disproves it.
- Local tree audited: `~/workspace/pfo-missionr-d10int` copied to
  `~/workspace/pfo-closure-c` (excluding `node_modules`). The copy is
  not a git checkout, so commit identity rests on the orchestrator's
  baseline statement, not on local git evidence.

## Method

Docs were used only to enumerate claimed capabilities. Every
classification below was checked against actual source: package
exports (`packages/*/src/index.ts`), cross-package consumers (grep for
`@pfo/<pkg>` outside the owning package), dashboard entry points
(`apps/dashboard/index.html` script tags and module imports), server
routes (`scripts/dashboard/serve.mjs`), persistence namespaces and
backup coverage (`apps/dashboard/backup.js`,
`scripts/dashboard/workspace-database.mjs`), and test files. A targeted
test run under `TZ=Asia/Kolkata` in the source tree passed
18 files / 233 tests (workforce, financial-context, anomaly-report,
all automation tests, both command centres, quant screen, indicators,
strategy registry, indicator conditions, equity curve, paper risk,
strategy-run manifest, watchlist/peers, peers/thesis). That is a
spot check, not a full-suite result; no full-suite total is claimed
here.

Classification scale (strict, product-level):

- **VERIFIED COMPLETE** — source exists, is reachable through a real
  execution path (dashboard UI, dashboard server route, CLI, or a
  canonical package consumed by one of those), stateful parts persist
  (and are backup-covered where they are household records), tests
  cover it, and limitations are disclosed in-product.
- **PARTIALLY COMPLETE** — real, tested code exists but a product link
  is missing: library-only (no consumer outside its own tests),
  concept/mirror dashboard surface with no persisted state, missing
  persistence/backup, or UI that cannot reach the engine.
- **OWNER-GATED** — implementation exists up to a fail-closed boundary
  that only an owner decision, credential, licence, or paid approval
  can move. Correctly disabled meanwhile.
- **NOT DELIVERED** — no source implementation found, or only a type /
  backlog entry / disclosure text.

A merged PR and a green slice test suite do not by themselves make a
capability VERIFIED COMPLETE under this scale; several Mission R slices
are complete _as libraries_ and partial _as product_.

## Headline verdict

Mission R delivered a large amount of real, well-tested, fail-closed
code, and the pre-existing household platform (wealth, ledger, FIRE,
reports, backup/restore, paper/backtest server routes) remains wired
end to end. But the three newest platform layers — AI financial
context/anomaly (Day 5), AI workforce (Day 6), and automation (Day 8) —
have **no production consumer at all**: `@pfo/ai`, `@pfo/automation`,
and `@pfo/market-intelligence` are imported by nothing outside their
own packages (verified by grep; the only `@pfo/ai` mention elsewhere is
a comment in `packages/research`). Their dashboard presence is two
honestly-labelled concept surfaces that mirror constants and disclose
that no state is persisted. That honesty is a strength; it also means
"AI workforce" and "automation" are not operating product capabilities
today. The same library-only pattern applies to the strategy registry,
equity-curve/cost-drag module, strategy-run manifests, walk-forward,
research screening, watchlist/peers/thesis, portfolio overlap, and the
FIRE withdrawal simulator: tested engines with no dashboard or server
path. Paper pre-trade risk (Day 4) is integrated into the
`PaperPortfolio` class but cannot be configured or controlled through
the dashboard server — the create route accepts no `riskLimits`, and
there are no pause/kill/assessment routes — so dashboard paper accounts
run with no risk limits, exactly the pre-Day-4 posture, with the quant
screen disclosing limits as unavailable.

Nothing found contradicts the hard boundaries: no live-trading path,
no broker order method, no paid provider activation, no restricted-data
polling, no invented figures in the new surfaces. The gaps are wiring,
persistence, and productisation gaps, not safety breaches.

## Dashboard wiring map (verified)

- Entry: `apps/dashboard/index.html` loads 42 module scripts directly
  (no bundler). `app.js` (335 KB) is the main household UI;
  feature workspaces self-mount from their own script tags.
- AI + workforce command centres: **not** in `index.html`/`app.js`.
  `ai-explanation-workspace.js` (script-tagged) imports and mounts
  `mountAiCommandCentre()` and `mountWorkforceCommandCentre()`, which
  inject their own sections and nav items after Research. This works,
  but is fragile-by-convention: removing/renaming the explanation
  workspace silently removes both command centres, and neither centre
  appears in any static nav/destination inventory.
- Quant screen: `backtesting-quant-screen.js` is consumed by
  `backtesting-run.js`, `backtesting-run-history.js`, and
  `paper-portfolio.js` — presentation over stored-run/paper payloads.
- Home visualisations: `home-visualisations.js` imported by `app.js`
  (wealth trajectory from recorded snapshots, allocation shares) —
  genuinely wired.
- Portfolio risk: `portfolio-risk-workspace.js` → `portfolio-risk.js` →
  generated `analytics-runtime/PortfolioRiskSummary.js` (canonical
  analytics copied by `scripts/dashboard/prepare-calculators.mjs`).
  Wired. But `PortfolioOverlapAnalysis.js` and
  `FireWithdrawalSimulation.js` are also copied by the prepare script
  yet imported by no dashboard module, and neither is listed in
  `EXPECTED_RUNTIME_MODULES` in `serve.mjs` — dead runtime payload and
  a completeness-pin blind spot.
- Server routes (`serve.mjs`, loopback `127.0.0.1`, CSP
  `connect-src 'self'`, opt-in operator auth): workspace/family-wealth/
  account-links/ledger collections, backtesting datasets/import/runs/
  compare/paper-portfolios/backups/restore, database status/backup/
  restore, integrations status (defaults `not-configured`, never calls
  a provider), and the gated loopback Ollama proxy. **No routes exist**
  for workforce, automation, financial context, anomaly scans,
  watchlist, peers, strategy registry, or paper risk controls.
- Backtest run UI is a raw-JSON textarea prefilled with a synthetic
  explicit-orders example. The server also accepts a validated
  `strategyDefinition` (indicator rules compile and execute), but no
  dashboard UI builds one; indicator strategies are API-only.
- Paper UI places/cancels/advances orders on in-memory accounts
  (restart discards them; disclosed). No risk-limit configuration,
  pause/kill, breach-alert, or client-order-id field reaches the API:
  `validatePaperOrderInput` accepts exactly
  `{instrumentId, side, quantity, placedAt}`.

## Findings

### F1 — Day 5/6/8 layers have zero production consumers (PARTIAL, structural)

`packages/ai/src/financial-context.ts` (`buildFinancialContext`,
`selectContextSections`), `anomaly-report.ts` (`runAnomalyScan`,
`validateAiReport`), `workforce.ts` (`createWorkforce`), and the whole
`packages/automation` package are referenced only by their own tests.
No dashboard module, server route, CLI command, or other package calls
them. `@pfo/ai`, `@pfo/automation`, `@pfo/research` declare no workspace
dependencies, which is consistent with — and enables — this isolation.

### F2 — Command centres are mirror/concept surfaces (honest, but not live)

`ai-command-centre.js` re-declares Day 5 section/evidence/provenance/
anomaly vocabularies and reads only persisted AI research records +
provider selection; all seven context sections render as "Missing —
not provided to this screen" and confidence is a qualitative label
because no built context or numeric confidence is persisted.
`workforce-command-centre.js` hand-mirrors the 15 roles; every agent
renders "Disabled (Day 6 default…)"; tasks/audit render "not recorded".
Mirror-drift protection is substring checks against the TypeScript
source in the two `.test.js` files — it catches renames, not semantic
drift (e.g. a changed capability list still passes if strings remain).
Neither centre can enable an agent, start a task, build a context, or
run a scan.

### F3 — Workforce and automation state cannot persist

`workforce.ts` is explicitly in-memory with no serialize/parse pair;
`automation` can serialize only its audit history
(`serializeAuditHistory`/`parseAuditHistory`) — events, workflows,
jobs, alert rules, and alert records have no persistence format, no
host scheduler fires jobs (`scheduled-jobs.ts` computes due state
only), and no producer emits the default-registry events. The quant
event backlog (`indicator.computed`, `signal.evaluated`,
`run.requested/completed/rejected`, `ai.commentary-attached`,
`risk.cap-breached`) has no implementation anywhere in source.

### F4 — Paper risk is engine-complete, product-unreachable

`paper-risk.ts` + `PaperPortfolio` integration is real (limits,
pause/kill, breach alerts, idempotent `clientOrderId`, 19 tests). The
dashboard boundary (`scripts/dashboard/paper-portfolio.mjs`) whitelists
create keys without `riskLimits`/`autoPauseOnBreach`, order input
without `clientOrderId`, and `serve.mjs` exposes only
orders/cancel/advance/report/consolidated. Residuals already disclosed
in docs remain: trading state not persisted across snapshot restore,
UTC-day daily-loss baseline, gapping fills can breach caps post-fill
(alerted, not prevented), no limit/stop orders, shorts rejected.

### F5 — Quant library depth exceeds quant product surface

Indicators are reachable only indirectly: indicator _conditions_ via
API-submitted strategy definitions. The raw indicator functions,
strategy registry (append-only, digest-addressed, serializable — but
stored nowhere), equity curve/cost drag, run manifests/version
comparison, walk-forward + stability + ranking, and research screening
have no dashboard/server/CLI consumer. Stored runs and run comparison
_are_ server-backed (`BacktestRunWorkspace`, `/runs`, `/runs/compare`)
and the quant screen renders equity geometry from stored decisions —
that part is verified product.

### F6 — Research/planning Day 7 items are library-only

Watchlist (617 lines, versioned serialize/parse), peer comparison,
thesis/scenarios, portfolio overlap, and FIRE withdrawal simulation
exist with tests; none is reachable from the dashboard (no watchlist/
peer UI; overlap/withdrawal runtime files copied but unimported — see
wiring map). What _is_ wired from that slice: portfolio-risk dashboard
and the pre-existing FIRE simulator/records. Research engine/report/
records are partially wired via AI research records persistence in the
dashboard (explanations/recommendations, backup-covered) and product-
acceptance tests, but there is no research-run UI.

### F7 — Duplicated contracts across dashboard mirrors and packages

Provider selection exists twice (`packages/ai/src/provider-selection.ts`
and `apps/dashboard/ai-provider-selection.js`, "mirror of" by comment);
dataset eligibility exists three times (`packages/market-data`,
`packages/backtesting/src/dataset-eligibility.ts` on top of it, and an
independent reimplementation in `packages/research/src/eligibility.ts`);
market-intelligence exists as a package (no consumer) and a dashboard
mirror (`market-intelligence-lab.js`, synthetic-only, persisted,
backup-covered). The mirrors are currently consistent in the checked
vocabularies, but every future change must be made in 2–3 places with
only substring tests guarding some of them.

### F8 — Providers: gated correctly, none operational

Gemini/Muse/Claude/local/Ollama/Bedrock/openai-compatible providers
exist in `packages/ai/src/providers.ts` with triple gates (owner
approval + positive spend limit + env-named key), pinned endpoints for
Claude/Gemini, credential-field refusal in persisted selection, and
Muse selected by default. Dashboard generation refuses hosted
providers outright; only local stub and loopback Ollama (server proxy,
env-enabled, endpoint-pinned, CSP unchanged) can generate. Market-data
providers (NSE bhavcopy = `restricted`, Alpha Vantage) and the Kite
read-only connector are fixture/contract-tested, never live-called;
integrations status defaults to `not-configured`. All of this is
OWNER-GATED, correctly fail-closed — but no genuine external
integration is operational, so any "integration complete" claim would
be false.

### F9 — Documentation inconsistency in-tree

`CHANGELOG.md` top entry still describes Day 7 files as absent and
Day 9 as PARTIAL/local, while
`docs/product/MISSION-R-RELEASE-READINESS-2026-12-28.md` records Day 7
files verified present on main and Day 9 merged (#628), and the files
are present in this tree. The release-readiness report also predates
PR #629 / main `a99cc39b`. Closure should refresh both; this slice does
not edit them (ownership).

### F10 — Security posture (verified in source)

Loopback-only bind; CSP `connect-src 'self'` with frame/object/base
restrictions; `nosniff`/`X-Frame-Options: DENY`; opt-in operator token

- 30-minute sessions gating `/api/v1/*` when enabled (disabled =
  loopback-only, no login — disclosed at startup); command centres and
  quant screen render via `textContent`/DOM APIs with no-HTML-sink tests;
  persisted AI selection/lab records refuse credential-shaped fields;
  Ollama proxy is endpoint-pinned loopback with size/timeout caps and no
  prompt logging. Residual: auth remains opt-in, so the security model
  still depends on the loopback boundary; production/remote deployment
  is not delivered.

## What is genuinely verified complete

The household core that Mission R extends: family/ledger/cashflow/
goals/FIRE planning, consolidated wealth/performance/risk analytics
with drill-down, monthly/annual reporting, import + reconciliation,
SQLite workspace persistence with backup/restore and integrity checks,
dataset import with eligibility enforcement, backtest run execution +
immutable run storage + comparison, paper portfolio lifecycle
(in-memory), AI explanation generation via local/Ollama with persisted
cited records, provider switcher with gates, market-intelligence lab
(synthetic, consent-modelled, persisted), home visualisations, and the
quant presentation screen. See the matrix for per-capability evidence.

## Recommended closure order (for the orchestrator; not executed here)

1. Decide product intent for Day 5/6/8: wire one real path each
   (e.g. build financial context from workspace data and persist it;
   persist workforce state + backup coverage; emit automation events
   from import/backup and surface alerts) or explicitly descope to
   "library foundation" in the release classification. Do not leave
   them labelled complete-as-product.
2. Wire paper risk through the dashboard boundary (create keys, order
   `clientOrderId`, pause/kill/assessment routes + UI) or descope.
3. Either surface registry/equity-curve/manifests/walk-forward/
   watchlist/peers/overlap/withdrawal in UI/API, or classify as
   library-only partial in release docs; remove or pin the dead
   runtime copies.
4. Resolve PR #620 from its actual Build failure (run `52227701373`)
   before any dependency claim; refresh CHANGELOG/release-readiness at
   final main.
5. Keep all owner gates as-is; none needs to move for closure honesty.
