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

import { analyzeInvestmentLedger } from '../src/InvestmentLedgerAnalysis.js';
import {
    analyzeTaxLots,
    ASSUMPTION_DEFAULT_TAX_RULE_SET,
    type TaxRuleSet,
} from '../src/TaxLotAnalysis.js';

function setup(): {
    account: InvestmentAccount; account2: InvestmentAccount; instrument: InvestmentInstrument;
    accountId: string; account2Id: string; instrumentId: string;
} {
    const accountId = Identifier.create();
    const account2Id = Identifier.create();
    const instrumentId = Identifier.create();
    return {
        account: new InvestmentAccount(accountId, 'Brokerage', InvestmentAccountType.Brokerage, Currency.INR, 'Example Broker'),
        account2: new InvestmentAccount(account2Id, 'Brokerage 2', InvestmentAccountType.Brokerage, Currency.INR, 'Example Broker'),
        instrument: new InvestmentInstrument(instrumentId, 'Example Equity', InvestmentType.Equity, Currency.INR, { symbol: 'EXAMPLE', exchange: 'NSE' }),
        accountId: accountId.toString(),
        account2Id: account2Id.toString(),
        instrumentId: instrumentId.toString(),
    };
}

type Ids = ReturnType<typeof setup>;

function tx(ids: Ids, type: InvestmentTransactionType, date: string, cash: number,
    quantity?: number, unitPrice?: number, extra: object = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(),
        accountId: ids.accountId,
        instrumentId: type === InvestmentTransactionType.Deposit ? '' : ids.instrumentId,
        type,
        date: new Date(date),
        recordedAt: new Date(date),
        cashAmount: new Money(cash, Currency.INR),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPrice === undefined ? {} : { unitPrice: new Money(unitPrice, Currency.INR) }),
        ...extra,
    });
}

function base(ids: Ids, transactions: InvestmentTransaction[], extra: object = {}): ReturnType<typeof analyzeTaxLots> {
    return analyzeTaxLots({
        accounts: [ids.account, ids.account2],
        instruments: [{ id: ids.instrument.id, name: 'Example Equity', currency: Currency.INR, assetClass: 'Equity' }],
        transactions,
        valuations: [],
        asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        ...extra,
    });
}

