# ADR — Backtesting run-result persistence contract

- **Status:** Implemented under a reviewed persistence contract — 2026-11-29 (Workstream J). This contract authorizes storing complete `simulation-v2-next-bar-open` run results in a dedicated local run catalog; it does not authorize a provider, broker, live-ledger integration, dashboard run route, run backup/restore, or any deletion/retention action.
- **Date:** 2026-11-29
- **Workstream:** J (run-result persistence)
- **Scope:** Immutable, content-addressed storage of complete backtest run results produced by `runSimulation()`.
- **Related:** `ADR-IPM-08-BACKTESTING-ARCHITECTURE.md` (§2.9, §6, §9), `IPM-08-BACKTESTING-ACCEPTANCE.md` (§G ISO-003/ISO-004, §M), `IPM-08-HISTORICAL-DATASET-STORAGE.md`, `packages/backtesting/src/run-storage.ts`, `packages/backtesting/src/run-workspace.ts`.

## 1. Verified repository constraints

The existing backtesting persistence has these characteristics:

- Historical datasets live in a dedicated SQLite catalog (`catalog.sqlite`, schema version 1) with immutable SHA-256-addressed CSV artifacts, append-only dataset versions, digest/byte-length verification before load, non-destructive integrity reporting, verified standalone backup/restore bundles, owner-only (`0600`) catalog permissions and `realpath` repository-containment checks. The dataset catalog is never the household workspace database and never writes investment-ledger records.
- The simulator (`runSimulation()`, engine `simulation-v2-next-bar-open`) is a pure library function. It returns a complete `SimulationRunResult` — run/configuration identity, engine version, strategy digests, dataset/universe/calendar versions and digests, execution assumptions, per-decision audit trails with orders/fills/costs, metrics, limitations and the survivorship-bias statement — but it persists nothing. Its `runId` is the run configuration id, so two different runs of the same configuration share a `runId`; `runId` is not a run identity.
- Acceptance §G (ISO-003/ISO-004) already requires that a persisted run keep exact input digests, strategy/engine/cost/calendar versions, assumptions, warnings and generated event history, and that a later input or strategy change leaves the existing run immutable and pointing at its original versions/digests. No persistence contract existed to satisfy them until this document.
- The ADR §4 out-of-scope list deferred "persistent schema migration before a run-result persistence contract is separately reviewed". This document is that separately reviewed contract, and it requires no migration: run records live in a separate catalog, so the dataset catalog schema is untouched.

These constraints make the dataset catalog a poor place for run results (different lifecycle, different identity, no migration budget) and the household workspace snapshot a poor place for the same reasons that excluded bulk OHLCV rows.

## 2. Proposed decision

Store complete run results in a dedicated local run catalog, following the dataset-storage patterns exactly:

1. **Run catalog:** a dedicated SQLite database (`runs.sqlite`, schema version 1, built-in `node:sqlite`, WAL, full synchronous durability) that indexes run records only. It stores the run-record id, configuration id, engine version, currency, decision count, byte length and stored-at time — never the run contents.
2. **Immutable run-artifact store:** a filesystem directory outside the repository for the canonical JSON bytes of each complete run record, stored by the SHA-256 digest of those bytes (`sha256/xx/yy/<digest>.json`). The catalog references the artifact by digest and byte length.
3. **Content addressing:** the run-record id IS the SHA-256 digest of the canonical JSON of `{ format: 'PFO-BACKTEST-RUN-RESULT', formatVersion: 1, configuration, result }`. Canonical JSON sorts object keys (code-unit order), keeps array order, drops `undefined` object properties and renders `undefined` array elements as `null` — the same rules `JSON.stringify` applies, minus key-order dependence. Two equal run records always canonicalize to the same bytes and therefore the same id.
4. **Host-facing workflow:** `BacktestRunWorkspace` (`packages/backtesting/src/run-workspace.ts`) is the explicit entry point, mirroring `BacktestDatasetWorkspace`. It resolves run paths with `resolveBacktestRunStoragePaths()` and opens the dedicated run store. It is a local library boundary, not a dashboard route.

### 2.1 What is stored per run

One run record contains the full run result plus the full run configuration it was produced from:

