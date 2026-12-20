import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
} from '@pfo/models';
import type { PortfolioAnalysis } from '@pfo/analytics';

import {
    compareStatementToLedger,
    renderStatementLedgerComparisonHtml,
    validateStatementLedgerComparison,
} from '../src/StatementLedgerComparison.js';
import {
    createLedgerIncomeReconciliationReport,
    renderLedgerIncomeReconciliationReportHtml,
    validateLedgerIncomeReconciliationReport,
} from '../src/LedgerIncomeReconciliationReport.js';
import { createPortfolioReport, renderPortfolioReportHtml } from '../src/PortfolioReport.js';
import {
    createDecisionSupportReport,
    renderDecisionSupportReportHtml,
    type DecisionSupportReportData,
} from '../src/DecisionSupportReport.js';
import { createMonthlyFamilyOfficeReport } from '../src/MonthlyFamilyOfficeReport.js';
import { analyzeFamilyWealth } from '@pfo/analytics';

const windowStart = new Date('2026-01-01T00:00:00.000Z');
const windowEnd = new Date('2026-02-28T23:59:59.999Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');

function dividend(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        externalReference: 'DIV-1',
        ...overrides,
    });
}

describe('statement comparison completeness', () => {
    it('does not match two statement rows to one ledger transaction', () => {
        const data = compareStatementToLedger({
            statementTransactions: [dividend('stmt-1'), dividend('stmt-2')],
            ledgerTransactions: [dividend('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
        });
        expect(data.status).toBe('differences-found');
        expect(data.matchedCount).toBe(1);
        expect(data.missingCount).toBe(1);
    });

    it('does not match one statement row to two identical ledger transactions silently', () => {
        const data = compareStatementToLedger({
            statementTransactions: [dividend('stmt-1')],
            ledgerTransactions: [dividend('tx-1'), dividend('tx-2')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
        });
        expect(data.matchedCount).toBe(1);
        expect(data.extraCount).toBe(1);
        expect(data.status).toBe('differences-found');
    });

    it('does not auto-match a shared reference across currencies', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(250, Currency.USD) }),
            ],
            ledgerTransactions: [dividend('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
        });
        expect(data.matchedCount).toBe(0);
        expect(data.status).toBe('differences-found');
        expect(data.rows.map((row) => row.reason).join(' ')).toMatch(/USD|INR|currenc/i);
    });

    it('refuses a tampered matched row whose amounts differ', () => {
        const data = compareStatementToLedger({
            statementTransactions: [dividend('stmt-1')],
            ledgerTransactions: [dividend('tx-1')],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
        });
        const tampered = {
            ...data,
            rows: data.rows.map((row) => ({ ...row, ledgerPaise: 1 })),
        };
        expect(() => {
            validateStatementLedgerComparison(tampered);
        }).toThrow();
        expect(() => renderStatementLedgerComparisonHtml(tampered)).toThrow();
    });

    it('renders currency, methodology and print styles, never a rupee sign for USD', () => {
        const data = compareStatementToLedger({
            statementTransactions: [
                dividend('stmt-1', { cashAmount: new Money(250, Currency.USD) }),
            ],
            ledgerTransactions: [dividend('tx-1', { cashAmount: new Money(250, Currency.USD) })],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
        });
        const html = renderStatementLedgerComparisonHtml(data);
        expect(html).toContain('USD');
        expect(html).not.toContain('₹');
        expect(html).toContain('@media print');
        expect(html).toMatch(/methodology|limitations/i);
    });
});

