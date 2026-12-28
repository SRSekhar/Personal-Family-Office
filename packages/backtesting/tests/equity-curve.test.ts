import { describe, expect, it } from 'vitest';

import type { SimulationDecisionResult, SimulationOrderResult } from '../src/simulation.js';
import { buildEquityCurve, computeCalmarRatio, computeCostDrag } from '../src/equity-curve.js';
import { computeTradeStatistics } from '../src/run-metrics.js';

// Synthetic fixtures only; every expectation is hand-calculated in
// the comments. Mission R Day 3 slice B: equity curve, drawdown
// path, Calmar, cost drag, expectancy / payoff / streaks.

const D1 = '2026-01-01T10:05:00.000Z';
const D2 = '2026-01-02T10:05:00.000Z';
const D3 = '2026-01-03T10:05:00.000Z';
const D4 = '2026-01-04T10:05:00.000Z';
const D5 = '2026-01-05T10:05:00.000Z';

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
        signalAt: D1,
        executionAt: D2,
        referenceOpenMinorUnits: 10_000,
        fillBarStartAt: D2,
        fillBarEndAt: D3,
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

describe('equity curve', () => {
    // Initial capital 1,000,000 paise. Values: 1,000,000 /
    // 1,100,000 / 990,000 / 1,045,000 / 1,210,000.
    // Period returns: -, +10%, -10% (990/1100), +55/990, +165/1045.
    // Cumulative vs initial: 0, +10%, -1%, +4.5%, +21%.
    // Running peak: 1.00M, 1.10M, 1.10M, 1.10M, 1.21M.
    // Drawdown: 0, 0, -10%, -5% (1045/1100), 0.
    const curve = buildEquityCurve({
        initialCapitalMinorUnits: 1_000_000,
        decisions: [
            decision({
                decisionAt: D1,
                portfolioValueMinorUnits: 1_000_000,
                cashMinorUnits: 1_000_000,
            }),
            decision({
                decisionAt: D2,
                portfolioValueMinorUnits: 1_100_000,
                cashMinorUnits: 600_000,
            }),
            decision({
                decisionAt: D3,
                portfolioValueMinorUnits: 990_000,
                cashMinorUnits: 600_000,
            }),
            decision({
                decisionAt: D4,
                portfolioValueMinorUnits: 1_045_000,
                cashMinorUnits: 600_000,
            }),
            decision({
                decisionAt: D5,
                portfolioValueMinorUnits: 1_210_000,
                cashMinorUnits: 1_210_000,
            }),
        ],
    });

    it('builds one point per decision with period/cumulative returns and drawdown', () => {
        expect(curve.points).toHaveLength(5);
        expect(curve.points.map((point) => point.periodReturn)).toEqual([
            null,
            expect.closeTo(0.1, 12),
            expect.closeTo(-0.1, 12),
            expect.closeTo(55 / 990, 12),
            expect.closeTo(165 / 1045, 12),
        ]);
        expect(curve.points.map((point) => point.cumulativeReturnVsInitialCapital)).toEqual([
            0,
            expect.closeTo(0.1, 12),
            expect.closeTo(-0.01, 12),
            expect.closeTo(0.045, 12),
            expect.closeTo(0.21, 12),
        ]);
        expect(curve.points.map((point) => point.drawdownFromPeak)).toEqual([
            0,
            0,
            expect.closeTo(-0.1, 12),
            expect.closeTo(-0.05, 12),
            0,
        ]);
        expect(curve.points[1]?.holdingsValueMinorUnits).toBe(500_000);
        expect(curve.points[2]?.runningPeakMinorUnits).toBe(1_100_000);
        expect(curve.points[2]?.runningPeakAt).toBe(D2);
    });

    it('summarises max/current drawdown, underwater stretch and best/worst periods', () => {
        expect(curve.maxDrawdown).toBeCloseTo(-0.1, 12);
        expect(curve.maxDrawdownPeakAt).toBe(D2);
        expect(curve.maxDrawdownTroughAt).toBe(D3);
        expect(curve.currentDrawdown).toBe(0);
        // D3 and D4 are below the D2 peak: 2 consecutive points.
        expect(curve.longestUnderwaterPoints).toBe(2);
        expect(curve.longestUnderwaterStartAt).toBe(D3);
        expect(curve.longestUnderwaterEndAt).toBe(D4);
        expect(curve.bestPeriodReturn).toBeCloseTo(165 / 1045, 12);
        expect(curve.bestPeriodReturnAt).toBe(D5);
        expect(curve.worstPeriodReturn).toBeCloseTo(-0.1, 12);
        expect(curve.worstPeriodReturnAt).toBe(D3);
    });

    it('reports unavailable with reasons for zero or one decision, never a guessed figure', () => {
        const empty = buildEquityCurve({ decisions: [], initialCapitalMinorUnits: 1_000_000 });
        expect(empty.points).toEqual([]);
        expect(empty.maxDrawdown).toBeNull();
        expect(empty.maxDrawdownUnavailableReason).toContain('at least one decision');
        expect(empty.currentDrawdown).toBeNull();
        expect(empty.longestUnderwaterPoints).toBeNull();

        const single = buildEquityCurve({
            decisions: [decision({ decisionAt: D1 })],
            initialCapitalMinorUnits: 1_000_000,
        });
        expect(single.points[0]?.periodReturn).toBeNull();
        expect(single.maxDrawdown).toBeNull();
        expect(single.maxDrawdownUnavailableReason).toContain('at least two');
        expect(single.currentDrawdown).toBe(0);
        expect(single.longestUnderwaterPoints).toBe(0);
        expect(single.bestPeriodReturn).toBeNull();
    });

    it('fails closed on corrupt valuations instead of repairing them', () => {
        expect(() =>
            buildEquityCurve({
                decisions: [decision({ decisionAt: D2 }), decision({ decisionAt: D1 })],
                initialCapitalMinorUnits: 1_000_000,
            }),
        ).toThrow(/strictly increasing/);
        expect(() =>
            buildEquityCurve({
                decisions: [
                    decision({
                        decisionAt: D1,
                        portfolioValueMinorUnits: 900_000,
                        cashMinorUnits: 1_000_000,
                    }),
                ],
                initialCapitalMinorUnits: 1_000_000,
            }),
        ).toThrow(/cash exceeds portfolio value/);
        expect(() =>
            buildEquityCurve({
                decisions: [
                    decision({ decisionAt: D1, portfolioValueMinorUnits: 0, cashMinorUnits: 0 }),
                ],
                initialCapitalMinorUnits: 1_000_000,
            }),
        ).toThrow(/positive safe integer/);
        expect(() =>
            buildEquityCurve({
                decisions: [decision({ decisionAt: D1 })],
                initialCapitalMinorUnits: 0,
            }),
        ).toThrow(/Initial capital/);
    });
});

