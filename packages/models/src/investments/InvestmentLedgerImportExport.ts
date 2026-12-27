import { Identifier } from '@pfo/core';

import { Currency } from '../common/Currency.js';
import { Money } from '../common/Money.js';
import {
    detectDuplicateInvestmentTransactions,
    type DuplicateInvestmentTransactionGroup,
    importInvestmentTransactions,
    InvestmentLedger,
    type InvestmentTransactionImportOptions,
    type InvestmentTransactionImportResult,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from './InvestmentLedger.js';
import {
    InvestmentTransaction,
    validateInvestmentTransactionProvenance,
    type InvestmentTransactionInput,
    type InvestmentTransactionProvenance,
    type InvestmentTransactionProvenanceSource,
} from './InvestmentTransaction.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

/**
 * Strict JSON/CSV import and round-trip export for the immutable
 * investment ledger.
 *
 * Design rules, all fail-closed:
 * - Amounts are integer paise (`cashAmountPaise`, `unitPricePaise`).
 *   A trade's cash amount must equal quantity x unit price exactly in
 *   paise; the 1-paise tolerance inside `InvestmentTransaction` is never
 *   relied on here.
 * - Dates are canonical ISO-8601 UTC strings (`Date.toISOString()`
 *   round-trips exactly). A date-only string or a non-UTC offset is
 *   rejected: the ledger's point-in-time semantics need an unambiguous
 *   instant.
 * - Unknown fields are rejected in both formats. A row that gains a
 *   column the importer does not understand is an error, not a silent
 *   drop.
 * - Import is two steps: `preview*` parses and validates without
 *   touching any ledger, and `commitInvestmentLedgerImportPreview`
 *   applies a clean preview through `importInvestmentTransactions`
 *   (the #468 duplicate gate). Committing a preview that still has
 *   validation errors is refused. Every preview carries a
 *   `previewChecksum` over its candidates, errors and duplicate
 *   groups; both commit paths recompute it and refuse a preview whose
 *   content changed after it was created, so a preview cannot be
 *   silently edited between preview and commit.
 * - Export is the inverse of import: JSON exported by
 *   `exportInvestmentLedgerToJson` and CSV exported by
 *   `exportInvestmentLedgerToCsv` both re-import identically (same
 *   transactions, same ids, same provenance fields). CSV text cells
 *   are spreadsheet-formula safe: a value starting with `=`, `+`,
 *   `-` or `@` (after optional leading whitespace) is prefixed with
 *   a single quote, and so is a value starting with a single quote
 *   (the quote itself is the escape, so a literal leading quote is
 *   never lost); every text cell is double-quoted. Quantities are
 *   written in plain decimal notation, never exponent notation, so
 *   even a tiny fractional quantity re-imports. `verifyInvestmentLedgerRoundTrip`
 *   checks both formats end to end and fails closed on any drift.
 * - Nothing here mutates a ledger, deletes data, or corrects a
 *   record. A correction is a new ledger event, entered separately.
 */

export const INVESTMENT_LEDGER_EXPORT_FORMAT = 'PFO-INVESTMENT-LEDGER';
/**
 * Canonical ledger format version. v2 (Mission 9, S7 + sequence
 * 6/7) appends the `destinationAccountId` column for Transfer
 * transactions and the `provenanceSource` / `provenanceSourceId`
 * columns recording how each transaction entered the ledger. v3
 * (owner ruling 1C, 2026-12-19) appends `correctionOfTransactionId`
 * linking an append-only amount correction to its basis transaction.
 * Imports still accept v1/v2 (records without the newer fields, and
 * the 14/17-column CSV headers) so older ledgers remain importable;
 * exports are always v3.
 */
export const INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION = 3;
export const INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION_V2 = 2;
export const INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION_V1 = 1;
export const INVESTMENT_LEDGER_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const INVESTMENT_LEDGER_IMPORT_MAX_ROWS = 100_000;

export const INVESTMENT_LEDGER_CSV_COLUMNS = [
    'id',
    'accountId',
    'instrumentId',
    'type',
    'date',
    'recordedAt',
    'cashAccountId',
    'cashAccountLinkedAt',
    'quantity',
    'unitPricePaise',
    'cashAmountPaise',
    'currency',
    'externalReference',
    'notes',
    'destinationAccountId',
    'provenanceSource',
    'provenanceSourceId',
    'correctionOfTransactionId',
] as const;

/** The v2 header (17 columns, no correction link), still accepted on import. */
export const INVESTMENT_LEDGER_CSV_COLUMNS_V2 = INVESTMENT_LEDGER_CSV_COLUMNS.slice(0, 17);

/** The v1 header (14 columns, no destinationAccountId), still accepted on import. */
export const INVESTMENT_LEDGER_CSV_COLUMNS_V1 = INVESTMENT_LEDGER_CSV_COLUMNS.slice(0, 14) as unknown as readonly [
    'id',
    'accountId',
    'instrumentId',
    'type',
    'date',
    'recordedAt',
    'cashAccountId',
    'cashAccountLinkedAt',
    'quantity',
    'unitPricePaise',
    'cashAmountPaise',
    'currency',
    'externalReference',
    'notes',
];

export interface InvestmentLedgerTransactionRecord {
    readonly id: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly type: InvestmentTransactionType;
    readonly date: string;
    readonly recordedAt: string;
    readonly cashAccountId?: string;
    readonly cashAccountLinkedAt?: string;
    readonly quantity?: number;
    readonly unitPricePaise?: number;
    readonly cashAmountPaise: number;
    readonly currency: Currency;
    readonly externalReference?: string;
    readonly notes?: string;
    /** Destination investment account for a Transfer; absent for every other type. */
    readonly destinationAccountId?: string;
    /** How the transaction entered the ledger; absent on legacy records. */
    readonly provenanceSource?: InvestmentTransactionProvenanceSource;
    /** Originating record id for provenance; see InvestmentTransactionProvenance. */
    readonly provenanceSourceId?: string;
    /** Basis transaction corrected by this event; absent on ordinary events. */
    readonly correctionOfTransactionId?: string;
}

export interface InvestmentLedgerExportData {
    readonly format: typeof INVESTMENT_LEDGER_EXPORT_FORMAT;
    readonly formatVersion: typeof INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION;
    readonly sourceName: string;
    readonly exportedAt: string;
    readonly transactionCount: number;
    readonly transactions: readonly InvestmentLedgerTransactionRecord[];
}

export interface InvestmentLedgerExportOptions {
    /** Provenance: what produced this export, e.g. a file name or workflow. */
    readonly sourceName: string;
    /** Explicit export timestamp so the result is reproducible. */
    readonly exportedAt: Date;
}

export interface InvestmentLedgerImportRowError {
    /** Zero-based row position in the submitted transactions/rows. */
    readonly index: number;
    readonly reason: string;
}

/**
 * The one row-numbering scheme every import surface shares (Wave F):
 * reason text, the dashboard "Source row" column and the file itself
 * all name the same row. CSV and statement files count the header as
 * row 1, so the first data row is row 2 — the spreadsheet row the
 * operator sees. JSON has no header, so the first transaction is
 * row 1. Zero-based indexes stay internal (session rows, preview
 * errors, approved-row selection); only display converts.
 */
export function investmentLedgerImportDisplayRowNumber(
    format: 'json' | 'csv' | 'statement-csv' | 'statement-xlsx',
    sourceRowIndex: number,
): number {
    return format === 'json' ? sourceRowIndex + 1 : sourceRowIndex + 2;
}

export interface InvestmentLedgerImportDuplicateGroup {
    readonly scope: 'within-batch' | 'against-existing';
    readonly classification: DuplicateInvestmentTransactionGroup['classification'];
    readonly reason: string;
    readonly fingerprint: string;
    /**
     * Ids of the transactions in the group. A `duplicate-id` group lists
     * the shared id once per event involved, so the same id can appear
     * more than once; `transactionCount` always counts events.
     */
    readonly transactionIds: readonly string[];
    readonly transactionCount: number;
}

export interface InvestmentLedgerImportPreview {
    readonly format: 'json' | 'csv';
    readonly sourceName: string;
    readonly parsedAt: string;
    readonly candidateCount: number;
    readonly validCount: number;
    readonly errorCount: number;
    /** Valid candidates only, in submitted order, ready for commit. */
    readonly candidates: readonly InvestmentTransactionInput[];
    readonly errors: readonly InvestmentLedgerImportRowError[];
    readonly duplicateGroups: readonly InvestmentLedgerImportDuplicateGroup[];
    readonly duplicateGroupCount: number;
    /**
     * Candidates that sit in at least one duplicate group. Existing
     * ledger transactions named by against-existing groups are not
     * candidates and are never counted here.
     */
    readonly duplicateCandidateCount: number;
    /**
     * FNV-1a checksum binding this preview to the exact candidates,
     * errors and duplicate groups it was built from. Both commit
     * paths recompute it and refuse a preview whose content changed
     * after creation. It detects accidental edits; it is not a
     * cryptographic signature — a caller in the same process can
     * always build a fresh preview instead.
     */
    readonly previewChecksum: string;
}

export interface InvestmentLedgerImportPreviewOptions {
    /** Provenance recorded on the preview; must match the commit source. */
    readonly sourceName: string;
    /** Explicit parse timestamp so the preview is reproducible. */
    readonly parsedAt: Date;
    /**
     * Ledger the candidates will be committed into. When supplied, the
     * preview also reports duplicates against the existing ledger;
     * without it only within-batch duplicates are reported.
     */
    readonly existingLedger?: InvestmentLedger;
}

export function exportInvestmentLedgerToJson(
    ledger: InvestmentLedger,
    options: InvestmentLedgerExportOptions,
): InvestmentLedgerExportData {
    const sourceName = requireNonEmptyString(options.sourceName, 'Export sourceName');
    const exportedAt = requireCanonicalTimestamp(options.exportedAt, 'Export exportedAt');
    const data: InvestmentLedgerExportData = {
        format: INVESTMENT_LEDGER_EXPORT_FORMAT,
        formatVersion: INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION,
        sourceName,
        exportedAt,
        transactionCount: ledger.transactions.length,
        transactions: ledger.transactions.map((transaction) => transactionToRecord(transaction)),
    };
    validateInvestmentLedgerExportData(data);
    return data;
}

export function serializeInvestmentLedgerJson(data: InvestmentLedgerExportData): string {
    validateInvestmentLedgerExportData(data);
    return `${JSON.stringify(data, null, 2)}\n`;
}

export function exportInvestmentLedgerToCsv(
    ledger: InvestmentLedger,
    options: InvestmentLedgerExportOptions,
): string {
    // Reuse the JSON export's validation so the CSV can only be built
    // from a ledger whose records are all strict-importable.
    const data = exportInvestmentLedgerToJson(ledger, options);
    const lines: string[] = [INVESTMENT_LEDGER_CSV_COLUMNS.join(',')];
    for (const record of data.transactions) {
        const cells: string[] = [
            csvTextCell(record.id),
            csvTextCell(record.accountId),
            csvTextCell(record.instrumentId),
            csvTextCell(record.type),
            record.date,
            record.recordedAt,
            csvTextCell(record.cashAccountId ?? ''),
            csvTextCell(record.cashAccountLinkedAt ?? ''),
            record.quantity === undefined ? '' : formatDecimal(record.quantity),
            record.unitPricePaise === undefined ? '' : String(record.unitPricePaise),
            String(record.cashAmountPaise),
            csvTextCell(record.currency),
            csvTextCell(record.externalReference ?? ''),
            csvTextCell(record.notes ?? ''),
            csvTextCell(record.destinationAccountId ?? ''),
            csvTextCell(record.provenanceSource ?? ''),
            csvTextCell(record.provenanceSourceId ?? ''),
            csvTextCell(record.correctionOfTransactionId ?? ''),
        ];
        lines.push(cells.join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
}

export function previewInvestmentLedgerImport(
    text: string,
    format: 'json' | 'csv',
    options: InvestmentLedgerImportPreviewOptions,
): InvestmentLedgerImportPreview {
    if (format === 'json') {
        return previewInvestmentLedgerJsonImport(text, options);
    }
    return previewInvestmentLedgerCsvImport(text, options);
}

export function previewInvestmentLedgerJsonImport(
    text: string,
    options: InvestmentLedgerImportPreviewOptions,
): InvestmentLedgerImportPreview {
    const { sourceName, parsedAt } = previewPrologue(text, options);
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Ledger JSON import is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Ledger JSON import must be an object.');
    }
    const unknownTopLevel = Object.keys(parsed).filter(
        (key) =>
            ![
                'format',
                'formatVersion',
                'sourceName',
                'exportedAt',
                'transactionCount',
                'transactions',
            ].includes(key),
    );
    if (unknownTopLevel.length > 0) {
        throw new RangeError(
            `Ledger JSON import has unknown top-level field(s): ${unknownTopLevel.sort().join(', ')}.`,
        );
    }
    if (parsed['format'] !== INVESTMENT_LEDGER_EXPORT_FORMAT) {
        throw new RangeError(
            `Ledger JSON import format must be "${INVESTMENT_LEDGER_EXPORT_FORMAT}".`,
        );
    }
    if (
        parsed['formatVersion'] !== INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION &&
        parsed['formatVersion'] !== INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION_V2 &&
        parsed['formatVersion'] !== INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION_V1
    ) {
        throw new RangeError('Ledger JSON import formatVersion must be 1, 2 or 3.');
    }
    const exportedSource = parsed['sourceName'];
    if (typeof exportedSource !== 'string' || exportedSource.trim().length === 0) {
        throw new RangeError('Ledger JSON import requires a non-empty sourceName.');
    }
    const exportedAt = parsed['exportedAt'];
    if (typeof exportedAt !== 'string') {
        throw new RangeError(
            'Ledger JSON import exportedAt must be a canonical ISO-8601 UTC timestamp.',
        );
    }
    requireCanonicalTimestampString(exportedAt, 'Ledger JSON import exportedAt');
    const transactions = parsed['transactions'];
    if (!Array.isArray(transactions)) {
        throw new RangeError('Ledger JSON import transactions must be an array.');
    }
    if (transactions.length > INVESTMENT_LEDGER_IMPORT_MAX_ROWS) {
        throw new RangeError(
            `Ledger JSON import exceeds the ${INVESTMENT_LEDGER_IMPORT_MAX_ROWS.toLocaleString('en-IN')} row limit.`,
        );
    }
    const transactionCount = parsed['transactionCount'];
    if (transactionCount !== transactions.length) {
        throw new RangeError(
            'Ledger JSON import transactionCount must equal the number of transactions.',
        );
    }
    const rows: readonly unknown[] = transactions;
    return buildPreview('json', sourceName, parsedAt, rows, options.existingLedger, parseJsonRow);
}

export function previewInvestmentLedgerCsvImport(
    text: string,
    options: InvestmentLedgerImportPreviewOptions,
): InvestmentLedgerImportPreview {
    const { sourceName, parsedAt } = previewPrologue(text, options);
    const rows = parseCsvRows(text);
    if (rows.length === 0) {
        throw new RangeError('Ledger CSV import is empty.');
    }
    const header = rows[0] as readonly string[];
    const headerVersion = ([INVESTMENT_LEDGER_CSV_COLUMNS, INVESTMENT_LEDGER_CSV_COLUMNS_V2, INVESTMENT_LEDGER_CSV_COLUMNS_V1] as const)
        .findIndex((columns) => header.length === columns.length
            && columns.every((column, index) => header[index] === column));
    if (headerVersion < 0) {
        throw new RangeError(
            `Ledger CSV import header must be exactly: ${INVESTMENT_LEDGER_CSV_COLUMNS.join(',')} (v1/v2 headers without the newer columns are also accepted).`,
        );
    }
    const csvVersion = 3 - headerVersion;
    const dataRows = rows.slice(1);
    if (dataRows.length > INVESTMENT_LEDGER_IMPORT_MAX_ROWS) {
        throw new RangeError(
            `Ledger CSV import exceeds the ${INVESTMENT_LEDGER_IMPORT_MAX_ROWS.toLocaleString('en-IN')} row limit.`,
        );
    }
    return buildPreview(
        'csv',
        sourceName,
        parsedAt,
        dataRows,
        options.existingLedger,
        (row, index) => parseCsvRow(row, index, csvVersion),
    );
}

/**
 * Commits a clean preview into a ledger. The preview is the gate: any
 * validation error refuses the commit outright — fix the source, preview
 * again, then commit. Duplicate handling is delegated to
 * `importInvestmentTransactions`: hard duplicates are rejected, suspected
 * identical-field candidates are rejected unless the caller supplies the
 * reviewed `allowSuspectedDuplicates` override. Amount-correction rows
 * are order-independent (a correction may precede its basis in the
 * file) and failure-isolated: a correction whose basis is absent, was
 * rejected, or does not match is a per-row rejection in the result —
 * resumable by re-committing that row once the basis has landed —
 * never a batch-fatal throw and never an unlinked landing, and its
 * reconciliation-proposal provenance is preserved verbatim. The input
 * ledger is never mutated; the returned result carries the new ledger.
 */
export function commitInvestmentLedgerImportPreview(
    existingLedger: InvestmentLedger,
    preview: InvestmentLedgerImportPreview,
    options: InvestmentTransactionImportOptions,
): InvestmentTransactionImportResult {
    verifyPreviewChecksum(preview);
    if (preview.errorCount > 0) {
        throw new RangeError(
            `Ledger import preview has ${String(preview.errorCount)} validation error(s); fix the source and preview again before committing.`,
        );
    }
    if (options.sourceName.trim() !== preview.sourceName) {
        throw new RangeError('Ledger import commit sourceName must match the preview sourceName.');
    }
    return importInvestmentTransactions(existingLedger, preview.candidates, options);
}

export interface InvestmentLedgerRoundTripVerificationOptions {
    /** Provenance recorded on the exports and the previews. */
    readonly sourceName: string;
    /** Explicit export timestamp so the exports are reproducible. */
    readonly exportedAt: Date;
    /** Explicit parse timestamp for both previews. */
    readonly parsedAt: Date;
    /** Explicit import timestamp for both commits. */
    readonly importedAt: Date;
}

export interface InvestmentLedgerRoundTripVerification {
    readonly sourceName: string;
    readonly transactionCount: number;
    readonly jsonVerified: boolean;
    readonly csvVerified: boolean;
}

/**
 * End-to-end round-trip fidelity check for one ledger: export to JSON,
 * preview, commit into an empty ledger and re-export, then repeat for
 * CSV. The re-exported transaction records must be identical to the
 * original export's records (same ids, amounts in integer paise,
 * canonical timestamps, provenance fields). Any drift — a lost quote,
 * a mangled quantity, a dropped field — fails closed with the format
 * that drifted. The input ledger is never mutated.
 */
export function verifyInvestmentLedgerRoundTrip(
    ledger: InvestmentLedger,
    options: InvestmentLedgerRoundTripVerificationOptions,
): InvestmentLedgerRoundTripVerification {
    const sourceName = requireNonEmptyString(options.sourceName, 'Round-trip sourceName');
    const exportedAt = options.exportedAt;
    const parsedAt = options.parsedAt;
    const importedAt = options.importedAt;
    if (!(exportedAt instanceof Date) || !Number.isFinite(exportedAt.getTime())) {
        throw new RangeError('Round-trip exportedAt must be a valid Date.');
    }
    if (!(parsedAt instanceof Date) || !Number.isFinite(parsedAt.getTime())) {
        throw new RangeError('Round-trip parsedAt must be a valid Date.');
    }
    if (!(importedAt instanceof Date) || !Number.isFinite(importedAt.getTime())) {
        throw new RangeError('Round-trip importedAt must be a valid Date.');
    }
    const exportOptions = { sourceName, exportedAt };
    const originalJson = exportInvestmentLedgerToJson(ledger, exportOptions);
    verifyPreviewRoundTrip(
        'json',
        originalJson.transactions,
        previewInvestmentLedgerJsonImport(serializeInvestmentLedgerJson(originalJson), {
            sourceName,
            parsedAt,
        }),
        options,
    );
    verifyPreviewRoundTrip(
        'csv',
        originalJson.transactions,
        previewInvestmentLedgerCsvImport(exportInvestmentLedgerToCsv(ledger, exportOptions), {
            sourceName,
            parsedAt,
        }),
        options,
    );
    return {
        sourceName,
        transactionCount: ledger.transactions.length,
        jsonVerified: true,
        csvVerified: true,
    };
}

function verifyPreviewRoundTrip(
    format: 'json' | 'csv',
    originalTransactions: readonly InvestmentLedgerTransactionRecord[],
    preview: InvestmentLedgerImportPreview,
    options: InvestmentLedgerRoundTripVerificationOptions,
): void {
    const reimported = commitPreview(preview, options);
    const reexported = exportInvestmentLedgerToJson(reimported, {
        sourceName: options.sourceName,
        exportedAt: options.exportedAt,
    });
    assertSameTransactionRecords(format, originalTransactions, reexported.transactions);
}

function commitPreview(
    preview: InvestmentLedgerImportPreview,
    options: InvestmentLedgerRoundTripVerificationOptions,
): InvestmentLedger {
    if (preview.errorCount > 0) {
        throw new RangeError(
            `Ledger ${preview.format} round-trip preview has ${String(preview.errorCount)} validation error(s): ${preview.errors[0]?.reason ?? 'unknown error'}.`,
        );
    }
    return commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview, {
        sourceName: options.sourceName,
        importedAt: options.importedAt,
    }).ledger;
}

function assertSameTransactionRecords(
    format: string,
    expected: readonly InvestmentLedgerTransactionRecord[],
    actual: readonly InvestmentLedgerTransactionRecord[],
): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new RangeError(
            `Ledger ${format} round-trip does not reproduce the exported transaction records exactly.`,
        );
    }
}

