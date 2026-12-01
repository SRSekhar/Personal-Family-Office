import { describe, expect, it } from 'vitest';

import {
    addAccount,
    addInstitution,
    addManualHolding,
    addMember,
    emptyFamilyWealthRecord,
    removeAccount,
    removeInstitution,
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
            members: [], institutions: [], accounts: [], manualHoldings: [],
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

    it('never mutates its input record', () => {
        const record = baseRecord();
        const before = JSON.stringify(record);
        addMember(record, { id: 'm-1', name: 'Self' });
        expect(JSON.stringify(record)).toBe(before);
    });
});
