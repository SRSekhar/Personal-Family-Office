import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type { HistoricalBar } from '../src/contracts.js';
import { assessProviderBarsFreshness } from '../src/freshness.js';
import { checkProviderBars } from '../src/price-quality.js';

function bar(
    overrides: Partial<HistoricalBar> & { endAt: string; startAt: string },
): HistoricalBar {
    return {
        instrumentId: 'RELIANCE',
        providerInstrumentId: 'RELIANCE',
        interval: '1d',
        open: 1371.1,
        high: 1401.7,
        low: 1361.8,
        close: 1396.2,
        currency: Currency.INR,
        volume: 20028816,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        ...overrides,
    };
}

const bar26 = bar({ startAt: '2026-11-26T03:45:00.000Z', endAt: '2026-11-26T10:00:00.000Z' });
const bar27 = bar({
    startAt: '2026-11-27T03:45:00.000Z',
    endAt: '2026-11-27T10:00:00.000Z',
    open: 1393.8,
    high: 1398,
    low: 1373.1,
    close: 1382.6,
    volume: 12173225,
});

describe('provider bar price-quality checks', () => {
    it('accepts the real 26–27 Nov 2026 RELIANCE bars', () => {
        const report = checkProviderBars([bar26, bar27]);
        expect(report.valid).toBe(true);
        expect(report.checkedBars).toBe(2);
        expect(report.defects).toEqual([]);
    });

    it('reports impossible OHLC, bad windows, bad volume, duplicates and disorder without repairing them', () => {
        const report = checkProviderBars([
            bar26,
            bar({ ...bar27, high: 1300 }),
            bar({ ...bar27, volume: -5 }),
            bar({ startAt: '2026-11-27T10:00:00.000Z', endAt: '2026-11-27T03:45:00.000Z' }),
        ]);
        expect(report.valid).toBe(false);
        const codes = report.defects.map((defect) => defect.code);
        expect(codes).toContain('invalid-ohlc');
        expect(codes).toContain('invalid-volume');
        expect(codes).toContain('duplicate-session');
        expect(codes).toContain('invalid-bar-window');
        expect(codes).toContain('unsorted-bars');
        expect(report.summary).toContain('No prices or sessions were synthesised');
    });

    it('reports bars outside the requested range and rejects malformed ranges', () => {
        const report = checkProviderBars([bar26, bar27], {
            from: '2026-11-27T00:00:00.000Z',
            to: '2026-11-27T23:59:59.999Z',
        });
        expect(report.defects.map((defect) => defect.code)).toEqual(['bar-outside-range']);
        expect(() => checkProviderBars([bar26], { from: 'not-a-date' })).toThrow(/canonical/i);
    });
});

describe('provider bars freshness assessment', () => {
    const expected = ['2026-11-26T10:00:00.000Z', '2026-11-27T10:00:00.000Z'];

    it('is up to date when every due expected session has a bar', () => {
        const assessment = assessProviderBarsFreshness({
            bars: [bar26, bar27],
            expectedSessionEnds: expected,
            asOf: '2026-11-27T12:00:00.000Z',
        });
        expect(assessment.upToDate).toBe(true);
        expect(assessment.latestBarEndAt).toBe('2026-11-27T10:00:00.000Z');
        expect(assessment.missingSessions).toEqual([]);
        expect(assessment.summary).toContain('up to date');
    });

    it('names the missing session and is not up to date when the latest session is absent', () => {
        const assessment = assessProviderBarsFreshness({
            bars: [bar26],
            expectedSessionEnds: expected,
            asOf: '2026-11-27T12:00:00.000Z',
        });
        expect(assessment.upToDate).toBe(false);
        expect(assessment.missingSessions).toEqual(['2026-11-27T10:00:00.000Z']);
        expect(assessment.summary).toContain('NOT up to date');
    });

    it('does not count a future expected session as missing', () => {
        const assessment = assessProviderBarsFreshness({
            bars: [bar26],
            expectedSessionEnds: expected,
            asOf: '2026-11-26T12:00:00.000Z',
        });
        expect(assessment.upToDate).toBe(true);
        expect(assessment.missingSessions).toEqual([]);
    });

    it('reports bars that are not on the schedule as unexpected', () => {
        const assessment = assessProviderBarsFreshness({
            bars: [bar26, bar27],
            expectedSessionEnds: ['2026-11-26T10:00:00.000Z'],
            asOf: '2026-11-27T12:00:00.000Z',
        });
        expect(assessment.unexpectedSessions).toEqual(['2026-11-27T10:00:00.000Z']);
        expect(assessment.upToDate).toBe(true);
    });

    it('rejects a malformed reference time or schedule', () => {
        expect(() =>
            assessProviderBarsFreshness({
                bars: [bar26],
                expectedSessionEnds: expected,
                asOf: 'tomorrow',
            }),
        ).toThrow(/canonical/i);
        expect(() =>
            assessProviderBarsFreshness({
                bars: [bar26],
                expectedSessionEnds: ['not-a-date'],
                asOf: '2026-11-27T12:00:00.000Z',
            }),
        ).toThrow(/canonical/i);
    });
});
