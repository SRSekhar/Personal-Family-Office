import { isExactPaiseAmount } from './exact-paise.js';
import { createValidationMemo } from './workspace-snapshot.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function isCalendarDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidCashFlowEntry(entry) {
    return Boolean(entry && typeof entry === 'object'
        && typeof entry.id === 'string' && entry.id.trim() !== ''
        && ['income', 'expense'].includes(entry.type)
        && typeof entry.category === 'string' && entry.category.trim() !== ''
        && typeof entry.description === 'string' && entry.description.trim() !== ''
        && isCalendarDate(entry.date)
        && Number.isFinite(entry.amount) && entry.amount > 0 && isExactPaiseAmount(entry.amount)
        && typeof entry.recurring === 'boolean');
}

/** Find an exact same-day transaction match for an explicit duplicate warning. */
export function findPotentialDuplicateCashFlowEntry(entries, candidate, excludeId = null) {
    if (!Array.isArray(entries)) throw new TypeError('Cash flow entries must be an array.');
    if (!isValidCashFlowEntry(candidate)) throw new TypeError('Candidate must be a valid cash flow transaction.');
    const validated = validateCashFlowEntries(entries);
    const normalizedText = (value) => value.trim().toLocaleLowerCase('en-US');
    return validated.find((entry) => entry.id !== excludeId
        && entry.date === candidate.date
        && entry.type === candidate.type
        && normalizedText(entry.category) === normalizedText(candidate.category)
        && normalizedText(entry.description) === normalizedText(candidate.description)
        && entry.amount === candidate.amount
        && entry.recurring === candidate.recurring) ?? null;
}

const entriesValidationMemo = createValidationMemo();
const budgetsValidationMemo = createValidationMemo();

// Provenance for subset validation (Wave M2, closing the Wave L3
// residual): filterCashFlowEntries returns a fresh array every
// render, so sortCashFlowEntries(filtered) and
// summarizeCashFlow(shown) bypassed the identity memo above and
// re-validated the whole subset (date/paise/trim checks plus a
// fresh copy of every entry) once per render at 100k scale. The
// same applied to ad-hoc subsets built with entries.filter(...)
// for the recurring/month/year category summaries.
//
// Every entry object validateCashFlowEntriesFresh produces is
// frozen at creation and recorded here, so an array composed
// solely of those exact objects is already normalized and valid:
// it can be accepted after only the checks a subset can still
// break (duplicate ids, non-finite totals) instead of full
// per-entry re-validation. Provenance is by object identity in a
// WeakSet, never by shape: a spread/cloned/modified entry, a raw
// parsed entry, or a frozen-but-never-validated entry is not in
// the set and always takes the full fail-closed validation path.
// Because validated copies are frozen before anyone can mutate
// them, membership can never go stale.
const validatedEntryObjects = new WeakSet();
// Frozen arrays this module itself built from validated entries
// (filter/sort results, memoized validation results): membership
// is an O(1) proof the whole array is a valid subset, since the
// frozen array cannot gain or lose entries after registration.
const validatedEntrySubsets = new WeakSet();

function registerValidatedSubset(subset) {
    Object.freeze(subset);
    validatedEntrySubsets.add(subset);
    return subset;
}

/**
 * Memoized on the exact identity of the entries array when it is
 * deep-frozen (Wave L3): the snapshot parse behind app.js renders
 * and the cash-flow workspace's frozen loaded entries validate once
 * instead of once per summary per render; any edit replaces the
 * array and recomputes, and mutable inputs always validate fresh.
 * Memoized results are deep-frozen; treat them as read-only.
 *
 * A subset of already-validated entries (Wave M2) is accepted by
 * provenance instead of re-validation; see validatedEntryObjects.
 * Validated entry objects are frozen; the returned array is
 * read-only when it is a memoized or filter/sort result.
 */
