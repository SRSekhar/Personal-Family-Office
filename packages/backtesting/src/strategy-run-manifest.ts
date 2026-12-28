import { createHash } from 'node:crypto';

import { Currency } from '@pfo/models';

import type { RunComparison } from './run-comparison.js';
import { compareRuns } from './run-comparison.js';
import type { BacktestRunDatasetProvenance, BacktestRunRecord } from './run-storage.js';
import {
    canonicalizeBacktestRunRecord,
    canonicalizeJsonValue,
    validateBacktestRunResult,
} from './run-storage.js';
import type { SimulationMetrics, SimulationRunResult } from './simulation.js';
import type { StrategyDefinition } from './strategy-definition.js';
import {
    strategyDescriptorForDefinition,
    validateStrategyDefinition,
} from './strategy-definition.js';
import type { StrategyLifecycle, StrategyRegistry } from './strategy-registry.js';

/**
 * Registry-backed reproducible run manifest (Mission R, Day 3 slice C).
 *
 * A finished run already carries a strategy id/version and two
 * digests, and `run-storage.ts` already content-addresses the whole
 * run record. What neither records is the LINK between a run and the
 * strategy registry: that the parameters digest the run executed is
 * a registered definition, with exactly these parameters, superseding
 * exactly this predecessor, over exactly these dataset versions,
 * producing exactly these headline metrics. This manifest is that
 * link, as one small deterministic document a reviewer can hold next
 * to the (much larger) stored run record:
 *
 * - `strategy` names the registry entry (id, version, registry
 *   digest — the parameters digest the registry keys on —,
 *   implementation digest, supersedes digest, lifecycle at manifest
 *   creation). `parameters` embeds the full validated definition, so
 *   the manifest is self-describing: its digest is recomputed from
 *   the embedded parameters on every verification, never trusted.
 * - `datasets` lists every dataset version the run consumed
 *   (id, version, content digest, instrument), sorted canonically,
 *   and `datasetDigest` is a single SHA-256 over that list, so two
 *   manifests ran over identical data iff their dataset digests are
 *   equal. This module does not judge dataset licensing or
 *   eligibility; that stays with `dataset-eligibility.ts` and the
 *   run validator, exactly as before.
 * - `metrics` is the headline metrics summary (the same metrics
 *   `run-comparison.ts` compares, plus capital/cash/holdings), copied
 *   from the run with unavailable reasons preserved. A metric is a
 *   finite number with a null reason, or null with a non-empty
 *   reason; anything else (NaN, a value AND a reason, neither) fails
 *   closed rather than being sanitised into a plausible figure.
 * - `run.runRecordDigest`, when present, is the content address of
 *   the stored run record (`run-storage.ts`), anchoring the manifest
 *   to the immutable artifact. `createStrategyRunManifestForStoredRun`
 *   derives it and refuses a record whose id does not match its
 *   contents.
 * - `manifestDigest` is the SHA-256 of the canonical JSON of the
 *   manifest without the digest field (the same canonicalisation
 *   `run-storage.ts` uses), so serialisation is byte-deterministic
 *   and any edited field — a metric, a parameter, a dataset digest,
 *   a lifecycle — is detected on verification.
 *
 * Tamper model, stated plainly: the manifest digest is
 * tamper-EVIDENCE, not a signature. Anyone can recompute a digest
 * over altered content. What makes a manifest trustworthy is the
 * cross-checks verification performs against things the manifest
 * does not control: the registry (the digest must identify a
 * registered entry with these parameters and this supersedes
 * chain), the run itself (`verifyStrategyRunManifestMatchesRun`
 * re-derives every linked field from the run), and the stored
 * record (its content address must match). A manifest that fails
 * any check is rejected whole with `RangeError`; it is never
 * repaired, partially trusted or silently re-anchored. The
 * lifecycle is recorded as it was at creation and is NOT required
 * to still hold — a version retired after its run keeps its
 * manifest; verification reports the current lifecycle separately
 * in comparisons.
 *
 * Comparison across versions (`compareStrategyVersionRuns`,
 * `compareStoredStrategyVersionRuns`) verifies every manifest
 * against the registry and its run first, requires one strategy id
 * with distinct versions, then delegates the metric arithmetic to
 * the existing `compareRuns()` — no second comparison engine — and
 * adds what `compareRuns` cannot know: the parameter fields that
 * differ between versions, registry lifecycle state, supersedes
 * linkage, and dataset-digest equality (optionally required). Like
 * `compareRuns`, it never declares a winner, ranks, recommends or
 * authorises a version for use; it reports what ran.
 */

export const STRATEGY_RUN_MANIFEST_FORMAT = 'strategy-run-manifest-v1' as const;

const DATASET_DIGEST_FORMAT = 'strategy-run-manifest-datasets-v1' as const;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;

export interface StrategyRunManifestDatasetRef {
    readonly id: string;
    readonly version: number;
    readonly contentDigest: string;
    readonly instrumentId: string;
}

/**
 * Headline metrics copied from the run. Every nullable metric keeps
 * its unavailable reason; minor-unit figures are integer paise and
 * `finalPortfolioValueMinorUnits` must equal cash plus holdings
 * (the cash-adjusted terminal breakdown, ruling 1A — a methodology
 * total, not a verified market price).
 */
export interface StrategyRunManifestMetrics {
    readonly initialCapitalMinorUnits: number;
    readonly finalPortfolioValueMinorUnits: number;
    readonly finalCashMinorUnits: number;
    readonly finalHoldingsValueMinorUnits: number;
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
    readonly cagr: number | null;
    readonly cagrUnavailableReason: string | null;
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    readonly volatility: number | null;
    readonly volatilityUnavailableReason: string | null;
    readonly sharpeRatio: number | null;
    readonly sharpeRatioUnavailableReason: string | null;
    readonly sortinoRatio: number | null;
    readonly sortinoRatioUnavailableReason: string | null;
    readonly winRate: number | null;
    readonly winRateUnavailableReason: string | null;
    readonly turnover: number | null;
    readonly turnoverUnavailableReason: string | null;
    readonly averageExposure: number | null;
    readonly averageExposureUnavailableReason: string | null;
    readonly maxExposure: number | null;
    readonly maxExposureUnavailableReason: string | null;
    readonly timeInMarket: number | null;
    readonly timeInMarketUnavailableReason: string | null;
    readonly benchmarkTotalReturn: number | null;
    readonly benchmarkTotalReturnUnavailableReason: string | null;
    readonly alphaVsBenchmark: number | null;
    readonly alphaVsBenchmarkUnavailableReason: string | null;
    readonly trackingError: number | null;
    readonly trackingErrorUnavailableReason: string | null;
    readonly informationRatio: number | null;
    readonly informationRatioUnavailableReason: string | null;
    readonly totalCostsMinorUnits: number;
    readonly totalSlippageMinorUnits: number;
    readonly closedTradeCount: number;
    readonly totalRealizedMinorUnits: number;
}

