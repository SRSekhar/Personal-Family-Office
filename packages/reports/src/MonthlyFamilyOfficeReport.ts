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

/**
 * FIRE progress supplied whole by the caller; assumptions travel
 * with it. When the progress comes from a persisted simulation
 * run, `valuationDate` is that run's as-of date (YYYY-MM-DD): it
 * must not be after the report valuation date and must be within
 * FIRE_PROGRESS_MAX_AGE_DAYS before it, so stale progress is
 * refused here and disclosed unavailable by the caller instead of
 * rendering as current. Absent only for legacy callers that carry
 * no run date.
 */
export interface MonthlyReportFireProgress {
    readonly currentCorpusMinorUnits: number;
    readonly targetCorpusMinorUnits: number;
    /** current / target as a fraction; checked against the amounts. */
    readonly progressFraction: number;
    /** Assumed return/inflation etc. — a scenario, never a guarantee. */
    readonly assumptionsNote: string;
    /** As-of (valuation) date of the persisted FIRE run, YYYY-MM-DD. */
    readonly valuationDate?: string;
    /** When the run was recorded, canonical ISO-8601 timestamp. */
    readonly recordedAt?: string;
    /** Liabilities deducted from investable assets in the run. */
    readonly liabilitiesMinorUnits?: number;
    /** Investable assets minus liabilities: the simulated opening balance. */
    readonly openingBalanceMinorUnits?: number;
    /** Projected FI date under the stated assumptions, or null. */
    readonly financialIndependenceDate?: string | null;
}

/** Staleness horizon for persisted FIRE progress, in days. */
export const FIRE_PROGRESS_MAX_AGE_DAYS = 45;

export interface MonthlyReportOwnerDecision {
    readonly id: string;
    readonly title: string;
    readonly detail: string;
}

/** A return figure, or explicitly unavailable with its reason. */
export interface MonthlyReportReturnFigure {
    /** Decimal fraction (0.1 = 10%), or null when unavailable. */
    readonly value: number | null;
    readonly unavailableReason: string | null;
}

/**
 * Portfolio performance detail carried whole from the canonical
 * consolidated-performance engine: XIRR, time-weighted and absolute
 * returns, each unavailable-with-reason rather than invented.
 */
export interface MonthlyReportPerformanceDetail {
    readonly xirr: MonthlyReportReturnFigure;
    readonly timeWeightedReturn: MonthlyReportReturnFigure;
    readonly absoluteReturn: MonthlyReportReturnFigure;
    readonly valuationQuality: string;
    readonly cashFlowBasis: string;
    readonly investedMinorUnits: number;
    readonly withdrawnMinorUnits: number;
    /** Must equal invested − withdrawn; checked fail-closed. */
    readonly netInvestedMinorUnits: number;
    /** Null when any open position is unvalued. */
    readonly currentValueMinorUnits: number | null;
    readonly unvaluedOpenPositionCount: number;
    readonly warnings: readonly string[];
}

export interface MonthlyReportCapitalGainsRow {
    readonly currency: string;
    readonly realizedShortTermMinorUnits: number;
    readonly realizedLongTermMinorUnits: number;
    /** Must equal short + long; checked fail-closed. */
    readonly realizedTotalMinorUnits: number;
    readonly unrealizedShortTermMinorUnits: number;
    readonly unrealizedLongTermMinorUnits: number;
}

/**
 * Capital gains per currency from the FIFO tax-lot engine. Rows are
 * never added across currencies and no FX rate is assumed; the rule
 * status note travels with the figures (assumptions stay labelled).
 */
export interface MonthlyReportCapitalGains {
    readonly rows: readonly MonthlyReportCapitalGainsRow[];
    readonly ruleStatusNote: string;
    readonly warnings: readonly string[];
}

export interface MonthlyReportCashFlowCategory {
    readonly category: string;
    readonly incomeMinorUnits: number;
    readonly expensesMinorUnits: number;
    /** Must equal income − expenses; checked fail-closed. */
    readonly netMinorUnits: number;
    readonly transactionCount: number;
}

/**
 * Household cash flow for the period (recorded income/expense
 * entries). Category rows must sum to the totals, so a partial
 * category list cannot silently understate the section.
 */
export interface MonthlyReportHouseholdCashFlow {
    readonly incomeMinorUnits: number;
    readonly expensesMinorUnits: number;
    /** Must equal income − expenses; checked fail-closed. */
    readonly netMinorUnits: number;
    /** Net / income as a fraction; null when income is zero. */
    readonly savingsRateFraction: number | null;
    readonly transactionCount: number;
    readonly categories: readonly MonthlyReportCashFlowCategory[];
    readonly scopeNote: string;
}

export interface MonthlyReportLiabilityRow {
    readonly label: string;
    readonly amountMinorUnits: number;
    readonly basis: 'verified' | 'estimated';
    /** Per-loan identity when the row is one recorded loan. */
    readonly description?: string;
    readonly memberName?: string;
    readonly accountId?: string | null;
    readonly institutionId?: string | null;
}

/**
 * Liability drill-down rows. Verified rows must sum to the analysis
 * verified-liabilities total and estimated rows to the estimated
 * total, so the drill-down always reconciles to the headline.
 */
export interface MonthlyReportLiabilitiesDetail {
    readonly rows: readonly MonthlyReportLiabilityRow[];
}

/** Risk detail beyond concentration thresholds, carried whole. */
export interface MonthlyReportRiskDetail {
    readonly warnings: readonly string[];
    /** Fractions of valued holdings, 0..1. */
    readonly staleShare: number;
    readonly estimatedShare: number;
    readonly maximumDrawdown: number | null;
    readonly annualizedVolatility: number | null;
    readonly historyUnavailableReason: string | null;
}

export interface MonthlyReportDataQualityException {
    readonly severity: 'high' | 'medium' | 'low';
    readonly label: string;
    readonly detail: string;
    /** In-app drill-down anchor, e.g. '#investment-corporate-actions'. */
    readonly href?: string;
}

