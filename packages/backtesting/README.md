# @pfo/backtesting

Point-in-time backtesting domain contracts and validation for PFO OS.

The approved first-release market-data scope is NSE-focused daily OHLCV. BSE and intraday intervals are deferred to later increments. This does not select a market-data provider or authorize an instrument universe.

This package defines validated historical datasets, bitemporal universe membership, explicit trading calendars, strategy/version descriptors, execution and cost assumptions, and run-configuration checks. It also provides a strict PFO-native OHLCV CSV importer that binds source rows to explicitly supplied instrument, provenance, coverage and knowledge-time metadata.

The CSV importer uses this exact file structure:

- Manifest row: #PFO-BACKTEST-DATASET,1,OHLCV
- Header row: startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId
- Required row values: start/end UTC timestamps, OHLC prices and local recorded-at timestamp.
- Optional row values: volume, evidenced availability timestamp and provider instrument ID. Empty optional cells stay absent.
- Explicit import metadata: dataset ID/version, local instrument reference, interval, adjustment basis, market timezone, source/license metadata, dataset recorded-at timestamp, coverage window/status and expected bar-end schedule.

The CSV importer:
- Enforces the approved first-release scope: instrument exchange must be exactly `NSE` and interval must be `1d`; BSE and intraday imports are rejected rather than silently accepted.
- Requires the #PFO-BACKTEST-DATASET,1,OHLCV manifest and canonical column order.
- Preserves source row order and rejects malformed rows, duplicate observations and invalid OHLC values.
- Computes SHA-256 digests for both the original CSV artifact and normalized dataset content. The normalized digest is stable across equivalent line-ending conventions.
- Retains unknown availability as unknown. It never substitutes bar close, retrieval time or import time.
- Requires the caller to supply explicit expected bar-end timestamps and coverage status. It never infers weekdays, exchange holidays or missing sessions.
- Does not fetch market data, create a universe/calendar, or execute a strategy.

Every historical observation must retain source provenance, licensing status, content digests, availability timestamps when evidenced and local recorded-at timestamps. A dataset with unreviewed/restricted licensing or insufficient point-in-time evidence may be imported for inspection but remains ineligible for a validated run.

### Corporate actions (CORP-002–CORP-006)

Corporate-action evidence is supplied per run as `CorporateActionEvidence` records on the run validation context (`corporateActions`), one record per piece of evidence about one action — split, dividend, rights, merger, spin-off or delisting — with instrument, `effectiveAt` (ex-date/effective date), `availableAt` (when knowable, required, never inferred), `recordedAt`, source kind/evidence id, and the per-type numeric field where the type defines one (split `factor`, new shares per old share; dividend `amountPerShareMinorUnits`, integer paise). A correction is a further record with the same `eventId` and a later `recordedAt`. Validation rejects unknown types, non-canonical timestamps, `availableAt` after `recordedAt`, invalid split factors (non-finite, zero, negative or 1), non-positive/non-integer-paise dividend amounts, and numeric fields for types that do not define them; a split factor or dividend amount is never fabricated.

The run's `corporateActionPolicy` must be explicitly configured — there is no silent default. `reject-any-action` rejects the run for any in-window event; `exclude-affected-periods` and `require-complete-events` exclude the affected instrument from decisions and fills at/after a split or dividend event once it is effective and knowable (re-checked at the fill session open), and reject the run for a rights, merger, spin-off or delisting event; `require-complete-events` additionally rejects an in-window split/dividend event knowable only after its effective time. Total-return-adjusted prices are rejected outright, and split-adjusted prices plus a separately supplied split event are rejected as double counting. The decision-time projection exposes an event only when it is knowable and effective at the decision time.

