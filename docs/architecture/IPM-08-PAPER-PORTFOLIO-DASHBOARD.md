# IPM-08 — Paper portfolio dashboard (cycle 2, 2026-11-30)

## What this is

The isolated paper portfolio (`PaperPortfolio`, IPM-08.5) and its
reporting (`getReport()`, IPM-08.6) in `@pfo/backtesting` are now
reachable from the local dashboard, behind the existing
`PFO_BACKTESTING_ENABLED=true` opt-in. A paper account holds virtual
cash (integer paise, INR only) and virtual positions, places simulated
orders at configured decision times, settles fills through the same
deterministic simulator as the run route (`runSimulation()`, engine
`simulation-v2-next-bar-open`), and reports holdings, allocation,
cash, income, realised/unrealised P&L, fees, taxes, slippage, total
return, maximum drawdown and XIRR. It never reads or writes the real
household ledger, cash ledger, FIFO lots or valuations, never connects
to a broker and never places a live order.

The real-ledger portfolio overview (`#investment-portfolio-overview`)
is extended in the same increment: per-currency total return on open
cost, an explicit drawdown-unavailable statement with its reason, and
a standalone HTML export next to the existing CSV export.

## Routes

All routes live under `/api/v1/backtesting/` in
`scripts/dashboard/serve.mjs`, loopback-only under the same
`isSafeLocalApiRequest` check as the other backtesting endpoints.
`Content-Type: application/json` is required on every POST (415
otherwise). Request validation lives in
`scripts/dashboard/paper-portfolio.mjs`
(`buildPaperPortfolioConfiguration()`,
`validatePaperOrderInput()`, `validatePaperCancelInput()`,
`validatePaperAdvanceInput()`).

| Route | Method | Success | Meaning |
| ----- | ------ | ------- | ------- |
| `/paper-portfolios` | POST | 201 `{ paperPortfolio }` | Create an account; returns the full report |
| `/paper-portfolios` | GET | 200 `{ paperPortfolios }` | List account summaries in this server session |
| `/paper-portfolios/:id` | GET | 200 `{ paperPortfolio }` | Full report for one account |
| `/paper-portfolios/:id/orders` | POST | 201 `{ order }` | Place one order at one decision time |
| `/paper-portfolios/:id/cancel` | POST | 200 `{ order }` | Cancel an open order before its fill session opens |
| `/paper-portfolios/:id/advance` | POST | 200 `{ paperPortfolio }` | Advance paper time; returns the snapshot |

Create body limit is 16 MiB (same as runs); order/cancel/advance
bodies are limited to 16 KiB. Unknown accounts are 404, duplicate
account ids are 409, validation failures are 400. No route persists
anything.

## Creation: same evidence rules as the run route

The create body must contain exactly the required keys — no more, no
fewer — plus the optional `quantityPolicies` / `metricsConfiguration`:

| Key | Meaning |
| --- | ------- |
| `paperAccountId` | Non-empty string, no `/`, `\`, `?` or `#` (it appears in the URL); unique per server session |
| `initialCapitalMinorUnits` | Positive safe integer paise; must equal `configuration.initialCapital` in whole paise |
| `configuration` | `BacktestRunConfiguration` **without** `strategy` (the server derives it; a caller-supplied `strategy` is rejected) |
| `universe` | Explicit `BacktestUniverse` JSON (no universe store exists yet) |
| `calendar` | Explicit `BacktestTradingCalendar` JSON (no calendar store exists yet) |
| `datasetSelections` | `[{ id, version }]` — references to already-imported immutable datasets only |
| `decisionTimes` | Strictly increasing canonical UTC ISO-8601 timestamps (max 1,000) |
| `executionAssumptions` | `{ fixedFeeMinorUnits, proportionalCommissionBasisPoints, slippageBasisPoints, partialFillPolicy: 'partial-fill' }` — every cost field explicit, including zero |
| `taxConfiguration` | `{ buyBasisPoints, sellBasisPoints, description }` — both rates explicit between 0 and 10000 bps, including zero; no Indian tax rate is hardcoded or assumed |

Datasets are loaded by ID/version through
`BacktestDatasetWorkspace.loadDataset()`; an unknown version is a 404.
**No browser-supplied filesystem path is ever accepted.** The
universe, calendar and run configuration are validated with the same
validators the simulator uses, so the NSE-only, daily (1d)-only,
reviewed-license, complete-coverage and point-in-time rules of the
first release all apply, and the `PaperPortfolio` constructor
re-validates everything before the account exists.

## Strategy: paper-portfolio (server-derived)

The route offers exactly one strategy, `paper-portfolio` (version
`1`). The server derives its descriptor digests (SHA-256:
implementation digest over `{ id, version, paperAccountId,
decisionTimes }`, parameters digest over `{ decisionTimes }`). The
scripted strategy returns exactly the orders placed at each decision
time, in placement order. Order-level provenance lives in the paper
report's order/fill/event history, not in these digests, because
orders are placed after creation.

## In-memory only

Paper portfolios live in an in-memory store
(`createPaperPortfolioStore()` in
`scripts/dashboard/paper-portfolio.mjs`), one per dashboard server
process. Restarting the server discards every paper account, its
positions and its event history; the dashboard UI and every report say
so. There is no persistence, no backup/restore bundle, no delete API
(nothing is stored, so nothing needs deleting) and no run-result
persistence: the report is returned on each read.

