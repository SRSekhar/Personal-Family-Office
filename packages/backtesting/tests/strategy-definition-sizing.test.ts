import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { BacktestBarObservation } from '../src/contracts.js';
import type { DecisionTimeView } from '../src/decision-time-projection.js';
import type { SimulationPortfolioSnapshot } from '../src/simulation.js';
import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    compileStrategyDefinition,
    describeStrategyDefinition,
    validateStrategyDefinition,
} from '../src/strategy-definition.js';

// Synthetic fixtures only; direct `evaluate()` tests use hand-built
// projected views. All prices are synthetic INR values.
//
// View under test: two visible closes for instrument-1 (90 then 100),
// so `close-above-previous-close` holds at DEC2; latest close 100
// (10,000 paise). Portfolio cash is 1,000,000 paise (₹10,000) unless
// stated otherwise.
const DEC2 = '2026-01-02T10:05:00.000Z';

function bar(
    close: number,
    endAt: string,
    startAt: string,
    instrumentId = 'instrument-1',
): BacktestBarObservation {
    return {
        instrumentId,
        interval: '1d',
        startAt,
        endAt,
        open: close,
        high: close + 10,
        low: close - 5,
        close,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: endAt,
        recordedAt: `${endAt.slice(0, 10)}T11:00:00.000Z`,
    };
}

function view(
    bars: readonly BacktestBarObservation[],
    memberInstrumentIds: readonly string[] = ['instrument-1'],
    decisionAt = DEC2,
): DecisionTimeView {
    return {
        decisionAt,
        recordedAtCutoff: '2026-01-10T00:00:00.000Z',
        bars,
        memberInstrumentIds,
        withheldBars: [],
        withheldMemberships: [],
        unknownMembershipInstrumentIds: [],
        corporateActions: [],
        withheldCorporateActions: [],
        disclosures: [],
        survivorshipBiasStatement: 'Synthetic fixture statement.',
    };
}