describe('analyzeTaxLots (Mission 10 B)', () => {
    it('FIFO partial disposal with exact paise and short-term classification', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2026-02-01', -1200, 10, 120),
            tx(ids, InvestmentTransactionType.Sale, '2026-06-01', 2250, 15, 150),
        ]);
        expect(report.disposals).toHaveLength(2);
        expect(report.disposals[0]).toMatchObject({ quantity: 10, proceedsPaise: 150000, costBasisPaise: 100000, gainPaise: 50000, classification: 'short-term' });
        expect(report.disposals[1]).toMatchObject({ quantity: 5, gainPaise: 15000 });
        expect(report.summary.realizedShortTermPaise).toBe(65000);
        expect(report.lots[1]?.remainingQuantity).toBe(5);
        expect(report.lots[1]?.remainingCostBasisPaise).toBe(60000);
        expect(report.ruleSet.status).toBe('assumption-requires-owner-confirmation');
        expect(report.warnings.join(' ')).toContain('assumption requiring owner confirmation');
    });

    it('long-term boundary is rule data: >365 days, configurable', () => {
        const ids = setup();
        const txs = [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Sale, '2025-01-01', 1500, 10, 150),
        ];
        // 2024 is a leap year: 366 days > 365 => long-term under defaults.
        expect(base(ids, txs).disposals[0]?.classification).toBe('long-term');
        const custom: TaxRuleSet = {
            ...ASSUMPTION_DEFAULT_TAX_RULE_SET, id: 'custom', version: '2',
            status: 'owner-confirmed',
            holdingPeriods: [{ assetClass: '*', longTermAfterDays: 730 }],
        };
        const report = base(ids, txs, { taxRules: custom });
        expect(report.disposals[0]?.classification).toBe('short-term');
        expect(report.ruleSet).toMatchObject({ id: 'custom', version: '2', status: 'owner-confirmed' });
    });

    it('split restates quantity and unit cost preserving basis and acquisition date', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Sale, '2026-01-10', 700, 10, 70),
        ], {
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                date: new Date('2025-01-01'), recordedAt: new Date('2025-01-01'), eventId: 'split-1',
            }],
        });
        expect(report.disposals[0]).toMatchObject({
            quantity: 10, proceedsPaise: 70000, costBasisPaise: 50000, gainPaise: 20000,
            classification: 'long-term', acquisitionDate: '2024-01-01T00:00:00.000Z',
        });
        expect(report.lots[0]?.remainingQuantity).toBe(10);
        expect(report.lots[0]?.unitCostPaise).toBe(5000);
        expect(report.lots[0]?.history.map((h) => h.type)).toContain('split-adjusted');
    });

    it('bonus creates zero-cost lot; dividend is income; unapplied action warns', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2025-01-01', -1000, 10, 100),
        ], {
            corporateActions: [
                { instrumentId: ids.instrumentId, kind: 'bonus', ratio: 1, date: new Date('2025-06-01'), recordedAt: new Date('2025-06-01'), eventId: 'bonus-1' },
                { instrumentId: ids.instrumentId, kind: 'dividend', amountPerShareMinorUnits: 500, date: new Date('2025-07-01'), recordedAt: new Date('2025-07-01'), eventId: 'div-1' },
            ],
            unappliedCorporateActions: [{
                eventId: 'rights-1', evidenceId: 'ev-1', instrumentId: ids.instrumentId,
                type: 'rights', effectiveAt: '2025-08-01', reason: 'Rights economics not modelled.',
            }],
            valuations: [{
                instrumentId: ids.instrumentId, price: new Money(60, Currency.INR),
                asOf: new Date('2026-12-01'), recordedAt: new Date('2026-12-01'),
                sourceType: 'manual', sourceName: 'fixture',
            }],
        });
        const bonus = report.lots.find((lot) => lot.unitCostPaise === 0);
        expect(bonus?.remainingQuantity).toBe(10);
        // Owner-confirmed zero-cost basis (2A) is a labelled
        // disclosure, never an assumption; only the acquisition
        // date rule stays in assumptions.
        expect(report.disclosures.join(' ')).toContain('zero cost basis (owner-confirmed rule 2A');
        expect(report.disclosures.join(' ')).toContain('not an assumption');
        expect(report.assumptions.join(' ')).not.toContain('zero cost');
        // Date inheritance (ruling 3A) is the labelled assumption,
        // pending tax-rule confirmation (ruling 4C deferred), in
        // both assumptions and warnings; the single source lot's
        // date is inherited, not the action date.
        expect(report.assumptions.join(' ')).toContain(
            'Bonus shares inherit acquisition dates pro-rata (accounting assumption pending tax-rule confirmation, ruling 4C deferred)',
        );
        expect(report.warnings.join(' ')).toContain('ruling 4C deferred');
        expect(bonus?.acquisitionDate).toBe('2025-01-01T00:00:00.000Z');
        expect(bonus?.parentLotId).toBe(report.lots[0]?.lotId);
        expect(report.summary.dividendIncomePaise).toBe(10000); // 20 shares x 500 paise
        expect(report.warnings.join(' ')).toContain('rights-1');
        expect((report.summary.unrealizedShortTermPaise ?? 0) + (report.summary.unrealizedLongTermPaise ?? 0))
            .toBe(20 * 6000 - 100000);
    });

    it('fails closed: duplicate split refused instead of restating twice', () => {
        const ids = setup();
        const split = {
            instrumentId: ids.instrumentId, kind: 'split' as const, ratio: 2,
            date: new Date('2025-01-01'), recordedAt: new Date('2025-01-01'), eventId: 'split-1',
        };
        // Identical arguments twice would restate 10 shares to 40.
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
        ], { corporateActions: [split, { ...split, eventId: 'split-1-again' }] }))
            .toThrow(/duplicates an earlier split/);
        // A genuinely distinct second split (different date) still applies.
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
        ], {
            corporateActions: [
                split,
                { ...split, date: new Date('2025-06-01'), recordedAt: new Date('2025-06-01'), eventId: 'split-2' },
            ],
        });
        expect(report.lots[0]?.remainingQuantity).toBe(40);
        expect(report.lots[0]?.unitCostPaise).toBe(2500);
    });

    it('fails closed: unknown corporate-action kind refused, never treated as bonus', () => {
        const ids = setup();
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
        ], {
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'buyback', ratio: 1,
                date: new Date('2025-01-01'), recordedAt: new Date('2025-01-01'), eventId: 'buyback-1',
            }],
        })).toThrow(/kind must be 'split', 'bonus', 'dividend' or 'rights'/);
    });

    it('transfer preserves lot identity, acquisition date and cost; no gain', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Transfer, '2025-06-01', 0, 4, undefined,
                { destinationAccountId: ids.account2Id }),
        ]);
        expect(report.disposals).toHaveLength(0);
        const moved = report.lots.find((lot) => lot.accountId === ids.account2Id);
        expect(moved).toMatchObject({
            remainingQuantity: 4, unitCostPaise: 10000,
            acquisitionDate: '2024-01-01T00:00:00.000Z',
        });
        expect(moved?.history.map((h) => h.type)).toContain('transferred-in');
    });

    it('consumes a returned whole lot exactly once after repeated round trips and a split', () => {
        const ids = setup();
        const purchase = tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -100, 1, 100);
        const out = { destinationAccountId: ids.account2Id };
        const back = { accountId: ids.account2Id, destinationAccountId: ids.accountId };
        const transfers = [
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-02', 0, 1, undefined, out),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-03', 0, 1, undefined, back),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-04', 0, 1, undefined, out),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-05', 0, 1, undefined, back),
        ];
        const report = base(ids, [
            purchase, ...transfers,
            tx(ids, InvestmentTransactionType.Sale, '2026-01-07', 150, 2, 75),
        ], {
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                date: new Date('2026-01-06'), recordedAt: new Date('2026-01-06'), eventId: 'split-after-return',
            }],
        });
        expect(report.disposals).toHaveLength(1);
        expect(report.disposals[0]).toMatchObject({
            quantity: 2, proceedsPaise: 15000, costBasisPaise: 10000, gainPaise: 5000,
            acquisitionDate: '2026-01-01T00:00:00.000Z',
        });
        expect(report.lots).toHaveLength(1);
        expect(report.lots[0]).toMatchObject({ accountId: ids.accountId, remainingQuantity: 0, remainingCostBasisPaise: 0 });
        expect(report.lots[0]?.history.filter((entry) => entry.type === 'split-adjusted')).toHaveLength(1);
        expect(report.lots[0]?.history.filter((entry) => entry.type === 'transferred-in')).toHaveLength(4);
    });

    it('rejects a partial transfer that would turn a 101-paise basis into two 51-paise lots', () => {
        const ids = setup();
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1.01, 1, 1.01),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-02', 0, 0.5, undefined,
                { destinationAccountId: ids.account2Id }),
        ])).toThrow(/cost basis in whole paise/);
    });

    it('preserves exact fractional basis across partial transfer, return and a multi-lot sale', () => {
        const ids = setup();
        const transactions = [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1.02, 1, 1.02),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-02', 0, 0.5, undefined,
                { destinationAccountId: ids.account2Id }),
            tx(ids, InvestmentTransactionType.Transfer, '2026-01-03', 0, 0.5, undefined,
                { accountId: ids.account2Id, destinationAccountId: ids.accountId }),
        ];
        expect(base(ids, transactions).lots.map((lot) => lot.remainingCostBasisPaise)).toEqual([51, 51]);
        const report = base(ids, [...transactions, tx(ids, InvestmentTransactionType.Sale, '2026-01-04', 2, 1, 2)]);
        expect(report.disposals.map((disposal) => disposal.costBasisPaise)).toEqual([51, 51]);
        expect(report.summary.realizedShortTermPaise).toBe(98);
        expect(report.unrealized).toHaveLength(0);
    });

    it('unvalued lots are unavailable, never estimated', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1000, 10, 100),
        ]);
        expect(report.unrealized[0]?.unrealizedGainPaise).toBeNull();
        expect(report.summary.unvaluedLotCount).toBe(1);
        expect(report.warnings.join(' ')).toContain('never estimated');
    });

    it('fails closed: oversell, sub-paise price, missing fallback rule', () => {
        const ids = setup();
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Sale, '2026-02-01', 1650, 11, 150),
        ])).toThrow(/exceeds open quantity/);
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -1000.05, 10, 100.005),
        ])).toThrow(/whole number of paise/);
        expect(() => base(ids, [], {
            taxRules: { ...ASSUMPTION_DEFAULT_TAX_RULE_SET, holdingPeriods: [{ assetClass: 'Equity', longTermAfterDays: 365 }] },
        })).toThrow(/fallback/);
    });

    it('consistency: realised gain and open basis match canonical FIFO engine', () => {
        const ids = setup();
        const transactions = [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2024-06-01', -1440, 12, 120),
            tx(ids, InvestmentTransactionType.Sale, '2026-01-10', 2250, 15, 150),
        ];
        const actions = [{
            instrumentId: ids.instrumentId, kind: 'split' as const, ratio: 2,
            date: new Date('2025-01-01'), recordedAt: new Date('2025-01-01'), eventId: 'split-1',
        }];
        // Note: sale after split sells 15 of 44 restated shares.
        const report = base(ids, transactions, { corporateActions: actions });
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account, ids.account2],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
            corporateActions: actions,
        });
        const realized = (report.summary.realizedShortTermPaise ?? 0) + (report.summary.realizedLongTermPaise ?? 0);
        expect(realized).toBe(Math.round((positions[0]?.realizedGain.amount ?? 0) * 100));
        const openBasis = report.lots.reduce((sum, lot) => sum + lot.remainingCostBasisPaise, 0);
        expect(openBasis).toBe(Math.round((positions[0]?.costBasis.amount ?? 0) * 100));
    });
});

