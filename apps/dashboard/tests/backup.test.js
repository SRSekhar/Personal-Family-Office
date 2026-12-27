import { describe, expect, it } from 'vitest';
import { summarizeValidatedBackup, validateBackupPayload } from '../backup.js';
import { persistLedgerWorkspaceCollections, readLedgerWorkspaceCollections } from '../ledger-workspace-collections.js';

const validRecords = [
    { name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 1250 },
    { name: 'Home loan', category: 'Home loan', type: 'liability', value: 500 }
];
const validGoal = {
    id: 'goal-1',
    name: 'Emergency fund',
    targetAmount: 500000,
    currentAmount: 125000,
    targetDate: '2027-12-31',
    createdAt: '2026-10-19T00:00:00.000Z',
    updatedAt: '2026-10-19T00:00:00.000Z'
};
const validBackup = { schemaVersion: 1, currency: 'INR', records: validRecords };

describe('validateBackupPayload', () => {
    it('accepts a legacy version 1 backup and indicates goals are absent', () => {
        expect(validateBackupPayload(validBackup, 'INR')).toEqual({
            schemaVersion: 1, currency: 'INR', exportedAt: null,
            records: validRecords,
            goals: [],
            cashFlowEntries: [],
            budgets: [],
            historicalSnapshots: [],
            includesGoals: false,
            includesCashFlow: false,
            includesHistoricalSnapshots: false
        });
    });

    it('accepts version 2 backups with valid goals', () => {
        expect(validateBackupPayload({
            schemaVersion: 2, currency: 'INR', records: validRecords, goals: [validGoal]
        }, 'INR')).toEqual({
            schemaVersion: 2, currency: 'INR', exportedAt: null,
            records: validRecords,
            goals: [validGoal],
            cashFlowEntries: [],
            budgets: [],
            historicalSnapshots: [],
            includesGoals: true,
            includesCashFlow: false,
            includesHistoricalSnapshots: false
        });
    });

    it('allows an empty goals collection in a version 2 backup', () => {
        expect(validateBackupPayload({
            schemaVersion: 2, currency: 'INR', records: validRecords, goals: []
        }, 'INR')).toMatchObject({ records: validRecords, goals: [], includesGoals: true });
    });

    it('rejects a backup with a different currency before returning records', () => {
        expect(() => validateBackupPayload({ ...validBackup, currency: 'USD' }, 'INR'))
            .toThrow('Backup currency must be INR');
    });

    it('rejects a backup with a missing currency', () => {
        expect(() => validateBackupPayload({ schemaVersion: 1, records: validRecords }, 'INR'))
            .toThrow('Backup currency must be INR');
    });

    it('rejects unsupported schemas and malformed version 2 shape', () => {
        expect(() => validateBackupPayload({ ...validBackup, schemaVersion: 5 }, 'INR'))
            .toThrow('Unsupported backup format');
        expect(() => validateBackupPayload({ ...validBackup, schemaVersion: 2 }, 'INR'))
            .toThrow('Unsupported backup format');
    });

    it('rejects invalid records without partially returning an import', () => {
        const invalidBackup = {
            ...validBackup,
            records: [...validRecords, { name: '', category: 'Other', type: 'asset', value: 1 }]
        };
        expect(() => validateBackupPayload(invalidBackup, 'INR'))
            .toThrow('invalid financial record');
    });

    it('trims record names and categories', () => {
        expect(validateBackupPayload({
            schemaVersion: 1,
            currency: 'INR',
            records: [{ name: ' Savings ', category: ' Cash & deposits ', type: 'asset', value: 1250 }]
        }, 'INR')).toMatchObject({
            records: [{ name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 1250 }],
            includesGoals: false
        });
    });

    it.each([
        ['invalid target', { targetAmount: 0 }],
        ['invalid calendar date', { targetDate: '2027-02-29' }],
        ['invalid timestamp', { updatedAt: 'not-a-date' }]
    ])('rejects a goal with %s', (_label, changes) => {
        expect(() => validateBackupPayload({
            schemaVersion: 2, currency: 'INR', records: validRecords, goals: [{ ...validGoal, ...changes }]
        }, 'INR')).toThrow('invalid financial goal');
    });

    it('rejects duplicate goal IDs', () => {
        expect(() => validateBackupPayload({
            schemaVersion: 2, currency: 'INR', records: validRecords,
            goals: [validGoal, { ...validGoal, name: 'Duplicate' }]
        }, 'INR')).toThrow('invalid financial goal');
    });

    it('strips unknown fields from imported goals', () => {
        const result = validateBackupPayload({
            schemaVersion: 2, currency: 'INR', records: validRecords,
            goals: [{ ...validGoal, unexpected: 'not persisted' }]
        }, 'INR');
        expect(result.goals[0]).not.toHaveProperty('unexpected');
    });
});

const validCashFlowEntry = {
    id: 'entry-1', date: '2026-10-01', type: 'expense', category: 'Food',
    description: 'Groceries', amount: 25, recurring: false
};
const validBudget = { month: '2026-10', category: 'Food', amount: 200 };

