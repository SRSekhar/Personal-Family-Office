import { describe, expect, it } from 'vitest';

import {
    createAccountConnection,
    createAccountConnectionCollection,
    parseAccountConnectionCollection,
    recordConnectionSync,
    serializeAccountConnectionCollection,
    transitionAccountConnection,
    validateAccountConnection,
} from '../src/connections.js';

const BASE = {
    connectionId: 'conn-1',
    providerId: 'kite-connect',
    providerName: 'Zerodha Kite Connect',
    familyAccountId: 'family-acc-1',
    providerAccountId: 'kite:AB1234',
    displayName: 'Zerodha Kite — Test User',
    kind: 'broker' as const,
    currency: 'INR',
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
};

describe('account connections', () => {
    it('creates a disconnected connection with no credential material', () => {
        const connection = createAccountConnection(BASE);
        expect(connection.state).toBe('disconnected');
        expect(connection.credentialReference).toBeUndefined();
        expect('accessToken' in connection).toBe(false);
        expect(JSON.stringify(connection)).not.toContain('token');
    });

    it('stores only an opaque credential reference, never the material', () => {
        const connection = createAccountConnection({
            ...BASE,
            credentialReference: {
                referenceId: 'ref-9',
                kind: 'kite-access-token',
                storedAt: '2026-12-01T09:00:00.000Z',
            },
        });
        expect(connection.credentialReference?.referenceId).toBe('ref-9');
        expect(JSON.stringify(connection)).not.toContain('secret-material');
    });

    it('follows the state machine and refuses illegal transitions', () => {
        const at = new Date('2026-12-01T09:05:00.000Z');
        const created = createAccountConnection(BASE);
        const connecting = transitionAccountConnection(created, 'connecting', at);
        expect(connecting.state).toBe('connecting');
        const connected = transitionAccountConnection(connecting, 'connected', at);
        expect(connected.state).toBe('connected');
        const expired = transitionAccountConnection(connected, 'expired', at);
        expect(expired.state).toBe('expired');
        expect(() => transitionAccountConnection(expired, 'connected', at)).toThrow(
            /cannot move from "expired" to "connected"/,
        );
        expect(() => transitionAccountConnection(expired, 'error', at)).toThrow(/cannot move/);
        const revoked = transitionAccountConnection(expired, 'revoked', at);
        expect(() => transitionAccountConnection(revoked, 'connecting', at)).toThrow(
            /cannot move from "revoked"/,
        );
    });

    it('records a sync outcome on the connection', () => {
        const created = createAccountConnection(BASE);
        const recorded = recordConnectionSync(created, {
            at: new Date('2026-12-01T10:00:00.000Z'),
            status: 'partial',
        });
        expect(recorded.lastSyncAt).toBe('2026-12-01T10:00:00.000Z');
        expect(recorded.lastSyncStatus).toBe('partial');
    });

    it('rejects an unknown account kind and an empty provider id', () => {
        expect(() => createAccountConnection({ ...BASE, kind: 'spaceship' as never })).toThrow(
            /not a supported financial account kind/,
        );
        expect(() => createAccountConnection({ ...BASE, providerId: '  ' })).toThrow(
            /must be a non-empty string/,
        );
    });

    it('round-trips a collection through JSON and rejects a tampered count', () => {
        const collection = createAccountConnectionCollection(
            [
                createAccountConnection(BASE),
                createAccountConnection({ ...BASE, connectionId: 'conn-2' }),
            ],
            new Date('2026-12-01T09:00:00.000Z'),
        );
        expect(collection.connectionCount).toBe(2);
        const parsed = parseAccountConnectionCollection(
            serializeAccountConnectionCollection(collection),
        );
        expect(parsed).toEqual(collection);
        const tampered = JSON.parse(serializeAccountConnectionCollection(collection)) as Record<
            string,
            unknown
        >;
        tampered['connectionCount'] = 99;
        expect(() => parseAccountConnectionCollection(JSON.stringify(tampered))).toThrow(
            /does not match/,
        );
    });

    it('rejects a duplicate connection id in a collection', () => {
        expect(() =>
            createAccountConnectionCollection(
                [createAccountConnection(BASE), createAccountConnection(BASE)],
                new Date('2026-12-01T09:00:00.000Z'),
            ),
        ).toThrow(/duplicate connection id/);
    });

    it('validateAccountConnection rejects an unknown state', () => {
        const connection = createAccountConnection(BASE);
        expect(() => validateAccountConnection({ ...connection, state: 'logged-in' })).toThrow(
            /state is not supported/,
        );
    });
});
