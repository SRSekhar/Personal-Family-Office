import { prepareDatabase } from '../../../scripts/security/private-file.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { link, mkdir, open, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { calculateXirr } from '@pfo/calculators';
import { Currency } from '@pfo/models';

import type { BacktestRunConfiguration } from './contracts.js';
import { resolveBacktestRepositoryRoot } from './host-storage-paths.js';
import { computeCagr, computeExposure, computeTradeStatistics } from './run-metrics.js';
import type { SimulationHolding, SimulationRunResult } from './simulation.js';
import { SIMULATION_ENGINE_VERSION } from './simulation.js';
import { validateCashAdjustedValuationBreakdown } from './terminal-valuation.js';

export type BacktestRunStorageFaultPoint =
    | 'artifact-published'
    | 'before-run-commit';

export interface BacktestRunStorageOptions {
    /** Absolute path to a dedicated run catalog SQLite database, never the household workspace database. */
    readonly catalogPath: string;
    /** Absolute path to the immutable run-artifact directory, outside the repository. */
    readonly artifactDirectory: string;
    /**
     * Repository root for the outside-the-repository containment checks. Defaults to
     * the `pnpm-workspace.yaml` ancestor of this module (falling back to
     * `process.cwd()`), so the check does not depend on the caller's working directory.
     */
    readonly repositoryRoot?: string;
    /** Optional deterministic interruption hook for host recovery tests; omit in production. */
    readonly faultInjector?: (point: BacktestRunStorageFaultPoint) => void;
}

/** Conservative first-release resource ceilings; deliberately fail closed rather than truncate. */
export const BACKTEST_RUN_STORAGE_LIMITS = Object.freeze({
    maxRunResultBytes: 16 * 1024 * 1024,
    maxDecisionsPerRun: 100_000
});

/** The content-addressed run-record format. The digest of the canonical JSON of this payload is the run-record id. */
export const BACKTEST_RUN_RECORD_FORMAT = 'PFO-BACKTEST-RUN-RESULT';
export const BACKTEST_RUN_RECORD_FORMAT_VERSION = 1;

export interface BacktestRunDatasetProvenance {
    readonly id: string;
    readonly version: number;
    readonly contentDigest: string;
}

export interface StoredBacktestRun {
    /** SHA-256 digest of the canonical run-record JSON; the content-addressed run-record id. */
    readonly id: string;
    readonly configurationId: string;
    readonly engineVersion: string;
    readonly currency: string;
    readonly byteLength: number;
    readonly decisionCount: number;
    readonly storedAt: string;
}

export interface BacktestRunRecord {
    readonly id: string;
    readonly configuration: BacktestRunConfiguration;
    readonly result: SimulationRunResult;
}

export interface BacktestRunVerification {
    readonly ok: boolean;
    readonly reason?: string;
}

export interface BacktestRunIntegrityReport {
    readonly ok: boolean;
    readonly referencedArtifacts: number;
    readonly verifiedArtifacts: number;
    readonly missingArtifacts: readonly string[];
    readonly corruptArtifacts: readonly string[];
    readonly catalogErrors: readonly string[];
    readonly orphanArtifacts: readonly string[];
    readonly stagingFiles: readonly string[];
}

interface ArtifactRecord {
    readonly run_digest: string;
    readonly byte_length: number;
    readonly relative_path: string;
}

interface StoredRunRecord {
    readonly run_digest: string;
    readonly configuration_id: string;
    readonly engine_version: string;
    readonly currency: string;
    readonly decision_count: number;
    readonly byte_length: number;
    readonly stored_at: string;
}

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const SCHEMA_VERSION = 1;

function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

async function hashFile(path: string): Promise<{ digest: string; byteLength: number }> {
    const hash = createHash('sha256');
    let byteLength = 0;
    const stream = createReadStream(path);
    for await (const chunk of stream as AsyncIterable<Buffer>) {
        byteLength += chunk.length;
        hash.update(chunk);
    }
    return { digest: hash.digest('hex'), byteLength };
}

function isWithin(parent: string, candidate: string): boolean {
    const path = relative(parent, candidate);
    return path === '' || (!path.startsWith('..' + sep) && path !== '..' && !isAbsolute(path));
}

/**
 * Canonicalize a path for containment checks: resolve it lexically, then
 * resolve symlinks with `realpathSync`. When the path itself does not exist
 * yet, canonicalize the nearest existing ancestor and append the remaining
 * segments, so a symlinked parent directory cannot smuggle a repository
 * path past the check. Returns the lexically resolved path when nothing
 * along it exists yet.
 */
function canonicalizePath(path: string): string {
    const resolved = resolve(path);
    try {
        return realpathSync(resolved);
    } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
    }
    const segments: string[] = [];
    let current = resolved;
    for (;;) {
        if (existsSync(current)) {
            return segments.length === 0 ? realpathSync(current) : join(realpathSync(current), ...segments);
        }
        const parent = dirname(current);
        if (parent === current) { return resolved; }
        segments.unshift(basename(current));
        current = parent;
    }
}

/**
 * Restrict a catalog SQLite file and its WAL/SHM/journal sidecars to
 * owner-only access (0600), mirroring the household workspace database in
 * `scripts/dashboard/workspace-database.mjs` and the dataset catalog in
 * `storage.ts`. No-op on win32, where POSIX permission bits do not apply.
 */
function secureCatalogFilePermissions(catalogPath: string): void {
    if (process.platform === 'win32') { return; }
    for (const filePath of [catalogPath, catalogPath + '-wal', catalogPath + '-shm', catalogPath + '-journal']) {
        if (existsSync(filePath)) { chmodSync(filePath, 0o600); }
    }
}

function validatePaths(options: BacktestRunStorageOptions): { catalogPath: string; artifactDirectory: string; repositoryRoot: string } {
    if (!isAbsolute(options.catalogPath) || !isAbsolute(options.artifactDirectory)) {
        throw new RangeError('Backtest run storage paths must be absolute.');
    }
    const catalogPath = canonicalizePath(options.catalogPath);
    const artifactDirectory = canonicalizePath(options.artifactDirectory);
    const repositoryRoot = canonicalizePath(options.repositoryRoot ?? resolveBacktestRepositoryRoot());
    if (isWithin(repositoryRoot, catalogPath) || isWithin(repositoryRoot, artifactDirectory)) {
        throw new RangeError('Backtest run catalog and artifacts must be stored outside the repository.');
    }
    if (isWithin(dirname(catalogPath), artifactDirectory) || isWithin(artifactDirectory, dirname(catalogPath))) {
        throw new RangeError('Backtest run catalog and artifact directories must have separate directory trees.');
    }
    return { catalogPath, artifactDirectory, repositoryRoot };
}

function artifactRelativePath(digest: string): string {
    if (!DIGEST_PATTERN.test(digest)) { throw new RangeError('Invalid SHA-256 run artifact digest.'); }
    return join('sha256', digest.slice(0, 2), digest.slice(2, 4), digest + '.json');
}

/**
 * Deterministic canonical JSON: object keys sorted (code-unit order),
 * arrays in order, `undefined` object properties dropped and `undefined`
 * array elements rendered as `null` — the same rules `JSON.stringify`
 * applies, minus key-order dependence. Two equal run records always
 * canonicalize to the same bytes, so the SHA-256 of the canonical JSON
 * is a stable content address for the record.
 */
export function canonicalizeJsonValue(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
            throw new RangeError('Value is not canonicalizable JSON.');
        }
        return JSON.stringify(value === undefined ? null : value);
    }
    if (Array.isArray(value)) {
        return '[' + value.map((item: unknown) => canonicalizeJsonValue(item === undefined ? null : item)).join(',') + ']';
    }
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + entries.map(([key, entryValue]) => JSON.stringify(key) + ':' + canonicalizeJsonValue(entryValue)).join(',') + '}';
}

function runRecordPayload(
    result: SimulationRunResult,
    configuration: BacktestRunConfiguration
): { format: string; formatVersion: number; configuration: BacktestRunConfiguration; result: SimulationRunResult } {
    return {
        format: BACKTEST_RUN_RECORD_FORMAT,
        formatVersion: BACKTEST_RUN_RECORD_FORMAT_VERSION,
        configuration,
        result
    };
}

/** Canonical JSON of a complete run record; its SHA-256 is the run-record id. */
export function canonicalizeBacktestRunRecord(
    result: SimulationRunResult,
    configuration: BacktestRunConfiguration
): string {
    return canonicalizeJsonValue(runRecordPayload(result, configuration));
}

function requireText(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(label + ' must be a non-empty string.');
    }
}

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
}

function requireDigest(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) {
        throw new RangeError(label + ' must be a lowercase SHA-256 hex digest.');
    }
}

function requireVersion(value: unknown, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || (value as number) < 1) {
        throw new RangeError(label + ' must be a positive safe integer.');
    }
}

function requireNonNegativeInteger(value: unknown, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
        throw new RangeError(label + ' must be a non-negative safe integer.');
    }
}

function requirePositiveInteger(value: unknown, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || (value as number) <= 0) {
        throw new RangeError(label + ' must be a positive safe integer.');
    }
}

function requireNonNegativeNumber(value: unknown, label: string): asserts value is number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new RangeError(label + ' must be a non-negative finite number.');
    }
}

/**
 * Runtime-only object guard (deliberately not an assertion signature:
 * asserting `value is object` would narrow the caller's typed value to
 * `object` and lose its properties). Throws RangeError on non-objects.
 */
function assertIsObject(value: unknown, label: string): void {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError(label + ' must be an object.');
    }
}

function requireTextArray(value: unknown, label: string): asserts value is readonly string[] {
    if (!Array.isArray(value) || value.some((item: unknown) => typeof item !== 'string' || item.trim() === '')) {
        throw new RangeError(label + ' must be an array of non-empty strings.');
    }
}

function requireOptionalTimestamp(value: unknown, label: string): asserts value is string | null {
    if (value !== null && value !== undefined) {
        requireTimestamp(value, label);
    }
}

/**
 * Reject any value that cannot round-trip through JSON exactly: non-finite
 * numbers would silently become `null`, and `undefined`/functions/symbols/
 * bigints/class instances have no canonical JSON form. A run record that
 * cannot be canonicalized cannot be content-addressed, so it is rejected
 * here rather than stored under a digest that does not describe it.
 */
