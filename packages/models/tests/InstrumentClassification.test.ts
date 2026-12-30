import { describe, expect, it } from 'vitest';

import {
    buildBulkInstrumentClassifications,
    canonicalSectorIdentity,
    resolveInstrumentClassification,
    validateInstrumentClassification,
    validateInstrumentClassifications,
} from '../src/investments/InstrumentClassification.js';

const base = {
    id: 'cls-1', instrumentId: 'inst-equity', assetClass: 'equity', sector: '  Financial   Services ',
    capBand: 'large', geography: 'india', provenance: 'user-entered',
    effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z',
};

describe('instrument classification master', () => {
    it('validates and normalises a record', () => {
        const record = validateInstrumentClassification(base, { instrumentIds: new Set(['inst-equity']) });
        expect(record.sector).toBe('Financial Services');
        expect(record.assetClass).toBe('equity');
    });

    it('refuses unknown instruments, unknown keys and empty dimensions', () => {
        expect(() => validateInstrumentClassification(base, { instrumentIds: new Set(['other']) })).toThrow(/unknown instrument/);
        expect(() => validateInstrumentClassification({ ...base, rating: 'AAA' })).toThrow(/unrecognised key/);
        expect(() => validateInstrumentClassification({
            id: 'x', instrumentId: 'i', provenance: 'user-entered',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z',
        })).toThrow(/at least one dimension/);
    });

    it('requires provenance disclosure for imported and derived records', () => {
        expect(() => validateInstrumentClassification({ ...base, provenance: 'imported' })).toThrow(/name its source/);
        expect(() => validateInstrumentClassification({ ...base, provenance: 'derived' })).toThrow(/derivation rule/);
        expect(validateInstrumentClassification({ ...base, provenance: 'derived', derivationNote: 'Index membership list dated 2026-01-01' }).provenance).toBe('derived');
    });

    it('refuses inconsistent dimension combinations', () => {
        expect(() => validateInstrumentClassification({ ...base, assetClass: 'debt' })).toThrow(/cap band.*equity/);
        expect(() => validateInstrumentClassification({ ...base, assetClass: 'real-estate', capBand: undefined, fundCategory: 'index' })).toThrow(/fund category/);
    });

    it('resolves per-dimension bitemporally and names missing dimensions', () => {
        const records = validateInstrumentClassifications([
            base,
            { id: 'cls-2', instrumentId: 'inst-equity', sector: 'Banking', provenance: 'imported', sourceName: 'Broker statement',
                effectiveFrom: '2026-06-01', recordedAt: '2026-06-02T00:00:00.000Z' },
            // Correction recorded later for the same effective date supersedes.
            { id: 'cls-3', instrumentId: 'inst-equity', sector: 'Private Banks', provenance: 'user-entered',
                effectiveFrom: '2026-06-01', recordedAt: '2026-07-01T00:00:00.000Z' },
        ]);
        const before = resolveInstrumentClassification(records, 'inst-equity', '2026-03-01');
        expect(before.sector?.value).toBe('Financial Services');
        expect(before.missingDimensions).toEqual(['fundCategory']);
        const after = resolveInstrumentClassification(records, 'inst-equity', '2026-08-01');
        expect(after.sector?.value).toBe('Private Banks');
        expect(after.assetClass?.value).toBe('equity'); // carried from the earlier record
        const asKnownThen = resolveInstrumentClassification(records, 'inst-equity', '2026-08-01',
            { recordedAtCutoff: '2026-06-15T00:00:00.000Z' });
        expect(asKnownThen.sector?.value).toBe('Banking');
        const none = resolveInstrumentClassification(records, 'inst-unknown', '2026-08-01');
        expect(none.missingDimensions).toHaveLength(5);
    });

    it('resolves the missing-sector marker at the correct cutoff and preserves recorded history', () => {
        const records = validateInstrumentClassifications([
            base,
            { id: 'cls-2', instrumentId: 'inst-equity', sector: 'Unclassified', provenance: 'user-entered',
                effectiveFrom: '2026-06-01', recordedAt: '2026-07-01T00:00:00.000Z' },
        ]);
        const current = resolveInstrumentClassification(records, 'inst-equity', '2026-08-01');
        expect(current.sector).toBeUndefined();
        expect(current.missingDimensions).toContain('sector');
        expect(current.assetClass?.value).toBe('equity');
        expect(resolveInstrumentClassification(records, 'inst-equity', '2026-08-01',
            { recordedAtCutoff: '2026-06-15T00:00:00.000Z' }).sector?.value).toBe('Financial Services');
        expect(records.find((record) => record.id === 'cls-2')?.sector).toBe('Unclassified');
    });

    it('canonicalises sector case/whitespace variants to one identity and label (A01-C04-03)', () => {
        expect(canonicalSectorIdentity('  Private   Banking ')).toBe('private banking');
        expect(canonicalSectorIdentity('BANKING')).toBe(canonicalSectorIdentity(' banking '));
        const records = validateInstrumentClassifications([
            { id: 'cls-a', instrumentId: 'inst-a', sector: 'banking', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
            { id: 'cls-b', instrumentId: 'inst-b', sector: ' Banking ', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
            { id: 'cls-c', instrumentId: 'inst-c', sector: 'Energy', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ]);
        // One deterministic display label per identity; distinct
        // sectors and provenance/bitemporal fields are untouched.
        expect(records.map((record) => record.sector)).toEqual(['Banking', 'Banking', 'Energy']);
        expect(resolveInstrumentClassification(records, 'inst-a', '2026-06-01').sector?.value).toBe('Banking');
    });

    it('rejects duplicate ids and duplicate snapshots', () => {
        expect(() => validateInstrumentClassifications([base, base])).toThrow(/unique/);
        expect(() => validateInstrumentClassifications([base, { ...base, id: 'cls-9' }])).toThrow(/Duplicate classification snapshot/);
    });

    it('builds bulk assignments only for listed instruments', () => {
        const records = buildBulkInstrumentClassifications({
            instrumentIds: ['inst-a', 'inst-b'], assetClass: 'equity', capBand: 'mid',
            provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z',
        }, { instrumentIds: new Set(['inst-a', 'inst-b', 'inst-c']) });
        expect(records.map((r) => r.instrumentId)).toEqual(['inst-a', 'inst-b']);
        expect(() => buildBulkInstrumentClassifications({
            instrumentIds: ['inst-a', 'inst-a'], assetClass: 'equity', provenance: 'user-entered',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z',
        })).toThrow(/more than once/);
    });
});
