import { describe, expect, it } from 'vitest';

import {
    addAccount,
    addInstitution,
    addLiability,
    addManualHolding,
    addMember,
    emptyFamilyWealthRecord,
    removeAccount,
    removeInstitution,
    removeLiability,
    removeMember,
    setRegistryAsOf,
    summarizeFamilyWealth,
} from './family-setup-data.js';

function baseRecord() {
    return emptyFamilyWealthRecord({ recordId: 'test-record', asOf: '2026-11-30' });
}

function withMemberAndInstitution(record) {
    const member = addMember(record, { id: 'm-self', name: 'Self', relationship: 'self' });
    expect(member.error).toBeUndefined();
    const institution = addInstitution(member.record, { id: 'i-hdfc', name: 'HDFC Bank', kind: 'bank' });
    expect(institution.error).toBeUndefined();
    return institution.record;
}

describe('family-setup record building', () => {
    it('builds an empty INR record', () => {
        const record = baseRecord();
        expect(record).toMatchObject({
            format: 'pfo-family-wealth-record-v1', version: 1, currency: 'INR',
            members: [], institutions: [], accounts: [], manualHoldings: [], liabilities: [],
        });
        expect(() => emptyFamilyWealthRecord({ recordId: 'x', asOf: '2026-02-30' })).toThrow('real calendar date');
    });

    it('adds members, institutions and accounts with referential checks', () => {
        let record = withMemberAndInstitution(baseRecord());
        expect(addMember(record, { id: 'm-self', name: 'Again' }).error).toMatch('already exists');
        expect(addMember(record, { id: 'm-2', name: '  ' }).error).toMatch('is required');
        expect(addInstitution(record, { id: 'i-2', name: 'X', kind: 'nope' }).error).toMatch('must be one of');

        const account = addAccount(record, {
            id: 'a-1', name: 'Savings', memberId: 'm-self', institutionId: 'i-hdfc',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        });
        expect(account.error).toBeUndefined();
        record = account.record;
        expect(addAccount(record, {
            id: 'a-2', name: 'Ghost', memberId: 'm-ghost', institutionId: 'i-hdfc',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        }).error).toMatch('must be a member');
        expect(addAccount(record, {
            id: 'a-2', name: 'Ghost', memberId: 'm-self', institutionId: 'i-ghost',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        }).error).toMatch('must be one of the family institutions');
    });

    it('adds manual holdings in whole paise with verified/estimate split', () => {
        let record = withMemberAndInstitution(baseRecord());
        const account = addAccount(record, {
            id: 'a-1', name: 'Savings', memberId: 'm-self', institutionId: 'i-hdfc',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        });
        record = account.record;
        const holding = addManualHolding(record, {
            id: 'h-1', memberId: 'm-self', accountId: 'a-1', assetClass: 'Real estate',
            description: 'Family flat', valueRupees: '50,00,000.00', ownershipBasis: 'actual',
            valuationBasis: 'verified', valuationSource: 'Registered sale deed', asOf: '2026-11-30',
        });
        expect(holding.error).toBeUndefined();
        expect(holding.record.manualHoldings[0].valueMinorUnits).toBe(500000000);
        const estimate = addManualHolding(holding.record, {
            id: 'h-2', memberId: 'm-self', assetClass: 'Gold', description: 'Coins',
            valueRupees: '1,00,000', ownershipBasis: 'actual', valuationBasis: 'manual-estimate',
            valuationSource: 'Jeweller quote', asOf: '2026-11-15',
        });
        expect(estimate.error).toBeUndefined();
        const summary = summarizeFamilyWealth(estimate.record);
        expect(summary).toMatchObject({
            memberCount: 1, institutionCount: 1, accountCount: 1, manualHoldingCount: 2,
            verifiedPaise: 500000000, estimatePaise: 10000000, manualTotalPaise: 510000000,
        });
        expect(addManualHolding(estimate.record, {
            id: 'h-3', memberId: 'm-self', assetClass: 'Gold', description: 'More',
            valueRupees: '10.005', ownershipBasis: 'actual', valuationBasis: 'verified',
            valuationSource: 'X', asOf: '2026-11-30',
        }).error).toMatch('at most two decimal places');
        expect(addManualHolding(estimate.record, {
            id: 'h-3', memberId: 'm-self', assetClass: 'Gold', description: 'Future',
            valueRupees: '10', ownershipBasis: 'actual', valuationBasis: 'verified',
            valuationSource: 'X', asOf: '2026-12-01',
        }).error).toMatch('must not be after the registry as-of date');
    });

    it('refuses removals that would leave dangling references', () => {
        let record = withMemberAndInstitution(baseRecord());
        const account = addAccount(record, {
            id: 'a-1', name: 'Savings', memberId: 'm-self', institutionId: 'i-hdfc',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        });
        record = account.record;
        expect(removeMember(record, 'm-self').error).toMatch('still owns accounts');
        expect(removeInstitution(record, 'i-hdfc').error).toMatch('still has accounts');
        const removed = removeAccount(record, 'a-1');
        expect(removed.error).toBeUndefined();
        const noInstitution = removeInstitution(removed.record, 'i-hdfc');
        expect(noInstitution.error).toBeUndefined();
        const noMember = removeMember(noInstitution.record, 'm-self');
        expect(noMember.error).toBeUndefined();
        expect(removeMember(noMember.record, 'm-self').error).toMatch('Unknown member');
    });

    it('moves the registry as-of date only within its holdings', () => {
        let record = withMemberAndInstitution(baseRecord());
        const holding = addManualHolding(record, {
            id: 'h-1', memberId: 'm-self', assetClass: 'Real estate', description: 'Flat',
            valueRupees: '100', ownershipBasis: 'actual', valuationBasis: 'verified',
            valuationSource: 'Deed', asOf: '2026-11-15',
        });
        record = holding.record;
        expect(setRegistryAsOf(record, '2026-11-01').error).toMatch('must not be before an existing holding valuation date');
        expect(setRegistryAsOf(record, '2999-01-01').error).toMatch('must not be in the future');
        const moved = setRegistryAsOf(record, '2026-11-30');
        expect(moved.error).toBeUndefined();
        expect(moved.record.asOf).toBe('2026-11-30T00:00:00.000Z');
    });

    it('adds and removes liabilities in whole paise with verified/estimate split', () => {
        let record = withMemberAndInstitution(baseRecord());
        const account = addAccount(record, {
            id: 'a-1', name: 'Savings', memberId: 'm-self', institutionId: 'i-hdfc',
            type: 'Other', ownershipBasis: 'actual', fractionalSharesAllowed: false,
        });
        record = account.record;
        const loan = addLiability(record, {
            memberId: 'm-self', accountId: 'a-1', institutionId: 'i-hdfc',
            description: 'Home loan', amountRupees: '14,50,000.00', basis: 'verified',
        });
        expect(loan.error).toBeUndefined();
        expect(loan.record.liabilities[0]).toEqual({
            memberId: 'm-self', accountId: 'a-1', institutionId: 'i-hdfc',
            description: 'Home loan', amountMinorUnits: 145000000, basis: 'verified',
        });
        const card = addLiability(loan.record, {
            memberId: 'm-self', description: 'Credit card',
            amountRupees: '25,000', basis: 'manual-estimate',
        });
        expect(card.error).toBeUndefined();
        record = card.record;
        expect(summarizeFamilyWealth(record)).toMatchObject({
            liabilityCount: 2, liabilitiesRecorded: true,
            liabilitiesVerifiedPaise: 145000000, liabilitiesEstimatePaise: 2500000,
            liabilitiesTotalPaise: 147500000,
        });
        // Referential and amount guards.
        expect(addLiability(record, {
            memberId: 'm-ghost', description: 'X', amountRupees: '1', basis: 'verified',
        }).error).toMatch('must be a member');
        expect(addLiability(record, {
            memberId: 'm-self', accountId: 'a-ghost', description: 'X',
            amountRupees: '1', basis: 'verified',
        }).error).toMatch('must be one of the family accounts');
        expect(addLiability(record, {
            memberId: 'm-self', institutionId: 'i-ghost', description: 'X',
            amountRupees: '1', basis: 'verified',
        }).error).toMatch('must be one of the family institutions');
        expect(addLiability(record, {
            memberId: 'm-self', description: 'X', amountRupees: '10.005', basis: 'verified',
        }).error).toMatch('at most two decimal places');
        expect(addLiability(record, {
            memberId: 'm-self', description: 'X', amountRupees: '1', basis: 'guessed',
        }).error).toMatch('must be one of');
        // Removal guards: member/institution/account with liabilities stay.
        expect(removeMember(record, 'm-self').error).toMatch('still owns accounts');
        const otherInstitution = addInstitution(record, { id: 'i-other', name: 'Other Bank', kind: 'bank' });
        const institutionLoan = addLiability(otherInstitution.record, {
            memberId: 'm-self', institutionId: 'i-other', description: 'Personal loan',
            amountRupees: '1', basis: 'verified',
        });
        expect(removeInstitution(institutionLoan.record, 'i-other').error).toMatch('still has liabilities');
        const noAccountLiability = removeLiability(record, 0);
        expect(noAccountLiability.error).toBeUndefined();
        const accountRemoved = removeAccount(noAccountLiability.record, 'a-1');
        expect(accountRemoved.error).toBeUndefined();
        expect(removeMember(accountRemoved.record, 'm-self').error).toMatch('still has liabilities');
        const emptied = removeLiability(noAccountLiability.record, 0);
        expect(emptied.error).toBeUndefined();
        // The empty list stays present: explicit, never resurrected.
        expect(emptied.record.liabilities).toEqual([]);
        expect(removeLiability(emptied.record, 0).error).toMatch('Unknown liability');
        // Older record without the key: summary says not recorded,
        // and the first added liability creates the key.
        const older = baseRecord();
        delete older.liabilities;
        expect(summarizeFamilyWealth(older)).toMatchObject({
            liabilityCount: 0, liabilitiesRecorded: false,
        });
        const migrated = addLiability(
            withMemberAndInstitution(older),
            { memberId: 'm-self', description: 'Loan', amountRupees: '1', basis: 'verified' },
        );
        expect(migrated.error).toBeUndefined();
        expect(migrated.record.liabilities).toHaveLength(1);
    });

    it('never mutates its input record', () => {
        const record = baseRecord();
        const before = JSON.stringify(record);
        addMember(record, { id: 'm-1', name: 'Self' });
        expect(JSON.stringify(record)).toBe(before);
    });
});
