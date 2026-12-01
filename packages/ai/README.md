# @pfo/ai

Provider-neutral AI assistance layer: provider abstraction, model
configuration, cost and usage tracking, redacting request logging,
timeouts and retries, health checks, user-controlled enablement
and fallback.

## Delivery

- One `AiProvider` interface for Bedrock, Claude, OpenAI-compatible
  hosted providers, local models and Ollama. Remote adapters are
  configuration-only: they validate endpoint (HTTPS), region and
  model, hold no credential and make no network call, answering
  `unavailable` without a network attempt. The Ollama adapter is
  the one genuinely callable provider, against a loopback server
  only, and fails closed when no server is present.
- Model registry with capability metadata and caller-supplied
  pricing. The only built-in model is the local deterministic stub;
  no vendor capability or price is invented. A model with no
  registered pricing has unknown cost, never an estimate.
- Append-only usage ledger with recomputed totals and a SHA-256
  digest; tampered ledgers are refused on load. No update or delete
  API.
- Request logging that stores digests and redacted excerpts, never
  raw credentials, tokens or account identifiers. Prompts are
  scanned for PAN-shaped identifiers and credential-shaped text
  before any provider sees them and rejected outright.
- Timeouts (default 30 s) and retries for transient failures only,
  with capped exponential backoff. Fallback chain records which
  provider answered. Health checks report `healthy` / `degraded` /
  `unavailable` / `not-configured`.
- User-controlled enablement: AI is off by default; enabling
  requires an operator, a timestamp and non-empty provider and
  purpose allow-lists, enforced per purpose and per provider kind.

## Deliberate boundaries

No credential is accepted anywhere in this layer; no outbound call
to a paid service is made (the only network call is the Ollama
adapter's loopback HTTP); no trade is executed and no financial
record is mutated; model output is advisory and must be checked
against source material. A live provider integration must obtain
credentials through the platform secure credential flow, which
this package does not implement.
