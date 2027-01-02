/**
 * Scenario compare server boundary (WP30-14, next-wave spec §6.1).
 *
 * `POST /api/v1/scenarios/compare` evaluates caller-defined scenarios
 * side by side via `@pfo/calculators` `compareScenarioLabScenarios`
 * (itself an orchestration layer over the canonical
 * `simulateFireLifecycle` / `compareDebtVsInvesting` engines). This
 * boundary computes no figure itself and adds no default: the base
 * assumptions are fully caller-supplied, a missing field is refused
 * naming the field (never zero-filled), an explicit zero is honoured
 * and echoed as zero, and no return/inflation value is prefilled
 * anywhere in the contract.
 *
 * Contract:
 *
 * - Body is exactly `{ base, referenceScenarioId, scenarios }`;
 *   unknown fields at every level (body, base, base event, scenario,
 *   change) are refused, so a misspelled assumption cannot silently
 *   drop out. The base key list is coupled to the package
 *   (`BASE_KEYS` in `ScenarioLab.ts`): if `FireSimulationInput` gains
 *   a field, requests carrying it are refused until the package lists
 *   it — fail-closed, stated here for API consumers.
 * - Caps on every caller-supplied array, enforced by the package:
 *   scenarios ≤ 12, changes ≤ 20 per scenario, base events ≤ 1200,
 *   generated events ≤ 1200 per scenario. Integer paise only;
 *   sub-paise / non-safe-integer amounts are refused, never rounded.
 * - Response is the package result (columns in caller order,
 *   effective inputs echoed, disclosures + disclaimer, null deltas
 *   with warning text where financial independence was not reached)
 *   plus `advisoryOnly: true` and `persisted: false`. There are no
 *   rank/recommended/verdict keys at any level, scenario labels are
 *   the caller's words echoed verbatim, and nothing is persisted.
 * - All-or-nothing: one refused scenario refuses the whole request;
 *   no partial columns are returned.
 */

// The largest legitimate body is bounded by the package caps (1200
// base events, 12 scenarios × 20 changes); 1 MiB leaves room for
// event labels/ids while staying far under the workspace cap, in line
// with the other analyze endpoints' dedicated limits.
export const SCENARIO_COMPARE_BODY_LIMIT_BYTES = 1024 * 1024;

const BODY_KEYS = ['base', 'referenceScenarioId', 'scenarios'];

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate the exact body shape, then delegate to the canonical
 * package. Deeper validation (base completeness, change kinds,
 * duplicate singletons, loan/lifecycle mixing, beyond-horizon
 * windows, event-id collisions, caps, safe-integer overflow) is the
 * package's, and its refusal message is surfaced unchanged by the
 * route. `loadCalculators` is injectable for tests; production
 * callers get the built `@pfo/calculators` dist.
 */
export async function compareScenarios(
    body,
    loadCalculators = () => import('../../packages/calculators/dist/index.js'),
) {
    if (!isPlainObject(body)) fail('Scenario compare body must be a JSON object.');
    const keys = Object.keys(body).sort().join(',');
    if (keys !== BODY_KEYS.join(',')) {
        fail(`Scenario compare body must contain exactly these keys: ${BODY_KEYS.join(',')}.`);
    }
    if (!isPlainObject(body.base)) fail('base must be a JSON object.');
    if (typeof body.referenceScenarioId !== 'string') {
        fail('referenceScenarioId must be a string.');
    }
    if (!Array.isArray(body.scenarios)) fail('scenarios must be an array.');
    let calculators;
    try {
        calculators = await loadCalculators();
    } catch {
        // A missing/stale dist is a server build fault, not a caller
        // error: answer 500 without leaking module paths or the
        // loader's message to the API caller.
        fail(
            'Scenario compare is unavailable: the calculators package build could not be ' +
                'loaded. Rebuild the workspace packages and retry; nothing was persisted.',
            500,
        );
    }
    const result = calculators.compareScenarioLabScenarios({
        base: body.base,
        referenceScenarioId: body.referenceScenarioId,
        scenarios: body.scenarios,
    });
    return { ...result, advisoryOnly: true, persisted: false };
}
