import { Identifier } from '@pfo/core';

import { Money } from '../common/Money.js';
import {
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from './InvestmentLedger.js';
import type {
    InvestmentLedgerImportDuplicateGroup,
    InvestmentLedgerImportPreview,
    InvestmentLedgerImportRowError,
    InvestmentLedgerTransactionRecord,
} from './InvestmentLedgerImportExport.js';
import {
    investmentLedgerImportDisplayRowNumber,
    verifyPreviewChecksum,
} from './InvestmentLedgerImportExport.js';
import type {
    InvestmentLedgerImportOutcomeReport,
    InvestmentLedgerImportRowOutcome,
} from './InvestmentLedgerImportRecovery.js';
import {
    computeInvestmentLedgerImportSessionChecksum,
    validateInvestmentLedgerImportOutcomeReport,
} from './InvestmentLedgerImportRecovery.js';
import type { StatementImportMappingError } from './InvestmentStatementImport.js';
import type { InvestmentTransactionInput } from './InvestmentTransaction.js';
import { InvestmentTransaction } from './InvestmentTransaction.js';

/**
 * Persisted, restart-safe ledger import session (Mission 9, sequence 2).
 *
 * The domain preview / partial-commit / resume primitives are pure
 * functions over an in-memory preview. A user who previews a file,
 * commits some rows, closes the browser and returns later needs the
 * session itself to survive: this record is that session. It stores
 * the full preview (candidates in canonical paise record form, errors,
 * duplicate groups and the preview checksum), the statement mapping
 * errors the canonical preview never sees, one state row per *source*
 * row, and references to every outcome report the session produced.
 *
 * Binding rules, all fail-closed:
 * - `sessionChecksum` binds the session to the file content (format,
 *   source name, per-row identities including notes, cash-account
 *   linkage, provenance and correction links) and deliberately
 *   excludes `parsedAt`, so re-uploading the identical file after a
 *   restart resumes the same session while a changed file is refused.
 * - The stored preview must verify against its `previewChecksum`
 *   before any commit or resume; a tampered or corrupted session is
 *   refused, never repaired.
 * - Statement mapping-error rows are first-class session rows in
 *   source-row order, so outcome accounting covers every submitted
 *   row — mapped, invalid, duplicate and unmappable alike.
 *
 * Nothing here commits anything: commit/resume stay with
 * `commitInvestmentLedgerImportPartial` / `resumeInvestmentLedgerImport`,
 * and this module only records their reports against the session.
 */

export type InvestmentLedgerImportSessionFormat =
    | 'json'
    | 'csv'
    | 'statement-csv'
    | 'statement-xlsx';

export type InvestmentLedgerImportSessionStatus =
    | 'previewed'
    | 'partially-committed'
    | 'completed';

/**
 * Per-source-row state. Before any commit a row is classified from the
 * preview (`valid`, `invalid`, `duplicate-within-file`,
 * `duplicate-in-ledger`, `suspected-duplicate`); after a commit the
 * outcome report's vocabulary takes over (`committed`,
 * `skipped-not-approved`, …). Mapping-error rows stay `invalid`.
 */
export type InvestmentLedgerImportSessionRowState =
    | 'valid'
    | 'invalid'
    | 'duplicate-within-file'
    | 'duplicate-in-ledger'
    | 'suspected-duplicate'
    | InvestmentLedgerImportRowOutcome;

/** JSON-safe stored form of a preview: candidates as canonical records. */
export interface InvestmentLedgerImportStoredPreview {
    readonly format: 'json' | 'csv';
    readonly sourceName: string;
    readonly parsedAt: string;
    readonly candidateCount: number;
    readonly validCount: number;
    readonly errorCount: number;
    readonly candidates: readonly InvestmentLedgerTransactionRecord[];
    readonly errors: readonly InvestmentLedgerImportRowError[];
    readonly duplicateGroups: readonly InvestmentLedgerImportDuplicateGroup[];
    readonly duplicateGroupCount: number;
    readonly duplicateCandidateCount: number;
    readonly previewChecksum: string;
}

export interface InvestmentLedgerImportSessionRow {
    /** Zero-based position in the source file (header excluded). */
    readonly index: number;
    /**
     * Position inside the canonical preview, absent exactly for
     * statement mapping-error rows the preview never saw.
     */
    readonly previewIndex?: number;
    readonly state: InvestmentLedgerImportSessionRowState;
    readonly reason: string;
    readonly transactionId?: string;
    readonly fingerprint?: string;
}

export interface InvestmentLedgerImportSessionOutcomeRef {
    readonly sessionChecksum: string;
    readonly committedAt: string;
}

export interface InvestmentLedgerImportSessionCounts {
    readonly totalRows: number;
    readonly validCount: number;
    readonly invalidCount: number;
    readonly duplicateCount: number;
    readonly suspectedCount: number;
    readonly committedCount: number;
    readonly committedWithReviewCount: number;
    readonly alreadyCommittedCount: number;
    readonly skippedInvalidCount: number;
    readonly skippedDuplicateCount: number;
    readonly skippedSuspectedCount: number;
    readonly skippedNotApprovedCount: number;
    /** Rows a resume can still commit (valid, suspected, not-approved). */
    readonly remainingEligibleCount: number;
}

export interface InvestmentLedgerImportSession {
    readonly schemaVersion: 1;
    readonly sessionId: string;
    readonly format: InvestmentLedgerImportSessionFormat;
    /** Source filename / provenance, preserved verbatim. */
    readonly sourceName: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly status: InvestmentLedgerImportSessionStatus;
    readonly sourceRowCount: number;
    readonly sessionChecksum: string;
    readonly preview: InvestmentLedgerImportStoredPreview;
    readonly mappingErrors: readonly StatementImportMappingError[];
    readonly rows: readonly InvestmentLedgerImportSessionRow[];
    readonly outcomeReports: readonly InvestmentLedgerImportSessionOutcomeRef[];
    readonly counts: InvestmentLedgerImportSessionCounts;
}

const SESSION_FORMATS: readonly InvestmentLedgerImportSessionFormat[] = [
    'json',
    'csv',
    'statement-csv',
    'statement-xlsx',
];

/** Statement sessions (CSV or .xlsx) preview through the canonical CSV gate. */
function isStatementSessionFormat(format: InvestmentLedgerImportSessionFormat): boolean {
    return format === 'statement-csv' || format === 'statement-xlsx';
}

const ROW_STATES: readonly InvestmentLedgerImportSessionRowState[] = [
    'valid',
    'invalid',
    'duplicate-within-file',
    'duplicate-in-ledger',
    'suspected-duplicate',
    'committed',
    'committed-with-review',
    'skipped-invalid',
    'skipped-duplicate',
    'skipped-suspected-duplicate',
    'skipped-not-approved',
    'already-committed',
];

const ELIGIBLE_STATES: ReadonlySet<InvestmentLedgerImportSessionRowState> = new Set([
    'valid',
    'suspected-duplicate',
    'skipped-suspected-duplicate',
    'skipped-not-approved',
]);

export function createInvestmentLedgerImportSession(
    preview: InvestmentLedgerImportPreview,
    options: {
        readonly sessionId: string;
        readonly format?: InvestmentLedgerImportSessionFormat;
        readonly createdAt: Date;
        readonly mappingErrors?: readonly StatementImportMappingError[];
        readonly sourceRowCount?: number;
    },
): InvestmentLedgerImportSession {
    verifyPreviewChecksum(preview);
    const sessionId = requireNonEmptyString(options.sessionId, 'Import session sessionId');
    const format = options.format ?? preview.format;
    if (!SESSION_FORMATS.includes(format)) {
        throw new RangeError(
            'Import session format must be json, csv, statement-csv or statement-xlsx.',
        );
    }
    if (!isStatementSessionFormat(format) && format !== preview.format) {
        throw new RangeError('Import session format must match the preview format.');
    }
    if (isStatementSessionFormat(format) && preview.format !== 'csv') {
        throw new RangeError('A statement import session requires a canonical csv preview.');
    }
    const createdAt = requireCanonicalTimestamp(options.createdAt, 'Import session createdAt');
    const mappingErrors = options.mappingErrors ?? [];
    if (!isStatementSessionFormat(format) && mappingErrors.length > 0) {
        throw new RangeError('Only a statement import session carries mapping errors.');
    }
    const sourceRowCount = options.sourceRowCount ?? preview.candidateCount + mappingErrors.length;
    if (sourceRowCount !== preview.candidateCount + mappingErrors.length) {
        throw new RangeError(
            'Import session sourceRowCount must equal preview rows plus mapping-error rows.',
        );
    }
    const mappingErrorByIndex = new Map<number, string>();
    for (const error of mappingErrors) {
        if (
            !Number.isSafeInteger(error.index) ||
            error.index < 0 ||
            error.index >= sourceRowCount ||
            mappingErrorByIndex.has(error.index) ||
            typeof error.reason !== 'string' ||
            error.reason.trim().length === 0
        ) {
            throw new RangeError('Import session mapping errors must be unique in-range rows with reasons.');
        }
        mappingErrorByIndex.set(error.index, error.reason);
    }

    const errorByPreviewIndex = new Map(preview.errors.map((error) => [error.index, error.reason]));
    const transactionByPreviewIndex = new Map<number, InvestmentTransaction>();
    let candidatePosition = 0;
    for (let previewIndex = 0; previewIndex < preview.candidateCount; previewIndex += 1) {
        if (errorByPreviewIndex.has(previewIndex)) {continue;}
        const input = preview.candidates[candidatePosition];
        if (input === undefined) {
            throw new RangeError('Import session preview is inconsistent: a valid row has no candidate.');
        }
        candidatePosition += 1;
        transactionByPreviewIndex.set(previewIndex, new InvestmentTransaction(input));
    }

    const rows: InvestmentLedgerImportSessionRow[] = [];
    // Keep-one for within-file hard duplicates (Wave F): the first
    // occurrence of each hard group is the keeper candidate the
    // operator may approve; every later copy stays blocked. Without
    // this both twins were duplicate-within-file and the only path
    // was editing the source file. The keeper is explicit in the
    // preview reason, never a silent choice: unapproving it leaves
    // it eligible for resume, and no copy commits unapproved.
    const keeperSourceIndexByGroup = new Map<number, number>();
    let nextPreviewIndex = 0;
    for (let index = 0; index < sourceRowCount; index += 1) {
        const mappingReason = mappingErrorByIndex.get(index);
        if (mappingReason !== undefined) {
            rows.push({ index, state: 'invalid', reason: investmentLedgerImportSourceRowReason(mappingReason, format, index) });
            continue;
        }
        const previewIndex = nextPreviewIndex;
        nextPreviewIndex += 1;
        const errorReason = errorByPreviewIndex.get(previewIndex);
        if (errorReason !== undefined) {
            rows.push({ index, previewIndex, state: 'invalid', reason: investmentLedgerImportSourceRowReason(errorReason, format, index) });
            continue;
        }
        const transaction = transactionByPreviewIndex.get(previewIndex) as InvestmentTransaction;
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
            const keeperIndex = keeperSourceIndexByGroup.get(groupIndex);
            if (keeperIndex === undefined) {
                keeperSourceIndexByGroup.set(groupIndex, index);
            } else if (keeperIndex !== index) {
                blockedHardWithin ??= group;
            }
        }
        const isKeeper = hardWithinGroups.length > 0 && blockedHardWithin === undefined;
        const suspected = groups.find(
            (group) =>
                (group.classification === 'suspected-identical-fields' ||
                    group.classification === 'suspected-near-duplicate') &&
                // The keeper's within-file twin is the hard duplicate
                // already accounted for; only a suspected match
                // against the existing ledger still needs review.
                !(isKeeper && group.scope === 'within-batch'),
        );
        if (hardExisting !== undefined) {
            rows.push({
                index,
                previewIndex,
                state: 'duplicate-in-ledger',
                reason: hardExisting.reason,
                transactionId,
                fingerprint,
            });
        } else if (blockedHardWithin !== undefined) {
            const keeperIndex = keeperSourceIndexByGroup.get(
                preview.duplicateGroups.indexOf(blockedHardWithin),
            ) as number;
            rows.push({
                index,
                previewIndex,
                state: 'duplicate-within-file',
                reason: `${blockedHardWithin.reason} Row ${String(investmentLedgerImportDisplayRowNumber(format, keeperIndex))} is the first occurrence and the only copy that can be kept; this copy is never committed.`,
                transactionId,
                fingerprint,
            });
        } else if (suspected !== undefined) {
            rows.push({
                index,
                previewIndex,
                state: 'suspected-duplicate',
                reason: isKeeper
                    ? `${suspected.reason} This row is also the first occurrence of a within-file hard duplicate: approving it (with suspected-duplicate review) keeps this one copy and the later duplicate row(s) stay blocked.`
                    : suspected.reason,
                transactionId,
                fingerprint,
            });
        } else {
            rows.push({
                index,
                previewIndex,
                state: 'valid',
                reason: isKeeper
                    ? 'First occurrence of a within-file hard duplicate: approving this row keeps this one copy and the later duplicate row(s) stay blocked. If a later copy is the real event, do not approve this row — correct the file and preview again.'
                    : 'Row is valid and eligible to commit.',
                transactionId,
                fingerprint,
            });
        }
    }

    const session: InvestmentLedgerImportSession = {
        schemaVersion: 1,
        sessionId,
        format,
        sourceName: preview.sourceName,
        createdAt,
        updatedAt: createdAt,
        status: 'previewed',
        sourceRowCount,
        sessionChecksum: computeInvestmentLedgerImportSessionChecksum(preview),
        preview: storePreview(preview),
        mappingErrors: mappingErrors.map((error) => ({ index: error.index, reason: error.reason })),
        rows,
        outcomeReports: [],
        counts: countRows(rows),
    };
    validateInvestmentLedgerImportSession(session);
    return session;
}

