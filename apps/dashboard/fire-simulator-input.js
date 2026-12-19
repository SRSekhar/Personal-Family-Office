/**
 * Explicit-assumption parsing for the FIRE simulator workspace.
 *
 * Assumption fields start blank and must be chosen by the user. A blank
 * (or non-numeric) value must fail closed with a message naming the
 * field — never silently become 0% via Number('') === 0. This matters
 * for the Sensitivity / Monte Carlo buttons, which are type="button"
 * and therefore bypass the form's required-field validation.
 */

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
export function requiredAssumptionPercent(rawValue, label) {
    return requiredAssumptionNumber(rawValue, label) / 100;
}
