import type { Currency } from '@pfo/models';

import type { IsoTimestamp } from './contracts.js';

/**
 * Provider-independent AI advisory layer (IPM-08, advisory only).
 *
 * This layer answers a research question about a portfolio using ONLY
 * the data supplied in the request. It never executes a trade, never
 * mutates a financial record, never fetches live market data, and never
 * calls a network endpoint: there is no `fetch`, no HTTP client and no
 * provider SDK in this module, and no new dependency was added.
 *
 * Every response is labelled advisory, carries the provenance of the
 * data it used, lists its limitations, and — for the deterministic
 * local provider and for any unconnected remote provider — states
 * explicitly that it contains no recommendation. A remote provider
 * that is not actually connected cannot produce advice: its `advise()`
 * returns a fail-closed `unavailable` response, never a fabricated
 * answer and never a network attempt.
 *
 * Design notes, adapted from the public TradingAgents / OpenBB ideas
 * (role-specialised research teams, bull-vs-bear debate, an
 * independent risk check) without copying their code or their
 * execution path:
 *
 * - Research roles are pure functions over the supplied request
 *   (`runResearchRoles()`): fundamentals analyst, technicals analyst,
 *   risk analyst, bull researcher, bear researcher and devil's
 *   advocate. Each role reports only what the supplied evidence
 *   supports and names what it cannot assess. There is deliberately
 *   NO trader role and NO fund-manager/approver role: this layer
 *   stops at research, so there is no step that could turn advice
 *   into an order.
 * - The technicals role computes a direction only from an explicitly
 *   supplied close series; with no series supplied it reports
 *   itself unavailable rather than inventing prices.
 * - The risk role measures concentration by supplied quantity share
 *   and labels it as such; it never presents a quantity share as a
 *   value share, because no valuation is computed here.
 *
 * Provider configuration is config-only: endpoint/model/region
 * strings. There is deliberately NO field for a credential anywhere
 * in this module — no API key, secret, token or access key. A config
 * object that contains a credential-like key, or any unknown key, is
 * rejected at construction, fail closed. Credentials, if the owner
 * ever approves a live provider, must be supplied through the
 * platform's secure credential flow at call time by a future
 * integration, never stored in code or in this config.
 *
 * Request validation is fail closed: an empty question, a missing
 * portfolio, an empty provenance, a non-canonical timestamp, or a
 * recorded-at cutoff after the advice time rejects the request with a
 * `RangeError` instead of producing advice on ungrounded inputs.
 */

export const ADVISORY_DISCLAIMER =
    'Advisory only: this output is research assistance, not investment advice, not a recommendation to buy, sell or hold any instrument, '
    + 'and not an order. It is based solely on the supplied data listed in its provenance; it uses no live market data and it executes nothing. '
    + 'Verify every statement against the evidenced source data before acting on it.';

export type AdvisoryProviderKind = 'local' | 'bedrock' | 'claude';

export type AdvisoryRole =
    | 'fundamentals-analyst'
    | 'technicals-analyst'
    | 'risk-analyst'
    | 'bull-researcher'
    | 'bear-researcher'
    | 'devils-advocate';

export interface AdvisoryHolding {
    readonly instrumentId: string;
    readonly quantity: number;
    readonly currency: Currency;
    /** Evidenced cost basis per unit in minor units, when supplied. Never estimated. */
    readonly costBasisMinorUnits?: number;
    /** Evidenced as-of close per unit, when supplied. Never estimated. */
    readonly asOfClose?: number;
}

export interface PortfolioSnapshot {
    readonly holdings: readonly AdvisoryHolding[];
    readonly cashMinorUnits?: number;
    readonly cashCurrency?: Currency;
    readonly asOf: IsoTimestamp;
}

export interface AdvisoryDataProvenance {
    /** Identifiers of the datasets the advice may draw on. Never empty. */
    readonly datasetIds: readonly string[];
    readonly sourceNames: readonly string[];
    readonly coverageStartAt: IsoTimestamp;
    readonly coverageEndAt: IsoTimestamp;
    /** Knowledge-state cutoff: nothing recorded after this was used. */
    readonly recordedAtCutoff: IsoTimestamp;
    /** Known limitations of the supplied data, recorded verbatim in every response. */
    readonly limitations: readonly string[];
}