describe('version 3 full workspace backup validation', () => {
    const version3 = {
        schemaVersion: 3, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget]
    };

    it('validates all persisted data collections in schema version 3 and preserves compatibility', () => {
        expect(validateBackupPayload(version3, 'INR')).toEqual({
            schemaVersion: 3, currency: 'INR', exportedAt: null,
            records: validRecords,
            goals: [validGoal],
            cashFlowEntries: [validCashFlowEntry],
            budgets: [validBudget],
            historicalSnapshots: [],
            includesGoals: true,
            includesCashFlow: true,
            includesHistoricalSnapshots: false
        });
    });

    it('rejects invalid cash-flow entries and duplicate budget categories before restore', () => {
        expect(() => validateBackupPayload({
            ...version3, cashFlowEntries: [{ ...validCashFlowEntry, amount: -1 }]
        }, 'INR')).toThrow('invalid or duplicate transaction');
        expect(() => validateBackupPayload({
            ...version3, budgets: [validBudget, { ...validBudget, category: ' food ' }]
        }, 'INR')).toThrow('duplicate month/category');
    });

    it('rejects a full backup when either cash-flow transactions or budgets are missing', () => {
        expect(() => validateBackupPayload({ ...version3, budgets: undefined }, 'INR')).toThrow('Unsupported backup format');
        expect(() => validateBackupPayload({ ...version3, cashFlowEntries: undefined }, 'INR')).toThrow('Unsupported backup format');
    });
});


describe('validated backup import preview', () => {
    it('summarizes all collections and financial totals for a full workspace backup', () => {
        const validated = validateBackupPayload({
            schemaVersion: 3,
            currency: 'INR',
            records: validRecords,
            goals: [validGoal],
            cashFlowEntries: [validCashFlowEntry],
            budgets: [validBudget]
        }, 'INR');

        expect(summarizeValidatedBackup(validated)).toEqual({
            schemaVersion: 3,
            currency: 'INR',
            exportedAt: null,
            recordCount: 2,
            assets: 1250,
            liabilities: 500,
            netWorth: 750,
            includesGoals: true,
            goalCount: 1,
            includesCashFlow: true,
            cashFlowTransactionCount: 1,
            cashFlowIncome: 0,
            cashFlowExpenses: 25,
            cashFlowNet: -25,
            budgetCount: 1,
            includesHistoricalSnapshots: false,
            historicalSnapshotCount: null
        });
    });

    it('marks collections absent from legacy backups as not included rather than implying they will be replaced', () => {
        const validated = validateBackupPayload(validBackup, 'INR');
        expect(summarizeValidatedBackup(validated)).toEqual({
            schemaVersion: 1,
            currency: 'INR',
            exportedAt: null,
            recordCount: 2,
            assets: 1250,
            liabilities: 500,
            netWorth: 750,
            includesGoals: false,
            goalCount: null,
            includesCashFlow: false,
            cashFlowTransactionCount: null,
            cashFlowIncome: null,
            cashFlowExpenses: null,
            cashFlowNet: null,
            budgetCount: null,
            includesHistoricalSnapshots: false,
            historicalSnapshotCount: null
        });
    });

    it('rejects an unvalidated preview input', () => {
        expect(() => summarizeValidatedBackup({ records: [] })).toThrow('validated backup payload');
    });
});

const validHistoricalSnapshot = {
    date: '2024-12-31',
    currency: 'INR',
    records: [
        { id: 'snapshot-cash-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 1250 },
        { id: 'snapshot-loan-1', name: 'Home loan', category: 'Home loan', type: 'liability', value: 500 }
    ]
};

describe('version 4 historical full workspace backup validation', () => {
    const version4 = {
        schemaVersion: 4, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot]
    };

    it('validates and normalizes historical snapshots as part of a full workspace backup', () => {
        const validated = validateBackupPayload(version4, 'INR');
        expect(validated.includesHistoricalSnapshots).toBe(true);
        expect(validated.historicalSnapshots).toHaveLength(1);
        expect(validated.historicalSnapshots[0]).toMatchObject({
            date: '2024-12-31', currency: 'INR',
            totals: { assets: 1250, liabilities: 500, netWorth: 750 }
        });
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesHistoricalSnapshots: true, historicalSnapshotCount: 1
        });
    });

    it('rejects malformed history before import', () => {
        expect(() => validateBackupPayload({
            ...version4, historicalSnapshots: [{ ...validHistoricalSnapshot, date: '2024-02-30' }]
        }, 'INR')).toThrow('Historical snapshots contain an invalid date');
        expect(() => validateBackupPayload({ ...version4, historicalSnapshots: undefined }, 'INR'))
            .toThrow('Unsupported backup format');
    });

    it('requires the history collection for schema v4 while old schemas omit it', () => {
        const legacy = validateBackupPayload({
            schemaVersion: 3, currency: 'INR', records: validRecords, goals: [], cashFlowEntries: [], budgets: []
        }, 'INR');
        expect(legacy.includesHistoricalSnapshots).toBe(false);
        expect(legacy.historicalSnapshots).toEqual([]);
    });
});



