import { Currency } from '@pfo/models';

import type {
    HistoricalBar,
    HistoricalBarsRequest,
    InstrumentIdentityCandidate,
    InstrumentReference,
    MarketDataProviderDescriptor,
    MarketDataResult,
    MarketDataSourceMetadata,
    QuoteObservation,
    QuoteRequest,
    ResolveInstrumentRequest,
} from './contracts.js';
import { MarketDataProviderError } from './execution.js';
import type { MarketDataProvider, MarketDataProviderHealthStatus } from './provider.js';
import type { MarketDataHttpTransport } from './transport.js';

/**
 * NSE bhavcopy provider (IPM-06 first provider integration).
 *
 * Source: the National Stock Exchange of India publishes a daily
 * end-of-day file for every security traded in the cash market
 * (`sec_bhavdata_full_DDMMYYYY.csv` on `nsearchives.nseindia.com`,
 * plain CSV, no login, no key, no cost) and a securities list
 * (`EQUITY_L.csv`) with company name, series, listing date, market
 * lot, ISIN and face value. Both files were verified live on
 * 2026-11-30: the 27-Nov-2026 bhavcopy and the securities list both
 * serve real rows (for example RELIANCE EQ close 1382.60, INFY EQ
 * close 1151.30, TCS EQ close 2572.50 on 27-Nov-2026).
 *
 * Capabilities implemented: instrument identity (securities list),
 * end-of-day quotes (latest bhavcopy close) and historical daily
 * bars (1d only, unadjusted as-traded prices). Fundamentals and
 * corporate actions are NOT implemented — neither file carries them —
 * and the provider declares exactly the three capabilities it has.
 *
 * Scope: NSE cash-market equities, SERIES=EQ only, INR only. Other
 * series (BE, BZ, SM, GS, …) are out of scope and never relabelled
 * as EQ. BSE and intraday data are NOT covered; see
 * `docs/architecture/IPM-06-PROVIDER-REVIEW-NSE-BHAVCOPY.md`.
 *
 * Licensing gate (read before invoking): NSE's Terms of Use
 * (updated 29/10/2025) prohibit systematic or automated data
 * collection, copying/redistribution without prior written
 * permission, and use of the data for gaming, virtual trading or
 * simulation. The copyright policy permits viewing, printing and
 * downloading for personal, non-commercial or educational purposes
 * with full acknowledgement of NSE as the source. This provider
 * therefore performs NO scheduled polling and is NOT wired to any
 * automatic workflow: a host invokes it explicitly, and using its
 * output in the backtester (a simulation) is an owner decision
 * recorded in the review doc — written permission from NSE, or a
 * licensed vendor, is required before that use. The code is a
 * reviewed, tested integration; its activation for simulation use
 * is gated on that decision.
 *
 * Point-in-time rule (documented, not evidenced per file): NSE
 * publishes the day's bhavcopy on the evening of the session. A bar
 * for session date D is therefore treated as knowable at or before
 * 00:00 Asia/Kolkata on D+1 (18:30 UTC on D). The point-in-time
 * guarantee is true only when the requested cutoff is at or after
 * that bound for every bar returned; the limitation text states the
 * rule on every result. No publication timestamp is supplied by
 * NSE, so no tighter guarantee is claimed.
 *
 * Session window: NSE regular session 09:15–15:30 Asia/Kolkata.
 * Asia/Kolkata is UTC+05:30 year-round (no daylight saving), so a
 * bar's window is 03:45–10:00 UTC on the session date.
 */

