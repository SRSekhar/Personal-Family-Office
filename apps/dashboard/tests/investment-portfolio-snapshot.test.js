import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    assetClassForInvestmentType,
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
    Money,
    normalizeManualAssetClass,
    parseAssetClass,
} from '@pfo/models';
import { buildPortfolioSnapshot, validatePortfolioSnapshot } from '@pfo/analytics';

import { buildPortfolioSnapshotInput, rupeesToPaise } from '../investment-portfolio-snapshot.js';

const TAXONOMY = { assetClassForInvestmentType, parseAssetClass, normalizeManualAssetClass };
const MODELS = {
    Identifier, Money, Currency, FamilyMember, FamilyInstitution,
    FamilyAccount, ManualAssetHolding, InvestmentAccountType,
};
const AS_OF = new Date('2026-11-30T00:00:00.000Z');

// Dashboard-shaped fixture (rupees, localStorage shapes). One member,
// one brokerage account, one equity purchase (10 @ 2,000 = 20,000),
// valued at 2,200 on 2026-11-30, and a cash account opened with
// 70,000 whose linked purchase leaves 50,000.
//
// Hand-computed, Money.amount is major units (rupees) and the snapshot
// converts each Money amount to integer paise exactly once:
// holdings 10 x 2,200 = 22,000 rupees; cash 50,000 rupees;
// verified net worth 72,000 rupees = 7,200,000 paise.
function data(overrides = {}) {
    return {
        currency: 'INR',
        asOf: AS_OF,
        ledger: {
            investmentAccounts: [
                { id: 'acct-1', name: 'Brokerage', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
            ],
            investmentInstruments: [
                { id: 'inst-1', name: 'Equity', type: 'Equity', currency: 'INR' },
            ],
            investmentTransactions: [
                { id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
                    cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                    unitPrice: { amount: 2000, currency: 'INR' },
                    date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                    cashAccountId: 'cash-1' },
            ],
            investmentValuations: [
                { instrumentId: 'inst-1', price: { amount: 2200, currency: 'INR' },
                    asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                    sourceType: 'manual', sourceName: 'Test valuation' },
            ],
        },
        registry: {
            familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
            familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
            familyAccounts: [{
                id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }],
            familyManualHoldings: [],
            familyLiabilities: [],
        },
        cashLedger: {
            investmentCashAccounts: [
                { id: 'cash-1', investmentAccountId: 'acct-1', name: 'Brokerage cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
            ],
            investmentCashMovements: [
                { id: 'mov-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
                    amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                    recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
            ],
            investmentCashTransfers: [],
            investmentCashStatements: [],
        },
        classifications: [],
        ...overrides,
    };
}

describe('rupeesToPaise', () => {
    it('converts whole rupees exactly', () => {
        expect(rupeesToPaise(20000, 'cost')).toBe(2000000);
        expect(rupeesToPaise(-10500, 'cash')).toBe(-1050000);
    });

    it('fails closed beyond the 1e-6 paise tolerance (Mission 9, S5)', () => {
        // 100.00005 rupees is 10000.005 paise: 0.005 paise from a whole
        // paise. The old 0.01-paise tolerance silently rounded it to
        // 10000 paise, losing the residual; the analytics tolerance
        // is 1e-6 paise, so this must now throw instead of rounding.
        expect(() => rupeesToPaise(100.00005, 'value')).toThrow(
            'is not a whole number of paise within 1e-6 paise',
        );
        expect(() => rupeesToPaise(100.001, 'value')).toThrow('is not a whole number of paise');
    });

    it('still tolerates float noise below 1e-6 paise', () => {
        // 19.99 rupees is 1998.9999999999998 paise in float arithmetic:
        // ~2e-13 paise from whole, inside the tolerance.
        expect(rupeesToPaise(19.99, 'value')).toBe(1999);
    });
});

describe('buildPortfolioSnapshotInput', () => {
    it('builds a snapshot input with paise money and linked cash', () => {
        const { input, excluded, notes } = buildPortfolioSnapshotInput(data(), TAXONOMY, MODELS);
        expect(excluded).toEqual([]);
        expect(input.positions).toHaveLength(1);
        expect(input.positions[0].costBasis.amount).toBe(20000);
        expect(input.positions[0].marketValue.amount).toBe(22000);
        expect(input.cash).toHaveLength(1);
        expect(input.cash[0].cashMinorUnits).toBe(5000000);
        expect(notes).toEqual([]);
    });

    it('runs the canonical snapshot and verifies the hand-computed net worth', () => {
        const { input } = buildPortfolioSnapshotInput(data(), TAXONOMY, MODELS);
        const snapshot = buildPortfolioSnapshot(input);
        expect(() => validatePortfolioSnapshot(snapshot)).not.toThrow();
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBe(7200000);
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toBeNull();
    });

    it('excludes a fund position without an asset-class classification and discloses it', () => {
        const fundData = data({
            ledger: {
                investmentAccounts: [
                    { id: 'acct-1', name: 'AMC', institution: 'AMC', type: 'MutualFund', currency: 'INR' },
                ],
                investmentInstruments: [
                    { id: 'inst-1', name: 'Fund', type: 'MutualFund', currency: 'INR' },
                ],
                investmentTransactions: [
                    { id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -50000, currency: 'INR' }, quantity: 50,
                        unitPrice: { amount: 1000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z' },
                ],
                investmentValuations: [
                    { instrumentId: 'inst-1', price: { amount: 1100, currency: 'INR' },
                        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                        sourceType: 'manual', sourceName: 'Test valuation' },
                ],
            },
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'AMC', kind: 'mutual-fund-amc' }],
                familyAccounts: [{
                    id: 'acct-1', name: 'AMC', memberId: 'm1', institutionId: 'i1',
                    type: 'MutualFund', currency: 'INR', ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }],
                familyManualHoldings: [],
                familyLiabilities: [],
            },
            cashLedger: {
                investmentCashAccounts: [],
                investmentCashMovements: [],
                investmentCashTransfers: [],
                investmentCashStatements: [],
            },
        });
        const { input, excluded } = buildPortfolioSnapshotInput(fundData, TAXONOMY, MODELS);
        expect(input.positions).toEqual([]);
        expect(excluded).toHaveLength(1);
        expect(excluded[0].reason).toMatch(/asset class/);
    });

    it('excludes a manual holding whose asset class cannot be normalized', () => {
        const holdingData = data({
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
                familyAccounts: [{
                    id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                    type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }],
                familyManualHoldings: [{
                    id: 'holding-1', memberId: 'm1', assetClass: 'Real estate',
                    description: 'Test flat', valueMinorUnits: 500000000,
                    ownershipBasis: 'actual', valuationBasis: 'verified',
                    valuationSource: 'Test deed', asOf: '2026-11-30T00:00:00.000Z',
                    recordedAt: '2026-12-01T00:00:00.000Z',
                }],
                familyLiabilities: [],
            },
        });
        const { input, excluded } = buildPortfolioSnapshotInput(holdingData, TAXONOMY, MODELS);
        expect(input.manualHoldings).toEqual([]);
        expect(excluded.some((entry) => entry.id === 'holding-1')).toBe(true);
        // The position and cash still build; only the holding is out.
        expect(input.positions).toHaveLength(1);
    });
});
