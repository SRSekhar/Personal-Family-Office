/**
 * Monthly family-office report (Mission 10, Workstream H).
 *
 * A composition, not a calculator: every figure is carried unchanged
 * from the validated `FamilyWealthAnalysis` (re-checked fail-closed via
 * `validateFamilyWealthReport`) or from plain-data sections the caller
 * supplies whole (period contributions/withdrawals, FIRE progress,
 * owner decisions). The only arithmetic performed here is consistency
 * checking of supplied sections (net = contributions − withdrawals,
 * FIRE progress = current / target) and threshold comparison for
 * concentration alerts against caller-configured report policy.
 *
 * Missing data is disclosed, never filled in: a section the caller did
 * not supply is listed in `missingData` and renders as "Not included",
 * an unavailable metric renders with its reason, and estimates are
 * always labelled as including estimates, separate from verified
 * figures. The valuation date is carried on the report and shown in
 * every renderer.
 *
 * Renderers: self-contained script-free HTML (on-screen and
 * print/PDF via the browser print path, `@media print` rules included)
 * and spreadsheet-safe CSV (quoted cells, formula-like values prefixed,
 * mirroring the ledger CSV exporter). Money is integer minor units
 * (paise) throughout the model; HTML converts to major units.
 */

import type { FamilyWealthAnalysis, FamilyWealthMetric } from '@pfo/analytics';
import type { Currency } from '@pfo/models';

import { validateFamilyWealthReport } from './FamilyWealthReport.js';

/** Period cash movements supplied whole by the caller, integer paise. */
export interface MonthlyReportCashMovements {
    readonly contributionsMinorUnits: number;
    readonly withdrawalsMinorUnits: number;
    /** Must equal contributions − withdrawals; checked fail-closed. */
    readonly netMinorUnits: number;
    /** What the figures cover, e.g. "Investment accounts, November 2026". */
    readonly scopeNote: string;
}

/** FIRE progress supplied whole by the caller; assumptions travel with it. */
export interface MonthlyReportFireProgress {
    readonly currentCorpusMinorUnits: number;
    readonly targetCorpusMinorUnits: number;
    /** current / target as a fraction; checked against the amounts. */
    readonly progressFraction: number;
    /** Assumed return/inflation etc. — a scenario, never a guarantee. */
    readonly assumptionsNote: string;
}

export interface MonthlyReportOwnerDecision {
    readonly id: string;
    readonly title: string;
    readonly detail: string;
}

/** Concentration alert thresholds as fractions (0.25 = 25%). Report policy, caller-configurable. */
export interface MonthlyReportRiskPolicy {
    readonly maxInstrumentShare: number;
    readonly maxSectorShare: number;
}

export const MONTHLY_REPORT_DEFAULT_RISK_POLICY: MonthlyReportRiskPolicy = {
    maxInstrumentShare: 0.25,
    maxSectorShare: 0.4,
};

export interface MonthlyFamilyOfficeReportInput {
    /** Calendar month, YYYY-MM. */
    readonly period: string;
    /** Valuation date/time the analysis represents; must match analysis.asOf. */
    readonly valuationDate: Date;
    readonly generatedAt: Date;
    readonly analysis: FamilyWealthAnalysis;
    readonly cashMovements?: MonthlyReportCashMovements | null;
    readonly fireProgress?: MonthlyReportFireProgress | null;
    readonly ownerDecisions?: readonly MonthlyReportOwnerDecision[];
    readonly riskPolicy?: MonthlyReportRiskPolicy;
}

export interface MonthlyReportRiskAlert {
    readonly kind: 'instrument-concentration' | 'sector-concentration';
    readonly message: string;
    readonly share: number;
    readonly threshold: number;
}