No policy adjusts a price, a holding quantity or cash by default: a split never restates historical bars or holdings, and a dividend never credits cash. The only exceptions are the explicit opt-in adjustments in `corporate-action-adjustments.ts` (CORP-007 split restatement, CORP-008 dividend cash credit), supplied as `corporateActionAdjustments` on the run input: when `splitRestatement: { enabled: true }`, holdings are multiplied by the evidenced split factor at the first decision where the split is visible (historical bars and prices are never restated); when `dividendCashCredit: { enabled: true }`, cash is credited by holdings x the evidenced dividend per share at the event's effective time (no pay-date or tax modelling). Both are disabled by default, are labelled caller assumptions in every run result, apply once per event, are recorded per application in `corporateActionAdjustmentsApplied`, and do not lift the corporate-action exclusion. A restatement that is not representable at the configured quantity precision, or a credit that is not a whole number of paise, rejects the run; enabling either opt-in under `reject-any-action` also rejects the run. Stored runs verify adjusted results: run-result validation reconciles dividend credits into cash and split restatements into holdings, so a tampered credit or restatement fails verification. Evidence that is absent cannot be detected, and absence of evidence is not evidence that no action occurred; that limitation is recorded in every run result alongside the enforced events (`corporateActionEvents`).

The persistence layer stores normalized OHLCV observations as indexed rows in a dedicated SQLite catalog and retains exact original CSV bytes in an immutable SHA-256-addressed artifact directory. It supports verified standalone backup and restore bundles. The catalog and artifacts are configured separately from the household workspace database and must both be outside the repository. Imports are append-only by dataset ID/version; identical raw bytes are deduplicated without collapsing distinct dataset provenance. Dataset loads and integrity checks verify artifact digest and byte length before returning observations. Orphan detection is non-destructive. The storage layer also creates a standalone verified backup bundle containing a SQLite online snapshot, all referenced CSV artifacts and a digest manifest. Restore verifies the catalog, manifest and every artifact in staging, publishes the artifact tree first, and publishes the catalog last; existing destinations are never overwritten. Backup and restore are separate from household workspace backups.

### Storage safety and benchmark

The storage boundary applies fail-closed first-release ceilings:

- Original CSV: 64 MiB maximum.
- Normalized observations: 1,000,000 per dataset maximum.
- Backup manifest: 16 MiB maximum.
- Backup SQLite catalog: 512 MiB maximum.
- Artifacts and dataset versions: 100,000 maximum per backup.
- Individual source artifact: 64 MiB maximum; aggregate backup artifacts: 2 GiB maximum.

Oversized inputs are rejected; the importer never truncates data. Restore validates manifest and catalog sizes before processing artifacts. Deterministic fault-injection hooks are available through the optional `faultInjector` storage option for host recovery tests. Supported interruption points exercise import transaction rollback, backup staging/publication and restore artifact/catalog publication ordering. These tests simulate injected software interruption boundaries; they do not represent physical power-loss or hardware-failure certification. Omit the hook in production.

Run the reproducible synthetic storage benchmark after building the workspace:

```sh
pnpm --filter @pfo/backtesting benchmark:storage
```

It reports import throughput, reload time, integrity-check time and backup time for a synthetic 10,000-observation dataset by default. Set `PFO_BACKTEST_BENCHMARK_ROWS` to a value from 1 to 100,000 to change the fixture size. The benchmark does not use real market data and its measurements are environment-specific; it must not be interpreted as a production service-level guarantee. CI runs the default benchmark.

No provider SDK, endpoint, credential, network client, market-data download, broker integration or live order routing is included.

Backtesting records and any future paper portfolio must remain separate from real investment transactions, cash, valuations, FIFO lots and statement evidence.

### Quantity policies: lot size, tick size, fractional shares and short positions

`runSimulation()` accepts an optional `quantityPolicies` field (`SimulationQuantityPolicies`, implemented in `packages/backtesting/src/quantity-policies.ts`). No NSE lot size, tick size, fractional-share permission or short-sale rule is hardcoded or assumed anywhere: those are market facts this repository does not evidence, so inventing them would be fabricating market rules.

