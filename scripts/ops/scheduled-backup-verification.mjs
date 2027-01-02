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
 *   recorded in the status report. A future-dated lock is likewise
 *   treated as abandoned: its timestamps cannot be trusted, and it
 *   must not block verification until the clock catches up.
 * - The verification child runs with a timeout and a combined
 *   stdout/stderr output cap; a hung or flooding child is
 *   terminated (SIGTERM, then SIGKILL) and recorded as a failure
 *   instead of hanging the schedule or exhausting memory.
 * - Writes a machine-readable status file atomically (temp +
 *   rename) after every run, including failures, so a monitor can
 *   alert on "verification has not succeeded recently" rather than
 *   only on a failing run. The status file contains counts,
 *   timestamps and problem summaries only — the full verification
 *   report (backup filenames, per-backup detail) is deliberately
 *   not embedded, and no household financial data is recorded.
 * - Optionally fails when the newest SQLite backup is older than
 *   --max-backup-age-hours, catching "backups silently stopped"
 *   even when every existing backup still verifies. A future-dated
 *   newest backup always fails as stale: a negative age would
 *   otherwise pass the freshness limit forever.
 *
 * Monitor mode:
 *   node scripts/ops/scheduled-backup-verification.mjs \
 *     --check-status --status-file <path> [--max-status-age-hours 48]
 * Exits 0 only when the last recorded run succeeded and is fresh,
 * and the status is internally consistent (not stale, child exit
 * code 0, startedAt valid and no later than finishedAt).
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

import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STATUS_FORMAT = 'PFO-BACKUP-VERIFICATION-STATUS';
export const STATUS_VERSION = 1;
const VERIFY_CLI = join(dirname(fileURLToPath(import.meta.url)), 'verify-backups.mjs');
const SQLITE_BACKUP_PATTERN = /^pfo-os-sqlite-.*\.sqlite$/u;
// Bounds for the verification child: generous for a household
// restore drill and a per-backup JSON report, finite so a hung or
// flooding child cannot hang the schedule or exhaust memory.
const VERIFY_TIMEOUT_MS = 60 * 60 * 1000;
const VERIFY_KILL_GRACE_MS = 5000;
const VERIFY_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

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
    // Types are validated, not coerced: a string "24" or boolean for
    // a numeric limit, or a number/object for a path, is a config
    // error — silent coercion is how a typo disables a check.
    for (const key of ['databasePath', 'backupsDir', 'managedBackupsDir', 'statusFile']) {
        const value = parsed[key];
        if (
            value !== undefined &&
            value !== null &&
            (typeof value !== 'string' || value.trim() === '')
        ) {
            throw usageError(`Config ${key} must be a non-empty string path.`);
        }
    }
    for (const key of ['drill', 'managedDrill']) {
        const value = parsed[key];
        if (
            value !== undefined &&
            value !== null &&
            (typeof value !== 'string' || value.trim() === '')
        ) {
            throw usageError(`Config ${key} must be a non-empty string or null.`);
        }
    }
    for (const key of ['maxBackupAgeHours', 'lockStaleMinutes']) {
        const value = parsed[key];
        if (
            value !== undefined &&
            value !== null &&
            (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
        ) {
            throw usageError(`Config ${key} must be a positive number.`);
        }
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
        if (settings[key] !== null) {
            if (typeof settings[key] !== 'number') {
                throw usageError(`${key} must be a positive number.`);
            }
            settings[key] = parsePositiveNumber(settings[key], key);
        }
    }
    for (const key of [
        'databasePath',
        'backupsDir',
        'managedBackupsDir',
        'drill',
        'managedDrill',
    ]) {
        const value = settings[key];
        if (value !== null && (typeof value !== 'string' || value.trim() === '')) {
            throw usageError(`${key} must be a non-empty string.`);
        }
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
    // Ownership token: the lock is only ever deleted by the run that
    // wrote this exact token (compare-before-delete), so a run whose
    // lock was replaced as stale cannot delete its successor's lock.
    const token = randomBytes(16).toString('hex');
    const attempt = async () => {
        const handle = await open(lockPath, 'wx', 0o600);
        try {
            await handle.writeFile(
                JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token }) +
                    '\n',
            );
            await handle.sync();
        } finally {
            await handle.close();
        }
    };
    try {
        await attempt();
        return { acquired: true, replacedStaleLock: false, token };
    } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
    }
    const details = await stat(lockPath).catch(() => null);
    const observed = await readFile(lockPath, 'utf8').catch(() => null);
    const nowMs = Date.now();
    const ageMinutes = details ? (nowMs - details.mtimeMs) / 60000 : Infinity;
    const futureDated = details !== null && details.mtimeMs > nowMs;
    if (!futureDated && ageMinutes <= staleMinutes) {
        return { acquired: false, replacedStaleLock: false, token };
    }
    // Compare-before-delete: only remove the exact lock observed as
    // stale. If its content changed since, another run owns it now.
    const current = await readFile(lockPath, 'utf8').catch(() => null);
    if (current !== observed) return { acquired: false, replacedStaleLock: false, token };
    await rm(lockPath, { force: true });
    try {
        await attempt();
        return { acquired: true, replacedStaleLock: true, token };
    } catch (error) {
        if (error?.code === 'EEXIST') return { acquired: false, replacedStaleLock: false, token };
        throw error;
    }
}

