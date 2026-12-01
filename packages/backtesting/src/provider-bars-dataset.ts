import { createHash } from 'node:crypto';

import type {
    BacktestLicenseStatus,
    BacktestPointInTimeStatus,
    BacktestSourceKind,
    DatasetPermittedUse,
    IsoTimestamp,
} from './contracts.js';
import type { BacktestDataset, BacktestDatasetSource } from './contracts.js';
import type { DatasetEligibility, HistoricalBar, InstrumentReference } from '@pfo/market-data';
import { ALPHA_VANTAGE_DESCRIPTOR, NSE_BHAVCOPY_DESCRIPTOR } from '@pfo/market-data';
import { computeDatasetContentDigest } from './dataset-content-digest.js';
import { canonicalizeJsonValue } from './run-storage.js';
import { validateBacktestDataset } from './validation.js';

/**
 * Provider bars → backtest dataset (IPM-06 provider integration).
 *
 * This is the bridge from a provider's `HistoricalBar[]` output to
 * the dataset the quality gate, the content-digest scheme and the
 * simulator already accept. It builds a dataset; it never fetches,
 * never invents a bar, and never fills a gap. A missing session in
 * the provider's bars stays missing: the dataset's coverage status
 * is `complete` only when the bars cover exactly the caller-supplied
 * expected schedule, and `partial` otherwise, so the quality gate
 * sees the gap.
 *
 * The caller supplies everything the provider cannot evidence:
 * the dataset identity, the coverage window and expected schedule
 * (from a reviewed trading calendar), the import time, the source
 * licensing/terms (which the converter records verbatim — it does
 * not upgrade a `restricted` license to `reviewed`), and the
 * SHA-256 of each raw provider file the bars came from. For the
 * two providers with fixed licence positions, use the helpers
 * below instead of hand-writing the source: `nseBhavcopyDatasetSource`
 * always records `licenseStatus: 'restricted'` and
 * `eligibility: 'restricted'` (D-M6-MD-1), and
 * `alphaVantageDatasetSource` always records
 * `eligibility: 'permission_required'` until a licence review
 * records otherwise. Eligibility is never upgraded by this bridge.
 *
 * Raw-artifact digest scheme: `source.contentDigest` is the SHA-256
 * of the canonical JSON of the sorted `[{ date, sha256 }]` list of
 * per-day raw file digests the caller supplies. A dataset built
 * from different raw files therefore has a different source digest,
 * and the normalized `contentDigest` (shared scheme in
 * `./dataset-content-digest.ts`) covers the bars and metadata.
 *
 * Availability: a bar's `availableAt` comes only from the
 * caller-supplied `availableAtForBar` function. For NSE bhavcopy
 * bars the caller passes `(bar) =>
 * nseBhavcopyAvailableAt(bar.endAt.slice(0, 10))` from
 * `@pfo/market-data` — the documented next-midnight-IST bound. No
 * availability timestamp is ever substituted with a bar end,
 * retrieval or import time. Without the function, bars carry no
 * `availableAt` and the caller must not claim
 * `pointInTimeStatus: 'per-observation'`.
 */

export interface ProviderRawFileDigest {
    /** Trading date of the raw file, `YYYY-MM-DD`. */
    readonly date: string;
    /** Lowercase hex SHA-256 of the raw file bytes. */
    readonly sha256: string;
}

export interface ProviderBarsDatasetSource {
    readonly kind: BacktestSourceKind;
    readonly name: string;
    readonly url?: string;
    readonly licenseName: string;
    readonly licenseStatus: BacktestLicenseStatus;
    /**
     * What the dataset's licence permits (Mission 7 eligibility).
     * The converter records it verbatim; when absent the run
     * validator resolves the effective eligibility from
     * `licenseStatus`. NSE bhavcopy callers must pass
     * `licenseStatus: 'restricted'` and `eligibility: 'restricted'`;
     * Alpha Vantage callers must pass
     * `eligibility: 'permission_required'` until a licence review
     * records otherwise.
     */
    readonly eligibility?: DatasetEligibility;
    readonly termsUrl?: string;
    readonly attributionText: string;
    readonly licenseReviewedAt?: IsoTimestamp;
    readonly permittedUses?: readonly DatasetPermittedUse[];
    readonly pointInTimeStatus: BacktestPointInTimeStatus;
    readonly pointInTimeLimitation?: string;
}

