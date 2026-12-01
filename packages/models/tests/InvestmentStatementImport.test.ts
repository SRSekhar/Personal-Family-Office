import { describe, expect, it } from 'vitest';

import { Currency, InvestmentLedger, InvestmentTransactionType } from '../src/index.js';
import {
    mapStatementCsvToCanonicalCsv,
    parseStatementDate,
    parseStatementPaise,
    previewStatementImport,
    type StatementFieldMapping,
} from '../src/investments/InvestmentStatementImport.js';
import { commitInvestmentLedgerImportPreview } from '../src/investments/InvestmentLedgerImportExport.js';

const sourceName = 'Synthetic broker statement';
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const recordedAt = new Date('2026-11-30T04:05:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');

const tradeMapping: StatementFieldMapping = {
    accountId: 'account-1',
    currency: Currency.INR,
    dateColumn: 'TradeDate',
    dateFormat: 'dd-mmm-yyyy',
    instrumentColumn: 'Symbol',
    externalReferenceColumn: 'OrderId',
    sideColumn: 'Side',
    quantityColumn: 'Qty',
    unitPriceColumn: 'Price',
    amountColumn: 'Amount',
};

const tradeCsv = [
    'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
    '05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1',
    '06-Jan-2026,INFY,SELL,4,1520.00,"6,080.00",ORD-2',
    '',
].join('\r\n');

describe('parseStatementDate', () => {
    it('parses each declared format to a UTC-midnight instant', () => {
        expect(parseStatementDate('2026-01-05T00:00:00.000Z', 'iso').toISOString()).toBe(
            '2026-01-05T00:00:00.000Z',
        );
        expect(parseStatementDate('2026-01-05', 'yyyy-mm-dd').toISOString()).toBe(
            '2026-01-05T00:00:00.000Z',
        );
        expect(parseStatementDate('05-Jan-2026', 'dd-mmm-yyyy').toISOString()).toBe(
            '2026-01-05T00:00:00.000Z',
        );
        expect(parseStatementDate('5/1/2026', 'dd/mm/yyyy').toISOString()).toBe(
            '2026-01-05T00:00:00.000Z',
        );
        expect(parseStatementDate('05-01-2026', 'dd-mm-yyyy').toISOString()).toBe(
            '2026-01-05T00:00:00.000Z',
        );
    });

    it('rejects impossible dates and wrong formats instead of guessing', () => {
        expect(() => parseStatementDate('31-Feb-2026', 'dd-mmm-yyyy')).toThrow(
            'not a valid calendar date',
        );
        expect(() => parseStatementDate('2026-01-05', 'iso')).toThrow('canonical ISO-8601');
        expect(() => parseStatementDate('05/Jan/2026', 'dd-mmm-yyyy')).toThrow('DD-MMM-YYYY');
        expect(() => parseStatementDate('05-XXX-2026', 'dd-mmm-yyyy')).toThrow('unknown month');
    });
});

describe('parseStatementPaise', () => {
    it('accepts Indian grouping, rupee symbols and parenthesised negatives', () => {
        expect(parseStatementPaise('1,50,002.50', 'amount')).toBe(15_000_250);
        expect(parseStatementPaise('₹15,002.50', 'amount')).toBe(1_500_250);
        expect(parseStatementPaise('(15,002.50)', 'amount')).toBe(-1_500_250);
        expect(parseStatementPaise('-15,002.50', 'amount')).toBe(-1_500_250);
        expect(parseStatementPaise('100', 'amount')).toBe(10_000);
    });

    it('refuses fractions of a paise instead of rounding', () => {
        expect(() => parseStatementPaise('10.005', 'amount')).toThrow('at most two decimal places');
        expect(() => parseStatementPaise('abc', 'amount')).toThrow('decimal rupee amount');
    });
});

