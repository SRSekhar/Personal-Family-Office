/**
 * Protection coverage-gap → print pack (Phase 3 N5, D-N5 A:
 * generate-on-demand, nothing persisted).
 *
 * Builds the exact `POST /api/v1/reports/print-pack` body for a pack
 * whose protection section is the coverage-gap result rendered by
 * the workspace's first-party renderer, and posts it to the existing
 * WP30-16A route. No figure is computed here: the result object is
 * the canonical calculator's output (via `coverage-gap.js`), the
 * section HTML is the workspace renderer's output passed in by the
 * caller, and the pack composition/sanitising is the server-side
 * `@pfo/reports` pack builder. Nothing is persisted by this module
 * or by the route (`persisted: false` is required in the response),
 * and no external transmission is added — the owner prints or
 * shares the generated pack by hand.
 *
 * Honesty rules:
 *
 * - The section data label is derived from input provenance, never
 *   a free choice. The derivation mirrors
 *   `deriveProtectionPrintDataLabel` in
 *   `packages/reports/src/ProtectionCoveragePrintSection.ts` and a
 *   cross-check test pins the two equal on the same inputs, so the
 *   dashboard cannot label owner-entered needs as verified or
 *   demo/fixture data as confident.
 * - A cannot-compute gap still prints as cannot-compute naming the
 *   missing inputs (the renderer already does this); it is never
 *   zero-filled and never silently dropped from the pack.
 * - Report sections other than protection are not wired into this
 *   print action yet. They are included as an explicit unavailable
 *   section with that reason — shown in the preview and the pack,
 *   never omitted — until the WP30-16 dashboard builder wiring
 *   lands in the shell lane.
 * - The household label is owner-entered for the cover; there is
 *   no invented default. The pack as-of date is supplied by the
 *   caller (the workspace passes today in IST, shown in the UI);
 *   the protection section itself carries no as-of unless the
 *   source records one, and prints that absence explicitly.
 */

export const PROTECTION_PRINT_ENDPOINT = '/api/v1/reports/print-pack';
export const PROTECTION_PRINT_SECTION_ID = 'protection-coverage-gap';

export const PROTECTION_PRINT_DISCLOSURES = [
    'Arithmetic only: the protection section shows the owner-entered needs lines, recorded cover and their difference under the stated formula. It is not insurance advice, contains no income-multiple or human-life-value view, and gives no verdict on whether cover is adequate.',
    'Missing inputs print as cannot-compute naming the missing line or record; missing is never shown as zero. An explicit owner-entered zero is shown as entered.',
    'Generated on demand for local printing or sharing by hand; nothing was persisted and nothing was transmitted.',
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Derive the print data label from result provenance. Mirrors the
 * reports-package derivation; see the module header. Needs lines
 * are owner-entered (`manual`), so the label is never `verified`.
 */
export function deriveProtectionPrintDataLabel(result) {
    // A malformed result must fail with a named error naming the
    // broken field, never a bare TypeError from dereferencing a
    // missing array/entry. Mirrors the reports-package guard.
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
        throw new Error(
            'deriveProtectionPrintDataLabel: result must be a coverage-gap analysis result object.',
        );
    }
    const origins = [];
    for (const field of ['needsLines', 'policies', 'earmarkedAssets']) {
        const entries = result[field];
        if (!Array.isArray(entries)) {
            throw new Error(`deriveProtectionPrintDataLabel: result.${field} must be an array.`);
        }
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                throw new Error(
                    `deriveProtectionPrintDataLabel: result.${field} entries must be objects.`,
                );
            }
            if (entry.origin !== null && typeof entry.origin !== 'string') {
                throw new Error(
                    `deriveProtectionPrintDataLabel: result.${field} entry origin must be a string or null.`,
                );
            }
            origins.push(entry.origin);
        }
    }
    const has = (origin) => origins.includes(origin);
    if (has('demo') && has('fixture')) return 'mixed';
    if (has('demo')) return 'demo';
    if (has('fixture')) return 'fixture';
    if (has('estimated')) return 'estimated';
    if (origins.includes(null)) return 'mixed';
    if (origins.every((origin) => origin === 'manual')) return 'estimated';
    return 'mixed';
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`${label} must be entered before generating the print pack.`);
    }
    return value.trim();
}

