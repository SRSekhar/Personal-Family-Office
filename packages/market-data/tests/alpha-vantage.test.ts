import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import { MarketDataProviderError } from '../src/execution.js';
import {
    ALPHA_VANTAGE_DESCRIPTOR,
    ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION,
    alphaVantageAvailableAt,
    alphaVantageExchangeForSymbol,
    alphaVantageSymbolForInstrument,
    createAlphaVantageProvider,
} from '../src/alpha-vantage.js';
import { validateMarketDataProvider } from '../src/provider.js';
import type { MarketDataProvider } from '../src/provider.js';
import type { MarketDataHttpTransport } from '../src/transport.js';

// Fixtures use the exact response shapes Alpha Vantage's own
// public demo endpoints returned on 2026-12-01 (TIME_SERIES_DAILY
// and GLOBAL_QUOTE for IBM, SYMBOL_SEARCH for Tesco), with the
// symbols and values changed to BSE/INR cases. No live call is
// made and no real API key is used anywhere here.

const RELIANCE = {
    instrumentId: 'RELIANCE',
    name: 'Reliance Industries Limited',
    currency: Currency.INR,
    symbol: 'RELIANCE',
    exchange: 'BSE',
    isin: 'INE002A01018',
};

const DAILY_JSON = JSON.stringify({
    'Meta Data': {
        '1. Information': 'Daily Prices (open, high, low, close) and Volumes',
        '2. Symbol': 'RELIANCE.BSE',
        '3. Last Refreshed': '2026-11-30',
        '4. Output Size': 'Compact',
        '5. Time Zone': 'Asia/Kolkata',
    },
    'Time Series (Daily)': {
        '2026-11-30': {
            '1. open': '1382.6000',
            '2. high': '1390.0000',
            '3. low': '1375.0000',
            '4. close': '1385.2500',
            '5. volume': '1234567',
        },
        '2026-11-27': {
            '1. open': '1370.0000',
            '2. high': '1382.6000',
            '3. low': '1365.5000',
            '4. close': '1382.6000',
            '5. volume': '2345678',
        },
    },
});

const ADJUSTED_JSON = JSON.stringify({
    'Meta Data': {
        '1. Information':
            'Daily Prices (open, high, low, close) and Volumes, adjusted for splits and dividends',
        '2. Symbol': 'RELIANCE.BSE',
        '3. Last Refreshed': '2026-11-30',
        '4. Output Size': 'Compact',
        '5. Time Zone': 'Asia/Kolkata',
    },
    'Time Series (Daily)': {
        '2026-11-30': {
            '1. open': '1382.6000',
            '2. high': '1390.0000',
            '3. low': '1375.0000',
            '4. close': '1385.2500',
            '5. adjusted close': '1385.2500',
            '6. volume': '1234567',
            '7. dividend amount': '0.0000',
            '8. split coefficient': '1.0',
        },
        '2026-11-27': {
            '1. open': '1370.0000',
            '2. high': '1382.6000',
            '3. low': '1365.5000',
            '4. close': '1382.6000',
            '5. adjusted close': '1382.6000',
            '6. volume': '2345678',
            '7. dividend amount': '8.5000',
            '8. split coefficient': '1.0',
        },
        '2026-11-26': {
            '1. open': '680.0000',
            '2. high': '690.0000',
            '3. low': '675.0000',
            '4. close': '685.0000',
            '5. adjusted close': '685.0000',
            '6. volume': '3456789',
            '7. dividend amount': '0.0000',
            '8. split coefficient': '2.0',
        },
    },
});

const QUOTE_JSON = JSON.stringify({
    'Global Quote': {
        '01. symbol': 'RELIANCE.BSE',
        '02. open': '1382.6000',
        '03. high': '1390.0000',
        '04. low': '1375.0000',
        '05. price': '1385.2500',
        '06. volume': '1234567',
        '07. latest trading day': '2026-11-30',
        '08. previous close': '1382.6000',
        '09. change': '2.6500',
        '10. change percent': '0.1917%',
    },
});

