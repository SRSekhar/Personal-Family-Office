import { createHash } from 'node:crypto';

/**
 * Reconciliation history: the durable, append-only record of every
 * reconciliation run — holdings/cash, income, or statement
 * comparison — so an operator can answer "when was this account
 * last reconciled, against what, and what did not match?" without
 * re-running anything.
 *
 * Each entry records the run's scope (`asOf`, source), its outcome
 * (status and finding counts by category) and the SHA-256 digest of
 * the canonical serialized report it summarizes, so a stored entry
 * can be checked against the report file it claims to describe. The
 * entry does not carry the report itself: reports are documents of
 * their own, and the history is the index over them.
 *
 * Append-only, like the findings log and the import-outcome
 * collection: an entry is identified by its id, and an exact
 * duplicate (same report digest for the same source and `asOf`) is
 * refused instead of stored twice — re-recording the same run must
 * not double-count it. There is no delete, prune or expire
 * operation: reconciliation history is audit history. Counts are
 * always recomputed from the stored entries.
 */

export const LEDGER_RECONCILIATION_HISTORY_MAX_BYTES = 10 * 1024 * 1024;

export const LEDGER_RECONCILIATION_HISTORY_SCHEMA_VERSION = 1;

export type LedgerReconciliationReportKind = 'holdings-cash' | 'income' | 'statement-comparison';

export type LedgerReconciliationRunStatus = 'reconciled' | 'differences-found';

export interface LedgerReconciliationHistoryEntry {
    readonly entryId: string;
    readonly reportKind: LedgerReconciliationReportKind;
    /** Inclusive as-of cutoff the run reconciled to, canonical ISO-8601 UTC. */
    readonly asOf: string;
    /** When the run was generated, canonical ISO-8601 UTC. */
    readonly generatedAt: string;
    readonly sourceName: string;
    readonly status: LedgerReconciliationRunStatus;
    readonly transactionCount: number;
    readonly findingCount: number;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    /** Lowercase 64-hex SHA-256 of the canonical serialized report. */
    readonly reportDigest: string;
}

export interface LedgerReconciliationHistory {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly entryCount: number;
    readonly reconciledCount: number;
    readonly differencesFoundCount: number;
    readonly findingCount: number;
    readonly entries: readonly LedgerReconciliationHistoryEntry[];
}

export interface RecordLedgerReconciliationRunInput {
    readonly entryId: string;
    readonly reportKind: LedgerReconciliationReportKind;
    readonly asOf: Date;
    readonly generatedAt: Date;
    readonly sourceName: string;
    readonly status: LedgerReconciliationRunStatus;
    readonly transactionCount: number;
    readonly findingCount: number;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    /** Canonical serialized report text; digested, never stored here. */
    readonly reportText: string;
}

const REPORT_KINDS: readonly LedgerReconciliationReportKind[] = [
    'holdings-cash',
    'income',
    'statement-comparison',
];

const RECONCILIATION_RUN_STATUSES: readonly LedgerReconciliationRunStatus[] = [
    'reconciled',
    'differences-found',
];

export function ledgerReconciliationReportDigest(reportText: string): string {
    if (typeof reportText !== 'string' || reportText.length === 0) {
        throw new RangeError('Reconciliation report digest requires non-empty report text.');
    }
    return createHash('sha256').update(reportText, 'utf8').digest('hex');
}

