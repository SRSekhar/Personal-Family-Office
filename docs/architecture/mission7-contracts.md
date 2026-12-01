# Mission 7 — Cross-package contracts

> Governs all Mission 7 work. A contract is a rule every workstream must
> follow; where code already enforces it, the file is cited. Where it does
> not yet exist, the owning agent is named and the contract states the
> fail-closed default until it lands.
>
> Base: main `5a008a48`. Companion: `mission7-architecture-map.md`
> (grounded map) and `docs/mission7/BOARD.md` (live board).

## C1. Money — integer paise, INR only

- All money is integer paise (`Money`, `@pfo/models`). No floats in any
  financial calculation, storage, or API payload. The dashboard's legacy
  float records (`financial-totals.js`) are presentation input only and
  must be converted to integer paise with explicit rounding rules before
  any canonical figure is derived from them (Agents 4/6).
- Currency is hard-coded `INR` in the workspace store, the family-office
  store, and the backtest catalog. No FX conversion is performed anywhere;
  a multi-currency need is an owner decision, not an agent improvisation.
- Rounding: never round silently. A value that is not a whole number of
  paise is refused at the boundary (import, API, store), never rounded.
- Sources: `packages/models/src/common/Money.ts`,
  `packages/calculators/src/NetWorth.ts`,
  `packages/calculators/src/FinancialPosition.ts`.

## C2. Identity, provenance and audit

Every financial record retains, where applicable: source/provider, source
identifier, import batch, account, owner, currency, transaction or
valuation date, retrieval timestamp, verification status, original
imported value, correction history. Corrections never rewrite history:
a correction is a new record linked to the original
(`recordTransactionCorrection`, `LedgerCorrectionProposal`), with an
append-only audit log. There is no update/delete/prune/expire API for
financial records, findings, proposals or outcome reports (keep-all).

## C3. Ownership and valuation (family wealth)

- Every holding carries an **ownership basis** (`actual` vs `beneficial`)
  and a **valuation basis** (`verified` vs `estimate`).
  Sources: `packages/models/src/family-wealth/OwnershipBasis.ts`,
  `FamilyWealthAnalysis.ts` (`@pfo/analytics`).
- Verified figures exclude estimates; estimates are reported separately
  and labelled. Ownership splits must sum to 10000 bps per account
  (`setOwnership`); the same asset is never counted twice — actual and
  beneficial views are separate aggregations over the same holdings.
- Every displayed figure has a traceable source and a valuation
  timestamp. A figure that cannot be computed reports *unavailable with
  the reason* — never an estimate presented as fact.

## C4. Persistence routing (AD-M7-1)

| Data | System of record (Mission 7 target) | Today (`5a008a48`) | Owner |
|---|---|---|---|
| Family profile, members, institutions, accounts, holdings, transactions | `FamilyOfficeStore` (relational, schema v3) behind the `FamilyWealthStore` seam (`@pfo/models`) | localStorage (browser) + v13 JSON snapshot (server); relational store unwired | Agents 2/10, coordinated by 1 |
| Backtest datasets, runs, artifacts | `BacktestDatasetWorkspace` (catalog v1, bundle v1–v3) | Same — live and used | Agent 9 |
| Dashboard UI state (filters, drafts) | Browser localStorage only | Same | Agent 6 |
| Import outcome reports, findings logs | Backtest bundle v3 / findings log | Same — live | Agent 5 |

Rules:

- Do not create a fifth store. Do not write family records to the
  backtest catalog or backtest artifacts to the family store.
- The v13 workspace snapshot stays the compatibility bridge during
  migration. A migration must be tested (old snapshot → new store →
  identical figures) before the server switches its read path.
- `WorkspaceDatabase` has no restore API; restore is manual file
  replacement followed by `checkIntegrity()` — document the procedure,
  do not invent a restore endpoint that bypasses validation.
- `FamilyOfficeStore.restoreBackup` accepts format v1 / schema v3 only
  and refuses an existing catalog; backtest restore accepts bundle
  v1–v3. Do not loosen either check.

## C5. Market-data licensing eligibility (AD-M7-4)

Dataset eligibility states (Mission 7):

- `licensed_for_display` — may be shown.
- `licensed_for_analysis` — may be used in analysis.
- `licensed_for_backtesting` — may be used in simulation runs.
- `permission_required` — use needs documented permission.
- `restricted` — must not be used for the requested purpose.
- `unknown` — treated as `restricted` (fail closed).

Rules (Agents 3 and 9):

- The states are cumulative in the direction display → analysis →
  backtesting: eligibility for display never implies eligibility for
  backtesting. Each use checks its own state.
- Current enforcement (`5a008a48`): the run-readiness gate refuses any
  dataset whose `licenseStatus` is not `reviewed`
  (`packages/backtesting/src/run-readiness-quality-gate.ts:382-393`).
  Agent 3 maps the new states onto the gate; Agent 9 enforces them at
  run creation. Until that mapping lands, `reviewed` remains the only
  backtest-eligible value and NSE bhavcopy stays `restricted`.