/** Section drill-down anchors into the dashboard workspaces. */
export const MONTHLY_REPORT_DEFAULT_DRILL_DOWNS: Readonly<Record<string, string>> = {
    'net-worth': '#family-wealth',
    performance: '#consolidated-performance',
    'capital-gains': '#tax-lots',
    allocation: '#family-wealth',
    movements: '#investment-cash-ledger',
    'household-cash-flow': '#cash-flow',
    liabilities: '#family-setup',
    fire: '#fire-simulator',
    risk: '#portfolio-risk',
    'data-quality': '#monthly-report',
    decisions: '#obligations-register',
};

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
    readonly performanceDetail?: MonthlyReportPerformanceDetail | null;
    readonly capitalGains?: MonthlyReportCapitalGains | null;
    readonly householdCashFlow?: MonthlyReportHouseholdCashFlow | null;
    readonly liabilitiesDetail?: MonthlyReportLiabilitiesDetail | null;
    readonly riskDetail?: MonthlyReportRiskDetail | null;
    readonly dataQualityExceptions?: readonly MonthlyReportDataQualityException[];
    readonly drillDowns?: Readonly<Record<string, string>>;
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
    readonly performanceDetail: MonthlyReportPerformanceDetail | null;
    readonly capitalGains: MonthlyReportCapitalGains | null;
    readonly householdCashFlow: MonthlyReportHouseholdCashFlow | null;
    readonly liabilitiesDetail: MonthlyReportLiabilitiesDetail | null;
    readonly riskDetail: MonthlyReportRiskDetail | null;
    readonly dataQualityExceptions: readonly MonthlyReportDataQualityException[];
    readonly drillDowns: Readonly<Record<string, string>>;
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
        validateFireProgress(fireProgress, input.valuationDate);
    }
    const ownerDecisions = [...(input.ownerDecisions ?? [])];
    validateOwnerDecisions(ownerDecisions);
    const sections = normalizeSections(input);
    validateSections(sections, input.analysis);

    const analysis = input.analysis;
    const missingData = buildMissingData(analysis, cashMovements, fireProgress, sections);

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
        ...sections,
        missingData,
        executiveSummary: buildExecutiveSummary(
            input.period,
            analysis,
            cashMovements,
            fireProgress,
            sections,
            ownerDecisions,
            deriveRiskAlerts(analysis, riskPolicy),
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
        validateFireProgress(report.fireProgress, new Date(report.valuationDate));
    }
    validateOwnerDecisions(report.ownerDecisions);
    // Additive sections: a legacy report carrying none of them stays
    // valid; once any is present, all are normalized and checked.
    const legacy = isLegacySections(report);
    const sections = legacy ? null : normalizeSections(report);
    if (sections !== null) {
        validateSections(sections, report.analysis);
    }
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
        sections,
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
        sections,
        report.ownerDecisions,
        report.riskAlerts,
    );
    if (JSON.stringify(expectedSummary) !== JSON.stringify(report.executiveSummary)) {
        throw new RangeError(
            'executiveSummary does not match the analysis and supplied sections.',
        );
    }
}

type MonthlyReportSections = Pick<
    MonthlyFamilyOfficeReportData,
    | 'performanceDetail'
    | 'capitalGains'
    | 'householdCashFlow'
    | 'liabilitiesDetail'
    | 'riskDetail'
    | 'dataQualityExceptions'
    | 'drillDowns'
>;

function isLegacySections(report: MonthlyFamilyOfficeReportData): boolean {
    const partial = report as Partial<MonthlyReportSections>;
    return (
        partial.performanceDetail === undefined &&
        partial.capitalGains === undefined &&
        partial.householdCashFlow === undefined &&
        partial.liabilitiesDetail === undefined &&
        partial.riskDetail === undefined &&
        partial.dataQualityExceptions === undefined &&
        partial.drillDowns === undefined
    );
}

function normalizeSections(
    source: Partial<MonthlyReportSections>,
): MonthlyReportSections {
    return {
        performanceDetail: source.performanceDetail ?? null,
        capitalGains: source.capitalGains ?? null,
        householdCashFlow: source.householdCashFlow ?? null,
        liabilitiesDetail: source.liabilitiesDetail ?? null,
        riskDetail: source.riskDetail ?? null,
        dataQualityExceptions: [...(source.dataQualityExceptions ?? [])],
        drillDowns: { ...MONTHLY_REPORT_DEFAULT_DRILL_DOWNS, ...(source.drillDowns ?? {}) },
    };
}

function buildMissingData(
    analysis: FamilyWealthAnalysis,
    cashMovements: MonthlyReportCashMovements | null,
    fireProgress: MonthlyReportFireProgress | null,
    sections: MonthlyReportSections | null,
): string[] {
    const missingData: string[] = [];
    if (cashMovements === null) {
        missingData.push('Contributions and withdrawals for the period were not supplied.');
    }
    if (fireProgress === null) {
        missingData.push('FIRE progress was not supplied.');
    }
    if (sections !== null) {
        if (sections.performanceDetail === null) {
            missingData.push('Portfolio performance detail (XIRR/TWR) was not supplied.');
        }
        if (sections.capitalGains === null) {
            missingData.push('Capital-gains detail was not supplied.');
        }
        if (sections.householdCashFlow === null) {
            missingData.push('Household cash flow for the period was not supplied.');
        }
        if (sections.liabilitiesDetail === null) {
            missingData.push('Liability drill-down rows were not supplied.');
        }
        if (sections.riskDetail === null) {
            missingData.push('Risk detail was not supplied.');
        }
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
    sections: MonthlyReportSections | null,
    ownerDecisions: readonly MonthlyReportOwnerDecision[] = [],
    riskAlerts: readonly MonthlyReportRiskAlert[] = [],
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
            `FIRE corpus progress ${formatPercentage(fireProgress.progressFraction)} of target under the stated assumptions (scenario, not a guarantee)`
                + (fireProgress.valuationDate
                    ? `, from the saved run valued ${fireProgress.valuationDate}.`
                    : '.'),
        );
    }
    if (sections?.performanceDetail) {
        const detail = sections.performanceDetail;
        lines.push(
            `Portfolio XIRR ${formatReturnFigure(detail.xirr)}, time-weighted return ${formatReturnFigure(detail.timeWeightedReturn)} (valuation quality: ${detail.valuationQuality}).`,
        );
    }
    if (sections?.householdCashFlow) {
        const flow = sections.householdCashFlow;
        lines.push(
            `Household cash flow in ${period}: income ${formatMoney(flow.incomeMinorUnits, currency)}, expenses ${formatMoney(flow.expensesMinorUnits, currency)}, net ${formatMoney(flow.netMinorUnits, currency)}.`,
        );
    }
    lines.push(
        `Liabilities: verified ${formatMoney(analysis.family.liabilitiesVerifiedMinorUnits, currency)}, estimated (labelled) ${formatMoney(analysis.family.liabilitiesEstimatedMinorUnits, currency)}.`,
    );
    if (sections?.capitalGains && sections.capitalGains.rows.length > 0) {
        for (const row of sections.capitalGains.rows) {
            lines.push(
                `Capital gains (${row.currency}, never added across currencies): realised ${formatMoney(row.realizedTotalMinorUnits, row.currency)} (short-term ${formatMoney(row.realizedShortTermMinorUnits, row.currency)}, long-term ${formatMoney(row.realizedLongTermMinorUnits, row.currency)}).`,
            );
        }
    }
    if (riskAlerts.length > 0) {
        lines.push(
            `${String(riskAlerts.length)} concentration risk alert(s) against the report policy; see the risk section.`,
        );
    }
    if (ownerDecisions.length > 0) {
        lines.push(
            `${String(ownerDecisions.length)} decision(s) require owner attention; see the decisions section.`,
        );
    }
    if (sections && sections.dataQualityExceptions.length > 0) {
        lines.push(
            `${String(sections.dataQualityExceptions.length)} data-quality exception(s) need review; see the data-quality section.`,
        );
    }
    return lines;
}

