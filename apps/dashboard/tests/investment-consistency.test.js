import { describe, expect, it } from 'vitest';
import { analyzeInvestmentPortfolio } from '../investment-portfolio.js';
import { analyzeInvestmentLedger } from '@pfo/analytics';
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
import { Identifier } from '@pfo/core';

/**
 * Dashboard FIFO vs ledger-analysis FIFO (Mission 8, Agent E).
 *
 * The dashboard renders from plain JSON (localStorage) while the ledger
 * analysis consumes model instances, so the two engines are fed the same
 * economics in their own shapes and must agree exactly — quantity, cost
 * basis, realised/unrealised gains, income, fees and taxes — including
 * after splits and bonuses, and including same-day transactions ordered
 * by recordedAt. Amounts are rupees (major units) on both sides.
 *
 * Known, documented difference (not a test failure): the dashboard
 * projection reports raw amounts and never converts to paise; the
 * fail-closed whole-paise check lives in the portfolio snapshot and the
 * consolidated server route, which reject a sub-paise cost basis rather
 * than rounding it. See InvestmentDataConsistency.test.ts.
 */

const AS_OF = new Date('2026-11-30T00:00:00.000Z');

function spec() {
    return {
        accounts: [
            { id: 'a1', name: 'Brokerage', type: 'Brokerage', currency: 'INR' },
            { id: 'a2', name: 'Mutual Fund', type: 'MutualFund', currency: 'INR' },
            { id: 'a3', name: 'Child Brokerage', type: 'Brokerage', currency: 'INR' },
        ],
        instruments: [
            { id: 'INFY', name: 'Infosys', type: 'Equity', currency: 'INR' },
            { id: 'HDFC-FLEXI', name: 'HDFC Flexi Cap', type: 'MutualFund', currency: 'INR' },
            { id: 'GOI-BOND', name: 'GOI Bond', type: 'Bond', currency: 'INR' },
            { id: 'RELIANCE', name: 'Reliance Industries', type: 'Equity', currency: 'INR' },
        ],
        transactions: [
            { id: 'tx-1', accountId: 'a1', instrumentId: 'INFY', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-2', accountId: 'a1', instrumentId: 'INFY', type: 'Fee', cash: -10, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-3', accountId: 'a1', instrumentId: 'INFY', type: 'Tax', cash: -5, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-4', accountId: 'a2', instrumentId: 'HDFC-FLEXI', type: 'Purchase', cash: -6000, quantity: 120, unitPrice: 50, date: '2026-02-01T00:00:00.000Z' },
            { id: 'tx-5', accountId: 'a1', instrumentId: 'GOI-BOND', type: 'Purchase', cash: -500, quantity: 5, unitPrice: 100, date: '2026-03-01T00:00:00.000Z' },
            { id: 'tx-6', accountId: 'a1', instrumentId: 'INFY', type: 'Dividend', cash: 30, date: '2026-04-15T00:00:00.000Z' },
            { id: 'tx-7', accountId: 'a1', instrumentId: 'GOI-BOND', type: 'Interest', cash: 30, date: '2026-06-30T00:00:00.000Z' },
            { id: 'tx-8', accountId: 'a2', instrumentId: 'HDFC-FLEXI', type: 'Sale', cash: 1200, quantity: 20, unitPrice: 60, date: '2026-09-01T00:00:00.000Z' },
            { id: 'tx-9', accountId: 'a1', instrumentId: 'INFY', type: 'Dividend', cash: 20, date: '2026-10-15T00:00:00.000Z' },
            { id: 'tx-10', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 20, unitPrice: 50, date: '2026-02-01T00:00:00.000Z' },
        ],
        valuations: [
            { instrumentId: 'INFY', price: 120 },
            { instrumentId: 'HDFC-FLEXI', price: 60 },
            { instrumentId: 'GOI-BOND', price: 104 },
            { instrumentId: 'RELIANCE', price: 60 },
        ],
    };
}

function toDashboardInput(input) {
    return {
        accounts: input.accounts,
        instruments: input.instruments,
        transactions: input.transactions.map((item) => ({
            id: item.id,
            accountId: item.accountId,
            instrumentId: item.instrumentId,
            type: item.type,
            cashAmount: { amount: item.cash, currency: 'INR' },
            ...(item.quantity === undefined ? {} : { quantity: item.quantity }),
            ...(item.unitPrice === undefined
                ? {}
                : { unitPrice: { amount: item.unitPrice, currency: 'INR' } }),
            date: item.date,
            recordedAt: item.recordedAt ?? item.date,
        })),
        valuations: input.valuations.map((item) => ({
            instrumentId: item.instrumentId,
            price: { amount: item.price, currency: 'INR' },
            asOf: '2026-11-30T00:00:00.000Z',
            recordedAt: '2026-11-30T00:00:00.000Z',
            sourceType: 'manual',
            sourceName: 'User-entered valuation',
        })),
        asOfDate: AS_OF,
    };
}

function toAnalyticsInput(input) {
    const accountType = (type) =>
        type === 'MutualFund' ? InvestmentAccountType.MutualFund : InvestmentAccountType.Brokerage;
    return {
        accounts: input.accounts.map(
            (item) =>
                new InvestmentAccount(
                    Identifier.create(item.id),
                    item.name,
                    accountType(item.type),
                    Currency.INR,
                    'Example institution',
                ),
        ),
        instruments: input.instruments.map(
            (item) =>
                new InvestmentInstrument(
                    Identifier.create(item.id),
                    item.name,
                    InvestmentType[item.type],
                    Currency.INR,
                    { symbol: item.id },
                ),
        ),
        transactions: input.transactions.map(
            (item) =>
                new InvestmentTransaction({
                    id: Identifier.create(item.id),
                    accountId: item.accountId,
                    instrumentId: item.instrumentId,
                    type: InvestmentTransactionType[item.type],
                    date: new Date(item.date),
                    recordedAt: new Date(item.recordedAt ?? item.date),
                    cashAmount: new Money(item.cash, Currency.INR),
                    ...(item.quantity === undefined ? {} : { quantity: item.quantity }),
                    ...(item.unitPrice === undefined
                        ? {}
                        : { unitPrice: new Money(item.unitPrice, Currency.INR) }),
                }),
        ),
        valuations: input.valuations.map((item) => ({
            instrumentId: item.instrumentId,
            price: new Money(item.price, Currency.INR),
            asOf: new Date('2026-11-30T00:00:00.000Z'),
            recordedAt: new Date('2026-11-30T00:00:00.000Z'),
            sourceType: 'manual',
            sourceName: 'User-entered valuation',
        })),
        asOfDate: AS_OF,
    };
}

function compareEngines(input, corporateActions) {
    const dashboard = analyzeInvestmentPortfolio({
        ...toDashboardInput(input),
        ...(corporateActions === undefined ? {} : { corporateActions }),
    });
    // The ledger analysis takes model actions with Date instances; the
    // dashboard takes the same actions as plain JSON with string dates.
    const analyticsActions =
        corporateActions === undefined
            ? undefined
            : corporateActions.map((action) => ({
                  ...action,
                  date: new Date(action.date),
                  recordedAt: new Date(action.recordedAt),
              }));
    const analytics = analyzeInvestmentLedger({
        ...toAnalyticsInput(input),
        ...(analyticsActions === undefined ? {} : { corporateActions: analyticsActions }),
    });
    expect(dashboard).toHaveLength(analytics.length);
    const dashboardByKey = Object.fromEntries(
        dashboard.map((position) => [`${position.accountId}::${position.instrumentId}`, position]),
    );
    for (const position of analytics) {
        const other = dashboardByKey[`${position.accountId}::${position.instrumentId}`];
        expect(other).toBeDefined();
        expect(other.quantity).toBe(position.quantity);
        expect(other.openLotCount).toBe(position.openLotCount);
        expect(other.costBasis).toBe(position.costBasis.amount);
        expect(other.realizedGain).toBe(position.realizedGain.amount);
        expect(other.marketValue).toBe(position.marketValue?.amount ?? null);
        expect(other.unrealizedGain).toBe(position.unrealizedGain?.amount ?? null);
        expect(other.dividendIncome).toBe(position.dividendIncome.amount);
        expect(other.interestIncome).toBe(position.interestIncome.amount);
        expect(other.fees).toBe(position.fees.amount);
        expect(other.taxes).toBe(position.taxes.amount);
        expect(other.marketPrice).toBe(position.marketPrice?.amount ?? null);
        expect(other.netGain).toBe(
            position.unrealizedGain === null
                ? null
                : position.realizedGain.amount +
                      position.unrealizedGain.amount +
                      position.dividendIncome.amount +
                      position.interestIncome.amount -
                      position.fees.amount -
                      position.taxes.amount,
        );
    }
    return { dashboard, analytics };
}

describe('dashboard FIFO vs ledger-analysis FIFO', () => {
    it('agrees exactly on the household lifecycle: buys, sale, dividends, interest, fees, taxes', () => {
        const { dashboard } = compareEngines(spec());
        const byKey = Object.fromEntries(
            dashboard.map((position) => [`${position.accountId}::${position.instrumentId}`, position]),
        );
        // Hand-computed: INFY 10 @ ₹100 → ₹1,000 cost, ₹1,200 value;
        // HDFC 100 @ ₹50 → ₹5,000 cost, ₹6,000 value, ₹200 realised;
        // GOI 5 @ ₹100 → ₹500 cost, ₹520 value; RELIANCE 20 @ ₹50 → ₹1,000/₹1,200.
        expect(byKey['a1::INFY']).toMatchObject({
            quantity: 10, costBasis: 1000, marketValue: 1200, unrealizedGain: 200,
            realizedGain: 0, dividendIncome: 50, fees: 10, taxes: 5, netGain: 235,
        });
        expect(byKey['a2::HDFC-FLEXI']).toMatchObject({
            quantity: 100, costBasis: 5000, marketValue: 6000, unrealizedGain: 1000,
            realizedGain: 200, netGain: 1200,
        });
        expect(byKey['a1::GOI-BOND']).toMatchObject({
            quantity: 5, costBasis: 500, marketValue: 520, unrealizedGain: 20,
            interestIncome: 30, netGain: 50,
        });
        expect(byKey['a3::RELIANCE']).toMatchObject({
            quantity: 20, costBasis: 1000, marketValue: 1200, unrealizedGain: 200, netGain: 200,
        });
    });

    it('agrees exactly after a split and a sale at the split-adjusted cost', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-s1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-s2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', cash: 350, quantity: 5, unitPrice: 70, date: '2026-03-01T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const actions = [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        ];
        const { dashboard } = compareEngines(input, actions);
        // 10 @ ₹100 → 20 @ ₹50; sell 5 @ ₹70: realised ₹100; 15 left @ ₹50.
        expect(dashboard[0]).toMatchObject({
            quantity: 15, openLotCount: 1, costBasis: 750, realizedGain: 100,
            marketValue: 900, unrealizedGain: 150, netGain: 250,
        });
    });

    it('agrees exactly after a bonus that adds a zero-cost lot', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-b1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-b2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', cash: 700, quantity: 10, unitPrice: 70, date: '2026-03-01T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const actions = [
            { instrumentId: 'RELIANCE', kind: 'bonus', ratio: 1, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        ];
        const { dashboard } = compareEngines(input, actions);
        // 10 + 10 bonus; FIFO sells the original lot: realised −₹300;
        // 10 bonus units remain at ₹0 cost, value ₹600.
        expect(dashboard[0]).toMatchObject({
            quantity: 10, openLotCount: 1, costBasis: 0, realizedGain: -300,
            marketValue: 600, unrealizedGain: 600, netGain: 300,
        });
    });

    it('treats a post-as-of action and an action on an exited position as no-ops, in both engines', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-n1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-n2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', cash: 1000, quantity: 10, unitPrice: 100, date: '2026-02-01T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const actions = [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-12-15T00:00:00.000Z', recordedAt: '2026-12-15T00:00:00.000Z' },
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ];
        const { dashboard } = compareEngines(input, actions);
        expect(dashboard[0]).toMatchObject({ quantity: 0, costBasis: 0, realizedGain: 0 });
    });

    it('rejects an unknown-instrument action and a non-positive ratio', () => {
        const input = spec();
        expect(() =>
            analyzeInvestmentPortfolio({
                ...toDashboardInput(input),
                corporateActions: [
                    { instrumentId: 'UNKNOWN', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
                ],
            }),
        ).toThrow(/unknown instrument/i);
        expect(() =>
            analyzeInvestmentPortfolio({
                ...toDashboardInput(input),
                corporateActions: [
                    { instrumentId: 'INFY', kind: 'split', ratio: 0, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
                ],
            }),
        ).toThrow(/ratio must be positive/i);
        expect(() =>
            analyzeInvestmentPortfolio({
                ...toDashboardInput(input),
                corporateActions: [
                    { instrumentId: 'INFY', kind: 'rights', ratio: 1, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
                ],
            }),
        ).toThrow(/kind must be split or bonus/i);
    });

    it('orders same-day transactions by recordedAt in both engines, not by input order', () => {
        const input = spec();
        input.transactions = [
            // Input order puts the ₹100 lot first, but it was recorded later.
            { id: 'tx-d1', accountId: 'a1', instrumentId: 'INFY', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T10:00:00.000Z' },
            { id: 'tx-d2', accountId: 'a1', instrumentId: 'INFY', type: 'Purchase', cash: -1200, quantity: 10, unitPrice: 120, date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T09:00:00.000Z' },
            { id: 'tx-d3', accountId: 'a1', instrumentId: 'INFY', type: 'Sale', cash: 1500, quantity: 10, unitPrice: 150, date: '2026-02-01T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'INFY', price: 160 }];
        const { dashboard } = compareEngines(input);
        // FIFO consumes the earlier-recorded ₹120 lot: realised ₹300,
        // remaining 10 @ ₹100 = ₹1,000 cost, ₹1,600 value.
        expect(dashboard[0]).toMatchObject({
            quantity: 10, costBasis: 1000, realizedGain: 300, marketValue: 1600, unrealizedGain: 600,
        });
    });
});
