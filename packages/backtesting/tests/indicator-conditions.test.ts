import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
} from '../src/contracts.js';
import type { DecisionTimeView } from '../src/decision-time-projection.js';
import type { IndicatorBar } from '../src/indicators.js';
import type { IndicatorCondition } from '../src/indicator-conditions.js';
import {
    describeIndicatorCondition,
    evaluateIndicatorCondition,
    indicatorConditionWarmUpBars,
    validateIndicatorCondition,
} from '../src/indicator-conditions.js';
import type { SimulationPortfolioSnapshot } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    compileStrategyDefinition,
    describeStrategyDefinition,
    strategyDescriptorForDefinition,
    validateStrategyDefinition,
} from '../src/strategy-definition.js';
import {
    deserializeStrategyRegistry,
    serializeStrategyRegistry,
    StrategyRegistry,
} from '../src/strategy-registry.js';

// Synthetic hand examples only; no live or fabricated market data.
// Closes reuse the indicators.test.ts series so expected values are
// already worked by hand there: EMA(3) ends at 14, EMA(2) at ~14.385,
// RSI(3) at ~79.89, MACD(2,3,2) at ~0.385 vs signal ~0.339.
const closes = [10, 11, 12, 11, 13, 14, 13, 15];

function barsFromCloses(
    values: readonly number[],
    volume: number | null = 100,
): IndicatorBar[] {
    return values.map((close) => ({
        open: close,
        high: close + 1,
        low: close - 1,
        close,
        ...(volume !== null ? { volume } : {}),
    }));
}

const bars = barsFromCloses(closes);

