# ADR — Point-in-Time Backtesting Architecture

- **Status:** Proposed — architecture and acceptance-contract phase only; no provider integration is authorized by this ADR. The decision-time projection (TIME-007/UNI-007) and the historical simulation engine (TIME-005/TIME-006, §6) are implemented in `@pfo/backtesting`; the simulator implements the §2.5 next-bar-open execution model (engine `simulation-v2-next-bar-open`, 2026-11-29), superseding the first slice's same-bar-close deviation, which is retained below only as history.
- **Approved first-release data scope (2026-11-21):** NSE-focused daily OHLCV. BSE support and intraday intervals are later extensions, not part of the first release. This decision does not select a provider, instrument segment/universe, adjustment basis, calendar source or execution/cost policy.
- **Date:** 2026-11-15
- **Workstream:** IPM-08
- **Depends on:** `@pfo/market-data`, investment ledger/FIFO projection, investment cash ledger/reconciliation, XIRR, flow-adjusted drawdown and statement evidence.
- **Related:** `ADR-INVESTMENT-MARKET-DATA-BOUNDARY.md`, `ADR-INVESTMENT-DRAWDOWN-METRIC.md`, `ADR_INVESTMENT_CASH_LEDGER_AND_XIRR.md`, `IPM-04-PERFORMANCE-ANALYTICS-DISCOVERY.md`.

## 1. Context verified in the repository

The following existing contracts are authoritative and must be reused rather than duplicated:

- `@pfo/market-data` defines independent instrument-identity, quote, historical-bar, fundamentals and corporate-action capability ports. A historical request carries an explicit `knownAtOrBefore` cutoff and adjustment basis. Provider result metadata includes provider/version, license, terms, attribution, retrieval time, market timezone, delay, freshness, coverage and a point-in-time guarantee.
- A `HistoricalBar` contains instrument/provider IDs, interval, start/end timestamps, OHLC, currency, optional volume, adjustment basis and market timezone. It does **not** currently carry per-observation availability or local recorded-at timestamps; a backtesting dataset must add those rather than infer them.
- Investment instruments have stable local IDs, type, currency and optional symbol/exchange/ISIN. The existing ledger records immutable purchase, sale, dividend, interest, fee and tax events with effective and recorded timestamps. Trade cash must reconcile to quantity × unit price; fees and taxes are separate events.
- The FIFO projection uses only transactions and valuations eligible at explicit effective and recorded-at cutoffs. It does not perform market-data lookups or FX conversion.
- Cash reconciliation requires an explicit opening balance/statement baseline; missing baselines or unlinked activity are incomplete, not zero.
- `calculateXirr` uses ACT/365 and bisection and rejects ambiguous multi-sign-change streams. `analyzeInvestmentDrawdownMath` requires explicit daily-close timestamps and paired pre/post external-flow valuations; it fails closed when expected observations are missing.
- Workspace persistence is currently schema v13 with 20 collections. Backtesting must not mutate those real-ledger collections.

No historical data provider, API, exchange entitlement, commercial data license, authentication method or point-in-time vendor guarantee has been approved.

## 2. Decision proposal

**Initial market-data scope:** NSE-focused daily OHLCV only. The first release is designed around daily bars for NSE instruments. BSE coverage and intraday intervals are explicitly deferred to later increments; the contracts should retain exchange/interval identity so those extensions do not require weakening dataset validation. The user's scope approval does not imply approval of a particular data provider, instrument segment, constituent universe, adjustment basis, calendar source, corporate-action policy or fill/cost assumptions.

Create a separate `@pfo/backtesting` domain package. It will consume normalized historical data and existing deterministic calculators, but it will not be a new financial-ledger implementation.

The first deliverable is a validated, reproducible run contract. The initial contract-only package is `@pfo/backtesting`; it does not execute strategies or orders. A later engine must be deterministic, chronological, explicit about assumptions, and isolated from real household financial records.

### 2.1 Historical dataset and observation contract

A backtesting dataset is an immutable, versioned evidence set. Its identity must include:

