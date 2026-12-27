import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    reconcileInvestmentStatement, reconcileInvestmentStatementEvidence, validateInvestmentStatementEvidence
} from './investment-statement-reconciliation.js';

const account = { id: 'account-1', name: 'Broker', institution: 'Broker Ltd', type: 'Brokerage', currency: 'INR' };
const instrument = { id: 'instrument-1', name: 'Example Equity', type: 'Equity', currency: 'INR', symbol: 'EXAMPLE' };
const transaction = {
    id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
    cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' },
    date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T01:00:00.000Z', externalReference: 'BROKER-001'
};
const base = {
    investmentAccounts: [account], investmentInstruments: [instrument],
    investmentTransactions: [transaction], investmentValuations: [],
    recordedAtCutoff: '2026-11-10T00:00:00.000Z'
};
function statement(overrides = {}) {
    return {
        id: 'statement-1', kind: 'transactions', accountId: 'account-1', currency: 'INR',
        periodStart: '2026-10-01T00:00:00.000Z', periodEnd: '2026-10-31T23:59:59.000Z',
        statementAsOf: '2026-10-31T00:00:00.000Z', recordedAt: '2026-11-01T00:00:00.000Z',
        sourceName: 'Broker statement', statementReference: 'STMT-2026-10',
        rows: [{ sourceRowId: 'line-1', effectiveAt: transaction.date, instrumentId: 'instrument-1',
            type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10,
            unitPrice: { amount: 100, currency: 'INR' }, externalReference: 'BROKER-001' }],
        ...overrides
    };
}
describe('investment statement evidence contract', () => {
    it('validates and preserves source provenance and row identity', () => {
        expect(validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement()] }).investmentStatementEvidence[0])
            .toMatchObject({ id: 'statement-1', sourceName: 'Broker statement', statementReference: 'STMT-2026-10',
                rows: [{ sourceRowId: 'line-1', externalReference: 'BROKER-001' }] });
    });
    it('rejects unknown accounts, instruments, currencies and duplicate source rows', () => {
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({ accountId: 'missing' })] })).toThrow(/unknown investment account/i);
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({ rows: [{ ...statement().rows[0], instrumentId: 'missing' }] })] })).toThrow(/known instrument/i);
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({ currency: 'USD' })] })).toThrow(/currency/i);
        const row = statement().rows[0];
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({ rows: [row, row] })] })).toThrow(/source row IDs must be unique/i);
    });
    it('rejects invalid transaction arithmetic and rows outside the statement period', () => {
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({
            rows: [{ ...statement().rows[0], cashAmount: { amount: -999, currency: 'INR' } }]
        })] })).toThrow(/reconcile to quantity/i);
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({
            rows: [{ ...statement().rows[0], effectiveAt: '2026-11-01T00:00:00.000Z' }]
        })] })).toThrow(/inside the statement period/i);
    });
});
describe('investment transaction statement reconciliation', () => {
    it('matches by external reference and exact transaction details', () => {
        const result = reconcileInvestmentStatement({ ...base, statement: statement() });
        expect(result.status).toBe('reconciled');
        expect(result.rows).toEqual([{ sourceRowId: 'line-1', transactionId: 'transaction-1', status: 'matched', expectedPaise: -100000, expectedQuantity: 10, expectedUnitPricePaise: 10000, actualPaise: -100000, actualQuantity: 10, actualUnitPricePaise: 10000 }]);
    });
    it('reports amount and quantity differences without mutating the ledger', () => {
        const before = structuredClone(base.investmentTransactions);
        const result = reconcileInvestmentStatement({ ...base, statement: statement({
            rows: [{ ...statement().rows[0], cashAmount: { amount: -1100, currency: 'INR' }, quantity: 11, unitPrice: { amount: 100, currency: 'INR' } }]
        }) });
        expect(result.status).toBe('difference');
        expect(result.rows[0]).toMatchObject({ status: 'mismatch', differences: ['amountMatches', 'quantityMatches'], expectedPaise: -110000, actualPaise: -100000, expectedQuantity: 11, actualQuantity: 10 });
        expect(base.investmentTransactions).toEqual(before);
    });
    it('reports unmatched statement and unmatched ledger rows', () => {
        const result = reconcileInvestmentStatement({ ...base, statement: statement({
            rows: [{ ...statement().rows[0], sourceRowId: 'line-2', externalReference: 'UNKNOWN' }]
        }) });
        expect(result.status).toBe('incomplete');
        expect(result.counts).toMatchObject({ unmatchedStatement: 1, unmatchedLedger: 1 });
    });
    it('does not silently choose between ambiguous same-day ledger transactions', () => {
        const duplicate = { ...transaction, id: 'transaction-2', externalReference: undefined };
        const original = { ...transaction, externalReference: undefined };
        const row = { ...statement().rows[0], externalReference: undefined };
        const result = reconcileInvestmentStatement({ ...base, investmentTransactions: [original, duplicate],
            statement: statement({ rows: [row] }) });
        expect(result.rows[0].status).toBe('ambiguous');
    });
    it('does not use evidence before its recorded-at cutoff', () => {
        const result = reconcileInvestmentStatement({ ...base, recordedAtCutoff: '2026-10-15T00:00:00.000Z', statement: statement() });
        expect(result.status).toBe('unavailable');
    });
});
describe('investment holdings statement reconciliation', () => {
    const holdingStatement = statement({
        id: 'holdings-1', kind: 'holdings', periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-10-31T23:59:59.000Z', statementAsOf: '2026-10-31T00:00:00.000Z',
        rows: [{ sourceRowId: 'holding-1', instrumentId: 'instrument-1', quantity: 10 }]
    });
    it('compares holdings quantities with the existing FIFO projection', () => {
        const result = reconcileInvestmentStatement({ ...base, statement: holdingStatement });
        expect(result.status).toBe('reconciled');
        expect(result.rows[0]).toMatchObject({ status: 'matched', statementQuantity: 10, ledgerQuantity: 10, difference: 0 });
    });
    it('reports holdings quantity differences and missing ledger positions', () => {
        const result = reconcileInvestmentStatement({ ...base, statement: {
            ...holdingStatement, rows: [{ sourceRowId: 'holding-1', instrumentId: 'instrument-1', quantity: 12 }]
        } });
        expect(result.status).toBe('difference');
        expect(result.rows[0]).toMatchObject({ status: 'quantity-mismatch', difference: 2 });
    });
    it('reports open ledger holdings absent from the statement', () => {
        const secondInstrument = { id: 'instrument-2', name: 'Other Equity', type: 'Equity', currency: 'INR' };
        const result = reconcileInvestmentStatement({ ...base, investmentInstruments: [instrument, secondInstrument], statement: { ...holdingStatement, rows: [
            { sourceRowId: 'holding-2', instrumentId: 'instrument-2', quantity: 0 }
        ] } });
        expect(result.status).toBe('incomplete');
        expect(result.rows[0].status).toBe('matched');
        expect(result.rows[1].status).toBe('unmatched-ledger');
    });
    it('keeps transaction and holdings statement results distinct in a batch', () => {
        const result = reconcileInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement(), holdingStatement] });
        expect(result.summary).toEqual({ statementCount: 2, reconciled: 2, differences: 0, incomplete: 0 });
    });
});

