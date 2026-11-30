import type { BacktestBarObservation, BacktestDataset, BacktestTradingCalendar, CorporateActionEvidence, IsoTimestamp } from './contracts.js';
import { findDatasetAdjustmentConflicts } from './corporate-action-validation.js';
import { validateBacktestDataset } from './validation.js';

/**
 * Hardening layer for imported historical datasets (IPM-08 market-data
 * validation).
 *
 * This module is a *reporting* layer, not a repair layer. It inspects a
 * `BacktestDataset` and returns a `MarketDataValidationReport` listing
 * every defect it can evidence. It never synthesizes a missing price or
 * session, never carries a close forward, never interpolates, and never
 * returns a "fixed" dataset — there is no function here that produces
 * bars. A gap is reported with an explicit reason and the caller decides
 * what to do with the dataset (reject it, re-import it, or exclude the
 * affected sessions from a run); the decision is never made silently
 * inside this module.
 *
 * The strict throwing validators in `./validation.ts` are reused
 * read-only: `validateBacktestDataset()` is called inside a try/catch
 * and a failure is recorded as a single `contract-violation` defect.
 * That file is not edited or re-implemented here. The checks below are
 * the granular, per-defect-class diagnostics the throwing validator
 * collapses into its first failure: a report can therefore list a
 * duplicate session, a missing session, an invalid OHLC relationship
 * and a future-dated bar in one pass instead of stopping at the first.
 *
 * The expected session schedule is the authority for completeness. It
 * comes from the dataset's own explicit `coverage.expectedBarEndAt`
 * (which itself must come from a reviewed calendar); weekdays, exchange
 * holidays and missing sessions are never inferred. A session that is
 * expected but has no bar is a `missing-session` defect; a bar whose
 * end is not on the expected schedule is an `unexpected-session`
 * defect.
 *
 * Severity: `error` defects make `report.valid` false. `warning`
 * defects record a limitation that does not by itself reject the
 * dataset (for example a `partial` coverage status, or a missing
 * `availableAt` on a dataset whose point-in-time status is not
 * `per-observation`). A missing session is an error when the dataset
 * claims `complete` coverage and a warning otherwise — the claim, not
 * the gap alone, decides the severity.
 *
 * Two optional cross-checks are available through
 * `MarketDataValidationOptions` and run only when the caller supplies
 * the context — nothing is inferred when it is absent:
 * - `corporateActions`: each supplied event is checked against the
 *   dataset's declared `adjustmentBasis` (see
 *   `findDatasetAdjustmentConflicts` in
 *   `./corporate-action-validation.ts`): an in-window split event
 *   against `unadjusted` prices is `adjustment-ambiguity` (prices
 *   before and after the split are not comparable and no restatement
 *   is applied), and an event already reflected in the prices
 *   (`split-adjusted` + split, `total-return-adjusted` + split or
 *   dividend) is `double-counting` (CORP-005). Without supplied
 *   evidence no adjustment claim is made — absent evidence cannot be
 *   detected.
 * - `calendar`: the dataset's expected schedule is checked against
 *   the supplied trading calendar's explicit schedule (sessions the
 *   dataset expects but the calendar does not list, calendar sessions
 *   inside the dataset window the dataset does not expect, and
 *   exchange/interval/timezone disagreement are all
 *   `calendar-mismatch` defects). The calendar never supplies a
 *   session the dataset lacks — a gap stays a gap.
 *
 * Conflicting duplicates are distinguished from identical ones: a
 * session observed more than once with the same values is a
 * `duplicate-session` defect; a repeat whose OHLC, volume or window
 * differs from the first observation of that session is additionally
 * a `conflicting-duplicate` defect, because no repeat can be chosen
 * as the true value without guessing.
 *
 * The reference time for future-dated checks defaults to the current
 * wall-clock time. Callers that need a deterministic report (tests,
 * replays, audits) must pass an explicit `asOf`; the default is a
 * convenience for interactive use, not a knowledge-time claim.
 */

export type MarketDataDefectCode =
    | 'malformed-dataset'
    | 'contract-violation'
    | 'duplicate-session'
    | 'conflicting-duplicate'
    | 'missing-session'
    | 'unexpected-session'
    | 'invalid-ohlc'
    | 'invalid-bar-window'
    | 'invalid-volume'
    | 'instrument-mismatch'
    | 'currency-mismatch'
    | 'interval-mismatch'
    | 'adjustment-basis-mismatch'
    | 'adjustment-ambiguity'
    | 'double-counting'
    | 'calendar-mismatch'
    | 'timezone-mismatch'
    | 'future-dated-data'
    | 'incomplete-coverage'
    | 'unsorted-bars'
    | 'bar-outside-coverage'
    | 'missing-availability'
    | 'availability-before-bar-end'
    | 'recorded-before-available'
    | 'recorded-after-dataset'
    | 'empty-dataset'
    | 'invalid-coverage-window'
    | 'invalid-expected-schedule'
    | 'cross-dataset-mismatch';

