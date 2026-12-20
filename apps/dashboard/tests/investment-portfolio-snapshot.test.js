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

const LINK_ID = '11111111-1111-4111-8111-111111111111';
const LINK_ID_2 = '22222222-2222-4222-8222-222222222222';

function linkRecord(overrides = {}) {
    return {
        id: LINK_ID,
        familyAccountId: 'acct-1',
        investmentAccountId: 'acct-1',
        linkedAt: '2026-12-06T11:30:00.000Z',
        linkedBy: 'Sekhar',
        status: 'linked',
        history: [{ at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' }],
        ...overrides,
    };
}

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
        links: [linkRecord()],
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

describe('account links (Mission 9 workstream D)', () => {
    it('excludes positions and cash when no link exists — id equality is not a join', () => {
        // The ledger account id 'acct-1' coincidentally equals the
        // family account id, but with no link record the position
        // must NOT join.
        const { input, excluded, notes } = buildPortfolioSnapshotInput(data({ links: [] }), TAXONOMY, MODELS);
        expect(input.positions).toEqual([]);
        expect(input.cash).toEqual([]);
        expect(excluded).toHaveLength(1);
        expect(excluded[0].reason).toMatch(/not linked to a family account/);
        expect(notes.some((note) => note.includes('not linked to a family account'))).toBe(true);
    });

    it('joins through an explicit link when the ids differ', () => {
        const linked = data({
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
                familyAccounts: [{
                    id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                    type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }],
                familyManualHoldings: [],
                familyLiabilities: [],
            },
            links: [linkRecord({ familyAccountId: 'fam-1', investmentAccountId: 'acct-1' })],
        });
        const { input, excluded } = buildPortfolioSnapshotInput(linked, TAXONOMY, MODELS);
        expect(excluded).toEqual([]);
        expect(input.positions).toHaveLength(1);
        expect(input.positions[0].accountId).toBe('fam-1');
        expect(input.cash).toHaveLength(1);
        expect(input.cash[0].accountId).toBe('fam-1');
        const snapshot = buildPortfolioSnapshot(input);
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBe(7200000);
    });

    it('merges positions and cash from two ledger accounts linked to one family account', () => {
        // Hand-computed: two ledger accounts each buy 10 @ 2,000
        // (cost 20,000) of the same instrument, valued at 2,200.
        // Merged: one position, quantity 20, cost 40,000, market
        // value 44,000. Each cash account opens with 70,000 and pays
        // 20,000 for its purchase: 50,000 each, merged 100,000.
        // Net worth 44,000 + 100,000 = 144,000 rupees = 14,400,000 paise.
        const mergedData = data({
            ledger: {
                investmentAccounts: [
                    { id: 'led-1', name: 'Brokerage A', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
                    { id: 'led-2', name: 'Brokerage B', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
                ],
                investmentInstruments: [
                    { id: 'inst-1', name: 'Equity', type: 'Equity', currency: 'INR' },
                ],
                investmentTransactions: [
                    { id: 'tx-1', accountId: 'led-1', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                        unitPrice: { amount: 2000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                        cashAccountId: 'cash-1' },
                    { id: 'tx-2', accountId: 'led-2', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                        unitPrice: { amount: 2000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                        cashAccountId: 'cash-2' },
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
                    id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                    type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }],
                familyManualHoldings: [],
                familyLiabilities: [],
            },
            cashLedger: {
                investmentCashAccounts: [
                    { id: 'cash-1', investmentAccountId: 'led-1', name: 'Brokerage A cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                    { id: 'cash-2', investmentAccountId: 'led-2', name: 'Brokerage B cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                ],
                investmentCashMovements: [
                    { id: 'mov-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
                        amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                    { id: 'mov-2', cashAccountId: 'cash-2', type: 'OpeningBalance',
                        amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                ],
                investmentCashTransfers: [],
                investmentCashStatements: [],
            },
            links: [
                linkRecord({ id: LINK_ID, familyAccountId: 'fam-1', investmentAccountId: 'led-1' }),
                linkRecord({ id: LINK_ID_2, familyAccountId: 'fam-1', investmentAccountId: 'led-2' }),
            ],
        });
        const { input, excluded, notes } = buildPortfolioSnapshotInput(mergedData, TAXONOMY, MODELS);
        expect(excluded).toEqual([]);
        expect(notes).toEqual([]);
        expect(input.positions).toHaveLength(1);
        expect(input.positions[0].accountId).toBe('fam-1');
        expect(input.positions[0].quantity).toBe(20);
        expect(input.positions[0].openLotCount).toBe(2);
        expect(input.positions[0].costBasis.amount).toBe(40000);
        expect(input.positions[0].marketValue.amount).toBe(44000);
        expect(input.cash).toHaveLength(1);
        expect(input.cash[0].accountId).toBe('fam-1');
        expect(input.cash[0].cashMinorUnits).toBe(10000000);
        const snapshot = buildPortfolioSnapshot(input);
        expect(() => validatePortfolioSnapshot(snapshot)).not.toThrow();
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBe(14400000);
    });

    it('excludes positions after the link is unlinked (tombstone)', () => {
        const tombstone = linkRecord({
            status: 'unlinked',
            history: [
                { at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' },
                { at: '2026-12-06T12:00:00.000Z', by: 'Sekhar', action: 'unlinked' },
            ],
        });
        const { input, excluded } = buildPortfolioSnapshotInput(data({ links: [tombstone] }), TAXONOMY, MODELS);
        expect(input.positions).toEqual([]);
        expect(input.cash).toEqual([]);
        expect(excluded).toHaveLength(1);
        expect(excluded[0].reason).toMatch(/not linked to a family account/);
    });

    it('fails closed on a link to an unknown ledger account', () => {
        const dangling = data({ links: [linkRecord({ investmentAccountId: 'no-such-ledger' })] });
        expect(() => buildPortfolioSnapshotInput(dangling, TAXONOMY, MODELS))
            .toThrow(/unknown ledger account/);
    });

    it('fails closed when one ledger account is linked to two family accounts', () => {
        const duplicate = data({
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
                familyAccounts: [
                    { id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                    { id: 'fam-2', name: 'Second brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                ],
                familyManualHoldings: [],
                familyLiabilities: [],
            },
            links: [
                linkRecord({ familyAccountId: 'acct-1', investmentAccountId: 'acct-1' }),
                linkRecord({ id: LINK_ID_2, familyAccountId: 'fam-2', investmentAccountId: 'acct-1' }),
            ],
        });
        expect(() => buildPortfolioSnapshotInput(duplicate, TAXONOMY, MODELS))
            .toThrow(/already linked to a family account/);
    });

    it('discloses a family account with both linked positions and manual holdings', () => {
        const overlap = data({
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
                familyAccounts: [{
                    id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                    type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }],
                familyManualHoldings: [{
                    id: 'holding-1', memberId: 'm1', accountId: 'acct-1', assetClass: 'cash',
                    description: 'Cash in the brokerage account', valueMinorUnits: 100000,
                    ownershipBasis: 'actual', valuationBasis: 'verified',
                    valuationSource: 'Test statement', asOf: '2026-11-30T00:00:00.000Z',
                    recordedAt: '2026-12-01T00:00:00.000Z',
                }],
                familyLiabilities: [],
            },
        });
        const { input, notes } = buildPortfolioSnapshotInput(overlap, TAXONOMY, MODELS);
        expect(input.positions).toHaveLength(1);
        expect(input.manualHoldings).toHaveLength(1);
        expect(notes.some((note) => note.includes('both linked ledger positions and manual holdings'))).toBe(true);
        expect(notes.some((note) => note.includes('Brokerage'))).toBe(true);
    });
});

describe('synthetic family acceptance (Mission 9 workstream D)', () => {
    // Acceptance family, hand-computed. Three members, three
    // institutions, six family accounts (cash-only, USD, unlinked,
    // beneficial ownership), liabilities, and an unlinked ledger
    // account holding the SAME instrument as a linked one.
    //
    // Ledger accounts: led-1 (Zerodha, linked to fam-2) holds inst-1
    // 10 @ 2,000; led-2 (ICICI, linked to fam-3) holds inst-1 5 @
    // 2,000; led-3 (ICICI, linked to fam-3) holds inst-2 20 @ 1,000;
    // led-4 (unlinked) holds inst-1 100 @ 2,000 — it must be
    // excluded entirely, or inst-1 would show 115 shares instead of 15.
    // Valuations: inst-1 @ 2,200, inst-2 @ 1,100.
    // Cash: cash-1 opens 70,000, pays 20,000 → 50,000; cash-2 opens
    // 30,000, pays 10,000 → 20,000; cash-3 opens 25,000, pays
    // 20,000 → 5,000; cash-4 (unlinked) opens 100,000 → excluded.
    // Manual holding mh-1: ₹5,000 cash on fam-2 (verified). Liability
    // liab-1: ₹50,000 home loan on fam-2 (verified).
    //
    // Hand-computed totals (rupees): holdings 15 × 2,200 + 20 × 1,100
    // = 33,000 + 22,000 = 55,000; cash 50,000 + 20,000 + 5,000 =
    // 75,000; manual 5,000; liabilities 50,000. Verified net worth
    // 55,000 + 75,000 + 5,000 − 50,000 = 85,000 = 8,500,000 paise.
    // Member m1 (Self): 22,000 + 5,000 + 50,000 − 50,000 = 27,000.
    // Member m2 (Spouse): 33,000 + 0 + 25,000 − 0 = 58,000.
    // Member m3 (Child): 0.
    function syntheticFamily(overrides = {}) {
        return {
            currency: 'INR',
            asOf: AS_OF,
            ledger: {
                investmentAccounts: [
                    { id: 'led-1', name: 'Zerodha demat', institution: 'Zerodha', type: 'Brokerage', currency: 'INR' },
                    { id: 'led-2', name: 'ICICI demat', institution: 'ICICI', type: 'Brokerage', currency: 'INR' },
                    { id: 'led-3', name: 'ICICI MF', institution: 'ICICI', type: 'Brokerage', currency: 'INR' },
                    { id: 'led-4', name: 'Unlinked demat', institution: 'Zerodha', type: 'Brokerage', currency: 'INR' },
                ],
                investmentInstruments: [
                    { id: 'inst-1', name: 'HDFC Bank Ltd', type: 'Equity', currency: 'INR' },
                    { id: 'inst-2', name: 'Infosys Ltd', type: 'Equity', currency: 'INR' },
                ],
                investmentTransactions: [
                    { id: 'tx-1', accountId: 'led-1', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                        unitPrice: { amount: 2000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                        cashAccountId: 'cash-1' },
                    { id: 'tx-2', accountId: 'led-2', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -10000, currency: 'INR' }, quantity: 5,
                        unitPrice: { amount: 2000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                        cashAccountId: 'cash-2' },
                    { id: 'tx-3', accountId: 'led-3', instrumentId: 'inst-2', type: 'Purchase',
                        cashAmount: { amount: -20000, currency: 'INR' }, quantity: 20,
                        unitPrice: { amount: 1000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                        cashAccountId: 'cash-3' },
                    { id: 'tx-4', accountId: 'led-4', instrumentId: 'inst-1', type: 'Purchase',
                        cashAmount: { amount: -200000, currency: 'INR' }, quantity: 100,
                        unitPrice: { amount: 2000, currency: 'INR' },
                        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z' },
                ],
                investmentValuations: [
                    { instrumentId: 'inst-1', price: { amount: 2200, currency: 'INR' },
                        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                        sourceType: 'manual', sourceName: 'Test valuation' },
                    { instrumentId: 'inst-2', price: { amount: 1100, currency: 'INR' },
                        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                        sourceType: 'manual', sourceName: 'Test valuation' },
                ],
            },
            registry: {
                familyMembers: [
                    { id: 'm1', name: 'Self', relationship: 'self' },
                    { id: 'm2', name: 'Spouse', relationship: 'spouse' },
                    { id: 'm3', name: 'Child', relationship: 'child' },
                ],
                familyInstitutions: [
                    { id: 'i1', name: 'HDFC Bank', kind: 'bank' },
                    { id: 'i2', name: 'Zerodha', kind: 'broker' },
                    { id: 'i3', name: 'ICICI', kind: 'broker' },
                ],
                familyAccounts: [
                    { id: 'fam-1', name: 'HDFC savings', memberId: 'm1', institutionId: 'i1', type: 'Other', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                    { id: 'fam-2', name: 'Zerodha brokerage', memberId: 'm1', institutionId: 'i2', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                    { id: 'fam-3', name: 'ICICI brokerage', memberId: 'm2', institutionId: 'i3', type: 'Brokerage', currency: 'INR', ownershipBasis: 'beneficial', fractionalSharesAllowed: false },
                    { id: 'fam-4', name: 'HDFC cash-only', memberId: 'm3', institutionId: 'i1', type: 'Other', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                    { id: 'fam-5', name: 'Zerodha USD', memberId: 'm1', institutionId: 'i2', type: 'Brokerage', currency: 'USD', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                    { id: 'fam-6', name: 'ICICI unlinked', memberId: 'm2', institutionId: 'i3', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
                ],
                familyManualHoldings: [{
                    id: 'mh-1', memberId: 'm1', accountId: 'fam-2', assetClass: 'cash',
                    description: 'Cash held in the Zerodha account', valueMinorUnits: 500000,
                    ownershipBasis: 'actual', valuationBasis: 'verified',
                    valuationSource: 'Test statement', asOf: '2026-11-30T00:00:00.000Z',
                    recordedAt: '2026-12-01T00:00:00.000Z',
                }],
                familyLiabilities: [{
                    memberId: 'm1', accountId: 'fam-2', description: 'Home loan',
                    amountMinorUnits: 5000000, basis: 'verified',
                }],
            },
            cashLedger: {
                investmentCashAccounts: [
                    { id: 'cash-1', investmentAccountId: 'led-1', name: 'Zerodha cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                    { id: 'cash-2', investmentAccountId: 'led-2', name: 'ICICI demat cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                    { id: 'cash-3', investmentAccountId: 'led-3', name: 'ICICI MF cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                    { id: 'cash-4', investmentAccountId: 'led-4', name: 'Unlinked cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
                ],
                investmentCashMovements: [
                    { id: 'mov-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
                        amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                    { id: 'mov-2', cashAccountId: 'cash-2', type: 'OpeningBalance',
                        amount: { amount: 30000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                    { id: 'mov-3', cashAccountId: 'cash-3', type: 'OpeningBalance',
                        amount: { amount: 25000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                    { id: 'mov-4', cashAccountId: 'cash-4', type: 'OpeningBalance',
                        amount: { amount: 100000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                        recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
                ],
                investmentCashTransfers: [],
                investmentCashStatements: [],
            },
            classifications: [],
            links: [
                linkRecord({ id: LINK_ID, familyAccountId: 'fam-2', investmentAccountId: 'led-1' }),
                linkRecord({ id: LINK_ID_2, familyAccountId: 'fam-3', investmentAccountId: 'led-2' }),
                linkRecord({ id: '33333333-3333-4333-8333-333333333333', familyAccountId: 'fam-3', investmentAccountId: 'led-3' }),
            ],
            ...overrides,
        };
    }

    it('consolidates linked positions and cash, excludes the unlinked account, and discloses the cash gap', () => {
        const { input, excluded, notes } = buildPortfolioSnapshotInput(syntheticFamily(), TAXONOMY, MODELS);
        // inst-1 appears once per family account (10 + 5 = 15 shares,
        // never 115): the unlinked ledger account's 100 shares are out.
        expect(input.positions).toHaveLength(3);
        const inst1 = input.positions.filter((position) => position.instrumentId === 'inst-1');
        expect(inst1.reduce((sum, position) => sum + position.quantity, 0)).toBe(15);
        expect(inst1.reduce((sum, position) => sum + position.marketValue.amount, 0)).toBe(33000);
        expect(input.positions.find((position) => position.instrumentId === 'inst-2').marketValue.amount).toBe(22000);
        // Cash merges per family account: fam-3 holds cash-2 + cash-3.
        expect(input.cash).toHaveLength(2);
        expect(input.cash.find((entry) => entry.accountId === 'fam-2').cashMinorUnits).toBe(5000000);
        expect(input.cash.find((entry) => entry.accountId === 'fam-3').cashMinorUnits).toBe(2500000);
        // The USD account is excluded for currency; the unlinked
        // ledger account's position is excluded for want of a link.
        expect(excluded.map((entry) => entry.kind).sort()).toEqual(['account', 'position']);
        expect(excluded.find((entry) => entry.kind === 'account').id).toBe('fam-5');
        expect(excluded.find((entry) => entry.kind === 'position').reason).toMatch(/not linked to a family account/);
        expect(notes.some((note) => note.includes('Unlinked cash'))).toBe(true);
        expect(notes.some((note) => note.includes('both linked ledger positions and manual holdings'))).toBe(true);

        const snapshot = buildPortfolioSnapshot(input);
        expect(() => validatePortfolioSnapshot(snapshot)).not.toThrow();
        // Per-account holdings ARE available and hand-computed: the
        // join is proven by the analytics itself, not just the adapter.
        const members = new Map(snapshot.familyWealth.members.map((member) => [member.memberName, member]));
        expect(members.get('Self').holdingsVerifiedValue.value).toBe(2200000);
        expect(members.get('Spouse').holdingsVerifiedValue.value).toBe(3300000);
        expect(members.get('Child').holdingsVerifiedValue.value).toBe(0);
        // The verified net-worth roll-up is SUPPRESSED, not wrong: the
        // analytics requires a cash entry for every included account,
        // and fam-1, fam-6 and fam-4 have no linked ledger account, so
        // no cash entry exists for them. A null entry would suppress
        // identically — this is the pre-existing analytics contract
        // (Mission 7/8), not a linking defect, and the reason names
        // every cash-less account. See the D report §4/§7.
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBeNull();
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toMatch(/has no cash entry/);
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toContain('fam-1');
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toContain('fam-6');
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toContain('fam-4');
        expect(snapshot.familyWealth.family.incompleteReasons).toEqual([
            "Account 'fam-1' has no cash entry, so its cash is unavailable.",
            "Account 'fam-6' has no cash entry, so its cash is unavailable.",
            "Account 'fam-4' has no cash entry, so its cash is unavailable.",
        ]);
    });

    it('reconciles the snapshot totals with the underlying ledgers', () => {
        const { input } = buildPortfolioSnapshotInput(syntheticFamily(), TAXONOMY, MODELS);
        const snapshot = buildPortfolioSnapshot(input);
        // Reconciliation from the INPUT (not from the snapshot): the
        // market values, cash, manual holdings and liabilities in the
        // adapter input must sum to the hand-computed family total,
        // and the analytics' available holdings figures must match
        // the input holdings sum.
        const holdingsPaise = input.positions.reduce((sum, position) => sum + position.marketValue.amount * 100, 0);
        const cashPaise = input.cash.reduce((sum, entry) => sum + entry.cashMinorUnits, 0);
        const manualPaise = input.manualHoldings.reduce((sum, holding) => sum + holding.valueMinorUnits, 0);
        const liabilitiesPaise = input.liabilities.reduce((sum, liability) => sum + liability.amountMinorUnits, 0);
        expect(holdingsPaise).toBe(5500000);
        expect(cashPaise).toBe(7500000);
        expect(manualPaise).toBe(500000);
        expect(liabilitiesPaise).toBe(5000000);
        expect(holdingsPaise + cashPaise + manualPaise - liabilitiesPaise).toBe(8500000);
        const members = new Map(snapshot.familyWealth.members.map((member) => [member.memberName, member]));
        expect(
            members.get('Self').holdingsVerifiedValue.value
            + members.get('Spouse').holdingsVerifiedValue.value
            + members.get('Child').holdingsVerifiedValue.value,
        ).toBe(holdingsPaise);
        // Member-level reconciliation from the input: each member's
        // net worth from that member's own input components. The
        // snapshot's member net-worth roll-up is suppressed by the
        // cash-entry rule, so the reconciliation is shown here from
        // the adapter input — the figures the roll-up would report
        // once every account's cash is known.
        const memberNetWorthPaise = (memberId) => {
            const accountIds = new Set(
                syntheticFamily().registry.familyAccounts
                    .filter((account) => account.memberId === memberId)
                    .map((account) => account.id),
            );
            const memberHoldings = input.positions
                .filter((position) => accountIds.has(position.accountId))
                .reduce((sum, position) => sum + position.marketValue.amount * 100, 0);
            const memberCash = input.cash
                .filter((entry) => accountIds.has(entry.accountId))
                .reduce((sum, entry) => sum + entry.cashMinorUnits, 0);
            const memberManual = input.manualHoldings
                .filter((holding) => holding.memberId === memberId)
                .reduce((sum, holding) => sum + holding.valueMinorUnits, 0);
            const memberLiabilities = input.liabilities
                .filter((liability) => liability.memberId === memberId)
                .reduce((sum, liability) => sum + liability.amountMinorUnits, 0);
            return memberHoldings + memberCash + memberManual - memberLiabilities;
        };
        expect(memberNetWorthPaise('m1')).toBe(2700000);
        expect(memberNetWorthPaise('m2')).toBe(5800000);
        expect(memberNetWorthPaise('m3')).toBe(0);
        expect(memberNetWorthPaise('m1') + memberNetWorthPaise('m2') + memberNetWorthPaise('m3')).toBe(8500000);
    });

    it('unlinking a ledger account removes its positions and cash from the consolidated view', () => {
        // Hand-computed after unlinking led-2: holdings 22,000 +
        // 22,000 = 44,000; manual 5,000; cash 50,000 + 5,000 = 55,000;
        // liabilities 50,000. Net worth 44,000 + 5,000 + 55,000 −
        // 50,000 = 54,000 rupees = 5,400,000 paise — the figure the
        // roll-up would report once every account's cash is known.
        const unlinked = syntheticFamily({
            links: [
                linkRecord({ id: LINK_ID, familyAccountId: 'fam-2', investmentAccountId: 'led-1' }),
                linkRecord({
                    id: LINK_ID_2, familyAccountId: 'fam-3', investmentAccountId: 'led-2',
                    status: 'unlinked',
                    history: [
                        { at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' },
                        { at: '2026-12-06T12:00:00.000Z', by: 'Sekhar', action: 'unlinked' },
                    ],
                }),
                linkRecord({ id: '33333333-3333-4333-8333-333333333333', familyAccountId: 'fam-3', investmentAccountId: 'led-3' }),
            ],
        });
        const { input, excluded } = buildPortfolioSnapshotInput(unlinked, TAXONOMY, MODELS);
        expect(input.positions).toHaveLength(2);
        expect(input.positions.filter((position) => position.instrumentId === 'inst-1')
            .reduce((sum, position) => sum + position.quantity, 0)).toBe(10);
        expect(input.cash.find((entry) => entry.accountId === 'fam-3').cashMinorUnits).toBe(500000);
        expect(excluded.filter((entry) => entry.kind === 'position')).toHaveLength(2);
        const snapshot = buildPortfolioSnapshot(input);
        const members = new Map(snapshot.familyWealth.members.map((member) => [member.memberName, member]));
        expect(members.get('Spouse').holdingsVerifiedValue.value).toBe(2200000);
        expect(members.get('Self').holdingsVerifiedValue.value).toBe(2200000);
        // The input now reconciles to 5,400,000 paise: holdings
        // 4,400,000 + cash 5,500,000 + manual 500,000 − liabilities
        // 5,000,000. The family roll-up stays suppressed by the same
        // cash-entry rule (fam-1, fam-6, fam-4 still have no cash).
        const holdingsPaise = input.positions.reduce((sum, position) => sum + position.marketValue.amount * 100, 0);
        const cashPaise = input.cash.reduce((sum, entry) => sum + entry.cashMinorUnits, 0);
        expect(holdingsPaise + cashPaise + 500000 - 5000000).toBe(5400000);
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBeNull();
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toMatch(/has no cash entry/);
    });
});

describe('as-of day cash (integrity audit)', () => {
    it('deducts a purchase dated on the as-of day from linked cash', () => {
        const fixture = data();
        fixture.ledger.investmentTransactions[0].date = '2026-11-30T10:00:00.000Z';
        fixture.ledger.investmentTransactions[0].recordedAt = '2026-11-30T10:00:00.000Z';
        const { input } = buildPortfolioSnapshotInput(fixture, TAXONOMY, MODELS);
        expect(input.cash[0].cashMinorUnits).toBe(5000000);
    });
});
