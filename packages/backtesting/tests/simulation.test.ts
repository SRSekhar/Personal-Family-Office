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
// All prices are synthetic INR closes; every expected cash figure below
// is hand-calculated in the test comments.
const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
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

describe('historical simulation engine (TIME-005/TIME-006)', () => {
    it('(1) runs multiple sequential decisions with exact buy/sell cash and position accounting', () => {
        // Buy 10 @ 100 on D1: cash 10000-1000=9000. D2 value 9000+10*110=10100.
        // Sell 10 @ 90 on D3: cash 9000+900=9900, holdings 0. D4 value 9900.
        const result = run({
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]
            })
        });
        expect(result.decisions).toHaveLength(4);
        expect(result.decisions[0]?.cashMinorUnits).toBe(900_000);
        expect(result.decisions[0]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.decisions[0]?.portfolioValueMinorUnits).toBe(1_000_000);
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_010_000);
        expect(result.decisions[2]?.cashMinorUnits).toBe(990_000);
        expect(result.decisions[2]?.holdings).toEqual([]);
        expect(result.decisions[3]?.portfolioValueMinorUnits).toBe(990_000);
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(10_000);
        expect(result.decisions[2]?.orders[0]?.status).toBe('filled');
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(result.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(result.metrics.totalCostsMinorUnits).toBe(0);
        // Values 10000, 10100, 9900, 9900: peak 10100, trough 9900.
        expect(result.metrics.maxDrawdown).toBeCloseTo(9900 / 10100 - 1, 10);
        expect(result.metrics.drawdownPeakAt).toBe(DEC2);
        expect(result.metrics.drawdownTroughAt).toBe(DEC3);
        expect(result.metrics.xirr).not.toBeNull();
        expect(result.metrics.xirr ?? 0).toBeLessThan(0);
        expect(result.engineVersion).toBe('simulation-v1-visible-bar-close');
        expect(result.executionTiming).toBe('visible-bar-close');
        expect(result.survivorshipBiasStatement).toMatch(/not a proof that the underlying universe definition is survivorship-bias-free/i);
        expect(result.datasetVersions).toEqual([{ id: 'dataset-1', version: 1, contentDigest: digest, instrumentId: 'instrument-1' }]);
    });

    it('(2) charges explicit fixed fees, proportional commission and slippage exactly', () => {
        // Buy 10 @ close 100, slippage 100bps -> exec 101. Gross 1010.00, commission 1% = 10.10, fee 2.
        // Cash: 10000 - 1010 - 10.10 - 2 = 8977.90. Slippage cost (101-100)*10 = 10.
        // Sell 10 @ close 110, slippage 100bps -> exec 108.90. Gross 1089, commission 10.89, fee 2.
        // Cash: 8977.90 + 1089 - 10.89 - 2 = 10054.01. Costs (2+10.10)+(2+10.89)=24.99; slippage 10+11=21.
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
        expect(buy?.grossMinorUnits).toBe(101_000);
        expect(buy?.proportionalCommissionMinorUnits).toBe(1010);
        expect(buy?.fixedFeeMinorUnits).toBe(200);
        expect(buy?.slippageMinorUnits).toBe(1000);
        expect(buy?.netCashMinorUnits).toBe(-102_210);
        expect(result.decisions[0]?.cashMinorUnits).toBe(897_790);
        const sell = result.decisions[1]?.orders[0];
        expect(sell?.executedPriceMinorUnits).toBe(10_890);
        expect(sell?.slippageMinorUnits).toBe(1100);
        expect(sell?.netCashMinorUnits).toBe(108_900 - 200 - 1089);
        expect(result.decisions[1]?.cashMinorUnits).toBe(1_005_401);
        expect(result.metrics.totalCostsMinorUnits).toBe(2499);
        expect(result.metrics.totalSlippageMinorUnits).toBe(2100);
        expect(result.metrics.totalReturn).toBeCloseTo(0.005401, 10);
    });

    it('(3) partially fills a buy when cash after costs runs out and records the shortfall', () => {
        // Capital 1000, buy 100 @ 100 with a 2 fee: q=9 costs 900+2=902, q=10 costs 1002 > 1000.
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
        expect(result.decisions[0]?.cashMinorUnits).toBe(100_000 - 90_200);
        expect(result.decisions[0]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 9 }]);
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
        expect(result.decisions[1]?.holdings).toEqual([]);
        expect(result.decisions[1]?.cashMinorUnits).toBe(1_000_000 - 50_000 + 55_000);
    });

    it('(5) rejects an order for a session whose bar is missing instead of filling at a stale close', () => {
        // Bars D1 and D3 only, coverage partial: at D2 there is no D2 bar, so the
        // D2 buy is rejected even though the D1 bar is visible; at D3 the sell fills @ 90.
        const partial = dataset({
            coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-04T23:59:59.000Z', status: 'partial', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] },
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
                bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' })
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
        const rejected = result.decisions[1]?.orders[0];
        expect(rejected?.status).toBe('rejected');
        expect(rejected?.filledQuantity).toBe(0);
        expect(rejected?.executedPriceMinorUnits).toBeNull();
        expect(rejected?.shortfallReasons.join(' ')).toMatch(/stale close is never used/i);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        // Valuation at D2 uses the last visible close (D1, 100): 9000 + 10*100 = 10000.
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_000_000);
        expect(result.decisions[2]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[2]?.cashMinorUnits).toBe(990_000);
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
        expect(result.decisions[1]?.memberInstrumentIds).toEqual(['instrument-1', 'instrument-2']);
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

    it('(8) withholds a late-arriving bar from earlier decisions and uses it once available', () => {
        // D2 bar is available only on D4: the D2 buy is rejected, the D4 buy fills @ 110.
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
        expect(result.decisions[1]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[1]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/for the session ending 2026-01-02T10:00:00.000Z/i);
        expect(result.decisions[1]?.withheldBarCount).toBeGreaterThan(0);
        expect(result.decisions[3]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[3]?.orders[0]?.executedPriceMinorUnits).toBe(12_000);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 20 }]);
    });

    it('(9) resolves a corrected bar through the projection: later decisions use the corrected close', () => {
        // Two dataset versions of the same instrument: v2 corrects the D2 close
        // from 110 to 115, knowable from D3. Decisions D1 (buy 10 @ 100), D3 (buy 5 @ 115 corrected).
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
        // At D2 the uncorrected close 110 values the holding: 9000 + 10*110 = 10100.
        expect(result.decisions[1]?.portfolioValueMinorUnits).toBe(1_010_000);
        // At D3 the corrected close 115 is the execution price for the D2 session bar.
        expect(result.decisions[2]?.orders[0]?.executedPriceMinorUnits).toBe(11_500);
        expect(result.decisions[2]?.cashMinorUnits).toBe(900_000 - 57_500);
        expect(result.decisions[2]?.portfolioValueMinorUnits).toBe(842_500 + 15 * 11_500);
        // The input history is preserved: the original version still says 110.
        expect(v1.bars[1]?.close).toBe(110);
        expect(v2.bars[1]?.close).toBe(115);
    });

    it('(10) caps fills at the volume-participation cap and rejects a bar with no volume', () => {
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
        expect(order?.shortfallReasons.join(' ')).toMatch(/volume-participation cap/i);

        const noVolumeBar = bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' });
        delete (noVolumeBar as unknown as Record<string, unknown>).volume;
        const noVolume = dataset({
            bars: [
                noVolumeBar,
                bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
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
        // Volume 1000 * 0.1 = 100 cap; 200 exceeds it, so the whole order is rejected.
        const order = result.decisions[0]?.orders[0];
        expect(order?.status).toBe('rejected');
        expect(order?.filledQuantity).toBe(0);
        expect(order?.shortfallReasons.join(' ')).toMatch(/reject-order/i);
        expect(result.decisions[0]?.cashMinorUnits).toBe(1_000_000);
    });

    it('(12) records the corporate-action limitation and rejects total-return-adjusted prices', () => {
        const result = run({
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] })
        });
        expect(result.corporateActionLimitation).toMatch(/corporate actions are NOT supported/i);
        expect(result.corporateActionLimitation).toMatch(/no corporate-action event evidence/i);
        expect(result.corporateActionPolicy).toBe('reject-any-action');
        expect(result.limitations.join(' ')).toMatch(/corporate actions are NOT supported/i);
        expect(result.limitations.join(' ')).toMatch(/TIME-006|next eligible bar open/i);

        const totalReturn = dataset({ adjustmentBasis: 'total-return-adjusted', bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'total-return-adjusted' as const })) });
        expect(() => run({ datasets: [totalReturn] })).toThrow(/total-return-adjusted/i);

        const splitAdjusted = run({
            datasets: [dataset({ adjustmentBasis: 'split-adjusted', bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'split-adjusted' as const })) })],
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] })
        });
        expect(splitAdjusted.decisions[0]?.orders[0]?.status).toBe('filled');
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

    it('(16) handles the beginning and end of the dataset: no session ended yet, and a decision after the last session', () => {
        const early = run({
            decisionTimes: ['2026-01-01T09:00:00.000Z', DEC1],
            strategy: scriptedStrategy({
                '2026-01-01T09:00:00.000Z': [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(early.decisions[0]?.orders[0]?.status).toBe('rejected');
        expect(early.decisions[0]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/no trading session has ended/i);
        expect(early.decisions[0]?.cashMinorUnits).toBe(1_000_000);
        expect(early.decisions[0]?.portfolioValueMinorUnits).toBe(1_000_000);
        expect(early.decisions[1]?.orders[0]?.status).toBe('filled');

        const late = run({
            config: configuration({ endAt: '2026-01-05T23:59:59.000Z' }),
            datasets: [dataset({ coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-05T23:59:59.000Z', status: 'complete', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] } })],
            calendarValue: calendar({ coverage: { startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-05T23:59:59.000Z', expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4] } }),
            decisionTimes: [DEC4, '2026-01-05T10:05:00.000Z'],
            strategy: scriptedStrategy({ '2026-01-05T10:05:00.000Z': [{ instrumentId: 'instrument-1', side: 'buy', quantity: 5 }] })
        });
        // The decision after the last session executes at the last session's close (120).
        expect(late.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(late.decisions[1]?.orders[0]?.executedPriceMinorUnits).toBe(12_000);
        expect(late.decisions[1]?.portfolioValueMinorUnits).toBe(1_000_000 - 60_000 + 5 * 12_000);
    });

    it('(17) reports drawdown and XIRR as unavailable when they cannot be computed, never as guesses', () => {
        const single = run({
            decisionTimes: [DEC1],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(single.metrics.maxDrawdown).toBeNull();
        expect(single.metrics.maxDrawdownUnavailableReason).toMatch(/at least two decision valuations/i);
        // Buy 10 @ 100 leaves the portfolio exactly at initial capital, so XIRR is 0.
        expect(single.metrics.xirr).not.toBeNull();
        expect(single.metrics.xirr ?? NaN).toBeCloseTo(0, 6);
        expect(single.metrics.totalReturn).toBeCloseTo(0, 10);
    });

    it('(18) documents the same-bar-close timing deviation in every run result', () => {
        const result = run({ decisionTimes: [DEC1] });
        expect(result.executionTimingLimitation).toMatch(/same-bar-close/i);
        expect(result.executionTimingLimitation).toMatch(/does NOT satisfy TIME-006 or EXEC-001/i);
        expect(result.limitations.join(' ')).toMatch(/no BSE, no intraday, no broker/i);
        expect(result.limitations.join(' ')).toMatch(/survivorship/i);
    });
});
