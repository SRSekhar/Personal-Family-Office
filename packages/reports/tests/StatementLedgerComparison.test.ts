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

function dividendCorrection(
    id: string,
    amount: number,
    basisId = 'tx-1',
    overrides: Record<string, unknown> = {},
): InvestmentTransaction {
    return dividend(id, {
        cashAmount: new Money(amount, Currency.INR),
        recordedAt: new Date('2026-02-03T00:00:00.000Z'),
        externalReference: undefined,
        provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
        correctionOfTransactionId: basisId,
        ...overrides,
    });
}

function tradeCorrection(
    id: string,
    type: InvestmentTransactionType,
    quantity: number,
    basisId = 'tx-1',
    overrides: Record<string, unknown> = {},
): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type,
        quantity,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(
            type === InvestmentTransactionType.Purchase ? -quantity * 100 : quantity * 100,
            Currency.INR,
        ),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-20T00:00:00.000Z'),
        provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
        correctionOfTransactionId: basisId,
        ...overrides,
    });
}

describe('compareStatementToLedger correction netting', () => {
    it('nets an under-recorded dividend correction instead of a false mismatch plus extra', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.schemaVersion).toBe(2);
        expect(data.ledgerInScopeCount).toBe(2);
        expect(data.nettedLedgerCorrectionCount).toBe(1);
        expect(data.matchedCount).toBe(1);
        expect(data.amountMismatchCount).toBe(0);
        expect(data.extraCount).toBe(0);
        expect(data.rows).toHaveLength(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'matched',
            ledgerTransactionId: 'tx-1',
            ledgerCorrectionTransactionIds: ['tx-c1'],
            statementPaise: 30_000,
            ledgerPaise: 30_000,
        });
        expect(data.rows[0]?.reason).toContain('net of correction');
        expect(() => {
            validateStatementLedgerComparison(data);
        }).not.toThrow();
    });

    it('nets an over-recorded dividend correction with the opposite sign', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(200, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', -50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.rows[0]?.ledgerPaise).toBe(20_000);
    });

    it('matches a netted unit by business fingerprint when no reference exists', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', {
                    cashAmount: new Money(300, Currency.INR),
                    externalReference: undefined,
                }),
            ],
            ledgerTransactions: [
                dividend('tx-1', { externalReference: undefined }),
                dividendCorrection('tx-c1', 50),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.missingCount).toBe(0);
        expect(data.extraCount).toBe(0);
    });

    it('folds multiple corrections into one basis in input order', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
            ],
            ledgerTransactions: [
                dividend('tx-1'),
                dividendCorrection('tx-c1', 30),
                dividendCorrection('tx-c2', 20),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.nettedLedgerCorrectionCount).toBe(2);
        expect(data.rows[0]?.ledgerCorrectionTransactionIds).toEqual(['tx-c1', 'tx-c2']);
    });

    it('still reports the residual mismatch after netting, with no false extra', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(320, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.amountMismatchCount).toBe(1);
        expect(data.extraCount).toBe(0);
        expect(data.rows[0]).toMatchObject({
            kind: 'amount-mismatch',
            statementPaise: 32_000,
            ledgerPaise: 30_000,
            differencePaise: 2_000,
            ledgerCorrectionTransactionIds: ['tx-c1'],
        });
    });

    it('nets an excess-purchase Sale correction to the statement quantity and amount', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                purchase('stmt-1', { quantity: 6, cashAmount: new Money(-600, Currency.INR) }),
            ],
            ledgerTransactions: [
                purchase('tx-1'),
                tradeCorrection('tx-c1', InvestmentTransactionType.Sale, 4),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.rows[0]?.ledgerPaise).toBe(-60_000);
    });

    it('nets a shortfall Purchase correction up to the statement quantity', () => {
        const data = compareStatementToLedger({
            statementTransactions: [purchase('stmt-1')],
            ledgerTransactions: [
                purchase('tx-1', { quantity: 6, cashAmount: new Money(-600, Currency.INR) }),
                tradeCorrection('tx-c1', InvestmentTransactionType.Purchase, 4),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.rows[0]?.ledgerPaise).toBe(-100_000);
    });

    it('nets an excess-sale Purchase correction against a Sale basis', () => {
        const sale = (id: string, quantity: number): InvestmentTransaction =>
            new InvestmentTransaction({
                id: Identifier.create(id),
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: InvestmentTransactionType.Sale,
                quantity,
                unitPrice: new Money(100, Currency.INR),
                cashAmount: new Money(quantity * 100, Currency.INR),
                date: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-01-15T00:00:00.000Z'),
                externalReference: 'ORD-1',
            });
        const data = compareStatementToLedger({
            statementTransactions: [sale('stmt-1', 6)],
            ledgerTransactions: [
                sale('tx-1', 10),
                tradeCorrection('tx-c1', InvestmentTransactionType.Purchase, 4),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.rows[0]?.ledgerPaise).toBe(60_000);
    });

    it('fingerprints the net fractional quantity, not float dust', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                purchase('stmt-1', {
                    quantity: 0.2,
                    cashAmount: new Money(-20, Currency.INR),
                    externalReference: undefined,
                }),
            ],
            ledgerTransactions: [
                purchase('tx-1', {
                    quantity: 0.3,
                    cashAmount: new Money(-30, Currency.INR),
                    externalReference: undefined,
                }),
                tradeCorrection('tx-c1', InvestmentTransactionType.Sale, 0.1),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
    });

    it('reports a ledger unit netted to zero as auditable, not extra', () => {
        const data = compareStatementToLedger({
            statementTransactions: [],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', -250)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.findingCount).toBe(0);
        expect(data.extraCount).toBe(0);
        expect(data.nettedToZeroCount).toBe(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'netted-to-zero',
            ledgerTransactionId: 'tx-1',
            ledgerCorrectionTransactionIds: ['tx-c1'],
            ledgerPaise: 0,
        });
        expect(parseStatementLedgerComparison(serializeStatementLedgerComparison(data))).toEqual(
            data,
        );
    });

    it('reports a statement unit netted to zero as auditable, not missing', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1'),
                dividendCorrection('stmt-c1', -250, 'stmt-1'),
            ],
            ledgerTransactions: [],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.missingCount).toBe(0);
        expect(data.nettedStatementCorrectionCount).toBe(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'netted-to-zero',
            statementTransactionId: 'stmt-1',
            statementCorrectionTransactionIds: ['stmt-c1'],
            statementPaise: 0,
        });
    });

    it('matches two units that both net to zero by reference', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1'),
                dividendCorrection('stmt-c1', -250, 'stmt-1'),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', -250)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.matchedCount).toBe(1);
        expect(data.rows[0]).toMatchObject({ statementPaise: 0, ledgerPaise: 0 });
    });

    it('reports an unmatched netted ledger unit once, at its net amount', () => {
        const data = compareStatementToLedger({
            statementTransactions: [],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.extraCount).toBe(1);
        expect(data.rows).toHaveLength(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'extra-in-ledger',
            ledgerPaise: 30_000,
            ledgerCorrectionTransactionIds: ['tx-c1'],
        });
    });

    it('reports an unmatched netted statement unit once, at its net amount', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1'),
                dividendCorrection('stmt-c1', 50, 'stmt-1'),
            ],
            ledgerTransactions: [],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.missingCount).toBe(1);
        expect(data.rows[0]).toMatchObject({
            kind: 'missing-from-ledger',
            statementPaise: 30_000,
            statementCorrectionTransactionIds: ['stmt-c1'],
        });
    });

    it('nets statement-side corrections before matching a plain ledger row', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1'),
                dividendCorrection('stmt-c1', 50, 'stmt-1'),
            ],
            ledgerTransactions: [dividend('tx-1', { cashAmount: new Money(300, Currency.INR) })],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.statementCount).toBe(2);
        expect(data.rows[0]?.statementCorrectionTransactionIds).toEqual(['stmt-c1']);
    });

    it('keeps a case-differing reference a suspected match at the net amount', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', {
                    cashAmount: new Money(300, Currency.INR),
                    externalReference: ' div-1 ',
                }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.suspectedCount).toBe(1);
        expect(data.matchedCount).toBe(0);
        expect(data.rows[0]?.ledgerCorrectionTransactionIds).toEqual(['tx-c1']);
    });

    it('matches one-to-one against a netted unit: a duplicated statement row is missing', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
                dividend('stmt-2', { cashAmount: new Money(300, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.matchedCount).toBe(1);
        expect(data.missingCount).toBe(1);
        expect(data.nettedLedgerCorrectionCount).toBe(1);
        expect(() => {
            validateStatementLedgerComparison(data);
        }).not.toThrow();
    });

    it('counts an out-of-window basis and its correction as out of scope', () => {
        const outside = {
            date: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-15T00:00:00.000Z'),
        };
        const data = compareStatementToLedger({
            statementTransactions: [dividend('stmt-1')],
            ledgerTransactions: [
                dividend('tx-1'),
                dividend('tx-9', { ...outside, externalReference: 'DIV-9' }),
                dividendCorrection('tx-c9', 50, 'tx-9', outside),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(data.status).toBe('matched');
        expect(data.ledgerInScopeCount).toBe(1);
        expect(data.ledgerOutOfScopeCount).toBe(2);
        expect(data.nettedLedgerCorrectionCount).toBe(0);
    });

    it('refuses an in-scope correction whose basis is absent', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [dividend('stmt-1')],
                ledgerTransactions: [dividendCorrection('tx-c1', 50, 'tx-ghost')],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('corrects unknown basis transaction "tx-ghost"');
    });

    it('refuses a statement correction pointing at a ledger basis', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [dividendCorrection('stmt-c1', 50, 'tx-1')],
                ledgerTransactions: [dividend('tx-1')],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('corrects unknown basis transaction "tx-1"');
    });

    it('refuses a correction of another correction', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [
                    dividend('tx-1'),
                    dividendCorrection('tx-c1', 50),
                    dividendCorrection('tx-c2', 10, 'tx-c1'),
                ],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('corrects another correction');
    });

    it('refuses a correction that mismatches its basis instrument, date or type', () => {
        const compare = (correction: InvestmentTransaction): StatementLedgerComparisonData =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [dividend('tx-1'), correction],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            });
        expect(() =>
            compare(dividendCorrection('tx-c1', 50, 'tx-1', { instrumentId: 'instrument-2' })),
        ).toThrow('must match the basis account, instrument, currency, event date and type');
        expect(() =>
            compare(
                dividendCorrection('tx-c1', 50, 'tx-1', {
                    date: new Date('2026-02-02T00:00:00.000Z'),
                }),
            ),
        ).toThrow('must match the basis account, instrument, currency, event date and type');
        expect(() =>
            compare(
                dividendCorrection('tx-c1', -50, 'tx-1', {
                    type: InvestmentTransactionType.Fee,
                }),
            ),
        ).toThrow('must match the basis account, instrument, currency, event date and type');
    });

    it('refuses an in-window basis whose correction is dated outside the window', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [
                    dividend('tx-1'),
                    dividendCorrection('tx-c1', 50, 'tx-1', {
                        date: new Date('2026-03-15T00:00:00.000Z'),
                    }),
                ],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('must match the basis account, instrument, currency, event date and type');
    });

    it('refuses a trade correction at a different unit price than its basis', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [
                    purchase('tx-1'),
                    tradeCorrection('tx-c1', InvestmentTransactionType.Sale, 4, 'tx-1', {
                        unitPrice: new Money(120, Currency.INR),
                        cashAmount: new Money(480, Currency.INR),
                    }),
                ],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('flag-for-review');
    });

    it('refuses corrections driving the net quantity negative', () => {
        expect(() =>
            compareStatementToLedger({
                statementTransactions: [],
                ledgerTransactions: [
                    purchase('tx-1'),
                    tradeCorrection('tx-c1', InvestmentTransactionType.Sale, 12),
                ],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            }),
        ).toThrow('negative net quantity');
    });

    it('renders correction ids in HTML and CSV', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        expect(renderStatementLedgerComparisonHtml(data)).toContain('tx-c1');
        const csv = renderStatementLedgerComparisonCsv(data);
        expect(csv).toContain('ledgerCorrectionTransactionIds');
        expect(csv).toContain('"tx-c1"');
    });
});

