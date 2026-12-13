import { Currency } from '../common/Currency.js';
import {
    type InvestmentTransaction,
    type InvestmentTransactionProvenance,
    validateInvestmentTransactionProvenance,
} from './InvestmentTransaction.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

/**
 * Unified transaction view: one read-only shape over the two
 * transaction stores the ledger already keeps — investment ledger
 * events (`InvestmentTransaction`) and cash movements (the durable
 * store's `CashMovement` rows).
 *
 * This is a projection, not a second source of truth: it never
 * stores anything, never edits anything, and every field traces
 * back to exactly one source record. It exists so transaction
 * history, drill-down and account summaries can be built once
 * instead of once per store, and so a cash movement and the
 * investment event it settles can be shown side by side without
 * either being counted twice — the view carries `source`, so a
 * consumer that sums by source can never double-count a settlement.
 *
 * All money is signed integer paise from the investor's perspective
 * (purchases, fees, withdrawals negative; sales, income, deposits
 * positive). Dates are calendar dates (`YYYY-MM-DD`); `recordedAt`
 * is a canonical ISO-8601 UTC timestamp.
 */

export type LedgerUnifiedTransactionSource = 'investment-ledger' | 'cash-movement';

export interface LedgerUnifiedTransaction {
    readonly id: string;
    readonly source: LedgerUnifiedTransactionSource;
    /** Investment account id, or cash account id for cash movements. */
    readonly accountId: string;
    /** Linked cash account for investment events; absent for cash movements. */
    readonly cashAccountId?: string;
    /** Absent for cash-only Deposit/Withdrawal and cash movements. */
    readonly instrumentId?: string;
    /** Transfer destination investment account; Transfer only. */
    readonly destinationAccountId?: string;
    /** Trade/Transfer quantity when the source event carries one. */
    readonly quantity?: number;
    /** Transaction origin, when recorded on the source event. */
    readonly provenance?: InvestmentTransactionProvenance;
    /** `InvestmentTransactionType` value, or cash-movement kind. */
    readonly kind: string;
    readonly cashAmountPaise: number;
    readonly currency: Currency;
    readonly date: string;
    readonly recordedAt: string;
    readonly externalReference?: string;
    readonly notes?: string;
    /** Cash-movement source record id, when the movement names one. */
    readonly sourceRecordId?: string;
}

/**
 * Structural input mirroring the durable store's `CashMovement`
 * row, without importing the store package (the models package
 * cannot depend on it). Currency is not stored on a cash movement:
 * the caller supplies it per cash account and an unknown account
 * is refused instead of guessed.
 */
export interface LedgerCashMovementInput {
    readonly id: string;
    readonly cashAccountId: string;
    readonly direction: 'in' | 'out';
    readonly amountPaise: number;
    readonly kind: string;
    readonly occurredAt: string;
    readonly source: string;
    readonly sourceRecordId: string | null;
    readonly importedAt: string;
}

const CASH_MOVEMENT_DIRECTIONS: ReadonlyArray<LedgerCashMovementInput['direction']> = ['in', 'out'];

export interface LedgerUnifiedTransactionSummary {
    readonly accountId: string;
    readonly currency: Currency;
    readonly transactionCount: number;
    readonly inPaise: number;
    readonly outPaise: number;
    readonly netPaise: number;
}

export function unifiedTransactionFromInvestmentTransaction(
    transaction: InvestmentTransaction,
): LedgerUnifiedTransaction {
    return {
        id: transaction.id.toString(),
        source: 'investment-ledger',
        accountId: transaction.accountId,
        ...(transaction.cashAccountId === undefined
            ? {}
            : { cashAccountId: transaction.cashAccountId }),
        ...(transaction.instrumentId === ''
            ? {}
            : { instrumentId: transaction.instrumentId }),
        ...(transaction.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: transaction.destinationAccountId }),
        ...(transaction.quantity === undefined
            ? {}
            : { quantity: transaction.quantity }),
        ...(transaction.provenance === undefined
            ? {}
            : { provenance: { ...transaction.provenance } }),
        kind: transaction.type,
        cashAmountPaise: Math.round(transaction.cashAmount.amount * 100),
        currency: transaction.cashAmount.currency,
        date: toIsoDate(transaction.date),
        recordedAt: transaction.recordedAt.toISOString(),
        ...(transaction.externalReference === undefined
            ? {}
            : { externalReference: transaction.externalReference }),
        ...(transaction.notes === undefined ? {} : { notes: transaction.notes }),
    };
}

