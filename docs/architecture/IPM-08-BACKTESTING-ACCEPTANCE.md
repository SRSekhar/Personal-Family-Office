# IPM-08 — Backtesting Contract and Acceptance Scenarios

- **Status:** Proposed acceptance contract; dataset contracts/validation, offline CSV ingestion, the decision-time projection, the historical simulation engine and walk-forward / out-of-sample evaluation are implemented, but no provider integration is included. The simulator (§J) uses next-bar-open execution (engine `simulation-v2-next-bar-open`) and satisfies TIME-006 and EXEC-001 as written; the earlier same-bar-close slice is superseded and retained only as history in §J.
- **Date:** 2026-11-21
- **Approved first-release scope:** NSE-focused daily OHLCV. BSE and intraday intervals are deferred. Provider, instrument segment/universe, adjustment basis, calendar source and execution/cost assumptions remain unapproved until separately reviewed.
- **Related ADR:** `ADR-IPM-08-BACKTESTING-ARCHITECTURE.md`
- **Test data policy:** all fixtures must be synthetic and clearly labeled. Never use fabricated fixtures as evidence of live-market behavior.

## A. Initial release scope and historical dataset validation

The first implementation slice accepts NSE daily OHLCV datasets only. A dataset must identify its exchange and interval explicitly; an NSE dataset with a non-daily interval, or a non-NSE dataset in the first-release workflow, must be rejected as out of scope rather than silently coerced. The underlying contracts remain exchange- and interval-aware so BSE and intraday can be added through later, separately accepted increments. This scope decision does not authorize any particular provider or instrument universe.


| ID | Scenario | Required outcome |
|---|---|---|
| DATA-001 | Valid, single-instrument OHLCV dataset with explicit source digest, currency, timezone, interval, adjustment basis and coverage | Dataset validates and retains exact provenance/version. |
| DATA-002 | Duplicate instrument + interval + bar-start identity | Reject; do not choose first/last silently. |
| DATA-003 | Non-finite, zero or negative OHLC price | Reject. |
| DATA-004 | High below open/close, low above open/close, or high below low | Reject impossible OHLC relationships. |
| DATA-005 | Negative or non-finite volume | Reject. |
| DATA-006 | Mixed currencies, intervals, timezones or adjustment bases in one dataset | Reject; require separate normalized datasets. |
| DATA-007 | Bar end precedes start, non-canonical timestamp or out-of-coverage observation | Reject. |
| DATA-008 | Missing availability timestamp | Retain only as non-point-in-time evidence; prohibit a point-in-time-safe run. Never substitute bar end, published date or retrieval time. |
| DATA-009 | Source claims point-in-time guarantee for a different knowledge-time cutoff | Reject point-in-time eligibility. |
| DATA-010 | Source license status is unreviewed/restricted | Block execution until rights and permitted use are reviewed. |
| DATA-011 | Expected calendar contains a session with no eligible bar | Mark run incomplete/unavailable; do not synthesize or carry forward a bar. |
| DATA-012 | CSV import identifies an exchange other than NSE or an interval other than `1d` | Reject as outside the approved first-release scope; do not coerce or relabel. |

## B. Bitemporal and look-ahead controls

| ID | Scenario | Required outcome |
|---|---|---|
| TIME-001 | A bar's market interval is historical but its availability time is after a strategy decision | The bar is not visible to that decision. |
| TIME-002 | A historical bar was imported/recorded after the run's recorded-at cutoff | Exclude it from that historical knowledge state. |
| TIME-003 | A fundamental has a fiscal period end before the decision but was published after it | Exclude it until publication/availability time. |
| TIME-004 | A later revision to an earlier fundamental is recorded after the cutoff | Preserve revision history; earlier run cannot see it. |
| TIME-005 | Strategy callback attempts to inspect future observations | Strategy context must not contain future bars; test harness proves only the eligible prefix is supplied. |
| TIME-006 | Signal is produced at a bar close | Earliest proposed fill is the next eligible bar open; same-bar close fill is prohibited. |

> TIME-005 implemented 2026-11-29 in the simulator (`packages/backtesting/tests/simulation.test.ts` test 7: the strategy observes 1, 2, 3, 4 visible bars across four decisions). TIME-006 is satisfied by the next-bar-open engine (`simulation-v2-next-bar-open`, 2026-11-29): `runSimulation()` fills at the open of the next eligible calendar session after the decision (see §J); the earlier same-bar-close slice is superseded.
| TIME-007 | A bar is already recorded before the run's global cutoff but its evidenced `availableAt` is later than a particular strategy decision timestamp | The bar remains unavailable to that decision until its availability timestamp; a global recorded-at cutoff must not leak future market information into an earlier decision. |

> Implemented 2026-11-29 (`packages/backtesting/src/decision-time-projection.ts`; 17 tests in `packages/backtesting/tests/decision-time-projection.test.ts`, including the late-arriving-bar, corrected-bar, missing-availability, recorded-cutoff, boundary and determinism cases).

## C. Universe and survivorship

