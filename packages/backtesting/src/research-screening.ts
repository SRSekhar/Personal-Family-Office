import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    CorporateActionEvidence,
    IsoTimestamp,
} from './contracts.js';
import type { InstrumentMaster } from './instrument-master.js';
import type { RunReadinessFinding } from './run-readiness-quality-gate.js';
import { resolveDatasetEligibility } from './dataset-eligibility.js';
import { checkInstrumentReadiness } from './run-readiness-quality-gate.js';
import { validateHistoricalDataset } from './market-data-validation.js';

/**
 * Screening / research workflow (cycle 3, 24h mission priority 3).
 *
 * A screening run takes an EXPLICIT universe (a caller-supplied list
 * of instrument ids — no universe is invented, and an instrument
 * with no dataset is listed as missing, never silently skipped),
 * runs the combined quality gate
 * (`checkInstrumentReadiness()` from
 * `./run-readiness-quality-gate.ts`: dataset validation,
 * instrument-master lookup, corporate-action evidence completeness)
 * for every dataset, and reports a benchmark comparison for the
 * instruments that pass the gate.
 *
 * Only already-validated data is used: an instrument whose gate
 * fails is EXCLUDED from the comparison and listed with its gate
 * findings — never silently dropped, never included with a warning
 * waved through, and never repaired. The benchmark dataset is
 * itself validated before it is used, with the same supplied
 * corporate-action evidence as the candidates (so an in-window
 * split against its unadjusted prices, or a double-counted event,
 * makes its return unavailable); an invalid benchmark makes
 * every alpha unavailable with its reason rather than guessed.
 *
 * Descriptive statistics only, from evidenced closes: for each
 * included instrument, the total return from its first observed
 * close to its last observed close over its own dataset window, and
 * the arithmetic alpha against the benchmark's total return over the
 * same computation (matching the benchmark-metrics convention in
 * `./benchmark-metrics.ts`: alpha is an arithmetic difference, no
 * regression alpha or beta is estimated). No volatility, Sharpe,
 * ranking, score, recommendation, buy/sell label or price target is
 * produced here — instruments are listed by instrument id, not
 * ranked, and this screening selects nothing. A single-bar dataset
 * has no computable return and is reported unavailable with its
 * reason, never as zero.
 *
 * Scope: NSE daily (1d) OHLCV, INR only, matching the run
 * contract. A benchmark outside that scope is reported unavailable
 * with its reason. No provider, no credentials, no outbound calls,
 * no fabricated market data: every figure comes from a supplied
 * dataset that passed the gate, and every figure carries its
 * provenance (dataset id, version, content digest).
 */

export interface ScreenInstrumentsInput {
    readonly screeningId: string;
    /** Explicit universe: instrument ids to screen. No universe is invented. */
    readonly universeInstrumentIds: readonly string[];
    /** Candidate datasets, one per instrument (a duplicate instrument is reported, never merged). */
    readonly datasets: readonly BacktestDataset[];
    /**
     * Instrument master to look every dataset instrument up in.
     * When absent, the gate fails fail-closed for every instrument
     * and the screening includes nothing.
     */
    readonly instrumentMaster?: InstrumentMaster;
    /** Optional benchmark dataset for the alpha comparison; validated before use. */
    readonly benchmarkDataset?: BacktestDataset;
    /** Corporate-action evidence to check each dataset against; absent means no evidence was supplied. */
    readonly corporateActions?: readonly CorporateActionEvidence[];
    /** Reference time for future-dated checks; defaults to now. */
    readonly asOf?: IsoTimestamp;
}

export interface ScreenedInstrument {
    readonly instrumentId: string;
    readonly datasetId: string;
    readonly datasetVersion: number;
    readonly contentDigest: string;
    /** Sessions observed / expected in the dataset's own schedule. */
    readonly observedSessionCount: number;
    readonly expectedSessionCount: number;
    readonly firstClose: number | null;
    readonly lastClose: number | null;
    /** Simple return from the first observed close to the last observed close; null with a reason when uncomputable. */
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
    /** Arithmetic alpha against the benchmark total return; null with a reason when the benchmark is unavailable. */
    readonly alphaVsBenchmark: number | null;
    readonly alphaVsBenchmarkUnavailableReason: string | null;
    /** Gate findings for this instrument (warnings included, so a passing instrument's limitations stay visible). */
    readonly findings: readonly RunReadinessFinding[];
}

export interface ExcludedInstrument {
    readonly instrumentId: string;
    readonly datasetId: string | null;
    /** Why the instrument is excluded: not in the universe, a duplicate dataset, or the gate findings. */
    readonly reason: string;
    readonly findings: readonly RunReadinessFinding[];
}

