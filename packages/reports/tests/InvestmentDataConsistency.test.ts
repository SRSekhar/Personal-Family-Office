import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    analyzeInvestmentLedger,
    buildPortfolioSnapshot,
    validatePortfolioSnapshot,
    type InvestmentCorporateAction,
    type InvestmentLedgerPosition,
    type InvestmentValuationObservation,
    type PortfolioSnapshotInput,
} from '@pfo/analytics';
import {
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    ManualAssetHolding,
    Money,
    appendLedgerReconciliationHistoryEntry,
    createLedgerReconciliationHistory,
    createLedgerReconciliationHistoryEntry,
    ledgerReconciliationReportDigest,
    parseLedgerReconciliationHistory,
    serializeLedgerReconciliationHistory,
} from '@pfo/models';
import {
    createInvestmentLedgerReconciliationReport,
    renderInvestmentLedgerReconciliationReportHtml,
    validateInvestmentLedgerReconciliationReport,
} from '../src/InvestmentLedgerReconciliationReport.js';
import {
    createLedgerIncomeReconciliationReport,
    renderLedgerIncomeReconciliationReportHtml,
    validateLedgerIncomeReconciliationReport,
} from '../src/LedgerIncomeReconciliationReport.js';

/**
 * End-to-end investment data consistency (Mission 8, Agent E).
 *
 * One household, built once from ledger transactions, then carried through
 * every consumer that must agree on the same figures:
 *
 *   ledger transactions → FIFO positions → portfolio snapshot
 *                        → holdings/cash reconciliation report
 *                        → income reconciliation report
 *                        → reconciliation-history audit trail
 *
 * Every figure below is hand-computed in integer paise. Money amounts are
 * major units (rupees); paise are always `rupees * 100`.
 *
 * Household (as of 2026-11-30):
 * - Self (m1), Spouse (m2), Child (m3, beneficial account).
 * - a1 Self / Brokerage / actual; a2 Spouse / Mutual Fund / actual;
 *   a3 Child / Brokerage / beneficial.
 * - a1 INFY: buy 10 @ ₹100, fee ₹10, tax ₹5, dividends ₹30 + ₹20.
 *   Valuation ₹120 → qty 10, cost ₹1,000, value ₹1,200, unrealised ₹200.
 * - a2 HDFC Flexi Cap: buy 120 @ ₹50, sell 20 @ ₹60.
 *   Valuation ₹60 → qty 100, cost ₹5,000, value ₹6,000, unrealised ₹1,000,
 *   realised ₹200.
 * - a1 GOI bond: buy 5 @ ₹100, interest ₹30.
 *   Valuation ₹104 → qty 5, cost ₹500, value ₹520, unrealised ₹20.
 * - a3 RELIANCE: buy 20 @ ₹50. Valuation ₹60 → qty 20, cost ₹1,000,
 *   value ₹1,200, unrealised ₹200.
 * - PPF ₹3,000 verified (a1, Self); family home ₹50,000 manual-estimate.
 * - Home loan ₹5,000 verified (Self); personal loan ₹1,000 estimate (Spouse).
 * - Cash: a1 ₹1,000, a2 ₹500, a3 ₹0.
 *
 * Hand-computed family totals (paise):
 * - holdings verified 892,000; manual verified 300,000; cash 150,000;
 *   verified assets 1,342,000; verified liabilities 500,000;
 *   net worth verified 842,000; including estimates 5,742,000.
 * - cost basis 750,000; realised 20,000; unrealised 142,000;
 *   dividends 5,000; interest 3,000; fees 1,000; taxes 500;
 *   net gain 168,500.
 * - ownership: actual holdings 772,000 + beneficial 120,000 = 892,000;
 *   actual cash 150,000 + beneficial 0 = 150,000.
 * - members verified: Self 72,000 + Spouse 650,000 + Child 120,000 = 842,000.
 */

const AS_OF = new Date('2026-11-30T00:00:00.000Z');
const GENERATED_AT = new Date('2026-12-01T00:00:00.000Z');
const SOURCE_NAME = 'investment-data-consistency-fixture';

