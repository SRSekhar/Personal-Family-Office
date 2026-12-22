import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
    CorporateActionEvidence,
} from '../src/contracts.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { CorporateActionAdjustmentPolicies } from '../src/corporate-action-adjustments.js';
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
import { buildCashAdjustedValuationBreakdown } from '../src/terminal-valuation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Same four-day synthetic series as paper-portfolio.test.ts (closes
// 100, 110, 90, 120), with corporate-action evidence added: a
// dividend of INR 5.00 per share effective 2026-01-03 and, for the
// split tests, a 2-for-1 split effective the same day. A decision at
// 10:05 on day N fills at the NEXT session's open (00:00 on day N+1);
// a dividend is credited at the first decision where it is visible
// and effective (DEC3 here), on the shares held at that decision.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN2 = '2026-01-02T00:00:00.000Z';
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
        corporateActionPolicy: 'exclude-affected-periods',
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

function dividendEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-2',
        eventId: 'ca-dividend-1',
        instrumentId: 'instrument-1',
        type: 'dividend',
        effectiveAt: '2026-01-03T00:00:00.000Z',
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        amountPerShareMinorUnits: 500,
        ...overrides,
    };
}

function splitEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-1',
        eventId: 'ca-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: '2026-01-03T00:00:00.000Z',
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        factor: 2,
        ...overrides,
    };
}

function paperConfig(
    overrides: {
        runConfiguration?: BacktestRunConfiguration;
        corporateActions?: readonly CorporateActionEvidence[];
        corporateActionAdjustments?: CorporateActionAdjustmentPolicies;
        tax?: PaperTransactionTaxConfiguration;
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
            corporateActions: overrides.corporateActions ?? [],
        },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: zeroAssumptions,
        taxConfiguration: overrides.tax ?? zeroTax,
        ...(overrides.corporateActionAdjustments !== undefined
            ? { corporateActionAdjustments: overrides.corporateActionAdjustments }
            : {}),
    };
}

