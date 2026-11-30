import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { BacktestDataset } from '../src/contracts.js';
import {
    validateDatasetSetConsistency,
    validateHistoricalDataset
} from '../src/market-data-validation.js';

const AS_OF = '2026-01-03T00:00:00.000Z';
const digest = 'a'.repeat(64);

function makeDataset(overrides?: Partial<BacktestDataset>): BacktestDataset {
    const base: BacktestDataset = {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source: {
            kind: 'user-supplied',
            name: 'Synthetic fixture',
            licenseName: 'Synthetic fixture terms',
            licenseStatus: 'reviewed',
            attributionText: 'Synthetic test data; not live market data.',
            retrievedAt: '2026-01-01T00:00:00.000Z',
            contentDigest: digest,
            licenseReviewedAt: '2026-01-01T00:00:00.000Z',
            pointInTimeStatus: 'per-observation'
        },
        contentDigest: digest,
        recordedAt: '2026-01-02T12:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-02T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
        },
        bars: [
            {
                instrumentId: 'instrument-1', interval: '1d', startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z',
                open: 100, high: 110, low: 95, close: 105, currency: Currency.INR, volume: 1000, adjustmentBasis: 'unadjusted',
                marketTimeZone: 'Asia/Kolkata', availableAt: '2026-01-01T10:05:00.000Z', recordedAt: '2026-01-01T11:00:00.000Z'
            },
            {
                instrumentId: 'instrument-1', interval: '1d', startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z',
                open: 110, high: 120, low: 108, close: 115, currency: Currency.INR, volume: 1200, adjustmentBasis: 'unadjusted',
                marketTimeZone: 'Asia/Kolkata', availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
            }
        ]
    };
    return { ...base, ...overrides };
}

function codes(report: ReturnType<typeof validateHistoricalDataset>): string[] {
    return report.defects.map((item) => item.code);
}

