import type { AccountConnection } from './connections.js';
import { validateAccountConnection } from './connections.js';
import type { AccountConnectionState } from './connector.js';
import type { AccountProviderError } from './contracts.js';
import type { AccountSyncErrorEntry, AccountSyncHistory, AccountSyncRun } from './history.js';

/**
 * Operator diagnostics for account integrations (Mission 8, Agent F).
 *
 * Everything here is a pure function over data the host already has:
 * a connection record and its append-only sync history. Nothing here
 * calls a provider, reads credentials, or mutates anything — it turns
 * the state machine and the history into plain-language status the
 * operator can act on, and into rate-limit decisions that stop the
 * host hammering a provider that just said "slow down".
 *
 * Read-only is a design property, not a hope: the connector surface
 * is asserted read-only by `diagnostics.test.ts`, which enumerates
 * the Kite connector's methods against an explicit allow-list.
 */

/** Default wait after a 429 when the provider gave no `Retry-After`. */
export const DEFAULT_RATE_LIMIT_BACKOFF_MS = 60_000;
/** First backoff for a retryable provider failure that is not a rate limit. */
export const RETRY_BACKOFF_BASE_MS = 30_000;
/** Backoff never grows past this, however many consecutive failures. */
export const MAX_RETRY_BACKOFF_MS = 480_000;

export interface SyncHistorySummary {
    readonly totalRuns: number;
    readonly succeeded: number;
    readonly partial: number;
    readonly failed: number;
    /** The most recent run, by startedAt, when any run exists. */
    readonly lastRun?: AccountSyncRun;
    /** The last error entry of the most recent failed or partial run, when any. */
    readonly lastError?: AccountSyncErrorEntry;
    /** Trailing failed runs in startedAt order; resets on any success or partial run. */
    readonly consecutiveFailures: number;
    /** ISO timestamp of the most recent successful run, when any. */
    readonly lastSuccessAt?: string;
    readonly transactionsImported: number;
    readonly transactionsRejected: number;
    readonly duplicatesSkipped: number;
    readonly proposalsCreated: number;
}

/** Summarise an append-only sync history. Runs are read in startedAt order; a run that is not the latest cannot change the consecutive-failure count. */
export function summarizeSyncHistory(history: AccountSyncHistory): SyncHistorySummary {
    const runs = [...history.runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    let succeeded = 0;
    let partial = 0;
    let failed = 0;
    let transactionsImported = 0;
    let transactionsRejected = 0;
    let duplicatesSkipped = 0;
    let proposalsCreated = 0;
    let consecutiveFailures = 0;
    let lastSuccessAt: string | undefined;
    let lastError: AccountSyncErrorEntry | undefined;
    for (const run of runs) {
        if (run.status === 'succeeded') {
            succeeded += 1;
            consecutiveFailures = 0;
            lastSuccessAt = run.finishedAt;
        } else if (run.status === 'partial') {
            partial += 1;
            consecutiveFailures = 0;
            lastSuccessAt = run.finishedAt;
        } else {
            failed += 1;
            consecutiveFailures += 1;
        }
        transactionsImported += run.transactionsImported;
        transactionsRejected += run.transactionsRejected;
        duplicatesSkipped += run.duplicatesSkipped;
        proposalsCreated += run.proposalsCreated;
    }
    const lastRun = runs.length === 0 ? undefined : runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.status !== 'succeeded' && lastRun.errors.length > 0) {
        lastError = lastRun.errors[lastRun.errors.length - 1];
    }
    return {
        totalRuns: runs.length,
        succeeded,
        partial,
        failed,
        ...(lastRun === undefined ? {} : { lastRun }),
        ...(lastError === undefined ? {} : { lastError }),
        consecutiveFailures,
        ...(lastSuccessAt === undefined ? {} : { lastSuccessAt }),
        transactionsImported,
        transactionsRejected,
        duplicatesSkipped,
        proposalsCreated,
    };
}

/**
 * How long to wait before the next sync attempt after a provider
 * failure, in milliseconds — or `null` when the failure must not be
 * retried. A rate limit honours the provider's `retryAfterMs` when
 * one was supplied and falls back to a one-minute wait when it was
 * not; other retryable failures back off exponentially from 30 s,
 * doubling per consecutive failure and capped at 8 minutes. A
 * non-retryable failure (auth, invalid request, not found) returns
 * `null`: retrying it would repeat the same failure, and the
 * operator must act instead.
 */
