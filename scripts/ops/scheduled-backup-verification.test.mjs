import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceDatabase } from '../dashboard/workspace-database.mjs';
import { runVerify } from './scheduled-backup-verification.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'scheduled-backup-verification.mjs');
const temporaryDirectories = [];
afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

function runCli(args) {
    return new Promise((resolvePromise) => {
        execFile(process.execPath, [CLI, ...args], { timeout: 120000 }, (error, stdout, stderr) => {
            resolvePromise({
                code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
                stdout,
                stderr,
            });
        });
    });
}

const WORKSPACE_PAYLOAD = {
    schemaVersion: 16,
    currency: 'INR',
    exportedAt: '2026-12-19T00:00:00.000Z',
    records: [{ id: 'r1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
    goals: [],
    cashFlowEntries: [],
    budgets: [],
    historicalSnapshots: [],
    investmentAccounts: [],
    investmentInstruments: [],
    investmentTransactions: [],
    investmentValuations: [],
    investmentCashAccounts: [],
    investmentCashMovements: [],
    investmentCashTransfers: [],
    investmentCashStatements: [],
    investmentAllocationPolicies: [],
    investmentConcentrationPolicies: [],
    investmentExposureClassifications: [],
    investmentExposurePolicies: [],
    investmentDrawdownSnapshots: [],
    investmentDrawdownCalendars: [],
    investmentStatementEvidence: [],
    familyMembers: [],
    familyInstitutions: [],
    familyAccounts: [],
    familyManualHoldings: [],
    familyLiabilities: [],
    ledgerImportTemplates: [],
    ledgerPendingReviewQueue: [],
    ledgerReconciliationHistory: [],
    investmentCorporateActions: [],
    accountLinks: [],
    ledgerCorrectionProposals: [],
    ledgerReconciliationFindings: [],
    investmentLedgerImportOutcomes: [],
};

async function makeBackup() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-verify-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'workspace.sqlite');
    const database = new WorkspaceDatabase(databasePath);
    try {
        database.saveWorkspace(WORKSPACE_PAYLOAD, null);
        const backup = await database.createOnlineBackup();
        return { directory, databasePath, backup };
    } finally {
        database.close();
    }
}

