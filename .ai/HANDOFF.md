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