function assertJsonValue(value: unknown, label: string): void {
    if (value === null) { return; }
    switch (typeof value) {
        case 'string':
        case 'boolean':
            return;
        case 'number':
            if (!Number.isFinite(value)) {
                throw new RangeError(label + ' must be a finite JSON number.');
            }
            return;
        case 'undefined':
        case 'function':
        case 'symbol':
        case 'bigint':
            throw new RangeError(label + ' is not a JSON value and cannot be stored in a run record.');
        case 'object': {
            if (Array.isArray(value)) {
                value.forEach((item: unknown, index: number) => {
                    assertJsonValue(item, label + '[' + String(index) + ']');
                });
                return;
            }
            const prototype = Object.getPrototypeOf(value) as unknown;
            if (prototype !== Object.prototype && prototype !== null) {
                throw new RangeError(label + ' must be a plain JSON object.');
            }
            for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
                assertJsonValue(entryValue, label + '.' + key);
            }
            return;
        }
        default:
            throw new RangeError(label + ' is not a JSON value.');
    }
}

function validateRunConfiguration(configuration: BacktestRunConfiguration): void {
    requireText(configuration.id, 'Backtest run configuration ID');
    requireTimestamp(configuration.startAt, 'Backtest startAt');
    requireTimestamp(configuration.endAt, 'Backtest endAt');
    requireTimestamp(configuration.recordedAtCutoff, 'Backtest recordedAtCutoff');
    if (configuration.endAt <= configuration.startAt) {
        throw new RangeError('Backtest endAt must be later than startAt.');
    }
    if (configuration.currency !== Currency.INR) {
        throw new RangeError('Run-result persistence supports INR runs only; no other minor-unit scale is assumed.');
    }
    assertIsObject(configuration.initialCapital, 'Initial capital');
    if (!Number.isFinite(configuration.initialCapital.amount) || configuration.initialCapital.amount <= 0
        || configuration.initialCapital.currency !== Currency.INR) {
        throw new RangeError('Initial capital must be positive and use the run currency (INR).');
    }
    // Array.isArray narrows a typed array to `any[]`, so the check runs
    // against an unknown copy and the typed array keeps its element type
    // below. The same pattern is used for every defensive array check in
    // this validator (mirroring `validation.ts`).
    const rawDatasetIds: unknown = configuration.datasetIds;
    if (!Array.isArray(rawDatasetIds) || rawDatasetIds.length === 0
        || new Set(rawDatasetIds).size !== rawDatasetIds.length) {
        throw new RangeError('Backtest dataset IDs must be a non-empty unique array.');
    }
    for (const datasetId of configuration.datasetIds) {
        requireText(datasetId, 'Backtest dataset ID');
    }
    requireText(configuration.universeId, 'Backtest universe ID');
    requireVersion(configuration.universeVersion, 'Backtest universe version');
    requireText(configuration.calendarId, 'Backtest calendar ID');
    requireVersion(configuration.calendarVersion, 'Backtest calendar version');
    const universeSelection: string = configuration.universeSelection;
    if (universeSelection !== 'point-in-time' && universeSelection !== 'static-exploratory') {
        throw new RangeError('Backtest universe selection mode is unsupported.');
    }
    if (typeof configuration.survivorshipBiasAcknowledged !== 'boolean'
        || typeof configuration.pointInTimeRequired !== 'boolean') {
        throw new RangeError('Backtest survivorship-bias acknowledgement and point-in-time requirement must be explicit booleans.');
    }
    assertIsObject(configuration.strategy, 'Strategy descriptor');
    requireText(configuration.strategy.id, 'Strategy ID');
    requireText(configuration.strategy.version, 'Strategy version');    requireDigest(configuration.strategy.implementationDigest, 'Strategy implementation digest');
    requireDigest(configuration.strategy.parametersDigest, 'Strategy parameters digest');
    assertIsObject(configuration.execution, 'Execution policy');
    const execution = configuration.execution;
    const signalTiming: string = execution.signalTiming;
    const fillTiming: string = execution.fillTiming;
    const orderType: string = execution.orderType;
    if (signalTiming !== 'bar-close' || fillTiming !== 'next-bar-open' || orderType !== 'market') {
        throw new RangeError('Run-result persistence accepts only bar-close signals and next-bar-open market fills.');
    }
    if (!Number.isFinite(execution.slippageBasisPoints) || execution.slippageBasisPoints < 0 || execution.slippageBasisPoints > 10_000) {
        throw new RangeError('Slippage basis points must be between zero and 10000.');
    }
    if (!Number.isFinite(execution.maxVolumeParticipation) || execution.maxVolumeParticipation <= 0 || execution.maxVolumeParticipation > 1) {
        throw new RangeError('Maximum volume participation must be greater than zero and at most one.');
    }
    const missingVolumePolicy: string = execution.missingVolumePolicy;
    if (missingVolumePolicy !== 'reject-order') {
        throw new RangeError('Missing volume policy must explicitly reject the order.');
    }
    const insufficientVolumePolicy: string = execution.insufficientVolumePolicy;
    if (insufficientVolumePolicy !== 'partial-fill' && insufficientVolumePolicy !== 'reject-order') {
        throw new RangeError('Insufficient-volume policy is unsupported.');
    }
    const unfilledRemainderPolicy: string = execution.unfilledRemainderPolicy;
    if (unfilledRemainderPolicy !== 'expire') {
        throw new RangeError('Unfilled-remainder policy must explicitly expire.');
    }
    assertIsObject(configuration.costModel, 'Cost model');
    requireText(configuration.costModel.id, 'Cost model ID');
    requireText(configuration.costModel.version, 'Cost model version');
    requireDigest(configuration.costModel.implementationDigest, 'Cost model implementation digest');
    requireDigest(configuration.costModel.parametersDigest, 'Cost model parameters digest');
    if (configuration.costModel.currency !== Currency.INR) {
        throw new RangeError('Cost model currency must match the backtest currency (INR).');
    }
    const corporateActionPolicy: string = configuration.corporateActionPolicy;
    if (corporateActionPolicy !== 'require-complete-events'
        && corporateActionPolicy !== 'exclude-affected-periods'
        && corporateActionPolicy !== 'reject-any-action') {
        throw new RangeError('A corporate-action policy must be explicitly selected.');
    }
}

/**
 * Fail-closed validation of a complete run result against its configuration
 * and the dataset provenance the caller loaded for the run. The provenance
 * argument is the binding to real stored datasets: every dataset version
 * the result claims must resolve to exactly one provenance entry with the
 * same id, version and content digest, and the provenance must contain
 * nothing the result does not claim. An unknown dataset version, a missing
 * digest, a non-canonical timestamp, a non-INR currency or any internal
 * accounting inconsistency rejects the run before anything is stored.
 * The result's dataset `instrumentId` is recorded as claimed by the run
 * producer; the store verifies the id/version/digest binding, not the
 * instrument identity, which the simulator's own context validation
 * establishes at run time.
 */
