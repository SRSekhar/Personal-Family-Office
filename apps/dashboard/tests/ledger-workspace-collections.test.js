import { describe, expect, it } from 'vitest';

import {
    INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
    LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY,
    LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY,
    persistLedgerWorkspaceCollections,
    readLedgerWorkspaceCollections,
} from '../ledger-workspace-collections.js';

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); },
        snapshot() { return Object.fromEntries(values); },
    };
}

function correctionLog(overrides = {}) {
    return {
        schemaVersion: 1,
        sourceName: 'PFO correction proposals',
        createdAt: '2026-12-12T00:00:00.000Z',
        proposalCount: 0,
        proposedCount: 0,
        approvedCount: 0,
        appliedCount: 0,
        rejectedCount: 0,
        withdrawnCount: 0,
        proposals: [],
        ...overrides,
    };
}

function findingsLog(overrides = {}) {
    return {
        schemaVersion: 1,
        sourceName: 'PFO reconciliation findings',
        createdAt: '2026-12-12T00:00:00.000Z',
        totalChecks: 0,
        reconciledChecks: 0,
        checksWithFindings: 0,
        totalFindings: 0,
        totalMismatches: 0,
        totalUnmatched: 0,
        totalAmbiguous: 0,
        entries: [],
        ...overrides,
    };
}

function outcomeReport(overrides = {}) {
    return {
        schemaVersion: 1,
        format: 'json',
        sourceName: 'broker-statement.json',
        parsedAt: '2026-12-12T00:00:00.000Z',
        committedAt: '2026-12-12T00:01:00.000Z',
        candidateCount: 0,
        rows: [],
        committedCount: 0,
        committedWithReviewCount: 0,
        skippedInvalidCount: 0,
        skippedDuplicateCount: 0,
        skippedSuspectedCount: 0,
        alreadyCommittedCount: 0,
        sessionChecksum: 'a1b2c3d4',
        ...overrides,
    };
}

describe('v16 ledger workspace collection adapters', () => {
    it('reads the two append-only log documents and import outcomes without flattening or dropping metadata', () => {
        const correction = correctionLog();
        const findings = findingsLog();
        const outcomes = [outcomeReport()];
        const storage = memoryStorage({
            [LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY]: JSON.stringify(correction),
            [LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY]: JSON.stringify(findings),
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify(outcomes),
        });

        expect(readLedgerWorkspaceCollections(storage)).toEqual({
            ledgerCorrectionProposals: [correction],
            ledgerReconciliationFindings: [findings],
            investmentLedgerImportOutcomes: outcomes,
            investmentLedgerImportSessions: [],
            ledgerReconciliationRuns: [],
        });
    });

    it('round-trips all three collections through workspace backup restore', () => {
        const correction = correctionLog();
        const findings = findingsLog();
        const outcomes = [outcomeReport()];
        const source = memoryStorage({
            [LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY]: JSON.stringify(correction),
            [LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY]: JSON.stringify(findings),
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify(outcomes),
        });
        const backup = {
            schemaVersion: 16,
            ...readLedgerWorkspaceCollections(source),
        };
        const restored = memoryStorage();

        persistLedgerWorkspaceCollections(restored, backup);

        expect(readLedgerWorkspaceCollections(restored)).toEqual({
            ledgerCorrectionProposals: [correction],
            ledgerReconciliationFindings: [findings],
            investmentLedgerImportOutcomes: outcomes,
            investmentLedgerImportSessions: [],
            ledgerReconciliationRuns: [],
        });
    });

    it('removes absent append-only logs and persists an empty outcomes collection on restore', () => {
        const storage = memoryStorage({
            [LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY]: JSON.stringify(correctionLog()),
            [LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY]: JSON.stringify(findingsLog()),
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify([outcomeReport()]),
        });

        persistLedgerWorkspaceCollections(storage, {
            schemaVersion: 16,
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
        });

        expect(storage.getItem(LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY)).toBeNull();
        expect(storage.getItem(LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY)).toBeNull();
        expect(JSON.parse(storage.getItem(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY))).toEqual([]);
    });

    it('persists only the collections a partial backup carries, preserving the rest', () => {
        const storage = memoryStorage({
            [LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY]: JSON.stringify(correctionLog()),
            [LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY]: JSON.stringify(findingsLog()),
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify([outcomeReport()]),
        });
        // Partial backup: only findings carried. Previously the
        // restore caller skipped the persist unless all three core
        // collections were present, leaving stale mirrors.
        persistLedgerWorkspaceCollections(storage, {
            schemaVersion: 16,
            ledgerReconciliationFindings: [],
        });
        expect(storage.getItem(LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY)).toBeNull();
        expect(storage.getItem(LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY)).not.toBeNull();
        expect(JSON.parse(storage.getItem(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY)))
            .toHaveLength(1);
        // Malformed carried collection writes nothing at all.
        expect(() => persistLedgerWorkspaceCollections(storage, {
            schemaVersion: 16,
            ledgerCorrectionProposals: [],
            investmentLedgerImportOutcomes: [{ bogus: true }],
        })).toThrow();
        expect(storage.getItem(LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY)).not.toBeNull();
    });

    it('fails closed on malformed stored logs or outcome reports', () => {
        const invalidCorrection = memoryStorage({
            [LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY]: JSON.stringify({ ...correctionLog(), proposalCount: 1 }),
        });
        expect(() => readLedgerWorkspaceCollections(invalidCorrection)).toThrow();

        const invalidFindings = memoryStorage({
            [LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY]: JSON.stringify({ ...findingsLog(), totalChecks: 1 }),
        });
        expect(() => readLedgerWorkspaceCollections(invalidFindings)).toThrow();

        const invalidOutcome = memoryStorage({
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify([outcomeReport({ sessionChecksum: 'BAD' })]),
        });
        expect(() => readLedgerWorkspaceCollections(invalidOutcome)).toThrow(/sessionChecksum/);
    });

    it('reads through the shared snapshot for localStorage: one frozen parse, never stale, corrupt throws', () => {
        const storage = memoryStorage({
            [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY]: JSON.stringify([outcomeReport()]),
        });
        const previous = globalThis.localStorage;
        globalThis.localStorage = storage;
        try {
            const first = readLedgerWorkspaceCollections(storage);
            const second = readLedgerWorkspaceCollections(storage);
            // Same raw string: the identical frozen parse is reused
            // instead of re-parsing the collection per payload.
            expect(second.investmentLedgerImportOutcomes)
                .toBe(first.investmentLedgerImportOutcomes);
            expect(Object.isFrozen(first.investmentLedgerImportOutcomes)).toBe(true);
            // An external write changes the raw string, so the next
            // read can never serve the stale collection.
            storage.setItem(
                INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
                JSON.stringify([outcomeReport({ sourceName: 'other-statement.json' })]),
            );
            const third = readLedgerWorkspaceCollections(storage);
            expect(third.investmentLedgerImportOutcomes)
                .not.toBe(first.investmentLedgerImportOutcomes);
            expect(third.investmentLedgerImportOutcomes[0].sourceName)
                .toBe('other-statement.json');
            // Corrupt JSON throws (labelled) instead of dropping the
            // collection from the payload.
            storage.setItem(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, '{not json');
            expect(() => readLedgerWorkspaceCollections(storage))
                .toThrow(/Investment ledger import outcomes storage is not valid JSON/);
        } finally {
            if (previous === undefined) delete globalThis.localStorage;
            else globalThis.localStorage = previous;
        }
    });

    it('rejects multiple log documents rather than silently choosing one', () => {
        const storage = memoryStorage();
        expect(() => persistLedgerWorkspaceCollections(storage, {
            schemaVersion: 16,
            ledgerCorrectionProposals: [correctionLog(), correctionLog()],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
        })).toThrow(/zero or one/);
    });
});