/** Rebuild the in-memory preview from its stored form, checksum-verified. */
export function investmentLedgerImportSessionPreview(
    session: InvestmentLedgerImportSession,
): InvestmentLedgerImportPreview {
    validateInvestmentLedgerImportSession(session);
    const preview = unstorePreview(session.preview);
    verifyPreviewChecksum(preview);
    if (computeInvestmentLedgerImportSessionChecksum(preview) !== session.sessionChecksum) {
        throw new RangeError(
            'Import session checksum does not match its stored preview; the session is corrupted and cannot be resumed.',
        );
    }
    return preview;
}

/**
 * Bind a re-uploaded file's fresh preview to an existing session.
 * Identical content (new `parsedAt` notwithstanding) binds; any
 * content change fails closed so the operator starts a new session
 * instead of resuming against a different file.
 */
export function bindReuploadedPreviewToImportSession(
    session: InvestmentLedgerImportSession,
    preview: InvestmentLedgerImportPreview,
): void {
    validateInvestmentLedgerImportSession(session);
    verifyPreviewChecksum(preview);
    if (preview.sourceName !== session.sourceName) {
        throw new RangeError(
            `Re-uploaded file sourceName "${preview.sourceName}" does not match import session source "${session.sourceName}"; start a new import session for a different file.`,
        );
    }
    if (computeInvestmentLedgerImportSessionChecksum(preview) !== session.sessionChecksum) {
        throw new RangeError(
            'Re-uploaded file content does not match the import session checksum; the file changed since the session was created. Start a new import session instead of resuming against changed content.',
        );
    }
}

