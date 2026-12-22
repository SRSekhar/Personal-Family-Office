import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
} from '../src/contracts.js';
import type {
    SimulationDecisionResult,
    SimulationOrderResult,
    SimulationRunResult,
    SimulationStrategy,
} from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import {
    computeCagr,
    computeExposure,
    computeRunMetrics,
    computeTradeStatistics,
} from '../src/run-metrics.js';

// Synthetic fixtures only. Hand-calculated expectations are in the
// comments; nothing here uses live market data.
//
// The integration test reuses the four-day EXEC-001 fixture from
// simulation.test.ts (closes 100, 110, 90, 120; decisions 10:05;
// fills at the next session open): buy 10 at DEC1 fills DEC2 open
// 100, sell 10 at DEC3 fills DEC4 open 90, zero costs. Decision
// values (paise): 1,000,000 / 1,010,000 / 990,000 / 990,000. Cash:
// 1,000,000 / 900,000 / 900,000 / 990,000. Holdings: none / 10 /
// 10 / none. Final value 990,000, total return -0.01.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN2 = '2026-01-02T00:00:00.000Z';
const OPEN4 = '2026-01-04T00:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function order(
    overrides: Partial<SimulationOrderResult> & { side: 'buy' | 'sell' },
): SimulationOrderResult {
    return {
        instrumentId: 'instrument-1',
        side: overrides.side,
        requestedQuantity: 10,
        filledQuantity: 10,
        shortfallQuantity: 0,
        shortfallReasons: [],
        status: 'filled',
        signalAt: DEC1,
        executionAt: OPEN2,
        referenceOpenMinorUnits: 10_000,
        fillBarStartAt: OPEN2,
        fillBarEndAt: DAY2,
        executedPriceMinorUnits: 10_000,
        tickAdjustmentMinorUnits: 0,
        grossMinorUnits: 100_000,
        fixedFeeMinorUnits: 0,
        proportionalCommissionMinorUnits: 0,
        slippageMinorUnits: 0,
        netCashMinorUnits: overrides.side === 'buy' ? -100_000 : 100_000,
        volumeCapQuantity: null,
        ...overrides,
    };
}

function decision(
    overrides: Partial<SimulationDecisionResult> & { decisionAt: string },
): SimulationDecisionResult {
    return {
        decisionAt: overrides.decisionAt,
        memberInstrumentIds: ['instrument-1'],
        survivorshipBiasStatement: 'Synthetic fixture statement.',
        disclosures: [],
        withheldBarCount: 0,
        withheldMembershipCount: 0,
        excludedByCorporateActionInstrumentIds: [],
        withheldCorporateActionCount: 0,
        orders: [],
        cashMinorUnits: 1_000_000,
        holdings: [],
        portfolioValueMinorUnits: 1_000_000,
        ...overrides,
    };
}

describe('run metrics: CAGR', () => {
    it('computes CAGR over 365.25-day years: 1.10x over exactly one year is 0.10', () => {
        // Start 2026-01-01T00:00, end 2027-01-01T06:00: exactly
        // 365 days 6 hours = 365.25 days = 1.0 years.
        expect(
            computeCagr({
                initialCapitalMinorUnits: 1_000_000,
                finalPortfolioValueMinorUnits: 1_100_000,
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: '2027-01-01T06:00:00.000Z',
            }).cagr,
        ).toBeCloseTo(0.1, 10);
    });

    it('computes CAGR over half a year: 1.10x over 0.5 years is 0.21', () => {
        // 182 days 15 hours = 182.625 days = 0.5 years; 1.1^2 - 1 = 0.21.
        expect(
            computeCagr({
                initialCapitalMinorUnits: 1_000_000,
                finalPortfolioValueMinorUnits: 1_100_000,
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: '2026-07-02T15:00:00.000Z',
            }).cagr,
        ).toBeCloseTo(0.21, 10);
    });

    it('reports CAGR unavailable with a reason for non-positive values or a zero-length window', () => {
        const zeroCapital = computeCagr({
            initialCapitalMinorUnits: 0,
            finalPortfolioValueMinorUnits: 1_100_000,
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2027-01-01T06:00:00.000Z',
        });
        expect(zeroCapital.cagr).toBeNull();
        expect(zeroCapital.cagrUnavailableReason).toMatch(/positive initial capital/i);
        const zeroFinal = computeCagr({
            initialCapitalMinorUnits: 1_000_000,
            finalPortfolioValueMinorUnits: 0,
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2027-01-01T06:00:00.000Z',
        });
        expect(zeroFinal.cagr).toBeNull();
        expect(zeroFinal.cagrUnavailableReason).toMatch(/positive final portfolio value/i);
        const zeroWindow = computeCagr({
            initialCapitalMinorUnits: 1_000_000,
            finalPortfolioValueMinorUnits: 1_100_000,
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2026-01-01T00:00:00.000Z',
        });
        expect(zeroWindow.cagr).toBeNull();
        expect(zeroWindow.cagrUnavailableReason).toMatch(/strictly after the run start/i);
    });
});

