# DEC — Bonus lot acquisition-date inheritance (ruling 3A)

Status: **implemented** (2026-12-21). Accounting assumption pending
tax-rule confirmation (ruling 4C deferred); not confirmed tax law.

## Decision

Bonus shares inherit the acquisition dates of the lots that earned
them, proportionally:

- The bonus quantity is split pro-rata across the lots open at the
  action date: each open lot earns `remainingQuantity × ratio`
  bonus shares.
- Each resulting bonus sub-lot carries its source lot's acquisition
  date (`parentLotId` names the source lot; the lot history records
  the source quantity as `basisQuantity` and the inherited date), so
  holding periods and short/long-term classification run from the
  inherited date, not the bonus action date.
- Bonus sub-lots carry zero cost and the original lots keep their
  cost basis, so total cost basis is unchanged. That zero-cost rule
  is owner-confirmed (ruling 2A, 2026-12-19) and is reported as a
  disclosure, never as an assumption.
- The date inheritance itself is **not** owner-confirmed tax law.
  It is a labelled accounting assumption pending tax-rule
  confirmation (ruling 4C deferred): the tax-lot report carries
  `BONUS_DATE_INHERITANCE_ASSUMPTION` in its assumptions and, when a
  bonus was actually applied under inheritance, in its warnings.
  Classified figures must not be filed from the report until the
  owner confirms the tax rules.
- Fail closed on ambiguous allocation: every per-lot pro-rata
  allocation must be a whole number of shares. A fractional per-lot
  allocation (for example lots of 3 and 3 at ratio 0.5, where the
  total entitlement of 3 is whole but each lot earns 1.5) is
  refused with an error naming the action, even when the
  position-level entitlement is whole. No rounding, largest-remainder
  or other reallocation rule is invented (consistent with ruling
  5B's refuse-don't-round discipline).
- FIFO relief order is unchanged: bonus sub-lots relieve after the
  pre-bonus lots, in source-lot order, exactly as the former single
  bonus lot did. The inherited date drives the holding period; it
  does not reorder relief. A later split restates sub-lots like any
  lot, a later bonus earns pro-rata from sub-lots (inheriting their
  already-inherited dates), and transfers preserve sub-lot dates.

## Implementation

- `allocateBonusQuantityProRata` in
  `packages/analytics/src/InvestmentLedgerAnalysis.ts` is the single
  shared allocation rule; both FIFO engines use it verbatim so they
  cannot allocate differently.
- Canonical ledger engine (`analyzeInvestmentLedger`): a bonus now
  appends one zero-cost sub-lot per open source lot instead of one
  aggregate lot, so `openLotCount` counts sub-lots. Quantity, cost
  basis and realised gain are unchanged for previously admissible
  bonuses; a bonus whose per-lot allocation is fractional is now
  refused where the aggregate entitlement alone would have passed.
- Tax-lot engine (`analyzeTaxLots`): the shipped default rule set
  (`assumption-default`, bumped to version 2) now sets
  `bonusAcquisitionDate: 'original-lot-date'` with the pro-rata
  semantics above, replacing the former single lot dated at the
  earliest lot. `bonusAcquisitionDate: 'action-date'` remains
  configurable rule data and produces one zero-cost lot dated the
  action date (allocation wholeness is still validated, keeping the
  engines consistent on admissible bonuses). An unknown rule value
  fails closed.
- Dashboard mirror: `apps/dashboard/analytics-runtime/` copies are
  generated from the analytics build by
  `scripts/dashboard/prepare-calculators.mjs` (never committed), so
  the dashboard tax-lot and portfolio views inherit this behaviour
  on the next build/prepare, with no hand-mirrored code to drift.

## Verification

Regression tests in `packages/analytics/tests/TaxLotAnalysis.test.ts`
and `packages/analytics/tests/InvestmentLedgerAnalysis.test.ts`
cover multiple lots with different acquisition dates, exact integer
pro-rata quantities (including a fractional ratio), holding period
and classification from the inherited date (unrealised and on
disposal), the assumption label in assumptions/warnings with the
zero-cost rule kept as a disclosure, ambiguous-allocation refusal
in both engines, the configurable action-date alternative, and
ledger/tax agreement on realised gain, open quantity/basis and open
lot count after a sale into bonus sub-lots.
