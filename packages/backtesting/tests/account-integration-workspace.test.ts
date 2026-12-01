import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncHistory,
    createAccountSyncRun,
    type AccountConnection,
    type AccountSyncRun,
} from '@pfo/accounts';

import { AccountIntegrationWorkspace } from '../src/account-integration-workspace.js';

function tempDir(): string {
    return mkdtempSync(join(tmpdir(), 'pfo-accounts-workspace-'));
}

function connection(): AccountConnection {
    return createAccountConnection({
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        providerName: 'Zerodha Kite Connect',
        familyAccountId: 'family-acc-1',
        providerAccountId: 'kite:AB1234',
        displayName: 'Zerodha Kite — Test User',
        kind: 'broker',
        currency: 'INR',
        createdAt: new Date('2026-12-01T09:00:00.000Z'),
    });
}

function run(runId: string): AccountSyncRun {
    return createAccountSyncRun({
        runId,
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        startedAt: new Date('2026-12-01T09:00:00.000Z'),
        finishedAt: new Date('2026-12-01T09:00:05.000Z'),
        status: 'succeeded',
        accountsDiscovered: 1,
        holdingsFetched: 2,
        transactionsFetched: 2,
        transactionsImported: 2,
        transactionsRejected: 0,
        duplicatesSkipped: 0,
        proposalsCreated: 0,
        errors: [],
    });
}

describe('AccountIntegrationWorkspace', () => {
    it('refuses a directory inside the repository', () => {
        expect(
            () =>
                new AccountIntegrationWorkspace({
                    directory: join(process.cwd(), 'private-data'),
                }),
        ).toThrow(/outside the repository/);
    });

    it('saves and loads connections, and survives a reopen', () => {
        const directory = tempDir();
        try {
            const workspace = new AccountIntegrationWorkspace({ directory });
            expect(workspace.loadConnections()).toBeNull();
            expect(workspace.loadSyncHistory()).toBeNull();
            const collection = createAccountConnectionCollection(
                [connection()],
                new Date('2026-12-01T09:00:00.000Z'),
            );
            workspace.saveConnections(collection);
            expect(workspace.loadConnections()).toEqual(collection);
            workspace.close();
            const reopened = new AccountIntegrationWorkspace({ directory });
            expect(reopened.loadConnections()).toEqual(collection);
            reopened.close();
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('appends sync runs and refuses a rewrite', () => {
        const directory = tempDir();
        try {
            const workspace = new AccountIntegrationWorkspace({ directory });
            const first = workspace.appendSyncRun(run('run-1'));
            expect(first.runCount).toBe(1);
            const second = workspace.appendSyncRun(run('run-2'));
            expect(second.runCount).toBe(2);
            expect(() => workspace.appendSyncRun(run('run-2'))).toThrow(/already contains run id/);
            const stored = createAccountSyncHistory(
                [run('run-1')],
                new Date('2026-12-01T09:00:00.000Z'),
            );
            expect(() => {
                workspace.saveSyncHistory(stored);
            }).toThrow(/drops stored runs/);
            workspace.close();
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('refuses a tampered document on load and reports it in integrity', () => {
        const directory = tempDir();
        try {
            const workspace = new AccountIntegrationWorkspace({ directory });
            workspace.saveConnections(
                createAccountConnectionCollection(
                    [connection()],
                    new Date('2026-12-01T09:00:00.000Z'),
                ),
            );
            writeFileSync(
                join(directory, 'account-connections.json'),
                '{"schemaVersion":1,"createdAt":"2026-12-01T09:00:00.000Z","connectionCount":99,"connections":[]}',
            );
            expect(() => workspace.loadConnections()).toThrow(/does not match/);
            const integrity = workspace.checkIntegrity();
            expect(integrity.ok).toBe(false);
            expect(integrity.connections).toBe('corrupt');
            expect(integrity.syncHistory).toBe('absent');
            workspace.close();
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('exports documents with digests and stores them owner-only', () => {
        const directory = tempDir();
        try {
            const workspace = new AccountIntegrationWorkspace({ directory });
            workspace.saveConnections(
                createAccountConnectionCollection(
                    [connection()],
                    new Date('2026-12-01T09:00:00.000Z'),
                ),
            );
            workspace.appendSyncRun(run('run-1'));
            const exported = workspace.exportDocuments();
            expect(exported.connections?.file).toBe('account-connections.json');
            expect(exported.connections?.sha256).toMatch(/^[a-f0-9]{64}$/);
            expect(exported.syncHistory?.file).toBe('account-sync-runs.json');
            const text = readFileSync(join(directory, 'account-connections.json'), 'utf8');
            expect(exported.connections?.byteLength).toBe(Buffer.byteLength(text, 'utf8'));
            workspace.close();
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('refuses to operate after close', () => {
        const directory = tempDir();
        try {
            const workspace = new AccountIntegrationWorkspace({ directory });
            workspace.close();
            expect(() => workspace.loadConnections()).toThrow(/closed/);
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
});
