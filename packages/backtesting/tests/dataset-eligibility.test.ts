import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { DatasetEligibility, HistoricalBar } from '@pfo/market-data';
import { nseBhavcopyAvailableAt } from '@pfo/market-data';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestDatasetSource,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    IsoTimestamp,
} from '../src/contracts.js';
import { computeDatasetContentDigest } from '../src/dataset-content-digest.js';
import {
    assertEligibleForRun,
    isEligibleForRun,
    resolveDatasetEligibility,
} from '../src/dataset-eligibility.js';
import { createInstrumentMaster } from '../src/instrument-master.js';
import {
    alphaVantageDatasetSource,
    nseBhavcopyDatasetSource,
    providerBarsToBacktestDataset,
} from '../src/provider-bars-dataset.js';
import { runDatasetQualityGate } from '../src/run-readiness-quality-gate.js';
import type { SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import { validateBacktestDataset, validateBacktestRunConfiguration } from '../src/validation.js';

// Eligibility enforcement: a dataset runs only when its licence
// was reviewed AND its effective eligibility permits backtesting.
// Display permission never grants simulation eligibility.

const DIGEST = 'a'.repeat(64);

function sourceWith(
    licenseStatus: BacktestDataset['source']['licenseStatus'],
    eligibility?: DatasetEligibility,
): BacktestDataset['source'] {
    return {
        kind: 'user-supplied',
        name: 'Synthetic fixture',
        licenseName: 'Synthetic fixture terms',
        licenseStatus,
        ...(eligibility === undefined ? {} : { eligibility }),
        attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        contentDigest: DIGEST,
        licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation',
    };
}

function datasetWith(
    licenseStatus: BacktestDataset['source']['licenseStatus'],
    eligibility?: DatasetEligibility,
): BacktestDataset {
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
        source: sourceWith(licenseStatus, eligibility),
        contentDigest: DIGEST,
        recordedAt: '2026-01-02T12:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-02T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
        },
        bars: [
            {
                instrumentId: 'instrument-1',
                interval: '1d',
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: '2026-01-01T10:00:00.000Z',
                open: 100,
                high: 110,
                low: 95,
                close: 105,
                currency: Currency.INR,
                volume: 1000,
                adjustmentBasis: 'unadjusted',
                marketTimeZone: 'Asia/Kolkata',
                availableAt: '2026-01-01T10:05:00.000Z',
                recordedAt: '2026-01-01T11:00:00.000Z',
            },
            {
                instrumentId: 'instrument-1',
                interval: '1d',
                startAt: '2026-01-02T00:00:00.000Z',
                endAt: '2026-01-02T10:00:00.000Z',
                open: 110,
                high: 120,
                low: 108,
                close: 115,
                currency: Currency.INR,
                volume: 1200,
                adjustmentBasis: 'unadjusted',
                marketTimeZone: 'Asia/Kolkata',
                availableAt: '2026-01-02T10:05:00.000Z',
                recordedAt: '2026-01-02T11:00:00.000Z',
            },
        ],
    };
}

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
        endAt: '2026-01-02T23:59:59.000Z',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
    },
};

const configuration: BacktestRunConfiguration = {
    id: 'run-1',
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-01-02T23:59:59.000Z',
    recordedAtCutoff: '2026-01-03T00:00:00.000Z',
    currency: Currency.INR,
    initialCapital: { amount: 1000, currency: Currency.INR },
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
        implementationDigest: DIGEST,
        parametersDigest: DIGEST,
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
        implementationDigest: DIGEST,
        parametersDigest: DIGEST,
    },
    pointInTimeRequired: false,
    corporateActionPolicy: 'exclude-affected-periods',
};