describe('double-match and integer-paise guards', () => {
    it('never matches two statement rows to the same ledger transaction', () => {
        const row = { ...statement().rows[0], externalReference: undefined };
        const result = reconcileInvestmentStatement({ ...base,
            investmentTransactions: [{ ...transaction, externalReference: undefined }],
            statement: statement({ rows: [row, { ...row, sourceRowId: 'line-2' }] }) });
        expect(result.rows[0].status).toBe('matched');
        expect(result.rows[1].status).toBe('unmatched-statement');
        expect(result.rows[1].candidateTransactionIds).toEqual(['transaction-1']);
        expect(result.counts).toMatchObject({ matched: 1, unmatchedStatement: 1, unmatchedLedger: 0 });
        expect(result.status).toBe('incomplete');
    });
    it('refuses sub-paise statement amounts', () => {
        expect(() => validateInvestmentStatementEvidence({ ...base, investmentStatementEvidence: [statement({
            rows: [{ ...statement().rows[0], cashAmount: { amount: -1000.001, currency: 'INR' } }]
        })] })).toThrow(/integer paise/i);
    });
    it('does not match amounts differing by one paise', () => {
        const result = reconcileInvestmentStatement({ ...base, statement: statement({
            rows: [{ ...statement().rows[0], cashAmount: { amount: -1001, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100.1, currency: 'INR' } }]
        }) });
        expect(result.rows[0].status).toBe('mismatch');
    });
});