export function validateInvestmentLedgerExportData(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger export data must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'format',
                'formatVersion',
                'sourceName',
                'exportedAt',
                'transactionCount',
                'transactions',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Ledger export data has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['format'] !== INVESTMENT_LEDGER_EXPORT_FORMAT) {
        throw new RangeError(
            `Ledger export data format must be "${INVESTMENT_LEDGER_EXPORT_FORMAT}".`,
        );
    }
    if (value['formatVersion'] !== INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION) {
        throw new RangeError('Ledger export data formatVersion must be 3.');
    }
    const sourceName = value['sourceName'];
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger export data requires a non-empty sourceName.');
    }
    const exportedAt = value['exportedAt'];
    if (typeof exportedAt !== 'string') {
        throw new RangeError(
            'Ledger export data exportedAt must be a canonical ISO-8601 UTC timestamp.',
        );
    }
    requireCanonicalTimestampString(exportedAt, 'Ledger export data exportedAt');
    const transactions = value['transactions'];
    if (!Array.isArray(transactions)) {
        throw new RangeError('Ledger export data transactions must be an array.');
    }
    if (value['transactionCount'] !== transactions.length) {
        throw new RangeError(
            'Ledger export data transactionCount must equal the number of transactions.',
        );
    }
    const seenIds = new Set<string>();
    const seenReferences = new Set<string>();
    for (const [index, raw] of transactions.entries()) {
        const input = parseJsonRow(raw, index);
        const transaction = new InvestmentTransaction(input);
        const id = transaction.id.toString();
        if (seenIds.has(id)) {
            throw new RangeError(`Ledger export data contains duplicate transaction id "${id}".`);
        }
        seenIds.add(id);
        if (transaction.externalReference !== undefined) {
            // JSON-array key, not a separator join: account "A" with
            // reference "B\nC" must not collide with account "A\nB" and
            // reference "C" (the F1 composite-key collision class).
            const key = externalReferenceKey(transaction.accountId, transaction.externalReference);
            if (seenReferences.has(key)) {
                throw new RangeError(
                    `Ledger export data contains duplicate external reference "${transaction.externalReference}" for account "${transaction.accountId}".`,
                );
            }
            seenReferences.add(key);
        }
        // The record must be exactly what this transaction serializes to:
        // a hand-edited amount or date that still constructs is still a
        // different record from the ledger event it claims to be.
        const record = transactionToRecord(transaction);
        assertSameRecord(raw, record, index);
    }
    // Correction links must resolve inside the exported ledger.
    new InvestmentLedger(transactions.map((raw, index) => new InvestmentTransaction(parseJsonRow(raw, index))));
}

