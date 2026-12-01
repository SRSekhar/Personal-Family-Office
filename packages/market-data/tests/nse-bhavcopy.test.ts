import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import { MarketDataProviderError } from '../src/execution.js';
import {
    NSE_BHAVCOPY_DESCRIPTOR,
    NSE_BHAVCOPY_POINT_IN_TIME_LIMITATION,
    createNseBhavcopyProvider,
    nseBhavcopyAvailableAt,
    nseBhavcopyUrlForDate,
    nseSessionWindowForDate,
    parseNseBhavcopyCsv,
    parseNseEquityListCsv,
} from '../src/nse-bhavcopy.js';
import { validateMarketDataProvider } from '../src/provider.js';
import type { MarketDataHttpTransport } from '../src/transport.js';
import {
    NSE_BHAVCOPY_2026_11_26,
    NSE_BHAVCOPY_2026_11_27,
    NSE_EQUITY_LIST_EXCERPT,
} from './fixtures/nse-bhavcopy.js';

const RELIANCE = {
    instrumentId: 'RELIANCE',
    name: 'Reliance Industries Limited',
    currency: Currency.INR,
    symbol: 'RELIANCE',
    exchange: 'NSE',
    isin: 'INE002A01018',
};

function stubTransport(files: Readonly<Record<string, string>>): MarketDataHttpTransport {
    return {
        fetchText(url: string, signal: AbortSignal): Promise<{ status: number; body: string }> {
            if (signal.aborted) {
                return Promise.reject(new MarketDataProviderError('cancelled'));
            }
            const body = files[url];
            if (body === undefined) {
                return Promise.reject(new MarketDataProviderError('not-found'));
            }
            return Promise.resolve({ status: 200, body });
        },
    };
}

const bhavcopyFiles: Record<string, string> = {
    [nseBhavcopyUrlForDate({ year: 2026, month: 11, day: 27 })]: NSE_BHAVCOPY_2026_11_27,
    [nseBhavcopyUrlForDate({ year: 2026, month: 11, day: 26 })]: NSE_BHAVCOPY_2026_11_26,
};

describe('NSE bhavcopy file parsing', () => {
    it('parses the real 27-Nov-2026 bhavcopy excerpt', () => {
        const parsed = parseNseBhavcopyCsv(NSE_BHAVCOPY_2026_11_27);
        expect(parsed.date).toBe('2026-11-27');
        expect(parsed.rows).toHaveLength(4);
        const reliance = parsed.rows[0] as (typeof parsed.rows)[number];
        expect(reliance.symbol).toBe('RELIANCE');
        expect(reliance.series).toBe('EQ');
        expect(reliance.open).toBe(1393.8);
        expect(reliance.high).toBe(1398);
        expect(reliance.low).toBe(1373.1);
        expect(reliance.close).toBe(1382.6);
        expect(reliance.volume).toBe(12173225);
        expect(reliance.deliveryQty).toBe(6663541);
        expect(reliance.deliveryPer).toBe(54.74);
        // A `-` delivery field means absent, never zero.
        expect(parsed.rows[3]?.deliveryQty).toBeUndefined();
        expect(parsed.rows[3]?.deliveryPer).toBeUndefined();
    });

    it('rejects a changed header, mixed dates and malformed numbers instead of guessing', () => {
        expect(() => parseNseBhavcopyCsv('SYMBOL,SERIES\nRELIANCE,EQ')).toThrow(/header/i);
        expect(() =>
            parseNseBhavcopyCsv(
                NSE_BHAVCOPY_2026_11_27 +
                    '\nRELIANCE, EQ, 28-Nov-2026, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1',
            ),
        ).toThrow(/one session/i);
        expect(() =>
            parseNseBhavcopyCsv(NSE_BHAVCOPY_2026_11_27.replace('1393.80', 'not-a-price')),
        ).toThrow(/not a finite number/i);
        expect(() => parseNseBhavcopyCsv('')).toThrow(/empty/i);
    });

    it('parses the real securities-list excerpt with names, ISINs and market lots', () => {
        const rows = parseNseEquityListCsv(NSE_EQUITY_LIST_EXCERPT);
        expect(rows).toHaveLength(4);
        expect(rows[0]).toEqual({
            symbol: 'RELIANCE',
            companyName: 'Reliance Industries Limited',
            series: 'EQ',
            listingDate: '1995-11-29',
            paidUpValue: 10,
            marketLot: 1,
            isin: 'INE002A01018',
            faceValue: 10,
        });
        expect(() => parseNseEquityListCsv('SYMBOL,NAME\nRELIANCE,X')).toThrow(/header/i);
    });

    it('builds the documented archive URL and session window', () => {
        expect(nseBhavcopyUrlForDate({ year: 2026, month: 11, day: 27 })).toBe(
            'https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_27112026.csv',
        );
        expect(nseSessionWindowForDate('2026-11-27')).toEqual({
            startAt: '2026-11-27T03:45:00.000Z',
            endAt: '2026-11-27T10:00:00.000Z',
        });
        // Availability bound: 00:00 Asia/Kolkata the day after the session.
        expect(nseBhavcopyAvailableAt('2026-11-27')).toBe('2026-11-28T18:30:00.000Z');
    });
});