describe('indicator conditions: evaluation at the last bar', () => {
    it('evaluates every condition kind against hand-worked values', () => {
        expect(evaluateIndicatorCondition({ kind: 'close-above-ema', period: 3 }, bars)).toBe(true);
        expect(evaluateIndicatorCondition({ kind: 'close-below-ema', period: 3 }, bars)).toBe(
            false,
        );
        expect(
            evaluateIndicatorCondition(
                { kind: 'ema-above-ema', fastPeriod: 2, slowPeriod: 3 },
                bars,
            ),
        ).toBe(true);
        expect(
            evaluateIndicatorCondition(
                { kind: 'ema-below-ema', fastPeriod: 2, slowPeriod: 3 },
                bars,
            ),
        ).toBe(false);
        expect(
            evaluateIndicatorCondition(
                { kind: 'rsi-above-threshold', period: 3, threshold: 70 },
                bars,
            ),
        ).toBe(true);
        expect(
            evaluateIndicatorCondition(
                { kind: 'rsi-below-threshold', period: 3, threshold: 30 },
                bars,
            ),
        ).toBe(false);
        expect(
            evaluateIndicatorCondition(
                { kind: 'macd-above-signal', fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 },
                bars,
            ),
        ).toBe(true);
        expect(
            evaluateIndicatorCondition(
                { kind: 'macd-below-signal', fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 },
                bars,
            ),
        ).toBe(false);
        // Last Bollinger(3, 2) window 14,13,15: mean 14, upper ~15.63, lower ~12.37.
        expect(
            evaluateIndicatorCondition(
                { kind: 'close-above-bollinger-upper', period: 3, standardDeviations: 2 },
                bars,
            ),
        ).toBe(false);
        expect(
            evaluateIndicatorCondition(
                { kind: 'close-below-bollinger-lower', period: 3, standardDeviations: 2 },
                bars,
            ),
        ).toBe(false);
        // Window 10,10,20: mean 13.33, population sd ~4.71, upper(1 sd) ~18.05 < 20.
        expect(
            evaluateIndicatorCondition(
                { kind: 'close-above-bollinger-upper', period: 3, standardDeviations: 1 },
                barsFromCloses([10, 10, 10, 20]),
            ),
        ).toBe(true);
        // ROC(3) = 15/13 - 1 = ~15.38 percent.
        expect(
            evaluateIndicatorCondition(
                { kind: 'roc-above-threshold', period: 3, threshold: 10 },
                bars,
            ),
        ).toBe(true);
        expect(
            evaluateIndicatorCondition(
                { kind: 'roc-below-threshold', period: 3, threshold: 0 },
                bars,
            ),
        ).toBe(false);
        // A perfectly steady uptrend has ADX(3) = 100; a flat series has ADX 0.
        const uptrend: IndicatorBar[] = Array.from({ length: 12 }, (_, index) => ({
            open: 10 + index,
            high: 11 + index,
            low: 9 + index,
            close: 10.5 + index,
            volume: 100,
        }));
        expect(
            evaluateIndicatorCondition(
                { kind: 'adx-above-threshold', period: 3, threshold: 25 },
                uptrend,
            ),
        ).toBe(true);
        const flat = barsFromCloses(Array.from({ length: 12 }, () => 10));
        expect(
            evaluateIndicatorCondition(
                { kind: 'adx-below-threshold', period: 3, threshold: 25 },
                flat,
            ),
        ).toBe(true);
        // Relative volume: 300 against a 100 baseline (excluding current bar) = 3x.
        const volumeBars = [100, 100, 100, 300].map((volume, index) => ({
            open: 10,
            high: 11,
            low: 9,
            close: 10 + index,
            volume,
        }));
        expect(
            evaluateIndicatorCondition(
                { kind: 'relative-volume-above-threshold', period: 3, threshold: 2 },
                volumeBars,
            ),
        ).toBe(true);
        expect(
            evaluateIndicatorCondition(
                { kind: 'relative-volume-above-threshold', period: 3, threshold: 3 },
                volumeBars,
            ),
        ).toBe(false); // strict: equality is not above
    });

    it('returns null during warm-up and for an empty series, never a guessed boolean', () => {
        const conditions: IndicatorCondition[] = [
            { kind: 'close-above-ema', period: 3 },
            { kind: 'ema-above-ema', fastPeriod: 2, slowPeriod: 3 },
            { kind: 'rsi-below-threshold', period: 3, threshold: 30 },
            { kind: 'macd-above-signal', fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 },
            { kind: 'close-below-bollinger-lower', period: 3, standardDeviations: 2 },
            { kind: 'roc-above-threshold', period: 3, threshold: 0 },
            { kind: 'adx-above-threshold', period: 3, threshold: 25 },
            { kind: 'relative-volume-above-threshold', period: 3, threshold: 2 },
        ];
        for (const condition of conditions) {
            const warmUp = indicatorConditionWarmUpBars(condition);
            expect(evaluateIndicatorCondition(condition, bars.slice(0, warmUp - 1))).toBeNull();
            expect(evaluateIndicatorCondition(condition, [])).toBeNull();
            // At exactly the warm-up length the condition is established
            // (the synthetic series has volume and a non-zero baseline).
            expect(evaluateIndicatorCondition(condition, bars.slice(0, warmUp))).not.toBeNull();
        }
    });

    it('absent volume makes a volume condition unavailable; other conditions still evaluate', () => {
        const noVolume = barsFromCloses(closes, null);
        expect(
            evaluateIndicatorCondition(
                { kind: 'relative-volume-above-threshold', period: 3, threshold: 1 },
                noVolume,
            ),
        ).toBeNull();
        // One absent-volume bar anywhere in the supplied series is enough:
        // absent volume is never treated as zero.
        const oneMissing = bars.map((bar, index) =>
            index === 0 ? { open: bar.open, high: bar.high, low: bar.low, close: bar.close } : bar,
        );
        expect(
            evaluateIndicatorCondition(
                { kind: 'relative-volume-above-threshold', period: 3, threshold: 1 },
                oneMissing,
            ),
        ).toBeNull();
        expect(evaluateIndicatorCondition({ kind: 'close-above-ema', period: 3 }, noVolume)).toBe(
            true,
        );
        // A zero baseline mean is unavailable, not infinite.
        const zeroBaseline = [0, 0, 0, 300].map((volume, index) => ({
            open: 10,
            high: 11,
            low: 9,
            close: 10 + index,
            volume,
        }));
        expect(
            evaluateIndicatorCondition(
                { kind: 'relative-volume-above-threshold', period: 3, threshold: 1 },
                zeroBaseline,
            ),
        ).toBeNull();
    });

    it('no look-ahead: a signal at bar t depends only on bars up to t', () => {
        const condition: IndicatorCondition = {
            kind: 'rsi-above-threshold',
            period: 3,
            threshold: 70,
        };
        const prefixResults = closes.map((_, index) =>
            evaluateIndicatorCondition(condition, bars.slice(0, index + 1)),
        );
        // Appending an extreme future bar cannot change any earlier signal:
        // each prefix evaluation is reproduced exactly from the longer series.
        const extended = [...bars, { open: 1000, high: 1001, low: 999, close: 1000, volume: 1 }];
        closes.forEach((_, index) => {
            expect(evaluateIndicatorCondition(condition, extended.slice(0, index + 1))).toBe(
                prefixResults[index],
            );
        });
        // RSI(3) first establishes at index 3 (~66.7, not above 70), then ~83.3.
        expect(prefixResults.slice(0, 3)).toEqual([null, null, null]);
        expect(prefixResults[3]).toBe(false);
        expect(prefixResults[4]).toBe(true);
    });

    it('malformed bars propagate as a data defect, not a signal', () => {
        const malformed = [
            ...bars.slice(0, 3),
            { open: 10, high: 9, low: 11, close: 10, volume: 1 },
        ];
        expect(() =>
            evaluateIndicatorCondition(
                { kind: 'adx-above-threshold', period: 2, threshold: 1 },
                malformed,
            ),
        ).toThrow(RangeError);
    });
});

