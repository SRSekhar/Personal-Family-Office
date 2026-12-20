import { describe, expect, it } from 'vitest';

import { analyzeConsolidatedFamilyWealth } from '@pfo/analytics';
import { parseConsolidatedFamilyWealthRecords as parseCanonical } from '@pfo/models';

import { summarizeValidatedBackup, validateBackupPayload } from '../backup.js';
import {
    consolidateFamilyNetWorth,
    emptyConsolidatedFamilyWealthRecords,
    parseConsolidatedFamilyWealthRecords,
} from '../family-shared-ownership.js';

const records = {
    version: 1,
    sharedAssets: [{
        id: 'asset-home', description: 'Family home (synthetic)', assetClass: 'Real estate',
        valueMinorUnits: 800000000, ownershipBasis: 'actual', valuationBasis: 'manual-estimate',
        valuationSource: 'owner estimate (synthetic)', asOf: '2026-12-01T00:00:00.000Z',
        recordedAt: '2026-12-02T00:00:00.000Z', illiquid: true,
        uncertainty: { lowMinorUnits: 700000000, highMinorUnits: 900000000 },
        shares: [{ memberId: 'self', basisPoints: 6000 }, { memberId: 'spouse', basisPoints: 3000 }],
        residualOwnerLabel: 'External co-owner (synthetic)',
    }],
    sharedLiabilities: [{
        id: 'liability-loan', description: 'Home loan (synthetic)', amountMinorUnits: 30000000,
        valuationBasis: 'verified', valuationSource: 'bank statement (synthetic)',
        asOf: '2026-12-01T00:00:00.000Z',
        shares: [{ memberId: 'self', basisPoints: 5000 }, { memberId: 'spouse', basisPoints: 5000 }],
    }],
    interFamilyBalances: [{
        id: 'balance-1', lenderMemberId: 'self', borrowerMemberId: 'spouse',
        amountMinorUnits: 5000000, description: 'Loan to spouse (synthetic)',
        evidence: 'transfer record (synthetic)', asOf: '2026-12-01T00:00:00.000Z',
    }],
};

const REQUIRED = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations',
    'investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements',
    'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications',
    'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
    'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts',
    'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue',
    'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals',
    'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];

function minimalV16(extra = {}) {
    const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z', ...extra };
    for (const key of REQUIRED) payload[key] = [];
    return payload;
}

describe('family shared ownership mirror (Mission 10 F persistence)', () => {
    it('parses identically to the canonical models parser', () => {
        expect(parseConsolidatedFamilyWealthRecords(records)).toEqual(parseCanonical(records));
        expect(parseConsolidatedFamilyWealthRecords(emptyConsolidatedFamilyWealthRecords()))
            .toEqual(parseCanonical(emptyConsolidatedFamilyWealthRecords()));
    });

    it('rejects invalid records the canonical parser rejects', () => {
        const badShares = structuredClone(records);
        badShares.sharedAssets[0].shares = [{ memberId: 'self', basisPoints: 6000 }];
        delete badShares.sharedAssets[0].residualOwnerLabel;
        expect(() => parseConsolidatedFamilyWealthRecords(badShares)).toThrow(/residualOwnerLabel/);
        expect(() => parseCanonical(badShares)).toThrow(/residualOwnerLabel/);
        const noUncertainty = structuredClone(records);
        delete noUncertainty.sharedAssets[0].uncertainty;
        expect(() => parseConsolidatedFamilyWealthRecords(noUncertainty)).toThrow(/uncertainty/);
        expect(() => parseConsolidatedFamilyWealthRecords({ ...records, version: 2 })).toThrow(/version/);
        expect(() => parseConsolidatedFamilyWealthRecords({ ...records, extra: [] })).toThrow(/extra/);
    });

    it('consolidates without double counting and matches canonical analysis', () => {
        const manualHoldings = [{
            id: 'manual-1', memberId: 'self', description: 'Gold (synthetic)',
            valueMinorUnits: 10000000, valuationBasis: 'verified',
        }, {
            // Same id as the shared asset: counted once (manual), excluded shared.
            id: 'asset-home', memberId: 'self', description: 'Family home (synthetic)',
            valueMinorUnits: 800000000, valuationBasis: 'manual-estimate',
        }];
        const result = consolidateFamilyNetWorth({
            memberIds: ['self', 'spouse'], manualHoldings, records,
        });
        const canonical = analyzeConsolidatedFamilyWealth(['self', 'spouse'], records);
        // Shared home excluded (manual duplicate): family verified is
        // manual gold 10,000,000 − shared loan 30,000,000; inter-family excluded.
        expect(result.family.netWorthVerifiedMinorUnits).toBe(-20000000);
        expect(result.family.interFamilyExcludedMinorUnits).toBe(5000000);
        expect(result.family.excludedSharedAssets).toHaveLength(1);
        expect(result.family.residualLiabilitiesMinorUnits).toBe(0);
        // Member net worths (incl. inter-family) sum to family + manual-only
        // adjustment: canonical family verified −30,000,000 + manual 10,000,000.
        const memberSum = result.members.reduce((sum, m) => sum + m.netWorthVerifiedMinorUnits, 0);
        expect(memberSum).toBe(result.family.netWorthVerifiedMinorUnits);
        expect(canonical.family.netWorthVerifiedMinorUnits).toBe(-30000000);
        expect(canonical.family.interFamilyExcludedMinorUnits)
            .toBe(result.family.interFamilyExcludedMinorUnits);
    });

    it('counts shared assets when no manual duplicate exists, residual disclosed', () => {
        const result = consolidateFamilyNetWorth({ memberIds: ['self', 'spouse'], records });
        // Family share of home 90% of 800,000,000 estimated; loan verified.
        expect(result.family.sharedAssetsEstimatedMinorUnits).toBe(720000000);
        expect(result.family.residualAssetsMinorUnits).toBe(80000000);
        expect(result.family.residualOwnerLabels).toEqual(['External co-owner (synthetic)']);
        expect(result.family.illiquidUncertainty).toEqual({
            lowMinorUnits: 630000000, recordedMinorUnits: 720000000, highMinorUnits: 810000000,
        });
        const canonical = analyzeConsolidatedFamilyWealth(['self', 'spouse'], records);
        expect(result.family.netWorthIncludingEstimatesMinorUnits)
            .toBe(canonical.family.netWorthIncludingEstimatesMinorUnits);
        expect(result.family.netWorthVerifiedMinorUnits)
            .toBe(canonical.family.netWorthVerifiedMinorUnits);
    });
});