describe('run metrics: FIFO trade statistics', () => {
    it('reconstructs one winning closed trade: buy 10 @ 100, sell 10 @ 110, no costs', () => {
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({ side: 'buy' })] }),
                decision({
                    decisionAt: DEC3,
                    cashMinorUnits: 900_000,
                    holdings: [{ instrumentId: 'instrument-1', quantity: 10 }],
                    portfolioValueMinorUnits: 990_000,
                    orders: [
                        order({
                            side: 'sell',
                            signalAt: DEC3,
                            executionAt: OPEN4,
                            fillBarEndAt: DAY4,
                            executedPriceMinorUnits: 11_000,
                            grossMinorUnits: 110_000,
                            netCashMinorUnits: 110_000,
                        }),
                    ],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_010_000,
            finalCashMinorUnits: 1_010_000,
        });
        // Realised: 110,000 - 100,000 = +10,000 paise.
        expect(stats.closedTradeCount).toBe(1);
        expect(stats.winningTradeCount).toBe(1);
        expect(stats.losingTradeCount).toBe(0);
        expect(stats.winRate).toBe(1);
        expect(stats.totalRealizedMinorUnits).toBe(10_000);
        expect(stats.grossWinningMinorUnits).toBe(10_000);
        expect(stats.grossLosingMinorUnits).toBe(0);
        expect(stats.profitFactor).toBeNull();
        expect(stats.profitFactorUnavailableReason).toMatch(/at least one losing trade/i);
        expect(stats.averageWinMinorUnits).toBe(10_000);
        expect(stats.largestWinMinorUnits).toBe(10_000);
        expect(stats.openTradeCount).toBe(0);
        expect(stats.unmatchedSellQuantity).toBe(0);
    });

    it('mixes a win and a loss: win rate 1/2, profit factor 1, total realised zero', () => {
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({ side: 'buy' })] }),
                decision({
                    decisionAt: DEC2,
                    orders: [
                        order({
                            side: 'sell',
                            signalAt: DEC2,
                            executionAt: OPEN4,
                            fillBarEndAt: DAY4,
                            executedPriceMinorUnits: 11_000,
                            grossMinorUnits: 110_000,
                            netCashMinorUnits: 110_000,
                        }),
                    ],
                }),
                decision({
                    decisionAt: DEC3,
                    orders: [
                        order({ side: 'buy', signalAt: DEC3 }),
                        order({
                            side: 'sell',
                            signalAt: DEC3,
                            executionAt: OPEN4,
                            fillBarEndAt: DAY4,
                            executedPriceMinorUnits: 9000,
                            grossMinorUnits: 90_000,
                            netCashMinorUnits: 90_000,
                        }),
                    ],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_000_000,
            finalCashMinorUnits: 1_000_000,
        });
        // Trade 1: +10,000. Trade 2: 90,000 - 100,000 = -10,000.
        expect(stats.closedTradeCount).toBe(2);
        expect(stats.winningTradeCount).toBe(1);
        expect(stats.losingTradeCount).toBe(1);
        expect(stats.winRate).toBe(0.5);
        expect(stats.totalRealizedMinorUnits).toBe(0);
        expect(stats.grossWinningMinorUnits).toBe(10_000);
        expect(stats.grossLosingMinorUnits).toBe(-10_000);
        expect(stats.profitFactor).toBe(1);
        expect(stats.averageWinMinorUnits).toBe(10_000);
        expect(stats.averageLossMinorUnits).toBe(-10_000);
        expect(stats.largestWinMinorUnits).toBe(10_000);
        expect(stats.largestLossMinorUnits).toBe(-10_000);
    });

    it('includes fees in the cost basis: buy with 100 paise fee, sell with 100 paise fee', () => {
        const stats = computeTradeStatistics({
            decisions: [
                decision({
                    decisionAt: DEC1,
                    orders: [
                        order({
                            side: 'buy',
                            fixedFeeMinorUnits: 100,
                            netCashMinorUnits: -100_100,
                        }),
                    ],
                }),
                decision({
                    decisionAt: DEC3,
                    orders: [
                        order({
                            side: 'sell',
                            signalAt: DEC3,
                            executionAt: OPEN4,
                            fillBarEndAt: DAY4,
                            executedPriceMinorUnits: 11_000,
                            grossMinorUnits: 110_000,
                            fixedFeeMinorUnits: 100,
                            netCashMinorUnits: 109_900,
                        }),
                    ],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_009_800,
            finalCashMinorUnits: 1_009_800,
        });
        // Cost basis 100,100; proceeds 109,900; realised +9,800.
        expect(stats.closedTradeCount).toBe(1);
        expect(stats.totalRealizedMinorUnits).toBe(9800);
    });

    it('matches FIFO across lots: buy 10 @ 100, buy 10 @ 110, sell 15 @ 120', () => {
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({ side: 'buy' })] }),
                decision({
                    decisionAt: DEC2,
                    orders: [
                        order({
                            side: 'buy',
                            signalAt: DEC2,
                            executedPriceMinorUnits: 11_000,
                            grossMinorUnits: 110_000,
                            netCashMinorUnits: -110_000,
                        }),
                    ],
                }),
                decision({
                    decisionAt: DEC3,
                    orders: [
                        order({
                            side: 'sell',
                            requestedQuantity: 15,
                            filledQuantity: 15,
                            signalAt: DEC3,
                            executionAt: OPEN4,
                            fillBarEndAt: DAY4,
                            executedPriceMinorUnits: 12_000,
                            grossMinorUnits: 180_000,
                            netCashMinorUnits: 180_000,
                        }),
                    ],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_025_000,
            finalCashMinorUnits: 965_000,
        });
        // 10 x (12,000 - 10,000) + 5 x (12,000 - 11,000) = 20,000 + 5,000.
        expect(stats.closedTradeCount).toBe(1);
        expect(stats.totalRealizedMinorUnits).toBe(25_000);
        expect(stats.openTradeCount).toBe(1);
        expect(stats.openPositionValueMinorUnits).toBe(60_000);
    });

    it('reports win rate unavailable with no closed trades', () => {
        const stats = computeTradeStatistics({
            decisions: [decision({ decisionAt: DEC1 })],
            finalPortfolioValueMinorUnits: 1_000_000,
            finalCashMinorUnits: 1_000_000,
        });
        expect(stats.closedTradeCount).toBe(0);
        expect(stats.winRate).toBeNull();
        expect(stats.winRateUnavailableReason).toMatch(/at least one closed trade/i);
    });
});

