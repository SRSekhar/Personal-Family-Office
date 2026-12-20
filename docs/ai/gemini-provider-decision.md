# Google Gemini provider — decision brief (activation NOT approved)

Status: **implemented, disabled by default, not activated.** Owner ruling
2026-12-19 approved research and implementation of Gemini as an optional
provider behind the provider-independent AI architecture, and explicitly
withheld approval of paid API usage and charges until pricing, data
handling and spending limits are presented. This brief is that
presentation. No API key exists in this repository, no call has been
made, and no charge has been incurred.

Research date: 2026-12-19. Prices and terms change; re-verify against
the official sources below before any activation decision.

## What is implemented

- `packages/ai` provider kind `gemini`
  (`createGeminiAiProvider`), behind the same `AiProvider` contract,
  enablement allow-list, sensitive-prompt rejection, retry/timeout and
  usage-ledger machinery as every other provider.
- Triple fail-closed gate before any network attempt:
    1. `ownerApprovedActivation: true` must be set explicitly
       (default `false` — the provider then refuses with
       `provider-unavailable`, makes no network call, incurs no charge);
    2. `monthlySpendLimitUsd` must record a positive owner-approved
       monthly spend limit;
    3. the API key must be present at call time in the named
       environment variable (`keyEnvVar`, default `GEMINI_API_KEY`).
       The key is never accepted in config (credential-like config keys
       are rejected), never stored on the provider, never returned,
       described, health-checked or logged.
- Endpoint host pinned to Google's official
  `generativelanguage.googleapis.com` (HTTPS); a config pointing
  elsewhere is refused so a key or household prompt cannot be sent to
  a third party by misconfiguration.
- Every request sends top-level `store: false`, opting out of the
  per-project request log copy (see Data handling).
- Health checks never call the API (a probe would incur charge and
  transmit data); they report configuration state only.
- `packages/research` knows kind `gemini` as configuration-only /
  disabled by default, and commentary from any Gemini port must still
  pass the existing fabrication/citation guard (every cited fact must
  exist; every number must already be in the supplied deterministic
  facts/assumptions) before it can be shown. Output remains advisory
  only; there is no execution path.
- Tests stub `fetch`; no test performs network access or transmits
  private financial data.

## Models and pricing (official pricing page, Standard tier)

Paid-tier list prices, USD per 1M tokens; output includes thinking
tokens. Selected text models relevant to advisory explanation:

| Model                    | Free tier | Input | Output | Notes                                                                   |
| ------------------------ | --------- | ----: | -----: | ----------------------------------------------------------------------- |
| `gemini-3.1-flash-lite`  | Yes       | $0.25 |  $1.50 | Cheapest current general text model; recommended candidate if activated |
| `gemini-4-hydrogen`      | Yes       | $1.50 |  $7.50 | Everyday/agentic tier                                                   |
| `gemini-3.1-pro-preview` | No        | $2.00 | $12.00 | Prompts ≤200k tokens; $4.00/$18.00 above                                |
| `gemini-4-neon`          | No        | $3.00 | $15.00 | Frontier tier                                                           |
| `gemini-4-carbon`        | No        | $4.00 | $20.00 | Most capable reasoning tier                                             |

Batch/Flex variants are roughly half of Standard; Priority is higher.
Grounding with Google Search/Maps is priced separately (5,000 free
requests/month shared across Gemini 3+ models, then $14 per 1,000
requests, daily cap applies) and is **not** used by this integration.
Context caching is not used. A scheduled change on 2027-01-12 makes
cache writes on Gemini 4 models cost 1.25× base input rate; irrelevant
while caching stays unused, noted for completeness.

Illustrative cost at `gemini-3.1-flash-lite` paid rates: one
explanation with ~2,000 input and ~500 output tokens costs about
$0.00125. Even 1,000 such explanations/month is about $1.25/month
before tax/FX. These are arithmetic illustrations from the list
prices above, not quotes.

## Data handling (the decisive constraint)

