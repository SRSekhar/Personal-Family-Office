import { describe, expect, it } from 'vitest';
import { taxEstimateToCsv, taxEstimateToHtml } from '../tax-estimate-export.js';
import { cagrToCsv } from '../cagr-export.js';
import { renderCagrHtmlReport } from '../cagr-report.js';
import { renderFinancialReportHtml } from '../financial-report.js';
import { renderGoalProgressReportHtml } from '../goal-progress-report.js';
import { goalProgressToCsv } from '../goal-progress-export.js';

const brackets = [
    { upperBound: 25000, marginalRatePercent: 0 },
    { upperBound: 50000, marginalRatePercent: 10 },
    { upperBound: null, marginalRatePercent: 20 },
];
const result = {
    estimatedTax: 12500,
    afterTaxIncome: 87500,
    effectiveTaxRate: 12.5,
    marginalRatePercent: 20,
};

describe('report completeness audit (dashboard)', () => {
    it('refuses a tax result that does not reconcile to income and brackets', () => {
        expect(() =>
            taxEstimateToCsv({
                taxableIncome: 100000,
                brackets,
                result: { ...result, estimatedTax: 1, afterTaxIncome: 99999 },
            }),
        ).toThrow(/reconcile|match/i);
        expect(() =>
            taxEstimateToHtml({
                taxableIncome: 100000,
                brackets,
                result: { ...result, effectiveTaxRate: 1 },
            }),
        ).toThrow(/reconcile|match/i);
    });

    it('refuses a CAGR CSV rate that does not reconcile to the inputs', () => {
        expect(() =>
            cagrToCsv({
                beginningValue: 1000,
                endingValue: 1331,
                periods: 3,
                annualizedRate: 0.5,
            }),
        ).toThrow(/reconcile|match/i);
    });

    it('CAGR HTML report carries freshness and print styles', () => {
        const html = renderCagrHtmlReport({
            beginningValue: 1000,
            endingValue: 1331,
            periods: 3,
            annualizedRate: Math.expm1((Math.log(1331) - Math.log(1000)) / 3),
        });
        expect(html).toContain('@media print');
        expect(html).toMatch(/generated/i);
    });

    it('financial report shows paise instead of rounding money to whole rupees', () => {
        const html = renderFinancialReportHtml({
            records: [
                { id: 'a', name: 'Cash', category: 'Cash', type: 'asset', value: 100.6 },
                { id: 'l', name: 'Loan', category: 'Loan', type: 'liability', value: 0.4 },
            ],
            currency: 'INR',
            generatedAt: new Date('2026-10-19T12:00:00.000Z'),
        });
        expect(html).toContain('₹100.60');
        expect(html).toContain('₹0.40');
        expect(html).toContain('₹100.20');
    });

    it('goal report refuses status, days and pace that do not reconcile', () => {
        const goal = {
            name: 'Emergency fund',
            targetAmount: 100000,
            currentAmount: 25000,
            amountRemaining: 75000,
            progressPercent: 25,
            targetDate: '2027-12-31',
            daysRemaining: 431,
            status: 'In progress',
            monthlyContributionNeeded: 5000,
        };
        const report = { asOfDate: '2026-10-26', generatedAt: '2026-10-26T03:00:00.000Z' };
        expect(renderGoalProgressReportHtml({ ...report, goals: [goal] })).toContain(
            'Emergency fund',
        );
        expect(() =>
            renderGoalProgressReportHtml({
                ...report,
                goals: [{ ...goal, status: 'Goal reached' }],
            }),
        ).toThrow(/reconcile|status/i);
        expect(() =>
            renderGoalProgressReportHtml({
                ...report,
                goals: [{ ...goal, daysRemaining: 10 }],
            }),
        ).toThrow(/reconcile|days/i);
        expect(() =>
            renderGoalProgressReportHtml({
                ...report,
                goals: [{ ...goal, monthlyContributionNeeded: 1 }],
            }),
        ).toThrow(/reconcile|monthly|pace/i);
        expect(() => goalProgressToCsv([{ ...goal, status: 'Goal reached' }])).toThrow(
            /reconcile|status/i,
        );
        expect(() => goalProgressToCsv([{ ...goal, monthlyContributionNeeded: 1 }])).toThrow(
            /reconcile|monthly|pace/i,
        );
    });
});

import { renderInvestmentPortfolioReportHtml } from '../investment-portfolio-report.js';

describe('investment portfolio report reconciliation', () => {
    const base = {
        asOfAt: '2026-03-31T23:59:59.999Z',
        recordedAtCutoff: '2026-03-31T23:59:59.999Z',
        generatedAt: '2026-04-01T00:00:00.000Z',
        positions: [{
            accountId: 'account-1', accountName: 'Brokerage',
            instrumentId: 'instrument-1', instrumentName: 'Example Equity',
            currency: 'INR', quantity: 10, openLotCount: 1, costBasis: 1000,
            realizedGain: 100, dividendIncome: 25, interestIncome: 5,
            fees: 10, taxes: 5, marketPrice: 120, marketValue: 1200,
            unrealizedGain: 200, valuationAsOf: '2026-03-31T00:00:00.000Z',
            valuationSource: 'Manual', valuationSourceType: 'manual'
        }],
        performance: [{
            currency: 'INR', status: 'available', xirr: 0.12,
            terminalValue: 1500, cashBalance: 300, holdingsValue: 1200,
            cashFlowCount: 3
        }]
    };

    it('refuses position and terminal values that do not reconcile', () => {
        expect(renderInvestmentPortfolioReportHtml(base)).toContain('Example Equity');
        expect(() => renderInvestmentPortfolioReportHtml({
            ...base, positions: [{ ...base.positions[0], marketValue: 9999 }]
        })).toThrow(/reconcile/i);
        expect(() => renderInvestmentPortfolioReportHtml({
            ...base, positions: [{ ...base.positions[0], unrealizedGain: 9999 }]
        })).toThrow(/reconcile/i);
        expect(() => renderInvestmentPortfolioReportHtml({
            ...base, positions: [{ ...base.positions[0], valuationSource: null }]
        })).toThrow(/valuation|provenance/i);
        expect(() => renderInvestmentPortfolioReportHtml({
            ...base, performance: [{ ...base.performance[0], terminalValue: 9999 }]
        })).toThrow(/reconcile|terminal/i);
    });
});