export interface StrategyRunManifest {
    readonly format: typeof STRATEGY_RUN_MANIFEST_FORMAT;
    /** SHA-256 of the canonical JSON of this manifest without this field. */
    readonly manifestDigest: string;
    readonly createdAt: string;
    readonly run: {
        readonly runId: string;
        readonly configurationId: string;
        readonly engineVersion: string;
        readonly currency: Currency;
        readonly recordedAtCutoff: string;
        readonly decisionCount: number;
        readonly firstDecisionAt: string | null;
        readonly lastDecisionAt: string | null;
        /** Content address of the stored run record, or null when not anchored to run storage. */
        readonly runRecordDigest: string | null;
    };
    readonly strategy: {
        readonly id: string;
        readonly version: string;
        /** Registry key: the parameters digest of the registered definition. */
        readonly registryDigest: string;
        readonly implementationDigest: string;
        readonly supersedesDigest: string | null;
        readonly lifecycleAtCreation: StrategyLifecycle;
    };
    /** The full validated definition that ran; its digest must equal `strategy.registryDigest`. */
    readonly parameters: StrategyDefinition;
    readonly datasets: readonly StrategyRunManifestDatasetRef[];
    /** SHA-256 over the canonical dataset list; equal iff the same dataset versions ran. */
    readonly datasetDigest: string;
    readonly universe: { readonly id: string; readonly version: number };
    readonly calendar: { readonly id: string; readonly version: number };
    readonly executionAssumptions: SimulationRunResult['executionAssumptions'];
    readonly corporateActionAdjustments: SimulationRunResult['corporateActionAdjustments'];
    readonly metrics: StrategyRunManifestMetrics;
}

export interface CreateStrategyRunManifestInput {
    readonly registry: StrategyRegistry;
    readonly run: SimulationRunResult;
    readonly createdAt: string;
    /** Content address of the stored run record, when the run is in run storage. */
    readonly runRecordDigest?: string;
}

export interface CreateStrategyRunManifestForStoredRunInput {
    readonly registry: StrategyRegistry;
    readonly record: BacktestRunRecord;
    readonly createdAt: string;
}

export interface StrategyVersionRunPair {
    readonly manifest: StrategyRunManifest;
    readonly run: SimulationRunResult;
}

export interface StrategyVersionStoredRunPair {
    readonly manifest: StrategyRunManifest;
    readonly record: BacktestRunRecord;
}

export interface CompareStrategyVersionRunsInput {
    readonly registry: StrategyRegistry;
    readonly pairs: readonly StrategyVersionRunPair[];
    /**
     * When true, refuse to compare versions that ran over different
     * dataset digests instead of warning. Default false: the
     * difference is reported, as in `compareRuns`.
     */
    readonly requireSameDatasetDigest?: boolean;
}

export interface CompareStoredStrategyVersionRunsInput {
    readonly registry: StrategyRegistry;
    readonly pairs: readonly StrategyVersionStoredRunPair[];
    readonly requireSameDatasetDigest?: boolean;
}

export interface StrategyVersionRunSummary {
    readonly version: string;
    readonly registryDigest: string;
    readonly manifestDigest: string;
    readonly runId: string;
    readonly runRecordDigest: string | null;
    readonly datasetDigest: string;
    readonly supersedesDigest: string | null;
    readonly lifecycleAtCreation: StrategyLifecycle;
    /** Lifecycle in the registry now; may differ from `lifecycleAtCreation`. */
    readonly currentLifecycle: StrategyLifecycle;
}

export interface StrategyParameterDifference {
    /** Top-level definition field, for example `rules` or `sizing`. */
    readonly field: string;
    /** The field's value per compared version, in comparison order. */
    readonly valuesByVersion: ReadonlyArray<{
        readonly version: string;
        readonly value: unknown;
    }>;
}

