/**
 * WP30-16 print/report pack, v1 (package level).
 *
 * Composes already-rendered first-party report HTML (the output of the
 * existing `render*ReportHtml` renderers in this package, or a body
 * fragment) into one self-contained, script-free, print-ready document:
 * a cover block, a table of contents, then one page-broken section per
 * report, with the pack disclosures repeated in the footer so figures
 * are never printed without them.
 *
 * Honesty rules:
 *
 * - This module computes no financial figure. Section HTML is carried
 *   through verbatim apart from the structural rewrites below; titles,
 *   dates, data labels and disclosures are caller-supplied and echoed.
 * - A section whose report could not be produced is `html: null` plus a
 *   required `unavailableReason`. It stays in the contents and renders
 *   an explicit "unavailable" panel — never silently omitted, and never
 *   replaced with zeros or an empty table.
 * - Every section carries a data label (`verified`, `imported`,
 *   `estimated`, `demo`, `fixture`, `synthetic` or `mixed`) so demo or
 *   estimated figures cannot be printed looking verified. There is no
 *   default label; the caller must state one.
 * - The caller supplies `generatedAt`; this module reads no clock.
 * - Pack-level disclosures are mandatory (at least one). A pack with no
 *   disclosures is refused rather than printed bare.
 *
 * Structural rewrites applied to section HTML (defence in depth for
 * first-party renderer output — this is not a general-purpose sanitiser
 * for untrusted HTML):
 *
 * - A full document is reduced to its `<body>` contents, so each
 *   renderer's own `<head>` styles cannot fight the pack stylesheet.
 * - `<script>`, `<style>`, `<iframe>`, `<object>` and `<embed>`
 *   elements, inline event-handler attributes, and `javascript:` /
 *   `data:text/html` link targets are removed. The pack is script-free
 *   and loads no remote assets of its own.
 * - `id` attributes and in-page `href="#…"` targets are prefixed with
 *   the section id, so two reports that both use `id="results"` do not
 *   collide in one document and contents links stay unambiguous.
 * - Headings are demoted two levels (capped at `h6`) so the pack title
 *   is the only `h1` and each section title is its `h2`.
 *
 * Responsive/print behaviour lives in {@link PRINT_REPORT_PACK_CSS}:
 * fluid layout with horizontal table scrolling on narrow screens
 * (320/375px included), and an A4 `@media print` layout with page
 * margins, a page counter, repeated table headers, rows kept intact,
 * and one section per page start.
 *
 * Follow-up (not in this slice, to avoid overlapping the open dashboard
 * shell PR #672 and the reports index in PR #678): export this module
 * from `packages/reports/src/index.ts` and wire a dashboard
 * "Print report pack" action that feeds the existing renderers into it.
 * See `docs/product/print-report-pack-wp30-16-follow-up.md`.
 */

export const PRINT_REPORT_PACK_VERSION = 1;

/** Provenance label every printed section must carry. No default exists. */
export const PRINT_REPORT_DATA_LABELS = [
    'verified',
    'imported',
    'estimated',
    'demo',
    'fixture',
    'synthetic',
    'mixed',
] as const;

export type PrintReportDataLabel = (typeof PRINT_REPORT_DATA_LABELS)[number];

export interface PrintReportPackSectionInput {
    /** Slug, unique within the pack; used for contents anchors. */
    readonly id: string;
    readonly title: string;
    /** Where the section came from, e.g. the renderer/report name. */
    readonly sourceLabel: string;
    readonly dataLabel: PrintReportDataLabel;
    /** Valuation/as-of date of the section figures, `YYYY-MM-DD`. */
    readonly asOfDate?: string;
    /**
     * Rendered report HTML (full document or body fragment), or `null`
     * when the report is unavailable — then `unavailableReason` is
     * required and the section renders an explicit unavailable panel.
     */
    readonly html: string | null;
    readonly unavailableReason?: string;
    readonly disclosures?: readonly string[];
}

