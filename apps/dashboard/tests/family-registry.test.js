import { describe, expect, it } from 'vitest';

import { validateBackupPayload } from '../backup.js';
import { familyRegistryCollectionsFromServerRecord } from '../family-registry.js';

// The server family record is canonical for members, institutions,
// accounts, manual holdings and (Mission 9 sequence 5) liabilities.
// The browser registry mirror is origin-scoped: a mirror written
// before a server restart on a new port is absent on the new origin,
// while the server record and any account links created there are
// present. Payload assembly resolves the registry from the server
// record so strict dangling-reference validation sees the accounts
// that plainly exist — without weakening it. Only a record written
// before liabilities entered the server record (key absent) falls
// back to mirrored liabilities.
const serverRecord = {
    members: [{ id: 'member-1', name: 'Self', relationship: 'self' }],
    institutions: [{ id: 'institution-1', name: 'Synthetic Bank', kind: 'bank' }],
    accounts: [{
        id: 'family-account-1', name: 'E2E Savings', memberId: 'member-1',
        institutionId: 'institution-1', type: 'Brokerage', currency: 'INR',
        ownershipBasis: 'actual', fractionalSharesAllowed: false,
    }],
    manualHoldings: [],
};
const emptyRegistry = {
    familyMembers: [], familyInstitutions: [], familyAccounts: [],
    familyManualHoldings: [], familyLiabilities: [],
};

function workspacePayload(registry, accountLinks) {
    return {
        schemaVersion: 16, currency: 'INR', records: [], goals: [],
        cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [{
            id: 'ledger-account-1', name: 'E2E Savings', institution: 'Synthetic Bank',
            type: 'Brokerage', currency: 'INR',
        }],
        investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [],
        investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        ...registry,
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [],
        ledgerReconciliationHistory: [], investmentCorporateActions: [],
        accountLinks, ledgerCorrectionProposals: [],
        ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
    };
}

const link = {
    id: '11111111-1111-4111-8111-111111111111',
    familyAccountId: 'family-account-1', investmentAccountId: 'ledger-account-1',
    linkedAt: '2026-12-12T00:00:00.000Z', linkedBy: 'E2E', status: 'linked',
    history: [{ at: '2026-12-12T00:00:00.000Z', by: 'E2E', action: 'linked' }],
};

describe('familyRegistryCollectionsFromServerRecord', () => {
    it('maps the canonical server record and preserves mirror liabilities only for older records', () => {
        const mirror = {
            ...emptyRegistry,
            familyLiabilities: [{
                memberId: 'member-1', description: 'Synthetic loan',
                amountMinorUnits: 100000, basis: 'verified',
            }],
        };
        // Older record (no liabilities key): mirror liabilities survive.
        const registry = familyRegistryCollectionsFromServerRecord(serverRecord, mirror);
        expect(registry.familyAccounts.map((account) => account.id)).toEqual(['family-account-1']);
        expect(registry.familyLiabilities).toHaveLength(1);
        // Record with liabilities: the server list is authoritative,
        // even when it is empty — a stale mirror cannot resurrect a
        // deleted liability, and a new origin with no mirror still
        // resolves the liabilities from the server record.
        const withLiabilities = {
            ...serverRecord,
            liabilities: [{
                memberId: 'member-1', accountId: 'family-account-1',
                institutionId: 'institution-1', description: 'Server loan',
                amountMinorUnits: 200000, basis: 'manual-estimate',
            }],
        };
        expect(familyRegistryCollectionsFromServerRecord(withLiabilities, mirror).familyLiabilities)
            .toEqual(withLiabilities.liabilities);
        expect(familyRegistryCollectionsFromServerRecord(withLiabilities, emptyRegistry).familyLiabilities)
            .toEqual(withLiabilities.liabilities);
        expect(familyRegistryCollectionsFromServerRecord(
            { ...serverRecord, liabilities: [] }, mirror,
        ).familyLiabilities).toEqual([]);
        // Malformed server liabilities fail closed, never dropped.
        expect(() => familyRegistryCollectionsFromServerRecord(
            { ...serverRecord, liabilities: [{ memberId: 'member-missing', description: 'X', amountMinorUnits: 1, basis: 'verified' }] },
            emptyRegistry,
        )).toThrow('Family liability references an unknown member.');
    });

    it('rejects a non-object record and dangling account references', () => {
        expect(() => familyRegistryCollectionsFromServerRecord(null, emptyRegistry))
            .toThrow('The server family record is not an object.');
        const dangling = structuredClone(serverRecord);
        dangling.accounts[0].memberId = 'member-missing';
        expect(() => familyRegistryCollectionsFromServerRecord(dangling, emptyRegistry))
            .toThrow('Family account references an unknown member.');
    });

    it('keeps workspace validation strict across an origin change', () => {
        // Mirror absent on the new origin: the same payload fails closed.
        expect(() => validateBackupPayload(workspacePayload(emptyRegistry, [link]), 'INR'))
            .toThrow('references unknown family account "family-account-1"');
        // Canonical resolution from the server record: the payload is
        // self-contained and validates, so SQLite save, JSON export,
        // and restore all carry the referenced family account.
        const canonical = familyRegistryCollectionsFromServerRecord(serverRecord, emptyRegistry);
        expect(validateBackupPayload(workspacePayload(canonical, [link]), 'INR').accountLinks)
            .toEqual([link]);
        // No name-based matching: a link to a different id with the
        // same display name is still dangling and rejected.
        const sameNameDangling = { ...link, familyAccountId: 'family-account-other' };
        expect(() => validateBackupPayload(workspacePayload(canonical, [sameNameDangling]), 'INR'))
            .toThrow('references unknown family account "family-account-other"');
    });
});