describe('dataset source helpers', () => {
    it('records NSE bhavcopy data as restricted and refused', () => {
        const source = nseBhavcopyDatasetSource();
        expect(source.licenseStatus).toBe('restricted');
        expect(source.eligibility).toBe('restricted');
        expect(source.kind).toBe('exchange');
    });

    it('records Alpha Vantage data as permission-required and unreviewed', () => {
        const source = alphaVantageDatasetSource();
        expect(source.licenseStatus).toBe('unreviewed');
        expect(source.eligibility).toBe('permission_required');
        expect(source.kind).toBe('provider');
    });

    it('passes the explicit eligibility through the provider-bars bridge', () => {
        const nseInput = {
            id: 'dataset-nse',
            version: 1,
            instrument: {
                instrumentId: 'RELIANCE',
                name: 'Reliance Industries Limited',
                currency: Currency.INR,
                symbol: 'RELIANCE',
                exchange: 'NSE',
                isin: 'INE002A01018',
            },
            bars: [
                {
                    instrumentId: 'RELIANCE',
                    providerInstrumentId: 'RELIANCE',
                    interval: '1d' as const,
                    startAt: '2026-11-26T03:45:00.000Z',
                    endAt: '2026-11-26T10:00:00.000Z',
                    open: 1393.8,
                    high: 1398,
                    low: 1373.1,
                    close: 1382.6,
                    currency: Currency.INR,
                    volume: 12173225,
                    adjustmentBasis: 'unadjusted' as const,
                    marketTimeZone: 'Asia/Kolkata',
                },
            ],
            coverage: {
                startAt: '2026-11-26T03:45:00.000Z',
                endAt: '2026-11-26T10:00:00.000Z',
                expectedBarEndAt: ['2026-11-26T10:00:00.000Z'],
            },
            recordedAt: '2026-11-30T00:00:00.000Z',
            retrievedAt: '2026-11-30T00:00:00.000Z',
            source: {
                ...nseBhavcopyDatasetSource(),
                pointInTimeStatus: 'per-observation' as const,
                pointInTimeLimitation:
                    'Availability bound: 00:00 Asia/Kolkata the calendar day after each session.',
            },
            rawFileDigests: [{ date: '2026-11-26', sha256: DIGEST }],
            availableAtForBar: (bar: HistoricalBar): IsoTimestamp =>
                nseBhavcopyAvailableAt(bar.endAt.slice(0, 10)),
        };
        const dataset = providerBarsToBacktestDataset(nseInput);
        expect(dataset.source.licenseStatus).toBe('restricted');
        expect(dataset.source.eligibility).toBe('restricted');
    });
});

describe('run validator eligibility gate', () => {
    it('allows a legacy reviewed dataset with no explicit eligibility', () => {
        expect(() => {
            validateBacktestRunConfiguration(configuration, {
                datasets: [datasetWith('reviewed')],
                universe,
                calendar,
            });
        }).not.toThrow();
    });

    it('allows an explicitly backtesting-licensed reviewed dataset', () => {
        expect(() => {
            validateBacktestRunConfiguration(configuration, {
                datasets: [datasetWith('reviewed', 'licensed_for_backtesting')],
                universe,
                calendar,
            });
        }).not.toThrow();
    });

    it('refuses display-only and analysis-only eligibility even when reviewed', () => {
        for (const eligibility of [
            'licensed_for_display',
            'licensed_for_analysis',
            'permission_required',
            'unknown',
        ] as const) {
            expect(() => {
                validateBacktestRunConfiguration(configuration, {
                    datasets: [datasetWith('reviewed', eligibility)],
                    universe,
                    calendar,
                });
            }).toThrow(/eligibility.*licensed_for_backtesting/i);
        }
    });

    it('refuses restricted and unreviewed datasets', () => {
        expect(() => {
            validateBacktestRunConfiguration(configuration, {
                datasets: [datasetWith('restricted', 'restricted')],
                universe,
                calendar,
            });
        }).toThrow(/license must be reviewed/i);
        expect(() => {
            validateBacktestRunConfiguration(configuration, {
                datasets: [datasetWith('unreviewed')],
                universe,
                calendar,
            });
        }).toThrow(/license must be reviewed/i);
    });

    it('rejects an unsupported eligibility value at dataset validation', () => {
        const bad = datasetWith('reviewed');
        const withBadEligibility = {
            ...bad,
            source: { ...bad.source, eligibility: 'all' as never },
        };
        expect(() => {
            validateBacktestDataset(withBadEligibility);
        }).toThrow(/eligibility/i);
    });
});