describe('version 5 investment workspace backup validation', () => {
    const version5 = {
        schemaVersion: 5, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [{ id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -200, currency: 'INR' }, quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z' }],
        investmentValuations: [{ instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
            asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z',
            sourceType: 'manual', sourceName: 'User-entered' }]
    };

    it('validates and retains all investment collections and provenance', () => {
        const validated = validateBackupPayload(version5, 'INR');
        expect(validated.includesInvestmentLedger).toBe(true);
        expect(validated.investmentAccounts).toEqual(version5.investmentAccounts);
        expect(validated.investmentTransactions[0].id).toBe('transaction-1');
        expect(validated.investmentValuations[0].sourceName).toBe('User-entered');
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentLedger: true, investmentAccountCount: 1, investmentInstrumentCount: 1,
            investmentTransactionCount: 1, investmentValuationCount: 1
        });
    });

    it('requires every investment collection in v5 and validates references before import', () => {
        const missing = { ...version5 }; delete missing.investmentValuations;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        const invalid = structuredClone(version5);
        invalid.investmentTransactions[0].instrumentId = 'unknown';
        expect(() => validateBackupPayload(invalid, 'INR')).toThrow('unknown instrument');
    });

    it('keeps v1-v4 backup semantics unchanged and does not imply investment data was included', () => {
        const legacy = validateBackupPayload({
            schemaVersion: 4, currency: 'INR', records: validRecords, goals: [], cashFlowEntries: [],
            budgets: [], historicalSnapshots: []
        }, 'INR');
        expect(legacy).not.toHaveProperty('includesInvestmentLedger');
        expect(summarizeValidatedBackup(legacy)).not.toHaveProperty('investmentAccountCount');
    });
});


describe('version 6 investment cash-ledger backup validation', () => {
    const version6 = {
        schemaVersion: 6, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [{ id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -200, currency: 'INR' }, quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z' }],
        investmentValuations: [{ instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
            asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }],
        investmentCashAccounts: [{ id: 'cash-1', investmentAccountId: 'account-1', name: 'Broker cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' }],
        investmentCashMovements: [{ id: 'opening-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
            amount: { amount: 500, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
            recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'statement' }],
        investmentCashTransfers: [], investmentCashStatements: []
    };

    it('validates all four cash-ledger collections and preserves them in the normalized backup', () => {
        const result = validateBackupPayload(version6, 'INR');
        expect(result.includesInvestmentCashLedger).toBe(true);
        expect(result.investmentCashAccounts).toEqual(version6.investmentCashAccounts);
        expect(result.investmentCashMovements).toEqual(version6.investmentCashMovements);
        expect(summarizeValidatedBackup(result)).toMatchObject({
            includesInvestmentCashLedger: true, investmentCashAccountCount: 1, investmentCashMovementCount: 1,
            investmentCashTransferCount: 0, investmentCashStatementCount: 0
        });
    });

    it('requires all cash collections and validates references before import', () => {
        const missing = { ...version6 }; delete missing.investmentCashStatements;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        const invalid = structuredClone(version6);
        invalid.investmentCashMovements[0].cashAccountId = 'unknown';
        expect(() => validateBackupPayload(invalid, 'INR')).toThrow(/unknown cash account/i);
    });

    it('keeps schema-v5 backup imports valid without inventing cash accounts or balances', () => {
        const legacy = structuredClone(version6);
        legacy.schemaVersion = 5;
        delete legacy.investmentCashAccounts; delete legacy.investmentCashMovements;
        delete legacy.investmentCashTransfers; delete legacy.investmentCashStatements;
        const result = validateBackupPayload(legacy, 'INR');
        expect(result.includesInvestmentLedger).toBe(true);
        expect(result).not.toHaveProperty('includesInvestmentCashLedger');
        expect(result).not.toHaveProperty('investmentCashAccounts');
        expect(result).not.toHaveProperty('investmentCashMovements');
    });
});


describe('version 7 investment allocation policy backup validation', () => {
    const version7 = {
        schemaVersion: 7, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [{
            id: 'allocation-policy-v1', policySetId: 'long-term', version: 1, name: 'Long-term allocation',
            currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            targets: [{ key: 'MutualFund', weightPercent: 100 }]
        }]
    };

    it('validates, retains and previews the append-only allocation policy collection', () => {
        const validated = validateBackupPayload(version7, 'INR');
        expect(validated.includesInvestmentAllocationPolicies).toBe(true);
        expect(validated.investmentAllocationPolicies).toEqual(version7.investmentAllocationPolicies);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentAllocationPolicies: true, investmentAllocationPolicyCount: 1,
            includesInvestmentLedger: true, includesInvestmentCashLedger: true
        });
    });

    it('requires the policy collection and validates policy references and target totals', () => {
        const missing = { ...version7 }; delete missing.investmentAllocationPolicies;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        const wrongInstrument = structuredClone(version7);
        wrongInstrument.investmentAllocationPolicies[0].groupBy = 'instrument';
        wrongInstrument.investmentAllocationPolicies[0].targets = [{ key: 'missing-instrument', weightPercent: 100 }];
        expect(() => validateBackupPayload(wrongInstrument, 'INR')).toThrow(/existing instrument/i);
        const invalidWeights = structuredClone(version7);
        invalidWeights.investmentAllocationPolicies[0].targets[0].weightPercent = 90;
        expect(() => validateBackupPayload(invalidWeights, 'INR')).toThrow(/total 100%/);
    });

    it('does not treat the empty collection added by v6 migration as an imported policy collection', () => {
        const migrated = { ...version7, investmentAllocationPolicies: [], allocationPoliciesMigratedFromV6: true };
        const validated = validateBackupPayload(migrated, 'INR');
        expect(validated.investmentAllocationPolicies).toEqual([]);
        expect(validated).not.toHaveProperty('includesInvestmentAllocationPolicies');
        const inconsistent = { ...migrated, investmentAllocationPolicies: version7.investmentAllocationPolicies };
        expect(() => validateBackupPayload(inconsistent, 'INR')).toThrow(/Unsupported backup format/);
    });

    it('keeps schema-v6 imports compatible and does not claim allocation policies were included', () => {
        const legacy = structuredClone(version7);
        legacy.schemaVersion = 6;
        delete legacy.investmentAllocationPolicies;
        const validated = validateBackupPayload(legacy, 'INR');
        expect(validated).not.toHaveProperty('includesInvestmentAllocationPolicies');
        expect(validated).not.toHaveProperty('investmentAllocationPolicies');
    });
});