export interface MonthlyFamilyOfficeReportData {
    readonly schemaVersion: number;
    readonly period: string;
    readonly valuationDate: string;
    readonly generatedAt: string;
    readonly currency: Currency;
    readonly analysis: FamilyWealthAnalysis;
    readonly cashMovements: MonthlyReportCashMovements | null;
    readonly fireProgress: MonthlyReportFireProgress | null;
    readonly ownerDecisions: readonly MonthlyReportOwnerDecision[];
    readonly riskPolicy: MonthlyReportRiskPolicy;
    readonly riskAlerts: readonly MonthlyReportRiskAlert[];
    /** Sections/figures not supplied or unavailable, disclosed by name. */
    readonly missingData: readonly string[];
    readonly executiveSummary: readonly string[];
}

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function createMonthlyFamilyOfficeReport(
    input: MonthlyFamilyOfficeReportInput,
): MonthlyFamilyOfficeReportData {
    if (typeof input.period !== 'string' || !PERIOD_PATTERN.test(input.period)) {
        throw new RangeError('period must use YYYY-MM format.');
    }
    assertValidDate('valuationDate', input.valuationDate);
    assertValidDate('generatedAt', input.generatedAt);
    // Reuse the family-wealth validator: arithmetic identities,
    // allocation sums and metric pairing are re-checked fail-closed.
    validateFamilyWealthReport({
        schemaVersion: 1,
        generatedAt: input.generatedAt.toISOString(),
        analysis: input.analysis,
    });
    if (input.analysis.asOf !== input.valuationDate.toISOString()) {
        throw new RangeError('valuationDate must match the analysis as-of timestamp.');
    }
    const riskPolicy = input.riskPolicy ?? MONTHLY_REPORT_DEFAULT_RISK_POLICY;
    validateRiskPolicy(riskPolicy);
    const cashMovements = input.cashMovements ?? null;
    if (cashMovements !== null) {
        validateCashMovements(cashMovements);
    }
    const fireProgress = input.fireProgress ?? null;
    if (fireProgress !== null) {
        validateFireProgress(fireProgress);
    }
    const ownerDecisions = [...(input.ownerDecisions ?? [])];
    validateOwnerDecisions(ownerDecisions);

    const analysis = input.analysis;
    const missingData = buildMissingData(analysis, cashMovements, fireProgress);

    const report: MonthlyFamilyOfficeReportData = {
        schemaVersion: 1,
        period: input.period,
        valuationDate: input.valuationDate.toISOString(),
        generatedAt: input.generatedAt.toISOString(),
        currency: analysis.currency,
        analysis,
        cashMovements,
        fireProgress,
        ownerDecisions,
        riskPolicy,
        riskAlerts: deriveRiskAlerts(analysis, riskPolicy),
        missingData,
        executiveSummary: buildExecutiveSummary(
            input.period,
            analysis,
            cashMovements,
            fireProgress,
        ),
    };
    validateMonthlyFamilyOfficeReport(report);
    return report;
}

