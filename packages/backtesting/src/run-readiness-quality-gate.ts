import type {
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestTradingCalendar,
    CorporateActionEvidence,
    IsoTimestamp,
} from './contracts.js';
import { validateCorporateActionEvidenceSet } from './corporate-action-validation.js';
import type { InstrumentMaster } from './instrument-master.js';
import { checkDatasetInstrument, resolveQuantityReferences } from './instrument-master.js';
import type { MarketDataDefect } from './market-data-validation.js';
import {
    validateDatasetSetConsistency,
    validateHistoricalDataset,
} from './market-data-validation.js';

/**
 * Combined dataset + instrument-master + corporate-action-evidence
 * quality gate (cycle 3, 24h mission priority 2).
 *
 * This is the single pre-run check that must pass before a dataset
 * can be used in a run. It combines, per instrument, the three
 * checks cycle 2 built separately and never combined:
 *
 * 1. Dataset validation — `validateHistoricalDataset()` from
 *    `./market-data-validation.ts`, run with the supplied
 *    corporate-action evidence and trading calendar, so adjustment
 *    ambiguity / double counting (CORP-005) and calendar mismatch
 *    are defects of this gate, not of a separate report the caller
 *    must remember to run.
 * 2. Instrument-master lookup — `checkDatasetInstrument()` against
 *    the caller-supplied in-memory NSE/INR registry
 *    (`./instrument-master.ts`). An unregistered instrument, or any
 *    exchange/currency/name/symbol/ISIN disagreement with the
 *    registry, fails the gate. Lot/tick references are reported via
 *    `resolveQuantityReferences()`: a missing reference is a warning
 *    (the quantity policies are then unconstrained for that
 *    instrument), never a defaulted value — no NSE lot or tick size
 *    is hardcoded or assumed anywhere here.
 * 3. Corporate-action evidence completeness —
 *    `validateCorporateActionEvidenceSet()` from
 *    `./corporate-action-validation.ts` for the instrument's
 *    evidence, plus two checks the evidence report does not make:
 *    evidence recorded after the run `recordedAtCutoff` belongs to a
 *    later knowledge state (mirroring the run validator), and an
 *    instrument with NO evidence at all is reported explicitly.
 *    Absence of evidence is a WARNING, not a failure: absence of
 *    evidence is not evidence that no action occurred, and the run
 *    validator already permits a run with no evidence provided the
 *    limitation is recorded. What fails the gate is evidence that is
 *    malformed, duplicated, ambiguously corrected, for an unknown
 *    instrument, or in adjustment conflict with the dataset.
 *
 * The gate REPORTS; it never repairs, restates, deduplicates,
 * synthesises or auto-corrects anything. A gap is a finding with an
 * explicit reason, and the caller decides what to do with the
 * dataset (reject it, re-import it, or exclude the instrument).
 * Findings are explicit pass/fail per instrument: each instrument
 * result carries `passed` plus one boolean per check, and the report
 * carries the overall `passed` plus every finding.
 *
 * Severity: an `error` finding fails its instrument (and therefore
 * the gate). A `warning` finding is recorded and disclosed but does
 * not fail the gate — warnings cover the cases the run validator
 * already tolerates with a recorded limitation (partial coverage,
 * missing availability on a non-per-observation dataset, no
 * corporate-action evidence at all, a missing lot/tick reference).
 * A defect that cannot be attributed to one instrument (a malformed
 * evidence record with no instrument id, a cross-dataset mismatch)
 * is a run-level finding (`instrumentId: null`) and fails the whole
 * gate: unattributable evidence cannot be trusted for any
 * instrument.
 *
 * Wiring into the run-validation path: `validateBacktestRunConfiguration()`
 * (in `./validation.ts`, where the existing run validation lives)
 * runs this gate when the validation context carries an
 * `instrumentMaster`, and rejects the run when the gate fails. The
 * gate is NOT a parallel validation: it reuses the existing strict
 * validators and the existing reporting modules, and it is enforced
 * through the same throwing function every run already passes
 * through. A context without an instrument master keeps the previous
 * behaviour — the gate is opt-in strictness, so no existing caller
 * changes behaviour by upgrading. The standalone
 * `runDatasetQualityGate()` below is the same check for callers that
 * want the report before committing to a run; it takes the master
 * explicitly, and a missing master fails the gate fail-closed
 * (an instrument whose identity cannot be evidenced cannot be used
 * in a run).
 *
 * The reference time for future-dated checks defaults to the current
 * wall-clock time. Callers that need a deterministic report (tests,
 * replays, audits) must pass an explicit `asOf`.
 */

