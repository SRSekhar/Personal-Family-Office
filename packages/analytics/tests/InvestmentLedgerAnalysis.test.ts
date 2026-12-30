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
    partitionStoredCorporateActionsForAnalysis,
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

function dividendAction(
    ids: ReturnType<typeof setup>,
    eventId: string,
    date: string,
    amountPerShareMinorUnits = 750,
): InvestmentCorporateAction {
    return {
        instrumentId: ids.instrumentId,
        kind: 'dividend',
        amountPerShareMinorUnits,
        date: new Date(date),
        recordedAt: new Date(date),
        eventId,
        evidenceId: `evidence-${eventId}`,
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

    it('adds a zero-cost lot on a bonus and keeps the original cost basis (owner-confirmed rule 2A)', () => {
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
        const { actions, unapplied } = partitionStoredCorporateActionsForAnalysis(
            [storedSplit(ids), storedDividend(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(unapplied).toEqual([]);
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

    it('refuses a split whose restated unit cost is sub-paise, naming the event (owner-confirmed rule 5B)', () => {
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

    it('refuses a sub-paise dividend credit instead of rounding it (owner-confirmed rule 5B)', () => {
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
        expect(() => storedCorporateActionToLedgerAction(rights)).toThrow(/complete exercise evidence/);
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
        const before = partitionStoredCorporateActionsForAnalysis(
            [original, correction],
            new Date('2026-03-01T00:00:00.000Z'),
        ).actions;
        expect(before).toHaveLength(1);
        expect(before[0]?.ratio).toBe(2);
        const after = partitionStoredCorporateActionsForAnalysis(
            [original, correction],
            new Date('2026-11-30T00:00:00.000Z'),
        ).actions;
        expect(after).toHaveLength(1);
        expect(after[0]?.ratio).toBe(4);
    });
});

describe('unmodelled corporate actions and dividend double-count guard (Mission 9, sequence 4)', () => {
    function storedRecord(
        ids: ReturnType<typeof setup>,
        input: Parameters<typeof createStoredCorporateAction>[0],
        confirm = true,
    ): StoredCorporateAction {
        const created = createStoredCorporateAction({
            instrumentId: ids.instrumentId,
            sourceKind: 'exchange',
            by: 'test-operator',
            ...input,
        });
        return confirm
            ? transitionStoredCorporateAction(created, {
                  to: 'valid',
                  by: 'test-operator',
                  at: new Date(Date.parse(created.recordedAt) + 24 * 60 * 60 * 1000),
              })
            : created;
    }
    function storedRights(ids: ReturnType<typeof setup>, confirm = true): StoredCorporateAction {
        return storedRecord(ids, {
            id: 'evidence-rights-1',
            eventId: 'event-rights-1',
            instrumentId: ids.instrumentId,
            type: 'rights',
            effectiveAt: new Date('2026-02-10T00:00:00.000Z'),
            availableAt: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-rights-2026',
            by: 'test-operator',
        }, confirm);
    }
    function storedSymbolChange(ids: ReturnType<typeof setup>): StoredCorporateAction {
        return storedRecord(ids, {
            id: 'evidence-symbol-1',
            eventId: 'event-symbol-1',
            instrumentId: ids.instrumentId,
            type: 'symbol-change',
            effectiveAt: new Date('2026-04-01T00:00:00.000Z'),
            availableAt: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-symbol-2026',
            previousSymbol: 'EXAMPLE',
            newSymbol: 'EXMPL',
            by: 'test-operator',
        });
    }
    function acceptance(ids: ReturnType<typeof setup>): InvestmentTransaction[] {
        return [
            transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
            transaction(ids, InvestmentTransactionType.Sale, '2026-02-15T00:00:00.000Z', 350, 5, 70),
        ];
    }
    function storedSplitDividend(ids: ReturnType<typeof setup>): StoredCorporateAction[] {
        return [
            storedRecord(ids, {
                id: 'evidence-split-1', eventId: 'event-split-1', instrumentId: ids.instrumentId,
                type: 'split', effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
                availableAt: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-01-16T00:00:00.000Z'),
                sourceKind: 'exchange', sourceEvidenceId: 'nse-split', factor: 2, by: 'test-operator',
            }),
            storedRecord(ids, {
                id: 'evidence-dividend-1', eventId: 'event-dividend-1', instrumentId: ids.instrumentId,
                type: 'dividend', effectiveAt: new Date('2026-03-01T00:00:00.000Z'),
                availableAt: new Date('2026-02-20T00:00:00.000Z'),
                recordedAt: new Date('2026-02-21T00:00:00.000Z'),
                sourceKind: 'provider', sourceEvidenceId: 'provider-div',
                amountPerShareMinorUnits: 500, by: 'test-operator',
            }),
        ];
    }

    it('confirming a rights issue and a symbol change no longer bricks the projection', () => {
        const ids = setup();
        const records = [...storedSplitDividend(ids), storedRights(ids), storedSymbolChange(ids)];
        const { actions, unapplied, symbolChanges } = partitionStoredCorporateActionsForAnalysis(
            records,
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(actions.map((action) => action.kind)).toEqual(['split', 'dividend']);
        // Rights stay unapplied; the symbol change is identity
        // continuity (Mission 10), never unapplied.
        expect(unapplied.map((entry) => entry.type)).toEqual(['rights']);
        expect(unapplied[0]?.reason).toMatch(/ruling 3A/);
        expect(symbolChanges).toEqual([{
            eventId: 'event-symbol-1',
            evidenceId: 'evidence-symbol-1',
            instrumentId: ids.instrumentId,
            effectiveAt: '2026-04-01T00:00:00.000Z',
            previousSymbol: 'EXAMPLE',
            newSymbol: 'EXMPL',
        }]);

        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: acceptance(ids),
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: actions,
            unappliedCorporateActions: unapplied,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Same hand-computed acceptance values as without the
        // unmodelled records: 15 shares, MV ₹900, net gain ₹325.
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.marketValue?.amount).toBe(900);
        expect(
            (positions[0]?.realizedGain.amount ?? 0)
            + (positions[0]?.unrealizedGain?.amount ?? 0)
            + (positions[0]?.dividendIncome.amount ?? 0),
        ).toBe(325);
        expect(positions[0]?.unappliedCorporateActions.map((entry) => entry.eventId))
            .toEqual(['event-rights-1']);
        expect(positions[0]?.possibleDividendDoubleCounts).toEqual([]);
    });

    it('flags only the affected instrument and excludes pending unmodelled evidence', () => {
        const ids = setup();
        const other = setup();
        const { actions, unapplied } = partitionStoredCorporateActionsForAnalysis(
            [storedRights(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(actions).toEqual([]);
        expect(unapplied).toHaveLength(1);
        // A pending-only event is in neither list.
        const pendingOnly = partitionStoredCorporateActionsForAnalysis(
            [storedRights(ids, false)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(pendingOnly).toEqual({ actions: [], unapplied: [], symbolChanges: [] });

        const positions = analyzeInvestmentLedger({
            accounts: [ids.account, other.account],
            instruments: [ids.instrument, other.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
                transaction(other, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -500, 5, 100),
            ],
            valuations: [],
            unappliedCorporateActions: unapplied,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        const affected = positions.find((position) => position.instrumentId === ids.instrumentId);
        const unaffected = positions.find((position) => position.instrumentId === other.instrumentId);
        expect(affected?.unappliedCorporateActions).toHaveLength(1);
        expect(unaffected?.unappliedCorporateActions).toEqual([]);
        expect(unaffected?.quantity).toBe(5);
    });

    it('warns when a ledger Dividend transaction duplicates the corporate-action credit', () => {
        const ids = setup();
        const { actions, unapplied } = partitionStoredCorporateActionsForAnalysis(
            storedSplitDividend(ids),
            new Date('2026-11-30T00:00:00.000Z'),
        );
        const ledgerDividend = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-20T00:00:00.000Z', 75,
        );
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [...acceptance(ids), ledgerDividend],
            valuations: [],
            corporateActions: actions,
            unappliedCorporateActions: unapplied,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Both records remain included (₹75 + ₹75); nothing is
        // removed automatically — the warning names both.
        expect(positions[0]?.dividendIncome.amount).toBe(150);
        expect(positions[0]?.possibleDividendDoubleCounts).toEqual([{
            eventId: 'event-dividend-1',
            evidenceId: 'evidence-dividend-1',
            transactionId: ledgerDividend.id.toString(),
            amountPaise: 7500,
            corporateActionDate: '2026-03-01T00:00:00.000Z',
            transactionDate: '2026-03-20T00:00:00.000Z',
        }]);
    });

    it('does not warn for a distinct amount or a payment outside the window', () => {
        const ids = setup();
        const { actions } = partitionStoredCorporateActionsForAnalysis(
            storedSplitDividend(ids),
            new Date('2026-11-30T00:00:00.000Z'),
        );
        for (const [date, amount] of [
            ['2026-03-20T00:00:00.000Z', 80],
            ['2026-06-01T00:00:00.000Z', 75],
            ['2026-02-01T00:00:00.000Z', 75],
        ] as const) {
            const positions = analyzeInvestmentLedger({
                accounts: [ids.account],
                instruments: [ids.instrument],
                transactions: [
                    ...acceptance(ids),
                    transaction(ids, InvestmentTransactionType.Dividend, date, amount),
                ],
                valuations: [],
                corporateActions: actions,
                asOfDate: new Date('2026-11-30T00:00:00.000Z'),
            });
            expect(positions[0]?.possibleDividendDoubleCounts).toEqual([]);
        }
    });

    it('matches legitimate multiple equal dividends one-to-one, deterministically and idempotently', () => {
        const ids = setup();
        // Two separate entitlements of 10 shares x 750 paise = 7500
        // paise each, a week apart, and two ledger Dividend payments
        // of the same amount. Each ledger payment sits inside BOTH
        // actions' double-count windows, so a many-to-many guard
        // would emit four warnings for two possible duplicates.
        const actions = [
            dividendAction(ids, 'event-dividend-a', '2026-03-01T00:00:00.000Z'),
            dividendAction(ids, 'event-dividend-b', '2026-03-08T00:00:00.000Z'),
        ];
        const ledgerA = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-15T00:00:00.000Z', 75,
        );
        const ledgerB = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-22T00:00:00.000Z', 75,
        );
        const purchase = transaction(
            ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100,
        );
        const analyze = (
            transactions: InvestmentTransaction[],
            corporateActions: InvestmentCorporateAction[],
        ): ReturnType<typeof analyzeInvestmentLedger>[number] | undefined => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
            corporateActions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })[0];

        const position = analyze([purchase, ledgerA, ledgerB], actions);
        // History is not silently altered: all four credits stand.
        expect(position?.dividendIncome.amount).toBe(300);
        // Exactly one warning per entitlement, paired in date order.
        expect(position?.possibleDividendDoubleCounts).toEqual([
            {
                eventId: 'event-dividend-a',
                evidenceId: 'evidence-event-dividend-a',
                transactionId: ledgerA.id.toString(),
                amountPaise: 7500,
                corporateActionDate: '2026-03-01T00:00:00.000Z',
                transactionDate: '2026-03-15T00:00:00.000Z',
            },
            {
                eventId: 'event-dividend-b',
                evidenceId: 'evidence-event-dividend-b',
                transactionId: ledgerB.id.toString(),
                amountPaise: 7500,
                corporateActionDate: '2026-03-08T00:00:00.000Z',
                transactionDate: '2026-03-22T00:00:00.000Z',
            },
        ]);
        // Repeated analysis of the same records (as after a repeat
        // import that adds nothing) and shuffled input order both
        // reproduce the identical pairing.
        expect(analyze([purchase, ledgerA, ledgerB], actions)?.possibleDividendDoubleCounts)
            .toEqual(position?.possibleDividendDoubleCounts);
        expect(analyze([ledgerB, purchase, ledgerA], [...actions].reverse())
            ?.possibleDividendDoubleCounts)
            .toEqual(position?.possibleDividendDoubleCounts);
    });

    it('warns at most once per credit and once per ledger dividend for duplicate source records', () => {
        const ids = setup();
        const purchase = transaction(
            ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100,
        );
        const analyze = (
            transactions: InvestmentTransaction[],
            corporateActions: InvestmentCorporateAction[],
        ): ReturnType<typeof analyzeInvestmentLedger>[number] | undefined => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
            corporateActions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })[0];

        // One corporate-action credit, two identical ledger Dividend
        // records (duplicate source records): only one of them can
        // duplicate the credit, so exactly one warning, naming the
        // deterministically first transaction id on the date tie.
        const duplicateA = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-15T00:00:00.000Z', 75,
        );
        const duplicateB = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-15T00:00:00.000Z', 75,
        );
        const oneCredit = analyze(
            [purchase, duplicateA, duplicateB],
            [dividendAction(ids, 'event-dividend-a', '2026-03-01T00:00:00.000Z')],
        );
        expect(oneCredit?.dividendIncome.amount).toBe(225);
        expect(oneCredit?.possibleDividendDoubleCounts).toHaveLength(1);
        expect(oneCredit?.possibleDividendDoubleCounts[0]?.transactionId)
            .toBe([duplicateA.id.toString(), duplicateB.id.toString()].sort()[0]);

        // Two credits, one ledger Dividend inside both windows:
        // exactly one warning, against the earliest credit.
        const ledger = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-15T00:00:00.000Z', 75,
        );
        const twoCredits = analyze(
            [purchase, ledger],
            [
                dividendAction(ids, 'event-dividend-a', '2026-03-01T00:00:00.000Z'),
                dividendAction(ids, 'event-dividend-b', '2026-03-08T00:00:00.000Z'),
            ],
        );
        expect(twoCredits?.dividendIncome.amount).toBe(225);
        expect(twoCredits?.possibleDividendDoubleCounts).toHaveLength(1);
        expect(twoCredits?.possibleDividendDoubleCounts[0]?.eventId).toBe('event-dividend-a');
        expect(twoCredits?.possibleDividendDoubleCounts[0]?.transactionId)
            .toBe(ledger.id.toString());
    });

    it('does not let an early credit consume the only ledger dividend a later credit can match', () => {
        const ids = setup();
        // The 2026-03-06 ledger payment is inside the first action's
        // window only; the 2026-03-16 payment is inside both. A
        // pairing that gave the first credit the later payment would
        // leave the second entitlement unwarned.
        const early = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-06T00:00:00.000Z', 75,
        );
        const shared = transaction(
            ids, InvestmentTransactionType.Dividend, '2026-03-16T00:00:00.000Z', 75,
        );
        const position = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
                early,
                shared,
            ],
            valuations: [],
            corporateActions: [
                dividendAction(ids, 'event-dividend-a', '2026-03-11T00:00:00.000Z'),
                dividendAction(ids, 'event-dividend-b', '2026-03-21T00:00:00.000Z'),
            ],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })[0];
        expect(position?.possibleDividendDoubleCounts.map(
            (warning) => [warning.eventId, warning.transactionId],
        )).toEqual([
            ['event-dividend-a', early.id.toString()],
            ['event-dividend-b', shared.id.toString()],
        ]);
    });

    it('refuses a fractional bonus entitlement instead of rounding it (owner-confirmed rules 2A/5B)', () => {
        const ids = setup();
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
            ],
            valuations: [],
            corporateActions: [{
                instrumentId: ids.instrumentId,
                kind: 'bonus',
                ratio: 0.15,
                date: new Date('2026-02-01T00:00:00.000Z'),
                recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            }],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/fractional bonus entitlement/);
    });

    it('reproduces as-of projections across split, dividend and unapplied actions', () => {
        const ids = setup();
        const records = [...storedSplitDividend(ids), storedRights(ids)];
        const transactions = acceptance(ids);
        const snapshot = JSON.stringify(transactions.map((entry) => entry.id.toString()));

        const early = partitionStoredCorporateActionsForAnalysis(
            records, new Date('2026-01-15T23:59:59.999Z'),
        );
        expect(early).toEqual({ actions: [], unapplied: [], symbolChanges: [] });

        const midAsOf = new Date('2026-02-20T00:00:00.000Z');
        const mid = partitionStoredCorporateActionsForAnalysis(records, midAsOf);
        expect(mid.actions.map((action) => action.kind)).toEqual(['split']);
        expect(mid.unapplied.map((entry) => entry.eventId)).toEqual(['event-rights-1']);
        const midPositions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
            corporateActions: mid.actions,
            unappliedCorporateActions: mid.unapplied,
            asOfDate: midAsOf,
        });
        expect(midPositions[0]?.quantity).toBe(15);
        expect(midPositions[0]?.dividendIncome.amount).toBe(0);
        expect(midPositions[0]?.unappliedCorporateActions).toHaveLength(1);

        const lateAsOf = new Date('2026-11-30T00:00:00.000Z');
        const late = partitionStoredCorporateActionsForAnalysis(records, lateAsOf);
        const latePositions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: late.actions,
            unappliedCorporateActions: late.unapplied,
            asOfDate: lateAsOf,
        });
        expect(latePositions[0]?.dividendIncome.amount).toBe(75);
        expect(latePositions[0]?.marketValue?.amount).toBe(900);
        // Original transactions are never modified by projection.
        expect(JSON.stringify(transactions.map((entry) => entry.id.toString()))).toBe(snapshot);
    });

    it('refuses to park an applicable action as unapplied', () => {
        const ids = setup();
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: acceptance(ids),
            valuations: [],
            unappliedCorporateActions: [{
                eventId: 'event-split-1',
                evidenceId: 'evidence-split-1',
                instrumentId: ids.instrumentId,
                type: 'split',
                effectiveAt: '2026-02-01T00:00:00.000Z',
                reason: 'parked',
            }],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/never parked as unapplied/);
        // A symbol-change is identity continuity, likewise never unapplied.
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: acceptance(ids),
            valuations: [],
            unappliedCorporateActions: [{
                eventId: 'event-symbol-1',
                evidenceId: 'evidence-symbol-1',
                instrumentId: ids.instrumentId,
                type: 'symbol-change',
                effectiveAt: '2026-04-01T00:00:00.000Z',
                reason: 'parked',
                previousSymbol: 'EXAMPLE',
                newSymbol: 'EXMPL',
            }],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/identity-continuity/);
    });
});