export const NSE_BHAVCOPY_PROVIDER_ID = 'nse-bhavcopy';
export const NSE_BHAVCOPY_BASE_URL = 'https://nsearchives.nseindia.com';
export const NSE_BHAVCOPY_DOCUMENTATION_URL = 'https://www.nseindia.com/';
export const NSE_BHAVCOPY_TERMS_URL = 'https://betanseapi.nseindia.com/static/nse-terms-of-use';
export const NSE_EQUITY_LIST_URL = 'https://archives.nseindia.com/content/equities/EQUITY_L.csv';
export const NSE_MARKET_TIME_ZONE = 'Asia/Kolkata';
/** Latest session the quote walk-back will search, in calendar days including today. */
export const NSE_BHAVCOPY_QUOTE_LOOKBACK_DAYS = 10;
/** Longest historical range accepted in one request, in calendar days. */
export const NSE_BHAVCOPY_MAX_RANGE_DAYS = 366;

export const NSE_BHAVCOPY_DESCRIPTOR: MarketDataProviderDescriptor = {
    id: NSE_BHAVCOPY_PROVIDER_ID,
    name: 'NSE Bhavcopy (National Stock Exchange of India)',
    version: '1.0.0',
    documentationUrl: NSE_BHAVCOPY_DOCUMENTATION_URL,
    termsUrl: NSE_BHAVCOPY_TERMS_URL,
    licenseName:
        'NSE Terms of Use — personal, non-commercial use with attribution; redistribution and automated collection require prior written permission',
    attributionText: 'Data: National Stock Exchange of India Ltd (NSE), nsearchives.nseindia.com',
    capabilities: ['instrument-identity', 'quotes', 'historical-bars'],
};

const BHAVCOPY_HEADERS = [
    'SYMBOL',
    'SERIES',
    'DATE1',
    'PREV_CLOSE',
    'OPEN_PRICE',
    'HIGH_PRICE',
    'LOW_PRICE',
    'LAST_PRICE',
    'CLOSE_PRICE',
    'AVG_PRICE',
    'TTL_TRD_QNTY',
    'TURNOVER_LACS',
    'NO_OF_TRADES',
    'DELIV_QTY',
    'DELIV_PER',
] as const;

const EQUITY_LIST_HEADERS = [
    'SYMBOL',
    'NAME OF COMPANY',
    'SERIES',
    'DATE OF LISTING',
    'PAID UP VALUE',
    'MARKET LOT',
    'ISIN NUMBER',
    'FACE VALUE',
] as const;

export interface NseBhavcopyRow {
    readonly symbol: string;
    readonly series: string;
    /** Trading date as published, `DD-Mon-YYYY` (for example `27-Nov-2026`). */
    readonly date1: string;
    /** Calendar date of the session, `YYYY-MM-DD`. */
    readonly date: string;
    readonly prevClose: number;
    readonly open: number;
    readonly high: number;
    readonly low: number;
    readonly last: number;
    readonly close: number;
    readonly avgPrice: number;
    readonly volume: number;
    readonly turnoverLacs: number;
    readonly trades: number;
    readonly deliveryQty?: number;
    readonly deliveryPer?: number;
}

export interface NseEquityListRow {
    readonly symbol: string;
    readonly companyName: string;
    readonly series: string;
    /** Listing date as published, `DD-Mon-YYYY`. */
    readonly listingDate: string;
    readonly paidUpValue: number;
    readonly marketLot: number;
    readonly isin: string;
    readonly faceValue: number;
}

export interface NseBhavcopyDate {
    readonly year: number;
    readonly month: number;
    readonly day: number;
}

const MONTHS = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
] as const;

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

function toDateString(date: NseBhavcopyDate): string {
    return `${String(date.year)}-${pad2(date.month)}-${pad2(date.day)}`;
}

function fromDateString(value: string): NseBhavcopyDate {
    const parts = value.split('-');
    return { year: Number(parts[0]), month: Number(parts[1]), day: Number(parts[2]) };
}