export function createLedgerReconciliationHistoryEntry(
    input: RecordLedgerReconciliationRunInput,
): LedgerReconciliationHistoryEntry {
    const entryId = requireNonEmptyString(input.entryId, 'Reconciliation history entry entryId');
    if (!REPORT_KINDS.includes(input.reportKind)) {
        throw new RangeError('Reconciliation history entry reportKind is not supported.');
    }
    const asOf = requireValidDate(input.asOf, 'Reconciliation history entry asOf');
    const generatedAt = requireValidDate(
        input.generatedAt,
        'Reconciliation history entry generatedAt',
    );
    const sourceName = requireNonEmptyString(
        input.sourceName,
        'Reconciliation history entry sourceName',
    );
    if (!RECONCILIATION_RUN_STATUSES.includes(input.status)) {
        throw new RangeError('Reconciliation history entry status is not supported.');
    }
    for (const [label, value] of [
        ['transactionCount', input.transactionCount],
        ['findingCount', input.findingCount],
        ['mismatchCount', input.mismatchCount],
        ['unmatchedCount', input.unmatchedCount],
        ['ambiguousCount', input.ambiguousCount],
    ] as const) {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new RangeError(
                `Reconciliation history entry ${label} must be a non-negative integer.`,
            );
        }
    }
    if (input.mismatchCount + input.unmatchedCount + input.ambiguousCount !== input.findingCount) {
        throw new RangeError(
            'Reconciliation history entry findingCount must equal mismatchCount + unmatchedCount + ambiguousCount.',
        );
    }
    return {
        entryId,
        reportKind: input.reportKind,
        asOf: asOf.toISOString(),
        generatedAt: generatedAt.toISOString(),
        sourceName,
        status: input.status,
        transactionCount: input.transactionCount,
        findingCount: input.findingCount,
        mismatchCount: input.mismatchCount,
        unmatchedCount: input.unmatchedCount,
        ambiguousCount: input.ambiguousCount,
        reportDigest: ledgerReconciliationReportDigest(input.reportText),
    };
}

export function createLedgerReconciliationHistory(options: {
    readonly sourceName: string;
    readonly createdAt: Date;
}): LedgerReconciliationHistory {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Reconciliation history requires a non-empty sourceName.');
    }
    if (!(options.createdAt instanceof Date) || !Number.isFinite(options.createdAt.getTime())) {
        throw new RangeError('Reconciliation history createdAt must be a valid Date.');
    }
    return {
        schemaVersion: 1,
        sourceName: options.sourceName,
        createdAt: options.createdAt.toISOString(),
        entryCount: 0,
        reconciledCount: 0,
        differencesFoundCount: 0,
        findingCount: 0,
        entries: [],
    };
}

export function appendLedgerReconciliationHistoryEntry(
    history: LedgerReconciliationHistory,
    entry: LedgerReconciliationHistoryEntry,
): LedgerReconciliationHistory {
    validateLedgerReconciliationHistory(history);
    validateLedgerReconciliationHistoryEntry(entry);
    if (history.entries.some((existing) => existing.entryId === entry.entryId)) {
        throw new RangeError(
            `Reconciliation history already contains entry "${entry.entryId}"; an entry id is recorded once.`,
        );
    }
    if (
        history.entries.some(
            (existing) =>
                existing.reportDigest === entry.reportDigest &&
                existing.sourceName === entry.sourceName &&
                existing.asOf === entry.asOf,
        )
    ) {
        throw new RangeError(
            `Reconciliation history already contains the ${entry.reportKind} run for "${entry.sourceName}" as of ${entry.asOf}; a run is recorded once.`,
        );
    }
    return withCounts({ ...history, entries: [...history.entries, entry] });
}

export function validateLedgerReconciliationHistoryEntry(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Reconciliation history entry must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'entryId',
                'reportKind',
                'asOf',
                'generatedAt',
                'sourceName',
                'status',
                'transactionCount',
                'findingCount',
                'mismatchCount',
                'unmatchedCount',
                'ambiguousCount',
                'reportDigest',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Reconciliation history entry has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireNonEmptyString(value['entryId'], 'Reconciliation history entry entryId');
    if (
        typeof value['reportKind'] !== 'string' ||
        !(REPORT_KINDS as readonly string[]).includes(value['reportKind'])
    ) {
        throw new RangeError('Reconciliation history entry reportKind is not supported.');
    }
    requireCanonicalTimestampString(value['asOf'], 'Reconciliation history entry asOf');
    requireCanonicalTimestampString(
        value['generatedAt'],
        'Reconciliation history entry generatedAt',
    );
    requireNonEmptyString(value['sourceName'], 'Reconciliation history entry sourceName');
    if (value['status'] !== 'reconciled' && value['status'] !== 'differences-found') {
        throw new RangeError('Reconciliation history entry status is not supported.');
    }
    let findingSum = 0;
    for (const key of [
        'transactionCount',
        'findingCount',
        'mismatchCount',
        'unmatchedCount',
        'ambiguousCount',
    ] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(
                `Reconciliation history entry ${key} must be a non-negative integer.`,
            );
        }
        if (key !== 'transactionCount' && key !== 'findingCount') {
            findingSum += value[key];
        }
    }
    if (findingSum !== value['findingCount']) {
        throw new RangeError(
            'Reconciliation history entry findingCount must equal mismatchCount + unmatchedCount + ambiguousCount.',
        );
    }
    if (
        typeof value['reportDigest'] !== 'string' ||
        !/^[0-9a-f]{64}$/.test(value['reportDigest'])
    ) {
        throw new RangeError(
            'Reconciliation history entry reportDigest must be a lowercase 64-hex SHA-256 digest.',
        );
    }
}

