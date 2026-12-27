/**
 * Health and readiness probes for the local dashboard server.
 *
 * - `GET /api/v1/health` is liveness only: it answers while the
 *   process is up and never touches the database, so an orchestrator
 *   (or the operator) can distinguish "process alive" from "ready to
 *   serve data".
 * - `GET /api/v1/ready` is readiness: it answers 200 only when every
 *   component (workspace database, generated runtime modules,
 *   backtesting storage) is usable, 503 otherwise. A backtesting
 *   store that is disabled by configuration is a configured state,
 *   not a failure, and stays ready.
 *
 * Both endpoints are loopback-only like every other API route and are
 * intentionally ungated by the operator token (like the auth-status
 * endpoint): a probe must work before any credential exists. Because
 * they are ungated, their wire payloads are minimal by construction
 * (Wave K2): health is exactly `{ status: 'ok' }` and readiness is
 * exactly `{ ready: true | false }` — no uptime, no request-metric
 * aggregates, no workspace existence, no schema version, no missing
 * module paths, no per-component reasons. The detailed builders below
 * (`buildHealthStatus`, `buildReadinessStatus`) are internal: their
 * output reaches callers only through `GET /api/v1/monitoring`,
 * which sits behind the operator gate when it is enabled (Wave H).
 * Probe responses are built by the allowlist projections
 * (`buildHealthProbeStatus`, `buildReadinessProbeStatus`), never by
 * deleting fields from the detailed payload, so a field added to a
 * detailed builder cannot leak onto the probe by accident.
 */

export const HEALTH_PATH = '/api/v1/health';
export const READINESS_PATH = '/api/v1/ready';

/**
 * Detailed liveness payload for the operator-gated monitoring
 * aggregate. `startedAt`/`now` are ms since epoch; injectable for
 * tests. Never serve this on the ungated probe — use
 * `buildHealthProbeStatus` there.
 */
export function buildHealthStatus({ startedAt, now = () => Date.now() } = {}) {
    const start = Number.isFinite(startedAt) ? startedAt : now();
    return { status: 'ok', uptimeMs: Math.max(0, now() - start) };
}

/** Ungated liveness probe payload: liveness and nothing else. */
export function buildHealthProbeStatus() {
    return { status: 'ok' };
}

/**
 * Ungated readiness probe payload: the ready boolean and nothing
 * else. Fails closed — anything other than an explicit
 * `ready: true` from the detailed builder reads as not ready.
 */
export function buildReadinessProbeStatus(readiness) {
    return { ready: readiness?.ready === true };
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
 * Detailed readiness payload for the operator-gated monitoring
 * aggregate (per-component state, workspace existence, schema
 * version, missing module paths, reasons). `database` is a
 * `WorkspaceDatabase` (or null), `backtestWorkspace` the backtesting
 * store (or null when disabled), `missingRuntimeModules` the list
 * from `findMissingRuntimeModules`. Never serve this on the ungated
 * probe — project it through `buildReadinessProbeStatus` there.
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
