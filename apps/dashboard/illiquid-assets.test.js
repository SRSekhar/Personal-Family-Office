import { describe, expect, it } from 'vitest';

import {
    buildIlliquidAssetRecord,
    readIlliquidAssets,
    upsertIlliquidAsset,
    summarizeIlliquidAssets,
    validateIlliquidAssetCollection,
    ILLIQUID_ASSETS_STORAGE_NAMESPACE,
} from './illiquid-assets.js';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';

const property = {
    id: 'prop-1', kind: 'property', name: 'Synthetic flat', currency: 'INR',
    ownershipBasis: 'actual',
    shares: [{ memberId: 'self', basisPoints: 6000 }, { memberId: 'spouse', basisPoints: 4000 }],
    acquisition: {
        date: '2020-01-15T00:00:00.000Z', purchaseCostMinorUnits: 800_000_000,
        registrationCostMinorUnits: 48_000_000, otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic sale deed',
    },
    improvements: [], linkedLoanIds: ['loan-1'],
    incomeExpenseEvents: [{
        id: 'rent-1', date: '2026-12-01T00:00:00.000Z', kind: 'rental-income',
        amountMinorUnits: 2_500_000, description: 'Rent', evidence: 'Receipt',
    }],
    valuations: [{
        id: 'val-1', asOf: '2026-12-01T00:00:00.000Z', recordedAt: '2026-12-02T00:00:00.000Z',
        valueMinorUnits: 1_100_000_000, valuationBasis: 'verified',
        valuationSource: 'Synthetic valuation report',
        uncertainty: { lowMinorUnits: 1_000_000_000, highMinorUnits: 1_200_000_000 },
    }],
};

