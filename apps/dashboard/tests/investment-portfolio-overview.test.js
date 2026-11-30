import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { analyzeInvestmentPerformanceMath } from '../../../packages/calculators/src/InvestmentPerformanceMath.ts';
import { analyzeInvestmentPortfolio, analyzeInvestmentPortfolioPerformance } from '../investment-portfolio.js';
import { buildPortfolioOverview, portfolioOverviewToCsv, portfolioOverviewToHtml } from '../investment-portfolio-overview.js';

const asOfDate = new Date('2026-03-31T23:59:59.999Z');

function baseFixture() {
    return { accounts: [{ id: 'a1', name: 'Brokerage', institution: 'Example broker', type: 'Brokerage', currency: 'INR' }],
        instruments: [{ id: 'i1', name: 'Example equity', type: 'Equity', currency: 'INR' }],
        transactions: [
            { id: 't1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' },
            { id: 't2', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1200, currency: 'INR' }, quantity: 10, unitPrice: { amount: 120, currency: 'INR' }, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
            { id: 't3', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 1800, currency: 'INR' }, quantity: 12, unitPrice: { amount: 150, currency: 'INR' }, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
            { id: 't4', accountId: 'a1', instrumentId: 'i1', type: 'Dividend', cashAmount: { amount: 25, currency: 'INR' }, date: '2026-03-05T00:00:00.000Z', recordedAt: '2026-03-05T00:00:00.000Z' },
            { id: 't5', accountId: 'a1', instrumentId: 'i1', type: 'Interest', cashAmount: { amount: 3, currency: 'INR' }, date: '2026-03-06T00:00:00.000Z', recordedAt: '2026-03-06T00:00:00.000Z' },
            { id: 't6', accountId: 'a1', instrumentId: 'i1', type: 'Fee', cashAmount: { amount: -10, currency: 'INR' }, date: '2026-03-07T00:00:00.000Z', recordedAt: '2026-03-07T00:00:00.000Z' },
            { id: 't7', accountId: 'a1', instrumentId: 'i1', type: 'Tax', cashAmount: { amount: -5, currency: 'INR' }, date: '2026-03-08T00:00:00.000Z', recordedAt: '2026-03-08T00:00:00.000Z' }
        ],
        valuations: [{ instrumentId: 'i1', price: { amount: 160, currency: 'INR' }, asOf: '2026-03-31T00:00:00.000Z', recordedAt: '2026-03-31T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }] };
}

function performanceFixture() {
    const input = baseFixture();
    input.transactions = input.transactions.map((item) => ({ ...item, cashAccountId: 'cash-1' }));
    input.investmentCashAccounts = [{ id: 'cash-1', investmentAccountId: 'a1', name: 'Broker cash', currency: 'INR', createdAt: '2026-01-01T00:00:00.000Z' }];
    input.investmentCashMovements = [
        { id: 'opening', cashAccountId: 'cash-1', type: 'OpeningBalance', amount: { amount: 10000, currency: 'INR' },
            effectiveAt: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z', openingBalanceSource: 'statement' },
        { id: 'contribution', cashAccountId: 'cash-1', type: 'ExternalContribution', amount: { amount: 1000, currency: 'INR' },
            effectiveAt: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' },
        { id: 'withdrawal', cashAccountId: 'cash-1', type: 'ExternalWithdrawal', amount: { amount: -100, currency: 'INR' },
            effectiveAt: '2026-01-03T00:00:00.000Z', recordedAt: '2026-01-03T00:00:00.000Z' }
    ];
    input.investmentCashTransfers = [];
    input.investmentCashStatements = [{ id: 'statement', cashAccountId: 'cash-1', closingBalance: { amount: 10513, currency: 'INR' },
        periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-03-31T00:00:00.000Z',
        statementAsOf: '2026-03-31T00:00:00.000Z', recordedAt: '2026-03-31T12:00:00.000Z', sourceName: 'Broker statement' }];
    return input;
}

function buildOverview(input) {
    const recordedAt = new Date('2026-03-31T23:59:59.999Z');
    const positions = analyzeInvestmentPortfolio({ accounts: input.accounts, instruments: input.instruments,
        transactions: input.transactions, valuations: input.valuations, asOfDate });
    const performance = input.investmentCashAccounts
        ? analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })
        : [];
    return buildPortfolioOverview({ positions, instruments: input.instruments, performance, asOfDate });
}

describe('portfolio overview', () => {
    it('combines holdings, cash, income, gains and XIRR into one per-currency summary', () => {
        const overview = buildOverview(performanceFixture());
        expect(overview.currencies).toHaveLength(1);
        const summary = overview.currencies[0];
        expect(summary).toMatchObject({ currency: 'INR', positionCount: 1, openPositionCount: 1,
            costBasis: 960, marketValue: 1280, realizedGain: 560, unrealizedGain: 320,
            dividendIncome: 25, interestIncome: 3, incomeTotal: 28, fees: 10, taxes: 5, netGain: 893,
            totalValue: 11793 });
        // Total return on open cost is net gain / open cost basis: 893 / 960.
        expect(summary.totalReturnOnCost).toMatchObject({ status: 'available' });
        expect(summary.totalReturnOnCost.value).toBeCloseTo(893 / 960, 10);
        // Drawdown is never estimated for the real ledger: no dated value series exists.
        expect(summary.drawdown).toMatchObject({ status: 'unavailable', value: null });
        expect(summary.drawdown.reason).toMatch(/dated series of portfolio values/i);
        expect(summary.cash).toMatchObject({ status: 'available', balance: 10513 });
        expect(summary.performance.status).toBe('available');
        expect(Number.isFinite(summary.performance.xirr)).toBe(true);
        expect(summary.performance).toMatchObject({ terminalValue: 11793, cashFlowCount: 4 });
        expect(summary.allocationByType).toMatchObject({ status: 'available', totalValue: 1280,
            rows: [{ key: 'Equity', label: 'Equity', value: 1280, weightPercent: 100 }] });
        expect(summary.allocationByAccount).toMatchObject({ status: 'available',
            rows: [{ key: 'a1', label: 'Brokerage', value: 1280, weightPercent: 100 }] });
        expect(summary.topHoldings).toHaveLength(1);
        expect(summary.topHoldings[0]).toMatchObject({
            instrumentName: 'Example equity',
            accountId: 'a1',
            marketValue: 1280,
            weightPercent: 100,
        });
        expect(summary.missingValuations).toEqual([]);
        // Per-account breakdown: the one account carries its own
        // figures and its reconciled cash 10513.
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
        expect(summary.accounts[0].topHoldings[0]).toMatchObject({
            accountId: 'a1',
            instrumentName: 'Example equity',
        });
        expect(summary.accounts[0].unvaluedHoldings).toEqual([]);
    });

    it('splits cash per real account in the breakdown, with family totals unchanged', () => {
        // Second investment account (a2, ISA) with its own cash
        // account: buy 5 @ 40 (cash -200), valued at 50 (market value
        // 250, cost 200, unrealised +50). Its statement closes at 4800
        // = opening 5000 - the 200 purchase, so its reconciled cash
        // is 4800; a1 stays 10513 and the family cash is 15313.
        const input = performanceFixture();
        input.accounts.push({
            id: 'a2',
            name: 'ISA',
            institution: 'Example broker',
            type: 'Brokerage',
            currency: 'INR',
        });
        input.instruments.push({
            id: 'i2',
            name: 'Example bond fund',
            type: 'Bond',
            currency: 'INR',
        });
        input.transactions.push({
            id: 't8',
            accountId: 'a2',
            instrumentId: 'i2',
            type: 'Purchase',
            cashAmount: { amount: -200, currency: 'INR' },
            quantity: 5,
            unitPrice: { amount: 40, currency: 'INR' },
            date: '2026-01-05T00:00:00.000Z',
            recordedAt: '2026-01-05T00:00:00.000Z',
            cashAccountId: 'cash-2',
        });
        input.valuations.push({
            instrumentId: 'i2',
            price: { amount: 50, currency: 'INR' },
            asOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-03-31T00:00:00.000Z',
            sourceType: 'manual',
            sourceName: 'User-entered',
        });
        input.investmentCashAccounts.push({
            id: 'cash-2',
            investmentAccountId: 'a2',
            name: 'ISA cash',
            currency: 'INR',
            createdAt: '2026-01-01T00:00:00.000Z',
        });
        input.investmentCashMovements.push({
            id: 'opening-2',
            cashAccountId: 'cash-2',
            type: 'OpeningBalance',
            amount: { amount: 5000, currency: 'INR' },
            effectiveAt: '2026-01-01T00:00:00.000Z',
            recordedAt: '2026-01-01T00:00:00.000Z',
            openingBalanceSource: 'statement',
        });
        input.investmentCashStatements.push({
            id: 'statement-2',
            cashAccountId: 'cash-2',
            closingBalance: { amount: 4800, currency: 'INR' },
            periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-03-31T00:00:00.000Z',
            statementAsOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-03-31T12:00:00.000Z',
            sourceName: 'Broker statement',
        });
        const overview = buildOverview(input);
        expect(overview.currencies).toHaveLength(1);
        const summary = overview.currencies[0];
        expect(summary).toMatchObject({
            currency: 'INR',
            costBasis: 1160,
            marketValue: 1530,
            realizedGain: 560,
            unrealizedGain: 370,
            dividendIncome: 25,
            interestIncome: 3,
            fees: 10,
            taxes: 5,
            netGain: 943,
            totalValue: 16843,
        });
        expect(summary.cash).toMatchObject({ status: 'available', balance: 15313 });
        expect(summary.accounts).toHaveLength(2);
        const brokerage = summary.accounts[0];
        const isa = summary.accounts[1];
        expect(brokerage).toMatchObject({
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
        expect(brokerage.topHoldings).toHaveLength(1);
        expect(brokerage.topHoldings[0]).toMatchObject({
            accountId: 'a1',
            instrumentName: 'Example equity',
        });
        expect(isa).toMatchObject({
            accountId: 'a2',
            accountName: 'ISA',
            costBasis: 200,
            marketValue: 250,
            realizedGain: 0,
            unrealizedGain: 50,
            dividendIncome: 0,
            interestIncome: 0,
            fees: 0,
            taxes: 0,
            cash: { status: 'available', balance: 4800, reason: null },
        });
        expect(isa.topHoldings).toHaveLength(1);
        expect(isa.topHoldings[0]).toMatchObject({
            accountId: 'a2',
            instrumentName: 'Example bond fund',
        });
        // Per-account figures sum exactly to the currency figures.
        const sum = (key) => summary.accounts.reduce((total, account) => total + account[key], 0);
        expect(sum('costBasis')).toBe(summary.costBasis);
        expect(sum('marketValue')).toBe(summary.marketValue);
        expect(sum('realizedGain')).toBe(summary.realizedGain);
        expect(sum('dividendIncome')).toBe(summary.dividendIncome);
        expect(summary.accounts.reduce((total, account) => total + account.cash.balance, 0)).toBe(
            summary.cash.balance,
        );
        expect(summary.topHoldings).toHaveLength(2);
        expect(summary.topHoldings.map((holding) => holding.accountId).sort()).toEqual([
            'a1',
            'a2',
        ]);
    });

    it('includes a cash-only real account in the breakdown with zero holdings', () => {
        const input = performanceFixture();
        input.accounts.push({
            id: 'a2',
            name: 'ISA',
            institution: 'Example broker',
            type: 'Brokerage',
            currency: 'INR',
        });
        input.investmentCashAccounts.push({
            id: 'cash-2',
            investmentAccountId: 'a2',
            name: 'ISA cash',
            currency: 'INR',
            createdAt: '2026-01-01T00:00:00.000Z',
        });
        input.investmentCashMovements.push({
            id: 'opening-2',
            cashAccountId: 'cash-2',
            type: 'OpeningBalance',
            amount: { amount: 5000, currency: 'INR' },
            effectiveAt: '2026-01-01T00:00:00.000Z',
            recordedAt: '2026-01-01T00:00:00.000Z',
            openingBalanceSource: 'statement',
        });
        input.investmentCashStatements.push({
            id: 'statement-2',
            cashAccountId: 'cash-2',
            closingBalance: { amount: 5000, currency: 'INR' },
            periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-03-31T00:00:00.000Z',
            statementAsOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-03-31T12:00:00.000Z',
            sourceName: 'Broker statement',
        });
        const overview = buildOverview(input);
        const summary = overview.currencies[0];
        expect(summary.cash).toMatchObject({ status: 'available', balance: 15513 });
        expect(summary.accounts).toHaveLength(2);
        expect(summary.accounts[1]).toMatchObject({
            accountId: 'a2',
            accountName: 'ISA',
            costBasis: 0,
            marketValue: 0,
            realizedGain: 0,
            unrealizedGain: 0,
            cash: { status: 'available', balance: 5000, reason: null },
        });
        expect(summary.accounts[1].topHoldings).toEqual([]);
        expect(summary.accounts[1].unvaluedHoldings).toEqual([]);
    });

    it('reports per-account cash as unavailable when reconciled cash is unavailable', () => {
        const input = performanceFixture();
        input.investmentCashStatements = [];
        const overview = buildOverview(input);
        const summary = overview.currencies[0];
        expect(summary.cash.status).toBe('unavailable');
        expect(summary.cash.reason).toMatch(/no statement/i);
        expect(summary.accounts).toHaveLength(1);
        expect(summary.accounts[0].cash).toMatchObject({ status: 'unavailable', balance: null });
        expect(summary.accounts[0].cash.reason).toMatch(/no statement/i);
    });

    it('keeps market value, allocation and total value unavailable when a valuation is missing, without inventing them', () => {
        const input = performanceFixture();
        input.valuations = [];
        const overview = buildOverview(input);
        const summary = overview.currencies[0];
        expect(summary).toMatchObject({ marketValue: null, unrealizedGain: null, netGain: null, totalValue: null });
        expect(summary.costBasis).toBe(960);
        expect(summary.realizedGain).toBe(560);
        expect(summary.incomeTotal).toBe(28);
        expect(summary.totalReturnOnCost).toMatchObject({ status: 'unavailable', value: null });
        expect(summary.totalReturnOnCost.reason).toMatch(/no eligible valuation/i);
        expect(summary.drawdown.status).toBe('unavailable');
        expect(summary.allocationByType.status).toBe('unavailable');
        expect(summary.allocationByAccount.status).toBe('unavailable');
        expect(summary.topHoldings).toEqual([]);
        expect(summary.unvaluedHoldings).toEqual([
            { instrumentName: 'Example equity', accountId: 'a1', accountName: 'Brokerage' },
        ]);
        expect(summary.performance).toMatchObject({ status: 'unavailable', xirr: null });
        expect(summary.performance.reason).toMatch(/no eligible valuation/i);
        // The breakdown still attributes the holding to its account;
        // cash is unavailable per account too, because the performance
        // result is unavailable for the currency (missing valuation),
        // so the consolidator keeps the currency-level entry.
        expect(summary.accounts).toHaveLength(1);
        expect(summary.accounts[0]).toMatchObject({
            accountId: 'a1',
            marketValue: null,
            unrealizedGain: null,
            cash: {
                status: 'unavailable',
                balance: null,
                reason: expect.stringMatching(/no eligible valuation/i),
            },
        });
        expect(summary.accounts[0].unvaluedHoldings).toEqual([
            { instrumentName: 'Example equity', accountId: 'a1', accountName: 'Brokerage' },
        ]);
    });

    it('still shows holdings and income when reconciled cash is unavailable, and suppresses only the total value and XIRR', () => {
        const input = performanceFixture();
        input.investmentCashStatements = [];
        const overview = buildOverview(input);
        const summary = overview.currencies[0];
        expect(summary.marketValue).toBe(1280);
        expect(summary.netGain).toBe(893);
        expect(summary.cash.status).toBe('unavailable');
        expect(summary.cash.reason).toMatch(/no statement/i);
        expect(summary.totalValue).toBeNull();
        expect(summary.totalValueReason).toMatch(/reconciled cash is unavailable/i);
        expect(summary.performance.status).toBe('unavailable');
        expect(summary.allocationByType.status).toBe('available');
    });

    it('keeps currencies separate with no FX conversion', () => {
        const input = performanceFixture();
        input.accounts.push({ id: 'a2', name: 'US brokerage', institution: 'Example broker', type: 'Brokerage', currency: 'USD' });
        input.instruments.push({ id: 'i2', name: 'Example US equity', type: 'Equity', currency: 'USD' });
        input.transactions.push({ id: 't-us', accountId: 'a2', instrumentId: 'i2', type: 'Purchase',
            cashAmount: { amount: -100, currency: 'USD' }, quantity: 5, unitPrice: { amount: 20, currency: 'USD' },
            date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' });
        input.valuations.push({ instrumentId: 'i2', price: { amount: 25, currency: 'USD' }, asOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-03-31T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' });
        const overview = buildOverview(input);
        expect(overview.currencies.map((item) => item.currency)).toEqual(['INR', 'USD']);
        const usd = overview.currencies[1];
        expect(usd).toMatchObject({ marketValue: 125, costBasis: 100, unrealizedGain: 25, totalValue: null });
        expect(usd.cash.status).toBe('unavailable');
        expect(usd.performance.reason).toMatch(/no explicit cash accounts/i);
        expect(overview.currencies[0].totalValue).toBe(11793);
    });

    it('excludes closed positions from allocation and top holdings without blocking totals', () => {
        const input = baseFixture();
        input.transactions = input.transactions.slice(0, 1);
        input.transactions.push({ id: 't-close', accountId: 'a1', instrumentId: 'i1', type: 'Sale',
            cashAmount: { amount: 1200, currency: 'INR' }, quantity: 10, unitPrice: { amount: 120, currency: 'INR' },
            date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' });
        const positions = analyzeInvestmentPortfolio({ accounts: input.accounts, instruments: input.instruments,
            transactions: input.transactions, valuations: input.valuations, asOfDate });
        const overview = buildPortfolioOverview({ positions, instruments: input.instruments, performance: [], asOfDate });
        const summary = overview.currencies[0];
        expect(summary).toMatchObject({ openPositionCount: 0, costBasis: 0, marketValue: 0, realizedGain: 200, netGain: 200 });
        expect(summary.allocationByType).toMatchObject({ status: 'empty', totalValue: 0, rows: [] });
        expect(summary.topHoldings).toEqual([]);
    });

    it('returns no currency summaries when there are no positions or performance results', () => {
        expect(buildPortfolioOverview({ positions: [], instruments: [], performance: [], asOfDate }).currencies).toEqual([]);
    });

    it('rejects positions referencing unknown instruments and duplicate performance results', () => {
        const positions = analyzeInvestmentPortfolio({ ...baseFixture(), asOfDate });
        const bad = positions.map((item) => ({ ...item, instrumentId: 'missing' }));
        expect(() => buildPortfolioOverview({ positions: bad, instruments: baseFixture().instruments, performance: [], asOfDate }))
            .toThrow(/unknown instrument/i);
        expect(() => buildPortfolioOverview({ positions, instruments: baseFixture().instruments,
            performance: [
                { currency: 'INR', status: 'unavailable', reason: 'First.' },
                { currency: 'INR', status: 'unavailable', reason: 'Second.' }
            ], asOfDate })).toThrow(/duplicate performance result/i);
        expect(() => buildPortfolioOverview({ positions, instruments: baseFixture().instruments,
            performance: [], asOfDate: new Date('not a date') })).toThrow(/valid portfolio as-of date/i);
    });

    it('exports summary, allocation and holding rows as formula-safe CSV', () => {
        const input = performanceFixture();
        input.instruments[0].name = '=HYPERLINK("https://example.invalid")';
        const overview = buildOverview(input);
        const csv = portfolioOverviewToCsv(overview);
        const lines = csv.split('\r\n');
        expect(lines[0]).toContain('RecordType,Currency,AsOfDate');
        expect(lines[0]).toContain('TotalReturnOnCost,DrawdownStatus,DrawdownReason');
        expect(lines[0].split(',')).toHaveLength(25);
        expect(lines.filter((line) => line.startsWith('"Summary"'))).toHaveLength(1);
        expect(lines.filter((line) => line.startsWith('"AllocationByType"'))).toHaveLength(1);
        expect(lines.filter((line) => line.startsWith('"Holding"'))).toHaveLength(1);
        // The drawdown reason contains commas inside a quoted field, so
        // columns must be counted quote-aware, not with a naive split.
        const splitCsv = (line) => {
            const fields = [];
            let current = '';
            let quoted = false;
            for (const char of line) {
                if (char === '"') quoted = !quoted;
                else if (char === ',' && !quoted) { fields.push(current); current = ''; continue; }
                current += char;
            }
            fields.push(current);
            return fields;
        };
        for (const line of lines.slice(1).filter(Boolean)) expect(splitCsv(line)).toHaveLength(25);
        expect(csv).toContain('"\'=HYPERLINK');
        expect(csv).not.toContain('"=HYPERLINK');
        expect(csv).toContain('11793');
        const summaryLine = lines.find((line) => line.startsWith('"Summary"'));
        expect(summaryLine).toContain('0.9302083333333333');
        expect(summaryLine).toContain('"unavailable"');
        expect(summaryLine).toContain('dated series of portfolio values');
        expect(() => portfolioOverviewToCsv({ currencies: [], asOfDate: 'not a date' })).toThrow(/as-of date/i);
    });

    it('renders the exact overview figures as standalone script-free HTML', () => {
        const input = performanceFixture();
        input.instruments[0].name = '=HYPERLINK("https://example.invalid")';
        const overview = buildOverview(input);
        const html = portfolioOverviewToHtml(overview, '2026-03-31T12:00:00.000Z');
        expect(html).toContain('<!doctype html>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('<a ');
        expect(html).not.toContain('href=');
        expect(html).toContain('₹11,793.00');
        expect(html).toContain('₹1,280.00');
        expect(html).toContain('₹10,513.00');
        // Income is shown split by source (dividends ₹25, interest ₹3)
        // as well as combined, all from the same ledger figures.
        expect(html).toContain('Dividend income');
        expect(html).toContain('₹25.00');
        expect(html).toContain('Interest income');
        expect(html).toContain('₹3.00');
        expect(html).toContain('Income (dividends + interest)');
        expect(html).toContain('₹28.00');
        expect(html).toContain('93.02%');
        expect(html).toContain('Equity');
        expect(html).toContain('Brokerage');
        expect(html).toContain('Unavailable — Drawdown needs a dated series of portfolio values');
        expect(html).toContain('PRIVATE LOCAL REPORT');
        expect(html).not.toContain('=HYPERLINK("https://example.invalid")');
        expect(html).toContain('=HYPERLINK(&quot;https://example.invalid&quot;)');
        expect(() => portfolioOverviewToHtml({ currencies: [], asOfDate: 'not a date' })).toThrow(/as-of date/i);
        expect(() => portfolioOverviewToHtml(overview, 'not a date')).toThrow(/canonical UTC ISO-8601/);
    });
});

describe('portfolio overview static wiring', () => {
    it('exposes the overview section, navigation, as-of control and guarded CSV export', async () => {
        const dashboardRoot = new URL('../', import.meta.url);
        const [html, workspace, overview] = await Promise.all([
            readFile(new URL('index.html', dashboardRoot), 'utf8'),
            readFile(new URL('investment-workspace.js', dashboardRoot), 'utf8'),
            readFile(new URL('investment-portfolio-overview.js', dashboardRoot), 'utf8')
        ]);
        expect(html).toContain('id="investment-portfolio-overview"');
        expect(html).toContain('href="#investment-portfolio-overview"');
        expect(html).toContain('Portfolio overview');
        expect(html).toContain('id="investment-portfolio-overview-as-of"');
        expect(html).toContain('href="#paper-portfolio"');
        expect(html).toContain('id="paper-portfolio"');
        expect(html).toContain('Paper portfolio');
        expect(overview).toContain("$('#investment-portfolio-overview-export-html').disabled = false");
        expect(overview).toContain("'pfo-portfolio-overview-'");
        expect(overview).toContain("portfolioOverviewToHtml(latestOverview)");
        expect(html).toContain('id="investment-portfolio-overview-export-html"');
        expect(html).toContain('id="investment-portfolio-overview-export-csv"');
        expect(html).toContain('id="investment-portfolio-overview-summaries"');
        expect(html).toContain('id="investment-portfolio-overview-allocation"');
        expect(html).toContain('id="investment-portfolio-overview-holding-rows"');
        expect(html).toContain('id="investment-portfolio-overview-warnings"');
        expect(html).toContain('id="investment-portfolio-overview-error"');
        expect(html).toContain('id="investment-portfolio-overview-demo-note"');
        expect(html).toContain('Private workspace only');
        expect(html).toContain('no FX conversion is performed');
        expect(workspace).toContain("from './investment-portfolio-overview.js'");
        expect(workspace).toContain('initializeInvestmentPortfolioOverviewView(analyzeInvestmentPerformanceMath)');
        expect(overview).toContain("$('#workspace-label')?.textContent.includes('PRIVATE')");
        expect(overview).toContain("$('#investment-portfolio-overview-export-csv').disabled = false");
        expect(overview).toContain("'pfo-portfolio-overview-'");
        expect(overview).toContain('Unavailable');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [...new Set(
            [...overview.matchAll(/\$\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1])
        )];
        expect(referencedIds.filter((id) => !ids.has(id)), 'overview selectors must exist in HTML').toEqual([]);
    });

    it('keeps the investment ledger reachable under its own navigation label', async () => {
        const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
        expect(html).toContain('href="#investment-ledger"');
        expect(html).toContain('Investment ledger');
        expect(html).not.toContain('>Investment portfolio<');
    });
});