const SEARCH_JSON = JSON.stringify({
    bestMatches: [
        {
            '1. symbol': 'RELIANCE.BSE',
            '2. name': 'Reliance Industries Limited',
            '3. type': 'Equity',
            '4. region': 'India',
            '5. marketOpen': '09:15',
            '6. marketClose': '15:30',
            '7. timezone': 'UTC+05:30',
            '8. currency': 'INR',
            '9. matchScore': '0.9000',
        },
        {
            '1. symbol': 'RELIANCE.NASDAQ',
            '2. name': 'Reliance Industries ADR',
            '3. type': 'Equity',
            '4. region': 'United States',
            '5. marketOpen': '09:30',
            '6. marketClose': '16:00',
            '7. timezone': 'UTC-05',
            '8. currency': 'USD',
            '9. matchScore': '0.5000',
        },
    ],
});

const RATE_LIMIT_JSON = JSON.stringify({
    Note: 'Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day. Please subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to instantly remove all daily rate limits.',
});

const INVALID_KEY_JSON = JSON.stringify({
    'Error Message':
        'Invalid API key. Please retry or visit the documentation (https://www.alphavantage.co/documentation/) for TIME_SERIES_DAILY.',
});

function routingTransport(routes: Readonly<Record<string, string>>): MarketDataHttpTransport {
    return {
        fetchText(url: string, signal: AbortSignal): Promise<{ status: number; body: string }> {
            if (signal.aborted) {
                return Promise.reject(new MarketDataProviderError('cancelled'));
            }
            const parsed = new URL(url);
            const key = `${parsed.searchParams.get('function') ?? ''}:${parsed.searchParams.get('symbol') ?? parsed.searchParams.get('keywords') ?? ''}`;
            const body = routes[key];
            if (body === undefined) {
                return Promise.reject(new MarketDataProviderError('not-found'));
            }
            return Promise.resolve({ status: 200, body });
        },
    };
}

function provider(
    routes: Readonly<Record<string, string>>,
    apiKey = 'test-key',
): MarketDataProvider {
    return createAlphaVantageProvider({
        transport: routingTransport(routes),
        apiKey,
        now: () => '2026-12-01T00:00:00.000Z',
    });
}

function requireCapability<
    K extends 'historicalBars' | 'quotes' | 'instrumentIdentity' | 'corporateActions',
>(provider: MarketDataProvider, key: K): NonNullable<MarketDataProvider[K]> {
    const capability = provider[key];
    if (capability === undefined) {
        throw new Error(`Alpha Vantage provider is missing the ${key} capability.`);
    }
    return capability;
}

const SIGNAL = new AbortController().signal;

const BARS_REQUEST = {
    instrument: RELIANCE,
    interval: '1d' as const,
    from: '2026-11-26T00:00:00.000Z',
    to: '2026-11-30T23:59:59.000Z',
    knownAtOrBefore: '2026-12-01T00:00:00.000Z',
    adjustmentBasis: 'unadjusted' as const,
};

describe('Alpha Vantage symbol mapping', () => {
    it('maps BSE instruments to the documented .BSE suffix and refuses NSE', () => {
        expect(alphaVantageSymbolForInstrument(RELIANCE)).toBe('RELIANCE.BSE');
        expect(() => alphaVantageSymbolForInstrument({ ...RELIANCE, exchange: 'NSE' })).toThrow(
            MarketDataProviderError,
        );
        expect(alphaVantageExchangeForSymbol('RELIANCE.BSE')).toEqual({
            exchange: 'BSE',
            baseSymbol: 'RELIANCE',
        });
        // No NSE mapping is confirmed in the reviewed docs, so none is guessed.
        expect(alphaVantageExchangeForSymbol('RELIANCE.NS')).toBeNull();
        expect(alphaVantageExchangeForSymbol('RELIANCE.NSE')).toBeNull();
        expect(alphaVantageExchangeForSymbol('IBM')).toBeNull();
    });

    it('refuses to construct without a user-supplied API key', () => {
        expect(() =>
            createAlphaVantageProvider({
                transport: routingTransport({}),
                apiKey: '',
            }),
        ).toThrow(/api key/i);
        expect(() =>
            createAlphaVantageProvider({
                transport: routingTransport({}),
                apiKey: '   ',
            }),
        ).toThrow(/api key/i);
    });

    it('declares exactly the four implemented capabilities with HTTPS disclosure', () => {
        const created = provider({});
        expect(created.descriptor).toEqual(ALPHA_VANTAGE_DESCRIPTOR);
        expect(() => {
            validateMarketDataProvider(created);
        }).not.toThrow();
    });
});

