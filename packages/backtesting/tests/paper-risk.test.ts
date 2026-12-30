import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
} from '../src/contracts.js';
import type { PaperPortfolioConfiguration } from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import type { PaperRiskAccountState, PaperRiskLimits } from '../src/paper-risk.js';
import {
    assessPaperRisk,
    evaluatePaperPreTradeRisk,
    validatePaperRiskLimits,
} from '../src/paper-risk.js';
import { validatePaperPortfolioReport } from '../src/paper-reporting.js';

// Synthetic fixtures only; no live market data. Prices (INR): day 1
// close 100, day 2 open 100 close 110, day 3 open 110 close 90,
// day 4 open 90 close 120. Capital 1,000,000 paise. A buy of 10 at
// the day-1 decision has reference value 10 x 10,000 = 100,000 paise
// and fills at the day-2 open (100).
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
    overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string },
): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 130,
        low: 80,
        close: 100,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: DEC1,
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides,
    };
}

function dataset(): BacktestDataset {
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
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100 }),
            bar({
                startAt: '2026-01-02T00:00:00.000Z',
                endAt: DAY2,
                open: 100,
                close: 110,
                availableAt: DEC2,
                recordedAt: '2026-01-02T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-03T00:00:00.000Z',
                endAt: DAY3,
                open: 110,
                close: 90,
                availableAt: DEC3,
                recordedAt: '2026-01-03T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-04T00:00:00.000Z',
                endAt: DAY4,
                open: 90,
                close: 120,
                availableAt: DEC4,
                recordedAt: '2026-01-04T11:00:00.000Z',
            }),
        ],
    };
}

function paperConfig(riskLimits?: PaperRiskLimits): PaperPortfolioConfiguration {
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
    };
    const runConfiguration: BacktestRunConfiguration = {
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
    return {
        paperAccountId: 'paper-risk-1',
        initialCapitalMinorUnits: 1_000_000,
        runConfiguration,
        context: { datasets: [dataset()], universe, calendar },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: {
            fixedFeeMinorUnits: 0,
            proportionalCommissionBasisPoints: 0,
            slippageBasisPoints: 0,
            partialFillPolicy: 'partial-fill',
        },
        taxConfiguration: {
            buyBasisPoints: 0,
            sellBasisPoints: 0,
            description: 'Synthetic explicit-zero tax; no rate assumed.',
        },
        ...(riskLimits !== undefined ? { riskLimits } : {}),
    };
}

function state(overrides: Partial<PaperRiskAccountState> = {}): PaperRiskAccountState {
    return {
        tradingState: 'active',
        cashMinorUnits: 1_000_000,
        portfolioValueMinorUnits: 1_000_000,
        positions: [],
        openOrders: [],
        dayStartValueMinorUnits: 1_000_000,
        peakValueMinorUnits: 1_000_000,
        ...overrides,
    };
}

describe('paper risk limits validation (Mission R Day 4)', () => {
    it('rejects unknown, non-integer, non-positive and out-of-range caps fail-closed', () => {
        expect(() => validatePaperRiskLimits({ maxLeverage: 2 })).toThrow(/unknown field/i);
        expect(() => validatePaperRiskLimits({ maxOrderValueMinorUnits: 0 })).toThrow(
            /positive safe integer/i,
        );
        expect(() => validatePaperRiskLimits({ maxOrderValueMinorUnits: 100.5 })).toThrow(
            /positive safe integer/i,
        );
        expect(() => validatePaperRiskLimits({ maxDrawdownBps: 10_001 })).toThrow(/basis points/i);
        expect(() => validatePaperRiskLimits({ maxOpenPositions: -1 })).toThrow(
            /positive safe integer/i,
        );
        expect(() => validatePaperRiskLimits({ autoPauseOnBreach: 'yes' })).toThrow(/boolean/i);
        expect(validatePaperRiskLimits({ maxOpenPositions: 3 })).toEqual({ maxOpenPositions: 3 });
        expect(() => createPaperPortfolio(paperConfig({ maxDrawdownBps: 0 }))).toThrow(
            /basis points/i,
        );
    });
});

