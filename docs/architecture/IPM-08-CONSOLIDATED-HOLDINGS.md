# Consolidated Family Holdings — Multi-Account Reporting (IPM-08 / Epic 6)

Status: Implemented (24h mission cycle 3, 2026-11-30). Library, dashboard
server routes and the portfolio-overview family view are delivered; see
§7 for what remains open. Cycle 5 (2026-11-30) adds per-real-account
cash splitting (§4): the real ledger now contributes one entry per real
account where cash is attributable to the account, otherwise one entry
per currency as before.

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
- `realLedgerCurrencyToConsolidatedAccounts(summary)` (cycle 5) maps
  the same summary to one account input per real account when the
  summary carries the per-account breakdown (§4), otherwise to the
  single currency-level input above. The server route uses the plural
  adapter; the singular adapter remains the validated fallback.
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
  ledger as one entry per real account where cash is attributable to
  the account, otherwise one entry per currency (see §4).
- Paper cash never mixes with real cash except through the per-currency
  family sums, which keep currencies separate — no FX conversion is
  ever performed.
- Paper activity cannot reference a real account, and the consolidation
  never mutates a real ledger record.

## 4. Per-real-account cash splitting (cycle 5)

Reconciled cash is recorded per cash account, and each cash account
belongs to exactly one investment account
(`validateInvestmentCashCollections()` enforces that, and that a cash
account's currency equals its owning investment account's currency), so
cash *is* attributable per real account — no allocation rule is needed
and none is invented. The evidence chain is:

- `analyzeInvestmentPortfolioPerformance()` computes a reconciled
  balance per cash account and now returns it as `cashByAccount`
  (`[{ cashAccountId, cashAccountName, investmentAccountId,
  investmentAccountName, balance }]`, sorted by cash account id),
  alongside the currency sum. The per-account balances sum exactly to
  the currency total; each is a reconciled balance, never a share of
  one.
- `buildPortfolioOverview()` groups the currency's positions by
  `accountId` (attribution is by id, never by name — account names are
  not enforced unique) and carries a per-account `accounts` breakdown
  on each currency summary: cost basis, market value, realised and
  unrealised gains, dividends, interest, fees, taxes, cash (with
  status/balance/reason), and that account's top and unvalued holdings.
  Cash-only accounts (a cash account with no positions) are included
  with zero position figures. Per-account market value / unrealised
  gain are null when any open position of that account lacks a
  valuation, mirroring the currency rule.
- `realLedgerCurrencyToConsolidatedAccounts(summary)` splits the
  currency into one entry per real account
  (`real-ledger:<currency>:<investmentAccountId>`) only when every
  breakdown account has available cash *and* the currency cash is
  available. The split is cross-checked fail-closed against the
  currency-level entry: per-account sums of cost basis, realised gain,
  dividends, interest, fees and taxes must equal the currency figures
  exactly, re-aggregating per-account holdings per instrument must
  reproduce the currency holdings exactly, and unvalued instruments
  must match as a multiset. Any disagreement throws — inconsistency is
  never a fallback trigger.
- Where cash cannot be attributed to an account (a breakdown account's
  cash is unavailable, the currency cash is unavailable, or the
  summary carries no breakdown at all), the adapter returns the single
  currency-level entry `real-ledger:<currency>` and appends a note
  stating that per-account cash splitting was not applied, why, and
  that no cash was allocated between accounts. The currency-level
  reconciled cash figure is reported instead; cash is never split by
  an assumed proportion.
- A split real entry's XIRR is null with a documented reason: the
  currency XIRR is computed from the combined dated investor cash
  flows of all accounts in the currency, and the overview summary
  carries no per-account dated cash-flow series, so a per-account XIRR
  is not computed. Its drawdown is likewise null (no dated series of
  portfolio values). Family totals are identical whether the currency
  is split or not.
- The report validator forbids a currency family from containing both
  the unsplit entry `real-ledger:<currency>` and split entries
  `real-ledger:<currency>:<id>`: both would claim the same reconciled
  cash and the family cash would double-count.

The holdings rules from cycle 3 still apply within each split entry:
holdings are keyed by instrument name and type, because the overview
summary carries no instrument id; holdings with the same name and type
held in several real accounts are aggregated at the family level, and
the family limitations say so. The aggregation rejects holdings of the
same instrument at different per-unit prices across accounts instead
of averaging them. The instrument type is used as the caller-supplied
asset class for real holdings. Unvalued real holdings carry quantity 0
in the entry (the overview summary does not itemise their quantities);
their cost basis is included in the account cost basis, and the
limitations say so — which is why the account cost basis is an explicit
input field rather than a sum over holdings.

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
  the current real overview; it persists nothing itself. Cycle 5 adds
  only the pure snapshot serialize/validate round-trip
  (`packages/backtesting/src/paper-portfolio-snapshot.ts`, design in
  `docs/architecture/IPM-08-PAPER-PORTFOLIO-PERSISTENCE.md`): no store,
  no save route, no delete/prune/expire API.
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
- Cycle 5 (2026-11-30) adds per-real-account cash splitting (§4): 8
  new library tests in `consolidated-holdings.test.ts` (split, same
  instrument in two accounts, no-breakdown fallback, unavailable-cash
  fallback, unvalued-only-in-one-account, five rejection cases,
  validator mixed-family rejection, HTML/CSV split rows), 3 new
  performance tests (`cashByAccount`, two-account and unavailable
  cases), 3 new overview tests (two-account split, cash-only account,
  unavailable cash), request-builder breakdown assertions, and 1 new
  store test (split via `consolidatedWithReal` with family totals
  unchanged). The paper-portfolio snapshot round-trip adds 9 tests in
  `packages/backtesting/tests/paper-portfolio-snapshot.test.ts`
  (round-trip incl. a CORP-008 dividend report, digest stability and
  key-order independence, one-paise cash tamper, non-canonical
  rejection, oversized/non-string/invalid inputs, unknown-field /
  format / version rejection, invalid-report rejection,
  export-surface pin). Full suite 149 files / 1680 tests passed
  locally (baseline 148 / 1656; +1 file, +24 tests). Backtesting
  typecheck, per-package typecheck and ESLint clean on changed files;
  added lines Prettier-clean (the dashboard files carry pre-existing
  Prettier drift at base). No existing test weakened.
