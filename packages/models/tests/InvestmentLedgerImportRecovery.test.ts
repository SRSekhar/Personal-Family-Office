import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';

import {
    Currency,
    InvestmentLedger,
    InvestmentTransaction,
    InvestmentTransactionType,
    Money,
} from '../src/index.js';
import {
    commitInvestmentLedgerImportPartial,
    computeInvestmentLedgerImportSessionChecksum,
    resumeInvestmentLedgerImport,
    validateInvestmentLedgerImportOutcomeReport,
    type InvestmentLedgerImportOutcomeReport,
} from '../src/investments/InvestmentLedgerImportRecovery.js';
import {
    exportInvestmentLedgerToJson,
    previewInvestmentLedgerJsonImport,
    serializeInvestmentLedgerJson,
} from '../src/investments/InvestmentLedgerImportExport.js';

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
        ...overrides,
    });
}

function dividend(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        cashAccountId: 'cash-1',
        externalReference: 'DIV-2026-02',
        notes: 'Synthetic dividend',
    });
}

function correction(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(-50, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-03T00:00:00.000Z'),
        cashAccountId: 'cash-1',
        notes: 'Correction of over-recorded dividend',
        provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
        correctionOfTransactionId: 'tx-2',
        ...overrides,
    });
}

const sourceName = 'Synthetic broker export';
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');
const exportedAt = new Date('2026-11-30T04:00:00.000Z');

function jsonText(ledger: InvestmentLedger): string {
    return serializeInvestmentLedgerJson(
        exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt }),
    );
}

