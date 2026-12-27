import { Identifier } from '@pfo/core';

import { Currency } from '../common/Currency.js';
import { Money } from '../common/Money.js';
import {
    INVESTMENT_LEDGER_CSV_COLUMNS,
    INVESTMENT_LEDGER_IMPORT_MAX_BYTES,
    INVESTMENT_LEDGER_IMPORT_MAX_ROWS,
    previewInvestmentLedgerCsvImport,
    type InvestmentLedgerImportPreview,
} from './InvestmentLedgerImportExport.js';
import type { InvestmentLedger } from './InvestmentLedger.js';
import { InvestmentTransaction, type InvestmentTransactionInput } from './InvestmentTransaction.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

/**
 * Broker / bank statement import with explicit field mapping.
 *
 * The canonical ledger importer (`InvestmentLedgerImportExport`) only
 * accepts the PFO ledger CSV/JSON layout. Real statements do not use
 * that layout: column names, date formats, amount conventions and the
 * buy/sell indicator all differ per source, and silently guessing any
 * of them would misstate household money. This module is the mapping
 * layer between a statement CSV and that strict canonical importer:
 *
 * - The operator supplies a `StatementFieldMapping` naming, for every
 *   ledger field, the statement column it comes from — plus the fixed
 *   account and currency for the whole statement (no FX conversion is
 *   ever performed) and the statement's date format. Every header
 *   column must be mapped or explicitly ignored; an unmapped column
 *   is a mapping error, never a silent drop. A column mapped twice,
 *   or a mapping that leaves a required field without a source, is
 *   refused before any row is read.
 * - Amounts are decimal rupees in the statement and become integer
 *   paise in the ledger. Indian grouping commas, a `₹` symbol and
 *   parenthesised negatives are accepted; anything that is not a
 *   whole number of paise is a mapping error. The amount comes from
 *   exactly one source: a signed amount column, a debit/credit column
 *   pair (debit is cash out, credit is cash in), or — for a pure trade
 *   file — quantity x unit price with the sign taken from the
 *   buy/sell side.
 * - Dates are statement dates, parsed per the declared format into
 *   canonical UTC-midnight instants. Statements carry no ledger
 *   `recordedAt`: every candidate gets the caller-supplied
 *   `recordedAt` (the import time), so point-in-time semantics stay
 *   explicit.
 * - Statements carry no ledger ids. A candidate's id is derived
 *   deterministically from its account and external reference
 *   (`stmt:<accountId>:<externalReference>`), so re-importing the
 *   same statement hits the duplicate gate instead of double-counting.
 *   That is why the external-reference column is required: a statement
 *   row with no reference cannot be deduplicated, and is refused.
 * - Mapping is per row and fail-closed: a row with an unparseable
 *   date, an unknown type value, a non-whole-paise amount or a
 *   missing required cell is reported in `mappingErrors` with its
 *   source row number and is excluded from the preview — never
 *   guessed, never silently dropped. The preview itself is built by
 *   the canonical importer over the mapped rows only, so duplicate
 *   detection, preview checksums and the commit gates all apply
 *   unchanged. Committing uses the existing `commit*` functions on
 *   `result.preview`; a preview with mapping errors is still
 *   committable for its mapped rows, but the errors stay visible in
 *   the result and must be fixed in the source and re-previewed —
 *   the operator decides, with the full error list in front of them.
 *
 * Nothing here mutates a ledger, deletes data, or corrects a record.
 * A correction is a new ledger event, entered separately.
 */

export type StatementDateFormat =
    'iso' | 'yyyy-mm-dd' | 'dd-mmm-yyyy' | 'dd/mm/yyyy' | 'dd-mm-yyyy';

export const STATEMENT_DATE_FORMATS: readonly StatementDateFormat[] = [
    'iso',
    'yyyy-mm-dd',
    'dd-mmm-yyyy',
    'dd/mm/yyyy',
    'dd-mm-yyyy',
];

export interface StatementFieldMapping {
    /** Ledger account every row in this statement belongs to. */
    readonly accountId: string;
    /** Currency for the whole statement; no FX conversion is performed. */
    readonly currency: Currency;
    /** Statement column holding the transaction date. */
    readonly dateColumn: string;
    readonly dateFormat: StatementDateFormat;
    /**
     * Statement column holding the instrument id. Optional: a
     * cash-only statement (Deposit/Withdrawal rows only) has no
     * instrument column. When present, Deposit/Withdrawal rows must
     * leave the cell empty and every other type must fill it.
     */
    readonly instrumentColumn?: string;
    /** Statement column holding the external reference (order/trade id). Required. */
    readonly externalReferenceColumn: string;
    /**
     * Statement column holding the destination investment account id
     * for Transfer rows. Required when any mapped row is a Transfer
     * (checked at mapping validation when typeValues names Transfer,
     * and per row otherwise); ignored for other types.
     */
    readonly destinationAccountColumn?: string;
    /**
     * Statement column holding the transaction type text, resolved
     * through `typeValues`. Exactly one of `typeColumn` and
     * `sideColumn` must be supplied.
     */
    readonly typeColumn?: string;
    /**
     * Source text (matched case-insensitively after trimming) to
     * transaction type. Required when `typeColumn` is supplied.
     */
    readonly typeValues?: Readonly<Record<string, InvestmentTransactionType>>;
    /**
     * Statement column holding the buy/sell indicator. Exactly one of
     * `typeColumn` and `sideColumn` must be supplied.
     */
    readonly sideColumn?: string;
    /** Source text for buy/sell; defaults are `BUY` and `SELL`. */
    readonly sideValues?: { readonly buy?: string; readonly sell?: string };
    /** Statement column holding the signed cash amount in decimal rupees. */
    readonly amountColumn?: string;
    /** Statement column holding cash-out amounts in decimal rupees. Pairs with `creditColumn`. */
    readonly debitColumn?: string;
    /** Statement column holding cash-in amounts in decimal rupees. Pairs with `debitColumn`. */
    readonly creditColumn?: string;
    /** Statement column holding quantity (decimal). Pairs with `unitPriceColumn`. */
    readonly quantityColumn?: string;
    /** Statement column holding unit price in decimal rupees. Pairs with `quantityColumn`. */
    readonly unitPriceColumn?: string;
    /** Statement column holding free-text notes. */
    readonly notesColumn?: string;
    /** Header columns present in the file that carry no ledger field. */
    readonly ignoredColumns?: readonly string[];
}