/** Fail-closed validation of a (possibly deserialized) report model. */
export function validateMonthlyFamilyOfficeReport(value: unknown): void {
    if (value === null || typeof value !== 'object') {
        throw new RangeError('Monthly family-office report must be an object.');
    }
    const report = value as MonthlyFamilyOfficeReportData;
    if (report.schemaVersion !== 1) {
        throw new RangeError('Unsupported monthly report schemaVersion.');
    }
    if (typeof report.period !== 'string' || !PERIOD_PATTERN.test(report.period)) {
        throw new RangeError('period must use YYYY-MM format.');
    }
    assertValidDateString('valuationDate', report.valuationDate);
    assertValidDateString('generatedAt', report.generatedAt);
    validateFamilyWealthReport({
        schemaVersion: 1,
        generatedAt: report.generatedAt,
        analysis: report.analysis,
    });
    if (report.analysis.asOf !== report.valuationDate) {
        throw new RangeError('valuationDate must match the analysis as-of timestamp.');
    }
    // Freshness: the labelled period must be the calendar month
    // (Asia/Kolkata, the household timezone) containing the valuation
    // date, so a November valuation can never render under a January
    // period heading.
    const valuationPeriod = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
    })
        .format(new Date(report.valuationDate))
        .slice(0, 7);
    if (valuationPeriod !== report.period) {
        throw new RangeError(
            `period ${report.period} does not contain the valuation date ${report.valuationDate} (Asia/Kolkata month ${valuationPeriod}); label the report with the valuation month.`,
        );
    }
    if (report.currency !== report.analysis.currency) {
        throw new RangeError('Report currency must match the analysis currency.');
    }
    validateRiskPolicy(report.riskPolicy);
    if (report.cashMovements !== null && typeof report.cashMovements !== 'object') {
        throw new RangeError('cashMovements must be an object or null.');
    }
    if (report.cashMovements !== null) {
        validateCashMovements(report.cashMovements);
    }
    if (report.fireProgress !== null && typeof report.fireProgress !== 'object') {
        throw new RangeError('fireProgress must be an object or null.');
    }
    if (report.fireProgress !== null) {
        validateFireProgress(report.fireProgress);
    }
    validateOwnerDecisions(report.ownerDecisions);
    const expectedAlerts = deriveRiskAlerts(report.analysis, report.riskPolicy);
    if (JSON.stringify(expectedAlerts) !== JSON.stringify(report.riskAlerts)) {
        throw new RangeError('Risk alerts do not match the concentration data and policy.');
    }
    // Derived text is recomputed, never trusted: a tampered summary
    // must not render fabricated figures, and missing-data
    // disclosures must not be deletable from a deserialized report.
    if (!Array.isArray(report.missingData) || !Array.isArray(report.executiveSummary)) {
        throw new RangeError('missingData and executiveSummary must be lists.');
    }
    const expectedMissingData = buildMissingData(
        report.analysis,
        report.cashMovements,
        report.fireProgress,
    );
    if (JSON.stringify(expectedMissingData) !== JSON.stringify(report.missingData)) {
        throw new RangeError(
            'missingData does not match the analysis and supplied sections; disclosures cannot be added or removed.',
        );
    }
    const expectedSummary = buildExecutiveSummary(
        report.period,
        report.analysis,
        report.cashMovements,
        report.fireProgress,
    );
    if (JSON.stringify(expectedSummary) !== JSON.stringify(report.executiveSummary)) {
        throw new RangeError(
            'executiveSummary does not match the analysis and supplied sections.',
        );
    }
}

function buildMissingData(
    analysis: FamilyWealthAnalysis,
    cashMovements: MonthlyReportCashMovements | null,
    fireProgress: MonthlyReportFireProgress | null,
): string[] {
    const missingData: string[] = [];
    if (cashMovements === null) {
        missingData.push('Contributions and withdrawals for the period were not supplied.');
    }
    if (fireProgress === null) {
        missingData.push('FIRE progress was not supplied.');
    }
    if (analysis.changeSincePrior === null) {
        missingData.push(
            analysis.changeSincePriorUnavailableReason ??
                'Net-worth movement since the prior snapshot is unavailable.',
        );
    }
    if (analysis.allocationVerified === null) {
        missingData.push(
            analysis.allocationVerifiedUnavailableReason ??
                'Verified asset allocation is unavailable.',
        );
    }
    if (analysis.instrumentConcentration === null) {
        missingData.push(
            analysis.instrumentConcentrationUnavailableReason ??
                'Instrument concentration is unavailable.',
        );
    }
    if (analysis.sectorConcentration === null) {
        missingData.push(
            analysis.sectorConcentrationUnavailableReason ?? 'Sector concentration is unavailable.',
        );
    }
    for (const reason of analysis.family.incompleteReasons) {
        missingData.push(reason);
    }
    for (const limitation of analysis.limitations) {
        missingData.push(limitation);
    }
    return missingData;
}

