import { describe, expect, it } from 'vitest';

import { analyzeInvestmentPerformanceMath } from '../../../packages/calculators/src/InvestmentPerformanceMath.ts';
import {
    analyzeInvestmentPortfolio,
    analyzeInvestmentPortfolioPerformance,
} from '../investment-portfolio.js';
import { buildPortfolioOverview } from '../investment-portfolio-overview.js';
import {
    buildConsolidatedFamilyRequest,
    validateConsolidatedFamilyReport,
} from '../consolidated-holdings.js';

// Synthetic fixtures only; the ledger fixture mirrors
// apps/dashboard/tests/investment-portfolio-overview.test.js (buys
// 10@100 + 10@120, sell 12@150, dividend 25, interest 3, fee 10,
// tax 5, valuation 160), so the real-ledger summary below is the
// overview that fixture produces.
const asOfDate = new Date('2026-03-31T23:59:59.999Z');

function baseFixture() {
    return {
        accounts: [
            {
                id: 'a1',
                name: 'Brokerage',
                institution: 'Example broker',
                type: 'Brokerage',
                currency: 'INR',
            },
        ],
        instruments: [{ id: 'i1', name: 'Example equity', type: 'Equity', currency: 'INR' }],
        transactions: [
            {
                id: 't1',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Purchase',
                cashAmount: { amount: -1000, currency: 'INR' },
                quantity: 10,
                unitPrice: { amount: 100, currency: 'INR' },
                date: '2026-01-01T00:00:00.000Z',
                recordedAt: '2026-01-01T00:00:00.000Z',
            },
            {
                id: 't2',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Purchase',
                cashAmount: { amount: -1200, currency: 'INR' },
                quantity: 10,
                unitPrice: { amount: 120, currency: 'INR' },
                date: '2026-02-01T00:00:00.000Z',
                recordedAt: '2026-02-01T00:00:00.000Z',
            },
            {
                id: 't3',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Sale',
                cashAmount: { amount: 1800, currency: 'INR' },
                quantity: 12,
                unitPrice: { amount: 150, currency: 'INR' },
                date: '2026-03-01T00:00:00.000Z',
                recordedAt: '2026-03-01T00:00:00.000Z',
            },
            {
                id: 't4',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Dividend',
                cashAmount: { amount: 25, currency: 'INR' },
                date: '2026-03-05T00:00:00.000Z',
                recordedAt: '2026-03-05T00:00:00.000Z',
            },
            {
                id: 't5',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Interest',
                cashAmount: { amount: 3, currency: 'INR' },
                date: '2026-03-06T00:00:00.000Z',
                recordedAt: '2026-03-06T00:00:00.000Z',
            },
            {
                id: 't6',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Fee',
                cashAmount: { amount: -10, currency: 'INR' },
                date: '2026-03-07T00:00:00.000Z',
                recordedAt: '2026-03-07T00:00:00.000Z',
            },
            {
                id: 't7',
                accountId: 'a1',
                instrumentId: 'i1',
                type: 'Tax',
                cashAmount: { amount: -5, currency: 'INR' },
                date: '2026-03-08T00:00:00.000Z',
                recordedAt: '2026-03-08T00:00:00.000Z',
            },
        ],
        valuations: [
            {
                instrumentId: 'i1',
                price: { amount: 160, currency: 'INR' },
                asOf: '2026-03-31T00:00:00.000Z',
                recordedAt: '2026-03-31T00:00:00.000Z',
                sourceType: 'manual',
                sourceName: 'User-entered',
            },
        ],
    };
}

function overviewFixture() {
    // Cash fixture copied from investment-portfolio-overview.test.js
    // (opening 10000, contribution 1000, withdrawal -100, statement
    // closing 10513): the reconciled cash balance is 10513.
    const input = baseFixture();
    input.transactions = input.transactions.map((item) => ({ ...item, cashAccountId: 'cash-1' }));
    input.investmentCashAccounts = [
        {
            id: 'cash-1',
            investmentAccountId: 'a1',
            name: 'Broker cash',
            currency: 'INR',
            createdAt: '2026-01-01T00:00:00.000Z',
        },
    ];
    input.investmentCashMovements = [
        {
            id: 'opening',
            cashAccountId: 'cash-1',
            type: 'OpeningBalance',
            amount: { amount: 10000, currency: 'INR' },
            effectiveAt: '2026-01-01T00:00:00.000Z',
            recordedAt: '2026-01-01T00:00:00.000Z',
            openingBalanceSource: 'statement',
        },
        {
            id: 'contribution',
            cashAccountId: 'cash-1',
            type: 'ExternalContribution',
            amount: { amount: 1000, currency: 'INR' },
            effectiveAt: '2026-01-02T00:00:00.000Z',
            recordedAt: '2026-01-02T00:00:00.000Z',
        },
        {
            id: 'withdrawal',
            cashAccountId: 'cash-1',
            type: 'ExternalWithdrawal',
            amount: { amount: -100, currency: 'INR' },
            effectiveAt: '2026-01-03T00:00:00.000Z',
            recordedAt: '2026-01-03T00:00:00.000Z',
        },
    ];
    input.investmentCashTransfers = [];
    input.investmentCashStatements = [
        {
            id: 'statement',
            cashAccountId: 'cash-1',
            closingBalance: { amount: 10513, currency: 'INR' },
            periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-03-31T00:00:00.000Z',
            statementAsOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-03-31T12:00:00.000Z',
            sourceName: 'Broker statement',
        },
    ];
    const positions = analyzeInvestmentPortfolio({
        accounts: input.accounts,
        instruments: input.instruments,
        transactions: input.transactions,
        valuations: input.valuations,
        asOfDate,
    });
    const performance = analyzeInvestmentPortfolioPerformance({
        accounts: input.accounts,
        instruments: input.instruments,
        transactions: input.transactions,
        valuations: input.valuations,
        investmentCashAccounts: input.investmentCashAccounts,
        investmentCashMovements: input.investmentCashMovements,
        investmentCashTransfers: input.investmentCashTransfers,
        investmentCashStatements: input.investmentCashStatements,
        asOfDate,
        recordedAt: new Date(),
        performanceCalculator: analyzeInvestmentPerformanceMath,
    });
    return buildPortfolioOverview({
        positions,
        instruments: input.instruments,
        performance,
        asOfDate,
    });
}