| ID | Scenario | Required outcome |
|---|---|---|
| UNI-001 | Instrument was not yet listed/effective at the decision timestamp | Exclude it. |
| UNI-002 | Membership was effective but not yet available/recorded by the decision cutoff | Exclude it from a point-in-time run. |
| UNI-003 | Instrument later delists and historical membership records preserve the delisting | Retain its historical membership/position history through the correct effective boundary. |
| UNI-004 | Only today's surviving universe is supplied | Permit only an explicitly disclosed exploratory run; never label it survivorship-bias-free. |
| UNI-005 | Membership revisions are bitemporal and a later correction arrives after the cutoff | Earlier run must retain the originally knowable membership. |
| UNI-006 | Included membership is effective only after the requested run window or expired before it | Reject the selected instrument; membership evidence must overlap the requested window. |
| UNI-007 | Membership changes (inclusion, exclusion, delisting or a retroactive correction) occur during a run, with different effective/available/recorded timestamps | At every strategy decision timestamp, select only the membership state effective then and knowable by that decision's information cutoff; later-recorded corrections must not rewrite earlier decisions. A run-level overlap check alone does not satisfy this scenario. |

> Implemented 2026-11-29 (same module and test file; covers future-dated membership, retroactive corrections, membership effective before known, exact boundaries and survivorship-bias disclosure).

## D. Execution, liquidity and costs

The following numeric example is an acceptance fixture, not a market-data claim or a recommended trading rule.

> EXEC-001 is satisfied by the next-bar-open engine (`simulation-v2-next-bar-open`, 2026-11-29): the fixture is implemented as test 19 in `packages/backtesting/tests/simulation.test.ts` and matches the hand calculation exactly (buy at Day 2 open INR 110 with INR 2 fee → cash INR 888; sell at Day 4 open INR 95 with INR 2 fee → final cash INR 981, return −1.9%). The earlier same-bar-close slice did not satisfy it and is superseded.

**Synthetic fixture:**
- Initial virtual cash: INR 1,000.
- Strategy signal: buy one share after synthetic Day 1 close of INR 105.
- Synthetic Day 2 open: INR 110; synthetic Day 2 close: INR 115.
- Explicit slippage: 0 basis points.
- Explicit fixed cost: INR 2 per filled order.
- Synthetic Day 3 close: INR 100; strategy emits a sell signal.
- Synthetic Day 4 open: INR 95.
- Explicit sell-order fixed cost: INR 2.

**Expected event sequence:**
1. No fill on Day 1. The signal is only known after Day 1 closes.
2. Buy one share at Day 2 open for INR 110; deduct INR 2 cost. Virtual cash becomes INR 888; one share is held.
3. At Day 2 close, portfolio value is INR 888 + INR 115 = INR 1,003.
4. Sell signal is emitted after Day 3 close; no Day 3 same-bar fill.
5. Sell one share at Day 4 open for INR 95; deduct INR 2 cost. Final cash is INR 888 + INR 95 - INR 2 = INR 981; position is zero.
6. Final P&L is INR -19 and return on initial capital is -1.9%.

| ID | Scenario | Required outcome |
|---|---|---|
| EXEC-001 | Synthetic sequence above | Exact event ordering, cash, position, fees and final value match the hand-calculated expectations. |
| EXEC-002 | No next eligible bar after signal | Order remains unfilled/expired according to the explicit policy; never fill on the signal bar. |
| EXEC-003 | Missing volume when participation cap is enabled | Reject or mark unavailable according to explicit policy; never assume unlimited liquidity. |
| EXEC-004 | Order exceeds explicit volume participation cap | Apply the selected partial-fill/reject policy and record unfilled quantity. |
| EXEC-005 | Slippage/cost assumptions omitted | Reject run configuration; no implicit zero-cost assumption. |
| EXEC-006 | Cost model returns a different currency | Reject fill; no FX conversion. |
| EXEC-007 | Cost model returns negative or non-finite cost | Reject the cost result and fail the affected run. |
| EXEC-008 | Same run is repeated with identical dataset, strategy, engine and assumption versions | Produce identical orders, fills, cash, positions and metrics. |
| EXEC-009 | Run configuration selects a non-NSE dataset/calendar or non-daily interval | Reject; first-release execution accepts NSE daily data only. |

## E. Corporate actions and adjustment basis

| ID | Scenario | Required outcome |
|---|---|---|
| CORP-001 | Dataset contains mixed adjustment bases | Reject. |
| CORP-002 | Total-return-adjusted prices are supplied as executable fill prices | Reject until a separately approved interpretation exists. |
| CORP-003 | Unadjusted bars cross a split/dividend/other corporate action without complete eligible event evidence | Mark affected run unavailable. |
| CORP-004 | Corporate action is known only after its effective date | Do not expose it to earlier decisions; preserve point-in-time knowledge. |
| CORP-005 | Same action is represented in adjusted prices and separately applied as an event | Reject double counting. |
| CORP-006 | Rights, merger, spin-off, delisting or return-of-capital semantics are unsupported/ambiguous | Fail closed; do not approximate as a trade, fee, tax or cash movement. |

Implemented 2026-11-29 (corporate-action evidence contract, `packages/backtesting/tests/corporate-actions.test.ts`, 18 synthetic-fixture tests; simulator `runSimulation()` enforces the configured policy; projection `buildDecisionTimeViews()` exposes events only when knowable and effective): CORP-002 — total-return-adjusted prices rejected with no evidence (test 5, and simulation test 12); CORP-003 — unadjusted bars crossing a split/dividend with incomplete or invalid event evidence are rejected at validation, and under `require-complete-events` a late-known action rejects the run (tests 10, 14); CORP-004 — an action known only after its effective date is not exposed to earlier decisions and does not affect their fills (tests 6–8, 18); CORP-005 — split-adjusted prices plus a separately supplied split event are rejected as double counting (test 12); CORP-006 — unknown action types (including return of capital, which has no action type) and rights/merger/spin-off/delisting events under `exclude-affected-periods`/`require-complete-events` reject the run (tests 4, 13). Split/dividend events under `exclude-affected-periods`/`require-complete-events` exclude the affected instrument from decisions and fills at/after the effective time once knowable (tests 1, 3, 7, 17); `reject-any-action` rejects the run for any in-window event (test 2). No policy adjusts a price, holding quantity or cash — split restatement and dividend cash credit are explicitly not implemented and remain open business decisions; absence of evidence is not evidence that no action occurred, and that limitation is recorded in every run result.

