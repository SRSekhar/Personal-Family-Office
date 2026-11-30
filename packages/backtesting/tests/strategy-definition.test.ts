import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
} from '../src/contracts.js';
import type { DecisionTimeView } from '../src/decision-time-projection.js';
import type { SimulationPortfolioSnapshot } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    compileStrategyDefinition,
    describeStrategyDefinition,
    strategyDescriptorForDefinition,
    validateStrategyDefinition,
} from '../src/strategy-definition.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Direct `evaluate()` tests use hand-built projected views (bars the
// projection has already resolved as visible); the simulation test at
// the end runs a compiled definition through `runSimulation()` on the
// four-day fixture from simulation.test.ts (closes 100, 110, 90, 120;
// opens 100, 100, 110, 90; decisions 10:05, fills at the next session
// open).
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';

function bar(
    close: number,
    endAt: string,
    startAt: string,
    overrides: Partial<BacktestBarObservation> = {},
): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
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
        ...overrides,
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

function portfolio(
    holdings: ReadonlyArray<{ instrumentId: string; quantity: number }>,
): SimulationPortfolioSnapshot {
    return { decisionAt: DEC2, cashMinorUnits: 1_000_000, holdings: [...holdings] };
}

function definition(overrides: Partial<StrategyDefinition> = {}): StrategyDefinition {
    return {
        id: 'strategy-ma-2',
        version: '1.0.0',
        name: 'Synthetic moving-average definition',
        interval: '1d',
        rules: [
            { instrumentId: 'instrument-1', kind: 'close-above-moving-average', windowBars: 2 },
        ],
        sizing: { mode: 'fixed-quantity', quantity: 10 },
        exitOnRuleFalse: 'sell-all',
        ...overrides,
    };
}