export function validateLedgerReconciliationHistory(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Reconciliation history must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'createdAt',
                'entryCount',
                'reconciledCount',
                'differencesFoundCount',
                'findingCount',
                'entries',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Reconciliation history has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Reconciliation history schemaVersion must be 1.');
    }
    if (typeof value['sourceName'] !== 'string' || value['sourceName'].trim().length === 0) {
        throw new RangeError('Reconciliation history requires a non-empty sourceName.');
    }
    requireCanonicalTimestampString(value['createdAt'], 'Reconciliation history createdAt');
    for (const key of [
        'entryCount',
        'reconciledCount',
        'differencesFoundCount',
        'findingCount',
    ] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(`Reconciliation history ${key} must be a non-negative integer.`);
        }
    }
    const entries = value['entries'];
    if (!Array.isArray(entries)) {
        throw new RangeError('Reconciliation history entries must be an array.');
    }
    const seenIds = new Set<string>();
    const seenRuns = new Set<string>();
    let reconciledCount = 0;
    let differencesFoundCount = 0;
    let findingCount = 0;
    for (const raw of entries as readonly unknown[]) {
        validateLedgerReconciliationHistoryEntry(raw);
        const entry = raw as LedgerReconciliationHistoryEntry;
        if (seenIds.has(entry.entryId)) {
            throw new RangeError(
                `Reconciliation history contains entry "${entry.entryId}" more than once.`,
            );
        }
        seenIds.add(entry.entryId);
        const runKey = JSON.stringify([entry.reportDigest, entry.sourceName, entry.asOf]);
        if (seenRuns.has(runKey)) {
            throw new RangeError('Reconciliation history contains the same run more than once.');
        }
        seenRuns.add(runKey);
        if (entry.status === 'reconciled') {
            reconciledCount += 1;
        } else {
            differencesFoundCount += 1;
        }
        findingCount += entry.findingCount;
    }
    if (value['entryCount'] !== entries.length) {
        throw new RangeError('Reconciliation history entryCount does not match its entries.');
    }
    if (
        value['reconciledCount'] !== reconciledCount ||
        value['differencesFoundCount'] !== differencesFoundCount ||
        value['findingCount'] !== findingCount
    ) {
        throw new RangeError('Reconciliation history counts do not match its entries.');
    }
}

export function serializeLedgerReconciliationHistory(history: LedgerReconciliationHistory): string {
    validateLedgerReconciliationHistory(history);
    return `${JSON.stringify(history, null, 2)}\n`;
}

export function parseLedgerReconciliationHistory(text: string): LedgerReconciliationHistory {
    if (
        typeof text !== 'string' ||
        Buffer.byteLength(text, 'utf8') > LEDGER_RECONCILIATION_HISTORY_MAX_BYTES
    ) {
        throw new RangeError(
            `Reconciliation history exceeds the ${String(LEDGER_RECONCILIATION_HISTORY_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Reconciliation history is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerReconciliationHistory(parsed);
    return parsed as LedgerReconciliationHistory;
}

function withCounts(history: LedgerReconciliationHistory): LedgerReconciliationHistory {
    let reconciledCount = 0;
    let differencesFoundCount = 0;
    let findingCount = 0;
    for (const entry of history.entries) {
        if (entry.status === 'reconciled') {
            reconciledCount += 1;
        } else {
            differencesFoundCount += 1;
        }
        findingCount += entry.findingCount;
    }
    return {
        ...history,
        entryCount: history.entries.length,
        reconciledCount,
        differencesFoundCount,
        findingCount,
    };
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value;
}

function requireCanonicalTimestampString(value: unknown, label: string): void {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
