import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { BacktestDataset, BacktestTradingCalendar, CorporateActionEvidence } from '../src/contracts.js';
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

    it('reports a non-object bar as a defect instead of throwing', () => {
        const dataset = makeDataset();
        const report = validateHistoricalDataset(
            { ...dataset, bars: [null as unknown as (typeof dataset.bars)[number], dataset.bars[1] as never] },
            { asOf: AS_OF },
        );

        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('malformed-dataset');
        const malformed = report.defects.find((item) => item.code === 'malformed-dataset');
        expect(malformed?.severity).toBe('error');
        expect(malformed?.message).toMatch(/not an object/iu);
        // The surviving bar is still checked: its session is present, the null bar's is missing.
        expect(report.missingSessions).toEqual(['2026-01-01T10:00:00.000Z']);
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

    it('reports malformed set entries as defects instead of throwing', () => {
        const first = makeDataset();
        const withNull = validateDatasetSetConsistency(
            [first, null as unknown as BacktestDataset],
        );

        expect(withNull.valid).toBe(false);
        expect(withNull.defects.map((item) => item.code)).toContain('malformed-dataset');
        expect(withNull.summary).toMatch(/error/i);

        const withoutId = validateDatasetSetConsistency([
            first,
            { ...first, id: '' },
        ]);
        expect(withoutId.valid).toBe(false);
        expect(withoutId.defects.map((item) => item.code)).toContain('malformed-dataset');

        // The well-formed entries are still compared against each other.
        const second = makeDataset({
            id: 'dataset-2',
            instrument: { ...first.instrument, instrumentId: 'instrument-2', currency: Currency.USD },
            bars: first.bars.map((bar) => ({ ...bar, instrumentId: 'instrument-2', currency: Currency.USD }))
        });
        const mixedWithNull = validateDatasetSetConsistency(
            [first, null as unknown as BacktestDataset, second],
        );
        expect(mixedWithNull.valid).toBe(false);
        expect(mixedWithNull.defects.map((item) => item.code)).toContain('malformed-dataset');
        expect(mixedWithNull.defects.map((item) => item.code)).toContain('currency-mismatch');
    });
});

describe('historical-data validation: adjustment and calendar cross-checks', () => {
    function makeSplitEvent(overrides?: Partial<CorporateActionEvidence>): CorporateActionEvidence {
        return {
            id: 'evidence-1',
            eventId: 'event-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: '2026-01-02T10:00:00.000Z',
            availableAt: '2026-01-01T10:00:00.000Z',
            recordedAt: '2026-01-01T11:00:00.000Z',
            sourceKind: 'exchange',
            sourceEvidenceId: 'synthetic-evidence-1',
            factor: 2,
            ...overrides
        };
    }

    function makeCalendar(overrides?: Partial<BacktestTradingCalendar>): BacktestTradingCalendar {
        return {
            id: 'calendar-1',
            version: 1,
            exchange: 'NSE',
            interval: '1d',
            marketTimeZone: 'Asia/Kolkata',
            sourceName: 'Synthetic fixture',
            sourceEvidenceId: 'synthetic-evidence-1',
            recordedAt: '2026-01-02T12:00:00.000Z',
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-02T23:59:59.000Z',
                expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
            },
            ...overrides
        };
    }

    it('distinguishes conflicting duplicates from identical duplicates', () => {
        const dataset = makeDataset();
        const firstBar = dataset.bars[0];
        if (!firstBar) {
            throw new Error('Fixture requires a first bar.');
        }
        const conflicting = validateHistoricalDataset(
            { ...dataset, bars: [{ ...firstBar, close: 999 }, firstBar, dataset.bars[1] as never] }, { asOf: AS_OF }
        );
        expect(codes(conflicting)).toContain('duplicate-session');
        expect(codes(conflicting)).toContain('conflicting-duplicate');
        expect(conflicting.defects.find((item) => item.code === 'conflicting-duplicate')?.message).toMatch(/no principled winner/iu);
        const identical = validateHistoricalDataset(
            { ...dataset, bars: [firstBar, firstBar, dataset.bars[1] as never] }, { asOf: AS_OF }
        );
        expect(codes(identical)).toContain('duplicate-session');
        expect(codes(identical)).not.toContain('conflicting-duplicate');
    });

    it('flags an in-window split against unadjusted prices as adjustment ambiguity', () => {
        const dataset = makeDataset();
        const report = validateHistoricalDataset(dataset, { asOf: AS_OF, corporateActions: [makeSplitEvent()] });
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('adjustment-ambiguity');
        expect(report.defects.find((item) => item.code === 'adjustment-ambiguity')?.message).toMatch(/not comparable/iu);
        // Without supplied evidence no adjustment claim is checked.
        expect(codes(validateHistoricalDataset(dataset, { asOf: AS_OF }))).not.toContain('adjustment-ambiguity');
        // A split effective outside the dataset coverage is not in-window.
        const outside = validateHistoricalDataset(dataset, {
            asOf: AS_OF,
            corporateActions: [makeSplitEvent({ effectiveAt: '2026-01-05T10:00:00.000Z' })]
        });
        expect(codes(outside)).not.toContain('adjustment-ambiguity');
    });

    it('flags an event already reflected in adjusted prices as double counting', () => {
        const dataset = makeDataset({ adjustmentBasis: 'split-adjusted' });
        const report = validateHistoricalDataset(dataset, { asOf: AS_OF, corporateActions: [makeSplitEvent()] });
        expect(codes(report)).toContain('double-counting');
        expect(report.defects.find((item) => item.code === 'double-counting')?.message).toMatch(/CORP-005/iu);
    });

    it('accepts a dataset whose schedule matches the supplied calendar', () => {
        const report = validateHistoricalDataset(makeDataset(), { asOf: AS_OF, calendar: makeCalendar() });
        expect(report.valid).toBe(true);
        expect(codes(report)).not.toContain('calendar-mismatch');
    });

    it('detects dataset sessions the calendar does not list and calendar sessions the dataset omits', () => {
        const dataset = makeDataset();
        const calendarMissing = validateHistoricalDataset(dataset, {
            asOf: AS_OF,
            calendar: makeCalendar({
                coverage: {
                    startAt: '2025-12-31T00:00:00.000Z',
                    endAt: '2026-01-02T23:59:59.000Z',
                    expectedBarEndAt: ['2026-01-01T10:00:00.000Z']
                }
            })
        });
        expect(codes(calendarMissing)).toContain('calendar-mismatch');
        expect(calendarMissing.defects.find((item) => item.code === 'calendar-mismatch')?.expectedSessionEndAt)
            .toBe('2026-01-02T10:00:00.000Z');
        const datasetMissing = validateHistoricalDataset(dataset, {
            asOf: AS_OF,
            calendar: makeCalendar({
                coverage: {
                    startAt: '2025-12-31T00:00:00.000Z',
                    endAt: '2026-01-02T23:59:59.000Z',
                    expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z', '2026-01-02T15:00:00.000Z']
                }
            })
        });
        expect(codes(datasetMissing)).toContain('calendar-mismatch');
        expect(datasetMissing.defects.find((item) => item.code === 'calendar-mismatch')?.expectedSessionEndAt)
            .toBe('2026-01-02T15:00:00.000Z');
    });

    it('detects calendar interval, timezone and exchange disagreement', () => {
        const dataset = makeDataset();
        expect(codes(validateHistoricalDataset(dataset, {
            asOf: AS_OF, calendar: makeCalendar({ interval: '1h' })
        }))).toContain('calendar-mismatch');
        expect(codes(validateHistoricalDataset(dataset, {
            asOf: AS_OF, calendar: makeCalendar({ marketTimeZone: 'UTC' })
        }))).toContain('calendar-mismatch');
        expect(codes(validateHistoricalDataset(dataset, {
            asOf: AS_OF, calendar: makeCalendar({ exchange: 'BSE' })
        }))).toContain('calendar-mismatch');
    });

    it('rejects malformed cross-check options', () => {
        const dataset = makeDataset();
        expect(() => validateHistoricalDataset(dataset, {
            asOf: AS_OF, corporateActions: 'not-an-array' as unknown as readonly CorporateActionEvidence[]
        })).toThrow(/must be an array/i);
        expect(() => validateHistoricalDataset(dataset, {
            asOf: AS_OF, calendar: null as unknown as BacktestTradingCalendar
        })).toThrow(/must be an object/i);
    });
});

