# Backtesting research environment (Mission 7)

How the backtesting engine is used as a dependable research
environment: which datasets may be run, how strategies are defined
and sized, which metrics a run reports and what they mean, where
runs are stored and compared, and what the environment deliberately
does **not** do.

All prices in the fixtures and examples are synthetic INR values.
Nothing here executes a trade, connects to a broker, or changes a
household record.

## What is preserved from the engine

- **Decision-time projection (TIME-007 / UNI-007)** is the sole
  information source. A strategy rule reads only the projected view
  (bars available at the decision time, point-in-time universe
  memberships, corporate-action evidence) and the settled portfolio
  snapshot. There is no parallel data-visibility implementation.
- **Next-bar-open execution (EXEC-001 / simulation-v2).** A decision
  at 10:05 on day N fills at the open of the next eligible trading
  session, never at the signal bar's close. A decision's own orders
  are pending at that decision: cash and holdings reflect fills from
  earlier decisions only.
- **Point-in-time universe and data availability.** Memberships and
  bars withheld by the projection are never visible to a strategy.
  Survivorship bias is stated with every run; nothing here proves a
  universe definition is survivorship-bias-free.
- **Corporate actions** are enforced from supplied evidence only.
  Split restatement and dividend cash credit are explicit caller
  opt-ins, default off, labelled caller assumptions; no policy
  adjusts a price, holding quantity or cash silently.
- **Costs and slippage** are explicit configuration, including zero.
  A run with a missing cost value is rejected rather than assuming
  zero. Every fill records its fee, commission and slippage.
- **Scope:** NSE, daily OHLCV, interval `1d`, INR only, integer-paise
  accounting, whole shares, market orders. BSE and intraday are out
  of scope until a separate scope decision (D-M6-MD-2).

## Dataset licensing eligibility

A dataset carries its licence on its source
(`licenseStatus` + optional `permittedUses`, recorded from the
licence terms, never inferred). The six eligibility states are:

| State                      | Meaning                                                                                        | May run? |
| -------------------------- | ---------------------------------------------------------------------------------------------- | -------- |
| `licensed_for_backtesting` | Licence explicitly permits backtesting (or legacy `reviewed` with no `permittedUses` recorded) | Yes      |
| `licensed_for_analysis`    | Licence permits analysis only                                                                  | No       |
| `licensed_for_display`     | Licence permits display only                                                                   | No       |
| `permission_required`      | Licence requires permission that is not recorded                                               | No       |
| `restricted`               | Licence restricts the use (e.g. NSE bhavcopy)                                                  | No       |
| `unknown`                  | Licence unreviewed or unreadable                                                               | No       |

Resolution (`resolveDatasetEligibility` in
`packages/backtesting/src/dataset-eligibility.ts`):

- `restricted` → `restricted`, whatever `permittedUses` says.
- `unreviewed` → `unknown`.
- `reviewed` with no `permittedUses` → `licensed_for_backtesting`
  (preserves the pre-existing meaning of `reviewed`).
- `reviewed` with explicit `permittedUses` → the highest permitted
  use governs: backtesting beats analysis beats display; an empty
  list → `permission_required`.

Enforcement is fail-closed at three layers, and every refusal names
the resolved state:

1. `validateBacktestRunConfiguration` refuses a dataset whose
   licence is not `reviewed`, and then refuses any reviewed dataset
   whose eligibility is not `licensed_for_backtesting`.
2. `runDatasetQualityGate` reports an error finding naming the
   eligibility state.
3. The dashboard run route refuses the run before any window runs
   (the simulator is the same entry point, so the same refusal
   applies to explicit orders and to strategy definitions).

**NSE bhavcopy stays `restricted` and is refused for runs.**
NSE's Terms of Use (updated 29/10/2025) prohibit
systematic/automated data collection, redistribution without prior
written permission, and use of the data for gaming, virtual trading
or simulation (finding D-M6-MD-1). The bhavcopy provider performs
no scheduled polling and is wired to no automatic workflow. Before
any bhavcopy-sourced dataset is used in a backtest run, the owner
must obtain NSE's prior written permission or direct a licensed
vendor instead. Display permission does not make a dataset eligible
for simulation.

## Strategy definitions

A run takes exactly one strategy source:

- **`orders`** — an explicit per-decision order script
  (`explicit-orders` strategy; digests derived from the canonical
  orders JSON), or
- **`strategyDefinition`** — a validated strategy definition
  compiled by the backtesting package
  (`validateStrategyDefinition` + `compileStrategyDefinition`).
  Both at once, or neither, is rejected. A caller-supplied
  `configuration.strategy` is always rejected, so two strategy
  descriptions can never disagree about what ran.

A definition has rules, sizing, an exit policy and optional
constraints. Rules are `close-above/below-moving-average` and
`close-above/below-previous-close` on visible bars only. Sizing
modes:

- `fixed-quantity` — a fixed whole-share quantity.
- `fixed-cash-minor-units` — whole shares for a fixed paise amount,
  rounded down.
- `percent-of-portfolio-value` — a fraction in (0, 1] of the settled
  portfolio value (cash + holdings valued at the latest visible
  close, in whole paise), rounded down to whole shares. No order is
  placed when the fraction buys less than one share, when the
  portfolio cannot be valued (a settled holding has no visible
  close), or when a close is not whole-paise.

Constraints are caps, never resizers. A buy that would breach a cap
is skipped entirely; sells are never constrained:

- `maxPositionFractionOfPortfolio` — one position may not exceed
  this share of the settled portfolio value.
- `maxPositions` — at most this many simultaneous positions.
- `maxExposureFraction` — total invested value may not exceed this
  share of the settled portfolio value.

Every definition is validated (unknown fields rejected, at most 8
rules, no duplicate rules, sizing and constraints range-checked)
and its descriptor digest changes when any parameter changes, so a
run record always names exactly what ran.

## Metrics

Every run reports the following in `run.metrics`; a metric that
cannot be computed is `null` with a reason, never invented.

- **Total return** — final value / initial capital − 1.
- **CAGR** — `(final / initial)^(1/years) − 1` over 365.25-day
  years, from the run start to the **last decision time**. CAGR
  annualises the realised holding-period return; **XIRR** is the
  money-weighted return from the dated cash flows (initial capital
  as the outflow at the run start, final value at the last
  decision). They answer different questions and are not
  interchangeable: CAGR assumes a single lump sum held for the
  whole period, XIRR weights every dated flow. A run with no
  decisions, non-positive capital or a zero-length window reports
  CAGR unavailable with a reason.
- **Maximum drawdown** (with peak / trough / recovery timestamps),
  **volatility**, **Sharpe** and **Sortino** ratios, **turnover** —
  as before, all with explicit configuration and no defaults.
- **Win rate** — winning closed trades / closed trades.
- **Trade statistics** (FIFO lot matching, in decision order):
  one closed trade per sell fill event; the buy cost basis is the
  cash actually paid (price + fees + commission + slippage) and the
  sell proceeds are the cash actually received, so realised P&L is
  net of costs. Reported: closed / winning / losing / breakeven
  counts, win rate, total realised P&L, gross wins and losses,
  profit factor (null with no losing trade), average and largest
  win/loss, open trade count and open position value (final value
  minus final cash). A sell with no matching buy lot is counted in
  `unmatchedSellQuantity` and excluded from realised P&L rather
  than invented into a lot.
- **Exposure** — per-decision invested fraction
  `(value − cash) / value`, averaged over decisions
  (`averageExposure`), the maximum (`maxExposure`), and
  `timeInMarket`, the share of decisions holding at least one
  position.
- **Benchmark-relative** — benchmark total return, alpha vs
  benchmark, tracking error, information ratio (unavailable with
  reasons when no benchmark was supplied).

Worked example (the EXEC-001 fixture, hand-computed): buy 10 at
₹100, sell 10 at ₹90, zero costs, decisions 2026-01-01T10:05 to
2026-01-04T10:05. Final value ₹9,900, total return −1%. One closed
trade, realised −₹100, win rate 0. CAGR −65.81% (0.99 annualised
over 3.42 days). Exposure fractions 0, 110,000/1,010,000,
90,000/990,000, 0 → average 4.996%, maximum 10.89%, time in
market 50%.

## Walk-forward

