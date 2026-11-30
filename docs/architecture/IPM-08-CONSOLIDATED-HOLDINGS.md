# Consolidated Family Holdings — Multi-Account Reporting (IPM-08 / Epic 6)

Status: Implemented (24h mission cycle 3, 2026-11-30). Library, dashboard
server routes and the portfolio-overview family view are delivered; see
§7 for what remains open.

## 1. Problem

Until now PFO OS reported each account in isolation:

- Each paper portfolio had its own report (`PaperPortfolio.getReport()`),
  with no view across several paper accounts.
- The real-ledger portfolio overview (`buildPortfolioOverview()`) was
  per currency, with allocation by instrument type and by account, but
  no family total across the real ledger and paper accounts.

A household wants one consolidated view: per-account and family totals,
allocation by instrument and asset class, realised/unrealised gains,
dividends and interest — without merging paper (virtual) money with real
holdings into one account, without FX conversion, and without inventing
figures the inputs do not support (family XIRR, family drawdown,
time-weighted return).

## 2. Design

One pure consolidator in `@pfo/backtesting`
(`packages/backtesting/src/consolidated-holdings.ts`):

- `buildConsolidatedHoldingsReport({ accounts })` takes already-computed
  per-account inputs (`ConsolidatedAccountInput`, integer minor units)
  and returns a `ConsolidatedHoldingsReport` grouped by currency.
  It adds no financial formula beyond addition.
- `paperReportToConsolidatedAccount(report, assetClassOf?)` maps a
  validated `PaperPortfolioReport` to one account input. The report is
  validated fail-closed first (`validatePaperPortfolioReport()`).
- `realLedgerCurrencyToConsolidatedAccount(summary)` maps one
  per-currency real-ledger overview summary (major units, exactly as
  `buildPortfolioOverview()` produces it) to one account input. It
  converts each figure to whole paise (rejecting non-representable
  figures — never rounding a real household figure) and recomputes
  every total from the positions instead of trusting the summary's
  precomputed totals.
- `validateConsolidatedHoldingsReport()` validates a report fail-closed
  (identities, family sums, allocation weights, metric pairing).
- `renderConsolidatedHoldingsHtml()` / `renderConsolidatedHoldingsCsv()`
  render standalone script-free HTML and spreadsheet-safe CSV exports,
  private-only, following the paper-reporting export pattern.

## 3. Separation of paper and real

- The consolidator never reads the real household ledger and never
  reads a paper portfolio object: callers supply plain account inputs.
- A paper account and the real ledger are never merged into one entry.
  The account table lists each paper account separately and the real
  ledger as one entry per currency (see §4).
- Paper cash never mixes with real cash except through the per-currency
  family sums, which keep currencies separate — no FX conversion is
  ever performed.
- Paper activity cannot reference a real account, and the consolidation
  never mutates a real ledger record.

## 4. Why the real ledger contributes one entry per currency

Reconciled cash is known per currency, not per real account: splitting
a currency cash balance across real accounts would invent an
allocation. The real entry is therefore `real-ledger:<currency>` with
holdings aggregated per instrument across real accounts. Its holdings
are keyed by instrument name and type, because the overview summary
carries no instrument id; holdings with the same name and type held in
several real accounts are aggregated, and the family limitations say
so. The aggregation rejects holdings of the same instrument at
different per-unit prices across accounts instead of averaging them.
The instrument type is used as the caller-supplied asset class for
real holdings. Unvalued real holdings carry quantity 0 in the entry
(the overview summary does not itemise their quantities); their cost
basis is included in the account cost basis, and the limitations say
so — which is why the account cost basis is an explicit input field
rather than a sum over holdings.

## 5. Completeness and unavailable figures

Fail-closed suppression, mirroring the real-ledger overview:

- A family holdings value, unrealised P&L, net gain or total value is
  suppressed (null with a reason) for a currency when any contributing
  account in that currency is incomplete: an open holding without an
  eligible valuation, or unavailable cash. Figures that do not depend
  on valuation — cost basis, realised P&L, dividends, interest, fees,
  taxes — are still summed. No partial total is ever substituted.
- Family XIRR is always unavailable with a documented reason: it would
  require one combined dated investor cash-flow series across accounts,
  which the per-account inputs do not carry. Per-account XIRR values
  are shown in the account table where the account supplies them.
- Family drawdown is always unavailable with a documented reason: it
  would require a dated series of family portfolio values; neither the
  real ledger (manual valuations only) nor a set of paper accounts
  supplies one.
- Total return on open cost (family net gain divided by family open
  cost basis) is reported as a descriptive ratio, never as a
  time-weighted return: the inputs carry no opening family value or
  dated value series.
- Paper accounts do not report dividend or interest income separately:
  a dividend cash credit enabled under CORP-008 lands in paper cash
  and portfolio value and is reflected through the paper P&L identity,
  not as a separate income line. Paper income is therefore reported as
  zero with that note, never estimated.