describe('run metrics: exposure', () => {
    it('averages invested fractions and counts decisions with holdings', () => {
        const exposure = computeExposure({
            decisions: [
                decision({ decisionAt: DEC1 }),
                decision({
                    decisionAt: DEC2,
                    cashMinorUnits: 900_000,
                    holdings: [{ instrumentId: 'instrument-1', quantity: 10 }],
                    portfolioValueMinorUnits: 1_010_000,
                }),
                decision({
                    decisionAt: DEC3,
                    cashMinorUnits: 900_000,
                    holdings: [{ instrumentId: 'instrument-1', quantity: 10 }],
                    portfolioValueMinorUnits: 990_000,
                }),
                decision({
                    decisionAt: DEC4,
                    cashMinorUnits: 990_000,
                    portfolioValueMinorUnits: 990_000,
                }),
            ],
        });
        // Fractions: 0, 110000/1010000, 90000/990000, 0.
        expect(exposure.averageExposure).toBeCloseTo(
            (0 + 110_000 / 1_010_000 + 90_000 / 990_000 + 0) / 4,
            10,
        );
        expect(exposure.maxExposure).toBeCloseTo(110_000 / 1_010_000, 10);
        expect(exposure.timeInMarket).toBe(0.5);
    });

    it('reports exposure unavailable with no decisions', () => {
        const exposure = computeExposure({ decisions: [] });
        expect(exposure.averageExposure).toBeNull();
        expect(exposure.averageExposureUnavailableReason).toMatch(/at least one decision/i);
    });
});

