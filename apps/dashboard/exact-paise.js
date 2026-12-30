/**
 * Owner ruling 5B (sub-paise refusal), shared by the dashboard money
 * inputs, CSV imports and storage validators: a money *amount* must
 * be exact to the paise (at most two decimal places) and is refused
 * when it is not — never silently rounded with Math.round. Unit
 * prices and valuation prices are not amounts and may carry finer
 * precision (e.g. a mutual-fund NAV); callers must not apply these
 * checks to them.
 */

// Same float tolerance the rest of the dashboard uses for
// amount * 100 (e.g. 0.29 * 100 is 28.999999999999996): far below
// half a paise, so a genuinely sub-paise amount still fails.
const PAISE_TOLERANCE = 1e-6;

const DECIMAL_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

/** True when a stored numeric amount is a whole number of paise. */
/** @param {unknown} value */
export function isExactPaiseAmount(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    const paise = value * 100;
    // Beyond float range the spacing between representable values is
    // far coarser than a paise, so no sub-paise precision exists to
    // refuse; range/overflow checks elsewhere own those values.
    if (!Number.isFinite(paise)) return true;
    return Math.abs(paise - Math.round(paise)) <= PAISE_TOLERANCE;
}

/**
 * True when CSV amount text carries more than two decimal places
 * (counting an exponent shift, so "1e-3" and "100.100" both count),
 * or is a non-decimal numeric form whose value is sub-paise.
 * Non-numeric text returns false; the caller reports it as invalid.
 */
/** @param {unknown} rawText */
export function amountTextExceedsPaisePrecision(rawText) {
    const text = String(rawText ?? '').trim();
    const match = DECIMAL_TEXT.exec(text);
    if (!match || (match[2] === '' && !match[3])) {
        const value = Number(text);
        return text !== '' && Number.isFinite(value) && !isExactPaiseAmount(value);
    }
    const fractionDigits = (match[3] ?? '').length;
    const exponent = match[4] === undefined ? 0 : Number(match[4]);
    return fractionDigits - exponent > 2;
}

/**
 * Parse a money input's text to integer paise exactly, refusing
 * sub-paise precision instead of rounding it. Trailing zeros past
 * the paise place ("100.100") are exact and accepted. Throws an
 * error naming the field.
 */
/** @param {unknown} rawText @param {string} label */
export function parseExactPaiseText(rawText, label) {
    const text = String(rawText ?? '').trim();
    const match = DECIMAL_TEXT.exec(text);
    if (!match || (match[2] === '' && !match[3])) {
        throw new Error(`${label} must be a number.`);
    }
    const [, sign, integerDigits = '', fractionDigits = '', exponentText] = match;
    const digits = (integerDigits + fractionDigits).replace(/^0+(?=\d)/, '');
    if (/^0+$/.test(digits)) return 0;
    const exponent = exponentText === undefined ? 0 : Number(exponentText);
    // Paise = digits * 10^scale, computed on integers so no float
    // rounding can hide a sub-paise fraction.
    const scale = exponent - fractionDigits.length + 2;
    let paise;
    if (scale >= 0) {
        if (digits.length + scale > 16) {
            throw new Error(`${label} exceeds the supported numeric range.`);
        }
        paise = BigInt(digits) * 10n ** BigInt(scale);
    } else {
        const divisorDigits = -scale;
        if (divisorDigits >= digits.length
            || !/^0*$/.test(digits.slice(digits.length - divisorDigits))) {
            throw new Error(
                `${label} must be exact to paise; sub-paise amounts are refused, not rounded.`);
        }
        paise = BigInt(digits.slice(0, digits.length - divisorDigits));
    }
    if (paise > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error(`${label} exceeds the supported numeric range.`);
    }
    return Number(sign === '-' ? -paise : paise);
}
