import { describe, expect, it } from 'vitest';
import { analyzeInvestmentPerformanceMath } from '../../../packages/calculators/src/InvestmentPerformanceMath.ts';
import { analyzeInvestmentPortfolio, analyzeInvestmentPortfolioPerformance } from '../investment-portfolio.js';
const asOfDate = new Date('2026-03-31T23:59:59.999Z');
function fixture() {
    return { accounts: [{ id: 'a1', name: 'Brokerage', institution: 'Example broker', type: 'Brokerage', currency: 'INR' }], instruments: [{ id: 'i1', name: 'Example equity', type: 'Equity', currency: 'INR' }],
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
describe('investment portfolio FIFO projection', () => {
    it('reconciles FIFO cost basis, realised/unrealised gains, income, fees and taxes', () => {
        expect(analyzeInvestmentPortfolio({ ...fixture(), asOfDate })[0]).toMatchObject({ quantity: 8, openLotCount: 1, costBasis: 960,
            realizedGain: 560, marketValue: 1280, unrealizedGain: 320, dividendIncome: 25, interestIncome: 3, fees: 10, taxes: 5, netGain: 893 });
    });
    it('does not invent market value or unrealised gain when no valuation exists', () => {
        const input = fixture(); input.valuations = [];
        expect(analyzeInvestmentPortfolio({ ...input, asOfDate })[0]).toMatchObject({ marketValue: null, unrealizedGain: null, netGain: null });
    });
    it('excludes later-recorded transactions and valuations from historical results', () => {
        const input = fixture();
        input.transactions.push({ id: 'later', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -500, currency: 'INR' },
            quantity: 5, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-04-01T00:00:00.000Z' });
        input.valuations.push({ instrumentId: 'i1', price: { amount: 999, currency: 'INR' }, asOf: '2026-03-30T00:00:00.000Z',
            recordedAt: '2026-04-01T00:00:00.000Z', sourceType: 'manual', sourceName: 'Backfilled' });
        expect(analyzeInvestmentPortfolio({ ...input, asOfDate })[0]).toMatchObject({ quantity: 8, marketValue: 1280 });
    });
    it('rejects sales that exceed available FIFO lots', () => {
        const input = fixture();
        input.transactions.push({ id: 'oversell', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 1500, currency: 'INR' },
            quantity: 10, unitPrice: { amount: 150, currency: 'INR' }, date: '2026-03-20T00:00:00.000Z', recordedAt: '2026-03-20T00:00:00.000Z' });
        expect(() => analyzeInvestmentPortfolio({ ...input, asOfDate })).toThrow(/exceeds the available FIFO position/i);
    });
    it('rejects currency mismatches rather than converting silently', () => {
        const input = fixture(); input.accounts[0].currency = 'USD';
        expect(() => analyzeInvestmentPortfolio({ ...input, asOfDate })).toThrow(/currencies must match/i);
    });
    it('excludes backfilled external cash events recorded after a historical as-of date', () => {
        const input = performanceFixture();
        input.investmentCashMovements.push({ id: 'late-backfill', cashAccountId: 'cash-1', type: 'ExternalContribution',
            amount: { amount: 5000, currency: 'INR' }, effectiveAt: '2026-03-15T00:00:00.000Z',
            recordedAt: '2026-04-01T00:00:00.000Z' });
        const result = analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt: new Date('2026-04-30T23:59:59.999Z'), performanceCalculator: analyzeInvestmentPerformanceMath })[0];
        expect(result.status).toBe('available');
        expect(result.cashBalance).toBe(10513);
        expect(result.cashFlowCount).toBe(4);
    });

});

