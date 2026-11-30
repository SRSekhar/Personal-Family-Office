import type { BacktestDataset, CorporateActionEvidence, IsoTimestamp } from './contracts.js';
import { validateCorporateActionEvidence } from './validation.js';

/**
 * Non-throwing reporting counterpart to the strict corporate-action
 * validators in `./validation.ts` (CORP-002–CORP-006).
 *
 * `validateCorporateActions()` throws on the first failure; this module
 * inspects a whole evidence set and returns a
 * `CorporateActionValidationReport` listing every inconsistency it can
 * evidence, so an operator can see a malformed record, an ambiguous
 * correction, an unknown instrument and a double-counting conflict in
 * one pass instead of fixing them one throw at a time.
 *
 * It reports; it never repairs, restates or applies anything. No price,
 * holding quantity or cash figure is adjusted here — split restatement
 * and dividend cash credit remain open business decisions, exactly as
 * in the contract. An empty evidence set is NOT a defect: absence of
 * evidence is not evidence that no action occurred, and the report
 * records that limitation in its summary instead of claiming the
 * instrument had no corporate actions.
 *
 * Correction resolution follows the decision-time projection
 * (`decision-time-projection.ts`): records sharing one `eventId` are
 * versions of one action; among them the latest `recordedAt` wins,
 * then the latest `availableAt`. Two records tied on both timestamps
 * with different content are an ambiguous correction — there is no
 * principled winner, so the event is reported ambiguous and the report
 * is invalid, mirroring the projection withholding the event rather
 * than guessing.
 *
 * Adjustment conflicts (with the optional `datasets` context) reuse the
 * same rules as the run validator's CORP-005 gate, extended to the
 * cases the gate does not cover:
 * - `split-adjusted` prices plus a separately supplied split event:
 *   double counting (CORP-005);
 * - `total-return-adjusted` prices plus a split or dividend event:
 *   double counting — the action is already reflected in the prices;
 * - `unadjusted` prices plus a split event: adjustment ambiguity —
 *   prices before and after the split are not comparable and no
 *   restatement is applied, so the series cannot be read as one
 *   continuous price history.
 * Deliberately NOT flagged: `unadjusted` prices plus a dividend event
 * (a dividend is cash, not a price restatement — the ex-dividend price
 * move is genuine market movement and the price series stays
 * comparable as market prices) and `split-adjusted` prices plus a
 * dividend event (split adjustment does not include dividends).
 *
 * Severity: `error` defects make `report.valid` false. The only
 * `warning` is `event-outside-window`: an event effective outside the
 * supplied window cannot affect that window, so it is disclosed, not
 * rejected — matching the run validator, which enforces only in-window
 * events.
 *
 * The reference time for future-dated checks defaults to the current
 * wall-clock time. Callers that need a deterministic report (tests,
 * replays, audits) must pass an explicit `asOf`.
 */

export type CorporateActionDefectCode =
    | 'malformed-evidence'
    | 'contract-violation'
    | 'duplicate-evidence-id'
    | 'ambiguous-correction'
    | 'unknown-instrument'
    | 'future-dated-data'
    | 'event-outside-window'
    | 'adjustment-ambiguity'
    | 'double-counting';

export type CorporateActionDefectSeverity = 'error' | 'warning';

export interface CorporateActionDefect {
    readonly code: CorporateActionDefectCode;
    readonly severity: CorporateActionDefectSeverity;
    /** Human-readable reason. No defect is ever reported without one. */
    readonly message: string;
    readonly eventId?: string;
    readonly evidenceId?: string;
    readonly instrumentId?: string;
    readonly effectiveAt?: IsoTimestamp;
    readonly detail?: string;
}