export function unifiedTransactionsFromInvestmentLedger(
    transactions: readonly InvestmentTransaction[],
): readonly LedgerUnifiedTransaction[] {
    return sortLedgerUnifiedTransactions(
        transactions.map((transaction) => unifiedTransactionFromInvestmentTransaction(transaction)),
    );
}

export function unifiedTransactionFromCashMovement(
    movement: LedgerCashMovementInput,
    currency: Currency,
): LedgerUnifiedTransaction {
    if (typeof movement.id !== 'string' || movement.id.trim().length === 0) {
        throw new RangeError('Cash movement id must be a non-empty string.');
    }
    if (typeof movement.cashAccountId !== 'string' || movement.cashAccountId.trim().length === 0) {
        throw new RangeError('Cash movement cashAccountId must be a non-empty string.');
    }
    if (!CASH_MOVEMENT_DIRECTIONS.includes(movement.direction)) {
        throw new RangeError('Cash movement direction must be in or out.');
    }
    if (!Number.isSafeInteger(movement.amountPaise) || movement.amountPaise <= 0) {
        throw new RangeError('Cash movement amountPaise must be a positive safe integer.');
    }
    if (typeof movement.kind !== 'string' || movement.kind.trim().length === 0) {
        throw new RangeError('Cash movement kind must be a non-empty string.');
    }
    if (!(Object.values(Currency) as readonly string[]).includes(currency)) {
        throw new RangeError('Cash movement currency is not supported.');
    }
    const occurredAt = requireIsoDate(movement.occurredAt, 'Cash movement occurredAt');
    const importedAt = requireCanonicalTimestamp(movement.importedAt, 'Cash movement importedAt');
    if (typeof movement.source !== 'string' || movement.source.trim().length === 0) {
        throw new RangeError('Cash movement source must be a non-empty string.');
    }
    return {
        id: movement.id,
        source: 'cash-movement',
        accountId: movement.cashAccountId,
        kind: movement.kind,
        cashAmountPaise: movement.direction === 'in' ? movement.amountPaise : -movement.amountPaise,
        currency,
        date: occurredAt,
        recordedAt: importedAt,
        ...(movement.sourceRecordId === null ? {} : { sourceRecordId: movement.sourceRecordId }),
    };
}

export function unifiedTransactionsFromCashMovements(
    movements: readonly LedgerCashMovementInput[],
    cashAccountCurrencies: ReadonlyMap<string, Currency>,
): readonly LedgerUnifiedTransaction[] {
    return sortLedgerUnifiedTransactions(
        movements.map((movement) => {
            const currency = cashAccountCurrencies.get(movement.cashAccountId);
            if (currency === undefined) {
                throw new RangeError(
                    `Cash movement account "${movement.cashAccountId}" has no known currency; refusing to guess.`,
                );
            }
            return unifiedTransactionFromCashMovement(movement, currency);
        }),
    );
}

