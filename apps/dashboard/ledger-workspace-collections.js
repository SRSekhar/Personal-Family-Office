import { validateLedgerCorrectionProposalLogData } from './ledger-correction-proposals.js';
import { validateLedgerReconciliationFindingsLogData } from './ledger-reconciliation-findings-log.js';

export const LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY = 'pfo-ledger-' + 'correction-proposals-v1';
export const LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY = 'pfo-os.ledger-reconciliation-findings-log.v1';
export const INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY = 'pfo-os.investment-ledger-import-outcomes.v1';
export const INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY = 'pfo-os.investment-ledger-import-sessions.v1';

const ROW_OUTCOMES = [
    'committed',
    'committed-with-review',
    'skipped-invalid',
    'skipped-duplicate',
    'skipped-suspected-duplicate',
    'skipped-not-approved',
    'already-committed',
];

const SESSION_ROW_STATES = [
    'valid',
    'invalid',
    'duplicate-within-file',
    'duplicate-in-ledger',
    'suspected-duplicate',
    ...ROW_OUTCOMES,
];

function parseStoredJson(storage, key, label) {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    try {
        return JSON.parse(raw);
    } catch (error) {
        throw new Error(label + ' storage is not valid JSON.', { cause: error });
    }
}

function validateOutcomeReport(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Investment ledger import outcome report must be an object.');
    }
    if (value.schemaVersion !== 1) throw new Error('Unsupported investment ledger import outcome report schema version.');
    if (value.format !== 'json' && value.format !== 'csv') throw new Error('Investment ledger import outcome report format must be json or csv.');
    if (typeof value.sourceName !== 'string' || value.sourceName.trim() === '') throw new Error('Investment ledger import outcome report requires a sourceName.');
    const canonicalTimestamp = (timestamp, label) => {
        if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp) {
            throw new Error(label + ' must be a canonical ISO-8601 UTC timestamp.');
        }
    };
    canonicalTimestamp(value.parsedAt, 'Investment ledger import outcome parsedAt');
    canonicalTimestamp(value.committedAt, 'Investment ledger import outcome committedAt');
    if (!Number.isSafeInteger(value.candidateCount) || value.candidateCount < 0) throw new Error('Investment ledger import outcome candidateCount must be a non-negative integer.');
    if (!Array.isArray(value.rows) || value.rows.length !== value.candidateCount) throw new Error('Investment ledger import outcome rows must cover every submitted row exactly once.');
    const counts = {
        committedCount: 0,
        committedWithReviewCount: 0,
        skippedInvalidCount: 0,
        skippedDuplicateCount: 0,
        skippedSuspectedCount: 0,
        skippedNotApprovedCount: 0,
        alreadyCommittedCount: 0,
    };
    value.rows.forEach((row, index) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) throw new Error('Investment ledger import outcome row must be an object.');
        if (row.index !== index) throw new Error('Investment ledger import outcome rows must be in submitted order without gaps.');
        if (!ROW_OUTCOMES.includes(row.outcome)) throw new Error('Investment ledger import outcome row has an unsupported outcome.');
        if (typeof row.reason !== 'string' || row.reason.trim() === '') throw new Error('Investment ledger import outcome row requires a non-empty reason.');
        const hasIdentity = typeof row.transactionId === 'string' && row.transactionId.trim() !== ''
            && typeof row.fingerprint === 'string' && row.fingerprint.length > 0;
        if (row.outcome === 'skipped-invalid') {
            if (row.transactionId !== undefined || row.fingerprint !== undefined) throw new Error('Skipped-invalid import rows cannot carry transaction identity.');
            counts.skippedInvalidCount += 1;
        } else {
            if (!hasIdentity) throw new Error('Investment ledger import outcome row requires transactionId and fingerprint unless skipped as invalid.');
            if (row.outcome === 'committed') counts.committedCount += 1;
            else if (row.outcome === 'committed-with-review') counts.committedWithReviewCount += 1;
            else if (row.outcome === 'skipped-duplicate') counts.skippedDuplicateCount += 1;
            else if (row.outcome === 'skipped-suspected-duplicate') counts.skippedSuspectedCount += 1;
            else if (row.outcome === 'skipped-not-approved') counts.skippedNotApprovedCount += 1;
            else counts.alreadyCommittedCount += 1;
        }
    });
    for (const [key, expected] of Object.entries(counts)) {
        // Reports persisted before partial approval existed omit
        // skippedNotApprovedCount; absent means zero.
        const actual = key === 'skippedNotApprovedCount' ? (value[key] ?? 0) : value[key];
        if (actual !== expected) throw new Error('Investment ledger import outcome ' + key + ' does not match its rows.');
    }
    if (typeof value.sessionChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(value.sessionChecksum)) {
        throw new Error('Investment ledger import outcome sessionChecksum must be an 8-digit lowercase hex checksum.');
    }
    if (value.reviewedBy !== undefined && (typeof value.reviewedBy !== 'string' || value.reviewedBy.trim() === '')) {
        throw new Error('Investment ledger import outcome reviewedBy must be a non-empty string when present.');
    }
    return value;
}

