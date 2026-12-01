# Family Wealth — Investment Portfolio Management (Mission 6, Workflow C)

Status: Implemented (Mission 6, portfolio agent, local only — coordinator to integrate).
Scope: end-to-end family investment-management workflow over the existing
paper portfolio, consolidated holdings and cash ledger. No broker, no live
trading, no market-data fetch, no household-ledger mutation.

## What was built

| Piece                                                                                                     | Location                                                                                                                            |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Registry domain: members, institutions, accounts, manually valued assets, ownership/valuation basis       | `packages/models/src/family-wealth/` (`FamilyMember`, `FamilyInstitution`, `FamilyAccount`, `ManualAssetHolding`, `OwnershipBasis`) |
| Real-account order validation: lot/tick/fractional/shorts, fail-closed                                    | `packages/models/src/family-wealth/AccountOrderPolicy.ts`                                                                           |
| Storage seam: canonical record + in-memory store                                                          | `packages/models/src/family-wealth/FamilyWealthStore.ts`                                                                            |
| Family-wealth analysis: members, family, allocation, concentration, performance, income, change over time | `packages/analytics/src/FamilyWealthAnalysis.ts`                                                                                    |
| Family-wealth report: validated data model + script-free HTML                                             | `packages/reports/src/FamilyWealthReport.ts`                                                                                        |

All of it is library-only: no dashboard route, no server endpoint, no file
write, no persistence beyond the in-memory store adapter. The dashboard agent
owns surfacing the report.

## Ownership and valuation: two axes, never merged

Every holding that carries a value states both axes. There is no default;
a caller that does not state a basis has not stated a fact, and the
analysis refuses the input.

- **Ownership basis** — `'actual'` (the member holds legal title) versus
  `'beneficial'` (the member is the beneficial owner while legal title
  sits elsewhere, for example a minor child's account operated by a
  guardian). A beneficial holding is real ownership, but it is never
  reported as if the member held legal title: the family result carries
  `ownershipSplit.actual` and `ownershipSplit.beneficial` as separate
  subtotals, and the report renders them in separate rows.
- **Valuation basis** — `'verified'` (the value is evidenced: a
  broker/AMC/bank statement, a ledger valuation observation, a provider
  price as of the stated date) versus `'manual-estimate'` (a person typed
  the value in by hand with no statement behind it). Verified totals
  exclude estimates entirely. A separate "including estimates" total adds
  them and is labelled as including estimates in every view that carries
  it. An estimate is never presented as a verified holding.

`ManualAssetHolding` is the home of PPF, NPS, fixed deposits, real estate,
cash held outside an account, and any other manually valued asset. Its
value is exactly what the household recorded, as of exactly the date
recorded, from exactly the source recorded (`valuationSource` names the
evidence, for example `'SBI PPF passbook 2026-11-15'` or `'Owner
estimate, November 2026'`). Its `assetClass` is caller-supplied
(`'ppf'`, `'nps'`, `'real-estate'`, `'fixed-deposit'`, `'cash'`,
`'other'`); no class is ever inferred from the description.

## Analysis rules

`analyzeFamilyWealth()` takes already-computed per-holding figures as
plain data (one currency per analysis; no FX conversion) and adds no
financial formula beyond addition, the net-gain identity and descriptive
ratios.

- **Fail-closed suppression.** A value-dependent figure (holdings value,
  unrealised P&L, net gain, total value, net worth, allocation,
  concentration) is suppressed — null with a reason — for a member when
  any of that member's accounts is incomplete (an open holding without an
  eligible valuation, or cash that is unavailable or not supplied), and
  for the family when any member is incomplete. No partial total is ever
  substituted. An account with no cash entry has unavailable cash: cash
  must be supplied explicitly, even when it is zero.
- **Transaction facts are not valuation-dependent.** Cost basis, realised
  P&L, dividends, interest, fees and taxes are summed over all holdings
  regardless of basis, because they do not depend on a current valuation.
  Unrealised P&L, net gain and total return on open cost are reported in
  a verified view and an including-estimates view, each suppressed when
  its inputs are incomplete. Net gain is realised + unrealised +
  dividends + interest − fees − taxes, in both views.
- **Allocation** uses only caller-supplied classes (a holding with no
  class falls in `unclassified`; cash is its own class). It is computed
  over verified holdings + verified manual assets + cash, with a second
  including-estimates view. **Sector concentration** uses only
  caller-supplied sectors; a holding with no sector is excluded and its
  value is reported as `valueWithoutSectorMinorUnits`. **Instrument
  concentration** groups verified holdings by instrument (top 5 by value,
  HHI and effective count over all instruments). Concentration reuses
  `analyzeDiversification` from the same package.
- **Performance.** Per-account XIRR is computed where the caller supplies
  that account's dated cash-flow series (via the existing
  `analyzeInvestmentPerformance`); otherwise it is null with a reason.
  Family XIRR is never computed: it would require one combined dated
  investor cash-flow series across accounts, which the inputs do not
  carry. Family drawdown and time-weighted return are not computed
  either; total return on open cost (net gain divided by open cost
  basis) is reported instead and is labelled a descriptive ratio, not a
  time-weighted return.