## F. Portfolio accounting and metric integrity

| ID | Scenario | Required outcome |
|---|---|---|
| ACCT-001 | Fill is committed | Cash and position quantity reconcile exactly to the fill and its costs. |
| ACCT-002 | Buy order exceeds available virtual cash after costs | Reject or partially fill only under the explicit policy; cash cannot become negative by accident. |
| ACCT-003 | Sell order exceeds available simulated position | Reject excess quantity; no implicit short position. |
| ACCT-004 | Dataset, initial capital, instrument or cost model currencies differ | Reject; no FX. |
| ACCT-005 | Daily portfolio values contain missing expected observations | No fabricated NAV; affected drawdown is unavailable using existing drawdown contract rules. |
| ACCT-006 | Backtest return/drawdown metrics are calculated | Reuse existing deterministic calculators where definitions fit; disclose metric assumptions and unavailable reasons. |
| ACCT-007 | Benchmark is used | Benchmark currency, interval, adjustment basis, availability cutoff and coverage are compatible and disclosed. |

## G. Isolation, persistence and security

| ID | Scenario | Required outcome |
|---|---|---|
| ISO-001 | Backtest creates a simulated buy/sell/fill | No real investment transaction, cash movement, valuation, FIFO lot or statement-evidence collection changes. |
| ISO-002 | Backtest is reset/deleted | Only paper/backtest domain records are affected. |
| ISO-003 | Run is persisted in a future increment | Persist exact input digests, strategy/engine/cost/calendar versions, assumptions, warnings and generated event history. | Implemented 2026-11-29 (Workstream J) — see §K; the full run result plus its full configuration is stored as a content-addressed record. |
| ISO-004 | Input data or strategy changes after a run | Existing run remains immutable and points to its original versions/digests. |
| ISO-005 | Provider or strategy adapter attempts network access by default | No outbound request; any future provider must be explicitly injected and reviewed. |

## Acceptance exit criteria for IPM-08.1

- ADR is reviewed and decisions required for the first engine slice are resolved.
- Dataset, universe, calendar, strategy, execution, cost and run contracts have strict validation.
- Each scenario above is represented by a deterministic test or explicitly marked blocked pending an approved contract.
- The numeric execution fixture matches independent hand calculation.
- No provider SDK/API, live data, database migration, broker integration or real-ledger mutation is introduced.

 
## H. Offline OHLCV CSV ingestion

| ID | Scenario | Required outcome |
|---|---|---|
| CSV-001 | Canonical version-1 manifest and exact header sequence | Import rows and bind only caller-supplied instrument/source/coverage metadata. |
| CSV-002 | UTF-8 BOM, LF or CRLF line endings | Parse valid rows; raw artifact digest differs when source bytes differ. |
| CSV-003 | Equivalent rows with different line endings | Normalized dataset digest remains identical. |
| CSV-004 | Missing volume, provider ID or availability | Preserve each as absent; never substitute a value. |
| CSV-005 | Source claims per-observation point-in-time evidence but a bar lacks availability | Reject the dataset. |
| CSV-006 | Malformed quoting, wrong manifest/version/header, duplicate headers or wrong row width | Reject the file before returning a dataset. |
| CSV-007 | Invalid decimal, non-canonical timestamp, non-positive/impossible OHLC, duplicate or unsorted bars | Reject; do not coerce, sort, interpolate or deduplicate. |
| CSV-008 | Caller declares complete coverage but one expected bar is absent | Reject; never synthesize a missing bar. |
| CSV-009 | Source license is unreviewed/restricted | Allow evidence import for inspection only; validated run configuration remains blocked. |
| CSV-010 | Same semantic dataset is imported from byte-different but equivalent CSV formatting | Preserve distinct raw source digests and identical normalized content digest. |
| CSV-011 | CSV metadata identifies BSE or an intraday/weekly/monthly interval | Reject; first-release CSV import accepts NSE and daily (`1d`) only. |

The CSV importer is offline and non-persistent. Storage, backup/restore, import UI and simulator execution require separate approved contracts.

 
## I. Historical dataset persistence, integrity and recovery