describe('strategy-definition validation', () => {
    it('(1) a valid definition validates and normalises', () => {
        expect(validateStrategyDefinition(definition())).toEqual(definition());
        expect(validateStrategyDefinition(definition({ name: undefined }))).not.toHaveProperty(
            'name',
        );
    });

    it('(2) unknown fields are rejected at every level', () => {
        expect(() => validateStrategyDefinition({ ...definition(), unknown: true })).toThrow(
            /unknown field 'unknown'/i,
        );
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-previous-close',
                            extra: 1,
                        } as never,
                    ],
                }),
            ),
        ).toThrow(/unknown field 'extra'/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: { mode: 'fixed-quantity', quantity: 10, extra: 1 } as never,
                }),
            ),
        ).toThrow(/unknown field 'extra'/i);
    });

    it('(3) a non-1d interval, an empty id/version and an empty rule set are rejected', () => {
        expect(() => validateStrategyDefinition(definition({ interval: '1h' as never }))).toThrow(
            /interval must be '1d'/i,
        );
        expect(() => validateStrategyDefinition(definition({ id: '  ' }))).toThrow(
            /id must be a non-empty string/i,
        );
        expect(() => validateStrategyDefinition(definition({ version: '' }))).toThrow(
            /version must be a non-empty string/i,
        );
        expect(() => validateStrategyDefinition(definition({ rules: [] }))).toThrow(
            /at least one rule/i,
        );
    });

    it('(4) more than eight rules and duplicate rules are rejected', () => {
        const nineRules = Array.from({ length: 9 }, (_, index) => ({
            instrumentId: `instrument-${String(index + 1)}`,
            kind: 'close-above-previous-close' as const,
        }));
        expect(() => validateStrategyDefinition(definition({ rules: nineRules }))).toThrow(
            /at most 8 rules/i,
        );
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        { instrumentId: 'instrument-1', kind: 'close-above-previous-close' },
                        { instrumentId: 'instrument-1', kind: 'close-above-previous-close' },
                    ],
                }),
            ),
        ).toThrow(/duplicate rule/i);
        // Same kind with a different window is a different rule, not a duplicate.
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-moving-average',
                            windowBars: 2,
                        },
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-moving-average',
                            windowBars: 3,
                        },
                    ],
                }),
            ),
        ).not.toThrow();
    });

    it('(5) moving-average windows must be integers from 2 to 252; previous-close rules take no window', () => {
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-moving-average',
                            windowBars: 1,
                        },
                    ],
                }),
            ),
        ).toThrow(/windowBars must be an integer from 2 to 252/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-moving-average',
                            windowBars: 253,
                        },
                    ],
                }),
            ),
        ).toThrow(/windowBars must be an integer from 2 to 252/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-moving-average' }],
                }),
            ),
        ).toThrow(/windowBars must be an integer from 2 to 252/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-previous-close',
                            windowBars: 2,
                        },
                    ],
                }),
            ),
        ).toThrow(/windowBars is forbidden for a previous-close rule/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [
                        {
                            instrumentId: 'instrument-1',
                            kind: 'close-above-moving-average',
                            windowBars: 2.5,
                        },
                    ],
                }),
            ),
        ).toThrow(/windowBars must be an integer from 2 to 252/i);
    });

    it('(6) sizing and exit behaviour are explicit: no sizing or exit is defaulted', () => {
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: { mode: 'fixed-quantity', quantity: 0 },
                }),
            ),
        ).toThrow(/quantity must be a positive safe integer/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: { mode: 'fixed-cash-minor-units', amountMinorUnits: 0 },
                }),
            ),
        ).toThrow(/amountMinorUnits must be a positive safe integer/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: { mode: 'percent-of-cash' } as never,
                }),
            ),
        ).toThrow(/sizing mode must be/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    exitOnRuleFalse: 'stop-loss' as never,
                }),
            ),
        ).toThrow(/exitOnRuleFalse must be 'sell-all' or 'hold'/i);
        expect(() =>
            validateStrategyDefinition(
                definition({
                    sizing: undefined as never,
                }),
            ),
        ).toThrow(/sizing must be an object/i);
    });

    it('(7) an unknown rule kind is rejected', () => {
        expect(() =>
            validateStrategyDefinition(
                definition({
                    rules: [{ instrumentId: 'instrument-1', kind: 'rsi-below-30' } as never],
                }),
            ),
        ).toThrow(/kind is unsupported/i);
    });
});

describe('strategy-definition compilation and identity', () => {
    it('(8) identical definitions compile to identical digests; any field change changes the parameters digest only', () => {
        const first = compileStrategyDefinition(definition());
        const second = compileStrategyDefinition(definition());
        expect(first.implementationDigest).toBe(second.implementationDigest);
        expect(first.parametersDigest).toBe(second.parametersDigest);
        expect(first.id).toBe('strategy-ma-2');
        expect(first.version).toBe('1.0.0');
        const changed = compileStrategyDefinition(
            definition({ sizing: { mode: 'fixed-quantity', quantity: 5 } }),
        );
        expect(changed.parametersDigest).not.toBe(first.parametersDigest);
        expect(changed.implementationDigest).toBe(first.implementationDigest);
        const renamed = compileStrategyDefinition(definition({ version: '1.0.1' }));
        expect(renamed.parametersDigest).not.toBe(first.parametersDigest);
        expect(/^[a-f0-9]{64}$/u.test(first.implementationDigest)).toBe(true);
        expect(/^[a-f0-9]{64}$/u.test(first.parametersDigest)).toBe(true);
    });

    it('(9) the descriptor for a definition matches the compiled strategy exactly', () => {
        const compiled = compileStrategyDefinition(definition());
        expect(strategyDescriptorForDefinition(definition())).toEqual({
            id: compiled.id,
            version: compiled.version,
            implementationDigest: compiled.implementationDigest,
            parametersDigest: compiled.parametersDigest,
            supportedIntervals: ['1d'],
        });
    });

    it('(10) the description states the rules, the projection-only scope and the limitations', () => {
        const text = describeStrategyDefinition(definition());
        expect(text).toMatch(/strategy-ma-2/);
        expect(text).toMatch(/latest visible close above the 2-bar moving average/);
        expect(text).toMatch(/projected views only/);
        expect(text).toMatch(/next-bar-open/);
        expect(text).toMatch(/never executes, forecasts or recommends/);
    });
});

