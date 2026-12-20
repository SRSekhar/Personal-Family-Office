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