describe('rights tax lots (owner ruling 3A)', () => {
    it('exercised rights are a subscription-cost lot dated allotment', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
        ], {
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'rights', ratio: 0.5,
                accountId: ids.accountId, exercisedQuantity: 3,
                subscriptionPriceMinorUnits: 8000,
                renouncedQuantity: 1, renouncedProceedsMinorUnits: 1500,
                recordDate: new Date('2026-02-01'),
                date: new Date('2026-03-01'), recordedAt: new Date('2026-03-02'),
                eventId: 'rights-1',
            }],
        });
        const lot = report.lots.find((entry) => entry.unitCostPaise === 8000);
        expect(lot?.remainingQuantity).toBe(3);
        expect(lot?.remainingCostBasisPaise).toBe(24000);
        expect(lot?.acquisitionDate).toContain('2026-03-01');
        expect(lot?.history[0]?.type).toBe('rights-created');
        expect(report.warnings.join(' ')).toContain('renounced 1 entitlement');
    });
});

describe('audit slice A regressions', () => {
    const buy = (ids: Ids): InvestmentTransaction => tx(ids, InvestmentTransactionType.Purchase, '2025-01-01', -1000, 10, 100);
    const action = (ids: Ids, extra: object): Record<string, unknown> => ({
        instrumentId: ids.instrumentId,
        date: new Date('2025-06-01'), recordedAt: new Date('2025-06-01'),
        ...extra,
    });

    it('fails closed on invalid corporate-action economics (canonical guards)', () => {
        const ids = setup();
        const invalid: object[] = [
            { kind: 'split', ratio: -2 }, { kind: 'split', ratio: Number.NaN },
            { kind: 'split', ratio: 0 }, { kind: 'bonus', ratio: -0.5 },
            { kind: 'dividend', amountPerShareMinorUnits: -500 },
            { kind: 'dividend', amountPerShareMinorUnits: 2.5 },
            { kind: 'dividend', ratio: 2, amountPerShareMinorUnits: 500 },
            { kind: 'split', ratio: 2, amountPerShareMinorUnits: 500 },
            { kind: 'rights', ratio: Number.NaN, accountId: ids.accountId, exercisedQuantity: 999, subscriptionPriceMinorUnits: 8000 },
            { kind: 'rights', ratio: 0.5, accountId: ids.accountId, exercisedQuantity: 10, subscriptionPriceMinorUnits: 8000, renouncedQuantity: -5, renouncedProceedsMinorUnits: 0 },
            { kind: 'rights', ratio: 0.5, accountId: 'no-such-account', exercisedQuantity: 1, subscriptionPriceMinorUnits: 8000 },
            { kind: 'rights', ratio: 0.5, accountId: ids.accountId, exercisedQuantity: 1, subscriptionPriceMinorUnits: 8000, renouncedProceedsMinorUnits: 100 },
        ];
        for (const extra of invalid) {
            expect(() => base(ids, [buy(ids)], { corporateActions: [action(ids, extra)] }))
                .toThrow(RangeError);
        }
    });

    it('semantic duplicate corporate action refused despite different eventId/recordedAt', () => {
        const ids = setup();
        const split = action(ids, { kind: 'split', ratio: 2, eventId: 'split-a' });
        expect(() => base(ids, [buy(ids)], {
            corporateActions: [
                split,
                { ...split, eventId: 'split-b', evidenceId: 'ev-b', recordedAt: new Date('2025-06-02') },
            ],
        })).toThrow(/duplicates an earlier split/);
    });

    it('same-eventId correction supersedes instead of double-applying', () => {
        const ids = setup();
        const report = base(ids, [buy(ids)], {
            corporateActions: [
                action(ids, { kind: 'split', ratio: 2, eventId: 'split-a' }),
                action(ids, {
                    kind: 'split', ratio: 4, eventId: 'split-a',
                    recordedAt: new Date('2025-06-02'),
                }),
            ],
        });
        // Only the corrected 4:1 version applies: 10 -> 40, not 80.
        expect(report.lots[0]?.remainingQuantity).toBe(40);
    });

    it('fails closed: duplicate transaction id, transfer and valuation currency', () => {
        const ids = setup();
        const purchase = buy(ids);
        expect(() => base(ids, [purchase, purchase])).toThrow(/duplicate transaction IDs/);
        const usdAccountId = Identifier.create();
        expect(() => base(ids, [
            buy(ids),
            tx(ids, InvestmentTransactionType.Transfer, '2025-06-01', 0, 4, undefined,
                { destinationAccountId: usdAccountId.toString() }),
        ], {
            accounts: [ids.account, { id: usdAccountId, currency: Currency.USD }],
        })).toThrow(/must share a currency/);
        expect(() => base(ids, [buy(ids)], {
            valuations: [{
                instrumentId: ids.instrumentId, price: new Money(60, Currency.USD),
                asOf: new Date('2026-12-01'), recordedAt: new Date('2026-12-01'),
                sourceType: 'manual', sourceName: 'fixture',
            }],
        })).toThrow(/valuation currency must match/);
    });

    it('multi-currency summary is per-currency, never added together', () => {
        const ids = setup();
        const usdAccountId = Identifier.create();
        const usdInstrumentId = Identifier.create();
        const usdTx = (type: InvestmentTransactionType, date: string, cash: number, qty: number, price: number): InvestmentTransaction =>
            new InvestmentTransaction({
                id: Identifier.create(), accountId: usdAccountId.toString(),
                instrumentId: usdInstrumentId.toString(), type,
                date: new Date(date), recordedAt: new Date(date),
                cashAmount: new Money(cash, Currency.USD),
                quantity: qty, unitPrice: new Money(price, Currency.USD),
            });
        const report = analyzeTaxLots({
            accounts: [ids.account, { id: usdAccountId, currency: Currency.USD }],
            instruments: [
                { id: ids.instrument.id, name: 'INR Equity', currency: Currency.INR, assetClass: 'Equity' },
                { id: usdInstrumentId, name: 'USD Equity', currency: Currency.USD, assetClass: 'Equity' },
            ],
            transactions: [
                buy(ids),
                tx(ids, InvestmentTransactionType.Sale, '2025-06-01', 1500, 10, 150),
                usdTx(InvestmentTransactionType.Purchase, '2025-01-01', -1000, 10, 100),
                usdTx(InvestmentTransactionType.Sale, '2025-06-01', 1500, 10, 150),
            ],
            valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(report.summary.currency).toBeNull();
        expect(report.summary.realizedShortTermPaise).toBeNull();
        expect(report.summaryByCurrency).toEqual([
            expect.objectContaining({ currency: Currency.INR, realizedShortTermPaise: 50000 }),
            expect.objectContaining({ currency: Currency.USD, realizedShortTermPaise: 50000 }),
        ]);
        expect(report.warnings.join(' ')).toContain('never added together');
    });
});

describe('fix2 slice B: correction lots and rights record date', () => {
    const correction = (
        ids: Ids, basis: InvestmentTransaction, type: InvestmentTransactionType,
        cash: number, quantity: number, unitPrice: number,
    ): InvestmentTransaction => tx(ids, type, basis.date.toISOString(), cash, quantity, unitPrice, {
        recordedAt: new Date('2026-06-01T00:00:00.000Z'),
        correctionOfTransactionId: basis.id.toString(),
        provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-fix2b' },
    });
    const rightsAction = (ids: Ids, extra: object = {}): Record<string, unknown> => ({
        instrumentId: ids.instrumentId, kind: 'rights', ratio: 0.5,
        accountId: ids.accountId, exercisedQuantity: 3,
        subscriptionPriceMinorUnits: 8000,
        renouncedQuantity: 1, renouncedProceedsMinorUnits: 1500,
        recordDate: new Date('2026-02-01'),
        date: new Date('2026-03-01'), recordedAt: new Date('2026-03-02'),
        eventId: 'rights-fix2b',
        ...extra,
    });

    it('excess-sale correction restores original lots instead of opening a sale-price lot', () => {
        const ids = setup();
        const buy = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100);
        const sale = tx(ids, InvestmentTransactionType.Sale, '2026-01-10', 1500, 10, 150);
        const fix = correction(ids, sale, InvestmentTransactionType.Purchase, -600, 4, 150);
        const report = base(ids, [buy, sale, fix]);
        // True sale is 6 @150 against the 2024 lot: gain 300, 4 remain @100.
        expect(report.disposals).toHaveLength(1);
        expect(report.disposals[0]).toMatchObject({
            quantity: 6, proceedsPaise: 90000, costBasisPaise: 60000,
            gainPaise: 30000, classification: 'long-term',
        });
        expect(report.lots).toHaveLength(1);
        expect(report.lots[0]).toMatchObject({
            remainingQuantity: 4, unitCostPaise: 10000,
            acquisitionDate: '2024-01-01T00:00:00.000Z',
        });
        expect(report.warnings.join(' ')).toContain('folded into basis transaction');
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions: [buy, sale, fix], valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(positions[0]?.quantity).toBe(4);
        expect(positions[0]?.costBasis.amount).toBe(400);
        expect(positions[0]?.realizedGain.amount).toBe(300);
    });

    it('excess-purchase correction shrinks the basis lot, never consuming earlier lots', () => {
        const ids = setup();
        const earlier = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -500, 10, 50);
        const buy = tx(ids, InvestmentTransactionType.Purchase, '2024-06-01', -1000, 10, 100);
        const fix = correction(ids, buy, InvestmentTransactionType.Sale, 400, 4, 100);
        const sale = tx(ids, InvestmentTransactionType.Sale, '2025-01-10', 1500, 10, 150);
        const report = base(ids, [earlier, buy, fix, sale]);
        // No correction disposal; the real sale consumes the 50-cost lot.
        expect(report.disposals).toHaveLength(1);
        expect(report.disposals[0]).toMatchObject({ quantity: 10, gainPaise: 100000 });
        const open = report.lots.filter((lot) => lot.remainingQuantity > 0);
        expect(open).toHaveLength(1);
        expect(open[0]).toMatchObject({ remainingQuantity: 6, unitCostPaise: 10000 });
    });

    it('shortfall corrections grow the basis event at its own price and date', () => {
        const ids = setup();
        const buy = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -600, 6, 100);
        const fix = correction(ids, buy, InvestmentTransactionType.Purchase, -400, 4, 100);
        const report = base(ids, [buy, fix]);
        expect(report.lots).toHaveLength(1);
        expect(report.lots[0]).toMatchObject({
            originalQuantity: 10, remainingQuantity: 10, unitCostPaise: 10000,
            acquisitionDate: '2024-01-01T00:00:00.000Z',
        });
    });

    it('correction recorded after the cutoff does not restate point-in-time lots', () => {
        const ids = setup();
        const buy = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100);
        const sale = tx(ids, InvestmentTransactionType.Sale, '2026-01-10', 1500, 10, 150);
        const fix = correction(ids, sale, InvestmentTransactionType.Purchase, -600, 4, 150);
        const report = base(ids, [buy, sale, fix], {
            recordedAtCutoff: new Date('2026-03-01T00:00:00.000Z'),
        });
        expect(report.disposals[0]).toMatchObject({ quantity: 10, gainPaise: 50000 });
        expect(report.lots[0]?.remainingQuantity).toBe(0);
    });

    it('fails closed on price-mismatched, negative and unknown-basis corrections', () => {
        const ids = setup();
        const buy = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100);
        const priceFix = correction(ids, buy, InvestmentTransactionType.Sale, 480, 4, 120);
        expect(() => base(ids, [buy, priceFix])).toThrow(/flag-for-review/);
        const negativeFix = correction(ids, buy, InvestmentTransactionType.Sale, 1200, 12, 100);
        expect(() => base(ids, [buy, negativeFix])).toThrow(/negative corrected quantity/);
        const orphan = tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -400, 4, 100, {
            correctionOfTransactionId: 'no-such-basis',
            provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-x' },
        });
        expect(() => base(ids, [buy, orphan])).toThrow(/unknown basis/);
    });

    it('rights entitlement is reconstructed at record date, not allotment', () => {
        const ids = setup();
        const transactions = [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
            // Sold after record date: allotment open quantity is 4
            // (entitlement would be 2), record-date entitlement is 5.
            tx(ids, InvestmentTransactionType.Sale, '2026-02-15', 720, 6, 120),
        ];
        const report = base(ids, transactions, { corporateActions: [rightsAction(ids)] });
        const lot = report.lots.find((entry) => entry.unitCostPaise === 8000);
        expect(lot?.remainingQuantity).toBe(3);
        expect(lot?.history[0]?.note).toContain('record-date holdings 10');
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions, valuations: [],
            corporateActions: [rightsAction(ids) as never],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(positions[0]?.quantity).toBe(7);
        expect(positions[0]?.costBasis.amount).toBe(640);
    });

    it('shares bought after record date create no entitlement', () => {
        const ids = setup();
        const transactions = [
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2026-02-15', -2400, 20, 120),
        ];
        expect(() => base(ids, transactions, {
            corporateActions: [rightsAction(ids, { exercisedQuantity: 6, renouncedQuantity: 0, renouncedProceedsMinorUnits: 0 })],
        })).toThrow(/exceeds evidenced entitlement/);
    });

    it('rights without record date and intervening split fail closed labelled', () => {
        const ids = setup();
        const buy = [tx(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100)];
        const noRecord = rightsAction(ids);
        delete noRecord['recordDate'];
        expect(() => base(ids, buy, { corporateActions: [noRecord] }))
            .toThrow(/requires an evidenced recordDate/);
        expect(() => base(ids, buy, {
            corporateActions: [
                rightsAction(ids),
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: new Date('2026-02-15'), recordedAt: new Date('2026-02-15'),
                    eventId: 'split-between',
                },
            ],
        })).toThrow(/between the record date and allotment/);
    });
});

