import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
} from '../src/contracts.js';
import { createInstrumentMaster } from '../src/instrument-master.js';
import type { InstrumentMasterEntry } from '../src/instrument-master.js';
import { computeDatasetContentDigest } from '../src/dataset-content-digest.js';
import {
    checkInstrumentReadiness,
    runDatasetQualityGate,
} from '../src/run-readiness-quality-gate.js';
import type { RunDatasetQualityGateInput } from '../src/run-readiness-quality-gate.js';
import { validateBacktestRunConfiguration } from '../src/validation.js';
import type { CalendarVersion, UniverseSnapshot } from '../src/versioned-universe-calendar.js';
import {
    assertVersionedRunReferences,
    computeCalendarVersionDigest,
    computeUniverseSnapshotDigest,
    createCalendarVersionStore,
    createUniverseSnapshotStore,
    diffCalendarVersions,
    resolveVersionedRunReferences,
    validateCalendarVersion,
    validateUniverseSnapshot,
} from '../src/versioned-universe-calendar.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Fixture prices and dates mirror run-readiness-quality-gate.test.ts
// (same synthetic instrument, calendar and bars).
const digest = 'a'.repeat(64);
const AS_OF = '2026-01-20T00:00:00.000Z';
const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DAY5 = '2026-01-05T10:00:00.000Z';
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
    // placeholder digest would fail every gate-related test. The digest
    // is computed after overrides are applied, unless the test
    // deliberately overrides `contentDigest` itself.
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
                availableAt: '2026-01-01T10:05:00.000Z',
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
        ...otherOverrides,
    };
    return { ...bare, contentDigest: overriddenDigest ?? computeDatasetContentDigest(bare) };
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

/** Builds a digest-bound universe snapshot from a bare universe. */
function snapshot(universeInput: BacktestUniverse): UniverseSnapshot {
    const base = {
        ...universeInput,
        sourceName: 'Synthetic universe register',
        sourceEvidenceId: 'synthetic-universe-evidence-1',
    };
    return { ...base, contentDigest: computeUniverseSnapshotDigest(base) };
}

/** Builds a digest-bound calendar version from a bare calendar. */
function calendarVersion(calendarInput: BacktestTradingCalendar): CalendarVersion {
    return { ...calendarInput, contentDigest: computeCalendarVersionDigest(calendarInput) };
}

function snapshotV1(): UniverseSnapshot {
    return snapshot(universe());
}

function snapshotV2(): UniverseSnapshot {
    return snapshot(
        universe({
            version: 2,
            recordedAt: '2026-01-06T00:00:00.000Z',
            supersedesVersion: 1,
            memberships: [
                membership({ id: 'membership-1' }),
                membership({
                    id: 'membership-2',
                    instrumentId: 'instrument-2',
                    sourceEvidenceId: 'synthetic-evidence-2',
                    recordedAt: '2026-01-02T00:00:00.000Z',
                }),
            ],
        }),
    );
}

function calendarV1(): CalendarVersion {
    return calendarVersion(calendar());
}

function calendarV2(): CalendarVersion {
    return calendarVersion(
        calendar({
            version: 2,
            recordedAt: '2026-01-06T00:00:00.000Z',
            supersedesVersion: 1,
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-05T23:59:59.000Z',
                expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4, DAY5],
            },
        }),
    );
}

function versionedContext(
    overrides: Partial<BacktestRunValidationContext> = {},
): BacktestRunValidationContext {
    return {
        datasets: [dataset()],
        universe: snapshotV2(),
        calendar: calendarV2(),
        corporateActions: [],
        universeSnapshotStore: createUniverseSnapshotStore([snapshotV1(), snapshotV2()]),
        calendarVersionStore: createCalendarVersionStore([calendarV1(), calendarV2()]),
        ...overrides,
    };
}

