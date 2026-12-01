import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { Currency, InvestmentTransactionType, Money } from '../src/index.js';
import { InvestmentTransaction } from '../src/investments/InvestmentTransaction.js';
import {
    summarizeLedgerUnifiedTransactions,
    unifiedTransactionFromCashMovement,
    unifiedTransactionFromInvestmentTransaction,
    unifiedTransactionsFromCashMovements,
    unifiedTransactionsFromInvestmentLedger,
    validateLedgerUnifiedTransaction,
} from '../src/investments/LedgerUnifiedTransaction.js';

function purchase(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        cashAccountId: 'cash-1',
        externalReference: 'ORD-1',
    });
}

function dividend(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        cashAccountId: 'cash-1',
    });
}

describe('unifiedTransactionFromInvestmentTransaction', () => {
    it('projects an investment event to integer paise with its source', () => {
        const view = unifiedTransactionFromInvestmentTransaction(purchase('tx-1'));
        expect(view).toMatchObject({
            id: 'tx-1',
            source: 'investment-ledger',
            accountId: 'account-1',
            cashAccountId: 'cash-1',
            instrumentId: 'instrument-1',
            kind: 'Purchase',
            cashAmountPaise: -100_000,
            currency: 'INR',
            date: '2026-01-15',
            recordedAt: '2026-01-15T00:00:00.000Z',
            externalReference: 'ORD-1',
        });
    });
});

describe('unifiedTransactionFromCashMovement', () => {
    it('signs cash by direction and refuses an unknown currency account', () => {
        const movement = {
            id: 'cm-1',
            cashAccountId: 'cash-1',
            direction: 'in' as const,
            amountPaise: 50_000,
            kind: 'dividend',
            occurredAt: '2026-02-01',
            source: 'Synthetic bank statement',
            sourceRecordId: 'STMT-1',
            importedAt: '2026-02-02T00:00:00.000Z',
        };
        expect(unifiedTransactionFromCashMovement(movement, Currency.INR)).toMatchObject({
            source: 'cash-movement',
            accountId: 'cash-1',
            cashAmountPaise: 50_000,
            sourceRecordId: 'STMT-1',
        });
        expect(
            unifiedTransactionFromCashMovement({ ...movement, direction: 'out' }, Currency.INR)
                .cashAmountPaise,
        ).toBe(-50_000);
        expect(() => unifiedTransactionsFromCashMovements([movement], new Map())).toThrow(
            'has no known currency',
        );
    });
});

describe('unifiedTransactionsFromInvestmentLedger', () => {
    it('sorts by date, then recordedAt, then id', () => {
        const views = unifiedTransactionsFromInvestmentLedger([dividend('tx-2'), purchase('tx-1')]);
        expect(views.map((view) => view.id)).toEqual(['tx-1', 'tx-2']);
    });
});

describe('summarizeLedgerUnifiedTransactions', () => {
    it('sums in, out and net per account without double-counting a settlement', () => {
        const views = [
            ...unifiedTransactionsFromInvestmentLedger([purchase('tx-1'), dividend('tx-2')]),
            unifiedTransactionFromCashMovement(
                {
                    id: 'cm-1',
                    cashAccountId: 'cash-1',
                    direction: 'out',
                    amountPaise: 100_000,
                    kind: 'trade-settlement',
                    occurredAt: '2026-01-15',
                    source: 'Synthetic bank statement',
                    sourceRecordId: 'tx-1',
                    importedAt: '2026-01-15T00:00:00.000Z',
                },
                Currency.INR,
            ),
        ];
        const summaries = summarizeLedgerUnifiedTransactions(views);
        expect(summaries).toEqual([
            {
                accountId: 'account-1',
                currency: 'INR',
                transactionCount: 2,
                inPaise: 25_000,
                outPaise: 100_000,
                netPaise: -75_000,
            },
            {
                accountId: 'cash-1',
                currency: 'INR',
                transactionCount: 1,
                inPaise: 0,
                outPaise: 100_000,
                netPaise: -100_000,
            },
        ]);
        // The settlement cash movement and the purchase are separate
        // source records; summing by source keeps them distinct.
        const bySource = new Map<string, number>();
        for (const view of views) {
            bySource.set(view.source, (bySource.get(view.source) ?? 0) + view.cashAmountPaise);
        }
        expect(bySource.get('investment-ledger')).toBe(-75_000);
        expect(bySource.get('cash-movement')).toBe(-100_000);
    });
});

describe('validateLedgerUnifiedTransaction', () => {
    it('refuses a purchase with a positive amount and a cash view with an instrument', () => {
        const view = unifiedTransactionFromInvestmentTransaction(purchase('tx-1'));
        expect(() => {
            validateLedgerUnifiedTransaction({ ...view, cashAmountPaise: 100_000 });
        }).toThrow('must be negative');
        const cash = unifiedTransactionFromCashMovement(
            {
                id: 'cm-1',
                cashAccountId: 'cash-1',
                direction: 'in',
                amountPaise: 1,
                kind: 'deposit',
                occurredAt: '2026-01-01',
                source: 'Synthetic bank statement',
                sourceRecordId: null,
                importedAt: '2026-01-01T00:00:00.000Z',
            },
            Currency.INR,
        );
        expect(() => {
            validateLedgerUnifiedTransaction({ ...cash, instrumentId: 'instrument-1' });
        }).toThrow('must not carry an instrumentId');
    });
});
