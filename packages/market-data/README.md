# @pfo/market-data

Provider-neutral ports and normalized contracts for optional market-data integrations, plus the first reviewed provider integration.

This package does not include a provider SDK, credentials, endpoint, network client, or default provider. A host must explicitly construct and invoke a provider. Manual valuation entry in the dashboard remains the default offline workflow.

The capability ports are independent: instrument identity, quotes, historical bars, fundamentals, and corporate actions. Provider disclosures are mandatory and every observation carries source, licensing, market-timezone, delay, coverage, and point-in-time metadata.

The execution helper supplies bounded timeouts, transient-only retries, an in-memory TTL cache, cancellation, and sanitized errors. It does not persist credentials or cache data to disk.

Corporate-action observations are informational evidence only. They are not applied to prices, holdings, transactions, or tax lots.

## NSE bhavcopy provider (`nse-bhavcopy`)

`createNseBhavcopyProvider({ transport })` integrates the National Stock Exchange of India's public daily bhavcopy (`sec_bhavdata_full_DDMMYYYY.csv`) and securities list (`EQUITY_L.csv`) on `nsearchives.nseindia.com`: instrument identity, end-of-day quotes (latest session close) and historical daily bars (1d, unadjusted), NSE SERIES=EQ only, INR only. Fundamentals and corporate actions are not supplied by these files and are not implemented. The provider fetches only through the host-supplied transport (`createFetchTransport()` wraps platform `fetch`); tests use fixtures and make no network calls.

**Licensing gate — read before invoking.** NSE's Terms of Use prohibit systematic/automated data collection, redistribution without prior written permission, and use of the data for gaming, virtual trading or simulation. The provider performs no scheduled polling and is wired to no automatic workflow. Using bhavcopy data in the backtester is a simulation use and is gated on owner decision D-M6-MD-1 in `docs/architecture/IPM-06-PROVIDER-REVIEW-NSE-BHAVCOPY.md` (written permission from NSE, or a licensed vendor). The full seven-gate review (docs, auth, terms, instruments, delay/coverage, point-in-time, rate limits/costs) and the evaluated-and-rejected alternatives (Stooq, Yahoo Finance, NSE JSON endpoints, BSE) are in that document.

## Registry, price quality and freshness

- `createMarketDataProviderRegistry()` — explicit registration by provider id, duplicate-id rejection, no default provider.
- `checkProviderBars()` — price-quality defects on provider output (impossible OHLC, invalid volume/window, duplicate sessions, disorder, out-of-range bars). Reporting only; nothing is repaired or filled.
- `assessProviderBarsFreshness()` — missing/unexpected sessions against the caller's expected schedule; up-to-date is judged against the schedule, not a wall-clock guess. Nothing is synthesised.
- The backtesting package bridges provider output into datasets: `providerBarsToBacktestDataset()` (shared content digest, raw-file digest provenance, conservative per-bar availability bounds) and `instrumentMasterEntriesFromNseEquityList()` (EQ rows → instrument-master entries with the exchange-published market lot; tick size stays missing).

## Provider health and operator status

- `requireEligibleForUse(source, use)` (`eligibility.ts`) — the
  fail-closed gate for one requested use. Returns the resolved
  eligibility when permitted; throws a `RangeError` naming the use
  and the resolved state otherwise. Every layer uses this one gate
  so a restricted or unknown dataset cannot enter any use.
- `checkHealth` on the `MarketDataProvider` interface (optional) —
  `MarketDataProviderHealthStatus` (`healthy` / `degraded` /
  `unavailable` / `not-configured` / `not-supported`). A provider
  without it reports `not-supported` from the service;
  `checkProviderHealth(providerId)` on the service never throws
  for a provider problem. Alpha Vantage implements it with one
  operator-initiated `GLOBAL_QUOTE` probe (`RELIANCE.BSE`) —
  rate-limit is `degraded`, invalid key is `unavailable`; the
  probe spends one daily request and is never scheduled. NSE
  bhavcopy implements it with no network call and reports
  `not-configured` with the D-M6-MD-1 restriction note.
- `buildMarketDataStatus(service, health)` / `describeProviderHealth`
  (`diagnostics.ts`) — the operator view: one entry per registered
  provider (descriptor, licence, terms, attribution, latest
  health) and an overall status that is `healthy` only when every
  provider checked healthy.
- Onboarding a provider is a documented procedure, not an
  activation: see `docs/operations/market-data-provider-onboarding.md`.
