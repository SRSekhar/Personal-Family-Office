import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';

import {
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccountType,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    ManualAssetHolding,
    Money,
} from '@pfo/models';

import {
    buildPortfolioSnapshot,
    validatePortfolioSnapshot,
    type InvestmentLedgerPosition,
    type PortfolioSnapshotInput,
} from '../src/PortfolioSnapshot.js';

// Hand-computed fixture. All money is integer paise.
//
// Family: Self (m1) and Spouse (m2).
//   a1 Self / Broker / Brokerage (actual) — INFY + GOI bond, cash ₹1,000.
//   a2 Spouse / AMC / MutualFund (actual) — HDFC Flexi Cap, cash ₹500.
//   a3 Self / Bank / FixedDeposit (actual) — PPF manual holding, cash ₹0.
// Positions (verified):
//   INFY  10 @ ₹100 cost ₹1,000, value ₹1,200, unrealised ₹200, dividends ₹50, fees ₹10, taxes ₹5.
//   HDFC 100 @ ₹50  cost ₹5,000, value ₹6,000, unrealised ₹1,000, realised ₹200
//        (bought 120 @ ₹50, sold 20 @ ₹60: proceeds ₹1,200 − FIFO cost ₹1,000).
//   GOI   5 @ ₹100  cost ₹500,   value ₹520,   unrealised ₹20, interest ₹30.
// Manual holdings: PPF ₹3,000 verified (a3); real estate ₹50,000 manual-estimate (no account).
// Liabilities: home loan ₹5,000 verified (m1); personal loan ₹1,000 manual-estimate (m2).
//
// Verified assets = holdings ₹7,720 + PPF ₹3,000 + cash ₹1,500 = ₹12,220.
// Verified net worth = ₹12,220 − ₹5,000 = ₹7,220.
// Including estimates = ₹7,220 + ₹50,000 − ₹1,000 = ₹56,220.
// Member m1 verified = ₹1,720 + ₹3,000 + ₹1,000 − ₹5,000 = ₹720; incl. estimates ₹50,720.
// Member m2 verified = ₹6,000 + ₹500 = ₹6,500; incl. estimates ₹5,500.
// Cost basis ₹6,500; realised ₹200; unrealised ₹1,220; dividends ₹50; interest ₹30;
// fees ₹10; taxes ₹5; net gain ₹1,485; total return on open cost 148500/650000.