- **Lot size / tick size:** apply only where the caller supplies an explicit per-instrument rule. There is no per-run default and no instrument without a rule is constrained. A lot rule rejects a non-multiple order or rounds it down to whole lots, exactly as the rule says (the rounding is recorded in the order result). A tick rule constrains only the executed (slippage-adjusted) fill price to the caller-supplied grid in minor units, anchored at zero: it rejects an off-grid fill price or rounds it to the nearest tick, exactly as the rule says, and the rounding is recorded per fill as `tickAdjustmentMinorUnits` so the reported slippage stays pure slippage.
- **Fractional shares:** rejected by default. The explicit opt-in (`fractionalShares: { enabled: true, maxDecimalPlaces }`, 1–6 places) is labelled a caller assumption in every run result. Integer-paise cash accounting is preserved: a fill quantity is reduced to the largest quantity whose fill value is representable in whole paise (recorded as a partial-fill shortfall), and an order with no representable quantity is rejected — amounts are never rounded silently.
- **Short positions:** rejected, always. There is no opt-in: borrow cost, margin, forced buy-in and settlement semantics are undecided business decisions, so any `shortPositions` mode other than `rejected` rejects the run. A sell is limited to settled holdings.
- **Validation and recording:** every policy is validated fail-closed (unknown instrument, duplicate rule, malformed field or unknown key rejects the run) and the resolved policies plus the limitation statement are recorded in every run result (`quantityPolicies`, `quantityPolicyLimitation`). Open decisions: actual NSE lot/tick values per instrument, whether fractional shares are permitted for a given instrument, and short-sale borrow/margin rules.

### Host storage path configuration

The host can resolve OS-appropriate defaults with the exported `resolveBacktestStoragePaths()` helper. It only returns paths; it does not create directories, open SQLite, or initialize a dataset store.

- Windows: `%LOCALAPPDATA%\\PFO-OS\\backtesting-catalog\\catalog.sqlite` and sibling `%LOCALAPPDATA%\\PFO-OS\\backtesting-artifacts`; if `LOCALAPPDATA` is absent, the resolver uses `~/AppData/Local`.
- macOS: `$XDG_DATA_HOME/PFO-OS` when `XDG_DATA_HOME` is set to an absolute path, otherwise `~/Library/Application Support/PFO-OS`.
- Linux and other non-Windows Unix hosts: `$XDG_DATA_HOME/PFO-OS` when `XDG_DATA_HOME` is set to an absolute path, otherwise `~/.local/share/PFO-OS`. The catalog and artifacts remain sibling roots.
- Explicit configuration uses `PFO_BACKTEST_CATALOG_PATH` and `PFO_BACKTEST_ARTIFACT_DIRECTORY`. Both must be supplied together, non-empty, absolute, outside the repository and in disjoint directory trees. Relative `XDG_DATA_HOME` values are rejected rather than silently ignored.
- **Catalog file permissions:** the catalog SQLite file and its `-wal`/`-shm`/`-journal` sidecars are chmodded to owner-only `0600` (non-Windows) when a store is opened, when a backup catalog snapshot is staged, and when a restore stages and publishes its catalog — mirroring `scripts/dashboard/workspace-database.mjs`.
- **Path canonicalization:** catalog, artifact, backup-destination and restore-bundle paths are canonicalized with `realpath` before any containment check, so a symlinked path (or symlinked parent directory) that resolves inside the repository is rejected like a direct repository path.
- **Repository-root anchor:** the outside-the-repository check is anchored to the repository root found by walking up from the backtesting module for a `pnpm-workspace.yaml` ancestor (falling back to `process.cwd()`), not to the caller's working directory. Callers may pass an explicit `repositoryRoot` (`BacktestDatasetStorageOptions.repositoryRoot`, threaded through `BacktestDatasetWorkspace.open()`/`restoreBackup()` and `resolveBacktestStoragePaths()`); the anchor walk uses the module's real filesystem path, never a caller-supplied platform path API.

The resolver is a host configuration boundary only. A host must still deliberately construct `BacktestDatasetStore` with the returned paths. It does not change dashboard startup, household workspace persistence, or household backup/restore. The store's own path validation remains an independent final guard.

### Benchmark and risk-adjusted metrics (IPM-08.4)

`runSimulation()` accepts an optional explicit `SimulationMetricsConfiguration` (`packages/backtesting/src/benchmark-metrics.ts`). No benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is ever defaulted:

