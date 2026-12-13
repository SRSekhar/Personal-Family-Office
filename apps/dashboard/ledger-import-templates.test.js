import { describe, expect, it } from 'vitest';
import { validateLedgerImportTemplates } from './ledger-import-templates.js';

function validMapping(overrides = {}) {
    return {
        accountId: 'acc-1',
        dateColumn: 'Date',
        instrumentColumn: 'Symbol',
        externalReferenceColumn: 'Order ID',
        typeColumn: 'Type',
        typeValues: { BUY: 'Purchase', SELL: 'Sale' },
        amountColumn: 'Amount',
        currency: 'INR',
        dateFormat: 'dd-mmm-yyyy',
        ...overrides,
    };
}

function validTemplate(overrides = {}) {
    return {
        templateId: 'template-1',
        name: 'Zerodha statement',
        providerId: 'zerodha',
        providerName: 'Zerodha',
        mapping: validMapping(),
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        createdBy: 'operator',
        ...overrides,
    };
}

describe('validateLedgerImportTemplates', () => {
    it('accepts a valid template collection', () => {
        const result = validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate()] });
        expect(result.ledgerImportTemplates).toHaveLength(1);
        expect(result.ledgerImportTemplates[0].templateId).toBe('template-1');
    });

    it('accepts an empty collection', () => {
        expect(validateLedgerImportTemplates({ ledgerImportTemplates: [] })).toEqual({
            ledgerImportTemplates: [],
        });
    });

    it('rejects a non-array collection', () => {
        expect(() => validateLedgerImportTemplates({ ledgerImportTemplates: {} })).toThrow(
            'must be an array',
        );
    });

    it('rejects unknown template fields', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [validTemplate({ extra: true })],
            }),
        ).toThrow('unknown field');
    });

    it('rejects unknown mapping fields', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ bogusColumn: 'X' }) }),
                ],
            }),
        ).toThrow('unknown field');
    });

    it('rejects empty ids, names and provider fields', () => {
        for (const field of ['templateId', 'name', 'providerId', 'providerName', 'createdBy']) {
            expect(() =>
                validateLedgerImportTemplates({
                    ledgerImportTemplates: [validTemplate({ [field]: '  ' })],
                }),
            ).toThrow('must be a non-empty string');
        }
    });

    it('rejects non-canonical timestamps and updatedAt before createdAt', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [validTemplate({ createdAt: '2026-12-01' })],
            }),
        ).toThrow('canonical ISO-8601');
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({
                        createdAt: '2026-12-02T00:00:00.000Z',
                        updatedAt: '2026-12-01T00:00:00.000Z',
                    }),
                ],
            }),
        ).toThrow('must not precede createdAt');
    });

    it('rejects a mapping missing accountId, currency or dateFormat', () => {
        for (const field of ['accountId', 'currency', 'dateFormat']) {
            const mapping = Object.fromEntries(
                Object.entries(validMapping()).filter(([key]) => key !== field),
            );
            expect(() =>
                validateLedgerImportTemplates({
                    ledgerImportTemplates: [validTemplate({ mapping })],
                }),
            ).toThrow(field);
        }
    });

    it('rejects a mapping missing a required column', () => {
        const mapping = validMapping();
        delete mapping.dateColumn;
        expect(() =>
            validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate({ mapping })] }),
        ).toThrow('dateColumn is required');
    });

    it('requires exactly one of typeColumn and sideColumn', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({
                        mapping: validMapping({
                            sideColumn: 'Side',
                            sideValues: { buy: 'BUY', sell: 'SELL' },
                        }),
                    }),
                ],
            }),
        ).toThrow('exactly one of typeColumn and sideColumn');
        const mapping = validMapping();
        delete mapping.typeColumn;
        delete mapping.typeValues;
        expect(() =>
            validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate({ mapping })] }),
        ).toThrow('exactly one of typeColumn and sideColumn');
    });

    it('rejects empty typeValues and typeValues with an unknown type', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ typeValues: {} }) }),
                ],
            }),
        ).toThrow('must not be empty');
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ typeValues: { BUY: 'Hold' } }) }),
                ],
            }),
        ).toThrow('must be one of');
    });

    it('rejects typeValues keys that collide ignoring case and whitespace', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({
                        mapping: validMapping({ typeValues: { BUY: 'Purchase', ' buy ': 'Sale' } }),
                    }),
                ],
            }),
        ).toThrow('distinct ignoring case');
    });

    it('rejects sideValues with an unknown key and with identical buy and sell', () => {
        const sideMapping = () => {
            const mapping = validMapping();
            delete mapping.typeColumn;
            delete mapping.typeValues;
            mapping.sideColumn = 'Side';
            return mapping;
        };
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({
                        mapping: { ...sideMapping(), sideValues: { hold: 'HOLD' } },
                    }),
                ],
            }),
        ).toThrow('buy or sell');
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({
                        mapping: { ...sideMapping(), sideValues: { buy: 'BUY', sell: 'BUY' } },
                    }),
                ],
            }),
        ).toThrow('buy and sell must differ');
    });

    it('rejects an unsupported currency and date format', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ currency: 'BTC' }) }),
                ],
            }),
        ).toThrow('currency is unsupported');
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ dateFormat: 'mm/dd/yyyy' }) }),
                ],
            }),
        ).toThrow('dateFormat is unsupported');
    });

    it('rejects more than one amount source', () => {
        const mapping = validMapping();
        delete mapping.amountColumn;
        mapping.debitColumn = 'Debit';
        mapping.creditColumn = 'Credit';
        mapping.amountColumn = 'Amount';
        expect(() =>
            validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate({ mapping })] }),
        ).toThrow('at most one of amountColumn, debitColumn, creditColumn');
    });

    it('requires debit with credit and quantity with unit price', () => {
        const debitOnly = validMapping();
        delete debitOnly.amountColumn;
        debitOnly.debitColumn = 'Debit';
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [validTemplate({ mapping: debitOnly })],
            }),
        ).toThrow('debitColumn and creditColumn must be specified together');
        const quantityOnly = validMapping();
        quantityOnly.quantityColumn = 'Qty';
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [validTemplate({ mapping: quantityOnly })],
            }),
        ).toThrow('quantityColumn and unitPriceColumn must be specified together');
    });

    it('rejects a column claimed by two mapping fields', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ amountColumn: 'Date' }) }),
                ],
            }),
        ).toThrow('is used by both');
    });

    it('rejects duplicate ignored columns and ignored columns that are also mapped', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ ignoredColumns: ['X', 'X'] }) }),
                ],
            }),
        ).toThrow('must not contain duplicates');
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate({ mapping: validMapping({ ignoredColumns: ['Date'] }) }),
                ],
            }),
        ).toThrow('is also mapped');
    });

    it('still detects a duplicate after a validation round-trip (mapping key order is preserved)', () => {
        const once = validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate()] });
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    once.ledgerImportTemplates[0],
                    validTemplate({ templateId: 'template-2', name: 'Second' }),
                ],
            }),
        ).toThrow('must not duplicate a providerId');
    });

    it('rejects duplicate template ids', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [validTemplate(), validTemplate()],
            }),
        ).toThrow('IDs must be unique');
    });

    it('rejects a duplicate providerId with an identical mapping', () => {
        expect(() =>
            validateLedgerImportTemplates({
                ledgerImportTemplates: [
                    validTemplate(),
                    validTemplate({ templateId: 'template-2', name: 'Second' }),
                ],
            }),
        ).toThrow('must not duplicate a providerId');
    });

    it('accepts the same mapping under a different provider', () => {
        const result = validateLedgerImportTemplates({
            ledgerImportTemplates: [
                validTemplate(),
                validTemplate({
                    templateId: 'template-2',
                    name: 'Second',
                    providerId: 'groww',
                    providerName: 'Groww',
                }),
            ],
        });
        expect(result.ledgerImportTemplates).toHaveLength(2);
    });
});

