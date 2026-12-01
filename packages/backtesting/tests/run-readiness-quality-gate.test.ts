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
import { createInstrumentMaster } from '../src/instrument-master.js';
import type { InstrumentMasterEntry } from '../src/instrument-master.js';
import { computeDatasetContentDigest } from '../src/dataset-content-digest.js';
import type { RunDatasetQualityGateInput } from '../src/run-readiness-quality-gate.js';
import {
    checkInstrumentReadiness,
    runDatasetQualityGate,
} from '../src/run-readiness-quality-gate.js';
import type { SimulationOrderIntent, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Fixture prices and dates mirror corporate-action-adjustments.test.ts
// (same synthetic instrument, calendar and bars): D1 close 100,
// D2 open 100 / close 110, D3 open 110 / close 90, D4 open 90 /
// close 120 (INR). Capital INR 10,000 = 1,000,000 paise; zero fees,
// commission and slippage. The gate's reference time is fixed at
// 2026-01-20 so every report is deterministic.
const digest = 'a'.repeat(64);
const AS_OF = '2026-01-20T00:00:00.000Z';

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN3 = '2026-01-03T00:00:00.000Z';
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
    // Fixture datasets carry their true content digest: the gate
    // verifies the recorded digest against the bars (cycle 5), so a
    // placeholder digest would fail every passing-fixture test. The
    // digest is computed after overrides are applied, so a test that
    // edits bars still gets a matching digest — unless the test
    // deliberately overrides `contentDigest` itself, in which case the
    // override is honoured and the gate is expected to fail on it.
    const { contentDigest: overriddenDigest, ...otherOverrides } = overrides;
    const bare: Omit<BacktestDataset, 'contentDigest'> = {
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
        ...otherOverrides,
    };
    return {
        ...bare,
        contentDigest: overriddenDigest ?? computeDatasetContentDigest(bare),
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

function masterEntry(overrides: Partial<InstrumentMasterEntry> = {}): InstrumentMasterEntry {
    return {
        instrumentId: 'instrument-1',
        name: 'Synthetic Instrument',
        symbol: 'SYN',
        exchange: 'NSE',
        currency: Currency.INR,
        lotSize: 1,
        tickSizeMinorUnits: 5,
        sourceEvidenceId: 'synthetic-master-evidence-1',
        recordedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    };
}

function splitEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-1',
        eventId: 'ca-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: OPEN3,
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        factor: 2,
        ...overrides,
    };
}

function gateInput(
    overrides: Partial<RunDatasetQualityGateInput> = {},
): RunDatasetQualityGateInput {
    return {
        configuration: configuration(),
        context: {
            datasets: [dataset()],
            universe: universe(),
            calendar: calendar(),
            corporateActions: [],
        },
        instrumentMaster: createInstrumentMaster([masterEntry()]),
        asOf: AS_OF,
        ...overrides,
    };
}

const strategyDescriptor = {
    id: 'strategy-1',
    version: '1.0.0',
    implementationDigest: digest,
    parametersDigest: digest,
};

