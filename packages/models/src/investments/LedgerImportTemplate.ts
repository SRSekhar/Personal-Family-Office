import { Currency } from '../common/Currency.js';
import { STATEMENT_DATE_FORMATS, type StatementFieldMapping } from './InvestmentStatementImport.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

export type { StatementFieldMapping } from './InvestmentStatementImport.js';

/**
 * Named import template: a durable, operator-defined mapping from one
 * provider's statement layout onto the canonical ledger.
 *
 * A statement file never uses the ledger's canonical layout, so every
 * import needs a `StatementFieldMapping`. Re-typing that mapping for
 * every import is error-prone — a mistyped column silently drops rows
 * into `mappingErrors` — so the mapping is stored once, under a name,
 * and reused. The template carries no statement data and no ledger
 * data: it is configuration, and applying it still runs the full
 * strict preview (mapping validation against the actual header,
 * duplicate detection, preview checksums) every time, so a template
 * can never smuggle a bad row past the import gate.
 *
 * No broker-specific layouts are blessed here: a template is created
 * by the operator from the provider's actual export, and the mapping
 * is validated header-independently at creation (field rules,
 * one-column-per-field, amount-source rules) and fully against the
 * statement header at import time. There is no delete operation:
 * a template that must no longer be used is superseded by updating it
 * (same id, new `updatedAt`); history is preserved by the collection
 * being append-only for adds.
 */

export const LEDGER_IMPORT_TEMPLATE_COLLECTION_MAX_BYTES = 10 * 1024 * 1024;

export const LEDGER_IMPORT_TEMPLATE_COLLECTION_SCHEMA_VERSION = 1;

export interface LedgerImportTemplate {
    readonly templateId: string;
    readonly name: string;
    /** Stable provider key, e.g. `synthetic-broker`; never a display name. */
    readonly providerId: string;
    readonly providerName: string;
    readonly description?: string;
    readonly mapping: StatementFieldMapping;
    readonly createdAt: string;
    readonly createdBy: string;
    readonly updatedAt: string;
    readonly updatedBy?: string;
}

export interface CreateLedgerImportTemplateInput {
    readonly templateId: string;
    readonly name: string;
    readonly providerId: string;
    readonly providerName: string;
    readonly description?: string;
    readonly mapping: StatementFieldMapping;
    readonly createdAt: Date;
    readonly createdBy: string;
}

export interface UpdateLedgerImportTemplateInput {
    readonly name?: string;
    readonly providerName?: string;
    readonly description?: string;
    readonly mapping?: StatementFieldMapping;
    readonly updatedAt: Date;
    readonly updatedBy?: string;
}

export interface LedgerImportTemplateCollection {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly templateCount: number;
    readonly templates: readonly LedgerImportTemplate[];
}

const TEMPLATE_FIELDS = [
    'templateId',
    'name',
    'providerId',
    'providerName',
    'description',
    'mapping',
    'createdAt',
    'createdBy',
    'updatedAt',
    'updatedBy',
] as const;

const MAPPING_FIELDS = [
    'accountId',
    'currency',
    'dateColumn',
    'dateFormat',
    'instrumentColumn',
    'externalReferenceColumn',
    'destinationAccountColumn',
    'typeColumn',
    'typeValues',
    'sideColumn',
    'sideValues',
    'amountColumn',
    'debitColumn',
    'creditColumn',
    'quantityColumn',
    'unitPriceColumn',
    'notesColumn',
    'ignoredColumns',
] as const;

export function createLedgerImportTemplate(
    input: CreateLedgerImportTemplateInput,
): LedgerImportTemplate {
    const templateId = requireNonEmptyString(input.templateId, 'Import template templateId');
    const name = requireNonEmptyString(input.name, 'Import template name');
    const providerId = requireNonEmptyString(input.providerId, 'Import template providerId');
    const providerName = requireNonEmptyString(input.providerName, 'Import template providerName');
    const createdBy = requireNonEmptyString(input.createdBy, 'Import template createdBy');
    const createdAt = requireValidDate(input.createdAt, 'Import template createdAt');
    if (input.description !== undefined && input.description.trim().length === 0) {
        throw new RangeError('Import template description must be non-empty when provided.');
    }
    validateLedgerImportTemplateMapping(input.mapping);
    return {
        templateId,
        name,
        providerId,
        providerName,
        ...(input.description === undefined ? {} : { description: input.description }),
        mapping: cloneMapping(input.mapping),
        createdAt: createdAt.toISOString(),
        createdBy,
        updatedAt: createdAt.toISOString(),
    };
}