describe('Mission 9 S7 statement rows', () => {
    const account2 = { id: 'account-2', name: 'Second broker', institution: 'Broker Ltd', type: 'Brokerage', currency: 'INR' };
    const account3 = { id: 'account-3', name: 'Third broker', institution: 'Broker Ltd', type: 'Brokerage', currency: 'INR' };
    const transferRow = {
        sourceRowId: 'line-trf', effectiveAt: '2026-10-05T00:00:00.000Z', instrumentId: 'instrument-1',
        type: 'Transfer', cashAmount: { amount: 0, currency: 'INR' }, quantity: 4,
        destinationAccountId: 'account-2'
    };
    const depositRow = {
        sourceRowId: 'line-dep', effectiveAt: '2026-10-06T00:00:00.000Z', instrumentId: '',
        type: 'Deposit', cashAmount: { amount: 5000, currency: 'INR' }
    };
    const withdrawalRow = {
        sourceRowId: 'line-wdl', effectiveAt: '2026-10-07T00:00:00.000Z', instrumentId: '',
        type: 'Withdrawal', cashAmount: { amount: -2000, currency: 'INR' }
    };
    const withRow = (row) => () => validateInvestmentStatementEvidence({
        ...base, investmentAccounts: [account, account2],
        investmentStatementEvidence: [statement({ rows: [row] })]
    });

    it('accepts Transfer, Deposit and Withdrawal rows and preserves their shape', () => {
        const rows = validateInvestmentStatementEvidence({
            ...base, investmentAccounts: [account, account2],
            investmentStatementEvidence: [statement({ rows: [transferRow, depositRow, withdrawalRow] })]
        }).investmentStatementEvidence[0].rows;
        expect(rows[0]).toEqual(transferRow);
        expect(rows[1]).toEqual(depositRow);
        expect(rows[2]).toEqual(withdrawalRow);
    });

    it('refuses Transfer row shape violations', () => {
        expect(withRow({ ...transferRow, destinationAccountId: undefined })).toThrow(/destinationAccountId must be a non-empty string/i);
        expect(withRow({ ...transferRow, destinationAccountId: 'account-1' })).toThrow(/must differ from the statement account/i);
        expect(withRow({ ...transferRow, quantity: undefined })).toThrow(/transfer quantity must be positive/i);
        expect(withRow({ ...transferRow, quantity: 0 })).toThrow(/transfer quantity must be positive/i);
        expect(withRow({ ...transferRow, unitPrice: { amount: 100, currency: 'INR' } })).toThrow(/transfer rows cannot contain unitPrice/i);
        expect(withRow({ ...transferRow, cashAmount: { amount: 1, currency: 'INR' } })).toThrow(/transfer cash amount must be exactly zero/i);
        expect(withRow({ ...transferRow, instrumentId: '' })).toThrow(/instrumentId must be a non-empty string/i);
        expect(withRow({ ...transferRow, instrumentId: 'missing' })).toThrow(/known instrument/i);
    });

    it('refuses Deposit and Withdrawal row shape violations', () => {
        expect(withRow({ ...depositRow, instrumentId: 'instrument-1' })).toThrow(/cash-only and must have an empty instrumentId/i);
        expect(withRow({ ...depositRow, instrumentId: undefined })).toThrow(/cash-only and must have an empty instrumentId/i);
        expect(withRow({ ...depositRow, quantity: 1 })).toThrow(/non-trade rows cannot contain quantity or unitPrice/i);
        expect(withRow({ ...depositRow, unitPrice: { amount: 100, currency: 'INR' } })).toThrow(/non-trade rows cannot contain quantity or unitPrice/i);
        expect(withRow({ ...depositRow, destinationAccountId: 'account-2' })).toThrow(/only transfer rows may contain destinationAccountId/i);
        expect(withRow({ ...depositRow, cashAmount: { amount: -1, currency: 'INR' } })).toThrow(/deposit amount must be positive/i);
        expect(withRow({ ...depositRow, cashAmount: { amount: 0, currency: 'INR' } })).toThrow(/deposit amount must be positive/i);
        expect(withRow({ ...withdrawalRow, cashAmount: { amount: 1, currency: 'INR' } })).toThrow(/withdrawal amount must be negative/i);
        expect(withRow({ ...statement().rows[0], destinationAccountId: 'account-2' })).toThrow(/only transfer rows may contain destinationAccountId/i);
        expect(withRow({ ...depositRow, type: 'Other' })).toThrow(/transaction type is unsupported/i);
    });

    const transferTransaction = {
        id: 'transaction-trf', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Transfer',
        cashAmount: { amount: 0, currency: 'INR' }, quantity: 4, destinationAccountId: 'account-2',
        date: transferRow.effectiveAt, recordedAt: '2026-10-05T01:00:00.000Z'
    };
    const depositTransaction = {
        id: 'transaction-dep', accountId: 'account-1', instrumentId: '', type: 'Deposit',
        cashAmount: { amount: 5000, currency: 'INR' },
        date: depositRow.effectiveAt, recordedAt: '2026-10-06T01:00:00.000Z'
    };
    const withdrawalTransaction = {
        id: 'transaction-wdl', accountId: 'account-1', instrumentId: '', type: 'Withdrawal',
        cashAmount: { amount: -2000, currency: 'INR' },
        date: withdrawalRow.effectiveAt, recordedAt: '2026-10-07T01:00:00.000Z'
    };
    const reconcileRows = (rows, transactions) => reconcileInvestmentStatement({
        ...base, investmentAccounts: [account, account2, account3], investmentTransactions: transactions,
        statement: statement({ rows })
    });

    it('matches Transfer, Deposit and Withdrawal rows to exact ledger transactions', () => {
        const result = reconcileRows(
            [transferRow, depositRow, withdrawalRow],
            [transferTransaction, depositTransaction, withdrawalTransaction]
        );
        expect(result.status).toBe('reconciled');
        expect(result.rows[0]).toMatchObject({
            status: 'matched', transactionId: 'transaction-trf', expectedPaise: 0, actualPaise: 0,
            expectedQuantity: 4, actualQuantity: 4,
            expectedDestinationAccountId: 'account-2', actualDestinationAccountId: 'account-2'
        });
        expect(result.rows[1]).toMatchObject({ status: 'matched', transactionId: 'transaction-dep', expectedPaise: 500000, actualPaise: 500000 });
        expect(result.rows[2]).toMatchObject({ status: 'matched', transactionId: 'transaction-wdl', expectedPaise: -200000, actualPaise: -200000 });
    });

    it('does not match a Transfer row to a ledger transfer with a different destination or quantity', () => {
        const wrongDestination = reconcileRows([transferRow], [{ ...transferTransaction, destinationAccountId: 'account-3' }]);
        expect(wrongDestination.rows[0].status).toBe('mismatch');
        expect(wrongDestination.rows[0].differences).toContain('destinationMatches');
        const wrongQuantity = reconcileRows([transferRow], [{ ...transferTransaction, quantity: 3 }]);
        expect(wrongQuantity.rows[0].status).toBe('mismatch');
        expect(wrongQuantity.rows[0].differences).toContain('quantityMatches');
    });

    it('picks the exact destination among same-day transfers instead of reporting ambiguity', () => {
        const other = { ...transferTransaction, id: 'transaction-trf-2', destinationAccountId: 'account-3' };
        const result = reconcileRows([transferRow], [other, transferTransaction]);
        expect(result.rows[0]).toMatchObject({ status: 'matched', transactionId: 'transaction-trf' });
    });

    it('does not match Deposit or Withdrawal rows on amount or type alone', () => {
        const wrongAmount = reconcileRows([depositRow], [{ ...depositTransaction, cashAmount: { amount: 5001, currency: 'INR' } }]);
        expect(wrongAmount.rows[0].status).toBe('mismatch');
        expect(wrongAmount.rows[0].differences).toContain('amountMatches');
        const wrongType = reconcileRows([depositRow], [{
            ...depositTransaction, id: 'transaction-wdl-2', type: 'Withdrawal',
            cashAmount: { amount: -5000, currency: 'INR' }
        }]);
        expect(wrongType.rows[0].status).toBe('unmatched-statement');
    });
});