- **Free / unpaid tier: unsuitable for household financial data.**
  Content is used to improve Google's products, and human reviewers
  may read it. The pricing page states this per model ("Used to
  improve our products: Yes" on Free, "No" on Paid). PFO OS must
  never send private financial information on the free tier.
- **Paid tier** (Cloud project with active billing): prompts and
  responses are **not** used to improve Google's products, under
  Google's processor data-processing terms. This is the only tier
  that could ever be approved for household data.
- **Retention even on paid:** prompts/responses are logged for a
  limited period for abuse monitoring (Google's monitoring policy
  states 55 days); this cannot be opted out of on the Gemini
  Developer API. Separately, since 2026-10-26 new paid projects store
  Generate Content requests in project logs by default (55 days,
  configurable to 7/14/28); this integration opts out per request
  with `store: false`, and the project toggle should also be turned
  off in AI Studio before activation. Grounding with Search/Maps
  stores prompts/context/output for 30 days with no opt-out — not
  used here. Guaranteed zero data retention is not offered on the
  Developer API; Google directs such workloads to Vertex AI /
  Gemini Enterprise Agent Platform.
- Consequence for the owner decision: activation means accepting
  that explanation prompts (deterministic household figures) leave
  the host, are processed by Google under paid terms, and are
  retained for abuse monitoring (~55 days) even with `store: false`.
  If that is unacceptable, Gemini stays disabled and local/Ollama
  remain the providers. Nothing in this implementation weakens that
  choice: the gate defaults off.

## Rate and spending limits

- Rate limits are per Google Cloud project (not per API key), across
  requests/minute, input tokens/minute and requests/day; daily quotas
  reset at midnight Pacific. Per-model numbers are shown in AI
  Studio for the project; published limits are not guaranteed.
- Usage tiers (billing account level): Free; Tier 1 on linking an
  active billing account (Prepay: at least $5 added) with a **$250
  monthly billing cap** and a **$10 rolling 10-minute spend limit**;
  Tier 2 ($100 paid/added) $2,000/month and $200/10 min; Tier 3
  ($1,000) $20,000–$100,000+/month and $200/10 min. Hitting the
  monthly cap pauses service for all linked projects until the 1st
  of the next month. A lower per-project monthly spend cap can be set
  in AI Studio (experimental; small billing-delay overages possible).
- Recommended activation envelope, if approved: dedicated project,
  Prepay with a small balance and **auto-reload off**, per-project
  monthly spend cap set to the owner-approved limit (suggested
  starting point: USD 5/month), `gemini-3.1-flash-lite`, project
  request logging off, key restricted to the Gemini API, key supplied
  only via environment variable on the host, never in the repo,
  dashboard bundle, backup or logs. Standard API keys were scheduled
  for rejection from September 2026 in favour of authorization keys;
  create an authorization key.

## Activation checklist (requires fresh explicit owner approval)

1. Owner approves: model, monthly spend limit (USD), paid-tier data
   handling incl. ~55-day abuse-monitoring retention, and the
   dedicated-project envelope above.
2. Owner creates the Google Cloud project + billing (Prepay, no
   auto-reload), sets the per-project spend cap, turns off Generate
   Content logging, creates a restricted authorization key.
3. Key placed in the host environment (`GEMINI_API_KEY` or the
   configured `keyEnvVar`); never committed.
4. Config sets `ownerApprovedActivation: true` and
   `monthlySpendLimitUsd` to the approved limit, and the AI
   enablement allow-list adds `gemini` for the approved purposes.
5. First live call uses synthetic data only; verify usage/cost in
   the ledger and AI Studio before any household figure is sent.

Until every step is approved and done, the provider remains disabled
and fail-closed.

## Sources (official, read 2026-12-19)

- Gemini Developer API pricing:
  https://aistudio.google.com/docs/pricing?hl=id
  (per-model prices, free-vs-paid "used to improve our products",
  grounding prices, 2027-01-12 cache-write change; terms, rate-limit
  and billing pages linked from there)
- Using Gemini API keys (environment-variable handling,
  standard→authorization key transition):
  https://ai.google.dev/tutorials/setup?authuser=7
- Gemini API function-calling/REST reference (endpoint shape,
  `x-goog-api-key` header, `generateContent`):
  https://ai.google.dev/gemini-api/docs/generate-content/function-calling?authuser=6

Data-retention, tier-cap and spend-limit figures above are as stated
in Google's terms/billing/rate-limit documentation linked from the
pricing page and corroborated across current summaries of those
official pages on the research date; re-verify in AI Studio for the
actual project before activation, since Google states published
limits are not guaranteed.
