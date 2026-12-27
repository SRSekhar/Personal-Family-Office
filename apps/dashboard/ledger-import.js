/**
 * Ledger import workspace helpers (Mission 9, sequence 2b).
 *
 * Pure projections over the persisted import-session records the
 * server returns (`/api/v1/ledger/import-sessions`). No financial
 * logic lives here: preview, duplicate classification, partial
 * commit and resume all happen server-side in the domain models;
 * these helpers only label, count and format what the server
 * already decided, so the dashboard never re-implements import
 * rules in JavaScript.
 */

export const LEDGER_IMPORT_SESSIONS_STORAGE_KEY =
    'pfo-os.investment-ledger-import-sessions.v1';
export const LEDGER_IMPORT_OUTCOMES_STORAGE_KEY =
    'pfo-os.investment-ledger-import-outcomes.v1';
export const LEDGER_TRANSACTIONS_STORAGE_KEY =
    'pfo-os.investment-transactions.v1';

/** Canonical ledger CSV header prefix (models INVESTMENT_LEDGER_CSV_COLUMNS). */
const CANONICAL_CSV_HEADER_PREFIX = 'id,accountId,instrumentId,type,date,recordedAt,';

/**
 * Identify an import file's format from its name and first content.
 * Returns 'json' | 'csv' | 'statement-csv' | 'statement-xlsx' | null
 * (unrecognised — the user picks explicitly; nothing is guessed
 * silently). A workbook is identified by its .xlsx name: its binary
 * content is never decoded as text here, and the server reader
 * refuses anything that is not a readable .xlsx workbook, so a
 * renamed text file fails closed at preview instead of importing.
 */
export function detectLedgerImportFormat(fileName, content) {
    const name = String(fileName ?? '').toLowerCase();
    if (name.endsWith('.xlsx')) {
        return 'statement-xlsx';
    }
    const text = String(content ?? '').replace(/^\uFEFF/u, '');
    const firstLine = text.split(/\r?\n/u, 1)[0] ?? '';
    if (name.endsWith('.json') || firstLine.trimStart().startsWith('{')) {
        return 'json';
    }
    if (firstLine.startsWith(CANONICAL_CSV_HEADER_PREFIX)) {
        return 'csv';
    }
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
        return 'statement-csv';
    }
    return null;
}

/** Statement formats preview through an import template mapping. */
export function isStatementLedgerImportFormat(format) {
    return format === 'statement-csv' || format === 'statement-xlsx';
}

/**
 * Canonical base64 for a workbook's bytes — the JSON transport the
 * server decodes strictly before the models SheetJS reader sees it.
 * Chunked so a 10 MiB workbook never builds one giant argument list.
 */
export function encodeLedgerImportWorkbookBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
}

export const LEDGER_IMPORT_ROW_STATE_LABELS = {
    valid: 'Valid',
    invalid: 'Invalid',
    'duplicate-within-file': 'Duplicate within file',
    'duplicate-in-ledger': 'Duplicate already in ledger',
    'suspected-duplicate': 'Suspected duplicate — review',
    committed: 'Committed',
    'committed-with-review': 'Committed after review',
    'skipped-invalid': 'Skipped — invalid',
    'skipped-duplicate': 'Skipped — duplicate',
    'skipped-suspected-duplicate': 'Skipped — suspected duplicate',
    'skipped-not-approved': 'Skipped — not approved',
    'already-committed': 'Already committed',
};

/** Row states a commit/resume can still act on (mirrors the domain set). */
const ELIGIBLE_STATES = new Set([
    'valid',
    'suspected-duplicate',
    'skipped-suspected-duplicate',
    'skipped-not-approved',
]);

/**
 * Display row number shared by the UI column, reason text and the
 * file (mirrors models investmentLedgerImportDisplayRowNumber):
 * CSV/statement (including .xlsx, whose header is spreadsheet
 * row 1) count the header as row 1, so the first data row is
 * row 2; JSON's first transaction is row 1.
 */
