/**
 * Print/report pack server boundary (WP30-16A).
 *
 * `POST /api/v1/reports/print-pack` composes caller-supplied,
 * already-rendered first-party report sections into the WP30-16
 * print pack via `@pfo/reports` (`createPrintReportPack` /
 * `renderPrintReportPackHtml` / `createPrintReportPackManifest`).
 *
 * Honesty rules, enforced by the package and preserved here:
 *
 * - No figure is computed, defaulted or invented. Section HTML is
 *   carried through the package sanitiser (script-free, no remote
 *   assets, ids namespaced, headings demoted); titles, source
 *   labels, data labels, as-of dates and disclosures are echoed.
 * - Every section must state a data label (`verified`, `imported`,
 *   `estimated`, `demo`, `fixture`, `synthetic`, `mixed`); there is
 *   no default, so demo/estimated figures cannot print looking
 *   verified. The label is caller-asserted provenance: the wiring
 *   UI must derive it from source provenance, never offer it as a
 *   free choice (see
 *   `docs/product/print-report-pack-wp30-16-follow-up.md`).
 * - A section that could not be produced is `html: null` plus a
 *   required `unavailableReason`; it stays in the contents and the
 *   manifest as unavailable — never omitted, never zero-filled.
 * - Pack disclosures are mandatory; a pack without them is refused.
 * - `generatedAt` is stamped by this server, never accepted from
 *   the caller, so a pack cannot be back-dated through the API.
 * - Nothing is persisted and no external call is made; the pack is
 *   returned to the local caller only.
 */

// Section HTML is capped by the package (2M chars per section, 8M
// per pack); the JSON body limit leaves room for JSON escaping and
// the manifest fields while staying well under the workspace cap.
export const PRINT_REPORT_PACK_BODY_LIMIT_BYTES = 10 * 1024 * 1024;

const BODY_KEYS = ['asOfDate', 'disclosures', 'householdLabel', 'sections', 'title'];

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Body must be exactly
 * `{ title, householdLabel, asOfDate, sections, disclosures }`;
 * deeper validation (section ids/labels/dates, duplicate ids,
 * unavailable reasons, disclosure presence, HTML limits, unknown
 * section fields) is the package's, and its refusal message is
 * surfaced unchanged by the route. `now` is injectable for tests;
 * production callers get the server clock.
 */
export async function composePrintReportPack(body, now = () => new Date()) {
    if (!isPlainObject(body)) fail('Print report pack body must be a JSON object.');
    const keys = Object.keys(body).sort().join(',');
    if (keys !== BODY_KEYS.join(',')) {
        fail(
            `Print report pack body must contain exactly these keys: ${BODY_KEYS.join(',')}. ` +
                'generatedAt is stamped by the server and must not be supplied.',
        );
    }
    if (!Array.isArray(body.sections)) fail('sections must be an array.');
    if (!Array.isArray(body.disclosures)) fail('disclosures must be an array.');
    const reports = await import('../../packages/reports/dist/index.js');
    const pack = reports.createPrintReportPack({
        title: body.title,
        householdLabel: body.householdLabel,
        generatedAt: now(),
        asOfDate: body.asOfDate,
        sections: body.sections,
        disclosures: body.disclosures,
    });
    return {
        manifest: reports.createPrintReportPackManifest(pack),
        html: reports.renderPrintReportPackHtml(pack),
        persisted: false,
    };
}