/**
 * Record one commit/resume outcome report against the session: row
 * states advance to the report's outcomes, the report reference is
 * appended, and status/counts are recomputed. Mapping-error rows are
 * untouched (still `invalid`) and remain in the accounting.
 */
export function applyImportOutcomeReportToSession(
    session: InvestmentLedgerImportSession,
    report: InvestmentLedgerImportOutcomeReport,
    updatedAt: Date,
): InvestmentLedgerImportSession {
    validateInvestmentLedgerImportSession(session);
    validateInvestmentLedgerImportOutcomeReport(report);
    if (report.sessionChecksum !== session.sessionChecksum) {
        throw new RangeError(
            'Import outcome report sessionChecksum does not match the import session; the report belongs to a different import.',
        );
    }
    if (report.candidateCount !== session.preview.candidateCount) {
        throw new RangeError(
            'Import outcome report candidateCount does not match the import session preview.',
        );
    }
    if (
        session.outcomeReports.some(
            (ref) =>
                ref.sessionChecksum === report.sessionChecksum &&
                ref.committedAt === report.committedAt,
        )
    ) {
        throw new RangeError(
            'Import session already records this outcome report; an outcome is recorded once.',
        );
    }
    const outcomeByPreviewIndex = new Map(report.rows.map((row) => [row.index, row]));
    const rows = session.rows.map((row) => {
        if (row.previewIndex === undefined) {return row;}
        const outcome = outcomeByPreviewIndex.get(row.previewIndex);
        if (outcome === undefined) {
            throw new RangeError('Import outcome report does not cover every preview row.');
        }
        return {
            index: row.index,
            previewIndex: row.previewIndex,
            state: outcome.outcome,
            reason: investmentLedgerImportSourceRowReason(outcome.reason, session.format, row.index),
            ...(outcome.transactionId === undefined
                ? {}
                : { transactionId: outcome.transactionId }),
            ...(outcome.fingerprint === undefined ? {} : { fingerprint: outcome.fingerprint }),
        };
    });
    const counts = countRows(rows);
    const next: InvestmentLedgerImportSession = {
        ...session,
        updatedAt: requireCanonicalTimestamp(updatedAt, 'Import session updatedAt'),
        status: counts.remainingEligibleCount > 0 ? 'partially-committed' : 'completed',
        rows,
        outcomeReports: [
            ...session.outcomeReports,
            { sessionChecksum: report.sessionChecksum, committedAt: report.committedAt },
        ],
        counts,
    };
    validateInvestmentLedgerImportSession(next);
    return next;
}