Walk-forward windows now also report `cagr` per window and in the
per-kind aggregates, and `cagr` is a descriptive ranking metric
alongside `totalReturn`, `maxDrawdown` and `xirr`. Ranking is
descriptive only: it orders parameter sets by a chosen metric and
states that it selects, recommends or endorses no parameter set.
**No walk-forward threshold is validated or enabled here** — the
stability thresholds (D1–D7) remain an open owner decision, and the
stability mechanism stays flag-only with caller-supplied
thresholds and no defaults. A strategy is never enabled by a
walk-forward result from this environment.

## Run history and comparison

Completed runs are stored when the server was started with
backtesting enabled (`PFO_BACKTESTING_ENABLED=true`): the server
opens a `BacktestRunWorkspace` and stores each completed run
(configuration, result, dataset provenance) in the dedicated run
catalog. The run-record id is the SHA-256 digest of the canonical
run-record JSON; storing the identical run again returns the
original record. There is **no delete, prune or expiry operation**
— stored runs are kept until a separately approved retention
policy says otherwise.

Server routes (loopback-only, same operator-token gate as the other
backtesting routes):

- `POST /api/v1/backtesting/runs` — executes a run; response is
  `{ run, runStored, runId? }`. When no run workspace is
  configured the run still executes and returns, with
  `runStored: false`. A storage failure never loses the result:
  the run is returned with `runStored: false` and a
  `runStorageError`.
- `GET /api/v1/backtesting/runs` — list stored runs (id,
  configuration id, engine version, currency, decision count,
  stored-at).
- `GET /api/v1/backtesting/runs/:id` — load a stored run record
  with its digest verification (`{ record, verification }`).
- `GET /api/v1/backtesting/runs/compare?ids=a,b` — compare 2–10
  stored runs.

`compareRuns` (`packages/backtesting/src/run-comparison.ts`)
reports one row per metric — total return, CAGR, XIRR, maximum
drawdown, volatility, Sharpe, Sortino, win rate, turnover,
average exposure, time in market, benchmark return, alpha,
tracking error, total costs, total slippage, closed trades, total
realised P&L — with per-run values, unavailable reasons, deltas
against the first run, and `higherIsBetter` (null where no
directional preference is defined). Runs in different currencies
are refused (no FX is invented). Warnings are raised when the
runs differ in strategy, engine version, dataset version or
configuration id. Comparison ranks nothing and is not a stability
verdict.

Dashboard views:

- **Simulation runs** — the run request (JSON: configuration,
  universe, calendar, dataset selections, decision times, exactly
  one of `orders` / `strategyDefinition`, execution assumptions),
  the per-decision audit trail, and the full metric summary
  including CAGR, win rate, exposure and trade statistics.
- **Run history** — stored runs, newest first, with checkboxes to
  select runs and compare them side by side. Export remains
  available per run as a standalone HTML report or CSV
  (`backtesting-run-report.js`), which now also carries the new
  metrics and trade statistics.

## What this environment does not do

- No live trading, broker connection, or household-ledger
  mutation. Paper portfolios are separate from real records.
- No invented market data, prices, balances, holdings or returns.
  Missing prices are never silently filled.
- No automatic dataset polling, no automatic run path, no
  scheduled work.
- No retention, deletion, pruning or restore activation — those
  decisions (D1–D8) are still open and Proposed, not approved.
- No strategy is enabled by a walk-forward result; no threshold
  is validated or defaulted.
- Browser end-to-end coverage of the new views belongs to the
  dashboard workstream (Agent 6), not this increment.

## Files

- `packages/backtesting/src/dataset-eligibility.ts` — eligibility
  states and resolution.
- `packages/backtesting/src/run-metrics.ts` — CAGR, FIFO trade
  statistics, exposure.
- `packages/backtesting/src/run-comparison.ts` — descriptive
  run comparison.
- `packages/backtesting/src/strategy-definition.ts` — percent
  sizing and constraints.
- `scripts/dashboard/backtesting-run.mjs` — strategy-definition
  runs on the run route.
- `scripts/dashboard/serve.mjs` — run history routes and storage
  wiring.
- `apps/dashboard/backtesting-run.js` — run results view.
- `apps/dashboard/backtesting-run-history.js` — run history and
  comparison view.
- `apps/dashboard/backtesting-run-report.js` — HTML/CSV export of
  the new metrics.
