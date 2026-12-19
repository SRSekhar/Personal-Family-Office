import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentLedger,
    InvestmentTransaction,
    type InvestmentTransactionInput,
    InvestmentTransactionType,
    Money,
    importInvestmentTransactions,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
} from '../src/index.js';
import {
    INVESTMENT_LEDGER_CSV_COLUMNS,
    INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION,
    commitInvestmentLedgerImportPreview,
    exportInvestmentLedgerToCsv,
    exportInvestmentLedgerToJson,
    previewInvestmentLedgerCsvImport,
    previewInvestmentLedgerJsonImport,
    serializeInvestmentLedgerJson,
    verifyInvestmentLedgerRoundTrip,
} from '../src/investments/InvestmentLedgerImportExport.js';
import {
    previewStatementImport,
    type StatementFieldMapping,
} from '../src/investments/InvestmentStatementImport.js';

const sourceName = 'Synthetic broker statement';
const parsedAt = new Date('2026-11-30T04:05:00.000Z');
const importedAt = new Date('2026-11-30T04:10:00.000Z');
const exportedAt = new Date('2026-11-30T04:10:00.000Z');

function baseInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: Identifier.create(),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        date: new Date('2026-01-05T00:00:00.000Z'),
        recordedAt: new Date('2026-01-05T00:00:00.000Z'),
        cashAmount: new Money(-1000, Currency.INR),
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        ...overrides,
    };
}

function transaction(overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction(baseInput(overrides) as unknown as InvestmentTransactionInput);
}

describe('InvestmentTransaction Transfer, Deposit and Withdrawal (Mission 9 S7)', () => {
    it('accepts a Transfer with zero cash, a quantity and a different destination account', () => {
        const transfer = transaction({
            type: InvestmentTransactionType.Transfer,
            cashAmount: new Money(0, Currency.INR),
            quantity: 12,
            unitPrice: undefined,
            destinationAccountId: 'account-2',
        });
        expect(transfer.type).toBe(InvestmentTransactionType.Transfer);
        expect(transfer.cashAmount.amount).toBe(0);
        expect(transfer.destinationAccountId).toBe('account-2');
    });

    it('refuses a Transfer with non-zero cash, a unit price, or the source as destination', () => {
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Transfer,
                cashAmount: new Money(100, Currency.INR),
                quantity: 12,
                destinationAccountId: 'account-2',
            }),
        ).toThrow('Transfer cash amount must be exactly zero');
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Transfer,
                cashAmount: new Money(0, Currency.INR),
                quantity: 12,
                unitPrice: new Money(100, Currency.INR),
                destinationAccountId: 'account-2',
            }),
        ).toThrow('Transfer transactions cannot specify a unit price');
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Transfer,
                cashAmount: new Money(0, Currency.INR),
                quantity: 12,
                destinationAccountId: 'account-1',
            }),
        ).toThrow('must differ from the source account');
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Transfer,
                cashAmount: new Money(0, Currency.INR),
                quantity: 12,
            }),
        ).toThrow('Transfer requires a non-empty destination account ID.');
    });

    it('accepts Deposit and Withdrawal as cash-only events with an empty instrument', () => {
        const deposit = transaction({
            type: InvestmentTransactionType.Deposit,
            instrumentId: '',
            cashAmount: new Money(5000, Currency.INR),
            quantity: undefined,
            unitPrice: undefined,
        });
        expect(deposit.instrumentId).toBe('');
        const withdrawal = transaction({
            type: InvestmentTransactionType.Withdrawal,
            instrumentId: '',
            cashAmount: new Money(-2000, Currency.INR),
            quantity: undefined,
            unitPrice: undefined,
        });
        expect(withdrawal.instrumentId).toBe('');
    });

    it('refuses Deposit and Withdrawal with the wrong cash sign, an instrument, or a quantity', () => {
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Deposit,
                instrumentId: '',
                cashAmount: new Money(-5000, Currency.INR),
                quantity: undefined,
                unitPrice: undefined,
            }),
        ).toThrow('Deposit cash amount must be positive');
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Withdrawal,
                instrumentId: '',
                cashAmount: new Money(2000, Currency.INR),
                quantity: undefined,
                unitPrice: undefined,
            }),
        ).toThrow('Withdrawal cash amount must be negative');
        // A cash-only event naming an instrument is contradictory
        // data and is refused at construction (sequence 6/7:
        // fail closed rather than silently normalizing it away).
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Deposit,
                instrumentId: 'instrument-1',
                cashAmount: new Money(5000, Currency.INR),
                quantity: undefined,
                unitPrice: undefined,
            }),
        ).toThrow('cash-only and cannot specify an instrument');
        expect(() =>
            transaction({
                type: InvestmentTransactionType.Deposit,
                instrumentId: '',
                cashAmount: new Money(5000, Currency.INR),
                quantity: 5,
                unitPrice: undefined,
            }),
        ).toThrow('cannot specify quantity');
    });

    it('refuses a destination account on any non-Transfer type', () => {
        expect(() =>
            transaction({ destinationAccountId: 'account-2' }),
        ).toThrow('Only Transfer transactions may specify a destination account');
    });
});