function fixture(): PortfolioSnapshotInput {
    const member1 = new FamilyMember(Identifier.create('m1'), 'Self', 'self');
    const member2 = new FamilyMember(Identifier.create('m2'), 'Spouse', 'spouse');
    const broker = new FamilyInstitution(Identifier.create('i1'), 'Example Broker', 'broker');
    const bank = new FamilyInstitution(Identifier.create('i2'), 'Example Bank', 'bank');
    const amc = new FamilyInstitution(Identifier.create('i3'), 'Example AMC', 'mutual-fund-amc');
    const account1 = new FamilyAccount(Identifier.create('a1'), 'Brokerage', {
        memberId: 'm1',
        institutionId: 'i1',
        type: InvestmentAccountType.Brokerage,
        currency: Currency.INR,
        ownershipBasis: 'actual',
        fractionalSharesAllowed: false,
    });
    const account2 = new FamilyAccount(Identifier.create('a2'), 'Mutual Fund', {
        memberId: 'm2',
        institutionId: 'i3',
        type: InvestmentAccountType.MutualFund,
        currency: Currency.INR,
        ownershipBasis: 'actual',
        fractionalSharesAllowed: false,
    });
    const account3 = new FamilyAccount(Identifier.create('a3'), 'Fixed Deposit', {
        memberId: 'm1',
        institutionId: 'i2',
        type: InvestmentAccountType.FixedDeposit,
        currency: Currency.INR,
        ownershipBasis: 'actual',
        fractionalSharesAllowed: false,
    });

    const asOf = new Date('2026-11-30T00:00:00.000Z');
    const positions: InvestmentLedgerPosition[] = [
        {
            accountId: 'a1',
            instrumentId: 'INFY',
            instrumentName: 'Infosys',
            currency: Currency.INR,
            quantity: 10,
            openLotCount: 1,
            costBasis: new Money(1000, Currency.INR),
            realizedGain: new Money(0, Currency.INR),
            dividendIncome: new Money(50, Currency.INR),
            interestIncome: new Money(0, Currency.INR),
            fees: new Money(10, Currency.INR),
            taxes: new Money(5, Currency.INR),
            marketPrice: new Money(120, Currency.INR),
            marketValue: new Money(1200, Currency.INR),
            unrealizedGain: new Money(200, Currency.INR),
            valuationAsOf: '2026-11-30T00:00:00.000Z',
            valuationSource: 'NSE bhavcopy',
            valuationSourceType: 'provider',
        },
        {
            accountId: 'a2',
            instrumentId: 'HDFC-FLEXI',
            instrumentName: 'HDFC Flexi Cap',
            currency: Currency.INR,
            quantity: 100,
            openLotCount: 1,
            costBasis: new Money(5000, Currency.INR),
            realizedGain: new Money(200, Currency.INR),
            dividendIncome: new Money(0, Currency.INR),
            interestIncome: new Money(0, Currency.INR),
            fees: new Money(0, Currency.INR),
            taxes: new Money(0, Currency.INR),
            marketPrice: new Money(60, Currency.INR),
            marketValue: new Money(6000, Currency.INR),
            unrealizedGain: new Money(1000, Currency.INR),
            valuationAsOf: '2026-11-30T00:00:00.000Z',
            valuationSource: 'AMC statement',
            valuationSourceType: 'manual',
        },
        {
            accountId: 'a1',
            instrumentId: 'GOI-BOND',
            instrumentName: 'GOI Bond',
            currency: Currency.INR,
            quantity: 5,
            openLotCount: 1,
            costBasis: new Money(500, Currency.INR),
            realizedGain: new Money(0, Currency.INR),
            dividendIncome: new Money(0, Currency.INR),
            interestIncome: new Money(30, Currency.INR),
            fees: new Money(0, Currency.INR),
            taxes: new Money(0, Currency.INR),
            marketPrice: new Money(104, Currency.INR),
            marketValue: new Money(520, Currency.INR),
            unrealizedGain: new Money(20, Currency.INR),
            valuationAsOf: '2026-11-30T00:00:00.000Z',
            valuationSource: 'NSE bhavcopy',
            valuationSourceType: 'provider',
        },
    ];

    const transaction = (
        id: string,
        accountId: string,
        instrumentId: string,
        type: InvestmentTransactionType,
        date: string,
        cash: number,
        quantity?: number,
        unitPrice?: number,
    ): InvestmentTransaction =>
        new InvestmentTransaction({
            id: Identifier.create(id),
            accountId,
            instrumentId,
            type,
            date: new Date(date),
            recordedAt: new Date(date),
            cashAmount: new Money(cash, Currency.INR),
            ...(quantity === undefined ? {} : { quantity }),
            ...(unitPrice === undefined ? {} : { unitPrice: new Money(unitPrice, Currency.INR) }),
        });
    const transactions = [
        transaction(
            'tx-1',
            'a1',
            'INFY',
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        ),
        transaction(
            'tx-2',
            'a1',
            'INFY',
            InvestmentTransactionType.Fee,
            '2026-01-05T00:00:00.000Z',
            -10,
        ),
        transaction(
            'tx-3',
            'a1',
            'INFY',
            InvestmentTransactionType.Tax,
            '2026-01-05T00:00:00.000Z',
            -5,
        ),
        transaction(
            'tx-4',
            'a2',
            'HDFC-FLEXI',
            InvestmentTransactionType.Purchase,
            '2026-02-01T00:00:00.000Z',
            -6000,
            120,
            50,
        ),
        transaction(
            'tx-5',
            'a1',
            'GOI-BOND',
            InvestmentTransactionType.Purchase,
            '2026-03-01T00:00:00.000Z',
            -500,
            5,
            100,
        ),
        transaction(
            'tx-6',
            'a1',
            'INFY',
            InvestmentTransactionType.Dividend,
            '2026-04-15T00:00:00.000Z',
            30,
        ),
        transaction(
            'tx-7',
            'a1',
            'GOI-BOND',
            InvestmentTransactionType.Interest,
            '2026-06-30T00:00:00.000Z',
            30,
        ),
        transaction(
            'tx-8',
            'a2',
            'HDFC-FLEXI',
            InvestmentTransactionType.Sale,
            '2026-09-01T00:00:00.000Z',
            1200,
            20,
            60,
        ),
        transaction(
            'tx-9',
            'a1',
            'INFY',
            InvestmentTransactionType.Dividend,
            '2026-10-15T00:00:00.000Z',
            20,
        ),
    ];

    return {
        currency: Currency.INR,
        asOf,
        members: [member1, member2],
        institutions: [broker, bank, amc],
        accounts: [account1, account2, account3],
        instruments: [
            {
                instrumentId: 'INFY',
                instrumentName: 'Infosys',
                type: InvestmentType.Equity,
                currency: Currency.INR,
            },
            {
                instrumentId: 'HDFC-FLEXI',
                instrumentName: 'HDFC Flexi Cap',
                type: InvestmentType.MutualFund,
                assetClass: 'equity-mutual-fund',
                currency: Currency.INR,
            },
            {
                instrumentId: 'GOI-BOND',
                instrumentName: 'GOI Bond',
                type: InvestmentType.Bond,
                currency: Currency.INR,
            },
        ],
        positions,
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('ppf-1'), {
                memberId: 'm1',
                accountId: 'a3',
                assetClass: 'ppf',
                description: 'SBI PPF',
                valueMinorUnits: 300000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
                valuationSource: 'SBI PPF passbook 2026-11-15',
                asOf: new Date('2026-11-15T00:00:00.000Z'),
                recordedAt: new Date('2026-11-15T00:00:00.000Z'),
            }),
            new ManualAssetHolding(Identifier.create('re-1'), {
                memberId: 'm1',
                assetClass: 'real-estate',
                description: 'Family home',
                valueMinorUnits: 5000000,
                ownershipBasis: 'actual',
                valuationBasis: 'manual-estimate',
                valuationSource: 'owner estimate, November 2026',
                asOf: new Date('2026-11-01T00:00:00.000Z'),
                recordedAt: new Date('2026-11-01T00:00:00.000Z'),
            }),
        ],
        cash: [
            { accountId: 'a1', cashMinorUnits: 100000 },
            { accountId: 'a2', cashMinorUnits: 50000 },
            { accountId: 'a3', cashMinorUnits: 0 },
        ],
        liabilities: [
            {
                memberId: 'm1',
                description: 'Home loan',
                amountMinorUnits: 500000,
                basis: 'verified' as const,
            },
            {
                memberId: 'm2',
                description: 'Personal loan',
                amountMinorUnits: 100000,
                basis: 'manual-estimate' as const,
            },
        ],
        transactions,
        history: [
            { asOf: new Date('2026-03-31T00:00:00.000Z'), verifiedNetWorthMinorUnits: 500000 },
            { asOf: new Date('2026-06-30T00:00:00.000Z'), verifiedNetWorthMinorUnits: 650000 },
        ],
    };
}