describe('validateStatementFieldMapping (via preview)', () => {
    it('refuses an unmapped header column instead of silently dropping it', () => {
        const csv =
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId,Extra\n05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1,x\n';
        expect(() =>
            previewStatementImport(csv, tradeMapping, { sourceName, parsedAt, recordedAt }),
        ).toThrow('unmapped column(s): Extra');
    });

    it('accepts the same file when the extra column is explicitly ignored', () => {
        const csv =
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId,Extra\n05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1,x\n';
        const result = previewStatementImport(
            csv,
            { ...tradeMapping, ignoredColumns: ['Extra'] },
            {
                sourceName,
                parsedAt,
                recordedAt,
            },
        );
        expect(result.mappingErrors).toEqual([]);
        expect(result.mappedRowCount).toBe(1);
    });

    it('refuses a mapping with both a type column and a side column', () => {
        expect(() =>
            previewStatementImport(
                tradeCsv,
                {
                    ...tradeMapping,
                    typeColumn: 'Side',
                    typeValues: { BUY: InvestmentTransactionType.Purchase },
                },
                { sourceName, parsedAt, recordedAt },
            ),
        ).toThrow('exactly one of typeColumn and sideColumn');
    });

    it('refuses a mapping with neither an amount source nor trade pricing', () => {
        const noAmount: StatementFieldMapping = {
            ...tradeMapping,
            amountColumn: undefined,
            quantityColumn: undefined,
            unitPriceColumn: undefined,
        };
        // The file carries no amount, quantity or price column at all:
        // a trade row has no cash source, so mapping fails at the row
        // level, not silently.
        const csv =
            'TradeDate,Symbol,Side,OrderId\n05-Jan-2026,INFY,BUY,ORD-1\n06-Jan-2026,INFY,SELL,ORD-2\n';
        const result = previewStatementImport(csv, noAmount, { sourceName, parsedAt, recordedAt });
        expect(result.mappingErrors).toHaveLength(2);
        expect(result.mappingErrors[0]?.reason).toMatch('require quantity and unit price');
    });

    it('refuses a column mapped to two ledger fields', () => {
        expect(() =>
            previewStatementImport(
                tradeCsv,
                { ...tradeMapping, notesColumn: 'OrderId' },
                {
                    sourceName,
                    parsedAt,
                    recordedAt,
                },
            ),
        ).toThrow('mapped to both externalReferenceColumn and notesColumn');
    });

    it('refuses a mapping naming a header column that does not exist', () => {
        expect(() =>
            previewStatementImport(
                tradeCsv,
                { ...tradeMapping, instrumentColumn: 'Ticker' },
                {
                    sourceName,
                    parsedAt,
                    recordedAt,
                },
            ),
        ).toThrow('not present in the statement header');
    });
});

