/**
 * Persisted FIRE simulation runs (Wave C slice 2).
 *
 * A run is the owner's explicit assumptions plus the deterministic
 * result summary those assumptions produce. Parsing re-runs the
 * canonical simulator and refuses a stored summary that does not
 * match, so a tampered or stale-engine record can never render as
 * FIRE progress in the monthly report. No return, inflation,
 * withdrawal or contribution assumption has a default here: every
 * field must be present exactly as the owner supplied it.
 *
 * The collection is optional in the schema-v16 workspace payload
 * (`fireSimulationRecords`): absent in older backups (restore
 * preserves existing runs), present is strict-validated.
 */
import { simulateFireLifecycle } from './calculators-runtime/FireSimulator.js';
import { readStoredJson } from './workspace-snapshot.js';
import { noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

export const FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE = 'pfo-os.fire-simulation-records.v1';
export const FIRE_SIMULATION_RECORDS_VERSION = 1;
/**
 * A persisted run supports the monthly report only while its
 * valuation (as-of) date is within this many days before the
 * report valuation date — the same 45-day staleness horizon the
 * monthly report already applies to the valuation snapshot.
 * Older (or future-dated) runs are disclosed unavailable, never
 * shown as current progress. This 45-day threshold is the existing
 * implemented policy; the owner ruling on it is still pending
 * (AUDIT-01 OD-04), so it is disclosed wherever it bites and is not
 * changed by disclosure work.
 */
export const FIRE_RUN_MAX_AGE_DAYS = 45;
const MAX_RUNS = 1000;

const INPUT_KEYS = [
    'asOfDate', 'currentAgeYears', 'investableAssetsPaise', 'illiquidAssetsPaise',
    'liabilitiesPaise', 'monthlyContributionPaise', 'annualContributionGrowthRate',
    'expectedAnnualReturn', 'annualInflationRate', 'monthlyExpensesTodayPaise',
    'withdrawalRate', 'targetAgeYears', 'lifeExpectancyAgeYears', 'events',
];
const EVENT_KEYS = ['id', 'label', 'kind', 'startMonth', 'amountPaise', 'durationMonths'];
const RESULT_KEYS = [
    'netWorthPaise', 'investableAssetsPaise', 'liabilitiesPaise', 'openingBalancePaise',
    'targetCorpusTodayPaise', 'monthsToFinancialIndependence', 'financialIndependenceDate',
    'financialIndependenceAgeYears', 'reachedByTargetAge', 'balanceAtTargetAgePaise',
    'targetCorpusAtTargetAgePaise', 'depletionAgeYears', 'balanceAtLifeExpectancyPaise',
    'totalContributionsPaise', 'totalWithdrawalsPaise', 'truncated', 'warnings', 'disclaimer',
];
const RUN_KEYS = ['id', 'recordedAt', 'input', 'result'];

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}
function requireText(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function parseInput(value, label) {
    if (!isRecord(value)) throw new RangeError(`${label} input must be an object.`);
    rejectUnknownKeys(value, INPUT_KEYS, `${label} input`);
    for (const key of INPUT_KEYS) {
        if (!(key in value)) {
            throw new RangeError(
                `${label} input is missing '${key}'; FIRE assumptions are never defaulted or prefilled.`,
            );
        }
    }
    if (!Array.isArray(value.events)) {
        throw new RangeError(`${label} input events must be a list.`);
    }
    const events = value.events.map((event, index) => {
        const eventLabel = `${label} event ${index}`;
        if (!isRecord(event)) throw new RangeError(`${eventLabel} must be an object.`);
        rejectUnknownKeys(event, EVENT_KEYS, eventLabel);
        return {
            id: requireText(event.id, `${eventLabel} id`),
            label: requireText(event.label, `${eventLabel} label`),
            kind: requireText(event.kind, `${eventLabel} kind`),
            startMonth: event.startMonth,
            amountPaise: event.amountPaise,
            ...(event.durationMonths === undefined
                ? {}
                : { durationMonths: event.durationMonths }),
        };
    });
    const input = { ...value, events };
    // The canonical simulator validates every assumption bound
    // (ages, paise, rates, event kinds) fail-closed.
    const result = simulateFireLifecycle(input);
    return { input, result };
}

function summarizeResult(result) {
    const summary = {};
    for (const key of RESULT_KEYS) summary[key] = result[key];
    summary.warnings = [...result.warnings];
    return summary;
}

function parseRun(value, index) {
    const label = `FIRE simulation run ${index}`;
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    rejectUnknownKeys(value, RUN_KEYS, label);
    const id = requireText(value.id, `${label} id`);
    const recordedAt = requireText(value.recordedAt, `${label} recordedAt`);
    if (new Date(recordedAt).toISOString() !== recordedAt) {
        throw new RangeError(`${label} recordedAt must be a canonical ISO-8601 timestamp.`);
    }
    const { input, result } = parseInput(value.input, label);
    if (!isRecord(value.result)) throw new RangeError(`${label} result must be an object.`);
    rejectUnknownKeys(value.result, RESULT_KEYS, `${label} result`);
    const expected = summarizeResult(result);
    if (JSON.stringify(value.result) !== JSON.stringify(expected)) {
        throw new RangeError(
            `${label} result does not match its persisted assumptions; refusing a tampered or stale-engine FIRE run.`,
        );
    }
    return { id, recordedAt, input, result: expected };
}

export function emptyFireSimulationRecords() {
    return { version: FIRE_SIMULATION_RECORDS_VERSION, runs: [] };
}

export function parseFireSimulationRecords(value) {
    if (!isRecord(value)) throw new RangeError('FIRE simulation records must be an object.');
    rejectUnknownKeys(value, ['version', 'runs'], 'FIRE simulation records');
    if (value.version !== FIRE_SIMULATION_RECORDS_VERSION) {
        throw new RangeError(
            `FIRE simulation records version must be ${FIRE_SIMULATION_RECORDS_VERSION}; received ${value.version}.`,
        );
    }
    if (!Array.isArray(value.runs)) {
        throw new RangeError('FIRE simulation records runs must be a list.');
    }
    if (value.runs.length > MAX_RUNS) {
        throw new RangeError(`FIRE simulation records carry more than ${MAX_RUNS} runs; refusing an unbounded collection.`);
    }
    const runs = value.runs.map(parseRun);
    const ids = new Set();
    for (const run of runs) {
        if (ids.has(run.id)) {
            throw new RangeError(`FIRE simulation records contain duplicate id '${run.id}'.`);
        }
        ids.add(run.id);
    }
    return { version: FIRE_SIMULATION_RECORDS_VERSION, runs };
}

export function serializeFireSimulationRecords(records) {
    return JSON.stringify(parseFireSimulationRecords(records));
}

/** Absent storage reads as empty; corrupt storage throws (never silently dropped). */
export function readFireSimulationRecords(storage) {
    if (storage.getItem(FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE) === null) {
        return emptyFireSimulationRecords();
    }
    return parseFireSimulationRecords(
        readStoredJson(storage, FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE));
}

/**
 * Append one run built from the exact input/result the simulator
 * just produced. Re-running with identical assumptions on the same
 * as-of date is idempotent: the existing latest run is returned
 * instead of appending a duplicate.
 */
export function appendFireSimulationRun(storage, { input, result, recordedAt, id }) {
    // Wave N1: fresh-read append; baseline at the read, guarded write.
    noteCollectionBaseline(storage, FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE);
    const records = readFireSimulationRecords(storage);
    const latest = records.runs.at(-1) ?? null;
    if (latest !== null
        && JSON.stringify(latest.input) === JSON.stringify({ ...input, events: input.events ?? [] })) {
        return { records, run: latest, appended: false };
    }
    const run = {
        id: id ?? `fire-${globalThis.crypto?.randomUUID?.() ?? `${recordedAt}-${records.runs.length + 1}`}`,
        recordedAt,
        input: { ...input, events: input.events ?? [] },
        result: summarizeResult(result),
    };
    const next = parseFireSimulationRecords({
        version: FIRE_SIMULATION_RECORDS_VERSION,
        runs: [...records.runs, run],
    });
    writeCollectionGuarded(storage,
        FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE,
        serializeFireSimulationRecords(next), 'FIRE simulation records');
    return { records: next, run: next.runs.at(-1), appended: true };
}

/**
 * Latest persisted run usable for a report valued at
 * `valuationDate` (Date or ISO string), or the reason it is not:
 * absent, future-dated relative to the valuation, or stale
 * (as-of more than FIRE_RUN_MAX_AGE_DAYS before the valuation).
 */
export function latestUsableFireRun(records, valuationDate) {
    const parsed = parseFireSimulationRecords(records);
    const run = parsed.runs.at(-1) ?? null;
    if (run === null) {
        return {
            run: null,
            unavailableReason: 'No FIRE simulation run has been saved yet. '
                + 'Run the FIRE simulator with your own return and inflation assumptions — none are assumed for you.',
        };
    }
    const valuationMs = valuationDate instanceof Date
        ? valuationDate.getTime()
        : Date.parse(valuationDate);
    if (!Number.isFinite(valuationMs)) {
        return { run: null, unavailableReason: 'The report valuation date is invalid, so FIRE progress is unavailable.' };
    }
    const asOfMs = Date.parse(`${run.input.asOfDate}T00:00:00.000Z`);
    const ageDays = Math.floor((valuationMs - asOfMs) / (24 * 60 * 60 * 1000));
    if (ageDays < 0) {
        return {
            run: null,
            unavailableReason: `The latest saved FIRE run is dated ${run.input.asOfDate}, after the report `
                + 'valuation date, so it is not used for this report.',
        };
    }
    if (ageDays > FIRE_RUN_MAX_AGE_DAYS) {
        return {
            run: null,
            unavailableReason: `The latest saved FIRE run is stale: valued ${run.input.asOfDate}, `
                + `${ageDays} days before the report valuation date (existing limit ${FIRE_RUN_MAX_AGE_DAYS} days; `
                + 'threshold pending owner ruling). '
                + 'Re-run the FIRE simulator with current figures and your own assumptions.',
        };
    }
    return { run, unavailableReason: null };
}