describe('commitInvestmentLedgerImportPartial', () => {
    it('commits every valid row and reports a committed outcome per row', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), dividend('tx-2')])),
            { sourceName, parsedAt },
        );

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt },
        );

        expect(ledger.size).toBe(2);
        expect(report.candidateCount).toBe(2);
        expect(report.committedCount).toBe(2);
        expect(report.skippedInvalidCount).toBe(0);
        expect(report.skippedDuplicateCount).toBe(0);
        expect(report.skippedSuspectedCount).toBe(0);
        expect(report.alreadyCommittedCount).toBe(0);
        expect(report.rows.map((row) => row.outcome)).toEqual(['committed', 'committed']);
        expect(report.rows.map((row) => row.transactionId)).toEqual(['tx-1', 'tx-2']);
        expect(report.format).toBe('json');
        expect(report.parsedAt).toBe('2026-11-30T04:05:00.000Z');
        expect(report.committedAt).toBe('2026-11-30T04:10:00.000Z');
        expect(() => {
            validateInvestmentLedgerImportOutcomeReport(report);
        }).not.toThrow();
    });

    it('skips invalid rows and still commits the valid ones', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([purchase('tx-1'), dividend('tx-2')]),
            { sourceName, exportedAt },
        );
        const mutated = {
            ...data,
            transactions: data.transactions.map((record, index) =>
                index === 1 ? { ...record, cashAmountPaise: 0 } : record,
            ),
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(mutated), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(1);

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt },
        );

        expect(ledger.size).toBe(1);
        expect(ledger.has('tx-1')).toBe(true);
        expect(report.committedCount).toBe(1);
        expect(report.skippedInvalidCount).toBe(1);
        expect(report.rows[0]?.outcome).toBe('committed');
        expect(report.rows[1]?.outcome).toBe('skipped-invalid');
        expect(report.rows[1]?.transactionId).toBeUndefined();
        expect(report.rows[1]?.reason).toContain('cashAmountPaise must be non-zero');
    });

    it('skips hard duplicates against the existing ledger without touching it', () => {
        const existing = new InvestmentLedger([purchase('tx-1'), dividend('tx-2')]);
        const preview = previewInvestmentLedgerJsonImport(jsonText(existing), {
            sourceName,
            parsedAt,
            existingLedger: existing,
        });
        expect(preview.duplicateGroupCount).toBeGreaterThan(0);

        const { ledger, report } = commitInvestmentLedgerImportPartial(existing, preview, {
            sourceName,
            importedAt,
        });

        expect(ledger.size).toBe(2);
        expect(report.committedCount).toBe(0);
        expect(report.skippedDuplicateCount).toBe(2);
        expect(report.rows.map((row) => row.outcome)).toEqual([
            'skipped-duplicate',
            'skipped-duplicate',
        ]);
    });

    it('keeps one within-file hard duplicate: first occurrence commits, later copy never does', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([purchase('tx-1'), dividend('tx-2')]),
            { sourceName, exportedAt },
        );
        const mutated = {
            ...data,
            transactionCount: 3,
            transactions: [...data.transactions, data.transactions[0]],
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(mutated), {
            sourceName,
            parsedAt,
        });

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, approvedRowIndexes: [0, 1, 2] },
        );

        expect(ledger.size).toBe(2);
        expect(report.rows.map((row) => row.outcome)).toEqual([
            'committed',
            'committed',
            'skipped-duplicate',
        ]);
        expect(report.rows[2]?.reason).toContain('Row 1 is the first occurrence');

        // Resume: the keeper is already-committed, its twin stays
        // skipped-duplicate (never flips to already-committed by id).
        const resumed = resumeInvestmentLedgerImport(ledger, preview, report, {
            sourceName,
            importedAt,
            approvedRowIndexes: [0, 1, 2],
        });
        expect(resumed.ledger.size).toBe(2);
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'already-committed',
            'skipped-duplicate',
        ]);
    });

    it('leaves an unapproved keeper eligible and still blocks its twin', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([purchase('tx-1')]),
            { sourceName, exportedAt },
        );
        const mutated = {
            ...data,
            transactionCount: 2,
            transactions: [...data.transactions, data.transactions[0]],
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(mutated), {
            sourceName,
            parsedAt,
        });

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, approvedRowIndexes: [1] },
        );

        expect(ledger.size).toBe(0);
        expect(report.rows.map((row) => row.outcome)).toEqual([
            'skipped-not-approved',
            'skipped-duplicate',
        ]);
        expect(report.rows[0]?.reason).toMatch(/^Row 1 was valid but not approved/u);
    });

    it('skips all members of a within-batch suspected identical-fields group', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), purchase('tx-2')])),
            { sourceName, parsedAt },
        );
        expect(preview.duplicateGroups[0]?.classification).toBe('suspected-identical-fields');

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt },
        );

        expect(ledger.size).toBe(0);
        expect(report.committedCount).toBe(0);
        expect(report.skippedSuspectedCount).toBe(2);
        expect(report.rows.map((row) => row.outcome)).toEqual([
            'skipped-suspected-duplicate',
            'skipped-suspected-duplicate',
        ]);
    });

    it('commits suspected twins with review when the override is supplied', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), purchase('tx-2')])),
            { sourceName, parsedAt },
        );

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, allowSuspectedDuplicates: true, reviewedBy: 'operator-a' },
        );

        expect(ledger.size).toBe(2);
        // The first twin commits normally (nothing matches it yet); only
        // the second is accepted with review.
        expect(report.committedCount).toBe(1);
        expect(report.committedWithReviewCount).toBe(1);
        expect(report.reviewedBy).toBe('operator-a');
        expect(report.rows.map((row) => row.outcome)).toEqual([
            'committed',
            'committed-with-review',
        ]);
    });

    it('skips a case-variant external reference as a suspected near-duplicate', () => {
        const existing = new InvestmentLedger([purchase('tx-1', { externalReference: 'REF-1' })]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-2', { externalReference: 'ref-1' })])),
            { sourceName, parsedAt, existingLedger: existing },
        );
        expect(
            preview.duplicateGroups.some(
                (group) => group.classification === 'suspected-near-duplicate',
            ),
        ).toBe(true);

        const { ledger, report } = commitInvestmentLedgerImportPartial(existing, preview, {
            sourceName,
            importedAt,
        });

        expect(ledger.size).toBe(1);
        expect(report.skippedSuspectedCount).toBe(1);
        expect(report.rows[0]?.outcome).toBe('skipped-suspected-duplicate');
    });

    it('reports a row as skipped-duplicate when the ledger changed after preview', () => {
        // Previewed against an empty ledger, then committed into a ledger
        // that gained the first candidate in the meantime: the import gate
        // is the authority and the row is skipped, not double-committed.
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), dividend('tx-2')])),
            { sourceName, parsedAt },
        );
        const changedLedger = new InvestmentLedger([purchase('tx-1')]);

        const { ledger, report } = commitInvestmentLedgerImportPartial(changedLedger, preview, {
            sourceName,
            importedAt,
        });

        expect(ledger.size).toBe(2);
        expect(report.rows[0]?.outcome).toBe('skipped-duplicate');
        expect(report.rows[1]?.outcome).toBe('committed');
    });

    it('refuses a sourceName that does not match the preview', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1')])),
            { sourceName, parsedAt },
        );

        expect(() =>
            commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
                sourceName: 'A different file',
                importedAt,
            }),
        ).toThrow('sourceName must match the preview');
    });

    it('never mutates the input ledger', () => {
        const existing = new InvestmentLedger([purchase('tx-1')]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([dividend('tx-2')])),
            { sourceName, parsedAt },
        );

        const { ledger } = commitInvestmentLedgerImportPartial(existing, preview, {
            sourceName,
            importedAt,
        });

        expect(existing.size).toBe(1);
        expect(ledger.size).toBe(2);
        expect(ledger).not.toBe(existing);
    });

    it('refuses a partial commit when a candidate was changed after previewing', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-2'), dividend('tx-3')])),
            { sourceName, parsedAt },
        );
        const tampered = {
            ...preview,
            candidates: preview.candidates.map((candidate, index) =>
                index === 1
                    ? { ...candidate, cashAmount: new Money(999, Currency.INR) }
                    : candidate,
            ),
        };

        expect(() =>
            commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), tampered, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/preview checksum does not match/);
    });
});