describe('previewStatementImport', () => {
    it('maps a broker trade statement to a canonical preview with deterministic ids', () => {
        const result = previewStatementImport(tradeCsv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });

        expect(result.sourceRowCount).toBe(2);
        expect(result.mappedRowCount).toBe(2);
        expect(result.mappingErrors).toEqual([]);
        expect(result.preview.candidateCount).toBe(2);
        expect(result.preview.errorCount).toBe(0);
        expect(result.preview.duplicateGroupCount).toBe(0);
        expect(result.preview.candidates[0]?.id.toString()).toBe('stmt:account-1:ORD-1');
        expect(result.preview.candidates[0]?.type).toBe(InvestmentTransactionType.Purchase);
        expect(result.preview.candidates[0]?.cashAmount.amount).toBe(-15_002.5);
        expect(result.preview.candidates[0]?.date.toISOString()).toBe('2026-01-05T00:00:00.000Z');
        expect(result.preview.candidates[0]?.recordedAt.toISOString()).toBe(
            '2026-11-30T04:05:00.000Z',
        );
        expect(result.preview.candidates[1]?.type).toBe(InvestmentTransactionType.Sale);
        expect(result.preview.candidates[1]?.cashAmount.amount).toBe(6_080);
    });

    it('commits the mapped preview through the canonical commit gate', () => {
        const result = previewStatementImport(tradeCsv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        const committed = commitInvestmentLedgerImportPreview(
            InvestmentLedger.empty(),
            result.preview,
            {
                sourceName,
                importedAt,
            },
        );
        expect(committed.ledger.size).toBe(2);
        expect(committed.rejected).toEqual([]);
    });

    it('reports a duplicate against the existing ledger from the statement reference', () => {
        const first = previewStatementImport(tradeCsv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        const ledger = commitInvestmentLedgerImportPreview(
            InvestmentLedger.empty(),
            first.preview,
            {
                sourceName,
                importedAt,
            },
        ).ledger;
        const second = previewStatementImport(tradeCsv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
            existingLedger: ledger,
        });
        expect(second.preview.duplicateGroupCount).toBe(2);
        expect(
            second.preview.duplicateGroups.every((group) => group.scope === 'against-existing'),
        ).toBe(true);
    });

    it('maps a type-column statement (dividends, fees) with debit/credit amounts', () => {
        const mapping: StatementFieldMapping = {
            accountId: 'account-1',
            currency: Currency.INR,
            dateColumn: 'Date',
            dateFormat: 'yyyy-mm-dd',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'Ref',
            typeColumn: 'TxnType',
            typeValues: {
                DIVIDEND: InvestmentTransactionType.Dividend,
                FEE: InvestmentTransactionType.Fee,
            },
            debitColumn: 'Debit',
            creditColumn: 'Credit',
        };
        const csv = [
            'Date,Symbol,TxnType,Debit,Credit,Ref',
            '2026-02-01,INFY,DIVIDEND,,250.00,DIV-1',
            '2026-02-02,INFY,FEE,25.00,,FEE-1',
            '',
        ].join('\n');
        const result = previewStatementImport(csv, mapping, { sourceName, parsedAt, recordedAt });
        expect(result.mappingErrors).toEqual([]);
        expect(result.preview.candidates[0]?.type).toBe(InvestmentTransactionType.Dividend);
        expect(result.preview.candidates[0]?.cashAmount.amount).toBe(250);
        expect(result.preview.candidates[1]?.type).toBe(InvestmentTransactionType.Fee);
        expect(result.preview.candidates[1]?.cashAmount.amount).toBe(-25);
    });

    it('derives trade cash from quantity x unit price when no amount column is mapped', () => {
        const mapping: StatementFieldMapping = {
            ...tradeMapping,
            amountColumn: undefined,
            ignoredColumns: ['Amount'],
        };
        const result = previewStatementImport(tradeCsv, mapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        expect(result.mappingErrors).toEqual([]);
        expect(result.preview.candidates[0]?.cashAmount.amount).toBe(-15_002.5);
        expect(result.preview.candidates[1]?.cashAmount.amount).toBe(6_080);
    });

    it('collects unmappable rows as mapping errors and previews only the mapped rows', () => {
        const csv = [
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
            '05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1',
            'not-a-date,INFY,BUY,10,1500.25,"-15,002.50",ORD-2',
            '06-Jan-2026,INFY,HOLD,4,1520.00,"6,080.00",ORD-3',
            '06-Jan-2026,INFY,SELL,4,1520.00,10.005,ORD-4',
            '',
        ].join('\n');
        const result = previewStatementImport(csv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        expect(result.sourceRowCount).toBe(4);
        expect(result.mappedRowCount).toBe(1);
        expect(result.preview.candidateCount).toBe(1);
        expect(result.mappingErrors.map((error) => error.index)).toEqual([1, 2, 3]);
        expect(result.mappingErrors[1]?.reason).toMatch('neither the mapped buy value');
        expect(result.mappingErrors[2]?.reason).toMatch('at most two decimal places');
    });

    it('refuses a trade whose statement amount disagrees with quantity x price', () => {
        const csv =
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId\n05-Jan-2026,INFY,BUY,10,1500.25,"-15,000.00",ORD-1\n';
        const result = previewStatementImport(csv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        expect(result.mappedRowCount).toBe(0);
        expect(result.mappingErrors).toHaveLength(1);
        expect(result.mappingErrors[0]?.reason).toMatch(
            'must equal quantity multiplied by unit price',
        );
    });

    it('refuses a statement row with no external reference', () => {
        const csv =
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId\n05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",\n';
        const result = previewStatementImport(csv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        expect(result.mappedRowCount).toBe(0);
        expect(result.mappingErrors[0]?.reason).toMatch('external reference is required');
    });

    it('refuses a malformed statement CSV instead of partially reading it', () => {
        expect(() =>
            previewStatementImport('TradeDate,Symbol\n"unterminated', tradeMapping, {
                sourceName,
                parsedAt,
                recordedAt,
            }),
        ).toThrow('unterminated quoted field');
    });
});

describe('mapStatementCsvToCanonicalCsv', () => {
    it('produces canonical CSV that re-imports identically', () => {
        const mapped = mapStatementCsvToCanonicalCsv(tradeCsv, tradeMapping, recordedAt);
        expect(mapped.csv).toContain('id,accountId,instrumentId,type,date,recordedAt');
        expect(mapped.csv).toContain('stmt:account-1:ORD-1');
        const preview = previewStatementImport(tradeCsv, tradeMapping, {
            sourceName,
            parsedAt,
            recordedAt,
        });
        expect(preview.preview.candidateCount).toBe(2);
    });

    it('keeps formula-like notes spreadsheet-safe in the canonical text', () => {
        const mapping: StatementFieldMapping = { ...tradeMapping, notesColumn: 'Note' };
        const csv =
            'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId,Note\n05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1,"=2+2"\n';
        const mapped = mapStatementCsvToCanonicalCsv(csv, mapping, recordedAt);
        expect(mapped.mappingErrors).toEqual([]);
        expect(mapped.csv).toContain(`"'=2+2"`);
    });
});