describe('Calmar ratio', () => {
    it('is CAGR over absolute maximum drawdown: 0.21 / 0.10 = 2.1', () => {
        expect(
            computeCalmarRatio({
                cagr: 0.21,
                cagrUnavailableReason: null,
                maxDrawdown: -0.1,
                maxDrawdownUnavailableReason: null,
            }).calmarRatio,
        ).toBeCloseTo(2.1, 12);
    });

    it('is unavailable, never infinite, with no drawdown or a missing input', () => {
        const noDrawdown = computeCalmarRatio({
            cagr: 0.21,
            cagrUnavailableReason: null,
            maxDrawdown: 0,
            maxDrawdownUnavailableReason: null,
        });
        expect(noDrawdown.calmarRatio).toBeNull();
        expect(noDrawdown.calmarRatioUnavailableReason).toContain('never reported as infinite');
        const noCagr = computeCalmarRatio({
            cagr: null,
            cagrUnavailableReason: 'CAGR requires a final valuation strictly after the run start.',
            maxDrawdown: -0.1,
            maxDrawdownUnavailableReason: null,
        });
        expect(noCagr.calmarRatioUnavailableReason).toContain('requires CAGR');
    });

    it('rejects an impossible drawdown input', () => {
        expect(() =>
            computeCalmarRatio({
                cagr: 0.1,
                cagrUnavailableReason: null,
                maxDrawdown: 0.05,
                maxDrawdownUnavailableReason: null,
            }),
        ).toThrow(/between -1 and 0/);
    });
});

describe('cost drag', () => {
    it('attributes fees, commission, slippage and signed tick cost by side', () => {
        // Buy 10: fee 500, commission 1000, slippage 250, tick +5/share
        // against the buyer = +50. Sell 10: fee 500, commission 1100,
        // slippage 200, tick -3/share against the seller = +30.
        // Explicit costs 3100, slippage 450, tick cost 80, all-in 3630.
        const drag = computeCostDrag({
            initialCapitalMinorUnits: 1_000_000,
            decisions: [
                decision({
                    decisionAt: D1,
                    orders: [
                        order({
                            side: 'buy',
                            fixedFeeMinorUnits: 500,
                            proportionalCommissionMinorUnits: 1000,
                            slippageMinorUnits: 250,
                            tickAdjustmentMinorUnits: 5,
                        }),
                        order({
                            side: 'sell',
                            grossMinorUnits: 110_000,
                            fixedFeeMinorUnits: 500,
                            proportionalCommissionMinorUnits: 1100,
                            slippageMinorUnits: 200,
                            tickAdjustmentMinorUnits: -3,
                        }),
                        // A rejected order fills nothing and drags nothing.
                        order({
                            side: 'buy',
                            status: 'rejected',
                            filledQuantity: 0,
                            shortfallQuantity: 10,
                            grossMinorUnits: 0,
                            netCashMinorUnits: 0,
                        }),
                    ],
                }),
            ],
        });
        expect(drag.filledOrderCount).toBe(2);
        expect(drag.grossTradedMinorUnits).toBe(210_000);
        expect(drag.explicitCostsMinorUnits).toBe(3100);
        expect(drag.slippageMinorUnits).toBe(450);
        expect(drag.tickCostMinorUnits).toBe(80);
        expect(drag.allInDragMinorUnits).toBe(3630);
        expect(drag.allInDragFractionOfInitialCapital).toBeCloseTo(0.00363, 12);
        expect(drag.buy.tickCostMinorUnits).toBe(50);
        expect(drag.sell.tickCostMinorUnits).toBe(30);
    });

    it('counts a favourable tick adjustment as negative drag and refuses negative costs', () => {
        // Sell tick +2/share is in the seller's favour: -20 paise.
        const drag = computeCostDrag({
            initialCapitalMinorUnits: 1_000_000,
            decisions: [
                decision({
                    decisionAt: D1,
                    orders: [order({ side: 'sell', tickAdjustmentMinorUnits: 2 })],
                }),
            ],
        });
        expect(drag.tickCostMinorUnits).toBe(-20);
        expect(drag.allInDragMinorUnits).toBe(-20);
        expect(() =>
            computeCostDrag({
                initialCapitalMinorUnits: 1_000_000,
                decisions: [
                    decision({
                        decisionAt: D1,
                        orders: [order({ side: 'buy', fixedFeeMinorUnits: -1 })],
                    }),
                ],
            }),
        ).toThrow(/non-negative/);
    });
});

