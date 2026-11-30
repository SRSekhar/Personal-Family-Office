import { Currency } from '@pfo/models';
import type { BacktestDataset, IsoTimestamp } from './contracts.js';

/**
 * Instrument-master registry (IPM-08 historical-data quality).
 *
 * The registry is the single place a backtest run can resolve an
 * instrument's identity: its exchange, currency, name and the
 * caller-supplied lot/tick references the quantity policies consume.
 * It is a pure, in-memory, deterministic lookup built once from
 * caller-supplied entries — there is no provider, no file, no network
 * and no database behind it, and it never invents a market fact.
 *
 * Scope of this release (matching the run validator): NSE instruments
 * in INR only. An entry for any other exchange or currency is rejected
 * fail-closed, with the scope stated in the error — the registry does
 * not silently carry instruments the engine cannot run.
 *
 * Lot and tick sizes are references supplied by the caller ONLY. No
 * NSE lot size or tick size is hardcoded or assumed anywhere in this
 * module: an entry may omit `lotSize` / `tickSizeMinorUnits`, and
 * `resolveQuantityReferences()` then reports that reference as missing
 * rather than defaulting it. A missing reference is never a zero, a
 * one, or an exchange-wide guess. The registry supplies references
 * only — it never supplies a quantity *policy* (reject vs round-down,
 * reject vs round-to-nearest-tick): choosing a policy is the caller's
 * decision, and no policy value is defaulted here.
 *
 * Provenance: every entry carries `sourceEvidenceId` (what evidence
 * this entry came from) and `recordedAt` (when PFO recorded it). An
 * entry without provenance is rejected. Entries are immutable once
 * registered: `createInstrumentMaster()` copies and sorts them by
 * instrument id, so lookups are independent of the caller's input
 * order, and there is no update/delete API — a correction is a new
 * registry built from corrected entries.
 */

/** One instrument's identity, scope and caller-supplied lot/tick references. */
export interface InstrumentMasterEntry {
    readonly instrumentId: string;
    readonly name: string;
    readonly symbol?: string;
    readonly isin?: string;
    /** Exchange the instrument trades on; this release accepts NSE only. */
    readonly exchange: string;
    /** Currency the instrument is priced in; this release accepts INR only. */
    readonly currency: Currency;
    /** Shares per lot, supplied by the caller only. Absent means no lot reference is evidenced. */
    readonly lotSize?: number;
    /** Tick size in minor units (paise), supplied by the caller only. Absent means no tick reference is evidenced. */
    readonly tickSizeMinorUnits?: number;
    /** Provenance: the evidence this entry came from. */
    readonly sourceEvidenceId: string;
    /** Provenance: free-text source name (for example the register or file the entry was taken from). */
    readonly sourceName?: string;
    /** When PFO recorded this entry. */
    readonly recordedAt: IsoTimestamp;
}

export interface InstrumentMaster {
    readonly size: number;
    /** Instrument ids in deterministic (sorted) order. */
    readonly instrumentIds: readonly string[];
    has(instrumentId: string): boolean;
    get(instrumentId: string): InstrumentMasterEntry | undefined;
    entries(): readonly InstrumentMasterEntry[];
}

/** Lot/tick references for one instrument; a missing reference is reported, never defaulted. */
export interface InstrumentQuantityReferences {
    readonly instrumentId: string;
    readonly lotSize: number | undefined;
    readonly tickSizeMinorUnits: number | undefined;
    readonly missing: ReadonlyArray<'lotSize' | 'tickSizeMinorUnits'>;
}

/** Result of checking one dataset's instrument against the registry. */
export interface DatasetInstrumentCheck {
    readonly instrumentId: string;
    /** False when the dataset's instrument is not in the registry at all. */
    readonly known: boolean;
    /** Every mismatch found; empty when the dataset instrument matches the registry entry. */
    readonly mismatches: readonly string[];
}

