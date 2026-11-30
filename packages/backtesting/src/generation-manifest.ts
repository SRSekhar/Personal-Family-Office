/**
 * Generation-manifest validation for crash-safe restore activation.
 *
 * Design document: `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md`.
 *
 * This module is deliberately pure and fail-safe: it validates a manifest
 * object and checks activation preconditions, and it performs no filesystem
 * access, no store switching, no pointer write and no deletion. There is no
 * `activateGeneration()` function anywhere in this package yet — automatic
 * active-store switching is NOT implemented and must not be added until the
 * design is approved and the owner confirms an activation. A manifest that
 * fails any check here is unusable as an activation candidate, however it
 * was produced.
 *
 * A generation is one isolated, immutable restore candidate (one catalog
 * file plus one artifact directory), identified by a UUID. The active store
 * is whatever the host process opened at startup; this module does not
 * know or change it.
 */

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const GENERATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const BACKUP_ID_PATTERN = /^backup-[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const FORMAT = 'PFO-BACKTEST-GENERATION';
const FORMAT_VERSION = 1;

export type BacktestGenerationStatus = 'candidate' | 'active' | 'superseded' | 'retired';

export interface BacktestGenerationIntegrity {
    readonly ok: boolean;
    readonly referencedArtifacts: number;
    readonly verifiedArtifacts: number;
}

export interface BacktestGenerationManifest {
    readonly format: typeof FORMAT;
    readonly formatVersion: typeof FORMAT_VERSION;
    /** UUID identifying this generation; never reused, never the active store's id by accident. */
    readonly generationId: string;
    readonly createdAt: string;
    /** Managed backup this generation was restored from, e.g. `backup-<epoch-ms>-<uuid>`. */
    readonly sourceBackupId: string;
    /** SHA-256 of the generation's catalog file, as recorded by its backup manifest. */
    readonly catalogSha256: string;
    readonly catalogPath: string;
    readonly artifactDirectory: string;
    readonly datasetVersions: number;
    readonly artifacts: number;
    readonly artifactBytes: number;
    /** Generation this one would supersede, or null for the first generation. */
    readonly parentGenerationId: string | null;
    readonly status: BacktestGenerationStatus;
    readonly integrity: BacktestGenerationIntegrity;
}

export interface BacktestActivationPreconditions {
    /** The candidate manifest, already parsed by `parseGenerationManifest`. */
    readonly candidate: BacktestGenerationManifest;
    /** Generation id the host believes is currently active, or null if unknown/none. */
    readonly activeGenerationId: string | null;
    /** The owner explicitly confirmed this activation (out-of-band, auditable). */
    readonly ownerConfirmed: boolean;
    /** The active store is closed / no process holds it open for writing. */
    readonly activeStoreClosed: boolean;
    /** No other activation is in progress (single-writer lock held by the caller). */
    readonly noConcurrentActivation: boolean;
}

export interface BacktestActivationCheck {
    readonly ok: boolean;
    readonly reasons: readonly string[];
}

export function isGenerationId(value: unknown): value is string {
    return typeof value === 'string' && GENERATION_ID_PATTERN.test(value);
}

function isAbsolutePath(value: string): boolean {
    return value.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, key: string): string {
    const value = record[key];
    if (typeof value !== 'string' || value.length === 0) {
        throw new RangeError(`Generation manifest field '${key}' must be a non-empty string.`);
    }
    return value;
}

function requireNonNegativeInteger(record: Record<string, unknown>, key: string): number {
    const value = record[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`Generation manifest field '${key}' must be a non-negative safe integer.`);
    }
    return value;
}

function requireTimestamp(record: Record<string, unknown>, key: string): string {
    const value = requireString(record, key);
    if (!Number.isFinite(Date.parse(value))) {
        throw new RangeError(`Generation manifest field '${key}' must be a valid ISO timestamp.`);
    }
    return value;
}

/**
 * Strictly parse and validate an unknown value as a generation manifest.
 * Rejects unknown top-level fields, wrong format/version, malformed ids,
 * digests, paths, timestamps, counts and integrity records. Throws
 * `RangeError` (or `TypeError` for a non-object) on any failure; never
 * repairs, defaults or guesses a field.
 */
