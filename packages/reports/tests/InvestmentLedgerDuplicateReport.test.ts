import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { Currency, InvestmentTransaction, InvestmentTransactionType, Money } from '@pfo/models';

import {
    createInvestmentLedgerDuplicateReport,
    renderInvestmentLedgerDuplicateReportHtml,
    type InvestmentLedgerDuplicateReportData,
} from '../src/InvestmentLedgerDuplicateReport.js';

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

const detectedAt = new Date('2026-11-30T03:15:00.000Z');

function createReport(
    transactions: readonly InvestmentTransaction[] = [purchase('tx-1')],
): InvestmentLedgerDuplicateReportData {
    return createInvestmentLedgerDuplicateReport({
        transactions,
        detectedAt,
        sourceName: 'Synthetic broker export',
    });
}

describe('createInvestmentLedgerDuplicateReport', () => {
    it('reports clean when no duplicates exist', () => {
        const report = createReport([
            purchase('tx-1'),
            purchase('tx-2', { date: new Date('2026-01-16T00:00:00.000Z') }),
        ]);

        expect(report.schemaVersion).toBe(1);
        expect(report.status).toBe('clean');
        expect(report.transactionCount).toBe(2);
        expect(report.duplicateGroupCount).toBe(0);
        expect(report.affectedTransactionCount).toBe(0);
        expect(report.excessTransactionCount).toBe(0);
        expect(report.groups).toEqual([]);
        expect(report.detectedAt).toBe('2026-11-30T03:15:00.000Z');
        expect(report.sourceName).toBe('Synthetic broker export');
    });

    it('counts duplicate groups, affected transactions and excess events', () => {
        const report = createReport([
            purchase('tx-1'),
            purchase('tx-2'),
            purchase('tx-3'),
            purchase('tx-4', { externalReference: 'BROKER-REF-7' }),
            purchase('tx-5', {
                externalReference: 'BROKER-REF-7',
                date: new Date('2026-02-01T00:00:00.000Z'),
            }),
        ]);

        expect(report.status).toBe('duplicates-found');
        expect(report.transactionCount).toBe(5);
        expect(report.duplicateGroupCount).toBe(2);
        expect(report.affectedTransactionCount).toBe(5);
        expect(report.excessTransactionCount).toBe(3);
        expect(report.groups.map((group) => group.classification)).toEqual([
            'duplicate-external-reference',
            'suspected-identical-fields',
        ]);
        const suspected = report.groups.find(
            (group) => group.classification === 'suspected-identical-fields',
        );
        expect(suspected?.transactionIds).toEqual(['tx-1', 'tx-2', 'tx-3']);
    });

    it('reports a case-variant reference as a suspected near-duplicate group', () => {
        const report = createReport([
            purchase('tx-1', { externalReference: 'BROKER-REF-7' }),
            purchase('tx-2', { externalReference: 'broker-ref-7' }),
        ]);

        expect(report.status).toBe('duplicates-found');
        expect(report.duplicateGroupCount).toBe(1);
        expect(report.groups[0]?.classification).toBe('suspected-near-duplicate');
        expect(report.groups[0]?.transactionIds).toEqual(['tx-1', 'tx-2']);
        expect(report.affectedTransactionCount).toBe(2);
        expect(report.excessTransactionCount).toBe(1);
    });

    it('rejects an invalid detection timestamp or source name', () => {
        expect(() =>
            createInvestmentLedgerDuplicateReport({
                transactions: [],
                detectedAt: new Date(Number.NaN),
                sourceName: 'Export',
            }),
        ).toThrow('detectedAt must be a valid Date.');
        expect(() => createReport([])).not.toThrow();
        expect(() =>
            createInvestmentLedgerDuplicateReport({
                transactions: [],
                detectedAt,
                sourceName: ' ',
            }),
        ).toThrow('sourceName must be a non-empty string.');
    });
});

describe('renderInvestmentLedgerDuplicateReportHtml', () => {
    it('renders a clean report without a warning banner', () => {
        const html = renderInvestmentLedgerDuplicateReportHtml(createReport());

        expect(html).toContain('No duplicates detected');
        expect(html).toContain('No duplicate groups were found.');
        expect(html).not.toContain('Duplicates found');
        expect(html).not.toContain('<script');
    });

    it('renders duplicate groups with a fail-closed warning', () => {
        const html = renderInvestmentLedgerDuplicateReportHtml(
            createReport([purchase('tx-1'), purchase('tx-2')]),
        );

        expect(html).toContain('Duplicates found');
        expect(html).toContain('do not import or count these transactions again');
        expect(html).toContain('suspected-identical-fields');
        expect(html).toContain('tx-1');
        expect(html).toContain('tx-2');
    });

    it('escapes source names instead of rendering them as HTML', () => {
        const report = createInvestmentLedgerDuplicateReport({
            transactions: [],
            detectedAt,
            sourceName: '<script>alert("x")</script>',
        });
        const html = renderInvestmentLedgerDuplicateReportHtml(report);

        expect(html).not.toContain('<script>alert');
        expect(html).toContain('&lt;script&gt;');
    });

    it('rejects a hand-edited report whose status contradicts its groups', () => {
        const clean = createReport([]);
        const tampered: InvestmentLedgerDuplicateReportData = {
            ...clean,
            status: 'duplicates-found',
        };

        expect(() => renderInvestmentLedgerDuplicateReportHtml(tampered)).toThrow(
            'status must be clean exactly when there are no duplicate groups.',
        );

        const withGroups = createReport([purchase('tx-1'), purchase('tx-2')]);
        const wrongCounts: InvestmentLedgerDuplicateReportData = {
            ...withGroups,
            excessTransactionCount: 99,
        };

        expect(() => renderInvestmentLedgerDuplicateReportHtml(wrongCounts)).toThrow(
            'excessTransactionCount must equal',
        );
    });
});
