import { describe, expect, it } from 'vitest';

import {
    appendAccountSyncRun,
    assertAccountSyncHistoryExtends,
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncHistory,
    createAccountSyncRun,
    parseAccountConnectionCollection,
    parseAccountSyncHistory,
    recordConnectionSync,
    serializeAccountConnectionCollection,
    serializeAccountSyncHistory,
    transitionAccountConnection,
    validateAccountConnection,
    validateAccountSyncRun,
    validateCredentialReference,
} from '../account-connections.js';

const AT = '2026-12-01T00:00:00.000Z';

function connection(overrides = {}) {
    return createAccountConnection({
        connectionId: 'conn-1', providerId: 'kite', providerName: 'Kite',
        familyAccountId: 'acct-1', providerAccountId: 'kite-acct-1',
        displayName: 'Kite brokerage', kind: 'broker', currency: 'INR',
        createdAt: AT,
        ...overrides,
    });
}

function syncRun(overrides = {}) {
    return createAccountSyncRun({
        runId: 'run-1', connectionId: 'conn-1', providerId: 'kite',
        startedAt: AT, finishedAt: AT, status: 'succeeded',
        accountsDiscovered: 1, holdingsFetched: 2, transactionsFetched: 3,
        transactionsImported: 2, transactionsRejected: 1, duplicatesSkipped: 0,
        proposalsCreated: 0, errors: [],
        ...overrides,
    });
}

describe('createAccountConnection', () => {
    it('starts disconnected with the supplied fields', () => {
        const created = connection();
        expect(created.state).toBe('disconnected');
        expect(created.updatedAt).toBe(AT);
        expect(created.credentialReference).toBeUndefined();
    });

    it('rejects an unknown account kind', () => {
        expect(() => connection({ kind: 'wallet' })).toThrow('must be one of');
    });

    it('accepts a credential reference handle but never credential material', () => {
        const created = connection({
            credentialReference: { referenceId: 'vault-ref-1', kind: 'vault', storedAt: AT },
        });
        expect(created.credentialReference).toEqual(
            { referenceId: 'vault-ref-1', kind: 'vault', storedAt: AT },
        );
        expect(() => validateCredentialReference({ referenceId: 'x' })).toThrow();
    });
});

describe('transitionAccountConnection', () => {
    it('allows disconnected → connecting → connected, an explicit disconnect, and forbids reconnecting from connected', () => {
        const connecting = transitionAccountConnection(connection(), 'connecting', AT);
        expect(connecting.state).toBe('connecting');
        const connected = transitionAccountConnection(connecting, 'connected', AT);
        expect(connected.state).toBe('connected');
        expect(transitionAccountConnection(connected, 'disconnected', AT).state).toBe('disconnected');
        expect(() => transitionAccountConnection(connected, 'connecting', AT)).toThrow(
            'cannot move from "connected" to "connecting"',
        );
    });

    it('treats revoked as terminal', () => {
        const revoked = transitionAccountConnection(connection(), 'revoked', AT);
        expect(() => transitionAccountConnection(revoked, 'connecting', AT)).toThrow(
            'cannot move from "revoked" to "connecting"',
        );
    });
});

describe('recordConnectionSync', () => {
    it('updates only the last-sync pointer, never the connection identity', () => {
        const updated = recordConnectionSync(connection(), { at: AT, status: 'failed' });
        expect(updated.lastSyncAt).toBe(AT);
        expect(updated.lastSyncStatus).toBe('failed');
        expect(updated.connectionId).toBe('conn-1');
        expect(() => recordConnectionSync(connection(), { at: AT, status: 'unknown' })).toThrow(
            'not supported',
        );
    });
});

