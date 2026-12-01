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
 * - Only the selected sheet is read. Hidden sheets are not skipped
 *   silently — selecting one by name reads it like any other sheet,
 *   and the operator names the sheet they mean.
 *
 * Limits mirror the CSV importer: 10 MiB workbook, 100,000 data rows,
 * 256 columns, 32 sheets. Anything larger is refused, never truncated.
 */

export const LEDGER_SPREADSHEET_MAX_BYTES = INVESTMENT_LEDGER_IMPORT_MAX_BYTES;

export const LEDGER_SPREADSHEET_MAX_ROWS = 100_000;

export const LEDGER_SPREADSHEET_MAX_COLUMNS = 256;

export const LEDGER_SPREADSHEET_MAX_SHEETS = 32;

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
    const grid: string[][] = [];
    for (let r = range.s.r; r <= range.e.r; r += 1) {
        const row: string[] = [];
        for (let c = range.s.c; c <= range.e.c; c += 1) {
            row.push(readSpreadsheetCell(worksheet, sheetName, r, c));
        }
        grid.push(row);
    }
    const header = grid[0] as readonly string[];
    return {
        sheetName,
        sheetNames,
        header,
        rows: grid.slice(1),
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