function deriveRiskAlerts(
    analysis: FamilyWealthAnalysis,
    policy: MonthlyReportRiskPolicy,
): MonthlyReportRiskAlert[] {
    const alerts: MonthlyReportRiskAlert[] = [];
    const instrument = analysis.instrumentConcentration;
    if (instrument !== null && instrument.largestInstrumentShare > policy.maxInstrumentShare) {
        const top = instrument.topInstruments[0];
        alerts.push({
            kind: 'instrument-concentration',
            message: `Largest instrument${top ? ` (${top.instrumentName ?? top.instrumentId})` : ''} is ${formatPercentage(instrument.largestInstrumentShare)} of verified holdings, above the ${formatPercentage(policy.maxInstrumentShare)} report-policy threshold.`,
            share: instrument.largestInstrumentShare,
            threshold: policy.maxInstrumentShare,
        });
    }
    const sector = analysis.sectorConcentration;
    if (sector !== null && sector.largestSectorShare > policy.maxSectorShare) {
        alerts.push({
            kind: 'sector-concentration',
            message: `Largest sector (${sector.largestSector}) is ${formatPercentage(sector.largestSectorShare)} of verified holdings with a sector, above the ${formatPercentage(policy.maxSectorShare)} report-policy threshold.`,
            share: sector.largestSectorShare,
            threshold: policy.maxSectorShare,
        });
    }
    return alerts;
}

function buildExecutiveSummary(
    period: string,
    analysis: FamilyWealthAnalysis,
    cashMovements: MonthlyReportCashMovements | null,
    fireProgress: MonthlyReportFireProgress | null,
): string[] {
    const currency = analysis.currency;
    const lines: string[] = [
        `Verified net worth at the valuation date: ${formatMetric(analysis.family.netWorthVerified, currency)}.`,
        `Net worth including estimates (labelled, not verified): ${formatMetric(analysis.family.netWorthIncludingEstimates, currency)}.`,
    ];
    if (analysis.changeSincePrior !== null) {
        const change = analysis.changeSincePrior;
        lines.push(
            `Verified net worth moved ${formatMoney(change.verifiedNetWorthChangeMinorUnits, currency)} since ${change.priorAsOf}` +
                (change.verifiedNetWorthChangePercent === null
                    ? ` (percentage unavailable: ${change.verifiedNetWorthChangePercentUnavailableReason ?? 'no reason recorded'}).`
                    : ` (${formatPercentage(change.verifiedNetWorthChangePercent)}).`),
        );
    }
    if (cashMovements !== null) {
        lines.push(
            `Period ${period} contributions ${formatMoney(cashMovements.contributionsMinorUnits, currency)}, withdrawals ${formatMoney(cashMovements.withdrawalsMinorUnits, currency)}, net ${formatMoney(cashMovements.netMinorUnits, currency)}.`,
        );
    }
    if (fireProgress !== null) {
        lines.push(
            `FIRE corpus progress ${formatPercentage(fireProgress.progressFraction)} of target under the stated assumptions (scenario, not a guarantee).`,
        );
    }
    return lines;
}

