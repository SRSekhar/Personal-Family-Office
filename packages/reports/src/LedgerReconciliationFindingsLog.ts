import {
    validateInvestmentLedgerReconciliationReport,
    type InvestmentLedgerReconciliationReportData,
    type LedgerReconciliationFinding,
    type LedgerReconciliationStatus,
} from './InvestmentLedgerReconciliationReport.js';

/**
 * Periodic reconciliation checks with a durable, append-only findings
 * log.
 *
 * The reconciliation report (`createInvestmentLedgerReconciliationReport`)
 * is a one-shot comparison: it says what differed at one cutoff and then
 * it is gone. An operator who reconciles monthly needs to know, months
 * later, which checks ran, what each one found, and whether anything was
 * ever resolved — without the log itself changing the ledger. This module
 * is that record:
 *
 * - `planReconciliationChecks` / `nextScheduledReconciliationCheck` /
 *   `isReconciliationCheckDue` are pure schedule planning. A schedule is
 *   an explicit start date plus an explicit interval in days; there is no
 *   timer, no background job and no automatic run in this module. An
 *   operator (or a separately approved job) runs the check and appends
 *   the result. Nothing here ever runs a check by itself.
 * - `appendReconciliationCheckToLog` records one report as one log entry.
 *   The entry carries the report's status, cutoff, counts and full
 *   findings, plus a checksum over its content. Appending returns a new
 *   log; the input log is never mutated.
 * - `validateLedgerReconciliationFindingsLog` recomputes every count,
 *   every entry checksum and the entry sequence from the stored data, so
 *   a hand-edited log claiming fewer findings, a missing check or a
 *   reordered history is rejected.
 *
 * The log never auto-corrects anything: it records findings only. There
 * is no delete, prune, expire, remove or clear API — a check that ran
 * stays in the log, and a finding that was resolved stays recorded as
 * found at its check, with the later clean check recorded beside it.
 * Keep-all until the retention policy is approved.
 */

export interface LedgerReconciliationSchedule {
    /** First scheduled check date (UTC). */
    readonly startDate: Date;
    /** Days between checks; 1–366. Explicit — never defaulted. */
    readonly intervalDays: number;
}

export interface LedgerReconciliationFindingsLogEntry {
    /** 1-based position in the log; contiguous, never reused. */
    readonly sequence: number;
    /**
     * Content-bound id: `REC-<sequence>-<entryChecksum>`. Two entries
     * for the same report content at the same sequence cannot exist.
     */
    readonly checkId: string;
    readonly sourceName: string;
    readonly asOf: string;
    readonly generatedAt: string;
    readonly checkedAt: string;
    readonly checkedBy?: string;
    readonly status: LedgerReconciliationStatus;
    readonly positionsAvailable: boolean;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    readonly findingCount: number;
    /** Full findings snapshot from the report, in report order. */
    readonly findings: readonly LedgerReconciliationFinding[];
    /**
     * FNV-1a checksum over the canonical JSON of the entry content
     * (everything above except `checkId` and this field). It detects
     * accidental edits; it is not a cryptographic digest.
     */
    readonly entryChecksum: string;
}

export interface LedgerReconciliationFindingsLog {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly totalChecks: number;
    readonly reconciledChecks: number;
    readonly checksWithFindings: number;
    readonly totalFindings: number;
    readonly totalMismatches: number;
    readonly totalUnmatched: number;
    readonly totalAmbiguous: number;
    readonly entries: readonly LedgerReconciliationFindingsLogEntry[];
}

export interface AppendReconciliationCheckOptions {
    /** Explicit check timestamp so the log entry is reproducible. */
    readonly checkedAt: Date;
    /** Person or process that ran the check; recorded when supplied. */
    readonly checkedBy?: string;
}

const FINDING_CATEGORIES = ['mismatch', 'unmatched', 'ambiguous'] as const;

