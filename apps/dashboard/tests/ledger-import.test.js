import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import {
    createLedgerImportCorrectionBinding,
    detectLedgerImportFormat,
    encodeLedgerImportWorkbookBase64,
    isStatementLedgerImportFormat,
    ledgerImportCorrectionBindingForSession,
    ledgerImportDisplayRowNumber,
    ledgerImportCandidateDetail,
    ledgerImportCountsLine,
    ledgerImportHistoryRow,
    ledgerImportMirrorAheadCount,
    ledgerImportMirrorAheadOfServer,
    ledgerImportOutcomeLines,
    ledgerImportRowCandidate,
    ledgerImportRowEligible,
    ledgerImportRowNeedsReview,
    ledgerImportStatusReport,
    ledgerImportStatusReportLines,
} from '../ledger-import.js';

const COUNTS = {
    totalRows: 6,
    validCount: 2,
    invalidCount: 1,
    duplicateCount: 2,
    suspectedCount: 1,
    committedCount: 1,
    committedWithReviewCount: 0,
    alreadyCommittedCount: 0,
    skippedInvalidCount: 0,
    skippedDuplicateCount: 0,
    skippedSuspectedCount: 0,
    skippedNotApprovedCount: 1,
    remainingEligibleCount: 2,
};

function makeSession() {
    return {
        sessionId: 'session-1',
        format: 'csv',
        sourceName: 'broker.csv',
        status: 'partially-committed',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
        counts: COUNTS,
        preview: {
            errors: [{ index: 1, reason: 'bad quantity' }],
            candidates: [
                {
                    id: 'tx-a', accountId: 'acct-1', instrumentId: 'inst-1',
                    type: 'Purchase', date: '2026-11-01T00:00:00.000Z',
                    recordedAt: '2026-11-01T00:00:00.000Z', quantity: 5,
                    unitPricePaise: 210000, cashAmountPaise: -1050000,
                    currency: 'INR', externalReference: 'REF-1',
                },
                {
                    id: 'tx-b', accountId: 'acct-1', instrumentId: 'inst-1',
                    type: 'Dividend', date: '2026-11-05T00:00:00.000Z',
                    recordedAt: '2026-11-05T00:00:00.000Z',
                    cashAmountPaise: 7500, currency: 'INR',
                },
            ],
        },
        rows: [
            { index: 0, previewIndex: 0, state: 'committed', reason: 'ok', transactionId: 'tx-a' },
            { index: 1, previewIndex: 1, state: 'invalid', reason: 'bad quantity' },
            { index: 2, previewIndex: 2, state: 'valid', reason: 'ok' },
            { index: 3, state: 'invalid', reason: 'mapping failed' },
        ],
    };
}

describe('ledger import format detection', () => {
    it('identifies json by extension and by content', () => {
        expect(detectLedgerImportFormat('ledger.json', '{}')).toBe('json');
        expect(detectLedgerImportFormat('ledger.txt', ' {"format":"PFO"}')).toBe('json');
    });

    it('identifies canonical ledger csv by its exact header', () => {
        const content = 'id,accountId,instrumentId,type,date,recordedAt,cashAccountId\n'
            + 'tx-1,acct,inst,Purchase,2026-11-01,2026-11-01,\n';
        expect(detectLedgerImportFormat('anything.csv', content)).toBe('csv');
    });

    it('treats other csv files as statement csv and refuses to guess the rest', () => {
        expect(detectLedgerImportFormat('statement.csv', 'Date,Symbol,Qty\n')).toBe('statement-csv');
        expect(detectLedgerImportFormat('', '')).toBeNull();
    });
});

describe('statement workbook import helpers (Wave G)', () => {
    it('identifies a statement workbook by its .xlsx name without decoding it as text', () => {
        expect(detectLedgerImportFormat('statement.xlsx', '')).toBe('statement-xlsx');
        expect(detectLedgerImportFormat('Statement.XLSX', 'not text')).toBe('statement-xlsx');
        expect(isStatementLedgerImportFormat('statement-xlsx')).toBe(true);
        expect(isStatementLedgerImportFormat('statement-csv')).toBe(true);
        expect(isStatementLedgerImportFormat('csv')).toBe(false);
    });

    it('encodes workbook bytes as canonical base64 across chunk boundaries', () => {
        const bytes = new Uint8Array(70_000);
        for (let index = 0; index < bytes.length; index += 1) {
            bytes[index] = index % 256;
        }
        const encoded = encodeLedgerImportWorkbookBase64(bytes);
        expect(encoded).toBe(Buffer.from(bytes).toString('base64'));
        expect(Buffer.from(encoded, 'base64')).toEqual(Buffer.from(bytes));
    });
});

