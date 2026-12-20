import { describe, expect, it } from 'vitest';
import { utils as xlsxUtils, write as writeWorkbook } from '@e965/xlsx';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentLedger,
    InvestmentTransactionType,
    InvestmentType,
    Money,
    appendLedgerImportTemplateToCollection,
    appendLedgerReconciliationHistoryEntry,
    approveLedgerPendingReviewItem,
    commitApprovedPendingReviewItems,
    commitInvestmentLedgerImportPreview,
    createLedgerImportTemplate,
    createLedgerImportTemplateCollection,
    createLedgerReconciliationHistory,
    createLedgerReconciliationHistoryEntry,
    createPendingReviewQueueFromPreview,
    exportInvestmentLedgerToJson,
    ledgerReconciliationReportDigest,
    parseLedgerImportTemplateCollection,
    previewInvestmentLedgerJsonImport,
    previewSpreadsheetStatementImport,
    serializeInvestmentLedgerJson,
    serializeLedgerImportTemplateCollection,
    serializeLedgerReconciliationHistory,
    summarizeLedgerUnifiedTransactions,
    unifiedTransactionsFromInvestmentLedger,
    updateLedgerPendingReviewItemInQueue,
    type StatementFieldMapping,
} from '@pfo/models';
import {
    createInvestmentLedgerReconciliationReport,
    createLedgerIncomeReconciliationReport,
    serializeLedgerIncomeReconciliationReport,
} from '../src/index.js';

/**
 * Workflow B end to end, on synthetic data only:
 *
 * template -> .xlsx workbook -> preview -> pending review -> approve
 * -> commit -> holdings/cash reconciliation + income reconciliation
 * -> reconciliation history -> ledger export round-trip.
 *
 * Every figure below is hand-computed from the four statement rows.
 * The workbook is built in memory with the same `xlsx` writer any
 * spreadsheet produces; no fixture file is smuggled in.
 */

const parsedAt = new Date('2026-02-15T04:05:00.000Z');
const recordedAt = new Date('2026-02-15T04:05:00.000Z');
const importedAt = new Date('2026-12-01T06:00:00.000Z');
const asOf = new Date('2026-02-28T00:00:00.000Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');

const mapping: StatementFieldMapping = {
    accountId: 'account-1',
    currency: Currency.INR,
    dateColumn: 'TradeDate',
    dateFormat: 'yyyy-mm-dd',
    instrumentColumn: 'Symbol',
    externalReferenceColumn: 'OrderId',
    typeColumn: 'Type',
    typeValues: {
        BUY: InvestmentTransactionType.Purchase,
        SELL: InvestmentTransactionType.Sale,
        DIVIDEND: InvestmentTransactionType.Dividend,
    },
    quantityColumn: 'Qty',
    unitPriceColumn: 'Price',
    amountColumn: 'Amount',
};

function statementWorkbook(): Uint8Array {
    const workbook = xlsxUtils.book_new();
    xlsxUtils.book_append_sheet(
        workbook,
        xlsxUtils.aoa_to_sheet([
            ['TradeDate', 'Symbol', 'Type', 'Qty', 'Price', 'Amount', 'OrderId'],
            [new Date(2026, 0, 5), 'INFY', 'BUY', 10, 1500.25, -15002.5, 'ORD-1'],
            [new Date(2026, 0, 6), 'RELIANCE', 'BUY', 5, 2500, -12500, 'ORD-2'],
            [new Date(2026, 1, 1), 'INFY', 'DIVIDEND', '', '', 250, 'ORD-D1'],
            [new Date(2026, 1, 2), 'INFY', 'SELL', 4, 1520, 6080, 'ORD-3'],
        ]),
        'Trades',
    );
    return writeWorkbook(workbook, { bookType: 'xlsx', type: 'buffer' }) as Uint8Array;
}

function account(): InvestmentAccount {
    return new InvestmentAccount(
        Identifier.create('account-1'),
        'Account account-1',
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Synthetic Bank',
    );
}

function instrument(id: string, symbol: string): InvestmentInstrument {
    return new InvestmentInstrument(
        Identifier.create(id),
        `Instrument ${id}`,
        InvestmentType.Equity,
        Currency.INR,
        { symbol },
    );
}