describe('version 8 user-defined concentration policy backup validation', () => {
    const version8 = {
        schemaVersion: 8, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [
            { id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' },
            { id: 'instrument-2', name: 'Example Equity', type: 'Equity', currency: 'INR' }
        ],
        investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [],
        investmentConcentrationPolicies: [{
            id: 'concentration-v1', policySetId: 'portfolio-limits', version: 1, name: 'User concentration limits',
            currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            rules: [{ key: 'Equity', maxWeightPercent: 25, operator: '>=' }]
        }]
    };

    it('validates and previews user-authored concentration policies in schema v8', () => {
        const validated = validateBackupPayload(version8, 'INR');
        expect(validated.includesInvestmentConcentrationPolicies).toBe(true);
        expect(validated.investmentConcentrationPolicies).toEqual(version8.investmentConcentrationPolicies);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentConcentrationPolicies: true, investmentConcentrationPolicyCount: 1,
            includesInvestmentAllocationPolicies: true, investmentAllocationPolicyCount: 0
        });
    });

    it('requires the concentration collection and validates group references and explicit limits', () => {
        const missing = { ...version8 }; delete missing.investmentConcentrationPolicies;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        const unknownGroup = structuredClone(version8);
        unknownGroup.investmentConcentrationPolicies[0].rules[0].key = 'UnknownType';
        expect(() => validateBackupPayload(unknownGroup, 'INR')).toThrow(/unsupported instrument type/i);
        const invalidLimit = structuredClone(version8);
        invalidLimit.investmentConcentrationPolicies[0].rules[0].maxWeightPercent = 101;
        expect(() => validateBackupPayload(invalidLimit, 'INR')).toThrow(/from 0 to 100/);
    });

    it('preserves schema-v7 backups and distinguishes a v7-migrated empty collection from user data', () => {
        const legacy = structuredClone(version8);
        legacy.schemaVersion = 7;
        delete legacy.investmentConcentrationPolicies;
        const old = validateBackupPayload(legacy, 'INR');
        expect(old).not.toHaveProperty('includesInvestmentConcentrationPolicies');
        expect(old).not.toHaveProperty('investmentConcentrationPolicies');

        const migrated = { ...version8, investmentConcentrationPolicies: [], concentrationPoliciesMigratedFromV7: true };
        const result = validateBackupPayload(migrated, 'INR');
        expect(result.investmentConcentrationPolicies).toEqual([]);
        expect(result).not.toHaveProperty('includesInvestmentConcentrationPolicies');
        const inconsistent = { ...migrated, investmentConcentrationPolicies: version8.investmentConcentrationPolicies };
        expect(() => validateBackupPayload(inconsistent, 'INR')).toThrow(/Unsupported backup format/);
    });
});


describe('version 9 weighted investment exposure backup validation', () => {
    const version9 = {
        schemaVersion: 9, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [{
            id: 'exposure-v1', instrumentId: 'instrument-1', dimensionId: 'sector', dimensionName: 'Sector',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            sourceType: 'manual', sourceName: 'User-entered',
            allocations: [
                { groupId: 'technology', groupName: 'Technology', weightPercent: 60 },
                { groupId: 'healthcare', groupName: 'Healthcare', weightPercent: 40 }
            ]
        }]
    };

    it('validates and previews weighted classifications with provenance and bitemporal history', () => {
        const validated = validateBackupPayload(version9, 'INR');
        expect(validated.includesInvestmentExposureClassifications).toBe(true);
        expect(validated.investmentExposureClassifications).toEqual(version9.investmentExposureClassifications);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentExposureClassifications: true, investmentExposureClassificationCount: 1,
            includesInvestmentConcentrationPolicies: true, investmentConcentrationPolicyCount: 0
        });
    });

    it('requires the classification collection and validates weights and instrument references', () => {
        const missing = { ...version9 }; delete missing.investmentExposureClassifications;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        const invalidWeights = structuredClone(version9);
        invalidWeights.investmentExposureClassifications[0].allocations[0].weightPercent = 50;
        expect(() => validateBackupPayload(invalidWeights, 'INR')).toThrow(/reconcile to 100%/);
        const unknownInstrument = structuredClone(version9);
        unknownInstrument.investmentExposureClassifications[0].instrumentId = 'missing';
        expect(() => validateBackupPayload(unknownInstrument, 'INR')).toThrow(/unknown investment instrument/i);
    });

    it('preserves schema-v8 imports and recognizes the empty collection created by v8 migration', () => {
        const legacy = structuredClone(version9);
        legacy.schemaVersion = 8;
        delete legacy.investmentExposureClassifications;
        const old = validateBackupPayload(legacy, 'INR');
        expect(old).not.toHaveProperty('includesInvestmentExposureClassifications');
        expect(old).not.toHaveProperty('investmentExposureClassifications');

        const migrated = { ...version9, investmentExposureClassifications: [], exposureClassificationsMigratedFromV8: true };
        const result = validateBackupPayload(migrated, 'INR');
        expect(result.investmentExposureClassifications).toEqual([]);
        expect(result).not.toHaveProperty('includesInvestmentExposureClassifications');
        const inconsistent = { ...migrated, investmentExposureClassifications: version9.investmentExposureClassifications };
        expect(() => validateBackupPayload(inconsistent, 'INR')).toThrow(/Unsupported backup format/);
    });
});


