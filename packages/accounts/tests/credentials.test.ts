import { describe, expect, it } from 'vitest';

import {
    createNullCredentialStore,
    isCredentialReference,
    validateCredentialReference,
} from '../src/credentials.js';

describe('secure credential store (interfaces only)', () => {
    it('the null store refuses to store, resolve and revoke', async () => {
        const store = createNullCredentialStore();
        await expect(
            store.store({
                providerId: 'kite-connect',
                connectionId: 'conn-1',
                kind: 'kite-access-token',
                material: 'never-stored',
            }),
        ).rejects.toThrow(/No secure credential store is configured/);
        await expect(
            store.resolve({
                referenceId: 'ref-1',
                kind: 'kite-access-token',
                storedAt: '2026-12-01T00:00:00.000Z',
            }),
        ).rejects.toThrow(/No secure credential store is configured/);
        await expect(
            store.revoke({
                referenceId: 'ref-1',
                kind: 'kite-access-token',
                storedAt: '2026-12-01T00:00:00.000Z',
            }),
        ).rejects.toThrow(/No secure credential store is configured/);
    });

    it('validates a credential reference and rejects malformed ones', () => {
        const reference = {
            referenceId: 'ref-1',
            kind: 'kite-access-token',
            storedAt: '2026-12-01T00:00:00.000Z',
        };
        expect(validateCredentialReference(reference)).toEqual(reference);
        expect(isCredentialReference(reference)).toBe(true);
        expect(
            isCredentialReference({
                referenceId: '',
                kind: 'x',
                storedAt: '2026-12-01T00:00:00.000Z',
            }),
        ).toBe(false);
        expect(isCredentialReference({ referenceId: 'r', kind: 'x', storedAt: 'not-a-date' })).toBe(
            false,
        );
        expect(isCredentialReference({ referenceId: 'r', kind: 'x' })).toBe(false);
        expect(isCredentialReference(null)).toBe(false);
        expect(() =>
            validateCredentialReference({ kind: 'x', storedAt: '2026-12-01T00:00:00.000Z' }),
        ).toThrow(/referenceId/);
    });
});