describe('consolidated family holdings browser adapter', () => {
    it('builds a server request from the real overview, attaching the overview as-of date', () => {
        const overview = overviewFixture();
        expect(overview.currencies).toHaveLength(1);
        const request = buildConsolidatedFamilyRequest(['paper-1', 'paper-2'], overview);
        expect(request.paperAccountIds).toEqual(['paper-1', 'paper-2']);
        expect(request.realLedgerCurrencies).toHaveLength(1);
        const summary = request.realLedgerCurrencies[0];
        expect(summary.currency).toBe('INR');
        expect(summary.asOfDate).toBe('2026-03-31T23:59:59.999Z');
        // The server adapter consumes these major-unit figures and
        // converts them to whole paise: cost 960, value 1280,
        // realised 560, dividends 25, cash 10513.
        expect(summary.costBasis).toBe(960);
        expect(summary.marketValue).toBe(1280);
        expect(summary.realizedGain).toBe(560);
        expect(summary.dividendIncome).toBe(25);
        expect(summary.cash).toEqual({ status: 'available', balance: 10513, reason: null });
        expect(summary.topHoldings).toHaveLength(1);
        expect(summary.topHoldings[0]).toMatchObject({
            instrumentName: 'Example equity',
            accountId: 'a1',
            accountName: 'Brokerage',
            instrumentType: 'Equity',
            quantity: 8,
            marketValue: 1280,
        });
        // The per-account breakdown travels with the summary so the
        // server can split the real ledger per real account: one
        // account (a1) with its own reconciled cash 10513.
        expect(summary.accounts).toHaveLength(1);
        expect(summary.accounts[0]).toMatchObject({
            accountId: 'a1',
            accountName: 'Brokerage',
            costBasis: 960,
            marketValue: 1280,
            realizedGain: 560,
            unrealizedGain: 320,
            dividendIncome: 25,
            interestIncome: 3,
            fees: 10,
            taxes: 5,
            cash: { status: 'available', balance: 10513, reason: null },
        });
        expect(summary.accounts[0].topHoldings).toHaveLength(1);
        expect(summary.accounts[0].unvaluedHoldings).toEqual([]);
        // The request does not mutate the overview it was built from.
        expect(overview.currencies[0].asOfDate).toBeUndefined();
    });

    it('allows a real-ledger-only family with no paper accounts', () => {
        const request = buildConsolidatedFamilyRequest([], overviewFixture());
        expect(request.paperAccountIds).toEqual([]);
        expect(request.realLedgerCurrencies).toHaveLength(1);
    });

    it('rejects duplicate or blank paper ids and malformed overviews', () => {
        const overview = overviewFixture();
        expect(() => buildConsolidatedFamilyRequest(['paper-1', 'paper-1'], overview)).toThrow(
            /must be unique/,
        );
        expect(() => buildConsolidatedFamilyRequest([''], overview)).toThrow(/non-empty string/);
        expect(() => buildConsolidatedFamilyRequest('paper-1', overview)).toThrow(
            /must be an array/,
        );
        expect(() => buildConsolidatedFamilyRequest([], null)).toThrow(
            /overview object is required/,
        );
        expect(() =>
            buildConsolidatedFamilyRequest([], { asOfDate: 'not a date', currencies: [] }),
        ).toThrow(/canonical UTC ISO-8601/);
        expect(() =>
            buildConsolidatedFamilyRequest([], {
                asOfDate: asOfDate.toISOString(),
                currencies: {},
            }),
        ).toThrow(/must be an array/);
        expect(() =>
            buildConsolidatedFamilyRequest([], {
                asOfDate: asOfDate.toISOString(),
                currencies: [{}],
            }),
        ).toThrow(/must carry a currency code/);
    });

    it('validates a server consolidated report shape before rendering', () => {
        const report = {
            version: 'consolidated-holdings-v1',
            asOf: '2026-03-31T23:59:59.999Z',
            currencies: [
                {
                    currency: 'INR',
                    accounts: [],
                    allocationByInstrument: [],
                    allocationByAssetClass: [],
                    allocationByAccount: [],
                    unvaluedHoldings: [],
                },
            ],
            limitations: ['Family XIRR is not computed.'],
        };
        expect(validateConsolidatedFamilyReport(report)).toBe(report);
        expect(() => validateConsolidatedFamilyReport({ ...report, version: 'v2' })).toThrow(
            /version must be/,
        );
        expect(() => validateConsolidatedFamilyReport({ ...report, currencies: 'INR' })).toThrow(
            /must be an array/,
        );
        expect(() => validateConsolidatedFamilyReport({ ...report, limitations: [] })).toThrow(
            /non-empty array/,
        );
        expect(() => validateConsolidatedFamilyReport(null)).toThrow(/must be an object/);
    });
});
