import { describe, expect, it } from 'vitest';

import { parseIlliquidAssetRegistry } from '@pfo/models';

import { analyzeIlliquidAssets } from '../src/IlliquidAssetAnalysis.js';

const property = {
    id: 'prop-1', kind: 'property', name: 'Synthetic flat', currency: 'INR',
    ownershipBasis: 'actual',
    shares: [{ memberId: 'self', basisPoints: 6000 }, { memberId: 'spouse', basisPoints: 4000 }],
    acquisition: {
        date: '2020-01-15T00:00:00.000Z', purchaseCostMinorUnits: 800_000_000,
        registrationCostMinorUnits: 48_000_000, otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic sale deed',
    },
    improvements: [
        { id: 'imp-1', date: '2022-06-01T00:00:00.000Z', amountMinorUnits: 50_000_000, description: 'Renovation', evidence: 'Invoice', capitalised: true },
        { id: 'imp-2', date: '2023-06-01T00:00:00.000Z', amountMinorUnits: 2_000_000, description: 'Repaint', evidence: 'Bill', capitalised: false },
    ],
    linkedLoanIds: ['loan-1'],
    incomeExpenseEvents: [
        { id: 'rent-1', date: '2026-11-01T00:00:00.000Z', kind: 'rental-income', amountMinorUnits: 2_500_000, description: 'Rent', evidence: 'Receipt' },
        { id: 'rent-2', date: '2026-12-01T00:00:00.000Z', kind: 'rental-income', amountMinorUnits: 2_500_000, description: 'Rent', evidence: 'Receipt' },
        { id: 'exp-1', date: '2026-12-05T00:00:00.000Z', kind: 'expense', amountMinorUnits: 500_000, description: 'Maintenance', evidence: 'Bill' },
    ],
    valuations: [{
        id: 'val-1', asOf: '2026-12-01T00:00:00.000Z', recordedAt: '2026-12-02T00:00:00.000Z',
        valueMinorUnits: 1_100_000_000, valuationBasis: 'verified',
        valuationSource: 'Synthetic valuation report',
        uncertainty: { lowMinorUnits: 1_000_000_000, highMinorUnits: 1_200_000_000 },
    }],
};

const gold = {
    id: 'gold-1', kind: 'gold', name: 'Synthetic gold', currency: 'INR',
    quantityLabel: '100 g (descriptive only)', ownershipBasis: 'actual',
    shares: [{ memberId: 'spouse', basisPoints: 10000 }],
    acquisition: {
        date: '2021-04-01T00:00:00.000Z', purchaseCostMinorUnits: 50_000_000,
        registrationCostMinorUnits: 0, otherAcquisitionCostMinorUnits: 100_000,
        evidence: 'Synthetic jeweller invoice',
    },
    improvements: [], linkedLoanIds: [], incomeExpenseEvents: [],
    valuations: [{
        id: 'gval-1', asOf: '2025-01-01T00:00:00.000Z', recordedAt: '2025-01-02T00:00:00.000Z',
        valueMinorUnits: 70_000_000, valuationBasis: 'manual-estimate',
        valuationSource: 'Owner estimate (synthetic)',
        uncertainty: { lowMinorUnits: 65_000_000, highMinorUnits: 75_000_000 },
    }],
};

const vehicle = {
    id: 'veh-1', kind: 'vehicle', name: 'Synthetic car', currency: 'INR',
    ownershipBasis: 'actual', shares: [{ memberId: 'self', basisPoints: 10000 }],
    acquisition: {
        date: '2024-12-19T00:00:00.000Z', purchaseCostMinorUnits: 100_000_000,
        registrationCostMinorUnits: 10_000_000, otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic dealer invoice',
    },
    improvements: [], linkedLoanIds: [], incomeExpenseEvents: [], valuations: [],
    depreciation: {
        method: 'straight-line', startDate: '2024-12-19T00:00:00.000Z',
        usefulLifeYears: 10, salvageValueMinorUnits: 10_000_000,
        assumptionLabel: 'Owner assumption: 10-year life (synthetic)',
    },
};

const disposedPe = {
    id: 'pe-1', kind: 'private-equity', name: 'Synthetic PE stake', currency: 'INR',
    ownershipBasis: 'actual', shares: [{ memberId: 'self', basisPoints: 10000 }],
    acquisition: {
        date: '2022-01-01T00:00:00.000Z', purchaseCostMinorUnits: 20_000_000,
        registrationCostMinorUnits: 0, otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic subscription agreement',
    },
    improvements: [], linkedLoanIds: [], incomeExpenseEvents: [], valuations: [],
    disposal: {
        date: '2026-06-01T00:00:00.000Z', proceedsMinorUnits: 35_000_000,
        disposalCostMinorUnits: 500_000, evidence: 'Synthetic exit statement',
    },
};