export interface ScreeningBenchmark {
    readonly datasetId: string;
    readonly datasetVersion: number;
    readonly contentDigest: string;
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
}

export interface ScreeningReport {
    readonly screeningId: string;
    readonly checkedAt: IsoTimestamp;
    readonly universeInstrumentIds: readonly string[];
    /** Instruments that passed the gate, in instrument-id order (not ranked). */
    readonly included: readonly ScreenedInstrument[];
    /** Instruments excluded (not in the universe, duplicate dataset, or gate failure), in instrument-id order. */
    readonly excluded: readonly ExcludedInstrument[];
    /** Universe instruments with no supplied dataset. */
    readonly missingInstruments: ReadonlyArray<{
        readonly instrumentId: string;
        readonly reason: string;
    }>;
    /** Benchmark comparison basis; null when no benchmark dataset was supplied. */
    readonly benchmark: ScreeningBenchmark | null;
    readonly limitations: string;
    readonly summary: string;
}

const SCREENING_LIMITATIONS =
    'Screening is descriptive research evidence, not a forecast, a recommendation or a guarantee of future performance. ' +
    'Instruments are listed by instrument id, not ranked: this screening selects, ranks or recommends no instrument. ' +
    "Total return is the simple return from the first observed close to the last observed close of each instrument's own dataset window; " +
    'windows may differ between instruments, so returns are not directly comparable across instruments with different windows. ' +
    "Alpha is the arithmetic difference between an instrument's total return and the benchmark total return; no regression alpha or beta is estimated. " +
    'Only instruments that passed the combined dataset + instrument-master + evidence quality gate are included; excluded instruments are listed with their gate findings and were not repaired, filled or silently dropped. ' +
    'Absence of corporate-action evidence is not evidence that no action occurred. NSE daily (1d) OHLCV, INR only; no provider, no live data, no fabricated market data.';

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

function simpleReturn(firstClose: number, lastClose: number): number {
    return (lastClose - firstClose) / firstClose;
}

/**
 * Screens an explicit universe against supplied datasets: every
 * dataset instrument is quality-gated, gate failures are excluded
 * with their findings, and passing instruments get a descriptive
 * total return and benchmark alpha. Never throws for defective
 * data — defects are reported as exclusions. It throws only for a
 * malformed screening input (empty id, non-array datasets, a
 * non-canonical `asOf`). It never synthesises, fills, merges or
 * auto-corrects any dataset.
 */
