# Market-data provider onboarding

Procedure only. This document activates nothing, stores no key, and
grants no licence. Every step below is a human decision or an
explicit code change; nothing here runs automatically, and no
provider becomes usable until the owner has completed the steps
that belong to the owner.

## When to use this procedure

Use it when a new market-data provider is being considered for the
Personal Family Office OS — for display, for analysis, or for
backtesting. Do not use it to work around a licence restriction:
a provider whose terms forbid a use stays forbidden for that use
until the terms change or a permission is documented. In
particular, NSE bhavcopy data stays `restricted` for simulation
and backtesting under decision D-M6-MD-1 until the owner obtains
NSE's prior written permission or directs a licensed vendor.

## Step 1 — Pick a candidate from the vendor research

Start from `docs/operations/market-data-providers.md` (14 vendors
researched from official documentation on 2026-12-01). The owner
chooses the candidate and the permitted use. The two open decisions
from Mission 7 still apply and are not settled by this document:

- D-M7-MD-1: no licensed provider has been activated; which
  provider, and for which uses, is an owner decision.
- D-M7-MD-2: Alpha Vantage's personal-use fit for this household
  is unconfirmed — do not assume a free key covers the intended use.

## Step 2 — Run the seven-gate provider review

Follow the pattern in
`docs/architecture/IPM-06-PROVIDER-REVIEW-NSE-BHAVCOPY.md`:
docs, auth, terms, instruments, delay/coverage, point-in-time,
rate limits/costs. The review must record, in writing:

- the exact terms that govern the intended use (quote the licence,
  do not paraphrase a marketing page);
- the exchange, currency and interval the provider actually
  covers (first release scope: NSE, daily OHLCV, interval 1d —
  BSE and intraday need a separate scope decision);
- the rate limits and the cost, if any;
- why any rejected alternative was rejected.

A provider whose terms forbid the intended use is recorded as
`restricted` or `permission_required` and the procedure stops
here for that use.

## Step 3 — Record the licence review on the dataset

Eligibility is the only thing that opens a use, and
`applyLicenceReview` in `packages/market-data/src/eligibility.ts`
is the only way to record it. The review carries the eligibility
state (`licensed_for_display`, `licensed_for_analysis`,
`licensed_for_backtesting`, `permission_required`, `restricted`,
`unknown`) and an ISO `reviewedAt` timestamp. The six states and
their exact grants are:

- `licensed_for_display` — display only.
- `licensed_for_analysis` — display and analysis, never backtesting.
- `licensed_for_backtesting` — display, analysis and backtesting.
- `permission_required`, `restricted`, `unknown` — nothing.

Display permission never grants simulation eligibility. A dataset
with no licence position is `unknown` and is refused for every
use, including display. The fail-closed gate
`requireEligibleForUse(source, use)` throws a `RangeError` naming
the use and the resolved state when the use is not permitted; the
backtesting run boundary (`assertEligibleForRun` in
`@pfo/backtesting`) and the dashboard run route refuse the run
with HTTP 400 naming the eligibility state.

## Step 4 — Construct the provider (code change, no key in Git)

The host constructs the provider explicitly — there is no default
provider and no provider is registered automatically. For Alpha
Vantage, the current shape is:

```ts
import { createAlphaVantageProvider } from '@pfo/market-data';

const provider = createAlphaVantageProvider({
    transport: createFetchTransport(),
    apiKey: '<redacted>', // supplied by the host credential store, never committed
    now: () => new Date().toISOString(),
});
```

The API key is supplied by the host credential store at runtime.
**No key, token or credential is ever committed to Git, pasted
into this document, or stored in the repository.** The provider
is registered with `createMarketDataProviderRegistry()` and
selected with `createMarketDataService(registry)`. Paid providers
(Bedrock/Claude and any other paid service) stay disabled unless
explicitly configured and authorised by the owner.

## Step 5 — Check provider health before first use

Run the health check the operator will use afterwards:

```ts
const health = await service.checkProviderHealth(provider.descriptor.id);
```

Health states are `healthy`, `degraded`, `unavailable`,
`not-configured` and `not-supported`. The check never throws for
a provider problem: a provider with no health check reports
`not-supported`, and a check that itself fails reports
`unavailable`. For Alpha Vantage the check is one lightweight
`GLOBAL_QUOTE` probe for the documented example symbol
(`RELIANCE.BSE`) — it spends one of the provider's daily
requests, so it is operator-initiated only, never scheduled or
polled. A rate-limit response is `degraded`, not `unavailable`:
the provider answered, it asked us to wait. An invalid key is
`unavailable` with the detail naming the key as the problem (the
key itself is never surfaced).

For NSE bhavcopy the check makes no network call and reports
`not-configured` with the D-M6-MD-1 restriction note: reporting
`healthy` there would mislead the operator into thinking the
data may be used.

`buildMarketDataStatus(service, health)` in
`packages/market-data/src/diagnostics.ts` assembles the operator
view: one entry per registered provider (descriptor, licence,
terms, attribution, latest health) and an overall status that is
`healthy` only when every provider checked healthy.

## Step 6 — Confirm the operator status endpoint

The dashboard exposes `GET /api/v1/integrations/status`
(`scripts/dashboard/server-integrations.mjs`): accounts, market
data and AI, each `healthy` / `degraded` / `unavailable` /
`not-configured` / `not-supported` with a plain-language detail.
It is loopback-only, sits behind the operator-token gate when
that gate is enabled, and it never calls a provider itself. Every
integration defaults to `not-configured` until a status is
injected via the `integrationsStatus` option of
`createDashboardServer` (an object, validated at startup, or a
function called per request).

## What stays an owner action

- Creating the provider account and accepting its terms.
- Supplying the API key through the host credential store.
- Paying for a paid plan, if any.
- Obtaining NSE's prior written permission, or directing a
  licensed vendor, before any bhavcopy-sourced dataset is used
  for simulation (D-M6-MD-1).
- Confirming Alpha Vantage's personal-use fit (D-M7-MD-2) and
  the licensed provider choice (D-M7-MD-1).

## Verification (no live call is needed to verify the procedure)

- `packages/market-data/tests/diagnostics.test.ts` — Alpha
  Vantage health (healthy / degraded on rate-limit / unavailable
  on invalid key / unavailable on missing quote, never throws),
  NSE health (`not-configured`, no network, D-M6-MD-1 named),
  service `checkProviderHealth` (`not-supported`, throwing check
  → `unavailable`, unknown id refused), status-report overall
  logic.
- `packages/market-data/tests/eligibility.test.ts` — the
  `requireEligibleForUse` 6 states × 3 uses matrix.
- `scripts/dashboard/serve.test.mjs` — the integrations status
  endpoint (default, injected, per-request function, 405/403,
  gated when the operator token is enabled, invalid status fails
  closed at startup) and the HTTP
  refusal of a run on a `restricted` dataset (400, eligibility
  named).
