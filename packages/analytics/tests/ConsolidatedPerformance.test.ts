import { describe, expect, it } from 'vitest';
import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
} from '@pfo/models';

import { analyzeConsolidatedPerformance } from '../src/ConsolidatedPerformance.js';
import type { InvestmentValuationObservation } from '../src/InvestmentLedgerAnalysis.js';

function fixture(): {
    account: InvestmentAccount;
    instrument: InvestmentInstrument;
    accountId: string;
    instrumentId: string;
    txn: (type: InvestmentTransactionType, date: string, cash: number, quantity?: number, unitPrice?: number, instrumentOverride?: string) => InvestmentTransaction;
    valuation: (price: number, asOf: string, sourceType?: 'manual' | 'provider') => InvestmentValuationObservation;
} {
    const accountId = Identifier.create();
    const instrumentId = Identifier.create();
    const account = new InvestmentAccount(
        accountId, 'Brokerage', InvestmentAccountType.Brokerage, Currency.INR, 'Example Broker',
    );
    const instrument = new InvestmentInstrument(
        instrumentId, 'Example Equity', InvestmentType.Equity, Currency.INR,
        { symbol: 'EXAMPLE', exchange: 'NSE' },
    );
    const txn = (
        type: InvestmentTransactionType, date: string, cash: number,
        quantity?: number, unitPrice?: number, instrumentOverride?: string,
    ): InvestmentTransaction => new InvestmentTransaction({
        id: Identifier.create(),
        accountId: accountId.toString(),
        instrumentId: instrumentOverride ?? instrumentId.toString(),
        type,
        date: new Date(date),
        recordedAt: new Date(date),
        cashAmount: new Money(cash, Currency.INR),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPrice === undefined ? {} : { unitPrice: new Money(unitPrice, Currency.INR) }),
    });
    const valuation = (
        price: number, asOf: string, sourceType: 'manual' | 'provider' = 'provider',
    ): InvestmentValuationObservation => ({
        instrumentId: instrumentId.toString(),
        price: new Money(price, Currency.INR),
        asOf: new Date(asOf),
        recordedAt: new Date(asOf),
        sourceType,
        sourceName: 'fixture',
    });
    return { account, instrument, accountId: accountId.toString(), instrumentId: instrumentId.toString(), txn, valuation };
}

describe('analyzeConsolidatedPerformance', () => {
    it('consolidates invested/current/realized/unrealized and returns in paise', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2023-01-01T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Sale, '2024-01-01T00:00:00Z', 700, 5, 140),
                f.txn(InvestmentTransactionType.Dividend, '2024-06-01T00:00:00Z', 50),
            ],
            valuations: [f.valuation(120, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            assetClassByInstrumentId: { [f.instrumentId]: 'Equity' },
            snapshotDates: [new Date('2023-06-01T00:00:00Z')],
        });
        expect(result.cashFlowBasis).toBe('transaction');
        expect(result.investedPaise).toBe(100_000);
        expect(result.withdrawnPaise).toBe(75_000);
        expect(result.currentValuePaise).toBe(60_000);
        expect(result.realizedGainPaise).toBe(20_000);
        expect(result.unrealizedGainPaise).toBe(10_000);
        expect(result.dividendIncomePaise).toBe(5_000);
        expect(result.absoluteReturn.value).toBeCloseTo(0.35, 10);
        expect(result.xirr.value).not.toBeNull();
        expect(result.xirr.value as number).toBeGreaterThan(0.1);
        expect(result.xirr.value as number).toBeLessThan(0.3);
        expect(result.valuationQuality).toBe('actual');
        expect(result.byAssetClass[0]?.key).toBe('Equity');
        expect(result.byInstrument[0]?.currentValuePaise).toBe(60_000);
        expect(result.byAccount[0]?.realizedGainPaise).toBe(20_000);
        // Reproducible snapshot before the sale: 10 units, no valuation yet.
        expect(result.snapshots[0]?.costBasisPaise).toBe(100_000);
        expect(result.snapshots[0]?.currentValuePaise).toBeNull();
        expect(result.snapshots[0]?.valuationQuality).toBe('unavailable');
        expect(result.timeWeightedReturn.value).toBeNull();
        expect(result.timeWeightedReturn.unavailableReason).toContain('snapshots');
    });

    it('uses account-funding basis when deposits exist and includes cash in terminal value', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 2000, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-02T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(110, '2025-01-01T00:00:00Z', 'manual')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(result.cashFlowBasis).toBe('account-funding');
        expect(result.investedPaise).toBe(200_000);
        expect(result.cashBalancePaise).toBe(100_000);
        expect(result.currentValuePaise).toBe(110_000);
        // Terminal 2100 on 2000 contributed = 5% absolute.
        expect(result.absoluteReturn.value).toBeCloseTo(0.05, 10);
        expect(result.valuationQuality).toBe('estimated');
        expect(result.byAssetClass[0]?.key).toBe('unclassified');
    });

    it('labels stale valuations and refuses returns when a position is unvalued', () => {
        const f = fixture();
        const stale = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [f.valuation(100, '2024-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(stale.valuationQuality).toBe('stale');

        const unvalued = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(unvalued.currentValuePaise).toBeNull();
        expect(unvalued.unrealizedGainPaise).toBeNull();
        expect(unvalued.absoluteReturn.value).toBeNull();
        expect(unvalued.xirr.unavailableReason).toContain('partial total');
        expect(unvalued.valuationQuality).toBe('unavailable');
    });

    it('chains time-weighted return removing external flows', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            historicalSnapshots: [
                { date: new Date('2024-01-01T00:00:00Z'), valuePaise: 100_000, netExternalFlowPaise: 100_000 },
                // +10% then a 50k contribution at period end: 110k + 50k.
                { date: new Date('2024-07-01T00:00:00Z'), valuePaise: 160_000, netExternalFlowPaise: 50_000 },
                // -10% with no flows: 144k.
                { date: new Date('2025-01-01T00:00:00Z'), valuePaise: 144_000, netExternalFlowPaise: 0 },
            ],
        });
        expect(result.timeWeightedReturn.value).toBeCloseTo(1.1 * 0.9 - 1, 10);
    });

    it('reports SIP-style contribution cadence descriptively', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Purchase, '2024-02-01T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Purchase, '2024-03-01T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(100, '2024-03-02T00:00:00Z')],
            asOfDate: new Date('2024-03-02T00:00:00Z'),
        });
        expect(result.contributionCadence).toEqual({
            contributionCount: 3,
            distinctContributionMonths: 3,
            averageMonthlyContributionPaise: 100_000,
        });
        expect(result.absoluteReturn.value).toBeCloseTo(0, 10);
    });
});
