/**
 * Ledger reconciliation findings log — dashboard-side contract.
 *
 * This is the dashboard mirror of `LedgerReconciliationFindingsLog` in
 * `@pfo/reports`. The dashboard cannot import the TypeScript packages,
 * so the strict validation lives here in plain JavaScript, with the
 * same rules: unknown fields are rejected at the log, entry and
 * finding levels, every finding kind must be a known reconciliation
 * kind with the kind/category rules the report enforces, every count
 * is recomputed, and every entry checksum and content-bound check id
 * is verified. A hand-built log with a recomputed checksum but an
 * invented kind is refused, not just a log edited after creation.
 *
 * The log is read-only here: this module validates, parses,
 * serializes, extends and renders a log to CSV. There is no edit,
 * resolve, delete, prune, expire, remove or clear operation, and
 * nothing here runs a reconciliation check or corrects a finding.
 * A new log can only extend the stored one — same sourceName and
 * createdAt, with the stored entries as an exact prefix — so history
 * can grow but never be rewritten, dropped or reordered from this
 * view. A correction, if warranted, is a new ledger event entered
 * separately, and it appears in the log only as the finding of a
 * later check.
 */
const FINDING_KINDS = [
    'quantity-mismatch',
    'cost-basis-mismatch',
    'missing-expected-holding',
    'unexpected-expected-holding',
    'cash-mismatch',
    'missing-expected-cash',
    'unmatched-transaction',
    'oversold-position',
    'non-whole-paise-amount',
    'ambiguous-expected',
];
const FINDING_CATEGORIES = ['mismatch', 'unmatched', 'ambiguous'];
const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const LOG_KEYS = [
    'schemaVersion',
    'sourceName',
    'createdAt',
    'totalChecks',
    'reconciledChecks',
    'checksWithFindings',
    'totalFindings',
    'totalMismatches',
    'totalUnmatched',
    'totalAmbiguous',
    'entries',
];
const ENTRY_KEYS = [
    'sequence',
    'checkId',
    'sourceName',
    'asOf',
    'generatedAt',
    'checkedAt',
    'checkedBy',
    'status',
    'positionsAvailable',
    'mismatchCount',
    'unmatchedCount',
    'ambiguousCount',
    'findingCount',
    'findings',
    'entryChecksum',
];
const FINDING_KEYS = [
    'kind',
    'category',
    'reason',
    'accountId',
    'instrumentId',
    'currency',
    'transactionIds',
    'expectedQuantity',
    'actualQuantity',
    'expectedPaise',
    'actualPaise',
];
const MAX_BYTES = 10 * 1024 * 1024;
const CSV_COLUMNS = [
    'checkId',
    'sequence',
    'asOf',
    'generatedAt',
    'checkedAt',
    'checkedBy',
    'status',
    'positionsAvailable',
    'findingKind',
    'findingCategory',
    'findingReason',
    'accountId',
    'instrumentId',
    'currency',
    'transactionIds',
    'expectedQuantity',
    'actualQuantity',
    'expectedPaise',
    'actualPaise',
];

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function unknownKeys(record, allowed, label) {
    const unknown = Object.keys(record).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(label + ' has unknown field(s): ' + unknown.sort().join(', ') + '.');
    }
}
function canonicalTimestamp(value, label) {
    if (
        typeof value !== 'string' ||
        value.trim() === '' ||
        Number.isNaN(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new Error(label + ' must be a canonical ISO-8601 UTC timestamp.');
    }
    return value;
}
function nonEmptyText(value, label) {
    if (typeof value !== 'string' || value.trim() === '')
        throw new Error(label + ' must be a non-empty string.');
    return value.trim();
}
function fnv1aHex(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function validateFinding(rawFinding) {
    if (!isRecord(rawFinding))
        throw new Error('Ledger reconciliation findings log finding must be an object.');
    unknownKeys(rawFinding, FINDING_KEYS, 'Ledger reconciliation findings log finding');
    const kind = rawFinding.kind;
    if (typeof kind !== 'string' || !FINDING_KINDS.includes(kind)) {
        throw new Error('Ledger reconciliation findings log finding has an unsupported kind.');
    }
    const category = rawFinding.category;
    if (!FINDING_CATEGORIES.includes(category)) {
        throw new Error(
            'Ledger reconciliation findings log finding category must be mismatch, unmatched or ambiguous.',
        );
    }
    if (kind === 'ambiguous-expected' && category !== 'ambiguous') {
        throw new Error(
            'Ledger reconciliation findings log ambiguous-expected findings must use the ambiguous category.',
        );
    }
    if (kind === 'unmatched-transaction' && category !== 'unmatched') {
        throw new Error(
            'Ledger reconciliation findings log unmatched-transaction findings must use the unmatched category.',
        );
    }
    nonEmptyText(rawFinding.reason, 'Ledger reconciliation findings log finding reason');
    for (const key of ['accountId', 'instrumentId']) {
        if (rawFinding[key] !== undefined)
            nonEmptyText(rawFinding[key], 'Ledger reconciliation findings log finding ' + key);
    }
    if (rawFinding.currency !== undefined && !CURRENCIES.has(rawFinding.currency)) {
        throw new Error(
            'Ledger reconciliation findings log finding currency must be a supported currency when present.',
        );
    }
    if (
        !Array.isArray(rawFinding.transactionIds) ||
        !rawFinding.transactionIds.every((id) => typeof id === 'string' && id.trim() !== '')
    ) {
        throw new Error(
            'Ledger reconciliation findings log finding transactionIds must be an array of non-empty strings.',
        );
    }
    for (const key of ['expectedQuantity', 'actualQuantity']) {
        if (
            rawFinding[key] !== undefined &&
            (typeof rawFinding[key] !== 'number' || !Number.isFinite(rawFinding[key]))
        ) {
            throw new Error(
                'Ledger reconciliation findings log finding ' +
                    key +
                    ' must be a finite number when present.',
            );
        }
    }
    for (const key of ['expectedPaise', 'actualPaise']) {
        if (
            rawFinding[key] !== undefined &&
            (typeof rawFinding[key] !== 'number' || !Number.isInteger(rawFinding[key]))
        ) {
            throw new Error(
                'Ledger reconciliation findings log finding ' +
                    key +
                    ' must be an integer number of paise when present.',
            );
        }
    }
    return category;
}

/** Validate a parsed findings log, recomputing every count, checksum and check id. */
export function validateLedgerReconciliationFindingsLogData(value) {
    if (!isRecord(value)) throw new Error('Ledger reconciliation findings log must be an object.');
    unknownKeys(value, LOG_KEYS, 'Ledger reconciliation findings log');
    if (value.schemaVersion !== 1)
        throw new Error('Unsupported ledger reconciliation findings log schema version.');
    const sourceName = nonEmptyText(
        value.sourceName,
        'Ledger reconciliation findings log sourceName',
    );
    canonicalTimestamp(value.createdAt, 'Ledger reconciliation findings log createdAt');
    if (!Array.isArray(value.entries))
        throw new Error('Ledger reconciliation findings log entries must be an array.');
    const seenCheckIds = new Set();
    let reconciledChecks = 0;
    let checksWithFindings = 0;
    let totalFindings = 0;
    let totalMismatches = 0;
    let totalUnmatched = 0;
    let totalAmbiguous = 0;
    value.entries.forEach((rawEntry, position) => {
        if (!isRecord(rawEntry))
            throw new Error('Ledger reconciliation findings log entry must be an object.');
        unknownKeys(rawEntry, ENTRY_KEYS, 'Ledger reconciliation findings log entry');
        const sequence = position + 1;
        if (rawEntry.sequence !== sequence) {
            throw new Error(
                'Ledger reconciliation findings log entry sequences must be contiguous from 1 without gaps.',
            );
        }
        if (rawEntry.sourceName !== sourceName) {
            throw new Error(
                'Ledger reconciliation findings log entry sourceName must match the log sourceName.',
            );
        }
        canonicalTimestamp(rawEntry.asOf, 'Ledger reconciliation findings log entry asOf');
        canonicalTimestamp(
            rawEntry.generatedAt,
            'Ledger reconciliation findings log entry generatedAt',
        );
        canonicalTimestamp(
            rawEntry.checkedAt,
            'Ledger reconciliation findings log entry checkedAt',
        );
        if (rawEntry.checkedBy !== undefined)
            nonEmptyText(rawEntry.checkedBy, 'Ledger reconciliation findings log entry checkedBy');
        const status = rawEntry.status;
        if (status !== 'reconciled' && status !== 'differences-found') {
            throw new Error(
                'Ledger reconciliation findings log entry status must be reconciled or differences-found.',
            );
        }
        if (typeof rawEntry.positionsAvailable !== 'boolean') {
            throw new Error(
                'Ledger reconciliation findings log entry positionsAvailable must be a boolean.',
            );
        }
        if (!Array.isArray(rawEntry.findings))
            throw new Error('Ledger reconciliation findings log entry findings must be an array.');
        let mismatchCount = 0;
        let unmatchedCount = 0;
        let ambiguousCount = 0;
        for (const rawFinding of rawEntry.findings) {
            const category = validateFinding(rawFinding);
            if (category === 'mismatch') mismatchCount += 1;
            else if (category === 'unmatched') unmatchedCount += 1;
            else ambiguousCount += 1;
        }
        if (rawEntry.mismatchCount !== mismatchCount)
            throw new Error(
                'Ledger reconciliation findings log entry mismatchCount must equal the number of mismatch findings.',
            );
        if (rawEntry.unmatchedCount !== unmatchedCount)
            throw new Error(
                'Ledger reconciliation findings log entry unmatchedCount must equal the number of unmatched findings.',
            );
        if (rawEntry.ambiguousCount !== ambiguousCount)
            throw new Error(
                'Ledger reconciliation findings log entry ambiguousCount must equal the number of ambiguous findings.',
            );
        if (rawEntry.findingCount !== rawEntry.findings.length)
            throw new Error(
                'Ledger reconciliation findings log entry findingCount must equal the number of findings.',
            );
        const reconciled = rawEntry.findings.length === 0 && rawEntry.positionsAvailable;
        if ((status === 'reconciled') !== reconciled) {
            throw new Error(
                'Ledger reconciliation findings log entry status must be reconciled exactly when there are no findings and positions are available.',
            );
        }
        if (
            typeof rawEntry.entryChecksum !== 'string' ||
            !/^[0-9a-f]{8}$/.test(rawEntry.entryChecksum)
        ) {
            throw new Error(
                'Ledger reconciliation findings log entry entryChecksum must be an 8-digit lowercase hex checksum.',
            );
        }
        const recomputed = fnv1aHex(
            JSON.stringify({
                sequence,
                sourceName,
                asOf: rawEntry.asOf,
                generatedAt: rawEntry.generatedAt,
                checkedAt: rawEntry.checkedAt,
                checkedBy: rawEntry.checkedBy ?? null,
                status,
                positionsAvailable: rawEntry.positionsAvailable,
                mismatchCount,
                unmatchedCount,
                ambiguousCount,
                findingCount: rawEntry.findings.length,
                findings: rawEntry.findings,
            }),
        );
        if (recomputed !== rawEntry.entryChecksum) {
            throw new Error(
                'Ledger reconciliation findings log entry entryChecksum does not match the entry content; the entry was edited.',
            );
        }
        if (
            typeof rawEntry.checkId !== 'string' ||
            rawEntry.checkId !== 'REC-' + sequence + '-' + rawEntry.entryChecksum
        ) {
            throw new Error(
                'Ledger reconciliation findings log entry checkId must be REC-<sequence>-<entryChecksum>.',
            );
        }
        if (seenCheckIds.has(rawEntry.checkId))
            throw new Error('Ledger reconciliation findings log checkIds must be unique.');
        seenCheckIds.add(rawEntry.checkId);
        if (status === 'reconciled') reconciledChecks += 1;
        if (rawEntry.findings.length > 0) checksWithFindings += 1;
        totalFindings += rawEntry.findings.length;
        totalMismatches += mismatchCount;
        totalUnmatched += unmatchedCount;
        totalAmbiguous += ambiguousCount;
    });
    const totals = [
        ['totalChecks', value.entries.length],
        ['reconciledChecks', reconciledChecks],
        ['checksWithFindings', checksWithFindings],
        ['totalFindings', totalFindings],
        ['totalMismatches', totalMismatches],
        ['totalUnmatched', totalUnmatched],
        ['totalAmbiguous', totalAmbiguous],
    ];
    for (const [key, expected] of totals) {
        if (value[key] !== expected) {
            throw new Error(
                'Ledger reconciliation findings log ' +
                    key +
                    ' must equal the value recomputed from its entries.',
            );
        }
    }
    return value;
}

/** Parse serialized log text, validating strictly. Nothing is repaired. */
export function parseLedgerReconciliationFindingsLogJson(text) {
    if (typeof text !== 'string')
        throw new Error('Ledger reconciliation findings log input must be text.');
    if (new TextEncoder().encode(text).length > MAX_BYTES) {
        throw new Error('Ledger reconciliation findings log exceeds the 10 MiB size limit.');
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(
            'Ledger reconciliation findings log is not valid JSON: ' +
                (error instanceof Error ? error.message : String(error)),
            { cause: error },
        );
    }
    return validateLedgerReconciliationFindingsLogData(parsed);
}

/** Serialize a validated log to its durable JSON text form. */
export function serializeLedgerReconciliationFindingsLogData(log) {
    validateLedgerReconciliationFindingsLogData(log);
    return JSON.stringify(log, null, 2) + '\n';
}

/**
 * Append-only merge: the incoming log must extend the stored one —
 * same sourceName and createdAt, with the stored entries as an exact
 * prefix. Anything else (a different source, a dropped or reordered
 * entry, an edited stored entry) is refused. With no stored log the
 * incoming log is accepted as-is. The merged log is the incoming log;
 * no entry is ever rewritten by this function.
 */
export function extendLedgerReconciliationFindingsLog(stored, incoming) {
    validateLedgerReconciliationFindingsLogData(incoming);
    if (stored === null || stored === undefined) return incoming;
    validateLedgerReconciliationFindingsLogData(stored);
    if (incoming.sourceName !== stored.sourceName) {
        throw new Error(
            'Ledger reconciliation findings log sourceName does not match the stored log.',
        );
    }
    if (incoming.createdAt !== stored.createdAt) {
        throw new Error(
            'Ledger reconciliation findings log createdAt does not match the stored log.',
        );
    }
    if (incoming.entries.length < stored.entries.length) {
        throw new Error(
            'Ledger reconciliation findings log must extend the stored log; it has fewer checks than the stored log.',
        );
    }
    for (let index = 0; index < stored.entries.length; index += 1) {
        if (JSON.stringify(incoming.entries[index]) !== JSON.stringify(stored.entries[index])) {
            throw new Error(
                'Ledger reconciliation findings log must extend the stored log; stored check ' +
                    (index + 1) +
                    ' differs.',
            );
        }
    }
    return incoming;
}

/** Render a validated log as spreadsheet-safe CSV: one row per finding, or one row per finding-less check. */
export function ledgerReconciliationFindingsLogToCsv(log) {
    validateLedgerReconciliationFindingsLogData(log);
    const quote = (value) => {
        const text = value === undefined || value === null ? '' : String(value);
        const safe = /^[\s]*[=+\-@]/u.test(text) ? "'" + text : text;
        return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = [CSV_COLUMNS];
    for (const entry of log.entries) {
        const shared = [
            entry.checkId,
            entry.sequence,
            entry.asOf,
            entry.generatedAt,
            entry.checkedAt,
            entry.checkedBy ?? '',
            entry.status,
            entry.positionsAvailable,
        ];
        if (entry.findings.length === 0) {
            rows.push([...shared, '', '', '', '', '', '', '', '', '', '', '']);
            continue;
        }
        for (const finding of entry.findings) {
            rows.push([
                ...shared,
                finding.kind,
                finding.category,
                finding.reason,
                finding.accountId ?? '',
                finding.instrumentId ?? '',
                finding.currency ?? '',
                finding.transactionIds.join('; '),
                finding.expectedQuantity ?? '',
                finding.actualQuantity ?? '',
                finding.expectedPaise ?? '',
                finding.actualPaise ?? '',
            ]);
        }
    }
    return rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