describe('expectancy, payoff ratio and streaks', () => {
    it('matches the hand example: +30000, -10000, +20000, +10000, 0, -5000', () => {
        // Six round trips, each buy 10 for 100,000 paise then sell.
        // Total realised 45,000; expectancy 45,000/6 = 7,500.
        // Gross wins 60,000 (avg 20,000), gross losses -15,000
        // (avg -7,500): profit factor 4, payoff 20,000/7,500.
        // Win rate 3/6. Streaks: wins +20000,+10000 = 2 (breakeven
        // breaks the run); losses never repeat = 1.
        const sellProceeds = [130_000, 90_000, 120_000, 110_000, 100_000, 95_000];
        const decisions: SimulationDecisionResult[] = [];
        sellProceeds.forEach((proceeds, index) => {
            const day = `2026-01-${String(index * 2 + 1).padStart(2, '0')}T10:05:00.000Z`;
            const nextDay = `2026-01-${String(index * 2 + 2).padStart(2, '0')}T10:05:00.000Z`;
            decisions.push(
                decision({
                    decisionAt: day,
                    orders: [order({ side: 'buy', signalAt: day, executionAt: day })],
                }),
                decision({
                    decisionAt: nextDay,
                    orders: [
                        order({
                            side: 'sell',
                            signalAt: nextDay,
                            executionAt: nextDay,
                            grossMinorUnits: proceeds,
                            netCashMinorUnits: proceeds,
                        }),
                    ],
                }),
            );
        });
        const stats = computeTradeStatistics({
            decisions,
            finalPortfolioValueMinorUnits: 1_045_000,
            finalCashMinorUnits: 1_045_000,
        });
        expect(stats.closedTradeCount).toBe(6);
        expect(stats.winRate).toBe(0.5);
        expect(stats.profitFactor).toBe(4);
        expect(stats.expectancyMinorUnits).toBe(7500);
        expect(stats.payoffRatio).toBeCloseTo(20_000 / 7500, 12);
        expect(stats.maxConsecutiveWinningTrades).toBe(2);
        expect(stats.maxConsecutiveLosingTrades).toBe(1);
    });

    it('reports expectancy/payoff unavailable with reasons when unsupported', () => {
        const none = computeTradeStatistics({
            decisions: [],
            finalPortfolioValueMinorUnits: 1_000_000,
            finalCashMinorUnits: 1_000_000,
        });
        expect(none.expectancyMinorUnits).toBeNull();
        expect(none.expectancyMinorUnitsUnavailableReason).toContain('closed trade');
        expect(none.payoffRatio).toBeNull();
        expect(none.maxConsecutiveWinningTrades).toBe(0);
        expect(none.maxConsecutiveLosingTrades).toBe(0);

        // One winning trade only: expectancy is that trade, payoff
        // needs a losing trade and is never infinite.
        const winOnly = computeTradeStatistics({
            decisions: [
                decision({ decisionAt: D1, orders: [order({ side: 'buy', executionAt: D1 })] }),
                decision({
                    decisionAt: D2,
                    orders: [
                        order({
                            side: 'sell',
                            executionAt: D2,
                            grossMinorUnits: 110_000,
                            netCashMinorUnits: 110_000,
                        }),
                    ],
                }),
            ],
            finalPortfolioValueMinorUnits: 1_010_000,
            finalCashMinorUnits: 1_010_000,
        });
        expect(winOnly.expectancyMinorUnits).toBe(10_000);
        expect(winOnly.payoffRatio).toBeNull();
        expect(winOnly.payoffRatioUnavailableReason).toContain('losing trade');
    });
});
