import { describe, expect, it } from 'vitest';

import { validateInstrumentClassifications } from '@pfo/models';

import {
    applyInstrumentClassificationsToRiskHoldings,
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
});