function validateImportSession(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Investment ledger import session must be an object.');
    }
    if (value.schemaVersion !== 1) throw new Error('Unsupported investment ledger import session schema version.');
    if (typeof value.sessionId !== 'string' || value.sessionId.trim() === '') throw new Error('Investment ledger import session requires a sessionId.');
    if (!['json', 'csv', 'statement-csv'].includes(value.format)) throw new Error('Investment ledger import session format must be json, csv or statement-csv.');
    if (typeof value.sourceName !== 'string' || value.sourceName.trim() === '') throw new Error('Investment ledger import session requires a sourceName.');
    const canonicalTimestamp = (timestamp, label) => {
        if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp) {
            throw new Error(label + ' must be a canonical ISO-8601 UTC timestamp.');
        }
    };
    canonicalTimestamp(value.createdAt, 'Investment ledger import session createdAt');
    canonicalTimestamp(value.updatedAt, 'Investment ledger import session updatedAt');
    if (!['previewed', 'partially-committed', 'completed'].includes(value.status)) throw new Error('Investment ledger import session status is unsupported.');
    if (!Number.isSafeInteger(value.sourceRowCount) || value.sourceRowCount < 0) throw new Error('Investment ledger import session sourceRowCount must be a non-negative integer.');
    if (typeof value.sessionChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(value.sessionChecksum)) {
        throw new Error('Investment ledger import session sessionChecksum must be an 8-digit lowercase hex checksum.');
    }
    const preview = value.preview;
    if (preview === null || typeof preview !== 'object' || Array.isArray(preview)) throw new Error('Investment ledger import session preview must be an object.');
    if (preview.sourceName !== value.sourceName) throw new Error('Investment ledger import session sourceName must match its stored preview sourceName.');
    if (!Number.isSafeInteger(preview.candidateCount) || preview.candidateCount < 0
        || !Array.isArray(preview.candidates) || preview.candidates.length !== preview.validCount
        || !Array.isArray(preview.errors) || preview.errors.length !== preview.errorCount
        || preview.candidateCount !== preview.validCount + preview.errorCount
        || !Array.isArray(preview.duplicateGroups) || preview.duplicateGroups.length !== preview.duplicateGroupCount
        || typeof preview.previewChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(preview.previewChecksum)) {
        throw new Error('Investment ledger import session stored preview counts do not match its content.');
    }
    if (!Array.isArray(value.mappingErrors)) throw new Error('Investment ledger import session mappingErrors must be an array.');
    if (value.sourceRowCount !== preview.candidateCount + value.mappingErrors.length) {
        throw new Error('Investment ledger import session sourceRowCount must equal preview rows plus mapping-error rows.');
    }
    const mappingIndexes = new Set();
    for (const error of value.mappingErrors) {
        if (error === null || typeof error !== 'object' || !Number.isSafeInteger(error.index)
            || error.index < 0 || error.index >= value.sourceRowCount || mappingIndexes.has(error.index)
            || typeof error.reason !== 'string' || error.reason.trim() === '') {
            throw new Error('Investment ledger import session mapping errors must be unique in-range rows with reasons.');
        }
        mappingIndexes.add(error.index);
    }
    if (!Array.isArray(value.rows) || value.rows.length !== value.sourceRowCount) {
        throw new Error('Investment ledger import session rows must cover every source row exactly once.');
    }
    const previewIndexes = new Set();
    const counts = {
        totalRows: value.rows.length, validCount: 0, invalidCount: 0, duplicateCount: 0,
        suspectedCount: 0, committedCount: 0, committedWithReviewCount: 0,
        alreadyCommittedCount: 0, skippedInvalidCount: 0, skippedDuplicateCount: 0,
        skippedSuspectedCount: 0, skippedNotApprovedCount: 0, remainingEligibleCount: 0,
    };
    value.rows.forEach((row, index) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) throw new Error('Investment ledger import session row must be an object.');
        if (row.index !== index) throw new Error('Investment ledger import session rows must be in source order without gaps.');
        if (!SESSION_ROW_STATES.includes(row.state)) throw new Error('Investment ledger import session row has an unsupported state.');
        if (typeof row.reason !== 'string' || row.reason.trim() === '') throw new Error('Investment ledger import session row requires a non-empty reason.');
        if (mappingIndexes.has(index)) {
            if (row.previewIndex !== undefined || row.state !== 'invalid') {
                throw new Error('Investment ledger import session mapping-error rows carry no preview index and stay invalid.');
            }
        } else {
            if (!Number.isSafeInteger(row.previewIndex) || row.previewIndex < 0
                || row.previewIndex >= preview.candidateCount || previewIndexes.has(row.previewIndex)) {
                throw new Error('Investment ledger import session rows must reference each preview row exactly once.');
            }
            previewIndexes.add(row.previewIndex);
        }
        const hasIdentity = typeof row.transactionId === 'string' && row.transactionId.trim() !== ''
            && typeof row.fingerprint === 'string' && row.fingerprint.length > 0;
        if ((row.state === 'invalid' || row.state === 'skipped-invalid')
            && (row.transactionId !== undefined || row.fingerprint !== undefined)) {
            throw new Error('Investment ledger import session invalid rows carry no transaction identity.');
        }
        if (row.state !== 'invalid' && row.state !== 'skipped-invalid' && !hasIdentity) {
            throw new Error('Investment ledger import session row requires transactionId and fingerprint unless invalid.');
        }
        if (row.state === 'valid') counts.validCount += 1;
        else if (row.state === 'invalid') counts.invalidCount += 1;
        else if (row.state === 'duplicate-within-file' || row.state === 'duplicate-in-ledger') counts.duplicateCount += 1;
        else if (row.state === 'suspected-duplicate') counts.suspectedCount += 1;
        else if (row.state === 'committed') counts.committedCount += 1;
        else if (row.state === 'committed-with-review') counts.committedWithReviewCount += 1;
        else if (row.state === 'already-committed') counts.alreadyCommittedCount += 1;
        else if (row.state === 'skipped-invalid') counts.skippedInvalidCount += 1;
        else if (row.state === 'skipped-duplicate') counts.skippedDuplicateCount += 1;
        else if (row.state === 'skipped-suspected-duplicate') counts.skippedSuspectedCount += 1;
        else if (row.state === 'skipped-not-approved') counts.skippedNotApprovedCount += 1;
        if (['valid', 'suspected-duplicate', 'skipped-suspected-duplicate', 'skipped-not-approved'].includes(row.state)) {
            counts.remainingEligibleCount += 1;
        }
    });
    if (previewIndexes.size !== preview.candidateCount) {
        throw new Error('Investment ledger import session rows must reference each preview row exactly once.');
    }
    if (!Array.isArray(value.outcomeReports)) throw new Error('Investment ledger import session outcomeReports must be an array.');
    const seenRefs = new Set();
    for (const ref of value.outcomeReports) {
        if (ref === null || typeof ref !== 'object' || ref.sessionChecksum !== value.sessionChecksum) {
            throw new Error('Investment ledger import session outcome report references must carry the session checksum.');
        }
        canonicalTimestamp(ref.committedAt, 'Investment ledger import session outcome committedAt');
        const key = JSON.stringify([ref.sessionChecksum, ref.committedAt]);
        if (seenRefs.has(key)) throw new Error('Investment ledger import session records an outcome report more than once.');
        seenRefs.add(key);
    }
    if (value.counts === null || typeof value.counts !== 'object' || Array.isArray(value.counts)) {
        throw new Error('Investment ledger import session counts must be an object.');
    }
    for (const [key, expected] of Object.entries(counts)) {
        if (value.counts[key] !== expected) throw new Error('Investment ledger import session counts.' + key + ' does not match its rows.');
    }
    const expectedStatus = value.outcomeReports.length === 0 ? 'previewed'
        : counts.remainingEligibleCount > 0 ? 'partially-committed' : 'completed';
    if (value.status !== expectedStatus) throw new Error('Investment ledger import session status does not match its rows and outcome reports.');
    return value;
}