/** Self-contained, script-free HTML; print/PDF via the browser print path. */
export function renderMonthlyFamilyOfficeReportHtml(report: MonthlyFamilyOfficeReportData): string {
    validateMonthlyFamilyOfficeReport(report);
    const { analysis } = report;
    const currency = report.currency;
    const family = analysis.family;
    const performance = analysis.performance;

    const metricRows = (rows: ReadonlyArray<readonly [string, string]>): string =>
        `<table><tbody>${rows
            .map(
                ([label, value]) =>
                    `<tr><th scope="row">${escapeHtml(label)}</th><td class="numeric">${escapeHtml(value)}</td></tr>`,
            )
            .join('')}</tbody></table>`;

    const movement =
        analysis.changeSincePrior === null
            ? `<p class="empty-state">${escapeHtml(analysis.changeSincePriorUnavailableReason ?? 'Net-worth movement is unavailable.')}</p>`
            : metricRows([
                  ['Prior snapshot', analysis.changeSincePrior.priorAsOf],
                  [
                      'Prior verified net worth',
                      formatMoney(
                          analysis.changeSincePrior.priorVerifiedNetWorthMinorUnits,
                          currency,
                      ),
                  ],
                  [
                      'Change in verified net worth',
                      formatMoney(
                          analysis.changeSincePrior.verifiedNetWorthChangeMinorUnits,
                          currency,
                      ),
                  ],
                  [
                      'Change percent',
                      analysis.changeSincePrior.verifiedNetWorthChangePercent === null
                          ? `Unavailable — ${analysis.changeSincePrior.verifiedNetWorthChangePercentUnavailableReason ?? 'no reason recorded'}`
                          : formatPercentage(
                                analysis.changeSincePrior.verifiedNetWorthChangePercent,
                            ),
                  ],
              ]) + `<p>${escapeHtml(analysis.changeSincePrior.note)}</p>`;

    const allocation =
        analysis.allocationVerified === null
            ? `<p class="empty-state">${escapeHtml(analysis.allocationVerifiedUnavailableReason ?? 'Verified allocation is unavailable.')}</p>`
            : `<table><caption>Verified asset allocation</caption><thead><tr><th scope="col">Asset class</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Allocation</th></tr></thead><tbody>${analysis.allocationVerified.rows
                  .map(
                      (row) =>
                          `<tr><th scope="row">${escapeHtml(row.assetClass)}</th><td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatPercentage(row.weight))}</td></tr>`,
                  )
                  .join('')}</tbody></table>`;

    const movements =
        report.cashMovements === null
            ? '<p class="empty-state">Not included in this report: contributions and withdrawals were not supplied.</p>'
            : metricRows([
                  [
                      'Contributions',
                      formatMoney(report.cashMovements.contributionsMinorUnits, currency),
                  ],
                  [
                      'Withdrawals',
                      formatMoney(report.cashMovements.withdrawalsMinorUnits, currency),
                  ],
                  ['Net contributions', formatMoney(report.cashMovements.netMinorUnits, currency)],
              ]) + `<p>${escapeHtml(report.cashMovements.scopeNote)}</p>`;

    const fire =
        report.fireProgress === null
            ? '<p class="empty-state">Not included in this report: FIRE progress was not supplied.</p>'
            : metricRows([
                  [
                      'Current corpus',
                      formatMoney(report.fireProgress.currentCorpusMinorUnits, currency),
                  ],
                  [
                      'Target corpus',
                      formatMoney(report.fireProgress.targetCorpusMinorUnits, currency),
                  ],
                  ['Progress', formatPercentage(report.fireProgress.progressFraction)],
              ]) +
              `<p>Scenario under stated assumptions, not a guaranteed outcome. ${escapeHtml(report.fireProgress.assumptionsNote)}</p>`;

    const alerts =
        report.riskAlerts.length === 0
            ? '<p>No concentration alert against the report policy thresholds. Absence of an alert is not a statement that the portfolio is low-risk.</p>'
            : `<ul>${report.riskAlerts.map((alert) => `<li>${escapeHtml(alert.message)}</li>`).join('')}</ul>`;

    const decisions =
        report.ownerDecisions.length === 0
            ? '<p>No owner decisions were recorded for this report.</p>'
            : `<ul>${report.ownerDecisions
                  .map(
                      (d) =>
                          `<li><strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.id)}): ${escapeHtml(d.detail)}</li>`,
                  )
                  .join('')}</ul>`;

    const missing =
        report.missingData.length === 0
            ? '<p>None recorded.</p>'
            : `<ul>${report.missingData.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

    const section = (id: string, title: string, body: string): string =>
        `<section aria-labelledby="${id}"><h2 id="${id}">${escapeHtml(title)}</h2>${body}</section>`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Monthly Family Office Report — ${escapeHtml(report.period)}</title>
<style>
:root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
.eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); }
h2 { margin-top: 0; font-size: 1.25rem; }
.metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
table { width: 100%; border-collapse: collapse; }
caption { text-align: left; padding-bottom: .75rem; color: #526579; }
th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; }
thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
.numeric { text-align: right; font-variant-numeric: tabular-nums; }
.empty-state, footer { color: #526579; font-size: .9rem; }
@media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">PFO OS · Monthly Family Office Report</p>
<h1>${escapeHtml(report.period)}</h1>
<div class="metadata">
<span>Valuation date: <time datetime="${escapeHtml(report.valuationDate)}">${escapeHtml(report.valuationDate)}</time></span>
<span>Generated: <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(report.generatedAt)}</time></span>
<span>Currency: ${escapeHtml(currency)}</span>
</div>
</header>
${section('executive-summary', 'Executive summary', `<ul>${report.executiveSummary.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`)}
${section(
    'net-worth',
    'Net worth and movement',
    metricRows([
        ['Verified net worth', formatMetric(family.netWorthVerified, currency)],
        [
            'Net worth including estimates',
            formatMetric(family.netWorthIncludingEstimates, currency),
        ],
        ['Verified holdings value', formatMetric(family.holdingsVerifiedValue, currency)],
        ['Cash', formatMetric(family.cash, currency)],
    ]) + movement,
)}
${section(
    'performance',
    'Performance and gains',
    metricRows([
        ['Realised gains', formatMoney(performance.realizedPnlMinorUnits, currency)],
        ['Unrealised gains (verified)', formatMetric(performance.unrealizedPnlVerified, currency)],
        [
            'Unrealised gains (including estimates)',
            formatMetric(performance.unrealizedPnlIncludingEstimates, currency),
        ],
        ['Dividends', formatMoney(performance.dividendsMinorUnits, currency)],
        ['Interest', formatMoney(performance.interestMinorUnits, currency)],
        ['Net gain (verified)', formatMetric(performance.netGainVerified, currency)],
        ['Family XIRR', formatMetric(performance.xirr, currency, true)],
    ]),
)}
${section('allocation', 'Asset allocation', allocation)}
${section('movements', 'Contributions and withdrawals', movements)}
${section(
    'liabilities',
    'Liabilities',
    metricRows([
        ['Verified liabilities', formatMoney(family.liabilitiesVerifiedMinorUnits, currency)],
        [
            'Estimated liabilities (labelled)',
            formatMoney(family.liabilitiesEstimatedMinorUnits, currency),
        ],
    ]),
)}
${section('fire', 'FIRE progress', fire)}
${section('risk', 'Risk and concentration alerts', alerts)}
${section('data-quality', 'Data-quality exceptions and missing data', missing)}
${section('decisions', 'Decisions requiring owner attention', decisions)}
<footer><p>Figures are carried from the validated family-wealth analysis at the valuation date above. Estimates are labelled and never shown as verified. Missing data is disclosed, not estimated. FIRE figures are scenarios under stated assumptions, not guarantees.</p></footer>
</main>
</body>
</html>
`;
}