export function updateLedgerImportTemplate(
    template: LedgerImportTemplate,
    changes: UpdateLedgerImportTemplateInput,
): LedgerImportTemplate {
    validateLedgerImportTemplate(template);
    const updatedAt = requireValidDate(changes.updatedAt, 'Import template updatedAt');
    if (new Date(template.createdAt).getTime() > updatedAt.getTime()) {
        throw new RangeError('Import template updatedAt cannot precede createdAt.');
    }
    const next: LedgerImportTemplate = {
        ...template,
        ...(changes.name === undefined
            ? {}
            : { name: requireNonEmptyString(changes.name, 'Import template name') }),
        ...(changes.providerName === undefined
            ? {}
            : {
                  providerName: requireNonEmptyString(
                      changes.providerName,
                      'Import template providerName',
                  ),
              }),
        ...(changes.description === undefined ? {} : { description: changes.description }),
        ...(changes.mapping === undefined
            ? {}
            : { mapping: cloneMapping(validateLedgerImportTemplateMapping(changes.mapping)) }),
        updatedAt: updatedAt.toISOString(),
        ...(changes.updatedBy === undefined ? {} : { updatedBy: changes.updatedBy }),
    };
    if (next.description !== undefined && next.description.trim().length === 0) {
        throw new RangeError('Import template description must be non-empty when provided.');
    }
    if (next.updatedBy !== undefined && next.updatedBy.trim().length === 0) {
        throw new RangeError('Import template updatedBy must be non-empty when provided.');
    }
    validateLedgerImportTemplate(next);
    return next;
}

/**
 * Header-independent mapping validation: every rule from
 * `validateStatementFieldMapping` that does not need a statement
 * header. Full header validation (column presence, unmapped columns)
 * still runs at import time against the actual file.
 */