describe('ledger income reconciliation completeness', () => {
    function account(id: string, currency: Currency): InvestmentAccount {
        return new InvestmentAccount(
            Identifier.create(id),
            `Account ${id}`,
            InvestmentAccountType.Brokerage,
            currency,
            'Synthetic Bank',
        );
    }
    function instrument(id: string, currency: Currency): InvestmentInstrument {
        return new InvestmentInstrument(
            Identifier.create(id),
            `Instrument ${id}`,
            InvestmentType.Equity,
            currency,
            { symbol: id.toUpperCase() },
        );
    }
    function incomeTx(
        id: string,
        accountId: string,
        instrumentId: string,
        amount: number,
        currency: Currency,
    ): InvestmentTransaction {
        return new InvestmentTransaction({
            id: Identifier.create(id),
            accountId,
            instrumentId,
            type: InvestmentTransactionType.Dividend,
            cashAmount: new Money(amount, currency),
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        });
    }

    it('keeps totals per currency instead of summing across currencies as rupees', () => {
        const report = createLedgerIncomeReconciliationReport({
            transactions: [
                incomeTx('tx-inr', 'account-inr', 'instrument-inr', 250, Currency.INR),
                incomeTx('tx-usd', 'account-usd', 'instrument-usd', 100, Currency.USD),
            ],
            accounts: [account('account-inr', Currency.INR), account('account-usd', Currency.USD)],
            instruments: [
                instrument('instrument-inr', Currency.INR),
                instrument('instrument-usd', Currency.USD),
            ],
            windowStart,
            windowEnd,
            generatedAt,
            sourceName: 'Synthetic',
            expectedIncome: [
                {
                    accountId: 'account-inr',
                    instrumentId: 'instrument-inr',
                    type: 'Dividend',
                    currency: Currency.INR,
                    expectedPaise: 25_000,
                },
                {
                    accountId: 'account-usd',
                    instrumentId: 'instrument-usd',
                    type: 'Dividend',
                    currency: Currency.USD,
                    expectedPaise: 10_000,
                },
            ],
        });
        expect(report.totalsByCurrency).toEqual([
            { currency: Currency.INR, ledgerPaise: 25_000, expectedPaise: 25_000 },
            { currency: Currency.USD, ledgerPaise: 10_000, expectedPaise: 10_000 },
        ]);
        const html = renderLedgerIncomeReconciliationReportHtml(report);
        expect(html).toContain('USD 100.00');
        expect(html).toContain('@media print');
        expect(html).toMatch(/methodology|limitations/i);
        // A tampered per-currency total must be refused.
        const tampered = {
            ...report,
            totalsByCurrency: report.totalsByCurrency.map((total) => ({
                ...total,
                ledgerPaise: total.ledgerPaise + 1,
            })),
        };
        expect(() => {
            validateLedgerIncomeReconciliationReport(tampered);
        }).toThrow();
    });
});

function makeAnalysis(overrides: Partial<PortfolioAnalysis> = {}): PortfolioAnalysis {
    const totalAssets = new Money(100_000, Currency.INR);
    const totalLiabilities = new Money(25_000, Currency.INR);
    return {
        portfolioId: 'portfolio-1',
        portfolioName: 'Household',
        currency: Currency.INR,
        positionCount: 3,
        netWorth: {
            currency: Currency.INR,
            totalAssets,
            totalLiabilities,
            netWorth: totalAssets.subtract(totalLiabilities),
        },
        assetAllocation: {
            currency: Currency.INR,
            totalValue: totalAssets,
            allocations: [
                { category: 'Cash', value: new Money(25_000, Currency.INR), weight: 0.25 },
                { category: 'Equity', value: new Money(75_000, Currency.INR), weight: 0.75 },
            ],
        },
        financialRatios: {
            liabilitiesToAssets: 0.25,
            netWorthToAssets: 0.75,
            assetsToLiabilities: 4,
        },
        diversification: {
            categoryCount: 2,
            concentrationIndex: 0.625,
            effectiveCategoryCount: 1.6,
            largestCategoryShare: 0.75,
        },
        ...overrides,
    };
}

describe('portfolio report validator reconciliation', () => {
    const report = (): ReturnType<typeof createPortfolioReport> =>
        createPortfolioReport({
            analysis: makeAnalysis(),
            asOfDate: new Date('2026-10-01T00:00:00.000Z'),
            generatedAt: new Date('2026-10-10T06:00:00.000Z'),
        });

    it('refuses ratios that do not reconcile to the totals', () => {
        const tampered = {
            ...report(),
            financialRatios: {
                liabilitiesToAssets: 0.01,
                netWorthToAssets: 0.99,
                assetsToLiabilities: 99,
            },
        };
        expect(() => renderPortfolioReportHtml(tampered)).toThrow(/ratio/i);
    });

    it('refuses diversification that does not reconcile to allocations', () => {
        const tampered = {
            ...report(),
            diversification: {
                categoryCount: 7,
                concentrationIndex: 0.1,
                effectiveCategoryCount: 10,
                largestCategoryShare: 0.2,
            },
        };
        expect(() => renderPortfolioReportHtml(tampered)).toThrow(/diversification|concentration/i);
    });

    it('refuses allocation weights that do not match values and duplicate categories', () => {
        const base = report();
        const wrongWeights = {
            ...base,
            allocations: base.allocations.map((allocation, index) => ({
                ...allocation,
                weight: index === 0 ? 0.75 : 0.25,
            })),
        };
        expect(() => renderPortfolioReportHtml(wrongWeights)).toThrow(/weight/i);
        const duplicated = {
            ...base,
            allocations: base.allocations.map((allocation) => ({
                ...allocation,
                category: 'Cash',
            })),
        };
        expect(() => renderPortfolioReportHtml(duplicated)).toThrow(/duplicate|unique/i);
    });
});

