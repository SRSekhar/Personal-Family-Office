import { describe, expect, it } from 'vitest';
import { Identifier } from '@pfo/core';
import {
    createStoredCorporateAction,
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
    transitionStoredCorporateAction,
    type StoredCorporateAction
} from '@pfo/models';

import {
    analyzeInvestmentLedger,
    resolveStoredCorporateActionsForAnalysis,
    storedCorporateActionToLedgerAction,
    type InvestmentCorporateAction,
    type InvestmentValuationObservation
} from '../src/InvestmentLedgerAnalysis.js';

function setup(): { account: InvestmentAccount; instrument: InvestmentInstrument; accountId: string; instrumentId: string } {
    const accountId = Identifier.create();
    const instrumentId = Identifier.create();
    const account = new InvestmentAccount(
        accountId,
        'Brokerage',
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Example Broker'
    );
    const instrument = new InvestmentInstrument(
        instrumentId,
        'Example Equity',
        InvestmentType.Equity,
        Currency.INR,
        { symbol: 'EXAMPLE', exchange: 'NSE' }
    );
    return {
        account,
        instrument,
        accountId: accountId.toString(),
        instrumentId: instrumentId.toString()
    };
}

function transaction(
    ids: ReturnType<typeof setup>,
    type: InvestmentTransactionType,
    date: string,
    cash: number,
    quantity?: number,
    unitPrice?: number
): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(),
        accountId: ids.accountId,
        instrumentId: ids.instrumentId,
        type,
        date: new Date(date),
        recordedAt: new Date(date),
        cashAmount: new Money(cash, Currency.INR),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPrice === undefined ? {} : { unitPrice: new Money(unitPrice, Currency.INR) })
    });
}

function valuation(
    instrumentId: string,
    price: number,
    asOf: string,
    recordedAt = asOf
): InvestmentValuationObservation {
    return {
        instrumentId,
        price: new Money(price, Currency.INR),
        asOf: new Date(asOf),
        recordedAt: new Date(recordedAt),
        sourceType: 'manual',
        sourceName: 'User-entered valuation'
    };
}

