# Mission R — Quant Platform Architecture and Contracts

Date: 2026-12-27 (Day 1–2 slice). Base: live `main` `590d6505`
(PR #619, Wave P merged; Waves F–P are integrated, superseding the
queued-queue description in the 2026-12-25 assessment refresh).

Mission R extends the existing backtesting platform; it does not
recreate it. The simulator, decision-time projection (TIME-007 /
UNI-007), dataset eligibility, strategy definitions, walk-forward
evaluation, run storage and paper portfolio remain the canonical
modules. Mission R adds the layers that were missing between them:
a pinned indicator library, an append-only strategy registry, and
(this document) the architecture, contracts, workforce ownership
and event backlog for the days that follow.

Hard boundaries, unchanged: no live trading, no broker orders, no
moving money, no paid provider activation, no restricted or
unlicensed market data, and no invented prices, balances, holdings,
returns or market rules. Every figure an indicator produces is
arithmetic over caller-supplied bars from a dataset whose
eligibility was decided before the bars were read. Synthetic data
is for tests and demos only, never the primary experience.

## Architecture

```text
dataset eligibility (market-data)          <- may these bars be used at all?
        |
decision-time projection (backtesting)     <- which bars were knowable when?
        |
indicators (backtesting, Mission R)        <- pure arithmetic, pinned conventions
        |
strategy definition + registry (backtesting)
        |                                     named, digest-addressed, lifecycle-governed
simulator / walk-forward (backtesting)     <- next-bar-open fills, costs, policies
        |
run storage, paper portfolio, reporting    <- immutable records, drill-down
        |
AI commentary (ai / market-intelligence)   <- explains records; never computes
                                              figures, never executes
```

Rules that keep the layers honest:

- Indicators are pure functions of bars plus explicit parameters.
  They hold no state, read no clock, fetch nothing and know nothing
  about datasets, licences or instruments. A strategy may only
  compute an indicator over bars the decision-time projection made
  visible; the projection remains the only path from a dataset to a
  decision.
- Deterministic calculation and AI commentary stay separate. AI
  roles may summarise, compare and question registry entries, runs
  and reports; they may not originate a figure, a parameter, a
  signal or an order. Every number in an AI-authored artefact must
  trace to a deterministic record (digest, run id, dataset id).
- Nothing in the quant stack executes. Order intents exist only
  inside the simulator; there is no path from an indicator, a
  registry entry or an AI artefact to a broker.

## Contracts delivered Day 1–2

### Indicators (`packages/backtesting/src/indicators.ts`)

SMA, EMA, RSI, MACD, Bollinger Bands, ATR, ADX (+DI/−DI), VWAP,
momentum, ROC, realised volatility, volume SMA, relative volume
and OBV. The contract, pinned in the module header and tested
against hand-worked examples:

- **Explicit parameters, no defaults.** Every period, multiplier
  and annualisation factor is supplied by the caller; unknown or
  missing parameter fields reject. This module assumes no trading
  calendar (`periodsPerYear` is explicit) and no session boundary
  (VWAP is cumulative over exactly the bars supplied).
- **Warm-up is `null`, never a number.** Output aligns 1:1 with
  input; positions that cannot be established from the supplied
  data are unavailable, not zero and not computed from a shorter
  window. First-value indices: SMA/EMA/Bollinger/volume-SMA at
  `period - 1`; RSI/ATR/ADX-DI/momentum/ROC/realised-volatility/
  relative-volume at `period`; MACD at `slowPeriod - 1`, signal and
  histogram at `slowPeriod + signalPeriod - 2`; ADX at
  `2 * period - 1`; VWAP/OBV from index 0.
- **Conventions pinned:** Bollinger and realised volatility use
  population standard deviation; RSI, ATR and ADX use Wilder
  smoothing with the classic simple-mean/sum seeding; EMA seeds
  with the SMA of the first `period` values; relative volume's
  baseline excludes the current bar; OBV starts at 0. Changing any
  convention is a new indicator version, not an edit.
- **Absent volume fails closed.** VWAP, volume SMA, relative
  volume and OBV throw on any bar without volume. Absent volume is
  never treated as zero volume, so a volume-less dataset cannot
  silently produce volume indicators. A zero baseline makes
  relative volume `null`, not infinite.
- Invalid input (non-finite values, non-positive prices,
  `high < low`, negative volume) rejects with `RangeError`; bars
  are never repaired.

### Strategy registry (`packages/backtesting/src/strategy-registry.ts`)

Append-only record of strategy definitions, extending the existing
digest-addressed definition contract:

- Registering appends an immutable (deep-frozen) entry; there is no
  update or delete API. A changed definition is a new version.
- `(id, version)` and the parameters digest are both unique;
  duplicates reject rather than overwrite or silently deduplicate.
- `supersedesDigest` links a version to its same-id predecessor;
  chains are linear (one successor per entry).
- Lifecycle is `draft -> active`, `draft -> retired`,
  `active -> retired`; `retired` is terminal. Transitions are
  appended events; current state is derived by replay. At most one
  version of an id is active at a time.
