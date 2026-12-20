import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { Currency, InvestmentTransaction, InvestmentTransactionType, Money } from '@pfo/models';
import {
    compareStatementToLedger,
    parseStatementLedgerComparison,
    renderStatementLedgerComparisonCsv,
    renderStatementLedgerComparisonHtml,
    serializeStatementLedgerComparison,
    validateStatementLedgerComparison,
    type StatementLedgerComparisonData,
} from '../src/StatementLedgerComparison.js';

function purchase(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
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
        externalReference: 'ORD-1',
        ...overrides,
    });
}

function dividend(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        externalReference: 'DIV-1',
        ...overrides,
    });
}

const windowStart = new Date('2026-01-01T00:00:00.000Z');
const windowEnd = new Date('2026-02-28T23:59:59.999Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');
const sourceName = 'Synthetic statement comparison';

describe('compareStatementToLedger', () => {
    it('reports matched when every statement row is in the ledger for the same amount', () => {
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1'), dividend('stmt-2')],
            ledgerTransactions: [purchase('tx-1'), dividend('tx-2')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.statementCount).toBe(2);
        expect(data.ledgerInScopeCount).toBe(2);
        expect(data.matchedCount).toBe(2);
        expect(data.findingCount).toBe(0);
        expect(data.rows.map((row) => row.kind)).toEqual(['matched', 'matched']);
    });

    it('matches by identical business fields when the statement id differs and no reference exists', () => {
        const statement = purchase('stmt-1', { externalReference: undefined });
        const ledger = purchase('tx-1', { externalReference: undefined });
        const data = compareStatementToLedger({
            statementTransactions: [statement],
            ledgerTransactions: [ledger],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.matchedCount).toBe(1);
        expect(data.rows[0]?.ledgerTransactionId).toBe('tx-1');
    });

    it('identifies a statement row missing from the ledger', () => {
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1'), dividend('stmt-2')],
            ledgerTransactions: [purchase('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('differences-found');
        expect(data.missingCount).toBe(1);
        expect(data.rows[1]).toMatchObject({
            kind: 'missing-from-ledger',
            statementTransactionId: 'stmt-2',
            statementPaise: 25_000,
        });
        expect(data.rows[1]?.ledgerTransactionId).toBeUndefined();
    });

    it('identifies a ledger transaction with no statement row as extra-in-ledger', () => {
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1')],
            ledgerTransactions: [purchase('tx-1'), dividend('tx-2')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.extraCount).toBe(1);
        expect(data.rows[1]).toMatchObject({
            kind: 'extra-in-ledger',
            ledgerTransactionId: 'tx-2',
            ledgerPaise: 25_000,
        });
        expect(data.rows[1]?.statementTransactionId).toBeUndefined();
    });

    it('reports an amount mismatch with the difference in paise', () => {
        const statement = dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) });
        const data = compareStatementToLedger({
            statementTransactions: [statement],
            ledgerTransactions: [dividend('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.amountMismatchCount).toBe(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'amount-mismatch',
            statementPaise: 30_000,
            ledgerPaise: 25_000,
            differencePaise: 5_000,
        });
    });

    it('reports a reference differing only by case as a suspected match, never an auto-match', () => {
        const statement = dividend('stmt-1', { externalReference: ' div-1 ' });
        const data = compareStatementToLedger({
            statementTransactions: [statement],
            ledgerTransactions: [dividend('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.suspectedCount).toBe(1);
        expect(data.matchedCount).toBe(0);
        expect(data.rows[0]?.kind).toBe('suspected-match');
    });

    it('excludes ledger transactions outside the window instead of reporting them extra', () => {
        const outside = purchase('tx-9', {
            date: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-15T00:00:00.000Z'),
            externalReference: 'ORD-9',
        });
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1')],
            ledgerTransactions: [purchase('tx-1'), outside],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.ledgerInScopeCount).toBe(1);
        expect(data.ledgerOutOfScopeCount).toBe(1);
        expect(data.extraCount).toBe(0);
        expect(data.status).toBe('matched');
    });

    it('refuses a statement row outside the window instead of comparing a partial period', () => {
        const outside = purchase('stmt-9', {
            date: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-15T00:00:00.000Z'),
            externalReference: 'ORD-9',
        });
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [outside],
                ledgerTransactions: [],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('outside the comparison window');
    });

    it('refuses an inverted window', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [],
                windowStart: windowEnd,
                windowEnd: windowStart,
                generatedAt,
                sourceName,
            }),
        ).toThrow('windowStart must not be after windowEnd');
    });

    it('matches one-to-one: a duplicated statement row is missing, not re-matched', () => {
        const duplicate = purchase('stmt-2', { externalReference: 'ORD-1' });
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1'), duplicate],
            ledgerTransactions: [purchase('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.matchedCount).toBe(1);
        expect(data.missingCount).toBe(1);
        expect(data.status).toBe('differences-found');
        expect(() => {
            validateStatementLedgerComparison(data);
        }).not.toThrow();
    });
});

describe('statement ledger comparison serialization', () => {
    function comparison(): StatementLedgerComparisonData {
        return compareStatementToLedger({
            statementTransactions: [purchase('stmt-1'), dividend('stmt-2')],
            ledgerTransactions: [purchase('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
    }

    it('round-trips through serialize/parse', () => {
        const data = comparison();
        expect(parseStatementLedgerComparison(serializeStatementLedgerComparison(data))).toEqual(
            data,
        );
    });

    it('refuses a tampered count', () => {
        const data = { ...comparison(), missingCount: 99 };
        expect(() => {
            validateStatementLedgerComparison(data);
        }).toThrow('missingCount does not match its rows');
    });

    it('refuses an invented row kind', () => {
        const data = comparison();
        const tampered: unknown = {
            ...data,
            rows: data.rows.map((row, index) =>
                index === 1 ? { ...row, kind: 'invented-kind' } : row,
            ),
        };
        expect(() => {
            validateStatementLedgerComparison(tampered);
        }).toThrow('unsupported kind');
    });

    it('refuses a missing-from-ledger row that names a ledger transaction', () => {
        const data = comparison();
        const tampered = {
            ...data,
            rows: data.rows.map((row) =>
                row.kind === 'missing-from-ledger' ? { ...row, ledgerTransactionId: 'tx-1' } : row,
            ),
        };
        expect(() => {
            validateStatementLedgerComparison(tampered);
        }).toThrow('names only the statement transaction');
    });

    it('renders HTML and spreadsheet-safe CSV', () => {
        const data = comparison();
        const html = renderStatementLedgerComparisonHtml(data);
        expect(html).toContain('missing-from-ledger');
        expect(html).toContain('stmt-2');
        const csv = renderStatementLedgerComparisonCsv(data);
        expect(csv).toContain('kind,statementTransactionId,ledgerTransactionId');
        expect(csv).toContain('missing-from-ledger');
        expect(csv).toContain('stmt-2');
    });
});
