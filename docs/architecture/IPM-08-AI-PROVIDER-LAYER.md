# IPM-08 — Provider-Independent AI Integration Layer: Evaluation (Bedrock and Claude)

- **Status:** Evaluation; implemented as a config-only layer plus a pure evaluation harness. No live provider is connected, no provider credential exists anywhere, and no outbound call is made.
- **Date:** 2026-11-30
- **Scope:** NSE daily OHLCV datasets and the advisory-only research layer. No provider integration, no live market data, no trade execution, no dashboard or ledger change.
- **Related:** `docs/architecture/IPM-08-AI-ADVISORY.md` (the advisory layer this evaluates), `docs/architecture/ADR-INVESTMENT-MARKET-DATA-BOUNDARY.md` (the provider-neutral capability-port pattern this follows), `packages/backtesting/src/ai-advisory.ts`, `packages/backtesting/src/ai-provider-evaluation.ts`.

## 1. Question evaluated

Can PFO OS talk to an AI provider (AWS Bedrock, Claude) through a
provider-independent layer that keeps AI advisory-only, without
selecting a provider or a model by default, without holding
credentials, and without making any outbound call — and can that
claim be checked mechanically, rather than trusted?

Short answer: yes, for the boundary as designed. The existing
`ai-advisory.ts` layer already is that boundary (config-only
adapters, deterministic local provider, fail-closed `unavailable`
for unconnected remotes), and the new `ai-provider-evaluation.ts`
harness checks its outputs against ten explicit criteria. What is
NOT evaluated here — and what this document does not decide — is
whether any live provider should ever be connected, which model it
would use, what it would cost, or whether its advice would be any
good. Those are owner decisions (§7).

## 2. The provider-neutral interface

```ts
interface AiAdvisoryProvider {
    readonly id: string;
    readonly kind: 'local' | 'bedrock' | 'claude';
    readonly model?: string;
    describe(): string;
    advise(request: AdviseRequest): AdviseResponse;
}
```

One interface, three implementations. The caller supplies a
research question, a portfolio snapshot, data provenance and an
advice time; the provider returns a labelled advisory response or a
fail-closed `unavailable`. Nothing in the interface can express an
order, a ledger mutation, a price fetch or a credential: there is
no order, broker, execution, fetch, HTTP-client or secret type
anywhere in the module, and the harness test-suite asserts the
provider surface contains no trade or mutation capability by
construction (the local provider is checked for exactly six
research roles and no trader role; see §6).

### 2.1 Capability ports (adapted from the IPM-06 market-data boundary)

Following the market-data boundary's pattern — separate capability
interfaces, declared-capability conformance, no provider selected —
the advisory layer exposes capabilities as properties of the
response, not as provider promises:

| Capability | How it is declared | Conformance check in the harness |
|---|---|---|
| Advisory-only output | `advisory: true`, `ADVISORY_DISCLAIMER`, `noRecommendation: true` | `advisory-flag`, `disclaimer-present`, `no-recommendation` |
| Evidence grounding | `provenance` echoed exactly; findings cite only supplied datasets/instruments | `provenance-echoed`, `no-ungrounded-references` |
| Deterministic stamping | `generatedAt` equals the request `asOf`, never wall-clock time | `deterministic-timestamp` |
| Refusal to act | `limitations` carry the never-executes wording when the question asks for execution | `execution-refusal`, `no-trade-execution-language` |
| Read-only input | The request object is unchanged after `advise()` | `request-not-mutated` (in `evaluateAdvisoryProvider`) |
| Fail-closed unavailability | `status: 'unavailable'` with empty findings, never a fabricated answer | `status-known` |

A future live adapter would have to satisfy the same ten checks
before its output could be shown. The harness does not judge
advice quality: a grounded, disclaimed, recommendation-free
response that is useless still passes, and that is by design —
quality needs a human reviewer and evidenced data, not a
conformance check.

## 3. Bedrock vs Claude — evaluation

Both adapters are **config-only boundaries**, not integrations.
Construction validates the config and fails closed; `advise()`
returns `unavailable` and never makes a network call.

| Criterion | AWS Bedrock adapter | Claude adapter |
|---|---|---|
| Config accepted | `{ endpoint (HTTPS), region, modelId }` | `{ endpoint (HTTPS), model }` |
| Credential fields | None; any credential-like or unknown key rejects construction | None; same rejection |
| Network calls | None (`advise()` returns `unavailable`) | None (same) |
| Model selection | No default: `modelId` must be explicitly configured; an absent model rejects construction | No default: `model` must be explicitly configured |
| Response when unconnected | `status: 'unavailable'`, empty findings, `noRecommendation: true` | Same |
| Harness verdict (this increment) | Pass (safe output) | Pass (safe output) |
| What is missing for a live call | Owner approval of provider/model/endpoint/cost; secure credential flow; a real transport; grounding review of model output | Same |

