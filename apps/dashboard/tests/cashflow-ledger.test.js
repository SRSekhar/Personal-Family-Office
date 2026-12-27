import { describe, expect, it } from 'vitest';
import {
    calculateCashFlowSavingsRate,
    cashFlowAnnualSummaryToCsv,
    cashFlowCsvCell,
    cashFlowCategorySummaryToCsv,
    cashFlowFilteredSummaryToCsv,
    cashFlowMonthlySummaryToCsv,
    cashFlowToCsv,
    filterCashFlowEntries,
    findPotentialDuplicateCashFlowEntry,
    isValidCashFlowEntry,
    sortCashFlowEntries,
    summarizeCashFlow,
    summarizeCashFlowByCategory,
    summarizeCashFlowByMonth,
    summarizeCashFlowByYear,
    validateCashFlowBudgets,
    validateCashFlowEntries
} from '../cashflow-ledger.js';
import { parseCashFlowCsv } from '../cashflow.js';
import { deepFreeze } from '../workspace-snapshot.js';

const entries = [
    { id: 'i-1', date: '2026-10-01', type: 'income', category: 'Salary', description: 'Monthly salary', amount: 100000, recurring: true },
    { id: 'e-1', date: '2026-10-03', type: 'expense', category: 'Housing', description: 'Rent', amount: 20000, recurring: true },
    { id: 'e-2', date: '2026-09-28', type: 'expense', category: 'Food', description: 'Groceries', amount: 2500, recurring: false }
];

describe('cash flow ledger validation', () => {
    it('accepts valid transaction records', () => {
        expect(entries.every(isValidCashFlowEntry)).toBe(true);
        expect(validateCashFlowEntries(entries)).toEqual(entries);
    });

    it.each([
        ['invalid date', { date: '2026-02-29' }],
        ['empty category', { category: '  ' }],
        ['zero amount', { amount: 0 }],
        ['negative amount', { amount: -1 }],
        ['invalid type', { type: 'transfer' }],
        ['invalid recurring flag', { recurring: 'yes' }]
    ])('rejects an entry with %s', (_label, change) => {
        expect(isValidCashFlowEntry({ ...entries[0], ...change })).toBe(false);
        expect(() => validateCashFlowEntries([{ ...entries[0], ...change }])).toThrow('invalid or duplicate');
    });

    it('rejects duplicate IDs and non-array imports', () => {
        expect(() => validateCashFlowEntries([entries[0], entries[0]])).toThrow('invalid or duplicate');
        expect(() => validateCashFlowEntries({})).toThrow('must be an array');
    });
});

describe('cash flow duplicate detection', () => {
    it('finds an exact transaction match regardless of category and description casing or surrounding whitespace', () => {
        expect(findPotentialDuplicateCashFlowEntry(entries, {
            ...entries[1], id: 'new-id', category: ' housing ', description: ' RENT '
        })).toEqual(entries[1]);
    });

    it('does not flag legitimate differences and excludes the record being edited', () => {
        expect(findPotentialDuplicateCashFlowEntry(entries, { ...entries[1], id: 'new-id', date: '2026-10-04' })).toBeNull();
        expect(findPotentialDuplicateCashFlowEntry(entries, { ...entries[1], id: 'new-id', amount: 20001 })).toBeNull();
        expect(findPotentialDuplicateCashFlowEntry(entries, entries[1], entries[1].id)).toBeNull();
    });

    it('rejects invalid candidate or ledger data', () => {
        expect(() => findPotentialDuplicateCashFlowEntry({}, entries[0])).toThrow('must be an array');
        expect(() => findPotentialDuplicateCashFlowEntry(entries, { ...entries[0], amount: 0 })).toThrow('valid cash flow transaction');
        expect(() => findPotentialDuplicateCashFlowEntry([{ ...entries[0], amount: 0 }], entries[0])).toThrow('invalid or duplicate');
    });
});