export function parseGenerationManifest(value: unknown): BacktestGenerationManifest {
    if (!isRecord(value)) {
        throw new TypeError('Generation manifest must be an object.');
    }
    const allowed = new Set([
        'format', 'formatVersion', 'generationId', 'createdAt', 'sourceBackupId',
        'catalogSha256', 'catalogPath', 'artifactDirectory', 'datasetVersions',
        'artifacts', 'artifactBytes', 'parentGenerationId', 'status', 'integrity'
    ]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new RangeError(`Generation manifest has an unknown field '${key}'.`);
        }
    }
    if (value['format'] !== FORMAT) {
        throw new RangeError('Generation manifest format must be PFO-BACKTEST-GENERATION.');
    }
    if (value['formatVersion'] !== FORMAT_VERSION) {
        throw new RangeError('Generation manifest formatVersion must be 1.');
    }
    const generationId = requireString(value, 'generationId');
    if (!isGenerationId(generationId)) {
        throw new RangeError('Generation manifest generationId must be a UUID.');
    }
    const createdAt = requireTimestamp(value, 'createdAt');
    const sourceBackupId = requireString(value, 'sourceBackupId');
    if (!BACKUP_ID_PATTERN.test(sourceBackupId)) {
        throw new RangeError('Generation manifest sourceBackupId must be a managed backup id.');
    }
    const catalogSha256 = requireString(value, 'catalogSha256');
    if (!DIGEST_PATTERN.test(catalogSha256)) {
        throw new RangeError('Generation manifest catalogSha256 must be a SHA-256 hex digest.');
    }
    const catalogPath = requireString(value, 'catalogPath');
    if (!isAbsolutePath(catalogPath)) {
        throw new RangeError('Generation manifest catalogPath must be absolute.');
    }
    const artifactDirectory = requireString(value, 'artifactDirectory');
    if (!isAbsolutePath(artifactDirectory)) {
        throw new RangeError('Generation manifest artifactDirectory must be absolute.');
    }
    const datasetVersions = requireNonNegativeInteger(value, 'datasetVersions');
    const artifacts = requireNonNegativeInteger(value, 'artifacts');
    const artifactBytes = requireNonNegativeInteger(value, 'artifactBytes');
    const parentRaw = value['parentGenerationId'];
    let parentGenerationId: string | null;
    if (parentRaw === null) {
        parentGenerationId = null;
    } else if (typeof parentRaw === 'string' && isGenerationId(parentRaw)) {
        parentGenerationId = parentRaw;
    } else {
        throw new RangeError('Generation manifest parentGenerationId must be a UUID or null.');
    }
    if (parentGenerationId !== null && parentGenerationId === generationId) {
        throw new RangeError('Generation manifest parentGenerationId must differ from generationId.');
    }
    const status = value['status'];
    if (status !== 'candidate' && status !== 'active' && status !== 'superseded' && status !== 'retired') {
        throw new RangeError("Generation manifest status must be 'candidate', 'active', 'superseded' or 'retired'.");
    }
    const integrityRaw = value['integrity'];
    if (!isRecord(integrityRaw)) {
        throw new RangeError('Generation manifest integrity must be an object.');
    }
    for (const key of Object.keys(integrityRaw)) {
        if (key !== 'ok' && key !== 'referencedArtifacts' && key !== 'verifiedArtifacts') {
            throw new RangeError(`Generation manifest integrity has an unknown field '${key}'.`);
        }
    }
    if (typeof integrityRaw['ok'] !== 'boolean') {
        throw new RangeError('Generation manifest integrity.ok must be a boolean.');
    }
    const referencedArtifacts = requireNonNegativeInteger(integrityRaw, 'referencedArtifacts');
    const verifiedArtifacts = requireNonNegativeInteger(integrityRaw, 'verifiedArtifacts');
    if (verifiedArtifacts > referencedArtifacts) {
        throw new RangeError('Generation manifest integrity verifiedArtifacts must not exceed referencedArtifacts.');
    }
    return Object.freeze({
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        generationId,
        createdAt,
        sourceBackupId,
        catalogSha256,
        catalogPath,
        artifactDirectory,
        datasetVersions,
        artifacts,
        artifactBytes,
        parentGenerationId,
        status,
        integrity: Object.freeze({ ok: integrityRaw['ok'], referencedArtifacts, verifiedArtifacts })
    });
}

/**
 * Check every activation precondition and fail closed: any single failure
 * makes the result not-ok, with a reason for each failure. This function
 * only answers "may this candidate be activated?"; it never activates
 * anything. In particular it requires the candidate to still be a
 * `candidate` (never re-activate an active/superseded/retired generation),
 * a passing integrity report with every referenced artifact verified, a
 * known and different active generation, explicit owner confirmation, a
 * closed active store and no concurrent activation.
 */
export function validateActivationPreconditions(input: BacktestActivationPreconditions): BacktestActivationCheck {
    const reasons: string[] = [];
    const candidate = input.candidate;
    if (candidate.status !== 'candidate') {
        reasons.push(`Candidate generation ${candidate.generationId} has status '${candidate.status}', not 'candidate'.`);
    }
    if (!candidate.integrity.ok) {
        reasons.push('Candidate integrity check did not pass.');
    }
    if (candidate.integrity.verifiedArtifacts !== candidate.integrity.referencedArtifacts) {
        reasons.push('Candidate has unverified referenced artifacts.');
    }
    if (input.activeGenerationId === null) {
        reasons.push('Active generation is unknown; activation requires a known active generation to roll back to.');
    } else if (input.activeGenerationId === candidate.generationId) {
        reasons.push('Candidate generation is already the active generation.');
    }
    if (!input.ownerConfirmed) {
        reasons.push('Owner confirmation is missing; activation requires explicit owner confirmation.');
    }
    if (!input.activeStoreClosed) {
        reasons.push('Active store is not closed; activation requires the active store to be closed first.');
    }
    if (!input.noConcurrentActivation) {
        reasons.push('Another activation is in progress; only one activation may run at a time.');
    }
    return Object.freeze({ ok: reasons.length === 0, reasons: Object.freeze(reasons) });
}
