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
 *   through apart from the structural rewrites below; titles, dates,
 *   data labels and disclosures are caller-supplied and echoed.
 * - A section whose report could not be produced is `html: null` plus a
 *   required `unavailableReason`. It stays in the contents and renders
 *   an explicit "unavailable" panel — never silently omitted, and never
 *   replaced with zeros or an empty table.
 * - Every section carries a data label (`verified`, `imported`,
 *   `estimated`, `demo`, `fixture`, `synthetic` or `mixed`) so demo or
 *   estimated figures cannot be printed looking verified. There is no
 *   default label; the caller must state one, and the wiring layer must
 *   derive it from source provenance, never free choice.
 * - A section without an as-of date prints "As of: not supplied"
 *   explicitly; the gap is never silently omitted.
 * - The caller supplies `generatedAt`; this module reads no clock. The
 *   cover prints it in IST for the household and as the unambiguous
 *   UTC ISO timestamp.
 * - Pack-level disclosures are mandatory (at least one). A pack with no
 *   disclosures is refused rather than printed bare. The manifest
 *   carries the same disclosures, source labels and as-of dates, so a
 *   manifest circulated alone never carries labels without them.
 * - Unknown fields on the pack or a section are refused, not ignored.
 *
 * Structural rewrites applied to section HTML. Section HTML is parsed
 * with an allowlist tokenizer (not regex substitution): only listed
 * elements and attributes survive, attribute values are entity-decoded
 * before any check and re-escaped on output, and duplicate attributes
 * keep the first occurrence (as browsers do). In particular:
 *
 * - A full document is reduced to its `<body>` contents, so each
 *   renderer's own `<head>` styles cannot fight the pack stylesheet.
 * - Script/style/frame/object/embed/template/form-control and other
 *   active elements, every `on*` event-handler attribute (however
 *   separated, e.g. `<svg/onload=…>`), and every non-fragment link
 *   target are removed. Entity-encoded, tab/newline-split or
 *   control-prefixed schemes (`java&#115;cript:`, `jav&#x09;ascript:`)
 *   are decoded and normalised before the check, so they cannot slip
 *   past it. The only surviving URLs are in-page `#fragment` links and
 *   `data:image/…;base64` raster images; remote `src`/`href`/`action`/
 *   `srcset`/`ping`/`xlink:href` targets are stripped, so the pack
 *   loads no remote assets and makes no network request when opened.
 * - Inline `style` attributes survive only as an allowlist of inert
 *   presentation declarations; `url(…)`, `expression(…)`, positioning
 *   and any other property are dropped.
 * - Stored packs are validated by re-running the same sanitiser in
 *   stored form and requiring an exact match, so a tampered stored
 *   pack is held to exactly the creation-time rules (including
 *   `xlink:href`, remote assets and entity-encoded schemes).
 * - `id` attributes (quoted or unquoted) and every in-section
 *   reference to them (`href="#…"`, `for`, `headers`,
 *   `aria-labelledby`/`aria-describedby`/`aria-controls`/`aria-owns`,
 *   `usemap`, SVG `url(#…)` paints) are prefixed with the section id,
 *   so two reports that both use `id="results"` do not collide in one
 *   document and contents/ARIA/label links stay unambiguous. Rewrites
 *   happen only in tag/attribute context, never inside attribute
 *   values or text that merely looks like markup.
 * - Headings are demoted two levels (capped at `h6`) so the pack title
 *   is the only `h1` and each section title is its `h2`.
 *
 * This is defence in depth for first-party renderer output, hardened
 * against the bypass classes above; it is still not a general-purpose
 * sanitiser for arbitrary untrusted HTML.
 *
 * Responsive/print behaviour lives in {@link PRINT_REPORT_PACK_CSS}:
 * fluid layout, media capped at container width, preformatted and
 * table scrolling on narrow screens (320/375px included), and an A4
 * `@media print` layout with page margins, a page counter, repeated
 * table headers, rows kept intact, and one section per page start.
 * A rendered 320px/print-emulation browser journey is still a wiring
 * follow-up; the CSS rules alone are not claimed as that proof.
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
    readonly householdLabel: string;
    readonly asOfDate: string;
    readonly generatedAt: string;
    /** Same mandatory disclosures as the pack; never labels without them. */
    readonly disclosures: readonly string[];
    readonly sectionCount: number;
    readonly availableCount: number;
    readonly unavailableCount: number;
    readonly sections: ReadonlyArray<{
        readonly id: string;
        readonly title: string;
        readonly sourceLabel: string;
        readonly dataLabel: PrintReportDataLabel;
        /** `null` when the caller supplied no as-of date — never invented. */
        readonly asOfDate: string | null;
        readonly status: 'available' | 'unavailable';
        readonly unavailableReason: string | null;
        readonly disclosures: readonly string[];
    }>;
}