- Persistence is the validated `strategy-registry-v1` JSON
  document: serialisation is append-ordered, and deserialisation
  replays entries and events through the same validation as live
  registration, recomputing digests. Tampered, truncated or
  reordered documents fail closed and are never partially loaded.
  Where the document lives (host storage, backup/restore) stays
  with the existing persistence boundary.

## Quant AI workforce — roles and ownership

The workforce is a set of named responsibilities, not autonomous
actors with execution rights. Each role owns artefacts; the owner
(Sekhar) owns every decision that changes money, data access or
lifecycle state.

| Role                  | Owns                                                                                                   | May not                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Data steward          | Dataset eligibility records, licence evidence, coverage/quality reports                                | Grant eligibility, ingest restricted data, invent bars                                                         |
| Indicator engineer    | Indicator library, conventions, hand-example tests                                                     | Change a pinned convention silently; add a default parameter                                                   |
| Strategy author       | Draft definitions and registry entries (draft only)                                                    | Activate or retire a version; place or simulate orders outside a run                                           |
| Backtest operator     | Run configurations, walk-forward evaluations, run records                                              | Edit a run record; re-run under a different digest unrecorded                                                  |
| Risk reviewer         | Constraint/cap review, drawdown and exposure drill-downs                                               | Waive a cap; resize an order to fit a cap                                                                      |
| AI research assistant | Commentary over records: summaries, comparisons, questions, each figure traced to a digest/run/dataset | Originate figures, parameters or signals; transmit private financial data externally; activate a paid provider |
| Release integrator    | PR shape, CI evidence, merge-pinned read-back, assessment refresh                                      | Mark queued or unmerged work COMPLETE                                                                          |
| Owner (Sekhar)        | Activation/retirement, licences, paid services, broker access, material financial assumptions          | —                                                                                                              |

Escalation: anything touching a hard boundary above stops at the
owner. Independent work continues; one blocked item never stops
the mission, and the blocker is recorded exactly.

## Event backlog

Events are the append-only facts the platform will record as later
Mission R days land. Day 1–2 delivers the first two; the rest are
backlog with owners, in dependency order. An event type is done
only when its producer, persistence, replay/validation and tests
exist — a type declaration alone is not delivery.

| #   | Event                                                                        | Producer                                | Owner                         | Status                                               |
| --- | ---------------------------------------------------------------------------- | --------------------------------------- | ----------------------------- | ---------------------------------------------------- |
| 1   | `strategy.registered` (entry append)                                         | Strategy registry                       | Strategy author               | Delivered Day 1–2                                    |
| 2   | `strategy.lifecycle-changed`                                                 | Strategy registry                       | Owner (activation/retirement) | Delivered Day 1–2                                    |
| 3   | `indicator.computed` (digest of params + input bars)                         | Indicator callers in strategies/screens | Indicator engineer            | Backlog                                              |
| 4   | `signal.evaluated` (rule truth values at a decision time, incl. unavailable) | Compiled strategy evaluation            | Strategy author               | Backlog                                              |
| 5   | `run.requested` / `run.completed` / `run.rejected`                           | Simulator entry points                  | Backtest operator             | Backlog (run records exist; event envelope does not) |
| 6   | `dataset.eligibility-changed`                                                | Licensed market-data platform           | Data steward                  | Blocked on licence/owner gate                        |
| 7   | `ai.commentary-attached` (traced to digest/run/dataset)                      | AI research assistant                   | AI research assistant         | Backlog; paid activation gated                       |
| 8   | `risk.cap-breached` (buy skipped, never resized)                             | Strategy constraints in simulator       | Risk reviewer                 | Backlog                                              |

## Assessment refresh

The product assessment (`docs/product/PRODUCT_ASSESSMENT_2026-12-25.md`)
is refreshed in the same change: Waves F–P are merged on `main`
`590d6505`, so the queued-queue classification is retired, and the
Mission R Day 1–2 slice (this document, indicators, registry) is
recorded as PARTIAL until this change itself is merged CI-green
and read back on `main`, then COMPLETE for that slice only. The
whole product remains PARTIAL at the same owner/external gates as
before (market-data licence, broker, paid AI activation, tax
confirmation); Mission R does not move those gates.

## Day 3 slice B — equity curve, drawdown path, cost drag (local)

Audit first: win rate, profit factor and FIFO trade statistics
(`run-metrics.ts`); volatility, Sharpe, Sortino, turnover, benchmark
total return, alpha, tracking error and information ratio
(`benchmark-metrics.ts`, explicit rates/benchmark only, no defaults);
maximum drawdown with peak/trough/recovery, CAGR, XIRR, total
return, per-fill fee/commission/slippage/tick adjustment and run
cost totals (`simulation.ts`); explicit position sizing
(fixed quantity / fixed cash / fraction of portfolio value,
`strategy-definition.ts`, reproducible from the recorded strategy
digests plus the registry entry) — all already existed and were not
rebuilt. Regression beta/correlation remain deliberately not
estimated (alpha is the arithmetic difference, as documented).

