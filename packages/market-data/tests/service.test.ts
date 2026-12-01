import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type { HistoricalBar, MarketDataResult } from '../src/contracts.js';
import { MarketDataProviderError } from '../src/execution.js';
import type { MarketDataProvider } from '../src/provider.js';
import { createMarketDataProviderRegistry } from '../src/registry.js';
import { createMarketDataService } from '../src/service.js';
import type { MarketDataService } from '../src/service.js';

// Fake providers: one with bars only, one with quotes only, one
// that always fails identity. Switching between them must change
// nothing in the calling code — only the selected provider id.

const INSTRUMENT = {
    instrumentId: 'RELIANCE',
    name: 'Reliance Industries Limited',
    currency: Currency.INR,
    symbol: 'RELIANCE',
    exchange: 'BSE',
};

function bar(endAt: string, close: number): HistoricalBar {
    return {
        instrumentId: 'RELIANCE',
        providerInstrumentId: 'RELIANCE.BSE',
        interval: '1d',
        startAt: endAt.replace('T10:00:00.000Z', 'T03:45:00.000Z'),
        endAt,
        open: close,
        high: close,
        low: close,
        close,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
    };
}

function fakeProvider(
    id: string,
    capabilityNames: MarketDataProvider['descriptor']['capabilities'],
    capabilities: Partial<MarketDataProvider>,
): MarketDataProvider {
    return {
        descriptor: {
            id,
            name: `Fake ${id}`,
            version: '1.0.0',
            documentationUrl: 'https://example.invalid/docs',
            termsUrl: 'https://example.invalid/terms',
            licenseName: 'Fake test licence',
            attributionText: `Fake ${id}`,
            capabilities: capabilityNames,
        },
        ...capabilities,
    };
}

const SIGNAL = new AbortController().signal;

function service(): MarketDataService {
    const registry = createMarketDataProviderRegistry();
    const barsProvider = fakeProvider('bars-only', ['instrument-identity', 'historical-bars'], {
        historicalBars: {
            getHistoricalBars(
                _request,
                _signal,
            ): Promise<MarketDataResult<readonly HistoricalBar[]>> {
                return Promise.resolve({
                    data: [
                        bar('2026-11-26T10:00:00.000Z', 100),
                        bar('2026-11-27T10:00:00.000Z', 110),
                    ],
                    source: {
                        providerId: 'bars-only',
                        providerName: 'Fake bars-only',
                        providerVersion: '1.0.0',
                        licenseName: 'Fake test licence',
                        termsUrl: 'https://example.invalid/terms',
                        attributionText: 'Fake bars-only',
                        retrievedAt: '2026-11-30T00:00:00.000Z',
                        marketTimeZone: 'Asia/Kolkata',
                        delay: { kind: 'end-of-day' },
                        freshness: 'unknown',
                        coverage: { status: 'complete' },
                        pointInTime: { guaranteed: false },
                    },
                });
            },
        },
        instrumentIdentity: {
            resolveInstrument(request, _signal) {
                return Promise.resolve({
                    data: [
                        {
                            instrumentId: request.instrument.instrumentId,
                            providerInstrumentId: 'RELIANCE.BSE',
                            name: 'Reliance Industries Limited',
                            currency: Currency.INR,
                            symbol: 'RELIANCE',
                            exchange: 'BSE',
                            match: 'exact',
                        },
                    ],
                    source: {
                        providerId: 'bars-only',
                        providerName: 'Fake bars-only',
                        providerVersion: '1.0.0',
                        licenseName: 'Fake test licence',
                        termsUrl: 'https://example.invalid/terms',
                        attributionText: 'Fake bars-only',
                        retrievedAt: '2026-11-30T00:00:00.000Z',
                        marketTimeZone: 'Asia/Kolkata',
                        delay: { kind: 'end-of-day' },
                        freshness: 'unknown',
                        coverage: { status: 'complete' },
                        pointInTime: { guaranteed: false },
                    },
                });
            },
        },
    });
    const quotesProvider = fakeProvider('quotes-only', ['quotes'], {
        quotes: {
            getQuote(request, _signal) {
                return Promise.resolve({
                    data: {
                        instrumentId: request.instrument.instrumentId,
                        providerInstrumentId: 'RELIANCE.BSE',
                        price: { amount: 110, currency: Currency.INR },
                        quotedAt: '2026-11-27T10:00:00.000Z',
                        marketTimeZone: 'Asia/Kolkata',
                        session: 'closed',
                    },
                    source: {
                        providerId: 'quotes-only',
                        providerName: 'Fake quotes-only',
                        providerVersion: '1.0.0',
                        licenseName: 'Fake test licence',
                        termsUrl: 'https://example.invalid/terms',
                        attributionText: 'Fake quotes-only',
                        retrievedAt: '2026-11-30T00:00:00.000Z',
                        marketTimeZone: 'Asia/Kolkata',
                        delay: { kind: 'end-of-day' },
                        freshness: 'unknown',
                        coverage: { status: 'complete' },
                        pointInTime: { guaranteed: false },
                    },
                });
            },
        },
    });
    const failingProvider = fakeProvider('failing-identity', ['instrument-identity'], {
        instrumentIdentity: {
            resolveInstrument(): Promise<never> {
                return Promise.reject(new MarketDataProviderError('unavailable'));
            },
        },
    });
    registry.register(barsProvider);
    registry.register(quotesProvider);
    registry.register(failingProvider);
    return createMarketDataService(registry);
}