describe('fingerprint distinguishes Transfer destinations', () => {
    it('gives two transfers to different destinations different fingerprints', () => {
        const toB = transaction({
            type: InvestmentTransactionType.Transfer,
            cashAmount: new Money(0, Currency.INR),
            quantity: 5,
            unitPrice: undefined,
            destinationAccountId: 'account-2',
        });
        const toC = new InvestmentTransaction({
            // Same id-free identity except the destination: the
            // fingerprint must still differ.
            id: toB.id,
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Transfer,
            date: new Date('2026-01-05T00:00:00.000Z'),
            recordedAt: new Date('2026-01-05T00:00:00.000Z'),
            cashAmount: new Money(0, Currency.INR),
            quantity: 5,
            destinationAccountId: 'account-3',
        });
        expect(investmentTransactionFingerprint(toB)).not.toBe(
            investmentTransactionFingerprint(toC),
        );
        expect(investmentTransactionNormalizedFingerprint(toB)).not.toBe(
            investmentTransactionNormalizedFingerprint(toC),
        );
    });
});

describe('canonical format v3 with v2/v1 backward compatibility', () => {
    function ledgerWithNewTypes(): InvestmentLedger {
        const ledger = new InvestmentLedger([]);
        const result = importInvestmentTransactions(
            ledger,
            [
                baseInput() as unknown as InvestmentTransactionInput,
                baseInput({
                    id: Identifier.create(),
                    type: InvestmentTransactionType.Deposit,
                    instrumentId: '',
                    cashAmount: new Money(5000, Currency.INR),
                    quantity: undefined,
                    unitPrice: undefined,
                    date: new Date('2026-01-06T00:00:00.000Z'),
                    recordedAt: new Date('2026-01-06T00:00:00.000Z'),
                }) as unknown as InvestmentTransactionInput,
                baseInput({
                    id: Identifier.create(),
                    type: InvestmentTransactionType.Transfer,
                    cashAmount: new Money(0, Currency.INR),
                    quantity: 4,
                    unitPrice: undefined,
                    destinationAccountId: 'account-2',
                    date: new Date('2026-01-07T00:00:00.000Z'),
                    recordedAt: new Date('2026-01-07T00:00:00.000Z'),
                }) as unknown as InvestmentTransactionInput,
            ],
            { sourceName, importedAt, importedBy: 'operator-1' },
        );
        expect(result.rejected).toEqual([]);
        return result.ledger;
    }

    it('exports v3 with destinationAccountId as the 15th CSV column and provenance/correction columns appended', () => {
        expect(INVESTMENT_LEDGER_EXPORT_FORMAT_VERSION).toBe(3);
        expect(INVESTMENT_LEDGER_CSV_COLUMNS).toHaveLength(18);
        expect(INVESTMENT_LEDGER_CSV_COLUMNS[17]).toBe('correctionOfTransactionId');
        expect(INVESTMENT_LEDGER_CSV_COLUMNS[15]).toBe('provenanceSource');
        expect(INVESTMENT_LEDGER_CSV_COLUMNS[16]).toBe('provenanceSourceId');
        expect(INVESTMENT_LEDGER_CSV_COLUMNS[14]).toBe('destinationAccountId');
        const csv = exportInvestmentLedgerToCsv(ledgerWithNewTypes(), {
            sourceName,
            exportedAt,
        });
        const lines = csv.trim().split('\r\n');
        expect(lines[0]).toBe(INVESTMENT_LEDGER_CSV_COLUMNS.join(','));
        // The Transfer row is the third data row; its destination is
        // the last cell (CSV-quoted) and its cash is exactly zero.
        expect(lines[3]?.split(',')[14]).toBe('"account-2"');
        expect(lines[3]?.split(',')[10]).toBe('0');
        // The Deposit row carries an empty instrument cell (CSV-quoted).
        expect(lines[2]?.split(',')[2]).toBe('""');
    });

    it('round-trips a v3 ledger identically through JSON and CSV', () => {
        const ledger = ledgerWithNewTypes();
        const json = serializeInvestmentLedgerJson(
            exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt }),
        );
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const jsonPreview = previewInvestmentLedgerJsonImport(json, {
            sourceName,
            parsedAt,
        });
        const committedJson = commitInvestmentLedgerImportPreview(
            new InvestmentLedger([]),
            jsonPreview,
            { sourceName, importedAt, importedBy: 'operator-1' },
        );
        expect(committedJson.ledger.transactions).toHaveLength(3);
        const csvPreview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        const committedCsv = commitInvestmentLedgerImportPreview(new InvestmentLedger([]), csvPreview, {
            sourceName,
            importedAt,
            importedBy: 'operator-1',
        });
        expect(committedCsv.ledger.transactions).toHaveLength(3);
        expect(verifyInvestmentLedgerRoundTrip(ledger, { sourceName, exportedAt, parsedAt, importedAt })).toMatchObject({
            jsonVerified: true,
            csvVerified: true,
            transactionCount: 3,
        });
    });

    it('still imports a v1 export (14 columns, no destination) for backward compatibility', () => {
        const v1Csv = [
            'id,accountId,instrumentId,type,date,recordedAt,cashAccountId,cashAccountLinkedAt,quantity,unitPricePaise,cashAmountPaise,currency,externalReference,notes',
            'tx-v1-1,account-1,instrument-1,Purchase,2026-01-05T00:00:00.000Z,2026-01-05T00:00:00.000Z,,,10,10000,-100000,INR,EXT-v1-1,',
        ].join('\r\n');
        const preview = previewInvestmentLedgerCsvImport(v1Csv, { sourceName, parsedAt });
        expect(preview.candidates).toHaveLength(1);
        const committed = commitInvestmentLedgerImportPreview(new InvestmentLedger([]), preview, {
            sourceName,
            importedAt,
            importedBy: 'operator-1',
        });
        expect(committed.ledger.transactions).toHaveLength(1);
        expect(committed.ledger.transactions[0]?.type).toBe(
            InvestmentTransactionType.Purchase,
        );
    });
});

