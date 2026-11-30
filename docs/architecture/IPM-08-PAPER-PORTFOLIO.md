# IPM-08.5 / IPM-08.6 — Paper portfolio and paper reporting

- **Status:** Implemented 2026-11-30 (24-hour autonomous mission, Agent 2 — Investment Portfolio Management). This document describes the implemented paper portfolio and its reporting; it does not authorize a broker connection, live order routing, a dashboard route, persistence of paper accounts, or any use of real household records.
- **Date:** 2026-11-30
- **Scope:** IPM-08.5 (separate paper portfolio) and IPM-08.6 (paper reporting), original backlog plan — the delivered 08.5/08.6 sub-numbering in `.ai/BACKLOG.md` differs (see the sub-numbering note there); this work implements the original-plan items, which were still open.
- **Related:** `ADR-IPM-08-BACKTESTING-ARCHITECTURE.md`, `IPM-08-BACKTESTING-ACCEPTANCE.md` (IPM-08, TIME-005–TIME-007), `packages/backtesting/src/paper-portfolio.ts`, `packages/backtesting/tests/paper-portfolio.test.ts`.

## 1. What was built

`PaperPortfolio` (`packages/backtesting/src/paper-portfolio.ts`, exported from `packages/backtesting/src/index.ts`) is an isolated, in-memory simulated account: virtual cash in integer paise (INR only), virtual positions, simulated orders/fills, costs, taxes and an append-only event history. `getReport()` is the IPM-08.6 paper report: virtual cash, positions, value, realised/unrealised P&L, fees/taxes, order/fill history, drawdown and benchmark comparison (only when explicitly configured).

No execution logic was re-implemented. Every fill is produced by the deterministic next-bar-open simulator (`runSimulation`, engine `simulation-v2-next-bar-open`) over the TIME-007/UNI-007 decision-time projection. The paper layer contributes only: an order book keyed by decision time, a paper-time cursor (`advanceTo`), cancellation, a per-fill transaction-tax charge, FIFO cost-basis bookkeeping for realised P&L, point-in-time valuation, drawdown over the tax-adjusted valuation path, and reporting. There is no broker connection, no live order routing, no market-data fetch and no persistence: discarding the `PaperPortfolio` object discards the paper account.

## 2. How execution is delegated (no second execution model)

- The caller places orders against configured decision times (`placeOrder({ instrumentId, side, quantity, placedAt })`). An order is an intent for one decision time.
- `advanceTo(target)` replays `runSimulation()` from scratch over the configured decision times at or before `target`, with an internal scripted strategy that returns exactly the non-cancelled paper orders placed at each decision time, in placement order. The strategy identity is the run configuration's own strategy descriptor, so `runSimulation`'s descriptor check passes without inventing a strategy.
- The replay is pure (inputs are never mutated) and deterministic, so re-running it after placing or cancelling an order can only change outcomes the paper rules allow to change.
- A fill therefore executes at the open of the next eligible trading session after its decision time, per the configured calendar, with the configured costs and slippage, partial fills, volume caps and lot/tick rules exactly as the simulator enforces them. Insufficient virtual cash or holdings, non-membership, missing fill bars and corporate-action exclusions are modelled by the simulator and surface here as rejected / partially-filled / expired outcomes with the simulator's reasons. This layer never overrides a simulator outcome.
- Quantity policies pass through to the simulator. Lot and tick rules apply only where the caller configures them per instrument; no NSE lot size or tick size is hardcoded or assumed. Short positions are rejected, always, by the simulator.

## 3. Paper time, settlement and cancellation

Paper time is `settledThrough`, advanced only by `advanceTo()`. There is no clock, so a replay is the only thing that moves paper time. `advanceTo` is monotonic and bounded by the run window (or the last calendar session end, when that is later).