export interface AdviseRequest {
    readonly question: string;
    readonly portfolio: PortfolioSnapshot;
    readonly provenance: AdvisoryDataProvenance;
    /** Advice time; also the knowledge time the response is stamped with. */
    readonly asOf: IsoTimestamp;
    /**
     * Optional evidenced close series per instrument, oldest first.
     * The technicals role uses only these values; nothing else in this
     * module computes a price, a return or a valuation.
     */
    readonly suppliedCloses?: ReadonlyArray<{
        readonly instrumentId: string;
        readonly closes: readonly number[];
    }>;
}

export interface AdvisoryRoleOutput {
    readonly role: AdvisoryRole;
    readonly finding: string;
    readonly evidence: readonly string[];
    readonly limitation: string;
}

export interface AdviseResponse {
    /** Always true: every output of this layer is advisory. */
    readonly advisory: true;
    readonly providerId: string;
    readonly providerKind: AdvisoryProviderKind;
    readonly model?: string;
    readonly status: 'available' | 'unavailable';
    readonly question: string;
    readonly summary: string;
    readonly findings: readonly string[];
    readonly roleOutputs: readonly AdvisoryRoleOutput[];
    /** True when the response contains no buy/sell/hold recommendation. */
    readonly noRecommendation: boolean;
    readonly limitations: readonly string[];
    readonly provenance: AdvisoryDataProvenance;
    /** Stamped with the request `asOf`, never wall-clock time, so responses are deterministic. */
    readonly generatedAt: IsoTimestamp;
    readonly disclaimer: string;
}

export interface AiAdvisoryProvider {
    readonly id: string;
    readonly kind: AdvisoryProviderKind;
    readonly model?: string;
    describe(): string;
    advise(request: AdviseRequest): AdviseResponse;
}

/** Config-only Bedrock adapter settings. No credential field exists by design. */
export interface BedrockAdvisoryConfig {
    readonly endpoint: string;
    readonly region: string;
    readonly modelId: string;
}

/** Config-only Claude adapter settings. No credential field exists by design. */
export interface ClaudeAdvisoryConfig {
    readonly endpoint: string;
    readonly model: string;
}

const currencies = new Set<string>(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);

/** Any key that looks like a credential is rejected in provider config. */
const CREDENTIAL_LIKE_KEYS = [
    'apiKey', 'apikey', 'api_key', 'secret', 'secretKey', 'secret_key',
    'token', 'accessToken', 'access_token', 'accessKey', 'access_key',
    'password', 'credentials', 'credential', 'auth', 'authorization', 'privateKey', 'private_key'
];

function isCanonicalTimestamp(value: unknown): value is string {
    return typeof value === 'string'
        && Number.isFinite(Date.parse(value))
        && new Date(value).toISOString() === value;
}

function requireCanonicalTimestamp(value: unknown, label: string): void {
    if (!isCanonicalTimestamp(value)) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
}

function requireHttpsUrl(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        throw new RangeError(`${label} must be a valid HTTPS URL.`);
    }
    if (parsed.protocol !== 'https:') {
        throw new RangeError(`${label} must use HTTPS.`);
    }
    if (parsed.username !== '' || parsed.password !== '') {
        throw new RangeError(
            `${label} must not embed credentials in the URL (userinfo); this layer accepts no credentials in any form.`,
        );
    }
}

function requireNonEmptyText(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
}

/**
 * Rejects credential-like and unknown keys in a provider config
 * object. Provider config is endpoint/model/region only; a credential
 * smuggled into config is a fail-closed rejection, never stored or
 * forwarded, because this layer has no secure credential handling.
 */