| ID | Scenario | Required outcome |
|---|---|---|
| STORE-001 | Import a validated NSE daily dataset with exact original UTF-8 CSV bytes | Persist normalized observations and immutable raw artifact in storage separate from the household workspace. |
| STORE-002 | Same raw bytes are imported with distinct dataset identity/provenance | Deduplicate the artifact only; retain separate immutable dataset-version records and metadata. |
| STORE-003 | Existing dataset ID/version is imported again | Reject; never overwrite an immutable version. |
| STORE-004 | Supplied raw bytes do not reproduce the normalized dataset digest | Reject before catalog publication. |
| STORE-005 | Referenced source artifact is missing, corrupt or has mismatched byte length/digest | Block dataset load and report the integrity failure. |
| STORE-006 | Artifact exists without a catalog reference after an interrupted import | Report it as an orphan; never automatically delete it. |
| STORE-007 | Backup is created | Publish a standalone bundle only after the SQLite snapshot, every referenced artifact and manifest have passed verification. |
| STORE-008 | Backup restore source is incomplete or corrupt | Reject before publishing a catalog; never overwrite existing catalog or artifact paths. |
| STORE-009 | Backup restore succeeds | Publish all verified artifacts before the catalog and make the restored dataset available only after final integrity verification. |
| STORE-010 | Backtest storage is imported, backed up, restored or deleted | Do not change any real investment ledger or household workspace collection. |
| STORE-011 | Storage paths resolve inside the repository or overlap the household workspace store | Reject configuration. |
| STORE-012 | Staging files remain after an interrupted artifact publication | Report them; do not silently delete files whose ownership/age is not established. |

## J. Historical simulation engine (TIME-005/TIME-006) — implemented 2026-11-29; next-bar-open engine v2

`runSimulation()` in `packages/backtesting/src/simulation.ts` (`@pfo/backtesting`, engine version `simulation-v2-next-bar-open`), tested in `packages/backtesting/tests/simulation.test.ts` (38 tests, synthetic fixtures only) plus `packages/backtesting/tests/quantity-policies.test.ts` (9 policy-validation unit tests, synthetic fixtures only). The simulator's only information source for decisions is the TIME-007/UNI-007 projection via `buildDecisionTimeViews()`; the strategy receives one projected view per decision time. Fills execute at the open of the next eligible trading session after the decision, per the configured calendar; the fill bar's session must open strictly after the decision time, its `recordedAt` must be within the run cutoff, an `availableAt` must be present, and only its `open` is used for the fill price. Fills settle chronologically (pending until their session opens); membership is checked at the decision time and again at the fill session open; orders with no next session or no usable fill bar are rejected with an explicit reason. Every execution record retains signal time, execution time, reference (fill) bar, fill price and rejection reasons.

