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
import type { SimulationMetricsConfiguration } from '../src/benchmark-metrics.js';
import type { SimulationQuantityPolicies } from '../src/quantity-policies.js';
import type {
    PaperPortfolioConfiguration,
    PaperTransactionTaxConfiguration,
} from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// All prices are synthetic INR values; every expected cash figure below
// is hand-calculated in the test comments.
//
// Execution model under test: next-eligible-trading-session open, via
// runSimulation (engine simulation-v2-next-bar-open). A decision at
// 10:05 on day N fills at the NEXT session's open (00:00 on day N+1 in
// these fixtures), never at the signal bar's close. A fill is applied
// to the paper portfolio only once the portfolio is advanced to a time
// at or after its fill session open.
const digest = 'a'.repeat(64);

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

function dataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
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
        ...overrides,
    };
}

function benchmarkBar(
    overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string },
): BacktestBarObservation {
    return bar({ instrumentId: 'benchmark-1', ...overrides });
}

/** Synthetic benchmark series: closes 100, 110, 90, 120. Labelled synthetic; not a real index. */
function benchmarkDataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return dataset({
        id: 'benchmark-1',
        instrument: {
            instrumentId: 'benchmark-1',
            name: 'Synthetic Benchmark',
            currency: Currency.INR,
            symbol: 'BENCH',
            exchange: 'NSE',
        },
        bars: [
            benchmarkBar({
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: DAY1,
                open: 100,
                high: 110,
                low: 95,
                close: 100,
                availableAt: DEC1,
                recordedAt: '2026-01-01T11:00:00.000Z',
            }),
            benchmarkBar({
                startAt: '2026-01-02T00:00:00.000Z',
                endAt: DAY2,
                open: 100,
                high: 115,
                low: 100,
                close: 110,
                availableAt: DEC2,
                recordedAt: '2026-01-02T11:00:00.000Z',
            }),
            benchmarkBar({
                startAt: '2026-01-03T00:00:00.000Z',
                endAt: DAY3,
                open: 110,
                high: 112,
                low: 88,
                close: 90,
                availableAt: DEC3,
                recordedAt: '2026-01-03T11:00:00.000Z',
            }),
            benchmarkBar({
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
        ...overrides,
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
        ...overrides,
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
        ...overrides,
    };
}

function configuration(
    overrides: Partial<BacktestRunConfiguration> = {},
): BacktestRunConfiguration {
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
        ...overrides,
    };
}

const zeroAssumptions: SimulationExecutionAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill',
};

const zeroTax: PaperTransactionTaxConfiguration = {
    buyBasisPoints: 0,
    sellBasisPoints: 0,
    description:
        'Synthetic test tax configuration: explicit zero on buys and sells; no capital-gains tax modelled.',
};

function paperConfig(
    overrides: {
        paperAccountId?: string;
        initialCapitalMinorUnits?: number;
        runConfiguration?: BacktestRunConfiguration;
        datasets?: readonly BacktestDataset[];
        universeValue?: BacktestUniverse;
        calendarValue?: BacktestTradingCalendar;
        decisionTimes?: readonly string[];
        assumptions?: SimulationExecutionAssumptions;
        tax?: PaperTransactionTaxConfiguration;
        quantityPolicies?: SimulationQuantityPolicies;
        metrics?: SimulationMetricsConfiguration;
    } = {},
): PaperPortfolioConfiguration {
    const config: PaperPortfolioConfiguration = {
        paperAccountId: overrides.paperAccountId ?? 'paper-1',
        initialCapitalMinorUnits: overrides.initialCapitalMinorUnits ?? 1_000_000,
        runConfiguration: overrides.runConfiguration ?? configuration(),
        context: {
            datasets: overrides.datasets ?? [dataset()],
            universe: overrides.universeValue ?? universe(),
            calendar: overrides.calendarValue ?? calendar(),
        },
        decisionTimes: overrides.decisionTimes ?? [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: overrides.assumptions ?? zeroAssumptions,
        taxConfiguration: overrides.tax ?? zeroTax,
        ...(overrides.quantityPolicies !== undefined
            ? { quantityPolicies: overrides.quantityPolicies }
            : {}),
        ...(overrides.metrics !== undefined ? { metricsConfiguration: overrides.metrics } : {}),
    };
    return config;
}

function deepFreeze(value: unknown): void {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value as Record<string, unknown>)) {
            deepFreeze(child);
        }
        Object.freeze(value);
    }
}

