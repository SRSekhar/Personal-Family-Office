/**
 * Portfolio snapshot report (Mission 7, portfolio management).
 *
 * A versioned, serializable report model built from a validated
 * portfolio snapshot, plus a self-contained, script-free HTML renderer.
 * The report carries the snapshot through unchanged — every figure it
 * shows comes from `buildPortfolioSnapshot`, and the report validator
 * re-checks the snapshot (via `validatePortfolioSnapshot`) before
 * anything renders.
 *
 * What this report adds over the family-wealth report:
 *
 * - investment-category allocation (verified and including estimates),
 * - institution-wise allocation (verified and including estimates),
 * - monthly dividend/interest history,
 * - chronological transaction history,
 * - verified net-worth performance history.
 *
 * All dynamic text is HTML-escaped. The report contains no remote
 * assets, scripts, tracking, or external stylesheets and can be opened
 * offline. Money is shown in major units (rupees for INR) converted
 * from the integer minor units (paise) the snapshot carries.
 */

import {
    BONUS_ZERO_COST_BASIS_DISCLOSURE,
    validatePortfolioSnapshot,
    type PortfolioAllocation,
    type PortfolioInstitutionAllocation,
    type PortfolioSnapshot,
} from '@pfo/analytics';

export interface PortfolioSnapshotReportInput {
    readonly snapshot: PortfolioSnapshot;
    /** Explicit generation timestamp so report creation remains reproducible. */
    readonly generatedAt: Date;
}

export interface PortfolioSnapshotReportData {
    readonly schemaVersion: number;
    readonly generatedAt: string;
    readonly snapshot: PortfolioSnapshot;
}

/**
 * Creates a versioned, serializable report model from a validated
 * portfolio snapshot. Dates are serialized as ISO-8601 UTC timestamps.
 */
export function createPortfolioSnapshotReport({
    snapshot,
    generatedAt,
}: PortfolioSnapshotReportInput): PortfolioSnapshotReportData {
    assertValidDate('generatedAt', generatedAt);
    validatePortfolioSnapshot(snapshot);
    const report: PortfolioSnapshotReportData = {
        schemaVersion: 1,
        generatedAt: generatedAt.toISOString(),
        snapshot,
    };
    validatePortfolioSnapshotReport(report);
    return report;
}

