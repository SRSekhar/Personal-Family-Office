import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { Currency, InvestmentTransactionType, Money } from '../src/index.js';
import { InvestmentLedger } from '../src/investments/InvestmentLedger.js';
import { type InvestmentLedgerImportPreview } from '../src/investments/InvestmentLedgerImportExport.js';
import type { InvestmentTransactionInput } from '../src/investments/InvestmentTransaction.js';
import {
    approveLedgerPendingReviewItem,
    commitApprovedPendingReviewItems,
    createLedgerPendingReviewItem,
    createLedgerPendingReviewQueue,
    createPendingReviewQueueFromPreview,
    appendLedgerPendingReviewItemToQueue,
    parseLedgerPendingReviewQueue,
    rejectLedgerPendingReviewItem,
    serializeLedgerPendingReviewQueue,
    updateLedgerPendingReviewItemInQueue,
    withdrawLedgerPendingReviewItem,
    type LedgerPendingReviewItem,
} from '../src/investments/LedgerPendingReview.js';
import { previewStatementImport } from '../src/investments/InvestmentStatementImport.js';

const createdAt = new Date('2026-12-01T04:00:00.000Z');
const importedAt = new Date('2026-12-01T06:00:00.000Z');

function required<T>(value: T | undefined, label: string): T {
    if (value === undefined) {
        throw new Error(`Test fixture is missing ${label}.`);
    }
    return value;
}

function candidate(
    id: string,
    overrides: Partial<InvestmentTransactionInput> = {},
): InvestmentTransactionInput {
    return {
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        externalReference: `EXT-${id}`,
        ...overrides,
    };
}

function item(id = 'review-0001'): LedgerPendingReviewItem {
    return createLedgerPendingReviewItem({
        itemId: id,
        candidate: candidate(`tx-${id}`),
        sourceName: 'Synthetic broker statement',
        sourceRowIndex: 0,
        templateId: 'template-1',
        importBatchId: 'batch-1',
        createdAt,
        createdBy: 'operator-1',
    });
}

describe('createLedgerPendingReviewItem', () => {
    it('creates a pending item with a created history entry', () => {
        const created = item();
        expect(created.status).toBe('pending');
        expect(created.history).toHaveLength(1);
        expect(created.history[0]).toMatchObject({ action: 'created', by: 'operator-1' });
        expect(created.candidate.id).toBe('tx-review-0001');
    });

    it('refuses an invalid candidate instead of queuing it', () => {
        expect(() =>
            createLedgerPendingReviewItem({
                itemId: 'review-0001',
                candidate: candidate('tx-1', { cashAmount: new Money(1_000, Currency.INR) }),
                sourceName: 'Synthetic broker statement',
                createdAt,
                createdBy: 'operator-1',
            }),
        ).toThrow('Purchase cash amount must be negative');
    });
});

describe('review transitions', () => {
    it('approves, rejects and withdraws only from the allowed states', () => {
        const approved = approveLedgerPendingReviewItem(item(), {
            by: 'reviewer-1',
            at: new Date('2026-12-01T05:00:00.000Z'),
            note: 'Checked against the statement.',
        });
        expect(approved.status).toBe('approved');
        expect(approved.history).toHaveLength(2);
        expect(() =>
            approveLedgerPendingReviewItem(approved, { by: 'reviewer-1', at: createdAt }),
        ).toThrow('only a pending item can be approved');
        const rejected = rejectLedgerPendingReviewItem(item(), {
            by: 'reviewer-1',
            at: new Date('2026-12-01T05:00:00.000Z'),
        });
        expect(rejected.status).toBe('rejected');
        expect(() =>
            withdrawLedgerPendingReviewItem(rejected, { by: 'reviewer-1', at: createdAt }),
        ).toThrow('only a pending or approved item can be withdrawn');
        const withdrawn = withdrawLedgerPendingReviewItem(approved, {
            by: 'reviewer-1',
            at: new Date('2026-12-01T06:00:00.000Z'),
        });
        expect(withdrawn.status).toBe('withdrawn');
    });

    it('refuses a transition timestamp before the last history entry', () => {
        expect(() =>
            approveLedgerPendingReviewItem(item(), {
                by: 'reviewer-1',
                at: new Date('2026-11-30T04:00:00.000Z'),
            }),
        ).toThrow('cannot precede the last history entry');
    });
});

describe('createPendingReviewQueueFromPreview', () => {
    it('queues every valid preview candidate in order', () => {
        const { preview } = previewStatementImport(
            [
                'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
                '05-Jan-2026,INFY,BUY,10,100.00,"-1,000.00",ORD-1',
                '06-Jan-2026,INFY,BUY,5,100.00,"-500.00",ORD-2',
                '',
            ].join('\r\n'),
            {
                accountId: 'account-1',
                currency: Currency.INR,
                dateColumn: 'TradeDate',
                dateFormat: 'dd-mmm-yyyy',
                instrumentColumn: 'Symbol',
                externalReferenceColumn: 'OrderId',
                sideColumn: 'Side',
                quantityColumn: 'Qty',
                unitPriceColumn: 'Price',
                amountColumn: 'Amount',
            },
            {
                sourceName: 'Synthetic broker statement',
                parsedAt: createdAt,
                recordedAt: createdAt,
            },
        );
        const queue = createPendingReviewQueueFromPreview(preview, {
            sourceName: 'Synthetic broker statement',
            createdAt,
            createdBy: 'operator-1',
            templateId: 'template-1',
            importBatchId: 'batch-1',
        });
        expect(queue.itemCount).toBe(2);
        expect(queue.pendingCount).toBe(2);
        expect(queue.items[0]?.candidate.externalReference).toBe('ORD-1');
        expect(queue.items[1]?.candidate.externalReference).toBe('ORD-2');
    });
});