function validateImportSessionCollection(collection) {
    if (!Array.isArray(collection)) throw new Error('Investment ledger import sessions backup must be an array.');
    const seen = new Set();
    for (const session of collection) {
        validateImportSession(session);
        if (seen.has(session.sessionId)) {
            throw new Error('Investment ledger import session collection contains duplicate session "' + session.sessionId + '".');
        }
        seen.add(session.sessionId);
    }
    return collection;
}

function readSingleLog(storage, key, label, validate) {
    const log = parseStoredJson(storage, key, label);
    if (log === null) return [];
    validate(log);
    return [log];
}

function persistSingleLog(storage, key, collection, label, validate) {
    if (!Array.isArray(collection) || collection.length > 1) {
        throw new Error(label + ' backup must contain zero or one append-only log document.');
    }
    if (collection.length === 0) {
        storage.removeItem(key);
        return [];
    }
    validate(collection[0]);
    storage.setItem(key, JSON.stringify(collection[0]));
    return collection;
}

export function readLedgerWorkspaceCollections(storage) {
    const correctionProposals = readSingleLog(
        storage,
        LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY,
        'Ledger correction proposals',
        validateLedgerCorrectionProposalLogData,
    );
    const reconciliationFindings = readSingleLog(
        storage,
        LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY,
        'Ledger reconciliation findings',
        validateLedgerReconciliationFindingsLogData,
    );
    const rawOutcomes = parseStoredJson(storage, INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, 'Investment ledger import outcomes');
    const importOutcomes = rawOutcomes === null ? [] : rawOutcomes;
    if (!Array.isArray(importOutcomes)) throw new Error('Investment ledger import outcomes storage must be an array.');
    importOutcomes.forEach(validateOutcomeReport);
    const rawSessions = parseStoredJson(storage, INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY, 'Investment ledger import sessions');
    const importSessions = rawSessions === null ? [] : validateImportSessionCollection(rawSessions);
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
        investmentLedgerImportSessions: importSessions,
    };
}

