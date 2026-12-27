import { read as readWorkbook, utils as xlsxUtils } from '@e965/xlsx';

import { INVESTMENT_LEDGER_IMPORT_MAX_BYTES } from './InvestmentLedgerImportExport.js';
import {
    mapStatementCsvToCanonicalCsv,
    previewStatementImport,
    type StatementCanonicalCsvResult,
    type StatementFieldMapping,
    type StatementImportPreviewOptions,
    type StatementImportPreviewResult,
} from './InvestmentStatementImport.js';

export type { StatementFieldMapping } from './InvestmentStatementImport.js';

/**
 * Spreadsheet statement import: read the first (or named) sheet of an
 * `.xlsx` workbook into the same strict CSV pipeline a statement CSV
 * takes, so one mapping, one preview and one commit gate serve both
 * file shapes.
 *
 * The parser is `@e965/xlsx@0.20.3`, pinned exact — not the npm
 * `xlsx` package. The npm registry stops at `xlsx@0.18.5`, which
 * carries two HIGH advisories with no npm fix (GHSA-4r6h-8v6p-xvw6
 * prototype pollution, fixed in 0.19.3; GHSA-5pgg-2g8v-p4x9 ReDoS,
 * fixed in 0.20.2; the fixes ship only from the vendor's CDN), and
 * the repo's CI audit gate (`pnpm audit --audit-level=high`) fails
 * the tree while `xlsx@0.18.5` is in it. `@e965/xlsx@0.20.3` is the
 * vendor's 0.20.3 build republished to npm: its 24 code files were
 * verified byte-identical to the official SheetJS CDN tarball
 * `xlsx-0.20.3.tgz` (only `package.json` name/repository and the
 * README republish note differ), so it carries both fixes; no
 * advisory is filed against the `@e965/xlsx` name, so it audits
 * clean. The republish is unofficial — if a maintained, audited
 * spreadsheet parser becomes the better choice, replace this
 * dependency (and its lockfile entry) rather than returning to
 * npm `xlsx`.
 *
 * The workbook is never trusted as a ledger: every cell is converted
 * to text deterministically, the grid is rendered to CSV text with the
 * same formula-safe quoting the canonical exporter uses, and the
 * result flows through `previewStatementImport` unchanged — mapping
 * errors, duplicate detection and preview checksums all apply.
 *
 * Conversion rules, all fail-closed:
 * - Numbers become their exact decimal text (`String(value)`); amounts
 *   are re-parsed by the statement mapping, which refuses anything
 *   that is not a whole number of paise, so display rounding in the
 *   spreadsheet cannot silently change an amount.
 * - Excel dates (with `cellDates: true`) become `yyyy-mm-dd` from
 *   their UTC calendar components: SheetJS 0.20.3 returns a date cell
 *   as its wall-clock date at UTC, so the UTC date is the date shown
 *   in Excel in every zone. A date stored as text is passed through
 *   unchanged and parsed by the mapping's declared date format.
 * - Booleans become `TRUE` / `FALSE`; empty cells become empty text.
 * - Formula cells use their cached value, never evaluated here; a
 *   formula with no cached value is refused, as is any error cell.
 * - The table must start at A1 (header in row 1) so every row
 *   number in a preview error is the spreadsheet row the operator
 *   sees; trailing fully-blank rows are ignored like trailing blank
 *   CSV lines, while a blank row between records fails mapping.
 * - Only the selected sheet is read. Hidden sheets are not skipped
 *   silently — selecting one by name reads it like any other sheet,
 *   and the operator names the sheet they mean.
 *
 * Limits mirror the CSV importer: 10 MiB workbook, 100,000 data rows,
 * 256 columns, 32 sheets, 2.5M total grid cells. A ZIP central-
 * directory pre-scan additionally caps archive entries (512) and
 * declared uncompressed sizes (64 MiB per entry, 128 MiB total)
 * before the parser inflates anything, so a zip-bomb workbook is
 * refused from its headers. Anything larger is refused, never
 * truncated.
 */