function transactionToRecord(
    transaction: InvestmentTransaction,
): InvestmentLedgerTransactionRecord {
    const record: InvestmentLedgerTransactionRecord = {
        id: transaction.id.toString(),
        accountId: transaction.accountId,
        instrumentId: transaction.instrumentId,
        type: transaction.type,
        date: transaction.date.toISOString(),
        recordedAt: transaction.recordedAt.toISOString(),
        ...(transaction.cashAccountId === undefined
            ? {}
            : { cashAccountId: transaction.cashAccountId }),
        ...(transaction.cashAccountLinkedAt === undefined
            ? {}
            : { cashAccountLinkedAt: transaction.cashAccountLinkedAt.toISOString() }),
        ...(transaction.quantity === undefined ? {} : { quantity: transaction.quantity }),
        ...(transaction.unitPrice === undefined
            ? {}
            : { unitPricePaise: toPaise(transaction.unitPrice.amount, 'unit price') }),
        cashAmountPaise: toPaise(transaction.cashAmount.amount, 'cash amount'),
        currency: transaction.currency,
        ...(transaction.externalReference === undefined
            ? {}
            : { externalReference: transaction.externalReference }),
        ...(transaction.notes === undefined ? {} : { notes: transaction.notes }),
        ...(transaction.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: transaction.destinationAccountId }),
        ...(transaction.provenance === undefined
            ? {}
            : {
                  provenanceSource: transaction.provenance.source,
                  ...(transaction.provenance.sourceId === undefined
                      ? {}
                      : { provenanceSourceId: transaction.provenance.sourceId }),
              }),
        ...(transaction.correctionOfTransactionId === undefined
            ? {}
            : { correctionOfTransactionId: transaction.correctionOfTransactionId }),
    };
    return record;
}