describe('paper portfolio (IPM-08.5) and paper reporting (IPM-08.6)', () => {
    it('(1) creates and funds an isolated paper account with explicit initial virtual capital', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const snapshot = portfolio.getSnapshot();
        expect(snapshot.paperAccountId).toBe('paper-1');
        expect(snapshot.currency).toBe(Currency.INR);
        expect(snapshot.asOf).toBe('2026-01-01T00:00:00.000Z');
        expect(snapshot.initialCapitalMinorUnits).toBe(1_000_000);
        expect(snapshot.cashMinorUnits).toBe(1_000_000);
        expect(snapshot.positions).toEqual([]);
        expect(snapshot.portfolioValueMinorUnits).toBe(1_000_000);
        expect(snapshot.openOrderIds).toEqual([]);
        const events = portfolio.getEvents();
        expect(events).toHaveLength(1);
        expect(events[0]?.sequence).toBe(0);
        expect(events[0]?.kind).toBe('account-created');
        expect(events[0]?.paperAccountId).toBe('paper-1');
        expect(events[0]?.cashMinorUnitsAfter).toBe(1_000_000);
        const report = portfolio.getReport();
        expect(report.totalReturn).toBe(0);
        expect(report.realizedPnlMinorUnits).toBe(0);
        expect(report.unrealizedPnlMinorUnits).toBe(0);
        expect(report.totalFeesMinorUnits).toBe(0);
        expect(report.totalTaxesMinorUnits).toBe(0);
        expect(report.totalCostsMinorUnits).toBe(0);
        expect(report.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(report.executionTiming).toBe('next-bar-open');
        // No valuation path yet: drawdown is unavailable with a reason, never guessed.
        expect(report.maxDrawdown).toBeNull();
        expect(report.maxDrawdownUnavailableReason).toMatch(/at least two valuations/i);
        // No decision has settled yet: XIRR is unavailable with a reason, never zero-filled.
        expect(report.xirr).toBeNull();
        expect(report.xirrUnavailableReason).toMatch(/no decision has been settled yet/i);
        // No metrics configuration: benchmark comparison is unavailable, never defaulted.
        expect(report.benchmarkTotalReturn).toBeNull();
        expect(report.benchmarkTotalReturnUnavailableReason).toMatch(
            /no metrics configuration was supplied/i,
        );
        expect(report.metricsPendingFillNote).toBeNull();
    });

    it('(2) rejects ambiguous creation inputs fail-closed: non-INR, capital mismatch, missing cost/tax, fractional shares, unknown keys', () => {
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    runConfiguration: configuration({
                        currency: Currency.USD,
                        initialCapital: { amount: 10000, currency: Currency.USD },
                    }),
                }),
            ),
        ).toThrow(/INR only/i);
        expect(() =>
            createPaperPortfolio(paperConfig({ initialCapitalMinorUnits: 999_999 })),
        ).toThrow(/does not match the run configuration initial capital/i);
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    tax: { sellBasisPoints: 0, description: 'missing buy rate' } as never,
                }),
            ),
        ).toThrow(/buyBasisPoints/i);
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    assumptions: {
                        proportionalCommissionBasisPoints: 0,
                        slippageBasisPoints: 0,
                        partialFillPolicy: 'partial-fill',
                    } as never,
                }),
            ),
        ).toThrow(/fixed fee/i);
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    quantityPolicies: { fractionalShares: { enabled: true, maxDecimalPlaces: 2 } },
                }),
            ),
        ).toThrow(/whole shares only/i);
        expect(() => createPaperPortfolio(paperConfig({ paperAccountId: '' }))).toThrow(
            /paper account id must be a non-empty string/i,
        );
        expect(() =>
            createPaperPortfolio({
                ...paperConfig(),
                realLedger: { accountId: 'real-1', cashMinorUnits: 500_000 },
            } as never),
        ).toThrow(/unknown field 'realLedger'/i);
    });

    it('(3) fills a buy at the next session open with exact cash, holdings and unrealised P&L', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const placed = portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        expect(placed.id).toBe('paper-order-1');
        expect(placed.status).toBe('open');
        // Placing does not move cash: the fill has not happened yet.
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(1_000_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
        // Buy 10 at D1: fills D2 open 100 -> cash 900000, holdings 10.
        // At DEC2 the holding is valued at the D2 close 110: value 110000, portfolio 1010000.
        portfolio.advanceTo(DEC2);
        const order = portfolio.getOrder('paper-order-1');
        expect(order.status).toBe('filled');
        expect(order.executionAt).toBe(OPEN2);
        expect(order.executedPriceMinorUnits).toBe(10_000);
        expect(order.filledQuantity).toBe(10);
        expect(order.shortfallQuantity).toBe(0);
        expect(order.grossMinorUnits).toBe(100_000);
        expect(order.paperNetCashMinorUnits).toBe(-100_000);
        const snapshot = portfolio.getSnapshot();
        expect(snapshot.cashMinorUnits).toBe(900_000);
        expect(snapshot.positions).toEqual([
            {
                instrumentId: 'instrument-1',
                quantity: 10,
                costBasisMinorUnits: 100_000,
                currentPriceMinorUnits: 11_000,
                valuedAtFillPrice: false,
                valueMinorUnits: 110_000,
                unrealizedPnlMinorUnits: 10_000,
            },
        ]);
        expect(snapshot.portfolioValueMinorUnits).toBe(1_010_000);
        expect(snapshot.openOrderIds).toEqual([]);
        const report = portfolio.getReport();
        expect(report.realizedPnlMinorUnits).toBe(0);
        expect(report.unrealizedPnlMinorUnits).toBe(10_000);
        expect(report.totalReturn).toBeCloseTo(0.01, 10);
        // XIRR is the simulator's own base metric for the same replay:
        // -INR 10,000 at the run start, +INR 10,100 at the last settled
        // decision (DEC2) — so it must be positive and match a direct
        // runSimulation() call on the same inputs exactly.
        expect(report.xirr).not.toBeNull();
        expect(Number.isFinite(report.xirr)).toBe(true);
        expect(report.xirr as number).toBeGreaterThan(0);
        expect(report.xirrUnavailableReason).toBeNull();
        const direct = runSimulation({
            configuration: configuration(),
            context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            decisionTimes: [DEC1, DEC2],
            strategy: {
                ...configuration().strategy,
                evaluate: (view) =>
                    view.decisionAt === DEC1
                        ? [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
                        : [],
            },
            executionAssumptions: zeroAssumptions,
        });
        expect(report.xirr).toBeCloseTo(direct.metrics.xirr as number, 10);
        // Identity: value - initial = realised + unrealised - fees - taxes.
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits,
        );
        expect(report.fills).toHaveLength(1);
        expect(report.fills[0]?.executionAt).toBe(OPEN2);
    });

    it('(4) does not apply a fill before its session opens, and flags the pending settlement in the report', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        // Advancing only to the decision itself leaves the D2-open fill pending.
        portfolio.advanceTo(DEC1);
        expect(portfolio.getOrder('paper-order-1').status).toBe('open');
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(1_000_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
        const pendingReport = portfolio.getReport();
        expect(pendingReport.metricsPendingFillNote).toMatch(
            /settled a fill after the report time/i,
        );
        // Advancing to the fill session open itself applies the fill.
        portfolio.advanceTo(OPEN2);
        expect(portfolio.getOrder('paper-order-1').status).toBe('filled');
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(900_000);
        // At 00:00 on D2 only the D1 bar is visible, so the holding is valued at the D1 close 100.
        expect(portfolio.getSnapshot().positions[0]?.currentPriceMinorUnits).toBe(10_000);
        expect(portfolio.getSnapshot().positions[0]?.valuedAtFillPrice).toBe(false);
        expect(portfolio.getSnapshot().portfolioValueMinorUnits).toBe(1_000_000);
        expect(portfolio.getReport().metricsPendingFillNote).toBeNull();
    });

    it('(5) partially fills a buy when cash after costs runs out and records the shortfall', () => {
        // Capital 1000, buy 100 at D1 with a 2 fee: q=9 costs 900+2=902, q=10 costs 1002 > 1000.
        const portfolio = createPaperPortfolio(
            paperConfig({
                initialCapitalMinorUnits: 100_000,
                runConfiguration: configuration({
                    initialCapital: { amount: 1000, currency: Currency.INR },
                }),
                assumptions: {
                    fixedFeeMinorUnits: 200,
                    proportionalCommissionBasisPoints: 0,
                    slippageBasisPoints: 0,
                    partialFillPolicy: 'partial-fill',
                },
            }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 100,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        const order = portfolio.getOrder('paper-order-1');
        expect(order.status).toBe('partially-filled');
        expect(order.filledQuantity).toBe(9);
        expect(order.shortfallQuantity).toBe(91);
        expect(order.shortfallReasons.join(' ')).toMatch(/cash after costs/i);
        expect(order.executionAt).toBe(OPEN2);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(9800);
        expect(portfolio.getSnapshot().positions).toEqual([
            {
                instrumentId: 'instrument-1',
                quantity: 9,
                costBasisMinorUnits: 90_000,
                currentPriceMinorUnits: 11_000,
                valuedAtFillPrice: false,
                valueMinorUnits: 99_000,
                unrealizedPnlMinorUnits: 9000,
            },
        ]);
        expect(portfolio.getSnapshot().portfolioValueMinorUnits).toBe(108_800);
        const report = portfolio.getReport();
        expect(report.totalFeesMinorUnits).toBe(200);
        expect(report.unrealizedPnlMinorUnits).toBe(9000);
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits,
        );
    });

    it('(6) rejects a buy outright when no quantity is affordable after costs', () => {
        // Capital 1000, fee 1500 per fill: even one share (100 + 1500) exceeds cash.
        const portfolio = createPaperPortfolio(
            paperConfig({
                initialCapitalMinorUnits: 100_000,
                runConfiguration: configuration({
                    initialCapital: { amount: 1000, currency: Currency.INR },
                }),
                assumptions: {
                    fixedFeeMinorUnits: 150_000,
                    proportionalCommissionBasisPoints: 0,
                    slippageBasisPoints: 0,
                    partialFillPolicy: 'partial-fill',
                },
            }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        const order = portfolio.getOrder('paper-order-1');
        expect(order.status).toBe('rejected');
        expect(order.filledQuantity).toBe(0);
        expect(order.shortfallQuantity).toBe(10);
        expect(order.executedPriceMinorUnits).toBeNull();
        expect(order.executionAt).toBeNull();
        expect(order.shortfallReasons.join(' ')).toMatch(/cash after costs allows only 0/i);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(100_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
        expect(portfolio.getReport().totalFeesMinorUnits).toBe(0);
    });

    it('(7) rejects a sell of unsettled/insufficient holdings and never creates a short position', () => {
        // Sell with no holdings at all: nothing fills.
        const empty = createPaperPortfolio(paperConfig());
        empty.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 5,
            placedAt: DEC1,
        });
        empty.advanceTo(DEC2);
        const rejected = empty.getOrder('paper-order-1');
        expect(rejected.status).toBe('rejected');
        expect(rejected.filledQuantity).toBe(0);
        expect(rejected.shortfallReasons.join(' ')).toMatch(/no short position/i);
        expect(empty.getSnapshot().cashMinorUnits).toBe(1_000_000);

        // Buy 5 at D1, sell 10 at D2: fills 5 at the D3 open 110, shortfall 5.
        // Cash: 10000 - 500 + 550 = 10050. Realised: 550 - 500 = 50.
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 5,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC2,
        });
        portfolio.advanceTo(DEC3);
        const sell = portfolio.getOrder('paper-order-2');
        expect(sell.status).toBe('partially-filled');
        expect(sell.filledQuantity).toBe(5);
        expect(sell.shortfallQuantity).toBe(5);
        expect(sell.shortfallReasons.join(' ')).toMatch(/no short position/i);
        expect(sell.executionAt).toBe(OPEN3);
        expect(sell.executedPriceMinorUnits).toBe(11_000);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(1_005_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
        const report = portfolio.getReport();
        expect(report.realizedPnlMinorUnits).toBe(5000);
        expect(report.unrealizedPnlMinorUnits).toBe(0);
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(5000);
    });

    it('(8) expires an order with no next eligible trading session, and one with no fill bar', () => {
        // Order at the last decision: no next session exists, so it expires unfilled.
        const lastDecision = createPaperPortfolio(paperConfig());
        lastDecision.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC4,
        });
        lastDecision.advanceTo(DEC4);
        const expired = lastDecision.getOrder('paper-order-1');
        expect(expired.status).toBe('expired');
        expect(expired.filledQuantity).toBe(0);
        expect(expired.executionAt).toBeNull();
        expect(expired.shortfallReasons.join(' ')).toMatch(/no next eligible trading session/i);
        expect(lastDecision.getSnapshot().cashMinorUnits).toBe(1_000_000);
        expect(lastDecision.getEvents().map((event) => event.kind)).toEqual([
            'account-created',
            'order-placed',
            'order-expired',
        ]);

        // D2 bar missing: the D1 buy's next session has no fill bar, so it expires; no later session is substituted.
        const missingBar = dataset({
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-04T23:59:59.000Z',
                status: 'partial',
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
        });
        const gap = createPaperPortfolio(paperConfig({ datasets: [missingBar] }));
        gap.placeOrder({ instrumentId: 'instrument-1', side: 'buy', quantity: 10, placedAt: DEC1 });
        gap.advanceTo(DEC2);
        const gapOrder = gap.getOrder('paper-order-1');
        expect(gapOrder.status).toBe('expired');
        expect(gapOrder.shortfallReasons.join(' ')).toMatch(/no fill bar/i);
        expect(gap.getSnapshot().cashMinorUnits).toBe(1_000_000);
    });

    it('(9) cancels an open order before its fill session opens, and refuses cancellation once determined', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        const cancelled = portfolio.cancelOrder('paper-order-1', '2026-01-01T12:00:00.000Z');
        expect(cancelled.status).toBe('cancelled');
        expect(cancelled.cancelledAt).toBe('2026-01-01T12:00:00.000Z');
        portfolio.advanceTo(DEC2);
        expect(portfolio.getOrder('paper-order-1').status).toBe('cancelled');
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(1_000_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
        expect(portfolio.getReport().fills).toEqual([]);
        expect(portfolio.getEvents().map((event) => event.kind)).toEqual([
            'account-created',
            'order-placed',
            'order-cancelled',
        ]);

        // A filled order cannot be cancelled afterwards.
        const filled = createPaperPortfolio(paperConfig());
        filled.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        filled.advanceTo(DEC2);
        expect(() => filled.cancelOrder('paper-order-1', '2026-01-02T12:00:00.000Z')).toThrow(
            /already determined/i,
        );
        // Cancelling at or after the fill session open is rejected even before advancing.
        const pending = createPaperPortfolio(paperConfig());
        pending.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        expect(() => pending.cancelOrder('paper-order-1', OPEN2)).toThrow(/fill session opened/i);
        expect(() => pending.cancelOrder('paper-order-1', DEC1)).toThrow(
            /must be after the order placement time/i,
        );
        expect(() => pending.cancelOrder('paper-order-99', '2026-01-01T12:00:00.000Z')).toThrow(
            /unknown paper order/i,
        );
    });

    it('(10) enforces trading-session constraints: fills only at the next session open, orders only at decision times', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: '2026-01-01T12:00:00.000Z',
            }),
        ).toThrow(/not a configured decision time/i);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-2',
                side: 'buy',
                quantity: 10,
                placedAt: DEC1,
            }),
        ).toThrow(/unknown instrument/i);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 0,
                placedAt: DEC1,
            }),
        ).toThrow(/positive safe integer/i);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1.5,
                placedAt: DEC1,
            }),
        ).toThrow(/positive safe integer/i);
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        // A backdated order for a decision whose fill session already opened is rejected.
        portfolio.advanceTo(DEC2);
        expect(() =>
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: DEC1,
            }),
        ).toThrow(/fill session opened/i);
        // Advancing backwards or beyond the run window is rejected.
        expect(() => portfolio.advanceTo(DEC1)).toThrow(/backwards/i);
        expect(() => portfolio.advanceTo('2026-01-05T00:00:00.000Z')).toThrow(
            /beyond the run window/i,
        );
        expect(() => portfolio.getOrder('paper-order-99')).toThrow(/unknown paper order/i);
    });

    it('(11) keeps a complete append-only event history and returns frozen copies', () => {
        // Buy 10 at D1 (fills D2 open 100), sell 10 at D3 (fills D4 open 90).
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        portfolio.advanceTo(DEC4);
        const events = portfolio.getEvents();
        expect(events.map((event) => event.sequence)).toEqual([0, 1, 2, 3, 4]);
        expect(events.map((event) => event.kind)).toEqual([
            'account-created',
            'order-placed',
            'order-placed',
            'order-filled',
            'order-filled',
        ]);
        expect(events[3]?.at).toBe(OPEN2);
        expect(events[3]?.orderId).toBe('paper-order-1');
        expect(events[3]?.filledQuantity).toBe(10);
        expect(events[3]?.executedPriceMinorUnits).toBe(10_000);
        expect(events[3]?.cashMinorUnitsAfter).toBe(900_000);
        expect(events[4]?.at).toBe(OPEN4);
        expect(events[4]?.orderId).toBe('paper-order-2');
        expect(events[4]?.executedPriceMinorUnits).toBe(9000);
        expect(events[4]?.cashMinorUnitsAfter).toBe(990_000);
        // Events are frozen and later reads are unaffected by caller mutation attempts.
        expect(Object.isFrozen(events[0])).toBe(true);
        const firstRead = portfolio.getEvents();
        expect(portfolio.getEvents()).toEqual(firstRead);
        expect(portfolio.getEvents()).toHaveLength(5);
        // Mutating a returned snapshot cannot move paper state.
        const snapshot = portfolio.getSnapshot();
        snapshot.positions.forEach((position) => {
            (position as { quantity: number }).quantity = 999;
        });
        expect(portfolio.getSnapshot().positions).toEqual([]);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(990_000);
    });

    it('(12) keeps paper activity strictly separate from real household records', () => {
        // A synthetic real-ledger fixture: frozen, read-only, never passed to the paper portfolio.
        const realLedger = {
            accountId: 'real-investment-1',
            cashMinorUnits: 500_000,
            holdings: [{ instrumentId: 'instrument-1', quantity: 7, costBasisMinorUnits: 70_000 }],
        };
        deepFreeze(realLedger);
        const before = JSON.stringify(realLedger);
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        portfolio.advanceTo(DEC2);
        // Paper state is independent: paper holds 10 while the real fixture still holds 7.
        expect(portfolio.getSnapshot().positions).toEqual([
            {
                instrumentId: 'instrument-1',
                quantity: 10,
                costBasisMinorUnits: 100_000,
                currentPriceMinorUnits: 11_000,
                valuedAtFillPrice: false,
                valueMinorUnits: 110_000,
                unrealizedPnlMinorUnits: 10_000,
            },
        ]);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(900_000);
        expect(JSON.stringify(realLedger)).toBe(before);
        expect(realLedger.holdings).toEqual([
            { instrumentId: 'instrument-1', quantity: 7, costBasisMinorUnits: 70_000 },
        ]);
        portfolio.advanceTo(DEC4);
        expect(JSON.stringify(realLedger)).toBe(before);
        const report = portfolio.getReport();
        expect(report.paperAccountId).toBe('paper-1');
        expect(report.events.every((event) => !event.detail.includes('real-investment-1'))).toBe(
            true,
        );
        expect(report.orders.every((order) => order.id.startsWith('paper-order-'))).toBe(true);
        // The paper configuration type has no ledger field at all: smuggling one in is rejected.
        expect(() =>
            createPaperPortfolio({
                ...paperConfig(),
                realAccount: { accountId: 'real-investment-1' },
            } as never),
        ).toThrow(/unknown field 'realAccount'/i);
    });

    it('(13) reports exact fees, taxes, slippage, realised P&L and drawdown with explicit costs', () => {
        // Buy 10 at D1, sell 10 at D3. Fee 2, commission 1%, slippage 1%, tax 50 bps buy / 100 bps sell.
        // Buy fills D2 open 100 -> exec 101. Gross 101000, commission 1010, fee 200, net -102210, tax 505.
        // Cash after buy: 1000000 - 102210 - 505 = 897285.
        // Sell fills D4 open 90 -> exec 89.10. Gross 89100, commission 891, fee 200, net +88009, tax 891.
        // Cash after sell: 897285 + 88009 - 891 = 984403. Realised: 89100 - 10*10100 = -11900.
        // Fees: (200+1010)+(200+891) = 2301. Taxes: 505+891 = 1396. Slippage: 1000+900 = 1900.
        const portfolio = createPaperPortfolio(
            paperConfig({
                runConfiguration: configuration({
                    execution: {
                        signalTiming: 'bar-close',
                        fillTiming: 'next-bar-open',
                        orderType: 'market',
                        slippageBasisPoints: 100,
                        maxVolumeParticipation: 1,
                        missingVolumePolicy: 'reject-order',
                        insufficientVolumePolicy: 'partial-fill',
                        unfilledRemainderPolicy: 'expire',
                    },
                }),
                assumptions: {
                    fixedFeeMinorUnits: 200,
                    proportionalCommissionBasisPoints: 100,
                    slippageBasisPoints: 100,
                    partialFillPolicy: 'partial-fill',
                },
                tax: {
                    buyBasisPoints: 50,
                    sellBasisPoints: 100,
                    description:
                        'Synthetic caller-encoded transaction tax: 50 bps on buys, 100 bps on sells; no capital-gains tax modelled.',
                },
            }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        portfolio.advanceTo(DEC4);
        const report = portfolio.getReport();
        expect(report.cashMinorUnits).toBe(984_403);
        expect(report.positions).toEqual([]);
        expect(report.portfolioValueMinorUnits).toBe(984_403);
        expect(report.totalReturn).toBeCloseTo(-0.015597, 10);
        expect(report.realizedPnlMinorUnits).toBe(-11_900);
        expect(report.unrealizedPnlMinorUnits).toBe(0);
        expect(report.totalFeesMinorUnits).toBe(2301);
        expect(report.totalTaxesMinorUnits).toBe(1396);
        expect(report.totalSlippageMinorUnits).toBe(1900);
        expect(report.totalCostsMinorUnits).toBe(3697);
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits,
        );
        expect(report.fills).toHaveLength(2);
        expect(report.fills[0]?.taxMinorUnits).toBe(505);
        expect(report.fills[0]?.executedPriceMinorUnits).toBe(10_100);
        expect(report.fills[1]?.taxMinorUnits).toBe(891);
        expect(report.fills[1]?.executedPriceMinorUnits).toBe(8910);
        // Tax-adjusted valuation path: 1000000, 1007285, 987285, 984403.
        // Peak DEC2 (1007285), trough DEC4 (984403).
        expect(report.maxDrawdown).toBeCloseTo(984_403 / 1_007_285 - 1, 10);
        expect(report.drawdownPeakAt).toBe(DEC2);
        expect(report.drawdownTroughAt).toBe(DEC4);
        expect(report.drawdownRecoveryAt).toBeNull();
        expect(report.maxDrawdownUnavailableReason).toBeNull();
    });

    it('(14) reports benchmark comparison only under an explicit metrics configuration', () => {
        // Buy 10 at D1 (fills D2 open 100), sell 10 at D3 (fills D4 open 90). Values 10000, 10100, 9900, 9900.
        // Benchmark closes 100, 110, 90, 120: benchmark return 0.20, strategy return -0.01, alpha -0.21.
        // Turnover: gross 100000+90000=190000 over average valuation (1000000+1010000+990000+990000)/4=997500.
        const metrics: SimulationMetricsConfiguration = {
            tradingDaysPerYear: 252,
            requestedMetrics: [
                'volatility',
                'sharpe',
                'sortino',
                'turnover',
                'benchmark-comparison',
            ],
            riskFreeRate: {
                annualRate: 0.06,
                basis: 'annual-compounded',
                appliesFrom: '2026-01-01T00:00:00.000Z',
                appliesTo: '2026-01-05T00:00:00.000Z',
                sourceDescription:
                    'Synthetic 6% annual risk-free rate supplied by the test caller.',
            },
            minimumAcceptableReturn: {
                annualRate: 0,
                basis: 'annual-compounded',
                appliesFrom: '2026-01-01T00:00:00.000Z',
                appliesTo: '2026-01-05T00:00:00.000Z',
                sourceDescription:
                    'Synthetic 0% annual minimum acceptable return supplied by the test caller.',
            },
            benchmark: { dataset: benchmarkDataset() },
        };
        const portfolio = createPaperPortfolio(paperConfig({ metrics }));
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        portfolio.advanceTo(DEC4);
        const report = portfolio.getReport();
        expect(report.benchmarkTotalReturn).toBeCloseTo(0.2, 10);
        expect(report.alphaVsBenchmark).toBeCloseTo(-0.21, 10);
        expect(report.turnover).toBeCloseTo(190_000 / 997_500, 10);
        expect(report.volatility).not.toBeNull();
        expect(report.sharpeRatio).not.toBeNull();
        expect(report.sortinoRatio).not.toBeNull();
        expect(report.trackingError).not.toBeNull();
        expect(report.informationRatio).not.toBeNull();
        expect(report.benchmarkTotalReturnUnavailableReason).toBeNull();
        // Without the configuration the same figures are unavailable, never defaulted.
        const plain = createPaperPortfolio(paperConfig());
        plain.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        plain.placeOrder({
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        plain.advanceTo(DEC4);
        const plainReport = plain.getReport();
        expect(plainReport.benchmarkTotalReturn).toBeNull();
        expect(plainReport.alphaVsBenchmark).toBeNull();
        expect(plainReport.turnover).toBeNull();
        expect(plainReport.volatility).toBeNull();
    });

    it('(15) is deterministic: identical inputs produce identical reports', () => {
        const build = (): ReturnType<typeof createPaperPortfolio> => {
            const portfolio = createPaperPortfolio(paperConfig());
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: DEC1,
            });
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'sell',
                quantity: 10,
                placedAt: DEC3,
            });
            portfolio.advanceTo(DEC4);
            return portfolio;
        };
        expect(JSON.stringify(build().getReport())).toBe(JSON.stringify(build().getReport()));
    });

    it('(16) advances monotonically within the run window and settles nothing before the first decision', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        const atStart = portfolio.advanceTo('2026-01-01T00:00:00.000Z');
        expect(atStart.asOf).toBe('2026-01-01T00:00:00.000Z');
        expect(atStart.cashMinorUnits).toBe(1_000_000);
        expect(portfolio.getReport().maxDrawdown).toBeNull();
        portfolio.advanceTo(DEC2);
        expect(() => portfolio.advanceTo(DEC1)).toThrow(/backwards/i);
        expect(() => portfolio.advanceTo('2026-01-05T00:00:00.000Z')).toThrow(
            /beyond the run window/i,
        );
    });

    it('(17) fails an advance closed when the transaction tax would take paper cash negative, committing nothing', () => {
        // Capital 1000, buy 10 at D1: gross 100000, tax at 100% = 100000 -> cash would be -100000.
        const portfolio = createPaperPortfolio(
            paperConfig({
                initialCapitalMinorUnits: 100_000,
                runConfiguration: configuration({
                    initialCapital: { amount: 1000, currency: Currency.INR },
                }),
                tax: {
                    buyBasisPoints: 10_000,
                    sellBasisPoints: 0,
                    description:
                        'Synthetic test tax: 100% on buys to force a negative-cash advance.',
                },
            }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        expect(() => portfolio.advanceTo(DEC2)).toThrow(/paper cash would become negative/i);
        // Nothing was committed: cash is untouched and the order is still open.
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(100_000);
        expect(portfolio.getSnapshot().asOf).toBe('2026-01-01T00:00:00.000Z');
        expect(portfolio.getOrder('paper-order-1').status).toBe('open');
        expect(() => portfolio.advanceTo(DEC2)).toThrow(/paper cash would become negative/i);
    });

    it('(18) enforces caller-supplied lot-size rules at placement through the simulator', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                quantityPolicies: {
                    lotSizeRules: [
                        {
                            instrumentId: 'instrument-1',
                            lotSize: 5,
                            nonMultiplePolicy: 'reject-order',
                        },
                    ],
                },
            }),
        );
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 7,
            placedAt: DEC1,
        });
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        const offLot = portfolio.getOrder('paper-order-1');
        expect(offLot.status).toBe('rejected');
        expect(offLot.filledQuantity).toBe(0);
        expect(offLot.shortfallReasons.join(' ')).toMatch(/lot size 5/i);
        const onLot = portfolio.getOrder('paper-order-2');
        expect(onLot.status).toBe('filled');
        expect(onLot.filledQuantity).toBe(10);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(900_000);
    });
});

describe('paper portfolio mid-session order timing (audit probe)', () => {
    it('allows cancelling a mid-session order before its actual next-session fill opens', () => {
        // Decision at 05:00 on day 2 is mid-session (session 00:00-10:00),
        // so the simulator fills at day 3 open, not day 2 open. A cancel
        // at 06:00 on day 2 is before the fill and must be accepted.
        const midSession = '2026-01-02T05:00:00.000Z';
        const portfolio = createPaperPortfolio(paperConfig({ decisionTimes: [midSession, DEC3] }));
        const order = portfolio.placeOrder({
            instrumentId: 'instrument-1', side: 'buy', quantity: 10, placedAt: midSession,
        });
        const cancelled = portfolio.cancelOrder(order.id, '2026-01-02T06:00:00.000Z');
        expect(cancelled.status).toBe('cancelled');
        portfolio.advanceTo(DEC3);
        expect(portfolio.getSnapshot().cashMinorUnits).toBe(1_000_000);
        expect(portfolio.getSnapshot().positions).toEqual([]);
    });
});