export function validateInvestmentLedgerImportSession(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Import session must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sessionId',
                'format',
                'sourceName',
                'createdAt',
                'updatedAt',
                'status',
                'sourceRowCount',
                'sessionChecksum',
                'preview',
                'mappingErrors',
                'rows',
                'outcomeReports',
                'counts',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(`Import session has unknown field(s): ${unknownKeys.sort().join(', ')}.`);
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Unsupported import session schema version.');
    }
    requireNonEmptyString(value['sessionId'], 'Import session sessionId');
    if (!SESSION_FORMATS.includes(value['format'] as InvestmentLedgerImportSessionFormat)) {
        throw new RangeError(
            'Import session format must be json, csv, statement-csv or statement-xlsx.',
        );
    }
    requireNonEmptyString(value['sourceName'], 'Import session sourceName');
    requireCanonicalTimestampString(value['createdAt'], 'Import session createdAt');
    requireCanonicalTimestampString(value['updatedAt'], 'Import session updatedAt');
    if (!['previewed', 'partially-committed', 'completed'].includes(value['status'] as string)) {
        throw new RangeError('Import session status is unsupported.');
    }
    if (!isNonNegativeInteger(value['sourceRowCount'])) {
        throw new RangeError('Import session sourceRowCount must be a non-negative integer.');
    }
    if (
        typeof value['sessionChecksum'] !== 'string' ||
        !/^[0-9a-f]{8}$/.test(value['sessionChecksum'])
    ) {
        throw new RangeError(
            'Import session sessionChecksum must be an 8-digit lowercase hex checksum.',
        );
    }
    const preview = value['preview'];
    if (!isRecord(preview)) {
        throw new RangeError('Import session preview must be an object.');
    }
    // Rebuilding the preview re-validates every candidate record and
    // the preview checksum; a corrupted stored preview fails here.
    const rebuilt = unstorePreview(preview as unknown as InvestmentLedgerImportStoredPreview);
    verifyPreviewChecksum(rebuilt);
    if (rebuilt.sourceName !== value['sourceName']) {
        throw new RangeError('Import session sourceName must match its stored preview sourceName.');
    }
    if (
        computeInvestmentLedgerImportSessionChecksum(rebuilt) !== value['sessionChecksum']
    ) {
        throw new RangeError(
            'Import session checksum does not match its stored preview; the session is corrupted.',
        );
    }
    const mappingErrors = value['mappingErrors'];
    if (!Array.isArray(mappingErrors)) {
        throw new RangeError('Import session mappingErrors must be an array.');
    }
    const sourceRowCount = value['sourceRowCount'];
    if (sourceRowCount !== rebuilt.candidateCount + mappingErrors.length) {
        throw new RangeError(
            'Import session sourceRowCount must equal preview rows plus mapping-error rows.',
        );
    }
    const mappingIndexes = new Set<number>();
    for (const error of mappingErrors as readonly unknown[]) {
        if (
            !isRecord(error) ||
            !isNonNegativeInteger(error['index']) ||
            (error['index']) >= sourceRowCount ||
            mappingIndexes.has(error['index']) ||
            typeof error['reason'] !== 'string' ||
            (error['reason']).trim().length === 0
        ) {
            throw new RangeError('Import session mapping errors must be unique in-range rows with reasons.');
        }
        mappingIndexes.add(error['index']);
    }
    const rows = value['rows'];
    if (!Array.isArray(rows) || rows.length !== sourceRowCount) {
        throw new RangeError('Import session rows must cover every source row exactly once.');
    }
    const previewIndexes = new Set<number>();
    for (const [position, rawRow] of (rows as readonly unknown[]).entries()) {
        if (!isRecord(rawRow)) {
            throw new RangeError('Import session row must be an object.');
        }
        if (rawRow['index'] !== position) {
            throw new RangeError('Import session rows must be in source order without gaps.');
        }
        if (!ROW_STATES.includes(rawRow['state'] as InvestmentLedgerImportSessionRowState)) {
            throw new RangeError('Import session row has an unsupported state.');
        }
        if (typeof rawRow['reason'] !== 'string' || (rawRow['reason']).trim().length === 0) {
            throw new RangeError('Import session row requires a non-empty reason.');
        }
        const isMappingRow = mappingIndexes.has(position);
        if (isMappingRow) {
            if (rawRow['previewIndex'] !== undefined || rawRow['state'] !== 'invalid') {
                throw new RangeError(
                    'Import session mapping-error rows carry no preview index and stay invalid.',
                );
            }
        } else {
            if (
                !isNonNegativeInteger(rawRow['previewIndex']) ||
                (rawRow['previewIndex']) >= rebuilt.candidateCount ||
                previewIndexes.has(rawRow['previewIndex'])
            ) {
                throw new RangeError(
                    'Import session rows must reference each preview row exactly once.',
                );
            }
            previewIndexes.add(rawRow['previewIndex']);
        }
        const hasIdentity =
            typeof rawRow['transactionId'] === 'string' &&
            (rawRow['transactionId']).trim().length > 0 &&
            typeof rawRow['fingerprint'] === 'string' &&
            (rawRow['fingerprint']).length > 0;
        if (
            (rawRow['state'] === 'invalid' || rawRow['state'] === 'skipped-invalid') &&
            (rawRow['transactionId'] !== undefined || rawRow['fingerprint'] !== undefined)
        ) {
            throw new RangeError('Import session invalid rows carry no transaction identity.');
        }
        if (
            rawRow['state'] !== 'invalid' &&
            rawRow['state'] !== 'skipped-invalid' &&
            !hasIdentity
        ) {
            throw new RangeError(
                'Import session row requires transactionId and fingerprint unless invalid.',
            );
        }
    }
    if (previewIndexes.size !== rebuilt.candidateCount) {
        throw new RangeError('Import session rows must reference each preview row exactly once.');
    }
    const outcomeReports = value['outcomeReports'];
    if (!Array.isArray(outcomeReports)) {
        throw new RangeError('Import session outcomeReports must be an array.');
    }
    const seenRefs = new Set<string>();
    for (const ref of outcomeReports as readonly unknown[]) {
        if (
            !isRecord(ref) ||
            ref['sessionChecksum'] !== value['sessionChecksum']
        ) {
            throw new RangeError(
                'Import session outcome report references must carry the session checksum.',
            );
        }
        requireCanonicalTimestampString(ref['committedAt'], 'Import session outcome committedAt');
        const key = JSON.stringify([ref['sessionChecksum'], ref['committedAt']]);
        if (seenRefs.has(key)) {
            throw new RangeError('Import session records an outcome report more than once.');
        }
        seenRefs.add(key);
    }
    const expectedCounts = countRows(rows as InvestmentLedgerImportSessionRow[]);
    const counts = value['counts'];
    if (!isRecord(counts)) {
        throw new RangeError('Import session counts must be an object.');
    }
    for (const [key, expected] of Object.entries(expectedCounts)) {
        if (counts[key] !== expected) {
            throw new RangeError(`Import session counts.${key} does not match its rows.`);
        }
    }
    const expectedStatus =
        outcomeReports.length === 0
            ? 'previewed'
            : expectedCounts.remainingEligibleCount > 0
              ? 'partially-committed'
              : 'completed';
    if (value['status'] !== expectedStatus) {
        throw new RangeError('Import session status does not match its rows and outcome reports.');
    }
}