function toPaise(amount: number, label: string): number {
    const paise = amount * 100;
    const rounded = Math.round(paise);
    if (Math.abs(paise - rounded) > 1e-6) {
        throw new RangeError(
            `Ledger ${label} ${String(amount)} is not a whole number of paise; ledger import/export requires integer paise.`,
        );
    }
    if (!Number.isSafeInteger(rounded)) {
        throw new RangeError(`Ledger ${label} is too large to represent in integer paise.`);
    }
    return rounded;
}

function buildPreview(
    format: 'json' | 'csv',
    sourceName: string,
    parsedAt: string,
    rows: readonly unknown[],
    existingLedger: InvestmentLedger | undefined,
    parseRow: (row: unknown, index: number) => InvestmentTransactionInput,
): InvestmentLedgerImportPreview {
    const candidates: InvestmentTransactionInput[] = [];
    const errors: InvestmentLedgerImportRowError[] = [];
    const validTransactions: InvestmentTransaction[] = [];
    const identities: PreviewIdentity[] = [];
    rows.forEach((row, index) => {
        try {
            const input = parseRow(row, index);
            const transaction = new InvestmentTransaction(input);
            candidates.push(input);
            validTransactions.push(transaction);
            identities.push([index, transactionToRecord(transaction), null]);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // Every row error names its display row (header counts as
            // row 1 in CSV), including constructor validation errors
            // that carry no row prefix of their own.
            const reason = /^Row \d+:/u.test(message)
                ? message
                : `Row ${String(investmentLedgerImportDisplayRowNumber(format, index))}: ${message}`;
            errors.push({
                index,
                reason,
            });
            identities.push([index, null, reason]);
        }
    });

    const duplicateGroups = collectPreviewDuplicates(validTransactions, existingLedger);
    // Count candidate events, not distinct ids. Against-existing groups
    // also name the existing ledger transaction, which is not a
    // candidate: counting distinct group ids used to report 2 for one
    // suspected candidate (the existing twin plus the candidate). Two
    // batch rows sharing one id are two implicated candidates, so
    // membership is tested per candidate event against the grouped ids.
    const groupedIds = new Set(duplicateGroups.flatMap((group) => group.transactionIds));
    const duplicateCandidateCount = validTransactions.filter((transaction) =>
        groupedIds.has(transaction.id.toString()),
    ).length;

    return {
        format,
        sourceName,
        parsedAt,
        candidateCount: rows.length,
        validCount: candidates.length,
        errorCount: errors.length,
        candidates,
        errors,
        duplicateGroups,
        duplicateGroupCount: duplicateGroups.length,
        duplicateCandidateCount,
        previewChecksum: computePreviewChecksum(
            format,
            sourceName,
            parsedAt,
            rows.length,
            identities,
            duplicateGroups,
        ),
    };
}

