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

import { analyzeConsolidatedPerformance } from '../src/ConsolidatedPerformance.js';
import {
    analyzeInvestmentLedger,
    analyzeInvestmentLedgerSeries,
    type InvestmentCorporateAction,
    type InvestmentLedgerPosition,
    type InvestmentLedgerSeriesInput,
    type InvestmentValuationObservation,
} from '../src/InvestmentLedgerAnalysis.js';

/**
 * Wave K3: incremental per-date FIFO replay. The series engine
 * must be indistinguishable from replaying
 * `analyzeInvestmentLedger` from scratch at each date
 * (as-of = recorded-at cutoff = date): exact paise, lot
 * identity/order, corporate actions, bonus relief order and
 * fail-closed refusals — while touching each ledger event once.
 */

interface Ids {
    account: InvestmentAccount;
    accountB: InvestmentAccount;
    instrument: InvestmentInstrument;
    instrumentY: InvestmentInstrument;
    accountId: string;
    accountBId: string;
    instrumentId: string;
    instrumentYId: string;
}

function setup(): Ids {
    const accountId = Identifier.create();
    const accountBId = Identifier.create();
    const instrumentId = Identifier.create();
    const instrumentYId = Identifier.create();
    return {
        account: new InvestmentAccount(
            accountId, 'Brokerage', InvestmentAccountType.Brokerage, Currency.INR, 'Example Broker',
        ),
        accountB: new InvestmentAccount(
            accountBId, 'Demat B', InvestmentAccountType.Brokerage, Currency.INR, 'Example Broker',
        ),
        instrument: new InvestmentInstrument(
            instrumentId, 'Example Equity', InvestmentType.Equity, Currency.INR,
            { symbol: 'EXAMPLE', exchange: 'NSE' },
        ),
        instrumentY: new InvestmentInstrument(
            instrumentYId, 'Second Equity', InvestmentType.Equity, Currency.INR,
            { symbol: 'SECOND', exchange: 'NSE' },
        ),
        accountId: accountId.toString(),
        accountBId: accountBId.toString(),
        instrumentId: instrumentId.toString(),
        instrumentYId: instrumentYId.toString(),
    };
}

interface TxnOptions {
    accountId?: string;
    instrumentId?: string;
    recordedAt?: string;
    destinationAccountId?: string;
    correctionOfTransactionId?: string;
}

function txn(
    ids: Ids,
    type: InvestmentTransactionType,
    date: string,
    cash: number,
    quantity?: number,
    unitPrice?: number,
    options: TxnOptions = {},
): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(),
        accountId: options.accountId ?? ids.accountId,
        instrumentId: options.instrumentId
            ?? (type === InvestmentTransactionType.Deposit
                || type === InvestmentTransactionType.Withdrawal ? '' : ids.instrumentId),
        type,
        date: new Date(date),
        recordedAt: new Date(options.recordedAt ?? date),
        cashAmount: new Money(cash, Currency.INR),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPrice === undefined ? {} : { unitPrice: new Money(unitPrice, Currency.INR) }),
        ...(options.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: options.destinationAccountId }),
        ...(options.correctionOfTransactionId === undefined
            ? {}
            : {
                correctionOfTransactionId: options.correctionOfTransactionId,
                provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-k3' },
            }),
    });
}

function valuation(
    instrumentId: string,
    price: number,
    asOf: string,
    recordedAt = asOf,
): InvestmentValuationObservation {
    return {
        instrumentId,
        price: new Money(price, Currency.INR),
        asOf: new Date(asOf),
        recordedAt: new Date(recordedAt),
        sourceType: 'provider',
        sourceName: 'fixture',
    };
}

/** Series results must deep-equal per-date from-scratch replay. */
function expectSeriesEqualsReplay(
    input: InvestmentLedgerSeriesInput,
    dates: readonly Date[],
): InvestmentLedgerPosition[][] {
    const series = analyzeInvestmentLedgerSeries(input, dates);
    expect(series).toHaveLength(dates.length);
    for (const [index, date] of dates.entries()) {
        expect(series[index]).toEqual(analyzeInvestmentLedger({
            ...input,
            asOfDate: date,
            recordedAtCutoff: date,
        }));
    }
    return series;
}