async function releaseLock(lockPath, token) {
    // Delete only our own lock: if the file now carries a different
    // token (this run overran the stale threshold and was replaced),
    // it belongs to the successor run and must be left alone.
    const current = await readFile(lockPath, 'utf8').catch(() => null);
    if (current === null) return;
    let owner;
    try {
        owner = JSON.parse(current)?.token ?? null;
    } catch {
        owner = null;
    }
    if (owner !== token) return;
    // Re-check immediately before deleting to narrow the race.
    const again = await readFile(lockPath, 'utf8').catch(() => null);
    if (again !== current) return;
    await rm(lockPath, { force: true }).catch(() => {});
}

export function runVerify(
    settings,
    {
        cliPath = VERIFY_CLI,
        timeoutMs = VERIFY_TIMEOUT_MS,
        killGraceMs = VERIFY_KILL_GRACE_MS,
        maxOutputBytes = VERIFY_MAX_OUTPUT_BYTES,
    } = {},
) {
    const childArgs = [cliPath, '--json'];
    if (settings.databasePath) childArgs.push('--database-path', settings.databasePath);
    if (settings.backupsDir) childArgs.push('--backups-dir', settings.backupsDir);
    if (settings.drill) childArgs.push('--drill', settings.drill);
    if (settings.managedBackupsDir) {
        childArgs.push('--managed-backups-dir', settings.managedBackupsDir);
    }
    if (settings.managedDrill) childArgs.push('--managed-drill', settings.managedDrill);
    return new Promise((resolvePromise) => {
        const child = spawn(process.execPath, childArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
        const stdoutChunks = [];
        const stderrChunks = [];
        let outputBytes = 0;
        let timedOut = false;
        let outputLimitExceeded = false;
        let spawnError = null;
        let killTimer = null;
        const terminate = () => {
            child.kill('SIGTERM');
            if (killTimer === null) {
                killTimer = setTimeout(() => child.kill('SIGKILL'), killGraceMs);
                killTimer.unref?.();
            }
        };
        const timeoutTimer = setTimeout(() => {
            timedOut = true;
            terminate();
        }, timeoutMs);
        const collect = (chunks) => (chunk) => {
            outputBytes += chunk.byteLength;
            if (outputBytes > maxOutputBytes) {
                if (!outputLimitExceeded) {
                    outputLimitExceeded = true;
                    terminate();
                }
                return; // discard: retained output stays within the cap
            }
            chunks.push(chunk);
        };
        child.stdout.on('data', collect(stdoutChunks));
        child.stderr.on('data', collect(stderrChunks));
        child.on('error', (error) => {
            spawnError = error;
        });
        child.on('close', (code) => {
            clearTimeout(timeoutTimer);
            if (killTimer !== null) clearTimeout(killTimer);
            const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
            if (timedOut || outputLimitExceeded || spawnError) {
                // Fail closed: no report is trusted from a child that
                // had to be terminated or never started cleanly.
                resolvePromise({
                    code: 1,
                    report: null,
                    stderr: timedOut
                        ? `Verification child timed out after ${timeoutMs}ms and was terminated.`
                        : outputLimitExceeded
                          ? `Verification child exceeded the ${maxOutputBytes}-byte output limit and was terminated.`
                          : String(spawnError),
                    timedOut,
                    outputLimitExceeded,
                });
                return;
            }
            let report;
            try {
                report = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
            } catch {
                report = null;
            }
            resolvePromise({
                code: code ?? 1,
                report,
                stderr,
                timedOut,
                outputLimitExceeded,
            });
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
        return { backupsDir, newestAgeHours: null, count: 0, futureDated: false };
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
    const nowMs = Date.now();
    return {
        backupsDir,
        count,
        newestAgeHours: newestMs === null ? null : (nowMs - newestMs) / 3600000,
        futureDated: newestMs !== null && newestMs > nowMs,
    };
}

function summarize(report) {
    if (!report) return null;
    const count = (list) => ({
        checked: Array.isArray(list) ? list.length : 0,
        passed: Array.isArray(list) ? list.filter((entry) => entry.ok).length : 0,
    });
    // N9: side-store bundles are part of the verdict, so their
    // counts belong in the status summary too — omitting them hid
    // bundle coverage from monitors. A legacy directory with no
    // bundle yet is distinguished from a failed (invalid) bundle:
    // it counts under noBundle, not as a checked-and-failed bundle,
    // so a passing run never reads as "0/1 side-store bundles".
    const sideStoreEntries = Array.isArray(report.sideStores) ? report.sideStores : [];
    const noBundle = sideStoreEntries.filter(
        (entry) =>
            entry.status === 'no-bundle' ||
            (entry.status === undefined &&
                !entry.ok &&
                (entry.problems ?? []).some((problem) => /No side-store bundles found/u.test(problem))),
    ).length;
    const sideStoresPassed = sideStoreEntries.filter((entry) => entry.ok).length;
    const sideStoresFailed = sideStoreEntries.length - sideStoresPassed - noBundle;
    return {
        sqlite: count(report.sqlite),
        sideStores: {
            checked: sideStoresPassed + sideStoresFailed,
            passed: sideStoresPassed,
            failed: sideStoresFailed,
            noBundle,
        },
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
    if (
        !status ||
        typeof status !== 'object' ||
        Array.isArray(status) ||
        status.format !== STATUS_FORMAT ||
        status.version !== STATUS_VERSION
    ) {
        process.stdout.write('FAIL status: unrecognised verification status format.\n');
        return 1;
    }
    const finishedMs =
        typeof status.finishedAt === 'string' ? Date.parse(status.finishedAt) : Number.NaN;
    if (Number.isNaN(finishedMs)) {
        process.stdout.write('FAIL status: verification status has no valid finishedAt.\n');
        return 1;
    }
    // A future finishedAt would read as a negative age and pass the
    // freshness check forever; it means a wrong clock or a forged /
    // corrupted status, and fails closed.
    if (finishedMs > Date.now()) {
        process.stdout.write(
            `FAIL status: last verification finishedAt ${status.finishedAt} is in the future; ` +
                'the clock or status file cannot be trusted.\n',
        );
        return 1;
    }
    const ageHours = (Date.now() - finishedMs) / 3600000;
    if (status.ok !== true) {
        process.stdout.write(
            `FAIL status: last verification FAILED at ${status.finishedAt}. See ${settings.statusFile}.\n`,
        );
        return 1;
    }
    // Internal consistency: an ok status that also records a stale
    // backup, a non-zero child exit, or an impossible start time is
    // forged, corrupted, or written by a broken run — fail closed
    // rather than trusting the ok flag alone. Missing fields fail
    // the same way (the writer always records all three).
    const startedMs =
        typeof status.startedAt === 'string' ? Date.parse(status.startedAt) : Number.NaN;
    if (Number.isNaN(startedMs) || startedMs > finishedMs) {
        process.stdout.write(
            'FAIL status: verification status startedAt is missing, invalid, or after finishedAt; ' +
                'the status is inconsistent and cannot be trusted.\n',
        );
        return 1;
    }
    if (status.stale !== false) {
        process.stdout.write(
            'FAIL status: verification status claims ok but records a stale backup; ' +
                'the status is inconsistent and cannot be trusted.\n',
        );
        return 1;
    }
    if (status.verificationExitCode !== 0) {
        process.stdout.write(
            'FAIL status: verification status claims ok but records a non-zero verification ' +
                'exit code; the status is inconsistent and cannot be trusted.\n',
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
        if (age.futureDated) {
            stale = true;
            problems.push(
                'Newest SQLite backup is future-dated; the clock or backup timestamps ' +
                    'cannot be trusted, so freshness cannot be established.',
            );
        } else if (settings.maxBackupAgeHours !== null) {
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
            // N9 disclosures (short form; full text in the
            // verify-backups report). A passing scheduled check is
            // same-machine software evidence only.
            disclosures: [
                'physical-two-device-drill-not-performed',
                'non-destructive-no-retention-deletion',
                'restore-never-enables-15c-export',
                'side-stores-no-single-writer-cas',
            ],
            // Deliberately no embedded verification report: the
            // status file is counts/timestamps/problem summaries
            // only (see header). Re-run verify-backups for detail.
        };
        await writeAtomically(settings.statusFile, JSON.stringify(status, null, 2) + '\n');
        const sideStoreSummary =
            status.summary?.sideStores?.noBundle > 0 && status.summary.sideStores.checked === 0
                ? 'no side-store bundle yet (legacy directory, not a failed bundle)'
                : `${status.summary?.sideStores?.passed ?? 0}/${status.summary?.sideStores?.checked ?? 0} side-store bundles`;
        process.stdout.write(
            ok
                ? `PASS scheduled verification: ${status.summary.sqlite.passed}/${status.summary.sqlite.checked} SQLite, ${sideStoreSummary}, ` +
                      `${status.summary.drills.passed}/${status.summary.drills.checked} drills; status written to ${settings.statusFile}.\n`
                : `FAIL scheduled verification: ${problems.join(' ')} Status written to ${settings.statusFile}.\n`,
        );
        return ok ? 0 : 1;
    } finally {
        await releaseLock(lockPath, lock.token);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

export { main };