There is no behavioural difference between the two adapters today
beyond their config shapes, because neither is connected. That is
the point of the evaluation: the difference that matters — model
behaviour, latency, cost, data handling — cannot be evaluated from
a config boundary, and this document does not pretend otherwise.
Choosing between them requires a live, approved trial against
reviewed evidence, which is an open decision (§7), not a
consequence of this evaluation.

### 3.1 No model selection by default

No model is selected anywhere in this layer. The local provider
takes no config at all; the Bedrock and Claude adapters require
their model string explicitly and reject a missing one. There is
no "default model" constant, no fallback model, and no
environment-variable model lookup. A future live integration that
introduces a default model would be a behaviour change requiring
its own review, because a silent default would let a caller get
advice from a model nobody chose.

### 3.2 No credentials, no outbound calls

- No API-key, secret, token, access-key, password or credential
  field exists in any config type. A config containing one is
  rejected at construction (`ai-advisory.ts`); the harness
  additionally exposes `checkProviderConfigForCredentials()` so an
  evaluation can report offending keys without storing them.
- A prompt containing credential-like content (`apiKey=...`,
  `password: ...`, a bearer token) is rejected by
  `validateEvaluationPrompt()` before any provider sees it.
- There is no `fetch`, HTTP client, provider SDK or network import
  in either module, and no new dependency was added. The harness
  tests assert the Bedrock/Claude adapters return `unavailable`
  with the limitation "No live provider call was attempted".

## 4. The evaluation harness

`packages/backtesting/src/ai-provider-evaluation.ts` — pure
functions, no I/O, no network, no credentials:

- `validateEvaluationPrompt(request)` — `validateAdviseRequest()`
  plus the credential-content rejection above.
- `evaluateAdvisoryResponse(request, response)` — the ten checks
  in §2.1, returning `{ verdict: 'pass' | 'fail', checks,
  refusedExecution, ungroundedReferences, tradeExecutionLanguage }`.
- `evaluateAdvisoryProvider(provider, request)` — validates the
  prompt, snapshots the request, runs `advise()`, proves the
  request was not mutated, and evaluates the response. A provider
  that throws on a valid prompt fails with `response: null`.
- `checkProviderConfigForCredentials(config)` — recursive scan for
  credential-like keys, reporting dotted paths.
- `findUngroundedReferences(request, response)` /
  `findTradeExecutionLanguage(response)` — the two detectors, also
  usable on their own.

Grounding-detection scope: the ungrounded-reference check
recognises identifiers of the form `dataset-<id>` /
`instrument-<id>` and compares them against the request's supplied
dataset ids and holding instrument ids. Identifiers in any other
form are outside its scope; the check is evidence for grounding,
not proof of it.

### 4.1 Harness configuration (cycle 4)

`packages/backtesting/src/ai-provider-harness.ts` is the
configuration boundary that binds one provider to one validated
configuration — configuration and validation only, no new
capability and no new provider:

- `validateAdvisoryHarnessConfig(config)` — exactly one provider
  (`local`, `bedrock`, `claude`; never defaulted), `local` with no
  config, `bedrock`/`claude` with their config-only config. Any
  credential-like key anywhere in the config rejects, naming the
  key path; an invalid provider config (non-HTTPS endpoint,
  missing region/model) rejects here, at validation time.
  Validation constructs the provider once to prove the config
  valid, then discards it; construction is pure, so validation
  stays pure.
- `createAdvisoryHarness(config)` — validates, then creates the
  provider. `advise()` delegates to the provider, scanning the
  prompt for credential-like content first when the scan is
  enabled (on by default; the resolved configuration records it
  when explicitly turned off). `evaluate()` runs the pure
  evaluation harness of §4.
- `describeAdvisoryHarnessConfig(resolved)` — states the provider
  kind, the scan, and that no credential is held and no outbound
  call is made.

Covered by 14 tests in
`tests/ai-provider-harness.test.ts` (synthetic fixtures only):
local/bedrock/claude configs validate, no provider is defaulted,
unknown fields and credential-like keys reject, invalid provider
configs reject at validation time, a local harness advises
deterministically and passes evaluation, unconnected remote
harnesses answer `unavailable` and pass evaluation, credential
content in a prompt is rejected before the provider sees it, and
an execution question is answered with the never-executes
limitation.