describe('resumeInvestmentLedgerImport', () => {
    function partialImport(): {
        preview: ReturnType<typeof previewInvestmentLedgerJsonImport>;
        report: InvestmentLedgerImportOutcomeReport;
        ledger: InvestmentLedger;
    } {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), dividend('tx-2')])),
            { sourceName, parsedAt },
        );
        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt },
        );
        return { preview, report, ledger };
    }

    it('reports already-committed rows and commits nothing twice', () => {
        const { preview, report, ledger } = partialImport();

        const resumed = resumeInvestmentLedgerImport(ledger, preview, report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
        });

        expect(resumed.ledger.size).toBe(2);
        expect(resumed.report.alreadyCommittedCount).toBe(2);
        expect(resumed.report.committedCount).toBe(0);
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'already-committed',
        ]);
        expect(resumed.report.sessionChecksum).toBe(report.sessionChecksum);
    });

    it('re-commits rows whose earlier commit did not persist', () => {
        const { preview, report } = partialImport();

        // The earlier commit's ledger was lost (restart before persist):
        // resume against the original empty ledger commits both rows.
        const resumed = resumeInvestmentLedgerImport(InvestmentLedger.empty(), preview, report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
        });

        expect(resumed.ledger.size).toBe(2);
        expect(resumed.report.committedCount).toBe(2);
        expect(resumed.report.alreadyCommittedCount).toBe(0);
    });

    it('re-commits only the rows that are missing and reports the rest already-committed', () => {
        const { preview, report } = partialImport();
        const partialLedger = new InvestmentLedger([purchase('tx-1')]);

        const resumed = resumeInvestmentLedgerImport(partialLedger, preview, report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
        });

        expect(resumed.ledger.size).toBe(2);
        expect(resumed.report.rows[0]?.outcome).toBe('already-committed');
        expect(resumed.report.rows[1]?.outcome).toBe('committed');
    });

    it('fails closed when a previously committed id now holds different fields', () => {
        const { preview, report } = partialImport();
        const conflictingLedger = new InvestmentLedger([
            purchase('tx-1', {
                cashAmount: new Money(-1_001, Currency.INR),
                unitPrice: new Money(100.1, Currency.INR),
            }),
        ]);

        expect(() =>
            resumeInvestmentLedgerImport(conflictingLedger, preview, report, {
                sourceName,
                importedAt,
            }),
        ).toThrow('resume conflict');
    });

    it('refuses a prior report that belongs to a different import', () => {
        const { report } = partialImport();
        const otherPreview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-9'), dividend('tx-8')])),
            { sourceName, parsedAt },
        );

        expect(() =>
            resumeInvestmentLedgerImport(InvestmentLedger.empty(), otherPreview, report, {
                sourceName,
                importedAt,
            }),
        ).toThrow('sessionChecksum does not match');
    });

    it('is idempotent across repeated resumes', () => {
        const { preview, report, ledger } = partialImport();
        const first = resumeInvestmentLedgerImport(ledger, preview, report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
        });
        const second = resumeInvestmentLedgerImport(first.ledger, preview, first.report, {
            sourceName,
            importedAt: new Date('2026-11-30T06:00:00.000Z'),
        });

        expect(second.ledger.size).toBe(2);
        expect(second.report.alreadyCommittedCount).toBe(2);
        expect(second.report.committedCount).toBe(0);
    });
});

