import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { SimulationMetrics, SimulationRunResult } from '../src/simulation.js';
import type { RunComparisonRow } from '../src/run-comparison.js';
import { compareRuns } from '../src/run-comparison.js';
import { buildCashAdjustedValuationBreakdown } from '../src/terminal-valuation.js';

// Synthetic fixtures only: comparison inputs are hand-built run
// results with hand-chosen metric values, so every delta below is
// hand-computed.
const digest = 'a'.repeat(64);

function metrics(overrides: Partial<SimulationMetrics> = {}): SimulationMetrics {
    return {
        initialCapitalMinorUnits: 1_000_000,
        finalPortfolioValueMinorUnits: 1_100_000,
        finalCashMinorUnits: 1_100_000,
        finalHoldingsValueMinorUnits: 0,
        terminalValuation: buildCashAdjustedValuationBreakdown({
            totalValueMinorUnits: 1_100_000,
            cashMinorUnits: 1_100_000,
            holdingsValueMinorUnits: 0,
        }),
        totalReturn: 0.1,
        totalReturnUnavailableReason: null,
        totalCostsMinorUnits: 5000,
        totalSlippageMinorUnits: 200,
        maxDrawdown: -0.05,
        maxDrawdownUnavailableReason: null,
        drawdownPeakAt: null,
        drawdownTroughAt: null,
        drawdownRecoveryAt: null,
        xirr: 0.09,
        xirrUnavailableReason: null,
        cagr: 0.08,
        cagrUnavailableReason: null,
        winRate: 0.6,
        winRateUnavailableReason: null,
        tradeStatistics: {
            closedTradeCount: 5,
            winningTradeCount: 3,
            losingTradeCount: 2,
            breakevenTradeCount: 0,
            winRate: 0.6,
            winRateUnavailableReason: null,
            totalRealizedMinorUnits: 20_000,
            grossWinningMinorUnits: 30_000,
            grossLosingMinorUnits: -10_000,
            profitFactor: 3,
            profitFactorUnavailableReason: null,
            averageWinMinorUnits: 10_000,
            averageWinMinorUnitsUnavailableReason: null,
            averageLossMinorUnits: -5000,
            averageLossMinorUnitsUnavailableReason: null,
            largestWinMinorUnits: 15_000,
            largestWinMinorUnitsUnavailableReason: null,
            largestLossMinorUnits: -8000,
            largestLossMinorUnitsUnavailableReason: null,
            expectancyMinorUnits: 4000,
            expectancyMinorUnitsUnavailableReason: null,
            payoffRatio: 2,
            payoffRatioUnavailableReason: null,
            maxConsecutiveWinningTrades: 2,
            maxConsecutiveLosingTrades: 1,
            openTradeCount: 0,
            openPositionValueMinorUnits: 0,
            unmatchedSellQuantity: 0,
            openCostBasisMinorUnits: 0,
            unrealizedMinorUnits: 0,
            totalDividendCreditMinorUnits: 0,
        },
        averageExposure: 0.8,
        averageExposureUnavailableReason: null,
        maxExposure: 0.95,
        maxExposureUnavailableReason: null,
        timeInMarket: 0.9,
        timeInMarketUnavailableReason: null,
        volatility: 0.12,
        volatilityUnavailableReason: null,
        sharpeRatio: 1.2,
        sharpeRatioUnavailableReason: null,
        sortinoRatio: 1.5,
        sortinoRatioUnavailableReason: null,
        turnover: 1.5,
        turnoverUnavailableReason: null,
        benchmarkTotalReturn: 0.06,
        benchmarkTotalReturnUnavailableReason: null,
        alphaVsBenchmark: 0.04,
        alphaVsBenchmarkUnavailableReason: null,
        trackingError: 0.03,
        trackingErrorUnavailableReason: null,
        informationRatio: 1.33,
        informationRatioUnavailableReason: null,
        metricsConfiguration: {
            requestedMetrics: [],
            tradingDaysPerYear: null,
            riskFreeRate: null,
            minimumAcceptableReturn: null,
            benchmark: null,
        },
        ...overrides,
    };
}

