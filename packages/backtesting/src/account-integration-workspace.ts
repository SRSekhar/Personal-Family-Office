import { createHash } from 'node:crypto';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

import {
    appendAccountSyncRun,
    assertAccountSyncHistoryExtends,
    createAccountSyncHistory,
    parseAccountConnectionCollection,
    parseAccountSyncHistory,
    serializeAccountConnectionCollection,
    serializeAccountSyncHistory,
    type AccountConnectionCollection,
    type AccountSyncHistory,
    type AccountSyncRun,
} from '@pfo/accounts';

import { resolveBacktestRepositoryRoot } from './host-storage-paths.js';

/**
 * Durable home for account-integration configuration and sync history.
 *
 * Connections and sync runs are operational metadata, not financial
 * records: the financial records themselves (transactions, holdings)
 * live in the investment ledger and the family-office store, which
 * remain the single sources of truth. This workspace persists the two
 * JSON documents beside the family-office catalog, following the
 * import-outcome-reports pattern (`./storage.js`):
 *
 * - `account-connections.json` — the connection registry document.
 *   Saving replaces the whole validated document (connections are
 *   configuration: their state changes as sessions expire and renew).
 * - `account-sync-runs.json` — the append-only sync history. Saving
 *   can only extend the stored history, never drop or rewrite a run.
 *
 * Both files are written atomically (staging file + rename, owner-only
 * 0600) and strictly validated on load: a tampered document is
 * refused, never repaired or partially returned. There is no delete,
 * prune or expire operation for either document.
 *
 * Deliberately not a schema-v4 migration of the family-office store:
 * the store's `restoreBackup` requires an exact schema-version match,
 * so a migration would have made every existing v3 family-office
 * backup unrestorable without a re-export. These documents are
 * versioned JSON (schemaVersion 1 each) with their own digests, and
 * `exportDocuments()` exposes them for backup bundles to carry.
 */

export const ACCOUNT_CONNECTIONS_FILE = 'account-connections.json';
export const ACCOUNT_SYNC_RUNS_FILE = 'account-sync-runs.json';
export const ACCOUNT_INTEGRATION_DOCUMENTS_MAX_BYTES = 10 * 1024 * 1024;

export interface AccountIntegrationWorkspaceOptions {
    /** Absolute directory holding the two JSON documents, outside the repository. */
    readonly directory: string;
    readonly repositoryRoot?: string;
}

export interface AccountIntegrationIntegrity {
    readonly ok: boolean;
    readonly connections: 'absent' | 'ok' | 'corrupt';
    readonly syncHistory: 'absent' | 'ok' | 'corrupt';
}

function canonicalizePath(path: string): string {
    return resolve(path);
}

function isWithin(root: string, path: string): boolean {
    const normalizedRoot = root.endsWith(sep) ? root : root + sep;
    return path === root || path.startsWith(normalizedRoot);
}

function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

function secureFilePermissions(path: string): void {
    if (existsSync(path)) {
        chmodSync(path, 0o600);
    }
}

export class AccountIntegrationWorkspace {
    private readonly directory: string;
    private readonly connectionsPath: string;
    private readonly syncRunsPath: string;
    private closed = false;

    public constructor(options: AccountIntegrationWorkspaceOptions) {
        if (!isAbsolute(options.directory)) {
            throw new RangeError('Account integration directory must be an absolute path.');
        }
        const directory = canonicalizePath(options.directory);
        const repositoryRoot = canonicalizePath(
            options.repositoryRoot ?? resolveBacktestRepositoryRoot(),
        );
        if (isWithin(repositoryRoot, directory)) {
            throw new RangeError('Account integration directory must be outside the repository.');
        }
        mkdirSync(directory, { recursive: true });
        this.directory = directory;
        this.connectionsPath = join(directory, ACCOUNT_CONNECTIONS_FILE);
        this.syncRunsPath = join(directory, ACCOUNT_SYNC_RUNS_FILE);
    }

    public close(): void {
        this.closed = true;
    }

    public getDirectory(): string {
        return this.directory;
    }

    public saveConnections(collection: AccountConnectionCollection): void {
        this.assertOpen();
        const serialized = serializeAccountConnectionCollection(collection);
        this.writeDocument(this.connectionsPath, serialized);
    }

