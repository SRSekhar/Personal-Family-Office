import { describe, expect, it } from 'vitest';

import { validateInstrumentClassifications } from '@pfo/models';

import {
    applyInstrumentClassificationsToRiskHoldings,
    summarizeClassificationCoverage,
    toRiskHoldingClassification,
} from '../src/InstrumentClassificationRisk.js';
import { resolveInstrumentClassification } from '@pfo/models';

const classifications = validateInstrumentClassifications([
    { id: 'c1', instrumentId: 'eq-1', assetClass: 'equity', sector: 'Banking', capBand: 'small',
        provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
    { id: 'c2', instrumentId: 'gold-1', assetClass: 'commodity', geography: 'india',
        provenance: 'imported', sourceName: 'Statement', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
]);

describe('classification → risk holding adapter', () => {
    it('maps asset class to the risk bucket, keeping finer classes in the master', () => {
        expect(toRiskHoldingClassification(resolveInstrumentClassification(classifications, 'eq-1', '2026-06-01')))
            .toEqual({ bucket: 'equity', sector: 'Banking', capBand: 'small' });
        expect(toRiskHoldingClassification(resolveInstrumentClassification(classifications, 'gold-1', '2026-06-01')))
            .toEqual({ bucket: 'other' });
        expect(toRiskHoldingClassification(resolveInstrumentClassification(classifications, 'none', '2026-06-01')))
            .toEqual({});
    });

    it('fills only absent fields, reports conflicts and unclassified holdings', () => {
        const result = applyInstrumentClassificationsToRiskHoldings([
            { instrumentId: 'eq-1', label: 'Equity', valueMinorUnits: 100 },
            { instrumentId: 'gold-1', label: 'Gold', bucket: 'cash' as const, valueMinorUnits: 50 },
            { instrumentId: 'mystery', label: 'Mystery', valueMinorUnits: 10 },
        ], classifications, '2026-06-01');
        expect(result.holdings[0]).toMatchObject({ bucket: 'equity', sector: 'Banking', capBand: 'small' });
        expect(result.holdings[1].bucket).toBe('cash'); // caller value kept
        expect(result.conflicts).toEqual([
            { instrumentId: 'gold-1', field: 'bucket', holdingValue: 'cash', classificationValue: 'other' },
        ]);
        expect(result.unclassifiedInstrumentIds).toEqual(['mystery']);
        expect(result.resolvedByInstrumentId.get('eq-1')?.sector?.provenance).toBe('user-entered');
    });

    it('treats sector spelling variants as one sector, preserving the caller label (WP30-02)', () => {
        const result = applyInstrumentClassificationsToRiskHoldings([
            { instrumentId: 'eq-1', label: 'Equity', sector: '  banking ', valueMinorUnits: 100 },
        ], classifications, '2026-06-01');
        expect(result.conflicts).toEqual([]);
        expect(result.holdings[0]?.sector).toBe('  banking ');
        // A genuinely different sector still conflicts, with both
        // recorded spellings reported exactly.
        const conflicting = applyInstrumentClassificationsToRiskHoldings([
            { instrumentId: 'eq-1', label: 'Equity', sector: 'Energy', valueMinorUnits: 100 },
        ], classifications, '2026-06-01');
        expect(conflicting.conflicts).toEqual([
            { instrumentId: 'eq-1', field: 'sector', holdingValue: 'Energy', classificationValue: 'Banking' },
        ]);
    });
});

describe('classification coverage/staleness', () => {
    it('reports unclassified and stale value per dimension without redistribution', () => {
        const coverage = summarizeClassificationCoverage([
            { instrumentId: 'eq-1', valueMinorUnits: 600 },
            { instrumentId: 'gold-1', valueMinorUnits: 300 },
            { instrumentId: 'mystery', valueMinorUnits: 100 },
            { instrumentId: 'unvalued', valueMinorUnits: null },
        ], classifications, '2027-06-01');
        const sector = coverage.dimensions.find((d) => d.dimension === 'sector');
        if (!sector) {throw new Error('sector coverage missing');}
        expect(sector.classifiedValueMinorUnits).toBe(600);
        expect(sector.unclassifiedValueMinorUnits).toBe(400);
        expect(sector.classifiedShare).toBeCloseTo(0.6);
        expect(sector.staleValueMinorUnits).toBe(600); // effective 2026-01-01, >365d before as-of
        expect(sector.staleInstrumentIds).toEqual(['eq-1']);
        expect(sector.unclassifiedInstrumentIds).toContain('mystery');
        expect(coverage.unvaluedInstrumentIds).toEqual(['unvalued']);
        const geography = coverage.dimensions.find((d) => d.dimension === 'geography');
        if (!geography) {throw new Error('geography coverage missing');}
        expect(geography.classifiedValueMinorUnits).toBe(300);
    });
    it('refuses negative values and bad stale thresholds', () => {
        expect(() => summarizeClassificationCoverage([{ instrumentId: 'eq-1', valueMinorUnits: -1 }], classifications, '2026-06-01')).toThrow(/non-negative/);
        expect(() => summarizeClassificationCoverage([], classifications, '2026-06-01', { staleAfterDays: -1 })).toThrow(/stale threshold/);
    });
});