- Every dataset records source, licence classification, retrieval time
  and provenance. Freshness and quality checks (gaps, duplicate bars,
  invalid prices, inconsistent instruments) run before any use.
- No vendor prices or licensing terms may be invented; vendor comparison
  must cite actual documentation (Agent 3).

## C6. HTTP API conventions (server)

- Loopback only (`127.0.0.1`); every `/api/v1/` route additionally
  requires a loopback `Host` and a non-cross-site request, else 403.
- Error bodies are `{error: string}`; no stack traces, no internal
  paths, no personal financial data in errors.
- Operator auth is OFF by default. When enabled, every `/api/v1/` route
  requires `Authorization: Bearer <token>` (≥32 chars) or a valid
  session cookie, else 401. `GET /api/v1/auth/status` is ungated.
- Optimistic concurrency on workspace writes: `PUT /api/v1/workspace`
  requires `expectedUpdatedAt`; mismatch → 409, previous snapshot
  preserved.
- Backtest restore stages a verified candidate and returns restart
  commands; it does **not** switch the live workspace.
- Body limits are enforced per route (run body, paper-portfolio body,
  CSV import ≤64 MiB). Unknown `/api/v1/*` → 404.
- Source: `scripts/dashboard/serve.mjs`.

## C7. Backtesting information boundaries (unchanged from Mission 6)

- The simulator uses the TIME-007 / UNI-007 decision-time projection as
  its sole information source. No parallel data-visibility path.
- Next-bar-open execution (EXEC-001): fills at the open of the next
  eligible session, never on the signal bar; costs/slippage on the
  actual open fill price.
- No look-ahead bias, no hidden survivorship bias, no silently filled
  missing prices, no assumed zero costs unless explicitly configured.
- Run inputs and outputs are immutable once recorded (SHA-256 run-record
  IDs; tampered runs fail verification and are never repaired or served).
- Walk-forward stability is flag-only with caller-supplied thresholds;
  no invented defaults, no strategy enabled on unvalidated thresholds.

## C8. Dashboard runtime modules

- The browser runs only dist copies prepared by
  `scripts/dashboard/prepare-calculators.mjs` (calculators, analytics,
  reports). A package function is usable from the dashboard only if it
  is in that copy list (Agents 4/6/7: extend the list explicitly when a
  new function is needed; never hand-copy dist files).
- Dashboard modules must not compute canonical figures in float JS when
  a prepared package function exists; presentation aggregation over
  legacy records must be labelled as such.
- Research/AI: no paid provider is activated in Mission 7 without owner
  approval (D-M7-11). Provider abstraction, cost/usage tracking, request
  logging with sensitive-data protection, timeouts/retries and health
  checks are required before any provider is wired (Agent 8).
- Every research claim identifies its source and date. Verified facts,
  provider-derived metrics, model-generated interpretation, user
  assumptions and missing information are labelled separately. AI must
  never fabricate figures or silently convert estimates into verified
  data.

## C9. FIRE and decision support

- All assumptions (return, inflation, contributions, horizon, withdrawal)
  are visible and editable. Projections are never presented as guaranteed
  returns; historical performance and estimated future outcomes are
  separated in every report.
- The decision-support report explains: current position, progress
  against goals, strengths, risks, concentration, liquidity,
  improvement areas, assumptions and limitations. It must not issue
  personalised buy/sell instructions as if from a regulated adviser.
- Sources: `packages/calculators/src/Fire*.ts`,
  `RequiredFireContribution.ts`, `packages/reports/src/FireScenarioReport.ts`,
  `DecisionSupportReport.ts`.

## C10. Testing and evidence

- Every feature lands with tests; every PR is merged only after CI is
  green on its exact head. Test counts are reported from runs the
  reporter actually performed.
- Financial figures in tests are hand-computed independently (known
  cash-flow examples for XIRR, known scenarios for FIRE, known holdings
  for net worth/ownership).
- The product acceptance suite (`tests/product-acceptance/`, Agent 1)
  covers workflows A–I at library/server level with synthetic fixtures
  clearly labelled as such. Browser E2E belongs to Agent 6 and is not
  duplicated here.
- Synthetic data is permitted only for tests, demonstrations and
  development fixtures, clearly labelled, and never mixed into real user
  portfolios.

## C11. Security and privacy (non-negotiable)

- Financial data stays private by default; dashboard is loopback-only.
- No credentials, tokens or private financial records in git, issues,
  PRs, logs or test artifacts. Secret storage goes through the secure
  abstraction (Agent 10); never in repository files.
- No live trading, no broker order placement, no movement of money.
- Family/member data isolation is tested (Agent 10).
- Do not weaken authentication to make E2E tests pass.