const d = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

describe('analyzeInvestmentLedgerSeries exactness vs per-date replay', () => {
    it('matches replay across split, bonus, dividend, rights, transfer and valuations', () => {
        const ids = setup();
        const corporateActions: InvestmentCorporateAction[] = [
            {
                instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                date: d('2026-02-01'), recordedAt: d('2026-01-20'), eventId: 'split-x',
            },
            {
                instrumentId: ids.instrumentYId, kind: 'bonus', ratio: 0.5,
                date: d('2026-02-15'), recordedAt: d('2026-02-01'), eventId: 'bonus-y',
            },
            {
                instrumentId: ids.instrumentId, kind: 'dividend',
                amountPerShareMinorUnits: 500,
                date: d('2026-03-01'), recordedAt: d('2026-02-20'), eventId: 'div-x',
            },
            {
                // Entitlement from B's 5 shares at the record date:
                // exercised 3 @ ₹80, renounced 1 for ₹15, lapsed 1.
                instrumentId: ids.instrumentId, kind: 'rights', ratio: 1,
                accountId: ids.accountBId, exercisedQuantity: 3,
                subscriptionPriceMinorUnits: 8000,
                renouncedQuantity: 1, renouncedProceedsMinorUnits: 1500,
                recordDate: d('2026-03-20'), date: d('2026-04-01'),
                recordedAt: d('2026-03-15'), eventId: 'rights-x',
            },
        ];
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account, ids.accountB],
            instruments: [ids.instrument, ids.instrumentY],
            transactions: [
                txn(ids, InvestmentTransactionType.Deposit, '2026-01-01', 100_000),
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-06', -1200, 10, 120),
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-07', -400, 8, 50,
                    { instrumentId: ids.instrumentYId }),
                // Post-split lots 20@50 + 20@60; sell 25@70:
                // cost 1300, gain 450, remaining 15@60.
                txn(ids, InvestmentTransactionType.Sale, '2026-02-10', 1750, 25, 70),
                // Ledger dividend duplicating the CA credit (₹75).
                txn(ids, InvestmentTransactionType.Dividend, '2026-03-05', 75),
                txn(ids, InvestmentTransactionType.Fee, '2026-03-06', -10),
                txn(ids, InvestmentTransactionType.Tax, '2026-03-07', -5),
                txn(ids, InvestmentTransactionType.Interest, '2026-03-08', 3),
                txn(ids, InvestmentTransactionType.Transfer, '2026-03-10', 0, 5, undefined,
                    { destinationAccountId: ids.accountBId }),
                // Y after bonus: 8@50 + 4@0; sell 10@80, cost 400.
                txn(ids, InvestmentTransactionType.Sale, '2026-03-15', 800, 10, 80,
                    { instrumentId: ids.instrumentYId }),
            ],
            valuations: [
                // Recorded after its as-of: invisible at 2026-03-01.
                valuation(ids.instrumentId, 60, '2026-02-28T00:00:00.000Z', '2026-03-05T00:00:00.000Z'),
                valuation(ids.instrumentId, 66, '2026-03-31T00:00:00.000Z'),
                valuation(ids.instrumentId, 70, '2026-04-30T00:00:00.000Z'),
                valuation(ids.instrumentYId, 90, '2026-03-31T00:00:00.000Z'),
            ],
            corporateActions,
            unappliedCorporateActions: [{
                eventId: 'merger-y', evidenceId: 'evidence-merger-y',
                instrumentId: ids.instrumentYId, type: 'merger',
                effectiveAt: '2026-02-01T00:00:00.000Z',
                reason: 'Merger economics are not modelled.',
            }],
        };
        const dates = [
            d('2026-03-31'), d('2025-12-31'), d('2026-01-05'), d('2026-01-31'),
            d('2026-02-01'), d('2026-02-28'), d('2026-03-01'), d('2026-03-10'),
            d('2026-03-31'), d('2026-04-01'), d('2026-05-01'),
        ];
        const series = expectSeriesEqualsReplay(input, dates);
        // Duplicate dates share one result object.
        expect(series[0]).toBe(series[8]);
        expect(series[1]).toEqual([]);

        const final = series[series.length - 1] as InvestmentLedgerPosition[];
        const xA = final.find((p) => p.accountId === ids.accountId && p.instrumentId === ids.instrumentId);
        const xB = final.find((p) => p.accountId === ids.accountBId && p.instrumentId === ids.instrumentId);
        const y = final.find((p) => p.instrumentId === ids.instrumentYId);
        expect(xA?.quantity).toBe(10);
        expect(xA?.costBasis.amount).toBe(600);
        expect(xA?.realizedGain.amount).toBe(450);
        expect(xA?.dividendIncome.amount).toBe(150);
        expect(xA?.fees.amount).toBe(10);
        expect(xA?.taxes.amount).toBe(5);
        expect(xA?.interestIncome.amount).toBe(3);
        expect(xA?.marketValue?.amount).toBe(700);
        expect(xA?.possibleDividendDoubleCounts).toHaveLength(1);
        expect(xA?.possibleDividendDoubleCounts[0]?.amountPaise).toBe(7500);
        expect(xB?.quantity).toBe(8);
        expect(xB?.costBasis.amount).toBe(540);
        expect(xB?.marketValue?.amount).toBe(560);
        expect(xB?.rightsExercisedQuantity).toBe(3);
        expect(xB?.rightsRenunciationProceedsPaise).toBe(1500);
        expect(xB?.rightsEvents).toHaveLength(1);
        expect(y?.quantity).toBe(2);
        expect(y?.costBasis.amount).toBe(0);
        expect(y?.realizedGain.amount).toBe(400);
        expect(y?.marketValue?.amount).toBe(180);
        expect(y?.unappliedCorporateActions.map((entry) => entry.eventId)).toEqual(['merger-y']);
        // Earlier snapshots are not mutated by later advances:
        // rights events appear only from the allotment date.
        const march = series[0] as InvestmentLedgerPosition[];
        expect(march.find((p) => p.accountId === ids.accountBId)?.rightsEvents).toEqual([]);
    });

    it('reproduces the CA acceptance fixture (MV ₹900) at bracketing dates', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Sale, '2026-02-15', 350, 5, 70),
            ],
            valuations: [valuation(ids.instrumentId, 60, '2026-11-30T00:00:00.000Z')],
            corporateActions: [
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: d('2026-02-01'), recordedAt: d('2026-01-16'),
                    eventId: 'event-split-acceptance',
                },
                {
                    instrumentId: ids.instrumentId, kind: 'dividend',
                    amountPerShareMinorUnits: 500,
                    date: d('2026-03-01'), recordedAt: d('2026-02-21'),
                    eventId: 'event-dividend-acceptance',
                },
            ],
        };
        const dates = [d('2026-01-31'), d('2026-02-14'), d('2026-03-01'), d('2026-11-30')];
        const series = expectSeriesEqualsReplay(input, dates);
        const final = series[3]?.[0];
        expect(final?.quantity).toBe(15);
        expect(final?.costBasis.amount).toBe(750);
        expect(final?.realizedGain.amount).toBe(100);
        expect(final?.dividendIncome.amount).toBe(75);
        expect(final?.marketValue?.amount).toBe(900);
        expect(final?.unrealizedGain?.amount).toBe(150);

        // The same fixture through consolidated performance
        // snapshots: exact paise per date, unvalued until the
        // valuation date.
        const performance = analyzeConsolidatedPerformance({
            ...input,
            asOfDate: d('2026-11-30'),
            snapshotDates: dates,
        });
        expect(performance.snapshots.map((s) => s.costBasisPaise))
            .toEqual([100_000, 100_000, 75_000, 75_000]);
        expect(performance.snapshots.map((s) => s.currentValuePaise))
            .toEqual([null, null, null, 90_000]);
        expect(performance.snapshots.map((s) => s.realizedGainPaise))
            .toEqual([0, 0, 10_000, 10_000]);
    });

    it('conserves exact split basis across two FIFO lots and refuses sub-paise restatements', () => {
        for (const ratio of [2, 3, 5, 10]) {
            const ids = setup();
            const replay = (): ReturnType<typeof expectSeriesEqualsReplay> => expectSeriesEqualsReplay({
                accounts: [ids.account], instruments: [ids.instrument], valuations: [],
                transactions: [
                    txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                    txn(ids, InvestmentTransactionType.Purchase, '2026-01-06', -1200, 10, 120),
                    txn(ids, InvestmentTransactionType.Sale, '2026-03-01', 1500, 10 * ratio, 150 / ratio),
                ],
                corporateActions: [{
                    instrumentId: ids.instrumentId, kind: 'split', ratio,
                    date: d('2026-02-01'), recordedAt: d('2026-01-20'), eventId: 'split-control',
                }],
            }, [d('2026-01-31'), d('2026-02-01'), d('2026-03-01')]);
            if (ratio === 3) {
                expect(replay).toThrow(/restated unit cost .*residual/);
                continue;
            }
            const series = replay();
            expect(series.map(row => row[0]?.quantity)).toEqual([20, 20 * ratio, 10 * ratio]);
            expect(series.map(row => row[0]?.costBasis.amount)).toEqual([2200, 2200, 1200]);
        }
    });

    it('preserves bonus sub-lot FIFO relief order (zero-cost lots relieve last)', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-06', -1200, 10, 120),
                txn(ids, InvestmentTransactionType.Sale, '2026-03-01', 3750, 25, 150),
            ],
            valuations: [valuation(ids.instrumentId, 150, '2026-03-31T00:00:00.000Z')],
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'bonus', ratio: 1,
                date: d('2026-02-01'), recordedAt: d('2026-01-20'), eventId: 'bonus-1',
            }],
        };
        const dates = [d('2026-01-31'), d('2026-02-01'), d('2026-03-31')];
        const series = expectSeriesEqualsReplay(input, dates);
        // After 1:1 bonus: 10@100 + 10@120 + 10@0 + 10@0.
        expect(series[1]?.[0]?.quantity).toBe(40);
        expect(series[1]?.[0]?.openLotCount).toBe(4);
        expect(series[1]?.[0]?.costBasis.amount).toBe(2200);
        // Sell 25 relieves both paid lots then 5 zero-cost:
        // gain 3750 - 2200 = 1550; 15 zero-cost shares remain.
        expect(series[2]?.[0]?.quantity).toBe(15);
        expect(series[2]?.[0]?.openLotCount).toBe(2);
        expect(series[2]?.[0]?.costBasis.amount).toBe(0);
        expect(series[2]?.[0]?.realizedGain.amount).toBe(1550);
    });
});

