# Muse (Meta) provider — decision brief

Researched 2026-12-19 from official Meta sources. Owner ruling: Gemini, Muse and
Claude providers must all exist and be switchable; **Muse is selected for now**.
Paid activation/charges still require pricing/data/spending approval per provider.

## Availability — a public API exists

Meta Model API is self-serve developer access to Muse models:
generate a one-click API key, point an OpenAI-compatible client at
`https://api.meta.ai/v1` (Responses, Chat Completions and Messages surfaces).
Source: https://dev.meta.ai/products/meta-model-api ,
https://dev.meta.ai/docs/quickstart , https://dev.meta.ai/docs/protocols/chat-completions

## Models and pricing (official page, 2026-12-19)

Per million tokens, 1M context window:

| Model | Input | Cached input | Output |
|---|---|---|---|
| muse-wonder-1.0 | $4.00 | $0.20 | $20.00 |
| muse-spark-1.3 / 1.2 / 1.1 (standard) | $1.25 | $0.15 | $4.25 |
| muse-ember-1.1 | $0.07 | $0.002 | $0.35 |

Recommended candidate: **muse-spark-1.3** standard. Suggested envelope:
USD 5/month hard cap to start; a portfolio explanation is a few thousand
tokens, i.e. well under a cent per call at Spark rates.

## Data handling

- Standard Services: "Meta does not use your Content from Standard Services
  to train Meta Models" (Data Commitments, https://dev.meta.ai/legal/commitments).
  The pricing page marks Spark standard "Not used to improve our products."
- Discounted/Contributor Services: content MAY be used to train Meta models.
  **Contributor models are refused in code** (`createMuseAiProvider` rejects
  any model id containing "contributor") — never for household financial data.
- Retention: content retained as described in Terms/Privacy Policy; viewable
  and deletable through the account; no guaranteed zero-retention is claimed
  here — confirm current Terms before activation.
- Encryption in transit TLS 1.2+.

## Limits and credentials

- Key created in the Model API dashboard, supplied as `MODEL_API_KEY`
  environment variable. In PFO OS the key is read transiently at call time
  from the named env var only; never stored in config, repo, logs or backup.
- Rate limits are per team/model on the platform; PFO OS additionally
  requires a positive `monthlySpendLimitUsd` in config before any call.

## Implementation state

`packages/ai` kind `muse`, config-only and **disabled by default**:
triple gate — explicit `ownerApprovedActivation`, positive
`monthlySpendLimitUsd`, key present in env. Endpoint host pinned to
`api.meta.ai`. Health never probes (no charge). Research layer treats
Muse as configuration-only; commentary still passes the
fabrication/citation guard. Tests stub fetch: zero network, zero charges.

## Activation checklist (owner-gated)

1. Approve pricing/data/spending above (model + monthly cap).
2. Create Meta Model API account/key; set `MODEL_API_KEY` in environment.
3. Set `ownerApprovedActivation: true` + `monthlySpendLimitUsd` in config.
4. First call with synthetic data only; verify usage/cost recording.
