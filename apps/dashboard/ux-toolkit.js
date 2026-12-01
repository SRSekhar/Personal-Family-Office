/**
 * Shared product-UX toolkit for the Mission 7 dashboard.
 *
 * One canonical home for the small behaviours every view repeats:
 * Indian-rupee formatting, HTML escaping, paginated tables, search /
 * sort state, and form validation. Pure functions are unit-tested in
 * `ux-toolkit.test.js`; the DOM helpers only touch nodes the caller
 * passes in, so views keep ownership of their own markup.
 *
 * Money rule, unchanged from the rest of the dashboard: amounts are
 * integer paise in the data layer. A decimal-rupee input is accepted
 * only when it converts to a whole number of paise — never rounded,
 * never silently truncated.
 */

const INR_FORMAT = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
});

const INR_PAISE_FORMAT = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

const PERCENT_FORMAT = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 1,
});

export function formatInr(rupees) {
    if (typeof rupees !== 'number' || !Number.isFinite(rupees)) {
        throw new RangeError('Rupee amount must be a finite number.');
    }
    return INR_FORMAT.format(rupees);
}

export function formatInrPaise(minorUnits) {
    if (typeof minorUnits !== 'number' || !Number.isInteger(minorUnits)) {
        throw new RangeError('Paise amount must be an integer number of paise.');
    }
    return INR_PAISE_FORMAT.format(minorUnits / 100);
}

export function formatPercent(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError('Percent value must be a finite number.');
    }
    return PERCENT_FORMAT.format(value * 100) + '%';
}

export function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

export const DEFAULT_PAGE_SIZE = 10;

export function paginate(items, page = 1, pageSize = DEFAULT_PAGE_SIZE) {
    if (!Array.isArray(items)) throw new TypeError('Paginated items must be an array.');
    if (!Number.isInteger(pageSize) || pageSize < 1) {
        throw new RangeError('Page size must be a positive integer.');
    }
    const total = items.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, Number.isInteger(page) ? page : 1), pageCount);
    const start = (safePage - 1) * pageSize;
    return {
        pageItems: items.slice(start, start + pageSize),
        page: safePage,
        pageCount,
        total,
        firstItem: total === 0 ? 0 : start + 1,
        lastItem: Math.min(total, start + pageSize),
    };
}

/**
 * Page numbers for a pager control. Returns numbers and the string
 * '…' where a run of pages is elided. Always includes the first and
 * last page and up to two neighbours of the current page.
 */
export function pageList(page, pageCount) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageCount) || pageCount < 1 || page > pageCount) {
        throw new RangeError('Page and page count must be positive integers with page within range.');
    }
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
    const wanted = new Set([1, 2, pageCount - 1, pageCount, page - 1, page, page + 1]);
    const sorted = [...wanted].filter((candidate) => candidate >= 1 && candidate <= pageCount).sort((a, b) => a - b);
    const result = [];
    for (const candidate of sorted) {
        if (result.length > 0 && candidate - result[result.length - 1] > 1) result.push('…');
        result.push(candidate);
    }
    return result;
}

export function validateRequiredString(value, label) {
    if (typeof value !== 'string' || value.trim() === '') return label + ' is required.';
    return null;
}

export function validateOptionalString(value, label, maxLength = 200) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') return label + ' must be text.';
    if (value.trim() === '') return label + ' must not be blank when provided.';
    if (value.length > maxLength) return label + ' must be at most ' + maxLength + ' characters.';
    return null;
}

/**
 * Parses a decimal-rupee amount into integer paise. Returns
 * `{ paise }` or `{ error }`; a non-whole-paise amount, a negative
 * amount (unless `allowNegative`), or unparseable text is an error,
 * never a rounded value.
 */
export function parseRupeesToPaise(raw, label, { allowNegative = false } = {}) {
    if (typeof raw !== 'string' || raw.trim() === '') return { error: label + ' is required.' };
    const cleaned = raw.replaceAll(/[₹,\s]/g, '');
    if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
        return { error: label + ' must be a rupee amount with at most two decimal places.' };
    }
    const negative = cleaned.startsWith('-');
    const digits = negative ? cleaned.slice(1) : cleaned;
    const [whole, fraction = ''] = digits.split('.');
    const paise = (Number(whole) * 100 + Number((fraction + '00').slice(0, 2))) * (negative ? -1 : 1);
    if (!Number.isInteger(paise)) return { error: label + ' must be a whole number of paise.' };
    if (!allowNegative && paise < 0) return { error: label + ' must not be negative.' };
    if (paise === 0) return { error: label + ' must be greater than zero.' };
    return { paise };
}

export function validateIsoDate(raw, label) {
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return label + ' must be a date (YYYY-MM-DD).';
    const [year, month, day] = raw.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return label + ' must be a real calendar date.';
    }
    return null;
}

export function validateSelect(value, allowed, label) {
    if (!allowed.includes(value)) return label + ' must be one of: ' + allowed.join(', ') + '.';
    return null;
}

/** Shows one of a view's loading / empty / error / content states. */
export function setViewState({ loading, empty, error, content, state }) {
    const show = (node, visible) => { if (node) node.hidden = !visible; };
    show(loading, state === 'loading');
    show(empty, state === 'empty');
    show(error, state === 'error');
    show(content, state === 'ready');
}

/** Renders a pager into a container element. Calls `onPage` on clicks. */
export function renderPager(container, { page, pageCount, total, pageSize, onPage }) {
    if (!container) return;
    container.replaceChildren();
    if (pageCount <= 1) {
        const note = document.createElement('span');
        note.className = 'pager-note';
        note.textContent = total === 0 ? 'No records.' : total + ' record' + (total === 1 ? '' : 's') + '.';
        container.append(note);
        return;
    }
    const info = document.createElement('span');
    info.className = 'pager-note';
    info.textContent = 'Page ' + page + ' of ' + pageCount + ' · ' + total + ' records · ' + pageSize + ' per page';
    container.append(info);
    const nav = document.createElement('div');
    nav.className = 'pager-buttons';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Change page');
    for (const entry of pageList(page, pageCount)) {
        if (entry === '…') {
            const gap = document.createElement('span');
            gap.className = 'pager-gap';
            gap.textContent = '…';
            gap.setAttribute('aria-hidden', 'true');
            nav.append(gap);
            continue;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button button-secondary button-small pager-button';
        button.textContent = String(entry);
        button.disabled = entry === page;
        button.setAttribute('aria-current', entry === page ? 'page' : 'false');
        button.addEventListener('click', () => onPage(entry));
        nav.append(button);
    }
    container.append(nav);
}