export function validateInvestmentLedgerImportSessionCollection(value: unknown): void {
    if (!Array.isArray(value)) {
        throw new RangeError('Import session collection must be an array.');
    }
    const seen = new Set<string>();
    for (const session of value as readonly unknown[]) {
        validateInvestmentLedgerImportSession(session);
        const sessionId = (session as InvestmentLedgerImportSession).sessionId;
        if (seen.has(sessionId)) {
            throw new RangeError(`Import session collection contains duplicate session "${sessionId}".`);
        }
        seen.add(sessionId);
    }
}

/**
 * Rewrite a reason's leading display-row number to this session's
 * source row. Preview/outcome reasons are numbered by preview
 * position; for statement imports mapping-error rows shift that
 * position away from the source file, so the stored session reason
 * is re-based on the source index (header counts as row 1 for CSV
 * formats). Reasons without a leading row number pass through.
 */
export function investmentLedgerImportSourceRowReason(
    reason: string,
    format: InvestmentLedgerImportSessionFormat,
    sourceRowIndex: number,
): string {
    return reason.replace(
        /^Row \d+(?=:| was)/u,
        `Row ${String(investmentLedgerImportDisplayRowNumber(format, sourceRowIndex))}`,
    );
}

function countRows(
    rows: readonly InvestmentLedgerImportSessionRow[],
): InvestmentLedgerImportSessionCounts {
    const count = (states: readonly InvestmentLedgerImportSessionRowState[]): number =>
        rows.filter((row) => states.includes(row.state)).length;
    return {
        totalRows: rows.length,
        validCount: count(['valid']),
        invalidCount: count(['invalid']),
        duplicateCount: count(['duplicate-within-file', 'duplicate-in-ledger']),
        suspectedCount: count(['suspected-duplicate']),
        committedCount: count(['committed']),
        committedWithReviewCount: count(['committed-with-review']),
        alreadyCommittedCount: count(['already-committed']),
        skippedInvalidCount: count(['skipped-invalid']),
        skippedDuplicateCount: count(['skipped-duplicate']),
        skippedSuspectedCount: count(['skipped-suspected-duplicate']),
        skippedNotApprovedCount: count(['skipped-not-approved']),
        remainingEligibleCount: rows.filter((row) => ELIGIBLE_STATES.has(row.state)).length,
    };
}

