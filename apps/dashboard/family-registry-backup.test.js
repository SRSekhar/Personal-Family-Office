import { describe, expect, it } from 'vitest';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';

const registry = {
    familyMembers: [
        { id: 'm1', name: 'Self', relationship: 'self' },
        { id: 'm2', name: 'Spouse', relationship: 'spouse' },
    ],
    familyInstitutions: [
        { id: 'i1', name: 'Example Broker', kind: 'broker' },
        { id: 'i2', name: 'Example Bank', kind: 'bank' },
    ],
    familyAccounts: [
        {
            id: 'a1',
            name: 'Brokerage',
            memberId: 'm1',
            institutionId: 'i1',
            type: 'Brokerage',
            currency: 'INR',
            ownershipBasis: 'actual',
            fractionalSharesAllowed: false,
        },
        {
            id: 'a2',
            name: 'Fixed Deposit',
            memberId: 'm2',
            institutionId: 'i2',
            type: 'FixedDeposit',
            currency: 'INR',
            ownershipBasis: 'beneficial',
            fractionalSharesAllowed: false,
        },
    ],
    familyManualHoldings: [
        {
            id: 'ppf-1',
            memberId: 'm1',
            accountId: 'a2',
            assetClass: 'ppf',
            description: 'SBI PPF',
            valueMinorUnits: 300000,
            ownershipBasis: 'actual',
            valuationBasis: 'verified',
            valuationSource: 'SBI PPF passbook 2026-11-15',
            asOf: '2026-11-15T00:00:00.000Z',
            recordedAt: '2026-11-15T00:00:00.000Z',
        },
        {
            id: 'house-1',
            memberId: 'm1',
            assetClass: 'real-estate',
            description: 'Family home',
            valueMinorUnits: 5000000,
            ownershipBasis: 'actual',
            valuationBasis: 'manual-estimate',
            valuationSource: 'owner estimate, November 2026',
            asOf: '2026-11-01T00:00:00.000Z',
            recordedAt: '2026-11-01T00:00:00.000Z',
        },
    ],
    familyLiabilities: [
        {
            memberId: 'm1',
            institutionId: 'i2',
            description: 'Home loan',
            amountMinorUnits: 500000,
            basis: 'verified',
        },
    ],
};

function payload(schemaVersion = 14, overrides = {}) {
    return {
        schemaVersion,
        currency: 'INR',
        exportedAt: '2026-11-15T00:00:00.000Z',
        records: [],
        goals: [],
        cashFlowEntries: [],
        budgets: [],
        historicalSnapshots: [],
        investmentAccounts: [],
        investmentInstruments: [],
        investmentTransactions: [],
        investmentValuations: [],
        investmentCashAccounts: [],
        investmentCashMovements: [],
        investmentCashTransfers: [],
        investmentCashStatements: [],
        investmentAllocationPolicies: [],
        investmentConcentrationPolicies: [],
        investmentExposureClassifications: [],
        investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [],
        investmentDrawdownCalendars: [],
        ...(schemaVersion >= 13 ? { investmentStatementEvidence: [] } : {}),
        ...(schemaVersion >= 14 ? registry : {}),
        ...overrides,
    };
}

describe('family registry backup compatibility', () => {
    it('accepts schema v14 and includes the registry collections in the validated payload', () => {
        const result = validateBackupPayload(payload(), 'INR');
        expect(result).toMatchObject({
            includesFamilyRegistry: true,
            familyMembers: registry.familyMembers,
            familyInstitutions: registry.familyInstitutions,
            familyAccounts: registry.familyAccounts,
            familyManualHoldings: registry.familyManualHoldings,
            familyLiabilities: registry.familyLiabilities,
        });
        expect(summarizeValidatedBackup(result)).toMatchObject({
            includesFamilyRegistry: true,
            familyMemberCount: 2,
            familyInstitutionCount: 2,
            familyAccountCount: 2,
            familyManualHoldingCount: 2,
            familyLiabilityCount: 1,
        });
    });

    it('rejects schema v14 when a registry collection is absent or invalid', () => {
        const missing = payload();
        delete missing.familyAccounts;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow(/unsupported backup format/i);

        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyAccounts: [{ ...registry.familyAccounts[0], memberId: 'ghost' }],
                }),
                'INR',
            ),
        ).toThrow(/unknown member/i);
        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyAccounts: [{ ...registry.familyAccounts[0], institutionId: 'ghost' }],
                }),
                'INR',
            ),
        ).toThrow(/unknown institution/i);
        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyManualHoldings: [
                        { ...registry.familyManualHoldings[0], valueMinorUnits: 300000.5 },
                    ],
                }),
                'INR',
            ),
        ).toThrow(/non-negative integer/i);
        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyManualHoldings: [
                        { ...registry.familyManualHoldings[0], valueMinorUnits: -1 },
                    ],
                }),
                'INR',
            ),
        ).toThrow(/non-negative integer/i);
        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyLiabilities: [{ ...registry.familyLiabilities[0], basis: 'guess' }],
                }),
                'INR',
            ),
        ).toThrow(/basis is unsupported/i);
        expect(() =>
            validateBackupPayload(
                payload(14, {
                    familyMembers: [registry.familyMembers[0], registry.familyMembers[0]],
                }),
                'INR',
            ),
        ).toThrow(/IDs must be unique/i);
    });

    it('continues to import schema v13 without inventing a family registry', () => {
        const result = validateBackupPayload(payload(13), 'INR');
        expect(result).not.toHaveProperty('includesFamilyRegistry');
        expect(result).not.toHaveProperty('familyMembers');
        expect(result).not.toHaveProperty('familyAccounts');
        expect(result).not.toHaveProperty('familyLiabilities');
    });
});
