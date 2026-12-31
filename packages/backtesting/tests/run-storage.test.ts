import { rehearseOfflineCopy } from './offline-rehearsal.js';
import { assertPrivateFilePermissions } from '../../../scripts/tests/private-file-permissions.mjs';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership
} from '../src/contracts.js';
import type { BacktestRunStorageFaultPoint } from '../src/run-storage.js';
import {
    BACKTEST_RUN_RECORD_FORMAT,
    BACKTEST_RUN_RECORD_FORMAT_VERSION,
    BacktestRunStore,
    canonicalizeBacktestRunRecord,
    canonicalizeJsonValue
} from '../src/run-storage.js';
import { BacktestRunWorkspace } from '../src/run-workspace.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';
import { BacktestDatasetStore } from '../src/storage.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The stored run results below are genuine `runSimulation()` outputs
// (engine simulation-v2-next-bar-open) over the same synthetic dataset
// the simulator tests use, so the store is exercised against real
// engine-shaped results rather than hand-built payloads.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN2 = '2026-01-02T00:00:00.000Z';
const OPEN4 = '2026-01-04T00:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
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
        ...overrides
    };
}

function membership(overrides: Partial<BacktestUniverseMembership> & { id: string }): BacktestUniverseMembership {
    return {
        instrumentId: 'instrument-1',
        status: 'included',
        effectiveFrom: '2025-01-01T00:00:00.000Z',
        availableAt: '2025-01-01T00:00:00.000Z',
        recordedAt: '2026-01-01T00:00:00.000Z',
        sourceEvidenceId: 'synthetic-evidence-1',
        ...overrides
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
    pointInTimeStatus: 'per-observation' as const
};

function dataset(): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        bars: [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ]
    };
}

function universe(): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })]
    };
}

function calendar(): BacktestTradingCalendar {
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        }
    };
}

function configuration(): BacktestRunConfiguration {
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
            id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest, supportedIntervals: ['1d']
        },
        execution: {
            signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0,
            maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire'
        },
        costModel: { id: 'costs-1', version: '1', currency: Currency.INR, implementationDigest: digest, parametersDigest: digest },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action'
    };
}

const strategyDescriptor = {
    id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest
};

function scriptedStrategy(script: Readonly<Record<string, readonly SimulationOrderIntent[]>>): SimulationStrategy {
    return {
        ...strategyDescriptor,
        evaluate: (view) => script[view.decisionAt] ?? []
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const
};

/**
 * A genuine engine result: buy 10 at DEC1 (fills OPEN2 at 100), sell 10
 * at DEC3 (fills OPEN4 at 90); final cash INR 9900. `buyQuantity` varies
 * the re-run so a second stored result differs.
 */
function runResult(buyQuantity = 10): SimulationRunResult {
    return runSimulation({
        configuration: configuration(),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        strategy: scriptedStrategy({
            [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: buyQuantity }],
            [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: buyQuantity }]
        }),
        executionAssumptions: zeroAssumptions
    });
}

const provenance = [{ id: 'dataset-1', version: 1, contentDigest: digest }];

const directories: string[] = [];
const stores: BacktestRunStore[] = [];
const workspaces: BacktestRunWorkspace[] = [];

async function createStore(
    faultInjector?: (point: BacktestRunStorageFaultPoint) => void
): Promise<{ store: BacktestRunStore; root: string; artifactDirectory: string }> {
    const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-runs-'));
    directories.push(root);
    const catalogDirectory = join(root, 'catalog');
    const artifactDirectory = join(root, 'artifacts');
    await mkdir(catalogDirectory, { recursive: true });
    const store = new BacktestRunStore({
        catalogPath: join(catalogDirectory, 'runs.sqlite'),
        artifactDirectory,
        ...(faultInjector ? { faultInjector } : {})
    });
    stores.push(store);
    return { store, root, artifactDirectory };
}

function artifactPath(artifactDirectory: string, id: string): string {
    return join(artifactDirectory, 'sha256', id.slice(0, 2), id.slice(2, 4), id + '.json');
}