describe('pre-trade risk evaluation (pure)', () => {
    it('allows a buy exactly at a fraction cap and refuses one paisa over', () => {
        const limits = { maxPerSymbolFractionBps: 1000 };
        const atCap = evaluatePaperPreTradeRisk(limits, state(), {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            referencePriceMinorUnits: 10_000,
        });
        expect(atCap.allowed).toBe(true);
        expect(atCap.projectedPerSymbolValueMinorUnits).toBe(100_000);
        const overCap = evaluatePaperPreTradeRisk(limits, state(), {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            referencePriceMinorUnits: 100_001,
        });
        expect(overCap.allowed).toBe(false);
        expect(overCap.breaches.map((breach) => breach.code)).toContain(
            'per-symbol-fraction-limit',
        );
    });

    it('projects open orders into per-symbol, total, position-count and order-count caps', () => {
        const withOpen = state({
            openOrders: [
                {
                    instrumentId: 'instrument-1',
                    side: 'buy',
                    quantity: 10,
                    referencePriceMinorUnits: 10_000,
                },
            ],
        });
        const decision = evaluatePaperPreTradeRisk(
            {
                maxPerSymbolValueMinorUnits: 150_000,
                maxTotalExposureMinorUnits: 150_000,
                maxOpenPositions: 1,
                maxOpenOrders: 1,
            },
            withOpen,
            {
                instrumentId: 'instrument-2',
                side: 'buy',
                quantity: 10,
                referencePriceMinorUnits: 10_000,
            },
        );
        expect(decision.allowed).toBe(false);
        const codes = decision.breaches.map((breach) => breach.code);
        expect(codes).toContain('total-exposure-limit');
        expect(codes).toContain('max-open-positions');
        expect(codes).toContain('max-open-orders');
        expect(decision.projectedTotalExposureMinorUnits).toBe(200_000);
        expect(decision.projectedOpenPositions).toBe(2);
    });

    it('keeps exposure and position capacity reserved until a pending sale executes', () => {
        const sell = { instrumentId: 'a', side: 'sell' as const, quantity: 10, referencePriceMinorUnits: 12_000 };
        const held = state({
            cashMinorUnits: 900_000,
            positions: [{ instrumentId: 'a', quantity: 10, valueMinorUnits: 100_000 }],
            openOrders: [sell],
        });
        const limits = {
            maxTotalExposureMinorUnits: 100_000, maxTotalExposureFractionBps: 1_000,
            maxPerSymbolValueMinorUnits: 100_000, maxPerSymbolFractionBps: 1_000,
            maxOpenPositions: 1,
        };
        const buy = { instrumentId: 'b', side: 'buy' as const, quantity: 1, referencePriceMinorUnits: 1 };
        const other = evaluatePaperPreTradeRisk(limits, held, buy);
        expect(other.projectedOpenPositions).toBe(2);
        expect(other.projectedTotalExposureMinorUnits).toBe(100_001);
        expect(other.allowed).toBe(false);
        expect(other.breaches.map((item) => item.code)).toEqual(expect.arrayContaining([
            'total-exposure-limit', 'total-exposure-fraction-limit', 'max-open-positions',
        ]));
        const same = evaluatePaperPreTradeRisk(limits, held, { ...buy, instrumentId: 'a' });
        expect(same.projectedPerSymbolValueMinorUnits).toBe(100_001);
        expect(same.breaches.map((item) => item.code)).toEqual(expect.arrayContaining([
            'per-symbol-value-limit', 'per-symbol-fraction-limit',
        ]));
        const duplicate = evaluatePaperPreTradeRisk(limits, held, { ...sell, quantity: 1 });
        expect(duplicate.breaches.map((item) => item.code)).toContain('sell-exceeds-holdings');
        expect(assessPaperRisk(limits, held)).toMatchObject({
            projectedExposureMinorUnits: 100_000, pendingSellValueMinorUnits: 120_000,
        });
        expect(evaluatePaperPreTradeRisk(limits, { ...held, openOrders: [] }, buy).allowed).toBe(false);
        expect(evaluatePaperPreTradeRisk(limits, state(), buy).allowed).toBe(true);
    });

    it('reserves pending buys under either order sequence despite an offsetting sell', () => {
        const buy = { instrumentId: 'a', side: 'buy' as const, quantity: 10, referencePriceMinorUnits: 10_000 };
        const sell = { ...buy, side: 'sell' as const };
        for (const openOrders of [[buy, sell], [sell, buy]]) {
            const assessment = assessPaperRisk({ maxTotalExposureMinorUnits: 99_999 }, state({ openOrders }));
            expect(assessment.projectedExposureMinorUnits).toBe(100_000);
            expect(assessment.breaches.map((breach) => breach.code)).toContain('total-exposure-limit');
        }
    });

    it('fails closed for an unpriced buy under a value cap, but still allows a risk-reducing sell', () => {
        const held = state({
            cashMinorUnits: 900_000,
            positions: [{ instrumentId: 'instrument-1', quantity: 10, valueMinorUnits: 100_000 }],
        });
        const buy = evaluatePaperPreTradeRisk({ maxTotalExposureMinorUnits: 500_000 }, held, {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            referencePriceMinorUnits: null,
        });
        expect(buy.allowed).toBe(false);
        expect(buy.breaches.map((breach) => breach.code)).toContain('risk-state-unavailable');
        const sell = evaluatePaperPreTradeRisk({ maxTotalExposureMinorUnits: 500_000 }, held, {
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            referencePriceMinorUnits: null,
        });
        expect(sell.allowed).toBe(true);
    });

    it('an unpriced open order keeps projected value unmeasurable, never zero-filled', () => {
        const decision = evaluatePaperPreTradeRisk(
            { maxPerSymbolValueMinorUnits: 500_000 },
            state({
                openOrders: [
                    {
                        instrumentId: 'instrument-1',
                        side: 'buy',
                        quantity: 10,
                        referencePriceMinorUnits: null,
                    },
                ],
            }),
            {
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                referencePriceMinorUnits: 10_000,
            },
        );
        expect(decision.allowed).toBe(false);
        expect(decision.projectedPerSymbolValueMinorUnits).toBeNull();
        expect(decision.breaches.map((breach) => breach.code)).toContain('risk-state-unavailable');
    });

    it('a breached daily-loss or drawdown limit, and a missing baseline, refuse buys but not sells', () => {
        const losing = state({
            cashMinorUnits: 900_000,
            portfolioValueMinorUnits: 900_000,
            dayStartValueMinorUnits: 1_000_000,
            peakValueMinorUnits: 1_200_000,
        });
        const limits = { maxDailyLossMinorUnits: 50_000, maxDrawdownBps: 1000 };
        const buy = evaluatePaperPreTradeRisk(limits, losing, {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            referencePriceMinorUnits: 10_000,
        });
        expect(buy.allowed).toBe(false);
        expect(buy.breaches.map((breach) => breach.code)).toEqual(
            expect.arrayContaining(['daily-loss-limit', 'drawdown-limit']),
        );
        const sell = evaluatePaperPreTradeRisk(
            limits,
            state({
                cashMinorUnits: 800_000,
                portfolioValueMinorUnits: 900_000,
                positions: [
                    { instrumentId: 'instrument-1', quantity: 10, valueMinorUnits: 100_000 },
                ],
                dayStartValueMinorUnits: 1_000_000,
                peakValueMinorUnits: 1_200_000,
            }),
            {
                instrumentId: 'instrument-1',
                side: 'sell',
                quantity: 10,
                referencePriceMinorUnits: 10_000,
            },
        );
        expect(sell.allowed).toBe(true);
        const noBaseline = evaluatePaperPreTradeRisk(
            { maxDailyLossMinorUnits: 50_000 },
            state({ dayStartValueMinorUnits: null }),
            {
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                referencePriceMinorUnits: 10_000,
            },
        );
        expect(noBaseline.allowed).toBe(false);
        expect(noBaseline.breaches[0]?.code).toBe('risk-state-unavailable');
    });

    it('paused refuses buys only, kill switch refuses everything, no limits preserves prior behaviour', () => {
        const intent = {
            instrumentId: 'instrument-1',
            side: 'buy' as const,
            quantity: 1000,
            referencePriceMinorUnits: 10_000,
        };
        // No limits: an unaffordable buy is still booked and the
        // simulator partial-fill rules decide, exactly as before.
        expect(evaluatePaperPreTradeRisk(undefined, state(), intent).allowed).toBe(true);
        const pausedBuy = evaluatePaperPreTradeRisk(
            undefined,
            state({ tradingState: 'paused' }),
            intent,
        );
        expect(pausedBuy.breaches.map((breach) => breach.code)).toEqual(['trading-paused']);
        const killedSell = evaluatePaperPreTradeRisk(
            undefined,
            state({ tradingState: 'kill-switch' }),
            { ...intent, side: 'sell' },
        );
        expect(killedSell.breaches.map((breach) => breach.code)).toEqual(['kill-switch-active']);
    });

    it('assessment reports exposure, concentration, pending value, daily P&L, drawdown and breaches', () => {
        const assessment = assessPaperRisk(
            { maxTotalExposureFractionBps: 2000, maxDailyLossFractionBps: 500 },
            state({
                cashMinorUnits: 700_000,
                portfolioValueMinorUnits: 950_000,
                positions: [
                    { instrumentId: 'instrument-1', quantity: 10, valueMinorUnits: 150_000 },
                    { instrumentId: 'instrument-2', quantity: 5, valueMinorUnits: 100_000 },
                ],
                openOrders: [
                    {
                        instrumentId: 'instrument-1',
                        side: 'buy',
                        quantity: 2,
                        referencePriceMinorUnits: 10_000,
                    },
                    {
                        instrumentId: 'instrument-2',
                        side: 'sell',
                        quantity: 1,
                        referencePriceMinorUnits: null,
                    },
                ],
                dayStartValueMinorUnits: 1_000_000,
                peakValueMinorUnits: 1_100_000,
            }),
        );
        expect(assessment.holdingsValueMinorUnits).toBe(250_000);
        expect(assessment.exposureFractionBps).toBe(2631);
        expect(assessment.largestPositionInstrumentId).toBe('instrument-1');
        expect(assessment.pendingBuyValueMinorUnits).toBe(20_000);
        expect(assessment.pendingSellValueMinorUnits).toBeNull();
        expect(assessment.projectedExposureMinorUnits).toBeNull();
        expect(assessment.dailyPnlMinorUnits).toBe(-50_000);
        expect(assessment.drawdownMinorUnits).toBe(150_000);
        expect(assessment.drawdownBps).toBe(1363);
        // Daily loss is exactly 500 bps of day-start: at the cap, not over it.
        expect(assessment.breaches.map((breach) => breach.code)).not.toContain('daily-loss-limit');
        // Projected exposure is unmeasurable (unpriced open sell) under a configured cap.
        expect(assessment.breaches.map((breach) => breach.code)).toContain(
            'risk-state-unavailable',
        );
    });

    it('rejects a non-reconciling or duplicated account state rather than repairing it', () => {
        expect(() =>
            assessPaperRisk(
                undefined,
                state({
                    positions: [{ instrumentId: 'instrument-1', quantity: 1, valueMinorUnits: 1 }],
                }),
            ),
        ).toThrow(/does not reconcile/i);
        expect(() =>
            assessPaperRisk(
                undefined,
                state({
                    cashMinorUnits: 800_000,
                    positions: [
                        { instrumentId: 'instrument-1', quantity: 1, valueMinorUnits: 100_000 },
                        { instrumentId: 'instrument-1', quantity: 1, valueMinorUnits: 100_000 },
                    ],
                }),
            ),
        ).toThrow(/duplicate positions/i);
    });
});