const ENTRY_FIELDS = [
    'instrumentId',
    'name',
    'symbol',
    'isin',
    'exchange',
    'currency',
    'lotSize',
    'tickSizeMinorUnits',
    'sourceEvidenceId',
    'sourceName',
    'recordedAt'
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(record: Record<string, unknown>, label: string): void {
    for (const key of Object.keys(record)) {
        if (!(ENTRY_FIELDS as readonly string[]).includes(key)) {
            throw new RangeError(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}

function requireText(record: Record<string, unknown>, key: string, label: string): string {
    const value: unknown = record[key];
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} ${key} must be a non-empty string.`);
    }
    return value;
}

function optionalText(record: Record<string, unknown>, key: string, label: string): string | undefined {
    const value: unknown = record[key];
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} ${key} must be a non-empty string when supplied.`);
    }
    return value;
}

function optionalPositiveInteger(record: Record<string, unknown>, key: string, label: string): number | undefined {
    const value: unknown = record[key];
    if (value === undefined) {
        return undefined;
    }
    if (!Number.isSafeInteger(value) || (value as number) <= 0) {
        throw new RangeError(`${label} ${key} must be a positive safe integer when supplied; it is a caller-supplied market reference and is never defaulted.`);
    }
    return value as number;
}

/**
 * Validates one instrument-master entry fail-closed. Throws
 * `RangeError` on any malformed field, any unknown field, a
 * non-NSE exchange, a non-INR currency, or a non-positive lot/tick
 * reference. No ISIN format is enforced: no ISIN checksum or format
 * rule is evidenced in this repository, so inventing one would be a
 * fabricated validation.
 */
export function validateInstrumentMasterEntry(entry: unknown): asserts entry is InstrumentMasterEntry {
    if (!isRecord(entry)) {
        throw new RangeError('Instrument-master entry must be an object.');
    }
    rejectUnknownKeys(entry, 'Instrument-master entry');
    const instrumentId = requireText(entry, 'instrumentId', 'Instrument-master entry');
    requireText(entry, 'name', 'Instrument-master entry');
    optionalText(entry, 'symbol', 'Instrument-master entry');
    optionalText(entry, 'isin', 'Instrument-master entry');
    const exchange = requireText(entry, 'exchange', 'Instrument-master entry');
    if (exchange !== 'NSE') {
        throw new RangeError(
            `Instrument-master entry ${instrumentId} uses exchange '${exchange}'; this release accepts NSE instruments only.`
        );
    }
    const currency: unknown = entry['currency'];
    if (currency !== Currency.INR) {
        throw new RangeError(
            `Instrument-master entry ${instrumentId} uses currency '${String(currency)}'; this release accepts INR instruments only.`
        );
    }
    optionalPositiveInteger(entry, 'lotSize', 'Instrument-master entry');
    optionalPositiveInteger(entry, 'tickSizeMinorUnits', 'Instrument-master entry');
    requireText(entry, 'sourceEvidenceId', 'Instrument-master entry');
    optionalText(entry, 'sourceName', 'Instrument-master entry');
    const recordedAt: unknown = entry['recordedAt'];
    if (typeof recordedAt !== 'string' || !Number.isFinite(Date.parse(recordedAt)) || new Date(recordedAt).toISOString() !== recordedAt) {
        throw new RangeError('Instrument-master entry recordedAt must be a canonical UTC ISO-8601 timestamp.');
    }
}

/**
 * Builds an instrument master from caller-supplied entries. Throws
 * `RangeError` on any invalid entry or any duplicate instrument id.
 * Entries are stored sorted by instrument id, so lookups and listings
 * are independent of the caller's input order.
 */
export function createInstrumentMaster(entries: readonly unknown[]): InstrumentMaster {
    if (!Array.isArray(entries)) {
        throw new RangeError('Instrument-master entries must be an array.');
    }
    const validated: InstrumentMasterEntry[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
        validateInstrumentMasterEntry(entry);
        if (seen.has(entry.instrumentId)) {
            throw new RangeError(`Instrument-master entries contain duplicate instrument id ${entry.instrumentId}; instrument identity must be unique.`);
        }
        seen.add(entry.instrumentId);
        // Copy and freeze each entry: the registry must be immutable
        // once built, and holding the caller's object would let a
        // later caller mutation rewrite a registered lot/tick
        // reference, name or provenance out from under lookups.
        // Entries carry only flat scalar fields, so a shallow copy
        // is a complete copy.
        validated.push(Object.freeze({ ...entry }));
    }
    validated.sort((a, b) => (a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0));
    const frozen = Object.freeze([...validated]);
    const byId = new Map(frozen.map((item) => [item.instrumentId, item]));
    return {
        size: frozen.length,
        instrumentIds: Object.freeze(frozen.map((item) => item.instrumentId)),
        has(instrumentId: string): boolean {
            return byId.has(instrumentId);
        },
        get(instrumentId: string): InstrumentMasterEntry | undefined {
            return byId.get(instrumentId);
        },
        entries(): readonly InstrumentMasterEntry[] {
            return frozen;
        }
    };
}

/**
 * Resolves the caller-supplied lot/tick references for one instrument.
 * Throws `RangeError` for an instrument the registry does not know —
 * references for an unknown instrument cannot be evidenced. A
 * reference the entry does not carry is reported in `missing`, never
 * defaulted to any value.
 */
export function resolveQuantityReferences(
    master: InstrumentMaster,
    instrumentId: string
): InstrumentQuantityReferences {
    const entry = master.get(instrumentId);
    if (entry === undefined) {
        throw new RangeError(
            `Instrument ${instrumentId} is not in the instrument master; lot/tick references cannot be resolved for an unknown instrument.`
        );
    }
    const missing: Array<'lotSize' | 'tickSizeMinorUnits'> = [];
    if (entry.lotSize === undefined) {
        missing.push('lotSize');
    }
    if (entry.tickSizeMinorUnits === undefined) {
        missing.push('tickSizeMinorUnits');
    }
    return {
        instrumentId,
        lotSize: entry.lotSize,
        tickSizeMinorUnits: entry.tickSizeMinorUnits,
        missing: Object.freeze(missing)
    };
}

/**
 * Checks one dataset's instrument against the registry without
 * throwing: an unknown instrument, a missing dataset exchange, or any
 * exchange/currency/name/symbol/isin disagreement is listed in
 * `mismatches`. A field present on only one side is not a mismatch —
 * absence is not contradiction — except the dataset exchange, which
 * must be present for the NSE scope to be evidenced at all.
 */
export function checkDatasetInstrument(
    dataset: BacktestDataset,
    master: InstrumentMaster
): DatasetInstrumentCheck {
    // A non-object instrument (notably `null` from untrusted import
    // data) is reported as a mismatch, never a throw: this check
    // promises not to throw for defective data.
    if (!isRecord(dataset.instrument)) {
        return {
            instrumentId: 'unknown',
            known: false,
            mismatches: [
                'Dataset instrument is not an object; it cannot be checked against the instrument master.'
            ]
        };
    }
    const instrumentId = dataset.instrument.instrumentId;
    const entry = master.get(instrumentId);
    if (entry === undefined) {
        return {
            instrumentId,
            known: false,
            mismatches: [
                `Instrument ${instrumentId} is not in the instrument master; an unregistered instrument cannot be used in a run.`
            ]
        };
    }
    const mismatches: string[] = [];
    if (dataset.instrument.exchange === undefined) {
        mismatches.push(
            `Dataset instrument ${instrumentId} records no exchange; the NSE scope cannot be evidenced.`
        );
    } else if (dataset.instrument.exchange !== entry.exchange) {
        mismatches.push(
            `Dataset instrument ${instrumentId} uses exchange ${dataset.instrument.exchange} but the instrument master records ${entry.exchange}.`
        );
    }
    if (dataset.instrument.currency !== entry.currency) {
        mismatches.push(
            `Dataset instrument ${instrumentId} uses currency ${dataset.instrument.currency} but the instrument master records ${entry.currency}; mixed currencies are never converted.`
        );
    }
    if (dataset.instrument.name !== entry.name) {
        mismatches.push(
            `Dataset instrument ${instrumentId} is named '${dataset.instrument.name}' but the instrument master records '${entry.name}'.`
        );
    }
    if (dataset.instrument.symbol !== undefined && entry.symbol !== undefined
        && dataset.instrument.symbol !== entry.symbol) {
        mismatches.push(
            `Dataset instrument ${instrumentId} uses symbol ${dataset.instrument.symbol} but the instrument master records ${entry.symbol}.`
        );
    }
    if (dataset.instrument.isin !== undefined && entry.isin !== undefined
        && dataset.instrument.isin !== entry.isin) {
        mismatches.push(
            `Dataset instrument ${instrumentId} uses ISIN ${dataset.instrument.isin} but the instrument master records ${entry.isin}.`
        );
    }
    return { instrumentId, known: true, mismatches };
}
