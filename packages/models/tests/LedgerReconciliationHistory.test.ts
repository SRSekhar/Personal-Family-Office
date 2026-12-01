import { describe, expect, it } from 'vitest';

import {
    appendLedgerReconciliationHistoryEntry,
    createLedgerReconciliationHistory,
    createLedgerReconciliationHistoryEntry,
    ledgerReconciliationReportDigest,
    parseLedgerReconciliationHistory,
    serializeLedgerReconciliationHistory,
    type LedgerReconciliationHistoryEntry,
} from '../src/investments/LedgerReconciliationHistory.js';

const createdAt = new Date('2026-12-01T04:00:00.000Z');
const asOf = new Date('2026-03-01T00:00:00.000Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');

const reportText = JSON.stringify({
    sourceName: 'Synthetic reconciliation check',
    status: 'reconciled',
});

function entry(overrides: Record<string, unknown> = {}): LedgerReconciliationHistoryEntry {
    return createLedgerReconciliationHistoryEntry({
        entryId: 'run-1',
        reportKind: 'holdings-cash',
        asOf,
        generatedAt,
        sourceName: 'Synthetic reconciliation check',
        status: 'reconciled',
        transactionCount: 12,
        findingCount: 0,
        mismatchCount: 0,
        unmatchedCount: 0,
        ambiguousCount: 0,
        reportText,
        ...overrides,
    });
}

describe('createLedgerReconciliationHistoryEntry', () => {
    it('digests the report text and records the run', () => {
        const created = entry();
        expect(created.reportDigest).toBe(ledgerReconciliationReportDigest(reportText));
        expect(created.reportDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(created.asOf).toBe('2026-03-01T00:00:00.000Z');
    });

    it('refuses finding counts that do not add up', () => {
        expect(() => entry({ findingCount: 2, mismatchCount: 1 })).toThrow(
            'findingCount must equal mismatchCount',
        );
    });

    it('refuses an empty report text', () => {
        expect(() => entry({ reportText: '' })).toThrow('non-empty report text');
    });
});

describe('LedgerReconciliationHistory', () => {
    it('appends runs, recomputes counts and round-trips', () => {
        let history = createLedgerReconciliationHistory({
            sourceName: 'Synthetic reconciliation check',
            createdAt,
        });
        history = appendLedgerReconciliationHistoryEntry(history, entry());
        history = appendLedgerReconciliationHistoryEntry(
            history,
            entry({
                entryId: 'run-2',
                reportKind: 'income',
                status: 'differences-found',
                findingCount: 2,
                mismatchCount: 1,
                unmatchedCount: 1,
                reportText: JSON.stringify({ status: 'differences-found', n: 2 }),
            }),
        );
        expect(history.entryCount).toBe(2);
        expect(history.reconciledCount).toBe(1);
        expect(history.differencesFoundCount).toBe(1);
        expect(history.findingCount).toBe(2);
        const parsed = parseLedgerReconciliationHistory(
            serializeLedgerReconciliationHistory(history),
        );
        expect(parsed).toEqual(history);
    });

    it('refuses a duplicate entry id', () => {
        let history = createLedgerReconciliationHistory({
            sourceName: 'Synthetic reconciliation check',
            createdAt,
        });
        history = appendLedgerReconciliationHistoryEntry(history, entry());
        expect(() => appendLedgerReconciliationHistoryEntry(history, entry())).toThrow(
            'already contains entry',
        );
    });

    it('refuses re-recording the same run under a new id', () => {
        let history = createLedgerReconciliationHistory({
            sourceName: 'Synthetic reconciliation check',
            createdAt,
        });
        history = appendLedgerReconciliationHistoryEntry(history, entry());
        expect(() =>
            appendLedgerReconciliationHistoryEntry(history, entry({ entryId: 'run-2' })),
        ).toThrow('already contains the holdings-cash run');
    });

    it('refuses a hand-edited count', () => {
        const history = appendLedgerReconciliationHistoryEntry(
            createLedgerReconciliationHistory({
                sourceName: 'Synthetic reconciliation check',
                createdAt,
            }),
            entry(),
        );
        const parsed = JSON.parse(serializeLedgerReconciliationHistory(history)) as Record<
            string,
            unknown
        >;
        parsed['findingCount'] = 5;
        expect(() => parseLedgerReconciliationHistory(JSON.stringify(parsed))).toThrow(
            'counts do not match',
        );
    });

    it('refuses a non-digest reportDigest', () => {
        expect(() => entry({ reportText: reportText })).not.toThrow();
        const bad = {
            ...entry(),
            reportDigest: 'not-a-digest',
        };
        const history = createLedgerReconciliationHistory({
            sourceName: 'Synthetic reconciliation check',
            createdAt,
        });
        expect(() => appendLedgerReconciliationHistoryEntry(history, bad)).toThrow(
            'lowercase 64-hex SHA-256',
        );
    });
});
