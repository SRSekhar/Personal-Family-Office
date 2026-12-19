import { describe, expect, it } from 'vitest';
import { buildSyntheticWorkspace, runBenchmark } from './benchmark-workspace.mjs';

describe('workspace benchmark drill', () => {
    it('builds a complete schema-v16 synthetic workspace', () => {
        const payload = buildSyntheticWorkspace({ records: 3, transactions: 2 });
        expect(payload.schemaVersion).toBe(16);
        expect(payload.records).toHaveLength(3);
        expect(payload.investmentTransactions).toHaveLength(2);
        expect(new Set(payload.records.map((r) => r.id)).size).toBe(3);
    });

    it('saves, reads, backs up and restore-drills at small scale with verified counts', async () => {
        const result = await runBenchmark({ records: 50, transactions: 100 });
        expect(result.records).toBe(50);
        expect(result.transactions).toBe(100);
        expect(result.payloadBytes).toBeGreaterThan(0);
        expect(result.payloadCapHeadroomBytes).toBeGreaterThan(0);
        expect(result.databaseBytes).toBeGreaterThan(0);
        expect(result.backupBytes).toBeGreaterThan(0);
        for (const key of ['saveMs', 'readMs', 'integrityMs', 'onlineBackupMs', 'restoreDrillMs']) {
            expect(result.timingsMs[key]).toBeGreaterThanOrEqual(0);
        }
    });
});
