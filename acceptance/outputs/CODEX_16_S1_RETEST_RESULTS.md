Exact reviewed commit `69198be24636315e3bd3a2e07ea219b3988f807d`. Windows Node 22.19.0, pnpm 11.25.0, TZ=Asia/Calcutta. Audit only.

PASS means the stated acceptance condition was verified. FAIL means a standing issue or missing capability remains. BLOCKED means the entire prescribed scenario could not be verified. Expected historical failure never counts as acceptance PASS. All 16 identifiers are accounted for. Five PASS, eight FAIL, three BLOCKED. Thirteen scenarios executed to a verdict, three received partial inspection.

## A01-C01-01 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Structural inspection.

Evidence — `tsconfig.base.json:12`.

Actual — Dashboard remains JavaScript outside the declared TypeScript compilation. Change-risk limitation, Medium.

Expected / acceptance — Require frontend/server type coverage without changing runtime semantics.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C01-02 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Import and build-order inspection.

Evidence — `scripts/dashboard/serve.mjs:17`.

Actual — Server imports generated packages and has no independent app manifest. Build-order dependency persists, Medium.

Expected / acceptance — Declare build dependencies and verify clean startup.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C02-01 — PASS

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — node acceptance/probe.mjs and Xirr.test.ts.

Evidence — `packages/calculators/src/Xirr.ts:220`.

Actual — Original four-flow SIP returned 0.9089674854861292, direct independent NPV residual 2.46e-10. Multi-root and rootless suite cases passed.

Expected / acceptance — Keep short-gap and multiple-root cases.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C03-01 — BLOCKED

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Reconciliation and ledger suites executed, source inspected.

Evidence — `packages/reports/tests/InvestmentLedgerReconciliationReport.test.ts:133`.

Actual — Split, bonus, corrections and genuine oversells pass. Required merger fixture was not found or independently executed. Partial delta verified only.

Expected / acceptance — Supply supported merger contract and independent golden fixture before closing entire scenario.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C03-02 — PASS

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Reconciliation suite executed with dividend and rights cases.

Evidence — `packages/reports/tests/InvestmentLedgerReconciliationReport.test.ts:169`.

Actual — Dividend cutoff, rights cash and invalid-rights failure cases pass. Duplicate dividend remains explicitly disclosed, not deduplicated.

Expected / acceptance — Retain duplicate review and do not infer statutory treatment.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C04-01 — PASS

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Account-order permutations in executed dashboard risk suite.

Evidence — `apps/dashboard/portfolio-risk.test.js:73`.

Actual — 300 fresh, 100 old manual, 100 recent manual produces invariant 20% stale and 40% estimated across both orders.

Expected / acceptance — Retain permutation and invalid subtotal tests.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C04-03 — PASS

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Case alias source review and executed risk/allocation suites.

Evidence — `packages/analytics/src/PortfolioRiskSummary.ts:210`.

Actual — Sector identity normalizes case. Integrated alias regressions pass. Historical checklist expected standing, but current implementation supports closure of this narrow defect.

Expected / acceptance — Preserve display labels and missing classification behavior.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C05-01 — PASS

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Executed simulation suite, source review.

Evidence — `packages/backtesting/tests/simulation.test.ts:579`.

Actual — Shared participation fixtures pass including partial remainder and later-bar reset. Hindsight volume assumption remains separate.

Expected / acceptance — Keep aggregate capacity invariant across orders.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C05-02 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Executed terminal simulation cases and source inspection.

Evidence — `packages/backtesting/src/terminal-valuation.ts:14`.

Actual — Hybrid terminal valuation still combines settled cash with last decision-visible closes or fills. Disclosure exists. Timing distortion remains under existing policy. Medium research limitation.

Expected / acceptance — Owner OD-05 decision required before changing terminal convention.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C05-03 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Independent two-instrument strategy probe.

Evidence — `packages/backtesting/src/strategy-definition.ts:669`.

Actual — maxPositions=1 and maxExposureFraction=.5 with 1,000,000 paise cash emitted two buys of 45 at 110, total 990,000 paise and two positions. High research correctness defect.

Expected / acceptance — Accumulate proposed exposure within evaluation and account for pending reservations under approved policy.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C05-04 — BLOCKED

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Point-in-time source and existing failure-test review.

Evidence — `packages/backtesting/src/decision-time-projection.ts:705`.

Actual — Nonmember gate remains. An independent complete delisting fixture was not executed. Survivorship limitation suspected, not newly reproduced.

Expected / acceptance — Exercise entry, exit, suspension and missing-data intervals with explicit terminal handling.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C09-02 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Repository call-site search.

Evidence — `packages/automation/src/durable-automation.ts:2080`.

Actual — Only explicit API/runtime tick paths found. No autonomous timer demonstrated. Missing capability, Medium, not permission to activate it.

Expected / acceptance — Keep timer activation behind reviewed concurrency and owner gates.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C09-03 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Workflow event predicate inspected.

Evidence — `.github/workflows/parallel-agent-scheduler.yml:27`.

Actual — Scheduled jobs are excluded by predicate, but qualifying pushes and manual dispatch remain eligible. Live disablement unverified. Medium conditional operational risk.

Expected / acceptance — Independently verify protected pause configuration and worker entry gates.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C10-01 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Headless Chromium widths 1280, 680, 375.

Evidence — `apps/dashboard/styles.css:5`.

Actual — 63 sidebar links visible in desktop grid, display none at 680 and 375. No replacement navigation established. Medium accessibility/product defect.

Expected / acceptance — Provide keyboard-accessible mobile navigation and test focus and destinations.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C10-02 — BLOCKED

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Frontend and API source search plus unconfigured server smoke.

Evidence — `scripts/dashboard/committee-automation-service.mjs:1`.

Actual — No complete UI-to-API journey for all committee, automation, watchlist and provenance surfaces was executed. Cannot certify entire API-only claim from string search.

Expected / acceptance — Map each capability to a runnable operator journey and explicit missing states.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.

## A01-C10-03 — FAIL

Preconditions — pinned isolated copy, synthetic fixtures only where needed.

Execution — Markup and rendered page inspected.

Evidence — `apps/dashboard/index.html:2026`.

Actual — Paper creation and strategy controls expose JSON textareas. Missing guided creation capability, Low.

Expected / acceptance — Add schema-aware forms while preserving validation and expert import.

Regression risk — retain the stated fixture and failure checks. A passing narrow result does not certify every related capability.