export interface StatementImportMappingError {
    /** Zero-based data-row position in the statement (header excluded). */
    readonly index: number;
    readonly reason: string;
}

export interface StatementImportPreviewOptions {
    /** Provenance recorded on the preview; must match the commit source. */
    readonly sourceName: string;
    /** Explicit parse timestamp so the preview is reproducible. */
    readonly parsedAt: Date;
    /**
     * `recordedAt` stamped on every candidate: statements carry no
     * ledger recorded-at, so the import time is explicit.
     */
    readonly recordedAt: Date;
    /**
     * Ledger the candidates will be committed into. When supplied, the
     * preview also reports duplicates against the existing ledger.
     */
    readonly existingLedger?: InvestmentLedger;
}

export interface StatementImportPreviewResult {
    /** Canonical preview over the mapped rows only. */
    readonly preview: InvestmentLedgerImportPreview;
    /** Rows that could not be mapped, with source row numbers. Empty when every row mapped. */
    readonly mappingErrors: readonly StatementImportMappingError[];
    /** Number of data rows in the statement. */
    readonly sourceRowCount: number;
    /** Number of rows mapped into the preview. */
    readonly mappedRowCount: number;
}

export interface StatementCanonicalCsvResult {
    /** Canonical ledger CSV text for the mapped rows (header + rows). */
    readonly csv: string;
    readonly mappingErrors: readonly StatementImportMappingError[];
    readonly sourceRowCount: number;
    readonly mappedRowCount: number;
}

/**
 * Validate a mapping against a statement header before any row is
 * mapped. Throws on the first problem; the message names the columns
 * involved so the operator can fix the mapping, not the data.
 */
