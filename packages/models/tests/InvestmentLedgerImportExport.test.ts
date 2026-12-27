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
    commitInvestmentLedgerImportPreview,
    investmentLedgerImportDisplayRowNumber,
    exportInvestmentLedgerToCsv,
    exportInvestmentLedgerToJson,
    INVESTMENT_LEDGER_CSV_COLUMNS,
    previewInvestmentLedgerCsvImport,
    previewInvestmentLedgerImport,
    previewInvestmentLedgerJsonImport,
    serializeInvestmentLedgerJson,
    validateInvestmentLedgerExportData,
    verifyInvestmentLedgerRoundTrip,
    verifyPreviewChecksum,
    type InvestmentLedgerExportData,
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
        notes: 'Synthetic dividend, formula-like note: =2+2',
    });
}

function correction(id: string = 'tx-2-correction'): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(-10, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-02T00:00:00.000Z'),
        externalReference: 'correction:proposal-1',
        provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
        correctionOfTransactionId: 'tx-2',
    });
}

function ledgerWithTwo(): InvestmentLedger {
    return new InvestmentLedger([purchase('tx-1'), dividend('tx-2')]);
}

const exportedAt = new Date('2026-11-30T04:00:00.000Z');
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');
const sourceName = 'Synthetic broker export';

function jsonText(ledger: InvestmentLedger): string {
    return serializeInvestmentLedgerJson(
        exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt }),
    );
}

describe('exportInvestmentLedgerToJson', () => {
    it('exports integer paise, canonical timestamps and full provenance', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });

        expect(data.format).toBe('PFO-INVESTMENT-LEDGER');
        expect(data.formatVersion).toBe(3);
        expect(data.sourceName).toBe(sourceName);
        expect(data.exportedAt).toBe('2026-11-30T04:00:00.000Z');
        expect(data.transactionCount).toBe(2);
        expect(data.transactions[0]).toEqual({
            id: 'tx-1',
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: 'Purchase',
            date: '2026-01-15T00:00:00.000Z',
            recordedAt: '2026-01-15T00:00:00.000Z',
            quantity: 10,
            unitPricePaise: 10_000,
            cashAmountPaise: -100_000,
            currency: 'INR',
        });
        expect(data.transactions[1]?.cashAmountPaise).toBe(25_000);
        expect(data.transactions[1]?.cashAccountId).toBe('cash-1');
        expect(data.transactions[1]?.externalReference).toBe('DIV-2026-02');
    });

    it('rejects a ledger transaction that is not a whole number of paise', () => {
        const fractional = new InvestmentTransaction({
            id: Identifier.create('tx-frac'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Purchase,
            quantity: 10,
            unitPrice: new Money(10.0005, Currency.INR),
            cashAmount: new Money(-100.005, Currency.INR),
            date: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        });
        const ledger = new InvestmentLedger([fractional]);

        expect(() => exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt })).toThrow(
            /whole number of paise/,
        );
    });

    it('round-trips an append-only amount correction linked to its basis (ruling 1C)', () => {
        const ledger = new InvestmentLedger([dividend('tx-2'), correction()]);
        const data = exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt });
        expect(data.formatVersion).toBe(3);
        expect(data.transactions[1]).toMatchObject({
            cashAmountPaise: -1000,
            correctionOfTransactionId: 'tx-2',
            provenanceSource: 'reconciliation-proposal',
            provenanceSourceId: 'proposal-1',
        });
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledger), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(0);
        const committed = commitInvestmentLedgerImportPreview(new InvestmentLedger([]), preview, {
            sourceName,
            importedAt,
        });
        expect(committed.ledger.transactions).toHaveLength(2);
        expect(committed.ledger.transactions[1]?.correctionOfTransactionId).toBe('tx-2');
        // A correction without its basis, or without proposal
        // provenance, fails closed; ordinary opposite-sign events too.
        expect(() => new InvestmentLedger([correction()])).toThrow(/unknown basis/);
        expect(
            () =>
                new InvestmentTransaction({
                    id: Identifier.create('tx-bad'),
                    accountId: 'account-1',
                    instrumentId: 'instrument-1',
                    type: InvestmentTransactionType.Dividend,
                    cashAmount: new Money(-10, Currency.INR),
                    date: new Date('2026-02-01T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-02T00:00:00.000Z'),
                }),
        ).toThrow(/must be positive/);
    });
});