/** Which of the three combined checks a finding comes from. */
export type QualityGateCheck =
    'dataset-validation' | 'instrument-master' | 'corporate-action-evidence';

export type QualityGateFindingSeverity = 'error' | 'warning';

export interface RunReadinessFinding {
    /** Instrument the finding concerns; null when it cannot be attributed to one instrument (run-level). */
    readonly instrumentId: string | null;
    /** Dataset the finding concerns; null when it is not tied to one dataset (run-level). */
    readonly datasetId: string | null;
    readonly check: QualityGateCheck;
    readonly severity: QualityGateFindingSeverity;
    /** Human-readable reason. No finding is ever reported without one. */
    readonly message: string;
    /** Underlying defect code, when the finding comes from a defect report. */
    readonly code?: string;
}

/** Pass/fail outcome of the combined gate for one instrument. */
export interface InstrumentQualityGateResult {
    readonly instrumentId: string;
    readonly datasetId: string;
    /** True when the instrument has no `error` finding (its own or run-level). */
    readonly passed: boolean;
    readonly datasetValidationPassed: boolean;
    readonly instrumentMasterPassed: boolean;
    readonly corporateActionEvidencePassed: boolean;
    readonly findings: readonly RunReadinessFinding[];
}

export interface DatasetQualityGateReport {
    /** True when every instrument passed and there is no run-level `error` finding. */
    readonly passed: boolean;
    readonly checkedAt: IsoTimestamp;
    readonly runId: string;
    readonly datasetIds: readonly string[];
    readonly instruments: readonly InstrumentQualityGateResult[];
    /** Every finding, per-instrument and run-level, in deterministic order. */
    readonly findings: readonly RunReadinessFinding[];
    /** One-line human summary, including the per-instrument pass/fail outcome. */
    readonly summary: string;
}

export interface CheckInstrumentReadinessInput {
    readonly dataset: BacktestDataset;
    /**
     * Instrument master to look the instrument up in. When absent,
     * the instrument-master check fails fail-closed: an instrument
     * whose identity cannot be evidenced cannot be used in a run.
     */
    readonly instrumentMaster?: InstrumentMaster;
    /** Corporate-action evidence to check against this dataset; absent means no evidence was supplied. */
    readonly corporateActions?: readonly CorporateActionEvidence[];
    /** Trading calendar to cross-check the dataset schedule against; absent means no calendar cross-check runs. */
    readonly calendar?: BacktestTradingCalendar;
    /** Run window the evidence is expected to fall in; events effective outside it are disclosed, not enforced. */
    readonly window?: { readonly startAt: IsoTimestamp; readonly endAt: IsoTimestamp };
    /** Run knowledge-state cutoff; evidence recorded after it fails the gate. */
    readonly recordedAtCutoff?: IsoTimestamp;
    /** Reference time for future-dated checks; defaults to now. */
    readonly asOf?: IsoTimestamp;
}

