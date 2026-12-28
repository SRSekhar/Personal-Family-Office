import type { Identifier } from '@pfo/core';

import type { Currency } from '../common/Currency.js';
import { Money } from '../common/Money.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

/**
 * How a transaction entered the ledger (Mission 9, sequence 6/7).
 * Provenance answers "where did I come from" on the record itself;
 * before this, the source lived only on previews and outcome
 * reports, so a committed transaction could not trace its origin.
 * Absent provenance means a legacy record whose origin was not
 * recorded — displayed as not recorded, never guessed.
 */
export type InvestmentTransactionProvenanceSource =
    | 'manual'
    | 'import-session'
    | 'reconciliation-proposal'
    | 'provider-sync'
    | 'pending-review';

export interface InvestmentTransactionProvenance {
    readonly source: InvestmentTransactionProvenanceSource;
    /**
     * Identity of the originating record: the import session id,
     * correction proposal id or pending-review item id. Required
     * for those three sources; for `manual` and `provider-sync` it
     * may name the operator or provider when known.
     */
    readonly sourceId?: string;
}

const PROVENANCE_SOURCES: ReadonlySet<string> = new Set([
    'manual',
    'import-session',
    'reconciliation-proposal',
    'provider-sync',
    'pending-review',
]);

const PROVENANCE_SOURCES_REQUIRING_ID: ReadonlySet<string> = new Set([
    'import-session',
    'reconciliation-proposal',
    'pending-review',
]);

/**
 * Validate untrusted provenance input fail-closed and return a
 * normalized copy (trimmed sourceId, absent when not supplied).
 * Unknown fields are refused, never dropped.
 */
export function validateInvestmentTransactionProvenance(
    value: unknown,
): InvestmentTransactionProvenance {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new RangeError('Investment transaction provenance must be an object.');
    }
    const record = value as Record<string, unknown>;
    const unknownKeys = Object.keys(record).filter(
        (key) => key !== 'source' && key !== 'sourceId',
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Investment transaction provenance has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    const source = record['source'];
    if (typeof source !== 'string' || !PROVENANCE_SOURCES.has(source)) {
        throw new RangeError(
            'Investment transaction provenance source must be one of: manual, import-session, reconciliation-proposal, provider-sync, pending-review.',
        );
    }
    const rawSourceId = record['sourceId'];
    if (rawSourceId !== undefined
        && (typeof rawSourceId !== 'string' || rawSourceId.trim().length === 0)) {
        throw new RangeError(
            'Investment transaction provenance sourceId must be non-empty when provided.',
        );
    }
    const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : undefined;
    if (sourceId === undefined && PROVENANCE_SOURCES_REQUIRING_ID.has(source)) {
        throw new RangeError(
            `Investment transaction provenance source "${source}" requires a sourceId naming the originating record.`,
        );
    }
    return {
        source: source as InvestmentTransactionProvenanceSource,
        ...(sourceId === undefined ? {} : { sourceId }),
    };
}

export interface InvestmentTransactionInput {
    readonly id: Identifier;
    readonly accountId: string;
    /**
     * Instrument for the event. Deposit and Withdrawal are cash-only
     * funding events with no instrument: callers pass '' (or omit the
     * field) and the class normalizes it to ''. Every other type
     * requires a non-empty instrument id.
     */
    readonly instrumentId: string;
    readonly type: InvestmentTransactionType;
    /**
     * Signed cash movement from the investor's perspective:
     * purchase/fee/tax negative; sale/income positive; deposit
     * positive (cash into the account); withdrawal negative (cash out
     * of the account); transfer exactly zero (holdings move, no cash).
     */
    readonly cashAmount: Money;
    readonly date: Date;
    /** When this event was entered into the ledger; required for point-in-time analysis. */
    readonly recordedAt: Date;
    /** Cash settlement association; independent from the immutable financial event. */
    readonly cashAccountId?: string;
    /** When the settlement association was recorded; defaults to recordedAt for legacy linked events. */
    readonly cashAccountLinkedAt?: Date;
    readonly quantity?: number;
    readonly unitPrice?: Money;
    /**
     * Destination investment account for a Transfer. Required for
     * Transfer (and must differ from accountId); forbidden for every
     * other type. Existence and same-currency checks belong to the
     * analysis/import layers, which can see the account list.
     */
    readonly destinationAccountId?: string;
    readonly externalReference?: string;
    readonly notes?: string;
    /**
     * How this event entered the ledger. Optional so older records
     * remain valid unchanged; new entry paths (manual create,
     * import-session commit, correction apply, pending-review
     * commit, provider sync) stamp it explicitly.
     */
    readonly provenance?: InvestmentTransactionProvenance;
    /**
     * Basis transaction corrected by this append-only amount-correction
     * event (owner ruling 1C, 2026-12-19). Present only on a correction
     * generated from an owner-selected discrepancy and applied through
     * a correction proposal; the original event is never edited. A
     * non-trade correction keeps the basis type, so its signed delta may
     * run opposite the type's ordinary cash sign (for example a negative
     * Dividend correction reducing an over-recorded dividend). The
     * ledger validates that the basis exists and matches account,
     * instrument, currency and event date.
     */
    readonly correctionOfTransactionId?: string;
}