describe('analyzeInvestmentLedgerSeries fallback semantics', () => {
    it('late-recorded early buy restates FIFO relief (per-date replay, not append)', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-02-01', -1000, 10, 100),
                // Dated January, recorded March: invisible in
                // February, then FIFO-first in March.
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-01', -500, 10, 50,
                    { recordedAt: '2026-03-01' }),
                txn(ids, InvestmentTransactionType.Sale, '2026-02-15', 800, 10, 80),
            ],
            valuations: [],
        };
        const dates = [d('2026-02-28'), d('2026-03-15')];
        const series = expectSeriesEqualsReplay(input, dates);
        expect(series[0]?.[0]?.quantity).toBe(0);
        expect(series[0]?.[0]?.realizedGain.amount).toBe(-200);
        expect(series[1]?.[0]?.quantity).toBe(10);
        expect(series[1]?.[0]?.costBasis.amount).toBe(1000);
        expect(series[1]?.[0]?.realizedGain.amount).toBe(300);
    });

    it('trade correction folding applies only once the correction is recorded', () => {
        const ids = setup();
        const sale = txn(ids, InvestmentTransactionType.Sale, '2026-01-10', 1500, 10, 150);
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2024-01-01', -1000, 10, 100),
                sale,
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-10', -600, 4, 150, {
                    recordedAt: '2026-06-01',
                    correctionOfTransactionId: sale.id.toString(),
                }),
            ],
            valuations: [],
        };
        const dates = [d('2026-02-01'), d('2026-07-01')];
        const series = expectSeriesEqualsReplay(input, dates);
        expect(series[0]?.[0]?.quantity).toBe(0);
        expect(series[0]?.[0]?.realizedGain.amount).toBe(500);
        // Folded: true sale is 6@150 against the ₹100 lot.
        expect(series[1]?.[0]?.quantity).toBe(4);
        expect(series[1]?.[0]?.costBasis.amount).toBe(400);
        expect(series[1]?.[0]?.realizedGain.amount).toBe(300);
    });

    it('corporate-action supersession resolves per cutoff', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -3000, 10, 300),
            ],
            valuations: [],
            corporateActions: [
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                    date: d('2026-02-01'), recordedAt: d('2026-01-10'), eventId: 'split-v',
                },
                {
                    instrumentId: ids.instrumentId, kind: 'split', ratio: 3,
                    date: d('2026-02-01'), recordedAt: d('2026-03-01'), eventId: 'split-v',
                },
            ],
        };
        const dates = [d('2026-02-15'), d('2026-03-15')];
        const series = expectSeriesEqualsReplay(input, dates);
        expect(series[0]?.[0]?.quantity).toBe(20);
        expect(series[1]?.[0]?.quantity).toBe(30);
        expect(series[1]?.[0]?.costBasis.amount).toBe(3000);
    });
});