describe('Alpha Vantage historical bars', () => {
    it('parses unadjusted daily bars with BSE session windows', async () => {
        const created = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': DAILY_JSON });
        const result = await requireCapability(created, 'historicalBars').getHistoricalBars(
            BARS_REQUEST,
            SIGNAL,
        );
        expect(result.data).toHaveLength(2);
        const first = result.data[0] as (typeof result.data)[number];
        expect(first.interval).toBe('1d');
        expect(first.open).toBe(1370);
        expect(first.close).toBe(1382.6);
        expect(first.currency).toBe(Currency.INR);
        expect(first.adjustmentBasis).toBe('unadjusted');
        expect(first.startAt).toBe('2026-11-27T03:45:00.000Z');
        expect(first.endAt).toBe('2026-11-27T10:00:00.000Z');
        expect(first.providerInstrumentId).toBe('RELIANCE.BSE');
        expect(result.source.providerId).toBe('alpha-vantage');
        expect(result.source.attributionText).toContain('Alpha Vantage');
        expect(result.source.pointInTime.limitation).toBe(ALPHA_VANTAGE_POINT_IN_TIME_LIMITATION);
        // Latest bar 2026-11-30 is knowable at 2026-12-01T18:30Z;
        // the requested cutoff is 2026-12-01T00:00Z, so no guarantee.
        expect(result.source.pointInTime.guaranteed).toBe(false);
        expect(result.source.pointInTime.requestedKnownAtOrBefore).toBe('2026-12-01T00:00:00.000Z');
    });

    it('guarantees point-in-time only at or after the next-midnight bound', async () => {
        const created = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': DAILY_JSON });
        const result = await requireCapability(created, 'historicalBars').getHistoricalBars(
            { ...BARS_REQUEST, knownAtOrBefore: '2026-12-01T18:30:00.000Z' },
            SIGNAL,
        );
        expect(result.source.pointInTime.guaranteed).toBe(true);
        expect(alphaVantageAvailableAt('2026-11-30')).toBe('2026-12-01T18:30:00.000Z');
    });

    it('serves total-return-adjusted bars from the adjusted endpoint', async () => {
        const created = provider({
            'TIME_SERIES_DAILY_ADJUSTED:RELIANCE.BSE': ADJUSTED_JSON,
        });
        const result = await requireCapability(created, 'historicalBars').getHistoricalBars(
            { ...BARS_REQUEST, adjustmentBasis: 'total-return-adjusted' },
            SIGNAL,
        );
        expect(result.data).toHaveLength(3);
        expect(result.data[0]?.adjustmentBasis).toBe('total-return-adjusted');
        // A split-adjusted request is refused: the endpoint adjusts
        // for splits and dividends together, so no split-only basis exists.
        await expect(
            requireCapability(created, 'historicalBars').getHistoricalBars(
                { ...BARS_REQUEST, adjustmentBasis: 'split-adjusted' },
                SIGNAL,
            ),
        ).rejects.toThrow(MarketDataProviderError);
    });

    it('rejects non-daily intervals and out-of-range requests', async () => {
        const created = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': DAILY_JSON });
        await expect(
            requireCapability(created, 'historicalBars').getHistoricalBars(
                { ...BARS_REQUEST, interval: '1h' },
                SIGNAL,
            ),
        ).rejects.toThrow(MarketDataProviderError);
        await expect(
            requireCapability(created, 'historicalBars').getHistoricalBars(
                {
                    ...BARS_REQUEST,
                    from: '2025-01-01T00:00:00.000Z',
                    to: '2026-11-30T23:59:59.000Z',
                },
                SIGNAL,
            ),
        ).rejects.toThrow(MarketDataProviderError);
    });
});