function collectPreviewDuplicates(
    validTransactions: readonly InvestmentTransaction[],
    existingLedger: InvestmentLedger | undefined,
): InvestmentLedgerImportDuplicateGroup[] {
    const groups: InvestmentLedgerImportDuplicateGroup[] = [];

    for (const group of detectDuplicateInvestmentTransactions(validTransactions)) {
        groups.push({
            scope: 'within-batch',
            classification: group.classification,
            reason: group.reason,
            fingerprint: group.fingerprint,
            transactionIds: [...group.transactionIds],
            transactionCount: group.transactionCount,
        });
    }

    // Against-existing duplicates are computed by object identity, not by
    // re-running the batch detector on a combined list: a candidate and an
    // existing transaction can share one ledger id, and id strings alone
    // cannot tell which side of the boundary a member sits on.
    if (existingLedger !== undefined && existingLedger.transactions.length > 0) {
        const existingById = new Map<string, InvestmentTransaction>();
        const existingByReference = new Map<string, InvestmentTransaction>();
        const existingByFingerprint = new Map<string, InvestmentTransaction>();
        const existingByNormalizedFingerprint = new Map<string, InvestmentTransaction>();
        for (const transaction of existingLedger.transactions) {
            existingById.set(transaction.id.toString(), transaction);
            if (transaction.externalReference !== undefined) {
                existingByReference.set(
                    externalReferenceKey(transaction.accountId, transaction.externalReference),
                    transaction,
                );
            }
            existingByFingerprint.set(investmentTransactionFingerprint(transaction), transaction);
            existingByNormalizedFingerprint.set(
                investmentTransactionNormalizedFingerprint(transaction),
                transaction,
            );
        }
        const assigned = new Set<InvestmentTransaction>();
        const pushGroup = (
            classification: DuplicateInvestmentTransactionGroup['classification'],
            reason: string,
            fingerprint: string,
            members: readonly InvestmentTransaction[],
        ): void => {
            const ids = members.map((member) => member.id.toString()).sort();
            groups.push({
                scope: 'against-existing',
                classification,
                reason,
                fingerprint,
                transactionIds: ids,
                transactionCount: members.length,
            });
            for (const member of members) {
                assigned.add(member);
            }
        };
        const byIdCandidates = new Map<string, InvestmentTransaction[]>();
        const byReferenceCandidates = new Map<string, InvestmentTransaction[]>();
        const byFingerprintCandidates = new Map<string, InvestmentTransaction[]>();
        const byNormalizedFingerprintCandidates = new Map<string, InvestmentTransaction[]>();
        for (const candidate of validTransactions) {
            if (existingById.has(candidate.id.toString())) {
                const list = byIdCandidates.get(candidate.id.toString()) ?? [];
                list.push(candidate);
                byIdCandidates.set(candidate.id.toString(), list);
            } else if (
                candidate.externalReference !== undefined &&
                existingByReference.has(
                    externalReferenceKey(candidate.accountId, candidate.externalReference),
                )
            ) {
                const key = externalReferenceKey(candidate.accountId, candidate.externalReference);
                const list = byReferenceCandidates.get(key) ?? [];
                list.push(candidate);
                byReferenceCandidates.set(key, list);
            } else {
                const fingerprint = investmentTransactionFingerprint(candidate);
                if (existingByFingerprint.has(fingerprint)) {
                    const list = byFingerprintCandidates.get(fingerprint) ?? [];
                    list.push(candidate);
                    byFingerprintCandidates.set(fingerprint, list);
                } else {
                    // Near-duplicate: same business fields, reference
                    // differing only by case or whitespace. Only reached
                    // when the exact fingerprint does not match, so an
                    // identical-fields twin is never also reported near.
                    const normalizedFingerprint =
                        investmentTransactionNormalizedFingerprint(candidate);
                    if (existingByNormalizedFingerprint.has(normalizedFingerprint)) {
                        const list =
                            byNormalizedFingerprintCandidates.get(normalizedFingerprint) ?? [];
                        list.push(candidate);
                        byNormalizedFingerprintCandidates.set(normalizedFingerprint, list);
                    }
                }
            }
        }
        for (const [id, candidates] of [...byIdCandidates.entries()].sort((a, b) =>
            a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
        )) {
            const existing = existingById.get(id) as InvestmentTransaction;
            pushGroup('duplicate-id', `Ledger id "${id}" already exists in the ledger.`, id, [
                existing,
                ...candidates,
            ]);
        }
        for (const [key, candidates] of [...byReferenceCandidates.entries()].sort((a, b) =>
            a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
        )) {
            const existing = existingByReference.get(key) as InvestmentTransaction;
            const { accountId, reference } = parseExternalReferenceKey(key);
            pushGroup(
                'duplicate-external-reference',
                `External reference "${reference}" already exists in the ledger for account "${accountId}".`,
                key,
                [existing, ...candidates],
            );
        }
        for (const [fingerprint, candidates] of [...byFingerprintCandidates.entries()].sort(
            (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
        )) {
            const existing = existingByFingerprint.get(fingerprint) as InvestmentTransaction;
            const unassigned = candidates.filter((candidate) => !assigned.has(candidate));
            if (unassigned.length === 0) {
                continue;
            }
            pushGroup(
                'suspected-identical-fields',
                'Candidate shares identical account, instrument, type, date, amount, quantity, unit price, destination account and external reference with a transaction already in the ledger but has a different id.',
                fingerprint,
                [existing, ...unassigned],
            );
        }
        for (const [fingerprint, candidates] of [
            ...byNormalizedFingerprintCandidates.entries(),
        ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
            const existing = existingByNormalizedFingerprint.get(
                fingerprint,
            ) as InvestmentTransaction;
            const unassigned = candidates.filter((candidate) => !assigned.has(candidate));
            if (unassigned.length === 0) {
                continue;
            }
            pushGroup(
                'suspected-near-duplicate',
                'Candidate shares identical account, instrument, type, date, amount, quantity, unit price and destination account with a transaction already in the ledger, but its external reference differs only by case or surrounding whitespace.',
                fingerprint,
                [existing, ...unassigned],
            );
        }
    }

    return groups.sort((left, right) =>
        left.scope === right.scope
            ? left.fingerprint < right.fingerprint
                ? -1
                : left.fingerprint > right.fingerprint
                  ? 1
                  : 0
            : left.scope === 'within-batch'
              ? -1
              : 1,
    );
}

function parseJsonRow(row: unknown, index: number): InvestmentTransactionInput {
    if (!isRecord(row)) {
        throw new RangeError(`Row ${String(index + 1)}: transaction must be an object.`);
    }
    const allowed = [
        'id',
        'accountId',
        'instrumentId',
        'type',
        'date',
        'recordedAt',
        'cashAccountId',
        'cashAccountLinkedAt',
        'quantity',
        'unitPricePaise',
        'cashAmountPaise',
        'currency',
        'externalReference',
        'notes',
        'destinationAccountId',
        'provenanceSource',
        'provenanceSourceId',
        'correctionOfTransactionId',
    ];
    const unknownKeys = Object.keys(row).filter((key) => !allowed.includes(key));
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Row ${String(index + 1)}: unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    return recordFieldsToInput(
        {
            id: row['id'],
            accountId: row['accountId'],
            instrumentId: row['instrumentId'],
            type: row['type'],
            date: row['date'],
            recordedAt: row['recordedAt'],
            cashAccountId: row['cashAccountId'],
            cashAccountLinkedAt: row['cashAccountLinkedAt'],
            quantity: row['quantity'],
            unitPricePaise: row['unitPricePaise'],
            cashAmountPaise: row['cashAmountPaise'],
            currency: row['currency'],
            externalReference: row['externalReference'],
            notes: row['notes'],
            destinationAccountId: row['destinationAccountId'],
            provenanceSource: row['provenanceSource'],
            provenanceSourceId: row['provenanceSourceId'],
            correctionOfTransactionId: row['correctionOfTransactionId'],
        },
        index + 1,
    );
}

function isStringArray(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((cell) => typeof cell === 'string');
}

function parseCsvRow(row: unknown, index: number, csvVersion: number): InvestmentTransactionInput {
    if (!isStringArray(row)) {
        throw new RangeError(`Row ${String(index + 2)}: CSV row must be an array of text fields.`);
    }
    const expectedColumns = csvVersion === 3
        ? INVESTMENT_LEDGER_CSV_COLUMNS.length
        : csvVersion === 2
          ? INVESTMENT_LEDGER_CSV_COLUMNS_V2.length
          : INVESTMENT_LEDGER_CSV_COLUMNS_V1.length;
    if (row.length !== expectedColumns) {
        throw new RangeError(
            `Row ${String(index + 2)}: expected ${String(expectedColumns)} fields, found ${String(row.length)}.`,
        );
    }
    // The length check above guarantees every column exists; `field`
    // narrows the indexed access so the rest of the parser works with
    // plain strings. Text columns were written formula-safe: a leading
    // single quote in front of a formula-like value is the spreadsheet
    // text marker, not part of the value. Strip exactly one such marker
    // so a CSV export re-imports identically.
    const field = (column: number): string => {
        const value = row[column];
        if (value === undefined) {
            throw new RangeError(`Row ${String(index + 2)}: missing CSV field ${String(column)}.`);
        }
        return column === 8 || column === 9 || column === 10
            ? value
            : unescapeSpreadsheetText(value);
    };
    const id = field(0);
    const accountId = field(1);
    const instrumentId = field(2);
    const type = field(3);
    const date = field(4);
    const recordedAt = field(5);
    const cashAccountId = field(6);
    const cashAccountLinkedAt = field(7);
    const quantity = field(8);
    const unitPricePaise = field(9);
    const cashAmountPaise = field(10);
    const currency = field(11);
    const externalReference = field(12);
    const notes = field(13);
    const destinationAccountId = csvVersion >= 2 ? field(14) : '';
    const provenanceSource = csvVersion >= 2 ? field(15) : '';
    const provenanceSourceId = csvVersion >= 2 ? field(16) : '';
    const correctionOfTransactionId = csvVersion >= 3 ? field(17) : '';
    const optionalText = (value: string): string | undefined => (value === '' ? undefined : value);
    const parseIntegerPaise = (value: string, label: string): number | undefined => {
        if (value === '') {
            return undefined;
        }
        if (!/^-?\d+$/.test(value)) {
            throw new RangeError(
                `Row ${String(index + 2)}: ${label} must be an integer number of paise.`,
            );
        }
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed)) {
            throw new RangeError(
                `Row ${String(index + 2)}: ${label} is too large to represent in integer paise.`,
            );
        }
        return parsed;
    };
    let parsedQuantity: number | undefined;
    if (quantity !== '') {
        if (!/^-?\d+(\.\d+)?$/.test(quantity)) {
            throw new RangeError(`Row ${String(index + 2)}: quantity must be a finite number.`);
        }
        parsedQuantity = Number(quantity);
        if (!Number.isFinite(parsedQuantity)) {
            throw new RangeError(`Row ${String(index + 2)}: quantity must be a finite number.`);
        }
    }
    return recordFieldsToInput(
        {
            id,
            accountId,
            instrumentId,
            type,
            date,
            recordedAt,
            cashAccountId: optionalText(cashAccountId),
            cashAccountLinkedAt: optionalText(cashAccountLinkedAt),
            quantity: parsedQuantity,
            unitPricePaise: parseIntegerPaise(unitPricePaise, 'unitPricePaise'),
            cashAmountPaise: parseIntegerPaise(cashAmountPaise, 'cashAmountPaise'),
            currency,
            externalReference: optionalText(externalReference),
            notes: optionalText(notes),
            destinationAccountId: optionalText(destinationAccountId),
            provenanceSource: optionalText(provenanceSource),
            provenanceSourceId: optionalText(provenanceSourceId),
            correctionOfTransactionId: optionalText(correctionOfTransactionId),
        },
        index + 2,
    );
}

