import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    CorporateActionEvidence,
} from '../src/contracts.js';
import { createInstrumentMaster } from '../src/instrument-master.js';
import type { InstrumentMasterEntry } from '../src/instrument-master.js';
import { computeDatasetContentDigest } from '../src/dataset-content-digest.js';
import type { ScreenInstrumentsInput } from '../src/research-screening.js';
import { screenInstruments } from '../src/research-screening.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Four synthetic NSE daily sessions (2026-01-01..04) per dataset.
// instrument-1 closes 100, 110, 90, 120 (total return +20%);
// instrument-2 closes 100, 90, 80 (fourth bar missing, complete
// coverage claimed — it fails the quality gate); instrument-3 closes
// 100, 105, 110, 115 (+15%) but is not in the screened universe;
// instrument-4 has a single bar (gate passes, return uncomputable);
// benchmark closes 100, 100, 100, 110 (total return +10%), so
// instrument-1's alpha is +10%. The gate's reference time is fixed
// at 2026-01-20 so every report is deterministic.
const digest = 'a'.repeat(64);
const AS_OF = '2026-01-20T00:00:00.000Z';

const DAY_STARTS = [
    '2026-01-01T00:00:00.000Z',
    '2026-01-02T00:00:00.000Z',
    '2026-01-03T00:00:00.000Z',
    '2026-01-04T00:00:00.000Z',
] as const;
const DAY_ENDS = [
    '2026-01-01T10:00:00.000Z',
    '2026-01-02T10:00:00.000Z',
    '2026-01-03T10:00:00.000Z',
    '2026-01-04T10:00:00.000Z',
] as const;
const DAY_AVAILABLE = [
    '2026-01-01T10:05:00.000Z',
    '2026-01-02T10:05:00.000Z',
    '2026-01-03T10:05:00.000Z',
    '2026-01-04T10:05:00.000Z',
] as const;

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

function datasetFor(
    instrumentId: string,
    name: string,
    symbol: string,
    closes: readonly number[],
    datasetId: string,
): BacktestDataset {
    const bars: BacktestBarObservation[] = closes.map((close, index) => {
        const startAt = DAY_STARTS[index];
        const endAt = DAY_ENDS[index];
        const availableAt = DAY_AVAILABLE[index];
        if (startAt === undefined || endAt === undefined || availableAt === undefined) {
            throw new Error('Fixture day index out of range.');
        }
        return {
            instrumentId,
            interval: '1d',
            open: 100,
            high: 130,
            low: 80,
            close,
            currency: Currency.INR,
            volume: 1000,
            adjustmentBasis: 'unadjusted',
            marketTimeZone: 'Asia/Kolkata',
            startAt,
            endAt,
            availableAt,
            recordedAt: `${startAt.slice(0, 10)}T11:00:00.000Z`,
        };
    });
    // Fixture datasets carry their true content digest: screening runs
    // the quality gate, which verifies the recorded digest against the
    // bars (cycle 5), so a placeholder digest would exclude every
    // candidate before any comparison.
    const bare: Omit<BacktestDataset, 'contentDigest'> = {
        id: datasetId,
        version: 1,
        instrument: { instrumentId, name, currency: Currency.INR, symbol, exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [...DAY_ENDS],
        },
        bars,
    };
    return { ...bare, contentDigest: computeDatasetContentDigest(bare) };
}

