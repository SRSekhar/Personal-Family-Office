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

    it('refuses stale or future-dated persisted FIRE progress', () => {
        const base = {
            currentCorpusMinorUnits: 4_000_000,
            targetCorpusMinorUnits: 10_000_000,
            progressFraction: 0.4,
            assumptionsNote: 'Saved run, owner assumptions.',
        };
        // Valuation 2026-11-30; 2026-10-16 is exactly 45 days before.
        expect(createMonthlyFamilyOfficeReport(input({
            fireProgress: { ...base, valuationDate: '2026-10-16' },
        })).fireProgress?.valuationDate).toBe('2026-10-16');
        expect(() => createMonthlyFamilyOfficeReport(input({
            fireProgress: { ...base, valuationDate: '2026-10-15' },
        }))).toThrow(/stale/);
        expect(() => createMonthlyFamilyOfficeReport(input({
            fireProgress: { ...base, valuationDate: '2026-12-01' },
        }))).toThrow(/future-dated/);
        expect(() => createMonthlyFamilyOfficeReport(input({
            fireProgress: {
                ...base, valuationDate: '2026-11-28',
                liabilitiesMinorUnits: 1_000_000, openingBalanceMinorUnits: 1,
            },
        }))).toThrow(/openingBalanceMinorUnits/);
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
        expect(html).toContain('not a forecast or guaranteed outcome');
        expect(html).toContain('threshold pending owner ruling');
    });

    it('CSV is spreadsheet-safe with integer paise and missing-data rows', () => {
        const csv = renderMonthlyFamilyOfficeReportCsv(
            createMonthlyFamilyOfficeReport(input({ cashMovements: null })),
        );
        // Numeric cells are unquoted so amounts (including
        // negatives) import as numbers, never apostrophe text.
        expect(csv).toContain('"net-worth","verifiedNetWorth",3450000,');
        expect(csv).toContain('"gains","realizedPnl",150000,');
        expect(csv).toContain('"missing-data"');
        // Formula-like decision title is prefixed inside its quoted
        // title cell; title and detail are separate columns.
        expect(csv).toContain(`"'=Approve rebalance"`);
        expect(csv).toContain('"Review <script>alert(1)</script> concentration"');
        expect(csv.endsWith('\r\n')).toBe(true);
    });
});

