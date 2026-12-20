/**
 * Durable relational store for the household family office (Mission 6).
 *
 * This is the single durable home for the entities the dashboard
 * workspace snapshot only carries inside one JSON blob
 * (`scripts/dashboard/workspace-database.mjs`, schema v13) and for the
 * entities that previously had no durable home at all:
 *
 * - users and sessions (operator identity and browser sessions; the
 *   cycle-5 operator session store was memory-only, so a restart ended
 *   every session — see `scripts/dashboard/operator-session.mjs`);
 * - family members and ownership relationships;
 * - financial institutions and accounts;
 * - holdings and transactions (integer-paise INR, idempotent);
 * - cash balances and movements (atomic balance update, no negative
 *   balance);
 * - investment instruments;
 * - reconciliation findings (status lifecycle, never deleted);
 * - paper portfolios and content-addressed snapshots (the snapshot
 *   record format lives in `./paper-portfolio-snapshot.js`; this module
 *   is the durable catalog + artifact store for it, retain-everything);
 * - research records (versioned, content-addressed artifacts);
 * - backtesting runs (registry only — the run results themselves stay
 *   in the run catalog in `./run-storage.js`, the single source of
 *   truth; this store links runs to portfolios and research by digest);
 * - audit history (append-only, trigger-enforced).
 *
 * Guarantees, following the sibling stores (`./storage.js`,
 * `./run-storage.js`, `./versioned-universe-calendar-storage.js`):
 * - Dedicated SQLite catalog, WAL + `synchronous = FULL`,
 *   `busy_timeout = 5000`, `foreign_keys = ON`, `0600` catalog
 *   permissions, outside-the-repository containment (see
 *   `./host-storage-paths.js`).
 * - Versioned, ordered, checksummed migrations recorded in
 *   `schema_migrations`; a checksum mismatch or a newer-than-known
 *   schema fails closed on open.
 * - Transaction safety: every write runs inside `BEGIN IMMEDIATE`;
 *   a failure rolls the whole write back.
 * - Foreign-key integrity, unique constraints (including
 *   idempotency keys), and append-only triggers on the ledger tables
 *   reject `UPDATE`/`DELETE` even if a caller bypasses this API.
 * - No delete/prune/expire API for financial records. Retention /
 *   licensing decisions D1–D8 are still Proposed, not approved, so
 *   the effective rule is retain everything, delete nothing. The
 *   only deletions this store performs are session hygiene:
 *   `purgeExpiredSessions()` removes rows past their absolute expiry,
 *   and sessions are not financial records. Revocation is a soft
 *   `revoked_at` timestamp, not a delete.
 * - Data provenance: transactions, cash movements, findings and
 *   statements carry `source` / `source_record_id` / `imported_at`;
 *   corrections never rewrite history — a correction is a new
 *   transaction linked from the original (`transaction_corrections`).
 * - Backup and restore: `createBackup()` writes a portable,
 *   digest-checked JSON bundle (including the referenced artifacts);
 *   `FamilyOfficeStore.restoreBackup()` refuses an existing
 *   destination, validates every digest and foreign key, and verifies
 *   the restored state matches the bundle exactly.
 *
 * Design: `docs/architecture/IPM-08-FAMILY-OFFICE-STORE.md`.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
    chmodSync,
    closeSync,
    existsSync,
    fsyncSync,
    linkSync,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    statSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, join, resolve, sep } from 'node:path';

import {
    resolveBacktestRepositoryRoot,
    resolveFamilyOfficeStoragePaths,
} from './host-storage-paths.js';
import type { PaperPortfolioReport } from './paper-portfolio.js';
import {
    serializePaperPortfolioSnapshot,
    validatePaperPortfolioSnapshotRecord,
} from './paper-portfolio-snapshot.js';
import { canonicalizeJsonValue } from './run-storage.js';

export type FamilyOfficeStoreFaultPoint = 'artifact-published' | 'before-catalog-commit';

export interface FamilyOfficeStoreOptions {
    /** Absolute path to a dedicated family-office SQLite catalog, never the household workspace database. */
    readonly catalogPath: string;
    /** Absolute path to the immutable snapshot/research artifact directory, outside the repository. */
    readonly artifactDirectory: string;
    /**
     * Repository root for the outside-the-repository containment checks. Defaults to
     * the `pnpm-workspace.yaml` ancestor of this module (falling back to
     * `process.cwd()`), so the check does not depend on the caller's working directory.
     */
    readonly repositoryRoot?: string;
    /** Optional deterministic interruption hook for host recovery tests; omit in production. */
    readonly faultInjector?: (point: FamilyOfficeStoreFaultPoint) => void;
}

export interface FamilyOfficeStoreOpenOptions {
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDirectory?: string;
    readonly platform?: NodeJS.Platform;
    readonly repositoryRoot?: string;
    readonly faultInjector?: (point: FamilyOfficeStoreFaultPoint) => void;
}

/** Conservative first-release resource ceilings; deliberately fail closed rather than truncate. */
export const FAMILY_OFFICE_STORE_LIMITS = Object.freeze({
    maxArtifactBytes: 16 * 1024 * 1024,
    maxBackupArtifactBytes: 64 * 1024 * 1024,
    maxBackupBytes: 128 * 1024 * 1024,
    maxSessionTtlMs: 24 * 60 * 60 * 1000,
    defaultSessionTtlMs: 30 * 60 * 1000,
});

export const FAMILY_OFFICE_SCHEMA_VERSION = 3;
export const FAMILY_OFFICE_BACKUP_FORMAT = 'PFO-FAMILY-OFFICE-BACKUP';
export const FAMILY_OFFICE_BACKUP_FORMAT_VERSION = 1;

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

export interface FamilyOfficeMigration {
    readonly version: number;
    readonly description: string;
    readonly statements: readonly string[];
}

const MIGRATION_V1: readonly string[] = [
    `CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        description TEXT NOT NULL,
        checksum TEXT NOT NULL CHECK (length(checksum) = 64),
        applied_at TEXT NOT NULL
    )`,
    `CREATE TABLE store_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
        role TEXT NOT NULL CHECK (role IN ('operator', 'viewer')),
        created_at TEXT NOT NULL,
        created_by TEXT
    )`,
    `CREATE TABLE sessions (
        id_hash TEXT PRIMARY KEY CHECK (length(id_hash) = 64),
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT
    )`,
    `CREATE INDEX idx_sessions_expires_at ON sessions(expires_at)`,
    `CREATE TABLE family_members (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
        relationship TEXT NOT NULL CHECK (relationship IN ('self', 'spouse', 'child', 'parent', 'other')),
        date_of_birth TEXT,
        created_at TEXT NOT NULL,
        provenance_json TEXT NOT NULL DEFAULT '{}'
    )`,
    `CREATE TABLE institutions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK (kind IN ('bank', 'broker', 'mutual-fund', 'insurer', 'other')),
        country TEXT NOT NULL DEFAULT 'IN',
        created_at TEXT NOT NULL
    )`,
    `CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        institution_id TEXT NOT NULL REFERENCES institutions(id),
        owner_member_id TEXT NOT NULL REFERENCES family_members(id),
        kind TEXT NOT NULL CHECK (kind IN ('savings', 'current', 'demat', 'trading', 'mutual-fund', 'ppf', 'nps', 'other')),
        display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
        currency TEXT NOT NULL CHECK (currency = 'INR'),
        created_at TEXT NOT NULL,
        provenance_json TEXT NOT NULL DEFAULT '{}'
    )`,
    `CREATE TABLE ownerships (
        member_id TEXT NOT NULL REFERENCES family_members(id),
        account_id TEXT NOT NULL REFERENCES accounts(id),
        share_bps INTEGER NOT NULL CHECK (share_bps >= 0 AND share_bps <= 10000),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (member_id, account_id)
    )`,
    `CREATE TABLE instruments (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        exchange TEXT NOT NULL CHECK (exchange = 'NSE'),
        kind TEXT NOT NULL CHECK (kind IN ('equity', 'mutual-fund', 'etf', 'bond', 'other')),
        isin TEXT UNIQUE,
        lot_size INTEGER NOT NULL CHECK (lot_size > 0),
        tick_size_paise INTEGER NOT NULL CHECK (tick_size_paise > 0),
        created_at TEXT NOT NULL
    )`,
    `CREATE TABLE holdings (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        instrument_id TEXT NOT NULL REFERENCES instruments(id),
        quantity INTEGER NOT NULL CHECK (quantity >= 0),
        as_of TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (account_id, instrument_id)
    )`,
    `CREATE TABLE transactions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        instrument_id TEXT REFERENCES instruments(id),
        kind TEXT NOT NULL CHECK (kind IN ('buy', 'sell', 'dividend', 'interest', 'fee', 'tax', 'transfer-in', 'transfer-out', 'deposit', 'withdrawal')),
        quantity INTEGER NOT NULL CHECK (quantity >= 0),
        amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
        currency TEXT NOT NULL CHECK (currency = 'INR'),
        trade_date TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL CHECK (length(trim(source)) > 0),
        source_record_id TEXT,
        imported_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        corrected_by TEXT REFERENCES transactions(id)
    )`,
    `CREATE INDEX idx_transactions_account_date ON transactions(account_id, trade_date)`,
    `CREATE TABLE cash_accounts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
        balance_paise INTEGER NOT NULL CHECK (balance_paise >= 0),
        as_of TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE cash_movements (
        id TEXT PRIMARY KEY,
        cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        kind TEXT NOT NULL CHECK (kind IN ('deposit', 'withdrawal', 'dividend', 'interest', 'fee', 'tax', 'transfer', 'trade-settlement', 'other')),
        occurred_at TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL CHECK (length(trim(source)) > 0),
        source_record_id TEXT,
        imported_at TEXT NOT NULL,
        created_at TEXT NOT NULL
    )`,
    `CREATE INDEX idx_cash_movements_account_time ON cash_movements(cash_account_id, occurred_at)`,
    `CREATE TABLE reconciliation_findings (
        id TEXT PRIMARY KEY,
        account_id TEXT REFERENCES accounts(id),
        statement_id TEXT,
        severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'error')),
        kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
        status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'resolved')),
        detail_json TEXT NOT NULL,
        found_at TEXT NOT NULL,
        resolved_at TEXT,
        resolution_note TEXT,
        updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX idx_findings_status_time ON reconciliation_findings(status, found_at)`,
    `CREATE TABLE audit_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        occurred_at TEXT NOT NULL,
        actor_user_id TEXT REFERENCES users(id),
        entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) > 0),
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (length(trim(action)) > 0),
        detail_json TEXT NOT NULL,
        detail_digest TEXT NOT NULL CHECK (length(detail_digest) = 64)
    )`,
    `CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id, seq)`,
    // Append-only guards: no DELETE on any profile or ledger table, and no
    // UPDATE on the tables whose rows are evidence. Sessions are the only
    // table with a delete path (expired-session hygiene, never financial).
    `CREATE TRIGGER trg_users_no_delete BEFORE DELETE ON users BEGIN
        SELECT RAISE(ABORT, 'users rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_family_members_no_delete BEFORE DELETE ON family_members BEGIN
        SELECT RAISE(ABORT, 'family_members rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_institutions_no_delete BEFORE DELETE ON institutions BEGIN
        SELECT RAISE(ABORT, 'institutions rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_accounts_no_delete BEFORE DELETE ON accounts BEGIN
        SELECT RAISE(ABORT, 'accounts rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_ownerships_no_delete BEFORE DELETE ON ownerships BEGIN
        SELECT RAISE(ABORT, 'ownerships rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_instruments_no_delete BEFORE DELETE ON instruments BEGIN
        SELECT RAISE(ABORT, 'instruments rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_holdings_no_delete BEFORE DELETE ON holdings BEGIN
        SELECT RAISE(ABORT, 'holdings rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_transactions_no_delete BEFORE DELETE ON transactions BEGIN
        SELECT RAISE(ABORT, 'transactions rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_transactions_no_update BEFORE UPDATE ON transactions
        WHEN OLD.id IS NOT NEW.id
            OR OLD.account_id IS NOT NEW.account_id
            OR OLD.instrument_id IS NOT NEW.instrument_id
            OR OLD.kind IS NOT NEW.kind
            OR OLD.quantity IS NOT NEW.quantity
            OR OLD.amount_paise IS NOT NEW.amount_paise
            OR OLD.currency IS NOT NEW.currency
            OR OLD.trade_date IS NOT NEW.trade_date
            OR OLD.idempotency_key IS NOT NEW.idempotency_key
            OR OLD.source IS NOT NEW.source
            OR OLD.source_record_id IS NOT NEW.source_record_id
            OR OLD.imported_at IS NOT NEW.imported_at
            OR OLD.created_at IS NOT NEW.created_at
        BEGIN
        SELECT RAISE(ABORT, 'transactions rows are immutable except for the correction linkage (corrected_by).'); END`,
    `CREATE TRIGGER trg_cash_accounts_no_delete BEFORE DELETE ON cash_accounts BEGIN
        SELECT RAISE(ABORT, 'cash_accounts rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_cash_movements_no_delete BEFORE DELETE ON cash_movements BEGIN
        SELECT RAISE(ABORT, 'cash_movements rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_cash_movements_no_update BEFORE UPDATE ON cash_movements BEGIN
        SELECT RAISE(ABORT, 'cash_movements rows are immutable; corrections are new offsetting movements.'); END`,
    `CREATE TRIGGER trg_findings_no_delete BEFORE DELETE ON reconciliation_findings BEGIN
        SELECT RAISE(ABORT, 'reconciliation_findings rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_findings_no_update BEFORE UPDATE ON reconciliation_findings
        WHEN OLD.id IS NOT NEW.id
            OR OLD.account_id IS NOT NEW.account_id
            OR OLD.statement_id IS NOT NEW.statement_id
            OR OLD.severity IS NOT NEW.severity
            OR OLD.kind IS NOT NEW.kind
            OR OLD.detail_json IS NOT NEW.detail_json
            OR OLD.found_at IS NOT NEW.found_at
        BEGIN
        SELECT RAISE(ABORT, 'reconciliation_findings rows are immutable except for status, resolution and updated_at.'); END`,
    `CREATE TRIGGER trg_audit_log_no_delete BEFORE DELETE ON audit_log BEGIN
        SELECT RAISE(ABORT, 'audit_log rows are append-only.'); END`,
    `CREATE TRIGGER trg_audit_log_no_update BEFORE UPDATE ON audit_log BEGIN
        SELECT RAISE(ABORT, 'audit_log rows are append-only.'); END`,
];