export interface PrintReportPackInput {
    readonly title: string;
    /** Household/family label printed on the cover, caller-supplied. */
    readonly householdLabel: string;
    readonly generatedAt: Date;
    /** Pack as-of date, `YYYY-MM-DD`. */
    readonly asOfDate: string;
    readonly sections: readonly PrintReportPackSectionInput[];
    /** Mandatory: at least one disclosure, printed on cover and footer. */
    readonly disclosures: readonly string[];
}

export interface PrintReportPackSection {
    readonly id: string;
    readonly title: string;
    readonly sourceLabel: string;
    readonly dataLabel: PrintReportDataLabel;
    readonly asOfDate?: string;
    readonly status: 'available' | 'unavailable';
    /** Sanitised body fragment when available; `null` when unavailable. */
    readonly html: string | null;
    readonly unavailableReason?: string;
    readonly disclosures: readonly string[];
}

export interface PrintReportPack {
    readonly schemaVersion: typeof PRINT_REPORT_PACK_VERSION;
    readonly title: string;
    readonly householdLabel: string;
    readonly generatedAt: string;
    readonly asOfDate: string;
    readonly sections: readonly PrintReportPackSection[];
    readonly disclosures: readonly string[];
}

export interface PrintReportPackManifest {
    readonly schemaVersion: typeof PRINT_REPORT_PACK_VERSION;
    readonly title: string;
    readonly asOfDate: string;
    readonly generatedAt: string;
    readonly sectionCount: number;
    readonly availableCount: number;
    readonly unavailableCount: number;
    readonly sections: ReadonlyArray<{
        readonly id: string;
        readonly title: string;
        readonly dataLabel: PrintReportDataLabel;
        readonly status: 'available' | 'unavailable';
    }>;
}

const MAX_SECTIONS = 24;
const MAX_SECTION_HTML_CHARS = 2_000_000;
const MAX_PACK_HTML_CHARS = 8_000_000;
const SECTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function createPrintReportPack(input: PrintReportPackInput): PrintReportPack {
    if (!(input.generatedAt instanceof Date) || !Number.isFinite(input.generatedAt.getTime())) {
        throw new RangeError('generatedAt must be a valid Date.');
    }
    const pack: PrintReportPack = {
        schemaVersion: PRINT_REPORT_PACK_VERSION,
        title: requireText(input.title, 'Pack title', 200),
        householdLabel: requireText(input.householdLabel, 'Household label', 200),
        generatedAt: input.generatedAt.toISOString(),
        asOfDate: requireDate(input.asOfDate, 'Pack as-of date'),
        sections: normalizeSections(input.sections),
        disclosures: requireDisclosures(input.disclosures, 'Pack disclosures'),
    };
    validatePrintReportPack(pack);
    return pack;
}

/** Counts and section states only — no figure is derived here. */
export function createPrintReportPackManifest(pack: PrintReportPack): PrintReportPackManifest {
    validatePrintReportPack(pack);
    const availableCount = pack.sections.filter((section) => section.status === 'available').length;
    return {
        schemaVersion: pack.schemaVersion,
        title: pack.title,
        asOfDate: pack.asOfDate,
        generatedAt: pack.generatedAt,
        sectionCount: pack.sections.length,
        availableCount,
        unavailableCount: pack.sections.length - availableCount,
        sections: pack.sections.map((section) => ({
            id: section.id,
            title: section.title,
            dataLabel: section.dataLabel,
            status: section.status,
        })),
    };
}