export type MarketDataDefectSeverity = 'error' | 'warning';

export interface MarketDataDefect {
    readonly code: MarketDataDefectCode;
    readonly severity: MarketDataDefectSeverity;
    /** Human-readable reason. No defect is ever reported without one. */
    readonly message: string;
    readonly instrumentId?: string;
    readonly barStartAt?: IsoTimestamp;
    readonly barEndAt?: IsoTimestamp;
    /** Expected session end the defect concerns, for missing/duplicate sessions. */
    readonly expectedSessionEndAt?: IsoTimestamp;
    /** Corporate-action effective time the defect concerns, for adjustment defects. */
    readonly effectiveAt?: IsoTimestamp;
    readonly detail?: string;
}

export interface MarketDataValidationOptions {
    /**
     * Reference time for future-dated checks. Must be a canonical UTC
     * ISO-8601 timestamp when supplied; defaults to now.
     */
    readonly asOf?: IsoTimestamp;
    /**
     * Corporate-action evidence to check against the dataset's
     * declared adjustment basis. Absent means no adjustment claim is
     * checked — absent evidence cannot be detected.
     */
    readonly corporateActions?: readonly CorporateActionEvidence[];
    /**
     * Trading calendar to check the dataset's expected schedule
     * against. Absent means no calendar cross-check runs.
     */
    readonly calendar?: BacktestTradingCalendar;
}

export interface MarketDataValidationReport {
    readonly datasetId: string;
    readonly instrumentId: string;
    /** True when the report contains no `error` defect. Warnings do not affect it. */
    readonly valid: boolean;
    readonly checkedAt: IsoTimestamp;
    readonly expectedSessionCount: number;
    readonly observedSessionCount: number;
    /** Expected session ends with no observed bar, in schedule order. */
    readonly missingSessions: readonly IsoTimestamp[];
    /** Session ends observed more than once. */
    readonly duplicateSessions: readonly IsoTimestamp[];
    /** Observed bar ends that are not on the expected schedule. */
    readonly unexpectedSessions: readonly IsoTimestamp[];
    readonly defects: readonly MarketDataDefect[];
    /** One-line human summary; always states that nothing was synthesized. */
    readonly summary: string;
}

export interface CrossDatasetValidationReport {
    readonly valid: boolean;
    readonly defects: readonly MarketDataDefect[];
    readonly summary: string;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return typeof value === 'string'
        && Number.isFinite(Date.parse(value))
        && new Date(value).toISOString() === value;
}

/**
 * True for a non-null, non-array object. Used for nested dataset
 * fields (`coverage`, `instrument`) that arrive as untrusted import
 * data: `typeof null === 'object'`, so a plain `typeof` check would
 * admit `null` and the next property read would throw, breaking this
 * module's never-throws-for-defective-data contract.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defect(
    code: MarketDataDefectCode,
    severity: MarketDataDefectSeverity,
    message: string,
    extra?: Omit<MarketDataDefect, 'code' | 'severity' | 'message'>
): MarketDataDefect {
    return { code, severity, message, ...extra };
}

function resolveAsOf(options: MarketDataValidationOptions | undefined): string {
    if (options?.asOf === undefined) {
        return new Date().toISOString();
    }
    if (!isCanonicalTimestamp(options.asOf)) {
        throw new RangeError('Market-data validation asOf must be a canonical UTC ISO-8601 timestamp.');
    }
    return options.asOf;
}

/**
 * Validates one imported historical dataset and reports every defect
 * found. Never throws for defective data — defects are returned in the
 * report. It throws only for malformed options (`asOf`,
 * `corporateActions` or `calendar`). It never synthesizes, fills or
 * alters any price or session.
 */
