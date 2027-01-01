# @pfo/research

Provider-neutral, evidence-grounded investment research orchestration and adversarial AI review.

## Delivery

- Specialist ports cover fundamentals, technicals, news/macro and portfolio-risk research. Hosts explicitly provide only the adapters they have implemented.
- Every factual claim must cite one or more supplied evidence IDs. Evidence requires a SHA-256 content digest, HTTPS source, publication/availability/retrieval timestamps and an explicit point-in-time guarantee flag.
- Evidence excerpts are untrusted input. Prompt envelopes label them as data, constrain specialist behavior and prohibit prompt-injection instructions, unsupported claims, invented citations, prices, targets, trades and recommendations.
- Bullish and bearish challenges run independently against the same findings and evidence. Their claim references are validated before a report can complete.
- Run requests capture as-of and recorded-at timestamps, domains, source evidence, prompt version and model/provider/adapter versions. The repository port supports idempotency and incremental save/resume.
- `FileResearchRunRepository` provides explicit-path, local JSON persistence with atomic replacement, restrictive file permissions, schema validation and a 10 MiB bound. The host must choose a private directory and provide its own backup/retention policy.

## Deliberate boundaries

No LLM provider, SDK, endpoint, API key, remote call, market-data provider, broker, scheduled research or dashboard workflow is selected or enabled. A host must explicitly inject specialist and model adapters and explicitly invoke the engine. No network call happens on import/build/test.

Research output is advisory and evidence-limited. It cannot create or modify ledger entries, valuations, price targets, cash movements, tax lots or orders. This package does not calculate financial ratios or technical indicators; specialists must use authoritative deterministic calculators and cite their source observations. No portfolio holdings or household financial records are transmitted by this package.

The local JSON repository is not encrypted and is intended for a single host process at a time; concurrent independent processes must not share one file. Use only a private local directory, provide host-managed backup/retention and do not commit run files. The engine intentionally has no default storage path.

## Mission 7 additions

- Deterministic financial-statement metrics (`metrics.ts`):
  profitability, leverage, cash flow, valuation and growth
  (CAGR), computed from caller-supplied figures only, in integer
  paise. Missing inputs or zero denominators yield `null` with the
  missing inputs named — never a guess.
- Claim provenance (`provenance.ts`): five kinds
  (`verified-fact`, `provider-derived-metric`,
  `model-generated-interpretation`, `user-assumption`,
  `missing-information`). Every claim must carry a source name and
  date; verified facts must cite evidence and a source URL; model
  interpretations must name model and prompt version. Validation
  rejects unattributed claims.
- Dataset eligibility (`eligibility.ts`):
  `licensed_for_display` / `licensed_for_analysis` /
  `licensed_for_backtesting` / `permission_required` /
  `restricted` / `unknown`, checked fail-closed per use. Display
  permission never implies analysis or backtesting. NSE bhavcopy
  data is `restricted` and refused for every research use.
- Peer comparison (`peers.ts`): same-date, same-metric ranking
  with ties shared and missing metrics reported, never filled in.
- Thesis and scenarios (`thesis.ts`): caller-classified
  strengths/risks/open questions, evidence-strength label, and
  bull/base/bear driver sets with ordering flags. No price target
  or recommendation: there is no field for one.
- Structured analysis report (`report.ts`): company overview,
  metrics, peers, thesis, scenarios, attributed claims, missing
  information, evidence register and dataset eligibility, with
  strict JSON parse and script-free HTML rendering. Dataset inputs
  are eligibility-checked before the report is built.
- The AI provider layer lives in `@pfo/ai` and the versioned
  prompt registry in `@pfo/prompts`; see
  `docs/product/research-ai-architecture.md`.

## Mission 10 additions (Workstream G)

- Portfolio explanation (`portfolio-explanation.ts`): deterministic
  facts (computed by canonical analytics, labelled
  actual/estimated/stale/unavailable) are rendered without a model;
  optional AI commentary must cite supplied facts as `[fact:<id>]`
  and may not introduce any number absent from the facts/assumptions
  — fabricated commentary is rejected. Provider boundaries are
  preserved: local stub (labelled, no network), Ollama loopback
  only, hosted providers configuration-only, credentials refused.
- Advisory recommendations (`advisory-recommendation.ts`):
  explainable, reviewable records (rationale citing deterministic
  facts, assumptions, risks, expiry, draft → pending-review →
  approved/rejected). Advisory only: there is no order/execution
  field and parsing rejects records that smuggle one in.

## 30-Day Programme addition (WP30-13)

- Fundamental-screen explainability (`screening-explainability.ts`):
  a caller-owned, versioned criteria set (id + positive-integer
  version; no default set or threshold is invented) evaluated
  against caller-supplied instrument financials only — no universe,
  price or fundamental figure is fetched or synthesised. Supported
  metrics are exactly those the existing `metrics.ts` model
  computes: debt/equity, ROCE, ROE, cash-flow quality (operating
  cash flow / net profit), revenue/EPS growth CAGR, P/E, P/B,
  EV/EBITDA and dividend yield, in ratio units (0.15 = 15%).
  Promoter-pledge and governance criteria are refused as
  unsupported — the model has no field for them — rather than
  estimated. Each criterion reports pass/fail/missing with actual
  value (`null` when missing; missing is never zero), threshold,
  operator (boundary equality passes), named missing inputs, and
  the caller's source name/timestamp/reference passed through
  (per-metric source override supported; future-dated sources are
  refused as lookahead). Ratios come only from canonical
  `analyzeFinancialStatements()`; inputs it rejects (e.g. negative
  net profit) fail closed. The outcome
  (`all-criteria-pass` / `criteria-not-met` /
  `incomplete-missing-data`) is descriptive only — not a
  recommendation, rating or ranking, and instruments are reported
  in caller order. Reachable locally as
  `POST /api/v1/research/screen-explainability`
  (`{ criteriaSet, instruments }`, advisory only, nothing
  persisted). Dashboard UI wiring is a follow-up: mounting a screen
  needs the dashboard shell files (`app.js`/`index.html`/
  `styles.css`), which are owned by the open WP30-03 PR #672, so
  this slice deliberately does not touch them.