describe('connected sections (performance, gains, cash flow, liabilities, risk, data quality)', () => {
    function fullInput(): MonthlyFamilyOfficeReportInput {
        return input({
            performanceDetail: {
                xirr: { value: 0.1234, unavailableReason: null },
                timeWeightedReturn: { value: null, unavailableReason: 'No historical snapshots supplied.' },
                absoluteReturn: { value: 0.25, unavailableReason: null },
                valuationQuality: 'actual',
                cashFlowBasis: 'funded-accounts',
                investedMinorUnits: 4_000_000,
                withdrawnMinorUnits: 500_000,
                netInvestedMinorUnits: 3_500_000,
                currentValueMinorUnits: 4_300_000,
                unvaluedOpenPositionCount: 0,
                warnings: ['One dividend may be double-counted; review.'],
            },
            capitalGains: {
                rows: [{
                    currency: 'INR',
                    realizedShortTermMinorUnits: 100_000,
                    realizedLongTermMinorUnits: 50_000,
                    realizedTotalMinorUnits: 150_000,
                    unrealizedShortTermMinorUnits: 500_000,
                    unrealizedLongTermMinorUnits: 300_000,
                }],
                ruleStatusNote: 'Tax rule thresholds are assumptions requiring owner confirmation.',
                warnings: [],
            },
            householdCashFlow: {
                incomeMinorUnits: 1_000_000,
                expensesMinorUnits: 600_000,
                netMinorUnits: 400_000,
                savingsRateFraction: 0.4,
                transactionCount: 3,
                categories: [
                    { category: 'Salary', incomeMinorUnits: 1_000_000, expensesMinorUnits: 0, netMinorUnits: 1_000_000, transactionCount: 1 },
                    { category: 'Groceries', incomeMinorUnits: 0, expensesMinorUnits: 600_000, netMinorUnits: -600_000, transactionCount: 2 },
                ],
                scopeNote: 'Recorded household entries dated in 2026-11.',
            },
            fireProgress: {
                currentCorpusMinorUnits: 4_000_000,
                targetCorpusMinorUnits: 10_000_000,
                progressFraction: 0.4,
                assumptionsNote: 'Saved run with owner-supplied return 10%, inflation 6%.',
                valuationDate: '2026-11-28',
                recordedAt: '2026-11-28T04:00:00.000Z',
                liabilitiesMinorUnits: 1_000_000,
                openingBalanceMinorUnits: 3_000_000,
                financialIndependenceDate: '2041-06-01',
            },
            liabilitiesDetail: {
                rows: [{
                    label: 'Home loan — Asha',
                    description: 'Home loan',
                    memberId: 'member-asha',
                    memberName: 'Asha',
                    accountId: 'acct-asha',
                    institutionId: null,
                    amountMinorUnits: 1_000_000,
                    basis: 'verified',
                }],
            },
            riskDetail: {
                warnings: ['Largest sector is above the guardrail.'],
                staleShare: 0.1,
                estimatedShare: 0,
                maximumDrawdown: null,
                annualizedVolatility: null,
                historyUnavailableReason: 'Historical return series was not supplied.',
            },
            dataQualityExceptions: [{
                severity: 'high',
                label: 'Unapplied merger',
                detail: 'Event "CA-1" stays unapplied.',
                href: '#investment-corporate-actions',
            }],
        });
    }

    it('renders every connected section with drill-downs in HTML and CSV', () => {
        const report = createMonthlyFamilyOfficeReport(fullInput());
        expect(report.missingData.join(' ')).not.toContain('was not supplied');
        expect(report.executiveSummary.join(' ')).toContain('time-weighted return unavailable');
        expect(report.executiveSummary.join(' ')).toContain('Household cash flow in 2026-11');
        const html = renderMonthlyFamilyOfficeReportHtml(report);
        for (const text of [
            'Capital gains', 'Household cash flow', 'Net worth by member', 'Accounts',
            'Top instruments', 'XIRR (money-weighted)', '12.34%', 'unavailable (No historical snapshots supplied.)',
            'assumptions requiring owner confirmation', 'Savings rate', '40.00%',
            'Home loan', 'Liabilities by loan', 'FIRE run valuation date', '2026-11-28',
            'Opening simulated balance', 'Stale-valued share', 'Unapplied merger',
            'href="#consolidated-performance"', 'href="#tax-lots"', 'href="#cash-flow"',
            'href="#investment-corporate-actions"', '@media print',
        ]) {
            expect(html).toContain(text);
        }
        const csv = renderMonthlyFamilyOfficeReportCsv(report);
        for (const text of [
            '"performance-detail","xirr",0.1234,',
            '"performance-detail","timeWeightedReturn","","Unavailable — No historical snapshots supplied."',
            '"capital-gains-realized-total","INR",150000,',
            '"household-cash-flow","net",400000,',
            // Negative category net is a number, not apostrophe text.
            '"household-cash-flow-category-net","Groceries",-600000,',
            '"household-cash-flow-category-income","Groceries",0,',
            '"household-cash-flow-category-expenses","Groceries",600000,',
            '"household-cash-flow-category-count","Groceries",2,',
            // Liability identity in its own columns, not packed in note.
            '"liability","Home loan — Asha",1000000,"","member-asha","Asha","acct-asha"',
            '"Home loan","verified"',
            '"fire","valuationDate","2026-11-28"',
            '"risk-detail","maximumDrawdown","","Unavailable — Historical return series was not supplied."',
            '"data-quality-exception","Unapplied merger"',
            '"#investment-corporate-actions","high"',
            '"drill-down","performance"',
            '"#consolidated-performance"',
            '"net-worth-by-member","Asha"',
            '"member-asha","Asha"',
            '"account-fees","Asha brokerage",1000,',
            '"account-taxes","Ravi mutual funds",1000,',
            '"gains","fees",3000,',
            '"gains","taxes",3000,',
            '"net-worth","manualAssetsEstimatedValue",50000000,',
            '"net-worth","holdingsEstimatedValue",0,',
            '"allocation-verified-weight","equity",',
            '"allocation-including-estimates","real-estate",50000000,',
            '"concentration-instrument-share","Reliance Industries"',
            '"RELIANCE"',
            '"risk-alert-threshold","instrument-concentration",0.25,',
        ]) {
            expect(csv).toContain(text);
        }
        expect(csv).not.toContain(`"'-600000"`);
        // CSV parity with HTML figures and complete drill-downs.
        for (const text of [
            '"executive-summary","Verified net worth',
            '"net-worth","holdingsVerifiedValue"',
            '"net-worth","cash"',
            '"gains","dividends"',
            '"gains","interest"',
            '"gains","netGainVerified"',
            '"net-worth-movement","priorVerifiedNetWorth"',
            '"concentration-instrument"',
            '"risk-policy","maxInstrumentShare",0.25,',
            '"net-worth-including-estimates-by-member","Asha"',
            '"account-cash"',
            '"account-realized-pnl"',
            '"drill-down","decisions"',
            '"#obligations-register"',
            '"drill-down","allocation"',
            '"drill-down","movements"',
        ]) {
            expect(csv).toContain(text);
        }
        expect(report.executiveSummary.join(' ')).toContain('Liabilities: verified');
        expect(report.executiveSummary.join(' ')).toContain('Capital gains (INR');
        expect(html).toContain('href="#obligations-register"');
    });

    it('fails closed on inconsistent section identities', () => {
        const bad = fullInput();
        expect(() => createMonthlyFamilyOfficeReport({
            ...bad,
            liabilitiesDetail: { rows: [{ label: 'x', amountMinorUnits: 1, basis: 'verified' }] },
        })).toThrow(/reconcile/);
        expect(() => createMonthlyFamilyOfficeReport({
            ...bad,
            householdCashFlow: { ...bad.householdCashFlow, categories: [] } as MonthlyFamilyOfficeReportInput['householdCashFlow'],
        })).toThrow(/categories must sum/);
        expect(() => createMonthlyFamilyOfficeReport({
            ...bad,
            capitalGains: {
                rows: [{
                    currency: 'INR', realizedShortTermMinorUnits: 100_000,
                    realizedLongTermMinorUnits: 50_000, realizedTotalMinorUnits: 1,
                    unrealizedShortTermMinorUnits: 0, unrealizedLongTermMinorUnits: 0,
                }],
                ruleStatusNote: 'x', warnings: [],
            },
        })).toThrow(/short-term plus long-term/);
        expect(() => createMonthlyFamilyOfficeReport({
            ...bad,
            performanceDetail: { ...bad.performanceDetail, netInvestedMinorUnits: 1 } as MonthlyFamilyOfficeReportInput['performanceDetail'],
        })).toThrow(/invested minus withdrawn/);
        expect(() => createMonthlyFamilyOfficeReport({
            ...bad,
            drillDowns: { performance: 'https://example.invalid/' },
        })).toThrow(/in-app anchor/);
    });

    it('discloses absent connected sections as missing, never zero-filled', () => {
        const report = createMonthlyFamilyOfficeReport(input());
        for (const text of [
            'Portfolio performance detail (XIRR/TWR) was not supplied.',
            'Capital-gains detail was not supplied.',
            'Household cash flow for the period was not supplied.',
            'Liability drill-down rows were not supplied.',
            'Risk detail was not supplied.',
        ]) {
            expect(report.missingData).toContain(text);
        }
        const html = renderMonthlyFamilyOfficeReportHtml(report);
        expect(html).toContain('Not included in this report: capital-gains detail was not supplied.');
        expect(html).toContain('No data-quality exceptions were recorded');
    });

    it('headlines tie to components in HTML and CSV, identity preserved', () => {
        const report = createMonthlyFamilyOfficeReport(fullInput());
        const html = renderMonthlyFamilyOfficeReportHtml(report);
        for (const text of [
            'Manual assets (verified)',
            'Estimated holdings value (labelled)',
            'Asset allocation including estimates (labelled)',
            'real-estate',
            'Manual assets (estimated, labelled)',
            'Verified liabilities (deducted)',
            'Fees (deducted)',
            'Taxes (deducted)',
            'Net gain (including estimates)',
            'member-asha',
            'acct-asha',
            'inst-1',
            'RELIANCE',
            'Net worth by member (verified components',
            'Net worth by member (estimates bridge',
            'Accounts (gains: realised + unrealised + dividends + interest − fees − taxes)',
            'INR -10.00', // Asha account fees 1_000 paise, deducted
            'INR -30.00', // family fees/taxes 3_000 paise each, deducted
        ]) {
            expect(html).toContain(text);
        }
        // Parse the CSV and prove the arithmetic ties from the
        // exported rows alone (fixture: verified NW 3_450_000 =
        // 4_300_000 holdings + 0 manual + 150_000 cash - 1_000_000
        // liabilities; including estimates adds 50_000_000 manual).
        const rows = parseCsv(renderMonthlyFamilyOfficeReportCsv(report));
        const header = rows[0];
        const value = (section: string, item: string): number => {
            const row = rows.find((r) => r[0] === section && r[1] === item);
            expect(row, `${section}/${item}`).toBeDefined();
            return Number(row?.[2]);
        };
        expect(header).toContain('memberId');
        expect(header).toContain('accountId');
        expect(header).toContain('description');
        expect(
            value('net-worth', 'holdingsVerifiedValue') +
                value('net-worth', 'manualAssetsVerifiedValue') +
                value('net-worth', 'cash') -
                value('liabilities', 'verified'),
        ).toBe(value('net-worth', 'verifiedNetWorth'));
        expect(
            value('net-worth', 'verifiedNetWorth') +
                value('net-worth', 'holdingsEstimatedValue') +
                value('net-worth', 'manualAssetsEstimatedValue') -
                value('liabilities', 'estimated'),
        ).toBe(value('net-worth', 'netWorthIncludingEstimates'));
        expect(
            value('gains', 'realizedPnl') +
                value('gains', 'unrealizedPnlVerified') +
                value('gains', 'dividends') +
                value('gains', 'interest') -
                value('gains', 'fees') -
                value('gains', 'taxes'),
        ).toBe(value('gains', 'netGainVerified'));
        expect(value('gains', 'netGainVerified')).toBe(1_004_000);
        // Member components tie per member, keyed by member ID.
        const memberValue = (section: string, memberId: string): number => {
            const row = rows.find(
                (r) => r[0] === section && r[header.indexOf('memberId')] === memberId,
            );
            expect(row, `${section}/${memberId}`).toBeDefined();
            return Number(row?.[2]);
        };
        expect(
            memberValue('holdings-verified-by-member', 'member-asha') +
                memberValue('manual-assets-verified-by-member', 'member-asha') +
                memberValue('cash-by-member', 'member-asha') -
                memberValue('liabilities-verified-by-member', 'member-asha'),
        ).toBe(memberValue('net-worth-by-member', 'member-asha'));
        expect(memberValue('manual-assets-estimated-by-member', 'member-asha')).toBe(50_000_000);
        // Account fees/taxes tie to the family totals, keyed by ID.
        const accountSum = (section: string): number =>
            rows.filter((r) => r[0] === section).reduce((sum, r) => sum + Number(r[2]), 0);
        expect(accountSum('account-fees')).toBe(value('gains', 'fees'));
        expect(accountSum('account-taxes')).toBe(value('gains', 'taxes'));
        const liability = rows.find((r) => r[0] === 'liability');
        expect(liability?.[header.indexOf('description')]).toBe('Home loan');
        expect(liability?.[header.indexOf('memberId')]).toBe('member-asha');
        expect(liability?.[header.indexOf('accountId')]).toBe('acct-asha');
        expect(liability?.[header.indexOf('basis')]).toBe('verified');
        const decision = rows.find((r) => r[0] === 'owner-decision');
        expect(decision?.[1]).toBe('D-1');
        expect(decision?.[header.indexOf('title')]).toBe(`'=Approve rebalance`);
        expect(decision?.[header.indexOf('detail')]).toBe(
            'Review <script>alert(1)</script> concentration',
        );
        // Weights are their own numeric rows and sum to 1.
        const weights = rows
            .filter((r) => r[0] === 'allocation-verified-weight' && r[1] !== 'total')
            .reduce((sum, r) => sum + Number(r[2]), 0);
        expect(weights).toBeCloseTo(1, 9);
    });

    it('owner-decision read failure discloses unavailable, never a false none', () => {
        const report = createMonthlyFamilyOfficeReport(
            input({
                ownerDecisions: [],
                ownerDecisionsUnavailableReason: 'Obligations register could not be read: corrupt',
            }),
        );
        expect(report.missingData.join(' ')).toContain('Owner decisions could not be read');
        expect(report.executiveSummary.join(' ')).toContain(
            'absence of listed decisions is not asserted',
        );
        const html = renderMonthlyFamilyOfficeReportHtml(report);
        expect(html).toContain('Owner decisions could not be read for this report');
        expect(html).not.toContain('No owner decisions were recorded');
        const csv = renderMonthlyFamilyOfficeReportCsv(report);
        expect(csv).toContain('"owner-decisions","unavailable"');
        expect(csv).toContain('Obligations register could not be read: corrupt');
        // A failed read cannot also assert a list, and a blank
        // reason is refused; tampering the reason breaks validation.
        expect(() =>
            createMonthlyFamilyOfficeReport(
                input({
                    ownerDecisionsUnavailableReason: 'corrupt',
                }),
            ),
        ).toThrow(/must be empty/);
        expect(() =>
            createMonthlyFamilyOfficeReport(
                input({
                    ownerDecisions: [],
                    ownerDecisionsUnavailableReason: '  ',
                }),
            ),
        ).toThrow(/ownerDecisionsUnavailableReason is required/);
        expect(() => {
            validateMonthlyFamilyOfficeReport({
                ...report,
                ownerDecisionsUnavailableReason: null,
            });
        }).toThrow(/missingData does not match|executiveSummary does not match/);
    });

    it('legacy reports without the additive sections still validate and render', () => {
        const report = createMonthlyFamilyOfficeReport(input());
        const legacy = { ...report } as Record<string, unknown>;
        for (const key of [
            'performanceDetail', 'capitalGains', 'householdCashFlow', 'liabilitiesDetail',
            'riskDetail', 'dataQualityExceptions', 'drillDowns',
        ]) {
            Reflect.deleteProperty(legacy, key);
        }
        // Legacy missing-data/summary predate the additive sections.
        legacy.missingData = (report.missingData as string[]).filter(
            (item) => !item.includes('not supplied.') || item.startsWith('Contributions') || item.startsWith('FIRE'),
        );
        expect(() => {
            validateMonthlyFamilyOfficeReport(legacy);
        }).not.toThrow();
        expect(renderMonthlyFamilyOfficeReportHtml(
            legacy as unknown as ReturnType<typeof createMonthlyFamilyOfficeReport>,
        )).toContain('Monthly Family Office Report');
    });
});

/** Minimal RFC-4180 parser for tie-out assertions (quoted cells, CRLF). */
function parseCsv(csv: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < csv.length; i += 1) {
        const char = csv[i];
        if (quoted) {
            if (char === '"' && csv[i + 1] === '"') {
                cell += '"';
                i += 1;
            } else if (char === '"') {
                quoted = false;
            } else {
                cell += char ?? '';
            }
        } else if (char === '"') {
            quoted = true;
        } else if (char === ',') {
            row.push(cell);
            cell = '';
        } else if (char === '\r' && csv[i + 1] === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
            i += 1;
        } else {
            cell += char ?? '';
        }
    }
    return rows;
}