describe('consolidatedFamilyWealthRecords backup collection', () => {
    it('round-trips through backup validation and summary', () => {
        const validated = validateBackupPayload(
            minimalV16({ consolidatedFamilyWealthRecords: records }), 'INR');
        expect(validated.includesConsolidatedFamilyWealthRecords).toBe(true);
        expect(validated.consolidatedFamilyWealthRecords).toEqual(parseCanonical(records));
        const summary = summarizeValidatedBackup(validated);
        expect(summary.sharedAssetCount).toBe(1);
        expect(summary.sharedLiabilityCount).toBe(1);
        expect(summary.interFamilyBalanceCount).toBe(1);
        // Re-export shape validates again byte-stable.
        const again = validateBackupPayload(
            minimalV16({ consolidatedFamilyWealthRecords: validated.consolidatedFamilyWealthRecords }), 'INR');
        expect(JSON.stringify(again.consolidatedFamilyWealthRecords))
            .toBe(JSON.stringify(validated.consolidatedFamilyWealthRecords));
    });

    it('preserves absence for older backups and refuses invalid records', () => {
        const validated = validateBackupPayload(minimalV16(), 'INR');
        expect(validated.consolidatedFamilyWealthRecords).toBeUndefined();
        expect(validated.includesConsolidatedFamilyWealthRecords).toBeUndefined();
        const bad = structuredClone(records);
        bad.interFamilyBalances[0].borrowerMemberId = 'self';
        expect(() => validateBackupPayload(
            minimalV16({ consolidatedFamilyWealthRecords: bad }), 'INR')).toThrow(/consolidated family wealth/i);
    });
});

describe('beneficial-vs-legal-title split mirror (gap wave T)', () => {
    it('separates actual, beneficial and unspecified assets', () => {
        const withBeneficial = structuredClone(records);
        withBeneficial.sharedAssets.push({
            id: 'asset-beneficial', description: 'Shares held beneficially (synthetic)',
            assetClass: 'Equity', valueMinorUnits: 20000000, ownershipBasis: 'beneficial',
            valuationBasis: 'verified', valuationSource: 'demat statement (synthetic)',
            asOf: '2026-12-01T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z',
            illiquid: false,
            shares: [{ memberId: 'self', basisPoints: 2500 }, { memberId: 'spouse', basisPoints: 7500 }],
        });
        const result = consolidateFamilyNetWorth({
            memberIds: ['self', 'spouse'],
            manualHoldings: [{
                id: 'manual-1', memberId: 'self', description: 'Gold (synthetic)',
                valueMinorUnits: 10000000, valuationBasis: 'verified',
            }],
            records: withBeneficial,
        });
        const split = result.family.ownershipSplit;
        // Home is estimated actual, family share 90% of 800,000,000.
        expect(split.actual.assetsEstimatedMinorUnits).toBe(720000000);
        expect(split.actual.assetsVerifiedMinorUnits).toBe(0);
        expect(split.beneficial.assetsVerifiedMinorUnits).toBe(20000000);
        // Manual gold carries no basis in this fixture: unspecified, not assumed actual.
        expect(split.unspecified.assetsVerifiedMinorUnits).toBe(10000000);
        expect(result.family.liabilitiesOwnershipBasisNotRecorded.verifiedMinorUnits)
            .toBe(30000000);
    });
});

describe('duplicate manual holdings (integrity audit)', () => {
    it('refuses duplicate manual holding ids instead of double-counting', () => {
        const holding = {
            id: 'manual-1', memberId: 'self', description: 'Gold (synthetic)',
            valueMinorUnits: 100000, valuationBasis: 'verified',
        };
        expect(() => consolidateFamilyNetWorth({
            memberIds: ['self'], manualHoldings: [holding, { ...holding }], records: emptyConsolidatedFamilyWealthRecords(),
        })).toThrow(/Duplicate manual holding id/);
    });
});