describe('historical-data validation: non-object nested fields never throw', () => {
    it('reports a dataset with non-object coverage as invalid instead of throwing', () => {
        // `typeof null === 'object'`, so a plain typeof guard admits
        // null and the next `coverage.expectedBarEndAt` read throws.
        // Each of these used to throw TypeError; all must now return
        // a report with an invalid-coverage-window defect.
        const malformedCoverages: readonly unknown[] = [null, 'complete', 42, []];
        for (const coverage of malformedCoverages) {
            const report = validateHistoricalDataset(
                makeDataset({ coverage: coverage as BacktestDataset['coverage'] }),
                { asOf: AS_OF, corporateActions: [] }
            );
            expect(report.valid).toBe(false);
            expect(codes(report)).toContain('invalid-coverage-window');
            expect(report.defects.find((item) => item.code === 'invalid-coverage-window')?.message)
                .toMatch(/not an object/iu);
        }
    });

    it('reports a dataset with a null instrument instead of throwing, with or without bars', () => {
        const withoutBars = validateHistoricalDataset(
            makeDataset({
                instrument: null as unknown as BacktestDataset['instrument'],
                bars: []
            }),
            { asOf: AS_OF }
        );
        expect(withoutBars.valid).toBe(false);
        expect(codes(withoutBars)).toContain('contract-violation');
        const withBars = validateHistoricalDataset(
            makeDataset({ instrument: null as unknown as BacktestDataset['instrument'] }),
            { asOf: AS_OF }
        );
        // The fixture carries bars, so the bar loop runs: the
        // instrument-mismatch checks must be skipped, not throw on a
        // property read of null.
        expect(withBars.valid).toBe(false);
        expect(codes(withBars)).toContain('contract-violation');
        expect(withBars.observedSessionCount).toBe(2);
    });

    it('reports a dataset with a null instrument as malformed in a set, never valid', () => {
        const single = validateDatasetSetConsistency([
            { id: 'dataset-1', instrument: null } as unknown as BacktestDataset
        ]);
        expect(single.valid).toBe(false);
        expect(single.defects.map((item) => item.code)).toContain('malformed-dataset');
        // A null-instrument entry must not slip through as valid when
        // it is the only entry, nor crash the cross-dataset
        // comparison when paired with a well-formed dataset.
        const paired = validateDatasetSetConsistency([
            makeDataset(),
            { id: 'dataset-2', instrument: null } as unknown as BacktestDataset
        ]);
        expect(paired.valid).toBe(false);
        expect(paired.defects.map((item) => item.code)).toContain('malformed-dataset');
    });
});