export function screenInstruments(input: ScreenInstrumentsInput): ScreeningReport {
    if (typeof input.screeningId !== 'string' || input.screeningId.trim() === '') {
        throw new RangeError('Screening id must be a non-empty string.');
    }
    const datasetsInput: unknown = input.datasets;
    if (!Array.isArray(datasetsInput)) {
        throw new RangeError('Screening datasets must be an array.');
    }
    const universeInput: unknown = input.universeInstrumentIds;
    if (!Array.isArray(universeInput) || input.universeInstrumentIds.length === 0) {
        throw new RangeError(
            'Screening requires an explicit non-empty universe of instrument ids; no universe is invented.',
        );
    }
    const checkedAt =
        input.asOf === undefined
            ? new Date().toISOString()
            : isCanonicalTimestamp(input.asOf)
              ? input.asOf
              : ((): never => {
                    throw new RangeError(
                        'Screening asOf must be a canonical UTC ISO-8601 timestamp.',
                    );
                })();

    const universe = new Set(input.universeInstrumentIds);
    const seenInstruments = new Set<string>();
    const included: ScreenedInstrument[] = [];
    const excluded: ExcludedInstrument[] = [];

    // Benchmark first: it must itself be validated before any alpha
    // is computed from it.
    let benchmark: ScreeningBenchmark | null = null;
    if (input.benchmarkDataset !== undefined) {
        const benchmarkDataset: unknown = input.benchmarkDataset;
        const benchmarkRecord = (
            benchmarkDataset !== null &&
            typeof benchmarkDataset === 'object' &&
            !Array.isArray(benchmarkDataset)
                ? benchmarkDataset
                : {}
        ) as Partial<BacktestDataset>;
        const benchmarkId = typeof benchmarkRecord.id === 'string' ? benchmarkRecord.id : 'unknown';
        let unavailableReason: string | null = null;
        if (
            benchmarkDataset === null ||
            typeof benchmarkDataset !== 'object' ||
            Array.isArray(benchmarkDataset)
        ) {
            unavailableReason = 'Benchmark dataset is not an object; no alpha is computed from it.';
        } else if (
            benchmarkRecord.instrument?.exchange !== 'NSE' ||
            benchmarkRecord.interval !== '1d' ||
            benchmarkRecord.instrument.currency !== Currency.INR
        ) {
            unavailableReason = `Benchmark dataset ${benchmarkId} is outside the screening scope (NSE daily 1d OHLCV in INR only); no alpha is computed from it.`;
        } else {
            // The benchmark is validated with the same supplied
            // corporate-action evidence as the candidates: an
            // in-window split against its unadjusted prices (or a
            // double-counted event) makes the benchmark unavailable,
            // exactly as it fails a candidate dataset's gate. Without
            // the evidence the adjustment cross-check cannot run and
            // a split-distorted benchmark return would be reported
            // as if the series were one continuous price history.
            // Eligibility gate, same as candidates: screening is an
            // analysis use, so a restricted/display-only/unreviewed
            // benchmark must not enter through the benchmark side
            // door while candidates are gated.
            const benchmarkEligibility = resolveDatasetEligibility(benchmarkRecord.source);
            if (benchmarkEligibility.eligibility !== 'licensed_for_analysis'
                && benchmarkEligibility.eligibility !== 'licensed_for_backtesting') {
                unavailableReason = `Benchmark dataset ${benchmarkId} is not eligible for analysis use (eligibility is '${benchmarkEligibility.eligibility}'): ${benchmarkEligibility.reason} No alpha is computed from it.`;
            } else if (
                benchmarkRecord.source?.permittedUses !== undefined &&
                !benchmarkRecord.source.permittedUses.includes('analysis')
            ) {
                // Exact-grant intersection: the named state may imply
                // analysis, but an explicit permitted-uses list that
                // omits `analysis` (for example `['backtesting']`
                // alone) never grants the analysis screening performs.
                unavailableReason = `Benchmark dataset ${benchmarkId} recorded permitted uses do not include 'analysis' (eligibility is '${benchmarkEligibility.eligibility}'); an explicit grant for another use never implies analysis. No alpha is computed from it.`;
            }
            const benchmarkReport = validateHistoricalDataset(benchmarkDataset as BacktestDataset, {
                asOf: checkedAt,
                ...(input.corporateActions !== undefined
                    ? { corporateActions: input.corporateActions }
                    : {}),
            });
            if (unavailableReason === null && !benchmarkReport.valid) {
                unavailableReason = `Benchmark dataset ${benchmarkId} fails dataset validation (${benchmarkReport.defects
                    .filter((item) => item.severity === 'error')
                    .map((item) => item.message)
                    .join(' | ')}); no alpha is computed from an unvalidated benchmark.`;
            }
        }
        const rawBars: unknown = benchmarkRecord.bars;
        const bars = (Array.isArray(rawBars) ? rawBars : []) as BacktestBarObservation[];
        const totalReturn =
            unavailableReason !== null || bars.length < 2
                ? null
                : simpleReturn(bars[0]?.close as number, bars[bars.length - 1]?.close as number);
        benchmark = {
            datasetId: benchmarkId,
            datasetVersion:
                typeof benchmarkRecord.version === 'number' ? benchmarkRecord.version : 0,
            contentDigest:
                typeof benchmarkRecord.contentDigest === 'string'
                    ? benchmarkRecord.contentDigest
                    : '',
            totalReturn,
            totalReturnUnavailableReason:
                unavailableReason ??
                (bars.length < 2
                    ? `Benchmark dataset ${benchmarkId} has fewer than two bars, so no total return can be computed.`
                    : null),
        };
    }

    for (const dataset of input.datasets) {
        const record: unknown = dataset;
        if (record === null || typeof record !== 'object' || Array.isArray(record)) {
            excluded.push({
                instrumentId: 'unknown',
                datasetId: null,
                reason: 'A screening dataset entry is not an object; it was not checked and nothing was merged.',
                findings: [],
            });
            continue;
        }
        const candidate = record as Partial<BacktestDataset>;
        const instrumentId =
            typeof candidate.instrument?.instrumentId === 'string' &&
            candidate.instrument.instrumentId !== ''
                ? candidate.instrument.instrumentId
                : 'unknown';
        const datasetId =
            typeof candidate.id === 'string' && candidate.id !== '' ? candidate.id : 'unknown';
        if (!universe.has(instrumentId)) {
            excluded.push({
                instrumentId,
                datasetId,
                reason: `Instrument ${instrumentId} (dataset ${datasetId}) is not in the explicit screening universe; it was not screened.`,
                findings: [],
            });
            continue;
        }
        if (seenInstruments.has(instrumentId)) {
            excluded.push({
                instrumentId,
                datasetId,
                reason: `Instrument ${instrumentId} is supplied by more than one dataset (duplicate dataset ${datasetId}); duplicate datasets are reported, never merged, and only the first was screened.`,
                findings: [],
            });
            continue;
        }
        seenInstruments.add(instrumentId);

        const gate = checkInstrumentReadiness({
            dataset: dataset,
            ...(input.instrumentMaster !== undefined
                ? { instrumentMaster: input.instrumentMaster }
                : {}),
            corporateActions: input.corporateActions ?? [],
            asOf: checkedAt,
        });
        if (!gate.passed) {
            const errors = gate.findings.filter((item) => item.severity === 'error');
            excluded.push({
                instrumentId,
                datasetId,
                reason: `Instrument ${instrumentId} (dataset ${datasetId}) failed the quality gate (${String(errors.length)} error(s)) and is excluded from the comparison; nothing was repaired or auto-corrected.`,
                findings: gate.findings,
            });
            continue;
        }
        // Screening computes a descriptive return from each candidate:
        // that is an analysis use. The quality gate proves run
        // (backtesting) eligibility, but an explicit permitted-uses
        // list that omits `analysis` (for example `['backtesting']`
        // alone) never grants analysis, so such a candidate is
        // excluded with the reason named rather than analysed.
        if (
            dataset.source.permittedUses !== undefined &&
            !dataset.source.permittedUses.includes('analysis')
        ) {
            const message = `Dataset ${datasetId} recorded permitted uses do not include 'analysis'; screening is an analysis use and an explicit grant for another use never implies it.`;
            excluded.push({
                instrumentId,
                datasetId,
                reason: `Instrument ${instrumentId} (dataset ${datasetId}) is not eligible for analysis use and is excluded from the comparison: ${message}`,
                findings: [
                    ...gate.findings,
                    {
                        instrumentId,
                        datasetId,
                        check: 'dataset-validation',
                        severity: 'error',
                        message,
                    },
                ],
            });
            continue;
        }

        const bars = dataset.bars;
        const expectedSessionCount = dataset.coverage.expectedBarEndAt.length;
        const firstBar = bars[0];
        const lastBar = bars[bars.length - 1];
        const totalReturn =
            bars.length < 2 || firstBar === undefined || lastBar === undefined
                ? null
                : simpleReturn(firstBar.close, lastBar.close);
        const totalReturnUnavailableReason =
            bars.length < 2
                ? `Instrument ${instrumentId} has fewer than two bars, so no total return can be computed.`
                : null;
        const alphaVsBenchmark =
            totalReturn === null || benchmark === null || benchmark.totalReturn === null
                ? null
                : totalReturn - benchmark.totalReturn;
        const alphaVsBenchmarkUnavailableReason =
            benchmark === null
                ? 'No benchmark dataset was supplied, so no alpha is computed.'
                : benchmark.totalReturn === null
                  ? `Benchmark total return is unavailable (${benchmark.totalReturnUnavailableReason ?? 'no reason recorded'}), so no alpha is computed.`
                  : totalReturn === null
                    ? 'Instrument total return is unavailable, so no alpha is computed.'
                    : null;
        included.push({
            instrumentId,
            datasetId,
            datasetVersion: dataset.version,
            contentDigest: dataset.contentDigest,
            observedSessionCount: bars.length,
            expectedSessionCount,
            firstClose: firstBar?.close ?? null,
            lastClose: lastBar?.close ?? null,
            totalReturn,
            totalReturnUnavailableReason,
            alphaVsBenchmark,
            alphaVsBenchmarkUnavailableReason,
            findings: gate.findings,
        });
    }

    const missingInstruments = [...universe]
        .filter((instrumentId) => !seenInstruments.has(instrumentId))
        .sort()
        .map((instrumentId) => ({
            instrumentId,
            reason: `Instrument ${instrumentId} is in the explicit screening universe but no dataset was supplied for it; it was not screened and no data was synthesised for it.`,
        }));
    included.sort((a, b) =>
        a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0,
    );
    excluded.sort((a, b) =>
        a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0,
    );

    return {
        screeningId: input.screeningId,
        checkedAt: checkedAt,
        universeInstrumentIds: Object.freeze([...input.universeInstrumentIds]),
        included: Object.freeze(included),
        excluded: Object.freeze(excluded),
        missingInstruments: Object.freeze(missingInstruments),
        benchmark,
        limitations: SCREENING_LIMITATIONS,
        summary:
            `Screening ${input.screeningId}: universe of ${String(input.universeInstrumentIds.length)} instrument(s); ` +
            `${String(included.length)} included (passed the quality gate), ${String(excluded.length)} excluded, ` +
            `${String(missingInstruments.length)} universe instrument(s) with no dataset. ` +
            (benchmark === null
                ? 'No benchmark was supplied.'
                : `Benchmark ${benchmark.datasetId} total return: ${benchmark.totalReturn === null ? 'unavailable' : String(benchmark.totalReturn)}.`) +
            ' Instruments are listed by instrument id, not ranked; nothing was selected or recommended.',
    };
}