export function ledgerImportDisplayRowNumber(format, sourceRowIndex) {
    return format === 'json' ? sourceRowIndex + 1 : sourceRowIndex + 2;
}

/**
 * Correction-editor binding (Wave F): file content held for editing
 * is bound to the exact session it was previewed/loaded for, so
 * inspecting another session can never present one file's content
 * under another session's source name and format. A binding matches
 * only its own session; anything else must load the original file
 * for that session first (the restart path).
 */
export function createLedgerImportCorrectionBinding(session, content, templateId) {
    return Object.freeze({
        sessionId: session.sessionId,
        sourceName: session.sourceName,
        format: session.format,
        content,
        ...(templateId === undefined ? {} : { templateId }),
    });
}

export function ledgerImportCorrectionBindingForSession(binding, session) {
    if (binding === null || binding === undefined || session === null || session === undefined) {
        return null;
    }
    return binding.sessionId === session.sessionId
        && binding.sourceName === session.sourceName
        && binding.format === session.format
        ? binding
        : null;
}

export function ledgerImportRowEligible(row) {
    return ELIGIBLE_STATES.has(row.state);
}

export function ledgerImportRowNeedsReview(row) {
    return row.state === 'suspected-duplicate'
        || row.state === 'skipped-suspected-duplicate';
}

/** One-line preview/history summary from a session counts record. */
export function ledgerImportCountsLine(counts) {
    return `${counts.totalRows} row(s): ${counts.validCount} valid · `
        + `${counts.invalidCount} invalid · ${counts.duplicateCount} duplicate · `
        + `${counts.suspectedCount} suspected · ${counts.committedCount} committed · `
        + `${counts.remainingEligibleCount} remaining eligible`;
}

/** Explicit outcome-report lines; every submitted row is accounted for. */
export function ledgerImportOutcomeLines(report) {
    return [
        `Committed: ${report.committedCount}`,
        `Committed after review: ${report.committedWithReviewCount}`,
        `Already committed: ${report.alreadyCommittedCount}`,
        `Skipped invalid: ${report.skippedInvalidCount}`,
        `Skipped duplicate: ${report.skippedDuplicateCount}`,
        `Skipped suspected duplicate: ${report.skippedSuspectedCount}`,
        `Skipped not approved: ${report.skippedNotApprovedCount ?? 0}`,
    ];
}

/**
 * Candidate detail for one session row, from the stored preview.
 * Mapping-error rows have no previewIndex and therefore no
 * candidate — the reason on the row is the whole story.
 */
export function ledgerImportRowCandidate(session, row) {
    if (row.previewIndex === undefined) return null;
    const errorIndexes = new Set(session.preview.errors.map((error) => error.index));
    let position = -1;
    for (let index = 0; index <= row.previewIndex; index += 1) {
        if (!errorIndexes.has(index)) position += 1;
    }
    if (errorIndexes.has(row.previewIndex)) return null;
    return session.preview.candidates[position] ?? null;
}

/** Display detail for a candidate record; paise shown exactly. */
export function ledgerImportCandidateDetail(candidate) {
    if (candidate === null) return '—';
    const parts = [
        candidate.id,
        candidate.type,
        candidate.accountId,
        candidate.instrumentId,
        String(candidate.date).slice(0, 10),
    ];
    if (candidate.quantity !== undefined) parts.push(`qty ${candidate.quantity}`);
    if (candidate.unitPricePaise !== undefined) {
        parts.push(`unit ${(candidate.unitPricePaise / 100).toFixed(2)} ${candidate.currency}`);
    }
    parts.push(`cash ${(candidate.cashAmountPaise / 100).toFixed(2)} ${candidate.currency}`);
    if (candidate.externalReference !== undefined) {
        parts.push(`ref ${candidate.externalReference}`);
    }
    return parts.join(' · ');
}