export const LEDGER_SPREADSHEET_MAX_BYTES = INVESTMENT_LEDGER_IMPORT_MAX_BYTES;

export const LEDGER_SPREADSHEET_MAX_ROWS = 100_000;

export const LEDGER_SPREADSHEET_MAX_COLUMNS = 256;

export const LEDGER_SPREADSHEET_MAX_SHEETS = 32;

/**
 * Archive-level caps enforced by a ZIP central-directory pre-scan
 * BEFORE the spreadsheet parser inflates anything: a 10 MiB workbook
 * can otherwise declare gigabytes of uncompressed XML (a zip bomb)
 * and exhaust memory inside the parser, where no limit of ours runs.
 * The caps are generous for a statement workbook (a handful of XML
 * parts) and fail closed: anything larger is refused, never read.
 */
export const LEDGER_SPREADSHEET_MAX_ZIP_ENTRIES = 512;

export const LEDGER_SPREADSHEET_MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

export const LEDGER_SPREADSHEET_MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

/**
 * Total grid cells (rows x columns of the declared sheet range),
 * checked before the grid is materialised. The row and column caps
 * alone allow 100,001 x 256 = 25.6M cells from a sparse sheet whose
 * range spans far-apart cells; the grid loop would allocate a string
 * per cell. 2.5M cells still admits 100,000 rows x 25 columns.
 */
export const LEDGER_SPREADSHEET_MAX_CELLS = 2_500_000;

export interface LedgerSpreadsheetGrid {
    readonly sheetName: string;
    readonly sheetNames: readonly string[];
    /** First row of the sheet; the mapping's column names. */
    readonly header: readonly string[];
    /** Data rows (header excluded), each exactly `header.length` cells. */
    readonly rows: ReadonlyArray<readonly string[]>;
}

export interface ReadSpreadsheetGridOptions {
    /** Sheet to read; defaults to the first sheet. */
    readonly sheetName?: string;
}

/**
 * The shape `readSpreadsheetGrid` needs from a workbook, stated
 * structurally: the `xlsx` package's own types do not resolve under
 * this repo's lint program, so the reader result is cast to this
 * interface at the single boundary instead of leaking `any` through
 * the module.
 */
interface SpreadsheetWorkbook {
    readonly SheetNames: readonly string[];
    readonly Sheets: Record<string, Record<string, unknown>>;
}

