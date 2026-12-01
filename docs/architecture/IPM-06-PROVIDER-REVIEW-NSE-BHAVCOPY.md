# IPM-06 provider review — NSE bhavcopy (Mission 6, market data)

- Status: Reviewed 2026-11-30. Integration code is implemented and tested; **activation for simulation use is gated on owner decision D-M6-MD-1 below.**
- ADR: `docs/architecture/ADR-INVESTMENT-MARKET-DATA-BOUNDARY.md` (its "required gates before any provider implementation" are answered here, gate by gate).
- Implementation: `packages/market-data/src/nse-bhavcopy.ts` (provider), `packages/market-data/src/transport.ts` (injected HTTP transport), `packages/market-data/src/registry.ts` (explicit registry, no default), `packages/backtesting/src/provider-bars-dataset.ts` (bars → dataset bridge), `packages/backtesting/src/nse-instrument-master.ts` (securities list → instrument master).
- Verified live 2026-11-30: the 26- and 27-Nov-2026 bhavcopy files and the securities list all serve real rows (RELIANCE EQ close 1382.60 on 27-Nov-2026, 1396.20 on 26-Nov-2026; INFY 1151.30 / 1183.00; TCS 2572.50). Test fixtures are excerpts of those files.

## Provider selected

**National Stock Exchange of India — daily bhavcopy (`sec_bhavdata_full_DDMMYYYY.csv`) and securities list (`EQUITY_L.csv`), both on the public NSE archive host `nsearchives.nseindia.com`.** No login, no API key, no cost, plain CSV (no ZIP handling, no new dependency).

## The seven ADR gates

1. **Official API documentation and version for each capability.**
   There is no versioned REST API: the "API" is two public files with stable, long-lived URL patterns and fixed column sets, both verified live on 2026-11-30.
    - Historical bars / quotes: `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_DDMMYYYY.csv` — columns `SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER`. One file per trading session; a 404 means no file for that date (weekend, holiday, or not yet published). The provider parses strictly and refuses any header/row format drift rather than guessing.
    - Instrument identity: `https://archives.nseindia.com/content/equities/EQUITY_L.csv` — columns `SYMBOL, NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE`.
    - Capabilities implemented: instrument identity, end-of-day quotes, historical daily bars (1d). Fundamentals and corporate actions are **not** implemented — neither file carries them — and the provider declares exactly the three capabilities it has.
    - Format note: NSE changed its bhavcopy distribution on 2024-07-08 (legacy `cmDDMONYYYYbhav.csv.zip` → UDiFF `BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip`). The `sec_bhavdata_full` CSV used here is the plain-CSV file that has served continuously across that change; the provider refuses ZIP files rather than adding an archive dependency.
2. **Authentication flow, scopes, credential storage and revocation.** None. No credentials exist for these public files; none are stored, and none are placed in any bundle, log or backup.
3. **Provider terms, data license, exchange entitlements, attribution, redistribution and retention restrictions.**
   NSE Terms of Use (updated 29/10/2025, as transcribed 2026-11-10) and the NSE Copyright Policy (updated 21/10/2025) state:
    - Systematic or automated data collection (scraping, data mining, extraction, harvesting) is **prohibited**.
    - Content/data shall not be copied, reproduced, stored, distributed or transmitted in any form **without prior written permission of NSE**.
    - Data shall not be used for **gaming, virtual trading or simulation activities under any circumstances whatsoever**; NSE circular NSE/COMP/56426 (2023) repeats that exchange data is for legitimate trading purposes only, not gaming/virtual trading.
    - The copyright policy permits viewing, printing and downloading for **personal, non-commercial or educational purposes** with full acknowledgement that the content originated from NSE's website.
    - Governing law is India; courts in Mumbai have exclusive jurisdiction.
      Consequences recorded in the code and the provider descriptor: the provider performs **no scheduled polling and is wired to no automatic workflow**; a host invokes it explicitly. The dataset bridge records `licenseStatus: 'restricted'` (never `reviewed`) for NSE-sourced datasets, which the run validator already refuses for runs. **Using bhavcopy data in the backtester is a simulation use, and is therefore an owner decision (D-M6-MD-1), not a routine engineering step.**
4. **Supported instruments, identifiers, exchanges, currencies, market timezone and session conventions.**
   NSE cash-market equities, SERIES=EQ only, INR only. Identifier is the NSE symbol (with ISIN from the securities list for identity resolution). Other series (BE, BZ, SM, GS, …) are out of scope and never relabelled as EQ. Market timezone Asia/Kolkata; regular session 09:15–15:30 IST (03:45–10:00 UTC; no daylight saving). BSE and intraday are out of scope — see below.
5. **Quote delay, historical coverage, bar intervals, adjustment methodology, fundamentals definitions and corporate-action semantics.**
   Delay is end-of-day: a quote is the latest session's close, session `closed`, freshness `fresh` only when that session is today (IST), else `stale`. Historical coverage is one file per trading session; a range that includes weekends/holidays returns `partial` coverage naming the dates without a file — no session is synthesised. Only interval `1d` is supported. Prices are **unadjusted** as-traded prices (no split/bonus adjustment is applied by the file); the adjustment basis is recorded as `unadjusted` on every bar. Fundamentals: none supplied. Corporate actions: none supplied — the existing CORP-005 validation continues to work only on caller-supplied evidence, and absent evidence cannot be detected.
