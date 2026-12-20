#!/usr/bin/env node
/**
 * Future-schema rollback drill (gap wave T).
 *
 * Proves, in an isolated temp directory and without touching live
 * data, the downgrade story for a workspace written by a newer build:
 *  1. a schema-v16 workspace is saved and backed up (the rollback
 *     artifact an operator keeps before upgrading);
 *  2. a copy is rewritten as a future schema (v17 table CHECK +
 *     payload) — this build must refuse to open it, by name, and must
 *     not modify the file;
 *  3. a v17 restore candidate must be refused by
 *     validateRestoreCandidate before anything is applied;
 *  4. rollback = reopen the v16 backup copy: integrity ok and the
 *     payload is byte-identical to what was saved.
 *
 * There is deliberately no in-place downgrade: a future schema may
 * carry collections this build cannot interpret, so the only safe
 * rollback is the pre-upgrade verified backup. Exit 0 only when
 * every step passes.
 *
 * Usage:
 *   node scripts/ops/future-schema-rollback-drill.mjs [--json]
 *     [--status-file <path>]
 *   node scripts/ops/future-schema-rollback-drill.mjs --check-status
 *     --status-file <path> [--max-status-age-hours 2160]
 *
 * --status-file atomically records the drill result (counts, step
 * names/outcomes, timestamps — no household data) so the monitoring
 * endpoint and schedulers can alert when the drill has failed or
 * has not run recently, instead of the drill being a manual ritual
 * nobody can prove happened. --check-status exits 0 only when the
 * last recorded drill passed and is fresh; a future-dated or
 * malformed status fails closed. Exit codes: 0 ok, 1 drill/status
 * failure, 2 usage error.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
    copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import {
    validateRestoreCandidate,
    WORKSPACE_COLLECTION_KEYS,
    WorkspaceDatabase,
} from '../dashboard/workspace-database.mjs';

export const CURRENT_SCHEMA_VERSION = 16;
export const FUTURE_SCHEMA_VERSION = CURRENT_SCHEMA_VERSION + 1;
export const DRILL_STATUS_FORMAT = 'PFO-ROLLBACK-DRILL-STATUS';
export const DRILL_STATUS_VERSION = 1;

/** Machine-readable drill status; step detail text is not recorded. */
export function buildDrillStatus(result, { finishedAt = new Date() } = {}) {
    return {
        format: DRILL_STATUS_FORMAT,
        version: DRILL_STATUS_VERSION,
        finishedAt: finishedAt.toISOString(),
        ok: result.ok === true,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        futureSchemaVersion: FUTURE_SCHEMA_VERSION,
        steps: result.steps.map((step) => ({ name: step.name, ok: step.ok === true })),
    };
}

/** Atomic status write (temp + rename in the same directory). */
export function writeDrillStatus(statusFile, status) {
    const target = resolve(statusFile);
    mkdirSync(dirname(target), { recursive: true });
    const temp = join(
        dirname(target),
        `.pfo-rollback-drill-status-${process.pid}-${randomBytes(6).toString('hex')}.tmp`,
    );
    writeFileSync(temp, JSON.stringify(status, null, 2) + '\n');
    renameSync(temp, target);
    return target;
}

/**
 * Scheduler monitor mode: 0 only when the last recorded drill passed
 * and is within maxAgeHours. Missing/malformed/future-dated status
 * fails closed (1), mirroring scheduled-backup-verification.
 */
export function checkDrillStatus(statusFile, maxAgeHours, { now = () => Date.now() } = {}) {
    let status;
    try {
        status = JSON.parse(readFileSync(resolve(statusFile), 'utf8'));
    } catch {
        return { code: 1, message: 'FAIL status: no readable rollback drill status; run the drill with --status-file.' };
    }
    if (!status || typeof status !== 'object' || Array.isArray(status)
        || status.format !== DRILL_STATUS_FORMAT || status.version !== DRILL_STATUS_VERSION
        || !Array.isArray(status.steps)) {
        return { code: 1, message: 'FAIL status: unrecognised rollback drill status format.' };
    }
    const finishedMs = typeof status.finishedAt === 'string'
        ? Date.parse(status.finishedAt) : Number.NaN;
    if (!Number.isFinite(finishedMs)) {
        return { code: 1, message: 'FAIL status: rollback drill status has no valid finishedAt.' };
    }
    if (finishedMs > now() + 5 * 60 * 1000) {
        return { code: 1, message: 'FAIL status: rollback drill finishedAt is in the future; the clock or status file cannot be trusted.' };
    }
    const failed = status.steps.filter((step) => !step || step.ok !== true);
    if (status.ok !== true || failed.length > 0) {
        return { code: 1, message: `FAIL status: last rollback drill FAILED at ${status.finishedAt}.` };
    }
    const ageHours = (now() - finishedMs) / 3600000;
    if (ageHours > maxAgeHours) {
        return {
            code: 1,
            message: `FAIL status: last successful rollback drill is ${ageHours.toFixed(1)}h old (limit ${maxAgeHours}h); re-run before upgrading.`,
        };
    }
    return {
        code: 0,
        message: `PASS status: last rollback drill succeeded at ${status.finishedAt} (${ageHours.toFixed(1)}h ago).`,
    };
}