/** Renders a self-contained, script-free HTML report. */
export function renderPortfolioSnapshotReportHtml(report: PortfolioSnapshotReportData): string {
    validatePortfolioSnapshotReport(report);
    const { snapshot } = report;
    const currency = snapshot.currency;
    const family = snapshot.familyWealth.family;

    const allocationTable = (
        allocation: PortfolioAllocation | PortfolioInstitutionAllocation | null,
        unavailableReason: string | null,
        label: string,
        keyLabel: string,
        extraFooter?: string,
    ): string => {
        if (allocation === null) {
            return `<p class="empty-state">${escapeHtml(unavailableReason ?? `${label} is unavailable.`)}</p>`;
        }
        if (allocation.rows.length === 0) {
            return `<p class="empty-state">No assets carry a value for ${escapeHtml(label.toLowerCase())}.</p>`;
        }
        return `<table>
            <caption>${escapeHtml(label)}</caption>
            <thead><tr><th scope="col">${escapeHtml(keyLabel)}</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Allocation</th></tr></thead>
            <tbody>
                ${allocation.rows
                    .map(
                        (row) => `<tr>
                    <th scope="row">${escapeHtml(row.label)}</th>
                    <td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatPercentage(row.weight))}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>
        ${extraFooter !== undefined ? `<p class="empty-state">${escapeHtml(extraFooter)}</p>` : ''}`;
    };

    const institutionFooter = (
        allocation: PortfolioInstitutionAllocation | null,
    ): string | undefined => {
        if (allocation === null) {
            return undefined;
        }
        return `Manual assets with no account (for example real estate) are excluded from the rows above; their value is ${formatMoney(allocation.valueWithoutInstitutionMinorUnits, currency)}.`;
    };

    const incomeSection =
        snapshot.incomeHistory === null
            ? `<p class="empty-state">${escapeHtml(snapshot.incomeHistoryUnavailableReason ?? 'Income history is unavailable.')}</p>`
            : snapshot.incomeHistory.length === 0
              ? '<p class="empty-state">No dividend or interest income was recorded in the supplied transactions.</p>'
              : `<table>
            <caption>Monthly dividend and interest income from ledger transactions.</caption>
            <thead><tr><th scope="col">Month</th><th scope="col" class="numeric">Dividends</th><th scope="col" class="numeric">Interest</th><th scope="col" class="numeric">Total</th></tr></thead>
            <tbody>
                ${snapshot.incomeHistory
                    .map(
                        (row) => `<tr>
                    <th scope="row">${escapeHtml(row.period)}</th>
                    <td class="numeric">${escapeHtml(formatMoney(row.dividendsMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatMoney(row.interestMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatMoney(row.totalMinorUnits, currency))}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>`;

    const transactionSection =
        snapshot.transactionHistory === null
            ? `<p class="empty-state">${escapeHtml(snapshot.transactionHistoryUnavailableReason ?? 'Transaction history is unavailable.')}</p>`
            : snapshot.transactionHistory.length === 0
              ? '<p class="empty-state">No ledger transactions fall on or before the as-of date.</p>'
              : `<table>
            <caption>Chronological ledger transactions on or before the as-of date.</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Account</th><th scope="col">Instrument</th><th scope="col">Type</th><th scope="col" class="numeric">Quantity</th><th scope="col" class="numeric">Cash amount</th><th scope="col">Source</th></tr></thead>
            <tbody>
                ${snapshot.transactionHistory
                    .map(
                        (row) => `<tr>
                    <td>${escapeHtml(formatDate(row.date))}</td>
                    <td>${escapeHtml(row.destinationAccountName === null ? row.accountName : `${row.accountName} → ${row.destinationAccountName}`)}</td>
                    <td>${escapeHtml(row.instrumentName ?? '— (cash only)')}</td>
                    <td>${escapeHtml(row.type)}</td>
                    <td class="numeric">${row.quantity === null ? '—' : escapeHtml(String(row.quantity))}</td>
                    <td class="numeric">${escapeHtml(formatMoney(row.cashAmountMinorUnits, currency))}</td>
                    <td>${escapeHtml(row.provenanceSource === null ? 'Not recorded' : row.provenanceSourceId === null ? row.provenanceSource : `${row.provenanceSource} (${row.provenanceSourceId})`)}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>`;

    const performanceSection =
        snapshot.performanceHistory === null
            ? `<p class="empty-state">${escapeHtml(snapshot.performanceHistoryUnavailableReason ?? 'Performance history is unavailable.')}</p>`
            : snapshot.performanceHistory.rows.length === 0
              ? '<p class="empty-state">No prior net-worth points were supplied, so no change over time is reported.</p>'
              : `<table>
            <caption>Verified net worth at each supplied point; nothing is interpolated between points.</caption>
            <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col" class="numeric">Change</th><th scope="col" class="numeric">Change (%)</th></tr></thead>
            <tbody>
                ${snapshot.performanceHistory.rows
                    .map(
                        (row) => `<tr>
                    <td>${escapeHtml(formatDate(row.fromAsOf))}</td>
                    <td>${escapeHtml(formatDate(row.toAsOf))}</td>
                    <td class="numeric">${escapeHtml(formatMoney(row.changeMinorUnits, currency))}</td>
                    <td class="numeric">${row.changePercent === null ? escapeHtml(row.changePercentUnavailableReason ?? 'Unavailable') : escapeHtml(formatPercentage(row.changePercent))}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>`;

    const limitationsHtml = snapshot.limitations
        .map((limitation) => `<li>${escapeHtml(limitation)}</li>`)
        .join('');

    const formatMetric = (value: number | null, reason: string | null): string =>
        value === null
            ? `Unavailable — ${reason ?? 'no reason recorded'}`
            : formatMoney(value, currency);

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Portfolio Snapshot — ${escapeHtml(formatDate(snapshot.asOf))}</title>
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
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p { margin: .25rem 0; }
        .warning { border-left: 4px solid #b7791f; background: #fffbeb; padding: .75rem 1rem; border-radius: 0 8px 8px 0; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Portfolio Snapshot</p>
            <h1 id="report-title">Portfolio Snapshot</h1>
            <div class="metadata">
                <span>As of <time datetime="${escapeHtml(snapshot.asOf)}">${escapeHtml(formatDate(snapshot.asOf))}</time></span>
                <span>Currency: ${escapeHtml(currency)}</span>
                <span>Members: ${String(snapshot.familyWealth.members.length)}</span>
                <span>Accounts: ${String(snapshot.familyWealth.accounts.length)}</span>
            </div>
            <p class="warning"><strong>Verified and estimated figures are shown separately.</strong> “Including estimates” totals add manually estimated values and are labelled as such; an estimate is never presented as a verified holding.</p>
        </header>
        <section aria-labelledby="family-heading">
            <h2 id="family-heading">Family summary</h2>
            <div class="metrics">
                <div class="metric"><span class="metric-label">Verified net worth</span><span class="metric-value">${escapeHtml(formatMetric(family.netWorthVerified.value, family.netWorthVerified.unavailableReason))}</span></div>
                <div class="metric"><span class="metric-label">Net worth including estimates</span><span class="metric-value">${escapeHtml(formatMetric(family.netWorthIncludingEstimates.value, family.netWorthIncludingEstimates.unavailableReason))}</span></div>
                <div class="metric"><span class="metric-label">Verified holdings value</span><span class="metric-value">${escapeHtml(formatMetric(family.holdingsVerifiedValue.value, family.holdingsVerifiedValue.unavailableReason))}</span></div>
                <div class="metric"><span class="metric-label">Cash</span><span class="metric-value">${escapeHtml(formatMetric(family.cash.value, family.cash.unavailableReason))}</span></div>
            </div>
        </section>
        <section aria-labelledby="category-heading">
            <h2 id="category-heading">Investment-category allocation (verified)</h2>
            ${allocationTable(snapshot.categoryAllocationVerified, snapshot.categoryAllocationVerifiedUnavailableReason, 'Investment-category allocation (verified values only)', 'Category')}
        </section>
        <section aria-labelledby="category-estimates-heading">
            <h2 id="category-estimates-heading">Investment-category allocation (including estimates)</h2>
            ${allocationTable(snapshot.categoryAllocationIncludingEstimates, snapshot.categoryAllocationIncludingEstimatesUnavailableReason, 'Investment-category allocation (verified values plus manually estimated values)', 'Category')}
        </section>
        <section aria-labelledby="institution-heading">
            <h2 id="institution-heading">Institution-wise allocation (verified)</h2>
            ${allocationTable(snapshot.institutionAllocationVerified, snapshot.institutionAllocationVerifiedUnavailableReason, 'Institution-wise allocation (verified values only)', 'Institution', institutionFooter(snapshot.institutionAllocationVerified))}
        </section>
        <section aria-labelledby="institution-estimates-heading">
            <h2 id="institution-estimates-heading">Institution-wise allocation (including estimates)</h2>
            ${allocationTable(snapshot.institutionAllocationIncludingEstimates, snapshot.institutionAllocationIncludingEstimatesUnavailableReason, 'Institution-wise allocation (verified values plus manually estimated values)', 'Institution', institutionFooter(snapshot.institutionAllocationIncludingEstimates))}
        </section>
        <section aria-labelledby="income-heading">
            <h2 id="income-heading">Dividend and interest history</h2>
            ${incomeSection}
        </section>
        <section aria-labelledby="transactions-heading">
            <h2 id="transactions-heading">Transaction history</h2>
            ${transactionSection}
        </section>
        <section aria-labelledby="performance-heading">
            <h2 id="performance-heading">Performance history</h2>
            ${performanceSection}
        </section>
        <footer>
            <p>Generated <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(formatTimestamp(report.generatedAt))}</time> (UTC).</p>
            <p>Methodology — where bonus corporate actions are reflected in the ledger positions behind this snapshot: ${escapeHtml(BONUS_ZERO_COST_BASIS_DISCLOSURE)}</p>
            <ul>${limitationsHtml}</ul>
            <p>Informational summary based on the supplied records and their stated valuations. Not investment, tax, or legal advice.</p>
        </footer>
    </main>
</body>
</html>`;
}

export function validatePortfolioSnapshotReport(value: unknown): void {
    if (value === null || typeof value !== 'object') {
        throw new RangeError('Portfolio snapshot report must be an object.');
    }
    const report = value as PortfolioSnapshotReportData;
    if (report.schemaVersion !== 1) {
        throw new RangeError('Unsupported portfolio snapshot report schema version.');
    }
    if (typeof report.generatedAt !== 'string') {
        throw new RangeError(
            'Portfolio snapshot report generatedAt must be an ISO-8601 UTC timestamp.',
        );
    }
    assertValidDateString('generatedAt', report.generatedAt);
    validatePortfolioSnapshot(report.snapshot);
}

function assertValidDate(name: string, value: Date): void {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new RangeError(`${name} must be a valid Date.`);
    }
}

function assertValidDateString(name: string, value: string): void {
    if (value.trim().length === 0) {
        throw new RangeError(`${name} must be a valid ISO-8601 UTC timestamp.`);
    }
    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString() !== value) {
        throw new RangeError(`${name} must be a valid ISO-8601 UTC timestamp.`);
    }
}

/** Minor units (paise) to major units, formatted in Indian digit grouping. */
function formatMoney(amountMinorUnits: number, currency: string): string {
    const formattedAmount = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amountMinorUnits / 100);
    return `${currency} ${formattedAmount}`;
}

function formatPercentage(weight: number): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'percent',
        maximumFractionDigits: 2,
    }).format(weight);
}

function formatDate(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeZone: 'UTC',
    }).format(new Date(value));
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
