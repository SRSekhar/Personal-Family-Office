import { Currency } from '@pfo/models';

import type {
    CorporateActionObservation,
    CorporateActionsRequest,
    HistoricalBar,
    HistoricalBarsRequest,
    InstrumentIdentityCandidate,
    InstrumentReference,
    MarketDataProviderDescriptor,
    MarketDataResult,
    MarketDataSourceMetadata,
    QuoteObservation,
    QuoteRequest,
    ResolveInstrumentRequest,
} from './contracts.js';
import { MarketDataProviderError, sanitizeMarketDataError } from './execution.js';
import type { MarketDataProvider, MarketDataProviderHealthStatus } from './provider.js';
import type { MarketDataHttpTransport } from './transport.js';

/**
 * Alpha Vantage provider (Mission 7, Agent 3 — licensed market-data platform).
 *
 * Source: Alpha Vantage REST API (`www.alphavantage.co/query`),
 * documented at https://www.alphavantage.co/documentation/ and
 * governed by https://www.alphavantage.co/terms_of_service/ (both
 * read 2026-12-01). Response shapes below were verified against
 * the provider's own public demo responses on the same date
 * (TIME_SERIES_DAILY, GLOBAL_QUOTE and SYMBOL_SEARCH for IBM /
 * Tesco), so the parser matches what the API actually returns.
 *
 * Capabilities implemented: instrument identity (SYMBOL_SEARCH),
 * end-of-day quotes (GLOBAL_QUOTE) and historical daily bars
 * (TIME_SERIES_DAILY unadjusted, TIME_SERIES_DAILY_ADJUSTED
 * split/dividend-adjusted), plus corporate actions derived from
 * the adjusted series' per-bar dividend amount and split
 * coefficient. Fundamentals are NOT implemented — no
 * fundamentals endpoint is used — and the provider declares
 * exactly the four capabilities it has.
 *
 * Scope: BSE equities, INR only, 1d only. The documentation's
 * India example is `RELIANCE.BSE`; no NSE symbol mapping is
 * confirmed in the reviewed documentation, so NSE instruments
 * are refused with `unsupported` rather than guessed at. Other
 * exchanges are out of scope and never relabelled as BSE.
 *
 * Licensing gate (read before invoking): the Terms of Service
 * grant use "for personal, non-commercial use" and treat as
 * commercial use anything beyond "investment analysis, research,
 * testing, monitoring, and any other activities that are private
 * and individual in nature" — including use as or on behalf of a
 * corporation, firm, partnership or trust, or providing the
 * information to anyone other than the user. Simulation or
 * backtesting is never mentioned. This provider therefore
 * records NO eligibility for its datasets: a dataset built from
 * its bars must be given an explicit eligibility by a licence
 * review (`applyLicenceReview` in `eligibility.ts`) before any
 * use, and the run validator refuses it until then. The default
 * dataset eligibility for Alpha Vantage data is
 * `permission_required` (see the dataset bridge). The free tier
 * allows 25 requests per day (about 5 per minute in practice);
 * premium plans start at $49.99/month. The provider performs NO
 * scheduled polling and is NOT wired to any automatic workflow:
 * a host invokes it explicitly.
 *
 * Activation: the provider requires a user-supplied API key,
 * passed in `options.apiKey`. No key is bundled, stored in the
 * repository, or logged; the key travels only as a query
 * parameter on the provider's HTTPS endpoint, exactly as the
 * provider's own documentation shows. Without a key the
 * provider refuses to construct. The key is the owner's: claim
 * one at https://www.alphavantage.co/support/#api-key.
 *
 * Point-in-time rule: Alpha Vantage supplies no publication
 * timestamp for a daily bar. A bar for session date D is
 * treated as knowable at or before 00:00 Asia/Kolkata on D+1
 * (18:30 UTC on D), the same conservative bound as the NSE
 * bhavcopy provider. The guarantee is true only when the
 * requested cutoff is at or after that bound for every bar
 * returned; the limitation text states the rule on every result.
 *
 * Session window: BSE regular session 09:15–15:30 Asia/Kolkata.
 * Asia/Kolkata is UTC+05:30 year-round (no daylight saving), so
 * a bar's window is 03:45–10:00 UTC on the session date.
 */