export function validateLedgerImportTemplateMapping(mapping: unknown): StatementFieldMapping {
    if (!isRecord(mapping)) {
        throw new RangeError('Import template mapping must be an object.');
    }
    const unknownKeys = Object.keys(mapping).filter(
        (key) => !(MAPPING_FIELDS as readonly string[]).includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Import template mapping has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (typeof mapping['accountId'] !== 'string' || mapping['accountId'].trim().length === 0) {
        throw new RangeError('Statement import mapping requires a non-empty accountId.');
    }
    if (
        typeof mapping['currency'] !== 'string' ||
        !(Object.values(Currency) as readonly string[]).includes(mapping['currency'])
    ) {
        throw new RangeError(
            `Statement import mapping currency must be one of: ${Object.values(Currency).join(', ')}.`,
        );
    }
    if (
        typeof mapping['dateFormat'] !== 'string' ||
        !(STATEMENT_DATE_FORMATS as readonly string[]).includes(mapping['dateFormat'])
    ) {
        throw new RangeError(
            `Statement import mapping dateFormat must be one of: ${STATEMENT_DATE_FORMATS.join(', ')}.`,
        );
    }
    const required: ReadonlyArray<readonly [string, unknown]> = [
        ['dateColumn', mapping['dateColumn']],
        ['externalReferenceColumn', mapping['externalReferenceColumn']],
    ];
    for (const [label, column] of required) {
        if (typeof column !== 'string' || column.trim().length === 0) {
            throw new RangeError(`Statement import mapping requires a non-empty ${label}.`);
        }
    }
    const hasTypeColumn = mapping['typeColumn'] !== undefined;
    const hasSideColumn = mapping['sideColumn'] !== undefined;
    if (hasTypeColumn === hasSideColumn) {
        throw new RangeError(
            'Statement import mapping requires exactly one of typeColumn and sideColumn.',
        );
    }
    if (hasTypeColumn) {
        if (
            typeof mapping['typeColumn'] !== 'string' ||
            mapping['typeColumn'].trim().length === 0
        ) {
            throw new RangeError('Statement import mapping typeColumn must be a non-empty string.');
        }
        const typeValues = mapping['typeValues'];
        if (!isRecord(typeValues) || Object.keys(typeValues).length === 0) {
            throw new RangeError(
                'Statement import mapping typeColumn requires a non-empty typeValues map.',
            );
        }
        for (const [key, value] of Object.entries(typeValues)) {
            if (key.trim().length === 0) {
                throw new RangeError('Statement import mapping typeValues keys must be non-empty.');
            }
            if (
                !(Object.values(InvestmentTransactionType) as readonly string[]).includes(
                    value as string,
                )
            ) {
                throw new RangeError(
                    `Statement import mapping typeValues for "${key}" must be one of: ${Object.values(InvestmentTransactionType).join(', ')}.`,
                );
            }
        }
        const normalizedKeys = Object.keys(typeValues).map((key) => key.trim().toUpperCase());
        if (new Set(normalizedKeys).size !== normalizedKeys.length) {
            throw new RangeError(
                'Statement import mapping typeValues keys must be distinct after case-insensitive trimming.',
            );
        }
        // Cross-field rules for the new S7 types (mirrored in
        // validateStatementFieldMapping, which additionally checks
        // header presence).
        const mappedTypes = new Set(Object.values(typeValues));
        if (mapping['instrumentColumn'] === undefined) {
            const nonCash = [...mappedTypes].filter(
                (value) =>
                    value !== InvestmentTransactionType.Deposit &&
                    value !== InvestmentTransactionType.Withdrawal,
            );
            if (nonCash.length > 0) {
                throw new RangeError(
                    'Statement import mapping without an instrumentColumn can only map Deposit and Withdrawal rows.',
                );
            }
        }
        if (mappedTypes.has(InvestmentTransactionType.Transfer)) {
            if (mapping['destinationAccountColumn'] === undefined) {
                throw new RangeError(
                    'Statement import mapping typeValues includes Transfer but no destinationAccountColumn is supplied.',
                );
            }
            if (mapping['quantityColumn'] === undefined) {
                throw new RangeError(
                    'Statement import mapping typeValues includes Transfer but no quantityColumn is supplied.',
                );
            }
        }
    }
    if (hasSideColumn) {
        if (
            typeof mapping['sideColumn'] !== 'string' ||
            mapping['sideColumn'].trim().length === 0
        ) {
            throw new RangeError('Statement import mapping sideColumn must be a non-empty string.');
        }
        const sideValues = mapping['sideValues'];
        if (sideValues !== undefined) {
            if (!isRecord(sideValues)) {
                throw new RangeError('Statement import mapping sideValues must be an object.');
            }
            const sideKeys = Object.keys(sideValues).filter(
                (key) => !['buy', 'sell'].includes(key),
            );
            if (sideKeys.length > 0) {
                throw new RangeError(
                    `Statement import mapping sideValues has unknown field(s): ${sideKeys.sort().join(', ')}.`,
                );
            }
            for (const [label, value] of [
                ['sideValues.buy', sideValues['buy']],
                ['sideValues.sell', sideValues['sell']],
            ] as const) {
                if (
                    value !== undefined &&
                    (typeof value !== 'string' || value.trim().length === 0)
                ) {
                    throw new RangeError(
                        `Statement import mapping ${label} must be non-empty when provided.`,
                    );
                }
            }
        }
        const buy = ((sideValues?.['buy'] as string | undefined) ?? 'BUY').trim().toUpperCase();
        const sell = ((sideValues?.['sell'] as string | undefined) ?? 'SELL').trim().toUpperCase();
        if (buy === sell) {
            throw new RangeError('Statement import mapping sideValues buy and sell must differ.');
        }
    }
    const amountSources = [
        mapping['amountColumn'] !== undefined,
        mapping['debitColumn'] !== undefined || mapping['creditColumn'] !== undefined,
    ].filter(Boolean).length;
    if (amountSources > 1) {
        throw new RangeError(
            'Statement import mapping allows at most one amount source: amountColumn, or a debitColumn/creditColumn pair.',
        );
    }
    if (mapping['debitColumn'] !== undefined || mapping['creditColumn'] !== undefined) {
        if (mapping['debitColumn'] === undefined || mapping['creditColumn'] === undefined) {
            throw new RangeError(
                'Statement import mapping debitColumn and creditColumn must be supplied together.',
            );
        }
    }
    const hasQuantity = mapping['quantityColumn'] !== undefined;
    const hasUnitPrice = mapping['unitPriceColumn'] !== undefined;
    if (hasQuantity !== hasUnitPrice) {
        throw new RangeError(
            'Statement import mapping quantityColumn and unitPriceColumn must be supplied together.',
        );
    }
    const used = new Map<string, string>();
    const claim = (label: string, column: unknown): void => {
        if (column === undefined) {
            return;
        }
        if (typeof column !== 'string' || column.trim().length === 0) {
            throw new RangeError(`Statement import mapping ${label} must be a non-empty string.`);
        }
        const prior = used.get(column);
        if (prior !== undefined) {
            throw new RangeError(
                `Statement import mapping column "${column}" is mapped to both ${prior} and ${label}; each source column may feed at most one ledger field.`,
            );
        }
        used.set(column, label);
    };
    for (const label of [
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
    ] as const) {
        claim(label, mapping[label]);
    }
    const ignored = mapping['ignoredColumns'];
    if (ignored !== undefined) {
        if (!Array.isArray(ignored)) {
            throw new RangeError('Statement import mapping ignoredColumns must be an array.');
        }
        const seen = new Set<string>();
        for (const column of ignored as readonly unknown[]) {
            if (typeof column !== 'string' || column.trim().length === 0) {
                throw new RangeError(
                    'Statement import mapping ignoredColumns must be non-empty strings.',
                );
            }
            if (seen.has(column)) {
                throw new RangeError(
                    `Statement import mapping ignored column "${column}" is listed more than once.`,
                );
            }
            seen.add(column);
            if (used.has(column)) {
                throw new RangeError(
                    `Statement import mapping column "${column}" is both mapped and ignored.`,
                );
            }
        }
    }
    return mapping as unknown as StatementFieldMapping;
}

export function validateLedgerImportTemplate(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Import template must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) => !(TEMPLATE_FIELDS as readonly string[]).includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Import template has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    for (const key of ['templateId', 'name', 'providerId', 'providerName', 'createdBy'] as const) {
        if (typeof value[key] !== 'string' || value[key].trim().length === 0) {
            throw new RangeError(`Import template ${key} must be a non-empty string.`);
        }
    }
    if (
        value['description'] !== undefined &&
        (typeof value['description'] !== 'string' || value['description'].trim().length === 0)
    ) {
        throw new RangeError('Import template description must be non-empty when provided.');
    }
    if (
        value['updatedBy'] !== undefined &&
        (typeof value['updatedBy'] !== 'string' || value['updatedBy'].trim().length === 0)
    ) {
        throw new RangeError('Import template updatedBy must be non-empty when provided.');
    }
    validateLedgerImportTemplateMapping(value['mapping']);
    requireCanonicalTimestampString(value['createdAt'], 'Import template createdAt');
    requireCanonicalTimestampString(value['updatedAt'], 'Import template updatedAt');
    if (
        new Date(value['createdAt'] as string).getTime() >
        new Date(value['updatedAt'] as string).getTime()
    ) {
        throw new RangeError('Import template updatedAt cannot precede createdAt.');
    }
}