const registry = parseIlliquidAssetRegistry({
    version: 1, assets: [property, gold, vehicle, disposedPe],
});

describe('analyzeIlliquidAssets', () => {
    it('computes cost basis, value, equity, rent and member shares exactly', () => {
        const result = analyzeIlliquidAssets(registry, {
            asOf: '2026-12-19T00:00:00.000Z', currency: 'INR',
            loanBalances: [{
                loanId: 'loan-1', balanceMinorUnits: 300_000_000,
                asOf: '2026-12-15T00:00:00.000Z', source: 'Synthetic loan statement',
            }],
        });
        const prop = result.assets.find((a) => a.id === 'prop-1');
        // 80,00,000 + 4,80,000 registration + 5,00,000 capitalised; repaint expensed.
        expect(prop?.costBasisMinorUnits).toBe(898_000_000);
        expect(prop?.expensedImprovementMinorUnits).toBe(2_000_000);
        expect(prop?.valueMinorUnits).toBe(1_100_000_000);
        expect(prop?.unrealizedGainMinorUnits).toBe(202_000_000);
        expect(prop?.equityMinorUnits).toBe(800_000_000);
        expect(prop?.netIncomeMinorUnits).toBe(4_500_000);
        expect(prop?.memberShareValueMinorUnits).toEqual({
            self: 660_000_000, spouse: 440_000_000,
        });
        // Verified total: property only. Including estimates adds gold.
        expect(result.totals.verifiedFamilyValueMinorUnits).toBe(1_100_000_000);
        expect(result.totals.includingEstimatesFamilyValueMinorUnits).toBe(1_170_000_000);
        expect(result.totals.uncertaintyLowFamilyMinorUnits).toBe(1_065_000_000);
        expect(result.totals.uncertaintyHighFamilyMinorUnits).toBe(1_275_000_000);
        expect(result.memberFamilyValueMinorUnits).toEqual({
            self: 660_000_000, spouse: 510_000_000,
        });
        // Vehicle unvalued: named, equity total suppressed, no cost substitution.
        expect(result.totals.unvaluedAssetIds).toEqual(['veh-1']);
        expect(result.totals.equityMinorUnits).toBeNull();
        const veh = result.assets.find((a) => a.id === 'veh-1');
        expect(veh?.valueMinorUnits).toBeNull();
        expect(veh?.valueUnavailableReason).toContain('No valuation');
        // Depreciation: ~2 of 10 years on 10,00,000 depreciable (110L-10L paise... in paise 100,000,000).
        expect(veh?.accumulatedDepreciationMinorUnits).toBeGreaterThan(19_000_000);
        expect(veh?.accumulatedDepreciationMinorUnits).toBeLessThan(21_000_000);
        expect(veh?.depreciationAssumptionLabel).toContain('Owner assumption');
        // Disposed PE: realised gain, excluded from current totals.
        const pe = result.assets.find((a) => a.id === 'pe-1');
        expect(pe?.disposed).toBe(true);
        expect(pe?.realizedGainMinorUnits).toBe(14_500_000);
        expect(result.totals.realizedGainMinorUnits).toBe(14_500_000);
        expect(result.totals.currentAssetCount).toBe(3);
        // Gold valuation is stale + estimate: both warnings present.
        expect(result.warnings.some((w) => w.includes('gold-1') && w.includes('stale'))).toBe(true);
        expect(result.warnings.some((w) => w.includes('manual estimate'))).toBe(true);
        expect(result.byKind.map((k) => k.kind)).toEqual(['gold', 'property', 'vehicle']);
    });

    it('makes equity unavailable when a linked-loan balance is missing', () => {
        const result = analyzeIlliquidAssets(registry, {
            asOf: '2026-12-19T00:00:00.000Z', currency: 'INR',
        });
        const prop = result.assets.find((a) => a.id === 'prop-1');
        expect(prop?.equityMinorUnits).toBeNull();
        expect(prop?.equityUnavailableReason).toContain('loan-1');
    });

    it('excludes other-currency assets by name and respects as-of cutoffs', () => {
        const withUsd = parseIlliquidAssetRegistry({
            version: 1,
            assets: [property, { ...gold, id: 'gold-usd', currency: 'USD' }],
        });
        const early = analyzeIlliquidAssets(withUsd, {
            asOf: '2026-11-15T00:00:00.000Z', currency: 'INR',
            loanBalances: [{
                loanId: 'loan-1', balanceMinorUnits: 300_000_000,
                asOf: '2026-11-15T00:00:00.000Z', source: 'Synthetic statement',
            }],
        });
        expect(early.excludedOtherCurrencyAssetIds).toEqual(['gold-usd']);
        // Valuation dated 2026-12-01 is after the cutoff: unvalued then.
        expect(early.totals.unvaluedAssetIds).toEqual(['prop-1']);
        expect(early.assets[0]?.netIncomeMinorUnits).toBe(2_500_000);
    });
    it('reports family-share cost/income/gain and subtracts a shared loan once', () => {
        // Audit probe: two 60%-owned properties (40% external residual),
        // value 2,000,000 each, the SAME loan of 1,500,000 linked to both.
        const coOwned = (id: string): Record<string, unknown> => ({
            id,
            kind: 'property',
            name: `Synthetic ${id}`,
            currency: 'INR',
            ownershipBasis: 'actual',
            shares: [{ memberId: 'self', basisPoints: 6000 }],
            residualOwnerLabel: 'External co-owner (synthetic)',
            acquisition: {
                date: '2020-01-15T00:00:00.000Z',
                purchaseCostMinorUnits: 1_000_000,
                registrationCostMinorUnits: 0,
                otherAcquisitionCostMinorUnits: 0,
                evidence: 'Synthetic sale deed',
            },
            improvements: [],
            linkedLoanIds: ['loan-1'],
            incomeExpenseEvents: [
                {
                    id: `${id}-rent`,
                    date: '2026-11-01T00:00:00.000Z',
                    kind: 'rental-income',
                    amountMinorUnits: 100_000,
                    description: 'Rent',
                    evidence: 'Receipt',
                },
            ],
            valuations: [
                {
                    id: `${id}-val`,
                    asOf: '2026-12-01T00:00:00.000Z',
                    recordedAt: '2026-12-02T00:00:00.000Z',
                    valueMinorUnits: 2_000_000,
                    valuationBasis: 'verified',
                    valuationSource: 'Synthetic valuation report',
                    uncertainty: { lowMinorUnits: 1_900_000, highMinorUnits: 2_100_000 },
                },
            ],
        });
        const result = analyzeIlliquidAssets(
            parseIlliquidAssetRegistry({
                version: 1,
                assets: [coOwned('prop-a'), coOwned('prop-b')],
            }),
            {
                asOf: '2026-12-19T00:00:00.000Z',
                currency: 'INR',
                loanBalances: [
                    {
                        loanId: 'loan-1',
                        balanceMinorUnits: 1_500_000,
                        asOf: '2026-12-15T00:00:00.000Z',
                        source: 'Synthetic loan statement',
                    },
                ],
            },
        );
        // Family value 60% of 4,000,000; loan subtracted once, not per asset.
        expect(result.totals.verifiedFamilyValueMinorUnits).toBe(2_400_000);
        expect(result.totals.equityMinorUnits).toBe(900_000);
        // Totals are family-share, matching the value basis.
        expect(result.totals.costBasisMinorUnits).toBe(1_200_000);
        expect(result.totals.netIncomeMinorUnits).toBe(120_000);
        expect(result.byKind[0]?.costBasisMinorUnits).toBe(1_200_000);
        for (const asset of result.assets) {
            // Whole-asset fields stay whole-asset; familyShare* are 60%.
            expect(asset.costBasisMinorUnits).toBe(1_000_000);
            expect(asset.familyShareCostBasisMinorUnits).toBe(600_000);
            expect(asset.familyShareValueMinorUnits).toBe(1_200_000);
            expect(asset.unrealizedGainMinorUnits).toBe(1_000_000);
            expect(asset.familyShareUnrealizedGainMinorUnits).toBe(600_000);
            expect(asset.netIncomeMinorUnits).toBe(100_000);
            expect(asset.familyShareNetIncomeMinorUnits).toBe(60_000);
            // Shared loan: no invented per-asset allocation.
            expect(asset.equityMinorUnits).toBeNull();
            expect(asset.familyShareEquityMinorUnits).toBeNull();
            expect(asset.equityUnavailableReason).toContain('loan-1');
        }
        expect(result.assets[0]?.equityUnavailableReason).toContain('prop-b');
        expect(result.assets[1]?.equityUnavailableReason).toContain('prop-a');
        expect(result.warnings.some((w) => w.includes('subtracts each distinct loan once'))).toBe(
            true,
        );
    });

    it('family-share equity for an unshared loan and family-share realised gain', () => {
        const single = {
            id: 'prop-single',
            kind: 'property',
            name: 'Synthetic single',
            currency: 'INR',
            ownershipBasis: 'actual',
            shares: [{ memberId: 'self', basisPoints: 6000 }],
            residualOwnerLabel: 'External co-owner (synthetic)',
            acquisition: {
                date: '2020-01-15T00:00:00.000Z',
                purchaseCostMinorUnits: 1_000_000,
                registrationCostMinorUnits: 0,
                otherAcquisitionCostMinorUnits: 0,
                evidence: 'Synthetic sale deed',
            },
            improvements: [],
            linkedLoanIds: ['loan-9'],
            incomeExpenseEvents: [],
            valuations: [
                {
                    id: 'val-single',
                    asOf: '2026-12-01T00:00:00.000Z',
                    recordedAt: '2026-12-02T00:00:00.000Z',
                    valueMinorUnits: 2_000_000,
                    valuationBasis: 'verified',
                    valuationSource: 'Synthetic valuation report',
                    uncertainty: { lowMinorUnits: 1_900_000, highMinorUnits: 2_100_000 },
                },
            ],
        };
        const sold = {
            id: 'pe-sold',
            kind: 'private-equity',
            name: 'Synthetic sold stake',
            currency: 'INR',
            ownershipBasis: 'actual',
            shares: [{ memberId: 'self', basisPoints: 6000 }],
            residualOwnerLabel: 'External co-owner (synthetic)',
            acquisition: {
                date: '2022-01-01T00:00:00.000Z',
                purchaseCostMinorUnits: 1_000_000,
                registrationCostMinorUnits: 0,
                otherAcquisitionCostMinorUnits: 0,
                evidence: 'Synthetic subscription agreement',
            },
            improvements: [],
            linkedLoanIds: [],
            incomeExpenseEvents: [
                {
                    id: 'sold-exp',
                    date: '2026-01-01T00:00:00.000Z',
                    kind: 'expense',
                    amountMinorUnits: 50_001,
                    description: 'Fees',
                    evidence: 'Bill',
                },
            ],
            valuations: [],
            disposal: {
                date: '2026-06-01T00:00:00.000Z',
                proceedsMinorUnits: 3_000_000,
                disposalCostMinorUnits: 0,
                evidence: 'Synthetic exit statement',
            },
        };
        const result = analyzeIlliquidAssets(
            parseIlliquidAssetRegistry({ version: 1, assets: [single, sold] }),
            {
                asOf: '2026-12-19T00:00:00.000Z',
                currency: 'INR',
                loanBalances: [
                    {
                        loanId: 'loan-9',
                        balanceMinorUnits: 500_000,
                        asOf: '2026-12-15T00:00:00.000Z',
                        source: 'Synthetic loan statement',
                    },
                ],
            },
        );
        const prop = result.assets.find((a) => a.id === 'prop-single');
        // Whole-asset equity 2,000,000-500,000; family equity is the
        // 60% family value minus the family's loan in full.
        expect(prop?.equityMinorUnits).toBe(1_500_000);
        expect(prop?.familyShareEquityMinorUnits).toBe(700_000);
        expect(result.totals.equityMinorUnits).toBe(700_000);
        const pe = result.assets.find((a) => a.id === 'pe-sold');
        // Realised gain 2,000,000 whole-asset; family share 60%.
        expect(pe?.realizedGainMinorUnits).toBe(2_000_000);
        expect(pe?.familyShareRealizedGainMinorUnits).toBe(1_200_000);
        expect(result.totals.realizedGainMinorUnits).toBe(1_200_000);
        // Negative net income is share-allocated with sign preserved:
        // 60% of -50,001 by largest remainder is -30,001.
        expect(pe?.netIncomeMinorUnits).toBe(-50_001);
        expect(pe?.familyShareNetIncomeMinorUnits).toBe(-30_001);
        expect(result.totals.netIncomeMinorUnits).toBe(-30_001);
        // Disposed asset cost does not enter current cost totals.
        expect(result.totals.costBasisMinorUnits).toBe(600_000);
    });
});
