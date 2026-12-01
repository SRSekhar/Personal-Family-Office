# `@pfo/accounts` — financial account integrations

Provider-independent framework for connecting real-world financial
accounts (brokers, mutual funds, demat, banks, fixed deposits, PPF,
NPS, insurance, loans, real estate and other manually valued assets)
to the family office, read-only, with full provenance.

## What it is

- **Provider registry** (`registry.ts`) — explicit registration by
  provider id, duplicate-id rejection, no default provider, no
  auto-registration. Registration validates the provider: disclosure
  fields, HTTPS documentation/terms URLs, and that the capabilities a
  provider declares match the capability ports its connector actually
  implements (and vice versa).
- **Connections** (`connections.ts`) — `AccountConnection` records with
  a state machine (`disconnected` → `connecting` → `connected` →
  `expired`/`error`; `revoked` is terminal), per-connection sync
  cursors, and strict validation. A connection links a provider
  account to a family account (`FamilyAccount` in `@pfo/models`).
- **Credentials** (`credentials.ts`) — interfaces only. Connections
  store an opaque `CredentialReference`; the framework never stores,
  logs or serialises credential material. `createNullCredentialStore()`
  fails closed until the host wires a real platform store (OS keychain
  or encrypted vault). The host supplies the store; this package
  cannot work without one.
- **Connectors** (`connector.ts`) — `AccountConnector` is read-only by
  construction: there is no order, transfer, payment or write method
  anywhere in the interface. Every method returns records with
  provenance (`providerId`, `retrievedAt`, `sourceRecordId`) and
  classifies failures as `AccountProviderError` (auth-expired,
  rate-limited, not-found, invalid-response, network, provider-error,
  unconfigured, mapping-failed).
- **Sync** (`sync.ts`) — provider transactions → ledger, idempotently,
  through the existing ledger import gate. Every synced transaction
  gets a deterministic id and external reference,
  `sync:<providerId>:<providerAccountId>:<providerTxId>`, so
  re-running a sync imports 0 new records. Cash amounts are integer
  paise; sign rules are enforced (buy/fee/tax negative,
  sell/dividend/interest positive) and a wrong sign is refused, never
  flipped. Incremental sync uses a `since` cursor.
  `reconcileHoldings()` compares provider holdings against the
  ledger's net quantities and returns findings (`missing-from-ledger`,
  `quantity-mismatch`, `extra-in-ledger`) plus correction proposals
  through the existing flow: a shortfall the provider's own fetched
  trades explain becomes an `add-transaction` proposal for that exact
  trade (`proposeMissingSyncTransaction`, source kind
  `provider-sync-reconciliation` in `@pfo/models`); anything else
  becomes `flag-for-review` with the difference stated. A holding is
  never invented and a transaction is never fabricated.
- **Sync history** (`history.ts`) — append-only `AccountSyncRun`
  records (started/finished, counts, per-record errors); a history
  can only be extended, never rewritten.
- **Manual entry** (`manual.ts`) — the `manual-entry` pseudo-provider
  unifies the bookkeeping for accounts with no provider (PPF, NPS,
  real estate, …). Manual entry itself reuses the existing
  `FamilyAccount` + `ManualAssetHolding` + ledger import gate; this
  module only gives it the same connection and sync-run records as a
  provider sync, so the manual path stays complete and working.
- **Persistence** — connections and sync history are versioned JSON
  documents (`account-connections.json`,
  `account-sync-runs.json`) written beside the family-office catalog
  by `AccountIntegrationWorkspace` in `@pfo/backtesting`
  (`packages/backtesting/src/account-integration-workspace.ts`):
  atomic staging + rename, 0600, 10 MiB limit, strict validation,
  recomputed counts, tamper refusal, and `exportDocuments()` with
  SHA-256 digests so backup bundles can carry them. Deliberately NOT
  stored in the relational family-office store: the store's
  `restoreBackup` requires an exact schema-version match, so a schema
  bump to v4 would make existing v3 family-office backups
  unrestorable without re-export. Connections and sync runs are
  operational metadata, not financial records, and follow the
  import-outcome-reports pattern instead.

## Providers

- **Zerodha Kite Connect 3** (`kite-connect.ts`) — read-only, built
  from the public documentation
  (https://kite.trade/docs/connect/v3/): login URL, session exchange
  (SHA-256 `api_key + request_token + api_secret` checksum), token
  stored in the credential store immediately and carried only by
  reference, expiry at 06:00 IST the next day with no refresh (the
  owner logs in again), signed requests (`X-Kite-Version: 3`,
  `Authorization: token api_key:access_token`), and the read-only
  endpoints `GET /user/profile`, `/portfolio/holdings`,
  `/portfolio/positions`, `/user/margins`, `/mf/holdings`,
  `/mf/orders`, `/orders`, `/trades`. Self-throttled to at most
  5 req/s (200 ms minimum interval), below the documented 10 req/s
  ceiling, and honours `Retry-After` on a 429. **No live credentials
  exist in this environment, so this connector has never called
  api.kite.trade**: it is covered by contract tests against a stub
  transport fed with fixtures shaped exactly from the documented
  response examples. A live connection still needs the owner to
  create a Kite Connect app and complete the login flow once. The
  seven-gate provider review is in
  `docs/architecture/IPM-07-KITE-CONNECT-REVIEW.md`.
- No other provider is implemented. Adding one means writing a
  connector against its public documentation, registering it, and
  covering it with contract tests — the registry accepts any provider
  that passes validation.

## What it does not do

- No order placement, modification or cancellation — by design, not
  by omission. There is no method for it.
- No scheduled polling, background sync or WebSocket streaming. Every
  call is made because the operator asked for a sync.
- No credential storage, no broker login UI, no dashboard view yet.
  The host must supply a `SecureCredentialStore` and a UI for the
  login flow; the connector exposes `loginUrl()` and
  `exchangeSession()` for exactly that.
- No second source of truth: holdings and transactions live in the
  ledger and the family-wealth records; this package only moves
  provider records into them through the existing gates.

## Connection diagnostics

`packages/accounts/src/diagnostics.ts` is the operator view over a
connection and its append-only sync history — no credential material
is ever included:

- `summarizeSyncHistory(history)` — totals, last run, last error,
  trailing consecutive failures, last success, imported/rejected/
  duplicates/proposals counts.
- `describeConnectionStatus(connection, history?)` — the state, a
  plain-language `stateDetail`, whether a credential is configured,
  the last sync outcome and the `nextAction` for the state.
- `computeNextAttemptDelayMs(error, consecutiveFailures)` /
  `nextAttemptAt(...)` — honours the provider's `Retry-After` on a
  429 (else one minute); other retryable failures back off
  exponentially from 30 s, capped at 8 minutes; non-retryable
  failures refuse to retry (`null`).
- `describeRateLimit(error)` — the rate-limit position in plain
  language (`null` when the error is not a rate limit).

The Kite connector stays read-only: `diagnostics.test.ts`
enumerates `KiteConnectConnector.prototype` and refuses any
order/write verb, and asserts the descriptor declares only
read-only capabilities.

## Operator note

See `docs/operations/account-integrations.md` for the end-to-end
procedure: create a connection, complete the provider login, run a
sync, review the run record, and resolve reconciliation findings.
