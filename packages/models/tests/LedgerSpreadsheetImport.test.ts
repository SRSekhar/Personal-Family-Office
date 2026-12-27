import { describe, expect, it } from 'vitest';
import { utils as xlsxUtils, write as writeWorkbook } from '@e965/xlsx';

import { Currency } from '../src/index.js';
import { InvestmentLedger } from '../src/investments/InvestmentLedger.js';
import { commitInvestmentLedgerImportPreview } from '../src/investments/InvestmentLedgerImportExport.js';
import {
    mapSpreadsheetToCanonicalCsv,
    previewSpreadsheetStatementImport,
    readSpreadsheetGrid,
    spreadsheetGridToCsvText,
    type StatementFieldMapping,
} from '../src/investments/LedgerSpreadsheetImport.js';

const parsedAt = new Date('2026-12-01T04:05:00.000Z');
const recordedAt = new Date('2026-12-01T04:05:00.000Z');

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

const header = ['TradeDate', 'Symbol', 'Side', 'Qty', 'Price', 'Amount', 'OrderId'];

function workbookBuffer(
    sheets: ReadonlyArray<{ name: string; rows: ReadonlyArray<readonly unknown[]> }>,
): Uint8Array {
    const workbook = xlsxUtils.book_new();
    for (const sheet of sheets) {
        xlsxUtils.book_append_sheet(
            workbook,
            xlsxUtils.aoa_to_sheet(sheet.rows as unknown[][]),
            sheet.name,
        );
    }
    return writeWorkbook(workbook, { bookType: 'xlsx', type: 'buffer' }) as Uint8Array;
}

function tradeWorkbook(): Uint8Array {
    return workbookBuffer([
        {
            name: 'Trades',
            rows: [
                header,
                [new Date(2026, 0, 5), 'INFY', 'BUY', 10, 1500.25, -15002.5, 'ORD-1'],
                [new Date(2026, 0, 6), 'INFY', 'SELL', 4, 1520, 6080, 'ORD-2'],
            ],
        },
    ]);
}

// Minimal stored (uncompressed) ZIP builder, so a test can hand-craft
// .xlsx XML the spreadsheet writer would never emit — such as a
// formula cell with no cached value. Standard CRC-32 (ISO 3309).
const CRC32_TABLE: readonly number[] = ((): number[] => {
    const table: number[] = [];
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table.push(c >>> 0);
    }
    return table;
})();

