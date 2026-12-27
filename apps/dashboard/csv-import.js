import { amountTextExceedsPaisePrecision } from './exact-paise.js';

const HEADER = ['Name', 'Category', 'Type', 'Value', 'Currency'];

function parseCsvRows(source) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    let closedQuote = false;

    for (let index = 0; index < source.length; index += 1) {
        const character = source[index];
        if (inQuotes) {
            if (character === '"') {
                if (source[index + 1] === '"') {
                    field += '"';
                    index += 1;
                } else {
                    inQuotes = false;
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
                if (character === '\r' && source[index + 1] === '\n') index += 1;
            } else {
                throw new Error('The CSV contains characters after a closing quote.');
            }
            continue;
        }

        if (character === '"') {
            if (field.length !== 0) throw new Error('The CSV contains a quote inside an unquoted field.');
            inQuotes = true;
        } else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\r' || character === '\n') {
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
            if (character === '\r' && source[index + 1] === '\n') index += 1;
        } else {
            field += character;
        }
    }

    if (inQuotes) throw new Error('The CSV contains an unterminated quoted field.');
    if (field.length > 0 || row.length > 0 || closedQuote) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

/**
 * Preview of a parsed records CSV before anything is replaced
 * (Wave F): counts by type and exact-duplicate groups with their
 * file row numbers (header is row 1). Duplicates used to import
 * silently and double-count; identical records can be legitimate
 * (two deposits of the same amount), so they are surfaced for an
 * explicit confirmation, never silently dropped or merged.
 */
export function recordsCsvImportPreview(records) {
    const groups = new Map();
    records.forEach((record, index) => {
        const key = JSON.stringify([
            record.name.trim().replace(/\s+/gu, ' ').toLowerCase(),
            record.category.trim().replace(/\s+/gu, ' ').toLowerCase(),
            record.type,
            Math.round(record.value * 100),
        ]);
        const group = groups.get(key) ?? {
            name: record.name,
            category: record.category,
            type: record.type,
            value: record.value,
            rowNumbers: [],
        };
        group.rowNumbers.push(index + 2);
        groups.set(key, group);
    });
    const duplicateGroups = [...groups.values()]
        .filter((group) => group.rowNumbers.length > 1);
    return {
        recordCount: records.length,
        assetCount: records.filter((record) => record.type === 'asset').length,
        liabilityCount: records.filter((record) => record.type === 'liability').length,
        duplicateGroups,
        duplicateRowCount: duplicateGroups
            .reduce((total, group) => total + group.rowNumbers.length, 0),
    };
}

export function parseRecordsCsv(source, expectedCurrency = 'INR') {
    if (typeof source !== 'string' || source.trim() === '') {
        throw new Error('The CSV file is empty.');
    }
    if (typeof expectedCurrency !== 'string' || expectedCurrency.trim() === '') {
        throw new TypeError('Currency must be a non-empty string.');
    }

    const rows = parseCsvRows(source.replace(/^\uFEFF/u, ''));
    // Ignore trailing blank lines only (a common spreadsheet export
    // artefact); a blank line between records still fails closed.
    while (rows.length > 1 && rows[rows.length - 1].every((value) => value.trim() === '')) rows.pop();
    if (!rows.length || rows[0].length !== HEADER.length
        || !HEADER.every((column, index) => rows[0][index] === column)) {
        throw new Error('Unsupported CSV format. Expected columns: Name, Category, Type, Value, Currency.');
    }
    if (rows.length > 200_001) throw new Error('The CSV exceeds the 200000-row import cap. No records were imported.');
    if (rows.length === 1) {
        throw new Error('The CSV contains no financial records. Existing records were not changed.');
    }

    return rows.slice(1).map((columns, index) => {
        // Row numbers count the header as row 1, matching what the
        // operator sees in a spreadsheet, so a refused import names
        // the exact line to fix instead of failing the whole file
        // anonymously. Nothing is imported until every row validates.
        const rowNumber = index + 2;
        if (columns.length !== HEADER.length || columns.some((value) => value.trim() === '')) {
            throw new Error(`Row ${rowNumber}: the CSV contains an incomplete financial record (expected Name, Category, Type, Value, Currency, none blank). No records were imported.`);
        }
        const [rawName, rawCategory, rawType, rawValue, rawCurrency] = columns;
        const name = rawName.trim();
        const category = rawCategory.trim();
        const type = rawType.trim();
        const value = Number(rawValue);
        const currency = rawCurrency.trim();

        if (!name || name.length > 500 || category.length > 200 || !['asset', 'liability'].includes(type)
            || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER / 100) {
            throw new Error(`Row ${rowNumber}: the CSV contains an invalid financial record (Type must be asset or liability; Value must be a non-negative amount). No records were imported.`);
        }
        if (amountTextExceedsPaisePrecision(rawValue)) {
            throw new Error(`Row ${rowNumber}: the CSV contains a sub-paise value (more than 2 decimal places); sub-paise amounts are refused, not rounded. No records were imported.`);
        }
        if (currency !== expectedCurrency) {
            throw new Error(`Row ${rowNumber}: CSV currency must be ${expectedCurrency}; this file uses ${currency}. No records were imported.`);
        }
        return { name, category, type, value };
    });
}