- **Configuration:** the complete `BacktestRunConfiguration` — window, `recordedAtCutoff`, INR currency and initial capital, dataset ids, universe/calendar ids and versions, universe selection, survivorship-bias acknowledgement, strategy descriptor, execution policy, cost-model descriptor, point-in-time requirement and corporate-action policy.
- **Result:** the complete `SimulationRunResult` — `runId` (= configuration id), engine version `simulation-v2-next-bar-open`, `executionTiming: 'next-bar-open'`, strategy id/version/digests, `configurationId`, currency, `recordedAtCutoff`, dataset versions (id, version, content digest, instrument id), universe and calendar versions, execution assumptions (fixed fee, proportional commission, slippage, partial-fill policy, volume participation, insufficient-volume policy), corporate-action policy and limitation, survivorship-bias statement, per-decision audit trails (member instruments, survivorship statement, disclosures, withheld counts, orders with signal time, execution time, fill bar, fill price, cost breakdowns, shortfalls, cash/holdings/portfolio value), metrics (initial/final values, total return, total costs/slippage, max drawdown with peak/trough/recovery, XIRR, each with its unavailable reason when absent), limitations and disclosures.
- **Storage metadata (not part of the digest):** `storedAt` (when the record was first stored) and the catalog index fields above. Two stores of the same run content share one id and one record; the original `storedAt` is kept.

### 2.2 Content addressing and identity

- The digest is computed over the canonical JSON, never over in-memory object layout or pretty-printed text. A stored result is verifiable against its digest at any time: re-hash the stored bytes, re-canonicalize the parsed payload, and compare both to the record id.
- A re-run is a new record when its result differs in any way (different fills, metrics, strategy version, dataset correction — anything changes the canonical bytes and therefore the digest). A re-run whose result is byte-identical is the same record: storing it again is idempotent and returns the original record with its original `storedAt`; nothing is rewritten.
- The configuration id is not a run identity and must never be used as one: many distinct run records may share one configuration id. The dashboard run route (Workstream F) must display and link runs by digest id.
- Storing the identical run twice does not create a duplicate, and storing a different run never overwrites the first: the catalog primary key is the digest, and SQLite immutability triggers forbid UPDATE/DELETE on both run tables.

### 2.3 Immutability

- Stored runs are never updated in place. There is no update API, and SQLite `BEFORE UPDATE`/`BEFORE DELETE` triggers on `run_records` and `run_artifacts` enforce append-only semantics even for callers that bypass the TypeScript API (a test pins all four forbidden paths).
- A correction to inputs (dataset revision, strategy change, cost change) produces a new run record with a new digest; the old record keeps pointing at its original versions and digests (acceptance ISO-004).
- The run store refuses to open a dataset catalog file: if the catalog path already contains dataset tables, construction throws. Run and dataset catalogs are separate files by construction, and run paths resolve to sibling directories (`backtesting-run-catalog`/`backtesting-run-artifacts`) distinct from the dataset paths.

### 2.4 Fail-closed validation

`validateBacktestRunResult()` runs before anything is stored, and again on every load. A run result is rejected (nothing stored, nothing served) when:

- the engine version is not `simulation-v2-next-bar-open` or the execution timing is not `next-bar-open`;
- the currency is not INR anywhere (result, configuration, initial capital, cost model);
- any timestamp is not a canonical UTC ISO-8601 string;
- any digest (strategy, cost model, dataset) is missing or not lowercase SHA-256 hex;
- the result's strategy, universe, calendar, corporate-action policy, `recordedAtCutoff`, slippage, volume participation or insufficient-volume policy does not match its configuration;
- the result's dataset ids do not match the configuration's dataset ids exactly;
- any dataset version the result claims is unknown: every claimed `(id, version, contentDigest)` must match exactly one entry of the dataset provenance the caller supplies (the datasets actually loaded for the run), and the provenance must contain nothing the result does not claim. The store verifies the id/version/digest binding; the dataset `instrumentId` in the result is recorded as claimed by the run producer, and instrument identity is established by the simulator's own context validation at run time, not re-checked at storage time;
- decision times are empty or not strictly increasing, holdings are unsorted/duplicated, or order fields are inconsistent (filled + shortfall ≠ requested; status inconsistent with filled quantity; execution time not after signal time; fill-bar start/end mismatch; reference open present exactly when a fill bar was resolved);
- the money does not reconcile: per-order gross = filled × executed price, fixed fee equals the run assumption, commission equals `round(gross × bps / 10000)`, slippage equals `|executed price − reference open| × filled`, net cash equals the buy/sell cost formula, metric totals equal the sums of per-order costs/slippage, final cash equals initial capital plus all net cash movements, and each decision's cash and holdings equal initial capital plus the orders whose fill session had opened by that decision time;
- the payload is not plain JSON (non-finite numbers, `undefined`/function/symbol/bigint values, class instances) or exceeds the first-release limits (16 MiB canonical JSON, 100,000 decisions).

A corrupt or tampered stored run fails verification explicitly and is never silently repaired or served: `loadRun()`/`loadRunJson()` throw, `verifyRun()` returns `{ ok: false, reason }`, and `checkIntegrity()` reports the digest in `corruptArtifacts`/`catalogErrors`. A missing artifact blocks loading the same way.

### 2.5 Safe write and crash recovery

The write lifecycle mirrors the dataset import lifecycle:

1. Validate the run result, configuration and dataset provenance (`validateBacktestRunResult()`).
2. Canonicalize the record and compute its SHA-256 id; reject oversized records.
3. If the digest already exists, verify the stored record and return it (idempotent re-store).
4. Flush the canonical bytes to a uniquely named staging file (`.staging/<uuid>.part`, mode `0600`), then publish it to its digest-derived location with a hard link that never replaces an existing digest.
5. Commit the artifact reference and run-record index in one catalog SQLite transaction.
6. Return success only after the published artifact and the reloaded record have been verified.

The filesystem and SQLite catalog cannot share one atomic transaction. Therefore:

- A crash after artifact publication but before catalog commit may leave an unreferenced object. Reconciliation reports it as an orphan; automatic deletion is not permitted.
- A catalog row must never be committed before the referenced artifact is durably published and verified.
- A catalog reference to a missing or digest-mismatched artifact is an integrity error and the run is unavailable.
- Staging files must be uniquely named and are reported by integrity checks; they are not silently deleted.

### 2.6 Retention — explicit keep-all until an approved policy exists

- Stored runs are never automatically deleted, pruned or expired. There is no delete/prune/expire API on `BacktestRunStore` or `BacktestRunWorkspace`, and a test pins the absence of every such operation name (`deleteRun`, `pruneRuns`, `expireRuns`, and siblings) on the store instance and prototype.
- Retention follows the proposed retention/licensing policy (Workstream G) only once that policy is approved. Until then the rule is keep-all, recorded here and in the store's documentation.
- Retention, backup and restore-activation are separate decisions: this contract defines neither a run backup bundle nor a restore/activation procedure. The G restore-activation design (pointer file / active-store switching) is explicitly NOT implemented here and needs owner approval of G's D1 first.

### 2.7 Catalog contents and boundaries

The run catalog stores the index only, not the run contents:

- Run-record digest (primary key), configuration id, engine version, currency (`INR` only, enforced by a CHECK constraint), decision count, byte length, stored-at time.
- Run-artifact digest (primary key), byte length, relative path, created-at time.
- Schema version in `backtest_run_storage_meta` (currently 1).

No live investment transaction, valuation, cash movement, FIFO lot, statement evidence or real account data is copied into this catalog. No household-ledger collection is touched by any run-store operation. The run store does not mutate datasets: it only reads the dataset provenance its caller supplies.

## 3. Alternatives considered

| Option | Assessment |
|---|---|
| Add run tables to the dataset catalog | Rejected for this increment: requires a dataset-catalog schema migration (ADR §4 deferred migrations until this contract), couples run lifecycle to dataset lifecycle, and risks the dataset catalog's append-only guarantees. A separate catalog keeps both stores independently versioned. |
| Store run results in the household workspace snapshot | Rejected: couples research-result volume to financial-workspace saves, the 10 MiB payload validation, and the household backup lifecycle — the same reasons that excluded bulk OHLCV rows. |
| Use the configuration id as the run id | Rejected: `runId` is the configuration id, so distinct re-runs of one configuration would collide. Content addressing gives every distinct result its own id and makes identical re-runs idempotent. |
| Store only the run-result JSON file, no catalog | Rejected: no index for listing, no integrity reporting across records, no atomic publication boundary, and no guard against sharing the dataset catalog. |
| Allow in-place update of a stored run (re-run overwrites) | Rejected: destroys the audit trail acceptance ISO-004 requires. A re-run is a new record; the old record is evidence of what was actually computed. |
| Automatic retention/pruning on store | Rejected: retention is a licensing/policy decision (Workstream G), not a storage default. Keep-all until an approved policy exists. |

## 4. Security, privacy and licensing requirements

