import {
    validateInvestmentLedgerImportOutcomeReport,
    type InvestmentLedgerImportOutcomeReport,
} from './InvestmentLedgerImportRecovery.js';

/**
 * Durable collection of partial-import outcome reports.
 *
 * A single outcome report (`InvestmentLedgerImportOutcomeReport`) is
 * the per-row record of one partial import: which rows committed,
 * which were skipped and why, bound to its preview by
 * `sessionChecksum` so a later resume can verify it. On its own it
 * is a loose file an operator can lose; this collection is the
 * durable home for all of them — one JSON document, append-only,
 * with recomputed counts — that the backup bundle carries
 * (`PFO-BACKTEST-BACKUP` format version 3) and restore verifies.
 *
 * Append-only, like the findings log: a report is identified by its
 * source, parse time and session checksum, and an exact duplicate
 * (same source, same `parsedAt`, same `sessionChecksum`) is refused
 * instead of stored twice — re-running the same import must not
 * double-count its outcome. There is no delete, prune or expire
 * operation: outcome history is audit history. Counts are always
 * recomputed from the stored reports, so a hand-edited count fails
 * validation instead of being trusted.
 *
 * `committedCount` counts rows that landed in the ledger
 * (`committed`, `committed-with-review` and `already-committed`);
 * `skippedCount` counts rows that did not (`skipped-invalid`,
 * `skipped-duplicate`, `skipped-suspected-duplicate`).
 */

export const INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_MAX_BYTES = 10 * 1024 * 1024;

export const INVESTMENT_LEDGER_IMPORT_OUTCOME_COLLECTION_SCHEMA_VERSION = 1;

export interface InvestmentLedgerImportOutcomeCollection {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly reportCount: number;
    readonly committedCount: number;
    readonly skippedCount: number;
    readonly reports: readonly InvestmentLedgerImportOutcomeReport[];
}

export function createImportOutcomeReportCollection(options: {
    readonly sourceName: string;
    readonly createdAt: Date;
}): InvestmentLedgerImportOutcomeCollection {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Import outcome report collection requires a non-empty sourceName.');
    }
    if (!(options.createdAt instanceof Date) || !Number.isFinite(options.createdAt.getTime())) {
        throw new RangeError('Import outcome report collection createdAt must be a valid Date.');
    }
    return {
        schemaVersion: 1,
        sourceName: options.sourceName,
        createdAt: options.createdAt.toISOString(),
        reportCount: 0,
        committedCount: 0,
        skippedCount: 0,
        reports: [],
    };
}

export function appendImportOutcomeReportToCollection(
    collection: InvestmentLedgerImportOutcomeCollection,
    report: InvestmentLedgerImportOutcomeReport,
): InvestmentLedgerImportOutcomeCollection {
    validateInvestmentLedgerImportOutcomeCollection(collection);
    validateInvestmentLedgerImportOutcomeReport(report);
    if (
        collection.reports.some(
            (existing) =>
                existing.sourceName === report.sourceName &&
                existing.parsedAt === report.parsedAt &&
                existing.sessionChecksum === report.sessionChecksum &&
                existing.committedAt === report.committedAt,
        )
    ) {
        throw new RangeError(
            `Import outcome report collection already contains the outcome for "${report.sourceName}" parsed at ${report.parsedAt}; an import outcome is recorded once.`,
        );
    }
    return withCounts({ ...collection, reports: [...collection.reports, report] });
}

export function validateInvestmentLedgerImportOutcomeCollection(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Import outcome report collection must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'createdAt',
                'reportCount',
                'committedCount',
                'skippedCount',
                'reports',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Import outcome report collection has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Import outcome report collection schemaVersion must be 1.');
    }
    if (typeof value['sourceName'] !== 'string' || value['sourceName'].trim().length === 0) {
        throw new RangeError('Import outcome report collection requires a non-empty sourceName.');
    }
    requireCanonicalTimestampString(
        value['createdAt'],
        'Import outcome report collection createdAt',
    );
    for (const key of ['reportCount', 'committedCount', 'skippedCount'] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(
                `Import outcome report collection ${key} must be a non-negative integer.`,
            );
        }
    }
    const reports = value['reports'];
    if (!Array.isArray(reports)) {
        throw new RangeError('Import outcome report collection reports must be an array.');
    }
    let committedCount = 0;
    let skippedCount = 0;
    const seen = new Set<string>();
    for (const raw of reports as readonly unknown[]) {
        validateInvestmentLedgerImportOutcomeReport(raw);
        const report = raw as InvestmentLedgerImportOutcomeReport;
        const key = JSON.stringify([
            report.sourceName,
            report.parsedAt,
            report.sessionChecksum,
            report.committedAt,
        ]);
        if (seen.has(key)) {
            throw new RangeError(
                'Import outcome report collection contains a duplicate outcome report.',
            );
        }
        seen.add(key);
        committedCount +=
            report.committedCount + report.committedWithReviewCount + report.alreadyCommittedCount;
        skippedCount +=
            report.skippedInvalidCount +
            report.skippedDuplicateCount +
            report.skippedSuspectedCount +
            report.skippedNotApprovedCount;
    }
    if (value['reportCount'] !== reports.length) {
        throw new RangeError(
            'Import outcome report collection reportCount does not match its reports.',
        );
    }
    if (value['committedCount'] !== committedCount) {
        throw new RangeError(
            'Import outcome report collection committedCount does not match its reports.',
        );
    }
    if (value['skippedCount'] !== skippedCount) {
        throw new RangeError(
            'Import outcome report collection skippedCount does not match its reports.',
        );
    }
}

export function serializeImportOutcomeReportCollection(
    collection: InvestmentLedgerImportOutcomeCollection,
): string {
    validateInvestmentLedgerImportOutcomeCollection(collection);
    return `${JSON.stringify(collection, null, 2)}\n`;
}

export function parseImportOutcomeReportCollection(
    text: string,
): InvestmentLedgerImportOutcomeCollection {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Import outcome report collection is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateInvestmentLedgerImportOutcomeCollection(parsed);
    return parsed as InvestmentLedgerImportOutcomeCollection;
}

function withCounts(
    collection: InvestmentLedgerImportOutcomeCollection,
): InvestmentLedgerImportOutcomeCollection {
    let committedCount = 0;
    let skippedCount = 0;
    for (const report of collection.reports) {
        committedCount +=
            report.committedCount + report.committedWithReviewCount + report.alreadyCommittedCount;
        skippedCount +=
            report.skippedInvalidCount +
            report.skippedDuplicateCount +
            report.skippedSuspectedCount +
            report.skippedNotApprovedCount;
    }
    return {
        ...collection,
        reportCount: collection.reports.length,
        committedCount,
        skippedCount,
    };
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
