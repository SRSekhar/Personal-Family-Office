import {
    detectDuplicateInvestmentTransactions,
    type DuplicateInvestmentTransactionClassification,
    type InvestmentTransaction,
} from '@pfo/models';

export interface InvestmentLedgerDuplicateReportGroup {
    readonly classification: DuplicateInvestmentTransactionClassification;
    readonly reason: string;
    readonly fingerprint: string;
    readonly transactionIds: readonly string[];
    readonly transactionCount: number;
}

export interface InvestmentLedgerDuplicateReportInput {
    readonly transactions: readonly InvestmentTransaction[];
    /** Explicit detection timestamp so report creation remains reproducible. */
    readonly detectedAt: Date;
    /** Provenance: where the checked transactions came from. */
    readonly sourceName: string;
}

export interface InvestmentLedgerDuplicateReportData {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly detectedAt: string;
    readonly transactionCount: number;
    readonly duplicateGroupCount: number;
    /** Transactions that sit in at least one duplicate group. */
    readonly affectedTransactionCount: number;
    /** Sum over groups of (transactionCount - 1): the minimum number of excess events. */
    readonly excessTransactionCount: number;
    readonly status: 'clean' | 'duplicates-found';
    readonly groups: readonly InvestmentLedgerDuplicateReportGroup[];
}

/**
 * Creates a versioned, serializable duplicate report from ledger
 * transactions. The report never mutates its input and fails closed: its
 * status is derived from the detected groups, and validation recomputes
 * every count, so a hand-edited report claiming "clean" while listing
 * groups is rejected.
 */
export function createInvestmentLedgerDuplicateReport({
    transactions,
    detectedAt,
    sourceName,
}: InvestmentLedgerDuplicateReportInput): InvestmentLedgerDuplicateReportData {
    if (!(detectedAt instanceof Date) || Number.isNaN(detectedAt.getTime())) {
        throw new RangeError('Duplicate report detectedAt must be a valid Date.');
    }
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Duplicate report sourceName must be a non-empty string.');
    }

    const groups = detectDuplicateInvestmentTransactions(transactions);
    const affectedTransactionCount = groups.reduce(
        (total, group) => total + group.transactionCount,
        0,
    );
    const excessTransactionCount = groups.reduce(
        (total, group) => total + (group.transactionCount - 1),
        0,
    );

    const report: InvestmentLedgerDuplicateReportData = {
        schemaVersion: 1,
        sourceName: sourceName.trim(),
        detectedAt: detectedAt.toISOString(),
        transactionCount: transactions.length,
        duplicateGroupCount: groups.length,
        affectedTransactionCount,
        excessTransactionCount,
        status: groups.length === 0 ? 'clean' : 'duplicates-found',
        groups: groups.map((group) => ({
            classification: group.classification,
            reason: group.reason,
            fingerprint: group.fingerprint,
            transactionIds: [...group.transactionIds],
            transactionCount: group.transactionCount,
        })),
    };

    validateInvestmentLedgerDuplicateReport(report);
    return report;
}

/**
 * Renders a self-contained, script-free HTML report.
 *
 * All dynamic text is HTML-escaped. The report contains no remote assets,
 * scripts, tracking, or external stylesheets and can be opened offline.
 * Fingerprints are shown because they are the evidence for a group; they
 * contain account and instrument ids, so treat the rendered report as
 * private household data.
 */