export const ALPHA_VANTAGE_PROVIDER_ID = 'alpha-vantage';
export const ALPHA_VANTAGE_BASE_URL = 'https://www.alphavantage.co/query';
export const ALPHA_VANTAGE_DOCUMENTATION_URL = 'https://www.alphavantage.co/documentation/';
export const ALPHA_VANTAGE_TERMS_URL = 'https://www.alphavantage.co/terms_of_service/';
export const ALPHA_VANTAGE_MARKET_TIME_ZONE = 'Asia/Kolkata';
/** Longest historical range accepted in one request, in calendar days. */
export const ALPHA_VANTAGE_MAX_RANGE_DAYS = 366;
/** Free-tier daily request allowance stated by the provider (25/day). Enforced by the provider, not here. */
export const ALPHA_VANTAGE_FREE_TIER_DAILY_LIMIT = 25;

export const ALPHA_VANTAGE_DESCRIPTOR: MarketDataProviderDescriptor = {
    id: ALPHA_VANTAGE_PROVIDER_ID,
    name: 'Alpha Vantage',
    version: '1.0.0',
    documentationUrl: ALPHA_VANTAGE_DOCUMENTATION_URL,
    termsUrl: ALPHA_VANTAGE_TERMS_URL,
    licenseName:
        'Alpha Vantage Terms of Service — personal, non-commercial use; commercial use requires a separate written agreement',
    attributionText: 'Data provided by Alpha Vantage (alphavantage.co)',
    capabilities: ['instrument-identity', 'quotes', 'historical-bars', 'corporate-actions'],
};

export const ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION =
    'Alpha Vantage supplies no publication timestamp for a daily bar; ' +
    'a bar is treated as knowable at or before 00:00 Asia/Kolkata on the calendar day after its session. ' +
    'The guarantee holds only when the requested knowledge-time cutoff is at or after that bound for every bar returned.';

/** Default dataset eligibility for Alpha Vantage data: no use is permitted until a licence review records one. */
export const ALPHA_VANTAGE_DEFAULT_ELIGIBILITY = 'permission_required' as const;

