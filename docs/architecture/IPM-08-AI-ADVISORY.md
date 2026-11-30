# IPM-08 — AI Advisory Layer and Historical-Data Validation Hardening

- **Status:** Proposed design; implemented in `packages/backtesting/src/ai-advisory.ts` and `packages/backtesting/src/market-data-validation.ts` (26 synthetic-fixture tests, full package suite green — see §7). No live provider is connected and no provider credential exists anywhere in the implementation.
- **Date:** 2026-11-30
- **Scope:** NSE daily OHLCV datasets and the advisory-only research layer. No provider integration, no live market data, no trade execution, no dashboard or ledger change.
- **Related:** `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md`, `docs/architecture/IPM-08-BACKTESTING-ACCEPTANCE.md` (DATA-001–DATA-012), `packages/backtesting/README.md`.

## 1. What this increment does

Two independent pieces, both fail-closed and both testable without any network or credential:

1. **Historical-data validation hardening** (`market-data-validation.ts`): a reporting layer over imported datasets. It detects duplicate/missing sessions, invalid OHLC relationships, instrument/currency mismatch, future-dated data and incomplete coverage, and reports every defect with an explicit reason. It never synthesizes a missing price or session.
2. **Provider-independent AI advisory layer** (`ai-advisory.ts`): a small provider interface plus a deterministic local provider and config-only adapters for AWS Bedrock and Claude. Every output is labelled advisory, carries its data provenance and limitations, and contains no recommendation unless a future connected provider is explicitly approved. The layer never executes trades, never mutates financial records and never fetches live market data.

## 2. Historical-data validation hardening

### 2.1 API

- `validateHistoricalDataset(dataset, { asOf }) → MarketDataValidationReport`. Non-throwing for defective data: defects are returned, not raised. It throws only for a malformed `asOf` option.
- `validateDatasetSetConsistency(datasets) → CrossDatasetValidationReport`: mixed currency, interval, market timezone or adjustment basis across a set, and duplicate dataset ids, are reported — never reconciled.
- Report fields: `valid` (true when there is no `error` defect), `checkedAt`, `expectedSessionCount` / `observedSessionCount`, `missingSessions`, `duplicateSessions`, `unexpectedSessions`, `defects[]`, `summary`. Every summary states that no prices or sessions were synthesized.

### 2.2 Defect classes

| Code | Severity rule | Reason recorded |
|---|---|---|
| `duplicate-session` | error | Session end (or instrument/interval/start key) observed more than once; never deduplicated by choosing first/last. |
| `missing-session` | error when coverage is `complete`, warning otherwise | Expected session end with no bar; the gap is named, never filled. |
| `unexpected-session` | error | Observed bar end not on the expected schedule; never relabelled to fit. |
| `invalid-ohlc` | error | Non-finite/non-positive price, or high < max(open, close, low) / low > min(open, close, high) / high < low. |
| `invalid-bar-window`, `invalid-volume` | error | endAt ≤ startAt; negative/non-finite volume. |
| `instrument-mismatch`, `currency-mismatch`, `interval-mismatch`, `adjustment-basis-mismatch`, `timezone-mismatch` | error | Any bar disagreeing with its dataset on instrument, currency, interval, adjustment basis or timezone. Mixed currencies are never converted. |
| `future-dated-data` | error (bars/dataset recording), warning (coverage ending after the reference time) | Any bar timestamp or dataset `recordedAt` after `asOf`. |
| `incomplete-coverage`, `bar-outside-coverage`, `invalid-coverage-window`, `invalid-expected-schedule` | error/warning per §2.3 | Coverage status other than `complete`, bars outside the window, inverted window, empty/duplicated/non-increasing expected schedule. |
| `missing-availability`, `availability-before-bar-end`, `recorded-before-available`, `recorded-after-dataset` | error for `per-observation` datasets, warning otherwise (missing only) | Availability is retained as unknown and never substituted with bar end, retrieval or import time. |
| `unsorted-bars`, `empty-dataset`, `malformed-dataset` | error | Non-increasing bar order; no bars; non-object input. |
| `contract-violation` | error | The strict throwing validator in `validation.ts` failed; its message is recorded verbatim. |
| `cross-dataset-mismatch` | error | Cross-dataset interval/timezone/adjustment-basis disagreement or duplicate dataset id. |

### 2.3 Design decisions

