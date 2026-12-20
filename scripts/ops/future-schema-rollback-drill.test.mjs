import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
    DRILL_STATUS_FORMAT,
    buildDrillStatus,
    checkDrillStatus,
    parseDrillArgs,
    runFutureSchemaRollbackDrill,
    writeDrillStatus,
} from './future-schema-rollback-drill.mjs';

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

    it('records a status file and check-status passes only fresh success', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-drill-status-'));
        try {
            const statusFile = join(dir, 'nested', 'drill-status.json');
            const status = buildDrillStatus(
                { ok: true, steps: [{ name: 'a', ok: true, detail: 'secret-ish detail' }] },
                { finishedAt: new Date('2026-12-20T00:00:00.000Z') },
            );
            expect(status.format).toBe(DRILL_STATUS_FORMAT);
            expect(JSON.stringify(status)).not.toContain('secret-ish detail');
            writeDrillStatus(statusFile, status);
            expect(JSON.parse(readFileSync(statusFile, 'utf8')).ok).toBe(true);
            const now = () => Date.parse('2026-12-21T00:00:00.000Z');
            expect(checkDrillStatus(statusFile, 2160, { now }).code).toBe(0);
            expect(checkDrillStatus(statusFile, 12, { now }).code).toBe(1);

            // Failed, future-dated and missing statuses fail closed.
            writeDrillStatus(statusFile, buildDrillStatus(
                { ok: false, steps: [{ name: 'a', ok: false }] },
                { finishedAt: new Date('2026-12-20T12:00:00.000Z') },
            ));
            expect(checkDrillStatus(statusFile, 2160, { now }).code).toBe(1);
            writeFileSync(statusFile, JSON.stringify({
                ...status, finishedAt: '2027-01-01T00:00:00.000Z',
            }));
            expect(checkDrillStatus(statusFile, 2160, { now }).code).toBe(1);
            expect(checkDrillStatus(join(dir, 'missing.json'), 2160, { now }).code).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('CLI argument parsing is strict', () => {
        expect(parseDrillArgs(['--json', '--status-file', 'x.json']))
            .toMatchObject({ json: true, statusFile: 'x.json', checkStatus: false });
        expect(() => parseDrillArgs(['--bogus'])).toThrow('Unknown argument');
        expect(() => parseDrillArgs(['--check-status'])).toThrow('requires --status-file');
        expect(() => parseDrillArgs(['--max-status-age-hours', '-1'])).toThrow('positive number');
    });
});