describe('run metrics: full run (EXEC-001 fixture)', () => {
    function bar(
        overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string },
    ): BacktestBarObservation {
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
            ...overrides,
        };
    }

    function fixtureDataset(): BacktestDataset {
        return {
            id: 'dataset-1',
            version: 1,
            instrument: {
                instrumentId: 'instrument-1',
                name: 'Synthetic Instrument',
                currency: Currency.INR,
                symbol: 'SYN',
                exchange: 'NSE',
            },
            interval: '1d',
            adjustmentBasis: 'unadjusted',
            marketTimeZone: 'Asia/Kolkata',
            source: {
                kind: 'user-supplied',
                name: 'Synthetic fixture',
                licenseName: 'Synthetic fixture terms',
                licenseStatus: 'reviewed',
                attributionText: 'Synthetic test data; not live market data.',
                retrievedAt: '2026-01-01T00:00:00.000Z',
                contentDigest: digest,
                licenseReviewedAt: '2026-01-01T00:00:00.000Z',
                pointInTimeStatus: 'per-observation',
            },
            contentDigest: digest,
            recordedAt: '2026-01-05T00:00:00.000Z',
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-04T23:59:59.000Z',
                status: 'complete',
                expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
            },
            bars: [
                bar({
                    startAt: '2026-01-01T00:00:00.000Z',
                    endAt: DAY1,
                    close: 100,
                    availableAt: DEC1,
                    recordedAt: '2026-01-01T11:00:00.000Z',
                }),
                bar({
                    startAt: '2026-01-02T00:00:00.000Z',
                    endAt: DAY2,
                    open: 100,
                    high: 115,
                    low: 100,
                    close: 110,
                    availableAt: DEC2,
                    recordedAt: '2026-01-02T11:00:00.000Z',
                }),
                bar({
                    startAt: '2026-01-03T00:00:00.000Z',
                    endAt: DAY3,
                    open: 110,
                    high: 112,
                    low: 88,
                    close: 90,
                    availableAt: DEC3,
                    recordedAt: '2026-01-03T11:00:00.000Z',
                }),
                bar({
                    startAt: '2026-01-04T00:00:00.000Z',
                    endAt: DAY4,
                    open: 90,
                    high: 122,
                    low: 90,
                    close: 120,
                    availableAt: DEC4,
                    recordedAt: '2026-01-04T11:00:00.000Z',
                }),
            ],
        };
    }

    function fixtureUniverse(): BacktestUniverse {
        return {
            id: 'universe-1',
            version: 1,
            name: 'Synthetic universe',
            pointInTimeComplete: true,
            recordedAt: '2026-01-01T00:00:00.000Z',
            memberships: [
                {
                    id: 'membership-1',
                    instrumentId: 'instrument-1',
                    status: 'included',
                    effectiveFrom: '2025-01-01T00:00:00.000Z',
                    availableAt: '2025-01-01T00:00:00.000Z',
                    recordedAt: '2026-01-01T00:00:00.000Z',
                    sourceEvidenceId: 'synthetic-evidence-1',
                },
            ],
        };
    }

    function fixtureCalendar(): BacktestTradingCalendar {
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
                expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
            },
        };
    }

    function fixtureConfiguration(): BacktestRunConfiguration {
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
                id: 'strategy-1',
                version: '1.0.0',
                implementationDigest: digest,
                parametersDigest: digest,
                supportedIntervals: ['1d'],
            },
            execution: {
                signalTiming: 'bar-close',
                fillTiming: 'next-bar-open',
                orderType: 'market',
                slippageBasisPoints: 0,
                maxVolumeParticipation: 1,
                missingVolumePolicy: 'reject-order',
                insufficientVolumePolicy: 'partial-fill',
                unfilledRemainderPolicy: 'expire',
            },
            costModel: {
                id: 'costs-1',
                version: '1',
                currency: Currency.INR,
                implementationDigest: digest,
                parametersDigest: digest,
            },
            pointInTimeRequired: false,
            corporateActionPolicy: 'reject-any-action',
        };
    }

    it('reports hand-computed CAGR, win rate, trade statistics and exposure on the run result', () => {
        const script: Record<
            string,
            ReadonlyArray<{ instrumentId: string; side: 'buy' | 'sell'; quantity: number }>
        > = {
            [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
            [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }],
        };
        const strategy: SimulationStrategy = {
            id: 'strategy-1',
            version: '1.0.0',
            implementationDigest: digest,
            parametersDigest: digest,
            evaluate: (view) => script[view.decisionAt] ?? [],
        };
        const result: SimulationRunResult = runSimulation({
            configuration: fixtureConfiguration(),
            context: {
                datasets: [fixtureDataset()],
                universe: fixtureUniverse(),
                calendar: fixtureCalendar(),
            },
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy,
            executionAssumptions: {
                fixedFeeMinorUnits: 0,
                proportionalCommissionBasisPoints: 0,
                slippageBasisPoints: 0,
                partialFillPolicy: 'partial-fill',
            },
        });
        // Final 990,000 on 1,000,000 over 2026-01-01T00:00 to
        // 2026-01-04T10:05 (295,500 seconds = 0.009364377 years):
        // (0.99)^(1/0.009364377) - 1 = -0.6581... (hand-computed).
        expect(result.metrics.cagr).toBeCloseTo(-0.658, 3);
        // One closed trade: buy 10 @ 100 (100,000), sell 10 @ 90
        // (90,000): realised -10,000 paise, a loss.
        expect(result.metrics.winRate).toBe(0);
        expect(result.metrics.tradeStatistics.closedTradeCount).toBe(1);
        expect(result.metrics.tradeStatistics.winningTradeCount).toBe(0);
        expect(result.metrics.tradeStatistics.losingTradeCount).toBe(1);
        expect(result.metrics.tradeStatistics.totalRealizedMinorUnits).toBe(-10_000);
        expect(result.metrics.tradeStatistics.grossLosingMinorUnits).toBe(-10_000);
        expect(result.metrics.tradeStatistics.averageLossMinorUnits).toBe(-10_000);
        expect(result.metrics.tradeStatistics.openTradeCount).toBe(0);
        expect(result.metrics.tradeStatistics.openPositionValueMinorUnits).toBe(0);
        expect(result.metrics.tradeStatistics.unmatchedSellQuantity).toBe(0);
        // Exposure fractions 0, 110000/1010000, 90000/990000, 0.
        expect(result.metrics.averageExposure).toBeCloseTo(
            (0 + 110_000 / 1_010_000 + 90_000 / 990_000 + 0) / 4,
            10,
        );
        expect(result.metrics.maxExposure).toBeCloseTo(110_000 / 1_010_000, 10);
        expect(result.metrics.timeInMarket).toBe(0.5);
        // The standalone helper agrees with the in-run metrics when
        // given the same run start.
        const recomputed = computeRunMetrics(result, '2026-01-01T00:00:00.000Z');
        expect(recomputed.cagr).toBeCloseTo(result.metrics.cagr ?? 0, 10);
        expect(recomputed.winRate).toBe(result.metrics.winRate);
        expect(recomputed.tradeStatistics.totalRealizedMinorUnits).toBe(
            result.metrics.tradeStatistics.totalRealizedMinorUnits,
        );
        expect(recomputed.averageExposure).toBeCloseTo(result.metrics.averageExposure ?? 0, 10);
        // Ruling 1A: terminal valuation label + cash/holdings carried through.
        expect(recomputed.terminalValuation).toEqual(result.metrics.terminalValuation);
        expect(recomputed.terminalValuation.methodology).toBe(
            'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        );
        expect(recomputed.terminalValuation.isVerifiedMarketPrice).toBe(false);
        expect(recomputed.finalCashMinorUnits).toBe(result.metrics.finalCashMinorUnits);
        expect(recomputed.finalHoldingsValueMinorUnits)
            .toBe(result.metrics.finalHoldingsValueMinorUnits);
        expect(recomputed.finalCashMinorUnits + recomputed.finalHoldingsValueMinorUnits)
            .toBe(result.metrics.finalPortfolioValueMinorUnits);
    });
});