describe('run-readiness gate eligibility finding', () => {
    function gateDataset(eligibility?: DatasetEligibility): BacktestDataset {
        // The gate verifies the recorded digest, so the fixture
        // carries its true content digest (computed over the
        // dataset without the digest field itself).
        const { contentDigest: _ignored, ...bare } = datasetWith('reviewed', eligibility);
        return { ...bare, contentDigest: computeDatasetContentDigest(bare) };
    }

    it('fails a reviewed display-only dataset with an eligibility finding', () => {
        const report = runDatasetQualityGate({
            configuration,
            context: {
                datasets: [gateDataset('licensed_for_display')],
                universe,
                calendar,
                corporateActions: [],
            },
            instrumentMaster: createInstrumentMaster([
                {
                    instrumentId: 'instrument-1',
                    name: 'Synthetic Instrument',
                    symbol: 'SYN',
                    exchange: 'NSE',
                    currency: Currency.INR,
                    lotSize: 1,
                    tickSizeMinorUnits: 5,
                    sourceEvidenceId: 'synthetic-master-evidence-1',
                    recordedAt: '2026-01-01T00:00:00.000Z',
                },
            ]),
            asOf: '2026-01-03T00:00:00.000Z',
        });
        expect(report.passed).toBe(false);
        expect(
            report.findings.some((finding) =>
                /eligibility is 'licensed_for_display', not 'licensed_for_backtesting'/.test(
                    finding.message,
                ),
            ),
        ).toBe(true);
    });

    it('passes a licensed-for-backtesting dataset on eligibility', () => {
        const report = runDatasetQualityGate({
            configuration,
            context: {
                datasets: [gateDataset('licensed_for_backtesting')],
                universe,
                calendar,
                corporateActions: [],
            },
            instrumentMaster: createInstrumentMaster([
                {
                    instrumentId: 'instrument-1',
                    name: 'Synthetic Instrument',
                    symbol: 'SYN',
                    exchange: 'NSE',
                    currency: Currency.INR,
                    lotSize: 1,
                    tickSizeMinorUnits: 5,
                    sourceEvidenceId: 'synthetic-master-evidence-1',
                    recordedAt: '2026-01-01T00:00:00.000Z',
                },
            ]),
            asOf: '2026-01-03T00:00:00.000Z',
        });
        expect(report.findings.some((finding) => /eligibility/.test(finding.message))).toBe(false);
        expect(report.passed).toBe(true);
    });
});

// Synthetic fixtures only. The NSE-style source below mirrors the
// recorded bhavcopy descriptor (licenseStatus 'restricted') without
// using any live NSE data.
const digest = 'a'.repeat(64);

function source(overrides: Partial<BacktestDatasetSource> = {}): BacktestDatasetSource {
    return {
        kind: 'user-supplied',
        name: 'Synthetic fixture',
        licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed',
        attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        contentDigest: digest,
        licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation',
        ...overrides,
    };
}

describe('dataset eligibility resolution', () => {
    it('maps restricted to restricted, whatever the permitted uses say', () => {
        const assessment = resolveDatasetEligibility(
            source({
                licenseStatus: 'restricted',
                name: 'NSE bhavcopy',
                licenseName: 'NSE Terms of Use',
            }),
        );
        expect(assessment.eligibility).toBe('restricted');
        expect(assessment.reason).toMatch(/restricted/i);
        expect(isEligibleForRun(assessment.eligibility)).toBe(false);
        expect(() => {
            assertEligibleForRun(source({ licenseStatus: 'restricted' }));
        }).toThrow(/not eligible for backtest execution.*restricted/i);
    });

    it('maps unreviewed to unknown and refuses it for runs', () => {
        const assessment = resolveDatasetEligibility(source({ licenseStatus: 'unreviewed' }));
        expect(assessment.eligibility).toBe('unknown');
        expect(assessment.reason).toMatch(/unreviewed/i);
        expect(isEligibleForRun(assessment.eligibility)).toBe(false);
        expect(() => {
            assertEligibleForRun(source({ licenseStatus: 'unreviewed' }));
        }).toThrow(/not eligible for backtest execution.*unknown/i);
    });

    it('maps a missing or unreadable source to unknown and refuses it', () => {
        expect(resolveDatasetEligibility(undefined).eligibility).toBe('unknown');
        expect(resolveDatasetEligibility(null).eligibility).toBe('unknown');
        expect(resolveDatasetEligibility('not a source').eligibility).toBe('unknown');
        expect(() => {
            assertEligibleForRun(undefined);
        }).toThrow(/not eligible for backtest execution.*unknown/i);
    });

    it('keeps the legacy reviewed meaning when no permitted uses are recorded', () => {
        const assessment = resolveDatasetEligibility(source({ licenseStatus: 'reviewed' }));
        expect(assessment.eligibility).toBe('licensed_for_backtesting');
        expect(isEligibleForRun(assessment.eligibility)).toBe(true);
        expect(() => {
            assertEligibleForRun(source({ licenseStatus: 'reviewed' }));
        }).not.toThrow();
    });

    it('honours explicit permitted uses: backtesting, analysis-only, display-only, none', () => {
        expect(
            resolveDatasetEligibility(
                source({ permittedUses: ['display', 'analysis', 'backtesting'] }),
            ).eligibility,
        ).toBe('licensed_for_backtesting');
        expect(
            resolveDatasetEligibility(source({ permittedUses: ['display', 'analysis'] }))
                .eligibility,
        ).toBe('licensed_for_analysis');
        expect(resolveDatasetEligibility(source({ permittedUses: ['display'] })).eligibility).toBe(
            'licensed_for_display',
        );
        expect(resolveDatasetEligibility(source({ permittedUses: [] })).eligibility).toBe(
            'permission_required',
        );
        // Display or analysis permission never becomes backtesting eligibility.
        expect(() => {
            assertEligibleForRun(source({ permittedUses: ['display', 'analysis'] }));
        }).toThrow(/licensed_for_analysis/);
        expect(() => {
            assertEligibleForRun(source({ permittedUses: [] }));
        }).toThrow(/permission_required/);
    });

    it('rejects invalid permitted uses at dataset validation', () => {
        const dataset = fixtureDataset({
            source: source({ permittedUses: ['backtesting', 'teleport'] as never }),
        });
        expect(() => {
            validateBacktestDataset(dataset);
        }).toThrow(/permitted uses/i);
        const duplicated = fixtureDataset({
            source: source({ permittedUses: ['display', 'display'] }),
        });
        expect(() => {
            validateBacktestDataset(duplicated);
        }).toThrow(/permitted uses/i);
        const valid = fixtureDataset({
            source: source({ permittedUses: ['display', 'analysis'] }),
        });
        expect(() => {
            validateBacktestDataset(valid);
        }).not.toThrow();
    });
});