describe('analyzeInvestmentLedgerSeries fail-closed behaviour', () => {
    it('refuses a fractional split only from its effective date', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -505, 5, 101),
            ],
            valuations: [],
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'split', ratio: 2,
                date: d('2026-02-01'), recordedAt: d('2026-01-20'), eventId: 'split-frac',
            }],
        };
        // 5@101 split 2:1 restates unit cost to ₹50.50 (whole
        // paise) and quantity to 10 — representable; use a 3:2
        // split instead for a fractional quantity residual.
        const fractional: InvestmentLedgerSeriesInput = {
            ...input,
            corporateActions: [{
                instrumentId: ids.instrumentId, kind: 'split', ratio: 1.5,
                date: d('2026-02-01'), recordedAt: d('2026-01-20'), eventId: 'split-frac',
            }],
        };
        expect(analyzeInvestmentLedgerSeries(fractional, [d('2026-01-31')])[0]?.[0]?.quantity).toBe(5);
        expect(() => analyzeInvestmentLedgerSeries(fractional, [d('2026-01-31'), d('2026-02-15')]))
            .toThrow(/cannot be applied/);
        expect(() => analyzeInvestmentLedger({
            ...fractional, asOfDate: d('2026-02-15'), recordedAtCutoff: d('2026-02-15'),
        })).toThrow(/cannot be applied/);
    });

    it('refuses an intermediate sale exceeding the position', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Sale, '2026-02-01', 1500, 10, 150),
                txn(ids, InvestmentTransactionType.Sale, '2026-03-01', 150, 1, 150),
                txn(ids, InvestmentTransactionType.Purchase, '2026-04-01', -100, 1, 100),
            ],
            valuations: [],
        };
        expect(analyzeInvestmentLedgerSeries(input, [d('2026-02-15')])[0]?.[0]?.quantity).toBe(0);
        expect(() => analyzeInvestmentLedgerSeries(input, [d('2026-02-15'), d('2026-04-15')]))
            .toThrow(/exceeds the available FIFO position/);
    });

    it('validates future transactions and valuations even for an early date', () => {
        const ids = setup();
        const unknownAccount: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Purchase, '2027-01-05', -1000, 10, 100,
                    { accountId: 'no-such-account' }),
            ],
            valuations: [],
        };
        expect(() => analyzeInvestmentLedgerSeries(unknownAccount, [d('2026-01-31')]))
            .toThrow(/unknown account/);
        const badValuation: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
            ],
            valuations: [valuation('no-such-instrument', 60, '2027-01-01T00:00:00.000Z')],
        };
        expect(() => analyzeInvestmentLedgerSeries(badValuation, [d('2026-01-31')]))
            .toThrow(/unknown instrument/);
    });

    it('refuses invalid dates and replays nothing for no dates', () => {
        const ids = setup();
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [],
            valuations: [],
        };
        expect(() => analyzeInvestmentLedgerSeries(input, [new Date('not-a-date')]))
            .toThrow(/valid as-of date/);
        expect(analyzeInvestmentLedgerSeries(input, [])).toEqual([]);
    });

    it('keeps snapshot-date refusal precedence in consolidated performance', () => {
        const ids = setup();
        const base = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions: [
                txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
                txn(ids, InvestmentTransactionType.Sale, '2026-02-01', 1500, 10, 150),
                txn(ids, InvestmentTransactionType.Sale, '2026-02-10', 150, 1, 150),
                // Dated before the second sale but recorded after
                // the February snapshot: the main replay sees it,
                // the February bitemporal snapshot does not.
                txn(ids, InvestmentTransactionType.Purchase, '2026-02-05', -100, 1, 100,
                    { recordedAt: '2026-03-01' }),
            ],
            valuations: [valuation(ids.instrumentId, 100, '2026-03-31T00:00:00.000Z')],
            asOfDate: d('2026-03-31'),
        };
        // The February snapshot replay refuses (sale exceeds)
        // before the invalid snapshot date is reached.
        expect(() => analyzeConsolidatedPerformance({
            ...base,
            snapshotDates: [d('2026-02-15'), new Date('not-a-date')],
        })).toThrow(/exceeds the available FIFO position/);
        expect(() => analyzeConsolidatedPerformance({
            ...base,
            snapshotDates: [new Date('not-a-date')],
        })).toThrow(/Snapshot dates must be valid dates/);
        expect(() => analyzeConsolidatedPerformance({
            ...base,
            snapshotDates: [d('2026-04-01')],
        })).toThrow(/must not be after the as-of date/);
    });
});