    public loadConnections(): AccountConnectionCollection | null {
        this.assertOpen();
        const text = this.readDocument(this.connectionsPath);
        if (text === null) {
            return null;
        }
        return parseAccountConnectionCollection(text);
    }

    public saveSyncHistory(history: AccountSyncHistory): void {
        this.assertOpen();
        const serialized = serializeAccountSyncHistory(history);
        const existing = this.loadSyncHistory();
        if (existing !== null) {
            assertAccountSyncHistoryExtends(existing, history);
        }
        this.writeDocument(this.syncRunsPath, serialized);
    }

    public loadSyncHistory(): AccountSyncHistory | null {
        this.assertOpen();
        const text = this.readDocument(this.syncRunsPath);
        if (text === null) {
            return null;
        }
        return parseAccountSyncHistory(text);
    }

    /** Append one run to the stored history, creating it when absent. */
    public appendSyncRun(run: AccountSyncRun): AccountSyncHistory {
        this.assertOpen();
        const existing = this.loadSyncHistory();
        const next =
            existing === null
                ? createAccountSyncHistory([run], new Date(run.startedAt))
                : appendAccountSyncRun(existing, run);
        this.saveSyncHistory(next);
        return next;
    }

    /** Documents with digests, for a backup bundle to carry. Null when a document has never been saved. */
    public exportDocuments(): {
        readonly connections: {
            readonly file: string;
            readonly sha256: string;
            readonly byteLength: number;
        } | null;
        readonly syncHistory: {
            readonly file: string;
            readonly sha256: string;
            readonly byteLength: number;
        } | null;
    } {
        this.assertOpen();
        const describe = (
            path: string,
            file: string,
        ): {
            readonly file: string;
            readonly sha256: string;
            readonly byteLength: number;
        } | null => {
            const text = this.readDocument(path);
            if (text === null) {
                return null;
            }
            return {
                file,
                sha256: sha256Hex(text),
                byteLength: Buffer.byteLength(text, 'utf8'),
            };
        };
        return {
            connections: describe(this.connectionsPath, ACCOUNT_CONNECTIONS_FILE),
            syncHistory: describe(this.syncRunsPath, ACCOUNT_SYNC_RUNS_FILE),
        };
    }

    /** Validate both stored documents. Never deletes or repairs anything. */
    public checkIntegrity(): AccountIntegrationIntegrity {
        this.assertOpen();
        const check = (
            path: string,
            parse: (text: string) => unknown,
        ): 'absent' | 'ok' | 'corrupt' => {
            const text = this.readDocument(path);
            if (text === null) {
                return 'absent';
            }
            try {
                parse(text);
                return 'ok';
            } catch {
                return 'corrupt';
            }
        };
        const connections = check(this.connectionsPath, parseAccountConnectionCollection);
        const syncHistory = check(this.syncRunsPath, parseAccountSyncHistory);
        return {
            ok: connections !== 'corrupt' && syncHistory !== 'corrupt',
            connections,
            syncHistory,
        };
    }

    private assertOpen(): void {
        if (this.closed) {
            throw new RangeError('Account integration workspace is closed.');
        }
    }

    private readDocument(path: string): string | null {
        try {
            return readFileSync(path, 'utf8');
        } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
                return null;
            }
            throw error;
        }
    }

    private writeDocument(path: string, serialized: string): void {
        const bytes = Buffer.from(serialized, 'utf8');
        if (bytes.byteLength > ACCOUNT_INTEGRATION_DOCUMENTS_MAX_BYTES) {
            throw new RangeError('Account integration document exceeds the 10 MiB size limit.');
        }
        const stagingPath = join(
            dirname(path),
            `.${basename(path)}.save-${String(Date.now())}-${String(process.pid)}`,
        );
        writeFileSync(stagingPath, bytes, { flag: 'wx', mode: 0o600 });
        try {
            const stat = statSync(stagingPath);
            if (stat.size !== bytes.byteLength) {
                throw new Error('Account integration staging write is incomplete.');
            }
            renameSync(stagingPath, path);
        } catch (error) {
            rmSync(stagingPath, { force: true });
            throw error;
        }
        secureFilePermissions(path);
    }
}