describe('correction order and batch resilience (strict commit)', () => {
    it('commits a correction listed before its basis, preserving order, link and provenance', () => {
        // A ledger may hold the correction before its basis; its export
        // lists them in that order and must re-import identically.
        const ledger = new InvestmentLedger([correction(), dividend('tx-2')]);
        expect(
            verifyInvestmentLedgerRoundTrip(ledger, {
                sourceName,
                exportedAt,
                parsedAt,
                importedAt,
            }),
        ).toMatchObject({ transactionCount: 2, jsonVerified: true, csvVerified: true });

        const preview = previewInvestmentLedgerJsonImport(jsonText(ledger), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(0);
        const committed = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(committed.rejected).toEqual([]);
        expect(
            committed.ledger.transactions.map((transaction) => transaction.id.toString()),
        ).toEqual(['tx-2-correction', 'tx-2']);
        expect(committed.ledger.transactions[0]?.correctionOfTransactionId).toBe('tx-2');
        expect(committed.ledger.transactions[0]?.provenance).toEqual({
            source: 'reconciliation-proposal',
            sourceId: 'proposal-1',
        });

        const csvPreview = previewInvestmentLedgerCsvImport(
            exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt }),
            { sourceName, parsedAt },
        );
        const csvCommitted = commitInvestmentLedgerImportPreview(
            InvestmentLedger.empty(),
            csvPreview,
            { sourceName, importedAt },
        );
        expect(csvCommitted.rejected).toEqual([]);
        expect(
            csvCommitted.ledger.transactions.map((transaction) => transaction.id.toString()),
        ).toEqual(['tx-2-correction', 'tx-2']);
    });

    it('rejects only the correction whose basis is absent, then resumes it once the basis lands', () => {
        const full = exportInvestmentLedgerToJson(
            new InvestmentLedger([purchase('tx-1'), dividend('tx-2'), correction()]),
            { sourceName, exportedAt },
        );
        const record = (id: string): (typeof full.transactions)[number] =>
            full.transactions.find(
                (transaction) => transaction.id === id,
            ) as (typeof full.transactions)[number];
        const withoutBasis = {
            ...full,
            transactionCount: 2,
            transactions: [record('tx-2-correction'), record('tx-1')],
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(withoutBasis), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(0);

        // No batch-fatal throw: the good row commits, the orphan
        // correction is a per-row rejection naming its submitted index.
        const committed = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(committed.accepted.map((transaction) => transaction.id.toString())).toEqual([
            'tx-1',
        ]);
        expect(committed.rejected).toHaveLength(1);
        expect(committed.rejected[0]?.index).toBe(0);
        expect(committed.rejected[0]?.classification).toBe('invalid-transaction');
        expect(committed.rejected[0]?.transactionId).toBe('tx-2-correction');
        expect(committed.rejected[0]?.reason).toMatch(/unknown basis transaction "tx-2"/);
        expect(committed.ledger.has('tx-2-correction')).toBe(false);

        // Resume: land the basis, then re-submit only the correction row.
        const basisOnly = { ...full, transactionCount: 1, transactions: [record('tx-2')] };
        const withBasis = commitInvestmentLedgerImportPreview(
            committed.ledger,
            previewInvestmentLedgerJsonImport(JSON.stringify(basisOnly), { sourceName, parsedAt }),
            { sourceName, importedAt },
        );
        expect(withBasis.rejected).toEqual([]);
        const correctionOnly = {
            ...full,
            transactionCount: 1,
            transactions: [record('tx-2-correction')],
        };
        const resumed = commitInvestmentLedgerImportPreview(
            withBasis.ledger,
            previewInvestmentLedgerJsonImport(JSON.stringify(correctionOnly), {
                sourceName,
                parsedAt,
            }),
            { sourceName, importedAt },
        );
        expect(resumed.rejected).toEqual([]);
        expect(resumed.accepted).toHaveLength(1);
        expect(resumed.accepted[0]?.correctionOfTransactionId).toBe('tx-2');
        expect(resumed.accepted[0]?.provenance).toEqual({
            source: 'reconciliation-proposal',
            sourceId: 'proposal-1',
        });
        expect(resumed.ledger.size).toBe(3);
    });
});