describe('stored bonus and symbol continuity (Mission 10)', () => {
    function storedValid(
        ids: ReturnType<typeof setup>,
        input: Parameters<typeof createStoredCorporateAction>[0],
    ): StoredCorporateAction {
        const created = createStoredCorporateAction({
            instrumentId: ids.instrumentId,
            sourceKind: 'exchange',
            by: 'test-operator',
            ...input,
        });
        return transitionStoredCorporateAction(created, {
            to: 'valid',
            by: 'test-operator',
            at: new Date(Date.parse(created.recordedAt) + 24 * 60 * 60 * 1000),
        });
    }
    function storedBonus(ids: ReturnType<typeof setup>, factor = 1): StoredCorporateAction {
        return storedValid(ids, {
            id: 'evidence-bonus-1',
            eventId: 'event-bonus-1',
            instrumentId: ids.instrumentId,
            type: 'bonus',
            effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
            availableAt: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-bonus-2026',
            factor,
            by: 'test-operator',
        });
    }
    function storedSymbol(ids: ReturnType<typeof setup>): StoredCorporateAction {
        return storedValid(ids, {
            id: 'evidence-symbol-1',
            eventId: 'event-symbol-1',
            instrumentId: ids.instrumentId,
            type: 'symbol-change',
            effectiveAt: new Date('2026-04-01T00:00:00.000Z'),
            availableAt: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-symbol-2026',
            previousSymbol: 'EXAMPLE',
            newSymbol: 'EXMPL',
            by: 'test-operator',
        });
    }
    function buy10(ids: ReturnType<typeof setup>): InvestmentTransaction {
        return transaction(
            ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100,
        );
    }

    it('maps a stored bonus to a ledger bonus action with ratio = factor', () => {
        const ids = setup();
        const action = storedCorporateActionToLedgerAction(storedBonus(ids));
        expect(action).toMatchObject({
            instrumentId: ids.instrumentId,
            kind: 'bonus',
            ratio: 1,
            eventId: 'event-bonus-1',
            evidenceId: 'evidence-bonus-1',
        });
        expect(action.date.toISOString()).toBe('2026-02-01T00:00:00.000Z');
        // A symbol-change is identity continuity, never a ledger action.
        expect(() => storedCorporateActionToLedgerAction(storedSymbol(ids)))
            .toThrow(/identity continuity/);
    });

    it('applies a stored 1:1 bonus: quantity doubles, cost basis unchanged, then sells FIFO', () => {
        const ids = setup();
        const { actions, unapplied, symbolChanges } = partitionStoredCorporateActionsForAnalysis(
            [storedBonus(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(actions.map((action) => action.kind)).toEqual(['bonus']);
        expect(unapplied).toEqual([]);
        expect(symbolChanges).toEqual([]);

        const held = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy10(ids)],
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: actions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Buy 10 @ ₹100, bonus 1:1 adds a zero-cost lot of 10
        // (owner-confirmed rule 2A): qty 20, total cost basis still
        // ₹1,000, average cost dilutes to ₹50; value 20 × ₹60.
        expect(held[0]?.quantity).toBe(20);
        expect(held[0]?.openLotCount).toBe(2);
        expect(held[0]?.costBasis.amount).toBe(1000);
        expect(held[0]?.marketValue?.amount).toBe(1200);

        const sell = transaction(
            ids, InvestmentTransactionType.Sale, '2026-03-01T00:00:00.000Z', 700, 10, 70,
        );
        const afterSell = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy10(ids), sell],
            valuations: [],
            corporateActions: actions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // FIFO consumes the original 10 @ ₹100 lot first:
        // realised 700 − 1000 = −300; the zero-cost lot remains.
        expect(afterSell[0]?.quantity).toBe(10);
        expect(afterSell[0]?.costBasis.amount).toBe(0);
        expect(afterSell[0]?.realizedGain.amount).toBe(-300);
    });

    it('refuses a fractional bonus entitlement via the stored path (owner-confirmed rules 2A/5B)', () => {
        const ids = setup();
        const { actions } = partitionStoredCorporateActionsForAnalysis(
            [storedBonus(ids, 0.15)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy10(ids)],
            valuations: [],
            corporateActions: actions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/fractional bonus entitlement/);
    });

    it('does not apply a bonus after the as-of date (as-of reproducibility)', () => {
        const ids = setup();
        // Recorded 2026-01-16, effective 2026-02-01.
        const beforeRecorded = partitionStoredCorporateActionsForAnalysis(
            [storedBonus(ids)],
            new Date('2026-01-15T00:00:00.000Z'),
        );
        expect(beforeRecorded).toEqual({ actions: [], unapplied: [], symbolChanges: [] });

        const asOf = new Date('2026-01-20T00:00:00.000Z');
        const partitioned = partitionStoredCorporateActionsForAnalysis(
            [storedBonus(ids)],
            asOf,
        );
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy10(ids)],
            valuations: [],
            corporateActions: partitioned.actions,
            asOfDate: asOf,
        });
        expect(positions[0]?.quantity).toBe(10);
        expect(positions[0]?.costBasis.amount).toBe(1000);
    });

    it('partitions a symbol change as continuity, holdings keyed by instrumentId unchanged', () => {
        const ids = setup();
        const rights = storedValid(ids, {
            id: 'evidence-rights-1',
            eventId: 'event-rights-1',
            instrumentId: ids.instrumentId,
            type: 'rights',
            effectiveAt: new Date('2026-02-10T00:00:00.000Z'),
            availableAt: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-rights-2026',
            by: 'test-operator',
        });
        const { actions, unapplied, symbolChanges } = partitionStoredCorporateActionsForAnalysis(
            [rights, storedSymbol(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(actions).toEqual([]);
        expect(unapplied.map((entry) => entry.type)).toEqual(['rights']);
        expect(symbolChanges).toEqual([{
            eventId: 'event-symbol-1',
            evidenceId: 'evidence-symbol-1',
            instrumentId: ids.instrumentId,
            effectiveAt: '2026-04-01T00:00:00.000Z',
            previousSymbol: 'EXAMPLE',
            newSymbol: 'EXMPL',
        }]);

        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy10(ids)],
            valuations: [],
            corporateActions: actions,
            unappliedCorporateActions: unapplied,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions[0]?.instrumentId).toBe(ids.instrumentId);
        expect(positions[0]?.quantity).toBe(10);
        expect(positions[0]?.costBasis.amount).toBe(1000);
        expect(positions[0]?.unappliedCorporateActions.map((entry) => entry.eventId))
            .toEqual(['event-rights-1']);

        // Recorded but not yet effective at the as-of date: no
        // continuity entry yet.
        const beforeEffective = partitionStoredCorporateActionsForAnalysis(
            [storedSymbol(ids)],
            new Date('2026-03-20T00:00:00.000Z'),
        );
        expect(beforeEffective.symbolChanges).toEqual([]);
        expect(beforeEffective.unapplied).toEqual([]);
    });
});

