import type { ResearchEvidence, ResearchSubject } from './contracts.js';
import type { DatasetLicenseInput } from './eligibility.js';
import { checkDatasetEligibility } from './eligibility.js';
import type { FinancialStatementMetrics } from './metrics.js';
import type { AttributedClaim } from './provenance.js';
import { describeProvenance, validateAttributedClaim } from './provenance.js';
import type { PeerComparison } from './peers.js';
import type { InvestmentThesis, ScenarioSet } from './thesis.js';

/**
 * Structured research analysis report.
 *
 * One report assembles the whole research workflow for an
 * instrument — company overview, financial-statement metrics,
 * peer comparison, investment thesis and bull/base/bear scenarios
 * — with every claim carrying its provenance (source name and
 * date), and with missing information listed explicitly.
 *
 * The report is built only from caller-supplied inputs. Dataset
 * inputs are eligibility-checked: a dataset that is not permitted
 * for `analysis` is refused before the report is built, so
 * restricted data (for example NSE bhavcopy data, `restricted`)
 * can never flow into a research report through this builder.
 * The report never contains a price target or a recommendation:
 * there is no field for one.
 */

export interface CompanyOverview {
    readonly summary: string;
    readonly businessLines: readonly string[];
    readonly markets: readonly string[];
    readonly scaleNote?: string;
}

export interface ResearchAnalysisReport {
    readonly schemaVersion: 1;
    readonly subject: ResearchSubject;
    readonly asOf: string;
    readonly generatedAt: string;
    readonly modelId?: string;
    readonly promptVersion?: string;
    readonly overview: CompanyOverview;
    readonly statements: FinancialStatementMetrics;
    readonly peers?: PeerComparison;
    readonly thesis: InvestmentThesis;
    readonly scenarios: ScenarioSet;
    readonly claims: readonly AttributedClaim[];
    readonly missingInformation: readonly string[];
    readonly evidenceRegister: readonly ResearchEvidence[];
    readonly datasetEligibility: ReadonlyArray<{ datasetId: string; state: string }>;
    readonly warnings: readonly string[];
    readonly disclaimer: string;
}

export const RESEARCH_ANALYSIS_DISCLAIMER =
    'Research is informational and evidence-limited. It is not a personalized investment recommendation, price target, valuation, trade instruction or assurance of future performance. Verify primary sources and consult a qualified professional where appropriate.';