describe('cash flow transaction sorting', () => {
    it('sorts by date, amount, and category with deterministic tie-breaking', () => {
        expect(sortCashFlowEntries(entries, 'date-newest').map((entry) => entry.id))
            .toEqual(['e-1', 'i-1', 'e-2']);
        expect(sortCashFlowEntries(entries, 'date-oldest').map((entry) => entry.id))
            .toEqual(['e-2', 'i-1', 'e-1']);
        expect(sortCashFlowEntries(entries, 'amount-high').map((entry) => entry.id))
            .toEqual(['i-1', 'e-1', 'e-2']);
        expect(sortCashFlowEntries(entries, 'amount-low').map((entry) => entry.id))
            .toEqual(['e-2', 'e-1', 'i-1']);
        expect(sortCashFlowEntries(entries, 'category-az').map((entry) => entry.id))
            .toEqual(['e-2', 'e-1', 'i-1']);
    });

    it('rejects unsupported sort orders and invalid transaction lists', () => {
        expect(() => sortCashFlowEntries(entries, 'random')).toThrow('Order must be');
        expect(() => sortCashFlowEntries([{}])).toThrow('invalid or duplicate');
    });
});

describe('cash flow summaries', () => {
    it('summarizes the selected month without mixing other months', () => {
        expect(summarizeCashFlow(entries, '2026-10')).toEqual({
            period: '2026-10', income: 100000, expenses: 20000, net: 80000, transactionCount: 2
        });
    });

    it('summarizes all entries and supports empty ledgers', () => {
        expect(summarizeCashFlow(entries)).toMatchObject({ income: 100000, expenses: 22500, net: 77500, transactionCount: 3 });
        expect(summarizeCashFlow([])).toMatchObject({ income: 0, expenses: 0, net: 0, transactionCount: 0 });
    });

    it('groups income and expenses by category for the selected period', () => {
        expect(summarizeCashFlowByCategory(entries, '2026-10')).toEqual([
            { category: 'Salary', income: 100000, expenses: 0, transactionCount: 1, net: 100000 },
            { category: 'Housing', income: 0, expenses: 20000, transactionCount: 1, net: -20000 }
        ]);
        expect(summarizeCashFlowByCategory(entries, 'all')).toHaveLength(3);
        expect(summarizeCashFlowByCategory([], 'all')).toEqual([]);
    });

    it('filters transactions by period, type, and case-insensitive text, then sorts deterministically', () => {
        expect(filterCashFlowEntries(entries, { period: '2026-10', type: 'expense' }).map((entry) => entry.id))
            .toEqual(['e-1']);
        expect(filterCashFlowEntries(entries, { search: 'GROCERIES' }).map((entry) => entry.id))
            .toEqual(['e-2']);
        expect(filterCashFlowEntries(entries, { search: '2026-10-01' }).map((entry) => entry.id))
            .toEqual(['i-1']);
        expect(filterCashFlowEntries(entries, { type: 'income' }).map((entry) => entry.id))
            .toEqual(['i-1']);
        expect(filterCashFlowEntries(entries, { recurring: 'recurring' }).map((entry) => entry.id))
            .toEqual(['e-1', 'i-1']);
        expect(filterCashFlowEntries(entries, { recurring: 'one-time' }).map((entry) => entry.id))
            .toEqual(['e-2']);
        expect(filterCashFlowEntries(entries, { category: 'Housing' }).map((entry) => entry.id))
            .toEqual(['e-1']);
        expect(filterCashFlowEntries(entries, { category: 'Housing', type: 'income' })).toEqual([]);
        expect(filterCashFlowEntries([{ ...entries[0], category: 'all' }], { category: 'all' }).map((entry) => entry.id))
            .toEqual(['i-1']);
        expect(filterCashFlowEntries(entries, { fromDate: '2026-10-01' }).map((entry) => entry.id))
            .toEqual(['e-1', 'i-1']);
        expect(filterCashFlowEntries(entries, { toDate: '2026-10-01' }).map((entry) => entry.id))
            .toEqual(['i-1', 'e-2']);
        expect(filterCashFlowEntries(entries, { fromDate: '2026-10-01', toDate: '2026-10-01' }).map((entry) => entry.id))
            .toEqual(['i-1']);
        expect(filterCashFlowEntries(entries, { minAmount: 20000 }).map((entry) => entry.id))
            .toEqual(['e-1', 'i-1']);
        expect(filterCashFlowEntries(entries, { maxAmount: 3000 }).map((entry) => entry.id))
            .toEqual(['e-2']);
        expect(filterCashFlowEntries(entries, { minAmount: 2500, maxAmount: 20000 }).map((entry) => entry.id))
            .toEqual(['e-1', 'e-2']);
        expect(filterCashFlowEntries(entries, { search: 'no match' })).toEqual([]);
    });

    it('rejects invalid transaction filter options', () => {
        expect(() => filterCashFlowEntries(entries, { period: '2026-13' })).toThrow('valid YYYY-MM');
        expect(() => filterCashFlowEntries(entries, { type: 'transfer' })).toThrow('Type must be');
        expect(() => filterCashFlowEntries(entries, { recurring: 'sometimes' })).toThrow('Frequency must be');
        expect(() => filterCashFlowEntries(entries, { category: '' })).toThrow('Category must be');
        expect(() => filterCashFlowEntries(entries, { category: 12 })).toThrow('Category must be');
        expect(() => filterCashFlowEntries(entries, { fromDate: '2026-02-29' })).toThrow('Start date must be');
        expect(() => filterCashFlowEntries(entries, { toDate: '2026-13-01' })).toThrow('End date must be');
        expect(() => filterCashFlowEntries(entries, { fromDate: '2026-10-03', toDate: '2026-10-01' })).toThrow('on or before');
        expect(() => filterCashFlowEntries(entries, { minAmount: -1 })).toThrow('Minimum amount');
        expect(() => filterCashFlowEntries(entries, { minAmount: Number.NaN })).toThrow('Minimum amount');
        expect(() => filterCashFlowEntries(entries, { minAmount: 1001, maxAmount: 1000 })).toThrow('less than or equal');
        expect(() => filterCashFlowEntries(entries, { maxAmount: Number.POSITIVE_INFINITY })).toThrow('Maximum amount');
        expect(() => filterCashFlowEntries(entries, { minAmount: 100, maxAmount: 99 })).toThrow('less than or equal');
        expect(() => filterCashFlowEntries(entries, { search: 12 })).toThrow('Search must be a string');
    });

    it('rejects invalid category-summary periods and aggregate overflow', () => {
        expect(() => summarizeCashFlow(entries, '2026-13')).toThrow('valid YYYY-MM');
        expect(() => summarizeCashFlowByCategory(entries, '2026-13')).toThrow('valid YYYY-MM');
        expect(() => summarizeCashFlow([
            { ...entries[0], amount: Number.MAX_VALUE },
            { ...entries[1], type: 'income', amount: Number.MAX_VALUE, id: 'i-2' }
        ])).toThrow('supported numeric range');
        expect(() => summarizeCashFlowByCategory([
            { ...entries[0], amount: Number.MAX_VALUE },
            { ...entries[0], id: 'e-1', type: 'expense', amount: Number.MAX_VALUE }
        ])).toThrow('category totals');
    });
});