describe('Transfer, Deposit and Withdrawal (Mission 9, S7)', () => {
    function twoAccounts(): ReturnType<typeof setup> & {
        destination: InvestmentAccount;
        destinationId: string;
    } {
        const ids = setup();
        const destinationId = Identifier.create();
        const destination = new InvestmentAccount(
            destinationId,
            'Demat B',
            InvestmentAccountType.Brokerage,
            Currency.INR,
            'Example Broker',
        );
        return { ...ids, destination, destinationId: destinationId.toString() };
    }

    it('moves lots oldest-first at existing unit costs with no realised gain', () => {
        const ids = twoAccounts();
        const buyA = transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1200, 10, 120);
        const buyB = transaction(ids, InvestmentTransactionType.Purchase, '2026-01-06T00:00:00.000Z', -1000, 10, 100);
        const transfer = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Transfer,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            cashAmount: new Money(0, Currency.INR),
            quantity: 12,
            destinationAccountId: ids.destinationId,
        });
        const sellInB = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.destinationId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Sale,
            date: new Date('2026-03-01T00:00:00.000Z'),
            recordedAt: new Date('2026-03-01T00:00:00.000Z'),
            cashAmount: new Money(1500, Currency.INR),
            quantity: 10,
            unitPrice: new Money(150, Currency.INR),
        });
        const result = analyzeInvestmentLedger({
            accounts: [ids.account, ids.destination],
            instruments: [ids.instrument],
            transactions: [buyA, buyB, transfer, sellInB],
            valuations: [valuation(ids.instrumentId, 150, '2026-03-02T00:00:00.000Z')],
            asOfDate: new Date('2026-03-02T00:00:00.000Z'),
        });
        const source = result.find((position) => position.accountId === ids.accountId);
        const dest = result.find((position) => position.accountId === ids.destinationId);
        // Source keeps the newest 8 shares at ₹100; no gain booked.
        expect(source?.quantity).toBe(8);
        expect(source?.costBasis.amount).toBe(800);
        expect(source?.realizedGain.amount).toBe(0);
        // Destination received 10@₹120 + 2@₹100, sold 10@₹150:
        // realised 1500 - 1200 = ₹300, remaining 2@₹100.
        expect(dest?.quantity).toBe(2);
        expect(dest?.costBasis.amount).toBe(200);
        expect(dest?.realizedGain.amount).toBe(300);
    });

    it('refuses a transfer exceeding the available position or to an unknown account', () => {
        const ids = twoAccounts();
        const buy = transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1200, 10, 120);
        const tooMuch = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Transfer,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            cashAmount: new Money(0, Currency.INR),
            quantity: 11,
            destinationAccountId: ids.destinationId,
        });
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account, ids.destination],
            instruments: [ids.instrument],
            transactions: [buy, tooMuch],
            valuations: [],
            asOfDate: new Date('2026-03-01T00:00:00.000Z'),
        })).toThrow(/transfer quantity exceeds/);
        const unknownDest = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Transfer,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            cashAmount: new Money(0, Currency.INR),
            quantity: 1,
            destinationAccountId: 'no-such-account',
        });
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account, ids.destination],
            instruments: [ids.instrument],
            transactions: [buy, unknownDest],
            valuations: [],
            asOfDate: new Date('2026-03-01T00:00:00.000Z'),
        })).toThrow(/unknown destination account/);
    });

    it('treats Deposit and Withdrawal as cash-only: no position, no income', () => {
        const ids = setup();
        const deposit = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: '',
            type: InvestmentTransactionType.Deposit,
            date: new Date('2026-01-01T00:00:00.000Z'),
            recordedAt: new Date('2026-01-01T00:00:00.000Z'),
            cashAmount: new Money(100000, Currency.INR),
        });
        const buy = transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1200, 10, 120);
        const withdrawal = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: '',
            type: InvestmentTransactionType.Withdrawal,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            cashAmount: new Money(-5000, Currency.INR),
        });
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [deposit, buy, withdrawal],
            valuations: [],
            asOfDate: new Date('2026-03-01T00:00:00.000Z'),
        });
        expect(result).toHaveLength(1);
        expect(result[0]?.quantity).toBe(10);
        expect(result[0]?.dividendIncome.amount).toBe(0);
        expect(result[0]?.interestIncome.amount).toBe(0);
        expect(result[0]?.realizedGain.amount).toBe(0);
    });

    it('honours a recordedAtCutoff earlier than the as-of date', () => {
        const ids = setup();
        const buy = transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1200, 10, 120);
        const backfilled = new InvestmentTransaction({
            id: Identifier.create(),
            accountId: ids.accountId,
            instrumentId: ids.instrumentId,
            type: InvestmentTransactionType.Purchase,
            date: new Date('2026-01-06T00:00:00.000Z'),
            recordedAt: new Date('2026-06-01T00:00:00.000Z'),
            cashAmount: new Money(-600, Currency.INR),
            quantity: 5,
            unitPrice: new Money(120, Currency.INR),
        });
        const historical = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, backfilled],
            valuations: [],
            asOfDate: new Date('2026-12-31T00:00:00.000Z'),
            recordedAtCutoff: new Date('2026-02-01T00:00:00.000Z'),
        });
        expect(historical[0]?.quantity).toBe(10);
        const current = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [buy, backfilled],
            valuations: [],
            asOfDate: new Date('2026-12-31T00:00:00.000Z'),
        });
        expect(current[0]?.quantity).toBe(15);
    });
});