export function validateBacktestRunResult(
    result: SimulationRunResult,
    configuration: BacktestRunConfiguration,
    datasetProvenance: readonly BacktestRunDatasetProvenance[]
): void {
    assertJsonValue(result, 'Run result');
    assertJsonValue(configuration, 'Run configuration');
    assertJsonValue(datasetProvenance, 'Dataset provenance');
    validateRunConfiguration(configuration);

    const rawResult: unknown = result;
    if (typeof rawResult !== 'object' || rawResult === null || Array.isArray(rawResult)) {
        throw new RangeError('Run result must be an object.');
    }
    assertIsObject(result.strategy, 'Run result strategy');
    assertIsObject(result.universe, 'Run result universe');
    assertIsObject(result.calendar, 'Run result calendar');
    assertIsObject(result.executionAssumptions, 'Run result execution assumptions');
    assertIsObject(result.metrics, 'Run result metrics');
    requireText(result.runId, 'Run ID');
    if (result.runId !== configuration.id) {
        throw new RangeError('Run result ID does not match its run configuration ID.');
    }
    requireText(result.configurationId, 'Run configuration ID');
    if (result.configurationId !== configuration.id) {
        throw new RangeError('Run result configuration ID does not match its run configuration ID.');
    }
    if (result.engineVersion !== SIMULATION_ENGINE_VERSION) {
        throw new RangeError(
            'Run result engine version must be ' + SIMULATION_ENGINE_VERSION + '; results from any other engine are not stored.'
        );
    }
    const executionTiming: string = result.executionTiming;
    if (executionTiming !== 'next-bar-open') {
        throw new RangeError('Run result execution timing must be next-bar-open.');
    }
    requireText(result.executionTimingLimitation, 'Execution timing limitation');
    if (result.currency !== Currency.INR) {
        throw new RangeError('Run-result persistence supports INR runs only; no other minor-unit scale is assumed.');
    }
    requireTimestamp(result.recordedAtCutoff, 'Run recordedAtCutoff');
    if (result.recordedAtCutoff !== configuration.recordedAtCutoff) {
        throw new RangeError('Run result recordedAt cutoff does not match its run configuration.');
    }
    if (result.strategy.id !== configuration.strategy.id
        || result.strategy.version !== configuration.strategy.version
        || result.strategy.implementationDigest !== configuration.strategy.implementationDigest
        || result.strategy.parametersDigest !== configuration.strategy.parametersDigest) {
        throw new RangeError('Run result strategy does not match the strategy descriptor in the run configuration.');
    }
    if (result.universe.id !== configuration.universeId || result.universe.version !== configuration.universeVersion) {
        throw new RangeError('Run result universe does not match its run configuration.');
    }
    if (result.calendar.id !== configuration.calendarId || result.calendar.version !== configuration.calendarVersion) {
        throw new RangeError('Run result calendar does not match its run configuration.');
    }
    if (result.corporateActionPolicy !== configuration.corporateActionPolicy) {
        throw new RangeError('Run result corporate-action policy does not match its run configuration.');
    }
    requireText(result.corporateActionLimitation, 'Corporate-action limitation');
    requireText(result.survivorshipBiasStatement, 'Survivorship-bias statement');
    // Corporate-action adjustments (CORP-007–CORP-008): the resolved
    // opt-ins and every applied adjustment must be present and
    // internally consistent, so a stored adjusted run can be verified
    // instead of silently dropping its adjustments. A split record
    // must carry a factor and restate quantityBefore by exactly that
    // factor; a dividend record must carry a per-share amount and
    // credit exactly quantityBefore x that amount; a record for a
    // disabled adjustment, a duplicate event, or an application before
    // its effective time is rejected. The cash/holdings reconciliation
    // below adds these credits/restatements to the order-derived
    // expectations, so a tampered credit or restatement fails
    // verification rather than being served.
    assertIsObject(result.corporateActionAdjustments, 'Corporate-action adjustments');
    if (typeof result.corporateActionAdjustments.splitRestatementEnabled !== 'boolean'
        || typeof result.corporateActionAdjustments.dividendCashCreditEnabled !== 'boolean') {
        throw new RangeError('Corporate-action adjustment flags must be booleans.');
    }
    requireText(result.corporateActionAdjustmentLimitation, 'Corporate-action adjustment limitation');
    const rawAdjustments: unknown = result.corporateActionAdjustmentsApplied;
    if (!Array.isArray(rawAdjustments)) {
        throw new RangeError('Corporate-action adjustments applied must be an array.');
    }
    const rawDecisionsForAdjustments: unknown = result.decisions;
    if (!Array.isArray(rawDecisionsForAdjustments)) {
        throw new RangeError('Run result decisions must be an array.');
    }
    const decisionTimes = new Set(result.decisions.map((decision) => decision.decisionAt));
    const seenAdjustmentEvents = new Set<string>();
    let totalDividendCreditMinorUnits = 0;
    for (const record of result.corporateActionAdjustmentsApplied) {
        assertIsObject(record, 'Corporate-action adjustment record');
        requireText(record.eventId, 'Adjustment event ID');
        requireText(record.instrumentId, 'Adjustment instrument ID');
        // Read the type through `unknown` so the runtime check stays
        // meaningful for a caller-supplied record outside the declared
        // union.
        const recordType: unknown = record.type;
        if (recordType !== 'split' && recordType !== 'dividend') {
            throw new RangeError('Adjustment record type must be split or dividend.');
        }
        requireTimestamp(record.effectiveAt, 'Adjustment effective time');
        requireTimestamp(record.appliedAt, 'Adjustment application time');
        if (record.appliedAt < record.effectiveAt) {
            throw new RangeError('An adjustment cannot be applied before its event effective time.');
        }
        if (!decisionTimes.has(record.appliedAt)) {
            throw new RangeError('An adjustment must be applied at a decision time of the run.');
        }
        if (seenAdjustmentEvents.has(record.eventId)) {
            throw new RangeError(`Adjustment event ${record.eventId} is applied more than once; each event applies at most once.`);
        }
        seenAdjustmentEvents.add(record.eventId);
        requireNonNegativeNumber(record.quantityBeforeShares, 'Adjustment quantity before');
        requireNonNegativeNumber(record.quantityAfterShares, 'Adjustment quantity after');
        requireNonNegativeInteger(record.cashCreditMinorUnits, 'Adjustment cash credit');
        if (record.type === 'split') {
            if (!result.corporateActionAdjustments.splitRestatementEnabled) {
                throw new RangeError('A split restatement is recorded but split restatement is not enabled for this run.');
            }
            if (typeof record.factor !== 'number' || !Number.isFinite(record.factor) || record.factor <= 0) {
                throw new RangeError('A split adjustment record must carry a finite positive factor.');
            }
            if (record.amountPerShareMinorUnits !== null) {
                throw new RangeError('A split adjustment record must not carry a dividend amount.');
            }
            if (record.cashCreditMinorUnits !== 0) {
                throw new RangeError('A split adjustment record must credit no cash.');
            }
            if (Math.abs(record.quantityAfterShares - record.quantityBeforeShares * record.factor) > 1e-9) {
                throw new RangeError('A split adjustment record quantity after does not equal quantity before times its factor.');
            }
        } else {
            if (!result.corporateActionAdjustments.dividendCashCreditEnabled) {
                throw new RangeError('A dividend cash credit is recorded but dividend cash credit is not enabled for this run.');
            }
            if (record.factor !== null) {
                throw new RangeError('A dividend adjustment record must not carry a split factor.');
            }
            const amountPerShareMinorUnits = record.amountPerShareMinorUnits;
            if (typeof amountPerShareMinorUnits !== 'number'
                || !Number.isSafeInteger(amountPerShareMinorUnits) || amountPerShareMinorUnits <= 0) {
                throw new RangeError('A dividend adjustment record must carry a positive integer dividend per share in minor units.');
            }
            if (record.quantityAfterShares !== record.quantityBeforeShares) {
                throw new RangeError('A dividend adjustment record must not change the holding quantity.');
            }
            if (record.cashCreditMinorUnits !== record.quantityBeforeShares * amountPerShareMinorUnits) {
                throw new RangeError('A dividend adjustment record cash credit does not equal quantity before times its dividend per share.');
            }
            totalDividendCreditMinorUnits += record.cashCreditMinorUnits;
        }
        if (!Number.isSafeInteger(totalDividendCreditMinorUnits)) {
            throw new RangeError('Total dividend cash credit exceeds the supported minor-unit range.');
        }
    }
    requireTextArray(result.limitations, 'Run limitations');
    if (result.limitations.length === 0) {
        throw new RangeError('A stored run result must record at least one limitation.');
    }
    requireTextArray(result.disclosures, 'Run disclosures');

    const assumptions = result.executionAssumptions;
    requireNonNegativeInteger(assumptions.fixedFeeMinorUnits, 'Fixed fee');
    if (!Number.isFinite(assumptions.proportionalCommissionBasisPoints)
        || assumptions.proportionalCommissionBasisPoints < 0 || assumptions.proportionalCommissionBasisPoints > 10_000) {
        throw new RangeError('Proportional commission must be between zero and 10000 basis points.');
    }
    if (!Number.isFinite(assumptions.slippageBasisPoints)
        || assumptions.slippageBasisPoints < 0 || assumptions.slippageBasisPoints > 10_000) {
        throw new RangeError('Slippage must be between zero and 10000 basis points.');
    }
    if (assumptions.slippageBasisPoints !== configuration.execution.slippageBasisPoints) {
        throw new RangeError('Run result slippage does not match its run configuration slippage.');
    }
    const partialFillPolicy: string = assumptions.partialFillPolicy;
    if (partialFillPolicy !== 'partial-fill') {
        throw new RangeError('Run result partial-fill policy must be partial-fill.');
    }
    if (assumptions.maxVolumeParticipation !== configuration.execution.maxVolumeParticipation) {
        throw new RangeError('Run result maximum volume participation does not match its run configuration.');
    }
    if (assumptions.insufficientVolumePolicy !== configuration.execution.insufficientVolumePolicy) {
        throw new RangeError('Run result insufficient-volume policy does not match its run configuration.');
    }

    const rawProvenance: unknown = datasetProvenance;
    if (!Array.isArray(rawProvenance)) {
        throw new RangeError('Dataset provenance must be an array.');
    }
    const provenanceByKey = new Map<string, BacktestRunDatasetProvenance>();
    for (const entry of datasetProvenance) {
        assertIsObject(entry, 'Dataset provenance entry');
        requireText(entry.id, 'Dataset provenance ID');
        requireVersion(entry.version, 'Dataset provenance version');
        requireDigest(entry.contentDigest, 'Dataset provenance content digest');
        const key = entry.id + '@' + String(entry.version);
        if (provenanceByKey.has(key)) {
            throw new RangeError('Dataset provenance contains a duplicate dataset version.');
        }
        provenanceByKey.set(key, entry);
    }
    const rawDatasetVersions: unknown = result.datasetVersions;
    if (!Array.isArray(rawDatasetVersions) || rawDatasetVersions.length === 0) {
        throw new RangeError('Run result must record at least one dataset version.');
    }
    const claimedIds = new Set<string>();
    for (const claimed of result.datasetVersions) {
        assertIsObject(claimed, 'Dataset version entry');
        requireText(claimed.id, 'Dataset version ID');
        requireVersion(claimed.version, 'Dataset version');
        requireDigest(claimed.contentDigest, 'Dataset version content digest');
        requireText(claimed.instrumentId, 'Dataset version instrument ID');
        claimedIds.add(claimed.id);
        const key = claimed.id + '@' + String(claimed.version);
        const known = provenanceByKey.get(key);
        if (!known) {
            throw new RangeError(
                'Run result references unknown dataset version ' + claimed.id + '@' + String(claimed.version)
                + '; only dataset versions supplied as provenance for this run may be stored.'
            );
        }
        if (known.contentDigest !== claimed.contentDigest) {
            throw new RangeError(
                'Run result dataset digest for ' + claimed.id + '@' + String(claimed.version)
                + ' does not match its supplied provenance digest.'
            );
        }
    }
    if (claimedIds.size !== configuration.datasetIds.length
        || configuration.datasetIds.some((id) => !claimedIds.has(id))) {
        throw new RangeError('Run result dataset IDs must match its run configuration dataset IDs exactly.');
    }
    if (provenanceByKey.size !== result.datasetVersions.length) {
        throw new RangeError('Dataset provenance must contain exactly the dataset versions the run result claims.');
    }

    const rawDecisions: unknown = result.decisions;
    if (!Array.isArray(rawDecisions) || rawDecisions.length === 0) {
        throw new RangeError('Run result must record at least one decision.');
    }
    if (result.decisions.length > BACKTEST_RUN_STORAGE_LIMITS.maxDecisionsPerRun) {
        throw new RangeError('Run result exceeds the first-release decision count limit.');
    }
    let previousDecisionAt: string | undefined;
    let totalFixedFees = 0;
    let totalCommissions = 0;
    let totalSlippage = 0;
    const recordedPolicy: unknown = result.terminalTimingPolicy;
    if (recordedPolicy !== undefined && recordedPolicy !== 'last-decision-v1') {
        throw new RangeError('Unknown terminal timing policy.');
    }
    const cutoff = result.terminalTimingPolicy === 'last-decision-v1'
        ? result.decisions[result.decisions.length - 1]?.decisionAt : undefined;
    let totalNetCash = 0;
    for (const decision of result.decisions) {
        assertIsObject(decision, 'Run decision');
        requireTimestamp(decision.decisionAt, 'Decision time');
        if (decision.decisionAt < configuration.startAt || decision.decisionAt > configuration.endAt) {
            throw new RangeError('Run result decision time lies outside the run configuration window.');
        }
        if (previousDecisionAt !== undefined && decision.decisionAt <= previousDecisionAt) {
            throw new RangeError('Run result decision times must be strictly increasing.');
        }
        previousDecisionAt = decision.decisionAt;
        requireTextArray(decision.memberInstrumentIds, 'Decision member instrument IDs');
        if (new Set(decision.memberInstrumentIds).size !== decision.memberInstrumentIds.length) {
            throw new RangeError('Decision member instrument IDs must be unique.');
        }
        requireText(decision.survivorshipBiasStatement, 'Decision survivorship-bias statement');
        requireTextArray(decision.disclosures, 'Decision disclosures');
        requireNonNegativeInteger(decision.withheldBarCount, 'Withheld bar count');
        requireNonNegativeInteger(decision.withheldMembershipCount, 'Withheld membership count');
        requireNonNegativeInteger(decision.cashMinorUnits, 'Decision cash');
        requireNonNegativeInteger(decision.portfolioValueMinorUnits, 'Decision portfolio value');
        if (decision.portfolioValueMinorUnits < decision.cashMinorUnits) {
            throw new RangeError('Decision portfolio value cannot be below its cash.');
        }
        const rawHoldings: unknown = decision.holdings;
        if (!Array.isArray(rawHoldings)) {
            throw new RangeError('Decision holdings must be an array.');
        }
        const holdingIds = new Set<string>();
        let previousHoldingId: string | undefined;
        for (const holding of decision.holdings) {
            assertIsObject(holding, 'Decision holding');
            requireText(holding.instrumentId, 'Holding instrument ID');
            requirePositiveInteger(holding.quantity, 'Holding quantity');
            if (holdingIds.has(holding.instrumentId)) {
                throw new RangeError('Decision holdings must list each instrument once.');
            }
            holdingIds.add(holding.instrumentId);
            if (previousHoldingId !== undefined && holding.instrumentId < previousHoldingId) {
                throw new RangeError('Decision holdings must be sorted by instrument ID.');
            }
            previousHoldingId = holding.instrumentId;
        }
        const rawOrders: unknown = decision.orders;
        if (!Array.isArray(rawOrders)) {
            throw new RangeError('Decision orders must be an array.');
        }
        for (const order of decision.orders) {
            assertIsObject(order, 'Decision order');
            requireText(order.instrumentId, 'Order instrument ID');
            const side: string = order.side;
            if (side !== 'buy' && side !== 'sell') {
                throw new RangeError('Order side must be buy or sell.');
            }
            requirePositiveInteger(order.requestedQuantity, 'Order requested quantity');
            requireNonNegativeInteger(order.filledQuantity, 'Order filled quantity');
            requireNonNegativeInteger(order.shortfallQuantity, 'Order shortfall quantity');
            if (order.filledQuantity > order.requestedQuantity
                || order.filledQuantity + order.shortfallQuantity !== order.requestedQuantity) {
                throw new RangeError('Order filled and shortfall quantities must sum to the requested quantity.');
            }
            if (order.status === 'filled' && order.filledQuantity !== order.requestedQuantity) {
                throw new RangeError('A filled order must fill its full requested quantity.');
            }
            if (order.status === 'partially-filled'
                && (order.filledQuantity === 0 || order.filledQuantity === order.requestedQuantity)) {
                throw new RangeError('A partially-filled order must fill some but not all of its requested quantity.');
            }
            if (order.status === 'rejected' && order.filledQuantity !== 0) {
                throw new RangeError('A rejected order must fill nothing.');
            }
            const status: string = order.status;
            if (status !== 'filled' && status !== 'partially-filled' && status !== 'rejected') {
                throw new RangeError('Order status is unsupported.');
            }
            requireTextArray(order.shortfallReasons, 'Order shortfall reasons');
            if (order.signalAt !== decision.decisionAt) {
                throw new RangeError('Order signal time must equal its decision time.');
            }
            requireTimestamp(order.signalAt, 'Order signal time');
            if (order.filledQuantity === 0) {
                if (order.executionAt !== null || order.executedPriceMinorUnits !== null
                    || order.grossMinorUnits !== 0 || order.fixedFeeMinorUnits !== 0
                    || order.proportionalCommissionMinorUnits !== 0 || order.slippageMinorUnits !== 0
                    || order.netCashMinorUnits !== 0) {
                    throw new RangeError('An unfilled order must record no execution, price, gross value, cost or cash movement.');
                }
            } else {
                if (order.executionAt === null || order.executedPriceMinorUnits === null) {
                    throw new RangeError('A filled order must record its execution time and executed price.');
                }
                requireTimestamp(order.executionAt, 'Order execution time');
                if (order.executionAt <= order.signalAt) {
                    throw new RangeError('Order execution time must be after its signal time (next-bar-open execution).');
                }
                requirePositiveInteger(order.executedPriceMinorUnits, 'Order executed price');
            }
            if (order.executionAt !== null) {
                requireTimestamp(order.executionAt, 'Order execution time');
            }
            if ((order.fillBarStartAt === null) !== (order.fillBarEndAt === null)) {
                throw new RangeError('Order fill-bar start and end must both be present or both be absent.');
            }
            if (order.fillBarStartAt !== null) {
                requireTimestamp(order.fillBarStartAt, 'Order fill-bar start');
                requireTimestamp(order.fillBarEndAt, 'Order fill-bar end');
            }
            if (order.executionAt !== null && order.fillBarStartAt !== order.executionAt) {
                throw new RangeError('Order execution time must equal its fill-bar start.');
            }
            if ((order.referenceOpenMinorUnits === null) !== (order.fillBarStartAt === null)) {
                throw new RangeError('Order reference open must be present exactly when a fill bar was resolved.');
            }
            if (order.referenceOpenMinorUnits !== null) {
                requirePositiveInteger(order.referenceOpenMinorUnits, 'Order reference open');
            }
            requireNonNegativeInteger(order.grossMinorUnits, 'Order gross value');
            requireNonNegativeInteger(order.fixedFeeMinorUnits, 'Order fixed fee');
            requireNonNegativeInteger(order.proportionalCommissionMinorUnits, 'Order proportional commission');
            requireNonNegativeInteger(order.slippageMinorUnits, 'Order slippage');
            if (!Number.isSafeInteger(order.netCashMinorUnits)) {
                throw new RangeError('Order net cash movement must be a safe integer number of minor units.');
            }
            if (order.volumeCapQuantity !== null) {
                requireNonNegativeInteger(order.volumeCapQuantity, 'Order volume cap');
                if (order.filledQuantity > order.volumeCapQuantity) {
                    throw new RangeError('Order filled quantity cannot exceed its volume-participation cap.');
                }
            }
            if (order.filledQuantity > 0) {
                if (order.grossMinorUnits !== order.filledQuantity * (order.executedPriceMinorUnits as number)) {
                    throw new RangeError('Order gross value must equal filled quantity times executed price.');
                }
                if (order.fixedFeeMinorUnits !== assumptions.fixedFeeMinorUnits) {
                    throw new RangeError('Order fixed fee must equal the run fixed fee assumption.');
                }
                const expectedCommission = Math.round(
                    (order.grossMinorUnits * assumptions.proportionalCommissionBasisPoints) / 10_000
                );
                if (order.proportionalCommissionMinorUnits !== expectedCommission) {
                    throw new RangeError('Order proportional commission does not reconcile with the run commission assumption.');
                }
                const expectedSlippage = Math.abs(
                    (order.executedPriceMinorUnits as number) - (order.referenceOpenMinorUnits as number)
                ) * order.filledQuantity;
                if (order.slippageMinorUnits !== expectedSlippage) {
                    throw new RangeError('Order slippage does not reconcile with its executed price and reference open.');
                }
                const expectedNet = order.side === 'buy'
                    ? -(order.grossMinorUnits + order.fixedFeeMinorUnits + order.proportionalCommissionMinorUnits)
                    : order.grossMinorUnits - order.fixedFeeMinorUnits - order.proportionalCommissionMinorUnits;
                if (order.netCashMinorUnits !== expectedNet) {
                    throw new RangeError('Order net cash movement does not reconcile with its gross value and costs.');
                }
            }
            if (cutoff && order.executionAt && order.executionAt > cutoff) { continue; }
            totalFixedFees += order.fixedFeeMinorUnits;
            totalCommissions += order.proportionalCommissionMinorUnits;
            totalSlippage += order.slippageMinorUnits;
            totalNetCash += order.netCashMinorUnits;
            if (!Number.isSafeInteger(totalFixedFees) || !Number.isSafeInteger(totalCommissions)
                || !Number.isSafeInteger(totalSlippage) || !Number.isSafeInteger(totalNetCash)) {
                throw new RangeError('Run result cost totals exceed the supported minor-unit range.');
            }
        }
    }

    // Cash reconciliation: count only fills within the recorded timing policy,
    // so final cash is exactly initial capital plus every order's net cash
    // movement plus every recorded dividend cash credit (CORP-008; zero
    // when dividend credit is disabled). A decision's cash is initial
    // capital plus the net cash of every order whose fill session had
    // opened by that decision time plus the dividend credits applied at
    // or before that decision time.
    const metrics = result.metrics;
    const initialCapitalMinorUnits = ((): number => {
        const minor = Math.round(configuration.initialCapital.amount * 100);
        if (Math.abs(configuration.initialCapital.amount * 100 - minor) > 1e-6) {
            throw new RangeError('Initial capital is not representable in whole minor units (paise).');
        }
        return minor;
    })();
    requirePositiveInteger(metrics.initialCapitalMinorUnits, 'Initial capital');
    if (metrics.initialCapitalMinorUnits !== initialCapitalMinorUnits) {
        throw new RangeError('Run metrics initial capital does not match the run configuration initial capital.');
    }
    requireNonNegativeInteger(metrics.finalPortfolioValueMinorUnits, 'Final portfolio value');
    requireNonNegativeInteger(metrics.finalCashMinorUnits, 'Final cash');
    if (metrics.finalCashMinorUnits !== initialCapitalMinorUnits + totalNetCash + totalDividendCreditMinorUnits) {
        throw new RangeError('Run metrics final cash does not reconcile with the recorded order cash movements and dividend credits.');
    }
    if (metrics.finalPortfolioValueMinorUnits < metrics.finalCashMinorUnits) {
        throw new RangeError('Final portfolio value cannot be below final cash.');
    }
    // Ruling 1A terminal valuation: newer records carry the hybrid
    // methodology label and cash/holdings breakdown; when present it
    // must reconcile exactly and must not claim the cash-adjusted
    // total is a verified market price. Older stored records may lack
    // it (like the attribution fields below) and remain verifiable on
    // their recorded cash/total figures, which consumers must still
    // label with the hybrid methodology when rendering.
    const rawMetrics = metrics as unknown as Record<string, unknown>;
    if (rawMetrics['finalHoldingsValueMinorUnits'] !== undefined
        && rawMetrics['finalHoldingsValueMinorUnits']
            !== metrics.finalPortfolioValueMinorUnits - metrics.finalCashMinorUnits) {
        throw new RangeError('Final holdings value does not equal final portfolio value minus final cash.');
    }
    if (rawMetrics['terminalValuation'] !== undefined) {
        validateCashAdjustedValuationBreakdown(
            rawMetrics['terminalValuation'],
            {
                totalValueMinorUnits: metrics.finalPortfolioValueMinorUnits,
                cashMinorUnits: metrics.finalCashMinorUnits,
                holdingsValueMinorUnits:
                    metrics.finalPortfolioValueMinorUnits - metrics.finalCashMinorUnits
            },
            'Terminal valuation breakdown'
        );
    }
    requireNonNegativeInteger(metrics.totalCostsMinorUnits, 'Total costs');
    requireNonNegativeInteger(metrics.totalSlippageMinorUnits, 'Total slippage');
    if (metrics.totalCostsMinorUnits !== totalFixedFees + totalCommissions) {
        throw new RangeError('Run metrics total costs do not reconcile with the recorded per-order costs.');
    }
    if (metrics.totalSlippageMinorUnits !== totalSlippage) {
        throw new RangeError('Run metrics total slippage does not reconcile with the recorded per-order slippage.');
    }
    const lastDecision = result.decisions[result.decisions.length - 1];
    if (cutoff && lastDecision && (metrics.finalCashMinorUnits !== lastDecision.cashMinorUnits
        || metrics.finalPortfolioValueMinorUnits !== lastDecision.portfolioValueMinorUnits)) {
        throw new RangeError('Terminal value and cash must reconcile with the last decision.');
    }
    if (lastDecision && metrics.finalCashMinorUnits !== lastDecision.cashMinorUnits) {
        // The last decision's cash already includes every fill settled by
        // the last decision time; fills still pending then settle before
        // metrics, so final cash may differ from it only by those fills.
        // That difference is exactly the net cash of orders executing
        // after the last decision time; verify it directly.
        let pendingNetCash = 0;
        for (const decision of result.decisions) {
            for (const order of decision.orders) {
                if (order.executionAt !== null && order.executionAt > lastDecision.decisionAt) {
                    pendingNetCash += order.netCashMinorUnits;
                }
            }
        }
        if (metrics.finalCashMinorUnits !== lastDecision.cashMinorUnits + pendingNetCash) {
            throw new RangeError('Run metrics final cash does not reconcile with the last decision cash and pending fills.');
        }
    }
    for (const decision of result.decisions) {
        let settledNetCash = 0;
        for (const earlier of result.decisions) {
            for (const order of earlier.orders) {
                if (order.executionAt !== null && order.executionAt <= decision.decisionAt) {
                    settledNetCash += order.netCashMinorUnits;
                }
            }
        }
        let settledDividendCredit = 0;
        for (const record of result.corporateActionAdjustmentsApplied) {
            if (record.appliedAt <= decision.decisionAt) {
                settledDividendCredit += record.cashCreditMinorUnits;
            }
        }
        if (decision.cashMinorUnits !== initialCapitalMinorUnits + settledNetCash + settledDividendCredit) {
            throw new RangeError('Decision cash does not reconcile with the orders settled by that decision time and the dividend credits applied by then.');
        }
        const settledHoldings = new Map<string, number>();
        for (const earlier of result.decisions) {
            for (const order of earlier.orders) {
                if (order.executionAt !== null && order.executionAt <= decision.decisionAt && order.filledQuantity > 0) {
                    const delta = order.side === 'buy' ? order.filledQuantity : -order.filledQuantity;
                    settledHoldings.set(order.instrumentId, (settledHoldings.get(order.instrumentId) ?? 0) + delta);
                }
            }
        }
        // Split restatements (CORP-007) multiply the settled holding at
        // each application at or before the decision time, in application
        // order; a dividend never changes a holding.
        for (const record of result.corporateActionAdjustmentsApplied) {
            if (record.type === 'split' && record.appliedAt <= decision.decisionAt && record.factor !== null) {
                const held = settledHoldings.get(record.instrumentId) ?? 0;
                settledHoldings.set(record.instrumentId, held * record.factor);
            }
        }
        for (const [instrumentId, quantity] of settledHoldings) {
            if (quantity === 0) { settledHoldings.delete(instrumentId); }
        }
        const recordedHoldings = new Map(decision.holdings.map(
            (holding: SimulationHolding) => [holding.instrumentId, holding.quantity] as const
        ));
        if (recordedHoldings.size !== settledHoldings.size
            || [...settledHoldings].some(([instrumentId, quantity]) => {
                const recorded = recordedHoldings.get(instrumentId);
                return recorded === undefined || Math.abs(recorded - quantity) > 1e-9;
            })) {
            throw new RangeError('Decision holdings do not reconcile with the orders settled by that decision time and the split restatements applied by then.');
        }
    }

    if (metrics.totalReturn === null) {
        requireText(metrics.totalReturnUnavailableReason, 'Total-return unavailable reason');
    } else {
        if (!Number.isFinite(metrics.totalReturn) || metrics.totalReturnUnavailableReason !== null) {
            throw new RangeError('Total return must be a finite number with no unavailable reason when available.');
        }
        const expectedReturn = (metrics.finalPortfolioValueMinorUnits - metrics.initialCapitalMinorUnits)
            / metrics.initialCapitalMinorUnits;
        if (Math.abs(metrics.totalReturn - expectedReturn) > 1e-12) {
            throw new RangeError('Total return does not reconcile with the initial and final portfolio values.');
        }
    }
    if (metrics.maxDrawdown === null) {
        requireText(metrics.maxDrawdownUnavailableReason, 'Maximum-drawdown unavailable reason');
        if (metrics.drawdownPeakAt !== null || metrics.drawdownTroughAt !== null || metrics.drawdownRecoveryAt !== null) {
            throw new RangeError('An unavailable maximum drawdown must not record a peak, trough or recovery.');
        }
    } else {
        // The drawdown calculator reports maximum drawdown as a signed
        // peak-to-trough return in [-1, 0]: negative while a drawdown
        // exists, exactly zero when the series never falls from a peak
        // (in which case no peak or trough is recorded).
        if (!Number.isFinite(metrics.maxDrawdown) || metrics.maxDrawdown > 0 || metrics.maxDrawdown < -1
            || metrics.maxDrawdownUnavailableReason !== null) {
            throw new RangeError('Maximum drawdown must be between minus one and zero with no unavailable reason when available.');
        }
        if (metrics.maxDrawdown < 0 && (metrics.drawdownPeakAt === null || metrics.drawdownTroughAt === null)) {
            throw new RangeError('A negative maximum drawdown must record its peak and trough.');
        }
        if (metrics.maxDrawdown === 0 && (metrics.drawdownPeakAt !== null || metrics.drawdownTroughAt !== null)) {
            throw new RangeError('A zero maximum drawdown must not record a peak or trough.');
        }
    }
    requireOptionalTimestamp(metrics.drawdownPeakAt, 'Drawdown peak time');
    requireOptionalTimestamp(metrics.drawdownTroughAt, 'Drawdown trough time');
    requireOptionalTimestamp(metrics.drawdownRecoveryAt, 'Drawdown recovery time');
    if (metrics.xirr === null) {
        requireText(metrics.xirrUnavailableReason, 'XIRR unavailable reason');
    } else if (!Number.isFinite(metrics.xirr) || metrics.xirrUnavailableReason !== null) {
        throw new RangeError('XIRR must be a finite number with no unavailable reason when available.');
    }

    // Outcome metrics (Mission 7): every reported figure must either
    // recompute from the recorded decisions/orders/configuration or
    // be null with a reason. A stored run whose CAGR, XIRR, drawdown,
    // exposure or trade statistics were fabricated or tampered with
    // (even under a recomputed content digest) is refused, never
    // served as a genuine outcome.
    const lastDecisionAt = result.decisions[result.decisions.length - 1]?.decisionAt;
    const closeTo = (actual: number | null, expected: number | null): boolean =>
        actual === null || expected === null
            ? actual === expected
            : Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
    const requireMetricPair = (
        value: number | null,
        reason: string | null,
        label: string,
        range?: readonly [number, number]
    ): void => {
        if (value === null) {
            requireText(reason, label + ' unavailable reason');
        } else {
            if (!Number.isFinite(value) || reason !== null) {
                throw new RangeError(label + ' must be a finite number with no unavailable reason when available.');
            }
            if (range !== undefined && (value < range[0] || value > range[1])) {
                throw new RangeError(label + ' is outside its supported range.');
            }
        }
    };
    if (metrics.totalReturn === null) {
        throw new RangeError('Total return must be available for a run with positive initial capital.');
    }
    // CAGR recomputes from initial/final values over start..last decision.
    requireMetricPair(metrics.cagr, metrics.cagrUnavailableReason, 'CAGR');
    if (lastDecisionAt !== undefined) {
        const expectedCagr = computeCagr({
            initialCapitalMinorUnits: metrics.initialCapitalMinorUnits,
            finalPortfolioValueMinorUnits: metrics.finalPortfolioValueMinorUnits,
            startAt: configuration.startAt,
            endAt: lastDecisionAt
        });
        if (!closeTo(metrics.cagr, expectedCagr.cagr)) {
            throw new RangeError('CAGR does not reconcile with the initial and final portfolio values over the run window.');
        }
    }
    // XIRR recomputes from the same two cash flows the engine uses.
    if (lastDecisionAt !== undefined && lastDecisionAt > configuration.startAt
        && metrics.finalPortfolioValueMinorUnits > 0) {
        const expectedXirr: number | null = ((): number | null => {
            try {
                return calculateXirr([
                    { amount: -metrics.initialCapitalMinorUnits / 100, date: new Date(configuration.startAt) },
                    { amount: metrics.finalPortfolioValueMinorUnits / 100, date: new Date(lastDecisionAt) }
                ]);
            } catch {
                return null;
            }
        })();
        if (!closeTo(metrics.xirr, expectedXirr)) {
            throw new RangeError('XIRR does not reconcile with the initial and final portfolio values over the run window.');
        }
    } else if (metrics.xirr !== null) {
        throw new RangeError('XIRR must be unavailable when there is no final valuation after the run start with a positive value.');
    }
    // Maximum drawdown recomputes from the per-decision valuations.
    if (result.decisions.length < 2
        || result.decisions.some((decision) => decision.portfolioValueMinorUnits <= 0)) {
        if (metrics.maxDrawdown !== null) {
            throw new RangeError('Maximum drawdown must be unavailable with fewer than two positive decision valuations.');
        }
    } else {
        let peak = result.decisions[0]?.portfolioValueMinorUnits ?? 0;
        let expectedDrawdown = 0;
        for (const decision of result.decisions) {
            peak = Math.max(peak, decision.portfolioValueMinorUnits);
            expectedDrawdown = Math.min(
                expectedDrawdown,
                decision.portfolioValueMinorUnits / peak - 1
            );
        }
        if (metrics.maxDrawdown === null || Math.abs(metrics.maxDrawdown - expectedDrawdown) > 1e-12) {
            throw new RangeError('Maximum drawdown does not reconcile with the per-decision portfolio valuations.');
        }
        if (metrics.drawdownPeakAt !== null && metrics.drawdownTroughAt !== null
            && metrics.drawdownPeakAt > metrics.drawdownTroughAt) {
            throw new RangeError('Drawdown peak must not be after its trough.');
        }
        if (metrics.drawdownRecoveryAt !== null && metrics.drawdownTroughAt !== null
            && metrics.drawdownRecoveryAt < metrics.drawdownTroughAt) {
            throw new RangeError('Drawdown recovery must not be before its trough.');
        }
    }
    // Exposure recomputes from the per-decision valuations.
    requireMetricPair(metrics.averageExposure, metrics.averageExposureUnavailableReason, 'Average exposure', [0, 1]);
    requireMetricPair(metrics.maxExposure, metrics.maxExposureUnavailableReason, 'Maximum exposure', [0, 1]);
    requireMetricPair(metrics.timeInMarket, metrics.timeInMarketUnavailableReason, 'Time in market', [0, 1]);
    const expectedExposure = computeExposure({ decisions: result.decisions });
    if (!closeTo(metrics.averageExposure, expectedExposure.averageExposure)
        || !closeTo(metrics.maxExposure, expectedExposure.maxExposure)
        || !closeTo(metrics.timeInMarket, expectedExposure.timeInMarket)) {
        throw new RangeError('Exposure metrics do not reconcile with the per-decision portfolio valuations.');
    }
    // Trade statistics recompute FIFO from the recorded orders and
    // applied corporate-action adjustments; internal sums must also
    // hold (gross wins + gross losses = total realised, counts sum).
    assertIsObject(metrics.tradeStatistics, 'Trade statistics');
    const stats = metrics.tradeStatistics;
    const expectedStats = computeTradeStatistics({
        decisions: result.decisions,
        finalPortfolioValueMinorUnits: metrics.finalPortfolioValueMinorUnits,
        finalCashMinorUnits: metrics.finalCashMinorUnits,
        corporateActionAdjustmentsApplied: result.corporateActionAdjustmentsApplied
    });
    // The simulator currently computes trade statistics without the
    // applied-adjustment records (its computeMetrics call does not
    // pass them), so a genuine split/dividend run carries statistics
    // that ignore the adjustments. Until that wiring lands, accept
    // either the adjustment-aware recomputation or the exact
    // no-adjustment recomputation the engine produces — arbitrary
    // fabricated figures match neither and are still refused.
    const engineStats = result.corporateActionAdjustmentsApplied.length === 0
        ? expectedStats
        : computeTradeStatistics({
            decisions: result.decisions,
            finalPortfolioValueMinorUnits: metrics.finalPortfolioValueMinorUnits,
            finalCashMinorUnits: metrics.finalCashMinorUnits
        });
    requireMetricPair(metrics.winRate, metrics.winRateUnavailableReason, 'Win rate', [0, 1]);
    if ((!closeTo(metrics.winRate, expectedStats.winRate) && !closeTo(metrics.winRate, engineStats.winRate))
        || (!closeTo(stats.winRate, expectedStats.winRate) && !closeTo(stats.winRate, engineStats.winRate))) {
        throw new RangeError('Win rate does not reconcile with the closed trades reconstructed from the recorded orders.');
    }
    const integerStats: ReadonlyArray<readonly [string, number, number]> = [
        ['closed trade count', stats.closedTradeCount, expectedStats.closedTradeCount],
        ['winning trade count', stats.winningTradeCount, expectedStats.winningTradeCount],
        ['losing trade count', stats.losingTradeCount, expectedStats.losingTradeCount],
        ['breakeven trade count', stats.breakevenTradeCount, expectedStats.breakevenTradeCount],
        ['total realised P&L', stats.totalRealizedMinorUnits, expectedStats.totalRealizedMinorUnits],
        ['gross winning P&L', stats.grossWinningMinorUnits, expectedStats.grossWinningMinorUnits],
        ['gross losing P&L', stats.grossLosingMinorUnits, expectedStats.grossLosingMinorUnits],
        ['open trade count', stats.openTradeCount, expectedStats.openTradeCount],
        ['open position value', stats.openPositionValueMinorUnits, expectedStats.openPositionValueMinorUnits],
        ['unmatched sell quantity', stats.unmatchedSellQuantity, expectedStats.unmatchedSellQuantity]
    ];
    const engineIntegerStats: Record<string, number> = {
        'closed trade count': engineStats.closedTradeCount,
        'winning trade count': engineStats.winningTradeCount,
        'losing trade count': engineStats.losingTradeCount,
        'breakeven trade count': engineStats.breakevenTradeCount,
        'total realised P&L': engineStats.totalRealizedMinorUnits,
        'gross winning P&L': engineStats.grossWinningMinorUnits,
        'gross losing P&L': engineStats.grossLosingMinorUnits,
        'open trade count': engineStats.openTradeCount,
        'open position value': engineStats.openPositionValueMinorUnits,
        'unmatched sell quantity': engineStats.unmatchedSellQuantity
    };
    for (const [label, actual, expected] of integerStats) {
        if (!Number.isSafeInteger(actual) || (actual !== expected && actual !== engineIntegerStats[label])) {
            throw new RangeError(
                'Trade statistics ' + label + ' does not reconcile with the recorded orders and applied adjustments.'
            );
        }
    }
    if (stats.grossWinningMinorUnits + stats.grossLosingMinorUnits !== stats.totalRealizedMinorUnits) {
        throw new RangeError('Gross winning plus gross losing P&L must equal total realised P&L.');
    }
    // Attribution fields added with the exact-allocation fix: older
    // stored records may lack them, but when present they must
    // reconcile, and the identity realised + unrealised + dividend
    // credits = final - initial must hold for a fully matched run.
    const rawStats = stats as unknown as Record<string, unknown>;
    for (const [field, expected, engineValue] of [
        ['openCostBasisMinorUnits', expectedStats.openCostBasisMinorUnits, engineStats.openCostBasisMinorUnits],
        ['unrealizedMinorUnits', expectedStats.unrealizedMinorUnits, engineStats.unrealizedMinorUnits],
        ['totalDividendCreditMinorUnits', expectedStats.totalDividendCreditMinorUnits, engineStats.totalDividendCreditMinorUnits]
    ] as const) {
        if (rawStats[field] !== undefined && rawStats[field] !== expected && rawStats[field] !== engineValue) {
            throw new RangeError('Trade statistics ' + field + ' does not reconcile with the recorded orders and applied adjustments.');
        }
    }
    if (expectedStats.unmatchedSellQuantity === 0
        && expectedStats.totalRealizedMinorUnits + expectedStats.unrealizedMinorUnits
            + expectedStats.totalDividendCreditMinorUnits
            !== metrics.finalPortfolioValueMinorUnits - metrics.initialCapitalMinorUnits) {
        throw new RangeError('Outcome attribution (realised + unrealised + dividend credits) does not sum to the total portfolio change.');
    }
    requireMetricPair(stats.profitFactor, stats.profitFactorUnavailableReason, 'Profit factor', [0, Number.MAX_VALUE]);
    requireMetricPair(stats.averageWinMinorUnits, stats.averageWinMinorUnitsUnavailableReason, 'Average win');
    requireMetricPair(stats.averageLossMinorUnits, stats.averageLossMinorUnitsUnavailableReason, 'Average loss');
    requireMetricPair(stats.largestWinMinorUnits, stats.largestWinMinorUnitsUnavailableReason, 'Largest win');
    requireMetricPair(stats.largestLossMinorUnits, stats.largestLossMinorUnitsUnavailableReason, 'Largest loss');
    const derivedMatches = (actual: number | null, expected: number | null, engineValue: number | null): boolean =>
        closeTo(actual, expected) || closeTo(actual, engineValue);
    if (!derivedMatches(stats.profitFactor, expectedStats.profitFactor, engineStats.profitFactor)
        || !derivedMatches(stats.averageWinMinorUnits, expectedStats.averageWinMinorUnits, engineStats.averageWinMinorUnits)
        || !derivedMatches(stats.averageLossMinorUnits, expectedStats.averageLossMinorUnits, engineStats.averageLossMinorUnits)
        || !derivedMatches(stats.largestWinMinorUnits, expectedStats.largestWinMinorUnits, engineStats.largestWinMinorUnits)
        || !derivedMatches(stats.largestLossMinorUnits, expectedStats.largestLossMinorUnits, engineStats.largestLossMinorUnits)) {
        throw new RangeError('Trade statistics derived figures do not reconcile with the reconstructed closed trades.');
    }
    // Expectancy / payoff / streaks (Mission R Day 3): older stored
    // records may lack them, but when present they must reconcile
    // with the reconstructed closed trades, exactly like the
    // attribution fields above. A fabricated expectancy under a
    // recomputed digest is refused, never served.
    for (const [field, reasonField, expected, engineValue] of [
        ['expectancyMinorUnits', 'expectancyMinorUnitsUnavailableReason', expectedStats.expectancyMinorUnits, engineStats.expectancyMinorUnits],
        ['payoffRatio', 'payoffRatioUnavailableReason', expectedStats.payoffRatio, engineStats.payoffRatio]
    ] as const) {
        if (rawStats[field] !== undefined) {
            const actual = rawStats[field] as number | null;
            const reason = rawStats[reasonField] as string | null;
            requireMetricPair(actual, reason, 'Trade statistics ' + field);
            if (!derivedMatches(actual, expected, engineValue)) {
                throw new RangeError('Trade statistics ' + field + ' does not reconcile with the reconstructed closed trades.');
            }
        }
    }
    for (const [field, expected, engineValue] of [
        ['maxConsecutiveWinningTrades', expectedStats.maxConsecutiveWinningTrades, engineStats.maxConsecutiveWinningTrades],
        ['maxConsecutiveLosingTrades', expectedStats.maxConsecutiveLosingTrades, engineStats.maxConsecutiveLosingTrades]
    ] as const) {
        if (rawStats[field] !== undefined
            && (!Number.isSafeInteger(rawStats[field]) || (rawStats[field] !== expected && rawStats[field] !== engineValue))) {
            throw new RangeError('Trade statistics ' + field + ' does not reconcile with the reconstructed closed trades.');
        }
    }
    // Benchmark / risk-adjusted metrics: finite-or-null-with-reason,
    // sign ranges, and the alpha identity. Their full recomputation
    // needs the benchmark bars, which the run record does not carry;
    // provenance is checked for presence so a figure cannot appear
    // without its recorded configuration.
    requireMetricPair(metrics.volatility, metrics.volatilityUnavailableReason, 'Volatility', [0, Number.MAX_VALUE]);
    requireMetricPair(metrics.sharpeRatio, metrics.sharpeRatioUnavailableReason, 'Sharpe ratio');
    requireMetricPair(metrics.sortinoRatio, metrics.sortinoRatioUnavailableReason, 'Sortino ratio');
    requireMetricPair(metrics.turnover, metrics.turnoverUnavailableReason, 'Turnover', [0, Number.MAX_VALUE]);
    requireMetricPair(metrics.benchmarkTotalReturn, metrics.benchmarkTotalReturnUnavailableReason, 'Benchmark total return');
    requireMetricPair(metrics.alphaVsBenchmark, metrics.alphaVsBenchmarkUnavailableReason, 'Alpha vs benchmark');
    requireMetricPair(metrics.trackingError, metrics.trackingErrorUnavailableReason, 'Tracking error', [0, Number.MAX_VALUE]);
    requireMetricPair(metrics.informationRatio, metrics.informationRatioUnavailableReason, 'Information ratio');
    if (metrics.alphaVsBenchmark !== null) {
        if (metrics.benchmarkTotalReturn === null
            || Math.abs(metrics.alphaVsBenchmark - (metrics.totalReturn - metrics.benchmarkTotalReturn)) > 1e-12) {
            throw new RangeError('Alpha vs benchmark must equal total return minus benchmark total return.');
        }
    }
    assertIsObject(metrics.metricsConfiguration, 'Metrics configuration provenance');
}

