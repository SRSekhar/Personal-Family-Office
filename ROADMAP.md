# PFO OS Roadmap

## Current Delivery Status — 2026-12-11 (Mission 9 close-out)

- Main head `fd955b45` (merge of PR #514, 2026-12-06). Mission 9 starting main was `862ac5a7` (2026-12-06); the 72-hour window closed 2026-12-09; execution resumed 2026-12-11 with 30 parallel agents (Phases 1–8).
- Merged in Mission 9: #513 (family-setup restart hardening) and #514 (workspace schema v15→v16, 28 → 33 required collections, shared schema decisions S1–S12). Full suite on main: 244 files / 2660 tests passed under IST.
- Open PRs: #515 (corporate actions; main CI failed only at step 28, a confirmed flake — owner re-run tap pending) and #512 (baseline cleanup; rebase onto current main completed locally as `de0868dd`, push + CI pending).
- All nine Mission 9 workstreams (C–K) complete and locally verified; the integration precheck proved they compose (280 files / 3049 tests under IST, 0 failures). Their PRs queue behind #515 (D → E → G → F → H → I → J → K), then final integration/release verification and the final handoff.
- No genuine external integration is operational (Kite fixture-only, Alpha Vantage framework-only, AI stub only, NSE restricted). The 12 Mission 7 owner decisions remain open.
- Next: owner re-run tap → merge queue → final integration/release verification → final handoff. This docs close-out (branch `m9/docs-closeout`) may need a refresh after the merge queue lands.

## Current Delivery Status — 2026-11-21 (historical snapshot; superseded by the 2026-12-11 status above)

- Sprint 16 integration is complete: PRs #453–#457 were sequentially merged into `main`.
- Integrated main includes SQLite/JSON schema v13 and 20 persisted collections.
- PR-head CI and Secret Scan passed for all five merged changes. Final post-merge CI #2018 was running on the integration merge commit; the latest documentation commit will receive its own CI validation.
- Sprint 17 / IPM-08.1 now includes point-in-time contracts/validators and an offline OHLCV CSV importer with raw and normalized SHA-256 provenance. PR #458 CI #2056 and Secret Scan #1851 passed on 05731ffa7f758195aa96da679d05a307d3982180.
- Next: decide dataset persistence, workspace backup/restore and retention boundaries before adding import UI or storage. The simulator remains gated on explicit exchange, calendar, corporate-action, execution, cost and position-rule decisions.
- Paper portfolio must remain isolated from real investment holdings, cash and transactions. No live broker routing, fabricated history or unapproved market-data provider.

---

## Sprint 17 / IPM-08.1 — Contracts and offline dataset ingestion delivered

- Proposed ADR and acceptance contract are available under `docs/architecture/`; ADR status remains Proposed.
- Delivered: typed point-in-time dataset/universe/calendar/run contracts, strict validators and offline provenance-aware OHLCV CSV ingestion in `@pfo/backtesting`.
- CI #2056 (102 test files / 945 tests, lint, typecheck, build and Chromium smoke) and Secret Scan #1851 passed on code head `05731ffa7f758195aa96da679d05a307d3982180`.
- Next: approve dataset persistence ownership, workspace backup/restore compatibility and retention semantics before adding import UI or storage.
- The deterministic engine, provider adapters and paper-portfolio persistence remain gated on explicit decisions for exchange scope, calendar source, corporate actions, execution, costs and position rules.

---

## Vision

Build a privacy-conscious, explainable, AI-assisted Personal Family Office platform with deterministic financial calculations and repeatable reporting.

---

# Version 0.1 — Repository Foundation

**Technical status:** Complete  
**Release-readiness status:** In Progress

## Completed

- Repository and AI foundation
- Documentation and Git strategy
- Configuration-driven repository bootstrap
- CI for bootstrap, lint, typecheck, build, and tests
- WhatIf, no-overwrite, and path-safety regression checks

## Remaining Release Gates

- Keep scheduled full-history secret scanning enabled and investigate any findings.
- Complete a separate review for personal financial data and other sensitive material.
- Decide the public/private product boundary and licensing approach.
- Confirm ownership and third-party license obligations before publishing reusable components.

---

# Version 0.2 — Domain Model

**Status:** Core model types implemented; integration and validation review remain

## Implemented

- Shared currency, money, and percentage value objects.
- Asset, liability, loan, investment, property, insurance, income, expense, goal, portfolio, and financial snapshot domain models exported through `@pfo/models`.
- Explicit currency-aware calculations and validation boundaries in the existing calculators and portfolio analysis.

## Remaining

- Audit model invariants and cross-model lifecycle requirements against real user workflows.
- Avoid adding duplicate dashboard-specific models where an existing canonical domain model fits; document deliberate adapters.

---

# Version 0.3 — Analytics Engine

**Status:** In Progress

## Implemented

- CAGR
- Annual compound-growth projection with contribution timing
- XIRR for dated cash flows with ACT/365 and bisection
- Net worth totals using canonical financial positions, duplicate-ID checks, and explicit currency validation
- Asset allocation by category with deterministic output and tested weights

## Implemented beyond the initial list

- Portfolio analysis with explicit source-record mapping and currency consistency checks.
- Descriptive return-risk analysis for dated return observations, including cumulative return, volatility, drawdown, worst period, negative periods, Sharpe, and Sortino metrics where defined.
- Balance-sheet ratios with explicit denominators and interpretation limits.
- Diversification/concentration analysis, including category concentration metrics.
- Consolidated financial-health summary using validated local balance-sheet, current-month cash-flow, budget, and goal data.

## Remaining

- Validate metric definitions and usefulness with users before adding new KPIs.
- Do not turn descriptive metrics into recommendations or risk labels without reviewed requirements and appropriate legal/regulatory analysis.

---

# Version 0.4 — Report Engine

**Status:** In Progress

- Executive report
- Annual review
- Investment review
- Self-contained HTML financial summary with deterministic semantic timestamps, XSS-safe rendering, net-worth and analysis-total consistency checks, malformed-payload and currency-code guards, nested currency consistency, and allocation value/weight reconciliation
- Validated self-contained FIRE scenario HTML reports with explicit download, assumption disclosure, no scripts/remote assets, and XSS-safe scenario names (PR #142)
- Self-contained offline HTML reports now cover financial summary, FIRE scenarios/comparisons, goal progress, monthly and annual financial reviews, financial health, asset allocation, balance-sheet ratios, return-risk analysis, tax estimates, growth projection, loan amortization, CAGR, and captured historical net worth. Each report must be validated against its canonical calculator/builder and remain offline-capable.
- CSV exports remain available for supported views. PDF, DOCX, and Excel exports remain planned; define the application/CLI boundary before implementing file-export commands

---

# Version 0.5 — Dashboard

**Status:** In Progress — core local-first dashboard and FIRE planner are implemented

- Local SQLite persistence through the loopback preview server stores a complete validated schema-v16 workspace snapshot atomically across 33 collections. Explicit save/restore, opt-in serialized automatic saves after a successful initial snapshot, startup recovery guard, optimistic concurrency, request/origin validation, owner-only POSIX database/sidecar permissions, portable export of the committed snapshot, and dashboard-visible read-only integrity diagnostics are implemented. Transactional migrations v4→v16 create pre-migration recovery artifacts before each schema upgrade. (Schema v16 / 33 collections since PR #514, 2026-12-06; was v13 / 20 collections.)
- Backup/recovery assurance is complete for the current local single-user scope (PRs #406–#409 plus the investment-ledger increments): exact full-content export/restore equality across all 17 schema-v10 collections, stable IDs and nested history; rejection of truncated/wrong-schema/oversized JSON imports and malformed/oversized API bodies without replacing existing data; clean close/reopen persistence; and operator guidance in docs/operations/LOCAL_BACKUP_AND_RECOVERY.md.
- Browser-local storage remains an immediate recovery copy. SQLite and JSON exports are not encrypted by this feature; remote backup, cloud/multi-user persistence, and automatic backup rotation are not implemented. See .ai/BACKLOG.md for deferred online-backup/checkpoint, encryption, rotation, and remote-storage evaluation.
- Dashboard for assets, liabilities, net worth, category allocation, record CRUD, search, filtering, sorting, reset, validated CSV import/export, and versioned JSON backup/restore
- Imported custom categories are preserved when editing records (PR #176)
- Investment ledger, FIFO positions, manual valuations, cash ledger and immutable allocation/concentration policy histories.
- Weighted multi-group investment exposure classifications with provenance and bitemporal history (PR #450); user-configured exposure limits with explicit thresholds and comparators are implemented and merged in PR #452.
- Local-only FIRE planner with readiness calculation, required annual contribution, and ordered three-scenario comparison
- Explicit download of self-contained offline FIRE scenario HTML reports
- Persistent multi-goal tracker with create/edit/confirmed-delete, deadline and progress status, and an approximate monthly savings pace that assumes no investment returns (PRs #169, #175)
- Goal-aware private backup/restore with schema v2 and backward compatibility for legacy record-only schema v1 backups (PR #173)
- LOW PRIORITY / DEFERRED: manual screen-reader and real browser 400% zoom review; retain automated coverage and revisit before release if needed. Customer feedback and other release gates remain open. Automated Chromium smoke covers major calculations, keyboard activation, report downloads, offline opening for tested report types, and selected narrow-viewport behavior.
- Multi-year historical snapshots, trend chart, snapshot detail view, CSV export, and schema v4 backup/restore are implemented (PRs #304–#316). Portfolio explorer and additional KPIs remain deferred until customer needs are validated
- Financial-health reporting supports a selectable reporting month and compares recorded income, expenses, net cash flow, and savings rate with the previous calendar month; missing prior-month activity is not treated as a zero baseline (PR #385).
- Full-workspace data-integrity regression coverage includes aggregate overflow rejection and atomic rollback across records, goals, cash flow, budgets, and history (PR #384).

---

# Version 0.6 — Recommendation Engine

**Status:** Planned

- Portfolio review
- Rebalancing
- Risk alerts

Any future recommendations require explicit assumptions, explainability, and appropriate legal/regulatory review.

---

# Version 0.7 — FIRE Engine

**Status:** In Progress — deterministic planning workflow implemented; user validation remains open

- Deterministic FIRE-readiness calculator foundation: projected portfolio, inflation-adjusted retirement spending, target corpus from an explicit withdrawal-rate assumption, and surplus/shortfall.
- Local-only planner UI and required annual contribution action (PR #139)
- Three-scenario comparison preserving entered order and explicit assumptions (PR #141)
- Explicit downloadable offline HTML reports for one or more scenarios (PR #142)
- LOW PRIORITY / DEFERRED: manual screen-reader and real browser 400% zoom review. Remaining: customer discovery and follow-up requirements for managing multiple goals and deciding persistence
- Monte Carlo scenarios only after a separate requirements and validation plan

The current calculator is a deterministic scenario, not a probability model or guarantee. It excludes taxes, fees, investment volatility, sequence-of-returns risk, changing contributions, pension/benefit income, and longevity adjustments. Keep assumptions visible and validated before exposing results in a user-facing planner.

---

# Version 0.8 — Automation

**Status:** Partially implemented; further scope requires user validation

## Implemented

- Validated CSV import/export for financial records and cash-flow transactions, with explicit replace/append semantics and preview/confirmation where applicable.
- Versioned JSON full-workspace backup/restore with schema compatibility, validation before writes, and rollback protections.
- Automated CI, browser smoke tests, and secret scanning.

## Planned

- Scheduled report generation (requires an explicit scheduling/runtime design; no background service is implied by the static dashboard).
- Additional importers only after source formats, mapping, privacy, and recovery behavior are defined.

---

# Version 0.9 — Release Candidate

Repository stabilization, security review, documentation, and user validation.

---

# Version 1.0 — Initial Production Release

Release only after functionality, privacy, security, licensing, support, and validation requirements are met.