describe('compiled strategy evaluation over projected views only', () => {
    it('(11) close-above-moving-average: buys when the latest close is above the average, nothing when below', () => {
        const strategy = compileStrategyDefinition(definition());
        const above = view([
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        expect(strategy.evaluate(above, portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
        ]);
        const below = view([
            bar(110, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(90, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        // Rule false, exit sell-all, no holding: no order.
        expect(strategy.evaluate(below, portfolio([]))).toEqual([]);
    });

    it('(12) too few visible bars to evaluate a rule produces no order — neither a buy nor a sell', () => {
        const strategy = compileStrategyDefinition(definition());
        const oneBar = view([bar(100, DAY1, '2026-01-01T00:00:00.000Z')], ['instrument-1'], DEC1);
        expect(strategy.evaluate(oneBar, portfolio([]))).toEqual([]);
        expect(
            strategy.evaluate(oneBar, portfolio([{ instrumentId: 'instrument-1', quantity: 10 }])),
        ).toEqual([]);
        const prevClose = compileStrategyDefinition(
            definition({
                rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
            }),
        );
        expect(prevClose.evaluate(oneBar, portfolio([]))).toEqual([]);
    });

    it('(13) a non-member instrument receives no order even when its rule holds', () => {
        const strategy = compileStrategyDefinition(definition());
        const bars = view(
            [
                bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
                bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
            ],
            [],
        );
        expect(strategy.evaluate(bars, portfolio([]))).toEqual([]);
    });

    it('(14) a buy is placed only when the settled holding is zero: no pyramiding on a persistently true rule', () => {
        const strategy = compileStrategyDefinition(definition());
        const bars = view([
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        expect(
            strategy.evaluate(bars, portfolio([{ instrumentId: 'instrument-1', quantity: 10 }])),
        ).toEqual([]);
    });

    it('(15) exit sell-all sells the whole settled holding when the rules stop holding; exit hold places no order', () => {
        const sellAll = compileStrategyDefinition(definition());
        const hold = compileStrategyDefinition(definition({ exitOnRuleFalse: 'hold' }));
        const bars = view([
            bar(110, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(90, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        const held = portfolio([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(sellAll.evaluate(bars, held)).toEqual([
            { instrumentId: 'instrument-1', side: 'sell', quantity: 10 },
        ]);
        expect(hold.evaluate(bars, held)).toEqual([]);
    });

    it('(16) rules for one instrument combine with AND: both holding buys', () => {
        const strategy = compileStrategyDefinition(
            definition({
                rules: [
                    {
                        instrumentId: 'instrument-1',
                        kind: 'close-above-moving-average',
                        windowBars: 2,
                    },
                    { instrumentId: 'instrument-1', kind: 'close-above-previous-close' },
                ],
            }),
        );
        // Closes 100, 110: above the 2-bar average (105) and above the previous close.
        const bothHold = view([
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        expect(strategy.evaluate(bothHold, portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
        ]);
        // Closes 100, 90, 95: the 2-bar average is 92.5 and the previous close is 90,
        // so both rules hold again at the third decision — but the window-2 average
        // always lies between the last two closes, so these two rules cannot
        // disagree with a window of 2; a disagreeing case needs a wider window
        // and is covered by test (17).
        const bothHold2 = view(
            [
                bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
                bar(90, DAY2, '2026-01-02T00:00:00.000Z'),
                bar(95, DAY3, '2026-01-03T00:00:00.000Z'),
            ],
            ['instrument-1'],
            DEC3,
        );
        expect(strategy.evaluate(bothHold2, portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
        ]);
    });

    it('(17) AND with a window-3 rule: one rule holding and the other failing produces no buy', () => {
        const strategy = compileStrategyDefinition(
            definition({
                rules: [
                    {
                        instrumentId: 'instrument-1',
                        kind: 'close-above-moving-average',
                        windowBars: 3,
                    },
                    { instrumentId: 'instrument-1', kind: 'close-above-previous-close' },
                ],
            }),
        );
        // Closes 100, 90, 95: 3-bar average 95, latest 95 is NOT above 95 (MA fails);
        // previous close 90, 95 > 90 (prev-close holds). AND fails: no order.
        const maFails = view(
            [
                bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
                bar(90, DAY2, '2026-01-02T00:00:00.000Z'),
                bar(95, DAY3, '2026-01-03T00:00:00.000Z'),
            ],
            ['instrument-1'],
            DEC3,
        );
        expect(strategy.evaluate(maFails, portfolio([]))).toEqual([]);
        // Closes 100, 120, 110: 3-bar average 110, latest 110 is NOT above 110 (MA fails);
        // previous close 120, 110 < 120 (prev-close fails too). Closes 90, 100, 105:
        // average (90+100+105)/3 = 98.33, 105 > 98.33 holds; previous 100, 105 > 100 holds: buy.
        const bothHold = view(
            [
                bar(90, DAY1, '2026-01-01T00:00:00.000Z'),
                bar(100, DAY2, '2026-01-02T00:00:00.000Z'),
                bar(105, DAY3, '2026-01-03T00:00:00.000Z'),
            ],
            ['instrument-1'],
            DEC3,
        );
        expect(strategy.evaluate(bothHold, portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
        ]);
    });

    it('(18) fixed-cash sizing converts at the latest visible close, rounded down, and buys nothing below one share', () => {
        const strategy = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-cash-minor-units', amountMinorUnits: 100_050 },
            }),
        );
        const bars = view([
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        // Latest close 110 = 11,000 paise; 100,050 / 11,000 = 9.09 -> 9 shares.
        expect(strategy.evaluate(bars, portfolio([]))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 9 },
        ]);
        const tooSmall = compileStrategyDefinition(
            definition({
                sizing: { mode: 'fixed-cash-minor-units', amountMinorUnits: 5000 },
            }),
        );
        expect(tooSmall.evaluate(bars, portfolio([]))).toEqual([]);
    });

    it('(19) evaluation is deterministic and reads only the supplied view: input order does not change the result', () => {
        const strategy = compileStrategyDefinition(definition());
        const forward = view([
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
        ]);
        const reversed = view([
            bar(110, DAY2, '2026-01-02T00:00:00.000Z'),
            bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
        ]);
        expect(strategy.evaluate(reversed, portfolio([]))).toEqual(
            strategy.evaluate(forward, portfolio([])),
        );
        expect(strategy.evaluate(forward, portfolio([]))).toEqual(
            strategy.evaluate(forward, portfolio([])),
        );
    });
});

describe('compiled strategy definition through runSimulation', () => {
    function membership(
        overrides: Partial<BacktestUniverseMembership> & { id: string },
    ): BacktestUniverseMembership {
        return {
            instrumentId: 'instrument-1',
            status: 'included',
            effectiveFrom: '2025-01-01T00:00:00.000Z',
            availableAt: '2025-01-01T00:00:00.000Z',
            recordedAt: '2026-01-01T00:00:00.000Z',
            sourceEvidenceId: 'synthetic-evidence-1',
            ...overrides,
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
        pointInTimeStatus: 'per-observation' as const,
    };

    function dataset(): BacktestDataset {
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
            source,
            contentDigest: digest,
            recordedAt: '2026-01-05T00:00:00.000Z',
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-04T23:59:59.000Z',
                status: 'complete',
                expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
            },
            bars: [
                bar(100, DAY1, '2026-01-01T00:00:00.000Z'),
                bar(110, DAY2, '2026-01-02T00:00:00.000Z', { open: 100, high: 115, low: 95 }),
                bar(90, DAY3, '2026-01-03T00:00:00.000Z', { open: 110, high: 115, low: 85 }),
                bar(120, DAY4, '2026-01-04T00:00:00.000Z', { open: 90, high: 125, low: 85 }),
            ],
        };
    }

    function configuration(strategyDefinition: StrategyDefinition): BacktestRunConfiguration {
        return {
            id: 'run-1',
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            recordedAtCutoff: '2026-01-10T00:00:00.000Z',
            currency: Currency.INR,
            initialCapital: { amount: 10000, currency: Currency.INR },
            datasetIds: ['dataset-1'],
            universeId: 'universe-1',
            universeVersion: 1,
            universeSelection: 'point-in-time',
            survivorshipBiasAcknowledged: false,
            calendarId: 'calendar-1',
            calendarVersion: 1,
            strategy: strategyDescriptorForDefinition(strategyDefinition),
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

    function context(): {
        datasets: readonly BacktestDataset[];
        universe: BacktestUniverse;
        calendar: BacktestTradingCalendar;
    } {
        return {
            datasets: [dataset()],
            universe: {
                id: 'universe-1',
                version: 1,
                name: 'Synthetic universe',
                pointInTimeComplete: true,
                recordedAt: '2026-01-01T00:00:00.000Z',
                memberships: [membership({ id: 'membership-1' })],
            },
            calendar: {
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
            },
        };
    }

    it('(20) a compiled definition buys on the moving-average signal, sells on its exit, and fills next-bar-open', () => {
        const strategyDefinition = definition();
        const strategy = compileStrategyDefinition(strategyDefinition);
        const result = runSimulation({
            configuration: configuration(strategyDefinition),
            context: context(),
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy,
            executionAssumptions: {
                fixedFeeMinorUnits: 0,
                proportionalCommissionBasisPoints: 0,
                slippageBasisPoints: 0,
                partialFillPolicy: 'partial-fill',
            },
        });
        expect(result.strategy).toEqual({
            id: strategy.id,
            version: strategy.version,
            implementationDigest: strategy.implementationDigest,
            parametersDigest: strategy.parametersDigest,
        });
        // DEC1: one visible bar, window 2 not evaluable: no order.
        expect(result.decisions[0]?.orders).toEqual([]);
        // DEC2: closes 100, 110; average 105; 110 > 105: buy 10, filled at the day-3 open (110).
        expect(result.decisions[1]?.orders).toHaveLength(1);
        expect(result.decisions[1]?.orders[0]).toMatchObject({
            side: 'buy',
            requestedQuantity: 10,
            filledQuantity: 10,
            status: 'filled',
            signalAt: DEC2,
            executionAt: '2026-01-03T00:00:00.000Z',
            executedPriceMinorUnits: 11000,
        });
        // DEC3: closes 100, 110, 90; 2-bar average 100; 90 < 100: exit sell-all 10, filled at the day-4 open (90).
        expect(result.decisions[2]?.orders).toHaveLength(1);
        expect(result.decisions[2]?.orders[0]).toMatchObject({
            side: 'sell',
            requestedQuantity: 10,
            filledQuantity: 10,
            status: 'filled',
            signalAt: DEC3,
            executionAt: '2026-01-04T00:00:00.000Z',
            executedPriceMinorUnits: 9000,
        });
        // DEC4: closes 90, 120; average 105; 120 > 105: buy 10, but no next session exists: rejected, never filled.
        expect(result.decisions[3]?.orders).toHaveLength(1);
        expect(result.decisions[3]?.orders[0]).toMatchObject({
            side: 'buy',
            requestedQuantity: 10,
            filledQuantity: 0,
            status: 'rejected',
            executionAt: null,
        });
        // Cash: 10,000 - 10x110 + 10x90 = 9,800 (INR 9,800.00); total return -2%.
        expect(result.metrics.finalCashMinorUnits).toBe(980_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
        expect(result.metrics.totalReturn).toBeCloseTo(-0.02, 10);
    });
});