describe('JSON round-trip', () => {
    it('previews and commits an export identically without mutating the input ledger', () => {
        const source = ledgerWithTwo();
        const preview = previewInvestmentLedgerJsonImport(jsonText(source), {
            sourceName,
            parsedAt,
        });

        expect(preview.format).toBe('json');
        expect(preview.candidateCount).toBe(2);
        expect(preview.validCount).toBe(2);
        expect(preview.errorCount).toBe(0);
        expect(preview.errors).toEqual([]);
        expect(preview.duplicateGroups).toEqual([]);
        expect(source.size).toBe(2);

        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });

        expect(result.accepted).toHaveLength(2);
        expect(result.rejected).toEqual([]);
        expect(result.ledger.size).toBe(2);
        expect(result.ledger.transactions[0]?.id.toString()).toBe('tx-1');
        expect(result.ledger.transactions[1]?.notes).toBe(
            'Synthetic dividend, formula-like note: =2+2',
        );
        expect(result.ledger.transactions[1]?.cashAccountId).toBe('cash-1');
        expect(result.sourceName).toBe(sourceName);
        expect(result.importedAt).toBe('2026-11-30T04:10:00.000Z');
        expect(source.size).toBe(2);
    });

    it('rejects unknown fields, wrong format, non-canonical dates and bad counts', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });

        expect(() =>
            previewInvestmentLedgerJsonImport(JSON.stringify({ ...data, unexpected: true }), {
                sourceName,
                parsedAt,
            }),
        ).toThrow(/unknown top-level field/);
        expect(() =>
            previewInvestmentLedgerJsonImport(JSON.stringify({ ...data, format: 'OTHER' }), {
                sourceName,
                parsedAt,
            }),
        ).toThrow(/format must be/);
        expect(() =>
            previewInvestmentLedgerJsonImport(JSON.stringify({ ...data, transactionCount: 1 }), {
                sourceName,
                parsedAt,
            }),
        ).toThrow(/transactionCount must equal/);
        expect(() =>
            previewInvestmentLedgerJsonImport('not json', { sourceName, parsedAt }),
        ).toThrow(/not valid JSON/);

        const dateOnly = JSON.parse(jsonText(ledgerWithTwo())) as Record<string, unknown>;
        const rows = dateOnly['transactions'] as Array<Record<string, unknown>>;
        rows[0] = { ...rows[0], date: '2026-01-15' };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(dateOnly), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(1);
        expect(preview.errors[0]?.index).toBe(0);
        expect(preview.errors[0]?.reason).toMatch(/canonical ISO-8601/);

        const offset = JSON.parse(jsonText(ledgerWithTwo())) as Record<string, unknown>;
        const offsetRows = offset['transactions'] as Array<Record<string, unknown>>;
        offsetRows[0] = { ...offsetRows[0], date: '2026-01-15T05:30:00.000+05:30' };
        const offsetPreview = previewInvestmentLedgerJsonImport(JSON.stringify(offset), {
            sourceName,
            parsedAt,
        });
        expect(offsetPreview.errorCount).toBe(1);
    });

    it('reports per-row errors for fractional paise, trade mismatch and non-trade quantity', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });
        const rows = data.transactions.map((row) => ({ ...row }));
        const badRows: Array<Record<string, unknown>> = [
            {
                id: 'tx-bad-paise',
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: 'Dividend',
                date: '2026-03-01T00:00:00.000Z',
                recordedAt: '2026-03-01T00:00:00.000Z',
                cashAmountPaise: 100.5,
                currency: 'INR',
            },
            {
                id: 'tx-bad-trade',
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: 'Purchase',
                date: '2026-03-02T00:00:00.000Z',
                recordedAt: '2026-03-02T00:00:00.000Z',
                quantity: 10,
                unitPricePaise: 10_000,
                cashAmountPaise: -99_999,
                currency: 'INR',
            },
            {
                id: 'tx-bad-nontrade',
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: 'Dividend',
                date: '2026-03-03T00:00:00.000Z',
                recordedAt: '2026-03-03T00:00:00.000Z',
                quantity: 5,
                cashAmountPaise: 50_000,
                currency: 'INR',
            },
        ];
        for (const badRow of badRows) {
            rows.push(badRow as unknown as (typeof rows)[number]);
        }

        const preview = previewInvestmentLedgerJsonImport(
            JSON.stringify({ ...data, transactions: rows, transactionCount: rows.length }),
            { sourceName, parsedAt },
        );

        expect(preview.candidateCount).toBe(5);
        expect(preview.validCount).toBe(2);
        expect(preview.errorCount).toBe(3);
        expect(preview.errors.map((error) => error.index)).toEqual([2, 3, 4]);
        expect(preview.errors[1]?.reason).toMatch(
            /must equal quantity multiplied by unitPricePaise/,
        );
        expect(preview.errors[2]?.reason).toMatch(/cannot specify quantity/);
    });

    it('refuses to commit a preview with errors and a mismatched sourceName', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });
        const rows = data.transactions.map((row) => ({ ...row }));
        rows[0] = { ...rows[0], type: 'NotAType' } as unknown as (typeof rows)[number];
        const preview = previewInvestmentLedgerJsonImport(
            JSON.stringify({ ...data, transactions: rows }),
            { sourceName, parsedAt },
        );
        expect(preview.errorCount).toBe(1);

        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/has 1 validation error/);

        const clean = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });
        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), clean, {
                sourceName: 'Different source',
                importedAt,
            }),
        ).toThrow(/must match the preview sourceName/);
    });
});

