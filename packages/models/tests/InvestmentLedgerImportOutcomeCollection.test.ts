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
        }).toThrow('committedCount does not match its reports');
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
});
