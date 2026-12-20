import { describe, expect, it } from 'vitest';
import { runScaleBenchmark } from './benchmark-scale.mjs';

describe('scale benchmark drill', () => {
    it('verifies counts and FIFO figures at small scale', async () => {
        const result = await runScaleBenchmark({ transactions: 200 });
        expect(result.transactions).toBe(200);
        expect(result.csvBytes).toBeGreaterThan(0);
        expect(result.payloadCapHeadroomBytes).toBeGreaterThan(0);
        for (const key of [
            'validateWorkspaceMs', 'csvExportMs', 'csvParseMs', 'fifoAnalysisMs',
            'saveMs', 'readMs', 'integrityMs', 'onlineBackupMs', 'restoreDrillMs',
        ]) {
            expect(result.timingsMs[key], key).toBeGreaterThanOrEqual(0);
        }
    });

    it('refuses a degenerate transaction count', async () => {
        await expect(runScaleBenchmark({ transactions: 1 })).rejects.toThrow(/integer >= 2/u);
    });
});
