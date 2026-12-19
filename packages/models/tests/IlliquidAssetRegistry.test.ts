import { describe, expect, it } from 'vitest';

import {
    allocateIlliquidByShares,
    parseIlliquidAssetRegistry,
    serializeIlliquidAssetRegistry,
} from '../src/family-wealth/IlliquidAssetRegistry.js';

export const propertyFixture = {
    id: 'prop-1',
    kind: 'property',
    name: 'Synthetic flat',
    currency: 'INR',
    detailLabel: 'Residential',
    locationLabel: 'Synthetic city',
    ownershipBasis: 'actual',
    shares: [
        { memberId: 'self', basisPoints: 6000 },
        { memberId: 'spouse', basisPoints: 4000 },
    ],
    acquisition: {
        date: '2020-01-15T00:00:00.000Z',
        purchaseCostMinorUnits: 800_000_000,
        registrationCostMinorUnits: 48_000_000,
        otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic sale deed',
    },
    improvements: [
        {
            id: 'imp-1', date: '2022-06-01T00:00:00.000Z', amountMinorUnits: 50_000_000,
            description: 'Synthetic renovation', evidence: 'Synthetic invoice', capitalised: true,
        },
        {
            id: 'imp-2', date: '2023-06-01T00:00:00.000Z', amountMinorUnits: 2_000_000,
            description: 'Synthetic repaint', evidence: 'Synthetic bill', capitalised: false,
        },
    ],
    linkedLoanIds: ['loan-1'],
    incomeExpenseEvents: [
        {
            id: 'rent-1', date: '2026-11-01T00:00:00.000Z', kind: 'rental-income',
            amountMinorUnits: 2_500_000, description: 'Synthetic rent', evidence: 'Synthetic receipt',
        },
        {
            id: 'rent-2', date: '2026-12-01T00:00:00.000Z', kind: 'rental-income',
            amountMinorUnits: 2_500_000, description: 'Synthetic rent', evidence: 'Synthetic receipt',
        },
        {
            id: 'exp-1', date: '2026-12-05T00:00:00.000Z', kind: 'expense',
            amountMinorUnits: 500_000, description: 'Synthetic maintenance', evidence: 'Synthetic bill',
        },
    ],
    valuations: [
        {
            id: 'val-1', asOf: '2026-12-01T00:00:00.000Z', recordedAt: '2026-12-02T00:00:00.000Z',
            valueMinorUnits: 1_100_000_000, valuationBasis: 'verified',
            valuationSource: 'Synthetic valuation report',
            uncertainty: { lowMinorUnits: 1_000_000_000, highMinorUnits: 1_200_000_000 },
        },
    ],
};

describe('IlliquidAssetRegistry', () => {
    it('round-trips a valid registry byte-stable through JSON', () => {
        const registry = parseIlliquidAssetRegistry({ version: 1, assets: [propertyFixture] });
        expect(serializeIlliquidAssetRegistry(registry)).toEqual(registry);
        expect(JSON.stringify(serializeIlliquidAssetRegistry(registry)))
            .toBe(JSON.stringify(registry));
    });

    it('refuses unknown fields, versions, kinds and duplicate ids by name', () => {
        expect(() => parseIlliquidAssetRegistry({ version: 2, assets: [] }))
            .toThrow(/version must be 1/);
        expect(() => parseIlliquidAssetRegistry({
            version: 1, assets: [{ ...propertyFixture, surprise: true }],
        })).toThrow(/unknown field 'surprise'/);
        expect(() => parseIlliquidAssetRegistry({
            version: 1, assets: [{ ...propertyFixture, kind: 'crypto' }],
        })).toThrow(/kind must be one of/);
        expect(() => parseIlliquidAssetRegistry({
            version: 1, assets: [propertyFixture, propertyFixture],
        })).toThrow(/duplicate id 'prop-1'/);
    });

    it('requires named residual, bracketed uncertainty and evidenced acquisition', () => {
        expect(() => parseIlliquidAssetRegistry({
            version: 1,
            assets: [{ ...propertyFixture, shares: [{ memberId: 'self', basisPoints: 6000 }] }],
        })).toThrow(/residualOwnerLabel/);
        const named = parseIlliquidAssetRegistry({
            version: 1,
            assets: [{
                ...propertyFixture,
                shares: [{ memberId: 'self', basisPoints: 6000 }],
                residualOwnerLabel: 'External co-owner (synthetic)',
            }],
        });
        expect(named.assets[0]?.residualOwnerLabel).toContain('External');
        expect(() => parseIlliquidAssetRegistry({
            version: 1,
            assets: [{
                ...propertyFixture,
                valuations: [{
                    ...propertyFixture.valuations[0],
                    uncertainty: { lowMinorUnits: 1_200_000_000, highMinorUnits: 1_300_000_000 },
                }],
            }],
        })).toThrow(/must bracket/);
        expect(() => parseIlliquidAssetRegistry({
            version: 1,
            assets: [{
                ...propertyFixture,
                acquisition: { ...propertyFixture.acquisition, evidence: ' ' },
            }],
        })).toThrow(/evidence must be a non-empty string/);
    });

    it('refuses events before acquisition and after disposal', () => {
        expect(() => parseIlliquidAssetRegistry({
            version: 1,
            assets: [{
                ...propertyFixture,
                incomeExpenseEvents: [{
                    id: 'early', date: '2019-01-01T00:00:00.000Z', kind: 'rental-income',
                    amountMinorUnits: 100, description: 'x', evidence: 'y',
                }],
            }],
        })).toThrow(/cannot predate acquisition/);
        expect(() => parseIlliquidAssetRegistry({
            version: 1,
            assets: [{
                ...propertyFixture,
                disposal: {
                    date: '2026-11-15T00:00:00.000Z', proceedsMinorUnits: 1,
                    disposalCostMinorUnits: 0, evidence: 'Synthetic sale',
                },
            }],
        })).toThrow(/postdates disposal/);
    });

    it('allocates paise exactly by largest remainder including residual', () => {
        const allocation = allocateIlliquidByShares(
            101,
            [{ memberId: 'a', basisPoints: 3333 }, { memberId: 'b', basisPoints: 3333 }],
            3334,
        );
        expect([...allocation.values()].reduce((sum, v) => sum + v, 0)).toBe(101);
        expect(allocation.get('__residual__')).toBe(34);
    });
});