export function validateCashFlowEntries(entries) {
    if (validatedEntrySubsets.has(entries)) return entries;
    const validated = entriesValidationMemo.run([entries],
        () => validateCashFlowSubsetOrFresh(entries));
    // A frozen result cannot change under its identity, so it is
    // itself a proven subset for later calls. A mutable fresh
    // result is not registered: its caller could still push an
    // unvalidated entry, which the element check must then catch.
    if (Object.isFrozen(validated)) validatedEntrySubsets.add(validated);
    return validated;
}

function validateCashFlowSubsetOrFresh(entries) {
    if (!Array.isArray(entries) || entries.length === 0
        || !entries.every((entry) => validatedEntryObjects.has(entry))) {
        return validateCashFlowEntriesFresh(entries);
    }
    const seen = new Set();
    let income = 0;
    let expenses = 0;
    for (const entry of entries) {
        if (seen.has(entry.id)) {
            throw new Error('The cash flow ledger contains an invalid or duplicate transaction.');
        }
        seen.add(entry.id);
        if (entry.type === 'income') income += entry.amount;
        else expenses += entry.amount;
        if (!Number.isFinite(income) || !Number.isFinite(expenses)) {
            throw new Error('Cash flow totals exceed the supported numeric range.');
        }
    }
    return entries;
}

function validateCashFlowEntriesFresh(entries) {
    if (!Array.isArray(entries)) throw new Error('Cash flow ledger must be an array.');
    const seen = new Set();
    let income = 0;
    let expenses = 0;
    const validated = entries.map((entry) => {
        if (!isValidCashFlowEntry(entry) || seen.has(entry.id)) {
            throw new Error('The cash flow ledger contains an invalid or duplicate transaction.');
        }
        seen.add(entry.id);
        if (entry.type === 'income') income += entry.amount;
        else expenses += entry.amount;
        if (!Number.isFinite(income) || !Number.isFinite(expenses)) {
            throw new Error('Cash flow totals exceed the supported numeric range.');
        }
        // Frozen at creation and recorded by identity (Wave M2):
        // subsets of these exact objects need no re-validation,
        // and freezing first means membership can never go stale
        // through a later mutation. The caller's input entries
        // are untouched and stay mutable.
        const validatedEntry = Object.freeze({
            id: entry.id, date: entry.date, type: entry.type,
            category: entry.category.trim(), description: entry.description.trim(),
            amount: entry.amount, recurring: entry.recurring
        });
        validatedEntryObjects.add(validatedEntry);
        return validatedEntry;
    });
    return validated;
}

export function validateCashFlowBudgets(value) {
    return budgetsValidationMemo.run([value],
        () => validateCashFlowBudgetsFresh(value));
}

function validateCashFlowBudgetsFresh(value) {
    if (!Array.isArray(value)) throw new Error('Saved budgets must be a list.');
    const seen = new Set();
    return value.map((budget) => {
        if (!budget || typeof budget !== 'object'
            || typeof budget.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(budget.month)
            || typeof budget.category !== 'string' || budget.category.trim().length < 1 || budget.category.trim().length > 60
            || typeof budget.amount !== 'number' || !Number.isFinite(budget.amount) || budget.amount <= 0
            || !isExactPaiseAmount(budget.amount)) {
            throw new Error('Saved budgets contain an invalid month, category, or positive amount.');
        }
        const category = budget.category.trim();
        const key = budget.month + '|' + category.toLocaleLowerCase('en-US');
        if (seen.has(key)) throw new Error('Saved budgets contain duplicate month/category entries.');
        seen.add(key);
        return { month: budget.month, category, amount: budget.amount };
    });
}

