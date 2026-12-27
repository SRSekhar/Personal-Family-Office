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
    exportInvestmentLedgerToJson,
    previewInvestmentLedgerJsonImport,
    serializeInvestmentLedgerJson,
} from '../src/investments/InvestmentLedgerImportExport.js';
import {
    commitInvestmentLedgerImportPartial,
    resumeInvestmentLedgerImport,
} from '../src/investments/InvestmentLedgerImportRecovery.js';
import {
    applyImportOutcomeReportToSession,
    bindReuploadedPreviewToImportSession,
    createInvestmentLedgerImportSession,
    investmentLedgerImportSessionPreview,
    validateInvestmentLedgerImportSession,
    validateInvestmentLedgerImportSessionCollection,
} from '../src/investments/InvestmentLedgerImportSession.js';
import {
    previewStatementImport,
    type StatementFieldMapping,
} from '../src/investments/InvestmentStatementImport.js';

const sourceName = 'synthetic-broker-export.json';
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const createdAt = new Date('2026-11-30T04:06:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');
const exportedAt = new Date('2026-11-30T04:00:00.000Z');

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
        notes: 'Synthetic dividend',
    });
}

function correction(id: string): InvestmentTransaction {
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
        correctionOfTransactionId: 'tx-div',
    });
}

function jsonText(transactions: InvestmentTransaction[]): string {
    return serializeInvestmentLedgerJson(
        exportInvestmentLedgerToJson(new InvestmentLedger(transactions), {
            sourceName,
            exportedAt,
        }),
    );
}

function sessionFor(
    transactions: InvestmentTransaction[],
    existing?: InvestmentLedger,
): ReturnType<typeof createInvestmentLedgerImportSession> {
    const preview = previewInvestmentLedgerJsonImport(jsonText(transactions), {
        sourceName,
        parsedAt,
        ...(existing === undefined ? {} : { existingLedger: existing }),
    });
    return createInvestmentLedgerImportSession(preview, {
        sessionId: 'session-1',
        format: 'json',
        createdAt,
    });
}