describe('validateInvestmentLedgerImportOutcomeReport', () => {
    it('rejects tampered counts and malformed checksums (content binding is checked on resume)', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1')])),
            { sourceName, parsedAt },
        );
        const { report } = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });

        expect(() => {
            validateInvestmentLedgerImportOutcomeReport({ ...report, committedCount: 2 });
        }).toThrow('committedCount must equal');
        expect(() => {
            validateInvestmentLedgerImportOutcomeReport({
                ...report,
                sessionChecksum: '00000000',
            });
        }).not.toThrow();
        expect(() => {
            validateInvestmentLedgerImportOutcomeReport({
                ...report,
                sessionChecksum: 'not-a-checksum',
            });
        }).toThrow('sessionChecksum must be');
        expect(() => {
            validateInvestmentLedgerImportOutcomeReport({
                ...report,
                rows: [{ ...report.rows[0], outcome: 'skipped-duplicate' }],
            });
        }).toThrow('committedCount must equal');
    });
});

describe('correction transactions through partial commit', () => {
    const stamp = { source: 'import-session', sourceId: 'session-1' } as const;

    it('preserves the correction link and proposal provenance under the import-session stamp', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([dividend('tx-2'), correction('tx-corr')])),
            { sourceName, parsedAt },
        );
        expect(preview.errorCount).toBe(0);

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );

        expect(report.rows.map((row) => row.outcome)).toEqual(['committed', 'committed']);
        const basis = ledger.transactions.find((tx) => tx.id.toString() === 'tx-2');
        const landed = ledger.transactions.find((tx) => tx.id.toString() === 'tx-corr');
        expect(basis?.provenance).toEqual(stamp);
        expect(landed?.correctionOfTransactionId).toBe('tx-2');
        expect(landed?.provenance).toEqual({
            source: 'reconciliation-proposal',
            sourceId: 'proposal-1',
        });
        expect(landed?.cashAmount.amount).toBe(-50);
    });

    it('commits a correction listed before its basis in the file', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([dividend('tx-2'), correction('tx-corr')]),
            { sourceName, exportedAt },
        );
        const reordered = { ...data, transactions: [...data.transactions].reverse() };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(reordered), {
            sourceName,
            parsedAt,
        });

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );

        expect(report.rows.map((row) => row.outcome)).toEqual(['committed', 'committed']);
        expect(ledger.size).toBe(2);
    });

    it('holds a correction whose basis is not approved yet, then resumes it', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([dividend('tx-2'), correction('tx-corr')])),
            { sourceName, parsedAt },
        );

        const first = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
            provenance: stamp,
            approvedRowIndexes: [1],
        });
        expect(first.ledger.size).toBe(0);
        expect(first.report.rows.map((row) => row.outcome)).toEqual([
            'skipped-not-approved',
            'skipped-not-approved',
        ]);
        expect(first.report.rows[1]?.reason).toContain('basis transaction "tx-2"');

        const resumed = resumeInvestmentLedgerImport(first.ledger, preview, first.report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
            provenance: stamp,
            approvedRowIndexes: [0, 1],
        });
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual(['committed', 'committed']);
        expect(resumed.ledger.size).toBe(2);
    });

    it('holds a correction whose basis is absent entirely instead of failing the batch', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([dividend('tx-2'), correction('tx-corr')]),
            { sourceName, exportedAt },
        );
        const onlyCorrection = {
            ...data,
            transactionCount: 1,
            transactions: data.transactions.filter((record) => record.id === 'tx-corr'),
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(onlyCorrection), {
            sourceName,
            parsedAt,
        });

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );

        expect(ledger.size).toBe(0);
        expect(report.rows[0]?.outcome).toBe('skipped-not-approved');
        expect(report.rows[0]?.reason).toContain('not in the ledger yet');
    });

    it('reports a correction that does not match its basis as skipped-invalid per row', () => {
        // The mismatched correction cannot be exported from a ledger
        // (the ledger itself refuses the link), so mutate its record
        // in the exported file by hand.
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([dividend('tx-2'), correction('tx-corr')]),
            { sourceName, exportedAt },
        );
        const mismatched = {
            ...data,
            transactions: data.transactions.map((record) =>
                record.id === 'tx-corr' ? { ...record, accountId: 'account-2' } : record,
            ),
        };
        const mismatchedPreview = previewInvestmentLedgerJsonImport(JSON.stringify(mismatched), {
            sourceName,
            parsedAt,
        });
        expect(mismatchedPreview.errorCount).toBe(0);

        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            mismatchedPreview,
            { sourceName, importedAt, provenance: stamp },
        );

        expect(ledger.size).toBe(1);
        expect(report.rows.map((row) => row.outcome)).toEqual(['committed', 'skipped-invalid']);
        expect(report.rows[1]?.reason).toContain('must match the basis');
    });
});

