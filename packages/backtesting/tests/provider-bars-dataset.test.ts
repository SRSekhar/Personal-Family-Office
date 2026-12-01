import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';
import { nseBhavcopyAvailableAt } from '@pfo/market-data';
import type { HistoricalBar } from '@pfo/market-data';

import { validateHistoricalDataset } from '../src/market-data-validation.js';
import { verifyDatasetContentDigest } from '../src/dataset-content-digest.js';
import type { ProviderBarsDatasetInput } from '../src/provider-bars-dataset.js';
import { providerBarsToBacktestDataset } from '../src/provider-bars-dataset.js';

/**
 * Bars below carry the real NSE-published values for RELIANCE on
 * 26–27 Nov 2026 (sec_bhavdata_full, verified live 2026-11-30);
 * the market-data package tests prove the provider produces exactly
 * these bars from the file. Raw-file digests are computed here from
 * the fixture text, not asserted as magic constants.
 */
const bar26: HistoricalBar = {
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
};

const bar27: HistoricalBar = {
    ...bar26,
    startAt: '2026-11-27T03:45:00.000Z',
    endAt: '2026-11-27T10:00:00.000Z',
    open: 1393.8,
    high: 1398,
    low: 1373.1,
    close: 1382.6,
    volume: 12173225,
};

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function input(overrides: Partial<ProviderBarsDatasetInput> = {}): ProviderBarsDatasetInput {
    return {
        id: 'nse-bhavcopy-RELIANCE-2026-11-26-27',
        version: 1,
        instrument: {
            instrumentId: 'RELIANCE',
            name: 'Reliance Industries Limited',
            currency: Currency.INR,
            symbol: 'RELIANCE',
            exchange: 'NSE',
            isin: 'INE002A01018',
        },
        bars: [bar26, bar27],
        coverage: {
            startAt: '2026-11-26T03:45:00.000Z',
            endAt: '2026-11-27T10:00:00.000Z',
            expectedBarEndAt: ['2026-11-26T10:00:00.000Z', '2026-11-27T10:00:00.000Z'],
        },
        recordedAt: '2026-11-30T00:00:00.000Z',
        retrievedAt: '2026-11-30T00:00:00.000Z',
        source: {
            kind: 'exchange',
            name: 'NSE bhavcopy (nsearchives.nseindia.com)',
            licenseName:
                'NSE Terms of Use — personal, non-commercial use with attribution; redistribution and automated collection require prior written permission',
            licenseStatus: 'restricted',
            termsUrl: 'https://betanseapi.nseindia.com/static/nse-terms-of-use',
            attributionText:
                'Data: National Stock Exchange of India Ltd (NSE), nsearchives.nseindia.com',
            pointInTimeStatus: 'per-observation',
            pointInTimeLimitation:
                'Availability bound: 00:00 Asia/Kolkata the calendar day after each session (NSE publishes the bhavcopy on the evening of the session).',
        },
        rawFileDigests: [
            { date: '2026-11-26', sha256: sha256Hex('bhavcopy-2026-11-26') },
            { date: '2026-11-27', sha256: sha256Hex('bhavcopy-2026-11-27') },
        ],
        availableAtForBar: (bar) => nseBhavcopyAvailableAt(bar.endAt.slice(0, 10)),
        ...overrides,
    };
}

describe('provider bars to backtest dataset', () => {
    it('builds a validated dataset with digests and conservative availability bounds', () => {
        const dataset = providerBarsToBacktestDataset(input());
        expect(dataset.bars).toHaveLength(2);
        expect(dataset.coverage.status).toBe('complete');
        expect(dataset.interval).toBe('1d');
        expect(dataset.adjustmentBasis).toBe('unadjusted');
        expect(dataset.source.licenseStatus).toBe('restricted');
        expect(dataset.source.contentDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(dataset.contentDigest).toMatch(/^[0-9a-f]{64}$/);
        // Availability is the documented next-midnight-IST bound, never the bar end.
        expect(dataset.bars[0]?.availableAt).toBe('2026-11-27T18:30:00.000Z');
        expect(dataset.bars[1]?.availableAt).toBe('2026-11-28T18:30:00.000Z');
        expect(dataset.bars[0]?.recordedAt).toBe('2026-11-30T00:00:00.000Z');
        expect(verifyDatasetContentDigest(dataset).ok).toBe(true);
        const report = validateHistoricalDataset(dataset, { asOf: '2026-11-30T00:00:00.000Z' });
        expect(report.valid).toBe(true);
        expect(report.missingSessions).toEqual([]);
    });

    it('marks a dataset partial when a session is missing, and the gate still sees the gap', () => {
        const dataset = providerBarsToBacktestDataset(input({ bars: [bar26] }));
        expect(dataset.coverage.status).toBe('partial');
        expect(dataset.bars).toHaveLength(1);
        const report = validateHistoricalDataset(dataset, { asOf: '2026-11-30T00:00:00.000Z' });
        expect(report.missingSessions).toEqual(['2026-11-27T10:00:00.000Z']);
    });

    it('fails closed on mixed bases, unknown basis, non-daily bars, empty bars and missing provenance', () => {
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [bar26, { ...bar27, adjustmentBasis: 'split-adjusted' }],
                }),
            ),
        ).toThrow(/one adjustment basis/i);
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [bar26, { ...bar27, adjustmentBasis: 'unknown' }],
                }),
            ),
        ).toThrow(/one adjustment basis/i);
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [{ ...bar26, adjustmentBasis: 'unknown' }, bar27],
                }),
            ),
        ).toThrow(/known adjustment basis/i);
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [{ ...bar26, interval: '1h' }, bar27],
                }),
            ),
        ).toThrow(/daily/i);
        expect(() => providerBarsToBacktestDataset(input({ bars: [] }))).toThrow(
            /at least one bar/i,
        );
        expect(() => providerBarsToBacktestDataset(input({ rawFileDigests: [] }))).toThrow(
            /raw file digest/i,
        );
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    rawFileDigests: [{ date: '2026-11-26', sha256: 'not-a-digest' }],
                }),
            ),
        ).toThrow(/SHA-256/i);
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [
                        bar26,
                        {
                            ...bar27,
                            startAt: '2026-11-26T03:46:00.000Z',
                            endAt: '2026-11-26T10:00:00.000Z',
                        },
                    ],
                }),
            ),
        ).toThrow(/duplicate session/i);
        expect(() =>
            providerBarsToBacktestDataset(
                input({
                    bars: [{ ...bar27, instrumentId: 'INFY' }, bar26],
                }),
            ),
        ).toThrow(/another instrument/i);
    });

    it('refuses per-observation status without an availability function', () => {
        const { availableAtForBar: _unused, ...withoutAvailability } = input();
        expect(() => providerBarsToBacktestDataset(withoutAvailability)).toThrow(/no availableAt/i);
    });

    it('records the raw-file digest scheme deterministically regardless of input order', () => {
        const forward = providerBarsToBacktestDataset(input());
        const reversed = providerBarsToBacktestDataset(
            input({
                rawFileDigests: [
                    { date: '2026-11-27', sha256: sha256Hex('bhavcopy-2026-11-27') },
                    { date: '2026-11-26', sha256: sha256Hex('bhavcopy-2026-11-26') },
                ],
            }),
        );
        expect(reversed.source.contentDigest).toBe(forward.source.contentDigest);
        expect(reversed.contentDigest).toBe(forward.contentDigest);
    });
});