function addDays(date: NseBhavcopyDate, days: number): NseBhavcopyDate {
    const utc = new Date(Date.UTC(date.year, date.month - 1, date.day) + days * 86_400_000);
    return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function daysBetween(from: NseBhavcopyDate, to: NseBhavcopyDate): number {
    return Math.round(
        (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) /
            86_400_000,
    );
}

/** Bhavcopy URL for one trading date: `sec_bhavdata_full_DDMMYYYY.csv` on the NSE archive host. */
export function nseBhavcopyUrlForDate(date: NseBhavcopyDate): string {
    return `${NSE_BHAVCOPY_BASE_URL}/products/content/sec_bhavdata_full_${pad2(date.day)}${pad2(date.month)}${String(date.year)}.csv`;
}

/** Regular-session window for one trading date, as UTC ISO timestamps (09:15–15:30 IST). */
export function nseSessionWindowForDate(date: string): {
    readonly startAt: string;
    readonly endAt: string;
} {
    return {
        startAt: `${date}T03:45:00.000Z`,
        endAt: `${date}T10:00:00.000Z`,
    };
}

/** Conservative availability bound for a session's bhavcopy: 00:00 Asia/Kolkata the next calendar day. */
export function nseBhavcopyAvailableAt(sessionDate: string): string {
    const next = addDays(fromDateString(sessionDate), 1);
    return `${toDateString(next)}T18:30:00.000Z`;
}

export const NSE_BHAVCOPY_POINT_IN_TIME_LIMITATION =
    "NSE publishes the day's bhavcopy on the evening of the session and supplies no publication timestamp; " +
    'a bar is treated as knowable at or before 00:00 Asia/Kolkata on the calendar day after its session. ' +
    'The guarantee holds only when the requested knowledge-time cutoff is at or after that bound for every bar returned.';

/** Strict quoted-aware CSV parser. Throws RangeError on malformed CSV; never guesses at structure. */
export function parseCsvText(source: string, label: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    let closedQuote = false;
    const text = source.replace(/^\uFEFF/u, '');
    for (let index = 0; index < text.length; index += 1) {
        const character = text.charAt(index);
        if (quoted) {
            if (character === '"') {
                if (text.charAt(index + 1) === '"') {
                    field += '"';
                    index += 1;
                } else {
                    quoted = false;
                    closedQuote = true;
                }
            } else {
                field += character;
            }
            continue;
        }
        if (closedQuote) {
            if (character === ',') {
                row.push(field);
                field = '';
                closedQuote = false;
            } else if (character === '\r' || character === '\n') {
                row.push(field);
                rows.push(row);
                row = [];
                field = '';
                closedQuote = false;
                if (character === '\r' && text.charAt(index + 1) === '\n') {
                    index += 1;
                }
            } else {
                throw new RangeError(`${label} contains characters after a closing quote.`);
            }
            continue;
        }
        if (character === '"') {
            if (field.length !== 0) {
                throw new RangeError(
                    `${label} contains a quote in the middle of an unquoted field.`,
                );
            }
            quoted = true;
            continue;
        }
        if (character === ',') {
            row.push(field);
            field = '';
            continue;
        }
        if (character === '\r' || character === '\n') {
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
            if (character === '\r' && text.charAt(index + 1) === '\n') {
                index += 1;
            }
            continue;
        }
        field += character;
    }
    if (quoted) {
        throw new RangeError(`${label} contains an unterminated quoted field.`);
    }
    if (closedQuote || field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows.filter((candidate) => !(candidate.length === 1 && candidate[0] === ''));
}

function parseMonthName(value: string, label: string): number {
    const month = MONTHS.indexOf(value.toUpperCase() as (typeof MONTHS)[number]);
    if (month === -1) {
        throw new RangeError(`${label} has an unrecognised month '${value}'.`);
    }
    return month + 1;
}

/** Parse an NSE `DD-Mon-YYYY` date (bhavcopy DATE1, equity-list listing date) to `YYYY-MM-DD`. */
export function parseNseDate(value: string, label: string): string {
    const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim());
    if (match === null) {
        throw new RangeError(`${label} date '${value}' is not in DD-Mon-YYYY form.`);
    }
    const day = Number(match[1]);
    const month = parseMonthName(match[2] as string, label);
    const year = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError(`${label} date '${value}' is not a valid calendar date.`);
    }
    return `${String(year)}-${pad2(month)}-${pad2(day)}`;
}