describe('dataset eligibility at the run boundary', () => {
    it('refuses a restricted (NSE-style) dataset for a run', () => {
        // The pre-existing reviewed-licence check fires first for a
        // restricted dataset; the eligibility state itself is named
        // by the readiness gate finding (see the resolution tests
        // above) and by assertEligibleForRun.
        expect(() => {
            runWithSource(
                source({
                    licenseStatus: 'restricted',
                    name: 'NSE bhavcopy',
                    licenseName: 'NSE Terms of Use',
                }),
            );
        }).toThrow(/license must be reviewed/i);
    });

    it('refuses a reviewed dataset whose permitted uses omit backtesting', () => {
        expect(() => {
            runWithSource(source({ permittedUses: ['display', 'analysis'] }));
        }).toThrow(/not eligible for backtest execution.*licensed_for_analysis/i);
    });

    it('refuses an unreviewed dataset for a run', () => {
        expect(() => {
            runWithSource(source({ licenseStatus: 'unreviewed' }));
        }).toThrow(/license must be reviewed/i);
    });

    it('accepts a legacy reviewed dataset and one with explicit backtesting permission', () => {
        expect(() => {
            runWithSource(source());
        }).not.toThrow();
        expect(() => {
            runWithSource(source({ permittedUses: ['display', 'analysis', 'backtesting'] }));
        }).not.toThrow();
    });
});

// Minimal run fixture (four-day synthetic dataset, EXEC-001 shape)
// sufficient to reach the dataset licence check in runSimulation.
const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';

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

function fixtureDataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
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
        source: source(),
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
                availableAt: '2026-01-02T10:05:00.000Z',
                recordedAt: '2026-01-02T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-03T00:00:00.000Z',
                endAt: DAY3,
                open: 110,
                high: 112,
                low: 88,
                close: 90,
                availableAt: '2026-01-03T10:05:00.000Z',
                recordedAt: '2026-01-03T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-04T00:00:00.000Z',
                endAt: DAY4,
                open: 90,
                high: 122,
                low: 90,
                close: 120,
                availableAt: '2026-01-04T10:05:00.000Z',
                recordedAt: '2026-01-04T11:00:00.000Z',
            }),
        ],
        ...overrides,
    };
}

function runWithSource(datasetSource: BacktestDatasetSource): void {
    const dataset = fixtureDataset({ source: datasetSource });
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
    const strategy: SimulationStrategy = {
        id: 'strategy-1',
        version: '1.0.0',
        implementationDigest: digest,
        parametersDigest: digest,
        evaluate: () => [],
    };
    runSimulation({
        configuration,
        context: { datasets: [dataset], universe, calendar },
        decisionTimes: [DEC1],
        strategy,
        executionAssumptions: {
            fixedFeeMinorUnits: 0,
            proportionalCommissionBasisPoints: 0,
            slippageBasisPoints: 0,
            partialFillPolicy: 'partial-fill',
        },
    });
}