describe('rights issue economics (owner ruling 3A)', () => {
    function completeRights(ids: ReturnType<typeof setup>, overrides: Record<string, unknown> = {}): StoredCorporateAction {
        return transitionStoredCorporateAction(
            createStoredCorporateAction({
                id: 'evidence-rights-complete',
                eventId: 'event-rights-complete',
                instrumentId: ids.instrumentId,
                type: 'rights',
                effectiveAt: new Date('2026-02-10T00:00:00.000Z'),
                availableAt: new Date('2026-01-15T00:00:00.000Z'),
                recordedAt: new Date('2026-03-02T00:00:00.000Z'),
                sourceKind: 'issuer',
                sourceEvidenceId: 'issuer-rights-allotment-1',
                factor: 0.5,
                subscriptionPriceMinorUnits: 8000,
                rightsAccountId: ids.accountId,
                exercisedQuantity: 3,
                paymentMinorUnits: 24000,
                allotmentAt: new Date('2026-03-01T00:00:00.000Z'),
                renouncedQuantity: 1,
                renouncedProceedsMinorUnits: 1500,
                by: 'test-operator',
                ...overrides,
            }),
            { to: 'valid', by: 'test-operator', at: new Date('2026-03-03T00:00:00.000Z') },
        );
    }

    it('applies complete evidence: subscription-cost lot, evidenced renunciation, lapsed no value', () => {
        const ids = setup();
        const { actions, unapplied } = partitionStoredCorporateActionsForAnalysis(
            [completeRights(ids)],
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(unapplied).toEqual([]);
        expect(actions[0]).toMatchObject({
            kind: 'rights', ratio: 0.5, exercisedQuantity: 3,
            subscriptionPriceMinorUnits: 8000, renouncedQuantity: 1,
        });
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100),
            ],
            valuations: [valuation(ids.instrumentId, 120, '2026-11-30T00:00:00.000Z')],
            corporateActions: actions,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // Entitlement 5: exercised 3 @ ₹80, renounced 1 (₹15 evidenced),
        // lapsed 1 no value. Qty 13, basis 1000+240=1240, MV 1560.
        expect(positions[0]?.quantity).toBe(13);
        expect(positions[0]?.costBasis.amount).toBe(1240);
        expect(positions[0]?.marketValue?.amount).toBe(1560);
        expect(positions[0]?.rightsExercisedQuantity).toBe(3);
        expect(positions[0]?.rightsRenunciationProceedsPaise).toBe(1500);
    });

    it('refuses exercised plus renounced beyond entitlement and fractional entitlement', () => {
        const ids = setup();
        const buy = [transaction(ids, InvestmentTransactionType.Purchase, '2026-01-05T00:00:00.000Z', -1000, 10, 100)];
        const excess = partitionStoredCorporateActionsForAnalysis(
            [completeRights(ids, { exercisedQuantity: 5, paymentMinorUnits: 40000 })],
            new Date('2026-11-30T00:00:00.000Z'),
        ).actions;
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument], transactions: buy,
            valuations: [], corporateActions: excess,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/exceeds evidenced entitlement/);
        const fractional = partitionStoredCorporateActionsForAnalysis(
            [completeRights(ids, { factor: 0.25 })],
            new Date('2026-11-30T00:00:00.000Z'),
        ).actions;
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument], transactions: buy,
            valuations: [], corporateActions: fractional,
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/fractional rights entitlement/);
    });

    it('refuses payment that is not exercised times subscription price exactly', () => {
        const ids = setup();
        expect(() => completeRights(ids, { paymentMinorUnits: 24001 }))
            .toThrow(/must equal exercisedQuantity/);
    });
});

