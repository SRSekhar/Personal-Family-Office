import { describe, expect, it } from 'vitest';

import { validateBackupPayload } from '../backup.js';
import { familyRegistryCollectionsFromServerRecord } from '../family-registry.js';

// The server family record is canonical for members, institutions,
// accounts, and manual holdings. The browser registry mirror is
// origin-scoped: a mirror written before a server restart on a new
// port is absent on the new origin, while the server record and any
// account links created there are present. Payload assembly resolves
// the registry from the server record (preserving mirror-only
// liabilities) so strict dangling-reference validation sees the
// accounts that plainly exist — without weakening it.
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
    it('maps the canonical server record and preserves mirror-only liabilities', () => {
        const registry = familyRegistryCollectionsFromServerRecord(serverRecord, {
            ...emptyRegistry,
            familyLiabilities: [{
                memberId: 'member-1', description: 'Synthetic loan',
                amountMinorUnits: 100000, basis: 'verified',
            }],
        });
        expect(registry.familyAccounts.map((account) => account.id)).toEqual(['family-account-1']);
        expect(registry.familyLiabilities).toHaveLength(1);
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