describe('session checksum content binding', () => {
    function checksumOf(mutated: Record<string, unknown>): string {
        const data = exportInvestmentLedgerToJson(new InvestmentLedger([purchase('tx-1')]), {
            sourceName,
            exportedAt,
        });
        const record = { ...data.transactions[0], ...mutated };
        const preview = previewInvestmentLedgerJsonImport(
            JSON.stringify({ ...data, transactions: [record] }),
            { sourceName, parsedAt },
        );
        expect(preview.errorCount).toBe(0);
        return computeInvestmentLedgerImportSessionChecksum(preview);
    }

    it('binds notes, cash linkage, provenance and correction link', () => {
        const base = checksumOf({});
        expect(checksumOf({ notes: 'changed note' })).not.toBe(base);
        expect(
            checksumOf({
                cashAccountId: 'cash-1',
                cashAccountLinkedAt: '2026-01-15T00:00:00.000Z',
            }),
        ).not.toBe(base);
        expect(
            checksumOf({
                cashAccountId: 'cash-1',
                cashAccountLinkedAt: '2026-01-16T00:00:00.000Z',
            }),
        ).not.toBe(
            checksumOf({
                cashAccountId: 'cash-1',
                cashAccountLinkedAt: '2026-01-15T00:00:00.000Z',
            }),
        );
        expect(checksumOf({ provenanceSource: 'manual' })).not.toBe(base);
        expect(
            checksumOf({ provenanceSource: 'manual', provenanceSourceId: 'operator-a' }),
        ).not.toBe(checksumOf({ provenanceSource: 'manual', provenanceSourceId: 'operator-b' }));
        expect(
            checksumOf({
                provenanceSource: 'reconciliation-proposal',
                provenanceSourceId: 'proposal-1',
                correctionOfTransactionId: 'tx-0',
            }),
        ).not.toBe(
            checksumOf({
                provenanceSource: 'reconciliation-proposal',
                provenanceSourceId: 'proposal-1',
                correctionOfTransactionId: 'tx-9',
            }),
        );
    });

    it('does not bind parsedAt or recordedAt, so a re-upload after restart still binds', () => {
        const text = jsonText(new InvestmentLedger([purchase('tx-1')]));
        const first = previewInvestmentLedgerJsonImport(text, { sourceName, parsedAt });
        const reparsed = previewInvestmentLedgerJsonImport(text, {
            sourceName,
            parsedAt: new Date('2026-12-05T10:00:00.000Z'),
        });
        expect(computeInvestmentLedgerImportSessionChecksum(reparsed)).toBe(
            computeInvestmentLedgerImportSessionChecksum(first),
        );
        // recordedAt is the statement-import stamp (import time), so it
        // is excluded like parsedAt; the stored preview checksum binds it.
        expect(checksumOf({ recordedAt: '2026-01-20T00:00:00.000Z' })).toBe(checksumOf({}));
    });
});

