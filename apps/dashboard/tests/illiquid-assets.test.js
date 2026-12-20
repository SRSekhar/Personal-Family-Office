import { describe, expect, it } from 'vitest';
import {
    buildIlliquidAssetRecord,
    clearIlliquidDepreciation,
    setIlliquidDepreciation,
    setIlliquidDisposal,
    summarizeIlliquidAssets,
    upsertIlliquidAsset,
    validateIlliquidAssetCollection,
} from '../illiquid-assets.js';

function registry() {
    const record = buildIlliquidAssetRecord({
        id: 'vehicle-1',
        name: 'Family car',
        kind: 'vehicle',
        currency: 'INR',
        ownershipBasis: 'actual',
        sharesText: 'self:10000',
        acquisitionDate: '2024-04-01',
        purchaseCostMinorUnits: 150_000_000,
        registrationCostMinorUnits: 10_000_000,
        otherAcquisitionCostMinorUnits: 0,
        acquisitionEvidence: 'Invoice INV-1',
        valuationValueMinorUnits: null,
        recordedAt: '2026-12-19T00:00:00.000Z',
    });
    return upsertIlliquidAsset([], record);
}

const depreciation = {
    startDate: '2024-04-01',
    usefulLifeYears: 10,
    salvageValueMinorUnits: 10_000_000,
    assumptionLabel: 'Owner assumption: straight-line over 10 years',
};

describe('illiquid depreciation editing (gap wave V)', () => {
    it('sets, replaces and clears a labelled straight-line assumption', () => {
        const withDepreciation = setIlliquidDepreciation(registry(), 'vehicle-1', depreciation);
        expect(withDepreciation[0].depreciation).toEqual({
            method: 'straight-line',
            startDate: '2024-04-01T00:00:00.000Z',
            usefulLifeYears: 10,
            salvageValueMinorUnits: 10_000_000,
            assumptionLabel: depreciation.assumptionLabel,
        });
        const replaced = setIlliquidDepreciation(withDepreciation, 'vehicle-1', {
            ...depreciation, usefulLifeYears: 8,
        });
        expect(replaced[0].depreciation.usefulLifeYears).toBe(8);
        const cleared = clearIlliquidDepreciation(replaced, 'vehicle-1');
        expect(cleared[0].depreciation).toBeUndefined();
        // Clearing an absent assumption is a validated no-op, not an error.
        expect(clearIlliquidDepreciation(cleared, 'vehicle-1')).toEqual(cleared);
    });

    it('fails closed on invalid parameters and unknown assets', () => {
        const assets = registry();
        expect(() => setIlliquidDepreciation(assets, 'missing', depreciation))
            .toThrow(/not recorded/);
        expect(() => setIlliquidDepreciation(assets, 'vehicle-1', {
            ...depreciation, startDate: '2024-03-31',
        })).toThrow(/cannot start before acquisition/);
        expect(() => setIlliquidDepreciation(assets, 'vehicle-1', {
            ...depreciation, usefulLifeYears: 0,
        })).toThrow(/usefulLifeYears/);
        expect(() => setIlliquidDepreciation(assets, 'vehicle-1', {
            ...depreciation, usefulLifeYears: 201,
        })).toThrow(/usefulLifeYears/);
        expect(() => setIlliquidDepreciation(assets, 'vehicle-1', {
            ...depreciation, salvageValueMinorUnits: -1,
        })).toThrow(/salvageValueMinorUnits/);
        expect(() => setIlliquidDepreciation(assets, 'vehicle-1', {
            ...depreciation, assumptionLabel: '  ',
        })).toThrow(/assumptionLabel/);
        // Failed edits leave the registry untouched.
        expect(assets[0].depreciation).toBeUndefined();
    });
});

describe('illiquid editor audit fixes', () => {
    it('normalizes padded text and refuses loan ids duplicated after trimming', () => {
        const [asset] = registry();
        const [normalized] = validateIlliquidAssetCollection([{
            ...asset, name: ' Family car ', currency: ' INR ',
            shares: [{ memberId: ' self ', basisPoints: 10000 }],
            linkedLoanIds: [' loan-1 '],
            acquisition: { ...asset.acquisition, evidence: ' Invoice INV-1 ' },
        }]);
        expect(normalized.name).toBe('Family car');
        expect(normalized.currency).toBe('INR');
        expect(normalized.shares[0].memberId).toBe('self');
        expect(normalized.linkedLoanIds).toEqual(['loan-1']);
        expect(normalized.acquisition.evidence).toBe('Invoice INV-1');
        expect(() => validateIlliquidAssetCollection([{
            ...asset, linkedLoanIds: [' loan-1 ', 'loan-1'],
        }])).toThrow(/linkedLoanIds/);
    });

    it('editing preserves detail/quantity labels and refuses malformed shares', () => {
        const [asset] = registry();
        const existing = { ...asset, detailLabel: 'Hatchback', quantityLabel: '1 vehicle' };
        const edited = buildIlliquidAssetRecord({
            name: 'Family car', kind: 'vehicle', currency: 'INR',
            ownershipBasis: 'actual', sharesText: 'self:10000',
            acquisitionDate: '2024-04-01', purchaseCostMinorUnits: 150_000_000,
            registrationCostMinorUnits: 10_000_000, otherAcquisitionCostMinorUnits: 0,
            acquisitionEvidence: 'Invoice INV-1', valuationValueMinorUnits: null,
        }, existing);
        expect(edited.detailLabel).toBe('Hatchback');
        expect(edited.quantityLabel).toBe('1 vehicle');
        expect(() => buildIlliquidAssetRecord({
            id: 'x', name: 'X', kind: 'gold', currency: 'INR', ownershipBasis: 'actual',
            sharesText: 'self:10000:garbage', acquisitionDate: '2024-04-01',
            purchaseCostMinorUnits: 100, registrationCostMinorUnits: 0,
            otherAcquisitionCostMinorUnits: 0, acquisitionEvidence: 'Invoice',
            valuationValueMinorUnits: null,
        })).toThrow(/memberId:basisPoints/);
    });

    it('summary refuses a non-canonical asOf instead of treating it as future', () => {
        expect(() => summarizeIlliquidAssets(registry(), 'garbage')).toThrow(/asOf/);
        expect(() => summarizeIlliquidAssets(registry(), undefined)).toThrow(/asOf/);
    });

    it('depreciation cannot start after disposal', () => {
        const disposed = setIlliquidDisposal(registry(), 'vehicle-1', {
            date: '2026-06-01', proceedsMinorUnits: 50_000_000,
            disposalCostMinorUnits: 0, evidence: 'Sale receipt',
        });
        expect(() => setIlliquidDepreciation(disposed, 'vehicle-1', {
            ...depreciation, startDate: '2026-06-02',
        })).toThrow(/after disposal/);
        expect(setIlliquidDepreciation(disposed, 'vehicle-1', depreciation)[0].depreciation)
            .toBeDefined();
    });
});