/**
 * Immutable, auditable investment ledger event.
 *
 * cashAmount is the actual signed cash movement for this event. Fees and taxes
 * should be recorded as separate negative events to avoid double-counting.
 * A Transfer has cashAmount exactly zero: it moves lots between two
 * accounts at their existing unit costs and books no realised gain.
 */
export class InvestmentTransaction {
    public readonly id: Identifier;
    public readonly accountId: string;
    public readonly instrumentId: string;
    public readonly type: InvestmentTransactionType;
    public readonly cashAmount: Money;
    public readonly date!: Date;
    public readonly recordedAt!: Date;
    public readonly cashAccountId: string | undefined;
    public readonly cashAccountLinkedAt!: Date | undefined;
    public readonly quantity: number | undefined;
    public readonly unitPrice: Money | undefined;
    public readonly destinationAccountId: string | undefined;
    public readonly externalReference: string | undefined;
    public readonly notes: string | undefined;
    public readonly provenance: InvestmentTransactionProvenance | undefined;
    public readonly correctionOfTransactionId: string | undefined;

    public constructor(input: InvestmentTransactionInput) {
        const isDepositOrWithdrawal = input.type === InvestmentTransactionType.Deposit
            || input.type === InvestmentTransactionType.Withdrawal;
        const isTransfer = input.type === InvestmentTransactionType.Transfer;
        if (!input.accountId.trim() || (!isDepositOrWithdrawal && !input.instrumentId.trim())) {
            throw new RangeError('Investment transaction requires account and instrument IDs.');
        }
        if (isDepositOrWithdrawal && input.instrumentId.trim()) {
            throw new RangeError('Deposit and withdrawal transactions are cash-only and cannot specify an instrument.');
        }
        if (!Object.values(InvestmentTransactionType).includes(input.type)) {
            throw new RangeError('Investment transaction type is not supported.');
        }
        if (!(input.cashAmount instanceof Money)) {
            throw new RangeError('Investment transaction cash amount must be a Money value.');
        }
        if (isTransfer) {
            if (input.cashAmount.amount !== 0) {
                throw new RangeError('Transfer cash amount must be exactly zero: holdings move, no cash changes hands.');
            }
        } else if (input.cashAmount.amount === 0) {
            throw new RangeError('Investment transaction cash amount must be a non-zero Money value.');
        }
        if (!(input.date instanceof Date) || !Number.isFinite(input.date.getTime())) {
            throw new RangeError('Investment transaction date must be valid.');
        }
        if (!(input.recordedAt instanceof Date) || !Number.isFinite(input.recordedAt.getTime())) {
            throw new RangeError('Investment transaction recorded-at date must be valid.');
        }
        const cashAccountId = input.cashAccountId?.trim();
        if (input.cashAccountId !== undefined && !cashAccountId) {
            throw new RangeError('Investment transaction cash account ID must be non-empty when provided.');
        }
        if (input.cashAccountLinkedAt !== undefined
            && (!(input.cashAccountLinkedAt instanceof Date) || !Number.isFinite(input.cashAccountLinkedAt.getTime()))) {
            throw new RangeError('Investment transaction cash-account link date must be valid.');
        }
        if (cashAccountId === undefined && input.cashAccountLinkedAt !== undefined) {
            throw new RangeError('A cash-account link date requires a cash account ID.');
        }
        const cashAccountLinkedAt = cashAccountId === undefined
            ? undefined
            : input.cashAccountLinkedAt ?? input.recordedAt;
        if (cashAccountLinkedAt !== undefined && cashAccountLinkedAt.getTime() < input.recordedAt.getTime()) {
            throw new RangeError('Cash-account link cannot predate the investment transaction record.');
        }

        const destinationAccountId = input.destinationAccountId?.trim();
        if (isTransfer) {
            if (!destinationAccountId) {
                throw new RangeError('Transfer requires a non-empty destination account ID.');
            }
            if (destinationAccountId === input.accountId.trim()) {
                throw new RangeError('Transfer destination account must differ from the source account.');
            }
        } else if (input.destinationAccountId !== undefined) {
            throw new RangeError('Only Transfer transactions may specify a destination account.');
        }

        const correctionOfTransactionId = input.correctionOfTransactionId?.trim();
        if (input.correctionOfTransactionId !== undefined && !correctionOfTransactionId) {
            throw new RangeError('Investment transaction correctionOfTransactionId must be non-empty when provided.');
        }
        if (correctionOfTransactionId !== undefined && correctionOfTransactionId === input.id.toString()) {
            throw new RangeError('Investment transaction cannot correct itself.');
        }
        const provenance = input.provenance === undefined
            ? undefined
            : validateInvestmentTransactionProvenance(input.provenance);
        if (correctionOfTransactionId !== undefined
            && provenance?.source !== 'reconciliation-proposal') {
            throw new RangeError(
                'Investment transaction correctionOfTransactionId requires reconciliation-proposal provenance naming the correction proposal.',
            );
        }
        // Only an explicitly linked correction may carry the opposite
        // cash sign for a non-trade type; ordinary events keep the
        // strict sign rules below.
        if (correctionOfTransactionId !== undefined && isTransfer) {
            throw new RangeError('Transfer transactions cannot be amount corrections.');
        }
        const isAmountCorrection = correctionOfTransactionId !== undefined;

        const isTrade = input.type === InvestmentTransactionType.Purchase
            || input.type === InvestmentTransactionType.Sale;
        if (isTrade) {
            if (input.quantity === undefined || !Number.isFinite(input.quantity) || input.quantity <= 0) {
                throw new RangeError('Purchase and sale transactions require a positive finite quantity.');
            }
            if (!(input.unitPrice instanceof Money) || input.unitPrice.amount <= 0) {
                throw new RangeError('Purchase and sale transactions require a positive unit price.');
            }
            if (input.unitPrice.currency !== input.cashAmount.currency) {
                throw new RangeError('Transaction cash amount and unit price must use the same currency.');
            }
            const expectedCashAmount = input.quantity * input.unitPrice.amount;
            if (!Number.isFinite(expectedCashAmount)
                || Math.abs(Math.abs(input.cashAmount.amount) - expectedCashAmount) > 0.01) {
                throw new RangeError('Trade cash amount must reconcile to quantity multiplied by unit price; record fees and taxes as separate events.');
            }
            if (input.type === InvestmentTransactionType.Purchase && input.cashAmount.amount >= 0) {
                throw new RangeError('Purchase cash amount must be negative from the investor perspective.');
            }
            if (input.type === InvestmentTransactionType.Sale && input.cashAmount.amount <= 0) {
                throw new RangeError('Sale cash amount must be positive from the investor perspective.');
            }
        } else if (isTransfer) {
            if (input.quantity === undefined || !Number.isFinite(input.quantity) || input.quantity <= 0) {
                throw new RangeError('Transfer transactions require a positive finite quantity.');
            }
            if (input.unitPrice !== undefined) {
                throw new RangeError('Transfer transactions cannot specify a unit price: lots move at their existing unit costs.');
            }
        } else if (input.quantity !== undefined || input.unitPrice !== undefined) {
            throw new RangeError('Non-trade transactions cannot specify quantity or unit price.');
        }

        if (!isAmountCorrection
            && (input.type === InvestmentTransactionType.Fee || input.type === InvestmentTransactionType.Tax)
            && input.cashAmount.amount >= 0) {
            throw new RangeError('Fee and tax cash amounts must be negative from the investor perspective.');
        }
        if (!isAmountCorrection
            && (input.type === InvestmentTransactionType.Dividend || input.type === InvestmentTransactionType.Interest)
            && input.cashAmount.amount <= 0) {
            throw new RangeError('Dividend and interest cash amounts must be positive from the investor perspective.');
        }
        if (!isAmountCorrection && input.type === InvestmentTransactionType.Deposit && input.cashAmount.amount <= 0) {
            throw new RangeError('Deposit cash amount must be positive from the investor perspective.');
        }
        if (!isAmountCorrection && input.type === InvestmentTransactionType.Withdrawal && input.cashAmount.amount >= 0) {
            throw new RangeError('Withdrawal cash amount must be negative from the investor perspective.');
        }
        if (input.externalReference !== undefined && !input.externalReference.trim()) {
            throw new RangeError('External reference must be non-empty when provided.');
        }
        this.id = input.id;
        this.accountId = input.accountId.trim();
        this.instrumentId = isDepositOrWithdrawal ? '' : input.instrumentId.trim();
        this.type = input.type;
        this.cashAmount = input.cashAmount;
        // Keep the original enumerable fields for spread and JSON callers.
        // A readonly Date still has mutators, so expose a fresh view on each read.
        const eventTime = input.date.getTime();
        const recordingTime = input.recordedAt.getTime();
        const linkTime = cashAccountLinkedAt?.getTime();
        Object.defineProperties(this, {
            date: { enumerable: true, configurable: false, get: () => new Date(eventTime) },
            recordedAt: { enumerable: true, configurable: false, get: () => new Date(recordingTime) },
            cashAccountLinkedAt: {
                enumerable: true, configurable: false,
                get: () => linkTime === undefined ? undefined : new Date(linkTime),
            },
        });
        this.cashAccountId = cashAccountId;
        this.quantity = input.quantity;
        this.unitPrice = input.unitPrice;
        this.destinationAccountId = destinationAccountId;
        this.externalReference = input.externalReference?.trim();
        this.notes = input.notes?.trim();
        this.provenance = provenance;
        this.correctionOfTransactionId = correctionOfTransactionId;
    }

    public get currency(): Currency {
        return this.cashAmount.currency;
    }
}