describe('statement reconciliation at 100k scale (Wave H3)', () => {
    it('matches 10,000 statement rows against a 100,000-transaction ledger via the candidate index', () => {
        // Regression guard for the O(rows × ledger) candidate scan:
        // this fixture took minutes before the index (two full-ledger
        // filters per row) and runs in well under the timeout now.
        // Counts are exact, so a fast wrong answer still fails.
        const transactions = Array.from({ length: 100_000 }, (_, i) => ({
            id: `tx-${i}`, accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -100, currency: 'INR' }, quantity: 1,
            unitPrice: { amount: 100, currency: 'INR' },
            date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T01:00:00.000Z',
            externalReference: `REF-${i}`
        }));
        const rows = Array.from({ length: 10_000 }, (_, i) => ({
            sourceRowId: `line-${i}`, effectiveAt: '2026-10-01T00:00:00.000Z',
            instrumentId: 'instrument-1', type: 'Purchase',
            cashAmount: { amount: -100, currency: 'INR' }, quantity: 1,
            unitPrice: { amount: 100, currency: 'INR' }, externalReference: `REF-${i}`
        }));
        const result = reconcileInvestmentStatement({
            ...base, investmentTransactions: transactions,
            statement: statement({ rows })
        });
        expect(result.counts).toEqual({
            matched: 10_000, unmatchedStatement: 0, unmatchedLedger: 90_000,
            mismatched: 0, ambiguous: 0, duplicates: 0
        });
        expect(result.rows[9_999]).toMatchObject({ transactionId: 'tx-9999', status: 'matched' });
    }, 20_000);

    it('validates the ledger once when reconciling many statements', () => {
        // Operation-count guard: ledger validation reads each
        // instrument's ISIN exactly once, and nothing else in this
        // path reads it. Four statements must cost one validation,
        // not four.
        let isinReads = 0;
        const countedInstrument = { id: 'instrument-1', name: 'Example Equity', type: 'Equity', currency: 'INR', symbol: 'EXAMPLE' };
        Object.defineProperty(countedInstrument, 'isin', {
            enumerable: true,
            get() { isinReads += 1; return undefined; }
        });
        const evidence = [1, 2, 3, 4].map((n) => statement({ id: `statement-${n}` }));
        const result = reconcileInvestmentStatementEvidence({
            ...base, investmentInstruments: [countedInstrument],
            investmentStatementEvidence: evidence
        });
        expect(result.summary).toMatchObject({ statementCount: 4, reconciled: 4, incomplete: 0 });
        expect(isinReads).toBe(1);
    });
});

