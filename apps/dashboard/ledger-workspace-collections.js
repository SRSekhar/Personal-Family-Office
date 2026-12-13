import { validateLedgerCorrectionProposalLogData } from './ledger-correction-proposals.js';
import { validateLedgerReconciliationFindingsLogData } from './ledger-reconciliation-findings-log.js';

export const LEDGER_CORRECTION_PROPOSALS_STORAGE_KEY = 'pfo-ledger-' + 'correction-proposals-v1';
export const LEDGER_RECONCILIATION_FINDINGS_STORAGE_KEY = 'pfo-os.ledger-reconciliation-findings-log.v1';
export const INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY = 'pfo-os.investment-ledger-import-outcomes.v1';

const ROW_OUTCOMES = [
    'committed',
    'committed-with-review',
    'skipped-invalid',
    'skipped-duplicate',
    'skipped-suspected-duplicate',
    'already-committed',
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
            else counts.alreadyCommittedCount += 1;
        }
    });
    for (const [key, expected] of Object.entries(counts)) {
        if (value[key] !== expected) throw new Error('Investment ledger import outcome ' + key + ' does not match its rows.');
    }
    if (typeof value.sessionChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(value.sessionChecksum)) {
        throw new Error('Investment ledger import outcome sessionChecksum must be an 8-digit lowercase hex checksum.');
    }
    if (value.reviewedBy !== undefined && (typeof value.reviewedBy !== 'string' || value.reviewedBy.trim() === '')) {
        throw new Error('Investment ledger import outcome reviewedBy must be a non-empty string when present.');
    }
    return value;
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
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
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
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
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
    return {
        ledgerCorrectionProposals: correctionProposals,
        ledgerReconciliationFindings: reconciliationFindings,
        investmentLedgerImportOutcomes: importOutcomes,
    };
}
