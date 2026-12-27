import { validateLedgerCorrectionProposalLogData } from './ledger-correction-proposals.js';
import { validateLedgerReconciliationFindingsLogData } from './ledger-reconciliation-findings-log.js';
import { validateLedgerFindingEvidenceCollection } from './ledger-finding-evidence.js';
import { isCanonicalTimestamp } from './canonical-timestamp.js';
import { readStoredJson } from './workspace-snapshot.js';
import { assertCollectionUnchanged, removeCollectionGuarded, writeCollectionGuarded } from './storage.js';

export const LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY = 'pfo-ledger-' + 'correction-proposals-v1';
export const LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY = 'pfo-os.ledger-reconciliation-findings-log.v1';
export const INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY = 'pfo-os.investment-ledger-import-outcomes.v1';
export const INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY = 'pfo-os.investment-ledger-import-sessions.v1';
export const LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE = 'pfo-os.ledger-reconciliation-runs.v1';
export const LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE = 'pfo-os.ledger-finding-evidence.v1';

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
    // Shared snapshot when storage is the browser localStorage (one
    // deep-frozen parse per raw value; an external write changes the
    // raw string, so a payload can never carry stale collections),
    // a plain parse for injected storage. Absent reads as null;
    // corrupt JSON throws, labelled, instead of dropping a collection.
    try {
        return readStoredJson(storage, key, null);
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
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
        if (!isCanonicalTimestamp(timestamp)) {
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
    if (!['json', 'csv', 'statement-csv', 'statement-xlsx'].includes(value.format)) throw new Error('Investment ledger import session format must be json, csv, statement-csv or statement-xlsx.');
    if (typeof value.sourceName !== 'string' || value.sourceName.trim() === '') throw new Error('Investment ledger import session requires a sourceName.');
    const canonicalTimestamp = (timestamp, label) => {
        if (!isCanonicalTimestamp(timestamp)) {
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

const RECONCILIATION_RUN_ROW_STATUSES = [
    'matched', 'unmatched-statement', 'unmatched-ledger', 'mismatch',
    'quantity-mismatch', 'ambiguous', 'duplicate-statement',
];
const RECONCILIATION_RUN_KEYS = [
    'schemaVersion', 'runId', 'statementId', 'kind', 'accountId', 'currency',
    'sourceName', 'statementReference', 'periodStart', 'periodEnd',
    'statementAsOf', 'recordedAtCutoff', 'generatedAt', 'checkedBy',
    'status', 'counts', 'rows', 'reportDigest',
];
const RECONCILIATION_RUN_ROW_KEYS = [
    'sourceRowId', 'transactionId', 'instrumentId', 'status', 'reason',
    'differences', 'candidateTransactionIds', 'correctionTransactionIds', 'expectedPaise', 'actualPaise',
    'expectedQuantity', 'actualQuantity', 'expectedUnitPricePaise',
    'actualUnitPricePaise', 'statementQuantity', 'ledgerQuantity', 'difference',
];

function validateReconciliationRun(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Ledger reconciliation run must be an object.');
    }
    for (const key of Object.keys(value)) {
        if (!RECONCILIATION_RUN_KEYS.includes(key)) {
            throw new Error('Ledger reconciliation run has unknown field "' + key + '".');
        }
    }
    if (value.schemaVersion !== 1) throw new Error('Unsupported ledger reconciliation run schema version.');
    for (const key of ['runId', 'statementId', 'accountId', 'currency', 'sourceName', 'checkedBy']) {
        if (typeof value[key] !== 'string' || value[key].trim() === '') {
            throw new Error('Ledger reconciliation run requires a non-empty ' + key + '.');
        }
    }
    if (!['transactions', 'holdings'].includes(value.kind)) {
        throw new Error('Ledger reconciliation run kind must be transactions or holdings.');
    }
    const canonicalTimestamp = (timestamp, label) => {
        if (!isCanonicalTimestamp(timestamp)) {
            throw new Error(label + ' must be a canonical ISO-8601 UTC timestamp.');
        }
    };
    for (const key of ['statementAsOf', 'recordedAtCutoff', 'generatedAt']) {
        canonicalTimestamp(value[key], 'Ledger reconciliation run ' + key);
    }
    for (const key of ['periodStart', 'periodEnd']) {
        if (value[key] !== undefined) canonicalTimestamp(value[key], 'Ledger reconciliation run ' + key);
    }
    if (value.statementReference !== undefined
        && (typeof value.statementReference !== 'string' || value.statementReference.trim() === '')) {
        throw new Error('Ledger reconciliation run statementReference must be non-empty when present.');
    }
    if (typeof value.reportDigest !== 'string' || !/^[0-9a-f]{64}$/.test(value.reportDigest)) {
        throw new Error('Ledger reconciliation run reportDigest must be a lowercase 64-hex SHA-256 hash.');
    }
    if (!Array.isArray(value.rows)) throw new Error('Ledger reconciliation run rows must be an array.');
    const counts = { matched: 0, unmatchedStatement: 0, unmatchedLedger: 0, mismatched: 0, ambiguous: 0, duplicates: 0 };
    for (const row of value.rows) {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) {
            throw new Error('Ledger reconciliation run row must be an object.');
        }
        for (const key of Object.keys(row)) {
            if (!RECONCILIATION_RUN_ROW_KEYS.includes(key)) {
                throw new Error('Ledger reconciliation run row has unknown field "' + key + '".');
            }
        }
        if (!RECONCILIATION_RUN_ROW_STATUSES.includes(row.status)) {
            throw new Error('Ledger reconciliation run row status is unsupported.');
        }
        for (const key of ['expectedPaise', 'actualPaise', 'expectedUnitPricePaise', 'actualUnitPricePaise']) {
            if (row[key] !== undefined && row[key] !== null && !Number.isSafeInteger(row[key])) {
                throw new Error('Ledger reconciliation run row ' + key + ' must be integer paise or null.');
            }
        }
        if (row.differences !== undefined
            && (!Array.isArray(row.differences) || row.differences.some((item) => typeof item !== 'string'))) {
            throw new Error('Ledger reconciliation run row differences must be an array of strings.');
        }
        for (const key of ['candidateTransactionIds', 'correctionTransactionIds']) {
            if (row[key] !== undefined
                && (!Array.isArray(row[key])
                    || row[key].some((item) => typeof item !== 'string' || item.trim() === ''))) {
                throw new Error('Ledger reconciliation run row ' + key + ' must be non-empty strings.');
            }
        }
        if (row.status === 'matched') counts.matched += 1;
        else if (row.status === 'unmatched-statement') counts.unmatchedStatement += 1;
        else if (row.status === 'unmatched-ledger') counts.unmatchedLedger += 1;
        else if (row.status === 'mismatch' || row.status === 'quantity-mismatch') counts.mismatched += 1;
        else if (row.status === 'ambiguous') counts.ambiguous += 1;
        else counts.duplicates += 1;
    }
    if (value.counts === null || typeof value.counts !== 'object' || Array.isArray(value.counts)) {
        throw new Error('Ledger reconciliation run counts must be an object.');
    }
    for (const [key, expected] of Object.entries(counts)) {
        if (value.counts[key] !== expected) {
            throw new Error('Ledger reconciliation run counts.' + key + ' does not match its rows.');
        }
    }
    const expectedStatus = value.rows.every((row) => row.status === 'matched') ? 'reconciled'
        : value.rows.some((row) => row.status === 'mismatch' || row.status === 'quantity-mismatch') ? 'difference'
        : 'incomplete';
    if (value.status !== expectedStatus) {
        throw new Error('Ledger reconciliation run status does not match its rows.');
    }
    return value;
}

function validateReconciliationRunCollection(collection) {
    if (!Array.isArray(collection)) throw new Error('Ledger reconciliation runs backup must be an array.');
    const seen = new Set();
    for (const run of collection) {
        validateReconciliationRun(run);
        if (seen.has(run.runId)) {
            throw new Error('Ledger reconciliation run collection contains duplicate run "' + run.runId + '".');
        }
        seen.add(run.runId);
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
        removeCollectionGuarded(storage, key, label);
        return [];
    }
    validate(collection[0]);
    writeCollectionGuarded(storage, key, JSON.stringify(collection[0]), label);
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
    const rawRuns = parseStoredJson(storage, LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE, 'Ledger reconciliation runs');
    const reconciliationRuns = rawRuns === null ? [] : validateReconciliationRunCollection(rawRuns);
    const rawEvidence = parseStoredJson(storage, LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, 'Ledger finding evidence');
    // Absence is preserved (unlike sessions/runs): the collection
    // enters the payload only once the operator attaches evidence,
    // so older payloads and the online-backup collection tripwire
    // are unchanged until then.
    const findingEvidence = rawEvidence === null ? undefined : validateLedgerFindingEvidenceCollection(rawEvidence);
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
        investmentLedgerImportSessions: importSessions,
        ledgerReconciliationRuns: reconciliationRuns,
        ...(findingEvidence === undefined ? {} : { ledgerFindingEvidence: findingEvidence }),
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
    // Reconciliation runs joined the v16 payload the same way: absent
    // in older backups (preserved on restore), validated when present.
    const reconciliationRuns = backup.ledgerReconciliationRuns === undefined
        ? undefined
        : validateReconciliationRunCollection(backup.ledgerReconciliationRuns);
    // Finding evidence attachments joined the v16 payload the same
    // way (Mission 11 O): absent in older backups (preserved on
    // restore), validated per record when present.
    const findingEvidence = backup.ledgerFindingEvidence === undefined
        ? undefined
        : validateLedgerFindingEvidenceCollection(backup.ledgerFindingEvidence);
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
        ...(importSessions === undefined ? {} : { investmentLedgerImportSessions: importSessions }),
        ...(reconciliationRuns === undefined ? {} : { ledgerReconciliationRuns: reconciliationRuns }),
        ...(findingEvidence === undefined ? {} : { ledgerFindingEvidence: findingEvidence }),
    };
}

export function persistLedgerWorkspaceCollections(storage, backup) {
    // Validate every collection the backup carries before writing
    // any of them, so a malformed backup cannot partially replace
    // the stored logs. Collections the backup does not carry are
    // preserved untouched (older/partial backups restore
    // deterministically collection by collection; previously the
    // restore caller skipped this persist entirely unless all
    // three core collections were present, silently keeping stale
    // browser mirrors for the ones that were present).
    const validated = {};
    if (backup.ledgerCorrectionProposals !== undefined) {
        validated.ledgerCorrectionProposals = validateSingleLogCollection(
            backup.ledgerCorrectionProposals,
            'Ledger correction proposals',
            validateLedgerCorrectionProposalLogData,
        );
    }
    if (backup.ledgerReconciliationFindings !== undefined) {
        validated.ledgerReconciliationFindings = validateSingleLogCollection(
            backup.ledgerReconciliationFindings,
            'Ledger reconciliation findings',
            validateLedgerReconciliationFindingsLogData,
        );
    }
    if (backup.investmentLedgerImportOutcomes !== undefined) {
        if (!Array.isArray(backup.investmentLedgerImportOutcomes)) {
            throw new Error('Investment ledger import outcomes backup must be an array.');
        }
        backup.investmentLedgerImportOutcomes.forEach(validateOutcomeReport);
        validated.investmentLedgerImportOutcomes = backup.investmentLedgerImportOutcomes;
    }
    if (backup.investmentLedgerImportSessions !== undefined) {
        validated.investmentLedgerImportSessions = validateImportSessionCollection(
            backup.investmentLedgerImportSessions,
        );
    }
    if (backup.ledgerReconciliationRuns !== undefined) {
        validated.ledgerReconciliationRuns = validateReconciliationRunCollection(
            backup.ledgerReconciliationRuns,
        );
    }
    if (backup.ledgerFindingEvidence !== undefined) {
        validated.ledgerFindingEvidence = validateLedgerFindingEvidenceCollection(
            backup.ledgerFindingEvidence,
        );
    }
    // Wave N1: assert every carried collection against its
    // cross-tab baseline before writing any of them, so a
    // diverged collection refuses the whole persist.
    for (const [field, key, label] of [
        ['ledgerCorrectionProposals', LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY, 'Ledger correction proposals'],
        ['ledgerReconciliationFindings', LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY, 'Ledger reconciliation findings'],
        ['investmentLedgerImportOutcomes', INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, 'Investment ledger import outcomes'],
        ['investmentLedgerImportSessions', INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY, 'Investment ledger import sessions'],
        ['ledgerReconciliationRuns', LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE, 'Ledger reconciliation runs'],
        ['ledgerFindingEvidence', LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, 'Ledger finding evidence'],
    ]) {
        if (validated[field] !== undefined) assertCollectionUnchanged(storage, key, label);
    }
    const result = {};
    if (validated.ledgerCorrectionProposals !== undefined) {
        result.ledgerCorrectionProposals = persistSingleLog(
            storage,
            LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY,
            validated.ledgerCorrectionProposals,
            'Ledger correction proposals',
            validateLedgerCorrectionProposalLogData,
        );
    }
    if (validated.ledgerReconciliationFindings !== undefined) {
        result.ledgerReconciliationFindings = persistSingleLog(
            storage,
            LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY,
            validated.ledgerReconciliationFindings,
            'Ledger reconciliation findings',
            validateLedgerReconciliationFindingsLogData,
        );
    }
    if (validated.investmentLedgerImportOutcomes !== undefined) {
        writeCollectionGuarded(storage, INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
            JSON.stringify(validated.investmentLedgerImportOutcomes), 'Investment ledger import outcomes');
        result.investmentLedgerImportOutcomes = validated.investmentLedgerImportOutcomes;
    }
    if (validated.investmentLedgerImportSessions !== undefined) {
        writeCollectionGuarded(storage, INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY,
            JSON.stringify(validated.investmentLedgerImportSessions), 'Investment ledger import sessions');
        result.investmentLedgerImportSessions = validated.investmentLedgerImportSessions;
    }
    if (validated.ledgerReconciliationRuns !== undefined) {
        writeCollectionGuarded(storage, LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE,
            JSON.stringify(validated.ledgerReconciliationRuns), 'Ledger reconciliation runs');
        result.ledgerReconciliationRuns = validated.ledgerReconciliationRuns;
    }
    if (validated.ledgerFindingEvidence !== undefined) {
        writeCollectionGuarded(storage, LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE,
            JSON.stringify(validated.ledgerFindingEvidence), 'Ledger finding evidence');
        result.ledgerFindingEvidence = validated.ledgerFindingEvidence;
    }
    return result;
}