function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc = (CRC32_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(entries: ReadonlyArray<readonly [string, string]>): Uint8Array {
    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const [name, content] of entries) {
        const nameBytes = encoder.encode(name);
        const dataBytes = encoder.encode(content);
        const crc = crc32(dataBytes);
        const local = new Uint8Array(30 + nameBytes.length);
        const view = new DataView(local.buffer);
        view.setUint32(0, 0x04034b50, true);
        view.setUint16(4, 20, true);
        view.setUint32(14, crc, true);
        view.setUint32(18, dataBytes.length, true);
        view.setUint32(22, dataBytes.length, true);
        view.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);
        parts.push(local, dataBytes);
        const record = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(record.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(4, 20, true);
        centralView.setUint16(6, 20, true);
        centralView.setUint32(16, crc, true);
        centralView.setUint32(20, dataBytes.length, true);
        centralView.setUint32(24, dataBytes.length, true);
        centralView.setUint16(28, nameBytes.length, true);
        centralView.setUint32(42, offset, true);
        record.set(nameBytes, 46);
        central.push(record);
        offset += local.length + dataBytes.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    const out = new Uint8Array(offset + centralSize + 22);
    let at = 0;
    for (const part of [...parts, ...central, end]) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

function minimalXlsx(sheetXml: string): Uint8Array {
    return zipStore([
        [
            '[Content_Types].xml',
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
                '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
                '</Types>',
        ],
        [
            '_rels/.rels',
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
                '</Relationships>',
        ],
        [
            'xl/workbook.xml',
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
                '<sheets><sheet name="Trades" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ],
        [
            'xl/_rels/workbook.xml.rels',
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
                '</Relationships>',
        ],
        ['xl/worksheets/sheet1.xml', sheetXml],
    ]);
}

/** Patch fields of one entry's central-directory record in place. */
function patchCentralEntry(
    archive: Uint8Array,
    name: string,
    patch: (view: DataView, recordOffset: number) => void,
): Uint8Array {
    const bytes = new Uint8Array(archive);
    const nameBytes = new TextEncoder().encode(name);
    outer: for (let at = 0; at + nameBytes.length <= bytes.length; at += 1) {
        for (let i = 0; i < nameBytes.length; i += 1) {
            if (bytes[at + i] !== nameBytes[i]) {
                continue outer;
            }
        }
        const recordOffset = at - 46;
        const view = new DataView(bytes.buffer);
        if (recordOffset >= 0 && view.getUint32(recordOffset, true) === 0x02014b50) {
            patch(view, recordOffset);
            return bytes;
        }
    }
    throw new Error(`central entry ${name} not found`);
}

describe('readSpreadsheetGrid', () => {
    it('reads dates, numbers and text deterministically', () => {
        const grid = readSpreadsheetGrid(tradeWorkbook());
        expect(grid.sheetName).toBe('Trades');
        expect(grid.sheetNames).toEqual(['Trades']);
        expect(grid.header).toEqual(header);
        expect(grid.rows).toEqual([
            ['2026-01-05', 'INFY', 'BUY', '10', '1500.25', '-15002.5', 'ORD-1'],
            ['2026-01-06', 'INFY', 'SELL', '4', '1520', '6080', 'ORD-2'],
        ]);
    });

    it('keeps Excel serial dates on their calendar day in Asia/Calcutta (IST)', () => {
        // Regression for the Excel-serial date lesson: serial
        // arithmetic can land 1 ms before local midnight in
        // half-hour-offset zones (IST), and reading local calendar
        // components then shifts the date back a day. The grid must
        // return the calendar date the sheet shows for year/leap
        // boundaries, whether the cell is a raw serial with a date
        // format (what Excel writes) or a local-midnight Date.
        // Run under TZ=Asia/Calcutta; CI in UTC cannot catch this.
        const serialFor = (year: number, month: number, day: number): number =>
            Math.round((Date.UTC(year, month, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
        const workbook = xlsxUtils.book_new();
        const sheet = xlsxUtils.aoa_to_sheet([
            header,
            [serialFor(2026, 0, 1), 'INFY', 'BUY', 1, 100, -100, 'IST-1'],
            [serialFor(2026, 11, 31), 'INFY', 'BUY', 1, 100, -100, 'IST-2'],
            [serialFor(2028, 1, 29), 'INFY', 'BUY', 1, 100, -100, 'IST-3'],
            [new Date(2026, 0, 5), 'INFY', 'BUY', 1, 100, -100, 'IST-4'],
        ]);
        for (const cell of ['A2', 'A3', 'A4']) {
            (sheet[cell] as { z?: string }).z = 'yyyy-mm-dd';
        }
        xlsxUtils.book_append_sheet(workbook, sheet, 'Trades');
        const buffer = writeWorkbook(workbook, {
            bookType: 'xlsx',
            type: 'buffer',
        }) as Uint8Array;
        expect(readSpreadsheetGrid(buffer).rows.map((row) => row[0])).toEqual([
            '2026-01-01',
            '2026-12-31',
            '2028-02-29',
            '2026-01-05',
        ]);
        const result = previewSpreadsheetStatementImport(buffer, mapping, {
            sourceName: 'Synthetic IST workbook',
            parsedAt,
            recordedAt,
        });
        expect(result.mappingErrors).toEqual([]);
        expect(
            result.preview.candidates.map((candidate) => candidate.date.toISOString()),
        ).toEqual([
            '2026-01-01T00:00:00.000Z',
            '2026-12-31T00:00:00.000Z',
            '2028-02-29T00:00:00.000Z',
            '2026-01-05T00:00:00.000Z',
        ]);
    });

    it('refuses a table that does not start at A1 so row numbers cannot lie', () => {
        const workbook = xlsxUtils.book_new();
        const sheet = xlsxUtils.aoa_to_sheet(
            [header, ['2026-01-05', 'INFY', 'BUY', 10, 100, -1000, 'ORD-1']],
            { origin: 'B2' },
        );
        // The writer normalises the dimension to A1; a real
        // producer's offset table declares B2, which is what the
        // reader must refuse.
        sheet['!ref'] = 'B2:H3';
        xlsxUtils.book_append_sheet(workbook, sheet, 'Trades');
        const buffer = writeWorkbook(workbook, {
            bookType: 'xlsx',
            type: 'buffer',
        }) as Uint8Array;
        expect(() => readSpreadsheetGrid(buffer)).toThrow('must start at cell A1');
    });

    it('ignores trailing blank rows but fails an interior blank row by spreadsheet row', () => {
        const buffer = workbookBuffer([
            {
                name: 'Trades',
                rows: [
                    header,
                    ['2026-01-05', 'INFY', 'BUY', 10, 100, -1000, 'ORD-1'],
                    ['', '', '', '', '', '', ''],
                    ['2026-01-06', 'INFY', 'SELL', 1, 100, 100, 'ORD-2'],
                    ['', '', '', '', '', '', ''],
                    ['', '', '', '', '', '', ''],
                ],
            },
        ]);
        expect(readSpreadsheetGrid(buffer).rows).toHaveLength(3);
        const result = previewSpreadsheetStatementImport(buffer, mapping, {
            sourceName: 'Synthetic blank-row workbook',
            parsedAt,
            recordedAt,
        });
        expect(result.sourceRowCount).toBe(3);
        expect(result.mappingErrors).toHaveLength(1);
        expect(result.mappingErrors[0]?.index).toBe(1);
        // Header is spreadsheet row 1, so the blank record is row 3.
        expect(result.mappingErrors[0]?.reason).toMatch(/^Row 3:/u);
    });

    it('reads a named sheet and refuses an unknown one', () => {
        const buffer = workbookBuffer([
            { name: 'First', rows: [header, ['2026-01-05', 'INFY', 'BUY', 10, 100, -1000, 'A']] },
            { name: 'Second', rows: [header, ['2026-01-06', 'INFY', 'SELL', 1, 100, 100, 'B']] },
        ]);
        expect(readSpreadsheetGrid(buffer, { sheetName: 'Second' }).rows[0]?.[6]).toBe('B');
        expect(() => readSpreadsheetGrid(buffer, { sheetName: 'Missing' })).toThrow(
            'has no sheet named "Missing"',
        );
    });

    it('refuses a formula cell with no cached value', () => {
        // The writer drops a formula cell with no cached value on
        // round-trip, so this case is built as a minimal stored .xlsx
        // by hand: a real producer can emit exactly this XML.
        const sheetXml =
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<dimension ref="A1:G2"/><sheetData><row r="1">' +
            header
                .map(
                    (name, index) =>
                        `<c r="${xlsxUtils.encode_cell({ r: 0, c: index })}" t="str"><v>${name}</v></c>`,
                )
                .join('') +
            '</row><row r="2"><c r="A2" t="f"><f>1+1</f></c></row>' +
            '</sheetData></worksheet>';
        expect(() => readSpreadsheetGrid(minimalXlsx(sheetXml))).toThrow(
            'formula with no cached value',
        );
    });

    it('refuses an error cell', () => {
        const errorSheet = xlsxUtils.aoa_to_sheet([header]);
        errorSheet['A2'] = { t: 'e', v: '#DIV/0!' };
        errorSheet['!ref'] = 'A1:G2';
        const errorWorkbook = xlsxUtils.book_new();
        xlsxUtils.book_append_sheet(errorWorkbook, errorSheet, 'Trades');
        const errorBuffer = writeWorkbook(errorWorkbook, {
            bookType: 'xlsx',
            type: 'buffer',
        }) as Uint8Array;
        expect(() => readSpreadsheetGrid(errorBuffer)).toThrow('error cell');
    });

    it('uses a formula cached value without evaluating it', () => {
        const workbook = xlsxUtils.book_new();
        const sheet = xlsxUtils.aoa_to_sheet([header]);
        sheet['A2'] = { t: 'str', f: 'TEXT(1,"0")', v: '2026-01-05' };
        sheet['B2'] = { t: 's', v: 'INFY' };
        sheet['C2'] = { t: 's', v: 'BUY' };
        sheet['D2'] = { t: 'n', v: 10 };
        sheet['E2'] = { t: 'n', v: 100 };
        sheet['F2'] = { t: 'n', v: -1000 };
        sheet['G2'] = { t: 's', v: 'ORD-9' };
        sheet['!ref'] = 'A1:G2';
        xlsxUtils.book_append_sheet(workbook, sheet, 'Trades');
        const buffer = writeWorkbook(workbook, { bookType: 'xlsx', type: 'buffer' }) as Uint8Array;
        const grid = readSpreadsheetGrid(buffer);
        expect(grid.rows[0]?.[0]).toBe('2026-01-05');
    });

    it('refuses a sparse sheet whose range spans too many total cells', () => {
        // One stored cell, but the declared range is 100,001 rows x
        // 256 columns: row/column caps pass individually, the grid
        // would still materialise 25.6M cells.
        const sheetXml =
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<dimension ref="A1:IV100001"/><sheetData><row r="1">' +
            '<c r="A1" t="str"><v>TradeDate</v></c></row></sheetData></worksheet>';
        expect(() => readSpreadsheetGrid(minimalXlsx(sheetXml))).toThrow('total cells');
    });

    it('refuses zip-bomb archives from the central directory before parsing', () => {
        const sheetXml =
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<dimension ref="A1:A1"/><sheetData><row r="1">' +
            '<c r="A1" t="str"><v>TradeDate</v></c></row></sheetData></worksheet>';
        const honest = minimalXlsx(sheetXml);
        // A tiny archive declaring a 200 MiB sheet part (deflate, so
        // the stored-size cross-check does not fire first).
        const bomb = patchCentralEntry(honest, 'xl/worksheets/sheet1.xml', (view, at) => {
            view.setUint16(at + 10, 8, true);
            view.setUint32(at + 24, 200 * 1024 * 1024, true);
        });
        expect(() => readSpreadsheetGrid(bomb)).toThrow('uncompressed bytes');
        // Entries individually under the per-entry cap but over the
        // total cap in aggregate.
        let aggregate = honest;
        for (const name of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']) {
            aggregate = patchCentralEntry(aggregate, name, (view, at) => {
                view.setUint16(at + 10, 8, true);
                view.setUint32(at + 24, 50 * 1024 * 1024, true);
            });
        }
        expect(() => readSpreadsheetGrid(aggregate)).toThrow('total uncompressed bytes');
        // ZIP64 sentinel hides real sizes from the scan: refused.
        const zip64 = new Uint8Array(honest);
        new DataView(zip64.buffer).setUint16(zip64.length - 22 + 10, 0xffff, true);
        expect(() => readSpreadsheetGrid(zip64)).toThrow('ZIP64');
        // Duplicate part names are ambiguous to every reader.
        const duplicate = zipStore([
            ['xl/workbook.xml', '<workbook/>'],
            ['xl/workbook.xml', '<workbook/>'],
        ]);
        expect(() => readSpreadsheetGrid(duplicate)).toThrow('duplicate ZIP entry');
        // Entry-count cap.
        const many = zipStore(
            Array.from(
                { length: 513 },
                (_, index) => [`part-${String(index)}.xml`, '<x/>'] as const,
            ),
        );
        expect(() => readSpreadsheetGrid(many)).toThrow('entries');
    });

    it('refuses empty input and non-workbook bytes', () => {
        expect(() => readSpreadsheetGrid(new Uint8Array())).toThrow('Spreadsheet import is empty');
        expect(() => readSpreadsheetGrid(new TextEncoder().encode('not a workbook'))).toThrow(
            'not a readable .xlsx workbook',
        );
    });
});

describe('spreadsheetGridToCsvText', () => {
    it('quotes formula-like text the same way the canonical exporter does', () => {
        const csv = spreadsheetGridToCsvText({
            sheetName: 'Trades',
            sheetNames: ['Trades'],
            header: ['A', 'B'],
            rows: [['=1+1', 'plain']],
        });
        expect(csv).toBe('"A","B"\r\n"\'=1+1","plain"\r\n');
    });
});

describe('previewSpreadsheetStatementImport', () => {
    it('previews a workbook through the same gate as a CSV statement', () => {
        const result = previewSpreadsheetStatementImport(tradeWorkbook(), mapping, {
            sourceName: 'Synthetic broker workbook',
            parsedAt,
            recordedAt,
        });
        expect(result.preview.candidateCount).toBe(2);
        expect(result.preview.validCount).toBe(2);
        expect(result.mappingErrors).toEqual([]);
        expect(result.preview.candidates[0]?.id.toString()).toBe('stmt:account-1:ORD-1');
    });

    it('maps a workbook to canonical CSV with the same mapping errors as CSV', () => {
        const buffer = workbookBuffer([
            {
                name: 'Trades',
                rows: [
                    header,
                    ['2026-01-05', 'INFY', 'BUY', 10, 1500.25, -15002.5, 'ORD-1'],
                    ['not-a-date', 'INFY', 'BUY', 1, 100, -100, 'ORD-2'],
                ],
            },
        ]);
        const mapped = mapSpreadsheetToCanonicalCsv(buffer, mapping, recordedAt);
        expect(mapped.sourceRowCount).toBe(2);
        expect(mapped.mappedRowCount).toBe(1);
        expect(mapped.mappingErrors).toHaveLength(1);
        expect(mapped.mappingErrors[0]?.index).toBe(1);
    });

    it('commits a workbook preview idempotently: a repeat import is all duplicates', () => {
        const first = previewSpreadsheetStatementImport(tradeWorkbook(), mapping, {
            sourceName: 'Synthetic broker workbook',
            parsedAt,
            recordedAt,
        });
        const ledger = new InvestmentLedger();
        const afterFirst = commitInvestmentLedgerImportPreview(ledger, first.preview, {
            sourceName: 'Synthetic broker workbook',
            importedAt: new Date('2026-12-01T04:10:00.000Z'),
        });
        expect(afterFirst.ledger.transactions).toHaveLength(2);
        const second = previewSpreadsheetStatementImport(tradeWorkbook(), mapping, {
            sourceName: 'Synthetic broker workbook',
            parsedAt,
            recordedAt,
            existingLedger: afterFirst.ledger,
        });
        expect(second.preview.duplicateGroups.length).toBeGreaterThan(0);
        expect(second.preview.duplicateCandidateCount).toBe(2);
        // Valid rows are still valid rows; duplicates are refused at
        // commit, so a repeat import adds nothing to the ledger.
        expect(second.preview.validCount).toBe(2);
        const afterSecond = commitInvestmentLedgerImportPreview(afterFirst.ledger, second.preview, {
            sourceName: 'Synthetic broker workbook',
            importedAt: new Date('2026-12-01T04:20:00.000Z'),
        });
        expect(afterSecond.ledger.transactions).toHaveLength(2);
        expect(afterSecond.rejected).toHaveLength(2);
    });
});
