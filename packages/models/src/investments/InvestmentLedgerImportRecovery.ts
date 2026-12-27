import {
    importInvestmentTransactions,
    type InvestmentLedger,
    type InvestmentTransactionImportOptions,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from './InvestmentLedger.js';
import type { InvestmentLedgerImportPreview } from './InvestmentLedgerImportExport.js';
import {
    investmentLedgerImportDisplayRowNumber,
    verifyPreviewChecksum,
} from './InvestmentLedgerImportExport.js';
import {
    InvestmentTransaction,
    validateInvestmentTransactionProvenance,
    type InvestmentTransactionInput,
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
 *   (they are not candidates at all). Within-file hard duplicates get
 *   an explicit keep-one path (Wave F): the first occurrence is the
 *   keeper candidate and commits only when approved (or when no
 *   approval selection is supplied); every later copy is always
 *   skipped-duplicate naming the keeper row. The keeper is labelled
 *   in the preview, never chosen silently, and a hard duplicate
 *   against the existing ledger is always skipped. A suspected duplicate is
 *   committed only under the same reviewed `allowSuspectedDuplicates` +
 *   `reviewedBy` override as the main import gate. Both commit paths
 *   verify the preview's `previewChecksum` first, so a preview edited
 *   after previewing is refused instead of committing a batch nobody
 *   reviewed.
 * - `resumeInvestmentLedgerImport` restarts an interrupted or
 *   unpersisted partial import from its outcome report. Rows the report
 *   says were committed are verified against the ledger: present with
 *   identical full identity (business fields, notes, cash-account
 *   linkage, provenance and correction link — not the business
 *   fingerprint alone) they are reported `already-committed` and are
 *   never committed twice; absent they are committed now; present but
 *   different in any of those fields the resume fails closed with a
 *   conflict error instead of guessing. The report is bound to its
 *   preview by `sessionChecksum`, so resuming a different file under
 *   an old report is refused.
 * - Amount-correction rows keep their `correctionOfTransactionId`
 *   link and reconciliation-proposal provenance end to end. A
 *   correction commits only once its basis transaction is in the
 *   ledger (already there, or landed by this same commit, whatever
 *   order the file lists them in); until then it is reported
 *   `skipped-not-approved` and stays eligible for resume, instead of
 *   failing the whole batch or landing unlinked.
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
     * Provenance stamped on the transactions this commit lands
     * (Mission 9, sequence 6/7): the import-session path passes
     * `{ source: 'import-session', sourceId: sessionId }` so a
     * committed transaction can answer where it came from. It
     * overrides any provenance an ordinary candidate record carried,
     * because this commit is how the event entered this ledger.
     * The one exception is an amount-correction candidate
     * (`correctionOfTransactionId`): its reconciliation-proposal
     * provenance is part of the correction's validity and audit
     * trail, so it is preserved verbatim and never stamped over —
     * stamping it `import-session` would both violate the
     * correction rule and erase which proposal authorised it.
     * Provenance is not part of the business fingerprint, so
     * duplicate detection is unaffected; resume verification does
     * compare it, so a resume must pass the same stamp as the
     * commit it resumes.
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
     * transaction id, exact fingerprint, import error reason, plus
     * notes, cash-account linkage, provenance and correction link
     * when present). It detects an accidental mismatch between a
     * report and the preview it is resumed against; it is not a
     * cryptographic digest.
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
    return commitPartialInternal(existingLedger, preview, options, new Set<number>());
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
    // that fails the whole resume closed. Identity is the full
    // transaction — business fields, notes, cash-account linkage,
    // provenance (with this resume's stamp applied exactly as the
    // original commit applied it, correction provenance preserved)
    // and correction link — not the business fingerprint alone, which
    // would certify a row differing in any of those as committed.
    // `recordedAt` is the one exclusion, as in the session checksum:
    // a statement import stamps it with the import time, so a
    // re-uploaded file legitimately carries a new one.
    const stamp = options.provenance === undefined
        ? undefined
        : validateInvestmentTransactionProvenance(options.provenance);
    const candidateByIndex = candidateInputsByIndex(preview);
    const alreadyCommittedIndexes = new Set<number>();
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
        const candidate = candidateByIndex.get(row.index);
        const expected = candidate === undefined
            ? undefined
            : new InvestmentTransaction(inputWithCommitProvenance(candidate, stamp));
        if (
            investmentTransactionFingerprint(existing) !== row.fingerprint ||
            expected === undefined ||
            expected.id.toString() !== transactionId ||
            transactionIdentity(existing) !== transactionIdentity(expected)
        ) {
            throw new RangeError(
                `Ledger import resume conflict: transaction "${transactionId}" is already in the ledger with different fields (business fields, notes, cash-account linkage, provenance or correction link) than this import committed; resolve it by hand instead of resuming.`,
            );
        }
        // Per row, not per transaction id: a within-file hard
        // duplicate twin shares the keeper's id but was never
        // committed, and must stay skipped-duplicate on resume.
        alreadyCommittedIndexes.add(row.index);
    }
    return commitPartialInternal(existingLedger, preview, options, alreadyCommittedIndexes);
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
    alreadyCommittedIndexes: ReadonlySet<number>,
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
            new InvestmentTransaction(inputWithCommitProvenance(input, provenance)),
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
    const keeperIndexByGroup = new Map<number, number>();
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
        const groups = matchingDuplicateGroups(preview, transaction);
        const hardExisting = groups.find(
            (group) =>
                group.scope === 'against-existing' &&
                (group.classification === 'duplicate-id' ||
                    group.classification === 'duplicate-external-reference'),
        );
        const hardWithinGroups = groups.filter(
            (group) =>
                group.scope === 'within-batch' &&
                (group.classification === 'duplicate-id' ||
                    group.classification === 'duplicate-external-reference'),
        );
        let blockedHardWithin: (typeof hardWithinGroups)[number] | undefined;
        for (const group of hardWithinGroups) {
            const groupIndex = preview.duplicateGroups.indexOf(group);
            const keeperIndex = keeperIndexByGroup.get(groupIndex);
            if (keeperIndex === undefined) {
                keeperIndexByGroup.set(groupIndex, index);
            } else if (keeperIndex !== index) {
                blockedHardWithin ??= group;
            }
        }
        const isKeeper = hardWithinGroups.length > 0 && blockedHardWithin === undefined;
        // Keeper registration above runs first so an already-committed
        // keeper still blocks its later twins on resume.
        if (alreadyCommittedIndexes.has(index)) {
            decided.set(index, {
                index,
                outcome: 'already-committed',
                reason: `Transaction "${transactionId}" was already committed by this import session; it was not committed again.`,
                transactionId,
                fingerprint,
            });
            continue;
        }
        const hardGroup = hardExisting ?? blockedHardWithin;
        if (hardGroup !== undefined) {
            const keeperIndex = blockedHardWithin === undefined
                ? undefined
                : keeperIndexByGroup.get(preview.duplicateGroups.indexOf(blockedHardWithin));
            decided.set(index, {
                index,
                outcome: 'skipped-duplicate',
                reason: keeperIndex === undefined
                    ? hardGroup.reason
                    : `${hardGroup.reason} Row ${String(investmentLedgerImportDisplayRowNumber(preview.format, keeperIndex))} is the first occurrence and the only copy that can be kept; this copy was not committed.`,
                transactionId,
                fingerprint,
            });
            continue;
        }
        const suspectedGroup = groups.find(
            (group) =>
                (group.classification === 'suspected-identical-fields' ||
                    group.classification === 'suspected-near-duplicate') &&
                !(isKeeper && group.scope === 'within-batch'),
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
                reason: `Row ${String(investmentLedgerImportDisplayRowNumber(preview.format, index))} was valid but not approved for this commit; it remains eligible for resume.`,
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
    //
    // Correction rows go through the gate after every ordinary row:
    // a correction may only land once its basis transaction is in the
    // ledger, and the file may list the correction before its basis
    // (or approve the correction without approving the basis). A
    // correction whose basis is still absent after the ordinary rows
    // land is held as skipped-not-approved — eligible for a later
    // resume once the basis exists — never landed unlinked and never
    // allowed to fail the whole batch.
    const acceptedOutcome = new Map<string, InvestmentLedgerImportRowOutcome>();
    const recordImportResult = (
        result: ReturnType<typeof importInvestmentTransactions>,
        submitted: ReadonlyArray<{ originalIndex: number; inputIndex: number }>,
    ): void => {
        for (const transaction of result.accepted) {
            acceptedOutcome.set(transaction.id.toString(), 'committed');
        }
        for (const transaction of result.acceptedWithReview) {
            acceptedOutcome.set(transaction.id.toString(), 'committed-with-review');
        }
        for (const rejection of result.rejected) {
            const originalIndex = submitted[rejection.index]?.originalIndex;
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
    };
    const gateInput = (inputIndex: number): InvestmentTransactionInput =>
        inputWithCommitProvenance(
            preview.candidates[inputIndex] as (typeof preview.candidates)[number],
            provenance,
        );
    const ordinary = committable.filter(
        ({ originalIndex }) =>
            (transactionByIndex.get(originalIndex) as InvestmentTransaction)
                .correctionOfTransactionId === undefined,
    );
    const corrections = committable.filter(
        ({ originalIndex }) =>
            (transactionByIndex.get(originalIndex) as InvestmentTransaction)
                .correctionOfTransactionId !== undefined,
    );
    let importResult = importInvestmentTransactions(
        existingLedger,
        ordinary.map(({ inputIndex }) => gateInput(inputIndex)),
        options,
    );
    recordImportResult(importResult, ordinary);
    for (const correction of corrections) {
        const transaction = transactionByIndex.get(
            correction.originalIndex,
        ) as InvestmentTransaction;
        const transactionId = transaction.id.toString();
        const basisId = transaction.correctionOfTransactionId as string;
        if (!importResult.ledger.has(basisId)) {
            decided.set(correction.originalIndex, {
                index: correction.originalIndex,
                outcome: 'skipped-not-approved',
                reason: `Correction transaction "${transactionId}" corrects basis transaction "${basisId}", which is not in the ledger yet; commit the basis transaction first, then resume this import to commit the correction.`,
                transactionId,
                fingerprint: investmentTransactionFingerprint(transaction),
            });
            continue;
        }
        try {
            const correctionResult = importInvestmentTransactions(
                importResult.ledger,
                [gateInput(correction.inputIndex)],
                options,
            );
            recordImportResult(correctionResult, [correction]);
            importResult = correctionResult;
        } catch (error) {
            // The import gate itself now rejects a correction whose
            // link does not match its basis (account, instrument,
            // currency, date, type) or that corrects another correction
            // as a per-row invalid-transaction rejection (recorded
            // above as skipped-invalid); this catch is the fail-closed
            // backstop for any other refusal, so one bad correction
            // still cannot fail the whole batch.
            if (!(error instanceof RangeError)) {
                throw error;
            }
            decided.set(correction.originalIndex, {
                index: correction.originalIndex,
                outcome: 'skipped-invalid',
                reason: error.message,
            });
        }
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
 * Candidate input with the commit's provenance stamp applied.
 * Ordinary candidates take the stamp (this commit is how they entered
 * the ledger). A correction candidate keeps its own
 * reconciliation-proposal provenance verbatim: the stamp must never
 * overwrite it, and a correction without proposal provenance fails
 * closed here instead of being laundered into validity by the stamp.
 */
function inputWithCommitProvenance(
    input: InvestmentTransactionInput,
    stamp: InvestmentTransactionProvenance | undefined,
): InvestmentTransactionInput {
    if (input.correctionOfTransactionId !== undefined) {
        const provenance = input.provenance === undefined
            ? undefined
            : validateInvestmentTransactionProvenance(input.provenance);
        if (provenance?.source !== 'reconciliation-proposal') {
            throw new RangeError(
                'Investment transaction correctionOfTransactionId requires reconciliation-proposal provenance naming the correction proposal.',
            );
        }
        return { ...input, provenance };
    }
    return stamp === undefined ? input : { ...input, provenance: stamp };
}

/** Preview candidates aligned to their submitted row indexes. */
function candidateInputsByIndex(
    preview: InvestmentLedgerImportPreview,
): ReadonlyMap<number, InvestmentTransactionInput> {
    const errorIndexes = new Set(preview.errors.map((error) => error.index));
    const byIndex = new Map<number, InvestmentTransactionInput>();
    let candidatePosition = 0;
    for (let index = 0; index < preview.candidateCount; index += 1) {
        if (errorIndexes.has(index)) {
            continue;
        }
        const input = preview.candidates[candidatePosition];
        if (input === undefined) {
            throw new RangeError(
                `Ledger import preview is inconsistent: row ${String(index)} has no error and no candidate.`,
            );
        }
        candidatePosition += 1;
        byIndex.set(index, input);
    }
    return byIndex;
}

/**
 * Full canonical identity of a transaction: every field except
 * `recordedAt` (the statement-import time stamp, excluded for the
 * same reason as in the session checksum), including the ones the
 * business fingerprint deliberately excludes (notes, cash-account
 * linkage, provenance, correction link). Used to verify an
 * already-committed row on resume, where "same business event" is
 * not enough — the row in the ledger must be the row this import
 * committed.
 */
function transactionIdentity(transaction: InvestmentTransaction): string {
    return JSON.stringify([
        transaction.id.toString(),
        transaction.accountId,
        transaction.instrumentId,
        transaction.type,
        transaction.date.toISOString(),
        transaction.cashAccountId ?? null,
        transaction.cashAccountLinkedAt?.toISOString() ?? null,
        transaction.quantity ?? null,
        transaction.unitPrice === undefined
            ? null
            : [transaction.unitPrice.amount, transaction.unitPrice.currency],
        [transaction.cashAmount.amount, transaction.cashAmount.currency],
        transaction.externalReference ?? null,
        transaction.notes ?? null,
        transaction.destinationAccountId ?? null,
        transaction.provenance === undefined
            ? null
            : [transaction.provenance.source, transaction.provenance.sourceId ?? null],
        transaction.correctionOfTransactionId ?? null,
    ]);
}

/**
 * Content-bound session checksum: format, source name and per-row
 * identities. A row identity is its index, transaction id, business
 * fingerprint and error reason, plus — whenever the row carries any
 * of them — its notes, cash-account linkage, provenance and
 * correction link, which the business fingerprint excludes: a
 * re-upload that changes only those fields is a changed file and is
 * refused, not bound as identical. `parsedAt` is deliberately
 * excluded so re-uploading the identical file after a restart (which
 * parses at a new time) binds to the same session; `recordedAt` is
 * excluded for the same reason — a statement import stamps it with
 * the import time, so binding it would refuse every statement
 * re-upload. (The stored preview remains the commit authority, and
 * its preview checksum does bind `recordedAt`.)
 *
 * Rows carrying none of the extra fields keep the legacy four-element
 * identity, so sessions and outcome reports created before the extra
 * fields were bound still verify; a session whose rows do carry them
 * was under-bound and now fails closed instead of resuming against a
 * checksum that never covered its content.
 */
export function computeInvestmentLedgerImportSessionChecksum(
    preview: InvestmentLedgerImportPreview,
): string {
    const errorByIndex = new Map<number, string>(
        preview.errors.map((error) => [error.index, error.reason] as const),
    );
    const identities: Array<readonly unknown[]> = [];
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
        const extras: ReadonlyArray<string | null> = [
            transaction.notes ?? null,
            transaction.cashAccountId ?? null,
            transaction.cashAccountLinkedAt?.toISOString() ?? null,
            transaction.provenance?.source ?? null,
            transaction.provenance?.sourceId ?? null,
            transaction.correctionOfTransactionId ?? null,
        ];
        identities.push([
            index,
            transaction.id.toString(),
            investmentTransactionFingerprint(transaction),
            null,
            ...(extras.every((extra) => extra === null) ? [] : [extras]),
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