const MIGRATION_V2: readonly string[] = [
    `CREATE TABLE paper_portfolios (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        owner_member_id TEXT REFERENCES family_members(id),
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    )`,
    `CREATE TABLE paper_portfolio_snapshots (
        digest TEXT PRIMARY KEY CHECK (length(digest) = 64),
        portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
        version INTEGER NOT NULL CHECK (version >= 1),
        as_of TEXT NOT NULL,
        artifact_digest TEXT NOT NULL CHECK (length(artifact_digest) = 64),
        relative_path TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length > 0),
        recorded_at TEXT NOT NULL,
        supersedes_version INTEGER,
        stored_at TEXT NOT NULL,
        UNIQUE (portfolio_id, version)
    )`,
    `CREATE TABLE research_records (
        digest TEXT PRIMARY KEY CHECK (length(digest) = 64),
        record_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
        artifact_digest TEXT NOT NULL CHECK (length(artifact_digest) = 64),
        relative_path TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length > 0),
        recorded_at TEXT NOT NULL,
        supersedes_version INTEGER,
        stored_at TEXT NOT NULL,
        UNIQUE (record_id, version)
    )`,
    `CREATE TABLE backtest_run_registry (
        run_digest TEXT PRIMARY KEY CHECK (length(run_digest) = 64),
        configuration_id TEXT NOT NULL CHECK (length(trim(configuration_id)) > 0),
        engine_version TEXT NOT NULL CHECK (length(trim(engine_version)) > 0),
        currency TEXT NOT NULL CHECK (currency = 'INR'),
        portfolio_id TEXT REFERENCES paper_portfolios(id),
        research_record_digest TEXT REFERENCES research_records(digest),
        registered_at TEXT NOT NULL,
        verified_at TEXT
    )`,
    `CREATE TRIGGER trg_paper_portfolios_no_delete BEFORE DELETE ON paper_portfolios BEGIN
        SELECT RAISE(ABORT, 'paper_portfolios rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_snapshots_no_delete BEFORE DELETE ON paper_portfolio_snapshots BEGIN
        SELECT RAISE(ABORT, 'paper_portfolio_snapshots rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_snapshots_no_update BEFORE UPDATE ON paper_portfolio_snapshots BEGIN
        SELECT RAISE(ABORT, 'paper_portfolio_snapshots rows are immutable; a new snapshot is a new version.'); END`,
    `CREATE TRIGGER trg_research_no_delete BEFORE DELETE ON research_records BEGIN
        SELECT RAISE(ABORT, 'research_records rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_research_no_update BEFORE UPDATE ON research_records BEGIN
        SELECT RAISE(ABORT, 'research_records rows are immutable; a new record is a new version.'); END`,
    `CREATE TRIGGER trg_run_registry_no_delete BEFORE DELETE ON backtest_run_registry BEGIN
        SELECT RAISE(ABORT, 'backtest_run_registry rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_run_registry_no_update BEFORE UPDATE ON backtest_run_registry
        WHEN OLD.run_digest IS NOT NEW.run_digest
            OR OLD.configuration_id IS NOT NEW.configuration_id
            OR OLD.engine_version IS NOT NEW.engine_version
            OR OLD.currency IS NOT NEW.currency
            OR OLD.portfolio_id IS NOT NEW.portfolio_id
            OR OLD.research_record_digest IS NOT NEW.research_record_digest
            OR OLD.registered_at IS NOT NEW.registered_at
        BEGIN
        SELECT RAISE(ABORT, 'backtest_run_registry rows are immutable except for verified_at.'); END`,
];

const MIGRATION_V3: readonly string[] = [
    `CREATE TABLE transaction_corrections (
        id TEXT PRIMARY KEY,
        original_transaction_id TEXT NOT NULL REFERENCES transactions(id),
        correction_transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
        reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
        created_at TEXT NOT NULL,
        created_by TEXT REFERENCES users(id)
    )`,
    `CREATE TABLE cash_statements (
        id TEXT PRIMARY KEY,
        cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
        statement_id TEXT NOT NULL UNIQUE,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        content_digest TEXT NOT NULL CHECK (length(content_digest) = 64),
        source TEXT NOT NULL CHECK (length(trim(source)) > 0),
        received_at TEXT NOT NULL,
        CHECK (period_end >= period_start)
    )`,
    `CREATE TRIGGER trg_corrections_no_delete BEFORE DELETE ON transaction_corrections BEGIN
        SELECT RAISE(ABORT, 'transaction_corrections rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_corrections_no_update BEFORE UPDATE ON transaction_corrections BEGIN
        SELECT RAISE(ABORT, 'transaction_corrections rows are immutable.'); END`,
    `CREATE TRIGGER trg_cash_statements_no_delete BEFORE DELETE ON cash_statements BEGIN
        SELECT RAISE(ABORT, 'cash_statements rows are retained; there is no delete API for family-office records.'); END`,
    `CREATE TRIGGER trg_cash_statements_no_update BEFORE UPDATE ON cash_statements BEGIN
        SELECT RAISE(ABORT, 'cash_statements rows are immutable.'); END`,
];

/** Ordered, versioned migrations. Each entry is applied at most once, in order, inside one transaction. */
export const FAMILY_OFFICE_MIGRATIONS: readonly FamilyOfficeMigration[] = [
    {
        version: 1,
        description:
            'Core household profile and ledger: users, sessions, family members, ownerships, institutions, accounts, instruments, holdings, transactions, cash accounts, cash movements, reconciliation findings, audit log.',
        statements: MIGRATION_V1,
    },
    {
        version: 2,
        description:
            'Paper portfolios and content-addressed snapshots, versioned research records, backtest run registry.',
        statements: MIGRATION_V2,
    },
    {
        version: 3,
        description: 'Append-only transaction corrections and cash statement evidence registry.',
        statements: MIGRATION_V3,
    },
];

/** Tables exported by `exportState()` and carried by backup bundles, in foreign-key-safe restore order. */
const BACKUP_TABLES: readonly string[] = [
    'users',
    'family_members',
    'institutions',
    'accounts',
    'ownerships',
    'instruments',
    'holdings',
    'transactions',
    'cash_accounts',
    'cash_movements',
    'reconciliation_findings',
    'cash_statements',
    'transaction_corrections',
    'paper_portfolios',
    'paper_portfolio_snapshots',
    'research_records',
    'backtest_run_registry',
    'sessions',
    'audit_log',
    'store_meta',
];

/** Primary-key ordering used to make `exportState()` deterministic. */
const TABLE_ORDER_BY: Readonly<Record<string, string>> = {
    users: 'id',
    family_members: 'id',
    institutions: 'id',
    accounts: 'id',
    ownerships: 'member_id, account_id',
    instruments: 'id',
    holdings: 'account_id, instrument_id',
    transactions: 'id',
    cash_accounts: 'id',
    cash_movements: 'id',
    reconciliation_findings: 'id',
    cash_statements: 'id',
    transaction_corrections: 'id',
    paper_portfolios: 'id',
    paper_portfolio_snapshots: 'digest',
    research_records: 'digest',
    backtest_run_registry: 'run_digest',
    sessions: 'id_hash',
    audit_log: 'seq',
    store_meta: 'key',
};

/**
 * Publish a staged temp file without clobbering: a hard link fails with
 * EEXIST rather than replacing an existing destination (closing the
 * check-then-rename race); filesystems without hard links fall back to
 * an exclusive-create write. Returns false when the destination already
 * existed, leaving its content untouched for the caller to verify.
 */
function publishFileNoClobberSync(temporary: string, destination: string, bytes: Buffer): boolean {
    try {
        try {
            linkSync(temporary, destination);
            return true;
        } catch (error) {
            const code = error instanceof Error && 'code' in error ? error.code : null;
            if (code === 'EEXIST') {
                return false;
            }
            if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'ENOTSUP') {
                throw error;
            }
        }
        try {
            writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
            return true;
        } catch (error) {
            const code = error instanceof Error && 'code' in error ? error.code : null;
            if (code === 'EEXIST') {
                return false;
            }
            throw error;
        }
    } finally {
        try {
            unlinkSync(temporary);
        } catch {
            /* already gone */
        }
    }
}

function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

function migrationChecksum(migration: FamilyOfficeMigration): string {
    return sha256Hex(
        canonicalizeJsonValue({
            version: migration.version,
            description: migration.description,
            statements: [...migration.statements],
        }),
    );
}

/** Checksum recorded for a migration in `schema_migrations` (also used to build legacy fixtures in tests). */
export function familyOfficeMigrationChecksum(migration: FamilyOfficeMigration): string {
    return migrationChecksum(migration);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
    throw new RangeError(message);
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        fail(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalNonEmptyString(value: unknown, label: string): string | null {
    if (value === undefined || value === null) {
        return null;
    }
    return requireNonEmptyString(value, label);
}

function requireId(value: unknown, label: string): string {
    return requireNonEmptyString(value, label);
}

function optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null) {
        return null;
    }
    return requireNonEmptyString(value, label);
}

function requireIsoTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
        fail(`${label} must be an ISO 8601 timestamp string.`);
    }
    return value;
}

function requireDateOnly(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !DATE_ONLY_PATTERN.test(value) ||
        !Number.isFinite(Date.parse(value))
    ) {
        fail(`${label} must be a YYYY-MM-DD date string.`);
    }
    return value;
}

function requireSafeInteger(value: unknown, label: string, min?: number, max?: number): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        fail(`${label} must be a safe integer.`);
    }
    if (min !== undefined && value < min) {
        fail(`${label} must be at least ${String(min)}.`);
    }
    if (max !== undefined && value > max) {
        fail(`${label} must be at most ${String(max)}.`);
    }
    return value;
}

function requirePaise(value: unknown, label: string): number {
    return requireSafeInteger(value, label, 0);
}

function requireEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
        fail(`${label} must be one of: ${allowed.join(', ')}.`);
    }
    return value as T;
}

function requireDigest(value: unknown, label: string): string {
    if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) {
        fail(`${label} must be a lowercase 64-hex SHA-256 digest.`);
    }
    return value;
}

function requireProvenance(value: unknown): Record<string, unknown> {
    if (value === undefined || value === null) {
        return {};
    }
    if (!isRecord(value)) {
        fail('Provenance must be an object when supplied.');
    }
    return value;
}

function canonical(value: unknown): string {
    return canonicalizeJsonValue(value);
}

export type FamilyOfficeUserRole = 'operator' | 'viewer';

export interface FamilyOfficeUser {
    readonly id: string;
    readonly displayName: string;
    readonly role: FamilyOfficeUserRole;
    readonly createdAt: string;
    readonly createdBy: string | null;
}

export interface FamilyOfficeSession {
    /** The raw session id. Returned exactly once, at creation; only its SHA-256 is stored. */
    readonly sessionId: string;
    readonly userId: string;
    readonly createdAt: string;
    readonly expiresAt: string;
}

export interface ValidatedFamilyOfficeSession {
    readonly userId: string;
    readonly createdAt: string;
    readonly expiresAt: string;
}

export type FamilyMemberRelationship = 'self' | 'spouse' | 'child' | 'parent' | 'other';

export interface FamilyMember {
    readonly id: string;
    readonly displayName: string;
    readonly relationship: FamilyMemberRelationship;
    readonly dateOfBirth: string | null;
    readonly createdAt: string;
    readonly provenance: Record<string, unknown>;
}

export type InstitutionKind = 'bank' | 'broker' | 'mutual-fund' | 'insurer' | 'other';

export interface Institution {
    readonly id: string;
    readonly name: string;
    readonly kind: InstitutionKind;
    readonly country: string;
    readonly createdAt: string;
}

export type AccountKind =
    'savings' | 'current' | 'demat' | 'trading' | 'mutual-fund' | 'ppf' | 'nps' | 'other';

export interface FamilyOfficeAccount {
    readonly id: string;
    readonly institutionId: string;
    readonly ownerMemberId: string;
    readonly kind: AccountKind;
    readonly displayName: string;
    readonly currency: 'INR';
    readonly createdAt: string;
    readonly provenance: Record<string, unknown>;
}

export interface Ownership {
    readonly memberId: string;
    readonly accountId: string;
    /** Ownership share in basis points (10000 = 100%). */
    readonly shareBps: number;
    readonly updatedAt: string;
}

export type InstrumentKind = 'equity' | 'mutual-fund' | 'etf' | 'bond' | 'other';

export interface Instrument {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly exchange: 'NSE';
    readonly kind: InstrumentKind;
    readonly isin: string | null;
    readonly lotSize: number;
    readonly tickSizePaise: number;
    readonly createdAt: string;
}

export interface Holding {
    readonly accountId: string;
    readonly instrumentId: string;
    /** Whole units only; fractional units are rejected (fail-closed, no fractional-share decision yet). */
    readonly quantity: number;
    readonly asOf: string;
    readonly updatedAt: string;
}

export type TransactionKind =
    | 'buy'
    | 'sell'
    | 'dividend'
    | 'interest'
    | 'fee'
    | 'tax'
    | 'transfer-in'
    | 'transfer-out'
    | 'deposit'
    | 'withdrawal';

export interface FamilyOfficeTransaction {
    readonly id: string;
    readonly accountId: string;
    readonly instrumentId: string | null;
    readonly kind: TransactionKind;
    readonly quantity: number;
    /** Integer paise (INR minor units). */
    readonly amountPaise: number;
    readonly currency: 'INR';
    readonly tradeDate: string;
    readonly idempotencyKey: string;
    readonly source: string;
    readonly sourceRecordId: string | null;
    readonly importedAt: string;
    readonly createdAt: string;
    readonly correctedBy: string | null;
}

export interface CashAccount {
    readonly id: string;
    readonly accountId: string;
    readonly balancePaise: number;
    readonly asOf: string;
    readonly updatedAt: string;
}

export type CashMovementKind =
    | 'deposit'
    | 'withdrawal'
    | 'dividend'
    | 'interest'
    | 'fee'
    | 'tax'
    | 'transfer'
    | 'trade-settlement'
    | 'other';

export interface CashMovement {
    readonly id: string;
    readonly cashAccountId: string;
    readonly direction: 'in' | 'out';
    readonly amountPaise: number;
    readonly kind: CashMovementKind;
    readonly occurredAt: string;
    readonly idempotencyKey: string;
    readonly source: string;
    readonly sourceRecordId: string | null;
    readonly importedAt: string;
    readonly createdAt: string;
}

export type FindingSeverity = 'info' | 'warning' | 'error';
export type FindingStatus = 'open' | 'acknowledged' | 'resolved';

export interface ReconciliationFinding {
    readonly id: string;
    readonly accountId: string | null;
    readonly statementId: string | null;
    readonly severity: FindingSeverity;
    readonly kind: string;
    readonly status: FindingStatus;
    readonly detail: Record<string, unknown>;
    readonly foundAt: string;
    readonly resolvedAt: string | null;
    readonly resolutionNote: string | null;
    readonly updatedAt: string;
}

export interface CashStatement {
    readonly id: string;
    readonly cashAccountId: string;
    readonly statementId: string;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly contentDigest: string;
    readonly source: string;
    readonly receivedAt: string;
}

export interface TransactionCorrection {
    readonly id: string;
    readonly originalTransactionId: string;
    readonly correctionTransactionId: string;
    readonly reason: string;
    readonly createdAt: string;
    readonly createdBy: string | null;
}

export interface FamilyOfficePaperPortfolio {
    readonly id: string;
    readonly name: string;
    readonly ownerMemberId: string | null;
    readonly config: Record<string, unknown>;
    readonly createdAt: string;
}

export interface StoredPaperPortfolioSnapshot {
    readonly digest: string;
    readonly portfolioId: string;
    readonly version: number;
    readonly asOf: string;
    readonly artifactDigest: string;
    readonly relativePath: string;
    readonly byteLength: number;
    readonly recordedAt: string;
    readonly supersedesVersion: number | null;
    readonly storedAt: string;
}

export interface StoredResearchRecord {
    readonly digest: string;
    readonly recordId: string;
    readonly version: number;
    readonly title: string;
    readonly kind: string;
    readonly artifactDigest: string;
    readonly relativePath: string;
    readonly byteLength: number;
    readonly recordedAt: string;
    readonly supersedesVersion: number | null;
    readonly storedAt: string;
}

export interface RegisteredBacktestRun {
    readonly runDigest: string;
    readonly configurationId: string;
    readonly engineVersion: string;
    readonly currency: 'INR';
    readonly portfolioId: string | null;
    readonly researchRecordDigest: string | null;
    readonly registeredAt: string;
    readonly verifiedAt: string | null;
}

export interface AuditLogEntry {
    readonly seq: number;
    readonly occurredAt: string;
    readonly actorUserId: string | null;
    readonly entityType: string;
    readonly entityId: string;
    readonly action: string;
    readonly detail: Record<string, unknown>;
    readonly detailDigest: string;
}

export interface FamilyOfficeIntegrityReport {
    readonly ok: boolean;
    readonly quickCheck: readonly string[];
    readonly foreignKeyViolations: readonly string[];
    readonly catalogErrors: readonly string[];
    readonly referencedArtifacts: number;
    readonly verifiedArtifacts: number;
    readonly missingArtifacts: readonly string[];
    readonly corruptArtifacts: readonly string[];
    readonly orphanArtifacts: readonly string[];
    readonly stagingFiles: readonly string[];
}

export interface FamilyOfficeStatus {
    readonly schemaVersion: number;
    readonly catalogPath: string;
    readonly artifactDirectory: string;
    readonly counts: Readonly<Record<string, number>>;
}