function formatReturnFigure(figure: MonthlyReportReturnFigure): string {
    return figure.value === null
        ? `unavailable (${figure.unavailableReason ?? 'no reason recorded'})`
        : formatPercentage(figure.value);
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
                  ...(report.fireProgress.valuationDate
                      ? [['FIRE run valuation date', report.fireProgress.valuationDate] as const]
                      : []),
                  ...(report.fireProgress.recordedAt
                      ? [['FIRE run recorded', report.fireProgress.recordedAt] as const]
                      : []),
                  [
                      'Current corpus (investable assets)',
                      formatMoney(report.fireProgress.currentCorpusMinorUnits, currency),
                  ],
                  ...(report.fireProgress.liabilitiesMinorUnits !== undefined
                      ? [[
                            'Liabilities deducted in the simulation',
                            formatMoney(report.fireProgress.liabilitiesMinorUnits, currency),
                        ] as const]
                      : []),
                  ...(report.fireProgress.openingBalanceMinorUnits !== undefined
                      ? [[
                            'Opening simulated balance (investable − liabilities)',
                            formatMoney(report.fireProgress.openingBalanceMinorUnits, currency),
                        ] as const]
                      : []),
                  [
                      'Target corpus today',
                      formatMoney(report.fireProgress.targetCorpusMinorUnits, currency),
                  ],
                  ['Progress', formatPercentage(report.fireProgress.progressFraction)],
                  ...(report.fireProgress.financialIndependenceDate !== undefined
                      ? [[
                            'Projected FI date (scenario)',
                            report.fireProgress.financialIndependenceDate
                                ?? 'Not reached under the stated assumptions',
                        ] as const]
                      : []),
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

    const sections = isLegacySections(report) ? null : normalizeSections(report);
    const drillDowns = sections?.drillDowns ?? MONTHLY_REPORT_DEFAULT_DRILL_DOWNS;
    const section = (id: string, title: string, body: string): string => {
        const href = drillDowns[id];
        const link = href
            ? `<p class="drill-down"><a href="${escapeHtml(href)}">Open in PFO OS</a></p>`
            : '';
        return `<section aria-labelledby="${id}"><h2 id="${id}">${escapeHtml(title)}</h2>${body}${link}</section>`;
    };

    const memberRows = analysis.members
        .map(
            (member) =>
                `<tr><th scope="row">${escapeHtml(member.memberName)}</th><td class="numeric">${escapeHtml(formatMetric(member.netWorthVerified, currency))}</td><td class="numeric">${escapeHtml(formatMetric(member.netWorthIncludingEstimates, currency))}</td><td class="numeric">${escapeHtml(formatMoney(member.liabilitiesVerifiedMinorUnits + member.liabilitiesEstimatedMinorUnits, currency))}</td></tr>`,
        )
        .join('');
    const membersTable =
        analysis.members.length === 0
            ? ''
            : `<table><caption>Net worth by member</caption><thead><tr><th scope="col">Member</th><th scope="col" class="numeric">Verified</th><th scope="col" class="numeric">Including estimates</th><th scope="col" class="numeric">Liabilities</th></tr></thead><tbody>${memberRows}</tbody></table>`;
    const accountRows = analysis.accounts
        .map(
            (account) =>
                `<tr><th scope="row">${escapeHtml(account.accountName)} (${escapeHtml(account.memberName)})</th><td class="numeric">${escapeHtml(formatMetric(account.holdingsVerifiedValue, currency))}</td><td class="numeric">${escapeHtml(formatMetric(account.cash, currency))}</td><td class="numeric">${escapeHtml(formatMoney(account.realizedPnlMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatMetric(account.xirr, currency, true))}</td></tr>`,
        )
        .join('');
    const accountsTable =
        analysis.accounts.length === 0
            ? ''
            : `<table><caption>Accounts</caption><thead><tr><th scope="col">Account</th><th scope="col" class="numeric">Verified holdings</th><th scope="col" class="numeric">Cash</th><th scope="col" class="numeric">Realised gains</th><th scope="col" class="numeric">XIRR</th></tr></thead><tbody>${accountRows}</tbody></table>`;

    const performanceDetail =
        sections === null || sections.performanceDetail === null
            ? '<p class="empty-state">Not included in this report: portfolio performance detail was not supplied.</p>'
            : metricRows([
                  ['XIRR (money-weighted)', formatReturnFigure(sections.performanceDetail.xirr)],
                  [
                      'Time-weighted return',
                      formatReturnFigure(sections.performanceDetail.timeWeightedReturn),
                  ],
                  [
                      'Absolute return',
                      formatReturnFigure(sections.performanceDetail.absoluteReturn),
                  ],
                  ['Valuation quality', sections.performanceDetail.valuationQuality],
                  ['Cash-flow basis', sections.performanceDetail.cashFlowBasis],
                  ['Invested', formatMoney(sections.performanceDetail.investedMinorUnits, currency)],
                  [
                      'Withdrawn',
                      formatMoney(sections.performanceDetail.withdrawnMinorUnits, currency),
                  ],
                  [
                      'Net invested',
                      formatMoney(sections.performanceDetail.netInvestedMinorUnits, currency),
                  ],
                  [
                      'Current value',
                      sections.performanceDetail.currentValueMinorUnits === null
                          ? `Unavailable — ${String(sections.performanceDetail.unvaluedOpenPositionCount)} open position(s) unvalued`
                          : formatMoney(sections.performanceDetail.currentValueMinorUnits, currency),
                  ],
              ]) +
              (sections.performanceDetail.warnings.length === 0
                  ? ''
                  : `<ul>${sections.performanceDetail.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`);

    const capitalGains =
        sections === null || sections.capitalGains === null
            ? '<p class="empty-state">Not included in this report: capital-gains detail was not supplied.</p>'
            : (sections.capitalGains.rows.length === 0
                  ? '<p>No realised or unrealised capital gains recorded.</p>'
                  : `<table><caption>Capital gains by currency (never added across currencies)</caption><thead><tr><th scope="col">Currency</th><th scope="col" class="numeric">Realised short-term</th><th scope="col" class="numeric">Realised long-term</th><th scope="col" class="numeric">Realised total</th><th scope="col" class="numeric">Unrealised short-term</th><th scope="col" class="numeric">Unrealised long-term</th></tr></thead><tbody>${sections.capitalGains.rows
                        .map(
                            (row) =>
                                `<tr><th scope="row">${escapeHtml(row.currency)}</th><td class="numeric">${escapeHtml(formatMoney(row.realizedShortTermMinorUnits, row.currency))}</td><td class="numeric">${escapeHtml(formatMoney(row.realizedLongTermMinorUnits, row.currency))}</td><td class="numeric">${escapeHtml(formatMoney(row.realizedTotalMinorUnits, row.currency))}</td><td class="numeric">${escapeHtml(formatMoney(row.unrealizedShortTermMinorUnits, row.currency))}</td><td class="numeric">${escapeHtml(formatMoney(row.unrealizedLongTermMinorUnits, row.currency))}</td></tr>`,
                        )
                        .join('')}</tbody></table>`) +
              `<p>${escapeHtml(sections.capitalGains.ruleStatusNote)}</p>` +
              (sections.capitalGains.warnings.length === 0
                  ? ''
                  : `<ul>${sections.capitalGains.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`);

    const householdCashFlow =
        sections === null || sections.householdCashFlow === null
            ? '<p class="empty-state">Not included in this report: household cash flow was not supplied.</p>'
            : metricRows([
                  ['Income', formatMoney(sections.householdCashFlow.incomeMinorUnits, currency)],
                  [
                      'Expenses',
                      formatMoney(sections.householdCashFlow.expensesMinorUnits, currency),
                  ],
                  ['Net', formatMoney(sections.householdCashFlow.netMinorUnits, currency)],
                  [
                      'Savings rate',
                      sections.householdCashFlow.savingsRateFraction === null
                          ? 'Unavailable — no income recorded in the period'
                          : formatPercentage(sections.householdCashFlow.savingsRateFraction),
                  ],
                  ['Transactions', String(sections.householdCashFlow.transactionCount)],
              ]) +
              (sections.householdCashFlow.categories.length === 0
                  ? ''
                  : `<table><caption>By category</caption><thead><tr><th scope="col">Category</th><th scope="col" class="numeric">Income</th><th scope="col" class="numeric">Expenses</th><th scope="col" class="numeric">Net</th><th scope="col" class="numeric">Count</th></tr></thead><tbody>${sections.householdCashFlow.categories
                        .map(
                            (category) =>
                                `<tr><th scope="row">${escapeHtml(category.category)}</th><td class="numeric">${escapeHtml(formatMoney(category.incomeMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatMoney(category.expensesMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatMoney(category.netMinorUnits, currency))}</td><td class="numeric">${String(category.transactionCount)}</td></tr>`,
                        )
                        .join('')}</tbody></table>`) +
              `<p>${escapeHtml(sections.householdCashFlow.scopeNote)}</p>`;

    const liabilitiesDetail =
        sections === null || sections.liabilitiesDetail === null
            ? '<p class="empty-state">Liability drill-down rows were not supplied; totals above still apply.</p>'
            : sections.liabilitiesDetail.rows.length === 0
              ? '<p>No liabilities recorded.</p>'
              : `<table><caption>Liabilities by loan (reconciles to the totals above)</caption><thead><tr><th scope="col">Liability</th><th scope="col">Member</th><th scope="col">Basis</th><th scope="col" class="numeric">Amount</th></tr></thead><tbody>${sections.liabilitiesDetail.rows
                    .map(
                        (row) =>
                            `<tr><th scope="row">${escapeHtml(row.description ?? row.label)}</th><td>${escapeHtml(row.memberName ?? '')}</td><td>${escapeHtml(row.basis)}</td><td class="numeric">${escapeHtml(formatMoney(row.amountMinorUnits, currency))}</td></tr>`,
                    )
                    .join('')}</tbody></table>`;

    const riskDetail =
        sections === null || sections.riskDetail === null
            ? '<p class="empty-state">Risk detail was not supplied; concentration alerts above still apply.</p>'
            : metricRows([
                  ['Stale-valued share', formatPercentage(sections.riskDetail.staleShare)],
                  ['Estimated-valued share', formatPercentage(sections.riskDetail.estimatedShare)],
                  [
                      'Historical maximum drawdown',
                      sections.riskDetail.maximumDrawdown === null
                          ? `Unavailable — ${sections.riskDetail.historyUnavailableReason ?? 'no reason recorded'}`
                          : formatPercentage(sections.riskDetail.maximumDrawdown),
                  ],
                  [
                      'Annualised volatility',
                      sections.riskDetail.annualizedVolatility === null
                          ? `Unavailable — ${sections.riskDetail.historyUnavailableReason ?? 'no reason recorded'}`
                          : formatPercentage(sections.riskDetail.annualizedVolatility),
                  ],
              ]) +
              (sections.riskDetail.warnings.length === 0
                  ? '<p>No risk guardrail warnings at current thresholds.</p>'
                  : `<ul>${sections.riskDetail.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`);

    const concentration =
        (analysis.instrumentConcentration === null
            ? `<p class="empty-state">${escapeHtml(analysis.instrumentConcentrationUnavailableReason ?? 'Instrument concentration is unavailable.')}</p>`
            : `<table><caption>Top instruments</caption><thead><tr><th scope="col">Instrument</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Share</th></tr></thead><tbody>${analysis.instrumentConcentration.topInstruments
                  .map(
                      (row) =>
                          `<tr><th scope="row">${escapeHtml(row.instrumentName ?? row.instrumentId)}</th><td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatPercentage(row.share))}</td></tr>`,
                  )
                  .join('')}</tbody></table>`) +
        (analysis.sectorConcentration === null
            ? `<p class="empty-state">${escapeHtml(analysis.sectorConcentrationUnavailableReason ?? 'Sector concentration is unavailable.')}</p>`
            : `<table><caption>Sectors</caption><thead><tr><th scope="col">Sector</th><th scope="col" class="numeric">Value</th><th scope="col" class="numeric">Share</th></tr></thead><tbody>${analysis.sectorConcentration.sectors
                  .map(
                      (row) =>
                          `<tr><th scope="row">${escapeHtml(row.assetClass)}</th><td class="numeric">${escapeHtml(formatMoney(row.valueMinorUnits, currency))}</td><td class="numeric">${escapeHtml(formatPercentage(row.weight))}</td></tr>`,
                  )
                  .join('')}</tbody></table>` +
              (analysis.sectorConcentration.valueWithoutSectorMinorUnits > 0
                  ? `<p>Without a recorded sector: ${escapeHtml(formatMoney(analysis.sectorConcentration.valueWithoutSectorMinorUnits, currency))} (disclosed, never redistributed).</p>`
                  : ''));

    const exceptions =
        sections === null || sections.dataQualityExceptions.length === 0
            ? '<p>No data-quality exceptions were recorded for this report.</p>'
            : `<ul>${sections.dataQualityExceptions
                  .map(
                      (exception) =>
                          `<li><strong>${escapeHtml(exception.severity)}</strong> · ${escapeHtml(exception.label)}: ${escapeHtml(exception.detail)}${exception.href ? ` <a href="${escapeHtml(exception.href)}">Review</a>` : ''}</li>`,
                  )
                  .join('')}</ul>`;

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
    ]) +
        movement +
        membersTable +
        accountsTable,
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
    ]) + performanceDetail,
)}
${section('capital-gains', 'Capital gains', capitalGains)}
${section('allocation', 'Asset allocation and concentration', allocation + concentration)}
${section('movements', 'Contributions and withdrawals', movements)}
${section('household-cash-flow', 'Household cash flow', householdCashFlow)}
${section(
    'liabilities',
    'Liabilities',
    metricRows([
        ['Verified liabilities', formatMoney(family.liabilitiesVerifiedMinorUnits, currency)],
        [
            'Estimated liabilities (labelled)',
            formatMoney(family.liabilitiesEstimatedMinorUnits, currency),
        ],
    ]) + liabilitiesDetail,
)}
${section('fire', 'FIRE progress', fire)}
${section('risk', 'Risk and concentration alerts', alerts + riskDetail)}
${section(
    'data-quality',
    'Data-quality exceptions and missing data',
    exceptions + '<h3>Missing data disclosed</h3>' + missing,
)}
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
    for (const line of report.executiveSummary) {
        rows.push(['executive-summary', line, '', '']);
    }
    metric('net-worth', 'verifiedNetWorth', analysis.family.netWorthVerified);
    metric('net-worth', 'netWorthIncludingEstimates', analysis.family.netWorthIncludingEstimates);
    metric('net-worth', 'holdingsVerifiedValue', analysis.family.holdingsVerifiedValue);
    metric('net-worth', 'cash', analysis.family.cash);
    if (analysis.changeSincePrior !== null) {
        rows.push(['net-worth-movement', 'priorAsOf', analysis.changeSincePrior.priorAsOf, '']);
        rows.push([
            'net-worth-movement',
            'verifiedNetWorthChange',
            String(analysis.changeSincePrior.verifiedNetWorthChangeMinorUnits),
            '',
        ]);
        rows.push([
            'net-worth-movement',
            'priorVerifiedNetWorth',
            String(analysis.changeSincePrior.priorVerifiedNetWorthMinorUnits),
            '',
        ]);
        rows.push([
            'net-worth-movement',
            'verifiedNetWorthChangePercent',
            analysis.changeSincePrior.verifiedNetWorthChangePercent === null
                ? ''
                : String(analysis.changeSincePrior.verifiedNetWorthChangePercent),
            analysis.changeSincePrior.verifiedNetWorthChangePercent === null
                ? `Unavailable — ${analysis.changeSincePrior.verifiedNetWorthChangePercentUnavailableReason ?? 'no reason recorded'}`
                : 'fraction',
        ]);
    }
    rows.push(['gains', 'realizedPnl', String(analysis.performance.realizedPnlMinorUnits), '']);
    rows.push(['gains', 'dividends', String(analysis.performance.dividendsMinorUnits), '']);
    rows.push(['gains', 'interest', String(analysis.performance.interestMinorUnits), '']);
    metric('gains', 'netGainVerified', analysis.performance.netGainVerified);
    metric('gains', 'familyXirr', analysis.performance.xirr);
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
    if (analysis.instrumentConcentration !== null) {
        for (const row of analysis.instrumentConcentration.topInstruments) {
            rows.push([
                'concentration-instrument',
                row.instrumentName ?? row.instrumentId,
                String(row.valueMinorUnits),
                `share ${String(row.share)}`,
            ]);
        }
    }
    if (analysis.sectorConcentration !== null) {
        for (const row of analysis.sectorConcentration.sectors) {
            rows.push([
                'concentration-sector',
                row.assetClass,
                String(row.valueMinorUnits),
                `weight ${String(row.weight)}`,
            ]);
        }
        if (analysis.sectorConcentration.valueWithoutSectorMinorUnits > 0) {
            rows.push([
                'concentration-sector',
                'withoutRecordedSector',
                String(analysis.sectorConcentration.valueWithoutSectorMinorUnits),
                'disclosed, never redistributed',
            ]);
        }
    }
    rows.push([
        'risk-policy',
        'maxInstrumentShare',
        String(report.riskPolicy.maxInstrumentShare),
        'fraction',
    ]);
    rows.push(['risk-policy', 'maxSectorShare', String(report.riskPolicy.maxSectorShare), 'fraction']);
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
        if (report.fireProgress.valuationDate !== undefined) {
            rows.push(['fire', 'valuationDate', report.fireProgress.valuationDate, 'saved FIRE run as-of date']);
        }
        if (report.fireProgress.recordedAt !== undefined) {
            rows.push(['fire', 'recordedAt', report.fireProgress.recordedAt, '']);
        }
        if (report.fireProgress.liabilitiesMinorUnits !== undefined) {
            rows.push([
                'fire',
                'liabilitiesDeducted',
                String(report.fireProgress.liabilitiesMinorUnits),
                '',
            ]);
        }
        if (report.fireProgress.openingBalanceMinorUnits !== undefined) {
            rows.push([
                'fire',
                'openingBalance',
                String(report.fireProgress.openingBalanceMinorUnits),
                'investable minus liabilities',
            ]);
        }
        if (report.fireProgress.financialIndependenceDate !== undefined) {
            rows.push([
                'fire',
                'financialIndependenceDate',
                report.fireProgress.financialIndependenceDate ?? '',
                report.fireProgress.financialIndependenceDate === null
                    ? 'not reached under the stated assumptions'
                    : 'scenario, not a guarantee',
            ]);
        }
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
    for (const member of analysis.members) {
        metric('net-worth-by-member', member.memberName, member.netWorthVerified);
        metric(
            'net-worth-including-estimates-by-member',
            member.memberName,
            member.netWorthIncludingEstimates,
        );
        rows.push([
            'liabilities-by-member',
            member.memberName,
            String(member.liabilitiesVerifiedMinorUnits + member.liabilitiesEstimatedMinorUnits),
            `verified ${String(member.liabilitiesVerifiedMinorUnits)}, estimated ${String(member.liabilitiesEstimatedMinorUnits)}`,
        ]);
    }
    for (const account of analysis.accounts) {
        metric('account-holdings-verified', account.accountName, account.holdingsVerifiedValue);
        metric('account-cash', account.accountName, account.cash);
        rows.push([
            'account-realized-pnl',
            account.accountName,
            String(account.realizedPnlMinorUnits),
            account.memberName,
        ]);
        metric('account-xirr', account.accountName, account.xirr);
    }
    const sections = isLegacySections(report) ? null : normalizeSections(report);
    if (sections !== null) {
        const figure = (item: string, value: MonthlyReportReturnFigure): void => {
            rows.push([
                'performance-detail',
                item,
                value.value === null ? '' : String(value.value),
                value.value === null
                    ? `Unavailable — ${value.unavailableReason ?? 'no reason recorded'}`
                    : 'fraction',
            ]);
        };
        if (sections.performanceDetail !== null) {
            const detail = sections.performanceDetail;
            figure('xirr', detail.xirr);
            figure('timeWeightedReturn', detail.timeWeightedReturn);
            figure('absoluteReturn', detail.absoluteReturn);
            rows.push(['performance-detail', 'valuationQuality', detail.valuationQuality, '']);
            rows.push(['performance-detail', 'cashFlowBasis', detail.cashFlowBasis, '']);
            rows.push(['performance-detail', 'invested', String(detail.investedMinorUnits), '']);
            rows.push(['performance-detail', 'withdrawn', String(detail.withdrawnMinorUnits), '']);
            rows.push([
                'performance-detail',
                'netInvested',
                String(detail.netInvestedMinorUnits),
                '',
            ]);
            rows.push([
                'performance-detail',
                'currentValue',
                detail.currentValueMinorUnits === null
                    ? ''
                    : String(detail.currentValueMinorUnits),
                detail.currentValueMinorUnits === null
                    ? `Unavailable — ${String(detail.unvaluedOpenPositionCount)} open position(s) unvalued`
                    : '',
            ]);
            for (const warning of detail.warnings) {
                rows.push(['performance-warning', warning, '', '']);
            }
        }
        if (sections.capitalGains !== null) {
            for (const row of sections.capitalGains.rows) {
                rows.push([
                    'capital-gains',
                    `${row.currency} realizedShortTerm`,
                    String(row.realizedShortTermMinorUnits),
                    sections.capitalGains.ruleStatusNote,
                ]);
                rows.push([
                    'capital-gains',
                    `${row.currency} realizedLongTerm`,
                    String(row.realizedLongTermMinorUnits),
                    '',
                ]);
                rows.push([
                    'capital-gains',
                    `${row.currency} realizedTotal`,
                    String(row.realizedTotalMinorUnits),
                    '',
                ]);
                rows.push([
                    'capital-gains',
                    `${row.currency} unrealizedShortTerm`,
                    String(row.unrealizedShortTermMinorUnits),
                    '',
                ]);
                rows.push([
                    'capital-gains',
                    `${row.currency} unrealizedLongTerm`,
                    String(row.unrealizedLongTermMinorUnits),
                    '',
                ]);
            }
            for (const warning of sections.capitalGains.warnings) {
                rows.push(['capital-gains-warning', warning, '', '']);
            }
        }
        if (sections.householdCashFlow !== null) {
            const flow = sections.householdCashFlow;
            rows.push(['household-cash-flow', 'income', String(flow.incomeMinorUnits), flow.scopeNote]);
            rows.push(['household-cash-flow', 'expenses', String(flow.expensesMinorUnits), '']);
            rows.push(['household-cash-flow', 'net', String(flow.netMinorUnits), '']);
            rows.push([
                'household-cash-flow',
                'savingsRateFraction',
                flow.savingsRateFraction === null ? '' : String(flow.savingsRateFraction),
                flow.savingsRateFraction === null ? 'Unavailable — no income recorded' : 'fraction',
            ]);
            for (const category of flow.categories) {
                rows.push([
                    'household-cash-flow-category',
                    category.category,
                    String(category.netMinorUnits),
                    `income ${String(category.incomeMinorUnits)}, expenses ${String(category.expensesMinorUnits)}, count ${String(category.transactionCount)}`,
                ]);
            }
        }
        if (sections.liabilitiesDetail !== null) {
            for (const row of sections.liabilitiesDetail.rows) {
                rows.push([
                    'liability',
                    row.label,
                    String(row.amountMinorUnits),
                    [row.basis, row.memberName, row.accountId, row.institutionId]
                        .filter((part) => part)
                        .join(' · '),
                ]);
            }
        }
        if (sections.riskDetail !== null) {
            const detail = sections.riskDetail;
            rows.push(['risk-detail', 'staleShare', String(detail.staleShare), 'fraction']);
            rows.push(['risk-detail', 'estimatedShare', String(detail.estimatedShare), 'fraction']);
            rows.push([
                'risk-detail',
                'maximumDrawdown',
                detail.maximumDrawdown === null ? '' : String(detail.maximumDrawdown),
                detail.maximumDrawdown === null
                    ? `Unavailable — ${detail.historyUnavailableReason ?? 'no reason recorded'}`
                    : 'fraction',
            ]);
            rows.push([
                'risk-detail',
                'annualizedVolatility',
                detail.annualizedVolatility === null ? '' : String(detail.annualizedVolatility),
                detail.annualizedVolatility === null
                    ? `Unavailable — ${detail.historyUnavailableReason ?? 'no reason recorded'}`
                    : 'fraction',
            ]);
            for (const warning of detail.warnings) {
                rows.push(['risk-warning', warning, '', '']);
            }
        }
        for (const exception of sections.dataQualityExceptions) {
            rows.push([
                'data-quality-exception',
                exception.label,
                exception.severity,
                exception.href ? `${exception.detail} (${exception.href})` : exception.detail,
            ]);
        }
        for (const [sectionName, href] of Object.entries(sections.drillDowns)) {
            rows.push(['drill-down', sectionName, href, 'Open in PFO OS']);
        }
    }
    const quote = (value: string): string => {
        const safe = /^[ \t]*[=+\-@']/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    return `${rows.map((row) => row.map(quote).join(',')).join('\r\n')}\r\n`;
}

const DRILL_DOWN_PATTERN = /^#[a-z0-9][a-z0-9-]*$/;

function validateSections(
    sections: MonthlyReportSections,
    analysis: FamilyWealthAnalysis,
): void {
    if (sections.performanceDetail !== null) {
        validatePerformanceDetail(sections.performanceDetail);
    }
    if (sections.capitalGains !== null) {
        validateCapitalGains(sections.capitalGains);
    }
    if (sections.householdCashFlow !== null) {
        validateHouseholdCashFlow(sections.householdCashFlow);
    }
    if (sections.liabilitiesDetail !== null) {
        validateLiabilitiesDetail(sections.liabilitiesDetail, analysis);
    }
    if (sections.riskDetail !== null) {
        validateRiskDetail(sections.riskDetail);
    }
    validateDataQualityExceptions(sections.dataQualityExceptions);
    const drillDowns: unknown = sections.drillDowns;
    if (drillDowns === null || typeof drillDowns !== 'object' || Array.isArray(drillDowns)) {
        throw new RangeError('drillDowns must be an object of section anchors.');
    }
    for (const [section, href] of Object.entries(drillDowns as Record<string, unknown>)) {
        if (typeof href !== 'string' || !DRILL_DOWN_PATTERN.test(href)) {
            throw new RangeError(
                `drillDowns.${section} must be an in-app anchor like '#family-wealth'.`,
            );
        }
    }
}

function assertSafeInteger(name: string, value: number): void {
    if (!Number.isSafeInteger(value)) {
        throw new RangeError(`${name} must be integer minor units.`);
    }
}

function assertNonEmptyString(name: string, value: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${name} is required.`);
    }
}

function validateStringList(name: string, value: readonly string[]): void {
    const list: unknown = value;
    if (!Array.isArray(list)) {
        throw new RangeError(`${name} must be a list.`);
    }
    for (const entry of list as readonly string[]) {
        assertNonEmptyString(name, entry);
    }
}

function validateReturnFigure(name: string, figure: MonthlyReportReturnFigure): void {
    const candidate: unknown = figure;
    if (candidate === null || typeof candidate !== 'object') {
        throw new RangeError(`${name} must be a return figure.`);
    }
    if (figure.value === null) {
        assertNonEmptyString(`${name}.unavailableReason`, figure.unavailableReason ?? '');
    } else if (typeof figure.value !== 'number' || !Number.isFinite(figure.value)) {
        throw new RangeError(`${name}.value must be a finite fraction or null.`);
    }
}

function validatePerformanceDetail(detail: MonthlyReportPerformanceDetail): void {
    validateReturnFigure('performanceDetail.xirr', detail.xirr);
    validateReturnFigure('performanceDetail.timeWeightedReturn', detail.timeWeightedReturn);
    validateReturnFigure('performanceDetail.absoluteReturn', detail.absoluteReturn);
    assertNonEmptyString('performanceDetail.valuationQuality', detail.valuationQuality);
    assertNonEmptyString('performanceDetail.cashFlowBasis', detail.cashFlowBasis);
    assertSafeInteger('performanceDetail.investedMinorUnits', detail.investedMinorUnits);
    assertSafeInteger('performanceDetail.withdrawnMinorUnits', detail.withdrawnMinorUnits);
    assertSafeInteger('performanceDetail.netInvestedMinorUnits', detail.netInvestedMinorUnits);
    if (detail.investedMinorUnits < 0 || detail.withdrawnMinorUnits < 0) {
        throw new RangeError('Invested and withdrawn amounts must be non-negative.');
    }
    if (
        detail.netInvestedMinorUnits !==
        detail.investedMinorUnits - detail.withdrawnMinorUnits
    ) {
        throw new RangeError('netInvestedMinorUnits must equal invested minus withdrawn.');
    }
    if (detail.currentValueMinorUnits !== null) {
        assertSafeInteger('performanceDetail.currentValueMinorUnits', detail.currentValueMinorUnits);
    }
    if (
        !Number.isSafeInteger(detail.unvaluedOpenPositionCount) ||
        detail.unvaluedOpenPositionCount < 0
    ) {
        throw new RangeError('unvaluedOpenPositionCount must be a non-negative integer.');
    }
    if (detail.unvaluedOpenPositionCount > 0 && detail.currentValueMinorUnits !== null) {
        throw new RangeError(
            'currentValueMinorUnits must be unavailable while open positions are unvalued.',
        );
    }
    validateStringList('performanceDetail.warnings', detail.warnings);
}

function validateCapitalGains(gains: MonthlyReportCapitalGains): void {
    const gainRows: unknown = gains.rows;
    if (!Array.isArray(gainRows)) {
        throw new RangeError('capitalGains.rows must be a list.');
    }
    const seen = new Set<string>();
    for (const row of gainRows as readonly MonthlyReportCapitalGainsRow[]) {
        assertNonEmptyString('capitalGains row currency', row.currency);
        if (seen.has(row.currency)) {
            throw new RangeError(`Duplicate capital-gains currency ${row.currency}.`);
        }
        seen.add(row.currency);
        assertSafeInteger('realizedShortTermMinorUnits', row.realizedShortTermMinorUnits);
        assertSafeInteger('realizedLongTermMinorUnits', row.realizedLongTermMinorUnits);
        assertSafeInteger('realizedTotalMinorUnits', row.realizedTotalMinorUnits);
        assertSafeInteger('unrealizedShortTermMinorUnits', row.unrealizedShortTermMinorUnits);
        assertSafeInteger('unrealizedLongTermMinorUnits', row.unrealizedLongTermMinorUnits);
        if (
            row.realizedTotalMinorUnits !==
            row.realizedShortTermMinorUnits + row.realizedLongTermMinorUnits
        ) {
            throw new RangeError(
                'realizedTotalMinorUnits must equal short-term plus long-term gains.',
            );
        }
    }
    assertNonEmptyString('capitalGains.ruleStatusNote', gains.ruleStatusNote);
    validateStringList('capitalGains.warnings', gains.warnings);
}

function validateHouseholdCashFlow(flow: MonthlyReportHouseholdCashFlow): void {
    assertSafeInteger('householdCashFlow.incomeMinorUnits', flow.incomeMinorUnits);
    assertSafeInteger('householdCashFlow.expensesMinorUnits', flow.expensesMinorUnits);
    assertSafeInteger('householdCashFlow.netMinorUnits', flow.netMinorUnits);
    if (flow.incomeMinorUnits < 0 || flow.expensesMinorUnits < 0) {
        throw new RangeError('Household income and expenses must be non-negative.');
    }
    if (flow.netMinorUnits !== flow.incomeMinorUnits - flow.expensesMinorUnits) {
        throw new RangeError('householdCashFlow.netMinorUnits must equal income minus expenses.');
    }
    if (flow.incomeMinorUnits === 0) {
        if (flow.savingsRateFraction !== null) {
            throw new RangeError('savingsRateFraction must be unavailable when income is zero.');
        }
    } else if (
        typeof flow.savingsRateFraction !== 'number' ||
        !Number.isFinite(flow.savingsRateFraction) ||
        Math.abs(flow.savingsRateFraction - flow.netMinorUnits / flow.incomeMinorUnits) > 1e-9
    ) {
        throw new RangeError('savingsRateFraction must equal net divided by income.');
    }
    if (!Number.isSafeInteger(flow.transactionCount) || flow.transactionCount < 0) {
        throw new RangeError('householdCashFlow.transactionCount must be a non-negative integer.');
    }
    const flowCategories: unknown = flow.categories;
    if (!Array.isArray(flowCategories)) {
        throw new RangeError('householdCashFlow.categories must be a list.');
    }
    let income = 0;
    let expenses = 0;
    let count = 0;
    const seen = new Set<string>();
    for (const category of flowCategories as readonly MonthlyReportCashFlowCategory[]) {
        assertNonEmptyString('cash-flow category', category.category);
        if (seen.has(category.category)) {
            throw new RangeError(`Duplicate cash-flow category ${category.category}.`);
        }
        seen.add(category.category);
        assertSafeInteger('category incomeMinorUnits', category.incomeMinorUnits);
        assertSafeInteger('category expensesMinorUnits', category.expensesMinorUnits);
        assertSafeInteger('category netMinorUnits', category.netMinorUnits);
        if (category.netMinorUnits !== category.incomeMinorUnits - category.expensesMinorUnits) {
            throw new RangeError('Category net must equal category income minus expenses.');
        }
        income += category.incomeMinorUnits;
        expenses += category.expensesMinorUnits;
        count += category.transactionCount;
    }
    if (
        income !== flow.incomeMinorUnits ||
        expenses !== flow.expensesMinorUnits ||
        count !== flow.transactionCount
    ) {
        throw new RangeError(
            'Cash-flow categories must sum to the household totals; partial lists are refused.',
        );
    }
    assertNonEmptyString('householdCashFlow.scopeNote', flow.scopeNote);
}

function validateLiabilitiesDetail(
    detail: MonthlyReportLiabilitiesDetail,
    analysis: FamilyWealthAnalysis,
): void {
    const liabilityRows: unknown = detail.rows;
    if (!Array.isArray(liabilityRows)) {
        throw new RangeError('liabilitiesDetail.rows must be a list.');
    }
    let verified = 0;
    let estimated = 0;
    for (const row of liabilityRows as readonly MonthlyReportLiabilityRow[]) {
        assertNonEmptyString('liability label', row.label);
        if (row.description !== undefined) {
            assertNonEmptyString('liability description', row.description);
        }
        if (row.memberName !== undefined) {
            assertNonEmptyString('liability memberName', row.memberName);
        }
        if (row.accountId !== undefined && row.accountId !== null) {
            assertNonEmptyString('liability accountId', row.accountId);
        }
        if (row.institutionId !== undefined && row.institutionId !== null) {
            assertNonEmptyString('liability institutionId', row.institutionId);
        }
        assertSafeInteger('liability amountMinorUnits', row.amountMinorUnits);
        if (row.amountMinorUnits < 0) {
            throw new RangeError('Liability amounts must be non-negative.');
        }
        const basis: unknown = row.basis;
        if (basis === 'verified') {
            verified += row.amountMinorUnits;
        } else if (basis === 'estimated') {
            estimated += row.amountMinorUnits;
        } else {
            throw new RangeError("Liability basis must be 'verified' or 'estimated'.");
        }
    }
    if (
        verified !== analysis.family.liabilitiesVerifiedMinorUnits ||
        estimated !== analysis.family.liabilitiesEstimatedMinorUnits
    ) {
        throw new RangeError(
            'Liability drill-down rows must reconcile to the verified/estimated liability totals.',
        );
    }
}

function validateRiskDetail(detail: MonthlyReportRiskDetail): void {
    validateStringList('riskDetail.warnings', detail.warnings);
    for (const [name, share] of [
        ['staleShare', detail.staleShare],
        ['estimatedShare', detail.estimatedShare],
    ] as const) {
        if (typeof share !== 'number' || !Number.isFinite(share) || share < 0 || share > 1) {
            throw new RangeError(`riskDetail.${name} must be a fraction in [0, 1].`);
        }
    }
    for (const [name, value] of [
        ['maximumDrawdown', detail.maximumDrawdown],
        ['annualizedVolatility', detail.annualizedVolatility],
    ] as const) {
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
            throw new RangeError(`riskDetail.${name} must be a non-negative fraction or null.`);
        }
    }
    if (detail.maximumDrawdown === null || detail.annualizedVolatility === null) {
        assertNonEmptyString(
            'riskDetail.historyUnavailableReason',
            detail.historyUnavailableReason ?? '',
        );
    }
}

function validateDataQualityExceptions(
    exceptions: readonly MonthlyReportDataQualityException[],
): void {
    const list: unknown = exceptions;
    if (!Array.isArray(list)) {
        throw new RangeError('dataQualityExceptions must be a list.');
    }
    for (const exception of list as readonly MonthlyReportDataQualityException[]) {
        if (!['high', 'medium', 'low'].includes(exception.severity)) {
            throw new RangeError('Data-quality severity must be high, medium or low.');
        }
        assertNonEmptyString('data-quality label', exception.label);
        assertNonEmptyString('data-quality detail', exception.detail);
        if (exception.href !== undefined && !DRILL_DOWN_PATTERN.test(exception.href)) {
            throw new RangeError('Data-quality href must be an in-app anchor.');
        }
    }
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

function validateFireProgress(
    value: MonthlyReportFireProgress,
    reportValuationDate: Date,
): void {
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
    if (value.valuationDate !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value.valuationDate)
            || Number.isNaN(Date.parse(`${value.valuationDate}T00:00:00.000Z`))
            || new Date(`${value.valuationDate}T00:00:00.000Z`).toISOString().slice(0, 10)
                !== value.valuationDate) {
            throw new RangeError('fireProgress.valuationDate must be a valid YYYY-MM-DD date.');
        }
        const ageDays = Math.floor(
            (reportValuationDate.getTime()
                - Date.parse(`${value.valuationDate}T00:00:00.000Z`))
                / (24 * 60 * 60 * 1000),
        );
        if (ageDays < 0) {
            throw new RangeError(
                'fireProgress.valuationDate is after the report valuation date; a future-dated FIRE run cannot support this report.',
            );
        }
        if (ageDays > FIRE_PROGRESS_MAX_AGE_DAYS) {
            throw new RangeError(
                `fireProgress is stale: valued ${value.valuationDate}, ${String(ageDays)} days before the report valuation date (limit ${String(FIRE_PROGRESS_MAX_AGE_DAYS)} days); disclose it unavailable instead of rendering it as current.`,
            );
        }
    }
    if (value.recordedAt !== undefined) {
        assertValidDateString('fireProgress.recordedAt', value.recordedAt);
    }
    if (value.liabilitiesMinorUnits !== undefined) {
        assertSafeInteger('fireProgress.liabilitiesMinorUnits', value.liabilitiesMinorUnits);
        if (value.liabilitiesMinorUnits < 0) {
            throw new RangeError('fireProgress.liabilitiesMinorUnits must be non-negative.');
        }
    }
    if (value.openingBalanceMinorUnits !== undefined) {
        assertSafeInteger('fireProgress.openingBalanceMinorUnits', value.openingBalanceMinorUnits);
        if (value.liabilitiesMinorUnits !== undefined
            && value.openingBalanceMinorUnits
                !== value.currentCorpusMinorUnits - value.liabilitiesMinorUnits) {
            throw new RangeError(
                'fireProgress.openingBalanceMinorUnits must equal current corpus minus liabilities deducted.',
            );
        }
    }
    if (value.financialIndependenceDate !== undefined
        && value.financialIndependenceDate !== null
        && !/^\d{4}-\d{2}-\d{2}$/.test(value.financialIndependenceDate)) {
        throw new RangeError('fireProgress.financialIndependenceDate must be YYYY-MM-DD or null.');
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