describe('indicator conditions: fail-closed validation', () => {
    it('rejects unknown fields, missing/out-of-bound parameters and bad thresholds', () => {
        expect(() =>
            validateIndicatorCondition({ kind: 'close-above-ema', period: 3, windowBars: 3 }),
        ).toThrow(/unknown field 'windowBars'/);
        expect(() => validateIndicatorCondition({ kind: 'close-above-ema' })).toThrow(
            /must be an integer/,
        );
        expect(() => validateIndicatorCondition({ kind: 'close-above-ema', period: 1 })).toThrow(
            /from 2 to 252/,
        );
        expect(() => validateIndicatorCondition({ kind: 'close-above-ema', period: 253 })).toThrow(
            /from 2 to 252/,
        );
        expect(() =>
            validateIndicatorCondition({ kind: 'ema-above-ema', fastPeriod: 26, slowPeriod: 12 }),
        ).toThrow(/fastPeriod must be smaller/);
        expect(() =>
            validateIndicatorCondition({ kind: 'rsi-below-threshold', period: 14, threshold: 101 }),
        ).toThrow(/threshold/);
        expect(() =>
            validateIndicatorCondition({
                kind: 'relative-volume-above-threshold',
                period: 20,
                threshold: 0,
            }),
        ).toThrow(/greater than 0/);
        expect(() =>
            validateIndicatorCondition({
                kind: 'close-above-bollinger-upper',
                period: 20,
                standardDeviations: 0,
            }),
        ).toThrow(/standardDeviations/);
        expect(() => validateIndicatorCondition({ kind: 'close-above-vwap' })).toThrow(
            /kind is unsupported/,
        );
        expect(() => validateIndicatorCondition(null)).toThrow(/must be an object/);
    });

    it('normalises field order and describes conditions in words', () => {
        expect(
            validateIndicatorCondition({ threshold: 30, period: 14, kind: 'rsi-below-threshold' }),
        ).toEqual({
            kind: 'rsi-below-threshold',
            period: 14,
            threshold: 30,
        });
        expect(
            describeIndicatorCondition({ kind: 'rsi-below-threshold', period: 14, threshold: 30 }),
        ).toBe('RSI(14) below 30');
    });
});

// --- Compiled into the existing strategy-definition contract ---

const DAY = (day: number): string => `2026-01-0${String(day)}T10:00:00.000Z`;
const START = (day: number): string => `2026-01-0${String(day)}T00:00:00.000Z`;

function observation(
    close: number,
    day: number,
    overrides: Partial<BacktestBarObservation> = {},
): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        startAt: START(day),
        endAt: DAY(day),
        open: close,
        high: close + 10,
        low: Math.max(close - 5, 1),
        close,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: DAY(day),
        recordedAt: `2026-01-0${String(day)}T11:00:00.000Z`,
        ...overrides,
    };
}

