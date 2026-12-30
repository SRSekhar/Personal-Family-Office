# CODEX Independent Engineering Acceptance Review

Acceptance is withheld. Exact reviewed main was 69198be24636315e3bd3a2e07ea219b3988f807d. GitHub returned zero open pull requests, and PR 649 was merged at this SHA. The archive commit comment independently matched. No source files were modified, no commits or PRs were created, and previous engineering worktrees were left untouched.

## Executive assessment

The 16-S1 checklist was recovered from docs/audit/CODEX_INDEPENDENT_REVIEW_HANDOFF.md:138–202 and treated as a test specification, not proof. All sixteen entries are dispositioned. Thirteen reached an acceptance verdict, five PASS and eight FAIL. Three are BLOCKED for incomplete prescribed coverage. No Critical issue was demonstrated. A High aggregate strategy-limit defect was independently reproduced. Reported severity reflects observed scope rather than inherited S1 labels.

Financial corrections have meaningful support. The original XIRR series now returns 90.8967485486%, with independently evaluated NPV residual 2.46e-10. Seventy-two compound-growth inputs matched a closed-form oracle within 1e-7. A synthetic FIRE example matched portfolio 1,210, inflation-adjusted spending 44.10, target 1,102.50 and surplus 107.50. These are arithmetic tests, not financial assumptions or advice. They do not certify every calculator, tax rule or root-isolation guarantee.

Data integrity evidence is encouraging for the executed ledger, corporate-action, correction, persistence and restore tests. Reconciliation split/bonus, dividend and rights tests passed. Merger-specific acceptance remains unverified. Backup tests passing do not establish coordinated recovery of every side store or device-loss recovery. No production or household data was used.

Security acceptance remains conditional. Source inspection confirms local origin/operator gates, and the full test run exercised defensive routes. Windows auth-fixture failures occur before gate validation due to invalid Unix paths. No authentication bypass is established. File-mode failures do not prove effective Windows ACL exposure. Live authorization settings, scheduler disablement and host ACL privacy were not verified.

The terminal valuation convention remains a disclosed modelling limitation. The strategy compiler emits two buys totalling 99% of available value despite limits of one position and 50% exposure. Mobile Chromium at 680 and 375 pixels hides all 63 sidebar links. Desktop width 1280 shows the navigation grid. API-only completeness and delisting behaviour need further independent journey fixtures.

## Execution

Windows Node 22.19.0, pnpm 11.25.0, TZ=Asia/Calcutta, CI=true. The pinned package manifest permits Node >=22.16.0 <23. Dependency lifecycle scripts were disabled. Commands ran under acceptance/src except the separate probes.

```
node <pnpm-11.25.0>/bin/pnpm.mjs install --frozen-lockfile --ignore-scripts --store-dir ../../repo/node_modules/.pnpm-store
node <pnpm-11.25.0>/bin/pnpm.mjs --config.verify-deps-before-run=false --recursive --filter ./packages/** --filter ./apps/cli --if-present run build
node scripts/dashboard/prepare-calculators.mjs
node node_modules/vitest/vitest.mjs run --maxWorkers=2
node acceptance/probe.mjs
node acceptance/planning.mjs
node acceptance/browser.mjs
```

The full suite completed in 474.53 seconds. Files 345 passed and 12 failed out of 357. Tests 4,497 passed and 18 failed out of 4,515, no skipped count reported. One additional unhandled ECONNRESET occurred during the SIGINT server test. Missing generated source-map warnings also occurred. These are actual local outcomes on the pin, not historical CI outcomes. Build steps completed and runtime modules were prepared. No fixes were applied to make tests pass.

Browser verification used Playwright 1.56.1 with existing Chromium 1193 through an isolated loopback server. It sent no paid-provider requests and used no private database. Unconfigured workforce endpoints returned 503 rather than fabricating results. This viewport check does not constitute full browser accessibility or all operator journeys.

## Inspected files and evidence

Primary source inspections included tsconfig.base.json, package.json, scripts/dashboard/serve.mjs, server-audit.mjs, operator-session.mjs through regression context, packages/calculators/src/Xirr.ts and FireReadiness.ts, packages/reports/tests/InvestmentLedgerReconciliationReport.test.ts and associated report implementation, packages/analytics/src/PortfolioRiskSummary.ts, apps/dashboard/portfolio-risk.test.js, packages/backtesting/src/strategy-definition.ts, terminal-valuation.ts and decision-time-projection.ts, packages/backtesting/tests/simulation.test.ts and strategy-definition.test.ts, packages/automation/src/durable-automation.ts, .github/workflows/parallel-agent-scheduler.yml, apps/dashboard/index.html, styles.css and app.js. This is focused coverage, not exhaustive semantic review of all files.

source-integrity.json inventories 1,039 tracked archive files with hashes. All matched their original bytes after build and execution. Generated dist, runtime and dependency files are additional disposable outputs, not modifications to source. Evidence logs and probe scripts are supplied separately. The full suite exercises the imported production implementation, while independent probes provide distinct arithmetic and adversarial oracles. Existing test expectations alone are not treated as financial proof.

## Limitations and final disposition

Three checklist items remain blocked in full scope, including merger replay, complete delisting fixtures and all requested API/frontend capability journeys. Findings distinguish confirmed behaviour, capability gaps, suspected limitations, coverage gaps and environment failures. No financial policy was chosen. No live repository or production changes occurred. Earlier Codex implementations create reviewer familiarity, so this is independently executed acceptance evidence rather than a claim that the reviewer had no prior involvement. Muse completion reports were not used as acceptance evidence.

The accompanying remediation plan is advisory only. Stop after these reports and await owner review. Do not certify production until applicable defects and remaining assurance gaps are closed on an unchanged integrated candidate.
