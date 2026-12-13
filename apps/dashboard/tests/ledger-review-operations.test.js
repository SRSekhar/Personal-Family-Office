import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
    candidateToLedgerRecord,
    classifyCandidateAgainstLedger,
    commitApprovedItems,
    createLedgerReconciliationHistoryEntry,
    ledgerReconciliationReportDigest,
    reconciliationRunCountsFromStatementReport,
} from '../ledger-review-operations.js';
import { validateLedgerReconciliationHistory } from '../ledger-reconciliation-history.js';

const createdAt = '2026-11-10T00:00:00.000Z';
const approvedAt = '2026-11-12T00:00:00.000Z';
const committedAt = '2026-11-13T00:00:00.000Z';

function ledger(transactions = [transaction()]) {
    return {
        investmentAccounts: [
            { id: 'acct-1', name: 'Brokerage', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
            { id: 'acct-2', name: 'Demat B', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
        ],
        investmentInstruments: [
            { id: 'inst-1', name: 'Equity', type: 'Equity', currency: 'INR' },
        ],
        investmentTransactions: transactions,
        investmentValuations: [
            { instrumentId: 'inst-1', price: { amount: 2200, currency: 'INR' }, asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z', sourceType: 'manual', sourceName: 'Test' },
        ],
    };
}

function transaction(overrides = {}) {
    return {
        id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
        cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
        unitPrice: { amount: 2000, currency: 'INR' },
        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
        externalReference: 'REF-1',
        ...overrides,
    };
}

// A canonical export record: integer paise, per the Mission 8 v15
// contract. 5 units at 2,100 paise... in paise: 210000 paise = 2,100
// rupees, so 5 x 210000 = 1050000 paise = 10,500 rupees.
function candidate(overrides = {}) {
    return {
        id: 'tx-2', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
        cashAmountPaise: -1050000, unitPricePaise: 210000, currency: 'INR',
        quantity: 5, date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
        externalReference: 'REF-2', cashAccountId: 'cash-1',
        ...overrides,
    };
}

function item(overrides = {}) {
    return {
        itemId: 'item-1', sourceName: 'Broker statement', templateId: 'template-1',
        status: 'approved', createdAt, createdBy: 'Operator',
        candidate: candidate(),
        history: [
            { action: 'created', at: createdAt, by: 'Operator' },
            { action: 'approved', at: approvedAt, by: 'Operator' },
        ],
        ...overrides,
    };
}

describe('candidateToLedgerRecord', () => {
    it('converts integer paise to rupees and defaults the cash link to recordedAt', () => {
        const record = candidateToLedgerRecord(candidate());
        expect(record.cashAmount).toEqual({ amount: -10500, currency: 'INR' });
        expect(record.unitPrice).toEqual({ amount: 2100, currency: 'INR' });
        expect(record.cashAccountId).toBe('cash-1');
        expect(record.cashAccountLinkedAt).toBe('2026-11-15T00:00:00.000Z');
    });
});

describe('classifyCandidateAgainstLedger', () => {
    it('returns null for a genuinely new candidate', () => {
        expect(
            classifyCandidateAgainstLedger(candidateToLedgerRecord(candidate()), [transaction()]),
        ).toBeNull();
    });

    it('detects a duplicate id first', () => {
        const record = candidateToLedgerRecord(candidate({ id: 'tx-1' }));
        expect(classifyCandidateAgainstLedger(record, [transaction()])).toBe('duplicate-id');
    });

    it('detects a duplicate external reference in the same account', () => {
        const record = candidateToLedgerRecord(candidate({ externalReference: 'REF-1' }));
        expect(classifyCandidateAgainstLedger(record, [transaction()])).toBe(
            'duplicate-external-reference',
        );
    });

    it('detects suspected identical fields ignoring id, recordedAt and linkage', () => {
        // No external reference on either side: with the same
        // reference, duplicate-external-reference would (correctly)
        // win, since it is the stronger classification.
        const record = candidateToLedgerRecord(
            candidate({
                id: 'tx-9', recordedAt: '2026-11-20T00:00:00.000Z', externalReference: undefined,
                cashAmountPaise: -2000000, unitPricePaise: 200000, quantity: 10,
                date: '2026-10-01T00:00:00.000Z', cashAccountId: undefined,
            }),
        );
        expect(
            classifyCandidateAgainstLedger(record, [transaction({ externalReference: undefined })]),
        ).toBe('suspected-identical-fields');
    });

    it('detects a near-duplicate whose reference differs only by case', () => {
        const record = candidateToLedgerRecord(
            candidate({
                id: 'tx-9', recordedAt: '2026-11-20T00:00:00.000Z', externalReference: 'ref-1',
                cashAmountPaise: -2000000, unitPricePaise: 200000, quantity: 10,
                date: '2026-10-01T00:00:00.000Z', cashAccountId: undefined,
            }),
        );
        expect(classifyCandidateAgainstLedger(record, [transaction()])).toBe(
            'suspected-near-duplicate',
        );
    });
});

describe('commitApprovedItems', () => {
    it('commits an approved item and marks it applied', () => {
        const result = commitApprovedItems([item()], ledger(), {
            allowSuspectedDuplicates: false, reviewedBy: 'Operator', at: committedAt,
        });
        expect(result.committed).toEqual(['item-1']);
        expect(result.rejected).toEqual([]);
        expect(result.ledger.investmentTransactions).toHaveLength(2);
        expect(result.ledger.investmentTransactions[1].id).toBe('tx-2');
        expect(result.ledger.investmentTransactions[1].cashAmount.amount).toBe(-10500);
        const committed = result.items[0];
        expect(committed.status).toBe('applied');
        expect(committed.appliedTransactionId).toBe('tx-2');
        expect(committed.appliedAt).toBe(committedAt);
        expect(committed.history).toHaveLength(3);
        expect(committed.history[2].action).toBe('applied');
    });

    it('rejects a hard duplicate and leaves it approved', () => {
        const duplicate = item({ candidate: candidate({ id: 'tx-1' }) });
        const result = commitApprovedItems([duplicate], ledger(), {
            allowSuspectedDuplicates: true, reviewedBy: 'Operator', at: committedAt,
        });
        expect(result.committed).toEqual([]);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0].classification).toBe('duplicate-id');
        expect(result.items[0].status).toBe('approved');
        expect(result.ledger.investmentTransactions).toHaveLength(1);
    });

    it('rejects a suspected duplicate without the override and accepts it with one', () => {
        const suspected = item({
            candidate: candidate({
                id: 'tx-9', recordedAt: '2026-11-20T00:00:00.000Z', externalReference: undefined,
                cashAmountPaise: -2000000, unitPricePaise: 200000, quantity: 10,
                date: '2026-10-01T00:00:00.000Z', cashAccountId: undefined,
            }),
        });
        const refused = commitApprovedItems([suspected], ledger([transaction({ externalReference: undefined })]), {
            allowSuspectedDuplicates: false, reviewedBy: 'Operator', at: committedAt,
        });
        expect(refused.committed).toEqual([]);
        expect(refused.rejected[0].classification).toBe('suspected-identical-fields');
        const accepted = commitApprovedItems([suspected], ledger([transaction({ externalReference: undefined })]), {
            allowSuspectedDuplicates: true, reviewedBy: 'Operator', at: committedAt,
        });
        expect(accepted.committed).toEqual(['item-1']);
    });

    it('rejects a candidate for an unknown account without touching the ledger', () => {
        const ghost = item({ candidate: candidate({ accountId: 'acct-ghost' }) });
        const result = commitApprovedItems([ghost], ledger(), {
            allowSuspectedDuplicates: false, reviewedBy: 'Operator', at: committedAt,
        });
        expect(result.rejected[0].classification).toBe('unknown-account-or-instrument');
        expect(result.ledger.investmentTransactions).toHaveLength(1);
    });
});

describe('ledgerReconciliationReportDigest', () => {
    it('matches node crypto SHA-256 for the same report text', async () => {
        const text = 'statementId,kind,accountId\nstmt-1,transactions,acct-1\n';
        const expected = createHash('sha256').update(text).digest('hex');
        await expect(ledgerReconciliationReportDigest(text)).resolves.toBe(expected);
    });
});

describe('createLedgerReconciliationHistoryEntry', () => {
    it('records the digest and validates the entry', async () => {
        const text = 'reconciliation report\n';
        const entry = await createLedgerReconciliationHistoryEntry(
            {
                entryId: 'recon-1', reportKind: 'statement-comparison',
                asOf: '2026-11-30T00:00:00.000Z', generatedAt: '2026-12-01T00:00:00.000Z',
                sourceName: 'Broker statement', status: 'reconciled', transactionCount: 1,
                mismatchCount: 0, unmatchedCount: 0, ambiguousCount: 0, findingCount: 0,
            },
            text,
        );
        expect(entry.reportDigest).toBe(createHash('sha256').update(text).digest('hex'));
        expect(() =>
            validateLedgerReconciliationHistory({ ledgerReconciliationHistory: [entry] }),
        ).not.toThrow();
    });
});

describe('reconciliationRunCountsFromStatementReport', () => {
    it('maps row statuses onto history counts and reconciled status', () => {
        const report = {
            reports: [
                { rows: [
                    { status: 'matched' },
                    { status: 'mismatch' },
                    { status: 'quantity-mismatch' },
                    { status: 'unmatched-statement' },
                    { status: 'unmatched-ledger' },
                    { status: 'ambiguous' },
                    { status: 'duplicate-statement' },
                ] },
            ],
        };
        expect(reconciliationRunCountsFromStatementReport(report)).toEqual({
            transactionCount: 7,
            mismatchCount: 2,
            unmatchedCount: 2,
            ambiguousCount: 2,
            findingCount: 6,
            status: 'differences-found',
        });
    });

    it('reports reconciled when every row matched', () => {
        const report = { reports: [{ rows: [{ status: 'matched' }, { status: 'matched' }] }] };
        expect(reconciliationRunCountsFromStatementReport(report)).toEqual({
            transactionCount: 2,
            mismatchCount: 0,
            unmatchedCount: 0,
            ambiguousCount: 0,
            findingCount: 0,
            status: 'reconciled',
        });
    });
});

describe('Transfer and Deposit pending-review commits (Mission 9, S7)', () => {
    it('converts a Transfer candidate with quantity and destination, no unit price', () => {
        const record = candidateToLedgerRecord(candidate({
            type: 'Transfer', cashAmountPaise: 0, unitPricePaise: undefined,
            quantity: 3, destinationAccountId: 'acct-2', cashAccountId: undefined,
        }));
        expect(record).toMatchObject({
            type: 'Transfer', quantity: 3, destinationAccountId: 'acct-2',
            cashAmount: { amount: 0, currency: 'INR' },
        });
        expect(record.unitPrice).toBeUndefined();
    });

    it('commits Transfer and Deposit items and stamps pending-review provenance', () => {
        const transfer = item({
            itemId: 'item-transfer',
            candidate: candidate({
                id: 'tx-transfer', type: 'Transfer', cashAmountPaise: 0,
                unitPricePaise: undefined, quantity: 3,
                destinationAccountId: 'acct-2', cashAccountId: undefined,
                externalReference: 'REF-T',
            }),
        });
        const deposit = item({
            itemId: 'item-deposit',
            candidate: candidate({
                id: 'tx-deposit', type: 'Deposit', instrumentId: '',
                cashAmountPaise: 500000, unitPricePaise: undefined,
                quantity: undefined, externalReference: 'REF-D',
            }),
        });
        const result = commitApprovedItems([transfer, deposit], ledger(), {
            allowSuspectedDuplicates: false, reviewedBy: 'Operator', at: committedAt,
        });
        expect(result.rejected).toEqual([]);
        expect(result.committed).toEqual(['item-transfer', 'item-deposit']);
        const byId = new Map(result.ledger.investmentTransactions.map((t) => [t.id, t]));
        expect(byId.get('tx-transfer')).toMatchObject({
            destinationAccountId: 'acct-2', quantity: 3,
            provenance: { source: 'pending-review', sourceId: 'item-transfer' },
        });
        expect(byId.get('tx-deposit')).toMatchObject({
            instrumentId: '', cashAmount: { amount: 5000, currency: 'INR' },
            provenance: { source: 'pending-review', sourceId: 'item-deposit' },
        });
    });

    it('rejects a Transfer to an unknown destination account', () => {
        const ghost = item({
            candidate: candidate({
                type: 'Transfer', cashAmountPaise: 0, unitPricePaise: undefined,
                quantity: 1, destinationAccountId: 'acct-ghost',
                cashAccountId: undefined,
            }),
        });
        const result = commitApprovedItems([ghost], ledger(), {
            allowSuspectedDuplicates: false, reviewedBy: 'Operator', at: committedAt,
        });
        expect(result.committed).toEqual([]);
        expect(result.rejected[0].classification).toBe('unknown-account-or-instrument');
    });

    it('distinguishes transfers to different destinations in duplicate classification', () => {
        const existing = transaction({
            id: 'tx-existing', type: 'Transfer', quantity: 3, unitPrice: undefined,
            cashAmount: { amount: 0, currency: 'INR' },
            destinationAccountId: 'acct-2', externalReference: undefined,
            date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
        });
        const record = candidateToLedgerRecord(candidate({
            type: 'Transfer', cashAmountPaise: 0, unitPricePaise: undefined,
            quantity: 3, destinationAccountId: 'acct-1', cashAccountId: undefined,
            externalReference: undefined,
        }));
        expect(classifyCandidateAgainstLedger(record, [existing])).toBeNull();
    });
});
