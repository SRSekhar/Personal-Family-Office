import { describe, expect, it } from 'vitest';
import { parseRecordsCsv, recordsCsvImportPreview } from '../csv-import.js';

const header = 'Name,Category,Type,Value,Currency\r\n';

describe('parseRecordsCsv', () => {
    it('parses the dashboard CSV export format and trims outer whitespace', () => {
        expect(parseRecordsCsv(
            'Name,Category,Type,Value,Currency\r\n" Savings account "," Cash & deposits ","asset",1250.5,"INR"\r\n'
        )).toEqual([{ name: 'Savings account', category: 'Cash & deposits', type: 'asset', value: 1250.5 }]);
    });

    it('supports quoted commas, escaped quotes, embedded newlines, and CRLF', () => {
        expect(parseRecordsCsv(
            'Name,Category,Type,Value,Currency\r\n'
            + '"Bank, ""main""\naccount","Cash & deposits","asset",10,"INR"\r\n'
        )).toEqual([{
            name: 'Bank, "main"\naccount', category: 'Cash & deposits', type: 'asset', value: 10
        }]);
    });

    it('accepts a UTF-8 BOM and LF line endings', () => {
        expect(parseRecordsCsv('\uFEFFName,Category,Type,Value,Currency\n"Cash","Cash & deposits","asset",0,"INR"\n'))
            .toEqual([{ name: 'Cash', category: 'Cash & deposits', type: 'asset', value: 0 }]);
    });

    it('treats spreadsheet-formula-neutralized text as literal text', () => {
        expect(parseRecordsCsv(header + '"\'=1+1","Other","asset",1,"INR"')[0].name).toBe("'=1+1");
    });

    it('rejects a header-only CSV so an accidental empty export cannot clear all records', () => {
        expect(() => parseRecordsCsv(header)).toThrow('CSV contains no financial records');
        expect(() => parseRecordsCsv(header.trimEnd())).toThrow('CSV contains no financial records');
    });

    it('rejects empty input and unsupported headers', () => {
        expect(() => parseRecordsCsv('')).toThrow('CSV file is empty');
        expect(() => parseRecordsCsv('Name,Value\nCash,1')).toThrow('Unsupported CSV format');
    });

    it.each([
        ['unterminated quoted field', header + '"Cash,"Cash & deposits","asset",1,"INR"'],
        ['characters after closing quote', header + '"Cash"x,"Cash & deposits","asset",1,"INR"'],
        ['quote inside an unquoted field', header + 'Ca"sh,"Cash & deposits","asset",1,"INR"']
    ])('rejects malformed CSV: %s', (_label, source) => {
        expect(() => parseRecordsCsv(source)).toThrow();
    });

    it.each([
        ['wrong column count', 'Cash,Other,asset,1\n'],
        ['empty name', ',"Other","asset",1,"INR"\n'],
        ['unsupported record type', '"Cash","Other","other",1,"INR"\n'],
        ['negative value', '"Cash","Other","asset",-1,"INR"\n'],
        ['non-numeric value', '"Cash","Other","asset","abc","INR"\n']
    ])('rejects invalid row: %s', (_label, row) => {
        expect(() => parseRecordsCsv(header + row)).toThrow();
    });

    it('rejects a currency mismatch before any records are returned', () => {
        expect(() => parseRecordsCsv(header + '"Cash","Other","asset",1,"USD"')).toThrow('CSV currency must be INR');
    });

    it('names the spreadsheet row to fix when a later row is invalid', () => {
        const source = header
            + '"Cash","Other","asset",1,"INR"\n'
            + '"Loan","Other","other",2,"INR"\n';
        expect(() => parseRecordsCsv(source)).toThrow(/Row 3:.*invalid financial record/);
        expect(() => parseRecordsCsv(header + '"Cash","Other","asset",1\n'))
            .toThrow(/Row 2:.*incomplete financial record/);
    });

    it('ignores trailing blank lines but not blank lines between records', () => {
        expect(parseRecordsCsv(header + '"Cash","Other","asset",1,"INR"\n\n\n')).toHaveLength(1);
        expect(() => parseRecordsCsv(header + '"Cash","Other","asset",1,"INR"\n\n"Loan","Other","liability",2,"INR"\n'))
            .toThrow(/Row 3:.*incomplete/);
    });

    it('rejects an empty currency configuration', () => {
        expect(() => parseRecordsCsv(header, ' ')).toThrow('Currency must be a non-empty string');
    });
});

describe('parseRecordsCsv sub-paise refusal (ruling 5B)', () => {
    it.each(['100.123', '100.100', '0.001', '1e-3'])(
        'refuses a value with more than 2 decimal places: %s', (value) => {
            expect(() => parseRecordsCsv(header + `"Cash","Other","asset",${value},"INR"`))
                .toThrow(/sub-paise value \(more than 2 decimal places\)/);
        });

    it('still accepts exact-paise values', () => {
        expect(parseRecordsCsv(header + '"Cash","Other","asset",100.12,"INR"')[0].value).toBe(100.12);
    });
});

describe('recordsCsvImportPreview (Wave F duplicates preview)', () => {
    it('names exact duplicate rows by file row number before anything is replaced', () => {
        const records = parseRecordsCsv(header
            + '"Cash","Other","asset",100,"INR"\n'
            + '"Loan","Other","liability",50,"INR"\n'
            + '" cash ","other","asset",100.00,"INR"\n');
        const preview = recordsCsvImportPreview(records);
        expect(preview.recordCount).toBe(3);
        expect(preview.assetCount).toBe(2);
        expect(preview.liabilityCount).toBe(1);
        expect(preview.duplicateRowCount).toBe(2);
        expect(preview.duplicateGroups).toHaveLength(1);
        expect(preview.duplicateGroups[0].rowNumbers).toEqual([2, 4]);
    });

    it('reports no duplicates for distinct records, including same name different value', () => {
        const records = parseRecordsCsv(header
            + '"Cash","Other","asset",100,"INR"\n'
            + '"Cash","Other","asset",200,"INR"\n');
        const preview = recordsCsvImportPreview(records);
        expect(preview.duplicateGroups).toEqual([]);
        expect(preview.duplicateRowCount).toBe(0);
    });
});