export function createLedgerReconciliationFindingsLog(
    sourceName: string,
    createdAt: Date,
): LedgerReconciliationFindingsLog {
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger reconciliation findings log requires a non-empty sourceName.');
    }
    if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) {
        throw new RangeError('Ledger reconciliation findings log createdAt must be a valid Date.');
    }
    const log: LedgerReconciliationFindingsLog = {
        schemaVersion: 1,
        sourceName: sourceName.trim(),
        createdAt: createdAt.toISOString(),
        totalChecks: 0,
        reconciledChecks: 0,
        checksWithFindings: 0,
        totalFindings: 0,
        totalMismatches: 0,
        totalUnmatched: 0,
        totalAmbiguous: 0,
        entries: [],
    };
    validateLedgerReconciliationFindingsLog(log);
    return log;
}

export function planReconciliationChecks(
    schedule: LedgerReconciliationSchedule,
    endDate: Date,
): readonly string[] {
    const { startDate, intervalDays } = validateSchedule(schedule);
    if (!(endDate instanceof Date) || !Number.isFinite(endDate.getTime())) {
        throw new RangeError('Reconciliation schedule endDate must be a valid Date.');
    }
    if (startDate.getTime() > endDate.getTime()) {
        throw new RangeError('Reconciliation schedule startDate must not be after endDate.');
    }
    const dueDates: string[] = [];
    let current = startDate.getTime();
    while (current <= endDate.getTime()) {
        dueDates.push(new Date(current).toISOString());
        current += intervalDays * 24 * 60 * 60 * 1000;
    }
    return dueDates;
}

export function nextScheduledReconciliationCheck(
    schedule: LedgerReconciliationSchedule,
    lastCheckedAt: Date | null,
): string {
    const { startDate, intervalDays } = validateSchedule(schedule);
    if (lastCheckedAt !== null) {
        if (!(lastCheckedAt instanceof Date) || !Number.isFinite(lastCheckedAt.getTime())) {
            throw new RangeError('Reconciliation lastCheckedAt must be a valid Date or null.');
        }
    }
    if (lastCheckedAt === null || lastCheckedAt.getTime() < startDate.getTime()) {
        return startDate.toISOString();
    }
    const elapsedDays = Math.floor(
        (lastCheckedAt.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000),
    );
    const periodsElapsed = Math.floor(elapsedDays / intervalDays);
    const next = startDate.getTime() + (periodsElapsed + 1) * intervalDays * 24 * 60 * 60 * 1000;
    return new Date(next).toISOString();
}

export function isReconciliationCheckDue(
    schedule: LedgerReconciliationSchedule,
    lastCheckedAt: Date | null,
    now: Date,
): boolean {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new RangeError('Reconciliation check now must be a valid Date.');
    }
    return (
        new Date(nextScheduledReconciliationCheck(schedule, lastCheckedAt)).getTime() <=
        now.getTime()
    );
}

