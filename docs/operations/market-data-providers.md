# Licensed market-data providers — capability matrix and eligibility

Reviewed 2026-12-01 (Mission 7, Agent 3). This is the operator-facing
record of which market-data sources PFO OS may use, what each one is
licensed for, and how a dataset's permitted use is enforced in code.
It replaces nothing in the NSE provider review
(`docs/architecture/IPM-06-PROVIDER-REVIEW-NSE-BHAVCOPY.md`); it
extends it with the provider-neutral platform and the eligibility
model.

## The rule, in one paragraph

A dataset may be used only for the uses its licence permits, and the
permission is recorded explicitly on the dataset — never inferred from
where the data came from. Display permission never grants simulation
eligibility. When the licence is unclear, the dataset is unusable
until a human records a licence review. The run validator enforces
this; no dashboard route, CLI or scheduled job can bypass it.

## Eligibility states

Defined in `packages/market-data/src/eligibility.ts`
(`DatasetEligibility`):

| State                      | Permitted uses                 | Meaning                                                                                       |
| -------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------- |
| `licensed_for_display`     | display                        | The licence permits showing the data. Nothing else.                                           |
| `licensed_for_analysis`    | display, analysis              | Permits analysis (screening, research, performance) as well as display. Still not simulation. |
| `licensed_for_backtesting` | display, analysis, backtesting | Permits simulation use — the only state a run accepts.                                        |
| `permission_required`      | none                           | A licence exists but this use needs a further permission (or the terms are silent on it).     |
| `restricted`               | none                           | The licence expressly forbids the relevant use (e.g. NSE bhavcopy for simulation).            |
| `unknown`                  | none                           | No licence information recorded.                                                              |

`isEligibleForUse(eligibility, use)` is fail-closed: any value it
does not recognise returns `false` for every use.

### Legacy mapping

Datasets created before Mission 7 carry only `licenseStatus`
(`reviewed` / `unreviewed` / `restricted`). `resolveDatasetEligibility`
maps them, and only this mapping is ever applied:

- `restricted` → `restricted`
- `unreviewed` → `unknown`
- `reviewed` → `licensed_for_backtesting`

The `reviewed` mapping is safe because that status was always a
human review specifically for backtest execution, recorded with
`licenseReviewedAt`. An explicit `eligibility` value, when present,
is always authoritative over the legacy status — including the
direction that matters most: a dataset with `licenseStatus:
'reviewed'` but explicit `eligibility: 'licensed_for_display'` is
display-only and the run validator refuses it.

### Raising eligibility

The only way to raise a dataset's eligibility is
`applyLicenceReview(source, { eligibility, reviewedAt })` — a human
recording a review, with a canonical timestamp. It refuses an
unsupported eligibility or a non-canonical timestamp, never mutates
its input, and sets `licenseStatus: 'reviewed'` together with
`licenseReviewedAt`. There is no code path that upgrades eligibility
automatically, and the provider-bars bridge records the eligibility
its caller supplies verbatim.

### Enforcement points

- `validateBacktestDataset()` rejects an unsupported eligibility
  value on any dataset.
- `validateBacktestRunConfiguration()` (the run path) requires BOTH
  `licenseStatus === 'reviewed'` AND effective eligibility
  `licensed_for_backtesting`.
- `runDatasetQualityGate()` records the same refusal as a
  `dataset-validation` error finding.
- The provider-bars bridge supplies fixed sources:
  `nseBhavcopyDatasetSource()` always records `restricted` /
  `restricted`; `alphaVantageDatasetSource()` always records
  `unreviewed` / `permission_required`.

## Platform

`@pfo/market-data` is provider-neutral:

- `MarketDataProvider` — one interface for instrument identity,
  quotes, historical bars, fundamentals and corporate actions, with
  a descriptor carrying the provider's documentation URL, terms URL,
  licence name and attribution. A provider declares exactly the
  capabilities it implements; `validateMarketDataProvider()` refuses
  anything else.
- `createMarketDataProviderRegistry()` — explicit registration, no
  default provider, no silent fallback.
- `createMarketDataService(registry, { defaultProviderId })` — the
  switching point. Portfolio and analytics code call the service,
  never a provider directly; `useProvider(id)` returns a new service
  bound to that provider and refuses an unknown id. A missing
  capability throws `unsupported`; the service never falls back to
  another provider for it. `searchInstruments()` fans out to every
  registered provider with instrument identity and reports per-
  provider failures instead of dropping them silently.
