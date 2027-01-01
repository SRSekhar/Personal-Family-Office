# WP30-14 Scenario Lab v1 — UI/API follow-up

Status: package-level v1 implemented in `packages/calculators/src/ScenarioLab.ts`
(`compareScenarioLabScenarios`, `applyScenarioLabChanges`). UI/API wiring is a
follow-up, deliberately not done in this slice: the dashboard shell/journey
(#672), registers (#673), serve/shutdown (#674), WP30-13 research/serve and the
WP30-10 FIRE files were all in flight, so no file-disjoint UI/API surface was
available. This note is the handoff for that wiring; it does not claim any UI
exists.

## What v1 provides

- Caller-defined scenarios over a caller-supplied base `FireSimulationInput`:
  `unchanged`, `retirement-age`, `contribution-change`, `income-interruption`,
  `major-expense`, `assumption-change`, and `loan-prepayment-vs-invest`.
- Side-by-side columns in caller order (never ranked), each echoing its
  effective assumptions, changes and caller label. `adverse` / `base` / `best`
  are caller labels only.
- Corpus (at target age and at the life-expectancy horizon), FIRE age/date,
  depletion age and cashflow totals per lifecycle column, plus arithmetic
  deltas against a caller-designated reference scenario. Uncomputable deltas
  are `null` with a reason, never zero.
- All figures come from the canonical engines (`simulateFireLifecycle`,
  `compareDebtVsInvesting`). The lab adds no projection engine, no defaults,
  no probability and no recommendation verdict.

## UI/API wiring checklist (follow-up slice)

1. Serve endpoint: accept a `ScenarioLabRequest` JSON body, validate it is an
   object, and return the `ScenarioLabResult` or the `RangeError` message as a
   client error. Do not add defaults server-side; a missing field must surface
   as the package's refusal, not be filled in.
2. Dashboard workspace: base-assumption form reusing the existing FIRE
   simulator input controls, a scenario list (add/remove, 2–12), a reference
   selector, and a side-by-side table rendering summary + delta columns.
   Render `null` as "not reached / unknown", never as 0, and render
   `callerLabel` verbatim without colour-coding it as good/bad. Likewise
   never colour-code, rank or order by the sign of
   `investedGrowthMinusInterestSavedPaise`: it is a signed difference
   between different-basis figures, not a verdict. Label
   `balanceAtLifeExpectancyPaise` with its `simulatedToAgeYears`
   companion (the ending balance is at life expectancy only when
   `simulatedToAgeYears` reaches `lifeExpectancyAgeYears`).
3. Always render `disclosures`, per-column `warnings` and the disclaimer with
   the figures; figures must not be exportable without them.
4. Loan column: render its own basis/horizon and `deltaUnavailableReason`
   instead of aligning it into the lifecycle delta columns.
5. Persistence (if wanted): store the request, not just results, so a saved
   comparison can be recomputed and its assumptions audited. Backup/restore
   coverage must be added with any persistence.
6. Tests: endpoint validation/refusal passthrough, a browser journey covering
   identical-scenario zero delta and an expense scenario, and a check that no
   ranking/recommendation wording is rendered.

## Known v1 limits to disclose in any UI

- Income interruption is a fixed nominal monthly cashflow shortfall (see the
  module header in `ScenarioLab.ts` for the exact basis); it is not a
  contribution-pause schedule and does not grow with contribution growth.
- Loan prepayment cannot be combined with lifecycle changes in one scenario;
  the interaction is not modelled by either canonical calculator.
- Deterministic only: no Monte Carlo, probability or confidence interval.
  The existing `simulateFireMonteCarlo` remains a separate, explicitly
  caller-parameterised tool.
- Unknown fields in the base/scenario/change objects are refused. If
  `FireSimulationInput` gains a field, `ScenarioLab.ts`'s base key list must
  be extended in the same change.