describe('audit slice A: semantic duplicate corporate actions', () => {
    it('refuses same split re-imported under a new event id a day later', () => {
        const ids = setup();
        const buy = transaction(ids, InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z', -1000, 10, 100);
        const split = {
            instrumentId: ids.instrumentId, kind: 'split' as const, ratio: 2,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'), eventId: 'split-a',
        };
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions: [buy], valuations: [],
            corporateActions: [split, {
                ...split, eventId: 'split-b', evidenceId: 'ev-b',
                recordedAt: new Date('2026-02-02T00:00:00.000Z'),
            }],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/duplicates an earlier split action/);
    });

    it('same-eventId correction supersedes; only corrected ratio applies', () => {
        const ids = setup();
        const buy = transaction(ids, InvestmentTransactionType.Purchase,
            '2026-01-05T00:00:00.000Z', -1000, 10, 100);
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions: [buy], valuations: [],
            corporateActions: [
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: new Date('2026-02-01T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-01T00:00:00.000Z'), eventId: 'split-a',
                },
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 4,
                    date: new Date('2026-02-01T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-02T00:00:00.000Z'), eventId: 'split-a',
                },
            ],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        expect(positions[0]?.quantity).toBe(40);
    });
});

describe('analyzeInvestmentLedger at scale', () => {
    it('consumes FIFO lots in linear time (30k buys then 30k sells)', () => {
        // Regression guard for the quadratic lot scan: every sale
        // used to rescan all consumed lots and re-reduce the open
        // quantity (50k+50k measured ~76 s). The bound is generous
        // for loaded CI; the fixed engine runs this in well under
        // a second on an idle machine.
        const ids = setup();
        const lots = 30_000;
        const transactions: InvestmentTransaction[] = [];
        for (let i = 0; i < lots; i += 1) {
            transactions.push(transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100));
        }
        for (let i = 0; i < lots; i += 1) {
            transactions.push(transaction(ids, InvestmentTransactionType.Sale, '2025-06-01T00:00:00.000Z', 110, 1, 110));
        }
        const started = performance.now();
        const result = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [valuation(ids.instrumentId, 110, '2025-12-31T00:00:00.000Z')],
            asOfDate: new Date('2025-12-31T00:00:00.000Z')
        });
        const elapsedMs = performance.now() - started;
        expect(result[0]?.quantity).toBe(0);
        expect(result[0]?.openLotCount).toBe(0);
        expect(result[0]?.realizedGain.amount).toBe(lots * 10);
        expect(elapsedMs).toBeLessThan(15_000);
    }, 30_000);
});