describe('CSV round-trip', () => {
    it('exports the exact header and re-imports identically', () => {
        const csv = exportInvestmentLedgerToCsv(ledgerWithTwo(), { sourceName, exportedAt });
        const lines = csv.split('\r\n');

        expect(lines[0]).toBe(INVESTMENT_LEDGER_CSV_COLUMNS.join(','));
        expect(csv.endsWith('\r\n')).toBe(true);

        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        expect(preview.format).toBe('csv');
        expect(preview.validCount).toBe(2);
        expect(preview.errorCount).toBe(0);

        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions.map((tx) => tx.id.toString())).toEqual(['tx-1', 'tx-2']);
        expect(result.ledger.transactions[1]?.cashAmount.amount).toBe(250);
        expect(result.ledger.transactions[1]?.cashAccountLinkedAt?.toISOString()).toBe(
            '2026-02-01T00:00:00.000Z',
        );
    });

    it('neutralizes spreadsheet formulas on export and restores them on re-import', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { notes: '=2+2' }),
            dividend('tx-2'),
        ]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });

        expect(csv).toContain('"\'=2+2"');
        expect(csv).not.toContain('"=2+2"');

        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions[0]?.notes).toBe('=2+2');
    });

    it('handles quoted commas and escaped quotes in text fields', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { notes: 'bought "on sale", cheap' }),
        ]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });

        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions[0]?.notes).toBe('bought "on sale", cheap');
    });

    it('rejects a wrong header, wrong field count and unterminated quotes', () => {
        const csv = exportInvestmentLedgerToCsv(ledgerWithTwo(), { sourceName, exportedAt });
        expect(() =>
            previewInvestmentLedgerCsvImport(csv.replace('cashAmountPaise', 'amount'), {
                sourceName,
                parsedAt,
            }),
        ).toThrow(/header must be exactly/);
        const extraFieldPreview = previewInvestmentLedgerCsvImport(
            `${csv.slice(0, -2)},extra\r\n`,
            { sourceName, parsedAt },
        );
        expect(extraFieldPreview.errorCount).toBe(1);
        expect(extraFieldPreview.errors[0]?.reason).toMatch(/expected 18 fields, found 19/);
        // CSV display rows count the header as row 1 (Wave F): the
        // second data row is file row 3 in reason, UI and file alike.
        expect(extraFieldPreview.errors[0]?.reason).toMatch(/^Row 3:/u);
        expect(investmentLedgerImportDisplayRowNumber('csv', 0)).toBe(2);
        expect(investmentLedgerImportDisplayRowNumber('statement-csv', 1)).toBe(3);
        expect(investmentLedgerImportDisplayRowNumber('json', 0)).toBe(1);
        expect(() =>
            previewInvestmentLedgerCsvImport('"unterminated', { sourceName, parsedAt }),
        ).toThrow(/unterminated quoted field/);

        const shortRow = `${INVESTMENT_LEDGER_CSV_COLUMNS.join(',')}\r\n"tx-1","account-1"\r\n`;
        const preview = previewInvestmentLedgerCsvImport(shortRow, { sourceName, parsedAt });
        expect(preview.errorCount).toBe(1);
        expect(preview.errors[0]?.reason).toMatch(/expected 18 fields, found 2/);
    });

    it('rejects non-integer paise text in CSV rows', () => {
        const csv = exportInvestmentLedgerToCsv(ledgerWithTwo(), { sourceName, exportedAt });
        const tampered = csv.replace('-100000', '-100000.5');
        const preview = previewInvestmentLedgerCsvImport(tampered, { sourceName, parsedAt });
        expect(preview.errorCount).toBe(1);
        expect(preview.errors[0]?.reason).toMatch(/integer number of paise/);
    });
});