describe('ledger import row eligibility', () => {
    it('only valid, suspected and not-approved rows can still commit', () => {
        for (const state of ['valid', 'suspected-duplicate', 'skipped-suspected-duplicate', 'skipped-not-approved']) {
            expect(ledgerImportRowEligible({ state })).toBe(true);
        }
        for (const state of ['invalid', 'duplicate-within-file', 'duplicate-in-ledger', 'committed', 'already-committed', 'skipped-invalid', 'skipped-duplicate']) {
            expect(ledgerImportRowEligible({ state })).toBe(false);
        }
    });

    it('flags suspected duplicates for explicit review', () => {
        expect(ledgerImportRowNeedsReview({ state: 'suspected-duplicate' })).toBe(true);
        expect(ledgerImportRowNeedsReview({ state: 'valid' })).toBe(false);
    });
});

describe('ledger import projections', () => {
    it('summarises counts with every class named', () => {
        expect(ledgerImportCountsLine(COUNTS)).toBe(
            '6 row(s): 2 valid · 1 invalid · 2 duplicate · 1 suspected · 1 committed · 2 remaining eligible',
        );
    });

    it('renders an outcome report accounting for every class', () => {
        const lines = ledgerImportOutcomeLines({
            committedCount: 1,
            committedWithReviewCount: 0,
            alreadyCommittedCount: 1,
            skippedInvalidCount: 1,
            skippedDuplicateCount: 2,
            skippedSuspectedCount: 1,
            skippedNotApprovedCount: 1,
        });
        expect(lines).toContain('Committed: 1');
        expect(lines).toContain('Skipped not approved: 1');
        expect(lines).toHaveLength(7);
    });

    it('tolerates outcome reports persisted before skipped-not-approved existed', () => {
        const lines = ledgerImportOutcomeLines({
            committedCount: 0,
            committedWithReviewCount: 0,
            alreadyCommittedCount: 0,
            skippedInvalidCount: 0,
            skippedDuplicateCount: 0,
            skippedSuspectedCount: 0,
        });
        expect(lines).toContain('Skipped not approved: 0');
    });

    it('resolves candidates around preview errors and mapping-error rows', () => {
        const session = makeSession();
        expect(ledgerImportRowCandidate(session, session.rows[0])?.id).toBe('tx-a');
        expect(ledgerImportRowCandidate(session, session.rows[1])).toBeNull();
        expect(ledgerImportRowCandidate(session, session.rows[2])?.id).toBe('tx-b');
        expect(ledgerImportRowCandidate(session, session.rows[3])).toBeNull();
    });

    it('formats candidate detail in exact rupees from integer paise', () => {
        const session = makeSession();
        expect(ledgerImportCandidateDetail(session.preview.candidates[0])).toBe(
            'tx-a · Purchase · acct-1 · inst-1 · 2026-11-01 · qty 5 · unit 2100.00 INR · cash -10500.00 INR · ref REF-1',
        );
        expect(ledgerImportCandidateDetail(null)).toBe('—');
    });

    it('projects history rows with provenance and resume availability', () => {
        const history = ledgerImportHistoryRow({
            sessionId: 'session-1',
            sourceName: 'broker.csv',
            format: 'csv',
            status: 'partially-committed',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
            counts: COUNTS,
            outcomeReportCount: 1,
            resumable: true,
        });
        expect(history).toMatchObject({
            sourceName: 'broker.csv',
            totalRows: 6,
            committedRows: 1,
            rejectedRows: 1,
            duplicateRows: 2,
            remainingEligibleCount: 2,
            resumable: true,
        });
    });
});

describe('ledgerImportMirrorAheadOfServer', () => {
    const mirror = {
        investmentAccounts: [{ id: 'acct-1' }],
        investmentInstruments: [{ id: 'inst-1' }],
        investmentTransactions: [{ id: 'tx-1' }, { id: 'tx-2' }],
    };

    it('reports every mirror record missing from an unsaved server payload', () => {
        const missing = ledgerImportMirrorAheadOfServer(mirror, {});
        expect(missing).toEqual({
            investmentAccounts: ['acct-1'],
            investmentInstruments: ['inst-1'],
            investmentTransactions: ['tx-1', 'tx-2'],
        });
        expect(ledgerImportMirrorAheadCount(missing)).toBe(4);
    });

    it('is empty once the mirror ledger is saved to the server payload', () => {
        const missing = ledgerImportMirrorAheadOfServer(mirror, mirror);
        expect(ledgerImportMirrorAheadCount(missing)).toBe(0);
    });

    it('tolerates missing collections on either side', () => {
        expect(ledgerImportMirrorAheadCount(
            ledgerImportMirrorAheadOfServer({}, undefined),
        )).toBe(0);
        expect(ledgerImportMirrorAheadOfServer(mirror, undefined)
            .investmentTransactions).toEqual(['tx-1', 'tx-2']);
    });
});