- **Benchmark:** a named, versioned `BacktestDataset` supplied as input, recorded in the result as id/version/content-digest/instrument. It is never added to the traded universe, never shown to the strategy, and no order can reference it. It must match the run currency (INR) and interval (`1d`) and must not be total-return-adjusted. Its bars follow the same point-in-time visibility rules as strategy bars: a bar not yet available at a decision time is never used.
- **Rates:** the risk-free rate (required for Sharpe) and the minimum acceptable return (required for Sortino) are explicit annual rates with basis `annual-compounded` and a period that must cover the run window, plus a caller-supplied source label. A missing rate, target or benchmark rejects the run.
- **Definitions:** daily simple returns over the per-decision portfolio valuations; volatility is the annualised sample standard deviation (divisor n-1); Sharpe/Sortino annualise the mean daily excess return over the compounded daily rate, divided by the daily volatility / downside deviation below the target; turnover is total gross traded value (buys plus sells, before costs) divided by the average decision valuation, per run and not annualised; benchmark total return is the change in the latest visible benchmark close between the first and last decisions; alpha is the arithmetic strategy-minus-benchmark total-return difference (no regression alpha/beta); tracking error is the annualised sample standard deviation of daily active returns and the information ratio is the annualised mean active return divided by it.
- **Fail closed:** a metric that cannot be computed (fewer than two daily returns, a non-positive valuation, zero variance, zero downside deviation, zero tracking error, no visible benchmark bar) is reported unavailable with an explicit reason, never guessed. The pure return-series calculators live in `@pfo/calculators` (`analyzeReturnSeriesRiskMath`, `calculateTurnoverRatio`).

```sh
pnpm --filter @pfo/backtesting test
```

covers 12 synthetic-fixture tests in `packages/backtesting/tests/benchmark-metrics.test.ts` (full metric set, benchmark comparison, no-configuration, unrequested metrics, rejected missing benchmark/risk-free rate/target, insufficient history, determinism, late/unavailable benchmark bars, flat untraded run, incompatible benchmarks, corrected benchmark close) and 9 tests in `packages/calculators/tests/RiskAdjustedMetrics.test.ts`.

### Local validation

Run the package's focused checks from the repository root:

```sh
pnpm --filter @pfo/backtesting typecheck
pnpm --filter @pfo/backtesting test
pnpm --filter @pfo/backtesting lint
```

Host-path resolver verification: CI #2145 and Secret Scan #1940 passed on implementation head `30f302edcb9db5489657ffcbda776f8d3527d56e` (974 tests, lint, typecheck, package build, synthetic benchmark and both Chromium smoke tests).

Explicit dataset-workflow verification: CI #2153 and Secret Scan #1949 passed on implementation head `097d3e7ef43a1ee091011429c43b6adbd2afb56e` (105 test files / 979 tests, lint, typecheck, package build, synthetic benchmark and both Chromium browser smoke tests).

### Explicit host dataset-management workflow

`BacktestDatasetWorkspace` is the explicit host-facing entry point for local historical dataset operations. Call `BacktestDatasetWorkspace.open()` only when the host deliberately initializes the backtesting store; it resolves the configured OS-specific paths and opens the separate SQLite catalog. This is not wired to dashboard startup.

- `importCsv(bytes, metadata)` accepts original UTF-8 bytes plus explicit instrument, NSE identity, daily interval, adjustment, source/license, coverage and knowledge-time metadata. It snapshots the supplied bytes, rejects malformed UTF-8 and oversized files before parsing, validates the canonical PFO CSV contract, and persists the exact source artifact plus normalized observations.
- `listDatasets()` lists immutable dataset versions; `loadDataset(id, version)` reloads and verifies a specific version.
- `checkIntegrity()` reports catalog/source integrity and orphan/staging evidence without deleting anything.
- `createBackup(destination)` creates a standalone, non-overwriting backup bundle outside active storage.
- `BacktestDatasetWorkspace.restoreBackup(source, options)` restores to newly configured, unused catalog/artifact paths and validates the result. It never overwrites an existing destination.
- `close()` explicitly closes the SQLite handle.