export function validateHistoricalDataset(
    dataset: BacktestDataset,
    options?: MarketDataValidationOptions
): MarketDataValidationReport {
    const asOf = resolveAsOf(options);
    const defects: MarketDataDefect[] = [];

    const record = dataset as unknown;
    if (record === null || typeof record !== 'object') {
        const reportDefects = [defect(
            'malformed-dataset',
            'error',
            'Historical dataset is not an object; it cannot be validated and no data was synthesized.'
        )];
        return {
            datasetId: 'unknown',
            instrumentId: 'unknown',
            valid: false,
            checkedAt: asOf,
            expectedSessionCount: 0,
            observedSessionCount: 0,
            missingSessions: [],
            duplicateSessions: [],
            unexpectedSessions: [],
            defects: reportDefects,
            summary: 'Dataset unknown: malformed dataset (1 error). No prices or sessions were synthesized.'
        };
    }
    const candidate = record as Partial<BacktestDataset>;
    const datasetId = typeof candidate.id === 'string' && candidate.id !== '' ? candidate.id : 'unknown';
    const instrumentId = typeof candidate.instrument?.instrumentId === 'string' && candidate.instrument.instrumentId !== ''
        ? candidate.instrument.instrumentId
        : 'unknown';

    // Reuse the strict contract validator read-only. Its first failure
    // is recorded as one defect; the granular checks below still run
    // so the report names each defect class separately.
    try {
        validateBacktestDataset(dataset);
    } catch (error) {
        defects.push(defect(
            'contract-violation',
            'error',
            'Dataset fails the backtesting contract validation: '
                + (error instanceof Error ? error.message : 'unknown validation failure.'),
            { instrumentId }
        ));
    }

    const rawBars: unknown = candidate.bars;
    const bars = Array.isArray(rawBars) ? (rawBars as BacktestBarObservation[]) : undefined;
    if (bars === undefined) {
        defects.push(defect(
            'malformed-dataset',
            'error',
            'Dataset bars are not an array; no sessions could be checked and none were synthesized.',
            { instrumentId }
        ));
    } else if (bars.length === 0) {
        defects.push(defect(
            'empty-dataset',
            'error',
            'Dataset contains no bars; an empty dataset has no usable coverage.',
            { instrumentId }
        ));
    }

    // A non-object coverage value (notably `null`, which `typeof`
    // reports as `'object'`) is malformed data, not a missing window:
    // it is reported as a defect and treated as absent below, so no
    // later `coverage.startAt` read can throw on it.
    const coverage = isRecord(candidate.coverage) ? candidate.coverage : undefined;
    const coverageMalformed = candidate.coverage !== undefined && coverage === undefined;
    const rawExpected: unknown = coverage !== undefined ? coverage.expectedBarEndAt : undefined;
    const expectedRaw = Array.isArray(rawExpected) ? (rawExpected as string[]) : undefined;
    const expected: string[] = [];
    if (expectedRaw === undefined) {
        defects.push(defect(
            'invalid-expected-schedule',
            'error',
            'Dataset has no explicit expected bar schedule; completeness cannot be checked and no schedule was inferred.',
            { instrumentId }
        ));
    } else {
        for (let index = 0; index < expectedRaw.length; index += 1) {
            const timestamp = expectedRaw[index];
            if (!isCanonicalTimestamp(timestamp)) {
                defects.push(defect(
                    'invalid-expected-schedule',
                    'error',
                    `Expected session ${String(index)} is not a canonical UTC ISO-8601 timestamp.`,
                    { instrumentId }
                ));
                continue;
            }
            const previous = index > 0 ? expectedRaw[index - 1] : undefined;
            if (previous !== undefined && isCanonicalTimestamp(previous) && timestamp <= previous) {
                defects.push(defect(
                    'invalid-expected-schedule',
                    'error',
                    `Expected sessions must be strictly increasing; ${timestamp} does not follow ${previous}.`,
                    { instrumentId, expectedSessionEndAt: timestamp }
                ));
            }
            if (coverage !== undefined && isCanonicalTimestamp(coverage.startAt) && isCanonicalTimestamp(coverage.endAt)
                && (timestamp < coverage.startAt || timestamp > coverage.endAt)) {
                defects.push(defect(
                    'invalid-expected-schedule',
                    'error',
                    `Expected session ${timestamp} falls outside the dataset coverage window.`,
                    { instrumentId, expectedSessionEndAt: timestamp }
                ));
            }
            expected.push(timestamp);
        }
        if (expectedRaw.length === 0) {
            defects.push(defect(
                'invalid-expected-schedule',
                'error',
                'Expected bar schedule is empty; completeness cannot be checked and no schedule was inferred.',
                { instrumentId }
            ));
        }
        if (new Set(expectedRaw).size !== expectedRaw.length) {
            defects.push(defect(
                'invalid-expected-schedule',
                'error',
                'Expected bar schedule contains duplicate session ends.',
                { instrumentId }
            ));
        }
    }

    if (coverage !== undefined) {
        if (!isCanonicalTimestamp(coverage.startAt) || !isCanonicalTimestamp(coverage.endAt)) {
            defects.push(defect(
                'invalid-coverage-window',
                'error',
                'Dataset coverage startAt/endAt must be canonical UTC ISO-8601 timestamps.',
                { instrumentId }
            ));
        } else if (coverage.endAt <= coverage.startAt) {
            defects.push(defect(
                'invalid-coverage-window',
                'error',
                `Dataset coverage endAt (${coverage.endAt}) must be later than startAt (${coverage.startAt}).`,
                { instrumentId }
            ));
        }
        if (coverage.endAt > asOf) {
            defects.push(defect(
                'future-dated-data',
                'warning',
                `Dataset coverage ends at ${coverage.endAt}, after the reference time ${asOf}; coverage beyond the reference time is not yet observable.`,
                { instrumentId }
            ));
        }
        if (coverage.status !== 'complete') {
            defects.push(defect(
                'incomplete-coverage',
                'warning',
                `Dataset coverage status is '${coverage.status}', not 'complete'; the dataset does not claim full coverage of its window.`,
                { instrumentId }
            ));
        }
    } else {
        defects.push(defect(
            'invalid-coverage-window',
            'error',
            coverageMalformed
                ? 'Dataset coverage is not an object; no coverage window could be checked and none was inferred.'
                : 'Dataset has no coverage window.',
            { instrumentId }
        ));
    }

    if (typeof candidate.recordedAt === 'string' && isCanonicalTimestamp(candidate.recordedAt) && candidate.recordedAt > asOf) {
        defects.push(defect(
            'future-dated-data',
            'error',
            `Dataset recordedAt (${candidate.recordedAt}) is after the reference time ${asOf}; future-dated data is rejected, never accepted as current.`,
            { instrumentId }
        ));
    }

    const observedEndAt = new Set<string>();
    const duplicateSessions: string[] = [];
    const unexpectedSessions: string[] = [];
    const seenEndAtCounts = new Map<string, number>();
    const seenBarKeys = new Set<string>();
    const firstBarByEndAt = new Map<string, BacktestBarObservation>();
    const conflictingDuplicateSessions = new Set<string>();
    let previousStartAt: string | undefined;

    for (const rawBar of (bars ?? []) as readonly unknown[]) {
        // A non-object bar is defective data, not a reason to throw:
        // this function reports defects and never throws for defective
        // data (only a malformed options.asOf throws).
        const barCandidate: unknown = rawBar;
        if (barCandidate === null || typeof barCandidate !== 'object' || Array.isArray(barCandidate)) {
            defects.push(defect(
                'malformed-dataset',
                'error',
                'Dataset contains a bar that is not an object; it cannot be checked and no price or session was synthesized.',
                { instrumentId }
            ));
            continue;
        }
        const bar = rawBar as BacktestBarObservation;
        const barInstrumentId = typeof bar.instrumentId === 'string' ? bar.instrumentId : 'unknown';
        const barExtra = {
            instrumentId: barInstrumentId,
            ...(isCanonicalTimestamp(bar.startAt) ? { barStartAt: bar.startAt } : {}),
            ...(isCanonicalTimestamp(bar.endAt) ? { barEndAt: bar.endAt } : {})
        };

        if (isCanonicalTimestamp(bar.endAt)) {
            const count = (seenEndAtCounts.get(bar.endAt) ?? 0) + 1;
            seenEndAtCounts.set(bar.endAt, count);
            if (count === 2) {
                duplicateSessions.push(bar.endAt);
                defects.push(defect(
                    'duplicate-session',
                    'error',
                    `Session ending ${bar.endAt} is observed more than once; duplicates are reported, never deduplicated by choosing first or last.`,
                    { ...barExtra, expectedSessionEndAt: bar.endAt }
                ));
            }
            // A third or later repeat of the same session adds no
            // further defect: one defect per duplicated session.
            // A repeat whose values differ from the first observation
            // of the session is additionally a conflicting duplicate:
            // no repeat can be chosen as the true value without
            // guessing, so the conflict is reported, never resolved.
            const firstBar = firstBarByEndAt.get(bar.endAt);
            if (firstBar === undefined) {
                firstBarByEndAt.set(bar.endAt, bar);
            } else if (count >= 2 && !conflictingDuplicateSessions.has(bar.endAt)
                && (bar.open !== firstBar.open || bar.high !== firstBar.high || bar.low !== firstBar.low
                    || bar.close !== firstBar.close || bar.volume !== firstBar.volume
                    || bar.adjustmentBasis !== firstBar.adjustmentBasis || bar.currency !== firstBar.currency
                    || bar.instrumentId !== firstBar.instrumentId || bar.startAt !== firstBar.startAt)) {
                conflictingDuplicateSessions.add(bar.endAt);
                defects.push(defect(
                    'conflicting-duplicate',
                    'error',
                    `Session ending ${bar.endAt} is observed more than once with differing values (first close ${String(firstBar.close)}, repeat close ${String(bar.close)}); conflicting duplicates have no principled winner and are reported, never resolved by choosing first or last.`,
                    { ...barExtra, expectedSessionEndAt: bar.endAt }
                ));
            }
            observedEndAt.add(bar.endAt);
            if (expected.length > 0 && !expected.includes(bar.endAt)) {
                unexpectedSessions.push(bar.endAt);
                defects.push(defect(
                    'unexpected-session',
                    'error',
                    `Observed bar ending ${bar.endAt} is not on the expected session schedule; it was not relabelled to fit the schedule.`,
                    barExtra
                ));
            }
        }

        const barKey = JSON.stringify([bar.instrumentId, bar.interval, bar.startAt]);
        if (seenBarKeys.has(barKey)) {
            defects.push(defect(
                'duplicate-session',
                'error',
                `Duplicate instrument/interval/bar-start observation for ${bar.instrumentId} starting ${bar.startAt}; duplicates are reported, never silently deduplicated.`,
                barExtra
            ));
        }
        seenBarKeys.add(barKey);

        if (previousStartAt !== undefined && isCanonicalTimestamp(bar.startAt) && bar.startAt <= previousStartAt) {
            defects.push(defect(
                'unsorted-bars',
                'error',
                `Bars must be strictly ordered by startAt; bar starting ${bar.startAt} does not follow ${previousStartAt}.`,
                barExtra
            ));
        }
        if (isCanonicalTimestamp(bar.startAt)) {
            previousStartAt = bar.startAt;
        }

        // OHLC relationships (DATA-004): every price positive and
        // finite, high >= each of open/close/low, low <= each of
        // open/close/high, high >= low.
        const prices: ReadonlyArray<readonly [string, number]> = [
            ['open', bar.open], ['high', bar.high], ['low', bar.low], ['close', bar.close]
        ];
        let priceInvalid = false;
        for (const [name, value] of prices) {
            if (!Number.isFinite(value) || value <= 0) {
                defects.push(defect(
                    'invalid-ohlc',
                    'error',
                    `Bar ${name} must be a positive finite price; got ${String(value)}.`,
                    barExtra
                ));
                priceInvalid = true;
            }
        }
        if (!priceInvalid) {
            if (bar.high < Math.max(bar.open, bar.close, bar.low)
                || bar.low > Math.min(bar.open, bar.close, bar.high)
                || bar.high < bar.low) {
                defects.push(defect(
                    'invalid-ohlc',
                    'error',
                    `Bar OHLC values are impossible: open ${String(bar.open)}, high ${String(bar.high)}, low ${String(bar.low)}, close ${String(bar.close)} (high must be >= open/close/low and low <= open/close/high).`,
                    barExtra
                ));
            }
        }
        if (isCanonicalTimestamp(bar.startAt) && isCanonicalTimestamp(bar.endAt) && bar.endAt <= bar.startAt) {
            defects.push(defect(
                'invalid-bar-window',
                'error',
                `Bar endAt (${bar.endAt}) must be later than startAt (${bar.startAt}).`,
                barExtra
            ));
        }
        if (bar.volume !== undefined && (!Number.isFinite(bar.volume) || bar.volume < 0)) {
            defects.push(defect(
                'invalid-volume',
                'error',
                `Bar volume must be a non-negative finite number when supplied; got ${String(bar.volume)}.`,
                barExtra
            ));
        }

        // Instrument / currency / interval / adjustment / timezone
        // mismatch: every bar must match its dataset. A non-object
        // instrument (notably `null`) is defective data, not a match
        // target: the contract-violation defect above already reports
        // it, and the mismatch checks are skipped rather than throwing
        // on a property read of `null`.
        if (isRecord(candidate.instrument)) {
            if (bar.instrumentId !== candidate.instrument.instrumentId) {
                defects.push(defect(
                    'instrument-mismatch',
                    'error',
                    `Bar instrument ${bar.instrumentId} does not match dataset instrument ${candidate.instrument.instrumentId}; bars from another instrument are never merged into this dataset.`,
                    barExtra
                ));
            }
            if (bar.currency !== candidate.instrument.currency) {
                defects.push(defect(
                    'currency-mismatch',
                    'error',
                    `Bar currency ${bar.currency} does not match dataset instrument currency ${candidate.instrument.currency}; mixed currencies are never converted or relabelled.`,
                    barExtra
                ));
            }
        }
        if (candidate.interval !== undefined && bar.interval !== candidate.interval) {
            defects.push(defect(
                'interval-mismatch',
                'error',
                `Bar interval ${bar.interval} does not match dataset interval ${candidate.interval}.`,
                barExtra
            ));
        }
        if (candidate.adjustmentBasis !== undefined && bar.adjustmentBasis !== candidate.adjustmentBasis) {
            defects.push(defect(
                'adjustment-basis-mismatch',
                'error',
                `Bar adjustment basis ${bar.adjustmentBasis} does not match dataset adjustment basis ${candidate.adjustmentBasis}.`,
                barExtra
            ));
        }
        if (candidate.marketTimeZone !== undefined && bar.marketTimeZone !== candidate.marketTimeZone) {
            defects.push(defect(
                'timezone-mismatch',
                'error',
                `Bar market timezone ${bar.marketTimeZone} does not match dataset timezone ${candidate.marketTimeZone}.`,
                barExtra
            ));
        }

        // Future-dated observations: any bar timestamp after the
        // reference time is future-dated data, never current data.
        for (const [label, value] of [
            ['startAt', bar.startAt], ['endAt', bar.endAt],
            ['availableAt', bar.availableAt], ['recordedAt', bar.recordedAt]
        ] as const) {
            if (value !== undefined && isCanonicalTimestamp(value) && value > asOf) {
                defects.push(defect(
                    'future-dated-data',
                    'error',
                    `Bar ${label} (${value}) is after the reference time ${asOf}; future-dated observations are reported, never treated as known.`,
                    barExtra
                ));
            }
        }

        // Coverage: bars outside the declared window.
        if (coverage !== undefined && isCanonicalTimestamp(bar.endAt)
            && isCanonicalTimestamp(coverage.startAt) && isCanonicalTimestamp(coverage.endAt)
            && (bar.endAt < coverage.startAt || bar.endAt > coverage.endAt)) {
            defects.push(defect(
                'bar-outside-coverage',
                'error',
                `Bar ending ${bar.endAt} is outside dataset coverage ${coverage.startAt} to ${coverage.endAt}.`,
                barExtra
            ));
        }

        // Point-in-time availability: never substituted. A missing
        // availableAt is an error for per-observation datasets and a
        // warning otherwise; availability before the bar ends, or a
        // recording before availability, is always an error.
        if (bar.availableAt === undefined) {
            const severity: MarketDataDefectSeverity = candidate.source?.pointInTimeStatus === 'per-observation' ? 'error' : 'warning';
            defects.push(defect(
                'missing-availability',
                severity,
                'Bar has no availableAt timestamp; availability is retained as unknown and never substituted with bar end, retrieval or import time.',
                barExtra
            ));
        } else if (isCanonicalTimestamp(bar.availableAt) && isCanonicalTimestamp(bar.endAt) && bar.availableAt < bar.endAt) {
            defects.push(defect(
                'availability-before-bar-end',
                'error',
                `Bar availableAt (${bar.availableAt}) precedes the completed bar end (${bar.endAt}); availability cannot precede the bar it describes.`,
                barExtra
            ));
        }
        if (bar.availableAt !== undefined && isCanonicalTimestamp(bar.availableAt)
            && isCanonicalTimestamp(bar.recordedAt) && bar.availableAt > bar.recordedAt) {
            defects.push(defect(
                'recorded-before-available',
                'error',
                `Bar recordedAt (${bar.recordedAt}) precedes its evidenced availableAt (${bar.availableAt}); a bar cannot be imported before it was knowable.`,
                barExtra
            ));
        }
        if (isCanonicalTimestamp(bar.recordedAt) && isCanonicalTimestamp(candidate.recordedAt)
            && bar.recordedAt > candidate.recordedAt) {
            defects.push(defect(
                'recorded-after-dataset',
                'error',
                `Bar recordedAt (${bar.recordedAt}) is after its containing dataset recordedAt (${candidate.recordedAt}).`,
                barExtra
            ));
        }
    }

    // Missing sessions: expected ends with no observed bar. The
    // schedule is the authority; nothing is inferred to fill them.
    const missingSessions = expected.filter((timestamp) => !observedEndAt.has(timestamp));
    const missingSeverity: MarketDataDefectSeverity = coverage?.status === 'complete' ? 'error' : 'warning';
    for (const timestamp of missingSessions) {
        defects.push(defect(
            'missing-session',
            missingSeverity,
            `Expected session ending ${timestamp} has no observed bar; the gap is reported with this reason and no price or session was synthesized to fill it.`,
            { instrumentId, expectedSessionEndAt: timestamp }
        ));
    }
    if (coverage?.status === 'complete' && bars !== undefined && expected.length > 0 && bars.length !== expected.length) {
        defects.push(defect(
            'incomplete-coverage',
            'error',
            `Dataset claims complete coverage but observes ${String(bars.length)} bar(s) for ${String(expected.length)} expected session(s); ${String(missingSessions.length)} session(s) are missing and ${String(unexpectedSessions.length)} unexpected.`,
            { instrumentId }
        ));
    }

    // Adjustment cross-check against supplied corporate-action
    // evidence (see the module header): an in-window split against
    // unadjusted prices is ambiguous, and an event already reflected
    // in adjusted prices is double counting. Without supplied
    // evidence no adjustment claim is checked.
    if (options?.corporateActions !== undefined) {
        if (!Array.isArray(options.corporateActions)) {
            throw new RangeError('Market-data validation corporateActions must be an array when supplied.');
        }
        for (const conflict of findDatasetAdjustmentConflicts([dataset], options.corporateActions)) {
            if (conflict.kind === 'unadjusted-split') {
                defects.push(defect(
                    'adjustment-ambiguity',
                    'error',
                    `Dataset ${conflict.datasetId} uses unadjusted prices and a split event for ${conflict.instrumentId} (event ${conflict.eventId}, effective ${conflict.effectiveAt}) falls inside its coverage; prices before and after the split are not comparable and no restatement is applied, so the series cannot be read as one continuous price history.`,
                    { instrumentId: conflict.instrumentId, effectiveAt: conflict.effectiveAt }
                ));
            } else {
                const basis = conflict.kind === 'split-adjusted-split' ? 'split-adjusted' : 'total-return-adjusted';
                defects.push(defect(
                    'double-counting',
                    'error',
                    `Dataset ${conflict.datasetId} uses ${basis} prices and a ${conflict.eventType} event for ${conflict.instrumentId} (event ${conflict.eventId}, effective ${conflict.effectiveAt}) is supplied separately for the same window; the same action represented in adjusted prices and as an event is rejected as double counting (CORP-005).`,
                    { instrumentId: conflict.instrumentId, effectiveAt: conflict.effectiveAt }
                ));
            }
        }
    }

    // Calendar cross-check against a supplied trading calendar. The
    // calendar's explicit schedule is the authority for which sessions
    // exist; a dataset schedule that disagrees with it is reported,
    // never relabelled to fit, and the calendar never supplies a
    // session the dataset lacks.
    if (options?.calendar !== undefined) {
        const calendar: unknown = options.calendar;
        if (calendar === null || typeof calendar !== 'object') {
            throw new RangeError('Market-data validation calendar must be an object when supplied.');
        }
        const calendarRecord = calendar as Partial<BacktestTradingCalendar>;
        const calendarExpectedRaw: unknown = calendarRecord.coverage?.expectedBarEndAt;
        const calendarExpected: string[] = [];
        let calendarScheduleUsable = true;
        if (!Array.isArray(calendarExpectedRaw) || calendarExpectedRaw.length === 0) {
            calendarScheduleUsable = false;
            defects.push(defect(
                'calendar-mismatch',
                'error',
                'Supplied trading calendar has no explicit expected bar schedule; the dataset schedule cannot be cross-checked and no schedule was inferred.',
                { instrumentId }
            ));
        } else {
            for (let index = 0; index < calendarExpectedRaw.length; index += 1) {
                const timestamp = calendarExpectedRaw[index] as string;
                if (!isCanonicalTimestamp(timestamp)) {
                    calendarScheduleUsable = false;
                    defects.push(defect(
                        'calendar-mismatch',
                        'error',
                        `Trading calendar expected session ${String(index)} is not a canonical UTC ISO-8601 timestamp.`,
                        { instrumentId }
                    ));
                    continue;
                }
                const previous = index > 0 ? (calendarExpectedRaw[index - 1] as string) : undefined;
                if (previous !== undefined && isCanonicalTimestamp(previous) && timestamp <= previous) {
                    calendarScheduleUsable = false;
                    defects.push(defect(
                        'calendar-mismatch',
                        'error',
                        `Trading calendar expected sessions must be strictly increasing; ${timestamp} does not follow ${previous}.`,
                        { instrumentId, expectedSessionEndAt: timestamp }
                    ));
                }
                calendarExpected.push(timestamp);
            }
        }
        if (calendarRecord.interval !== undefined && candidate.interval !== undefined
            && calendarRecord.interval !== candidate.interval) {
            defects.push(defect(
                'calendar-mismatch',
                'error',
                `Trading calendar interval ${calendarRecord.interval} does not match dataset interval ${candidate.interval}.`,
                { instrumentId }
            ));
        }
        if (calendarRecord.marketTimeZone !== undefined && candidate.marketTimeZone !== undefined
            && calendarRecord.marketTimeZone !== candidate.marketTimeZone) {
            defects.push(defect(
                'calendar-mismatch',
                'error',
                `Trading calendar market timezone ${calendarRecord.marketTimeZone} does not match dataset timezone ${candidate.marketTimeZone}.`,
                { instrumentId }
            ));
        }
        if (typeof calendarRecord.exchange === 'string' && typeof candidate.instrument?.exchange === 'string'
            && calendarRecord.exchange !== candidate.instrument.exchange) {
            defects.push(defect(
                'calendar-mismatch',
                'error',
                `Trading calendar exchange ${calendarRecord.exchange} does not match dataset instrument exchange ${candidate.instrument.exchange}.`,
                { instrumentId }
            ));
        }
        if (calendarScheduleUsable) {
            const calendarSet = new Set(calendarExpected);
            for (const timestamp of expected) {
                if (!calendarSet.has(timestamp)) {
                    defects.push(defect(
                        'calendar-mismatch',
                        'error',
                        `Expected session ending ${timestamp} is on the dataset schedule but not on the supplied trading calendar; the session was not relabelled to fit the calendar.`,
                        { instrumentId, expectedSessionEndAt: timestamp }
                    ));
                }
            }
            if (coverage !== undefined && isCanonicalTimestamp(coverage.startAt) && isCanonicalTimestamp(coverage.endAt)) {
                const expectedSet = new Set(expected);
                for (const timestamp of calendarExpected) {
                    if (timestamp >= coverage.startAt && timestamp <= coverage.endAt && !expectedSet.has(timestamp)) {
                        defects.push(defect(
                            'calendar-mismatch',
                            'error',
                            `Trading calendar session ending ${timestamp} falls inside the dataset coverage window but is not on the dataset schedule; the calendar never supplies a session the dataset lacks.`,
                            { instrumentId, expectedSessionEndAt: timestamp }
                        ));
                    }
                }
            }
        }
    }

    const errorCount = defects.filter((item) => item.severity === 'error').length;
    const warningCount = defects.length - errorCount;
    return {
        datasetId,
        instrumentId,
        valid: errorCount === 0,
        checkedAt: asOf,
        expectedSessionCount: expected.length,
        observedSessionCount: observedEndAt.size,
        missingSessions,
        duplicateSessions,
        unexpectedSessions,
        defects,
        summary: `Dataset ${datasetId}: ${String(expected.length)} expected session(s), ${String(observedEndAt.size)} observed, `
            + `${String(missingSessions.length)} missing, ${String(duplicateSessions.length)} duplicated, `
            + `${String(errorCount)} error(s), ${String(warningCount)} warning(s). `
            + 'No prices or sessions were synthesized.'
    };
}