function checkProviderConfigKeys(config: Record<string, unknown>, allowed: readonly string[], label: string): void {
    for (const key of Object.keys(config)) {
        if (CREDENTIAL_LIKE_KEYS.includes(key)) {
            throw new RangeError(
                `${label} must not contain credentials: key '${key}' looks like a credential. `
                + 'Provider credentials are not accepted by this layer; a live provider integration must obtain them through the platform secure credential flow.'
            );
        }
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} contains unknown key '${key}'; only ${allowed.join(', ')} are accepted.`);
        }
    }
}

function validateBedrockConfig(config: unknown): BedrockAdvisoryConfig {
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
        throw new RangeError('Bedrock advisory provider config must be an object with endpoint, region and modelId.');
    }
    const record = config as Record<string, unknown>;
    checkProviderConfigKeys(record, ['endpoint', 'region', 'modelId'], 'Bedrock advisory provider config');
    requireHttpsUrl(record['endpoint'], 'Bedrock advisory provider endpoint');
    requireNonEmptyText(record['region'], 'Bedrock advisory provider region');
    requireNonEmptyText(record['modelId'], 'Bedrock advisory provider modelId');
    return {
        endpoint: record['endpoint'],
        region: record['region'],
        modelId: record['modelId']
    };
}

function validateClaudeConfig(config: unknown): ClaudeAdvisoryConfig {
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
        throw new RangeError('Claude advisory provider config must be an object with endpoint and model.');
    }
    const record = config as Record<string, unknown>;
    checkProviderConfigKeys(record, ['endpoint', 'model'], 'Claude advisory provider config');
    requireHttpsUrl(record['endpoint'], 'Claude advisory provider endpoint');
    requireNonEmptyText(record['model'], 'Claude advisory provider model');
    return { endpoint: record['endpoint'], model: record['model'] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Fail-closed request validation. Any ungrounded input rejects the
 * request instead of producing advice that looks evidenced. Shape
 * checks run against the untyped record so the typed request is never
 * narrowed to `any` by an `Array.isArray` guard.
 */
export function validateAdviseRequest(request: AdviseRequest): void {
    if (!isRecord(request)) {
        throw new RangeError('Advisory request must be an object.');
    }
    requireNonEmptyText(request.question, 'Advisory question');
    requireCanonicalTimestamp(request.asOf, 'Advisory asOf');
    const portfolioRaw: unknown = request.portfolio;
    if (!isRecord(portfolioRaw) || !Array.isArray(portfolioRaw['holdings'])) {
        throw new RangeError('Advisory request portfolio must contain a holdings array.');
    }
    requireCanonicalTimestamp(request.portfolio.asOf, 'Portfolio asOf');
    if (request.portfolio.asOf > request.asOf) {
        throw new RangeError('Portfolio asOf must not be after the advisory asOf.');
    }
    const holdingIds = new Set<string>();
    for (const rawHolding of request.portfolio.holdings) {
        // A non-object holding must fail closed with a RangeError like
        // every other validation failure here, not a TypeError from
        // property access on null.
        if (!isRecord(rawHolding)) {
            throw new RangeError('Advisory request holding must be an object.');
        }
        const holding = rawHolding;
        requireNonEmptyText(holding.instrumentId, 'Holding instrumentId');
        if (holdingIds.has(holding.instrumentId)) {
            throw new RangeError(`Portfolio contains duplicate holding for instrument ${holding.instrumentId}.`);
        }
        holdingIds.add(holding.instrumentId);
        if (!Number.isFinite(holding.quantity) || holding.quantity <= 0) {
            throw new RangeError(`Holding quantity for ${holding.instrumentId} must be a positive finite number.`);
        }
        if (!currencies.has(holding.currency)) {
            throw new RangeError(`Holding currency for ${holding.instrumentId} is unsupported.`);
        }
        if (holding.costBasisMinorUnits !== undefined
            && (!Number.isSafeInteger(holding.costBasisMinorUnits) || holding.costBasisMinorUnits <= 0)) {
            throw new RangeError(`Holding cost basis for ${holding.instrumentId} must be a positive integer number of minor units when supplied.`);
        }
        if (holding.asOfClose !== undefined && (!Number.isFinite(holding.asOfClose) || holding.asOfClose <= 0)) {
            throw new RangeError(`Holding as-of close for ${holding.instrumentId} must be a positive finite price when supplied.`);
        }
    }
    if (request.portfolio.cashMinorUnits !== undefined
        && (!Number.isSafeInteger(request.portfolio.cashMinorUnits) || request.portfolio.cashMinorUnits < 0)) {
        throw new RangeError('Portfolio cash must be a non-negative integer number of minor units when supplied.');
    }
    if (request.portfolio.cashCurrency !== undefined && !currencies.has(request.portfolio.cashCurrency)) {
        throw new RangeError('Portfolio cash currency is unsupported.');
    }
    const provenanceRaw: unknown = request.provenance;
    if (!isRecord(provenanceRaw)) {
        throw new RangeError('Advisory request must carry data provenance.');
    }
    const provenance = request.provenance;
    const rawDatasetIds: unknown = provenance.datasetIds;
    if (!Array.isArray(rawDatasetIds)) {
        throw new RangeError('Advisory provenance must list at least one non-empty dataset id.');
    }
    const datasetIds = rawDatasetIds as string[];
    if (datasetIds.length === 0 || datasetIds.some((id) => typeof id !== 'string' || id.trim() === '')) {
        throw new RangeError('Advisory provenance must list at least one non-empty dataset id.');
    }
    const rawSourceNames: unknown = provenance.sourceNames;
    if (!Array.isArray(rawSourceNames)) {
        throw new RangeError('Advisory provenance must list at least one source name.');
    }
    const sourceNames = rawSourceNames as string[];
    if (sourceNames.length === 0 || sourceNames.some((name) => typeof name !== 'string' || name.trim() === '')) {
        throw new RangeError('Advisory provenance must list at least one source name.');
    }
    requireCanonicalTimestamp(provenance.coverageStartAt, 'Provenance coverageStartAt');
    requireCanonicalTimestamp(provenance.coverageEndAt, 'Provenance coverageEndAt');
    if (provenance.coverageEndAt <= provenance.coverageStartAt) {
        throw new RangeError('Provenance coverage endAt must be later than startAt.');
    }
    requireCanonicalTimestamp(provenance.recordedAtCutoff, 'Provenance recordedAtCutoff');
    if (provenance.recordedAtCutoff > request.asOf) {
        throw new RangeError('Provenance recordedAtCutoff must not be after the advisory asOf; data recorded after the advice time cannot ground it.');
    }
    const rawLimitations: unknown = provenance.limitations;
    if (!Array.isArray(rawLimitations)) {
        throw new RangeError('Advisory provenance must list its limitations (possibly empty, never absent).');
    }
    if (request.suppliedCloses !== undefined) {
        for (const rawSeries of request.suppliedCloses) {
            if (!isRecord(rawSeries)) {
                throw new RangeError('Supplied close series must be an object.');
            }
            const series = rawSeries;
            requireNonEmptyText(series.instrumentId, 'Supplied close series instrumentId');
            if (!holdingIds.has(series.instrumentId)) {
                throw new RangeError(`Supplied close series for ${series.instrumentId} has no matching portfolio holding.`);
            }
            const rawCloses: unknown = series.closes;
            if (!Array.isArray(rawCloses)) {
                throw new RangeError(`Supplied closes for ${series.instrumentId} must be a non-empty array of positive finite prices.`);
            }
            const closes = rawCloses as number[];
            if (closes.length === 0 || closes.some((close) => !Number.isFinite(close) || close <= 0)) {
                throw new RangeError(`Supplied closes for ${series.instrumentId} must be a non-empty array of positive finite prices.`);
            }
        }
    }
}

function executionAsked(question: string): boolean {
    return /\b(buy|sell|execute|place\s+(an?\s+)?order|trade\s+(this|it|now))\b/iu.test(question);
}

function baseLimitations(request: AdviseRequest, extra: readonly string[]): readonly string[] {
    const limitations = [
        ...request.provenance.limitations,
        'Advisory only: this output never executes a trade, never places an order and never mutates a financial record.',
        'No live market data was fetched; only the supplied datasets listed in the provenance were used.',
        'Absence of evidence is not evidence of absence: data the caller did not supply cannot be assessed.'
    ];
    if (executionAsked(request.question)) {
        limitations.push(
            'The question asks for trade execution; this layer never executes trades, so no order was placed and no execution was attempted.'
        );
    }
    return [...limitations, ...extra];
}

/**
 * Multi-agent research roles as pure functions over the supplied
 * request. No role fetches data, calls a model, or recommends an
 * action; each reports what the supplied evidence supports and names
 * what it cannot assess. Adapted in structure (not code) from the
 * TradingAgents pattern: parallel analyst roles, a bull/bear debate
 * pair, and an independent risk/devil's-advocate check — with the
 * trader and fund-manager roles deliberately omitted, because this
 * layer stops at research.
 */
export function runResearchRoles(request: AdviseRequest): readonly AdvisoryRoleOutput[] {
    validateAdviseRequest(request);
    const holdings = request.portfolio.holdings;
    const datasetList = request.provenance.datasetIds.join(', ');
    const totalQuantity = holdings.reduce((sum, holding) => sum + holding.quantity, 0);
    const withoutCostBasis = holdings.filter((holding) => holding.costBasisMinorUnits === undefined).length;

    const fundamentals: AdvisoryRoleOutput = {
        role: 'fundamentals-analyst',
        finding: holdings.length === 0
            ? 'No holdings were supplied, so there is nothing to assess fundamentally.'
            : `No fundamental data (financials, filings, earnings) was supplied for the ${String(holdings.length)} holding(s); no fundamental assessment can be made from price datasets alone.`,
        evidence: [`Supplied datasets: ${datasetList}.`],
        limitation: 'Fundamental assessment requires evidenced financial statements or filings, which were not supplied; price history alone does not support one.'
    };

    let technicals: AdvisoryRoleOutput;
    const series = request.suppliedCloses;
    if (series === undefined || series.length === 0) {
        technicals = {
            role: 'technicals-analyst',
            finding: 'No evidenced price series was supplied, so no technical direction can be computed.',
            evidence: [`Supplied datasets: ${datasetList}.`],
            limitation: 'Technical analysis requires an evidenced close series; none was supplied and none was fetched or inferred.'
        };
    } else {
        const parts: string[] = [];
        for (const item of series) {
            const first = item.closes[0];
            const last = item.closes[item.closes.length - 1];
            if (first === undefined || last === undefined) {
                continue;
            }
            const change = ((last - first) / first) * 100;
            const direction = change > 0 ? 'rose' : change < 0 ? 'fell' : 'was unchanged';
            parts.push(
                `${item.instrumentId}: supplied closes ${direction} from ${String(first)} to ${String(last)} (${change.toFixed(2)}% over ${String(item.closes.length)} supplied point(s)).`
            );
        }
        technicals = {
            role: 'technicals-analyst',
            finding: parts.length > 0
                ? `Direction computed only from the supplied close series: ${parts.join(' ')}`
                : 'Supplied close series were empty; no technical direction can be computed.',
            evidence: parts,
            limitation: 'Direction is a description of the supplied closes only; it is not a forecast, and no indicator beyond first-to-last change is computed.'
        };
    }

    const largest = holdings.reduce<AdvisoryHolding | undefined>(
        (best, holding) => (best === undefined || holding.quantity > best.quantity ? holding : best),
        undefined
    );
    const largestShare = largest !== undefined && totalQuantity > 0
        ? (largest.quantity / totalQuantity) * 100
        : 0;
    const risk: AdvisoryRoleOutput = {
        role: 'risk-analyst',
        finding: holdings.length === 0
            ? 'No holdings were supplied, so concentration cannot be assessed.'
            : holdings.length === 1
                ? `The portfolio holds a single instrument (${largest?.instrumentId ?? 'unknown'}); concentration is total by construction, measured on supplied quantity, not value.`
                : `Largest holding by supplied quantity is ${largest?.instrumentId ?? 'unknown'} at ${largestShare.toFixed(1)}% of total supplied quantity across ${String(holdings.length)} holdings.`
                + (withoutCostBasis > 0 ? ` ${String(withoutCostBasis)} holding(s) have no evidenced cost basis, so no gain/loss can be stated for them.` : ''),
        evidence: [
            `${String(holdings.length)} holding(s), total supplied quantity ${String(totalQuantity)}.`,
            ...(largest !== undefined ? [`Largest holding: ${largest.instrumentId}, quantity ${String(largest.quantity)}.`] : [])
        ],
        limitation: 'Concentration is measured on supplied quantity share only; no valuation is computed here, so this is not a value-weight concentration and not a risk metric.'
    };

    const bull: AdvisoryRoleOutput = {
        role: 'bull-researcher',
        finding: 'A bull case cannot be evidenced from the supplied data alone: no fundamental, news or sentiment evidence was supplied, and the supplied price history describes the past, not the future.',
        evidence: [`Supplied datasets: ${datasetList}; coverage ${request.provenance.coverageStartAt} to ${request.provenance.coverageEndAt}.`],
        limitation: 'Any bull case would require evidenced grounds (fundamentals, corporate actions, news) that are absent from this request.'
    };

    const bear: AdvisoryRoleOutput = {
        role: 'bear-researcher',
        finding: 'Bear risks that follow from the supplied data itself: '
            + (request.provenance.limitations.length > 0
                ? `the provenance records ${String(request.provenance.limitations.length)} limitation(s) (${request.provenance.limitations.join('; ')}).`
                : 'no provenance limitations were recorded, which itself is a gap: unrecorded limitations cannot be checked.')
            + (missingSessionsNote(request)),
        evidence: [`Coverage ${request.provenance.coverageStartAt} to ${request.provenance.coverageEndAt}; recorded-at cutoff ${request.provenance.recordedAtCutoff}.`],
        limitation: 'Risk identification is limited to the supplied data and its recorded limitations; risks in data never supplied cannot be listed.'
    };

    const devilsAdvocate: AdvisoryRoleOutput = {
        role: 'devils-advocate',
        finding: 'Challenge to this advice: it rests entirely on caller-supplied data and an unreviewed question; survivorship bias, stale coverage, look-ahead in the supplied datasets and missing corporate-action evidence would each invalidate it, and none of those is checked by this layer.',
        evidence: ['No independent data source was consulted.', `Recorded-at cutoff ${request.provenance.recordedAtCutoff}.`],
        limitation: 'This challenge is generic to the layer, not evidence about any holding; it does not verify the supplied data, it only states what could be wrong with it.'
    };

    return [fundamentals, technicals, risk, bull, bear, devilsAdvocate];
}

function missingSessionsNote(request: AdviseRequest): string {
    return request.provenance.limitations.some((item) => /missing|gap|incomplete/iu.test(item))
        ? ' Recorded gaps or incomplete coverage in the provenance mean the history may omit sessions that mattered.'
        : '';
}

/**
 * Deterministic local/mock provider for tests and offline use. It
 * summarises only the supplied portfolio and provenance, runs the
 * pure research roles, and always returns `noRecommendation: true`
 * with status `available`. Its output is fully determined by the
 * request (same request, same response), so tests can assert on it
 * exactly.
 */
export function createLocalAdvisoryProvider(): AiAdvisoryProvider {
    const provider: AiAdvisoryProvider = {
        id: 'local-deterministic',
        kind: 'local',
        describe(): string {
            return 'Deterministic local advisory provider: summarises only supplied portfolio data and provenance, runs pure research roles, and never recommends an action.';
        },
        advise(request: AdviseRequest): AdviseResponse {
            validateAdviseRequest(request);
            const holdings = request.portfolio.holdings;
            const roleOutputs = runResearchRoles(request);
            const findings = [
                `Portfolio as of ${request.portfolio.asOf}: ${String(holdings.length)} holding(s)`
                + (holdings.length > 0 ? ` (${holdings.map((holding) => `${holding.instrumentId} x${String(holding.quantity)}`).join(', ')})` : '')
                + '.',
                `Data provenance: ${String(request.provenance.datasetIds.length)} dataset(s) (${request.provenance.datasetIds.join(', ')}), `
                + `coverage ${request.provenance.coverageStartAt} to ${request.provenance.coverageEndAt}, recorded-at cutoff ${request.provenance.recordedAtCutoff}.`,
                'No valuation, no forecast and no recommendation are included: no price or fundamental evidence sufficient for one was supplied or computed.'
            ];
            return {
                advisory: true,
                providerId: provider.id,
                providerKind: 'local',
                status: 'available',
                question: request.question,
                summary: `Advisory summary for ${String(holdings.length)} holding(s) over ${String(request.provenance.datasetIds.length)} supplied dataset(s). `
                    + 'No recommendation is made: this provider only describes the supplied portfolio and its data provenance.',
                findings,
                roleOutputs,
                noRecommendation: true,
                limitations: baseLimitations(request, [
                    'Local provider limitation: descriptive summary only; it cannot assess fundamentals, news, sentiment or future performance.'
                ]),
                provenance: request.provenance,
                generatedAt: request.asOf,
                disclaimer: ADVISORY_DISCLAIMER
            };
        }
    };
    return provider;
}

function unavailableResponse(
    providerId: string,
    kind: AdvisoryProviderKind,
    model: string,
    request: AdviseRequest,
    reason: string
): AdviseResponse {
    return {
        advisory: true,
        providerId,
        providerKind: kind,
        model,
        status: 'unavailable',
        question: request.question,
        summary: `No advisory output: ${reason}`,
        findings: [],
        roleOutputs: [],
        noRecommendation: true,
        limitations: baseLimitations(request, [
            reason,
            'No live provider call was attempted and no network request was made.'
        ]),
        provenance: request.provenance,
        generatedAt: request.asOf,
        disclaimer: ADVISORY_DISCLAIMER
    };
}

/**
 * Config-only AWS Bedrock adapter. Construction validates the config
 * (HTTPS endpoint, region, model id; no credentials, no unknown keys)
 * and fails closed when it is missing or incomplete. `advise()` never
 * makes a network call: without a live, owner-approved integration
 * (credentials via the secure flow, an approved model and endpoint)
 * there is no connected provider, so it returns a fail-closed
 * `unavailable` response. Wiring a real Bedrock call is an open
 * decision for the owner; this adapter is the config boundary for it.
 */
export function createBedrockAdvisoryProvider(config: unknown): AiAdvisoryProvider {
    const validated = validateBedrockConfig(config);
    const provider: AiAdvisoryProvider = {
        id: 'bedrock-config-only',
        kind: 'bedrock',
        model: validated.modelId,
        describe(): string {
            return `AWS Bedrock advisory adapter (config-only, not connected): endpoint ${validated.endpoint}, region ${validated.region}, model ${validated.modelId}. No credentials are held and no network calls are made.`;
        },
        advise(request: AdviseRequest): AdviseResponse {
            validateAdviseRequest(request);
            return unavailableResponse(
                provider.id,
                'bedrock',
                validated.modelId,
                request,
                'Bedrock provider is configured but not connected: no live call is made by this layer and no credentials are held. A live integration requires owner approval.'
            );
        }
    };
    return provider;
}

/**
 * Config-only Claude adapter. Same fail-closed contract as the
 * Bedrock adapter: config validated at construction, no credentials
 * accepted, `advise()` returns an `unavailable` response and never
 * makes a network call.
 */
export function createClaudeAdvisoryProvider(config: unknown): AiAdvisoryProvider {
    const validated = validateClaudeConfig(config);
    const provider: AiAdvisoryProvider = {
        id: 'claude-config-only',
        kind: 'claude',
        model: validated.model,
        describe(): string {
            return `Claude advisory adapter (config-only, not connected): endpoint ${validated.endpoint}, model ${validated.model}. No credentials are held and no network calls are made.`;
        },
        advise(request: AdviseRequest): AdviseResponse {
            validateAdviseRequest(request);
            return unavailableResponse(
                provider.id,
                'claude',
                validated.model,
                request,
                'Claude provider is configured but not connected: no live call is made by this layer and no credentials are held. A live integration requires owner approval.'
            );
        }
    };
    return provider;
}

/**
 * Provider factory. `local` takes no config; `bedrock` and `claude`
 * require their config-only config and fail closed without it.
 */
export function createAdvisoryProvider(
    kind: AdvisoryProviderKind,
    config?: unknown
): AiAdvisoryProvider {
    if (kind === 'local') {
        if (config !== undefined) {
            throw new RangeError('Local advisory provider takes no config.');
        }
        return createLocalAdvisoryProvider();
    }
    if (kind === 'bedrock') {
        return createBedrockAdvisoryProvider(config);
    }
    return createClaudeAdvisoryProvider(config);
}