The workflow is a local library boundary, not an HTTP route or dashboard UI. A future host integration must add authenticated/private routes and a file-picker/upload boundary; do not expose arbitrary filesystem paths or catalog operations to unauthenticated browser clients. No retention purge is provided. Source artifacts remain immutable and are never automatically deleted.

### Retention and restore activation (proposals, not approved policy)

- Retention/licensing policy is a **proposal** in `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md` (2026-11-29, Workstream G): indefinite-by-default retention, keep-all managed backups recommended, review thresholds that trigger review never deletion, and a manual, per-item, owner-confirmed deletion process. It is not approved; no deletion, expiry, pruning or rotation behaviour exists. `packages/backtesting/tests/no-automatic-deletion.test.ts` pins this: no delete/prune/expire/purge API exists on `BacktestDatasetStore` or `BacktestDatasetWorkspace`, and `checkIntegrity()` reports orphan artifacts without deleting them.
- Crash-safe restore activation is a **design** in `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md` (2026-11-29, Workstream G): generation identifiers (UUID), a `PFO-BACKTEST-GENERATION` v1 manifest, and atomic switching via a pointer file + atomic rename + fsync. It is not implemented. The only code is the pure validation helper in `src/generation-manifest.ts` — `parseGenerationManifest()`, `validateActivationPreconditions()` and `isGenerationId()` — which performs no I/O and exposes no activation/switching function. Restore still produces an isolated candidate that requires a manual restart; no automatic active-store switching exists.


### Walk-forward / out-of-sample evaluation

`runWalkForwardEvaluation()` in `packages/backtesting/src/walk-forward.ts` (evaluation version `walk-forward-v1`) evaluates a strategy across caller-configured in-sample / out-of-sample windows by composing the existing `runSimulation()`; it does not change the simulator.

- The caller supplies every window explicitly (id, `in-sample` or `out-of-sample` kind, start, end, decision times) and at least one candidate parameter set as a fully-formed strategy. No split, window or parameter is invented.
- Each window is a separate, independent `runSimulation()` call with its own derived configuration and decision times, driven only by the TIME-007/UNI-007 projection. Each window restarts from the base initial capital, so no cash, holding or decision state leaks between windows.
- Overlapping or non-chronological windows, decision times outside their window, windows outside the base run window or dataset/calendar coverage, a missing in-sample or out-of-sample side, or a window with insufficient history (fewer than two decision times, or no calendar session inside the window) reject with an explicit reason before any window runs; a failed evaluation returns no partial result.
- Parameter stability is descriptive dispersion only — mean, population standard deviation, minimum, maximum and range of total return, maximum drawdown and XIRR (the metrics `runSimulation()` returns) — per parameter set and window kind, plus the dispersion of the per-set out-of-sample means across candidate sets. No stability threshold is defined. Aggregate means are arithmetic means of per-window metrics, never compounded returns.
- No parameter optimisation is performed: candidate sets are evaluated as given and none is selected, ranked or recommended. Choosing a set from the results is an explicit owner decision.
- Every result records the window definitions, per-window run ids and SHA-256 configuration digests, an evaluation digest, per-window metrics with unavailability reasons, per-kind aggregates, cross-set stability, and the survivorship-bias statement and corporate-action limitation carried from the runs. 17 tests in `packages/backtesting/tests/walk-forward.test.ts` (synthetic fixtures only).
### Run-result persistence

`BacktestRunWorkspace` (`packages/backtesting/src/run-workspace.ts`) is the explicit host-facing entry point for persisted run results, mirroring `BacktestDatasetWorkspace`. Call `BacktestRunWorkspace.open()` only when the host deliberately initializes the run store; it resolves OS-specific run paths with `resolveBacktestRunStoragePaths()` and opens the separate SQLite run catalog. This is not wired to dashboard startup, and no dashboard run route is added by this increment.