An order's outcome is _determined_ when its fill session opens — or at placement, for placement rejections (no next session, no fill bar, non-member, lot rejection). `advanceTo(target)` applies only fills whose session opened at or before `target`. A fill the simulator already computed for the latest included decision, whose session has not yet opened, stays pending: it is NOT reflected in cash, holdings or P&L until a later advance reaches its session open. The report flags this case (`metricsPendingFillNote`); see §6.

- `placeOrder` rejects a backdated order: if the order's fill session has already opened by the current paper time, placement throws. A backdated order would be priced with knowledge of its fill.
- `cancelOrder(orderId, cancelledAt)` requires the cancellation time to be after placement and before the fill session opens, and the order to still be open. A cancelled order is removed from every later replay, so it can never fill. An order whose outcome is already determined cannot be cancelled.
- Order statuses: `open`, `filled`, `partially-filled`, `rejected`, `expired`, `cancelled`. `expired` is the paper mapping of a simulator rejection caused by session constraints (no next eligible session, or no fill bar for the next session); all other simulator rejections stay `rejected`. A partially-filled remainder expires under the simulator's `unfilledRemainderPolicy: 'expire'`; the shortfall and its reasons are recorded on the order.

## 4. Money, tax, cost basis and P&L

- All cash accounting is integer paise (INR only). Initial virtual capital is an explicit positive safe integer and must equal the run configuration's initial capital; a mismatch rejects account creation.
- Execution assumptions (fixed fee, proportional commission, slippage) must all be explicitly configured at creation, including zero; zero is never assumed. Slippage must equal the run configuration's slippage.
- Transaction tax (`PaperTransactionTaxConfiguration`) is the one cash movement this layer adds on top of the simulator: an explicit per-fill basis-points charge on filled gross value only, with separate buy and sell rates (both required; explicit zero allowed) and a caller-supplied description naming the encoded rule. Tax per fill is rounded half-up to whole paise. No Indian STT, stamp-duty, GST, exchange-charge or capital-gains rate is hardcoded or assumed, and none is modelled beyond these two rates. If the tax would take paper cash negative, the advance fails closed and commits nothing.
- Cost basis is FIFO by fill: each buy fill creates one lot whose basis is the executed (gross) fill price per share. Fees, commission and tax are NOT folded into basis; they are reported separately and reduce cash.
- Realised P&L is gross-based and integer-exact: sell gross minus the consumed lots' gross cost. Unrealised P&L is holdings value minus remaining lots' gross cost. The exact identity `portfolioValue − initialCapital = realised + unrealised − totalFees − totalTaxes` holds in integer paise (fees = fixed fee + proportional commission on applied fills). Slippage is already inside the executed price, so it is reported separately and is not subtracted again.
- Whole shares only: a fractional-share opt-in in the quantity policies rejects account creation, so every quantity, FIFO cost and P&L figure stays integer-exact in paise.

## 5. Valuation and drawdown

Holdings are valued at the latest visible close in the TIME-007 projection (`projectDecisionView`) at the report time; a holding with no visible bar is valued at its latest fill price and flagged `valuedAtFillPrice`. A stale or later price is never substituted. Drawdown reuses `analyzeInvestmentDrawdownMath` over the tax-adjusted per-decision paper valuation path (simulator per-decision values minus cumulative transaction tax on fills executed by each decision time, plus a final point at the report time when it is past the last decision). It is unavailable with a reason when fewer than two valuations exist or a valuation is non-positive.

## 6. Reporting (IPM-08.6)

`getReport()` returns, at the current paper time: paper account id, currency, `asOf`, initial capital, virtual cash, positions (quantity, gross cost basis, current price, `valuedAtFillPrice`, value, unrealised P&L), portfolio value, total return, realised/unrealised P&L, total fees, total taxes, total slippage, total costs (fees + taxes), max drawdown with peak/trough/recovery, order history, fill history, event history, engine version/timing and limitations.