export function createLedgerImportTemplateCollection(options: {
    readonly sourceName: string;
    readonly createdAt: Date;
}): LedgerImportTemplateCollection {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Import template collection requires a non-empty sourceName.');
    }
    if (!(options.createdAt instanceof Date) || !Number.isFinite(options.createdAt.getTime())) {
        throw new RangeError('Import template collection createdAt must be a valid Date.');
    }
    return {
        schemaVersion: 1,
        sourceName: options.sourceName,
        createdAt: options.createdAt.toISOString(),
        templateCount: 0,
        templates: [],
    };
}

export function appendLedgerImportTemplateToCollection(
    collection: LedgerImportTemplateCollection,
    template: LedgerImportTemplate,
): LedgerImportTemplateCollection {
    validateLedgerImportTemplateCollection(collection);
    validateLedgerImportTemplate(template);
    if (collection.templates.some((existing) => existing.templateId === template.templateId)) {
        throw new RangeError(
            `Import template collection already contains template "${template.templateId}"; a template id is recorded once.`,
        );
    }
    if (
        collection.templates.some(
            (existing) =>
                existing.providerId === template.providerId &&
                JSON.stringify(existing.mapping) === JSON.stringify(template.mapping),
        )
    ) {
        throw new RangeError(
            `Import template collection already contains an identical template for provider "${template.providerId}"; save a distinct mapping instead.`,
        );
    }
    return {
        ...collection,
        templateCount: collection.templates.length + 1,
        templates: [...collection.templates, template],
    };
}