export function summarizeCashFlow(entries, period = 'all') {
    if (period !== 'all' && (typeof period !== 'string' || !PERIOD_PATTERN.test(period))) {
        throw new RangeError('Period must be "all" or a valid YYYY-MM month.');
    }
    const selected = validateCashFlowEntries(entries).filter((entry) =>
        period === 'all' || entry.date.startsWith(period));
    let income = 0;
    let expenses = 0;
    for (const entry of selected) {
        if (entry.type === 'income') income += entry.amount;
        else expenses += entry.amount;
        if (!Number.isFinite(income) || !Number.isFinite(expenses)) {
            throw new RangeError('Cash flow totals exceed the supported numeric range.');
        }
    }
    const net = income - expenses;
    if (!Number.isFinite(net)) throw new RangeError('Net cash flow exceeds the supported numeric range.');
    return { period, income, expenses, net, transactionCount: selected.length };
}

export function calculateCashFlowSavingsRate(income, expenses) {
    if (!Number.isFinite(income) || income < 0 || !Number.isFinite(expenses) || expenses < 0) {
        throw new RangeError('Income and expenses must be finite, non-negative amounts.');
    }
    if (income === 0) return null;
    const rate = ((income - expenses) / income) * 100;
    if (!Number.isFinite(rate)) throw new RangeError('Cash flow savings rate exceeds the supported numeric range.');
    return rate;
}

export function summarizeCashFlowByCategory(entries, period = 'all') {
    if (period !== 'all' && (typeof period !== 'string' || !PERIOD_PATTERN.test(period))) {
        throw new RangeError('Period must be "all" or a valid YYYY-MM month.');
    }
    const selected = validateCashFlowEntries(entries).filter((entry) =>
        period === 'all' || entry.date.startsWith(period));
    const categories = new Map();
    for (const entry of selected) {
        let summary = categories.get(entry.category);
        if (!summary) {
            summary = { category: entry.category, income: 0, expenses: 0, transactionCount: 0 };
            categories.set(entry.category, summary);
        }
        if (entry.type === 'income') summary.income += entry.amount;
        else summary.expenses += entry.amount;
        summary.transactionCount += 1;
        if (!Number.isFinite(summary.income) || !Number.isFinite(summary.expenses)) {
            throw new RangeError('Cash flow category totals exceed the supported numeric range.');
        }
    }
    const result = [...categories.values()].map((summary) => {
        const net = summary.income - summary.expenses;
        const activity = summary.income + summary.expenses;
        if (!Number.isFinite(net) || !Number.isFinite(activity)) {
            throw new RangeError('Cash flow category totals exceed the supported numeric range.');
        }
        return { ...summary, net, activity };
    });
    return result.sort((a, b) => b.activity - a.activity || a.category.localeCompare(b.category))
        .map((summary) => ({
            category: summary.category, income: summary.income, expenses: summary.expenses,
            transactionCount: summary.transactionCount, net: summary.net
        }));
}

export function summarizeCashFlowByMonth(entries) {
    const months = new Map();
    for (const entry of validateCashFlowEntries(entries)) {
        const month = entry.date.slice(0, 7);
        let summary = months.get(month);
        if (!summary) {
            summary = { month, income: 0, expenses: 0, transactionCount: 0 };
            months.set(month, summary);
        }
        if (entry.type === 'income') summary.income += entry.amount;
        else summary.expenses += entry.amount;
        summary.transactionCount += 1;
        if (!Number.isFinite(summary.income) || !Number.isFinite(summary.expenses)) {
            throw new RangeError('Monthly cash flow totals exceed the supported numeric range.');
        }
    }
    return [...months.values()]
        .map((summary) => {
            const net = summary.income - summary.expenses;
            if (!Number.isFinite(net)) {
                throw new RangeError('Monthly net cash flow exceeds the supported numeric range.');
            }
            return { ...summary, net };
        })
        .sort((a, b) => b.month.localeCompare(a.month));
}

