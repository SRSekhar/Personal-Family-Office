# Claude (Anthropic) provider — decision brief

Status: **implemented, disabled by default, NOT activated.** Owner ruling
2026-12-19 (revised): Claude instead of Google Gemini as the optional
provider behind the provider-independent AI architecture. No paid usage,
charges, credential provisioning, or private-data transmission is authorized
by this brief. Activation requires fresh explicit owner approval after
reviewing pricing, data handling, and spending limits below.

Research date: 2026-12-19, official Anthropic sources:
pricing https://platform.claude.com/docs/en/about-claude/pricing ·
retention https://platform.claude.com/docs/en/manage-claude/api-and-data-retention ·
rate limits https://platform.claude.com/docs/en/api/rate-limits

## Pricing (USD per 1M tokens, standard, global routing)

| Model                                   | Input | Output | Notes                                                                         |
| --------------------------------------- | ----: | -----: | ----------------------------------------------------------------------------- |
| Claude Haiku 5.5 (prompts ≤100K tokens) | $0.10 |  $0.50 | >100K: $0.50 / $2.50                                                          |
| Claude Sonnet 5.5                       | $2.00 | $10.00 | speed/intelligence balance                                                    |
| Claude Opus 5.5                         | $4.00 | $20.00 | long-running agentic work                                                     |
| Claude Fable 5.2                        | $8.00 | $40.00 | **Covered Model: mandatory 30-day retention — do not use for household data** |
| Claude Haiku 4.5 (legacy)               | $1.00 |  $5.00 |                                                                               |
| Claude Sonnet 4.6 (legacy)              | $3.00 | $15.00 |                                                                               |

Batch API: 50% discount on input/output (but Batch is not ZDR-eligible;
29-day retention — not for household data). Prompt caching: writes
1.25x (5-min) / 2x (1-hour) base input, reads 0.025x–0.1x. US-only
inference (`inference_geo: "us"`): 1.1x multiplier. Newer tokenizer
(Claude 4.7+) produces ~30% more tokens for the same text — re-measure
estimates. Prices exclude tax and may change; re-check before activation.

**Recommended model: Claude Sonnet 5.5** for portfolio explanations
(quality where figures are cited), Haiku 5.5 as the cheap option for
classification/routing. Model is caller-chosen in config, never defaulted
in code. Avoid Fable/Mythos (Covered Models) for household data.

Illustrative envelope (assumptions stated, not a quote): 200 explanations
/month at ~4K input + 1K output tokens on Sonnet 5.5 ≈ 0.8M input ($1.60)

- 0.2M output ($2.00) ≈ **$3.60/month**. Suggested starting envelope:
  **USD 5/month** hard limit, reviewed after one month of usage records.

## Data handling / retention / training

- Retained API data is **never used for model training without express
  permission** (Anthropic retention docs; Commercial Terms bar training on
  API content by default; opt-ins are explicit programs/feedback).
- Conversation content (prompts/outputs) is **not retained by default** on
  the Claude API, except Covered Models (Fable/Mythos 5.x) which require
  30-day retention and override ZDR. Standard commercial policy also
  describes backend auto-deletion within 30 days; flagged content may be
  retained longer (trust-and-safety/legal).
- **Zero Data Retention (Legacy ZDR)** available by arrangement via
  Anthropic sales, per organization; Messages/Token Counting eligible;
  Batch, Files, Code Execution and similar storage features excluded.
  PFO OS would use Messages only. ZDR is an enterprise arrangement — do
  not assume it for a household account; activation decision must accept
  standard retention explicitly or obtain ZDR first.
- Data residency: first-party API is global by default; US-only inference
  costs 1.1x. Workspace data at rest is US.
- Never send: credentials, account numbers, or raw statements. PFO OS
  sends only cited deterministic facts already computed locally, and the
  research fabrication/citation guard rejects any number absent from
  supplied facts before output is presented or persisted.

## Rate and spending limits

- Organization tiers (Evaluation for new orgs, then Start/Build/Scale/
  Custom) carry monthly spend caps: Start $500, Build $1,000,
  Scale $200,000, Custom none. At cap, usage pauses until next month.
- Per-model rate limits (RPM / input TPM / output TPM) are far above
  household need (Start tier Sonnet/Haiku/Opus 5.5: 4,000 / 2,000,000 /
  400,000). Confirm actual tier/limits in Console at activation.
- **Required Console settings before activation:** set a user-configurable
  spend limit at or below the approved envelope (suggested USD 5/month),
  workspace limit likewise, billing alerts on. The in-code
  `monthlySpendLimitUsd` gate records the approved limit and refuses to
  call without one, but Anthropic-side caps are the enforceable ceiling.

## API key handling

- Key created in Claude Console, scoped to a dedicated workspace where
  possible, stored only in the operator environment (env var name in
  config, default `ANTHROPIC_API_KEY`), read transiently at call time,
  never in config files, source control, logs, or persisted records.
- Rotation: create new key, update env, revoke old; revoke immediately on
  suspected exposure. Health checks never probe the API (no charge).

## Direct API vs Amazon Bedrock

|               | Direct Claude API                  | Amazon Bedrock                                                  |
| ------------- | ---------------------------------- | --------------------------------------------------------------- |
| Processor     | Anthropic                          | AWS (cloud provider is data processor)                          |
| Billing       | Anthropic Console, tier spend caps | AWS bill, Bedrock pricing page; regional endpoints +10% premium |
| Auth          | API key (env)                      | AWS IAM/SigV4 credentials                                       |
| Retention/ZDR | Anthropic arrangements above       | AWS/Bedrock compliance docs govern                              |
| PFO OS state  | Implemented, gated, disabled       | Existing adapter remains **configuration-only**, unchanged      |

Recommendation: direct API for household scale (simpler key handling,
Console spend caps); Bedrock only if AWS billing/IAM/regional routing
becomes a requirement, as a separate owner decision.

## Implementation gates (already in code)

1. `ownerApprovedActivation` explicitly true (default off).
2. Positive `monthlySpendLimitUsd` recorded.
3. Key present in named env var at call time.
   Endpoint host pinned to `api.anthropic.com`; credential-like config keys
   refused; output advisory and fabrication-guarded downstream.

## Activation checklist (requires fresh owner approval)

1. Owner approves model (recommended Sonnet 5.5), monthly envelope
   (suggested USD 5), and standard-retention acceptance (or ZDR obtained).
2. Create Console organization/workspace; set spend limit + alerts.
3. Provision key into operator env only; never into repo/config.
4. Set config: model, `ownerApprovedActivation: true`,
   `monthlySpendLimitUsd` = approved envelope.
5. First call: synthetic non-household prompt only; verify usage record
   and Console cost; then enable for cited-facts explanations.
6. Review after one month: actual spend, output quality, retention stance.
