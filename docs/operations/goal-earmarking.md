# Goal earmarking and conflict analysis — operator note

WP30-11 v1. `analyzeGoalEarmarking`
(`packages/calculators/src/GoalEarmarking.ts`, exported from
`@pfo/calculators`) analyses explicit caller allocations of existing
assets and planned monthly contributions to goals. It is deterministic
arithmetic over stated inputs only: no return, inflation, tax, or fee
assumption is invented or applied, and it makes no recommendation.

## What it does

- **Earmarking**: each asset-to-goal allocation is stated by the caller
  either as basis points of the asset (10000 = 100%, converted to paise
  rounding down) or as a fixed integer-paise amount. Goals carry the
  canonical planning priority (`high` / `medium` / `low`) and a target
  amount and date. All money is integer paise (INR).
- **No double-counting**: earmarks claiming more than 100% of one asset
  are refused by default (`onOverAllocation: 'refuse'`, fail-closed).
  The basis-point portion is checked on its own, so mixing in a
  fixed-amount earmark or lacking a valuation does not let
  basis-point claims beyond 100% through.
  With `'report'`, the excess is returned as an `asset-over-earmarked`
  conflict and only the recognised portion — allocated in caller
  priority order (high, medium, low, then earlier target date, then
  goal id) — counts toward funding.
- **Funding progress**: per goal, recognised earmarked value, progress
  percentage and remaining amount (canonical `calculateGoalProgress`
  arithmetic), scheduled contributions counted for whole calendar
  months to the target date (canonical `wholeMonthsBetween`), projected
  funding (earmarked value plus contributions, no returns), shortfall
  at the target date, the total no-return monthly pace over the whole
  months to the target date (before already-scheduled contributions,
  not additional to them), and a status: `funded`,
  `on-track-by-contributions`, `shortfall`, `overdue-shortfall`, or
  `unknown`. A goal whose known recognised earmarks already meet its
  target is `funded` even when another figure is unknown (the unknown
  figures stay `null`); `on-track-by-contributions` must be read with
  any `cashflow-overcommitted` conflict on those contributions.
  Cash-flow segments follow the counted-month convention, so a
  mid-month contribution start competes in that calendar month.
- **Conflict detection**: `asset-over-earmarked`,
  `unverifiable-asset-allocation`, `missing-asset-valuation`,
  `cashflow-overcommitted` (goals competing for the same monthly cash
  flow, grouped into consecutive month segments with the excess per
  month), `missing-cashflow-capacity`, `goal-shortfall-at-target-date`,
  `earmarked-above-target`, and `contribution-outside-goal-window`.
  Cash-flow allocations also show how the stated monthly capacity would
  be absorbed in caller priority order; that ordering is the caller's,
  not advice to fund one goal over another.
- **Missing data is never zero**: an asset with `valuePaise: null`, an
  omitted contribution plan (`contributionEarmarks: undefined`, as
  opposed to an explicit empty array), and unknown monthly cash-flow
  capacity make the affected figures `null` (unknown) with a conflict
  explaining why.
- Every result carries `GOAL_EARMARKING_ASSUMPTIONS` so the labelled
  assumptions travel with the figures.

## Boundaries and follow-ups

- This is not a second FIRE/planning engine. Return scenarios remain
  the canonical `projectPlanningGoal` with a caller-labelled return;
  earmarking deliberately projects contributions with no growth.
- V1 is package-level only. Persistence of earmarks, an API surface,
  and dashboard UI are follow-ups, to be wired when the dashboard/serve
  surfaces are free of the work packages currently owning them; the
  calculator's input/output types are the contract for that wiring.
- Earmarks are an analysis overlay: nothing here moves money, places
  orders, or mutates holdings, goals, or cash balances.