describe('analyzeInvestmentLedger', () => {
    it('projects FIFO holdings, realised and unrealised gains, income and expenses', () => {
        const ids = setup();
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -1_000, 10, 100),
                transaction(ids, InvestmentTransactionType.Purchase, '2025-02-01T00:00:00.000Z', -1_200, 10, 120),
                transaction(ids, InvestmentTransactionType.Sale, '2025-03-01T00:00:00.000Z', 1_800, 12, 150),
                transaction(ids, InvestmentTransactionType.Dividend, '2025-03-05T00:00:00.000Z', 25),
                transaction(ids, InvestmentTransactionType.Interest, '2025-03-06T00:00:00.000Z', 3),
                transaction(ids, InvestmentTransactionType.Fee, '2025-03-07T00:00:00.000Z', -10),
                transaction(ids, InvestmentTransactionType.Tax, '2025-03-08T00:00:00.000Z', -5)
            ],
            valuations: [valuation(ids.instrumentId, 160, '2025-03-31T00:00:00.000Z')],
            asOfDate: new Date('2025-03-31T00:00:00.000Z')
        });

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            quantity: 8,
            openLotCount: 1,
            valuationSource: 'User-entered valuation',
            valuationSourceType: 'manual'
        });
        expect(result[0]?.costBasis.amount).toBe(960);
        expect(result[0]?.realizedGain.amount).toBe(560);
        expect(result[0]?.marketValue?.amount).toBe(1_280);
        expect(result[0]?.unrealizedGain?.amount).toBe(320);
        expect(result[0]?.dividendIncome.amount).toBe(25);
        expect(result[0]?.interestIncome.amount).toBe(3);
        expect(result[0]?.fees.amount).toBe(10);
        expect(result[0]?.taxes.amount).toBe(5);
    });

    it('uses the latest valuation available at the requested as-of date', () => {
        const ids = setup();
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -1_000, 10, 100)
            ],
            valuations: [
                valuation(ids.instrumentId, 110, '2025-02-01T00:00:00.000Z'),
                valuation(ids.instrumentId, 120, '2025-03-01T00:00:00.000Z'),
                valuation(ids.instrumentId, 999, '2025-04-01T00:00:00.000Z')
            ],
            asOfDate: new Date('2025-03-15T00:00:00.000Z')
        });

        expect(result[0]?.marketPrice?.amount).toBe(120);
        expect(result[0]?.valuationAsOf).toBe('2025-03-01T00:00:00.000Z');
    });

    it('does not invent market value when no valuation exists', () => {
        const ids = setup();
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -1_000, 10, 100)
            ],
            valuations: [],
            asOfDate: new Date('2025-02-01T00:00:00.000Z')
        });

        expect(result[0]?.marketPrice).toBeNull();
        expect(result[0]?.marketValue).toBeNull();
        expect(result[0]?.unrealizedGain).toBeNull();
    });

    it('excludes transactions after the requested as-of date', () => {
        const ids = setup();
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -1_000, 10, 100),
                transaction(ids, InvestmentTransactionType.Purchase, '2025-04-01T00:00:00.000Z', -500, 5, 100)
            ],
            valuations: [],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        });

        expect(result[0]?.quantity).toBe(10);
    });

    it('does not use transactions or backfilled valuations recorded after the as-of date', () => {
        const ids = setup();
        const backfilledPurchase = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Purchase,
            date: new Date('2025-01-01T00:00:00.000Z'),
            recordedAt: new Date('2025-04-01T00:00:00.000Z'),
            quantity: 1,
            unitPrice: new Money(100),
            cashAmount: new Money(-100)
        });
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [backfilledPurchase],
            valuations: [valuation(ids.instrumentId, 150, '2025-02-01T00:00:00.000Z', '2025-04-01T00:00:00.000Z')],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        });

        expect(result).toHaveLength(0);
    });

    it('rejects a sale that exceeds the available FIFO quantity', () => {
        const ids = setup();
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100),
                transaction(ids, InvestmentTransactionType.Sale, '2025-02-01T00:00:00.000Z', 200, 2, 100)
            ],
            valuations: [],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        })).toThrow('sale quantity exceeds the available FIFO position');
    });

    it('rejects unknown accounts, instruments, duplicate transaction IDs and mixed currencies', () => {
        const ids = setup();
        const purchase = transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100);
        expect(() => analyzeInvestmentLedger({
            accounts: [],
            instruments: [ids.instrument],
            transactions: [purchase],
            valuations: [],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        })).toThrow('unknown account');

        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [purchase, purchase],
            valuations: [],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        })).toThrow('duplicate transaction IDs');

        const usdAccount = new InvestmentAccount(
            Identifier.create(),
            'USD Account',
            InvestmentAccountType.Brokerage,
            Currency.USD,
            'Foreign Broker'
        );
        const usdPurchase = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: usdAccount.id.toString(),
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Purchase,
            date: new Date('2025-01-01T00:00:00.000Z'),
            recordedAt: new Date('2025-01-01T00:00:00.000Z'),
            quantity: 1,
            unitPrice: new Money(100, Currency.INR),
            cashAmount: new Money(-100, Currency.INR)
        });
        expect(() => analyzeInvestmentLedger({
            accounts: [usdAccount],
            instruments: [ids.instrument],
            transactions: [usdPurchase],
            valuations: [],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        })).toThrow('currencies must match');
    });

    it('rejects invalid valuation provenance and a future valuation is unavailable', () => {
        const ids = setup();
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100)
            ],
            valuations: [{
                ...valuation(ids.instrumentId, 100, '2025-02-01T00:00:00.000Z'),
                sourceName: ' '
            }],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        })).toThrow('source name cannot be empty');

        const futureOnly = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100)
            ],
            valuations: [valuation(ids.instrumentId, 200, '2025-04-01T00:00:00.000Z')],
            asOfDate: new Date('2025-03-01T00:00:00.000Z')
        });
        expect(futureOnly[0]?.marketValue).toBeNull();
    });
});

