#!/usr/bin/env node
/**
 * Scheduled, non-destructive backup verification (owner ruling 9A).
 *
 * Scheduler-friendly wrapper around verify-backups.mjs for cron,
 * systemd timers, Task Scheduler, or any local monitor:
 *
 * - Runs the existing read-only verification (and, by default, an
 *   isolated restore drill of the latest SQLite backup). Backup
 *   files and the live database are never modified, rotated, or
 *   deleted; drill work happens in temp directories only.
 * - Refuses to overlap with itself: an exclusive lock file next to
 *   the status file makes a second concurrent run exit 3 instead
 *   of racing. A lock older than --lock-stale-minutes (default
 *   180) is treated as abandoned and replaced, with that fact
 *   recorded in the status report.
 * - Writes a machine-readable status file atomically (temp +
 *   rename) after every run, including failures, so a monitor can
 *   alert on "verification has not succeeded recently" rather than
 *   only on a failing run. The status file contains counts and
 *   timestamps only — no household financial data.
 * - Optionally fails when the newest SQLite backup is older than
 *   --max-backup-age-hours, catching "backups silently stopped"
 *   even when every existing backup still verifies.
 *
 * Monitor mode:
 *   node scripts/ops/scheduled-backup-verification.mjs \
 *     --check-status --status-file <path> [--max-status-age-hours 48]
 * Exits 0 only when the last recorded run succeeded and is fresh.
 *
 * Configuration: flags, or a JSON config file (--config) with the
 * camelCase keys shown in
 * docs/operations/examples/backup-verification.config.example.json.
 * Flags override config values. Unknown config keys are refused so
 * a typo cannot silently disable a check.
 *
 * Exit codes: 0 ok; 1 verification/staleness/status failure;
 * 2 usage error; 3 another run holds the lock.
 */

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STATUS_FORMAT = 'PFO-BACKUP-VERIFICATION-STATUS';
export const STATUS_VERSION = 1;
const VERIFY_CLI = join(dirname(fileURLToPath(import.meta.url)), 'verify-backups.mjs');
const SQLITE_BACKUP_PATTERN = /^pfo-os-sqlite-.*\.sqlite$/u;

const CONFIG_KEYS = new Set([
    'databasePath',
    'backupsDir',
    'managedBackupsDir',
    'drill',
    'managedDrill',
    'statusFile',
    'maxBackupAgeHours',
    'lockStaleMinutes',
]);

function usageError(message) {
    const error = new Error(message);
    error.usage = true;
    return error;
}

function parsePositiveNumber(value, name) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        throw usageError(`${name} must be a positive number.`);
    }
    return parsed;
}

export function parseArgs(argv) {
    const args = {
        config: null,
        databasePath: null,
        backupsDir: null,
        managedBackupsDir: null,
        drill: undefined,
        managedDrill: undefined,
        statusFile: null,
        maxBackupAgeHours: null,
        lockStaleMinutes: null,
        checkStatus: false,
        maxStatusAgeHours: 48,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const takeValue = (name) => {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith('--')) {
                throw usageError(`${name} requires a value.`);
            }
            i += 1;
            return value;
        };
        if (arg === '--config') args.config = takeValue(arg);
        else if (arg === '--database-path') args.databasePath = takeValue(arg);
        else if (arg === '--backups-dir') args.backupsDir = takeValue(arg);
        else if (arg === '--managed-backups-dir') args.managedBackupsDir = takeValue(arg);
        else if (arg === '--drill') args.drill = takeValue(arg);
        else if (arg === '--no-drill') args.drill = null;
        else if (arg === '--managed-drill') args.managedDrill = takeValue(arg);
        else if (arg === '--status-file') args.statusFile = takeValue(arg);
        else if (arg === '--max-backup-age-hours') {
            args.maxBackupAgeHours = parsePositiveNumber(takeValue(arg), arg);
        } else if (arg === '--lock-stale-minutes') {
            args.lockStaleMinutes = parsePositiveNumber(takeValue(arg), arg);
        } else if (arg === '--check-status') args.checkStatus = true;
        else if (arg === '--max-status-age-hours') {
            args.maxStatusAgeHours = parsePositiveNumber(takeValue(arg), arg);
        } else if (arg === '--help' || arg === '-h') throw usageError('help');
        else throw usageError(`Unknown argument: ${arg}`);
    }
    return args;
}