describe('outcome attribution audit probes', () => {
    it('partial sells of one lot sum exactly to total profit (no rounding drift)', () => {
        // Buy 3 for 100 paise total; sell 1 three times for 34 each.
        // True profit = 102 - 100 = 2 paise, not 3 x round(2/3) = 3.
        const sellOne = (decisionAt: string): ReturnType<typeof decision> => decision({
            decisionAt,
            orders: [order({
                side: 'sell', signalAt: decisionAt, requestedQuantity: 1, filledQuantity: 1,
                executedPriceMinorUnits: 34, grossMinorUnits: 34, netCashMinorUnits: 34,
            })],
        });
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({
                    side: 'buy', requestedQuantity: 3, filledQuantity: 3,
                    executedPriceMinorUnits: 33, grossMinorUnits: 99, netCashMinorUnits: -100,
                })] }),
                sellOne(DEC2), sellOne(DEC3), sellOne(DEC4),
            ],
            finalPortfolioValueMinorUnits: 1_000_002,
            finalCashMinorUnits: 1_000_002,
        });
        expect(stats.totalRealizedMinorUnits).toBe(2);
        expect(stats.grossWinningMinorUnits + stats.grossLosingMinorUnits)
            .toBe(stats.totalRealizedMinorUnits);
    });

    it('a fully unmatched sell is not a closed breakeven trade', () => {
        const stats = computeTradeStatistics({
            decisions: [decision({ decisionAt: DEC1, orders: [order({ side: 'sell' })] })],
            finalPortfolioValueMinorUnits: 1_100_000,
            finalCashMinorUnits: 1_100_000,
        });
        expect(stats.unmatchedSellQuantity).toBe(10);
        expect(stats.closedTradeCount).toBe(0);
        expect(stats.breakevenTradeCount).toBe(0);
        expect(stats.winRate).toBeNull();
    });

    it('split restatement restates lots so post-split sells match (computeRunMetrics path)', () => {
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({ side: 'buy' })] }),
                decision({ decisionAt: DEC3, orders: [order({
                    side: 'sell', signalAt: DEC3, executionAt: OPEN4,
                    requestedQuantity: 20, filledQuantity: 20,
                    executedPriceMinorUnits: 6_000, grossMinorUnits: 120_000, netCashMinorUnits: 120_000,
                })] }),
            ],
            finalPortfolioValueMinorUnits: 1_020_000,
            finalCashMinorUnits: 1_020_000,
            corporateActionAdjustmentsApplied: [{
                eventId: 'split-1', instrumentId: 'instrument-1', type: 'split',
                effectiveAt: DEC2, appliedAt: DEC2, factor: 2, amountPerShareMinorUnits: null,
                quantityBeforeShares: 10, quantityAfterShares: 20, cashCreditMinorUnits: 0,
            }],
        } as never);
        expect(stats.unmatchedSellQuantity).toBe(0);
        expect(stats.totalRealizedMinorUnits).toBe(20_000);
    });
});