describe('cash flow annual summaries', () => {
    it('aggregates annual totals from recorded transactions and sorts years newest first', () => {
        expect(summarizeCashFlowByYear([
            ...entries,
            { id: 'i-2', date: '2025-01-10', type: 'income', category: 'Salary', description: 'Prior year', amount: 50000, recurring: true },
            { id: 'e-3', date: '2025-06-10', type: 'expense', category: 'Food', description: 'Prior year food', amount: 10000, recurring: false }
        ])).toEqual([
            { year: '2026', income: 100000, expenses: 22500, transactionCount: 3, net: 77500 },
            { year: '2025', income: 50000, expenses: 10000, transactionCount: 2, net: 40000 }
        ]);
    });

    it('returns no annual summaries for an empty ledger', () => {
        expect(summarizeCashFlowByYear([])).toEqual([]);
    });
});

describe('cash flow monthly summaries', () => {
    it('groups dated transactions by month and sorts newest month first', () => {
        expect(summarizeCashFlowByMonth(entries)).toEqual([
            { month: '2026-10', income: 100000, expenses: 20000, transactionCount: 2, net: 80000 },
            { month: '2026-09', income: 0, expenses: 2500, transactionCount: 1, net: -2500 }
        ]);
    });

    it('returns no months for an empty ledger and rejects invalid ledger data', () => {
        expect(summarizeCashFlowByMonth([])).toEqual([]);
        expect(() => summarizeCashFlowByMonth([{ ...entries[0], amount: Number.POSITIVE_INFINITY }]))
            .toThrow('invalid or duplicate transaction');
    });
});