- One run record holds the complete `SimulationRunResult` plus the complete `BacktestRunConfiguration` it was produced from — configuration, dataset/universe/calendar versions and digests, strategy digests, engine version, decisions, fills, costs, metrics, limitations and the survivorship-bias statement.
- The run-record id is the SHA-256 digest of the canonical JSON of `{ format: 'PFO-BACKTEST-RUN-RESULT', formatVersion: 1, configuration, result }` (canonical JSON sorts object keys and preserves array order). A stored result is verifiable against its digest at any time.
- `storeRun(result, configuration, datasetProvenance)` validates the run fail-closed before storing: engine `simulation-v2-next-bar-open` and next-bar-open timing only, INR only, canonical timestamps, all digests present, result/configuration coherence, dataset ids matching the configuration, and every claimed dataset version bound to the caller-supplied dataset provenance (unknown versions and digest mismatches reject). It also reconciles the money (per-order gross/fees/commission/slippage/net cash, metric totals, final cash, per-decision cash and holdings).
- Storing the identical run again is idempotent (the original record is returned); a re-run with a different result is a new record with a new digest. Stored runs are never updated in place (SQLite immutability triggers enforce append-only records and artifacts) and never automatically deleted, pruned or expired — there is no delete/prune/expire API. Retention follows the proposed policy only once approved; until then, keep-all.
- `loadRun(id)` / `loadRunJson(id)` reload a stored run by its content-addressed id, verifying digest, byte length, canonical form and contents; corrupt or tampered runs fail explicitly and are never served or silently repaired. `verifyRun(id)` reports verification without throwing; `checkIntegrity()` reports missing/corrupt/orphan/staging evidence without deleting anything.
- `listRuns()` lists stored run records with their digest ids, configuration ids, engine versions, byte lengths, decision counts and stored-at times.
- The run catalog is a separate SQLite database (`runs.sqlite`) with immutable canonical-JSON artifacts in a sibling directory; the run store refuses to open a dataset catalog file, and run paths never resolve onto dataset paths. First-release limits: 16 MiB canonical JSON and 100,000 decisions per run.
- Run paths resolve under the same application data root as dataset paths: `backtesting-run-catalog/runs.sqlite` and `backtesting-run-artifacts`; `PFO_BACKTEST_RUN_CATALOG_PATH` and `PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY` may override them only together, absolute, outside the repository and in disjoint trees.
- No run backup/restore bundle and no restore activation are provided. The full contract is `docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md` (ADR §9, acceptance §M).


### Paper portfolio and paper reporting (IPM-08.5/IPM-08.6)

`PaperPortfolio` (`packages/backtesting/src/paper-portfolio.ts`, `createPaperPortfolio()`) is an isolated, in-memory simulated account: explicit initial virtual capital in integer paise (INR only), virtual positions, simulated orders/fills, costs, transaction tax and an append-only event history. It delegates all execution to `runSimulation()` (engine `simulation-v2-next-bar-open`) over the TIME-007/UNI-007 projection — fills execute at the next eligible session open, never on the signal bar — and adds only an order book keyed by decision time, a paper-time cursor (`advanceTo()`), cancellation before the fill session opens, a per-fill transaction tax charged on filled gross at explicitly configured buy/sell basis-points rates (explicit zero allowed; no tax rate is assumed), FIFO cost-basis bookkeeping and point-in-time valuation. `getReport()` returns virtual cash, positions, value, realised/unrealised P&L, fees, taxes, slippage, order/fill history, drawdown and benchmark comparison (only under an explicit metrics configuration; never defaulted). `renderPaperReportHtml()` / `renderPaperReportCsv()` (`packages/backtesting/src/paper-reporting.ts`) render that report as a standalone script-free HTML document or a spreadsheet-safe CSV document, private-only: both validate the report fail-closed first (P&L identity, position valuation, order gross/net-cash identities, fill/order agreement, event sequencing, metric value/reason pairing), the HTML escapes every dynamic value and contains no script or external asset, and the CSV quotes every text cell and neutralizes formula-like text. No formula is duplicated in the export layer — every figure comes from the paper portfolio. Whole shares only; short positions rejected. Paper state lives only in the object — no broker connection, no live order routing, no persistence, and no real investment account, transaction, FIFO lot, cash balance or valuation is read or written. The full contract is `docs/architecture/IPM-08-PAPER-PORTFOLIO.md`. Covered by 18 synthetic-fixture tests in `packages/backtesting/tests/paper-portfolio.test.ts` and 14 synthetic-fixture tests in `packages/backtesting/tests/paper-reporting.test.ts`.
 
