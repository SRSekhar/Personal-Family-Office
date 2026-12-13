/**
 * Ledger import templates — dashboard-side contract.
 *
 * This is the dashboard mirror of `LedgerImportTemplate` in
 * `@pfo/models`. The dashboard cannot import the TypeScript packages,
 * so the strict validation lives here in plain JavaScript, with the
 * same rules: unknown fields are rejected at the template and mapping
 * levels; ids, names and provider fields must be non-empty; the
 * statement-field mapping must name each column at most once, use
 * exactly one of a type column or a side column, pair debit with
 * credit and quantity with unit price, and carry at most one amount
 * source. Mission 9 S7: `typeValues` may map to any of the nine
 * transaction types; `instrumentColumn` may be absent only when the
 * mapped types are Deposit/Withdrawal only (a cash-only statement),
 * and mapping Transfer requires both `destinationAccountColumn` and
 * `quantityColumn`. Duplicate template ids and duplicate (providerId, mapping)
 * pairs are refused. Timestamps are canonical ISO-8601 UTC strings
 * and `updatedAt` never precedes `createdAt`.
 *
 * Templates are updated by supersede (a new `updatedAt`), never
 * deleted. The dashboard is a review surface for them; the server
 * repository in `scripts/dashboard/ledger-persistence.mjs` applies
 * the model functions.
 */

const TEMPLATE_KEYS = [
    'templateId',
    'name',
    'description',
    'providerId',
    'providerName',
    'mapping',
    'createdAt',
    'updatedAt',
    'createdBy',
    'updatedBy',
];
const MAPPING_KEYS = [
    'accountId',
    'currency',
    'dateColumn',
    'dateFormat',
    'instrumentColumn',
    'externalReferenceColumn',
    'destinationAccountColumn',
    'typeColumn',
    'sideColumn',
    'typeValues',
    'sideValues',
    'amountColumn',
    'debitColumn',
    'creditColumn',
    'quantityColumn',
    'unitPriceColumn',
    'notesColumn',
    'ignoredColumns',
];
// Columns that may claim a statement column. A column may be claimed
// by at most one mapping field. `accountId` is a fixed account id for
// the statement, not a column, and `currency`/`dateFormat` are values,
// not columns.
const CLAIMABLE_MAPPING_FIELDS = [
    'dateColumn',
    'instrumentColumn',
    'externalReferenceColumn',
    'destinationAccountColumn',
    'typeColumn',
    'sideColumn',
    'amountColumn',
    'debitColumn',
    'creditColumn',
    'quantityColumn',
    'unitPriceColumn',
    'notesColumn',
];
const TRANSACTION_TYPES = [
    'Purchase',
    'Sale',
    'Dividend',
    'Interest',
    'Fee',
    'Tax',
    'Transfer',
    'Deposit',
    'Withdrawal',
];
const CURRENCIES = new Set([
    'INR',
    'USD',
    'EUR',
    'GBP',
    'AED',
    'SGD',
    'JPY',
    'AUD',
    'CAD',
    'CHF',
]);
const DATE_FORMATS = new Set([
    'iso',
    'yyyy-mm-dd',
    'dd-mmm-yyyy',
    'dd/mm/yyyy',
    'dd-mm-yyyy',
]);

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value;
}

function optionalNonEmptyString(value, label) {
    return value === undefined ? undefined : requireNonEmptyString(value, label);
}