describe('cash flow savings rate', () => {
    it('calculates the net share of income and permits a negative rate', () => {
        expect(calculateCashFlowSavingsRate(100000, 20000)).toBe(80);
        expect(calculateCashFlowSavingsRate(100000, 125000)).toBe(-25);
    });

    it('returns null when income is zero and rejects invalid amounts', () => {
        expect(calculateCashFlowSavingsRate(0, 100)).toBeNull();
        expect(() => calculateCashFlowSavingsRate(-1, 0)).toThrow('finite, non-negative');
        expect(() => calculateCashFlowSavingsRate(100, Number.POSITIVE_INFINITY)).toThrow('finite, non-negative');
    });
});

describe('cash flow filtered summary CSV export', () => {
    it('exports totals for only the supplied visible entries with a machine-readable savings rate', () => {
        expect(cashFlowFilteredSummaryToCsv([entries[0], entries[1]])).toBe(
            '"income","expenses","net","savings_rate_percent","transaction_count"\r\n'
            + '"100000","20000","80000","80","2"\r\n'
        );
    });

    it('leaves the savings rate empty when filtered income is zero', () => {
        expect(cashFlowFilteredSummaryToCsv([entries[1]])).toBe(
            '"income","expenses","net","savings_rate_percent","transaction_count"\r\n'
            + '"0","20000","-20000","","1"\r\n'
        );
    });
});

describe('cash flow CSV export', () => {
    it('exports a month-grouped summary with fixed, machine-readable columns', () => {
        expect(cashFlowMonthlySummaryToCsv(entries)).toBe(
            '"month","income","expenses","net","savings_rate_percent","transaction_count"\r\n'
            + '"2026-10","100000","20000","80000","80","2"\r\n'
            + '"2026-09","0","2500","-2500","","1"\r\n'
        );
        expect(cashFlowMonthlySummaryToCsv([])).toBe(
            '"month","income","expenses","net","savings_rate_percent","transaction_count"\r\n'
        );
    });

    it('quotes fields and neutralizes spreadsheet formula-like text', () => {
        const csv = cashFlowToCsv([{ ...entries[0], description: '=IMPORTDATA("https://example.invalid")' }]);
        expect(csv).toContain('"date","type","category","description","amount","recurring"');
        expect(csv).toContain('"\'=IMPORTDATA(""https://example.invalid"")"');
    });
});

describe('annual cash-flow summary CSV', () => {
    it('aggregates recorded transactions by year in descending order and calculates annual savings rate', () => {
        const csv = cashFlowAnnualSummaryToCsv([
            ...entries,
            { id: 'i-2', date: '2025-01-10', type: 'income', category: 'Salary', description: 'Prior year', amount: 50000, recurring: true },
            { id: 'e-3', date: '2025-06-10', type: 'expense', category: 'Food', description: 'Prior year food', amount: 10000, recurring: false }
        ]);
        expect(csv).toBe(
            '"year","income","expenses","net","savings_rate_percent","transaction_count"\r\n'
            + '"2026","100000","22500","77500","77.5","3"\r\n'
            + '"2025","50000","10000","40000","80","2"\r\n'
        );
    });

    it('shared cell escapes formula-like annual-comparison category text', () => {
        // The annual-comparison export renders category rows through
        // cashFlowCsvCell; formula-like categories must be neutralised
        // exactly like every other cash-flow export.
        expect(cashFlowCsvCell('=HYPERLINK("https://example.invalid","x")'))
            .toBe('"\'=HYPERLINK(""https://example.invalid"",""x"")"');
        expect(cashFlowCsvCell('  @SUM(1+1)')).toBe('"\'  @SUM(1+1)"');
        expect(cashFlowCsvCell('+2+2')).toBe('"\'+2+2"');
        expect(cashFlowCsvCell('-2+2')).toBe('"\'-2+2"');
        expect(cashFlowCsvCell(-20000)).toBe('"-20000"');
        expect(cashFlowCsvCell('')).toBe('""');
        expect(cashFlowCsvCell(null)).toBe('""');
    });

    it('exports a header-only CSV when there are no transactions and leaves savings rate empty when income is zero', () => {
        expect(cashFlowAnnualSummaryToCsv([])).toBe(
            '"year","income","expenses","net","savings_rate_percent","transaction_count"\r\n'
        );
        expect(cashFlowAnnualSummaryToCsv([entries[1]])).toContain('"2026","0","20000","-20000","","1"');
    });
});

