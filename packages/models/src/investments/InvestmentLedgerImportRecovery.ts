import {
    importInvestmentTransactions,
    type InvestmentLedger,
    type InvestmentTransactionImportOptions,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from './InvestmentLedger.js';
import type { InvestmentLedgerImportPreview } from './InvestmentLedgerImportExport.js';
import { verifyPreviewChecksum } from './InvestmentLedgerImportExport.js';
import {
    InvestmentTransaction,
    validateInvestmentTransactionProvenance,
    type InvestmentTransactionProvenance,
} from './InvestmentTransaction.js';

/**
 * Partial import with explicit per-row outcomes, and restart-safe resume.
 *
 * The strict preview/commit path (`commitInvestmentLedgerImportPreview`)
 * is all-or-nothing: one invalid row refuses the whole batch. That is the
 * right default for a clean source file, but a large broker export with a
 * handful of bad rows should not force the operator to fix the source and
 * re-preview the entire file before any good row can land. This module
 * adds the recovery path, under the same fail-closed rules:
 *
 * - `commitInvestmentLedgerImportPartial` commits every preview row that
 *   is valid and implicated in no duplicate group, and reports an explicit
 *   outcome for every submitted row — committed, committed-with-review,
 *   skipped-invalid, skipped-duplicate or skipped-suspected-duplicate —
 *   with the reason for every skip. Invalid rows are never committed
 *   (they are not candidates at all). Rows in a duplicate group are all
 *   skipped: no keeper is chosen between twins, because choosing one
 *   silently would decide which event is real. A suspected duplicate is
 *   committed only under the same reviewed `allowSuspectedDuplicates` +
 *   `reviewedBy` override as the main import gate. Both commit paths
 *   verify the preview's `previewChecksum` first, so a preview edited
 *   after previewing is refused instead of committing a batch nobody
 *   reviewed.
 * - `resumeInvestmentLedgerImport` restarts an interrupted or
 *   unpersisted partial import from its outcome report. Rows the report
 *   says were committed are verified against the ledger: present with an
 *   identical fingerprint they are reported `already-committed` and are
 *   never committed twice; absent they are committed now; present with a
 *   different fingerprint the resume fails closed with a conflict error
 *   instead of guessing. The report is bound to its preview by
 *   `sessionChecksum`, so resuming a different file under an old report
 *   is refused.
 *
 * Nothing here mutates a ledger, deletes data, or corrects a record. A
 * correction is a new ledger event, entered separately. The input ledger
 * is never mutated; both functions return the new ledger.
 */

export type InvestmentLedgerImportRowOutcome =
    | 'committed'
    | 'committed-with-review'
    | 'skipped-invalid'
    | 'skipped-duplicate'
    | 'skipped-suspected-duplicate'
    | 'skipped-not-approved'
    | 'already-committed';

/**
 * Partial-commit options: the import-gate options plus an optional
 * explicit approval selection. When `approvedRowIndexes` is present,
 * only those preview rows may commit; every other valid row is
 * reported `skipped-not-approved` and stays eligible for a later
 * resume. When absent, every valid non-duplicate row is approved.
 */
export interface InvestmentLedgerImportPartialOptions extends InvestmentTransactionImportOptions {
    readonly approvedRowIndexes?: readonly number[];
    /**
     * Provenance stamped on every transaction this commit lands
     * (Mission 9, sequence 6/7): the import-session path passes
     * `{ source: 'import-session', sourceId: sessionId }` so a
     * committed transaction can answer where it came from. It
     * overrides any provenance the candidate record carried,
     * because this commit is how the event entered this ledger.
     * Provenance is not part of the business fingerprint, so
     * duplicate detection and resume are unaffected.
     */
    readonly provenance?: InvestmentTransactionProvenance;
}

export interface InvestmentLedgerImportOutcomeRow {
    /** Zero-based row position in the submitted import. */
    readonly index: number;
    readonly outcome: InvestmentLedgerImportRowOutcome;
    readonly reason: string;
    /** Present for every row whose candidate parsed (all but skipped-invalid). */
    readonly transactionId?: string;
    /** Exact business fingerprint; present exactly when transactionId is. */
    readonly fingerprint?: string;
}

export interface InvestmentLedgerImportOutcomeReport {
    readonly schemaVersion: 1;
    readonly format: 'json' | 'csv';
    readonly sourceName: string;
    readonly parsedAt: string;
    readonly committedAt: string;
    readonly candidateCount: number;
    readonly committedCount: number;
    readonly committedWithReviewCount: number;
    readonly skippedInvalidCount: number;
    readonly skippedDuplicateCount: number;
    readonly skippedSuspectedCount: number;
    readonly skippedNotApprovedCount: number;
    readonly alreadyCommittedCount: number;
    /** One row per submitted row, in submitted order. */
    readonly rows: readonly InvestmentLedgerImportOutcomeRow[];
    /**
     * Checksum binding this report to its preview: FNV-1a over the
     * canonical JSON of the preview's per-row identities (index,
     * transaction id, exact fingerprint, import error reason). It
     * detects an accidental mismatch between a report and the preview
     * it is resumed against; it is not a cryptographic digest.
     */
    readonly sessionChecksum: string;
    readonly reviewedBy?: string;
}

export interface InvestmentLedgerImportPartialResult {
    readonly ledger: InvestmentLedger;
    readonly report: InvestmentLedgerImportOutcomeReport;
}

const ROW_OUTCOMES: readonly InvestmentLedgerImportRowOutcome[] = [
    'committed',
    'committed-with-review',
    'skipped-invalid',
    'skipped-duplicate',
    'skipped-suspected-duplicate',
    'skipped-not-approved',
    'already-committed',
];

export function commitInvestmentLedgerImportPartial(
    existingLedger: InvestmentLedger,
    preview: InvestmentLedgerImportPreview,
    options: InvestmentLedgerImportPartialOptions,
): InvestmentLedgerImportPartialResult {
    return commitPartialInternal(existingLedger, preview, options, new Set<string>());
}

export function resumeInvestmentLedgerImport(
    existingLedger: InvestmentLedger,
    preview: InvestmentLedgerImportPreview,
    priorReport: InvestmentLedgerImportOutcomeReport,
    options: InvestmentLedgerImportPartialOptions,
): InvestmentLedgerImportPartialResult {
    validateInvestmentLedgerImportOutcomeReport(priorReport);
    if (priorReport.format !== preview.format) {
        throw new RangeError(
            'Ledger import resume preview format does not match the prior outcome report.',
        );
    }
    if (priorReport.sourceName !== preview.sourceName) {
        throw new RangeError(
            'Ledger import resume preview sourceName does not match the prior outcome report.',
        );
    }
    // parsedAt deliberately does not bind the resume: re-uploading the
    // same file after a restart parses at a new time, and the session
    // checksum below binds the resume to the file *content* (format,
    // source name and per-row identities), so an identical file resumes
    // and a changed file is refused.
    if (priorReport.candidateCount !== preview.candidateCount) {
        throw new RangeError(
            'Ledger import resume preview candidateCount does not match the prior outcome report.',
        );
    }
    const expectedChecksum = computeInvestmentLedgerImportSessionChecksum(preview);
    if (priorReport.sessionChecksum !== expectedChecksum) {
        throw new RangeError(
            'Ledger import resume sessionChecksum does not match the preview; the prior outcome report belongs to a different import.',
        );
    }
    if (options.sourceName.trim() !== preview.sourceName) {
        throw new RangeError('Ledger import resume sourceName must match the preview sourceName.');
    }

    // Verify every previously committed row against the ledger before
    // committing anything: present-and-identical is already-committed,
    // absent is re-committed below, present-but-different is a conflict
    // that fails the whole resume closed.
    const alreadyCommittedIds = new Set<string>();
    const priorTransactions = new Map<string, InvestmentTransaction>();
    for (const transaction of existingLedger.transactions) {
        priorTransactions.set(transaction.id.toString(), transaction);
    }
    for (const row of priorReport.rows) {
        if (
            row.outcome !== 'committed' &&
            row.outcome !== 'committed-with-review' &&
            row.outcome !== 'already-committed'
        ) {
            continue;
        }
        const transactionId = row.transactionId as string;
        const existing = priorTransactions.get(transactionId);
        if (existing === undefined) {
            continue;
        }
        if (investmentTransactionFingerprint(existing) !== row.fingerprint) {
            throw new RangeError(
                `Ledger import resume conflict: transaction "${transactionId}" is already in the ledger with different business fields than the prior outcome report records; resolve it by hand instead of resuming.`,
            );
        }
        alreadyCommittedIds.add(transactionId);
    }
    return commitPartialInternal(existingLedger, preview, options, alreadyCommittedIds);
}

export function validateInvestmentLedgerImportOutcomeReport(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger import outcome report must be an object.');
    }
    const report = value;
    if (report['schemaVersion'] !== 1) {
        throw new RangeError('Unsupported ledger import outcome report schema version.');
    }
    const format = report['format'];
    if (format !== 'json' && format !== 'csv') {
        throw new RangeError('Ledger import outcome report format must be json or csv.');
    }
    const sourceName = report['sourceName'];
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger import outcome report requires a non-empty sourceName.');
    }
    const parsedAt = report['parsedAt'];
    const committedAt = report['committedAt'];
    if (typeof parsedAt !== 'string' || typeof committedAt !== 'string') {
        throw new RangeError(
            'Ledger import outcome report parsedAt and committedAt must be canonical ISO-8601 UTC timestamps.',
        );
    }
    requireCanonicalTimestampString(parsedAt, 'Ledger import outcome report parsedAt');
    requireCanonicalTimestampString(committedAt, 'Ledger import outcome report committedAt');
    const candidateCount = report['candidateCount'];
    if (!isNonNegativeInteger(candidateCount)) {
        throw new RangeError(
            'Ledger import outcome report candidateCount must be a non-negative integer.',
        );
    }
    const rows = report['rows'];
    if (!Array.isArray(rows)) {
        throw new RangeError('Ledger import outcome report rows must be an array.');
    }
    if (rows.length !== candidateCount) {
        throw new RangeError(
            'Ledger import outcome report rows must cover every submitted row exactly once.',
        );
    }
    let committedCount = 0;
    let committedWithReviewCount = 0;
    let skippedInvalidCount = 0;
    let skippedDuplicateCount = 0;
    let skippedSuspectedCount = 0;
    let skippedNotApprovedCount = 0;
    let alreadyCommittedCount = 0;
    for (const [position, rawRow] of (rows as readonly unknown[]).entries()) {
        if (!isRecord(rawRow)) {
            throw new RangeError('Ledger import outcome report row must be an object.');
        }
        if (rawRow['index'] !== position) {
            throw new RangeError(
                'Ledger import outcome report rows must be in submitted order without gaps.',
            );
        }
        const outcome = rawRow['outcome'];
        if (
            typeof outcome !== 'string' ||
            !ROW_OUTCOMES.includes(outcome as InvestmentLedgerImportRowOutcome)
        ) {
            throw new RangeError('Ledger import outcome report row has an unsupported outcome.');
        }
        const reason = rawRow['reason'];
        if (typeof reason !== 'string' || reason.trim().length === 0) {
            throw new RangeError('Ledger import outcome report row requires a non-empty reason.');
        }
        const transactionId = rawRow['transactionId'];
        const fingerprint = rawRow['fingerprint'];
        const hasIdentity =
            typeof transactionId === 'string' &&
            transactionId.trim().length > 0 &&
            typeof fingerprint === 'string' &&
            fingerprint.length > 0;
        if (outcome === 'skipped-invalid') {
            if (transactionId !== undefined || fingerprint !== undefined) {
                throw new RangeError(
                    'Ledger import outcome report skipped-invalid rows carry no transaction identity.',
                );
            }
            skippedInvalidCount += 1;
        } else {
            if (!hasIdentity) {
                throw new RangeError(
                    'Ledger import outcome report row requires a transactionId and fingerprint unless it was skipped as invalid.',
                );
            }
            if (outcome === 'committed') {
                committedCount += 1;
            } else if (outcome === 'committed-with-review') {
                committedWithReviewCount += 1;
            } else if (outcome === 'skipped-duplicate') {
                skippedDuplicateCount += 1;
            } else if (outcome === 'skipped-suspected-duplicate') {
                skippedSuspectedCount += 1;
            } else if (outcome === 'skipped-not-approved') {
                skippedNotApprovedCount += 1;
            } else {
                alreadyCommittedCount += 1;
            }
        }
    }
    const counts: ReadonlyArray<readonly [string, number]> = [
        ['committedCount', committedCount],
        ['committedWithReviewCount', committedWithReviewCount],
        ['skippedInvalidCount', skippedInvalidCount],
        ['skippedDuplicateCount', skippedDuplicateCount],
        ['skippedSuspectedCount', skippedSuspectedCount],
        ['skippedNotApprovedCount', skippedNotApprovedCount],
        ['alreadyCommittedCount', alreadyCommittedCount],
    ];
    for (const [key, expected] of counts) {
        // Reports persisted before partial approval existed omit
        // skippedNotApprovedCount; absent means zero, and such a report
        // cannot contain a skipped-not-approved row.
        const actual = key === 'skippedNotApprovedCount' ? (report[key] ?? 0) : report[key];
        if (actual !== expected) {
            throw new RangeError(
                `Ledger import outcome report ${key} must equal the number of rows with that outcome.`,
            );
        }
    }
    const sessionChecksum = report['sessionChecksum'];
    if (typeof sessionChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(sessionChecksum)) {
        throw new RangeError(
            'Ledger import outcome report sessionChecksum must be an 8-digit lowercase hex checksum.',
        );
    }
    const reviewedBy = report['reviewedBy'];
    if (
        reviewedBy !== undefined &&
        (typeof reviewedBy !== 'string' || reviewedBy.trim().length === 0)
    ) {
        throw new RangeError(
            'Ledger import outcome report reviewedBy must be a non-empty string when present.',
        );
    }
}