describe('statement mapping for all nine types (Mission 9 S7)', () => {
    const mapping: StatementFieldMapping = {
        accountId: 'account-1',
        currency: Currency.INR,
        dateColumn: 'Date',
        dateFormat: 'yyyy-mm-dd',
        instrumentColumn: 'Symbol',
        externalReferenceColumn: 'Ref',
        typeColumn: 'Type',
        typeValues: {
            BUY: InvestmentTransactionType.Purchase,
            SELL: InvestmentTransactionType.Sale,
            DIV: InvestmentTransactionType.Dividend,
            INT: InvestmentTransactionType.Interest,
            FEE: InvestmentTransactionType.Fee,
            TAX: InvestmentTransactionType.Tax,
            XFER: InvestmentTransactionType.Transfer,
            DEP: InvestmentTransactionType.Deposit,
            WDL: InvestmentTransactionType.Withdrawal,
        },
        destinationAccountColumn: 'DestAccount',
        amountColumn: 'Amount',
        quantityColumn: 'Qty',
        unitPriceColumn: 'Price',
    };

    const csv = [
        'Date,Symbol,Type,Qty,Price,Amount,Ref,DestAccount',
        '2026-01-05,INFY,BUY,10,100.00,"-1,000.00",REF-1,',
        '2026-01-06,INFY,SELL,4,150.00,"600.00",REF-2,',
        '2026-01-07,INFY,DIV,,,"50.00",REF-3,',
        '2026-01-08,INFY,INT,,,"3.00",REF-4,',
        '2026-01-09,INFY,FEE,,,"-10.00",REF-5,',
        '2026-01-10,INFY,TAX,,,"-5.00",REF-6,',
        '2026-01-11,INFY,XFER,6,,"0.00",REF-7,account-2',
        '2026-01-12,,DEP,,,"5,000.00",REF-8,',
        '2026-01-13,,WDL,,,"-2,000.00",REF-9,',
    ].join('\n');

    it('maps all nine types with the S7 cash and instrument rules', () => {
        const result = previewStatementImport(csv, mapping, {
            sourceName,
            parsedAt,
            recordedAt: parsedAt,
        });
        expect(result.mappingErrors).toEqual([]);
        expect(result.mappedRowCount).toBe(9);
        const candidates = result.preview.candidates;
        expect(candidates).toHaveLength(9);
        expect(candidates.map((candidate) => candidate.type)).toEqual([
            InvestmentTransactionType.Purchase,
            InvestmentTransactionType.Sale,
            InvestmentTransactionType.Dividend,
            InvestmentTransactionType.Interest,
            InvestmentTransactionType.Fee,
            InvestmentTransactionType.Tax,
            InvestmentTransactionType.Transfer,
            InvestmentTransactionType.Deposit,
            InvestmentTransactionType.Withdrawal,
        ]);
        const transfer = candidates[6];
        expect(transfer?.cashAmount.amount).toBe(0);
        expect(transfer?.quantity).toBe(6);
        expect(transfer?.destinationAccountId).toBe('account-2');
        const deposit = candidates[7];
        expect(deposit?.instrumentId).toBe('');
        expect(deposit?.cashAmount.amount).toBe(5000);
        const withdrawal = candidates[8];
        expect(withdrawal?.cashAmount.amount).toBe(-2000);
    });

    it('reports a Transfer row with a non-zero amount or a unit price as a mapping error', () => {
        // Row mapping failures land in mappingErrors, never as a
        // throw: no source row is ever silently dropped.
        const badAmount = csv.replace('"0.00",REF-7', '"5.00",REF-7');
        const badAmountResult = previewStatementImport(badAmount, mapping, {
            sourceName,
            parsedAt,
            recordedAt: parsedAt,
        });
        expect(badAmountResult.mappedRowCount).toBe(8);
        expect(badAmountResult.mappingErrors).toHaveLength(1);
        expect(badAmountResult.mappingErrors[0]?.reason).toContain(
            'transfer rows must have a zero amount',
        );
        const badPrice = csv.replace('2026-01-11,INFY,XFER,6,,"0.00"', '2026-01-11,INFY,XFER,6,100.00,"0.00"');
        const badPriceResult = previewStatementImport(badPrice, mapping, {
            sourceName,
            parsedAt,
            recordedAt: parsedAt,
        });
        expect(badPriceResult.mappedRowCount).toBe(8);
        expect(badPriceResult.mappingErrors).toHaveLength(1);
        expect(badPriceResult.mappingErrors[0]?.reason).toContain(
            'transfer rows cannot specify a unit price',
        );
    });

    it('refuses a mapping that names Transfer without a destination column', () => {
        const { destinationAccountColumn: _removed, ...withoutDestination } = mapping;
        expect(() =>
            previewStatementImport(csv, withoutDestination, {
                sourceName,
                parsedAt,
                recordedAt: parsedAt,
            }),
        ).toThrow('no destinationAccountColumn is supplied');
    });

    it('accepts a cash-only mapping with no instrument column', () => {
        const cashCsv = [
            'Date,Type,Amount,Ref',
            '2026-01-12,DEP,"5,000.00",REF-8',
            '2026-01-13,WDL,"-2,000.00",REF-9',
        ].join('\n');
        const cashMapping: StatementFieldMapping = {
            accountId: 'account-1',
            currency: Currency.INR,
            dateColumn: 'Date',
            dateFormat: 'yyyy-mm-dd',
            externalReferenceColumn: 'Ref',
            typeColumn: 'Type',
            typeValues: {
                DEP: InvestmentTransactionType.Deposit,
                WDL: InvestmentTransactionType.Withdrawal,
            },
            amountColumn: 'Amount',
        };
        const result = previewStatementImport(cashCsv, cashMapping, {
            sourceName,
            parsedAt,
            recordedAt: parsedAt,
        });
        expect(result.mappingErrors).toEqual([]);
        expect(result.mappedRowCount).toBe(2);
    });
});