describe('buildPortfolioSnapshot', () => {
    it('builds consolidated, member and account views with hand-computed figures', () => {
        const snapshot = buildPortfolioSnapshot(fixture());
        validatePortfolioSnapshot(snapshot);

        const family = snapshot.familyWealth.family;
        expect(family.netWorthVerified.value).toBe(722000);
        expect(family.netWorthIncludingEstimates.value).toBe(5622000);
        expect(family.holdingsVerifiedValue.value).toBe(772000);
        expect(family.manualAssetsVerifiedValueMinorUnits).toBe(300000);
        expect(family.cash.value).toBe(150000);
        expect(family.liabilitiesVerifiedMinorUnits).toBe(500000);
        expect(family.liabilitiesEstimatedMinorUnits).toBe(100000);
        // Ownership split: every account is actual; nothing is double-counted.
        expect(family.ownershipSplit.actual.holdingsVerifiedValue.value).toBe(772000);
        expect(family.ownershipSplit.beneficial.holdingsVerifiedValue.value).toBe(0);
        expect(family.ownershipSplit.actual.cash.value).toBe(150000);
        expect(family.ownershipSplit.beneficial.cash.value).toBe(0);

        const members = Object.fromEntries(
            snapshot.familyWealth.members.map((member) => [member.memberId, member]),
        );
        expect(members['m1']?.netWorthVerified.value).toBe(72000);
        expect(members['m1']?.netWorthIncludingEstimates.value).toBe(5072000);
        expect(members['m2']?.netWorthVerified.value).toBe(650000);
        expect(members['m2']?.netWorthIncludingEstimates.value).toBe(550000);
        // Member net worths sum to the family net worth: no double counting.
        expect(
            (members['m1']?.netWorthVerified.value ?? 0) +
                (members['m2']?.netWorthVerified.value ?? 0),
        ).toBe(722000);

        const accounts = Object.fromEntries(
            snapshot.familyWealth.accounts.map((account) => [account.accountId, account]),
        );
        expect(accounts['a1']?.holdingsVerifiedValue.value).toBe(172000);
        expect(accounts['a2']?.holdingsVerifiedValue.value).toBe(600000);
        expect(accounts['a1']?.unrealizedPnlVerified.value).toBe(22000);
        expect(accounts['a2']?.realizedPnlMinorUnits).toBe(20000);

        const performance = snapshot.familyWealth.performance;
        expect(performance.costBasisMinorUnits).toBe(650000);
        expect(performance.realizedPnlMinorUnits).toBe(20000);
        expect(performance.unrealizedPnlVerified.value).toBe(122000);
        expect(performance.netGainVerified.value).toBe(148500);
        expect(performance.totalReturnOnOpenCostVerified.value).toBeCloseTo(148500 / 650000, 12);
        expect(snapshot.familyWealth.income.dividendsMinorUnits).toBe(5000);
        expect(snapshot.familyWealth.income.interestMinorUnits).toBe(3000);
        expect(snapshot.familyWealth.income.totalMinorUnits).toBe(8000);
    });

    it('reports asset-class, category and institution allocations that reconcile', () => {
        const snapshot = buildPortfolioSnapshot(fixture());
        validatePortfolioSnapshot(snapshot);

        const assetAllocation = snapshot.familyWealth.allocationVerified;
        expect(assetAllocation?.totalValueMinorUnits).toBe(1222000);
        const assetRows = Object.fromEntries(
            (assetAllocation?.rows ?? []).map((row) => [row.assetClass, row.valueMinorUnits]),
        );
        expect(assetRows).toEqual({
            'listed-equity': 120000,
            'equity-mutual-fund': 600000,
            bond: 52000,
            ppf: 300000,
            cash: 150000,
        });

        const category = snapshot.categoryAllocationVerified;
        expect(category?.totalValueMinorUnits).toBe(1222000);
        const categoryRows = Object.fromEntries(
            (category?.rows ?? []).map((row) => [row.key, row.valueMinorUnits]),
        );
        expect(categoryRows).toEqual({ equity: 720000, debt: 352000, cash: 150000 });
        const categoryWeight = Object.fromEntries(
            (category?.rows ?? []).map((row) => [row.key, row.weight]),
        );
        expect(categoryWeight['equity']).toBeCloseTo(720000 / 1222000, 12);
        expect(categoryWeight['debt']).toBeCloseTo(352000 / 1222000, 12);
        expect(categoryWeight['cash']).toBeCloseTo(150000 / 1222000, 12);

        const categoryEstimates = snapshot.categoryAllocationIncludingEstimates;
        expect(categoryEstimates?.totalValueMinorUnits).toBe(6222000);
        expect(
            Object.fromEntries(
                (categoryEstimates?.rows ?? []).map((row) => [row.key, row.valueMinorUnits]),
            ),
        ).toEqual({
            equity: 720000,
            debt: 352000,
            cash: 150000,
            'real-estate': 5000000,
        });

        const institution = snapshot.institutionAllocationVerified;
        expect(institution?.totalValueMinorUnits).toBe(1222000);
        expect(institution?.valueWithoutInstitutionMinorUnits).toBe(0);
        expect(
            Object.fromEntries(
                (institution?.rows ?? []).map((row) => [row.key, row.valueMinorUnits]),
            ),
        ).toEqual({ i1: 272000, i2: 300000, i3: 650000 });

        const institutionEstimates = snapshot.institutionAllocationIncludingEstimates;
        expect(institutionEstimates?.totalValueMinorUnits).toBe(1222000);
        expect(institutionEstimates?.valueWithoutInstitutionMinorUnits).toBe(5000000);
    });

    it('builds monthly income history and chronological transaction history', () => {
        const snapshot = buildPortfolioSnapshot(fixture());
        validatePortfolioSnapshot(snapshot);

        expect(snapshot.incomeHistory).toEqual([
            {
                period: '2026-04',
                dividendsMinorUnits: 3000,
                interestMinorUnits: 0,
                totalMinorUnits: 3000,
                dividendTransactionCount: 1,
                interestTransactionCount: 0,
                transactionIds: ['tx-6'],
            },
            {
                period: '2026-06',
                dividendsMinorUnits: 0,
                interestMinorUnits: 3000,
                totalMinorUnits: 3000,
                dividendTransactionCount: 0,
                interestTransactionCount: 1,
                transactionIds: ['tx-7'],
            },
            {
                period: '2026-10',
                dividendsMinorUnits: 2000,
                interestMinorUnits: 0,
                totalMinorUnits: 2000,
                dividendTransactionCount: 1,
                interestTransactionCount: 0,
                transactionIds: ['tx-9'],
            },
        ]);
        expect(
            (snapshot.incomeHistory ?? []).reduce((sum, row) => sum + row.totalMinorUnits, 0),
        ).toBe(8000);

        expect(snapshot.transactionHistory).toHaveLength(9);
        const types = (snapshot.transactionHistory ?? []).map((row) => row.type);
        expect(types).toEqual([
            'Purchase',
            'Fee',
            'Tax',
            'Purchase',
            'Purchase',
            'Dividend',
            'Interest',
            'Sale',
            'Dividend',
        ]);
        const first = snapshot.transactionHistory?.[0];
        expect(first?.accountName).toBe('Brokerage');
        expect(first?.instrumentName).toBe('Infosys');
        expect(first?.cashAmountMinorUnits).toBe(-100000);
        expect(first?.quantity).toBe(10);
        expect(first?.unitPriceMinorUnits).toBe(10000);
        const sale = snapshot.transactionHistory?.find((row) => row.type === 'Sale');
        expect(sale?.cashAmountMinorUnits).toBe(120000);
        expect(sale?.instrumentName).toBe('HDFC Flexi Cap');
    });

    it('builds a performance history from dated net-worth points', () => {
        const snapshot = buildPortfolioSnapshot(fixture());
        validatePortfolioSnapshot(snapshot);

        expect(snapshot.performanceHistory?.rows).toEqual([
            {
                fromAsOf: '2026-03-31T00:00:00.000Z',
                toAsOf: '2026-06-30T00:00:00.000Z',
                fromVerifiedNetWorthMinorUnits: 500000,
                toVerifiedNetWorthMinorUnits: 650000,
                changeMinorUnits: 150000,
                changePercent: 0.3,
                changePercentUnavailableReason: null,
            },
            {
                fromAsOf: '2026-06-30T00:00:00.000Z',
                toAsOf: '2026-11-30T00:00:00.000Z',
                fromVerifiedNetWorthMinorUnits: 650000,
                toVerifiedNetWorthMinorUnits: 722000,
                changeMinorUnits: 72000,
                changePercent: 72000 / 650000,
                changePercentUnavailableReason: null,
            },
        ]);
    });

    it('suppresses value-dependent figures when a holding has no valuation', () => {
        const input = fixture();
        const unvalued = input.positions.map((position) =>
            position.instrumentId === 'GOI-BOND'
                ? {
                      ...position,
                      marketValue: null,
                      unrealizedGain: null,
                      marketPrice: null,
                      valuationAsOf: null,
                      valuationSource: null,
                      valuationSourceType: null,
                  }
                : position,
        );
        const snapshot = buildPortfolioSnapshot({ ...input, positions: unvalued });
        validatePortfolioSnapshot(snapshot);

        expect(snapshot.familyWealth.family.netWorthVerified.value).toBeNull();
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toMatch(
            /no eligible valuation/,
        );
        expect(snapshot.categoryAllocationVerified).toBeNull();
        expect(snapshot.institutionAllocationVerified).toBeNull();
        expect(snapshot.performanceHistory).toBeNull();
        // Transaction facts do not depend on valuation, so they still sum.
        expect(snapshot.familyWealth.performance.costBasisMinorUnits).toBe(650000);
        expect(snapshot.familyWealth.performance.realizedPnlMinorUnits).toBe(20000);
        expect(snapshot.familyWealth.income.totalMinorUnits).toBe(8000);
    });

    it('reports no histories when no transactions are supplied', () => {
        const input = fixture();
        const { transactions: _transactions, ...withoutTransactions } = input;
        const snapshot = buildPortfolioSnapshot(withoutTransactions);
        validatePortfolioSnapshot(snapshot);
        expect(snapshot.incomeHistory).toBeNull();
        expect(snapshot.incomeHistoryUnavailableReason).toMatch(/No ledger transactions/);
        expect(snapshot.transactionHistory).toBeNull();
        expect(snapshot.familyWealth.income.totalMinorUnits).toBe(8000);
    });

    it('fails closed on duplicate positions, duplicate manual holdings and unknown references', () => {
        const input = fixture();
        expect(() =>
            buildPortfolioSnapshot({
                ...input,
                positions: [...input.positions, input.positions[0] as InvestmentLedgerPosition],
            }),
        ).toThrow(/Duplicate portfolio snapshot position/);
        expect(() =>
            buildPortfolioSnapshot({
                ...input,
                manualHoldings: [
                    ...input.manualHoldings,
                    input.manualHoldings[0] as ManualAssetHolding,
                ],
            }),
        ).toThrow(/Duplicate portfolio snapshot manual holding id/);
        expect(() =>
            buildPortfolioSnapshot({
                ...input,
                positions: input.positions.map((position) =>
                    position.instrumentId === 'INFY'
                        ? { ...position, accountId: 'missing-account' }
                        : position,
                ),
            }),
        ).toThrow(/unknown account/);
        expect(() =>
            buildPortfolioSnapshot({
                ...input,
                history: [
                    {
                        asOf: new Date('2026-06-30T00:00:00.000Z'),
                        verifiedNetWorthMinorUnits: 650000,
                    },
                    {
                        asOf: new Date('2026-03-31T00:00:00.000Z'),
                        verifiedNetWorthMinorUnits: 500000,
                    },
                ],
            }),
        ).toThrow(/strictly increasing as-of order/);
    });

    it('fails closed on a mutual-fund instrument without an explicit class', () => {
        const input = fixture();
        expect(() =>
            buildPortfolioSnapshot({
                ...input,
                instruments: input.instruments.map((instrument) =>
                    instrument.instrumentId === 'HDFC-FLEXI'
                        ? {
                              instrumentId: instrument.instrumentId,
                              instrumentName: instrument.instrumentName,
                              type: instrument.type,
                              currency: instrument.currency,
                          }
                        : instrument,
                ),
            }),
        ).toThrow(/requires an explicit asset class/);
    });

    it('passes per-account cash flows through for XIRR', () => {
        const snapshot = buildPortfolioSnapshot({
            ...fixture(),
            accountCashFlows: {
                a1: [
                    {
                        amount: new Money(-1000, Currency.INR),
                        date: new Date('2026-01-05T00:00:00.000Z'),
                    },
                    {
                        amount: new Money(1200, Currency.INR),
                        date: new Date('2026-11-30T00:00:00.000Z'),
                    },
                ],
            },
        });
        validatePortfolioSnapshot(snapshot);
        const account1 = snapshot.familyWealth.accounts.find(
            (account) => account.accountId === 'a1',
        );
        expect(account1?.xirr.value).not.toBeNull();
        // −₹1,000 on 2026-01-05, +₹1,200 on 2026-11-30 (329 days, ACT/365):
        // (1 + r)^(329/365) = 1.2, so r ≈ 0.2242.
        expect(account1?.xirr.value).toBeCloseTo(0.224, 2);
    });
});

