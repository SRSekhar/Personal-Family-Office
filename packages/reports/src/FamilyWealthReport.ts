/**
 * Family-wealth report (Mission 6, Workflow C).
 *
 * A versioned, serializable report model built from a validated
 * family-wealth analysis, plus a self-contained, script-free HTML
 * renderer. The report carries the analysis through unchanged — every
 * figure it shows comes from `FamilyWealthAnalysis`, and the report
 * validator re-checks the analysis arithmetic (net-worth identities,
 * allocation weight sums, performance identities, ownership-split
 * reconciliation, metric value/reason pairing) fail-closed before
 * anything renders.
 *
 * Ownership and valuation labelling is the point of this report:
 *
 * - Verified figures and "including estimates" figures are shown in
 *   separate rows and tables, and every "including estimates" figure is
 *   labelled as including estimates. An estimate is never shown as a
 *   verified holding.
 * - Actual and beneficial ownership appear as separate subtotals.
 * - A suppressed figure renders as "Unavailable" with its reason, never
 *   as zero and never as an estimate.
 *
 * All dynamic text is HTML-escaped. The report contains no remote
 * assets, scripts, tracking, or external stylesheets and can be opened
 * offline. Money is shown in major units (rupees for INR) converted
 * from the integer minor units (paise) the analysis carries.
 */

import type { FamilyWealthAnalysis, FamilyWealthMetric } from '@pfo/analytics';

export interface FamilyWealthReportInput {
    readonly analysis: FamilyWealthAnalysis;
    /** Explicit generation timestamp so report creation remains reproducible. */
    readonly generatedAt: Date;
}

export interface FamilyWealthReportData {
    readonly schemaVersion: number;
    readonly generatedAt: string;
    readonly analysis: FamilyWealthAnalysis;
}

/**
 * Creates a versioned, serializable report model from a validated
 * family-wealth analysis. Dates are serialized as ISO-8601 UTC
 * timestamps.
 */
export function createFamilyWealthReport({
    analysis,
    generatedAt,
}: FamilyWealthReportInput): FamilyWealthReportData {
    assertValidDate('generatedAt', generatedAt);
    const report: FamilyWealthReportData = {
        schemaVersion: 1,
        generatedAt: generatedAt.toISOString(),
        analysis,
    };
    validateFamilyWealthReport(report);
    return report;
}