describe('version 10 investment exposure policy backup validation', () => {
    const version10 = {
        schemaVersion: 10, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [{
            id: 'exposure-v1', instrumentId: 'instrument-1', dimensionId: 'sector', dimensionName: 'Sector',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            sourceType: 'manual', sourceName: 'User-entered',
            allocations: [{ groupId: 'technology', groupName: 'Technology', weightPercent: 100 }]
        }],
        investmentExposurePolicies: [{
            id: 'policy-v1', policySetId: 'sector-limits', version: 1, name: 'Sector limits',
            currency: 'INR', scope: 'portfolio', dimensionId: 'sector', dimensionName: 'Sector',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
            rules: [{ groupId: 'technology', maxWeightPercent: 60, operator: '>=' }]
        }]
    };

    it('validates, retains and previews the complete exposure policy history', () => {
        const validated = validateBackupPayload(version10, 'INR');
        expect(validated.includesInvestmentExposurePolicies).toBe(true);
        expect(validated.investmentExposurePolicies).toEqual(version10.investmentExposurePolicies);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentExposureClassifications: true, investmentExposureClassificationCount: 1,
            includesInvestmentExposurePolicies: true, investmentExposurePolicyCount: 1
        });
    });

    it('requires policy history and rejects unknown group references or invalid rules', () => {
        const missing = { ...version10 }; delete missing.investmentExposurePolicies;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow(/Unsupported backup format/);
        const unknownGroup = structuredClone(version10);
        unknownGroup.investmentExposurePolicies[0].rules[0].groupId = 'missing-group';
        expect(() => validateBackupPayload(unknownGroup, 'INR')).toThrow(/must exist in a classification/);
        const invalidLimit = structuredClone(version10);
        invalidLimit.investmentExposurePolicies[0].rules[0].maxWeightPercent = 101;
        expect(() => validateBackupPayload(invalidLimit, 'INR')).toThrow(/finite percentage/);
    });

    it('preserves schema-v9 imports and recognizes the empty collection created by v9 migration', () => {
        const legacy = structuredClone(version10);
        legacy.schemaVersion = 9;
        delete legacy.investmentExposurePolicies;
        const old = validateBackupPayload(legacy, 'INR');
        expect(old).not.toHaveProperty('includesInvestmentExposurePolicies');
        expect(old).not.toHaveProperty('investmentExposurePolicies');

        const migrated = { ...version10, investmentExposurePolicies: [], exposurePoliciesMigratedFromV9: true };
        const result = validateBackupPayload(migrated, 'INR');
        expect(result.investmentExposurePolicies).toEqual([]);
        expect(result).not.toHaveProperty('includesInvestmentExposurePolicies');
        const inconsistent = { ...migrated, investmentExposurePolicies: version10.investmentExposurePolicies };
        expect(() => validateBackupPayload(inconsistent, 'INR')).toThrow(/Unsupported backup format/);
    });
});