- `getHistoricalBarsWithChecks()` — fetches bars, then runs
  `checkProviderBars()` (invalid OHLC, invalid window, invalid
  volume, duplicate session, unsorted bars, bar outside the
  requested range — reported, never repaired) and, when the caller
  supplies an expected session schedule,
  `assessProviderBarsFreshness()` (gaps / missing sessions — never
  filled).
- Every result carries `MarketDataSourceMetadata`: provider id/name/
  version, licence name, terms URL, attribution, `retrievedAt`,
  market time zone, delay, freshness, coverage and point-in-time
  status with its limitation text. Provenance is part of the result,
  not an afterthought.

## Providers

### Integrated

| Provider                                     | Scope                       | Capabilities                                                                                                                                              | Dataset eligibility             | Status                                                                                                                                                                                  |
| -------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NSE bhavcopy (`createNseBhavcopyProvider`)   | NSE EQ, INR, 1d, unadjusted | identity, quotes, historical bars                                                                                                                         | `restricted`                    | Integrated and tested in Mission 6; **not activated for simulation** (D-M6-MD-1). No scheduled polling, no automatic workflow.                                                          |
| Alpha Vantage (`createAlphaVantageProvider`) | BSE equities, INR, 1d       | identity, quotes, historical bars (unadjusted + total-return-adjusted), corporate actions derived from the adjusted series (cash dividends, stock splits) | `permission_required` (default) | Implemented against the provider's documentation and verified response shapes; **not activated** — no API key exists, none is bundled, and construction requires an owner-supplied key. |

Alpha Vantage details (documentation and Terms of Service read
2026-12-01; response shapes verified against the provider's public
demo endpoints the same day):

- Endpoints used: `SYMBOL_SEARCH`, `GLOBAL_QUOTE`,
  `TIME_SERIES_DAILY`, `TIME_SERIES_DAILY_ADJUSTED`. No
  fundamentals endpoint is used; the adapter declares no
  fundamentals capability.
- The documentation's India example is `RELIANCE.BSE`; no NSE
  symbol mapping is confirmed in the reviewed documentation, so NSE
  instruments are refused with `unsupported` rather than guessed.
  A split-adjusted request is refused for the same reason: the
  adjusted endpoint adjusts for splits and dividends together, so
  no split-only basis exists.
- BSE session 09:15–15:30 Asia/Kolkata (03:45–10:00 UTC). A bar is
  treated as knowable at or before 00:00 Asia/Kolkata the next
  calendar day; the provider supplies no publication timestamp, and
  the limitation is stated on every result.
- Rate limits surface as HTTP 200 JSON: a `Note` about the daily
  limit maps to `rate-limited`; `Error Message` containing an
  invalid API key maps to `unauthorized`; other `Error Message`
  values map to `invalid-request`; `Information` (premium-only
  endpoint) maps to `forbidden`.