function storePreview(
    preview: InvestmentLedgerImportPreview,
): InvestmentLedgerImportStoredPreview {
    return {
        format: preview.format,
        sourceName: preview.sourceName,
        parsedAt: preview.parsedAt,
        candidateCount: preview.candidateCount,
        validCount: preview.validCount,
        errorCount: preview.errorCount,
        candidates: preview.candidates.map((input) =>
            transactionToRecord(new InvestmentTransaction(input)),
        ),
        errors: preview.errors.map((error) => ({ index: error.index, reason: error.reason })),
        duplicateGroups: preview.duplicateGroups.map((group) => ({
            scope: group.scope,
            classification: group.classification,
            reason: group.reason,
            fingerprint: group.fingerprint,
            transactionIds: [...group.transactionIds],
            transactionCount: group.transactionCount,
        })),
        duplicateGroupCount: preview.duplicateGroupCount,
        duplicateCandidateCount: preview.duplicateCandidateCount,
        previewChecksum: preview.previewChecksum,
    };
}

function unstorePreview(
    stored: InvestmentLedgerImportStoredPreview,
): InvestmentLedgerImportPreview {
    const raw: unknown = stored;
    if (
        !isRecord(raw) ||
        (raw['format'] !== 'json' && raw['format'] !== 'csv') ||
        !Array.isArray(raw['candidates']) ||
        !Array.isArray(raw['errors']) ||
        !Array.isArray(raw['duplicateGroups'])
    ) {
        throw new RangeError('Import session stored preview is malformed.');
    }
    return {
        format: stored.format,
        sourceName: stored.sourceName,
        parsedAt: stored.parsedAt,
        candidateCount: stored.candidateCount,
        validCount: stored.validCount,
        errorCount: stored.errorCount,
        candidates: stored.candidates.map((record) => recordToInput(record)),
        errors: stored.errors,
        duplicateGroups: stored.duplicateGroups,
        duplicateGroupCount: stored.duplicateGroupCount,
        duplicateCandidateCount: stored.duplicateCandidateCount,
        previewChecksum: stored.previewChecksum,
    };
}