describe('analyzeInvestmentLedgerSeries scale guard', () => {
    function alternatingLedger(ids: Ids, count: number): InvestmentTransaction[] {
        const start = Date.UTC(2000, 0, 1);
        const transactions: InvestmentTransaction[] = [];
        for (let i = 0; i < count; i += 1) {
            const buy = i % 2 === 0;
            const date = new Date(start + i * 86_400_000).toISOString();
            transactions.push(txn(
                ids,
                buy ? InvestmentTransactionType.Purchase : InvestmentTransactionType.Sale,
                date,
                buy ? -1000 : 1100,
                10,
                buy ? 100 : 110,
            ));
        }
        return transactions;
    }

    it('touches each transaction O(1) times across many dates (operation count)', () => {
        const ids = setup();
        const count = 2000;
        const dateCount = 40;
        let accesses = 0;
        const transactions = alternatingLedger(ids, count).map((transaction) =>
            new Proxy(transaction, {
                get(target, property, receiver): unknown {
                    accesses += 1;
                    return Reflect.get(target, property, receiver) as unknown;
                },
            }));
        const start = Date.UTC(2000, 0, 1);
        const dates = Array.from({ length: dateCount }, (_, i) =>
            new Date(start + (i + 1) * 50 * 86_400_000));
        const series = analyzeInvestmentLedgerSeries({
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [],
        }, dates);
        expect(series).toHaveLength(dateCount);
        expect(series[dateCount - 1]?.[0]?.realizedGain.amount).toBe(100_000);
        // Single pass: a constant number of property reads per
        // transaction, independent of the date count (measured
        // ~49 per transaction including backing-store reads
        // through the class getters). Per-date replay would read
        // each transaction once per date — 40 dates at the same
        // per-replay constant is well over a thousand reads per
        // transaction.
        expect(accesses, `transaction property accesses=${String(accesses)}`)
            .toBeLessThan(64 * count);
    });

    it('stays exact at 20k transactions across 100 dates', () => {
        const ids = setup();
        const transactions = alternatingLedger(ids, 20_000);
        const start = Date.UTC(2000, 0, 1);
        const dates = Array.from({ length: 100 }, (_, i) =>
            new Date(start + (i + 1) * 200 * 86_400_000));
        const input: InvestmentLedgerSeriesInput = {
            accounts: [ids.account],
            instruments: [ids.instrument],
            transactions,
            valuations: [valuation(
                ids.instrumentId, 120,
                new Date(start + 20_000 * 86_400_000).toISOString(),
            )],
        };
        const series = analyzeInvestmentLedgerSeries(input, dates);
        const lastDate = dates[dates.length - 1] as Date;
        expect(series[series.length - 1]).toEqual(analyzeInvestmentLedger({
            ...input, asOfDate: lastDate, recordedAtCutoff: lastDate,
        }));
        // 10k round trips, ₹100 gain each, flat at the end.
        expect(series[series.length - 1]?.[0]?.quantity).toBe(0);
        expect(series[series.length - 1]?.[0]?.costBasis.amount).toBe(0);
        expect(series[series.length - 1]?.[0]?.realizedGain.amount).toBe(1_000_000);
        // Mid-series spot check against replay.
        const mid = 49;
        expect(series[mid]).toEqual(analyzeInvestmentLedger({
            ...input,
            asOfDate: dates[mid] as Date,
            recordedAtCutoff: dates[mid] as Date,
        }));
    });
});

