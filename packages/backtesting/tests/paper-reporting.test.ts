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
import type {
    PaperPortfolioConfiguration,
    PaperPortfolioReport,
    PaperTransactionTaxConfiguration,
} from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import {
    renderPaperReportCsv,
    renderPaperReportHtml,
    validatePaperPortfolioReport,
} from '../src/paper-reporting.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The portfolio fixtures mirror packages/backtesting/tests/paper-portfolio.test.ts
// (same synthetic bars, closes 100 / 110 / 90 / 120) so every expected
// figure below is hand-calculated in the test comments.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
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
        runConfiguration?: BacktestRunConfiguration;
        assumptions?: SimulationExecutionAssumptions;
        tax?: PaperTransactionTaxConfiguration;
        metrics?: SimulationMetricsConfiguration;
    } = {},
): PaperPortfolioConfiguration {
    return {
        paperAccountId: 'paper-1',
        initialCapitalMinorUnits: 1_000_000,
        runConfiguration: overrides.runConfiguration ?? configuration(),
        context: {
            datasets: [dataset()],
            universe: universe(),
            calendar: calendar(),
        },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: overrides.assumptions ?? zeroAssumptions,
        taxConfiguration: overrides.tax ?? zeroTax,
        ...(overrides.metrics !== undefined ? { metricsConfiguration: overrides.metrics } : {}),
    };
}

/** Buy 10 at D1 (fills D2 open 100); at DEC2 the holding is valued at the D2 close 110. */
function buyFillReport(): PaperPortfolioReport {
    const portfolio = createPaperPortfolio(paperConfig());
    portfolio.placeOrder({
        instrumentId: 'instrument-1',
        side: 'buy',
        quantity: 10,
        placedAt: DEC1,
    });
    portfolio.advanceTo(DEC2);
    return portfolio.getReport();
}

/** Deep-clone a report for mutation tests; the clone must still validate. */
function cloneReport(report: PaperPortfolioReport): Mutable<PaperPortfolioReport> {
    return structuredClone<PaperPortfolioReport>(report) as Mutable<PaperPortfolioReport>;
}

/** A mutable deep view of a type, for building invalid reports in tests. */
type Mutable<T> = {
    -readonly [K in keyof T]: T[K] extends ReadonlyArray<infer U>
        ? Array<Mutable<U>>
        : T[K] extends object | null
          ? Mutable<T[K]>
          : T[K];
};

/** Fail the test with a clear message when an expected element is absent. */
function must<T>(value: T | undefined, label: string): T {
    if (value === undefined) {
        throw new Error(`Expected ${label} to exist.`);
    }
    return value;
}

function deepFreeze(value: unknown): void {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value as Record<string, unknown>)) {
            deepFreeze(child);
        }
        Object.freeze(value);
    }
}

