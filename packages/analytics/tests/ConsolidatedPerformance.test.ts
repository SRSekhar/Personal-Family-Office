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

function makeAccount(currency: Currency = Currency.INR): {
    account: InvestmentAccount;
    accountId: string;
} {
    const id = Identifier.create();
    return {
        account: new InvestmentAccount(
            id, 'Brokerage', InvestmentAccountType.Brokerage, currency, 'Example Broker',
        ),
        accountId: id.toString(),
    };
}

function makeInstrument(name: string): {
    instrument: InvestmentInstrument;
    instrumentId: string;
} {
    const id = Identifier.create();
    return {
        instrument: new InvestmentInstrument(
            id, name, InvestmentType.Equity, Currency.INR,
            { symbol: name.toUpperCase(), exchange: 'NSE' },
        ),
        instrumentId: id.toString(),
    };
}

function makeTxn(options: {
    accountId: string;
    instrumentId: string;
    type: InvestmentTransactionType;
    date: string;
    cash: number;
    quantity?: number;
    unitPrice?: number;
    currency?: Currency;
}): InvestmentTransaction {
    const currency = options.currency ?? Currency.INR;
    return new InvestmentTransaction({
        id: Identifier.create(),
        accountId: options.accountId,
        instrumentId: options.instrumentId,
        type: options.type,
        date: new Date(options.date),
        recordedAt: new Date(options.date),
        cashAmount: new Money(options.cash, currency),
        ...(options.quantity === undefined ? {} : { quantity: options.quantity }),
        ...(options.unitPrice === undefined
            ? {}
            : { unitPrice: new Money(options.unitPrice, currency) }),
    });
}

