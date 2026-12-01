# Account integrations — operator note (Mission 7, 2026-12-01)

## What it is

The framework for connecting real-world financial accounts to the
family office, read-only, with full provenance. It covers broker
accounts, mutual funds, demat holdings, bank accounts, fixed
deposits, PPF/NPS, insurance policies, loans/liabilities, real estate
and other manually valued assets.

Implementation:

- Framework — `@pfo/accounts`
  (`packages/accounts/src/`): provider registry, connections, secure
  credential-store interfaces, read-only connector interface, sync
  engine, sync history, manual-entry provider, Zerodha Kite Connect
  connector. Package README: `packages/accounts/README.md`.
- Persistence — `AccountIntegrationWorkspace` in `@pfo/backtesting`
  (`packages/backtesting/src/account-integration-workspace.ts`):
  connections and sync history as versioned JSON documents beside
  the family-office catalog.
- Correction proposals — `LedgerCorrectionProposal` in `@pfo/models`,
  new source kind `provider-sync-reconciliation` and helper
  `proposeMissingSyncTransaction`.
- Provider review — `docs/architecture/IPM-07-KITE-CONNECT-REVIEW.md`.

The ledger import gates, duplicate detection and correction-proposal
flow it builds on are unchanged: see
`docs/operations/ledger-statement-import-reconciliation.md`. The
relational family-office store is unchanged (schema v3); connections
and sync runs are operational metadata, not financial records, and
are deliberately not stored in it.

## 1. What a connection is

An `AccountConnection` links one provider account to one family
account (`FamilyAccount` in `@pfo/models`). It carries the provider
id, the provider-side account id, the display name, the account kind,
the currency, a connection state, and the last successful sync
cursor — never credential material. Credential material lives only in
the host's platform credential store (OS keychain or encrypted
vault); the connection stores only an opaque credential reference.

Connection states: `disconnected` → `connecting` → `connected` →
`expired` (provider rejected the session — the owner must log in
again; sessions are never silently renewed with stored secrets) or
`error` (a transient provider failure — the next sync retries).
`revoked` is terminal: a revoked connection is never reused.

## 2. Connect a Zerodha Kite account

There are no live credentials in this environment, so this procedure
has not been run against the real API. It is the procedure the
connector was built to support; run it when the owner is ready.

1. The owner creates a Kite Connect app on the Zerodha developer
   console and records the `api_key` and `api_secret`. The `api_key`
   is a public app identifier, not a secret; the `api_secret` is
   used once, by the owner, to exchange the login token and is never
   stored by the framework.
2. The host opens `kiteLoginUrl(apiKey)` — the documented login URL
   `https://kite.zerodha.com/connect/login?v=3&api_key=…` — and the
   owner logs in on Zerodha's site. Zerodha redirects back with a
   `request_token`.
3. The host calls `exchangeSession({ requestToken, apiSecret,
connectionId })`. The connector posts `/session/token` with the
   SHA-256 checksum of `api_key + request_token + api_secret`,
   stores the returned access token in the credential store
   immediately, and returns a session carrying only the credential
   reference. The raw token never leaves the connector module.
4. The connection moves to `connected`. The session expires at
   06:00 IST the next day; there is no refresh token for retail
   sessions, so the owner repeats steps 2–3. The connector's
   `refreshSession()` throws an auth-expired error with that
   explanation rather than pretending a refresh exists.

Pricing, per Zerodha's published pricing page (verify before
paying): the Personal plan is free for portfolio/margin/order APIs;
the Connect plan (₹500/month per API key at the time of writing)
adds realtime WebSocket data and historical candles, neither of
which this connector uses.

## 3. Run a sync

A sync is always operator-initiated. There is no scheduled polling
and no background sync.

1. `syncAccountTransactions({ connector, session, connection, ledger,
runId, now, since? })` fetches the provider's trades (optionally
   from the `since` cursor for an incremental sync), maps each one
   to a ledger input, and imports the batch through the existing
   `importInvestmentTransactions` gate.
2. Every synced transaction gets a deterministic id and external
   reference, `sync:<providerId>:<providerAccountId>:<providerTxId>`.
   Re-running a sync replays the same ids through the duplicate
   gate and imports 0 new records — syncs are idempotent.
