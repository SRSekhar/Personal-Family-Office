import { describe, expect, it } from 'vitest';

import {
    MANUAL_ENTRY_DESCRIPTOR,
    MANUAL_ENTRY_PROVIDER_ID,
    createManualAccountConnection,
    recordManualReviewRun,
} from '../src/manual.js';

const NOW = new Date('2026-12-01T10:00:00.000Z');

describe('manual entry provider', () => {
    it('creates a connected manual connection with no credentials', () => {
        const connection = createManualAccountConnection({
            connectionId: 'conn-manual-1',
            familyAccountId: 'family-acc-ppf',
            displayName: 'SBI PPF',
            kind: 'ppf',
            currency: 'INR',
            createdAt: NOW,
        });
        expect(connection.providerId).toBe(MANUAL_ENTRY_PROVIDER_ID);
        expect(connection.providerAccountId).toBe('manual:family-acc-ppf');
        expect(connection.state).toBe('connected');
        expect(connection.credentialReference).toBeUndefined();
    });

    it('describes the manual provider as a registry entry', () => {
        expect(MANUAL_ENTRY_DESCRIPTOR.id).toBe('manual-entry');
        expect(MANUAL_ENTRY_DESCRIPTOR.authMethod).toBe('manual');
        expect(MANUAL_ENTRY_DESCRIPTOR.capabilities).toContain('manual-entry');
        expect(MANUAL_ENTRY_DESCRIPTOR.accountKinds).toContain('real-estate');
        expect(MANUAL_ENTRY_DESCRIPTOR.accountKinds).toContain('ppf');
    });

    it('records a manual review as a sync run', () => {
        const run = recordManualReviewRun({
            runId: 'run-manual-1',
            connectionId: 'conn-manual-1',
            startedAt: NOW,
            finishedAt: NOW,
            holdingsReviewed: 3,
        });
        expect(run.status).toBe('succeeded');
        expect(run.providerId).toBe('manual-entry');
        expect(run.holdingsFetched).toBe(3);
        expect(run.transactionsImported).toBe(0);
    });

    it('records a partial manual review when holdings could not be verified', () => {
        const run = recordManualReviewRun({
            runId: 'run-manual-2',
            connectionId: 'conn-manual-1',
            startedAt: NOW,
            finishedAt: NOW,
            holdingsReviewed: 2,
            errors: [{ code: 'unverifiable', message: 'No passbook for the PPF balance.' }],
        });
        expect(run.status).toBe('partial');
        expect(run.errors).toHaveLength(1);
    });
});