function makeValuation(
    instrumentId: string, price: number, asOf: string,
): InvestmentValuationObservation {
    return {
        instrumentId,
        price: new Money(price, Currency.INR),
        asOf: new Date(asOf),
        recordedAt: new Date(asOf),
        sourceType: 'provider',
        sourceName: 'fixture',
    };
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
        expect(result.timeWeightedSubPeriods).toHaveLength(2);
        expect(result.timeWeightedSubPeriods[0]?.periodReturn).toBeCloseTo(0.1, 10);
        expect(result.timeWeightedSubPeriods[0]?.netExternalFlowPaise).toBe(50_000);
        expect(result.externalCashFlows.some((flow) => flow.kind === 'terminal-valuation')).toBe(true);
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

    it('decides cash-flow basis per account: one funded account does not flip an unfunded one', () => {
        // Review probe: funded account ₹1000 -> ₹1100 (+10%),
        // unfunded account ₹500 -> ₹500 (0%). True consolidated
        // return is ₹100 on ₹1500 = +6.67%, not +10%.
        const funded = makeAccount();
        const unfunded = makeAccount();
        const rising = makeInstrument('Rising');
        const flat = makeInstrument('Flat');
        const result = analyzeConsolidatedPerformance({
            accounts: [funded.account, unfunded.account],
            instruments: [rising.instrument, flat.instrument],
            transactions: [
                makeTxn({
                    accountId: funded.accountId, instrumentId: '',
                    type: InvestmentTransactionType.Deposit,
                    date: '2024-01-01T00:00:00Z', cash: 1000,
                }),
                makeTxn({
                    accountId: funded.accountId, instrumentId: rising.instrumentId,
                    type: InvestmentTransactionType.Purchase,
                    date: '2024-01-01T00:00:00Z', cash: -1000, quantity: 10, unitPrice: 100,
                }),
                makeTxn({
                    accountId: unfunded.accountId, instrumentId: flat.instrumentId,
                    type: InvestmentTransactionType.Purchase,
                    date: '2024-01-01T00:00:00Z', cash: -500, quantity: 5, unitPrice: 100,
                }),
            ],
            valuations: [
                makeValuation(rising.instrumentId, 110, '2025-01-01T00:00:00Z'),
                makeValuation(flat.instrumentId, 100, '2025-01-01T00:00:00Z'),
            ],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(result.cashFlowBasis).toBe('mixed');
        expect(result.investedPaise).toBe(150_000);
        expect(result.withdrawnPaise).toBe(0);
        expect(result.cashBalancePaise).toBe(0);
        expect(result.currentValuePaise).toBe(160_000);
        expect(result.absoluteReturn.value).toBeCloseTo(100 / 1500, 10);
        expect(result.xirr.value as number).toBeGreaterThan(0.06);
        expect(result.xirr.value as number).toBeLessThan(0.07);
        expect(result.warnings.map((warning) => warning.kind)).toEqual(['unfunded-account']);
        expect(result.warnings[0]?.message).toContain(unfunded.accountId);
    });

    it('counts a corporate-action dividend exactly once on transaction basis', () => {
        // Buy 10 @ ₹100; ₹5/share dividend (₹50 total) and the
        // price falls to ₹95: holdings ₹950 + ₹50 received = 0%.
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(95, '2025-01-01T00:00:00Z')],
            corporateActions: [{
                instrumentId: f.instrumentId,
                kind: 'dividend',
                amountPerShareMinorUnits: 500,
                date: new Date('2024-06-01T00:00:00Z'),
                recordedAt: new Date('2024-06-01T00:00:00Z'),
                eventId: 'event-dividend-1',
                evidenceId: 'evidence-dividend-1',
            }],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(result.cashFlowBasis).toBe('transaction');
        expect(result.dividendIncomePaise).toBe(5_000);
        expect(result.withdrawnPaise).toBe(5_000);
        expect(result.cashBalancePaise).toBeNull();
        expect(result.currentValuePaise).toBe(95_000);
        expect(result.absoluteReturn.value).toBeCloseTo(0, 10);
        expect(result.xirr.value as number).toBeCloseTo(0, 6);
        expect(result.warnings).toEqual([]);
        expect(result.externalCashFlows).toContainEqual({
            date: '2024-06-01T00:00:00.000Z', amountPaise: 5_000, kind: 'receipt',
        });
    });

    it('counts a corporate-action dividend exactly once in funded cash', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 1000, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(95, '2025-01-01T00:00:00Z')],
            corporateActions: [{
                instrumentId: f.instrumentId,
                kind: 'dividend',
                amountPerShareMinorUnits: 500,
                date: new Date('2024-06-01T00:00:00Z'),
                recordedAt: new Date('2024-06-01T00:00:00Z'),
                eventId: 'event-dividend-1',
                evidenceId: 'evidence-dividend-1',
            }],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(result.cashFlowBasis).toBe('account-funding');
        expect(result.dividendIncomePaise).toBe(5_000);
        // In terminal cash once — not also a receipt.
        expect(result.cashBalancePaise).toBe(5_000);
        expect(result.withdrawnPaise).toBe(0);
        expect(result.absoluteReturn.value).toBeCloseTo(0, 10);
        expect(result.warnings).toEqual([]);
    });

    it('surfaces dividend double-count and unapplied corporate-action warnings', () => {
        const f = fixture();
        const ledgerDividend = f.txn(
            InvestmentTransactionType.Dividend, '2024-06-20T00:00:00Z', 50,
        );
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
                ledgerDividend,
            ],
            valuations: [f.valuation(95, '2025-01-01T00:00:00Z')],
            corporateActions: [{
                instrumentId: f.instrumentId,
                kind: 'dividend',
                amountPerShareMinorUnits: 500,
                date: new Date('2024-06-01T00:00:00Z'),
                recordedAt: new Date('2024-06-01T00:00:00Z'),
                eventId: 'event-dividend-1',
                evidenceId: 'evidence-dividend-1',
            }],
            unappliedCorporateActions: [{
                eventId: 'event-rights-1',
                evidenceId: 'evidence-rights-1',
                instrumentId: f.instrumentId,
                type: 'rights',
                effectiveAt: '2024-07-01T00:00:00.000Z',
                reason: 'Rights economics are not modelled (CORP-006).',
            }],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        // Both dividend records remain included (ledger contract);
        // the warning, not silent absorption, is the remedy.
        expect(result.dividendIncomePaise).toBe(10_000);
        expect(result.withdrawnPaise).toBe(10_000);
        const doubleCount = result.warnings.find(
            (warning) => warning.kind === 'possible-dividend-double-count',
        );
        expect(doubleCount).toMatchObject({
            accountId: f.accountId,
            instrumentId: f.instrumentId,
            eventId: 'event-dividend-1',
            transactionId: ledgerDividend.id.toString(),
            amountPaise: 5_000,
        });
        expect(doubleCount?.message).toContain('remove one record');
        const unapplied = result.warnings.find(
            (warning) => warning.kind === 'unapplied-corporate-action',
        );
        expect(unapplied).toMatchObject({
            instrumentId: f.instrumentId,
            eventId: 'event-rights-1',
        });
        expect(unapplied?.message).toContain('CORP-006');
    });

    it('refuses returns when a funded account spent beyond recorded funding', () => {
        const f = fixture();
        const underfunded = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 100, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-02T00:00:00Z', -200, 2, 100),
            ],
            valuations: [f.valuation(110, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(underfunded.cashBalancePaise).toBe(-10_000);
        expect(underfunded.absoluteReturn.value).toBeNull();
        expect(underfunded.xirr.value).toBeNull();
        expect(underfunded.absoluteReturn.unavailableReason).toContain('contributions are understated');
        expect(underfunded.warnings).toContainEqual(expect.objectContaining({
            kind: 'negative-funded-cash',
            accountId: f.accountId,
            amountPaise: 10_000,
        }));

        // A withdrawal that takes cash negative is an
        // over-withdrawal: deposits covered the purchase, so the
        // return identity still holds and the figure is formed —
        // but it is flagged, never silently clean.
        const withdrawn = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 1000, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-02T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Withdrawal, '2024-06-01T00:00:00Z', -50, undefined, undefined, ''),
            ],
            valuations: [f.valuation(110, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(withdrawn.cashBalancePaise).toBe(-5_000);
        expect(withdrawn.absoluteReturn.value).toBeCloseTo(0.1, 10);
        expect(withdrawn.warnings).toContainEqual(expect.objectContaining({
            kind: 'negative-funded-cash',
            accountId: f.accountId,
            amountPaise: 5_000,
        }));
        expect(withdrawn.warnings[0]?.message).toContain('over-withdrawn');
    });

    it('flags over-withdrawal and refuses returns on a negative terminal value', () => {
        // Audit probe: deposit 1000, buy 1000, sell 1000, withdraw
        // 1500. Cash is -500 and terminal value -500: impossible
        // records must not produce a clean 0% absolute return or a
        // negative terminal-valuation flow.
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 1000, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-02T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Sale, '2024-06-01T00:00:00Z', 1000, 10, 100),
                f.txn(InvestmentTransactionType.Withdrawal, '2024-07-01T00:00:00Z', -1500, undefined, undefined, ''),
            ],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        });
        expect(result.cashBalancePaise).toBe(-50_000);
        expect(result.absoluteReturn.value).toBeNull();
        expect(result.xirr.value).toBeNull();
        expect(result.absoluteReturn.unavailableReason).toContain('Terminal value is negative');
        expect(result.warnings).toContainEqual(expect.objectContaining({
            kind: 'negative-funded-cash',
            accountId: f.accountId,
            amountPaise: 50_000,
        }));
        expect(result.externalCashFlows.some((flow) => flow.kind === 'terminal-valuation')).toBe(false);
        expect(result.externalCashFlows.every((flow) => flow.kind !== 'terminal-valuation' || flow.amountPaise > 0)).toBe(true);
    });

    it('solves XIRR for dividend reinvestment and warns absolute return may be diluted', () => {
        // Hand-derived ACT/365 years: -1000, +100 dividend, -100
        // reinvested, terminal 11 shares x 120 = 1320. At 10%:
        // -1000*1.331 + 100*1.21 - 100*1.1 + 1320 = 0, unique root.
        // Absolute return counts the reinvested 100 as fresh
        // money: (100 + 1320 - 1100) / 1100, with a warning.
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2021-01-01T00:00:00Z', -1000, 10, 100),
                f.txn(InvestmentTransactionType.Dividend, '2022-01-01T00:00:00Z', 100),
                f.txn(InvestmentTransactionType.Purchase, '2023-01-01T00:00:00Z', -100, 1, 100),
            ],
            valuations: [f.valuation(120, '2024-01-01T00:00:00Z')],
            asOfDate: new Date('2024-01-01T00:00:00Z'),
        });
        expect(result.cashFlowBasis).toBe('transaction');
        expect(result.xirr.value).toBeCloseTo(0.1, 9);
        expect(result.absoluteReturn.value).toBeCloseTo(320 / 1100, 12);
        expect(result.warnings).toContainEqual(expect.objectContaining({
            kind: 'reinvested-receipts',
            accountId: f.accountId,
            amountPaise: 10_000,
        }));
    });

    it('refuses a foreign-currency flow even when it has no position', () => {
        const f = fixture();
        const usd = makeAccount(Currency.USD);
        expect(() => analyzeConsolidatedPerformance({
            accounts: [f.account, usd.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
                makeTxn({
                    accountId: usd.accountId, instrumentId: '',
                    type: InvestmentTransactionType.Deposit,
                    date: '2024-01-01T00:00:00Z', cash: 100, currency: Currency.USD,
                }),
            ],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
        })).toThrow(/single currency \(found INR, USD\)/);
    });

    it('refuses an impossible time-weighted sub-period below -100%', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            historicalSnapshots: [
                { date: new Date('2024-01-01T00:00:00Z'), valuePaise: 100_000, netExternalFlowPaise: 100_000 },
                // Ending value 0 after a 50k contribution implies a
                // -150% sub-period: inconsistent snapshots/flows.
                { date: new Date('2025-01-01T00:00:00Z'), valuePaise: 0, netExternalFlowPaise: 50_000 },
            ],
        });
        expect(result.timeWeightedReturn.value).toBeNull();
        expect(result.timeWeightedReturn.unavailableReason).toContain('below -100%');
    });
});

