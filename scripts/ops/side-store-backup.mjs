#!/usr/bin/env node
/**
 * Operator CLI for the five server side stores (workforce runtime,
 * paper portfolios, investment committee, durable automation,
 * research watchlist) — AUDIT-01 A01-C06-03.
 *
 * The dashboard server creates a verified side-store bundle beside
 * every online SQLite backup (POST /api/v1/database/backup) and a
 * pre-restore bundle before every workspace restore. Restore is
 * offline-only by design: the paper and watchlist stores cache
 * state in memory, so restoring files under a running server
 * would be overwritten by the next mutation. This CLI therefore
 * requires an explicit --confirm-server-stopped for restore, and
 * the restore itself verifies the bundle whole, snapshots the
 * current stores first, and rolls back on any failure (see
 * scripts/dashboard/side-store-backup.mjs).
 *
 * Usage:
 *   node scripts/ops/side-store-backup.mjs create [--database-path <path>] [--backups-dir <dir>]
 *   node scripts/ops/side-store-backup.mjs list [--database-path <path>] [--backups-dir <dir>]
 *   node scripts/ops/side-store-backup.mjs verify <bundle-id> [--database-path <path>] [--backups-dir <dir>]
 *   node scripts/ops/side-store-backup.mjs restore <bundle-id> --confirm-server-stopped
 *        [--database-path <path>] [--backups-dir <dir>]
 *
 * Store paths resolve exactly as the server resolves them: the
 * PFO_WORKFORCE_STORE_PATH / PFO_COMMITTEE_STORE_PATH /
 * PFO_AUTOMATION_STORE_PATH / PFO_RESEARCH_WATCHLIST_PATH /
 * PFO_PAPER_PORTFOLIO_STATE_PATH environment overrides (absolute),
 * otherwise beside the workspace database (paper portfolios beside
 * the backtesting artifacts). The backups directory defaults to
 * `<database path>.backups`, where the online SQLite backups live.
 * Output is JSON. Exit codes: 0 ok; 1 verification/restore
 * failure; 2 usage error. Nothing is ever deleted or rotated.
 */

import { dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import {
    SIDE_STORE_BACKUP_ID_PATTERN,
    SideStoreBackupError,
    createSideStoreBackup,
    listSideStoreBackups,
    restoreSideStoreBackup,
    verifySideStoreBackup,
} from '../dashboard/side-store-backup.mjs';
import { resolveDatabasePath } from '../dashboard/workspace-database.mjs';

const ENV_OVERRIDES = {
    workforceRuntime: 'PFO_WORKFORCE_STORE_PATH',
    paperPortfolios: 'PFO_PAPER_PORTFOLIO_STATE_PATH',
    investmentCommittee: 'PFO_COMMITTEE_STORE_PATH',
    durableAutomation: 'PFO_AUTOMATION_STORE_PATH',
    researchWatchlist: 'PFO_RESEARCH_WATCHLIST_PATH',
};
const DEFAULT_FILE_NAMES = {
    workforceRuntime: 'workforce-runtime.json',
    investmentCommittee: 'investment-committee.json',
    durableAutomation: 'durable-automation.json',
    researchWatchlist: 'research-watchlist.json',
};

function usageError(message) {
    const error = new Error(message);
    error.usage = true;
    return error;
}

export function parseSideStoreArgs(argv) {
    const [command, ...rest] = argv;
    if (!['create', 'list', 'verify', 'restore'].includes(command)) {
        throw usageError('Usage: side-store-backup.mjs <create|list|verify|restore> [bundle-id] [--confirm-server-stopped] [--database-path <path>] [--backups-dir <dir>]');
    }
    const args = {
        command,
        bundleId: null,
        confirmServerStopped: false,
        databasePath: null,
        backupsDir: null,
    };
    for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        const takeValue = (name) => {
            const value = rest[i + 1];
            if (value === undefined || value.startsWith('--')) throw usageError(`${name} requires a value.`);
            i += 1;
            return value;
        };
        if (arg === '--confirm-server-stopped') args.confirmServerStopped = true;
        else if (arg === '--database-path') args.databasePath = takeValue(arg);
        else if (arg === '--backups-dir') args.backupsDir = takeValue(arg);
        else if (arg.startsWith('--')) throw usageError(`Unknown argument: ${arg}`);
        else if (args.bundleId === null) args.bundleId = arg;
        else throw usageError(`Unexpected argument: ${arg}`);
    }
    if ((command === 'verify' || command === 'restore') && args.bundleId === null) {
        throw usageError(`${command} requires a bundle id (see the list command).`);
    }
    if ((command === 'create' || command === 'list') && args.bundleId !== null) {
        throw usageError(`${command} does not take a bundle id.`);
    }
    if (args.bundleId !== null && !SIDE_STORE_BACKUP_ID_PATTERN.test(args.bundleId)) {
        throw usageError(`Bundle id '${args.bundleId}' is not a side-store bundle id; refusing to resolve it as a path.`);
    }
    if (command === 'restore' && !args.confirmServerStopped) {
        throw usageError(
            'Restore is offline-only: stop the dashboard server first, then re-run with '
            + '--confirm-server-stopped. Restoring under a running server would be overwritten '
            + 'by its in-memory store caches.',
        );
    }
    return args;
}

