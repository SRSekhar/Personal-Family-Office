# WP30-12 — Coverage-gap analyzer (needs-based, owner-input)

Owner ruling **A**. Slice **12-A** (canonical calculator,
`packages/calculators/src/CoverageGap.ts`) merged in #688. This
change delivers slice **12-B** (dashboard workspace + owner-inputs
persistence). It is **not** the complete WP30-12 package and must
not be classified COMPLETE until 12-C (shell/nav/report/journey
integration) lands and is verified on main.

## What exists now

- `apps/dashboard/coverage-gap.js` — owner-inputs record validation,
  insurance-register → calculator mapping, earmark-selection
  partitioning, and strict form parsing. The arithmetic is the
  canonical calculator only, reached as the generated runtime copy
  (`scripts/dashboard/prepare-calculators.mjs` now copies
  `CoverageGap.js`); a cross-check test pins the workspace result
  equal to a direct `@pfo/calculators` call on the echoed input.
  The dashboard insurance register
  (`apps/dashboard/obligations-register.js`) is the policy record;
  the thin `packages/models` insurance record is not used (12-A
  decision, recorded in the calculator header). The register
  records no figure origin, so mapped policies carry no origin and
  the result reports it as not recorded — never upgraded.
- `apps/dashboard/coverage-gap-workspace.js` — needs-line editor
  (four ruled lines only; income-replacement annual × years, both
  owner-entered, product shown), owner-set health target,
  earmarked recorded-asset picker (value + basis + as-of echoed),
  and result rendering: professional-validation banner, formula and
  every input beside the figure, counted policies, excluded
  policies with reasons, cover by insured label exactly as
  recorded, health recorded-vs-target arithmetic, assumptions.
  A new workspace file was chosen over extending
  `obligations-register-workspace.js` so the protection surface
  does not contend with register work; 12-C decides final
  placement under the 05-B information architecture.
- Persistence: optional schema-v16 collection `coverageGapInputs`
  (`{needs, ownerHealthTargetPaise, earmarkedAssetIds}`; storage
  namespace `pfo-os.coverage-gap-inputs.v1`), strict-validated in
  `backup.js` through the canonical calculator validator, threaded
  through `scripts/dashboard/workspace-database.mjs` (store,
  counts, online-backup counts, preserve-if-absent restore).

## Boundaries held

- Owner inputs only: no income multiple, human-life-value formula,
  adequacy band/verdict, threshold, default, or prefill from
  income, liabilities, or goals. Blank line = cannot compute,
  naming the line; explicit owner-entered zero is honoured and
  visually/structurally distinct. Missing is never zero.
- Only active life/term-life policies net the life gap; only active
  health policies count toward recorded health cover; every other
  policy is excluded and listed with its reason. A selected but
  unvalued asset, or a selection that no longer matches a recorded
  asset, makes the analysis cannot-compute — never zero-filled or
  silently dropped.
- Negative gap is arithmetic surplus under the same formula, with
  no verdict, sign colouring, or recommend/rank field. The banner
  states professional validation is required before acting; no
  policy, insurer, or purchase is recommended. Earmarking here is
  an analyzer input only: it creates no goal earmark (WP30-11) and
  mutates no record. No tax, nominee/estate, or automatic
  policy/legal change.

## Remaining (12-C)

- Shell mount/nav placement under 05-B, `app.js` export/restore
  wiring for `coverageGapInputs` (backup validation and
  workspace-database threading already land here), recorded-asset
  options supplied from shell state, protection-report section if
  scoped (coordinate with WP30-16 print pack), and the browser
  journey step (enter needs → gap with formula; blank line refuses;
  320/375px) — CI-only evidence.

## Phase 3 N5 — protection print pack

The protection-report section scoped above now exists
(generate-on-demand, D-N5 A, nothing persisted): reports-package
builder `ProtectionCoveragePrintSection.ts` plus the coverage-gap
workspace print panel posting to the existing print-pack route,
previewing the literal generated pack before printing. Blank needs
lines print as cannot-compute naming the line; excluded policies
print with reasons; the professional-validation banner prints with
the section. Other report sections remain an explicit unavailable
section in this print action until the WP30-16 dashboard builder
wiring lands (shell lane, with its journey step). No
income-multiple/HLV view and no adequacy verdict — arithmetic only.