function twoBarView(): DecisionTimeView {
    return view([
        bar(90, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        bar(100, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z'),
    ]);
}

function portfolio(
    holdings: ReadonlyArray<{ instrumentId: string; quantity: number }>,
    cashMinorUnits = 1_000_000,
): SimulationPortfolioSnapshot {
    return { decisionAt: DEC2, cashMinorUnits, holdings: [...holdings] };
}

function definition(overrides: Partial<StrategyDefinition> = {}): StrategyDefinition {
    return {
        id: 'strategy-pct',
        version: '1.0.0',
        interval: '1d',
        rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
        sizing: { mode: 'percent-of-portfolio-value', fraction: 0.5 },
        exitOnRuleFalse: 'sell-all',
        ...overrides,
    };
}

describe('strategy sizing: percent of portfolio value', () => {
    it('sizes from the settled portfolio value: 50% of 1,000,000 paise at 10,000 paise buys 50 shares', () => {
        const strategy = compileStrategyDefinition(definition());
        expect(strategy.evaluate(twoBarView(), portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 50 },
        ]);
    });

    it('rounds down and values settled holdings: 50% of (900,000 cash + 10 x 10,000) at 10,000 buys 50 shares', () => {
        const strategy = compileStrategyDefinition(definition());
        // Portfolio value 950,000 + 10 x 5,000 (instrument-2 at
        // 50 rupees) = 1,000,000; 50% is 500,000 paise, which buys 50
        // shares at 10,000. The buy itself is still placed only when
        // the settled holding is zero for this instrument, so a second
        // instrument's holding values the portfolio.
        const viewWithTwoInstruments = view(
            [
                bar(90, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z'),
                bar(100, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z'),
                bar(50, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z', 'instrument-2'),
                bar(50, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z', 'instrument-2'),
            ],
            ['instrument-1', 'instrument-2'],
        );
        expect(
            strategy.evaluate(
                viewWithTwoInstruments,
                portfolio([{ instrumentId: 'instrument-2', quantity: 10 }], 950_000),
            ),
        ).toEqual([{ instrumentId: 'instrument-1', side: 'buy', quantity: 50 }]);
    });

    it('buys nothing when the fraction buys less than one share', () => {
        const strategy = compileStrategyDefinition(
            definition({ sizing: { mode: 'percent-of-portfolio-value', fraction: 0.001 } }),
        );
        // 0.1% of 1,000,000 is 1,000 paise: less than one 10,000-paise share.
        expect(strategy.evaluate(twoBarView(), portfolio([]))).toEqual([]);
    });

    it('buys nothing when a settled holding cannot be priced from visible bars', () => {
        const strategy = compileStrategyDefinition(definition());
        // instrument-2 is held but has no visible bar: the portfolio
        // value is unknowable, so no percent-sized buy is placed.
        expect(
            strategy.evaluate(
                twoBarView(),
                portfolio([{ instrumentId: 'instrument-2', quantity: 10 }]),
            ),
        ).toEqual([]);
    });

    it('rejects a fraction outside (0, 1] and unknown sizing fields', () => {
        expect(() =>
            validateStrategyDefinition(
                definition({ sizing: { mode: 'percent-of-portfolio-value', fraction: 0 } }),
            ),
        ).toThrow(/fraction must be a finite number greater than 0 and at most 1/i);
        expect(() =>
            validateStrategyDefinition(
                definition({ sizing: { mode: 'percent-of-portfolio-value', fraction: 1.5 } }),
            ),
        ).toThrow(/fraction must be a finite number greater than 0 and at most 1/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: {
                        mode: 'percent-of-portfolio-value',
                        fraction: 0.5,
                        extra: 1,
                    } as never,
                }),
            ),
        ).toThrow(/unknown field 'extra'/i);
    });

    it('describes percent sizing in words', () => {
        expect(describeStrategyDefinition(definition())).toMatch(
            /fraction 0\.5 of the settled portfolio value/i,
        );
    });
});

describe('strategy constraints', () => {
    it('skips a buy that would breach the per-position cap, never resizing it', () => {
        const strategy = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-quantity', quantity: 60 },
                constraints: { maxPositionFractionOfPortfolio: 0.5 },
            }),
        );
        // 60 shares at 10,000 paise is 600,000 of a 1,000,000 portfolio: 60% > 50% cap.
        expect(strategy.evaluate(twoBarView(), portfolio([]))).toEqual([]);
        const withinCap = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-quantity', quantity: 50 },
                constraints: { maxPositionFractionOfPortfolio: 0.5 },
            }),
        );
        // Exactly 50% is within the cap.
        expect(withinCap.evaluate(twoBarView(), portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 50 },
        ]);
    });

    it('skips a new position when the maximum position count is reached', () => {
        const strategy = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-quantity', quantity: 10 },
                constraints: { maxPositions: 1 },
            }),
        );
        const viewWithTwoInstruments = view(
            [
                bar(90, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z'),
                bar(100, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z'),
                bar(50, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z', 'instrument-2'),
                bar(50, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z', 'instrument-2'),
            ],
            ['instrument-1', 'instrument-2'],
        );
        // One settled position already exists (instrument-2), so no
        // second position is opened.
        expect(
            strategy.evaluate(
                viewWithTwoInstruments,
                portfolio([{ instrumentId: 'instrument-2', quantity: 10 }]),
            ),
        ).toEqual([]);
    });

    it('skips a buy that would breach the exposure cap', () => {
        const strategy = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-quantity', quantity: 60 },
                constraints: { maxExposureFraction: 0.5 },
            }),
        );
        // Fully in cash: buying 600,000 of a 1,000,000 portfolio
        // would invest 60% > 50% cap.
        expect(strategy.evaluate(twoBarView(), portfolio([]))).toEqual([]);
    });

    it('never constrains sells', () => {
        const strategy = compileStrategyDefinition(
            definition({
                constraints: {
                    maxPositionFractionOfPortfolio: 0.01,
                    maxPositions: 1,
                    maxExposureFraction: 0.01,
                },
            }),
        );
        const fallingView = view([
            bar(100, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z'),
            bar(90, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z'),
        ]);
        // Rules no longer hold (100 -> 90 is below the previous
        // close), exit is sell-all: the whole holding is sold despite
        // every cap being tiny.
        expect(
            strategy.evaluate(
                fallingView,
                portfolio([{ instrumentId: 'instrument-1', quantity: 10 }]),
            ),
        ).toEqual([{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }]);
    });

    it('rejects invalid constraints and an empty constraints object', () => {
        expect(() =>
            validateStrategyDefinition(
                definition({ constraints: { maxPositionFractionOfPortfolio: 0 } }),
            ),
        ).toThrow(/must be a finite number greater than 0 and at most 1/i);
        expect(() =>
            validateStrategyDefinition(definition({ constraints: { maxPositions: 0 } })),
        ).toThrow(/maxPositions must be a positive safe integer/i);
        expect(() => validateStrategyDefinition(definition({ constraints: {} }))).toThrow(
            /at least one cap/i,
        );
        expect(() =>
            validateStrategyDefinition(definition({ constraints: { unknown: 1 } as never })),
        ).toThrow(/unknown field 'unknown'/i);
    });

    it('constraints change the parameters digest and appear in the description', () => {
        const unconstrained = compileStrategyDefinition(
            definition({ sizing: { mode: 'fixed-quantity', quantity: 10 } }),
        );
        const constrained = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-quantity', quantity: 10 },
                constraints: { maxPositions: 2 },
            }),
        );
        expect(constrained.parametersDigest).not.toBe(unconstrained.parametersDigest);
        expect(
            describeStrategyDefinition(
                definition({
                    sizing: { mode: 'fixed-quantity', quantity: 10 },
                    constraints: { maxPositions: 2 },
                }),
            ),
        ).toMatch(/at most 2 simultaneous position/i);
    });
});

