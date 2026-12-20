import type {
    ProviderAccount,
    ProviderBalance,
    ProviderHolding,
    ProviderOrder,
    ProviderPosition,
    ProviderTransaction,
} from './contracts.js';
import type { CredentialReference } from './credentials.js';

/**
 * Connection state machine. A connection is `disconnected` until the
 * owner completes the provider's login flow, `connected` while its
 * session is valid, `expired` when the provider rejects the session
 * (the owner must log in again — sessions are never silently renewed
 * with stored secrets), and `revoked` when the owner disconnects it.
 * `error` is a transient provider failure, not a state the owner must
 * clear by hand: the next sync retries from `error`.
 */
export type AccountConnectionState =
    'disconnected' | 'connecting' | 'connected' | 'expired' | 'error' | 'revoked';

export const ACCOUNT_CONNECTION_STATES: readonly AccountConnectionState[] = [
    'disconnected',
    'connecting',
    'connected',
    'expired',
    'error',
    'revoked',
];

/** A live provider session. The access token itself is never in this object — only the credential-store reference that resolves to it at call time. */
export interface ProviderSession {
    readonly providerId: string;
    readonly connectionId: string;
    readonly accessTokenReference: CredentialReference;
    /** Provider-side user id, when the provider reports one. */
    readonly userId?: string;
    /** Canonical ISO-8601 UTC timestamp the session expires, when the provider states one. */
    readonly expiresAt?: string;
}

export interface FetchTransactionsRequest {
    readonly providerAccountId: string;
    /** Incremental sync cursor: only events on or after this canonical ISO-8601 UTC timestamp. */
    readonly since?: string;
    readonly until?: string;
    readonly signal: AbortSignal;
}

export type FetchLike = (
    url: string,
    init?: {
        readonly method?: string;
        readonly headers?: Record<string, string>;
        readonly body?: string;
        readonly signal?: AbortSignal;
        /** Redirect policy; credentialed provider calls pass 'error' so a redirect is never followed to an unapproved origin. */
        readonly redirect?: 'error' | 'follow' | 'manual';
    },
) => Promise<{
    readonly status: number;
    readonly headers: { readonly get: (name: string) => string | null };
    readonly text: () => Promise<string>;
}>;

/**
 * Read-only account connector. Every method reads; there is deliberately
 * no order, transfer, payment or write method anywhere in this interface.
 * Implementations must:
 *
 * - resolve credential material only at call time, through the credential
 *   store, and never log it or include it in an error;
 * - classify failures as `AccountProviderError` (see `./contracts.js`);
 * - honour the abort signal and the provider's rate limits;
 * - return records with provenance (`retrievedAt`, `sourceRecordId`).
 */
export interface AccountConnector {
    readonly providerId: string;
    readonly connectionId: string;
    discoverAccounts(signal: AbortSignal): Promise<readonly ProviderAccount[]>;
    fetchHoldings(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderHolding[]>;
    fetchPositions?(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderPosition[]>;
    fetchTransactions(request: FetchTransactionsRequest): Promise<readonly ProviderTransaction[]>;
    fetchBalances(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderBalance[]>;
    /** Read-only order information. Absent when the provider does not expose orders. */
    fetchOrders?(providerAccountId: string, signal: AbortSignal): Promise<readonly ProviderOrder[]>;
    /** Re-establish a session the provider rejected. Kite Connect has no refresh token for retail sessions: this re-runs the login exchange and stores a fresh token; other providers may renew. */
    refreshSession?(session: ProviderSession): Promise<ProviderSession>;
    /** Invalidate the provider session and revoke the stored credential. */
    invalidateSession?(session: ProviderSession): Promise<void>;
}