describe('resume full-identity verification', () => {
    const stamp = { source: 'import-session', sourceId: 'session-1' } as const;

    it('fails closed when the committed row differs only in notes', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), dividend('tx-2')])),
            { sourceName, parsedAt },
        );
        const { report } = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        const altered = new InvestmentLedger([
            purchase('tx-1', { notes: 'edited after commit' }),
            dividend('tx-2'),
        ]);

        expect(() =>
            resumeInvestmentLedgerImport(altered, preview, report, { sourceName, importedAt }),
        ).toThrow('resume conflict');
    });

    it('fails closed when the committed row differs only in provenance', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-1'), dividend('tx-2')])),
            { sourceName, parsedAt },
        );
        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );
        const committedDividend = ledger.transactions.find(
            (tx) => tx.id.toString() === 'tx-2',
        ) as InvestmentTransaction;
        const altered = new InvestmentLedger([
            purchase('tx-1', { provenance: { source: 'manual' } }),
            committedDividend,
        ]);

        expect(() =>
            resumeInvestmentLedgerImport(altered, preview, report, {
                sourceName,
                importedAt,
                provenance: stamp,
            }),
        ).toThrow('resume conflict');
        // The identical ledger resumes cleanly under the same stamp.
        const resumed = resumeInvestmentLedgerImport(ledger, preview, report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:00:00.000Z'),
            provenance: stamp,
        });
        expect(resumed.report.alreadyCommittedCount).toBe(2);
    });

    it('fails closed when the committed correction links a different basis', () => {
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([dividend('tx-2'), correction('tx-corr')])),
            { sourceName, parsedAt },
        );
        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );
        const otherBasis = new InvestmentTransaction({
            id: Identifier.create('tx-9'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Dividend,
            cashAmount: new Money(300, Currency.INR),
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        });
        const relinked = new InvestmentLedger([
            ...ledger.transactions.filter((tx) => tx.id.toString() === 'tx-2'),
            otherBasis,
            correction('tx-corr', { correctionOfTransactionId: 'tx-9' }),
        ]);

        expect(() =>
            resumeInvestmentLedgerImport(relinked, preview, report, {
                sourceName,
                importedAt,
                provenance: stamp,
            }),
        ).toThrow('resume conflict');
    });
});

describe('resume from a re-uploaded preview', () => {
    it('reports already-committed rows when only the import-time recordedAt moved', () => {
        // Statement imports stamp recordedAt with the import time, so a
        // re-upload after restart carries a new recordedAt for the same
        // file content; resume must still recognise committed rows.
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([
                purchase('tx-1'),
                purchase('tx-2', { quantity: 5, cashAmount: new Money(-500, Currency.INR) }),
            ]),
            { sourceName, exportedAt },
        );
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(data), {
            sourceName,
            parsedAt,
        });
        const first = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
            approvedRowIndexes: [0],
        });
        const reuploadedData = {
            ...data,
            transactions: data.transactions.map((record) => ({
                ...record,
                recordedAt: '2026-12-05T10:00:00.000Z',
            })),
        };
        const reuploaded = previewInvestmentLedgerJsonImport(JSON.stringify(reuploadedData), {
            sourceName,
            parsedAt: new Date('2026-12-05T10:00:00.000Z'),
        });

        const resumed = resumeInvestmentLedgerImport(first.ledger, reuploaded, first.report, {
            sourceName,
            importedAt: new Date('2026-12-05T10:05:00.000Z'),
        });

        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'committed',
        ]);
        expect(resumed.ledger.size).toBe(2);
    });
});