function view(
    viewBars: readonly BacktestBarObservation[],
    memberInstrumentIds: readonly string[] = ['instrument-1'],
): DecisionTimeView {
    return {
        decisionAt: '2026-01-04T10:05:00.000Z',
        recordedAtCutoff: '2026-01-10T00:00:00.000Z',
        bars: viewBars,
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

function portfolio(quantity: number): SimulationPortfolioSnapshot {
    return {
        decisionAt: '2026-01-04T10:05:00.000Z',
        cashMinorUnits: 1_000_000,
        holdings: quantity > 0 ? [{ instrumentId: 'instrument-1', quantity }] : [],
    };
}

function indicatorDefinition(
    rules: StrategyDefinition['rules'],
    overrides: Partial<StrategyDefinition> = {},
): StrategyDefinition {
    return {
        id: 'strategy-indicator',
        version: '1.0.0',
        interval: '1d',
        rules,
        sizing: { mode: 'fixed-quantity', quantity: 10 },
        exitOnRuleFalse: 'sell-all',
        ...overrides,
    };
}

const emaRule = { instrumentId: 'instrument-1', kind: 'close-above-ema', period: 2 } as const;

describe('indicator rules in strategy definitions', () => {
    it('validates, describes and digests indicator definitions; legacy digests are unchanged', () => {
        const definition = indicatorDefinition([emaRule]);
        expect(validateStrategyDefinition(definition)).toEqual(definition);
        expect(describeStrategyDefinition(definition)).toContain('2-bar EMA');
        // Legacy-only definitions keep the exact pre-Day-3 implementation digest.
        const legacy = indicatorDefinition([
            { instrumentId: 'instrument-1', kind: 'close-above-moving-average', windowBars: 2 },
        ]);
        const legacyDigest = createHash('sha256')
            .update('strategy-definition-compiler-v1:strategy-definition-v1', 'utf8')
            .digest('hex');
        expect(strategyDescriptorForDefinition(legacy).implementationDigest).toBe(legacyDigest);
        expect(strategyDescriptorForDefinition(definition).implementationDigest).not.toBe(
            legacyDigest,
        );
        const changedThreshold = indicatorDefinition([
            { instrumentId: 'instrument-1', kind: 'rsi-below-threshold', period: 3, threshold: 25 },
        ]);
        const otherThreshold = indicatorDefinition([
            { instrumentId: 'instrument-1', kind: 'rsi-below-threshold', period: 3, threshold: 30 },
        ]);
        expect(strategyDescriptorForDefinition(changedThreshold).parametersDigest).not.toBe(
            strategyDescriptorForDefinition(otherThreshold).parametersDigest,
        );
        expect(() =>
            validateStrategyDefinition(
                indicatorDefinition([{ ...emaRule, windowBars: 2 } as never]),
            ),
        ).toThrow(/unknown field 'windowBars'/);
        expect(() => validateStrategyDefinition(indicatorDefinition([emaRule, emaRule]))).toThrow(
            /duplicate rule/,
        );
    });

    it('warm-up produces no order either way; established signal buys, false exits', () => {
        const strategy = compileStrategyDefinition(indicatorDefinition([emaRule]));
        const oneBar = view([observation(100, 1)]);
        expect(strategy.evaluate(oneBar, portfolio(0))).toEqual([]);
        // Holding during warm-up: no sell-all on an unestablished rule.
        expect(strategy.evaluate(oneBar, portfolio(10))).toEqual([]);
        // EMA(2) seed = 105, close 110 above: buy.
        const rising = view([observation(100, 1), observation(110, 2)]);
        expect(strategy.evaluate(rising, portfolio(0))).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
        ]);
        // EMA(2) after 90: 90*2/3 + 105/3 = 95, close 90 below: sell-all.
        const falling = view([observation(100, 1), observation(110, 2), observation(90, 3)]);
        expect(strategy.evaluate(falling, portfolio(10))).toEqual([
            { instrumentId: 'instrument-1', side: 'sell', quantity: 10 },
        ]);
        // Non-member instruments get no order even when the rule holds.
        expect(strategy.evaluate(view(rising.bars, []), portfolio(0))).toEqual([]);
    });

    it('absent volume blocks a volume rule either way; AND combines legacy and indicator rules', () => {
        const volumeStrategy = compileStrategyDefinition(
            indicatorDefinition([
                {
                    instrumentId: 'instrument-1',
                    kind: 'relative-volume-above-threshold',
                    period: 2,
                    threshold: 1,
                },
            ]),
        );
        const noVolume = view([
            observation(100, 1, { volume: undefined }),
            observation(110, 2, { volume: undefined }),
            observation(120, 3, { volume: undefined }),
        ]);
        expect(volumeStrategy.evaluate(noVolume, portfolio(0))).toEqual([]);
        expect(volumeStrategy.evaluate(noVolume, portfolio(10))).toEqual([]);

        const combined = compileStrategyDefinition(
            indicatorDefinition([
                { instrumentId: 'instrument-1', kind: 'close-above-previous-close' },
                {
                    instrumentId: 'instrument-1',
                    kind: 'rsi-below-threshold',
                    period: 3,
                    threshold: 90,
                },
            ]),
        );
        // RSI(3) needs 4 bars: with 2 rising bars the AND is unestablished.
        const twoBars = view([observation(100, 1), observation(110, 2)]);
        expect(combined.evaluate(twoBars, portfolio(0))).toEqual([]);
        expect(combined.evaluate(twoBars, portfolio(10))).toEqual([]);
        // One definitively false rule establishes the exit even while
        // another rule is still warming up.
        const fallingTwo = view([observation(110, 1), observation(100, 2)]);
        expect(combined.evaluate(fallingTwo, portfolio(10))).toEqual([
            { instrumentId: 'instrument-1', side: 'sell', quantity: 10 },
        ]);
    });

    it('registers and round-trips through the append-only strategy registry', () => {
        const registry = new StrategyRegistry();
        const entry = registry.register(indicatorDefinition([emaRule]), {
            registeredAt: '2026-12-28T10:00:00.000Z',
        });
        const restored = deserializeStrategyRegistry(serializeStrategyRegistry(registry));
        expect(restored.entries()[0]?.digest).toBe(entry.digest);
        expect(restored.entries()[0]?.definition.rules).toEqual([emaRule]);
    });
});