describe('createInvestmentLedgerImportSession', () => {
    it('classifies valid, invalid and duplicate rows in source order', () => {
        const existing = new InvestmentLedger([purchase('tx-existing')]);
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([purchase('tx-valid', { quantity: 7, cashAmount: new Money(-700, Currency.INR) }), purchase('tx-existing'), purchase('tx-dup')]),
            { sourceName, exportedAt },
        );
        const mutated = {
            ...data,
            transactionCount: 5,
            transactions: [
                ...data.transactions,
                data.transactions[2],
                { ...data.transactions[0], id: 'tx-invalid', cashAmountPaise: 0 },
            ],
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(mutated), {
            sourceName,
            parsedAt,
            existingLedger: existing,
        });
        const session = createInvestmentLedgerImportSession(preview, {
            sessionId: 'session-1',
            format: 'json',
            createdAt,
        });

        expect(session.status).toBe('previewed');
        // Keep-one (Wave F): the first within-file hard duplicate is
        // the eligible keeper; only the later copy stays blocked.
        expect(session.rows.map((row) => row.state)).toEqual([
            'valid',
            'duplicate-in-ledger',
            // Keeper, but its fields also match the existing ledger
            // entry, so it still needs suspected-duplicate review.
            'suspected-duplicate',
            'duplicate-within-file',
            'invalid',
        ]);
        expect(session.rows[2]?.reason).toContain('keeps this one copy');
        expect(session.rows[3]?.reason).toContain('Row 3 is the first occurrence');
        // JSON row numbering: first transaction is row 1 in the UI,
        // the reason text and the file alike.
        expect(session.rows[4]?.reason).toMatch(/^Row 5:/u);
        expect(session.counts.remainingEligibleCount).toBe(2);
        expect(() => {
            validateInvestmentLedgerImportSession(session);
        }).not.toThrow();
        // Round-trip through JSON, as backup/SQLite persistence does.
        const restored = JSON.parse(JSON.stringify(session)) as unknown;
        expect(() => {
            validateInvestmentLedgerImportSession(restored);
        }).not.toThrow();
    });

    it('includes statement mapping-error rows in row accounting', () => {
        const mapping: StatementFieldMapping = {
            accountId: 'account-1',
            currency: Currency.INR,
            dateColumn: 'TradeDate',
            dateFormat: 'dd-mmm-yyyy',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId',
            sideColumn: 'Side',
            quantityColumn: 'Qty',
            unitPriceColumn: 'Price',
            amountColumn: 'Amount',
        };
        const csv = [
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
            '05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1',
            '31-Feb-2026,INFY,BUY,1,100.00,"-100.00",ORD-2',
            '06-Jan-2026,INFY,SELL,4,1520.00,"6,080.00",ORD-3',
            '',
        ].join('\r\n');
        const result = previewStatementImport(csv, mapping, {
            sourceName: 'synthetic-statement.csv',
            parsedAt,
            recordedAt: parsedAt,
        });
        expect(result.mappingErrors).toHaveLength(1);
        expect(result.sourceRowCount).toBe(3);

        const session = createInvestmentLedgerImportSession(result.preview, {
            sessionId: 'session-statement',
            format: 'statement-csv',
            createdAt,
            mappingErrors: result.mappingErrors,
            sourceRowCount: result.sourceRowCount,
        });
        expect(session.sourceRowCount).toBe(3);
        expect(session.rows.map((row) => [row.index, row.state])).toEqual([
            [0, 'valid'],
            [1, 'invalid'],
            [2, 'valid'],
        ]);
        expect(session.rows[1]?.previewIndex).toBeUndefined();
        // Header counts as row 1: source index 1 is file row 3.
        expect(session.rows[1]?.reason).toMatch(/^Row 3:/u);
        expect(session.mappingErrors[0]?.index).toBe(1);
        expect(session.counts.invalidCount).toBe(1);
        expect(session.counts.remainingEligibleCount).toBe(2);
    });

    it('carries a statement-xlsx session with keep-one duplicates and spreadsheet rows', () => {
        // The workbook preview is a canonical csv preview plus
        // mapping errors, exactly like statement-csv; the session
        // format records that the source was a spreadsheet so the
        // UI/history never relabel it, and row numbers are the
        // spreadsheet rows (header = row 1).
        const mapping: StatementFieldMapping = {
            accountId: 'account-1',
            currency: Currency.INR,
            dateColumn: 'TradeDate',
            dateFormat: 'yyyy-mm-dd',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId',
            sideColumn: 'Side',
            quantityColumn: 'Qty',
            unitPriceColumn: 'Price',
            amountColumn: 'Amount',
        };
        const csv = [
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
            '2026-01-05,INFY,BUY,10,100.00,-1000.00,ORD-1',
            '2026-01-05,INFY,BUY,10,100.00,-1000.00,ORD-1',
            'not-a-date,INFY,BUY,1,100.00,-100.00,ORD-2',
            '',
        ].join('\r\n');
        const result = previewStatementImport(csv, mapping, {
            sourceName: 'synthetic-statement.xlsx',
            parsedAt,
            recordedAt: parsedAt,
        });
        const session = createInvestmentLedgerImportSession(result.preview, {
            sessionId: 'session-xlsx',
            format: 'statement-xlsx',
            createdAt,
            mappingErrors: result.mappingErrors,
            sourceRowCount: result.sourceRowCount,
        });
        expect(session.format).toBe('statement-xlsx');
        expect(session.rows.map((row) => row.state)).toEqual([
            'valid',
            'duplicate-within-file',
            'invalid',
        ]);
        expect(session.rows[0]?.reason).toContain('keeps this one copy');
        expect(session.rows[1]?.reason).toContain('Row 2 is the first occurrence');
        expect(session.rows[2]?.reason).toMatch(/^Row 4:/u);
        const restored = JSON.parse(JSON.stringify(session)) as unknown;
        expect(() => {
            validateInvestmentLedgerImportSession(restored);
        }).not.toThrow();
    });

    it('rejects a tampered preview checksum and inconsistent source counts', () => {
        const preview = previewInvestmentLedgerJsonImport(jsonText([purchase('tx-1')]), {
            sourceName,
            parsedAt,
        });
        expect(() =>
            createInvestmentLedgerImportSession(
                { ...preview, previewChecksum: preview.previewChecksum === 'ffffffff' ? '00000000' : 'ffffffff' },
                { sessionId: 'session-1', format: 'json', createdAt },
            ),
        ).toThrow('checksum');
        expect(() =>
            createInvestmentLedgerImportSession(preview, {
                sessionId: 'session-1',
                format: 'json',
                createdAt,
                sourceRowCount: 5,
            }),
        ).toThrow('sourceRowCount');
    });
});