describe('rights cash + TWR look-ahead (QA calc audit)', () => {
    it('counts rights subscription as contribution and renunciation as receipt (transaction basis)', () => {
        const f = fixture();
        // Buy 10 @100. Rights 1-for-1 record 2024-02-01, allotment
        // 2024-03-01: exercise 6 @50 (pay 300), renounce 4 for 40.
        // Holdings 16 @100 = 1600 terminal. Contributions 1000+300,
        // receipts 40, absolute (40+1600-1300)/1300.
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            corporateActions: [{
                instrumentId: f.instrumentId,
                kind: 'rights',
                ratio: 1,
                accountId: f.accountId,
                exercisedQuantity: 6,
                subscriptionPriceMinorUnits: 5000,
                renouncedQuantity: 4,
                renouncedProceedsMinorUnits: 4000,
                recordDate: new Date('2024-02-01T00:00:00Z'),
                date: new Date('2024-03-01T00:00:00Z'),
                recordedAt: new Date('2024-03-01T00:00:00Z'),
                eventId: 'rights-qa-1',
            }],
        });
        expect(result.investedPaise).toBe(130_000);
        expect(result.withdrawnPaise).toBe(4_000);
        expect(result.currentValuePaise).toBe(160_000);
        expect(result.absoluteReturn.value).toBeCloseTo((4_000 + 160_000 - 130_000) / 130_000, 10);
    });

    it('deducts rights subscription from funded cash and credits renunciation proceeds', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Deposit, '2024-01-01T00:00:00Z', 2000, undefined, undefined, ''),
                f.txn(InvestmentTransactionType.Purchase, '2024-01-02T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            corporateActions: [{
                instrumentId: f.instrumentId,
                kind: 'rights',
                ratio: 1,
                accountId: f.accountId,
                exercisedQuantity: 6,
                subscriptionPriceMinorUnits: 5000,
                renouncedQuantity: 4,
                renouncedProceedsMinorUnits: 4000,
                recordDate: new Date('2024-02-01T00:00:00Z'),
                date: new Date('2024-03-01T00:00:00Z'),
                recordedAt: new Date('2024-03-01T00:00:00Z'),
                eventId: 'rights-qa-2',
            }],
        });
        // Cash: 2000 - 1000 - 300 + 40 = 740.
        expect(result.cashBalancePaise).toBe(74_000);
        expect(result.investedPaise).toBe(200_000);
    });

    it('refuses time-weighted return from a snapshot after the as-of date', () => {
        const f = fixture();
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100)],
            valuations: [f.valuation(100, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            historicalSnapshots: [
                { date: new Date('2024-01-01T00:00:00Z'), valuePaise: 100_000, netExternalFlowPaise: 100_000 },
                { date: new Date('2026-01-01T00:00:00Z'), valuePaise: 200_000, netExternalFlowPaise: 0 },
            ],
        });
        expect(result.timeWeightedReturn.value).toBeNull();
        expect(result.timeWeightedReturn.unavailableReason).toContain('after the as-of date');
    });
});

describe('snapshot dates at scale (Wave H3)', () => {
    it('returns one snapshot per requested date, duplicates included and equal', () => {
        const f = fixture();
        const duplicate = new Date('2024-06-01T00:00:00Z');
        const result = analyzeConsolidatedPerformance({
            accounts: [f.account],
            instruments: [f.instrument],
            transactions: [
                f.txn(InvestmentTransactionType.Purchase, '2024-01-01T00:00:00Z', -1000, 10, 100),
            ],
            valuations: [f.valuation(120, '2025-01-01T00:00:00Z')],
            asOfDate: new Date('2025-01-01T00:00:00Z'),
            snapshotDates: [duplicate, new Date('2024-06-01T00:00:00Z'), new Date('2024-03-01T00:00:00Z')],
        });
        expect(result.snapshots).toHaveLength(3);
        expect(result.snapshots[0]?.asOfDate).toBe('2024-03-01T00:00:00.000Z');
        expect(result.snapshots[1]).toEqual(result.snapshots[2]);
        expect(result.snapshots[1]).not.toBe(result.snapshots[2]);
        expect(result.snapshots[1]?.costBasisPaise).toBe(100_000);
    });
});