interface RawRecordFields {
    readonly id: unknown;
    readonly accountId: unknown;
    readonly instrumentId: unknown;
    readonly type: unknown;
    readonly date: unknown;
    readonly recordedAt: unknown;
    readonly cashAccountId: unknown;
    readonly cashAccountLinkedAt: unknown;
    readonly quantity: unknown;
    readonly unitPricePaise: unknown;
    readonly cashAmountPaise: unknown;
    readonly currency: unknown;
    readonly externalReference: unknown;
    readonly notes: unknown;
    readonly destinationAccountId: unknown;
    readonly provenanceSource: unknown;
    readonly provenanceSourceId: unknown;
    readonly correctionOfTransactionId: unknown;
}

function isInvestmentTransactionType(value: unknown): value is InvestmentTransactionType {
    return (
        typeof value === 'string' &&
        (Object.values(InvestmentTransactionType) as readonly string[]).includes(value)
    );
}

function isCurrency(value: unknown): value is Currency {
    return (
        typeof value === 'string' && (Object.values(Currency) as readonly string[]).includes(value)
    );
}

function recordFieldsToInput(fields: RawRecordFields, displayRowNumber: number): InvestmentTransactionInput {
    const prefix = `Row ${String(displayRowNumber)}: `;
    const id = requireNonEmptyString(fields.id, `${prefix}id`);
    const accountId = requireNonEmptyString(fields.accountId, `${prefix}accountId`);
    const type = fields.type;
    if (!isInvestmentTransactionType(type)) {
        throw new RangeError(
            `${prefix}type must be one of: ${Object.values(InvestmentTransactionType).join(', ')}.`,
        );
    }
    const transactionType = type;
    const isDepositOrWithdrawal =
        transactionType === InvestmentTransactionType.Deposit ||
        transactionType === InvestmentTransactionType.Withdrawal;
    const isTransfer = transactionType === InvestmentTransactionType.Transfer;
    // Deposit/Withdrawal are cash-only: the instrument cell is empty
    // (or absent in JSON) and normalizes to ''. Every other type
    // requires a non-empty instrument id.
    const instrumentId = isDepositOrWithdrawal
        ? fields.instrumentId === undefined || fields.instrumentId === ''
            ? ''
            : requireNonEmptyString(fields.instrumentId, `${prefix}instrumentId`)
        : requireNonEmptyString(fields.instrumentId, `${prefix}instrumentId`);
    const date = requireCanonicalDate(fields.date, `${prefix}date`);
    const recordedAt = requireCanonicalDate(fields.recordedAt, `${prefix}recordedAt`);
    const cashAccountId =
        fields.cashAccountId === undefined
            ? undefined
            : requireNonEmptyString(fields.cashAccountId, `${prefix}cashAccountId`);
    const cashAccountLinkedAt =
        fields.cashAccountLinkedAt === undefined
            ? undefined
            : requireCanonicalDate(fields.cashAccountLinkedAt, `${prefix}cashAccountLinkedAt`);
    const quantity = fields.quantity;
    if (quantity !== undefined && (typeof quantity !== 'number' || !Number.isFinite(quantity))) {
        throw new RangeError(`${prefix}quantity must be a finite number when provided.`);
    }
    const unitPricePaise = fields.unitPricePaise;
    if (
        unitPricePaise !== undefined &&
        (typeof unitPricePaise !== 'number' || !Number.isInteger(unitPricePaise))
    ) {
        throw new RangeError(
            `${prefix}unitPricePaise must be an integer number of paise when provided.`,
        );
    }
    const cashAmountPaise = fields.cashAmountPaise;
    if (typeof cashAmountPaise !== 'number' || !Number.isInteger(cashAmountPaise)) {
        throw new RangeError(`${prefix}cashAmountPaise must be an integer number of paise.`);
    }
    if (isTransfer) {
        if (cashAmountPaise !== 0) {
            throw new RangeError(`${prefix}transfer cashAmountPaise must be exactly zero.`);
        }
    } else if (cashAmountPaise === 0) {
        throw new RangeError(`${prefix}cashAmountPaise must be non-zero.`);
    }
    const currency = fields.currency;
    if (!isCurrency(currency)) {
        throw new RangeError(
            `${prefix}currency must be one of: ${Object.values(Currency).join(', ')}.`,
        );
    }
    const externalReference =
        fields.externalReference === undefined
            ? undefined
            : requireNonEmptyString(fields.externalReference, `${prefix}externalReference`);
    const notes =
        fields.notes === undefined
            ? undefined
            : requireNonEmptyString(fields.notes, `${prefix}notes`);
    const destinationAccountId =
        fields.destinationAccountId === undefined
            ? undefined
            : requireNonEmptyString(
                fields.destinationAccountId,
                `${prefix}destinationAccountId`,
            );
    // Provenance is all-or-nothing: a sourceId without a source is
    // contradictory data. The source vocabulary and the
    // sourceId-required rules are enforced by the transaction
    // constructor's provenance validator.
    let provenance: InvestmentTransactionProvenance | undefined;
    if (fields.provenanceSource === undefined) {
        if (fields.provenanceSourceId !== undefined) {
            throw new RangeError(
                `${prefix}provenanceSourceId requires a provenanceSource.`,
            );
        }
    } else {
        const provenanceSource = requireNonEmptyString(
            fields.provenanceSource,
            `${prefix}provenanceSource`,
        );
        const provenanceSourceId =
            fields.provenanceSourceId === undefined
                ? undefined
                : requireNonEmptyString(
                      fields.provenanceSourceId,
                      `${prefix}provenanceSourceId`,
                  );
        try {
            provenance = validateInvestmentTransactionProvenance({
                source: provenanceSource,
                ...(provenanceSourceId === undefined
                    ? {}
                    : { sourceId: provenanceSourceId }),
            });
        } catch (error) {
            throw new RangeError(
                `${prefix}${error instanceof Error ? error.message : 'provenance is invalid.'}`,
                { cause: error },
            );
        }
    }

    const correctionOfTransactionId =
        fields.correctionOfTransactionId === undefined
            ? undefined
            : requireNonEmptyString(
                  fields.correctionOfTransactionId,
                  `${prefix}correctionOfTransactionId`,
              );

    const isTrade =
        transactionType === InvestmentTransactionType.Purchase ||
        transactionType === InvestmentTransactionType.Sale;
    if (isTrade) {
        if (quantity === undefined || quantity <= 0) {
            throw new RangeError(
                `${prefix}purchase and sale transactions require a positive quantity.`,
            );
        }
        if (unitPricePaise === undefined || unitPricePaise <= 0) {
            throw new RangeError(
                `${prefix}purchase and sale transactions require a positive unitPricePaise.`,
            );
        }
        const expectedCashPaise = quantity * unitPricePaise;
        if (Math.abs(expectedCashPaise - Math.round(expectedCashPaise)) > 1e-6) {
            throw new RangeError(
                `${prefix}quantity multiplied by unitPricePaise is not a whole number of paise.`,
            );
        }
        if (Math.round(expectedCashPaise) !== Math.abs(cashAmountPaise)) {
            throw new RangeError(
                `${prefix}cashAmountPaise must equal quantity multiplied by unitPricePaise exactly in paise; record fees and taxes as separate events.`,
            );
        }
    } else if (isTransfer) {
        if (quantity === undefined || quantity <= 0) {
            throw new RangeError(
                `${prefix}transfer transactions require a positive quantity.`,
            );
        }
        if (unitPricePaise !== undefined) {
            throw new RangeError(
                `${prefix}transfer transactions cannot specify unitPricePaise: lots move at their existing unit costs.`,
            );
        }
        if (destinationAccountId === undefined) {
            throw new RangeError(
                `${prefix}transfer transactions require a destinationAccountId.`,
            );
        }
    } else if (quantity !== undefined || unitPricePaise !== undefined) {
        throw new RangeError(
            `${prefix}non-trade transactions cannot specify quantity or unitPricePaise.`,
        );
    }

    return {
        id: Identifier.create(id),
        accountId,
        instrumentId,
        type: transactionType,
        cashAmount: new Money(cashAmountPaise / 100, currency),
        date,
        recordedAt,
        ...(cashAccountId === undefined ? {} : { cashAccountId }),
        ...(cashAccountLinkedAt === undefined ? {} : { cashAccountLinkedAt }),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPricePaise === undefined
            ? {}
            : { unitPrice: new Money(unitPricePaise / 100, currency) }),
        ...(externalReference === undefined ? {} : { externalReference }),
        ...(notes === undefined ? {} : { notes }),
        ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
        ...(provenance === undefined ? {} : { provenance }),
        ...(correctionOfTransactionId === undefined ? {} : { correctionOfTransactionId }),
    };
}