export function parseDrillArgs(argv) {
    const args = { json: false, statusFile: null, checkStatus: false, maxStatusAgeHours: 2160 };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const takeValue = (name) => {
            const value = argv[i + 1];
            if (value === undefined || value.startsWith('--')) {
                throw new Error(`${name} requires a value.`);
            }
            i += 1;
            return value;
        };
        if (arg === '--json') args.json = true;
        else if (arg === '--status-file') args.statusFile = takeValue(arg);
        else if (arg === '--check-status') args.checkStatus = true;
        else if (arg === '--max-status-age-hours') {
            const parsed = Number(takeValue(arg));
            if (!Number.isFinite(parsed) || parsed <= 0) {
                throw new Error('--max-status-age-hours must be a positive number.');
            }
            args.maxStatusAgeHours = parsed;
        } else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }
    if (args.checkStatus && !args.statusFile) {
        throw new Error('--check-status requires --status-file.');
    }
    return args;
}

function minimalV16Payload() {
    const payload = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        currency: 'INR',
        exportedAt: '2026-12-19T00:00:00.000Z',
    };
    for (const key of WORKSPACE_COLLECTION_KEYS) payload[key] = [];
    return payload;
}

function fileDigest(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Rewrite a database copy as if a future build had written it. */
function rewriteAsFutureSchema(path) {
    const database = new DatabaseSync(path);
    try {
        const row = database.prepare(
            'SELECT payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1').get();
        const payload = JSON.parse(row.payload_json);
        payload.schemaVersion = FUTURE_SCHEMA_VERSION;
        payload.futureCollection = [{ id: 'future-1' }];
        database.exec('BEGIN IMMEDIATE');
        database.exec('ALTER TABLE workspace_snapshot RENAME TO workspace_snapshot_v16');
        database.exec(`CREATE TABLE workspace_snapshot (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version = ${FUTURE_SCHEMA_VERSION}),
            currency TEXT NOT NULL CHECK (currency = 'INR'),
            payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
        database.prepare(
            'INSERT INTO workspace_snapshot (singleton, schema_version, currency, payload_json, updated_at) VALUES (1, ?, ?, ?, ?)')
            .run(FUTURE_SCHEMA_VERSION, 'INR', JSON.stringify(payload), row.updated_at);
        database.exec('DROP TABLE workspace_snapshot_v16');
        database.exec('COMMIT');
        return payload;
    } finally {
        database.close();
    }
}

export function runFutureSchemaRollbackDrill() {
    const steps = [];
    const check = (name, ok, detail) => steps.push({ name, ok, detail });
    const dir = mkdtempSync(join(tmpdir(), 'pfo-rollback-drill-'));
    try {
        const livePath = join(dir, 'workspace.sqlite');
        const backupPath = join(dir, 'workspace-v16-backup.sqlite');
        const futurePath = join(dir, 'workspace-v17.sqlite');
        const payload = minimalV16Payload();

        const database = new WorkspaceDatabase(livePath);
        database.saveWorkspace(payload, null);
        const savedPayload = database.getWorkspace().payload;
        check('save-v16-workspace', database.checkIntegrity().ok,
            'schema-v16 workspace saved and integrity ok');
        database.close();
        copyFileSync(livePath, backupPath);
        copyFileSync(livePath, futurePath);

        const futurePayload = rewriteAsFutureSchema(futurePath);
        const futureDigestBefore = fileDigest(futurePath);
        let refusal = null;
        try {
            const future = new WorkspaceDatabase(futurePath);
            future.close();
        } catch (error) {
            refusal = error instanceof Error ? error.message : String(error);
        }
        check('future-schema-open-refused',
            refusal !== null && refusal.includes(`schema version ${FUTURE_SCHEMA_VERSION}`)
                && refusal.includes('newer than this build'),
            refusal ?? 'future-schema database opened without refusal');
        check('future-schema-file-unmodified', fileDigest(futurePath) === futureDigestBefore,
            'refused open left the future-schema file byte-identical');

        const candidate = validateRestoreCandidate(futurePayload);
        check('future-restore-candidate-refused',
            candidate.ok === false && candidate.supported === false
                && candidate.failures.some((failure) => failure.includes('newer than this build')),
            candidate.failures.join(' '));

        const rolledBack = new WorkspaceDatabase(backupPath);
        try {
            const restored = rolledBack.getWorkspace().payload;
            check('rollback-backup-opens', rolledBack.checkIntegrity().ok,
                'pre-upgrade v16 backup reopens with integrity ok');
            check('rollback-payload-identical',
                JSON.stringify(restored) === JSON.stringify(savedPayload),
                'rolled-back payload is identical to the saved v16 payload');
        } finally {
            rolledBack.close();
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    return { ok: steps.every((step) => step.ok), steps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    let args;
    try {
        args = parseDrillArgs(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`Usage error: ${error.message}\n`);
        process.exit(2);
    }
    if (args.checkStatus) {
        const check = checkDrillStatus(args.statusFile, args.maxStatusAgeHours);
        process.stdout.write(check.message + '\n');
        process.exit(check.code);
    }
    const result = runFutureSchemaRollbackDrill();
    if (args.statusFile) {
        // Record failures too: a monitor must see the failed drill,
        // not keep reading the previous success.
        writeDrillStatus(args.statusFile, buildDrillStatus(result));
    }
    if (args.json) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else {
        for (const step of result.steps) {
            process.stdout.write(`${step.ok ? 'PASS' : 'FAIL'} ${step.name}: ${step.detail}\n`);
        }
        process.stdout.write((result.ok
            ? 'Future-schema rollback drill passed: refuse future, roll back to verified v16 backup.'
            : 'Future-schema rollback drill FAILED.') + '\n');
    }
    process.exit(result.ok ? 0 : 1);
}
