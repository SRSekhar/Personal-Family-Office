import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentTransaction,
    InvestmentTransactionType,
    Money,
    validateInvestmentTransactionProvenance,
} from '@pfo/models';

import { parseCanonicalUtcTimestamp } from './portfolio-input.js';

export interface ParsedInvestmentTransactionImportInput {
    readonly sourceName: string;
    readonly transactions: readonly InvestmentTransaction[];
}

/**
 * Parses a versioned transaction import envelope into validated domain
 * transactions. Every row is constructed through InvestmentTransaction, so
 * its arithmetic, sign and currency rules apply; the first malformed row
 * fails the whole parse with a path-qualified reason. Duplicate detection
 * is deliberately not done here — the duplicate report is the tool that
 * reports duplicates, and rejecting them at parse time would hide them.
 *
 * Envelope (schemaVersion 1):
 * { sourceName, transactions: [{ id, accountId, instrumentId, type,
 *   cashAmount: { amount, currency }, date, recordedAt, cashAccountId?,
 *   cashAccountLinkedAt?, quantity?, unitPrice?, externalReference?, notes?,
 *   destinationAccountId?, provenance? }] }
 * Transfer requires destinationAccountId and zero cash; Deposit and
 * Withdrawal are cash-only with instrumentId '' (Mission 9, S7).
 * Dates are canonical ISO-8601 UTC timestamps. Amounts are signed from the
 * investor perspective, exactly as InvestmentTransaction requires.
 */
export function parseInvestmentTransactionImportInput(
    payload: unknown,
): ParsedInvestmentTransactionImportInput {
    const root = asRecord(payload, 'input');
    assertOnlyKeys(root, ['schemaVersion', 'sourceName', 'transactions'], 'input');

    if (root['schemaVersion'] !== 1) {
        throw new Error('input.schemaVersion must be 1.');
    }

    const sourceName = requireString(root['sourceName'], 'input.sourceName');
    const transactions = parseArray(root['transactions'], 'input.transactions', parseTransaction);

    return { sourceName, transactions };
}

function parseTransaction(value: unknown, path: string): InvestmentTransaction {
    const record = asRecord(value, path);
    assertOnlyKeys(
        record,
        [
            'id',
            'accountId',
            'instrumentId',
            'type',
            'cashAmount',
            'date',
            'recordedAt',
            'cashAccountId',
            'cashAccountLinkedAt',
            'quantity',
            'unitPrice',
            'externalReference',
            'notes',
            'destinationAccountId',
            'provenance',
        ],
        path,
    );

    const cashAccountId = optionalNonEmptyString(record, 'cashAccountId', path);
    const cashAccountLinkedAt =
        'cashAccountLinkedAt' in record
            ? parseCanonicalUtcTimestamp(
                  record['cashAccountLinkedAt'],
                  `${path}.cashAccountLinkedAt`,
              )
            : undefined;
    const quantity =
        'quantity' in record ? requireNumber(record['quantity'], `${path}.quantity`) : undefined;
    const unitPrice =
        'unitPrice' in record ? parseMoney(record['unitPrice'], `${path}.unitPrice`) : undefined;
    const externalReference = optionalNonEmptyString(record, 'externalReference', path);
    const notes = optionalString(record, 'notes', path);
    const destinationAccountId = optionalNonEmptyString(record, 'destinationAccountId', path);
    const type = parseEnum(
        record['type'],
        Object.values(InvestmentTransactionType),
        `${path}.type`,
    );
    // Deposit/Withdrawal are cash-only: instrumentId must be ''.
    const instrumentId = type === InvestmentTransactionType.Deposit
        || type === InvestmentTransactionType.Withdrawal
        ? requireCashOnlyInstrumentId(record['instrumentId'], `${path}.instrumentId`)
        : requireString(record['instrumentId'], `${path}.instrumentId`);

    try {
        return new InvestmentTransaction({
            id: Identifier.create(requireString(record['id'], `${path}.id`)),
            accountId: requireString(record['accountId'], `${path}.accountId`),
            instrumentId,
            type,
            cashAmount: parseMoney(record['cashAmount'], `${path}.cashAmount`),
            date: parseCanonicalUtcTimestamp(record['date'], `${path}.date`),
            recordedAt: parseCanonicalUtcTimestamp(record['recordedAt'], `${path}.recordedAt`),
            ...(cashAccountId === undefined ? {} : { cashAccountId }),
            ...(cashAccountLinkedAt === undefined ? {} : { cashAccountLinkedAt }),
            ...(quantity === undefined ? {} : { quantity }),
            ...(unitPrice === undefined ? {} : { unitPrice }),
            ...(externalReference === undefined ? {} : { externalReference }),
            ...(notes === undefined ? {} : { notes }),
            ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
            ...('provenance' in record
                ? { provenance: validateInvestmentTransactionProvenance(record['provenance']) }
                : {}),
        });
    } catch (error) {
        if (error instanceof Error) {
            throw new Error(`${path}: ${error.message}`, { cause: error });
        }
        throw error;
    }
}

function parseMoney(value: unknown, path: string): Money {
    const record = asRecord(value, path);
    assertOnlyKeys(record, ['amount', 'currency'], path);
    return new Money(
        requireNumber(record['amount'], `${path}.amount`),
        parseEnum(record['currency'], Object.values(Currency), `${path}.currency`),
    );
}

function parseArray<T>(
    value: unknown,
    path: string,
    parser: (item: unknown, itemPath: string) => T,
): T[] {
    if (!Array.isArray(value)) {
        throw new Error(`${path} must be an array.`);
    }

    return value.map((item: unknown, index: number) => parser(item, `${path}[${String(index)}]`));
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${path} must be an object.`);
    }
    return value as Record<string, unknown>;
}

function assertOnlyKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    path: string,
): void {
    const unexpected = Object.keys(record).filter((key) => !allowed.includes(key));
    if (unexpected.length > 0) {
        throw new Error(`${path} contains unsupported field(s): ${unexpected.join(', ')}.`);
    }
}

function requireString(value: unknown, path: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${path} must be a non-empty string.`);
    }
    return value.trim();
}

function requireCashOnlyInstrumentId(value: unknown, path: string): string {
    if (value !== '') {
        throw new Error(`${path} must be '' for cash-only Deposit and Withdrawal transactions.`);
    }
    return '';
}

function optionalString(
    record: Record<string, unknown>,
    key: string,
    path: string,
): string | undefined {
    if (!(key in record)) {
        return undefined;
    }
    if (typeof record[key] !== 'string') {
        throw new Error(`${path}.${key} must be a string when provided.`);
    }
    return record[key].trim();
}

function optionalNonEmptyString(
    record: Record<string, unknown>,
    key: string,
    path: string,
): string | undefined {
    if (!(key in record)) {
        return undefined;
    }
    return requireString(record[key], `${path}.${key}`);
}

function requireNumber(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${path} must be a finite number.`);
    }
    return value;
}

function parseEnum<T extends string>(value: unknown, values: readonly T[], path: string): T {
    if (typeof value !== 'string' || !values.includes(value as T)) {
        throw new Error(`${path} must be one of: ${values.join(', ')}.`);
    }
    return value as T;
}
