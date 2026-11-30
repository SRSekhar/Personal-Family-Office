# IPM-08 — Simulator dashboard integration (Workstream F, 2026-11-29)

## What this is

The deterministic simulator (`runSimulation()`, engine
`simulation-v2-next-bar-open`, `packages/backtesting/src/simulation.ts`)
is now reachable from the local dashboard, read-only-first, behind the
existing `PFO_BACKTESTING_ENABLED=true` opt-in. A run reads only
already-imported immutable datasets, executes explicit orders, and
returns the run result once. It does not persist the result, download
data, connect to a broker, place a live order, or mutate any household
ledger, cash ledger, FIFO lot, valuation or statement record.

## Route

`POST /api/v1/backtesting/runs` (`scripts/dashboard/serve.mjs`), loopback-only
under the same `isSafeLocalApiRequest` check as the other backtesting
endpoints, `Content-Type: application/json` required (415 otherwise),
16 MiB body limit, 201 with `{ run }` on success.

The request body must contain exactly these keys — no more, no fewer:

| Key                    | Meaning                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configuration`        | `BacktestRunConfiguration` **without** `strategy` (the server derives it; a caller-supplied `strategy` is rejected)                                             |
| `universe`             | Explicit `BacktestUniverse` JSON (no universe store exists yet)                                                                                                 |
| `calendar`             | Explicit `BacktestTradingCalendar` JSON (no calendar store exists yet)                                                                                          |
| `datasetSelections`    | `[{ id, version }]` — references to already-imported immutable datasets only                                                                                    |
| `decisionTimes`        | Strictly increasing canonical UTC ISO-8601 timestamps (max 1,000)                                                                                               |
| `orders`               | `{ decisionAt: [{ instrumentId, side, quantity }] }` — explicit order intents only (max 10,000 total)                                                           |
| `executionAssumptions` | `{ fixedFeeMinorUnits, proportionalCommissionBasisPoints, slippageBasisPoints, partialFillPolicy: 'partial-fill' }` — every cost field explicit, including zero |

Request validation lives in `scripts/dashboard/backtesting-run.mjs`
(`buildBacktestRunInput()`):

- Datasets are loaded by ID/version through
  `BacktestDatasetWorkspace.loadDataset()`; an unknown version is a 404.
  **No browser-supplied filesystem path is ever accepted** — there is no
  file input on the run view and no path-like field in the request (the
  restore endpoint's backup-ID-only pattern is followed here by
  dataset-ID-only references). The existing CSV import remains the only
  upload path and keeps its server-side validation (versioned manifest,
  strict header, digests, fail-closed).
- `configuration.datasetIds` must list exactly the `datasetSelections`
  ids, in the same order.
- Currency must be INR; datasets, universe and calendar are validated
  with `validateBacktestRunConfiguration()` /
  `validateBacktestUniverse()` / `validateBacktestTradingCalendar()`,
  so the NSE-only, daily (1d)-only, reviewed-license, complete-coverage
  and point-in-time rules of the first release all apply, and
  `runSimulation()` re-validates everything before executing.
- Execution-assumption slippage must equal the configuration slippage;
  a missing cost field rejects the run — zero is never assumed.

## Strategy: explicit orders only

The route offers exactly one strategy, `explicit-orders` (version `1`).
The caller lists order intents per decision time; the server derives
the strategy descriptor digests from the canonical JSON of those
intents (SHA-256: implementation digest over `{ id, version, orders }`,
parameters digest over `orders`) and injects the descriptor into the
run configuration, so the digest recorded in the result always
describes exactly what ran. The strategy callback returns only the
intents for its decision time. No uploaded code, no arbitrary strategy
implementation, no strategy parameter language is executed. A
general-purpose strategy authoring UI is deliberately out of scope
until a reviewed strategy contract exists.

## Result shown

The dashboard view (`apps/dashboard/backtesting-run.js`, section
`#backtesting-runs` in `apps/dashboard/index.html`) renders the
`runSimulation()` result verbatim: engine version and execution
timing, final portfolio value and cash (integer paise rendered as INR),
total return, maximum drawdown and XIRR (each with its unavailable
reason when it cannot be computed), total costs and slippage, the
per-decision audit trail (cash, holdings, portfolio value, and every
order with signal time, fill time, fill price and shortfall reasons),
the survivorship-bias statement, limitations/disclosures, the
corporate-action limitation and the execution-timing limitation.
Money is integer paise throughout; the UI only formats paise as INR.