6. **Point-in-time / revision guarantees; corrections, delisted securities, survivorship.**
   NSE publishes the day's bhavcopy on the evening of the session and supplies no publication timestamp. Documented rule (stated on every result): a bar for session D is treated as knowable at or before 00:00 Asia/Kolkata on D+1 (18:30 UTC on D); the point-in-time guarantee is true only when the requested cutoff is at or after that bound for every bar returned. The dataset bridge applies the same bound as each bar's `availableAt`. No correction/revision semantics are published for these files — a republished file is a new raw artifact with a new digest, and the store's digest verification will refuse a silently changed one. The securities list is a current snapshot, not a point-in-time record: identity resolution carries `guaranteed: false` with that limitation. Survivorship is not addressed by either file (delisted securities simply stop appearing); no survivorship claim is made.
7. **Rate limits, timeout/retry guidance, caching/retention limits, costs and failure behaviour.**
   No rate limit is published for the archive host; the provider makes one request per calendar day in a requested range (bounded to 366 days per request) plus one per quote look-back day (max 10). Failures map to the existing provider error codes: 404 → `not-found` (no file for that date — a normal non-trading day, skipped, not an error, unless no file exists at all in the range), 429 → `rate-limited` (retryable), 5xx / network failure → `unavailable` (retryable), malformed file → `unknown` (not retryable). The existing bounded execution helper (`executeMarketDataOperation`) supplies timeout, transient-only retry and the in-memory TTL cache; this package persists no market data and no credentials. Cost: zero.

## Evaluated and NOT integrated

- **Stooq** (`stooq.com/q/d/l/?s=…&i=d`): free daily CSVs historically, but since about March 2026 the download is gated behind a 4-character code / free API key obtained on Stooq's site, scripts without a key receive a web page, and no licence is published ("hobbyist-grade: fine for a notebook or a chart, not for a product or redistribution"). Rejected for unattended use: it needs a per-user key (credential storage review) and its licence does not cover this product. Revisit only if the owner obtains a key and accepts the terms.
- **Yahoo Finance chart API** (`query1.finance.yahoo.com/v8/finance/chart/…`): undocumented, no key, but Yahoo's terms restrict redistribution and commercial use and the endpoint is rate-limited and changes without notice. Rejected: no reviewed terms basis for a product integration.
- **NSE JSON endpoints** (`www.nseindia.com/api/…`): require session cookies, change frequently, and are the interactive site's endpoints rather than a published data API. Rejected: no stable documented contract.
- **BSE bhavcopy**: the file exists (`BhavCopy_BSE_CM_0_0_0_YYYYMMDD_F_0000.CSV` on `bseindia.com`), but BSE coverage is **not implemented**. It needs the separate scope decision recorded below, and its current distribution is a ZIP (an archive dependency the NSE path deliberately avoids). The adapter seam (transport, registry, contracts, bars→dataset bridge) is provider-independent, so a BSE adapter is a new provider module, not a redesign.

## Owner decisions

- **D-M6-MD-1 (BLOCKING for simulation use):** NSE's Terms of Use prohibit using its data for virtual trading/simulation. Before any bhavcopy-sourced dataset is used in a backtest run (or any automated/scheduled retrieval is wired), the owner must either obtain NSE's prior written permission for that use or direct the use of a licensed vendor instead. Until then the provider code is delivered tested but **not activated** for simulation: no dashboard route, CLI command, scheduled job or default wiring invokes it, and the dataset bridge records the licence as `restricted`.
- **D-M6-MD-2 (scope):** BSE coverage and intraday intervals remain out of scope (NSE daily OHLCV 1d is the established scope). A BSE adapter and any intraday support need a separate scope decision.
- **D-M6-MD-3 (future option):** a licensed vendor (or a Stooq API key) as an alternative source for simulation-grade data, if D-M6-MD-1 cannot be satisfied by NSE permission.

## What was delivered (Mission 6, market data)

- `createNseBhavcopyProvider()` — NSE bhavcopy provider (identity, EOD quotes, 1d historical bars), transport-injected, no network in tests.
- `createFetchTransport()` — explicit `fetch` wrapper with honest User-Agent and status→error-code mapping.
- `createMarketDataProviderRegistry()` — explicit registration, duplicate-id rejection, no default provider.
- `checkProviderBars()` — price-quality defects on provider output (OHLC, volume, duplicates, ordering, range).
- `assessProviderBarsFreshness()` — missing/unexpected sessions vs the caller's expected schedule; up-to-date judged against the schedule, not a wall-clock guess.
- `providerBarsToBacktestDataset()` — provider bars → validated `BacktestDataset` with the shared content digest, raw-file digest provenance, conservative per-bar availability bounds, and `partial` coverage when sessions are missing.
- `instrumentMasterEntriesFromNseEquityList()` — securities-list rows → instrument-master entries (EQ only, market lot as the evidenced lot reference, tick size stays missing).
- 36 new tests across 6 new test files (market-data: transport, NSE bhavcopy, registry, price-quality/freshness; backtesting: provider-bars dataset, NSE instrument master). No existing test weakened.