describe('versioned universe snapshots', () => {
    it('(1) the snapshot digest is deterministic and independent of membership order', () => {
        const first = snapshotV1();
        const twoMembers = [
            membership({ id: 'membership-1' }),
            membership({
                id: 'membership-2',
                instrumentId: 'instrument-2',
                sourceEvidenceId: 'synthetic-evidence-2',
            }),
        ];
        const orderA = snapshot(universe({ memberships: twoMembers }));
        const orderB = snapshot(universe({ memberships: [...twoMembers].reverse() }));
        // The same membership SET in a different order digests
        // identically; a different set digests differently.
        expect(orderA.contentDigest).toBe(orderB.contentDigest);
        expect(orderA.contentDigest).not.toBe(first.contentDigest);
        expect(
            computeUniverseSnapshotDigest({
                ...universe(),
                sourceName: 'Synthetic universe register',
                sourceEvidenceId: 'synthetic-universe-evidence-1',
            }),
        ).toBe(first.contentDigest);
        expect(() => {
            validateUniverseSnapshot(first);
        }).not.toThrow();
    });

    it('(2) a tampered membership, missing provenance or bad supersedes link fails snapshot validation', () => {
        const good = snapshotV1();
        expect(() => {
            validateUniverseSnapshot({
                ...good,
                memberships: [
                    membership({ id: 'membership-1', sourceEvidenceId: 'tampered-evidence' }),
                ],
            });
        }).toThrow(/contentDigest does not match/i);
        expect(() => {
            validateUniverseSnapshot({
                ...good,
                sourceEvidenceId: '',
            });
        }).toThrow(/sourceEvidenceId must be a non-empty string/i);
        const { sourceName: _dropped, ...noSourceName } = good;
        expect(() => {
            validateUniverseSnapshot(noSourceName);
        }).toThrow(/sourceName must be a non-empty string/i);
        expect(() => {
            validateUniverseSnapshot({ ...good, supersedesVersion: 1 });
        }).toThrow(/supersedesVersion must be earlier than its own version/i);
        expect(() => {
            validateUniverseSnapshot({ ...good, contentDigest: 'not-a-digest' });
        }).toThrow(/must be a lowercase SHA-256 hex digest/i);
        expect(() => {
            validateUniverseSnapshot({ ...good, unexpectedField: true });
        }).toThrow(/unknown field/i);
    });

    it('(3) the snapshot store enforces a complete contiguous lineage', () => {
        const store = createUniverseSnapshotStore([snapshotV2(), snapshotV1()]);
        expect(store.id).toBe('universe-1');
        expect(store.size).toBe(2);
        expect(store.versions).toEqual([1, 2]);
        expect(store.latest().version).toBe(2);
        expect(store.get(1)?.version).toBe(1);
        expect(store.get(3)).toBeUndefined();
        expect(store.isSuperseded(1)).toBe(true);
        expect(store.isSuperseded(2)).toBe(false);
        // A version gap: v1 + v3 with no v2.
        const v3 = snapshot(
            universe({
                version: 3,
                recordedAt: '2026-01-04T00:00:00.000Z',
                supersedesVersion: 2,
                memberships: [membership({ id: 'membership-1' })],
            }),
        );
        expect(() => {
            createUniverseSnapshotStore([snapshotV1(), v3]);
        }).toThrow(/no gaps/i);
        // Mixed universe ids.
        expect(() => {
            createUniverseSnapshotStore([
                snapshotV1(),
                snapshot(
                    universe({
                        id: 'universe-2',
                        version: 2,
                        recordedAt: '2026-01-03T00:00:00.000Z',
                        supersedesVersion: 1,
                    }),
                ),
            ]);
        }).toThrow(/one universe's lineage only/i);
        // Wrong supersedes link: v2 carries no supersedes link at all.
        expect(() => {
            createUniverseSnapshotStore([
                snapshotV1(),
                snapshot(universe({ version: 2, recordedAt: '2026-01-03T00:00:00.000Z' })),
            ]);
        }).toThrow(/must supersede version 1/i);
        // recordedAt going backwards with version (memberships
        // recorded before the earlier universe date so the universe
        // validator itself passes and the store rule is what fires).
        expect(() => {
            createUniverseSnapshotStore([
                snapshotV1(),
                snapshot(
                    universe({
                        version: 2,
                        recordedAt: '2025-12-01T00:00:00.000Z',
                        supersedesVersion: 1,
                        memberships: [
                            membership({
                                id: 'membership-1',
                                recordedAt: '2025-11-01T00:00:00.000Z',
                            }),
                        ],
                    }),
                ),
            ]);
        }).toThrow(/must not go backwards/i);
        // v1 carrying a supersedes link.
        expect(() => {
            createUniverseSnapshotStore([snapshot({ ...universe(), supersedesVersion: 0 })]);
        }).toThrow(/supersedesVersion must be a positive safe integer/i);
        // Empty store.
        expect(() => {
            createUniverseSnapshotStore([]);
        }).toThrow(/non-empty array/i);
        // Stored snapshots are frozen copies: mutating the caller's
        // object afterwards does not rewrite the stored version.
        const mutable = snapshotV1();
        const frozenStore = createUniverseSnapshotStore([mutable]);
        (mutable as { name: string }).name = 'Rewritten Name';
        expect(frozenStore.get(1)?.name).toBe('Synthetic universe');
        expect(Object.isFrozen(frozenStore.get(1))).toBe(true);
    });

    it('(4) resolveAtCutoff returns the latest version recorded by the cutoff, never "latest overall"', () => {
        const store = createUniverseSnapshotStore([snapshotV1(), snapshotV2()]);
        expect(store.resolveAtCutoff('2025-12-31T00:00:00.000Z')).toBeUndefined();
        expect(store.resolveAtCutoff('2026-01-01T00:00:00.000Z')?.version).toBe(1);
        expect(store.resolveAtCutoff('2026-01-02T00:00:00.000Z')?.version).toBe(1);
        expect(store.resolveAtCutoff('2026-01-05T00:00:00.000Z')?.version).toBe(1);
        expect(store.resolveAtCutoff('2026-01-06T00:00:00.000Z')?.version).toBe(2);
        expect(store.resolveAtCutoff(CUTOFF)?.version).toBe(2);
        expect(() => store.resolveAtCutoff('not-a-timestamp')).toThrow(
            /must be a canonical UTC ISO-8601 timestamp/i,
        );
    });
});

describe('versioned trading calendars', () => {
    it('(5) a calendar version rejects a non-NSE exchange, a non-1d interval and a tampered schedule', () => {
        expect(() => {
            validateCalendarVersion(calendarVersion(calendar({ exchange: 'BSE' })));
        }).toThrow(/NSE calendars only/i);
        expect(() => {
            validateCalendarVersion(calendarVersion(calendar({ interval: '1w' })));
        }).toThrow(/daily \(1d\) calendars only/i);
        const good = calendarV1();
        expect(() => {
            validateCalendarVersion({
                ...good,
                coverage: { ...good.coverage, expectedBarEndAt: [DAY1, DAY2, DAY3] },
            });
        }).toThrow(/contentDigest does not match/i);
        expect(() => {
            validateCalendarVersion(good);
        }).not.toThrow();
    });

    it('(6) the calendar store enforces the same lineage rules as the universe store', () => {
        const store = createCalendarVersionStore([calendarV2(), calendarV1()]);
        expect(store.id).toBe('calendar-1');
        expect(store.versions).toEqual([1, 2]);
        expect(store.latest().version).toBe(2);
        expect(store.resolveAtCutoff('2026-01-02T00:00:00.000Z')?.version).toBe(1);
        expect(store.resolveAtCutoff(CUTOFF)?.version).toBe(2);
        expect(store.isSuperseded(1)).toBe(true);
        const v3 = calendarVersion(
            calendar({
                version: 3,
                recordedAt: '2026-01-04T00:00:00.000Z',
                supersedesVersion: 2,
                coverage: {
                    startAt: '2025-12-31T00:00:00.000Z',
                    endAt: '2026-01-05T23:59:59.000Z',
                    expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4, DAY5],
                },
            }),
        );
        expect(() => {
            createCalendarVersionStore([calendarV1(), v3]);
        }).toThrow(/no gaps/i);
        expect(() => {
            createCalendarVersionStore([
                calendarV1(),
                calendarVersion(calendar({ version: 2, recordedAt: '2026-01-03T00:00:00.000Z' })),
            ]);
        }).toThrow(/must supersede version 1/i);
    });

    it('(7) diffCalendarVersions reports added and removed sessions, never merging schedules', () => {
        const removed = calendarVersion(
            calendar({
                version: 2,
                recordedAt: '2026-01-03T00:00:00.000Z',
                supersedesVersion: 1,
                coverage: {
                    startAt: '2025-12-31T00:00:00.000Z',
                    endAt: '2026-01-04T23:59:59.000Z',
                    expectedBarEndAt: [DAY1, DAY2, DAY4],
                },
            }),
        );
        const diff = diffCalendarVersions(calendarV1(), removed);
        expect(diff.addedSessions).toEqual([]);
        expect(diff.removedSessions).toEqual([DAY3]);
        expect(diff.coverageStartChanged).toBe(false);
        expect(diff.coverageEndChanged).toBe(false);
        expect(diff.summary).toMatch(/1 session\(s\) removed/);
        const added = diffCalendarVersions(calendarV1(), calendarV2());
        expect(added.addedSessions).toEqual([DAY5]);
        expect(added.removedSessions).toEqual([]);
        expect(added.coverageEndChanged).toBe(true);
        expect(() => {
            diffCalendarVersions(calendarV2(), calendarV1());
        }).toThrow(/target version must be later/i);
        expect(() => {
            diffCalendarVersions(calendarV1(), calendarVersion(calendar({ id: 'calendar-2' })));
        }).toThrow(/different calendars/i);
    });
});