function requireCanonicalTimestampString(value, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

function validateMapping(mapping) {
    if (!isRecord(mapping)) {
        throw new Error('Ledger import template mapping must be an object.');
    }
    rejectUnknownKeys(mapping, MAPPING_KEYS, 'Ledger import template mapping');
    // The model detects a duplicate (providerId, mapping) pair with
    // JSON.stringify, which is key-order sensitive, and clones mappings
    // order-preserving. The normalized mapping below therefore keeps
    // the input's key order: reordering the keys on a round-trip
    // would silently defeat duplicate detection.
    requireNonEmptyString(mapping.accountId, 'Ledger import template mapping accountId');
    if (typeof mapping.currency !== 'string' || !CURRENCIES.has(mapping.currency)) {
        throw new Error('Ledger import template mapping currency is unsupported.');
    }
    if (typeof mapping.dateFormat !== 'string' || !DATE_FORMATS.has(mapping.dateFormat)) {
        throw new Error('Ledger import template mapping dateFormat is unsupported.');
    }
    if (mapping.dateColumn === undefined) {
        throw new Error('Ledger import template mapping dateColumn is required.');
    }
    if (mapping.externalReferenceColumn === undefined) {
        throw new Error('Ledger import template mapping externalReferenceColumn is required.');
    }
    for (const field of CLAIMABLE_MAPPING_FIELDS) {
        if (mapping[field] !== undefined) {
            requireNonEmptyString(mapping[field], `Ledger import template mapping ${field}`);
        }
    }
    const hasTypeColumn = mapping.typeColumn !== undefined;
    const hasSideColumn = mapping.sideColumn !== undefined;
    let mappedTypes = null;
    if (hasTypeColumn === hasSideColumn) {
        throw new Error(
            'Ledger import template mapping must use exactly one of typeColumn and sideColumn.',
        );
    }
    if (hasTypeColumn) {
        if (!isRecord(mapping.typeValues)) {
            throw new Error('Ledger import template mapping typeValues must be an object.');
        }
        const keys = Object.keys(mapping.typeValues);
        if (keys.length === 0) {
            throw new Error('Ledger import template mapping typeValues must not be empty.');
        }
        const normalizedTypeValues = {};
        const seenKeys = new Set();
        for (const key of keys) {
            const normalizedKey = key.trim().toLowerCase();
            if (normalizedKey === '') {
                throw new Error('Ledger import template mapping typeValues keys must be non-empty.');
            }
            if (seenKeys.has(normalizedKey)) {
                throw new Error(
                    'Ledger import template mapping typeValues keys must be distinct ignoring case and surrounding whitespace.',
                );
            }
            seenKeys.add(normalizedKey);
            if (!TRANSACTION_TYPES.includes(mapping.typeValues[key])) {
                throw new Error(
                    `Ledger import template mapping typeValues values must be one of: ${TRANSACTION_TYPES.join(', ')}.`,
                );
            }
            normalizedTypeValues[key] = mapping.typeValues[key];
        }
        mappedTypes = new Set(Object.values(mapping.typeValues));
        // Cross-field rules for the S7 types, checked at mapping time
        // so a statement cannot be half-mapped before failing a row.
        if (mappedTypes.has('Transfer')) {
            if (mapping.destinationAccountColumn === undefined) {
                throw new Error(
                    'Ledger import template mapping typeValues includes Transfer but no destinationAccountColumn is supplied.',
                );
            }
            if (mapping.quantityColumn === undefined) {
                throw new Error(
                    'Ledger import template mapping typeValues includes Transfer but no quantityColumn is supplied.',
                );
            }
        }
    }
    // instrumentColumn may be absent only for a cash-only statement:
    // a type column mapping Deposit/Withdrawal rows and nothing else.
    // A side column maps Purchase/Sale, so it always needs one.
    if (mapping.instrumentColumn === undefined) {
        const cashOnly =
            mappedTypes !== null &&
            [...mappedTypes].every((type) => type === 'Deposit' || type === 'Withdrawal');
        if (!cashOnly) {
            throw new Error(
                'Ledger import template mapping instrumentColumn is required unless typeValues maps only Deposit and Withdrawal rows.',
            );
        }
    }
    if (hasSideColumn) {
        if (mapping.sideValues !== undefined) {
            if (!isRecord(mapping.sideValues)) {
                throw new Error('Ledger import template mapping sideValues must be an object.');
            }
            for (const key of Object.keys(mapping.sideValues)) {
                if (key !== 'buy' && key !== 'sell') {
                    throw new Error(
                        'Ledger import template mapping sideValues keys must be buy or sell.',
                    );
                }
                requireNonEmptyString(
                    mapping.sideValues[key],
                    `Ledger import template mapping sideValues ${key}`,
                );
            }
        }
        const buy = (mapping.sideValues?.buy ?? 'BUY').trim().toUpperCase();
        const sell = (mapping.sideValues?.sell ?? 'SELL').trim().toUpperCase();
        if (buy === sell) {
            throw new Error('Ledger import template mapping sideValues buy and sell must differ.');
        }
    }
    const amountSources = ['amountColumn', 'debitColumn', 'creditColumn'].filter(
        (field) => mapping[field] !== undefined,
    );
    if (amountSources.length > 1) {
        throw new Error(
            'Ledger import template mapping must use at most one of amountColumn, debitColumn, creditColumn.',
        );
    }
    if (
        (mapping.debitColumn === undefined) !== (mapping.creditColumn === undefined)
    ) {
        throw new Error(
            'Ledger import template mapping debitColumn and creditColumn must be specified together.',
        );
    }
    if (
        (mapping.quantityColumn === undefined) !== (mapping.unitPriceColumn === undefined)
    ) {
        throw new Error(
            'Ledger import template mapping quantityColumn and unitPriceColumn must be specified together.',
        );
    }
    // One statement column per mapping field.
    const usedColumns = new Map();
    for (const field of CLAIMABLE_MAPPING_FIELDS) {
        if (mapping[field] === undefined) {
            continue;
        }
        if (usedColumns.has(mapping[field])) {
            throw new Error(
                `Ledger import template mapping column ${mapping[field]} is used by both ${usedColumns.get(mapping[field])} and ${field}.`,
            );
        }
        usedColumns.set(mapping[field], field);
    }
    if (mapping.ignoredColumns !== undefined) {
        if (!Array.isArray(mapping.ignoredColumns)) {
            throw new Error('Ledger import template mapping ignoredColumns must be an array.');
        }
        const seenIgnored = new Set();
        for (const column of mapping.ignoredColumns) {
            requireNonEmptyString(column, 'Ledger import template mapping ignoredColumns entry');
            if (seenIgnored.has(column)) {
                throw new Error(
                    'Ledger import template mapping ignoredColumns must not contain duplicates.',
                );
            }
            seenIgnored.add(column);
            if (usedColumns.has(column)) {
                throw new Error(
                    `Ledger import template mapping ignored column ${column} is also mapped.`,
                );
            }
        }
    }
    // Copy in input key order (see the note above): the normalized
    // mapping must stringify exactly like the stored one.
    const normalized = {};
    for (const key of Object.keys(mapping)) {
        if (key === 'typeValues') {
            normalized.typeValues = { ...mapping.typeValues };
        } else if (key === 'sideValues') {
            normalized.sideValues = { ...mapping.sideValues };
        } else if (key === 'ignoredColumns') {
            normalized.ignoredColumns = [...mapping.ignoredColumns];
        } else {
            normalized[key] = mapping[key];
        }
    }
    return normalized;
}

function validateTemplate(item) {
    if (!isRecord(item)) {
        throw new Error('Ledger import template must be an object.');
    }
    rejectUnknownKeys(item, TEMPLATE_KEYS, 'Ledger import template');
    const templateId = requireNonEmptyString(item.templateId, 'Ledger import template templateId');
    const name = requireNonEmptyString(item.name, 'Ledger import template name');
    const description = optionalNonEmptyString(item.description, 'Ledger import template description');
    const providerId = requireNonEmptyString(item.providerId, 'Ledger import template providerId');
    const providerName = requireNonEmptyString(
        item.providerName,
        'Ledger import template providerName',
    );
    const mapping = validateMapping(item.mapping);
    const createdAt = requireCanonicalTimestampString(
        item.createdAt,
        'Ledger import template createdAt',
    );
    const updatedAt = requireCanonicalTimestampString(
        item.updatedAt,
        'Ledger import template updatedAt',
    );
    if (new Date(updatedAt).getTime() < new Date(createdAt).getTime()) {
        throw new Error('Ledger import template updatedAt must not precede createdAt.');
    }
    const createdBy = requireNonEmptyString(item.createdBy, 'Ledger import template createdBy');
    const updatedBy = optionalNonEmptyString(item.updatedBy, 'Ledger import template updatedBy');
    return {
        templateId,
        name,
        ...(description === undefined ? {} : { description }),
        providerId,
        providerName,
        mapping,
        createdAt,
        updatedAt,
        createdBy,
        ...(updatedBy === undefined ? {} : { updatedBy }),
    };
}

/** Validate and normalize the serialized ledger-import-template collection used by full-workspace backups. */
export function validateLedgerImportTemplates(input) {
    if (!input || typeof input !== 'object') {
        throw new Error('Ledger import template collections are required.');
    }
    if (!Array.isArray(input.ledgerImportTemplates)) {
        throw new Error('Ledger import templates must be an array.');
    }
    const templates = input.ledgerImportTemplates.map((item) => validateTemplate(item));
    const seenIds = new Set();
    const seenMappings = new Set();
    for (let index = 0; index < templates.length; index += 1) {
        const template = templates[index];
        if (seenIds.has(template.templateId)) {
            throw new Error('Ledger import template IDs must be unique.');
        }
        seenIds.add(template.templateId);
        // Duplicate detection mirrors the model: the stored mapping is a
        // JSON clone, so two mappings with the same keys in the same
        // order stringify identically. Compare the raw input mappings.
        const mappingKey = `${template.providerId}\n${JSON.stringify(input.ledgerImportTemplates[index].mapping)}`;
        if (seenMappings.has(mappingKey)) {
            throw new Error(
                'Ledger import templates must not duplicate a providerId with an identical mapping.',
            );
        }
        seenMappings.add(mappingKey);
    }
    return { ledgerImportTemplates: templates };
}