describe('Alpha Vantage quotes and instrument identity', () => {
    it('returns the latest BSE close as a closed-session quote', async () => {
        const created = provider({ 'GLOBAL_QUOTE:RELIANCE.BSE': QUOTE_JSON });
        const result = await requireCapability(created, 'quotes').getQuote(
            { instrument: RELIANCE },
            SIGNAL,
        );
        expect(result.data.price.amount).toBe(1385.25);
        expect(result.data.price.currency).toBe(Currency.INR);
        expect(result.data.quotedAt).toBe('2026-11-30T10:00:00.000Z');
        expect(result.data.session).toBe('closed');
    });

    it('reports only BSE/INR matches and never relabels other exchanges', async () => {
        const created = provider({ 'SYMBOL_SEARCH:RELIANCE': SEARCH_JSON });
        const result = await requireCapability(created, 'instrumentIdentity').resolveInstrument(
            { instrument: RELIANCE },
            SIGNAL,
        );
        expect(result.data).toHaveLength(1);
        expect(result.data[0]?.providerInstrumentId).toBe('RELIANCE.BSE');
        expect(result.data[0]?.exchange).toBe('BSE');
        expect(result.data[0]?.match).toBe('exact');
        expect(result.source.coverage.details).toContain('outside the provider scope');
    });
});

describe('Alpha Vantage corporate actions', () => {
    it('derives dividends and splits from the adjusted series and nothing else', async () => {
        const created = provider({
            'TIME_SERIES_DAILY_ADJUSTED:RELIANCE.BSE': ADJUSTED_JSON,
        });
        const result = await requireCapability(created, 'corporateActions').getCorporateActions(
            {
                instrument: RELIANCE,
                from: '2026-11-26T00:00:00.000Z',
                to: '2026-11-30T23:59:59.000Z',
                knownAtOrBefore: '2026-12-01T00:00:00.000Z',
            },
            SIGNAL,
        );
        expect(result.data).toHaveLength(2);
        const dividend = result.data.find((item) => item.type === 'cash-dividend');
        expect(dividend?.cashAmount?.amount).toBe(8.5);
        expect(dividend?.cashAmount?.currency).toBe(Currency.INR);
        expect(dividend?.effectiveAt).toBe('2026-11-27T10:00:00.000Z');
        const split = result.data.find((item) => item.type === 'stock-split');
        expect(split?.ratio).toEqual({ numerator: 2, denominator: 1 });
        expect(split?.effectiveAt).toBe('2026-11-26T10:00:00.000Z');
        // No announcement or record dates are supplied by the provider.
        expect(dividend?.announcedAt).toBeUndefined();
        expect(result.source.pointInTime.guaranteed).toBe(false);
    });
});

describe('Alpha Vantage error mapping', () => {
    it('maps the rate-limit note to rate-limited and an invalid key to unauthorized', async () => {
        const limited = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': RATE_LIMIT_JSON });
        await expect(
            requireCapability(limited, 'historicalBars').getHistoricalBars(BARS_REQUEST, SIGNAL),
        ).rejects.toMatchObject({ code: 'rate-limited', retryable: true });
        const badKey = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': INVALID_KEY_JSON });
        await expect(
            requireCapability(badKey, 'historicalBars').getHistoricalBars(BARS_REQUEST, SIGNAL),
        ).rejects.toMatchObject({ code: 'unauthorized', retryable: false });
    });

    it('refuses malformed and non-JSON responses instead of guessing', async () => {
        const malformed = provider({
            'TIME_SERIES_DAILY:RELIANCE.BSE': JSON.stringify({ 'Time Series (Daily)': 'nope' }),
        });
        await expect(
            requireCapability(malformed, 'historicalBars').getHistoricalBars(BARS_REQUEST, SIGNAL),
        ).rejects.toThrow(MarketDataProviderError);
        const notJson = provider({ 'TIME_SERIES_DAILY:RELIANCE.BSE': 'not json at all' });
        await expect(
            requireCapability(notJson, 'historicalBars').getHistoricalBars(BARS_REQUEST, SIGNAL),
        ).rejects.toThrow(MarketDataProviderError);
    });
});