export function summarizeCashFlowByYear(entries) {
    const years = new Map();
    for (const summary of summarizeCashFlowByMonth(entries)) {
        const year = summary.month.slice(0, 4);
        let annual = years.get(year);
        if (!annual) {
            annual = { year, income: 0, expenses: 0, transactionCount: 0 };
            years.set(year, annual);
        }
        annual.income += summary.income;
        annual.expenses += summary.expenses;
        annual.transactionCount += summary.transactionCount;
        if (!Number.isFinite(annual.income) || !Number.isFinite(annual.expenses)) {
            throw new RangeError('Annual cash flow totals exceed the supported numeric range.');
        }
    }
    return [...years.values()].map((summary) => {
        const net = summary.income - summary.expenses;
        if (!Number.isFinite(net)) {
            throw new RangeError('Annual net cash flow exceeds the supported numeric range.');
        }
        return { ...summary, net };
    }).sort((a, b) => b.year.localeCompare(a.year));
}

/**
 * The one shared CSV cell renderer for cash-flow exports: every cell
 * is double-quoted with embedded quotes doubled, and text that a
 * spreadsheet could read as a formula (leading `=`, `+`, `-`, `@` or
 * `'` after optional leading whitespace) is prefixed with a single
 * quote. Numeric values are already validated data, so negative
 * totals remain numeric. Export builders must use this instead of
 * hand-rolling quoting, which is how the annual-comparison export
 * shipped category text unescaped.
 */
export function cashFlowCsvCell(value) {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^[=+@\-']/.test(text.trimStart())) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
}

const csvCell = cashFlowCsvCell;

export function sortCashFlowEntries(entries, order = 'date-newest') {
    const comparators = {
        'date-newest': (a, b) => b.date.localeCompare(a.date),
        'date-oldest': (a, b) => a.date.localeCompare(b.date),
        'amount-high': (a, b) => b.amount - a.amount,
        'amount-low': (a, b) => a.amount - b.amount,
        'category-az': (a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: 'base' })
    };
    if (!Object.hasOwn(comparators, order)) {
        throw new RangeError('Order must be date-newest, date-oldest, amount-high, amount-low, or category-az.');
    }
    // Copy before sorting: a memoized validated result is frozen
    // and shared between renders, so it must never be sorted in place.
    // The sorted copy is frozen and registered as a validated
    // subset (Wave M2), so summarizeCashFlow(shown) and the CSV
    // exports accept it by identity instead of re-validating it.
    return registerValidatedSubset([...validateCashFlowEntries(entries)].sort((a, b) => comparators[order](a, b)
        || b.date.localeCompare(a.date)
        || a.description.localeCompare(b.description)
        || a.id.localeCompare(b.id)));
}