- **Reporting, not repair.** There is no function in the module that produces bars. A caller that wants a usable dataset must re-import corrected source data or exclude the affected sessions from a run; that decision is the caller's, made with the report in hand.
- **The expected schedule is the authority.** Completeness is judged against the dataset's own explicit `coverage.expectedBarEndAt` (which must come from a reviewed calendar). Weekdays, exchange holidays and missing sessions are never inferred — the importer contract already forbids that, and this layer does not reintroduce it.
- **Reuse, not re-implementation.** `validateBacktestDataset()` from `validation.ts` is called read-only inside a try/catch; a failure becomes one `contract-violation` defect while the granular checks still run, so one report can name several defect classes instead of stopping at the first failure. `validation.ts` was not edited.
- **Severity follows the claim.** A missing session is an error only when the dataset claims `complete` coverage; a `partial`/`unknown` dataset that is missing a session is honestly incomplete (warning), not silently wrong. Likewise a missing `availableAt` is an error only for `per-observation` datasets.
- **Deterministic reference time.** Future-dated checks compare against an explicit `asOf` when supplied (tests and audits must supply one); the default is wall-clock now and is a convenience, not a knowledge-time claim.

## 3. AI advisory layer

### 3.1 Contract

```ts
interface AiAdvisoryProvider {
    readonly id: string;
    readonly kind: 'local' | 'bedrock' | 'claude';
    readonly model?: string;
    describe(): string;
    advise(request: AdviseRequest): AdviseResponse;
}
```

- `AdviseRequest`: a research `question`, a `PortfolioSnapshot` (holdings with quantity/currency and optional evidenced cost basis / as-of close, plus optional cash), an `AdvisoryDataProvenance` (non-empty `datasetIds` and `sourceNames`, coverage window, `recordedAtCutoff`, `limitations`), an `asOf` advice time, and optional evidenced `suppliedCloses` series.
- `AdviseResponse`: `advisory: true` always, `providerId`/`providerKind`/`model`, `status: 'available' | 'unavailable'`, the echoed question, `summary`, `findings`, `roleOutputs`, `noRecommendation`, `limitations`, the echoed `provenance`, `generatedAt` (stamped with the request `asOf`, never wall-clock time, so responses are deterministic), and the `ADVISORY_DISCLAIMER`.
- Request validation is fail closed (`validateAdviseRequest`, `RangeError`): empty question, missing portfolio, duplicate holding, non-positive quantity, unsupported currency, empty provenance, non-canonical timestamps, coverage end ≤ start, `recordedAtCutoff` after `asOf`, or a close series for an instrument with no holding all reject the request instead of producing ungrounded advice.

### 3.2 Providers

| Provider | Behaviour |
|---|---|
| `local-deterministic` (`createLocalAdvisoryProvider`, `createAdvisoryProvider('local')`) | Deterministic: same request, same response. Summarises only the supplied portfolio and provenance, runs the pure research roles (§3.3), and always returns `noRecommendation: true`, `status: 'available'`. No valuation, forecast or recommendation is included. |
| Bedrock (`createBedrockAdvisoryProvider`) | Config-only: `{ endpoint (HTTPS), region, modelId }`. Construction validates the config and fails closed when it is missing or incomplete. `advise()` returns `status: 'unavailable'`, empty findings, `noRecommendation: true` — it never makes a network call. |
| Claude (`createClaudeAdvisoryProvider`) | Config-only: `{ endpoint (HTTPS), model }`. Same fail-closed contract as Bedrock. |

### 3.3 Research roles (pure functions over supplied data)

`runResearchRoles(request)` implements the TradingAgents / OpenBB idea of role-specialised research — parallel analyst roles, a bull/bear debate pair, and an independent risk check — as pure functions, without copying any of their code and without their execution path. The structure is adapted; the behaviour is PFO's own: each role reports only what the supplied evidence supports and names what it cannot assess.

| Role | What it does with supplied data only |
|---|---|
| `fundamentals-analyst` | Reports that no fundamental assessment can be made: no financials/filings were supplied, and price datasets alone do not support one. |
| `technicals-analyst` | Computes first-to-last direction and percentage change from an explicitly supplied close series; with no series supplied it reports itself unavailable. The direction is a description, not a forecast, and no other indicator is computed. |
| `risk-analyst` | Concentration by supplied quantity share (labelled as quantity share, never presented as value share — no valuation is computed here), and counts holdings without an evidenced cost basis. |
| `bull-researcher` | States that a bull case cannot be evidenced from the supplied data alone and what evidence it would require. |
| `bear-researcher` | Lists bear risks that follow from the supplied data itself: the recorded provenance limitations and any recorded gaps/incomplete coverage. |
| `devils-advocate` | Challenges the advice itself: survivorship bias, stale coverage, look-ahead in the supplied datasets and missing corporate-action evidence would each invalidate it, and none is checked by this layer. |