Genuine gaps implemented in `packages/backtesting/src/equity-curve.ts`
plus trade-statistic extensions in `run-metrics.ts`:

- `buildEquityCurve`: one point per recorded decision valuation
  (value, cash, holdings value, period return, cumulative return
  versus the explicitly supplied initial capital, running peak,
  drawdown from peak) with maximum/current drawdown, longest
  underwater stretch in decision points, and best/worst period
  returns. No initial-capital point is synthesised at an invented
  time; malformed valuations (out-of-order times, cash above value,
  non-positive value) throw, unsupported figures are null with a
  reason. Maximum drawdown reconciles with `SimulationMetrics`.
- `computeCalmarRatio`: CAGR / |maximum drawdown| over figures the
  caller already computed; unavailable, never infinite, at zero
  drawdown.
- `computeCostDrag`: fee/commission/slippage/signed-tick-cost
  attribution by side and as fractions of supplied initial capital;
  explicit costs and slippage reconcile with the run totals, and
  the all-in figure is attribution versus the reference open, never
  a second cash deduction.
- Trade statistics gain expectancy (mean realised P&L per closed
  trade), payoff ratio (average win / |average loss|, never
  infinite) and longest winning/losing streaks (breakeven breaks
  both). Stored-run validation reconciles the new fields when
  present and still loads legacy records that lack them; a
  fabricated expectancy or streak is refused.

Not in this slice: chart/UI rendering of the curve, benchmark
overlay series (needs the benchmark bars, which run records do not
carry — provenance only), and any change to stored run shape beyond
the additive trade-statistic fields.

## Day 4 — paper pre-trade risk, trading controls, breach alerts (local)

Audit first: the paper order lifecycle (open / filled /
partially-filled / rejected / expired / cancelled), next-bar-open
execution with partial fills bounded by virtual cash, holdings and
volume caps, FIFO realised/unrealised P&L, the cash-movement ledger,
dividend income, drawdown reporting and the append-only event
history (`paper-portfolio.ts`), plus strategy-level sizing caps at
strategy order-intent time (`strategy-definition.ts`: maximum
position fraction, maximum simultaneous positions, maximum invested
fraction) — all already existed and were not rebuilt. The genuine
gap: orders placed directly on a paper account bypassed every cap,
and there was no per-symbol/total exposure limit, daily-loss or
drawdown halt, pause/kill switch, duplicate-order protection or
breach alerting on the paper account.

Implemented in `packages/backtesting/src/paper-risk.ts` (pure,
deterministic) and integrated into `PaperPortfolio`:

- Optional explicit `riskLimits`: maximum order value, per-symbol
  and total exposure (integer paise and integer basis points of
  portfolio value, compared by exact cross-multiplication),
  maximum open positions/orders, maximum daily loss versus the
  day-start valuation (last valuation before the current UTC day;
  initial capital on the first day) and maximum drawdown from the
  recorded peak. No limit is defaulted; a configured cap whose
  inputs cannot be measured (unpriced order, missing baseline)
  fails closed for buys. Projected exposure includes already-open
  orders at their recorded reference prices (latest visible close
  at the decision time, or latest fill price — evidence, never a
  fill-price forecast), so individually-compliant orders cannot
  combine to breach a cap. Available-cash and sellable-quantity
  guards apply only when limits are configured; with no limits,
  placement behaves exactly as before and the simulator
  partial-fill rules remain authoritative.
- A refused order is not booked; the refusal is appended as an
  `order-risk-rejected` audit event naming every breach code and
  `placeOrder` throws. Optional `clientOrderId` makes placement
  idempotent (same id + same order returns the booked order, even
  after settlement; same id + different order is refused), and
  report validation rejects a duplicated `clientOrderId` while
  still accepting legacy reports without the new order fields.
- Trading controls with mandatory audit reasons: `pauseTrading`
  refuses new buys (sells/cancellations allowed), `resumeTrading`
  clears only a pause, `activateKillSwitch` refuses every new
  order and cancels open orders whose fill session has not opened
  (orders whose session already opened are reported as
  uncancellable, never rewritten), `resetKillSwitch` is the only
  way back. Controls cannot be backdated before current paper time.
- After each advance the settled account is assessed; newly
  breached limits append `risk-breach` alert events once per
  continuous breach, and `autoPauseOnBreach` (explicit opt-in)
  pauses new buys when an advance settles into a breach.
  `getRiskAssessment()` exposes holdings exposure and fraction,
  largest-position concentration, pending buy/sell reference value,
  projected exposure, daily P&L, drawdown (paise and bps) and the
  current breaches; unmeasurable figures are null, never estimated.

Not in this slice: UI/dashboard wiring of the controls or alerts,
persistence of trading state across snapshot restore (snapshots
remain report records, not tradable accounts), limit/stop orders,
and any live broker, paid data or real-money path — paper only,
fail-closed at the same owner/external gates as before.
