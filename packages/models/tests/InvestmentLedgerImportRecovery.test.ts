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