describe('paper portfolio risk integration', () => {
    it('refuses an over-cap order without booking it, and audit-events the refusal', () => {
        const portfolio = createPaperPortfolio(paperConfig({ maxOrderValueMinorUnits: 150_000 }));
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 20,
                placedAt: DEC1,
            }),
        ).toThrow(/order-value-limit/);
        expect(portfolio.getOrders()).toEqual([]);
        const refusal = portfolio.getEvents().find((event) => event.kind === 'order-risk-rejected');
        expect(refusal?.instrumentId).toBe('instrument-1');
        expect(refusal?.orderId).toBeNull();
        const order = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        expect(order.referencePriceMinorUnits).toBe(10_000);
        expect(order.clientOrderId).toBeNull();
    });

    it('releases per-symbol capacity only after the sale fills on advance', () => {
        const portfolio = createPaperPortfolio(paperConfig({ maxPerSymbolValueMinorUnits: 110_000 }));
        const buy = { instrumentId: 'instrument-1', side: 'buy' as const, quantity: 10 };
        portfolio.placeOrder({ ...buy, placedAt: DEC1 });
        portfolio.advanceTo(DEC2);
        const sale = portfolio.placeOrder({ ...buy, side: 'sell', placedAt: DEC2 });
        expect(sale.status).toBe('open');
        expect(portfolio.getRiskAssessment().projectedExposureMinorUnits).toBe(110_000);
        expect(() => portfolio.placeOrder({ ...buy, placedAt: DEC2 })).toThrow(/per-symbol-value-limit/);
        portfolio.advanceTo(DEC3);
        expect(portfolio.getOrder(sale.id).status).toBe('filled');
        expect(portfolio.getRiskAssessment().projectedExposureMinorUnits).toBe(0);
        expect(portfolio.placeOrder({ ...buy, placedAt: DEC3 }).status).toBe('open');
    });

    it('projects already-open orders into the per-symbol cap at placement', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({ maxPerSymbolValueMinorUnits: 150_000 }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        // Second buy at the day-2 decision: reference close 110, so
        // projected 100,000 + 110,000 = 210,000 > 150,000 cap.
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: DEC2,
            }),
        ).toThrow(/per-symbol-value-limit/);
        expect(portfolio.getOrders()).toHaveLength(1);
    });

    it('clientOrderId placement is idempotent and reuse for a different order is refused', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const first = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
            clientOrderId: 'client-1',
        });
        const again = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
            clientOrderId: 'client-1',
        });
        expect(again.id).toBe(first.id);
        expect(portfolio.getOrders()).toHaveLength(1);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 11,
                placedAt: DEC1,
                clientOrderId: 'client-1',
            }),
        ).toThrow(/already used/i);
        portfolio.advanceTo(DEC2);
        // Even after the fill session opened, an idempotent replay
        // returns the booked order instead of a backdated refusal.
        const afterFill = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
            clientOrderId: 'client-1',
        });
        expect(afterFill.id).toBe(first.id);
        expect(afterFill.status).toBe('filled');
        expect(portfolio.getOrders()).toHaveLength(1);
    });

    it('pause refuses buys, allows sells, and requires an explicit resume with a reason', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        expect(() => portfolio.pauseTrading(DEC1, '  ')).toThrow(/non-empty reason/i);
        expect(() => portfolio.resumeTrading(DEC1, 'not paused')).toThrow(/not paused/i);
        portfolio.pauseTrading(DEC1, 'Synthetic pause for review.');
        expect(portfolio.getTradingControlState().tradingState).toBe('paused');
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: DEC1,
            }),
        ).toThrow(/trading-paused/);
        const sell = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 1,
            placedAt: DEC1,
        });
        expect(sell.status).toBe('open');
        portfolio.resumeTrading(DEC1, 'Review complete.');
        expect(
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: DEC2,
            }).status,
        ).toBe('open');
        expect(portfolio.getEvents().map((event) => event.kind)).toEqual(
            expect.arrayContaining(['trading-paused', 'trading-resumed', 'order-risk-rejected']),
        );
    });

    it('kill switch cancels cancellable open orders, refuses all new orders, and resets only explicitly', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const order = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        const result = portfolio.activateKillSwitch(
            '2026-01-01T12:00:00.000Z',
            'Synthetic kill-switch drill.',
        );
        expect(result.cancelledOrderIds).toEqual([order.id]);
        expect(result.uncancellableOrderIds).toEqual([]);
        expect(portfolio.getOrder(order.id).status).toBe('cancelled');
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'sell',
                quantity: 1,
                placedAt: DEC2,
            }),
        ).toThrow(/kill-switch-active/);
        expect(() => portfolio.resumeTrading(DEC2, 'try resume')).toThrow(/kill switch/i);
        portfolio.resetKillSwitch(DEC2, 'Drill complete.');
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC2,
        });
        portfolio.advanceTo(DEC3);
        const report = portfolio.getReport();
        // Only the post-reset buy filled (day-3 open 110): cash
        // 1,000,000 - 110,000, holdings 10 x close 90 = 90,000.
        expect(report.cashMinorUnits).toBe(890_000);
        expect(report.holdingsValueMinorUnits).toBe(90_000);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('kill switch reports an open order whose fill session already opened instead of rewriting it', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const order = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        const result = portfolio.activateKillSwitch(
            '2026-01-02T01:00:00.000Z',
            'Synthetic late kill switch.',
        );
        expect(result.cancelledOrderIds).toEqual([]);
        expect(result.uncancellableOrderIds).toEqual([order.id]);
        portfolio.resetKillSwitch('2026-01-02T02:00:00.000Z', 'Reset after drill.');
        portfolio.advanceTo(DEC2);
        expect(portfolio.getOrder(order.id).status).toBe('filled');
    });

    it('settling into a daily-loss breach alerts once and auto-pauses new buys', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({ maxDailyLossMinorUnits: 50_000, autoPauseOnBreach: true }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 50,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        expect(portfolio.getEvents().some((event) => event.kind === 'risk-breach')).toBe(false);
        // Day 3 close 90: value 500,000 cash + 450,000 holdings =
        // 950,000 versus day-start (day-2) 1,050,000: loss 100,000.
        portfolio.advanceTo(DEC3);
        const breaches = portfolio.getEvents().filter((event) => event.kind === 'risk-breach');
        expect(breaches).toHaveLength(1);
        expect(breaches[0]?.detail).toMatch(/daily-loss-limit/);
        expect(portfolio.getTradingControlState().tradingState).toBe('paused');
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: DEC4,
            }),
        ).toThrow(/trading-paused/);
        // Risk-reducing sell remains allowed while auto-paused.
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC4,
        });
        portfolio.advanceTo(DEC4);
        expect(portfolio.getEvents().filter((event) => event.kind === 'risk-breach')).toHaveLength(
            1,
        );
        expect(() => {
            validatePaperPortfolioReport(portfolio.getReport());
        }).not.toThrow();
    });

    it('risk assessment exposes exposure and daily P&L from settled state', () => {
        const portfolio = createPaperPortfolio(paperConfig({ maxTotalExposureFractionBps: 5000 }));
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        const pending = portfolio.getRiskAssessment();
        expect(pending.pendingBuyValueMinorUnits).toBe(100_000);
        expect(pending.projectedExposureMinorUnits).toBe(100_000);
        portfolio.advanceTo(DEC2);
        const assessment = portfolio.getRiskAssessment();
        // Cash 900,000, holdings 10 x 110 = 110,000, value 1,010,000.
        expect(assessment.holdingsValueMinorUnits).toBe(110_000);
        expect(assessment.exposureFractionBps).toBe(1089);
        expect(assessment.largestPositionInstrumentId).toBe('instrument-1');
        expect(assessment.dailyPnlMinorUnits).toBe(10_000);
        expect(assessment.drawdownMinorUnits).toBe(0);
        expect(assessment.breaches).toEqual([]);
    });

    it('under configured limits, unaffordable buys and over-holdings sells are refused pre-trade', () => {
        const portfolio = createPaperPortfolio(paperConfig({ maxOpenOrders: 5 }));
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'sell',
                quantity: 11,
                placedAt: DEC3,
            }),
        ).toThrow(/sell-exceeds-holdings/);
        // Reference close day 3 is 90: 200 x 9,000 = 1,800,000 > 900,000 cash.
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 200,
                placedAt: DEC3,
            }),
        ).toThrow(/insufficient-cash/);
        expect(portfolio.getOrders()).toHaveLength(1);
    });

    it('report validation rejects a duplicated clientOrderId', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            placedAt: DEC1,
            clientOrderId: 'client-1',
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            placedAt: DEC2,
            clientOrderId: 'client-2',
        });
        const report = structuredClone(portfolio.getReport());
        const second = report.orders[1] as { clientOrderId: string | null };
        second.clientOrderId = 'client-1';
        expect(() => {
            validatePaperPortfolioReport(report);
        }).toThrow(/Duplicate clientOrderId/i);
    });
});