describe('Workflow B end to end', () => {
    it('imports a workbook through a saved template, reviews, commits and reconciles', () => {
        // 1. Save the provider mapping once as a named template.
        const template = createLedgerImportTemplate({
            templateId: 'template-synthetic-broker',
            name: 'Synthetic Broker',
            providerId: 'synthetic-broker',
            providerName: 'Synthetic Broker',
            mapping,
            createdAt: parsedAt,
            createdBy: 'operator-1',
        });
        let templates = appendLedgerImportTemplateToCollection(
            createLedgerImportTemplateCollection({
                sourceName: 'Synthetic template store',
                createdAt: parsedAt,
            }),
            template,
        );
        templates = parseLedgerImportTemplateCollection(
            serializeLedgerImportTemplateCollection(templates),
        );
        expect(templates.templateCount).toBe(1);

        // 2. Preview the workbook through the template mapping.
        const result = previewSpreadsheetStatementImport(statementWorkbook(), template.mapping, {
            sourceName: 'Synthetic broker workbook',
            parsedAt,
            recordedAt,
        });
        expect(result.mappingErrors).toEqual([]);
        expect(result.preview.candidateCount).toBe(4);
        expect(result.preview.validCount).toBe(4);

        // 3. Hold the candidates for review; approve all four.
        let queue = createPendingReviewQueueFromPreview(result.preview, {
            sourceName: 'Synthetic broker workbook',
            createdAt: parsedAt,
            createdBy: 'operator-1',
            templateId: template.templateId,
            importBatchId: 'batch-1',
        });
        expect(queue.itemCount).toBe(4);
        for (const item of queue.items) {
            queue = updateLedgerPendingReviewItemInQueue(
                queue,
                approveLedgerPendingReviewItem(item, {
                    by: 'reviewer-1',
                    at: new Date('2026-12-01T05:00:00.000Z'),
                }),
            );
        }

        // 4. Commit through the import gate.
        const committed = commitApprovedPendingReviewItems(queue, new InvestmentLedger(), {
            sourceName: 'Synthetic broker workbook',
            importedAt,
            committedBy: 'operator-1',
        });
        expect(committed.committedCount).toBe(4);
        expect(committed.rejectedCount).toBe(0);
        const ledger = committed.ledger;
        expect(ledger.transactions).toHaveLength(4);

        // 5. Repeat import is idempotent: every row is reported as a
        // duplicate against the ledger, and committing the repeat adds
        // nothing. Valid rows stay valid; duplicates are refused at
        // commit rather than silently dropped from the preview.
        const repeat = previewSpreadsheetStatementImport(statementWorkbook(), template.mapping, {
            sourceName: 'Synthetic broker workbook',
            parsedAt,
            recordedAt,
            existingLedger: ledger,
        });
        expect(repeat.preview.duplicateCandidateCount).toBe(4);
        expect(repeat.preview.duplicateGroups.length).toBeGreaterThan(0);
        const repeatCommit = commitInvestmentLedgerImportPreview(ledger, repeat.preview, {
            sourceName: 'Synthetic broker workbook',
            importedAt: new Date('2026-12-01T06:30:00.000Z'),
        });
        expect(repeatCommit.ledger.transactions).toHaveLength(4);
        expect(repeatCommit.rejected).toHaveLength(4);

        // 6. Holdings + cash reconciliation against hand-computed figures.
        // INFY: buy 10 @ 1500.25, sell 4 -> 6 left, cost 6 x 1500.25 = 9001.50.
        // RELIANCE: buy 5 @ 2500 -> 5 left, cost 12500.
        // Cash: 0 - 15002.50 - 12500 + 250 + 6080 = -21172.50.
        const reconciliation = createInvestmentLedgerReconciliationReport({
            transactions: ledger.transactions,
            accounts: [account()],
            instruments: [instrument('INFY', 'INFY'), instrument('RELIANCE', 'RELIANCE')],
            valuations: [
                {
                    instrumentId: 'INFY',
                    price: new Money(1600, Currency.INR),
                    asOf: new Date('2026-02-15T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                    sourceType: 'manual',
                    sourceName: 'Synthetic valuation',
                },
                {
                    instrumentId: 'RELIANCE',
                    price: new Money(2600, Currency.INR),
                    asOf: new Date('2026-02-15T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                    sourceType: 'manual',
                    sourceName: 'Synthetic valuation',
                },
            ],
            asOf,
            generatedAt,
            sourceName: 'Synthetic reconciliation check',
            expectedHoldings: [
                {
                    accountId: 'account-1',
                    instrumentId: 'INFY',
                    quantity: 6,
                    costBasisPaise: 900_150,
                    currency: Currency.INR,
                },
                {
                    accountId: 'account-1',
                    instrumentId: 'RELIANCE',
                    quantity: 5,
                    costBasisPaise: 1_250_000,
                    currency: Currency.INR,
                },
            ],
            expectedCash: [
                {
                    accountId: 'account-1',
                    currency: Currency.INR,
                    openingBalancePaise: 0,
                    expectedBalancePaise: -2_117_250,
                },
            ],
        });
        expect(reconciliation.status).toBe('reconciled');
        expect(reconciliation.findingCount).toBe(0);

        // 7. Dividend reconciliation: INFY paid 250.00 in the window.
        const income = createLedgerIncomeReconciliationReport({
            transactions: ledger.transactions,
            accounts: [account()],
            instruments: [instrument('INFY', 'INFY'), instrument('RELIANCE', 'RELIANCE')],
            windowStart: new Date('2026-02-01T00:00:00.000Z'),
            windowEnd: new Date('2026-12-31T23:59:59.999Z'),
            generatedAt,
            sourceName: 'Synthetic income reconciliation',
            expectedIncome: [
                {
                    accountId: 'account-1',
                    instrumentId: 'INFY',
                    type: 'Dividend',
                    currency: Currency.INR,
                    expectedPaise: 25_000,
                    sourceReference: 'payout-schedule-1',
                },
            ],
        });
        expect(income.status).toBe('reconciled');
        expect(income.totalsByCurrency).toEqual([
            { currency: Currency.INR, ledgerPaise: 25_000, expectedPaise: 25_000 },
        ]);

        // 8. Record both runs in the reconciliation history.
        let history = createLedgerReconciliationHistory({
            sourceName: 'Synthetic reconciliation check',
            createdAt: generatedAt,
        });
        history = appendLedgerReconciliationHistoryEntry(
            history,
            createLedgerReconciliationHistoryEntry({
                entryId: 'run-holdings-cash',
                reportKind: 'holdings-cash',
                asOf,
                generatedAt,
                sourceName: 'Synthetic reconciliation check',
                status: reconciliation.status,
                transactionCount: reconciliation.transactionCount,
                findingCount: reconciliation.findingCount,
                mismatchCount: reconciliation.mismatchCount,
                unmatchedCount: reconciliation.unmatchedCount,
                ambiguousCount: reconciliation.ambiguousCount,
                reportText: JSON.stringify(reconciliation),
            }),
        );
        history = appendLedgerReconciliationHistoryEntry(
            history,
            createLedgerReconciliationHistoryEntry({
                entryId: 'run-income',
                reportKind: 'income',
                asOf,
                generatedAt,
                sourceName: 'Synthetic income reconciliation',
                status: income.status,
                transactionCount: income.transactionCount,
                findingCount: income.findingCount,
                mismatchCount: income.mismatchCount,
                unmatchedCount: income.unmatchedCount,
                ambiguousCount: income.ambiguousCount,
                reportText: serializeLedgerIncomeReconciliationReport(income),
            }),
        );
        expect(history.entryCount).toBe(2);
        expect(history.reconciledCount).toBe(2);
        expect(history.findingCount).toBe(0);
        expect(history.entries[0]?.reportDigest).toBe(
            ledgerReconciliationReportDigest(JSON.stringify(reconciliation)),
        );
        const historyText = serializeLedgerReconciliationHistory(history);
        expect(historyText).toContain('run-holdings-cash');

        // 9. The unified view agrees with the cash projection, and the
        // ledger exports and re-imports with the same four transactions.
        const summaries = summarizeLedgerUnifiedTransactions(
            unifiedTransactionsFromInvestmentLedger(ledger.transactions),
        );
        expect(summaries).toHaveLength(1);
        expect(summaries[0]).toMatchObject({
            accountId: 'account-1',
            transactionCount: 4,
            inPaise: 633_000,
            outPaise: 2_750_250,
            netPaise: -2_117_250,
        });
        const exported = serializeInvestmentLedgerJson(
            exportInvestmentLedgerToJson(ledger, {
                sourceName: 'Synthetic broker workbook',
                exportedAt: generatedAt,
            }),
        );
        const reimported = previewInvestmentLedgerJsonImport(exported, {
            sourceName: 'Synthetic broker workbook',
            parsedAt: generatedAt,
        });
        expect(reimported.candidateCount).toBe(4);
        expect(reimported.validCount).toBe(4);
    });
});
