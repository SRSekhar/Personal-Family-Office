import { describe, expect, it } from 'vitest';

import { createAccountConnection, transitionAccountConnection } from '../src/connections.js';
import type { AccountConnection } from '../src/connections.js';
import { AccountProviderError } from '../src/contracts.js';
import {
    DEFAULT_RATE_LIMIT_BACKOFF_MS,
    MAX_RETRY_BACKOFF_MS,
    RETRY_BACKOFF_BASE_MS,
    computeNextAttemptDelayMs,
    describeConnectionStatus,
    describeRateLimit,
    nextAttemptAt,
    summarizeSyncHistory,
} from '../src/diagnostics.js';
import { createAccountSyncHistory, createAccountSyncRun } from '../src/history.js';
import type { AccountSyncRun } from '../src/history.js';
import { KITE_CONNECT_DESCRIPTOR, KiteConnectConnector } from '../src/kite-connect.js';
import { ACCOUNT_PROVIDER_CAPABILITIES } from '../src/contracts.js';

function connectionAt(state: 'disconnected' | 'connecting' | 'connected' | 'expired' | 'error' | 'revoked'): AccountConnection {
    const created = createAccountConnection({
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        providerName: 'Zerodha Kite Connect',
        familyAccountId: 'family-account-1',
        providerAccountId: 'kite:AB1234',
        displayName: 'Zerodha Kite',
        kind: 'broker',
        currency: 'INR',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    if (state === 'disconnected') {
        return created;
    }
    // disconnected -> connecting is the only legal first step; expired
    // and error are reached from connected, revoked from anywhere.
    let next = transitionAccountConnection(created, 'connecting', new Date('2026-01-01T00:01:00.000Z'));
    if (state === 'connecting') {
        return next;
    }
    next = transitionAccountConnection(next, 'connected', new Date('2026-01-01T00:02:00.000Z'));
    if (state === 'connected') {
        return next;
    }
    return transitionAccountConnection(next, state, new Date('2026-01-01T00:03:00.000Z'));
}

function run(runId: string, status: 'succeeded' | 'partial' | 'failed', startedAt: string, errors: ReadonlyArray<{ code: string; message: string }> = []): AccountSyncRun {
    return createAccountSyncRun({
        runId,
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        startedAt: new Date(startedAt),
        finishedAt: new Date(startedAt),
        status,
        accountsDiscovered: 1,
        holdingsFetched: 2,
        transactionsFetched: 3,
        transactionsImported: status === 'failed' ? 0 : 2,
        transactionsRejected: status === 'failed' ? 0 : 1,
        duplicatesSkipped: 1,
        proposalsCreated: 0,
        errors,
    });
}

describe('summarizeSyncHistory', () => {
    it('totals runs, tracks trailing failures, and reports the last error', () => {
        const history = createAccountSyncHistory(
            [
                run('run-1', 'succeeded', '2026-01-01T00:00:00.000Z'),
                run('run-2', 'failed', '2026-01-02T00:00:00.000Z', [
                    { code: 'unavailable', message: 'Provider was down.' },
                ]),
                run('run-3', 'failed', '2026-01-03T00:00:00.000Z', [
                    { code: 'timeout', message: 'Provider timed out.' },
                ]),
                run('run-4', 'partial', '2026-01-04T00:00:00.000Z', [
                    { code: 'mapping-failed', message: 'One record could not be mapped.' },
                ]),
                run('run-5', 'failed', '2026-01-05T00:00:00.000Z', [
                    { code: 'rate-limited', message: 'Rate limit reached.' },
                ]),
            ],
            new Date('2026-01-01T00:00:00.000Z'),
        );
        const summary = summarizeSyncHistory(history);
        expect(summary.totalRuns).toBe(5);
        expect(summary.succeeded).toBe(1);
        expect(summary.partial).toBe(1);
        expect(summary.failed).toBe(3);
        // The partial run resets the streak; only the trailing failure counts.
        expect(summary.consecutiveFailures).toBe(1);
        expect(summary.lastRun?.runId).toBe('run-5');
        expect(summary.lastError).toMatchObject({ code: 'rate-limited' });
        expect(summary.lastSuccessAt).toBe('2026-01-04T00:00:00.000Z');
        expect(summary.transactionsImported).toBe(4);
        expect(summary.transactionsRejected).toBe(2);
        expect(summary.duplicatesSkipped).toBe(5);
    });

    it('reports zero runs without inventing a history', () => {
        const summary = summarizeSyncHistory(
            createAccountSyncHistory([], new Date('2026-01-01T00:00:00.000Z')),
        );
        expect(summary.totalRuns).toBe(0);
        expect(summary.consecutiveFailures).toBe(0);
        expect(summary.lastRun).toBeUndefined();
        expect(summary.lastError).toBeUndefined();
        expect(summary.lastSuccessAt).toBeUndefined();
    });
});

describe('rate-limit handling', () => {
    it('honours Retry-After on a 429 and falls back to one minute without it', () => {
        const withRetryAfter = new AccountProviderError('rate-limited', 'kite-connect', 'Slow down.', {
            retryAfterMs: 2000,
            httpStatus: 429,
        });
        expect(withRetryAfter.retryable).toBe(true);
        expect(computeNextAttemptDelayMs(withRetryAfter, 1)).toBe(2000);
        expect(nextAttemptAt(withRetryAfter, 1, new Date('2026-01-01T00:00:00.000Z'))).toBe(
            '2026-01-01T00:00:02.000Z',
        );
        const withoutRetryAfter = new AccountProviderError('rate-limited', 'kite-connect', 'Slow down.', {
            httpStatus: 429,
        });
        expect(computeNextAttemptDelayMs(withoutRetryAfter, 1)).toBe(DEFAULT_RATE_LIMIT_BACKOFF_MS);
        expect(
            describeRateLimit(withRetryAfter),
        ).toContain('asked for a 2 second pause');
        expect(describeRateLimit(withoutRetryAfter)).toContain('waits one minute');
    });

    it('backs off exponentially for retryable failures and caps the wait', () => {
        const unavailable = new AccountProviderError('unavailable', 'kite-connect', 'Down.', {
            httpStatus: 503,
        });
        expect(computeNextAttemptDelayMs(unavailable, 1)).toBe(RETRY_BACKOFF_BASE_MS);
        expect(computeNextAttemptDelayMs(unavailable, 2)).toBe(60_000);
        expect(computeNextAttemptDelayMs(unavailable, 3)).toBe(120_000);
        expect(computeNextAttemptDelayMs(unavailable, 4)).toBe(240_000);
        expect(computeNextAttemptDelayMs(unavailable, 5)).toBe(MAX_RETRY_BACKOFF_MS);
        expect(computeNextAttemptDelayMs(unavailable, 10)).toBe(MAX_RETRY_BACKOFF_MS);
        expect(describeRateLimit(unavailable)).toBeNull();
    });

    it('refuses to retry a non-retryable failure', () => {
        const auth = new AccountProviderError('auth-invalid', 'kite-connect', 'Bad credentials.', {
            httpStatus: 401,
        });
        expect(auth.retryable).toBe(false);
        expect(computeNextAttemptDelayMs(auth, 1)).toBeNull();
        expect(nextAttemptAt(auth, 1, new Date('2026-01-01T00:00:00.000Z'))).toBeNull();
    });
});

describe('describeConnectionStatus', () => {
    it('names the next action for every connection state', () => {
        expect(describeConnectionStatus(connectionAt('disconnected')).nextAction).toMatch(
            /complete the provider login/i,
        );
        expect(describeConnectionStatus(connectionAt('connecting')).nextAction).toMatch(
            /login is in progress/i,
        );
        expect(describeConnectionStatus(connectionAt('connected')).nextAction).toMatch(
            /ready to sync/i,
        );
        expect(describeConnectionStatus(connectionAt('expired')).nextAction).toMatch(
            /must log in again/i,
        );
        expect(describeConnectionStatus(connectionAt('error')).nextAction).toMatch(
            /will retry automatically/i,
        );
        expect(describeConnectionStatus(connectionAt('revoked')).nextAction).toMatch(
            /re-connect it/i,
        );
    });

    it('surfaces the last sync error and failure streak for an errored connection', () => {
        const history = createAccountSyncHistory(
            [
                run('run-1', 'failed', '2026-01-02T00:00:00.000Z', [
                    { code: 'unavailable', message: 'Provider was down.' },
                ]),
                run('run-2', 'failed', '2026-01-03T00:00:00.000Z', [
                    { code: 'timeout', message: 'Provider timed out.' },
                ]),
            ],
            new Date('2026-01-01T00:00:00.000Z'),
        );
        const status = describeConnectionStatus(connectionAt('error'), history);
        expect(status.consecutiveFailures).toBe(2);
        expect(status.totalRuns).toBe(2);
        expect(status.lastError).toMatchObject({ code: 'timeout' });
        expect(status.stateDetail).toContain('Provider timed out.');
        expect(status.credentialConfigured).toBe(false);
    });

    it('reports no runs recorded when no history is supplied', () => {
        const status = describeConnectionStatus(connectionAt('connected'));
        expect(status.totalRuns).toBe(0);
        expect(status.consecutiveFailures).toBe(0);
        expect(status.lastError).toBeUndefined();
    });
});

describe('read-only enforcement', () => {
    it('the Kite connector exposes only read methods and session management', () => {
        const methods = Object.getOwnPropertyNames(KiteConnectConnector.prototype).filter(
            (name) => name !== 'constructor',
        );
        // Every read capability the descriptor declares has a port.
        for (const method of [
            'discoverAccounts',
            'fetchHoldings',
            'fetchPositions',
            'fetchTransactions',
            'fetchBalances',
            'fetchOrders',
        ]) {
            expect(methods).toContain(method);
        }
        // No method may place, cancel, modify or move anything: any
        // write verb on the connector surface is a design violation.
        const writeVerbs = /place|cancel|modify|transfer|withdraw|deposit|execute|submit|createOrder|updateOrder|deleteOrder|placeOrder/i;
        for (const method of methods) {
            expect(method).not.toMatch(writeVerbs);
        }
        // fetchOrders is read-only order *information*; it must not
        // be mistaken for an order-placement method.
        expect(methods).not.toContain('placeOrder');
        expect(methods).not.toContain('cancelOrder');
    });

    it('the Kite descriptor declares only read-only capabilities', () => {
        for (const capability of KITE_CONNECT_DESCRIPTOR.capabilities) {
            expect(ACCOUNT_PROVIDER_CAPABILITIES).toContain(capability);
        }
        expect(KITE_CONNECT_DESCRIPTOR.capabilities).not.toContain('orders-write');
        expect(KITE_CONNECT_DESCRIPTOR.capabilities).not.toContain('place-order');
    });
});
