# Portfolio management (operator note)

Mission 7 portfolio management turns the Mission 6 family-wealth domain
into a complete investment-management view of the household: who owns
what, where it sits, what it cost, what it is worth, and what it earned.
Nothing here executes trades, moves money, or mutates household records.
Every figure is traceable to a supplied record and a valuation timestamp.

## Pieces

- **Taxonomy** — `packages/models/src/family-wealth/InvestmentTaxonomy.ts`.
  Canonical asset classes (`listed-equity`, `equity-mutual-fund`,
  `debt-mutual-fund`, `hybrid-mutual-fund`, `equity-etf`, `debt-etf`,
  `gold-etf`, `bond`, `fixed-deposit`, `ppf`, `nps`, `epf`, `real-estate`,
  `gold`, `silver`, `cryptocurrency`, `cash`, `other`) and investment
  categories (`equity`, `debt`, `hybrid`, `gold-and-precious-metals`,
  `real-estate`, `cash`, `other`), with a total mapping from class to
  category. A mutual fund or ETF never gets a class from its type alone:
  the caller must state `equity-mutual-fund`, `debt-mutual-fund`,
  `hybrid-mutual-fund`, `equity-etf`, `debt-etf` or `gold-etf`
  explicitly; a stated class that disagrees with the type is refused.
  Legacy free-text classes from earlier fixtures (`equity`,
  `real-estate`, `ppf`, `nps`, `fixed-deposit`, `cash`, `other`) are
  normalised by `normalizeManualAssetClass`; `mutual-fund` and `etf`
  are rejected with a message naming the specific classes to use.
  This taxonomy classifies holdings for allocation. It does not replace
  the look-through exposure classification in
  `apps/dashboard/investment-exposure.js`, which stays the system of
  record for exposure groups.

- **Corporate actions** — `analyzeInvestmentLedger` in
  `packages/analytics/src/InvestmentLedgerAnalysis.ts` accepts an
  optional `corporateActions` list (`split` | `bonus`, ratio = new or
  bonus quantity per 1 held). A split scales open lots (quantity ×
  ratio, unit cost ÷ ratio, cost basis preserved); a bonus adds
  zero-cost sub-lots split pro-rata across the lots open at the
  action date (owner-confirmed zero-cost rule, ruling 2A,
  2026-12-19: total cost basis unchanged, average cost falls; in tax
  lots each sub-lot inherits its source lot's acquisition date under
  ruling 3A, a labelled accounting assumption pending tax-rule
  confirmation with ruling 4C deferred — see
  `docs/mission10/bonus-lot-date-inheritance.md`; a fractional
  entitlement or fractional per-lot pro-rata allocation is refused,
  never rounded or reallocated). Sub-paise amounts are
  likewise refused, never rounded or absorbed (ruling 5B). Actions are merged into the event timeline by
  (date, recordedAt, transactions-before-actions, input order), skipped
  after the as-of date, and are no-ops on exited positions. Unknown
  instruments and non-positive ratios throw.

- **Portfolio snapshot** — `buildPortfolioSnapshot` /
  `validatePortfolioSnapshot` in
  `packages/analytics/src/PortfolioSnapshot.ts`. One call joins the
  family registry (members, institutions, accounts), ledger positions,
  manual holdings, per-account cash, liabilities, transactions,
  account cash flows and dated prior net-worth points into a single
  validated snapshot: consolidated, account-wise and member-wise
  portfolio; asset-class allocation (from `analyzeFamilyWealth`);
  investment-category and institution-wise allocation (verified and
  including-estimates views); ownership-adjusted wealth (actual vs
  beneficial split, never double-counted); cost basis, realised and
  unrealised gains, dividend/interest history (monthly UTC `YYYY-MM`
  rows), concentration (from `analyzeFamilyWealth`), chronological
  transaction history, and verified net-worth performance history from
  supplied prior points (nothing is interpolated). All money is integer
  minor units (paise for INR); non-integer amounts throw. Any
  contributing holding that is unvalued, or cash that is unavailable,
  suppresses the value-dependent figures (net worth, allocations,
  performance history) with a recorded reason — transaction facts still
  sum. Duplicate positions, duplicate manual holdings, and unknown
  account/instrument/member/institution references throw.

- **Snapshot report** — `packages/reports/src/PortfolioSnapshotReport.ts`.
  `createPortfolioSnapshotReport` /
  `renderPortfolioSnapshotReportHtml` /
  `validatePortfolioSnapshotReport` render the snapshot as a
  self-contained, script-free HTML page (verified and including-estimates
  sections kept separate and labelled). The validator re-checks the
  snapshot before anything renders, so a tampered total is refused.

- **Persistence** — workspace schema v16 (v15 in Mission 8; v16 adds the five Mission 9 collections). The family registry
  (members, institutions, accounts, manual holdings, liabilities) is
  stored in the same workspace snapshot as every other collection —
  there is no second store. `apps/dashboard/family-registry.js`
  validates the five collections (unique ids, known references, INR,
  integer paise ≥ 0, ownership/valuation basis literals); the asset
  class is validated structurally there and by the taxonomy at analysis
  time. `apps/dashboard/backup.js` accepts schema v15 and v16, requires the
  five collections for v14, v15 and v16, and defaults them to empty for v13 and
  earlier (an older backup never invents a registry). The dashboard
  keeps the registry in localStorage under
  `pfo-os.family-registry.v1` (validated on read; an unreadable stored
  registry blocks export/save rather than being repaired), and exports
  and SQLite saves now emit schema v16. `scripts/dashboard/workspace-database.mjs`
  migrates v14 → v15 transactionally, writing a protected
  `.pre-v15-*.json` recovery artifact first, and v15 → v16 the same way
  (`.pre-v16-*.json` artifact); the ledger and Mission 9 collections start empty
  and no data is inferred. The v13 → v14 migration (family registry,
  `.pre-v14-*.json` artifact) is retained for older databases. Backup bundles v1–v3 remain
  restorable. The online-backup status now counts collections from the
  returned `collectionCounts` (33 at v16) instead of a hardcoded 20.

## What is not here yet

- No dashboard view renders the snapshot or its report yet — the
  family-wealth view still shows ledger counts and paper portfolios.
  Wiring the snapshot into a view is dashboard/UX work.
- No UI writes to the family registry; it is populated by importing a
  v14 backup (or, for now, by the owning integration).
- Family XIRR, drawdown and time-weighted return remain unavailable
  (per-account XIRR only, where the caller supplies dated cash flows),
  as in Mission 6.
- NSE lot/tick values, fractional-share permission and short-sale
  borrow/margin rules remain open owner decisions; the order policy
  from Mission 6 is unchanged.