async function loadConfig(path) {
    let parsed;
    try {
        parsed = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        throw usageError(
            `Cannot read config ${basename(path)}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw usageError('Config must be a JSON object.');
    }
    for (const key of Object.keys(parsed)) {
        if (!CONFIG_KEYS.has(key)) throw usageError(`Unknown config key: ${key}`);
    }
    return parsed;
}

function resolveSettings(args, config) {
    const pick = (flagValue, configValue, fallback) =>
        flagValue !== null && flagValue !== undefined
            ? flagValue
            : configValue !== undefined
              ? configValue
              : fallback;
    const settings = {
        databasePath: pick(args.databasePath, config.databasePath, null),
        backupsDir: pick(args.backupsDir, config.backupsDir, null),
        managedBackupsDir: pick(args.managedBackupsDir, config.managedBackupsDir, null),
        drill: pick(args.drill, config.drill, 'latest'),
        managedDrill: pick(args.managedDrill, config.managedDrill, null),
        statusFile: pick(args.statusFile, config.statusFile, null),
        maxBackupAgeHours: pick(args.maxBackupAgeHours, config.maxBackupAgeHours, null),
        lockStaleMinutes: pick(args.lockStaleMinutes, config.lockStaleMinutes, 180),
    };
    for (const key of ['maxBackupAgeHours', 'lockStaleMinutes']) {
        if (settings[key] !== null) settings[key] = parsePositiveNumber(settings[key], key);
    }
    if (!settings.statusFile || typeof settings.statusFile !== 'string') {
        throw usageError(
            'A status file is required (--status-file or config statusFile) so monitors can read the last result.',
        );
    }
    settings.statusFile = resolve(settings.statusFile);
    return settings;
}

async function writeAtomically(path, text) {
    await mkdir(dirname(path), { recursive: true });
    const temporary = join(
        dirname(path),
        `.pfo-verification-status-${process.pid}-${randomBytes(6).toString('hex')}.tmp`,
    );
    let handle;
    try {
        handle = await open(temporary, 'wx', 0o600);
        await handle.writeFile(text);
        await handle.sync();
        await handle.close();
        handle = null;
        await rename(temporary, path);
    } finally {
        if (handle) await handle.close().catch(() => {});
        await rm(temporary, { force: true }).catch(() => {});
    }
}

async function acquireLock(lockPath, staleMinutes) {
    await mkdir(dirname(lockPath), { recursive: true });
    const attempt = async () => {
        const handle = await open(lockPath, 'wx', 0o600);
        await handle.writeFile(
            JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n',
        );
        await handle.close();
    };
    try {
        await attempt();
        return { acquired: true, replacedStaleLock: false };
    } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
    }
    const details = await stat(lockPath).catch(() => null);
    const ageMinutes = details ? (Date.now() - details.mtimeMs) / 60000 : Infinity;
    if (ageMinutes <= staleMinutes) return { acquired: false, replacedStaleLock: false };
    await rm(lockPath, { force: true });
    try {
        await attempt();
        return { acquired: true, replacedStaleLock: true };
    } catch (error) {
        if (error?.code === 'EEXIST') return { acquired: false, replacedStaleLock: false };
        throw error;
    }
}

function runVerify(settings) {
    const childArgs = [VERIFY_CLI, '--json'];
    if (settings.databasePath) childArgs.push('--database-path', settings.databasePath);
    if (settings.backupsDir) childArgs.push('--backups-dir', settings.backupsDir);
    if (settings.drill) childArgs.push('--drill', settings.drill);
    if (settings.managedBackupsDir) {
        childArgs.push('--managed-backups-dir', settings.managedBackupsDir);
    }
    if (settings.managedDrill) childArgs.push('--managed-drill', settings.managedDrill);
    return new Promise((resolvePromise) => {
        const child = spawn(process.execPath, childArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            stdout += chunk;
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk;
        });
        child.on('error', (error) =>
            resolvePromise({ code: 1, report: null, stderr: String(error) }),
        );
        child.on('close', (code) => {
            let report;
            try {
                report = JSON.parse(stdout);
            } catch {
                report = null;
            }
            resolvePromise({ code: code ?? 1, report, stderr: stderr.trim() });
        });
    });
}

async function newestSqliteBackupAgeHours(settings) {
    const { resolveDatabasePath } = await import('../dashboard/workspace-database.mjs');
    const databasePath = settings.databasePath
        ? resolve(settings.databasePath)
        : resolveDatabasePath();
    const backupsDir = settings.backupsDir
        ? resolve(settings.backupsDir)
        : databasePath + '.backups';
    let entries;
    try {
        entries = await readdir(backupsDir, { withFileTypes: true });
    } catch {
        return { backupsDir, newestAgeHours: null, count: 0 };
    }
    let newestMs = null;
    let count = 0;
    for (const entry of entries) {
        if (!entry.isFile() || !SQLITE_BACKUP_PATTERN.test(entry.name)) continue;
        count += 1;
        const details = await stat(join(backupsDir, entry.name)).catch(() => null);
        if (details && (newestMs === null || details.mtimeMs > newestMs)) {
            newestMs = details.mtimeMs;
        }
    }
    return {
        backupsDir,
        count,
        newestAgeHours: newestMs === null ? null : (Date.now() - newestMs) / 3600000,
    };
}

function summarize(report) {
    if (!report) return null;
    const count = (list) => ({
        checked: Array.isArray(list) ? list.length : 0,
        passed: Array.isArray(list) ? list.filter((entry) => entry.ok).length : 0,
    });
    return {
        sqlite: count(report.sqlite),
        managed: count(report.managed),
        drills: count(report.drills),
    };
}

async function checkStatus(settings, maxStatusAgeHours) {
    let status;
    try {
        status = JSON.parse(await readFile(settings.statusFile, 'utf8'));
    } catch {
        process.stdout.write(
            `FAIL status: no readable verification status at ${settings.statusFile}. ` +
                'Scheduled verification may never have run.\n',
        );
        return 1;
    }
    if (status.format !== STATUS_FORMAT || status.version !== STATUS_VERSION) {
        process.stdout.write('FAIL status: unrecognised verification status format.\n');
        return 1;
    }
    const finishedMs = Date.parse(status.finishedAt);
    const ageHours = Number.isNaN(finishedMs) ? Infinity : (Date.now() - finishedMs) / 3600000;
    if (!status.ok) {
        process.stdout.write(
            `FAIL status: last verification FAILED at ${status.finishedAt}. See ${settings.statusFile}.\n`,
        );
        return 1;
    }
    if (ageHours > maxStatusAgeHours) {
        process.stdout.write(
            `FAIL status: last successful verification is ${ageHours.toFixed(1)}h old ` +
                `(limit ${maxStatusAgeHours}h); the schedule may have stopped.\n`,
        );
        return 1;
    }
    process.stdout.write(
        `PASS status: last verification succeeded at ${status.finishedAt} (${ageHours.toFixed(1)}h ago).\n`,
    );
    return 0;
}

const HELP = `Scheduled non-destructive backup verification for PFO OS.

Usage:
  node scripts/ops/scheduled-backup-verification.mjs --status-file <path> [options]
  node scripts/ops/scheduled-backup-verification.mjs --config <file.json>
  node scripts/ops/scheduled-backup-verification.mjs --check-status \
    --status-file <path> [--max-status-age-hours 48]

Options:
  --database-path <path>        Workspace SQLite path (default: resolved)
  --backups-dir <dir>           SQLite backups dir (default: <db>.backups)
  --managed-backups-dir <dir>   Also verify managed backtesting backups
  --drill <latest|filename>     Restore drill target (default: latest)
  --no-drill                    Verify only, no restore drill
  --managed-drill <latest|id>   Managed restore drill target
  --max-backup-age-hours <n>    Fail if newest SQLite backup is older
  --lock-stale-minutes <n>      Abandoned-lock threshold (default: 180)
Nothing is deleted, rotated, or modified; see docs/operations.
`;

async function main(argv) {
    let args;
    let settings;
    try {
        args = parseArgs(argv);
        const config = args.config ? await loadConfig(args.config) : {};
        settings = resolveSettings(args, config);
    } catch (error) {
        if (error?.message === 'help') {
            process.stdout.write(HELP);
            return 0;
        }
        process.stderr.write(`Usage error: ${error.message}\n`);
        return 2;
    }

    if (args.checkStatus) return checkStatus(settings, args.maxStatusAgeHours);

    const lockPath = settings.statusFile + '.lock';
    const lock = await acquireLock(lockPath, settings.lockStaleMinutes);
    if (!lock.acquired) {
        process.stderr.write(
            'Another backup verification run holds the lock; exiting without running.\n',
        );
        return 3;
    }

    const startedAt = new Date();
    try {
        const { code, report, stderr } = await runVerify(settings);
        const age = await newestSqliteBackupAgeHours(settings);
        const problems = [];
        if (code !== 0 || !report?.ok) {
            problems.push(
                stderr
                    ? `Verification failed: ${stderr}`
                    : 'One or more backups failed verification or a drill failed.',
            );
        }
        let stale = false;
        if (settings.maxBackupAgeHours !== null) {
            if (age.newestAgeHours === null) {
                stale = true;
                problems.push('No SQLite backup exists to measure freshness against.');
            } else if (age.newestAgeHours > settings.maxBackupAgeHours) {
                stale = true;
                problems.push(
                    `Newest SQLite backup is ${age.newestAgeHours.toFixed(1)}h old ` +
                        `(limit ${settings.maxBackupAgeHours}h); backups may have stopped.`,
                );
            }
        }
        const ok = problems.length === 0;
        const status = {
            format: STATUS_FORMAT,
            version: STATUS_VERSION,
            startedAt: startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            ok,
            verificationExitCode: code,
            summary: summarize(report),
            sqliteBackupCount: age.count,
            newestSqliteBackupAgeHours:
                age.newestAgeHours === null ? null : Number(age.newestAgeHours.toFixed(3)),
            maxBackupAgeHours: settings.maxBackupAgeHours,
            stale,
            replacedStaleLock: lock.replacedStaleLock,
            problems,
            report,
        };
        await writeAtomically(settings.statusFile, JSON.stringify(status, null, 2) + '\n');
        process.stdout.write(
            ok
                ? `PASS scheduled verification: ${status.summary.sqlite.passed}/${status.summary.sqlite.checked} SQLite, ` +
                      `${status.summary.drills.passed}/${status.summary.drills.checked} drills; status written to ${settings.statusFile}.\n`
                : `FAIL scheduled verification: ${problems.join(' ')} Status written to ${settings.statusFile}.\n`,
        );
        return ok ? 0 : 1;
    } finally {
        await rm(lockPath, { force: true }).catch(() => {});
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

export { main };