describe('illiquid-assets dashboard collection', () => {
    it('validates and summarizes without substituting cost for value', () => {
        const summary = summarizeIlliquidAssets([property], '2026-12-19T00:00:00.000Z');
        expect(summary.verifiedValueMinorUnits).toBe(1_100_000_000);
        expect(summary.costBasisMinorUnits).toBe(848_000_000);
        expect(summary.netIncomeMinorUnits).toBe(2_500_000);
        const unvalued = summarizeIlliquidAssets(
            [{ ...property, valuations: [] }], '2026-12-19T00:00:00.000Z');
        expect(unvalued.rows[0].valueMinorUnits).toBeNull();
        expect(unvalued.verifiedValueMinorUnits).toBe(0);
    });

    it('refuses invalid records and corrupt storage fail-closed', () => {
        expect(() => validateIlliquidAssetCollection([{ ...property, kind: 'crypto' }]))
            .toThrow(/kind must be one of/);
        expect(() => validateIlliquidAssetCollection([{
            ...property,
            valuations: [{ ...property.valuations[0], uncertainty: undefined }],
        }])).toThrow(/uncertainty is required/);
        const storage = {
            getItem: (key) => (key === ILLIQUID_ASSETS_STORAGE_NAMESPACE ? '{broken' : null),
        };
        expect(readIlliquidAssets(storage)).toEqual({ ok: false, present: true, assets: [] });
        expect(readIlliquidAssets({ getItem: () => null }))
            .toEqual({ ok: true, present: false, assets: [] });
    });

    it('round-trips through the optional v16 backup collection; absence preserved', () => {
        const required = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
            'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
            'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
            'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies',
            'investmentConcentrationPolicies', 'investmentExposureClassifications',
            'investmentExposurePolicies', 'investmentDrawdownSnapshots',
            'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers',
            'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities',
            'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory',
            'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals',
            'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];
        const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z' };
        for (const key of required) payload[key] = [];
        const absent = validateBackupPayload(payload, 'INR');
        expect(absent.illiquidAssets).toBeUndefined();
        expect(absent.includesIlliquidAssets).toBeUndefined();
        const present = validateBackupPayload({ ...payload, illiquidAssets: [property] }, 'INR');
        expect(present.includesIlliquidAssets).toBe(true);
        expect(present.illiquidAssets).toEqual([property]);
        expect(summarizeValidatedBackup(present).illiquidAssetCount).toBe(1);
        expect(() => validateBackupPayload(
            { ...payload, illiquidAssets: [{ ...property, kind: 'crypto' }] }, 'INR'))
            .toThrow(/kind must be one of/);
    });

    it('builds a validated record from form input and edits preserving history', () => {
        const created = buildIlliquidAssetRecord({
            id: 'gold-1', name: 'Synthetic gold', kind: 'gold', currency: 'INR',
            ownershipBasis: 'beneficial', sharesText: 'self:5000, spouse:5000',
            acquisitionDate: '2024-04-01', purchaseCostMinorUnits: 50_000_000,
            registrationCostMinorUnits: 0, otherAcquisitionCostMinorUnits: 0,
            acquisitionEvidence: 'Synthetic invoice',
            valuationValueMinorUnits: 60_000_000, valuationLowMinorUnits: 58_000_000,
            valuationHighMinorUnits: 62_000_000, valuationBasis: 'manual-estimate',
            valuationSource: 'Owner estimate', valuationAsOfDate: '2026-12-01',
            valuationId: 'val-gold-1', recordedAt: '2026-12-19T00:00:00.000Z',
        });
        expect(created.ownershipBasis).toBe('beneficial');
        expect(created.valuations).toHaveLength(1);
        const edited = buildIlliquidAssetRecord({
            name: 'Synthetic gold (renamed)', kind: 'gold', currency: 'INR',
            ownershipBasis: 'beneficial', sharesText: 'self:10000',
            acquisitionDate: '2024-04-01', purchaseCostMinorUnits: 50_000_000,
            registrationCostMinorUnits: 0, otherAcquisitionCostMinorUnits: 0,
            acquisitionEvidence: 'Synthetic invoice',
            valuationValueMinorUnits: null,
        }, { ...created, linkedLoanIds: ['loan-9'] });
        expect(edited.id).toBe('gold-1');
        expect(edited.valuations).toHaveLength(1); // history preserved, none appended
        expect(edited.linkedLoanIds).toEqual(['loan-9']);
        expect(upsertIlliquidAsset([created], edited)).toEqual([edited]);
        expect(() => buildIlliquidAssetRecord({
            id: 'x', name: 'X', kind: 'gold', currency: 'INR', ownershipBasis: 'actual',
            sharesText: 'self:5000', acquisitionDate: '2024-04-01',
            purchaseCostMinorUnits: 100, registrationCostMinorUnits: 0,
            otherAcquisitionCostMinorUnits: 0, acquisitionEvidence: 'Invoice',
            valuationValueMinorUnits: null,
        })).toThrow(/residualOwnerLabel/);
    });

    it('summarizes family share only and separates currencies (audit S4-2)', () => {
        const sixty = (id, currency) => ({
            ...property, id, currency,
            shares: [{ memberId: 'self', basisPoints: 6000 }],
            residualOwnerLabel: 'External co-owner',
            acquisition: { ...property.acquisition, purchaseCostMinorUnits: 1000000,
                registrationCostMinorUnits: 0 },
            incomeExpenseEvents: [],
            valuations: [{ ...property.valuations[0], valueMinorUnits: 2000000,
                uncertainty: { lowMinorUnits: 1900000, highMinorUnits: 2100000 } }],
        });
        const summary = summarizeIlliquidAssets(
            [sixty('inr-1', 'INR'), sixty('usd-1', 'USD')], '2026-12-19T00:00:00.000Z');
        // 60% of 2,000,000 INR; the USD asset never enters INR totals.
        expect(summary.verifiedValueMinorUnits).toBe(1200000);
        expect(summary.includingEstimatesValueMinorUnits).toBe(1200000);
        expect(summary.costBasisMinorUnits).toBe(600000);
        expect(summary.byCurrency.USD.verifiedValueMinorUnits).toBe(1200000);
        expect(summary.rows[0].fullValueMinorUnits).toBe(2000000);
        expect(summary.rows[0].valueMinorUnits).toBe(1200000);
    });
});