export interface RunDatasetQualityGateInput {
    readonly configuration: BacktestRunConfiguration;
    readonly context: BacktestRunValidationContext;
    /**
     * Instrument master to look every dataset instrument up in.
     * Undefined fails the gate fail-closed for every instrument.
     */
    readonly instrumentMaster: InstrumentMaster | undefined;
    /** Reference time for future-dated checks; defaults to now. */
    readonly asOf?: IsoTimestamp;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

function resolveAsOf(asOf: IsoTimestamp | undefined): string {
    if (asOf === undefined) {
        return new Date().toISOString();
    }
    if (!isCanonicalTimestamp(asOf)) {
        throw new RangeError('Quality-gate asOf must be a canonical UTC ISO-8601 timestamp.');
    }
    return asOf;
}

function finding(
    instrumentId: string | null,
    datasetId: string | null,
    check: QualityGateCheck,
    severity: QualityGateFindingSeverity,
    message: string,
    code?: string,
): RunReadinessFinding {
    return code === undefined
        ? { instrumentId, datasetId, check, severity, message }
        : { instrumentId, datasetId, check, severity, message, code };
}

function defectToFinding(
    defectItem: MarketDataDefect,
    fallbackInstrumentId: string,
    datasetId: string,
): RunReadinessFinding {
    return finding(
        defectItem.instrumentId ?? fallbackInstrumentId,
        datasetId,
        'dataset-validation',
        defectItem.severity,
        defectItem.message,
        defectItem.code,
    );
}

/**
 * Runs the three combined checks for one dataset instrument and
 * returns its explicit pass/fail outcome. Never throws for defective
 * data — defects are returned as findings. It throws only for a
 * malformed gate input (`asOf`, a malformed master object, or a
 * non-object dataset). It never synthesises, fills or alters any
 * price, session or evidence record.
 */
export function checkInstrumentReadiness(
    input: CheckInstrumentReadinessInput,
): InstrumentQualityGateResult {
    const checkedAt = resolveAsOf(input.asOf);
    const dataset: unknown = input.dataset;
    if (dataset === null || typeof dataset !== 'object' || Array.isArray(dataset)) {
        throw new RangeError('Quality-gate dataset must be an object.');
    }
    const master: unknown = input.instrumentMaster;
    if (
        master !== undefined &&
        (typeof master !== 'object' ||
            master === null ||
            typeof (master as { get?: unknown }).get !== 'function' ||
            typeof (master as { has?: unknown }).has !== 'function')
    ) {
        throw new RangeError(
            'Quality-gate instrument master must be an instrument master built by createInstrumentMaster().',
        );
    }
    const datasetRecord = dataset as BacktestDataset;
    const partialDataset = dataset as Partial<BacktestDataset>;
    const instrumentId =
        typeof partialDataset.instrument?.instrumentId === 'string' &&
        partialDataset.instrument.instrumentId !== ''
            ? partialDataset.instrument.instrumentId
            : 'unknown';
    const datasetId =
        typeof datasetRecord.id === 'string' && datasetRecord.id !== ''
            ? datasetRecord.id
            : 'unknown';

    const findings: RunReadinessFinding[] = [];

    // 1. Dataset validation (with evidence + calendar cross-checks).
    const datasetReport = validateHistoricalDataset(datasetRecord, {
        asOf: checkedAt,
        ...(input.corporateActions !== undefined
            ? { corporateActions: input.corporateActions }
            : {}),
        ...(input.calendar !== undefined ? { calendar: input.calendar } : {}),
    });
    for (const defectItem of datasetReport.defects) {
        findings.push(defectToFinding(defectItem, instrumentId, datasetId));
    }
    const datasetValidationPassed = datasetReport.valid;

    // 2. Instrument-master lookup. A missing master fails
    // fail-closed; a present master must know the instrument and
    // agree with the dataset on identity. Missing lot/tick
    // references are warnings, never defaulted values.
    let instrumentMasterPassed = true;
    if (input.instrumentMaster === undefined) {
        instrumentMasterPassed = false;
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'instrument-master',
                'error',
                `Instrument ${instrumentId} cannot be used in a run: no instrument master was supplied, so its exchange, currency and identity cannot be evidenced against a registry.`,
            ),
        );
    } else {
        const check = checkDatasetInstrument(datasetRecord, input.instrumentMaster);
        if (!check.known || check.mismatches.length > 0) {
            instrumentMasterPassed = false;
            for (const mismatch of check.mismatches) {
                findings.push(
                    finding(instrumentId, datasetId, 'instrument-master', 'error', mismatch),
                );
            }
        } else {
            const references = resolveQuantityReferences(input.instrumentMaster, instrumentId);
            for (const missing of references.missing) {
                findings.push(
                    finding(
                        instrumentId,
                        datasetId,
                        'instrument-master',
                        'warning',
                        `Instrument ${instrumentId} has no ${missing === 'lotSize' ? 'lot-size' : 'tick-size'} reference evidenced in the instrument master; ` +
                            `no value is defaulted or assumed, and the quantity policies are unconstrained for ${instrumentId} unless the caller supplies an explicit per-instrument rule.`,
                    ),
                );
            }
        }
    }

    // 3. Corporate-action evidence completeness.
    let corporateActionEvidencePassed = true;
    const events = input.corporateActions ?? [];
    const instrumentEvents = events.filter((event) => {
        const record: unknown = event;
        return (
            record !== null &&
            typeof record === 'object' &&
            (record as { instrumentId?: unknown }).instrumentId === instrumentId
        );
    });
    if (instrumentEvents.length === 0) {
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'corporate-action-evidence',
                'warning',
                `No corporate-action evidence was supplied for instrument ${instrumentId}; absence of evidence is not evidence that no action occurred, ` +
                    'and the run proceeds only with that limitation recorded.',
            ),
        );
    }
    const evidenceReport = validateCorporateActionEvidenceSet(events, {
        asOf: checkedAt,
        knownInstrumentIds: [instrumentId],
        ...(input.window !== undefined ? { window: input.window } : {}),
        datasets: [datasetRecord],
    });
    for (const defectItem of evidenceReport.defects) {
        // `unknown-instrument` defects name instruments other than
        // this one; they are run-level findings, not this
        // instrument's, and are reported by the run-level gate.
        if (defectItem.code === 'unknown-instrument') {
            continue;
        }
        // Defects this report attributes to another instrument (for
        // example an ambiguous correction for a different instrument
        // in a shared evidence set) do not fail this instrument.
        if (defectItem.instrumentId !== undefined && defectItem.instrumentId !== instrumentId) {
            continue;
        }
        if (defectItem.severity === 'error') {
            corporateActionEvidencePassed = false;
        }
        findings.push(
            finding(
                defectItem.instrumentId ?? instrumentId,
                datasetId,
                'corporate-action-evidence',
                defectItem.severity,
                defectItem.message,
                defectItem.code,
            ),
        );
    }
    if (input.recordedAtCutoff !== undefined) {
        for (const event of instrumentEvents) {
            const record: unknown = event;
            if (record !== null && typeof record === 'object') {
                const fields = record as Record<string, unknown>;
                const recordedAt = fields['recordedAt'];
                const eventId =
                    typeof fields['eventId'] === 'string' ? fields['eventId'] : 'unknown';
                if (typeof recordedAt === 'string' && recordedAt > input.recordedAtCutoff) {
                    corporateActionEvidencePassed = false;
                    findings.push(
                        finding(
                            instrumentId,
                            datasetId,
                            'corporate-action-evidence',
                            'error',
                            `Corporate-action event ${eventId} for ${instrumentId} was recorded at ${recordedAt}, after the run recordedAt cutoff ${input.recordedAtCutoff}; evidence recorded after the cutoff belongs to a later knowledge state, not to this run.`,
                        ),
                    );
                }
            }
        }
    }

    const passed =
        datasetValidationPassed && instrumentMasterPassed && corporateActionEvidencePassed;
    return {
        instrumentId,
        datasetId,
        passed,
        datasetValidationPassed,
        instrumentMasterPassed,
        corporateActionEvidencePassed,
        findings: Object.freeze(findings),
    };
}