- Asset-class allocation uses only caller-supplied classes. A holding
  with no supplied class is reported under `unclassified`; an
  instrument held under different classes in different accounts is
  reported under `mixed` in the instrument allocation, while the
  asset-class allocation attributes each holding to the class it was
  supplied under. No class is inferred from an instrument id, name or
  type.
- Accounts may be as of different dates (a paper report is as of its
  paper time; the real ledger is as of its selected date). The family
  as-of is the latest account as-of, every account row carries its own
  as-of, and the limitations state that family totals combine accounts
  as of different dates.

## 6. Dashboard

Server (`scripts/dashboard/serve.mjs`, store in
`scripts/dashboard/paper-portfolio.mjs`):

- `GET /api/v1/backtesting/paper-portfolios/consolidated` — paper-only
  family over every in-memory paper account in the session. `?format=html|csv`
  returns the standalone export document instead of JSON.
- `POST /api/v1/backtesting/paper-portfolios/consolidated` — body
  `{ paperAccountIds?, realLedgerCurrencies?, format? }`: selected paper
  accounts (omitted means all; an unknown id is a 404) plus
  per-currency real-ledger overview summaries in major units. `format`
  `json` (default), `html` or `csv`. Nothing is persisted and no real
  ledger record is read or written by the server. Both routes sit behind
  the existing backtesting loopback-only check and require the paper
  store to be configured (HTTP 503 otherwise), so the family view needs
  the server started with `PFO_BACKTESTING_ENABLED=true`.

Browser (`apps/dashboard/`):

- `consolidated-holdings.js` — `buildConsolidatedFamilyRequest()`
  assembles the POST body from the paper account ids and the portfolio
  overview object (attaching the overview's as-of date to each currency
  summary); `validateConsolidatedFamilyReport()` re-checks the returned
  report shape before rendering. No figure is computed or rounded here.
- The portfolio overview view (`investment-portfolio-overview.js`,
  `#investment-portfolio-overview`) gains a "Consolidated family
  holdings" block: Load family view fetches the paper list, POSTs the
  request, and renders per-currency family cards, a per-account table
  and an instrument allocation table, with Download family HTML /
  Export family CSV buttons (re-POSTing with `format`). The loaded
  family view is cleared whenever the overview re-renders, so stale
  family figures never linger after a ledger change. Private workspace
  only.

## 7. Open items (not decided here)

- Paper-portfolio persistence or backup/restore bundling (retention
  decision open — keep-all until approved, no auto-store). The
  consolidated view is computed from live in-memory paper accounts and
  the current real overview; it persists nothing itself.
- Per-real-account cash splitting (would require cash balances per real
  account, which the ledger does not record per account today).
- Per-holding quantities for unvalued real holdings in the consolidated
  input (the overview summary does not itemise them; the ledger has
  them — a future adapter could take positions directly).
- A family XIRR once a combined dated investor cash-flow series exists,
  and a family drawdown once a dated series of family values exists.
  Neither is computable from the current inputs, and neither is
  estimated here.
- Authenticated/private dashboard routes (the family routes share the
  existing loopback-only, no-auth posture of the backtesting API).

## 8. Verification

- 18 synthetic-fixture tests in
  `packages/backtesting/tests/consolidated-holdings.test.ts` (two-paper
  family totals, paper-adapter validation, real-adapter conversion and
  aggregation, paper+real family, unvalued-holding and unavailable-cash
  suppression, as-of rules, fail-closed input validation, real-summary
  total disagreement, cost-basis rules, report-validator variants,
  HTML values/script-free/escaping, CSV rows/formula neutralisation,
  mixed asset classes, multi-currency separation, zero-cost-basis
  return).
- 2 store/request-boundary tests in
  `scripts/dashboard/paper-portfolio.test.mjs` (two-paper consolidation,
  paper+real combination, unknown-id 404, empty-store rejection,
  request-body validation).
- 1 HTTP test in `scripts/dashboard/serve.test.mjs` (empty-store 400,
  GET family totals, HTML/CSV exports, bad format 400, POST combined
  family, POST CSV export, unknown-id 404, non-whole-paise real figure
  400, wrong Content-Type 415).
- 4 browser-adapter tests in
  `apps/dashboard/tests/consolidated-holdings.test.js` (request built
  from a real overview fixture, real-ledger-only family, malformed
  inputs, report-shape validation).
- Full suite 135 files / 1449 tests passed locally (baseline 133 /
  1424; +2 files, +25 tests). Backtesting typecheck, per-package
  typecheck and ESLint clean on changed files (one pre-existing ESLint
  error in untouched `packages/calculators/tests/LoanAmortization.test.ts`:
  rule definition `@typescript-eslint/no-unsafe-class-instance-assignment`
  not found). No existing test weakened.
