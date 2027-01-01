# WP30-07 — Smallcase basket + PPF/NPS owner-assumption what-ifs

Owner ruling **B**. This change delivers slices **07-A** (package
model + calculator) and **07-B** (dashboard collection, workspace
module, optional-v16 backup validation and workspace-database
threading). It is **not** the complete WP30-07 package and must not
be classified COMPLETE until 07-C lands and is verified on main.

## What exists now

- `packages/models/src/family-wealth/SmallcaseBasket.ts` — basket as
  a grouping over existing equity holdings (no second
  wealth-counting asset class; a basket adds exactly ₹0 to wealth
  totals). Recorded-holding constituents contribute value to
  weight/drift only; manual constituents are excluded from wealth
  totals until also recorded as holdings, stated on every row.
  Target weights in basis points: complete (10,000 bp) or explicitly
  `incomplete-targets` with drift cannot-compute, never normalised.
  Missing/undated/stale-flagged values make weights and drift
  `null` with the constituent named; explicit zero is honoured.
- `packages/models/src/family-wealth/PpfNpsAccountRecord.ts` —
  contribution history + statement-as-of beside the existing
  `ManualAssetHolding` balance/basis/source. Contributions never
  auto-adjust the balance; the balance-minus-contributions
  difference is arithmetic only, labelled as such. Statement age is
  displayed with no invented freshness threshold; absent as-of is
  "as-of not recorded". A manual estimate is never upgraded.
- `packages/calculators/src/OwnerAssumptionProjection.ts` — generic
  what-if projection reused for PPF/NPS. Every parameter
  (opening balance + basis + as-of, contribution amount/frequency/
  timing, start date, horizon, assumed annual rate in basis points,
  crediting convention) is owner-entered per run, none defaulted or
  preselected; missing parameters refuse by name. Output carries
  the full assumption set and the label "owner assumption — not a
  statutory rate/rule". No scheme constant or
  limit/maturity/withdrawal/annuity/tier/tax field exists in the
  module or its result type.
- `apps/dashboard/smallcase-ppf-nps.js` +
  `smallcase-ppf-nps-workspace.js` — dashboard mirror pinned equal
  to the packages by cross-check tests; basket drift view, account
  cards, what-if form with empty fields and no preselected options,
  saved-run view with assumptions beside results.
- Persistence: optional schema-v16 collection
  `smallcasePpfNpsRecords` (`{schemaVersion: 1, baskets,
accountRecords, savedWhatIfRuns}`), strict-validated in
  `backup.js` (saved what-if results recomputed from verbatim owner
  inputs, never trusted), threaded through
  `scripts/dashboard/workspace-database.mjs` (store, counts,
  online-backup counts, preserve-if-absent restore).

## Remaining: WP30-07-C (after WP30-05-A/05-B and WP30-16-A)

1. Shell wiring in `apps/dashboard/index.html` / `app.js` /
   `styles.css`: nav entry under its 05-B IA destination (route
   count change explicit in the IA registry + drift test), mount
   `mountSmallcasePpfNpsWorkspace`, token-only styling, 320px
   containment.
2. `app.js` backup export/restore wiring: include
   `smallcasePpfNpsRecords` in payload assembly, restore preview
   lines, and preserve-if-absent adoption. Until then the
   collection is validated/preserved by the backup layer and
   workspace database but **not yet written by the shell** —
   not-yet-backup-wired in the shell, honestly labelled.
3. `scripts/dashboard/serve.mjs` preserve-if-absent list: add
   `smallcasePpfNpsRecords` (serialised behind WP30-16-A, sole
   serve owner). No new route: household finance here is
   client-side over the workspace payload.
4. `scripts/dashboard/prepare-calculators.mjs`: optionally copy the
   built basket/account/projection modules into the dashboard
   runtime and retire the JS mirror (serialise against other
   prepare-script editors); until then the cross-check tests pin
   the mirror to the packages.
5. Browser journey step in
   `scripts/dashboard/e2e-product-journey.mjs` (single journey
   editor): create basket, drift renders, as-of-not-recorded badge,
   what-if with empty fields refuses naming missing inputs,
   320/375px no overflow, focus contract unbroken. CI-only
   evidence; the sandbox cannot run the browser journey.

## Still gated (separate rulings required)

Statutory PPF/NPS contribution-limit, maturity/extension,
withdrawal, annuity, tier, and tax logic (option C, professional
validation); smallcase API/scraping; external account sync;
EPF calculators (EPF stays a manual balance).