describe('position identity + plain-object defence (QA calc audit)', () => {
    const ref = (id: string): { id: { toString: () => string }; currency: Currency } => ({ id: { toString: (): string => id }, currency: Currency.INR });
    const plainTxn = (id: string, accountId: string, instrumentId: string, quantity: number): Record<string, unknown> => ({
        id: { toString: () => id },
        accountId,
        instrumentId,
        type: InvestmentTransactionType.Purchase,
        currency: Currency.INR,
        cashAmount: new Money(-quantity * 100, Currency.INR),
        date: new Date('2025-01-01T00:00:00.000Z'),
        recordedAt: new Date('2025-01-01T00:00:00.000Z'),
        quantity,
        unitPrice: new Money(100, Currency.INR),
    });

    it('does not merge positions whose ids collide under a separator join', () => {
        const result = analyzeInvestmentLedger({
            accounts: [ref('a::b'), ref('a')],
            instruments: [
                { ...ref('c'), name: 'C' },
                { ...ref('b::c'), name: 'BC' },
            ],
            transactions: [
                plainTxn('t1', 'a::b', 'c', 10),
                plainTxn('t2', 'a', 'b::c', 7),
            ],
            valuations: [],
            asOfDate: new Date('2025-02-01T00:00:00.000Z'),
        });
        expect(result).toHaveLength(2);
        expect(result.map((p) => [p.accountId, p.instrumentId, p.quantity]).sort())
            .toEqual([['a', 'b::c', 7], ['a::b', 'c', 10]]);
    });

    it('refuses a negative-quantity sale from a plain-object caller instead of inventing gain', () => {
        const ids = setup();
        const sale = {
            ...(plainTxn('t9', ids.accountId, ids.instrumentId, -5) as object),
            type: InvestmentTransactionType.Sale,
            cashAmount: new Money(-500, Currency.INR),
        } as never;
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [sale],
            valuations: [],
            asOfDate: new Date('2025-02-01T00:00:00.000Z'),
        })).toThrow(/quantity must be a positive finite number/);
    });
});

