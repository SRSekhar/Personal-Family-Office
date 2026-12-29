import { describe, expect, it } from 'vitest';
import { Identifier } from '@pfo/core';
import { Currency, InvestmentTransaction, InvestmentTransactionType, Money } from '../src/index.js';

describe('investment timestamp ownership', () => {
    it('isolates all three ledger clocks from input, getter and spread mutations', () => {
        const input = {
            id: Identifier.create(), accountId: 'a', instrumentId: 'i',
            type: InvestmentTransactionType.Dividend, cashAmount: new Money(10, Currency.INR),
            date: new Date('2025-01-01T00:00:00Z'), recordedAt: new Date('2025-01-02T00:00:00Z'),
            cashAccountId: 'cash', cashAccountLinkedAt: new Date('2025-01-03T00:00:00Z'),
        };
        const tx = new InvestmentTransaction(input);
        expect(Object.keys(tx).slice(4, 9)).toEqual([
            'cashAmount', 'date', 'recordedAt', 'cashAccountId', 'cashAccountLinkedAt',
        ]);
        const json = JSON.stringify(tx);
        const copy = { ...input, date: tx.date, recordedAt: tx.recordedAt, cashAccountLinkedAt: tx.cashAccountLinkedAt };
        for (const key of ['date', 'recordedAt', 'cashAccountLinkedAt'] as const) {
            const expected = input[key].getTime();
            input[key].setTime(0);
            tx[key]?.setTime(1);
            copy[key]?.setTime(2);
            expect(copy[key]?.getTime()).toBe(2);
            expect(tx[key]?.getTime()).toBe(expected);
        }
        expect(JSON.stringify(tx)).toBe(json);
        expect(Object.getOwnPropertyDescriptor(tx, 'date')?.enumerable).toBe(true);
    });
});
