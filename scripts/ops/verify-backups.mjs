#!/usr/bin/env node
/**
 * Verify PFO OS backups and run restore drills — without touching live data.
 *
 * Two backup kinds:
 * - SQLite workspace backups (`pfo-os-sqlite-*.sqlite` under
 *   `<database path>.backups`, created by "Create verified SQLite file
 *   backup"): verification opens the file read-only, runs SQLite
 *   `quick_check`, and checks schema version, currency and payload
 *   shape. A drill copies the backup into an isolated temp directory,
 *   opens it as a live `WorkspaceDatabase` (migrations + full payload
 *   validation), and runs the integrity check there.
 * - Managed backtesting backups (`backup-<ts>-<uuid>` under the
 *   managed-backups directory): verification checks the manifest
 *   (format, supported version 1..3, timestamps) and re-computes the
 *   SHA-256 of the catalog and of every digest-listed file. A drill
 *   restores the bundle into isolated temp storage with the library's
 *   own `restoreBackup` and runs its integrity check.
 *
 * The live database, the live catalog and every backup file are never
 * modified; all drill work happens in temp directories that are
 * removed afterwards. Exit code is 0 only when every checked backup
 * verifies (and every requested drill passes); 1 when any check fails
 * or no backups are found; 2 for a usage error.
 *
 * Usage:
 *   node scripts/ops/verify-backups.mjs [--database-path <path.sqlite>]
 *     [--backups-dir <dir>] [--drill <latest|filename>]
 *     [--managed-backups-dir <dir>] [--managed-drill <latest|backupId>]
 *     [--json]
 */

import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const SQLITE_BACKUP_PATTERN = /^pfo-os-sqlite-.*\.sqlite$/u;
const MANAGED_BACKUP_PATTERN = /^backup-[0-9]{13}-[0-9a-f-]{36}$/u;
const MANAGED_BACKUP_FORMAT = 'PFO-BACKTEST-BACKUP';
const MANAGED_BACKUP_FORMAT_VERSION_MIN = 1;
const MANAGED_BACKUP_FORMAT_VERSION_CURRENT = 4;
// Workspace schema version verified for SQLite backups. Keep in step
// with SCHEMA_VERSION in scripts/dashboard/workspace-database.mjs
// (v15 added the three ledger collections: import templates, pending-review queue, reconciliation history;
//  v16 added the five Mission 9 collections: corporate actions, account links, correction proposals,
//  reconciliation findings, ledger import outcomes).
const EXPECTED_WORKSPACE_SCHEMA_VERSION = 16;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

function usageError(message) {
    return { usage: message };
}

function parseArgs(argv) {
    const args = {
        databasePath: null,
        backupsDir: null,
        drill: null,
        managedBackupsDir: null,
        managedDrill: null,
        json: false,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const value = argv[i + 1];
        const takeValue = (name) => {
            if (value === undefined || value.startsWith('--'))
                throw usageError(`${name} requires a value.`);
            i += 1;
            return value;
        };
        if (arg === '--database-path') args.databasePath = takeValue(arg);
        else if (arg === '--backups-dir') args.backupsDir = takeValue(arg);
        else if (arg === '--drill') args.drill = takeValue(arg);
        else if (arg === '--managed-backups-dir') args.managedBackupsDir = takeValue(arg);
        else if (arg === '--managed-drill') args.managedDrill = takeValue(arg);
        else if (arg === '--json') args.json = true;
        else if (arg === '--help' || arg === '-h') throw usageError('help');
        else throw usageError(`Unknown argument: ${arg}`);
    }
    return args;
}

function sha256File(path) {
    return readFile(path).then((bytes) => createHash('sha256').update(bytes).digest('hex'));
}

async function listFiles(directory, pattern) {
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
    return entries
        .filter((entry) => entry.isFile() && pattern.test(entry.name))
        .map((entry) => entry.name)
        .sort();
}

