# WP30-16 Print/report pack — UI wiring follow-up

Status: package-level v1 implemented in
`packages/reports/src/PrintReportPack.ts`
(`createPrintReportPack`, `renderPrintReportPackHtml`,
`createPrintReportPackManifest`, `PRINT_REPORT_PACK_CSS`), with tests in
`packages/reports/tests/PrintReportPack.test.ts`, exported from
`packages/reports/src/index.ts`. WP30-16A wires the API:
`POST /api/v1/reports/print-pack`
(`scripts/dashboard/print-report-pack.mjs`, route in
`scripts/dashboard/serve.mjs`) accepts exactly
`{ title, householdLabel, asOfDate, sections, disclosures }`, stamps
`generatedAt` server-side (caller-supplied values are refused),
returns `{ manifest, html, persisted: false }`, and persists nothing.
Dashboard UI wiring remains a follow-up; this note does not claim any
UI exists.

## What v1 provides

- Composes already-rendered first-party report HTML (full documents or
  body fragments from the existing `render*ReportHtml` renderers) into
  one self-contained, script-free document: cover, contents, one
  page-broken section per report, disclosures on cover and footer.
- No figure is computed here. Every section carries a caller-stated
  data label (`verified` / `imported` / `estimated` / `demo` /
  `fixture` / `synthetic` / `mixed`); there is no default label.
- A report that could not be produced is `html: null` with a required
  reason. It stays in the contents and renders an explicit unavailable
  panel — never omitted, never zero-filled.
- Pack disclosures are mandatory; a pack without them is refused.
- Section HTML is reduced to body content and passed through an
  allowlist tokenizer: active elements, every `on*` handler (including
  slash-separated `<svg/onload=…>`), entity-encoded or control-split
  script schemes (`java&#115;cript:`, `jav&#x09;ascript:`),
  `xlink:href`, remote `src`/`href`/`action`/`srcset`/`ping` targets
  and unsafe inline styles are stripped, so the pack is script-free
  and loads no remote assets. Only `#fragment` links and
  `data:image/…;base64` raster images survive; inline styles survive
  only as inert presentation declarations. Stored packs are
  re-validated against exactly the same rules. `id`s (quoted or
  unquoted) and every in-section reference to them (`href="#…"`,
  `for`, `headers`, `aria-labelledby`/`aria-describedby`/…) are
  namespaced per section, and headings are demoted so the pack
  outline stays valid. Unknown pack/section fields are refused.
- The manifest carries the pack disclosures plus each section's
  source label, as-of date (`null` when not supplied — a section
  without one prints "As of: not supplied", never a silent gap),
  disclosures and unavailable reason, so a manifest circulated alone
  never carries labels without disclosures. The cover prints
  `generatedAt` in IST and as the unambiguous UTC ISO timestamp.
- Responsive screen CSS (fluid layout, media capped at container
  width, preformatted/table scrolling, 680px/400px breakpoints
  covering 320/375px widths) and A4 print CSS (`@page` margins and
  page counter, section page breaks, repeated table headers, intact
  rows) in `PRINT_REPORT_PACK_CSS`. The CSS rules are not yet a
  rendered 320px proof; the browser journey below remains required
  before claiming one. Pack chrome colours are hard-coded hexes that
  pass WCAG AA as shipped; adopting the WP30-05 design tokens for
  print is queued with that slice.

## Wiring checklist (UI follow-up slice)

1. ~~Export the module from `packages/reports/src/index.ts`~~ — done in WP30-16A, with the print-pack API above.
2. Dashboard action (e.g. beside the existing `#print-report-button`):
   let the user pick sections (monthly report, family wealth, FIRE,
   reconciliation, …), render each through its existing renderer, and
   pass `html: null` plus the reason for any report whose inputs are
   missing — do not substitute an empty or zeroed report.
3. State each section's data label from its provenance — this is a
   merge gate for the wiring PR: the label must be derived from
   source provenance, never free choice, and demo/fixture data must
   print as demo/fixture. Supply each section's as-of date from its
   source; do not let a section print "As of: not supplied" when the
   source knows its date.
4. Open the pack in a print window the same way `printFinancialReport`
   does today, and keep the disclosures with the figures — the pack
   must not be exportable without them.
5. Tests: section selection including an unavailable section, a
   browser journey at 320/375px and in print emulation, and a check
   that no section figure differs from its source report.

## Phase 3 N5 — protection section (generate-on-demand)

D-N5 ruled A: generate-on-demand, nothing persisted. The protection
coverage-gap section now exists at both layers:

- `packages/reports/src/ProtectionCoveragePrintSection.ts` —
  `buildProtectionCoveragePrintSection` runs the canonical
  coverage-gap analyzer on the caller's input (no mirrored
  arithmetic, no fabricated result object), derives the print data
  label from provenance (owner-entered needs can never print as
  verified; demo/fixture never confident; no free-choice label
  field), and renders formula, every input, counted/excluded
  policies with reasons, cannot-compute states naming missing
  inputs, and the professional-validation banner.
- Dashboard: the coverage-gap workspace print panel
  (`apps/dashboard/coverage-gap-print.js`) posts the protection
  section to the existing `POST /api/v1/reports/print-pack` route,
  previews the literal generated document, and prints it by hand.
  The response must state `persisted: false`. Any form input
  invalidates a generated pack, and a generate response that
  arrives after the inputs changed is discarded, so a stale pack
  can never be previewed or printed as current. The dashboard
  renderer and the reports section builder are pinned
  figure-for-figure by a parity test; the reports raw renderer is
  not exported, so no caller can render a fabricated result.

Still PARTIAL: other report sections are not wired into the
dashboard print action yet and appear in the pack as an explicit
unavailable section with that reason; the full WP30-16 dashboard
builder (section selection across reports) and its browser journey
step remain shell-lane follow-ups. Arithmetic only — no
income-multiple/HLV view, no adequacy verdict.
