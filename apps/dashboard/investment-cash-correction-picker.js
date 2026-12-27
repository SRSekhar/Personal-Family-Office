/**
 * Searchable correction-target picker for the investment cash
 * workspace (Wave J2).
 *
 * Wave I2 capped the correction-target <select> at the newest 500
 * correctable movements per cash account so a 100k-movement ledger
 * could not freeze the panel with <option> nodes — but that also
 * made every older movement uncorrectable from this view. These
 * helpers keep the render cap while searching and filtering ALL
 * correctable movements in the selected account (query tokens,
 * movement type, effective-date range), so an old movement is
 * reachable by narrowing the search instead of being silently
 * truncated away.
 *
 * Selection is fail-closed and exact:
 * - narrowing to one match never auto-selects it;
 * - a previously selected movement stays pinned (and disclosed)
 *   when the current filter or render cap would hide it, instead
 *   of being silently dropped or swapped;
 * - a selection that is not a correctable movement in this
 *   account is cleared with disclosure, never substituted;
 * - submit re-resolves the selected ID against freshly read data
 *   (`resolveCorrectionTarget`) and refuses anything that is not
 *   exactly a non-correction movement in the same account.
 * Every result discloses how many movements were searched, how
 * many match, how many are rendered and how many matching
 * movements the render cap omits, so a capped list can never be
 * mistaken for the complete set.
 */

export const CORRECTION_PICKER_TYPES = Object.freeze([
    'OpeningBalance', 'ExternalContribution', 'ExternalWithdrawal',
]);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const searchTextCache = new WeakMap();

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(label + ' must be a non-empty string.');
    }
    return value;
}

function validateCandidate(item) {
    if (!item || typeof item !== 'object') throw new Error('A correctable cash movement is required.');
    requireText(item.id, 'Cash movement ID');
    requireText(item.cashAccountId, 'Cash movement account ID');
    if (!CORRECTION_PICKER_TYPES.includes(item.type)) {
        throw new Error('Cash movement "' + item.id + '" is not a correctable movement type.');
    }
    requireText(item.effectiveAt, 'Cash movement effectiveAt');
    requireText(item.recordedAt, 'Cash movement recordedAt');
    if (!item.amount || typeof item.amount !== 'object'
        || !Number.isFinite(item.amount.amount)
        || typeof item.amount.currency !== 'string' || item.amount.currency.trim() === '') {
        throw new Error('Cash movement "' + item.id + '" must contain a finite amount and currency.');
    }
    return item;
}

function requireUniqueIds(candidates) {
    const seen = new Set();
    for (const item of candidates) {
        if (seen.has(item.id)) {
            throw new Error('Cash movement IDs must be unique; refusing an ambiguous correction selection.');
        }
        seen.add(item.id);
    }
}

/**
 * All correctable movements (non-correction) in one cash account,
 * newest first. An empty account ID means no account is selected
 * yet and yields no candidates; anything else malformed throws.
 */
export function correctionCandidates(movements, cashAccountId) {
    if (!Array.isArray(movements)) throw new Error('Cash movements are required for the correction picker.');
    if (typeof cashAccountId !== 'string') throw new Error('A cash account ID is required for the correction picker.');
    if (cashAccountId === '') return [];
    const candidates = movements
        .filter((item) => item && typeof item === 'object'
            && item.cashAccountId === cashAccountId && item.type !== 'Correction')
        .map(validateCandidate)
        .sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt)
            || b.recordedAt.localeCompare(a.recordedAt) || b.id.localeCompare(a.id));
    requireUniqueIds(candidates);
    return candidates;
}

function searchText(item) {
    let text = searchTextCache.get(item);
    if (text === undefined) {
        const amount = item.amount.amount;
        text = [
            item.id, item.type, item.effectiveAt.slice(0, 10), item.recordedAt.slice(0, 10),
            String(amount), amount.toFixed(2), Math.abs(amount).toFixed(2), item.amount.currency,
            item.externalReference ?? '', item.reason ?? '', item.openingBalanceSource ?? '',
        ].join(' ').toLowerCase();
        searchTextCache.set(item, text);
    }
    return text;
}

function queryTokens(query) {
    if (query === undefined || query === null) return [];
    if (typeof query !== 'string') throw new Error('Correction search text must be a string.');
    return query.toLowerCase().split(/\s+/)
        .map((token) => token.replaceAll(',', '').replace(/^[+₹$€£]/, ''))
        .filter((token) => token !== '');
}

function validateDateFilter(value, label) {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        throw new Error(label + ' must be a YYYY-MM-DD date.');
    }
    const parsed = new Date(value + 'T00:00:00.000Z');
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new Error(label + ' must be a real calendar date.');
    }
    return value;
}

/**
 * Filter `candidates` (from `correctionCandidates`) by query, type
 * and effective-date range, window the matches to `limit` rendered
 * options, and account for the exact selection. Returns
 * { options, total, matches, shownMatches, omittedMatches, limit,
 *   selected, selectedPinned, selectionCleared } where `options`
 * never exceeds `limit` entries.
 */