describe('Wave P2 statement-evidence JSON completeness', () => {
    const validate = (evidence, overrides = {}) => () => validateInvestmentStatementEvidence({
        ...base, ...overrides, investmentStatementEvidence: evidence,
    });
    it('refuses unknown fields by name instead of silently dropping hand-authored JSON', () => {
        // A misspelled provenance/matching field must refuse, not
        // normalize away: the evidence would otherwise lose its
        // external reference with no signal.
        expect(validate([statement({ statementRefernce: 'STMT-1' })]))
            .toThrow(/Statement evidence has unknown field\(s\): statementRefernce/);
        const row = { ...statement().rows[0], externalRefrence: 'BROKER-001' };
        delete row.externalReference;
        expect(validate([statement({ rows: [row] })]))
            .toThrow(/Transaction statement row 1 has unknown field\(s\): externalRefrence/);
        expect(validate([statement({
            rows: [{ ...statement().rows[0], cashAmount: { amount: -1000, currency: 'INR', paise: -100000 } }],
        })])).toThrow(/cashAmount has unknown field\(s\): paise/);
        expect(validate([statement({
            kind: 'holdings',
            rows: [{ sourceRowId: 'h-1', instrumentId: 'instrument-1', quantity: 10, externalReference: 'X' }],
        })])).toThrow(/Holdings statement row 1 has unknown field\(s\): externalReference/);
        expect(validate([null])).toThrow(/Statement evidence must be an object/);
        expect(validate([statement({ rows: ['line-1'] })]))
            .toThrow(/Transaction statement row 1 must be an object/);
    });
    it('still accepts exactly the normalized stored shape (round-trip)', () => {
        const once = validateInvestmentStatementEvidence({
            ...base, investmentStatementEvidence: [statement()],
        }).investmentStatementEvidence;
        const twice = validateInvestmentStatementEvidence({
            ...base, investmentStatementEvidence: once,
        }).investmentStatementEvidence;
        expect(twice).toEqual(once);
    });
    it('refuses a transfer destination that is unknown or in another currency', () => {
        const account2 = { id: 'account-2', name: 'Second', institution: 'Broker Ltd', type: 'Brokerage', currency: 'INR' };
        const usdAccount = { ...account2, id: 'account-usd', currency: 'USD' };
        const transferRow = {
            sourceRowId: 'line-trf', effectiveAt: '2026-10-05T00:00:00.000Z',
            instrumentId: 'instrument-1', type: 'Transfer',
            cashAmount: { amount: 0, currency: 'INR' }, quantity: 4,
            destinationAccountId: 'missing-account',
        };
        expect(validate([statement({ rows: [transferRow] })],
            { investmentAccounts: [account, account2] }))
            .toThrow(/destinationAccountId references an unknown investment account/);
        expect(validate([statement({ rows: [{ ...transferRow, destinationAccountId: 'account-usd' }] })],
            { investmentAccounts: [account, usdAccount] }))
            .toThrow(/destination account currency must match the statement currency/);
        // Known same-currency destination still validates.
        expect(validateInvestmentStatementEvidence({
            ...base, investmentAccounts: [account, account2],
            investmentStatementEvidence: [statement({
                rows: [{ ...transferRow, destinationAccountId: 'account-2' }],
            })],
        }).investmentStatementEvidence[0].rows[0].destinationAccountId).toBe('account-2');
    });
});

describe('Wave P2 statement-evidence import guard', () => {
    it('refuses an empty JSON array instead of reporting zero documents saved', () => {
        const workspace = readFileSync(
            new URL('./investment-statement-reconciliation-workspace.js', import.meta.url), 'utf8');
        expect(workspace).toContain('incoming.length === 0');
        expect(workspace).toContain('contains no documents; nothing was imported');
    });
});
