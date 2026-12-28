import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
} from '../src/contracts.js';
import { BacktestRunStore, canonicalizeJsonValue } from '../src/run-storage.js';
import type { SimulationMetrics, SimulationRunResult } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    compileStrategyDefinition,
    strategyDescriptorForDefinition,
} from '../src/strategy-definition.js';
import { StrategyRegistry } from '../src/strategy-registry.js';
import type { StrategyRunManifest } from '../src/strategy-run-manifest.js';
import {
    compareStoredStrategyVersionRuns,
    compareStrategyVersionRuns,
    createStrategyRunManifest,
    createStrategyRunManifestForStoredRun,
    deserializeStrategyRunManifest,
    serializeStrategyRunManifest,
    verifyStrategyRunManifest,
    verifyStrategyRunManifestMatchesRun,
} from '../src/strategy-run-manifest.js';
import { buildCashAdjustedValuationBreakdown } from '../src/terminal-valuation.js';

// Synthetic fixtures only; no live, paid or fabricated market data.
// Hand-built runs carry hand-chosen metrics; the stored-run test at
// the end uses genuine runSimulation() output over a synthetic
// four-bar dataset, stored through the real BacktestRunStore.
const CREATED_AT = '2026-12-28T10:00:00.000Z';
const DATASET_DIGEST_A = 'b'.repeat(64);
const DATASET_DIGEST_B = 'c'.repeat(64);

function definition(version: string, windowBars = 20): StrategyDefinition {
    return {
        id: 'momentum-example',
        version,
        interval: '1d',
        rules: [{ instrumentId: 'instrument-1', kind: 'close-above-moving-average', windowBars }],
        sizing: { mode: 'fixed-quantity', quantity: 10 },
        exitOnRuleFalse: 'sell-all',
    };
}

function registryWithTwoVersions(): {
    registry: StrategyRegistry;
    first: StrategyDefinition;
    second: StrategyDefinition;
} {
    const registry = new StrategyRegistry();
    const first = definition('1', 20);
    const second = definition('2', 30);
    const firstEntry = registry.register(first, { registeredAt: '2026-12-01T10:00:00.000Z' });
    registry.transition(firstEntry.digest, 'active', { at: '2026-12-02T10:00:00.000Z' });
    registry.register(second, {
        registeredAt: '2026-12-03T10:00:00.000Z',
        supersedesDigest: firstEntry.digest,
    });
    return { registry, first, second };
}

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

interface FakeRunOverrides {
    readonly runId?: string;
    readonly metrics?: SimulationMetrics;
    readonly datasetDigest?: string;
    readonly datasetVersions?: SimulationRunResult['datasetVersions'];
    readonly strategyVersion?: string;
    readonly implementationDigest?: string;
}