Benchmark comparison, volatility, Sharpe, Sortino and turnover come from the replay's simulator metrics under the explicitly supplied `SimulationMetricsConfiguration`; no benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is ever defaulted, and unrequested or uncomputable metrics are reported unavailable with reasons. Those metrics are computed after all pending fills of the replayed decisions settle; when a fill is still pending at the report time, `metricsPendingFillNote` says so instead of silently presenting settled metrics as as-of metrics. When no decision has been settled yet, all such metrics are unavailable (with a "no metrics configuration" reason when none was supplied).

### Exports: standalone HTML and spreadsheet-safe CSV

`renderPaperReportHtml(report)` and `renderPaperReportCsv(report)` (`packages/backtesting/src/paper-reporting.ts`, exported from `@pfo/backtesting`) render a `PaperPortfolioReport` without recomputing any figure. Both validate the report fail-closed first via `validatePaperPortfolioReport()`: unknown fields, a non-INR currency, non-canonical timestamps, non-integer paise, a broken P&L identity (`portfolioValue − initialCapital = realised + unrealised − fees − taxes`), a broken total return, position value/unrealised mismatches, cash-plus-positions not equalling portfolio value, fee/tax/slippage totals disagreeing with the orders, order gross/net-cash identities, status/fill disagreement, fills that do not match their order, events out of sequence, or any metric whose value and unavailable reason disagree (a value with a reason, or a missing value without one) all reject the export rather than rendering wrong numbers.

- **HTML:** a single self-contained document with inline CSS only — no `<script>`, no event-handler attributes, no external stylesheet, image, link or remote asset; it opens offline. Every dynamic value is HTML-escaped. Sections: summary (virtual cash, value, total return, realised/unrealised P&L, fees, taxes, slippage, total costs), positions (with a `valued at fill price` flag), drawdown/risk/benchmark metrics (values or unavailable reasons, plus peak/trough/recovery and the pending-fill note), orders, fills, events and limitations. The document states on its face that it is a private paper-portfolio report of virtual money only and must not be shared.
- **CSV:** sections separated by blank lines, CRLF endings, money as integer paise (INR), ratios as raw decimal fractions. Every text cell is quoted (internal quotes doubled) and formula-like text — after trimming, starting with `=`, `+`, `-` or `@` — is neutralized with a leading apostrophe, following the dashboard CSV convention. The header block names the report private and virtual-money only.
- **Private-only, library-only:** the export functions return strings; there is no dashboard route, download action, file write or persistence in this module. The caller decides how a rendered export is stored or shown, in the private workspace only.

## 7. Event history

Every state change appends one frozen event to an append-only in-memory list: `account-created`, `order-placed`, `order-cancelled`, `order-filled`, `order-partially-filled`, `order-rejected`, `order-expired`. There is no API to edit, delete or reorder events. Event timestamps are paper times (decision time, fill session open, or cancellation time); `sequence` gives the call order. `getEvents()` returns frozen copies.

## 8. Separation from the real ledger

- This module imports nothing from any ledger, account, transaction, FIFO-lot, cash or valuation collection, takes no ledger reference in any input, and keeps its own cash, lots and event history in private in-memory state only.
- Unknown configuration, tax-configuration and order fields are rejected fail-closed — so no real-account reference can be smuggled into a paper account through an extra field (a test pins this with a fake real-ledger object).
- The paper account id is unrelated to any real account id. A test runs paper trades against a deep-frozen synthetic real-ledger fixture and asserts the fixture is byte-identical afterwards while paper cash/holdings move independently, and that no paper event mentions the real account id.

## 9. Validation

18 synthetic-fixture tests in `packages/backtesting/tests/paper-portfolio.test.ts` (all figures hand-computed in the test comments; no live market data):

