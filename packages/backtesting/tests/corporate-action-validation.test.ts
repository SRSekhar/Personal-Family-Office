import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { BacktestDataset, CorporateActionEvidence } from '../src/contracts.js';
import { validateCorporateActionEvidenceSet } from '../src/corporate-action-validation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Corporate-action evidence is synthetic too: invented splits/dividends
// with invented dates, used only to exercise the evidence contract and
// its reporting.
const AS_OF = '2026-01-10T00:00:00.000Z';
const digest = 'a'.repeat(64);

function makeEvent(overrides?: Partial<CorporateActionEvidence>): CorporateActionEvidence {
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

function makeDividend(overrides?: Partial<CorporateActionEvidence>): CorporateActionEvidence {
    const { factor: _factor, ...splitFields } = makeEvent({
        id: 'evidence-2',
        eventId: 'event-2',
        type: 'dividend',
        amountPerShareMinorUnits: 500
    });
    return { ...splitFields, ...overrides };
}

function makeDataset(overrides?: Partial<BacktestDataset>): BacktestDataset {
    return {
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
        ],
        ...overrides
    };
}

function codes(report: ReturnType<typeof validateCorporateActionEvidenceSet>): string[] {
    return report.defects.map((item) => item.code);
}

describe('corporate-action evidence validation reporting', () => {
    it('accepts a valid split and dividend evidence set with no defects', () => {
        const report = validateCorporateActionEvidenceSet([makeEvent(), makeDividend()], { asOf: AS_OF });
        expect(report.valid).toBe(true);
        expect(report.defects).toHaveLength(0);
        expect(report.evidenceRecords).toBe(2);
        expect(report.distinctEvents).toBe(2);
        expect(report.supersededRecords).toBe(0);
        expect(report.ambiguousEvents).toEqual([]);
        expect(report.summary).toMatch(/No price, holding or cash figure was adjusted/iu);
    });

    it('treats an empty evidence set as valid and records the absence-of-evidence limitation', () => {
        const report = validateCorporateActionEvidenceSet([], { asOf: AS_OF });
        expect(report.valid).toBe(true);
        expect(report.evidenceRecords).toBe(0);
        expect(report.distinctEvents).toBe(0);
        expect(report.summary).toMatch(/Absence of evidence is not evidence that no action occurred/iu);
        expect(report).not.toHaveProperty('adjustedPrices');
    });

    it('reports malformed evidence without throwing', () => {
        const notArray = validateCorporateActionEvidenceSet(null as unknown as CorporateActionEvidence[], { asOf: AS_OF });
        expect(notArray.valid).toBe(false);
        expect(codes(notArray)).toContain('malformed-evidence');
        const badRecord = validateCorporateActionEvidenceSet(
            [null as unknown as CorporateActionEvidence], { asOf: AS_OF }
        );
        expect(badRecord.valid).toBe(false);
        expect(codes(badRecord)).toContain('malformed-evidence');
    });

    it('records contract failures as contract-violation defects', () => {
        const { factor: _factor, ...splitWithoutFactor } = makeEvent();
        expect(codes(validateCorporateActionEvidenceSet(
            [splitWithoutFactor as CorporateActionEvidence], { asOf: AS_OF }
        ))).toContain('contract-violation');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeDividend({ factor: 2 })], { asOf: AS_OF }
        ))).toContain('contract-violation');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeEvent({ type: 'return-of-capital' as CorporateActionEvidence['type'] })], { asOf: AS_OF }
        ))).toContain('contract-violation');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeEvent({ availableAt: '2026-01-01T12:00:00.000Z', recordedAt: '2026-01-01T11:00:00.000Z' })], { asOf: AS_OF }
        ))).toContain('contract-violation');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeEvent({ factor: 1 })], { asOf: AS_OF }
        ))).toContain('contract-violation');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeDividend({ amountPerShareMinorUnits: 0 })], { asOf: AS_OF }
        ))).toContain('contract-violation');
    });

    it('detects duplicate evidence ids', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent(), makeEvent({ eventId: 'event-9' })], { asOf: AS_OF }
        );
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('duplicate-evidence-id');
        expect(report.defects.find((item) => item.code === 'duplicate-evidence-id')?.message).toMatch(/never deduplicated/iu);
    });

    it('detects an ambiguous correction tied on recordedAt and availableAt with differing content', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent(), makeEvent({ id: 'evidence-2', factor: 3 })], { asOf: AS_OF }
        );
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('ambiguous-correction');
        expect(report.ambiguousEvents).toEqual(['event-1']);
        expect(report.supersededRecords).toBe(1);
        expect(report.defects.find((item) => item.code === 'ambiguous-correction')?.message).toMatch(/no principled winner/iu);
    });

    it('accepts a clean correction chain and counts the superseded record', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent(), makeEvent({ id: 'evidence-2', factor: 3, recordedAt: '2026-01-02T11:00:00.000Z', availableAt: '2026-01-02T10:00:00.000Z' })],
            { asOf: AS_OF }
        );
        expect(report.valid).toBe(true);
        expect(report.distinctEvents).toBe(1);
        expect(report.supersededRecords).toBe(1);
        expect(report.ambiguousEvents).toEqual([]);
    });

    it('does not flag tied correction records with identical content as ambiguous', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent(), makeEvent({ id: 'evidence-2' })], { asOf: AS_OF }
        );
        expect(codes(report)).not.toContain('ambiguous-correction');
        expect(report.ambiguousEvents).toEqual([]);
    });

    it('detects evidence for an unknown instrument only when known instruments are supplied', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, knownInstrumentIds: ['instrument-2'] }
        );
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('unknown-instrument');
        expect(validateCorporateActionEvidenceSet([makeEvent()], { asOf: AS_OF }).valid).toBe(true);
        expect(validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, knownInstrumentIds: ['instrument-1'] }
        ).valid).toBe(true);
    });

    it('detects future-dated effective, available and recorded timestamps', () => {
        expect(codes(validateCorporateActionEvidenceSet(
            [makeEvent({ effectiveAt: '2026-01-11T10:00:00.000Z' })], { asOf: AS_OF }
        ))).toContain('future-dated-data');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeEvent({ availableAt: '2026-01-11T10:00:00.000Z', recordedAt: '2026-01-11T11:00:00.000Z' })], { asOf: AS_OF }
        ))).toContain('future-dated-data');
    });

    it('treats an event outside the supplied window as a warning, not an error', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, window: { startAt: '2026-01-03T00:00:00.000Z', endAt: '2026-01-05T00:00:00.000Z' } }
        );
        expect(report.valid).toBe(true);
        expect(codes(report)).toContain('event-outside-window');
        expect(report.defects.find((item) => item.code === 'event-outside-window')?.severity).toBe('warning');
        const inside = validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, window: { startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-05T00:00:00.000Z' } }
        );
        expect(codes(inside)).not.toContain('event-outside-window');
    });

    it('detects adjustment ambiguity for an unadjusted dataset with an in-window split', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, datasets: [makeDataset()] }
        );
        expect(report.valid).toBe(false);
        expect(codes(report)).toContain('adjustment-ambiguity');
        expect(report.defects.find((item) => item.code === 'adjustment-ambiguity')?.message).toMatch(/not comparable/iu);
    });

    it('detects double counting for split-adjusted and total-return-adjusted datasets', () => {
        const splitAdjusted = validateCorporateActionEvidenceSet(
            [makeEvent()], { asOf: AS_OF, datasets: [makeDataset({ adjustmentBasis: 'split-adjusted' })] }
        );
        expect(codes(splitAdjusted)).toContain('double-counting');
        const totalReturn = validateCorporateActionEvidenceSet(
            [makeDividend()], { asOf: AS_OF, datasets: [makeDataset({ adjustmentBasis: 'total-return-adjusted' })] }
        );
        expect(codes(totalReturn)).toContain('double-counting');
        expect(totalReturn.defects.find((item) => item.code === 'double-counting')?.message).toMatch(/CORP-005/iu);
    });

    it('does not flag dividends against unadjusted or split-adjusted prices', () => {
        expect(codes(validateCorporateActionEvidenceSet(
            [makeDividend()], { asOf: AS_OF, datasets: [makeDataset()] }
        ))).not.toContain('adjustment-ambiguity');
        expect(codes(validateCorporateActionEvidenceSet(
            [makeDividend()], { asOf: AS_OF, datasets: [makeDataset({ adjustmentBasis: 'split-adjusted' })] }
        ))).not.toContain('double-counting');
    });

    it('does not flag a split effective outside the dataset coverage window', () => {
        const report = validateCorporateActionEvidenceSet(
            [makeEvent({ effectiveAt: '2026-01-05T10:00:00.000Z' })], { asOf: AS_OF, datasets: [makeDataset()] }
        );
        expect(codes(report)).not.toContain('adjustment-ambiguity');
    });

    it('reports several defect classes in one pass instead of stopping at the first', () => {
        const { factor: _factor, ...splitWithoutFactor } = makeEvent({ instrumentId: 'instrument-9' });
        const report = validateCorporateActionEvidenceSet(
            [splitWithoutFactor, makeEvent({ id: 'evidence-1', eventId: 'event-2' })],
            { asOf: AS_OF, knownInstrumentIds: ['instrument-1'], datasets: [makeDataset()] }
        );
        expect(codes(report)).toContain('contract-violation');
        expect(codes(report)).toContain('unknown-instrument');
        expect(codes(report)).toContain('duplicate-evidence-id');
    });

    it('rejects a malformed reference time', () => {
        expect(() => validateCorporateActionEvidenceSet([makeEvent()], { asOf: 'not-a-timestamp' })).toThrow(/asOf/i);
    });
});