/**
 * Resolve the five store paths the way startDashboardServer does.
 * Paper portfolios default beside the backtesting artifacts; when
 * the backtesting build is unavailable and no override is set,
 * that store resolves to null (recorded not-configured in the
 * bundle, and a bundle carrying it refuses to restore) rather
 * than guessing a location.
 */
export async function resolveSideStorePaths({ env = process.env, databasePath } = {}) {
    const paths = {};
    for (const [id, envName] of Object.entries(ENV_OVERRIDES)) {
        const configured = env[envName];
        if (typeof configured === 'string' && configured.trim() !== '') {
            if (!isAbsolute(configured.trim())) {
                throw new SideStoreBackupError(`${envName} must be an absolute path.`);
            }
            paths[id] = configured.trim();
        }
    }
    for (const [id, fileName] of Object.entries(DEFAULT_FILE_NAMES)) {
        paths[id] ??= join(dirname(databasePath), fileName);
    }
    if (!paths.paperPortfolios) {
        try {
            const { resolveBacktestStoragePaths } = await import('../../packages/backtesting/dist/index.js');
            const storagePaths = resolveBacktestStoragePaths();
            paths.paperPortfolios = join(dirname(storagePaths.artifactDirectory), 'paper-portfolios.json');
        } catch {
            paths.paperPortfolios = null;
        }
    }
    return paths;
}

export async function runSideStoreBackupCli(argv, { env = process.env, output = process.stdout } = {}) {
    const args = parseSideStoreArgs(argv);
    const databasePath = args.databasePath ? resolve(args.databasePath) : resolveDatabasePath(env);
    const backupDirectory = args.backupsDir ? resolve(args.backupsDir) : `${databasePath}.backups`;
    const storePaths = await resolveSideStorePaths({ env, databasePath });
    let result;
    if (args.command === 'create') {
        result = { sideStoreBackup: createSideStoreBackup({ storePaths, backupDirectory }) };
    } else if (args.command === 'list') {
        result = listSideStoreBackups(backupDirectory);
    } else if (args.command === 'verify') {
        const manifest = verifySideStoreBackup(join(backupDirectory, args.bundleId));
        result = {
            verified: true,
            id: manifest.id,
            kind: manifest.kind,
            createdAt: manifest.createdAt,
            stores: manifest.stores.map((store) => ({ id: store.id, status: store.status })),
        };
    } else {
        result = restoreSideStoreBackup({
            bundleDirectory: join(backupDirectory, args.bundleId),
            storePaths,
            backupDirectory,
        });
    }
    output.write(`${JSON.stringify(result, null, 2)}\n`);
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        await runSideStoreBackupCli(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = error?.usage ? 2 : 1;
    }
}