export function filterCorrectionCandidates(candidates, filters = {}) {
    if (!Array.isArray(candidates)) throw new Error('Correction candidates are required.');
    candidates.forEach(validateCandidate);
    requireUniqueIds(candidates);
    if (!filters || typeof filters !== 'object') throw new Error('Correction picker filters are required.');
    const { query = '', type = '', from = '', to = '', limit, selectedId = '' } = filters;
    if (!Number.isSafeInteger(limit) || limit <= 0) {
        throw new Error('A positive whole-number render limit is required; refusing to render uncapped.');
    }
    if (type !== '' && !CORRECTION_PICKER_TYPES.includes(type)) {
        throw new Error('Correction picker type filter is unsupported.');
    }
    const fromDate = validateDateFilter(from, 'Correction search start date');
    const toDate = validateDateFilter(to, 'Correction search end date');
    if (fromDate !== '' && toDate !== '' && fromDate > toDate) {
        throw new Error('Correction search start date must not be after the end date; no movement is selected.');
    }
    if (typeof selectedId !== 'string') throw new Error('Selected correction movement ID must be a string.');
    const tokens = queryTokens(query);
    const matched = candidates.filter((item) => {
        if (type !== '' && item.type !== type) return false;
        const effectiveDate = item.effectiveAt.slice(0, 10);
        if (fromDate !== '' && effectiveDate < fromDate) return false;
        if (toDate !== '' && effectiveDate > toDate) return false;
        if (tokens.length === 0) return true;
        const haystack = searchText(item);
        return tokens.every((token) => haystack.includes(token));
    });
    // Exact selection only: an ID that is not a correctable
    // movement in this account is cleared, never substituted, and
    // a single match is never auto-selected.
    const selected = selectedId === '' ? null
        : candidates.find((item) => item.id === selectedId) ?? null;
    const selectionCleared = selectedId !== '' && selected === null;
    const visibleMatches = matched.slice(0, limit);
    let options = visibleMatches;
    let shownMatches = visibleMatches.length;
    let selectedPinned = false;
    if (selected !== null && !visibleMatches.some((item) => item.id === selected.id)) {
        // Keep the exact selection reachable and disclosed instead
        // of silently dropping it behind the filter or render cap.
        selectedPinned = true;
        const selectedMatches = matched.some((item) => item.id === selected.id);
        const head = matched.slice(0, limit - 1);
        options = [selected, ...head];
        shownMatches = head.length + (selectedMatches ? 1 : 0);
    }
    return {
        options,
        total: candidates.length,
        matches: matched.length,
        shownMatches,
        omittedMatches: matched.length - shownMatches,
        limit,
        selected,
        selectedPinned,
        selectionCleared,
    };
}

/** Honest searched / matching / rendered / omitted disclosure. */
export function correctionPickerDisclosure(result) {
    if (!result || !Number.isSafeInteger(result.total) || result.total < 0
        || !Number.isSafeInteger(result.matches) || result.matches < 0 || result.matches > result.total
        || !Number.isSafeInteger(result.shownMatches) || result.shownMatches < 0
        || result.shownMatches > result.matches
        || !Number.isSafeInteger(result.omittedMatches)
        || result.omittedMatches !== result.matches - result.shownMatches
        || !Number.isSafeInteger(result.limit) || result.limit <= 0
        || !Array.isArray(result.options) || result.options.length > result.limit) {
        throw new Error('A valid correction picker result is required for its disclosure.');
    }
    let text;
    if (result.total === 0) {
        text = 'No correctable movements in this cash account yet; nothing can be selected for correction.';
    } else if (result.matches === 0) {
        text = 'No matches among ' + result.total + ' correctable movement(s) searched in this account.'
            + ' Clear or change the search filters; no movement was auto-selected.';
    } else {
        text = 'Showing ' + result.shownMatches + ' of ' + result.matches + ' matching movement(s); '
            + result.total + ' correctable movement(s) in this account were searched, including movements'
            + ' older than the newest ' + result.limit + '.';
        if (result.omittedMatches > 0) {
            text += ' ' + result.omittedMatches + ' matching movement(s) not rendered (render cap)'
                + ' — narrow the search to reach them; none was changed or removed.';
        }
    }
    if (result.selectedPinned) {
        text += ' Your exact selected movement is pinned first because it is outside the current rendered matches.';
    }
    if (result.selectionCleared) {
        text += ' The previous selection was cleared because it is not a correctable movement in this account;'
            + ' no substitute was selected.';
    }
    return text;
}

/**
 * Resolve the submitted correction target against freshly read
 * movements. Anything other than exactly one non-correction
 * movement in the same cash account is refused.
 */
export function resolveCorrectionTarget(movements, cashAccountId, selectedId) {
    if (!Array.isArray(movements)) throw new Error('Cash movements are required to resolve the correction target.');
    requireText(cashAccountId, 'Cash account ID');
    if (typeof selectedId !== 'string' || selectedId.trim() === '') {
        throw new Error('Select the exact movement being corrected; search alone does not select one.');
    }
    const matches = movements.filter((item) => item && typeof item === 'object' && item.id === selectedId);
    if (matches.length === 0) {
        throw new Error('The selected movement no longer exists; re-search and select the exact movement again.');
    }
    if (matches.length > 1) {
        throw new Error('The selected movement ID is ambiguous; refusing to guess which movement to correct.');
    }
    const [target] = matches;
    if (target.cashAccountId !== cashAccountId) {
        throw new Error('The selected movement belongs to a different cash account; select a movement in this account.');
    }
    if (target.type === 'Correction') {
        throw new Error('A correction movement cannot itself be corrected; select the original movement.');
    }
    return validateCandidate(target);
}

/**
 * Option label that distinguishes movements sharing type, date
 * and amount: reference (when recorded), recorded date and the
 * full movement ID are always shown for exact selection.
 */
export function correctionMovementLabel(item, formattedAmount) {
    validateCandidate(item);
    requireText(formattedAmount, 'Formatted cash amount');
    return item.type + ' · ' + item.effectiveAt.slice(0, 10) + ' · ' + formattedAmount
        + (item.externalReference ? ' · ref ' + item.externalReference : '')
        + ' · recorded ' + item.recordedAt.slice(0, 10)
        + ' · id ' + item.id;
}