/** Fail the test with a clear message when an expected element is absent. */
function must<T>(value: T | undefined | null, label: string): T {
    if (value === undefined || value === null) {
        throw new Error(`Test fixture is missing ${label}.`);
    }
    return value;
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

/** Buy 10 shares at DEC1 (fills OPEN2 at INR 100) and advance to the given time. */
function buyTen(portfolio: ReturnType<typeof createPaperPortfolio>): void {
    portfolio.placeOrder({
        instrumentId: 'instrument-1',
        side: 'buy',
        quantity: 10,
        placedAt: DEC1,
    });
}

describe('paper portfolio cash management and dividend income (cycle 4)', () => {
    it('(1) credits a CORP-008 dividend to cash, records the income event and the cash ledger, and holds the P&L identity', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        // Buy 10 at INR 100 (cash 900,000), then 10 x INR 5.00 = INR 50.00
        // credited at DEC3: cash 905,000; holding valued at the DEC3
        // close INR 90: value 90,000; portfolio 995,000.
        const report = portfolio.getReport();
        expect(report.cashMinorUnits).toBe(905_000);
        expect(report.portfolioValueMinorUnits).toBe(995_000);
        expect(report.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(report.totalInterestIncomeMinorUnits).toBe(0);
        expect(report.totalIncomeMinorUnits).toBe(5_000);
        // Identity: value - initial = realised + unrealised - fees - taxes + income.
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits +
                report.totalIncomeMinorUnits,
        );
        expect(report.unrealizedPnlMinorUnits).toBe(-10_000);
        expect(report.incomeEvents).toEqual([
            {
                eventId: 'ca-dividend-1',
                instrumentId: 'instrument-1',
                type: 'dividend',
                effectiveAt: '2026-01-03T00:00:00.000Z',
                appliedAt: DEC3,
                quantityShares: 10,
                amountPerShareMinorUnits: 500,
                amountMinorUnits: 5_000,
                cashAfterMinorUnits: 905_000,
            },
        ]);
        expect(report.incomeByInstrument).toEqual([
            {
                instrumentId: 'instrument-1',
                dividendIncomeMinorUnits: 5_000,
                interestIncomeMinorUnits: 0,
                totalIncomeMinorUnits: 5_000,
                dividendYieldOnCost: 0.05,
                dividendYieldOnCostUnavailableReason: null,
            },
        ]);
        expect(report.incomeYieldOnInitialCapital).toBeCloseTo(0.005, 10);
        expect(report.incomeYieldOnPortfolioValue).toBeCloseTo(5_000 / 995_000, 10);
        expect(report.incomeYieldOnPortfolioValueUnavailableReason).toBeNull();
        // Cash ledger: initial capital, the buy fill, the dividend credit.
        expect(report.cashMovements).toEqual([
            {
                sequence: 0,
                at: '2026-01-01T00:00:00.000Z',
                kind: 'initial-capital',
                amountMinorUnits: 1_000_000,
                cashMinorUnitsAfter: 1_000_000,
                orderId: null,
                incomeEventId: null,
                instrumentId: null,
                detail: 'Initial virtual capital 1000000 minor units (INR) funded at account creation.',
            },
            {
                sequence: 1,
                at: OPEN2,
                kind: 'fill',
                amountMinorUnits: -100_000,
                cashMinorUnitsAfter: 900_000,
                orderId: 'paper-order-1',
                incomeEventId: null,
                instrumentId: 'instrument-1',
                detail: 'Fill for order paper-order-1: buy 10 share(s) of instrument-1 at 10000 minor units; gross 100000, fees 0, tax 0, paper net cash -100000 minor units.',
            },
            {
                sequence: 2,
                at: DEC3,
                kind: 'dividend',
                amountMinorUnits: 5_000,
                cashMinorUnitsAfter: 905_000,
                orderId: null,
                incomeEventId: 'ca-dividend-1',
                instrumentId: 'instrument-1',
                detail: 'Dividend cash credit for instrument-1 (event ca-dividend-1, effective 2026-01-03T00:00:00.000Z): 10 share(s) x 500 minor units = 5000 minor units credited (CORP-008).',
            },
        ]);
        expect(
            report.cashMovements.reduce((sum, movement) => sum + movement.amountMinorUnits, 0),
        ).toBe(report.cashMinorUnits);
        // The dividend-credited history event carries the income fields.
        const dividendEvents = report.events.filter((event) => event.kind === 'dividend-credited');
        expect(dividendEvents).toHaveLength(1);
        expect(dividendEvents[0]?.sequence).toBe(3);
        expect(dividendEvents[0]?.at).toBe(DEC3);
        expect(dividendEvents[0]?.orderId).toBeNull();
        expect(dividendEvents[0]?.instrumentId).toBe('instrument-1');
        expect(dividendEvents[0]?.incomeMinorUnits).toBe(5_000);
        expect(dividendEvents[0]?.incomeQuantityShares).toBe(10);
        expect(dividendEvents[0]?.incomeEventId).toBe('ca-dividend-1');
        expect(dividendEvents[0]?.cashMinorUnitsAfter).toBe(905_000);
        // Paper cash reconciles to the simulator's own cash (no tax here).
        const direct = runSimulation({
            configuration: configuration(),
            context: {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [dividendEvent()],
            },
            decisionTimes: [DEC1, DEC2, DEC3],
            strategy: {
                ...configuration().strategy,
                evaluate: (view) =>
                    view.decisionAt === DEC1
                        ? [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
                        : [],
            },
            executionAssumptions: zeroAssumptions,
            corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
        });
        expect(direct.decisions[2]?.cashMinorUnits).toBe(905_000);
        expect(report.cashMinorUnits).toBe(direct.decisions[2]?.cashMinorUnits);
        // The full report validates and renders with income and cash sections.
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
        expect(renderPaperReportHtml(report)).toContain('ca-dividend-1');
        expect(renderPaperReportHtml(report)).toContain('Dividend income');
        expect(renderPaperReportCsv(report)).toContain('Cash movements');
        expect(renderPaperReportCsv(report)).toContain('ca-dividend-1');
    });

    it('(2) does not credit a dividend when the CORP-008 opt-in is disabled, and reports zero income with a reason', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({ corporateActions: [dividendEvent()] }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        const report = portfolio.getReport();
        expect(report.cashMinorUnits).toBe(900_000);
        expect(report.portfolioValueMinorUnits).toBe(990_000);
        expect(report.totalDividendIncomeMinorUnits).toBe(0);
        expect(report.totalInterestIncomeMinorUnits).toBe(0);
        expect(report.totalIncomeMinorUnits).toBe(0);
        expect(report.incomeEvents).toEqual([]);
        expect(report.incomeByInstrument).toEqual([]);
        expect(report.incomeYieldOnInitialCapital).toBe(0);
        expect(report.incomeYieldOnPortfolioValue).toBe(0);
        expect(report.cashMovements).toHaveLength(2);
        expect(report.events.some((event) => event.kind === 'dividend-credited')).toBe(false);
        expect(
            report.limitations.some((limitation) =>
                /dividend cash credit.*is disabled/i.test(limitation),
            ),
        ).toBe(true);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(3) names a dividend visible while no shares are held instead of reporting income for it', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        portfolio.advanceTo(DEC3);
        const report = portfolio.getReport();
        expect(report.cashMinorUnits).toBe(1_000_000);
        expect(report.totalDividendIncomeMinorUnits).toBe(0);
        expect(report.incomeEvents).toEqual([]);
        expect(report.cashMovements).toHaveLength(1);
        expect(
            report.limitations.some((limitation) =>
                /ca-dividend-1.*no shares were held/i.test(limitation),
            ),
        ).toBe(true);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(4) requires the yield on cost to be unavailable once the dividend-paying position is sold out', () => {
        // The simulator excludes an instrument from orders once its
        // dividend is effective (exclude-affected-periods), so a
        // producer-made sold-out dividend position is unreachable in
        // one run; the sold-out shape is therefore built by extending
        // a real credited report with a consistent sell (order, fill
        // and cash movement) and clearing the position, exactly as a
        // later simulator change would produce it. The validator must
        // reject a yield on cost in that shape, and accept the same
        // report when the yield is unavailable with a reason.
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        const soldOut = cloneReport(portfolio.getReport());
        soldOut.orders.push({
            id: 'paper-order-2',
            instrumentId: 'instrument-1',
            side: 'sell',
            requestedQuantity: 10,
            placedAt: DEC3,
            status: 'filled',
            cancelledAt: null,
            filledQuantity: 10,
            shortfallQuantity: 0,
            shortfallReasons: [],
            executionAt: '2026-01-04T00:00:00.000Z',
            executedPriceMinorUnits: 9_000,
            grossMinorUnits: 90_000,
            fixedFeeMinorUnits: 0,
            proportionalCommissionMinorUnits: 0,
            slippageMinorUnits: 0,
            taxMinorUnits: 0,
            netCashMinorUnits: 90_000,
            paperNetCashMinorUnits: 90_000,
        });
        soldOut.fills.push({
            orderId: 'paper-order-2',
            instrumentId: 'instrument-1',
            side: 'sell',
            filledQuantity: 10,
            executionAt: '2026-01-04T00:00:00.000Z',
            executedPriceMinorUnits: 9_000,
            grossMinorUnits: 90_000,
            fixedFeeMinorUnits: 0,
            proportionalCommissionMinorUnits: 0,
            slippageMinorUnits: 0,
            taxMinorUnits: 0,
            paperNetCashMinorUnits: 90_000,
        });
        soldOut.cashMovements.push({
            sequence: 3,
            at: '2026-01-04T00:00:00.000Z',
            kind: 'fill',
            amountMinorUnits: 90_000,
            cashMinorUnitsAfter: 995_000,
            orderId: 'paper-order-2',
            incomeEventId: null,
            instrumentId: 'instrument-1',
            detail: 'Fill for order paper-order-2: sell 10 share(s) of instrument-1 at 9000 minor units; gross 90000, fees 0, tax 0, paper net cash 90000 minor units.',
        });
        soldOut.positions = [];
        soldOut.cashMinorUnits = 995_000;
        soldOut.holdingsValueMinorUnits = 0;
        soldOut.portfolioValueMinorUnits = 995_000;
        soldOut.valuationBreakdown = buildCashAdjustedValuationBreakdown({
            totalValueMinorUnits: 995_000,
            cashMinorUnits: 995_000,
            holdingsValueMinorUnits: 0,
        });
        soldOut.realizedPnlMinorUnits = -10_000;
        soldOut.unrealizedPnlMinorUnits = 0;
        soldOut.totalReturn = -0.005;
        soldOut.asOf = DEC4;
        soldOut.events.push({
            sequence: 4,
            kind: 'order-filled',
            at: '2026-01-04T00:00:00.000Z',
            paperAccountId: 'paper-1',
            orderId: 'paper-order-2',
            instrumentId: 'instrument-1',
            detail: 'Order paper-order-2 filled: 10 of 10 share(s) of instrument-1 at 9000 minor units at 2026-01-04T00:00:00.000Z; gross 90000, fees 0, tax 0, shortfall 0 (none).',
            filledQuantity: 10,
            executedPriceMinorUnits: 9_000,
            grossMinorUnits: 90_000,
            feesMinorUnits: 0,
            taxMinorUnits: 0,
            cashMinorUnitsAfter: 995_000,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
        // A yield on cost with no current position is rejected...
        expect(() => {
            validatePaperPortfolioReport(soldOut);
        }).toThrow(/no current position|yield is unavailable when the cost basis is zero/i);
        // ...and the same report validates when the yield is
        // unavailable with a reason, with the credited income kept.
        const firstInstrumentIncome = must(
            soldOut.incomeByInstrument[0],
            'first instrument income',
        );
        firstInstrumentIncome.dividendYieldOnCost = null;
        firstInstrumentIncome.dividendYieldOnCostUnavailableReason =
            'No current position in instrument-1 (cost basis is zero at the report time), so the dividend yield on cost is unavailable; the 5000 minor units of dividend income already credited are still reported above.';
        expect(soldOut.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(() => {
            validatePaperPortfolioReport(soldOut);
        }).not.toThrow();
    });

    it('(5) reconciles cash with a transaction tax: paper cash is simulator cash minus the tax, identity holds with income', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
                tax: {
                    buyBasisPoints: 100,
                    sellBasisPoints: 0,
                    description:
                        'Synthetic test tax: 100 bps on buys, zero on sells; no capital-gains tax modelled.',
                },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        // Buy gross 100,000 at 100 bps = 1,000 tax: cash 899,000 after
        // the fill, then +5,000 dividend = 904,000; value 994,000.
        const report = portfolio.getReport();
        expect(report.totalTaxesMinorUnits).toBe(1_000);
        expect(report.cashMinorUnits).toBe(904_000);
        expect(report.portfolioValueMinorUnits).toBe(994_000);
        expect(report.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits +
                report.totalIncomeMinorUnits,
        );
        const fillMovement = report.cashMovements.find((movement) => movement.kind === 'fill');
        expect(fillMovement?.amountMinorUnits).toBe(-101_000);
        expect(fillMovement?.cashMinorUnitsAfter).toBe(899_000);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(6) aggregates two dividends on one instrument into one per-instrument row and cumulative yields', () => {
        const secondDividend = dividendEvent({
            id: 'evt-ca-3',
            eventId: 'ca-dividend-2',
            effectiveAt: '2026-01-04T00:00:00.000Z',
            availableAt: '2026-01-03T00:00:00.000Z',
            recordedAt: '2026-01-03T00:00:00.000Z',
            amountPerShareMinorUnits: 200,
        });
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent(), secondDividend],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC4);
        // 5,000 at DEC3 + 2,000 at DEC4 = 7,000; cash 907,000; holding
        // valued at the DEC4 close INR 120: value 120,000; total 1,027,000.
        const report = portfolio.getReport();
        expect(report.incomeEvents).toHaveLength(2);
        expect(report.incomeEvents.map((income) => income.eventId)).toEqual([
            'ca-dividend-1',
            'ca-dividend-2',
        ]);
        expect(report.incomeEvents[1]?.amountMinorUnits).toBe(2_000);
        expect(report.incomeEvents[1]?.appliedAt).toBe(DEC4);
        expect(report.totalDividendIncomeMinorUnits).toBe(7_000);
        expect(report.cashMinorUnits).toBe(907_000);
        expect(report.portfolioValueMinorUnits).toBe(1_027_000);
        expect(report.incomeByInstrument).toEqual([
            {
                instrumentId: 'instrument-1',
                dividendIncomeMinorUnits: 7_000,
                interestIncomeMinorUnits: 0,
                totalIncomeMinorUnits: 7_000,
                dividendYieldOnCost: 0.07,
                dividendYieldOnCostUnavailableReason: null,
            },
        ]);
        expect(report.incomeYieldOnInitialCapital).toBeCloseTo(0.007, 10);
        expect(
            report.cashMovements.filter((movement) => movement.kind === 'dividend'),
        ).toHaveLength(2);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(7) emits each dividend-credited event once across advances and keeps the ledger stable', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        portfolio.advanceTo(DEC4);
        const report = portfolio.getReport();
        expect(report.incomeEvents).toHaveLength(1);
        expect(report.events.filter((event) => event.kind === 'dividend-credited')).toHaveLength(1);
        expect(report.cashMovements).toHaveLength(3);
        expect(report.cashMinorUnits).toBe(905_000);
        expect(report.portfolioValueMinorUnits).toBe(1_025_000);
        expect(portfolio.getIncomeEvents()).toHaveLength(1);
        expect(portfolio.getCashMovements()).toHaveLength(3);
        expect(Object.isFrozen(portfolio.getIncomeEvents()[0])).toBe(true);
        expect(Object.isFrozen(portfolio.getCashMovements()[0])).toBe(true);
        expect(() => {
            validatePaperPortfolioReport(report);
        }).not.toThrow();
    });

    it('(8) rejects unknown adjustment fields and an opt-in under reject-any-action at creation', () => {
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    corporateActions: [dividendEvent()],
                    corporateActionAdjustments: {
                        dividendCashCredit: { enabled: true },
                        unknown: true,
                    } as unknown as CorporateActionAdjustmentPolicies,
                }),
            ),
        ).toThrow(/unknown field/i);
        expect(() =>
            createPaperPortfolio(
                paperConfig({
                    runConfiguration: configuration({ corporateActionPolicy: 'reject-any-action' }),
                    corporateActions: [dividendEvent()],
                    corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
                }),
            ),
        ).toThrow(/reject-any-action/i);
    });

    it('(9) fails a split restatement of a held position closed, and allows a split while nothing is held', () => {
        const held = createPaperPortfolio(
            paperConfig({
                corporateActions: [splitEvent()],
                corporateActionAdjustments: { splitRestatement: { enabled: true } },
            }),
        );
        buyTen(held);
        expect(() => held.advanceTo(DEC3)).toThrow(/split restatement/i);
        // Nothing held: the restatement is a no-op and the advance succeeds.
        const empty = createPaperPortfolio(
            paperConfig({
                corporateActions: [splitEvent()],
                corporateActionAdjustments: { splitRestatement: { enabled: true } },
            }),
        );
        expect(() => empty.advanceTo(DEC3)).not.toThrow();
        expect(empty.getSnapshot().cashMinorUnits).toBe(1_000_000);
    });

    it('(10) rejects tampered income and cash-ledger figures fail-closed in the report validator', () => {
        const portfolio = createPaperPortfolio(
            paperConfig({
                corporateActions: [dividendEvent()],
                corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
            }),
        );
        buyTen(portfolio);
        portfolio.advanceTo(DEC3);
        const tamper = (mutate: (report: Mutable<PaperPortfolioReport>) => void): void => {
            const report = cloneReport(portfolio.getReport());
            mutate(report);
            expect(() => {
                validatePaperPortfolioReport(report);
            }).toThrow();
        };
        tamper((report) => {
            must(report.cashMovements[2], 'third cash movement').amountMinorUnits += 1;
        });
        tamper((report) => {
            report.totalDividendIncomeMinorUnits = 4_999;
        });
        tamper((report) => {
            must(report.incomeEvents[0], 'first income event').amountMinorUnits = 4_999;
        });
        tamper((report) => {
            report.incomeYieldOnInitialCapital = 0.006;
        });
        tamper((report) => {
            must(report.incomeByInstrument[0], 'first instrument income').dividendYieldOnCost =
                0.06;
        });
        tamper((report) => {
            report.events = report.events.filter((event) => event.kind !== 'dividend-credited');
        });
        tamper((report) => {
            report.cashMovements = report.cashMovements.slice(0, 2);
        });
    });
});
