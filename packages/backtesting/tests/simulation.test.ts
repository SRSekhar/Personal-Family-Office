import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership
} from '../src/contracts.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// All prices are synthetic INR values; every expected cash figure below
// is hand-calculated in the test comments.
//
// Execution model under test: next-eligible-trading-session open.
// A decision at 10:05 on day N fills at the NEXT session's open
// (00:00 on day N+1 in these fixtures), never at the signal bar's close.
// A decision's own orders are pending at that decision: cash and
// holdings at decision N reflect fills from earlier decisions only.
const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN2 = '2026-01-02T00:00:00.000Z';
const OPEN3 = '2026-01-03T00:00:00.000Z';
const OPEN4 = '2026-01-04T00:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 100,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: '2026-01-01T10:05:00.000Z',
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides
    };
}

function membership(overrides: Partial<BacktestUniverseMembership> & { id: string }): BacktestUniverseMembership {
    return {
        instrumentId: 'instrument-1',
        status: 'included',
        effectiveFrom: '2025-01-01T00:00:00.000Z',
        availableAt: '2025-01-01T00:00:00.000Z',
        recordedAt: '2026-01-01T00:00:00.000Z',
        sourceEvidenceId: 'synthetic-evidence-1',
        ...overrides
    };
}

const source = {
    kind: 'user-supplied' as const,
    name: 'Synthetic fixture',
    licenseName: 'Synthetic fixture terms',
    licenseStatus: 'reviewed' as const,
    attributionText: 'Synthetic test data; not live market data.',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    contentDigest: digest,
    licenseReviewedAt: '2026-01-01T00:00:00.000Z',
    pointInTimeStatus: 'per-observation' as const
};

function dataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        contentDigest: digest,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        bars: [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ],
        ...overrides
    };
}

