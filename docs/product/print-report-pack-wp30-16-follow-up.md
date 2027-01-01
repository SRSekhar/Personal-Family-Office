# WP30-16 Print/report pack — UI wiring follow-up

Status: package-level v1 implemented in
`packages/reports/src/PrintReportPack.ts`
(`createPrintReportPack`, `renderPrintReportPackHtml`,
`createPrintReportPackManifest`, `PRINT_REPORT_PACK_CSS`), with tests in
`packages/reports/tests/PrintReportPack.test.ts`. Dashboard wiring is a
follow-up, deliberately not done in this slice: the dashboard shell
(`apps/dashboard/app.js`, `index.html`, `styles.css`) is owned by open
PR #672 (WP30-03), `packages/reports/src/index.ts` by open PR #678
(WP30-09), and the monthly report renderer by open PR #679 (WP30-10),
so no file-disjoint UI surface was available. This note is the handoff
for that wiring; it does not claim any UI exists.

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
- Section HTML is reduced to body content, scripts/handlers/script
  URLs are stripped, `id`s and fragment links are namespaced per
  section, and headings are demoted so the pack outline stays valid.
- Responsive screen CSS (fluid layout, table scrolling, 680px/400px
  breakpoints covering 320/375px widths) and A4 print CSS (`@page`
  margins and page counter, section page breaks, repeated table
  headers, intact rows) in `PRINT_REPORT_PACK_CSS`.

## Wiring checklist (follow-up slice, after #672/#678 land)

1. Export the module from `packages/reports/src/index.ts`.
2. Dashboard action (e.g. beside the existing `#print-report-button`):
   let the user pick sections (monthly report, family wealth, FIRE,
   reconciliation, …), render each through its existing renderer, and
   pass `html: null` plus the reason for any report whose inputs are
   missing — do not substitute an empty or zeroed report.
3. State each section's data label from its provenance; demo/fixture
   data must print as demo/fixture.
4. Open the pack in a print window the same way `printFinancialReport`
   does today, and keep the disclosures with the figures — the pack
   must not be exportable without them.
5. Tests: section selection including an unavailable section, a
   browser journey at 320/375px and in print emulation, and a check
   that no section figure differs from its source report.
