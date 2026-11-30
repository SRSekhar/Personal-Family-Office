import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type { BacktestDatasetCsvImportMetadata } from '../src/csv-import.js';
import { importBacktestDatasetCsv } from '../src/csv-import.js';
import type { BacktestDataset as Dataset } from '../src/contracts.js';
import {
    computeDatasetContentDigest,
    verifyDatasetContentDigest,
} from '../src/dataset-content-digest.js';
import { canonicalizeJsonValue } from '../src/run-storage.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Two synthetic NSE daily sessions (2026-01-01..02), closes 105 and 115.
const metadata: BacktestDatasetCsvImportMetadata = {
    id: 'dataset-csv-1',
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
    source: {
        kind: 'user-supplied',
        name: 'Synthetic fixture',
        licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed',
        attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation',
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z',
        endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
    },
};
const manifest = '#PFO-BACKTEST-DATASET,1,OHLCV';
const headers =
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId';
const first =
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1';
const second =
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1';
const csv = [manifest, headers, first, second].join('\r\n') + '\r\n';

function imported(): Dataset {
    return importBacktestDatasetCsv(csv, metadata);
}

describe('dataset content digest', () => {
    it('recomputes exactly the digest the CSV importer records', () => {
        // The shared scheme in `./dataset-content-digest.ts` is the
        // scheme the importer has recorded since IPM-08.1: recomputing
        // it from an imported dataset must reproduce the recorded
        // digest bit for bit, or the scheme has drifted from the
        // evidence.
        const dataset = imported();
        expect(computeDatasetContentDigest(dataset)).toBe(dataset.contentDigest);
    });

    it('agrees with the run-storage canonical JSON over the same digest input', () => {
        // The canonical JSON rule here is the same rule the run-record
        // digest uses (`canonicalizeJsonValue` in `./run-storage.ts`).
        // This test builds the digest input independently and hashes it
        // through the run-storage canonicalizer: the two implementations
        // must agree, or one of them has drifted.
        const dataset = imported();
        const { contentDigest: _rawDigest, ...sourceWithoutArtifactDigest } = dataset.source;
        const digestInput = {
            id: dataset.id,
            version: dataset.version,
            instrument: dataset.instrument,
            interval: dataset.interval,
            adjustmentBasis: dataset.adjustmentBasis,
            marketTimeZone: dataset.marketTimeZone,
            source: sourceWithoutArtifactDigest,
            recordedAt: dataset.recordedAt,
            coverage: dataset.coverage,
            bars: dataset.bars,
        };
        const viaRunStorage = createHash('sha256')
            .update(canonicalizeJsonValue(digestInput), 'utf8')
            .digest('hex');
        expect(viaRunStorage).toBe(dataset.contentDigest);
        expect(computeDatasetContentDigest(dataset)).toBe(viaRunStorage);
    });

    it('changes when any bar, coverage bound or source field changes', () => {
        const dataset = imported();
        const original = dataset.contentDigest;
        // One bar price.
        expect(
            computeDatasetContentDigest({
                ...dataset,
                bars: dataset.bars.map((item, index) =>
                    index === 0 ? { ...item, close: 106 } : item,
                ),
            }),
        ).not.toBe(original);
        // One bar session.
        expect(
            computeDatasetContentDigest({
                ...dataset,
                bars: dataset.bars.map((item, index) =>
                    index === 0 ? { ...item, availableAt: '2026-01-01T10:06:00.000Z' } : item,
                ),
            }),
        ).not.toBe(original);
        // Dataset version.
        expect(computeDatasetContentDigest({ ...dataset, version: 2 })).not.toBe(original);
        // Coverage bound.
        expect(
            computeDatasetContentDigest({
                ...dataset,
                coverage: { ...dataset.coverage, endAt: '2026-01-03T23:59:59.000Z' },
            }),
        ).not.toBe(original);
        // A source field (other than the raw-artifact digest).
        expect(
            computeDatasetContentDigest({
                ...dataset,
                source: { ...dataset.source, licenseName: 'Other fixture terms' },
            }),
        ).not.toBe(original);
        // Dropping a bar.
        expect(
            computeDatasetContentDigest({ ...dataset, bars: dataset.bars.slice(0, 1) }),
        ).not.toBe(original);
    });

    it('does not change when only the raw-artifact digest changes', () => {
        // The normalized digest names normalized content, not the raw
        // source bytes: `source.contentDigest` (the digest of the
        // original CSV artifact) is excluded from the digest input, so
        // the same normalized content imported from a differently
        // spelled CSV (LF vs CRLF) shares one normalized digest.
        const dataset = imported();
        expect(
            computeDatasetContentDigest({
                ...dataset,
                source: { ...dataset.source, contentDigest: 'b'.repeat(64) },
            }),
        ).toBe(dataset.contentDigest);
    });

    it('verifies a recorded digest, and reports a mismatch with the recomputed value', () => {
        const dataset = imported();
        const ok = verifyDatasetContentDigest(dataset);
        expect(ok.ok).toBe(true);
        expect(ok.recomputedDigest).toBe(dataset.contentDigest);
        expect(ok.reason).toBeNull();

        const tampered: Dataset = {
            ...dataset,
            bars: dataset.bars.map((item, index) => (index === 1 ? { ...item, close: 116 } : item)),
        };
        const mismatch = verifyDatasetContentDigest(tampered);
        expect(mismatch.ok).toBe(false);
        expect(mismatch.recomputedDigest).toBe(computeDatasetContentDigest(tampered));
        expect(mismatch.recomputedDigest).not.toBe(dataset.contentDigest);
        expect(mismatch.reason).toMatch(/does not match the digest/);
    });

    it('reports an uncomputable digest as unverifiable instead of throwing', () => {
        const noBars = { ...imported(), bars: 'not-an-array' } as unknown as Dataset;
        const unverifiable = verifyDatasetContentDigest(noBars);
        expect(unverifiable.ok).toBe(false);
        expect(unverifiable.recomputedDigest).toBeNull();
        expect(unverifiable.reason).toMatch(/cannot be recomputed/);

        const noSource = { ...imported(), source: undefined } as unknown as Dataset;
        expect(verifyDatasetContentDigest(noSource).ok).toBe(false);
        expect(verifyDatasetContentDigest(noSource).recomputedDigest).toBeNull();

        expect(() => computeDatasetContentDigest(noBars)).toThrow(/bars array/i);
        expect(() => computeDatasetContentDigest(noSource)).toThrow(/source object/i);
        expect(() => computeDatasetContentDigest(null as unknown as Dataset)).toThrow(
            /dataset object/i,
        );
    });
});