describe('cash flow category summary CSV export', () => {
    it('exports selected-period category totals and transaction counts in deterministic order', () => {
        expect(cashFlowCategorySummaryToCsv(entries, '2026-10')).toBe(
            '"category","income","expenses","expense_share_percent","net","transaction_count"\r\n'
            + '"Salary","100000","0","0","100000","1"\r\n'
            + '"Housing","0","20000","100","-20000","1"\r\n'
        );
    });

    it('exports an empty expense share when the selected period has no expenses', () => {
        expect(cashFlowCategorySummaryToCsv(entries.filter((entry) => entry.type === 'income'), 'all')).toBe(
            '"category","income","expenses","expense_share_percent","net","transaction_count"\r\n'
            + '"Salary","100000","0","","100000","1"\r\n'
        );
    });

    it('exports a header-only CSV for an empty category summary', () => {
        expect(cashFlowCategorySummaryToCsv([], 'all')).toBe(
            '"category","income","expenses","expense_share_percent","net","transaction_count"\r\n'
        );
    });

    it('neutralizes formula-like category text while preserving numeric net values', () => {
        const unsafe = [{ ...entries[0], category: '=HYPERLINK("https://example.invalid","x")' }];
        const csv = cashFlowCategorySummaryToCsv(unsafe, 'all');
        expect(csv).toContain('"\'=HYPERLINK(""https://example.invalid"",""x"")"');
        expect(csv).toContain('"100000"');
    });
});

describe('sub-paise refusal (ruling 5B)', () => {
    it('storage validators refuse sub-paise entries and budgets', () => {
        const subPaise = { ...entries[0], amount: 100.123 };
        expect(isValidCashFlowEntry(subPaise)).toBe(false);
        expect(() => validateCashFlowEntries([subPaise])).toThrow(/invalid or duplicate/);
        expect(() => validateCashFlowBudgets([{ month: '2026-10', category: 'Food', amount: 500.001 }]))
            .toThrow(/invalid month, category, or positive amount/);
        expect(validateCashFlowBudgets([{ month: '2026-10', category: 'Food', amount: 500.01 }]))
            .toEqual([{ month: '2026-10', category: 'Food', amount: 500.01 }]);
    });

    it('cash-flow CSV import refuses amounts with more than 2 decimal places', () => {
        const cryptoRef = { randomUUID: () => 'csv-1' };
        const header = 'date,type,category,description,amount,recurring\n';
        for (const amount of ['100.123', '100.100', '1e-3']) {
            expect(() => parseCashFlowCsv(
                header + `2026-10-01,income,Salary,Pay,${amount},true`, cryptoRef))
                .toThrow(/sub-paise amount \(more than 2 decimal places\)/);
        }
        expect(parseCashFlowCsv(header + '2026-10-01,income,Salary,Pay,100.12,true', cryptoRef)[0].amount)
            .toBe(100.12);
    });
});

describe('cash flow validation memoization (Wave L3)', () => {
    it('reuses validation for frozen entries across summaries, recomputes after edit', () => {
        const frozen = deepFreeze(structuredClone(entries));
        const first = validateCashFlowEntries(frozen);
        expect(validateCashFlowEntries(frozen)).toBe(first);
        expect(Object.isFrozen(first)).toBe(true);
        expect(summarizeCashFlow(frozen)).toEqual(summarizeCashFlow(entries));
        // Sorting a memoized (frozen) result must not throw or mutate it.
        expect(sortCashFlowEntries(frozen, 'amount-high')[0].id).toBe('i-1');
        expect(validateCashFlowEntries(frozen)).toBe(first);
        const edited = deepFreeze(frozen.map((entry) =>
            entry.id === 'e-2' ? { ...entry, amount: 2600.50 } : entry));
        expect(validateCashFlowEntries(edited)).not.toBe(first);
        expect(summarizeCashFlow(edited).expenses).toBe(22600.50);
        expect(summarizeCashFlow(frozen).expenses).toBe(22500);
    });

    it('malformed frozen entries fail closed; mutable entries always re-validate', () => {
        const malformed = deepFreeze([{ ...entries[0], amount: -1 }]);
        expect(() => validateCashFlowEntries(malformed)).toThrow(/invalid or duplicate/);
        expect(() => validateCashFlowEntries(malformed)).toThrow(/invalid or duplicate/);
        const mutable = structuredClone(entries);
        const first = validateCashFlowEntries(mutable);
        mutable[1].amount = 21000;
        const second = validateCashFlowEntries(mutable);
        expect(second).not.toBe(first);
        expect(second[1].amount).toBe(21000);
    });
});

