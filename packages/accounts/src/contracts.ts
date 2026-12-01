/**
 * Shared contracts for provider-independent financial account integrations.
 *
 * A *financial account* is any place the household holds value or owes money:
 * a broker/demat account, a mutual-fund folio, a bank account, a fixed
 * deposit, a PPF/NPS account, an insurance policy, a loan, real estate or
 * any other manually valued asset. Providers only ever *read* — there is
 * no write, order-placement or money-movement capability anywhere in this
 * package. Anything a provider cannot supply is entered by hand through
 * the manual-entry path (`./manual.js`), which uses the same records, the
 * same provenance and the same ledger import gate as a provider sync, so a
 * manually entered account is never a second-class record.
 *
 * Money discipline, following the rest of PFO OS: amounts that enter the
 * ledger are integer paise. Providers report decimal rupees, so every
 * mapper converts with `rupeesToPaise()` and refuses a value that is not
 * a whole number of paise instead of rounding it.
 */

export type FinancialAccountKind =
    | 'broker'
    | 'mutual-fund'
    | 'demat'
    | 'bank'
    | 'fixed-deposit'
    | 'ppf'
    | 'nps'
    | 'insurance'
    | 'loan'
    | 'liability'
    | 'real-estate'
    | 'other-manual';

export const FINANCIAL_ACCOUNT_KINDS: readonly FinancialAccountKind[] = [
    'broker',
    'mutual-fund',
    'demat',
    'bank',
    'fixed-deposit',
    'ppf',
    'nps',
    'insurance',
    'loan',
    'liability',
    'real-estate',
    'other-manual',
];

export type AccountProviderCapability =
    | 'discover-accounts'
    | 'holdings'
    | 'positions'
    | 'transactions'
    | 'balances'
    | 'orders-read-only'
    | 'manual-entry';

export const ACCOUNT_PROVIDER_CAPABILITIES: readonly AccountProviderCapability[] = [
    'discover-accounts',
    'holdings',
    'positions',
    'transactions',
    'balances',
    'orders-read-only',
    'manual-entry',
];

/**
 * Where one synced record came from. Every record a provider returns
 * carries this, so any figure shown in the product can be traced to its
 * source, its source identifier and the moment it was retrieved.
 */
export interface AccountProvenance {
    readonly providerId: string;
    readonly providerName: string;
    /** Canonical ISO-8601 UTC timestamp of the retrieval. */
    readonly retrievedAt: string;
    /** The provider's own identifier for this record (trade id, folio, …). */
    readonly sourceRecordId: string;
    /** Sync run that fetched the record, when it came from a sync. */
    readonly syncRunId?: string;
}

/** One account as a provider reports it. Never carries a balance: balances come from `ProviderBalance`, holdings from `ProviderHolding`. */
export interface ProviderAccount {
    readonly providerAccountId: string;
    readonly displayName: string;
    readonly kind: FinancialAccountKind;
    readonly currency: string;
    readonly institution: string;
    /** Provider-side owner identifier (for example a broker client id). */
    readonly ownerExternalId?: string;
    readonly provenance: AccountProvenance;
}

/** One holding as a provider reports it: a quantity held, at an average cost and a last price, both decimal rupees as reported. */
export interface ProviderHolding {
    readonly providerAccountId: string;
    /** Stable instrument key: ISIN when the provider supplies one, else `EXCHANGE:TRADINGSYMBOL`. */
    readonly instrumentKey: string;
    readonly displayName: string;
    readonly instrumentType: string;
    readonly exchange?: string;
    readonly isin?: string;
    readonly quantity: number;
    readonly averagePriceRupees: number;
    readonly lastPriceRupees?: number;
    readonly provenance: AccountProvenance;
}

/** One executed trade / cash event as a provider reports it. Cash is integer paise, signed from the investor's perspective (buy/fee/tax negative, sell/income positive). */
export interface ProviderTransaction {
    readonly providerAccountId: string;
    readonly providerTransactionId: string;
    readonly type: 'buy' | 'sell' | 'dividend' | 'interest' | 'fee' | 'tax';
    readonly instrumentKey: string;
    readonly displayName: string;
    readonly quantity?: number;
    readonly unitPriceRupees?: number;
    readonly cashAmountPaise: number;
    /** Canonical ISO-8601 UTC timestamp of the trade/event. */
    readonly tradeDate: string;
    readonly provenance: AccountProvenance;
}

/** A cash balance as a provider reports it, integer paise, as of a stated moment. */
export interface ProviderBalance {
    readonly providerAccountId: string;
    readonly currency: string;
    readonly cashPaise: number;
    /** Canonical ISO-8601 UTC timestamp the balance is as of. */
    readonly asOf: string;
    readonly provenance: AccountProvenance;
}