describe('import-status report (Mission 9, sequence 6/7)', () => {
    const summary = (overrides) => ({
        sessionId: 's', sourceName: 'Synthetic', format: 'ledger-csv',
        status: 'completed', createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        counts: { ...COUNTS }, resumable: false, outcomeReportCount: 1,
        ...overrides,
    });

    it('summarizes sessions by status and format with outcome totals', () => {
        const report = ledgerImportStatusReport([
            summary({
                sessionId: 's1',
                counts: { ...COUNTS, committedCount: 3, remainingEligibleCount: 0 },
            }),
            summary({
                sessionId: 's2', status: 'partially-committed', format: 'statement-csv',
                counts: { ...COUNTS, committedCount: 1, remainingEligibleCount: 2 },
                resumable: true,
            }),
            summary({
                sessionId: 's3', status: 'previewed', format: 'ledger-json',
                counts: { ...COUNTS, committedCount: 0, remainingEligibleCount: 4 },
                resumable: true, outcomeReportCount: 0,
            }),
        ]);
        expect(report.hasSessions).toBe(true);
        expect(report.sessionCount).toBe(3);
        expect(report.byStatus).toEqual({
            completed: 1, 'partially-committed': 1, previewed: 1,
        });
        expect(report.byFormat).toEqual({
            'ledger-csv': 1, 'statement-csv': 1, 'ledger-json': 1,
        });
        expect(report.committedRows).toBe(4);
        expect(report.remainingEligibleRows).toBe(6);
        expect(report.resumableSessions).toBe(2);
        expect(report.outcomeReports).toBe(2);
        const lines = ledgerImportStatusReportLines(report);
        expect(lines[0]).toMatch(/3 session\(s\)/);
        expect(lines.some((line) => line.includes('2 resumable session'))).toBe(true);
    });

    it('reports an empty history as unavailable, never as zero activity', () => {
        const report = ledgerImportStatusReport([]);
        expect(report.hasSessions).toBe(false);
        expect(ledgerImportStatusReportLines(report)[0]).toMatch(/unavailable, not zero/);
    });
});

describe('ledger import display row numbers (Wave F)', () => {
    it('counts the header as row 1 for csv/statement and starts json at row 1', () => {
        expect(ledgerImportDisplayRowNumber('csv', 0)).toBe(2);
        expect(ledgerImportDisplayRowNumber('statement-csv', 2)).toBe(4);
        // Spreadsheet header is row 1, so data index 0 is row 2.
        expect(ledgerImportDisplayRowNumber('statement-xlsx', 0)).toBe(2);
        expect(ledgerImportDisplayRowNumber('statement-xlsx', 2)).toBe(4);
        expect(ledgerImportDisplayRowNumber('json', 0)).toBe(1);
    });
});

describe('ledger import correction binding (Wave F)', () => {
    const sessionA = { sessionId: 'a', sourceName: 'a.csv', format: 'csv' };
    const sessionB = { sessionId: 'b', sourceName: 'b.csv', format: 'csv' };

    it('binds content to its own session only', () => {
        const binding = createLedgerImportCorrectionBinding(sessionA, 'content-a');
        expect(ledgerImportCorrectionBindingForSession(binding, sessionA)).toBe(binding);
        // Inspecting another session must never surface this content.
        expect(ledgerImportCorrectionBindingForSession(binding, sessionB)).toBeNull();
        expect(ledgerImportCorrectionBindingForSession(null, sessionA)).toBeNull();
        expect(ledgerImportCorrectionBindingForSession(binding, null)).toBeNull();
    });

    it('refuses a same-id session whose source or format differs', () => {
        const binding = createLedgerImportCorrectionBinding(sessionA, 'content-a', 'tpl-1');
        expect(binding.templateId).toBe('tpl-1');
        expect(ledgerImportCorrectionBindingForSession(
            binding, { ...sessionA, sourceName: 'renamed.csv' },
        )).toBeNull();
        expect(ledgerImportCorrectionBindingForSession(
            binding, { ...sessionA, format: 'json' },
        )).toBeNull();
    });
});

describe('statement workbook UI reachability (Wave G)', () => {
    it('accepts .xlsx on every import file input with a distinct format option', async () => {
        const [html, workspace, styles] = await Promise.all([
            readFile(new URL('../index.html', import.meta.url), 'utf8'),
            readFile(new URL('../ledger-import-workspace.js', import.meta.url), 'utf8'),
            readFile(new URL('../styles.css', import.meta.url), 'utf8'),
        ]);
        for (const id of [
            'ledger-import-file',
            'ledger-import-reupload',
            'ledger-import-correction-file',
        ]) {
            const input = html.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0] ?? '';
            expect(input, id).toContain('.xlsx');
            expect(input, id).toContain(
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            );
        }
        expect(html).toContain(
            '<option value="statement-xlsx">Broker statement spreadsheet (.xlsx, template mapping)</option>',
        );
        expect(html).not.toContain('Spreadsheet (.xlsx) files are not accepted');
        // Preview/resume/correction read workbooks as base64 bytes,
        // show the template picker for both statement formats, and
        // give history Inspect buttons distinct accessible names.
        expect(workspace).toContain('encodeLedgerImportWorkbookBase64');
        expect(workspace).toContain('isStatementLedgerImportFormat(format)');
        expect(workspace).toContain('Inspect import session for ${history.sourceName}');
        expect(workspace).toContain("$('#ledger-import-format').value = session.format");
        expect(workspace).toContain("$('#ledger-import-correction-text-row').hidden = isWorkbook");
        // 320px containment for the import panel.
        expect(styles).toContain('#ledger-import{min-width:0;overflow-wrap:anywhere}');
    });
});