describe('bonus pro-rata sub-lots (ruling 3A)', () => {
    function bonus(ids: ReturnType<typeof setup>, ratio: number): InvestmentCorporateAction {
        return {
            instrumentId: ids.instrumentId, kind: 'bonus', ratio,
            date: new Date('2026-06-01T00:00:00.000Z'),
            recordedAt: new Date('2026-06-01T00:00:00.000Z'),
            eventId: 'bonus-3a-ledger',
        };
    }

    it('splits the bonus across open lots pro-rata, exact integer quantities', () => {
        const ids = setup();
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2024-01-01T00:00:00.000Z', -1000, 10, 100),
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-01T00:00:00.000Z', -3600, 30, 120),
            ],
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: [bonus(ids, 0.5)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        });
        // 40 held + 5 + 15 bonus sub-lots = 60 in 4 lots; basis
        // unchanged at ₹4,600 (zero-cost sub-lots, ruling 2A).
        expect(positions[0]?.quantity).toBe(60);
        expect(positions[0]?.openLotCount).toBe(4);
        expect(positions[0]?.costBasis.amount).toBe(4600);
        expect(positions[0]?.marketValue?.amount).toBe(3600);
    });

    it('relieves original lots before bonus sub-lots, sub-lots in source order', () => {
        const ids = setup();
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2024-01-01T00:00:00.000Z', -1000, 10, 100),
                transaction(ids, InvestmentTransactionType.Purchase, '2026-01-01T00:00:00.000Z', -3600, 30, 120),
                transaction(ids, InvestmentTransactionType.Sale, '2026-12-01T00:00:00.000Z', 6750, 45, 150),
            ],
            valuations: [],
            corporateActions: [bonus(ids, 0.5)],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        // FIFO cost: 10x100 + 30x120 + 5x0 = ₹4,600 on ₹6,750.
        expect(positions[0]?.realizedGain.amount).toBe(2150);
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.openLotCount).toBe(1);
        expect(positions[0]?.costBasis.amount).toBe(0);
    });

    it('fails closed on ambiguous pro-rata allocation even when the total is whole', () => {
        const ids = setup();
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                transaction(ids, InvestmentTransactionType.Purchase, '2024-01-01T00:00:00.000Z', -300, 3, 100),
                transaction(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -360, 3, 120),
            ],
            valuations: [],
            corporateActions: [bonus(ids, 0.5)],
            asOfDate: new Date('2026-11-30T00:00:00.000Z'),
        })).toThrow(/ambiguous/);
    });
});