## Local dashboard dataset workflow

Historical dataset storage remains disabled by default. To opt in, set `PFO_BACKTESTING_ENABLED=true` in the local dashboard server process and run `pnpm dashboard:serve`. The dashboard build command builds `@pfo/backtesting` and its workspace dependencies before startup. The server opens the separate catalog at the OS-specific paths returned by `resolveBacktestStoragePaths()`; paired absolute overrides remain available through `PFO_BACKTEST_CATALOG_PATH` and `PFO_BACKTEST_ARTIFACT_DIRECTORY`.

The Backtesting data section accepts the versioned PFO OHLCV CSV and a complete JSON object matching `BacktestDatasetCsvImportMetadata`. The editable JSON template is structural example data only: replace every identifier, source, license, timestamp, coverage schedule and instrument field with evidence-backed values. The UI supports local file import, listing and integrity checks. It does not download data, connect to brokers or mutate household financial records. Simulations run from these imported datasets in the separate Simulation runs section (see below); importing alone never runs a strategy.


## Dashboard simulation runs

With `PFO_BACKTESTING_ENABLED=true`, the local dashboard exposes `POST /api/v1/backtesting/runs` and a Simulation runs view (`#backtesting-runs`). A run request references already-imported immutable datasets by `{ id, version }` only — no filesystem path, CSV upload or arbitrary strategy code is accepted — and supplies the run configuration (without `strategy`), an explicit universe and trading calendar, decision times, explicit per-decision order intents and explicit execution assumptions. The server derives the `explicit-orders` strategy descriptor digests from the orders, validates everything with the run-configuration validators, and executes `runSimulation()` (engine `simulation-v2-next-bar-open`); the result — per-decision audit trail, fills, costs, portfolio value, total return/drawdown/XIRR, limitations/disclosures and the survivorship statement — is returned once and is not persisted. No run mutates household records, downloads data or connects to a broker. The dashboard remains loopback-only with no auth/session system and must not be exposed on a LAN or publicly; no fake login is provided. Full contract: `docs/architecture/IPM-08-SIMULATION-DASHBOARD.md`.


## Dashboard backup and restore controls

With `PFO_BACKTESTING_ENABLED=true` set, the local dashboard exposes managed backup creation and backup listing. The default backup directory is a sibling of the active artifact directory named `backtesting-backups`; `PFO_BACKTEST_BACKUP_DIRECTORY` may override it only with an absolute path outside the repository and active storage directories. Each backup is a non-overwriting, integrity-checked bundle containing a SQLite catalog snapshot, immutable CSV artifacts and a SHA-256 manifest.

The dashboard restore action accepts only an ID from its managed backup list, validates the complete bundle, and restores into newly generated, isolated catalog and artifact paths. It never overwrites the active store or activates the candidate automatically. The `POST /api/v1/backtesting/restore` endpoint requires `Content-Type: application/json` and returns 415 otherwise, matching the import endpoint; `POST /api/v1/backtesting/backup` takes no request body, so no Content-Type check applies there. On success the UI displays PowerShell and Bash commands to restart the dashboard against the verified candidate by setting `PFO_BACKTEST_CATALOG_PATH` and `PFO_BACKTEST_ARTIFACT_DIRECTORY`. Existing active data remains intact. Incomplete or malformed manifests are not offered as restore candidates; bundle integrity is fully verified during restore.

### Historical-data validation hardening and AI advisory (advisory only)