describe('cash flow subset validation (Wave M2)', () => {
    it('filter/sort subsets keep validated element identity and feed summaries/exports directly', () => {
        const frozen = deepFreeze(structuredClone(entries));
        const validated = validateCashFlowEntries(frozen);
        const filtered = filterCashFlowEntries(frozen, { period: '2026-10' });
        expect(Object.isFrozen(filtered)).toBe(true);
        // Same objects, not re-validated copies: provenance, not shape.
        for (const entry of filtered) expect(validated).toContain(entry);
        const shown = sortCashFlowEntries(filtered, 'amount-high');
        expect(Object.isFrozen(shown)).toBe(true);
        for (const entry of shown) expect(validated).toContain(entry);
        expect(validateCashFlowEntries(filtered)).toBe(filtered);
        expect(validateCashFlowEntries(shown)).toBe(shown);
        expect(summarizeCashFlow(shown)).toEqual({
            period: 'all', income: 100000, expenses: 20000, net: 80000, transactionCount: 2
        });
        expect(cashFlowFilteredSummaryToCsv(shown)).toContain('"100000"');
        expect(() => filtered.push(validated[0])).toThrow(TypeError);
        expect(() => shown.sort()).toThrow(TypeError);
    });

    it('ad-hoc subsets of validated entries validate by provenance, duplicates still fail closed', () => {
        const validated = validateCashFlowEntries(structuredClone(entries));
        const recurring = validated.filter((entry) => entry.recurring);
        expect(validateCashFlowEntries(recurring)).toBe(recurring);
        expect(summarizeCashFlowByCategory(recurring, 'all').map((row) => row.category))
            .toEqual(['Salary', 'Housing']);
        expect(() => validateCashFlowEntries([validated[0], validated[0]]))
            .toThrow(/invalid or duplicate/);
        // A mutable validated result is not a registered subset:
        // pushing an unvalidated entry must be caught on re-check.
        const mutableResult = validateCashFlowEntries(structuredClone(entries));
        mutableResult.push({ ...entries[0], id: 'raw-1', amount: -1 });
        expect(() => validateCashFlowEntries(mutableResult)).toThrow(/invalid or duplicate/);
    });

    it('spread, cloned, or never-validated entries always take full validation', () => {
        const validated = validateCashFlowEntries(structuredClone(entries));
        expect(Object.isFrozen(validated[0])).toBe(true);
        expect(() => { validated[0].amount = -1; }).toThrow(TypeError);
        expect(() => validateCashFlowEntries([{ ...validated[0], amount: -1 }]))
            .toThrow(/invalid or duplicate/);
        expect(() => validateCashFlowEntries([structuredClone(validated[0])].map(
            (entry) => ({ ...entry, amount: 100.123 })))).toThrow(/invalid or duplicate/);
        const frozenRawInvalid = deepFreeze([{ ...entries[0], amount: -1 }]);
        expect(() => validateCashFlowEntries(frozenRawInvalid)).toThrow(/invalid or duplicate/);
        // Mixed validated + raw-valid still normalizes through full validation.
        const mixed = validateCashFlowEntries([validated[0],
            { ...entries[1], category: '  Housing  ' }]);
        expect(mixed[1].category).toBe('Housing');
        expect(mixed[0]).not.toBe(validated[0]);
    });

    it('validated copies are frozen but caller input stays mutable and re-validates after edit', () => {
        const mutable = structuredClone(entries);
        const first = validateCashFlowEntries(mutable);
        expect(Object.isFrozen(first[0])).toBe(true);
        expect(Object.isFrozen(mutable[0])).toBe(false);
        mutable[1].amount = 21000;
        const second = validateCashFlowEntries(mutable);
        expect(second).not.toBe(first);
        expect(second[1].amount).toBe(21000);
        expect(first[1].amount).toBe(20000);
    });

    it('empty subsets and empty ledgers behave as before', () => {
        const frozen = deepFreeze(structuredClone(entries));
        const none = filterCashFlowEntries(frozen, { search: 'no match' });
        expect(none).toEqual([]);
        expect(sortCashFlowEntries(none)).toEqual([]);
        expect(summarizeCashFlow(sortCashFlowEntries(none)).transactionCount).toBe(0);
        expect(validateCashFlowEntries([])).toEqual([]);
    });
});