function fakeRun(def: StrategyDefinition, overrides: FakeRunOverrides = {}): SimulationRunResult {
    const descriptor = strategyDescriptorForDefinition(def);
    return {
        runId: overrides.runId ?? `run-v${def.version}`,
        engineVersion: 'simulation-v2-next-bar-open',
        executionTiming: 'next-bar-open',
        executionTimingLimitation: 'Synthetic fixture limitation.',
        strategy: {
            id: def.id,
            version: overrides.strategyVersion ?? def.version,
            implementationDigest: overrides.implementationDigest ?? descriptor.implementationDigest,
            parametersDigest: descriptor.parametersDigest,
        },
        configurationId: `config-v${def.version}`,
        currency: Currency.INR,
        recordedAtCutoff: '2026-01-10T00:00:00.000Z',
        datasetVersions: overrides.datasetVersions ?? [
            {
                id: 'dataset-2',
                version: 1,
                contentDigest: overrides.datasetDigest ?? DATASET_DIGEST_A,
                instrumentId: 'instrument-2',
            },
            {
                id: 'dataset-1',
                version: 3,
                contentDigest: overrides.datasetDigest ?? DATASET_DIGEST_A,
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

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('Expected a record in test fixture.');
    }
    return value as Record<string, unknown>;
}

/** A manifest document edited after creation, optionally with its digest recomputed. */
function tampered(
    manifest: StrategyRunManifest,
    mutate: (document: Record<string, unknown>) => void,
    recomputeDigest = false,
): Record<string, unknown> {
    const document = asRecord(JSON.parse(serializeStrategyRunManifest(manifest)) as unknown);
    mutate(document);
    if (recomputeDigest) {
        const { manifestDigest: _dropped, ...payload } = document;
        document['manifestDigest'] = createHash('sha256')
            .update(canonicalizeJsonValue(payload), 'utf8')
            .digest('hex');
    }
    return document;
}

describe('strategy run manifest creation', () => {
    it('links registry entry, parameters, datasets and metrics into one frozen digest', () => {
        const { registry, first } = registryWithTwoVersions();
        const run = fakeRun(first);
        const manifest = createStrategyRunManifest({ registry, run, createdAt: CREATED_AT });

        expect(manifest.format).toBe('strategy-run-manifest-v1');
        expect(manifest.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(manifest.strategy).toMatchObject({
            id: 'momentum-example',
            version: '1',
            registryDigest: strategyDescriptorForDefinition(first).parametersDigest,
            supersedesDigest: null,
            lifecycleAtCreation: 'active',
        });
        expect(manifest.parameters).toEqual(first);
        // Datasets are canonically sorted regardless of run order.
        expect(manifest.datasets.map((dataset) => dataset.id)).toEqual(['dataset-1', 'dataset-2']);
        expect(manifest.datasetDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(manifest.metrics).toMatchObject({
            totalReturn: 0.1,
            sharpeRatio: 1.2,
            closedTradeCount: 5,
            totalRealizedMinorUnits: 20_000,
            finalCashMinorUnits: 1_100_000,
        });
        expect(manifest.run).toMatchObject({
            runId: 'run-v1',
            decisionCount: 0,
            firstDecisionAt: null,
            runRecordDigest: null,
        });
        expect(Object.isFrozen(manifest)).toBe(true);
        expect(Object.isFrozen(manifest.parameters)).toBe(true);
        expect(Object.isFrozen(manifest.metrics)).toBe(true);

        // Dataset order in the run does not change the manifest.
        const reordered = fakeRun(first, {
            datasetVersions: [...run.datasetVersions].reverse(),
        });
        const again = createStrategyRunManifest({
            registry,
            run: reordered,
            createdAt: CREATED_AT,
        });
        expect(again.datasetDigest).toBe(manifest.datasetDigest);
        expect(again.manifestDigest).toBe(manifest.manifestDigest);
    });

    it('records supersedes chain and lifecycle at creation for a successor version', () => {
        const { registry, first, second } = registryWithTwoVersions();
        const manifest = createStrategyRunManifest({
            registry,
            run: fakeRun(second),
            createdAt: CREATED_AT,
        });
        expect(manifest.strategy.version).toBe('2');
        expect(manifest.strategy.supersedesDigest).toBe(
            strategyDescriptorForDefinition(first).parametersDigest,
        );
        expect(manifest.strategy.lifecycleAtCreation).toBe('draft');
    });

    it('refuses unregistered, mismatched or inconsistently-shaped runs', () => {
        const { registry, first } = registryWithTwoVersions();
        const emptyRegistry = new StrategyRegistry();
        expect(() =>
            createStrategyRunManifest({
                registry: emptyRegistry,
                run: fakeRun(first),
                createdAt: CREATED_AT,
            }),
        ).toThrow(/not registered/);
        expect(() =>
            createStrategyRunManifest({
                registry,
                run: fakeRun(first, { strategyVersion: '9' }),
                createdAt: CREATED_AT,
            }),
        ).toThrow(/does not match registered entry/);
        expect(() =>
            createStrategyRunManifest({
                registry,
                run: fakeRun(first, { implementationDigest: 'd'.repeat(64) }),
                createdAt: CREATED_AT,
            }),
        ).toThrow(/implementation digest does not match/);
        expect(() =>
            createStrategyRunManifest({
                registry,
                run: fakeRun(first, { datasetVersions: [] }),
                createdAt: CREATED_AT,
            }),
        ).toThrow(/non-empty array/);
        expect(() =>
            createStrategyRunManifest({
                registry,
                run: fakeRun(first, {
                    datasetVersions: [
                        {
                            id: 'dataset-1',
                            version: 1,
                            contentDigest: DATASET_DIGEST_A,
                            instrumentId: 'instrument-1',
                        },
                        {
                            id: 'dataset-1',
                            version: 1,
                            contentDigest: DATASET_DIGEST_B,
                            instrumentId: 'instrument-2',
                        },
                    ],
                }),
                createdAt: CREATED_AT,
            }),
        ).toThrow(/two different content digests/);
        expect(() =>
            createStrategyRunManifest({ registry, run: fakeRun(first), createdAt: '28 Dec 2026' }),
        ).toThrow(/canonical UTC/);
        expect(() =>
            createStrategyRunManifest({
                registry,
                run: fakeRun(first),
                createdAt: CREATED_AT,
                runRecordDigest: 'not-a-digest',
            }),
        ).toThrow(/SHA-256/);
    });

    it('refuses non-finite, double-reported or inconsistent metrics instead of sanitising them', () => {
        const { registry, first } = registryWithTwoVersions();
        const cases: ReadonlyArray<readonly [SimulationMetrics, RegExp]> = [
            [metrics({ sharpeRatio: Number.NaN }), /sharpeRatio/],
            [metrics({ sharpeRatioUnavailableReason: 'Also a reason.' }), /both a value and/],
            [metrics({ sharpeRatio: null }), /unavailable reason/],
            [metrics({ maxDrawdown: 0.05 }), /maxDrawdown/],
            [metrics({ finalCashMinorUnits: 1 }), /final cash plus final holdings/],
        ];
        for (const [badMetrics, pattern] of cases) {
            expect(() =>
                createStrategyRunManifest({
                    registry,
                    run: fakeRun(first, { metrics: badMetrics }),
                    createdAt: CREATED_AT,
                }),
            ).toThrow(pattern);
        }
        // Null with a reason is preserved, never invented.
        const manifest = createStrategyRunManifest({
            registry,
            run: fakeRun(first, {
                metrics: metrics({
                    sharpeRatio: null,
                    sharpeRatioUnavailableReason: 'No risk-free rate was supplied.',
                }),
            }),
            createdAt: CREATED_AT,
        });
        expect(manifest.metrics.sharpeRatio).toBeNull();
        expect(manifest.metrics.sharpeRatioUnavailableReason).toBe(
            'No risk-free rate was supplied.',
        );
    });
});

describe('strategy run manifest verification', () => {
    it('serialises deterministically and round-trips through the registry', () => {
        const { registry, first } = registryWithTwoVersions();
        const manifest = createStrategyRunManifest({
            registry,
            run: fakeRun(first),
            createdAt: CREATED_AT,
        });
        const serialized = serializeStrategyRunManifest(manifest, registry);
        expect(serializeStrategyRunManifest(manifest)).toBe(serialized);
        expect(deserializeStrategyRunManifest(serialized, registry)).toEqual(manifest);
        expect(verifyStrategyRunManifest(manifest, registry)).toEqual(manifest);
        // Retiring the version afterwards does not invalidate its manifest.
        registry.transition(manifest.strategy.registryDigest, 'retired', {
            at: '2026-12-29T10:00:00.000Z',
        });
        expect(deserializeStrategyRunManifest(serialized, registry)).toEqual(manifest);
    });

    it('rejects every edited field, unknown fields and malformed documents', () => {
        const { registry, first } = registryWithTwoVersions();
        const manifest = createStrategyRunManifest({
            registry,
            run: fakeRun(first),
            createdAt: CREATED_AT,
        });
        const edits: ReadonlyArray<(document: Record<string, unknown>) => void> = [
            (document): void => {
                asRecord(document['metrics'])['totalReturn'] = 0.99;
            },
            (document): void => {
                const rules = asRecord(document['parameters'])['rules'] as Array<
                    Record<string, unknown>
                >;
                const rule = rules[0];
                if (rule !== undefined) {
                    rule['windowBars'] = 21;
                }
            },
            (document): void => {
                const datasets = document['datasets'] as Array<Record<string, unknown>>;
                const dataset = datasets[0];
                if (dataset !== undefined) {
                    dataset['contentDigest'] = DATASET_DIGEST_B;
                }
            },
            (document): void => {
                asRecord(document['strategy'])['lifecycleAtCreation'] = 'retired';
            },
            (document): void => {
                document['datasetDigest'] = DATASET_DIGEST_B;
            },
            (document): void => {
                document['surprise'] = true;
            },
            (document): void => {
                delete document['metrics'];
            },
            (document): void => {
                document['format'] = 'strategy-run-manifest-v2';
            },
        ];
        for (const edit of edits) {
            expect(() => verifyStrategyRunManifest(tampered(manifest, edit), registry)).toThrow(
                RangeError,
            );
        }
        expect(() => deserializeStrategyRunManifest('not json')).toThrow(/not valid JSON/);
        expect(() => verifyStrategyRunManifest(manifest, new StrategyRegistry())).toThrow(
            /not in the supplied registry/,
        );
    });

    it('a recomputed digest does not defeat the registry or run cross-checks', () => {
        const { registry, first } = registryWithTwoVersions();
        const run = fakeRun(first);
        const manifest = createStrategyRunManifest({ registry, run, createdAt: CREATED_AT });

        // Altered metrics with a recomputed digest are self-consistent
        // (digest is tamper-evidence, not a signature) but no longer
        // describe the run, which is the anchor that matters.
        const alteredMetrics = tampered(
            manifest,
            (document) => {
                asRecord(document['metrics'])['totalReturn'] = 0.99;
            },
            true,
        );
        expect(() => verifyStrategyRunManifest(alteredMetrics, registry)).not.toThrow();
        expect(() =>
            verifyStrategyRunManifestMatchesRun(
                alteredMetrics as unknown as StrategyRunManifest,
                run,
                registry,
            ),
        ).toThrow(/metrics does not match the run/);

        // Altered parameters cannot hash to the registered digest.
        const alteredParameters = tampered(
            manifest,
            (document) => {
                const rules = asRecord(document['parameters'])['rules'] as Array<
                    Record<string, unknown>
                >;
                const rule = rules[0];
                if (rule !== undefined) {
                    rule['windowBars'] = 21;
                }
            },
            true,
        );
        expect(() => verifyStrategyRunManifest(alteredParameters, registry)).toThrow(
            /do not hash to/,
        );

        // A manifest for one run does not verify against another run.
        const otherRun = fakeRun(first, {
            runId: 'run-other',
            metrics: metrics({ totalReturn: 0.2 }),
        });
        expect(() => verifyStrategyRunManifestMatchesRun(manifest, otherRun, registry)).toThrow(
            /does not match the run/,
        );
        expect(verifyStrategyRunManifestMatchesRun(manifest, run, registry)).toEqual(manifest);
    });
});

describe('strategy version comparison', () => {
    function twoVersionPairs(): {
        registry: StrategyRegistry;
        pairs: Array<{ manifest: StrategyRunManifest; run: SimulationRunResult }>;
    } {
        const { registry, first, second } = registryWithTwoVersions();
        const runV1 = fakeRun(first);
        const runV2 = fakeRun(second, {
            metrics: metrics({
                totalReturn: 0.05,
                cagr: 0.04,
                sharpeRatio: 0.9,
                totalCostsMinorUnits: 8000,
            }),
        });
        return {
            registry,
            pairs: [
                {
                    manifest: createStrategyRunManifest({
                        registry,
                        run: runV1,
                        createdAt: CREATED_AT,
                    }),
                    run: runV1,
                },
                {
                    manifest: createStrategyRunManifest({
                        registry,
                        run: runV2,
                        createdAt: CREATED_AT,
                    }),
                    run: runV2,
                },
            ],
        };
    }

    it('compares versions via compareRuns and reports parameter differences', () => {
        const { registry, pairs } = twoVersionPairs();
        const result = compareStrategyVersionRuns({
            registry,
            pairs,
            requireSameDatasetDigest: true,
        });

        expect(result.strategyId).toBe('momentum-example');
        expect(result.versions.map((version) => version.version)).toEqual(['1', '2']);
        expect(result.versions[0]?.datasetDigest).toBe(result.versions[1]?.datasetDigest);
        expect(result.versions[1]?.supersedesDigest).toBe(result.versions[0]?.registryDigest);
        expect(result.versions.map((version) => version.currentLifecycle)).toEqual([
            'active',
            'draft',
        ]);
        // Only the rule window changed between versions.
        expect(result.parameterDifferences.map((difference) => difference.field)).toEqual([
            'rules',
        ]);
        expect(result.parameterDifferences[0]?.valuesByVersion).toEqual([
            {
                version: '1',
                value: [
                    {
                        instrumentId: 'instrument-1',
                        kind: 'close-above-moving-average',
                        windowBars: 20,
                    },
                ],
            },
            {
                version: '2',
                value: [
                    {
                        instrumentId: 'instrument-1',
                        kind: 'close-above-moving-average',
                        windowBars: 30,
                    },
                ],
            },
        ]);
        // Metric arithmetic is compareRuns': hand-computed deltas.
        const totalReturn = result.comparison.rows.find((row) => row.metric === 'totalReturn');
        expect(totalReturn?.values).toEqual([0.1, 0.05]);
        expect(totalReturn?.deltasVsFirst).toEqual([0, -0.05]);
        const costs = result.comparison.rows.find((row) => row.metric === 'totalCostsMinorUnits');
        expect(costs?.deltasVsFirst).toEqual([0, 3000]);
        // Draft successor is labelled historical, never authorised;
        // adjacent supersedes linkage and identical data warn about nothing.
        expect(result.warnings.join(' ')).toMatch(/currently draft/);
        expect(result.warnings.join(' ')).not.toMatch(/different dataset digests/);
        expect(result.warnings.join(' ')).not.toMatch(/not adjacent successors/);
        expect(Object.isFrozen(result)).toBe(true);
    });

    it('warns on different dataset digests and refuses when identical data is required', () => {
        const { registry, first, second } = registryWithTwoVersions();
        const runV1 = fakeRun(first);
        const runV2 = fakeRun(second, { datasetDigest: DATASET_DIGEST_B });
        const pairs = [
            {
                manifest: createStrategyRunManifest({
                    registry,
                    run: runV1,
                    createdAt: CREATED_AT,
                }),
                run: runV1,
            },
            {
                manifest: createStrategyRunManifest({
                    registry,
                    run: runV2,
                    createdAt: CREATED_AT,
                }),
                run: runV2,
            },
        ];
        const result = compareStrategyVersionRuns({ registry, pairs });
        expect(result.warnings.join(' ')).toMatch(/different dataset digests/);
        expect(() =>
            compareStrategyVersionRuns({ registry, pairs, requireSameDatasetDigest: true }),
        ).toThrow(/requireSameDatasetDigest/);
    });

    it('refuses same-version, cross-strategy, tampered and mismatched pairs', () => {
        const { registry, pairs } = twoVersionPairs();
        const firstPair = pairs[0];
        const secondPair = pairs[1];
        if (firstPair === undefined || secondPair === undefined) {
            throw new Error('Fixture pairs missing.');
        }
        expect(() => compareStrategyVersionRuns({ registry, pairs: [firstPair] })).toThrow(
            /at least two/,
        );
        expect(() =>
            compareStrategyVersionRuns({ registry, pairs: [firstPair, firstPair] }),
        ).toThrow(/distinct strategy versions/);
        expect(() =>
            compareStrategyVersionRuns({
                registry,
                pairs: [firstPair, { manifest: secondPair.manifest, run: firstPair.run }],
            }),
        ).toThrow(/does not match the run/);
        const tamperedManifest = tampered(secondPair.manifest, (document) => {
            asRecord(document['metrics'])['totalReturn'] = 0.99;
        }) as unknown as StrategyRunManifest;
        expect(() =>
            compareStrategyVersionRuns({
                registry,
                pairs: [firstPair, { manifest: tamperedManifest, run: secondPair.run }],
            }),
        ).toThrow(RangeError);

        const otherDefinition: StrategyDefinition = { ...definition('1'), id: 'other-strategy' };
        registry.register(otherDefinition, { registeredAt: '2026-12-04T10:00:00.000Z' });
        const otherRun = fakeRun(otherDefinition);
        expect(() =>
            compareStrategyVersionRuns({
                registry,
                pairs: [
                    firstPair,
                    {
                        manifest: createStrategyRunManifest({
                            registry,
                            run: otherRun,
                            createdAt: CREATED_AT,
                        }),
                        run: otherRun,
                    },
                ],
            }),
        ).toThrow(/same strategy id/);
    });
});

// --- Genuine stored-run integration -------------------------------------

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const SYNTHETIC_DIGEST = 'a'.repeat(64);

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

function syntheticDataset(): BacktestDataset {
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
            contentDigest: SYNTHETIC_DIGEST,
            licenseReviewedAt: '2026-01-01T00:00:00.000Z',
            pointInTimeStatus: 'per-observation',
        },
        contentDigest: SYNTHETIC_DIGEST,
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

function syntheticUniverse(): BacktestUniverse {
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

function syntheticCalendar(): BacktestTradingCalendar {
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

function syntheticConfiguration(runId: string, def: StrategyDefinition): BacktestRunConfiguration {
    return {
        id: runId,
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
        strategy: strategyDescriptorForDefinition(def),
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
            implementationDigest: SYNTHETIC_DIGEST,
            parametersDigest: SYNTHETIC_DIGEST,
        },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
    };
}

const stores: BacktestRunStore[] = [];
const directories: string[] = [];

afterEach(async () => {
    for (const store of stores.splice(0)) {
        store.close();
    }
    for (const directory of directories.splice(0)) {
        await rm(directory, { recursive: true, force: true });
    }
});

describe('stored strategy version runs (genuine simulation + run storage)', () => {
    it('manifests and compares two stored versions over identical synthetic data', async () => {
        const registry = new StrategyRegistry();
        const first = definition('1', 2);
        const second = definition('2', 3);
        const firstEntry = registry.register(first, { registeredAt: '2026-12-01T10:00:00.000Z' });
        registry.register(second, {
            registeredAt: '2026-12-02T10:00:00.000Z',
            supersedesDigest: firstEntry.digest,
        });

        const root = await mkdtemp(join(tmpdir(), 'pfo-strategy-manifest-'));
        directories.push(root);
        const catalogDirectory = join(root, 'catalog');
        await mkdir(catalogDirectory, { recursive: true });
        const store = new BacktestRunStore({
            catalogPath: join(catalogDirectory, 'runs.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
        });
        stores.push(store);

        const provenance = [{ id: 'dataset-1', version: 1, contentDigest: SYNTHETIC_DIGEST }];
        const pairs = [];
        for (const [runId, def] of [
            ['run-v1', first],
            ['run-v2', second],
        ] as const) {
            const configuration = syntheticConfiguration(runId, def);
            const result = runSimulation({
                configuration,
                context: {
                    datasets: [syntheticDataset()],
                    universe: syntheticUniverse(),
                    calendar: syntheticCalendar(),
                },
                decisionTimes: [DEC1, DEC2, DEC3, DEC4],
                strategy: compileStrategyDefinition(def),
                executionAssumptions: {
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionBasisPoints: 0,
                    slippageBasisPoints: 0,
                    partialFillPolicy: 'partial-fill',
                },
            });
            const saved = await store.storeRun(result, configuration, provenance);
            const record = await store.loadRun(saved.id);
            const manifest = createStrategyRunManifestForStoredRun({
                registry,
                record,
                createdAt: CREATED_AT,
            });
            expect(manifest.run.runRecordDigest).toBe(saved.id);
            expect(manifest.run.decisionCount).toBe(4);
            expect(manifest.run.firstDecisionAt).toBe(DEC1);
            expect(manifest.run.lastDecisionAt).toBe(DEC4);
            expect(manifest.datasets).toEqual([
                {
                    id: 'dataset-1',
                    version: 1,
                    contentDigest: SYNTHETIC_DIGEST,
                    instrumentId: 'instrument-1',
                },
            ]);
            expect(
                deserializeStrategyRunManifest(serializeStrategyRunManifest(manifest), registry),
            ).toEqual(manifest);
            pairs.push({ manifest, record });
        }

        const result = compareStoredStrategyVersionRuns({
            registry,
            pairs,
            requireSameDatasetDigest: true,
        });
        expect(result.versions.map((version) => version.version)).toEqual(['1', '2']);
        expect(result.versions[0]?.datasetDigest).toBe(result.versions[1]?.datasetDigest);
        expect(result.parameterDifferences.map((difference) => difference.field)).toEqual([
            'rules',
        ]);
        expect(result.comparison.runIds).toEqual(['run-v1', 'run-v2']);
    });

    it('refuses records that do not hash to their id and unanchored or mis-anchored manifests', async () => {
        const registry = new StrategyRegistry();
        const first = definition('1', 2);
        registry.register(first, { registeredAt: '2026-12-01T10:00:00.000Z' });
        const configuration = syntheticConfiguration('run-v1', first);
        const result = runSimulation({
            configuration,
            context: {
                datasets: [syntheticDataset()],
                universe: syntheticUniverse(),
                calendar: syntheticCalendar(),
            },
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy: compileStrategyDefinition(first),
            executionAssumptions: {
                fixedFeeMinorUnits: 0,
                proportionalCommissionBasisPoints: 0,
                slippageBasisPoints: 0,
                partialFillPolicy: 'partial-fill',
            },
        });

        const root = await mkdtemp(join(tmpdir(), 'pfo-strategy-manifest-'));
        directories.push(root);
        const catalogDirectory = join(root, 'catalog');
        await mkdir(catalogDirectory, { recursive: true });
        const store = new BacktestRunStore({
            catalogPath: join(catalogDirectory, 'runs.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
        });
        stores.push(store);
        const saved = await store.storeRun(result, configuration, [
            { id: 'dataset-1', version: 1, contentDigest: SYNTHETIC_DIGEST },
        ]);
        const record = await store.loadRun(saved.id);

        expect(() =>
            createStrategyRunManifestForStoredRun({
                registry,
                record: { ...record, id: 'e'.repeat(64) },
                createdAt: CREATED_AT,
            }),
        ).toThrow(/does not match the content address/);

        const unanchored = createStrategyRunManifest({
            registry,
            run: result,
            createdAt: CREATED_AT,
        });
        expect(unanchored.run.runRecordDigest).toBeNull();
        expect(() =>
            compareStoredStrategyVersionRuns({
                registry,
                pairs: [
                    { manifest: unanchored, record },
                    { manifest: unanchored, record },
                ],
            }),
        ).toThrow(/not anchored/);

        const misAnchored = createStrategyRunManifest({
            registry,
            run: result,
            createdAt: CREATED_AT,
            runRecordDigest: 'e'.repeat(64),
        });
        expect(() =>
            compareStoredStrategyVersionRuns({
                registry,
                pairs: [
                    { manifest: misAnchored, record },
                    { manifest: misAnchored, record },
                ],
            }),
        ).toThrow(/different stored run record/);
    });
});
