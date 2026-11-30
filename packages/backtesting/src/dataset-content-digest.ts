import { createHash } from 'node:crypto';

import type { BacktestDataset } from './contracts.js';

/**
 * Dataset content-digest scheme (cycle 5, 24h mission market-data/AI).
 *
 * A dataset's `contentDigest` names its *normalized content*: the SHA-256
 * of the canonical JSON of the dataset — id, version, instrument, interval,
 * adjustmentBasis, marketTimeZone, source (minus the source's own raw-artifact
 * digest), recordedAt, coverage and bars — with object keys sorted, arrays in
 * order and `undefined` properties dropped. This scheme is not new: it is the
 * scheme `importBacktestDatasetCsv()` in `./csv-import.ts` has recorded since
 * IPM-08.1 (`normalizedDatasetDigest`), and the store already re-derives it
 * on import and on load by re-parsing the source CSV artifact
 * (`./storage.ts`). What did not exist before this module is a shared,
 * exported definition of it: the importer kept the function private, so no
 * other code — in particular the quality gate — could recompute a dataset's
 * digest from the bars in hand. This module is that shared definition, and
 * the importer now calls it, so there is exactly one implementation.
 *
 * Canonical JSON here is the same rule the run-record digest uses
 * (`canonicalizeJsonValue` in `./run-storage.ts`): object keys sorted in
 * code-unit order, arrays in order, `undefined` object properties dropped
 * and `undefined` array elements rendered as `null` by `JSON.stringify`.
 * The two implementations are cross-checked in
 * `packages/backtesting/tests/dataset-content-digest.test.ts`, which asserts
 * they produce the same digest for a real imported dataset; if either rule
 * ever drifts, that test fails.
 *
 * What the digest covers, and what it does not:
 *
 * - It covers the bars and the dataset metadata listed above. Editing any
 *   bar price, session, availability time, coverage bound or source field
 *   (other than the raw-artifact digest) after the digest was recorded
 *   changes the recomputed digest, so the mismatch is detectable.
 * - It does NOT cover the raw source bytes. The digest of the original CSV
 *   artifact is `source.contentDigest`, recorded separately by the importer
 *   and verified by the store against the artifact bytes on import and on
 *   load. Two datasets imported from different CSV spellings of the same
 *   normalized content (for example LF vs CRLF line endings) therefore share
 *   the same normalized `contentDigest` while their `source.contentDigest`
 *   values differ. The normalized digest names normalized content, not
 *   bytes.
 * - It does NOT prove provenance. A digest recomputed from bars in hand
 *   proves only that those bars are the content the digest names; anyone
 *   holding the bars can recompute it. Trust in where the bars came from
 *   still rests on the source record and the store's artifact verification,
 *   not on this digest.
 *
 * `computeDatasetContentDigest()` throws `RangeError` on a malformed
 * dataset (not an object, no source object, no bars array); it never
 * repairs, defaults or guesses a field. `verifyDatasetContentDigest()`
 * never throws: it reports a mismatch or an uncomputable digest as a
 * failed verification with a reason, for callers (the quality gate) that
 * must report defective data as findings, never throw for it.
 */

function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(canonicalize);
    }
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return Object.fromEntries(
            Object.keys(record)
                .sort()
                .filter((key) => record[key] !== undefined)
                .map((key) => [key, canonicalize(record[key])]),
        );
    }
    return value;
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Compute the normalized content digest of a dataset: the SHA-256 of the
 * canonical JSON of the dataset's id, version, instrument, interval,
 * adjustmentBasis, marketTimeZone, source (minus the source's raw-artifact
 * digest), recordedAt, coverage and bars. The input's own `contentDigest`,
 * when present, is never part of the digest input — a digest cannot name
 * itself. This is exactly the digest `importBacktestDatasetCsv()` records.
 */
export function computeDatasetContentDigest(
    dataset: Omit<BacktestDataset, 'contentDigest'>,
): string {
    const input: unknown = dataset;
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new RangeError('Dataset content digest requires a dataset object.');
    }
    const record = input as Partial<BacktestDataset>;
    const source: unknown = record.source;
    if (source === null || typeof source !== 'object' || Array.isArray(source)) {
        throw new RangeError('Dataset content digest requires a dataset source object.');
    }
    if (!Array.isArray(record.bars)) {
        throw new RangeError('Dataset content digest requires a dataset bars array.');
    }
    const { contentDigest: _rawDigest, ...sourceWithoutArtifactDigest } = source as Record<
        string,
        unknown
    >;
    const digestInput = {
        id: record.id,
        version: record.version,
        instrument: record.instrument,
        interval: record.interval,
        adjustmentBasis: record.adjustmentBasis,
        marketTimeZone: record.marketTimeZone,
        source: sourceWithoutArtifactDigest,
        recordedAt: record.recordedAt,
        coverage: record.coverage,
        bars: record.bars,
    };
    return sha256Hex(JSON.stringify(canonicalize(digestInput)));
}

/** Outcome of verifying a dataset's recorded digest against its bars. */
export interface DatasetContentDigestVerification {
    readonly ok: boolean;
    /** Digest recomputed from the dataset's bars and metadata, or null when it could not be computed. */
    readonly recomputedDigest: string | null;
    /** Why verification failed, or null when it passed. */
    readonly reason: string | null;
}

/**
 * Verify a dataset's recorded `contentDigest` against its bars and
 * metadata, under the scheme `computeDatasetContentDigest()` defines.
 * Never throws: a dataset that cannot be canonicalized is reported as
 * unverifiable, and a digest that does not match the recomputed one is
 * reported as a mismatch, each with an explicit reason. A passing result
 * proves only that the bars in hand are the content the recorded digest
 * names — see the module docstring on what the digest does not prove.
 */
export function verifyDatasetContentDigest(
    dataset: BacktestDataset,
): DatasetContentDigestVerification {
    let recomputed: string;
    try {
        recomputed = computeDatasetContentDigest(dataset);
    } catch (error) {
        return {
            ok: false,
            recomputedDigest: null,
            reason:
                'The dataset content digest cannot be recomputed from its bars and metadata: ' +
                (error instanceof Error ? error.message : 'unknown failure.'),
        };
    }
    if (dataset.contentDigest !== recomputed) {
        return {
            ok: false,
            recomputedDigest: recomputed,
            reason:
                'The recorded content digest does not match the digest ' +
                `${recomputed} recomputed from the dataset's bars and metadata; the bars or metadata ` +
                'in hand are not the content the recorded digest names.',
        };
    }
    return { ok: true, recomputedDigest: recomputed, reason: null };
}