function commitPartialInternal(
    existingLedger: InvestmentLedger,
    preview: InvestmentLedgerImportPreview,
    options: InvestmentLedgerImportPartialOptions,
    alreadyCommittedIds: ReadonlySet<string>,
): InvestmentLedgerImportPartialResult {
    if (options.sourceName.trim() !== preview.sourceName) {
        throw new RangeError('Ledger import commit sourceName must match the preview sourceName.');
    }
    if (!(options.importedAt instanceof Date) || !Number.isFinite(options.importedAt.getTime())) {
        throw new RangeError('Ledger import commit importedAt must be a valid Date.');
    }
    // The preview checksum is the binding between the previewed batch
    // and this commit: a preview edited after previewing (a swapped
    // candidate, a dropped duplicate group) is refused here instead
    // of committing a batch nobody reviewed.
    verifyPreviewChecksum(preview);
    const provenance = options.provenance === undefined
        ? undefined
        : validateInvestmentTransactionProvenance(options.provenance);
    const reviewedBy = options.reviewedBy?.trim();
    if (options.allowSuspectedDuplicates === true && reviewedBy === undefined) {
        throw new RangeError(
            'Ledger import allowSuspectedDuplicates requires reviewedBy provenance for the override.',
        );
    }

    // Rebuild the per-row candidate transactions. Preview candidates are
    // only the valid rows, in submitted order; error rows have no
    // candidate, so align them by walking the error indexes.
    const errorByIndex = new Map<number, string>(
        preview.errors.map((error) => [error.index, error.reason] as const),
    );
    const transactionByIndex = new Map<number, InvestmentTransaction>();
    let candidatePosition = 0;
    for (let index = 0; index < preview.candidateCount; index += 1) {
        if (errorByIndex.has(index)) {
            continue;
        }
        const input = preview.candidates[candidatePosition];
        if (input === undefined) {
            throw new RangeError(
                `Ledger import preview is inconsistent: row ${String(index)} has no error and no candidate.`,
            );
        }
        candidatePosition += 1;
        transactionByIndex.set(
            index,
            new InvestmentTransaction(
                provenance === undefined ? input : { ...input, provenance },
            ),
        );
    }

    const allowSuspected = options.allowSuspectedDuplicates === true;
    let approvedRowIndexes: ReadonlySet<number> | undefined;
    if (options.approvedRowIndexes !== undefined) {
        approvedRowIndexes = new Set(options.approvedRowIndexes);
        for (const index of approvedRowIndexes) {
            if (!Number.isInteger(index) || index < 0 || index >= preview.candidateCount) {
                throw new RangeError(
                    `Ledger import approved row index ${String(index)} is outside the preview's ${String(preview.candidateCount)} rows.`,
                );
            }
        }
    }
    const committable: Array<{ originalIndex: number; inputIndex: number }> = [];
    const decided = new Map<number, InvestmentLedgerImportOutcomeRow>();
    for (let index = 0; index < preview.candidateCount; index += 1) {
        const errorReason = errorByIndex.get(index);
        if (errorReason !== undefined) {
            decided.set(index, {
                index,
                outcome: 'skipped-invalid',
                reason: errorReason,
            });
            continue;
        }
        const transaction = transactionByIndex.get(index) as InvestmentTransaction;
        const transactionId = transaction.id.toString();
        const fingerprint = investmentTransactionFingerprint(transaction);
        if (alreadyCommittedIds.has(transactionId)) {
            decided.set(index, {
                index,
                outcome: 'already-committed',
                reason: `Transaction "${transactionId}" was already committed by this import session; it was not committed again.`,
                transactionId,
                fingerprint,
            });
            continue;
        }
        const groups = matchingDuplicateGroups(preview, transaction);
        const hardGroup = groups.find(
            (group) =>
                group.classification === 'duplicate-id' ||
                group.classification === 'duplicate-external-reference',
        );
        if (hardGroup !== undefined) {
            decided.set(index, {
                index,
                outcome: 'skipped-duplicate',
                reason: hardGroup.reason,
                transactionId,
                fingerprint,
            });
            continue;
        }
        const suspectedGroup = groups.find(
            (group) =>
                group.classification === 'suspected-identical-fields' ||
                group.classification === 'suspected-near-duplicate',
        );
        if (suspectedGroup !== undefined && !allowSuspected) {
            decided.set(index, {
                index,
                outcome: 'skipped-suspected-duplicate',
                reason: suspectedGroup.reason,
                transactionId,
                fingerprint,
            });
            continue;
        }
        if (approvedRowIndexes !== undefined && !approvedRowIndexes.has(index)) {
            decided.set(index, {
                index,
                outcome: 'skipped-not-approved',
                reason: `Row ${String(index)} was valid but not approved for this commit; it remains eligible for resume.`,
                transactionId,
                fingerprint,
            });
            continue;
        }
        committable.push({
            originalIndex: index,
            inputIndex: candidatePositionFor(preview, index, errorByIndex),
        });
    }

    // The import gate is the authority for the final commit: if the ledger
    // changed between preview and commit it rejects the newly conflicting
    // rows itself, and those rejections are reported per row instead of
    // failing the whole batch.
    const importResult = importInvestmentTransactions(
        existingLedger,
        committable.map(({ inputIndex }) => {
            const candidate = preview.candidates[inputIndex] as (typeof preview.candidates)[number];
            return provenance === undefined ? candidate : { ...candidate, provenance };
        }),
        options,
    );
    const acceptedOutcome = new Map<string, InvestmentLedgerImportRowOutcome>();
    for (const transaction of importResult.accepted) {
        acceptedOutcome.set(transaction.id.toString(), 'committed');
    }
    for (const transaction of importResult.acceptedWithReview) {
        acceptedOutcome.set(transaction.id.toString(), 'committed-with-review');
    }
    for (const rejection of importResult.rejected) {
        const originalIndex = committable[rejection.index]?.originalIndex;
        if (originalIndex === undefined) {
            throw new RangeError('Ledger import result references an unknown candidate.');
        }
        const transaction = transactionByIndex.get(originalIndex) as InvestmentTransaction;
        const transactionId = transaction.id.toString();
        const fingerprint = investmentTransactionFingerprint(transaction);
        const outcome =
            rejection.classification === 'duplicate-id' ||
            rejection.classification === 'duplicate-external-reference'
                ? 'skipped-duplicate'
                : rejection.classification === 'invalid-transaction'
                  ? 'skipped-invalid'
                  : 'skipped-suspected-duplicate';
        decided.set(originalIndex, {
            index: originalIndex,
            outcome,
            reason: rejection.reason,
            ...(outcome === 'skipped-invalid' ? {} : { transactionId, fingerprint }),
        });
    }
    for (const { originalIndex } of committable) {
        if (decided.has(originalIndex)) {
            continue;
        }
        const transaction = transactionByIndex.get(originalIndex) as InvestmentTransaction;
        const transactionId = transaction.id.toString();
        const outcome = acceptedOutcome.get(transactionId) ?? 'committed';
        decided.set(originalIndex, {
            index: originalIndex,
            outcome,
            reason:
                outcome === 'committed-with-review'
                    ? `Transaction "${transactionId}" was committed with reviewed suspected-duplicate approval by "${reviewedBy as string}".`
                    : `Transaction "${transactionId}" was committed.`,
            transactionId,
            fingerprint: investmentTransactionFingerprint(transaction),
        });
    }

    const rows: InvestmentLedgerImportOutcomeRow[] = [];
    for (let index = 0; index < preview.candidateCount; index += 1) {
        const row = decided.get(index);
        if (row === undefined) {
            throw new RangeError(
                `Ledger import partial commit produced no outcome for row ${String(index)}.`,
            );
        }
        rows.push(row);
    }
    const report: InvestmentLedgerImportOutcomeReport = {
        schemaVersion: 1,
        format: preview.format,
        sourceName: preview.sourceName,
        parsedAt: preview.parsedAt,
        committedAt: options.importedAt.toISOString(),
        candidateCount: preview.candidateCount,
        committedCount: rows.filter((row) => row.outcome === 'committed').length,
        committedWithReviewCount: rows.filter((row) => row.outcome === 'committed-with-review')
            .length,
        skippedInvalidCount: rows.filter((row) => row.outcome === 'skipped-invalid').length,
        skippedDuplicateCount: rows.filter((row) => row.outcome === 'skipped-duplicate').length,
        skippedSuspectedCount: rows.filter((row) => row.outcome === 'skipped-suspected-duplicate')
            .length,
        skippedNotApprovedCount: rows.filter((row) => row.outcome === 'skipped-not-approved').length,
        alreadyCommittedCount: rows.filter((row) => row.outcome === 'already-committed').length,
        rows,
        sessionChecksum: computeInvestmentLedgerImportSessionChecksum(preview),
        ...(reviewedBy === undefined ? {} : { reviewedBy }),
    };
    validateInvestmentLedgerImportOutcomeReport(report);
    return { ledger: importResult.ledger, report };
}