- Free tier: 25 requests/day (about 5/minute in practice); premium
  from $49.99/month (provider's pricing page, read 2026-12-01).
- Licence: personal, non-commercial use. "Commercial use" in the
  Terms expressly includes use as or on behalf of a corporation,
  firm, partnership or trust, or providing the information to
  anyone other than the user. Simulation is never mentioned. That
  is why the default eligibility is `permission_required` and why
  D-M7-MD-2 (below) is an owner decision, not an engineering
  assumption.

### Researched, not integrated

Prices and terms below are as read on 2026-12-01 from the sources
named; anything not confirmed in the reviewed material is marked
unknown. No vendor was contacted and no paid plan was bought.

| Vendor                                                | Coverage                                                                                                                         | Historical depth                     | Corporate actions         | API                                              | Cost (as read)                                                                                                                                                                                | Permitted use / simulation                                                                                                                                                                                                                                                                 | Verdict                                                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Twelve Data                                           | 20+ markets; NSE/BSE availability is plan-dependent (a Jan 2026 field report says Indian stocks need the Grow plan)              | EOD global equities on Grow          | Fundamentals on Grow      | REST + WebSocket                                 | Free Basic 800 credits/day (internal non-display only); Grow $79/mo (individual pricing page); Venture $499/mo external display; Enterprise $1,099/mo redistribution (reported, not verified) | Free tier prohibits commercial use; no statement on simulation found                                                                                                                                                                                                                       | Candidate if the owner confirms NSE coverage on a paid plan and the simulation question in writing.                         |
| EODHD (EOD Historical Data)                           | 60+ exchanges incl. NSE/BSE (XNSE/XBOM)                                                                                          | 30+ years on paid plans; 1 year free | Fundamentals add-on       | REST                                             | Free 20 calls/day; EOD $19.99/mo (100,000 calls/day); Fundamentals $59.99/mo; All-in-one $99.99/mo (pricing read 2026-10-28)                                                                  | Non-professional personal use may store, manipulate and analyse for private non-commercial purposes; no sharing, display or redistribution; data "not provided by exchanges but by market makers... indicative and not appropriate for trading purposes"; no statement on simulation found | Candidate for analysis only; simulation use unknown — needs written confirmation.                                           |
| TrueData                                              | Authorised NSE/BSE/MCX vendor; NSE EQ                                                                                            | EOD + intraday (plan-dependent)      | Unknown (not established) | REST/WebSocket after application and approval    | Velocity Lite NSE EQ ₹1,439.83/mo; Standard ₹1,949/mo; Optima ₹2,288/mo; Ultima ₹2,795.83/mo (official pricing page)                                                                          | Personal/proprietary use only; redistribution/resale/public sharing need prior written permission; **"TrueData does not provide market data for any kind of Gaming / Virtual trading / Simulation usage, as per NSE & SEBI guidelines."**                                                  | Licensed for analysis, **never for backtesting**. The clearest evidence in this matrix.                                     |
| Zerodha Kite Connect                                  | NSE/BSE/MCX via a Zerodha account                                                                                                | Historical candles (Connect plan)    | Unknown (not established) | REST + WebSocket                                 | Personal plan free (no market data); Connect ₹500/mo per API key adds live data + historical candles (official support pages)                                                                 | "Displaying or redistributing Kite Connect API data on external platforms violates exchange data vending policies." No statement on simulation found                                                                                                                                       | Requires a Zerodha account + key; simulation use unknown.                                                                   |
| Global Datafeeds                                      | Authorised NSE/MCX vendor since 2010; NSE/BSE cash, indices, F&O, currency                                                       | Unknown (not established)            | Unknown                   | WebSocket, REST, .NET, COM, FIX                  | On request                                                                                                                                                                                    | Individual plans are personal use; commercial use requires exchange agreements; simulation use unknown                                                                                                                                                                                     | Candidate for a licensed feed; needs pricing and a written simulation position.                                             |
| NSE Data & Analytics (official)                       | NSE data products (real-time levels 1–3, tick-by-tick, 1- and 5-minute snapshots, 15-minute delayed, historical, corporate data) | Product-dependent                    | Corporate data products   | No self-serve REST API                           | Published tariff PDF (NSE Data & Analytics Ltd, formerly DotEx)                                                                                                                               | Simulation use would be under the licence agreement                                                                                                                                                                                                                                        | **The authoritative resolution path for D-M6-MD-1.** `permission_required` until the owner obtains it.                      |
| BSE Self Data Feed                                    | BSE equity, derivatives, indices, corporate data, EOD, history                                                                   | Product-dependent                    | Corporate data products   | API / leased line / files                        | Registration, KYC, plan selection and agreement required                                                                                                                                      | Under agreement                                                                                                                                                                                                                                                                            | `permission_required`; authoritative BSE path.                                                                              |
| Tiingo                                                | US-focused; India coverage reported as XBOM (BSE) only — unconfirmed/limited                                                     | Unknown                              | Unknown                   | REST                                             | Free 50 req/hour, 1,000/day, 500 symbols/mo (internal use only); Power $30/mo; Commercial $50+/mo                                                                                             | Personal use only, no display or sharing                                                                                                                                                                                                                                                   | Not a fit for Indian equities as reviewed.                                                                                  |
| Marketstack                                           | Global EOD; India coverage unknown                                                                                               | 1 year free                          | Unknown                   | REST                                             | Free 100 req/month; paid from $9.99/mo                                                                                                                                                        | Non-commercial (free)                                                                                                                                                                                                                                                                      | India coverage unconfirmed — not a fit on current evidence.                                                                 |
| Stooq                                                 | Bulk daily/hourly/5-minute files                                                                                                 | Long history as files                | Unknown                   | CSV download                                     | Free for personal use                                                                                                                                                                         | Personal use                                                                                                                                                                                                                                                                               | CSV downloads have been behind a JavaScript proof-of-work browser check since 2026 — not usable programmatically. Rejected. |
| Upstox                                                | Broker API; V3 historical candles (minute/hourly from Jan 2022; daily/weekly/monthly start unknown)                              | Unknown                              | Unknown                   | REST                                             | Not established                                                                                                                                                                               | Requires an Upstox account + key                                                                                                                                                                                                                                                           | Not established — needs an account and a terms review.                                                                      |
| Nexcorio DataFeed (secondary source)                  | Reported NSE/BSE                                                                                                                 | 90 days tick, 10 years adjusted EOD  | Unknown                   | REST (sandbox keys with representative payloads) | Indicative ₹6,500/mo Developer, ₹24,000/mo Professional, ₹1,20,000/mo Institutional                                                                                                           | Exchange licensing applies to redistribution                                                                                                                                                                                                                                               | Indicative only — treat as unverified.                                                                                      |
| Tapetide / IndianAPI.in / Drishti (secondary sources) | ~8,000 NSE/BSE stocks (Tapetide); company events/filings only (Drishti, no prices)                                               | EOD + minute bars (Tapetide)         | Unknown                   | REST                                             | Tapetide Pro+ ₹1,499/mo or ₹10,788/year personal use; IndianAPI.in 500 req/mo free, ₹399/mo for 5,000; Drishti Starter ₹2,000/mo                                                              | Personal use (Tapetide)                                                                                                                                                                                                                                                                    | Secondary sources only — unverified.                                                                                        |
| yfinance / Yahoo Finance                              | Unofficial scraper                                                                                                               | Long                                 | Unknown                   | Unofficial                                       | Free                                                                                                                                                                                          | README: research and educational purposes only                                                                                                                                                                                                                                             | Not a licensed source. Rejected.                                                                                            |

Sources consulted 2026-12-01: Alpha Vantage documentation and
Terms of Service (read directly, demo endpoints fetched live);
Twelve Data terms and pricing; EODHD terms and pricing; TrueData
official pricing and API terms; Zerodha Kite Connect support pages;
Global Datafeeds product pages; NSE Data & Analytics and BSE Self
Data Feed product pages; Tiingo, Marketstack, Stooq, Upstox, Nexcorio,
Tapetide, IndianAPI.in and Drishti pages or secondary reports as
noted in the table. Vendor prices and terms change; re-check before
any purchase.

## Activation procedure

1. The owner picks a provider (D-M7-MD-1) and confirms the permitted
   use in writing — a licence, a permission letter, or a vendor
   statement that names the use (display / analysis / backtesting).
2. A licence review is recorded with `applyLicenceReview`, naming
   the eligibility the permission supports and the review timestamp.
3. The provider is registered in the service (never as a default
   that silently replaces another provider), and the dataset bridge
   is given the recorded source — `nseBhavcopyDatasetSource()` /
   `alphaVantageDatasetSource()` for the two fixed sources, or a
   caller-supplied source carrying the reviewed eligibility for a
   new provider.
4. No scheduled polling and no automatic workflow is wired without
   a separate owner decision. A provider is invoked explicitly by a
   host that owns the credential.
5. API keys and credentials are supplied by the owner at runtime.
   They are never committed, never bundled, never logged, and never
   stored in repository files.

## Open owner decisions

- **D-M7-MD-1 — which licensed provider to activate.** No licensed
  provider is activated in this increment: Alpha Vantage is
  implemented but has no key and no recorded permission; NSE
  bhavcopy remains `restricted`; every other vendor in the matrix
  is research only. The owner picks a provider and a permitted use
  (see the activation procedure above). Recommendation: resolve
  D-M6-MD-1 first — the authoritative NSE path (NSE Data &
  Analytics licence) or a licensed vendor whose terms name
  simulation — before spending on any other feed.
- **D-M7-MD-2 — Alpha Vantage personal-use fit for a family office.**
  The Terms grant personal, non-commercial use and treat use on
  behalf of a trust as commercial. A family office may fall under
  that clause, and simulation is never mentioned. Until the owner
  confirms the use fits (or obtains a commercial agreement), Alpha
  Vantage datasets stay `permission_required` and are refused by
  the run validator.
- **D-M6-MD-1 (carried forward, blocking for simulation use).** NSE
  permission or a licensed vendor for simulation datasets. The
  bhavcopy provider stays `restricted`.
- **D-M6-MD-2 (carried forward).** BSE and intraday scope: the
  platform is built for 1d only in this increment; BSE equities
  are supported by the Alpha Vantage adapter only, and intraday
  remains out of scope.