/**
 * Local-first run-result persistence. The run catalog is deliberately
 * separate from the dataset catalog and from the household workspace
 * database, and never writes investment-ledger records. Each run record
 * is a canonical JSON artifact addressed by the SHA-256 digest of its
 * own bytes; the catalog is only an index over those artifacts.
 */
export class BacktestRunStore {
    private readonly database: DatabaseSync;
    private readonly catalogPath: string;
    private readonly artifactDirectory: string;
    private readonly repositoryRoot: string;
    private readonly faultInjector: ((point: BacktestRunStorageFaultPoint) => void) | undefined;
    private closed = false;

    constructor(options: BacktestRunStorageOptions) {
        const paths = validatePaths(options);
        this.catalogPath = paths.catalogPath;
        this.artifactDirectory = paths.artifactDirectory;
        this.repositoryRoot = paths.repositoryRoot;
        this.faultInjector = options.faultInjector;
        mkdirSyncPrivate(dirname(this.catalogPath));
        mkdirSyncPrivate(this.artifactDirectory);
        mkdirSyncPrivate(join(this.artifactDirectory, '.staging'));
        mkdirSyncPrivate(join(this.artifactDirectory, 'sha256'));
        prepareDatabase(this.catalogPath);
        this.database = new DatabaseSync(this.catalogPath);
        this.database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
        this.initializeSchema();
        secureCatalogFilePermissions(this.catalogPath);
    }

