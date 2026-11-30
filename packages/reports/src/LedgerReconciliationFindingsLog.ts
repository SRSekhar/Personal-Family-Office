import { Currency } from '@pfo/models';

import {
    LEDGER_RECONCILIATION_FINDING_KINDS,
    validateInvestmentLedgerReconciliationReport,
    type InvestmentLedgerReconciliationReportData,
    type LedgerReconciliationFinding,
    type LedgerReconciliationFindingKind,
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
 *
 * Durable home: `serializeLedgerReconciliationFindingsLog` /
 * `parseLedgerReconciliationFindingsLog` move a log to and from its
 * JSON text form (10 MiB limit, same as ledger imports). Parsing
 * validates strictly: unknown fields are rejected at the log, entry
 * and finding levels, every finding's kind must be a known
 * reconciliation kind with the kind/category rules the report itself
 * enforces, and every optional finding field is type-checked — a
 * hand-built log with a plausible checksum but an invented kind is
 * refused, not just a log edited after creation.
 * `renderLedgerReconciliationFindingsLogHtml` renders a validated log
 * as a self-contained, script-free read-only page: summary, one row
 * per check, and the findings of every check. It states on its face
 * that nothing was corrected.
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

/** Serialized findings logs use the same 10 MiB limit as ledger imports. */
export const LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Serializes a validated log to its durable JSON text form. The text
 * is exactly what `parseLedgerReconciliationFindingsLog` accepts.
 */
export function serializeLedgerReconciliationFindingsLog(
    log: LedgerReconciliationFindingsLog,
): string {
    validateLedgerReconciliationFindingsLog(log);
    return `${JSON.stringify(log, null, 2)}\n`;
}

/**
 * Parses serialized log text back into a log, validating strictly.
 * Anything that is not JSON, is over the size limit, or fails
 * validation — including a fabricated kind or an unknown field — is
 * refused. Nothing is repaired: fix the source text and parse again.
 */
export function parseLedgerReconciliationFindingsLog(
    text: string,
): LedgerReconciliationFindingsLog {
    if (typeof text !== 'string') {
        throw new RangeError('Ledger reconciliation findings log input must be text.');
    }
    if (Buffer.byteLength(text, 'utf8') > LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES) {
        throw new RangeError(
            `Ledger reconciliation findings log exceeds the 10 MiB size limit (${LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES.toLocaleString('en-IN')} bytes).`,
        );
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Ledger reconciliation findings log is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerReconciliationFindingsLog(parsed);
    return parsed as LedgerReconciliationFindingsLog;
}

/**
 * Renders a validated log as a self-contained, script-free HTML page.
 * All dynamic text is HTML-escaped. No remote assets, scripts or
 * tracking; it opens offline. The page is read-only: it records what
 * each check found and states that nothing was corrected.
 */
export function renderLedgerReconciliationFindingsLogHtml(
    log: LedgerReconciliationFindingsLog,
): string {
    validateLedgerReconciliationFindingsLog(log);

    const latest = latestReconciliationCheck(log);
    const statusBanner =
        log.entries.length === 0
            ? '<p class="status clean">No reconciliation checks have been recorded yet.</p>'
            : log.totalFindings === 0
              ? '<p class="status clean">All recorded checks reconciled. Every check found no differences.</p>'
              : '<p class="status problem">Differences found — nothing was corrected. Each finding below is a record of what one check found; resolve findings by hand, and a correction, if warranted, is a new ledger event, never an edit to an existing one.</p>';

    const entryRows =
        log.entries.length === 0
            ? '<p class="empty-state">No checks recorded.</p>'
            : `<table>
                <caption>Checks, oldest first</caption>
                <thead>
                    <tr>
                        <th scope="col">Check</th>
                        <th scope="col">As of</th>
                        <th scope="col">Checked at</th>
                        <th scope="col">Checked by</th>
                        <th scope="col">Status</th>
                        <th scope="col" class="numeric">Findings</th>
                        <th scope="col" class="numeric">Mismatch</th>
                        <th scope="col" class="numeric">Unmatched</th>
                        <th scope="col" class="numeric">Ambiguous</th>
                    </tr>
                </thead>
                <tbody>
                    ${log.entries
                        .map(
                            (entry) => `<tr>
                        <th scope="row">${escapeHtml(entry.checkId)}</th>
                        <td><time datetime="${escapeHtml(entry.asOf)}">${escapeHtml(formatTimestamp(entry.asOf))}</time></td>
                        <td><time datetime="${escapeHtml(entry.checkedAt)}">${escapeHtml(formatTimestamp(entry.checkedAt))}</time></td>
                        <td>${entry.checkedBy === undefined ? '—' : escapeHtml(entry.checkedBy)}</td>
                        <td>${escapeHtml(entry.status)}</td>
                        <td class="numeric">${String(entry.findingCount)}</td>
                        <td class="numeric">${String(entry.mismatchCount)}</td>
                        <td class="numeric">${String(entry.unmatchedCount)}</td>
                        <td class="numeric">${String(entry.ambiguousCount)}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const allFindings = log.entries.flatMap((entry) =>
        entry.findings.map((finding) => ({ entry, finding })),
    );
    const findingRows =
        allFindings.length === 0
            ? '<p class="empty-state">No findings recorded.</p>'
            : `<table>
                <caption>Findings, in check order</caption>
                <thead>
                    <tr>
                        <th scope="col">Check</th>
                        <th scope="col">Kind</th>
                        <th scope="col">Category</th>
                        <th scope="col">Reason</th>
                        <th scope="col">Transactions</th>
                    </tr>
                </thead>
                <tbody>
                    ${allFindings
                        .map(
                            ({ entry, finding }) => `<tr>
                        <th scope="row">${escapeHtml(entry.checkId)}</th>
                        <td>${escapeHtml(finding.kind)}</td>
                        <td>${escapeHtml(finding.category)}</td>
                        <td>${escapeHtml(finding.reason)}</td>
                        <td>${finding.transactionIds.map((id) => escapeHtml(id)).join('<br>') || '—'}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ledger Reconciliation Findings Log — ${escapeHtml(log.sourceName)}</title>
    <style>
        :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
        main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
        header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
        .eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); overflow-wrap: anywhere; }
        h2 { margin-top: 0; font-size: 1.25rem; }
        .metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
        .metric { border: 1px solid #e4e9ef; border-radius: 8px; padding: 1rem; min-width: 0; }
        .metric-label { display: block; color: #526579; font-size: .85rem; }
        .metric-value { display: block; margin-top: .35rem; font-size: clamp(1.15rem, 2.8vw, 1.55rem); font-weight: 700; overflow-wrap: anywhere; }
        .status { border-radius: 8px; padding: 1rem; font-weight: 600; }
        .status.clean { background: #e6f4ea; border: 1px solid #a3d9b1; }
        .status.problem { background: #fce8e6; border: 1px solid #f5a9a2; }
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; vertical-align: top; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p { margin: .25rem 0; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Ledger Reconciliation Findings Log</p>
            <h1 id="report-title">${escapeHtml(log.sourceName)}</h1>
            <div class="metadata">
                <span>Log created <time datetime="${escapeHtml(log.createdAt)}">${escapeHtml(formatTimestamp(log.createdAt))}</time> (UTC)</span>
                <span>Checks: ${String(log.totalChecks)}</span>
                <span>Latest check: ${latest === null ? '—' : escapeHtml(latest.checkId)}</span>
            </div>
        </header>
        <section aria-labelledby="summary-heading">
            <h2 id="summary-heading">Result</h2>
            ${statusBanner}
            <div class="metrics">
                <div class="metric"><span class="metric-label">Checks</span><span class="metric-value">${String(log.totalChecks)}</span></div>
                <div class="metric"><span class="metric-label">Reconciled checks</span><span class="metric-value">${String(log.reconciledChecks)}</span></div>
                <div class="metric"><span class="metric-label">Checks with findings</span><span class="metric-value">${String(log.checksWithFindings)}</span></div>
                <div class="metric"><span class="metric-label">Total findings</span><span class="metric-value">${String(log.totalFindings)}</span></div>
                <div class="metric"><span class="metric-label">Mismatches</span><span class="metric-value">${String(log.totalMismatches)}</span></div>
                <div class="metric"><span class="metric-label">Unmatched</span><span class="metric-value">${String(log.totalUnmatched)}</span></div>
                <div class="metric"><span class="metric-label">Ambiguous</span><span class="metric-value">${String(log.totalAmbiguous)}</span></div>
            </div>
        </section>
        <section aria-labelledby="checks-heading">
            <h2 id="checks-heading">Checks</h2>
            ${entryRows}
        </section>
        <section aria-labelledby="findings-heading">
            <h2 id="findings-heading">Findings</h2>
            ${findingRows}
        </section>
        <footer>
            <p>This log records reconciliation findings only. It never corrects, balances or rewrites ledger entries; a correction is a new ledger event. A finding that was resolved stays recorded at its check, beside the later clean check.</p>
            <p>Each check carries a content-bound check id; an edited entry fails validation. Money is reported in integer paise. No FX conversion is performed.</p>
        </footer>
    </main>
</body>
</html>`;
}

function formatTimestamp(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

export function validateLedgerReconciliationFindingsLog(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger reconciliation findings log must be an object.');
    }
    const log = value;
    const unknownLogKeys = Object.keys(log).filter(
        (key) =>
            ![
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
            ].includes(key),
    );
    if (unknownLogKeys.length > 0) {
        throw new RangeError(
            `Ledger reconciliation findings log has unknown field(s): ${unknownLogKeys.sort().join(', ')}.`,
        );
    }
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
        const unknownEntryKeys = Object.keys(rawEntry).filter(
            (key) =>
                ![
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
                ].includes(key),
        );
        if (unknownEntryKeys.length > 0) {
            throw new RangeError(
                `Ledger reconciliation findings log entry has unknown field(s): ${unknownEntryKeys.sort().join(', ')}.`,
            );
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
            const category = validateLedgerReconciliationFindingShape(rawFinding);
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

/**
 * Validates one stored finding's full shape and returns its category
 * for the entry counts. The checksum alone cannot do this: it only
 * detects edits after creation, while a hand-built log with a
 * recomputed checksum and an invented kind would otherwise pass. The
 * kind list and the kind/category rules are the same ones the
 * reconciliation report enforces, and no unknown field is allowed.
 */
function validateLedgerReconciliationFindingShape(
    value: unknown,
): 'mismatch' | 'unmatched' | 'ambiguous' {
    if (!isRecord(value)) {
        throw new RangeError('Ledger reconciliation findings log finding must be an object.');
    }
    const finding = value;
    const unknownKeys = Object.keys(finding).filter(
        (key) =>
            ![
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
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Ledger reconciliation findings log finding has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    const kind = finding['kind'];
    if (
        typeof kind !== 'string' ||
        !LEDGER_RECONCILIATION_FINDING_KINDS.includes(kind as LedgerReconciliationFindingKind)
    ) {
        throw new RangeError('Ledger reconciliation findings log finding has an unsupported kind.');
    }
    const category = finding['category'];
    if (category !== 'mismatch' && category !== 'unmatched' && category !== 'ambiguous') {
        throw new RangeError(
            'Ledger reconciliation findings log finding category must be mismatch, unmatched or ambiguous.',
        );
    }
    if (kind === 'ambiguous-expected' && category !== 'ambiguous') {
        throw new RangeError(
            'Ledger reconciliation findings log ambiguous-expected findings must use the ambiguous category.',
        );
    }
    if (kind === 'unmatched-transaction' && category !== 'unmatched') {
        throw new RangeError(
            'Ledger reconciliation findings log unmatched-transaction findings must use the unmatched category.',
        );
    }
    const reason = finding['reason'];
    if (typeof reason !== 'string' || reason.trim().length === 0) {
        throw new RangeError(
            'Ledger reconciliation findings log finding requires a non-empty reason.',
        );
    }
    for (const key of ['accountId', 'instrumentId'] as const) {
        const text = finding[key];
        if (text !== undefined && (typeof text !== 'string' || text.trim().length === 0)) {
            throw new RangeError(
                `Ledger reconciliation findings log finding ${key} must be a non-empty string when present.`,
            );
        }
    }
    const currency = finding['currency'];
    if (
        currency !== undefined &&
        (typeof currency !== 'string' ||
            !(Object.values(Currency) as readonly string[]).includes(currency))
    ) {
        throw new RangeError(
            'Ledger reconciliation findings log finding currency must be a supported currency when present.',
        );
    }
    const transactionIds = finding['transactionIds'];
    if (
        !Array.isArray(transactionIds) ||
        !transactionIds.every((id) => typeof id === 'string' && id.trim().length > 0)
    ) {
        throw new RangeError(
            'Ledger reconciliation findings log finding transactionIds must be an array of non-empty strings.',
        );
    }
    for (const key of ['expectedQuantity', 'actualQuantity'] as const) {
        const quantity = finding[key];
        if (
            quantity !== undefined &&
            (typeof quantity !== 'number' || !Number.isFinite(quantity))
        ) {
            throw new RangeError(
                `Ledger reconciliation findings log finding ${key} must be a finite number when present.`,
            );
        }
    }
    for (const key of ['expectedPaise', 'actualPaise'] as const) {
        const paise = finding[key];
        if (paise !== undefined && (typeof paise !== 'number' || !Number.isInteger(paise))) {
            throw new RangeError(
                `Ledger reconciliation findings log finding ${key} must be an integer number of paise when present.`,
            );
        }
    }
    return category;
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