describe('analyzeTaxLots at scale', () => {
    it('disposes FIFO lots in linear time (20k buys then 20k sells)', () => {
        // Same quadratic-scan regression guard as the ledger
        // engine: sales used to rescan consumed lots and re-reduce
        // the open quantity on every disposal.
        const ids = setup();
        const lots = 20_000;
        const transactions: InvestmentTransaction[] = [];
        for (let i = 0; i < lots; i += 1) {
            transactions.push(tx(ids, InvestmentTransactionType.Purchase, '2025-01-01T00:00:00.000Z', -100, 1, 100));
        }
        for (let i = 0; i < lots; i += 1) {
            transactions.push(tx(ids, InvestmentTransactionType.Sale, '2025-06-01T00:00:00.000Z', 110, 1, 110));
        }
        const started = performance.now();
        const result = base(ids, transactions);
        const elapsedMs = performance.now() - started;
        expect(result.disposals).toHaveLength(lots);
        expect((result.summary.realizedShortTermPaise ?? 0)
            + (result.summary.realizedLongTermPaise ?? 0))
            .toBe(lots * 1000);
        expect(elapsedMs).toBeLessThan(15_000);
    }, 30_000);
});

describe('fin-intel slice B: drilldown to lots, events and evidence', () => {
    const rights = (ids: Ids, extra: object = {}): Record<string, unknown> => ({
        instrumentId: ids.instrumentId, kind: 'rights', ratio: 0.5,
        accountId: ids.accountId, exercisedQuantity: 3,
        subscriptionPriceMinorUnits: 8000,
        renouncedQuantity: 1, renouncedProceedsMinorUnits: 1500,
        recordDate: new Date('2026-02-01'),
        date: new Date('2026-03-01'), recordedAt: new Date('2026-03-02'),
        eventId: 'rights-fi-b', evidenceId: 'ev-rights-fi-b',
        ...extra,
    });
    const buy10 = (ids: Ids): InvestmentTransaction =>
        tx(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100);

    it('partial exercise + renounce + lapse reconciles and drills to evidence', () => {
        const ids = setup();
        const report = base(ids, [buy10(ids)], { corporateActions: [rights(ids)] });
        expect(report.rightsEvents).toHaveLength(1);
        const event = report.rightsEvents[0];
        expect(event).toMatchObject({
            eventId: 'rights-fi-b', evidenceId: 'ev-rights-fi-b',
            recordQuantity: 10, ratio: 0.5, entitlementQuantity: 5,
            exercisedQuantity: 3, renouncedQuantity: 1, lapsedQuantity: 1,
            subscriptionPricePaise: 8000, subscriptionCostPaise: 24000,
            renouncedProceedsPaise: 1500,
        });
        expect((event?.exercisedQuantity ?? 0) + (event?.renouncedQuantity ?? 0)
            + (event?.lapsedQuantity ?? 0)).toBe(event?.entitlementQuantity);
        const lot = report.lots.find((entry) => entry.lotId === event?.lotId);
        expect(lot).toMatchObject({
            sourceKind: 'rights', evidenceId: 'ev-rights-fi-b', parentLotId: null,
            remainingQuantity: 3, unitCostPaise: 8000,
        });
        expect(lot?.history[0]).toMatchObject({ evidenceId: 'ev-rights-fi-b', basisQuantity: 10 });
        // Renunciation proceeds are a disclosed figure, not a gain.
        expect(report.summary.rightsRenunciationProceedsPaise).toBe(1500);
        expect(report.summaryByCurrency[0]?.rightsRenunciationProceedsPaise).toBe(1500);
        expect(report.summary.realizedShortTermPaise).toBe(0);
        expect(report.assumptions.join(' ')).toContain('not classified');
        // Canonical ledger position carries the same drilled event.
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions: [buy10(ids)], valuations: [],
            corporateActions: [rights(ids) as never],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(positions[0]?.rightsEvents[0]).toMatchObject({
            eventId: 'rights-fi-b', evidenceId: 'ev-rights-fi-b',
            recordQuantity: 10, entitlementQuantity: 5,
            exercisedQuantity: 3, renouncedQuantity: 1, lapsedQuantity: 1,
            subscriptionCostMinorUnits: 24000, renouncedProceedsMinorUnits: 1500,
        });
    });

    it('entirely lapsed and renounced-only issues remain auditable, no lot invented', () => {
        const ids = setup();
        const lapsed = base(ids, [buy10(ids)], {
            corporateActions: [rights(ids, {
                exercisedQuantity: 0, renouncedQuantity: 0, renouncedProceedsMinorUnits: 0,
            })],
        });
        expect(lapsed.lots).toHaveLength(1);
        expect(lapsed.rightsEvents[0]).toMatchObject({
            entitlementQuantity: 5, exercisedQuantity: 0, renouncedQuantity: 0,
            lapsedQuantity: 5, subscriptionCostPaise: 0, lotId: null,
        });
        expect(lapsed.summary.rightsRenunciationProceedsPaise).toBe(0);

        const renouncedOnly = base(ids, [buy10(ids)], {
            corporateActions: [rights(ids, {
                exercisedQuantity: 0, renouncedQuantity: 5, renouncedProceedsMinorUnits: 7500,
            })],
        });
        expect(renouncedOnly.lots).toHaveLength(1);
        expect(renouncedOnly.rightsEvents[0]).toMatchObject({
            exercisedQuantity: 0, renouncedQuantity: 5, lapsedQuantity: 0, lotId: null,
        });
        expect(renouncedOnly.summary.rightsRenunciationProceedsPaise).toBe(7500);
        expect(renouncedOnly.summary.currency).toBe(Currency.INR);
    });

    it('fails closed: renunciation proceeds with nothing renounced', () => {
        const ids = setup();
        const bad = rights(ids, { renouncedQuantity: 0, renouncedProceedsMinorUnits: 1500 });
        expect(() => base(ids, [buy10(ids)], { corporateActions: [bad] }))
            .toThrow(/complete evidence/);
        expect(() => analyzeInvestmentLedger({
            accounts: [ids.account], instruments: [ids.instrument],
            transactions: [buy10(ids)], valuations: [],
            corporateActions: [bad as never],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        })).toThrow(/complete evidence/);
    });

    it('split/bonus between record date and allotment refused; split after allotment restates rights lot', () => {
        const ids = setup();
        for (const kind of ['split', 'bonus'] as const) {
            expect(() => base(ids, [buy10(ids)], {
                corporateActions: [
                    rights(ids),
                    {
                        instrumentId: ids.instrumentId, kind, ratio: kind === 'split' ? 2 : 1,
                        date: new Date('2026-02-15'), recordedAt: new Date('2026-02-15'),
                        eventId: `${kind}-between`,
                    },
                ],
            })).toThrow(/between the record date and allotment/);
        }
        const report = base(ids, [buy10(ids)], {
            corporateActions: [
                rights(ids, { exercisedQuantity: 5, renouncedQuantity: 0, renouncedProceedsMinorUnits: 0 }),
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: new Date('2026-04-01'), recordedAt: new Date('2026-04-01'),
                    eventId: 'split-after', evidenceId: 'ev-split-after',
                },
            ],
        });
        const rightsLot = report.lots.find((lot) => lot.sourceKind === 'rights');
        expect(rightsLot).toMatchObject({ remainingQuantity: 10, unitCostPaise: 4000, remainingCostBasisPaise: 40000 });
        expect(rightsLot?.history.at(-1)).toMatchObject({
            type: 'split-adjusted', evidenceId: 'ev-split-after',
            quantityBefore: 5, quantityAfter: 10, unitCostPaiseBefore: 8000, unitCostPaise: 4000,
        });
    });

    it('record-date convention: same-day trades count; transfer after record date keeps evidenced account', () => {
        const ids = setup();
        // Bought on the record date itself: entitlement sees it
        // (snapshot after same-day transactions, documented).
        const sameDay = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2026-02-01', -1000, 10, 100),
        ], { corporateActions: [rights(ids)] });
        expect(sameDay.rightsEvents[0]?.recordQuantity).toBe(10);
        // Sold on the record date: entitlement does not see them.
        expect(() => base(ids, [
            buy10(ids),
            tx(ids, InvestmentTransactionType.Sale, '2026-02-01', 1200, 10, 120),
        ], { corporateActions: [rights(ids)] })).toThrow(/exceeds evidenced entitlement/);
        // Transferred out between record date and allotment: the
        // evidenced account still receives the exercised lot.
        const moved = base(ids, [
            buy10(ids),
            tx(ids, InvestmentTransactionType.Transfer, '2026-02-15', 0, 10, undefined,
                { destinationAccountId: ids.account2Id }),
        ], { corporateActions: [rights(ids)] });
        expect(moved.rightsEvents[0]).toMatchObject({ recordQuantity: 10, exercisedQuantity: 3 });
        expect(moved.lots.find((lot) => lot.sourceKind === 'rights')?.accountId).toBe(ids.accountId);
    });

    it('dividend income drills to events summing to the summary; double count warns', () => {
        const ids = setup();
        const report = base(ids, [
            buy10(ids),
            tx(ids, InvestmentTransactionType.Dividend, '2026-07-10', 50),
        ], {
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'dividend', amountPerShareMinorUnits: 500,
                date: new Date('2026-07-01'), recordedAt: new Date('2026-07-01'),
                eventId: 'div-fi-b', evidenceId: 'ev-div-fi-b',
            }],
        });
        expect(report.dividendEvents).toHaveLength(2);
        expect(report.dividendEvents[0]).toMatchObject({
            sourceKind: 'corporate-action', sourceId: 'div-fi-b', evidenceId: 'ev-div-fi-b',
            quantity: 10, amountPerSharePaise: 500, amountPaise: 5000,
        });
        expect(report.dividendEvents[1]).toMatchObject({
            sourceKind: 'ledger-transaction', quantity: null,
            amountPerSharePaise: null, amountPaise: 5000,
        });
        expect(report.dividendEvents.reduce((sum, e) => sum + e.amountPaise, 0))
            .toBe(report.summary.dividendIncomePaise);
        expect(report.warnings.join(' ')).toContain('Possible dividend double count');
        expect(report.warnings.join(' ')).toContain('div-fi-b');
    });

    it('disposal and unrealised figures carry unit prices, threshold and valuation source', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Sale, '2026-01-10', 600, 4, 150),
        ], {
            valuations: [{
                instrumentId: ids.instrumentId, price: new Money(160, Currency.INR),
                asOf: new Date('2026-12-01'), recordedAt: new Date('2026-12-01'),
                sourceType: 'manual', sourceName: 'owner-entry',
            }],
        });
        expect(report.disposals[0]).toMatchObject({
            unitProceedsPaise: 15000, unitCostPaise: 10000, longTermAfterDays: 365,
            classification: 'long-term',
        });
        expect(report.unrealized[0]).toMatchObject({
            unitCostPaise: 10000, valuationUnitPricePaise: 16000,
            valuationSourceName: 'owner-entry', valuationSourceType: 'manual',
            longTermAfterDays: 365,
        });
        expect(() => base(ids, [buy10(ids)], {
            valuations: [{
                instrumentId: ids.instrumentId, price: new Money(160, Currency.INR),
                asOf: new Date('2026-12-01'), recordedAt: new Date('2026-12-01'),
                sourceType: 'manual', sourceName: '  ',
            }],
        })).toThrow(/source name cannot be empty/);
    });

    it('every lot history reconciles to remaining quantity, incl. partial transfer', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Sale, '2024-06-01', 480, 4, 120),
            tx(ids, InvestmentTransactionType.Transfer, '2024-07-01', 0, 2, undefined,
                { destinationAccountId: ids.account2Id }),
        ], {
            corporateActions: [
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: new Date('2025-01-01'), recordedAt: new Date('2025-01-01'),
                    eventId: 'split-fi-b', evidenceId: 'ev-split-fi-b',
                },
                {
                    instrumentId: ids.instrumentId, kind: 'bonus', ratio: 1,
                    date: new Date('2025-06-01'), recordedAt: new Date('2025-06-01'),
                    eventId: 'bonus-fi-b', evidenceId: 'ev-bonus-fi-b',
                },
            ],
        });
        for (const lot of report.lots) {
            const deltaSum = lot.history.reduce((sum, h) => sum + h.quantityDelta, 0);
            expect(deltaSum, lot.lotId).toBe(lot.remainingQuantity);
        }
        const moved = report.lots.find((lot) => lot.sourceKind === 'transfer-split');
        expect(moved?.parentLotId).toBeTruthy();
        expect(moved?.history).toHaveLength(2); // transferred-in, then split-adjusted
        expect(moved?.history[0]).toMatchObject({
            type: 'transferred-in', counterpartyAccountId: ids.accountId,
        });
        const bonus = report.lots.find((lot) => lot.sourceKind === 'bonus');
        expect(bonus?.evidenceId).toBe('ev-bonus-fi-b');
        expect(bonus?.history[0]?.basisQuantity).toBeGreaterThan(0);
    });

    it('rights lot disposal drills through FIFO after older lots', () => {
        const ids = setup();
        const report = base(ids, [
            buy10(ids),
            tx(ids, InvestmentTransactionType.Sale, '2026-06-01', 1560, 13, 120),
        ], { corporateActions: [rights(ids)] });
        expect(report.disposals).toHaveLength(2);
        expect(report.disposals[1]).toMatchObject({
            quantity: 3, unitCostPaise: 8000, costBasisPaise: 24000,
            lotId: report.rightsEvents[0]?.lotId,
        });
    });
});