function requireFiniteNumber(value: string, label: string): number {
    if (value.trim() === '') {
        throw new RangeError(`${label} is empty; a number was expected.`);
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        throw new RangeError(`${label} '${value}' is not a finite number.`);
    }
    return parsed;
}

function optionalDashNumber(value: string, label: string): number | undefined {
    if (value.trim() === '-' || value.trim() === '') {
        return undefined;
    }
    return requireFiniteNumber(value, label);
}

function requirePositiveInteger(value: string, label: string): number {
    const parsed = requireFiniteNumber(value, label);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new RangeError(`${label} '${value}' must be a positive integer.`);
    }
    return parsed;
}

function checkHeaders(rows: string[][], expected: readonly string[], label: string): void {
    const header = rows[0];
    if (
        header === undefined ||
        header.length !== expected.length ||
        header.some((value, index) => value.trim() !== expected[index])
    ) {
        throw new RangeError(
            `${label} header does not match the expected columns (${expected.join(', ')}); ` +
                'the provider file format has changed and is refused rather than guessed at.',
        );
    }
}

/** Parse one day's `sec_bhavdata_full` CSV. Throws RangeError on any format drift or malformed row. */
export function parseNseBhavcopyCsv(source: string): {
    readonly date: string;
    readonly rows: readonly NseBhavcopyRow[];
} {
    if (typeof source !== 'string' || source.trim() === '') {
        throw new RangeError('NSE bhavcopy CSV is empty.');
    }
    const rows = parseCsvText(source, 'NSE bhavcopy CSV');
    checkHeaders(rows, BHAVCOPY_HEADERS, 'NSE bhavcopy CSV');
    const parsed: NseBhavcopyRow[] = [];
    let fileDate: string | undefined;
    for (let index = 1; index < rows.length; index += 1) {
        const columns = rows[index] as string[];
        const label = `NSE bhavcopy row ${String(index + 1)}`;
        if (columns.length !== BHAVCOPY_HEADERS.length) {
            throw new RangeError(
                `${label} has ${String(columns.length)} columns; ${String(BHAVCOPY_HEADERS.length)} were expected.`,
            );
        }
        const [
            symbol,
            series,
            date1,
            prevClose,
            open,
            high,
            low,
            last,
            close,
            avgPrice,
            volume,
            turnoverLacs,
            trades,
            deliveryQty,
            deliveryPer,
        ] = columns as [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
        ];
        if (symbol.trim() === '' || series.trim() === '') {
            throw new RangeError(`${label} has an empty symbol or series.`);
        }
        const date = parseNseDate(date1, label);
        if (fileDate === undefined) {
            fileDate = date;
        } else if (fileDate !== date) {
            throw new RangeError(
                `${label} is dated ${date} but the file is dated ${fileDate}; one bhavcopy file covers one session.`,
            );
        }
        const deliveryQtyValue = optionalDashNumber(deliveryQty, `${label} DELIV_QTY`);
        const deliveryPerValue = optionalDashNumber(deliveryPer, `${label} DELIV_PER`);
        parsed.push({
            symbol: symbol.trim(),
            series: series.trim(),
            date1: date1.trim(),
            date,
            prevClose: requireFiniteNumber(prevClose, `${label} PREV_CLOSE`),
            open: requireFiniteNumber(open, `${label} OPEN_PRICE`),
            high: requireFiniteNumber(high, `${label} HIGH_PRICE`),
            low: requireFiniteNumber(low, `${label} LOW_PRICE`),
            last: requireFiniteNumber(last, `${label} LAST_PRICE`),
            close: requireFiniteNumber(close, `${label} CLOSE_PRICE`),
            avgPrice: requireFiniteNumber(avgPrice, `${label} AVG_PRICE`),
            volume: requireFiniteNumber(volume, `${label} TTL_TRD_QNTY`),
            turnoverLacs: requireFiniteNumber(turnoverLacs, `${label} TURNOVER_LACS`),
            trades: requireFiniteNumber(trades, `${label} NO_OF_TRADES`),
            ...(deliveryQtyValue === undefined ? {} : { deliveryQty: deliveryQtyValue }),
            ...(deliveryPerValue === undefined ? {} : { deliveryPer: deliveryPerValue }),
        });
    }
    if (parsed.length === 0 || fileDate === undefined) {
        throw new RangeError('NSE bhavcopy CSV contains no rows.');
    }
    return { date: fileDate, rows: parsed };
}