describe('Transfer, Deposit and Withdrawal in snapshot history (Mission 9, S7)', () => {
    it('shows destination and cash-only rows with provenance, never as income', () => {
        const input = fixture();
        const extra = [
            new InvestmentTransaction({
                id: Identifier.create('tx-deposit'),
                accountId: 'a1',
                instrumentId: '',
                type: InvestmentTransactionType.Deposit,
                date: new Date('2026-01-02T00:00:00.000Z'),
                recordedAt: new Date('2026-01-02T00:00:00.000Z'),
                cashAmount: new Money(5000, Currency.INR),
                provenance: { source: 'manual' },
            }),
            new InvestmentTransaction({
                id: Identifier.create('tx-transfer'),
                accountId: 'a1',
                instrumentId: 'INFY',
                type: InvestmentTransactionType.Transfer,
                date: new Date('2026-05-01T00:00:00.000Z'),
                recordedAt: new Date('2026-05-01T00:00:00.000Z'),
                cashAmount: new Money(0, Currency.INR),
                quantity: 4,
                destinationAccountId: 'a2',
                provenance: { source: 'import-session', sourceId: 'session-7' },
            }),
            new InvestmentTransaction({
                id: Identifier.create('tx-withdrawal'),
                accountId: 'a1',
                instrumentId: '',
                type: InvestmentTransactionType.Withdrawal,
                date: new Date('2026-11-01T00:00:00.000Z'),
                recordedAt: new Date('2026-11-01T00:00:00.000Z'),
                cashAmount: new Money(-1000, Currency.INR),
            }),
        ];
        const snapshot = buildPortfolioSnapshot({
            ...input,
            transactions: [...(input.transactions ?? []), ...extra],
        });
        validatePortfolioSnapshot(snapshot);
        const rows = snapshot.transactionHistory ?? [];
        expect(rows).toHaveLength(12);
        const deposit = rows.find((row) => row.type === 'Deposit');
        expect(deposit).toMatchObject({
            instrumentId: null, instrumentName: null,
            destinationAccountId: null, cashAmountMinorUnits: 500000,
            provenanceSource: 'manual', provenanceSourceId: null,
        });
        const transfer = rows.find((row) => row.type === 'Transfer');
        expect(transfer).toMatchObject({
            instrumentName: 'Infosys', destinationAccountId: 'a2',
            destinationAccountName: 'Mutual Fund', quantity: 4,
            cashAmountMinorUnits: 0,
            provenanceSource: 'import-session', provenanceSourceId: 'session-7',
        });
        const withdrawal = rows.find((row) => row.type === 'Withdrawal');
        expect(withdrawal).toMatchObject({
            instrumentId: null, cashAmountMinorUnits: -100000,
            provenanceSource: null,
        });
        // Funding movements are not income: totals unchanged.
        expect(
            (snapshot.incomeHistory ?? []).reduce((sum, row) => sum + row.totalMinorUnits, 0),
        ).toBe(8000);
    });

    it('fails closed on a Transfer to an unknown destination account', () => {
        const input = fixture();
        const bad = new InvestmentTransaction({
            id: Identifier.create('tx-bad-transfer'),
            accountId: 'a1',
            instrumentId: 'INFY',
            type: InvestmentTransactionType.Transfer,
            date: new Date('2026-05-01T00:00:00.000Z'),
            recordedAt: new Date('2026-05-01T00:00:00.000Z'),
            cashAmount: new Money(0, Currency.INR),
            quantity: 1,
            destinationAccountId: 'a-ghost',
        });
        expect(() => buildPortfolioSnapshot({
            ...input,
            transactions: [...(input.transactions ?? []), bad],
        })).toThrow(/unknown destination account/);
    });
});
