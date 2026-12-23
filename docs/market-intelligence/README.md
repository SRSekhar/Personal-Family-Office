# PFO Market Intelligence Lab

Separate module (`@pfo/market-intelligence`) with independent data and
processing boundaries. It has no dependency on the household ledger,
accounts or dashboard, and nothing in it can place orders, move money or
mutate household records.

## Boundaries

- **Permitted sources only.** Ingestion accepts owner-provided documents,
  official filings, licensed feeds, permitted RSS, permitted X API content,
  consent-compliant Telegram content and clearly labelled synthetic
  fixtures. Scraped content, restricted private messages and unknown
  provenance are refused (fail closed). X, Telegram and licensed feeds
  require recorded permission/consent evidence.
- **Provider-independent AI.** Gemini, Muse and Claude are triple-gated
  (explicit owner activation, positive monthly spend limit, key named by
  environment variable only); selection is not paid activation. Ollama is
  local. The package makes no network calls itself — a transport is
  injected by the caller only after gates pass. No paid provider is
  activated by this module.
- **Deterministic first.** Ticker/company extraction, lexicon sentiment,
  claim extraction, manipulation/misinformation warnings, catalyst and
  contrarian signals, and evidence verification are deterministic and
  labelled. AI commentary is advisory only and never replaces
  deterministic financial calculations.
- **Ideas carry their evidence.** Every investment idea must include
  sources, assumptions, risks and counterarguments; incomplete ideas and
  ideas with refused evidence are rejected.
- **Virtual portfolios are simulations** with caller-supplied prices in
  integer paise; unpriced positions stay unavailable — prices are never
  invented. Attribution reports per-position gain and contribution.

## Status

Foundation module with synthetic fixtures and tests, surfaced in the
dashboard as a synthetic-only workspace. Lab runs/ideas persist as the
optional schema-v16 `marketIntelligenceRecords` collection: localStorage
records migrate into the workspace payload on save/export, absent in
older backups preserves existing records on restore, and present records
are strict-validated (synthetic/advisory only; credential or execution
fields and duplicate ids refused). Live ingestion connectors (X API,
Telegram, licensed feeds) remain gated on permission/licence evidence
and owner approval for any paid provider.

## Operational Lab (2026-12-20)

The Lab now operates on permitted real documents, not only synthetic
fixtures (which remain labelled demo data): owner-provided and
official-filing ingestion, permitted RSS parsing, and consent-bound
official X API / Telegram Bot API adapters over injected transports
(no scraping; chats without recorded consent are refused unread).
The ticker registry is owner-managed; research documents persist
fundamental/technical/contrarian perspectives, evidence records with
provenance, and an independent critic verdict (synthetic or
manipulation-flagged evidence is refused for ideas). Virtual
positions attribute gains in integer paise from caller-supplied
prices only.

Hosted AI (Gemini adapter included, pinned host, `store: false`, key
from `GEMINI_API_KEY` env only) remains triple-gated: explicit owner
activation, a positive monthly spend limit, and a hard pre-call cost
estimate from owner-supplied pricing that must fit the remaining
limit or the call is refused before any network attempt. Actual
usage is recorded in the cost ledger. Restoring a backup forces
paid activation off — a backup file is not owner approval. No paid
provider is activated by this change.

## Source consent lifecycle (2026-12-23)

Source consent is a first-class record, not a free-text evidence
note. Licensed-feed, permitted-RSS, official-filing, official X API
and Telegram documents ingest only under a recorded consent naming
the source kind, scope (account/chat/feed identifier), who
consented, the evidence reference, the permitted uses
(`ingestion`, `research-analysis`, `ai-commentary` — external
transmission is a distinct use) and a mandatory expiry; indefinite
consent is refused, and one live consent per source scope is
enforced (renewal is recorded after revocation/expiry). Consent is
checked at ingestion time — for X, before the transport runs — and
again before new research or a hosted AI call, so missing, expired,
revoked or use-not-permitted consent fails closed with no silent
ingestion. Private Telegram chats and scraped content are refused
with or without a consent record.

Revocation (with reason) and expiry quarantine already-ingested
documents: they are retained for provenance, labelled in the UI,
and excluded from new research/AI use, never silently deleted;
research built while consent was live is retained and flagged once
its sources are quarantined. Documents ingested before consent
records existed still parse but are quarantined from new research
until re-ingested under recorded consent. Consent records persist
in the Lab records collection and therefore in backup/restore;
restore keeps revoked consent revoked and expired consent expired
(it never resurrects consent within the restored payload), while
paid AI activation is still forced off. Restoring an older backup
taken before a revocation is a whole-payload rollback — the consent
list is shown after restore so the owner can re-revoke.