const MAX_SECTIONS = 24;
const MAX_SECTION_HTML_CHARS = 2_000_000;
const MAX_PACK_HTML_CHARS = 8_000_000;
const SECTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PACK_INPUT_KEYS = [
    'title',
    'householdLabel',
    'generatedAt',
    'asOfDate',
    'sections',
    'disclosures',
] as const;
const PACK_KEYS = [
    'schemaVersion',
    'title',
    'householdLabel',
    'generatedAt',
    'asOfDate',
    'sections',
    'disclosures',
] as const;
const SECTION_INPUT_KEYS = [
    'id',
    'title',
    'sourceLabel',
    'dataLabel',
    'asOfDate',
    'html',
    'unavailableReason',
    'disclosures',
] as const;
const SECTION_KEYS = [...SECTION_INPUT_KEYS, 'status'] as const;

export function createPrintReportPack(input: PrintReportPackInput): PrintReportPack {
    if (!isRecord(input)) {
        throw new RangeError('Print report pack input must be an object.');
    }
    rejectUnknownKeys(input, PACK_INPUT_KEYS, 'Print report pack input');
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

/** Counts, section states and disclosures only — no figure is derived here. */
export function createPrintReportPackManifest(pack: PrintReportPack): PrintReportPackManifest {
    validatePrintReportPack(pack);
    const availableCount = pack.sections.filter((section) => section.status === 'available').length;
    return {
        schemaVersion: pack.schemaVersion,
        title: pack.title,
        householdLabel: pack.householdLabel,
        asOfDate: pack.asOfDate,
        generatedAt: pack.generatedAt,
        disclosures: [...pack.disclosures],
        sectionCount: pack.sections.length,
        availableCount,
        unavailableCount: pack.sections.length - availableCount,
        sections: pack.sections.map((section) => ({
            id: section.id,
            title: section.title,
            sourceLabel: section.sourceLabel,
            dataLabel: section.dataLabel,
            asOfDate: section.asOfDate ?? null,
            status: section.status,
            unavailableReason: section.unavailableReason ?? null,
            disclosures: [...section.disclosures],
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
            const asOf =
                section.asOfDate === undefined
                    ? 'as of: not supplied'
                    : `as of ${escapeHtml(section.asOfDate)}`;
            return (
                `<li><a href="#pack-section-${escapeHtml(section.id)}">${escapeHtml(section.title)}</a>` +
                ` <span class="pack-label pack-label-${escapeHtml(section.dataLabel)}">${escapeHtml(section.dataLabel)}</span>` +
                ` <span class="pack-contents-asof">${asOf}</span> ${state}</li>`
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
<span>Generated <time datetime="${escapeHtml(pack.generatedAt)}">${escapeHtml(formatGeneratedAtIst(pack.generatedAt))} (${escapeHtml(pack.generatedAt)})</time></span>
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
    rejectUnknownKeys(value, PACK_KEYS, 'Print report pack');
    requireText(value['title'], 'Pack title', 200);
    requireText(value['householdLabel'], 'Household label', 200);
    if (
        typeof value['generatedAt'] !== 'string' ||
        !Number.isFinite(Date.parse(value['generatedAt'])) ||
        new Date(value['generatedAt']).toISOString() !== value['generatedAt']
    ) {
        throw new RangeError('generatedAt must be a canonical ISO-8601 UTC timestamp.');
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
            actual.id !== expected.id ||
            actual.title !== expected.title ||
            actual.sourceLabel !== expected.sourceLabel ||
            actual.dataLabel !== expected.dataLabel ||
            actual.asOfDate !== expected.asOfDate ||
            actual.status !== expected.status ||
            actual.html !== expected.html ||
            actual.unavailableReason !== expected.unavailableReason ||
            !Array.isArray(actual.disclosures) ||
            actual.disclosures.length !== expected.disclosures.length ||
            actual.disclosures.some((disclosure, at) => disclosure !== expected.disclosures[at])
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
            ? '<span>As of: not supplied</span>'
            : `<span>As of <time datetime="${escapeHtml(section.asOfDate)}">${escapeHtml(section.asOfDate)}</time></span>`,
    ].join('\n');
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
        rejectUnknownKeys(
            candidate,
            stored ? SECTION_KEYS : SECTION_INPUT_KEYS,
            'Print report pack section',
        );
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
        if (stored && section.disclosures === undefined) {
            throw new RangeError(`Section "${id}" stored disclosures must be an array.`);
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
            html: stored ? section.html : sanitizeSectionHtml(section.html, id, false),
        };
    });
}

/**
 * A stored pack must already be in sanitised form: rendering one must
 * never reintroduce anything `createPrintReportPack` would have
 * stripped. Re-running the creation sanitiser in stored form (no id
 * prefixing or heading demotion, which creation already applied) and
 * requiring an exact match holds stored HTML to precisely the same
 * rules — entity-encoded schemes, slash-separated handlers,
 * `xlink:href`, remote assets and unsafe styles included.
 */
function assertStoredHtmlSafe(html: string, sectionId: string): void {
    let sanitised: string;
    try {
        sanitised = sanitizeSectionHtml(html, sectionId, true);
    } catch {
        throw new RangeError(
            `Section "${sectionId}" stored HTML is not in sanitised pack form; rebuild the pack with createPrintReportPack.`,
        );
    }
    if (sanitised !== html) {
        throw new RangeError(
            `Section "${sectionId}" stored HTML is not in sanitised pack form; rebuild the pack with createPrintReportPack.`,
        );
    }
}

const ALLOWED_TAGS = new Set([
    'a',
    'abbr',
    'address',
    'area',
    'article',
    'aside',
    'b',
    'bdi',
    'bdo',
    'blockquote',
    'br',
    'canvas',
    'caption',
    'cite',
    'code',
    'col',
    'colgroup',
    'data',
    'dd',
    'del',
    'details',
    'dfn',
    'div',
    'dl',
    'dt',
    'em',
    'fieldset',
    'figcaption',
    'figure',
    'footer',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'header',
    'hr',
    'i',
    'ins',
    'kbd',
    'label',
    'legend',
    'li',
    'main',
    'map',
    'mark',
    'meter',
    'nav',
    'ol',
    'output',
    'p',
    'picture',
    'pre',
    'progress',
    'q',
    'rp',
    'rt',
    'ruby',
    's',
    'samp',
    'section',
    'small',
    'span',
    'strong',
    'sub',
    'summary',
    'sup',
    'table',
    'tbody',
    'td',
    'tfoot',
    'th',
    'thead',
    'time',
    'tr',
    'u',
    'ul',
    'var',
    'wbr',
    'img',
    // Inline SVG / MathML presentation (charts, formulae); active SVG
    // elements (animate, set, script, foreignObject, …) are not listed.
    'svg',
    'g',
    'path',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'rect',
    'text',
    'tspan',
    'defs',
    'clippath',
    'lineargradient',
    'radialgradient',
    'stop',
    'pattern',
    'marker',
    'mask',
    'use',
    'image',
    'symbol',
    'math',
    'mi',
    'mo',
    'mn',
    'ms',
    'mtext',
    'mrow',
    'mfrac',
    'msqrt',
    'mroot',
    'msub',
    'msup',
    'msubsup',
    'mtable',
    'mtr',
    'mtd',
]);

/** Elements removed together with their contents. */
const DROP_WITH_CONTENT = new Set([
    'script',
    'style',
    'iframe',
    'object',
    'template',
    'noscript',
    'title',
    'textarea',
    'select',
    'xmp',
    'noembed',
    'noframes',
    'foreignobject',
    'annotation-xml',
    'audio',
    'video',
    'animate',
    'animatetransform',
    'animatemotion',
    'set',
    'mpath',
]);

/** Raw-text/RCDATA elements: the first matching close tag ends them. */
const RAW_TEXT_TAGS = new Set([
    'script',
    'style',
    'title',
    'textarea',
    'xmp',
    'iframe',
    'noembed',
    'noframes',
    'noscript',
]);

const VOID_TAGS = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'frame',
    'hr',
    'img',
    'input',
    'keygen',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
]);

const SVG_TAGS = new Set([
    'svg',
    'g',
    'path',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'rect',
    'text',
    'tspan',
    'defs',
    'clippath',
    'lineargradient',
    'radialgradient',
    'stop',
    'pattern',
    'marker',
    'mask',
    'use',
    'image',
    'symbol',
]);

/** Canonical casing for SVG attributes whose names are case-sensitive. */
const SVG_ATTRIBUTE_CASE: Readonly<Record<string, string>> = {
    viewbox: 'viewBox',
    preserveaspectratio: 'preserveAspectRatio',
    gradientunits: 'gradientUnits',
    gradienttransform: 'gradientTransform',
    patternunits: 'patternUnits',
    patterntransform: 'patternTransform',
    clippathunits: 'clipPathUnits',
    markerwidth: 'markerWidth',
    markerheight: 'markerHeight',
    markerunits: 'markerUnits',
    refx: 'refX',
    refy: 'refY',
    maskunits: 'maskUnits',
    maskcontentunits: 'maskContentUnits',
    textlength: 'textLength',
    lengthadjust: 'lengthAdjust',
    startoffset: 'startOffset',
};

const GLOBAL_ATTRIBUTES = new Set(['class', 'id', 'title', 'lang', 'dir', 'hidden', 'role']);

const TAG_ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = {
    a: new Set(['href']),
    area: new Set(['href', 'alt', 'coords', 'shape']),
    img: new Set(['src', 'alt', 'width', 'height']),
    image: new Set(['href', 'x', 'y', 'width', 'height', 'preserveaspectratio']),
    use: new Set(['href', 'x', 'y', 'width', 'height']),
    td: new Set(['colspan', 'rowspan', 'headers', 'abbr']),
    th: new Set(['colspan', 'rowspan', 'headers', 'abbr', 'scope']),
    col: new Set(['span']),
    colgroup: new Set(['span']),
    ol: new Set(['start', 'reversed', 'type']),
    li: new Set(['value']),
    time: new Set(['datetime']),
    data: new Set(['value']),
    del: new Set(['datetime']),
    ins: new Set(['datetime']),
    details: new Set(['open']),
    meter: new Set(['value', 'min', 'max', 'low', 'high', 'optimum']),
    progress: new Set(['value', 'max']),
    label: new Set(['for']),
    output: new Set(['for']),
    map: new Set(['name']),
    canvas: new Set(['width', 'height']),
    math: new Set(['display']),
};

/** Inert SVG presentation attributes allowed on any SVG element. */
const SVG_ATTRIBUTES = new Set([
    'viewbox',
    'preserveaspectratio',
    'x',
    'y',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'd',
    'points',
    'width',
    'height',
    'transform',
    'fill',
    'fill-opacity',
    'fill-rule',
    'stroke',
    'stroke-width',
    'stroke-opacity',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'clip-rule',
    'clip-path',
    'opacity',
    'color',
    'font-size',
    'font-family',
    'font-weight',
    'text-anchor',
    'dominant-baseline',
    'offset',
    'stop-color',
    'stop-opacity',
    'gradientunits',
    'gradienttransform',
    'spreadmethod',
    'patternunits',
    'patterntransform',
    'clippathunits',
    'markerwidth',
    'markerheight',
    'markerunits',
    'refx',
    'refy',
    'orient',
    'maskunits',
    'maskcontentunits',
    'dx',
    'dy',
    'rotate',
    'textlength',
    'lengthadjust',
    'startoffset',
    'visibility',
    'display',
]);

/** Attributes whose value is a space-separated list of in-section ids. */
const ID_LIST_ATTRIBUTES = new Set([
    'for',
    'headers',
    'aria-labelledby',
    'aria-describedby',
    'aria-controls',
    'aria-owns',
    'aria-flowto',
    'aria-activedescendant',
    'aria-details',
    'aria-errormessage',
]);

/** Inert inline-style properties; everything else is dropped. */
const SAFE_STYLE_PROPERTIES = new Set([
    'color',
    'background-color',
    'font-size',
    'font-weight',
    'font-style',
    'font-family',
    'line-height',
    'text-align',
    'text-decoration',
    'text-transform',
    'vertical-align',
    'white-space',
    'word-break',
    'overflow-wrap',
    'max-width',
    'max-height',
    'padding',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'border',
    'border-top',
    'border-right',
    'border-bottom',
    'border-left',
    'border-width',
    'border-style',
    'border-color',
    'border-radius',
    'border-collapse',
    'border-spacing',
    'list-style-type',
    'opacity',
    'fill',
    'stroke',
    'stroke-width',
]);

interface ParsedAttribute {
    readonly name: string;
    readonly value: string;
}

/**
 * Allowlist sanitiser described in the module header. Deterministic and
 * a fixed point for its own output when `stored` is set (no id
 * prefixing or heading demotion), which is what stored-pack validation
 * relies on.
 */
function sanitizeSectionHtml(html: string, sectionId: string, stored: boolean): string {
    const fragment = extractBody(html.split('\u0000').join(''));
    let out = '';
    let index = 0;
    while (index < fragment.length) {
        const tagStart = fragment.indexOf('<', index);
        if (tagStart === -1) {
            out += fragment.slice(index);
            break;
        }
        out += fragment.slice(index, tagStart);
        const rest = fragment.slice(tagStart);
        if (rest.startsWith('<!--')) {
            const end = fragment.indexOf('-->', tagStart + 4);
            index = end === -1 ? fragment.length : end + 3;
            continue;
        }
        if (rest.startsWith('<!') || rest.startsWith('<?')) {
            const end = fragment.indexOf('>', tagStart + 2);
            index = end === -1 ? fragment.length : end + 1;
            continue;
        }
        const closing = /^<\/\s*([a-zA-Z][^\s/>]*)\s*>/.exec(rest);
        if (closing?.[1] !== undefined) {
            const name = demoteHeading(closing[1].toLowerCase(), stored);
            if (ALLOWED_TAGS.has(closing[1].toLowerCase()) && !VOID_TAGS.has(name)) {
                out += `</${name}>`;
            }
            index = tagStart + closing[0].length;
            continue;
        }
        const opening = /^<([a-zA-Z][^\s/>]*)/.exec(rest);
        if (opening?.[1] === undefined) {
            // A "<" that opens no tag is literal text.
            out += '&lt;';
            index = tagStart + 1;
            continue;
        }
        const rawName = opening[1].toLowerCase();
        const parsed = parseTagTail(fragment, tagStart + opening[0].length);
        if (parsed === null) {
            // Unterminated tag at end of input: drop it.
            break;
        }
        index = parsed.nextIndex;
        if (rawName === 'plaintext') {
            out += escapeHtml(fragment.slice(index));
            break;
        }
        if (DROP_WITH_CONTENT.has(rawName)) {
            if (!parsed.selfClosing && !VOID_TAGS.has(rawName)) {
                index = skipElementContent(fragment, index, rawName);
            }
            continue;
        }
        if (!ALLOWED_TAGS.has(rawName)) {
            // Unknown/active element (form, button, input, link, meta,
            // base, frame, embed, source, custom elements, …): drop the
            // tag, keep any (separately sanitised) children.
            continue;
        }
        const name = demoteHeading(rawName, stored);
        const attributes = renderAttributes(rawName, parsed.attributes, sectionId, stored);
        if (VOID_TAGS.has(rawName)) {
            out += `<${name}${attributes}>`;
        } else if (parsed.selfClosing) {
            out += `<${name}${attributes}></${name}>`;
        } else {
            out += `<${name}${attributes}>`;
        }
    }
    if (out.trim() === '') {
        throw new RangeError(
            `Section "${sectionId}" HTML is empty after removing scripts and document scaffolding.`,
        );
    }
    return out.trim();
}

function demoteHeading(name: string, stored: boolean): string {
    if (stored) {
        return name;
    }
    const heading = /^h([1-6])$/.exec(name);
    return heading?.[1] === undefined ? name : `h${String(Math.min(6, Number(heading[1]) + 2))}`;
}

/**
 * Parses attributes up to the closing `>` of a tag, honouring quoted
 * values and `/` as an attribute separator (`<svg/onload=…>`). Returns
 * null for an unterminated tag.
 */
function parseTagTail(
    html: string,
    start: number,
): { attributes: ParsedAttribute[]; selfClosing: boolean; nextIndex: number } | null {
    const attributes: ParsedAttribute[] = [];
    const seen = new Set<string>();
    let index = start;
    while (index < html.length) {
        while (index < html.length && /[\s/]/.test(html[index] ?? '')) {
            if (html[index] === '/' && html[index + 1] === '>') {
                return { attributes, selfClosing: true, nextIndex: index + 2 };
            }
            index += 1;
        }
        if (index >= html.length) {
            return null;
        }
        if (html[index] === '>') {
            return { attributes, selfClosing: false, nextIndex: index + 1 };
        }
        const nameStart = index;
        while (index < html.length && !/[\s=/>]/.test(html[index] ?? '')) {
            index += 1;
        }
        const name = html.slice(nameStart, index).toLowerCase();
        if (name === '') {
            index += 1;
            continue;
        }
        while (index < html.length && /\s/.test(html[index] ?? '')) {
            index += 1;
        }
        let value = '';
        if (html[index] === '=') {
            index += 1;
            while (index < html.length && /\s/.test(html[index] ?? '')) {
                index += 1;
            }
            const quote = html[index];
            if (quote === '"' || quote === "'") {
                const end = html.indexOf(quote, index + 1);
                if (end === -1) {
                    return null;
                }
                value = html.slice(index + 1, end);
                index = end + 1;
            } else {
                const valueStart = index;
                while (index < html.length && !/[\s>]/.test(html[index] ?? '')) {
                    index += 1;
                }
                value = html.slice(valueStart, index);
            }
        }
        // Browsers honour the first occurrence of a duplicated
        // attribute; later duplicates must not resurrect a value the
        // first occurrence had stripped, or vice versa.
        if (!seen.has(name)) {
            seen.add(name);
            attributes.push({ name, value: decodeEntities(value) });
        }
    }
    return null;
}

/** Skips to just past the matching close tag of a dropped element. */
function skipElementContent(html: string, start: number, name: string): number {
    const pattern = new RegExp(`</?${name}(?=[\\s/>])[^>]*>`, 'gi');
    pattern.lastIndex = start;
    let depth = 1;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html)) !== null) {
        if (match[0].startsWith('</')) {
            depth -= 1;
            if (depth === 0 || RAW_TEXT_TAGS.has(name)) {
                return pattern.lastIndex;
            }
        } else if (!RAW_TEXT_TAGS.has(name) && !match[0].endsWith('/>')) {
            depth += 1;
        }
    }
    return html.length;
}