function tx(
    id: string,
    accountId: string,
    instrumentId: string,
    type: InvestmentTransactionType,
    date: string,
    cash: number,
    quantity?: number,
    unitPrice?: number,
): InvestmentTransaction {
    return new InvestmentTransaction({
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
}

function valuation(
    instrumentId: string,
    price: number,
    asOf = '2026-11-30T00:00:00.000Z',
): InvestmentValuationObservation {
    return {
        instrumentId,
        price: new Money(price, Currency.INR),
        asOf: new Date(asOf),
        recordedAt: new Date(asOf),
        sourceType: 'manual',
        sourceName: 'User-entered valuation',
    };
}

function household(): {
    members: FamilyMember[];
    institutions: FamilyInstitution[];
    familyAccounts: FamilyAccount[];
    accounts: InvestmentAccount[];
    instruments: InvestmentInstrument[];
    transactions: InvestmentTransaction[];
    valuations: InvestmentValuationObservation[];
    snapshotInstruments: PortfolioSnapshotInput['instruments'];
    manualHoldings: ManualAssetHolding[];
    liabilities: Array<{ memberId: string; description: string; amountMinorUnits: number; basis: 'verified' | 'manual-estimate' }>;
    cash: Array<{ accountId: string; cashMinorUnits: number }>;
    history: Array<{ asOf: Date; verifiedNetWorthMinorUnits: number }>;
} {
    const member1 = new FamilyMember(Identifier.create('m1'), 'Self', 'self');
    const member2 = new FamilyMember(Identifier.create('m2'), 'Spouse', 'spouse');
    const member3 = new FamilyMember(Identifier.create('m3'), 'Child', 'child');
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
    const account3 = new FamilyAccount(Identifier.create('a3'), 'Child Brokerage', {
        memberId: 'm3',
        institutionId: 'i1',
        type: InvestmentAccountType.Brokerage,
        currency: Currency.INR,
        ownershipBasis: 'beneficial',
        fractionalSharesAllowed: false,
    });
    const accounts = [
        new InvestmentAccount(
            Identifier.create('a1'),
            'Brokerage',
            InvestmentAccountType.Brokerage,
            Currency.INR,
            'Example Broker',
        ),
        new InvestmentAccount(
            Identifier.create('a2'),
            'Mutual Fund',
            InvestmentAccountType.MutualFund,
            Currency.INR,
            'Example AMC',
        ),
        new InvestmentAccount(
            Identifier.create('a3'),
            'Child Brokerage',
            InvestmentAccountType.Brokerage,
            Currency.INR,
            'Example Broker',
        ),
    ];
    const instruments = [
        new InvestmentInstrument(
            Identifier.create('INFY'),
            'Infosys',
            InvestmentType.Equity,
            Currency.INR,
            { symbol: 'INFY' },
        ),
        new InvestmentInstrument(
            Identifier.create('HDFC-FLEXI'),
            'HDFC Flexi Cap',
            InvestmentType.MutualFund,
            Currency.INR,
            { symbol: 'HDFC-FLEXI' },
        ),
        new InvestmentInstrument(
            Identifier.create('GOI-BOND'),
            'GOI Bond',
            InvestmentType.Bond,
            Currency.INR,
            { symbol: 'GOI-BOND' },
        ),
        new InvestmentInstrument(
            Identifier.create('RELIANCE'),
            'Reliance Industries',
            InvestmentType.Equity,
            Currency.INR,
            { symbol: 'RELIANCE' },
        ),
    ];
    const transactions = [
        tx('tx-1', 'a1', 'INFY', InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
        tx('tx-2', 'a1', 'INFY', InvestmentTransactionType.Fee, '2026-01-05T00:00:00.000Z', -10),
        tx('tx-3', 'a1', 'INFY', InvestmentTransactionType.Tax, '2026-01-05T00:00:00.000Z', -5),
        tx('tx-4', 'a2', 'HDFC-FLEXI', InvestmentTransactionType.Purchase, '2026-02-01T00:00:00.000Z', -6000, 120, 50),
        tx('tx-5', 'a1', 'GOI-BOND', InvestmentTransactionType.Purchase, '2026-03-01T00:00:00.000Z', -500, 5, 100),
        tx('tx-6', 'a1', 'INFY', InvestmentTransactionType.Dividend, '2026-04-15T00:00:00.000Z', 30),
        tx('tx-7', 'a1', 'GOI-BOND', InvestmentTransactionType.Interest, '2026-06-30T00:00:00.000Z', 30),
        tx('tx-8', 'a2', 'HDFC-FLEXI', InvestmentTransactionType.Sale, '2026-09-01T00:00:00.000Z', 1200, 20, 60),
        tx('tx-9', 'a1', 'INFY', InvestmentTransactionType.Dividend, '2026-10-15T00:00:00.000Z', 20),
        tx('tx-10', 'a3', 'RELIANCE', InvestmentTransactionType.Purchase, '2026-02-01T00:00:00.000Z', -1000, 20, 50),
    ];
    const valuations = [
        valuation('INFY', 120),
        valuation('HDFC-FLEXI', 60),
        valuation('GOI-BOND', 104),
        valuation('RELIANCE', 60),
    ];
    const snapshotInstruments = [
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
            assetClass: 'equity-mutual-fund' as const,
            currency: Currency.INR,
        },
        {
            instrumentId: 'GOI-BOND',
            instrumentName: 'GOI Bond',
            type: InvestmentType.Bond,
            currency: Currency.INR,
        },
        {
            instrumentId: 'RELIANCE',
            instrumentName: 'Reliance Industries',
            type: InvestmentType.Equity,
            currency: Currency.INR,
        },
    ];
    const manualHoldings = [
        new ManualAssetHolding(Identifier.create('ppf-1'), {
            memberId: 'm1',
            accountId: 'a1',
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
    ];
    return {
        members: [member1, member2, member3],
        institutions: [broker, bank, amc],
        familyAccounts: [account1, account2, account3],
        accounts,
        instruments,
        transactions,
        valuations,
        snapshotInstruments,
        manualHoldings,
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
        cash: [
            { accountId: 'a1', cashMinorUnits: 100000 },
            { accountId: 'a2', cashMinorUnits: 50000 },
            { accountId: 'a3', cashMinorUnits: 0 },
        ],
        history: [
            { asOf: new Date('2026-03-31T00:00:00.000Z'), verifiedNetWorthMinorUnits: 500000 },
            { asOf: new Date('2026-06-30T00:00:00.000Z'), verifiedNetWorthMinorUnits: 650000 },
        ],
    };
}

function positionsByKey(
    positions: readonly InvestmentLedgerPosition[],
): Record<string, InvestmentLedgerPosition> {
    return Object.fromEntries(
        positions.map((position) => [`${position.accountId}::${position.instrumentId}`, position]),
    );
}

describe('investment data consistency end to end', () => {
    it('ties ledger → positions → snapshot → reconciliation reports → history on one household', () => {
        const h = household();

        // 1. FIFO positions from the ledger, hand-computed.
        const positions = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: h.transactions,
            valuations: h.valuations,
            asOfDate: AS_OF,
        });
        expect(positions).toHaveLength(4);
        const byKey = positionsByKey(positions);
        const infy = byKey['a1::INFY'];
        expect(infy?.quantity).toBe(10);
        expect(infy?.costBasis.amount).toBe(1000);
        expect(infy?.marketValue?.amount).toBe(1200);
        expect(infy?.unrealizedGain?.amount).toBe(200);
        expect(infy?.realizedGain.amount).toBe(0);
        expect(infy?.dividendIncome.amount).toBe(50);
        expect(infy?.fees.amount).toBe(10);
        expect(infy?.taxes.amount).toBe(5);
        const hdfc = byKey['a2::HDFC-FLEXI'];
        expect(hdfc?.quantity).toBe(100);
        expect(hdfc?.costBasis.amount).toBe(5000);
        expect(hdfc?.marketValue?.amount).toBe(6000);
        expect(hdfc?.unrealizedGain?.amount).toBe(1000);
        expect(hdfc?.realizedGain.amount).toBe(200);
        const goi = byKey['a1::GOI-BOND'];
        expect(goi?.quantity).toBe(5);
        expect(goi?.costBasis.amount).toBe(500);
        expect(goi?.marketValue?.amount).toBe(520);
        expect(goi?.unrealizedGain?.amount).toBe(20);
        expect(goi?.interestIncome.amount).toBe(30);
        const reliance = byKey['a3::RELIANCE'];
        expect(reliance?.quantity).toBe(20);
        expect(reliance?.costBasis.amount).toBe(1000);
        expect(reliance?.marketValue?.amount).toBe(1200);
        expect(reliance?.unrealizedGain?.amount).toBe(200);

        // 2. Portfolio snapshot from the same positions.
        const snapshot = buildPortfolioSnapshot({
            currency: Currency.INR,
            asOf: AS_OF,
            members: h.members,
            institutions: h.institutions,
            accounts: h.familyAccounts,
            instruments: h.snapshotInstruments,
            positions,
            manualHoldings: h.manualHoldings,
            cash: h.cash,
            liabilities: h.liabilities,
            transactions: h.transactions,
            history: h.history,
        });
        validatePortfolioSnapshot(snapshot);

        const family = snapshot.familyWealth.family;
        expect(family.holdingsVerifiedValue.value).toBe(892000);
        expect(family.manualAssetsVerifiedValueMinorUnits).toBe(300000);
        expect(family.cash.value).toBe(150000);
        expect(family.netWorthVerified.value).toBe(842000);
        expect(family.netWorthIncludingEstimates.value).toBe(5742000);
        expect(family.liabilitiesVerifiedMinorUnits).toBe(500000);
        expect(family.liabilitiesEstimatedMinorUnits).toBe(100000);

        // Ownership: actual + beneficial = family, nothing double-counted.
        expect(family.ownershipSplit.actual.holdingsVerifiedValue.value).toBe(772000);
        expect(family.ownershipSplit.beneficial.holdingsVerifiedValue.value).toBe(120000);
        expect(family.ownershipSplit.actual.cash.value).toBe(150000);
        expect(family.ownershipSplit.beneficial.cash.value).toBe(0);
        expect(
            (family.ownershipSplit.actual.holdingsVerifiedValue.value ?? 0) +
                (family.ownershipSplit.beneficial.holdingsVerifiedValue.value ?? 0),
        ).toBe(family.holdingsVerifiedValue.value);
        expect(
            (family.ownershipSplit.actual.cash.value ?? 0) +
                (family.ownershipSplit.beneficial.cash.value ?? 0),
        ).toBe(family.cash.value);

        // Member net worths sum to the family net worth.
        const members = Object.fromEntries(
            snapshot.familyWealth.members.map((member) => [member.memberId, member]),
        );
        expect(members['m1']?.netWorthVerified.value).toBe(72000);
        expect(members['m1']?.netWorthIncludingEstimates.value).toBe(5072000);
        expect(members['m2']?.netWorthVerified.value).toBe(650000);
        expect(members['m2']?.netWorthIncludingEstimates.value).toBe(550000);
        expect(members['m3']?.netWorthVerified.value).toBe(120000);
        expect(members['m3']?.netWorthIncludingEstimates.value).toBe(120000);
        expect(
            (members['m1']?.netWorthVerified.value ?? 0) +
                (members['m2']?.netWorthVerified.value ?? 0) +
                (members['m3']?.netWorthVerified.value ?? 0),
        ).toBe(842000);

        const accounts = Object.fromEntries(
            snapshot.familyWealth.accounts.map((account) => [account.accountId, account]),
        );
        expect(accounts['a1']?.holdingsVerifiedValue.value).toBe(172000);
        expect(accounts['a2']?.holdingsVerifiedValue.value).toBe(600000);
        expect(accounts['a3']?.holdingsVerifiedValue.value).toBe(120000);
        expect(accounts['a1']?.unrealizedPnlVerified.value).toBe(22000);
        expect(accounts['a2']?.realizedPnlMinorUnits).toBe(20000);
        expect(accounts['a3']?.unrealizedPnlVerified.value).toBe(20000);

        // Performance: the snapshot's paise totals equal the positions' rupee
        // totals × 100, and realised + unrealised + income − fees − taxes
        // equals the net gain.
        const performance = snapshot.familyWealth.performance;
        expect(performance.costBasisMinorUnits).toBe(750000);
        expect(performance.realizedPnlMinorUnits).toBe(20000);
        expect(performance.unrealizedPnlVerified.value).toBe(142000);
        expect(performance.netGainVerified.value).toBe(168500);
        expect(performance.totalReturnOnOpenCostVerified.value).toBeCloseTo(168500 / 750000, 12);
        expect(snapshot.familyWealth.income.dividendsMinorUnits).toBe(5000);
        expect(snapshot.familyWealth.income.interestMinorUnits).toBe(3000);
        expect(snapshot.familyWealth.income.totalMinorUnits).toBe(8000);

        const assetAllocation = snapshot.familyWealth.allocationVerified;
        expect(assetAllocation?.totalValueMinorUnits).toBe(1342000);
        expect(
            Object.fromEntries(
                (assetAllocation?.rows ?? []).map((row) => [row.assetClass, row.valueMinorUnits]),
            ),
        ).toEqual({
            'listed-equity': 240000,
            'equity-mutual-fund': 600000,
            bond: 52000,
            ppf: 300000,
            cash: 150000,
        });
        const category = snapshot.categoryAllocationVerified;
        expect(category?.totalValueMinorUnits).toBe(1342000);
        expect(
            Object.fromEntries((category?.rows ?? []).map((row) => [row.key, row.valueMinorUnits])),
        ).toEqual({ equity: 840000, debt: 352000, cash: 150000 });
        const categoryEstimates = snapshot.categoryAllocationIncludingEstimates;
        expect(categoryEstimates?.totalValueMinorUnits).toBe(6342000);
        expect(
            Object.fromEntries(
                (categoryEstimates?.rows ?? []).map((row) => [row.key, row.valueMinorUnits]),
            ),
        ).toEqual({ equity: 840000, debt: 352000, cash: 150000, 'real-estate': 5000000 });
        const institution = snapshot.institutionAllocationVerified;
        expect(institution?.totalValueMinorUnits).toBe(1342000);
        expect(institution?.valueWithoutInstitutionMinorUnits).toBe(0);
        expect(
            Object.fromEntries((institution?.rows ?? []).map((row) => [row.key, row.valueMinorUnits])),
        ).toEqual({ i1: 692000, i3: 650000 });
        const institutionEstimates = snapshot.institutionAllocationIncludingEstimates;
        expect(institutionEstimates?.totalValueMinorUnits).toBe(1342000);
        expect(institutionEstimates?.valueWithoutInstitutionMinorUnits).toBe(5000000);

        // Income history sums to the snapshot income totals.
        expect(
            (snapshot.incomeHistory ?? []).reduce((sum, row) => sum + row.totalMinorUnits, 0),
        ).toBe(8000);
        expect(snapshot.incomeHistory).toHaveLength(3);
        expect(snapshot.transactionHistory).toHaveLength(10);
        expect(snapshot.transactionHistory?.[0]?.cashAmountMinorUnits).toBe(-100000);
        expect(snapshot.transactionHistory?.[0]?.unitPriceMinorUnits).toBe(10000);
        expect(
            snapshot.transactionHistory?.find((row) => row.type === 'Sale')?.cashAmountMinorUnits,
        ).toBe(120000);
        // Performance history ends at this snapshot's verified net worth.
        expect(snapshot.performanceHistory?.rows).toHaveLength(2);
        expect(snapshot.performanceHistory?.rows[1]?.toVerifiedNetWorthMinorUnits).toBe(842000);
        expect(snapshot.performanceHistory?.rows[1]?.changeMinorUnits).toBe(192000);

        // 3. Holdings/cash reconciliation against hand-computed expectations.
        // Ledger cash (paise): a1 −143,500; a2 −480,000; a3 −100,000.
        const holdingsReport = createInvestmentLedgerReconciliationReport({
            transactions: h.transactions,
            accounts: h.accounts,
            instruments: h.instruments,
            valuations: h.valuations,
            asOf: AS_OF,
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedHoldings: [
                { accountId: 'a1', instrumentId: 'INFY', quantity: 10, costBasisPaise: 100000, currency: Currency.INR },
                { accountId: 'a2', instrumentId: 'HDFC-FLEXI', quantity: 100, costBasisPaise: 500000, currency: Currency.INR },
                { accountId: 'a1', instrumentId: 'GOI-BOND', quantity: 5, costBasisPaise: 50000, currency: Currency.INR },
                { accountId: 'a3', instrumentId: 'RELIANCE', quantity: 20, costBasisPaise: 100000, currency: Currency.INR },
            ],
            expectedCash: [
                { accountId: 'a1', currency: Currency.INR, openingBalancePaise: 243500, expectedBalancePaise: 100000 },
                { accountId: 'a2', currency: Currency.INR, openingBalancePaise: 530000, expectedBalancePaise: 50000 },
                { accountId: 'a3', currency: Currency.INR, openingBalancePaise: 100000, expectedBalancePaise: 0 },
            ],
        });
        validateInvestmentLedgerReconciliationReport(holdingsReport);
        expect(holdingsReport.status).toBe('reconciled');
        expect(holdingsReport.findingCount).toBe(0);
        expect(holdingsReport.holdings).toHaveLength(4);
        for (const comparison of holdingsReport.holdings) {
            expect(comparison.status).toBe('matched');
            const position = byKey[`${comparison.accountId}::${comparison.instrumentId}`];
            // Report paise == position rupees × 100 == snapshot paise.
            expect(comparison.ledgerCostBasisPaise).toBe(Math.round((position?.costBasis.amount ?? 0) * 100));
            expect(comparison.expectedQuantity).toBe(position?.quantity);
        }
        expect(
            holdingsReport.holdings.reduce((sum, row) => sum + row.ledgerCostBasisPaise, 0),
        ).toBe(performance.costBasisMinorUnits);
        expect(holdingsReport.cash).toHaveLength(3);
        for (const comparison of holdingsReport.cash) {
            expect(comparison.status).toBe('matched');
            const snapshotCash = h.cash.find((entry) => entry.accountId === comparison.accountId);
            // Projected ledger cash == the cash the snapshot carries.
            expect(comparison.projectedBalancePaise).toBe(snapshotCash?.cashMinorUnits);
            expect(comparison.expectedBalancePaise).toBe(snapshotCash?.cashMinorUnits);
        }

        // 4. Income reconciliation against hand-computed expectations.
        const incomeReport = createLedgerIncomeReconciliationReport({
            transactions: h.transactions,
            accounts: h.accounts,
            instruments: h.instruments,
            windowStart: new Date('2026-01-01T00:00:00.000Z'),
            windowEnd: new Date('2026-11-30T00:00:00.000Z'),
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedIncome: [
                { accountId: 'a1', type: 'Dividend', currency: Currency.INR, expectedPaise: 5000 },
                { accountId: 'a1', type: 'Interest', currency: Currency.INR, expectedPaise: 3000 },
            ],
        });
        validateLedgerIncomeReconciliationReport(incomeReport);
        expect(incomeReport.status).toBe('reconciled');
        expect(incomeReport.findingCount).toBe(0);
        expect(incomeReport.totalLedgerPaise).toBe(8000);
        expect(incomeReport.totalExpectedPaise).toBe(8000);
        expect(incomeReport.totalLedgerPaise).toBe(snapshot.familyWealth.income.totalMinorUnits);
        expect(incomeReport.totalLedgerPaise).toBe(
            (snapshot.incomeHistory ?? []).reduce((sum, row) => sum + row.totalMinorUnits, 0),
        );
        const incomeByType = Object.fromEntries(
            incomeReport.comparisons.map((row) => [row.type, row.ledgerPaise]),
        );
        expect(incomeByType['Dividend']).toBe(5000);
        expect(incomeByType['Interest']).toBe(3000);

        // 5. Both runs recorded in the reconciliation history, digest-verified.
        let history = createLedgerReconciliationHistory({
            sourceName: SOURCE_NAME,
            createdAt: GENERATED_AT,
        });
        const holdingsText = renderInvestmentLedgerReconciliationReportHtml(holdingsReport);
        const incomeText = renderLedgerIncomeReconciliationReportHtml(incomeReport);
        history = appendLedgerReconciliationHistoryEntry(
            history,
            createLedgerReconciliationHistoryEntry({
                entryId: 'run-holdings-1',
                reportKind: 'holdings-cash',
                asOf: AS_OF,
                generatedAt: GENERATED_AT,
                sourceName: SOURCE_NAME,
                status: holdingsReport.status,
                transactionCount: holdingsReport.transactionCount,
                findingCount: holdingsReport.findingCount,
                mismatchCount: holdingsReport.mismatchCount,
                unmatchedCount: holdingsReport.unmatchedCount,
                ambiguousCount: holdingsReport.ambiguousCount,
                reportText: holdingsText,
            }),
        );
        history = appendLedgerReconciliationHistoryEntry(
            history,
            createLedgerReconciliationHistoryEntry({
                entryId: 'run-income-1',
                reportKind: 'income',
                asOf: AS_OF,
                generatedAt: GENERATED_AT,
                sourceName: SOURCE_NAME,
                status: incomeReport.status,
                transactionCount: incomeReport.transactionCount,
                findingCount: incomeReport.findingCount,
                mismatchCount: incomeReport.mismatchCount,
                unmatchedCount: incomeReport.unmatchedCount,
                ambiguousCount: incomeReport.ambiguousCount,
                reportText: incomeText,
            }),
        );
        expect(history.entryCount).toBe(2);
        expect(history.reconciledCount).toBe(2);
        expect(history.findingCount).toBe(0);
        expect(history.entries[0]?.reportDigest).toBe(ledgerReconciliationReportDigest(holdingsText));
        expect(history.entries[1]?.reportDigest).toBe(ledgerReconciliationReportDigest(incomeText));
        const roundTripped = parseLedgerReconciliationHistory(serializeLedgerReconciliationHistory(history));
        expect(roundTripped).toEqual(history);
    });

    it('suppresses value-dependent snapshot figures for an unvalued holding, but the ledger still reconciles quantity and cost', () => {
        const h = household();
        // Drop the GOI valuation: the ledger still projects the position,
        // but with no market value.
        const positions = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: h.transactions,
            valuations: h.valuations.filter((item) => item.instrumentId !== 'GOI-BOND'),
            asOfDate: AS_OF,
        });
        const goi = positionsByKey(positions)['a1::GOI-BOND'];
        expect(goi?.quantity).toBe(5);
        expect(goi?.costBasis.amount).toBe(500);
        expect(goi?.marketValue).toBeNull();
        expect(goi?.unrealizedGain).toBeNull();

        const snapshot = buildPortfolioSnapshot({
            currency: Currency.INR,
            asOf: AS_OF,
            members: h.members,
            institutions: h.institutions,
            accounts: h.familyAccounts,
            instruments: h.snapshotInstruments,
            positions,
            manualHoldings: h.manualHoldings,
            cash: h.cash,
            liabilities: h.liabilities,
            transactions: h.transactions,
            history: h.history,
        });
        validatePortfolioSnapshot(snapshot);
        // Value-dependent figures are suppressed, never estimated.
        expect(snapshot.familyWealth.family.netWorthVerified.value).toBeNull();
        expect(snapshot.familyWealth.family.netWorthVerified.unavailableReason).toMatch(
            /no eligible valuation/,
        );
        expect(snapshot.categoryAllocationVerified).toBeNull();
        expect(snapshot.institutionAllocationVerified).toBeNull();
        expect(snapshot.performanceHistory).toBeNull();
        // Transaction facts do not depend on valuation, so they still sum.
        expect(snapshot.familyWealth.performance.costBasisMinorUnits).toBe(750000);
        expect(snapshot.familyWealth.performance.realizedPnlMinorUnits).toBe(20000);
        expect(snapshot.familyWealth.income.totalMinorUnits).toBe(8000);

        // The holdings report does not need a market value: quantity and
        // cost basis still reconcile exactly.
        const report = createInvestmentLedgerReconciliationReport({
            transactions: h.transactions,
            accounts: h.accounts,
            instruments: h.instruments,
            valuations: h.valuations.filter((item) => item.instrumentId !== 'GOI-BOND'),
            asOf: AS_OF,
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedHoldings: [
                { accountId: 'a1', instrumentId: 'INFY', quantity: 10, costBasisPaise: 100000, currency: Currency.INR },
                { accountId: 'a2', instrumentId: 'HDFC-FLEXI', quantity: 100, costBasisPaise: 500000, currency: Currency.INR },
                { accountId: 'a1', instrumentId: 'GOI-BOND', quantity: 5, costBasisPaise: 50000, currency: Currency.INR },
                { accountId: 'a3', instrumentId: 'RELIANCE', quantity: 20, costBasisPaise: 100000, currency: Currency.INR },
            ],
            expectedCash: [
                { accountId: 'a1', currency: Currency.INR, openingBalancePaise: 243500, expectedBalancePaise: 100000 },
                { accountId: 'a2', currency: Currency.INR, openingBalancePaise: 530000, expectedBalancePaise: 50000 },
                { accountId: 'a3', currency: Currency.INR, openingBalancePaise: 100000, expectedBalancePaise: 0 },
            ],
        });
        expect(report.status).toBe('reconciled');
        expect(report.findingCount).toBe(0);
    });

    it('reconciles a split through the snapshot and the holdings report when the action is supplied', () => {
        const h = household();
        const actions: readonly InvestmentCorporateAction[] = [
            {
                instrumentId: 'RELIANCE',
                kind: 'split',
                ratio: 2,
                date: new Date('2026-02-01T00:00:00.000Z'),
                recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            },
        ];
        const relianceTx = [
            tx('tx-r1', 'a3', 'RELIANCE', InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
            tx('tx-r2', 'a3', 'RELIANCE', InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 350, 5, 70),
        ];
        const positions = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: relianceTx,
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOfDate: AS_OF,
        });
        expect(positions).toHaveLength(1);
        // 10 @ ₹100 → 20 @ ₹50; sell 5 @ ₹70: cost 5 × ₹50 = ₹250,
        // realised ₹100; remaining 15 @ ₹50 = ₹750; value 15 × ₹60 = ₹900.
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.costBasis.amount).toBe(750);
        expect(positions[0]?.realizedGain.amount).toBe(100);
        expect(positions[0]?.marketValue?.amount).toBe(900);
        expect(positions[0]?.unrealizedGain?.amount).toBe(150);

        const snapshot = buildPortfolioSnapshot({
            currency: Currency.INR,
            asOf: AS_OF,
            members: h.members,
            institutions: h.institutions,
            accounts: h.familyAccounts,
            instruments: h.snapshotInstruments,
            positions,
            manualHoldings: [],
            cash: [{ accountId: 'a3', cashMinorUnits: 35000 }],
            transactions: relianceTx,
        });
        validatePortfolioSnapshot(snapshot);
        expect(snapshot.familyWealth.family.holdingsVerifiedValue.value).toBe(90000);
        expect(snapshot.familyWealth.performance.costBasisMinorUnits).toBe(75000);
        expect(snapshot.familyWealth.performance.realizedPnlMinorUnits).toBe(10000);
        expect(snapshot.familyWealth.performance.unrealizedPnlVerified.value).toBe(15000);

        const withActions = createInvestmentLedgerReconciliationReport({
            transactions: relianceTx,
            accounts: h.accounts,
            instruments: h.instruments,
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOf: AS_OF,
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedHoldings: [
                { accountId: 'a3', instrumentId: 'RELIANCE', quantity: 15, costBasisPaise: 75000, currency: Currency.INR },
            ],
            expectedCash: [
                { accountId: 'a3', currency: Currency.INR, openingBalancePaise: 100000, expectedBalancePaise: 35000 },
            ],
        });
        expect(withActions.status).toBe('reconciled');
        expect(withActions.findingCount).toBe(0);

        // Without the action the ledger is pre-split, so the same post-split
        // expectation is a quantity mismatch — the pass-through matters.
        const withoutActions = createInvestmentLedgerReconciliationReport({
            transactions: relianceTx,
            accounts: h.accounts,
            instruments: h.instruments,
            valuations: [valuation('RELIANCE', 60)],
            asOf: AS_OF,
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedHoldings: [
                { accountId: 'a3', instrumentId: 'RELIANCE', quantity: 15, costBasisPaise: 75000, currency: Currency.INR },
            ],
            expectedCash: [
                { accountId: 'a3', currency: Currency.INR, openingBalancePaise: 100000, expectedBalancePaise: 35000 },
            ],
        });
        expect(withoutActions.status).toBe('differences-found');
        expect(
            withoutActions.findings.some((finding) => finding.kind === 'quantity-mismatch'),
        ).toBe(true);
    });

    it('reconciles a bonus through the snapshot and the holdings report when the action is supplied', () => {
        const h = household();
        const actions: readonly InvestmentCorporateAction[] = [
            {
                instrumentId: 'RELIANCE',
                kind: 'bonus',
                ratio: 1,
                date: new Date('2026-02-01T00:00:00.000Z'),
                recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            },
        ];
        const relianceTx = [
            tx('tx-b1', 'a3', 'RELIANCE', InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
            tx('tx-b2', 'a3', 'RELIANCE', InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 700, 10, 70),
        ];
        const positions = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: relianceTx,
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOfDate: AS_OF,
        });
        expect(positions).toHaveLength(1);
        // 10 original + 10 bonus = 20 units in 2 lots; FIFO sells the
        // original 10 @ ₹100 (cost ₹1,000) for ₹700: realised −₹300.
        // Remaining 10 bonus units cost ₹0; value 10 × ₹60 = ₹600.
        expect(positions[0]?.quantity).toBe(10);
        expect(positions[0]?.openLotCount).toBe(1);
        expect(positions[0]?.costBasis.amount).toBe(0);
        expect(positions[0]?.realizedGain.amount).toBe(-300);
        expect(positions[0]?.marketValue?.amount).toBe(600);
        expect(positions[0]?.unrealizedGain?.amount).toBe(600);

        const snapshot = buildPortfolioSnapshot({
            currency: Currency.INR,
            asOf: AS_OF,
            members: h.members,
            institutions: h.institutions,
            accounts: h.familyAccounts,
            instruments: h.snapshotInstruments,
            positions,
            manualHoldings: [],
            cash: [{ accountId: 'a3', cashMinorUnits: 70000 }],
            transactions: relianceTx,
        });
        validatePortfolioSnapshot(snapshot);
        expect(snapshot.familyWealth.family.holdingsVerifiedValue.value).toBe(60000);
        expect(snapshot.familyWealth.performance.costBasisMinorUnits).toBe(0);
        expect(snapshot.familyWealth.performance.realizedPnlMinorUnits).toBe(-30000);
        expect(snapshot.familyWealth.performance.unrealizedPnlVerified.value).toBe(60000);

        const report = createInvestmentLedgerReconciliationReport({
            transactions: relianceTx,
            accounts: h.accounts,
            instruments: h.instruments,
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOf: AS_OF,
            generatedAt: GENERATED_AT,
            sourceName: SOURCE_NAME,
            expectedHoldings: [
                { accountId: 'a3', instrumentId: 'RELIANCE', quantity: 10, costBasisPaise: 0, currency: Currency.INR },
            ],
            expectedCash: [
                { accountId: 'a3', currency: Currency.INR, openingBalancePaise: 100000, expectedBalancePaise: 70000 },
            ],
        });
        expect(report.status).toBe('reconciled');
        expect(report.findingCount).toBe(0);
    });

    it('fails closed on a sub-paise cost basis from an odd-price split, and accepts the same split with no sale', () => {
        const h = household();
        const actions: readonly InvestmentCorporateAction[] = [
            {
                instrumentId: 'RELIANCE',
                kind: 'split',
                ratio: 2,
                date: new Date('2026-02-01T00:00:00.000Z'),
                recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            },
        ];
        const buy = tx('tx-o1', 'a3', 'RELIANCE', InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000.5, 10, 100.05);
        const sell = tx('tx-o2', 'a3', 'RELIANCE', InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 180, 3, 60);
        const positions = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: [buy, sell],
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOfDate: AS_OF,
        });
        // 10 @ ₹100.05 → 20 @ ₹50.025; sell 3 @ ₹60: FIFO cost
        // 3 × ₹50.025 = ₹150.075, realised ₹29.925; remaining 17 units cost
        // 17 × ₹50.025 = ₹850.425 — 85,042.5 paise, not a whole paise.
        expect(positions[0]?.quantity).toBe(17);
        expect(positions[0]?.costBasis.amount).toBeCloseTo(850.425, 9);
        expect(positions[0]?.realizedGain.amount).toBeCloseTo(29.925, 9);

        expect(() =>
            buildPortfolioSnapshot({
                currency: Currency.INR,
                asOf: AS_OF,
                members: h.members,
                institutions: h.institutions,
                accounts: h.familyAccounts,
                instruments: h.snapshotInstruments,
                positions,
                manualHoldings: [],
                cash: [{ accountId: 'a3', cashMinorUnits: 0 }],
                transactions: [buy, sell],
            }),
        ).toThrow(/not a whole number of paise/);

        // With no sale the split preserves the total cost exactly
        // (20 × ₹50.025 = ₹1,000.50), so the snapshot builds.
        const noSale = analyzeInvestmentLedger({
            accounts: h.accounts,
            instruments: h.instruments,
            transactions: [buy],
            valuations: [valuation('RELIANCE', 60)],
            corporateActions: actions,
            asOfDate: AS_OF,
        });
        expect(noSale[0]?.costBasis.amount).toBe(1000.5);
        const snapshot = buildPortfolioSnapshot({
            currency: Currency.INR,
            asOf: AS_OF,
            members: h.members,
            institutions: h.institutions,
            accounts: h.familyAccounts,
            instruments: h.snapshotInstruments,
            positions: noSale,
            manualHoldings: [],
            cash: [{ accountId: 'a3', cashMinorUnits: 0 }],
            transactions: [buy],
        });
        validatePortfolioSnapshot(snapshot);
        expect(snapshot.familyWealth.performance.costBasisMinorUnits).toBe(100050);
        expect(snapshot.familyWealth.family.holdingsVerifiedValue.value).toBe(120000);
    });
});