export function readSpreadsheetGrid(
    data: Uint8Array,
    options: ReadSpreadsheetGridOptions = {},
): LedgerSpreadsheetGrid {
    if (!(data instanceof Uint8Array) || data.length === 0) {
        throw new RangeError('Spreadsheet import is empty.');
    }
    if (data.byteLength > LEDGER_SPREADSHEET_MAX_BYTES) {
        throw new RangeError(
            `Spreadsheet import exceeds the ${String(LEDGER_SPREADSHEET_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    // An .xlsx file is a ZIP archive. The reader is lenient enough to
    // parse plain text as a one-cell CSV workbook, so a non-ZIP input
    // must be refused here rather than read as a bogus sheet.
    if (data[0] !== 0x50 || data[1] !== 0x4b) {
        throw new RangeError(
            'Spreadsheet import is not a readable .xlsx workbook: input is not a ZIP archive.',
        );
    }
    // Bound the archive before the parser inflates it: entry count,
    // per-entry and total declared uncompressed sizes, and structural
    // sanity (no ZIP64, no encryption, no overlapping entry data).
    prescanZipCentralDirectory(data);
    let workbook: SpreadsheetWorkbook;
    try {
        workbook = readWorkbook(data, { type: 'buffer', cellDates: true });
    } catch (error) {
        throw new RangeError(
            `Spreadsheet import is not a readable .xlsx workbook: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    const sheetNames = workbook.SheetNames;
    if (sheetNames.length === 0) {
        throw new RangeError('Spreadsheet import has no sheets.');
    }
    if (sheetNames.length > LEDGER_SPREADSHEET_MAX_SHEETS) {
        throw new RangeError(
            `Spreadsheet import has ${String(sheetNames.length)} sheets; at most ${String(LEDGER_SPREADSHEET_MAX_SHEETS)} are supported.`,
        );
    }
    const sheetName = options.sheetName ?? sheetNames[0];
    if (sheetName === undefined) {
        throw new RangeError('Spreadsheet import has no sheets.');
    }
    const worksheet = workbook.Sheets[sheetName];
    if (worksheet === undefined) {
        throw new RangeError(
            `Spreadsheet import has no sheet named "${sheetName}". Available sheets: ${sheetNames.join(', ')}.`,
        );
    }
    const ref = worksheet['!ref'];
    if (typeof ref !== 'string' || ref.length === 0) {
        throw new RangeError(`Spreadsheet sheet "${sheetName}" is empty.`);
    }
    const range = xlsxUtils.decode_range(ref);
    // The header must be spreadsheet row 1 starting at column A:
    // every preview/session reason names the spreadsheet row the
    // operator sees (header = row 1, first data row = row 2), and a
    // sheet whose table starts lower or further right would make
    // those row numbers point at the wrong rows. Refuse it and let
    // the operator move the table to A1 rather than guessing which
    // leading rows/columns are titles to skip.
    if (range.s.r !== 0 || range.s.c !== 0) {
        throw new RangeError(
            `Spreadsheet sheet "${sheetName}" table must start at cell A1 with the header in row 1; ` +
                'move the statement table to A1 so row numbers in import errors match the sheet.',
        );
    }
    const columnCount = range.e.c - range.s.c + 1;
    if (columnCount > LEDGER_SPREADSHEET_MAX_COLUMNS) {
        throw new RangeError(
            `Spreadsheet sheet "${sheetName}" has ${String(columnCount)} columns; at most ${String(LEDGER_SPREADSHEET_MAX_COLUMNS)} are supported.`,
        );
    }
    const rowCount = range.e.r - range.s.r + 1;
    if (rowCount - 1 > LEDGER_SPREADSHEET_MAX_ROWS) {
        throw new RangeError(
            `Spreadsheet sheet "${sheetName}" has ${String(rowCount - 1)} data rows; at most ${String(LEDGER_SPREADSHEET_MAX_ROWS)} are supported.`,
        );
    }
    if (rowCount < 1 || columnCount < 1 || rowCount * columnCount > LEDGER_SPREADSHEET_MAX_CELLS) {
        throw new RangeError(
            `Spreadsheet sheet "${sheetName}" spans ${String(rowCount)} rows x ${String(columnCount)} columns; at most ${String(LEDGER_SPREADSHEET_MAX_CELLS)} total cells are supported.`,
        );
    }
    // The parsed worksheet object itself must not carry more cells
    // than the grid cap, however sparse or dense its range claims to
    // be; count before materialising the grid.
    let storedCells = 0;
    for (const key of Object.keys(worksheet)) {
        if (!key.startsWith('!')) {
            storedCells += 1;
            if (storedCells > LEDGER_SPREADSHEET_MAX_CELLS) {
                throw new RangeError(
                    `Spreadsheet sheet "${sheetName}" stores more than ${String(LEDGER_SPREADSHEET_MAX_CELLS)} cells; at most ${String(LEDGER_SPREADSHEET_MAX_CELLS)} total cells are supported.`,
                );
            }
        }
    }
    const grid: string[][] = [];
    for (let r = range.s.r; r <= range.e.r; r += 1) {
        const row: string[] = [];
        for (let c = range.s.c; c <= range.e.c; c += 1) {
            row.push(readSpreadsheetCell(worksheet, sheetName, r, c));
        }
        grid.push(row);
    }
    const header = grid[0] as readonly string[];
    // Trailing fully-blank rows (a common formatted-but-empty tail
    // in exported workbooks) are not statement rows, exactly like
    // trailing blank lines in a statement CSV. A blank row between
    // records stays and fails mapping with its spreadsheet row
    // number, so no submitted row is silently dropped.
    const rows = grid.slice(1);
    while (rows.length > 0 && (rows[rows.length - 1] as readonly string[]).every((cell) => cell === '')) {
        rows.pop();
    }
    return {
        sheetName,
        sheetNames,
        header,
        rows,
    };
}

export function spreadsheetGridToCsvText(grid: LedgerSpreadsheetGrid): string {
    const lines = [grid.header, ...grid.rows].map((row) =>
        row.map((cell) => spreadsheetCsvTextCell(cell)).join(','),
    );
    return `${lines.join('\r\n')}\r\n`;
}

export function mapSpreadsheetToCanonicalCsv(
    data: Uint8Array,
    mapping: StatementFieldMapping,
    recordedAt: Date,
    options: ReadSpreadsheetGridOptions = {},
): StatementCanonicalCsvResult {
    const grid = readSpreadsheetGrid(data, options);
    return mapStatementCsvToCanonicalCsv(spreadsheetGridToCsvText(grid), mapping, recordedAt);
}

export function previewSpreadsheetStatementImport(
    data: Uint8Array,
    mapping: StatementFieldMapping,
    options: StatementImportPreviewOptions & ReadSpreadsheetGridOptions,
): StatementImportPreviewResult {
    const grid = readSpreadsheetGrid(data, {
        ...(options.sheetName === undefined ? {} : { sheetName: options.sheetName }),
    });
    return previewStatementImport(spreadsheetGridToCsvText(grid), mapping, options);
}

/**
 * ZIP central-directory pre-scan. Reads only the end-of-central-
 * directory record and the central directory (never entry data) and
 * refuses archives whose declared shape could exhaust memory when
 * inflated: too many entries, an entry or total uncompressed size
 * over the caps, ZIP64 sentinel values (a <=10 MiB statement
 * workbook never needs ZIP64, and the sentinels would hide the real
 * sizes from this scan), encrypted or non-deflate entries, duplicate
 * part names, local headers or entry data outside the archive, and
 * overlapping entry data extents (the classic overlapping-entry zip
 * bomb). Declared sizes are what the parser will allocate against;
 * a lying header is then caught by the parser's own CRC/size checks
 * or fails to parse — it cannot inflate past the declared bound
 * without the parser erroring.
 */
function prescanZipCentralDirectory(data: Uint8Array): void {
    const fail = (detail: string): RangeError =>
        new RangeError(`Spreadsheet import is not a readable .xlsx workbook: ${detail}`);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const length = data.byteLength;
    // Locate the end-of-central-directory record: the last 22 bytes
    // plus an optional comment of up to 64 KiB.
    let eocd = -1;
    const scanFloor = Math.max(0, length - 22 - 0xffff);
    for (let at = length - 22; at >= scanFloor; at -= 1) {
        if (
            view.getUint32(at, true) === 0x06054b50 &&
            at + 22 + view.getUint16(at + 20, true) === length
        ) {
            eocd = at;
            break;
        }
    }
    if (eocd < 0) {
        throw fail('ZIP end-of-central-directory record is missing.');
    }
    const diskNumber = view.getUint16(eocd + 4, true);
    const centralDisk = view.getUint16(eocd + 6, true);
    const entriesThisDisk = view.getUint16(eocd + 8, true);
    const entryCount = view.getUint16(eocd + 10, true);
    const centralSize = view.getUint32(eocd + 12, true);
    const centralOffset = view.getUint32(eocd + 16, true);
    if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
        throw fail('ZIP64 archives are not supported.');
    }
    if (diskNumber !== 0 || centralDisk !== 0 || entriesThisDisk !== entryCount) {
        throw fail('multi-disk ZIP archives are not supported.');
    }
    if (entryCount === 0) {
        throw fail('ZIP archive contains no entries.');
    }
    if (entryCount > LEDGER_SPREADSHEET_MAX_ZIP_ENTRIES) {
        throw fail(
            `ZIP archive has ${String(entryCount)} entries; at most ${String(LEDGER_SPREADSHEET_MAX_ZIP_ENTRIES)} are supported.`,
        );
    }
    const centralEnd = centralOffset + centralSize;
    if (centralOffset > eocd || centralEnd > eocd) {
        throw fail('ZIP central directory lies outside the archive.');
    }
    const names = new Set<string>();
    const extents: Array<readonly [number, number]> = [];
    let totalUncompressed = 0;
    let at = centralOffset;
    for (let index = 0; index < entryCount; index += 1) {
        if (at + 46 > centralEnd || view.getUint32(at, true) !== 0x02014b50) {
            throw fail('ZIP central directory is malformed.');
        }
        const flags = view.getUint16(at + 8, true);
        const method = view.getUint16(at + 10, true);
        const compressedSize = view.getUint32(at + 20, true);
        const uncompressedSize = view.getUint32(at + 24, true);
        const nameLength = view.getUint16(at + 28, true);
        const extraLength = view.getUint16(at + 30, true);
        const commentLength = view.getUint16(at + 32, true);
        const localOffset = view.getUint32(at + 42, true);
        const recordEnd = at + 46 + nameLength + extraLength + commentLength;
        if (recordEnd > centralEnd || nameLength === 0) {
            throw fail('ZIP central directory is malformed.');
        }
        if (
            compressedSize === 0xffffffff ||
            uncompressedSize === 0xffffffff ||
            localOffset === 0xffffffff
        ) {
            throw fail('ZIP64 archives are not supported.');
        }
        if ((flags & 0x0001) !== 0) {
            throw fail('encrypted ZIP entries are not supported.');
        }
        if (method !== 0 && method !== 8) {
            throw fail(`unsupported ZIP compression method ${String(method)}.`);
        }
        if (method === 0 && compressedSize !== uncompressedSize) {
            throw fail('stored ZIP entry sizes disagree.');
        }
        if (uncompressedSize > LEDGER_SPREADSHEET_MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
            throw fail(
                `a ZIP entry declares ${String(uncompressedSize)} uncompressed bytes; at most ${String(LEDGER_SPREADSHEET_MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES)} per entry are supported.`,
            );
        }
        totalUncompressed += uncompressedSize;
        if (totalUncompressed > LEDGER_SPREADSHEET_MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
            throw fail(
                `ZIP entries declare over ${String(LEDGER_SPREADSHEET_MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES)} total uncompressed bytes.`,
            );
        }
        const name = new TextDecoder('utf-8', { fatal: false }).decode(
            data.subarray(at + 46, at + 46 + nameLength),
        );
        if (names.has(name)) {
            throw fail(`duplicate ZIP entry "${name}".`);
        }
        names.add(name);
        // The local header and its data must lie before the central
        // directory, inside the archive.
        if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
            throw fail('ZIP local file header lies outside the archive.');
        }
        const localNameLength = view.getUint16(localOffset + 26, true);
        const localExtraLength = view.getUint16(localOffset + 28, true);
        const dataStart = localOffset + 30 + localNameLength + localExtraLength;
        const dataEnd = dataStart + compressedSize;
        if (dataStart > centralOffset || dataEnd > centralOffset) {
            throw fail('ZIP entry data lies outside the archive.');
        }
        extents.push([localOffset, dataEnd]);
        at = recordEnd;
    }
    if (at !== centralEnd) {
        throw fail('ZIP central directory size disagrees with its entries.');
    }
    extents.sort((a, b) => a[0] - b[0]);
    for (let index = 1; index < extents.length; index += 1) {
        const previous = extents[index - 1] as readonly [number, number];
        const current = extents[index] as readonly [number, number];
        if (current[0] < previous[1]) {
            throw fail('ZIP entry data extents overlap.');
        }
    }
}