- Stable dataset ID and version.
- Local PFO instrument ID and provider instrument ID where applicable.
- Exchange, instrument currency, interval, market timezone and one declared price-adjustment basis.
- Source kind (provider, exchange, issuer, user-supplied or other), source name, source URL when available, license name/status, terms, attribution and retrieval timestamp.
- SHA-256 digest of the imported source artifact and a deterministic normalized-content digest.
- Explicit coverage start/end, expected observation schedule and coverage status.
- Point-in-time guarantee status and its exact knowledge-time cutoff, where guaranteed.

Each normalized bar must retain OHLC, volume when supplied, interval, start/end timestamps, currency, adjustment basis, market timezone, availability timestamp when evidenced, and local recorded-at timestamp. Availability is not the same as the market bar timestamp or the date the user imported a file. Unknown availability must remain unknown; it must never be set to bar close, publication date or retrieval time as a convenience.

Dataset validation must reject duplicate instrument/interval/bar identities, invalid timestamps, non-finite or non-positive OHLC, impossible OHLC relationships, negative volume, inconsistent currency/interval/timezone/adjustment basis, and observations outside declared coverage. Missing expected observations remain missing; no interpolation, carry-forward, zero-fill or synthetic bar generation.

A historical observation is eligible at decision time only if its availability timestamp is at or before that decision time and its recorded-at timestamp is at or before the run's recorded-at cutoff. Provider-level point-in-time guarantees must match the exact requested cutoff. A dataset without adequate availability/revision evidence may be retained for inspection, but cannot be described as point-in-time safe.

### 2.2 Universe membership and survivorship

A backtest must reference a versioned universe, not silently use today's surviving instruments as though they existed historically.

Universe membership is bitemporal:
- effective start/end timestamps describe when membership applied in the market;
- available-at and recorded-at timestamps describe when that membership was knowable to the system;
- source evidence identifies the origin of each inclusion, exclusion, listing, suspension or delisting fact.

A point-in-time run may include an instrument only when its membership evidence is effective and knowable at the simulated decision time. A current/static manually supplied universe can be used only as an explicitly labeled exploratory run with survivorship-bias disclosure; it cannot be called survivorship-bias-free.

### 2.5 Decision-time projection (TIME-007/UNI-007) — implemented 2026-11-29

The run-level `recordedAt` cutoff (§2.1) is necessary but not sufficient: a bar recorded before the cutoff can still carry an `availableAt` later than a particular decision, and membership can change mid-run. The projection layer (`packages/backtesting/src/decision-time-projection.ts`, `@pfo/backtesting`) resolves what was knowable at each decision timestamp, independently of storage and of any external provider. It is pure and deterministic: identical inputs — in any order — produce identical views.