/** Parse the NSE securities list (`EQUITY_L.csv`). Throws RangeError on any format drift or malformed row. */
export function parseNseEquityListCsv(source: string): readonly NseEquityListRow[] {
    if (typeof source !== 'string' || source.trim() === '') {
        throw new RangeError('NSE securities-list CSV is empty.');
    }
    const rows = parseCsvText(source, 'NSE securities-list CSV');
    checkHeaders(rows, EQUITY_LIST_HEADERS, 'NSE securities-list CSV');
    const parsed: NseEquityListRow[] = [];
    for (let index = 1; index < rows.length; index += 1) {
        const columns = rows[index] as string[];
        const label = `NSE securities-list row ${String(index + 1)}`;
        if (columns.length !== EQUITY_LIST_HEADERS.length) {
            throw new RangeError(
                `${label} has ${String(columns.length)} columns; ${String(EQUITY_LIST_HEADERS.length)} were expected.`,
            );
        }
        const [symbol, companyName, series, listingDate, paidUpValue, marketLot, isin, faceValue] =
            columns as [string, string, string, string, string, string, string, string];
        if (
            symbol.trim() === '' ||
            companyName.trim() === '' ||
            series.trim() === '' ||
            isin.trim() === ''
        ) {
            throw new RangeError(`${label} has an empty symbol, company name, series or ISIN.`);
        }
        parsed.push({
            symbol: symbol.trim(),
            companyName: companyName.trim(),
            series: series.trim(),
            listingDate: parseNseDate(listingDate, label),
            paidUpValue: requirePositiveInteger(paidUpValue, `${label} PAID UP VALUE`),
            marketLot: requirePositiveInteger(marketLot, `${label} MARKET LOT`),
            isin: isin.trim(),
            faceValue: requirePositiveInteger(faceValue, `${label} FACE VALUE`),
        });
    }
    if (parsed.length === 0) {
        throw new RangeError('NSE securities-list CSV contains no rows.');
    }
    return parsed;
}