function fakeRun(overrides: {
    runId?: string;
    configurationId?: string;
    strategyId?: string;
    strategyVersion?: string;
    currency?: Currency;
    metrics?: SimulationMetrics;
    datasetDigest?: string;
}): SimulationRunResult {
    return {
        runId: overrides.runId ?? 'run-a',
        engineVersion: 'simulation-v2-next-bar-open',
        executionTiming: 'next-bar-open',
        executionTimingLimitation: 'Synthetic fixture limitation.',
        strategy: {
            id: overrides.strategyId ?? 'strategy-1',
            version: overrides.strategyVersion ?? '1.0.0',
            implementationDigest: digest,
            parametersDigest: digest,
        },
        configurationId: overrides.configurationId ?? 'config-a',
        currency: overrides.currency ?? Currency.INR,
        recordedAtCutoff: '2026-01-10T00:00:00.000Z',
        datasetVersions: [
            {
                id: 'dataset-1',
                version: 1,
                contentDigest: overrides.datasetDigest ?? digest,
                instrumentId: 'instrument-1',
            },
        ],
        universe: { id: 'universe-1', version: 1 },
        calendar: { id: 'calendar-1', version: 1 },
        executionAssumptions: {
            fixedFeeMinorUnits: 0,
            proportionalCommissionBasisPoints: 0,
            slippageBasisPoints: 0,
            partialFillPolicy: 'partial-fill',
            maxVolumeParticipation: 1,
            insufficientVolumePolicy: 'partial-fill',
        },
        corporateActionPolicy: 'reject-any-action',
        corporateActionLimitation: 'Synthetic fixture limitation.',
        corporateActionAdjustments: {
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false,
        },
        corporateActionAdjustmentLimitation: 'Synthetic fixture limitation.',
        corporateActionAdjustmentsApplied: [],
        corporateActionEvents: [],
        quantityPolicies: {
            lotSizeRules: [],
            tickSizeRules: [],
            fractionalSharesEnabled: false,
            fractionalMaxDecimalPlaces: null,
            shortPositionsMode: 'rejected',
        },
        quantityPolicyLimitation: 'Synthetic fixture limitation.',
        survivorshipBiasStatement: 'Synthetic fixture statement.',
        decisions: [],
        metrics: overrides.metrics ?? metrics(),
        limitations: [],
        disclosures: [],
    };
}

function row(comparison: ReturnType<typeof compareRuns>, metric: string): RunComparisonRow {
    const found = comparison.rows.find((candidate) => candidate.metric === metric);
    if (found === undefined) {
        throw new Error(`Missing comparison row ${metric}`);
    }
    return found;
}