There is deliberately **no trader role and no fund-manager/approver role**: this layer stops at research, so there is no step that could turn advice into an order. A question that asks for execution ("buy…", "place the order") is answered advisory-only and gains an explicit limitation stating that no order was placed and none was attempted.

### 3.4 What the layer never does

- Never executes a trade or places an order; there is no order, broker or execution type anywhere in the module.
- Never mutates a financial record; it takes a snapshot as input and returns a response object.
- Never fetches live market data; there is no `fetch`, HTTP client, provider SDK or network import, and no new dependency was added.
- Never invents a price, a valuation, a forecast or a recommendation. The local provider computes no valuation even when an as-of close is supplied; the technicals role's only arithmetic is first-to-last change on supplied closes.
- Never holds a credential. There is no API-key/secret/token field in any config type. A config object containing a credential-like key (`apiKey`, `secret`, `token`, `accessKey`, `password`, `credentials`, …) or any unknown key is rejected at construction. Credentials, if a live provider is ever approved, must be supplied through the platform's secure credential flow at call time by a future integration — never stored in code or in this config.

## 4. What is NOT decided here (open decisions)

These need the owner's explicit decision; none is assumed or defaulted:

1. **Whether any live provider is used at all, and which one.** Bedrock and Claude adapters are config boundaries only. Connecting either requires owner approval of the provider, the model, the endpoint and the cost, plus a secure-credential arrangement. Until then both adapters are unconnected by design.
2. **Provider credentials.** No credential storage, retrieval or rotation exists in this layer. The owner must approve the credential flow before any live integration is built.
3. **Whether advisory output may ever contain a recommendation.** Today every response is `noRecommendation: true`. A future connected provider that returns a recommendation would need a separate review of its grounding, labelling and disclosure — it is not enabled by adding a config.
4. **Valuation and risk metrics in advice.** The layer deliberately computes no portfolio value, return or risk metric. Adding any of those requires evidenced prices for every holding and a reviewed definition, like the backtesting metrics in `benchmark-metrics.ts`.
5. **Fundamentals/news/sentiment evidence.** The fundamentals, news and sentiment roles cannot function until evidenced sources for those inputs exist with provenance and licensing reviewed. Supplying them is a separate data decision, not an advisory-layer default.
6. **Dashboard or user-facing exposure.** The layer is a library boundary. Exposing it in the dashboard needs a separate decision about who may ask, what is logged, and how the advisory label and limitations are displayed.

## 5. Limitations

- The validation layer can only check what the dataset asserts: an expected schedule that itself omits a real trading session cannot be detected here — the schedule's correctness is the reviewed calendar's responsibility.
- The advisory layer cannot detect survivorship bias, look-ahead, or missing corporate-action evidence in the supplied data; the devil's-advocate role states this as a limitation on every response, and the bear role surfaces only limitations the caller recorded.
- The local provider is descriptive only. It is useful for tests, offline use and provenance plumbing, not as investment research.
- Remote adapters return `unavailable` until a live integration is built and approved; they are not a degraded form of advice.

## 6. Files

- `packages/backtesting/src/market-data-validation.ts` — validation hardening (new).
- `packages/backtesting/src/ai-advisory.ts` — advisory layer (new).
- `packages/backtesting/src/index.ts` — exports for both modules only.
- `packages/backtesting/tests/market-data-validation.test.ts` — 15 tests (new).
- `packages/backtesting/tests/ai-advisory.test.ts` — 11 tests (new).
- `packages/backtesting/README.md` — one short section (added).
- `packages/backtesting/src/validation.ts` — reused read-only, not edited. No other file touched.

## 7. Verification (2026-11-30, worktree `mission/market-data-ai`)

- `./node_modules/.bin/vitest run packages/backtesting`: **16 test files, 245 tests, all passed** (baseline 219; +15 market-data-validation, +11 ai-advisory).
- `tsc -p tsconfig.json --noEmit` in `packages/backtesting`: clean. Note: the worktree had never built the workspace dependencies, so the first typecheck failed with pre-existing TS6305 errors on untouched files (`contracts.ts`, `validation.ts`, `simulation.ts`, …) for missing `dist` outputs; building `models`, `market-data` and `calculators` with the repo's own `tsc -b` resolved those, and the remaining errors were two real TS4111 index-signature errors in the new advisory file, fixed before the clean run.
- `eslint` on the two new source files, the index edit and both new test files: clean.
- No network calls were made by any test; no credentials exist in code (asserted in tests for the provider configs).