async function listDirectories(directory, pattern) {
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
    return entries
        .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
        .map((entry) => entry.name)
        .sort();
}

function checkDigestEntry(entry, label, problems) {
    if (entry === null || entry === undefined) return null;
    if (typeof entry !== 'object') {
        problems.push(`${label}: malformed manifest entry.`);
        return null;
    }
    // Two shapes exist in the bundle: artifact entries carry
    // `{ relativePath, digest, byteLength }`, while the findings-log
    // and import-outcome-reports entries carry
    // `{ file, sha256, byteLength }`. Both are digest-listed the same way.
    const file =
        typeof entry.file === 'string'
            ? entry.file
            : typeof entry.relativePath === 'string'
              ? entry.relativePath
              : null;
    const digest =
        typeof entry.sha256 === 'string'
            ? entry.sha256
            : typeof entry.digest === 'string'
              ? entry.digest
              : null;
    if (file === null) {
        problems.push(`${label}: malformed manifest entry (no file path).`);
        return null;
    }
    return { file, digest, byteLength: entry.byteLength };
}

/** Verify one digest-listed file inside a managed backup directory. */
async function verifyDigestFile(backupDirectory, entry, label, problems) {
    const checked = checkDigestEntry(entry, label, problems);
    if (!checked) return;
    const path = join(backupDirectory, checked.file);
    let bytes;
    try {
        bytes = await readFile(path);
    } catch {
        problems.push(`${label}: listed file ${checked.file} is missing.`);
        return;
    }
    if (typeof checked.byteLength === 'number' && bytes.byteLength !== checked.byteLength) {
        problems.push(
            `${label}: ${checked.file} is ${bytes.byteLength} bytes, manifest says ${checked.byteLength}.`,
        );
    }
    if (typeof checked.digest === 'string') {
        const actual = createHash('sha256').update(bytes).digest('hex');
        if (actual !== checked.digest)
            problems.push(`${label}: ${checked.file} digest does not match the manifest.`);
    }
}

