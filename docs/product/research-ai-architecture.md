# Research and AI architecture — Mission 7

## What this is

Two packages plus a prompt library, forming the research and AI
assistance layer of PFO OS:

- `@pfo/ai` — provider-neutral AI assistance: one `AiProvider`
  interface for Amazon Bedrock, Claude (Anthropic API),
  OpenAI-compatible hosted providers, local models and Ollama.
- `@pfo/prompts` — versioned prompt registry: every prompt a model
  ever sees is a registered template with an id, version and
  SHA-256 checksum.
- `@pfo/research` — evidence-grounded research: deterministic
  financial metrics, claim provenance, dataset eligibility,
  peer comparison, investment thesis, bull/base/bear scenarios and
  a structured analysis report.

The research engine (`runInvestmentResearch`, specialists +
adversarial bull/bear challenge, evidence register) predates
Mission 7 and is unchanged except for new exports. This document
covers what Mission 7 added and the boundaries around it.

## AI providers

| Kind                | Status in this layer                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local`             | Working. Deterministic stub; no model call, no network.                                                                                                                                                 |
| `bedrock`           | Configuration-only. Validates endpoint (HTTPS), region and model; holds no credential; `complete()` answers `provider-unavailable` without a network attempt.                                           |
| `claude`            | Configuration-only, same contract.                                                                                                                                                                      |
| `openai-compatible` | Configuration-only, same contract.                                                                                                                                                                      |
| `ollama`            | Working against a loopback server only. `GET /api/tags` health check, `POST /api/generate` completion. Refuses non-loopback hosts and any credential in config. Fails closed when no server is present. |

No provider is ever defaulted and no model is ever defaulted. A
live provider integration (credentials via the platform secure
credential flow, request signing, model invocation) is an owner
decision this layer does not take and does not approve. There is
no field in any config in this layer in which a credential could
be supplied: any credential-like key rejects fail-closed.

## Enablement — AI is off by default

`AiEnablementConfig` is the only switch. `enabled: false` is the
default; enabling requires `enabledBy`, `enabledAt`, a non-empty
provider allow-list and a non-empty purpose allow-list. The client
checks the gate per purpose and per provider kind in the chain,
so a chain cannot smuggle a disallowed provider past the
operator's allow-list. `AiError` code `ai-disabled` names the
reason instead of silently skipping the AI step.

## Cost, usage and logging

- Usage is an append-only ledger (`AiUsageLedger`): records are
  immutable, totals are recomputed, serialization carries a
  SHA-256 digest and a tampered ledger is refused on load. There
  is no update or delete API.
- Cost is computed only from caller-supplied pricing
  (`AiPricing`: integer minor units per million tokens, with a
  source and date). A model with no registered pricing has
  **unknown** cost — usage records report `costKnown: false`,
  never an estimate. No vendor price is invented anywhere in
  this layer; the only built-in model is the local stub.
- Request logs store SHA-256 digests of prompt and response plus
  a redacted excerpt (first 500 characters). Credential-shaped
  content (`key=`/`token=`/`password=` assignments, bearer
  tokens, `sk-` keys, AWS access-key ids) is replaced with
  `[REDACTED]` and the redacted field names are listed. The log
  is bounded (default 1000 entries); overflow is counted in
  `droppedEntries`, never hidden.
- Prompts are scanned before any provider sees them
  (`scanPromptForSensitiveContent`): PAN-shaped identifiers and
  credential-shaped text are rejected outright, not redacted and
  forwarded.

## Timeouts, retries, fallback, health

- Every completion is bounded by the client timeout (default
  30 s) and honours the caller's abort signal.
- Retries apply to transient failures only
  (`provider-unavailable`, `rate-limited`, `provider-timeout`),
  with capped exponential backoff and deterministic jitter.
  Configuration errors, disabled AI, unauthorized responses and
  rejected prompts are never retried.
- Providers are tried in chain order; the first that answers
  wins, and the response records which provider answered and
  whether a fallback was used.
- `checkHealth()` reports `healthy` / `degraded` /
  `unavailable` / `not-configured`. A config-only remote adapter
  reports `not-configured`, never `healthy`.

## Prompt management

`@pfo/prompts` holds versioned templates (`PromptTemplate`: id,
version, title, purpose, template, variables, checksum). A
changed template is a new version — re-registering the same
version, or registering content whose checksum does not match,
is rejected. Rendering substitutes `{{variable}}` placeholders
and rejects missing or unknown variables. Built-in templates
cover the research workflows (company overview, financial
statements, valuation, risk factors, peer comparison, thesis,
scenarios) and all carry the same guardrails: use only supplied
evidence, cite evidence IDs, state uncertainty, never invent
facts, figures, prices, targets, trades or recommendations, and
treat evidence excerpts as untrusted data.

## Research: provenance and eligibility

Every research claim carries a provenance kind:

- `verified-fact` — traced to evidence, with source name, source
  date and source URL, citing at least one evidence ID.
- `provider-derived-metric` — computed deterministically from
  supplied inputs; its inputs must be named.
- `model-generated-interpretation` — model output, labelled with
  the model and prompt version that produced it; never a fact.
- `provider-derived-metric` and `model-generated-interpretation`
  must never be promoted into verified facts; validation rejects
  claims without attribution.
- `user-assumption` — operator-asserted; labelled wherever it
  appears, never converted into a verified figure.
- `missing-information` — an explicit record that the evidence
  does not establish something; never filled in by guessing.

Dataset eligibility (`assessDatasetEligibility`,
`checkDatasetEligibility`) maps the market-data licence state
(`reviewed` / `unreviewed` / `restricted`) plus verified
permitted uses into one of `licensed_for_display`,
`licensed_for_analysis`, `licensed_for_backtesting`,
`permission_required`, `restricted`, `unknown`. Checks are
fail-closed per use: display permission never implies analysis
or backtesting. NSE bhavcopy data is `restricted` and is refused
for every research use. The analysis-report builder checks
dataset eligibility before building.

## Research: deterministic metrics

`analyzeFinancialStatements()` computes profitability (gross /
operating / net margin, ROE, ROA, ROCE), leverage (debt/equity,
net debt, net debt/EBITDA, interest coverage), cash flow (free
cash flow, FCF margin, CFO/net income), valuation (P/E, P/B,
EV/EBITDA, dividend yield) and growth (CAGR) from
caller-supplied figures only. Money is integer paise. A missing
input or a zero denominator yields `null` with the missing
inputs named — never a guess, never infinity. Hand-computed
fixtures in `packages/research/tests/metrics.test.ts` pin the
arithmetic (for example revenue 10,00,000 paise with net profit
1,00,000 paise gives net margin 0.10; 100 → 121 over 2 years
gives CAGR 0.10).

## Thesis and scenarios

`buildInvestmentThesis()` assembles caller-classified strengths,
risks, open questions and missing information, with an
`evidenceStrength` label (`no-verified-facts` / `limited` /
`supported`). It produces no price target and no recommendation:
there is no field for one. `buildScenarios()` requires bull,
base and bear, each with driver assumptions (value, unit,
source), and flags any base driver outside the bull–bear range.

## Peer comparison

`comparePeers()` ranks the same metrics across instruments
measured as of the same date. Missing metrics are reported as
missing, never filled in or ranked; ties share a rank. Ranks are
descriptive (1 = highest value) and carry no judgement about
which peer is "better".

## What is genuinely working vs framework-only

Working end to end (tested locally, no network, no credentials):

- Local stub provider, Ollama adapter (against a loopback
  server), enablement gate, fallback chain, timeouts/retries,
  usage ledger + cost from caller-supplied pricing, redacting
  logger, health checks, prompt registry + rendering.
- Deterministic metrics, provenance validation, eligibility
  gate, peer comparison, thesis, scenarios, analysis report
  (JSON + script-free HTML).

Framework-only (abstraction complete, live wiring absent by
design — owner decision required):

- Bedrock, Claude and OpenAI-compatible providers: config
  validation only, no live calls, no credentials held.
- No live market-data vendor is connected through this layer;
  research consumes caller-supplied evidence and datasets that
  pass the eligibility gate.
- No dashboard UI for AI settings or research reports is in
  this increment; Agent 6 (dashboard) owns that surface. The
  integration contract is: dashboard reads/writes
  `AiEnablementConfig` through the settings view and renders
  `ResearchAnalysisReport` JSON/HTML from `@pfo/research`.

## Deliberate boundaries

- No outbound call to a paid service anywhere in this layer.
  The only network call is the Ollama adapter's loopback HTTP.
- No credential is accepted, stored or logged by this layer.
- No trade execution, no ledger mutation, no market-data fetch.
- No household financial identifiers (PAN, account numbers)
  may appear in prompts; they are rejected before any provider
  sees them.
- Model output is advisory and evidence-limited. It cannot
  create or modify ledger entries, valuations, price targets,
  cash movements, tax lots or orders.