describe('duplicate detection in previews', () => {
    it('reports within-batch hard duplicates and rejects them on commit', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });
        const rows = [...data.transactions, { ...data.transactions[0] }];
        const preview = previewInvestmentLedgerJsonImport(
            JSON.stringify({ ...data, transactions: rows, transactionCount: rows.length }),
            { sourceName, parsedAt },
        );

        expect(preview.duplicateGroupCount).toBe(1);
        expect(preview.duplicateGroups[0]?.scope).toBe('within-batch');
        expect(preview.duplicateGroups[0]?.classification).toBe('duplicate-id');

        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.accepted).toHaveLength(2);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0]?.classification).toBe('duplicate-id');
    });

    it('reports re-imports against the existing ledger and rejects suspected duplicates by default', () => {
        const existing = ledgerWithTwo();
        const preview = previewInvestmentLedgerJsonImport(jsonText(existing), {
            sourceName,
            parsedAt,
            existingLedger: existing,
        });

        expect(preview.duplicateGroups.length).toBeGreaterThan(0);
        expect(
            preview.duplicateGroups.some(
                (group) =>
                    group.scope === 'against-existing' && group.classification === 'duplicate-id',
            ),
        ).toBe(true);

        const result = commitInvestmentLedgerImportPreview(existing, preview, {
            sourceName,
            importedAt,
        });
        expect(result.accepted).toHaveLength(0);
        expect(result.rejected).toHaveLength(2);
        expect(result.ledger.size).toBe(2);
    });

    it('accepts suspected duplicates only with an explicit reviewedBy override', () => {
        const existing = new InvestmentLedger([purchase('tx-1')]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-9')])),
            { sourceName, parsedAt, existingLedger: existing },
        );
        expect(preview.duplicateGroups).toHaveLength(1);

        const result = commitInvestmentLedgerImportPreview(existing, preview, {
            sourceName,
            importedAt,
            allowSuspectedDuplicates: true,
            reviewedBy: 'Sekhar (synthetic review)',
        });
        expect(result.acceptedWithReview).toHaveLength(1);
        expect(result.reviewedBy).toBe('Sekhar (synthetic review)');
        expect(result.ledger.size).toBe(2);
    });

    it('does not confuse account/reference pairs that only collide under a separator join', () => {
        // Account "A" with reference "B\nC" and account "A\nB" with
        // reference "C" are distinct pairs. The preview's against-existing
        // reference index used to join them with "\n" and report a false
        // duplicate; it now uses an unambiguous JSON-array key.
        const existing = new InvestmentLedger([
            purchase('tx-1', { accountId: 'A', externalReference: 'B\nC' }),
        ]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(
                new InvestmentLedger([
                    purchase('tx-2', { accountId: 'A\nB', externalReference: 'C' }),
                ]),
            ),
            { sourceName, parsedAt, existingLedger: existing },
        );

        expect(preview.duplicateGroups).toEqual([]);
        expect(preview.duplicateGroupCount).toBe(0);
    });

    it('reports a case-variant reference against the existing ledger as a near-duplicate', () => {
        const existing = new InvestmentLedger([purchase('tx-1', { externalReference: 'REF-1' })]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-2', { externalReference: 'ref-1' })])),
            { sourceName, parsedAt, existingLedger: existing },
        );

        expect(preview.duplicateGroups).toHaveLength(1);
        expect(preview.duplicateGroups[0]?.scope).toBe('against-existing');
        expect(preview.duplicateGroups[0]?.classification).toBe('suspected-near-duplicate');
    });

    it('dispatches on format through previewInvestmentLedgerImport', () => {
        const csv = exportInvestmentLedgerToCsv(ledgerWithTwo(), { sourceName, exportedAt });
        const preview = previewInvestmentLedgerImport(csv, 'csv', { sourceName, parsedAt });
        expect(preview.format).toBe('csv');
        expect(preview.validCount).toBe(2);
    });
});

