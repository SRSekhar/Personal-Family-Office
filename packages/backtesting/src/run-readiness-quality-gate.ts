import type {
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
    CorporateActionEvidence,
    IsoTimestamp,
} from './contracts.js';
import { validateCorporateActionEvidenceSet } from './corporate-action-validation.js';
import { verifyDatasetContentDigest } from './dataset-content-digest.js';
import type { InstrumentMaster } from './instrument-master.js';
import { checkDatasetInstrument, resolveQuantityReferences } from './instrument-master.js';
import type { MarketDataDefect } from './market-data-validation.js';
import { isEligibleForRun, resolveDatasetEligibility } from './dataset-eligibility.js';
import {
    validateDatasetSetConsistency,
    validateHistoricalDataset,
} from './market-data-validation.js';
import { validateBacktestTradingCalendar, validateBacktestUniverse } from './validation.js';

/**
 * Combined dataset + instrument-master + corporate-action-evidence
 * quality gate (cycle 3, 24h mission priority 2).
 *
 * This is the single pre-run check that must pass before a dataset
 * can be used in a run. It combines, per instrument, the checks cycle 2
 * built separately and never combined, plus the content-digest
 * verification added in cycle 5:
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
 * 4. Content-digest verification — `verifyDatasetContentDigest()` from
 *    `./dataset-content-digest.ts` recomputes the dataset's
 *    `contentDigest` from its bars and metadata under the shared scheme
 *    the CSV importer records and the store re-derives on import/load
 *    (SHA-256 of the canonical JSON of id, version, instrument, interval,
 *    adjustmentBasis, marketTimeZone, source minus its raw-artifact digest,
 *    recordedAt, coverage and bars). A recorded digest that does not match
 *    the recomputed one — or a digest that cannot be recomputed at all —
 *    fails the gate: the bars in hand are not the content the digest
 *    names, so the dataset cannot be trusted as the version its digest
 *    claims. This check verifies the normalized digest only; the raw
 *    source bytes (`source.contentDigest`) are verified by the store
 *    against the artifact on import and on load, not by this gate.
 *
 * Cycle-5 (24h mission market data/AI): the digest scheme itself already
 * existed in the CSV importer, but it was private, so the gate could not
 * recompute it — the gate previously never verified a dataset's digest
 * against its bars at all. The scheme is now the shared definition in
 * `./dataset-content-digest.ts`, and the gate verifies it per instrument
 * (new `contentDigestPassed` outcome). A dataset whose bars were edited
 * after its digest was recorded fails here even if every other check
 * passes; a dataset whose digest was recomputed after the edit passes
 * here, because the check verifies consistency, not provenance.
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
 * Cycle-4 follow-ups (verified against run validation before
 * changing: each was first demonstrated as a run the gate passed
 * and `validateBacktestRunConfiguration()` rejected). The gate
 * previously never looked at the run's universe or at run-context
 * facts about the datasets themselves, so it passed runs that
 * could never execute. It now also fails, per instrument, on a
 * dataset recorded after the run cutoff, an unreviewed license,
 * dataset coverage that does not cover the run window, and — for a
 * point-in-time selection — a selected instrument with no included
 * membership evidence overlapping the window and knowable by the
 * cutoff. It fails at run level on a universe/calendar reference
 * that does not match the configuration, a universe or calendar
 * recorded after the cutoff, a contract-invalid universe or
 * calendar, a non-NSE or non-1d calendar, a calendar that does not
 * cover the run window, and a point-in-time selection against a
 * universe that is not point-in-time-complete. Two cases the probe
 * showed were already covered and were deliberately NOT changed:
 * a short calendar already fails on `calendar-mismatch` (the
 * dataset expects a session the calendar does not list), and a
 * non-INR dataset currency already fails on the instrument-master
 * identity check (the master is INR-only).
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

/** Which of the combined checks a finding comes from. */
export type QualityGateCheck =
    | 'dataset-validation'
    | 'instrument-master'
    | 'corporate-action-evidence'
    | 'universe-membership'
    | 'content-digest'
    | 'calendar';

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
    /**
     * Content-digest verification for this instrument (cycle 5). True
     * when the dataset's recorded `contentDigest` equals the digest
     * recomputed from its bars and metadata under the shared scheme in
     * `./dataset-content-digest.ts`. False when the recorded digest does
     * not match the recomputed one, or when the digest cannot be
     * recomputed from the dataset at all.
     */
    readonly contentDigestPassed: boolean;
    /**
     * Point-in-time universe membership for this instrument (cycle 4).
     * True when no membership check ran (no universe / selection /
     * window / cutoff supplied, or a static-exploratory selection,
     * which does not require membership) or when the instrument has
     * included membership evidence overlapping the run window and
     * knowable by the cutoff. False when the check ran and the
     * instrument has no such membership.
     */
    readonly universeMembershipPassed: boolean;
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
    /**
     * Universe the run selects from, and the run's universe
     * selection mode (cycle 4). When both are supplied together
     * with `window` and `recordedAtCutoff` and the selection is
     * `point-in-time`, the instrument must have included membership
     * evidence overlapping the window and knowable by the cutoff —
     * the same rule run validation enforces. A static-exploratory
     * selection never requires membership. When any of these is
     * absent the membership check does not run.
     */
    readonly universe?: BacktestUniverse;
    readonly universeSelection?: 'point-in-time' | 'static-exploratory';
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
    let datasetValidationPassed = datasetReport.valid;

    // 1b. Run-context dataset checks (cycle 4 follow-up: the gate
    // previously passed datasets run validation would reject). These
    // run only when the caller supplied the run context; a standalone
    // per-instrument check without a window or cutoff is unchanged.
    // Every read is guarded: defective data is reported, never a throw.
    const datasetRecordPartial = datasetRecord as Partial<BacktestDataset>;
    if (
        input.recordedAtCutoff !== undefined &&
        typeof datasetRecordPartial.recordedAt === 'string' &&
        datasetRecordPartial.recordedAt > input.recordedAtCutoff
    ) {
        datasetValidationPassed = false;
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'dataset-validation',
                'error',
                `Dataset ${datasetId} was recorded at ${datasetRecordPartial.recordedAt}, after the run recordedAt cutoff ${input.recordedAtCutoff}; a dataset recorded after the cutoff belongs to a later knowledge state, not to this run.`,
            ),
        );
    }
    const licenseStatus: unknown = (
        datasetRecordPartial.source as { licenseStatus?: unknown } | undefined
    )?.licenseStatus;
    if (typeof licenseStatus === 'string' && licenseStatus !== 'reviewed') {
        datasetValidationPassed = false;
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'dataset-validation',
                'error',
                `Dataset ${datasetId} license status is '${licenseStatus}', not 'reviewed'; a dataset license must be reviewed before backtest execution.`,
            ),
        );
    }
    // Eligibility gate (Mission 7, unified): the effective
    // eligibility — the more restrictive of the explicit
    // `eligibility` (else the legacy mapping from licenseStatus)
    // and the explicit `permittedUses` list when one is recorded,
    // resolved by the single canonical resolver in
    // `@pfo/market-data` via `resolveDatasetEligibility` — must
    // permit backtesting. The finding names the resolved state and
    // the reason, so the operator sees why the dataset is refused.
    // A dataset recorded as `reviewed` only for display (explicit
    // `licensed_for_display`) is refused here even though its
    // licenseStatus is `reviewed`; `restricted`, `unknown` and
    // `permission_required` datasets are always refused. A source
    // without a readable licence resolves to `unknown` and is
    // refused the same way (resolveDatasetEligibility is total: it
    // never throws, even for a missing or malformed source).
    const assessment = resolveDatasetEligibility(datasetRecordPartial.source);
    if (!isEligibleForRun(assessment.eligibility)) {
        datasetValidationPassed = false;
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'dataset-validation',
                'error',
                `Dataset ${datasetId} is not eligible for backtest execution (eligibility is '${assessment.eligibility}', not 'licensed_for_backtesting'): ${assessment.reason}`,
            ),
        );
    }
    if (input.window !== undefined) {
        const coverage = datasetRecordPartial.coverage;
        if (
            coverage !== undefined &&
            typeof coverage.startAt === 'string' &&
            typeof coverage.endAt === 'string' &&
            (coverage.startAt > input.window.startAt || coverage.endAt < input.window.endAt)
        ) {
            datasetValidationPassed = false;
            findings.push(
                finding(
                    instrumentId,
                    datasetId,
                    'dataset-validation',
                    'error',
                    `Dataset ${datasetId} covers ${coverage.startAt} to ${coverage.endAt}, which does not cover the run window ${input.window.startAt} to ${input.window.endAt}; every selected dataset must cover the complete requested backtest window.`,
                ),
            );
        }
    }

    // 1c. Content-digest verification (cycle 5): the dataset's recorded
    // `contentDigest` must be the digest of its own bars and metadata
    // under the shared scheme in `./dataset-content-digest.ts` — the
    // scheme the CSV importer records and the store re-derives on
    // import/load. A mismatch means the bars or metadata in hand are not
    // the content the digest names, so the dataset cannot be trusted as
    // the version its digest claims. An unverifiable digest (a dataset too
    // malformed to canonicalize) fails the same way: the gate never
    // passes content it cannot verify. Verification never throws for
    // defective data — the failure is a finding. This check covers the
    // normalized digest only; the raw source bytes are verified by the
    // store against the artifact, not here.
    let contentDigestPassed = true;
    const digestVerification = verifyDatasetContentDigest(datasetRecord);
    if (!digestVerification.ok) {
        contentDigestPassed = false;
        findings.push(
            finding(
                instrumentId,
                datasetId,
                'content-digest',
                'error',
                `Dataset ${datasetId} content digest verification failed: ${digestVerification.reason ?? 'unknown reason'} ` +
                    'A dataset whose recorded digest does not describe its bars cannot be used in a run; ' +
                    're-import it from its source artifact so its digest is recomputed from the content it names.',
                digestVerification.recomputedDigest === null
                    ? 'content-digest-unverifiable'
                    : 'content-digest-mismatch',
            ),
        );
    }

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

    // 4. Point-in-time universe membership (cycle 4 follow-up: the
    // gate previously passed instruments with no membership evidence
    // at all). Runs only when the caller supplied the universe, the
    // selection mode, the run window and the cutoff, and only for a
    // point-in-time selection — a static-exploratory selection does
    // not require membership. The rule mirrors run validation
    // exactly: an included membership fact overlapping the window,
    // recorded by the cutoff, and knowable (availableAt) by the
    // cutoff. A missing membership is an error, never a warning:
    // without it the instrument cannot be shown to belong to the
    // run's universe at any point in the window.
    let universeMembershipPassed = true;
    const membershipWindow = input.window;
    const membershipCutoff = input.recordedAtCutoff;
    if (
        input.universe !== undefined &&
        input.universeSelection === 'point-in-time' &&
        membershipWindow !== undefined &&
        membershipCutoff !== undefined
    ) {
        const memberships: readonly BacktestUniverseMembership[] = Array.isArray(
            input.universe.memberships,
        )
            ? input.universe.memberships
            : [];
        const hasMembership = memberships.some(
            (item) =>
                item.instrumentId === instrumentId &&
                item.status === 'included' &&
                item.effectiveFrom <= membershipWindow.endAt &&
                (item.effectiveTo === undefined || item.effectiveTo > membershipWindow.startAt) &&
                item.recordedAt <= membershipCutoff &&
                item.availableAt !== undefined &&
                item.availableAt <= membershipCutoff,
        );
        if (!hasMembership) {
            universeMembershipPassed = false;
            findings.push(
                finding(
                    instrumentId,
                    datasetId,
                    'universe-membership',
                    'error',
                    `Instrument ${instrumentId} has no point-in-time included membership evidence overlapping the run window ${membershipWindow.startAt} to ${membershipWindow.endAt} and knowable by the recordedAt cutoff ${membershipCutoff}; every selected dataset instrument must have such membership evidence.`,
                ),
            );
        }
    }

    const passed =
        datasetValidationPassed &&
        instrumentMasterPassed &&
        corporateActionEvidencePassed &&
        contentDigestPassed &&
        universeMembershipPassed;
    return {
        instrumentId,
        datasetId,
        passed,
        datasetValidationPassed,
        instrumentMasterPassed,
        corporateActionEvidencePassed,
        contentDigestPassed,
        universeMembershipPassed,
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
            universe: context.universe,
            universeSelection: configuration.universeSelection,
            asOf: checkedAt,
        }),
    );

    // Run-level findings: cross-dataset consistency, evidence for
    // instruments the run does not select (an unknown-instrument
    // defect the per-instrument check deliberately skipped), and —
    // cycle 4 follow-up — the universe/calendar reference checks the
    // gate previously never made, although run validation rejects on
    // every one of them: the context universe/calendar must be the
    // versions the configuration pins, must be recorded by the
    // cutoff, must themselves be contract-valid, the calendar must
    // be NSE daily and cover the run window, and a point-in-time
    // selection requires a point-in-time-complete universe. A
    // failing reference here is a run-level error: no single
    // instrument is at fault, but the run cannot be evidenced.
    const runLevelFindings: RunReadinessFinding[] = [];
    try {
        validateBacktestUniverse(context.universe);
    } catch (error) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'universe-membership',
                'error',
                `Run universe fails contract validation: ${error instanceof Error ? error.message : 'unknown validation failure.'}`,
            ),
        );
    }
    try {
        validateBacktestTradingCalendar(context.calendar);
    } catch (error) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'calendar',
                'error',
                `Run trading calendar fails contract validation: ${error instanceof Error ? error.message : 'unknown validation failure.'}`,
            ),
        );
    }
    if (
        context.universe.id !== configuration.universeId ||
        context.universe.version !== configuration.universeVersion
    ) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'universe-membership',
                'error',
                `Run universe reference does not match the supplied universe version: the configuration pins universe ${configuration.universeId} version ${String(configuration.universeVersion)} but the context supplies universe ${context.universe.id} version ${String(context.universe.version)}.`,
            ),
        );
    }
    if (context.universe.recordedAt > configuration.recordedAtCutoff) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'universe-membership',
                'error',
                `Run universe ${context.universe.id} version ${String(context.universe.version)} was recorded at ${context.universe.recordedAt}, after the run recordedAt cutoff ${configuration.recordedAtCutoff}; the universe must be recorded by the selected PFO knowledge-state cutoff.`,
            ),
        );
    }
    if (
        configuration.universeSelection === 'point-in-time' &&
        !context.universe.pointInTimeComplete
    ) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'universe-membership',
                'error',
                'Point-in-time universe selection requires complete bitemporal membership evidence, but the run universe is not point-in-time-complete.',
            ),
        );
    }
    if (
        context.calendar.id !== configuration.calendarId ||
        context.calendar.version !== configuration.calendarVersion
    ) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'calendar',
                'error',
                `Run calendar reference does not match the supplied calendar version: the configuration pins calendar ${configuration.calendarId} version ${String(configuration.calendarVersion)} but the context supplies calendar ${context.calendar.id} version ${String(context.calendar.version)}.`,
            ),
        );
    }
    if (context.calendar.recordedAt > configuration.recordedAtCutoff) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'calendar',
                'error',
                `Run calendar ${context.calendar.id} version ${String(context.calendar.version)} was recorded at ${context.calendar.recordedAt}, after the run recordedAt cutoff ${configuration.recordedAtCutoff}; the calendar must be recorded by the selected PFO knowledge-state cutoff.`,
            ),
        );
    }
    if (context.calendar.exchange !== 'NSE' || context.calendar.interval !== '1d') {
        runLevelFindings.push(
            finding(
                null,
                null,
                'calendar',
                'error',
                `Run calendar ${context.calendar.id} uses exchange '${context.calendar.exchange}' and interval '${context.calendar.interval}'; this release accepts NSE daily (1d) calendars only.`,
            ),
        );
    }
    if (
        context.calendar.coverage.startAt > configuration.startAt ||
        context.calendar.coverage.endAt < configuration.endAt
    ) {
        runLevelFindings.push(
            finding(
                null,
                null,
                'calendar',
                'error',
                `Run calendar ${context.calendar.id} covers ${context.calendar.coverage.startAt} to ${context.calendar.coverage.endAt}, which does not cover the run window ${configuration.startAt} to ${configuration.endAt}; the trading calendar must cover the complete requested backtest window.`,
            ),
        );
    }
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
                `content-digest:${instrument.contentDigestPassed ? 'pass' : 'fail'}`,
                `universe-membership:${instrument.universeMembershipPassed ? 'pass' : 'fail'}`,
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