export interface CorporateActionValidationOptions {
    /**
     * Reference time for future-dated checks. Must be a canonical UTC
     * ISO-8601 timestamp when supplied; defaults to now.
     */
    readonly asOf?: IsoTimestamp;
    /** Instruments the evidence is expected to refer to; other instruments are reported unknown. */
    readonly knownInstrumentIds?: readonly string[];
    /** Window the events are expected to fall in; events effective outside it are warnings. */
    readonly window?: {
        readonly startAt: IsoTimestamp;
        readonly endAt: IsoTimestamp;
    };
    /** Datasets the evidence is checked against for adjustment conflicts. */
    readonly datasets?: readonly BacktestDataset[];
}

export interface CorporateActionValidationReport {
    /** True when the report contains no `error` defect. Warnings do not affect it. */
    readonly valid: boolean;
    readonly checkedAt: IsoTimestamp;
    readonly evidenceRecords: number;
    readonly distinctEvents: number;
    /** Records superseded by a later correction of the same event. */
    readonly supersededRecords: number;
    /** Event ids with an ambiguous correction (tied timestamps, differing content). */
    readonly ambiguousEvents: readonly string[];
    readonly defects: readonly CorporateActionDefect[];
    /** One-line human summary; always states that nothing was adjusted. */
    readonly summary: string;
}

/** How one dataset's declared adjustment basis conflicts with one supplied event. */
export type DatasetAdjustmentConflictKind = 'split-adjusted-split' | 'total-return-event' | 'unadjusted-split';

export interface DatasetAdjustmentConflict {
    readonly datasetId: string;
    readonly instrumentId: string;
    readonly eventId: string;
    readonly eventType: string;
    readonly effectiveAt: string;
    readonly kind: DatasetAdjustmentConflictKind;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return typeof value === 'string'
        && Number.isFinite(Date.parse(value))
        && new Date(value).toISOString() === value;
}

function defect(
    code: CorporateActionDefectCode,
    severity: CorporateActionDefectSeverity,
    message: string,
    extra?: Omit<CorporateActionDefect, 'code' | 'severity' | 'message'>
): CorporateActionDefect {
    return { code, severity, message, ...extra };
}

function resolveAsOf(options: CorporateActionValidationOptions | undefined): string {
    if (options?.asOf === undefined) {
        return new Date().toISOString();
    }
    if (!isCanonicalTimestamp(options.asOf)) {
        throw new RangeError('Corporate-action validation asOf must be a canonical UTC ISO-8601 timestamp.');
    }
    return options.asOf;
}