/**
 * One row of a preview's identity material: the row index, the full
 * export record of a valid candidate (every field, including notes and
 * cash-account linkage — the business fingerprint alone would miss a
 * notes-only edit), or the validation error reason for an invalid row.
 */
type PreviewIdentity = readonly [number, InvestmentLedgerTransactionRecord | null, string | null];

function computePreviewChecksum(
    format: 'json' | 'csv',
    sourceName: string,
    parsedAt: string,
    candidateCount: number,
    identities: readonly PreviewIdentity[],
    duplicateGroups: readonly InvestmentLedgerImportDuplicateGroup[],
): string {
    return fnv1aHex(
        JSON.stringify([format, sourceName, parsedAt, candidateCount, identities, duplicateGroups]),
    );
}

/**
 * Recomputes a preview's checksum from the preview as presented and
 * refuses it when anything differs: a changed candidate, a reordered
 * batch, an added or dropped error, or an edited duplicate group.
 * Also refuses structurally inconsistent previews (counts that do not
 * match their arrays). A candidate that no longer constructs is
 * refused by the construction itself. Both commit paths call this;
 * callers that hold a preview across an await or a serialization
 * boundary can call it directly before committing.
 */
export function verifyPreviewChecksum(preview: InvestmentLedgerImportPreview): void {
    if (
        typeof preview.previewChecksum !== 'string' ||
        !/^[0-9a-f]{8}$/.test(preview.previewChecksum)
    ) {
        throw new RangeError(
            'Ledger import preview previewChecksum must be an 8-digit lowercase hex checksum.',
        );
    }
    if (
        preview.candidateCount !== preview.validCount + preview.errorCount ||
        preview.validCount !== preview.candidates.length ||
        preview.errorCount !== preview.errors.length ||
        preview.duplicateGroupCount !== preview.duplicateGroups.length
    ) {
        throw new RangeError(
            'Ledger import preview counts do not match its candidates, errors or duplicate groups; preview again before committing.',
        );
    }
    const errorByIndex = new Map<number, string>(
        preview.errors.map((error) => [error.index, error.reason] as const),
    );
    if (errorByIndex.size !== preview.errors.length) {
        throw new RangeError(
            'Ledger import preview errors must list each row index at most once; preview again before committing.',
        );
    }
    const identities: PreviewIdentity[] = [];
    let candidatePosition = 0;
    for (let index = 0; index < preview.candidateCount; index += 1) {
        const errorReason = errorByIndex.get(index);
        if (errorReason !== undefined) {
            identities.push([index, null, errorReason]);
            continue;
        }
        const input = preview.candidates[candidatePosition];
        if (input === undefined) {
            throw new RangeError(
                `Ledger import preview is inconsistent: row ${String(index)} has no error and no candidate.`,
            );
        }
        candidatePosition += 1;
        const transaction = new InvestmentTransaction(input);
        identities.push([index, transactionToRecord(transaction), null]);
    }
    if (candidatePosition !== preview.candidates.length) {
        throw new RangeError(
            'Ledger import preview is inconsistent: it has more candidates than valid rows.',
        );
    }
    const recomputed = computePreviewChecksum(
        preview.format,
        preview.sourceName,
        preview.parsedAt,
        preview.candidateCount,
        identities,
        preview.duplicateGroups,
    );
    if (recomputed !== preview.previewChecksum) {
        throw new RangeError(
            'Ledger import preview checksum does not match the preview content; the preview was changed after it was created. Preview again before committing.',
        );
    }
}

