import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { buildPortfolioSnapshot, type PortfolioSnapshot } from '@pfo/analytics';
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
    createPortfolioSnapshotReport,
    renderPortfolioSnapshotReportHtml,
    validatePortfolioSnapshotReport,
} from '../src/index.js';

// Small hand-computed snapshot: one member, two accounts, one ledger
// position (INFY 10 @ ₹100, value ₹1,200, dividends ₹50), one verified
// PPF manual holding (₹3,000), cash ₹1,000, home loan ₹5,000.
// Verified net worth = ₹1,200 + ₹3,000 + ₹1,000 − ₹5,000 = ₹200.
// Category verified: equity ₹1,200, debt ₹3,000, cash ₹1,000 (total ₹5,200).
// Institution verified: broker ₹2,200, bank ₹3,000 (total ₹5,200).
function snapshot(): PortfolioSnapshot {
    const asOf = new Date('2026-11-30T00:00:00.000Z');
    return buildPortfolioSnapshot({
        currency: Currency.INR,
        asOf,
        members: [new FamilyMember(Identifier.create('m1'), 'Self', 'self')],
        institutions: [
            new FamilyInstitution(Identifier.create('i1'), 'Example Broker', 'broker'),
            new FamilyInstitution(Identifier.create('i2'), 'Example Bank', 'bank'),
        ],
        accounts: [
            new FamilyAccount(Identifier.create('a1'), 'Brokerage', {
                memberId: 'm1',
                institutionId: 'i1',
                type: InvestmentAccountType.Brokerage,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
            new FamilyAccount(Identifier.create('a2'), 'Fixed Deposit', {
                memberId: 'm1',
                institutionId: 'i2',
                type: InvestmentAccountType.FixedDeposit,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
        ],
        instruments: [
            {
                instrumentId: 'INFY',
                instrumentName: 'Infosys',
                type: InvestmentType.Equity,
                currency: Currency.INR,
            },
        ],
        positions: [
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
        ],
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('ppf-1'), {
                memberId: 'm1',
                accountId: 'a2',
                assetClass: 'ppf',
                description: 'SBI PPF',
                valueMinorUnits: 300000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
                valuationSource: 'SBI PPF passbook 2026-11-15',
                asOf: new Date('2026-11-15T00:00:00.000Z'),
                recordedAt: new Date('2026-11-15T00:00:00.000Z'),
            }),
        ],
        cash: [
            { accountId: 'a1', cashMinorUnits: 100000 },
            { accountId: 'a2', cashMinorUnits: 0 },
        ],
        liabilities: [
            {
                memberId: 'm1',
                description: 'Home loan',
                amountMinorUnits: 500000,
                basis: 'verified' as const,
            },
        ],
        transactions: [
            new InvestmentTransaction({
                id: Identifier.create('tx-1'),
                accountId: 'a1',
                instrumentId: 'INFY',
                type: InvestmentTransactionType.Purchase,
                date: new Date('2026-01-05T00:00:00.000Z'),
                recordedAt: new Date('2026-01-05T00:00:00.000Z'),
                cashAmount: new Money(-1000, Currency.INR),
                quantity: 10,
                unitPrice: new Money(100, Currency.INR),
            }),
            new InvestmentTransaction({
                id: Identifier.create('tx-2'),
                accountId: 'a1',
                instrumentId: 'INFY',
                type: InvestmentTransactionType.Dividend,
                date: new Date('2026-04-15T00:00:00.000Z'),
                recordedAt: new Date('2026-04-15T00:00:00.000Z'),
                cashAmount: new Money(50, Currency.INR),
            }),
        ],
        history: [
            { asOf: new Date('2026-06-30T00:00:00.000Z'), verifiedNetWorthMinorUnits: 10000 },
        ],
    });
}

describe('createPortfolioSnapshotReport', () => {
    it('creates and renders a report with the snapshot figures', () => {
        const report = createPortfolioSnapshotReport({
            snapshot: snapshot(),
            generatedAt: new Date('2026-12-01T00:00:00.000Z'),
        });
        validatePortfolioSnapshotReport(report);
        expect(report.schemaVersion).toBe(1);
        expect(report.snapshot.familyWealth.family.netWorthVerified.value).toBe(20000);
        expect(report.snapshot.categoryAllocationVerified?.totalValueMinorUnits).toBe(520000);
        expect(report.snapshot.institutionAllocationVerified?.totalValueMinorUnits).toBe(520000);

        const html = renderPortfolioSnapshotReportHtml(report);
        expect(html).not.toContain('<script');
        expect(html).toContain('INR 200.00');
        expect(html).toContain('Investment-category allocation (verified values only)');
        expect(html).toContain('Institution-wise allocation (verified values only)');
        expect(html).toContain('Dividend and interest history');
        expect(html).toContain('Transaction history');
        expect(html).toContain('Performance history');
        expect(html).toContain('2026-04');
        expect(html).toContain('Infosys');
        // Methodology note: bonus zero-cost basis is the
        // owner-confirmed rule 2A, not an assumption.
        expect(html).toContain('Methodology');
        expect(html).toContain('zero cost basis (owner-confirmed rule 2A');
        expect(html).toContain('not an assumption');
    });

    it('refuses a snapshot whose category total was tampered with', () => {
        const report = createPortfolioSnapshotReport({
            snapshot: snapshot(),
            generatedAt: new Date('2026-12-01T00:00:00.000Z'),
        });
        const tampered = {
            ...report,
            snapshot: {
                ...report.snapshot,
                categoryAllocationVerified: {
                    ...(report.snapshot.categoryAllocationVerified as object),
                    totalValueMinorUnits: 999999,
                },
            },
        };
        expect(() => {
            validatePortfolioSnapshotReport(tampered);
        }).toThrow(/row values must sum to the allocation total/);
        expect(() => {
            renderPortfolioSnapshotReportHtml(tampered);
        }).toThrow(/row values must sum to the allocation total/);
    });

    it('refuses an unsupported schema version', () => {
        const report = createPortfolioSnapshotReport({
            snapshot: snapshot(),
            generatedAt: new Date('2026-12-01T00:00:00.000Z'),
        });
        expect(() => {
            validatePortfolioSnapshotReport({ ...report, schemaVersion: 99 });
        }).toThrow(/Unsupported portfolio snapshot report schema version/);
    });
});