describe('version 11 investment drawdown snapshot backup validation', () => {
    const version11 = {
        schemaVersion: 11, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [],
        investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [{
            id: 'drawdown-snapshot-1', scope: 'portfolio', currency: 'INR', kind: 'DailyClose',
            effectiveAt: '2026-01-01T16:00:00.000Z', recordedAt: '2026-01-01T17:00:00.000Z',
            sourceType: 'manual', sourceName: 'Manual capture', complete: true,
            components: [{
                id: 'position-component-1', type: 'position', accountId: 'account-1', instrumentId: 'instrument-1',
                quantity: 2, unitPrice: { amount: 100, currency: 'INR' }, value: { amount: 200, currency: 'INR' },
                valuedAt: '2026-01-01T16:00:00.000Z', sourceType: 'manual', sourceName: 'Broker statement'
            }],
            totalValue: { amount: 200, currency: 'INR' }
        }]
    };

    it('validates and previews component-level drawdown observations in schema v11', () => {
        const validated = validateBackupPayload(version11, 'INR');
        expect(validated.includesInvestmentDrawdownSnapshots).toBe(true);
        expect(validated.includesInvestmentExposurePolicies).toBe(true);
        expect(validated.investmentExposurePolicies).toEqual(version11.investmentExposurePolicies);
        expect(validated.investmentDrawdownSnapshots).toEqual(version11.investmentDrawdownSnapshots);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentExposurePolicies: true, investmentExposurePolicyCount: 0,
            includesInvestmentDrawdownSnapshots: true, investmentDrawdownSnapshotCount: 1
        });
    });

    it('requires the snapshot collection and rejects invalid component or total values', () => {
        const missing = { ...version11 };
        delete missing.investmentDrawdownSnapshots;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow(/drawdown snapshots must be an array/i);
        const invalidComponent = structuredClone(version11);
        invalidComponent.investmentDrawdownSnapshots[0].components[0].instrumentId = 'missing';
        expect(() => validateBackupPayload(invalidComponent, 'INR')).toThrow(/unknown investment account or instrument/i);
        const invalidTotal = structuredClone(version11);
        invalidTotal.investmentDrawdownSnapshots[0].totalValue.amount = 201;
        expect(() => validateBackupPayload(invalidTotal, 'INR')).toThrow(/reconcile to its component values/i);
    });

    it('keeps schema-v10 backups valid without implying drawdown history was included', () => {
        const legacy = structuredClone(version11);
        legacy.schemaVersion = 10;
        delete legacy.investmentDrawdownSnapshots;
        const validated = validateBackupPayload(legacy, 'INR');
        expect(validated).not.toHaveProperty('includesInvestmentDrawdownSnapshots');
        expect(validated).not.toHaveProperty('investmentDrawdownSnapshots');
    });
});

describe('version 15 ledger backup collections validation', () => {
    const version15 = {
        schemaVersion: 15, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [],
        investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [{
            templateId: 'template-1', name: 'Synthetic Broker', providerId: 'synthetic-broker',
            providerName: 'Synthetic Broker',
            mapping: { accountId: 'account-1', currency: 'INR', dateColumn: 'TradeDate',
                dateFormat: 'dd-mmm-yyyy', instrumentColumn: 'Symbol', externalReferenceColumn: 'OrderId',
                sideColumn: 'Side', quantityColumn: 'Qty', unitPriceColumn: 'Price', amountColumn: 'Amount' },
            createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
            updatedAt: '2026-12-01T04:00:00.000Z'
        }],
        ledgerPendingReviewQueue: [{
            itemId: 'review-0001',
            candidate: { id: 'tx-review-0001', accountId: 'account-1', instrumentId: 'instrument-1',
                type: 'Purchase', quantity: 10, unitPricePaise: 10000,
                cashAmountPaise: -100000, currency: 'INR',
                date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z',
                externalReference: 'EXT-tx-review-0001' },
            sourceName: 'Synthetic broker statement', sourceRowIndex: 0, templateId: 'template-1',
            importBatchId: 'batch-1', status: 'pending',
            createdAt: '2026-12-01T04:00:00.000Z', createdBy: 'operator-1',
            history: [{ at: '2026-12-01T04:00:00.000Z', by: 'operator-1', action: 'created' }]
        }],
        ledgerReconciliationHistory: [{
            entryId: 'history-1', reportKind: 'income', asOf: '2026-01-31T00:00:00.000Z',
            generatedAt: '2026-02-01T00:00:00.000Z', sourceName: 'Synthetic broker statement',
            status: 'reconciled', transactionCount: 5, findingCount: 0, mismatchCount: 0,
            unmatchedCount: 0, ambiguousCount: 0, reportDigest: '0123456789abcdef'.repeat(4)
        }]
    };

    it('validates and previews the three ledger collections in schema v15', () => {
        const validated = validateBackupPayload(version15, 'INR');
        expect(validated.includesLedgerImportTemplates).toBe(true);
        expect(validated.includesLedgerPendingReviewQueue).toBe(true);
        expect(validated.includesLedgerReconciliationHistory).toBe(true);
        expect(validated.ledgerImportTemplates).toEqual(version15.ledgerImportTemplates);
        expect(validated.ledgerPendingReviewQueue).toEqual(version15.ledgerPendingReviewQueue);
        expect(validated.ledgerReconciliationHistory).toEqual(version15.ledgerReconciliationHistory);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesLedgerImportTemplates: true, ledgerImportTemplateCount: 1,
            ledgerPendingReviewItemCount: 1, ledgerReconciliationHistoryEntryCount: 1
        });
    });

    it('requires all three ledger collections in a v15 backup', () => {
        for (const key of ['ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory']) {
            const missing = Object.fromEntries(Object.entries(structuredClone(version15)).filter(([entryKey]) => entryKey !== key));
            expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        }
    });

    it('rejects a v15 backup with an invalid ledger entry instead of partially importing', () => {
        const invalidTemplate = structuredClone(version15);
        invalidTemplate.ledgerImportTemplates[0].mapping.amountColumn = 'Qty';
        expect(() => validateBackupPayload(invalidTemplate, 'INR')).toThrow(/is used by both amountColumn and quantityColumn/i);
        const invalidPending = structuredClone(version15);
        invalidPending.ledgerPendingReviewQueue[0].candidate.cashAmountPaise = 99900;
        expect(() => validateBackupPayload(invalidPending, 'INR')).toThrow(/must equal quantity multiplied by unitPricePaise exactly in paise/i);
        const invalidHistory = structuredClone(version15);
        invalidHistory.ledgerReconciliationHistory[0].findingCount = 2;
        expect(() => validateBackupPayload(invalidHistory, 'INR')).toThrow(/must equal mismatchCount/i);
    });

    it('keeps schema-v14 backups valid without implying ledger collections were included', () => {
        const legacy = structuredClone(version15);
        legacy.schemaVersion = 14;
        delete legacy.ledgerImportTemplates;
        delete legacy.ledgerPendingReviewQueue;
        delete legacy.ledgerReconciliationHistory;
        const validated = validateBackupPayload(legacy, 'INR');
        expect(validated).not.toHaveProperty('includesLedgerImportTemplates');
        expect(validated).not.toHaveProperty('ledgerImportTemplates');
        expect(validated).not.toHaveProperty('ledgerPendingReviewQueue');
        expect(validated).not.toHaveProperty('ledgerReconciliationHistory');
        expect(validated.includesFamilyRegistry).toBe(true);
    });
});