function transactionToRecord(
    transaction: InvestmentTransaction,
): InvestmentLedgerTransactionRecord {
    return {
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
            : { unitPricePaise: moneyToPaise(transaction.unitPrice, 'unit price') }),
        cashAmountPaise: moneyToPaise(transaction.cashAmount, 'cash amount'),
        currency: transaction.cashAmount.currency,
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
        // The correction link is part of the event: dropping it here
        // made a negative amount correction un-rebuildable (its sign
        // is only valid as a correction) and silently severed the
        // link to its basis transaction.
        ...(transaction.correctionOfTransactionId === undefined
            ? {}
            : { correctionOfTransactionId: transaction.correctionOfTransactionId }),
    };
}

const STORED_CANDIDATE_KEYS: readonly string[] = [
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

function recordToInput(record: InvestmentLedgerTransactionRecord): InvestmentTransactionInput {
    if (!isRecord(record)) {
        throw new RangeError('Import session stored candidate must be an object.');
    }
    // Fail closed on a stored record carrying fields this build does
    // not understand: silently dropping one could sever a correction
    // link or provenance the checksum was computed over.
    const unknownKeys = Object.keys(record).filter(
        (key) => !STORED_CANDIDATE_KEYS.includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Import session stored candidate has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (record.provenanceSource === undefined && record.provenanceSourceId !== undefined) {
        throw new RangeError(
            'Import session stored candidate provenanceSourceId requires a provenanceSource.',
        );
    }
    if (
        record.correctionOfTransactionId !== undefined &&
        (typeof record.correctionOfTransactionId !== 'string' ||
            record.correctionOfTransactionId.trim().length === 0)
    ) {
        throw new RangeError(
            'Import session stored candidate correctionOfTransactionId must be a non-empty string when provided.',
        );
    }
    const currency = record.currency;
    return {
        id: Identifier.create(requireNonEmptyString(record.id, 'Import session candidate id')),
        accountId: record.accountId,
        instrumentId: record.instrumentId,
        type: record.type,
        cashAmount: new Money(record.cashAmountPaise / 100, currency),
        date: new Date(record.date),
        recordedAt: new Date(record.recordedAt),
        ...(record.cashAccountId === undefined ? {} : { cashAccountId: record.cashAccountId }),
        ...(record.cashAccountLinkedAt === undefined
            ? {}
            : { cashAccountLinkedAt: new Date(record.cashAccountLinkedAt) }),
        ...(record.quantity === undefined ? {} : { quantity: record.quantity }),
        ...(record.unitPricePaise === undefined
            ? {}
            : { unitPrice: new Money(record.unitPricePaise / 100, currency) }),
        ...(record.externalReference === undefined
            ? {}
            : { externalReference: record.externalReference }),
        ...(record.notes === undefined ? {} : { notes: record.notes }),
        ...(record.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: record.destinationAccountId }),
        ...(record.provenanceSource === undefined
            ? {}
            : {
                  provenance: {
                      source: record.provenanceSource,
                      ...(record.provenanceSourceId === undefined
                          ? {}
                          : { sourceId: record.provenanceSourceId }),
                  },
              }),
        ...(record.correctionOfTransactionId === undefined
            ? {}
            : { correctionOfTransactionId: record.correctionOfTransactionId }),
    };
}

function moneyToPaise(money: Money, label: string): number {
    const paise = money.amount * 100;
    const rounded = Math.round(paise);
    if (!Number.isSafeInteger(rounded) || Math.abs(paise - rounded) > 1e-6) {
        throw new RangeError(
            `Import session candidate ${label} is not a whole number of paise and cannot be stored exactly.`,
        );
    }
    return rounded;
}

function matchingDuplicateGroups(
    preview: InvestmentLedgerImportPreview,
    transaction: InvestmentTransaction,
): readonly InvestmentLedgerImportDuplicateGroup[] {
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

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: Date, label: string): string {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value.toISOString();
}

function requireCanonicalTimestampString(value: unknown, label: string): void {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