/**
 * The single pre-run quality gate for a run configuration: dataset
 * validation, instrument-master lookup and corporate-action evidence
 * completeness, per instrument, plus cross-dataset consistency as
 * run-level findings. Never throws for defective data — defects are
 * returned as findings. It throws only for a malformed gate input.
 * It never synthesises, fills, deduplicates or auto-corrects
 * anything: a failing gate is reported with explicit reasons and
 * the caller decides what to do.
 */
export function runDatasetQualityGate(input: RunDatasetQualityGateInput): DatasetQualityGateReport {
    const checkedAt = resolveAsOf(input.asOf);
    const { configuration, context } = input;
    const datasets = context.datasets;
    const events = context.corporateActions ?? [];

    const instruments: InstrumentQualityGateResult[] = datasets.map((dataset) =>
        checkInstrumentReadiness({
            dataset,
            ...(input.instrumentMaster !== undefined
                ? { instrumentMaster: input.instrumentMaster }
                : {}),
            corporateActions: events,
            calendar: context.calendar,
            window: { startAt: configuration.startAt, endAt: configuration.endAt },
            recordedAtCutoff: configuration.recordedAtCutoff,
            asOf: checkedAt,
        }),
    );

    // Run-level findings: cross-dataset consistency, and evidence
    // for instruments the run does not select (an unknown-instrument
    // defect the per-instrument check deliberately skipped).
    const runLevelFindings: RunReadinessFinding[] = [];
    const consistency = validateDatasetSetConsistency(datasets);
    for (const defectItem of consistency.defects) {
        runLevelFindings.push(
            finding(
                defectItem.instrumentId ?? null,
                null,
                'dataset-validation',
                defectItem.severity,
                defectItem.message,
                defectItem.code,
            ),
        );
    }
    // A dataset whose instrument is not a record with a usable id
    // (notably `instrument: null` from untrusted import data)
    // contributes no known id: the per-instrument check already
    // reported it as a finding, and evidence for an instrument the
    // run does not identify is an unknown-instrument run-level
    // error. Reading `.instrument.instrumentId` unguarded here
    // threw a TypeError for exactly that defective data, breaking
    // this gate's never-throws-for-defective-data contract.
    const knownInstrumentIds = new Set(
        datasets.flatMap((dataset) => {
            const instrument: unknown = (dataset as Partial<BacktestDataset> | null | undefined)
                ?.instrument;
            if (typeof instrument !== 'object' || instrument === null) {
                return [];
            }
            const instrumentId: unknown = (instrument as { instrumentId?: unknown }).instrumentId;
            return typeof instrumentId === 'string' && instrumentId !== '' ? [instrumentId] : [];
        }),
    );
    const evidenceReport = validateCorporateActionEvidenceSet(events, {
        asOf: checkedAt,
        knownInstrumentIds: [...knownInstrumentIds],
        window: { startAt: configuration.startAt, endAt: configuration.endAt },
        datasets,
    });
    for (const defectItem of evidenceReport.defects) {
        if (defectItem.code !== 'unknown-instrument') {
            continue;
        }
        runLevelFindings.push(
            finding(
                defectItem.instrumentId ?? null,
                null,
                'corporate-action-evidence',
                defectItem.severity,
                defectItem.message,
                defectItem.code,
            ),
        );
    }

    const hasRunLevelError = runLevelFindings.some((item) => item.severity === 'error');
    // Run-level findings are listed once in the report (not folded
    // into every instrument's list): a run-level error fails the
    // gate overall, while each instrument's `passed` reflects only
    // its own findings.
    const allFindings: RunReadinessFinding[] = [
        ...instruments.flatMap((instrument) => instrument.findings),
        ...runLevelFindings,
    ];
    const passed = instruments.every((instrument) => instrument.passed) && !hasRunLevelError;
    const errorCount = allFindings.filter((item) => item.severity === 'error').length;
    const warningCount = allFindings.length - errorCount;
    const passedCount = instruments.filter((instrument) => instrument.passed).length;
    const perInstrument = instruments
        .map((instrument) => {
            const checks = [
                `dataset-validation:${instrument.datasetValidationPassed ? 'pass' : 'fail'}`,
                `instrument-master:${instrument.instrumentMasterPassed ? 'pass' : 'fail'}`,
                `corporate-action-evidence:${instrument.corporateActionEvidencePassed ? 'pass' : 'fail'}`,
            ].join(', ');
            return `${instrument.instrumentId} (${instrument.datasetId}): ${instrument.passed ? 'PASS' : 'FAIL'} [${checks}]`;
        })
        .join('; ');
    return {
        passed,
        checkedAt: checkedAt,
        runId: configuration.id,
        datasetIds: Object.freeze(datasets.map((dataset) => dataset.id)),
        instruments: Object.freeze(instruments),
        findings: Object.freeze(allFindings),
        summary:
            `Quality gate for run ${configuration.id}: ${String(passedCount)} of ${String(instruments.length)} instrument(s) passed, ` +
            `${String(errorCount)} error(s), ${String(warningCount)} warning(s). ${perInstrument}. ` +
            'No prices, sessions or evidence were synthesised, filled or auto-corrected.',
    };
}
