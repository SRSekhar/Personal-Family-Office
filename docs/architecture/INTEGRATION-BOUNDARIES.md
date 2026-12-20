# Integration boundaries — broker, market data, X / Telegram

Status: contract + fixture adapters only. No live connection, no
credentials, no paid activation, no scraping. Implementation:
`packages/accounts/src/integration-boundaries.ts`.

## Licensing matrix (summary)

| Provider | Kind | Status | Granted uses |
|---|---|---|---|
| NSE bhavcopy | market-data | restricted | none — NSE ToU prohibits systematic collection, redistribution and simulation use (D-M6-MD-1) |
| Kite Connect | broker-read-only | fixture-only | display, analysis (fixtures); live activation refused by owner ruling |
| Alpha Vantage | market-data | permission-required | none until licence/cost review records per-use grants |
| Licensed vendor (generic) | market-data | permission-required | copied from executed licence per use; display ≠ analysis ≠ backtesting |
| X API | social | permission-required | none until paid-tier approval + spend limit; official API only, no scraping/redistribution |
| Telegram Bot API | social | permission-required | none until chat-owner consent recorded; bot reads only chats it was added to |

Fail-closed: unlisted provider or ungranted use is refused
(`assertUsePermitted`).

## Consent and credential boundaries

- Read-only scopes only; any write/trade/transfer scope is refused
  unconditionally (`integrationActivationRefusals`).
- Recorded consent required, provider-matched, unexpired, unrevoked,
  covering every requested scope.
- Credentials: configuration may carry only an environment-variable
  *name* (`credentialEnvVar`); credential-shaped fields anywhere in
  config are refused recursively (`assertNoCredentialFields`).
- Paid integrations require explicit owner approval **and** a positive
  monthly spend limit before activation.

## Permitted social designs (Market Intelligence Lab inputs)

- **X**: official X API v2 (search/stream) under the developer
  agreement. Paid tiers; owner approval + spend limit first. Store
  post ids and derived claims with provenance; do not redistribute
  post corpora. Fixture shape: `SocialPostFixture` with
  `source: 'x-api'` and a consent scope id (query/stream id).
- **Telegram**: Bot API only. The bot is added to a channel/group by
  its owner; consent (chat id, consented-by, date) is recorded before
  ingestion. No user-account automation, no private-message scraping.
- Extraction is deterministic first (ticker mentions,
  `extractClaimsFromFixturePosts`); sentiment/claim verification is a
  separate labelled step, and AI commentary never replaces
  deterministic calculations. Every idea carries sources, assumptions,
  risks and counterarguments (research package contract).

## Read-only broker contract

Existing `packages/accounts` contracts already define provider
accounts/holdings/positions/transactions/balances/orders-read-only with
provenance and integer-paise discipline; there is no order-placement
capability in the package. `mapFixtureBrokerPayload` is the synthetic
fixture adapter proving the mapping; a live broker adapter must pass
`assertIntegrationActivation` and the licensing matrix first, and Kite
specifically stays fixture-only until the owner approves otherwise.

## Owner decisions required before any live step

1. Market-data provider + licence per use (display/analysis/backtesting) and cost.
2. Broker read-only approval + credential provisioning (env only).
3. X API paid tier approval + spend limit, or defer.
4. Telegram channel consent(s) to record.