export interface FamilyOfficeBackupSummary {
    readonly path: string;
    readonly bytes: number;
    readonly bundleDigest: string;
    readonly schemaVersion: number;
    readonly exportedAt: string;
    readonly rowCounts: Readonly<Record<string, number>>;
    readonly artifactCount: number;
}

export interface FamilyOfficeRestoreSummary {
    readonly catalogPath: string;
    readonly artifactDirectory: string;
    readonly bundleDigest: string;
    readonly schemaVersion: number;
    readonly rowCounts: Readonly<Record<string, number>>;
    readonly artifactCount: number;
}

interface SessionRow {
    readonly id_hash: string;
    readonly user_id: string;
    readonly created_at: string;
    readonly expires_at: string;
    readonly revoked_at: string | null;
}

interface SnapshotRow {
    readonly digest: string;
    readonly portfolio_id: string;
    readonly version: number;
    readonly as_of: string;
    readonly artifact_digest: string;
    readonly relative_path: string;
    readonly byte_length: number;
    readonly recorded_at: string;
    readonly supersedes_version: number | null;
    readonly stored_at: string;
}

interface ResearchRow {
    readonly digest: string;
    readonly record_id: string;
    readonly version: number;
    readonly title: string;
    readonly kind: string;
    readonly artifact_digest: string;
    readonly relative_path: string;
    readonly byte_length: number;
    readonly recorded_at: string;
    readonly supersedes_version: number | null;
    readonly stored_at: string;
}

/** Inputs: every create/record call validates fail-closed and never coerces. */
export interface CreateUserInput {
    readonly id?: string;
    readonly displayName: string;
    readonly role: FamilyOfficeUserRole;
    readonly createdBy?: string | null;
}

export interface CreateFamilyMemberInput {
    readonly id?: string;
    readonly displayName: string;
    readonly relationship: FamilyMemberRelationship;
    readonly dateOfBirth?: string | null;
    readonly provenance?: Record<string, unknown>;
}

export interface CreateInstitutionInput {
    readonly id?: string;
    readonly name: string;
    readonly kind: InstitutionKind;
    readonly country?: string;
}

export interface CreateAccountInput {
    readonly id?: string;
    readonly institutionId: string;
    readonly ownerMemberId: string;
    readonly kind: AccountKind;
    readonly displayName: string;
    readonly provenance?: Record<string, unknown>;
}

export interface CreateInstrumentInput {
    readonly id?: string;
    readonly symbol: string;
    readonly name: string;
    readonly kind: InstrumentKind;
    readonly isin?: string | null;
    readonly lotSize: number;
    readonly tickSizePaise: number;
}

export interface RecordTransactionInput {
    readonly id?: string;
    readonly accountId: string;
    readonly instrumentId?: string | null;
    readonly kind: TransactionKind;
    readonly quantity: number;
    readonly amountPaise: number;
    readonly tradeDate: string;
    readonly idempotencyKey: string;
    readonly source: string;
    readonly sourceRecordId?: string | null;
    readonly importedAt?: string;
}

export interface RecordCashMovementInput {
    readonly id?: string;
    readonly cashAccountId: string;
    readonly direction: 'in' | 'out';
    readonly amountPaise: number;
    readonly kind: CashMovementKind;
    readonly occurredAt: string;
    readonly idempotencyKey: string;
    readonly source: string;
    readonly sourceRecordId?: string | null;
    readonly importedAt?: string;
}

export interface RecordFindingInput {
    readonly id?: string;
    readonly accountId?: string | null;
    readonly statementId?: string | null;
    readonly severity: FindingSeverity;
    readonly kind: string;
    readonly detail: Record<string, unknown>;
    readonly foundAt?: string;
}

export interface CreateCashStatementInput {
    readonly id?: string;
    readonly cashAccountId: string;
    readonly statementId: string;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly contentDigest: string;
    readonly source: string;
    readonly receivedAt?: string;
}

export interface CreatePaperPortfolioInput {
    readonly id?: string;
    readonly name: string;
    readonly ownerMemberId?: string | null;
    readonly config: Record<string, unknown>;
}

export interface RegisterBacktestRunInput {
    readonly runDigest: string;
    readonly configurationId: string;
    readonly engineVersion: string;
    readonly portfolioId?: string | null;
    readonly researchRecordDigest?: string | null;
}

function userFromRow(row: Record<string, unknown>): FamilyOfficeUser {
    return {
        id: String(row['id']),
        displayName: String(row['display_name']),
        role: row['role'] as FamilyOfficeUserRole,
        createdAt: String(row['created_at']),
        createdBy: (row['created_by'] as string | null) ?? null,
    };
}

function memberFromRow(row: Record<string, unknown>): FamilyMember {
    return {
        id: String(row['id']),
        displayName: String(row['display_name']),
        relationship: row['relationship'] as FamilyMemberRelationship,
        dateOfBirth: (row['date_of_birth'] as string | null) ?? null,
        createdAt: String(row['created_at']),
        provenance: JSON.parse(String(row['provenance_json'])) as Record<string, unknown>,
    };
}

function institutionFromRow(row: Record<string, unknown>): Institution {
    return {
        id: String(row['id']),
        name: String(row['name']),
        kind: row['kind'] as InstitutionKind,
        country: String(row['country']),
        createdAt: String(row['created_at']),
    };
}

function accountFromRow(row: Record<string, unknown>): FamilyOfficeAccount {
    return {
        id: String(row['id']),
        institutionId: String(row['institution_id']),
        ownerMemberId: String(row['owner_member_id']),
        kind: row['kind'] as AccountKind,
        displayName: String(row['display_name']),
        currency: 'INR',
        createdAt: String(row['created_at']),
        provenance: JSON.parse(String(row['provenance_json'])) as Record<string, unknown>,
    };
}

function instrumentFromRow(row: Record<string, unknown>): Instrument {
    return {
        id: String(row['id']),
        symbol: String(row['symbol']),
        name: String(row['name']),
        exchange: 'NSE',
        kind: row['kind'] as InstrumentKind,
        isin: (row['isin'] as string | null) ?? null,
        lotSize: Number(row['lot_size']),
        tickSizePaise: Number(row['tick_size_paise']),
        createdAt: String(row['created_at']),
    };
}

function transactionFromRow(row: Record<string, unknown>): FamilyOfficeTransaction {
    return {
        id: String(row['id']),
        accountId: String(row['account_id']),
        instrumentId: (row['instrument_id'] as string | null) ?? null,
        kind: row['kind'] as TransactionKind,
        quantity: Number(row['quantity']),
        amountPaise: Number(row['amount_paise']),
        currency: 'INR',
        tradeDate: String(row['trade_date']),
        idempotencyKey: String(row['idempotency_key']),
        source: String(row['source']),
        sourceRecordId: (row['source_record_id'] as string | null) ?? null,
        importedAt: String(row['imported_at']),
        createdAt: String(row['created_at']),
        correctedBy: (row['corrected_by'] as string | null) ?? null,
    };
}

function cashMovementFromRow(row: Record<string, unknown>): CashMovement {
    return {
        id: String(row['id']),
        cashAccountId: String(row['cash_account_id']),
        direction: row['direction'] as 'in' | 'out',
        amountPaise: Number(row['amount_paise']),
        kind: row['kind'] as CashMovementKind,
        occurredAt: String(row['occurred_at']),
        idempotencyKey: String(row['idempotency_key']),
        source: String(row['source']),
        sourceRecordId: (row['source_record_id'] as string | null) ?? null,
        importedAt: String(row['imported_at']),
        createdAt: String(row['created_at']),
    };
}

function findingFromRow(row: Record<string, unknown>): ReconciliationFinding {
    return {
        id: String(row['id']),
        accountId: (row['account_id'] as string | null) ?? null,
        statementId: (row['statement_id'] as string | null) ?? null,
        severity: row['severity'] as FindingSeverity,
        kind: String(row['kind']),
        status: row['status'] as FindingStatus,
        detail: JSON.parse(String(row['detail_json'])) as Record<string, unknown>,
        foundAt: String(row['found_at']),
        resolvedAt: (row['resolved_at'] as string | null) ?? null,
        resolutionNote: (row['resolution_note'] as string | null) ?? null,
        updatedAt: String(row['updated_at']),
    };
}

function snapshotFromRow(row: SnapshotRow): StoredPaperPortfolioSnapshot {
    return {
        digest: row.digest,
        portfolioId: row.portfolio_id,
        version: row.version,
        asOf: row.as_of,
        artifactDigest: row.artifact_digest,
        relativePath: row.relative_path,
        byteLength: row.byte_length,
        recordedAt: row.recorded_at,
        supersedesVersion: row.supersedes_version,
        storedAt: row.stored_at,
    };
}

function researchFromRow(row: ResearchRow): StoredResearchRecord {
    return {
        digest: row.digest,
        recordId: row.record_id,
        version: row.version,
        title: row.title,
        kind: row.kind,
        artifactDigest: row.artifact_digest,
        relativePath: row.relative_path,
        byteLength: row.byte_length,
        recordedAt: row.recorded_at,
        supersedesVersion: row.supersedes_version,
        storedAt: row.stored_at,
    };
}

export class FamilyOfficeStore {
    readonly #database: DatabaseSync;
    readonly #catalogPath: string;
    readonly #artifactDirectory: string;
    readonly #faultInjector: ((point: FamilyOfficeStoreFaultPoint) => void) | undefined;
    #writeDepth = 0;
    #closed = false;