describe('run comparison', () => {
    it('reports per-metric values and deltas against the first run', () => {
        const runA = fakeRun({ runId: 'run-a' });
        const runB = fakeRun({
            runId: 'run-b',
            configurationId: 'config-b',
            metrics: metrics({
                totalReturn: 0.05,
                cagr: 0.04,
                xirr: 0.05,
                maxDrawdown: -0.08,
                sharpeRatio: 0.9,
                winRate: 0.4,
                alphaVsBenchmark: 0.01,
                totalCostsMinorUnits: 8000,
                tradeStatistics: {
                    closedTradeCount: 4,
                    winningTradeCount: 2,
                    losingTradeCount: 2,
                    breakevenTradeCount: 0,
                    winRate: 0.5,
                    winRateUnavailableReason: null,
                    totalRealizedMinorUnits: 5000,
                    grossWinningMinorUnits: 12_000,
                    grossLosingMinorUnits: -7000,
                    profitFactor: 12_000 / 7000,
                    profitFactorUnavailableReason: null,
                    averageWinMinorUnits: 6000,
                    averageWinMinorUnitsUnavailableReason: null,
                    averageLossMinorUnits: -3500,
                    averageLossMinorUnitsUnavailableReason: null,
                    largestWinMinorUnits: 8000,
                    largestWinMinorUnitsUnavailableReason: null,
                    largestLossMinorUnits: -5000,
                    largestLossMinorUnitsUnavailableReason: null,
                    expectancyMinorUnits: 1250,
                    expectancyMinorUnitsUnavailableReason: null,
                    payoffRatio: 6000 / 3500,
                    payoffRatioUnavailableReason: null,
                    maxConsecutiveWinningTrades: 1,
                    maxConsecutiveLosingTrades: 1,
                    openTradeCount: 1,
                    openPositionValueMinorUnits: 50_000,
                    unmatchedSellQuantity: 0,
                    openCostBasisMinorUnits: 40_000,
                    unrealizedMinorUnits: 10_000,
                    totalDividendCreditMinorUnits: 0,
                },
            }),
        });
        const comparison = compareRuns([runA, runB]);
        expect(comparison.runIds).toEqual(['run-a', 'run-b']);
        expect(comparison.currency).toBe(Currency.INR);
        // Hand-computed deltas (run B minus run A).
        expect(row(comparison, 'totalReturn').values).toEqual([0.1, 0.05]);
        expect(row(comparison, 'totalReturn').deltasVsFirst).toEqual([0, -0.05]);
        expect(row(comparison, 'cagr').deltasVsFirst).toEqual([0, -0.04]);
        expect(row(comparison, 'maxDrawdown').deltasVsFirst).toEqual([0, -0.03]);
        expect(row(comparison, 'maxDrawdown').higherIsBetter).toBe(true);
        expect(row(comparison, 'sharpeRatio').deltasVsFirst[1]).toBeCloseTo(-0.3, 10);
        expect(row(comparison, 'winRate').deltasVsFirst[1]).toBeCloseTo(-0.2, 10);
        expect(row(comparison, 'alphaVsBenchmark').deltasVsFirst).toEqual([0, -0.03]);
        expect(row(comparison, 'totalCostsMinorUnits').deltasVsFirst).toEqual([0, 3000]);
        expect(row(comparison, 'closedTradeCount').values).toEqual([5, 4]);
        expect(row(comparison, 'totalRealizedMinorUnits').deltasVsFirst).toEqual([0, -15_000]);
        // Turnover has no defined direction.
        expect(row(comparison, 'turnover').higherIsBetter).toBeNull();
    });

    it('warns when runs differ in strategy, dataset or configuration, without refusing', () => {
        const runA = fakeRun({ runId: 'run-a' });
        const runB = fakeRun({
            runId: 'run-b',
            configurationId: 'config-b',
            strategyId: 'strategy-2',
            datasetDigest: 'b'.repeat(64),
        });
        const comparison = compareRuns([runA, runB]);
        expect(comparison.warnings.some((warning) => /different strategies/i.test(warning))).toBe(
            true,
        );
        expect(
            comparison.warnings.some((warning) => /different dataset versions/i.test(warning)),
        ).toBe(true);
        expect(
            comparison.warnings.some((warning) => /different run configurations/i.test(warning)),
        ).toBe(true);
    });

    it('carries unavailable reasons through instead of inventing values', () => {
        const runA = fakeRun({ runId: 'run-a' });
        const runB = fakeRun({
            runId: 'run-b',
            metrics: metrics({
                sharpeRatio: null,
                sharpeRatioUnavailableReason: 'No risk-free rate was supplied.',
            }),
        });
        const comparison = compareRuns([runA, runB]);
        expect(row(comparison, 'sharpeRatio').values).toEqual([1.2, null]);
        expect(row(comparison, 'sharpeRatio').unavailableReasons).toEqual([
            null,
            'No risk-free rate was supplied.',
        ]);
        expect(row(comparison, 'sharpeRatio').deltasVsFirst).toEqual([0, null]);
    });

    it('refuses fewer than two runs and runs in different currencies', () => {
        expect(() => compareRuns([fakeRun({})])).toThrow(/at least two runs/i);
        expect(() => compareRuns([fakeRun({}), fakeRun({ currency: Currency.USD })])).toThrow(
            /same currency/i,
        );
    });
});

describe('run comparison audit probes', () => {
    it('signed drawdown: higher (closer to zero) is better', () => {
        const comparison = compareRuns([
            fakeRun({ metrics: metrics({ maxDrawdown: -0.2 }) }),
            fakeRun({ runId: 'run-b', configurationId: 'config-b', metrics: metrics({ maxDrawdown: -0.05 }) }),
        ]);
        const drawdown = comparison.rows.find((r) => r.metric === 'maxDrawdown');
        expect(drawdown?.higherIsBetter).toBe(true);
        expect(drawdown?.deltasVsFirst[1]).toBeCloseTo(0.15);
    });

    it('non-finite metric values are unavailable, never NaN deltas', () => {
        const comparison = compareRuns([
            fakeRun({}),
            fakeRun({ runId: 'run-b', configurationId: 'config-b', metrics: metrics({ cagr: Number.NaN }) }),
        ]);
        const cagr = comparison.rows.find((r) => r.metric === 'cagr');
        expect(cagr?.values[1]).toBeNull();
        expect(cagr?.deltasVsFirst[1]).toBeNull();
        expect(cagr?.unavailableReasons[1]).toMatch(/non-finite/i);
    });

    it('warns when initial capital differs (deltas are not like-for-like)', () => {
        const comparison = compareRuns([
            fakeRun({}),
            fakeRun({ runId: 'run-b', configurationId: 'config-b',
                metrics: metrics({ initialCapitalMinorUnits: 2_000_000 }) }),
        ]);
        expect(comparison.warnings.join(' ')).toMatch(/initial capital/i);
    });
});