function readText(record: unknown, key: string): string | undefined {
    if (record === null || typeof record !== 'object') {
        return undefined;
    }
    const value: unknown = (record as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
}

/**
 * Finds adjustment-basis conflicts between datasets and supplied
 * corporate-action evidence. Pure and defensive: malformed datasets or
 * events are skipped here (the strict validators report them); only
 * well-formed pairs that actually conflict are returned. An event
 * counts as in-window for a dataset when its `effectiveAt` falls
 * within that dataset's coverage window.
 */
export function findDatasetAdjustmentConflicts(
    datasets: readonly BacktestDataset[],
    events: readonly CorporateActionEvidence[]
): DatasetAdjustmentConflict[] {
    const conflicts: DatasetAdjustmentConflict[] = [];
    if (!Array.isArray(datasets) || !Array.isArray(events)) {
        return conflicts;
    }
    for (const dataset of datasets) {
        const datasetUnknown: unknown = dataset;
        if (datasetUnknown === null || typeof datasetUnknown !== 'object') {
            continue;
        }
        const datasetRecord = datasetUnknown as Record<string, unknown>;
        const instrumentId = readText(datasetRecord['instrument'], 'instrumentId');
        const datasetId = readText(datasetRecord, 'id');
        const adjustmentBasis = readText(datasetRecord, 'adjustmentBasis');
        const coverageStart = readText(datasetRecord['coverage'], 'startAt');
        const coverageEnd = readText(datasetRecord['coverage'], 'endAt');
        if (instrumentId === undefined || datasetId === undefined || adjustmentBasis === undefined
            || coverageStart === undefined || coverageEnd === undefined) {
            continue;
        }
        for (const event of events) {
            const eventRecord: unknown = event;
            if (eventRecord === null || typeof eventRecord !== 'object') {
                continue;
            }
            const eventId = readText(eventRecord, 'eventId');
            const eventInstrumentId = readText(eventRecord, 'instrumentId');
            const eventType = readText(eventRecord, 'type');
            const effectiveAt = readText(eventRecord, 'effectiveAt');
            if (eventId === undefined || eventInstrumentId !== instrumentId
                || eventType === undefined || effectiveAt === undefined) {
                continue;
            }
            if (effectiveAt < coverageStart || effectiveAt > coverageEnd) {
                continue;
            }
            if (adjustmentBasis === 'split-adjusted' && eventType === 'split') {
                conflicts.push({ datasetId, instrumentId, eventId, eventType, effectiveAt, kind: 'split-adjusted-split' });
            } else if (adjustmentBasis === 'total-return-adjusted' && (eventType === 'split' || eventType === 'dividend')) {
                conflicts.push({ datasetId, instrumentId, eventId, eventType, effectiveAt, kind: 'total-return-event' });
            } else if (adjustmentBasis === 'unadjusted' && eventType === 'split') {
                conflicts.push({ datasetId, instrumentId, eventId, eventType, effectiveAt, kind: 'unadjusted-split' });
            }
        }
    }
    return conflicts;
}

/**
 * Validates a set of corporate-action evidence records and reports
 * every inconsistency found. Never throws for defective evidence —
 * defects are returned in the report. It throws only for a malformed
 * `options.asOf`. It never adjusts a price, holding or cash figure.
 */
export function validateCorporateActionEvidenceSet(
    events: readonly CorporateActionEvidence[],
    options?: CorporateActionValidationOptions
): CorporateActionValidationReport {
    const asOf = resolveAsOf(options);
    const defects: CorporateActionDefect[] = [];

    const rawEvents: unknown = events;
    if (!Array.isArray(rawEvents)) {
        const reportDefects = [defect(
            'malformed-evidence',
            'error',
            'Corporate-action evidence is not an array; it cannot be validated and no action was applied.'
        )];
        return {
            valid: false,
            checkedAt: asOf,
            evidenceRecords: 0,
            distinctEvents: 0,
            supersededRecords: 0,
            ambiguousEvents: [],
            defects: reportDefects,
            summary: 'Corporate-action evidence is malformed (1 error). No price, holding or cash figure was adjusted.'
        };
    }

    const knownInstrumentIds = options?.knownInstrumentIds === undefined
        ? undefined
        : new Set(options.knownInstrumentIds);
    const window = options?.window;

    const seenEvidenceIds = new Set<string>();
    // Correction groups: eventId -> records, for ambiguity analysis.
    const groups = new Map<string, Array<Record<string, unknown>>>();
    const distinctEventIds = new Set<string>();

    for (const event of rawEvents as readonly CorporateActionEvidence[]) {
        const record = event as unknown;
        if (record === null || typeof record !== 'object' || Array.isArray(record)) {
            defects.push(defect(
                'malformed-evidence',
                'error',
                'A corporate-action evidence record is not an object; it cannot be validated and no action was applied.'
            ));
            continue;
        }
        const fields = record as Record<string, unknown>;
        const eventId = readText(fields, 'eventId');
        const evidenceId = readText(fields, 'id');
        const instrumentId = readText(fields, 'instrumentId');
        const effectiveAt = readText(fields, 'effectiveAt');
        const extra = {
            ...(eventId !== undefined ? { eventId } : {}),
            ...(evidenceId !== undefined ? { evidenceId } : {}),
            ...(instrumentId !== undefined ? { instrumentId } : {}),
            ...(effectiveAt !== undefined && isCanonicalTimestamp(effectiveAt) ? { effectiveAt } : {})
        };

        // Reuse the strict contract validator read-only. Its first
        // failure is recorded as one defect; the granular checks below
        // still run so the report names each defect class separately.
        try {
            validateCorporateActionEvidence(event);
        } catch (error) {
            defects.push(defect(
                'contract-violation',
                'error',
                'Corporate-action evidence fails contract validation: '
                    + (error instanceof Error ? error.message : 'unknown validation failure.'),
                extra
            ));
        }

        if (evidenceId !== undefined) {
            if (seenEvidenceIds.has(evidenceId)) {
                defects.push(defect(
                    'duplicate-evidence-id',
                    'error',
                    `Corporate-action evidence id ${evidenceId} is supplied more than once; evidence ids must be unique and duplicates are reported, never deduplicated by choosing first or last.`,
                    extra
                ));
            }
            seenEvidenceIds.add(evidenceId);
        }

        if (eventId !== undefined) {
            distinctEventIds.add(eventId);
            const group = groups.get(eventId) ?? [];
            group.push(fields);
            groups.set(eventId, group);
        }

        if (instrumentId !== undefined && knownInstrumentIds !== undefined && !knownInstrumentIds.has(instrumentId)) {
            defects.push(defect(
                'unknown-instrument',
                'error',
                `Corporate-action evidence refers to instrument ${instrumentId}, which is not among the known instruments for this check; evidence for an unknown instrument is reported, never silently attached to another instrument.`,
                extra
            ));
        }

        for (const [label, value] of [
            ['effectiveAt', fields['effectiveAt']],
            ['availableAt', fields['availableAt']],
            ['recordedAt', fields['recordedAt']]
        ] as const) {
            if (isCanonicalTimestamp(value) && value > asOf) {
                defects.push(defect(
                    'future-dated-data',
                    'error',
                    `Corporate-action ${label} (${value}) is after the reference time ${asOf}; future-dated evidence is reported, never treated as known.`,
                    extra
                ));
            }
        }

        if (window !== undefined && isCanonicalTimestamp(window.startAt) && isCanonicalTimestamp(window.endAt)
            && effectiveAt !== undefined && isCanonicalTimestamp(effectiveAt)
            && (effectiveAt < window.startAt || effectiveAt > window.endAt)) {
            defects.push(defect(
                'event-outside-window',
                'warning',
                `Corporate-action event ${eventId ?? 'unknown'} for ${instrumentId ?? 'unknown'} is effective at ${effectiveAt}, outside the checked window; it cannot affect that window and is disclosed, not enforced.`,
                extra
            ));
        }
    }

    // Ambiguous corrections: within one eventId, records tied on the
    // winning timestamps (latest recordedAt, then latest availableAt)
    // with differing content have no principled winner.
    let supersededRecords = 0;
    const ambiguousEvents: string[] = [];
    for (const [eventId, group] of groups) {
        if (group.length < 2) {
            continue;
        }
        supersededRecords += group.length - 1;
        const stamp = (fields: Record<string, unknown>): readonly [string, string] => [
            readText(fields, 'recordedAt') ?? '',
            readText(fields, 'availableAt') ?? ''
        ];
        const sorted = [...group].sort((a, b) => {
            const [aRecorded, aAvailable] = stamp(a);
            const [bRecorded, bAvailable] = stamp(b);
            if (aRecorded !== bRecorded) {
                return aRecorded < bRecorded ? -1 : 1;
            }
            if (aAvailable !== bAvailable) {
                return aAvailable < bAvailable ? -1 : 1;
            }
            return 0;
        });
        const latest = sorted[sorted.length - 1];
        if (latest === undefined) {
            continue;
        }
        const [latestRecorded, latestAvailable] = stamp(latest);
        const tied = sorted.filter((fields) => {
            const [recorded, available] = stamp(fields);
            return recorded === latestRecorded && available === latestAvailable;
        });
        if (tied.length < 2) {
            continue;
        }
        const signature = (fields: Record<string, unknown>): string => JSON.stringify([
            readText(fields, 'type') ?? null,
            readText(fields, 'instrumentId') ?? null,
            readText(fields, 'effectiveAt') ?? null,
            typeof fields['factor'] === 'number' ? fields['factor'] : null,
            typeof fields['amountPerShareMinorUnits'] === 'number' ? fields['amountPerShareMinorUnits'] : null,
            readText(fields, 'sourceEvidenceId') ?? null
        ]);
        const firstSignature = signature(tied[0] as Record<string, unknown>);
        if (tied.some((fields) => signature(fields) !== firstSignature)) {
            ambiguousEvents.push(eventId);
            const first = tied[0] as Record<string, unknown>;
            const firstInstrumentId = readText(first, 'instrumentId');
            const firstEffectiveAt = readText(first, 'effectiveAt');
            defects.push(defect(
                'ambiguous-correction',
                'error',
                `Corporate-action event ${eventId} has ${String(tied.length)} correction records tied on recordedAt ${latestRecorded} and availableAt ${latestAvailable} with differing content; there is no principled winner, so the event is withheld rather than guessed.`,
                {
                    eventId,
                    ...(firstInstrumentId !== undefined ? { instrumentId: firstInstrumentId } : {}),
                    ...(firstEffectiveAt !== undefined && isCanonicalTimestamp(firstEffectiveAt)
                        ? { effectiveAt: firstEffectiveAt }
                        : {})
                }
            ));
        }
    }

    // Adjustment conflicts against supplied datasets.
    if (options?.datasets !== undefined) {
        for (const conflict of findDatasetAdjustmentConflicts(options.datasets, rawEvents as readonly CorporateActionEvidence[])) {
            if (conflict.kind === 'unadjusted-split') {
                defects.push(defect(
                    'adjustment-ambiguity',
                    'error',
                    `Dataset ${conflict.datasetId} uses unadjusted prices and a split event for ${conflict.instrumentId} (event ${conflict.eventId}, effective ${conflict.effectiveAt}) falls inside its coverage; prices before and after the split are not comparable and no restatement is applied, so the series cannot be read as one continuous price history.`,
                    { eventId: conflict.eventId, instrumentId: conflict.instrumentId, effectiveAt: conflict.effectiveAt }
                ));
            } else {
                const basis = conflict.kind === 'split-adjusted-split' ? 'split-adjusted' : 'total-return-adjusted';
                defects.push(defect(
                    'double-counting',
                    'error',
                    `Dataset ${conflict.datasetId} uses ${basis} prices and a ${conflict.eventType} event for ${conflict.instrumentId} (event ${conflict.eventId}, effective ${conflict.effectiveAt}) is supplied separately for the same window; the same action represented in adjusted prices and as an event is rejected as double counting (CORP-005).`,
                    { eventId: conflict.eventId, instrumentId: conflict.instrumentId, effectiveAt: conflict.effectiveAt }
                ));
            }
        }
    }

    const errorCount = defects.filter((item) => item.severity === 'error').length;
    const warningCount = defects.length - errorCount;
    const evidenceRecords = (rawEvents as readonly unknown[]).length;
    return {
        valid: errorCount === 0,
        checkedAt: asOf,
        evidenceRecords,
        distinctEvents: distinctEventIds.size,
        supersededRecords,
        ambiguousEvents,
        defects,
        summary: `Corporate-action evidence: ${String(evidenceRecords)} record(s), ${String(distinctEventIds.size)} distinct event(s), `
            + `${String(supersededRecords)} superseded correction(s), ${String(errorCount)} error(s), ${String(warningCount)} warning(s). `
            + 'Absence of evidence is not evidence that no action occurred. No price, holding or cash figure was adjusted.'
    };
}