- **Change over time** is a two-point comparison against an optional
  prior snapshot (prior as-of date and prior verified net worth), not a
  time series.
- **Income** (dividends + interest) is summed from the holdings' income
  fields at family, member and account level. Paper-portfolio dividend
  credits (CORP-008) reach this analysis through the holding inputs the
  caller supplies; the analysis itself reads no paper portfolio and no
  ledger.

The report validator (`validateFamilyWealthReport`, run by both
`createFamilyWealthReport` and `renderFamilyWealthReportHtml`) re-checks
the arithmetic fail-closed before anything renders: net-worth identities
per member and for the family, ownership-split reconciliation, allocation
weight sums, sector/instrument share reconciliation, the net-gain and
return-on-cost identities, the income total, the change-since-prior
reconciliation, and metric value/reason pairing everywhere. A family XIRR
value is refused outright.

## Order validation for real accounts

`validateFamilyAccountOrder()` validates a proposed order against
caller-supplied per-instrument rules. It places no order, moves no cash
and changes no holding. Malformed input throws `RangeError`; a business
rejection is returned as `{ accepted: false, reasons }`.

- **Lot/tick rules** exist only when the caller supplies an explicit
  per-instrument rule, and a rule carries an `effectiveFrom` date and a
  `source` naming where the value was verified. A rule whose effective
  date is after the order date does not apply, and the result says so.
  Off-lot / off-tick handling follows the rule's policy
  (`reject-order`, `round-down-to-lot`, `round-to-nearest-tick`).
- **Fractional shares** are rejected unless two explicit capabilities
  agree: the account's `fractionalSharesAllowed` flag must be true AND a
  per-instrument capability with `enabled: true` must be supplied.
  Quantities are bounded by `maxDecimalPlaces` (1–6) and a fill value
  that is not representable in whole paise is rejected, never rounded
  silently.
- **Short positions** are rejected, always. A sell larger than the
  settled holding is rejected in full; there is no partial fill and no
  borrow.

Open decisions, not invented here: actual NSE lot sizes and tick sizes
per instrument with effective dates and sources, whether fractional
shares are permitted for a given instrument, and short-sale
borrow/margin rules. Until the owner supplies evidenced values, lot/tick
rules apply only where the caller configures them, fractional shares
stay rejected unless explicitly enabled as a labelled capability, and
short positions stay rejected.

## Storage seam (dependency: Database agent)

No durable store for family wealth exists yet. `FamilyWealthStore.ts`
defines the interface the durable store must implement (`save`, `load`,
`listIds`, `verify`), the canonical serializable record
(`FamilyWealthRecord`, format `pfo-family-wealth-record-v1`, 10 MiB
limit, strict fail-closed parse: unknown fields rejected, duplicate ids
rejected, every reference checked), and an in-memory adapter
(`createInMemoryFamilyWealthStore`) so the registry, analysis and report
can be built and tested end to end today. The in-memory store keeps
records only for the life of the process and must never be mistaken for
durable storage. The store is append-only in spirit: no update, delete,
prune or expire API; saving a different record under an existing id is
refused, saving the identical record is idempotent. `verify`
re-serializes the stored canonical JSON and compares it with the stored
text; it is a consistency check, not a cryptographic digest — the durable
store should add a content digest (SHA-256 over the canonical record,
following the versioned-store pattern in
`packages/backtesting/src/versioned-universe-calendar-storage.ts`) when
it lands. The Database agent owns that binding; this module is the seam
it plugs into.

## Workflow C coverage

- Individual + consolidated net worth: per-member and family rows, verified
  and including-estimates, with ownership split.
- Accounts: per-account holdings value, cash, cost basis, realised and
  unrealised P&L, income, fees, taxes, per-account XIRR where cash flows
  are supplied.
- Allocation: asset-class allocation in both views; sector and instrument
  concentration with HHI.
- Cash / liabilities: per-account cash (explicit, never assumed),
  per-member liabilities split by verified/estimated.
- Performance: realised/unrealised gains, net gain, total return on open
  cost, income; family XIRR explicitly unavailable with its reason.
- Income / dividends: dividends and interest at family, member and
  account level.
- Changes over time: two-point comparison against a prior snapshot.
- Ownership / valuation rules: actual vs beneficial, verified vs manual
  estimate, carried through every figure and every report section.

## What this does not do

- No dashboard route or server endpoint (dashboard agent owns surfacing).
- No holdings or transactions are read from the real ledger or the paper
  portfolio inside this module: the caller supplies validated holding
  inputs. Wiring `analyzeInvestmentLedger` positions and the consolidated
  holdings adapters into `FamilyWealthHoldingInput` is a thin adapter for
  the coordinator/integration step; it is not built here.
- No lot/tick values, no fractional-share permission and no short-sale
  rules are evidenced or hardcoded; see "Order validation" above.
- No durable persistence (see "Storage seam").
- No FX conversion, no tax calculation, no forecast, no recommendation.
- No family XIRR, drawdown or time-weighted return (see "Analysis
  rules").
