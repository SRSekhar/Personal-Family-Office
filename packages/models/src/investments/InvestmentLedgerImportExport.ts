import { Identifier } from '@pfo/core';

import { Currency } from '../common/Currency.js';
import { Money } from '../common/Money.js';
import {
    detectDuplicateInvestmentTransactions,
    type DuplicateInvestmentTransactionGroup,
    importInvestmentTransactions,
    type InvestmentLedger,
    type InvestmentTransactionImportOptions,
    type InvestmentTransactionImportResult,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from './InvestmentLedger.js';
import { InvestmentTransaction, type InvestmentTransactionInput } from './InvestmentTransaction.js';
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
 *   validation errors is refused.
 * - Export is the inverse of import: JSON exported by
 *   `exportInvestmentLedgerToJson` and CSV exported by
 *   `exportInvestmentLedgerToCsv` both re-import identically (same
 *   transactions, same ids, same provenance fields). CSV text cells
 *   are spreadsheet-formula safe: a value starting with `=`, `+`,
 *   `-` or `@` (after optional leading whitespace) is prefixed with
 *   a single quote, and every text cell is double-quoted.
 * - Nothing here mutates a ledger, deletes data, or corrects a
 *   record. A correction is a new ledger event, entered separately.
 */

export const INVESTMENT_LEDGER_EXPORT_FORMAT = 'PFO-INVESTMENT-LEDGER';
export const INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION = 1;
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
] as const;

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
    /** Candidates that sit in at least one duplicate group. */
    readonly duplicateCandidateCount: number;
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
            record.quantity === undefined ? '' : String(record.quantity),
            record.unitPricePaise === undefined ? '' : String(record.unitPricePaise),
            String(record.cashAmountPaise),
            csvTextCell(record.currency),
            csvTextCell(record.externalReference ?? ''),
            csvTextCell(record.notes ?? ''),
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
    if (parsed['formatVersion'] !== INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION) {
        throw new RangeError('Ledger JSON import formatVersion must be 1.');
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
    if (
        header.length !== INVESTMENT_LEDGER_CSV_COLUMNS.length ||
        !INVESTMENT_LEDGER_CSV_COLUMNS.every((column, index) => header[index] === column)
    ) {
        throw new RangeError(
            `Ledger CSV import header must be exactly: ${INVESTMENT_LEDGER_CSV_COLUMNS.join(',')}.`,
        );
    }
    const dataRows = rows.slice(1);
    if (dataRows.length > INVESTMENT_LEDGER_IMPORT_MAX_ROWS) {
        throw new RangeError(
            `Ledger CSV import exceeds the ${INVESTMENT_LEDGER_IMPORT_MAX_ROWS.toLocaleString('en-IN')} row limit.`,
        );
    }
    return buildPreview('csv', sourceName, parsedAt, dataRows, options.existingLedger, parseCsvRow);
}

/**
 * Commits a clean preview into a ledger. The preview is the gate: any
 * validation error refuses the commit outright — fix the source, preview
 * again, then commit. Duplicate handling is delegated to
 * `importInvestmentTransactions`: hard duplicates are rejected, suspected
 * identical-field candidates are rejected unless the caller supplies the
 * reviewed `allowSuspectedDuplicates` override. The input ledger is never
 * mutated; the returned result carries the new ledger.
 */
export function commitInvestmentLedgerImportPreview(
    existingLedger: InvestmentLedger,
    preview: InvestmentLedgerImportPreview,
    options: InvestmentTransactionImportOptions,
): InvestmentTransactionImportResult {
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
        throw new RangeError('Ledger export data formatVersion must be 1.');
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
    rows.forEach((row, index) => {
        try {
            const input = parseRow(row, index);
            const transaction = new InvestmentTransaction(input);
            candidates.push(input);
            validTransactions.push(transaction);
        } catch (error) {
            errors.push({
                index,
                reason: error instanceof Error ? error.message : String(error),
            });
        }
    });

    const duplicateGroups = collectPreviewDuplicates(validTransactions, existingLedger);
    const duplicateCandidateCount = new Set(
        duplicateGroups.flatMap((group) => group.transactionIds),
    ).size;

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
                'Candidate shares identical account, instrument, type, date, amount, quantity, unit price and external reference with a transaction already in the ledger but has a different id.',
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
                'Candidate shares identical account, instrument, type, date, amount, quantity and unit price with a transaction already in the ledger, but its external reference differs only by case or surrounding whitespace.',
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
        throw new RangeError(`Row ${String(index)}: transaction must be an object.`);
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
    ];
    const unknownKeys = Object.keys(row).filter((key) => !allowed.includes(key));
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Row ${String(index)}: unknown field(s): ${unknownKeys.sort().join(', ')}.`,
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
        },
        index,
    );
}

function isStringArray(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((cell) => typeof cell === 'string');
}

function parseCsvRow(row: unknown, index: number): InvestmentTransactionInput {
    if (!isStringArray(row)) {
        throw new RangeError(`Row ${String(index)}: CSV row must be an array of text fields.`);
    }
    if (row.length !== INVESTMENT_LEDGER_CSV_COLUMNS.length) {
        throw new RangeError(
            `Row ${String(index)}: expected ${String(INVESTMENT_LEDGER_CSV_COLUMNS.length)} fields, found ${String(row.length)}.`,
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
            throw new RangeError(`Row ${String(index)}: missing CSV field ${String(column)}.`);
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
    const optionalText = (value: string): string | undefined => (value === '' ? undefined : value);
    const parseIntegerPaise = (value: string, label: string): number | undefined => {
        if (value === '') {
            return undefined;
        }
        if (!/^-?\d+$/.test(value)) {
            throw new RangeError(
                `Row ${String(index)}: ${label} must be an integer number of paise.`,
            );
        }
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed)) {
            throw new RangeError(
                `Row ${String(index)}: ${label} is too large to represent in integer paise.`,
            );
        }
        return parsed;
    };
    let parsedQuantity: number | undefined;
    if (quantity !== '') {
        if (!/^-?\d+(\.\d+)?$/.test(quantity)) {
            throw new RangeError(`Row ${String(index)}: quantity must be a finite number.`);
        }
        parsedQuantity = Number(quantity);
        if (!Number.isFinite(parsedQuantity)) {
            throw new RangeError(`Row ${String(index)}: quantity must be a finite number.`);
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
        },
        index,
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

function recordFieldsToInput(fields: RawRecordFields, index: number): InvestmentTransactionInput {
    const prefix = `Row ${String(index)}: `;
    const id = requireNonEmptyString(fields.id, `${prefix}id`);
    const accountId = requireNonEmptyString(fields.accountId, `${prefix}accountId`);
    const instrumentId = requireNonEmptyString(fields.instrumentId, `${prefix}instrumentId`);
    const type = fields.type;
    if (!isInvestmentTransactionType(type)) {
        throw new RangeError(
            `${prefix}type must be one of: ${Object.values(InvestmentTransactionType).join(', ')}.`,
        );
    }
    const transactionType = type;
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
    if (cashAmountPaise === 0) {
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
    };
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
    const safe = /^\s*[=+@-]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
}

function unescapeSpreadsheetText(value: string): string {
    if (value.startsWith("'") && /^\s*[=+@-]/.test(value.slice(1))) {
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