describe('historical-data validation hardening', () => {
    it('accepts a complete synthetic dataset with no defects', () => {
        const report = validateHistoricalDataset(makeDataset(), { asOf: AS_OF });
        expect(report.valid).toBe(true);
        expect(report.defects).toHaveLength(0);
        expect(report.expectedSessionCount).toBe(2);
        expect(report.observedSessionCount).toBe(2);
        expect(report.missingSessions).toEqual([]);
        expect(report.duplicateSessions).toEqual([]);
        expect(report.unexpectedSessions).toEqual([]);
        expect(report.summary).toMatch(/No prices or sessions were synthesized/iu);
    });

    it('detects duplicate sessions and never deduplicates them silently', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const report = validateHistoricalDataset({ ...dataset, bars: [firstBar, firstBar, dataset.bars[1] as never] }, { asOf: AS_OF });
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('duplicate-session');
        expect(report.duplicateSessions).toContain('2026-01-01T10:00:00.000Z');
        expect(report.defects.find((item) => item.code === 'duplicate-session')?.message).toMatch(/never deduplicated/iu);
    });

    it('detects a missing session for complete coverage and lists it with a reason', () => {
        const dataset = makeDataset();
        const report = validateHistoricalDataset({ ...dataset, bars: dataset.bars.slice(0, 1) }, { asOf: AS_OF });
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('missing-session');
        expect(report.missingSessions).toEqual(['2026-01-02T10:00:00.000Z']);
        const missing = report.defects.find((item) => item.code === 'missing-session');
        expect(missing?.severity).toBe('error');
        expect(missing?.expectedSessionEndAt).toBe('2026-01-02T10:00:00.000Z');
        expect(missing?.message).toMatch(/no price or session was synthesized/iu);
        expect(codes(report)).toContain('incomplete-coverage');
        // The report never fills the gap: it carries no bars at all.
        expect(report).not.toHaveProperty('bars');
        expect(report).not.toHaveProperty('filledDataset');
    });

    it('treats a missing session as a warning, not an error, when coverage is partial', () => {
        const dataset = makeDataset();
        const report = validateHistoricalDataset({
            ...dataset,
            coverage: { ...dataset.coverage, status: 'partial' },
            bars: dataset.bars.slice(0, 1)
        }, { asOf: AS_OF });
        expect(report.missingSessions).toEqual(['2026-01-02T10:00:00.000Z']);
        expect(report.defects.find((item) => item.code === 'missing-session')?.severity).toBe('warning');
        expect(codes(report)).toContain('incomplete-coverage');
    });

    it('detects invalid OHLC relationships and non-positive prices', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, high: 90 }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-ohlc');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, low: 130 }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-ohlc');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, open: 0 }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-ohlc');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, close: Number.NaN }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-ohlc');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, high: 90, low: 100 }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-ohlc');
    });

    it('detects an invalid bar window and invalid volume', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, endAt: firstBar.startAt }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-bar-window');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, volume: -5 }, dataset.bars[1] as never] }, { asOf: AS_OF }
        ))).toContain('invalid-volume');
    });

    it('detects instrument, currency, interval, adjustment-basis and timezone mismatch', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const secondBar = dataset.bars[1] as never;
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, instrumentId: 'instrument-2' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('instrument-mismatch');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, currency: Currency.USD }, secondBar] }, { asOf: AS_OF }
        ))).toContain('currency-mismatch');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, interval: '1h' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('interval-mismatch');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, adjustmentBasis: 'split-adjusted' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('adjustment-basis-mismatch');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, marketTimeZone: 'UTC' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('timezone-mismatch');
    });

    it('detects future-dated bars and a future-dated dataset recording', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const future = validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, endAt: '2026-01-05T10:00:00.000Z' }, dataset.bars[1] as never] }, { asOf: AS_OF }
        );
        expect(codes(future)).toContain('future-dated-data');
        const recordedFuture = validateHistoricalDataset({ ...dataset, recordedAt: '2026-01-04T00:00:00.000Z' }, { asOf: AS_OF });
        expect(codes(recordedFuture)).toContain('future-dated-data');
    });

    it('detects incomplete coverage: bars outside the window and an inverted window', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, endAt: '2025-12-30T10:00:00.000Z', startAt: '2025-12-30T00:00:00.000Z' }, dataset.bars[1] as never] },
            { asOf: AS_OF }
        ))).toContain('bar-outside-coverage');
        expect(codes(validateHistoricalDataset(
            { ...dataset, coverage: { ...dataset.coverage, startAt: '2026-01-02T23:59:59.000Z', endAt: '2025-12-31T00:00:00.000Z' } },
            { asOf: AS_OF }
        ))).toContain('invalid-coverage-window');
        const partial = validateHistoricalDataset(
            { ...dataset, coverage: { ...dataset.coverage, status: 'unknown' } }, { asOf: AS_OF }
        );
        expect(partial.valid).toBe(true);
        expect(codes(partial)).toContain('incomplete-coverage');
        expect(partial.defects.find((item) => item.code === 'incomplete-coverage')?.severity).toBe('warning');
    });

    it('detects unsorted bars and bars outside the expected schedule', () => {
        const dataset = makeDataset();
        expect(codes(validateHistoricalDataset({ ...dataset, bars: [...dataset.bars].reverse() }, { asOf: AS_OF })))
            .toContain('unsorted-bars');
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const unexpected = validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, startAt: '2026-01-03T00:00:00.000Z', endAt: '2026-01-03T10:00:00.000Z' }, dataset.bars[1] as never] },
            { asOf: AS_OF }
        );
        expect(codes(unexpected)).toContain('unexpected-session');
        expect(unexpected.unexpectedSessions).toContain('2026-01-03T10:00:00.000Z');
    });

    it('never substitutes availability: missing, early and pre-recorded availability are defects', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const secondBar = dataset.bars[1] as never;
        const { availableAt: _availableAt, ...withoutAvailability } = firstBar;
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [withoutAvailability, secondBar] }, { asOf: AS_OF }
        ))).toContain('missing-availability');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, availableAt: '2026-01-01T09:00:00.000Z' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('availability-before-bar-end');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, availableAt: '2026-01-01T12:00:00.000Z', recordedAt: '2026-01-01T11:00:00.000Z' }, secondBar] },
            { asOf: AS_OF }
        ))).toContain('recorded-before-available');
        expect(codes(validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, recordedAt: '2026-01-03T00:00:00.000Z' }, secondBar] }, { asOf: AS_OF }
        ))).toContain('recorded-after-dataset');
    });

    it('records the strict contract failure as a contract-violation defect', () => {
        const report = validateHistoricalDataset({ ...makeDataset(), contentDigest: 'not-a-digest' }, { asOf: AS_OF });
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('contract-violation');
    });

    it('reports malformed and empty datasets without throwing', () => {
        const malformed = validateHistoricalDataset(null as unknown as BacktestDataset, { asOf: AS_OF });
        expect(malformed.valid).toBe(false);
        expect(codes(malformed)).toContain('malformed-dataset');
        const empty = validateHistoricalDataset({ ...makeDataset(), bars: [] }, { asOf: AS_OF });
        expect(empty.valid).toBe(false);
        expect(codes(empty)).toContain('empty-dataset');
    });

    it('rejects an invalid expected schedule and a malformed reference time', () => {
        const dataset = makeDataset();
        const duplicated = validateHistoricalDataset({
            ...dataset,
            coverage: { ...dataset.coverage, expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-01T10:00:00.000Z'] }
        }, { asOf: AS_OF });
        expect(codes(duplicated)).toContain('invalid-expected-schedule');
        const reversed = validateHistoricalDataset({
            ...dataset,
            coverage: { ...dataset.coverage, expectedBarEndAt: ['2026-01-02T10:00:00.000Z', '2026-01-01T10:00:00.000Z'] }
        }, { asOf: AS_OF });
        expect(codes(reversed)).toContain('invalid-expected-schedule');
        expect(() => validateHistoricalDataset(makeDataset(), { asOf: 'not-a-timestamp' })).toThrow(/asOf/i);
    });

    it('detects cross-dataset currency, interval and identity mismatch', () => {
        const first = makeDataset();
        const second = makeDataset({
            id: 'dataset-2',
            instrument: { ...first.instrument, instrumentId: 'instrument-2', currency: Currency.USD },
            bars: first.bars.map((bar) => ({ ...bar, instrumentId: 'instrument-2', currency: Currency.USD }))
        });
        const mixed = validateDatasetSetConsistency([first, second]);
        expect(mixed.valid).toBe(false);
        expect(mixed.defects.map((item) => item.code)).toContain('currency-mismatch');
        expect(validateDatasetSetConsistency([first, { ...first, id: 'dataset-2' }]).valid).toBe(true);
        expect(validateDatasetSetConsistency([first, first]).valid).toBe(false);
        const intervalMixed = validateDatasetSetConsistency([
            first,
            { ...first, id: 'dataset-2', interval: '1h', bars: first.bars.map((bar) => ({ ...bar, interval: '1h' as const })) }
        ]);
        expect(intervalMixed.valid).toBe(false);
        expect(intervalMixed.defects.map((item) => item.code)).toContain('cross-dataset-mismatch');
    });
});