/**
 * Fixed dataset source for NSE bhavcopy data (D-M6-MD-1).
 * NSE's Terms of Use prohibit systematic collection and use for
 * gaming, virtual trading or simulation, so the source is always
 * `licenseStatus: 'restricted'` with `eligibility: 'restricted'`;
 * the run validator refuses it. Only a licence review recording
 * NSE's prior written permission may change that, and it is
 * recorded through `applyLicenceReview`, never here.
 */
export function nseBhavcopyDatasetSource(): Omit<
    ProviderBarsDatasetSource,
    'pointInTimeStatus' | 'pointInTimeLimitation'
> {
    return {
        kind: 'exchange',
        name: 'NSE bhavcopy (nsearchives.nseindia.com)',
        licenseName: NSE_BHAVCOPY_DESCRIPTOR.licenseName,
        licenseStatus: 'restricted',
        eligibility: 'restricted',
        termsUrl: NSE_BHAVCOPY_DESCRIPTOR.termsUrl,
        attributionText: NSE_BHAVCOPY_DESCRIPTOR.attributionText,
    };
}

/**
 * Fixed dataset source for Alpha Vantage data. The provider's
 * Terms of Service grant personal, non-commercial use and never
 * mention simulation, so the source is always
 * `eligibility: 'permission_required'` with
 * `licenseStatus: 'unreviewed'` until a licence review records
 * otherwise. The run validator refuses it as-is.
 */
export function alphaVantageDatasetSource(): Omit<
    ProviderBarsDatasetSource,
    'pointInTimeStatus' | 'pointInTimeLimitation'
> {
    return {
        kind: 'provider',
        name: 'Alpha Vantage',
        licenseName: ALPHA_VANTAGE_DESCRIPTOR.licenseName,
        licenseStatus: 'unreviewed',
        eligibility: 'permission_required',
        termsUrl: ALPHA_VANTAGE_DESCRIPTOR.termsUrl,
        attributionText: ALPHA_VANTAGE_DESCRIPTOR.attributionText,
    };
}

export interface ProviderBarsDatasetInput {
    readonly id: string;
    readonly version: number;
    readonly instrument: InstrumentReference;
    readonly bars: readonly HistoricalBar[];
    readonly coverage: {
        readonly startAt: IsoTimestamp;
        readonly endAt: IsoTimestamp;
        readonly expectedBarEndAt: readonly IsoTimestamp[];
    };
    readonly recordedAt: IsoTimestamp;
    /** When the provider data was retrieved; recorded in the dataset source as `retrievedAt`. */
    readonly retrievedAt: IsoTimestamp;
    readonly source: ProviderBarsDatasetSource;
    readonly rawFileDigests: readonly ProviderRawFileDigest[];
    readonly availableAtForBar?: (bar: HistoricalBar) => IsoTimestamp | undefined;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function requireDigest(value: unknown, label: string): string {
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
        throw new RangeError(`${label} must be a lowercase hex SHA-256 digest.`);
    }
    return value;
}

/**
 * Build a validated backtest dataset from provider bars. Throws
 * RangeError on any invalid input; the result is validated with
 * `validateBacktestDataset()` before it is returned.
 */
