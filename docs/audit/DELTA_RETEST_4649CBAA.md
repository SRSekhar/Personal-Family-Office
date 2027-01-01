# WP30-06 — AUDIT-01 delta retest against main 4649cbaa

Date: 2027-01-01 (Asia/Calcutta). Baseline retested:
`4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671).
Prior Codex baseline: `69198be24636315e3bd3a2e07ea219b3988f807d`
(`acceptance/outputs/CODEX_16_S1_RETEST_RESULTS.md`: 5 PASS / 8 FAIL /
3 BLOCKED; `CODEX_FINDINGS_REGISTER.md`). This is a Muse retest, not
independent acceptance; no finding IDs or verdicts are invented.
Inference is labelled. Synthetic fixtures only; no production data.

Environment deviation, disclosed: Linux sandbox, Node v24.22.1
(repo engines `>=22.16.0 <23`), no pnpm on PATH; pre-installed
`node_modules` used via `./node_modules/.bin/vitest` / `tsc` directly.
Windows-only behaviour (ACLs, console signals, mode bits) cannot be
verified here and is not claimed.

## Verdict summary — 16 shipped-today S1s

FIXED 7 · PARTIAL 6 · OWNER-GATED 3 · STANDING 0.
(Codex at 69198be2: 5 PASS / 8 FAIL / 3 BLOCKED.)

| ID | Codex @69198be2 | Verdict @4649cbaa | Evidence (this retest) |
|---|---|---|---|
| A01-C01-01 dashboard JS outside TS | FAIL | PARTIAL | `tsconfig.base.json:12-13` still `allowJs/checkJs:false`; `tsconfig.boundaries.json` strict-checks 11 modules (`acceptance/outputs/JS_BOUNDARIES.md`: 11 strict / 175 pending). `./node_modules/.bin/tsc -p tsconfig.boundaries.json` → OK. Full coverage not achieved. |
| A01-C01-02 server imports generated pkgs, no app manifest | FAIL | PARTIAL | No `apps/dashboard/package.json` or `scripts/dashboard/package.json` (verified absent); root `dashboard:serve` script builds all dependency packages + `prepare-calculators.mjs` before `serve.mjs`, so the supported entry point declares build order. Direct `node scripts/dashboard/serve.mjs` still depends on prior build (inference from imports). |
| A01-C02-01 XIRR false no-root | PASS | FIXED | `packages/calculators/tests/Xirr.test.ts` (11 tests incl. multi-root ambiguous, rootless, −100% rounding refusal) passed in targeted run below. |
| A01-C03-01 reconciliation oversell ignores CA/corrections | BLOCKED | PARTIAL | `InvestmentLedgerReconciliationReport.test.ts:133-168`: split/bonus, corrected-sale quantity, post-split oversell diagnostics pass (29 tests). Merger conversion remains evidence-only, no automatic successor lots (`docs/audit/CORPORATE_ACTION_BOUNDARY.md`, CORP-006) — that remainder is owner-contract-gated, not a code defect. |
| A01-C03-02 reconciliation cash omits CA cash | PASS | FIXED | Same suite `:169-184`: dividend credited once, post-cutoff excluded, duplicate dividend disclosed not dropped. Passed. |
| A01-C04-01 risk merge drops stale/estimated | PASS | FIXED | `apps/dashboard/portfolio-risk.test.js` (13 tests): order-permutation invariant staleShare 0.2 / estimatedShare 0.4; zero-value edge covered (`:90-100`). Passed. |
| A01-C04-03 sector case-split evades concentration | PASS | FIXED (narrow) | `packages/analytics/src/PortfolioRiskSummary.ts:211` `sectorIdentity` trims/collapses space/lowercases; `FamilyWealthAnalysis.test.ts` + `investment-allocation.test.js` (26 tests) passed. Residual (inference): display label is chosen by `preferredSectorLabel` (`:219-224`), so a historical label can be rewritten to the preferred casing — cosmetic, shares unaffected. Follow-up package candidate, not fixed here. |
| A01-C05-01 volume cap per-order | PASS | FIXED | `packages/backtesting/tests/simulation.test.ts` (52 tests) incl. shared participation cap / partial remainder cases. Passed. |
| A01-C05-02 terminal value mixes post-window fills | FAIL (pre-OD-05) | FIXED (accepted policy) | OD-05 A implemented: `packages/backtesting/src/simulation.ts:1934-1991` captures terminal marks/cash/costs at last decision, settles late fills only for audit, emits `OD-05 A / last-decision-v1` disclosure + per-order post-terminal warnings. Hybrid cash-plus-holdings label/disclosure retained per ruling 1A (`terminal-valuation.ts`) — by design, not presented as a verified price. Simulation suite passed. |
| A01-C05-03 aggregate strategy constraint breach (High) | FAIL | FIXED | Exact Codex scenario is a regression test: `strategy-definition-sizing.test.ts` "reproduces audit C05-03" — maxPositions=1, maxExposureFraction=0.5, two instruments at 110 → only first buy of 45 emitted (was two buys totalling 990,000 paise). 18 sizing tests passed, incl. exposure-equality and pending-reservation cases. |
| A01-C05-04 delisting/survivorship | BLOCKED | OWNER-GATED | Membership-gap/exclusion behaviour tested (`decision-time-projection.test.ts`, 18 tests, passed); delisting settlement economics refused under CORP-006 pending owner-approved contract (`CORPORATE_ACTION_BOUNDARY.md`). No complete delisting fixture exists because the contract does not — correctly fail-closed. |
| A01-C09-02 automation has no timer | FAIL | OWNER-GATED | `packages/automation/src/durable-automation.ts:1030-1033`: tick is caller-driven ("Callers drive this from their own timer/cron"); no `setInterval` in automation/dashboard automation services (grep). Unattended activation is not authorised; absence is the gate working, cadence is an owner decision. |
| A01-C09-03 parallel-agents scheduler eligibility | FAIL | OWNER-GATED | `.github/workflows/parallel-agent-scheduler.yml` now triggers only on `workflow_dispatch` with required `confirm_dispatch=true` input and job predicate `event_name == 'workflow_dispatch' && ref == main && inputs.confirm_dispatch`; push/schedule triggers removed (verified by inspection). Live GitHub-side disablement/canary `denied_tools` cannot be verified from the repo — owner/GitHub-UI check still owed. Workflow files not modified here. |
| A01-C10-01 mobile nav deleted ≤680px | FAIL | PARTIAL | Disclosure nav present: toggle `apps/dashboard/index.html:71` (`aria-expanded`/`aria-controls="primary-navigation"`), CSS `styles.css:556-566`, behaviour `app.js:5256+`. But `apps/dashboard/mobile-navigation.test.js` (3 tests, passed) is source-string assertion only — no behavioural/browser journey clicks the toggle at ≤680px (grep: no e2e reference to `mobile-nav-toggle`; e2e 375px step exercises review desk only). Fix present, journey unproven. Follow-up package candidate. |
| A01-C10-02 committee/automation/watchlist/provenance API-only | BLOCKED | PARTIAL | Review desk UI exists (`apps/dashboard/review-desk.js`, committee/watchlist/provenance/paper-guide/automation-validate journeys; `acceptance/outputs/SPRINT3_ASSURANCE.md`). Advanced authoring still requires structured JSON evidence; no complete UI-to-API journey for every surface was executed in this retest (browser journey not run here). |
| A01-C10-03 paper/strategy JSON textareas | FAIL | PARTIAL | Guided paper form exists (`review-desk.js:206` paper-guide-form: configuration file + account + capital, review before submit). Dataset/calendar/fees/tax authoring from scratch remains JSON/advanced (inference from `REMAINING_GAPS.md` + assurance limits). |

## Material findings beyond the 16

| Item | Verdict | Evidence |
|---|---|---|
| WIN-ACCEPT (Codex register) | PARTIAL | Audit-sink directory defect fixed in code: `scripts/dashboard/server-audit.mjs` opens descriptor, `fstatSync().isFile()` check, `fchmodSync 0o600` on POSIX; `server-audit.test.mjs` (6 tests) passed on Linux incl. mode assertion. Windows ACL/console/mode-bit acceptance NOT verified here (Linux sandbox) — remains owed on Windows. |
| A01-C06-03 side-store backup exclusion | PARTIAL | `scripts/dashboard/side-store-backup.test.mjs` (16 tests) passed; verified bundles/offline restore exist per `INTEGRATED_AUDIT.md`. Physical two-device drill not performed — production acceptance still open. |
| Signal handlers never removed on server close (surviving defect noted at 4649cbaa) | STANDING at 4649cbaa | `scripts/dashboard/serve.mjs:2797-2798` registers SIGINT/SIGTERM with no removal on close at this baseline. Fix exists in open PR #674 (`muse/wp30-01-signal-handlers`), not merged into 4649cbaa — not touched by this package. |
| Historical AUD-001…086 register | OWNER-GATED / BLOCKED | Still unavailable in repo (`acceptance/outputs/REMAINING_GAPS.md`, `SPRINT3_ASSURANCE.md`); no closure claim possible or made. Owner to supply original register. |
| Owner gates (tax, paid AI/market-data, broker/live trading, RSS consent, production policy, transfers) | OWNER-GATED | Unchanged, fail-closed; nothing in this retest activates them. Live trading remains prohibited. |

## Commands run (TZ=Asia/Calcutta)

```sh
TZ=Asia/Calcutta ./node_modules/.bin/vitest run \
  packages/calculators/tests/Xirr.test.ts \
  packages/reports/tests/InvestmentLedgerReconciliationReport.test.ts \
  apps/dashboard/portfolio-risk.test.js \
  apps/dashboard/mobile-navigation.test.js \
  apps/dashboard/investment-allocation.test.js \
  packages/analytics/tests/FamilyWealthAnalysis.test.ts