describe('session preview reconstruction and corruption', () => {
    it('rebuilds a checksum-identical preview from the stored session', () => {
        const session = sessionFor([purchase('tx-1'), purchase('tx-2', { quantity: 5, cashAmount: new Money(-500, Currency.INR) })]);
        const preview = investmentLedgerImportSessionPreview(session);
        expect(preview.candidates.map((candidate) => candidate.id.value)).toEqual(['tx-1', 'tx-2']);
        expect(preview.previewChecksum).toBe(session.preview.previewChecksum);
    });

    it('fails closed when a stored candidate is corrupted', () => {
        const session = sessionFor([purchase('tx-1')]);
        const corrupted = JSON.parse(JSON.stringify(session)) as {
            preview: { candidates: Array<{ cashAmountPaise: number }> };
        };
        const candidate = corrupted.preview.candidates[0];
        if (candidate === undefined) {throw new Error('fixture candidate missing');}
        candidate.cashAmountPaise = -999_999;
        expect(() => {
            validateInvestmentLedgerImportSession(corrupted);
        }).toThrow();
        expect(() => {
            investmentLedgerImportSessionPreview(corrupted as never);
        }).toThrow();
    });

    it('rejects duplicate session ids in a collection', () => {
        const session = sessionFor([purchase('tx-1')]);
        expect(() => {
            validateInvestmentLedgerImportSessionCollection([session, session]);
        }).toThrow('duplicate');
    });
});