describe('duplicateCandidateCount counts candidates only', () => {
    it('counts one suspected candidate against the existing ledger, not the existing twin', () => {
        const existing = new InvestmentLedger([purchase('tx-1')]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-9')])),
            { sourceName, parsedAt, existingLedger: existing },
        );

        expect(preview.duplicateGroupCount).toBe(1);
        expect(preview.duplicateGroups[0]?.classification).toBe('suspected-identical-fields');
        expect(preview.duplicateCandidateCount).toBe(1);
    });

    it('counts one near-duplicate candidate against the existing ledger', () => {
        const existing = new InvestmentLedger([purchase('tx-1', { externalReference: 'REF-1' })]);
        const preview = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-2', { externalReference: 'ref-1' })])),
            { sourceName, parsedAt, existingLedger: existing },
        );

        expect(preview.duplicateGroups).toHaveLength(1);
        expect(preview.duplicateGroups[0]?.classification).toBe('suspected-near-duplicate');
        expect(preview.duplicateCandidateCount).toBe(1);
    });

    it('counts both re-imported candidates against the existing ledger', () => {
        const existing = ledgerWithTwo();
        const preview = previewInvestmentLedgerJsonImport(jsonText(existing), {
            sourceName,
            parsedAt,
            existingLedger: existing,
        });

        expect(preview.duplicateGroups).toHaveLength(2);
        expect(preview.duplicateCandidateCount).toBe(2);
    });

    it('counts both batch rows that share one id within the batch', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });
        const rows = [...data.transactions, { ...data.transactions[0] }];
        const preview = previewInvestmentLedgerJsonImport(
            JSON.stringify({ ...data, transactions: rows, transactionCount: rows.length }),
            { sourceName, parsedAt },
        );

        expect(preview.duplicateGroupCount).toBe(1);
        expect(preview.duplicateCandidateCount).toBe(2);
    });
});

describe('previewChecksum binds preview to commit', () => {
    it('is present, well-formed and verifies on a clean preview', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });

        expect(preview.previewChecksum).toMatch(/^[0-9a-f]{8}$/);
        expect(() => {
            verifyPreviewChecksum(preview);
        }).not.toThrow();
    });

    it('refuses a commit when a candidate was changed after previewing', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });
        // Notes are outside the business fingerprint, so a checksum
        // over fingerprints alone would miss this edit; the checksum
        // covers the full export record of every candidate.
        const tampered = {
            ...preview,
            candidates: preview.candidates.map((candidate, index) =>
                index === 0 ? { ...candidate, notes: 'Edited after preview.' } : candidate,
            ),
        };

        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), tampered, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/preview checksum does not match/);
    });

    it('refuses a commit when a candidate no longer constructs', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });
        const tampered = {
            ...preview,
            candidates: preview.candidates.map((candidate, index) =>
                index === 0
                    ? { ...candidate, cashAmount: new Money(-999, Currency.INR) }
                    : candidate,
            ),
        };

        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), tampered, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/must reconcile to quantity multiplied by unit price/);
    });

    it('refuses a commit when candidates were reordered or a duplicate group was dropped', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });
        const reordered = { ...preview, candidates: [...preview.candidates].reverse() };
        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), reordered, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/preview checksum does not match/);

        const existing = new InvestmentLedger([purchase('tx-1')]);
        const suspected = previewInvestmentLedgerJsonImport(
            jsonText(new InvestmentLedger([purchase('tx-9')])),
            { sourceName, parsedAt, existingLedger: existing },
        );
        expect(suspected.duplicateGroupCount).toBe(1);
        const groupDropped = { ...suspected, duplicateGroups: [], duplicateGroupCount: 0 };
        expect(() =>
            commitInvestmentLedgerImportPreview(existing, groupDropped, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/preview checksum does not match/);
    });

    it('refuses a commit when the checksum itself is missing', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText(ledgerWithTwo()), {
            sourceName,
            parsedAt,
        });
        const stripped = { ...preview, previewChecksum: '' };

        expect(() =>
            commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), stripped, {
                sourceName,
                importedAt,
            }),
        ).toThrow(/previewChecksum must be an 8-digit/);
    });
});