describe('portfolio-wide strategy constraints', () => {
    const ids = ['a', 'b', 'c'];
    const multiView = (): DecisionTimeView =>
        view(
            ids.flatMap((id) => [
                bar(100, '2026-01-01T10:00:00.000Z', '2026-01-01T00:00:00.000Z', id),
                bar(110, '2026-01-02T10:00:00.000Z', '2026-01-02T00:00:00.000Z', id),
            ]),
            ids,
        );
    const multiDefinition = (overrides: Partial<StrategyDefinition> = {}): StrategyDefinition =>
        definition({
            rules: ids.slice(0, 2).map((instrumentId) => ({
                instrumentId,
                kind: 'close-above-moving-average',
                windowBars: 2,
            })),
            constraints: { maxPositions: 1, maxExposureFraction: 0.5 },
            ...overrides,
        });

    it('reproduces audit C05-03: reserves the first 45-share buy before checking the second', () => {
        expect(
            compileStrategyDefinition(multiDefinition()).evaluate(multiView(), portfolio([])),
        ).toEqual([{ instrumentId: 'a', side: 'buy', quantity: 45 }]);
    });
    it('checks exposure independently of position count and permits equality', () => {
        const strategy = compileStrategyDefinition(
            multiDefinition({
                sizing: { mode: 'fixed-quantity', quantity: 25 },
                constraints: { maxPositions: 3, maxExposureFraction: 0.55 },
            }),
        );
        // 25 x 11,000 twice is exactly 55% of 1,000,000.
        expect(strategy.evaluate(multiView(), portfolio([]))).toEqual([
            { instrumentId: 'a', side: 'buy', quantity: 25 },
            { instrumentId: 'b', side: 'buy', quantity: 25 },
        ]);
        const tighter = compileStrategyDefinition(
            multiDefinition({
                sizing: { mode: 'fixed-quantity', quantity: 25 },
                constraints: { maxExposureFraction: 0.5499 },
            }),
        );
        expect(tighter.evaluate(multiView(), portfolio([]))).toEqual([
            { instrumentId: 'a', side: 'buy', quantity: 25 },
        ]);
    });

    it('counts existing positions outside the strategy and skips only breaching buys', () => {
        const strategy = compileStrategyDefinition(
            multiDefinition({
                sizing: { mode: 'fixed-quantity', quantity: 10 },
                constraints: { maxPositions: 2, maxExposureFraction: 0.5 },
            }),
        );
        expect(
            strategy.evaluate(
                multiView(),
                portfolio([{ instrumentId: 'c', quantity: 10 }], 890_000),
            ),
        ).toEqual([{ instrumentId: 'a', side: 'buy', quantity: 10 }]);
    });

    it('reserves buys from other strategies and fails closed for unpriced reservations', () => {
        const strategy = compileStrategyDefinition(
            multiDefinition({
                sizing: { mode: 'fixed-quantity', quantity: 10 },
                constraints: { maxPositions: 2, maxExposureFraction: 0.5 },
            }),
        );
        const snapshot = { ...portfolio([]), pendingBuys: [{ instrumentId: 'c', quantity: 20 }] };
        expect(strategy.evaluate(multiView(), snapshot)).toEqual([
            { instrumentId: 'a', side: 'buy', quantity: 10 },
        ]);
        expect(
            strategy.evaluate(multiView(), {
                ...snapshot,
                pendingBuys: [{ instrumentId: 'unknown', quantity: 1 }],
            }),
        ).toEqual([]);
        expect(snapshot.pendingBuys).toEqual([{ instrumentId: 'c', quantity: 20 }]);
    });

    it('does not duplicate a pending instrument or release capacity for a pending sell', () => {
        const strategy = compileStrategyDefinition(
            multiDefinition({
                sizing: { mode: 'fixed-quantity', quantity: 10 },
                constraints: { maxPositions: 1 },
            }),
        );
        expect(
            strategy.evaluate(multiView(), {
                ...portfolio([]),
                pendingBuys: [{ instrumentId: 'a', quantity: 10 }],
            }),
        ).toEqual([]);
        expect(
            strategy.evaluate(multiView(), portfolio([{ instrumentId: 'c', quantity: 1 }])),
        ).toEqual([]);
    });

    it('is deterministic for simultaneous independent evaluations of the same snapshot', async () => {
        const strategy = compileStrategyDefinition(multiDefinition());
        const snapshot = { ...portfolio([]), pendingBuys: [{ instrumentId: 'c', quantity: 1 }] };
        const results = await Promise.all(
            Array.from({ length: 8 }, () => Promise.resolve().then(() => strategy.evaluate(multiView(), snapshot))),
        );
        expect(results).toEqual(Array.from({ length: 8 }, () => []));
    });
});