/**
 * FNV-1a 32-bit checksum over UTF-16 code units. Deterministic on every
 * platform; it catches accidental edits, and is explicitly not a
 * cryptographic digest.
 */
function fnv1aHex(text: string): string {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Plain-decimal rendering of a finite number. `String(0.0000001)` is
 * `"1e-7"`, which the strict CSV quantity parser rejects, so exponent
 * notation is expanded to its exact decimal form.
 */
function formatDecimal(value: number): string {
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
    let expanded: string;
    if (pointPosition <= 0) {
        expanded = `0.${'0'.repeat(-pointPosition)}${digits}`;
    } else if (pointPosition >= digits.length) {
        expanded = digits + '0'.repeat(pointPosition - digits.length);
    } else {
        expanded = `${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`;
    }
    return negative ? `-${expanded}` : expanded;
}

function previewPrologue(
    text: string,
    options: InvestmentLedgerImportPreviewOptions,
): { sourceName: string; parsedAt: string } {
    if (typeof text !== 'string') {
        throw new RangeError('Ledger import input must be text.');
    }
    if (Buffer.byteLength(text, 'utf8') > INVESTMENT_LEDGER_IMPORT_MAX_BYTES) {
        throw new RangeError(
            `Ledger import exceeds the 10 MiB size limit (${INVESTMENT_LEDGER_IMPORT_MAX_BYTES.toLocaleString('en-IN')} bytes).`,
        );
    }
    return {
        sourceName: requireNonEmptyString(options.sourceName, 'Import sourceName'),
        parsedAt: requireCanonicalTimestamp(options.parsedAt, 'Import parsedAt'),
    };
}

/** Minimal strict CSV reader: quoted fields, `""` escapes, CRLF/LF rows. */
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
                    continue;
                }
                inQuotes = false;
                index += 1;
                continue;
            }
            field += char;
            index += 1;
            continue;
        }
        if (char === '"' && !fieldStarted) {
            inQuotes = true;
            fieldQuoted = true;
            fieldStarted = true;
            index += 1;
            continue;
        }
        if (char === '"') {
            throw new RangeError(
                'Ledger CSV import has an unexpected quote inside an unquoted field.',
            );
        }
        if (char === ',') {
            pushField();
            index += 1;
            continue;
        }
        if (char === '\r') {
            if (text[index + 1] !== '\n') {
                throw new RangeError('Ledger CSV import must use LF or CRLF line endings.');
            }
            pushRow();
            index += 2;
            continue;
        }
        if (char === '\n') {
            pushRow();
            index += 1;
            continue;
        }
        if (fieldQuoted) {
            throw new RangeError(
                'Ledger CSV import has characters after a closing quote before the next comma or line ending.',
            );
        }
        field += char;
        fieldStarted = true;
        index += 1;
    }
    if (inQuotes) {
        throw new RangeError('Ledger CSV import has an unterminated quoted field.');
    }
    // A trailing line ending ends the last row; a file without one still
    // yields its final row. An entirely empty file yields no rows.
    if (field.length > 0 || fieldStarted || row.length > 0) {
        pushRow();
    }
    return rows;
}

function csvTextCell(value: string): string {
    // A value starting with a formula character is prefixed with a
    // single quote so a spreadsheet treats it as text. A value
    // starting with a single quote is prefixed too: the quote is the
    // escape, so without the extra quote the importer would strip
    // the value's own quote and a literal "'=x" would round-trip as
    // "=x". The importer strips exactly one leading quote when the
    // remainder starts with a quote or a formula character, which is
    // the exact inverse of this rule.
    const safe = /^\s*[=+@-]/.test(value) || value.startsWith("'") ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
}

function unescapeSpreadsheetText(value: string): string {
    if (
        value.startsWith("'") &&
        (value.slice(1).startsWith("'") || /^\s*[=+@-]/.test(value.slice(1)))
    ) {
        return value.slice(1);
    }
    return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireCanonicalTimestamp(value: Date, label: string): string {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value.toISOString();
}

function requireCanonicalTimestampString(value: string, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function requireCanonicalDate(value: unknown, label: string): Date {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp string.`);
    }
    requireCanonicalTimestampString(value, label);
    return new Date(value);
}

function assertSameRecord(
    raw: unknown,
    expected: InvestmentLedgerTransactionRecord,
    index: number,
): void {
    if (!isRecord(raw)) {
        throw new RangeError(`Ledger export data transaction ${String(index)} must be an object.`);
    }
    const expectedEntries = Object.entries(expected) as ReadonlyArray<readonly [string, unknown]>;
    for (const [key, expectedValue] of expectedEntries) {
        if (raw[key] !== expectedValue) {
            throw new RangeError(
                `Ledger export data transaction ${String(index)} field "${key}" does not match its ledger event; the export record must serialize the ledger event exactly.`,
            );
        }
    }
    const extraKeys = Object.keys(raw).filter(
        (key) => !expectedEntries.some(([expectedKey]) => expectedKey === key),
    );
    if (extraKeys.length > 0) {
        throw new RangeError(
            `Ledger export data transaction ${String(index)} has unknown field(s): ${extraKeys.sort().join(', ')}.`,
        );
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Unambiguous composite key for an account-scoped external reference.
 * A separator join is ambiguous: account "A" with reference "B\nC"
 * collides with account "A\nB" with reference "C". A JSON array
 * encoding cannot collide. `parseExternalReferenceKey` is its exact
 * inverse. (Same F1 collision class fixed in `InvestmentLedger`.)
 */
function externalReferenceKey(accountId: string, externalReference: string): string {
    return JSON.stringify([accountId, externalReference]);
}

function parseExternalReferenceKey(key: string): { accountId: string; reference: string } {
    const parsed: unknown = JSON.parse(key);
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string'
    ) {
        throw new RangeError('Invalid account-scoped external-reference key.');
    }
    return { accountId: parsed[0], reference: parsed[1] };
}

/**
 * Convert one ledger transaction input to its canonical export
 * record (integer paise, canonical timestamps). This is the plain-JSON
 * form a correction proposal stores its candidate in, so a proposal
 * log stays serializable without class instances.
 */
export function investmentTransactionInputToRecord(
    input: InvestmentTransactionInput,
): InvestmentLedgerTransactionRecord {
    return transactionToRecord(new InvestmentTransaction(input));
}

/**
 * Parse one canonical export record back to a transaction input,
 * with the same strict field, paise and trade-consistency checks the
 * JSON importer applies to a row. Unknown fields are rejected.
 */
export function investmentTransactionRecordToInput(record: unknown): InvestmentTransactionInput {
    return parseJsonRow(record, 0);
}