describe('partial commit, apply and resume', () => {
    it('advances row states, keeps unapproved rows eligible and resumes without duplicates', () => {
        const session = sessionFor([
            purchase('tx-1'),
            purchase('tx-2', { quantity: 5, cashAmount: new Money(-500, Currency.INR) }),
        ]);
        const preview = investmentLedgerImportSessionPreview(session);
        const first = commitInvestmentLedgerImportPartial(InvestmentLedger.empty(), preview, {
            sourceName,
            importedAt,
            approvedRowIndexes: [0],
        });
        expect(first.report.rows.map((row) => row.outcome)).toEqual([
            'committed',
            'skipped-not-approved',
        ]);
        expect(first.report.skippedNotApprovedCount).toBe(1);

        const partial = applyImportOutcomeReportToSession(session, first.report, importedAt);
        expect(partial.status).toBe('partially-committed');
        expect(partial.rows.map((row) => row.state)).toEqual([
            'committed',
            'skipped-not-approved',
        ]);
        expect(partial.counts.remainingEligibleCount).toBe(1);
        expect(partial.outcomeReports).toHaveLength(1);

        const resumedAt = new Date('2026-12-01T09:00:00.000Z');
        const second = resumeInvestmentLedgerImport(first.ledger, preview, first.report, {
            sourceName,
            importedAt: resumedAt,
        });
        expect(second.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed',
            'committed',
        ]);
        expect(second.ledger.size).toBe(2);

        const completed = applyImportOutcomeReportToSession(partial, second.report, resumedAt);
        expect(completed.status).toBe('completed');
        expect(completed.counts.remainingEligibleCount).toBe(0);
        expect(completed.outcomeReports).toHaveLength(2);
        expect(() => {
            validateInvestmentLedgerImportSession(completed);
        }).not.toThrow();
        expect(() => {
            applyImportOutcomeReportToSession(completed, second.report, resumedAt);
        }).toThrow('already records');
    });

    it('resumes from a re-uploaded identical file parsed at a different time', () => {
        const text = jsonText([purchase('tx-1')]);
        const firstPreview = previewInvestmentLedgerJsonImport(text, { sourceName, parsedAt });
        const session = createInvestmentLedgerImportSession(firstPreview, {
            sessionId: 'session-1',
            format: 'json',
            createdAt,
        });
        // Restart: the same file is re-uploaded and parsed days later.
        const reuploaded = previewInvestmentLedgerJsonImport(text, {
            sourceName,
            parsedAt: new Date('2026-12-05T10:00:00.000Z'),
        });
        expect(() => {
            bindReuploadedPreviewToImportSession(session, reuploaded);
        }).not.toThrow();

        const first = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            firstPreview,
            { sourceName, importedAt, approvedRowIndexes: [] },
        );
        const resumed = resumeInvestmentLedgerImport(
            first.ledger,
            reuploaded,
            first.report,
            { sourceName, importedAt: new Date('2026-12-05T10:05:00.000Z') },
        );
        expect(resumed.report.committedCount).toBe(1);
        expect(resumed.ledger.size).toBe(1);
    });

    it('refuses a changed source file with an explicit new-session instruction', () => {
        const session = sessionFor([purchase('tx-1')]);
        const changed = previewInvestmentLedgerJsonImport(
            jsonText([purchase('tx-1'), purchase('tx-2', { quantity: 3, cashAmount: new Money(-300, Currency.INR) })]),
            { sourceName, parsedAt },
        );
        expect(() => {
            bindReuploadedPreviewToImportSession(session, changed);
        }).toThrow('changed since');
        const renamed = previewInvestmentLedgerJsonImport(jsonText([purchase('tx-1')]), {
            sourceName: 'different-file.json',
            parsedAt,
        });
        expect(() => {
            bindReuploadedPreviewToImportSession(session, renamed);
        }).toThrow('different-file.json');
    });
});

describe('correction transactions through an import session', () => {
    it('stores, rebuilds and commits a correction with its link and proposal provenance', () => {
        const session = sessionFor([dividend('tx-div'), correction('tx-corr')]);

        // The stored preview record carries the link and provenance.
        const stored = session.preview.candidates[1];
        expect(stored?.correctionOfTransactionId).toBe('tx-div');
        expect(stored?.provenanceSource).toBe('reconciliation-proposal');
        expect(stored?.provenanceSourceId).toBe('proposal-1');
        // Survives the JSON persistence round-trip.
        const restored = JSON.parse(JSON.stringify(session)) as typeof session;
        expect(() => {
            validateInvestmentLedgerImportSession(restored);
        }).not.toThrow();

        const preview = investmentLedgerImportSessionPreview(restored);
        expect(preview.candidates[1]?.correctionOfTransactionId).toBe('tx-div');
        expect(preview.candidates[1]?.provenance).toEqual({
            source: 'reconciliation-proposal',
            sourceId: 'proposal-1',
        });

        // The server stamps import-session provenance on the commit;
        // the correction keeps its proposal provenance.
        const stamp = { source: 'import-session', sourceId: 'session-1' } as const;
        const { ledger, report } = commitInvestmentLedgerImportPartial(
            InvestmentLedger.empty(),
            preview,
            { sourceName, importedAt, provenance: stamp },
        );
        expect(report.rows.map((row) => row.outcome)).toEqual(['committed', 'committed']);
        const basis = ledger.transactions.find((tx) => tx.id.toString() === 'tx-div');
        const landed = ledger.transactions.find((tx) => tx.id.toString() === 'tx-corr');
        expect(basis?.provenance).toEqual(stamp);
        expect(landed?.correctionOfTransactionId).toBe('tx-div');
        expect(landed?.provenance).toEqual({
            source: 'reconciliation-proposal',
            sourceId: 'proposal-1',
        });

        const completed = applyImportOutcomeReportToSession(session, report, importedAt);
        expect(completed.status).toBe('completed');

        // Repeating the commit reports both rows already-committed.
        const repeated = resumeInvestmentLedgerImport(ledger, preview, report, {
            sourceName,
            importedAt: new Date('2026-12-01T09:00:00.000Z'),
            provenance: stamp,
        });
        expect(repeated.report.alreadyCommittedCount).toBe(2);
        expect(repeated.ledger.size).toBe(2);
    });

    it('fails closed when a stored candidate gains an unknown field or orphan provenance id', () => {
        const session = sessionFor([dividend('tx-div'), correction('tx-corr')]);
        const unknownField = JSON.parse(JSON.stringify(session)) as {
            preview: { candidates: Array<Record<string, unknown>> };
        };
        const first = unknownField.preview.candidates[0] as Record<string, unknown>;
        first['surpriseField'] = 'x';
        expect(() => {
            validateInvestmentLedgerImportSession(unknownField);
        }).toThrow('unknown field');

        const orphan = JSON.parse(JSON.stringify(session)) as {
            preview: { candidates: Array<Record<string, unknown>> };
        };
        const basis = orphan.preview.candidates[0] as Record<string, unknown>;
        basis['provenanceSourceId'] = 'proposal-9';
        expect(() => {
            validateInvestmentLedgerImportSession(orphan);
        }).toThrow('provenanceSourceId requires a provenanceSource');
    });
});