describe('strategy signals to paper orders (closure P1)', () => {
    const definition = {
        id: 'synthetic-momentum',
        version: '1',
        interval: '1d' as const,
        rules: [
            {
                instrumentId: 'instrument-1',
                kind: 'close-above-previous-close' as const,
            },
        ],
        sizing: { mode: 'fixed-quantity' as const, quantity: 5 },
        exitOnRuleFalse: 'sell-all' as const,
    };

    it('books a buy signal as a paper order, idempotently, filling next-bar-open', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        // DEC2: visible closes 100 (day1), 110 (day2) -> rule holds.
        const result = portfolio.placeStrategyOrders(definition, DEC2);
        expect(result.intents).toEqual([
            { instrumentId: 'instrument-1', side: 'buy', quantity: 5 },
        ]);
        expect(result.orders).toHaveLength(1);
        expect(result.orders[0]?.status).toBe('open');
        expect(result.rejectedIntents).toEqual([]);
        expect(result.strategy.id).toBe('synthetic-momentum');
        // Re-evaluation is idempotent: same order, no duplicate.
        const again = portfolio.placeStrategyOrders(definition, DEC2);
        expect(again.orders[0]?.id).toBe(result.orders[0]?.id);
        expect(portfolio.getOrders()).toHaveLength(1);
        // Fill is next session open (day3 open 110), never signal bar.
        portfolio.advanceTo(DEC3);
        const order = portfolio.getOrders()[0];
        expect(order?.status).toBe('filled');
        expect(order?.executionAt).toBe('2026-01-03T00:00:00.000Z');
        expect(order?.executedPriceMinorUnits).toBe(11_000);
        expect(
            portfolio.getEvents().some((event) => event.kind === 'strategy-signals-evaluated'),
        ).toBe(true);
        expect(() => {
            validatePaperPortfolioReport(portfolio.getReport());
        }).not.toThrow();
    });

    it('reserves open buys across different strategies and preserves same-signal idempotency', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const first = { ...definition, constraints: { maxPositions: 1 } };
        const second = { ...first, id: 'synthetic-other-strategy' };
        const placed = portfolio.placeStrategyOrders(first, DEC2);
        expect(placed.orders).toHaveLength(1);
        expect(portfolio.placeStrategyOrders(second, DEC2).intents).toEqual([]);
        expect(portfolio.placeStrategyOrders(first, DEC2).orders[0]?.id).toBe(placed.orders[0]?.id);
        expect(portfolio.getOrders()).toHaveLength(1);
    });

    it('no look-ahead: a later price rise cannot create an earlier signal', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        // DEC1 sees only day-1 close: rule cannot be established.
        const early = portfolio.placeStrategyOrders(definition, DEC1);
        expect(early.intents).toEqual([]);
        expect(portfolio.getOrders()).toHaveLength(0);
    });

    it('risk limits and pause refuse strategy buys and report the rejection', () => {
        const capped = createPaperPortfolio(paperConfig({ maxOrderValueMinorUnits: 1_000 }));
        const refused = capped.placeStrategyOrders(definition, DEC2);
        expect(refused.orders).toEqual([]);
        expect(refused.rejectedIntents).toHaveLength(1);
        expect(refused.rejectedIntents[0]?.detail).toMatch(/order-value-limit/);
        expect(capped.getOrders()).toHaveLength(0);

        const paused = createPaperPortfolio(paperConfig());
        paused.pauseTrading(DEC1, 'Synthetic pause.');
        const pausedResult = paused.placeStrategyOrders(definition, DEC2);
        expect(pausedResult.orders).toEqual([]);
        expect(pausedResult.rejectedIntents[0]?.detail).toMatch(/trading-paused/);
    });

    it('refuses unknown instruments and non-decision times before placing anything', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        expect(() =>
            portfolio.placeStrategyOrders(
                {
                    ...definition,
                    rules: [
                        {
                            instrumentId: 'instrument-unknown',
                            kind: 'close-above-previous-close' as const,
                        },
                    ],
                },
                DEC2,
            ),
        ).toThrow(/unknown instrument/i);
        expect(() => portfolio.placeStrategyOrders(definition, '2026-01-02T12:00:00.000Z')).toThrow(
            /not a configured decision time/i,
        );
        expect(portfolio.getOrders()).toHaveLength(0);
    });
});