export function appendReconciliationCheckToLog(
    log: LedgerReconciliationFindingsLog,
    report: InvestmentLedgerReconciliationReportData,
    options: AppendReconciliationCheckOptions,
): LedgerReconciliationFindingsLog {
    validateLedgerReconciliationFindingsLog(log);
    validateInvestmentLedgerReconciliationReport(report);
    if (report.sourceName !== log.sourceName) {
        throw new RangeError(
            'Ledger reconciliation report sourceName does not match the findings log sourceName.',
        );
    }
    if (!(options.checkedAt instanceof Date) || !Number.isFinite(options.checkedAt.getTime())) {
        throw new RangeError('Ledger reconciliation check checkedAt must be a valid Date.');
    }
    const checkedBy = options.checkedBy?.trim();
    if (options.checkedBy !== undefined && checkedBy === '') {
        throw new RangeError(
            'Ledger reconciliation check checkedBy must be non-empty when provided.',
        );
    }
    const sequence = log.entries.length + 1;
    const entryContent = {
        sequence,
        sourceName: log.sourceName,
        asOf: report.asOf,
        generatedAt: report.generatedAt,
        checkedAt: options.checkedAt.toISOString(),
        checkedBy: checkedBy ?? null,
        status: report.status,
        positionsAvailable: report.positionsAvailable,
        mismatchCount: report.mismatchCount,
        unmatchedCount: report.unmatchedCount,
        ambiguousCount: report.ambiguousCount,
        findingCount: report.findingCount,
        findings: report.findings,
    };
    const entryChecksum = fnv1aHex(JSON.stringify(entryContent));
    const checkId = `REC-${String(sequence)}-${entryChecksum}`;
    // The stored entry carries `checkedBy` only when it was supplied;
    // the checksum above uses a null placeholder for the absent case.
    const storedEntry: LedgerReconciliationFindingsLogEntry =
        checkedBy === undefined
            ? {
                  sequence,
                  checkId,
                  sourceName: log.sourceName,
                  asOf: report.asOf,
                  generatedAt: report.generatedAt,
                  checkedAt: options.checkedAt.toISOString(),
                  status: report.status,
                  positionsAvailable: report.positionsAvailable,
                  mismatchCount: report.mismatchCount,
                  unmatchedCount: report.unmatchedCount,
                  ambiguousCount: report.ambiguousCount,
                  findingCount: report.findingCount,
                  findings: [...report.findings],
                  entryChecksum,
              }
            : {
                  sequence,
                  checkId,
                  sourceName: log.sourceName,
                  asOf: report.asOf,
                  generatedAt: report.generatedAt,
                  checkedAt: options.checkedAt.toISOString(),
                  checkedBy,
                  status: report.status,
                  positionsAvailable: report.positionsAvailable,
                  mismatchCount: report.mismatchCount,
                  unmatchedCount: report.unmatchedCount,
                  ambiguousCount: report.ambiguousCount,
                  findingCount: report.findingCount,
                  findings: [...report.findings],
                  entryChecksum,
              };
    const entries = [...log.entries, storedEntry];
    const nextLog: LedgerReconciliationFindingsLog = {
        schemaVersion: 1,
        sourceName: log.sourceName,
        createdAt: log.createdAt,
        totalChecks: entries.length,
        reconciledChecks: entries.filter((item) => item.status === 'reconciled').length,
        checksWithFindings: entries.filter((item) => item.findingCount > 0).length,
        totalFindings: entries.reduce((total, item) => total + item.findingCount, 0),
        totalMismatches: entries.reduce((total, item) => total + item.mismatchCount, 0),
        totalUnmatched: entries.reduce((total, item) => total + item.unmatchedCount, 0),
        totalAmbiguous: entries.reduce((total, item) => total + item.ambiguousCount, 0),
        entries,
    };
    validateLedgerReconciliationFindingsLog(nextLog);
    return nextLog;
}

export function latestReconciliationCheck(
    log: LedgerReconciliationFindingsLog,
): LedgerReconciliationFindingsLogEntry | null {
    validateLedgerReconciliationFindingsLog(log);
    const entries = log.entries;
    return entries.length === 0
        ? null
        : (entries[entries.length - 1] as LedgerReconciliationFindingsLogEntry);
}

