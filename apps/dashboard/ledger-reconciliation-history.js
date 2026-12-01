/**
 * Ledger reconciliation history — dashboard-side contract.
 *
 * This is the dashboard mirror of `LedgerReconciliationHistoryEntry`
 * in `@pfo/models`. The dashboard cannot import the TypeScript
 * packages, so the strict validation lives here in plain JavaScript,
 * with the same rules: unknown fields are rejected; report kinds and
 * statuses must be known; the counts must be non-negative integers
 * and `findingCount` must equal the sum of the three finding kinds;
 * the digest must be a lowercase 64-hex SHA-256 hash of the report
 * text. Entries are append-only — never edited or deleted — and
 * duplicate entry ids and duplicate runs (same digest, source and
 * as-of) are refused.
 */

const ENTRY_KEYS = [
    'entryId',
    'reportKind',
    'asOf',
    'generatedAt',
    'sourceName',
    'status',
    'transactionCount',
    'mismatchCount',
    'unmatchedCount',
    'ambiguousCount',
    'findingCount',
    'reportDigest',
];
const REPORT_KINDS = ['holdings-cash', 'income', 'statement-comparison'];
const STATUSES = ['reconciled', 'differences-found'];
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestampString(value, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function requireNonNegativeInteger(value, label) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${label} must be a non-negative integer.`);
    }
    return value;
}

function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

function validateEntry(item) {
    if (!isRecord(item)) {
        throw new Error('Ledger reconciliation history entry must be an object.');
    }
    rejectUnknownKeys(item, ENTRY_KEYS, 'Ledger reconciliation history entry');
    const entryId = requireNonEmptyString(item.entryId, 'Ledger reconciliation history entryId');
    if (!REPORT_KINDS.includes(item.reportKind)) {
        throw new Error(
            `Ledger reconciliation history reportKind must be one of: ${REPORT_KINDS.join(', ')}.`,
        );
    }
    const asOf = requireCanonicalTimestampString(item.asOf, 'Ledger reconciliation history asOf');
    const generatedAt = requireCanonicalTimestampString(
        item.generatedAt,
        'Ledger reconciliation history generatedAt',
    );
    const sourceName = requireNonEmptyString(
        item.sourceName,
        'Ledger reconciliation history sourceName',
    );
    if (!STATUSES.includes(item.status)) {
        throw new Error(
            `Ledger reconciliation history status must be one of: ${STATUSES.join(', ')}.`,
        );
    }
    const transactionCount = requireNonNegativeInteger(
        item.transactionCount,
        'Ledger reconciliation history transactionCount',
    );
    const mismatchCount = requireNonNegativeInteger(
        item.mismatchCount,
        'Ledger reconciliation history mismatchCount',
    );
    const unmatchedCount = requireNonNegativeInteger(
        item.unmatchedCount,
        'Ledger reconciliation history unmatchedCount',
    );
    const ambiguousCount = requireNonNegativeInteger(
        item.ambiguousCount,
        'Ledger reconciliation history ambiguousCount',
    );
    const findingCount = requireNonNegativeInteger(
        item.findingCount,
        'Ledger reconciliation history findingCount',
    );
    if (findingCount !== mismatchCount + unmatchedCount + ambiguousCount) {
        throw new Error(
            'Ledger reconciliation history findingCount must equal mismatchCount plus unmatchedCount plus ambiguousCount.',
        );
    }
    if (typeof item.reportDigest !== 'string' || !DIGEST_PATTERN.test(item.reportDigest)) {
        throw new Error(
            'Ledger reconciliation history reportDigest must be a lowercase 64-hex SHA-256 hash.',
        );
    }
    return {
        entryId,
        reportKind: item.reportKind,
        asOf,
        generatedAt,
        sourceName,
        status: item.status,
        transactionCount,
        mismatchCount,
        unmatchedCount,
        ambiguousCount,
        findingCount,
        reportDigest: item.reportDigest,
    };
}

/** Validate and normalize the serialized ledger-reconciliation-history collection used by full-workspace backups. */
export function validateLedgerReconciliationHistory(input) {
    if (!input || typeof input !== 'object') {
        throw new Error('Ledger reconciliation history collections are required.');
    }
    if (!Array.isArray(input.ledgerReconciliationHistory)) {
        throw new Error('Ledger reconciliation history must be an array.');
    }
    const entries = input.ledgerReconciliationHistory.map((item) => validateEntry(item));
    const seenIds = new Set();
    const seenRuns = new Set();
    for (const entry of entries) {
        if (seenIds.has(entry.entryId)) {
            throw new Error('Ledger reconciliation history entry IDs must be unique.');
        }
        seenIds.add(entry.entryId);
        const runKey = `${entry.reportDigest}\n${entry.sourceName}\n${entry.asOf}`;
        if (seenRuns.has(runKey)) {
            throw new Error(
                'Ledger reconciliation history must not contain a duplicate run for the same report digest, source and as-of date.',
            );
        }
        seenRuns.add(runKey);
    }
    return { ledgerReconciliationHistory: entries };
}