describe('analyzeInvestmentLedger corporate actions', () => {
    // All amounts are rupees (major units). Buy 10 @ ₹100 = cost ₹1,000.
    function splitFixture(): { ids: ReturnType<typeof setup>; buy: InvestmentTransaction } {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        return { ids, buy };
    }
    function splitAction(ids: ReturnType<typeof setup>, date: string, ratio: number): InvestmentCorporateAction {
        return {
            instrumentId: ids.instrumentId,
            kind: 'split' as const,
            ratio,
            date: new Date(date),
            recordedAt: new Date(date),
        };
    }
    function bonusAction(ids: ReturnType<typeof setup>, date: string, ratio: number): InvestmentCorporateAction {
        return {
            instrumentId: ids.instrumentId,
            kind: 'bonus' as const,
            ratio,
            date: new Date(date),
            recordedAt: new Date(date),
        };
    }
    function atSixty(ids: ReturnType<typeof setup>): InvestmentValuationObservation {
        return valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z');
    }

    it('scales open lots on a split and preserves the cost basis', () => {
        const { ids, buy } = splitFixture();
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy],
            valuations: [atSixty(ids)],
            corporateActions: [splitAction(ids, '2026-02-01T00:00:00.000Z', 2)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions).toHaveLength(1);
        // 10 @ ₹100 -> 20 @ ₹50; cost stays ₹1,000; value 20 × ₹60 = ₹1,200.
        expect(positions[0]?.quantity).toBe(20);
        expect(positions[0]?.openLotCount).toBe(1);
        expect(positions[0]?.costBasis.amount).toBe(1000);
        expect(positions[0]?.marketValue?.amount).toBe(1200);
        expect(positions[0]?.unrealizedGain?.amount).toBe(200);
    });

    it('realises the gain on a sale after a split at the split-adjusted cost', () => {
        const { ids, buy } = splitFixture();
        const sell = transaction(ids, InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 350, 5, 70);
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, sell],
            valuations: [atSixty(ids)],
            corporateActions: [splitAction(ids, '2026-02-01T00:00:00.000Z', 2)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Sell 5 @ ₹70 = ₹350; FIFO cost 5 × ₹50 = ₹250; realised ₹100.
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.costBasis.amount).toBe(750);
        expect(positions[0]?.realizedGain.amount).toBe(100);
        expect(positions[0]?.unrealizedGain?.amount).toBe(150);
    });

    it('adds a zero-cost lot on a bonus and keeps the original cost basis', () => {
        const { ids, buy } = splitFixture();
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy],
            valuations: [atSixty(ids)],
            corporateActions: [bonusAction(ids, '2026-02-01T00:00:00.000Z', 1)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // 10 original + 10 bonus = 20 units in 2 lots; cost stays ₹1,000; value ₹1,200.
        expect(positions[0]?.quantity).toBe(20);
        expect(positions[0]?.openLotCount).toBe(2);
        expect(positions[0]?.costBasis.amount).toBe(1000);
        expect(positions[0]?.unrealizedGain?.amount).toBe(200);
    });

    it('consumes the original lot first on a sale after a bonus', () => {
        const { ids, buy } = splitFixture();
        const sell = transaction(ids, InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 700, 10, 70);
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, sell],
            valuations: [atSixty(ids)],
            corporateActions: [bonusAction(ids, '2026-02-01T00:00:00.000Z', 1)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Sell 10 @ ₹70 = ₹700; FIFO consumes the 10 @ ₹100 lot (cost ₹1,000); realised −₹300.
        expect(positions[0]?.quantity).toBe(10);
        expect(positions[0]?.openLotCount).toBe(1);
        expect(positions[0]?.costBasis.amount).toBe(0);
        expect(positions[0]?.realizedGain.amount).toBe(-300);
    });

    it('skips an action dated after the as-of date', () => {
        const { ids, buy } = splitFixture();
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy],
            valuations: [atSixty(ids)],
            corporateActions: [splitAction(ids, '2026-12-15T00:00:00.000Z', 2)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions[0]?.quantity).toBe(10);
        expect(positions[0]?.costBasis.amount).toBe(1000);
    });

    it('treats an action on an exited position as a no-op', () => {
        const { ids, buy } = splitFixture();
        const sellAll = transaction(ids, InvestmentTransactionType.Sale, '2026-02-01T00:00:00.000Z', 1000, 10, 100);
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, sellAll],
            valuations: [atSixty(ids)],
            corporateActions: [splitAction(ids, '2026-03-01T00:00:00.000Z', 2)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions[0]?.quantity).toBe(0);
        expect(positions[0]?.costBasis.amount).toBe(0);
        expect(positions[0]?.realizedGain.amount).toBe(0);
    });

    it('rejects an unknown instrument and a non-positive ratio', () => {
        const { ids, buy } = splitFixture();
        const base = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy],
            valuations: [atSixty(ids)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        };
        expect(() =>
            analyzeInvestmentLedger({
                ...base,
                corporateActions: [{
                    instrumentId: 'missing-instrument',
                    kind: 'split' as const,
                    ratio: 2,
                    date: new Date('2026-02-01T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-01T00:00:00.000Z'),
                }],
            }),
        ).toThrow(/unknown instrument/);
        expect(() =>
            analyzeInvestmentLedger({
                ...base,
                corporateActions: [splitAction(ids, '2026-02-01T00:00:00.000Z', 0)],
            }),
        ).toThrow(/positive finite number/);
    });
});