/** Renders a self-contained, script-free HTML report. */
export function renderFamilyWealthReportHtml(report: FamilyWealthReportData): string {
    validateFamilyWealthReport(report);
    const { analysis } = report;
    const currency = analysis.currency;

    const family = analysis.family;
    const summaryMetrics: ReadonlyArray<readonly [string, FamilyWealthMetric]> = [
        ['Verified net worth', family.netWorthVerified],
        ['Net worth including estimates', family.netWorthIncludingEstimates],
        ['Verified holdings value', family.holdingsVerifiedValue],
        ['Cash', family.cash],
        [
            'Verified manual-asset value',
            { value: family.manualAssetsVerifiedValueMinorUnits, unavailableReason: null },
        ],
        [
            'Verified liabilities',
            { value: -family.liabilitiesVerifiedMinorUnits, unavailableReason: null },
        ],
    ];
    const summaryHtml = summaryMetrics
        .map(
            ([label, metric]) =>
                `<div class="metric"><span class="metric-label">${escapeHtml(label)}</span><span class="metric-value">${escapeHtml(formatMetric(metric, currency))}</span></div>`,
        )
        .join('');

    const ownershipRows = (['actual', 'beneficial'] as const)
        .map((basis) => {
            const split = family.ownershipSplit[basis];
            return `<tr>
                <th scope="row">${basis === 'actual' ? 'Actual ownership (legal title)' : 'Beneficial ownership (legal title held elsewhere)'}</th>
                <td class="numeric">${escapeHtml(formatMetric(split.holdingsVerifiedValue, currency))}</td>
                <td class="numeric">${escapeHtml(formatMoney(split.manualAssetsVerifiedValueMinorUnits, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(split.cash, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(split.assetsVerifiedTotal, currency))}</td>
                <td class="numeric">${escapeHtml(formatMoney(split.holdingsEstimatedValueMinorUnits + split.manualAssetsEstimatedValueMinorUnits, currency))}</td>
            </tr>`;
        })
        .join('');

    const memberRows = analysis.members
        .map(
            (member) => `<tr>
                <th scope="row">${escapeHtml(member.memberName)}</th>
                <td class="numeric">${escapeHtml(formatMetric(member.holdingsVerifiedValue, currency))}</td>
                <td class="numeric">${escapeHtml(formatMoney(member.holdingsEstimatedValueMinorUnits + member.manualAssetsEstimatedValueMinorUnits, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(member.cash, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(member.netWorthVerified, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(member.netWorthIncludingEstimates, currency))}</td>
            </tr>`,
        )
        .join('');

    const accountRows = analysis.accounts
        .map(
            (account) => `<tr>
                <th scope="row">${escapeHtml(account.accountName)}</th>
                <td>${escapeHtml(account.memberName)}</td>
                <td>${escapeHtml(account.ownershipBasis)}</td>
                <td class="numeric">${escapeHtml(formatMetric(account.holdingsVerifiedValue, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(account.cash, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(account.unrealizedPnlVerified, currency))}</td>
                <td class="numeric">${escapeHtml(formatMetric(account.xirr, currency, true))}</td>
            </tr>`,
        )
        .join('');

    const allocationTable = (
        allocation: FamilyWealthAnalysis['allocationVerified'],
        unavailableReason: string | null,
        label: string,
    ): string => {
        if (allocation === null) {
            return `<p class="empty-state">${escapeHtml(unavailableReason ?? `${label} is unavailable.`)}</p>`;
        }
        if (allocation.rows.length === 0) {
            return `<p class="empty-state">No assets carry a value for ${escapeHtml(label.toLowerCase())}.</p>`;
        }
        return `<table>
            <caption>${escapeHtml(label)}</caption>
            <thead><tr><th scope="col">Asset class</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Allocation</th><th scope="col">Holdings drill-down</th></tr></thead>
            <tbody>
                ${allocation.rows
                    .map(
                        (row) => `<tr>
                    <th scope="row">${escapeHtml(row.assetClass)}</th>
                    <td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatPercentage(row.weight))}</td>
                    <td>${escapeHtml(row.holdings.map((h) => `${h.label} (${h.source}${h.accountId ? `, account ${h.accountId}` : ''}${h.memberId ? `, member ${h.memberId}` : ''}): ${formatMoney(h.valueMinorUnits, currency)}`).join('; ') || 'No holdings recorded')}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>
        <p>Reconciliation: rows ${escapeHtml(formatMoney(allocation.reconciliation.rowsValueMinorUnits, currency))}, holdings ${escapeHtml(formatMoney(allocation.reconciliation.holdingsValueMinorUnits, currency))}, total ${escapeHtml(formatMoney(allocation.totalValueMinorUnits, currency))} — identity ${allocation.reconciliation.identityHolds ? 'holds' : 'DOES NOT HOLD'}. Classified ${escapeHtml(formatMoney(allocation.reconciliation.classifiedValueMinorUnits, currency))}; unclassified ${escapeHtml(formatMoney(allocation.reconciliation.unclassifiedValueMinorUnits, currency))} (${escapeHtml(formatPercentage(allocation.reconciliation.unclassifiedShare))}), never inferred or redistributed.</p>`;
    };

    const sectorSection =
        analysis.sectorConcentration === null
            ? `<p class="empty-state">${escapeHtml(analysis.sectorConcentrationUnavailableReason ?? 'Sector concentration is unavailable.')}</p>`
            : `<table>
            <caption>Sector concentration over verified holdings that carry a sector. Holdings without a sector are excluded; their value is shown below the table.</caption>
            <tbody>
                <tr><th scope="row">Sectors</th><td class="numeric">${String(analysis.sectorConcentration.sectorCount)}</td></tr>
                <tr><th scope="row">Concentration index (HHI)</th><td class="numeric">${escapeHtml(formatRatio(analysis.sectorConcentration.concentrationIndex))}</td></tr>
                <tr><th scope="row">Effective sector count</th><td class="numeric">${escapeHtml(formatRatio(analysis.sectorConcentration.effectiveSectorCount))}</td></tr>
                <tr><th scope="row">Largest sector</th><td class="numeric">${escapeHtml(analysis.sectorConcentration.largestSector)} (${escapeHtml(formatPercentage(analysis.sectorConcentration.largestSectorShare))})</td></tr>
                <tr><th scope="row">Value without a sector (excluded above)</th><td class="numeric">${escapeHtml(formatMoney(analysis.sectorConcentration.valueWithoutSectorMinorUnits, currency))}</td></tr>
            </tbody>
        </table>
        <table>
            <caption>Sectors by verified value</caption>
            <thead><tr><th scope="col">Sector</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Share</th></tr></thead>
            <tbody>
                ${analysis.sectorConcentration.sectors
                    .map(
                        (row) => `<tr>
                    <th scope="row">${escapeHtml(row.assetClass)}</th>
                    <td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatPercentage(row.weight))}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>`;

    const instrumentSection =
        analysis.instrumentConcentration === null
            ? `<p class="empty-state">${escapeHtml(analysis.instrumentConcentrationUnavailableReason ?? 'Instrument concentration is unavailable.')}</p>`
            : `<table>
            <caption>Instrument concentration over verified holdings (top ${String(analysis.instrumentConcentration.topInstruments.length)} of ${String(analysis.instrumentConcentration.instrumentCount)} instruments).</caption>
            <tbody>
                <tr><th scope="row">Instruments</th><td class="numeric">${String(analysis.instrumentConcentration.instrumentCount)}</td></tr>
                <tr><th scope="row">Concentration index (HHI)</th><td class="numeric">${escapeHtml(formatRatio(analysis.instrumentConcentration.concentrationIndex))}</td></tr>
                <tr><th scope="row">Effective instrument count</th><td class="numeric">${escapeHtml(formatRatio(analysis.instrumentConcentration.effectiveInstrumentCount))}</td></tr>
                <tr><th scope="row">Largest instrument share</th><td class="numeric">${escapeHtml(formatPercentage(analysis.instrumentConcentration.largestInstrumentShare))}</td></tr>
            </tbody>
        </table>
        <table>
            <caption>Top instruments by verified value</caption>
            <thead><tr><th scope="col">Instrument</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Share</th></tr></thead>
            <tbody>
                ${analysis.instrumentConcentration.topInstruments
                    .map(
                        (row) => `<tr>
                    <th scope="row">${escapeHtml(row.instrumentName ?? row.instrumentId)}</th>
                    <td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatPercentage(row.share))}</td>
                </tr>`,
                    )
                    .join('')}
            </tbody>
        </table>`;

    const identityRow = (
        label: string,
        identity: FamilyWealthAnalysis['reconciliation']['family']['verified'],
    ): string => `<tr>
                    <th scope="row">${escapeHtml(label)}</th>
                    <td class="numeric">${identity.assetsMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(identity.assetsMinorUnits, currency))}</td>
                    <td class="numeric">${escapeHtml(formatMoney(identity.liabilitiesMinorUnits, currency))}</td>
                    <td class="numeric">${identity.netWorthMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(identity.netWorthMinorUnits, currency))}</td>
                    <td>${identity.identityHolds === null ? 'Cannot be asserted (component unavailable)' : identity.identityHolds ? 'Holds' : 'DOES NOT HOLD'}</td>
                    <td>Holdings ${identity.components.holdingsMinorUnits === null ? 'unavailable' : escapeHtml(formatMoney(identity.components.holdingsMinorUnits, currency))} · manual ${escapeHtml(formatMoney(identity.components.manualAssetsMinorUnits, currency))} · cash ${identity.components.cashMinorUnits === null ? 'unavailable' : escapeHtml(formatMoney(identity.components.cashMinorUnits, currency))}</td>
                </tr>`;
    const reconciliationSection = `<table>
            <caption>Assets (holdings + manual assets + cash) minus liabilities equals net worth. Verified excludes manual estimates; including-estimates is labelled.</caption>
            <thead><tr><th scope="col">Scope</th><th scope="col" class="numeric">Assets</th><th scope="col" class="numeric">Liabilities</th><th scope="col" class="numeric">Net worth</th><th scope="col">Identity</th><th scope="col">Components</th></tr></thead>
            <tbody>
                ${identityRow('Family (verified)', analysis.reconciliation.family.verified)}
                ${identityRow('Family (including estimates)', analysis.reconciliation.family.includingEstimates)}
                ${analysis.reconciliation.members.map((member) => identityRow(`Member ${member.memberId} (verified)`, member.verified)).join('')}
                ${analysis.reconciliation.members.map((member) => identityRow(`Member ${member.memberId} (including estimates)`, member.includingEstimates)).join('')}
            </tbody>
        </table>
        <p>Member net worths sum to ${analysis.reconciliation.family.memberSumVerifiedMinorUnits === null ? 'unavailable' : escapeHtml(formatMoney(analysis.reconciliation.family.memberSumVerifiedMinorUnits, currency))} verified (${analysis.reconciliation.family.memberSumEqualsFamily === null ? 'cannot be asserted' : analysis.reconciliation.family.memberSumEqualsFamily ? 'equals family total' : 'DOES NOT EQUAL family total'}).</p>
        <ul>${analysis.reconciliation.family.exceptions.map((exception) => `<li>${escapeHtml(exception)}</li>`).join('')}</ul>`;

    const performance = analysis.performance;
    const performanceRows: ReadonlyArray<readonly [string, FamilyWealthMetric]> = [
        ['Realised P&L', { value: performance.realizedPnlMinorUnits, unavailableReason: null }],
        ['Unrealised P&L (verified)', performance.unrealizedPnlVerified],
        ['Unrealised P&L (including estimates)', performance.unrealizedPnlIncludingEstimates],
        ['Dividends', { value: performance.dividendsMinorUnits, unavailableReason: null }],
        ['Interest', { value: performance.interestMinorUnits, unavailableReason: null }],
        ['Fees', { value: -performance.feesMinorUnits, unavailableReason: null }],
        ['Taxes', { value: -performance.taxesMinorUnits, unavailableReason: null }],
        ['Net gain (verified)', performance.netGainVerified],
        ['Net gain (including estimates)', performance.netGainIncludingEstimates],
    ];
    const performanceHtml = performanceRows
        .map(
            ([label, metric]) =>
                `<tr><th scope="row">${escapeHtml(label)}</th><td class="numeric">${escapeHtml(formatMetric(metric, currency))}</td></tr>`,
        )
        .join('');
    const returnRows: ReadonlyArray<readonly [string, FamilyWealthMetric]> = [
        ['Total return on open cost (verified)', performance.totalReturnOnOpenCostVerified],
        [
            'Total return on open cost (including estimates)',
            performance.totalReturnOnOpenCostIncludingEstimates,
        ],
    ];
    const returnHtml = returnRows
        .map(
            ([label, metric]) =>
                `<tr><th scope="row">${escapeHtml(label)}</th><td class="numeric">${escapeHtml(formatMetric(metric, currency, true))}</td></tr>`,
        )
        .join('');

    const changeSection =
        analysis.changeSincePrior === null
            ? `<p class="empty-state">${escapeHtml(analysis.changeSincePriorUnavailableReason ?? 'No prior snapshot was supplied, so no change over time is reported.')}</p>`
            : `<table>
            <caption>Two-point comparison against the prior snapshot; not a time series.</caption>
            <tbody>
                <tr><th scope="row">Prior as of</th><td class="numeric">${escapeHtml(formatDate(analysis.changeSincePrior.priorAsOf))}</td></tr>
                <tr><th scope="row">Prior verified net worth</th><td class="numeric">${escapeHtml(formatMoney(analysis.changeSincePrior.priorVerifiedNetWorthMinorUnits, currency))}</td></tr>
                <tr><th scope="row">Verified net worth change</th><td class="numeric">${escapeHtml(formatMoney(analysis.changeSincePrior.verifiedNetWorthChangeMinorUnits, currency))}</td></tr>
                <tr><th scope="row">Verified net worth change</th><td class="numeric">${escapeHtml(
                    analysis.changeSincePrior.verifiedNetWorthChangePercent === null
                        ? (analysis.changeSincePrior
                              .verifiedNetWorthChangePercentUnavailableReason ?? 'Unavailable')
                        : formatPercentage(analysis.changeSincePrior.verifiedNetWorthChangePercent),
                )}</td></tr>
            </tbody>
        </table>`;

    const limitationsHtml = analysis.limitations
        .map((limitation) => `<li>${escapeHtml(limitation)}</li>`)
        .join('');

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Family Wealth — ${escapeHtml(formatDate(analysis.asOf))}</title>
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
            <p class="eyebrow">PFO OS · Family Wealth</p>
            <h1 id="report-title">Family Wealth</h1>
            <div class="metadata">
                <span>As of <time datetime="${escapeHtml(analysis.asOf)}">${escapeHtml(formatDate(analysis.asOf))}</time></span>
                <span>Currency: ${escapeHtml(currency)}</span>
                <span>Members: ${String(analysis.members.length)}</span>
                <span>Accounts: ${String(analysis.accounts.length)}</span>
            </div>
            <p class="warning"><strong>Verified and estimated figures are shown separately.</strong> “Including estimates” totals add manually estimated values and are labelled as such; an estimate is never presented as a verified holding.</p>
        </header>
        <section aria-labelledby="family-heading">
            <h2 id="family-heading">Family summary</h2>
            <div class="metrics">${summaryHtml}</div>
        </section>
        <section aria-labelledby="ownership-heading">
            <h2 id="ownership-heading">Ownership split (verified assets)</h2>
            <table>
                <caption>Actual ownership is legal title; beneficial ownership is real ownership where legal title sits elsewhere. Estimated values are shown in the last column only, never inside the verified totals.</caption>
                <thead><tr><th scope="col">Ownership</th><th scope="col" class="numeric">Holdings (verified)</th><th scope="col" class="numeric">Manual assets (verified)</th><th scope="col" class="numeric">Cash</th><th scope="col" class="numeric">Verified assets total</th><th scope="col" class="numeric">Estimated value (labelled estimate)</th></tr></thead>
                <tbody>${ownershipRows}</tbody>
            </table>
        </section>
        <section aria-labelledby="members-heading">
            <h2 id="members-heading">Members</h2>
            ${
                analysis.members.length === 0
                    ? '<p class="empty-state">No members were supplied.</p>'
                    : `<table>
                <caption>Net worth “including estimates” adds manually estimated values and is labelled as such.</caption>
                <thead><tr><th scope="col">Member</th><th scope="col" class="numeric">Holdings (verified)</th><th scope="col" class="numeric">Estimated value (labelled estimate)</th><th scope="col" class="numeric">Cash</th><th scope="col" class="numeric">Net worth (verified)</th><th scope="col" class="numeric">Net worth (incl. estimates)</th></tr></thead>
                <tbody>${memberRows}</tbody>
            </table>`
            }
        </section>
        <section aria-labelledby="accounts-heading">
            <h2 id="accounts-heading">Accounts</h2>
            ${
                analysis.accounts.length === 0
                    ? '<p class="empty-state">No accounts were supplied.</p>'
                    : `<table>
                <caption>Per-account XIRR is shown only where the caller supplied that account’s dated cash-flow series.</caption>
                <thead><tr><th scope="col">Account</th><th scope="col">Member</th><th scope="col">Ownership</th><th scope="col" class="numeric">Holdings (verified)</th><th scope="col" class="numeric">Cash</th><th scope="col" class="numeric">Unrealised P&amp;L (verified)</th><th scope="col" class="numeric">XIRR</th></tr></thead>
                <tbody>${accountRows}</tbody>
            </table>`
            }
        </section>
        <section aria-labelledby="allocation-heading">
            <h2 id="allocation-heading">Asset allocation (verified)</h2>
            ${allocationTable(analysis.allocationVerified, analysis.allocationVerifiedUnavailableReason, 'Asset allocation by class (verified values only)')}
        </section>
        <section aria-labelledby="allocation-estimates-heading">
            <h2 id="allocation-estimates-heading">Asset allocation (including estimates)</h2>
            ${allocationTable(analysis.allocationIncludingEstimates, analysis.allocationIncludingEstimatesUnavailableReason, 'Asset allocation by class (verified values plus manually estimated values)')}
        </section>
        <section aria-labelledby="sector-heading">
            <h2 id="sector-heading">Sector concentration</h2>
            ${sectorSection}
        </section>
        <section aria-labelledby="instrument-heading">
            <h2 id="instrument-heading">Instrument concentration</h2>
            ${instrumentSection}
        </section>
        <section aria-labelledby="reconciliation-heading">
            <h2 id="reconciliation-heading">Net-worth reconciliation</h2>
            ${reconciliationSection}
        </section>
        <section aria-labelledby="performance-heading">
            <h2 id="performance-heading">Performance</h2>
            <table>
                <caption>Net gain = realised + unrealised + dividends + interest − fees − taxes. Total return on open cost is net gain divided by open cost basis — a descriptive ratio, not a time-weighted return. Family XIRR is not computed (see limitations).</caption>
                <tbody>${performanceHtml}</tbody>
            </table>
            <table>
                <caption>Total return on open cost</caption>
                <tbody>${returnHtml}</tbody>
            </table>
            <p>Income: dividends ${escapeHtml(formatMoney(analysis.income.dividendsMinorUnits, currency))}, interest ${escapeHtml(formatMoney(analysis.income.interestMinorUnits, currency))}, total ${escapeHtml(formatMoney(analysis.income.totalMinorUnits, currency))}.</p>
        </section>
        <section aria-labelledby="change-heading">
            <h2 id="change-heading">Change since prior snapshot</h2>
            ${changeSection}
        </section>
        <footer>
            <p>Generated <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(formatTimestamp(report.generatedAt))}</time> (UTC).</p>
            <ul>${limitationsHtml}</ul>
            <p>Informational summary based on the supplied records and their stated valuations. Not investment, tax, or legal advice.</p>
        </footer>
    </main>