## Run report export (cycle 4)

Because a run result is not persisted, the runs section offers the
result as a downloadable report once a run completes
(`apps/dashboard/backtesting-run-report.js`; buttons
`#backtesting-run-export-html` / `#backtesting-run-export-csv`,
disabled until a run renders, re-disabled if the next run fails).
Filenames are `pfo-backtest-run-<runId>.html` / `.csv`.

- The export validates the exact `SimulationRunResult` the dashboard
  received before rendering anything, and refuses to export an
  inconsistent result: total return must equal final value minus
  initial capital over initial capital; every order's filled plus
  shortfall quantity must equal its requested quantity; a fill exists
  exactly when an executed price and execution time are recorded;
  decision times must be strictly increasing; every metric must carry
  an unavailable reason exactly when it is unavailable. Currency must
  be INR and execution timing `next-bar-open`.
- The standalone HTML report is script-free with no remote assets:
  run summary (final value/cash, initial capital, total return,
  maximum drawdown with peak/trough/recovery, XIRR, costs, slippage),
  benchmark and risk-adjusted metrics (each shown with its unavailable
  reason when not requested or not computable), run provenance
  (strategy digests, universe, calendar, recorded-at cutoff, execution
  assumptions, corporate-action policy and adjustment opt-ins, quantity
  policies, requested risk metrics), dataset versions with content
  digests, the per-decision audit trail, the full order table, applied
  corporate-action adjustments and enforced evidence, and the run's
  limitations, disclosures, execution-timing and quantity-policy
  limitations.
- The CSV export carries the same figures in fixed 28-column rows
  (`Summary`, `Metric`, `Dataset`, `Decision`, `Holding`, `Order`,
  `Disclosure`), with formula-safe text cells. It adds no data: every
  row is derived from the validated run result.
- The export does not change what a run is: it reports the run that
  already happened, including its corporate-action and survivorship
  limitations, and it never re-runs the simulation, fetches data, or
  writes to any store.

## What is intentionally NOT here

- **No authentication, and no fake login.** The dashboard has no auth
  or session system. The run route is loopback-only by design (server
  binds `127.0.0.1`; the API rejects non-loopback hosts, cross-site
  fetch sites and mismatched origins). It must not be exposed on a LAN
  or publicly. Adding authentication is a separate, separately reviewed
  design decision; the BACKLOG items asking for "authenticated routes"
  remain open and are not satisfied by this work.
- **No run-result persistence.** Results are returned once and not
  stored, so a run is reproducible only by re-submitting the same
  request against the same immutable dataset versions (run ID =
  configuration ID; digests pin the orders). Persisting runs is an open
  item (see BACKLOG).
- **No universe/calendar store.** Universe and calendar are supplied
  per request as explicit JSON and validated; they are not stored or
  versioned by the dashboard. A stored, versioned universe/calendar
  workflow is an open item.
- **No live data, broker, BSE/intraday, household-ledger mutation,
  fabricated market data or destructive deletion.** First-release
  constraints (NSE daily OHLCV 1d, INR, integer paise) are enforced by
  the run-configuration validator and the simulator.

## Tests

- `scripts/dashboard/backtesting-run.test.mjs` (11 tests): request-boundary
  validation (caller-supplied strategy, extra/path keys, unknown
  dataset 404, dataset-ID mismatch, non-INR, slippage mismatch, orders
  outside decision times, unknown instrument, non-increasing/non-canonical
  times, unreviewed license) and equality of the route-built run's
  metrics/decisions/limitations with a direct `runSimulation()` call
  using the same explicit orders.
- `scripts/dashboard/serve.test.mjs`, "dashboard simulation run API"
  (4 tests): a synthetic simulation through the real HTTP route whose
  displayed result matches `runSimulation()` output exactly (final
  990,000 paise / INR 9,900, total return −1%); 503 when backtesting is
  disabled or no runner is configured; 403 cross-origin; 415 non-JSON;
  404 unknown dataset; 400 invalid orders and missing costs.
- `apps/dashboard/tests/backtesting-run-report.test.js` (7 tests):
  the report validator, HTML renderer and CSV exporter run against a
  real `runSimulation()` result built through the dashboard request
  boundary (same synthetic −1% scenario), checking the exact figures,
  unavailable-metric reasons, HTML escaping / CSV formula
  neutralisation, rejection of identity-violating runs, and the static
  wiring of the export buttons and navigation.
- All fixtures are synthetic and labelled as such; no live market data
  is used anywhere in these tests.