describe('analyzeInvestmentLedger stored corporate actions (Mission 9, S2/S5)', () => {
    // Hand-computed acceptance fixture (recomputed from the fixture,
    // not copied from any sketch): buy 10 @ ₹100 = cost ₹1,000.
    // 2-for-1 split -> 20 @ ₹50, cost still ₹1,000. Sell 5 @ ₹70:
    // proceeds ₹350, cost 5 x ₹50 = ₹250, realised gain ₹100;
    // remaining 15 @ ₹50, cost ₹750. Dividend ₹5/share on 15 held:
    // 15 x 500 paise = ₹75 dividend income. Valuation ₹60: market
    // value 15 x ₹60 = ₹900, unrealised ₹150. Net gain
    // ₹100 + ₹150 + ₹75 = ₹325.
    function acceptanceSetup(): {
        ids: ReturnType<typeof setup>;
        buy: InvestmentTransaction;
        sell: InvestmentTransaction;
    } {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        const sell = transaction(
            ids,
            InvestmentTransactionType.Sale,
            '2026-02-15T00:00:00.000Z',
            350,
            5,
            70,
        );
        return { ids, buy, sell };
    }
    function storedSplit(
        ids: ReturnType<typeof setup>,
        overrides: Record<string, unknown> = {},
    ): StoredCorporateAction {
        const created = createStoredCorporateAction({
            id: 'evidence-split-acceptance',
            eventId: 'event-split-acceptance',
            instrumentId: ids.instrumentId,
            type: 'split',
            effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
            availableAt: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-2026-0115',
            factor: 2,
            by: 'test-operator',
            ...overrides,
        });
        return transitionStoredCorporateAction(created, {
            to: 'valid',
            by: 'test-operator',
            at: new Date('2026-01-17T00:00:00.000Z'),
        });
    }
    function storedDividend(
        ids: ReturnType<typeof setup>,
        overrides: Record<string, unknown> = {},
    ): StoredCorporateAction {
        const created = createStoredCorporateAction({
            id: 'evidence-dividend-acceptance',
            eventId: 'event-dividend-acceptance',
            instrumentId: ids.instrumentId,
            type: 'dividend',
            effectiveAt: new Date('2026-03-01T00:00:00.000Z'),
            availableAt: new Date('2026-02-20T00:00:00.000Z'),
            recordedAt: new Date('2026-02-21T00:00:00.000Z'),
            sourceKind: 'provider',
            sourceEvidenceId: 'provider-feed-2026-0220',
            amountPerShareMinorUnits: 500,
            by: 'test-operator',
            ...overrides,
        });
        return transitionStoredCorporateAction(created, {
            to: 'valid',
            by: 'test-operator',
            at: new Date('2026-02-22T00:00:00.000Z'),
        });
    }
    function dividendAction(
        ids: ReturnType<typeof setup>,
        date: string,
        amountPerShareMinorUnits: number,
    ): InvestmentCorporateAction {
        return {
            instrumentId: ids.instrumentId,
            kind: 'dividend' as const,
            amountPerShareMinorUnits,
            date: new Date(date),
            recordedAt: new Date(date),
        };
    }

    it('reconciles the acceptance portfolio through stored split and dividend evidence', () => {
        const { ids, buy, sell } = acceptanceSetup();
        const actions = resolveStoredCorporateActionsForAnalysis(
            [storedSplit(ids), storedDividend(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, sell],
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: actions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions).toHaveLength(1);
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.costBasis.amount).toBe(750);
        expect(positions[0]?.realizedGain.amount).toBe(100);
        expect(positions[0]?.dividendIncome.amount).toBe(75);
        expect(positions[0]?.marketValue?.amount).toBe(900);
        expect(positions[0]?.unrealizedGain?.amount).toBe(150);
        const netGain =
            (positions[0]?.realizedGain.amount ?? 0)
            + (positions[0]?.unrealizedGain?.amount ?? 0)
            + (positions[0]?.dividendIncome.amount ?? 0);
        expect(netGain).toBe(325);
    });

    it('credits a dividend on holdings at its effective date', () => {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy],
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: [dividendAction(ids, '2026-03-01T00:00:00.000Z', 500)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // 10 shares x ₹5 = ₹50 dividend income; the ledger is untouched.
        expect(positions[0]?.dividendIncome.amount).toBe(50);
        expect(positions[0]?.quantity).toBe(10);
    });

    it('refuses a split whose restated unit cost is not whole paise, naming the event', () => {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        expect(() =>
            analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [buy],
                valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
                corporateActions: [
                    {
                        instrumentId: ids.instrumentId,
                        kind: 'split' as const,
                        ratio: 3,
                        date: new Date('2026-02-01T00:00:00.000Z'),
                        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
                        eventId: 'event-split-third',
                        evidenceId: 'evidence-split-third',
                    },
                ],
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            }),
        ).toThrow(/event-split-third/);
        expect(() =>
            analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [buy],
                valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
                corporateActions: [
                    {
                        instrumentId: ids.instrumentId,
                        kind: 'split' as const,
                        ratio: 3,
                        date: new Date('2026-02-01T00:00:00.000Z'),
                        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
                        eventId: 'event-split-third',
                        evidenceId: 'evidence-split-third',
                    },
                ],
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            }),
        ).toThrow(/residual of .* paise/);
    });

    it('refuses a split that would leave fractional shares', () => {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        expect(() =>
            analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [buy],
                valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
                corporateActions: [
                    {
                        instrumentId: ids.instrumentId,
                        kind: 'split' as const,
                        // 1-for-3 reverse split: 10 shares -> 3.333... shares.
                        ratio: 1 / 3,
                        date: new Date('2026-02-01T00:00:00.000Z'),
                        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
                        eventId: 'event-reverse-split',
                    },
                ],
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            }),
        ).toThrow(/residual of .* shares/);
    });

    it('refuses a dividend credit that is not a whole number of paise', () => {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -50,
            0.5,
            100,
        );
        expect(() =>
            analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [buy],
                valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
                corporateActions: [dividendAction(ids, '2026-03-01T00:00:00.000Z', 101)],
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            }),
        ).toThrow(/residual of .* paise/);
    });

    it('refuses identical split arguments applied twice', () => {
        const ids = setup();
        const buy = transaction(
            ids,
            InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z',
            -1000,
            10,
            100,
        );
        const action = {
            instrumentId: ids.instrumentId,
            kind: 'split' as const,
            ratio: 2,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        };
        expect(() =>
            analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [buy],
                valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
                corporateActions: [action, { ...action }],
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            }),
        ).toThrow(/duplicates an earlier split action/);
    });

    it('maps stored split and dividend records to projection inputs', () => {
        const ids = setup();
        const split = storedCorporateActionToLedgerAction(storedSplit(ids));
        expect(split.kind).toBe('split');
        expect(split.ratio).toBe(2);
        expect(split.eventId).toBe('event-split-acceptance');
        expect(split.evidenceId).toBe('evidence-split-acceptance');
        const dividend = storedCorporateActionToLedgerAction(storedDividend(ids));
        expect(dividend.kind).toBe('dividend');
        expect(dividend.amountPerShareMinorUnits).toBe(500);
    });

    it('refuses to adapt a pending record or an unmodelled type', () => {
        const ids = setup();
        const pending = createStoredCorporateAction({
            id: 'evidence-split-pending',
            eventId: 'event-split-pending',
            instrumentId: ids.instrumentId,
            type: 'split',
            effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
            availableAt: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-2026-0115',
            factor: 2,
            by: 'test-operator',
        });
        expect(() => storedCorporateActionToLedgerAction(pending)).toThrow(
            /while its validation status is pending/,
        );
        const rights = transitionStoredCorporateAction(
            createStoredCorporateAction({
                id: 'evidence-rights-1',
                eventId: 'event-rights-1',
                instrumentId: ids.instrumentId,
                type: 'rights',
                effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
                availableAt: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-01-16T00:00:00.000Z'),
                sourceKind: 'issuer',
                sourceEvidenceId: 'issuer-notice-1',
                by: 'test-operator',
            }),
            { to: 'valid', by: 'test-operator', at: new Date('2026-01-17T00:00:00.000Z') },
        );
        expect(() => storedCorporateActionToLedgerAction(rights)).toThrow(/CORP-006/);
    });

    it('resolves corrections point-in-time: a later correction is invisible before it is recorded', () => {
        const ids = setup();
        const original = storedSplit(ids);
        const correction = transitionStoredCorporateAction(
            createStoredCorporateAction({
                id: 'evidence-split-2',
                eventId: 'event-split-acceptance',
                instrumentId: ids.instrumentId,
                type: 'split',
                effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
                availableAt: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-06-01T00:00:00.000Z'),
                sourceKind: 'exchange',
                sourceEvidenceId: 'nse-circular-2026-0601',
                factor: 4,
                by: 'test-operator',
            }),
            { to: 'valid', by: 'test-operator', at: new Date('2026-06-02T00:00:00.000Z') },
        );
        const before = resolveStoredCorporateActionsForAnalysis(
            [original, correction],
            new Date('2026-03-01T00:00:00.000Z'),
        );
        expect(before).toHaveLength(1);
        expect(before[0]?.ratio).toBe(2);
        const after = resolveStoredCorporateActionsForAnalysis(
            [original, correction],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(after).toHaveLength(1);
        expect(after[0]?.ratio).toBe(4);
    });
});