afterEach(async () => {
    for (const workspace of workspaces.splice(0)) {
        workspace.close();
    }
    for (const store of stores.splice(0)) {
        store.close();
    }
    for (const directory of directories.splice(0)) {
        await rm(directory, { recursive: true, force: true });
    }
});

describe('BacktestRunStore', () => {
    it('stores a genuine simulated run result and reloads the exact record by its content digest', async () => {
        const { store } = await createStore();
        const config = configuration();
        const result = runResult();
        const canonicalJson = canonicalizeBacktestRunRecord(result, config);

        const saved = await store.storeRun(result, config, provenance);
        expect(saved.id).toBe(createHash('sha256').update(canonicalJson).digest('hex'));
        expect(saved).toMatchObject({
            configurationId: 'run-1',
            engineVersion: 'simulation-v2-next-bar-open',
            currency: 'INR',
            byteLength: Buffer.byteLength(canonicalJson),
            decisionCount: 4
        });
        expect(saved.storedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);

        // Byte-faithful round-trip: the stored canonical JSON is exactly what was written.
        expect(await store.loadRunJson(saved.id)).toBe(canonicalJson);
        const loaded = await store.loadRun(saved.id);
        expect(loaded).toEqual({ id: saved.id, configuration: config, result });
        expect(loaded.result.metrics.finalCashMinorUnits).toBe(990_000);
        expect(loaded.result.decisions[0]?.orders[0]?.executionAt).toBe(OPEN2);
        expect(loaded.result.decisions[2]?.orders[0]?.executionAt).toBe(OPEN4);
        expect(store.listRuns()).toEqual([saved]);
        expect(await store.verifyRun(saved.id)).toEqual({ ok: true });
        expect(await store.checkIntegrity()).toMatchObject({
            ok: true, referencedArtifacts: 1, verifiedArtifacts: 1,
            missingArtifacts: [], corruptArtifacts: [], orphanArtifacts: []
        });
        // The canonical form is key-sorted, so the record format marker leads the stored bytes.
        expect(canonicalJson.startsWith('{"configuration":')).toBe(true);
        expect(JSON.parse(canonicalJson) as unknown).toMatchObject({
            format: BACKTEST_RUN_RECORD_FORMAT,
            formatVersion: BACKTEST_RUN_RECORD_FORMAT_VERSION
        });
        expect(canonicalizeJsonValue({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
    });

    it('storing the identical run again is idempotent and rewrites nothing', async () => {
        const { store } = await createStore();
        const config = configuration();
        const result = runResult();
        const first = await store.storeRun(result, config, provenance);
        const second = await store.storeRun(result, config, provenance);
        expect(second).toEqual(first);
        expect(store.listRuns()).toHaveLength(1);
        expect(await store.loadRun(first.id)).toEqual({ id: first.id, configuration: config, result });
    });

    it('a re-run with a different result is a new record and the original is unchanged', async () => {
        const { store } = await createStore();
        const config = configuration();
        const firstResult = runResult(10);
        const secondResult = runResult(5);
        const first = await store.storeRun(firstResult, config, provenance);
        const second = await store.storeRun(secondResult, config, provenance);
        expect(second.id).not.toBe(first.id);
        expect(store.listRuns()).toHaveLength(2);
        expect((await store.loadRun(first.id)).result).toEqual(firstResult);
        expect((await store.loadRun(second.id)).result).toEqual(secondResult);
        expect((await store.loadRun(second.id)).result.metrics.finalCashMinorUnits).toBe(995_000);
    });

    it('rejects a run referencing an unknown dataset version', async () => {
        const { store } = await createStore();
        await expect(store.storeRun(runResult(), configuration(), [
            { id: 'dataset-1', version: 2, contentDigest: digest }
        ])).rejects.toThrow(/unknown dataset version/i);
        await expect(store.storeRun(runResult(), configuration(), [])).rejects.toThrow(/unknown dataset version/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a run whose claimed dataset digest does not match its provenance', async () => {
        const { store } = await createStore();
        await expect(store.storeRun(runResult(), configuration(), [
            { id: 'dataset-1', version: 1, contentDigest: 'c'.repeat(64) }
        ])).rejects.toThrow(/does not match its supplied provenance digest/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a run with a missing dataset digest', async () => {
        const { store } = await createStore();
        const result = structuredClone(runResult());
        (result.datasetVersions[0] as { contentDigest: string }).contentDigest = '';
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/SHA-256/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects non-canonical timestamps', async () => {
        const { store } = await createStore();
        const config = configuration();
        (config as { recordedAtCutoff: string }).recordedAtCutoff = '2026-01-10T00:00:00Z';
        const result = structuredClone(runResult());
        (result as { recordedAtCutoff: string }).recordedAtCutoff = '2026-01-10T00:00:00Z';
        await expect(store.storeRun(result, config, provenance)).rejects.toThrow(/canonical UTC ISO-8601/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a non-INR run currency', async () => {
        const { store } = await createStore();
        const config = configuration();
        (config as { currency: Currency }).currency = Currency.USD;
        (config.initialCapital as { currency: Currency }).currency = Currency.USD;
        (config.costModel as { currency: Currency }).currency = Currency.USD;
        const result = structuredClone(runResult());
        (result as { currency: Currency }).currency = Currency.USD;
        await expect(store.storeRun(result, config, provenance)).rejects.toThrow(/INR/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a result whose strategy does not match its configuration', async () => {
        const { store } = await createStore();
        const result = structuredClone(runResult());
        (result.strategy as { implementationDigest: string }).implementationDigest = 'c'.repeat(64);
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/does not match the strategy descriptor/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a result whose slippage does not match its configuration', async () => {
        const { store } = await createStore();
        const result = structuredClone(runResult());
        (result.executionAssumptions as { slippageBasisPoints: number }).slippageBasisPoints = 5;
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/slippage does not match/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a result whose metrics do not reconcile with its orders', async () => {
        const { store } = await createStore();
        const result = structuredClone(runResult());
        (result.metrics as { totalCostsMinorUnits: number }).totalCostsMinorUnits += 1;
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/total costs do not reconcile/i);
        const inconsistentCash = structuredClone(runResult());
        // Second decision: cash 900,000 against portfolio value
        // 1,010,000, so raising cash by one still leaves the value above
        // cash and reaches the cash-reconciliation check.
        const secondDecision = inconsistentCash.decisions[1];
        if (!secondDecision) { throw new Error('Synthetic run fixture is missing its second decision.'); }
        (secondDecision as { cashMinorUnits: number }).cashMinorUnits += 1;
        await expect(store.storeRun(inconsistentCash, configuration(), provenance))
            .rejects.toThrow(/decision cash does not reconcile/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('rejects a run result that exceeds the first-release size limit', async () => {
        const { store } = await createStore();
        const result = structuredClone(runResult());
        (result as { limitations: readonly string[] }).limitations = ['x'.repeat(17 * 1024 * 1024)];
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/16 MiB/i);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('fails verification on a tampered stored run and never repairs or serves it', async () => {
        const { store, artifactDirectory } = await createStore();
        const config = configuration();
        const result = runResult();
        const saved = await store.storeRun(result, config, provenance);
        const path = artifactPath(artifactDirectory, saved.id);
        const original = await readFile(path, 'utf8');
        const tampered = original.replace('simulation-v2-next-bar-open', 'simulation-v2-next-bar-opem');
        expect(tampered).not.toBe(original);
        expect(tampered.length).toBe(original.length);
        await writeFile(path, tampered, 'utf8');

        await expect(store.loadRun(saved.id)).rejects.toThrow(/missing or corrupt/i);
        await expect(store.loadRunJson(saved.id)).rejects.toThrow(/missing or corrupt/i);
        const verification = await store.verifyRun(saved.id);
        expect(verification.ok).toBe(false);
        expect(verification.reason).toMatch(/missing or corrupt/i);
        const integrity = await store.checkIntegrity();
        expect(integrity.ok).toBe(false);
        expect(integrity.corruptArtifacts).toEqual([saved.id]);
        expect(integrity.catalogErrors.some((error) => error.startsWith(saved.id))).toBe(true);
        // The tampered bytes are reported, never silently repaired.
        expect(await readFile(path, 'utf8')).toBe(tampered);
    });

    it('reports a missing referenced artifact and blocks loading it', async () => {
        const { store, artifactDirectory } = await createStore();
        const saved = await store.storeRun(runResult(), configuration(), provenance);
        await unlink(artifactPath(artifactDirectory, saved.id));

        await expect(store.loadRun(saved.id)).rejects.toThrow(/missing or corrupt/i);
        expect(await store.verifyRun(saved.id)).toMatchObject({ ok: false });
        expect(await store.checkIntegrity()).toMatchObject({
            ok: false, missingArtifacts: [saved.id], corruptArtifacts: []
        });
    });

    it('enforces append-only run records and artifacts at the SQLite boundary', async () => {
        const { store, root } = await createStore();
        const saved = await store.storeRun(runResult(), configuration(), provenance);
        const connection = new DatabaseSync(join(root, 'catalog', 'runs.sqlite'));
        try {
            const artifactUpdate = (): unknown => connection.prepare(
                'UPDATE run_artifacts SET byte_length = byte_length + 1 WHERE run_digest = ?'
            ).run(saved.id);
            const artifactDelete = (): unknown => connection.prepare(
                'DELETE FROM run_artifacts WHERE run_digest = ?'
            ).run(saved.id);
            const recordUpdate = (): unknown => connection.prepare(
                'UPDATE run_records SET configuration_id = ? WHERE run_digest = ?'
            ).run('tampered', saved.id);
            const recordDelete = (): unknown => connection.prepare(
                'DELETE FROM run_records WHERE run_digest = ?'
            ).run(saved.id);

            expect(artifactUpdate).toThrow(/run artifacts are immutable/i);
            expect(artifactDelete).toThrow(/run artifacts are immutable/i);
            expect(recordUpdate).toThrow(/run records are immutable/i);
            expect(recordDelete).toThrow(/run records are immutable/i);
        } finally {
            connection.close();
        }
        expect((await store.loadRun(saved.id)).result).toEqual(runResult());
    });

    it('exposes no delete, prune or expiry operation for stored runs', async () => {
        const { store } = await createStore();
        const saved = await store.storeRun(runResult(), configuration(), provenance);
        const exposed = [
            'deleteRun', 'deleteRuns', 'removeRun', 'pruneRuns', 'expireRuns',
            'deleteExpiredRuns', 'purgeRuns', 'delete', 'prune', 'expire'
        ];
        for (const name of exposed) {
            expect((store as unknown as Record<string, unknown>)[name]).toBeUndefined();
        }
        expect(Object.getOwnPropertyNames(Object.getPrototypeOf(store) as object)
            .filter((name) => /delete|prune|expire|purge|remove/i.test(name))).toEqual([]);
        expect(store.listRuns()).toEqual([saved]);
    });

    it('recovers cleanly from interruptions before run commit and reports the orphan artifact', async () => {
        const { store, root, artifactDirectory } = await createStore((point) => {
            if (point === 'before-run-commit') { throw new Error('simulated process interruption'); }
        });
        const result = runResult();
        const id = createHash('sha256')
            .update(canonicalizeBacktestRunRecord(result, configuration())).digest('hex');
        await expect(store.storeRun(result, configuration(), provenance)).rejects.toThrow(/simulated process interruption/i);
        expect(store.listRuns()).toHaveLength(0);
        expect(await readFile(artifactPath(artifactDirectory, id), 'utf8'))
            .toBe(canonicalizeBacktestRunRecord(result, configuration()));

        store.close();
        const reopened = new BacktestRunStore({
            catalogPath: join(root, 'catalog', 'runs.sqlite'), artifactDirectory
        });
        stores.push(reopened);
        const report = await reopened.checkIntegrity();
        expect(report.ok).toBe(true);
        expect(report.orphanArtifacts).toEqual([id]);
        expect(reopened.listRuns()).toHaveLength(0);
    });

    it('rejects relative paths and paths inside the repository', () => {
        expect(() => new BacktestRunStore({
            catalogPath: './runs.sqlite', artifactDirectory: '/tmp/pfo-run-artifacts'
        })).toThrow(/absolute/i);
        expect(() => new BacktestRunStore({
            catalogPath: join(process.cwd(), 'catalog', 'runs.sqlite'),
            artifactDirectory: '/tmp/pfo-run-artifacts'
        })).toThrow(/outside the repository/i);
    });

    it('creates the catalog with owner-only (0600) permissions under umask 022', async () => {
        const previousUmask = process.umask(0o022);
        try {
            const { root } = await createStore();
            await assertPrivateFilePermissions(join(root, 'catalog', 'runs.sqlite'));
        } finally {
            process.umask(previousUmask);
        }
    });

    it('refuses to share a dataset catalog file', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-run-catalog-guard-'));
        directories.push(root);
        const catalogPath = join(root, 'catalog', 'datasets.sqlite');
        const datasetStore = new BacktestDatasetStore({
            catalogPath,
            artifactDirectory: join(root, 'dataset-artifacts')
        });
        datasetStore.close();
        expect(() => new BacktestRunStore({
            catalogPath,
            artifactDirectory: join(root, 'run-artifacts')
        })).toThrow(/separate from the dataset catalog/i);
    });

    it('reports an unknown run id as not verified, without throwing', async () => {
        const { store } = await createStore();
        expect(await store.verifyRun('d'.repeat(64))).toEqual({
            ok: false, reason: 'Backtest run record was not found.'
        });
        expect(await store.verifyRun('not-a-digest')).toMatchObject({ ok: false });
        await expect(store.loadRun('d'.repeat(64))).rejects.toThrow(/not found/i);
    });

    it('detects unreferenced run artifacts without deleting them', async () => {
        const { store, artifactDirectory } = await createStore();
        const orphanBytes = Buffer.from('{"format":"PFO-BACKTEST-RUN-RESULT"}');
        const orphanDigest = createHash('sha256').update(orphanBytes).digest('hex');
        const path = artifactPath(artifactDirectory, orphanDigest);
        await mkdir(join(artifactDirectory, 'sha256', orphanDigest.slice(0, 2), orphanDigest.slice(2, 4)), { recursive: true });
        await writeFile(path, orphanBytes, { flag: 'wx', mode: 0o600 });

        const report = await store.checkIntegrity();
        expect(report.orphanArtifacts).toEqual([orphanDigest]);
        expect(await readFile(path)).toEqual(orphanBytes);
    });
});

describe('BacktestRunWorkspace', () => {
    it('opens from explicit run-path overrides and round-trips a run', async () => {
        const root = await mkdtemp(join(tmpdir(), 'pfo-backtest-run-workspace-'));
        directories.push(root);
        const repositoryRoot = await mkdtemp(join(tmpdir(), 'pfo-backtest-run-workspace-repo-'));
        directories.push(repositoryRoot);
        const workspace = BacktestRunWorkspace.open({
            env: {
                PFO_BACKTEST_RUN_CATALOG_PATH: join(root, 'catalog', 'runs.sqlite'),
                PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY: join(root, 'artifacts')
            },
            repositoryRoot
        });
        workspaces.push(workspace);
        const config = configuration();
        const result = runResult();
        const saved = await workspace.storeRun(result, config, provenance);
        expect((await workspace.loadRun(saved.id)).result).toEqual(result);
        expect(await workspace.loadRunJson(saved.id)).toBe(canonicalizeBacktestRunRecord(result, config));
        expect(workspace.listRuns()).toHaveLength(1);
        expect(await workspace.verifyRun(saved.id)).toEqual({ ok: true });
        expect((await workspace.checkIntegrity()).ok).toBe(true);
    });
});

describe('run-record outcome integrity audit probes', () => {
    it('refuses a fabricated CAGR / trade-statistics / exposure outcome', async () => {
        const { store } = await createStore();
        const genuine = runResult();
        const fabricatedCagr = {
            ...genuine,
            metrics: { ...genuine.metrics, cagr: 9.99, cagrUnavailableReason: null },
        };
        await expect(store.storeRun(fabricatedCagr, configuration(), provenance))
            .rejects.toThrow(/CAGR/i);
        const fabricatedStats = {
            ...genuine,
            metrics: {
                ...genuine.metrics,
                tradeStatistics: {
                    ...genuine.metrics.tradeStatistics,
                    totalRealizedMinorUnits: 999_999,
                },
            },
        };
        await expect(store.storeRun(fabricatedStats, configuration(), provenance))
            .rejects.toThrow(/realised|realized|gross/i);
        const fabricatedExposure = {
            ...genuine,
            metrics: { ...genuine.metrics, averageExposure: 0.01, averageExposureUnavailableReason: null },
        };
        await expect(store.storeRun(fabricatedExposure, configuration(), provenance))
            .rejects.toThrow(/exposure/i);
        // Mission R Day 3: a fabricated expectancy / streak is
        // refused the same way; genuine records carry the fields.
        const fabricatedExpectancy = {
            ...genuine,
            metrics: {
                ...genuine.metrics,
                tradeStatistics: {
                    ...genuine.metrics.tradeStatistics,
                    expectancyMinorUnits: 999_999,
                    expectancyMinorUnitsUnavailableReason: null,
                },
            },
        };
        await expect(store.storeRun(fabricatedExpectancy, configuration(), provenance))
            .rejects.toThrow(/expectancy/i);
        const fabricatedStreak = {
            ...genuine,
            metrics: {
                ...genuine.metrics,
                tradeStatistics: {
                    ...genuine.metrics.tradeStatistics,
                    maxConsecutiveWinningTrades: 99,
                },
            },
        };
        await expect(store.storeRun(fabricatedStreak, configuration(), provenance))
            .rejects.toThrow(/maxConsecutiveWinningTrades/);
        expect(store.listRuns()).toHaveLength(0);
    });

    it('refuses a decision outside the run window', async () => {
        const { store } = await createStore();
        const genuine = runResult();
        const shifted = {
            ...genuine,
            decisions: genuine.decisions.map((decision, index) => index === 0
                ? { ...decision, decisionAt: '2025-12-01T10:05:00.000Z',
                    orders: decision.orders.map((o) => ({ ...o, signalAt: '2025-12-01T10:05:00.000Z' })) }
                : decision),
        };
        await expect(store.storeRun(shifted, configuration(), provenance))
            .rejects.toThrow(/window|decision/i);
    });
});

it('keeps legacy timing records immutable when storing an otherwise identical aligned run', async () => {
    const { store } = await createStore();
    const config = configuration();
    const current = runResult();
    const legacy = { ...current, disclosures: current.disclosures.filter(line => !line.startsWith('OD-05 A')) };
    delete legacy.terminalTimingPolicy;
    const previous = await store.storeRun(legacy, config, provenance);
    const next = await store.storeRun(current, config, provenance);
    expect(next.id).not.toBe(previous.id);
    expect((await store.loadRun(previous.id)).result).toEqual(legacy);
    expect((await store.loadRun(next.id)).result.terminalTimingPolicy).toBe('last-decision-v1');
});

it('recovers synthetic runs and its artifacts from a verified offline transfer', async () => {
    const { store, root } = await createStore();
    await store.storeRun(runResult(), configuration(), provenance);
    const before = store.listRuns();
    expect(before).toHaveLength(1);
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const target = rehearseOfflineCopy(root, join('catalog', 'runs.sqlite'));
    const restored = new BacktestRunStore({
        catalogPath: join(target, 'catalog', 'runs.sqlite'),
        artifactDirectory: join(target, 'artifacts')
    });
    stores.push(restored);
    expect(restored.listRuns()).toEqual(before);
    expect((await restored.checkIntegrity()).ok).toBe(true);
});