describe('account connection collections', () => {
    it('round-trips through serialize/parse with a sorted connection list', () => {
        const collection = createAccountConnectionCollection(
            [connection({ connectionId: 'conn-b' }), connection({ connectionId: 'conn-a' })],
            AT,
        );
        expect(collection.connectionCount).toBe(2);
        expect(collection.connections.map((item) => item.connectionId)).toEqual(['conn-a', 'conn-b']);
        const parsed = parseAccountConnectionCollection(serializeAccountConnectionCollection(collection));
        expect(parsed.connections.map((item) => item.connectionId)).toEqual(['conn-a', 'conn-b']);
    });

    it('parses the product-journey 5C fixture collection', () => {
        // Regression (Mission 8.1, PR #510 step 28): the 5C fixture used
        // to omit createdAt/updatedAt on the connection, so the import
        // threw "Connection createdAt must be a valid ISO-8601
        // timestamp", the status never changed, and the journey waited
        // 30 s for text that never came. The fixture must carry both.
        const parsed = parseAccountConnectionCollection(JSON.stringify({
            schemaVersion: 1,
            createdAt: AT,
            connectionCount: 1,
            connections: [{
                connectionId: 'e2e-kite', providerId: 'kite', providerName: 'E2E Kite',
                familyAccountId: 'acct-1', providerAccountId: 'E2E-ACC-1',
                displayName: 'E2E Kite brokerage', kind: 'broker', currency: 'INR',
                state: 'disconnected', note: 'Synthetic fixture connection',
                createdAt: AT, updatedAt: AT,
            }],
        }));
        expect(parsed.connectionCount).toBe(1);
        expect(parsed.connections[0].connectionId).toBe('e2e-kite');
        expect(parsed.connections[0].familyAccountId).toBe('acct-1');
        expect(parsed.connections[0].state).toBe('disconnected');
    });

    it('rejects a connection without createdAt/updatedAt', () => {
        // The import contract requires both timestamps on every
        // connection (as does @pfo/accounts); a pasted collection that
        // omits them is malformed rather than silently defaulted.
        expect(() => parseAccountConnectionCollection(JSON.stringify({
            schemaVersion: 1,
            createdAt: AT,
            connectionCount: 1,
            connections: [{
                connectionId: 'e2e-kite', providerId: 'kite', providerName: 'E2E Kite',
                familyAccountId: 'acct-1', providerAccountId: 'E2E-ACC-1',
                displayName: 'E2E Kite brokerage', kind: 'broker', currency: 'INR',
                state: 'disconnected', note: 'Synthetic fixture connection',
            }],
        }))).toThrow('Connection createdAt must be a valid ISO-8601 timestamp.');
    });

    it('refuses a collection with duplicate connection ids', () => {
        expect(() => createAccountConnectionCollection([connection(), connection()], AT)).toThrow(
            'duplicate connection id',
        );
    });

    it('validates a plain connection record', () => {
        expect(() => validateAccountConnection({ ...connection(), kind: 'wallet' })).toThrow();
        expect(validateAccountConnection(connection())).toEqual(connection());
    });
});

describe('account sync history', () => {
    it('appends runs and round-trips through serialize/parse', () => {
        const history = appendAccountSyncRun(
            createAccountSyncHistory([], AT),
            syncRun(),
        );
        expect(history.runCount).toBe(1);
        const parsed = parseAccountSyncHistory(serializeAccountSyncHistory(history));
        expect(parsed.runs).toHaveLength(1);
        expect(parsed.runs[0].runId).toBe('run-1');
        expect(validateAccountSyncRun(parsed.runs[0])).toEqual(syncRun());
    });

    it('is append-only: a shorter or rewritten history is refused', () => {
        const history = appendAccountSyncRun(
            createAccountSyncHistory([], AT),
            syncRun(),
        );
        const shorter = createAccountSyncHistory([], AT);
        expect(() => assertAccountSyncHistoryExtends(history, shorter)).toThrow();
        const rewritten = createAccountSyncHistory([
            syncRun({ runId: 'run-1', status: 'failed' }),
        ], AT);
        expect(() => assertAccountSyncHistoryExtends(history, rewritten)).toThrow();
        const extended = appendAccountSyncRun(history, syncRun({ runId: 'run-2' }));
        expect(() => assertAccountSyncHistoryExtends(history, extended)).not.toThrow();
    });

    it('rejects a run whose counts are negative', () => {
        expect(() => syncRun({ transactionsImported: -1 })).toThrow();
    });
});
