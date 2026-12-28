import { Buffer } from 'node:buffer';
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceCorruptionError, WorkspaceDatabase } from './workspace-database.mjs';
import { buildReadinessStatus } from './server-health.mjs';

const REQUIRED = [
    'records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
    'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
    'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies',
    'investmentConcentrationPolicies', 'investmentExposureClassifications',
    'investmentExposurePolicies', 'investmentDrawdownSnapshots',
    'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers',
    'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities',
    'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory',
    'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals',
    'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes',
];

function emptyPayload() {
    const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z' };
    for (const key of REQUIRED) payload[key] = [];
    payload.records = [{ id: 'rel-1', name: 'Synthetic', category: 'Cash', type: 'asset', value: 1000 }];
    return payload;
}

describe('workspace database reliability', () => {
    const directories = [];
    function tempDir() {
        const directory = mkdtempSync(join(tmpdir(), 'pfo-reliability-'));
        directories.push(directory);
        return directory;
    }
    afterEach(() => {
        for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
    });

    it('fails closed with a recovery pointer on a non-database file and preserves it', () => {
        const path = join(tempDir(), 'garbage.sqlite');
        const garbage = Buffer.alloc(4096, 0x41);
        writeFileSync(path, garbage);
        expect(() => new WorkspaceDatabase(path)).toThrow(WorkspaceCorruptionError);
        expect(() => new WorkspaceDatabase(path)).toThrow(/LOCAL_BACKUP_AND_RECOVERY\.md/u);
        // Never reinitialised over the damaged file.
        expect(readFileSync(path)).toEqual(garbage);
    });

    it('fails closed with a recovery pointer on a truncated database', () => {
        const path = join(tempDir(), 'truncated.sqlite');
        const database = new WorkspaceDatabase(path);
        database.saveWorkspace(emptyPayload(), null);
        database.close();
        truncateSync(path, Math.floor(readFileSync(path).length / 2));
        expect(() => new WorkspaceDatabase(path)).toThrow(WorkspaceCorruptionError);
        expect(existsSync(path)).toBe(true);
    });

    it('rolls back both inserts and replacements if building the save receipt fails', () => {
        const path = join(tempDir(), 'receipt.sqlite');
        const writer = new WorkspaceDatabase(path);
        const observer = new WorkspaceDatabase(path);
        try {
            const readStatus = writer.getStatus.bind(writer);
            for (const amount of [1000, 2000]) {
                const previous = observer.getWorkspace();
                const token = previous?.updatedAt ?? null;
                const candidate = emptyPayload();
                candidate.records[0].value = amount;
                writer.getStatus = () => {
                    // The writer can see its own candidate, while a separate
                    // connection still sees the last committed version.
                    expect(writer.getWorkspace().payload.records[0].value).toBe(amount);
                    expect(observer.getWorkspace()).toEqual(previous);
                    throw new Error('injected receipt failure');
                };
                expect(() => writer.saveWorkspace(candidate, token)).toThrow('injected receipt failure');
                writer.getStatus = readStatus;
                expect(writer.getWorkspace()).toEqual(previous);
                expect(observer.getWorkspace()).toEqual(previous);
                const receipt = writer.saveWorkspace(candidate, token);
                expect(receipt).toMatchObject(observer.getStatus());
                expect(observer.getWorkspace()).toMatchObject({
                    updatedAt: receipt.updatedAt, payload: { records: candidate.records },
                });
            }
        } finally {
            observer.close();
            writer.close();
        }
    });

    it('close is idempotent and checkpoints the WAL into the main file', () => {
        const path = join(tempDir(), 'ok.sqlite');
        const database = new WorkspaceDatabase(path);
        database.saveWorkspace(emptyPayload(), null);
        database.close();
        expect(() => database.close()).not.toThrow();
        expect(existsSync(`${path}-wal`)).toBe(false);
        const reopened = new WorkspaceDatabase(path);
        try {
            expect(reopened.getWorkspace().payload.records).toHaveLength(1);
            expect(reopened.checkIntegrity()).toEqual({ ok: true, messages: ['ok'] });
        } finally { reopened.close(); }
    });

    it('readiness reports not-ready when the integrity check fails', () => {
        const status = buildReadinessStatus({
            database: {
                getStatus: () => ({ schemaVersion: 16, hasWorkspace: true }),
                checkIntegrity: () => ({ ok: false, messages: ['*** corrupt ***'] }),
            },
        });
        expect(status.ready).toBe(false);
        expect(status.checks.database).toEqual({ ok: false, reason: 'Database integrity check failed.' });
    });

    it('readiness stays ready for a healthy database with integrity support', () => {
        const status = buildReadinessStatus({
            database: {
                getStatus: () => ({ schemaVersion: 16, hasWorkspace: true }),
                checkIntegrity: () => ({ ok: true, messages: ['ok'] }),
            },
        });
        expect(status.ready).toBe(true);
    });
});

describe('integrity audit regressions', () => {
    const directories = [];
    afterEach(() => {
        for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
    });
    function tempPath(name) {
        const directory = mkdtempSync(join(tmpdir(), 'pfo-audit-'));
        directories.push(directory);
        return join(directory, name);
    }

    it('refuses a pre-existing zero-byte database instead of reinitialising it', () => {
        const path = tempPath('empty.sqlite');
        writeFileSync(path, '');
        expect(() => new WorkspaceDatabase(path)).toThrow(WorkspaceCorruptionError);
        expect(readFileSync(path).length).toBe(0);
    });

    it('readiness fails when payload_json is unreadable despite integrity ok', () => {
        const path = tempPath('badpayload.sqlite');
        const database = new WorkspaceDatabase(path);
        database.saveWorkspace(emptyPayload(), null);
        // Corrupt payload in place via a second raw connection is not
        // available here; simulate with a stub exposing the same shape.
        database.close();
        const stub = {
            getStatus: () => ({ hasWorkspace: true, schemaVersion: 16 }),
            checkIntegrity: () => ({ ok: true, messages: ['ok'] }),
            getWorkspace: () => { throw new Error('unreadable'); },
        };
        expect(buildReadinessStatus({ database: stub }).ready).toBe(false);
    });

    it('payloadBytes counts UTF-8 bytes, not characters', () => {
        const path = tempPath('bytes.sqlite');
        const database = new WorkspaceDatabase(path);
        const payload = emptyPayload();
        payload.records = [{ id: 'r1', name: '₹'.repeat(1000), category: 'Cash', type: 'asset', value: 1 }];
        database.saveWorkspace(payload, null);
        const status = database.getStatus();
        database.close();
        expect(status.payloadBytes).toBeGreaterThan(3000);
    });
});