function requireDate(value, label) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        throw new Error(`${label} must be a YYYY-MM-DD date.`);
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new Error(`${label} must be a real calendar date.`);
    }
    return value;
}

/** Today as a YYYY-MM-DD calendar date in IST (the household timezone). */
export function todayIstDate(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);
}

/**
 * Build the exact print-pack request body. `result` is the canonical
 * analyzer result and `sectionHtml` its first-party rendered form;
 * both come from the workspace so this module recomputes and
 * re-renders nothing. Unknown option fields are refused, so a
 * free-choice `dataLabel` cannot be smuggled in.
 */
export function buildProtectionPrintPackRequest(options = {}) {
    const allowed = [
        'result',
        'sectionHtml',
        'householdLabel',
        'asOfDate',
        'sectionAsOfDate',
        'title',
    ];
    for (const key of Object.keys(options)) {
        if (!allowed.includes(key)) {
            throw new Error(
                `Protection print pack request has unknown field "${key}". ` +
                    'The data label is derived from provenance and cannot be supplied.',
            );
        }
    }
    const { result, sectionHtml } = options;
    if (
        !result ||
        typeof result !== 'object' ||
        result.advisoryOnly !== true ||
        typeof result.disclaimer !== 'string'
    ) {
        throw new Error('A coverage-gap analysis result is required before printing.');
    }
    if (typeof sectionHtml !== 'string' || sectionHtml.trim() === '') {
        throw new Error('The rendered coverage-gap section is required before printing.');
    }
    const householdLabel = requireText(options.householdLabel, 'Household label');
    const asOfDate = requireDate(options.asOfDate, 'Pack as-of date');
    const sectionAsOfDate =
        options.sectionAsOfDate === undefined
            ? undefined
            : requireDate(options.sectionAsOfDate, 'Section as-of date');
    const title =
        options.title === undefined
            ? 'Protection coverage gap — print pack'
            : requireText(options.title, 'Pack title');
    const asOfLine =
        sectionAsOfDate === undefined
            ? '<p>As-of: not recorded for this section.</p>'
            : `<p>As of <time datetime="${sectionAsOfDate}">${sectionAsOfDate}</time>.</p>`;
    return {
        title,
        householdLabel,
        asOfDate,
        sections: [
            {
                id: PROTECTION_PRINT_SECTION_ID,
                title: 'Protection — coverage gap (arithmetic only)',
                sourceLabel:
                    'Coverage-gap analyzer (WP30-12) over owner-entered needs and recorded policies',
                dataLabel: deriveProtectionPrintDataLabel(result),
                ...(sectionAsOfDate === undefined ? {} : { asOfDate: sectionAsOfDate }),
                html: `${asOfLine}\n${sectionHtml}`,
                disclosures: [result.disclaimer, ...PROTECTION_PRINT_DISCLOSURES],
            },
            {
                id: 'other-report-sections',
                title: 'Other report sections',
                sourceLabel: 'WP30-16 dashboard print-pack builder (not yet wired)',
                dataLabel: 'mixed',
                html: null,
                unavailableReason:
                    'Other report sections are not wired into this protection print action yet; ' +
                    'they are listed here so the gap is visible rather than omitted. ' +
                    'No figure is shown in their place.',
            },
        ],
        disclosures: [...PROTECTION_PRINT_DISCLOSURES],
    };
}

/**
 * Post the request to the existing generate-on-demand route and
 * validate the response shape before the caller previews or prints
 * it: the returned `html` is the literal pack document (preview and
 * print use the same string), and `persisted` must be `false`.
 */
export async function generateProtectionPrintPack(request, fetchImpl = fetch) {
    const response = await fetchImpl(PROTECTION_PRINT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(request),
    });
    let body;
    try {
        body = await response.json();
    } catch {
        throw new Error(
            'The print-pack service returned an unreadable response; nothing was persisted.',
        );
    }
    if (!response.ok) {
        throw new Error(
            typeof body?.error === 'string'
                ? body.error
                : `Print pack generation failed (${response.status}); nothing was persisted.`,
        );
    }
    if (
        body?.persisted !== false ||
        typeof body?.html !== 'string' ||
        body.html.trim() === '' ||
        !body?.manifest ||
        typeof body.manifest !== 'object'
    ) {
        throw new Error(
            'The print-pack service returned an unexpected response shape; ' +
                'the pack was not previewed or printed.',
        );
    }
    return body;
}