/** Position of a row's candidate inside `preview.candidates`. */
function candidatePositionFor(
    preview: InvestmentLedgerImportPreview,
    rowIndex: number,
    errorByIndex: ReadonlyMap<number, string>,
): number {
    let position = 0;
    for (let index = 0; index < rowIndex; index += 1) {
        if (!errorByIndex.has(index)) {
            position += 1;
        }
    }
    return position;
}

function matchingDuplicateGroups(
    preview: InvestmentLedgerImportPreview,
    transaction: InvestmentTransaction,
): ReadonlyArray<InvestmentLedgerImportPreview['duplicateGroups'][number]> {
    const fingerprint = investmentTransactionFingerprint(transaction);
    const normalizedFingerprint = investmentTransactionNormalizedFingerprint(transaction);
    const transactionId = transaction.id.toString();
    return preview.duplicateGroups.filter((group) => {
        if (group.classification === 'duplicate-id') {
            return group.transactionIds.includes(transactionId);
        }
        if (group.classification === 'duplicate-external-reference') {
            return (
                transaction.externalReference !== undefined &&
                group.fingerprint ===
                    JSON.stringify([transaction.accountId, transaction.externalReference])
            );
        }
        if (group.classification === 'suspected-identical-fields') {
            return group.fingerprint === fingerprint;
        }
        return group.fingerprint === normalizedFingerprint;
    });
}