export function computeNextAttemptDelayMs(
    error: AccountProviderError,
    consecutiveFailures: number,
): number | null {
    if (!error.retryable) {
        return null;
    }
    if (error.code === 'rate-limited') {
        return error.retryAfterMs ?? DEFAULT_RATE_LIMIT_BACKOFF_MS;
    }
    const failures = Number.isFinite(consecutiveFailures) && consecutiveFailures > 0
        ? Math.floor(consecutiveFailures)
        : 1;
    const exponent = Math.min(failures - 1, 4);
    return Math.min(RETRY_BACKOFF_BASE_MS * 2 ** exponent, MAX_RETRY_BACKOFF_MS);
}

/** Canonical ISO-8601 UTC timestamp of the next permitted sync attempt after `error`, or `null` when the failure must not be retried. */
export function nextAttemptAt(
    error: AccountProviderError,
    consecutiveFailures: number,
    now: Date,
): string | null {
    const delayMs = computeNextAttemptDelayMs(error, consecutiveFailures);
    if (delayMs === null) {
        return null;
    }
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new RangeError('Rate-limit next-attempt time must be a valid Date.');
    }
    return new Date(now.getTime() + delayMs).toISOString();
}

/** Plain-language explanation of a rate-limit failure, or `null` when the error is not a rate limit. Never includes provider prose that could carry credential material. */
export function describeRateLimit(error: AccountProviderError): string | null {
    if (error.code !== 'rate-limited') {
        return null;
    }
    const wait =
        error.retryAfterMs !== undefined
            ? `The provider asked for a ${String(Math.round(error.retryAfterMs / 1000))} second pause.`
            : 'The provider gave no wait time, so the next attempt waits one minute.';
    return (
        `Provider '${error.providerId}' rate limit reached (HTTP ${String(error.httpStatus ?? 429)}). ` +
        `${wait} No further requests will be sent before then.`
    );
}

const NEXT_ACTIONS: Readonly<Record<AccountConnectionState, string>> = {
    disconnected:
        'Complete the provider login to connect this account; no sync can run until then.',
    connecting: 'Login is in progress; wait for the connection to be established.',
    connected: 'Ready to sync. Run a sync when the operator asks for one.',
    expired:
        'Session expired — the owner must log in again; sessions are never silently renewed with stored secrets.',
    error: 'The last sync failed; the next sync will retry automatically. Check the last error before retrying by hand.',
    revoked: 'Connection revoked by the owner; re-connect it to use it again.',
};

export interface ConnectionStatus {
    readonly connectionId: string;
    readonly providerId: string;
    readonly providerName: string;
    readonly displayName: string;
    readonly kind: string;
    readonly state: AccountConnectionState;
    /** Plain-language meaning of the state for this connection. */
    readonly stateDetail: string;
    /** Whether a credential reference is stored for this connection. Never the credential itself. */
    readonly credentialConfigured: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly lastSyncAt?: string;
    readonly lastSyncStatus?: 'succeeded' | 'partial' | 'failed';
    readonly lastError?: AccountSyncErrorEntry;
    readonly consecutiveFailures: number;
    readonly totalRuns: number;
    /** What the operator should do next, in plain language. */
    readonly nextAction: string;
}

/**
 * One operator-facing status line for a connection: its state, what
 * that state means, its last sync outcome, and the next action. When
 * no sync history is supplied the run fields report "no runs
 * recorded" rather than inventing a history.
 */
export function describeConnectionStatus(
    connection: AccountConnection,
    history?: AccountSyncHistory,
): ConnectionStatus {
    const validated = validateAccountConnection(connection);
    const summary =
        history === undefined
            ? {
                  totalRuns: 0,
                  consecutiveFailures: 0,
                  lastError: undefined as AccountSyncErrorEntry | undefined,
              }
            : summarizeSyncHistory(history);
    const lastErrorMessage = summary.lastError?.message;
    const stateDetail =
        validated.state === 'error' && lastErrorMessage !== undefined
            ? `In error: ${lastErrorMessage}`
            : validated.state === 'connected' && validated.lastSyncStatus === 'failed'
              ? 'Connected, but the last sync failed; see the sync history for the reason.'
              : NEXT_ACTIONS[validated.state];
    return {
        connectionId: validated.connectionId,
        providerId: validated.providerId,
        providerName: validated.providerName,
        displayName: validated.displayName,
        kind: validated.kind,
        state: validated.state,
        stateDetail,
        credentialConfigured: validated.credentialReference !== undefined,
        createdAt: validated.createdAt,
        updatedAt: validated.updatedAt,
        ...(validated.lastSyncAt === undefined ? {} : { lastSyncAt: validated.lastSyncAt }),
        ...(validated.lastSyncStatus === undefined
            ? {}
            : { lastSyncStatus: validated.lastSyncStatus }),
        ...(summary.lastError === undefined ? {} : { lastError: summary.lastError }),
        consecutiveFailures: summary.consecutiveFailures,
        totalRuns: summary.totalRuns,
        nextAction: NEXT_ACTIONS[validated.state],
    };
}
