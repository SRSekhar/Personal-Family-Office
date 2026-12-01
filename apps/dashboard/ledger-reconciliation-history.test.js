import { describe, expect, it } from 'vitest';
import { validateLedgerReconciliationHistory } from './ledger-reconciliation-history.js';

const DIGEST = 'a'.repeat(64);
const OTHER_DIGEST = 'b'.repeat(64);

function validEntry(overrides = {}) {
    return {
        entryId: 'entry-1',
        reportKind: 'holdings-cash',
        asOf: '2026-01-31T00:00:00.000Z',
        generatedAt: '2026-02-01T00:00:00.000Z',
        sourceName: 'statement.csv',
        status: 'reconciled',
        transactionCount: 12,
        mismatchCount: 0,
        unmatchedCount: 0,
        ambiguousCount: 0,
        findingCount: 0,
        reportDigest: DIGEST,
        ...overrides,
    };
}

describe('validateLedgerReconciliationHistory', () => {
    it('accepts a valid entry and an empty history', () => {
        const result = validateLedgerReconciliationHistory({
            ledgerReconciliationHistory: [validEntry()],
        });
        expect(result.ledgerReconciliationHistory).toHaveLength(1);
        expect(validateLedgerReconciliationHistory({ ledgerReconciliationHistory: [] })).toEqual({
            ledgerReconciliationHistory: [],
        });
    });

    it('rejects a non-array history', () => {
        expect(() =>
            validateLedgerReconciliationHistory({ ledgerReconciliationHistory: {} }),
        ).toThrow('must be an array');
    });

    it('rejects unknown fields', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry({ extra: true })],
            }),
        ).toThrow('unknown field');
    });

    it('rejects an unknown report kind and status', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry({ reportKind: 'tax' })],
            }),
        ).toThrow('reportKind must be one of');
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry({ status: 'pending' })],
            }),
        ).toThrow('status must be one of');
    });

    it('rejects non-canonical timestamps and negative counts', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry({ asOf: '2026-01-31' })],
            }),
        ).toThrow('canonical ISO-8601');
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry({ mismatchCount: -1 })],
            }),
        ).toThrow('non-negative integer');
    });

    it('rejects a findingCount that does not equal the sum of the finding kinds', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [
                    validEntry({
                        status: 'differences-found',
                        mismatchCount: 1,
                        unmatchedCount: 2,
                        ambiguousCount: 1,
                        findingCount: 3,
                    }),
                ],
            }),
        ).toThrow('findingCount must equal');
        const ok = validateLedgerReconciliationHistory({
            ledgerReconciliationHistory: [
                validEntry({
                    status: 'differences-found',
                    mismatchCount: 1,
                    unmatchedCount: 2,
                    ambiguousCount: 1,
                    findingCount: 4,
                }),
            ],
        });
        expect(ok.ledgerReconciliationHistory[0].findingCount).toBe(4);
    });

    it('rejects a digest that is not a lowercase 64-hex SHA-256 hash', () => {
        for (const digest of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), 42]) {
            expect(() =>
                validateLedgerReconciliationHistory({
                    ledgerReconciliationHistory: [validEntry({ reportDigest: digest })],
                }),
            ).toThrow('lowercase 64-hex SHA-256');
        }
    });

    it('rejects duplicate entry ids', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [validEntry(), validEntry()],
            }),
        ).toThrow('IDs must be unique');
    });

    it('rejects a duplicate run for the same digest, source and as-of', () => {
        expect(() =>
            validateLedgerReconciliationHistory({
                ledgerReconciliationHistory: [
                    validEntry(),
                    validEntry({ entryId: 'entry-2' }),
                ],
            }),
        ).toThrow('duplicate run');
    });

    it('accepts the same digest for a different source or as-of', () => {
        const result = validateLedgerReconciliationHistory({
            ledgerReconciliationHistory: [
                validEntry(),
                validEntry({ entryId: 'entry-2', sourceName: 'other.csv' }),
                validEntry({ entryId: 'entry-3', reportDigest: OTHER_DIGEST }),
            ],
        });
        expect(result.ledgerReconciliationHistory).toHaveLength(3);
    });
});