async function verifyManagedBackup(backupDirectory, id) {
    const problems = [];
    let manifest;
    try {
        const manifestPath = join(backupDirectory, 'manifest.json');
        const details = await stat(manifestPath);
        if (!details.isFile() || details.size > MAX_MANIFEST_BYTES)
            throw new Error('manifest is missing or oversized');
        manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch {
        return { id, ok: false, problems: ['Manifest is missing, unreadable or oversized.'] };
    }
    if (manifest.format !== MANAGED_BACKUP_FORMAT)
        problems.push(
            `Manifest format is ${String(manifest.format)}, expected ${MANAGED_BACKUP_FORMAT}.`,
        );
    if (
        !Number.isInteger(manifest.formatVersion) ||
        manifest.formatVersion < MANAGED_BACKUP_FORMAT_VERSION_MIN ||
        manifest.formatVersion > MANAGED_BACKUP_FORMAT_VERSION_CURRENT
    ) {
        problems.push(
            `Manifest formatVersion ${String(manifest.formatVersion)} is outside the supported range ${MANAGED_BACKUP_FORMAT_VERSION_MIN}..${MANAGED_BACKUP_FORMAT_VERSION_CURRENT}.`,
        );
    }
    if (typeof manifest.createdAt !== 'string')
        problems.push('Manifest has no createdAt timestamp.');
    if (!Array.isArray(manifest.datasetVersions))
        problems.push('Manifest has no datasetVersions list.');
    if (!Array.isArray(manifest.artifacts)) problems.push('Manifest has no artifacts list.');
    if (typeof manifest.catalogFile === 'string' && typeof manifest.catalogSha256 === 'string') {
        try {
            const digest = await sha256File(join(backupDirectory, manifest.catalogFile));
            if (digest !== manifest.catalogSha256)
                problems.push('Catalog digest does not match the manifest.');
        } catch {
            problems.push(`Catalog file ${manifest.catalogFile} is missing.`);
        }
    }
    if (Array.isArray(manifest.artifacts)) {
        // Artifact paths are relative to the bundle's artifacts/
        // subdirectory; the findings log and outcome reports live at
        // the bundle root under their manifest `file` names.
        for (const entry of manifest.artifacts) {
            await verifyDigestFile(join(backupDirectory, 'artifacts'), entry, 'Artifact', problems);
        }
    }
    await verifyDigestFile(backupDirectory, manifest.findingsLog ?? null, 'Findings log', problems);
    await verifyDigestFile(
        backupDirectory,
        manifest.importOutcomeReports ?? null,
        'Import outcome reports',
        problems,
    );
    await verifyDigestFile(
        backupDirectory,
        manifest.accountConnections ?? null,
        'Account connections',
        problems,
    );
    await verifyDigestFile(
        backupDirectory,
        manifest.accountSyncHistory ?? null,
        'Account sync history',
        problems,
    );
    return {
        id,
        ok: problems.length === 0,
        problems,
        formatVersion: manifest.formatVersion,
        createdAt: manifest.createdAt,
        datasetVersions: Array.isArray(manifest.datasetVersions)
            ? manifest.datasetVersions.length
            : 0,
        artifacts: Array.isArray(manifest.artifacts) ? manifest.artifacts.length : 0,
    };
}

async function drillManagedBackup(backupDirectory, id) {
    const { BacktestDatasetWorkspace } = await import('../../packages/backtesting/dist/index.js');
    const scratch = await mkdtemp(join(tmpdir(), 'pfo-managed-drill-'));
    try {
        const catalogPath = join(scratch, 'catalog', 'catalog.sqlite');
        const artifactDirectory = join(scratch, 'artifacts');
        // The drill restores account-integration documents into the same
        // isolated scratch tree, never the operator's real account
        // directory: without an explicit override the resolver would
        // default to the application data root.
        const accountIntegrationDirectory = join(scratch, 'account-integration');
        const restored = await BacktestDatasetWorkspace.restoreBackup(backupDirectory, {
            env: {
                ...process.env,
                PFO_BACKTEST_CATALOG_PATH: catalogPath,
                PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory,
                PFO_ACCOUNT_INTEGRATION_DIRECTORY: accountIntegrationDirectory,
            },
        });
        try {
            const integrity = await restored.checkIntegrity();
            const datasets = restored.listDatasets();
            if (!integrity.ok)
                return {
                    id,
                    ok: false,
                    problems: ['Restored candidate failed its integrity check.'],
                };
            return {
                id,
                ok: true,
                datasetCount: datasets.length,
                accountIntegrationPresent: integrity.accountIntegration.present,
                accountConnectionCount: integrity.accountIntegration.connectionCount,
                accountSyncRunCount: integrity.accountIntegration.runCount,
            };
        } finally {
            restored.close();
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

/** Read-only structural verification of one SQLite workspace backup file. */
/** Verify one singleton record table when present; absence is not a failure. */
function verifySingletonRecord(database, table, problems, isValid) {
    const exists = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
    if (!exists) return { present: false, parsed: null };
    const row = database.prepare(`SELECT payload_json FROM ${table} WHERE singleton = 1`).get();
    if (!row) return { present: false, parsed: null };
    let parsed;
    try {
        parsed = JSON.parse(row.payload_json);
    } catch {
        problems.push(`Backup ${table} record is unreadable.`);
        return { present: true, parsed: null };
    }
    if (!isValid(parsed)) problems.push(`Backup ${table} record has an unsupported format.`);
    return { present: true, parsed };
}

async function verifySqliteBackup(filePath, filename) {
    const problems = [];
    let database;
    try {
        database = new DatabaseSync(filePath, { readOnly: true });
        const messages = database
            .prepare('PRAGMA quick_check')
            .all()
            .map((row) => String(row.quick_check));
        if (messages.length !== 1 || messages[0] !== 'ok')
            problems.push(`SQLite quick_check failed: ${messages.join('; ')}`);
        const row = database
            .prepare(
                'SELECT schema_version, currency, payload_json, updated_at FROM workspace_snapshot WHERE singleton = 1',
            )
            .get();
        if (!row) problems.push('Backup contains no workspace snapshot.');
        else {
            if (row.schema_version !== EXPECTED_WORKSPACE_SCHEMA_VERSION)
                problems.push(`Schema version is ${row.schema_version}, expected ${EXPECTED_WORKSPACE_SCHEMA_VERSION}.`);
            if (row.currency !== 'INR') problems.push(`Currency is ${row.currency}, expected INR.`);
            let payload;
            try {
                payload = JSON.parse(row.payload_json);
            } catch {
                payload = null;
            }
            if (!payload || payload.schemaVersion !== EXPECTED_WORKSPACE_SCHEMA_VERSION || !Array.isArray(payload.records)) {
                problems.push(`Workspace payload does not parse as a schema-v${EXPECTED_WORKSPACE_SCHEMA_VERSION} snapshot.`);
            } else {
                // Mission 9 sequence 8: verification is per record, not
                // shape-only. The same validator restore uses runs over
                // every collection, so a corrupted record anywhere
                // fails verification with its location named.
                const { validateBackupPayload } = await import('../../apps/dashboard/backup.js');
                try {
                    validateBackupPayload(payload, 'INR');
                } catch (error) {
                    problems.push(`Workspace payload failed per-record validation: ${error instanceof Error ? error.message : String(error)}`);
                }
                const recordIds = new Set();
                for (const record of payload.records) {
                    if (!record || typeof record.id !== 'string' || !record.id.trim() || recordIds.has(record.id)) {
                        problems.push('Workspace payload financial records do not have unique, non-empty identifiers.');
                        break;
                    }
                    recordIds.add(record.id);
                }
            }
            // The canonical family-wealth and account-links records
            // travel in the same file: a present-but-unreadable record
            // fails verification instead of surfacing at restore time.
            const familyWealth = verifySingletonRecord(database, 'family_wealth_record', problems, (parsed) =>
                parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                && parsed.format === 'pfo-family-wealth-record-v1' && parsed.version === 1
                && Array.isArray(parsed.members) && Array.isArray(parsed.accounts));
            const accountLinks = verifySingletonRecord(database, 'account_links_record', problems, (parsed) =>
                Array.isArray(parsed));
            const { workspaceCollectionCounts } = await import('../dashboard/workspace-database.mjs');
            return {
                filename,
                ok: problems.length === 0,
                problems,
                bytes: (await stat(filePath)).size,
                updatedAt: row.updated_at ?? null,
                schemaVersion: row.schema_version,
                recordCount:
                    payload && Array.isArray(payload.records) ? payload.records.length : null,
                collectionCounts: payload ? workspaceCollectionCounts(payload) : null,
                familyWealthPresent: familyWealth.present,
                familyLiabilityCount: familyWealth.present && Array.isArray(familyWealth.parsed?.liabilities)
                    ? familyWealth.parsed.liabilities.length : null,
                accountLinksPresent: accountLinks.present,
                accountLinkCount: accountLinks.present ? accountLinks.parsed.length : null,
            };
        }
    } catch (error) {
        problems.push(
            `Backup could not be opened read-only: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
        try {
            database?.close();
        } catch {
            /* already closed */
        }
    }
    return { filename, ok: false, problems };
}

/**
 * Restore drill for one SQLite backup: copy it into an isolated temp
 * directory, open it as a live WorkspaceDatabase (migrations + full
 * payload validation), and run the integrity check there. The source
 * file and the live database are never touched.
 */
async function drillSqliteBackup(filePath, filename, WorkspaceDatabase) {
    const scratch = await mkdtemp(join(tmpdir(), 'pfo-sqlite-drill-'));
    try {
        const copyPath = join(scratch, filename);
        await copyFile(filePath, copyPath);
        const database = new WorkspaceDatabase(copyPath);
        try {
            const integrity = database.checkIntegrity();
            if (!integrity.ok)
                return {
                    filename,
                    ok: false,
                    problems: [
                        `Restored workspace failed its integrity check: ${integrity.messages.join('; ')}`,
                    ],
                };
            const workspace = database.getWorkspace();
            if (!workspace)
                return {
                    filename,
                    ok: false,
                    problems: ['Restored workspace contains no snapshot.'],
                };
            const status = database.getStatus();
            const { workspaceCollectionCounts } = await import('../dashboard/workspace-database.mjs');
            const familyWealth = database.getFamilyWealth();
            const accountLinks = database.getAccountLinks();
            return {
                filename,
                ok: true,
                schemaVersion: status.schemaVersion,
                recordCount: workspace.payload.records.length,
                investmentTransactionCount: workspace.payload.investmentTransactions.length,
                ledgerImportTemplateCount: workspace.payload.ledgerImportTemplates.length,
                ledgerPendingReviewItemCount: workspace.payload.ledgerPendingReviewQueue.length,
                ledgerReconciliationHistoryEntryCount: workspace.payload.ledgerReconciliationHistory.length,
                collectionCounts: workspaceCollectionCounts(workspace.payload),
                familyWealthPresent: Boolean(familyWealth),
                familyLiabilityCount: familyWealth && Array.isArray(familyWealth.record.liabilities)
                    ? familyWealth.record.liabilities.length : null,
                accountLinksPresent: Boolean(accountLinks),
                accountLinkCount: accountLinks ? accountLinks.accountLinks.length : null,
            };
        } finally {
            database.close();
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    } catch (error) {
        if (error?.usage === 'help') {
            process.stdout.write(
                'Verify PFO OS backups and run restore drills.\n\nUsage:\n  node scripts/ops/verify-backups.mjs [--database-path <path.sqlite>]\n    [--backups-dir <dir>] [--drill <latest|filename>]\n    [--managed-backups-dir <dir>] [--managed-drill <latest|backupId>]\n    [--json]\n',
            );
            return 0;
        }
        process.stderr.write(`Usage error: ${error?.usage ?? error}\n`);
        return 2;
    }

    const { resolveDatabasePath, WorkspaceDatabase } =
        await import('../dashboard/workspace-database.mjs');
    const databasePath = args.databasePath ? resolve(args.databasePath) : resolveDatabasePath();
    const backupsDir = args.backupsDir ? resolve(args.backupsDir) : databasePath + '.backups';
    const report = { sqlite: [], managed: [], drills: [] };
    let failed = false;

    const sqliteFiles = await listFiles(backupsDir, SQLITE_BACKUP_PATTERN);
    if (sqliteFiles.length === 0) {
        report.sqlite.push({ ok: false, problems: [`No SQLite backups found in ${backupsDir}.`] });
        failed = true;
    }
    for (const filename of sqliteFiles) {
        const result = await verifySqliteBackup(join(backupsDir, filename), filename);
        report.sqlite.push(result);
        if (!result.ok) failed = true;
    }
    if (args.drill) {
        const target = args.drill === 'latest' ? sqliteFiles[sqliteFiles.length - 1] : args.drill;
        if (!target || !sqliteFiles.includes(target)) {
            report.drills.push({
                kind: 'sqlite',
                ok: false,
                problems: [`Drill target ${args.drill} was not found among verified backups.`],
            });
            failed = true;
        } else {
            const result = await drillSqliteBackup(
                join(backupsDir, target),
                target,
                WorkspaceDatabase,
            );
            report.drills.push({ kind: 'sqlite', ...result });
            if (!result.ok) failed = true;
        }
    }

    if (args.managedBackupsDir) {
        const managedDir = resolve(args.managedBackupsDir);
        const ids = await listDirectories(managedDir, MANAGED_BACKUP_PATTERN);
        if (ids.length === 0) {
            report.managed.push({
                ok: false,
                problems: [`No managed backtesting backups found in ${managedDir}.`],
            });
            failed = true;
        }
        const verified = new Map();
        for (const id of ids) {
            const result = await verifyManagedBackup(join(managedDir, id), id);
            verified.set(id, result);
            report.managed.push(result);
            if (!result.ok) failed = true;
        }
        if (args.managedDrill) {
            const target = args.managedDrill === 'latest' ? ids[ids.length - 1] : args.managedDrill;
            if (!target || !ids.includes(target)) {
                report.drills.push({
                    kind: 'managed',
                    ok: false,
                    problems: [
                        `Drill target ${args.managedDrill} was not found among managed backups.`,
                    ],
                });
                failed = true;
            } else if (!verified.get(target)?.ok) {
                report.drills.push({
                    kind: 'managed',
                    id: target,
                    ok: false,
                    problems: ['Drill refused: the backup failed manifest verification.'],
                });
                failed = true;
            } else {
                try {
                    const result = await drillManagedBackup(join(managedDir, target), target);
                    report.drills.push({ kind: 'managed', ...result });
                    if (!result.ok) failed = true;
                } catch (error) {
                    report.drills.push({
                        kind: 'managed',
                        id: target,
                        ok: false,
                        problems: [
                            `Restore drill failed: ${error instanceof Error ? error.message : String(error)}`,
                        ],
                    });
                    failed = true;
                }
            }
        }
    } else if (args.managedDrill) {
        process.stderr.write('Usage error: --managed-drill requires --managed-backups-dir.\n');
        return 2;
    }

    if (args.json) {
        process.stdout.write(JSON.stringify({ ok: !failed, ...report }, null, 2) + '\n');
    } else {
        const lines = [];
        for (const result of report.sqlite) {
            lines.push(
                result.ok
                    ? `PASS sqlite ${result.filename} (${result.bytes} bytes, schema v${result.schemaVersion}, updated ${result.updatedAt}, ${result.recordCount} records)`
                    : `FAIL sqlite ${result.filename}: ${result.problems.join(' ')}`,
            );
        }
        for (const result of report.managed) {
            lines.push(
                result.ok
                    ? `PASS managed ${result.id} (format v${result.formatVersion}, created ${result.createdAt}, ${result.datasetVersions} datasets, ${result.artifacts} artifacts)`
                    : `FAIL managed ${result.id}: ${result.problems.join(' ')}`,
            );
        }
        for (const result of report.drills) {
            if (result.kind === 'sqlite') {
                lines.push(
                    result.ok
                        ? `PASS drill sqlite ${result.filename}: restored in isolation, integrity ok, schema v${result.schemaVersion}, ${result.recordCount} records, ${result.investmentTransactionCount} investment transactions, ${result.ledgerImportTemplateCount} import templates, ${result.ledgerPendingReviewItemCount} pending-review items, ${result.ledgerReconciliationHistoryEntryCount} reconciliation-history entries`
                        : `FAIL drill sqlite ${result.filename ?? ''}: ${result.problems.join(' ')}`,
                );
            } else {
                lines.push(
                    result.ok
                        ? `PASS drill managed ${result.id}: restored in isolation, integrity ok, ${result.datasetCount} datasets${result.accountIntegrationPresent ? `, account docs: ${result.accountConnectionCount} connections, ${result.accountSyncRunCount} sync runs` : ', no account docs'}`
                        : `FAIL drill managed ${result.id ?? ''}: ${result.problems.join(' ')}`,
                );
            }
        }
        lines.push(
            failed
                ? 'RESULT: FAILED — see failures above.'
                : 'RESULT: OK — every checked backup verifies.',
        );
        process.stdout.write(lines.join('\n') + '\n');
    }
    return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

export { main, parseArgs };