- **Bar visibility at decision time T:** the bar must have completed (`endAt <= T`); `availableAt` must be present and `<= T`; `recordedAt` must be `<= recordedAtCutoff`. A missing `availableAt` is never inferred — the bar is withheld and disclosed. Among visible versions of the same bar (same instrument, interval, `startAt`, e.g. from successive dataset versions), the latest `recordedAt` wins, then the latest `availableAt`; historical versions are preserved, never rewritten.
- **Membership at T:** a fact is visible only when `availableAt <= T` and `recordedAt <= recordedAtCutoff`, and covers T under the half-open window `[effectiveFrom, effectiveTo)`. Among visible covering facts for one instrument, the latest `recordedAt` wins (a retroactive correction supersedes the earlier fact once knowable), then the latest `availableAt`. An instrument with no visible covering fact is not a member at T.
- **Fail-closed ambiguity:** visible versions conflicting at identical `recordedAt` and `availableAt` withhold the bar (or the instrument's membership) and are disclosed, instead of guessing a value. This is an upstream data defect, not a choice the projection may make silently.
- **Boundaries:** inclusive on the knowable side (`availableAt == T` visible, `recordedAt == cutoff` eligible, `endAt == T` complete); half-open on the effective side (`effectiveFrom == T` included, `effectiveTo == T` excluded).
- **Survivorship disclosure:** every projected view carries an explicit survivorship-bias statement. A static exploratory universe can never be described as survivorship-bias-free; unknown membership is named per instrument. Point-in-time membership evidence is evidence of per-decision resolution, not a proof that the underlying universe definition is survivorship-bias-free.
- **Run entry point:** `buildDecisionTimeViews()` validates the run configuration first (reusing `validateBacktestRunConfiguration`), then projects one view per decision time. For point-in-time-required runs it fail-closes: every calendar session ended by a decision must have a visible bar for every selected instrument, and every selected instrument must be a member at that decision. The simulator consumes projected views, never unprojected data (TIME-005/TIME-006 implemented 2026-11-29; see §6).

**Decision — `recordedAt` is not required to precede the decision time.** `recordedAt` is when PFO imported the observation; `availableAt` is when it became available to market participants. Requiring `recordedAt <= T` would conflate PFO import lag with market availability and hide a bar at its own availability time. The historical decision-maker is therefore modelled on market availability, while the run cutoff bounds which PFO revisions may be replayed. The stricter alternative was considered and rejected for that reason; if a future review requires PFO-knowledge-time semantics instead of market-availability semantics, that is a contract change to this section, not a silent tightening.

**Limitations:** the projection resolves only bar and membership facts; fundamentals, corporate actions and strategy callbacks are not yet projected (TIME-003/TIME-004/TIME-005). It does not prove a dataset's `availableAt` evidence is correct — it only enforces the evidence it is given.

### 2.3 Trading calendar and missing sessions

The engine must consume an explicit, versioned trading calendar for the exchange and interval. The calendar records expected bar boundaries and its own source/provenance, effective coverage and recorded-at time.

Do not derive sessions from weekdays, public holidays, exchange conventions, operating-system locale or a generic business-day library. Do not assume an absent bar means a holiday. If the expected calendar requires a bar and the dataset lacks an eligible observation, the affected run is incomplete/unavailable unless the user explicitly selects a separately reviewed missing-data policy. No default policy is approved here.

The existing drawdown calendar is a portfolio valuation calendar, not an exchange trading calendar; it must not be reused as if the two had identical semantics.

### 2.4 Strategy contract and information boundary

Every strategy must have:
- Stable strategy ID and semantic version.
- Immutable strategy implementation digest and parameter digest.
- Explicit parameter schema and values.
- Declared instrument/universe eligibility and supported bar intervals.
- Deterministic evaluation behavior for identical inputs.

The engine must call a strategy with an as-of context containing only observations that were both effective and available by the decision timestamp and permitted by the run's recorded-at cutoff. It must not pass the entire future dataset to a strategy callback. A signal calculated from a bar close cannot execute against that same bar's close unless a separately reviewed data/execution contract proves that the close was observable before the fill; the initial proposal is next-bar execution.

Fundamental observations, if a strategy later uses them, must be filtered by actual publication/availability time, not fiscal period end. Revised fundamentals must preserve the revision/recorded-at history. Technical indicators must be computed only from the eligible prefix of the series.

### 2.5 Proposed first execution model — requires explicit acceptance

For an initial daily-bar simulation, the proposed conservative model is:

- Evaluate signals only after an eligible bar is complete.
- Submit market-order intents after that signal.
- The earliest eligible fill is the next expected bar's open; never fill on the signal bar.
- Apply an explicit, versioned slippage assumption to the fill price.
- Require an explicit maximum volume-participation assumption. If volume is absent or insufficient, apply the explicitly selected reject/partial-fill policy; never assume unlimited liquidity or perfect fills.
- Every order and fill records signal time, submission time, fill time, reference bar, quantity, price, slippage and cost breakdown.
- Unsupported order types, missing next bars, out-of-session fills and unresolvable price/volume conditions fail closed.

This is a proposed model, not a claim about actual market execution. Intraday execution, limit/stop orders, order-book depth, price impact and queue priority are outside the first contract increment.

**Implemented 2026-11-29 (engine `simulation-v2-next-bar-open`, see §6):** the simulator now implements this model — signals execute at the open of the next eligible calendar session, never on the signal bar — so TIME-006/EXEC-001 are satisfied. The fill-bar visibility rule is: the fill session must open strictly after the decision time and be listed in the configured calendar; the fill bar must have `recordedAt` at or before the run `recordedAtCutoff` and an `availableAt` present (availability evidence is never inferred, but it is not required to precede the fill, because the bar-level `availableAt` attests publication of the complete daily bar while the fill consumes only the `open`, which is observable at the session open); only the `open` is used for the fill price; fill-bar versions resolve from the run knowledge state (latest `recordedAt` wins), so a correction recorded before the cutoff may change the fill open relative to what was observable at the open — disclosed in every run result; the volume-participation cap is a retrospective check against the fill bar's realised volume, which is knowable only after the session closes. Membership is checked at the decision time and again at the fill session open. Orders with no next eligible session, or no usable fill bar, are rejected with an explicit reason and never filled at a substituted price. Fills settle chronologically (pending until their session opens), so a later decision made before an earlier order's fill session opens cannot spend or sell what has not yet filled.

### 2.6 Costs, taxes and currency

Every run must supply a versioned deterministic cost-model descriptor and explicit assumptions. Each fill records a componentized cost breakdown in the run currency.

- No hardcoded brokerage, STT, GST, stamp duty, exchange charge, tax rate or broker schedule.
- No assumed zero costs unless the run explicitly supplies and labels that assumption.
- The cost model is a deterministic port supplied by the host; it cannot make network calls.
- Initial scope is single-currency. Instrument, cash, cost, benchmark and initial-capital currencies must match. No FX conversion or inferred exchange rate.
- Tax-cost estimates are user-configured simulation assumptions, not tax calculations or tax advice.

### 2.7 Corporate actions and adjustment basis

The dataset must declare one adjustment basis. Unadjusted, split-adjusted and total-return-adjusted bars must never be mixed in one run.

The engine must not both consume adjusted prices and apply the same corporate action again. Total-return-adjusted prices cannot be treated as executable market prices without a separately approved interpretation. Unadjusted prices require complete, point-in-time corporate-action evidence and explicit event handling for any action affecting the run window. Unsupported or ambiguous actions (including rights, mergers, spin-offs, delistings and return-of-capital events) make the affected run unavailable; do not approximate them as trades, fees, taxes or cash movements.

The existing `CorporateActionObservation` is informational evidence only. It is not yet a complete backtesting accounting contract. Corporate-action event semantics remain a separate acceptance gate before engine implementation.

### 2.8 Simulated portfolio and accounting isolation

The backtesting portfolio is an isolated simulation:
- Virtual cash, positions, orders, fills, fees and event history are separate from real investment accounts, transactions, cash movements, FIFO lots, valuations, tax lots and statement evidence.
- No simulated event may be written into the live investment ledger.
- Cash and positions must reconcile at every event and valuation point.
- No negative cash, short position, fractional quantity or lot-size behavior may be assumed without an explicit strategy/instrument policy.
- No live broker connection, order routing or account credential is part of IPM-08.

### 2.9 Reproducibility and reporting

A run record must identify exact dataset IDs/versions/digests, universe version, strategy ID/version/code digest/parameter digest, engine version, calendar version, cost-model version, execution assumptions, currency, initial capital, date range, recorded-at cutoff and all warnings.

Metrics must reuse existing deterministic calculators when definitions fit. The report must disclose assumptions, data coverage, missing/rejected observations, execution limitations, cost totals and benchmark methodology. No opaque composite score, recommendation, buy/sell label or price target.

Backtest results are research/simulation evidence, not a forecast or a guarantee of future performance.

## 3. Proposed delivery boundaries

1. **IPM-08.1 — Architecture and contracts:** this ADR, typed contracts, validation and independent acceptance cases. No simulation engine.
2. **IPM-08.2 — Historical data import:** normalized CSV preview/validation and immutable source evidence. No provider adapter until a named provider is separately reviewed.
3. **IPM-08.3 — Deterministic engine:** chronological strategy evaluation, simulated orders/fills, costs and accounting, only after data/calendar/corporate-action contracts are accepted.
4. **IPM-08.4 — Analytics:** returns, drawdown, volatility and benchmark comparisons with explicit definitions and assumptions.
5. **IPM-08.5 — Walk-forward/out-of-sample:** reproducible rolling evaluation and parameter stability.
6. **IPM-08.6 — Paper portfolio:** a separate domain with virtual cash, positions, orders and reporting; no live broker integration.

## 4. Explicitly out of scope

- Selecting or connecting a market-data provider.
- Downloading historical market data or creating fake sample market facts.
- AI-generated strategy rules, AI financial calculations or automatic investment recommendations.
- Live trading, broker connectivity, real account mutations or household-data transmission.
- FX, multi-currency aggregation, margin, leverage, short selling, derivatives or fractional-share assumptions.
- Corporate-action posting to the real investment ledger.
- Automatic session calendars, missing-bar repair or survivorship-free claims without evidence.
- Persistent schema migration before a run-result persistence contract is separately reviewed.

## 5. Decisions still required before engine implementation

The following must be resolved by contract review and acceptance evidence, not guessed in code:

1. **Resolved:** first release is NSE-focused and daily OHLCV only. BSE and intraday intervals are deferred.
2. Instrument segment, initial universe and instrument eligibility rules.
3. Eligible adjustment basis and corporate-action event coverage/semantics.
4. Trading-calendar source and how calendar revisions are captured.
5. Market-order fill timing, volume participation, partial-fill and unfilled-order behavior. — **Decided and implemented 2026-11-29 (engine `simulation-v2-next-bar-open`, see §6):** next-bar-open fills at the next eligible calendar session's open, volume cap `floor(volume * maxVolumeParticipation)` applied as a retrospective check against the fill bar's realised volume, partial fills with explicit shortfall records, unfilled remainders expire. This supersedes the first simulator slice's same-bar-close fills (2026-11-29, engine `simulation-v1-visible-bar-close`), which deviated from the §2.5 proposal; TIME-006/EXEC-001 are satisfied by the v2 engine.
6. Cost-model input format and whether user-authored cost schedules are sufficient.
7. Instrument lot-size, tick-size, fractional-quantity and short-position policies.
8. Benchmark selection and risk-free-rate assumptions for any risk-adjusted metric.
9. Historical dataset retention, licensing evidence and privacy/storage requirements.
10. Historical data provider and permitted source/licensing terms.

## 6. Historical simulation engine (TIME-005/TIME-006) — implemented 2026-11-29; next-bar-open engine v2 replaces the v1 same-bar-close slice

`runSimulation()` in `packages/backtesting/src/simulation.ts` (`@pfo/backtesting`, engine version `simulation-v2-next-bar-open`) is the deterministic simulator. It is a library entry point only: no dashboard route, provider, broker, live trading or household-ledger mutation.

- **Only information source for decisions:** `buildDecisionTimeViews()`. The strategy callback receives one `DecisionTimeView` per decision time plus the simulated portfolio snapshot — never the full dataset, never a future bar, never an unprojected observation. Strategy logic is separate from execution simulation; portfolio accounting is separate from market-data retrieval. Inputs are immutable and never mutated; identical inputs produce identical results.
- **Execution timing — next-bar-open (§2.5, TIME-006/EXEC-001 satisfied):** an order placed at decision time T fills at the open of the next eligible trading session after T, taken from the configured calendar — never on the signal bar. The fill bar is the dataset bar for that session; its session must open strictly after T (a decision made mid-session cannot fill at that session's already-past open, so the engine moves to the following calendar session). If that session has no bar, or the bar is unusable, the order is rejected with an explicit reason — the engine never skips ahead to a later session to hide missing data and never substitutes a price. Fill-bar visibility: `recordedAt <= recordedAtCutoff`, `availableAt` present (never inferred, but not required to precede the fill, because the bar-level `availableAt` attests publication of the complete daily bar while the fill consumes only the `open`, observable at the session open); only the `open` is used for the fill price — the fill bar's high, low and close are never used for the decision or the fill. Fill-bar versions resolve from the run knowledge state (latest `recordedAt` wins, then latest `availableAt`; exact-tie conflicting values withhold the fill), so a correction recorded before the cutoff may change the fill open relative to what was observable at the open; this is disclosed in every run result. The volume cap is a retrospective check against the fill bar's realised volume. Membership is checked at the decision time and again at the fill session open (via the projection at the fill bar's `startAt`). Fills settle chronologically: an order is pending until its fill session opens, pending fills settle before the next decision at or after their session open (in fill-time order), and fills still pending after the last decision settle before metrics are computed; affordability is evaluated at settlement time. Every execution record retains signal time, execution time (fill session open), reference (fill) bar, fill price and rejection reasons. No intraday execution, no limit/stop orders, no order-book depth, price impact or queue priority.
- **History — v1 same-bar-close slice (superseded):** the first slice (engine `simulation-v1-visible-bar-close`, 2026-11-29) filled at the close of the bar for the latest expected session ended by the decision time. That deliberately deviated from §2.5 and TIME-006/EXEC-001 and overstated executability; it must never be presented as satisfying them. The v2 engine replaces it entirely; no same-bar-close execution remains in the code.
- **Orders:** only for instruments that are members in that decision's view. Non-member orders (at the decision or at the fill session open), orders with no next eligible session or no usable fill bar, missing-volume fill bars (`missingVolumePolicy: 'reject-order'`) and orders whose volume cap is zero are rejected and recorded. Buys are limited by cash after costs at settlement time; sells are limited to holdings (no short positions). Quantities are whole shares; no fractional shares, lot sizes or tick sizes are assumed. Valuation differs by design: holdings are valued at the last visible close per decision (or, with disclosure, at the latest fill price when no bar is visible), as the acceptance contract specifies.
- **Partial fills (chosen policy):** `partial-fill` — an order fills up to what cash, holdings and the volume cap (`floor(volume * maxVolumeParticipation)`, with the configuration's `insufficientVolumePolicy` applied) allow; the unfilled quantity is recorded explicitly as a shortfall with reasons, and the remainder expires. An order that fills nothing is recorded as rejected.
- **Costs/slippage:** `SimulationExecutionAssumptions` must explicitly configure a fixed fee (minor units), a proportional commission (bps) and slippage (bps), including explicit zeros; a missing field rejects the run and zero is never assumed. Slippage must equal the run configuration's `execution.slippageBasisPoints`, otherwise the run is rejected as ambiguous. Slippage moves the fill price against the trader and is recorded separately from fees and commission.
- **Money:** integer minor units (paise, INR only) for all cash accounting; amounts not representable in whole paise are rejected rather than rounded silently. Rounding inside a fill is `Math.round` on the slippage-adjusted price and on the proportional commission. Floating point is used only for reported ratios (total return, drawdown, XIRR), never for cash. The repo has no pre-existing minor-unit convention; prices and initial capital are major-unit numbers, so this conversion is the simulator's documented choice.
- **Metrics:** portfolio value = cash + settled holdings at last visible close per decision (a holding with no visible bar is valued at its latest fill price, disclosed); total return on the final portfolio value after all pending fills have settled; max drawdown via the existing `analyzeInvestmentDrawdownMath` (flow-adjusted wealth index over per-decision portfolio values; no external flows after initial capital) and XIRR via the existing `calculateXirr` (initial capital as outflow at run start, final portfolio value as inflow at last decision). A metric that cannot be computed is reported unavailable with its reason, never guessed. `@pfo/backtesting` now depends on `@pfo/calculators` (workspace) for these two calculators only.
- **Corporate actions: NOT supported.** The backtesting contracts carry no corporate-action event evidence (no event list on any dataset or in the run validation context), so the simulator cannot detect, adjust for or exclude any split, dividend, rights, merger, spin-off or delisting, and the configured `corporateActionPolicy` is recorded but cannot be enforced from the available evidence. Total-return-adjusted prices are rejected outright (CORP-002). This limitation is recorded in every run result and remains a gap for a future corporate-action evidence contract.
- **Run record:** every result records dataset IDs/versions/digests, universe and calendar versions, strategy ID/version/digests, engine version, configuration, execution assumptions, corporate-action policy and limitation, the survivorship-bias statement carried from the projection, per-decision audit trails (orders with signal time, execution time, fill bar, fill price, cost breakdowns, shortfalls, withheld counts, disclosures) and metric availability reasons.
- **Tests:** 27 tests in `packages/backtesting/tests/simulation.test.ts` (synthetic fixtures only), covering sequential decisions, exact cash/position accounting at next-bar opens, costs, slippage on the actual open fill price, partial fills, insufficient cash/holdings, missing fill bars, volume caps on the fill bar, membership at decision and at fill time, late-arriving and corrected bars (including corrected fill-bar opens) via the real projection, holiday/weekend calendar sessions, pending fills invisible to later same-day decisions, the exact EXEC-001 acceptance fixture (final INR 981, −1.9%), determinism including shuffled input order, invalid execution assumptions, invalid decisions/instruments, dataset beginning/end edges and unavailable metrics.

No engine, provider or persistent schema change should be implemented until the required decisions for its slice are accepted.
