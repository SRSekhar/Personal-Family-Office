import { describe, expect, it } from 'vitest';
import { analyzeInvestmentPortfolio } from '../investment-portfolio.js';
import { buildPortfolioSnapshotInput } from '../investment-portfolio-snapshot.js';
import {
    createStoredCorporateAction,
    partitionStoredCorporateActionsForPortfolio,
    transitionStoredCorporateAction,
} from '../investment-corporate-actions.js';
import { analyzeInvestmentLedger } from '@pfo/analytics';
import {
    assetClassForInvestmentType,
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    ManualAssetHolding,
    Money,
    normalizeManualAssetClass,
    parseAssetClass,
} from '@pfo/models';
import { Identifier } from '@pfo/core';

/**
 * Dashboard FIFO vs ledger-analysis FIFO (Mission 8, Agent E).
 *
 * The dashboard renders from plain JSON (localStorage) while the ledger
 * analysis consumes model instances, so the two engines are fed the same
 * economics in their own shapes and must agree exactly — quantity, cost
 * basis, realised/unrealised gains, income, fees and taxes — including
 * after splits, bonuses and dividends, and including same-day
 * transactions ordered by recordedAt. Amounts are rupees (major units)
 * on both sides.
 *
 * Both engines enforce the same fail-closed corporate-action rules
 * (Mission 9, S5): two-phase check-then-apply, whole shares and whole
 * paise for splits, whole-paise dividend credits, exact-duplicate
 * refusal, and field exclusivity by kind. A refused action throws in
 * both engines with the residual named; nothing is rounded, dropped
 * or partially applied. See InvestmentDataConsistency.test.ts.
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
        ).toThrow(/ratio must be a positive finite number/i);
        expect(() =>
            analyzeInvestmentPortfolio({
                ...toDashboardInput(input),
                corporateActions: [
                    { instrumentId: 'INFY', kind: 'rights', ratio: 1, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
                ],
            }),
        ).toThrow(/kind must be 'split', 'bonus' or 'dividend'/i);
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

    it('agrees exactly on the acceptance fixture: split, sale and dividend (Mission 9, C1)', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-a1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-a2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', cash: 350, quantity: 5, unitPrice: 70, date: '2026-02-15T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const actions = [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
            { instrumentId: 'RELIANCE', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ];
        const { dashboard } = compareEngines(input, actions);
        // Hand-computed, recomputed from the fixture: 10 @ ₹100 → 20 @ ₹50;
        // sell 5 @ ₹70: realised ₹100; 15 left @ ₹50, cost ₹750; dividend
        // 15 × ₹5 = ₹75; value 15 × ₹60 = ₹900, unrealised ₹150; net
        // ₹100 + ₹150 + ₹75 = ₹325.
        expect(dashboard[0]).toMatchObject({
            quantity: 15, openLotCount: 1, costBasis: 750, realizedGain: 100,
            dividendIncome: 75, marketValue: 900, unrealizedGain: 150, netGain: 325,
        });
    });

    it('refuses a non-representable split in both engines, naming the residual', () => {
        // 1 share, 3-for-2 split: the restated quantity is 1.5 shares.
        const quantityInput = spec();
        quantityInput.transactions = [
            { id: 'tx-q1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -100, quantity: 1, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
        ];
        quantityInput.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        expectRefusalInBothEngines(quantityInput, [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 1.5, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        ], /restated quantity 1.5 shares leaves a residual of -0.5 shares/);
        // 1 share @ ₹10, 3-for-1 split: the restated unit cost is
        // 333.33… paise, not a whole number of paise.
        const paiseInput = spec();
        paiseInput.transactions = [
            { id: 'tx-p1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -10, quantity: 1, unitPrice: 10, date: '2026-01-05T00:00:00.000Z' },
        ];
        paiseInput.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        expectRefusalInBothEngines(paiseInput, [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 3, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        ], /restated unit cost ₹3.33 leaves a residual of .* paise/);
    });

    it('refuses a fractional-paise dividend credit in both engines', () => {
        // 0.5 shares × 101 paise per share = 50.5 paise.
        const input = spec();
        input.transactions = [
            { id: 'tx-f1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -50, quantity: 0.5, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        expectRefusalInBothEngines(input, [
            { instrumentId: 'RELIANCE', kind: 'dividend', amountPerShareMinorUnits: 101, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ], /dividend credit for 0.5 shares at 101 paise per share is 50.5 paise, leaving a residual of -0.5 paise/);
    });

    it('refuses an exact-duplicate corporate action in both engines', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-u1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const action = { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' };
        expectRefusalInBothEngines(input, [action, { ...action }], /duplicates an earlier split action/);
    });

    it('rejects mis-shaped corporate actions in both engines', () => {
        const input = spec();
        input.transactions = [
            { id: 'tx-v1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        expectRefusalInBothEngines(input, [
            { instrumentId: 'RELIANCE', kind: 'dividend', ratio: 2, amountPerShareMinorUnits: 500, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ], /of kind dividend must not carry ratio/);
        expectRefusalInBothEngines(input, [
            { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, amountPerShareMinorUnits: 500, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        ], /of kind split must not carry amountPerShareMinorUnits/);
        expectRefusalInBothEngines(input, [
            { instrumentId: 'RELIANCE', kind: 'dividend', amountPerShareMinorUnits: 50.5, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
        ], /amountPerShareMinorUnits must be a positive integer number of paise/);
    });

    it('feeds resolved stored evidence into the delegated engine unchanged (Mission 9, C1)', () => {
        // The full dashboard path: stored records → resolver →
        // delegated analytics engine. The resolver emits canonical
        // ISO-string dates; the adapter also accepts Date instances
        // (sequence 6/7 delegation), but an invalid date is refused.
        const split = transitionStoredCorporateAction(createStoredCorporateAction({
            id: 'evidence-split-acceptance', eventId: 'event-split-acceptance', instrumentId: 'RELIANCE', type: 'split',
            effectiveAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-16T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'nse-circular-2026-0115', factor: 2, by: 'test-operator',
        }), { to: 'valid', by: 'test-operator', at: '2026-01-17T00:00:00.000Z' });
        const dividend = transitionStoredCorporateAction(createStoredCorporateAction({
            id: 'evidence-dividend-acceptance', eventId: 'event-dividend-acceptance', instrumentId: 'RELIANCE', type: 'dividend',
            effectiveAt: '2026-03-01T00:00:00.000Z', availableAt: '2026-02-20T00:00:00.000Z', recordedAt: '2026-02-21T00:00:00.000Z',
            sourceKind: 'provider', sourceEvidenceId: 'provider-feed-2026-0220', amountPerShareMinorUnits: 500, by: 'test-operator',
        }), { to: 'valid', by: 'test-operator', at: '2026-02-22T00:00:00.000Z' });
        const { actions } = partitionStoredCorporateActionsForPortfolio([split, dividend], '2026-11-30T00:00:00.000Z');
        expect(actions).toHaveLength(2);
        expect(typeof actions[0].date).toBe('string');
        expect(typeof actions[0].recordedAt).toBe('string');
        const input = spec();
        input.transactions = [
            { id: 'tx-a1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', cash: -1000, quantity: 10, unitPrice: 100, date: '2026-01-05T00:00:00.000Z' },
            { id: 'tx-a2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', cash: 350, quantity: 5, unitPrice: 70, date: '2026-02-15T00:00:00.000Z' },
        ];
        input.valuations = [{ instrumentId: 'RELIANCE', price: 60 }];
        const { dashboard } = compareEngines(input, actions);
        expect(dashboard[0]).toMatchObject({
            quantity: 15, openLotCount: 1, costBasis: 750, realizedGain: 100,
            dividendIncome: 75, marketValue: 900, unrealizedGain: 150, netGain: 325,
        });
        expect(analyzeInvestmentPortfolio({
            ...toDashboardInput(input),
            corporateActions: [{ ...actions[0], date: new Date(actions[0].date) }],
        })[0]).toMatchObject({ quantity: 15, costBasis: 750 });
        expect(() =>
            analyzeInvestmentPortfolio({
                ...toDashboardInput(input),
                corporateActions: [{ ...actions[0], date: 'not-a-date' }],
            }),
        ).toThrow(/must be valid/);
    });
});

/**
 * Runs one analysis in each engine and expects both to refuse with the
 * same residual or validation message. The dashboard runs first so a
 * mirror-only acceptance is caught before the canonical engine runs.
 */