/** History-table projection of a session summary. */
export function ledgerImportHistoryRow(summary) {
    return {
        sessionId: summary.sessionId,
        sourceName: summary.sourceName,
        format: summary.format,
        status: summary.status,
        createdAt: summary.createdAt,
        updatedAt: summary.updatedAt,
        totalRows: summary.counts.totalRows,
        committedRows: summary.counts.committedCount
            + summary.counts.committedWithReviewCount,
        rejectedRows: summary.counts.invalidCount
            + summary.counts.skippedInvalidCount,
        duplicateRows: summary.counts.duplicateCount,
        remainingEligibleCount: summary.counts.remainingEligibleCount,
        resumable: summary.resumable === true,
        outcomeReportCount: summary.outcomeReportCount,
    };
}

/**
 * Ledger records present in the browser mirror but absent from the
 * server workspace payload. The server is the import authority: it
 * classifies duplicates against the payload ledger only, so a
 * mirror that is ahead of SQLite (ledger edited or seeded locally,
 * never saved) would silently misclassify duplicates of unsaved
 * transactions as valid. Callers must fail closed and ask for a
 * workspace save first. Returns missing ids per collection.
 */
export function ledgerImportMirrorAheadOfServer(mirror, payload) {
    const missing = {};
    for (const collection of [
        'investmentAccounts',
        'investmentInstruments',
        'investmentTransactions',
    ]) {
        const serverIds = new Set(
            (Array.isArray(payload?.[collection]) ? payload[collection] : [])
                .map((record) => record?.id),
        );
        missing[collection] = (Array.isArray(mirror?.[collection])
            ? mirror[collection]
            : [])
            .map((record) => record?.id)
            .filter((id) => typeof id === 'string' && !serverIds.has(id));
    }
    return missing;
}

export function ledgerImportMirrorAheadCount(missing) {
    return Object.values(missing).reduce((total, ids) => total + ids.length, 0);
}

/**
 * Import-status report aggregation (Mission 9, sequence 6/7):
 * totals across every recorded import session, derived only from
 * the server session summaries — no figure is invented, and an
 * empty history reports explicit zeroes with `hasSessions: false`
 * so the view can say "no sessions yet" instead of showing a
 * misleading all-zero report as if imports had run.
 */
export function ledgerImportStatusReport(summaries) {
    const byStatus = {};
    const byFormat = {};
    let totalRows = 0;
    let committedRows = 0;
    let rejectedRows = 0;
    let duplicateRows = 0;
    let remainingEligibleRows = 0;
    let resumableSessions = 0;
    let outcomeReports = 0;
    for (const summary of summaries) {
        const row = ledgerImportHistoryRow(summary);
        byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
        byFormat[row.format] = (byFormat[row.format] ?? 0) + 1;
        totalRows += row.totalRows;
        committedRows += row.committedRows;
        rejectedRows += row.rejectedRows;
        duplicateRows += row.duplicateRows;
        remainingEligibleRows += row.remainingEligibleCount;
        if (row.resumable) resumableSessions += 1;
        outcomeReports += row.outcomeReportCount;
    }
    return {
        hasSessions: summaries.length > 0,
        sessionCount: summaries.length,
        byStatus,
        byFormat,
        totalRows,
        committedRows,
        rejectedRows,
        duplicateRows,
        remainingEligibleRows,
        resumableSessions,
        outcomeReports,
    };
}

/** Operator-language lines for the import-status report. */
export function ledgerImportStatusReportLines(report) {
    if (!report.hasSessions) {
        return ['No import sessions recorded yet — import status is unavailable, not zero.'];
    }
    const breakdown = (counts) => Object.entries(counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, count]) => `${key}: ${count}`)
        .join(' · ');
    return [
        `${report.sessionCount} session(s) · by status — ${breakdown(report.byStatus)}`,
        `By format — ${breakdown(report.byFormat)}`,
        `${report.totalRows} row(s) submitted · ${report.committedRows} committed · `
            + `${report.rejectedRows} rejected · ${report.duplicateRows} duplicate`,
        `${report.resumableSessions} resumable session(s) · `
            + `${report.remainingEligibleRows} row(s) still eligible to resume · `
            + `${report.outcomeReports} outcome report(s) recorded`,
    ];
}