export function providerBarsToBacktestDataset(input: ProviderBarsDatasetInput): BacktestDataset {
    // Runtime guards run on `unknown` aliases: `Array.isArray` on a
    // typed array would narrow it to `any[]`, and `=== null` checks
    // on typed values are flagged as unnecessary. The typed values
    // are used after the guards pass.
    const rawInput: unknown = input;
    if (rawInput === null || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
        throw new RangeError('Provider bars dataset input must be an object.');
    }
    if (typeof input.id !== 'string' || input.id.trim() === '') {
        throw new RangeError('Provider bars dataset id must be a non-empty string.');
    }
    if (!Number.isSafeInteger(input.version) || input.version < 1) {
        throw new RangeError('Provider bars dataset version must be a positive safe integer.');
    }
    if (!isCanonicalTimestamp(input.recordedAt)) {
        throw new RangeError(
            'Provider bars dataset recordedAt must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    if (!isCanonicalTimestamp(input.retrievedAt)) {
        throw new RangeError(
            'Provider bars dataset retrievedAt must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    const rawBars: unknown = input.bars;
    if (!Array.isArray(rawBars) || rawBars.length === 0) {
        throw new RangeError(
            'Provider bars dataset requires at least one bar; no bars were synthesised.',
        );
    }
    const rawDigests: unknown = input.rawFileDigests;
    if (!Array.isArray(rawDigests) || rawDigests.length === 0) {
        throw new RangeError(
            'Provider bars dataset requires at least one raw file digest; provenance without the raw artifact digest is refused.',
        );
    }
    const digests = [...input.rawFileDigests];
    const seenDates = new Set<string>();
    for (const digest of digests) {
        const rawDigest: unknown = digest;
        if (rawDigest === null || typeof rawDigest !== 'object' || Array.isArray(rawDigest)) {
            throw new RangeError('Provider raw file digest must be an object.');
        }
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(digest.date) ||
            !Number.isFinite(Date.parse(`${digest.date}T00:00:00.000Z`))
        ) {
            throw new RangeError(
                `Provider raw file digest date '${digest.date}' must be a YYYY-MM-DD calendar date.`,
            );
        }
        requireDigest(digest.sha256, 'Provider raw file digest sha256');
        if (seenDates.has(digest.date)) {
            throw new RangeError(
                `Provider raw file digests contain duplicate date ${digest.date}.`,
            );
        }
        seenDates.add(digest.date);
    }
    digests.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const coverage = input.coverage;
    const rawCoverage: unknown = coverage;
    if (rawCoverage === null || typeof rawCoverage !== 'object' || Array.isArray(rawCoverage)) {
        throw new RangeError('Provider bars dataset coverage must be an object.');
    }
    if (
        !isCanonicalTimestamp(coverage.startAt) ||
        !isCanonicalTimestamp(coverage.endAt) ||
        coverage.endAt <= coverage.startAt
    ) {
        throw new RangeError(
            'Provider bars dataset coverage must have canonical startAt/endAt with endAt after startAt.',
        );
    }
    const rawExpected: unknown = coverage.expectedBarEndAt;
    if (!Array.isArray(rawExpected) || rawExpected.length === 0) {
        throw new RangeError(
            'Provider bars dataset requires a non-empty expected bar schedule; completeness cannot be checked without one.',
        );
    }
    for (const timestamp of coverage.expectedBarEndAt) {
        if (!isCanonicalTimestamp(timestamp)) {
            throw new RangeError(
                'Provider bars dataset expected bar schedule must contain canonical UTC ISO-8601 timestamps.',
            );
        }
    }

    const firstBar = input.bars[0] as HistoricalBar;
    const adjustmentBasis = firstBar.adjustmentBasis;
    if (adjustmentBasis === 'unknown') {
        throw new RangeError(
            'Provider bars dataset requires a known adjustment basis; an unknown basis is refused.',
        );
    }
    const marketTimeZone = firstBar.marketTimeZone;
    let previousStartAt: string | undefined;
    const seenEndAt = new Set<string>();
    const bars = input.bars.map((bar) => {
        if (bar.instrumentId !== input.instrument.instrumentId) {
            throw new RangeError(
                `Provider bar instrument ${bar.instrumentId} does not match dataset instrument ${input.instrument.instrumentId}; bars from another instrument are never merged.`,
            );
        }
        if (bar.interval !== '1d') {
            throw new RangeError(
                `Provider bar interval ${bar.interval} is not daily (1d); this release accepts daily bars only.`,
            );
        }
        if (bar.currency !== input.instrument.currency) {
            throw new RangeError(
                `Provider bar currency ${bar.currency} does not match dataset instrument currency ${input.instrument.currency}; mixed currencies are never converted.`,
            );
        }
        if (bar.adjustmentBasis !== adjustmentBasis) {
            throw new RangeError(
                'Provider bars must share one adjustment basis; mixed bases are never reconciled.',
            );
        }
        if (bar.marketTimeZone !== marketTimeZone) {
            throw new RangeError('Provider bars must share one market timezone.');
        }
        if (
            !isCanonicalTimestamp(bar.startAt) ||
            !isCanonicalTimestamp(bar.endAt) ||
            bar.endAt <= bar.startAt
        ) {
            throw new RangeError(
                'Provider bar startAt/endAt must be canonical timestamps with endAt after startAt.',
            );
        }
        if (previousStartAt !== undefined && bar.startAt <= previousStartAt) {
            throw new RangeError('Provider bars must be strictly ordered by startAt.');
        }
        previousStartAt = bar.startAt;
        if (seenEndAt.has(bar.endAt)) {
            throw new RangeError(`Provider bars contain a duplicate session ending ${bar.endAt}.`);
        }
        seenEndAt.add(bar.endAt);
        if (
            !Number.isFinite(bar.open) ||
            !Number.isFinite(bar.high) ||
            !Number.isFinite(bar.low) ||
            !Number.isFinite(bar.close) ||
            bar.open <= 0 ||
            bar.high <= 0 ||
            bar.low <= 0 ||
            bar.close <= 0 ||
            bar.high < Math.max(bar.open, bar.close, bar.low) ||
            bar.low > Math.min(bar.open, bar.close, bar.high)
        ) {
            throw new RangeError(
                `Provider bar ending ${bar.endAt} has impossible OHLC values; it is refused, never repaired.`,
            );
        }
        if (bar.volume !== undefined && (!Number.isFinite(bar.volume) || bar.volume < 0)) {
            throw new RangeError(`Provider bar ending ${bar.endAt} has an invalid volume.`);
        }
        const availableAt = input.availableAtForBar?.(bar);
        if (availableAt !== undefined && !isCanonicalTimestamp(availableAt)) {
            throw new RangeError(
                'Provider bar availableAt must be a canonical UTC ISO-8601 timestamp when supplied.',
            );
        }
        if (input.source.pointInTimeStatus === 'per-observation' && availableAt === undefined) {
            throw new RangeError(
                'Provider bars dataset claims per-observation point-in-time status but a bar has no availableAt; availability is never substituted.',
            );
        }
        return {
            instrumentId: bar.instrumentId,
            providerInstrumentId: bar.providerInstrumentId,
            interval: bar.interval,
            startAt: bar.startAt,
            endAt: bar.endAt,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            currency: bar.currency,
            ...(bar.volume === undefined ? {} : { volume: bar.volume }),
            adjustmentBasis: bar.adjustmentBasis,
            marketTimeZone: bar.marketTimeZone,
            ...(availableAt === undefined ? {} : { availableAt }),
            recordedAt: input.recordedAt,
        };
    });

    const expectedSet = new Set(coverage.expectedBarEndAt);
    const complete =
        bars.length === coverage.expectedBarEndAt.length &&
        bars.every((bar) => expectedSet.has(bar.endAt));

    const source: BacktestDatasetSource = {
        kind: input.source.kind,
        name: input.source.name,
        ...(input.source.url === undefined ? {} : { url: input.source.url }),
        licenseName: input.source.licenseName,
        licenseStatus: input.source.licenseStatus,
        ...(input.source.eligibility === undefined
            ? {}
            : { eligibility: input.source.eligibility }),
        ...(input.source.termsUrl === undefined ? {} : { termsUrl: input.source.termsUrl }),
        attributionText: input.source.attributionText,
        retrievedAt: input.retrievedAt,
        contentDigest: sha256Hex(canonicalizeJsonValue(digests)),
        ...(input.source.licenseReviewedAt === undefined
            ? {}
            : { licenseReviewedAt: input.source.licenseReviewedAt }),
        ...(input.source.permittedUses === undefined
            ? {}
            : { permittedUses: [...input.source.permittedUses] }),
        pointInTimeStatus: input.source.pointInTimeStatus,
        ...(input.source.pointInTimeLimitation === undefined
            ? {}
            : { pointInTimeLimitation: input.source.pointInTimeLimitation }),
    };

    const datasetWithoutDigest: Omit<BacktestDataset, 'contentDigest'> = {
        id: input.id,
        version: input.version,
        instrument: input.instrument,
        interval: '1d',
        adjustmentBasis,
        marketTimeZone,
        source,
        recordedAt: input.recordedAt,
        coverage: {
            startAt: coverage.startAt,
            endAt: coverage.endAt,
            status: complete ? 'complete' : 'partial',
            expectedBarEndAt: [...coverage.expectedBarEndAt],
        },
        bars,
    };
    const dataset: BacktestDataset = {
        ...datasetWithoutDigest,
        contentDigest: computeDatasetContentDigest(datasetWithoutDigest),
    };
    try {
        validateBacktestDataset(dataset);
    } catch (error) {
        const detail =
            error instanceof Error ? error.message : 'Unknown dataset validation failure.';
        throw new RangeError(['Provider bars dataset failed validation: ', detail].join(''), {
            cause: error,
        });
    }
    return dataset;
}