describe('NSE bhavcopy provider', () => {
    const signal = AbortSignal.timeout(5000);

    it('passes provider conformance validation with its declared capabilities', () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-27T12:00:00.000Z',
        });
        expect(() => {
            validateMarketDataProvider(provider);
        }).not.toThrow();
        expect(provider.descriptor).toBe(NSE_BHAVCOPY_DESCRIPTOR);
        expect(provider.descriptor.capabilities).toEqual([
            'instrument-identity',
            'quotes',
            'historical-bars',
        ]);
        expect(provider.fundamentals).toBeUndefined();
        expect(provider.corporateActions).toBeUndefined();
    });

    it('resolves RELIANCE from the securities list with its real name and ISIN', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport({
                'https://archives.nseindia.com/content/equities/EQUITY_L.csv':
                    NSE_EQUITY_LIST_EXCERPT,
            }),
            now: () => '2026-11-30T00:00:00.000Z',
        });
        const result = await provider.instrumentIdentity?.resolveInstrument(
            { instrument: RELIANCE },
            signal,
        );
        expect(result?.data).toHaveLength(1);
        expect(result?.data[0]).toEqual({
            instrumentId: 'RELIANCE',
            providerInstrumentId: 'RELIANCE',
            name: 'Reliance Industries Limited',
            currency: Currency.INR,
            symbol: 'RELIANCE',
            exchange: 'NSE',
            isin: 'INE002A01018',
            match: 'exact',
        });
        expect(result?.source.providerId).toBe('nse-bhavcopy');
        expect(result?.source.pointInTime.guaranteed).toBe(false);
    });

    it('returns no candidate for an unknown symbol and resolves by ISIN', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport({
                'https://archives.nseindia.com/content/equities/EQUITY_L.csv':
                    NSE_EQUITY_LIST_EXCERPT,
            }),
            now: () => '2026-11-30T00:00:00.000Z',
        });
        const unknown = await provider.instrumentIdentity?.resolveInstrument(
            { instrument: { ...RELIANCE, instrumentId: 'NOPE', symbol: 'NOPE', isin: undefined } },
            signal,
        );
        expect(unknown?.data).toEqual([]);
        const byIsin = await provider.instrumentIdentity?.resolveInstrument(
            { instrument: { ...RELIANCE, symbol: 'WRONGSYMBOL', isin: 'INE009A01021' } },
            signal,
        );
        expect(byIsin?.data).toHaveLength(1);
        expect(byIsin?.data[0]?.symbol).toBe('INFY');
        expect(byIsin?.data[0]?.match).toBe('candidate');
    });

    it('returns the latest end-of-day close as a quote, fresh today and stale after the weekend', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-27T12:00:00.000Z',
        });
        const quote = await provider.quotes?.getQuote({ instrument: RELIANCE }, signal);
        expect(quote?.data.price.amount).toBe(1382.6);
        expect(quote?.data.price.currency).toBe(Currency.INR);
        expect(quote?.data.quotedAt).toBe('2026-11-27T10:00:00.000Z');
        expect(quote?.data.session).toBe('closed');
        expect(quote?.source.delay.kind).toBe('end-of-day');
        expect(quote?.source.freshness).toBe('fresh');

        const weekend = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-28T12:00:00.000Z',
        });
        const stale = await weekend.quotes?.getQuote({ instrument: RELIANCE }, signal);
        expect(stale?.data.price.amount).toBe(1382.6);
        expect(stale?.source.freshness).toBe('stale');
    });

    it('returns daily bars with provenance and a point-in-time guarantee only past the availability bound', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-30T00:00:00.000Z',
        });
        const result = await provider.historicalBars?.getHistoricalBars(
            {
                instrument: RELIANCE,
                interval: '1d',
                from: '2026-11-26T00:00:00.000Z',
                to: '2026-11-27T23:59:59.999Z',
                knownAtOrBefore: '2026-11-30T00:00:00.000Z',
                adjustmentBasis: 'unadjusted',
            },
            signal,
        );
        expect(result?.data).toHaveLength(2);
        expect(result?.data[0]).toEqual({
            instrumentId: 'RELIANCE',
            providerInstrumentId: 'RELIANCE',
            interval: '1d',
            startAt: '2026-11-26T03:45:00.000Z',
            endAt: '2026-11-26T10:00:00.000Z',
            open: 1371.1,
            high: 1401.7,
            low: 1361.8,
            close: 1396.2,
            currency: Currency.INR,
            volume: 20028816,
            adjustmentBasis: 'unadjusted',
            marketTimeZone: 'Asia/Kolkata',
        });
        expect(result?.data[1]?.close).toBe(1382.6);
        expect(result?.source.coverage.status).toBe('complete');
        expect(result?.source.pointInTime.guaranteed).toBe(true);
        expect(result?.source.pointInTime.requestedKnownAtOrBefore).toBe(
            '2026-11-30T00:00:00.000Z',
        );
        expect(result?.source.pointInTime.limitation).toBe(NSE_BHAVCOPY_POINT_IN_TIME_LIMITATION);

        const early = await provider.historicalBars?.getHistoricalBars(
            {
                instrument: RELIANCE,
                interval: '1d',
                from: '2026-11-26T00:00:00.000Z',
                to: '2026-11-27T23:59:59.999Z',
                knownAtOrBefore: '2026-11-27T12:00:00.000Z',
                adjustmentBasis: 'unadjusted',
            },
            signal,
        );
        expect(early?.source.pointInTime.guaranteed).toBe(false);
    });

    it('reports a partial range over a weekend without synthesising sessions', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-30T00:00:00.000Z',
        });
        const result = await provider.historicalBars?.getHistoricalBars(
            {
                instrument: RELIANCE,
                interval: '1d',
                from: '2026-11-27T00:00:00.000Z',
                to: '2026-11-29T23:59:59.999Z',
                knownAtOrBefore: '2026-11-30T00:00:00.000Z',
                adjustmentBasis: 'unadjusted',
            },
            signal,
        );
        expect(result?.data).toHaveLength(1);
        expect(result?.source.coverage.status).toBe('partial');
        expect(result?.source.coverage.details).toContain('2026-11-28');
        expect(result?.source.coverage.details).toContain('2026-11-29');
        expect(result?.source.coverage.details).toContain('no session was synthesised');
    });

    it('fails closed on unsupported intervals, non-NSE requests and empty ranges', async () => {
        const provider = createNseBhavcopyProvider({
            transport: stubTransport(bhavcopyFiles),
            now: () => '2026-11-30T00:00:00.000Z',
        });
        await expect(
            provider.historicalBars?.getHistoricalBars(
                {
                    instrument: RELIANCE,
                    interval: '1h',
                    from: '2026-11-26T00:00:00.000Z',
                    to: '2026-11-27T00:00:00.000Z',
                    knownAtOrBefore: '2026-11-30T00:00:00.000Z',
                    adjustmentBasis: 'unadjusted',
                },
                signal,
            ),
        ).rejects.toMatchObject({ code: 'unsupported' });
        await expect(
            provider.historicalBars?.getHistoricalBars(
                {
                    instrument: { ...RELIANCE, exchange: 'BSE' },
                    interval: '1d',
                    from: '2026-11-26T00:00:00.000Z',
                    to: '2026-11-27T00:00:00.000Z',
                    knownAtOrBefore: '2026-11-30T00:00:00.000Z',
                    adjustmentBasis: 'unadjusted',
                },
                signal,
            ),
        ).rejects.toMatchObject({ code: 'invalid-request' });
        await expect(
            provider.historicalBars?.getHistoricalBars(
                {
                    instrument: { ...RELIANCE, symbol: 'NOPE' },
                    interval: '1d',
                    from: '2026-11-26T00:00:00.000Z',
                    to: '2026-11-27T00:00:00.000Z',
                    knownAtOrBefore: '2026-11-30T00:00:00.000Z',
                    adjustmentBasis: 'unadjusted',
                },
                signal,
            ),
        ).rejects.toMatchObject({ code: 'not-found' });
        await expect(
            provider.quotes?.getQuote({ instrument: { ...RELIANCE, symbol: '' } }, signal),
        ).rejects.toMatchObject({ code: 'invalid-request' });
    });

    it('maps provider failures to error codes and refuses malformed file bodies', async () => {
        const rateLimited: MarketDataHttpTransport = {
            fetchText(): Promise<never> {
                return Promise.reject(new MarketDataProviderError('rate-limited'));
            },
        };
        const provider = createNseBhavcopyProvider({
            transport: rateLimited,
            now: () => '2026-11-30T00:00:00.000Z',
        });
        await expect(
            provider.quotes?.getQuote({ instrument: RELIANCE }, signal),
        ).rejects.toMatchObject({ code: 'rate-limited', retryable: true });

        const malformed = createNseBhavcopyProvider({
            transport: stubTransport({
                [nseBhavcopyUrlForDate({ year: 2026, month: 11, day: 27 })]:
                    'SYMBOL,SERIES\nRELIANCE,EQ',
            }),
            now: () => '2026-11-27T12:00:00.000Z',
        });
        await expect(
            malformed.quotes?.getQuote({ instrument: RELIANCE }, signal),
        ).rejects.toMatchObject({ code: 'unknown' });
    });
});