# Test Files 6 passed (6); Tests 113 passed (113)
# (vite sourcemap warnings from prebuilt dist; no test failures)

TZ=Asia/Calcutta ./node_modules/.bin/vitest run \
  packages/backtesting/tests/simulation.test.ts \
  packages/backtesting/tests/strategy-definition-sizing.test.ts \
  packages/backtesting/tests/paper-risk.test.ts \
  packages/backtesting/tests/decision-time-projection.test.ts \
  scripts/dashboard/server-audit.test.mjs
# Test Files 5 passed (5); Tests 122 passed (122)

TZ=Asia/Calcutta ./node_modules/.bin/vitest run \
  scripts/dashboard/side-store-backup.test.mjs
# Test Files 1 passed (1); Tests 16 passed (16)

./node_modules/.bin/tsc -p tsconfig.boundaries.json   # OK, no output
```

Full suite was not re-run in this package; targeted suites only
(251 tests). PR #671's 4,590-test figure remains PR-body evidence,
not re-verified here.

## Follow-up packages noted (not fixed here — evidence PR stays clean)

1. Behavioural mobile-nav journey test (click toggle / Escape / focus
   return at 375px in the browser journey) — closes A01-C10-01 proof gap.
2. Sector display-label stability: preserve first-seen label instead of
   `preferredSectorLabel` rewriting (A01-C04-03 residual, cosmetic).
3. Windows acceptance run for WIN-ACCEPT (ACLs, console shutdown,
   mode bits) on a Windows host with Node 22 / pnpm 11.25.0.
4. Physical two-device recovery drill (A01-C06-03 remainder).

No production certification is claimed. PARTIAL/OWNER-GATED items
above remain open exactly as stated.

## Merge-sequence addendum (2027-01-01)

Delta retest verdicts above were measured against main 4649cbaa and are unchanged by later merges. Owner-authorized merge sequence subsequently landed code PRs #674, #672, #675, #677, #679, #680, #682, #681, #678, #684, #685 and docs #673, each refreshed with Build + Secret Scan success on its exact head and read back on main; main reached c06aedc6e0c787589bbf431679a4ff919d5ffa5e before this PR. TRACEABILITY reconciliation: this PR is the second docs merge and reconciles against #673 on current main.