describe('transaction provenance (Mission 9, sequence 6/7)', () => {
    it('accepts each provenance source with its sourceId rules', () => {
        expect(transaction({ provenance: { source: 'manual' } }).provenance)
            .toEqual({ source: 'manual' });
        expect(transaction({
            provenance: { source: 'import-session', sourceId: 'session-1' },
        }).provenance).toEqual({ source: 'import-session', sourceId: 'session-1' });
        expect(transaction({
            provenance: { source: 'provider-sync', sourceId: 'kite' },
        }).provenance).toEqual({ source: 'provider-sync', sourceId: 'kite' });
        // Legacy records without provenance remain valid and absent.
        expect(transaction().provenance).toBeUndefined();
    });

    it('refuses unknown sources, missing required sourceIds and unknown fields', () => {
        expect(() => transaction({ provenance: { source: 'spreadsheet' } }))
            .toThrow(/provenance source must be one of/);
        expect(() => transaction({ provenance: { source: 'import-session' } }))
            .toThrow(/requires a sourceId/);
        expect(() => transaction({
            provenance: { source: 'reconciliation-proposal', sourceId: '  ' },
        })).toThrow(/sourceId must be non-empty/);
        expect(() => transaction({
            provenance: { source: 'manual', fileName: 'x.csv' },
        })).toThrow(/unknown field/);
    });

    it('round-trips provenance through JSON and CSV export/import', () => {
        const ledger = new InvestmentLedger([
            transaction({
                id: Identifier.create('tx-prov-1'),
                provenance: { source: 'import-session', sourceId: 'session-9' },
            }),
            transaction({
                id: Identifier.create('tx-prov-2'),
                type: InvestmentTransactionType.Deposit,
                instrumentId: '',
                cashAmount: new Money(5000, Currency.INR),
                quantity: undefined,
                unitPrice: undefined,
                provenance: { source: 'manual' },
            }),
        ]);
        const json = serializeInvestmentLedgerJson(
            exportInvestmentLedgerToJson(ledger, { sourceName, exportedAt }),
        );
        const parsed = JSON.parse(json) as {
            transactions: Array<Record<string, unknown>>;
        };
        expect(parsed.transactions[0]?.['provenanceSource']).toBe('import-session');
        expect(parsed.transactions[0]?.['provenanceSourceId']).toBe('session-9');
        expect(parsed.transactions[1]?.['provenanceSource']).toBe('manual');
        expect(parsed.transactions[1]?.['provenanceSourceId']).toBeUndefined();
        verifyInvestmentLedgerRoundTrip(ledger, { sourceName, exportedAt, parsedAt, importedAt });
        const csv = exportInvestmentLedgerToCsv(ledger, { sourceName, exportedAt });
        const preview = previewInvestmentLedgerCsvImport(csv, { sourceName, parsedAt });
        expect(preview.errorCount).toBe(0);
        const committed = commitInvestmentLedgerImportPreview(
            new InvestmentLedger([]),
            preview,
            { sourceName, importedAt },
        );
        expect(committed.ledger.transactions.map((item) => item.provenance)).toEqual([
            { source: 'import-session', sourceId: 'session-9' },
            { source: 'manual' },
        ]);
    });

    it('refuses a provenanceSourceId without a provenanceSource on import', () => {
        const data = exportInvestmentLedgerToJson(
            new InvestmentLedger([transaction({ id: Identifier.create('tx-prov-3') })]),
            { sourceName, exportedAt },
        );
        const tampered = {
            ...data,
            transactions: data.transactions.map((record) => ({
                ...record,
                provenanceSourceId: 'session-x',
            })),
        };
        const preview = previewInvestmentLedgerJsonImport(JSON.stringify(tampered), {
            sourceName,
            parsedAt,
        });
        expect(preview.errorCount).toBe(1);
        expect(preview.errors[0]?.reason).toMatch(/provenanceSourceId requires a provenanceSource/);
    });

    it('does not let provenance change duplicate identity', () => {
        const manual = transaction({
            id: Identifier.create('tx-prov-4'),
            provenance: { source: 'manual' },
        });
        const imported = transaction({
            id: Identifier.create('tx-prov-5'),
            provenance: { source: 'import-session', sourceId: 'session-1' },
        });
        expect(investmentTransactionFingerprint(manual))
            .toBe(investmentTransactionFingerprint(imported));
        expect(investmentTransactionNormalizedFingerprint(manual))
            .toBe(investmentTransactionNormalizedFingerprint(imported));
    });
});
