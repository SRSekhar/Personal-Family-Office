/**
 * Fundamental-screen explainability server boundary (WP30-13).
 *
 * `POST /api/v1/research/screen-explainability` evaluates an
 * explicit caller-supplied list of instruments against a
 * caller-owned, versioned criteria set via `@pfo/research`
 * `explainScreenForInstruments`. Caller-supplied data only: no
 * universe, threshold, price or fundamental figure is fetched,
 * defaulted or invented here, missing inputs stay missing in the
 * report, and unsupported criteria (promoter pledge, governance —
 * no field in the existing model) are refused by the package.
 *
 * Advisory/descriptive only: the report explains pass/fail/missing
 * per criterion; it is not a recommendation, rating or order, and
 * nothing is persisted.
 */

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Body must be exactly `{ criteriaSet, instruments }`; deeper
 * validation (criteria version, thresholds, timestamps, unknown
 * fields, duplicates, non-finite figures) is the package's, and
 * its refusal message is surfaced unchanged by the route.
 */
export async function explainResearchScreen(body) {
    if (!isPlainObject(body)) fail('Research screen explainability body must be a JSON object.');
    const keys = Object.keys(body).sort().join(',');
    if (keys !== 'criteriaSet,instruments') {
        fail(
            'Research screen explainability body must contain exactly these keys: criteriaSet,instruments.',
        );
    }
    if (!isPlainObject(body.criteriaSet)) fail('criteriaSet must be a JSON object.');
    if (!Array.isArray(body.instruments)) fail('instruments must be an array.');
    const research = await import('../../packages/research/dist/index.js');
    return {
        screenReports: research.explainScreenForInstruments(body.criteriaSet, body.instruments),
        advisoryOnly: true,
    };
}