describe('statement ledger comparison correction validation', () => {
    function netted(): StatementLedgerComparisonData {
        return compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
            ],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', 50)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
    }

    it('refuses a version 1 comparison that did not net corrections', () => {
        expect(() => {
            validateStatementLedgerComparison({ ...netted(), schemaVersion: 1 });
        }).toThrow('schemaVersion must be 2');
    });

    it('refuses a row that drops its folded correction id', () => {
        const data = netted();
        const tampered = {
            ...data,
            rows: data.rows.map((row) => ({ ...row, ledgerCorrectionTransactionIds: undefined })),
        };
        expect(() => {
            validateStatementLedgerComparison(tampered);
        }).toThrow('ledgerInScopeCount does not match its rows');
    });

    it('refuses the same correction listed in two rows', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(300, Currency.INR) }),
                dividend('stmt-2', {
                    cashAmount: new Money(250, Currency.INR),
                    externalReference: 'DIV-2',
                }),
            ],
            ledgerTransactions: [
                dividend('tx-1'),
                dividendCorrection('tx-c1', 50),
                dividend('tx-2', { externalReference: 'DIV-2' }),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        const tampered = {
            ...data,
            ledgerInScopeCount: data.ledgerInScopeCount + 1,
            nettedLedgerCorrectionCount: data.nettedLedgerCorrectionCount + 1,
            rows: data.rows.map((row, index) =>
                index === 1 ? { ...row, ledgerCorrectionTransactionIds: ['tx-c1'] } : row,
            ),
        };
        expect(() => {
            validateStatementLedgerComparison(tampered);
        }).toThrow('more than one row');
    });

    it('refuses a netted-to-zero row without correction ids and a zero missing row', () => {
        const data = compareStatementToLedger({
            statementTransactions: [],
            ledgerTransactions: [dividend('tx-1'), dividendCorrection('tx-c1', -250)],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName,
        });
        const noCorrections = {
            ...data,
            rows: data.rows.map((row) => ({ ...row, ledgerCorrectionTransactionIds: undefined })),
        };
        expect(() => {
            validateStatementLedgerComparison(noCorrections);
        }).toThrow('netted-to-zero row carries a zero net ledger amount');
        const zeroExtra = {
            ...data,
            extraCount: 1,
            nettedToZeroCount: 0,
            findingCount: 1,
            status: 'differences-found' as const,
            rows: data.rows.map((row) => ({ ...row, kind: 'extra-in-ledger' as const })),
        };
        expect(() => {
            validateStatementLedgerComparison(zeroExtra);
        }).toThrow('netted to zero is netted-to-zero, not extra');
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
        expect(csv).toContain(
            'kind,statementTransactionId,statementCorrectionTransactionIds,ledgerTransactionId,ledgerCorrectionTransactionIds',
        );
        expect(csv).toContain('missing-from-ledger');
        expect(csv).toContain('stmt-2');
    });
});