export function updateLedgerImportTemplateInCollection(
    collection: LedgerImportTemplateCollection,
    template: LedgerImportTemplate,
): LedgerImportTemplateCollection {
    validateLedgerImportTemplateCollection(collection);
    validateLedgerImportTemplate(template);
    const index = collection.templates.findIndex(
        (existing) => existing.templateId === template.templateId,
    );
    if (index === -1) {
        throw new RangeError(
            `Import template collection has no template "${template.templateId}" to update.`,
        );
    }
    const templates = [...collection.templates];
    templates[index] = template;
    return { ...collection, templates };
}

export function findLedgerImportTemplate(
    collection: LedgerImportTemplateCollection,
    templateId: string,
): LedgerImportTemplate | undefined {
    validateLedgerImportTemplateCollection(collection);
    return collection.templates.find((template) => template.templateId === templateId);
}

export function validateLedgerImportTemplateCollection(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Import template collection must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            !['schemaVersion', 'sourceName', 'createdAt', 'templateCount', 'templates'].includes(
                key,
            ),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Import template collection has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Import template collection schemaVersion must be 1.');
    }
    if (typeof value['sourceName'] !== 'string' || value['sourceName'].trim().length === 0) {
        throw new RangeError('Import template collection requires a non-empty sourceName.');
    }
    requireCanonicalTimestampString(value['createdAt'], 'Import template collection createdAt');
    if (!isNonNegativeInteger(value['templateCount'])) {
        throw new RangeError(
            'Import template collection templateCount must be a non-negative integer.',
        );
    }
    const templates = value['templates'];
    if (!Array.isArray(templates)) {
        throw new RangeError('Import template collection templates must be an array.');
    }
    const seen = new Set<string>();
    for (const raw of templates as readonly unknown[]) {
        validateLedgerImportTemplate(raw);
        const template = raw as LedgerImportTemplate;
        if (seen.has(template.templateId)) {
            throw new RangeError(
                `Import template collection contains template "${template.templateId}" more than once.`,
            );
        }
        seen.add(template.templateId);
    }
    if (value['templateCount'] !== templates.length) {
        throw new RangeError(
            'Import template collection templateCount does not match its templates.',
        );
    }
}

export function serializeLedgerImportTemplateCollection(
    collection: LedgerImportTemplateCollection,
): string {
    validateLedgerImportTemplateCollection(collection);
    return `${JSON.stringify(collection, null, 2)}\n`;
}

export function parseLedgerImportTemplateCollection(text: string): LedgerImportTemplateCollection {
    if (
        typeof text !== 'string' ||
        Buffer.byteLength(text, 'utf8') > LEDGER_IMPORT_TEMPLATE_COLLECTION_MAX_BYTES
    ) {
        throw new RangeError(
            `Import template collection exceeds the ${String(LEDGER_IMPORT_TEMPLATE_COLLECTION_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Import template collection is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerImportTemplateCollection(parsed);
    return parsed as LedgerImportTemplateCollection;
}

function cloneMapping(mapping: StatementFieldMapping): StatementFieldMapping {
    return JSON.parse(JSON.stringify(mapping)) as StatementFieldMapping;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value;
}

function requireCanonicalTimestampString(value: unknown, label: string): void {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