/** Spreadsheet-safe CSV: quoted text cells, formula-like values prefixed. Amounts in integer paise. */
export function renderMonthlyFamilyOfficeReportCsv(report: MonthlyFamilyOfficeReportData): string {
    validateMonthlyFamilyOfficeReport(report);
    const { analysis } = report;
    const rows: Array<readonly [string, string, string, string]> = [
        ['section', 'item', 'valueMinorUnitsOrFraction', 'note'],
        ['report', 'period', report.period, ''],
        ['report', 'valuationDate', report.valuationDate, ''],
        ['report', 'generatedAt', report.generatedAt, ''],
        ['report', 'currency', report.currency, ''],
    ];
    const metric = (sectionName: string, item: string, value: FamilyWealthMetric): void => {
        rows.push([
            sectionName,
            item,
            value.value === null ? '' : String(value.value),
            value.value === null
                ? `Unavailable — ${value.unavailableReason ?? 'no reason recorded'}`
                : '',
        ]);
    };
    metric('net-worth', 'verifiedNetWorth', analysis.family.netWorthVerified);
    metric('net-worth', 'netWorthIncludingEstimates', analysis.family.netWorthIncludingEstimates);
    if (analysis.changeSincePrior !== null) {
        rows.push(['net-worth-movement', 'priorAsOf', analysis.changeSincePrior.priorAsOf, '']);
        rows.push([
            'net-worth-movement',
            'verifiedNetWorthChange',
            String(analysis.changeSincePrior.verifiedNetWorthChangeMinorUnits),
            '',
        ]);
    }
    rows.push(['gains', 'realizedPnl', String(analysis.performance.realizedPnlMinorUnits), '']);
    metric('gains', 'unrealizedPnlVerified', analysis.performance.unrealizedPnlVerified);
    metric(
        'gains',
        'unrealizedPnlIncludingEstimates',
        analysis.performance.unrealizedPnlIncludingEstimates,
    );
    if (analysis.allocationVerified !== null) {
        for (const row of analysis.allocationVerified.rows) {
            rows.push([
                'allocation-verified',
                row.assetClass,
                String(row.valueMinorUnits),
                `weight ${String(row.weight)}`,
            ]);
        }
    }
    if (report.cashMovements !== null) {
        rows.push([
            'movements',
            'contributions',
            String(report.cashMovements.contributionsMinorUnits),
            report.cashMovements.scopeNote,
        ]);
        rows.push([
            'movements',
            'withdrawals',
            String(report.cashMovements.withdrawalsMinorUnits),
            '',
        ]);
        rows.push(['movements', 'net', String(report.cashMovements.netMinorUnits), '']);
    }
    rows.push([
        'liabilities',
        'verified',
        String(analysis.family.liabilitiesVerifiedMinorUnits),
        '',
    ]);
    rows.push([
        'liabilities',
        'estimated',
        String(analysis.family.liabilitiesEstimatedMinorUnits),
        'labelled estimate',
    ]);
    if (report.fireProgress !== null) {
        rows.push([
            'fire',
            'currentCorpus',
            String(report.fireProgress.currentCorpusMinorUnits),
            report.fireProgress.assumptionsNote,
        ]);
        rows.push(['fire', 'targetCorpus', String(report.fireProgress.targetCorpusMinorUnits), '']);
        rows.push([
            'fire',
            'progressFraction',
            String(report.fireProgress.progressFraction),
            'scenario, not a guarantee',
        ]);
    }
    for (const alert of report.riskAlerts) {
        rows.push(['risk-alert', alert.kind, String(alert.share), alert.message]);
    }
    for (const item of report.missingData) {
        rows.push(['missing-data', item, '', '']);
    }
    for (const decision of report.ownerDecisions) {
        rows.push(['owner-decision', decision.id, '', `${decision.title}: ${decision.detail}`]);
    }
    const quote = (value: string): string => {
        const safe = /^[ \t]*[=+\-@']/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    return `${rows.map((row) => row.map(quote).join(',')).join('\r\n')}\r\n`;
}

function validateCashMovements(value: MonthlyReportCashMovements): void {
    for (const [name, amount] of [
        ['contributionsMinorUnits', value.contributionsMinorUnits],
        ['withdrawalsMinorUnits', value.withdrawalsMinorUnits],
        ['netMinorUnits', value.netMinorUnits],
    ] as const) {
        if (!Number.isSafeInteger(amount)) {
            throw new RangeError(`${name} must be integer minor units.`);
        }
    }
    if (value.contributionsMinorUnits < 0 || value.withdrawalsMinorUnits < 0) {
        throw new RangeError(
            'Contributions and withdrawals must be non-negative; direction is carried by the field.',
        );
    }
    if (value.netMinorUnits !== value.contributionsMinorUnits - value.withdrawalsMinorUnits) {
        throw new RangeError('netMinorUnits must equal contributions minus withdrawals.');
    }
    if (typeof value.scopeNote !== 'string' || value.scopeNote.trim().length === 0) {
        throw new RangeError('cashMovements.scopeNote is required.');
    }
}

function validateFireProgress(value: MonthlyReportFireProgress): void {
    if (!Number.isSafeInteger(value.currentCorpusMinorUnits) || value.currentCorpusMinorUnits < 0) {
        throw new RangeError('currentCorpusMinorUnits must be a non-negative integer.');
    }
    if (!Number.isSafeInteger(value.targetCorpusMinorUnits) || value.targetCorpusMinorUnits <= 0) {
        throw new RangeError('targetCorpusMinorUnits must be a positive integer.');
    }
    const expected = value.currentCorpusMinorUnits / value.targetCorpusMinorUnits;
    if (
        !Number.isFinite(value.progressFraction) ||
        Math.abs(value.progressFraction - expected) > 1e-9
    ) {
        throw new RangeError(
            'progressFraction must equal current corpus divided by target corpus.',
        );
    }
    if (typeof value.assumptionsNote !== 'string' || value.assumptionsNote.trim().length === 0) {
        throw new RangeError(
            'fireProgress.assumptionsNote is required; scenarios must state assumptions.',
        );
    }
}

function validateOwnerDecisions(decisions: readonly MonthlyReportOwnerDecision[]): void {
    const list: unknown = decisions;
    if (!Array.isArray(list)) {
        throw new RangeError('ownerDecisions must be a list.');
    }
    const seen = new Set<string>();
    for (const entry of list as readonly unknown[]) {
        const decision = entry as Partial<MonthlyReportOwnerDecision> | null;
        if (
            decision === null ||
            typeof decision !== 'object' ||
            typeof decision.id !== 'string' ||
            decision.id.trim().length === 0 ||
            seen.has(decision.id) ||
            typeof decision.title !== 'string' ||
            decision.title.trim().length === 0 ||
            typeof decision.detail !== 'string' ||
            decision.detail.trim().length === 0
        ) {
            throw new RangeError('Each owner decision needs a unique id, title and detail.');
        }
        seen.add(decision.id);
    }
}

function validateRiskPolicy(policy: MonthlyReportRiskPolicy): void {
    for (const [name, threshold] of [
        ['maxInstrumentShare', policy.maxInstrumentShare],
        ['maxSectorShare', policy.maxSectorShare],
    ] as const) {
        if (
            typeof threshold !== 'number' ||
            !Number.isFinite(threshold) ||
            threshold <= 0 ||
            threshold > 1
        ) {
            throw new RangeError(`${name} must be a fraction in (0, 1].`);
        }
    }
}

function assertValidDate(name: string, value: Date): void {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new RangeError(`${name} must be a valid Date.`);
    }
}

function assertValidDateString(name: string, value: string): void {
    if (
        typeof value !== 'string' ||
        Number.isNaN(new Date(value).getTime()) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${name} must be a valid ISO-8601 UTC timestamp.`);
    }
}

function formatMetric(metric: FamilyWealthMetric, currency: string, asRatio = false): string {
    if (metric.value === null) {
        return `Unavailable — ${metric.unavailableReason ?? 'no reason recorded'}`;
    }
    return asRatio ? formatPercentage(metric.value) : formatMoney(metric.value, currency);
}

function formatMoney(amountMinorUnits: number, currency: string): string {
    const formatted = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amountMinorUnits / 100);
    return `${currency} ${formatted}`;
}

function formatPercentage(fraction: number): string {
    return `${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(fraction * 100)}%`;
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}