describe('re-upload binding covers provenance-bearing fields', () => {
    it('refuses a re-upload changed only in notes, cash linkage or provenance', () => {
        const original = purchase('tx-1', {
            notes: 'original note',
            cashAccountId: 'cash-1',
            provenance: { source: 'manual', sourceId: 'operator-a' },
        });
        const session = sessionFor([original]);
        const variants: InvestmentTransaction[] = [
            purchase('tx-1', {
                notes: 'changed note',
                cashAccountId: 'cash-1',
                provenance: { source: 'manual', sourceId: 'operator-a' },
            }),
            purchase('tx-1', {
                notes: 'original note',
                cashAccountId: 'cash-2',
                provenance: { source: 'manual', sourceId: 'operator-a' },
            }),
            purchase('tx-1', {
                notes: 'original note',
                cashAccountId: 'cash-1',
                provenance: { source: 'manual', sourceId: 'operator-b' },
            }),
            purchase('tx-1', { notes: 'original note', cashAccountId: 'cash-1' }),
        ];
        for (const variant of variants) {
            const reuploaded = previewInvestmentLedgerJsonImport(jsonText([variant]), {
                sourceName,
                parsedAt: new Date('2026-12-05T10:00:00.000Z'),
            });
            expect(() => {
                bindReuploadedPreviewToImportSession(session, reuploaded);
            }).toThrow('changed since');
        }
        // The identical file still binds.
        const identical = previewInvestmentLedgerJsonImport(jsonText([original]), {
            sourceName,
            parsedAt: new Date('2026-12-05T10:00:00.000Z'),
        });
        expect(() => {
            bindReuploadedPreviewToImportSession(session, identical);
        }).not.toThrow();
    });

    it('refuses a re-upload whose correction link changed', () => {
        const session = sessionFor([dividend('tx-div'), correction('tx-corr')]);
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([dividend('tx-div'), correction('tx-corr')]),
            { sourceName, exportedAt },
        );
        const relinked = {
            ...data,
            transactions: data.transactions.map((record) =>
                record.id === 'tx-corr'
                    ? { ...record, correctionOfTransactionId: 'tx-other' }
                    : record,
            ),
        };
        const reuploaded = previewInvestmentLedgerJsonImport(JSON.stringify(relinked), {
            sourceName,
            parsedAt: new Date('2026-12-05T10:00:00.000Z'),
        });
        expect(reuploaded.errorCount).toBe(0);
        expect(() => {
            bindReuploadedPreviewToImportSession(session, reuploaded);
        }).toThrow('changed since');
    });
});
