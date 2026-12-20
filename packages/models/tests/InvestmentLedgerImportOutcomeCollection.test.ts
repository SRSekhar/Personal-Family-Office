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
    exportInvestmentLedgerToCsv,
    previewInvestmentLedgerCsvImport,
} from '../src/investments/InvestmentLedgerImportExport.js';
import {
    commitInvestmentLedgerImportPartial,
    resumeInvestmentLedgerImport,
    type InvestmentLedgerImportOutcomeReport,
} from '../src/investments/InvestmentLedgerImportRecovery.js';
import {
    appendImportOutcomeReportToCollection,
    createImportOutcomeReportCollection,
    parseImportOutcomeReportCollection,
    serializeImportOutcomeReportCollection,
    validateInvestmentLedgerImportOutcomeCollection,
} from '../src/investments/InvestmentLedgerImportOutcomeCollection.js';

const sourceName = 'Synthetic broker statement';
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');
const createdAt = new Date('2026-11-30T04:00:00.000Z');

function ledgerWithOne(): InvestmentLedger {
    return new InvestmentLedger([
        new InvestmentTransaction({
            id: Identifier.create('tx-1'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Purchase,
            quantity: 10,
            unitPrice: new Money(100, Currency.INR),
            cashAmount: new Money(-1_000, Currency.INR),
            date: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-15T00:00:00.000Z'),
            externalReference: 'ORD-1',
        }),
    ]);
}

/** A real partial-import outcome report, produced by the recovery module. */
function realReport(): InvestmentLedgerImportOutcomeReport {
    const csv = exportInvestmentLedgerToCsv(ledgerWithOne(), {
        sourceName,
        exportedAt: createdAt,
    });
    const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
    return commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
        sourceName,
        importedAt,
    }).report;
}