describe('versioned references in run validation', () => {
    it('(8) a run pinning the latest versions at its cutoff passes with stores supplied', () => {
        expect(() => {
            validateBacktestRunConfiguration(
                configuration({ universeVersion: 2, calendarVersion: 2 }),
                versionedContext(),
            );
        }).not.toThrow();
        const report = resolveVersionedRunReferences(
            configuration({ universeVersion: 2, calendarVersion: 2 }),
            versionedContext(),
        );
        expect(report.passed).toBe(true);
        expect(report.universe.versioned).toBe(true);
        expect(report.universe.digestVerified).toBe(true);
        expect(report.universe.isLatestAtCutoff).toBe(true);
        expect(report.calendar.digestVerified).toBe(true);
        expect(report.calendar.isLatestAtCutoff).toBe(true);
    });

    it('(9) reproducing an old run at its original cutoff still resolves the old version', () => {
        // v2 was recorded 2026-01-06; a run with cutoff 2026-01-05
        // must still use v1, even though v2 exists in the store.
        const context = versionedContext({ universe: snapshotV1(), calendar: calendarV1() });
        expect(() => {
            validateBacktestRunConfiguration(
                configuration({
                    universeVersion: 1,
                    calendarVersion: 1,
                    recordedAtCutoff: '2026-01-05T00:00:00.000Z',
                }),
                context,
            );
        }).not.toThrow();
    });

    it('(10) pinning a superseded version while a newer one was knowable at the cutoff rejects the run', () => {
        expect(() => {
            validateBacktestRunConfiguration(
                configuration({ universeVersion: 1, calendarVersion: 1 }),
                versionedContext({ universe: snapshotV1(), calendar: calendarV1() }),
            );
        }).toThrow(/superseded at the run cutoff/i);
        const report = resolveVersionedRunReferences(
            configuration({ universeVersion: 1, calendarVersion: 1 }),
            versionedContext({ universe: snapshotV1(), calendar: calendarV1() }),
        );
        expect(report.passed).toBe(false);
        expect(report.universe.isLatestAtCutoff).toBe(false);
        expect(report.universe.latestVersionAtCutoff).toBe(2);
        expect(report.universe.supersededByVersion).toBe(2);
        expect(report.calendar.latestVersionAtCutoff).toBe(2);
    });

    it('(11) a pinned version that is not in the store, or a tampered supplied universe, rejects the run', () => {
        // The store holds only v1 while the run pins v2 (and the
        // context supplies the v2 snapshot): the bare id/version
        // match passes, so the versioned check is what rejects it.
        const storeMissingV2 = versionedContext({
            universe: snapshotV2(),
            universeSnapshotStore: createUniverseSnapshotStore([snapshotV1()]),
        });
        expect(() => {
            validateBacktestRunConfiguration(
                configuration({ universeVersion: 2, calendarVersion: 2 }),
                storeMissingV2,
            );
        }).toThrow(/not in the snapshot store/i);
        const tampered = {
            ...snapshotV2(),
            memberships: [
                membership({ id: 'membership-1', sourceEvidenceId: 'tampered-evidence' }),
                membership({
                    id: 'membership-2',
                    instrumentId: 'instrument-2',
                    sourceEvidenceId: 'synthetic-evidence-2',
                    recordedAt: '2026-01-02T00:00:00.000Z',
                }),
            ],
        };
        expect(() => {
            assertVersionedRunReferences(
                configuration({ universeVersion: 2, calendarVersion: 2 }),
                versionedContext({ universe: tampered }),
            );
        }).toThrow(/does not match the stored snapshot/i);
        const report = resolveVersionedRunReferences(
            configuration({ universeVersion: 2, calendarVersion: 2 }),
            versionedContext({ universe: tampered }),
        );
        expect(report.passed).toBe(false);
        expect(report.universe.digestVerified).toBe(false);
    });

    it('(12) without stores the previous behaviour is unchanged', () => {
        expect(() => {
            validateBacktestRunConfiguration(configuration(), {
                datasets: [dataset()],
                universe: universe(),
                calendar: calendar(),
                corporateActions: [],
            });
        }).not.toThrow();
        const report = resolveVersionedRunReferences(configuration(), {
            datasets: [dataset()],
            universe: universe(),
            calendar: calendar(),
            corporateActions: [],
        });
        expect(report.passed).toBe(true);
        expect(report.universe.versioned).toBe(false);
        expect(report.calendar.versioned).toBe(false);
    });
});