describe('CSV round-trip fidelity', () => {
    it('preserves a note that starts with a quote followed by a formula character', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { notes: "'=quoted text", externalReference: 'REF-1' }),
            purchase('tx-2', { notes: "'hello", externalReference: 'REF-2' }),
            purchase('tx-3', { notes: "''=twice quoted", externalReference: 'REF-3' }),
            dividend('tx-4'),
        ]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });

        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions.map((tx) => tx.notes)).toEqual([
            "'=quoted text",
            "'hello",
            "''=twice quoted",
            'Synthetic dividend, formula-like note: =2+2',
        ]);
    });

    it('preserves an external reference that starts with a quote followed by a formula character', () => {
        const ledger = new InvestmentLedger([purchase('tx-1', { externalReference: "'@BROKER" })]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });

        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions[0]?.externalReference).toBe("'@BROKER");
    });

    it('preserves a tiny fractional quantity that String() would render in exponent notation', () => {
        const tiny = new InvestmentTransaction({
            id: Identifier.create('tx-1'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Purchase,
            quantity: 0.0000001,
            unitPrice: new Money(100_000_000, Currency.INR),
            cashAmount: new Money(-10, Currency.INR),
            date: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        });
        const ledger = new InvestmentLedger([tiny]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });

        expect(csv).toContain('0.0000001');
        expect(csv).not.toContain('1e-7');

        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions[0]?.quantity).toBe(0.0000001);
    });

    it('preserves notes with embedded newlines and carriage returns', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { notes: 'line one\nline two\r\nline three' }),
        ]);
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });

        expect(preview.errorCount).toBe(0);
        const result = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
        });
        expect(result.ledger.transactions[0]?.notes).toBe('line one\nline two\r\nline three');
    });
});

describe('verifyInvestmentLedgerRoundTrip', () => {
    it('verifies JSON and CSV round-trips for an adversarial ledger', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { notes: "'=quoted, with comma" }),
            purchase('tx-2', {
                quantity: 0.0000001,
                unitPrice: new Money(100_000_000, Currency.INR),
                cashAmount: new Money(-10, Currency.INR),
            }),
            dividend('tx-3'),
        ]);

        const verification = verifyInvestmentLedgerRoundTrip(ledger, {
            sourceName,
            exportedAt,
            parsedAt,
            importedAt,
        });

        expect(verification).toEqual({
            sourceName,
            transactionCount: 3,
            jsonVerified: true,
            csvVerified: true,
        });
    });

    it('verifies an empty ledger', () => {
        const verification = verifyInvestmentLedgerRoundTrip(InvestmentLedger.empty(), {
            sourceName,
            exportedAt,
            parsedAt,
            importedAt,
        });

        expect(verification.transactionCount).toBe(0);
        expect(verification.jsonVerified).toBe(true);
        expect(verification.csvVerified).toBe(true);
    });
});

describe('validateInvestmentLedgerExportData', () => {
    it('accepts distinct account/reference pairs that only collide under a separator join', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([
                purchase('tx-1', { accountId: 'A', externalReference: 'B\nC' }),
                purchase('tx-2', { accountId: 'A\nB', externalReference: 'C' }),
            ]),
            { sourceName, exportedAt },
        );

        expect(() => {
            validateInvestmentLedgerExportData(data);
        }).not.toThrow();
    });

    it('rejects a tampered amount, a tampered count and a duplicate id', () => {
        const data = exportInvestmentLedgerToJson(ledgerWithTwo(), { sourceName, exportedAt });
        expect(() => {
            validateInvestmentLedgerExportData(data);
        }).not.toThrow();

        const tamperedAmount = {
            ...data,
            transactions: data.transactions.map((row, index) =>
                index === 0 ? { ...row, cashAmountPaise: -99_999 } : row,
            ),
        } as InvestmentLedgerExportData;
        expect(() => {
            validateInvestmentLedgerExportData(tamperedAmount);
        }).toThrow(/must equal quantity multiplied by unitPricePaise/);

        expect(() => {
            validateInvestmentLedgerExportData({ ...data, transactionCount: 99 });
        }).toThrow(/transactionCount must equal/);

        const duplicated = {
            ...data,
            transactions: [...data.transactions, { ...data.transactions[0] }],
            transactionCount: 3,
        } as InvestmentLedgerExportData;
        expect(() => {
            validateInvestmentLedgerExportData(duplicated);
        }).toThrow(/duplicate transaction id/);
    });

    it('rejects imports larger than 10 MiB', () => {
        const oversized = ' '.repeat(10 * 1024 * 1024 + 1);
        expect(() =>
            previewInvestmentLedgerJsonImport(oversized, { sourceName, parsedAt }),
        ).toThrow(/10 MiB/);
        expect(() => previewInvestmentLedgerCsvImport(oversized, { sourceName, parsedAt })).toThrow(
            /10 MiB/,
        );
    });
});
