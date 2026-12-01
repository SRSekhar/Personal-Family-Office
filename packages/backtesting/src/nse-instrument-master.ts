import { Currency } from '@pfo/models';
import type { NseEquityListRow } from '@pfo/market-data';

import type { InstrumentMasterEntry } from './instrument-master.js';
import { validateInstrumentMasterEntry } from './instrument-master.js';
import type { IsoTimestamp } from './contracts.js';

/**
 * NSE securities list → instrument-master entries (IPM-06).
 *
 * The NSE securities list (`EQUITY_L.csv`, parsed by
 * `parseNseEquityListCsv()` in `@pfo/market-data`) is the evidenced
 * source for instrument identity: company name, series, ISIN and
 * the exchange-published market lot. This module maps its rows to
 * `InstrumentMasterEntry` values the registry in
 * `./instrument-master.ts` accepts, so a master can be built from
 * the exchange's own list instead of hand-typed entries.
 *
 * Scope: SERIES=EQ rows only. The instrument master carries no
 * series field, and a symbol can appear in more than one series
 * (EQ, BE, BZ, …); taking only EQ rows keeps one entry per symbol
 * and matches the bhavcopy provider, which also serves EQ only.
 * Non-EQ rows are reported in `skipped`, never silently dropped.
 *
 * Lot size: the row's MARKET LOT is the exchange-published lot
 * reference for that instrument and is recorded as `lotSize`. It is
 * a caller-supplied reference in the registry's sense — it comes
 * from the evidenced file, not from a default — and the registry
 * still reports it as missing for any entry built without it. No
 * tick size is carried by the securities list, so
 * `tickSizeMinorUnits` is always absent here; a tick reference
 * must come from another evidenced source.
 *
 * Every entry requires caller-supplied provenance
 * (`sourceEvidenceId`, the evidence the list came from, and
 * `recordedAt`, when PFO recorded it). The list itself carries no
 * retrieval timestamp, so neither is inferred from the file.
 */

export interface NseSkippedEquityListRow {
    readonly symbol: string;
    readonly series: string;
    readonly reason: string;
}

export interface NseInstrumentMasterBuildResult {
    readonly entries: readonly InstrumentMasterEntry[];
    /** Rows not converted, each with its reason. Never silently dropped. */
    readonly skipped: readonly NseSkippedEquityListRow[];
}

export interface NseInstrumentMasterBuildOptions {
    /** Provenance: the evidence this securities list came from (for example the retrieval record id). */
    readonly sourceEvidenceId: string;
    /** Provenance: free-text source name; defaults to the NSE securities list. */
    readonly sourceName?: string;
    /** When PFO recorded these entries. */
    readonly recordedAt: IsoTimestamp;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

/** Build instrument-master entries from NSE securities-list rows. Throws RangeError on invalid options. */
export function instrumentMasterEntriesFromNseEquityList(
    rows: readonly NseEquityListRow[],
    options: NseInstrumentMasterBuildOptions,
): NseInstrumentMasterBuildResult {
    // Runtime guards run on `unknown` aliases: `Array.isArray` on a
    // typed array would narrow it to `any[]`, and `=== null` checks
    // on typed values are flagged as unnecessary.
    const rawRows: unknown = rows;
    if (!Array.isArray(rawRows)) {
        throw new RangeError('NSE securities-list rows must be an array.');
    }
    const rawOptions: unknown = options;
    if (rawOptions === null || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
        throw new RangeError('NSE instrument-master build options must be an object.');
    }
    if (typeof options.sourceEvidenceId !== 'string' || options.sourceEvidenceId.trim() === '') {
        throw new RangeError('NSE instrument-master sourceEvidenceId must be a non-empty string.');
    }
    if (
        options.sourceName !== undefined &&
        (typeof options.sourceName !== 'string' || options.sourceName.trim() === '')
    ) {
        throw new RangeError(
            'NSE instrument-master sourceName must be a non-empty string when supplied.',
        );
    }
    if (!isCanonicalTimestamp(options.recordedAt)) {
        throw new RangeError(
            'NSE instrument-master recordedAt must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    const entries: InstrumentMasterEntry[] = [];
    const skipped: NseSkippedEquityListRow[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        if (row.series !== 'EQ') {
            skipped.push({
                symbol: row.symbol,
                series: row.series,
                reason: `Series ${row.series} is out of scope; only SERIES=EQ rows are converted to instrument-master entries.`,
            });
            continue;
        }
        if (seen.has(row.symbol)) {
            skipped.push({
                symbol: row.symbol,
                series: row.series,
                reason: `Duplicate symbol ${row.symbol} in the securities list; the first row was converted and this repeat was skipped rather than overwriting it.`,
            });
            continue;
        }
        seen.add(row.symbol);
        const entry: InstrumentMasterEntry = {
            instrumentId: row.symbol,
            name: row.companyName,
            symbol: row.symbol,
            isin: row.isin,
            exchange: 'NSE',
            currency: Currency.INR,
            lotSize: row.marketLot,
            sourceEvidenceId: options.sourceEvidenceId,
            sourceName: options.sourceName ?? 'NSE securities list (EQUITY_L.csv)',
            recordedAt: options.recordedAt,
        };
        validateInstrumentMasterEntry(entry);
        entries.push(entry);
    }
    return { entries, skipped };
}