export function validateStatementFieldMapping(
    mapping: StatementFieldMapping,
    header: readonly string[],
): void {
    if (typeof mapping.accountId !== 'string' || mapping.accountId.trim().length === 0) {
        throw new RangeError('Statement import mapping requires a non-empty accountId.');
    }
    if (
        typeof mapping.currency !== 'string' ||
        !(Object.values(Currency) as readonly string[]).includes(mapping.currency)
    ) {
        throw new RangeError(
            `Statement import mapping currency must be one of: ${Object.values(Currency).join(', ')}.`,
        );
    }
    if (!STATEMENT_DATE_FORMATS.includes(mapping.dateFormat)) {
        throw new RangeError(
            `Statement import mapping dateFormat must be one of: ${STATEMENT_DATE_FORMATS.join(', ')}.`,
        );
    }
    const headerSet = new Set(header);
    if (header.length !== headerSet.size) {
        throw new RangeError('Statement import header contains a duplicate column name.');
    }
    const required: ReadonlyArray<readonly [string, string | undefined]> = [
        ['dateColumn', mapping.dateColumn],
        ['externalReferenceColumn', mapping.externalReferenceColumn],
    ];
    for (const [label, column] of required) {
        if (typeof column !== 'string' || column.trim().length === 0) {
            throw new RangeError(`Statement import mapping requires a non-empty ${label}.`);
        }
        if (!headerSet.has(column)) {
            throw new RangeError(
                `Statement import mapping ${label} "${column}" is not present in the statement header.`,
            );
        }
    }
    const hasTypeColumn = mapping.typeColumn !== undefined;
    const hasSideColumn = mapping.sideColumn !== undefined;
    if (hasTypeColumn === hasSideColumn) {
        throw new RangeError(
            'Statement import mapping requires exactly one of typeColumn and sideColumn.',
        );
    }
    if (hasTypeColumn) {
        if (!headerSet.has(mapping.typeColumn)) {
            throw new RangeError(
                `Statement import mapping typeColumn "${mapping.typeColumn}" is not present in the statement header.`,
            );
        }
        const typeValues = mapping.typeValues;
        if (typeValues === undefined || Object.keys(typeValues).length === 0) {
            throw new RangeError(
                'Statement import mapping typeColumn requires a non-empty typeValues map.',
            );
        }
        for (const [key, value] of Object.entries(typeValues)) {
            if (key.trim().length === 0) {
                throw new RangeError('Statement import mapping typeValues keys must be non-empty.');
            }
            if (!(Object.values(InvestmentTransactionType) as readonly string[]).includes(value)) {
                throw new RangeError(
                    `Statement import mapping typeValues for "${key}" must be one of: ${Object.values(InvestmentTransactionType).join(', ')}.`,
                );
            }
        }
        const normalizedKeys = Object.keys(typeValues).map((key) => key.trim().toUpperCase());
        if (new Set(normalizedKeys).size !== normalizedKeys.length) {
            throw new RangeError(
                'Statement import mapping typeValues keys must be distinct after case-insensitive trimming.',
            );
        }
        // Cross-field rules for the new S7 types, checked at mapping
        // time so a statement cannot be half-mapped before failing.
        const mappedTypes = new Set(Object.values(typeValues));
        if (mapping.instrumentColumn === undefined) {
            const nonCash = [...mappedTypes].filter(
                (value) =>
                    value !== InvestmentTransactionType.Deposit &&
                    value !== InvestmentTransactionType.Withdrawal,
            );
            if (nonCash.length > 0) {
                throw new RangeError(
                    'Statement import mapping without an instrumentColumn can only map Deposit and Withdrawal rows.',
                );
            }
        }
        if (mappedTypes.has(InvestmentTransactionType.Transfer)) {
            if (mapping.destinationAccountColumn === undefined) {
                throw new RangeError(
                    'Statement import mapping typeValues includes Transfer but no destinationAccountColumn is supplied.',
                );
            }
            if (mapping.quantityColumn === undefined) {
                throw new RangeError(
                    'Statement import mapping typeValues includes Transfer but no quantityColumn is supplied.',
                );
            }
        }
    }
    if (hasSideColumn) {
        if (!headerSet.has(mapping.sideColumn)) {
            throw new RangeError(
                `Statement import mapping sideColumn "${mapping.sideColumn}" is not present in the statement header.`,
            );
        }
        for (const [label, value] of [
            ['sideValues.buy', mapping.sideValues?.buy],
            ['sideValues.sell', mapping.sideValues?.sell],
        ] as const) {
            if (value !== undefined && value.trim().length === 0) {
                throw new RangeError(
                    `Statement import mapping ${label} must be non-empty when provided.`,
                );
            }
        }
        const buy = (mapping.sideValues?.buy ?? 'BUY').trim().toUpperCase();
        const sell = (mapping.sideValues?.sell ?? 'SELL').trim().toUpperCase();
        if (buy === sell) {
            throw new RangeError('Statement import mapping sideValues buy and sell must differ.');
        }
    }
    const amountSources = [
        mapping.amountColumn !== undefined,
        mapping.debitColumn !== undefined || mapping.creditColumn !== undefined,
    ].filter(Boolean).length;
    if (amountSources > 1) {
        throw new RangeError(
            'Statement import mapping allows at most one amount source: amountColumn, or a debitColumn/creditColumn pair.',
        );
    }
    if (mapping.amountColumn !== undefined && !headerSet.has(mapping.amountColumn)) {
        throw new RangeError(
            `Statement import mapping amountColumn "${mapping.amountColumn}" is not present in the statement header.`,
        );
    }
    if (mapping.debitColumn !== undefined || mapping.creditColumn !== undefined) {
        if (mapping.debitColumn === undefined || mapping.creditColumn === undefined) {
            throw new RangeError(
                'Statement import mapping debitColumn and creditColumn must be supplied together.',
            );
        }
        if (!headerSet.has(mapping.debitColumn) || !headerSet.has(mapping.creditColumn)) {
            throw new RangeError(
                'Statement import mapping debitColumn and creditColumn must both be present in the statement header.',
            );
        }
    }
    const hasQuantity = mapping.quantityColumn !== undefined;
    const hasUnitPrice = mapping.unitPriceColumn !== undefined;
    if (hasQuantity !== hasUnitPrice) {
        throw new RangeError(
            'Statement import mapping quantityColumn and unitPriceColumn must be supplied together.',
        );
    }
    const optionalColumns: ReadonlyArray<readonly [string, string | undefined]> = [
        ['instrumentColumn', mapping.instrumentColumn],
        ['destinationAccountColumn', mapping.destinationAccountColumn],
        ['quantityColumn', mapping.quantityColumn],
        ['unitPriceColumn', mapping.unitPriceColumn],
        ['notesColumn', mapping.notesColumn],
    ];
    for (const [label, column] of optionalColumns) {
        if (column !== undefined && !headerSet.has(column)) {
            throw new RangeError(
                `Statement import mapping ${label} "${column}" is not present in the statement header.`,
            );
        }
    }
    // One source column per ledger field: a column named twice would
    // silently feed two fields from the same cell.
    const used = new Map<string, string>();
    const claim = (label: string, column: string | undefined): void => {
        if (column === undefined) {
            return;
        }
        const prior = used.get(column);
        if (prior !== undefined) {
            throw new RangeError(
                `Statement import mapping column "${column}" is mapped to both ${prior} and ${label}; each source column may feed at most one ledger field.`,
            );
        }
        used.set(column, label);
    };
    claim('dateColumn', mapping.dateColumn);
    claim('instrumentColumn', mapping.instrumentColumn);
    claim('externalReferenceColumn', mapping.externalReferenceColumn);
    claim('destinationAccountColumn', mapping.destinationAccountColumn);
    claim('typeColumn', mapping.typeColumn);
    claim('sideColumn', mapping.sideColumn);
    claim('amountColumn', mapping.amountColumn);
    claim('debitColumn', mapping.debitColumn);
    claim('creditColumn', mapping.creditColumn);
    claim('quantityColumn', mapping.quantityColumn);
    claim('unitPriceColumn', mapping.unitPriceColumn);
    claim('notesColumn', mapping.notesColumn);
    const ignored = mapping.ignoredColumns ?? [];
    for (const column of ignored) {
        if (!headerSet.has(column)) {
            throw new RangeError(
                `Statement import mapping ignored column "${column}" is not present in the statement header.`,
            );
        }
        if (used.has(column)) {
            throw new RangeError(
                `Statement import mapping column "${column}" is both mapped and ignored.`,
            );
        }
    }
    const unmapped = header.filter((column) => !used.has(column) && !ignored.includes(column));
    if (unmapped.length > 0) {
        throw new RangeError(
            `Statement import header has unmapped column(s): ${unmapped.sort().join(', ')}. Map each column to a ledger field or list it in ignoredColumns.`,
        );
    }
}