// Real backups + child processes: 60 s budgets, assertions unchanged.
describe('scheduled backup verification', () => {
    it('verifies, drills, writes status, and passes --check-status', async () => {
        const { directory, databasePath } = await makeBackup();
        const statusFile = join(directory, 'state', 'status.json');
        const run = await runCli([
            '--database-path',
            databasePath,
            '--status-file',
            statusFile,
            '--max-backup-age-hours',
            '24',
        ]);
        expect(run.code).toBe(0);
        expect(run.stdout).toContain('PASS scheduled verification');
        // No bundle yet is named as such beside the PASS, never
        // as a 0/1 failed-bundle count.
        expect(run.stdout).toContain('no side-store bundle yet (legacy directory, not a failed bundle)');
        expect(run.stdout).not.toContain('0/1 side-store bundles');
        const status = JSON.parse(await readFile(statusFile, 'utf8'));
        expect(status.format).toBe('PFO-BACKUP-VERIFICATION-STATUS');
        expect(status.ok).toBe(true);
        expect(status.summary.sqlite).toEqual({ checked: 1, passed: 1 });
        expect(status.summary.drills).toEqual({ checked: 1, passed: 1 });
        // N9: side-store coverage is in the summary, with the
        // legacy no-bundle state distinguished from a failed
        // bundle, plus disclosures.
        expect(status.summary.sideStores).toEqual({ checked: 0, passed: 0, failed: 0, noBundle: 1 });
        expect(status.disclosures).toContain('physical-two-device-drill-not-performed');
        expect(status.disclosures).toContain('restore-never-enables-15c-export');
        expect(status.stale).toBe(false);
        // Counts/timestamps only: no embedded verification report.
        expect(status.report).toBeUndefined();
        // Lock is released after the run.
        await expect(stat(statusFile + '.lock')).rejects.toMatchObject({ code: 'ENOENT' });

        const checked = await runCli([
            '--check-status',
            '--status-file',
            statusFile,
            '--max-status-age-hours',
            '48',
        ]);
        expect(checked.code).toBe(0);
        expect(checked.stdout).toContain('PASS status');
    }, 60000);

    it('fails on a stale newest backup even when it verifies', async () => {
        const { directory, databasePath, backup } = await makeBackup();
        const old = new Date(Date.now() - 10 * 24 * 3600000);
        await utimes(backup.path, old, old);
        const statusFile = join(directory, 'status.json');
        const run = await runCli([
            '--database-path',
            databasePath,
            '--status-file',
            statusFile,
            '--max-backup-age-hours',
            '48',
        ]);
        expect(run.code).toBe(1);
        expect(run.stdout).toContain('backups may have stopped');
        const status = JSON.parse(await readFile(statusFile, 'utf8'));
        expect(status.ok).toBe(false);
        expect(status.stale).toBe(true);
        expect(status.summary.sqlite.passed).toBe(1);

        const checked = await runCli(['--check-status', '--status-file', statusFile]);
        expect(checked.code).toBe(1);
        expect(checked.stdout).toContain('last verification FAILED');
    }, 60000);

    it('exits 3 when another run holds the lock and replaces an abandoned lock', async () => {
        const { directory, databasePath } = await makeBackup();
        const statusFile = join(directory, 'status.json');
        await writeFile(statusFile + '.lock', '{"pid":999999}\n', 'utf8');
        const blocked = await runCli([
            '--database-path',
            databasePath,
            '--status-file',
            statusFile,
        ]);
        expect(blocked.code).toBe(3);
        expect(blocked.stderr).toContain('holds the lock');

        const old = new Date(Date.now() - 4 * 3600000);
        await utimes(statusFile + '.lock', old, old);
        const replaced = await runCli([
            '--database-path',
            databasePath,
            '--status-file',
            statusFile,
            '--lock-stale-minutes',
            '180',
        ]);
        expect(replaced.code).toBe(0);
        const status = JSON.parse(await readFile(statusFile, 'utf8'));
        expect(status.replacedStaleLock).toBe(true);
    }, 60000);

    it('reads config files and refuses unknown config keys', async () => {
        const { directory, databasePath } = await makeBackup();
        const statusFile = join(directory, 'status.json');
        const configPath = join(directory, 'config.json');
        await writeFile(
            configPath,
            JSON.stringify({ databasePath, statusFile, drill: 'latest', maxBackupAgeHours: 24 }),
            'utf8',
        );
        const run = await runCli(['--config', configPath]);
        expect(run.code).toBe(0);
        expect(JSON.parse(await readFile(statusFile, 'utf8')).ok).toBe(true);

        await writeFile(
            configPath,
            JSON.stringify({ databasePath, statusFile, deleteOldBackups: true }),
            'utf8',
        );
        const refused = await runCli(['--config', configPath]);
        expect(refused.code).toBe(2);
        expect(refused.stderr).toContain('Unknown config key: deleteOldBackups');
    }, 60000);

    it('check-status rejects a future finishedAt and a non-boolean ok', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-status-'));
        temporaryDirectories.push(directory);
        const statusFile = join(directory, 'status.json');
        const writeStatus = (overrides) =>
            writeFile(
                statusFile,
                JSON.stringify({
                    format: 'PFO-BACKUP-VERIFICATION-STATUS',
                    version: 1,
                    startedAt: new Date().toISOString(),
                    finishedAt: new Date().toISOString(),
                    ok: true,
                    ...overrides,
                }),
                'utf8',
            );
        await writeStatus({ finishedAt: new Date(Date.now() + 3600000).toISOString() });
        const future = await runCli(['--check-status', '--status-file', statusFile]);
        expect(future.code).toBe(1);
        expect(future.stdout).toContain('in the future');

        await writeStatus({ ok: 'true' });
        const stringOk = await runCli(['--check-status', '--status-file', statusFile]);
        expect(stringOk.code).toBe(1);
        expect(stringOk.stdout).toContain('FAILED');

        await writeStatus({ finishedAt: 'not-a-date' });
        const badDate = await runCli(['--check-status', '--status-file', statusFile]);
        expect(badDate.code).toBe(1);
        expect(badDate.stdout).toContain('no valid finishedAt');
    }, 60000);

    it('refuses config values of the wrong type instead of coercing them', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-config-'));
        temporaryDirectories.push(directory);
        const statusFile = join(directory, 'status.json');
        const configPath = join(directory, 'config.json');
        for (const config of [
            { statusFile, maxBackupAgeHours: '24' },
            { statusFile, lockStaleMinutes: true },
            { statusFile: 42 },
            { statusFile, drill: 7 },
            { statusFile, databasePath: { path: 'x' } },
        ]) {
            await writeFile(configPath, JSON.stringify(config), 'utf8');
            const refused = await runCli(['--config', configPath]);
            expect(refused.code).toBe(2);
        }
    }, 60000);

    it('check-status fails when no status exists', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-empty-'));
        temporaryDirectories.push(directory);
        await mkdir(join(directory, 'state'), { recursive: true });
        const checked = await runCli([
            '--check-status',
            '--status-file',
            join(directory, 'state', 'status.json'),
        ]);
        expect(checked.code).toBe(1);
        expect(checked.stdout).toContain('may never have run');
    }, 60000);

    it('fails as stale when the newest backup is future-dated', async () => {
        const { directory, databasePath, backup } = await makeBackup();
        const future = new Date(Date.now() + 2 * 3600000);
        await utimes(backup.path, future, future);
        const statusFile = join(directory, 'status.json');
        const run = await runCli([
            '--database-path',
            databasePath,
            '--status-file',
            statusFile,
            '--max-backup-age-hours',
            '24',
        ]);
        expect(run.code).toBe(1);
        expect(run.stdout).toContain('future-dated');
        const status = JSON.parse(await readFile(statusFile, 'utf8'));
        expect(status.ok).toBe(false);
        expect(status.stale).toBe(true);
        expect(status.newestSqliteBackupAgeHours).toBeLessThan(0);
        expect(status.summary.sqlite.passed).toBe(1);
    }, 60000);

    it('replaces a future-dated lock instead of blocking until the clock catches up', async () => {
        const { directory, databasePath } = await makeBackup();
        const statusFile = join(directory, 'status.json');
        await writeFile(statusFile + '.lock', '{"pid":999999}\n', 'utf8');
        const future = new Date(Date.now() + 2 * 3600000);
        await utimes(statusFile + '.lock', future, future);
        const run = await runCli(['--database-path', databasePath, '--status-file', statusFile]);
        expect(run.code).toBe(0);
        const status = JSON.parse(await readFile(statusFile, 'utf8'));
        expect(status.ok).toBe(true);
        expect(status.replacedStaleLock).toBe(true);
    }, 60000);

    it('check-status rejects internally inconsistent ok statuses', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-consistent-'));
        temporaryDirectories.push(directory);
        const statusFile = join(directory, 'status.json');
        const finishedAt = new Date();
        const base = {
            format: 'PFO-BACKUP-VERIFICATION-STATUS',
            version: 1,
            startedAt: new Date(finishedAt.getTime() - 60000).toISOString(),
            finishedAt: finishedAt.toISOString(),
            ok: true,
            stale: false,
            verificationExitCode: 0,
            problems: [],
        };
        const check = async (overrides) => {
            await writeFile(statusFile, JSON.stringify({ ...base, ...overrides }), 'utf8');
            return runCli(['--check-status', '--status-file', statusFile]);
        };

        const consistent = await check({});
        expect(consistent.code).toBe(0);
        expect(consistent.stdout).toContain('PASS status');

        for (const [overrides, pattern] of [
            [{ stale: true }, 'stale'],
            [{ stale: undefined }, 'stale'],
            [{ verificationExitCode: 1 }, 'exit code'],
            [{ verificationExitCode: undefined }, 'exit code'],
            [{ startedAt: new Date(finishedAt.getTime() + 60000).toISOString() }, 'startedAt'],
            [{ startedAt: 'not-a-date' }, 'startedAt'],
            [{ startedAt: undefined }, 'startedAt'],
        ]) {
            const checked = await check(overrides);
            expect(checked.code).toBe(1);
            expect(checked.stdout).toContain('FAIL status');
            expect(checked.stdout).toContain(pattern);
            expect(checked.stdout).toContain('inconsistent');
        }
    }, 60000);

    it('terminates a hung or flooding verification child and fails closed', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scheduled-child-'));
        temporaryDirectories.push(directory);
        const writeChild = async (name, source) => {
            const path = join(directory, name);
            await writeFile(path, source, 'utf8');
            return path;
        };

        const hung = await writeChild(
            'hung.mjs',
            "process.on('SIGTERM', () => {}); setTimeout(() => {}, 10000);\n",
        );
        const started = Date.now();
        const timedOut = await runVerify(
            {},
            { cliPath: hung, timeoutMs: 150, killGraceMs: 100, maxOutputBytes: 1024 },
        );
        expect(Date.now() - started).toBeLessThan(5000);
        expect(timedOut.code).toBe(1);
        expect(timedOut.report).toBeNull();
        expect(timedOut.timedOut).toBe(true);
        expect(timedOut.stderr).toContain('timed out');

        const flooding = await writeChild(
            'flooding.mjs',
            "process.stdout.write('x'.repeat(100000)); setTimeout(() => {}, 10000);\n",
        );
        const capped = await runVerify(
            {},
            { cliPath: flooding, timeoutMs: 10000, killGraceMs: 100, maxOutputBytes: 1024 },
        );
        expect(capped.code).toBe(1);
        expect(capped.report).toBeNull();
        expect(capped.outputLimitExceeded).toBe(true);
        expect(capped.stderr).toContain('output limit');

        const healthy = await writeChild(
            'healthy.mjs',
            'process.stdout.write(JSON.stringify({ ok: true }));\n',
        );
        const normal = await runVerify(
            {},
            { cliPath: healthy, timeoutMs: 10000, killGraceMs: 100, maxOutputBytes: 1024 },
        );
        expect(normal.code).toBe(0);
        expect(normal.report).toEqual({ ok: true });
        expect(normal.timedOut).toBe(false);
        expect(normal.outputLimitExceeded).toBe(false);
    }, 60000);
});