3. Cash amounts are integer paise; the sign rules are enforced
   (buy/fee/tax negative, sell/dividend/interest positive) and a
   record with the wrong sign or a non-integer paise amount is
   refused and reported, never flipped or rounded.
4. The run is recorded in the append-only sync history
   (`AccountSyncRun`): started/finished, accounts discovered,
   holdings/transactions fetched, imported/rejected/duplicates, and
   per-record errors. A failed run records the provider error code
   (`auth-expired`, `rate-limited`, `network`, …) and whether it is
   retryable. A run whose import is partially rejected has status
   `partial`, not `succeeded`.

## 4. Reconcile holdings

After a sync, `reconcileHoldings({ ledger, familyAccountId, holdings,
fetchedTrades?, connection, createdBy, createdAt })` compares the
provider's holdings against the ledger's net quantities per
instrument and returns findings and correction proposals:

- `missing-from-ledger` — the provider reports a holding the ledger
  has no quantity for. If the provider's own fetched trades explain
  it, the finding carries an `add-transaction` proposal for that
  exact trade (source kind `provider-sync-reconciliation`); if no
  trade explains it, the finding carries a `flag-for-review`
  proposal with the difference stated. A holding is never invented
  and a transaction is never fabricated.
- `quantity-mismatch` — both sides have the instrument but disagree;
  the proposal is `flag-for-review` with the difference in units.
- `extra-in-ledger` — the ledger has a holding the provider does not
  report; `flag-for-review`.

Proposals go through the existing correction-proposal lifecycle
(`proposed` → `approved` → `applied`, terminal
`rejected`/`withdrawn`) and an `add-transaction` proposal is applied
only through the import gate, so the duplicate check runs again at
apply time.

## 5. Manual-entry accounts

Accounts with no provider (PPF, NPS, real estate, a bank that has no
connector) use the `manual-entry` pseudo-provider. It creates a
`connected` connection with no credentials and records manual
reviews as sync runs, so the manual path has the same bookkeeping
as a provider sync. Manual entry itself is unchanged: the operator
records the account as a `FamilyAccount` and its value as a
`ManualAssetHolding` with valuation basis (`verified` vs
`manual-estimate`) and valuation source, exactly as supplied. The
manual path is complete and working without any provider.

## 6. Where the records live

`AccountIntegrationWorkspace` keeps two versioned JSON documents
beside the family-office catalog in the same storage directory:

- `account-connections.json` — the connection collection, with a
  recomputed connection count.
- `account-sync-runs.json` — the append-only sync-run history, with
  a recomputed run count. A history can only be extended; saving a
  history that drops a stored run is refused, and appending a run
  whose id already exists is refused.

Both are written with atomic staging + rename, 0600 permissions,
a 10 MiB limit and strict validation; a tampered document is refused
on load and reported by `checkIntegrity()`. `exportDocuments()`
returns both documents with SHA-256 digests so a backup bundle can
carry them (wiring them into the backup bundle itself is follow-up
work — see §7).

They are deliberately not in the relational family-office store:
the store's `restoreBackup` requires an exact schema-version match,
so a schema bump to v4 would make existing v3 family-office backups
unrestorable without re-export. Connections and sync runs are
operational metadata, not financial records.

## 7. What is not built yet

- No dashboard view for connections, sync runs or reconciliation
  findings (the correction-proposals section can display proposals
  from the `provider-sync-reconciliation` source, but there is no
  connection-management UI).
- No wiring of the two JSON documents into the backup bundle
  (`createBackup`/`restoreBackup`); `exportDocuments()` is the seam
  for that work.
- No second provider. The registry accepts any provider that passes
  validation; the next candidate should be chosen by the same
  seven-gate review used for Kite.
- No host credential store. `createNullCredentialStore()` fails
  closed; the host must wire a real platform store before any live
  connection can be created.
- No live connectivity has been demonstrated: the Kite connector is
  implemented from the public documentation and covered by contract
  tests against a stub transport. The first live login and sync
  must be done by the owner with their own credentials and recorded
  as the live-verification step.