export interface AlphaVantageProviderOptions {
    readonly transport: MarketDataHttpTransport;
    /** Owner-supplied API key. Required; no key is bundled or defaulted. */
    readonly apiKey: string;
    /** Clock for `retrievedAt`; defaults to the wall clock. Tests must inject this. */
    readonly now?: () => string;
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

function toDateString(year: number, month: number, day: number): string {
    return `${String(year)}-${pad2(month)}-${pad2(day)}`;
}

function addDays(date: string, days: number): string {
    const parts = date.split('-');
    const utc = new Date(
        Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) + days * 86_400_000,
    );
    return toDateString(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

function daysBetween(from: string, to: string): number {
    return Math.round(
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000,
    );
}

/** Regular-session window for one trading date, as UTC ISO timestamps (09:15–15:30 IST). */
export function alphaVantageSessionWindowForDate(date: string): {
    readonly startAt: string;
    readonly endAt: string;
} {
    return {
        startAt: `${date}T03:45:00.000Z`,
        endAt: `${date}T10:00:00.000Z`,
    };
}

/** Conservative availability bound for a session's bar: 00:00 Asia/Kolkata the next calendar day. */
export function alphaVantageAvailableAt(sessionDate: string): string {
    return `${addDays(sessionDate, 1)}T18:30:00.000Z`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireFiniteNumber(value: unknown): number {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new MarketDataProviderError('unknown');
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        throw new MarketDataProviderError('unknown');
    }
    return parsed;
}

function requirePositiveNumber(value: unknown): number {
    const parsed = requireFiniteNumber(value);
    if (parsed <= 0) {
        throw new MarketDataProviderError('unknown');
    }
    return parsed;
}

/**
 * Map an Alpha Vantage response envelope to a provider error.
 * The API answers HTTP 200 with an error object for quota,
 * key and entitlement failures, so the body must be inspected:
 * `Note` carries the rate-limit message, `Error Message` an
 * invalid call (including an invalid API key), `Information` a
 * premium-only entitlement. The key itself is never surfaced.
 */
export function alphaVantageErrorForResponse(body: unknown): MarketDataProviderError | null {
    if (!isRecord(body)) {
        return new MarketDataProviderError('unknown');
    }
    const note = body['Note'];
    if (typeof note === 'string' && /rate limit|requests per day|thank you for using/i.test(note)) {
        return new MarketDataProviderError('rate-limited');
    }
    const errorMessage = body['Error Message'];
    if (typeof errorMessage === 'string') {
        if (/invalid api key/i.test(errorMessage)) {
            return new MarketDataProviderError('unauthorized');
        }
        return new MarketDataProviderError('invalid-request');
    }
    const information = body['Information'];
    if (typeof information === 'string') {
        return new MarketDataProviderError('forbidden');
    }
    return null;
}

/**
 * Map a provider symbol to its exchange. Only `.BSE` is
 * confirmed in the reviewed documentation (the docs' India
 * example is `RELIANCE.BSE`); any other suffix — including any
 * NSE form — is unconfirmed and refused rather than guessed.
 */
export function alphaVantageExchangeForSymbol(
    providerSymbol: string,
): { readonly exchange: 'BSE'; readonly baseSymbol: string } | null {
    const match = /^([A-Z0-9._-]+)\.BSE$/i.exec(providerSymbol.trim());
    if (match === null) {
        return null;
    }
    return { exchange: 'BSE', baseSymbol: (match[1] as string).toUpperCase() };
}

/** Provider symbol for a BSE instrument: `SYMBOL.BSE`. NSE and other exchanges are refused. */
export function alphaVantageSymbolForInstrument(instrument: InstrumentReference): string {
    if (typeof instrument.symbol !== 'string' || instrument.symbol.trim() === '') {
        throw new MarketDataProviderError('invalid-request');
    }
    if (instrument.exchange !== undefined && instrument.exchange !== 'BSE') {
        throw new MarketDataProviderError('unsupported');
    }
    if (instrument.currency !== Currency.INR) {
        throw new MarketDataProviderError('invalid-request');
    }
    return `${instrument.symbol.trim().toUpperCase()}.BSE`;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

function requireDailyRange(request: {
    readonly from: string;
    readonly to: string;
    readonly knownAtOrBefore: string;
}): { readonly fromDate: string; readonly toDate: string } {
    if (
        !isCanonicalTimestamp(request.from) ||
        !isCanonicalTimestamp(request.to) ||
        !isCanonicalTimestamp(request.knownAtOrBefore) ||
        request.to < request.from
    ) {
        throw new MarketDataProviderError('invalid-request');
    }
    const fromDate = request.from.slice(0, 10);
    const toDate = request.to.slice(0, 10);
    if (daysBetween(fromDate, toDate) > ALPHA_VANTAGE_MAX_RANGE_DAYS) {
        throw new MarketDataProviderError('invalid-request');
    }
    return { fromDate, toDate };
}

function decimalToFraction(value: number): {
    readonly numerator: number;
    readonly denominator: number;
} {
    // Continued-fraction approximation, denominator capped at 1000.
    // A split coefficient of 2 is 2-for-1; 0.5 is 1-for-2.
    let numerator = 1;
    let denominator = 0;
    let previousNumerator = 0;
    let previousDenominator = 1;
    let remainder = value;
    for (let step = 0; step < 20; step += 1) {
        const whole = Math.floor(remainder);
        const nextNumerator = whole * numerator + previousNumerator;
        const nextDenominator = whole * denominator + previousDenominator;
        if (nextDenominator > 1000) {
            break;
        }
        previousNumerator = numerator;
        previousDenominator = denominator;
        numerator = nextNumerator;
        denominator = nextDenominator;
        const error = remainder - whole;
        if (error < 1e-9) {
            break;
        }
        remainder = 1 / error;
    }
    return { numerator, denominator };
}

/** Create the Alpha Vantage provider. The host supplies the transport and the owner's API key. */
export function createAlphaVantageProvider(
    options: AlphaVantageProviderOptions,
): MarketDataProvider {
    const transport = options.transport;
    if (typeof transport.fetchText !== 'function') {
        throw new RangeError('Alpha Vantage provider requires an HTTP transport.');
    }
    if (typeof options.apiKey !== 'string' || options.apiKey.trim().length === 0) {
        throw new RangeError(
            'Alpha Vantage provider requires a user-supplied API key; no key is bundled. ' +
                'Claim one at https://www.alphavantage.co/support/#api-key.',
        );
    }
    const apiKey = options.apiKey;
    const now = options.now ?? ((): string => new Date().toISOString());

    function source(
        retrievedAt: string,
        coverage: MarketDataSourceMetadata['coverage'],
        pointInTime: MarketDataSourceMetadata['pointInTime'],
        freshness: MarketDataSourceMetadata['freshness'],
    ): MarketDataSourceMetadata {
        return {
            providerId: ALPHA_VANTAGE_DESCRIPTOR.id,
            providerName: ALPHA_VANTAGE_DESCRIPTOR.name,
            providerVersion: ALPHA_VANTAGE_DESCRIPTOR.version,
            licenseName: ALPHA_VANTAGE_DESCRIPTOR.licenseName,
            termsUrl: ALPHA_VANTAGE_DESCRIPTOR.termsUrl,
            attributionText: ALPHA_VANTAGE_DESCRIPTOR.attributionText,
            retrievedAt,
            marketTimeZone: ALPHA_VANTAGE_MARKET_TIME_ZONE,
            delay: { kind: 'end-of-day' },
            freshness,
            coverage,
            pointInTime,
        };
    }

    async function query(
        params: Readonly<Record<string, string>>,
        signal: AbortSignal,
    ): Promise<Record<string, unknown>> {
        const url = new URL(ALPHA_VANTAGE_BASE_URL);
        for (const [key, value] of Object.entries(params)) {
            url.searchParams.set(key, value);
        }
        url.searchParams.set('apikey', apiKey);
        let body: string;
        try {
            const response = await transport.fetchText(url.toString(), signal);
            body = response.body;
        } catch (error) {
            if (error instanceof MarketDataProviderError) {
                throw error;
            }
            throw new MarketDataProviderError('unavailable');
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(body) as unknown;
        } catch {
            throw new MarketDataProviderError('unknown');
        }
        const envelopeError = alphaVantageErrorForResponse(parsed);
        if (envelopeError !== null) {
            throw envelopeError;
        }
        if (!isRecord(parsed)) {
            throw new MarketDataProviderError('unknown');
        }
        return parsed;
    }

    function parseTimeSeries(
        parsed: Record<string, unknown>,
        seriesKey: string,
        adjusted: boolean,
    ): ReadonlyArray<{
        readonly date: string;
        readonly open: number;
        readonly high: number;
        readonly low: number;
        readonly close: number;
        readonly volume: number;
        readonly dividendAmount: number;
        readonly splitCoefficient: number;
    }> {
        const series = parsed[seriesKey];
        if (!isRecord(series)) {
            throw new MarketDataProviderError('unknown');
        }
        const rows: Array<{
            readonly date: string;
            readonly open: number;
            readonly high: number;
            readonly low: number;
            readonly close: number;
            readonly volume: number;
            readonly dividendAmount: number;
            readonly splitCoefficient: number;
        }> = [];
        for (const [date, entry] of Object.entries(series)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRecord(entry)) {
                throw new MarketDataProviderError('unknown');
            }
            const open = requirePositiveNumber(entry['1. open']);
            const high = requirePositiveNumber(entry['2. high']);
            const low = requirePositiveNumber(entry['3. low']);
            const close = requirePositiveNumber(entry['4. close']);
            const volume = adjusted
                ? requireFiniteNumber(entry['6. volume'])
                : requireFiniteNumber(entry['5. volume']);
            if (volume < 0) {
                throw new MarketDataProviderError('unknown');
            }
            const dividendAmount = adjusted ? requireFiniteNumber(entry['7. dividend amount']) : 0;
            const splitCoefficient = adjusted
                ? requireFiniteNumber(entry['8. split coefficient'])
                : 1;
            if (dividendAmount < 0 || splitCoefficient <= 0) {
                throw new MarketDataProviderError('unknown');
            }
            if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) {
                throw new MarketDataProviderError('unknown');
            }
            rows.push({
                date,
                open,
                high,
                low,
                close,
                volume,
                dividendAmount,
                splitCoefficient,
            });
        }
        rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        return rows;
    }

    function toBar(
        row: {
            readonly date: string;
            readonly open: number;
            readonly high: number;
            readonly low: number;
            readonly close: number;
            readonly volume: number;
        },
        instrumentId: string,
        providerSymbol: string,
        adjustmentBasis: HistoricalBar['adjustmentBasis'],
    ): HistoricalBar {
        const window = alphaVantageSessionWindowForDate(row.date);
        return {
            instrumentId,
            providerInstrumentId: providerSymbol,
            interval: '1d',
            startAt: window.startAt,
            endAt: window.endAt,
            open: row.open,
            high: row.high,
            low: row.low,
            close: row.close,
            currency: Currency.INR,
            volume: row.volume,
            adjustmentBasis,
            marketTimeZone: ALPHA_VANTAGE_MARKET_TIME_ZONE,
        };
    }

    const instrumentIdentity = {
        async resolveInstrument(
            request: ResolveInstrumentRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly InstrumentIdentityCandidate[]>> {
            const keywords =
                typeof request.instrument.symbol === 'string' &&
                request.instrument.symbol.trim() !== ''
                    ? request.instrument.symbol.trim()
                    : request.instrument.name;
            const retrievedAt = now();
            const parsed = await query({ function: 'SYMBOL_SEARCH', keywords }, signal);
            const matches = parsed['bestMatches'];
            if (!Array.isArray(matches)) {
                throw new MarketDataProviderError('unknown');
            }
            const candidates: InstrumentIdentityCandidate[] = [];
            let skipped = 0;
            for (const entry of matches) {
                if (!isRecord(entry)) {
                    throw new MarketDataProviderError('unknown');
                }
                const providerSymbol = entry['1. symbol'];
                const name = entry['2. name'];
                const currency = entry['8. currency'];
                if (
                    typeof providerSymbol !== 'string' ||
                    typeof name !== 'string' ||
                    typeof currency !== 'string'
                ) {
                    throw new MarketDataProviderError('unknown');
                }
                // Scope is BSE equities in INR; anything else is out
                // of scope for this provider and is not relabelled.
                const exchange = alphaVantageExchangeForSymbol(providerSymbol);
                if (exchange === null || currency !== 'INR') {
                    skipped += 1;
                    continue;
                }
                const wantedSymbol =
                    typeof request.instrument.symbol === 'string'
                        ? request.instrument.symbol.trim().toUpperCase()
                        : undefined;
                candidates.push({
                    instrumentId: request.instrument.instrumentId,
                    providerInstrumentId: providerSymbol,
                    name,
                    currency: Currency.INR,
                    symbol: exchange.baseSymbol,
                    exchange: 'BSE',
                    match:
                        wantedSymbol !== undefined && wantedSymbol === exchange.baseSymbol
                            ? 'exact'
                            : 'candidate',
                });
            }
            candidates.sort((a, b) => (a.symbol ?? '').localeCompare(b.symbol ?? ''));
            return {
                data: candidates,
                source: source(
                    retrievedAt,
                    {
                        status: 'complete',
                        details:
                            candidates.length === 0
                                ? 'No BSE/INR symbol matched the search.'
                                : `${String(candidates.length)} BSE/INR symbol(s) matched the search.` +
                                  (skipped > 0
                                      ? ` ${String(skipped)} match(es) were outside the provider scope (non-BSE or non-INR) and are not reported as instruments.`
                                      : ''),
                    },
                    {
                        guaranteed: false,
                        limitation:
                            'Symbol search is a current snapshot, not a point-in-time record; it cannot evidence what the search returned at an earlier cutoff.',
                    },
                    'unknown',
                ),
            };
        },
    };

    const quotes = {
        async getQuote(
            request: QuoteRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<QuoteObservation>> {
            const providerSymbol = alphaVantageSymbolForInstrument(request.instrument);
            const retrievedAt = now();
            const parsed = await query(
                { function: 'GLOBAL_QUOTE', symbol: providerSymbol },
                signal,
            );
            const quote = parsed['Global Quote'];
            if (!isRecord(quote)) {
                throw new MarketDataProviderError('unknown');
            }
            const price = requirePositiveNumber(quote['05. price']);
            const latestTradingDay = quote['07. latest trading day'];
            if (
                typeof latestTradingDay !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(latestTradingDay)
            ) {
                throw new MarketDataProviderError('unknown');
            }
            const window = alphaVantageSessionWindowForDate(latestTradingDay);
            return {
                data: {
                    instrumentId: request.instrument.instrumentId,
                    providerInstrumentId: providerSymbol,
                    price: { amount: price, currency: Currency.INR },
                    quotedAt: window.endAt,
                    marketTimeZone: ALPHA_VANTAGE_MARKET_TIME_ZONE,
                    session: 'closed',
                },
                source: source(
                    retrievedAt,
                    {
                        status: 'complete',
                        details: `Latest BSE close for ${providerSymbol} is from session ${latestTradingDay}.`,
                    },
                    {
                        guaranteed: false,
                        limitation:
                            'An end-of-day close is a completed-session price, not a point-in-time quote; ' +
                            ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION,
                    },
                    'unknown',
                ),
            };
        },
    };

    async function fetchDailySeries(
        request: HistoricalBarsRequest,
        signal: AbortSignal,
        adjusted: boolean,
    ): Promise<{
        readonly rows: ReturnType<typeof parseTimeSeries>;
        readonly providerSymbol: string;
        readonly retrievedAt: string;
    }> {
        const providerSymbol = alphaVantageSymbolForInstrument(request.instrument);
        if (request.interval !== '1d') {
            throw new MarketDataProviderError('unsupported');
        }
        if (
            request.adjustmentBasis !== 'unadjusted' &&
            request.adjustmentBasis !== 'unknown' &&
            !(adjusted && request.adjustmentBasis === 'total-return-adjusted')
        ) {
            throw new MarketDataProviderError('unsupported');
        }
        const { fromDate, toDate } = requireDailyRange(request);
        const retrievedAt = now();
        const parsed = await query(
            {
                function: adjusted ? 'TIME_SERIES_DAILY_ADJUSTED' : 'TIME_SERIES_DAILY',
                symbol: providerSymbol,
                outputsize: 'compact',
            },
            signal,
        );
        const rows = parseTimeSeries(
            parsed,
            adjusted ? 'Time Series (Daily)' : 'Time Series (Daily)',
            adjusted,
        ).filter((row) => row.date >= fromDate && row.date <= toDate);
        return { rows, providerSymbol, retrievedAt };
    }

    const historicalBars = {
        async getHistoricalBars(
            request: HistoricalBarsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly HistoricalBar[]>> {
            if (
                request.adjustmentBasis === 'total-return-adjusted' ||
                request.adjustmentBasis === 'split-adjusted'
            ) {
                // Adjusted data comes from the adjusted endpoint; a
                // split-adjusted request is served by the same
                // series because the endpoint adjusts for splits
                // and dividends together — the returned basis is
                // therefore total-return-adjusted, never
                // split-adjusted alone.
                if (request.adjustmentBasis === 'split-adjusted') {
                    throw new MarketDataProviderError('unsupported');
                }
                const { rows, providerSymbol, retrievedAt } = await fetchDailySeries(
                    request,
                    signal,
                    true,
                );
                if (rows.length === 0) {
                    throw new MarketDataProviderError('not-found');
                }
                const latest = rows[rows.length - 1] as (typeof rows)[number];
                const guaranteed = request.knownAtOrBefore >= alphaVantageAvailableAt(latest.date);
                return {
                    data: rows.map((row) =>
                        toBar(
                            row,
                            request.instrument.instrumentId,
                            providerSymbol,
                            'total-return-adjusted',
                        ),
                    ),
                    source: source(
                        retrievedAt,
                        {
                            status: 'partial',
                            details: `${String(rows.length)} BSE session(s) returned for ${providerSymbol}; the provider returns only sessions it holds, so gaps are possible — check them against the reviewed trading calendar.`,
                        },
                        {
                            requestedKnownAtOrBefore: request.knownAtOrBefore,
                            guaranteed,
                            limitation: ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION,
                        },
                        'unknown',
                    ),
                };
            }
            const { rows, providerSymbol, retrievedAt } = await fetchDailySeries(
                request,
                signal,
                false,
            );
            if (rows.length === 0) {
                throw new MarketDataProviderError('not-found');
            }
            const latest = rows[rows.length - 1] as (typeof rows)[number];
            const guaranteed = request.knownAtOrBefore >= alphaVantageAvailableAt(latest.date);
            return {
                data: rows.map((row) =>
                    toBar(row, request.instrument.instrumentId, providerSymbol, 'unadjusted'),
                ),
                source: source(
                    retrievedAt,
                    {
                        status: 'partial',
                        details: `${String(rows.length)} BSE session(s) returned for ${providerSymbol}; the provider returns only sessions it holds, so gaps are possible — check them against the reviewed trading calendar.`,
                    },
                    {
                        requestedKnownAtOrBefore: request.knownAtOrBefore,
                        guaranteed,
                        limitation: ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION,
                    },
                    'unknown',
                ),
            };
        },
    };

    const corporateActions = {
        async getCorporateActions(
            request: CorporateActionsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly CorporateActionObservation[]>> {
            // Corporate actions are derived from the adjusted daily
            // series: a bar with a dividend amount is a cash
            // dividend; a bar with a split coefficient other than 1
            // is a stock split. No separate corporate-actions
            // endpoint exists; nothing is inferred beyond these two
            // evidenced fields.
            const providerSymbol = alphaVantageSymbolForInstrument(request.instrument);
            const { fromDate, toDate } = requireDailyRange(request);
            const retrievedAt = now();
            const parsed = await query(
                {
                    function: 'TIME_SERIES_DAILY_ADJUSTED',
                    symbol: providerSymbol,
                    outputsize: 'compact',
                },
                signal,
            );
            const rows = parseTimeSeries(parsed, 'Time Series (Daily)', true).filter(
                (row) => row.date >= fromDate && row.date <= toDate,
            );
            const actions: CorporateActionObservation[] = [];
            for (const row of rows) {
                const window = alphaVantageSessionWindowForDate(row.date);
                if (row.dividendAmount > 0) {
                    actions.push({
                        instrumentId: request.instrument.instrumentId,
                        providerInstrumentId: providerSymbol,
                        providerActionId: `alpha-vantage:dividend:${row.date}`,
                        type: 'cash-dividend',
                        exDate: `${row.date}T00:00:00.000Z`,
                        effectiveAt: window.endAt,
                        cashAmount: { amount: row.dividendAmount, currency: Currency.INR },
                        description: `Cash dividend of ${String(row.dividendAmount)} INR per share reported for session ${row.date}.`,
                    });
                }
                if (row.splitCoefficient !== 1) {
                    const ratio = decimalToFraction(row.splitCoefficient);
                    actions.push({
                        instrumentId: request.instrument.instrumentId,
                        providerInstrumentId: providerSymbol,
                        providerActionId: `alpha-vantage:split:${row.date}`,
                        type: 'stock-split',
                        exDate: `${row.date}T00:00:00.000Z`,
                        effectiveAt: window.endAt,
                        ratio,
                        description: `Stock split with coefficient ${String(row.splitCoefficient)} reported for session ${row.date}.`,
                    });
                }
            }
            actions.sort((a, b) => (a.effectiveAt < b.effectiveAt ? -1 : 1));
            return {
                data: actions,
                source: source(
                    retrievedAt,
                    {
                        status: 'partial',
                        details: `${String(actions.length)} corporate action(s) derived from the adjusted daily series for ${providerSymbol}; only dividends and splits evidenced by that series are reported.`,
                    },
                    {
                        requestedKnownAtOrBefore: request.knownAtOrBefore,
                        guaranteed: false,
                        limitation:
                            'Corporate actions are derived from per-bar dividend and split fields, not from a corporate-actions feed; announcement and record dates are not supplied by the provider. ' +
                            ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION,
                    },
                    'unknown',
                ),
            };
        },
    };

    /**
     * Operator-initiated health probe only. One lightweight
     * `GLOBAL_QUOTE` for the documented example symbol
     * (`RELIANCE.BSE`) — this spends one of the provider's daily
     * requests, so it is never scheduled or polled automatically.
     * A rate-limit response is `degraded`, not `unavailable`: the
     * provider answered, it asked us to wait. Never throws.
     */
    async function checkHealth(signal?: AbortSignal): Promise<MarketDataProviderHealthStatus> {
        const checkedAt = now();
        const startedAt = Date.now();
        const timeout = AbortSignal.timeout(10_000);
        const probeSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
        try {
            const parsed = await query({ function: 'GLOBAL_QUOTE', symbol: 'RELIANCE.BSE' }, probeSignal);
            const quote = parsed['Global Quote'];
            if (!isRecord(quote)) {
                return {
                    providerId: ALPHA_VANTAGE_PROVIDER_ID,
                    status: 'unavailable',
                    detail: 'The provider answered but returned no quote record for the probe symbol.',
                    checkedAt,
                    latencyMs: Date.now() - startedAt,
                };
            }
            requirePositiveNumber(quote['05. price']);
            return {
                providerId: ALPHA_VANTAGE_PROVIDER_ID,
                status: 'healthy',
                detail: 'The provider answered the probe quote and returned a price.',
                checkedAt,
                latencyMs: Date.now() - startedAt,
            };
        } catch (error) {
            const sanitized = sanitizeMarketDataError(error);
            const status = sanitized.code === 'rate-limited' ? 'degraded' : 'unavailable';
            const detail =
                sanitized.code === 'unauthorized'
                    ? 'The provider rejected the API key; the owner must check the key stored for this provider.'
                    : sanitized.message;
            return {
                providerId: ALPHA_VANTAGE_PROVIDER_ID,
                status,
                detail,
                checkedAt,
                latencyMs: Date.now() - startedAt,
            };
        }
    }

    return {
        descriptor: ALPHA_VANTAGE_DESCRIPTOR,
        instrumentIdentity,
        quotes,
        historicalBars,
        corporateActions,
        checkHealth,
    };
}