describe('bonus pro-rata date inheritance (ruling 3A)', () => {
    function bonus(ids: Ids, ratio: number, date = '2026-06-01'): object {
        return {
            instrumentId: ids.instrumentId, kind: 'bonus', ratio,
            date: new Date(date), recordedAt: new Date(date), eventId: 'bonus-3a',
        };
    }
    function twoLots(ids: Ids): InvestmentTransaction[] {
        return [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2026-01-01', -3600, 30, 120),
        ];
    }

    it('splits bonus pro-rata across lots with different dates, exact integer quantities', () => {
        const ids = setup();
        const report = base(ids, twoLots(ids), { corporateActions: [bonus(ids, 0.5)] });
        const subLots = report.lots.filter((lot) => lot.sourceKind === 'bonus');
        expect(subLots).toHaveLength(2);
        // 10 x 0.5 = 5 inheriting 2024-01-01; 30 x 0.5 = 15
        // inheriting 2026-01-01; both zero cost (ruling 2A).
        expect(subLots[0]).toMatchObject({
            originalQuantity: 5, remainingQuantity: 5, unitCostPaise: 0,
            acquisitionDate: '2024-01-01T00:00:00.000Z',
            parentLotId: report.lots[0]?.lotId,
        });
        expect(subLots[1]).toMatchObject({
            originalQuantity: 15, remainingQuantity: 15, unitCostPaise: 0,
            acquisitionDate: '2026-01-01T00:00:00.000Z',
            parentLotId: report.lots[1]?.lotId,
        });
        expect(subLots[0]?.history[0]).toMatchObject({ type: 'bonus-created', basisQuantity: 10 });
        expect(subLots[1]?.history[0]).toMatchObject({ type: 'bonus-created', basisQuantity: 30 });
        expect(subLots[0]?.history[0]?.note).toContain('ruling 4C deferred');
        // Total quantity 40 + 20 bonus; cost basis unchanged.
        expect(report.lots.reduce((sum, lot) => sum + lot.remainingQuantity, 0)).toBe(60);
        expect(report.lots.reduce((sum, lot) => sum + lot.remainingCostBasisPaise, 0)).toBe(460000);
        // Holding period runs from the inherited date: as of
        // 2026-12-19 the 2024 sub-lot is long-term (1083 days) and
        // the 2026 sub-lot short-term (352 days), where action-date
        // dating (2026-06-01) would make both short-term.
        const unrealizedBonus = report.unrealized.filter(
            (entry) => subLots.some((lot) => lot.lotId === entry.lotId),
        );
        expect(unrealizedBonus[0]).toMatchObject({ holdingDays: 1083, classification: 'long-term' });
        expect(unrealizedBonus[1]).toMatchObject({ holdingDays: 352, classification: 'short-term' });
        // Labelled assumption in assumptions and warnings; the
        // confirmed zero-cost rule stays a disclosure only.
        expect(report.assumptions.join(' ')).toContain('accounting assumption pending tax-rule confirmation');
        expect(report.warnings.join(' ')).toContain('Bonus shares inherit acquisition dates pro-rata');
        expect(report.disclosures.join(' ')).toContain('owner-confirmed rule 2A');
        expect(report.ruleSet.version).toBe('2');
    });

    it('exact integer allocation at a fractional ratio', () => {
        const ids = setup();
        const report = base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1200, 12, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2025-01-01', -3360, 28, 120),
        ], { corporateActions: [bonus(ids, 0.25)] });
        const subLots = report.lots.filter((lot) => lot.sourceKind === 'bonus');
        expect(subLots.map((lot) => lot.remainingQuantity)).toEqual([3, 7]);
        expect(subLots.map((lot) => lot.acquisitionDate)).toEqual([
            '2024-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z',
        ]);
    });

    it('disposal of a bonus sub-lot measures holding from the inherited date', () => {
        const ids = setup();
        const transactions = [
            ...twoLots(ids),
            tx(ids, InvestmentTransactionType.Sale, '2026-12-01', 6750, 45, 150),
        ];
        const actions = [bonus(ids, 0.5)];
        const report = base(ids, transactions, { corporateActions: actions });
        // FIFO: 10 + 30 originals, then the 5-share 2024 bonus
        // sub-lot; 1065 days held, long-term, zero cost.
        expect(report.disposals).toHaveLength(3);
        expect(report.disposals[2]).toMatchObject({
            quantity: 5, acquisitionDate: '2024-01-01T00:00:00.000Z',
            holdingDays: 1065, classification: 'long-term',
            unitCostPaise: 0, costBasisPaise: 0, gainPaise: 75000,
        });
        expect(report.summary.realizedLongTermPaise).toBe(50000 + 75000);
        expect(report.summary.realizedShortTermPaise).toBe(90000);
        // Canonical ledger engine agrees on realised gain, open
        // quantity/basis and open lot count.
        const positions = analyzeInvestmentLedger({
            accounts: [ids.account, ids.account2],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
            corporateActions: actions as never,
        });
        expect(positions[0]?.realizedGain.amount).toBe(2150);
        expect(positions[0]?.quantity).toBe(15);
        expect(positions[0]?.costBasis.amount).toBe(0);
        expect(positions[0]?.openLotCount).toBe(1);
    });

    it('fails closed on ambiguous pro-rata allocation even when the total is whole', () => {
        const ids = setup();
        // 3 + 3 shares at ratio 0.5: total entitlement 3 is whole,
        // but each lot earns 1.5 — no whole-share assignment to
        // inherited dates exists without inventing a rounding rule.
        expect(() => base(ids, [
            tx(ids, InvestmentTransactionType.Purchase, '2024-01-01', -300, 3, 100),
            tx(ids, InvestmentTransactionType.Purchase, '2025-01-01', -360, 3, 120),
        ], { corporateActions: [bonus(ids, 0.5)] })).toThrow(/ambiguous/);
    });

    it('action-date rule remains configurable and is labelled as such', () => {
        const ids = setup();
        const rules: TaxRuleSet = {
            ...ASSUMPTION_DEFAULT_TAX_RULE_SET, bonusAcquisitionDate: 'action-date',
        };
        const report = base(ids, twoLots(ids), {
            corporateActions: [bonus(ids, 0.5)], taxRules: rules,
        });
        const subLots = report.lots.filter((lot) => lot.sourceKind === 'bonus');
        expect(subLots).toHaveLength(1);
        expect(subLots[0]).toMatchObject({
            remainingQuantity: 20, unitCostPaise: 0, parentLotId: null,
            acquisitionDate: '2026-06-01T00:00:00.000Z',
        });
        expect(report.assumptions.join(' ')).toContain('action-date');
        expect(report.warnings.join(' ')).not.toContain('inherit acquisition dates pro-rata');
    });

    it.each(['status', 'transferTreatment', 'bonusAcquisitionDate'])('rejects invalid or absent %s before replay', (field) => {
        const ids = setup();
        for (const value of [undefined, null, false, '', 'unknown']) {
            const taxRules = { ...ASSUMPTION_DEFAULT_TAX_RULE_SET, [field]: value };
            expect(() => base(ids, [], { taxRules })).toThrow(new RegExp(field + ' must be'));
        }
    });

    it('accepts the alternative declared transfer and status values unchanged', () => {
        const taxRules: TaxRuleSet = {
            ...ASSUMPTION_DEFAULT_TAX_RULE_SET,
            status: 'owner-confirmed',
            transferTreatment: 'disposal-and-reacquisition',
        };
        const report = base(setup(), [], { taxRules });
        expect(report.ruleSet.status).toBe('owner-confirmed');
        expect(report.assumptions).toContain('Transfers between own accounts: disposal-and-reacquisition.');
    });

    it('unknown bonusAcquisitionDate rule value fails closed', () => {
        const ids = setup();
        const rules = {
            ...ASSUMPTION_DEFAULT_TAX_RULE_SET, bonusAcquisitionDate: 'earliest-lot',
        } as unknown as TaxRuleSet;
        expect(() => base(ids, twoLots(ids), { taxRules: rules }))
            .toThrow(/bonusAcquisitionDate must be/);
    });
});