/**
 * Cross-dataset consistency for a set of datasets that are to be used
 * together (for example the datasets selected for one run). Mixed
 * currency, interval, market timezone or adjustment basis across the
 * set, and duplicate dataset ids, are reported — never reconciled by
 * conversion or relabelling. This is a reporting check only; it does
 * not merge, fill or alter any dataset.
 */
export function validateDatasetSetConsistency(
    datasets: readonly BacktestDataset[]
): CrossDatasetValidationReport {
    const defects: MarketDataDefect[] = [];
    const rawDatasets: unknown = datasets;
    if (!Array.isArray(rawDatasets)) {
        return {
            valid: false,
            defects: [defect('malformed-dataset', 'error', 'Dataset set is not an array.')],
            summary: 'Dataset set is malformed (1 error). No prices or sessions were synthesized.'
        };
    }
    const ids = new Set<string>();
    const wellFormed: BacktestDataset[] = [];
    for (const dataset of datasets) {
        // A malformed set entry is reported and skipped, never a throw:
        // callers pass untrusted import data and this is a reporting check.
        const rawDataset: unknown = dataset;
        if (rawDataset === null || typeof rawDataset !== 'object' || Array.isArray(rawDataset)) {
            defects.push(defect(
                'malformed-dataset',
                'error',
                'Dataset set contains an entry that is not an object; it was not checked and nothing was merged.',
            ));
            continue;
        }
        const candidate = rawDataset as Partial<BacktestDataset>;
        if (typeof candidate.id !== 'string' || candidate.id === '') {
            defects.push(defect(
                'malformed-dataset',
                'error',
                'Dataset set contains an entry without a non-empty string id; it was not checked and nothing was merged.',
            ));
            continue;
        }
        if (
            candidate.instrument === undefined
            || !isRecord(candidate.instrument)
        ) {
            defects.push(defect(
                'malformed-dataset',
                'error',
                `Dataset ${candidate.id} has no instrument; it was not checked and nothing was merged.`,
            ));
            continue;
        }
        if (ids.has(candidate.id)) {
            defects.push(defect(
                'cross-dataset-mismatch',
                'error',
                `Duplicate dataset id ${candidate.id} in the set; dataset identity must be unique.`,
                { instrumentId: candidate.instrument.instrumentId }
            ));
        }
        ids.add(candidate.id);
        wellFormed.push(dataset);
    }
    const first = wellFormed[0];
    if (first !== undefined) {
        for (const dataset of wellFormed.slice(1)) {
            if (dataset.instrument.currency !== first.instrument.currency) {
                defects.push(defect(
                    'currency-mismatch',
                    'error',
                    `Dataset ${dataset.id} uses currency ${dataset.instrument.currency} but dataset ${first.id} uses ${first.instrument.currency}; mixed currencies are never converted.`,
                    { instrumentId: dataset.instrument.instrumentId }
                ));
            }
            if (dataset.interval !== first.interval) {
                defects.push(defect(
                    'cross-dataset-mismatch',
                    'error',
                    `Dataset ${dataset.id} uses interval ${dataset.interval} but dataset ${first.id} uses ${first.interval}; mixed intervals are never reconciled.`,
                    { instrumentId: dataset.instrument.instrumentId }
                ));
            }
            if (dataset.marketTimeZone !== first.marketTimeZone) {
                defects.push(defect(
                    'cross-dataset-mismatch',
                    'error',
                    `Dataset ${dataset.id} uses market timezone ${dataset.marketTimeZone} but dataset ${first.id} uses ${first.marketTimeZone}.`,
                    { instrumentId: dataset.instrument.instrumentId }
                ));
            }
            if (dataset.adjustmentBasis !== first.adjustmentBasis) {
                defects.push(defect(
                    'cross-dataset-mismatch',
                    'error',
                    `Dataset ${dataset.id} uses adjustment basis ${dataset.adjustmentBasis} but dataset ${first.id} uses ${first.adjustmentBasis}.`,
                    { instrumentId: dataset.instrument.instrumentId }
                ));
            }
        }
    }
    const errorCount = defects.filter((item) => item.severity === 'error').length;
    return {
        valid: errorCount === 0,
        defects,
        summary: `Dataset set of ${String(datasets.length)} dataset(s): ${String(errorCount)} error(s). No prices or sessions were synthesized.`
    };
}