describe('combined quality gate follow-ups (cycle 4)', () => {
    it('(13) a selected instrument with no universe membership fails the gate', () => {
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe({ memberships: [] }),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(report.instruments[0]?.passed).toBe(false);
        expect(report.instruments[0]?.universeMembershipPassed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'universe-membership' &&
                    item.severity === 'error' &&
                    /no point-in-time included membership/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(14) a point-in-time selection against an incomplete universe fails the gate at run level', () => {
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe({ pointInTimeComplete: false }),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(report.passed).toBe(false);
        expect(
            report.findings.some(
                (item) =>
                    item.check === 'universe-membership' &&
                    item.datasetId === null &&
                    /not point-in-time-complete/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(15) a dataset whose coverage does not cover the run window fails the gate', () => {
        const short = dataset({
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-03T23:59:59.000Z',
                status: 'complete',
                expectedBarEndAt: [DAY1, DAY2, DAY3],
            },
            bars: dataset().bars.slice(0, 3),
        });
        const report = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [short],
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
                    item.severity === 'error' &&
                    /does not cover the run window/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(16) a dataset recorded after the run cutoff, or with an unreviewed license, fails the gate', () => {
        const late = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset({ recordedAt: '2026-01-15T00:00:00.000Z' })],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(late.passed).toBe(false);
        expect(
            late.findings.some(
                (item) =>
                    item.check === 'dataset-validation' &&
                    /after the run recordedAt cutoff/i.test(item.message),
            ),
        ).toBe(true);
        const unreviewed = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [
                        dataset({ source: { ...source, licenseStatus: 'unreviewed' as const } }),
                    ],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(unreviewed.passed).toBe(false);
        expect(
            unreviewed.findings.some(
                (item) =>
                    item.check === 'dataset-validation' &&
                    /license status is 'unreviewed'/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(17) a universe/calendar reference that does not match the configuration fails the gate at run level', () => {
        const universeMismatch = runDatasetQualityGate(
            gateInput({
                configuration: configuration({ universeVersion: 2 }),
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(universeMismatch.passed).toBe(false);
        expect(
            universeMismatch.findings.some(
                (item) =>
                    item.check === 'universe-membership' &&
                    item.datasetId === null &&
                    /does not match the supplied universe version/i.test(item.message),
            ),
        ).toBe(true);
        const calendarMismatch = runDatasetQualityGate(
            gateInput({
                configuration: configuration({ calendarVersion: 2 }),
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(calendarMismatch.passed).toBe(false);
        expect(
            calendarMismatch.findings.some(
                (item) =>
                    item.check === 'calendar' &&
                    item.datasetId === null &&
                    /does not match the supplied calendar version/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(18) a universe recorded after the cutoff, and a malformed calendar, fail the gate at run level', () => {
        const lateUniverse = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe({ recordedAt: '2026-01-15T00:00:00.000Z' }),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(lateUniverse.passed).toBe(false);
        expect(
            lateUniverse.findings.some(
                (item) =>
                    item.check === 'universe-membership' &&
                    /after the run recordedAt cutoff/i.test(item.message),
            ),
        ).toBe(true);
        // Calendar lists DAY4 but its own coverage window ends before
        // DAY4: contract-invalid, and the dataset schedule still
        // matches the calendar's session list, so only the new
        // calendar-validity check catches it.
        const malformedCalendar = calendar({
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-03T23:59:59.000Z',
                expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
            },
        });
        const malformed = runDatasetQualityGate(
            gateInput({
                context: {
                    datasets: [dataset()],
                    universe: universe(),
                    calendar: malformedCalendar,
                    corporateActions: [],
                },
            }),
        );
        expect(malformed.passed).toBe(false);
        expect(
            malformed.findings.some(
                (item) =>
                    item.check === 'calendar' &&
                    item.datasetId === null &&
                    /fails contract validation/i.test(item.message),
            ),
        ).toBe(true);
    });

    it('(19) a static-exploratory selection does not require universe membership, and a clean gate still passes', () => {
        const staticReport = runDatasetQualityGate(
            gateInput({
                configuration: configuration({
                    universeSelection: 'static-exploratory',
                    survivorshipBiasAcknowledged: true,
                }),
                context: {
                    datasets: [dataset()],
                    universe: universe({ memberships: [] }),
                    calendar: calendar(),
                    corporateActions: [],
                },
            }),
        );
        expect(staticReport.passed).toBe(true);
        expect(staticReport.instruments[0]?.universeMembershipPassed).toBe(true);
        const clean = runDatasetQualityGate(gateInput());
        expect(clean.passed).toBe(true);
        expect(clean.instruments[0]?.universeMembershipPassed).toBe(true);
        expect(clean.summary).toMatch(/universe-membership:pass/);
    });

    it('(20) checkInstrumentReadiness without run context is unchanged: no membership check runs', () => {
        const result = checkInstrumentReadiness({ dataset: dataset(), asOf: AS_OF });
        expect(result.passed).toBe(false); // no master supplied: fail-closed, as before
        expect(result.universeMembershipPassed).toBe(true);
    });
});

describe('versioned snapshots and calendars: cyclic content (cycle 5)', () => {
    it('(21) a cyclic membership fails snapshot validation with a clear error, not a stack overflow', () => {
        const cyclicMembership = membership({ id: 'membership-1' });
        (cyclicMembership as unknown as Record<string, unknown>)['self'] = cyclicMembership;
        expect(() =>
            computeUniverseSnapshotDigest({
                ...universe({ memberships: [cyclicMembership] }),
                sourceName: 'Synthetic universe register',
                sourceEvidenceId: 'synthetic-universe-evidence-1',
            }),
        ).toThrow(/cyclic/i);
        const good = snapshotV1();
        const stored = good.memberships[0] as unknown as Record<string, unknown>;
        stored['self'] = good.memberships[0];
        expect(() => {
            validateUniverseSnapshot(good);
        }).toThrow(/cyclic/i);
        // A merely shared (non-cyclic) reference still digests: the
        // same evidence object listed on two memberships is not a
        // cycle, and an acyclic snapshot still validates.
        const shared = { label: 'shared' };
        const first = membership({ id: 'membership-1' });
        const second = membership({
            id: 'membership-2',
            instrumentId: 'instrument-2',
            sourceEvidenceId: 'synthetic-evidence-2',
        });
        (first as unknown as Record<string, unknown>)['shared'] = shared;
        (second as unknown as Record<string, unknown>)['shared'] = shared;
        expect(() =>
            computeUniverseSnapshotDigest({
                ...universe({ memberships: [first, second] }),
                sourceName: 'Synthetic universe register',
                sourceEvidenceId: 'synthetic-universe-evidence-1',
            }),
        ).not.toThrow();
        expect(() => {
            validateUniverseSnapshot(snapshotV1());
        }).not.toThrow();
    });

    it('(22) a cyclic coverage fails calendar validation with a clear error, not a stack overflow', () => {
        const base = calendar();
        (base.coverage as unknown as Record<string, unknown>)['self'] = base.coverage;
        expect(() => computeCalendarVersionDigest(base)).toThrow(/cyclic/i);
        const good = calendarV1();
        (good.coverage as unknown as Record<string, unknown>)['self'] = good.coverage;
        expect(() => {
            validateCalendarVersion(good);
        }).toThrow(/cyclic/i);
        expect(() => {
            validateCalendarVersion(calendarV1());
        }).not.toThrow();
    });
});