// Mission 9 v16 scaffolding (S1): the five new collections were validated
// for array-ness only here. Per-record validators land with the owning
// workstream's first PR — C1 wired the corporate-action validator, D1
// (links) followed, and the three ledger collections are validated per
// record through the ledger-workspace-collections adapters, so the
// fixture below carries real log/report records for all five.
describe('version 16 Mission 9 collections validation', () => {
    const version16 = {
        schemaVersion: 16, currency: 'INR', records: validRecords, goals: [validGoal],
        cashFlowEntries: [validCashFlowEntry], budgets: [validBudget], historicalSnapshots: [validHistoricalSnapshot],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [],
        investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
        familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
        familyAccounts: [{ id: 'family-account-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false }],
        familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
        investmentCorporateActions: [{
            id: 'ca-1', eventId: 'event-ca-1', instrumentId: 'instrument-1', type: 'split',
            effectiveAt: '2026-01-10T00:00:00.000Z', availableAt: '2026-01-09T00:00:00.000Z',
            recordedAt: '2026-01-09T00:00:00.000Z', sourceKind: 'user-supplied',
            sourceEvidenceId: 'scaffolding-fixture-split', factor: 2,
            validationStatus: 'valid', evidenceKind: 'caller-assumption',
            history: [
                { action: 'created', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
                { action: 'confirmed', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
            ],
        }],
        accountLinks: [{
            id: '11111111-1111-4111-8111-111111111111', familyAccountId: 'family-account-1', investmentAccountId: 'account-1',
            linkedAt: '2026-12-06T00:00:00.000Z', linkedBy: 'Sekhar', status: 'linked',
            history: [{ at: '2026-12-06T00:00:00.000Z', by: 'Sekhar', action: 'linked' }]
        }],
        ledgerCorrectionProposals: [{
            schemaVersion: 1, sourceName: 'PFO correction proposals',
            createdAt: '2026-12-12T00:00:00.000Z', proposalCount: 0, proposedCount: 0,
            approvedCount: 0, appliedCount: 0, rejectedCount: 0, withdrawnCount: 0,
            proposals: []
        }],
        ledgerReconciliationFindings: [{
            schemaVersion: 1, sourceName: 'PFO reconciliation findings',
            createdAt: '2026-12-12T00:00:00.000Z', totalChecks: 0, reconciledChecks: 0,
            checksWithFindings: 0, totalFindings: 0, totalMismatches: 0,
            totalUnmatched: 0, totalAmbiguous: 0, entries: []
        }],
        investmentLedgerImportOutcomes: [{
            schemaVersion: 1, format: 'json', sourceName: 'broker-statement.json',
            parsedAt: '2026-12-12T00:00:00.000Z', committedAt: '2026-12-12T00:01:00.000Z',
            candidateCount: 0, rows: [], committedCount: 0, committedWithReviewCount: 0,
            skippedInvalidCount: 0, skippedDuplicateCount: 0, skippedSuspectedCount: 0,
            alreadyCommittedCount: 0, sessionChecksum: 'a1b2c3d4'
        }]
    };

    it('validates and previews the five Mission 9 collections in schema v16', () => {
        const validated = validateBackupPayload(version16, 'INR');
        expect(validated.includesInvestmentCorporateActions).toBe(true);
        expect(validated.includesAccountLinks).toBe(true);
        expect(validated.includesLedgerCorrectionProposals).toBe(true);
        expect(validated.includesLedgerReconciliationFindings).toBe(true);
        expect(validated.includesInvestmentLedgerImportOutcomes).toBe(true);
        expect(validated.investmentCorporateActions).toEqual(version16.investmentCorporateActions);
        expect(validated.accountLinks).toEqual(version16.accountLinks);
        expect(validated.ledgerCorrectionProposals).toEqual(version16.ledgerCorrectionProposals);
        expect(validated.ledgerReconciliationFindings).toEqual(version16.ledgerReconciliationFindings);
        expect(validated.investmentLedgerImportOutcomes).toEqual(version16.investmentLedgerImportOutcomes);
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            includesInvestmentCorporateActions: true, investmentCorporateActionCount: 1,
            includesAccountLinks: true, accountLinkCount: 1,
            includesLedgerCorrectionProposals: true, ledgerCorrectionProposalCount: 1,
            includesLedgerReconciliationFindings: true, ledgerReconciliationFindingCount: 1,
            includesInvestmentLedgerImportOutcomes: true, investmentLedgerImportOutcomeCount: 1
        });
    });

    it('rejects account links when the mirrored family registry is empty, and accepts them once mirrored', () => {
        // The workspace payload validates link references against the
        // mirrored family accounts. Links with an empty registry (the
        // state before Family setup mirrors its server record) must
        // fail closed; the same links pass once the registry carries
        // the referenced family account.
        const unmirrored = structuredClone(version16);
        unmirrored.familyMembers = [];
        unmirrored.familyInstitutions = [];
        unmirrored.familyAccounts = [];
        unmirrored.familyManualHoldings = [];
        unmirrored.familyLiabilities = [];
        expect(() => validateBackupPayload(unmirrored, 'INR'))
            .toThrow('references unknown family account "family-account-1"');
        const mirrored = structuredClone(version16);
        expect(validateBackupPayload(mirrored, 'INR').accountLinks).toEqual(version16.accountLinks);
    });

    it('requires all five Mission 9 collections in a v16 backup', () => {
        for (const key of ['investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes']) {
            const missing = Object.fromEntries(Object.entries(structuredClone(version16)).filter(([entryKey]) => entryKey !== key));
            expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format');
        }
    });

    it('rejects a v16 backup whose Mission 9 collections are not arrays', () => {
        const documented = structuredClone(version16);
        documented.accountLinks = { schemaVersion: 1, links: [] };
        expect(() => validateBackupPayload(documented, 'INR')).toThrow('Unsupported backup format');
    });

    it('keeps schema-v15 backups valid without implying Mission 9 collections were included', () => {
        const legacy = structuredClone(version16);
        legacy.schemaVersion = 15;
        delete legacy.investmentCorporateActions;
        delete legacy.accountLinks;
        delete legacy.ledgerCorrectionProposals;
        delete legacy.ledgerReconciliationFindings;
        delete legacy.investmentLedgerImportOutcomes;
        const validated = validateBackupPayload(legacy, 'INR');
        expect(validated).not.toHaveProperty('includesInvestmentCorporateActions');
        expect(validated).not.toHaveProperty('investmentCorporateActions');
        expect(validated).not.toHaveProperty('accountLinks');
        expect(validated).not.toHaveProperty('ledgerCorrectionProposals');
        expect(validated).not.toHaveProperty('ledgerReconciliationFindings');
        expect(validated).not.toHaveProperty('investmentLedgerImportOutcomes');
        expect(validated.includesLedgerImportTemplates).toBe(true);
    });

    it('round-trips the three ledger collections from a validated backup into storage on restore', () => {
        // Regression (#526 restore defect): the validated backup must carry
        // the three collections in a form the restore persister accepts, so
        // export -> validate -> restore preserves every record.
        const validated = validateBackupPayload(structuredClone(version16), 'INR');
        const values = new Map();
        const storage = {
            getItem(key) { return values.has(key) ? values.get(key) : null; },
            setItem(key, value) { values.set(key, String(value)); },
            removeItem(key) { values.delete(key); }
        };
        persistLedgerWorkspaceCollections(storage, validated);
        expect(readLedgerWorkspaceCollections(storage)).toEqual({
            ledgerCorrectionProposals: version16.ledgerCorrectionProposals,
            ledgerReconciliationFindings: version16.ledgerReconciliationFindings,
            investmentLedgerImportOutcomes: version16.investmentLedgerImportOutcomes,
            investmentLedgerImportSessions: [],
            ledgerReconciliationRuns: []
        });
    });

    it('rejects malformed records in the three ledger collections instead of passing them through', () => {
        const malformedProposals = structuredClone(version16);
        malformedProposals.ledgerCorrectionProposals = [{ id: 'proposal-1', scaffoldingPlaceholder: true }];
        expect(() => validateBackupPayload(malformedProposals, 'INR')).toThrow();

        const malformedFindings = structuredClone(version16);
        malformedFindings.ledgerReconciliationFindings = [{ id: 'finding-1', scaffoldingPlaceholder: true }];
        expect(() => validateBackupPayload(malformedFindings, 'INR')).toThrow();

        const malformedOutcomes = structuredClone(version16);
        malformedOutcomes.investmentLedgerImportOutcomes = [{ id: 'outcome-1', scaffoldingPlaceholder: true }];
        expect(() => validateBackupPayload(malformedOutcomes, 'INR')).toThrow();

        const badChecksum = structuredClone(version16);
        badChecksum.investmentLedgerImportOutcomes[0].sessionChecksum = 'BAD';
        expect(() => validateBackupPayload(badChecksum, 'INR')).toThrow(/sessionChecksum/);
    });

    it('rejects multiple append-only log documents in the ledger collections', () => {
        const duplicated = structuredClone(version16);
        duplicated.ledgerCorrectionProposals = [
            version16.ledgerCorrectionProposals[0],
            version16.ledgerCorrectionProposals[0]
        ];
        expect(() => validateBackupPayload(duplicated, 'INR')).toThrow(/zero or one/);
    });
});