describe('execution-order FIFO + CAGR overflow (QA calc audit)', () => {
    it('matches a sell against lots filled before its execution, not earlier-signalled later fills', () => {
        // Old lot: buy 10 for 100,000 fills OPEN2. A second buy
        // signalled DEC2 (10 for 50,000) fills only OPEN4, after a
        // sell signalled DEC3 fills at DEC3+ (execution DEC3 evening
        // fixture time) for 110,000. Execution-order FIFO closes the
        // old lot: realised +10,000, open cost 50,000. Decision-order
        // matching would close the 50,000 lot first (+60,000).
        const stats = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: DEC1, orders: [order({ side: 'buy' })] }),
                decision({
                    decisionAt: DEC2,
                    orders: [order({
                        side: 'buy', signalAt: DEC2, executionAt: OPEN4,
                        executedPriceMinorUnits: 5000, grossMinorUnits: 50_000,
                        netCashMinorUnits: -50_000,
                    })],
                }),
                decision({
                    decisionAt: DEC3,
                    orders: [order({
                        side: 'sell', signalAt: DEC3,
                        executionAt: '2026-01-03T12:00:00.000Z',
                        executedPriceMinorUnits: 11_000, grossMinorUnits: 110_000,
                        netCashMinorUnits: 110_000,
                    })],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_010_000,
            finalCashMinorUnits: 960_000,
        });
        expect(stats.totalRealizedMinorUnits).toBe(10_000);
        expect(stats.openCostBasisMinorUnits).toBe(50_000);
        expect(stats.unmatchedSellQuantity).toBe(0);
    });

    it('reports CAGR unavailable instead of Infinity for an extreme short window', () => {
        const result = computeCagr({
            initialCapitalMinorUnits: 1,
            finalPortfolioValueMinorUnits: Number.MAX_SAFE_INTEGER,
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2026-01-01T00:00:01.000Z',
        });
        expect(result.cagr).toBeNull();
        expect(result.cagrUnavailableReason).toMatch(/outside the supported numeric range/);
    });
});