describe('decision-support validator reconciliation', () => {
    function makeReport(): DecisionSupportReportData {
        const analysis = makeAnalysis();
        return createDecisionSupportReport({
            portfolio: analysis,
            performance: {
                currency: Currency.INR,
                cashFlowCount: 2,
                startDate: '2026-01-01T00:00:00.000Z',
                endDate: '2026-10-01T00:00:00.000Z',
                grossContributions: new Money(80_000, Currency.INR),
                grossProceeds: new Money(100_000, Currency.INR),
                netGain: new Money(20_000, Currency.INR),
                netReturnOnContributionsPercentage: 25,
                annualizedMoneyWeightedReturn: 0.1,
                absoluteReturn: 0.2,
                absoluteReturnUnavailableReason: null,
                annualizedReturn: 0.15,
                annualizedReturnUnavailableReason: null,
                valuationElapsedYears: 0.75,
                risk: {
                    observationCount: 9,
                    cumulativeReturn: 0.2,
                    annualizedVolatility: 0.12,
                    maximumDrawdown: 0.05,
                    worstPeriodReturn: -0.02,
                    annualizedSharpeRatio: 0.8,
                    annualizedSortinoRatio: 1.1,
                    negativePeriodCount: 2,
                },
                benchmark: null,
                benchmarkUnavailableReason: 'No benchmark supplied.',
                assumptionsAndLimitations: ['Synthetic.'],
            },
            asOfDate: new Date('2026-10-01T00:00:00.000Z'),
            generatedAt: new Date('2026-10-10T06:00:00.000Z'),
            goals: [
                {
                    goalId: 'goal-1',
                    goalName: 'Emergency fund',
                    currency: Currency.INR,
                    targetAmount: new Money(100_000, Currency.INR),
                    currentAmount: new Money(25_000, Currency.INR),
                    remainingAmount: new Money(75_000, Currency.INR),
                    progressPercentage: 25,
                    daysUntilTarget: 365,
                    targetReached: false,
                    overdue: false,
                },
            ],
            cashFlow: {
                currency: Currency.INR,
                transactionCount: 12,
                totalIncome: new Money(120_000, Currency.INR),
                totalExpenses: new Money(90_000, Currency.INR),
                netCashFlow: new Money(30_000, Currency.INR),
                savingsRate: 25,
            } as never,
            fireScenarios: [
                {
                    id: 'base',
                    name: 'Base',
                    assumedAnnualReturn: 0.1,
                    assumedAnnualInflationRate: 0.05,
                    withdrawalRate: 0.04,
                    yearsToRetirement: 20,
                    projectedPortfolioAtRetirement: 500_000,
                    projectedAnnualRetirementSpending: 20_000,
                    targetCorpusAtRetirement: 400_000,
                    surplusOrShortfall: 100_000,
                    isOnTrack: true,
                },
            ],
        });
    }

    it('refuses non-finite or unreconciled section figures instead of rendering them', () => {
        const base = makeReport();
        expect(() =>
            renderDecisionSupportReportHtml({
                ...base,
                risk: { ...base.risk, annualizedVolatility: Number.NaN },
            }),
        ).toThrow();
        expect(() =>
            renderDecisionSupportReportHtml({
                ...base,
                goals: base.goals?.map((goal) => ({ ...goal, targetReached: true })),
            }),
        ).toThrow(/goal/i);
        expect(() =>
            renderDecisionSupportReportHtml({
                ...base,
                cashFlow: base.cashFlow === null ? null : { ...base.cashFlow, savingsRate: 99 },
            }),
        ).toThrow(/cash|saving/i);
        expect(() =>
            renderDecisionSupportReportHtml({
                ...base,
                fireScenarios: base.fireScenarios?.map((scenario) => ({
                    ...scenario,
                    isOnTrack: false,
                })),
            }),
        ).toThrow(/FIRE|scenario/i);
        expect(() =>
            renderDecisionSupportReportHtml({
                ...base,
                financialRatios: {
                    liabilitiesToAssets: null,
                    netWorthToAssets: null,
                    assetsToLiabilities: null,
                },
            }),
        ).toThrow(/ratio/i);
    });
});

describe('monthly report period freshness', () => {
    it('refuses a period that does not contain the valuation date (IST)', () => {
        const analysis = analyzeFamilyWealth({
            currency: Currency.INR,
            asOf: new Date('2026-11-30T00:00:00.000Z'),
            members: [],
            accounts: [],
            holdings: [],
            manualHoldings: [],
            cash: [],
            liabilities: [],
        });
        expect(() =>
            createMonthlyFamilyOfficeReport({
                period: '2026-01',
                valuationDate: new Date(analysis.asOf),
                generatedAt: new Date('2026-12-10T06:00:00.000Z'),
                analysis,
            }),
        ).toThrow(/period/i);
    });
});