function scriptedStrategy(
    script: Readonly<Record<string, readonly SimulationOrderIntent[]>>,
): SimulationStrategy {
    return {
        ...strategyDescriptor,
        evaluate: (view) => script[view.decisionAt] ?? [],
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const,
};

describe('combined dataset + instrument-master + evidence quality gate', () => {
    it('(1) a clean dataset with a matching master passes, with the no-evidence limitation recorded as a warning', () => {
        const report = runDatasetQualityGate(gateInput());
        expect(report.passed).toBe(true);
        expect(report.checkedAt).toBe(AS_OF);
        expect(report.runId).toBe('run-1');
        expect(report.datasetIds).toEqual(['dataset-1']);
        expect(report.instruments).toHaveLength(1);
        const instrument = report.instruments[0];
        expect(instrument?.instrumentId).toBe('instrument-1');
        expect(instrument?.passed).toBe(true);
        expect(instrument?.datasetValidationPassed).toBe(true);
        expect(instrument?.instrumentMasterPassed).toBe(true);
        expect(instrument?.corporateActionEvidencePassed).toBe(true);
        expect(instrument?.contentDigestPassed).toBe(true);
        // The only finding is the no-evidence warning: absence of
        // evidence is not evidence that no action occurred.
        expect(report.findings).toHaveLength(1);
        expect(report.findings[0]?.severity).toBe('warning');
        expect(report.findings[0]?.check).toBe('corporate-action-evidence');
        expect(report.findings[0]?.message).toMatch(/absence of evidence is not evidence/i);
        expect(report.summary).toMatch(/1 of 1 instrument\(s\) passed/);
        expect(report.summary).toMatch(/instrument-1 \(dataset-1\): PASS/);
        expect(report.summary).toMatch(/no prices, sessions or evidence were synthesised/i);
    });

    it('(2) a missing instrument master fails the gate fail-closed for every instrument', () => {
        const report = runDatasetQualityGate(gateInput({ instrumentMaster: undefined }));
        expect(report.passed).toBe(false);
        expect(report.instruments[0]?.passed).toBe(false);
        expect(report.instruments[0]?.instrumentMasterPassed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'instrument-master' &&
                    item.severity === 'error' &&
                    /no instrument master was supplied/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(3) an unregistered instrument fails the instrument-master check', () => {
        const otherMaster = createInstrumentMaster([
            masterEntry({ instrumentId: 'instrument-2', name: 'Other Instrument' }),
        ]);
        const report = runDatasetQualityGate(gateInput({ instrumentMaster: otherMaster }));
        expect(report.passed).toBe(false);
        expect(report.instruments[0]?.instrumentMasterPassed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'instrument-master' &&
                    /not in the instrument master/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(4) a master/dataset identity mismatch (name) fails the instrument-master check', () => {
        const mismatched = createInstrumentMaster([masterEntry({ name: 'A Different Name' })]);
        const report = runDatasetQualityGate(gateInput({ instrumentMaster: mismatched }));
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'instrument-master' &&
                    /named 'Synthetic Instrument' but the instrument master records 'A Different Name'/i.test(
                        item.message,
                    ),
            ),
        ).toBe(true);
    });

    it('(5) missing lot/tick references are warnings, never defaulted values, and the gate still passes', () => {
        const noReferences = createInstrumentMaster([
            masterEntry({ lotSize: undefined, tickSizeMinorUnits: undefined }),
        ]);
        const report = runDatasetQualityGate(gateInput({ instrumentMaster: noReferences }));
        expect(report.passed).toBe(true);
        expect(
            report.findings.filter(
                (item) => item.check === 'instrument-master' && item.severity === 'warning',
            ),
        ).toHaveLength(2);
        expect(report.findings.some((item) => /no lot-size reference/i.test(item.message))).toBe(
            true,
        );
        expect(report.findings.some((item) => /no tick-size reference/i.test(item.message))).toBe(
            true,
        );
        expect(report.findings.some((item) => /no value is defaulted/i.test(item.message))).toBe(
            true,
        );
    });

    it('(6) a missing session in a complete-coverage dataset fails the dataset-validation check', () => {
        const shortDataset = dataset();
        const bars = shortDataset.bars.slice(0, 3);
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset({ bars })],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(report.instruments[0]?.datasetValidationPassed).toBe(false);
        expect(
            report.findings.some(
                (item) => item.code === 'missing-session' && item.severity === 'error',
            ),
        ).toBe(true);
        // Nothing was synthesised to fill the gap: the report names
        // the missing session instead.
        expect(
            report.findings.some(
                (item) =>
                    item.code === 'missing-session' &&
                    /no price or session was synthesized/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(7) unadjusted prices plus an in-window split event fail on adjustment ambiguity', () => {
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [splitEvent()],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) => item.code === 'adjustment-ambiguity' && item.severity === 'error',
            ),
        ).toBe(true);
    });

    it('(8) split-adjusted prices plus a separately supplied split event fail on double counting (CORP-005)', () => {
        const adjusted = dataset({ adjustmentBasis: 'split-adjusted' });
        const bars = adjusted.bars.map((item) => ({
            ...item,
            adjustmentBasis: 'split-adjusted' as const,
        }));
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset({ adjustmentBasis: 'split-adjusted', bars })],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [splitEvent()],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) => item.code === 'double-counting' && item.severity === 'error',
            ),
        ).toBe(true);
    });

    it('(9) an ambiguous corporate-action correction fails the evidence check', () => {
        const correctionA = splitEvent({ id: 'evt-ca-1a', factor: 2 });
        const correctionB = splitEvent({ id: 'evt-ca-1b', factor: 3 });
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [correctionA, correctionB],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(report.instruments[0]?.corporateActionEvidencePassed).toBe(false);
        expect(
            report.findings.some(
                (item) => item.code === 'ambiguous-correction' && item.severity === 'error',
            ),
        ).toBe(true);
    });

    it('(10) evidence for an instrument the run does not select fails the gate as a run-level finding', () => {
        const foreign = splitEvent({
            id: 'evt-ca-9',
            eventId: 'ca-split-9',
            instrumentId: 'instrument-9',
        });
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [foreign],
                },
            }),
        );
        expect(report.passed).toBe(false);
        const runLevel = report.findings.filter(
            (item) => item.datasetId === null && item.code === 'unknown-instrument',
        );
        expect(runLevel).toHaveLength(1);
        expect(runLevel[0]?.instrumentId).toBe('instrument-9');
        // The selected instrument itself still passes its own checks;
        // the gate fails overall on the run-level finding.
        expect(report.instruments[0]?.passed).toBe(true);
    });

    it('(11) evidence recorded after the run cutoff fails the evidence check', () => {
        const late = splitEvent({ recordedAt: '2026-01-11T00:00:00.000Z' });
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [late],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'corporate-action-evidence' &&
                    item.severity === 'error' &&
                    /after the run recordedAt cutoff/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(12) a dataset schedule that disagrees with the run calendar fails on calendar mismatch', () => {
        const shortCalendar = calendar({
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-04T23:59:59.000Z',
                expectedBarEndAt: [DAY1, DAY2, DAY3],
            },
        });
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: shortCalendar,
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) => item.code === 'calendar-mismatch' && item.severity === 'error',
            ),
        ).toBe(true);
    });

    it('(13) the gate is deterministic: identical inputs produce identical reports', () => {
        const first = runDatasetQualityGate(gateInput());
        const second = runDatasetQualityGate(gateInput());
        expect(second).toEqual(first);
    });

    it('(14) checkInstrumentReadiness throws only for malformed gate input', () => {
        expect(() =>
            checkInstrumentReadiness({ dataset: dataset(), asOf: 'not-a-timestamp' }),
        ).toThrow(/asOf must be a canonical/i);
        expect(() =>
            checkInstrumentReadiness({
                dataset: dataset(),
                instrumentMaster: { get: 'not-a-function' } as unknown as ReturnType<
                    typeof createInstrumentMaster
                >,
            }),
        ).toThrow(/instrument master must be an instrument master/i);
        // Defective data does not throw: it is reported as findings.
        const shortDataset = dataset({ bars: dataset().bars.slice(0, 3) });
        expect(() =>
            checkInstrumentReadiness({ dataset: shortDataset, asOf: AS_OF }),
        ).not.toThrow();
        expect(checkInstrumentReadiness({ dataset: shortDataset, asOf: AS_OF }).passed).toBe(false);
    });

    it('(15) run validation enforces the gate when a master is supplied, and is unchanged without one', () => {
        const master = createInstrumentMaster([masterEntry()]);
        const base = {
            configuration: configuration(),
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy: scriptedStrategy({}),
            executionAssumptions: zeroAssumptions,
        };
        // Matching master: the run succeeds exactly as before.
        expect(() =>
            runSimulation({
                ...base,
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    instrumentMaster: master,
                },
            }),
        ).not.toThrow();
        // Mismatched master: the run is rejected with the gate findings.
        const mismatched = createInstrumentMaster([masterEntry({ name: 'A Different Name' })]);
        expect(() =>
            runSimulation({
                ...base,
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    instrumentMaster: mismatched,
                },
            }),
        ).toThrow(/dataset quality gate failed/i);
        // No master: previous behaviour is unchanged — the run succeeds.
        expect(() =>
            runSimulation({
                ...base,
                context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
            }),
        ).not.toThrow();
        // A gate failure inside run validation is fail-closed even
        // when the dataset itself is valid: unadjusted prices plus an
        // in-window split are ambiguous, so the gated run rejects.
        expect(() =>
            runSimulation({
                ...base,
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [splitEvent()],
                    instrumentMaster: master,
                },
            }),
        ).toThrow(/adjustment-ambiguity|quality gate failed/i);
    });

    it('(16) runDatasetQualityGate reports a null-instrument dataset as findings instead of throwing', () => {
        // Cycle 4: the per-instrument check handled `instrument: null`
        // as findings, but the run-level gate read
        // `dataset.instrument.instrumentId` unguarded while building
        // the known-instrument set and threw a TypeError, breaking
        // the gate's never-throws-for-defective-data contract.
        const broken = { ...dataset(), instrument: null } as unknown as BacktestDataset;
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [broken],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(report.instruments).toHaveLength(1);
        expect(report.instruments[0]?.passed).toBe(false);
        expect(report.instruments[0]?.instrumentId).toBe('unknown');
        expect(report.findings.length).toBeGreaterThan(0);
    });

    it('(17) bars edited after the digest was recorded fail the gate on content-digest only', () => {
        // Cycle 5: the gate verifies the recorded digest against the
        // bars. The clean dataset's second bar closes at 110; editing
        // it to 111 without recomputing the digest leaves every other
        // check passing (the edited bar is still valid OHLCV on the
        // calendar) and fails exactly the content-digest check.
        const clean = dataset();
        const tampered: BacktestDataset = {
            ...clean,
            bars: clean.bars.map((item, index) => (index === 1 ? { ...item, close: 111 } : item)),
        };
        expect(tampered.contentDigest).toBe(clean.contentDigest);
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [tampered],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        const instrument = report.instruments[0];
        expect(instrument?.passed).toBe(false);
        expect(instrument?.contentDigestPassed).toBe(false);
        expect(instrument?.datasetValidationPassed).toBe(true);
        expect(instrument?.instrumentMasterPassed).toBe(true);
        expect(instrument?.corporateActionEvidencePassed).toBe(true);
        expect(instrument?.universeMembershipPassed).toBe(true);
        const digestFindings = report.findings.filter((item) => item.check === 'content-digest');
        expect(digestFindings).toHaveLength(1);
        expect(digestFindings[0]?.severity).toBe('error');
        expect(digestFindings[0]?.code).toBe('content-digest-mismatch');
        expect(digestFindings[0]?.message).toMatch(/does not match the digest/);
        expect(report.summary).toMatch(/content-digest:fail/);
    });

    it('(18) a well-formed but wrong digest fails, and a digest recomputed after the edit passes', () => {
        // A recorded digest that names different content fails even
        // though it is a well-formed SHA-256 value.
        const wrongDigest = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset({ contentDigest: 'b'.repeat(64) })],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(wrongDigest.passed).toBe(false);
        expect(wrongDigest.instruments[0]?.contentDigestPassed).toBe(false);
        expect(
            wrongDigest.findings.some(
                (item) =>
                    item.check === 'content-digest' && item.code === 'content-digest-mismatch',
            ),
        ).toBe(true);
        // The check verifies consistency, not provenance: the same edit
        // with its digest recomputed passes, because the recorded digest
        // then names exactly the bars in hand.
        const clean = dataset();
        const editedBars = clean.bars.map((item, index) =>
            index === 1 ? { ...item, close: 111 } : item,
        );
        const resigned: BacktestDataset = {
            ...clean,
            bars: editedBars,
            contentDigest: computeDatasetContentDigest({ ...clean, bars: editedBars }),
        };
        const resignedReport = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [resigned],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(resignedReport.passed).toBe(true);
        expect(resignedReport.instruments[0]?.contentDigestPassed).toBe(true);
        expect(resignedReport.findings).toHaveLength(1);
    });

    it('(19) a reviewed dataset whose permitted uses omit backtesting fails with the eligibility named', () => {
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [
                        dataset({
                            source: { ...source, permittedUses: ['display', 'analysis'] },
                        }),
                    ],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'dataset-validation' &&
                    /not eligible for backtest execution.*licensed_for_analysis/i.test(
                        item.message,
                    ),
            ),
        ).toBe(true);
    });

    it('(20) a restricted (NSE-style) dataset fails with the eligibility named', () => {
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [
                        dataset({
                            source: {
                                ...source,
                                name: 'NSE bhavcopy',
                                licenseName: 'NSE Terms of Use',
                                licenseStatus: 'restricted',
                            },
                        }),
                    ],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'dataset-validation' &&
                    /not eligible for backtest execution.*restricted/i.test(item.message),
            ),
        ).toBe(true);
    });
});