</body>
</html>`;
}

export function validateFamilyWealthReport(value: unknown): void {
    if (value === null || typeof value !== 'object') {
        throw new RangeError('Family wealth report must be an object.');
    }
    const report = value as FamilyWealthReportData;
    if (report.schemaVersion !== 1) {
        throw new RangeError('Unsupported family wealth report schema version.');
    }
    if (typeof report.generatedAt !== 'string') {
        throw new RangeError('Family wealth report generatedAt must be an ISO-8601 UTC timestamp.');
    }
    assertValidDateString('generatedAt', report.generatedAt);

    const analysis = report.analysis;
    const analysisRecord: unknown = analysis;
    if (analysisRecord === null || typeof analysisRecord !== 'object') {
        throw new RangeError('Family wealth report requires an analysis.');
    }
    if ((analysisRecord as Record<string, unknown>)['version'] !== 'family-wealth-v1') {
        throw new RangeError('Family wealth analysis version must be family-wealth-v1.');
    }
    if (typeof analysis.currency !== 'string' || !/^[A-Z]{3}$/.test(analysis.currency)) {
        throw new RangeError(
            'Family wealth analysis currency must be a three-letter uppercase code.',
        );
    }
    assertValidDateString('asOf', analysis.asOf);
    const members: unknown = analysis.members;
    const accounts: unknown = analysis.accounts;
    const limitations: unknown = analysis.limitations;
    if (!Array.isArray(members) || !Array.isArray(accounts)) {
        throw new RangeError('Family wealth analysis members and accounts must be arrays.');
    }
    if (!Array.isArray(limitations) || limitations.length === 0) {
        throw new RangeError('Family wealth analysis must carry its limitations.');
    }

    for (const member of analysis.members) {
        assertMetricPair(member.holdingsVerifiedValue, 'member holdingsVerifiedValue');
        assertMetricPair(member.cash, 'member cash');
        assertMetricPair(member.netWorthVerified, 'member netWorthVerified');
        assertMetricPair(member.netWorthIncludingEstimates, 'member netWorthIncludingEstimates');
        if (
            member.netWorthVerified.value !== null &&
            member.holdingsVerifiedValue.value !== null &&
            member.cash.value !== null &&
            member.netWorthVerified.value !==
                member.holdingsVerifiedValue.value +
                    member.manualAssetsVerifiedValueMinorUnits +
                    member.cash.value -
                    member.liabilitiesVerifiedMinorUnits
        ) {
            throw new RangeError(
                `Member '${member.memberId}' verified net worth does not reconcile to holdings + manual assets + cash − liabilities.`,
            );
        }
        if (member.netWorthIncludingEstimates.value !== null) {
            if (member.netWorthVerified.value === null) {
                throw new RangeError(
                    `Member '${member.memberId}' net worth including estimates is available while the verified net worth is not.`,
                );
            }
            if (
                member.netWorthIncludingEstimates.value !==
                member.netWorthVerified.value +
                    member.holdingsEstimatedValueMinorUnits +
                    member.manualAssetsEstimatedValueMinorUnits -
                    member.liabilitiesEstimatedMinorUnits
            ) {
                throw new RangeError(
                    `Member '${member.memberId}' net worth including estimates does not reconcile.`,
                );
            }
        }
    }

    for (const account of analysis.accounts) {
        assertMetricPair(account.holdingsVerifiedValue, 'account holdingsVerifiedValue');
        assertMetricPair(account.cash, 'account cash');
        assertMetricPair(account.unrealizedPnlVerified, 'account unrealizedPnlVerified');
        assertMetricPair(account.xirr, 'account xirr');
    }

    // Per-loan liability drill-down, when carried, must reconcile
    // per member and for the family: a partial or inflated loan
    // list must never render beside totals it does not compose.
    // Absent (analysis serialized before the drill-down existed)
    // stays readable; totals alone still apply.
    if (analysis.liabilities !== undefined) {
        if (!Array.isArray(analysis.liabilities)) {
            throw new RangeError('Family wealth analysis liabilities must be a list.');
        }
        const memberById = new Map(analysis.members.map((member) => [member.memberId, member]));
        const verifiedByMember = new Map<string, number>();
        const estimatedByMember = new Map<string, number>();
        for (const rawRow of analysis.liabilities as readonly unknown[]) {
            if (rawRow === null || typeof rawRow !== 'object') {
                throw new RangeError('Family wealth liability drill-down contains an invalid loan row.');
            }
            const row = rawRow as Record<string, unknown>;
            if (
                typeof row['memberId'] !== 'string' ||
                !memberById.has(row['memberId']) ||
                typeof row['memberName'] !== 'string' ||
                row['memberName'].trim() === '' ||
                typeof row['description'] !== 'string' ||
                row['description'].trim() === '' ||
                !Number.isSafeInteger(row['amountMinorUnits']) ||
                (row['amountMinorUnits'] as number) < 0 ||
                (row['basis'] !== 'verified' && row['basis'] !== 'manual-estimate') ||
                (row['accountId'] !== null && typeof row['accountId'] !== 'string') ||
                (row['institutionId'] !== null && typeof row['institutionId'] !== 'string')
            ) {
                throw new RangeError('Family wealth liability drill-down contains an invalid loan row.');
            }
            const totals = row['basis'] === 'verified' ? verifiedByMember : estimatedByMember;
            const memberId = row['memberId'];
            totals.set(memberId, (totals.get(memberId) ?? 0) + (row['amountMinorUnits'] as number));
        }
        for (const member of analysis.members) {
            if (
                (verifiedByMember.get(member.memberId) ?? 0) !==
                    member.liabilitiesVerifiedMinorUnits ||
                (estimatedByMember.get(member.memberId) ?? 0) !==
                    member.liabilitiesEstimatedMinorUnits
            ) {
                throw new RangeError(
                    `Member '${member.memberId}' liability drill-down rows do not reconcile to the member liability totals.`,
                );
            }
        }
    }

    const family = analysis.family;
    assertMetricPair(family.holdingsVerifiedValue, 'family holdingsVerifiedValue');
    assertMetricPair(family.cash, 'family cash');
    assertMetricPair(family.netWorthVerified, 'family netWorthVerified');
    assertMetricPair(family.netWorthIncludingEstimates, 'family netWorthIncludingEstimates');
    if (
        family.netWorthVerified.value !== null &&
        family.holdingsVerifiedValue.value !== null &&
        family.cash.value !== null &&
        family.netWorthVerified.value !==
            family.holdingsVerifiedValue.value +
                family.manualAssetsVerifiedValueMinorUnits +
                family.cash.value -
                family.liabilitiesVerifiedMinorUnits
    ) {
        throw new RangeError(
            'Family verified net worth does not reconcile to holdings + manual assets + cash − liabilities.',
        );
    }
    if (family.netWorthIncludingEstimates.value !== null) {
        if (family.netWorthVerified.value === null) {
            throw new RangeError(
                'Family net worth including estimates is available while the verified net worth is not.',
            );
        }
        if (
            family.netWorthIncludingEstimates.value !==
            family.netWorthVerified.value +
                family.holdingsEstimatedValueMinorUnits +
                family.manualAssetsEstimatedValueMinorUnits -
                family.liabilitiesEstimatedMinorUnits
        ) {
            throw new RangeError('Family net worth including estimates does not reconcile.');
        }
    }

    // Ownership split reconciles to the family totals when all parts are available.
    for (const basis of ['actual', 'beneficial'] as const) {
        const split = family.ownershipSplit[basis];
        assertMetricPair(split.holdingsVerifiedValue, `${basis} holdingsVerifiedValue`);
        assertMetricPair(split.cash, `${basis} cash`);
        assertMetricPair(split.assetsVerifiedTotal, `${basis} assetsVerifiedTotal`);
        if (
            split.assetsVerifiedTotal.value !== null &&
            split.holdingsVerifiedValue.value !== null &&
            split.cash.value !== null &&
            split.assetsVerifiedTotal.value !==
                split.holdingsVerifiedValue.value +
                    split.manualAssetsVerifiedValueMinorUnits +
                    split.cash.value
        ) {
            throw new RangeError(
                `Ownership split '${basis}' verified assets total does not reconcile.`,
            );
        }
    }
    const actualHoldings = family.ownershipSplit.actual.holdingsVerifiedValue;
    const beneficialHoldings = family.ownershipSplit.beneficial.holdingsVerifiedValue;
    if (
        family.holdingsVerifiedValue.value !== null &&
        actualHoldings.value !== null &&
        beneficialHoldings.value !== null &&
        actualHoldings.value + beneficialHoldings.value !== family.holdingsVerifiedValue.value
    ) {
        throw new RangeError(
            'Ownership-split verified holdings do not sum to the family verified holdings value.',
        );
    }
    const actualCash = family.ownershipSplit.actual.cash;
    const beneficialCash = family.ownershipSplit.beneficial.cash;
    if (
        family.cash.value !== null &&
        actualCash.value !== null &&
        beneficialCash.value !== null &&
        actualCash.value + beneficialCash.value !== family.cash.value
    ) {
        throw new RangeError('Ownership-split cash does not sum to the family cash value.');
    }
    if (
        family.ownershipSplit.actual.manualAssetsVerifiedValueMinorUnits +
            family.ownershipSplit.beneficial.manualAssetsVerifiedValueMinorUnits !==
        family.manualAssetsVerifiedValueMinorUnits
    ) {
        throw new RangeError(
            'Ownership-split verified manual assets do not sum to the family verified manual-asset value.',
        );
    }

    // Allocations reconcile when present.
    assertAllocation(
        analysis.allocationVerified,
        analysis.allocationVerifiedUnavailableReason,
        'verified allocation',
    );
    assertAllocation(
        analysis.allocationIncludingEstimates,
        analysis.allocationIncludingEstimatesUnavailableReason,
        'including-estimates allocation',
    );

    if (analysis.sectorConcentration !== null) {
        const sector = analysis.sectorConcentration;
        const total = sector.sectors.reduce((sum, row) => sum + row.valueMinorUnits, 0);
        if (total <= 0) {
            throw new RangeError('Sector concentration requires a positive sector-valued total.');
        }
        const weightTotal = sector.sectors.reduce((sum, row) => sum + row.weight, 0);
        if (Math.abs(weightTotal - 1) > Number.EPSILON * sector.sectors.length * 8) {
            throw new RangeError('Sector concentration weights must sum to 1.');
        }
        if (sector.largestSectorShare !== Math.max(...sector.sectors.map((row) => row.weight))) {
            throw new RangeError(
                'Sector concentration largest share does not match the largest sector weight.',
            );
        }
    } else if (analysis.sectorConcentrationUnavailableReason === null) {
        throw new RangeError(
            'An unavailable sector concentration must carry an unavailable reason.',
        );
    }

    if (analysis.instrumentConcentration !== null) {
        const instrument = analysis.instrumentConcentration;
        if (instrument.totalValueMinorUnits <= 0) {
            throw new RangeError('Instrument concentration requires a positive total value.');
        }
        for (const row of instrument.topInstruments) {
            if (
                Math.abs(row.share - row.valueMinorUnits / instrument.totalValueMinorUnits) > 1e-12
            ) {
                throw new RangeError(
                    'Instrument concentration top-instrument share does not reconcile to its value and the total.',
                );
            }
        }
        if (
            instrument.largestInstrumentShare !==
            Math.max(...instrument.topInstruments.map((row) => row.share))
        ) {
            throw new RangeError(
                'Instrument concentration largest share does not match the largest top-instrument share.',
            );
        }
    } else if (analysis.instrumentConcentrationUnavailableReason === null) {
        throw new RangeError(
            'An unavailable instrument concentration must carry an unavailable reason.',
        );
    }

    // Net-worth reconciliation identity must hold wherever asserted.
    const reconciliation: unknown = analysis.reconciliation;
    if (reconciliation === null || typeof reconciliation !== 'object') {
        throw new RangeError('Family wealth analysis must carry its net-worth reconciliation.');
    }
    const identities = [
        analysis.reconciliation.family.verified,
        analysis.reconciliation.family.includingEstimates,
        ...analysis.reconciliation.members.flatMap((m) => [m.verified, m.includingEstimates]),
    ];
    for (const identity of identities) {
        if (identity.identityHolds === false) {
            throw new RangeError(
                'Family net-worth reconciliation identity does not hold: assets − liabilities ≠ net worth.',
            );
        }
        if (
            identity.assetsMinorUnits !== null &&
            identity.netWorthMinorUnits !== null &&
            identity.assetsMinorUnits - identity.liabilitiesMinorUnits !==
                identity.netWorthMinorUnits
        ) {
            throw new RangeError(
                'Family net-worth reconciliation identity does not hold: assets − liabilities ≠ net worth.',
            );
        }
    }
    if (analysis.reconciliation.family.memberSumEqualsFamily === false) {
        throw new RangeError('Member net worths do not sum to the family net worth.');
    }
    if (
        analysis.sectorConcentration !== null &&
        !analysis.sectorConcentration.reconciliation.identityHolds
    ) {
        throw new RangeError(
            'Sector concentration coverage does not reconcile to verified holdings.',
        );
    }

    // Performance identities.
    const performance = analysis.performance;
    assertMetricPair(performance.unrealizedPnlVerified, 'unrealizedPnlVerified');
    assertMetricPair(
        performance.unrealizedPnlIncludingEstimates,
        'unrealizedPnlIncludingEstimates',
    );
    assertMetricPair(performance.netGainVerified, 'netGainVerified');
    assertMetricPair(performance.netGainIncludingEstimates, 'netGainIncludingEstimates');
    assertMetricPair(performance.totalReturnOnOpenCostVerified, 'totalReturnOnOpenCostVerified');
    assertMetricPair(
        performance.totalReturnOnOpenCostIncludingEstimates,
        'totalReturnOnOpenCostIncludingEstimates',
    );
    assertMetricPair(performance.xirr, 'family xirr');
    if (performance.xirr.value !== null) {
        throw new RangeError(
            'Family XIRR must be unavailable; it is never computed from per-account inputs.',
        );
    }
    const checkNetGain = (
        unrealized: FamilyWealthMetric,
        gain: FamilyWealthMetric,
        label: string,
    ): void => {
        if (unrealized.value !== null && gain.value !== null) {
            const expected =
                performance.realizedPnlMinorUnits +
                unrealized.value +
                performance.dividendsMinorUnits +
                performance.interestMinorUnits -
                performance.feesMinorUnits -
                performance.taxesMinorUnits;
            if (gain.value !== expected) {
                throw new RangeError(
                    `Net gain (${label}) does not reconcile to realised + unrealised + income − fees − taxes.`,
                );
            }
        } else if ((unrealized.value === null) !== (gain.value === null)) {
            throw new RangeError(
                `Net gain (${label}) availability must match unrealised P&L availability.`,
            );
        }
    };
    checkNetGain(performance.unrealizedPnlVerified, performance.netGainVerified, 'verified');
    checkNetGain(
        performance.unrealizedPnlIncludingEstimates,
        performance.netGainIncludingEstimates,
        'including estimates',
    );
    const checkReturn = (
        gain: FamilyWealthMetric,
        basis: number,
        result: FamilyWealthMetric,
        label: string,
    ): void => {
        if (gain.value !== null && basis !== 0) {
            if (result.value === null || Math.abs(result.value - gain.value / basis) > 1e-12) {
                throw new RangeError(
                    `Total return on open cost (${label}) does not reconcile to net gain divided by open cost basis.`,
                );
            }
        }
    };
    checkReturn(
        performance.netGainVerified,
        performance.costBasisVerifiedMinorUnits,
        performance.totalReturnOnOpenCostVerified,
        'verified',
    );
    checkReturn(
        performance.netGainIncludingEstimates,
        performance.costBasisMinorUnits,
        performance.totalReturnOnOpenCostIncludingEstimates,
        'including estimates',
    );

    if (
        analysis.income.totalMinorUnits !==
        analysis.income.dividendsMinorUnits + analysis.income.interestMinorUnits
    ) {
        throw new RangeError('Family income total does not equal dividends plus interest.');
    }

    if (analysis.changeSincePrior !== null) {
        const change = analysis.changeSincePrior;
        if (family.netWorthVerified.value === null) {
            throw new RangeError(
                'Change since prior is available while the verified net worth is suppressed.',
            );
        }
        if (
            change.verifiedNetWorthChangeMinorUnits !==
            family.netWorthVerified.value - change.priorVerifiedNetWorthMinorUnits
        ) {
            throw new RangeError(
                'Change since prior does not reconcile to the current and prior verified net worth.',
            );
        }
    }
    // changeSincePrior null with no reason means no prior snapshot was supplied; that is legitimate.
}

function assertMetricPair(metric: unknown, label: string): void {
    if (metric === null || typeof metric !== 'object') {
        throw new RangeError(`${label} must be a metric object.`);
    }
    const candidate = metric as FamilyWealthMetric;
    if (candidate.value === null) {
        if (
            typeof candidate.unavailableReason !== 'string' ||
            candidate.unavailableReason.trim() === ''
        ) {
            throw new RangeError(`${label} is unavailable but carries no unavailable reason.`);
        }
    } else {
        if (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value)) {
            throw new RangeError(`${label} must be a finite number when available.`);
        }
        if (candidate.unavailableReason !== null) {
            throw new RangeError(`${label} has a value but also carries an unavailable reason.`);
        }
    }
}

function assertAllocation(
    allocation: FamilyWealthAnalysis['allocationVerified'],
    unavailableReason: string | null,
    label: string,
): void {
    if (allocation === null) {
        if (unavailableReason === null || unavailableReason.trim() === '') {
            throw new RangeError(`An unavailable ${label} must carry an unavailable reason.`);
        }
        return;
    }
    if (unavailableReason !== null) {
        throw new RangeError(`An available ${label} cannot carry an unavailable reason.`);
    }
    const valueTotal = allocation.rows.reduce((sum, row) => sum + row.valueMinorUnits, 0);
    if (allocation.rows.length > 0 && valueTotal !== allocation.totalValueMinorUnits) {
        throw new RangeError(`${label} row values must sum to the allocation total.`);
    }
    if (allocation.rows.length > 0) {
        const weightTotal = allocation.rows.reduce((sum, row) => sum + row.weight, 0);
        if (Math.abs(weightTotal - 1) > Number.EPSILON * allocation.rows.length * 8) {
            throw new RangeError(`${label} weights must sum to 1.`);
        }
    }
    // Drill-down holdings must reconstruct every row; a row without
    // holdings behind it is refused rather than rendered as fact.
    for (const row of allocation.rows) {
        const holdings: unknown = row.holdings;
        if (!Array.isArray(holdings)) {
            throw new RangeError(
                `${label} row '${row.assetClass}' carries no holdings drill-down.`,
            );
        }
        const holdingsTotal = row.holdings.reduce((sum: number, h) => sum + h.valueMinorUnits, 0);
        if (holdingsTotal !== row.valueMinorUnits) {
            throw new RangeError(
                `${label} row '${row.assetClass}' holdings do not sum to the row value.`,
            );
        }
    }
    const allocationReconciliation: unknown = allocation.reconciliation;
    if (
        allocationReconciliation === null ||
        typeof allocationReconciliation !== 'object' ||
        !allocation.reconciliation.identityHolds
    ) {
        throw new RangeError(`${label} reconciliation identity does not hold.`);
    }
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

/** Formats a metric: money in major units, a ratio as a percent when `asRatio`, otherwise "Unavailable — reason". */
function formatMetric(metric: FamilyWealthMetric, currency: string, asRatio = false): string {
    if (metric.value === null) {
        return `Unavailable — ${metric.unavailableReason ?? 'no reason recorded'}`;
    }
    return asRatio ? formatPercentage(metric.value) : formatMoney(metric.value, currency);
}

/** Minor units (paise) to major units, formatted in Indian digit grouping. */
function formatMoney(amountMinorUnits: number, currency: string): string {
    const formattedAmount = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amountMinorUnits / 100);
    return `${currency} ${formattedAmount}`;
}

function formatRatio(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 4,
    }).format(value);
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