1. create + fund; 2. fail-closed creation (non-INR, capital mismatch, missing cost/tax, fractional shares, unknown keys); 3. buy fill (cash, holdings, unrealised P&L, identity); 4. pending fill not applied before its session opens (+ metrics note); 5. partial fill on insufficient cash; 6. outright rejection when no quantity is affordable; 7. sell of unsettled/insufficient holdings (no short); 8. expiry with no next session and with no fill bar; 9. cancel before fill, refusal after determination; 10. session constraints (decision-time-only placement, backdated-order and backwards-advance rejection); 11. event-history completeness, frozen copies, snapshot isolation; 12. real-ledger separation; 13. exact fees/taxes/slippage/realised P&L/drawdown with explicit costs; 14. benchmark comparison only under explicit configuration (benchmark return 0.20, alpha −0.21, turnover 190000/997500); 15. determinism; 16. monotonic advance within the window; 17. tax-that-would-go-negative fails the advance and commits nothing; 18. caller-supplied lot-size rule enforcement.

Local verification 2026-11-30: backtesting suite 15 files / 237 tests passed (including the 18 new tests), package typecheck and ESLint passed, Prettier clean on the new files. The package README's pre-existing Prettier warning (present at HEAD before this work) was left untouched.

## 9b. Paper report exports (2026-11-30, 24-hour autonomous mission, Agent 2)

Standalone script-free HTML and spreadsheet-safe CSV exports for the paper report (`packages/backtesting/src/paper-reporting.ts`: `validatePaperPortfolioReport()`, `renderPaperReportHtml()`, `renderPaperReportCsv()`, exported from `@pfo/backtesting`). Both renderers validate the report fail-closed before rendering (see §6); no financial formula is duplicated — every figure comes from the paper portfolio. 14 new synthetic-fixture tests in `packages/backtesting/tests/paper-reporting.test.ts`: exact hand-computed HTML values (buy-fill: cash INR 9,000.00, portfolio INR 10,100.00, unrealised +INR 100.00, total return 1.00%), script-free/standalone/private HTML, HTML escaping of hostile text, benchmark values only under explicit configuration (benchmark 20.00%, alpha −21.00%), drawdown with peak/trough for the explicit-costs scenario (fees INR 23.01, taxes INR 13.96, realised −INR 119.00, drawdown −2.27%), pending-fill note, empty states, exact CSV paise rows with CRLF endings, CSV formula neutralization and quoting, fail-closed validation of 17 inconsistent-report variants, determinism and non-mutation of a deep-frozen report, and drawdown peak/trough/recovery rows in CSV. Local verification: backtesting suite 18 files / 277 tests passed (baseline 17 / 263; +1 file, +14 tests), package typecheck and ESLint passed, Prettier clean on the changed files. No dashboard route, download action, file write or persistence was added; the exports are library-only and private-only.

## 10. Limitations and open decisions

- In-memory only: no persistence, no dashboard route, no run-record storage for paper accounts. A paper account, its positions and its event history vanish with the object. Whether paper accounts should be persisted (and under which retention policy) is an owner decision; the run-result persistence contract (`IPM-08-RUN-RESULT-PERSISTENCE.md`) does not cover paper state. The HTML/CSV exports are likewise library-only: rendering returns a string and writes nothing; a dashboard download action or file export is a separate, separately reviewed change.
- No capital-gains tax, stamp duty, STT schedule, GST, exchange charges or broker schedules are modelled. A caller needing a different tax must encode it in the two transaction-tax rates; the report never claims otherwise.
- No fractional shares, no short positions, no limit/stop orders, no intraday execution. Corporate-action handling is whatever the simulator enforces from the supplied evidence (no price/holding/cash adjustment, per the simulator's limitation).
- Replay cost is O(decisions) per advance (the simulator is re-run from scratch); acceptable for a research tool at daily decision counts, not designed for high-frequency replay.
- `advanceTo` replays only decisions at or before the target. An order placed at a decision time after the target is not evaluated until a later advance includes that decision. Orders placed at a decision time already passed are allowed only while their fill session has not yet opened (see §3).
- Open decisions (unchanged from the simulator): actual NSE lot/tick values per instrument, whether fractional shares are permitted, short-sale borrow/margin rules, and any real tax rates.
