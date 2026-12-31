import { parseExactPaiseText } from './exact-paise.js';

/**
 * Explicit-assumption parsing for the FIRE simulator workspace.
 *
 * Assumption fields start blank and must be chosen by the user. A blank
 * (or non-numeric) value must fail closed with a message naming the
 * field — never silently become 0% via Number('') === 0. This matters
 * for the Sensitivity / Monte Carlo buttons, which are type="button"
 * and therefore bypass the form's required-field validation.
 */

/** @param {string | number | null | undefined} rawValue @param {string} label @returns {number} */
export function requiredAssumptionNumber(rawValue, label) {
    const text = String(rawValue ?? '').trim();
    if (text === '') {
        throw new Error(`${label} is required — enter an explicit value; no default is assumed.`);
    }
    const value = Number(text);
    if (!Number.isFinite(value)) {
        throw new Error(`${label} must be a number.`);
    }
    return value;
}

/** Required percentage field, returned as a decimal (e.g. "8" -> 0.08). */
/** @param {string | number | null | undefined} rawValue @param {string} label @returns {number} */
export function requiredAssumptionPercent(rawValue, label) {
    return requiredAssumptionNumber(rawValue, label) / 100;
}

/**
 * Required money field in rupees, returned as integer paise.
 * Sub-paise input is refused (ruling 5B), never Math.round-ed.
 */
/** @param {string | number | null | undefined} rawValue @param {string} label @returns {number} */
export function requiredAssumptionPaise(rawValue, label) {
    const text = String(rawValue ?? '').trim();
    if (text === '') {
        throw new Error(`${label} is required — enter an explicit value; no default is assumed.`);
    }
    return parseExactPaiseText(text, label);
}

/**
 * Optional money field in rupees, returned as integer paise; a
 * blank field is an explicit no-amount (0), sub-paise is refused.
 */
/** @param {string | number | null | undefined} rawValue @param {string} label @returns {number} */
export function optionalAssumptionPaise(rawValue, label) {
    const text = String(rawValue ?? '').trim();
    return text === '' ? 0 : parseExactPaiseText(text, label);
}