describe('unified eligibility resolution (Mission 7 integration)', () => {
    // The canonical resolver in `@pfo/market-data` takes the more
    // restrictive of the explicit `eligibility` (else the legacy
    // mapping) and the explicit `permittedUses` list when both are
    // recorded. Neither field may upgrade the other.
    it('does not let permitted uses upgrade a display-only explicit eligibility', () => {
        const assessment = resolveDatasetEligibility(
            source({
                eligibility: 'licensed_for_display',
                permittedUses: ['display', 'analysis', 'backtesting'],
            }),
        );
        expect(assessment.eligibility).toBe('licensed_for_display');
        expect(() => {
            assertEligibleForRun(
                source({
                    eligibility: 'licensed_for_display',
                    permittedUses: ['display', 'analysis', 'backtesting'],
                }),
            );
        }).toThrow(/not eligible for backtest execution.*licensed_for_display/i);
        expect(() => {
            runWithSource(
                source({
                    eligibility: 'licensed_for_display',
                    permittedUses: ['display', 'analysis', 'backtesting'],
                }),
            );
        }).toThrow(/not eligible for backtest execution.*licensed_for_display/i);
    });

    it('does not let a backtesting explicit eligibility override analysis-only permitted uses', () => {
        const assessment = resolveDatasetEligibility(
            source({
                eligibility: 'licensed_for_backtesting',
                permittedUses: ['display', 'analysis'],
            }),
        );
        expect(assessment.eligibility).toBe('licensed_for_analysis');
        expect(() => {
            runWithSource(
                source({
                    eligibility: 'licensed_for_backtesting',
                    permittedUses: ['display', 'analysis'],
                }),
            );
        }).toThrow(/not eligible for backtest execution.*licensed_for_analysis/i);
    });

    it('refuses a permission-required explicit eligibility even with backtesting permitted uses', () => {
        expect(
            resolveDatasetEligibility(
                source({
                    eligibility: 'permission_required',
                    permittedUses: ['display', 'analysis', 'backtesting'],
                }),
            ).eligibility,
        ).toBe('permission_required');
    });

    it('keeps both fields in agreement eligible', () => {
        expect(
            resolveDatasetEligibility(
                source({
                    eligibility: 'licensed_for_backtesting',
                    permittedUses: ['display', 'analysis', 'backtesting'],
                }),
            ).eligibility,
        ).toBe('licensed_for_backtesting');
        expect(() => {
            runWithSource(
                source({
                    eligibility: 'licensed_for_backtesting',
                    permittedUses: ['display', 'analysis', 'backtesting'],
                }),
            );
        }).not.toThrow();
    });
});

describe('dataset eligibility contradictory evidence (audit probe)', () => {
    it('refuses restricted/unreviewed/unreadable licence status even when explicit eligibility claims backtesting', () => {
        for (const licenseStatus of ['restricted', 'unreviewed'] as const) {
            const assessment = resolveDatasetEligibility(
                source({ licenseStatus, eligibility: 'licensed_for_backtesting' }),
            );
            expect(isEligibleForRun(assessment.eligibility)).toBe(false);
            expect(() => {
                assertEligibleForRun(source({ licenseStatus, eligibility: 'licensed_for_backtesting' }));
            }).toThrow(/not eligible for backtest execution/i);
        }
        const unreadable = resolveDatasetEligibility(
            source({ licenseStatus: 'bogus' as never, eligibility: 'licensed_for_backtesting' }),
        );
        expect(unreadable.eligibility).toBe('unknown');
        expect(isEligibleForRun(unreadable.eligibility)).toBe(false);
    });

    it('refuses non-nested permitted uses at the run boundary (no hierarchy leak)', () => {
        // A higher use recorded without the lower nested uses must
        // not become a hierarchy state granting the omitted uses,
        // and must not make the dataset run-eligible.
        for (const permittedUses of [
            ['backtesting'],
            ['analysis'],
            ['display', 'backtesting'],
        ] as const) {
            const assessment = resolveDatasetEligibility(source({ permittedUses: [...permittedUses] }));
            expect(isEligibleForRun(assessment.eligibility)).toBe(false);
            expect(() => {
                assertEligibleForRun(source({ permittedUses: [...permittedUses] }));
            }).toThrow(/not eligible for backtest execution/i);
        }
        expect(
            resolveDatasetEligibility(source({ permittedUses: ['backtesting'] })).eligibility,
        ).toBe('permission_required');
        expect(
            resolveDatasetEligibility(source({ permittedUses: ['display', 'backtesting'] }))
                .eligibility,
        ).toBe('licensed_for_display');
    });

    it('refuses a malformed explicit eligibility even when licenseStatus is reviewed', () => {
        const assessment = resolveDatasetEligibility(
            source({ eligibility: 'licensed-for-everything' as never }),
        );
        expect(assessment.eligibility).toBe('unknown');
        expect(isEligibleForRun(assessment.eligibility)).toBe(false);
    });
});