export interface NseBhavcopyProviderOptions {
    readonly transport: MarketDataHttpTransport;
    /** Clock for `retrievedAt` and "today"; defaults to the wall clock. Tests must inject this. */
    readonly now?: () => string;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

/** Current calendar date in Asia/Kolkata (UTC+05:30, no daylight saving) for a UTC timestamp. */
function istDateOf(isoTimestamp: string): string {
    return new Date(Date.parse(isoTimestamp) + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function requireNseInstrument(instrument: InstrumentReference): string {
    if (typeof instrument.symbol !== 'string' || instrument.symbol.trim() === '') {
        throw new MarketDataProviderError('invalid-request');
    }
    if (instrument.exchange !== undefined && instrument.exchange !== 'NSE') {
        throw new MarketDataProviderError('invalid-request');
    }
    if (instrument.currency !== Currency.INR) {
        throw new MarketDataProviderError('invalid-request');
    }
    return instrument.symbol.trim().toUpperCase();
}

function checkBar(row: NseBhavcopyRow): void {
    const prices = [row.open, row.high, row.low, row.close];
    if (prices.some((price) => !Number.isFinite(price) || price <= 0)) {
        throw new MarketDataProviderError('unknown');
    }
    if (
        row.high < Math.max(row.open, row.close, row.low) ||
        row.low > Math.min(row.open, row.close, row.high) ||
        row.volume < 0
    ) {
        throw new MarketDataProviderError('unknown');
    }
}

/** Create the NSE bhavcopy provider. The host supplies the transport; nothing is fetched until a capability is invoked. */
export function createNseBhavcopyProvider(options: NseBhavcopyProviderOptions): MarketDataProvider {
    const transport = options.transport;
    if (typeof transport.fetchText !== 'function') {
        throw new RangeError('NSE bhavcopy provider requires an HTTP transport.');
    }
    const now = options.now ?? ((): string => new Date().toISOString());

    function source(
        retrievedAt: string,
        coverage: MarketDataSourceMetadata['coverage'],
        pointInTime: MarketDataSourceMetadata['pointInTime'],
        freshness: MarketDataSourceMetadata['freshness'],
    ): MarketDataSourceMetadata {
        return {
            providerId: NSE_BHAVCOPY_DESCRIPTOR.id,
            providerName: NSE_BHAVCOPY_DESCRIPTOR.name,
            providerVersion: NSE_BHAVCOPY_DESCRIPTOR.version,
            licenseName: NSE_BHAVCOPY_DESCRIPTOR.licenseName,
            termsUrl: NSE_BHAVCOPY_DESCRIPTOR.termsUrl,
            attributionText: NSE_BHAVCOPY_DESCRIPTOR.attributionText,
            retrievedAt,
            marketTimeZone: NSE_MARKET_TIME_ZONE,
            delay: { kind: 'end-of-day' },
            freshness,
            coverage,
            pointInTime,
        };
    }

    async function fetchBhavcopy(
        date: NseBhavcopyDate,
        signal: AbortSignal,
    ): Promise<{ readonly date: string; readonly rows: readonly NseBhavcopyRow[] } | null> {
        let response;
        try {
            response = await transport.fetchText(nseBhavcopyUrlForDate(date), signal);
        } catch (error) {
            if (error instanceof MarketDataProviderError && error.code === 'not-found') {
                return null;
            }
            throw error;
        }
        try {
            return parseNseBhavcopyCsv(response.body);
        } catch {
            throw new MarketDataProviderError('unknown');
        }
    }

    function findEqRow(
        rows: readonly NseBhavcopyRow[],
        symbol: string,
    ): NseBhavcopyRow | undefined {
        return rows.find((row) => row.symbol.toUpperCase() === symbol && row.series === 'EQ');
    }

    function toBar(row: NseBhavcopyRow, instrumentId: string): HistoricalBar {
        checkBar(row);
        const window = nseSessionWindowForDate(row.date);
        return {
            instrumentId,
            providerInstrumentId: row.symbol,
            interval: '1d',
            startAt: window.startAt,
            endAt: window.endAt,
            open: row.open,
            high: row.high,
            low: row.low,
            close: row.close,
            currency: Currency.INR,
            volume: row.volume,
            adjustmentBasis: 'unadjusted',
            marketTimeZone: NSE_MARKET_TIME_ZONE,
        };
    }

    const instrumentIdentity = {
        async resolveInstrument(
            request: ResolveInstrumentRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly InstrumentIdentityCandidate[]>> {
            const symbol = requireNseInstrument(request.instrument);
            const retrievedAt = now();
            let response;
            try {
                response = await transport.fetchText(NSE_EQUITY_LIST_URL, signal);
            } catch (error) {
                if (error instanceof MarketDataProviderError) {
                    throw error;
                }
                throw new MarketDataProviderError('unavailable');
            }
            let rows: readonly NseEquityListRow[];
            try {
                rows = parseNseEquityListCsv(response.body);
            } catch {
                throw new MarketDataProviderError('unknown');
            }
            const wantedIsin =
                typeof request.instrument.isin === 'string'
                    ? request.instrument.isin.trim().toUpperCase()
                    : undefined;
            const candidates: InstrumentIdentityCandidate[] = [];
            for (const row of rows) {
                const symbolMatches = row.symbol.toUpperCase() === symbol;
                const isinMatches =
                    wantedIsin !== undefined && row.isin.toUpperCase() === wantedIsin;
                if (!symbolMatches && !isinMatches) {
                    continue;
                }
                candidates.push({
                    instrumentId: request.instrument.instrumentId,
                    providerInstrumentId: row.symbol,
                    name: row.companyName,
                    currency: Currency.INR,
                    symbol: row.symbol,
                    exchange: 'NSE',
                    isin: row.isin,
                    match: symbolMatches && row.series === 'EQ' ? 'exact' : 'candidate',
                });
            }
            candidates.sort((a, b) => (a.symbol ?? '').localeCompare(b.symbol ?? ''));
            return {
                data: candidates,
                source: source(
                    retrievedAt,
                    {
                        status: 'complete',
                        details:
                            candidates.length === 0
                                ? 'No NSE securities-list row matched the requested symbol or ISIN.'
                                : `${String(candidates.length)} NSE securities-list row(s) matched the requested symbol or ISIN.`,
                    },
                    {
                        guaranteed: false,
                        limitation:
                            'The NSE securities list is a current snapshot, not a point-in-time record; it cannot evidence what the list contained at an earlier cutoff.',
                    },
                    'unknown',
                ),
            };
        },
    };

    const quotes = {
        async getQuote(
            request: QuoteRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<QuoteObservation>> {
            const symbol = requireNseInstrument(request.instrument);
            const retrievedAt = now();
            const today = istDateOf(retrievedAt);
            let found: { readonly row: NseBhavcopyRow; readonly date: string } | undefined;
            for (let offset = 0; offset < NSE_BHAVCOPY_QUOTE_LOOKBACK_DAYS; offset += 1) {
                const date = addDays(fromDateString(today), -offset);
                const file = await fetchBhavcopy(date, signal);
                if (file === null) {
                    continue;
                }
                const row = findEqRow(file.rows, symbol);
                if (row !== undefined) {
                    found = { row, date: file.date };
                    break;
                }
            }
            if (found === undefined) {
                throw new MarketDataProviderError('not-found');
            }
            const window = nseSessionWindowForDate(found.date);
            return {
                data: {
                    instrumentId: request.instrument.instrumentId,
                    providerInstrumentId: found.row.symbol,
                    price: { amount: found.row.close, currency: Currency.INR },
                    quotedAt: window.endAt,
                    marketTimeZone: NSE_MARKET_TIME_ZONE,
                    session: 'closed',
                },
                source: source(
                    retrievedAt,
                    {
                        status: 'complete',
                        details: `Latest SERIES=EQ bhavcopy close for ${symbol} is from session ${found.date}.`,
                    },
                    {
                        guaranteed: false,
                        limitation:
                            'An end-of-day close is a completed-session price, not a point-in-time quote; ' +
                            NSE_BHAVCOPY_POINT_IN_TIME_LIMITATION,
                    },
                    found.date === today ? 'fresh' : 'stale',
                ),
            };
        },
    };

    const historicalBars = {
        async getHistoricalBars(
            request: HistoricalBarsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly HistoricalBar[]>> {
            const symbol = requireNseInstrument(request.instrument);
            if (request.interval !== '1d') {
                throw new MarketDataProviderError('unsupported');
            }
            if (
                !isCanonicalTimestamp(request.from) ||
                !isCanonicalTimestamp(request.to) ||
                !isCanonicalTimestamp(request.knownAtOrBefore) ||
                request.to < request.from
            ) {
                throw new MarketDataProviderError('invalid-request');
            }
            if (request.adjustmentBasis !== 'unadjusted' && request.adjustmentBasis !== 'unknown') {
                throw new MarketDataProviderError('unsupported');
            }
            const retrievedAt = now();
            const fromDate = fromDateString(request.from.slice(0, 10));
            const toDate = fromDateString(request.to.slice(0, 10));
            const rangeDays = daysBetween(fromDate, toDate);
            if (rangeDays > NSE_BHAVCOPY_MAX_RANGE_DAYS) {
                throw new MarketDataProviderError('invalid-request');
            }
            const bars: HistoricalBar[] = [];
            const datesWithoutFile: string[] = [];
            const datesWithoutRow: string[] = [];
            for (let offset = 0; offset <= rangeDays; offset += 1) {
                const date = addDays(fromDate, offset);
                const file = await fetchBhavcopy(date, signal);
                if (file === null) {
                    datesWithoutFile.push(toDateString(date));
                    continue;
                }
                const row = findEqRow(file.rows, symbol);
                if (row === undefined) {
                    datesWithoutRow.push(file.date);
                    continue;
                }
                bars.push(toBar(row, request.instrument.instrumentId));
            }
            if (bars.length === 0) {
                throw new MarketDataProviderError('not-found');
            }
            const totalDays = rangeDays + 1;
            const complete = datesWithoutFile.length === 0 && datesWithoutRow.length === 0;
            const details = complete
                ? `All ${String(totalDays)} calendar day(s) in the requested range had a SERIES=EQ bhavcopy row for ${symbol}.`
                : `${String(bars.length)} of ${String(totalDays)} calendar day(s) in the requested range had a SERIES=EQ bhavcopy row for ${symbol}; ` +
                  `${String(datesWithoutFile.length)} day(s) had no bhavcopy file (${datesWithoutFile.join(', ') || 'none'}) and ` +
                  `${String(datesWithoutRow.length)} day(s) had a file but no SERIES=EQ row for the symbol (${datesWithoutRow.join(', ') || 'none'}). ` +
                  'Dates without a file are weekends, exchange holidays or not-yet-published sessions; check them against the reviewed trading calendar — no session was synthesised.';
            const latestBar = bars[bars.length - 1] as HistoricalBar;
            const latestSessionDate = latestBar.endAt.slice(0, 10);
            const guaranteed = request.knownAtOrBefore >= nseBhavcopyAvailableAt(latestSessionDate);
            return {
                data: bars,
                source: source(
                    retrievedAt,
                    {
                        status: complete ? 'complete' : 'partial',
                        details,
                    },
                    {
                        requestedKnownAtOrBefore: request.knownAtOrBefore,
                        guaranteed,
                        limitation: NSE_BHAVCOPY_POINT_IN_TIME_LIMITATION,
                    },
                    'unknown',
                ),
            };
        },
    };

    /**
     * No network, no probe: NSE-sourced datasets are `restricted`
     * under D-M6-MD-1 (NSE Terms of Use prohibit systematic
     * collection and use for simulation without prior written
     * permission), so this provider is `not-configured` until the
     * owner documents that permission or directs a licensed vendor.
     * Reporting `healthy` here would mislead the operator into
     * thinking the data may be used.
     */
    function checkHealth(): Promise<MarketDataProviderHealthStatus> {
        return Promise.resolve({
            providerId: NSE_BHAVCOPY_PROVIDER_ID,
            status: 'not-configured',
            detail: 'NSE bhavcopy data is restricted for simulation and backtesting (D-M6-MD-1): the owner must obtain NSE\'s prior written permission or direct a licensed vendor before this provider can be used.',
            checkedAt: now(),
        });
    }

    return {
        descriptor: NSE_BHAVCOPY_DESCRIPTOR,
        instrumentIdentity,
        quotes,
        historicalBars,
        checkHealth,
    };
}