export interface StrategyVersionRunComparison {
    readonly strategyId: string;
    readonly versions: readonly StrategyVersionRunSummary[];
    /** Definition fields that are not identical across every compared version. */
    readonly parameterDifferences: readonly StrategyParameterDifference[];
    /** Metric comparison from the existing `compareRuns()`, unchanged. */
    readonly comparison: RunComparison;
    /** Registry/dataset warnings plus every `compareRuns` warning, deduplicated. */
    readonly warnings: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null) {
        for (const nested of Object.values(value)) {
            deepFreeze(nested);
        }
        Object.freeze(value);
    }
    return value;
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function requireExactKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    for (const key of allowed) {
        if (!(key in record)) {
            throw new RangeError(`${label} is missing required field '${key}'.`);
        }
    }
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    return value;
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireDigest(value: unknown, label: string): string {
    if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) {
        throw new RangeError(`${label} must be a lowercase SHA-256 hex digest.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        throw new RangeError(`${label} must be a positive safe integer.`);
    }
    return value;
}

function requireNonNegativeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
    return value;
}

function requireSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new RangeError(`${label} must be a safe integer.`);
    }
    return value;
}

function requireFiniteInRange(value: unknown, label: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        throw new RangeError(
            `${label} must be a finite number between ${String(min)} and ${String(max)}.`,
        );
    }
    return value;
}

/**
 * One nullable metric plus its unavailable reason. Exactly one of
 * the pair carries information: a finite in-range value with a null
 * reason, or null with a non-empty reason.
 */
function requireMetricPair(
    record: Record<string, unknown>,
    field: string,
    min: number,
    max: number,
): { readonly value: number | null; readonly reason: string | null } {
    const value = record[field];
    const reason = record[`${field}UnavailableReason`];
    if (value === null) {
        return {
            value: null,
            reason: requireText(reason, `Manifest metric ${field} unavailable reason`),
        };
    }
    if (reason !== null) {
        throw new RangeError(
            `Manifest metric ${field} has both a value and an unavailable reason; exactly one must be present.`,
        );
    }
    return {
        value: requireFiniteInRange(value, `Manifest metric ${field}`, min, max),
        reason: null,
    };
}

const METRIC_PAIR_RANGES: ReadonlyArray<readonly [string, number, number]> = [
    ['totalReturn', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['cagr', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['xirr', -Number.MAX_VALUE, Number.MAX_VALUE],
    // Signed drawdown in [-1, 0], as in run-comparison.ts.
    ['maxDrawdown', -1, 0],
    ['volatility', 0, Number.MAX_VALUE],
    ['sharpeRatio', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['sortinoRatio', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['winRate', 0, 1],
    ['turnover', 0, Number.MAX_VALUE],
    ['averageExposure', 0, Number.MAX_VALUE],
    ['maxExposure', 0, Number.MAX_VALUE],
    ['timeInMarket', 0, 1],
    ['benchmarkTotalReturn', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['alphaVsBenchmark', -Number.MAX_VALUE, Number.MAX_VALUE],
    ['trackingError', 0, Number.MAX_VALUE],
    ['informationRatio', -Number.MAX_VALUE, Number.MAX_VALUE],
];

const METRIC_INTEGER_FIELDS: ReadonlyArray<readonly [string, 'positive' | 'non-negative' | 'any']> =
    [
        ['initialCapitalMinorUnits', 'positive'],
        ['finalPortfolioValueMinorUnits', 'non-negative'],
        ['finalCashMinorUnits', 'non-negative'],
        ['finalHoldingsValueMinorUnits', 'non-negative'],
        ['totalCostsMinorUnits', 'non-negative'],
        ['totalSlippageMinorUnits', 'non-negative'],
        ['closedTradeCount', 'non-negative'],
        ['totalRealizedMinorUnits', 'any'],
    ];

const METRICS_KEYS: readonly string[] = [
    ...METRIC_INTEGER_FIELDS.map(([field]) => field),
    ...METRIC_PAIR_RANGES.flatMap(([field]) => [field, `${field}UnavailableReason`]),
];

function validateMetricsSummary(value: unknown): StrategyRunManifestMetrics {
    const record = requireRecord(value, 'Manifest metrics');
    requireExactKeys(record, METRICS_KEYS, 'Manifest metrics');
    const summary: Record<string, number | string | null> = {};
    for (const [field, kind] of METRIC_INTEGER_FIELDS) {
        const label = `Manifest metric ${field}`;
        summary[field] =
            kind === 'positive'
                ? requirePositiveInteger(record[field], label)
                : kind === 'non-negative'
                  ? requireNonNegativeInteger(record[field], label)
                  : requireSafeInteger(record[field], label);
    }
    for (const [field, min, max] of METRIC_PAIR_RANGES) {
        const pair = requireMetricPair(record, field, min, max);
        summary[field] = pair.value;
        summary[`${field}UnavailableReason`] = pair.reason;
    }
    const finalValue = summary['finalPortfolioValueMinorUnits'];
    const cash = summary['finalCashMinorUnits'];
    const holdings = summary['finalHoldingsValueMinorUnits'];
    if (
        typeof finalValue !== 'number' ||
        typeof cash !== 'number' ||
        typeof holdings !== 'number' ||
        finalValue !== cash + holdings
    ) {
        throw new RangeError(
            'Manifest metrics final portfolio value must equal final cash plus final holdings value; the terminal breakdown is inconsistent.',
        );
    }
    return summary as unknown as StrategyRunManifestMetrics;
}

function metricsSummaryFromRun(metrics: SimulationMetrics): StrategyRunManifestMetrics {
    return validateMetricsSummary({
        initialCapitalMinorUnits: metrics.initialCapitalMinorUnits,
        finalPortfolioValueMinorUnits: metrics.finalPortfolioValueMinorUnits,
        finalCashMinorUnits: metrics.finalCashMinorUnits,
        finalHoldingsValueMinorUnits: metrics.finalHoldingsValueMinorUnits,
        totalReturn: metrics.totalReturn,
        totalReturnUnavailableReason: metrics.totalReturnUnavailableReason,
        cagr: metrics.cagr,
        cagrUnavailableReason: metrics.cagrUnavailableReason,
        xirr: metrics.xirr,
        xirrUnavailableReason: metrics.xirrUnavailableReason,
        maxDrawdown: metrics.maxDrawdown,
        maxDrawdownUnavailableReason: metrics.maxDrawdownUnavailableReason,
        volatility: metrics.volatility,
        volatilityUnavailableReason: metrics.volatilityUnavailableReason,
        sharpeRatio: metrics.sharpeRatio,
        sharpeRatioUnavailableReason: metrics.sharpeRatioUnavailableReason,
        sortinoRatio: metrics.sortinoRatio,
        sortinoRatioUnavailableReason: metrics.sortinoRatioUnavailableReason,
        winRate: metrics.winRate,
        winRateUnavailableReason: metrics.winRateUnavailableReason,
        turnover: metrics.turnover,
        turnoverUnavailableReason: metrics.turnoverUnavailableReason,
        averageExposure: metrics.averageExposure,
        averageExposureUnavailableReason: metrics.averageExposureUnavailableReason,
        maxExposure: metrics.maxExposure,
        maxExposureUnavailableReason: metrics.maxExposureUnavailableReason,
        timeInMarket: metrics.timeInMarket,
        timeInMarketUnavailableReason: metrics.timeInMarketUnavailableReason,
        benchmarkTotalReturn: metrics.benchmarkTotalReturn,
        benchmarkTotalReturnUnavailableReason: metrics.benchmarkTotalReturnUnavailableReason,
        alphaVsBenchmark: metrics.alphaVsBenchmark,
        alphaVsBenchmarkUnavailableReason: metrics.alphaVsBenchmarkUnavailableReason,
        trackingError: metrics.trackingError,
        trackingErrorUnavailableReason: metrics.trackingErrorUnavailableReason,
        informationRatio: metrics.informationRatio,
        informationRatioUnavailableReason: metrics.informationRatioUnavailableReason,
        totalCostsMinorUnits: metrics.totalCostsMinorUnits,
        totalSlippageMinorUnits: metrics.totalSlippageMinorUnits,
        closedTradeCount: metrics.tradeStatistics.closedTradeCount,
        totalRealizedMinorUnits: metrics.tradeStatistics.totalRealizedMinorUnits,
    });
}

function compareDatasetRefs(
    a: StrategyRunManifestDatasetRef,
    b: StrategyRunManifestDatasetRef,
): number {
    if (a.id !== b.id) {
        return a.id < b.id ? -1 : 1;
    }
    if (a.version !== b.version) {
        return a.version - b.version;
    }
    if (a.instrumentId !== b.instrumentId) {
        return a.instrumentId < b.instrumentId ? -1 : 1;
    }
    return a.contentDigest < b.contentDigest ? -1 : a.contentDigest > b.contentDigest ? 1 : 0;
}

/**
 * Validate and canonically sort a dataset list. The same
 * id+version must always carry the same content digest: two
 * different digests for one dataset version is a provenance
 * contradiction, refused rather than recorded.
 */
function validateDatasets(value: unknown): StrategyRunManifestDatasetRef[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError('Manifest datasets must be a non-empty array.');
    }
    const datasets = value.map((raw, index) => {
        const label = `Manifest dataset ${String(index + 1)}`;
        const record = requireRecord(raw, label);
        requireExactKeys(record, ['id', 'version', 'contentDigest', 'instrumentId'], label);
        return {
            id: requireText(record['id'], `${label} id`),
            version: requirePositiveInteger(record['version'], `${label} version`),
            contentDigest: requireDigest(record['contentDigest'], `${label} content digest`),
            instrumentId: requireText(record['instrumentId'], `${label} instrument id`),
        };
    });
    const digestByDatasetVersion = new Map<string, string>();
    const seen = new Set<string>();
    for (const dataset of datasets) {
        const versionKey = `${dataset.id}@${String(dataset.version)}`;
        const knownDigest = digestByDatasetVersion.get(versionKey);
        if (knownDigest !== undefined && knownDigest !== dataset.contentDigest) {
            throw new RangeError(
                `Dataset ${versionKey} appears with two different content digests; dataset provenance is contradictory and is refused.`,
            );
        }
        digestByDatasetVersion.set(versionKey, dataset.contentDigest);
        const key = `${versionKey}:${dataset.instrumentId}`;
        if (seen.has(key)) {
            throw new RangeError(
                `Dataset ${versionKey} for instrument ${dataset.instrumentId} appears more than once.`,
            );
        }
        seen.add(key);
    }
    return datasets.sort(compareDatasetRefs);
}

function datasetDigestFor(datasets: readonly StrategyRunManifestDatasetRef[]): string {
    return sha256Hex(canonicalizeJsonValue({ format: DATASET_DIGEST_FORMAT, datasets }));
}

function validateExecutionAssumptions(value: unknown): SimulationRunResult['executionAssumptions'] {
    const record = requireRecord(value, 'Manifest execution assumptions');
    requireExactKeys(
        record,
        [
            'fixedFeeMinorUnits',
            'proportionalCommissionBasisPoints',
            'slippageBasisPoints',
            'partialFillPolicy',
            'maxVolumeParticipation',
            'insufficientVolumePolicy',
        ],
        'Manifest execution assumptions',
    );
    if (record['partialFillPolicy'] !== 'partial-fill') {
        throw new RangeError(
            "Manifest execution assumptions partialFillPolicy must be 'partial-fill'.",
        );
    }
    const insufficientVolumePolicy = record['insufficientVolumePolicy'];
    if (
        insufficientVolumePolicy !== 'partial-fill' &&
        insufficientVolumePolicy !== 'reject-order'
    ) {
        throw new RangeError(
            "Manifest execution assumptions insufficientVolumePolicy must be 'partial-fill' or 'reject-order'.",
        );
    }
    return {
        fixedFeeMinorUnits: requireNonNegativeInteger(
            record['fixedFeeMinorUnits'],
            'Manifest execution assumptions fixed fee',
        ),
        proportionalCommissionBasisPoints: requireFiniteInRange(
            record['proportionalCommissionBasisPoints'],
            'Manifest execution assumptions proportional commission',
            0,
            10_000,
        ),
        slippageBasisPoints: requireFiniteInRange(
            record['slippageBasisPoints'],
            'Manifest execution assumptions slippage',
            0,
            10_000,
        ),
        partialFillPolicy: 'partial-fill',
        maxVolumeParticipation: requireFiniteInRange(
            record['maxVolumeParticipation'],
            'Manifest execution assumptions max volume participation',
            Number.MIN_VALUE,
            1,
        ),
        insufficientVolumePolicy,
    };
}

function validateCorporateActionAdjustments(
    value: unknown,
): SimulationRunResult['corporateActionAdjustments'] {
    const record = requireRecord(value, 'Manifest corporate-action adjustments');
    requireExactKeys(
        record,
        ['splitRestatementEnabled', 'dividendCashCreditEnabled'],
        'Manifest corporate-action adjustments',
    );
    if (
        typeof record['splitRestatementEnabled'] !== 'boolean' ||
        typeof record['dividendCashCreditEnabled'] !== 'boolean'
    ) {
        throw new RangeError('Manifest corporate-action adjustment opt-ins must be booleans.');
    }
    return {
        splitRestatementEnabled: record['splitRestatementEnabled'],
        dividendCashCreditEnabled: record['dividendCashCreditEnabled'],
    };
}

function validateVersionedRef(
    value: unknown,
    label: string,
): { readonly id: string; readonly version: number } {
    const record = requireRecord(value, label);
    requireExactKeys(record, ['id', 'version'], label);
    return {
        id: requireText(record['id'], `${label} id`),
        version: requirePositiveInteger(record['version'], `${label} version`),
    };
}

type ManifestPayload = Omit<StrategyRunManifest, 'manifestDigest'>;

function manifestDigestFor(payload: ManifestPayload): string {
    return sha256Hex(canonicalizeJsonValue(payload));
}

function sealManifest(payload: ManifestPayload): StrategyRunManifest {
    return deepFreeze({ ...payload, manifestDigest: manifestDigestFor(payload) });
}

/**
 * Build a manifest for a finished run, anchored to the registry.
 * The run's parameters digest must identify a registered entry and
 * the run's strategy id/version/implementation digest must match
 * that entry exactly; an unregistered or mismatched strategy cannot
 * be manifested, because the manifest's whole claim is the registry
 * link. Datasets, metrics and assumptions are re-validated from the
 * run, never copied on trust.
 */
export function createStrategyRunManifest(
    input: CreateStrategyRunManifestInput,
): StrategyRunManifest {
    const { registry, run } = input;
    const createdAt = requireCanonicalTimestamp(input.createdAt, 'Manifest createdAt');
    const entry = registry.entryByDigest(run.strategy.parametersDigest);
    if (entry === undefined) {
        throw new RangeError(
            `Run strategy parameters digest ${run.strategy.parametersDigest} is not registered; a manifest can only link a run to a registered strategy definition.`,
        );
    }
    const descriptor = strategyDescriptorForDefinition(entry.definition);
    if (
        run.strategy.id !== entry.definition.id ||
        run.strategy.version !== entry.definition.version
    ) {
        throw new RangeError(
            `Run strategy ${run.strategy.id} version ${run.strategy.version} does not match registered entry ${entry.definition.id} version ${entry.definition.version} for digest ${entry.digest}.`,
        );
    }
    if (run.strategy.implementationDigest !== descriptor.implementationDigest) {
        throw new RangeError(
            'Run strategy implementation digest does not match the registered definition compiler; the run did not execute this definition as registered.',
        );
    }
    if (!Object.values(Currency).includes(run.currency)) {
        throw new RangeError(`Run currency ${run.currency} is not a known currency.`);
    }
    const decisionAts = run.decisions.map((decision, index) =>
        requireCanonicalTimestamp(
            decision.decisionAt,
            `Run decision ${String(index + 1)} decisionAt`,
        ),
    );
    for (let index = 1; index < decisionAts.length; index += 1) {
        const previous = decisionAts[index - 1] ?? '';
        const current = decisionAts[index] ?? '';
        if (current < previous) {
            throw new RangeError(
                'Run decisions are not in chronological order; the decision window cannot be manifested.',
            );
        }
    }
    const datasets = validateDatasets(run.datasetVersions);
    return sealManifest({
        format: STRATEGY_RUN_MANIFEST_FORMAT,
        createdAt,
        run: {
            runId: requireText(run.runId, 'Run id'),
            configurationId: requireText(run.configurationId, 'Run configuration id'),
            engineVersion: requireText(run.engineVersion, 'Run engine version'),
            currency: run.currency,
            recordedAtCutoff: requireCanonicalTimestamp(
                run.recordedAtCutoff,
                'Run recordedAtCutoff',
            ),
            decisionCount: decisionAts.length,
            firstDecisionAt: decisionAts[0] ?? null,
            lastDecisionAt: decisionAts[decisionAts.length - 1] ?? null,
            runRecordDigest:
                input.runRecordDigest === undefined
                    ? null
                    : requireDigest(input.runRecordDigest, 'Run record digest'),
        },
        strategy: {
            id: entry.definition.id,
            version: entry.definition.version,
            registryDigest: entry.digest,
            implementationDigest: descriptor.implementationDigest,
            supersedesDigest: entry.supersedesDigest ?? null,
            lifecycleAtCreation: registry.lifecycleOf(entry.digest),
        },
        parameters: validateStrategyDefinition(entry.definition),
        datasets,
        datasetDigest: datasetDigestFor(datasets),
        universe: validateVersionedRef(run.universe, 'Run universe'),
        calendar: validateVersionedRef(run.calendar, 'Run calendar'),
        executionAssumptions: validateExecutionAssumptions(run.executionAssumptions),
        corporateActionAdjustments: validateCorporateActionAdjustments(
            run.corporateActionAdjustments,
        ),
        metrics: metricsSummaryFromRun(run.metrics),
    });
}

function datasetProvenanceFor(run: SimulationRunResult): BacktestRunDatasetProvenance[] {
    const byVersion = new Map<string, BacktestRunDatasetProvenance>();
    for (const dataset of validateDatasets(run.datasetVersions)) {
        byVersion.set(`${dataset.id}@${String(dataset.version)}`, {
            id: dataset.id,
            version: dataset.version,
            contentDigest: dataset.contentDigest,
        });
    }
    return [...byVersion.values()];
}

/**
 * Build a manifest for a run loaded from run storage. The record is
 * put through the existing `validateBacktestRunResult()` and its id
 * must equal the recomputed content address of its configuration
 * and result; a record that does not hash to its own id is refused,
 * and the verified content address is recorded in the manifest.
 */
export function createStrategyRunManifestForStoredRun(
    input: CreateStrategyRunManifestForStoredRunInput,
): StrategyRunManifest {
    const { record } = input;
    validateBacktestRunResult(
        record.result,
        record.configuration,
        datasetProvenanceFor(record.result),
    );
    const runRecordDigest = sha256Hex(
        canonicalizeBacktestRunRecord(record.result, record.configuration),
    );
    if (record.id !== runRecordDigest) {
        throw new RangeError(
            'Stored run record id does not match the content address of its configuration and result; the record is rejected, not re-anchored.',
        );
    }
    return createStrategyRunManifest({
        registry: input.registry,
        run: record.result,
        createdAt: input.createdAt,
        runRecordDigest,
    });
}

const MANIFEST_KEYS: readonly string[] = [
    'format',
    'manifestDigest',
    'createdAt',
    'run',
    'strategy',
    'parameters',
    'datasets',
    'datasetDigest',
    'universe',
    'calendar',
    'executionAssumptions',
    'corporateActionAdjustments',
    'metrics',
];

/**
 * Verify a manifest document (object form) and return it normalised
 * and frozen. Every field is re-validated, the parameters digest is
 * recomputed from the embedded definition, the dataset digest from
 * the dataset list, and the manifest digest from the whole payload;
 * any mismatch rejects the manifest whole. When a registry is
 * supplied, the strategy digest must identify a registered entry
 * with identical parameters and supersedes chain (the lifecycle at
 * creation is historical and need not still hold).
 */
export function verifyStrategyRunManifest(
    value: unknown,
    registry?: StrategyRegistry,
): StrategyRunManifest {
    const record = requireRecord(value, 'Strategy run manifest');
    requireExactKeys(record, MANIFEST_KEYS, 'Strategy run manifest');
    if (record['format'] !== STRATEGY_RUN_MANIFEST_FORMAT) {
        throw new RangeError(
            `Strategy run manifest format must be '${STRATEGY_RUN_MANIFEST_FORMAT}'.`,
        );
    }
    const manifestDigest = requireDigest(record['manifestDigest'], 'Manifest digest');

    const runRecord = requireRecord(record['run'], 'Manifest run');
    requireExactKeys(
        runRecord,
        [
            'runId',
            'configurationId',
            'engineVersion',
            'currency',
            'recordedAtCutoff',
            'decisionCount',
            'firstDecisionAt',
            'lastDecisionAt',
            'runRecordDigest',
        ],
        'Manifest run',
    );
    const currency = Object.values(Currency).find(
        (candidate) => candidate === runRecord['currency'],
    );
    if (currency === undefined) {
        throw new RangeError('Manifest run currency is not a known currency.');
    }
    const decisionCount = requireNonNegativeInteger(
        runRecord['decisionCount'],
        'Manifest run decision count',
    );
    const firstDecisionAt =
        runRecord['firstDecisionAt'] === null
            ? null
            : requireCanonicalTimestamp(
                  runRecord['firstDecisionAt'],
                  'Manifest run first decision',
              );
    const lastDecisionAt =
        runRecord['lastDecisionAt'] === null
            ? null
            : requireCanonicalTimestamp(runRecord['lastDecisionAt'], 'Manifest run last decision');
    if (
        (decisionCount === 0 && (firstDecisionAt !== null || lastDecisionAt !== null)) ||
        (decisionCount > 0 && (firstDecisionAt === null || lastDecisionAt === null)) ||
        (firstDecisionAt !== null && lastDecisionAt !== null && lastDecisionAt < firstDecisionAt)
    ) {
        throw new RangeError(
            'Manifest run decision window is inconsistent with its decision count.',
        );
    }

    const strategyRecord = requireRecord(record['strategy'], 'Manifest strategy');
    requireExactKeys(
        strategyRecord,
        [
            'id',
            'version',
            'registryDigest',
            'implementationDigest',
            'supersedesDigest',
            'lifecycleAtCreation',
        ],
        'Manifest strategy',
    );
    const rawLifecycle = strategyRecord['lifecycleAtCreation'];
    if (rawLifecycle !== 'draft' && rawLifecycle !== 'active' && rawLifecycle !== 'retired') {
        throw new RangeError(
            "Manifest strategy lifecycleAtCreation must be 'draft', 'active' or 'retired'.",
        );
    }
    const lifecycleAtCreation: StrategyLifecycle = rawLifecycle;
    const strategy = {
        id: requireText(strategyRecord['id'], 'Manifest strategy id'),
        version: requireText(strategyRecord['version'], 'Manifest strategy version'),
        registryDigest: requireDigest(
            strategyRecord['registryDigest'],
            'Manifest strategy registry digest',
        ),
        implementationDigest: requireDigest(
            strategyRecord['implementationDigest'],
            'Manifest strategy implementation digest',
        ),
        supersedesDigest:
            strategyRecord['supersedesDigest'] === null
                ? null
                : requireDigest(
                      strategyRecord['supersedesDigest'],
                      'Manifest strategy supersedes digest',
                  ),
        lifecycleAtCreation,
    };

    const parameters = validateStrategyDefinition(record['parameters']);
    const descriptor = strategyDescriptorForDefinition(parameters);
    if (descriptor.parametersDigest !== strategy.registryDigest) {
        throw new RangeError(
            'Manifest parameters do not hash to the manifest strategy registry digest; the manifest is rejected, not repaired.',
        );
    }
    if (descriptor.implementationDigest !== strategy.implementationDigest) {
        throw new RangeError(
            'Manifest strategy implementation digest does not match the definition compiler for its parameters.',
        );
    }
    if (parameters.id !== strategy.id || parameters.version !== strategy.version) {
        throw new RangeError('Manifest strategy id/version do not match its embedded parameters.');
    }

    const datasets = validateDatasets(record['datasets']);
    // The stored order is part of the document: a reordered list is
    // a different document, even though the digest is order-canonical.
    if (canonicalizeJsonValue(record['datasets']) !== canonicalizeJsonValue(datasets)) {
        throw new RangeError('Manifest datasets are not in canonical sorted order.');
    }
    const datasetDigest = requireDigest(record['datasetDigest'], 'Manifest dataset digest');
    if (datasetDigestFor(datasets) !== datasetDigest) {
        throw new RangeError(
            'Manifest dataset digest does not match its dataset list; the manifest is rejected, not repaired.',
        );
    }

    const payload: ManifestPayload = {
        format: STRATEGY_RUN_MANIFEST_FORMAT,
        createdAt: requireCanonicalTimestamp(record['createdAt'], 'Manifest createdAt'),
        run: {
            runId: requireText(runRecord['runId'], 'Manifest run id'),
            configurationId: requireText(
                runRecord['configurationId'],
                'Manifest run configuration id',
            ),
            engineVersion: requireText(runRecord['engineVersion'], 'Manifest run engine version'),
            currency,
            recordedAtCutoff: requireCanonicalTimestamp(
                runRecord['recordedAtCutoff'],
                'Manifest run recordedAtCutoff',
            ),
            decisionCount,
            firstDecisionAt,
            lastDecisionAt,
            runRecordDigest:
                runRecord['runRecordDigest'] === null
                    ? null
                    : requireDigest(runRecord['runRecordDigest'], 'Manifest run record digest'),
        },
        strategy,
        parameters,
        datasets,
        datasetDigest,
        universe: validateVersionedRef(record['universe'], 'Manifest universe'),
        calendar: validateVersionedRef(record['calendar'], 'Manifest calendar'),
        executionAssumptions: validateExecutionAssumptions(record['executionAssumptions']),
        corporateActionAdjustments: validateCorporateActionAdjustments(
            record['corporateActionAdjustments'],
        ),
        metrics: validateMetricsSummary(record['metrics']),
    };
    if (manifestDigestFor(payload) !== manifestDigest) {
        throw new RangeError(
            'Manifest digest does not match its contents; the manifest has been altered and is rejected, not repaired.',
        );
    }

    if (registry !== undefined) {
        const entry = registry.entryByDigest(strategy.registryDigest);
        if (entry === undefined) {
            throw new RangeError(
                `Manifest strategy registry digest ${strategy.registryDigest} is not in the supplied registry; the registry link cannot be verified.`,
            );
        }
        if (canonicalizeJsonValue(entry.definition) !== canonicalizeJsonValue(parameters)) {
            throw new RangeError(
                'Manifest parameters differ from the registered definition for its registry digest.',
            );
        }
        if ((entry.supersedesDigest ?? null) !== strategy.supersedesDigest) {
            throw new RangeError(
                'Manifest supersedes digest differs from the registered entry; the version chain cannot be verified.',
            );
        }
    }
    return deepFreeze({ ...payload, manifestDigest });
}

/** Deterministic canonical-JSON serialisation; the manifest is verified first. */
export function serializeStrategyRunManifest(
    manifest: StrategyRunManifest,
    registry?: StrategyRegistry,
): string {
    return canonicalizeJsonValue(verifyStrategyRunManifest(manifest, registry));
}

/** Parse and verify a serialised manifest; a tampered document fails closed. */
export function deserializeStrategyRunManifest(
    serialized: string,
    registry?: StrategyRegistry,
): StrategyRunManifest {
    let parsed: unknown;
    try {
        parsed = JSON.parse(serialized);
    } catch {
        throw new RangeError('Strategy run manifest document is not valid JSON.');
    }
    return verifyStrategyRunManifest(parsed, registry);
}

function requireManifestFieldMatches(
    manifestValue: unknown,
    runValue: unknown,
    label: string,
): void {
    if (canonicalizeJsonValue(manifestValue) !== canonicalizeJsonValue(runValue)) {
        throw new RangeError(
            `Manifest ${label} does not match the run; the manifest does not describe this run.`,
        );
    }
}

/**
 * Verify a manifest and that it describes exactly this run: every
 * linked field (run identity, strategy digests, datasets, universe,
 * calendar, assumptions, metrics) is re-derived from the run and
 * compared. This is the check that anchors manifest metrics and
 * dataset digests to a run the manifest does not control.
 */
export function verifyStrategyRunManifestMatchesRun(
    manifest: StrategyRunManifest,
    run: SimulationRunResult,
    registry?: StrategyRegistry,
): StrategyRunManifest {
    const verified = verifyStrategyRunManifest(manifest, registry);
    requireManifestFieldMatches(verified.run.runId, run.runId, 'run id');
    requireManifestFieldMatches(
        verified.run.configurationId,
        run.configurationId,
        'configuration id',
    );
    requireManifestFieldMatches(verified.run.engineVersion, run.engineVersion, 'engine version');
    requireManifestFieldMatches(verified.run.currency, run.currency, 'currency');
    requireManifestFieldMatches(
        verified.run.recordedAtCutoff,
        run.recordedAtCutoff,
        'recorded-at cutoff',
    );
    requireManifestFieldMatches(verified.run.decisionCount, run.decisions.length, 'decision count');
    requireManifestFieldMatches(
        verified.run.firstDecisionAt,
        run.decisions[0]?.decisionAt ?? null,
        'first decision time',
    );
    requireManifestFieldMatches(
        verified.run.lastDecisionAt,
        run.decisions[run.decisions.length - 1]?.decisionAt ?? null,
        'last decision time',
    );
    requireManifestFieldMatches(verified.strategy.id, run.strategy.id, 'strategy id');
    requireManifestFieldMatches(
        verified.strategy.version,
        run.strategy.version,
        'strategy version',
    );
    requireManifestFieldMatches(
        verified.strategy.registryDigest,
        run.strategy.parametersDigest,
        'strategy registry digest',
    );
    requireManifestFieldMatches(
        verified.strategy.implementationDigest,
        run.strategy.implementationDigest,
        'strategy implementation digest',
    );
    requireManifestFieldMatches(
        verified.datasets,
        validateDatasets(run.datasetVersions),
        'datasets',
    );
    requireManifestFieldMatches(
        verified.universe,
        validateVersionedRef(run.universe, 'Run universe'),
        'universe',
    );
    requireManifestFieldMatches(
        verified.calendar,
        validateVersionedRef(run.calendar, 'Run calendar'),
        'calendar',
    );
    requireManifestFieldMatches(
        verified.executionAssumptions,
        validateExecutionAssumptions(run.executionAssumptions),
        'execution assumptions',
    );
    requireManifestFieldMatches(
        verified.corporateActionAdjustments,
        validateCorporateActionAdjustments(run.corporateActionAdjustments),
        'corporate-action adjustments',
    );
    requireManifestFieldMatches(verified.metrics, metricsSummaryFromRun(run.metrics), 'metrics');
    return verified;
}

const PARAMETER_FIELDS: readonly string[] = [
    'name',
    'interval',
    'rules',
    'sizing',
    'constraints',
    'exitOnRuleFalse',
];

function parameterDifferences(
    manifests: readonly StrategyRunManifest[],
): StrategyParameterDifference[] {
    const differences: StrategyParameterDifference[] = [];
    for (const field of PARAMETER_FIELDS) {
        const values = manifests.map((manifest) => {
            const parameters = manifest.parameters as unknown as Record<string, unknown>;
            return field in parameters ? parameters[field] : null;
        });
        const canonical = values.map((value) => canonicalizeJsonValue(value));
        if (new Set(canonical).size > 1) {
            differences.push({
                field,
                valuesByVersion: manifests.map((manifest, index) => ({
                    version: manifest.strategy.version,
                    // Parsed from the canonical form so callers cannot
                    // mutate the frozen manifest through the result.
                    value: JSON.parse(canonical[index] ?? 'null') as unknown,
                })),
            });
        }
    }
    return differences;
}

/**
 * Compare runs of different registered versions of ONE strategy.
 * Every manifest is verified against the registry and its run
 * before any arithmetic; distinct versions/digests/runs are
 * required. Metric rows and deltas come from `compareRuns()`
 * unchanged; this layer adds parameter differences, lifecycle and
 * supersedes context, and dataset-digest equality. No winner is
 * declared and no version is recommended or authorised.
 */
export function compareStrategyVersionRuns(
    input: CompareStrategyVersionRunsInput,
): StrategyVersionRunComparison {
    const { registry, pairs } = input;
    if (pairs.length < 2) {
        throw new RangeError(
            'Strategy version comparison requires at least two manifest/run pairs.',
        );
    }
    const manifests = pairs.map((pair) =>
        verifyStrategyRunManifestMatchesRun(pair.manifest, pair.run, registry),
    );
    const first = manifests[0];
    if (first === undefined) {
        throw new RangeError(
            'Strategy version comparison requires at least two manifest/run pairs.',
        );
    }
    const strategyId = first.strategy.id;
    if (manifests.some((manifest) => manifest.strategy.id !== strategyId)) {
        throw new RangeError(
            'Strategy version comparison requires every run to be a version of the same strategy id; different strategies belong in compareRuns, not a version comparison.',
        );
    }
    const distinct = (label: string, values: readonly string[]): void => {
        if (new Set(values).size !== values.length) {
            throw new RangeError(
                `Strategy version comparison requires distinct ${label} per pair.`,
            );
        }
    };
    distinct(
        'strategy versions',
        manifests.map((manifest) => manifest.strategy.version),
    );
    distinct(
        'registry digests',
        manifests.map((manifest) => manifest.strategy.registryDigest),
    );
    distinct(
        'manifest digests',
        manifests.map((manifest) => manifest.manifestDigest),
    );
    distinct(
        'run ids',
        manifests.map((manifest) => manifest.run.runId),
    );

    const datasetDigests = new Set(manifests.map((manifest) => manifest.datasetDigest));
    if (input.requireSameDatasetDigest === true && datasetDigests.size > 1) {
        throw new RangeError(
            'Compared strategy versions ran over different dataset digests and requireSameDatasetDigest is set; refusing a comparison that is not over identical data.',
        );
    }

    const comparison = compareRuns(pairs.map((pair) => pair.run));
    const warnings: string[] = [];
    if (datasetDigests.size > 1) {
        warnings.push(
            'Compared strategy versions ran over different dataset digests; deltas may reflect different data, not only different parameters.',
        );
    }
    for (const manifest of manifests) {
        const currentLifecycle = registry.lifecycleOf(manifest.strategy.registryDigest);
        if (currentLifecycle !== 'active') {
            warnings.push(
                `Strategy ${strategyId} version ${manifest.strategy.version} is currently ${currentLifecycle} in the registry (lifecycle at manifest creation: ${manifest.strategy.lifecycleAtCreation}); the comparison is historical and does not authorise its use.`,
            );
        }
    }
    for (let index = 1; index < manifests.length; index += 1) {
        const previous = manifests[index - 1];
        const current = manifests[index];
        if (
            previous !== undefined &&
            current !== undefined &&
            current.strategy.supersedesDigest !== previous.strategy.registryDigest
        ) {
            warnings.push(
                `Strategy ${strategyId} version ${current.strategy.version} does not directly supersede version ${previous.strategy.version} in the registry chain; compared versions are not adjacent successors.`,
            );
        }
    }
    for (const warning of comparison.warnings) {
        if (!warnings.includes(warning)) {
            warnings.push(warning);
        }
    }

    return deepFreeze({
        strategyId,
        versions: manifests.map((manifest) => ({
            version: manifest.strategy.version,
            registryDigest: manifest.strategy.registryDigest,
            manifestDigest: manifest.manifestDigest,
            runId: manifest.run.runId,
            runRecordDigest: manifest.run.runRecordDigest,
            datasetDigest: manifest.datasetDigest,
            supersedesDigest: manifest.strategy.supersedesDigest,
            lifecycleAtCreation: manifest.strategy.lifecycleAtCreation,
            currentLifecycle: registry.lifecycleOf(manifest.strategy.registryDigest),
        })),
        parameterDifferences: parameterDifferences(manifests),
        comparison,
        warnings,
    });
}

/**
 * Compare stored runs of different registered versions of one
 * strategy. Each record must hash to its own content address, pass
 * the existing run-storage validation, and be the exact record its
 * manifest anchors to (`run.runRecordDigest`); only then does the
 * version comparison run.
 */
export function compareStoredStrategyVersionRuns(
    input: CompareStoredStrategyVersionRunsInput,
): StrategyVersionRunComparison {
    const pairs = input.pairs.map((pair, index) => {
        const label = `Stored strategy version pair ${String(index + 1)}`;
        validateBacktestRunResult(
            pair.record.result,
            pair.record.configuration,
            datasetProvenanceFor(pair.record.result),
        );
        const runRecordDigest = sha256Hex(
            canonicalizeBacktestRunRecord(pair.record.result, pair.record.configuration),
        );
        if (pair.record.id !== runRecordDigest) {
            throw new RangeError(
                `${label} record id does not match the content address of its configuration and result; the record is rejected.`,
            );
        }
        const manifest = verifyStrategyRunManifest(pair.manifest, input.registry);
        if (manifest.run.runRecordDigest === null) {
            throw new RangeError(
                `${label} manifest is not anchored to a stored run record (runRecordDigest is null); stored comparison requires the anchor.`,
            );
        }
        if (manifest.run.runRecordDigest !== runRecordDigest) {
            throw new RangeError(
                `${label} manifest anchors to a different stored run record than the one supplied.`,
            );
        }
        return { manifest, run: pair.record.result };
    });
    return compareStrategyVersionRuns({
        registry: input.registry,
        pairs,
        ...(input.requireSameDatasetDigest === undefined
            ? {}
            : { requireSameDatasetDigest: input.requireSameDatasetDigest }),
    });
}
