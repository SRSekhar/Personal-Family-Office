Exact reviewed commit `69198be24636315e3bd3a2e07ea219b3988f807d`. Windows Node 22.19.0, pnpm 11.25.0, TZ=Asia/Calcutta. Audit only.

No Critical finding demonstrated. One High confirmed issue is the aggregate strategy constraint breach. Severity is current independently supported impact, not inherited audit labels.

## A01-C01-01

Severity — Medium. Classification — C — capability gap.

Exact location — `tsconfig.base.json:12` at the pin.

Observed — Dashboard remains JavaScript outside the declared TypeScript compilation. Change-risk limitation, Medium.

Reproduce — Structural inspection. For structural findings inspect the cited branch directly.

Expected — Require frontend/server type coverage without changing runtime semantics.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Require frontend/server type coverage without changing runtime semantics.

## A01-C01-02

Severity — Medium. Classification — C — capability gap.

Exact location — `scripts/dashboard/serve.mjs:17` at the pin.

Observed — Server imports generated packages and has no independent app manifest. Build-order dependency persists, Medium.

Reproduce — Import and build-order inspection. For structural findings inspect the cited branch directly.

Expected — Declare build dependencies and verify clean startup.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Declare build dependencies and verify clean startup.

## A01-C03-01

Severity — Medium. Classification — D/E — coverage gap or limitation.

Exact location — `packages/reports/tests/InvestmentLedgerReconciliationReport.test.ts:133` at the pin.

Observed — Split, bonus, corrections and genuine oversells pass. Required merger fixture was not found or independently executed. Partial delta verified only.

Reproduce — Reconciliation and ledger suites executed, source inspected. For structural findings inspect the cited branch directly.

Expected — Supply supported merger contract and independent golden fixture before closing entire scenario.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Supply supported merger contract and independent golden fixture before closing entire scenario.

## A01-C05-02

Severity — Medium. Classification — A — source-confirmed or reproduced.

Exact location — `packages/backtesting/src/terminal-valuation.ts:14` at the pin.

Observed — Hybrid terminal valuation still combines settled cash with last decision-visible closes or fills. Disclosure exists. Timing distortion remains under existing policy. Medium research limitation.

Reproduce — Executed terminal simulation cases and source inspection. For structural findings inspect the cited branch directly.

Expected — Owner OD-05 decision required before changing terminal convention.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Owner OD-05 decision required before changing terminal convention.

## A01-C05-03

Severity — High. Classification — A — source-confirmed or reproduced.

Exact location — `packages/backtesting/src/strategy-definition.ts:669` at the pin.

Observed — maxPositions=1 and maxExposureFraction=.5 with 1,000,000 paise cash emitted two buys of 45 at 110, total 990,000 paise and two positions. High research correctness defect.

Reproduce — Independent two-instrument strategy probe. For structural findings inspect the cited branch directly.

Expected — Accumulate proposed exposure within evaluation and account for pending reservations under approved policy.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Accumulate proposed exposure within evaluation and account for pending reservations under approved policy.

## A01-C05-04

Severity — Medium. Classification — D/E — coverage gap or limitation.

Exact location — `packages/backtesting/src/decision-time-projection.ts:705` at the pin.

Observed — Nonmember gate remains. An independent complete delisting fixture was not executed. Survivorship limitation suspected, not newly reproduced.

Reproduce — Point-in-time source and existing failure-test review. For structural findings inspect the cited branch directly.

Expected — Exercise entry, exit, suspension and missing-data intervals with explicit terminal handling.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Exercise entry, exit, suspension and missing-data intervals with explicit terminal handling.

## A01-C09-02

Severity — Medium. Classification — C — capability gap.

Exact location — `packages/automation/src/durable-automation.ts:2080` at the pin.

Observed — Only explicit API/runtime tick paths found. No autonomous timer demonstrated. Missing capability, Medium, not permission to activate it.

Reproduce — Repository call-site search. For structural findings inspect the cited branch directly.

Expected — Keep timer activation behind reviewed concurrency and owner gates.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Keep timer activation behind reviewed concurrency and owner gates.

## A01-C09-03

Severity — Medium. Classification — A — source-confirmed or reproduced.

Exact location — `.github/workflows/parallel-agent-scheduler.yml:27` at the pin.

Observed — Scheduled jobs are excluded by predicate, but qualifying pushes and manual dispatch remain eligible. Live disablement unverified. Medium conditional operational risk.

Reproduce — Workflow event predicate inspected. For structural findings inspect the cited branch directly.

Expected — Independently verify protected pause configuration and worker entry gates.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Independently verify protected pause configuration and worker entry gates.

## A01-C10-01

Severity — Medium. Classification — A — source-confirmed or reproduced.

Exact location — `apps/dashboard/styles.css:5` at the pin.

Observed — 63 sidebar links visible in desktop grid, display none at 680 and 375. No replacement navigation established. Medium accessibility/product defect.

Reproduce — Headless Chromium widths 1280, 680, 375. For structural findings inspect the cited branch directly.

Expected — Provide keyboard-accessible mobile navigation and test focus and destinations.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Provide keyboard-accessible mobile navigation and test focus and destinations.

## A01-C10-02

Severity — Medium. Classification — D/E — coverage gap or limitation.

Exact location — `scripts/dashboard/committee-automation-service.mjs:1` at the pin.

Observed — No complete UI-to-API journey for all committee, automation, watchlist and provenance surfaces was executed. Cannot certify entire API-only claim from string search.

Reproduce — Frontend and API source search plus unconfigured server smoke. For structural findings inspect the cited branch directly.

Expected — Map each capability to a runnable operator journey and explicit missing states.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Map each capability to a runnable operator journey and explicit missing states.

## A01-C10-03

Severity — Low. Classification — C — capability gap.

Exact location — `apps/dashboard/index.html:2026` at the pin.

Observed — Paper creation and strategy controls expose JSON textareas. Missing guided creation capability, Low.

Reproduce — Markup and rendered page inspected. For structural findings inspect the cited branch directly.

Expected — Add schema-aware forms while preserving validation and expert import.

Coverage — existing suites were executed in the full run. Direct independent probe exists for C05-03, browser probe for C10-01. Source-only and blocked findings have no additional runtime reproduction claimed.

Recommendation — Add schema-aware forms while preserving validation and expert import.

## WIN-ACCEPT — Medium, environmental and operational acceptance gap

The full Windows run passed 4,497 tests and failed 18 across 12 files, with one unhandled ECONNRESET. See tests.log. Mode-bit assertions observed 0666 instead of 0600, native separators differed, /tmp fixtures failed before auth validation, and SIGINT child termination returned no numeric exit code. These do not establish an authentication bypass or readable private files. Windows ACL authorization was not independently certified. server-audit.mjs:84 marks a directory-backed sink ready after an empty append, while server-audit.test.mjs:82 expects rejection. Recommend verify real file type, native temporary fixtures, ACL-based privacy and supported shutdown semantics. Never merely suppress failing assertions.
