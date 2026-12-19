import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { runFutureSchemaRollbackDrill } from './future-schema-rollback-drill.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'future-schema-rollback-drill.mjs');

describe('future-schema rollback drill (gap wave T)', () => {
    it('refuses the future schema unmodified and rolls back to the v16 backup', () => {
        const result = runFutureSchemaRollbackDrill();
        expect(result.steps.map((step) => [step.name, step.ok])).toEqual([
            ['save-v16-workspace', true],
            ['future-schema-open-refused', true],
            ['future-schema-file-unmodified', true],
            ['future-restore-candidate-refused', true],
            ['rollback-backup-opens', true],
            ['rollback-payload-identical', true],
        ]);
        expect(result.ok).toBe(true);
    });

    it('CLI exits 0 and reports every step', async () => {
        const { code, stdout } = await new Promise((resolvePromise) => {
            execFile(process.execPath, [CLI], { timeout: 60000 }, (error, out, stderr) => {
                resolvePromise({
                    code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
                    stdout: out + stderr,
                });
            });
        });
        expect(code).toBe(0);
        expect(stdout).toContain('Future-schema rollback drill passed');
    });
});
