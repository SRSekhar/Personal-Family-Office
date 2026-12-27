/**
 * Operator integration status (Mission 8, Agent F).
 *
 * One read-only endpoint for the operator to see which external
 * integrations are configured, healthy, or absent — accounts,
 * market data, and AI — without any of them being activated by
 * reading it. Every integration defaults to `not-configured`:
 * nothing here claims a live connection, and the endpoint itself
 * never calls a provider, a broker, or a model host. A live
 * status only appears when the caller injects a status built from
 * a real check (see `packages/accounts/src/diagnostics.ts`,
 * `packages/market-data/src/diagnostics.ts` and
 * `packages/ai/src/operations.ts`).
 *
 * The endpoint is loopback-only and, when the operator-token gate
 * is enabled, sits behind it like every other data route (Wave H
 * auth audit): which providers are configured is operator detail,
 * not probe material. It never includes credentials, keys, tokens
 * or licence documents.
 */

export const INTEGRATIONS_STATUS_PATH = '/api/v1/integrations/status';

export const INTEGRATION_STATUSES = [
    'healthy',
    'degraded',
    'unavailable',
    'not-configured',
    'not-supported',
];

/**
 * One integration's operator status: a status word plus a
 * plain-language detail. `detail` must never contain credential
 * material. Extra fields (for example a provider count) are
 * carried through untouched when supplied as `extras`.
 */
export function normalizeIntegrationSection(section, name, defaultDetail) {
    if (section === undefined || section === null) {
        return { status: 'not-configured', detail: defaultDetail };
    }
    if (typeof section !== 'object' || Array.isArray(section)) {
        throw new RangeError(`Integration status for '${name}' must be an object.`);
    }
    if (!INTEGRATION_STATUSES.includes(section.status)) {
        throw new RangeError(
            `Integration status for '${name}' must be one of ${INTEGRATION_STATUSES.join(', ')}.`,
        );
    }
    if (typeof section.detail !== 'string' || section.detail.trim() === '') {
        throw new RangeError(`Integration status for '${name}' must carry a non-empty detail string.`);
    }
    const normalized = { status: section.status, detail: section.detail };
    if (section.extras !== undefined) {
        if (typeof section.extras !== 'object' || section.extras === null || Array.isArray(section.extras)) {
            throw new RangeError(`Integration status extras for '${name}' must be an object.`);
        }
        normalized.extras = section.extras;
    }
    return normalized;
}

/**
 * Build the integrations status object. Every integration not
 * supplied defaults to `not-configured` with a plain-language
 * reason — the safe default is "nothing is connected", never a
 * claim of health.
 */
export function buildIntegrationsStatus(sections = {}) {
    if (typeof sections !== 'object' || sections === null || Array.isArray(sections)) {
        throw new RangeError('Integration status sections must be an object.');
    }
    return {
        accounts: normalizeIntegrationSection(
            sections.accounts,
            'accounts',
            'No account connection is configured. Connect a provider (for example Zerodha Kite Connect) to enable account sync.',
        ),
        marketData: normalizeIntegrationSection(
            sections.marketData,
            'marketData',
            'No market-data provider is configured. A provider must be registered and licensed for the requested use before any dataset is served.',
        ),
        ai: normalizeIntegrationSection(
            sections.ai,
            'ai',
            'AI is disabled by default. Enable it explicitly for a purpose and provider before any model call is made.',
        ),
    };
}