describe('indicator strategy through runSimulation (next-bar-open fills)', () => {
    const digest = 'a'.repeat(64);
    const definition = indicatorDefinition([emaRule]);

    it('signal at bar t fills at bar t+1 open, never at the signal bar', () => {
        const dataset: BacktestDataset = {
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
                expectedBarEndAt: [DAY(1), DAY(2), DAY(3), DAY(4)],
            },
            bars: [
                observation(100, 1),
                observation(110, 2, { open: 100, high: 115, low: 95 }),
                observation(90, 3, { open: 110, high: 115, low: 85 }),
                observation(120, 4, { open: 90, high: 125, low: 85 }),
            ],
        };
        const universe: BacktestUniverse = {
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
        const calendar: BacktestTradingCalendar = {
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
                expectedBarEndAt: [DAY(1), DAY(2), DAY(3), DAY(4)],
            },
        };
        const configuration: BacktestRunConfiguration = {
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
            strategy: strategyDescriptorForDefinition(definition),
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
        const result = runSimulation({
            configuration,
            context: { datasets: [dataset], universe, calendar },
            decisionTimes: [1, 2, 3, 4].map((day) => `2026-01-0${String(day)}T10:05:00.000Z`),
            strategy: compileStrategyDefinition(definition),
            executionAssumptions: {
                fixedFeeMinorUnits: 0,
                proportionalCommissionBasisPoints: 0,
                slippageBasisPoints: 0,
                partialFillPolicy: 'partial-fill',
            },
        });
        // Day 1: EMA(2) warming up, no order. Day 2: close 110 > EMA 105,
        // buy signal fills at day-3 open 110 (not day-2 close/open).
        expect(result.decisions[0]?.orders).toEqual([]);
        expect(result.decisions[1]?.orders[0]).toMatchObject({
            side: 'buy',
            filledQuantity: 10,
            status: 'filled',
            executionAt: START(3),
            executedPriceMinorUnits: 11000,
        });
        // Day 3: close 90 < EMA 95, sell-all fills at day-4 open 90.
        expect(result.decisions[2]?.orders[0]).toMatchObject({
            side: 'sell',
            filledQuantity: 10,
            status: 'filled',
            executionAt: START(4),
            executedPriceMinorUnits: 9000,
        });
        // Day 4: buy signal with no next session is rejected, never filled.
        expect(result.decisions[3]?.orders[0]).toMatchObject({
            side: 'buy',
            filledQuantity: 0,
            status: 'rejected',
            executionAt: null,
        });
        expect(result.metrics.finalCashMinorUnits).toBe(980_000);
    });
});
