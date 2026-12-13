import { describe, expect, it } from 'vitest';
import { validateLedgerPendingReviewQueue } from './ledger-pending-review.js';

function validCandidate(overrides = {}) {
    return {
        id: 'tx-1',
        accountId: 'acc-1',
        instrumentId: 'INFY',
        type: 'Purchase',
        date: '2026-01-05T00:00:00.000Z',
        recordedAt: '2026-01-05T00:00:00.000Z',
        quantity: 2,
        unitPricePaise: 10000,
        cashAmountPaise: -20000,
        currency: 'INR',
        ...overrides,
    };
}

function validItem(overrides = {}) {
    return {
        itemId: 'item-1',
        sourceRowIndex: 0,
        sourceName: 'statement.csv',
        candidate: validCandidate(),
        createdAt: '2026-01-05T00:00:00.000Z',
        createdBy: 'operator',
        status: 'pending',
        history: [{ at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' }],
        ...overrides,
    };
}

function approvedItem(overrides = {}) {
    return validItem({
        status: 'approved',
        history: [
            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' },
            { at: '2026-01-06T00:00:00.000Z', by: 'reviewer', action: 'approved' },
        ],
        ...overrides,
    });
}

describe('validateLedgerPendingReviewQueue', () => {
    it('accepts a valid pending item', () => {
        const result = validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: [validItem()] });
        expect(result.ledgerPendingReviewQueue).toHaveLength(1);
        expect(result.ledgerPendingReviewQueue[0].status).toBe('pending');
    });

    it('accepts an empty queue', () => {
        expect(validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: [] })).toEqual({
            ledgerPendingReviewQueue: [],
        });
    });

    it('rejects a non-array queue', () => {
        expect(() => validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: {} })).toThrow(
            'must be an array',
        );
    });

    it('rejects unknown item, candidate and history fields', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ extra: true })],
            }),
        ).toThrow('unknown field');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ candidate: validCandidate({ extra: 1 }) })],
            }),
        ).toThrow('unknown field');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created', extra: 1 },
                        ],
                    }),
                ],
            }),
        ).toThrow('unknown field');
    });

    it('accepts an item without sourceRowIndex and with templateId and importBatchId', () => {
        const item = validItem();
        delete item.sourceRowIndex;
        item.templateId = 'template-1';
        item.importBatchId = 'batch-1';
        const result = validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: [item] });
        expect(result.ledgerPendingReviewQueue[0].templateId).toBe('template-1');
        expect(result.ledgerPendingReviewQueue[0].importBatchId).toBe('batch-1');
        expect(result.ledgerPendingReviewQueue[0].sourceRowIndex).toBeUndefined();
    });

    it('rejects a negative sourceRowIndex', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ sourceRowIndex: -1 })],
            }),
        ).toThrow('non-negative integer');
    });

    it('rejects a candidate with a zero cash amount and a non-integer paise amount', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({ candidate: validCandidate({ cashAmountPaise: 0 }) }),
                ],
            }),
        ).toThrow('must be non-zero');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({ candidate: validCandidate({ cashAmountPaise: 1.5 }) }),
                ],
            }),
        ).toThrow('integer number of paise');
    });

    it('rejects a trade candidate whose cash does not equal quantity times unit price', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({ candidate: validCandidate({ cashAmountPaise: -19999 }) }),
                ],
            }),
        ).toThrow('must equal quantity multiplied by unitPricePaise exactly');
    });

    it('rejects a trade candidate missing quantity or unit price, and a non-trade candidate carrying them', () => {
        const noQuantity = validCandidate();
        delete noQuantity.quantity;
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ candidate: noQuantity })],
            }),
        ).toThrow('require a positive quantity');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        candidate: validCandidate({
                            type: 'Dividend',
                            quantity: undefined,
                            unitPricePaise: undefined,
                            cashAmountPaise: 500,
                        }),
                    }),
                ],
            }),
        ).not.toThrow();
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        candidate: validCandidate({
                            type: 'Dividend',
                            cashAmountPaise: 500,
                        }),
                    }),
                ],
            }),
        ).toThrow('non-trade transactions cannot specify quantity or unitPricePaise');
    });

    it('rejects a candidate whose cash sign is wrong for its type', () => {
        // Item creation runs the candidate through the transaction
        // constructor, so a bad sign fails at creation, not at commit.
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({ candidate: validCandidate({ cashAmountPaise: 20000 }) }),
                ],
            }),
        ).toThrow('purchase cash amount must be negative');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        candidate: validCandidate({
                            type: 'Dividend',
                            quantity: undefined,
                            unitPricePaise: undefined,
                            cashAmountPaise: -500,
                        }),
                    }),
                ],
            }),
        ).toThrow('dividend and interest cash amounts must be positive');
    });

    it('rejects a cash-account link without an account and a link that predates the record', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        candidate: validCandidate({
                            cashAccountLinkedAt: '2026-01-05T00:00:00.000Z',
                        }),
                    }),
                ],
            }),
        ).toThrow('cashAccountLinkedAt requires a cashAccountId');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        candidate: validCandidate({
                            cashAccountId: 'cash-1',
                            cashAccountLinkedAt: '2026-01-04T00:00:00.000Z',
                        }),
                    }),
                ],
            }),
        ).toThrow('cashAccountLinkedAt must not precede recordedAt');
    });

    it('rejects a history that does not start with created matching createdAt and createdBy', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'approved' },
                        ],
                        status: 'approved',
                    }),
                ],
            }),
        ).toThrow('must start with a created entry');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        history: [
                            { at: '2026-01-06T00:00:00.000Z', by: 'operator', action: 'created' },
                        ],
                    }),
                ],
            }),
        ).toThrow('must match createdAt');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'someone-else', action: 'created' },
                        ],
                    }),
                ],
            }),
        ).toThrow('must match createdBy');
    });

    it('rejects a history with decreasing timestamps and with two created entries', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    approvedItem({
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' },
                            { at: '2026-01-04T00:00:00.000Z', by: 'reviewer', action: 'approved' },
                        ],
                    }),
                ],
            }),
        ).toThrow('must not decrease');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' },
                            { at: '2026-01-06T00:00:00.000Z', by: 'operator', action: 'created' },
                        ],
                    }),
                ],
            }),
        ).toThrow('exactly one created entry');
    });

    it('rejects an illegal transition and a status that does not match the history', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [
                    validItem({
                        status: 'applied',
                        appliedTransactionId: 'tx-1',
                        appliedAt: '2026-01-07T00:00:00.000Z',
                        history: [
                            { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' },
                            { at: '2026-01-06T00:00:00.000Z', by: 'reviewer', action: 'applied' },
                        ],
                    }),
                ],
            }),
        ).toThrow('cannot move from pending to applied');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [approvedItem({ status: 'pending' })],
            }),
        ).toThrow('status must match its history');
    });

    it('accepts an applied item whose appliedAt matches its applied entry, and rejects a mismatch', () => {
        const applied = approvedItem({
            status: 'applied',
            appliedTransactionId: 'tx-1',
            appliedAt: '2026-01-07T00:00:00.000Z',
            history: [
                { at: '2026-01-05T00:00:00.000Z', by: 'operator', action: 'created' },
                { at: '2026-01-06T00:00:00.000Z', by: 'reviewer', action: 'approved' },
                { at: '2026-01-07T00:00:00.000Z', by: 'operator', action: 'applied' },
            ],
        });
        const result = validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: [applied] });
        expect(result.ledgerPendingReviewQueue[0].appliedTransactionId).toBe('tx-1');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [approvedItem({ ...applied, appliedAt: '2026-01-08T00:00:00.000Z' })],
            }),
        ).toThrow('appliedAt must match its applied history entry');
    });

    it('rejects applied fields on a non-applied item', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ appliedTransactionId: 'tx-1' })],
            }),
        ).toThrow('must be absent unless the item is applied');
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [approvedItem({ status: 'applied' })],
            }),
        ).toThrow('appliedTransactionId');
    });

    it('rejects duplicate item ids', () => {
        expect(() =>
            validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem(), validItem()],
            }),
        ).toThrow('IDs must be unique');
    });
});

