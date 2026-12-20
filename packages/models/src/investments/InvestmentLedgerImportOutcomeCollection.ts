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
 * Append-only, like the findings log. One import session — identified
 * by source, parse time and session checksum — legitimately produces
 * several reports over its life: the partial commit, then each resume
 * (and any re-run), each covering every submitted row again with the
 * rows' then-current outcomes. A report is therefore identified by
 * its session plus `committedAt`, and an exact duplicate (same
 * source, same `parsedAt`, same `sessionChecksum`, same
 * `committedAt`) is refused instead of stored twice. Reports of one
 * session must describe the same submitted rows (same candidate
 * count and per-row transaction identity); a conflicting report for
 * the session is refused. There is no delete, prune or expire
 * operation: outcome history is audit history.
 *
 * Collection counts are each submitted row's FINAL outcome across
 * its session's reports (latest `committedAt` wins), never a sum
 * over reports: summing would count a row committed in the partial
 * commit again as `already-committed` on resume, and count a
 * not-approved row as skipped even after a resume lands it.
 * Re-running the same import therefore cannot double-count its
 * outcome. `committedCount` counts rows whose final outcome landed
 * in the ledger (`committed`, `committed-with-review`,
 * `already-committed`); `skippedCount` counts rows whose final
 * outcome did not (`skipped-invalid`, `skipped-duplicate`,
 * `skipped-suspected-duplicate`, `skipped-not-approved`).
 *
 * Counts are always recomputed from the stored reports, so a
 * hand-edited count fails validation instead of being trusted. One
 * migration allowance: collections written before final-outcome
 * counting stored per-report sums; validation still accepts counts
 * that match that legacy definition exactly, so an old backup
 * restores instead of failing, and the next append rewrites the
 * counts on the final-outcome basis. New collections are only ever
 * written with final-outcome counts.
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
            `Import outcome report collection already contains the outcome for "${report.sourceName}" parsed at ${report.parsedAt} committed at ${report.committedAt}; the same outcome report is recorded once. A later resume of the session is a new report with a later committedAt.`,
        );
    }
    assertSessionReportsConsistent([...collection.reports, report]);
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
    const seen = new Set<string>();
    const validatedReports: InvestmentLedgerImportOutcomeReport[] = [];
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
        validatedReports.push(report);
    }
    assertSessionReportsConsistent(validatedReports);
    if (value['reportCount'] !== reports.length) {
        throw new RangeError(
            'Import outcome report collection reportCount does not match its reports.',
        );
    }
    const counts = finalOutcomeCounts(validatedReports);
    const legacy = legacySummedCounts(validatedReports);
    const matchesFinal =
        value['committedCount'] === counts.committedCount &&
        value['skippedCount'] === counts.skippedCount;
    const matchesLegacy =
        value['committedCount'] === legacy.committedCount &&
        value['skippedCount'] === legacy.skippedCount;
    if (!matchesFinal && !matchesLegacy) {
        throw new RangeError(
            'Import outcome report collection committedCount/skippedCount do not match its reports (final per-row outcomes across the partial and resume reports).',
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
    const counts = finalOutcomeCounts(collection.reports);
    return {
        ...collection,
        reportCount: collection.reports.length,
        committedCount: counts.committedCount,
        skippedCount: counts.skippedCount,
    };
}

const LANDED_OUTCOMES: ReadonlySet<string> = new Set([
    'committed',
    'committed-with-review',
    'already-committed',
]);

function sessionKeyOf(report: InvestmentLedgerImportOutcomeReport): string {
    return JSON.stringify([report.sourceName, report.parsedAt, report.sessionChecksum]);
}

/**
 * Each submitted row's final outcome: reports of one session are
 * applied in `committedAt` order (a partial commit, then its
 * resumes), so a row's outcome in the session's latest report is
 * the one that counts. Distinct sessions never share rows.
 */
function finalOutcomeCounts(reports: readonly InvestmentLedgerImportOutcomeReport[]): {
    committedCount: number;
    skippedCount: number;
} {
    const ordered = reports
        .map((report, position) => ({ report, position }))
        .sort((a, b) =>
            a.report.committedAt < b.report.committedAt
                ? -1
                : a.report.committedAt > b.report.committedAt
                  ? 1
                  : a.position - b.position,
        );
    const finalOutcomeByRow = new Map<string, string>();
    for (const { report } of ordered) {
        const sessionKey = sessionKeyOf(report);
        for (const row of report.rows) {
            finalOutcomeByRow.set(JSON.stringify([sessionKey, row.index]), row.outcome);
        }
    }
    let committedCount = 0;
    let skippedCount = 0;
    for (const outcome of finalOutcomeByRow.values()) {
        if (LANDED_OUTCOMES.has(outcome)) {
            committedCount += 1;
        } else {
            skippedCount += 1;
        }
    }
    return { committedCount, skippedCount };
}

/**
 * The pre-fix definition (sum over reports), accepted by validation
 * only so collections stored before final-outcome counting still
 * restore; never written by create/append.
 */
function legacySummedCounts(reports: readonly InvestmentLedgerImportOutcomeReport[]): {
    committedCount: number;
    skippedCount: number;
} {
    let committedCount = 0;
    let skippedCount = 0;
    for (const report of reports) {
        committedCount +=
            report.committedCount + report.committedWithReviewCount + report.alreadyCommittedCount;
        skippedCount +=
            report.skippedInvalidCount +
            report.skippedDuplicateCount +
            report.skippedSuspectedCount +
            // Reports persisted before partial approval omit this count.
            ((report.skippedNotApprovedCount as number | undefined) ?? 0);
    }
    return { committedCount, skippedCount };
}

/**
 * Reports of one session must describe the same submitted rows:
 * same candidate count and, per row index, the same transaction
 * identity. A report that reuses a session identity for different
 * rows would make final-outcome counting meaningless, so it is
 * refused rather than merged.
 */
function assertSessionReportsConsistent(
    reports: readonly InvestmentLedgerImportOutcomeReport[],
): void {
    const rowsBySession = new Map<string, readonly string[]>();
    for (const report of reports) {
        const sessionKey = sessionKeyOf(report);
        const rowIdentities = report.rows.map((row) =>
            JSON.stringify([row.transactionId ?? null, row.fingerprint ?? null]),
        );
        const existing = rowsBySession.get(sessionKey);
        if (existing === undefined) {
            rowsBySession.set(sessionKey, rowIdentities);
            continue;
        }
        if (
            existing.length !== rowIdentities.length ||
            existing.some((identity, index) => identity !== rowIdentities[index])
        ) {
            throw new RangeError(
                `Import outcome report collection contains conflicting reports for the import session "${report.sourceName}" parsed at ${report.parsedAt}: reports of one session must describe the same submitted rows.`,
            );
        }
    }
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