describe('commitApprovedPendingReviewItems', () => {
    it('commits approved items through the import gate and marks them applied', () => {
        let queue = createLedgerPendingReviewQueue({
            sourceName: 'Synthetic broker statement',
            createdAt,
        });
        queue = appendLedgerPendingReviewItemToQueue(queue, item('review-0001'));
        queue = appendLedgerPendingReviewItemToQueue(queue, item('review-0002'));
        const approvedOne = approveLedgerPendingReviewItem(
            required(queue.items[0], 'first queue item'),
            {
                by: 'reviewer-1',
                at: new Date('2026-12-01T05:00:00.000Z'),
            },
        );
        queue = updateLedgerPendingReviewItemInQueue(queue, approvedOne);
        const result = commitApprovedPendingReviewItems(queue, new InvestmentLedger(), {
            sourceName: 'Synthetic broker statement',
            importedAt,
            committedBy: 'operator-1',
        });
        expect(result.committedCount).toBe(1);
        expect(result.rejectedCount).toBe(0);
        expect(result.ledger.transactions).toHaveLength(1);
        expect(result.queue.appliedCount).toBe(1);
        expect(result.queue.pendingCount).toBe(1);
        const applied = required(result.queue.items[0], 'first queue item');
        expect(applied.status).toBe('applied');
        expect(applied.appliedTransactionId).toBe('tx-review-0001');
        expect(applied.history.map((entry) => entry.action)).toEqual([
            'created',
            'approved',
            'applied',
        ]);
    });

    it('leaves a duplicate-approved item approved with the rejection reason', () => {
        const preview = {
            sourceName: 'Synthetic broker statement',
            candidateCount: 1,
            validCount: 1,
            candidates: [candidate('tx-1')],
        } as InvestmentLedgerImportPreview;
        let queue = createPendingReviewQueueFromPreview(preview, {
            sourceName: 'Synthetic broker statement',
            createdAt,
            createdBy: 'operator-1',
        });
        // The same event is already in the ledger under the same id.
        const first = commitApprovedPendingReviewItems(
            updateLedgerPendingReviewItemInQueue(
                queue,
                approveLedgerPendingReviewItem(required(queue.items[0], 'first queue item'), {
                    by: 'reviewer-1',
                    at: new Date('2026-12-01T05:00:00.000Z'),
                }),
            ),
            new InvestmentLedger(),
            { sourceName: 'Synthetic broker statement', importedAt, committedBy: 'operator-1' },
        );
        expect(first.committedCount).toBe(1);
        queue = first.queue;
        // A second item for the same event, approved separately.
        const duplicate = createLedgerPendingReviewItem({
            itemId: 'review-0002',
            candidate: candidate('tx-1'),
            sourceName: 'Synthetic broker statement',
            createdAt,
            createdBy: 'operator-1',
        });
        queue = appendLedgerPendingReviewItemToQueue(queue, duplicate);
        queue = updateLedgerPendingReviewItemInQueue(
            queue,
            approveLedgerPendingReviewItem(required(queue.items[1], 'second queue item'), {
                by: 'reviewer-1',
                at: new Date('2026-12-01T05:00:00.000Z'),
            }),
        );
        const second = commitApprovedPendingReviewItems(queue, first.ledger, {
            sourceName: 'Synthetic broker statement',
            importedAt,
            committedBy: 'operator-1',
        });
        expect(second.committedCount).toBe(0);
        expect(second.rejectedCount).toBe(1);
        expect(second.rejected[0]?.reason).toMatch(/already contains transaction id/);
        expect(second.queue.items[1]?.status).toBe('approved');
        expect(second.ledger.transactions).toHaveLength(1);
    });

    it('commits nothing when nothing is approved', () => {
        const queue = appendLedgerPendingReviewItemToQueue(
            createLedgerPendingReviewQueue({ sourceName: 'Synthetic broker statement', createdAt }),
            item(),
        );
        const result = commitApprovedPendingReviewItems(queue, new InvestmentLedger(), {
            sourceName: 'Synthetic broker statement',
            importedAt,
            committedBy: 'operator-1',
        });
        expect(result.committedCount).toBe(0);
        expect(result.ledger.transactions).toHaveLength(0);
    });
});

describe('queue serialization', () => {
    it('round-trips and refuses a rewritten history', () => {
        let queue = createLedgerPendingReviewQueue({
            sourceName: 'Synthetic broker statement',
            createdAt,
        });
        queue = appendLedgerPendingReviewItemToQueue(queue, item());
        const parsed = parseLedgerPendingReviewQueue(serializeLedgerPendingReviewQueue(queue));
        expect(parsed).toEqual(queue);
        const tampered = JSON.parse(serializeLedgerPendingReviewQueue(queue)) as {
            items: Array<Record<string, unknown>>;
        };
        const history = required(
            tampered.items[0]?.['history'] as Array<Record<string, unknown>> | undefined,
            'first item history',
        );
        required(history[0], 'first history entry')['by'] = 'someone-else';
        expect(() => parseLedgerPendingReviewQueue(JSON.stringify(tampered))).toThrow(
            'must start with a created entry',
        );
    });

    it('refuses a duplicate item id', () => {
        let queue = createLedgerPendingReviewQueue({
            sourceName: 'Synthetic broker statement',
            createdAt,
        });
        queue = appendLedgerPendingReviewItemToQueue(queue, item());
        expect(() => appendLedgerPendingReviewItemToQueue(queue, item())).toThrow(
            'already contains item',
        );
    });
});