describe('import outcome report collection', () => {
    it('appends a real partial-import report, recomputes counts, and round-trips', () => {
        const report = realReport();
        expect(report.committedCount).toBe(1);
        expect(report.rows).toHaveLength(1);

        let collection = createImportOutcomeReportCollection({ sourceName, createdAt });
        collection = appendImportOutcomeReportToCollection(collection, report);
        expect(collection.reportCount).toBe(1);
        expect(collection.committedCount).toBe(1);
        expect(collection.skippedCount).toBe(0);

        const parsed = parseImportOutcomeReportCollection(
            serializeImportOutcomeReportCollection(collection),
        );
        expect(parsed).toEqual(collection);
        expect(parsed.reports[0]?.sessionChecksum).toBe(report.sessionChecksum);
    });

    it('refuses to record the same import outcome twice', () => {
        const report = realReport();
        const collection = appendImportOutcomeReportToCollection(
            createImportOutcomeReportCollection({ sourceName, createdAt }),
            report,
        );
        expect(() => appendImportOutcomeReportToCollection(collection, report)).toThrow(
            'already contains the outcome',
        );
    });

    it('refuses a collection whose counts do not match its reports', () => {
        const collection = appendImportOutcomeReportToCollection(
            createImportOutcomeReportCollection({ sourceName, createdAt }),
            realReport(),
        );
        expect(() => {
            validateInvestmentLedgerImportOutcomeCollection({ ...collection, committedCount: 99 });
        }).toThrow('do not match its reports');
    });

    it('refuses a collection carrying an invalid outcome report', () => {
        const collection = createImportOutcomeReportCollection({ sourceName, createdAt });
        const bad = {
            schemaVersion: 1,
            format: 'csv',
            sourceName,
            parsedAt: '2026-11-30T04:05:00.000Z',
            committedAt: '2026-11-30T04:10:00.000Z',
            candidateCount: 1,
            committedCount: 1,
            committedWithReviewCount: 0,
            skippedInvalidCount: 0,
            skippedDuplicateCount: 0,
            skippedSuspectedCount: 0,
            alreadyCommittedCount: 0,
            rows: [
                {
                    index: 0,
                    // Invalid: a skipped-invalid row must carry no
                    // transaction identity.
                    outcome: 'skipped-invalid',
                    reason: 'Invalid row.',
                    transactionId: 'tx-1',
                    fingerprint: 'abc',
                },
            ],
            sessionChecksum: 'deadbeef',
        } as unknown as InvestmentLedgerImportOutcomeReport;
        expect(() => appendImportOutcomeReportToCollection(collection, bad)).toThrow();
    });

    it('counts each row once across partial commit, resume and re-run', () => {
        // Two valid rows; approve one, resume for the other, then
        // re-run the resume. Summing per-report counts would report
        // committed 3 / skipped 1 after the resume for 2 landed rows.
        const two = new InvestmentLedger([
            ...ledgerWithOne().transactions,
            new InvestmentTransaction({
                id: Identifier.create('tx-2'),
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: InvestmentTransactionType.Purchase,
                quantity: 5,
                unitPrice: new Money(100, Currency.INR),
                cashAmount: new Money(-500, Currency.INR),
                date: new Date('2026-01-16T00:00:00.000Z'),
                recordedAt: new Date('2026-01-16T00:00:00.000Z'),
                externalReference: 'ORD-2',
            }),
        ]);
        const csv = exportInvestmentLedgerToCsv(two, { sourceName, exportedAt: createdAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        const partial = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
            approvedRowIndexes: [0],
        });
        expect(partial.report.rows.map((row) => row.outcome)).toEqual([
            'committed',
            'skipped-not-approved',
        ]);
        let collection = appendImportOutcomeReportToCollection(
            createImportOutcomeReportCollection({ sourceName, createdAt }),
            partial.report,
        );
        expect(collection.committedCount).toBe(1);
        expect(collection.skippedCount).toBe(1);

        const resumed = resumeInvestmentLedgerImport(partial.ledger, preview, partial.report, {
            sourceName,
            importedAt: new Date('2026-11-30T05:10:00.000Z'),
        });
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'committed',
        ]);
        collection = appendImportOutcomeReportToCollection(collection, resumed.report);
        expect(collection.reportCount).toBe(2);
        expect(collection.committedCount).toBe(2);
        expect(collection.skippedCount).toBe(0);

        // Re-running the same import at a new time is a new report of
        // the same session, but totals must not move.
        const rerun = resumeInvestmentLedgerImport(resumed.ledger, preview, resumed.report, {
            sourceName,
            importedAt: new Date('2026-11-30T06:10:00.000Z'),
        });
        expect(rerun.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'already-committed',
        ]);
        collection = appendImportOutcomeReportToCollection(collection, rerun.report);
        expect(collection.reportCount).toBe(3);
        expect(collection.committedCount).toBe(2);
        expect(collection.skippedCount).toBe(0);
        expect(
            parseImportOutcomeReportCollection(serializeImportOutcomeReportCollection(collection)),
        ).toEqual(collection);

        // The exact same report (same committedAt) is still refused.
        expect(() => appendImportOutcomeReportToCollection(collection, rerun.report)).toThrow(
            'already contains the outcome',
        );

        // A pre-fix collection storing per-report sums (committed 3,
        // skipped 1 for partial+resume) still validates so old
        // backups restore; the next append rewrites final counts.
        const legacy = {
            ...createImportOutcomeReportCollection({ sourceName, createdAt }),
            reportCount: 2,
            committedCount: 3,
            skippedCount: 1,
            reports: [partial.report, resumed.report],
        };
        expect(() => {
            validateInvestmentLedgerImportOutcomeCollection(legacy);
        }).not.toThrow();
        const migrated = appendImportOutcomeReportToCollection(legacy, rerun.report);
        expect(migrated.committedCount).toBe(2);
        expect(migrated.skippedCount).toBe(0);
    });

    it('refuses a conflicting report reusing a session identity for other rows', () => {
        const report = realReport();
        const collection = appendImportOutcomeReportToCollection(
            createImportOutcomeReportCollection({ sourceName, createdAt }),
            report,
        );
        const conflicting = {
            ...report,
            committedAt: '2026-11-30T07:10:00.000Z',
            rows: report.rows.map((row) => ({ ...row, transactionId: 'tx-other' })),
        };
        expect(() => appendImportOutcomeReportToCollection(collection, conflicting)).toThrow(
            'conflicting reports for the import session',
        );
        expect(() => {
            validateInvestmentLedgerImportOutcomeCollection({
                ...collection,
                reportCount: 2,
                reports: [report, conflicting],
            });
        }).toThrow('conflicting reports for the import session');
    });
});