export function validateLedgerReconciliationFindingsLog(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger reconciliation findings log must be an object.');
    }
    const log = value;
    if (log['schemaVersion'] !== 1) {
        throw new RangeError('Unsupported ledger reconciliation findings log schema version.');
    }
    const sourceName = log['sourceName'];
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger reconciliation findings log requires a non-empty sourceName.');
    }
    const createdAt = log['createdAt'];
    if (typeof createdAt !== 'string') {
        throw new RangeError(
            'Ledger reconciliation findings log createdAt must be a canonical ISO-8601 UTC timestamp.',
        );
    }
    requireCanonicalTimestampString(createdAt, 'Ledger reconciliation findings log createdAt');
    const entries = log['entries'];
    if (!Array.isArray(entries)) {
        throw new RangeError('Ledger reconciliation findings log entries must be an array.');
    }
    const seenCheckIds = new Set<string>();
    let reconciledChecks = 0;
    let checksWithFindings = 0;
    let totalFindings = 0;
    let totalMismatches = 0;
    let totalUnmatched = 0;
    let totalAmbiguous = 0;
    for (const [position, rawEntry] of (entries as readonly unknown[]).entries()) {
        if (!isRecord(rawEntry)) {
            throw new RangeError('Ledger reconciliation findings log entry must be an object.');
        }
        const sequence = position + 1;
        if (rawEntry['sequence'] !== sequence) {
            throw new RangeError(
                'Ledger reconciliation findings log entry sequences must be contiguous from 1 without gaps.',
            );
        }
        if (rawEntry['sourceName'] !== sourceName) {
            throw new RangeError(
                'Ledger reconciliation findings log entry sourceName must match the log sourceName.',
            );
        }
        const asOf = rawEntry['asOf'];
        const generatedAt = rawEntry['generatedAt'];
        const checkedAt = rawEntry['checkedAt'];
        if (
            typeof asOf !== 'string' ||
            typeof generatedAt !== 'string' ||
            typeof checkedAt !== 'string'
        ) {
            throw new RangeError(
                'Ledger reconciliation findings log entry timestamps must be canonical ISO-8601 UTC timestamps.',
            );
        }
        requireCanonicalTimestampString(asOf, 'Ledger reconciliation findings log entry asOf');
        requireCanonicalTimestampString(
            generatedAt,
            'Ledger reconciliation findings log entry generatedAt',
        );
        requireCanonicalTimestampString(
            checkedAt,
            'Ledger reconciliation findings log entry checkedAt',
        );
        const checkedBy = rawEntry['checkedBy'];
        if (
            checkedBy !== undefined &&
            (typeof checkedBy !== 'string' || checkedBy.trim().length === 0)
        ) {
            throw new RangeError(
                'Ledger reconciliation findings log entry checkedBy must be a non-empty string when present.',
            );
        }
        const status = rawEntry['status'];
        if (status !== 'reconciled' && status !== 'differences-found') {
            throw new RangeError(
                'Ledger reconciliation findings log entry status must be reconciled or differences-found.',
            );
        }
        const positionsAvailable = rawEntry['positionsAvailable'];
        if (typeof positionsAvailable !== 'boolean') {
            throw new RangeError(
                'Ledger reconciliation findings log entry positionsAvailable must be a boolean.',
            );
        }
        const findings = rawEntry['findings'];
        if (!Array.isArray(findings)) {
            throw new RangeError(
                'Ledger reconciliation findings log entry findings must be an array.',
            );
        }
        let mismatchCount = 0;
        let unmatchedCount = 0;
        let ambiguousCount = 0;
        for (const rawFinding of findings as readonly unknown[]) {
            if (!isRecord(rawFinding)) {
                throw new RangeError(
                    'Ledger reconciliation findings log finding must be an object.',
                );
            }
            const category = rawFinding['category'];
            if (
                typeof category !== 'string' ||
                !(FINDING_CATEGORIES as readonly string[]).includes(category)
            ) {
                throw new RangeError(
                    'Ledger reconciliation findings log finding category must be mismatch, unmatched or ambiguous.',
                );
            }
            const reason = rawFinding['reason'];
            if (typeof reason !== 'string' || reason.trim().length === 0) {
                throw new RangeError(
                    'Ledger reconciliation findings log finding requires a non-empty reason.',
                );
            }
            const transactionIds = rawFinding['transactionIds'];
            if (
                !Array.isArray(transactionIds) ||
                !transactionIds.every((id) => typeof id === 'string' && id.trim().length > 0)
            ) {
                throw new RangeError(
                    'Ledger reconciliation findings log finding transactionIds must be an array of non-empty strings.',
                );
            }
            if (category === 'mismatch') {
                mismatchCount += 1;
            } else if (category === 'unmatched') {
                unmatchedCount += 1;
            } else {
                ambiguousCount += 1;
            }
        }
        if (rawEntry['mismatchCount'] !== mismatchCount) {
            throw new RangeError(
                'Ledger reconciliation findings log entry mismatchCount must equal the number of mismatch findings.',
            );
        }
        if (rawEntry['unmatchedCount'] !== unmatchedCount) {
            throw new RangeError(
                'Ledger reconciliation findings log entry unmatchedCount must equal the number of unmatched findings.',
            );
        }
        if (rawEntry['ambiguousCount'] !== ambiguousCount) {
            throw new RangeError(
                'Ledger reconciliation findings log entry ambiguousCount must equal the number of ambiguous findings.',
            );
        }
        if (rawEntry['findingCount'] !== findings.length) {
            throw new RangeError(
                'Ledger reconciliation findings log entry findingCount must equal the number of findings.',
            );
        }
        const reconciled = findings.length === 0 && positionsAvailable;
        if ((status === 'reconciled') !== reconciled) {
            throw new RangeError(
                'Ledger reconciliation findings log entry status must be reconciled exactly when there are no findings and positions are available.',
            );
        }
        const entryChecksum = rawEntry['entryChecksum'];
        if (typeof entryChecksum !== 'string' || !/^[0-9a-f]{8}$/.test(entryChecksum)) {
            throw new RangeError(
                'Ledger reconciliation findings log entry entryChecksum must be an 8-digit lowercase hex checksum.',
            );
        }
        const recomputed = fnv1aHex(
            JSON.stringify({
                sequence,
                sourceName,
                asOf,
                generatedAt,
                checkedAt,
                checkedBy: checkedBy ?? null,
                status,
                positionsAvailable,
                mismatchCount,
                unmatchedCount,
                ambiguousCount,
                findingCount: findings.length,
                findings,
            }),
        );
        if (recomputed !== entryChecksum) {
            throw new RangeError(
                'Ledger reconciliation findings log entry entryChecksum does not match the entry content; the entry was edited.',
            );
        }
        const checkId = rawEntry['checkId'];
        if (typeof checkId !== 'string' || checkId !== `REC-${String(sequence)}-${entryChecksum}`) {
            throw new RangeError(
                'Ledger reconciliation findings log entry checkId must be REC-<sequence>-<entryChecksum>.',
            );
        }
        if (seenCheckIds.has(checkId)) {
            throw new RangeError('Ledger reconciliation findings log checkIds must be unique.');
        }
        seenCheckIds.add(checkId);
        if (status === 'reconciled') {
            reconciledChecks += 1;
        }
        if (findings.length > 0) {
            checksWithFindings += 1;
        }
        totalFindings += findings.length;
        totalMismatches += mismatchCount;
        totalUnmatched += unmatchedCount;
        totalAmbiguous += ambiguousCount;
    }
    const totals: ReadonlyArray<readonly [string, number]> = [
        ['totalChecks', entries.length],
        ['reconciledChecks', reconciledChecks],
        ['checksWithFindings', checksWithFindings],
        ['totalFindings', totalFindings],
        ['totalMismatches', totalMismatches],
        ['totalUnmatched', totalUnmatched],
        ['totalAmbiguous', totalAmbiguous],
    ];
    for (const [key, expected] of totals) {
        if (log[key] !== expected) {
            throw new RangeError(
                `Ledger reconciliation findings log ${key} must equal the value recomputed from its entries.`,
            );
        }
    }
}

function validateSchedule(schedule: LedgerReconciliationSchedule): {
    startDate: Date;
    intervalDays: number;
} {
    if (!isRecord(schedule)) {
        throw new RangeError('Reconciliation schedule must be an object.');
    }
    const startDate = schedule.startDate;
    if (!(startDate instanceof Date) || !Number.isFinite(startDate.getTime())) {
        throw new RangeError('Reconciliation schedule startDate must be a valid Date.');
    }
    const intervalDays = schedule.intervalDays;
    if (
        typeof intervalDays !== 'number' ||
        !Number.isInteger(intervalDays) ||
        intervalDays < 1 ||
        intervalDays > 366
    ) {
        throw new RangeError(
            'Reconciliation schedule intervalDays must be an integer from 1 to 366.',
        );
    }
    return { startDate, intervalDays };
}

/**
 * FNV-1a 32-bit checksum over UTF-16 code units. Deterministic on every
 * platform; it catches accidental edits, and is explicitly not a
 * cryptographic digest.
 */
function fnv1aHex(text: string): string {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function requireCanonicalTimestampString(value: string, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