function masterEntry(
    overrides: Partial<InstrumentMasterEntry> & { instrumentId: string; name: string },
): InstrumentMasterEntry {
    return {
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

const master = createInstrumentMaster([
    masterEntry({ instrumentId: 'instrument-1', name: 'Synthetic Instrument One', symbol: 'SYN1' }),
    masterEntry({ instrumentId: 'instrument-2', name: 'Synthetic Instrument Two', symbol: 'SYN2' }),
    masterEntry({
        instrumentId: 'instrument-3',
        name: 'Synthetic Instrument Three',
        symbol: 'SYN3',
    }),
    masterEntry({
        instrumentId: 'instrument-4',
        name: 'Synthetic Instrument Four',
        symbol: 'SYN4',
    }),
]);

function screenInput(overrides: Partial<ScreenInstrumentsInput> = {}): ScreenInstrumentsInput {
    return {
        screeningId: 'screen-1',
        universeInstrumentIds: ['instrument-1', 'instrument-2', 'instrument-9'],
        datasets: [
            datasetFor(
                'instrument-1',
                'Synthetic Instrument One',
                'SYN1',
                [100, 110, 90, 120],
                'dataset-1',
            ),
            datasetFor(
                'instrument-2',
                'Synthetic Instrument Two',
                'SYN2',
                [100, 90, 80],
                'dataset-2',
            ),
            datasetFor(
                'instrument-3',
                'Synthetic Instrument Three',
                'SYN3',
                [100, 105, 110, 115],
                'dataset-3',
            ),
        ],
        instrumentMaster: master,
        benchmarkDataset: datasetFor(
            'instrument-bench',
            'Synthetic Benchmark',
            'BENCH',
            [100, 100, 100, 110],
            'dataset-bench',
        ),
        asOf: AS_OF,
        ...overrides,
    };
}

describe('screening / research workflow', () => {
    it('(1) screens an explicit universe: gate-passing instruments are compared against the benchmark, failures and non-members are excluded with reasons', () => {
        const report = screenInstruments(screenInput());
        expect(report.screeningId).toBe('screen-1');
        expect(report.checkedAt).toBe(AS_OF);
        expect(report.benchmark?.datasetId).toBe('dataset-bench');
        expect(report.benchmark?.totalReturn).toBeCloseTo(0.1, 12);
        expect(report.benchmark?.totalReturnUnavailableReason).toBeNull();

        expect(report.included).toHaveLength(1);
        const included = report.included[0];
        expect(included?.instrumentId).toBe('instrument-1');
        expect(included?.datasetId).toBe('dataset-1');
        expect(included?.observedSessionCount).toBe(4);
        expect(included?.expectedSessionCount).toBe(4);
        expect(included?.firstClose).toBe(100);
        expect(included?.lastClose).toBe(120);
        expect(included?.totalReturn).toBeCloseTo(0.2, 12);
        expect(included?.totalReturnUnavailableReason).toBeNull();
        expect(included?.alphaVsBenchmark).toBeCloseTo(0.1, 12);
        expect(included?.alphaVsBenchmarkUnavailableReason).toBeNull();

        expect(report.excluded.map((item) => item.instrumentId)).toEqual([
            'instrument-2',
            'instrument-3',
        ]);
        const gateFailed = report.excluded.find((item) => item.instrumentId === 'instrument-2');
        expect(gateFailed?.reason).toMatch(/failed the quality gate/i);
        expect(gateFailed?.findings.some((item) => item.code === 'missing-session')).toBe(true);
        const notInUniverse = report.excluded.find((item) => item.instrumentId === 'instrument-3');
        expect(notInUniverse?.reason).toMatch(/not in the explicit screening universe/i);

        expect(report.missingInstruments).toEqual([
            {
                instrumentId: 'instrument-9',
                reason: expect.stringMatching(/no dataset was supplied/i) as string,
            },
        ]);
        expect(report.limitations).toMatch(/selects, ranks or recommends no instrument/i);
        expect(report.summary).toMatch(
            /1 included \(passed the quality gate\), 2 excluded, 1 universe instrument\(s\) with no dataset/,
        );
    });

    it('(2) without an instrument master the gate fails fail-closed and nothing is included', () => {
        const report = screenInstruments(screenInput({ instrumentMaster: undefined }));
        expect(report.included).toEqual([]);
        expect(report.excluded.map((item) => item.instrumentId)).toEqual([
            'instrument-1',
            'instrument-2',
            'instrument-3',
        ]);
        // instrument-3 is excluded for not being in the universe
        // before the gate runs; the universe members fail the gate.
        expect(
            report.excluded.find((item) => item.instrumentId === 'instrument-1')?.reason,
        ).toMatch(/failed the quality gate/i);
        expect(
            report.excluded
                .find((item) => item.instrumentId === 'instrument-1')
                ?.findings.some((item) => /no instrument master was supplied/i.test(item.message)),
        ).toBe(true);
    });

    it('(3) an invalid benchmark makes every alpha unavailable, but the instrument return is still reported', () => {
        const badBenchmark = datasetFor(
            'instrument-bench',
            'Synthetic Benchmark',
            'BENCH',
            [100, 100, 100],
            'dataset-bench',
        );
        const report = screenInstruments(screenInput({ benchmarkDataset: badBenchmark }));
        expect(report.benchmark?.totalReturn).toBeNull();
        expect(report.benchmark?.totalReturnUnavailableReason).toMatch(/fails dataset validation/i);
        const included = report.included[0];
        expect(included?.totalReturn).toBeCloseTo(0.2, 12);
        expect(included?.alphaVsBenchmark).toBeNull();
        expect(included?.alphaVsBenchmarkUnavailableReason).toMatch(
            /benchmark total return is unavailable/i,
        );
    });

    it('(4) without a benchmark no alpha is computed', () => {
        const report = screenInstruments(screenInput({ benchmarkDataset: undefined }));
        expect(report.benchmark).toBeNull();
        expect(report.included[0]?.alphaVsBenchmark).toBeNull();
        expect(report.included[0]?.alphaVsBenchmarkUnavailableReason).toMatch(
            /no benchmark dataset was supplied/i,
        );
        expect(report.summary).toMatch(/no benchmark was supplied/i);
    });

    it('(5) a duplicate dataset for one instrument is reported, never merged', () => {
        const duplicate = datasetFor(
            'instrument-1',
            'Synthetic Instrument One',
            'SYN1',
            [100, 110, 90, 120],
            'dataset-1b',
        );
        const report = screenInstruments(
            screenInput({
                datasets: [
                    datasetFor(
                        'instrument-1',
                        'Synthetic Instrument One',
                        'SYN1',
                        [100, 110, 90, 120],
                        'dataset-1',
                    ),
                    duplicate,
                ],
                universeInstrumentIds: ['instrument-1'],
            }),
        );
        expect(report.included).toHaveLength(1);
        expect(report.included[0]?.datasetId).toBe('dataset-1');
        expect(report.excluded).toHaveLength(1);
        expect(report.excluded[0]?.datasetId).toBe('dataset-1b');
        expect(report.excluded[0]?.reason).toMatch(/duplicate/i);
        expect(report.excluded[0]?.reason).toMatch(/never merged/i);
    });

    it('(6) a single-bar dataset passes the gate but its return is unavailable, never zero', () => {
        const singleBar = datasetFor(
            'instrument-4',
            'Synthetic Instrument Four',
            'SYN4',
            [100],
            'dataset-4',
        );
        // A single-bar dataset expects a single session. The coverage
        // edit changes the dataset content, so the digest is recomputed
        // for the edited dataset — the gate verifies the recorded
        // digest against the bars (cycle 5), and a digest recorded for
        // the pre-edit coverage would fail it.
        const oneBar: BacktestDataset = {
            ...singleBar,
            coverage: {
                ...singleBar.coverage,
                expectedBarEndAt: [DAY_ENDS[0]],
            },
        };
        const resigned: BacktestDataset = {
            ...oneBar,
            contentDigest: computeDatasetContentDigest(oneBar),
        };
        const report = screenInstruments(
            screenInput({
                universeInstrumentIds: ['instrument-4'],
                datasets: [resigned],
            }),
        );
        expect(report.included).toHaveLength(1);
        expect(report.included[0]?.totalReturn).toBeNull();
        expect(report.included[0]?.totalReturnUnavailableReason).toMatch(/fewer than two bars/i);
        expect(report.included[0]?.alphaVsBenchmark).toBeNull();
    });

    it('(7) the screening is deterministic', () => {
        expect(screenInstruments(screenInput())).toEqual(screenInstruments(screenInput()));
    });

    it('(8) malformed screening input throws fail-closed', () => {
        expect(() => screenInstruments(screenInput({ screeningId: '' }))).toThrow(
            /screening id must be a non-empty string/i,
        );
        expect(() => screenInstruments(screenInput({ universeInstrumentIds: [] }))).toThrow(
            /explicit non-empty universe/i,
        );
        expect(() =>
            screenInstruments(
                screenInput({ datasets: 'not-an-array' as unknown as readonly BacktestDataset[] }),
            ),
        ).toThrow(/datasets must be an array/i);
        expect(() => screenInstruments(screenInput({ asOf: 'not-a-timestamp' }))).toThrow(
            /asOf must be a canonical/i,
        );
    });

    it('(9) an in-window split against the benchmark makes the benchmark unavailable, never a distorted return', () => {
        // Cycle 4: the benchmark was validated without the supplied
        // corporate-action evidence, so a split inside its window
        // was never flagged as adjustment-ambiguity and a +10%
        // benchmark return (with alphas against it) was reported
        // from a price series the module itself calls
        // non-comparable. The same evidence fails a candidate
        // dataset's gate, so the benchmark must be held to it too.
        const benchSplit: CorporateActionEvidence = {
            id: 'evt-ca-bench',
            eventId: 'ca-split-bench',
            instrumentId: 'instrument-bench',
            type: 'split',
            effectiveAt: '2026-01-03T00:00:00.000Z',
            availableAt: '2026-01-02T00:00:00.000Z',
            recordedAt: '2026-01-02T00:00:00.000Z',
            sourceKind: 'exchange',
            sourceEvidenceId: 'synthetic-ca-evidence-bench',
            factor: 2,
        };
        const report = screenInstruments(screenInput({ corporateActions: [benchSplit] }));
        expect(report.included.map((item) => item.instrumentId)).toEqual(['instrument-1']);
        expect(report.included[0]?.totalReturn).toBeCloseTo(0.2, 12);
        expect(report.benchmark?.totalReturn).toBeNull();
        expect(report.benchmark?.totalReturnUnavailableReason).toMatch(/fails dataset validation/i);
        expect(report.benchmark?.totalReturnUnavailableReason).toMatch(/split/i);
        expect(report.included[0]?.alphaVsBenchmark).toBeNull();
        expect(report.included[0]?.alphaVsBenchmarkUnavailableReason).toMatch(
            /benchmark total return is unavailable/i,
        );
    });
});
describe('benchmark eligibility gate (QA calc audit)', () => {
    it('makes alpha unavailable for a restricted benchmark instead of computing its return', () => {
        const bench = datasetFor('instrument-bench', 'Synthetic Benchmark', 'BENCH', [100, 100, 100, 110], 'dataset-bench');
        const restricted = { ...bench, source: { ...source, licenseStatus: 'restricted' as const } };
        const report = screenInstruments(screenInput({ benchmarkDataset: restricted }));
        expect(report.benchmark?.totalReturn).toBeNull();
        expect(report.benchmark?.totalReturnUnavailableReason).toMatch(/not eligible for analysis use/);
        expect(report.included[0]?.alphaVsBenchmark).toBeNull();
    });
});

describe('exact analysis grant (Wave B eligibility audit)', () => {
    function withPermittedUses(dataset: BacktestDataset, permittedUses: ReadonlyArray<'display' | 'analysis' | 'backtesting'>): BacktestDataset {
        const bare: Omit<BacktestDataset, 'contentDigest'> = {
            ...dataset,
            source: { ...dataset.source, permittedUses },
        };
        const { contentDigest: _ignored, ...rest } = bare as BacktestDataset;
        return { ...rest, contentDigest: computeDatasetContentDigest(rest) };
    }
    it('makes alpha unavailable when the benchmark list omits analysis', () => {
        const bench = withPermittedUses(
            datasetFor('instrument-bench', 'Synthetic Benchmark', 'BENCH', [100, 100, 100, 110], 'dataset-bench'),
            ['backtesting'],
        );
        const report = screenInstruments(screenInput({ benchmarkDataset: bench }));
        expect(report.benchmark?.totalReturn).toBeNull();
        // Stricter nested semantics (waveb2): ['backtesting'] alone
        // establishes no nested grant, so permission is required.
        expect(report.benchmark?.totalReturnUnavailableReason).toMatch(/permission_required/);
        expect(report.included[0]?.alphaVsBenchmark).toBeNull();
    });
    it('excludes a candidate whose list omits analysis instead of analysing it', () => {
        const candidate = withPermittedUses(
            datasetFor('instrument-1', 'Synthetic Instrument One', 'SYN1', [100, 110, 90, 120], 'dataset-1'),
            ['backtesting'],
        );
        const report = screenInstruments(screenInput({ datasets: [candidate] }));
        expect(report.included).toEqual([]);
        expect(report.excluded[0]?.reason).toMatch(/quality gate/);
        expect(report.excluded[0]?.findings.some((f) => /permission_required/.test(f.message))).toBe(true);
    });
    it('still screens a candidate and benchmark whose lists name analysis', () => {
        const candidate = withPermittedUses(
            datasetFor('instrument-1', 'Synthetic Instrument One', 'SYN1', [100, 110, 90, 120], 'dataset-1'),
            ['display', 'analysis', 'backtesting'],
        );
        const bench = withPermittedUses(
            datasetFor('instrument-bench', 'Synthetic Benchmark', 'BENCH', [100, 100, 100, 110], 'dataset-bench'),
            ['display', 'analysis'],
        );
        const report = screenInstruments(
            screenInput({ datasets: [candidate], benchmarkDataset: bench }),
        );
        expect(report.included.map((item) => item.instrumentId)).toEqual(['instrument-1']);
        expect(report.included[0]?.alphaVsBenchmark).toBeCloseTo(0.1, 12);
    });
});