describe('Mission 9 S7 template mapping rules', () => {
    const withMapping = (mapping) => () =>
        validateLedgerImportTemplates({ ledgerImportTemplates: [validTemplate({ mapping })] });

    it('accepts typeValues mapping to each new type', () => {
        const mapping = validMapping({
            typeValues: { DEP: 'Deposit', WDL: 'Withdrawal', TRF: 'Transfer' },
            destinationAccountColumn: 'Destination',
            quantityColumn: 'Qty',
            unitPriceColumn: 'Price',
        });
        const result = validateLedgerImportTemplates({
            ledgerImportTemplates: [validTemplate({ mapping })],
        });
        expect(result.ledgerImportTemplates[0].mapping).toEqual(mapping);
    });

    it('refuses typeValues mapping to Other', () => {
        expect(withMapping(validMapping({ typeValues: { MISC: 'Other' } }))).toThrow(
            'typeValues values must be one of',
        );
    });

    it('accepts a cash-only mapping without instrumentColumn', () => {
        const mapping = validMapping({ typeValues: { DEP: 'Deposit', WDL: 'Withdrawal' } });
        delete mapping.instrumentColumn;
        const result = validateLedgerImportTemplates({
            ledgerImportTemplates: [validTemplate({ mapping })],
        });
        expect(result.ledgerImportTemplates[0].mapping).not.toHaveProperty('instrumentColumn');
    });

    it('refuses a missing instrumentColumn when any mapped type needs an instrument', () => {
        for (const typeValues of [
            { BUY: 'Purchase' },
            { DEP: 'Deposit', DIV: 'Dividend' },
            { TRF: 'Transfer' },
        ]) {
            const mapping = validMapping({
                typeValues,
                destinationAccountColumn: 'Destination',
                quantityColumn: 'Qty',
                unitPriceColumn: 'Price',
            });
            delete mapping.instrumentColumn;
            expect(withMapping(mapping)).toThrow(
                'instrumentColumn is required unless typeValues maps only Deposit and Withdrawal rows',
            );
        }
    });

    it('refuses a missing instrumentColumn on a side-column mapping', () => {
        const mapping = validMapping({ sideColumn: 'Side' });
        delete mapping.typeColumn;
        delete mapping.typeValues;
        delete mapping.instrumentColumn;
        expect(withMapping(mapping)).toThrow('instrumentColumn is required');
    });

    it('requires destinationAccountColumn and quantityColumn when Transfer is mapped', () => {
        expect(
            withMapping(
                validMapping({
                    typeValues: { TRF: 'Transfer' },
                    quantityColumn: 'Qty',
                    unitPriceColumn: 'Price',
                }),
            ),
        ).toThrow('includes Transfer but no destinationAccountColumn is supplied');
        expect(
            withMapping(
                validMapping({
                    typeValues: { TRF: 'Transfer' },
                    destinationAccountColumn: 'Destination',
                }),
            ),
        ).toThrow('includes Transfer but no quantityColumn is supplied');
    });

    it('claims destinationAccountColumn like every other column', () => {
        expect(
            withMapping(
                validMapping({
                    typeValues: { TRF: 'Transfer' },
                    destinationAccountColumn: 'Date',
                    quantityColumn: 'Qty',
                    unitPriceColumn: 'Price',
                }),
            ),
        ).toThrow('is used by both');
        expect(
            withMapping(validMapping({ destinationAccountColumn: '  ' })),
        ).toThrow('destinationAccountColumn must be a non-empty string');
        expect(
            withMapping(validMapping({ ignoredColumns: ['Destination'], destinationAccountColumn: 'Destination' })),
        ).toThrow('is also mapped');
    });
});
