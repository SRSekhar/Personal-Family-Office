/**
 * Health and readiness probes for the local dashboard server.
 *
 * - `GET /api/v1/health` is liveness only: it answers while the
 *   process is up and never touches the database, so an orchestrator
 *   (or the operator) can distinguish "process alive" from "ready to
 *   serve data".
 * - `GET /api/v1/ready` is readiness: it reports per-component state
 *   (workspace database, generated runtime modules, backtesting
 *   storage) and answers 200 only when every component is usable.
 *   A backtesting store that is disabled by configuration is a
 *   configured state, not a failure: it reports `enabled: false`
 *   and stays ready.
 *
 * Both endpoints are loopback-only like every other API route and are
 * intentionally ungated by the operator token (like the auth-status
 * endpoint): they reveal component state, never household data, and a
 * readiness probe must work before any credential exists. They never
 * return error detail beyond a short component reason.
 */

export const HEALTH_PATH = '/api/v1/health';
export const READINESS_PATH = '/api/v1/ready';

/** Liveness payload. `startedAt`/`now` are ms since epoch; injectable for tests. */
export function buildHealthStatus({ startedAt, now = () => Date.now() } = {}) {
    const start = Number.isFinite(startedAt) ? startedAt : now();
    return { status: 'ok', uptimeMs: Math.max(0, now() - start) };
}

function checkDatabase(database) {
    if (!database)
        return {
            ok: false,
            reason: 'Database support is not configured for this server instance.',
        };
    try {
        const status = database.getStatus();
        if (!status || !Number.isFinite(status.schemaVersion)) {
            return { ok: false, reason: 'Database status could not be read.' };
        }
        // Readiness must not claim "ready to serve data" for a damaged
        // file: getStatus alone never parses the payload or scans the
        // file. When the store exposes an integrity check, run it
        // (full scan is cheap at the 32 MiB payload cap). The reason
        // stays generic — no SQLite detail leaks to probe callers.
        if (typeof database.checkIntegrity === 'function') {
            const integrity = database.checkIntegrity();
            if (!integrity || integrity.ok !== true) {
                return { ok: false, reason: 'Database integrity check failed.' };
            }
        }
        // Integrity alone does not prove the payload parses/validates:
        // a truncated or schema-mismatched payload_json passes
        // integrity_check while every workspace read fails.
        if (status.hasWorkspace && typeof database.getWorkspace === 'function') {
            database.getWorkspace();
        }
        return {
            ok: true,
            hasWorkspace: Boolean(status.hasWorkspace),
            schemaVersion: status.schemaVersion,
        };
    } catch {
        return { ok: false, reason: 'Database status could not be read.' };
    }
}

function checkRuntimeModules(missingRuntimeModules) {
    const missing = Array.isArray(missingRuntimeModules) ? missingRuntimeModules : [];
    return missing.length === 0
        ? { ok: true, missing: [] }
        : { ok: false, missing, reason: 'Generated dashboard runtime modules are missing.' };
}

function checkBacktesting(backtestWorkspace) {
    return { ok: true, enabled: backtestWorkspace !== null && backtestWorkspace !== undefined };
}

/**
 * Readiness payload. `database` is a `WorkspaceDatabase` (or null),
 * `backtestWorkspace` the backtesting store (or null when disabled),
 * `missingRuntimeModules` the list from `findMissingRuntimeModules`.
 */
export function buildReadinessStatus({
    database = null,
    backtestWorkspace = null,
    missingRuntimeModules = [],
} = {}) {
    const checks = {
        database: checkDatabase(database),
        runtimeModules: checkRuntimeModules(missingRuntimeModules),
        backtesting: checkBacktesting(backtestWorkspace),
    };
    return { ready: Object.values(checks).every((check) => check.ok), checks };
}

/**
 * Startup verification for a configured workspace database. Throws
 * fail-closed (the caller closes the database and aborts startup)
 * when the integrity check fails or cannot complete, with a recovery
 * pointer instead of a raw SQLite error. On success it logs the
 * schema version and returns the database status. The constructor
 * has already run the v4..v16 migrations by this point; this verifies
 * the resulting file, it does not re-run them.
 */
export function verifyDatabaseStartup(database, logger = null) {
    let integrity;
    try {
        integrity = database.checkIntegrity();
    } catch {
        integrity = { ok: false, messages: ['SQLite integrity check could not complete.'] };
    }
    if (!integrity || integrity.ok !== true) {
        const messages = Array.isArray(integrity?.messages)
            ? integrity.messages.join('; ')
            : 'SQLite integrity check could not complete.';
        throw new Error(
            `The local database failed its startup integrity check (${messages}). The server did not start. Preserve the database file and restore from a verified backup; see docs/operations/LOCAL_BACKUP_AND_RECOVERY.md.`,
        );
    }
    const status = database.getStatus();
    if (status.hasWorkspace && typeof database.getWorkspace === 'function') {
        try {
            database.getWorkspace();
        } catch (error) {
            throw new Error(
                `The local database workspace payload failed startup validation (${error instanceof Error ? error.message : 'unreadable payload'}). The server did not start. Preserve the database file and restore from a verified backup; see docs/operations/LOCAL_BACKUP_AND_RECOVERY.md.`,
                { cause: error },
            );
        }
    }
    logger?.info?.('server.database.ready', {
        schemaVersion: status.schemaVersion,
        hasWorkspace: status.hasWorkspace,
    });
    return status;
}