    /**
     * Open (creating if needed) a family-office catalog at explicit
     * paths. Prefer `FamilyOfficeStore.open()` for the default
     * OS-resolved paths. Paths must be absolute and outside the
     * repository; the catalog and artifact directory must have
     * separate directory trees.
     */
    constructor(options: FamilyOfficeStoreOptions) {
        if (!isRecord(options)) {
            fail('FamilyOfficeStore options are required.');
        }
        const catalogPath = options.catalogPath;
        const artifactDirectory = options.artifactDirectory;
        if (typeof catalogPath !== 'string' || !catalogPath.trim()) {
            fail('A family-office catalog path is required.');
        }
        if (typeof artifactDirectory !== 'string' || !artifactDirectory.trim()) {
            fail('A family-office artifact directory is required.');
        }
        const resolvedCatalog = resolve(catalogPath);
        const resolvedArtifacts = resolve(artifactDirectory);
        if (!resolvedCatalog || !resolvedArtifacts) {
            fail('Family-office storage paths must be absolute.');
        }
        const repositoryRoot = resolve(options.repositoryRoot ?? resolveBacktestRepositoryRoot());
        const within = (parent: string, candidate: string): boolean => {
            const rel = candidate.slice(parent.length);
            return candidate === parent || (candidate.startsWith(parent) && rel.startsWith(sep));
        };
        if (within(repositoryRoot, resolvedCatalog) || within(repositoryRoot, resolvedArtifacts)) {
            fail('Family-office catalog and artifacts must be stored outside the repository.');
        }
        const catalogDirectory = dirname(resolvedCatalog);
        const nested =
            resolvedArtifacts === catalogDirectory ||
            resolvedArtifacts.startsWith(catalogDirectory + sep) ||
            catalogDirectory.startsWith(resolvedArtifacts + sep);
        if (nested) {
            fail(
                'Family-office catalog and artifact directories must have separate directory trees.',
            );
        }
        this.#catalogPath = resolvedCatalog;
        this.#artifactDirectory = resolvedArtifacts;
        this.#faultInjector = options.faultInjector;
        mkdirSync(catalogDirectory, { recursive: true, mode: 0o700 });
        mkdirSync(resolvedArtifacts, { recursive: true, mode: 0o700 });
        this.#database = new DatabaseSync(resolvedCatalog);
        try {
            this.#secureFilePermissions();
            this.#database.exec(
                'PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;',
            );
            this.#applyMigrations();
            this.#seedStoreMeta();
            this.#assertForeignKeys();
            this.#secureFilePermissions();
        } catch (error) {
            this.#database.close();
            throw error;
        }
    }

    /** Open a store at the default OS-resolved paths (see `resolveFamilyOfficeStoragePaths`). */
    static open(options: FamilyOfficeStoreOpenOptions = {}): FamilyOfficeStore {
        const paths = resolveFamilyOfficeStoragePaths({
            ...(options.env !== undefined ? { env: options.env } : {}),
            ...(options.homeDirectory !== undefined
                ? { homeDirectory: options.homeDirectory }
                : {}),
            ...(options.platform !== undefined ? { platform: options.platform } : {}),
            ...(options.repositoryRoot !== undefined
                ? { repositoryRoot: options.repositoryRoot }
                : {}),
        });
        return new FamilyOfficeStore({
            catalogPath: paths.catalogPath,
            artifactDirectory: paths.artifactDirectory,
            ...(options.repositoryRoot !== undefined
                ? { repositoryRoot: options.repositoryRoot }
                : {}),
            ...(options.faultInjector !== undefined
                ? { faultInjector: options.faultInjector }
                : {}),
        });
    }

    /**
     * Restore a backup bundle into a brand-new store. Refuses an
     * existing catalog destination and validates the bundle digest,
     * every table digest, every artifact digest and every foreign key
     * before committing; the restored state is verified to match the
     * bundle exactly. The bundle schema version must equal the
     * current store schema version — older bundles are restored by
     * opening the original store (which migrates it) and re-exporting.
     */
    static restoreBackup(
        bundlePath: string,
        options: FamilyOfficeStoreOptions,
    ): FamilyOfficeRestoreSummary {
        if (typeof bundlePath !== 'string' || !bundlePath.trim()) {
            fail('A backup bundle path is required.');
        }
        if (existsSync(resolve(options.catalogPath))) {
            fail('Restore refused: a catalog already exists at the destination path.');
        }
        const raw = readFileSync(resolve(bundlePath), 'utf8');
        let bundle: unknown;
        try {
            bundle = JSON.parse(raw) as unknown;
        } catch {
            fail('The backup bundle is not valid JSON.');
        }
        if (!isRecord(bundle)) {
            fail('The backup bundle must be a JSON object.');
        }
        if (bundle['format'] !== FAMILY_OFFICE_BACKUP_FORMAT) {
            fail(`The backup bundle format must be ${FAMILY_OFFICE_BACKUP_FORMAT}.`);
        }
        if (bundle['formatVersion'] !== FAMILY_OFFICE_BACKUP_FORMAT_VERSION) {
            fail(
                `The backup bundle format version must be ${String(FAMILY_OFFICE_BACKUP_FORMAT_VERSION)}.`,
            );
        }
        if (bundle['schemaVersion'] !== FAMILY_OFFICE_SCHEMA_VERSION) {
            fail(
                `The backup bundle schema version (${String(bundle['schemaVersion'])}) does not match the current store schema version (${String(FAMILY_OFFICE_SCHEMA_VERSION)}); restore it by opening the original store and re-exporting.`,
            );
        }
        if (!isRecord(bundle['tables']) || !isRecord(bundle['tableDigests'])) {
            fail('The backup bundle must carry tables and table digests.');
        }
        const tables = bundle['tables'];
        const tableDigests = bundle['tableDigests'];
        for (const table of BACKUP_TABLES) {
            if (!Array.isArray(tables[table])) {
                fail(`The backup bundle is missing table '${table}'.`);
            }
            const digest = tableDigests[table];
            if (typeof digest !== 'string' || !DIGEST_PATTERN.test(digest)) {
                fail(`The backup bundle is missing a digest for table '${table}'.`);
            }
            if (sha256Hex(canonical(tables[table])) !== digest) {
                fail(`The backup bundle table '${table}' failed its digest check.`);
            }
        }
        const expectedBundleDigest = sha256Hex(
            canonical({
                format: FAMILY_OFFICE_BACKUP_FORMAT,
                formatVersion: FAMILY_OFFICE_BACKUP_FORMAT_VERSION,
                schemaVersion: FAMILY_OFFICE_SCHEMA_VERSION,
                tables,
                tableDigests,
            }),
        );
        if (bundle['bundleDigest'] !== expectedBundleDigest) {
            fail('The backup bundle failed its bundle digest check.');
        }
        const artifacts = bundle['artifacts'];
        if (!Array.isArray(artifacts)) {
            fail('The backup bundle must carry an artifacts array.');
        }
        let artifactBytes = 0;
        for (const artifact of artifacts) {
            if (!isRecord(artifact)) {
                fail('Backup bundle artifacts must be objects.');
            }
            const digest = artifact['digest'];
            const content = artifact['contentBase64'];
            if (typeof digest !== 'string' || !DIGEST_PATTERN.test(digest)) {
                fail('Backup bundle artifacts must carry a SHA-256 digest.');
            }
            if (typeof content !== 'string') {
                fail('Backup bundle artifacts must carry base64 content.');
            }
            const bytes = Buffer.from(content, 'base64');
            artifactBytes += bytes.length;
            if (createHash('sha256').update(bytes).digest('hex') !== digest) {
                fail(`Backup bundle artifact '${digest}' failed its digest check.`);
            }
        }
        if (artifactBytes > FAMILY_OFFICE_STORE_LIMITS.maxBackupArtifactBytes) {
            fail('The backup bundle artifacts exceed the 64 MiB restore limit.');
        }
        const store = new FamilyOfficeStore(options);
        try {
            store.#restoreTables(tables);
            store.#restoreArtifacts(artifacts as Array<Record<string, unknown>>);
            const restored = store.exportState();
            for (const table of BACKUP_TABLES) {
                if (sha256Hex(canonical(restored.tables[table])) !== tableDigests[table]) {
                    fail(`Restored table '${table}' does not match the backup bundle.`);
                }
            }
            const violations = store.#foreignKeyViolations();
            if (violations.length > 0) {
                fail(`Restored store failed foreign-key checks: ${violations.join('; ')}`);
            }
            const rowCounts: Record<string, number> = {};
            for (const table of BACKUP_TABLES) {
                rowCounts[table] = (tables[table] as unknown[]).length;
            }
            return {
                catalogPath: store.#catalogPath,
                artifactDirectory: store.#artifactDirectory,
                bundleDigest: expectedBundleDigest,
                schemaVersion: FAMILY_OFFICE_SCHEMA_VERSION,
                rowCounts,
                artifactCount: artifacts.length,
            };
        } finally {
            store.close();
        }
    }

    #restoreTables(tables: Record<string, unknown>): void {
        this.#withWrite(() => {
            const insert = (
                table: string,
                columns: readonly string[],
                row: Record<string, unknown>,
            ): void => {
                const placeholders = columns.map(() => '?').join(', ');
                this.#database
                    .prepare(
                        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
                    )
                    .run(
                        ...columns.map(
                            (column) => (row[column] === undefined ? null : row[column]) as never,
                        ),
                    );
            };
            const rows = (table: string): Array<Record<string, unknown>> =>
                (tables[table] as Array<Record<string, unknown>>).map((row) => ({ ...row }));
            for (const row of rows('users')) {
                insert('users', ['id', 'display_name', 'role', 'created_at', 'created_by'], row);
            }
            for (const row of rows('family_members')) {
                insert(
                    'family_members',
                    [
                        'id',
                        'display_name',
                        'relationship',
                        'date_of_birth',
                        'created_at',
                        'provenance_json',
                    ],
                    row,
                );
            }
            for (const row of rows('institutions')) {
                insert('institutions', ['id', 'name', 'kind', 'country', 'created_at'], row);
            }
            for (const row of rows('accounts')) {
                insert(
                    'accounts',
                    [
                        'id',
                        'institution_id',
                        'owner_member_id',
                        'kind',
                        'display_name',
                        'currency',
                        'created_at',
                        'provenance_json',
                    ],
                    row,
                );
            }
            for (const row of rows('ownerships')) {
                insert('ownerships', ['member_id', 'account_id', 'share_bps', 'updated_at'], row);
            }
            for (const row of rows('instruments')) {
                insert(
                    'instruments',
                    [
                        'id',
                        'symbol',
                        'name',
                        'exchange',
                        'kind',
                        'isin',
                        'lot_size',
                        'tick_size_paise',
                        'created_at',
                    ],
                    row,
                );
            }
            for (const row of rows('holdings')) {
                insert(
                    'holdings',
                    ['account_id', 'instrument_id', 'quantity', 'as_of', 'updated_at'],
                    row,
                );
            }
            // Transactions carry a self-referencing correction link: insert
            // uncorrected rows first, then corrected rows once their target exists.
            const transactions = rows('transactions');
            const uncorrected = transactions.filter(
                (row) => row['corrected_by'] === null || row['corrected_by'] === undefined,
            );
            const corrected = transactions.filter(
                (row) => row['corrected_by'] !== null && row['corrected_by'] !== undefined,
            );
            const transactionColumns = [
                'id',
                'account_id',
                'instrument_id',
                'kind',
                'quantity',
                'amount_paise',
                'currency',
                'trade_date',
                'idempotency_key',
                'source',
                'source_record_id',
                'imported_at',
                'created_at',
                'corrected_by',
            ] as const;
            for (const row of [...uncorrected, ...corrected]) {
                insert('transactions', transactionColumns, row);
            }
            for (const row of rows('cash_accounts')) {
                insert(
                    'cash_accounts',
                    ['id', 'account_id', 'balance_paise', 'as_of', 'updated_at'],
                    row,
                );
            }
            for (const row of rows('cash_movements')) {
                insert(
                    'cash_movements',
                    [
                        'id',
                        'cash_account_id',
                        'direction',
                        'amount_paise',
                        'kind',
                        'occurred_at',
                        'idempotency_key',
                        'source',
                        'source_record_id',
                        'imported_at',
                        'created_at',
                    ],
                    row,
                );
            }
            for (const row of rows('reconciliation_findings')) {
                insert(
                    'reconciliation_findings',
                    [
                        'id',
                        'account_id',
                        'statement_id',
                        'severity',
                        'kind',
                        'status',
                        'detail_json',
                        'found_at',
                        'resolved_at',
                        'resolution_note',
                        'updated_at',
                    ],
                    row,
                );
            }
            for (const row of rows('cash_statements')) {
                insert(
                    'cash_statements',
                    [
                        'id',
                        'cash_account_id',
                        'statement_id',
                        'period_start',
                        'period_end',
                        'content_digest',
                        'source',
                        'received_at',
                    ],
                    row,
                );
            }
            for (const row of rows('transaction_corrections')) {
                insert(
                    'transaction_corrections',
                    [
                        'id',
                        'original_transaction_id',
                        'correction_transaction_id',
                        'reason',
                        'created_at',
                        'created_by',
                    ],
                    row,
                );
            }
            for (const row of rows('paper_portfolios')) {
                insert(
                    'paper_portfolios',
                    ['id', 'name', 'owner_member_id', 'config_json', 'created_at'],
                    row,
                );
            }
            for (const row of rows('paper_portfolio_snapshots')) {
                insert(
                    'paper_portfolio_snapshots',
                    [
                        'digest',
                        'portfolio_id',
                        'version',
                        'as_of',
                        'artifact_digest',
                        'relative_path',
                        'byte_length',
                        'recorded_at',
                        'supersedes_version',
                        'stored_at',
                    ],
                    row,
                );
            }
            for (const row of rows('research_records')) {
                insert(
                    'research_records',
                    [
                        'digest',
                        'record_id',
                        'version',
                        'title',
                        'kind',
                        'artifact_digest',
                        'relative_path',
                        'byte_length',
                        'recorded_at',
                        'supersedes_version',
                        'stored_at',
                    ],
                    row,
                );
            }
            for (const row of rows('backtest_run_registry')) {
                insert(
                    'backtest_run_registry',
                    [
                        'run_digest',
                        'configuration_id',
                        'engine_version',
                        'currency',
                        'portfolio_id',
                        'research_record_digest',
                        'registered_at',
                        'verified_at',
                    ],
                    row,
                );
            }
            for (const row of rows('sessions')) {
                insert(
                    'sessions',
                    ['id_hash', 'user_id', 'created_at', 'expires_at', 'revoked_at'],
                    row,
                );
            }
            for (const row of rows('audit_log')) {
                insert(
                    'audit_log',
                    [
                        'seq',
                        'occurred_at',
                        'actor_user_id',
                        'entity_type',
                        'entity_id',
                        'action',
                        'detail_json',
                        'detail_digest',
                    ],
                    row,
                );
            }
            for (const row of rows('store_meta')) {
                this.#database
                    .prepare(
                        'INSERT INTO store_meta (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
                    )
                    .run(String(row['key']), String(row['value_json']), String(row['updated_at']));
            }
        });
    }

    #restoreArtifacts(artifacts: ReadonlyArray<Record<string, unknown>>): void {
        for (const artifact of artifacts) {
            const digest = String(artifact['digest']);
            const relativePath = String(artifact['relativePath']);
            const bytes = Buffer.from(String(artifact['contentBase64']), 'base64');
            const destination = join(this.#artifactDirectory, relativePath);
            if (basename(destination) !== `${digest}.json`) {
                fail(`Backup bundle artifact path '${relativePath}' does not match its digest.`);
            }
            if (existsSync(destination)) {
                const existing = readFileSync(destination);
                if (createHash('sha256').update(existing).digest('hex') !== digest) {
                    fail(
                        `Restore refused: artifact '${relativePath}' already exists with different content.`,
                    );
                }
                continue;
            }
            const temporary = destination + '.tmp-' + randomUUID();
            const descriptor = openSync(temporary, 'wx', 0o600);
            try {
                writeFileSync(descriptor, bytes);
                fsyncSync(descriptor);
            } finally {
                closeSync(descriptor);
            }
            if (!publishFileNoClobberSync(temporary, destination, bytes)) {
                const existing = readFileSync(destination);
                if (createHash('sha256').update(existing).digest('hex') !== digest) {
                    fail(
                        `Restore refused: artifact '${relativePath}' already exists with different content.`,
                    );
                }
            }
            if (process.platform !== 'win32') {
                chmodSync(destination, 0o600);
            }
        }
    }

    close(): void {
        if (this.#closed) {
            return;
        }
        this.#closed = true;
        this.#database.close();
    }

    getSchemaVersion(): number {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT MAX(version) AS version FROM schema_migrations')
            .get() as {
            version: number | null;
        };
        return row.version ?? 0;
    }

    getStatus(): FamilyOfficeStatus {
        this.#requireOpen();
        const counts: Record<string, number> = {};
        for (const table of BACKUP_TABLES) {
            const row = this.#database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
                n: number;
            };
            counts[table] = row.n;
        }
        return {
            schemaVersion: this.getSchemaVersion(),
            catalogPath: this.#catalogPath,
            artifactDirectory: this.#artifactDirectory,
            counts,
        };
    }

    checkIntegrity(): { ok: boolean; messages: readonly string[] } {
        this.#requireOpen();
        const messages = this.#database
            .prepare('PRAGMA quick_check')
            .all()
            .map((row) => (row as { quick_check: string }).quick_check);
        return { ok: messages.length === 1 && messages[0] === 'ok', messages };
    }

    /** Full verification: SQLite integrity, foreign keys, and every referenced artifact re-verified by digest. */
    verifyIntegrity(): FamilyOfficeIntegrityReport {
        this.#requireOpen();
        const catalogErrors: string[] = [];
        const quickCheck = this.checkIntegrity();
        if (!quickCheck.ok) {
            catalogErrors.push(...quickCheck.messages);
        }
        const foreignKeyViolations = this.#foreignKeyViolations();
        const missingArtifacts: string[] = [];
        const corruptArtifacts: string[] = [];
        const referenced = new Set<string>();
        let verifiedArtifacts = 0;
        const checkArtifact = (
            relativePath: string,
            artifactDigest: string,
            recordDigest: string,
        ): void => {
            referenced.add(relativePath);
            const fullPath = join(this.#artifactDirectory, relativePath);
            if (!existsSync(fullPath)) {
                missingArtifacts.push(relativePath);
                return;
            }
            const bytes = readFileSync(fullPath);
            if (createHash('sha256').update(bytes).digest('hex') !== artifactDigest) {
                corruptArtifacts.push(relativePath);
                return;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(bytes.toString('utf8')) as unknown;
            } catch {
                corruptArtifacts.push(relativePath);
                return;
            }
            if (sha256Hex(canonical(parsed)) !== recordDigest) {
                corruptArtifacts.push(relativePath);
                return;
            }
            verifiedArtifacts += 1;
        };
        const snapshots = this.#database
            .prepare('SELECT digest, artifact_digest, relative_path FROM paper_portfolio_snapshots')
            .all() as Array<{ digest: string; artifact_digest: string; relative_path: string }>;
        for (const row of snapshots) {
            checkArtifact(row.relative_path, row.artifact_digest, row.digest);
        }
        const research = this.#database
            .prepare('SELECT digest, artifact_digest, relative_path FROM research_records')
            .all() as Array<{ digest: string; artifact_digest: string; relative_path: string }>;
        for (const row of research) {
            checkArtifact(row.relative_path, row.artifact_digest, row.digest);
        }
        const orphanArtifacts: string[] = [];
        const stagingFiles: string[] = [];
        for (const name of readdirSync(this.#artifactDirectory)) {
            if (name.includes('.tmp-')) {
                stagingFiles.push(name);
                continue;
            }
            if (!referenced.has(name)) {
                orphanArtifacts.push(name);
            }
        }
        const ok =
            catalogErrors.length === 0 &&
            foreignKeyViolations.length === 0 &&
            missingArtifacts.length === 0 &&
            corruptArtifacts.length === 0;
        return {
            ok,
            quickCheck: quickCheck.messages,
            foreignKeyViolations,
            catalogErrors,
            referencedArtifacts: referenced.size,
            verifiedArtifacts,
            missingArtifacts,
            corruptArtifacts,
            orphanArtifacts,
            stagingFiles,
        };
    }

    /**
     * Deterministic export of every table (rows ordered by primary
     * key, `schema_migrations` without its volatile `applied_at`),
     * used by backup and by the restart / round-trip tests.
     */
    exportState(): {
        schemaVersion: number;
        tables: Record<string, ReadonlyArray<Record<string, unknown>>>;
    } {
        this.#requireOpen();
        const tables: Record<string, ReadonlyArray<Record<string, unknown>>> = {};
        for (const table of BACKUP_TABLES) {
            const orderBy =
                TABLE_ORDER_BY[table] ?? fail(`No ordering is defined for table '${table}'.`);
            tables[table] = this.#database
                .prepare(`SELECT * FROM ${table} ORDER BY ${orderBy}`)
                .all();
        }
        const migrations = this.#database
            .prepare(
                'SELECT version, description, checksum FROM schema_migrations ORDER BY version',
            )
            .all() as Array<Record<string, unknown>>;
        tables['schema_migrations'] = migrations;
        return { schemaVersion: this.getSchemaVersion(), tables };
    }

    /**
     * Portable, digest-checked backup bundle. Refuses an existing
     * destination; writes via a temp file + fsync + rename at 0600.
     * Includes every referenced snapshot/research artifact inline so
     * a restore is self-contained.
     */
    createBackup(destinationPath: string): FamilyOfficeBackupSummary {
        this.#requireOpen();
        if (typeof destinationPath !== 'string' || !destinationPath.trim()) {
            fail('A backup destination path is required.');
        }
        const destination = resolve(destinationPath);
        if (existsSync(destination)) {
            fail('Backup refused: a file already exists at the destination path.');
        }
        const state = this.exportState();
        const tables: Record<string, unknown> = {};
        const tableDigests: Record<string, string> = {};
        const rowCounts: Record<string, number> = {};
        for (const table of BACKUP_TABLES) {
            tables[table] =
                state.tables[table] ?? fail(`Exported state is missing table '${table}'.`);
            tableDigests[table] = sha256Hex(canonical(state.tables[table]));
            rowCounts[table] = (
                state.tables[table] ?? fail(`Exported state is missing table '${table}'.`)
            ).length;
        }
        const bundleDigest = sha256Hex(
            canonical({
                format: FAMILY_OFFICE_BACKUP_FORMAT,
                formatVersion: FAMILY_OFFICE_BACKUP_FORMAT_VERSION,
                schemaVersion: FAMILY_OFFICE_SCHEMA_VERSION,
                tables,
                tableDigests,
            }),
        );
        const artifactPaths = new Set<string>();
        for (const row of state.tables['paper_portfolio_snapshots'] as Array<
            Record<string, unknown>
        >) {
            artifactPaths.add(String(row['relative_path']));
        }
        for (const row of state.tables['research_records'] as Array<Record<string, unknown>>) {
            artifactPaths.add(String(row['relative_path']));
        }
        const artifacts: Array<Record<string, unknown>> = [];
        let artifactBytes = 0;
        for (const relativePath of [...artifactPaths].sort()) {
            const bytes = readFileSync(join(this.#artifactDirectory, relativePath));
            artifactBytes += bytes.length;
            if (artifactBytes > FAMILY_OFFICE_STORE_LIMITS.maxBackupArtifactBytes) {
                fail('Backup refused: referenced artifacts exceed the 64 MiB backup limit.');
            }
            artifacts.push({
                digest: createHash('sha256').update(bytes).digest('hex'),
                relativePath,
                byteLength: bytes.length,
                contentBase64: bytes.toString('base64'),
            });
        }
        const bundle = {
            format: FAMILY_OFFICE_BACKUP_FORMAT,
            formatVersion: FAMILY_OFFICE_BACKUP_FORMAT_VERSION,
            exportedAt: new Date().toISOString(),
            schemaVersion: FAMILY_OFFICE_SCHEMA_VERSION,
            tables,
            tableDigests,
            bundleDigest,
            artifacts,
        };
        const serialized = JSON.stringify(bundle);
        if (Buffer.byteLength(serialized, 'utf8') > FAMILY_OFFICE_STORE_LIMITS.maxBackupBytes) {
            fail('Backup refused: the bundle exceeds the 128 MiB backup limit.');
        }
        mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
        const temporary = destination + '.tmp-' + randomUUID();
        const descriptor = openSync(temporary, 'wx', 0o600);
        try {
            writeFileSync(descriptor, serialized, 'utf8');
            fsyncSync(descriptor);
        } finally {
            closeSync(descriptor);
        }
        if (!publishFileNoClobberSync(temporary, destination, Buffer.from(serialized, 'utf8'))) {
            fail('Backup destination already exists; backups are never overwritten.');
        }
        if (process.platform !== 'win32') {
            chmodSync(destination, 0o600);
        }
        const bytes = statSync(destination).size;
        return {
            path: destination,
            bytes,
            bundleDigest,
            schemaVersion: FAMILY_OFFICE_SCHEMA_VERSION,
            exportedAt: bundle.exportedAt,
            rowCounts,
            artifactCount: artifacts.length,
        };
    }

    #requireOpen(): void {
        if (this.#closed) {
            fail('The family-office store is closed.');
        }
    }

    #secureFilePermissions(): void {
        if (process.platform === 'win32') {
            return;
        }
        for (const filePath of [
            this.#catalogPath,
            this.#catalogPath + '-wal',
            this.#catalogPath + '-shm',
            this.#catalogPath + '-journal',
        ]) {
            if (existsSync(filePath)) {
                chmodSync(filePath, 0o600);
            }
        }
    }

    #foreignKeyViolations(): string[] {
        const rows = this.#database.prepare('PRAGMA foreign_key_check').all() as Array<
            Record<string, unknown>
        >;
        return rows.map(
            (row) => `${String(row['table'])}.${String(row['fkid'])} row ${String(row['rowid'])}`,
        );
    }

    #assertForeignKeys(): void {
        const violations = this.#foreignKeyViolations();
        if (violations.length > 0) {
            throw new Error(
                `Family-office catalog failed foreign-key checks: ${violations.join('; ')}`,
            );
        }
    }

    #seedStoreMeta(): void {
        const now = new Date().toISOString();
        this.#database
            .prepare(
                'INSERT OR IGNORE INTO store_meta (key, value_json, updated_at) VALUES (?, ?, ?)',
            )
            .run('store_format', JSON.stringify('PFO-FAMILY-OFFICE-STORE'), now);
        this.#database
            .prepare(
                'INSERT OR IGNORE INTO store_meta (key, value_json, updated_at) VALUES (?, ?, ?)',
            )
            .run('schema_version', JSON.stringify(FAMILY_OFFICE_SCHEMA_VERSION), now);
    }

    #applyMigrations(): void {
        const hasTable = this.#database
            .prepare(
                "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
            )
            .get() as { n: number };
        let migrationsTableExists = hasTable.n > 0;
        const userVersion = this.#database.prepare('PRAGMA user_version').get() as {
            user_version: number;
        };
        if (!migrationsTableExists) {
            if (userVersion.user_version !== 0) {
                throw new Error(
                    `Family-office catalog has user_version ${String(userVersion.user_version)} but no schema_migrations table; the catalog is corrupt.`,
                );
            }
        } else {
            const applied = this.#database
                .prepare('SELECT version, checksum FROM schema_migrations ORDER BY version')
                .all() as Array<{ version: number; checksum: string }>;
            for (const row of applied) {
                const known = FAMILY_OFFICE_MIGRATIONS.find((m) => m.version === row.version);
                if (!known) {
                    throw new Error(
                        `Family-office catalog has unknown applied migration v${String(row.version)}; this build cannot open it.`,
                    );
                }
                if (migrationChecksum(known) !== row.checksum) {
                    throw new Error(
                        `Family-office catalog migration v${String(row.version)} failed its checksum; the catalog is corrupt.`,
                    );
                }
            }
            if (userVersion.user_version > FAMILY_OFFICE_SCHEMA_VERSION) {
                throw new Error(
                    `Family-office catalog schema v${String(userVersion.user_version)} is newer than this build (v${String(FAMILY_OFFICE_SCHEMA_VERSION)}).`,
                );
            }
        }
        for (const migration of FAMILY_OFFICE_MIGRATIONS) {
            let already = 0;
            if (migrationsTableExists) {
                already = (
                    this.#database
                        .prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version = ?')
                        .get(migration.version) as { n: number }
                ).n;
            }
            if (already > 0) {
                continue;
            }
            this.#database.exec('BEGIN IMMEDIATE');
            try {
                for (const statement of migration.statements) {
                    this.#database.exec(statement);
                }
                migrationsTableExists = true;
                this.#database
                    .prepare(
                        'INSERT INTO schema_migrations (version, description, checksum, applied_at) VALUES (?, ?, ?, ?)',
                    )
                    .run(
                        migration.version,
                        migration.description,
                        migrationChecksum(migration),
                        new Date().toISOString(),
                    );
                this.#database.exec(`PRAGMA user_version = ${String(migration.version)}`);
                this.#database.exec('COMMIT');
            } catch (error) {
                this.#database.exec('ROLLBACK');
                throw error;
            }
        }
    }

    #withWrite<T>(fn: () => T): T {
        this.#requireOpen();
        if (this.#writeDepth > 0) {
            return fn();
        }
        this.#database.exec('BEGIN IMMEDIATE');
        this.#writeDepth = 1;
        try {
            const result = fn();
            this.#database.exec('COMMIT');
            this.#writeDepth = 0;
            return result;
        } catch (error) {
            try {
                this.#database.exec('ROLLBACK');
            } catch {
                /* preserve the original error */
            }
            this.#writeDepth = 0;
            throw error;
        }
    }

    #requireWrite(): void {
        if (this.#writeDepth === 0) {
            fail('Internal error: write attempted outside a transaction.');
        }
    }

    #audit(
        actorUserId: string | null,
        entityType: string,
        entityId: string,
        action: string,
        detail: unknown,
    ): void {
        this.#requireWrite();
        const detailJson = canonical(detail);
        this.#database
            .prepare(
                'INSERT INTO audit_log (occurred_at, actor_user_id, entity_type, entity_id, action, detail_json, detail_digest) VALUES (?, ?, ?, ?, ?, ?, ?)',
            )
            .run(
                new Date().toISOString(),
                actorUserId,
                entityType,
                entityId,
                action,
                detailJson,
                sha256Hex(detailJson),
            );
    }

    #requireRow(
        table: string,
        idColumn: string,
        id: string,
        label: string,
    ): Record<string, unknown> {
        const row = this.#database
            .prepare(`SELECT * FROM ${table} WHERE ${idColumn} = ?`)
            .get(id) as Record<string, unknown> | undefined;
        if (!row) {
            fail(`${label} '${id}' does not exist.`);
        }
        return row;
    }

    /** Monotonic stored-at timestamp for versioned rows (never moves backwards within a lineage). */
    #monotonicStoredAt(previousStoredAt: string | null): string {
        const now = new Date().toISOString();
        if (previousStoredAt && now <= previousStoredAt) {
            return new Date(Date.parse(previousStoredAt) + 1).toISOString();
        }
        return now;
    }

    /**
     * Publish a content-addressed artifact (temp file + fsync + hard
     * link, 0600). The link never clobbers an existing destination, so
     * a concurrent or pre-planted file cannot be silently replaced.
     * Returns the relative path. Re-publishing the identical bytes is
     * idempotent; different bytes under the same digest are refused.
     */
    #publishArtifact(canonicalJson: string, digest: string): string {
        const bytes = Buffer.from(canonicalJson, 'utf8');
        if (bytes.length > FAMILY_OFFICE_STORE_LIMITS.maxArtifactBytes) {
            fail('Artifact exceeds the 16 MiB per-artifact limit.');
        }
        const relativePath = `${digest}.json`;
        const destination = join(this.#artifactDirectory, relativePath);
        if (existsSync(destination)) {
            const existing = readFileSync(destination);
            if (createHash('sha256').update(existing).digest('hex') !== digest) {
                fail(`Artifact '${relativePath}' already exists with different content.`);
            }
            return relativePath;
        }
        const temporary = destination + '.tmp-' + randomUUID();
        const descriptor = openSync(temporary, 'wx', 0o600);
        try {
            writeFileSync(descriptor, bytes);
            fsyncSync(descriptor);
        } finally {
            closeSync(descriptor);
        }
        if (!publishFileNoClobberSync(temporary, destination, bytes)) {
            const existing = readFileSync(destination);
            if (createHash('sha256').update(existing).digest('hex') !== digest) {
                fail(`Artifact '${relativePath}' already exists with different content.`);
            }
        }
        if (process.platform !== 'win32') {
            chmodSync(destination, 0o600);
        }
        this.#faultInjector?.('artifact-published');
        return relativePath;
    }

    #readArtifact(relativePath: string, artifactDigest: string, recordDigest: string): unknown {
        const fullPath = join(this.#artifactDirectory, relativePath);
        if (!existsSync(fullPath)) {
            fail(`Artifact '${relativePath}' is missing.`);
        }
        const bytes = readFileSync(fullPath);
        if (createHash('sha256').update(bytes).digest('hex') !== artifactDigest) {
            fail(`Artifact '${relativePath}' failed its digest check.`);
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(bytes.toString('utf8')) as unknown;
        } catch {
            fail(`Artifact '${relativePath}' is not valid JSON.`);
        }
        if (sha256Hex(canonical(parsed)) !== recordDigest) {
            fail(`Artifact '${relativePath}' does not match its catalog record digest.`);
        }
        return parsed;
    }

    // -- Users -------------------------------------------------------------
    //
    // Users are identity / attribution records only. No credential
    // material is stored here: operator authentication remains the
    // environment operator token (see `scripts/dashboard/operator-auth.mjs`,
    // decisions D-1/D-2). A user row exists so audit entries and session
    // ownership have a stable, foreign-keyed identity.

    createUser(input: CreateUserInput, actorUserId?: string | null): FamilyOfficeUser {
        if (!isRecord(input)) {
            fail('CreateUser input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'User id');
        const displayName = requireNonEmptyString(input.displayName, 'User display name');
        const role = requireEnum(input.role, ['operator', 'viewer'] as const, 'User role');
        const createdBy = optionalId(input.createdBy ?? null, 'Created-by user id');
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            if (createdBy !== null) {
                this.#requireRow('users', 'id', createdBy, 'User');
            }
            this.#database
                .prepare(
                    'INSERT INTO users (id, display_name, role, created_at, created_by) VALUES (?, ?, ?, ?, ?)',
                )
                .run(id, displayName, role, createdAt, createdBy);
            this.#audit(actorUserId ?? null, 'user', id, 'create', { displayName, role });
            return { id, displayName, role, createdAt, createdBy };
        });
    }

    getUser(id: string): FamilyOfficeUser | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(requireId(id, 'User id')) as Record<string, unknown> | undefined;
        return row ? userFromRow(row) : null;
    }

    listUsers(): readonly FamilyOfficeUser[] {
        this.#requireOpen();
        return (
            this.#database.prepare('SELECT * FROM users ORDER BY id').all() as Array<
                Record<string, unknown>
            >
        ).map(userFromRow);
    }

    // -- Sessions ----------------------------------------------------------
    //
    // Browser sessions (see `scripts/dashboard/operator-session.mjs`):
    // 30-minute absolute TTL, no sliding renewal, no refresh endpoint.
    // Only the SHA-256 of the session id is stored — the raw id is
    // returned exactly once, at creation, and is never logged or
    // persisted. Revocation is a soft timestamp; rows past expiry are
    // removed by `purgeExpiredSessions()` (session hygiene, not a
    // financial-record deletion).

    createSession(
        userId: string,
        options?: { ttlMs?: number; expiresAt?: string },
    ): FamilyOfficeSession {
        const user = requireId(userId, 'User id');
        const now = new Date();
        let expiresAt: string;
        if (options?.expiresAt !== undefined) {
            expiresAt = requireIsoTimestamp(options.expiresAt, 'Session expiresAt');
            if (Date.parse(expiresAt) <= now.getTime()) {
                fail('Session expiresAt must be in the future.');
            }
        } else {
            const ttlMs =
                options?.ttlMs === undefined
                    ? FAMILY_OFFICE_STORE_LIMITS.defaultSessionTtlMs
                    : requireSafeInteger(
                          options.ttlMs,
                          'Session TTL',
                          1,
                          FAMILY_OFFICE_STORE_LIMITS.maxSessionTtlMs,
                      );
            expiresAt = new Date(now.getTime() + ttlMs).toISOString();
        }
        const sessionId = randomBytes(32).toString('base64url');
        const idHash = sha256Hex(sessionId);
        const createdAt = now.toISOString();
        return this.#withWrite(() => {
            this.#requireRow('users', 'id', user, 'User');
            this.#database
                .prepare(
                    'INSERT INTO sessions (id_hash, user_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)',
                )
                .run(idHash, user, createdAt, expiresAt);
            this.#audit(user, 'session', idHash, 'create', { expiresAt });
            return { sessionId, userId: user, createdAt, expiresAt };
        });
    }

    validateSession(sessionId: string): ValidatedFamilyOfficeSession | null {
        this.#requireOpen();
        if (typeof sessionId !== 'string' || !sessionId) {
            return null;
        }
        const idHash = sha256Hex(sessionId);
        const row = this.#database
            .prepare('SELECT * FROM sessions WHERE id_hash = ?')
            .get(idHash) as SessionRow | undefined;
        if (!row) {
            return null;
        }
        if (
            row.id_hash.length !== idHash.length ||
            !timingSafeEqual(Buffer.from(row.id_hash, 'utf8'), Buffer.from(idHash, 'utf8'))
        ) {
            return null;
        }
        if (row.revoked_at !== null) {
            return null;
        }
        if (Date.parse(row.expires_at) <= Date.now()) {
            return null;
        }
        return { userId: row.user_id, createdAt: row.created_at, expiresAt: row.expires_at };
    }

    revokeSession(sessionId: string, actorUserId?: string | null): boolean {
        this.#requireOpen();
        if (typeof sessionId !== 'string' || !sessionId) {
            return false;
        }
        const idHash = sha256Hex(sessionId);
        return this.#withWrite(() => {
            const row = this.#database
                .prepare('SELECT * FROM sessions WHERE id_hash = ?')
                .get(idHash) as SessionRow | undefined;
            if (!row || row.revoked_at !== null) {
                return false;
            }
            this.#database
                .prepare('UPDATE sessions SET revoked_at = ? WHERE id_hash = ?')
                .run(new Date().toISOString(), idHash);
            this.#audit(actorUserId ?? null, 'session', idHash, 'revoke', { userId: row.user_id });
            return true;
        });
    }

    purgeExpiredSessions(now?: string, actorUserId?: string | null): number {
        const at =
            now === undefined ? new Date().toISOString() : requireIsoTimestamp(now, 'Purge time');
        return this.#withWrite(() => {
            const result = this.#database
                .prepare('DELETE FROM sessions WHERE expires_at < ?')
                .run(at);
            const count = Number(result.changes);
            if (count > 0) {
                this.#audit(actorUserId ?? null, 'session', '*', 'purge-expired', {
                    purged: count,
                    at,
                });
            }
            return count;
        });
    }

    // -- Family members ----------------------------------------------------

    createFamilyMember(input: CreateFamilyMemberInput, actorUserId?: string | null): FamilyMember {
        if (!isRecord(input)) {
            fail('CreateFamilyMember input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Family member id');
        const displayName = requireNonEmptyString(input.displayName, 'Family member display name');
        const relationship = requireEnum(
            input.relationship,
            ['self', 'spouse', 'child', 'parent', 'other'] as const,
            'Family member relationship',
        );
        const dateOfBirth =
            input.dateOfBirth === undefined || input.dateOfBirth === null
                ? null
                : requireDateOnly(input.dateOfBirth, 'Family member date of birth');
        const provenance = requireProvenance(input.provenance);
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            this.#database
                .prepare(
                    'INSERT INTO family_members (id, display_name, relationship, date_of_birth, created_at, provenance_json) VALUES (?, ?, ?, ?, ?, ?)',
                )
                .run(id, displayName, relationship, dateOfBirth, createdAt, canonical(provenance));
            this.#audit(actorUserId ?? null, 'family_member', id, 'create', {
                displayName,
                relationship,
            });
            return { id, displayName, relationship, dateOfBirth, createdAt, provenance };
        });
    }

    getFamilyMember(id: string): FamilyMember | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM family_members WHERE id = ?')
            .get(requireId(id, 'Family member id')) as Record<string, unknown> | undefined;
        return row ? memberFromRow(row) : null;
    }

    listFamilyMembers(): readonly FamilyMember[] {
        this.#requireOpen();
        return (
            this.#database.prepare('SELECT * FROM family_members ORDER BY id').all() as Array<
                Record<string, unknown>
            >
        ).map(memberFromRow);
    }

    // -- Institutions and accounts ------------------------------------------

    createInstitution(input: CreateInstitutionInput, actorUserId?: string | null): Institution {
        if (!isRecord(input)) {
            fail('CreateInstitution input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Institution id');
        const name = requireNonEmptyString(input.name, 'Institution name');
        const kind = requireEnum(
            input.kind,
            ['bank', 'broker', 'mutual-fund', 'insurer', 'other'] as const,
            'Institution kind',
        );
        const country =
            input.country === undefined
                ? 'IN'
                : requireNonEmptyString(input.country, 'Institution country');
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            this.#database
                .prepare(
                    'INSERT INTO institutions (id, name, kind, country, created_at) VALUES (?, ?, ?, ?, ?)',
                )
                .run(id, name, kind, country, createdAt);
            this.#audit(actorUserId ?? null, 'institution', id, 'create', { name, kind });
            return { id, name, kind, country, createdAt };
        });
    }

    listInstitutions(): readonly Institution[] {
        this.#requireOpen();
        return (
            this.#database.prepare('SELECT * FROM institutions ORDER BY id').all() as Array<
                Record<string, unknown>
            >
        ).map(institutionFromRow);
    }

    createAccount(input: CreateAccountInput, actorUserId?: string | null): FamilyOfficeAccount {
        if (!isRecord(input)) {
            fail('CreateAccount input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Account id');
        const institutionId = requireId(input.institutionId, 'Institution id');
        const ownerMemberId = requireId(input.ownerMemberId, 'Owner member id');
        const kind = requireEnum(
            input.kind,
            [
                'savings',
                'current',
                'demat',
                'trading',
                'mutual-fund',
                'ppf',
                'nps',
                'other',
            ] as const,
            'Account kind',
        );
        const displayName = requireNonEmptyString(input.displayName, 'Account display name');
        const provenance = requireProvenance(input.provenance);
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            this.#requireRow('institutions', 'id', institutionId, 'Institution');
            this.#requireRow('family_members', 'id', ownerMemberId, 'Family member');
            this.#database
                .prepare(
                    'INSERT INTO accounts (id, institution_id, owner_member_id, kind, display_name, currency, created_at, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(
                    id,
                    institutionId,
                    ownerMemberId,
                    kind,
                    displayName,
                    'INR',
                    createdAt,
                    canonical(provenance),
                );
            this.#audit(actorUserId ?? null, 'account', id, 'create', {
                institutionId,
                ownerMemberId,
                kind,
            });
            return {
                id,
                institutionId,
                ownerMemberId,
                kind,
                displayName,
                currency: 'INR' as const,
                createdAt,
                provenance,
            };
        });
    }

    getAccount(id: string): FamilyOfficeAccount | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM accounts WHERE id = ?')
            .get(requireId(id, 'Account id')) as Record<string, unknown> | undefined;
        return row ? accountFromRow(row) : null;
    }

    listAccounts(): readonly FamilyOfficeAccount[] {
        this.#requireOpen();
        return (
            this.#database.prepare('SELECT * FROM accounts ORDER BY id').all() as Array<
                Record<string, unknown>
            >
        ).map(accountFromRow);
    }

    /**
     * Set a member's ownership share of an account (basis points).
     * The total across all owners of one account must stay at or
     * below 10000 bps; the check and the upsert commit atomically.
     */
    setOwnership(
        memberId: string,
        accountId: string,
        shareBps: number,
        actorUserId?: string | null,
    ): Ownership {
        const member = requireId(memberId, 'Family member id');
        const account = requireId(accountId, 'Account id');
        const share = requireSafeInteger(shareBps, 'Ownership share', 0, 10000);
        return this.#withWrite(() => {
            this.#requireRow('family_members', 'id', member, 'Family member');
            this.#requireRow('accounts', 'id', account, 'Account');
            const updatedAt = new Date().toISOString();
            this.#database
                .prepare(
                    'INSERT INTO ownerships (member_id, account_id, share_bps, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(member_id, account_id) DO UPDATE SET share_bps = excluded.share_bps, updated_at = excluded.updated_at',
                )
                .run(member, account, share, updatedAt);
            const total = this.#database
                .prepare(
                    'SELECT COALESCE(SUM(share_bps), 0) AS total FROM ownerships WHERE account_id = ?',
                )
                .get(account) as { total: number };
            if (total.total > 10000) {
                fail(
                    `Ownership shares for account '${account}' total ${String(total.total)} bps, over the 10000 bps limit.`,
                );
            }
            this.#audit(actorUserId ?? null, 'ownership', `${member}:${account}`, 'set', {
                shareBps: share,
            });
            return { memberId: member, accountId: account, shareBps: share, updatedAt };
        });
    }

    getOwnerships(accountId: string): readonly Ownership[] {
        this.#requireOpen();
        const account = requireId(accountId, 'Account id');
        return (
            this.#database
                .prepare('SELECT * FROM ownerships WHERE account_id = ? ORDER BY member_id')
                .all(account) as Array<Record<string, unknown>>
        ).map((row) => ({
            memberId: String(row['member_id']),
            accountId: String(row['account_id']),
            shareBps: Number(row['share_bps']),
            updatedAt: String(row['updated_at']),
        }));
    }

    // -- Instruments and holdings -------------------------------------------

    createInstrument(input: CreateInstrumentInput, actorUserId?: string | null): Instrument {
        if (!isRecord(input)) {
            fail('CreateInstrument input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Instrument id');
        const symbol = requireNonEmptyString(input.symbol, 'Instrument symbol');
        const name = requireNonEmptyString(input.name, 'Instrument name');
        const kind = requireEnum(
            input.kind,
            ['equity', 'mutual-fund', 'etf', 'bond', 'other'] as const,
            'Instrument kind',
        );
        const isin = optionalNonEmptyString(input.isin ?? null, 'Instrument ISIN');
        const lotSize = requireSafeInteger(input.lotSize, 'Lot size', 1);
        const tickSizePaise = requireSafeInteger(input.tickSizePaise, 'Tick size (paise)', 1);
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            this.#database
                .prepare(
                    'INSERT INTO instruments (id, symbol, name, exchange, kind, isin, lot_size, tick_size_paise, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(id, symbol, name, 'NSE', kind, isin, lotSize, tickSizePaise, createdAt);
            this.#audit(actorUserId ?? null, 'instrument', id, 'create', { symbol, kind });
            return {
                id,
                symbol,
                name,
                exchange: 'NSE' as const,
                kind,
                isin,
                lotSize,
                tickSizePaise,
                createdAt,
            };
        });
    }

    getInstrument(id: string): Instrument | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM instruments WHERE id = ?')
            .get(requireId(id, 'Instrument id')) as Record<string, unknown> | undefined;
        return row ? instrumentFromRow(row) : null;
    }

    /**
     * Record a holding as of a point in time. Holdings are derived
     * state (a zero holding stays a zero row — nothing is deleted).
     */
    upsertHolding(
        accountId: string,
        instrumentId: string,
        quantity: number,
        asOf: string,
        actorUserId?: string | null,
    ): Holding {
        const account = requireId(accountId, 'Account id');
        const instrument = requireId(instrumentId, 'Instrument id');
        const qty = requireSafeInteger(quantity, 'Holding quantity', 0);
        const asOfTs = requireIsoTimestamp(asOf, 'Holding asOf');
        return this.#withWrite(() => {
            this.#requireRow('accounts', 'id', account, 'Account');
            this.#requireRow('instruments', 'id', instrument, 'Instrument');
            const updatedAt = new Date().toISOString();
            this.#database
                .prepare(
                    'INSERT INTO holdings (account_id, instrument_id, quantity, as_of, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, instrument_id) DO UPDATE SET quantity = excluded.quantity, as_of = excluded.as_of, updated_at = excluded.updated_at',
                )
                .run(account, instrument, qty, asOfTs, updatedAt);
            this.#audit(actorUserId ?? null, 'holding', `${account}:${instrument}`, 'upsert', {
                quantity: qty,
                asOf: asOfTs,
            });
            return {
                accountId: account,
                instrumentId: instrument,
                quantity: qty,
                asOf: asOfTs,
                updatedAt,
            };
        });
    }

    getHoldings(accountId: string): readonly Holding[] {
        this.#requireOpen();
        const account = requireId(accountId, 'Account id');
        return (
            this.#database
                .prepare('SELECT * FROM holdings WHERE account_id = ? ORDER BY instrument_id')
                .all(account) as Array<Record<string, unknown>>
        ).map((row) => ({
            accountId: String(row['account_id']),
            instrumentId: String(row['instrument_id']),
            quantity: Number(row['quantity']),
            asOf: String(row['as_of']),
            updatedAt: String(row['updated_at']),
        }));
    }

    // -- Transactions ------------------------------------------------------
    //
    // Transactions are immutable evidence. Replaying the same
    // idempotency key with the identical business payload returns the
    // stored row (idempotent); the same key with a different payload
    // is a conflict and is refused. Corrections never rewrite a row:
    // see `recordTransactionCorrection()`.

    #transactionBusinessKey(input: RecordTransactionInput): Record<string, unknown> {
        return {
            accountId: input.accountId,
            instrumentId: input.instrumentId ?? null,
            kind: input.kind,
            quantity: input.quantity,
            amountPaise: input.amountPaise,
            tradeDate: input.tradeDate,
            source: input.source,
            sourceRecordId: input.sourceRecordId ?? null,
        };
    }

    recordTransaction(
        input: RecordTransactionInput,
        actorUserId?: string | null,
    ): FamilyOfficeTransaction {
        if (!isRecord(input)) {
            fail('RecordTransaction input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Transaction id');
        const accountId = requireId(input.accountId, 'Account id');
        const instrumentId = optionalId(input.instrumentId ?? null, 'Instrument id');
        const kind = requireEnum(
            input.kind,
            [
                'buy',
                'sell',
                'dividend',
                'interest',
                'fee',
                'tax',
                'transfer-in',
                'transfer-out',
                'deposit',
                'withdrawal',
            ] as const,
            'Transaction kind',
        );
        const quantity = requireSafeInteger(input.quantity, 'Transaction quantity', 0);
        const amountPaise = requirePaise(input.amountPaise, 'Transaction amount (paise)');
        const tradeDate = requireDateOnly(input.tradeDate, 'Transaction trade date');
        const idempotencyKey = requireNonEmptyString(
            input.idempotencyKey,
            'Transaction idempotency key',
        );
        const source = requireNonEmptyString(input.source, 'Transaction source');
        const sourceRecordId = optionalNonEmptyString(
            input.sourceRecordId ?? null,
            'Transaction source record id',
        );
        const importedAt =
            input.importedAt === undefined
                ? new Date().toISOString()
                : requireIsoTimestamp(input.importedAt, 'Imported at');
        const createdAt = new Date().toISOString();
        const business = this.#transactionBusinessKey({
            ...input,
            instrumentId,
            sourceRecordId,
        });
        return this.#withWrite(() => {
            this.#requireRow('accounts', 'id', accountId, 'Account');
            if (instrumentId !== null) {
                this.#requireRow('instruments', 'id', instrumentId, 'Instrument');
            }
            const existing = this.#database
                .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
                .get(idempotencyKey) as Record<string, unknown> | undefined;
            if (existing) {
                const existingBusiness = {
                    accountId: existing['account_id'],
                    instrumentId: existing['instrument_id'],
                    kind: existing['kind'],
                    quantity: existing['quantity'],
                    amountPaise: existing['amount_paise'],
                    tradeDate: existing['trade_date'],
                    source: existing['source'],
                    sourceRecordId: existing['source_record_id'],
                };
                if (canonical(existingBusiness) !== canonical(business)) {
                    fail(
                        `Transaction idempotency key '${idempotencyKey}' already exists with a different payload.`,
                    );
                }
                return transactionFromRow(existing);
            }
            const byId = this.#database
                .prepare('SELECT * FROM transactions WHERE id = ?')
                .get(id) as Record<string, unknown> | undefined;
            if (byId) {
                fail(`Transaction id '${id}' already exists.`);
            }
            this.#database
                .prepare(
                    'INSERT INTO transactions (id, account_id, instrument_id, kind, quantity, amount_paise, currency, trade_date, idempotency_key, source, source_record_id, imported_at, created_at, corrected_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
                )
                .run(
                    id,
                    accountId,
                    instrumentId,
                    kind,
                    quantity,
                    amountPaise,
                    'INR',
                    tradeDate,
                    idempotencyKey,
                    source,
                    sourceRecordId,
                    importedAt,
                    createdAt,
                );
            this.#audit(actorUserId ?? null, 'transaction', id, 'record', {
                accountId,
                kind,
                amountPaise,
                idempotencyKey,
            });
            return {
                id,
                accountId,
                instrumentId,
                kind,
                quantity,
                amountPaise,
                currency: 'INR' as const,
                tradeDate,
                idempotencyKey,
                source,
                sourceRecordId,
                importedAt,
                createdAt,
                correctedBy: null,
            };
        });
    }

    getTransaction(id: string): FamilyOfficeTransaction | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM transactions WHERE id = ?')
            .get(requireId(id, 'Transaction id')) as Record<string, unknown> | undefined;
        return row ? transactionFromRow(row) : null;
    }

    listTransactions(accountId: string): readonly FamilyOfficeTransaction[] {
        this.#requireOpen();
        const account = requireId(accountId, 'Account id');
        return (
            this.#database
                .prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY trade_date, id')
                .all(account) as Array<Record<string, unknown>>
        ).map(transactionFromRow);
    }

    /**
     * Correct a transaction without rewriting history: the correction
     * is a new transaction (recorded with its own idempotency key),
     * linked from the original via `transaction_corrections`, and the
     * original's `corrected_by` pointer is the only column the
     * immutability trigger allows to change.
     */
    recordTransactionCorrection(
        originalTransactionId: string,
        correction: RecordTransactionInput,
        reason: string,
        actorUserId?: string | null,
    ): TransactionCorrection {
        const originalId = requireId(originalTransactionId, 'Original transaction id');
        const reasonText = requireNonEmptyString(reason, 'Correction reason');
        const correctionId =
            correction.id === undefined
                ? randomUUID()
                : requireId(correction.id, 'Correction transaction id');
        return this.#withWrite(() => {
            const original = this.#requireRow('transactions', 'id', originalId, 'Transaction');
            if (original['corrected_by'] !== null && original['corrected_by'] !== undefined) {
                fail(`Transaction '${originalId}' already has a correction.`);
            }
            const recorded = this.recordTransaction(
                { ...correction, id: correctionId },
                actorUserId ?? null,
            );
            const id = randomUUID();
            const createdAt = new Date().toISOString();
            this.#database
                .prepare(
                    'INSERT INTO transaction_corrections (id, original_transaction_id, correction_transaction_id, reason, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
                )
                .run(id, originalId, recorded.id, reasonText, createdAt, actorUserId ?? null);
            this.#database
                .prepare('UPDATE transactions SET corrected_by = ? WHERE id = ?')
                .run(recorded.id, originalId);
            this.#audit(actorUserId ?? null, 'transaction_correction', id, 'record', {
                originalTransactionId: originalId,
                correctionTransactionId: recorded.id,
                reason: reasonText,
            });
            return {
                id,
                originalTransactionId: originalId,
                correctionTransactionId: recorded.id,
                reason: reasonText,
                createdAt,
                createdBy: actorUserId ?? null,
            };
        });
    }

    // -- Cash accounts and movements ---------------------------------------
    //
    // A movement and its balance update commit in one transaction.
    // An outward movement that would take the balance below zero is
    // refused — cash balances never go negative. Movements are
    // immutable and idempotent on their idempotency key, like
    // transactions; a correction is a new offsetting movement.

    createCashAccount(
        accountId: string,
        initialBalancePaise: number,
        asOf: string,
        actorUserId?: string | null,
    ): CashAccount {
        const account = requireId(accountId, 'Account id');
        const balance = requirePaise(initialBalancePaise, 'Initial cash balance (paise)');
        const asOfTs = requireIsoTimestamp(asOf, 'Cash account asOf');
        const id = randomUUID();
        const updatedAt = new Date().toISOString();
        return this.#withWrite(() => {
            this.#requireRow('accounts', 'id', account, 'Account');
            this.#database
                .prepare(
                    'INSERT INTO cash_accounts (id, account_id, balance_paise, as_of, updated_at) VALUES (?, ?, ?, ?, ?)',
                )
                .run(id, account, balance, asOfTs, updatedAt);
            this.#audit(actorUserId ?? null, 'cash_account', id, 'create', {
                accountId: account,
                balancePaise: balance,
            });
            return { id, accountId: account, balancePaise: balance, asOf: asOfTs, updatedAt };
        });
    }

    getCashAccount(id: string): CashAccount | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM cash_accounts WHERE id = ?')
            .get(requireId(id, 'Cash account id')) as Record<string, unknown> | undefined;
        return row
            ? {
                  id: String(row['id']),
                  accountId: String(row['account_id']),
                  balancePaise: Number(row['balance_paise']),
                  asOf: String(row['as_of']),
                  updatedAt: String(row['updated_at']),
              }
            : null;
    }

    getCashAccountByAccount(accountId: string): CashAccount | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM cash_accounts WHERE account_id = ?')
            .get(requireId(accountId, 'Account id')) as Record<string, unknown> | undefined;
        return row
            ? {
                  id: String(row['id']),
                  accountId: String(row['account_id']),
                  balancePaise: Number(row['balance_paise']),
                  asOf: String(row['as_of']),
                  updatedAt: String(row['updated_at']),
              }
            : null;
    }

    recordCashMovement(
        input: RecordCashMovementInput,
        actorUserId?: string | null,
    ): { movement: CashMovement; balancePaise: number } {
        if (!isRecord(input)) {
            fail('RecordCashMovement input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Cash movement id');
        const cashAccountId = requireId(input.cashAccountId, 'Cash account id');
        const direction = requireEnum(
            input.direction,
            ['in', 'out'] as const,
            'Cash movement direction',
        );
        const amountPaise = requireSafeInteger(
            input.amountPaise,
            'Cash movement amount (paise)',
            1,
        );
        const kind = requireEnum(
            input.kind,
            [
                'deposit',
                'withdrawal',
                'dividend',
                'interest',
                'fee',
                'tax',
                'transfer',
                'trade-settlement',
                'other',
            ] as const,
            'Cash movement kind',
        );
        const occurredAt = requireIsoTimestamp(input.occurredAt, 'Cash movement occurredAt');
        const idempotencyKey = requireNonEmptyString(
            input.idempotencyKey,
            'Cash movement idempotency key',
        );
        const source = requireNonEmptyString(input.source, 'Cash movement source');
        const sourceRecordId = optionalNonEmptyString(
            input.sourceRecordId ?? null,
            'Cash movement source record id',
        );
        const importedAt =
            input.importedAt === undefined
                ? new Date().toISOString()
                : requireIsoTimestamp(input.importedAt, 'Imported at');
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            const account = this.#requireRow('cash_accounts', 'id', cashAccountId, 'Cash account');
            const existing = this.#database
                .prepare('SELECT * FROM cash_movements WHERE idempotency_key = ?')
                .get(idempotencyKey) as Record<string, unknown> | undefined;
            if (existing) {
                const existingBusiness = {
                    cashAccountId: existing['cash_account_id'],
                    direction: existing['direction'],
                    amountPaise: existing['amount_paise'],
                    kind: existing['kind'],
                    occurredAt: existing['occurred_at'],
                    source: existing['source'],
                    sourceRecordId: existing['source_record_id'],
                };
                const business = {
                    cashAccountId,
                    direction,
                    amountPaise,
                    kind,
                    occurredAt,
                    source,
                    sourceRecordId,
                };
                if (canonical(existingBusiness) !== canonical(business)) {
                    fail(
                        `Cash movement idempotency key '${idempotencyKey}' already exists with a different payload.`,
                    );
                }
                return {
                    movement: cashMovementFromRow(existing),
                    balancePaise: Number(account['balance_paise']),
                };
            }
            const signed = direction === 'in' ? amountPaise : -amountPaise;
            const nextBalance = Number(account['balance_paise']) + signed;
            if (nextBalance < 0) {
                fail(
                    `Cash movement of ${String(amountPaise)} paise out would take cash account '${cashAccountId}' below zero (balance ${String(account['balance_paise'])} paise).`,
                );
            }
            this.#database
                .prepare(
                    'INSERT INTO cash_movements (id, cash_account_id, direction, amount_paise, kind, occurred_at, idempotency_key, source, source_record_id, imported_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(
                    id,
                    cashAccountId,
                    direction,
                    amountPaise,
                    kind,
                    occurredAt,
                    idempotencyKey,
                    source,
                    sourceRecordId,
                    importedAt,
                    createdAt,
                );
            this.#database
                .prepare(
                    'UPDATE cash_accounts SET balance_paise = ?, as_of = ?, updated_at = ? WHERE id = ?',
                )
                .run(nextBalance, occurredAt, createdAt, cashAccountId);
            this.#audit(actorUserId ?? null, 'cash_movement', id, 'record', {
                cashAccountId,
                direction,
                amountPaise,
                idempotencyKey,
            });
            return {
                movement: {
                    id,
                    cashAccountId,
                    direction,
                    amountPaise,
                    kind,
                    occurredAt,
                    idempotencyKey,
                    source,
                    sourceRecordId,
                    importedAt,
                    createdAt,
                },
                balancePaise: nextBalance,
            };
        });
    }

    listCashMovements(cashAccountId: string): readonly CashMovement[] {
        this.#requireOpen();
        const account = requireId(cashAccountId, 'Cash account id');
        return (
            this.#database
                .prepare(
                    'SELECT * FROM cash_movements WHERE cash_account_id = ? ORDER BY occurred_at, id',
                )
                .all(account) as Array<Record<string, unknown>>
        ).map(cashMovementFromRow);
    }

    // -- Reconciliation findings -------------------------------------------
    //
    // Findings are evidence: the row is immutable except for its
    // status lifecycle (open -> acknowledged -> resolved) and the
    // resolution note. There is no delete and no "dismiss" that would
    // hide a finding; resolving requires a note.

    recordFinding(input: RecordFindingInput, actorUserId?: string | null): ReconciliationFinding {
        if (!isRecord(input)) {
            fail('RecordFinding input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Finding id');
        const accountId = optionalId(input.accountId ?? null, 'Account id');
        const statementId = optionalNonEmptyString(input.statementId ?? null, 'Statement id');
        const severity = requireEnum(
            input.severity,
            ['info', 'warning', 'error'] as const,
            'Finding severity',
        );
        const kind = requireNonEmptyString(input.kind, 'Finding kind');
        if (!isRecord(input.detail)) {
            fail('Finding detail must be an object.');
        }
        const detailJson = canonical(input.detail);
        const foundAt =
            input.foundAt === undefined
                ? new Date().toISOString()
                : requireIsoTimestamp(input.foundAt, 'Finding foundAt');
        const updatedAt = new Date().toISOString();
        return this.#withWrite(() => {
            if (accountId !== null) {
                this.#requireRow('accounts', 'id', accountId, 'Account');
            }
            this.#database
                .prepare(
                    'INSERT INTO reconciliation_findings (id, account_id, statement_id, severity, kind, status, detail_json, found_at, resolved_at, resolution_note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)',
                )
                .run(
                    id,
                    accountId,
                    statementId,
                    severity,
                    kind,
                    'open',
                    detailJson,
                    foundAt,
                    updatedAt,
                );
            this.#audit(actorUserId ?? null, 'reconciliation_finding', id, 'record', {
                severity,
                kind,
                accountId,
            });
            return {
                id,
                accountId,
                statementId,
                severity,
                kind,
                status: 'open' as const,
                detail: input.detail,
                foundAt,
                resolvedAt: null,
                resolutionNote: null,
                updatedAt,
            };
        });
    }

    #transitionFinding(
        id: string,
        next: FindingStatus,
        resolutionNote: string | null,
        actorUserId: string | null,
    ): ReconciliationFinding {
        const findingId = requireId(id, 'Finding id');
        return this.#withWrite(() => {
            const row = this.#requireRow(
                'reconciliation_findings',
                'id',
                findingId,
                'Reconciliation finding',
            );
            const current = row['status'] as FindingStatus;
            const allowed: Record<FindingStatus, readonly FindingStatus[]> = {
                open: ['acknowledged', 'resolved'],
                acknowledged: ['resolved'],
                resolved: [],
            };
            if (!allowed[current].includes(next)) {
                fail(`Finding '${findingId}' cannot move from '${current}' to '${next}'.`);
            }
            const now = new Date().toISOString();
            const resolvedAt = next === 'resolved' ? now : (row['resolved_at'] as string | null);
            this.#database
                .prepare(
                    'UPDATE reconciliation_findings SET status = ?, resolved_at = ?, resolution_note = ?, updated_at = ? WHERE id = ?',
                )
                .run(next, resolvedAt, resolutionNote, now, findingId);
            this.#audit(actorUserId, 'reconciliation_finding', findingId, next, {
                resolutionNote,
            });
            const updated = this.#requireRow(
                'reconciliation_findings',
                'id',
                findingId,
                'Reconciliation finding',
            );
            return findingFromRow(updated);
        });
    }

    acknowledgeFinding(id: string, actorUserId?: string | null): ReconciliationFinding {
        return this.#transitionFinding(id, 'acknowledged', null, actorUserId ?? null);
    }

    resolveFinding(
        id: string,
        resolutionNote: string,
        actorUserId?: string | null,
    ): ReconciliationFinding {
        return this.#transitionFinding(
            id,
            'resolved',
            requireNonEmptyString(resolutionNote, 'Resolution note'),
            actorUserId ?? null,
        );
    }

    listFindings(filter?: {
        status?: FindingStatus;
        accountId?: string;
    }): readonly ReconciliationFinding[] {
        this.#requireOpen();
        let sql = 'SELECT * FROM reconciliation_findings';
        const params: string[] = [];
        const clauses: string[] = [];
        if (filter?.status !== undefined) {
            clauses.push('status = ?');
            params.push(
                requireEnum(
                    filter.status,
                    ['open', 'acknowledged', 'resolved'] as const,
                    'Finding status',
                ),
            );
        }
        if (filter?.accountId !== undefined) {
            clauses.push('account_id = ?');
            params.push(requireId(filter.accountId, 'Account id'));
        }
        if (clauses.length > 0) {
            sql += ' WHERE ' + clauses.join(' AND ');
        }
        sql += ' ORDER BY found_at, id';
        return (this.#database.prepare(sql).all(...params) as Array<Record<string, unknown>>).map(
            findingFromRow,
        );
    }

    // -- Cash statements (evidence registry) -------------------------------

    createCashStatement(
        input: CreateCashStatementInput,
        actorUserId?: string | null,
    ): CashStatement {
        if (!isRecord(input)) {
            fail('CreateCashStatement input must be an object.');
        }
        const id = input.id === undefined ? randomUUID() : requireId(input.id, 'Cash statement id');
        const cashAccountId = requireId(input.cashAccountId, 'Cash account id');
        const statementId = requireNonEmptyString(input.statementId, 'Statement id');
        const periodStart = requireDateOnly(input.periodStart, 'Statement period start');
        const periodEnd = requireDateOnly(input.periodEnd, 'Statement period end');
        if (periodEnd < periodStart) {
            fail('Statement period end must not be before period start.');
        }
        const contentDigest = requireDigest(input.contentDigest, 'Statement content digest');
        const source = requireNonEmptyString(input.source, 'Statement source');
        const receivedAt =
            input.receivedAt === undefined
                ? new Date().toISOString()
                : requireIsoTimestamp(input.receivedAt, 'Received at');
        return this.#withWrite(() => {
            this.#requireRow('cash_accounts', 'id', cashAccountId, 'Cash account');
            this.#database
                .prepare(
                    'INSERT INTO cash_statements (id, cash_account_id, statement_id, period_start, period_end, content_digest, source, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(
                    id,
                    cashAccountId,
                    statementId,
                    periodStart,
                    periodEnd,
                    contentDigest,
                    source,
                    receivedAt,
                );
            this.#audit(actorUserId ?? null, 'cash_statement', id, 'record', {
                statementId,
                cashAccountId,
            });
            return {
                id,
                cashAccountId,
                statementId,
                periodStart,
                periodEnd,
                contentDigest,
                source,
                receivedAt,
            };
        });
    }

    listCashStatements(cashAccountId: string): readonly CashStatement[] {
        this.#requireOpen();
        const account = requireId(cashAccountId, 'Cash account id');
        return (
            this.#database
                .prepare(
                    'SELECT * FROM cash_statements WHERE cash_account_id = ? ORDER BY period_start, id',
                )
                .all(account) as Array<Record<string, unknown>>
        ).map((row) => ({
            id: String(row['id']),
            cashAccountId: String(row['cash_account_id']),
            statementId: String(row['statement_id']),
            periodStart: String(row['period_start']),
            periodEnd: String(row['period_end']),
            contentDigest: String(row['content_digest']),
            source: String(row['source']),
            receivedAt: String(row['received_at']),
        }));
    }

    // -- Paper portfolios and snapshots ------------------------------------
    //
    // Snapshots follow the run-catalog pattern: the snapshot record's
    // identity is the SHA-256 of its canonical JSON, stored as an
    // immutable artifact and verified on every load. Versions per
    // portfolio are exactly 1..N with `supersedesVersion` exactly the
    // previous version; re-storing the identical snapshot is
    // idempotent, a different snapshot under a stored version is a
    // lineage conflict and is refused, never overwritten.

    createPaperPortfolio(
        input: CreatePaperPortfolioInput,
        actorUserId?: string | null,
    ): FamilyOfficePaperPortfolio {
        if (!isRecord(input)) {
            fail('CreatePaperPortfolio input must be an object.');
        }
        const id =
            input.id === undefined ? randomUUID() : requireId(input.id, 'Paper portfolio id');
        const name = requireNonEmptyString(input.name, 'Paper portfolio name');
        const ownerMemberId = optionalId(input.ownerMemberId ?? null, 'Owner member id');
        if (!isRecord(input.config)) {
            fail('Paper portfolio config must be an object.');
        }
        const configJson = canonical(input.config);
        const createdAt = new Date().toISOString();
        return this.#withWrite(() => {
            if (ownerMemberId !== null) {
                this.#requireRow('family_members', 'id', ownerMemberId, 'Family member');
            }
            this.#database
                .prepare(
                    'INSERT INTO paper_portfolios (id, name, owner_member_id, config_json, created_at) VALUES (?, ?, ?, ?, ?)',
                )
                .run(id, name, ownerMemberId, configJson, createdAt);
            this.#audit(actorUserId ?? null, 'paper_portfolio', id, 'create', { name });
            return { id, name, ownerMemberId, config: input.config, createdAt };
        });
    }

    getPaperPortfolio(id: string): FamilyOfficePaperPortfolio | null {
        this.#requireOpen();
        const row = this.#database
            .prepare('SELECT * FROM paper_portfolios WHERE id = ?')
            .get(requireId(id, 'Paper portfolio id')) as Record<string, unknown> | undefined;
        return row
            ? {
                  id: String(row['id']),
                  name: String(row['name']),
                  ownerMemberId: (row['owner_member_id'] as string | null) ?? null,
                  config: JSON.parse(String(row['config_json'])) as Record<string, unknown>,
                  createdAt: String(row['created_at']),
              }
            : null;
    }

    storePaperPortfolioSnapshot(
        portfolioId: string,
        report: PaperPortfolioReport,
        actorUserId?: string | null,
    ): StoredPaperPortfolioSnapshot {
        const portfolio = requireId(portfolioId, 'Paper portfolio id');
        const serialized = serializePaperPortfolioSnapshot(report);
        validatePaperPortfolioSnapshotRecord(serialized.record, serialized.digest);
        const relativePath = this.#publishArtifact(serialized.canonicalJson, serialized.digest);
        return this.#withWrite(() => {
            this.#requireRow('paper_portfolios', 'id', portfolio, 'Paper portfolio');
            const existing = this.#database
                .prepare('SELECT * FROM paper_portfolio_snapshots WHERE digest = ?')
                .get(serialized.digest) as SnapshotRow | undefined;
            if (existing) {
                if (existing.portfolio_id !== portfolio) {
                    fail(
                        `Snapshot digest '${serialized.digest}' already belongs to another portfolio.`,
                    );
                }
                return snapshotFromRow(existing);
            }
            this.#faultInjector?.('before-catalog-commit');
            const latest = this.#database
                .prepare(
                    'SELECT version, stored_at FROM paper_portfolio_snapshots WHERE portfolio_id = ? ORDER BY version DESC LIMIT 1',
                )
                .get(portfolio) as { version: number; stored_at: string } | undefined;
            const version = (latest?.version ?? 0) + 1;
            const storedAt = this.#monotonicStoredAt(latest?.stored_at ?? null);
            this.#database
                .prepare(
                    'INSERT INTO paper_portfolio_snapshots (digest, portfolio_id, version, as_of, artifact_digest, relative_path, byte_length, recorded_at, supersedes_version, stored_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(
                    serialized.digest,
                    portfolio,
                    version,
                    report.asOf,
                    serialized.digest,
                    relativePath,
                    Buffer.byteLength(serialized.canonicalJson, 'utf8'),
                    report.asOf,
                    latest ? latest.version : null,
                    storedAt,
                );
            this.#audit(
                actorUserId ?? null,
                'paper_portfolio_snapshot',
                serialized.digest,
                'store',
                {
                    portfolioId: portfolio,
                    version,
                },
            );
            return {
                digest: serialized.digest,
                portfolioId: portfolio,
                version,
                asOf: report.asOf,
                artifactDigest: serialized.digest,
                relativePath,
                byteLength: Buffer.byteLength(serialized.canonicalJson, 'utf8'),
                recordedAt: report.asOf,
                supersedesVersion: latest ? latest.version : null,
                storedAt,
            };
        });
    }

    getPaperPortfolioSnapshot(
        digest: string,
    ): { stored: StoredPaperPortfolioSnapshot; record: unknown } | null {
        this.#requireOpen();
        const digestValue = requireDigest(digest, 'Snapshot digest');
        const row = this.#database
            .prepare('SELECT * FROM paper_portfolio_snapshots WHERE digest = ?')
            .get(digestValue) as SnapshotRow | undefined;
        if (!row) {
            return null;
        }
        const record = this.#readArtifact(row.relative_path, row.artifact_digest, row.digest);
        validatePaperPortfolioSnapshotRecord(record, row.digest);
        return { stored: snapshotFromRow(row), record };
    }

    listPaperPortfolioSnapshots(portfolioId: string): readonly StoredPaperPortfolioSnapshot[] {
        this.#requireOpen();
        const portfolio = requireId(portfolioId, 'Paper portfolio id');
        return (
            this.#database
                .prepare(
                    'SELECT * FROM paper_portfolio_snapshots WHERE portfolio_id = ? ORDER BY version',
                )
                .all(portfolio) as unknown as SnapshotRow[]
        ).map(snapshotFromRow);
    }

    // -- Research records --------------------------------------------------
    //
    // Versioned, content-addressed research artifacts, same lineage
    // rules as snapshots: versions per record id are exactly 1..N,
    // re-storing the identical record is idempotent, a different
    // record under a stored version is refused.

    storeResearchRecord(record: unknown, actorUserId?: string | null): StoredResearchRecord {
        if (!isRecord(record)) {
            fail('Research record must be an object.');
        }
        const recordId = requireNonEmptyString(record['id'], 'Research record id');
        const title = requireNonEmptyString(record['title'], 'Research record title');
        const kind = requireNonEmptyString(record['kind'], 'Research record kind');
        const recordedAt =
            record['recordedAt'] === undefined
                ? new Date().toISOString()
                : requireIsoTimestamp(record['recordedAt'], 'Research record recordedAt');
        const canonicalJson = canonical(record);
        const digest = sha256Hex(canonicalJson);
        const relativePath = this.#publishArtifact(canonicalJson, digest);
        return this.#withWrite(() => {
            const existing = this.#database
                .prepare('SELECT * FROM research_records WHERE digest = ?')
                .get(digest) as ResearchRow | undefined;
            if (existing) {
                if (existing.record_id !== recordId) {
                    fail(
                        `Research record digest '${digest}' already belongs to another record id.`,
                    );
                }
                return researchFromRow(existing);
            }
            this.#faultInjector?.('before-catalog-commit');
            const latest = this.#database
                .prepare(
                    'SELECT version, stored_at FROM research_records WHERE record_id = ? ORDER BY version DESC LIMIT 1',
                )
                .get(recordId) as { version: number; stored_at: string } | undefined;
            const version = (latest?.version ?? 0) + 1;
            const storedAt = this.#monotonicStoredAt(latest?.stored_at ?? null);
            this.#database
                .prepare(
                    'INSERT INTO research_records (digest, record_id, version, title, kind, artifact_digest, relative_path, byte_length, recorded_at, supersedes_version, stored_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                )
                .run(
                    digest,
                    recordId,
                    version,
                    title,
                    kind,
                    digest,
                    relativePath,
                    Buffer.byteLength(canonicalJson, 'utf8'),
                    recordedAt,
                    latest ? latest.version : null,
                    storedAt,
                );
            this.#audit(actorUserId ?? null, 'research_record', digest, 'store', {
                recordId,
                version,
            });
            return {
                digest,
                recordId,
                version,
                title,
                kind,
                artifactDigest: digest,
                relativePath,
                byteLength: Buffer.byteLength(canonicalJson, 'utf8'),
                recordedAt,
                supersedesVersion: latest ? latest.version : null,
                storedAt,
            };
        });
    }

    getResearchRecord(
        digest: string,
    ): { stored: StoredResearchRecord; record: Record<string, unknown> } | null {
        this.#requireOpen();
        const digestValue = requireDigest(digest, 'Research record digest');
        const row = this.#database
            .prepare('SELECT * FROM research_records WHERE digest = ?')
            .get(digestValue) as ResearchRow | undefined;
        if (!row) {
            return null;
        }
        const record = this.#readArtifact(row.relative_path, row.artifact_digest, row.digest);
        if (!isRecord(record)) {
            fail(`Research artifact '${row.relative_path}' is not an object.`);
        }
        return { stored: researchFromRow(row), record };
    }

    listResearchRecords(recordId: string): readonly StoredResearchRecord[] {
        this.#requireOpen();
        const id = requireNonEmptyString(recordId, 'Research record id');
        return (
            this.#database
                .prepare('SELECT * FROM research_records WHERE record_id = ? ORDER BY version')
                .all(id) as unknown as ResearchRow[]
        ).map(researchFromRow);
    }

    // -- Backtest run registry ---------------------------------------------
    //
    // The run results themselves live in the run catalog
    // (`./run-storage.js`), the single source of truth — this registry
    // only links a run digest to a portfolio / research record so a
    // family-office workflow can recover which runs belong to it.
    // `verified_at` is set by the host after checking the digest
    // against the run catalog; the registry never claims a run exists
    // that it has not checked.

    registerBacktestRun(
        input: RegisterBacktestRunInput,
        actorUserId?: string | null,
    ): RegisteredBacktestRun {
        if (!isRecord(input)) {
            fail('RegisterBacktestRun input must be an object.');
        }
        const runDigest = requireDigest(input.runDigest, 'Run digest');
        const configurationId = requireNonEmptyString(
            input.configurationId,
            'Run configuration id',
        );
        const engineVersion = requireNonEmptyString(input.engineVersion, 'Run engine version');
        const portfolioId = optionalId(input.portfolioId ?? null, 'Portfolio id');
        const researchRecordDigest =
            input.researchRecordDigest === undefined || input.researchRecordDigest === null
                ? null
                : requireDigest(input.researchRecordDigest, 'Research record digest');
        const registeredAt = new Date().toISOString();
        return this.#withWrite(() => {
            if (portfolioId !== null) {
                this.#requireRow('paper_portfolios', 'id', portfolioId, 'Paper portfolio');
            }
            if (researchRecordDigest !== null) {
                this.#requireRow(
                    'research_records',
                    'digest',
                    researchRecordDigest,
                    'Research record',
                );
            }
            const existing = this.#database
                .prepare('SELECT * FROM backtest_run_registry WHERE run_digest = ?')
                .get(runDigest) as Record<string, unknown> | undefined;
            if (existing) {
                if (
                    existing['configuration_id'] !== configurationId ||
                    existing['engine_version'] !== engineVersion
                ) {
                    fail(
                        `Run digest '${runDigest}' is already registered with different configuration.`,
                    );
                }
                return {
                    runDigest,
                    configurationId: existing['configuration_id'],
                    engineVersion: existing['engine_version'],
                    currency: 'INR' as const,
                    portfolioId: (existing['portfolio_id'] as string | null) ?? null,
                    researchRecordDigest:
                        (existing['research_record_digest'] as string | null) ?? null,
                    registeredAt: String(existing['registered_at']),
                    verifiedAt: (existing['verified_at'] as string | null) ?? null,
                };
            }
            this.#database
                .prepare(
                    'INSERT INTO backtest_run_registry (run_digest, configuration_id, engine_version, currency, portfolio_id, research_record_digest, registered_at, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
                )
                .run(
                    runDigest,
                    configurationId,
                    engineVersion,
                    'INR',
                    portfolioId,
                    researchRecordDigest,
                    registeredAt,
                );
            this.#audit(actorUserId ?? null, 'backtest_run', runDigest, 'register', {
                configurationId,
            });
            return {
                runDigest,
                configurationId,
                engineVersion,
                currency: 'INR' as const,
                portfolioId,
                researchRecordDigest,
                registeredAt,
                verifiedAt: null,
            };
        });
    }

    markBacktestRunVerified(runDigest: string, actorUserId?: string | null): RegisteredBacktestRun {
        const digest = requireDigest(runDigest, 'Run digest');
        return this.#withWrite(() => {
            const row = this.#requireRow(
                'backtest_run_registry',
                'run_digest',
                digest,
                'Registered backtest run',
            );
            const verifiedAt = new Date().toISOString();
            this.#database
                .prepare('UPDATE backtest_run_registry SET verified_at = ? WHERE run_digest = ?')
                .run(verifiedAt, digest);
            this.#audit(actorUserId ?? null, 'backtest_run', digest, 'verify', {});
            return {
                runDigest: digest,
                configurationId: String(row['configuration_id']),
                engineVersion: String(row['engine_version']),
                currency: 'INR' as const,
                portfolioId: (row['portfolio_id'] as string | null) ?? null,
                researchRecordDigest: (row['research_record_digest'] as string | null) ?? null,
                registeredAt: String(row['registered_at']),
                verifiedAt,
            };
        });
    }

    listBacktestRuns(): readonly RegisteredBacktestRun[] {
        this.#requireOpen();
        return (
            this.#database
                .prepare('SELECT * FROM backtest_run_registry ORDER BY registered_at, run_digest')
                .all() as Array<Record<string, unknown>>
        ).map((row) => ({
            runDigest: String(row['run_digest']),
            configurationId: String(row['configuration_id']),
            engineVersion: String(row['engine_version']),
            currency: 'INR' as const,
            portfolioId: (row['portfolio_id'] as string | null) ?? null,
            researchRecordDigest: (row['research_record_digest'] as string | null) ?? null,
            registeredAt: String(row['registered_at']),
            verifiedAt: (row['verified_at'] as string | null) ?? null,
        }));
    }

    // -- Audit history ------------------------------------------------------

    getAuditLog(filter?: {
        entityType?: string;
        entityId?: string;
        limit?: number;
    }): readonly AuditLogEntry[] {
        this.#requireOpen();
        const clauses: string[] = [];
        const params: string[] = [];
        if (filter?.entityType !== undefined) {
            clauses.push('entity_type = ?');
            params.push(requireNonEmptyString(filter.entityType, 'Audit entity type'));
        }
        if (filter?.entityId !== undefined) {
            clauses.push('entity_id = ?');
            params.push(requireNonEmptyString(filter.entityId, 'Audit entity id'));
        }
        let sql = 'SELECT * FROM audit_log';
        if (clauses.length > 0) {
            sql += ' WHERE ' + clauses.join(' AND ');
        }
        sql += ' ORDER BY seq';
        if (filter?.limit !== undefined) {
            const limit = requireSafeInteger(filter.limit, 'Audit limit', 1);
            sql += ` LIMIT ${String(limit)}`;
        }
        return (this.#database.prepare(sql).all(...params) as Array<Record<string, unknown>>).map(
            (row) => ({
                seq: Number(row['seq']),
                occurredAt: String(row['occurred_at']),
                actorUserId: (row['actor_user_id'] as string | null) ?? null,
                entityType: String(row['entity_type']),
                entityId: String(row['entity_id']),
                action: String(row['action']),
                detail: JSON.parse(String(row['detail_json'])) as Record<string, unknown>,
                detailDigest: String(row['detail_digest']),
            }),
        );
    }
}