| ID | Scenario | Required outcome | Status in this slice |
|---|---|---|---|
| SIM-001 | Multiple sequential decisions, buy then sell | Exact cash, holdings and portfolio value at every decision; total return, max drawdown and XIRR from the existing calculators | Implemented (test 1; fills at next-bar opens, decisions show pre-fill state) |
| SIM-002 | Explicit fixed fee, proportional commission, slippage | Exact per-fill cost breakdowns; slippage against the trader recorded separately, applied to the actual open fill price | Implemented (test 2) |
| SIM-003 | Buy exceeds cash after costs; sell exceeds holdings | Partial fill to what cash/holdings allow; shortfall recorded explicitly; no negative cash, no short position | Implemented (tests 3–4) |
| SIM-004 | Next session's bar missing at a decision | Order rejected, never filled at a stale close or a later session; valuation still uses last visible close | Implemented (test 5) |
| SIM-005 | Order for a non-member instrument | Rejected at that decision; filled once membership is effective and knowable; also rejected if membership ends before the fill session opens | Implemented (tests 6, 22) |
| SIM-006 | Late-arriving bar; corrected bar | Earlier decisions do not see the late/corrected bar; later decisions use it via the projection; a corrected fill-bar open resolves from the run knowledge state with disclosure | Implemented (tests 8–9, 23) |
| SIM-007 | Missing volume; volume-participation cap | Missing volume on the fill bar rejects the order; cap partially fills or (under `reject-order`) rejects the whole order | Implemented (tests 10–11) |
| SIM-008 | Costs/slippage not configured, negative, or inconsistent with the run configuration | Run rejected; zero is never assumed | Implemented (test 14) |
| SIM-009 | Unknown instrument, non-member order, out-of-order or empty decision list, strategy/config mismatch | Run rejected (unknown instrument, invalid decisions, mismatched strategy); non-member orders rejected per decision | Implemented (tests 6, 15) |
| SIM-010 | Decisions at the beginning and end of the dataset | A pre-close decision fills at the next session open; a decision after the last session has no fill and is rejected | Implemented (test 16; the v1 behaviour — executing at the last session's close — is superseded) |
| SIM-011 | Corporate actions | Limitation recorded in every run; total-return-adjusted prices rejected | Implemented (test 12); evidence contract and enforcement implemented 2026-11-29 — split/dividend exclusion, reject-any-action, CORP-005 double-counting rejection, CORP-006 fail-closed for unhandled types, point-in-time event visibility via the projection (corporate-actions tests 1–18) |
| SIM-012 | Deterministic reruns, shuffled input order | Identical results; inputs unmutated | Implemented (test 13) |
| SIM-013 | Fewer than two decision valuations | Max drawdown reported unavailable with a reason, never guessed | Implemented (test 17) |
| SIM-014 | EXEC-001 acceptance fixture | Exact event ordering, cash, position, fees and final value match the hand calculation (final INR 981, −1.9%) | Implemented (test 19) |
| SIM-015 | EXEC-002: no next eligible bar after signal | Order remains unfilled/expired; never filled on the signal bar | Implemented (test 20) |
| SIM-016 | Holiday/weekend sessions | The fill follows the configured calendar; a non-session day is never a fill session | Implemented (test 21) |
| SIM-017 | Pending fills | A later decision before an earlier order's fill session opens sees only settled cash/holdings; fills settle chronologically | Implemented (test 24) |
| SIM-018 | Fill bar without availability evidence; ambiguous fill-bar corrections | Fill rejected with an explicit reason; no price guessed | Implemented (tests 25–26) |
| SIM-019 | Fill-bar close/high/low never used for a decision or a fill | Fill price derives from the fill bar's open only | Implemented (test 27) |
| SIM-020 | Next-bar-open timing recorded in every run | Engine version `simulation-v2-next-bar-open`, `executionTiming: 'next-bar-open'`, limitation states TIME-006/EXEC-001 satisfied; no same-bar-close language | Implemented (test 18) |
| SIM-021 | Lot-size rule, `reject-order` | Order not a whole multiple of the configured lot is rejected with an explicit reason; no fill, no cash movement | Implemented (test 28) |
| SIM-022 | Lot-size rule, `round-down-to-lot` | Order rounds down to whole lots; the rounded-off quantity is a recorded partial-fill shortfall, never silently dropped | Implemented (test 29) |
| SIM-023 | Lot-size rule, exact multiple | Order already a whole multiple of the lot fills in full | Implemented (test 30) |
| SIM-024 | Tick-size rule, `reject-order` | Slippage-adjusted fill price off the caller-supplied tick grid is rejected; the evidenced fill-bar open is left untouched | Implemented (test 31) |
| SIM-025 | Tick-size rule, `round-to-nearest-tick` | Fill executes at the nearest on-grid price; the rounding is recorded per fill as `tickAdjustmentMinorUnits` and is not counted as slippage | Implemented (test 32) |
| SIM-026 | Fractional-share opt-in, exact paise | Decimal quantities fill with exact integer-paise cash accounting; holdings and cash reconcile exactly | Implemented (test 33) |
| SIM-027 | Fractional-share opt-in, non-representable value | Fill quantity is reduced to the largest whole-paise quantity with a recorded shortfall; an order with no representable quantity is rejected — never rounded silently | Implemented (test 34) |
| SIM-028 | Fractional-share validation | Over-precise quantity, fractional opt-in without a precision, and any fractional quantity without the opt-in reject the run | Implemented (test 35) |
| SIM-029 | Short positions | Sell with no holdings is rejected; no short position is created; any short-position mode other than `rejected` rejects the run | Implemented (test 36) |
| SIM-030 | Default quantity policy recorded | With no policies supplied, the run result records whole shares, no lot/tick assumption, fractional shares rejected, shorts rejected | Implemented (test 37) |
| SIM-031 | Invalid quantity policies | Unknown instrument, duplicate rule, invalid tick size or unknown field rejects the run; never a silent default | Implemented (test 38; plus 9 unit tests in `quantity-policies.test.ts`) |

**Quantity policies — open decisions (Workstream H, 2026-11-29):** no NSE lot size, tick size, fractional-share permission or short-sale borrow/margin rule is hardcoded or assumed anywhere in the simulator. Lot and tick sizes apply only where the caller supplies an explicit per-instrument rule (`SimulationQuantityPolicies` on the run input; see `packages/backtesting/src/quantity-policies.ts`); there is no per-run default. Fractional shares are rejected by default and available only as an explicit opt-in labelled a caller assumption, with integer-paise accounting preserved. Short positions are rejected with no opt-in: borrow cost, margin, forced buy-in and settlement rules are undecided business decisions, and any short-position mode other than `rejected` rejects the run. The resolved policies and the limitation statement are recorded in every run result (`quantityPolicies`, `quantityPolicyLimitation`).

**History — v1 same-bar-close slice (superseded 2026-11-29):** the first slice (engine `simulation-v1-visible-bar-close`, 18 tests) filled at the visible bar close at the decision time. That deviated from TIME-006 and EXEC-001, which require the earliest fill to be the next eligible bar open; a signal computed from a bar's close cannot execute at that same close in a real market. Results from that engine overstated executability and must never be presented as satisfying TIME-006 or EXEC-001. The v2 engine replaces it entirely; no same-bar-close execution remains in the code.

**Remaining simulator gaps:** dashboard integration. (Corporate-action evidence and enforcement, CORP-002–CORP-006, were implemented 2026-11-29; split restatement, dividend cash credit, and announced-future-action visibility remain open decisions — see ADR §6. Benchmark and risk-adjusted metrics are implemented, §K. Walk-forward / out-of-sample evaluation is implemented, §L. Lot/tick/fractional/short policies are implemented in fail-closed/configurable form 2026-11-29 — actual NSE lot/tick values per instrument, fractional-share permission and short-sale borrow/margin rules remain open owner decisions, see SIM-021–SIM-031. Run-result persistence is implemented, §M.)

## K. Benchmark and risk-adjusted metrics (IPM-08.4) — implemented 2026-11-29

`runSimulation()` accepts an optional explicit `SimulationMetricsConfiguration` (`packages/backtesting/src/benchmark-metrics.ts`); the pure return-series calculators live in `packages/calculators/src/RiskAdjustedMetrics.ts`. No benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is ever defaulted. All fixtures are synthetic and clearly labelled; no fixture is evidence of live-market behaviour. Ratios are floating-point reports only, never used for cash accounting.

| ID | Scenario | Required outcome | Status in this slice |
|---|---|---|---|
| MET-001 | Volatility, Sharpe, Sortino and turnover requested with explicit configuration | Volatility is the annualised sample standard deviation of daily simple returns over the per-decision valuations; Sharpe uses the explicitly supplied risk-free rate (annual-to-daily by compounding); Sortino uses the explicitly supplied minimum acceptable return and the downside deviation below it; turnover is gross traded value (buys plus sells, before costs) over the average decision valuation, per run | Implemented (benchmark-metrics test 1; calculator tests for each formula) |
| MET-002 | Benchmark comparison requested with an explicit named, versioned benchmark dataset | Benchmark total return from the latest visible benchmark closes at the first and last decisions; alpha is the arithmetic strategy-minus-benchmark total-return difference (no regression alpha/beta); tracking error and information ratio from the daily active returns; benchmark id/version/content-digest provenance recorded in the result | Implemented (benchmark-metrics test 2) |
| MET-003 | No metrics configuration supplied | Total return, max drawdown and XIRR are still reported; every benchmark/risk-adjusted metric is reported unavailable as not requested; no benchmark or rate is assumed | Implemented (benchmark-metrics test 3) |
| MET-004 | Only some metrics requested | Unrequested metrics are reported as not requested, never computed silently | Implemented (benchmark-metrics test 4) |
| MET-005 | Sharpe requested without a risk-free rate; Sortino without a minimum acceptable return; benchmark comparison without a benchmark dataset | Run rejected; no rate, target or benchmark is assumed | Implemented (benchmark-metrics test 5) |
| MET-006 | Fewer than two decision valuations | Volatility, Sharpe, Sortino, tracking error and information ratio reported unavailable with reasons; turnover remains computable from the filled orders and the available valuation | Implemented (benchmark-metrics test 6) |
| MET-007 | Same run repeated with identical metrics configuration | Identical metrics; inputs unmutated | Implemented (benchmark-metrics test 7) |
| MET-008 | Benchmark bar not yet available at a decision time; benchmark bar with no availability evidence | The unavailable bar is never used for that decision (the level stays at the latest visible close); with no visible bar at all, benchmark metrics are reported unavailable with the reason | Implemented (benchmark-metrics tests 8–9) |
| MET-009 | Flat, untraded run (zero return variance) | Volatility is exactly 0; Sharpe is unavailable (zero variance) and Sortino is unavailable (no downside deviation); turnover is 0 | Implemented (benchmark-metrics test 10; calculator zero-variance test) |
| MET-010 | Benchmark currency, interval or adjustment basis incompatible with the run | Run rejected: no FX conversion, no intraday benchmark, no total-return-adjusted benchmark prices | Implemented (benchmark-metrics test 11) |
| MET-011 | Corrected benchmark close knowable only after a decision | The correction is not used at decisions before its availability time | Implemented (benchmark-metrics test 12) |
| MET-012 | Risk-free-rate period does not cover the run window; unknown metric name; empty requested list; invalid trading-days-per-year | Run rejected; no rate is silently applied outside its stated period | Implemented (benchmark-metrics test 5; calculator input-validation tests) |

## L. Walk-forward / out-of-sample evaluation with parameter stability — implemented 2026-11-29

`runWalkForwardEvaluation()` in `packages/backtesting/src/walk-forward.ts` (`@pfo/backtesting`, evaluation version `walk-forward-v1`), tested in `packages/backtesting/tests/walk-forward.test.ts` (17 tests, synthetic fixtures only). It composes the existing `runSimulation()` — one independent run per window per candidate parameter set, each driven only by the TIME-007/UNI-007 projection — and does not change the simulator. The caller configures every window explicitly (id, in-sample/out-of-sample kind, start, end, decision times); no split is invented.

| ID | Scenario | Required outcome | Status in this slice |
|---|---|---|---|
| WF-001 | In-sample + out-of-sample windows, same strategy | Exact per-window metrics (total return, max drawdown, XIRR, costs); each window restarts from the base initial capital | Implemented (test 1; in-sample −1%, out-of-sample +3% / −2% on the synthetic fixture) |
| WF-002 | Window result vs standalone run | Every window result equals the standalone `runSimulation()` for that window (run id, metrics, survivorship statement) — no state leaks between windows | Implemented (test 2) |
| WF-003 | Per-kind aggregates | Arithmetic mean, population standard deviation, min, max and range of total return / drawdown / XIRR per kind; dispersion unavailable with a reason for a single-window kind | Implemented (test 3; out-of-sample total-return mean +0.5%, SD 2.5%) |
| WF-004 | Two candidate parameter sets | Per-set aggregates plus cross-set dispersion of the per-set out-of-sample means | Implemented (test 4; cross-set mean total return +1%, SD 0.5%) |
| WF-005 | No optimisation | No parameter set is selected, ranked or recommended; a single set leaves cross-set stability unavailable with a reason | Implemented (test 5) |
| WF-006 | Deterministic reruns, unmutated inputs | Identical results and evaluation digest on rerun; inputs unchanged | Implemented (test 6) |
| WF-007 | Overlapping or non-chronological windows | Rejected with an explicit reason before any window runs | Implemented (tests 7–8) |
| WF-008 | Window outside the base run window or dataset coverage | Rejected with an explicit reason; never evaluated on missing data | Implemented (tests 9–10) |
| WF-009 | Missing in-sample or out-of-sample side; no windows; no parameter set | Rejected with an explicit reason | Implemented (tests 11, 16) |
| WF-010 | Window with insufficient history | Fewer than two decision times, or no calendar session inside the window, rejected with an explicit reason | Implemented (tests 12–13) |
| WF-011 | Decision time outside its window; duplicate window / parameter-set ids | Rejected with an explicit reason | Implemented (tests 14–15) |
| WF-012 | Evaluation record | Window definitions, per-window run ids and configuration digests, evaluation digest, survivorship and corporate-action limitations recorded | Implemented (tests 1, 17) |

**Open decisions:** no stability threshold is defined (dispersion is descriptive, not a pass/fail verdict); no optimiser exists and none is implied — parameter-set selection from these results is an explicit owner decision, and any future optimiser needs a separately reviewed contract. Aggregate means are arithmetic means of per-window metrics, not compounded returns, because each window restarts from the initial capital.
## M. Run-result persistence (Workstream J) — implemented 2026-11-29

`BacktestRunStore` in `packages/backtesting/src/run-storage.ts` (`@pfo/backtesting`), with the host-facing `BacktestRunWorkspace` in `packages/backtesting/src/run-workspace.ts` and run-path resolution via `resolveBacktestRunStoragePaths()`. The contract is `docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md` (ADR §9). One run record holds the complete `SimulationRunResult` plus the complete `BacktestRunConfiguration`. The run-record id is the SHA-256 digest of the canonical JSON of `{ format: 'PFO-BACKTEST-RUN-RESULT', formatVersion: 1, configuration, result }` (canonical JSON: sorted object keys, array order preserved). Records live in a dedicated SQLite catalog (`runs.sqlite`) with immutable canonical-JSON artifacts, following the dataset-storage patterns; the dataset catalog is untouched and the store refuses to open a dataset catalog file. Stored runs are never updated in place and never automatically deleted, pruned or expired — there is no delete/prune/expire API; retention follows the proposed policy only once approved (keep-all until then). No dashboard route, backup/restore bundle or restore activation is added by this increment.

| ID | Scenario | Required outcome | Status in this slice |
|---|---|---|---|
| RUN-001 | Store a genuine `simulation-v2-next-bar-open` run result | Full result plus full configuration persisted; id is the SHA-256 of the canonical JSON; reload returns exactly what was written (byte-faithful canonical JSON) | Implemented (test 1; genuine engine output, buy 10 / sell 10, final cash INR 9900) |
| RUN-002 | Store the identical run again | Idempotent: same id, same record, same `storedAt`; nothing rewritten | Implemented (test 2) |
| RUN-003 | Re-run with a different result | New record with a new digest; the original record is unchanged | Implemented (test 3; buy 5 re-run, final cash INR 9950) |
| RUN-004 | Run references an unknown dataset version, or a digest that does not match its provenance | Rejected before storage; nothing stored | Implemented (tests 4–5) |
| RUN-005 | Run has a missing dataset digest | Rejected before storage | Implemented (test 6) |
| RUN-006 | Run has a non-canonical timestamp | Rejected before storage | Implemented (test 7) |
| RUN-007 | Run currency is not INR | Rejected before storage | Implemented (test 8) |
| RUN-008 | Result strategy or slippage does not match its configuration | Rejected before storage | Implemented (tests 9–10) |
| RUN-009 | Result metrics or decision cash do not reconcile with the recorded orders | Rejected before storage | Implemented (test 11) |
| RUN-010 | Run result exceeds the first-release size limit | Rejected before storage (16 MiB canonical JSON) | Implemented (test 12) |
| RUN-011 | Stored run artifact is tampered with | Load fails, verification reports not-ok with a reason, integrity reports the digest as corrupt; the tampered bytes are never repaired or served | Implemented (test 13) |
| RUN-012 | Referenced run artifact is missing | Load blocked; integrity reports the digest as missing | Implemented (test 14) |
| RUN-013 | Direct UPDATE/DELETE against run records or artifacts | Blocked by SQLite immutability triggers; the stored run still loads exactly | Implemented (test 15) |
| RUN-014 | Caller asks to delete, prune or expire stored runs | No such operation exists on the store or workspace | Implemented (test 16; pins the absence of `deleteRun`, `pruneRuns`, `expireRuns` and siblings) |
| RUN-015 | Interruption after artifact publication, before catalog commit | No record is visible; the artifact is reported as an orphan; the store reopens cleanly | Implemented (test 17) |
| RUN-016 | Run paths are relative, inside the repository, or share the dataset catalog | Rejected at construction; catalog created with owner-only (`0600`) permissions | Implemented (tests 18–20) |
| RUN-017 | Verification of an unknown run id | Reported as not verified with a reason, without throwing; load throws "not found" | Implemented (test 21) |
| RUN-018 | Unreferenced run artifact exists after an interrupted write | Reported as an orphan; never automatically deleted | Implemented (test 22) |
| RUN-019 | Host opens the run workspace from explicit run-path overrides | Round-trips a run: store, load, byte-faithful JSON, list, verify, integrity | Implemented (workspace test) |
| RUN-020 | Run paths resolve under the host data root | Sibling `backtesting-run-catalog`/`backtesting-run-artifacts` directories, never the dataset paths; both-or-neither env overrides | Implemented (host-storage-paths tests) |

**Deliberately left out of this slice:** a dashboard read endpoint (not required; a future one must sit behind the existing `PFO_BACKTESTING_ENABLED` opt-in and loopback-only check, with no auth or fake login added); run backup/restore bundles; restore activation / active-store switching (Workstream G's D1, needs owner approval); automatic retention or deletion of any kind.

## N. Combined quality gate, walk-forward adjustment forwarding, screening — implemented 2026-11-30 (24h mission cycle 3)

`runDatasetQualityGate()` / `checkInstrumentReadiness()` in `packages/backtesting/src/run-readiness-quality-gate.ts` (ADR §10), walk-forward forwarding in `packages/backtesting/src/walk-forward.ts` (ADR §8/§10), and `screenInstruments()` in `packages/backtesting/src/research-screening.ts` (ADR §10). All synthetic fixtures only; no dashboard route, provider, broker, live trading or household-ledger mutation.

| ID | Scenario | Required outcome | Status in this slice |
|---|---|---|---|
| QG-001 | Clean dataset with a matching instrument master, no corporate-action evidence | Gate passes for the instrument (all three checks pass); the absence of evidence is recorded as a warning finding, not a failure | Implemented (gate test 1) |
| QG-002 | No instrument master supplied | Gate fails fail-closed for every instrument, with an explicit error finding | Implemented (gate test 2) |
| QG-003 | Instrument not in the master | Instrument-master check fails with an explicit "not in the instrument master" finding | Implemented (gate test 3) |
| QG-004 | Master/dataset identity mismatch (name) | Instrument-master check fails with the disagreement named | Implemented (gate test 4) |
| QG-005 | Master entry without lot/tick references | Warnings only — no value is defaulted or assumed — and the gate still passes | Implemented (gate test 5) |
| QG-006 | Missing session in a complete-coverage dataset | Dataset-validation check fails with a `missing-session` error; the gap is reported, never synthesised | Implemented (gate test 6) |
| QG-007 | Unadjusted prices plus an in-window split event | Gate fails on adjustment ambiguity (pre/post-split prices are not comparable) | Implemented (gate test 7) |
| QG-008 | Split-adjusted prices plus a separately supplied split event | Gate fails on double counting (CORP-005) | Implemented (gate test 8) |
| QG-009 | Ambiguous corporate-action correction (tied timestamps, differing content) | Evidence check fails with an `ambiguous-correction` error | Implemented (gate test 9) |
| QG-010 | Evidence for an instrument the run does not select | Gate fails overall on a run-level `unknown-instrument` finding; the selected instrument's own checks still pass | Implemented (gate test 10) |
| QG-011 | Evidence recorded after the run `recordedAtCutoff` | Evidence check fails with the cutoff named | Implemented (gate test 11) |
| QG-012 | Dataset schedule disagrees with the run calendar | Gate fails on `calendar-mismatch` | Implemented (gate test 12) |
| QG-013 | Gate enforced through run validation | `runSimulation()` with a matching master succeeds; with a mismatched master it throws naming the gate failure; without a master behaviour is unchanged | Implemented (gate test 15) |
| QG-014 | Determinism and malformed input | Identical inputs produce identical reports; a non-canonical `asOf` or malformed master throws, while defective data is reported as findings, never thrown | Implemented (gate tests 13–14) |
| WF-013 | Walk-forward evaluation, no adjustment opt-ins supplied | Both opt-ins recorded as disabled in the evaluation and in every window; no adjustment applied in any window | Implemented (walk-forward test 18) |
| WF-014 | Walk-forward evaluation, split opt-in, split event in the in-sample window | In-sample window restates 10 → 20 shares (final 1,140,000, +14% vs +2% without the opt-in); the opt-in and the applied record are recorded per window; later windows record the zero-holding restatement once each and hold only cash (the exclusion rejects their buys) | Implemented (walk-forward test 19) |
| WF-015 | Walk-forward evaluation, dividend opt-in; per-window records vs standalone runs; digest coverage | In-sample window credits 5,000 paise (final 1,025,000, +2.5%); per-window applied records equal the standalone `runSimulation()` records for that window; the evaluation digest and per-window configuration digests change when the opt-ins change | Implemented (walk-forward tests 20–21) |
| WF-016 | Walk-forward evaluation, opt-in under `reject-any-action` or with an unknown field | Whole evaluation rejected before any window runs, with an explicit reason; no partial result | Implemented (walk-forward tests 22–23) |
| SCR-001 | Screening of an explicit universe with a benchmark | Passing instruments report total return from first to last observed close and arithmetic alpha vs the benchmark (instrument-1 +20%, benchmark +10%, alpha +10%); gate failures and non-members are excluded with reasons; universe instruments with no dataset are listed as missing | Implemented (screening test 1) |
| SCR-002 | Screening without an instrument master | Gate fails fail-closed; nothing is included | Implemented (screening test 2) |
| SCR-003 | Screening with an invalid benchmark | Benchmark total return is null with its reason; instrument returns are still reported and alphas are unavailable with their reason | Implemented (screening test 3) |
| SCR-004 | Screening with no benchmark | Benchmark is null; alphas are unavailable with the "no benchmark supplied" reason | Implemented (screening test 4) |
| SCR-005 | Duplicate dataset for one instrument | Second dataset excluded with a duplicate reason; only the first is screened; nothing is merged | Implemented (screening test 5) |
| SCR-006 | Single-bar dataset | Passes the gate; total return is null with a "fewer than two bars" reason, never zero | Implemented (screening test 6) |
| SCR-007 | Determinism and malformed input | Identical inputs produce identical reports; empty screening id, empty universe, non-array datasets or a non-canonical `asOf` throw fail-closed | Implemented (screening tests 7–8) |

**Deliberately left out of this slice:** any dashboard route for the gate or the screening (both are library entry points); any change to the base run validator's behaviour when no instrument master is supplied; any stability threshold or optimiser for walk-forward evaluation; any ranking, score or recommendation from screening; any provider adapter, credentials or outbound calls.