describe('Mission 9 S7 candidate types and provenance', () => {
    function transferCandidate(overrides = {}) {
        return validCandidate({
            type: 'Transfer',
            quantity: 2,
            unitPricePaise: undefined,
            cashAmountPaise: 0,
            destinationAccountId: 'acc-2',
            ...overrides,
        });
    }
    function depositCandidate(overrides = {}) {
        return validCandidate({
            type: 'Deposit',
            instrumentId: '',
            quantity: undefined,
            unitPricePaise: undefined,
            cashAmountPaise: 50000,
            ...overrides,
        });
    }
    function withdrawalCandidate(overrides = {}) {
        return depositCandidate({ type: 'Withdrawal', cashAmountPaise: -50000, ...overrides });
    }
    const queueWith = (candidate) => () =>
        validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: [validItem({ candidate })] });

    it('accepts Transfer, Deposit and Withdrawal candidates and preserves destinationAccountId', () => {
        for (const candidate of [transferCandidate(), depositCandidate(), withdrawalCandidate()]) {
            const result = validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ candidate })],
            });
            expect(result.ledgerPendingReviewQueue[0].candidate).toEqual(candidate);
        }
    });

    it('adds no destinationAccountId or provenance to a legacy candidate', () => {
        const result = validateLedgerPendingReviewQueue({
            ledgerPendingReviewQueue: [validItem()],
        });
        expect(result.ledgerPendingReviewQueue[0].candidate).not.toHaveProperty(
            'destinationAccountId',
        );
        expect(result.ledgerPendingReviewQueue[0].candidate).not.toHaveProperty('provenance');
    });

    it('refuses Transfer shape violations', () => {
        expect(queueWith(transferCandidate({ destinationAccountId: undefined }))).toThrow(
            'destinationAccountId must be a non-empty string',
        );
        expect(queueWith(transferCandidate({ destinationAccountId: '  ' }))).toThrow(
            'destinationAccountId must be a non-empty string',
        );
        expect(queueWith(transferCandidate({ destinationAccountId: 'acc-1' }))).toThrow(
            'must differ from accountId',
        );
        expect(queueWith(transferCandidate({ quantity: undefined }))).toThrow(
            'transfer transactions require a positive quantity',
        );
        expect(queueWith(transferCandidate({ quantity: 0 }))).toThrow(
            'transfer transactions require a positive quantity',
        );
        expect(queueWith(transferCandidate({ quantity: -1 }))).toThrow(
            'transfer transactions require a positive quantity',
        );
        expect(queueWith(transferCandidate({ unitPricePaise: 10000 }))).toThrow(
            'transfer transactions cannot specify unitPricePaise',
        );
        expect(queueWith(transferCandidate({ cashAmountPaise: 1 }))).toThrow(
            'transfer cashAmountPaise must be exactly zero',
        );
        expect(queueWith(transferCandidate({ instrumentId: '' }))).toThrow(
            'instrumentId must be a non-empty string',
        );
    });

    it('refuses Deposit and Withdrawal shape violations', () => {
        expect(queueWith(depositCandidate({ instrumentId: 'INFY' }))).toThrow(
            'cash-only and must have an empty instrumentId',
        );
        expect(queueWith(depositCandidate({ instrumentId: undefined }))).toThrow(
            'cash-only and must have an empty instrumentId',
        );
        expect(queueWith(depositCandidate({ quantity: 1 }))).toThrow(
            'non-trade transactions cannot specify quantity or unitPricePaise',
        );
        expect(queueWith(depositCandidate({ unitPricePaise: 100 }))).toThrow(
            'non-trade transactions cannot specify quantity or unitPricePaise',
        );
        expect(queueWith(depositCandidate({ destinationAccountId: 'acc-2' }))).toThrow(
            'only transfer transactions may specify destinationAccountId',
        );
        expect(queueWith(depositCandidate({ cashAmountPaise: -1 }))).toThrow(
            'deposit cash amount must be positive',
        );
        expect(queueWith(depositCandidate({ cashAmountPaise: 0 }))).toThrow('must be non-zero');
        expect(queueWith(withdrawalCandidate({ cashAmountPaise: 1 }))).toThrow(
            'withdrawal cash amount must be negative',
        );
        expect(queueWith(withdrawalCandidate({ instrumentId: 'INFY' }))).toThrow(
            'cash-only and must have an empty instrumentId',
        );
    });

    it('refuses destinationAccountId on existing types and an Other type', () => {
        expect(queueWith(validCandidate({ destinationAccountId: 'acc-2' }))).toThrow(
            'only transfer transactions may specify destinationAccountId',
        );
        expect(queueWith(validCandidate({ type: 'Other' }))).toThrow('type must be one of');
    });

    it('preserves valid provenance through queue validation', () => {
        for (const provenance of [
            { source: 'manual' },
            { source: 'manual', sourceId: 'operator' },
            { source: 'provider-sync' },
            { source: 'import-session', sourceId: 'session-1' },
            { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
            { source: 'pending-review', sourceId: 'item-1' },
        ]) {
            const candidate = transferCandidate({ provenance });
            const result = validateLedgerPendingReviewQueue({
                ledgerPendingReviewQueue: [validItem({ candidate })],
            });
            expect(result.ledgerPendingReviewQueue[0].candidate.provenance).toEqual(provenance);
        }
    });

    it('refuses invalid provenance', () => {
        expect(queueWith(validCandidate({ provenance: 'manual' }))).toThrow(
            'provenance must be an object',
        );
        expect(queueWith(validCandidate({ provenance: { source: 'guess' } }))).toThrow(
            'provenance source must be one of',
        );
        expect(queueWith(validCandidate({ provenance: { source: 'manual', extra: 1 } }))).toThrow(
            'provenance has unknown field(s): extra',
        );
        expect(queueWith(validCandidate({ provenance: { source: 'import-session' } }))).toThrow(
            'requires a sourceId',
        );
        expect(
            queueWith(
                validCandidate({ provenance: { source: 'pending-review', sourceId: '  ' } }),
            ),
        ).toThrow('provenance sourceId must be a non-empty string');
        expect(
            queueWith(validCandidate({ provenance: { source: 'manual', sourceId: 7 } })),
        ).toThrow('provenance sourceId must be a non-empty string');
    });
});