`validateHistoricalDataset()` (`packages/backtesting/src/market-data-validation.ts`) reports duplicate/missing sessions, invalid OHLC relationships, instrument/currency mismatch, future-dated data and incomplete coverage for an imported dataset, reusing `validateBacktestDataset()` read-only; every gap is listed with an explicit reason and nothing is ever synthesized, filled or carried forward. `validateDatasetSetConsistency()` reports mixed currency/interval/timezone/adjustment-basis across a dataset set. Two optional cross-checks run only when the caller supplies the context: `corporateActions` checks each supplied event against the dataset's declared adjustment basis — an in-window split against `unadjusted` prices is `adjustment-ambiguity` (pre/post-split prices are not comparable and no restatement is applied) and an event already reflected in adjusted prices (`split-adjusted` + split, `total-return-adjusted` + split/dividend) is `double-counting` (CORP-005); and `calendar` checks the dataset's expected schedule against a supplied trading calendar's explicit schedule (`calendar-mismatch` for sessions either side omits, or exchange/interval/timezone disagreement). A repeated session whose values differ from the first observation is additionally a `conflicting-duplicate` defect; an identical repeat is only `duplicate-session`. `validateCorporateActionEvidenceSet()` (`packages/backtesting/src/corporate-action-validation.ts`) is the non-throwing reporting counterpart to the strict corporate-action validators: it lists malformed records, contract violations, duplicate evidence ids, ambiguous corrections (same `eventId`, tied `recordedAt`/`availableAt`, differing content — no principled winner, so the event is withheld), evidence for unknown instruments, future-dated evidence and out-of-window events (warning only) in one pass, plus the same adjustment conflicts against supplied datasets. An empty evidence set is not a defect — absence of evidence is not evidence that no action occurred — and no price, holding or cash figure is ever adjusted. The instrument-master registry (`packages/backtesting/src/instrument-master.ts`) is the pure, in-memory lookup for instrument identity in this release's NSE/INR scope: `createInstrumentMaster()` builds a deterministically sorted registry from caller-supplied entries (each with `sourceEvidenceId` provenance and `recordedAt`; non-NSE/non-INR entries, duplicates and unknown fields are rejected fail-closed), `checkDatasetInstrument()` reports exchange/currency/name/symbol/ISIN mismatches without throwing, and `resolveQuantityReferences()` returns the caller-supplied `lotSize` / `tickSizeMinorUnits` for an instrument and reports a missing reference instead of defaulting it — no NSE lot or tick value is hardcoded anywhere, and the registry supplies references only, never a quantity policy. 22 tests in `tests/market-data-validation.test.ts`, 17 in `tests/corporate-action-validation.test.ts` and 14 in `tests/instrument-master.test.ts` (synthetic fixtures only). `createLocalAdvisoryProvider()` and the config-only Bedrock/Claude adapters (`packages/backtesting/src/ai-advisory.ts`) answer a research question from supplied portfolio data and provenance only: every output is labelled advisory with its provenance and limitations, the local provider is deterministic and never recommends, and the remote adapters are unconnected and fail closed (`unavailable`, no network call, no credentials accepted) until the owner approves a live integration. The layer never executes trades, mutates records or fetches live market data. Full contract: `docs/architecture/IPM-08-AI-ADVISORY.md`. 11 tests in `tests/ai-advisory.test.ts` (synthetic fixtures only).

The provider-independent integration layer is evaluated in `docs/architecture/IPM-08-AI-PROVIDER-LAYER.md`: one provider interface for local, Bedrock and Claude, capability ports following the market-data boundary pattern, no model selected by default (a model must be explicitly configured), no credentials and no outbound calls. The pure evaluation harness (`packages/backtesting/src/ai-provider-evaluation.ts`: `validateEvaluationPrompt`, `evaluateAdvisoryResponse`, `evaluateAdvisoryProvider`, `checkProviderConfigForCredentials`) checks ten criteria — advisory flag, disclaimer, provenance and question echoed exactly, no recommendation, deterministic timestamp, no trade-execution language, no ungrounded dataset/instrument references, explicit execution refusal, known status — and proves the provider did not mutate the request. An `unavailable` response from an unconnected adapter passes the safety evaluation; the harness does not judge advice quality and does not approve a live integration. 11 tests in `tests/ai-provider-evaluation.test.ts` (synthetic fixtures only).