function expectRefusalInBothEngines(input, corporateActions, pattern) {
    expect(() =>
        analyzeInvestmentPortfolio({ ...toDashboardInput(input), corporateActions }),
    ).toThrow(pattern);
    const analyticsActions = corporateActions.map((action) => ({
        ...action,
        date: new Date(action.date),
        recordedAt: new Date(action.recordedAt),
    }));
    expect(() =>
        analyzeInvestmentLedger({ ...toAnalyticsInput(input), corporateActions: analyticsActions }),
    ).toThrow(pattern);
}

describe('portfolio snapshot agrees with the canonical engine on corporate actions (Mission 9, C1)', () => {
    const taxonomy = { assetClassForInvestmentType, parseAssetClass, normalizeManualAssetClass };
    const models = { Identifier, Money, Currency, FamilyMember, FamilyInstitution, FamilyAccount, ManualAssetHolding, InvestmentAccountType };

    function snapshotData(corporateActions) {
        return {
            currency: 'INR',
            asOf: new Date('2026-11-30T00:00:00.000Z'),
            ledger: {
                investmentAccounts: [{ id: 'a3', name: 'Brokerage', type: 'Brokerage', currency: 'INR', institution: 'Example Broker' }],
                investmentInstruments: [{ id: 'RELIANCE', name: 'Reliance Industries', type: 'Equity', currency: 'INR' }],
                investmentTransactions: [
                    { id: 'tx-a1', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Purchase', date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' } },
                    { id: 'tx-a2', accountId: 'a3', instrumentId: 'RELIANCE', type: 'Sale', date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z', cashAmount: { amount: 350, currency: 'INR' }, quantity: 5, unitPrice: { amount: 70, currency: 'INR' } },
                ],
                investmentValuations: [{ instrumentId: 'RELIANCE', price: { amount: 60, currency: 'INR' }, asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered valuation' }],
            },
            registry: {
                familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
                familyInstitutions: [{ id: 'i1', name: 'Example Broker', kind: 'broker' }],
                familyAccounts: [{ id: 'a3', name: 'Brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false }],
                familyManualHoldings: [],
                familyLiabilities: [],
            },
            cashLedger: { investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [] },
            classifications: [],
            // Mission 9 (workstream D): the snapshot joins ledger accounts
            // to family accounts only through an explicit link, never by
            // id equality, so the fixture links ledger account a3 to the
            // family account explicitly.
            links: [{
                id: '11111111-1111-4111-8111-111111111111',
                familyAccountId: 'a3',
                investmentAccountId: 'a3',
                linkedAt: '2026-12-06T11:30:00.000Z',
                linkedBy: 'Sekhar',
                status: 'linked',
                history: [{ at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' }],
            }],
            ...(corporateActions === undefined ? {} : { corporateActions }),
        };
    }

    const acceptanceActions = [
        { instrumentId: 'RELIANCE', kind: 'split', ratio: 2, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
        { instrumentId: 'RELIANCE', kind: 'dividend', amountPerShareMinorUnits: 500, date: '2026-03-01T00:00:00.000Z', recordedAt: '2026-03-01T00:00:00.000Z' },
    ];

    it('applies resolved split and dividend actions to snapshot positions', () => {
        const { input, excluded } = buildPortfolioSnapshotInput(snapshotData(acceptanceActions), taxonomy, models);
        expect(excluded).toEqual([]);
        expect(input.positions).toHaveLength(1);
        expect(input.positions[0].quantity).toBe(15);
        expect(input.positions[0].costBasis.amount).toBe(750);
        expect(input.positions[0].dividendIncome.amount).toBe(75);
    });

    it('leaves positions unadjusted when no corporate actions resolve', () => {
        const { input } = buildPortfolioSnapshotInput(snapshotData(), taxonomy, models);
        expect(input.positions).toHaveLength(1);
        expect(input.positions[0].quantity).toBe(5);
        expect(input.positions[0].costBasis.amount).toBe(500);
        expect(input.positions[0].dividendIncome.amount).toBe(0);
    });

    it('fails the build closed on a refused action instead of applying it', () => {
        expect(() =>
            buildPortfolioSnapshotInput(snapshotData([
                { instrumentId: 'RELIANCE', kind: 'split', ratio: 3, date: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z' },
            ]), taxonomy, models),
        ).toThrow(/leaves a residual of .* paise/);
    });
});
