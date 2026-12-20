# Property & illiquid assets (Mission 11, Workstream L)

## What exists

- **Registry model** — `packages/models/src/family-wealth/IlliquidAssetRegistry.ts`:
  one strict record per asset (`property`, `gold`, `vehicle`,
  `private-equity`, `other-illiquid`) with evidenced acquisition
  (purchase + registration + other costs), capitalised/expensed
  improvements, linked loan ids, dated rental/other income and
  expense events, valuation history (evidence, date, basis, and a
  required uncertainty range bracketing the point value), optional
  straight-line depreciation parameters (labelled assumption), and
  optional disposal. Unknown fields/versions, duplicate ids, unnamed
  ownership remainders, and events before acquisition or after
  disposal are refused by name. `parse/serializeIlliquidAssetRegistry`
  is the strict backup boundary.
- **Analysis** — `packages/analytics/src/IlliquidAssetAnalysis.ts`
  (`analyzeIlliquidAssets`): cost basis, latest recorded valuation
  (unavailable with reason when none — cost never substituted),
  verified vs including-estimates family totals, uncertainty bands,
  member allocation, equity against caller-supplied linked-loan
  balances (unavailable when a balance is missing), cumulative net
  rental income, labelled depreciated book value (never in net-worth
  totals), realised gain on disposal, stale-valuation warnings.
  One currency per analysis; others excluded by name. Totals are
  family-share figures throughout (`illiquid-assets-v2`): cost
  basis, net income and realised gain are allocated by ownership
  basis points with the named residual excluded, matching the
  family value totals (per-asset `familyShare*` fields; unprefixed
  per-asset fields describe the whole asset). Equity is family-share
  value minus each distinct linked-loan balance once in full — a
  loan secured on several assets is subtracted once in the total,
  never per asset, and per-asset equity for such an asset is
  unavailable with the shared loan named rather than allocated.
- **Dashboard** — `#illiquid-assets` section ("Property & illiquid"
  nav) rendering the registry from local storage with valuation
  evidence/range and honest unavailable states.
- **Backup/restore** — optional schema-v16 collection `illiquidAssets`:
  absent in older backups (existing registry preserved on restore),
  validated per record when present, carried through export, import
  preview, server workspace save/restore preserve-merge, and
  collection counts. The FIRE smoke tripwire stays 36 because that
  smoke never populates the registry.

## Integration dependency (Mission 10 F)

Ownership shares and valuation uncertainty use the identical shape as
Workstream F's `SharedOwnership.ts` (basis points summing to at most
10000, named `residualOwnerLabel`, `{lowMinorUnits, highMinorUnits}`),
which is in the Mission 10 integration stack, not on this base. When
F lands, replace the local share validation/allocation in
`IlliquidAssetRegistry.ts` with F's `validateOwnershipShares` /
`allocateByOwnershipShares`; record shape needs no change. A registry
asset maps onto F's `SharedAssetHolding` via its latest valuation.
Net-worth integration today is through the analysis totals
(verified / including-estimates family value, member shares); wiring
those totals into the consolidated family-wealth view is an
integration step once F's persistence lands, to avoid double counting
with `familyManualHoldings` real-estate entries — households should
record a property in one place, not both.

## Not done / owner decisions

- In-dashboard create/edit form, subcollection editing (improvements,
  income/expense events, linked loans, disposal) and depreciation
  assumption editing landed in gap waves S/U/V; records may also enter
  via backup import (validated).
- Depreciation useful-life/salvage are owner assumptions, labelled
  wherever book value appears; book value never changes recorded
  valuations or net worth, and no tax depreciation is computed.
- No rental-yield annualisation, no capital-gains tax computation,
  no valuation fetching or estimation.