const BARS_REQUEST = {
    instrument: INSTRUMENT,
    interval: '1d' as const,
    from: '2026-11-26T00:00:00.000Z',
    to: '2026-11-27T23:59:59.000Z',
    knownAtOrBefore: '2026-11-30T00:00:00.000Z',
    adjustmentBasis: 'unadjusted' as const,
};

describe('market-data service', () => {
    it('refuses every call until a provider is selected', async () => {
        const created = service();
        expect(created.providerId).toBeUndefined();
        expect(created.listProviders()).toHaveLength(3);
        await expect(created.getHistoricalBars(BARS_REQUEST, SIGNAL)).rejects.toThrow(
            /no market-data provider is selected/i,
        );
    });

    it('routes calls to the selected provider and refuses unimplemented capabilities', async () => {
        const created = service().useProvider('bars-only');
        expect(created.providerId).toBe('bars-only');
        const bars = await created.getHistoricalBars(BARS_REQUEST, SIGNAL);
        expect(bars.data).toHaveLength(2);
        expect(bars.source.providerId).toBe('bars-only');
        // The selected provider has no quotes capability: no
        // silent fallback to the quotes provider.
        await expect(created.getQuote({ instrument: INSTRUMENT }, SIGNAL)).rejects.toMatchObject({
            code: 'unsupported',
        });
        const quotes = service().useProvider('quotes-only');
        const quote = await quotes.getQuote({ instrument: INSTRUMENT }, SIGNAL);
        expect(quote.data.price.amount).toBe(110);
        expect(quote.source.providerId).toBe('quotes-only');
    });

    it('switching provider is immutable and unknown ids are refused', () => {
        const created = service();
        const bound = created.useProvider('bars-only');
        expect(created.providerId).toBeUndefined();
        expect(bound.providerId).toBe('bars-only');
        expect(() => created.useProvider('no-such-provider')).toThrow(/no market-data provider/i);
        const emptyRegistry = createMarketDataProviderRegistry();
        expect(() =>
            createMarketDataService(emptyRegistry, {
                defaultProviderId: 'no-such-provider',
            }),
        ).toThrow(/no market-data provider/i);
    });

    it('checks returned bars and reports gaps against the expected schedule', async () => {
        const created = service().useProvider('bars-only');
        const checked = await created.getHistoricalBarsWithChecks(BARS_REQUEST, SIGNAL, {
            expectedSessionEnds: [
                '2026-11-26T10:00:00.000Z',
                '2026-11-27T10:00:00.000Z',
                '2026-11-30T10:00:00.000Z',
            ],
            // asOf is after the 30-Nov session end, so that session
            // is expected and reported missing.
            asOf: '2026-11-30T12:00:00.000Z',
        });
        expect(checked.quality.valid).toBe(true);
        expect(checked.quality.checkedBars).toBe(2);
        expect(checked.freshness?.upToDate).toBe(false);
        expect(checked.freshness?.missingSessions).toEqual(['2026-11-30T10:00:00.000Z']);
        const complete = await created.getHistoricalBarsWithChecks(BARS_REQUEST, SIGNAL, {
            expectedSessionEnds: ['2026-11-26T10:00:00.000Z', '2026-11-27T10:00:00.000Z'],
            asOf: '2026-11-27T12:00:00.000Z',
        });
        expect(complete.freshness?.upToDate).toBe(true);
    });

    it('searches identity across providers and reports failures without dropping the rest', async () => {
        const created = service();
        const found = await created.searchInstruments({ instrument: INSTRUMENT }, SIGNAL);
        expect(found.candidates).toHaveLength(1);
        expect(found.candidates[0]?.providerId).toBe('bars-only');
        expect(found.failures).toEqual([{ providerId: 'failing-identity', code: 'unavailable' }]);
    });
});
