import { describe, expect, it } from 'vitest';

import { Currency, InvestmentTransactionType } from '../src/index.js';
import {
    appendLedgerImportTemplateToCollection,
    createLedgerImportTemplate,
    createLedgerImportTemplateCollection,
    findLedgerImportTemplate,
    parseLedgerImportTemplateCollection,
    serializeLedgerImportTemplateCollection,
    updateLedgerImportTemplate,
    updateLedgerImportTemplateInCollection,
    validateLedgerImportTemplateMapping,
    type LedgerImportTemplate,
    type StatementFieldMapping,
} from '../src/investments/LedgerImportTemplate.js';

const createdAt = new Date('2026-12-01T04:00:00.000Z');

const mapping: StatementFieldMapping = {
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

function template(overrides: Partial<LedgerImportTemplate> = {}): LedgerImportTemplate {
    return createLedgerImportTemplate({
        templateId: 'template-1',
        name: 'Synthetic Broker',
        providerId: 'synthetic-broker',
        providerName: 'Synthetic Broker',
        mapping,
        createdAt,
        createdBy: 'operator-1',
        ...overrides,
    });
}

describe('createLedgerImportTemplate', () => {
    it('creates a template with canonical timestamps', () => {
        const created = template();
        expect(created.templateId).toBe('template-1');
        expect(created.createdAt).toBe('2026-12-01T04:00:00.000Z');
        expect(created.updatedAt).toBe('2026-12-01T04:00:00.000Z');
        expect(created.mapping).toEqual(mapping);
        expect(created.mapping).not.toBe(mapping);
    });

    it('rejects a mapping with two amount sources', () => {
        expect(() =>
            template({
                mapping: {
                    ...mapping,
                    debitColumn: 'Debit',
                    creditColumn: 'Credit',
                },
            }),
        ).toThrow('at most one amount source');
    });

    it('rejects a mapping that feeds one column to two fields', () => {
        expect(() =>
            template({
                mapping: { ...mapping, instrumentColumn: 'TradeDate' },
            }),
        ).toThrow('mapped to both');
    });

    it('rejects a mapping with both typeColumn and sideColumn', () => {
        expect(() =>
            template({
                mapping: {
                    ...mapping,
                    typeColumn: 'Type',
                    typeValues: { BUY: InvestmentTransactionType.Purchase },
                },
            }),
        ).toThrow('exactly one of typeColumn and sideColumn');
    });

    it('rejects a mapping with an unknown currency', () => {
        expect(() =>
            template({
                mapping: { ...mapping, currency: 'XXX' as unknown as Currency },
            }),
        ).toThrow('currency must be one of');
    });

    it('rejects a mapping with an unknown field', () => {
        expect(() =>
            template({
                mapping: { ...mapping, brokerColumn: 'Broker' } as StatementFieldMapping,
            }),
        ).toThrow('unknown field');
    });

    it('rejects typeValues with an unsupported transaction type', () => {
        expect(() =>
            validateLedgerImportTemplateMapping({
                ...mapping,
                sideColumn: undefined,
                typeColumn: 'Type',
                typeValues: { BUY: 'Hold' },
            }),
        ).toThrow('must be one of');
    });
});

describe('updateLedgerImportTemplate', () => {
    it('supersedes the mapping under the same id', () => {
        const created = template();
        const updated = updateLedgerImportTemplate(created, {
            mapping: { ...mapping, dateFormat: 'yyyy-mm-dd' },
            updatedAt: new Date('2026-12-02T04:00:00.000Z'),
            updatedBy: 'operator-2',
        });
        expect(updated.templateId).toBe('template-1');
        expect(updated.createdAt).toBe(created.createdAt);
        expect(updated.createdBy).toBe('operator-1');
        expect(updated.mapping.dateFormat).toBe('yyyy-mm-dd');
        expect(updated.updatedAt).toBe('2026-12-02T04:00:00.000Z');
        expect(updated.updatedBy).toBe('operator-2');
    });

    it('refuses an updatedAt before createdAt', () => {
        expect(() =>
            updateLedgerImportTemplate(template(), {
                updatedAt: new Date('2026-11-30T04:00:00.000Z'),
            }),
        ).toThrow('cannot precede createdAt');
    });
});

describe('LedgerImportTemplateCollection', () => {
    it('appends, finds, updates and round-trips templates', () => {
        let collection = createLedgerImportTemplateCollection({
            sourceName: 'Synthetic template store',
            createdAt,
        });
        collection = appendLedgerImportTemplateToCollection(collection, template());
        expect(collection.templateCount).toBe(1);
        expect(findLedgerImportTemplate(collection, 'template-1')?.name).toBe('Synthetic Broker');
        const updated = updateLedgerImportTemplate(template(), {
            name: 'Synthetic Broker v2',
            updatedAt: new Date('2026-12-02T04:00:00.000Z'),
        });
        collection = updateLedgerImportTemplateInCollection(collection, updated);
        expect(findLedgerImportTemplate(collection, 'template-1')?.name).toBe(
            'Synthetic Broker v2',
        );
        const parsed = parseLedgerImportTemplateCollection(
            serializeLedgerImportTemplateCollection(collection),
        );
        expect(parsed).toEqual(collection);
    });

    it('refuses a duplicate template id', () => {
        let collection = createLedgerImportTemplateCollection({
            sourceName: 'Synthetic template store',
            createdAt,
        });
        collection = appendLedgerImportTemplateToCollection(collection, template());
        expect(() => appendLedgerImportTemplateToCollection(collection, template())).toThrow(
            'already contains template',
        );
    });

    it('refuses an identical mapping for the same provider under a new id', () => {
        let collection = createLedgerImportTemplateCollection({
            sourceName: 'Synthetic template store',
            createdAt,
        });
        collection = appendLedgerImportTemplateToCollection(collection, template());
        expect(() =>
            appendLedgerImportTemplateToCollection(
                collection,
                template({ templateId: 'template-2', name: 'Copy' }),
            ),
        ).toThrow('already contains an identical template');
    });

    it('refuses an update for an unknown template', () => {
        const collection = createLedgerImportTemplateCollection({
            sourceName: 'Synthetic template store',
            createdAt,
        });
        expect(() => updateLedgerImportTemplateInCollection(collection, template())).toThrow(
            'has no template',
        );
    });

    it('refuses a hand-edited count', () => {
        const collection = appendLedgerImportTemplateToCollection(
            createLedgerImportTemplateCollection({
                sourceName: 'Synthetic template store',
                createdAt,
            }),
            template(),
        );
        const parsed = JSON.parse(serializeLedgerImportTemplateCollection(collection)) as Record<
            string,
            unknown
        >;
        parsed['templateCount'] = 2;
        expect(() => parseLedgerImportTemplateCollection(JSON.stringify(parsed))).toThrow(
            'templateCount does not match',
        );
    });
});