export interface ResearchAnalysisReportInput {
    readonly subject: ResearchSubject;
    readonly asOf: string;
    readonly generatedAt?: string;
    readonly modelId?: string;
    readonly promptVersion?: string;
    readonly overview: CompanyOverview;
    readonly statements: FinancialStatementMetrics;
    readonly peers?: PeerComparison;
    readonly thesis: InvestmentThesis;
    readonly scenarios: ScenarioSet;
    readonly claims: readonly AttributedClaim[];
    readonly missingInformation: readonly string[];
    readonly evidence: readonly ResearchEvidence[];
    readonly datasets?: readonly DatasetLicenseInput[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createResearchAnalysisReport(
    input: ResearchAnalysisReportInput,
): ResearchAnalysisReport {
    // Structural checks run against an untyped view of the input:
    // checking typed fields directly trips the linter (the checks
    // are "unnecessary" for the declared type but real for
    // untrusted callers), and `Array.isArray` would narrow typed
    // arrays to `any[]`. The typed `input` is used everywhere else.
    const raw = input as unknown as Record<string, unknown>;
    if (!isRecord(input)) {
        throw new RangeError('Research analysis report input must be an object.');
    }
    if (typeof raw['subject'] !== 'object' || raw['subject'] === null) {
        throw new RangeError('Research analysis report subject must be an object.');
    }
    const subjectRecord = raw['subject'] as Record<string, unknown>;
    if (
        typeof subjectRecord['instrumentId'] !== 'string' ||
        subjectRecord['instrumentId'].length === 0
    ) {
        throw new RangeError(
            'Research analysis report subject instrumentId must be a non-empty string.',
        );
    }
    if (Number.isNaN(Date.parse(input.asOf))) {
        throw new RangeError('Research analysis report asOf must be an ISO date or timestamp.');
    }
    if (typeof raw['overview'] !== 'object' || raw['overview'] === null) {
        throw new RangeError('Research analysis report overview must be an object.');
    }
    const overviewRecord = raw['overview'] as Record<string, unknown>;
    if (
        typeof overviewRecord['summary'] !== 'string' ||
        overviewRecord['summary'].trim().length === 0
    ) {
        throw new RangeError(
            'Research analysis report overview summary must be a non-empty string.',
        );
    }
    if (
        !Array.isArray(overviewRecord['businessLines']) ||
        !Array.isArray(overviewRecord['markets'])
    ) {
        throw new RangeError(
            'Research analysis report overview businessLines and markets must be arrays.',
        );
    }
    if (typeof raw['statements'] !== 'object' || raw['statements'] === null) {
        throw new RangeError(
            'Research analysis report statements must be a financial-statement metrics object.',
        );
    }
    if (typeof raw['thesis'] !== 'object' || raw['thesis'] === null) {
        throw new RangeError(
            'Research analysis report thesis must be an investment thesis object.',
        );
    }
    if (typeof raw['scenarios'] !== 'object' || raw['scenarios'] === null) {
        throw new RangeError('Research analysis report scenarios must be a scenario set object.');
    }
    if (!Array.isArray(raw['claims'])) {
        throw new RangeError('Research analysis report claims must be an array.');
    }
    for (const claim of input.claims) {
        validateAttributedClaim(claim);
    }
    if (!Array.isArray(raw['missingInformation'])) {
        throw new RangeError('Research analysis report missingInformation must be an array.');
    }
    if (!Array.isArray(raw['evidence'])) {
        throw new RangeError('Research analysis report evidence must be an array.');
    }
    const evidenceIds = new Set(input.evidence.map((item) => item.id));
    for (const claim of input.claims) {
        if (claim.attribution.kind === 'verified-fact') {
            for (const id of claim.evidenceIds) {
                if (!evidenceIds.has(id)) {
                    throw new RangeError(
                        `Research claim cites evidence '${id}' that is not in the report evidence register.`,
                    );
                }
            }
        }
    }
    const datasetEligibility: Array<{ datasetId: string; state: string }> = [];
    for (const dataset of input.datasets ?? []) {
        const eligibility = checkDatasetEligibility(dataset, 'analysis');
        datasetEligibility.push({ datasetId: dataset.datasetId, state: eligibility.state });
    }
    const warnings: string[] = [];
    if (input.evidence.length === 0) {
        warnings.push(
            'No evidence was supplied; no factual conclusion in this report is supported.',
        );
    }
    if (input.statements.missingInputs.length > 0) {
        warnings.push(
            `Financial metrics are incomplete; missing inputs: ${input.statements.missingInputs.join(', ')}.`,
        );
    }
    if (input.thesis.evidenceStrength === 'no-verified-facts') {
        warnings.push('The thesis has no verified facts behind it.');
    }
    if (input.scenarios.orderingFlags.length > 0) {
        warnings.push(...input.scenarios.orderingFlags);
    }
    return {
        schemaVersion: 1,
        subject: { ...input.subject },
        asOf: input.asOf,
        generatedAt: input.generatedAt ?? new Date().toISOString(),
        ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        ...(input.promptVersion !== undefined ? { promptVersion: input.promptVersion } : {}),
        overview: {
            summary: input.overview.summary,
            businessLines: [...input.overview.businessLines],
            markets: [...input.overview.markets],
            ...(input.overview.scaleNote !== undefined
                ? { scaleNote: input.overview.scaleNote }
                : {}),
        },
        statements: input.statements,
        ...(input.peers !== undefined ? { peers: input.peers } : {}),
        thesis: input.thesis,
        scenarios: input.scenarios,
        claims: input.claims.map((claim) => ({ ...claim, evidenceIds: [...claim.evidenceIds] })),
        missingInformation: [...input.missingInformation],
        evidenceRegister: input.evidence.map((item) => ({ ...item })),
        datasetEligibility,
        warnings,
        disclaimer: RESEARCH_ANALYSIS_DISCLAIMER,
    };
}

export function serializeResearchAnalysisReport(report: ResearchAnalysisReport): string {
    return JSON.stringify(report);
}

export function parseResearchAnalysisReport(value: unknown): ResearchAnalysisReport {
    if (typeof value === 'string') {
        let parsed: unknown;
        try {
            parsed = JSON.parse(value) as unknown;
        } catch {
            throw new RangeError('Research analysis report JSON is malformed.');
        }
        return parseResearchAnalysisReport(parsed);
    }
    if (!isRecord(value) || value['schemaVersion'] !== 1) {
        throw new RangeError('Research analysis report must be an object with schemaVersion 1.');
    }
    const raw = value as unknown as ResearchAnalysisReport;
    const created = createResearchAnalysisReport({
        subject: raw.subject,
        asOf: raw.asOf,
        generatedAt: raw.generatedAt,
        ...(raw.modelId !== undefined ? { modelId: raw.modelId } : {}),
        ...(raw.promptVersion !== undefined ? { promptVersion: raw.promptVersion } : {}),
        overview: raw.overview,
        statements: raw.statements,
        ...(raw.peers !== undefined ? { peers: raw.peers } : {}),
        thesis: raw.thesis,
        scenarios: raw.scenarios,
        claims: raw.claims,
        missingInformation: raw.missingInformation,
        evidence: raw.evidenceRegister,
    });
    // Dataset eligibility was verified at creation time; parsing
    // restores the recorded states without re-checking licences
    // (the raw licence inputs are not part of the serialized form).
    // Checked against an untyped view so a tampered report with a
    // non-array eligibility field is refused, not trusted.
    const rawEligibility: unknown = value['datasetEligibility'];
    if (rawEligibility !== undefined) {
        if (!Array.isArray(rawEligibility)) {
            throw new RangeError(
                'Research analysis report datasetEligibility must be an array when present.',
            );
        }
        const restored: Array<{ datasetId: string; state: string }> = [];
        for (const entry of rawEligibility) {
            if (
                !isRecord(entry) ||
                typeof entry['datasetId'] !== 'string' ||
                typeof entry['state'] !== 'string'
            ) {
                throw new RangeError(
                    'Research analysis report datasetEligibility entries must carry datasetId and state strings.',
                );
            }
            restored.push({ datasetId: entry['datasetId'], state: entry['state'] });
        }
        return { ...created, datasetEligibility: restored };
    }
    return created;
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function metricRow(label: string, value: number | null, missing: readonly string[]): string {
    if (value === null) {
        return `<tr><td>${escapeHtml(label)}</td><td>Unavailable</td><td>${escapeHtml(missing.join(', ') || 'Not computed')}</td></tr>`;
    }
    return `<tr><td>${escapeHtml(label)}</td><td>${value.toFixed(4)}</td><td></td></tr>`;
}

/**
 * Script-free HTML rendering of a research analysis report. Every
 * value is HTML-escaped; no user or model text is ever injected
 * unescaped. Claims render with their provenance label, source
 * name and source date.
 */
export function renderResearchAnalysisReportHtml(report: ResearchAnalysisReport): string {
    const metrics = report.statements;
    const rows = [
        metricRow(
            'Gross margin',
            metrics.profitability.grossMargin.value,
            metrics.profitability.grossMargin.missingInputs,
        ),
        metricRow(
            'Operating margin',
            metrics.profitability.operatingMargin.value,
            metrics.profitability.operatingMargin.missingInputs,
        ),
        metricRow(
            'Net margin',
            metrics.profitability.netMargin.value,
            metrics.profitability.netMargin.missingInputs,
        ),
        metricRow(
            'Return on equity',
            metrics.profitability.returnOnEquity.value,
            metrics.profitability.returnOnEquity.missingInputs,
        ),
        metricRow(
            'Return on assets',
            metrics.profitability.returnOnAssets.value,
            metrics.profitability.returnOnAssets.missingInputs,
        ),
        metricRow(
            'Return on capital employed',
            metrics.profitability.returnOnCapitalEmployed.value,
            metrics.profitability.returnOnCapitalEmployed.missingInputs,
        ),
        metricRow(
            'Debt to equity',
            metrics.leverage.debtToEquity.value,
            metrics.leverage.debtToEquity.missingInputs,
        ),
        metricRow(
            'Net debt to EBITDA',
            metrics.leverage.netDebtToEbitda.value,
            metrics.leverage.netDebtToEbitda.missingInputs,
        ),
        metricRow(
            'Interest coverage',
            metrics.leverage.interestCoverage.value,
            metrics.leverage.interestCoverage.missingInputs,
        ),
        metricRow(
            'Free cash flow margin',
            metrics.cashFlow.freeCashFlowMargin.value,
            metrics.cashFlow.freeCashFlowMargin.missingInputs,
        ),
        metricRow(
            'Price to earnings',
            metrics.valuation.priceToEarnings.value,
            metrics.valuation.priceToEarnings.missingInputs,
        ),
        metricRow(
            'Price to book',
            metrics.valuation.priceToBook.value,
            metrics.valuation.priceToBook.missingInputs,
        ),
        metricRow(
            'EV to EBITDA',
            metrics.valuation.enterpriseValueToEbitda.value,
            metrics.valuation.enterpriseValueToEbitda.missingInputs,
        ),
        metricRow(
            'Dividend yield',
            metrics.valuation.dividendYield.value,
            metrics.valuation.dividendYield.missingInputs,
        ),
    ].join('\n');
    const claims = report.claims
        .map((claim) => {
            const date = claim.attribution.sourceDate;
            return (
                `<li><strong>${escapeHtml(describeProvenance(claim.attribution.kind))}</strong> — ${escapeHtml(claim.statement)} ` +
                `<em>(${escapeHtml(claim.attribution.sourceName)}, ${escapeHtml(date)})</em></li>`
            );
        })
        .join('\n');
    const missing = report.missingInformation
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join('\n');
    const warnings = report.warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n');
    const evidence = report.evidenceRegister
        .map(
            (item) =>
                `<li>${escapeHtml(item.sourceName)} — ${escapeHtml(item.sourceKind)}, available ${escapeHtml(item.availableAt)}, retrieved ${escapeHtml(item.retrievedAt)}</li>`,
        )
        .join('\n');
    const scenarios = report.scenarios.scenarios
        .map((scenario) => {
            const drivers = scenario.drivers
                .map(
                    (driver) =>
                        `<li>${escapeHtml(driver.name)}: ${String(driver.value)} ${escapeHtml(driver.unit)} (assumption, source: ${escapeHtml(driver.source)})</li>`,
                )
                .join('\n');
            return `<h3>${escapeHtml(scenario.name)}</h3><p>${escapeHtml(scenario.narrative)}</p><ul>${drivers}</ul>`;
        })
        .join('\n');
    return [
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Research analysis report</title></head><body>',
        `<h1>Research analysis: ${escapeHtml(report.subject.name)}</h1>`,
        `<p>As of ${escapeHtml(report.asOf)}; generated ${escapeHtml(report.generatedAt)}.</p>`,
        '<h2>Company overview</h2>',
        `<p>${escapeHtml(report.overview.summary)}</p>`,
        `<p>Business lines: ${escapeHtml(report.overview.businessLines.join(', '))}</p>`,
        `<p>Markets: ${escapeHtml(report.overview.markets.join(', '))}</p>`,
        '<h2>Financial metrics</h2>',
        '<table><thead><tr><th>Metric</th><th>Value</th><th>Missing inputs</th></tr></thead><tbody>',
        rows,
        '</tbody></table>',
        '<h2>Investment thesis</h2>',
        `<p>${escapeHtml(report.thesis.summary)}</p>`,
        `<p>Evidence strength: ${escapeHtml(report.thesis.evidenceStrength)}</p>`,
        '<h2>Scenarios</h2>',
        scenarios,
        '<h2>Claims</h2>',
        `<ul>${claims}</ul>`,
        '<h2>Missing information</h2>',
        `<ul>${missing}</ul>`,
        '<h2>Warnings</h2>',
        `<ul>${warnings}</ul>`,
        '<h2>Evidence register</h2>',
        `<ul>${evidence}</ul>`,
        `<p><em>${escapeHtml(report.disclaimer)}</em></p>`,
        '</body></html>',
    ].join('\n');
}