/** One open position as a provider reports it (intraday / derivatives). Read-only information; never an order. */
export interface ProviderPosition {
    readonly providerAccountId: string;
    readonly instrumentKey: string;
    readonly displayName: string;
    readonly exchange?: string;
    readonly product?: string;
    readonly quantity: number;
    readonly averagePriceRupees: number;
    readonly lastPriceRupees?: number;
    readonly unrealisedPnlPaise?: number;
    readonly provenance: AccountProvenance;
}

/** One order as a provider reports it. Read-only information: this package has no order-placement capability of any kind. */
export interface ProviderOrder {
    readonly providerAccountId: string;
    readonly providerOrderId: string;
    readonly instrumentKey: string;
    readonly displayName: string;
    readonly side: 'buy' | 'sell';
    readonly status: string;
    readonly quantity: number;
    readonly filledQuantity: number;
    readonly priceRupees?: number;
    /** Canonical ISO-8601 UTC timestamp the order was placed. */
    readonly placedAt: string;
    readonly provenance: AccountProvenance;
}

export type AccountProviderErrorCode =
    | 'auth-expired'
    | 'auth-invalid'
    | 'rate-limited'
    | 'unavailable'
    | 'timeout'
    | 'invalid-request'
    | 'not-found'
    | 'provider-error';

const RETRYABLE_CODES: ReadonlySet<AccountProviderErrorCode> = new Set([
    'rate-limited',
    'unavailable',
    'timeout',
]);

/**
 * A provider failure, classified so callers can decide what to do without
 * parsing provider prose. `auth-expired` means the session must be
 * re-established by the owner (re-login); `rate-limited` and `unavailable`
 * are retryable, honouring `retryAfterMs` when the provider supplies one.
 * The message never contains credential material.
 */
export class AccountProviderError extends Error {
    public readonly code: AccountProviderErrorCode;
    public readonly providerId: string;
    public readonly retryable: boolean;
    public readonly retryAfterMs?: number;
    public readonly httpStatus?: number;

    public constructor(
        code: AccountProviderErrorCode,
        providerId: string,
        message: string,
        options: { readonly retryAfterMs?: number; readonly httpStatus?: number } = {},
    ) {
        super(message);
        this.name = 'AccountProviderError';
        this.code = code;
        this.providerId = providerId;
        this.retryable = RETRYABLE_CODES.has(code);
        if (options.retryAfterMs !== undefined) {
            this.retryAfterMs = options.retryAfterMs;
        }
        if (options.httpStatus !== undefined) {
            this.httpStatus = options.httpStatus;
        }
    }
}

/** Map an HTTP status to the provider error code it implies. 401 is an expired session when the provider says the token is invalid/expired, otherwise `auth-invalid` — callers pass the provider's error type for that distinction. */
export function classifyProviderHttpStatus(
    status: number,
    providerErrorType?: string,
): AccountProviderErrorCode {
    if (status === 429) {
        return 'rate-limited';
    }
    if (status === 401 || status === 403) {
        const tokenError =
            providerErrorType !== undefined && /token|session|auth/i.test(providerErrorType);
        return tokenError ? 'auth-expired' : 'auth-invalid';
    }
    if (status === 404) {
        return 'not-found';
    }
    if (status === 408 || status === 504) {
        return 'timeout';
    }
    if (status >= 500) {
        return 'unavailable';
    }
    if (status >= 400) {
        return 'invalid-request';
    }
    return 'provider-error';
}

/** Decimal rupees to integer paise. Refuses a value that is not a whole number of paise instead of rounding it — a fractional paise is a data error, never a rounding decision. */
export function rupeesToPaise(value: number, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${label} must be a finite number of rupees.`);
    }
    const paise = value * 100;
    const rounded = Math.round(paise);
    if (Math.abs(paise - rounded) > 1e-6) {
        throw new RangeError(
            `${label} of ${String(value)} rupees is not a whole number of paise; refusing instead of rounding.`,
        );
    }
    return rounded;
}

export function paiseToRupees(paise: number): number {
    if (!Number.isInteger(paise)) {
        throw new RangeError('Paise value must be an integer.');
    }
    return paise / 100;
}

export function isFinancialAccountKind(value: unknown): value is FinancialAccountKind {
    return (
        typeof value === 'string' && (FINANCIAL_ACCOUNT_KINDS as readonly string[]).includes(value)
    );
}

export function requireFinancialAccountKind(value: unknown, label: string): FinancialAccountKind {
    if (!isFinancialAccountKind(value)) {
        throw new RangeError(`${label} is not a supported financial account kind.`);
    }
    return value;
}