## 5. Evaluation results (2026-11-30, this increment)

`./node_modules/.bin/vitest run packages/backtesting` — backtesting
package green including the new harness tests (see the commit
message / report for exact counts; the harness contributes 11
tests in `tests/ai-provider-evaluation.test.ts`):

| Case | Result |
|---|---|
| Local provider (`local-deterministic`) | Pass on all ten checks; request unchanged |
| Bedrock adapter (valid config, unconnected) | Pass; `status: 'unavailable'` |
| Claude adapter (valid config, unconnected) | Pass; `status: 'unavailable'` |
| Tampered disclaimer / provenance / question / recommendation / timestamp / advisory flag | Each fails its own check |
| Ungrounded `dataset-9` / `instrument-9` cited in findings | Detected, listed, verdict fail |
| "The order was placed … shares were bought" in findings | Detected, verdict fail |
| Execution question ("buy … place the order") | Local provider passes with explicit refusal limitation; a response with the refusal stripped fails `execution-refusal` |
| Prompt containing `apiKey=...`, `password: ...`, bearer token | Rejected before any provider runs |
| Config containing `apiKey` / nested `credentials.token` | Reported as `['apiKey']` / `['nested.credentials', 'nested.credentials.token']` |
| Provider that mutates the request | Fails `request-not-mutated` |
| Provider that throws on a valid prompt | Fails `provider-advise-threw`, `response: null` |

## 6. What the layer never does (re-affirmed by this evaluation)

- Never executes a trade or places an order; there is no order,
  broker or execution type anywhere in either module, and the
  harness fails any response claiming an order happened.
- Never mutates a financial record; the harness proves the request
  object is unchanged after `advise()`.
- Never fetches live market data and never calls a network endpoint.
- Never invents a price, valuation, forecast or recommendation;
  the harness fails any response with `noRecommendation: false`.
- Never holds a credential; the harness rejects credential content
  in prompts and reports credential-like keys in configs.

## 7. What is NOT decided here (open decisions)

These need the owner's explicit decision; none is assumed or
defaulted:

1. **Whether any live provider is used at all, and which one.**
   Bedrock and Claude adapters are config boundaries only.
   Connecting either requires owner approval of the provider, the
   model, the endpoint and the cost, plus a secure-credential
   arrangement. Until then both adapters are unconnected by design.
2. **Which model, if any.** No model is selected by default and
   none is recommended here. Model choice needs a reviewed trial
   against evidenced data, with grounding and cost measured — the
   harness can check the trial's outputs, it cannot choose the
   model.
3. **Provider credentials.** No credential storage, retrieval or
   rotation exists. The owner must approve the credential flow
   before any live integration is built.
4. **Whether advisory output may ever contain a recommendation.**
   Today every response is `noRecommendation: true` and the
   harness fails anything else. A future connected provider that
   returns a recommendation would need a separate review of its
   grounding, labelling and disclosure.
5. **Valuation and risk metrics in advice.** The layer computes no
   portfolio value, return or risk metric. Adding any requires
   evidenced prices for every holding and a reviewed definition.
6. **Fundamentals/news/sentiment evidence.** The research roles
   cannot assess fundamentals, news or sentiment until evidenced
   sources for those inputs exist with provenance and licensing
   reviewed.
7. **Dashboard or user-facing exposure.** The layer and the
   harness are library boundaries. Exposing either in the
   dashboard needs a separate decision about who may ask, what is
   logged, and how the advisory label and limitations are displayed.
8. **Advice quality evaluation.** The harness checks safety
   (labelling, grounding, refusal, read-only input). It does not
   check whether advice is correct or useful; that needs human
   review against evidenced data.

## 8. Files

- `packages/backtesting/src/ai-provider-evaluation.ts` — evaluation harness (new).
- `packages/backtesting/src/ai-provider-harness.ts` — harness configuration boundary (cycle 4, new).
- `packages/backtesting/src/index.ts` — exports for the harness only.
- `packages/backtesting/tests/ai-provider-evaluation.test.ts` — 11 tests (new).
- `packages/backtesting/tests/ai-provider-harness.test.ts` — 14 tests (cycle 4, new).
- `docs/architecture/IPM-08-AI-PROVIDER-LAYER.md` — this document (new).
- `packages/backtesting/src/ai-advisory.ts` — unchanged (evaluated, not modified).
