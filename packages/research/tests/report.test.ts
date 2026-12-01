import { describe, expect, it } from 'vitest';

import type { ResearchEvidence } from '../src/contracts.js';
import { analyzeFinancialStatements } from '../src/metrics.js';
import type { AttributedClaim } from '../src/provenance.js';
import {
    createResearchAnalysisReport,
    parseResearchAnalysisReport,
    renderResearchAnalysisReportHtml,
    serializeResearchAnalysisReport,
} from '../src/report.js';
import type { ResearchAnalysisReportInput } from '../src/report.js';
import { buildInvestmentThesis, buildScenarios } from '../src/thesis.js';

const EVIDENCE: ResearchEvidence = {
    id: 'ev-1',
    sourceName: 'Synthetic Co annual report FY26',
    sourceUrl: 'https://example.test/filing',
    sourceKind: 'filing',
    publishedAt: '2026-05-30T00:00:00Z',
    availableAt: '2026-05-30T00:00:00Z',
    retrievedAt: '2026-06-01T00:00:00Z',
    knownAtOrBefore: '2026-05-30T00:00:00Z',
    contentDigest: 'a'.repeat(64),
    excerpt: 'Revenue 10,00,000 paise; net profit 1,00,000 paise.',
    pointInTimeGuaranteed: true,
};

const FACT: AttributedClaim = {
    statement: 'Revenue was 10,00,000 paise in FY26.',
    attribution: {
        kind: 'verified-fact',
        sourceName: 'Synthetic Co annual report FY26',
        sourceUrl: 'https://example.test/filing',
        sourceDate: '2026-05-30',
    },
    evidenceIds: ['ev-1'],
};

function buildReportInput(): ResearchAnalysisReportInput {
    const statements = analyzeFinancialStatements({
        revenuePaise: 1_000_000,
        grossProfitPaise: 400_000,
        operatingProfitPaise: 200_000,
        netProfitPaise: 100_000,
        equityPaise: 500_000,
        totalAssetsPaise: 2_000_000,
        marketPricePaise: 20_000,
        earningsPerSharePaise: 1_000,
    });
    const thesis = buildInvestmentThesis({
        subjectName: 'Synthetic Co',
        asOf: '2026-12-01',
        strengths: [FACT],
        risks: [],
        openQuestions: [],
        missingInformation: [],
        assumptions: ['Revenue grows at 10% a year (operator assumption).'],
    });
    const scenarios = buildScenarios('Synthetic Co', '2026-12-01', [
        {
            name: 'bull',
            narrative: 'Growth accelerates.',
            drivers: [
                {
                    name: 'revenueGrowth',
                    value: 0.15,
                    unit: 'fraction-per-year',
                    source: 'Operator assumption, 2026-12-01',
                },
            ],
        },
        {
            name: 'base',
            narrative: 'Growth continues.',
            drivers: [
                {
                    name: 'revenueGrowth',
                    value: 0.1,
                    unit: 'fraction-per-year',
                    source: 'Operator assumption, 2026-12-01',
                },
            ],
        },
        {
            name: 'bear',
            narrative: 'Growth stalls.',
            drivers: [
                {
                    name: 'revenueGrowth',
                    value: 0.05,
                    unit: 'fraction-per-year',
                    source: 'Operator assumption, 2026-12-01',
                },
            ],
        },
    ]);
    return {
        subject: {
            instrumentId: 'synthetic-co',
            name: 'Synthetic Co',
            symbol: 'SYNCO',
            exchange: 'NSE',
        },
        asOf: '2026-12-01',
        generatedAt: '2026-12-01T10:00:00Z',
        overview: {
            summary: 'Synthetic Co makes widgets in India.',
            businessLines: ['Widgets'],
            markets: ['India'],
        },
        statements,
        thesis,
        scenarios,
        claims: [FACT],
        missingInformation: ['Debt maturity schedule is not in the evidence.'],
        evidence: [EVIDENCE],
    };
}

describe('research analysis report', () => {
    it('builds a report with metrics, thesis, scenarios and an evidence register', () => {
        const report = createResearchAnalysisReport({
            ...buildReportInput(),
            datasets: [
                {
                    datasetId: 'vendor-z',
                    licenseStatus: 'reviewed',
                    permittedUses: ['display', 'analysis'],
                },
            ],
        });
        expect(report.schemaVersion).toBe(1);
        expect(report.statements.profitability.netMargin.value).toBeCloseTo(0.1, 10);
        expect(report.statements.valuation.priceToEarnings.value).toBeCloseTo(20, 10);
        expect(report.datasetEligibility).toEqual([
            { datasetId: 'vendor-z', state: 'licensed_for_analysis' },
        ]);
        expect(report.warnings.some((warning) => warning.includes('missing inputs'))).toBe(true);
        expect(report.disclaimer).toContain('not a personalized investment recommendation');
    });

    it('refuses restricted datasets before building', () => {
        expect(() =>
            createResearchAnalysisReport({
                ...buildReportInput(),
                datasets: [{ datasetId: 'nse-bhavcopy', licenseStatus: 'restricted' }],
            }),
        ).toThrow('restricted');
    });

    it('refuses claims that cite evidence outside the register', () => {
        const input = buildReportInput();
        expect(() =>
            createResearchAnalysisReport({
                ...input,
                claims: [{ ...FACT, evidenceIds: ['ev-unknown'] }],
            }),
        ).toThrow('not in the report evidence register');
    });

    it('round-trips through JSON and renders script-free HTML', () => {
        const report = createResearchAnalysisReport(buildReportInput());
        const parsed = parseResearchAnalysisReport(serializeResearchAnalysisReport(report));
        expect(parsed.subject.name).toBe('Synthetic Co');
        expect(parsed.claims).toHaveLength(1);
        expect(parsed.evidenceRegister).toHaveLength(1);
        const html = renderResearchAnalysisReportHtml({
            ...report,
            overview: {
                ...report.overview,
                summary: 'Summary with <script>alert(1)</script> inside.',
            },
        });
        expect(html).not.toContain('<script>alert');
        expect(html).toContain('&lt;script&gt;');
        expect(html).toContain('Verified fact');
        expect(html).toContain('2026-05-30');
        expect(() => parseResearchAnalysisReport('not json')).toThrow('malformed');
        expect(() => parseResearchAnalysisReport({ schemaVersion: 2 })).toThrow('schemaVersion 1');
    });
});