function renderAttributes(
    tag: string,
    attributes: readonly ParsedAttribute[],
    sectionId: string,
    stored: boolean,
): string {
    let out = '';
    for (const attribute of attributes) {
        const rendered = renderAttribute(tag, attribute, sectionId, stored);
        if (rendered !== null) {
            out += rendered;
        }
    }
    return out;
}

function renderAttribute(
    tag: string,
    attribute: ParsedAttribute,
    sectionId: string,
    stored: boolean,
): string | null {
    const { name, value } = attribute;
    if (name.startsWith('on') || name === 'xmlns' || name.startsWith('xmlns:')) {
        return null;
    }
    const prefixId = (id: string): string => (stored ? id : `pack-${sectionId}-${id}`);
    if (name === 'style') {
        const style = sanitizeStyle(value);
        return style === '' ? null : ` style="${escapeAttribute(style)}"`;
    }
    if (name === 'id' || (tag === 'map' && name === 'name')) {
        return value.trim() === '' ? null : ` ${name}="${escapeAttribute(prefixId(value))}"`;
    }
    if (ID_LIST_ATTRIBUTES.has(name)) {
        const ids = value
            .split(/\s+/)
            .filter((id) => id !== '')
            .map((id) => prefixId(id))
            .join(' ');
        return ids === '' ? null : ` ${name}="${escapeAttribute(ids)}"`;
    }
    if (name === 'href' && (tag === 'a' || tag === 'area' || tag === 'use')) {
        const target = normalizeUrl(value);
        return target.startsWith('#') && target.length > 1
            ? ` href="${escapeAttribute(stored ? target : `#pack-${sectionId}-${target.slice(1)}`)}"`
            : null;
    }
    if ((name === 'src' && tag === 'img') || (name === 'href' && tag === 'image')) {
        const target = normalizeUrl(value);
        return isDataRasterImage(target) ? ` ${name}="${escapeAttribute(target)}"` : null;
    }
    if (name === 'usemap') {
        const target = normalizeUrl(value);
        return target.startsWith('#') && target.length > 1
            ? ` usemap="${escapeAttribute(stored ? target : `#pack-${sectionId}-${target.slice(1)}`)}"`
            : null;
    }
    const allowed =
        GLOBAL_ATTRIBUTES.has(name) ||
        name.startsWith('aria-') ||
        name.startsWith('data-') ||
        (TAG_ATTRIBUTES[tag]?.has(name) ?? false) ||
        (SVG_TAGS.has(tag) && SVG_ATTRIBUTES.has(name));
    if (!allowed) {
        return null;
    }
    // Paint/clip references may only point at in-section fragments.
    if (/url\s*\(/i.test(value)) {
        const paint = /^url\(\s*#([^\s)]+)\s*\)$/i.exec(value.trim());
        if (paint?.[1] === undefined || !SVG_TAGS.has(tag)) {
            return null;
        }
        const target = stored ? paint[1] : `pack-${sectionId}-${paint[1]}`;
        return ` ${svgAttributeName(name)}="${escapeAttribute(`url(#${target})`)}"`;
    }
    return ` ${svgAttributeName(name)}="${escapeAttribute(value)}"`;
}

function svgAttributeName(name: string): string {
    return SVG_ATTRIBUTE_CASE[name] ?? name;
}

/**
 * URL normalisation matching browser parsing: entities are already
 * decoded, tab/CR/LF are removed anywhere in the URL, and leading
 * C0 controls/spaces are stripped — so `jav&#x09;ascript:` and
 * `&#14;javascript:` are recognised for what they are.
 */
function normalizeUrl(value: string): string {
    return value
        .replace(/[\t\r\n]/g, '')
        .replace(/^[\p{Cc}\s]+/u, '')
        .trim();
}

function isDataRasterImage(target: string): boolean {
    return /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(target);
}

function sanitizeStyle(value: string): string {
    const declarations: string[] = [];
    for (const part of value.split(';')) {
        const colon = part.indexOf(':');
        if (colon === -1) {
            continue;
        }
        const property = part.slice(0, colon).trim().toLowerCase();
        const raw = part.slice(colon + 1).trim();
        if (!SAFE_STYLE_PROPERTIES.has(property) || raw === '') {
            continue;
        }
        // No escapes, comments, functions or markup in a surviving
        // value: that excludes url(…), expression(…), var(…) chains to
        // dropped properties, and CSS-escape obfuscation of any of them.
        if (
            /[\\<>{}/*]/.test(raw) ||
            /url\s*\(|expression\s*\(|javascript:|vbscript:|data:/i.test(raw)
        ) {
            continue;
        }
        if (/!\s*important/i.test(raw)) {
            continue;
        }
        declarations.push(`${property}: ${raw.replace(/\s+/g, ' ')}`);
    }
    return declarations.join('; ');
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    Tab: '\t',
    NewLine: '\n',
    colon: ':',
    sol: '/',
    bsol: '\\',
    semi: ';',
    equals: '=',
    quest: '?',
    num: '#',
    dollar: '$',
    percnt: '%',
    plus: '+',
    comma: ',',
    period: '.',
    hyphen: '-',
    lowbar: '_',
    verbar: '|',
    excl: '!',
    ast: '*',
    commat: '@',
    lsqb: '[',
    rsqb: ']',
    lcub: '{',
    rcub: '}',
    grave: '`',
    Hat: '^',
    tilde: '~',
    nbsp: '\u00a0',
    copy: '©',
    reg: '®',
    trade: '™',
    hellip: '…',
    mdash: '—',
    ndash: '–',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    laquo: '«',
    raquo: '»',
    times: '×',
    divide: '÷',
    minus: '−',
    plusmn: '±',
    deg: '°',
    micro: 'µ',
    para: '¶',
    sect: '§',
    middot: '·',
    bull: '•',
    dagger: '†',
    permil: '‰',
    euro: '€',
    pound: '£',
    yen: '¥',
    cent: '¢',
    curren: '¤',
    brvbar: '¦',
    uml: '¨',
    ordf: 'ª',
    ordm: 'º',
    iexcl: '¡',
    iquest: '¿',
    lpar: '(',
    rpar: ')',
};

/**
 * Decodes numeric (decimal/hex, semicolon optional as in HTML parsing)
 * and the named entities that can appear in, or obfuscate, a URL or
 * attribute value. Unknown named entities are left literal and are
 * re-escaped on output, so they render as the text they were.
 */
function decodeEntities(value: string): string {
    return value
        .replace(/&#x([0-9a-fA-F]+);?/g, (_match, hex: string) =>
            codePoint(Number.parseInt(hex, 16)),
        )
        .replace(/&#(\d+);?/g, (_match, decimal: string) => codePoint(Number.parseInt(decimal, 10)))
        .replace(
            /&([a-zA-Z][a-zA-Z0-9]+);/g,
            (match, name: string) => NAMED_ENTITIES[name] ?? match,
        );
}

function codePoint(value: number): string {
    return Number.isFinite(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : '\ufffd';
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

function rejectUnknownKeys(
    value: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} has unknown field "${key}".`);
        }
    }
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

function formatGeneratedAtIst(isoTimestamp: string): string {
    try {
        const formatted = new Intl.DateTimeFormat('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
        }).format(new Date(isoTimestamp));
        return `${formatted} IST`;
    } catch {
        return isoTimestamp;
    }
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Escapes a caller title for a CSS string inside a `<style>` element.
 * `<`/`>`/`&` are CSS-escaped as well as quote/backslash/newline:
 * CSS string context does not stop HTML parsing from ending the style
 * element at a literal `</style>`, so a title containing one must
 * never reach the document unescaped.
 */
function escapeCssString(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/</g, '\\3C ')
        .replace(/>/g, '\\3E ')
        .replace(/&/g, '\\26 ')
        .replace(/\p{Cc}/gu, ' ');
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
.pack-contents-asof { color: #52645d; font-size: 0.85rem; }
.pack-label { display: inline-block; padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.75rem; font-weight: 700; border: 1px solid #b9c9bc; background: #eef4ee; color: #2f4a38; }
.pack-label-demo, .pack-label-fixture, .pack-label-synthetic { background: #fdf3e3; border-color: #d9bd8a; color: #6b4e16; }
.pack-label-estimated, .pack-label-mixed { background: #eef1fb; border-color: #b3bfe0; color: #33406b; }
.pack-state { font-size: 0.8rem; font-weight: 700; }
.pack-state-unavailable { color: #995426; }
.pack-section-body { min-width: 0; overflow-wrap: anywhere; }
.pack-section-body img, .pack-section-body svg, .pack-section-body video, .pack-section-body canvas, .pack-section-body picture { max-width: 100%; height: auto; }
.pack-section-body pre { overflow-x: auto; max-width: 100%; }
.pack-section-body code { overflow-wrap: anywhere; }
.pack-section-body .table-wrap { overflow-x: auto; max-width: 100%; }
.pack-section-body table { border-collapse: collapse; width: 100%; max-width: 100%; font-variant-numeric: tabular-nums; }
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
  .pack-section-body pre { overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; }
  .pack-section-body table { min-width: 0; font-size: 9pt; }
  .pack-section-body thead { display: table-header-group; }
  .pack-section-body tr { break-inside: avoid; }
  .pack a { color: inherit; text-decoration: none; }
  .no-print { display: none !important; }
}
`.trim();
