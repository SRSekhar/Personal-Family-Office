# Financial planning module — operator note

Mission 7, Agent 7. The financial-planning module turns saved goals and
workspace records into a decision-support report. It is advisory only: it
contains no buy or sell instructions and is not regulated investment advice.

## What it does

- **Goal projection** (`packages/calculators/src/FinancialPlanning.ts`):
  month-by-month projection of each saved goal at an assumed return, with
  end-of-month contributions that grow annually by a stated rate. All money
  is integer paise (INR); every monthly balance is rounded to the nearest
  paise, so a projection is deterministic and reproducible.
- **Required monthly investment**: bisection search for the smallest monthly
  contribution that reaches the goal under the stated assumptions, verified
  by re-projecting with it.
- **Sensitivity analysis**: the base projection plus one-at-a-time variations
  (return ±1 percentage point, contribution ±10%, inflation +1 percentage
  point on the target). The result counts how many of the evaluated
  deterministic scenarios reach the target. It is **not a probability** —
  no goal-achievement probability is calculated anywhere, because no
  validated return distribution exists.
- **FIRE at several retirement ages** (`analyzeRetirementAges`): the existing
  FIRE readiness calculator evaluated at caller-supplied ages with shared
  assumptions. No age is recommended over another.
- **Emergency reserve**: liquid cash (records in the "Cash & deposits"
  category) against monthly expenses from the latest cash-flow month, with a
  caller-supplied target number of months (dashboard default: 6). Total
  monthly expenses are used as the essential-spending proxy.
- **Debt vs investing** (`compareDebtVsInvesting`): same extra monthly amount
  paid against a loan (interest and months saved, from the canonical
  amortization calculator) versus invested at an assumed return for the
  baseline payoff horizon. Excludes prepayment penalties and tax effects.
- **Decision-support report** (`packages/reports/src/FinancialPlanningReport.ts`):
  versioned (schema 1), serializable report assembling already-computed
  results — current position, goal progress with required contributions,
  FIRE ages, sensitivity, emergency reserve, debt comparison, and a
  narrative of strengths, risks, liquidity and improvement areas, each
  statement citing the figure it rests on. The report validates strictly on
  parse: tampered figures or narrative are refused. Every report carries an
  Assumptions & Limitations section stating that projections are
  hypothetical scenarios under assumed returns, never guaranteed returns,
  and that actual historical performance is separate from estimated future
  outcomes.

## Assumptions — visible and editable

The report's assumptions come from the **FIRE planner form** (expected
annual return and annual inflation), which the owner can see and edit
there; each goal's monthly contribution and annual contribution growth come
from the goal itself. The report lists every assumption in text alongside
its figures. Nothing is hidden: the report always states its assumptions
and limitations, including that projections exclude taxes, fees, volatility,
sequence-of-returns risk, pension/benefit income and longevity adjustments.

## Dashboard

- Goal form: optional **Priority** (high/medium/low) and **Monthly
  contribution (₹)** fields. The contribution is stored as integer paise
  (`monthlyContributionPaise`) on the saved goal; a rupee amount that is
  not an exact number of paise is refused, never silently rounded.
- Saved-goals section: **Download planning report** button, next to the
  existing goals-report export. It builds the report from saved goals,
  workspace records, the latest cash-flow month, and the FIRE planner's
  return/inflation assumptions, and downloads it as a self-contained,
  script-free HTML file. Private (loopback-only) workspace only, like the
  other goal exports.
- The report's FIRE-by-age section is **omitted** from the dashboard export:
  the FIRE planner form has no current-age field, and no age is invented.
  The adapter (`apps/dashboard/financial-planning-report.js`) supports the
  section when a current age is supplied by a caller that has one.
- The debt-vs-investing section is **omitted**: workspace records carry
  liabilities but no loan interest rate or term.
- A goal whose target date is on or before the report date blocks the
  export with a message naming the goal — move its target date forward or
  delete it. No overdue goal is silently projected or dropped.
- Concentration is included only when a caller supplies a review
  threshold; the dashboard export does not supply one, so no threshold is
  assumed.

## Persistence

Saved-goal planning fields are additive and optional — `priority`,
`monthlyContributionPaise`, `annualContributionGrowthRate`, `ownerMemberId`
— validated by `isValidSavedGoal` in `apps/dashboard/goals-storage.js` and
carried through backup validation in `apps/dashboard/backup.js`. Goals
saved before this change remain valid and are treated as medium priority
with no monthly contribution. No schema-version bump: the workspace
snapshot schema stays at v13.

## Verification

Hand-computed reference figures (independent Python mirror) are asserted
in `packages/calculators/tests/FinancialPlanning.test.ts`,
`packages/reports/tests/FinancialPlanningReport.test.ts`,
`apps/dashboard/financial-planning-report.test.js`,
`apps/dashboard/goals-storage.test.js` and
`scripts/dashboard/workspace-database.test.mjs`. Examples: house-deposit
goal (current ₹1,000, ₹100/month, 12% return, 12 months) projects to
₹2,384.64 with a ₹15.36 shortfall and a required monthly investment of
₹101.22; inflation of ₹100,000 at 6% for 10 years gives ₹179,084.77;
FIRE ages 50/55/60 from age 40 (₹1,000,000 portfolio, ₹100,000/year, 7%
return, 4% inflation, ₹100,000/year spending, 4% withdrawal) project to
₹3,348,796.15 / ₹5,271,933.74 / ₹7,969,233.69 against targets of
₹3,700,610.71 / ₹4,502,358.76 / ₹5,477,807.86.

## Limitations

- No goal-achievement probability (by design — no validated return
  distribution).
- Projections are deterministic scenarios under stated assumptions, not
  forecasts; they exclude taxes, fees, volatility, sequence-of-returns
  risk, pension/benefit income and longevity adjustments.
- The debt comparison excludes prepayment penalties and tax effects.
- The emergency reserve uses total monthly expenses as the
  essential-spending proxy; it is not a categorized essentials budget.
- Dashboard views were verified at the library level, not by clicking in a
  browser (no Chromium in this sandbox; browser E2E belongs to the
  dashboard workstream).