/** Renders the pack as one self-contained, script-free HTML document. */
export function renderPrintReportPackHtml(pack: PrintReportPack): string {
    validatePrintReportPack(pack);
    const manifest = createPrintReportPackManifest(pack);
    const contents = pack.sections
        .map((section) => {
            const state =
                section.status === 'available'
                    ? `<span class="pack-state pack-state-available">Included</span>`
                    : `<span class="pack-state pack-state-unavailable">Unavailable</span>`;
            return (
                `<li><a href="#pack-section-${escapeHtml(section.id)}">${escapeHtml(section.title)}</a>` +
                ` <span class="pack-label pack-label-${escapeHtml(section.dataLabel)}">${escapeHtml(section.dataLabel)}</span> ${state}</li>`
            );
        })
        .join('\n');
    const disclosures = pack.disclosures
        .map((disclosure) => `<li>${escapeHtml(disclosure)}</li>`)
        .join('\n');
    const sections = pack.sections.map((section) => renderSection(section)).join('\n');
    const unavailableNote =
        manifest.unavailableCount === 0
            ? ''
            : `<p class="pack-warning">${String(manifest.unavailableCount)} of ${String(manifest.sectionCount)} ` +
              'sections are unavailable and are shown as unavailable in this pack; ' +
              'they are not omitted and their figures are not estimated here.</p>';

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(pack.title)}</title>
<style>
${PRINT_REPORT_PACK_CSS}
@page { @bottom-center { content: "${escapeCssString(pack.title)} — page " counter(page) " of " counter(pages); } }
</style>
</head>
<body>
<main class="pack">
<header class="pack-cover">
<p class="pack-eyebrow">PFO OS · Print report pack</p>
<h1>${escapeHtml(pack.title)}</h1>
<div class="pack-metadata">
<span>Household: ${escapeHtml(pack.householdLabel)}</span>
<span>As of <time datetime="${escapeHtml(pack.asOfDate)}">${escapeHtml(pack.asOfDate)}</time></span>
<span>Generated <time datetime="${escapeHtml(pack.generatedAt)}">${escapeHtml(pack.generatedAt)}</time></span>
<span>Sections: ${String(manifest.availableCount)} included, ${String(manifest.unavailableCount)} unavailable</span>
</div>
${unavailableNote}
<h2>Disclosures</h2>
<ul class="pack-disclosures">
${disclosures}
</ul>
</header>
<nav class="pack-contents" aria-labelledby="pack-contents-heading">
<h2 id="pack-contents-heading">Contents</h2>
<ol>
${contents}
</ol>
</nav>
${sections}
<footer class="pack-footer">
<h2>Disclosures</h2>
<ul class="pack-disclosures">
${disclosures}
</ul>
<p>Generated locally by PFO OS from the sections listed above. Figures are reproduced from their source reports with their data labels; this pack adds no calculation, estimate or recommendation.</p>
</footer>
</main>
</body>
</html>`;
}

export function validatePrintReportPack(value: unknown): asserts value is PrintReportPack {
    if (!isRecord(value) || value['schemaVersion'] !== PRINT_REPORT_PACK_VERSION) {
        throw new RangeError(
            `Print report pack must use schema version ${String(PRINT_REPORT_PACK_VERSION)}.`,
        );
    }
    requireText(value['title'], 'Pack title', 200);
    requireText(value['householdLabel'], 'Household label', 200);
    if (
        typeof value['generatedAt'] !== 'string' ||
        !Number.isFinite(Date.parse(value['generatedAt']))
    ) {
        throw new RangeError('generatedAt must be a valid ISO-8601 timestamp.');
    }
    requireDate(value['asOfDate'], 'Pack as-of date');
    requireDisclosures(value['disclosures'], 'Pack disclosures');
    if (!Array.isArray(value['sections'])) {
        throw new RangeError('Print report pack sections must be an array.');
    }
    // Re-normalising the stored sections checks every section rule and
    // that the stored HTML is already in sanitised pack form.
    const sections = normalizeSections(value['sections'] as PrintReportPackSectionInput[], true);
    const stored = value['sections'] as PrintReportPackSection[];
    for (let index = 0; index < sections.length; index += 1) {
        const expected = sections[index];
        const actual = stored[index];
        if (
            expected === undefined ||
            actual === undefined ||
            actual.status !== expected.status ||
            actual.html !== expected.html ||
            actual.unavailableReason !== expected.unavailableReason
        ) {
            throw new RangeError(
                'Print report pack sections are inconsistent with their stored state.',
            );
        }
    }
}

function renderSection(section: PrintReportPackSection): string {
    const headingId = `pack-section-${section.id}-heading`;
    const meta = [
        `<span>Source: ${escapeHtml(section.sourceLabel)}</span>`,
        `<span>Data: <span class="pack-label pack-label-${escapeHtml(section.dataLabel)}">${escapeHtml(section.dataLabel)}</span></span>`,
        section.asOfDate === undefined
            ? ''
            : `<span>As of <time datetime="${escapeHtml(section.asOfDate)}">${escapeHtml(section.asOfDate)}</time></span>`,
    ]
        .filter((part) => part !== '')
        .join('\n');
    const disclosures =
        section.disclosures.length === 0
            ? ''
            : `<ul class="pack-disclosures">\n${section.disclosures.map((d) => `<li>${escapeHtml(d)}</li>`).join('\n')}\n</ul>`;
    const body =
        section.status === 'available' && section.html !== null
            ? `<div class="pack-section-body">\n${section.html}\n</div>`
            : `<p class="pack-unavailable" role="note"><strong>Unavailable.</strong> ` +
              `${escapeHtml(section.unavailableReason ?? 'No reason was recorded.')} ` +
              'This section is listed so the gap is visible; no figure is shown in its place.</p>';
    return `<section class="pack-section" id="pack-section-${escapeHtml(section.id)}" aria-labelledby="${headingId}">
