import { rehearseOfflineCopy } from './offline-rehearsal.js';
import { assertPrivateFilePermissions } from '../../../scripts/tests/private-file-permissions.mjs';
import { mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type {
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
} from '../src/contracts.js';
import type { VersionedUniverseCalendarStorageFaultPoint } from '../src/versioned-universe-calendar-storage.js';
import {
    VERSIONED_STORE_LIMITS,
    VersionedUniverseCalendarStore,
} from '../src/versioned-universe-calendar-storage.js';
import { VersionedUniverseCalendarWorkspace } from '../src/versioned-universe-calendar-workspace.js';
import type { CalendarVersion, UniverseSnapshot } from '../src/versioned-universe-calendar.js';
import {
    assertVersionedRunReferences,
    computeCalendarVersionDigest,
    computeUniverseSnapshotDigest,
} from '../src/versioned-universe-calendar.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Fixture shapes mirror versioned-universe-calendar.test.ts.
const digest = 'a'.repeat(64);
const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DAY5 = '2026-01-05T10:00:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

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

function snapshot(universeInput: BacktestUniverse): UniverseSnapshot {
    const base = {
        ...universeInput,
        sourceName: 'Synthetic universe register',
        sourceEvidenceId: 'synthetic-universe-evidence-1',
    };
    return { ...base, contentDigest: computeUniverseSnapshotDigest(base) };
}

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
        universeVersion: 2,
        universeSelection: 'point-in-time',
        survivorshipBiasAcknowledged: false,
        calendarId: 'calendar-1',
        calendarVersion: 2,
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

let roots: string[] = [];
let stores: VersionedUniverseCalendarStore[] = [];

async function openStore(
    faultInjector?: (point: VersionedUniverseCalendarStorageFaultPoint) => void,
): Promise<{ store: VersionedUniverseCalendarStore; root: string }> {
    const root = await mkdtemp(join(tmpdir(), 'pfo-versioned-store-'));
    roots.push(root);
    const store = new VersionedUniverseCalendarStore({
        catalogPath: join(root, 'catalog', 'versioned-store.sqlite'),
        artifactDirectory: join(root, 'artifacts'),
        ...(faultInjector ? { faultInjector } : {}),
    });
    stores.push(store);
    return { store, root };
}

afterEach(async () => {
    for (const store of stores) { store.close(); }
    stores = [];
    for (const root of roots) { await rm(root, { recursive: true, force: true }); }
    roots = [];
});

/** Locate the single stored artifact file under a test root (each test here stores one version first). */
async function findArtifactPath(root: string): Promise<string> {
    const digestRoot = join(root, 'artifacts', 'sha256');
    const level1 = await readdir(digestRoot);
    const level2 = await readdir(join(digestRoot, level1[0] as string));
    const files = await readdir(join(digestRoot, level1[0] as string, level2[0] as string));
    return join(digestRoot, level1[0] as string, level2[0] as string, files[0] as string);
}

describe('VersionedUniverseCalendarStore', () => {
    it('stores a universe snapshot and loads it back identical', async () => {
        const { store } = await openStore();
        const stored = await store.storeUniverseSnapshot(snapshotV1());
        expect(stored.id).toBe('universe-1');
        expect(stored.version).toBe(1);
        expect(stored.contentDigest).toBe(snapshotV1().contentDigest);
        expect(stored.recordedAt).toBe('2026-01-01T00:00:00.000Z');
        expect(stored.supersedesVersion).toBeNull();
        expect(stored.byteLength).toBeGreaterThan(0);
        expect(await store.loadUniverseSnapshot('universe-1', 1)).toEqual(snapshotV1());
        expect(store.listUniverseSnapshots()).toHaveLength(1);
        expect(store.listUniverseIds()).toEqual(['universe-1']);
        expect(await store.verifyUniverseSnapshot('universe-1', 1)).toEqual({ ok: true });
        expect(await store.checkIntegrity()).toMatchObject({ ok: true, referencedArtifacts: 1, verifiedArtifacts: 1 });
    });

    it('appends v2 and rebuilds the in-memory store with point-in-time resolution', async () => {
        const { store } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        await store.storeUniverseSnapshot(snapshotV2());
        const rebuilt = await store.loadUniverseSnapshotStore('universe-1');
        expect(rebuilt.versions).toEqual([1, 2]);
        expect(rebuilt.latest()).toEqual(snapshotV2());
        expect(rebuilt.resolveAtCutoff('2026-01-03T00:00:00.000Z')).toEqual(snapshotV1());
        expect(rebuilt.resolveAtCutoff(CUTOFF)).toEqual(snapshotV2());
        expect(rebuilt.isSuperseded(1)).toBe(true);
        expect(rebuilt.isSuperseded(2)).toBe(false);
    });

    it('storing the identical snapshot again is idempotent and returns the original record', async () => {
        const { store } = await openStore();
        const first = await store.storeUniverseSnapshot(snapshotV1());
        const second = await store.storeUniverseSnapshot(snapshotV1());
        expect(second).toEqual(first);
        expect(store.listUniverseSnapshots()).toHaveLength(1);
    });

    it('rejects a version gap, a first version above v1 and a backwards recordedAt', async () => {
        const { store } = await openStore();
        await expect(store.storeUniverseSnapshot(snapshotV2())).rejects.toThrow(
            /first stored version must be version 1/,
        );
        await store.storeUniverseSnapshot(snapshotV1());
        await expect(store.storeUniverseSnapshot(snapshot({
            ...universe({ version: 3, recordedAt: '2026-01-07T00:00:00.000Z', supersedesVersion: 2 }),
        }))).rejects.toThrow(/next stored version must be 2/);
        await expect(store.storeUniverseSnapshot(snapshot(
            universe({
                version: 2,
                recordedAt: '2025-12-31T00:00:00.000Z',
                supersedesVersion: 1,
                memberships: [membership({ id: 'membership-1', recordedAt: '2025-06-01T00:00:00.000Z' })],
            }),
        ))).rejects.toThrow(/must not go backwards/);
    });

    it('rejects a v1 that supersedes and a v2 that supersedes the wrong version', async () => {
        const { store } = await openStore();
        await expect(store.storeUniverseSnapshot(snapshot(
            universe({ supersedesVersion: 1 }),
        ))).rejects.toThrow(/cannot supersede/);
        await store.storeUniverseSnapshot(snapshotV1());
        await expect(store.storeUniverseSnapshot(snapshot(
            universe({ version: 2, recordedAt: '2026-01-06T00:00:00.000Z' }),
        ))).rejects.toThrow(/must supersede version 1/);
    });

    it('refuses a different snapshot under an already stored version', async () => {
        const { store } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        const conflicting = snapshot(universe({ name: 'A different universe name' }));
        await expect(store.storeUniverseSnapshot(conflicting)).rejects.toThrow(
            /already stored with a different content digest/,
        );
        expect(await store.loadUniverseSnapshot('universe-1', 1)).toEqual(snapshotV1());
    });

    it('rejects a tampered snapshot whose digest does not match its content', async () => {
        const { store } = await openStore();
        const tampered = { ...snapshotV1(), name: 'Tampered name' };
        await expect(store.storeUniverseSnapshot(tampered)).rejects.toThrow(/contentDigest does not match/);
        expect(store.listUniverseSnapshots()).toHaveLength(0);
    });

    it('stores calendar versions and rebuilds the calendar store, NSE/1d only', async () => {
        const { store } = await openStore();
        await store.storeCalendarVersion(calendarV1());
        await store.storeCalendarVersion(calendarV2());
        const rebuilt = await store.loadCalendarVersionStore('calendar-1');
        expect(rebuilt.versions).toEqual([1, 2]);
        expect(rebuilt.latest()).toEqual(calendarV2());
        expect(rebuilt.resolveAtCutoff('2026-01-03T00:00:00.000Z')).toEqual(calendarV1());
        expect(await store.loadCalendarVersion('calendar-1', 2)).toEqual(calendarV2());
        expect(store.listCalendarIds()).toEqual(['calendar-1']);
        await expect(store.storeCalendarVersion(calendarVersion(
            calendar({ id: 'calendar-bse', exchange: 'BSE' }),
        ))).rejects.toThrow(/NSE calendars only/);
        await expect(store.storeCalendarVersion(calendarVersion(
            calendar({ id: 'calendar-hourly', interval: '1h' }),
        ))).rejects.toThrow(/daily \(1d\) calendars only/);
    });

    it('persists across reopen: a new store on the same paths sees the stored lineage', async () => {
        const { store, root } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        await store.storeCalendarVersion(calendarV1());
        store.close();
        stores = stores.filter((item) => item !== store);
        const target = rehearseOfflineCopy(root, join('catalog', 'versioned-store.sqlite'));
        const restored = new VersionedUniverseCalendarStore({
            catalogPath: join(target, 'catalog', 'versioned-store.sqlite'),
            artifactDirectory: join(target, 'artifacts'),
        });
        stores.push(restored);
        expect((await restored.loadUniverseSnapshotStore('universe-1')).versions).toEqual([1]);
        expect((await restored.loadCalendarVersionStore('calendar-1')).versions).toEqual([1]);
        expect(await restored.checkIntegrity()).toMatchObject({ ok: true });
        const reopened = new VersionedUniverseCalendarStore({
            catalogPath: join(root, 'catalog', 'versioned-store.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
        });
        stores.push(reopened);
        expect((await reopened.loadUniverseSnapshotStore('universe-1')).versions).toEqual([1]);
        expect((await reopened.loadCalendarVersionStore('calendar-1')).versions).toEqual([1]);
        expect(await reopened.checkIntegrity()).toMatchObject({ ok: true });
    });

    it('never serves a corrupted artifact: load throws, verify reports, integrity flags it', async () => {
        const { store, root } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        const artifactPath = await findArtifactPath(root);
        const bytes = await readFile(artifactPath);
        const corrupted = Buffer.from(bytes);
        corrupted[corrupted.length - 2] = corrupted[corrupted.length - 2] === 0x30 ? 0x31 : 0x30;
        await writeFile(artifactPath, corrupted);
        await expect(store.loadUniverseSnapshot('universe-1', 1)).rejects.toThrow();
        expect((await store.verifyUniverseSnapshot('universe-1', 1)).ok).toBe(false);
        await expect(store.loadUniverseSnapshotStore('universe-1')).rejects.toThrow();
        const integrity = await store.checkIntegrity();
        expect(integrity.ok).toBe(false);
        expect(integrity.corruptArtifacts).toHaveLength(1);
        expect(integrity.catalogErrors).toHaveLength(1);
    });

    it('reports a deleted artifact as missing and never serves the version', async () => {
        const { store, root } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        await unlink(await findArtifactPath(root));
        await expect(store.loadUniverseSnapshot('universe-1', 1)).rejects.toThrow(/missing or corrupt/);
        const integrity = await store.checkIntegrity();
        expect(integrity.ok).toBe(false);
        expect(integrity.missingArtifacts).toHaveLength(1);
    });

    it('append-only triggers refuse direct catalog UPDATE and DELETE', async () => {
        const { store, root } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        const database = new DatabaseSync(join(root, 'catalog', 'versioned-store.sqlite'));
        try {
            expect(() => database.prepare(
                "UPDATE universe_snapshots SET recorded_at = '2020-01-01T00:00:00.000Z' WHERE universe_id = 'universe-1'",
            ).run()).toThrow(/immutable/);
            expect(() => database.prepare(
                "DELETE FROM universe_snapshots WHERE universe_id = 'universe-1'",
            ).run()).toThrow(/immutable/);
        } finally {
            database.close();
        }
        expect(await store.loadUniverseSnapshot('universe-1', 1)).toEqual(snapshotV1());
    });

    it('an interrupted commit leaves no catalog row and reports the orphaned artifact', async () => {
        const { store } = await openStore((point) => {
            if (point === 'before-version-commit') { throw new Error('simulated crash before commit'); }
        });
        await expect(store.storeUniverseSnapshot(snapshotV1())).rejects.toThrow('simulated crash before commit');
        expect(store.listUniverseSnapshots()).toHaveLength(0);
        const integrity = await store.checkIntegrity();
        expect(integrity.ok).toBe(true);
        expect(integrity.orphanArtifacts).toHaveLength(1);
        expect(integrity.referencedArtifacts).toBe(0);
    });

    it('refuses relative paths and paths inside the repository', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-versioned-store-paths-'));
        roots.push(root);
        expect(() => new VersionedUniverseCalendarStore({
            catalogPath: 'relative/catalog.sqlite',
            artifactDirectory: join(root, 'artifacts'),
        })).toThrow(/must be absolute/);
        expect(() => new VersionedUniverseCalendarStore({
            catalogPath: join(root, 'catalog.sqlite'),
            artifactDirectory: join(root, 'artifacts'),
            repositoryRoot: root,
        })).toThrow(/outside the repository/);
    });

    it('refuses to share a run catalog file', async () => {
        const { BacktestRunStore } = await import('../src/run-storage.js');
        const root = await mkdtemp(join(tmpdir(), 'pfo-versioned-store-shared-'));
        roots.push(root);
        const runStore = new BacktestRunStore({
            catalogPath: join(root, 'run-catalog', 'catalog.sqlite'),
            artifactDirectory: join(root, 'run-artifacts'),
        });
        try {
            expect(() => new VersionedUniverseCalendarStore({
                catalogPath: join(root, 'run-catalog', 'catalog.sqlite'),
                artifactDirectory: join(root, 'versioned-artifacts'),
            })).toThrow(/separate from the dataset and run catalogs/);
        } finally {
            runStore.close();
        }
    });

    it('creates the catalog with owner-only (0600) permissions under umask 022', async () => {
        const { root } = await openStore();
        await assertPrivateFilePermissions(join(root, 'catalog', 'versioned-store.sqlite'));
    });

    it('throws for an unknown universe or calendar instead of serving an empty store', async () => {
        const { store } = await openStore();
        await expect(store.loadUniverseSnapshotStore('no-such-universe')).rejects.toThrow(/No stored universe snapshots/);
        await expect(store.loadCalendarVersionStore('no-such-calendar')).rejects.toThrow(/No stored calendar versions/);
        expect((await store.verifyUniverseSnapshot('no-such-universe', 1)).ok).toBe(false);
    });

    it('disk-rebuilt stores drive run-reference validation: latest at cutoff passes, stale pin fails', async () => {
        const { store } = await openStore();
        await store.storeUniverseSnapshot(snapshotV1());
        await store.storeUniverseSnapshot(snapshotV2());
        await store.storeCalendarVersion(calendarV1());
        await store.storeCalendarVersion(calendarV2());
        const universeStore = await store.loadUniverseSnapshotStore('universe-1');
        const calendarStore = await store.loadCalendarVersionStore('calendar-1');
        const context: BacktestRunValidationContext = {
            datasets: [],
            universe: snapshotV2(),
            calendar: calendarV2(),
            universeSnapshotStore: universeStore,
            calendarVersionStore: calendarStore,
        };
        expect(() => { assertVersionedRunReferences(configuration(), context); }).not.toThrow();
        const staleContext: BacktestRunValidationContext = {
            ...context,
            universe: snapshotV1(),
            calendar: calendarV1(),
        };
        expect(() => {
            assertVersionedRunReferences(
                configuration({ universeVersion: 1, calendarVersion: 1 }),
                staleContext,
            );
        }).toThrow(/superseded at the run cutoff/);
    });
});

describe('VersionedUniverseCalendarWorkspace', () => {
    it('opens from environment overrides and round-trips a lineage', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-versioned-workspace-'));
        roots.push(root);
        const workspace = VersionedUniverseCalendarWorkspace.open({
            env: {
                PFO_BACKTEST_VERSIONED_CATALOG_PATH: join(root, 'catalog', 'versioned-store.sqlite'),
                PFO_BACKTEST_VERSIONED_ARTIFACT_DIRECTORY: join(root, 'artifacts'),
            },
        });
        try {
            await workspace.storeUniverseSnapshot(snapshotV1());
            await workspace.storeCalendarVersion(calendarV1());
            expect(workspace.listUniverseIds()).toEqual(['universe-1']);
            expect(workspace.listCalendarIds()).toEqual(['calendar-1']);
            expect((await workspace.loadUniverseSnapshotStore('universe-1')).latest()).toEqual(snapshotV1());
            expect(await workspace.checkIntegrity()).toMatchObject({ ok: true });
        } finally {
            workspace.close();
        }
    });

    it('requires both environment overrides together', () => {
        expect(() => VersionedUniverseCalendarWorkspace.open({
            env: { PFO_BACKTEST_VERSIONED_CATALOG_PATH: '/tmp/only-catalog.sqlite' },
        })).toThrow(/Set both PFO_BACKTEST_VERSIONED_CATALOG_PATH and PFO_BACKTEST_VERSIONED_ARTIFACT_DIRECTORY/);
    });
});

describe('VERSIONED_STORE_LIMITS', () => {
    it('caps stored versions at 16 MiB', () => {
        expect(VERSIONED_STORE_LIMITS.maxUniverseSnapshotBytes).toBe(16 * 1024 * 1024);
        expect(VERSIONED_STORE_LIMITS.maxCalendarVersionBytes).toBe(16 * 1024 * 1024);
    });
});