export function renderInvestmentLedgerDuplicateReportHtml(
    report: InvestmentLedgerDuplicateReportData,
): string {
    validateInvestmentLedgerDuplicateReport(report);

    const statusBanner =
        report.status === 'clean'
            ? '<p class="status clean">No duplicates detected. All checked transactions have distinct ids, account-scoped external references, and business fingerprints.</p>'
            : '<p class="status problem">Duplicates found — do not import or count these transactions again until every group below is resolved. Hard duplicates (repeated id or external reference) must never be appended; suspected identical-field groups need human review.</p>';

    const groupRows =
        report.groups.length === 0
            ? '<p class="empty-state">No duplicate groups were found.</p>'
            : `<table>
                <caption>Duplicate groups, strongest classification first</caption>
                <thead>
                    <tr>
                        <th scope="col">Classification</th>
                        <th scope="col">Reason</th>
                        <th scope="col">Transactions</th>
                        <th scope="col" class="numeric">Count</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.groups
                        .map(
                            (group) => `<tr>
                        <th scope="row">${escapeHtml(group.classification)}</th>
                        <td>${escapeHtml(group.reason)}</td>
                        <td>${group.transactionIds.map((id) => escapeHtml(id)).join('<br>')}</td>
                        <td class="numeric">${String(group.transactionCount)}</td>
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
    <title>Ledger Duplicate Check — ${escapeHtml(report.sourceName)}</title>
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
            <p class="eyebrow">PFO OS · Ledger Duplicate Check</p>
            <h1 id="report-title">${escapeHtml(report.sourceName)}</h1>
            <div class="metadata">
                <span>Checked <time datetime="${escapeHtml(report.detectedAt)}">${escapeHtml(formatTimestamp(report.detectedAt))}</time> (UTC)</span>
                <span>Transactions checked: ${String(report.transactionCount)}</span>
                <span>Status: ${escapeHtml(report.status)}</span>
            </div>
        </header>
        <section aria-labelledby="summary-heading">
            <h2 id="summary-heading">Result</h2>
            ${statusBanner}
            <div class="metrics">
                <div class="metric"><span class="metric-label">Duplicate groups</span><span class="metric-value">${String(report.duplicateGroupCount)}</span></div>
                <div class="metric"><span class="metric-label">Affected transactions</span><span class="metric-value">${String(report.affectedTransactionCount)}</span></div>
                <div class="metric"><span class="metric-label">Excess events (minimum double-count)</span><span class="metric-value">${String(report.excessTransactionCount)}</span></div>
            </div>
        </section>
        <section aria-labelledby="groups-heading">
            <h2 id="groups-heading">Duplicate groups</h2>
            ${groupRows}
        </section>
        <footer>
            <p>Generated <time datetime="${escapeHtml(report.detectedAt)}">${escapeHtml(formatTimestamp(report.detectedAt))}</time> (UTC).</p>
            <p>Suspected identical-field groups are not proof of duplication: a household can legitimately repeat the same trade. Resolve them by human review before importing; never silently count a suspected duplicate twice.</p>
        </footer>
    </main>
</body>
</html>`;
}

const classifications: readonly DuplicateInvestmentTransactionClassification[] = [
    'duplicate-id',
    'duplicate-external-reference',
    'suspected-identical-fields',
    'suspected-near-duplicate',
];

function validateInvestmentLedgerDuplicateReport(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger duplicate report must be an object.');
    }

    const report = value;
    if (report['schemaVersion'] !== 1) {
        throw new RangeError('Unsupported ledger duplicate report schema version.');
    }
    const sourceName = report['sourceName'];
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger duplicate report requires a non-empty sourceName.');
    }
    const detectedAtValue = report['detectedAt'];
    if (typeof detectedAtValue !== 'string' || detectedAtValue.trim().length === 0) {
        throw new RangeError(
            'Ledger duplicate report detectedAt must be a valid ISO-8601 UTC timestamp.',
        );
    }
    const detectedAt = new Date(detectedAtValue);
    if (Number.isNaN(detectedAt.getTime()) || detectedAt.toISOString() !== detectedAtValue) {
        throw new RangeError(
            'Ledger duplicate report detectedAt must be a valid ISO-8601 UTC timestamp.',
        );
    }
    const transactionCount = report['transactionCount'];
    const duplicateGroupCount = report['duplicateGroupCount'];
    const affectedTransactionCount = report['affectedTransactionCount'];
    const excessTransactionCount = report['excessTransactionCount'];
    if (
        !isNonNegativeInteger(transactionCount) ||
        !isNonNegativeInteger(duplicateGroupCount) ||
        !isNonNegativeInteger(affectedTransactionCount) ||
        !isNonNegativeInteger(excessTransactionCount)
    ) {
        throw new RangeError('Ledger duplicate report counts must be non-negative integers.');
    }
    const status = report['status'];
    if (status !== 'clean' && status !== 'duplicates-found') {
        throw new RangeError('Ledger duplicate report status must be clean or duplicates-found.');
    }
    const groups = report['groups'];
    if (!Array.isArray(groups)) {
        throw new RangeError('Ledger duplicate report groups must be an array.');
    }
    if (duplicateGroupCount !== groups.length) {
        throw new RangeError(
            'Ledger duplicate report duplicateGroupCount must equal the number of groups.',
        );
    }
    if ((groups.length === 0) !== (status === 'clean')) {
        throw new RangeError(
            'Ledger duplicate report status must be clean exactly when there are no duplicate groups.',
        );
    }

    const seenIds = new Set<string>();
    let affected = 0;
    let excess = 0;
    for (const rawGroup of groups) {
        if (!isRecord(rawGroup)) {
            throw new RangeError('Ledger duplicate report group must be an object.');
        }
        const group = rawGroup;
        const classification = group['classification'];
        if (
            typeof classification !== 'string' ||
            !classifications.includes(
                classification as DuplicateInvestmentTransactionClassification,
            )
        ) {
            throw new RangeError(
                'Ledger duplicate report group has an unsupported classification.',
            );
        }
        const reason = group['reason'];
        const fingerprint = group['fingerprint'];
        if (
            typeof reason !== 'string' ||
            reason.trim().length === 0 ||
            typeof fingerprint !== 'string' ||
            fingerprint.length === 0
        ) {
            throw new RangeError(
                'Ledger duplicate report group requires a non-empty reason and fingerprint.',
            );
        }
        const transactionIds = group['transactionIds'];
        const transactionCount = group['transactionCount'];
        if (
            !Array.isArray(transactionIds) ||
            typeof transactionCount !== 'number' ||
            !Number.isInteger(transactionCount) ||
            transactionCount < 2 ||
            transactionIds.length !== transactionCount
        ) {
            throw new RangeError(
                'Ledger duplicate report group must list at least two transactions matching its count.',
            );
        }
        for (const id of transactionIds) {
            if (typeof id !== 'string' || id.trim().length === 0) {
                throw new RangeError(
                    'Ledger duplicate report group transaction ids must be non-empty strings.',
                );
            }
            if (seenIds.has(id)) {
                throw new RangeError(
                    'Ledger duplicate report must not list a transaction in more than one group.',
                );
            }
            seenIds.add(id);
        }
        affected += transactionCount;
        excess += transactionCount - 1;
    }
    if (affected !== affectedTransactionCount) {
        throw new RangeError(
            'Ledger duplicate report affectedTransactionCount must equal the sum of group sizes.',
        );
    }
    if (excess !== excessTransactionCount) {
        throw new RangeError(
            'Ledger duplicate report excessTransactionCount must equal the sum of group sizes minus one per group.',
        );
    }
    if (affected > transactionCount) {
        throw new RangeError(
            'Ledger duplicate report affected transactions cannot exceed transactions checked.',
        );
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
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