export function sortLedgerUnifiedTransactions(
    transactions: readonly LedgerUnifiedTransaction[],
): readonly LedgerUnifiedTransaction[] {
    return [...transactions]
        .map((transaction) => {
            validateLedgerUnifiedTransaction(transaction);
            return transaction;
        })
        .sort((a, b) => {
            if (a.date !== b.date) {
                return a.date < b.date ? -1 : 1;
            }
            if (a.recordedAt !== b.recordedAt) {
                return a.recordedAt < b.recordedAt ? -1 : 1;
            }
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
}

export function summarizeLedgerUnifiedTransactions(
    transactions: readonly LedgerUnifiedTransaction[],
): readonly LedgerUnifiedTransactionSummary[] {
    const byKey = new Map<string, LedgerUnifiedTransactionSummary>();
    for (const transaction of transactions) {
        validateLedgerUnifiedTransaction(transaction);
        const key = JSON.stringify([transaction.accountId, transaction.currency]);
        const existing = byKey.get(key);
        const inPaise = transaction.cashAmountPaise > 0 ? transaction.cashAmountPaise : 0;
        const outPaise = transaction.cashAmountPaise < 0 ? -transaction.cashAmountPaise : 0;
        if (existing === undefined) {
            byKey.set(key, {
                accountId: transaction.accountId,
                currency: transaction.currency,
                transactionCount: 1,
                inPaise,
                outPaise,
                netPaise: transaction.cashAmountPaise,
            });
        } else {
            byKey.set(key, {
                ...existing,
                transactionCount: existing.transactionCount + 1,
                inPaise: existing.inPaise + inPaise,
                outPaise: existing.outPaise + outPaise,
                netPaise: existing.netPaise + transaction.cashAmountPaise,
            });
        }
    }
    return [...byKey.values()].sort((a, b) => {
        if (a.accountId !== b.accountId) {
            return a.accountId < b.accountId ? -1 : 1;
        }
        return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;
    });
}

export function validateLedgerUnifiedTransaction(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Unified ledger transaction must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'id',
                'source',
                'accountId',
                'cashAccountId',
                'instrumentId',
                'destinationAccountId',
                'quantity',
                'provenance',
                'kind',
                'cashAmountPaise',
                'currency',
                'date',
                'recordedAt',
                'externalReference',
                'notes',
                'sourceRecordId',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Unified ledger transaction has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (typeof value['id'] !== 'string' || value['id'].trim().length === 0) {
        throw new RangeError('Unified ledger transaction id must be a non-empty string.');
    }
    if (value['source'] !== 'investment-ledger' && value['source'] !== 'cash-movement') {
        throw new RangeError('Unified ledger transaction source is not supported.');
    }
    if (typeof value['accountId'] !== 'string' || value['accountId'].trim().length === 0) {
        throw new RangeError('Unified ledger transaction accountId must be a non-empty string.');
    }
    if (
        typeof value['currency'] !== 'string' ||
        !(Object.values(Currency) as readonly string[]).includes(value['currency'])
    ) {
        throw new RangeError('Unified ledger transaction currency is not supported.');
    }
    if (!Number.isSafeInteger(value['cashAmountPaise'])) {
        throw new RangeError(
            'Unified ledger transaction cashAmountPaise must be a safe integer.',
        );
    }
    // Zero cash is meaningful only for a Transfer (holdings move,
    // no cash changes hands); every other event must move cash.
    if (
        value['cashAmountPaise'] === 0 &&
        !(value['source'] === 'investment-ledger' &&
            value['kind'] === InvestmentTransactionType.Transfer)
    ) {
        throw new RangeError(
            'Unified ledger transaction cashAmountPaise must be non-zero except for a Transfer.',
        );
    }
    if (value['provenance'] !== undefined) {
        if (value['source'] !== 'investment-ledger') {
            throw new RangeError(
                'Cash unified ledger transaction must not carry transaction provenance.',
            );
        }
        validateInvestmentTransactionProvenance(value['provenance']);
    }
    if (
        value['quantity'] !== undefined &&
        (typeof value['quantity'] !== 'number' ||
            !Number.isFinite(value['quantity']) ||
            value['quantity'] <= 0)
    ) {
        throw new RangeError(
            'Unified ledger transaction quantity must be positive when provided.',
        );
    }
    requireIsoDate(value['date'], 'Unified ledger transaction date');
    requireCanonicalTimestamp(value['recordedAt'], 'Unified ledger transaction recordedAt');
    if (value['source'] === 'investment-ledger') {
        if (
            typeof value['kind'] !== 'string' ||
            !(Object.values(InvestmentTransactionType) as readonly string[]).includes(value['kind'])
        ) {
            throw new RangeError('Investment unified ledger transaction kind is not supported.');
        }
        const kind = value['kind'] as unknown as InvestmentTransactionType;
        const amount = value['cashAmountPaise'] as number;
        const cashOnly =
            kind === InvestmentTransactionType.Deposit ||
            kind === InvestmentTransactionType.Withdrawal;
        if (cashOnly) {
            if (value['instrumentId'] !== undefined) {
                throw new RangeError(
                    'Deposit and withdrawal unified transactions are cash-only and must not carry an instrumentId.',
                );
            }
            if (value['quantity'] !== undefined) {
                throw new RangeError(
                    'Deposit and withdrawal unified transactions must not carry a quantity.',
                );
            }
        } else if (
            typeof value['instrumentId'] !== 'string' ||
            value['instrumentId'].trim().length === 0
        ) {
            throw new RangeError('Investment unified ledger transaction requires an instrumentId.');
        }
        if (kind === InvestmentTransactionType.Transfer) {
            if (
                typeof value['destinationAccountId'] !== 'string' ||
                value['destinationAccountId'].trim().length === 0 ||
                value['destinationAccountId'] === value['accountId']
            ) {
                throw new RangeError(
                    'Transfer unified transaction requires a destinationAccountId different from accountId.',
                );
            }
            if (value['quantity'] === undefined) {
                throw new RangeError('Transfer unified transaction requires a quantity.');
            }
            if (amount !== 0) {
                throw new RangeError('Transfer unified transaction cashAmountPaise must be zero.');
            }
        } else if (value['destinationAccountId'] !== undefined) {
            throw new RangeError(
                'Only Transfer unified transactions may carry a destinationAccountId.',
            );
        }
        if (
            (kind === InvestmentTransactionType.Purchase ||
                kind === InvestmentTransactionType.Fee ||
                kind === InvestmentTransactionType.Tax ||
                kind === InvestmentTransactionType.Withdrawal) &&
            amount >= 0
        ) {
            throw new RangeError(
                'Purchase, fee, tax and withdrawal unified transactions must be negative.',
            );
        }
        if (
            (kind === InvestmentTransactionType.Sale ||
                kind === InvestmentTransactionType.Dividend ||
                kind === InvestmentTransactionType.Interest ||
                kind === InvestmentTransactionType.Deposit) &&
            amount <= 0
        ) {
            throw new RangeError(
                'Sale, dividend, interest and deposit unified transactions must be positive.',
            );
        }
    } else {
        if (value['instrumentId'] !== undefined) {
            throw new RangeError('Cash unified ledger transaction must not carry an instrumentId.');
        }
        if (value['destinationAccountId'] !== undefined || value['quantity'] !== undefined) {
            throw new RangeError(
                'Cash unified ledger transaction must not carry a destinationAccountId or quantity.',
            );
        }
        if (typeof value['kind'] !== 'string' || value['kind'].trim().length === 0) {
            throw new RangeError(
                'Cash unified ledger transaction kind must be a non-empty string.',
            );
        }
    }
    for (const key of ['cashAccountId', 'externalReference', 'notes', 'sourceRecordId'] as const) {
        if (
            value[key] !== undefined &&
            (typeof value[key] !== 'string' || value[key].trim().length === 0)
        ) {
            throw new RangeError(
                `Unified ledger transaction ${key} must be non-empty when provided.`,
            );
        }
    }
}

function toIsoDate(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function requireIsoDate(value: unknown, label: string): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new RangeError(`${label} must be a YYYY-MM-DD date string.`);
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new RangeError(`${label} must be a valid YYYY-MM-DD date string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