// Golden figures use the synthetic transactions from the series fixture above.
// CORP-006 prohibits adding even a nominal successor position or cash credit.
for (const type of ['merger', 'delisting'] as const) {
    it(type + ' evidence preserves the predecessor FIFO history without invented settlement', () => {
        const ids = setup();
        const transactions = [
            txn(ids, InvestmentTransactionType.Deposit, '2026-01-01', 100_000),
            txn(ids, InvestmentTransactionType.Purchase, '2026-01-05', -1000, 10, 100),
            txn(ids, InvestmentTransactionType.Purchase, '2026-01-06', -1200, 10, 120),
            txn(ids, InvestmentTransactionType.Sale, '2026-01-07', 1000, 10, 100),
        ];
        const original = JSON.stringify(transactions);
        const evidence = {
            eventId: type + '-event', evidenceId: type + '-source', type,
            instrumentId: ids.instrumentId, effectiveAt: '2026-02-01T00:00:00.000Z',
            reason: 'CORP-006 unsupported economics',
        };
        const input = {
            accounts: [ids.account], instruments: [ids.instrument, ids.instrumentY], transactions,
            valuations: [valuation(ids.instrumentId, 66, '2026-03-31T00:00:00.000Z')],
            unappliedCorporateActions: [evidence],
        };
        const dates = [d('2026-01-31'), d('2026-02-01'), d('2026-03-31')];
        const series = expectSeriesEqualsReplay(input, dates);
        for (const positions of series) {
            expect(positions).toHaveLength(1);
            expect(positions[0]?.instrumentId).toBe(ids.instrumentId);
            expect(positions[0]?.quantity).toBe(10);
            expect(positions[0]?.openLotCount).toBe(1);
            expect(positions[0]?.costBasis.amount).toBe(1200);
            expect(positions[0]?.realizedGain.amount).toBe(0);
        }
        expect(series[1]?.[0]?.unappliedCorporateActions).toEqual([evidence]);
        expect(series[1]?.[0]?.marketValue).toBeNull();
        expect(series[2]?.[0]?.marketValue?.amount).toBe(660);
        expect(series[2]?.[0]?.unrealizedGain?.amount).toBe(-540);
        expect(JSON.stringify(transactions)).toBe(original);
    });
}