function performanceFixture() {
    const input = fixture();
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
const recordedAt = new Date('2026-03-31T23:59:59.999Z');

describe('investment portfolio money-weighted performance', () => {
    it('calculates XIRR from external flows and complete terminal holdings plus reconciled cash', () => {
        const input = performanceFixture();
        const result = analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath });
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({ currency: 'INR', status: 'available', terminalValue: 11793,
            cashBalance: 10513, holdingsValue: 1280, cashFlowCount: 4 });
        expect(Number.isFinite(result[0].xirr)).toBe(true);
    });

    it('does not calculate a partial XIRR when an open position has no eligible valuation', () => {
        const input = performanceFixture();
        input.valuations = [];
        expect(analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })[0]).toMatchObject({
            status: 'unavailable', xirr: null, reason: expect.stringMatching(/no eligible valuation/i)
        });
    });

    it('calculates XIRR with an explicit zero opening balance without passing a zero cash flow to the calculator', () => {
        const input = performanceFixture();
        input.investmentCashMovements[0].amount.amount = 0;
        input.investmentCashStatements[0].closingBalance.amount = 513;
        const result = analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })[0];
        expect(result.status).toBe('available');
        expect(result.cashBalance).toBe(513);
        expect(result.terminalValue).toBe(1793);
        expect(result.cashFlowCount).toBe(3);
    });

    it('does not calculate a partial XIRR when cash reconciliation is incomplete', () => {
        const input = performanceFixture();
        input.investmentCashStatements = [];
        expect(analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })[0]).toMatchObject({
            status: 'unavailable', xirr: null, reason: expect.stringMatching(/no statement/i)
        });
    });

    it('requires every visible investment transaction to link to an explicit cash account', () => {
        const input = performanceFixture();
        delete input.transactions[0].cashAccountId;
        expect(analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })[0]).toMatchObject({
            status: 'unavailable', xirr: null, reason: expect.stringMatching(/not linked/i)
        });
    });

    it('adds cash movements and trade settlements after the latest statement to terminal cash', () => {
        const input = performanceFixture();
        input.investmentCashStatements[0].statementAsOf = '2026-03-01T00:00:00.000Z';
        input.investmentCashStatements[0].periodEnd = '2026-03-01T00:00:00.000Z';
        input.investmentCashStatements[0].closingBalance.amount = 10600;
        const withdrawal = input.investmentCashMovements.find((item) => item.id === 'withdrawal');
        withdrawal.effectiveAt = '2026-03-25T00:00:00.000Z';
        withdrawal.recordedAt = '2026-03-25T00:00:00.000Z';
        input.investmentCashMovements.push({ id: 'late-contribution', cashAccountId: 'cash-1', type: 'ExternalContribution',
            amount: { amount: 200, currency: 'INR' }, effectiveAt: '2026-03-20T00:00:00.000Z', recordedAt: '2026-03-20T00:00:00.000Z' });
        const result = analyzeInvestmentPortfolioPerformance({ ...input, asOfDate, recordedAt, performanceCalculator: analyzeInvestmentPerformanceMath })[0];
        expect(result.status).toBe('available');
        expect(result.cashBalance).toBe(10713);
        expect(result.terminalValue).toBe(11993);
    });
    it('does not use a settlement link that was recorded after the selected historical as-of date', () => {
        const input = performanceFixture();
        input.transactions[0].cashAccountLinkedAt = '2026-04-01T00:00:00.000Z';
        const result = analyzeInvestmentPortfolioPerformance({
            ...input, asOfDate, recordedAt: new Date('2026-04-30T23:59:59.999Z'),
            performanceCalculator: analyzeInvestmentPerformanceMath
        })[0];
        expect(result.status).toBe('unavailable');
        expect(result.reason).toMatch(/not linked to an explicit cash account/i);
    });

    it('reports reconciled cash per cash account so the family view can split cash per real account', () => {
        // Second investment account (a2, ISA) with its own cash
        // account: buy 5 @ 40 on 2026-01-05 (cash -200), valued at 50
        // on 2026-03-31 (market value 250, cost 200, unrealised +50).
        // Its statement closes at 4800 = opening 5000 - the 200
        // purchase, so its reconciled balance is 4800; a1 stays 10513.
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
        const result = analyzeInvestmentPortfolioPerformance({
            ...input,
            asOfDate,
            recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(result.status).toBe('available');
        expect(result.cashBalance).toBe(15313);
        expect(result.holdingsValue).toBe(1530);
        expect(result.terminalValue).toBe(16843);
        expect(result.cashByAccount).toEqual([
            {
                cashAccountId: 'cash-1',
                cashAccountName: 'Broker cash',
                investmentAccountId: 'a1',
                investmentAccountName: 'Brokerage',
                balance: 10513,
            },
            {
                cashAccountId: 'cash-2',
                cashAccountName: 'ISA cash',
                investmentAccountId: 'a2',
                investmentAccountName: 'ISA',
                balance: 4800,
            },
        ]);
        // The per-account balances sum exactly to the currency total:
        // each is a reconciled balance, never an allocation of it.
        expect(result.cashByAccount.reduce((total, entry) => total + entry.balance, 0)).toBe(
            result.cashBalance,
        );
    });

    it('reports one per-account cash balance for a single cash account', () => {
        const result = analyzeInvestmentPortfolioPerformance({
            ...performanceFixture(),
            asOfDate,
            recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(result.status).toBe('available');
        expect(result.cashByAccount).toEqual([
            {
                cashAccountId: 'cash-1',
                cashAccountName: 'Broker cash',
                investmentAccountId: 'a1',
                investmentAccountName: 'Brokerage',
                balance: 10513,
            },
        ]);
    });

    it('carries no per-account cash balances when the currency result is unavailable', () => {
        const input = performanceFixture();
        input.investmentCashStatements = [];
        const result = analyzeInvestmentPortfolioPerformance({
            ...input,
            asOfDate,
            recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(result.status).toBe('unavailable');
        expect(result.cashByAccount).toBeUndefined();
    });
});

describe('investment portfolio mirror corporate actions (Mission 9 C1, S5)', () => {
    // The corporate-action acceptance fixture, hand-computed and
    // shared with the analytics engine: buy 10 @ ₹100, 2-for-1 split,
    // sell 5 @ ₹70, dividend ₹5/share on 15 held, valued at ₹60 ->
    // 15 shares, cost ₹750, realised ₹100, dividend ₹75, market
    // ₹900, unrealised ₹150; net gain ₹325.
    function acceptanceFixture() {
        return {
            accounts: [{ id: 'a1', name: 'Brokerage', institution: 'Example broker', type: 'Brokerage', currency: 'INR' }],
            instruments: [{ id: 'i1', name: 'Example equity', type: 'Equity', currency: 'INR' }],
            transactions: [
                { id: 't1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' },
                { id: 't2', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 350, currency: 'INR' }, quantity: 5, unitPrice: { amount: 70, currency: 'INR' }, date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z' },
            ],
            valuations: [{ instrumentId: 'i1', price: { amount: 60, currency: 'INR' }, asOf: '2026-03-31T00:00:00.000Z', recordedAt: '2026-03-31T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }],
        };
    }
    const split = { instrumentId: 'i1', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' };
    const dividend = { instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' };

    it('matches the analytics engine on the acceptance fixture (mirror parity)', () => {
        expect(analyzeInvestmentPortfolio({ ...acceptanceFixture(), asOfDate, corporateActions: [split, dividend] })[0])
            .toMatchObject({ quantity: 15, openLotCount: 1, costBasis: 750, realizedGain: 100, dividendIncome: 75, marketValue: 900, unrealizedGain: 150, netGain: 325 });
    });

    it('restates a split in whole shares and whole paise, preserving the cost basis', () => {
        // The split restates 10 @ ₹100 to 20 @ ₹50 (cost ₹1,000
        // preserved); the later sale of 5 removes 5 @ ₹50, leaving
        // 15 shares at a ₹750 cost basis with ₹100 realised.
        expect(analyzeInvestmentPortfolio({ ...acceptanceFixture(), asOfDate, corporateActions: [split] })[0])
            .toMatchObject({ quantity: 15, costBasis: 750, realizedGain: 100 });
    });

    it('credits a whole-paise dividend to dividend income', () => {
        // The shared fixture: 8 shares open, ₹5 per share = ₹40,
        // plus the fixture's own ₹25 dividend transaction = ₹65.
        const positions = analyzeInvestmentPortfolio({
            ...fixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        });
        expect(positions[0]).toMatchObject({ quantity: 8, dividendIncome: 65 });
    });

    it('refuses a dividend whose credit is not a whole number of paise', () => {
        // 8.5 shares open (10 bought, 1.5 sold) at 1 paise per share
        // credits 8.5 paise — not whole — so the dividend must fail
        // closed instead of rounding the credit.
        const input = fixture();
        input.transactions = [
            { id: 't1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' },
            { id: 't3', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 225, currency: 'INR' }, quantity: 1.5, unitPrice: { amount: 150, currency: 'INR' }, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' }
        ];
        expect(() => analyzeInvestmentPortfolio({
            ...input, asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 1, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        })).toThrow(/dividend credit for .* leaving a residual of .* paise/i);
    });

    it('refuses a dividend whose per-share amount is not a whole number of paise', () => {
        expect(() => analyzeInvestmentPortfolio({
            ...fixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 2.5, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        })).toThrow(/amountPerShareMinorUnits must be a positive integer number of paise/i);
    });

    it('refuses a split whose restated quantity is not a whole number of shares', () => {
        // 8 shares with a 4-for-3 split restate to 10.666..., which
        // must fail closed rather than rounding a holding.
        expect(() => analyzeInvestmentPortfolio({
            ...fixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'split', ratio: 4 / 3, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        })).toThrow(/cannot be applied: restated quantity .* leaves a residual of .* shares/i);
    });

    it('refuses a split whose restated unit cost is sub-paise (owner-confirmed rule 5B)', () => {
        // 8 shares @ ₹120 (the surviving lot) split 7-for-4: the
        // quantity restates to 14 whole shares, but the unit cost
        // restates to ₹120 / 1.75 = ₹68.5714..., not whole paise.
        expect(() => analyzeInvestmentPortfolio({
            ...fixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'split', ratio: 7 / 4, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        })).toThrow(/cannot be applied: restated unit cost .* leaves a residual of .* paise/i);
    });

    it('refuses duplicate corporate action arguments', () => {
        const action = { instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' };
        expect(() => analyzeInvestmentPortfolio({
            ...fixture(), asOfDate, corporateActions: [action, { ...action }]
        })).toThrow(/duplicates an earlier .* action/i);
    });

    it('names the residual in a split refusal so the operator sees what would be lost', () => {
        expect(() => analyzeInvestmentPortfolio({
            ...fixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'split', ratio: 4 / 3, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' }]
        })).toThrow(/residual of .* shares/i);
    });
});

describe('unmodelled actions and dividend double-count guard (Mission 9, sequence 4)', () => {
    function acceptanceFixture() {
        return {
            accounts: [{ id: 'a1', name: 'Brokerage', institution: 'Example broker', type: 'Brokerage', currency: 'INR' }],
            instruments: [{ id: 'i1', name: 'Example equity', type: 'Equity', currency: 'INR' }],
            transactions: [
                { id: 't1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' },
                { id: 't2', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 350, currency: 'INR' }, quantity: 5, unitPrice: { amount: 70, currency: 'INR' }, date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z' },
            ],
            valuations: [{ instrumentId: 'i1', price: { amount: 60, currency: 'INR' }, asOf: '2026-03-31T00:00:00.000Z', recordedAt: '2026-03-31T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }],
        };
    }
    const split = { instrumentId: 'i1', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z', eventId: 'event-split-1', evidenceId: 'evidence-split-1' };
    const dividend = { instrumentId: 'i1', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z', eventId: 'event-dividend-1', evidenceId: 'evidence-dividend-1' };
    const rightsUnapplied = [{
        eventId: 'event-rights-1', evidenceId: 'evidence-rights-1', instrumentId: 'i1',
        type: 'rights', effectiveAt: '2026-02-10T00:00:00.000Z',
        reason: 'the economics of a rights are not modelled (CORP-006)',
    }];

    it('flags a confirmed rights issue on the position without bricking the projection', () => {
        const positions = analyzeInvestmentPortfolio({
            ...acceptanceFixture(), asOfDate,
            corporateActions: [split, dividend],
            unappliedCorporateActions: rightsUnapplied,
        });
        expect(positions[0]).toMatchObject({ quantity: 15, marketValue: 900, netGain: 325 });
        expect(positions[0].unappliedCorporateActions).toEqual(rightsUnapplied);
        expect(positions[0].possibleDividendDoubleCounts).toEqual([]);
    });

    it('warns when a ledger Dividend transaction duplicates the corporate-action credit', () => {
        const input = acceptanceFixture();
        input.transactions.push({ id: 't-div', accountId: 'a1', instrumentId: 'i1', type: 'Dividend', cashAmount: { amount: 75, currency: 'INR' }, date: '2026-03-20T00:00:00.000Z', recordedAt: '2026-03-20T00:00:00.000Z' });
        const positions = analyzeInvestmentPortfolio({
            ...input, asOfDate, corporateActions: [split, dividend],
        });
        expect(positions[0].dividendIncome).toBe(150);
        expect(positions[0].possibleDividendDoubleCounts).toEqual([{
            eventId: 'event-dividend-1',
            evidenceId: 'evidence-dividend-1',
            transactionId: 't-div',
            amountPaise: 7500,
            corporateActionDate: '2026-03-01T00:00:00.000Z',
            transactionDate: '2026-03-20T00:00:00.000Z',
        }]);
    });

    it('does not warn for a distinct dividend amount', () => {
        const input = acceptanceFixture();
        input.transactions.push({ id: 't-div', accountId: 'a1', instrumentId: 'i1', type: 'Dividend', cashAmount: { amount: 80, currency: 'INR' }, date: '2026-03-20T00:00:00.000Z', recordedAt: '2026-03-20T00:00:00.000Z' });
        const positions = analyzeInvestmentPortfolio({
            ...input, asOfDate, corporateActions: [split, dividend],
        });
        expect(positions[0].possibleDividendDoubleCounts).toEqual([]);
    });

    it('refuses a fractional bonus entitlement instead of rounding it (owner-confirmed rules 2A/5B)', () => {
        expect(() => analyzeInvestmentPortfolio({
            ...acceptanceFixture(), asOfDate,
            corporateActions: [{ instrumentId: 'i1', kind: 'bonus', ratio: 0.15, date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z' }],
        })).toThrow(/fractional bonus entitlement/i);
    });

    it('refuses to park an applicable action as unapplied', () => {
        expect(() => analyzeInvestmentPortfolio({
            ...acceptanceFixture(), asOfDate,
            unappliedCorporateActions: [{ ...rightsUnapplied[0], type: 'split' }],
        })).toThrow(/never parked as unapplied/i);
    });
});

describe('Transfer, Deposit and Withdrawal (Mission 9, S7)', () => {
    it('moves lots between accounts at existing unit costs with no realised gain', () => {
        const input = fixture();
        input.accounts.push({ id: 'a2', name: 'Demat B', institution: 'Example broker', type: 'Brokerage', currency: 'INR' });
        input.transactions = [
            { id: 'b1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1200, currency: 'INR' }, quantity: 10, unitPrice: { amount: 120, currency: 'INR' }, date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' },
            { id: 'b2', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-06T00:00:00.000Z', recordedAt: '2026-01-06T00:00:00.000Z' },
            { id: 'tr1', accountId: 'a1', instrumentId: 'i1', type: 'Transfer', cashAmount: { amount: 0, currency: 'INR' }, quantity: 12, destinationAccountId: 'a2', date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z', provenance: { source: 'manual' } },
            { id: 's1', accountId: 'a2', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 1500, currency: 'INR' }, quantity: 10, unitPrice: { amount: 150, currency: 'INR' }, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ];
        const positions = analyzeInvestmentPortfolio({ ...input, asOfDate });
        const source = positions.find((position) => position.accountId === 'a1');
        const destination = positions.find((position) => position.accountId === 'a2');
        expect(source).toMatchObject({ quantity: 8, costBasis: 800, realizedGain: 0 });
        expect(destination).toMatchObject({ quantity: 2, costBasis: 200, realizedGain: 300 });
    });

    it('treats Deposit and Withdrawal as cash-only funding, never income', () => {
        const input = fixture();
        input.transactions.push(
            { id: 'd1', accountId: 'a1', instrumentId: '', type: 'Deposit', cashAmount: { amount: 50000, currency: 'INR' }, date: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' },
            { id: 'w1', accountId: 'a1', instrumentId: '', type: 'Withdrawal', cashAmount: { amount: -2000, currency: 'INR' }, date: '2026-03-10T00:00:00.000Z', recordedAt: '2026-03-10T00:00:00.000Z' },
        );
        const positions = analyzeInvestmentPortfolio({ ...input, asOfDate });
        expect(positions).toHaveLength(1);
        expect(positions[0]).toMatchObject({ quantity: 8, dividendIncome: 25, interestIncome: 3, realizedGain: 560 });
    });

    it('counts a linked Deposit as an external XIRR flow like a contribution movement', () => {
        const baseline = analyzeInvestmentPortfolioPerformance({
            ...performanceFixture(), asOfDate, recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        const input = performanceFixture();
        // Replace the ExternalContribution movement with an equal
        // Deposit ledger event linked to the same cash account:
        // same cash evidence, same external flow, same XIRR.
        input.investmentCashMovements = input.investmentCashMovements
            .filter((movement) => movement.id !== 'contribution');
        input.transactions.push({
            id: 'deposit-1', accountId: 'a1', instrumentId: '', type: 'Deposit',
            cashAmount: { amount: 1000, currency: 'INR' }, cashAccountId: 'cash-1',
            date: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z',
            provenance: { source: 'manual' },
        });
        const result = analyzeInvestmentPortfolioPerformance({
            ...input, asOfDate, recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(result.status).toBe('available');
        expect(result.cashBalance).toBe(baseline.cashBalance);
        expect(result.cashFlowCount).toBe(baseline.cashFlowCount);
        expect(result.xirr).toBeCloseTo(baseline.xirr, 12);
    });

    it('does not let an unlinked Transfer block XIRR, but an unlinked Deposit does', () => {
        const input = performanceFixture();
        input.accounts.push({ id: 'a2', name: 'Demat B', institution: 'Example broker', type: 'Brokerage', currency: 'INR' });
        input.transactions.push({
            id: 'tr-x', accountId: 'a1', instrumentId: 'i1', type: 'Transfer',
            cashAmount: { amount: 0, currency: 'INR' }, quantity: 2, destinationAccountId: 'a2',
            date: '2026-03-15T00:00:00.000Z', recordedAt: '2026-03-15T00:00:00.000Z',
        });
        const withTransfer = analyzeInvestmentPortfolioPerformance({
            ...input, asOfDate, recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(withTransfer.status).toBe('available');
        input.transactions.push({
            id: 'dep-x', accountId: 'a1', instrumentId: '', type: 'Deposit',
            cashAmount: { amount: 500, currency: 'INR' },
            date: '2026-03-16T00:00:00.000Z', recordedAt: '2026-03-16T00:00:00.000Z',
        });
        const withDeposit = analyzeInvestmentPortfolioPerformance({
            ...input, asOfDate, recordedAt,
            performanceCalculator: analyzeInvestmentPerformanceMath,
        })[0];
        expect(withDeposit.status).toBe('unavailable');
        expect(withDeposit.reason).toMatch(/not linked/);
    });
});

describe('adapter field preservation (QA calc audit)', () => {
    it('passes rights recordDate through so valid rights apply in the portfolio view', () => {
        const input = fixture();
        const result = analyzeInvestmentPortfolio({
            ...input,
            asOfDate,
            corporateActions: [{
                instrumentId: 'i1', kind: 'rights', ratio: 1, accountId: 'a1',
                exercisedQuantity: 2, subscriptionPriceMinorUnits: 5000,
                renouncedQuantity: 6, renouncedProceedsMinorUnits: 600,
                recordDate: '2026-02-15T00:00:00.000Z',
                date: '2026-03-15T00:00:00.000Z',
                recordedAt: '2026-03-15T00:00:00.000Z',
                eventId: 'rights-dash-1',
            }],
        });
        // Record-date holdings: 20 shares (10+10, sale is Mar 1 after
        // record). Entitlement 20; exercise 2 + renounce 6 <= 20.
        // Quantity: 8 open + 2 rights = 10; renunciation 600 paise.
        expect(result[0].quantity).toBe(10);
        expect(result[0].rightsRenunciationProceedsPaise).toBe(600);
    });

    it('passes correctionOfTransactionId through so corrections fold, not trade', () => {
        const input = fixture();
        input.transactions = [
            { id: 'buy-1', accountId: 'a1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z' },
            // Excess-purchase correction: sell 4 @100 linked to buy-1.
            // Folded: basis quantity 6, no disposal/gain. Unfolded it
            // would book a sale of 4 (realised 0 here, quantity 6 too)
            // — use a later sale to distinguish: sell 6 @150 then
            // realised is 6*(150-100)=300 folded.
            { id: 'corr-1', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 400, currency: 'INR' }, quantity: 4, unitPrice: { amount: 100, currency: 'INR' }, date: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z', correctionOfTransactionId: 'buy-1', provenance: { source: 'reconciliation-proposal', sourceId: 'prop-1' } },
            { id: 'sell-1', accountId: 'a1', instrumentId: 'i1', type: 'Sale', cashAmount: { amount: 900, currency: 'INR' }, quantity: 6, unitPrice: { amount: 150, currency: 'INR' }, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ];
        const result = analyzeInvestmentPortfolio({ ...input, asOfDate });
        expect(result[0].quantity).toBe(0);
        expect(result[0].realizedGain).toBe(300);
    });
});