## Report and XIRR

`PaperPortfolioReport` now also carries the simulator's base XIRR
(`xirr` / `xirrUnavailableReason`), sourced from the replay's
`SimulationRunResult.metrics` — initial virtual capital as the
outflow at the run start, final portfolio value at the last settled
decision. Before any decision settles it is unavailable with the
reason "No decision has been settled yet, so no simulator XIRR exists
for this paper portfolio", never zero-filled. Total return and maximum
drawdown were already on the report. The dashboard renders the report
(`apps/dashboard/paper-portfolio.js`, `#paper-portfolio`) and exports
it as standalone script-free HTML and spreadsheet-safe CSV
(`apps/dashboard/paper-portfolio-report.js`); the renderer validates
the paper identities first (value equals cash plus holdings value,
unrealised P&L equals the sum over positions, total costs equal fees
plus taxes, and value minus initial capital equals realised plus
unrealised P&L less fees and taxes) and refuses to export a report
that violates them.

## Real-ledger overview changes

`buildPortfolioOverview()` (`apps/dashboard/investment-portfolio-overview.js`)
adds two per-currency fields:

- `totalReturnOnCost`: net gain divided by open cost basis when both
  are known and cost basis is positive, otherwise unavailable with a
  reason. It is a descriptive ratio, not a time-weighted return: the
  ledger has no opening portfolio value or dated value series to
  support one, so no time-weighted figure is invented.
- `drawdown`: always unavailable with the reason that drawdown needs
  a dated series of portfolio values and the ledger records
  valuations only as manual observations. The gap is shown explicitly
  instead of silently omitted; drawdown is available for paper
  portfolios, which replay dated valuations.

The overview CSV gains `TotalReturnOnCost`, `DrawdownStatus` and
`DrawdownReason` columns (22 → 25), and a standalone script-free
HTML export (`portfolioOverviewToHtml()`) sits next to the CSV export.
No existing figure changed: holdings, allocation, cash, income,
net gain and XIRR are computed exactly as before.

## Misleading UI corrected

The Simulation runs footer in `apps/dashboard/index.html` still said
"Corporate actions are not supported and the configured policy is
recorded but not enforced". That was superseded by the CORP-002–
CORP-006 enforcement (Workstream A): the footer now says corporate
actions are enforced from supplied evidence, no policy adjusts a
price, holding quantity or cash, and split restatement and dividend
cash credit are not modelled. A static test pins the corrected
wording and the absence of the old claim.

## Navigation

The sidebar gains a "Paper portfolio" link (`#paper-portfolio`),
placed after "Simulation runs". The portfolio overview's deep-dive
paragraph links to it, and the paper section links back to Simulation
runs and to the real-ledger Portfolio overview, so the real and
simulated portfolios are one click apart and never confused: the
paper section states on every render that it is a simulated account,
separate from recorded holdings.

## Security

Loopback-only server (binds 127.0.0.1, rejects non-loopback and
cross-origin API requests), no auth/session system is introduced and
no fake login is added — the dashboard must not be exposed on
LAN/public. Paper data is private-only: reports are generated
locally, contain simulated (not household) figures, and are marked
private local reports. No new dependency was added.

## Tests

- `scripts/dashboard/paper-portfolio.test.mjs` (5 tests): request
  boundary — derived strategy, fail-closed creation inputs, 404
  unknown dataset, in-memory store semantics (409 duplicate, 404
  unknown, cancel-before-fill), the +1% buy and −1% buy-then-sell
  lifecycles with exact cash/value/P&L/XIRR figures, and action-body
  validation.
- `scripts/dashboard/serve.test.mjs` (+2 HTTP tests): full lifecycle
  through the route matching the library report, and the 503/409/404/
  400/403/415 guards.
- `packages/backtesting/tests/paper-portfolio.test.ts` (assertions
  added to the existing tests): XIRR is null with a reason before any
  decision settles, and equals a direct `runSimulation()` call's XIRR
  after a settled buy.
- `apps/dashboard/tests/paper-portfolio-report.test.js` (7 tests):
  exact-figure HTML/CSV rendering, unavailable XIRR/drawdown with
  reasons, HTML escaping and CSV formula safety, identity-violation
  rejection, fixed 23-column CSV, and static wiring (section, nav,
  controls, exports, corrected corporate-actions wording).
- `apps/dashboard/tests/investment-portfolio-overview.test.js`
  (+1 test, extended assertions): total return on cost 893/960,
  drawdown unavailable, 25-column CSV, standalone HTML export, and
  static wiring for the new HTML export button and paper link.

Local verification: `node scripts/dashboard/prepare-calculators.mjs`
then `./node_modules/.bin/vitest run scripts/dashboard
apps/dashboard` — 55 files / 621 tests passed (baseline 53 / 606);
backtesting package 17 files / 263 tests passed; backtesting
typecheck passed; ESLint clean on all changed files. A live smoke
check of the real server wiring returned 200 for the paper list
(`[]`), 404 for an unknown account, and 200 for
`paper-portfolio.js` and the dashboard page containing the section.
Chromium browser smoke was not run locally; CI not run from this
environment (no push — the coordinator integrates).