function readSpreadsheetCell(
    worksheet: Record<string, unknown>,
    sheetName: string,
    row: number,
    column: number,
): string {
    const address = xlsxUtils.encode_cell({ r: row, c: column });
    const cell = worksheet[address] as
        { readonly t?: string; readonly v?: unknown; readonly f?: string } | undefined;
    if (cell === undefined) {
        return '';
    }
    // The cell type decides first: an error cell or a formula with no
    // cached value must fail closed even when the cached value is absent
    // (a reader may drop it), and must never be read as an empty cell.
    // A formula WITH a cached value arrives with `t` set to the cached
    // value's type, so it flows through the branches below and the
    // cached value is used without ever evaluating the formula.
    switch (cell.t) {
        case 'e': {
            const detail = typeof cell.v === 'string' ? cell.v : '';
            throw new RangeError(
                `Spreadsheet sheet "${sheetName}" cell ${address} is an error cell (${detail}); error cells are never imported.`,
            );
        }
        case 'f':
            throw new RangeError(
                `Spreadsheet sheet "${sheetName}" cell ${address} is a formula with no cached value; formulas are never evaluated.`,
            );
        case 'z':
            return '';
        case 'n': {
            if (typeof cell.v !== 'number' || !Number.isFinite(cell.v)) {
                throw new RangeError(
                    `Spreadsheet sheet "${sheetName}" cell ${address} is not a finite number.`,
                );
            }
            return String(cell.v);
        }
        case 'd': {
            if (!(cell.v instanceof Date) || !Number.isFinite(cell.v.getTime())) {
                throw new RangeError(
                    `Spreadsheet sheet "${sheetName}" cell ${address} is not a valid date.`,
                );
            }
            return formatIsoDate(cell.v);
        }
        case 's':
        case 'str': {
            if (typeof cell.v !== 'string') {
                throw new RangeError(
                    `Spreadsheet sheet "${sheetName}" cell ${address} is not text.`,
                );
            }
            return cell.v;
        }
        case 'b': {
            if (typeof cell.v !== 'boolean') {
                throw new RangeError(
                    `Spreadsheet sheet "${sheetName}" cell ${address} is not a boolean.`,
                );
            }
            return cell.v ? 'TRUE' : 'FALSE';
        }
        default:
            throw new RangeError(
                `Spreadsheet sheet "${sheetName}" cell ${address} has unsupported type "${String(cell.t)}".`,
            );
    }
}
function formatIsoDate(date: Date): string {
    // SheetJS 0.20.3 returns a date cell as its wall-clock date/time
    // at UTC (a local-midnight 5 Jan reads back as 5 Jan 00:00 UTC in
    // every zone), so the cell's calendar date is the UTC calendar
    // date — local getters would read the previous day in
    // west-of-UTC zones and the next day in east-of-UTC zones for
    // early/late times. Snap to the nearest whole second first: serial
    // arithmetic can leave a sub-second residue around midnight, and a
    // date cell carries a calendar date, not a sub-second instant.
    const snapped = new Date(Math.round(date.getTime() / 1000) * 1000);
    const year = String(snapped.getUTCFullYear()).padStart(4, '0');
    const month = String(snapped.getUTCMonth() + 1).padStart(2, '0');
    const day = String(snapped.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Spreadsheet-formula-safe text cell, mirroring the canonical CSV
 * exporter: every text cell is double-quoted, and a value starting
 * with `=`, `+`, `-` or `@` (after optional leading whitespace) — or
 * with a single quote — is prefixed with a single quote. A plain
 * decimal number is rendered bare instead, exactly as the canonical
 * exporter renders numeric columns: the statement parser reads
 * amounts as plain decimals and must never see the formula marker.
 */
function spreadsheetCsvTextCell(value: string): string {
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return value;
    }
    const escaped = value.replace(/"/g, '""');
    const needsMarker = /^[ \t]*[=+\-@']/.test(value);
    return `"${needsMarker ? "'" : ''}${escaped}"`;
}