it('OD-06 A reserves buys and excludes contingent proceeds until cash settles', () => {
    const intent = { instrumentId: 'instrument-2', side: 'buy' as const, quantity: 1, referencePriceMinorUnits: 1_000_000 };
    const sale = { ...intent, instrumentId: 'instrument-1', side: 'sell' as const };
    const check = (cashMinorUnits: number, price: number, openOrders: PaperRiskAccountState['openOrders']): ReturnType<typeof evaluatePaperPreTradeRisk> =>
        evaluatePaperPreTradeRisk({ maxOpenOrders: 10 }, state({
            cashMinorUnits, openOrders, portfolioValueMinorUnits: cashMinorUnits + 1_000_000,
            positions: [{ instrumentId: 'instrument-1', quantity: 1, valueMinorUnits: 1_000_000 }]
        }), { ...intent, referencePriceMinorUnits: price });
    const refused = check(0, 1_000_000, [sale]);
    expect(refused.allowed).toBe(false);
    expect(refused.breaches).toContainEqual(expect.objectContaining({
        code: 'insufficient-cash', limitMinorUnits: 0
    }));
    expect(refused.breaches.find(b => b.code === 'insufficient-cash')?.detail).toContain('contingent');
    const buy = { ...intent, referencePriceMinorUnits: 600_000 };
    expect(check(1_000_000, 500_000, [buy]).allowed).toBe(false);
    expect(check(1_000_000, 400_000, [buy]).allowed).toBe(true);
    expect(check(400_000, 400_001, [sale]).allowed).toBe(false);
    expect(check(1_000_000, 1_000_000, []).allowed).toBe(true);
    expect(check(1_000_000, 1, [{ ...sale, referencePriceMinorUnits: null }]).allowed).toBe(false);
});
