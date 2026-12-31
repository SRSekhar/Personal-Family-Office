/**
 * Canonical ISO-8601 timestamp validation, fast path.
 *
 * The workspace validators run this check for every dated record —
 * two or three times per investment transaction — so at the 100k
 * transaction scale the naive `Date.parse` + `new Date` +
 * `toISOString` round-trip dominated save/read validation time
 * (measured 2026-12-20: ~36% of validation CPU at 100k
 * transactions; see docs/operations/PERFORMANCE_AND_RELIABILITY.md).
 *
 * Semantics are identical to
 * `Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value`:
 * - The common canonical shape `YYYY-MM-DDTHH:mm:ss.sssZ` (24
 *   chars, four-digit year) is validated arithmetically from char
 *   codes — component ranges including leap-year month lengths —
 *   which is exactly the set of strings `toISOString()` can emit
 *   for years 0000-9999.
 * - Anything else (signed six-digit years, offsets, missing
 *   milliseconds, non-strings) falls through to the original
 *   round-trip check, so no previously accepted or refused value
 *   changes verdict.
 */

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** @param {number} year @returns {boolean} */
function isLeapYear(year) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** Two-digit number at `index`, or -1 when either char is not a digit. */
/** @param {string} value @param {number} index @returns {number} */
function twoDigits(value, index) {
    const tens = value.charCodeAt(index) - 48;
    const ones = value.charCodeAt(index + 1) - 48;
    if (tens < 0 || tens > 9 || ones < 0 || ones > 9) return -1;
    return tens * 10 + ones;
}

/** True when `value` is a canonical ISO-8601 UTC timestamp string. */
/** @param {unknown} value @returns {boolean} */
export function isCanonicalTimestamp(value) {
    if (typeof value !== 'string') return false;
    if (value.length !== 24
        || value.charCodeAt(4) !== 45 // -
        || value.charCodeAt(7) !== 45 // -
        || value.charCodeAt(10) !== 84 // T
        || value.charCodeAt(13) !== 58 // :
        || value.charCodeAt(16) !== 58 // :
        || value.charCodeAt(19) !== 46 // .
        || value.charCodeAt(23) !== 90) { // Z
        // Rare shapes (signed years etc.): preserve the original
        // round-trip semantics exactly.
        return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    }
    const yearHigh = twoDigits(value, 0);
    const yearLow = twoDigits(value, 2);
    const month = twoDigits(value, 5);
    const day = twoDigits(value, 8);
    const hour = twoDigits(value, 11);
    const minute = twoDigits(value, 14);
    const second = twoDigits(value, 17);
    const millisHigh = twoDigits(value, 20);
    const millisLow = value.charCodeAt(22) - 48;
    if (yearHigh < 0 || yearLow < 0 || month < 1 || month > 12
        || day < 1 || hour < 0 || hour > 23 || minute < 0 || minute > 59
        || second < 0 || second > 59 || millisHigh < 0 || millisLow < 0 || millisLow > 9) {
        return false;
    }
    const year = yearHigh * 100 + yearLow;
    const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
    return maxDay !== undefined && day <= maxDay;
}