/**
 * Content-bound session checksum: format, source name and per-row
 * identities only. `parsedAt` is deliberately excluded so re-uploading
 * the identical file after a restart (which parses at a new time)
 * binds to the same session, while any content change is refused.
 */
export function computeInvestmentLedgerImportSessionChecksum(
    preview: InvestmentLedgerImportPreview,
): string {
    const errorByIndex = new Map<number, string>(
        preview.errors.map((error) => [error.index, error.reason] as const),
    );
    const identities: Array<readonly [number, string | null, string | null, string | null]> = [];
    let candidatePosition = 0;
    for (let index = 0; index < preview.candidateCount; index += 1) {
        const errorReason = errorByIndex.get(index);
        if (errorReason !== undefined) {
            identities.push([index, null, null, errorReason]);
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
        identities.push([
            index,
            transaction.id.toString(),
            investmentTransactionFingerprint(transaction),
            null,
        ]);
    }
    return fnv1aHex(
        JSON.stringify([preview.format, preview.sourceName, identities]),
    );
}

/**
 * FNV-1a 32-bit checksum over UTF-16 code units. Deterministic on every
 * platform; it catches accidental edits and mismatched previews, and is
 * explicitly not a cryptographic digest.
 */
function fnv1aHex(text: string): string {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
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

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
