import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { analyzeFamilyWealth, type FamilyWealthAnalysis } from '@pfo/analytics';
import {
    Currency,
    FamilyAccount,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
} from '@pfo/models';

import {
    createMonthlyFamilyOfficeReport,
    renderMonthlyFamilyOfficeReportCsv,
    renderMonthlyFamilyOfficeReportHtml,
    validateMonthlyFamilyOfficeReport,
    type MonthlyFamilyOfficeReportInput,
} from '../src/MonthlyFamilyOfficeReport.js';

const AS_OF = new Date('2026-11-30T00:00:00.000Z');
const GENERATED_AT = new Date('2026-12-01T12:00:00.000Z');

// Deterministic fixture (synthetic): verified net worth
// 2_500_000 + 1_800_000 + 150_000 − 1_000_000 = 3_450_000 paise;
// including the manual-estimate home: 53_450_000 paise.
function analysis(): FamilyWealthAnalysis {
    return analyzeFamilyWealth({
        currency: Currency.INR,
        asOf: AS_OF,
        members: [
            new FamilyMember(Identifier.create('member-asha'), 'Asha'),
            new FamilyMember(Identifier.create('member-ravi'), 'Ravi'),
        ],
        accounts: [
            new FamilyAccount(Identifier.create('acct-asha'), 'Asha brokerage', {
                memberId: 'member-asha',
                institutionId: 'inst-1',
                type: InvestmentAccountType.Brokerage,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
            new FamilyAccount(Identifier.create('acct-ravi'), 'Ravi mutual funds', {
                memberId: 'member-ravi',
                institutionId: 'inst-1',
                type: InvestmentAccountType.MutualFund,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: true,
            }),
        ],
        holdings: [
            {
                accountId: 'acct-asha',
                instrumentId: 'RELIANCE',
                instrumentName: 'Reliance Industries',
                assetClass: 'equity',
                sector: 'energy',
                quantity: 10,
                costBasisMinorUnits: 2_000_000,
                valueMinorUnits: 2_500_000,
                unrealizedPnlMinorUnits: 500_000,
                realizedPnlMinorUnits: 100_000,
                dividendIncomeMinorUnits: 50_000,
                interestIncomeMinorUnits: 0,
                feesMinorUnits: 1_000,
                taxesMinorUnits: 2_000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
            {
                accountId: 'acct-ravi',
                instrumentId: 'MF-INDEX',
                instrumentName: 'Index Fund',
                assetClass: 'mutual-fund',
                quantity: 100.5,
                costBasisMinorUnits: 1_500_000,
                valueMinorUnits: 1_800_000,
                unrealizedPnlMinorUnits: 300_000,
                realizedPnlMinorUnits: 50_000,
                dividendIncomeMinorUnits: 0,
                interestIncomeMinorUnits: 10_000,
                feesMinorUnits: 2_000,
                taxesMinorUnits: 1_000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
        ],
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('manual-home'), {
                memberId: 'member-asha',
                assetClass: 'real-estate',
                description: 'Family home',
                valueMinorUnits: 50_000_000,
                ownershipBasis: 'actual',
                valuationBasis: 'manual-estimate',
                valuationSource: 'Owner estimate, November 2026',
                asOf: AS_OF,
                recordedAt: AS_OF,
            }),
        ],
        cash: [
            { accountId: 'acct-asha', cashMinorUnits: 100_000 },
            { accountId: 'acct-ravi', cashMinorUnits: 50_000 },
        ],
        liabilities: [
            {
                memberId: 'member-asha',
                description: 'Home loan',
                amountMinorUnits: 1_000_000,
                basis: 'verified' as const,
            },
        ],
        priorSnapshot: {
            asOf: new Date('2026-10-31T00:00:00.000Z'),
            verifiedNetWorthMinorUnits: 3_000_000,
        },
    });
}

function input(
    overrides: Partial<MonthlyFamilyOfficeReportInput> = {},
): MonthlyFamilyOfficeReportInput {
    return {
        period: '2026-11',
        valuationDate: AS_OF,
        generatedAt: GENERATED_AT,
        analysis: analysis(),
        cashMovements: {
            contributionsMinorUnits: 500_000,
            withdrawalsMinorUnits: 100_000,
            netMinorUnits: 400_000,
            scopeNote: 'Investment accounts, November 2026',
        },
        fireProgress: {
            currentCorpusMinorUnits: 4_000_000,
            targetCorpusMinorUnits: 10_000_000,
            progressFraction: 0.4,
            assumptionsNote: 'Assumed 10% nominal return, 6% inflation; owner-selected scenario.',
        },
        ownerDecisions: [
            {
                id: 'D-1',
                title: '=Approve rebalance',
                detail: 'Review <script>alert(1)</script> concentration',
            },
        ],
        ...overrides,
    };
}

describe('createMonthlyFamilyOfficeReport', () => {
    it('composes all sections with valuation date and disclosed estimates', () => {
        const report = createMonthlyFamilyOfficeReport(input());
        expect(report.schemaVersion).toBe(1);
        expect(report.valuationDate).toBe('2026-11-30T00:00:00.000Z');
        expect(report.executiveSummary.join(' ')).toContain('INR 34,500.00');
        expect(report.executiveSummary.join(' ')).toContain('including estimates');
        expect(report.executiveSummary.join(' ')).toContain('INR 4,500.00'); // movement 3_450_000−3_000_000
        expect(report.missingData.join(' ')).not.toContain('Contributions and withdrawals');
    });

    it('discloses missing sections instead of filling them in', () => {
        const report = createMonthlyFamilyOfficeReport(
            input({ cashMovements: null, fireProgress: null, ownerDecisions: [] }),
        );
        expect(report.missingData.join(' ')).toContain('Contributions and withdrawals');
        expect(report.missingData.join(' ')).toContain('FIRE progress');
        const html = renderMonthlyFamilyOfficeReportHtml(report);
        expect(html).toContain('Not included in this report');
        expect(html).toContain('No owner decisions were recorded');
    });

    it('raises concentration alerts against configurable policy', () => {
        // Largest instrument 2_500_000 / 4_300_000 ≈ 58% > 25% default.
        const report = createMonthlyFamilyOfficeReport(input());
        expect(report.riskAlerts.some((a) => a.kind === 'instrument-concentration')).toBe(true);
        const relaxed = createMonthlyFamilyOfficeReport(
            input({ riskPolicy: { maxInstrumentShare: 0.9, maxSectorShare: 1 } }),
        );
        expect(relaxed.riskAlerts).toHaveLength(0);
    });

    it('fails closed on inconsistent supplied sections and mismatched valuation date', () => {
        expect(() =>
            createMonthlyFamilyOfficeReport(
                input({
                    cashMovements: {
                        contributionsMinorUnits: 500_000,
                        withdrawalsMinorUnits: 100_000,
                        netMinorUnits: 1,
                        scopeNote: 'x',
                    },
                }),
            ),
        ).toThrow(/contributions minus withdrawals/);
        expect(() =>
            createMonthlyFamilyOfficeReport(
                input({
                    fireProgress: {
                        currentCorpusMinorUnits: 4_000_000,
                        targetCorpusMinorUnits: 10_000_000,
                        progressFraction: 0.5,
                        assumptionsNote: 'x',
                    },
                }),
            ),
        ).toThrow(/progressFraction/);
        expect(() =>
            createMonthlyFamilyOfficeReport(input({ valuationDate: GENERATED_AT })),
        ).toThrow(/valuationDate must match/);
        expect(() => createMonthlyFamilyOfficeReport(input({ period: '2026-13' }))).toThrow(
            /YYYY-MM/,
        );
    });

    it('validator rejects tampered alerts', () => {
        const report = createMonthlyFamilyOfficeReport(input());
        expect(() => {
            validateMonthlyFamilyOfficeReport({ ...report, riskAlerts: [] });
        }).toThrow(/Risk alerts do not match/);
    });

    it('validator recomputes summary and missing data: tampering and disclosure deletion refused', () => {
        const report = createMonthlyFamilyOfficeReport(
            input({ cashMovements: null, fireProgress: null }),
        );
        expect(report.missingData.length).toBeGreaterThan(0);
        // Fabricated executive summary must not validate or render.
        const tamperedSummary = {
            ...report,
            executiveSummary: ['Verified net worth at the valuation date: INR 99,99,999.00.'],
        };
        expect(() => {
            validateMonthlyFamilyOfficeReport(tamperedSummary);
        }).toThrow(/executiveSummary does not match/);
        expect(() => renderMonthlyFamilyOfficeReportHtml(tamperedSummary)).toThrow(
            /executiveSummary does not match/,
        );
        // Deleting disclosures (all, or just one) is refused.
        expect(() => {
            validateMonthlyFamilyOfficeReport({ ...report, missingData: [] });
        }).toThrow(/missingData does not match/);
        expect(() => {
            validateMonthlyFamilyOfficeReport({
                ...report,
                missingData: report.missingData.slice(1),
            });
        }).toThrow(/missingData does not match/);
        expect(() =>
            renderMonthlyFamilyOfficeReportCsv({ ...report, missingData: [] }),
        ).toThrow(/missingData does not match/);
        // The untampered report still validates and renders.
        expect(() => {
            validateMonthlyFamilyOfficeReport(report);
        }).not.toThrow();
        expect(renderMonthlyFamilyOfficeReportHtml(report)).toContain(
            'Contributions and withdrawals for the period were not supplied.',
        );
    });
});

describe('renderers', () => {
    it('HTML is script-free, escaped, print-ready and carries every required section', () => {
        const html = renderMonthlyFamilyOfficeReportHtml(createMonthlyFamilyOfficeReport(input()));
        for (const heading of [
            'Executive summary',
            'Net worth and movement',
            'Performance and gains',
            'Asset allocation',
            'Contributions and withdrawals',
            'Liabilities',
            'FIRE progress',
            'Risk and concentration alerts',
            'Data-quality exceptions and missing data',
            'Decisions requiring owner attention',
        ]) {
            expect(html).toContain(heading);
        }
        expect(html).toContain('@media print');
        expect(html).toContain('2026-11-30T00:00:00.000Z');
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&lt;script&gt;');
        expect(html).toContain('not a guaranteed outcome');
    });

    it('CSV is spreadsheet-safe with integer paise and missing-data rows', () => {
        const csv = renderMonthlyFamilyOfficeReportCsv(
            createMonthlyFamilyOfficeReport(input({ cashMovements: null })),
        );
        expect(csv).toContain('"net-worth","verifiedNetWorth","3450000"');
        expect(csv).toContain('"gains","realizedPnl","150000"');
        expect(csv).toContain('"missing-data"');
        // Formula-like decision title is prefixed inside its quoted cell.
        expect(csv).toContain(`"'=Approve rebalance:`);
        expect(csv.endsWith('\r\n')).toBe(true);
    });
});