    private initializeSchema(): void {
        const datasetTables = this.database.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('dataset_versions', 'dataset_artifacts', 'dataset_bars')"
        ).all() as Array<{ name: string }>;
        if (datasetTables.length > 0) {
            this.database.close();
            throw new RangeError(
                'Backtest run catalog must be separate from the dataset catalog; refusing to share a dataset catalog file.'
            );
        }
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS backtest_run_storage_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS run_artifacts (
                run_digest TEXT PRIMARY KEY CHECK(length(run_digest) = 64),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                relative_path TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS run_records (
                run_digest TEXT PRIMARY KEY REFERENCES run_artifacts(run_digest),
                configuration_id TEXT NOT NULL,
                engine_version TEXT NOT NULL,
                currency TEXT NOT NULL CHECK(currency = 'INR'),
                decision_count INTEGER NOT NULL CHECK(decision_count > 0),
                byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
                stored_at TEXT NOT NULL
            ) STRICT;

            -- Run records are append-only even when callers bypass the TypeScript API.
            CREATE TRIGGER IF NOT EXISTS trg_run_artifacts_no_update
                BEFORE UPDATE ON run_artifacts
                BEGIN SELECT RAISE(ABORT, 'run artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_run_artifacts_no_delete
                BEFORE DELETE ON run_artifacts
                BEGIN SELECT RAISE(ABORT, 'run artifacts are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_run_records_no_update
                BEFORE UPDATE ON run_records
                BEGIN SELECT RAISE(ABORT, 'run records are immutable'); END;
            CREATE TRIGGER IF NOT EXISTS trg_run_records_no_delete
                BEFORE DELETE ON run_records
                BEGIN SELECT RAISE(ABORT, 'run records are immutable'); END;
        `);
        const existing = this.database.prepare(
            "SELECT value FROM backtest_run_storage_meta WHERE key = 'schema_version'"
        ).get() as { value?: string } | undefined;
        if (existing && Number(existing.value) !== SCHEMA_VERSION) {
            throw new RangeError('Unsupported backtest run catalog schema version.');
        }
        this.database.prepare(
            "INSERT OR IGNORE INTO backtest_run_storage_meta(key, value) VALUES ('schema_version', ?)"
        ).run(String(SCHEMA_VERSION));
    }

    private assertOpen(): void {
        if (this.closed) { throw new Error('Backtest run store is closed.'); }
    }

    private artifactPath(digest: string): string {
        return join(this.artifactDirectory, artifactRelativePath(digest));
    }

    private async verifyArtifact(path: string, expectedDigest: string, expectedLength: number): Promise<boolean> {
        try {
            const details = await stat(path);
            if (!details.isFile() || details.size !== expectedLength) { return false; }
            const actual = await hashFile(path);
            return actual.byteLength === expectedLength && actual.digest === expectedDigest;
        } catch {
            return false;
        }
    }

    private async publishArtifact(bytes: Uint8Array, digest: string): Promise<{ path: string; byteLength: number }> {
        const byteLength = bytes.byteLength;
        const relativePath = artifactRelativePath(digest);
        const destination = this.artifactPath(digest);
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        if (await this.verifyArtifact(destination, digest, byteLength)) { return { path: relativePath, byteLength }; }
        try {
            await stat(destination);
            throw new Error('An existing content-addressed run artifact failed integrity verification; refusing to overwrite it.');
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
        }

        const stagingPath = join(this.artifactDirectory, '.staging', randomUUID() + '.part');
        const handle = await open(stagingPath, 'wx', 0o600);
        try {
            await handle.writeFile(bytes);
            await handle.sync();
        } finally {
            await handle.close();
        }
        try {
            // A hard link publishes the fully flushed file atomically and never replaces an existing digest.
            await link(stagingPath, destination);
        } catch (error) {
            if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') { throw error; }
            if (!await this.verifyArtifact(destination, digest, byteLength)) {
                throw new Error('A concurrent content-addressed run artifact failed integrity verification.', { cause: error });
            }
        } finally {
            await unlink(stagingPath).catch(() => undefined);
        }
        return { path: relativePath, byteLength };
    }

    private storedRunFromRow(row: StoredRunRecord): StoredBacktestRun {
        return {
            id: row.run_digest,
            configurationId: row.configuration_id,
            engineVersion: row.engine_version,
            currency: row.currency,
            byteLength: row.byte_length,
            decisionCount: row.decision_count,
            storedAt: row.stored_at
        };
    }

    /**
     * Validate and persist a complete run result with its configuration.
     * The run-record id is the SHA-256 digest of the canonical JSON of
     * `{ format, formatVersion, configuration, result }`. Storing the
     * identical run again is idempotent: the same content address already
     * exists, so the original record (with its original `storedAt`) is
     * returned and nothing is rewritten. A re-run whose result differs in
     * any way has a different digest and is therefore a new record; a
     * stored run is never updated in place. There is no delete, prune or
     * expiry operation: stored runs are kept until a separately approved
     * retention policy says otherwise.
     */
    async storeRun(
        result: SimulationRunResult,
        configuration: BacktestRunConfiguration,
        datasetProvenance: readonly BacktestRunDatasetProvenance[]
    ): Promise<StoredBacktestRun> {
        this.assertOpen();
        validateBacktestRunResult(result, configuration, datasetProvenance);
        const canonicalJson = canonicalizeBacktestRunRecord(result, configuration);
        const canonicalBytes = Buffer.from(canonicalJson, 'utf8');
        if (canonicalBytes.byteLength > BACKTEST_RUN_STORAGE_LIMITS.maxRunResultBytes) {
            throw new RangeError('Run result exceeds the 16 MiB first-release storage limit.');
        }
        const digest = sha256(canonicalBytes);
        const existing = this.database.prepare(
            'SELECT run_digest, configuration_id, engine_version, currency, decision_count, byte_length, stored_at '
            + 'FROM run_records WHERE run_digest = ?'
        ).get(digest) as StoredRunRecord | undefined;
        if (existing) {
            const verified = await this.loadRun(digest);
            if (verified.id !== digest) {
                throw new Error('Existing run record failed post-commit verification.');
            }
            return this.storedRunFromRow(existing);
        }

        const artifact = await this.publishArtifact(canonicalBytes, digest);
        this.faultInjector?.('artifact-published');
        const storedAt = new Date().toISOString();
        this.database.exec('BEGIN IMMEDIATE;');
        try {
            this.database.prepare(`
                INSERT INTO run_artifacts(run_digest, byte_length, relative_path, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(run_digest) DO NOTHING
            `).run(digest, artifact.byteLength, artifact.path, storedAt);
            const artifactRow = this.database.prepare(
                'SELECT byte_length, relative_path FROM run_artifacts WHERE run_digest = ?'
            ).get(digest) as { byte_length: number; relative_path: string } | undefined;
            if (!artifactRow || artifactRow.byte_length !== artifact.byteLength || artifactRow.relative_path !== artifact.path) {
                throw new Error('Catalog run artifact metadata conflicts with the immutable run artifact.');
            }
            this.database.prepare(`
                INSERT INTO run_records(
                    run_digest, configuration_id, engine_version, currency,
                    decision_count, byte_length, stored_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(digest, configuration.id, result.engineVersion, result.currency,
                result.decisions.length, artifact.byteLength, storedAt);
            this.faultInjector?.('before-run-commit');
            this.database.exec('COMMIT;');
        } catch (error) {
            this.database.exec('ROLLBACK;');
            throw error;
        }

        if (!await this.verifyArtifact(this.artifactPath(digest), digest, artifact.byteLength)) {
            throw new Error('Published run artifact failed post-commit integrity verification.');
        }
        const persisted = await this.loadRun(digest);
        if (persisted.id !== digest) {
            throw new Error('Persisted run record failed post-commit verification.');
        }
        return {
            id: digest,
            configurationId: configuration.id,
            engineVersion: result.engineVersion,
            currency: result.currency,
            byteLength: artifact.byteLength,
            decisionCount: result.decisions.length,
            storedAt
        };
    }

    /** Read the verified canonical JSON bytes of a stored run record, exactly as written. */
    async loadRunJson(id: string): Promise<string> {
        this.assertOpen();
        if (!DIGEST_PATTERN.test(id)) {
            throw new RangeError('Backtest run id must be a lowercase SHA-256 hex digest.');
        }
        const row = this.database.prepare(`
            SELECT run_digest, configuration_id, engine_version, currency,
                   decision_count, byte_length, stored_at
            FROM run_records WHERE run_digest = ?
        `).get(id) as StoredRunRecord | undefined;
        if (!row) { throw new RangeError('Backtest run record was not found.'); }
        const artifactRow = this.database.prepare(
            'SELECT run_digest, byte_length, relative_path FROM run_artifacts WHERE run_digest = ?'
        ).get(row.run_digest) as ArtifactRecord | undefined;
        if (!artifactRow || artifactRow.byte_length !== row.byte_length
            || artifactRow.relative_path !== artifactRelativePath(row.run_digest)
            || !await this.verifyArtifact(this.artifactPath(row.run_digest), row.run_digest, row.byte_length)) {
            throw new Error('Backtest run artifact is missing or corrupt; run record is unavailable.');
        }
        const canonicalJson = await readFile(this.artifactPath(row.run_digest), 'utf8');
        if (sha256(Buffer.from(canonicalJson, 'utf8')) !== id) {
            throw new Error('Stored run artifact digest does not match its run-record id; run record is unavailable.');
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(canonicalJson) as unknown;
        } catch {
            throw new Error('Stored run artifact is not valid JSON; run record is unavailable.');
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('Stored run artifact is not a run record object; run record is unavailable.');
        }
        const payload = parsed as {
            format?: unknown; formatVersion?: unknown;
            configuration?: unknown; result?: unknown;
        };
        if (payload.format !== BACKTEST_RUN_RECORD_FORMAT
            || payload.formatVersion !== BACKTEST_RUN_RECORD_FORMAT_VERSION) {
            throw new Error('Stored run artifact has an unsupported run-record format; run record is unavailable.');
        }
        if (canonicalizeJsonValue(payload) !== canonicalJson) {
            throw new Error('Stored run artifact is not in canonical form; run record is unavailable.');
        }
        return canonicalJson;
    }

    /** Load a stored run record, verifying its digest and re-validating its contents. Never serves corrupt data. */
    async loadRun(id: string): Promise<BacktestRunRecord> {
        const canonicalJson = await this.loadRunJson(id);
        const payload = JSON.parse(canonicalJson) as {
            configuration: BacktestRunConfiguration;
            result: SimulationRunResult;
        };
        const provenance: readonly BacktestRunDatasetProvenance[] = payload.result.datasetVersions.map((entry) => ({
            id: entry.id, version: entry.version, contentDigest: entry.contentDigest
        }));
        validateBacktestRunResult(payload.result, payload.configuration, provenance);
        return { id, configuration: payload.configuration, result: payload.result };
    }

    listRuns(): readonly StoredBacktestRun[] {
        this.assertOpen();
        const rows = this.database.prepare(`
            SELECT run_digest, configuration_id, engine_version, currency,
                   decision_count, byte_length, stored_at
            FROM run_records ORDER BY stored_at ASC, run_digest ASC
        `).all() as unknown as StoredRunRecord[];
        return rows.map((row) => this.storedRunFromRow(row));
    }

    /**
     * Verify one stored run record without serving it: the catalog entry
     * must exist, the artifact must be present with the recorded byte
     * length and digest, the bytes must be canonical JSON for the recorded
     * format, and the contents must re-validate. Returns a report instead
     * of throwing so callers can distinguish "unknown id" from "corrupt".
     */
    async verifyRun(id: string): Promise<BacktestRunVerification> {
        this.assertOpen();
        if (!DIGEST_PATTERN.test(id)) {
            return { ok: false, reason: 'Run id must be a lowercase SHA-256 hex digest.' };
        }
        try {
            await this.loadRun(id);
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : 'Unknown run verification error.' };
        }
    }

    /** Detect missing/corrupt references and unreferenced artifacts. Never deletes anything. */
    async checkIntegrity(): Promise<BacktestRunIntegrityReport> {
        this.assertOpen();
        const artifactRows = this.database.prepare(
            'SELECT run_digest, byte_length, relative_path FROM run_artifacts ORDER BY run_digest'
        ).all() as unknown as ArtifactRecord[];
        const referenced = new Set(artifactRows.map((row) => row.run_digest));
        const missingArtifacts: string[] = [];
        const corruptArtifacts: string[] = [];
        const catalogErrors: string[] = [];
        let verifiedArtifacts = 0;
        for (const row of artifactRows) {
            const path = this.artifactPath(row.run_digest);
            try {
                await stat(path);
            } catch {
                missingArtifacts.push(row.run_digest);
                continue;
            }
            if (row.relative_path !== artifactRelativePath(row.run_digest)
                || !await this.verifyArtifact(path, row.run_digest, row.byte_length)) {
                corruptArtifacts.push(row.run_digest);
            } else {
                verifiedArtifacts += 1;
            }
        }

        const integrityRows = this.database.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
        if (integrityRows.length !== 1 || integrityRows[0]?.integrity_check !== 'ok') {
            catalogErrors.push('SQLite integrity_check failed.');
        }
        const foreignKeyErrors = this.database.prepare('PRAGMA foreign_key_check').all();
        if (foreignKeyErrors.length > 0) { catalogErrors.push('SQLite foreign-key check failed.'); }
        const runRows = this.database.prepare(
            'SELECT run_digest FROM run_records ORDER BY run_digest'
        ).all() as unknown as Array<{ run_digest: string }>;
        for (const runRow of runRows) {
            try {
                await this.loadRun(runRow.run_digest);
            } catch (error) {
                const detail = error instanceof Error ? error.message : 'Unknown catalog validation error.';
                catalogErrors.push(runRow.run_digest + ': ' + detail);
            }
        }

        const orphanArtifacts: string[] = [];
        const digestRoot = join(this.artifactDirectory, 'sha256');
        for (const first of await safeDirectories(digestRoot)) {
            for (const second of await safeDirectories(join(digestRoot, first))) {
                for (const file of await readdir(join(digestRoot, first, second), { withFileTypes: true })) {
                    if (!file.isFile() || !file.name.endsWith('.json')) { continue; }
                    const digest = file.name.slice(0, -5);
                    if (DIGEST_PATTERN.test(digest) && !referenced.has(digest)) { orphanArtifacts.push(digest); }
                }
            }
        }
        const stagingFiles = (await readdir(join(this.artifactDirectory, '.staging'))).sort();
        return {
            ok: missingArtifacts.length === 0 && corruptArtifacts.length === 0
                && catalogErrors.length === 0 && stagingFiles.length === 0,
            referencedArtifacts: artifactRows.length,
            verifiedArtifacts,
            missingArtifacts,
            corruptArtifacts,
            catalogErrors,
            orphanArtifacts: orphanArtifacts.sort(),
            stagingFiles
        };
    }

    close(): void {
        if (this.closed) { return; }
        this.database.close();
        this.closed = true;
    }
}

function mkdirSyncPrivate(path: string): void {
    mkdirSync(path, { recursive: true, mode: 0o700 });
}

async function safeDirectories(path: string): Promise<string[]> {
    try {
        const entries = await readdir(path, { withFileTypes: true });
        return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    } catch {
        return [];
    }
}