describe('paper report exports (IPM-08.6)', () => {
    it('(1) renders exact hand-computed HTML values for a buy-fill report', () => {
        // Cash 1000000 - 100000 = 900000 paise = INR 9,000.00.
        // Holding 10 x 11000 = 110000 paise = INR 1,100.00; unrealised +10000 paise = INR 100.00.
        // Portfolio 1010000 paise = INR 10,100.00; total return +1.00%.
        const html = renderPaperReportHtml(buyFillReport());
        expect(html).toContain('Paper portfolio — paper-1');
        expect(html).toContain('INR 9,000.00');
        expect(html).toContain('INR 10,100.00');
        expect(html).toContain('INR 1,100.00');
        expect(html).toContain('+INR 100.00');
        expect(html).toContain('1.00%');
        expect(html).toContain('simulation-v2-next-bar-open');
        expect(html).toContain('next-bar-open');
        expect(html).toContain('paper-order-1');
        expect(html).toContain('instrument-1');
        expect(html).toContain('order-filled');
        expect(html).toContain('No metrics configuration was supplied');
    });

    it('(2) HTML is standalone and script-free, and states it is private', () => {
        const html = renderPaperReportHtml(buyFillReport());
        expect(html.startsWith('<!doctype html>')).toBe(true);
        expect(html).toContain('<style>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('src=');
        expect(html).not.toContain('href=');
        expect(html).not.toContain('<link');
        expect(html).not.toContain('onload');
        expect(html).not.toContain('http://');
        expect(html).not.toContain('https://');
        expect(html).toContain('Private paper-portfolio report');
        expect(html).toContain('Do not share this report');
        expect(html).toContain('virtual (simulated) money');
    });

    it('(3) HTML escapes hostile text instead of rendering it', () => {
        const report = cloneReport(buyFillReport());
        report.limitations.push('<script>alert(1)</script>');
        must(report.events[0], 'account-created event').detail =
            '<img src=x onerror=alert(2)> & "quoted"';
        const html = renderPaperReportHtml(report);
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('&lt;img src=x onerror=alert(2)&gt; &amp; &quot;quoted&quot;');
    });

    it('(4) HTML shows benchmark comparison only under an explicit metrics configuration', () => {
        // Buy 10 at D1, sell 10 at D3. Benchmark closes 100, 110, 90, 120:
        // benchmark return 0.20, strategy return -0.01, alpha -0.21.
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
        const html = renderPaperReportHtml(portfolio.getReport());
        expect(html).toContain('20.00%');
        expect(html).toContain('-21.00%');
        expect(html).not.toContain('No metrics configuration was supplied');
        const csv = renderPaperReportCsv(portfolio.getReport());
        expect(csv).toContain('"Benchmark total return",0.2,');
        // Alpha is -0.01 - 0.2; the raw decimal carries the float residue,
        // so assert the prefix rather than an exact decimal string.
        expect(csv).toContain('"Alpha vs benchmark",-0.21');
    });

    it('(5) HTML shows drawdown with peak and trough for the explicit-costs scenario', () => {
        // Buy 10 at D1, sell 10 at D3, fee 2, commission 1%, slippage 1%, tax 50/100 bps.
        // Tax-adjusted path 1000000, 1007285, 987285, 984403: peak DEC2, trough DEC4,
        // max drawdown 984403/1007285 - 1 = -2.27%.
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
        const html = renderPaperReportHtml(report);
        expect(html).toContain('-2.27%');
        expect(html).toContain('INR 23.01');
        expect(html).toContain('INR 13.96');
        expect(html).toContain('−INR 119.00');
        expect(html).toContain('INR 9,844.03');
        const csv = renderPaperReportCsv(report);
        expect(csv).toContain('"Fees (fixed + commission)",2301,"paise"');
        expect(csv).toContain('"Taxes recorded",1396,"paise"');
        expect(csv).toContain('"Realised P&L",-11900,"paise"');
        expect(csv).toContain('"Maximum drawdown",-0.0227');
    });

    it('(6) HTML shows the pending-fill note while a fill has not settled yet', () => {
        const portfolio = createPaperPortfolio(paperConfig());
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC1);
        const html = renderPaperReportHtml(portfolio.getReport());
        expect(html).toContain('Pending fill:');
        expect(html).toContain('settled a fill after the report time');
        const csv = renderPaperReportCsv(portfolio.getReport());
        expect(csv).toContain('"Metrics pending-fill note",');
        expect(csv).not.toContain('"Metrics pending-fill note","None"');
    });

    it('(7) HTML and CSV render empty states for a portfolio with no orders', () => {
        const report = createPaperPortfolio(paperConfig()).getReport();
        const html = renderPaperReportHtml(report);
        expect(html).toContain('No open positions at the report time.');
        expect(html).toContain('No paper orders were placed.');
        expect(html).toContain('No fills occurred.');
        expect(html).toContain('INR 10,000.00');
        expect(html).toContain('0.00%');
        const csv = renderPaperReportCsv(report);
        expect(csv).toContain('"No open positions"');
        expect(csv).toContain('"No orders"');
        expect(csv).toContain('"No fills"');
        expect(csv).toContain('"Virtual cash (cash component)",1000000,"paise"');
    });

    it('(8) CSV carries exact paise rows for a buy-fill report with CRLF endings', () => {
        const csv = renderPaperReportCsv(buyFillReport());
        expect(csv).toContain('Paper portfolio report (private');
        expect(csv).toContain('All money values are integer paise (INR)');
        expect(csv).toContain('"Virtual cash (cash component)",900000,"paise"');
        expect(csv).toContain('"Holdings value (holdings component)",110000,"paise"');
        expect(csv).toContain(
            '"Portfolio value (hybrid cash-adjusted, not a verified market price)",1010000,"paise"',
        );
        expect(csv).toContain('"Total return",0.01,"decimal fraction"');
        expect(csv).toContain('"Unrealised P&L",10000,"paise"');
        expect(csv).toContain('"instrument-1",10,100000,11000,"no",110000,10000');
        expect(csv).toContain(
            '"paper-order-1","instrument-1","buy",10,"2026-01-01T10:05:00.000Z","filled","",10,0,"","2026-01-02T00:00:00.000Z",10000,100000,0,0,0,0,-100000,-100000',
        );
        expect(csv).toContain(
            '"paper-order-1","instrument-1","buy",10,"2026-01-02T00:00:00.000Z",10000,100000,0,0,0,0,-100000',
        );
        // Valuation path 1000000, 1010000: no decline, so maximum drawdown is 0.
        expect(csv).toContain('"Maximum drawdown",0,');
        expect(csv).not.toContain('\n\n');
        expect(csv.endsWith('\r\n')).toBe(true);
        expect(csv.replaceAll('\r\n', '')).not.toContain('\n');
    });

    it('(9) CSV neutralizes formula-like text and HTML keeps it as inert text', () => {
        const report = cloneReport(buyFillReport());
        const hostile = "=CMD('x')";
        report.limitations.push('=2+2');
        must(report.positions[0], 'first position').instrumentId = hostile;
        report.valuationBreakdown.holdingsValuedAtLatestVisibleCloseInstrumentIds = [hostile];
        for (const order of report.orders) {
            order.instrumentId = hostile;
        }
        for (const fill of report.fills) {
            fill.instrumentId = hostile;
        }
        for (const event of report.events) {
            if (event.instrumentId !== null) {
                event.instrumentId = hostile;
            }
        }
        for (const movement of report.cashMovements) {
            if (movement.instrumentId !== null) {
                movement.instrumentId = hostile;
            }
        }
        const csv = renderPaperReportCsv(report);
        expect(csv).toContain(`"'${hostile}"`);
        expect(csv).toContain(`"'=2+2"`);
        expect(csv).not.toContain(`,"${hostile}",`);
        const html = renderPaperReportHtml(report);
        expect(html).toContain('=CMD(&#39;x&#39;)');
        expect(html).not.toContain('<script');
    });

    it('(10) CSV quotes cells containing commas and quotes', () => {
        const report = cloneReport(buyFillReport());
        must(report.events[0], 'account-created event').detail = 'Created, "fast"';
        const csv = renderPaperReportCsv(report);
        expect(csv).toContain('"Created, ""fast"""');
        // The quoted cell is one CSV field: it must not split the row.
        const eventLine = csv.split('\r\n').find((line) => line.includes('"account-created"'));
        expect(eventLine).toContain('"Created, ""fast"""');
        expect(eventLine?.endsWith(',1000000')).toBe(true);
    });

    it('(11) validation rejects inconsistent reports fail-closed', () => {
        const mutate = (change: (report: Mutable<PaperPortfolioReport>) => void): (() => void) => {
            const report = cloneReport(buyFillReport());
            change(report);
            return (): void => {
                validatePaperPortfolioReport(report);
            };
        };
        expect(
            mutate((report) => {
                (report as { currency: string }).currency = 'USD';
            }),
        ).toThrow(/INR only/i);
        expect(
            mutate((report) => {
                report.portfolioValueMinorUnits += 1;
            }),
        ).toThrow(/total return/i);
        // Breaking realised P&L alone trips the P&L identity (total return is untouched).
        expect(
            mutate((report) => {
                report.realizedPnlMinorUnits += 1;
            }),
        ).toThrow(/does not equal realised P&L/i);
        expect(
            mutate((report) => {
                report.cashMinorUnits += 1;
            }),
        ).toThrow(/cash plus positions value/i);
        expect(
            mutate((report) => {
                report.totalCostsMinorUnits += 1;
            }),
        ).toThrow(/total costs/i);
        expect(
            mutate((report) => {
                report.orders.push(structuredClone(must(report.orders[0], 'first order')));
            }),
        ).toThrow(/duplicate order id/i);
        expect(
            mutate((report) => {
                must(report.fills[0], 'first fill').orderId = 'paper-order-99';
            }),
        ).toThrow(/unknown order/i);
        expect(
            mutate((report) => {
                report.volatility = 0.5;
            }),
        ).toThrow(/both available and unavailable/i);
        expect(
            mutate((report) => {
                report.volatilityUnavailableReason = null;
            }),
        ).toThrow(/no unavailable reason/i);
        expect(
            mutate((report) => {
                (report as { asOf: string }).asOf = '2026-01-02 10:05:00';
            }),
        ).toThrow(/canonical UTC ISO-8601/i);
        expect(
            mutate((report) => {
                report.cashMinorUnits = -1;
            }),
        ).toThrow(/must not be negative/i);
        expect(
            mutate((report) => {
                (report as Record<string, unknown>)['realLedger'] = { accountId: 'real-1' };
            }),
        ).toThrow(/unknown field 'realLedger'/i);
        expect(
            mutate((report) => {
                report.limitations = [];
            }),
        ).toThrow(/non-empty array/i);
        expect(
            mutate((report) => {
                report.openOrderIds = [];
                must(report.orders[0], 'first order').status = 'open';
            }),
        ).toThrow(/status is open but filledQuantity/i);
        // A genuinely open order missing from openOrderIds is rejected.
        const pending = ((): PaperPortfolioReport => {
            const portfolio = createPaperPortfolio(paperConfig());
            portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: DEC1,
            });
            portfolio.advanceTo(DEC1);
            return portfolio.getReport();
        })();
        const missingOpen = cloneReport(pending);
        missingOpen.openOrderIds = [];
        expect((): void => {
            validatePaperPortfolioReport(missingOpen);
        }).toThrow(/missing from openOrderIds/i);
        expect(
            mutate((report) => {
                must(report.orders[0], 'first order').grossMinorUnits += 1;
            }),
        ).toThrow(/gross/i);
        expect(
            mutate((report) => {
                must(report.events[1], 'second event').sequence = 99;
            }),
        ).toThrow(/contiguously from 0/i);
        expect((): void => {
            validatePaperPortfolioReport(null);
        }).toThrow(/must be an object/i);
        expect((): void => {
            validatePaperPortfolioReport('paper-1');
        }).toThrow(/must be an object/i);
    });

    it('(12) rendering is deterministic and does not mutate the report', () => {
        const report = buyFillReport();
        deepFreeze(report);
        expect(renderPaperReportHtml(report)).toBe(renderPaperReportHtml(report));
        expect(renderPaperReportCsv(report)).toBe(renderPaperReportCsv(report));
        // The frozen report still validates: rendering reads only.
        expect((): void => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(13) both renderers reject an invalid report instead of rendering wrong numbers', () => {
        const report = cloneReport(buyFillReport());
        report.portfolioValueMinorUnits += 100;
        expect(() => renderPaperReportHtml(report)).toThrow(/total return/i);
        expect(() => renderPaperReportCsv(report)).toThrow(/total return/i);
    });

    it('(14) CSV drawdown rows carry peak, trough and recovery timestamps', () => {
        // Buy 10 at D1, sell 10 at D3: path 1000000, 1010000, 990000, 990000.
        // Peak DEC2 (1010000), trough DEC3 (990000), no recovery.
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
        const csv = renderPaperReportCsv(portfolio.getReport());
        expect(csv).toContain(`"Drawdown peak at","${DEC2}",`);
        expect(csv).toContain(`"Drawdown trough at","${DEC3}",`);
        expect(csv).toContain('"Drawdown recovery at","","No recovery yet"');
        const html = renderPaperReportHtml(portfolio.getReport());
        expect(html).toContain('-1.98%');
    });

    it('(15) XIRR from the paper portfolio is validated and rendered in both exports', () => {
        // Regression: the dashboard paper-portfolio work added xirr /
        // xirrUnavailableReason to PaperPortfolioReport; the validator
        // must accept the pair and both renderers must show it.
        const report = cloneReport(buyFillReport());
        report.xirr = 0.05;
        report.xirrUnavailableReason = null;
        expect((): void => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
        expect(renderPaperReportHtml(report)).toContain('XIRR');
        expect(renderPaperReportHtml(report)).toContain('5.00%');
        expect(renderPaperReportCsv(report)).toContain('"XIRR",0.05,""');
    });

    it('(16) an XIRR value/reason pair rejects fail-closed', () => {
        const withReason = cloneReport(buyFillReport());
        withReason.xirr = 0.05;
        withReason.xirrUnavailableReason = 'No decision has been settled yet.';
        expect((): void => {
            validatePaperPortfolioReport(withReason);
        }).toThrow(/both available and unavailable/i);
        const withoutReason = cloneReport(buyFillReport());
        withoutReason.xirr = null;
        withoutReason.xirrUnavailableReason = null;
        expect((): void => {
            validatePaperPortfolioReport(withoutReason);
        }).toThrow(/no unavailable reason/i);
    });
    it('(17) ruling 1A: hybrid valuation labelled, cash disclosed, never a verified price', () => {
        const report = buyFillReport();
        // Cash 900000 + holdings 10 x 11000 = 110000 -> total 1010000.
        expect(report.holdingsValueMinorUnits).toBe(110_000);
        expect(report.valuationBreakdown.methodology).toBe(
            'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        );
        expect(report.valuationBreakdown.cashMinorUnits).toBe(900_000);
        expect(report.valuationBreakdown.holdingsValueMinorUnits).toBe(110_000);
        expect(report.valuationBreakdown.totalValueMinorUnits).toBe(1_010_000);
        expect(report.valuationBreakdown.isVerifiedMarketPrice).toBe(false);
        expect(report.valuationBreakdown.holdingsValuedAtLatestVisibleCloseInstrumentIds).toEqual([
            'instrument-1',
        ]);
        const html = renderPaperReportHtml(report);
        expect(html).toContain('hybrid cash-adjusted, not a verified market price');
        expect(html).toContain(
            'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        );
        expect(html).toMatch(/not a verified market price/i);
        const csv = renderPaperReportCsv(report);
        expect(csv).toContain('"Valuation methodology"');
        expect(csv).toContain('"Is verified market price","no"');
        // A breakdown claiming a verified market price is rejected.
        const tampered = cloneReport(report);
        (tampered.valuationBreakdown as { isVerifiedMarketPrice: boolean }).isVerifiedMarketPrice =
            true;
        expect((): void => {
            validatePaperPortfolioReport(tampered);
        }).toThrow(/not a verified market price/i);
        const relabelled = cloneReport(report);
        (relabelled.valuationBreakdown as { methodology: string }).methodology =
            'verified-market-price';
        expect((): void => {
            validatePaperPortfolioReport(relabelled);
        }).toThrow(/must not be relabelled/i);
        // Legacy report without the breakdown still renders labelled,
        // with cash/holdings derived from its own figures.
        const legacy = cloneReport(report) as unknown as Record<string, unknown>;
        delete legacy['valuationBreakdown'];
        delete legacy['holdingsValueMinorUnits'];
        const legacyHtml = renderPaperReportHtml(legacy as never);
        expect(legacyHtml).toContain('hybrid cash-adjusted, not a verified market price');
        expect(legacyHtml).toContain('INR 9,000.00');
        expect(legacyHtml).toContain('INR 1,100.00');
    });
});