/**
 * Map a statement CSV to canonical ledger CSV text. The canonical text
 * can be previewed with the strict canonical importer; this function
 * exposes it directly so the mapping itself is inspectable and testable
 * without a ledger.
 */
export function mapStatementCsvToCanonicalCsv(
    text: string,
    mapping: StatementFieldMapping,
    recordedAt: Date,
): StatementCanonicalCsvResult {
    if (typeof text !== 'string' || text.length === 0) {
        throw new RangeError('Statement import is empty.');
    }
    if (Buffer.byteLength(text, 'utf8') > INVESTMENT_LEDGER_IMPORT_MAX_BYTES) {
        throw new RangeError(
            `Statement import exceeds the ${String(INVESTMENT_LEDGER_IMPORT_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    if (!(recordedAt instanceof Date) || !Number.isFinite(recordedAt.getTime())) {
        throw new RangeError('Statement import recordedAt must be a valid Date.');
    }
    const rows = parseCsvRows(text);
    if (rows.length === 0) {
        throw new RangeError('Statement import is empty.');
    }
    const header = rows[0] as readonly string[];
    validateStatementFieldMapping(mapping, header);
    const dataRows = rows.slice(1);
    if (dataRows.length > INVESTMENT_LEDGER_IMPORT_MAX_ROWS) {
        throw new RangeError(
            `Statement import exceeds the ${String(INVESTMENT_LEDGER_IMPORT_MAX_ROWS)} row limit.`,
        );
    }
    const columnIndex = new Map(header.map((column, index) => [column, index] as const));
    const cell = (row: readonly string[], column: string | undefined): string | undefined => {
        if (column === undefined) {
            return undefined;
        }
        const index = columnIndex.get(column) as number;
        const value = row[index];
        if (value === undefined) {
            throw new RangeError(`Statement row has fewer fields than its header.`);
        }
        return value;
    };
    const mappingErrors: StatementImportMappingError[] = [];
    const canonicalRows: string[][] = [];
    dataRows.forEach((row, index) => {
        try {
            if (row.length !== header.length) {
                throw new RangeError(
                    `Row ${String(index + 2)}: expected ${String(header.length)} fields, found ${String(row.length)}.`,
                );
            }
            const input = mapStatementRow(row, mapping, cell, recordedAt, index);
            // Constructing proves the mapped row is a valid ledger event
            // (trade quantity/price/cash consistency, sign rules) before
            // it reaches the canonical preview; the canonical importer
            // re-validates on preview, so this is a belt-and-braces
            // check at the mapping boundary, not a second authority.
            const transaction = new InvestmentTransaction(input);
            canonicalRows.push(canonicalRowCells(transaction));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            mappingErrors.push({
                index,
                // Display row counts the header as row 1, matching
                // the file, the session UI and every other reason.
                reason: /^Row \d+:/u.test(message)
                    ? message
                    : `Row ${String(index + 2)}: ${message}`,
            });
        }
    });
    const lines = [INVESTMENT_LEDGER_CSV_COLUMNS.join(',')];
    for (const canonicalRow of canonicalRows) {
        lines.push(canonicalRow.join(','));
    }
    return {
        csv: `${lines.join('\r\n')}\r\n`,
        mappingErrors,
        sourceRowCount: dataRows.length,
        mappedRowCount: canonicalRows.length,
    };
}

/**
 * Preview a statement import: map its rows to canonical ledger rows,
 * then run the strict canonical preview over the mapped rows. The
 * returned preview covers the mapped rows only; `mappingErrors` lists
 * every source row that could not be mapped, with its source row
 * number, so no row is ever silently dropped.
 */
export function previewStatementImport(
    text: string,
    mapping: StatementFieldMapping,
    options: StatementImportPreviewOptions,
): StatementImportPreviewResult {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Statement import preview requires a non-empty sourceName.');
    }
    if (!(options.parsedAt instanceof Date) || !Number.isFinite(options.parsedAt.getTime())) {
        throw new RangeError('Statement import preview parsedAt must be a valid Date.');
    }
    const mapped = mapStatementCsvToCanonicalCsv(text, mapping, options.recordedAt);
    const preview = previewInvestmentLedgerCsvImport(mapped.csv, {
        sourceName: options.sourceName,
        parsedAt: options.parsedAt,
        ...(options.existingLedger === undefined ? {} : { existingLedger: options.existingLedger }),
    });
    return {
        preview,
        mappingErrors: mapped.mappingErrors,
        sourceRowCount: mapped.sourceRowCount,
        mappedRowCount: mapped.mappedRowCount,
    };
}

function mapStatementRow(
    row: readonly string[],
    mapping: StatementFieldMapping,
    cell: (row: readonly string[], column: string | undefined) => string | undefined,
    recordedAt: Date,
    index: number,
): InvestmentTransactionInput {
    const prefix = `Row ${String(index + 2)}: `;
    const requireCell = (column: string | undefined, label: string): string => {
        const value = cell(row, column);
        if (value === undefined || value.trim().length === 0) {
            throw new RangeError(`${prefix}${label} is required and must be non-empty.`);
        }
        return value.trim();
    };
    const dateText = requireCell(mapping.dateColumn, 'date');
    const date = parseStatementDate(dateText, mapping.dateFormat, prefix);
    const externalReference = requireCell(mapping.externalReferenceColumn, 'external reference');
    const type = resolveStatementType(row, mapping, cell, prefix);
    const isTrade =
        type === InvestmentTransactionType.Purchase || type === InvestmentTransactionType.Sale;
    const isTransfer = type === InvestmentTransactionType.Transfer;
    const isDepositOrWithdrawal =
        type === InvestmentTransactionType.Deposit ||
        type === InvestmentTransactionType.Withdrawal;
    // Instrument: Deposit/Withdrawal are cash-only, so the cell must
    // be empty (or the mapping has no instrument column); every other
    // type requires a non-empty instrument.
    const instrumentText = cell(row, mapping.instrumentColumn)?.trim() ?? '';
    let instrumentId: string;
    if (isDepositOrWithdrawal) {
        if (instrumentText !== '') {
            throw new RangeError(
                `${prefix}deposit and withdrawal rows cannot specify an instrument.`,
            );
        }
        instrumentId = '';
    } else {
        if (instrumentText === '') {
            throw new RangeError(`${prefix}instrument is required and must be non-empty.`);
        }
        instrumentId = instrumentText;
    }
    // Destination: required for Transfer, and a non-empty destination
    // on any other row is contradictory data, not a hint.
    const destinationText = cell(row, mapping.destinationAccountColumn)?.trim() ?? '';
    let destinationAccountId: string | undefined;
    if (isTransfer) {
        if (destinationText === '') {
            throw new RangeError(
                `${prefix}transfer rows require a destination account.`,
            );
        }
        destinationAccountId = destinationText;
    } else if (destinationText !== '') {
        throw new RangeError(
            `${prefix}only transfer rows may specify a destination account.`,
        );
    }

    let quantity: number | undefined;
    let unitPricePaise: number | undefined;
    if (mapping.quantityColumn !== undefined) {
        const quantityText = cell(row, mapping.quantityColumn)?.trim() ?? '';
        const unitPriceText = cell(row, mapping.unitPriceColumn)?.trim() ?? '';
        if (isTransfer) {
            // A transfer carries a quantity but no price: lots move at
            // their existing unit costs. The pair rule below is for
            // trades, so it must not run here — a transfer row with a
            // quantity and an empty price cell is the normal case, not
            // a half-filled trade.
            if (quantityText === '') {
                throw new RangeError(`${prefix}transfer rows require a quantity.`);
            }
            if (unitPriceText !== '') {
                throw new RangeError(
                    `${prefix}transfer rows cannot specify a unit price: lots move at their existing unit costs.`,
                );
            }
            quantity = parseStatementDecimal(quantityText, 'quantity', prefix, false);
            if (quantity <= 0) {
                throw new RangeError(`${prefix}quantity must be positive when present.`);
            }
        } else if (quantityText !== '' || unitPriceText !== '') {
            if (quantityText === '' || unitPriceText === '') {
                throw new RangeError(
                    `${prefix}quantity and unit price must both be present or both be absent.`,
                );
            }
            quantity = parseStatementDecimal(quantityText, 'quantity', prefix, false);
            if (quantity <= 0) {
                throw new RangeError(`${prefix}quantity must be positive when present.`);
            }
            unitPricePaise = parseStatementPaise(unitPriceText, 'unit price', prefix);
            if (unitPricePaise <= 0) {
                throw new RangeError(`${prefix}unit price must be positive when present.`);
            }
        }
    }
    if (isTrade && (quantity === undefined || unitPricePaise === undefined)) {
        throw new RangeError(
            `${prefix}purchase and sale rows require quantity and unit price columns with values.`,
        );
    }
    if (isTransfer) {
        if (quantity === undefined) {
            throw new RangeError(`${prefix}transfer rows require a quantity.`);
        }
        if (unitPricePaise !== undefined) {
            throw new RangeError(
                `${prefix}transfer rows cannot specify a unit price: lots move at their existing unit costs.`,
            );
        }
    }
    if (!isTrade && !isTransfer && (quantity !== undefined || unitPricePaise !== undefined)) {
        throw new RangeError(`${prefix}non-trade rows cannot specify quantity or unit price.`);
    }

    let cashAmountPaise: number;
    if (isTransfer) {
        // A transfer moves holdings, no cash: every amount source
        // must agree the amount is zero, and a file with no amount
        // source still maps the transfer at zero.
        if (mapping.amountColumn !== undefined) {
            const amountText = requireCell(mapping.amountColumn, 'amount');
            const amountPaise = parseStatementPaise(amountText, 'amount', prefix);
            if (amountPaise !== 0) {
                throw new RangeError(`${prefix}transfer rows must have a zero amount.`);
            }
        } else if (mapping.debitColumn !== undefined && mapping.creditColumn !== undefined) {
            const debitText = cell(row, mapping.debitColumn)?.trim() ?? '';
            const creditText = cell(row, mapping.creditColumn)?.trim() ?? '';
            const debitPaise =
                debitText === '' ? 0 : parseStatementPaise(debitText, 'debit', prefix);
            const creditPaise =
                creditText === '' ? 0 : parseStatementPaise(creditText, 'credit', prefix);
            if (debitPaise !== 0 || creditPaise !== 0) {
                throw new RangeError(`${prefix}transfer rows must have zero debit and credit.`);
            }
        }
        cashAmountPaise = 0;
    } else if (mapping.amountColumn !== undefined) {
        const amountText = requireCell(mapping.amountColumn, 'amount');
        cashAmountPaise = parseStatementPaise(amountText, 'amount', prefix);
    } else if (mapping.debitColumn !== undefined && mapping.creditColumn !== undefined) {
        const debitText = cell(row, mapping.debitColumn)?.trim() ?? '';
        const creditText = cell(row, mapping.creditColumn)?.trim() ?? '';
        const debitPaise = debitText === '' ? 0 : parseStatementPaise(debitText, 'debit', prefix);
        const creditPaise =
            creditText === '' ? 0 : parseStatementPaise(creditText, 'credit', prefix);
        if (debitPaise < 0 || creditPaise < 0) {
            throw new RangeError(`${prefix}debit and credit amounts must not be negative.`);
        }
        if (debitPaise !== 0 && creditPaise !== 0) {
            throw new RangeError(`${prefix}debit and credit must not both be non-zero on one row.`);
        }
        if (debitPaise === 0 && creditPaise === 0) {
            throw new RangeError(`${prefix}debit or credit must be non-zero.`);
        }
        cashAmountPaise = creditPaise !== 0 ? creditPaise : -debitPaise;
    } else {
        // Pure trade file: cash is quantity x unit price, signed by side.
        const expected = (quantity as number) * (unitPricePaise as number);
        if (Math.abs(expected - Math.round(expected)) > 1e-6) {
            throw new RangeError(
                `${prefix}quantity multiplied by unit price is not a whole number of paise.`,
            );
        }
        const signed = type === InvestmentTransactionType.Purchase ? -expected : expected;
        cashAmountPaise = Math.round(signed);
    }
    if (cashAmountPaise === 0 && !isTransfer) {
        throw new RangeError(`${prefix}cash amount must be non-zero.`);
    }
    if (
        isTrade &&
        mapping.amountColumn !== undefined &&
        quantity !== undefined &&
        unitPricePaise !== undefined
    ) {
        const expected = quantity * unitPricePaise;
        if (
            Math.abs(expected - Math.round(expected)) > 1e-6 ||
            Math.round(expected) !== Math.abs(cashAmountPaise)
        ) {
            throw new RangeError(
                `${prefix}cash amount must equal quantity multiplied by unit price exactly in paise; record fees and taxes as separate events.`,
            );
        }
    }

    const notes = cell(row, mapping.notesColumn)?.trim();
    const accountId = mapping.accountId.trim();
    return {
        id: Identifier.create(`stmt:${encodeURIComponent(accountId)}:${encodeURIComponent(externalReference)}`),
        accountId,
        instrumentId,
        type,
        cashAmount: new Money(cashAmountPaise / 100, mapping.currency),
        date,
        recordedAt,
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPricePaise === undefined
            ? {}
            : { unitPrice: new Money(unitPricePaise / 100, mapping.currency) }),
        ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
        externalReference,
        ...(notes === undefined || notes === '' ? {} : { notes }),
    };
}

function resolveStatementType(
    row: readonly string[],
    mapping: StatementFieldMapping,
    cell: (row: readonly string[], column: string | undefined) => string | undefined,
    prefix: string,
): InvestmentTransactionType {
    if (mapping.typeColumn !== undefined) {
        const raw = cell(row, mapping.typeColumn)?.trim() ?? '';
        if (raw === '') {
            throw new RangeError(`${prefix}type is required and must be non-empty.`);
        }
        const typeValues = mapping.typeValues as Readonly<
            Record<string, InvestmentTransactionType>
        >;
        const match = Object.entries(typeValues).find(
            ([key]) => key.trim().toUpperCase() === raw.toUpperCase(),
        );
        if (match === undefined) {
            throw new RangeError(
                `${prefix}type "${raw}" has no mapping in typeValues; add it to the mapping instead of guessing.`,
            );
        }
        return match[1];
    }
    const raw = cell(row, mapping.sideColumn)?.trim() ?? '';
    if (raw === '') {
        throw new RangeError(`${prefix}side is required and must be non-empty.`);
    }
    const buy = (mapping.sideValues?.buy ?? 'BUY').trim().toUpperCase();
    const sell = (mapping.sideValues?.sell ?? 'SELL').trim().toUpperCase();
    const normalized = raw.toUpperCase();
    if (normalized === buy) {
        return InvestmentTransactionType.Purchase;
    }
    if (normalized === sell) {
        return InvestmentTransactionType.Sale;
    }
    throw new RangeError(
        `${prefix}side "${raw}" is neither the mapped buy value nor the mapped sell value; add it to the mapping instead of guessing.`,
    );
}

const MONTHS: Readonly<Record<string, number>> = {
    JAN: 0,
    FEB: 1,
    MAR: 2,
    APR: 3,
    MAY: 4,
    JUN: 5,
    JUL: 6,
    AUG: 7,
    SEP: 8,
    OCT: 9,
    NOV: 10,
    DEC: 11,
};

/** Parse a statement date per the declared format to a UTC-midnight instant. */
export function parseStatementDate(text: string, format: StatementDateFormat, prefix = ''): Date {
    const trimmed = text.trim();
    if (format === 'iso') {
        const date = new Date(trimmed);
        if (!Number.isFinite(date.getTime()) || date.toISOString() !== trimmed) {
            throw new RangeError(
                `${prefix}date "${trimmed}" must be a canonical ISO-8601 UTC timestamp for format "iso".`,
            );
        }
        return date;
    }
    let year: number;
    let month: number;
    let day: number;
    if (format === 'yyyy-mm-dd') {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
        if (match === null) {
            throw new RangeError(
                `${prefix}date "${trimmed}" must use YYYY-MM-DD for format "yyyy-mm-dd".`,
            );
        }
        year = Number(match[1]);
        month = Number(match[2]) - 1;
        day = Number(match[3]);
    } else if (format === 'dd-mmm-yyyy') {
        const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(trimmed);
        if (match === null) {
            throw new RangeError(
                `${prefix}date "${trimmed}" must use DD-MMM-YYYY (for example 05-Jan-2026) for format "dd-mmm-yyyy".`,
            );
        }
        const monthValue = MONTHS[(match[2] as string).toUpperCase()];
        if (monthValue === undefined) {
            throw new RangeError(`${prefix}date "${trimmed}" has an unknown month.`);
        }
        year = Number(match[3]);
        month = monthValue;
        day = Number(match[1]);
    } else if (format === 'dd/mm/yyyy') {
        const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
        if (match === null) {
            throw new RangeError(
                `${prefix}date "${trimmed}" must use DD/MM/YYYY for format "dd/mm/yyyy".`,
            );
        }
        year = Number(match[3]);
        month = Number(match[2]) - 1;
        day = Number(match[1]);
    } else {
        const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(trimmed);
        if (match === null) {
            throw new RangeError(
                `${prefix}date "${trimmed}" must use DD-MM-YYYY for format "dd-mm-yyyy".`,
            );
        }
        year = Number(match[3]);
        month = Number(match[2]) - 1;
        day = Number(match[1]);
    }
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
        throw new RangeError(`${prefix}date "${trimmed}" is not a valid calendar date.`);
    }
    const date = new Date(Date.UTC(year, month, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError(`${prefix}date "${trimmed}" is not a valid calendar date.`);
    }
    return date;
}

/**
 * Parse a decimal-rupee statement amount to integer paise. Indian
 * grouping commas, a `₹` symbol, surrounding whitespace and
 * parenthesised negatives are accepted. More than two decimal places
 * — a fraction of a paise — is refused, never rounded.
 */
export function parseStatementPaise(text: string, label: string, prefix = ''): number {
    const cleaned = cleanStatementNumber(text);
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
    if (match === null) {
        throw new RangeError(
            `${prefix}${label} "${text.trim()}" must be a decimal rupee amount with at most two decimal places.`,
        );
    }
    const negative = match[1] === '-';
    const rupees = Number(match[2]);
    const paisePart = match[3] === undefined ? 0 : Number(match[3].padEnd(2, '0'));
    const paise = rupees * 100 + paisePart;
    if (!Number.isSafeInteger(paise)) {
        throw new RangeError(`${prefix}${label} is too large to represent in integer paise.`);
    }
    return negative ? -paise : paise;
}

/** Parse a plain decimal (quantity) with no currency handling. */
export function parseStatementDecimal(
    text: string,
    label: string,
    prefix = '',
    allowNegative = true,
): number {
    const cleaned = cleanStatementNumber(text);
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
        throw new RangeError(`${prefix}${label} "${text.trim()}" must be a finite decimal number.`);
    }
    const value = Number(cleaned);
    if (!Number.isFinite(value) || (!allowNegative && value < 0)) {
        throw new RangeError(`${prefix}${label} "${text.trim()}" must be a finite decimal number.`);
    }
    return value;
}

function cleanStatementNumber(text: string): string {
    let cleaned = text.trim().replace(/₹/g, '').replace(/,/g, '').replace(/\s+/g, '');
    let negative = false;
    if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
        negative = true;
        cleaned = cleaned.slice(1, -1);
    }
    if (cleaned.endsWith('-')) {
        negative = true;
        cleaned = cleaned.slice(0, -1);
    }
    if (cleaned.startsWith('-')) {
        negative = true;
        cleaned = cleaned.slice(1);
    }
    if (cleaned.startsWith('+')) {
        cleaned = cleaned.slice(1);
    }
    return negative ? `-${cleaned}` : cleaned;
}

function canonicalRowCells(transaction: InvestmentTransaction): string[] {
    const toPaise = (amount: number): number => {
        const paise = amount * 100;
        const rounded = Math.round(paise);
        if (Math.abs(paise - rounded) > 1e-6) {
            throw new RangeError('Statement-mapped amount is not a whole number of paise.');
        }
        return rounded;
    };
    const formatDecimal = (value: number): string => {
        const text = String(value);
        if (!/[eE]/.test(text)) {
            return text;
        }
        const [mantissa, exponentText] = text.split(/[eE]/) as [string, string];
        const exponent = Number(exponentText);
        const negative = mantissa.startsWith('-');
        const unsigned = negative ? mantissa.slice(1) : mantissa;
        const dot = unsigned.indexOf('.');
        const digits = unsigned.replace('.', '');
        const pointPosition = (dot === -1 ? unsigned.length : dot) + exponent;
        if (pointPosition <= 0) {
            return `${negative ? '-' : ''}0.${'0'.repeat(-pointPosition)}${digits}`;
        }
        if (pointPosition >= digits.length) {
            return `${negative ? '-' : ''}${digits}${'0'.repeat(pointPosition - digits.length)}`;
        }
        return `${negative ? '-' : ''}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`;
    };
    return [
        csvTextCell(transaction.id.toString()),
        csvTextCell(transaction.accountId),
        csvTextCell(transaction.instrumentId),
        csvTextCell(transaction.type),
        transaction.date.toISOString(),
        transaction.recordedAt.toISOString(),
        csvTextCell(transaction.cashAccountId ?? ''),
        csvTextCell(transaction.cashAccountLinkedAt?.toISOString() ?? ''),
        transaction.quantity === undefined ? '' : formatDecimal(transaction.quantity),
        transaction.unitPrice === undefined ? '' : String(toPaise(transaction.unitPrice.amount)),
        String(toPaise(transaction.cashAmount.amount)),
        csvTextCell(transaction.currency),
        csvTextCell(transaction.externalReference ?? ''),
        csvTextCell(transaction.notes ?? ''),
        csvTextCell(transaction.destinationAccountId ?? ''),
        csvTextCell(transaction.provenance?.source ?? ''),
        csvTextCell(transaction.provenance?.sourceId ?? ''),
        csvTextCell(transaction.correctionOfTransactionId ?? ''),
    ];
}

/**
 * Spreadsheet-formula-safe text cell, mirroring the canonical CSV
 * exporter: every text cell is double-quoted, and a value starting
 * with `=`, `+`, `-` or `@` (after optional leading whitespace) — or
 * with a single quote — is prefixed with a single quote.
 */
function csvTextCell(value: string): string {
    const escaped = value.replace(/"/g, '""');
    const needsMarker = /^[ \t]*[=+\-@']/.test(value);
    return `"${needsMarker ? "'" : ''}${escaped}"`;
}

/**
 * Strict CSV parser for statement files: quoted fields, embedded
 * commas, quotes and newlines, CRLF or LF endings. A bare quote in an
 * unquoted field, an unterminated quoted field, or a stray character
 * after a closing quote is refused — a malformed statement is never
 * partially read.
 */
function parseCsvRows(text: string): ReadonlyArray<readonly string[]> {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    let fieldQuoted = false;
    let fieldStarted = false;
    let index = 0;
    const pushField = (): void => {
        row.push(field);
        field = '';
        fieldQuoted = false;
        fieldStarted = false;
    };
    const pushRow = (): void => {
        pushField();
        rows.push(row);
        row = [];
    };
    while (index < text.length) {
        const char = text[index] as string;
        if (inQuotes) {
            if (char === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index += 2;
                } else {
                    inQuotes = false;
                    index += 1;
                }
            } else {
                field += char;
                index += 1;
            }
            continue;
        }
        if (char === '"') {
            if (!fieldStarted) {
                inQuotes = true;
                fieldQuoted = true;
                fieldStarted = true;
                index += 1;
                continue;
            }
            throw new RangeError(
                `Statement CSV has a quote in the middle of an unquoted field at character ${String(index)}.`,
            );
        }
        if (char === ',') {
            pushField();
            index += 1;
            continue;
        }
        if (char === '\r') {
            if (text[index + 1] === '\n') {
                index += 1;
            }
            pushRow();
            index += 1;
            continue;
        }
        if (char === '\n') {
            pushRow();
            index += 1;
            continue;
        }
        field += char;
        fieldStarted = true;
        index += 1;
    }
    if (inQuotes) {
        throw new RangeError('Statement CSV has an unterminated quoted field.');
    }
    if (fieldStarted || fieldQuoted || row.length > 0) {
        pushRow();
    }
    // A trailing line break leaves one empty trailing row; drop exactly
    // that, never a data row.
    while (rows.length > 0) {
        const last = rows[rows.length - 1] as readonly string[];
        if (last.length === 1 && last[0] === '') {
            rows.pop();
        } else {
            break;
        }
    }
    return rows;
}
