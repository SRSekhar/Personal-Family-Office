## Backlog status head — 30-Day Programme baseline (2027-01-01, WP30-04)

**Read this section first. Everything below is dated history; where a
dated section below contradicts this head, this head governs. This
refresh re-states status only; it does not re-triage backlog items
below, and an item's presence below is not evidence it is still
open — check `acceptance/outputs/REMAINING_GAPS.md` (sole current
acceptance summary) before treating any item as outstanding.**

- Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); zero open PRs at programme discovery
  (2026-12-31), scoped to that check. The 2026-12-19 head below
  (main `0e6dfab6`, PR #566) and all later dated heads below it are
  superseded as status statements.
- Since then: Mission R, AUDIT-01, Sprint 1 remediation, and
  Sprint 2/3 integration through #658/#666/#671 landed; Codex
  originals are in `acceptance/outputs/` (historical pin
  `69198be2`, verbatim); OD-05/OD-06 ruled A/A and applied (#660).
- #671's 4,590 tests are PR-body evidence (Windows and Linux CI),
  reported not re-run here; physical two-device drill not
  performed; AUD-001…AUD-086 unavailable within the searched scope
  in `acceptance/outputs/SPRINT3_ASSURANCE.md` — no backlog closure
  is claimed from that corpus.
- Current programme: 30-Day Transformation (launched 2026-12-31);
  implementation/PR opening without waiting, PR completion/merging
  waits for the owner. Hotspot ownership: `.ai/PROJECT_STATE.md`
  (2027-01-01 head).

---

## Mission 10 + maximum-execution next wave — current state (2026-12-19)

**Read this section first. Everything below it is dated history.**

- **Merged to main (live-verified):** Mission 9 closed with increment 10
  documentation (PR #541, main `8d5d1079`). Mission 10 (Financial
  Intelligence & Decision Support) workstreams **A–J** then merged as
  PR #542–#551, followed by the independent review-fix PR #552. The
  maximum-execution next wave merged as PR #553–#563 (docs refresh last): **P** reporting/
  intelligence wiring, **M** security hardening, **N** database/ops,
  **O** import/reconciliation evidence (#557; #556 closed superseded),
  **Q** insurance/estate/obligations/alerts, **L** property/illiquid
  assets, **K** goals/budget/cashflow, **R** instrument classification,
  and **F persistence** (shared-ownership records in backup, workspace
  UI and consolidation). Gap waves **S/T/U** then merged as PR
  #564–#566: **S** UI/wiring completion (illiquid editor, EMI/SIP
  forecast rules, allocation editing, policy edit/delete, stale-valuation
  feed, beneficial-ownership selector, classification→risk wiring,
  drill-down consumption, monthly-report sections), **T** AI-record
  persistence, outcome-report endpoint, future-schema rollback drill and
  beneficial/legal-title split, **U** AI explanation producer
  (stub/Ollama-loopback only, fabrication guard), illiquid subcollection
  editing, multi-nominee editing and classification-conflict surfacing.
  Main head: `0e6dfab6` (PR #566 merge), zero open PRs at last live
  verification; CI and Secret Scan green on every merged head, including
  FIRE browser smoke (step 24) and browser product journey (step 28).
  Rights/merger/spin-off/delisting corporate-action economics remain
  explicitly unapplied pending owner decisions.
- **Maximum-execution mode (owner mandate 2026-12-19):** continue through
  the roadmap in dependency order without waiting for routine approval;
  merge green PRs autonomously where repository policy permits; never
  bypass CI, branch protection, or security scans; escalate only material
  financial assumptions, destructive operations, paid commitments, live
  trading, or irreversible changes. Approval cards remain a platform gate.
- **Owner decisions still open (fail-closed meanwhile):** tax-rule
  confirmation (shipped defaults are labelled assumptions), FIRE
  planner prefills,
  parallel-agents workflow probe log, payload-cap (10 MiB reached
  around 35k transactions) raise-vs-normalise, backup
  scheduling/encryption, licensed market-data provider / NSE
  permission, broker read-only access, AI provider activation.
- Workspace schema remains **v16** (33 required + 13 optional collections);
  FIRE online-backup tripwire 37; license-artifact pins 7. No paid
  providers, broker connections, live trading, or unlicensed market data.

## 2026-12-18 — Mission 9 product completion merged; owner decisions pending

**Read this section first. Everything below it is dated history**
(Mission 8.1 and older entries are superseded where they conflict; e.g.
"corporate-action storage (pass-through only)" and "no UI linking ledger
account ids to family account ids" were closed by merged #515/#522).

Main `325cbabb`, zero open PRs at last live verification (2026-12-18).
The ten-increment stack merged in order 2026-12-13: increments 1–9 as
PR #527–#535 (restore fix, import sessions, import workspace,
reconciliation loop, corporate-actions hardening, family wealth, S7
lifecycle/reporting, backup acceptance, security), followed by the
double-render sweep (#537) and dev-dependency/license-pin fix (#540);
this documentation refresh is increment 10. Suite on main: 255 files /
2991 tests; browser journey (CI step 28) green.

- [x] **Approval batch (owner):** stack merged in order, green CI each.
- [x] **Amount-discrepancy correction method (owner ruling 1C,
  2026-12-19):** per-case UI choice, no default. Correct-to-statement
  generates an applyable correction proposal (append-only same-type
  delta linked via `correctionOfTransactionId`, original preserved;
  trade quantity-only at same unit price; unit-price discrepancies
  stay flag-for-review). Accept-ledger requires an explanation and
  changes nothing. Unselected fails closed.
- [ ] **Corporate-action economics (owner decision):** rights, merger,
  spin-off, delisting. Until decided, confirmed records surface
  explicitly as unapplied on the affected position. (Bonus settled:
  zero-cost lot, owner ruling 2A, 2026-12-19.)
- [ ] **Symbol-change identity continuity (owner decision):** recording is
  implemented and explicitly unapplied. Recommendation: identity continuity
  keyed on instrument id, symbol as a dated attribute.
- [ ] **Dividend double-count resolution (owner, per occurrence):** warning
  only; owner decides which record stands. No automatic resolution.
- [ ] **Fractional/joint ownership (owner decision):** one account = one
  member at 100% today, surfaced in the UI. Recommendation: explicit
  ownership shares in basis points summing to 10000, residuals named.
- [x] **Sub-paise / fractional settlement (owner ruling 5B,
  2026-12-19):** refuse confirmed — splits, dividends, and bonus
  entitlements refuse with residuals named; no rounding invented.
- [x] **Authentication decisions D-1, D-3–D-6 (owner ruling 6A,
  2026-12-19):** operator-auth gate opt-in / off by default,
  loopback-only confirmed; D-3/D-4 not built; D-5 operator-managed
  as existing; no Secure flag, no lockout. Recorded in
  `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` §9B and
  SECURITY.md; no auth behaviour/default changed.
- [ ] **Parallel-agents workflow (owner):** 0/167 worker runs succeeded;
  preflight gateway-probe cancelled before agents start. Decisive action:
  read the probe-step log for run #167 (401/403 → rotate the gateway key
  and confirm the model variable; timeout/hang → runner reachability;
  completed-but-cancelled → GitHub-side). Workflow-file changes need the
  GitHub App Workflows permission (maintainer-side) or the owner-side
  push route. Recommendation recorded: stop the scheduler, keep manual
  dispatch.
- [ ] **Licensed market-data provider / NSE permission (owner):** NSE
  bhavcopy stays `restricted`; no simulation use without documented
  permission or a suitable licence.
- [ ] **AI provider/model/cost (owner):** local stub default, hosted
  providers config-only, Ollama loopback only; no paid provider activated.
- [ ] **Broker read-only credentials (owner):** Kite implemented read-only,
  never called; activation needs owner-supplied credentials and explicit
  approval. No live trading under any current decision.
- [ ] **Double-render sweep (queued Wave P2):** the older sites listed
  here previously (account-connections 5, pending-review 3,
  import-templates 2, reconciliation-history 2, drawdown-snapshot 1,
  findings-log 1) were removed by merged #537; Wave P2 removed the
  remaining self-doubles the adjacency pin missed (ai-explanation,
  allocation, concentration triple-render, exposure-policy,
  instrument-classification, drawdown calendar/snapshot) and scoped
  app.js's listener. Residual: unscoped workspace-updated listeners
  in financial-intelligence, investment-csv, portfolio-snapshot,
  mission6-views and onboarding still render on every announcement
  (perf-only; scoping needs per-workspace dependency audit).
- [ ] **Known limitations carried forward:** statement evidence enters as
  hand-authored JSON (deriving it from an import session is future
  integration; queued Wave P2 made the JSON boundary strict —
  unknown fields refused by name, transfer destination must be a
  known same-currency account, empty import refused); historical
  import outcome-report bodies have no by-session read endpoint.
  (Resolved since: `.xlsx` statement import landed in queued Wave
  G; workspace-mode persistence landed on main in Wave E;
  correction-proposal CSV destination/provenance columns and
  asset-class/drawdown unapplied-CA warnings landed in queued Wave
  N slice 3.)

---

## Historical entries (superseded; kept for the record)

## 2026-12-01 — Mission 8.1, integration status (coordinator, PR #508 MERGED 2026-12-01 ~21:02 IST, merge commit `ee2e6a74`; docs follow-up)

- [x] P0 FIRE smoke fix (S1, `m8.1/fire-smoke` 6258ffab, integrated): stale `/25 collections/i` assertion (description said 20) replaced with a derivation from the backup response — the authoritative count is 28 (`collectionCounts` keys == `validateWorkspacePayload` required list, no product defect); 28 as a tripwire; regression test asserts backup collection keys equal the payload's own collections (mutation-checked both directions); README + local backup/recovery guide updated v13/20 → v15/28; full suite 242 / 2635 under IST on branch.
- [x] P0 other smokes + journey (S2, `m8.1/smokes-journey` fbb9f456, integrated): statement-reconciliation and backtesting-backup smokes audited line by line — no stale assertions, nothing changed; product journey verified isolated (own port/temp dir/DB, synthetic data) and now keeps its temp dir on failure with its path printed for CI artifact upload; product gaps reported (navigation-only views, corporate actions, linking UI, live sync); full suite 242 / 2634 under IST on branch.
- [x] P1 verifications (V, `m8.1/verify` 0a62ea76, integrated): §6 persistence/backup, §7 consistency, §8 security all PASS; two coverage gaps closed with regression tests (populated 28-collection backup round-trip; ledger audit events asserted to reach the sink with identifiers only); no product defects found; full suite 242 / 2636 under IST on branch.
- [x] P0 workflows (W, `m8.1/workflows` 8e6edf63 + ea0abf11, route doc integrated): App **still cannot push workflow files** — re-probed once in Mission 8.1, `403 Resource not accessible by integration`; final owner-side patch `~/workspace/m8.1-workflows.patch` (177 lines, 4 files, +94/−6 vs `5499134a`, applies cleanly, YAML-valid, all SHA-pinned) with journey wiring + failure artifact upload, F4 pinning, hourly pnpm/Node 22 fix, and a new deploy main-branch gate; route doc updated.
- [x] Integration (coordinator, `integration/m8.1-batch` → remote `m8.1/batch` 5f273aed, PR #508): 7 files +420/−42, zero `.github/workflows/` files; one conflict (S1 + V both added tests to `workspace-database.test.mjs`) resolved by keeping both tests; full suite **242 files / 2637 tests passed under IST**, acceptance A–I 13/13, tsc/ESLint clean, HTTP journey passes. CI on the PR (run 46679303107): Build success — steps 24, 25, 26 (all three browser smokes) success, first green since the Mission 8 merge; Secret Scan success. **PR #508 merged 2026-12-01 ~21:02 IST, merge commit `ee2e6a74` (main `5499134a` → `ee2e6a74`), final PR head `5f273aed`.**
- [ ] Still open from this mission's scope (owner-side / owner decisions, not decided): **owner-side workflow patch** (`~/workspace/m8.1-workflows.patch`, 177 lines, +94/−6) — journey CI wiring, F4 pinning, hourly pnpm fix, deploy main-branch gate; App still lacks `workflows` permission (403 re-probed); **corporate-action storage** (pass-through only); **sub-paise rounding policy** (snapshot fails closed); **no UI linking ledger account ids to family account ids**; NSE permission / licensed vendor (D-M6-MD-1); Kite credentials (D-M7-AC-1); licensed market-data provider; retention/restore activation; auth decisions; walk-forward thresholds; lot/tick rules; fractional shares; short-sale borrow/margin; AI provider/model/cost; broker credentials. No genuine external integration is operational (Kite fixture-only, Alpha Vantage framework-only, AI stub only).
- [x] Mission 8.1 docs (this file, BOARD.md, CHANGELOG Mission 8.1 entry) — landed in this follow-up PR from merged main `ee2e6a74`. Final Mission 8.1 handoff after this PR merges.

## 2026-12-01 — Mission 8, integration status (coordinator, PR #506 MERGED 2026-12-01 ~19:28 IST, merge commit `90289f66`; Agent H docs)

- [x] P0 ledger persistence (Agent A, `m8/ledger-persistence` c6151482, integrated): workspace schema v15 payload extension (`ledgerImportTemplates`, `ledgerPendingReviewQueue`, `ledgerReconciliationHistory`, collection schema versions all 1); `migrateSchemaV14` with protected pre-migration artifact; server repository + 7 ledger routes with optimistic concurrency (409) and 6 audit events; browser mirrors with JS validators; full suite 229 files / 2488 tests passed under IST on branch.
- [x] P0 backup/restore (Agent B, `m8/backup-restore` aebdf0cf, integrated): workspace backup v15 (three ledger collections as flat arrays; v1–v14 still validate/restore); managed bundle format v4 with `accountConnections` + `accountSyncHistory` manifest entries (account documents live in the bundle, not the workspace payload — per-file digests, staged publish, fail-closed restore, no credentials); 9-step acceptance test all pass incl. corrupted-backup rejection and interrupted-restore recovery; verification report `docs/operations/m8-backup-restore-verification.md`; full suite 228 / 2492 under IST on branch. Integration seam resolved: B's combined mirror file deleted, Agent A's three per-collection mirrors kept.
- [x] P0 GitHub workflows (Agent D, `m8/workflows` ae2a580c): 4 workflow files prepared exactly as specified (ci.yml journey wiring +6, deploy-dashboard.yml F4 pinning 5 SHAs, parallel-agents.yml +58 incl. pnpm 11.25.0 + Node 22 setup, autonomous-development.yml +15) PLUS the `e2e-product-journey.mjs` networkidle→load fix (12 occurrences) and the updated push-route doc — the journey fix and route doc ARE in PR #506 (commit `35206118`); the **4 workflow files are NOT in the PR** and remain owner-side only via patch `~/workspace/m8-workflows.patch` (383 lines, verified to apply cleanly onto main `6f36572c`). The GitHub App lacks the `workflows` permission; `PFO_AUTOMATION_TOKEN` is unverified for workflows. Never claim the workflow files are merged until verified on main.
- [x] P1 investment data consistency (Agent E, `m8/consistency` da9d849d, integrated): fixed a real ×100 snapshot money-unit bug (`PortfolioSnapshot.toMinorUnits` treated rupees as paise — every snapshot figure from ledger positions was 100× too small); corporate-action pass-through in the reconciliation report and dashboard FIFO (incl. same-day recordedAt ordering); 11 new tests incl. a full household lifecycle with hand-computed integer-paise figures; full suite 227 / 2435 under IST on branch.
- [x] P1 integration readiness (Agent F, `m8/integrations` 2d57d6f9, integrated): accounts/market-data/AI diagnostics, `Retry-After`-honouring backoff, fail-closed `requireEligibleForUse` gate, provider health checks, `GET /api/v1/integrations/status` (all integrations default `not-configured`, never calls a provider), market-data provider onboarding procedure doc; full suite 228 / 2459 under IST on branch. No live integration activated.
- [x] P1 dashboard + browser E2E (Agent C, `m8/dashboard` 1532d411, integrated): views for templates, pending queue, reconciliation history, portfolio snapshot (real `buildPortfolioSnapshot`, hand-computed ₹72,000 net worth in tests), account connections/sync runs; journey extended template → pending → approve → commit → reconcile → backup → restore; HTTP journey passes locally; full suite 230 / 2477 under IST on branch. Integration fix: C's snapshot adapter double-converted money units (225,000,000 vs 7,200,000 paise) — resolved in favour of E (commit `1e706c09`).
- [x] P1 security & reliability (Agent G, `m8/security` 6afdb768, integrated): auth fail-closed fix (malformed operator-token config denies without throwing), restore route preserves 413 on oversized bodies, online backup now verifies the family-wealth record; 15 new security tests; full suite 226 / 2439 under IST on branch. Re-checks done at integration: malformed/oversized treatment on A's new ledger routes (16/16 boundary tests) and tampered-backup rejection against bundle v4.
- [x] Integration (coordinator, `integration/m8-batch` → remote `m8/batch` dae66576, PR #506): 93 files +15,199/−353; full suite **242 files / 2634 tests passed under IST**, acceptance A–I 13/13, tsc/ESLint clean, HTTP journey passes. One CI failure fixed on the branch: bare `@pfo/*` imports outside vitest alias scope (fix `7a41cf56`, verified by hiding `node_modules/@pfo`). **PR #506 merged 2026-12-01 ~19:28 IST by the owner, merge commit `90289f66` (main `6f36572c` → `90289f66`), final PR head `22628be7` incl. the one-line FIRE locator fix. Final verification on merged main: full suite 242 files / 2634 tests passed under IST, HTTP journey passes, tsc clean.**
- [x] **RESOLVED in Mission 8.1 (PR #508, merged 2026-12-01 ~21:02 IST, merge commit `ee2e6a74`) — CI step 24 fixed**: the failing assertion was the stale `/25 collections/i` expectation (description said 20); the authoritative count is 28 (`collectionCounts` keys == `validateWorkspacePayload` required list). S1's fix derives the expectation from the backup response with 28 as a tripwire plus a mutation-checked regression test. CI on PR #508 (run 46679303107): Build success — steps 24, 25, 26 (all three browser smokes) success. The jsdom diagnosis agent's work is superseded.
- [ ] Still open from this mission's scope (owner decisions / known gaps, not decided): **sub-paise rounding policy** (new — snapshot fails closed on fractional paise, e.g. ₹850.425 from an odd-price split + partial sale; no rounding invented); **corporate-action storage** (pass-through exists, but no `pfo-os.investment-corporate-actions.v1` collection, no dashboard persistence, no UI — the live dashboard still shows pre-action quantities for split holdings); **no UI linking ledger account ids to family account ids** (family-setup generates ids; snapshot excludes unlinked positions and discloses it); NSE permission / licensed vendor (D-M6-MD-1, bhavcopy stays `restricted`); Kite credentials (D-M7-AC-1); licensed market-data provider (D-M7-MD-1/2); GitHub App `workflows` permission for F4; retention/restore activation (D1–D8, keep-all); auth decisions (D-1, D-3–D-6); walk-forward thresholds (D1–D7); lot/tick rules; fractional shares; short-sale borrow/margin; AI provider/model/cost; broker credentials. No genuine external integration is operational (Kite fixture-only, Alpha Vantage framework-only, AI stub only).
- [x] Agent H docs/debt (this file, BOARD.md, CHANGELOG Mission 7 entries, dead-code review `docs/architecture/mission8-dead-code-review.md`) — landed in this follow-up PR from merged main `90289f66`. Dead-code deletions, if any, only in a dedicated post-merge cleanup PR. Final Mission 8 handoff after this PR merges.

## 2026-12-01 — Mission 8, ledger persistence (Agent A, branch `m8/ledger-persistence` off main `6f36572c`, local only — coordinator integrates)

- [x] P0 persistence for the three Mission 7 ledger collections on branch `m8/ledger-persistence` (local only — coordinator integrates): workspace schema v15 payload extension (`ledgerImportTemplates`, `ledgerPendingReviewQueue`, `ledgerReconciliationHistory`, collection schema versions all 1) — design decision in `docs/architecture/mission8-ledger-persistence.md` (payload extension over normalized tables: consistent with all 10 prior migrations, one atomic snapshot write, backup/restore coverage automatic, no new hazard class); `migrateSchemaV14` following the V13 pattern exactly with a protected `.pre-v15-*.json` artifact at 0600, collections start empty; `validateBackupPayload` requires the three arrays at v15 and defaults them empty for v14 and earlier; server repository `scripts/dashboard/ledger-persistence.mjs` (thin wrappers over the TS models; commit through the import gate; paise → money-object conversion; integer-paise round-trip enforced before any write); routes `GET /api/v1/ledger/collections`, `GET|POST /api/v1/ledger/templates`, `PUT /api/v1/ledger/templates/:templateId`, `GET|POST /api/v1/ledger/pending-review`, `POST /api/v1/ledger/pending-review/:itemId/approve|reject|withdraw`, `POST /api/v1/ledger/pending-review/commit`, `GET|POST /api/v1/ledger/reconciliation-history` (loopback-only, strict parse, 10 MiB cap, 6 new audit events); every mutating route requires `expectedUpdatedAt`, stale → 409 with no write, unknown id → 404, illegal transition/domain violation → 400; gate-rejected commit items stay `approved` with a reason; unknown account/instrument refused at creation and at commit; browser mirrors in localStorage (`pfo-os.ledger-import-templates.v1`, `pfo-os.ledger-pending-review.v1`, `pfo-os.ledger-reconciliation-history.v1`) with JS validators, shared health flag pausing export/save, hydration from the server only when all three mirrors are absent, older-backup preservation, and `PUT /api/v1/workspace` clobber protection; `verify-backups.mjs` expects v15; acceptance fixtures and both browser smokes updated to v15. Two real defects found and fixed while testing: JS template validator normalized mapping key order, defeating the model's duplicate check after a round-trip; candidate validator initially missed the constructor-enforced cash-sign/link rules (enforced at creation, not only at commit). 64 new tests (4 new test files: 49 JS validator, 11 repository acceptance incl. restart survival, 409 no-lost-update, failed-save byte-identical rollback, 3 serve route, 1 v14→v15 migration); full suite 229 files / 2488 tests passed under IST (baseline 225 / 2424; +4 files, +64 tests); `tsc -b` clean, ESLint clean on all 23 changed JS/MJS files. Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Still open from this increment's scope: no dashboard UI for templates/pending review yet (dashboard workstream's area); no broker, live trading, or household-ledger mutation outside the existing import gate.

## 2026-12-01 — Mission 7, market data: provider-neutral licensed market-data platform + dataset eligibility (local only, base main `5a008a48`)

- [x] Provider-neutral platform + eligibility on branch `m7/marketdata-platform` (local only — coordinator integrates): `eligibility.ts` (six states, fail-closed `isEligibleForUse`, legacy mapping, `applyLicenceReview`), `service.ts` (provider switching without touching portfolio/analytics code, capability-missing refusal, search fan-out with failures, checked-bars wiring), Alpha Vantage adapter (`alpha-vantage.ts`, BSE/INR/1d, key required, no activation — no key exists), backtesting enforcement in `validateBacktestRunConfiguration` + `runDatasetQualityGate` (reviewed AND `licensed_for_backtesting`), bridge passthrough + fixed NSE/Alpha Vantage dataset sources, capability matrix + 14-vendor comparison + activation procedure in `docs/operations/market-data-providers.md`. 34 new tests; full suite 179 files / 2048 tests, 2046 passed (baseline 175 / 2014) — the 2 failures are the known pre-existing `backtesting-run-report.test.js` 30 s timeouts under full-suite load, 7/7 standalone; typecheck + ESLint clean; Prettier clean on new/changed lines (pre-existing drift in untouched regions left as-is). Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Still open from this increment's scope: no licensed provider is activated — D-M7-MD-1 (which provider + permitted use) and D-M7-MD-2 (Alpha Vantage personal-use fit for a family office; the Terms treat use on behalf of a trust as commercial) are owner decisions; D-M6-MD-1 (NSE permission or licensed vendor for simulation) and D-M6-MD-2 (BSE/intraday scope) carried forward; Alpha Vantage has no API key and no live call was made; the adapter is BSE-only because no NSE symbol mapping is confirmed in the reviewed docs.
## 2026-12-01 — Mission 7, ledger & reconciliation (Agent 5, branch `m7/ledger` off main `5a008a48`, local only — coordinator integrates)

- [x] Ledger as the system of record, completed on top of Mission 6: import templates (`LedgerImportTemplate`, `@pfo/models`) — named operator-defined provider mappings, update-by-supersede, duplicate id/mapping refused; spreadsheet import (`LedgerSpreadsheetImport`, `@pfo/models`, `xlsx@0.18.5`) — `.xlsx` through the same mapping/preview/commit gates as CSV, formulas only via cached values, error cells refused, plain decimals rendered bare so negative amounts never carry the formula marker, non-ZIP input refused; pending transaction review (`LedgerPendingReview`, `@pfo/models`) — `pending` → `approved` → `applied` with append-only audit history, batch commit through the import gate, gate-rejected items stay `approved` with the reason reported; dividend & interest reconciliation (`LedgerIncomeReconciliationReport`, `@pfo/reports`) — per-account/instrument/type/currency comparison over an inclusive window with the bitemporal rule, matched/mismatch/missing-expected/unexpected-ledger, ambiguous expectations flagged; reconciliation history (`LedgerReconciliationHistory`, `@pfo/models`) — append-only run record with a SHA-256 digest of the canonical report text; unified transaction view (`LedgerUnifiedTransaction`, `@pfo/models`) — read-only projection over investment events and cash movements with source-separated sums. Two real defects found and fixed while testing: the spreadsheet converter quoted negative amounts with the formula marker, and the cell reader checked the cached value before the cell type so error cells were silently read as empty. End-to-end evidence (`packages/reports/tests/LedgerImportReconciliationEndToEnd.test.ts`): template → workbook → preview → review → approve → commit → holdings/cash + income reconciliation → history → export round-trip on synthetic data with hand-computed figures, including a repeat import that adds nothing. Docs: `docs/operations/ledger-import-templates-pending-review.md`. 58 new tests (7 new test files); full suite 182 files / 2072 tests passed (baseline 175 / 2014); `tsc -b` clean, ESLint clean on changed files; Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Still open from this increment's scope: no dashboard UI for templates or the pending-review queue (dashboard workstream's area); templates, the pending queue and the reconciliation history are domain JSON documents — wiring them into the persistent relational store and the backup bundle is a coordinator integration point; no broker-specific layouts are blessed; no live data — all fixtures synthetic and labelled.
## 2026-12-01 — Mission 7, paper portfolio and backtesting: dependable research environment (Agent 9, local only, base main `5a008a48`)

- [x] Backtesting research environment on branch `m7/backtesting` (local only — coordinator integrates): six-state dataset licensing eligibility (`licensed_for_display` / `licensed_for_analysis` / `licensed_for_backtesting` / `permission_required` / `restricted` / `unknown`) enforced fail-closed at run validation, the readiness gate and the dashboard run route, with the resolved state named in every refusal; NSE bhavcopy stays `restricted` and refused for runs. New metrics — CAGR, win rate, FIFO trade statistics, average/maximum exposure, time in market — all hand-verified (EXEC-001: CAGR −65.81%, win rate 0, realised −₹100, exposure 4.996%/10.89%/50%). Strategy definitions: percent-of-portfolio sizing plus position/exposure caps (skip, never resize; sells unconstrained). Descriptive run comparison (no ranking/recommendation). Walk-forward `cagr` windows, aggregates and ranking metric; no threshold validated or enabled. Server run-history routes (`POST /runs` stores when a run workspace is configured, `GET /runs`, `GET /runs/:id`, `GET /runs/compare`); keep-all, no delete/prune/expire. Dashboard run results, Run history view and HTML/CSV exports carry the new metrics. Docs: `docs/operations/backtesting-research-environment.md`. 45 new tests; full suite 179 files / 2059 tests passed (baseline 175 / 2014); build + typecheck passed, ESLint clean on changed files; Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Still open from this increment's scope: browser E2E for the new views (Agent 6); walk-forward stability thresholds (D1–D7) and retention/restore activation (D1–D8) remain owner decisions; NSE permission or licensed vendor for simulation datasets (D-M6-MD-1) still open; no broker, live trading or household-ledger mutation.

## 2026-11-30 — Mission 6, ledger/imports/reconciliation (local only, base main `9ecb0d4f`)

- [x] Workflow B end-to-end on branch `mission/m6-ledger` (local only — coordinator integrates): statement import with explicit field mapping (`InvestmentStatementImport`, `@pfo/models`) — generic mapping engine, no broker layout blessed, unmappable rows reported and excluded, deterministic statement ids, canonical preview/commit gates reused unchanged; statement-vs-ledger comparison (`StatementLedgerComparison`, `@pfo/reports`) — matched / missing-from-ledger / extra-in-ledger / amount-mismatch / suspected-match with JSON validation and HTML + CSV renderers; correction proposals with append-only audit history (`LedgerCorrectionProposal`, `@pfo/models`) — `add-transaction` applied only through the import gate, `flag-for-review` never applicable, lifecycle enforced, proposal log with recomputed counts; partial-import outcome reports in the backup bundle v3 — append-only `InvestmentLedgerImportOutcomeCollection` (`@pfo/models`), `BacktestDatasetStore.save/loadImportOutcomeReports` + workspace passthrough, digest-listed manifest entry, verified restore, v1/v2 bundles still restore, `checkIntegrity()` coverage, pinned surface lists updated; dashboard "Correction proposals" section (`ledger-correction-proposals.js` + workspace, private workspace only) — import, approve/reject/withdraw with reviewer recorded, JSON/CSV export. Docs: `docs/operations/ledger-statement-import-reconciliation.md`. 87 new tests; full suite 158 files / 1849 tests passed (baseline 153 / 1762); build + typecheck passed, ESLint clean on changed files; Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Still open from this increment's scope: no broker-specific statement layouts are blessed (each layout is an explicit operator mapping); amount mismatches never auto-generate a compensating transaction — they are flagged for review and corrected only by explicit proposal; applying an approved proposal happens in the ledger workflow, not from the dashboard; no delete/prune/expire operation for proposals, outcome reports or findings-log entries (keep-all until the retention policy is approved); no automatic restore activation.

## 2026-11-30 — Mission 6, dashboard & product experience (Agent 5, local only)

- [x] Six new dashboard views so Workflows A–E are completable from the browser (`apps/dashboard/index.html`, `mission6-views.js`, `mission6-view-data.js`): Net worth (recorded totals, per-category shares, latest-snapshot change); Family wealth (real-ledger counts + in-session paper portfolios, button opens the consolidated family holdings view); Import management (all 7 import routes in one table + import history log); Research (NSE daily OHLCV dataset catalog + integrity check, no live feed, no fabricated data); Reports (all 20 downloadable reports with live availability and reasons); Settings & data (workspace state, storage health for 22 collections, live database and auth status, D-1/D-3–D-6 position). Every view has loading, empty, success and error states; nothing unavailable is faked. Import history (`import-history.js`, `pfo-os.import-history.v1`, capped at 50, metadata only) recorded by the backup, records-CSV, investment-CSV and backtesting-dataset importers. Auth decisions D-1/D-3–D-6 in `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` §9/§9A: D-1 stays open (gate off by default, Settings says so); D-3/D-4 deferred, not built; D-5 operator-managed with a documented rotation procedure; D-6 default no, enforced by the hardcoded 127.0.0.1 bind (static test asserts it). Fixed a duplicate `id="net-worth"` caught by the live smoke check (section is now `net-worth-view`). 26 new tests; full suite 155 files / 1788 tests, 1787 passed — the 1 failure is the pre-existing slow `backtesting-run-report.test.js` simulator test timing out at 30 s under full-suite load only (passes 7/7 in isolation in ~8 s); ESLint clean; Prettier clean on new files and the design doc (dashboard files carry pre-existing drift). Live smoke check of the real server, gate off and on (status/session/login/logout/401/403/404/503 all as the views expect). Chromium browser smoke not run locally; CI not run from this environment (no push — the coordinator integrates).
- [ ] Still open from this increment's scope: D-1 (owner decision — whether the operator-token gate is accepted); cash-flow CSV imports and statement-evidence / findings-log imports are listed in Import management but do not yet write history entries (their importers were not hooked); no browser smoke of the new views in Chromium (covered by CI).
## 2026-11-30 — 24h mission cycle 5, auth/dashboard (D-2, local only)

- [x] Browser session + login form so the dashboard UI works with the operator-token gate on (`scripts/dashboard/operator-session.mjs`, `serve.mjs` wiring, `apps/dashboard/operator-auth.js` + `index.html`): login takes the operator token itself (no separate password), verified with the shared timing-safe compare; 30-minute in-memory sessions in an HttpOnly `SameSite=Strict` cookie; login/logout/session endpoints 404 while the gate is off; a failed login gets the generic 401 with no cookie; the UI shows gate/session state, sends the token once as a login JSON body and clears the field immediately. Design doc §6A; D-2 implemented, D-1 still open. 14 new tests; full suite 149 files / 1670 tests passed (baseline 148 / 1656); live smoke check of the real server with the gate on and off.
- [ ] Still open from this increment's scope (owner decisions in the design doc): whether the operator-token gate is accepted (D-1), client certificates (D-3), OS/proxy auth (D-4), token lifecycle/rotation (D-5), any non-loopback access (D-6, default no). A longer or sliding session would need its own review; static files stay ungated by design.
## 2026-11-30 — 24h mission cycle 5, persistence (versioned universe/calendar disk storage, local only)

- [x] Durable storage for the cycle-4 versioned universe snapshots and trading-calendar versions on branch `mission/cycle5-persistence` off main `adeaffbc` (local only — coordinator integrates): `VersionedUniverseCalendarStore` (`packages/backtesting/src/versioned-universe-calendar-storage.ts`) with a dedicated SQLite catalog + content-addressed canonical-JSON artifacts, append-only triggers, 0600 permissions, realpath containment, separate catalog from dataset/run catalogs; same lineage guarantees as the in-memory stores (1..N no gaps, `recordedAt` never backwards, `supersedesVersion` exactly v−1, no update/delete/prune/expire API, no active-store switching); `loadUniverseSnapshotStore()` / `loadCalendarVersionStore()` rebuild the in-memory stores from disk with full re-validation; `resolveBacktestVersionedStoragePaths()` + `VersionedUniverseCalendarWorkspace` for host adoption (store each version once in order, then load the rebuilt store into run validation). 24 new synthetic-fixture tests (21 storage, 3 host paths); full suite 149 files / 1680 tests passed (baseline 148 / 1656); backtesting build + typecheck passed, ESLint clean on changed files; Chromium browser smoke not run locally, CI not run from this environment.
- [ ] Open follow-up (not this increment): no dashboard route or CLI yet reads/writes the versioned store — callers still build the in-memory stores by hand and pass them to run validation; wiring a host-facing load/store path (dashboard or CLI) is a coordinator/owner decision.
## 2026-11-30 — 24h mission cycle 5, backup agent (local only, base main `adeaffbc`)

- [x] Findings log in the versioned backup bundle (branch `mission/cycle5-backup`, local only — coordinator integrates): durable home for the ledger reconciliation findings log — `BacktestDatasetStore.saveFindingsLog()` / `loadFindingsLog()` persist it beside the catalog as `findings-log.json` (owner-only 0600, atomic staging + rename) and a replacement must extend the stored log (same source/createdAt, every stored check unchanged), so saving can only append checks; backup bundle format version 2 adds a digest-listed `findingsLog` manifest entry (file, log schema version 1, SHA-256, byte length, total checks/findings); restore verifies the bundled log before publishing (digest, strict parse — invented kind refused even with recomputed checksum — manifest counts) and publishes it before the catalog, so an interrupted restore rolls it back; format-version-1 bundles still restore with no stored log; catalog schema version unchanged. `checkIntegrity()` validates the stored log and reports its state; a tampered stored log blocks backup. `BacktestDatasetWorkspace` exposes `saveFindingsLog()` / `loadFindingsLog()`; `@pfo/backtesting` now depends on `@pfo/reports`. No delete/prune/expire API; keep-all until the retention policy is approved; no automatic pruning or restore activation. 16 new tests (store round-trip + tamper + version-mismatch + fault-rollback, workspace round-trip, pinned surface lists updated); full suite 148 files / 1672 tests passed (baseline 148 / 1656).
- [ ] Still open from this increment's scope: a dashboard route or operator workflow surfacing the findings log (library + backup only so far); any retention/expiry decision for log entries (keep-all until approved). Partial-import outcome reports stay out of the bundle by design: no serialize/parse pair or size limit, no defined append-only collection shape, and each report is bound by `sessionChecksum` to the preview and ledger it was committed against, which the bundle does not carry — a durable home for outcome reports, if wanted, is a separate increment.
## 2026-11-30 — 24h mission cycle 5, testing/security/architecture (local only, base main `adeaffbc`)

- [x] Regression + security review of the cycle-4 increments on main (PRs #482–#487): F-S1–F-S5 and C4-1/C4-2 fixes re-verified in place (null-coverage / null-instrument guards, frozen master entries, cyclic-config WeakSet, quality-gate known-instrument skip, benchmark validated with the supplied evidence); strategy definitions, AI harness config, versioned stores, run-report exporters, static-file serving, backup restore and the operator-token gate reviewed — no confirmed defect in those surfaces.
- [x] Fixes, all reproduced before fixing: (C5-1, Medium) the real-ledger adapter aggregated holdings under a NUL-joined `instrumentName + instrumentType` key, so two distinct instruments colliding across the separator (e.g. `A\u0000B`/`C` vs `A`/`B\u0000C` at the same price) silently merged into one holding — now a JSON-array key; (C5-2, Low) the same F1 class in the dashboard portfolio report's duplicate-position check (`accountId + NUL + instrumentId`), which falsely rejected two distinct positions as duplicates — now a JSON-array key; (C5-3, Medium) the advisory evaluation harness threw `TypeError` on a cyclic caller-supplied request or response provenance (`JSON.stringify` in `evaluateAdvisoryProvider` / `evaluateAdvisoryResponse`, same class as F-S5) — a cyclic request is now a `RangeError` invalid prompt, a provider mutating the request into a cycle compares as changed, and an uncomparable provenance fails the `provenance-echoed` check with a verdict; (C5-4, Low) `canonicalize()` in the versioned universe/calendar store recursed without a cycle guard, so a cyclic membership or coverage object (which the validators do not reject — they only read known scalar fields) recursed until stack overflow — it now tracks ancestors and rejects a cycle with a fail-closed `RangeError`, while a shared (non-cyclic) reference still digests. 7 new synthetic-fixture regression tests (1 consolidated holdings, 3 advisory evaluation, 2 versioned store, 1 dashboard portfolio report); full suite 148 / 1663 (baseline 148 / 1656).
- [x] FIRE-planner browser smoke flakiness: NO recurrence — the flake run 46355421535 (2026-11-30T04:46:59Z) failed at step "Verify FIRE planner in a real browser" (confirmed via the jobs API), and every CI run on main since (05:05–12:38 UTC, all cycle-3/4 merges through `adeaffbc`) completed success; the only other failure in the window is the "PFO Parallel Engineering Agents" run 46377221060 (agent-runner steps, unrelated). The smoke script was left untouched per the documented trigger.
- [ ] Open observations (no fix — not demonstrated defects): `validateConsolidatedFamilyRequest` caps neither `paperAccountIds` nor `realLedgerCurrencies` by count (loopback-only, 16 MiB body limit; paper ids effectively bounded by in-session accounts with unknown ids 404ing, real summaries by one account per currency downstream; per-entry work linear — hardening only); strategy-definition `canonicalJson` has no cycle guard but only ever runs on freshly-constructed validated definitions; the resolved harness config holds the caller's provider-config object by reference (provider already constructed from scalar fields; no post-hoc effect). Chromium browser smoke not run locally; CI not run from this environment (no push — the coordinator integrates).
## 2026-11-30 — 24h mission cycle 5, ledger/portfolio (local only, base main `adeaffbc`)

- [x] Per-real-account cash splitting in the consolidated family holdings view: `analyzeInvestmentPortfolioPerformance()` now returns reconciled cash per cash account (`cashByAccount`, each balance summing exactly to the currency total — never an allocation), `buildPortfolioOverview()` carries a per-account `accounts` breakdown on each currency summary (positions grouped by `accountId`, cash-only accounts included with zero position figures, per-account market value/unrealised gain null when any open position of that account lacks a valuation), and `realLedgerCurrencyToConsolidatedAccounts()` (`packages/backtesting/src/consolidated-holdings.ts`) contributes one entry per real account (`real-ledger:<currency>:<id>`) when every breakdown account's cash is available, cross-checked fail-closed against the currency-level entry (per-account figure sums, per-instrument holding re-aggregation, unvalued-instrument multiset); where cash cannot be attributed to an account the single currency-level entry is kept with an explicit note and no cash is allocated between accounts; per-account XIRR is null with a documented reason (currency XIRR is computed from combined dated cash flows; no per-account dated series exists); the report validator forbids mixing the unsplit and split entries for a currency; the server route (`scripts/dashboard/paper-portfolio.mjs`) uses the plural adapter and the HTML/CSV exporters render the split entries. 8 new library tests (split, same-instrument-two-accounts, no-breakdown fallback, unavailable-cash fallback, unvalued-only-in-one-account, five rejection cases, validator mixed-family rejection, HTML/CSV split rows), 3 new performance tests (`cashByAccount`, two-account and unavailable cases), 3 new overview tests (two-account split, cash-only account, unavailable cash), request-builder breakdown assertions, and 1 new store test (split via `consolidatedWithReal` with family totals unchanged). No existing test weakened.
- [x] Paper-portfolio persistence design + pure snapshot round-trip: design doc `docs/architecture/IPM-08-PAPER-PORTFOLIO-PERSISTENCE.md` (storage location following `resolveBacktestStoragePaths` patterns, record shape reusing the paper report + cash-movement ledger, explicit operator-kept runs only, keep-all) and the fail-safe, decision-free implementation `packages/backtesting/src/paper-portfolio-snapshot.ts` (`serializePaperPortfolioSnapshot()` / `parsePaperPortfolioSnapshot()` / `validatePaperPortfolioSnapshotRecord()` / `paperPortfolioSnapshotDigest()` — canonical JSON + SHA-256 digest, fail-closed validation including the full report validation and cash-ledger reconciliation, 10 MiB limit, byte-exact canonical-form check, no I/O, no store/save/load/delete/prune/expire/retire API, export surface test-pinned). 9 new tests (round-trip incl. a CORP-008 dividend report, digest stability and key-order independence, one-paise cash tamper, non-canonical rejection, oversized/non-string/invalid inputs, unknown-field/format/version rejection, invalid-report rejection, export-surface pin).
- [x] Local verification: full suite 149 files / 1680 tests passed (baseline 148 / 1656; +1 file, +24 tests), backtesting typecheck passed, ESLint clean on changed files, added lines Prettier-clean (the dashboard files carry pre-existing Prettier drift at base); Chromium browser smoke not run locally, CI not run from this environment (no push — the coordinator integrates).
- [ ] Still open from this increment's scope: the paper-portfolio store, save route, resume and backup/restore bundling remain design-only, blocked on the owner approving the retention/licensing policy (D1, D2, D6, D7, D8); per-holding quantities for unvalued real holdings (overview summary does not itemise them); family XIRR / drawdown once a combined dated cash-flow / family-value series exists; the family view requires the backtesting-enabled server even for a real-only family (route returns 503 when the paper store is unconfigured); authenticated/private dashboard routes; F4 workflow-action pinning still blocked (GitHub App lacks `workflows` permission).
## 2026-11-30 — 24h mission cycle 5, market data/AI (local only, base main `adeaffbc`)

- [x] Dataset content-digest verification against bars — verdict DEFINED, not a gap: the digest-of-bars scheme already existed as the CSV importer's private `normalizedDatasetDigest` (SHA-256 of the canonical JSON of the dataset including bars, source minus its raw-artifact digest) and the store already re-derives it on import/load; new shared definition in `packages/backtesting/src/dataset-content-digest.ts` (`computeDatasetContentDigest()` / `verifyDatasetContentDigest()`), the importer now calls it (byte-identical digests), and tests cross-check it against the run-storage canonical JSON. The quality gate now verifies every dataset's recorded `contentDigest` against its bars (new `content-digest` check, `contentDigestPassed` outcome; mismatch or unverifiable is an error). Fixture datasets in the gate, screening and versioned-universe-calendar tests now carry true computed digests. The check verifies consistency, not provenance, and covers the normalized digest only — raw source bytes stay verified by the store, not the gate.
- [x] Walk-forward stability-threshold proposal + descriptive ranking groundwork: proposal doc `docs/architecture/WALK-FORWARD-STABILITY-THRESHOLD-PROPOSAL.md` (Proposed, NOT approved — four candidate forms T-1–T-4, no numeric value proposed, open owner decisions D1–D7, evidence base zero real evaluations); `rankWalkForwardParameterSets()` in `packages/backtesting/src/walk-forward-ranking.ts` (pure, deterministic, caller-chosen metric/kind/direction, no defaults, ties by set id, unavailable metrics unranked with reasons, descriptive only); optional `ranking` step wired into `runWalkForwardEvaluation()` (default result unchanged, including the evaluation digest). 21 new synthetic-fixture tests (6 digest, 10 ranking, 2 gate, 3 walk-forward wiring); full suite 150 files / 1677 tests passed (baseline 148 / 1656 on `adeaffbc`).
- [ ] Open follow-ups (not this branch): the stability-threshold owner decisions D1–D7 in the proposal (metric form, numeric value, evidence bar of real evaluations, breach semantics, minimum data, recording, review cadence) — no threshold is implemented or enforced until the owner decides; a threshold on any metric other than total return / max drawdown / XIRR needs that metric added to walk-forward aggregates under its own reviewed contract first; the gate does not verify raw source bytes (`source.contentDigest`) — that stays the store's job on import/load.
## 2026-11-30 — 24h mission cycle 4, testing/security/architecture (local only, base main `66a4b414`)

- [x] Regression + security review of the cycle-3 increments on main (F-S1–F-S5 fixes, combined quality gate, screening workflow, ledger findings log / import recovery, #476 docs): F-S1–F-S5 fixes verified sound (null-coverage / null-instrument guards, frozen master entries, cyclic-config WeakSet); ledger import recovery and findings log reviewed end to end (per-row outcomes, resume checksum binding, checksum/count recomputation in validators) — no defect found; #476 smoke change is a test-only negative-window widening (1s → 5s) with the assertion unchanged.
- [x] Fixes, both reproduced before fixing: (C4-1, Medium) `runDatasetQualityGate()` threw `TypeError` on a dataset with `instrument: null` while building the known-instrument set, breaking its never-throws-for-defective-data contract (the per-instrument check handled the same dataset as findings) — the set build now skips datasets whose instrument is not a record with a usable id; (C4-2, Medium) `screenInstruments()` validated the benchmark without the supplied corporate-action evidence, so an in-window split against the benchmark's unadjusted prices produced a benchmark return (+10% in the repro) and alphas from a non-comparable series — the benchmark is now validated with the same supplied evidence as the candidates. 2 new synthetic-fixture regression tests; full suite 137 / 1497 (baseline 137 / 1495).
- [x] Read-only review of open PR #480 (consolidated family holdings, head `2d3023c5`, via GitHub web text — no local checkout/build of the PR ref): consolidator library reviewed (HTML escaping complete, CSV formula neutralization, divisions guarded, whole-paise rejection, cost-basis consistency enforced, totals recomputed from positions); consolidated route sits inside the loopback + same-origin backtesting guard with attachment disposition on exports; browser adapter is a pure request builder with a presentation-only report-shape check. No confirmed defect in the PR.
- [x] Read-only review of the dashboard increment (local `integration/cycle3-dashboard`, `2e2854bb`, operator-token gate): token validation is fail-closed at startup (enabled only on exact `true`, ≥32 chars, no whitespace), comparison is timing-safe over SHA-256 digests, missing/malformed/wrong credentials share one generic 401, the status endpoint is intentionally ungated (reveals only whether the gate is on) and still loopback-only, static files remain ungated by documented design (D-2 deferred). No confirmed defect.
- [ ] Open observations (no fix in this branch — PR #480 is unmerged and not mine to modify): the PR #480 real-ledger adapter aggregates holdings under a NUL-joined `instrumentName + instrumentType` key — the same F1 separator-collision class the ledger work just fixed with JSON-array keys (theoretical only: it needs a NUL inside a caller-supplied instrument name/type); `validateConsolidatedFamilyRequest` caps neither `paperAccountIds` nor `realLedgerCurrencies` by count (bounded only by the 16 MiB body limit; loopback-only). Walk-forward + instrument-master interaction reviewed but not reproduced: window runs re-validate the full datasets through the gate, and no false failure was demonstrated — no change. The PR #480 family view still requires the backtesting-enabled server even for a real-only family (known follow-up from the PR itself). Chromium browser smoke not run locally; CI not run from this environment (no push — the coordinator integrates).
## 2026-11-30 — 24h mission cycle 4, Portfolio agent (paper cash management + dividend income, local only)

- [x] Cash management and dividend/income tracking in the paper portfolio on branch `mission/cycle4-portfolio` off main `66a4b414` (local only — coordinator integrates): `corporateActionAdjustments` opt-ins (CORP-007–CORP-008) now forwarded to the paper replay (previously never forwarded, so no paper dividend credit was possible); CORP-008 dividend credits recorded as structured income events + `dividend-credited` history events + cash movements from the simulator's records as-is; explicit cash-movement ledger summing exactly to virtual cash with per-decision reconciliation against simulator cash; cumulative yields (never annualised); interest always zero; P&L identity now includes `+ totalIncome`; TS report validator + HTML/CSV exporters + dashboard validator/renderer updated (backward-compatible for pre-cycle-4 reports). 11 new tests; full suite 138 files / 1506 tests passed (baseline 137 / 1495); typecheck + ESLint clean; Prettier clean on changed files.
- [ ] Open follow-up (not this agent's branch): consolidated holdings (`paperReportToConsolidatedAccount()`, PR #480, unmerged) hard-codes paper dividend/interest income to 0 with a note that paper income is not separately tracked — now stale; it should read the new `totalDividendIncomeMinorUnits` / `totalInterestIncomeMinorUnits` report fields once PR #480 lands. Split restatement in paper holdings (CORP-007) remains unsupported and fail-closed; deposits/withdrawals remain unavailable (would need simulator external-flow support).
## 2026-11-30 — 24h mission cycle 3, Agent 6 (testing/security/architecture)

- [x] Full regression on base main `0849b442`: 133 files / 1424 tests passed; typecheck clean (ordered `tsc -b` + `--noEmit` per package, since `pnpm` is not on PATH in this sandbox); license pins re-verified with the packed-tarball inspector — all 9 MATCH, no failures. `pnpm audit` could not run here (no pnpm binary; `npm audit` refuses the repo's `devEngines` pnpm pin); CI audit on the pushed head remains the authority.
- [x] Security fixes F-S1–F-S5 (`packages/backtesting/src/market-data-validation.ts`, `instrument-master.ts`, `ai-provider-evaluation.ts`): never-throws contract restored for `validateHistoricalDataset()` (`coverage: null` and `instrument: null` threw `TypeError`) and `checkDatasetInstrument()`; `validateDatasetSetConsistency()` no longer reports an `instrument: null` dataset as valid; instrument-master entries are now copied and frozen at registration as the module docstring claims; the advisory credential scanner now terminates on cyclic configs (WeakSet visited set). 6 new synthetic-fixture regression tests; full suite 133 / 1430.
- [x] Security review of cycle-2 surfaces: paper-portfolio routes (loopback + origin + content-type + body-limit guards, ID-only dataset references, server-derived strategy descriptor, in-memory only), ledger import/export (preview-before-commit, duplicate gate re-run at commit, 10 MiB / 100k-row limits, formula neutralization), AI advisory layer (credential allowlist + HTTPS + userinfo rejection, advisory-only harness) — no auth bypass, path traversal, injection or credential-leak defect found. No misleading UI claims found beyond the already-labelled synthetic example request in `apps/dashboard/paper-portfolio.js` (fake `a…a` cost-model digests in a prefilled template the operator must replace; caller-supplied cost digests are provenance claims by design, as with the run route).
- [x] Architectural consistency: no dead cycle-2 exports (all referenced), no TODO/FIXME/placeholder implementation presented as complete, no `Math.random`/`Date.now` in backtesting src. Duplicated request-validation helpers (`fail`, `isPlainObject`, `requirePlainObject`, `requireExactKeys`, `requireCanonicalTimestamp`, `validateDatasetSelections`, `validateDecisionTimes`, `validateExecutionAssumptions`) between `scripts/dashboard/backtesting-run.mjs` and `scripts/dashboard/paper-portfolio.mjs` — flagged, not refactored (identical except limit-constant names; each route module is self-contained and paper-portfolio already imports the shared `canonicalJson`/`sha256Hex` from backtesting-run; a shared `request-validation.mjs` extraction is a coordinator decision).
- [ ] FIRE-planner browser smoke flakiness (CI run 46355421535): no genuine defect found — documented in CHANGELOG; if it recurs, replace the 10 `waitUntil: 'networkidle'` waits with `domcontentloaded` plus the element waits the script already asserts. Main CI green since.
- [ ] F4 workflow-action pinning: still blocked (GitHub App lacks `workflows` permission, 403 verified twice); not attempted by this agent. Agent 1 investigating the route.
- [ ] Open observations (no fix): the checked-in `docs/security/DEPENDENCY_LICENSE_INVENTORY.md` snapshot is dated 2026-10-10 (152 packages / 9 review) while a fresh generation from the current install reports 154 / 11 (BlueOak-1.0.0 ×9 + MPL-2.0 ×2); refresh it from a fresh `pnpm install --frozen-lockfile`, not from a stale local install (local node_modules here is typescript-eslint 8.72.1 vs lockfile 8.74.0, which also explains a local-only ESLint error on an `eslint-disable` for the 8.73+ rule `no-unsafe-class-instance-assignment` — CI installs the locked version and is green). `validateHistoricalDataset`/`validateCorporateActionEvidenceSet` default `checkedAt` to wall-clock time when `asOf` is omitted (a check timestamp, not a simulation input). `evaluateAdvisoryProvider`/`evaluateAdvisoryResponse` `JSON.stringify` a caller-supplied request/provenance without a cycle guard, so a cyclic request throws `TypeError` instead of failing closed — same class as fixed F-S5, left for the owner of the advisory layer.
## 2026-11-30 — 24h mission cycle 3: ledger reconciliation follow-ups + import error recovery (Agent 3, unpushed)

- [x] Periodic reconciliation checks with a durable append-only findings log (`packages/reports/src/LedgerReconciliationFindingsLog.ts`): pure schedule planning (`planReconciliationChecks`, `nextScheduledReconciliationCheck`, `isReconciliationCheckDue` — explicit start date + interval days, no timer or automatic run) and `appendReconciliationCheckToLog` recording one report per entry (sequence, content-bound checkId, status, counts, full findings, entry checksum); `validateLedgerReconciliationFindingsLog` recomputes counts, checksums and sequence. The log never auto-corrects and has no delete/prune/expire/remove/clear API (test-pinned); keep-all until the retention policy is approved.
- [x] Partial import with explicit per-row outcomes + restart-safe resume (`packages/models/src/investments/InvestmentLedgerImportRecovery.ts`): `commitInvestmentLedgerImportPartial` commits valid, ungrouped rows and reports one outcome per submitted row with the reason for every skip (no keeper chosen between twins; suspected duplicates only under the reviewed override); `resumeInvestmentLedgerImport` verifies previously committed rows against the ledger (already-committed / re-commit / fail-closed on conflict) and refuses a report bound to a different preview via `sessionChecksum`.
- [x] Duplicate-detection hardening beyond the #468 gate: new `suspected-near-duplicate` classification (reference differs only by case/whitespace) in detection, import gate and preview reporting; remaining F1-class separator-joined composite keys replaced with JSON-array keys in export validation, preview duplicate computation and the reconciliation report's holding/cash keys.
- [x] Local verification: full suite 135 files / 1460 tests passed (baseline 133 / 1424; +2 files, +36 tests), models 16 / 144, reports 5 / 55, package builds/typecheck passed, ESLint clean on changed files; Chromium browser smoke not run locally, CI not run from this environment (no push — the coordinator integrates).
- [ ] Still open from this increment's scope: a dashboard route or operator workflow surfacing the findings log and partial-import outcomes (library-only so far); a durable (SQLite/file) home for the import outcome reports — the report type is validated but has no serialize/parse pair, size limit or collection shape, and is bound by `sessionChecksum` to its preview and ledger, so it stays out of the backtest backup bundle (cycle 5); any retention/expiry decision for log entries (keep-all until approved). The findings log itself gained its durable home and backup/restore bundling in cycle 5 (see the cycle-5 section at the top).
## 2026-11-30 — 24h mission cycle 3, Agent 2 (consolidated family holdings, uncommitted — local branch `mission/cycle3-portfolio`)

- [x] Consolidated family holdings / multi-account reporting: pure consolidator in `@pfo/backtesting` (`packages/backtesting/src/consolidated-holdings.ts`: `buildConsolidatedHoldingsReport()`, `paperReportToConsolidatedAccount()`, `realLedgerCurrencyToConsolidatedAccount()`, `validateConsolidatedHoldingsReport()`, `renderConsolidatedHoldingsHtml()`, `renderConsolidatedHoldingsCsv()`) — per-currency family report from per-account inputs (one per paper account, one per real-ledger currency) with per-account and family totals, allocation by instrument and by asset class, realised/unrealised gains, dividends, interest, fees and taxes; integer minor units, no FX conversion, paper and real never merged into one account, consolidator never reads the real ledger or a paper portfolio object. Real figures converted major→whole paise (never rounded) and totals recomputed from positions; family holdings value / unrealised P&L / net gain / total value suppressed when any contributing account is incomplete; family XIRR and drawdown always unavailable with documented reasons (no invented series); total return on open cost is a descriptive ratio; asset class caller-supplied only (`unclassified`/`mixed`); standalone script-free HTML and spreadsheet-safe CSV exports. Full suite 135 files / 1449 tests passed (baseline 133 / 1424; +2 files, +25 tests).
- [x] Dashboard consolidated routes + family view: `GET`/`POST /api/v1/backtesting/paper-portfolios/consolidated` (`scripts/dashboard/serve.mjs`, store in `scripts/dashboard/paper-portfolio.mjs`; GET paper-only, POST selected paper accounts plus per-currency real-ledger overview summaries, `?format=html|csv` exports; nothing persisted, no real ledger record read or written) and a "Consolidated family holdings" block in the portfolio-overview view (`apps/dashboard/investment-portfolio-overview.js`, `apps/dashboard/consolidated-holdings.js`) with Load / Download family HTML / Export family CSV; the loaded family view is cleared whenever the overview re-renders. Docs: `docs/architecture/IPM-08-CONSOLIDATED-HOLDINGS.md`, `packages/backtesting/README.md` section, CHANGELOG entry.
- [ ] Still open from this increment's scope: paper-portfolio persistence or backup/restore bundling (retention decision open — keep-all until approved, no auto-store); the family view requires the backtesting-enabled server even for a real-only family (route returns 503 when the paper store is unconfigured); per-real-account cash splitting — done in cycle 5 (see the cycle-5 section above); per-holding quantities for unvalued real holdings (overview summary does not itemise them); family XIRR / drawdown once a combined dated cash-flow / family-value series exists; authenticated/private dashboard routes; stored/versioned universe and calendar workflow; live AI provider decisions. F4 workflow-action pinning still blocked (GitHub App lacks `workflows` permission).
## 2026-11-30 — 24h mission cycle 3, Agent 5 (frontend & product experience, local only — coordinator integrates/pushes)

- [x] Authenticated dashboard routes — design first (D-1): `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` (threat model T1–T5, options A–E, route-protection matrix, upload/file-selection boundary, what must NOT be built, owner decisions D-1–D-6). Implemented ONLY the reviewed increment: loopback-only operator-token gate (`scripts/dashboard/operator-auth.mjs` + `serve.mjs` wiring) behind `PFO_DASHBOARD_OPERATOR_AUTH_ENABLED=true` + `PFO_DASHBOARD_OPERATOR_TOKEN` (≥32 chars, no whitespace), fail-closed at startup, timing-safe compare, generic 401, ungated status endpoint revealing only the on/off state. No login form, session, cookie, password, TLS, or LAN/public exposure; static files deliberately ungated; browser UI shows gate state only and never handles a token. Live smoke check of the real server verified gate on/off behaviour.
- [x] Dashboard quality: portfolio overview shows dividend and interest income as separate lines (card + standalone HTML export) alongside the combined total, from the same ledger figures; drawdown report limitation re-scoped to the real-ledger calculation (no longer claims corporate actions are unsupported everywhere); Simulation runs and Paper portfolio notes now state the operator-token gate is opt-in instead of claiming no login unconditionally.
- Local verification: dashboard suites 57 files / 635 tests passed (baseline 55 / 621; +2 files, +14 tests), full suite 135 files / 1438 tests passed (baseline 133 / 1424), ESLint clean on changed files, live smoke check of the real server with the gate on and off. No existing test weakened; Chromium browser smoke not run locally; CI not run from this environment (no push — the coordinator integrates).
- [ ] Still open from this increment's scope (owner decisions D-1–D-6 in the design doc): whether the operator-token gate is accepted (D-1), browser session + login form so the UI works with the gate on (D-2), client certificates (D-3), OS/proxy auth (D-4), token lifecycle/rotation (D-5), any non-loopback access (D-6, default no). Paper-portfolio persistence, stored/versioned universe and calendar workflow, and a time-weighted real-ledger return/drawdown remain open as before.

## 2026-11-30 — 24h mission cycle 2 (PRs #469–#474 merged into main `d6727d5f`)

- [x] Paper portfolio reporting exports IPM-08.6 (#469): `validatePaperPortfolioReport()`, `renderPaperReportHtml()`, `renderPaperReportCsv()`; full suite 127 files / 1338 tests at merge time (backtesting 18 / 277).
- [x] Ledger reconciliation report + strict JSON/CSV import/export (#470): reconciliation findings never auto-correct; preview-before-commit import through the #468 duplicate gate; round-trip export re-imports identically; full suite 127 / 1338.
- [x] Paper portfolio dashboard routes + `#paper-portfolio` view + real-ledger overview (#471): in-memory paper accounts, HTML/CSV exports, misleading corporate-action footer fixed; coordinator integration fix for the XIRR validator field; full suite 129 / 1355.
- [x] Corporate-action adjustment opt-ins CORP-007/008 + AI provider-layer evaluation (#472): split restatement (holdings only) and dividend cash credit, both default OFF and labelled caller assumptions; provider-independent Bedrock/Claude evaluation doc + advisory-only harness, no credentials/outbound calls; full suite 131 / 1378.
- [x] Historical-data validation cross-checks + instrument master + corporate-action reporting (#473): adjustment-ambiguity/double-counting, calendar mismatch, conflicting duplicates, in-memory NSE/INR registry (no hardcoded lot/tick values); full suite 133 / 1416.
- [x] Security fixes F1–F3 (#474): ledger composite-key collision, market-data validation never-throws contract, advisory URL-credential rejection; full suite 133 / 1424; license pins re-verified (all 9 MATCH).
- [ ] F4 workflow-action pinning (`.github/workflows/deploy-dashboard.yml`): blocked — Muse GitHub App token lacks `workflows` permission (403 on tree creation, verified twice). Needs App permission grant or a push via the repo automation token. Cycle 3 (2026-11-30): findings in `docs/architecture/F4-WORKFLOW-ACTION-PINNING-FINDINGS.md` — 5 unpinned actions with commit SHAs resolved via the public API; the documented `PFO_AUTOMATION_TOKEN` scope lists no Workflows permission, so the token route is unverified and needs one owner-side trial. No push attempted. The new `stale-pr-detection.yml` workflow in this branch is subject to the same block (separate commit).
- [ ] Main CI FIRE-planner browser smoke flakiness: run #2193 (CI 46355421535) failed on a tree identical to a passing PR head; not repeated since. Cycle 3 (2026-11-30): step-level API evidence confirms the failure was isolated to step 24 "Verify FIRE planner in a real browser" (steps 1–23 success); exact browser error unobservable (CI logs 403 via public API). Findings + retry/monitoring recommendation in `docs/operations/fire-planner-smoke-flakiness.md`. One test-strength fix: the stale-comparison negative-download window widened 1s → 5s (false-pass risk only; assertion unchanged). No defect reproduced locally (no Playwright/Chromium in sandbox); no timeout loosened, no assertion weakened.
- [ ] Follow-ups: combined dataset + instrument-master + evidence quality gate; walk-forward forwarding of corporate-action opt-ins; authenticated dashboard routes; stored/versioned universe and calendar workflow; live AI provider decisions.
- [ ] F4 workflow-action pinning (`.github/workflows/deploy-dashboard.yml`): blocked — Muse GitHub App token lacks `workflows` permission (403 on tree creation, verified twice). Needs App permission grant or a push via the repo automation token.
- [ ] Main CI FIRE-planner browser smoke flakiness: run #2193 failed on a tree identical to a passing PR head; not repeated since. Investigate/retry the smoke test if it recurs.
- [x] Follow-ups (2026-11-30, 24h mission cycle 3, Agent 4, unpushed — coordinator integrates): combined dataset + instrument-master + evidence quality gate (`runDatasetQualityGate()` / `checkInstrumentReadiness()`, enforced through `validateBacktestRunConfiguration()` when a master is supplied); walk-forward forwarding of the corporate-action opt-ins CORP-007/008 (forwarded into every window run, default OFF, recorded per window); screening/research workflow (explicit universe + quality gate + benchmark comparison, descriptive only). ADR §10, acceptance §N; backtesting 24 files / 373 tests passed locally (was 22 / 344; +2 files, +29 tests), package typecheck passed, ESLint clean on changed files.
- [ ] Follow-ups still open: authenticated dashboard routes; stored/versioned universe and calendar workflow; live AI provider decisions.

# Product Backlog

## 2026-11-30 — Cycle 2: paper portfolio dashboard and portfolio overview reporting (Agent 5)

- [x] Add paper-portfolio dashboard routes (`POST/GET /api/v1/backtesting/paper-portfolios`, `GET /:id`, `POST /:id/orders`, `/cancel`, `/advance`) behind `PFO_BACKTESTING_ENABLED=true` and the loopback-only check (`scripts/dashboard/paper-portfolio.mjs`, `serve.mjs`): creation mirrors the run route (dataset ID/version references only, explicit universe/calendar, explicit costs/slippage/tax including zero, server-derived `paper-portfolio` strategy descriptor, caller-supplied `strategy` rejected); in-memory store only, restart discards every account; no persistence, broker, live order or household-ledger mutation.
- [x] Add the `#paper-portfolio` dashboard view (`apps/dashboard/paper-portfolio.js`) with create/place-order/cancel/advance controls, report rendering (holdings, cash, value, realised/unrealised P&L, fees, taxes, slippage, total return, maximum drawdown, XIRR with unavailable reasons, order/fill/event history, limitations) and standalone HTML + CSV exports from the same data (`apps/dashboard/paper-portfolio-report.js`, identity-checked before export). `PaperPortfolioReport` now carries the simulator's base XIRR (`xirr`/`xirrUnavailableReason`).
- [x] Extend the real-ledger portfolio overview with per-currency total return on open cost (descriptive ratio, not time-weighted), an explicit drawdown-unavailable statement with its reason, a standalone HTML export, and `TotalReturnOnCost`/`DrawdownStatus`/`DrawdownReason` CSV columns (22 → 25). No existing figure changed.
- [x] Fix the misleading Simulation runs footer: it no longer claims corporate actions are unsupported/unenforced (superseded by CORP-002–CORP-006 enforcement); it now states enforcement from supplied evidence with no price/holding/cash adjustment. Static test pins the corrected wording.
- [x] Add Paper portfolio navigation (sidebar link after Simulation runs; overview deep-dive link; paper section links back to both). Docs: `docs/architecture/IPM-08-PAPER-PORTFOLIO-DASHBOARD.md`, CHANGELOG entry. Local verification: scripts/dashboard + apps/dashboard 55 files / 621 tests passed (baseline 53 / 606; +2 files, +15 tests), backtesting 17 files / 263 tests passed, backtesting typecheck passed, ESLint clean on changed files; live smoke check of the real server wiring returned 200 for the paper list, 404 for an unknown account, 200 for `paper-portfolio.js`. Chromium browser smoke not run locally; CI not run from this environment (no push — the coordinator integrates).
- [ ] Still open from this increment's scope: paper-portfolio persistence or backup/restore bundling (needs the retention decision — keep-all until approved; no auto-store), stored/versioned universe and calendar workflow (paper creation still takes explicit JSON), authenticated/private dashboard routes, and a time-weighted total return / drawdown for the real ledger (needs a dated portfolio value series — not computable from manual valuations alone).
## 2026-11-29 — Workstream J: backtest run-result persistence (reviewed persistence contract)

- [x] Design and implement the run-result persistence contract (`docs/architecture/IPM-08-RUN-RESULT-PERSISTENCE.md`, ADR §9, acceptance §M): one run record holds the complete `SimulationRunResult` plus the complete `BacktestRunConfiguration`; the run-record id is the SHA-256 digest of the canonical JSON of `{ format: 'PFO-BACKTEST-RUN-RESULT', formatVersion: 1, configuration, result }`; records live in a dedicated SQLite run catalog (`runs.sqlite`) with immutable canonical-JSON artifacts, following the dataset-storage patterns; no dataset-catalog migration.
- [x] Implement `BacktestRunStore` / `BacktestRunWorkspace` (`packages/backtesting/src/run-storage.ts`, `run-workspace.ts`) with `resolveBacktestRunStoragePaths()` host resolution: write/read-by-id/list/verify/digest-integrity, byte-faithful canonical-JSON round-trip, idempotent re-store of identical content, a different re-run as a new record, fail-closed validation (unknown dataset version against caller-supplied provenance, missing digest, non-canonical timestamps, non-INR currency, result/configuration mismatch, full money reconciliation), tamper/missing-artifact failure that is never silently repaired or served, append-only SQLite triggers, `0600` catalog permissions, `realpath` containment checks, and refusal to share a dataset catalog file.
- [x] No delete/prune/expire API exists for stored runs (test pins its absence); retention is keep-all until the proposed retention/licensing policy (Workstream G) is approved. No dashboard route, no run backup/restore bundle, no restore activation (G's D1, needs owner approval) — deliberately left out.
- [x] Add 23 synthetic-fixture tests in `packages/backtesting/tests/run-storage.test.ts` (stored results are genuine `runSimulation()` outputs) and 3 run-path tests in `packages/backtesting/tests/host-storage-paths.test.ts`; update ADR §4/§7, acceptance §G/§J/§K, package README and CHANGELOG. Local verification: full suite 108 files / 1068 tests passed (+1 file, +26 tests), backtesting 8 files / 136 tests, root build/typecheck/ESLint passed; Chromium browser smoke not run locally and `pnpm audit` blocked by sandbox policy; CI not run from this environment (no push). PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.
- [ ] Decide retention/licensing policy for run records (Workstream G), run backup/restore bundling, restore activation (G's D1), and whether the dashboard run route stores every run automatically or only operator-kept runs.
## 2026-11-29 — Workstream H: lot-size / tick-size / fractional-share / short-position policies

- [x] Add explicit, optional, fail-closed quantity policies to the simulator (`packages/backtesting/src/quantity-policies.ts`, `SimulationQuantityPolicies` on `SimulationRunInput`): per-instrument lot-size rules (`reject-order` / `round-down-to-lot`, enforced at placement, rounding recorded) and tick-size rules (`reject-order` / `round-to-nearest-tick`, constraining only the executed slippage-adjusted fill price on a grid anchored at zero, rounding recorded per fill as `tickAdjustmentMinorUnits` so reported slippage stays pure slippage). No per-run default and no NSE value hardcoded — a rule applies only where the caller supplies it per instrument.
- [x] Fractional shares stay rejected by default; the explicit opt-in (`fractionalShares: { enabled: true, maxDecimalPlaces }`, 1–6 places) is labelled a caller assumption in every run result, quantities are held internally as scaled integers, and a fill quantity is reduced to the largest quantity whose fill value is representable in whole paise (recorded as a partial-fill shortfall) — an order with no representable quantity is rejected, never rounded silently. A holding that cannot be valued in whole paise rejects the run.
- [x] Short positions stay rejected with no opt-in: any `shortPositions` mode other than `rejected` rejects the run, because borrow cost, margin, forced buy-in and settlement semantics cannot be modelled without inventing them. Sells remain limited to settled holdings.
- [x] Every policy is validated fail-closed (unknown instrument, duplicate rule, malformed field or unknown key rejects the run) and recorded in every run result (`quantityPolicies`, `quantityPolicyLimitation`); the open decisions (actual NSE lot/tick values per instrument, fractional-share permission, short-sale borrow/margin rules) are recorded in code, ADR §5 item 7 / §6, acceptance §J (SIM-021–SIM-031) and here. No existing test weakened.
- [x] Add 11 simulator tests (tests 28–38, SIM-021–SIM-031) and 9 policy-validation unit tests (`packages/backtesting/tests/quantity-policies.test.ts`); backtesting 8 files / 130 tests, full suite 108 files / 1062 tests passed locally. Update ADR §2.8/§5/§6, acceptance §J, `packages/backtesting/README.md` and `CHANGELOG.md` (Unreleased). Chromium browser smoke not run locally and `pnpm audit` blocked by sandbox policy; CI not run from this environment (no push — the coordinator integrates).
- Still open from this workstream: the owner decisions themselves (actual NSE lot/tick values, fractional-share permission, short-sale borrow/margin rules). PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.
## 2026-11-29 — Simulator dashboard integration (Workstream F)

- [x] Add a dashboard simulation-run view/route (`POST /api/v1/backtesting/runs`, `scripts/dashboard/backtesting-run.mjs`, `apps/dashboard/backtesting-run.js`, section `#backtesting-runs`) behind the existing `PFO_BACKTESTING_ENABLED=true` opt-in and the loopback-only API check: a run takes an explicit run configuration (without `strategy`), explicit universe/calendar JSON, dataset references by `{ id, version }` to already-imported immutable datasets, decision times, explicit per-decision order intents and explicit execution assumptions, and returns the `runSimulation()` result (engine `simulation-v2-next-bar-open`) — per-decision audit trail, fills, costs, portfolio value, total return/drawdown/XIRR with unavailable reasons, limitations/disclosures and the survivorship statement. No live data, broker, household-ledger mutation or run-result persistence.
- [x] Safe browser input: the run request accepts no file input and no filesystem path (dataset-ID-only references, following the restore endpoint's backup-ID-only pattern); the only upload path remains the existing CSV import with its server-side validation. A caller-supplied `strategy` in the configuration is rejected; the server derives the `explicit-orders` strategy descriptor digests (SHA-256 of the canonical orders JSON) so the recorded digests always describe exactly what ran.
- [x] No authentication introduced and no fake login added: the dashboard stays loopback-only (binds 127.0.0.1, rejects non-loopback/cross-origin API requests) and the docs state clearly that there is still no auth/session system and it must not be exposed on LAN/public. Authenticated routes remain a separate, separately reviewed design decision — not satisfied by this work.
- [x] Tests: 11 new request-boundary tests in `scripts/dashboard/backtesting-run.test.mjs` (including equality of the route-built run's metrics/decisions/limitations with a direct `runSimulation()` call on the same explicit orders) and 4 new HTTP integration tests in `scripts/dashboard/serve.test.mjs` (synthetic run through the route matching `runSimulation()` output exactly: final 990,000 paise / INR 9,900, total return −1%; 503/403/415/404/400 guards). All fixtures synthetic and labelled as such.
- [x] Docs: `docs/architecture/IPM-08-SIMULATION-DASHBOARD.md`, simulation-runs section in `packages/backtesting/README.md`, CHANGELOG entry.
- Still open from this increment's scope: run-result persistence, stored/versioned universe and calendar workflow, general strategy authoring (beyond explicit orders), authenticated routes/security design, corporate-action evidence/enforcement, lot/tick policies, benchmark/risk-adjusted metrics, walk-forward evaluation. PR #458 remains draft/open/unmerged; do not merge — the user makes the final merge decision.
## 2026-11-29 — Workstream C: benchmark and risk-adjusted metrics (IPM-08.4)

- [x] Implement benchmark and risk-adjusted metrics under explicit configuration only — no benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is ever defaulted or invented (`packages/backtesting/src/benchmark-metrics.ts`, `packages/calculators/src/RiskAdjustedMetrics.ts`, `SimulationMetricsConfiguration` on `runSimulation()`): volatility (annualised sample standard deviation of daily simple returns over per-decision valuations), Sharpe (explicit annual risk-free rate, annual-to-daily by compounding), Sortino (explicit annual minimum acceptable return, downside deviation below it), turnover (gross traded value buys+sells before costs / average decision valuation, per run), benchmark comparison (benchmark total return from latest visible closes, arithmetic alpha, tracking error, information ratio) with benchmark id/version/content-digest provenance in every run result. Benchmark is a named, versioned dataset supplied as input, never shown to the strategy, never in the traded universe; its bars follow the same point-in-time visibility rules as strategy bars. Missing benchmark/risk-free rate/target rejects the run; uncomputable metrics are reported unavailable with explicit reasons (insufficient history, zero variance, zero downside deviation, zero tracking error, no visible benchmark bar). Integer-paise INR cash accounting unchanged; ratios are floating-point reports only.
- [x] Add 9 calculator tests (`packages/calculators/tests/RiskAdjustedMetrics.test.ts`, hand-computed volatility/Sharpe/Sortino/tracking error/information ratio/turnover, zero-variance and insufficient-history cases) and 12 backtesting tests (`packages/backtesting/tests/benchmark-metrics.test.ts`, synthetic fixtures only: full metric set, benchmark comparison, no-configuration, unrequested metrics, rejected missing benchmark/risk-free rate/target, insufficient history, determinism, late/unavailable benchmark bars, flat untraded run, incompatible benchmarks, corrected benchmark close). No existing test weakened.
- [x] Update ADR §5 item 8 (decided), §6/§7 and acceptance §J/§K (MET-001–MET-012), package READMEs, `.ai/BACKLOG.md` and `CHANGELOG.md`. Local verification: full suite 109 files / 1063 tests passed (+2 files, +21 tests), backtesting 8 files / 122 tests, calculators 16 files / 147 tests, root build/typecheck passed, ESLint clean on both changed packages; Chromium browser smoke not run locally; CI not run from this environment. PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.
- Still open from this increment's scope: corporate-action evidence/enforcement, lot/tick policies, walk-forward evaluation, run-result persistence and dashboard integration. PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.
## 2026-11-29 — Workstream G: retention/licensing policy proposal + crash-safe restore activation design (PROPOSED, not approved)

- [x] Retention/licensing policy proposal as a document, not code: `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md` (status Proposed, 2026-11-29). Covers data licensing (categories `reviewed-permissive` / `reviewed-restricted` / `reviewed-prohibited` / `unreviewed` / `unknown`, evidence-not-proof, no provider terms claimed), proposed retention per artifact type (source artifacts, dataset versions, catalog, managed backups, restore generations, orphans, staging — indefinite by default, keep-all backups recommended), provenance, backup retention, storage growth (ceilings, review thresholds that trigger review, never deletion), the only permitted manual deletion process (explicit, per-item, owner-confirmed, auditable, never automatic), auditability (existing provenance, deletion-ledger gap), and legal/operational constraints. Records 8 open decisions (D1–D8) and the owner approval needed before any implementation.
- [x] Crash-safe restore activation design as a document, not an implementation: `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md` (status Proposed, 2026-11-29). Covers generation identifiers (UUID, never reused), generation manifest (`PFO-BACKTEST-GENERATION` v1), atomic switching via a pointer file + atomic rename + fsync (recommended over symlink/env-var/in-place-copy options, with reasons), the §7 activation sequence and its preconditions, recovery after interruption at every step (one atomic commit point; pointer authoritative; no auto-rollback; fail closed on startup), rollback as re-activation of the superseded generation, single-writer lock concurrency, backup/generation visibility, failure recovery, and a test plan for the future implementation. Records 8 open decisions (D1–D8); D1 (approve the pointer-file design) is required before any activation code.
- [x] Fail-safe code only: pure generation-manifest validation helper `packages/backtesting/src/generation-manifest.ts` (`parseGenerationManifest`, `validateActivationPreconditions`, `isGenerationId`; no I/O, no switching, no `activate*` function) exported from `@pfo/backtesting`, plus `packages/backtesting/tests/generation-manifest.test.ts` (13 tests) and `packages/backtesting/tests/no-automatic-deletion.test.ts` (3 tests: no delete/prune/expire/purge API on the store or workspace surface, pinned prototype surface, `checkIntegrity()` reports an orphan without deleting it). No deletion, pruning, expiry, rotation, pointer, lock, endpoint or active-store switching code was added; no `simulation.ts` or other engine changed.
- [ ] Owner decision on both proposals (retention D1–D8, activation D1–D8). Until D1 of each is approved: no deletion code, no retention timer, no backup rotation, no pointer/lock/activation code. Implementation of any approved part is a separate, reviewed change. PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.

## 2026-11-29 — TIME-006/EXEC-001 next-bar-open execution engine (v2, supersedes the v1 same-bar-close slice)

- [x] Replace same-bar-close fills with next-eligible-trading-session open execution (`simulation-v2-next-bar-open`): decisions use only the TIME-007/UNI-007 projection; a signal never executes on its own bar; the fill bar is the next calendar session opening after the decision, resolved under the documented fill-bar visibility rule (calendar session, `recordedAt` within the run cutoff, `availableAt` present, only the `open` used); costs/slippage apply to the actual open fill price; fills settle chronologically (pending until their session opens); membership checked at decision and at fill open; missing/ambiguous fill bars and absent next sessions reject explicitly with reasons; every execution record retains signal time, execution time, fill bar, fill price and rejection reasons.
- [x] EXEC-001 acceptance fixture now passes exactly as test 19 (final INR 981, −1.9%); EXEC-002 (no next bar → unfilled/expired), holiday/weekend calendar sessions, fill-time membership, corrected fill-bar opens, pending fills and ambiguous/missing-availability fill bars covered by tests 20–27. 27 synthetic-fixture tests in `packages/backtesting/tests/simulation.test.ts`; full suite 107 files / 1042 tests passed locally.
- [x] Update ADR §2.5/§5/§6 and acceptance §B/§D/§J to the v2 semantics; the v1 same-bar-close deviation is retained only as history and no same-bar-close execution remains in the code.
- Still open from this increment's scope: run-result persistence and dashboard integration (each needs a separately reviewed contract or business decision; see the IPM-08.3/08.4 items below). Corporate-action evidence/enforcement, lot/tick policies in fail-closed/configurable form, benchmark/risk-adjusted metrics and walk-forward evaluation are done — see the IPM-08.4 items below. PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.

## 2026-11-29 — TIME-005/TIME-006 historical backtesting simulator

- [x] Add deterministic `runSimulation()` to `@pfo/backtesting` (`packages/backtesting/src/simulation.ts`), driven by a run configuration + validation context + decision times + strategy + explicit execution assumptions, with `buildDecisionTimeViews()` as its only source of market data and universe membership.
- [x] Execute at the visible bar close for the latest session ended by each decision time, with the deviation from the ADR's next-bar-open proposal (TIME-006/EXEC-001) documented in code, in every run result, in the ADR (§6) and in the acceptance document (§J); no next-bar execution, no intraday, no broker, no live trading.
- [x] Record explicit shortfalls for partial fills (cash/holdings/volume-cap limited); reject non-member orders, missing-price orders (never a stale close), missing-volume orders and unconfigured costs/slippage; integer-paise INR cash accounting; reuse existing drawdown and XIRR calculators with unavailable-reason reporting.
- [x] Document that corporate actions are not supported (contracts carry no corporate-action event evidence; total-return-adjusted prices rejected) and carry the projection's survivorship-bias statement into every run result.
- [x] Add 18 synthetic-fixture tests in `packages/backtesting/tests/simulation.test.ts`; local verification counts to be recorded in `.ai/PROJECT_STATE.md` and `CHANGELOG.md` after the full validation run. CI not run from this environment.
- [ ] Build run-result persistence and dashboard integration. (Next-bar-open execution TIME-006/EXEC-001 is done — see the v2 section above; the same-bar-close slice is superseded. Corporate-action evidence/enforcement, lot/tick/fractional/short policies in fail-closed/configurable form, benchmark and risk-adjusted metrics, and walk-forward evaluation are done — see the IPM-08.3/08.4 items below.) PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.

## 2026-11-24 — IPM-08.3 explicit local dataset-management workflow

- [x] Add explicit `BacktestDatasetWorkspace.open()` initialization using OS-resolved paths; no dashboard-startup auto-initialization.
- [x] Add a byte-preserving UTF-8 CSV import workflow with explicit metadata, size guard, canonical parser and persisted immutable source evidence.
- [x] Expose list, verified load, integrity report, standalone backup, and non-overwriting restore through one host-facing library boundary.
- [x] Add tests for initialization/import/list/load/integrity, malformed UTF-8, NSE-only rejection, backup/restore round-trip, destination non-overwrite and path separation.
- [x] Verify implementation head `097d3e7ef43a1ee091011429c43b6adbd2afb56e`: CI #2153 and Secret Scan #1949 passed — lint, typecheck, build, 105 test files / 979 tests, synthetic benchmark and both Chromium browser smoke tests.
- [ ] Build authenticated private dashboard routes and safe browser upload/file-picker integration; no arbitrary filesystem paths from browser input.
- [ ] Define retention/licensing policy before implementing any deletion or expiry behavior. (Proposal delivered 2026-11-29 by Workstream G — `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`, status Proposed, not approved; owner decisions D1–D8 still open. Still no deletion or expiry behavior.)
- PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or simulator integration.

## 2026-11-22 — IPM-08.2 storage hardening and verification

- [x] Enforce database-level append-only semantics for source-artifact, dataset-version and normalized-observation rows with SQLite UPDATE/DELETE triggers; cover all six forbidden mutation paths and retain a deliberate guard-bypass corruption test.
- [x] Add deterministic interruption/recovery tests for import transaction interruption, orphan-artifact detection after reopen, backup staging cleanup and restore publication rollback. These are injected software fault boundaries, not physical power-loss certification.
- [x] Enforce fail-closed resource ceilings: 64 MiB source CSV, 1,000,000 observations per dataset, 16 MiB backup manifest, 512 MiB backup catalog, 100,000 artifacts/versions, 64 MiB per source artifact and 2 GiB aggregate backup artifacts.
- [x] Add a synthetic 10,000-observation storage benchmark and run it in CI; configurable fixture range is 1–100,000 observations.
- [x] Verify latest implementation head `38f9b6c934ad11a764c810b7671e650b873c03b5`: CI #2134 and Secret Scan #1929 passed. CI passed lint, typecheck, package build, automated tests, synthetic benchmark and both Chromium browser smoke tests.
- Benchmark sample from CI #2134 (Node v22.23.5, Linux x64; synthetic fixture only): 10,000 observations / 1,340,007 source bytes; import 739.51 ms (13,522 observations/s); reload 324.32 ms; integrity check 338.26 ms (ok); backup 383.59 ms / 1,340,007 bytes. These are one CI-runner measurement, not a production SLA or representative market-data performance claim.
- [ ] Resolve retention/licensing policy. Do not auto-delete source evidence; define retention only after license/contract obligations are known. (Proposal delivered 2026-11-29 by Workstream G — `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`, status Proposed, not approved; owner decisions D1–D8 still open. No auto-delete exists; pinned by `packages/backtesting/tests/no-automatic-deletion.test.ts`.)
- [x] Define OS-aware host catalog/artifact path configuration. Keep the backtesting catalog separate from the household workspace database and backup snapshot.
- [ ] Integrate the explicit dataset workflow into authenticated host routes and define coordinated operator backup procedures without coupling the catalog to household snapshots.
- PR #458 remains draft/open/unmerged on `feature/ipm-08-backtesting-contracts`. No provider, real market data, simulator, broker or household-ledger mutation is included.

## Next Epic — IPM-08 Point-in-Time Backtesting and Paper Portfolio

**Sub-numbering note (2026-11-29):** the delivered increments use a different sub-numbering than the original plan below, and history is not renamed. Delivered: 08.2 = storage hardening/path resolution, 08.3 = dataset workflow, 08.4 = managed backup/restore, 08.5 = browser acceptance, plus an "IPM-08 hardening" increment (catalog `0600` permissions, `realpath` canonicalization, repository-root anchor, `/restore` Content-Type parity) that is deliberately *not* called 08.6. Original plan: 08.2 = import, 08.3 = engine, 08.4 = analytics, 08.5 = paper portfolio, 08.6 = paper reporting — the original engine/analytics/paper items remain open.

### IPM-08.1 — Architecture and domain contracts
- [ ] Inspect and reuse the existing `@pfo/market-data`, portfolio ledger, cash ledger, XIRR, drawdown and reporting contracts.
- [ ] Define immutable historical observations with instrument/exchange identity, OHLCV, currency, adjustment basis, source/licensing, publication/availability/retrieval/knowledge timestamps and explicit point-in-time guarantees.
- [ ] Define strategy identity/version, entry/exit rules, universe membership as-of date, position sizing, rebalance, cash handling, parameters and effective dates.
- [ ] Define explicit simulation assumptions: initial capital, execution timing, order types, fills, trading calendar, brokerage, taxes, slippage, liquidity, corporate actions, benchmark and currency.
- [ ] Define look-ahead, survivorship, publication-delay, revised-fundamental, future-corporate-action, missing-session and overfitting controls.
- [ ] Add `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md` and hand-calculated acceptance scenarios before implementing an engine.

### IPM-08.2 — Historical data import and validation
- [ ] Start with normalized CSV import, preview and strict validation; preserve source evidence and timestamps.
- [ ] Reject duplicate/missing sessions, invalid OHLC relationships, instrument/currency mismatch, future-dated data, adjustment ambiguity and incomplete coverage.
- [ ] Never synthesize missing prices or market sessions.
- [ ] Evaluate a provider adapter only after official API documentation, authentication, licensing, redistribution, rate limits and point-in-time guarantees are reviewed.

### IPM-08.3 — Deterministic backtesting engine
- [x] Process observations chronologically with explicit as-of universe selection and reproducible strategy versions. Implemented 2026-11-29: `runSimulation()` in `@pfo/backtesting` consumes only `buildDecisionTimeViews()` projections (TIME-007/UNI-007); the strategy sees one projected view per decision time.
- [x] Apply declared execution, cost, slippage, liquidity and corporate-action assumptions. Implemented 2026-11-29 as next-bar-open execution (engine `simulation-v2-next-bar-open`, superseding the v1 same-bar-close slice): fills at the next eligible calendar session's open with the documented fill-bar visibility rule; costs/slippage must be explicitly configured including zero, otherwise the run is rejected; volume cap `floor(volume * participation)` applied as a retrospective check against the fill bar's realised volume, with partial fills and explicit shortfalls; EXEC-001 fixture passes exactly.
- [x] Maintain isolated simulated cash/positions and immutable event journal. Implemented 2026-11-29: integer-paise (INR-only) cash accounting, whole-share holdings, per-decision audit trails; no household-ledger mutation.
- [x] Validate against independently hand-calculated cases; no look-ahead or survivorship leakage. Implemented 2026-11-29: 27 tests in `packages/backtesting/tests/simulation.test.ts` (18 in the v1 slice, 9 added for the v2 next-bar-open engine) with hand-calculated cash/cost/slippage expectations, TIME-005 eligible-prefix proof, late-arriving/corrected-bar cases via the real projection, the exact EXEC-001 fixture (final INR 981, −1.9%), and the projection's survivorship-bias statement carried into every run result.
- [x] Build the next-bar-open execution engine required by TIME-006/EXEC-001. Implemented 2026-11-29 (engine `simulation-v2-next-bar-open`): fills at the next eligible calendar session's open, never on the signal bar; the v1 same-bar-close slice is superseded and no same-bar-close execution remains in the code.
- [x] Define the corporate-action evidence contract and enforcement (CORP-002–CORP-006). Implemented 2026-11-29: `CorporateActionEvidence` (split/dividend/rights/merger/spin-off/delisting with instrument, effectiveAt, availableAt, recordedAt, source evidence and per-type numeric field) on the run validation context; validation of evidence and of the explicitly configured policy (no silent default); total-return rejection preserved, split-adjusted + split event rejected as double counting, `reject-any-action` rejects for any in-window event, `exclude-affected-periods`/`require-complete-events` exclude the instrument for split/dividend at/after the effective time once knowable (re-checked at the fill open) and reject the run for unhandled types, `require-complete-events` rejects late-known actions; projection exposes events only when knowable and effective, with correction resolution and ambiguous-correction fail-closed. No price/holding/cash adjustment is implemented (split restatement and dividend cash credit remain open decisions); absent evidence cannot be detected. 18 new synthetic-fixture tests in `packages/backtesting/tests/corporate-actions.test.ts`; full backtesting suite 8 files / 128 tests passed locally. PR #458 remains draft/open/unmerged; no household-ledger mutation, provider or broker integration.
- [x] Decide lot-size, tick-size, fractional-share and short-position policies in fail-closed/configurable form (Workstream H, 2026-11-29): explicit per-instrument lot/tick rules supplied by the caller only (no NSE value hardcoded or assumed), fractional shares rejected by default with an explicit opt-in labelled a caller assumption and integer-paise accounting preserved, short positions rejected with no opt-in. The actual NSE lot/tick values, fractional-share permission and short-sale borrow/margin rules remain open owner decisions, recorded in code, ADR §6 and acceptance §J (SIM-021–SIM-031).

### IPM-08.4 — Analytics and validation
- [x] Reuse existing CAGR, XIRR, drawdown and risk calculations where their definitions fit. Implemented 2026-11-29 for the simulator: max drawdown via `analyzeInvestmentDrawdownMath` and XIRR via `calculateXirr`, with unavailable-reason reporting; volatility, Sharpe/Sortino, turnover and benchmark comparison added 2026-11-29 (Workstream C) via `analyzeReturnSeriesRiskMath` / `calculateTurnoverRatio` in `@pfo/calculators` and `SimulationMetricsConfiguration` in `@pfo/backtesting`, all under explicit configuration.
- [x] Report returns, drawdown, volatility, Sharpe/Sortino with explicit assumptions, turnover, transaction costs and benchmark comparisons. Implemented 2026-11-29 (Workstream C): `runSimulation()` reports volatility, Sharpe, Sortino, turnover and benchmark comparison (total return, arithmetic alpha, tracking error, information ratio) only under an explicit `SimulationMetricsConfiguration` — no benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is defaulted; uncomputable metrics are reported unavailable with reasons.
- [x] Add in-sample/out-of-sample and walk-forward evaluation with parameter stability checks. Implemented 2026-11-29: `runWalkForwardEvaluation()` in `@pfo/backtesting` composes the existing `runSimulation()` — one independent run per caller-configured window per candidate parameter set, each restarting from the base initial capital, with per-window and aggregate results and descriptive dispersion (mean, population SD, min, max, range) over total return, max drawdown and XIRR only; no stability threshold is defined and no optimisation is performed (no set is selected, ranked or recommended). 17 new synthetic-fixture tests in `packages/backtesting/tests/walk-forward.test.ts`. No optimiser, dashboard integration or run-result persistence.
- [ ] Persist dataset, strategy, engine and assumption versions for reproducibility.

### IPM-08.5 — Separate paper portfolio
- [ ] Create an isolated paper account, virtual cash, positions, simulated orders/fills, costs, taxes and event history.
- [ ] Model partial fills, rejected/expired orders, insufficient virtual cash/holdings and trading-session constraints.
- [ ] Keep paper positions and events separate from real investment accounts, transactions, FIFO lots, cash and valuations.
- [ ] No broker connection or live order routing.

### IPM-08.6 — Paper reporting
- [x] Report virtual cash, positions, value, realized/unrealized P&L, fees/taxes, order/fill history, drawdown and benchmark comparison. Implemented 2026-11-30 in PR #468 (`PaperPortfolio.getReport()`); benchmark comparison only under an explicit metrics configuration, never defaulted.
- [x] Standalone script-free HTML and spreadsheet-safe CSV exports for the paper report, private-only (2026-11-30, 24h mission cycle 2, Agent 2): `renderPaperReportHtml()` / `renderPaperReportCsv()` in `packages/backtesting/src/paper-reporting.ts`, both validating the report fail-closed first (P&L identity, position valuation, order gross/net-cash identities, fill/order agreement, event sequencing, metric value/reason pairing); HTML escapes every dynamic value and contains no script or external asset; CSV quotes every text cell and neutralizes formula-like text; money is integer paise, ratios are raw decimal fractions. Library-only: no dashboard route, download action, file write or persistence. 14 new synthetic-fixture tests in `packages/backtesting/tests/paper-reporting.test.ts`; backtesting 18 files / 277 tests passed locally, package typecheck/ESLint passed, Prettier clean.

## 2026-11-15 — Sprint 16 integration closeout

- [x] Merge PR #453 — flow-adjusted drawdown — merge commit `676de0e57d02c4e69053fc2c156482c2c7cb254f`.
- [x] Merge PR #454 — performance review and historical comparison — merge commit `3657e018f1734550a8256852319275efb37d9ac8`.
- [x] Merge PR #455 — transaction/holdings statement reconciliation — merge commit `26e2f3f7d611e4f4079748a93cea19c9e38aae5c`.
- [x] Merge PR #456 — provider-neutral market-data boundary — merge commit `78783e948926791d8d4280ebaf080e00739ad61e`.
- [x] Merge PR #457 — evidence-grounded research and AI review — merge commit `7db56531b353baa45983e88ed0ef54517740c414`.
- [x] Extend migration-chain tests to verify protected recovery artifacts for every v10→v11→v12→v13 step.
- [x] PR-head CI and Secret Scan passed before each merge. PR #455 dashboard packaging passed.
- [x] Confirm final post-merge main CI #2018 succeeds on `7db56531b353baa45983e88ed0ef54517740c414`. — Retired: superseded by CI #2025 on main closeout head `db739ff0d38fb0da965fd063de4560c54a85a9f6` per `.ai/PROJECT_STATE.md`; #2018 was still running when this item was recorded.

---

## 2026-11-15 — IPM-06 provider-neutral market-data boundary

- [x] **Milestone 1 — Normalized contracts:** define separate identity, quote, historical-bar, fundamentals and corporate-action observations with currency, market timezone, source/licensing, delay, freshness, coverage, adjustment and point-in-time metadata.
- [x] **Milestone 2 — Capability ports:** add optional independent provider capability interfaces, declared-capability conformance validation and synthetic fixtures. No provider is selected or connected.
- [x] **Milestone 3 — Safe execution boundary:** add explicit bounded timeout/retry/cache policy, transient-only retries, cancellation, bounded in-memory TTL cache and sanitized provider errors. No default provider, startup call, credential persistence or outbound network.
- ADR: `docs/architecture/ADR-INVESTMENT-MARKET-DATA-BOUNDARY.md`. Manual valuation entry remains unchanged. Provider-specific adapter work is blocked until official API docs, authentication, terms, license and point-in-time guarantees are reviewed.
- Verified on final code head `6b136b4e4e27f92209a2005df6c143ae29e6048d`: CI #2006 passed (98 test files / 912 tests, lint, typecheck, build and Chromium browser smoke); Secret Scan #1800 passed on 2026-11-15. All three IPM-06 boundary milestones are complete on draft PR #456, stacked on PR #455. No schema migration or new workspace persistence is introduced.


## 2026-11-15 — IPM-05 Option B statement reconciliation implementation

- [x] **Milestone 1 — Evidence contract:** add immutable transaction and holdings statement evidence, stable statement/source-row identities, account/currency references, explicit period/as-of/recorded-at timestamps, provenance and strict arithmetic/reference validation.
- [x] **Milestone 2 — Reconciliation engine:** reconcile transaction rows by exact external reference or conservative exact account/instrument/type/timestamp fallback; report mismatches, ambiguous/duplicate/unmatched rows; compare holdings quantities against the existing FIFO projection at the recorded-at cutoff.
- [x] **Milestone 3 — Private workflow and persistence:** normalized JSON evidence import, private result table, formula-safe CSV export, local storage, JSON backup schema v13, SQLite schema v13 / 20 collections, transactional v12→v13 migration and protected recovery artifact.
- ADR: `docs/architecture/IPM-05-STATEMENT-RECONCILIATION.md`. Focused tests and Chromium browser smoke are included. Final code head dc9a66c30296a9e0e001f5b295f95482fa163d17 passed CI #2000 (95 files / 900 tests), Secret Scan #1794 and dashboard packaging #1236 on 2026-11-15. The three implementation milestones are complete on draft PR #455; merge remains a separate owner decision.
- Explicit exclusions: broker APIs, automatic broker-format guessing, PDF extraction, cash settlement matching, cost-basis/tax-lot reconciliation, corporate actions, in-kind events, FX, price ingestion and automatic ledger correction.


## 2026-11-14 — IPM performance review export delivered (PR #454)

- [x] Add private standalone HTML and spreadsheet-safe CSV exports for the existing ledger-backed portfolio review.
- [x] Reuse the existing FIFO projection and per-currency XIRR; do not add duplicate financial formulas.
- [x] Include currency-separated cost basis, market value, realized/unrealized P&L, dividends, interest, recorded fees/taxes, net gain/loss, valuation provenance, XIRR terminal-value/cash/holdings detail, and exact as-of/recorded-at cutoffs.
- [x] Suppress market value, unrealized P&L and net-gain totals for a currency when any open position lacks eligible valuation evidence; preserve XIRR unavailable reasons.
- [x] Protect HTML from injection, make the report standalone/script-free, neutralize spreadsheet formula text, and keep exports private-only.
- [x] Add report unit tests and Chromium smoke for HTML/CSV downloads and demo/private isolation. CI #1900, Secret Scan #1694 and dashboard packaging #1136 passed on code head ec32db25dd22c822965727e8648b7092f87b7c5c.
- PR #454 is open/draft/unmerged and stacked on PR #453. No merge is authorized by this work.


## 2026-11-14 — IPM-04 historical period comparison delivered on PR #454

- [x] Complete discovery inventory of existing FIFO, cash reconciliation, XIRR, drawdown and reporting contracts; reuse existing financial calculations.
- [x] Add pure historical comparison adapter for independently analyzed periods; validate common scope/account/currency/methodology/recorded-at cutoff and persisted calendar provenance.
- [x] Derive period return only from existing wealth-index endpoints; reuse drawdown/peak/trough/recovery values; reject malformed observations and preserve unavailable periods without partial metrics.
- [x] Add explicit private UI for period labels and exact UTC start/end windows; no auto-generated calendars, dates, prices or missing observations.
- [x] Add standalone script-free HTML and spreadsheet-safe CSV with period return, drawdown, peak/trough/recovery timestamps, coverage, snapshot completeness evidence, limitations, provenance, overlap flags and unavailable reasons.
- [x] Invalidate reports on workspace changes and block exports when the underlying validated source signature has changed.
- [x] Add unit tests, static UI wiring checks and Chromium smoke for private/demo isolation, downloads and stale-source invalidation.
- No schema migration, persistence collection, FX, external market data or tax/accounting assumptions were introduced. Final PR #454 head `01131e7c3f36901aeabd5ffe8f0673cec08c3d05` passed CI #1980, Secret Scan #1774 and dashboard packaging #1216 on 2026-11-15.
- PR #454 remains draft/open/unmerged and stacked on PR #453. No merge is authorized by this work.

## Gated follow-up — transaction statement reconciliation and accounting events

- Transaction-to-position reconciliation remains unimplemented until the statement-evidence contract is approved: source identity, statement period, account/currency, reference matching, duplicate/unmatched/ambiguous rows, opening baseline, closing quantity comparison, correction behavior and recorded-at cutoff.
- Cost-basis adjustments, corporate actions and in-kind contributions/withdrawals require separate event-model, accounting allocation, bitemporal, reversal/restatement and migration/backup decisions. Do not implement them as synthetic trades, fees, taxes or cash movements.

## Overview

This document represents the long-term product backlog for PFO OS.

Work is organized into Epics and implemented through Sprint milestones.

---

# Product Vision

Build an enterprise-grade Personal Family Office Operating System that provides financial planning, analytics, reporting and AI-assisted decision support.

---

## Future Platform Capability — Storage, Backup & Sync

Status

Planned — architecture and requirements first; no cloud provider is enabled by this item.

- Preserve local-first, offline-capable use as the default. No financial records are uploaded unless the user explicitly configures and initiates a supported remote-storage workflow.
- Evaluate Google Sheets as a possible user-owned storage/synchronization adapter, alongside alternatives such as Google Drive app data, a self-hosted API/database, and encrypted file-based backup. Select a provider only after assessing privacy, authentication, data integrity, quotas, portability, offline behavior, and recovery.
- Introduce a provider-neutral storage boundary so domain logic and deterministic financial calculations do not depend on a vendor SDK or spreadsheet layout.
- Treat remote sync as opt-in, with clear account/permission disclosure, explicit connect/disconnect and sync actions, conflict detection, schema/versioning, idempotent writes, retry limits, and visible sync status.
- Never embed OAuth client secrets or access tokens in the browser bundle or repository. Use the minimum required scopes; define token handling, revocation, and account-data deletion behavior before implementation.
- Keep local JSON export/import as a provider-independent escape hatch. Require round-trip, corruption, duplicate-write, partial-failure, conflict, and disconnect tests before calling sync production-ready.
- Do not use a public spreadsheet as a database or publish household financial data. Google Sheets is a candidate, not a final architectural decision; evaluate whether it meets the security and consistency requirements before selecting it.
- Acceptance gate: approved storage/sync ADR, threat/privacy review, data model/schema mapping, migration and recovery plan, automated integration tests, and explicit user opt-in.

## Local SQLite — Future Operational Enhancements

Status

Partially implemented; core local persistence and portable backup/recovery acceptance criteria are complete; remaining operational hardening is deferred.

- Implemented bounded automatic SQLite save retries for transient HTTP 408/429/5xx and network failures: three retries at 1s/2s/4s after the initial attempt; 4xx validation/client errors and 409 conflicts are not retried. Retry exhaustion preserves browser-local data, pauses automatic retry, and a later edit starts a fresh retry window. Manual save cancels a pending retry. CI/Chromium acceptance passed on PR #432 head `4389b2ad109f50d98474b97fc73980241b699469` (CI 1410, 80 files / 715 tests; Secret Scan 1202; packaging 740).
- Evaluate SQLite online-backup API and WAL checkpoint behavior under the actual dashboard lifecycle; document tested shutdown, reopen, and restore procedures before adding automation.
- Consider optional encrypted backup artifacts only after selecting a key-management model that does not place secrets in the browser bundle or repository.
- Consider automatic backup rotation only with an approved retention policy, safe failure behavior, and restore verification. Never silently delete the only known-good backup.
- Consider remote backup or synchronization only through a separately approved provider/security architecture, explicit user opt-in, and conflict/recovery tests. Google Sheets remains a candidate, not a selected database.

These items are not prerequisites for the completed single-user local SQLite milestone. The existing database and portable JSON exports are not encrypted by this feature.

---

# Epic 1 — Platform Foundation

Status

In Progress

Features

- Repository Foundation
- AI Onboarding
- Documentation
- Bootstrap Script
- Configuration
- Governance

---

# Epic 2 — Domain Model

Status

In Progress

Features

- Financial Entities
- Investment Model
- Asset Model
- Property Model
- Insurance Model
- Loan Model
- Goal Model
- Financial snapshot invariants: valid capture date, same-currency non-negative asset/liability totals, and reconciled net worth (PR #223; no history/persistence changes)
- Loan domain model as a specialized Liability, with principal, interest rate, monthly payment, origination/maturity dates, optional lender, and validated terms (PR #224)

---

# Epic 3 — Analytics Engine

Status

In Progress

Implemented

- Return-series analysis now reports the compounded cumulative return across supplied observations, with null for empty series and a dedicated UI/CSV metric.
- CAGR calculation with input validation and edge-case tests
- Annual compound-growth projection with explicit contribution timing and tests
- XIRR calculation for dated cash flows using ACT/365 and bisection; ambiguous multi-sign-change streams are rejected
- Net worth calculation with canonical IDs, same-currency validation, and explicit no-FX behavior
- Asset allocation by caller-supplied category with deterministic ordering and validated weights
- Investment performance analysis using explicit investor-perspective dated cash flows, XIRR, gross contributions/proceeds, net gain, and simple net return on contributions (PR #222); no inferred terminal valuation
- Loan amortization calculator using explicit monthly-rate/payment timing, final-payment cap, UTC month-end handling, and remaining-balance reporting (PR #225)
- Caller-defined progressive tax estimator using ordered marginal brackets and explicit currency; no hard-coded jurisdiction rates, deductions, or credits (PR #226).
- Local dashboard tax estimator UI using caller-defined brackets and shared progressive tax math; no jurisdiction defaults (PR #227).
- Local dashboard loan amortization calculator using shared calculation math, a monthly schedule preview, and full CSV export; no saved loan data or inferred terms (PR #228).
- Local dashboard investment performance calculator using explicit dated investor-perspective cash flows and shared XIRR/performance math; no inferred terminal valuation (PR #229).
- Local investment-performance calculator supports validated date-and-amount CSV import, a preview of contributions and proceeds, and confirmation before replacing entered cash flows.
- Investment-performance calculator offers a separate re-importable `date,amount` cash-flow CSV export alongside the human-readable performance summary export.
- Local compound-growth projection calculator using explicit annual return, contribution amount, contribution timing, and period assumptions; no forecasts or guarantees (PR #230).
- Year-by-year compound-growth schedule with explicit annual contribution timing and full CSV export, limited to 100 annual periods (PR #232).
- Local CSV export of caller-defined tax estimates and exact supplied bracket assumptions, with stale-result invalidation (PR #233).
- Local CSV export of investment-performance summary and exact dated cash-flow inputs, with stale-result invalidation (PR #234).
- Local CSV export of CAGR inputs and calculated annualized rate, with stale-result invalidation (PR #235).
- Local CSV export of saved-goal progress in the private workspace, with formula-safe goal names and no new persistence (PR #236).
- Print-ready financial summary with a browser Print / Save as PDF action; retain the self-contained offline HTML report as the source artifact (PR #237).
- Chromium regression stubs the popup's print method and asserts the print workflow actually invokes it (PR #238).
- Monthly cash-flow trend table grouped from existing dated transactions; no separate snapshot persistence or forecasts (PR #239).
- Monthly cash-flow trend shows each month's savings rate as net divided by income, with an unavailable marker for months with zero income; the monthly CSV export includes the same metric.
- Local CSV export of monthly cash-flow trend totals and transaction counts (PR #240).
- Annual cash-flow trend table grouped from saved transaction dates, with income, expenses, net, savings rate, transaction count, and an explicit empty state; historical only, no forecasts (delivered in PR #271).
- Annual category breakdown for a selected recorded year, including income, expenses, expense share, net, transaction count, and local-only CSV export.
- Monthly category breakdown for an explicitly selected recorded month, independent of transaction-list filters, with expense share, historical-only wording, and guarded local CSV export (implemented in this change).
- Compare two explicitly selected months of recorded cash flow by income, expenses, net, savings rate, and transaction count, with difference calculations, zero-income handling, and local-only CSV export (implemented in PR for monthly comparison).
- Annual cash-flow comparison includes category-level income and expense totals for both selected years, expense differences, and category rows in the local-only CSV export (implemented in this change).
- Local CSV export of the selected-period cash-flow category breakdown, including income, expenses, net, and transaction counts; formula-like category text is neutralized.
- Selected-period cash-flow category table shows each category's share of total recorded expenses, with an explicit unavailable state when the period has no expenses.
- Selected-period cash-flow category CSV export includes the same expense-share metric as the dashboard table, using an empty field when total expenses are zero.
- Local cash-flow CSV import using the exact exported transaction schema, strict row/date/type/amount validation, a replacement preview, and explicit confirmation; quoted commas and escaped quotes are supported.
- Local CAGR calculator using explicit beginning/ending values and period, distinct from dated cash-flow XIRR (PR #231)
- Deterministic cash-flow analysis from explicit dated transactions, including totals, savings rate, monthly trends, and category breakdown (PR #220); no forecasts or inferred recurring schedules
- Goal progress analysis using explicit current amount and reference date, with target percentage, remaining amount, UTC calendar-day deadline status, and no contribution or return assumptions (PR #221)
- Balance-sheet ratios (liabilities/assets, net worth/assets, assets/liabilities), with explicit zero-denominator handling and net-worth reconciliation (PR #214).
- Dashboard overview surfaces those three balance-sheet ratios using shared analytics, explicit ratio denominators, and unavailable states for zero denominators; no benchmarks or recommendations.
- Local CSV export for liabilities/assets, net worth/assets, and assets/liabilities, including numerator, denominator, and explicit zero-denominator status; local-only and formula-safe.
- Local asset-allocation CSV export with category values and shares plus HHI, effective category count, largest-category share, and total assets; local-workspace only, with formula-safe category text.
In Progress

- Category concentration metrics using HHI, effective category count, and largest-category share, without inferring correlations or risk (PR #215); dashboard summary implemented in PR #243.

Planned
In Progress

- Return-series risk analysis with explicit annualization frequency, sample volatility, maximum drawdown, worst-period return, negative-period count, and input validation (PR #216).
- Optional annualized Sharpe ratio using a caller-supplied risk-free return per period; no implicit risk-free-rate assumption (PR #217).
- Optional annualized Sortino ratio using a caller-supplied minimum acceptable return per period; no implicit target assumption (PR #218).
- Local return-series risk analysis UI using explicit dated period returns and annualization frequency; optional Sharpe/Sortino inputs, stale-result invalidation, metrics CSV export, and a separate re-importable observations CSV export; no market-data fetching or recommendation. Compounded cumulative return is included in the results and metrics CSV.

Planned
- Portfolio Health — define required metrics and intended interpretation before implementation; do not invent a composite score or thresholds.

---

- Financial Health Dashboard: consolidated local-only balance-sheet net worth, current-month recorded income/expenses/net/savings rate, explicit monthly budget overruns, and saved-goal progress; validated inputs, unavailable states, and live refresh after cash-flow/budget changes (implemented in feature/financial-health-dashboard).
- Monthly Financial Review: downloadable self-contained offline HTML report for an explicitly selected month, comparing recorded cash flow with the prior month and summarizing explicit saved-budget results, category activity, and saved-goal progress; local-only, validated, historical/descriptive, and no forecasts. Includes current-versus-prior category income and expense changes, treating categories absent from a month as zero.
- Monthly financial review validates saved goal target dates as real calendar dates, rejecting impossible dates while allowing valid leap days.

# Epic 4 — Recommendation Engine

Status

Planned — recommendation and automation capabilities remain requirements- and validation-gated.

Initial reporting capability delivered:
- Offline Portfolio Review report schema v2 includes the already-calculated balance-sheet ratios (liabilities/assets, net worth/assets, assets/liabilities) and category concentration metrics (HHI, effective category count, largest category share). Zero denominators and empty allocations remain explicitly unavailable. The report states that category concentration is not correlation-aware risk analysis; no thresholds, scoring, or recommendations are introduced.

Features

Status

Planned

Features

- Portfolio Review
- Investment Suggestions
- Risk Alerts
- Rebalancing
- Opportunity Analysis

---

# Epic 5 — FIRE Engine

Status

In Progress

Implemented

- Deterministic FIRE readiness scenario with explicit nominal return, inflation, retirement-spending, withdrawal-rate, and contribution-timing assumptions (PR #110)
- Deterministic scenario comparison that preserves each scenario's assumptions and caller-supplied order without ranking/recommendations (PR #113)
- Required annual contribution solver with validated zero-year and zero/negative-return edge cases (PR #114)
- Local-only dashboard FIRE planner with ephemeral assumptions/results and hosted-origin controls disabled (PR #139)
- Three-scenario comparison UI with explicit assumption copying, per-scenario inputs, ordered results, and no ranking/recommendation (PR #141)
- Validated, self-contained offline HTML report export for a single scenario or comparison, with XSS escaping and no network submission (PR #142)
- Persistent multi-goal tracker with edit/delete confirmation, goal-aware version 2 backups, legacy version 1 compatibility, and an approximate no-returns monthly savings pace (PRs #169, #173, #175)
- Local income/expense ledger with month summaries, recurring flags, edit/delete, dedicated JSON backup/restore, and formula-safe CSV export (PR #200).
- Cash-flow category breakdown for the selected period with income, expenses, and net by category (PR #201).
- Separate summary of explicitly recurring-tagged transactions for the selected period, with income, expenses, net, and count; descriptive only, not a forecast, with a dedicated formula-safe CSV export of the recorded entries.
- Recurring-tagged cash-flow breakdown by category for the selected period, with income, expenses, share of recurring expenses, net, count, and guarded local CSV export (implemented in this change).
- Cash-flow transaction search, type filtering, visible-result counts, and reset controls (PR #202).
- Cash-flow filtered CSV and full-ledger CSV export actions (PR #205).
- Deterministic transaction sorting by date, amount, and category; filtered CSV follows the selected sort (PR #206).
- Dynamic category filtering combined with period, type, frequency, search, and sort controls (PR #207).
- Duplicate a cash-flow transaction into a new unsaved form, requiring explicit confirmation via the normal Save action (PR #208).
- Category breakdown shows transaction counts alongside income, expenses, and net (PR #209).
- Selected-period savings-rate KPI calculated as net cash flow divided by income; unavailable when income is zero (PR #203).
- Transaction frequency filter for recurring vs one-time cash-flow entries (PR #204).
- Cash-flow backup import preview with transaction count and totals before replacement, including cancel-safe restore (PR #210).
- Inclusive from/to date filters for cash-flow transactions; filtered CSV follows the date range (PR #211).
- Filter-aware cash-flow totals for the exact visible transaction set, including income, expenses, net, and savings rate; sorting does not change totals.
- Cash-flow delete confirmation includes description, date, type, and amount (implementation commit a7a821a); PR #213 adds a browser regression proving cancellation preserves the transaction and totals.
- Filtered CSV and full-ledger CSV exports are separate and have browser regression coverage (PR #205).
- Saved-goal deletion cancellation preserves the goal and persisted progress, covered by a real Chromium reload regression (PR #189)

Implemented

- Keyboard-only FIRE workflow regression for readiness calculation, scenario comparison, and single/comparison report downloads, including focus continuity checks (PR #192). This covers the tested actions only; actual 400% browser zoom and broader assistive-technology validation remain open.

Planned

- FIRE Goal Gap Analysis (PR #290 merged): target-corpus funding percentage, absolute corpus surplus/shortfall, solved constant annual contribution, and additional annual contribution with a monthly arithmetic equivalent; reuses validated FIRE calculators and does not persist assumptions.
- Manual assistive-technology and actual 400% browser-zoom verification of the planner and comparison UI (automated keyboard workflows, narrow comparison keyboard operation, and 320 CSS-pixel reflow regressions now exist; they do not replace manual validation)
- End-to-end offline report workflow validation with prospective users
- Safe-withdrawal research and explicit assumption handling; the current withdrawal-rate input is not a guarantee of safety
- FIRE probability / Monte Carlo analysis, only after a separate requirements and validation plan

---

# Epic 6 — Report Generator

Status

In Progress

Implemented and merged (PR #33), with follow-up hardening in PRs #36, #38–#40, #43, #47, #50, #51, and #52. PR #142 also adds a validated offline HTML report for FIRE scenarios:
- Versioned portfolio report model
- Self-contained HTML financial summary with XSS-safe rendering
- Canonical UTC timestamp validation
- Net-worth consistency validation
- Allocation payload validation
- Allocation values reconcile to total assets and weights sum to one within floating-point tolerance

PR #40 added top-level report field validation; PR #43 added allocation reconciliation; PR #47 validates serialized currency-code shape; PR #50 adds semantic timestamp elements; PR #51 validates nested monetary currencies; PR #52 reconciles allocation totals with net-worth assets. PR #45 adds root-level license/notice filename detection. The generated artifact found a root-level license file for all nine flagged dependency versions; file-content and legal review remain open. PR #48 adds a customer-discovery playbook to operationalize the existing revenue-validation plan.

Features

- Executive Report
- Annual Review
- Investment Report
- Net Worth Statement
- PDF
- DOCX
- Excel

---

# Epic 7 — Dashboard

Status

In Progress

Implemented

- Local-first dashboard for assets, liabilities, net worth, category allocation, record search, and CRUD
- Versioned JSON backup import/export with validation and private-workspace safeguards; private schema v2 includes saved goals while schema v1 remains compatible (PR #173)
- Local CSV import/export with strict row/currency validation, spreadsheet-formula-like text neutralization, and custom-category preservation (PRs #127, #174, #176)
- Record-type filtering (assets/liabilities) combined with search and a no-matches state (PR #128)
- Persistent multi-goal tracker with edit/delete confirmation and approximate monthly savings pace without assumed returns (PRs #169, #175)

Implemented

- Stable record sorting by name A–Z or value ascending/descending, combined with current search and type filters (PR #130)
- CI static accessibility-contract checks for FIRE/Goal Tracker labels, validation alerts, live regions, semantic naming, and progress indicator (PR #147), plus accurate percentage-of-target accessible wording (PR #149); interactive accessibility validation remains open
- FIRE planner correctness: clear stale required-contribution output when shared assumptions change, with a real-browser regression test (PR #183)
- FIRE planner correctness: invalidate stale comparison-report snapshots when comparison-specific assumptions change, with a real-browser regression test (PR #186)

Planned

- Historical net-worth timeline is implemented from explicitly captured snapshots; missing dates are not interpolated. Snapshot persistence is no longer a blocker. Additional cash-flow charts remain gated on workflow requirements and customer validation.
- Portfolio explorer and additional KPIs remain gated on customer discovery.

---

# Epic 8 — AI

Status

Planned

Features

- AI Advisor
- Prompt Library
- Annual Review
- Portfolio Assistant
- Investment Committee
- Ollama/Gemma model-provider integration: introduce a small, model-agnostic provider boundary and evaluate Ollama's `gemma4:31b-cloud` for opt-in AI assistance. Keep deterministic calculators and validated domain data as the source of truth; AI may explain results but must not invent balances, holdings, market data, or financial calculations.
- Privacy and operational contract for AI: default to no AI/network calls until explicitly invoked; never transmit household financial records by default; require explicit user selection and data minimization before any cloud request; keep API keys in environment/local secret storage and out of Git, browser bundles, logs, reports, and prompts where not needed. Document cloud data handling, cost/usage limits, timeouts, retries, structured-output validation, and behavior when the provider is unavailable.
- Provider verification: confirm the exact model identifier, API contract, authentication method, cost/usage behavior, and data handling against current official Ollama documentation before implementation. Test with synthetic fixtures and mocked provider responses; no live household data or secrets in tests.

---

# Epic 9 — Automation

Status

Planned

Features

- Repository Bootstrap
- Data Importers
- Data Validation
- Scheduled Reports
- Health Checks

---

# Future Backlog

Future enhancements are added here and prioritized during sprint planning.

No work should begin unless it has been added to the backlog.
- Add a recurring-only cash-flow CSV export for the selected reporting period, retaining the standard transaction schema and spreadsheet formula neutralization (delivered in PR #264).
- Warn before cash-flow CSV replacement or append when exact duplicate transactions occur within the selected file; preserve explicit user confirmation and do not silently drop rows (implemented in this change).
- Improve cash-flow CSV import confirmation with imported income/expense counts and the date range, alongside post-import totals, before any data is replaced or appended (implemented in this change).
- Add a separate re-importable `date,return_percent` CSV export for the validated return observations used in the risk analysis, invalidated with stale results (delivered in PR #266).
- Add an all-period category budget history CSV export, including budgeted categories and expense-only categories, with deterministic month/category ordering and formula-safe text (delivered in PR #265).
- Show expandable budget history in the dashboard, including explicit no-budget states, actual expenses, utilization, remaining amounts, and status; reuse the CSV aggregation and guard against invalid private storage. Year and category filters with a visible row count are included in the follow-up. Status filtering for over-budget, within-budget, not-spent, and no-budget rows is also included.
- Show the selected month's count of over-budget categories and total positive category overruns; do not offset overruns with categories under budget.
- Add an annual cash-flow summary CSV grouped by transaction year with income, expenses, net, savings rate, transaction count, deterministic ordering, and local-only export (delivered in PR #270).







- Filter cash-flow transactions and filtered exports by an optional minimum and maximum amount; validate invalid or reversed ranges and reset both filters with the existing view controls (implemented in this change).
- Compare two recorded cash-flow years side by side for income, expenses, net cash flow, savings rate, and transaction counts; show absolute differences and savings-rate percentage-point changes, with a local-only CSV export (implemented in this change).
- Compare category-level income and expenses for two selected recorded months, show expense differences, and export a local-only formula-safe CSV; missing categories are represented as zero and no forecast is inferred (implemented in this change).
- Add a month-over-month budget performance trend showing budgeted-category actuals, remaining amounts, utilization, count of over-budget categories, and positive overruns; never infer budgets or include unbudgeted categories in totals (implemented in feature/budget-performance-trend).
- Export the month-over-month budget performance trend to a deterministic CSV with explicit aggregate fields and local-only/storage-validation guards (implemented in feature/budget-performance-trend-export).

- Repeated budget-overrun insights are implemented in `apps/dashboard/budget-overrun-insights.js`: show categories exceeding explicit saved budgets in at least two recorded months, with over-budget month count, budgeted month count, cumulative overrun, and average overrun. Analysis uses only saved budgets and recorded expenses; unbudgeted categories are excluded. Unit tests and a Chromium browser interaction regression (PR #412) cover qualifying categories, one-month-only and unbudgeted exclusions, and the no-repeat empty state.
- In the monthly financial review, separately show recorded expense categories without an explicitly saved budget, with expense totals and transaction counts; do not infer budgets or assign thresholds (implemented in this change).
- Summarize monthly budget coverage by budgeted expense amount, unbudgeted expense amount, category counts, and the percentage of recorded expenses in categories with an explicit saved budget; show coverage as unavailable when no expenses are recorded.
- Export the validated local financial-health dashboard summary to a formula-safe CSV with metric labels, displayed values/details, reporting period, and explicit private-workspace scope; no data is sent externally (implemented in feature/financial-health-summary-export).
- Financial-health overview reports the share of recorded monthly expenses in explicitly budgeted categories, covered versus total expense-category counts, and unbudgeted expense amount; coverage is unavailable when no expenses are recorded.


# Epic 6 — Investment Portfolio Management

Status

Approved for phased implementation. Scope: full investment portfolio management with user-defined allocation targets, manual valuations, deterministic performance calculations, and optional research/data providers. Preserve every existing dashboard, report, calculator, import/export, SQLite workspace and backup workflow.

Architecture and research direction: `docs/architecture/PORTFOLIO_MANAGEMENT_RESEARCH_AND_ARCHITECTURE.md`.

### Adopted engineering patterns

- Typed, provider-neutral domain core; manual valuation works without external providers.
- Event/history-led investment ledger with derived positions and auditable corrections.
- Point-in-time provenance for all external observations; no look-ahead in historical analytics.
- Deterministic calculations first; optional AI research is advisory-only and cannot modify financial records.
- Specialist evidence reports, an explicit bull/bear challenge, risk review, citations, uncertainty, and reproducible run metadata.
- Separate research/backtesting from paper simulation; no live order execution or autonomous trading.
- Allocation targets and risk policies are user-defined; no hidden default thresholds or portfolio recommendations.

### Delivery slices

1. Domain and migration ADR; preserve schema-v4 backup compatibility.
2. Investment instruments, accounts, transactions, tax lots/cost basis, dividends, fees, and corporate-action-ready events.
3. Derived positions, manual price observations, valuation history and provenance.
4. Realised/unrealised P&L, cash-flow reconciliation, XIRR and CAGR.
5. Allocation targets, drift, exposure and explicit user risk policies.
6. Typed market-data provider contract and opt-in providers after API/security review.
7. Optional structured research workflow with evidence grounding, challenge stage, run provenance and no ledger writes.
8. Point-in-time backtesting and separately gated paper portfolio.

### License guardrail

Do not copy source wholesale. TradingAgents advertises Apache-2.0; Maybe is archived and AGPL-3.0; OpenBB and vnpy components require exact license inspection; the Microsoft URL must be narrowed to a specific repository. PFO currently has no declared open-source license. Prefer clean-room implementation of ideas and keep a source/commit/license/attribution register for any reused code.


## Investment Portfolio Management — Detailed Delivery Backlog

The following work is approved under Option B. It is a functional product epic, not a prototype. All deliverables must preserve existing financial workflows, local-first privacy, current Investment records, SQLite persistence, schema-v4 backup/restore, CSV imports/exports, and offline reports.

### IPM-01 — Investment ledger domain foundation
**Status: Delivered — PR #422 merged.**
- Typed investment accounts, instruments and immutable transactions.
- Support equities, mutual funds, ETFs, bonds, deposits, PPF, NPS, EPF, gold, silver, alternatives and other existing InvestmentType values.
- Optional symbol/exchange/ISIN; non-market products need no ticker.
- Signed cash events for purchase, sale, dividend, interest, fee and tax.
- Trade cash reconciliation, currency, identifier, date and event-sign validation.
- Acceptance: domain unit tests; legacy Investment and Portfolio constructors remain compatible; no provider or network dependency.

### IPM-02 — FIFO position and valuation projection
**Status: Implemented; PR #424 pending CI/merge.**
- Derive account/instrument positions from transaction history.
- FIFO cost basis and realised gain on partial/full sales; reject overselling.
- Record dividend/interest income and fee/tax expense separately.
- Apply only explicit valuation observations dated on or before the requested as-of date.
- Manual valuation is first-class; no valuation means market value and unrealised gain are unavailable, never zero or fabricated.
- Keep provenance (source type/name, valuation date, recorded date).
- Acceptance: deterministic FIFO fixtures, as-of date tests, missing/future valuation tests, currency and reference validation.

### IPM-03 — Portfolio workspace and migration
- Add the investment ledger to the local dashboard and SQLite snapshot without removing legacy investment records.
- Version the persistence schema and migration; transactional migration, backup-before-upgrade, rollback and reopen tests.
- Add account/instrument/transaction/valuation CRUD with confirmation for destructive edits; corrections use reversal/adjustment events, not silent history mutation.
- Preserve current schema-v4 import compatibility and all existing five workspace collections.
- Acceptance: v4-to-new-schema migration, round-trip equality, old backup restore, failure rollback, browser reload and multi-tab conflict behavior.



#### IPM-03 progress note (2026-11-01)
- In progress on PR #425: schema-v5 investment collections, transactional SQLite v4 migration, v5 backup validation with v1-v4 compatibility, browser-local persistence, and dashboard ledger entry workflows.
- Added a durable, exclusive-create schema-v4 JSON recovery artifact before the migration changes the live SQLite table; migration aborts if the backup cannot be written. Automated tests verify artifact contents/permissions and that invalid v4 data leaves the original schema and row untouched.
- Chromium coverage now exercises account/instrument/trade/manual valuation entry, browser reload, v5 JSON export/import, and SQLite save/restore equality across all nine workspace collections.
- Import preview shows investment collection counts and clarifies replacement semantics. An API-level two-client stale-write test now carries real-shaped investment account/instrument/transaction/valuation data and proves a stale valuation cannot overwrite the latest committed valuation.
- Added an isolated second-browser-context acceptance flow: both tabs start from the same persisted snapshot; the first commits a new manual valuation, and the stale second tab must show the SQLite conflict state while the committed valuation remains unchanged. This browser test is now part of the Chromium smoke suite.
- **Acceptance complete (2026-11-01):** final CI passed on commit `1b5a45eb5910f275118ede1657d8b39916fe539a`, including lint, typecheck, build, unit tests, Chromium ledger entry/reload/JSON restore/SQLite nine-collection round-trip, and isolated two-tab stale-write conflict. Secret Scan and dashboard packaging also passed. IPM-03 implementation is complete; PR #425 remains draft pending review and explicit merge approval.

### IPM-04 — Investment performance and reconciliation
- Calculate realised/unrealised P&L, open cost basis, dividends, interest, fees and taxes.
- Calculate XIRR from dated investor-perspective cash flows and CAGR only where its beginning/end-value assumptions are valid.
- Reconcile ledger cash movements, unit quantities, position cost basis and valuation snapshots.
- Show missing data, incomplete history and unsupported corporate actions explicitly.
- Acceptance: hand-calculated test cases, multi-currency rejection/no FX, negative returns, partial exits, multiple lots, fees, and no cash-flow sign ambiguity.

### IPM-05 — Allocation targets and risk policy
- Allocation targets, immutable version history, actual weights, percentage-point drift and currency-value drift are implemented in schema v7 and merged to `main` via PR #435 on 2026-11-08.
- Risk-policy implementation is a separate gated deliverable. Do not extend the allocation-policy schema by assumption or treat allocation HHI as a risk score.
- Required policy families remain concentration, liquidity, exposure and drawdown. This is a general-purpose capability for any PFO OS user, not a policy profile hard-coded for one household. Each user configures limits for the portfolio/workspace they manage; separate workspaces may have different policies. No product-wide default thresholds, inferred risk appetite, automatic orders or recommendations. An unset policy means no threshold-based alert is evaluated.
- Policy configuration must support user-authored limits and explicit scope; the product supplies validated calculations and transparent status, while the user supplies their own risk appetite. Keep the configuration independent of any one person's financial profile or sample data.
- [x] Define the first concentration metric: per-group market-value weight within the selected currency and portfolio/account scope; user-authored maximum percentage and explicit `>` / `>=` comparison; no default thresholds. See `docs/architecture/ADR-INVESTMENT-CONCENTRATION-POLICY.md`.
- [x] Deliver pure concentration-policy validation, immutable policy-history selection and deterministic evaluation with boundary, missing-data, empty-portfolio, scope/currency and bitemporal tests.
- [x] Integrate concentration policies into schema-v8 workspace validation, transactional SQLite v7→v8 migration with pre-migration recovery backup, JSON backup/restore and persistence counts.
- [x] Add private-workspace UI for creating immutable user-configured concentration limits and displaying transparent breach/within-limit/unavailable states.
- [x] Add browser smoke coverage for no-default-threshold behavior, version append, evaluation, legacy-backup preservation and full schema-v8 SQLite backup/restore.
- [x] Implement and merge explicit user-configured exposure limits over weighted classification groups: user-authored maximum percentages, explicit > / >= boundary, immutable bitemporal versions, currency and portfolio/account scope, no defaults, and unavailable/empty states that never pass. PR #452 merged 2026-11-13 with schema-v10 persistence, migration, backup/restore, private UI and passing CI/browser smoke.
- [x] Approve the Option B time-weighted, external-flow-adjusted drawdown methodology and its strict no-fallback behavior. See `docs/architecture/ADR-INVESTMENT-DRAWDOWN-METRIC.md`.
- [x] Implement the pure drawdown math kernel with paired external-flow boundaries, wealth-index chaining, maximum drawdown/peak/trough/recovery, scope/currency validation, bitemporal cutoffs and deterministic tests.
- [x] Define the component-level drawdown snapshot contract and validator: explicit scope/currency, position and cash component references, same-effective-time per-component provenance, component-total reconciliation, explicit incomplete states, paired pre/post-flow component-universe matching, immutable supersession and recorded-at point-in-time selection. This is a validated data contract, not yet a trusted completeness proof or capture UI.
- [x] Implement the manual-first capture/import workflow and trusted completeness builder: independently reconcile every open FIFO position and included cash account at the exact effective/recorded cutoffs, validate authoritative external-flow classification and the explicit daily observation calendar. Manual provider-neutral capture and explicit user-supplied values only; no provider integration.
- [x] Add schema-v11 transactional SQLite v10→v11 migration with a protected pre-v11 recovery artifact; integrate drawdown snapshot validation into full JSON backup/restore and SQLite round-trip. Legacy schema-v1–v10 imports remain compatible and preserve existing snapshots only when references remain valid.
- [x] Add independent hand-calculated end-to-end acceptance and private-workspace drawdown reporting/export with explicit coverage, completeness evidence and unavailable reasons. HTML/CSV report downloads and private/demo isolation are covered by Chromium smoke.
- Liquidity remains separately gated; no liquidity metric or threshold is approved.
- [x] Approve and implement weighted multi-group look-through exposure classifications (Option B), including provenance, bitemporal history, missing-data suppression, aggregation and schema-v9 migration. See `docs/architecture/ADR-INVESTMENT-EXPOSURE-CLASSIFICATION.md` and PR #450 (merged 2026-11-13).
- Data-readiness findings are recorded in `docs/architecture/INVESTMENT-RISK-POLICY-READINESS.md`: liquidity inputs remain absent; drawdown's sampling, peak and missing-data contract is approved and implemented on PR #453; current HHI remains descriptive only.
- Acceptance: hand-calculated deterministic cases for every approved metric; explicit zero/empty and incomplete-data states; immutable version history; reproducible as-of results; no risk alert or rebalancing observation without an active configured policy; no partial result where required inputs are missing.

### IPM-06 — Market-data provider boundary
- Define typed provider contract for instrument identity, quotes, historical bars, fundamentals and corporate actions as separate capabilities.
- Manual price entry remains available offline.
- Provider adapter must disclose source, timestamps, market timezone, delay, coverage, adjustments and licensing.
- Opt-in only, credentials in local secret storage, bounded retries/timeouts/cache and sanitized errors.
- No provider implementation until exact API docs, auth and terms are reviewed; no invented endpoints or payloads.
- Acceptance: contract tests, provider mocks, stale/missing data states, point-in-time guarantees and no outbound calls by default.

### IPM-07 — Evidence-grounded research and AI review

Status: **Core implementation complete and verified on draft PR #457; vendor-specific AI adapters and end-user UI remain gated.**

- Verified on final implementation head `88338ede3d0d64b8454c3fe979e76bd584020fa7` (2026-11-15): CI #2011 passed — 100 test files / 922 tests, lint, typecheck, package build, repository safety checks and both Chromium browser smoke workflows; Secret Scan #1805 passed.

- [x] **Milestone 1 — Research engine foundation:** provider-neutral specialist ports for fundamentals, technicals, news/macro and portfolio risk; strict evidence, claim, timestamp, source-digest and model/provider/prompt-version contracts; bounded untrusted evidence excerpts; explicit as-of and recorded-at cutoffs.
- [x] **Milestone 2 — Bull/bear challenge:** independent bullish and bearish model-review calls over the same evidence and findings; structured-output validation; claim/evidence reference checks; prompt-injection-resistant structured prompt envelopes; explicit stale, unknown point-in-time and missing-evidence warnings. No prices, targets, buy/sell recommendations or order fields exist in the output contract.
- [x] **Milestone 3 — Reproducibility and persistence:** versioned local JSON repository with explicit caller-supplied path, atomic replacement, restrictive file permissions, schema and 10 MiB bounds; run idempotency, incremental saves and retry/resume of completed specialist findings; report provenance, source digests, model/adapter/prompt versions and timestamps.
- No LLM provider, API/SDK, credentials, network call, scheduled invocation, dashboard UI, remote transmission, household data upload or ledger/valuation/order write is enabled. Hosts must explicitly inject specialist/model adapters and explicitly invoke the engine. Local JSON persistence is not encrypted; host owns private path, backup and retention.
- ADR: `docs/architecture/ADR-IPM-07-EVIDENCE-GROUNDED-RESEARCH.md`. Synthetic tests only. Final CI and Secret Scan status must be recorded before declaring validated.

### IPM-08 — Point-in-time backtesting and paper portfolio
- Reproducible historical evaluation with as-of data constraints, corporate-action handling, transaction costs, slippage, liquidity and benchmark assumptions.
- Prevent look-ahead and survivorship bias; document limitations and out-of-sample/walk-forward evaluation.
- Keep paper portfolio and simulated fills separate from real investment ledger.
- No live broker connection, order routing or autonomous trading in this scope.
- Acceptance: deterministic replay, known-answer fixtures, no future-data leakage, explicit costs, run provenance and strict paper/live separation.

### IPM-09 — Research-inspired UX and observability
- Portfolio overview, account/instrument drilldown, transaction ledger, valuation history, allocation drift and downloadable reports.
- Event timeline, data freshness, provider health, research run status and actionable validation errors.
- Responsive/accessible improvements remain secondary to correctness and complete workflows.
- Acceptance: Chromium end-to-end workflows, keyboard smoke, empty/error/loading states, report parity and no regression to existing dashboard features.

### IPM-10 — Third-party reuse and licensing
- Prefer clean-room implementation of architectural patterns.
- Before any source reuse, record exact repository, commit, files, license, notices, modifications and distribution implications.
- No AGPL source integration without an explicit licensing decision; PFO's current root license is unresolved.
- Never copy code from an organization URL without identifying the exact repository and reviewing its license.


## Investment Portfolio Management — IPM-04

Status

In Progress — FIFO portfolio projection and valuation reconciliation.

Implemented on the stacked IPM-04 branch:
- Deterministic FIFO position projection from schema-v5 investment ledger events.
- Point-in-time transaction and valuation selection using both effective and recorded timestamps.
- Per-account/instrument quantity, open cost basis, realised/unrealised gain, dividends, interest, fees, taxes and net gain.
- Currency-separated totals, explicit missing-valuation warnings, and oversell rejection. No FX conversion or inferred prices.
- Net gain is distinct from XIRR and tax-adjusted return.

Next: define investment cash-account and transfer semantics before cash reconciliation; derive portfolio XIRR only from explicit external contributions, withdrawals and terminal valuations; define snapshot correction semantics before historical persistence.


## IPM-04 Acceptance Update — FIFO Portfolio Projection

Status

Implemented on feature/investment-portfolio-reconciliation; CI and Chromium acceptance passed on commit `e8b7878245bcd1f13e71171cd3e06649ff08608c`.

- Browser portfolio view projects schema-v5 ledger events into FIFO positions by account and instrument.
- Shows open quantity/lots, cost basis, realised/unrealised gain, dividends, interest, fees, taxes and net gain.
- Applies effective-date and recorded-at cutoffs to transactions and valuations.
- Keeps currencies separate, rejects oversells/currency mismatches, and marks valuation-dependent results unavailable when a price is missing.
- Net gain is descriptive ledger arithmetic; it is not XIRR, tax-adjusted return or an investment recommendation.
- CI run `41269575836` passed all steps, including lint, typecheck, package build, unit tests and real Chromium browser smoke. Dashboard packaging/deploy run `41269575813` passed.

### IPM-04 follow-on — Cash reconciliation and portfolio XIRR

Status

Requirements/model design required before implementation. The current ledger does not represent cash-account balances, external contributions/withdrawals, or internal transfers. Do not infer them from Purchase/Sale events.

Required design and acceptance:
- Distinguish external funding/withdrawals from purchases/sales inside an investment account. A sale is not automatically a withdrawal from the investor's portfolio.
- Define cash-account identity and ownership, account-to-cash-account links, and how broker cash balances are captured/reconciled.
- Define atomic internal transfer semantics with source, destination, currency, effective date, recorded-at date, and idempotent reference; transfer pairs must net to zero at portfolio level.
- Define treatment of dividends, interest, fees, taxes, settlement timing, reversals/corrections and corporate actions without double-counting.
- Reconcile opening cash + signed ledger movements to an explicitly recorded statement/closing cash balance; report unmatched items and differences, never fabricate balancing entries.
- Portfolio XIRR must use explicit external contributions (negative), withdrawals/distributions (positive), and terminal value (positive), by currency. Internal purchases, sales and transfers must not be misclassified as investor cash flows. Missing terminal valuations make the affected result unavailable.
- Require hand-calculated fixtures for funding, withdrawal, reinvestment, partial sale, transfer, fee/tax, dividends, multiple accounts, multi-currency separation, backdated corrections and incomplete statements.
- Snapshot/history persistence requires explicit correction/version semantics and point-in-time reproducibility before implementation.


### IPM-04 cash ledger design decision

A proposed domain contract is documented in `docs/architecture/ADR_INVESTMENT_CASH_LEDGER_AND_XIRR.md`. It defines cash-account ownership, signed cash-balance movements, explicit external funding/withdrawals, atomic internal transfers, statement reconciliation, correction history and external-flow-only XIRR. Proposed additive schema-v6 collections are documented. This is a design artifact, not an implemented schema or migration; implementation remains gated on review and compatibility tests.


### IPM-04 cash-ledger engine — implementation increment

- Added a browser-compatible cash-ledger validation/projection module and deterministic unit tests on `feature/investment-cash-ledger-engine`, stacked on the cash-ledger ADR branch.
- Validates explicitly created cash accounts against their owning investment account/currency; validates opening-balance evidence, external contribution/withdrawal signs, immutable correction references, same-currency atomic transfer shape, statement periods and optional transaction-to-cash-account links.
- Reconciliation is evidence-led: requires an explicit opening balance and statement observation, applies effective-time and recorded-time cutoffs, includes linked investment transaction settlements and transfer legs once, and returns `incomplete`, `reconciled` or `difference` without auto-balancing.
- External cash-flow projection uses investor-perspective signs (opening capital and contributions negative; withdrawals positive) and excludes purchases/sales/dividends/interest/fees/taxes and internal transfers.
- This is the pure domain engine only. Schema-v6 persistence, backup migration, dashboard entry forms and full portfolio-wide XIRR/terminal-value integration remain outstanding; do not describe cash ledger as production-persisted yet.


### IPM-04 schema-v6 persistence — implementation increment

- Added schema-v6 backup validation for the four cash collections and optional cash-account links on existing investment transactions.
- Added additive transactional SQLite v5 → v6 migration. Before changing the database, it writes a portable schema-v5 JSON recovery artifact using exclusive creation, fsync and POSIX 0600 permissions. Migration preserves all existing records/IDs and adds four empty cash collections; it never infers cash accounts, opening balances or external flows.
- Preserved v1-v5 backup import compatibility. Older v5 backups normalize to empty cash collections but do not claim the cash ledger was included, so importing them does not overwrite existing cash-ledger browser data.
- Wired schema-v6 local backup/export/import and SQLite workspace payloads to four separate browser storage keys; schema-v6 restore includes them in rollback coverage.
- Added migration, recovery artifact, schema validation and compatibility tests. This remains an open stacked PR pending CI; no PR is merged.
- Remaining: verify CI, add cash-account/movement/transfer/statement UI, connect reconciliation to portfolio reporting, and complete portfolio XIRR/terminal-value completeness using the existing XIRR calculator.


### IPM-04 cash-ledger workflow UI — implementation increment

- Added private-workspace forms for explicitly creating cash sub-accounts, appending opening balances/contributions/withdrawals/corrections, recording same-currency internal transfers and appending statement observations.
- Added optional cash settlement-account linkage to new investment transactions. Existing transactions without a link remain preserved and cause reconciliation to remain incomplete rather than being guessed.
- Added a cash-account reconciliation table with incomplete/reconciled/difference states, plus append-only movement, transfer and statement histories.
- Browser storage writes use four dedicated schema-v6 keys with rollback of prior values if a multi-key save fails. The dashboard never fetches bank/broker data and never auto-creates opening balances.
- Chromium smoke coverage uses isolated synthetic fixtures to exercise opening capital + contribution + withdrawal + linked purchase against a statement closing balance.
- Portfolio-wide XIRR and terminal-value completeness remain the next accounting increment.


### IPM-04 — portfolio XIRR and terminal-value completeness increment

- Added portfolio-wide XIRR by currency using the existing shared `analyzeInvestmentPerformanceMath` / `calculateXirr` implementation; no second solver was introduced.
- Investor flows include only explicit opening balances, external contributions, external withdrawals and append-only correction adjustments. Trade settlement, dividends, interest, fees, taxes and internal transfers are excluded as internal portfolio activity.
- Terminal value is reconciled cash balances plus valued open holdings. Cash is rolled forward from the latest eligible statement using later recorded movements, transfers and linked transaction settlements.
- Any missing cash statement/opening baseline, unlinked visible transaction, statement difference, missing open-position valuation, non-positive terminal value or ambiguous XIRR pattern makes the result unavailable. No partial totals or inferred values are shown.
- Applies the same bitemporal cutoff to cash and holdings: both effective and recorded timestamps must be visible at the selected historical as-of date.
- Strengthened append-only cash accounting: exactly one explicit opening baseline per cash account; no movements, linked trades or transfers before it; corrections must reference a different non-correction event in the same account and cannot predate it.
- Demo workspace now clears private cash account selectors/history and private portfolio XIRR results when switching away from private mode.
- Added tests for multi-account transfer reconciliation, correction signs/chronology, pre-opening events, statement differences, historical backfills, complete XIRR terminal value, missing data and Chromium UI behavior. Latest CI is being verified; no merge has occurred.


### IPM-04 — historical settlement linking and bitemporal integrity

- Added a workflow to link pre-existing unlinked investment transactions to an explicit cash sub-account. The action adds only the settlement association; cash amount, units, price, effective date and original recordedAt remain unchanged.
- Added optional `cashAccountLinkedAt` to the investment transaction model and serialized validator. New linked transactions default link time to transaction recordedAt; historical links record their own timestamp.
- Reconciliation and XIRR only treat a settlement link as visible when its link timestamp is at or before the selected recorded-at cutoff. This prevents a link added today from rewriting historical knowledge.
- Demo mode now clears private investment account/instrument/transaction/valuation tables and selectors, in addition to cash-ledger history and XIRR output.
- Added model, validator, reconciliation and performance tests for link chronology and historical cutoffs. Latest CI for current head is pending; no merge has occurred.


### IPM-04 — cash-ledger and portfolio XIRR validation complete (2026-11-01)

- Added an explicit zero opening-balance baseline as a valid user-entered fact. Zero is never inferred, and zero-valued opening events are omitted from the XIRR calculator input because the shared calculator requires non-zero cash-flow amounts.
- Corrected the post-statement XIRR fixture so it exercises a valid single-sign-change flow pattern while verifying cash roll-forward.
- Expanded the dashboard Vitest project include from only `apps/dashboard/tests/**` to all `apps/dashboard/**/*.test.js`. This brings the previously excluded root-level investment-ledger, cash-ledger and budget-overrun tests into CI.
- Fixed the cash-ledger cutoff test to count all three valid opening/contribution/withdrawal flows before the requested recorded-at cutoff.
- Chromium smoke now checks the realistic one-year XIRR path, historical transaction link preserving original financial values, JSON backup round-trip, SQLite persistence/restore, reload persistence and private-to-demo data clearing.
- Latest PR #430 head: `786ded49daa9655fcc09d50da4562c4f682cb5c1`. CI run 41289104534 completed successfully; dashboard packaging run 41289104460 completed successfully (publish skipped for the PR). PR #429 CI and dashboard packaging also passed. PR #429 and #430 remain open and unmerged.
- Remaining before this investment-accounting increment is merge-ready: review stacked PR ordering and obtain explicit user merge approval. Next product backlog: cash/investment CSV import/export with explicit mapping and validation; broker integrations and FX remain out of scope until separately designed.


## Investment Portfolio Management — IPM-05 CSV interchange

Status

In progress on draft PR #432, stacked on PR #430.

- Added a versioned PFO-native CSV format for all eight investment and cash-ledger collections.
- Ordinary text remains human-readable; formula-like or reserved-prefix strings use reversible UTF-8/base64 escaping to prevent spreadsheet formula execution. Unicode, commas, quotes and multiline text round-trip; nested money values remain exact JSON cells; timestamps and IDs remain unchanged.
- Import validates the manifest, format version, canonical headers, row width, quoting, encoded text, JSON values and finite numbers. It builds and validates the entire candidate workspace before preview.
- UI supports private-workspace-only per-collection export, multi-file preview, replace-only-selected-collections or append, explicit confirmation and cancel.
- Browser persistence attempts rollback if any selected collection write fails and dispatches the existing workspace events only after successful writes. JSON backup remains authoritative.
- Unit tests cover all eight collection round trips, Unicode/formula-like text, nested money, bitemporal settlement links, invalid manifests/headers/rows, missing references and duplicate IDs. Chromium smoke now exercises export, preview, confirmed replace and duplicate-append rejection.
- External broker layouts and arbitrary column mapping are explicitly deferred; unsupported files are rejected rather than guessed. No broker sync, FX or inferred accounting events.
- Acceptance is pending CI on the current PR head.


## 2026-11-01 — SQLite persistence documentation alignment

- Audited the local backup/recovery guide and ADR-0004 against the current schema-v6 implementation.
- Corrected stale schema-v4/five-collection descriptions to the current 13-collection workspace (five core collections, four investment collections, four investment-cash collections).
- Documented WAL sidecar implications, portable JSON as the recommended live-database backup path, bounded autosave retry behavior, and the explicit absence of cross-store atomicity and automated online SQLite backup/rotation.
- This is a documentation correction only; no database behavior or backup API was changed.


## 2026-11-01 — Verified online SQLite backup

- Added a manual loopback-only online SQLite backup action using Node's built-in `sqlite.backup()`; supported runtime minimum is Node 22.16.0.
- Unique backup files are created under `<database path>.backups`; existing files are never overwritten. Artifacts pass SQLite integrity and full schema-v7 validation across all 14 collections, are fsynced, and are only then published.
- Added an online-backup restore drill across all 14 collections, checking stable identifiers, valuation provenance and integrity, plus API success/no-data/cross-origin tests.
- Scheduling, rotation, retention, encryption, remote copy and cross-store browser-storage/SQLite atomicity remain out of scope.


## 2026-11-01 — Online SQLite backup verified

- Verified on PR #432 head `59b2b60ad1efcc5e205555095710564028ebd254`: CI run 41326075282 passed (80 test files / 718 tests, lint, typecheck, build, dependency audit and real Chromium smoke); dashboard packaging run 41326075250 passed (Pages publish skipped for PR); Secret Scan run 41326075278 passed.
- Real Chromium smoke confirms the dashboard action creates a verified online SQLite backup file. Unit/API recovery tests restore the actual backup file and verify all 13 collections and stable identifiers.
- Manual backups only; scheduling, rotation, retention enforcement, encryption and remote copies remain deferred.


## Investment Portfolio Management — Allocation targets and drift

Status

Domain foundation, schema-v7 persistence and private dashboard workflows implemented on `feature/investment-allocation-targets`; CI, Secret Scan, deployment and Chromium acceptance passed 2026-11-06. PR #435 remains draft/open/unmerged.

- Added validated, immutable allocation-policy versions with a stable policy-set ID, positive version number, currency, portfolio/account scope, instrument-type/instrument grouping, effective date, recorded-at timestamp and explicit percentage targets.
- Policy target weights must total 100%; duplicate keys, invalid dates, unsupported types, unknown instruments, wrong-currency instruments/accounts and invalid scopes are rejected.
- Added bitemporal policy selection using both effective date and recorded-at cutoff. Later-recorded changes cannot rewrite earlier knowledge.
- Added deterministic actual-vs-target analysis over existing FIFO positions and eligible valuations. Reports actual market value/weight, target weight, percentage-point drift and currency-value drift.
- Holdings absent from target rows remain visible at zero target; target rows with no holdings remain visible at zero actual. Missing valuation on any open position suppresses the entire affected allocation rather than presenting partial totals.
- Added descriptive HHI, effective category count and largest-category share. No thresholds, recommendations, rebalancing instructions, trades, FX or inferred prices.
- Unit tests cover policy validation, 100% reconciliation, account scope, instrument-specific targets, policy version uniqueness, bitemporal selection, unplanned holdings, missing valuations, empty states and currency separation.
- Architecture decision: `docs/architecture/ADR-INVESTMENT-ALLOCATION-POLICY.md`.
- Persistence and private dashboard workflows are now implemented on PR #435. Schema-v7 migration, legacy backup compatibility, append-only policy creation, history and actual-vs-target analysis are covered by CI and Chromium acceptance.

### IPM — Investment allocation policy persistence and dashboard

**Status:** Allocation-policy implementation is merged to `main` via PR #435 (2026-11-08). Risk-policy metric implementation remains gated on explicit metric and data-contract decisions.

- [x] Add schema-v7 collection `investmentAllocationPolicies` to complete workspace snapshots.
- [x] Add validated immutable policy collection validation against existing account/instrument references.
- [x] Add transactional v6→v7 SQLite migration with durable schema-v6 recovery artifact; initialize policies empty without inference.
- [x] Extend schema-v7 JSON backup validation and SQLite online backup/restore coverage.
- [x] Preserve legacy v1–v6 backup compatibility without replacing allocation policies when absent.
- [x] Build private-workspace allocation policy CRUD with append-only version creation and explicit confirmation.
- [x] Add Chromium browser smoke for policy creation/versioning and compatible legacy-backup preservation.
- [x] Add Web Locks-based cross-tab append guard and storage-event refresh.
- [ ] Add explicit multi-tab conflict and failed-storage-write browser tests.
- [x] Verify latest PR CI and end-to-end migration/backup restore before marking complete (CI, Secret Scan, deployment and Chromium smoke passed on 2026-11-06).

### IPM allocation policy dashboard — implementation update

- [x] Private-workspace policy set creation and append-only version workflow with explicit confirmation.
- [x] Policy history view and bitemporal actual-vs-target drift dashboard using FIFO positions and eligible valuations.
- [x] Prevent CSV imports from orphaning policy references.
- [x] Preserve existing policy versions on legacy backup imports when incoming ledger references remain valid; reject unsafe imports before writes.
- [x] Add browser smoke coverage for policy creation and valued-position drift analysis.
- [x] Confirm latest PR CI and end-to-end browser/SQLite acceptance before marking the IPM allocation increment complete (all required checks passed on 2026-11-06).


## Latest delivery status — 2026-11-08

The investment-management dependency chain is merged to `main`, including PRs #425–#441. Schema v8 is the current persisted workspace schema with 15 collections. The dependency/security workflow updates in #434 and #439 and the general-purpose user-defined risk-policy direction in #440 are merged. GitHub issue #431 was closed as completed after the native CSV interchange implementation in PR #432 was verified.

Delivered capabilities include the investment ledger, FIFO positions and valuation provenance, investment cash ledger and statement reconciliation, currency-separated portfolio XIRR, PFO-native validated CSV interchange, immutable allocation target policies with bitemporal actual-vs-target drift, and user-configurable concentration policies. Users configure per-group maximum market-value weights, choose `>` or `>=` boundary semantics, and can maintain immutable policy versions per workspace and portfolio/account scope. The dashboard evaluates complete valued FIFO positions; missing valuations suppress results. SQLite schema-v7 workspaces migrate transactionally to v8 with a pre-migration recovery artifact, and JSON backup/restore includes concentration policy history. No application defaults or household-specific thresholds are embedded. Liquidity, issuer/sector/geography exposure and drawdown remain gated on their own data and metric contracts in `docs/architecture/INVESTMENT-RISK-POLICY-READINESS.md`.

Residual operational limitations: local SQLite and exported backups are not encrypted; backups are manual and have no automated rotation/retention or remote copy. Keep real household data out of this public repository and use the loopback local dashboard for private records.


## Latest delivery status — 2026-11-10

Main includes the user-configurable concentration engine and schema-v8 persistence/UI (PRs #441 and #443). PR #446 added Chromium regression coverage proving that a browser storage quota failure does not report an unsaved policy version as committed and preserves the previously saved immutable history. PR #447 updated the pinned Claude Code Action to v1.0.269; CI and Secret Scan passed before merge. Main commit at this update: `590e05c921829fedecb770c5cdd2ef3098f5aa03`.

Sprint 9 begins with exposure-classification data-contract discovery. No issuer, sector, geography or custom exposure metric is implemented yet. The next design decision is whether each instrument receives one user-assigned group per dimension or a weighted multi-group look-through allocation. The choice affects funds/ETFs, reconciliation rules, provenance, missing-data behavior and schema design. Do not implement exposure calculations until that contract is explicit. Liquidity and drawdown remain separately gated. The product remains general-purpose: policies and classifications are user-authored within each local workspace; no household-specific thresholds or application-wide defaults are embedded.


## Latest IPM-05 update — 2026-11-13

- PR #449 merged the exposure-classification discovery ADR to `main`; the product owner approved **Option B — weighted multi-group look-through**.
- PR #450 implemented and was squash-merged to `main` as `ec0f8ea959b971dea88969d4c38c2431ecdb9c68`. It adds immutable bitemporal instrument/dimension classifications, source provenance, optional evidence references, 100% weight reconciliation (0.01 percentage-point tolerance), complete weighted exposure aggregation, and private-workspace authoring/history/analysis.
- PR #450 adds schema-v9 SQLite persistence with transactional v8→v9 migration and a pre-v9 recovery artifact. Existing instruments receive no inferred classifications. JSON backup/restore supports schema v9 and remains backward compatible with schemas 1–8; safe legacy imports preserve existing classifications only when references remain valid.
- Chromium smoke verifies authoring, weighted exposure output, JSON round-trip, legacy-import preservation, SQLite backup and exact persistence across all 16 collections. PR-head CI #43383278883, dashboard deployment #43383279122 and Secret Scan #43383278898 passed on the same head. Main-branch CI #43383680976, dashboard deployment #43383590536 and Secret Scan #43383590700 also passed.
- Main now stores schema v9 / 16 collections.
- User-defined exposure-limit evaluation is a separate planned increment requiring explicit thresholds, comparison semantics, bitemporal policy history and its own persistence/backup contract. No application defaults or household-specific risk limits. Liquidity and drawdown remain independently gated on their own validated input/metric contracts.


## 2026-11-14 — Drawdown acquisition progress

Delivered on PR #453:
- Ledger-derived expected component universe using bitemporal FIFO positions and cash roll-forward.
- Snapshot completeness comparison for open positions, cash accounts, quantity and balance mismatches.
- Existing cash-ledger event taxonomy for contributions, withdrawals, opening balances, internal transfers, account-scope transfers, investment transactions and corrections.
- Bitemporal correction netting with fail-closed handling when the original external flow cannot be reconstructed unambiguously.
- Deterministic acquisition tests.

Still gated:
1. Manual-first private snapshot capture/import with explicit source provenance and exact effective timestamp.
2. Paired pre-flow/post-flow snapshot authoring against authoritative flow IDs.
3. Explicit daily-close observation calendar and missing-calendar validation in the acquisition workflow.
4. Independent end-to-end financial acceptance fixtures, including multiple flows, transfer boundaries, fees/taxes, corrections and closed positions.
5. Private drawdown reporting/export with scope, currency, methodology, coverage and unavailable reasons.
6. Explicit schema and UX decision for in-kind contributions/withdrawals and corporate actions; current ledger does not model these events.


## 2026-11-14 — Drawdown calculation pipeline

Delivered on PR #453 branch (validation pending):
- End-to-end orchestration module joins the calculator, validated snapshots, ledger-derived completeness and authoritative external-flow classifier.
- Explicit daily-close calendar and calculator are required inputs; neither is inferred.
- Every selected observation is independently reconciled against bitemporal FIFO position quantities and cash roll-forward before calculation.
- Unavailable snapshot/flow evidence suppresses the statistic and preserves reconciliation reasons.
- Synthetic integration tests cover successful rising NAV path, cash reconciliation failure and missing explicit dependencies.

Remaining: persistent calendar schema/backup/migration, manual capture/import UI, paired flow boundary authoring UI, private drawdown reporting/export, expanded financial acceptance fixtures and full CI validation. In-kind/corporate actions remain a separate ledger-model decision and are explicitly unsupported.


## 2026-11-14 — Drawdown calendar persistence update (PR #453)

Delivered:
- Explicit versioned/bitemporal daily-close calendar contract with exact UTC timestamps, scope, account, currency and requested window.
- Append-only calendar corrections with supersession and recorded-at selection.
- Schema-v12 SQLite persistence (19 collections), transactional v11→v12 migration and protected pre-v12 recovery artifact.
- JSON backup/restore and private-workspace/SQLite persistence integration, retaining legacy schema v1–v11 import support.
- Calendar contract, migration and persistence round-trip tests.

Completed on PR #453:
1. Private calendar authoring UI with explicit UTC daily-close timestamps; no generated weekdays, holidays or exchange sessions.
2. Persisted calendar selection wired into `analyzeInvestmentDrawdownSeries`, including recorded-at cutoff and calendar ID/version provenance.
3. Private manual position/cash snapshot capture/import with explicit unit price, quantity/balance, source and effective timestamp.
4. Paired pre-flow/post-flow boundary authoring using exact authoritative flow ID/effective timestamp and matching component universe.
5. Independent hand-calculated end-to-end acceptance for a corrected contribution, multiple flows, scope-crossing transfer, fees/taxes, closed position and missing daily close.
6. Private descriptive HTML/CSV drawdown report/export with methodology, scope, currency, analysis window, observed coverage, peak/trough/recovery, completeness evidence and unavailable reasons.

Future scope (separate ledger-model decision):
- In-kind contributions/withdrawals.
- Corporate actions.

CI follow-up: latest verified head `06b0c14bdef50f8550a92e67167a0e00bdd68b2c` passed CI #1884 (lint, typecheck, package build, unit tests and Chromium browser smoke), Secret Scan #1678 and dashboard packaging #1120. Browser smoke verifies capture, paired flows, HTML/CSV reports, demo/private isolation, JSON backup/restore and SQLite persistence across all 19 collections.

No in-kind flows, corporate actions, thresholds, alerts, scores, recommendations, rebalancing or trading actions are approved.


## 2026-11-14 — Manual drawdown acquisition verified (PR #453)

- Delivered private manual daily-close capture and paired external-flow pre/post capture.
- Capture derives the expected component universe and reconciliation from the bitemporal FIFO and cash ledgers; values/prices are supplied explicitly by the user and are never fabricated.
- Browser smoke verifies a reconciled daily close, paired contribution boundaries, demo/private isolation, and JSON/SQLite backup persistence.
- CI #1854, Secret Scan #1648 and dashboard packaging #1090 passed on head `e91cfb79d557251c27b2a2a13914c463d773bde5`.
- Remaining gates: independent hand-calculated end-to-end financial acceptance and private descriptive drawdown reporting/export. In-kind flows/corporate actions remain unsupported.

## 2026-11-14 — Option B drawdown deliverable complete on PR #453

- Manual valuation capture/import, paired flow-boundary authoring, explicit daily-close calendar, series orchestration, independent financial acceptance and private descriptive HTML/CSV report/export are implemented.
- Independent acceptance covers same-time contribution correction, contribution, withdrawal, account-scope transfer, fees, taxes, closed position and missing daily-close fail-closed behavior.
- Browser smoke verifies report downloads and private/demo isolation in addition to JSON/SQLite persistence.
- CI #1889, Secret Scan #1683 and dashboard packaging #1125 passed on `06b0c14bdef50f8550a92e67167a0e00bdd68b2c`.
- Only future scope: in-kind flows and corporate actions, pending a separate ledger-model decision.

## IPM-08.2 — Host storage path configuration

- [x] Add exported OS-aware resolver for separate backtesting catalog/artifact paths.
- [x] Support paired explicit absolute environment overrides and reject partial, empty, relative, overlapping or repository-contained paths.
- [x] Cover Windows, macOS and Linux defaults with cross-platform tests.
- [x] Validate final resolver/test changes in PR CI: CI #2145 and Secret Scan #1940 passed on `30f302edcb9db5489657ffcbda776f8d3527d56e`.
- [ ] Decide retention and license-review lifecycle before implementing any deletion/purge policy.


## 2026-11-24 — IPM-08.3 completed

- [x] Wire explicit local dashboard opt-in (`PFO_BACKTESTING_ENABLED=true`) to `BacktestDatasetWorkspace.open()`; leave default startup disabled.
- [x] Build `@pfo/backtesting` and workspace dependencies before local dashboard startup.
- [x] Add local-origin-guarded dataset list, integrity and byte-preserving CSV import endpoints with bounded request bodies.
- [x] Add dataset-management UI: local CSV file picker, explicit metadata JSON, import feedback, dataset catalog listing and integrity check.
- [x] Correct catalog rendering to display actual stored observation count, source byte size, import time, raw digest and normalized digest.
- [x] Verify final head `265178639eb4d0d81a753da5ec883a743a273afe`: CI #2159, Secret Scan #1955 and dashboard packaging/deploy #1242 all passed.
- [ ] Decide and implement reviewed data-retention/licensing policy before any automated purge; source artifacts remain immutable and are never automatically deleted.
- [ ] Review host-specific filesystem permission hardening and private local-server threat model before exposing this service beyond loopback.
- [ ] Future separate scope: market data provider selection, strategy simulator, execution/fill model and run persistence. (Bitemporal per-decision projection delivered 2026-11-29 as TIME-007/UNI-007; see below.) No authorization is implied by dataset UI completion.


## 2026-11-25 — IPM-08.4 completed

- [x] Add managed local historical-dataset backup creation with unique non-overwriting bundle paths.
- [x] List complete managed backup manifests in the dashboard; malformed/incomplete manifests are not presented as restore choices.
- [x] Add restore by managed backup ID only; never accept browser-supplied filesystem paths.
- [x] Restore to new, isolated catalog and artifact paths and run final integrity verification; never overwrite or auto-switch the active store.
- [x] Display restart commands for PowerShell and Bash to opt into the verified restore candidate.
- [x] Verify head `e550989da792fdd1179cb93098add8a575d7ef0e`: CI #2160 (105 files / 984 tests), Secret Scan #1956 and dashboard deploy #1243 all passed.
- [ ] Add a reviewed retention and backup-pruning policy; no backups are automatically deleted.
- [ ] Consider a one-click activation workflow only after explicit confirmation and a crash-safe catalog/artifact swap design.
- [x] Add end-to-end browser tests for backup creation and restore candidate presentation. — Done in IPM-08.5: `scripts/dashboard/backtesting-backup-browser-smoke.mjs`, verified in code and by CI #2168 per the PR body (implementation head `0b0f4144`).


## 2026-11-29 — IPM-08 hardening completed

- [x] Restrict backtesting catalog SQLite files and WAL/SHM/journal sidecars to owner-only `0600` (non-Windows) on store open, backup staging and restore staging/publication.
- [x] Canonicalize catalog, artifact, backup-destination and restore-bundle paths with `realpath` before repository-containment checks; symlinked paths resolving inside the repository are rejected.
- [x] Anchor repository exclusion to the repository root (a `pnpm-workspace.yaml` ancestor of the module, falling back to `process.cwd()`) instead of the caller's working directory, with an explicit `repositoryRoot` override threaded through the workspace API and path resolver.
- [x] Require `Content-Type: application/json` (415 otherwise) on `POST /api/v1/backtesting/restore`, matching `/import`; `/backup` takes no body, so no check applies there.
- [x] Local verification only: full suite 105 files / 994 tests passed, backtesting typecheck passed, ESLint clean on changed files. CI was not run from this environment.
- [ ] Decide retention/licensing/pruning policy before any deletion behavior; no backups are automatically deleted.
- [ ] Consider a one-click activation workflow only after explicit confirmation and a crash-safe catalog/artifact swap design.


## 2026-11-29 — Dashboard build/test/preview reliability completed

- [x] Reproduced the reported fresh-checkout failures: 46 test files failed (59 passed; 1 failed test / 635 passed) with `Failed to resolve entry for package "@pfo/core"/"@pfo/models"` and ENOENT on `analytics-runtime/DiversificationAnalysis.js`; preview server returned 404 for every `*-runtime/*.js` path.
- [x] Resolve `@pfo/*` to TypeScript source in tests via shared `vitest.workspace-alias.ts` (matching tsconfig `paths`); each test project's own `vitest.config.ts` imports it, since workspace projects do not inherit root aliases. New configs for `packages/analytics`, `packages/calculators`, `packages/reports` and `apps/cli`.
- [x] Chain `pnpm build` and the dashboard runtime preparation step into `pnpm test` / `test:watch` / `test:coverage`, so a fresh checkout regenerates `dist/` and `apps/dashboard/*-runtime/` before tests run.
- [x] Use double-quoted `pnpm --filter` globs in root `build`/`typecheck` scripts; single quotes are passed literally by Windows `cmd.exe` (`No projects matched the filters`).
- [x] Fail `prepare-calculators.mjs` with an actionable missing-built-files message instead of a bare ENOENT; warn on preview-server startup and name the regeneration step in missing-runtime 404s; gitignore the generated runtime dirs.
- [x] No separate Windows/Linux path-normalization defect found; all inspected path handling uses platform-native `node:path` APIs. Added a symlinked-root preview regression test.
- [x] Local verification only: from a clean state, full suite 105 files / 998 tests passed (+4 new serve tests), typecheck and ESLint passed, all probed preview endpoints return 200. CI verified via the public GitHub API on head `69419bc2`: CI run 46244101499 (run 2171, success), Secret Scan run 46244101491 (run 1967, success), Deploy PFO OS Dashboard run 46244101496 (run 1254, success).
- [x] Bitemporal decision-time projection (TIME-007/UNI-007) delivered 2026-11-29: pure deterministic projection layer with per-decision `availableAt` filtering, correction resolution, per-decision universe membership, fail-closed withholding/disclosure and survivorship-bias statements; 17 new tests, full suite 106 files / 1015 tests passed locally. Pushed as consolidated remote commit `d90d6ee10c0fe27123939906c4d6b35e9e0c7dbb`; CI verified green on that head via the public GitHub API: CI run 46262299865 (run 2172, success), Secret Scan run 46262299837 (run 1968, success), Deploy PFO OS Dashboard run 46262299867 (run 1255, success).
- [ ] Next: retention/licensing policy proposal; remains open.