<h2 id="${headingId}">${escapeHtml(section.title)}</h2>
<div class="pack-metadata">
${meta}
</div>
${disclosures}
${body}
</section>`;
}

function normalizeSections(
    sections: readonly PrintReportPackSectionInput[],
    stored = false,
): PrintReportPackSection[] {
    if (!Array.isArray(sections) || sections.length === 0) {
        throw new RangeError('Print report pack must contain at least one section.');
    }
    if (sections.length > MAX_SECTIONS) {
        throw new RangeError(
            `Print report pack must contain at most ${String(MAX_SECTIONS)} sections.`,
        );
    }
    const ids = new Set<string>();
    let totalHtmlChars = 0;
    return sections.map((candidate) => {
        if (!isRecord(candidate)) {
            throw new RangeError('Each print report pack section must be an object.');
        }
        // Field-by-field validation below is the runtime check; the cast
        // only restores the static shape isRecord() cannot express.
        const section = candidate as unknown as PrintReportPackSectionInput;
        const id = section.id;
        if (typeof id !== 'string' || !SECTION_ID_PATTERN.test(id)) {
            throw new RangeError(
                'Each section id must be a lowercase slug (letters, digits, hyphens).',
            );
        }
        if (ids.has(id)) {
            throw new RangeError(
                `Print report pack section ids must be unique; "${id}" is repeated.`,
            );
        }
        ids.add(id);
        if (!PRINT_REPORT_DATA_LABELS.includes(section.dataLabel)) {
            throw new RangeError(
                `Section "${id}" must carry a data label (${PRINT_REPORT_DATA_LABELS.join(', ')}).`,
            );
        }
        const base = {
            id,
            title: requireText(section.title, `Section "${id}" title`, 200),
            sourceLabel: requireText(section.sourceLabel, `Section "${id}" source label`, 200),
            dataLabel: section.dataLabel,
            ...(section.asOfDate === undefined
                ? {}
                : { asOfDate: requireDate(section.asOfDate, `Section "${id}" as-of date`) }),
            disclosures:
                section.disclosures === undefined
                    ? []
                    : requireDisclosures(section.disclosures, `Section "${id}" disclosures`, true),
        };
        if (section.html === null) {
            return {
                ...base,
                status: 'unavailable' as const,
                html: null,
                unavailableReason: requireText(
                    section.unavailableReason,
                    `Section "${id}" unavailable reason`,
                    500,
                ),
            };
        }
        if (typeof section.html !== 'string' || section.html.trim() === '') {
            throw new RangeError(
                `Section "${id}" html must be a non-empty string, or null with an unavailable reason.`,
            );
        }
        if (section.unavailableReason !== undefined) {
            throw new RangeError(
                `Section "${id}" has HTML, so it must not carry an unavailable reason.`,
            );
        }
        if (section.html.length > MAX_SECTION_HTML_CHARS) {
            throw new RangeError(`Section "${id}" HTML exceeds the per-section size limit.`);
        }
        totalHtmlChars += section.html.length;
        if (totalHtmlChars > MAX_PACK_HTML_CHARS) {
            throw new RangeError('Print report pack HTML exceeds the total size limit.');
        }
        if (stored) {
            assertStoredHtmlSafe(section.html, id);
        }
        return {
            ...base,
            status: 'available' as const,
            html: stored ? section.html : sanitizeSectionHtml(section.html, id),
        };
    });
}

/**
 * Structural rewrites described in the module header. Deterministic and
 * idempotent for already-sanitised fragments apart from id prefixing,
 * which is why stored packs are validated without re-sanitising.
 */
function sanitizeSectionHtml(html: string, sectionId: string): string {
    let fragment = extractBody(html);
    fragment = fragment
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<(script|style|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(
            /\s(href|src|action|formaction|xlink:href)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi,
            (
                match,
                attribute: string,
                _quoted: string,
                dq?: string,
                sq?: string,
                bare?: string,
            ) => {
                const target = (dq ?? sq ?? bare ?? '').trim().toLowerCase();
                return target.startsWith('javascript:') || target.startsWith('data:text/html')
                    ? ''
                    : match;
            },
        );
    // Prefix ids and fragment links so sections cannot collide.
    fragment = fragment
        .replace(/\sid\s*=\s*"([^"]+)"/gi, (_m, id: string) => ` id="pack-${sectionId}-${id}"`)
        .replace(/\sid\s*=\s*'([^']+)'/gi, (_m, id: string) => ` id='pack-${sectionId}-${id}'`)
        .replace(/href\s*=\s*"#([^"]+)"/gi, (_m, id: string) => `href="#pack-${sectionId}-${id}"`)
        .replace(/href\s*=\s*'#([^']+)'/gi, (_m, id: string) => `href='#pack-${sectionId}-${id}'`);
    // Demote headings two levels so the pack outline stays valid.
    fragment = fragment.replace(
        /<(\/?)h([1-6])\b/gi,
        (_m, slash: string, level: string) => `<${slash}h${String(Math.min(6, Number(level) + 2))}`,
    );
    if (fragment.trim() === '') {
        throw new RangeError(
            `Section "${sectionId}" HTML is empty after removing scripts and document scaffolding.`,
        );
    }
    return fragment.trim();
}

/**
 * A stored pack must already be in sanitised form: rendering one must
 * never reintroduce scripts, embedded frames or script URLs that
 * `createPrintReportPack` would have stripped.
 */
function assertStoredHtmlSafe(html: string, sectionId: string): void {
    if (
        /<(script|style|iframe|object|embed|link|meta|base)\b/i.test(html) ||
        /\son[a-z]+\s*=/i.test(html) ||
        /\s(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript:|data:text\/html)/i.test(html)
    ) {
        throw new RangeError(
            `Section "${sectionId}" stored HTML is not in sanitised pack form; rebuild the pack with createPrintReportPack.`,
        );
    }
}

function extractBody(html: string): string {
    const body = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
    if (body?.[1] !== undefined) {
        return body[1];
    }
    return html
        .replace(/<!doctype[^>]*>/gi, '')
        .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '')
        .replace(/<\/?html\b[^>]*>/gi, '');
}

function requireText(value: unknown, label: string, maxLength: number): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    if (value.length > maxLength) {
        throw new RangeError(`${label} must be at most ${String(maxLength)} characters.`);
    }
    return value;
}

function requireDate(value: unknown, label: string): string {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        throw new RangeError(`${label} must be a YYYY-MM-DD date.`);
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new RangeError(`${label} must be a real calendar date.`);
    }
    return value;
}

function requireDisclosures(value: unknown, label: string, allowEmpty = false): string[] {
    if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
        throw new RangeError(`${label} must contain at least one disclosure.`);
    }
    return value.map((disclosure, index) =>
        requireText(disclosure, `${label} entry ${String(index + 1)}`, 1000),
    );
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeCssString(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/[\r\n]/g, ' ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Screen (responsive) + print stylesheet for the pack. Exported so the
 * dashboard follow-up can reuse exactly the rules the pack renders with.
 */
export const PRINT_REPORT_PACK_CSS = `
:root { color-scheme: light; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #1d3025; background: #f4f7f4; }
* { box-sizing: border-box; }
body { margin: 0; line-height: 1.55; }
.pack { max-width: 960px; margin: 0 auto; padding: clamp(0.75rem, 4vw, 2rem) clamp(0.75rem, 4vw, 1.25rem) 3rem; }
.pack-cover, .pack-contents, .pack-section, .pack-footer { background: #fff; border: 1px solid #dce6dc; border-radius: 12px; padding: clamp(1rem, 3vw, 1.4rem); margin-bottom: 1rem; overflow-wrap: anywhere; }
.pack-eyebrow { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.08em; color: #627568; text-transform: uppercase; margin: 0; }
.pack h1 { font-size: clamp(1.6rem, 5vw, 2.4rem); margin: 0.3rem 0 0.6rem; overflow-wrap: anywhere; }
.pack h2 { font-size: 1.25rem; margin-top: 0; overflow-wrap: anywhere; }
.pack-metadata { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; color: #52645d; font-size: 0.9rem; margin-bottom: 0.75rem; }
.pack-disclosures { margin: 0.5rem 0; padding-left: 1.25rem; color: #3d4f44; }
.pack-warning, .pack-unavailable { border-left: 4px solid #c4a15d; background: #fffbf1; padding: 0.75rem 1rem; }
.pack-contents ol { margin: 0; padding-left: 1.5rem; }
.pack-contents li { margin: 0.35rem 0; }
.pack-label { display: inline-block; padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.75rem; font-weight: 700; border: 1px solid #b9c9bc; background: #eef4ee; color: #2f4a38; }
.pack-label-demo, .pack-label-fixture, .pack-label-synthetic { background: #fdf3e3; border-color: #d9bd8a; color: #6b4e16; }
.pack-label-estimated, .pack-label-mixed { background: #eef1fb; border-color: #b3bfe0; color: #33406b; }
.pack-state { font-size: 0.8rem; font-weight: 700; }
.pack-state-unavailable { color: #995426; }
.pack-section-body { min-width: 0; }
.pack-section-body .table-wrap { overflow-x: auto; max-width: 100%; }
.pack-section-body table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
.pack-section-body th, .pack-section-body td { overflow-wrap: anywhere; }
.pack-footer { color: #52645d; font-size: 0.9rem; }
@media (max-width: 680px) {
  .pack-metadata { flex-direction: column; gap: 0.25rem; }
  .pack-section-body table { font-size: 0.85rem; }
  .pack-section-body th, .pack-section-body td { padding: 0.45rem 0.4rem; }
}
@media (max-width: 400px) {
  .pack { padding: 0.5rem 0.5rem 2rem; }
  .pack-cover, .pack-contents, .pack-section, .pack-footer { padding: 0.85rem; border-radius: 8px; }
  .pack h1 { font-size: 1.45rem; }
  .pack-contents ol { padding-left: 1.25rem; }
}
@media (forced-colors: active) {
  .pack-label, .pack-warning, .pack-unavailable { border: 1px solid currentColor; }
}
@page { size: A4; margin: 14mm 12mm 16mm; }
@media print {
  :root, body { background: #fff; }
  .pack { max-width: none; padding: 0; }
  .pack-cover, .pack-contents, .pack-section, .pack-footer { border: none; border-radius: 0; padding: 0 0 1rem; margin: 0; }
  .pack-section { break-before: page; }
  .pack-footer { break-before: page; }
  .pack-section-body .table-wrap { overflow: visible; }
  .pack-section-body table { min-width: 0; font-size: 9pt; }
  .pack-section-body thead { display: table-header-group; }
  .pack-section-body tr { break-inside: avoid; }
  .pack a { color: inherit; text-decoration: none; }
  .no-print { display: none !important; }
}
`.trim();