- All run catalog and artifact paths default outside the Git repository (sibling directories under the same application data root as the dataset paths) and are configurable through `PFO_BACKTEST_RUN_CATALOG_PATH` / `PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY` (both or neither, absolute, disjoint trees). The same `realpath` canonicalization, repository-root anchor (`pnpm-workspace.yaml` ancestor, not `process.cwd()`) and explicit `repositoryRoot` override apply as for datasets.
- Catalog SQLite files and their `-wal`/`-shm`/`-journal` sidecars are restricted to owner-only `0600` permissions (non-Windows) when a store is opened, mirroring the dataset catalog and household workspace database.
- The run store refuses to open a file that already contains dataset tables, so a misconfigured run path can never write run tables into the dataset catalog.
- Run records contain simulated results and configuration metadata only — no credentials, no real account data, no live market-data files. Never log full run-record contents or local paths in user-facing errors.
- The run store is local-only in this increment: no dashboard route, no network access, no auth or login (none is added; a future dashboard read endpoint must sit behind the existing `PFO_BACKTESTING_ENABLED` opt-in and loopback-only check, per the dashboard's existing boundary).

## 5. Implementation status and validation

Implemented in `packages/backtesting/src/run-storage.ts` (store, validator, canonicalizer) and `packages/backtesting/src/run-workspace.ts` (host workflow), with run-path resolution in `packages/backtesting/src/host-storage-paths.ts` (`resolveBacktestRunStoragePaths()`):

- A dedicated SQLite run catalog with schema versioning, strict tables, foreign keys, WAL and full synchronous durability, plus immutability triggers on both tables.
- Canonical-JSON SHA-256 content-addressed run artifacts (`.json`), flushed staging files and no-overwrite hard-link publication, with idempotent re-store of identical content.
- Fail-closed validation before storage and on every load, including dataset-provenance binding, configuration coherence and full money reconciliation (per-order gross/fees/commission/slippage/net cash, metric totals, final cash, per-decision cash and holdings).
- Digest/byte-length/canonical-form verification before a run is served; `verifyRun()` reports without throwing, `checkIntegrity()` reports missing/corrupt/orphan/staging evidence without deleting anything.
- Owner-only (`0600`) catalog file permissions, `realpath` canonicalization before repository-containment checks, a repository-root anchor with an explicit `repositoryRoot` override, and a refusal to share a dataset catalog file.
- No delete/prune/expire API; a test pins its absence. No dashboard route, no backup/restore, no restore activation, no household-ledger touch.
- Regression tests in `packages/backtesting/tests/run-storage.test.ts` store genuine `runSimulation()` outputs (buy 10 at the first decision, sell 10 at the third; final cash INR 9900) and cover byte-faithful round-trip, idempotent re-store, distinct re-run records, unknown-dataset-version and digest-mismatch rejection, non-canonical-timestamp and non-INR rejection, strategy/slippage mismatch rejection, metric and decision-cash reconciliation rejection, the 16 MiB limit, tampered-artifact and missing-artifact failure, append-only trigger enforcement, no-deletion pinning, interruption recovery with orphan reporting, path rejection, `0600` permissions, dataset-catalog sharing refusal, unknown-id verification and workspace round-trip. Run-path resolution is covered in `packages/backtesting/tests/host-storage-paths.test.ts`.

Local verification (2026-11-29, Workstream J, unpushed): full suite 108 files / 1068 tests passed (+1 file, +26 tests), backtesting 8 files / 136 tests, root build/typecheck/ESLint passed. Chromium browser smoke not run locally; `pnpm audit` blocked by sandbox policy; CI not run from this environment (no push).

## 6. Required validation before release

The implementation increment must test at least:

1. Exact canonical-JSON digest and byte-length verification, and byte-faithful round-trip of what was written.
2. Idempotent re-store of identical content; distinct re-run produces a distinct record and leaves the original unchanged.
3. Unknown dataset version, missing digest and digest/provenance mismatch rejected before storage.
4. Non-canonical timestamps and non-INR currency rejected before storage.
5. Strategy, slippage, universe, calendar and corporate-action mismatch with the configuration rejected.
6. Metric and per-decision cash/holdings reconciliation failures rejected.
7. Tampered or missing stored artifacts block loading, fail verification explicitly and are never repaired or served.
8. Append-only enforcement at the SQLite boundary for run records and artifacts.
9. No delete/prune/expire operation exists on the store or workspace.
10. Crash after artifact publication and before catalog commit leaves a reported orphan and a reopenable store.
11. Run paths resolve outside the repository, in disjoint trees, and never onto dataset paths; the store refuses a dataset catalog file.
12. All existing dataset, simulator and household-workspace tests remain unchanged and passing.

## 7. Remaining decisions and release gates

- Retention/licensing policy (Workstream G): how long run records are kept, and under what approved procedure — if any — a run record may ever be removed. Until approved, keep-all.
- Run backup/restore: whether run records join the dataset backup bundle, get their own bundle, or are re-derived by re-running. No bundle format is defined here.
- Restore activation (G's D1): whether a restored run catalog may become the active one, and by what explicit operator step. The pointer-file/switching design is not implemented here.
- Dashboard integration: a read endpoint (and any future run-listing UI) behind the existing `PFO_BACKTESTING_ENABLED` opt-in and loopback-only check; no dashboard route is added by this increment.
- Whether the dashboard run route (Workstream F) stores every run automatically or only runs the operator explicitly asks to keep — a product decision, not a storage default.
- Benchmark/risk-adjusted metrics (Workstream C) extend run results, not this store: new metric fields are covered by the digest automatically, but their validation rules belong to the metrics contract.
- Resource ceilings beyond the first release (16 MiB canonical JSON, 100,000 decisions) if runs grow beyond the current envelope.

The run catalog schema is independently versioned and currently at version 1. A future migration policy must preserve append-only run provenance and artifact integrity. This increment remains local-only and does not imply provider access, broker integration, dashboard exposure or workspace schema migration.