function instrument2Dataset(): BacktestDataset {
    return dataset({
        id: 'dataset-2',
        instrument: { instrumentId: 'instrument-2', name: 'Synthetic Instrument 2', currency: Currency.INR, symbol: 'SYN2', exchange: 'NSE' },
        bars: [
            bar({ instrumentId: 'instrument-2', startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 50, open: 50, high: 55, low: 48, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            bar({ instrumentId: 'instrument-2', startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, close: 55, open: 50, high: 56, low: 50, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            bar({ instrumentId: 'instrument-2', startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, close: 60, open: 55, high: 61, low: 55, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            bar({ instrumentId: 'instrument-2', startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, close: 58, open: 60, high: 62, low: 57, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ]
    });
}

function universe(overrides: Partial<BacktestUniverse> = {}): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })],
        ...overrides
    };
}

function calendar(overrides: Partial<BacktestTradingCalendar> = {}): BacktestTradingCalendar {
    return {
        id: 'calendar-1',
        version: 1,
        exchange: 'NSE',
        interval: '1d',
        marketTimeZone: 'Asia/Kolkata',
        sourceName: 'Synthetic calendar',
        sourceEvidenceId: 'synthetic-calendar-evidence',
        recordedAt: '2026-01-01T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        ...overrides
    };
}

function configuration(overrides: Partial<BacktestRunConfiguration> = {}): BacktestRunConfiguration {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        recordedAtCutoff: CUTOFF,
        currency: Currency.INR,
        initialCapital: { amount: 10000, currency: Currency.INR },
        datasetIds: ['dataset-1'],
        universeId: 'universe-1',
        universeVersion: 1,
        universeSelection: 'point-in-time',
        survivorshipBiasAcknowledged: false,
        calendarId: 'calendar-1',
        calendarVersion: 1,
        strategy: {
            id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest, supportedIntervals: ['1d']
        },
        execution: {
            signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0,
            maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire'
        },
        costModel: { id: 'costs-1', version: '1', currency: Currency.INR, implementationDigest: digest, parametersDigest: digest },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
        ...overrides
    };
}

const strategyDescriptor = {
    id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest
};

function scriptedStrategy(script: Readonly<Record<string, readonly SimulationOrderIntent[]>>): SimulationStrategy {
    return {
        ...strategyDescriptor,
        evaluate: (view) => script[view.decisionAt] ?? []
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const
};

function run(overrides: {
    config?: BacktestRunConfiguration;
    datasets?: readonly BacktestDataset[];
    universeValue?: BacktestUniverse;
    calendarValue?: BacktestTradingCalendar;
    decisionTimes?: readonly string[];
    strategy?: SimulationStrategy;
    assumptions?: typeof zeroAssumptions | Record<string, unknown>;
} = {}): SimulationRunResult {
    return runSimulation({
        configuration: overrides.config ?? configuration(),
        context: {
            datasets: overrides.datasets ?? [dataset()],
            universe: overrides.universeValue ?? universe(),
            calendar: overrides.calendarValue ?? calendar()
        },
        decisionTimes: overrides.decisionTimes ?? [DEC1, DEC2, DEC3, DEC4],
        strategy: overrides.strategy ?? scriptedStrategy({}),
        executionAssumptions: (overrides.assumptions ?? zeroAssumptions) as never
    });
}

describe('historical simulation engine, next-bar-open execution (TIME-005/TIME-006)', () => {
    it('(1) runs multiple sequential decisions with exact buy/sell cash and position accounting at next-bar opens', () => {
        // Buy 10 at D1 decision: fills D2 open 100 -> cash 9000, holdings 10 (seen at D2).
        // D2 value 9000 + 10*110 = 10100. Sell 10 at D3 decision: fills D4 open 90
        // -> cash 9900, holdings 0 (seen after the last decision). Final value 9900.
        const result = run({
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
            })
        });
        expect(result.decisions).toHaveLength(4);
        const buy = result.decisions[0]?.orders[0];
        expect(buy?.status).toBe('filled');
        expect(buy?.signalAt).toBe(DEC1);
        expect(buy?.executionAt).toBe(OPEN2);
        expect(buy?.fillBarStartAt).toBe(OPEN2);
        expect(buy?.fillBarEndAt).toBe(DAY2);
        expect(buy?.referenceOpenMinorUnits).toBe(10_000);
        expect(buy?.executedPriceMinorUnits).toBe(10_000);
        // The D1 decision's own order is still pending: no cash/holdings change yet.
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.decisions[0]?.holdings).toEqual([]);
        expect(result.decisions[0]?.portfolioValueMinorUnits).toBe(1_000_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(900_000);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_010_000);
        const sell = result.decisions[2]?.orders[0];
        expect(sell?.status).toBe('filled');
        expect(sell?.signalAt).toBe(DEC3);
        expect(sell?.executionAt).toBe(OPEN4);
        expect(sell?.executedPriceMinorUnits).toBe(9000);
        expect(result.decisions[2]?.cashMinorUnits).toBe(900_000);
        expect(result.decisions[2]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.decisions[2]?.portfolioValueMinorUnits).toBe(990_000);
        expect(result.decisions[3]?.cashMinorUnits).toBe(990_000);
        expect(result.decisions[3]?.holdings).toEqual([]);
        expect(result.decisions[3]?.portfolioValueMinorUnits).toBe(990_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(result.metrics.finalCashMinorUnits).toBe(990_000);
        expect(result.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(result.metrics.totalCostsMinorUnits).toBe(0);
        // Values 10000, 10100, 9900, 9900: peak 10100, trough 9900.
        expect(result.metrics.maxDrawdown).toBeCloseTo(9900 / 10100 - 1, 10);
        expect(result.metrics.drawdownPeakAt).toBe(DEC2);
        expect(result.metrics.drawdownTroughAt).toBe(DEC3);
        expect(result.metrics.xirr).not.toBeNull();
        expect(result.metrics.xirr ?? 0).toBeLessThan(0);
        expect(result.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(result.executionTiming).toBe('next-bar-open');
        expect(result.survivorshipBiasStatement).toMatch(/not a proof that the underlying universe definition is survivorship-bias-free/i);
        expect(result.datasetVersions).toEqual([{ id: 'dataset-1', version: 1, contentDigest: digest, instrumentId: 'instrument-1' }]);
    });

    it('(2) charges explicit fixed fees, proportional commission and slippage exactly on the actual open fill price', () => {
        // Buy 10 at D1: fills D2 open 100, slippage 100bps -> exec 101. Gross 1010.00,
        // commission 1% = 10.10, fee 2. Cash: 10000 - 1010 - 10.10 - 2 = 8977.90.
        // Slippage cost (101-100)*10 = 10.
        // Sell 10 at D2: fills D3 open 110, slippage 100bps -> exec 108.90. Gross 1089,
        // commission 10.89, fee 2. Cash: 8977.90 + 1089 - 10.89 - 2 = 10054.01.
        // Costs (2+10.10)+(2+10.89)=24.99; slippage 10+11=21.
        const result = run({
            config: configuration({ execution: { signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 100, maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire' } }),
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
            }),
            assumptions: { fixedFeeMinorUnits: 200, proportionalCommissionBasisPoints: 100, slippageBasisPoints: 100, partialFillPolicy: 'partial-fill' as const }
        });
        const buy = result.decisions[0]?.orders[0];
        expect(buy?.executedPriceMinorUnits).toBe(10_100);
        expect(buy?.referenceOpenMinorUnits).toBe(10_000);
        expect(buy?.executionAt).toBe(OPEN2);
        expect(buy?.grossMinorUnits).toBe(101_000);
        expect(buy?.proportionalCommissionMinorUnits).toBe(1010);
        expect(buy?.fixedFeeMinorUnits).toBe(200);
        expect(buy?.slippageMinorUnits).toBe(1000);
        expect(buy?.netCashMinorUnits).toBe(-102_210);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(897_790);
        const sell = result.decisions[1]?.orders[0];
        expect(sell?.executedPriceMinorUnits).toBe(10_890);
        expect(sell?.referenceOpenMinorUnits).toBe(11_000);
        expect(sell?.executionAt).toBe(OPEN3);
        expect(sell?.slippageMinorUnits).toBe(1100);
        expect(sell?.netCashMinorUnits).toBe(108_900 - 200 - 1089);
        expect(result.decisions[2]?.cashMinorUnits).toBe(1_005_401);
        expect(result.metrics.totalCostsMinorUnits).toBe(2499);
        expect(result.metrics.totalSlippageMinorUnits).toBe(2100);
        expect(result.metrics.totalReturn).toBeCloseTo(0.005401, 10);
    });

    it('(3) partially fills a buy when cash after costs runs out and records the shortfall', () => {
        // Capital 1000, buy 100 at D1: fills D2 open 100 with a 2 fee:
        // q=9 costs 900+2=902, q=10 costs 1002 > 1000.
        const result = run({
            config: configuration({ initialCapital: { amount: 1000, currency: Currency.INR } }),
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 100 }] }),
            assumptions: { fixedFeeMinorUnits: 200, proportionalCommissionBasisPoints: 0, slippageBasisPoints: 0, partialFillPolicy: 'partial-fill' as const }
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('partially-filled');
        expect(order?.filledQuantity).toBe(9);
        expect(order?.shortfallQuantity).toBe(91);
        expect(order?.shortfallReasons.join(' ')).toMatch(/cash after costs/i);
        expect(order?.executionAt).toBe(OPEN2);
        expect(result.decisions[0]?.cashMinorUnits).toBe(100_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(100_000 - 90_200);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 9 }]);
    });

    it('(4) partially fills a sell to holdings and never creates a short position', () => {
        const result = run({
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 5 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
            })
        });
        const sell = result.decisions[1]?.orders[0];
        expect(sell?.status).toBe('partially-filled');
        expect(sell?.filledQuantity).toBe(5);
        expect(sell?.shortfallQuantity).toBe(5);
        expect(sell?.shortfallReasons.join(' ')).toMatch(/no short position/i);
        expect(sell?.executionAt).toBe(OPEN3);
        expect(sell?.executedPriceMinorUnits).toBe(11_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(1_000_000 - 50_000);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 5 }]);
        expect(result.decisions[2]?.holdings).toEqual([]);
        expect(result.decisions[2]?.cashMinorUnits).toBe(1_000_000 - 50_000 + 55_000);
    });

    it('(5) rejects an order whose next session has no fill bar instead of filling at a later session or a stale price', () => {
        // Bars D1, D3 and D4 only (D2 missing, coverage partial): the D1 buy's
        // next session is D2, which has no bar, so it is rejected; the engine
        // never skips ahead to D3 to hide the gap. The D2 buy fills at the D3
        // open 110, and the D3 sell fills at the D4 open 90 (after the last
        // decision, before metrics).
        const partial = dataset({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z', status: 'partial', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            datasets: [partial],
            decisionTimes: [DEC1, DEC2, DEC3],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
            })
        });
        const rejected = result.decisions[0]?.orders[0];
        expect(rejected?.status).toBe('rejected');
        expect(rejected?.filledQuantity).toBe(0);
        expect(rejected?.executedPriceMinorUnits).toBeNull();
        expect(rejected?.executionAt).toBeNull();
        expect(rejected?.shortfallReasons.join(' ')).toMatch(/no fill bar.*next eligible trading session ending 2026-01-02T10:00:00.000Z/i);
        expect(result.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[1]?.orders[0]?.executedPriceMinorUnits).toBe(11_000);
        expect(result.decisions[1]?.orders[0]?.executionAt).toBe(OPEN3);
        expect(result.decisions[2]?.cashMinorUnits).toBe(890_000);
        expect(result.decisions[2]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        // Valuation at D3 uses the last visible close (D3, 90): 8900 + 10*90 = 9800.
        expect(result.decisions[2]?.portfolioValueMinorUnits).toBe(980_000);
        const sell = result.decisions[2]?.orders[0];
        expect(sell?.status).toBe('filled');
        expect(sell?.executedPriceMinorUnits).toBe(9000);
        expect(sell?.executionAt).toBe(OPEN4);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
    });

    it('(6) rejects a non-member order and fills it once membership becomes effective and knowable', () => {
        const secondDataset = instrument2Dataset();
        const twoUniverse = universe({
            recordedAt: '2026-01-02T00:00:00.000Z',
            memberships: [
                membership({ id: 'membership-1' }),
                membership({ id: 'membership-2', instrumentId: 'instrument-2', effectiveFrom: '2026-01-03T00:00:00.000Z', availableAt: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' })
            ]
        });
        const result = run({
            config: configuration({ datasetIds: ['dataset-1', 'dataset-2'] }),
            datasets: [dataset(), secondDataset],
            universeValue: twoUniverse,
            decisionTimes: [DEC1, DEC3],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-2', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-2', side: 'buy', quantity: 10 }]
            })
        });
        const early = result.decisions[0]?.orders[0];
        expect(early?.status).toBe('rejected');
        expect(early?.shortfallReasons.join(' ')).toMatch(/not a member/i);
        expect(result.decisions[0]?.memberInstrumentIds).toEqual(['instrument-1']);
        const later = result.decisions[1]?.orders[0];
        expect(later?.status).toBe('filled');
        expect(later?.executedPriceMinorUnits).toBe(6000);
        expect(later?.executionAt).toBe(OPEN4);
        expect(result.decisions[1]?.memberInstrumentIds).toEqual(['instrument-1', 'instrument-2']);
        // Final value: cash 9400 + 10 shares valued at the last visible close (D3, 60) = 10000.
        expect(result.metrics.finalCashMinorUnits).toBe(940_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(7) gives the strategy only the eligible prefix at each decision (TIME-005)', () => {
        const seen: number[] = [];
        const observing: SimulationStrategy = {
            ...strategyDescriptor,
            evaluate: (view) => {
                seen.push(view.bars.length);
                return [];
            }
        };
        run({ strategy: observing });
        expect(seen).toEqual([1, 2, 3, 4]);
    });

    it('(8) withholds a late-arriving bar from earlier decisions while fills use next-session opens', () => {
        // D2 bar is available only on D4: at D2 the strategy sees only the D1
        // bar (withheldBarCount > 0), yet the D1 buy still fills at the D2 open
        // 100 — the open was observable at the session open; what the late
        // arrival withholds is the bar from earlier DECISIONS. The D4 buy has
        // no next session and is rejected.
        const late = dataset({
            recordedAt: '2026-01-04T12:00:00.000Z',
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z', status: 'partial', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            datasets: [late],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC4]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(10_000);
        expect(result.decisions[1]?.withheldBarCount).toBeGreaterThan(0);
        expect(result.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[1]?.orders[0]?.executedPriceMinorUnits).toBe(11_000);
        expect(result.decisions[1]?.orders[0]?.executionAt).toBe(OPEN3);
        expect(result.decisions[2]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 20 }]);
        expect(result.decisions[3]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[3]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/no next eligible trading session/i);
    });

    it('(9) resolves a corrected bar through the projection: later decisions use the corrected close', () => {
        // Two dataset versions of the same instrument: v2 corrects the D2 close
        // from 110 to 115, knowable from D3. The D1 buy fills at the D2 open 100
        // (both versions agree on the open); the D3 buy has no next session in
        // the short calendar and is rejected.
        const v1 = dataset({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' })
            ]
        });
        const v2 = dataset({
            id: 'dataset-1-v2', version: 2, contentDigest: otherDigest,
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 116, low: 100, close: 115, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' })
            ]
        });
        const shortCalendar = calendar({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', expectedBarEndAt: [DAY1, DAY2] }
        });
        const result = run({
            config: configuration({ datasetIds: ['dataset-1', 'dataset-1-v2'], endAt: '2026-01-03T23:59:59.000Z' }),
            datasets: [v1, v2],
            calendarValue: shortCalendar,
            decisionTimes: [DEC1, DEC2, DEC3],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 5 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(10_000);
        // At D2 the uncorrected close 110 values the holding: 9000 + 10*110 = 10100.
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_010_000);
        // At D3 the corrected close 115 values the holding: 9000 + 10*115 = 10150.
        expect(result.decisions[2]?.portfolioValueMinorUnits).toBe(1_015_000);
        expect(result.decisions[2]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[2]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/no next eligible trading session/i);
        // The input history is preserved: the original version still says 110.
        expect(v1.bars[1]?.close).toBe(110);
        expect(v2.bars[1]?.close).toBe(115);
    });

    it('(10) caps fills at the fill bar volume-participation cap and rejects a fill bar with no volume', () => {
        const capped = dataset({
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, volume: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, volume: 100, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, volume: 100, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, volume: 100, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            config: configuration({ execution: { signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0, maxVolumeParticipation: 0.1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire' } }),
            datasets: [capped],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 20 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('partially-filled');
        expect(order?.filledQuantity).toBe(10);
        expect(order?.volumeCapQuantity).toBe(10);
        expect(order?.executionAt).toBe(OPEN2);
        expect(order?.shortfallReasons.join(' ')).toMatch(/volume-participation cap/i);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);

        // The missing-volume case is on the FILL bar (D2), not the signal bar.
        const noVolumeD2 = bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' });
        delete (noVolumeD2 as unknown as Record<string, unknown>).volume;
        const noVolume = dataset({
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                noVolumeD2,
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const rejected = run({
            datasets: [noVolume],
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(rejected.decisions[0]?.orders[0]?.status).toBe('rejected');
        expect(rejected.decisions[0]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/no volume/i);
    });

    it('(11) rejects the whole order when the insufficient-volume policy is reject-order', () => {
        const result = run({
            config: configuration({ execution: { signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0, maxVolumeParticipation: 0.1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'reject-order', unfilledRemainderPolicy: 'expire' } }),
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 200 }] })
        });
        // Fill-bar volume 1000 * 0.1 = 100 cap; 200 exceeds it, so the whole order is rejected.
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.filledQuantity).toBe(0);
        expect(order?.shortfallReasons.join(' ')).toMatch(/reject-order/i);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(1_000_000);
    });

    it('(12) records the corporate-action limitation and rejects total-return-adjusted prices', () => {
        const result = run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] })
        });
        expect(result.corporateActionLimitation).toMatch(/corporate actions are NOT supported/i);
        expect(result.corporateActionLimitation).toMatch(/no corporate-action event evidence/i);
        expect(result.corporateActionPolicy).toBe('reject-any-action');
        expect(result.limitations.join(' ')).toMatch(/corporate actions are NOT supported/i);
        expect(result.limitations.join(' ')).toMatch(/next eligible trading session/i);

        const totalReturn = dataset({ adjustmentBasis: 'total-return-adjusted', bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'total-return-adjusted' as const })) });
        expect(() => run({ datasets: [totalReturn] })).toThrow(/total-return-adjusted/i);

        const splitAdjusted = run({
            datasets: [dataset({ adjustmentBasis: 'split-adjusted', bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'split-adjusted' as const })) })],
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] })
        });
        expect(splitAdjusted.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(splitAdjusted.decisions[0]?.orders[0]?.executionAt).toBe(OPEN2);
        expect(splitAdjusted.corporateActionLimitation).toMatch(/NOT supported/i);
    });

    it('(13) produces identical results on deterministic reruns, including shuffled dataset/membership order', () => {
        const script = scriptedStrategy({
            [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
            [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 4 }]
        });
        const twoConfig = configuration({ datasetIds: ['dataset-1', 'dataset-2'] });
        const twoUniverse = universe({
            recordedAt: '2026-01-02T00:00:00.000Z',
            memberships: [
                membership({ id: 'membership-1' }),
                membership({ id: 'membership-2', instrumentId: 'instrument-2', effectiveFrom: '2026-01-03T00:00:00.000Z', availableAt: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' })
            ]
        });
        const first = run({ config: twoConfig, strategy: script, datasets: [dataset(), instrument2Dataset()], universeValue: twoUniverse });
        const second = run({ config: twoConfig, strategy: script, datasets: [dataset(), instrument2Dataset()], universeValue: twoUniverse });
        expect(second).toEqual(first);
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
        // Shuffled input order (datasets and memberships reversed) must not change the result.
        const shuffled = run({
            config: twoConfig,
            strategy: script,
            datasets: [instrument2Dataset(), dataset()],
            universeValue: universe({
                recordedAt: '2026-01-02T00:00:00.000Z',
                memberships: [
                    membership({ id: 'membership-2', instrumentId: 'instrument-2', effectiveFrom: '2026-01-03T00:00:00.000Z', availableAt: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' }),
                    membership({ id: 'membership-1' })
                ]
            })
        });
        expect(shuffled).toEqual(first);
        // Buy fills D2 open 100; sell 4 fills D4 open 90: final cash 9000+360=9360, holdings 6.
        expect(first.metrics.finalCashMinorUnits).toBe(936_000);
        expect(first.metrics.finalPortfolioValueMinorUnits).toBe(936_000 + 6 * 12_000);
        // Inputs are not mutated by a run.
        const before = JSON.stringify(dataset());
        run({ strategy: script });
        expect(JSON.stringify(dataset())).toBe(before);
    });

    it('(14) rejects missing, negative or inconsistent execution assumptions instead of assuming zero', () => {
        const base = { strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] }) };
        const noFee = { ...zeroAssumptions } as Record<string, unknown>;
        delete noFee.fixedFeeMinorUnits;
        expect(() => run({ ...base, assumptions: noFee })).toThrow(/explicitly configure a fixed fee/i);
        const noCommission = { ...zeroAssumptions } as Record<string, unknown>;
        delete noCommission.proportionalCommissionBasisPoints;
        expect(() => run({ ...base, assumptions: noCommission })).toThrow(/explicitly configure a proportional commission/i);
        const noSlippage = { ...zeroAssumptions } as Record<string, unknown>;
        delete noSlippage.slippageBasisPoints;
        expect(() => run({ ...base, assumptions: noSlippage })).toThrow(/explicitly configure slippage/i);
        expect(() => run({
            ...base,
            assumptions: { fixedFeeMinorUnits: 0, proportionalCommissionBasisPoints: 0, slippageBasisPoints: -1, partialFillPolicy: 'partial-fill' as const }
        })).toThrow(/between zero and 10000/i);
        expect(() => run({
            ...base,
            config: configuration({ execution: { signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 50, maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire' } }),
            assumptions: { fixedFeeMinorUnits: 0, proportionalCommissionBasisPoints: 0, slippageBasisPoints: 0, partialFillPolicy: 'partial-fill' as const }
        })).toThrow(/does not match the run configuration slippage/i);
        expect(() => run({
            ...base,
            assumptions: { fixedFeeMinorUnits: -5, proportionalCommissionBasisPoints: 0, slippageBasisPoints: 0, partialFillPolicy: 'partial-fill' as const }
        })).toThrow(/non-negative integer/i);
    });

    it('(15) rejects invalid decisions, unknown instruments and a strategy that does not match the configuration', () => {
        const strategy = scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] });
        expect(() => run({ strategy, decisionTimes: [] })).toThrow(/at least one decision time/i);
        expect(() => run({ strategy, decisionTimes: [DEC2, DEC1] })).toThrow(/strictly increasing/i);
        expect(() => run({ strategy, decisionTimes: [DEC1, DEC1] })).toThrow(/strictly increasing/i);
        expect(() => run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-unknown', side: 'buy', quantity: 1 }] })
        })).toThrow(/unknown instrument/i);
        expect(() => run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 0 }] })
        })).toThrow(/positive safe integer/i);
        expect(() => run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1.5 }] })
        })).toThrow(/positive safe integer/i);
        const mismatched: SimulationStrategy = { ...strategyDescriptor, implementationDigest: otherDigest, evaluate: () => [] };
        expect(() => run({ strategy: mismatched })).toThrow(/does not match the strategy descriptor/i);
        expect(() => run({
            config: configuration({ currency: Currency.USD, initialCapital: { amount: 10000, currency: Currency.USD } }),
            strategy
        })).toThrow(/INR only/i);
    });

    it('(16) handles the beginning and end of the dataset: a pre-close decision fills at the next session open, and a decision after the last session has no fill', () => {
        // Decision at 09:00 on D1, before the first session ends: the D1
        // session has already opened, so the fill is the D2 open 100.
        const early = run({
            decisionTimes: ['2026-01-01T09:00:00.000Z', DEC1],
            strategy: scriptedStrategy({
                '2026-01-01T09:00:00.000Z': [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        const earlyOrder = early.decisions[0]?.orders[0];
        expect(earlyOrder?.status).toBe('filled');
        expect(earlyOrder?.executionAt).toBe(OPEN2);
        expect(earlyOrder?.executedPriceMinorUnits).toBe(10_000);
        expect(early.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(early.decisions[0]?.portfolioValueMinorUnits).toBe(1_000_000);
        // Both D1 buys fill at the D2 open (Jan 2 00:00), which is AFTER the
        // second D1 decision (Jan 1 10:05), so neither has settled by then.
        expect(early.decisions[1]?.cashMinorUnits).toBe(1_000_000);
        expect(early.decisions[1]?.holdings).toEqual([]);
        expect(early.decisions[1]?.portfolioValueMinorUnits).toBe(1_000_000);
        expect(early.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(early.decisions[1]?.orders[0]?.executionAt).toBe(OPEN2);
        // Both fills settle after the last decision: final cash 8000, holdings 20.
        expect(early.metrics.finalCashMinorUnits).toBe(800_000);
        expect(early.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);

        // A holding bought before any bar is visible is valued at its fill
        // price (its actual transaction price), with disclosure.
        const costBasis = run({
            decisionTimes: ['2026-01-01T09:00:00.000Z'],
            strategy: scriptedStrategy({
                '2026-01-01T09:00:00.000Z': [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(costBasis.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(costBasis.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(costBasis.metrics.totalReturn).toBeCloseTo(0, 10);
        expect(costBasis.disclosures.join(' ')).toMatch(/valued at latest fill price/i);

        // Decision after the last session: no next eligible session exists.
        const late = run({
            config: configuration({ endAt: '2026-01-05T23:59:59.000Z' }),
            datasets: [dataset({ coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-05T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] } })],
            calendarValue: calendar({ coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-05T23:59:59.000Z', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] } }),
            decisionTimes: [DEC4, '2026-01-05T10:05:00.000Z'],
            strategy: scriptedStrategy({ '2026-01-05T10:05:00.000Z': [{ instrumentId: 'instrument-1', side: 'buy', quantity: 5 }] })
        });
        const lateOrder = late.decisions[1]?.orders[0];
        expect(lateOrder?.status).toBe('rejected');
        expect(lateOrder?.filledQuantity).toBe(0);
        expect(lateOrder?.shortfallReasons.join(' ')).toMatch(/no next eligible trading session/i);
        expect(late.decisions[1]?.cashMinorUnits).toBe(1_000_000);
        expect(late.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(17) reports drawdown and XIRR as unavailable when they cannot be computed, never as guesses', () => {
        const single = run({
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(single.metrics.maxDrawdown).toBeNull();
        expect(single.metrics.maxDrawdownUnavailableReason).toMatch(/at least two decision valuations/i);
        // Buy 10 at the D2 open 100: final value is cash 9000 + 10 * D1 close 100 = 10000, so XIRR is 0.
        expect(single.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
        expect(single.metrics.xirr).not.toBeNull();
        expect(single.metrics.xirr ?? NaN).toBeCloseTo(0, 6);
        expect(single.metrics.totalReturn).toBeCloseTo(0, 10);
    });

    it('(18) records next-bar-open execution in every run result and never claims same-bar-close execution', () => {
        const result = run({ decisionTimes: [DEC1] });
        expect(result.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(result.executionTiming).toBe('next-bar-open');
        expect(result.executionTimingLimitation).toMatch(/next-bar-open execution/i);
        expect(result.executionTimingLimitation).toMatch(/satisfies ADR-IPM-08 §2\.5 and acceptance TIME-006\/EXEC-001/i);
        expect(result.executionTimingLimitation).not.toMatch(/same-bar-close/i);
        expect(result.limitations.join(' ')).toMatch(/no BSE, no intraday, no broker/i);
        expect(result.limitations.join(' ')).toMatch(/survivorship/i);
    });

    it('(19) EXEC-001: the acceptance fixture matches the hand calculation exactly', () => {
        // Acceptance fixture: initial cash INR 1000; buy 1 after Day 1 close
        // 105; Day 2 open 110, close 115; fee INR 2 per fill; Day 3 close 100;
        // sell after Day 3 close; Day 4 open 95; fee INR 2.
        // Buy at Day 2 open: cash 1000 - 110 - 2 = 888. Day 2 value 888 + 115 = 1003.
        // Sell at Day 4 open: cash 888 + 95 - 2 = 981. P&L -19, return -1.9%.
        const fixture = dataset({
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, open: 100, high: 105, low: 100, close: 105, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 110, high: 115, low: 110, close: 115, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 115, high: 115, low: 100, close: 100, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 95, high: 100, low: 95, close: 98, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            config: configuration({ initialCapital: { amount: 1000, currency: Currency.INR } }),
            datasets: [fixture],
            decisionTimes: [DEC1, DEC3],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 1 }]
            }),
            assumptions: { fixedFeeMinorUnits: 200, proportionalCommissionBasisPoints: 0, slippageBasisPoints: 0, partialFillPolicy: 'partial-fill' as const }
        });
        const buy = result.decisions[0]?.orders[0];
        expect(buy?.status).toBe('filled');
        expect(buy?.signalAt).toBe(DEC1);
        expect(buy?.executionAt).toBe(OPEN2);
        expect(buy?.executedPriceMinorUnits).toBe(11_000);
        expect(buy?.fixedFeeMinorUnits).toBe(200);
        expect(buy?.netCashMinorUnits).toBe(-11_200);
        // No fill on Day 1: the D1 decision's cash and holdings are unchanged.
        expect(result.decisions[0]?.cashMinorUnits).toBe(100_000);
        expect(result.decisions[0]?.holdings).toEqual([]);
        expect(result.decisions[1]?.cashMinorUnits).toBe(88_800);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 1 }]);
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(98_800);
        const sell = result.decisions[1]?.orders[0];
        expect(sell?.status).toBe('filled');
        expect(sell?.signalAt).toBe(DEC3);
        expect(sell?.executionAt).toBe(OPEN4);
        expect(sell?.executedPriceMinorUnits).toBe(9500);
        expect(sell?.netCashMinorUnits).toBe(9300);
        expect(result.metrics.finalCashMinorUnits).toBe(98_100);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(98_100);
        expect(result.metrics.totalReturn).toBeCloseTo(-0.019, 10);
        expect(result.metrics.totalCostsMinorUnits).toBe(400);
    });

    it('(20) EXEC-002: an order with no next eligible bar remains unfilled and expires', () => {
        const result = run({
            decisionTimes: [DEC4],
            strategy: scriptedStrategy({ [DEC4]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.filledQuantity).toBe(0);
        expect(order?.executedPriceMinorUnits).toBeNull();
        expect(order?.executionAt).toBeNull();
        expect(order?.shortfallReasons.join(' ')).toMatch(/no next eligible trading session/i);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.decisions[0]?.holdings).toEqual([]);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(21) follows the configured trading calendar over weekends and holidays: a non-session day is never a fill session', () => {
        // Calendar lists DAY1, DAY3, DAY4 only: DAY2 is a holiday (no session).
        // The dataset carries no DAY2 bar. A D1 buy fills at the DAY3 open 110,
        // never at a DAY2 price — there is no DAY2 session to fill on.
        const holidayCalendar = calendar({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z', expectedBarEndAt: [DAY1, DAY3, DAY4] }
        });
        const holidayDataset = dataset({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z', status: 'partial', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            datasets: [holidayDataset],
            calendarValue: holidayCalendar,
            decisionTimes: [DEC1, DEC3],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('filled');
        expect(order?.executionAt).toBe(OPEN3);
        expect(order?.fillBarEndAt).toBe(DAY3);
        expect(order?.executedPriceMinorUnits).toBe(11_000);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.decisions[1]?.cashMinorUnits).toBe(890_000);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
    });

    it('(22) rejects a fill when the instrument leaves the universe before its fill session opens', () => {
        // Membership ends at the D2 open: the instrument is a member at the
        // D1 decision but not at the fill session open, so the order is rejected.
        const leavingUniverse = universe({
            memberships: [membership({ id: 'membership-1', effectiveTo: OPEN2 })]
        });
        const result = run({
            universeValue: leavingUniverse,
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.filledQuantity).toBe(0);
        expect(order?.shortfallReasons.join(' ')).toMatch(/not a member of the universe at the fill session open/i);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(23) resolves a corrected fill-bar open from the run knowledge state and keeps decision visibility bitemporal', () => {
        // v2 corrects the D2 open from 100 to 105, knowable from D3. The D1
        // buy fills at the corrected open 105 (the run replays its fixed
        // recordedAt-cutoff knowledge state — disclosed in the limitation),
        // while the D2 decision still values the holding at the uncorrected
        // close 110, because the correction was not knowable at D2.
        const v1 = dataset({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' })
            ]
        });
        const v2 = dataset({
            id: 'dataset-1-v2', version: 2, contentDigest: otherDigest,
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 105, high: 116, low: 100, close: 110, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' })
            ]
        });
        const shortCalendar = calendar({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-03T23:59:59.000Z', expectedBarEndAt: [DAY1, DAY2] }
        });
        const result = run({
            config: configuration({ datasetIds: ['dataset-1', 'dataset-1-v2'], endAt: '2026-01-03T23:59:59.000Z' }),
            datasets: [v1, v2],
            calendarValue: shortCalendar,
            decisionTimes: [DEC1, DEC2],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('filled');
        expect(order?.referenceOpenMinorUnits).toBe(10_500);
        expect(order?.executedPriceMinorUnits).toBe(10_500);
        expect(result.decisions[1]?.cashMinorUnits).toBe(895_000);
        // D2 decision still uses the uncorrected close 110: 8950 + 10*110 = 10050.
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_005_000);
        expect(result.executionTimingLimitation).toMatch(/correction recorded before the cutoff/i);
    });

    it('(24) keeps a pending fill out of a later decision made before its fill session opens', () => {
        // Two decisions on D1 (10:05 and 15:00), both buying 10: at 15:00 the
        // first fill is still pending (it opens at D2 00:00), so the strategy
        // snapshot still shows cash 10000 and no holdings; both fills settle
        // at the D2 open, in decision order, before the D2 decision.
        const snapshots: Array<{ decisionAt: string; cashMinorUnits: number; holdings: ReadonlyArray<{ instrumentId: string; quantity: number }> }> = [];
        const observing: SimulationStrategy = {
            ...strategyDescriptor,
            evaluate: (view, portfolio) => {
                snapshots.push({ decisionAt: view.decisionAt, cashMinorUnits: portfolio.cashMinorUnits, holdings: portfolio.holdings });
                if (view.decisionAt === DEC1 || view.decisionAt === '2026-01-01T15:00:00.000Z') {
                    return [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }];
                }
                return [];
            }
        };
        const result = run({
            decisionTimes: [DEC1, '2026-01-01T15:00:00.000Z', DEC2],
            strategy: observing
        });
        expect(snapshots[1]?.cashMinorUnits).toBe(1_000_000);
        expect(snapshots[1]?.holdings).toEqual([]);
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executionAt).toBe(OPEN2);
        expect(result.decisions[1]?.orders[0]?.executionAt).toBe(OPEN2);
        expect(result.decisions[2]?.cashMinorUnits).toBe(800_000);
        expect(result.decisions[2]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 20 }]);
    });

    it('(25) rejects a fill when the fill bar has no availability evidence', () => {
        const noAvailableD2 = bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' });
        delete (noAvailableD2 as unknown as Record<string, unknown>).availableAt;
        // The source is snapshot-only (not per-observation point-in-time),
        // so dataset validation admits the bar without availableAt and the
        // simulator's own fill-bar check must reject the fill.
        const noAvailability = dataset({
            source: { ...source, pointInTimeStatus: 'snapshot-only' as const },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                noAvailableD2,
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            datasets: [noAvailability],
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.shortfallReasons.join(' ')).toMatch(/no availableAt evidence/i);
    });

    it('(26) withholds a fill when the fill bar has ambiguous conflicting corrections', () => {
        // Two versions of the D2 bar share recordedAt and availableAt but
        // disagree on the open (100 vs 105): no version can be chosen
        // without guessing, so the order is not filled.
        const v1 = dataset({
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const v2 = dataset({
            id: 'dataset-1-v2', version: 2, contentDigest: otherDigest,
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 105, high: 116, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
                bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
            ]
        });
        const result = run({
            config: configuration({ datasetIds: ['dataset-1', 'dataset-1-v2'] }),
            datasets: [v1, v2],
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.filledQuantity).toBe(0);
        expect(order?.shortfallReasons.join(' ')).toMatch(/conflicting versions/i);
    });

    it('(27) never uses the fill bar close, high or low for a decision or a fill', () => {
        // The D2 close (110) differs from the D2 open (100) and the D1 close
        // (100): the D1 buy fills at the open 100, and the D2 valuation uses
        // the close 110 only for valuing the holding — never as a fill price.
        const result = run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        const order = result.decisions[0]?.orders[0];
        expect(order?.executedPriceMinorUnits).toBe(10_000);
        expect(order?.referenceOpenMinorUnits).toBe(10_000);
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(900_000 + 10 * 11_000);
    });
});
