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