export function filterCashFlowEntries(entries, {
    period = 'all', type = 'all', recurring = 'all', category = null,
    fromDate = '', toDate = '', minAmount = null, maxAmount = null, search = ''
} = {}) {
    if (period !== 'all' && (typeof period !== 'string' || !PERIOD_PATTERN.test(period))) {
        throw new RangeError('Period must be "all" or a valid YYYY-MM month.');
    }
    if (!['all', 'income', 'expense'].includes(type)) {
        throw new RangeError('Type must be "all", "income", or "expense".');
    }
    if (!['all', 'recurring', 'one-time'].includes(recurring)) {
        throw new RangeError('Frequency must be "all", "recurring", or "one-time".');
    }
    if (category !== null && (typeof category !== 'string' || category.trim() === '')) {
        throw new TypeError('Category must be null or a non-empty category name.');
    }
    if (typeof fromDate !== 'string' || (fromDate !== '' && !isCalendarDate(fromDate))) {
        throw new RangeError('Start date must be empty or a valid YYYY-MM-DD date.');
    }
    if (typeof toDate !== 'string' || (toDate !== '' && !isCalendarDate(toDate))) {
        throw new RangeError('End date must be empty or a valid YYYY-MM-DD date.');
    }
    if (fromDate && toDate && fromDate > toDate) {
        throw new RangeError('Start date must be on or before end date.');
    }
    if (minAmount !== null && (typeof minAmount !== 'number' || !Number.isFinite(minAmount) || minAmount < 0)) {
        throw new RangeError('Minimum amount must be empty or a finite number greater than or equal to zero.');
    }
    if (maxAmount !== null && (typeof maxAmount !== 'number' || !Number.isFinite(maxAmount) || maxAmount < 0)) {
        throw new RangeError('Maximum amount must be empty or a finite number greater than or equal to zero.');
    }
    if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
        throw new RangeError('Minimum amount must be less than or equal to maximum amount.');
    }
    if (typeof search !== 'string') throw new TypeError('Search must be a string.');
    const query = search.trim().toLowerCase();
    // Frozen and registered as a validated subset (Wave M2): the
    // fresh array identity defeated the Wave L3 memo, so the
    // sort/summarize/export calls downstream re-validated the
    // whole subset per render. Elements are the validated entry
    // objects themselves, already normalized.
    return registerValidatedSubset(validateCashFlowEntries(entries)
        .filter((entry) => (period === 'all' || entry.date.startsWith(period))
            && (type === 'all' || entry.type === type)
            && (recurring === 'all' || entry.recurring === (recurring === 'recurring'))
            && (category === null || entry.category === category)
            && (!fromDate || entry.date >= fromDate)
            && (!toDate || entry.date <= toDate)
            && (minAmount === null || entry.amount >= minAmount)
            && (maxAmount === null || entry.amount <= maxAmount)
            && (!query || [entry.date, entry.category, entry.description]
                .some((value) => value.toLowerCase().includes(query))))
        .sort((a, b) => b.date.localeCompare(a.date)
            || a.description.localeCompare(b.description)
            || a.id.localeCompare(b.id)));
}

export function cashFlowFilteredSummaryToCsv(entries) {
    const summary = summarizeCashFlow(entries);
    return [
        ['income', 'expenses', 'net', 'savings_rate_percent', 'transaction_count'],
        [
            summary.income,
            summary.expenses,
            summary.net,
            calculateCashFlowSavingsRate(summary.income, summary.expenses) ?? '',
            summary.transactionCount
        ]
    ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function cashFlowMonthlySummaryToCsv(entries) {
    const summaries = summarizeCashFlowByMonth(entries);
    return [
        ['month', 'income', 'expenses', 'net', 'savings_rate_percent', 'transaction_count'],
        ...summaries.map((summary) => [
            summary.month,
            summary.income,
            summary.expenses,
            summary.net,
            calculateCashFlowSavingsRate(summary.income, summary.expenses) ?? '',
            summary.transactionCount
        ])
    ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function cashFlowAnnualSummaryToCsv(entries) {
    const summaries = summarizeCashFlowByYear(entries);
    return [
        ['year', 'income', 'expenses', 'net', 'savings_rate_percent', 'transaction_count'],
        ...summaries.map((summary) => [
            summary.year,
            summary.income,
            summary.expenses,
            summary.net,
            calculateCashFlowSavingsRate(summary.income, summary.expenses) ?? '',
            summary.transactionCount
        ])
    ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function cashFlowToCsv(entries) {
    const rows = validateCashFlowEntries(entries).map((entry) => [
        entry.date, entry.type, entry.category, entry.description, entry.amount, entry.recurring ? 'true' : 'false'
    ]);
    return [
        ['date', 'type', 'category', 'description', 'amount', 'recurring'],
        ...rows
    ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function cashFlowCategorySummaryToCsv(entries, period = 'all') {
    const summaries = summarizeCashFlowByCategory(entries, period);
    const totalExpenses = summaries.reduce((total, summary) => total + summary.expenses, 0);
    return [
        ['category', 'income', 'expenses', 'expense_share_percent', 'net', 'transaction_count'],
        ...summaries.map((summary) => [
            summary.category,
            summary.income,
            summary.expenses,
            totalExpenses === 0 ? '' : (summary.expenses / totalExpenses) * 100,
            summary.net,
            summary.transactionCount
        ])
    ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