describe('ledger reconciliation runs collection (Mission 9, sequence 3)', () => {
    function reconciliationRun(overrides = {}) {
        return {
            schemaVersion: 1,
            runId: 'recon-run-1',
            statementId: 'statement-1',
            kind: 'transactions',
            accountId: 'account-1',
            currency: 'INR',
            sourceName: 'Synthetic broker statement',
            periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAtCutoff: '2026-02-01T00:00:00.000Z',
            generatedAt: '2026-02-01T01:00:00.000Z',
            checkedBy: 'operator',
            status: 'incomplete',
            counts: {
                matched: 1, unmatchedStatement: 1, unmatchedLedger: 0,
                mismatched: 0, ambiguous: 0, duplicates: 0,
            },
            rows: [
                {
                    sourceRowId: 'row-1', transactionId: 'tx-1', status: 'matched',
                    expectedPaise: -20000, actualPaise: -20000,
                },
                {
                    sourceRowId: 'row-2', status: 'unmatched-statement',
                    expectedPaise: 25000, reason: 'No ledger transaction matches.',
                },
            ],
            reportDigest: 'a'.repeat(64),
            ...overrides,
        };
    }

    it('round-trips persisted runs through backup restore', () => {
        const backup = {
            schemaVersion: 16,
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
            ledgerReconciliationRuns: [reconciliationRun()],
        };
        const restored = memoryStorage();
        persistLedgerWorkspaceCollections(restored, backup);
        expect(readLedgerWorkspaceCollections(restored).ledgerReconciliationRuns)
            .toEqual([reconciliationRun()]);
    });

    it('refuses malformed runs instead of dropping them', () => {
        const base = {
            schemaVersion: 16,
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
        };
        expect(() => persistLedgerWorkspaceCollections(memoryStorage(), {
            ...base,
            ledgerReconciliationRuns: [reconciliationRun({
                counts: {
                    matched: 99, unmatchedStatement: 1, unmatchedLedger: 0,
                    mismatched: 0, ambiguous: 0, duplicates: 0,
                },
            })],
        })).toThrow(/counts\.matched/);
        expect(() => persistLedgerWorkspaceCollections(memoryStorage(), {
            ...base,
            ledgerReconciliationRuns: [reconciliationRun(), reconciliationRun()],
        })).toThrow(/duplicate run/);
        expect(() => persistLedgerWorkspaceCollections(memoryStorage(), {
            ...base,
            ledgerReconciliationRuns: 'not-an-array',
        })).toThrow();
    });
});