function validateSingleLogCollection(collection, label, validate) {
    if (!Array.isArray(collection) || collection.length > 1) {
        throw new Error(label + ' backup must contain zero or one append-only log document.');
    }
    if (collection.length === 1) validate(collection[0]);
    return collection;
}

/**
 * Validates the three v16 ledger workspace collections carried by a backup
 * payload, per record, reusing the same validators as storage read/persist.
 * Returns the validated collections for the backup payload.
 */
export function validateLedgerWorkspaceCollections(backup) {
    const correctionProposals = validateSingleLogCollection(
        backup.ledgerCorrectionProposals,
        'Ledger correction proposals',
        validateLedgerCorrectionProposalLogData,
    );
    const reconciliationFindings = validateSingleLogCollection(
        backup.ledgerReconciliationFindings,
        'Ledger reconciliation findings',
        validateLedgerReconciliationFindingsLogData,
    );
    const importOutcomes = backup.investmentLedgerImportOutcomes;
    if (!Array.isArray(importOutcomes)) throw new Error('Investment ledger import outcomes backup must be an array.');
    importOutcomes.forEach(validateOutcomeReport);
    // Import sessions are optional in the v16 payload: backups written
    // before sessions existed omit the key and remain valid; when the
    // key is present every session is validated per record.
    const importSessions = backup.investmentLedgerImportSessions === undefined
        ? undefined
        : validateImportSessionCollection(backup.investmentLedgerImportSessions);
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
        ...(importSessions === undefined ? {} : { investmentLedgerImportSessions: importSessions }),
    };
}

export function persistLedgerWorkspaceCollections(storage, backup) {
    // Validate every collection before writing any of them, so a malformed
    // backup cannot partially replace the stored logs.
    const validated = validateLedgerWorkspaceCollections(backup);
    const correctionProposals = persistSingleLog(
        storage,
        LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY,
        validated.ledgerCorrectionProposals,
        'Ledger correction proposals',
        validateLedgerCorrectionProposalLogData,
    );
    const reconciliationFindings = persistSingleLog(
        storage,
        LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY,
        validated.ledgerReconciliationFindings,
        'Ledger reconciliation findings',
        validateLedgerReconciliationFindingsLogData,
    );
    const importOutcomes = validated.investmentLedgerImportOutcomes;
    storage.setItem(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, JSON.stringify(importOutcomes));
    const importSessions = validated.investmentLedgerImportSessions;
    if (importSessions !== undefined) {
        storage.setItem(INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY, JSON.stringify(importSessions));
    }
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
        ...(importSessions === undefined ? {} : { investmentLedgerImportSessions: importSessions }),
    };
}
