/**
 * Local monitoring aggregation for the dashboard server.
 *
 * One glanceable, loopback-only status that answers "is anything
 * silently broken?" without a metrics pipeline, cloud service or
 * household data:
 *
 * - readiness components (database, runtime modules, backtesting),
 * - process uptime and aggregate request metrics (status classes +
 *   duration, no paths) — operator detail that used to ride on the
 *   ungated health probe and now lives only here (Wave K2),
 * - the last scheduled backup-verification result, read from the
 *   status file written by scripts/ops/scheduled-backup-verification.mjs
 *   (owner ruling 9A) when the operator points the server at it,
 * - the last future-schema rollback-drill result, read from the
 *   status file written by
 *   scripts/ops/future-schema-rollback-drill.mjs --status-file.
 *
 * Status files are treated as untrusted input: size-capped, strict
 * format/version, future timestamps refused, problem strings capped
 * and stripped of anything path-like before they can reach the UI.
 * A missing or unreadable status file is reported as `unknown`
 * (never as healthy), so "verification silently stopped" surfaces
 * as an alert instead of a green tick. Nothing here transmits,
 * persists or mutates; alerts are local and deterministic.
 */

import { readFileSync, statSync } from 'node:fs';

export const MONITORING_PATH = '/api/v1/monitoring';
export const BACKUP_VERIFICATION_STATUS_FORMAT = 'PFO-BACKUP-VERIFICATION-STATUS';
export const ROLLBACK_DRILL_STATUS_FORMAT = 'PFO-ROLLBACK-DRILL-STATUS';
export const STATUS_FILE_MAX_BYTES = 64 * 1024;

export const DEFAULT_MONITORING_THRESHOLDS = Object.freeze({
    // A successful verification older than this means the schedule
    // may have stopped (matches the CLI --check-status default).
    backupVerificationMaxAgeHours: 48,
    // Newest SQLite backup older than this: backups may have stopped.
    newestBackupMaxAgeHours: 72,
    // Rollback drills are a pre-upgrade ritual; quarterly is plenty,
    // but a drill that has never run must not read as healthy.
    rollbackDrillMaxAgeHours: 24 * 90,
    // 5xx share of completed requests (with a minimum sample so a
    // single early failure does not page the operator).
    errorRateWarn: 0.05,
    errorRateMinRequests: 20,
    // Mean request duration budget for a loopback household app.
    meanDurationWarnMs: 1000,
});

const SEVERITY_ORDER = { ok: 0, unknown: 1, warning: 2, critical: 3 };

function finiteOrNull(value) {
    return Number.isFinite(value) ? value : null;
}

function countOrNull(value) {
    return Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Problem strings come from a file on disk; never echo paths, tokens
 * or unbounded text into the monitoring payload. Keep the first few,
 * truncate, and redact anything that looks like an absolute path.
 */
export function sanitizeProblems(problems) {
    if (!Array.isArray(problems)) return [];
    return problems
        .filter((problem) => typeof problem === 'string' && problem.trim() !== '')
        .slice(0, 5)
        .map((problem) => problem
            .replace(/(?:[A-Za-z]:)?(?:\/[^\s:'"]+)+/gu, '<path>')
            .slice(0, 240));
}

function parseStatusTimestamp(value, nowMs) {
    if (typeof value !== 'string') return null;
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return null;
    // A future finishedAt would read as a negative age and pass every
    // staleness check; the clock or the file cannot be trusted.
    if (parsed > nowMs + 5 * 60 * 1000) return null;
    return parsed;
}

function ageHours(finishedMs, nowMs) {
    return Math.round(((nowMs - finishedMs) / 3600000) * 10) / 10;
}

/**
 * Validate + summarize a scheduled backup-verification status object.
 * Returns a fixed-shape summary; `state` is one of
 * ok | failed | stale | unknown. Never throws on malformed input.
 */
export function summarizeBackupVerificationStatus(status, {
    now = () => Date.now(),
    maxAgeHours = DEFAULT_MONITORING_THRESHOLDS.backupVerificationMaxAgeHours,
} = {}) {
    const unknown = (reason) => ({
        state: 'unknown', ok: null, finishedAt: null, ageHours: null,
        sqliteChecked: null, sqlitePassed: null, drillsChecked: null,
        drillsPassed: null, sqliteBackupCount: null,
        newestSqliteBackupAgeHours: null, stale: null, problems: [], reason,
    });
    if (!status || typeof status !== 'object' || Array.isArray(status)) {
        return unknown('No backup verification status has been recorded.');
    }
    if (status.format !== BACKUP_VERIFICATION_STATUS_FORMAT || status.version !== 1) {
        return unknown('Backup verification status format is not recognised.');
    }
    const nowMs = now();
    const finishedMs = parseStatusTimestamp(status.finishedAt, nowMs);
    if (finishedMs === null) {
        return unknown('Backup verification status has no trustworthy finish time.');
    }
    const age = ageHours(finishedMs, nowMs);
    const summary = status.summary && typeof status.summary === 'object' ? status.summary : {};
    const sqlite = summary.sqlite && typeof summary.sqlite === 'object' ? summary.sqlite : {};
    const drills = summary.drills && typeof summary.drills === 'object' ? summary.drills : {};
    const ok = status.ok === true;
    return {
        state: !ok ? 'failed' : age > maxAgeHours ? 'stale' : 'ok',
        ok,
        finishedAt: new Date(finishedMs).toISOString(),
        ageHours: age,
        sqliteChecked: countOrNull(sqlite.checked),
        sqlitePassed: countOrNull(sqlite.passed),
        drillsChecked: countOrNull(drills.checked),
        drillsPassed: countOrNull(drills.passed),
        sqliteBackupCount: countOrNull(status.sqliteBackupCount),
        newestSqliteBackupAgeHours: finiteOrNull(status.newestSqliteBackupAgeHours),
        stale: typeof status.stale === 'boolean' ? status.stale : null,
        problems: sanitizeProblems(status.problems),
        reason: null,
    };
}

/** Validate + summarize a rollback-drill status object. Never throws. */
export function summarizeRollbackDrillStatus(status, {
    now = () => Date.now(),
    maxAgeHours = DEFAULT_MONITORING_THRESHOLDS.rollbackDrillMaxAgeHours,
} = {}) {
    const unknown = (reason) => ({
        state: 'unknown', ok: null, finishedAt: null, ageHours: null,
        stepsChecked: null, stepsPassed: null, failedSteps: [], reason,
    });
    if (!status || typeof status !== 'object' || Array.isArray(status)) {
        return unknown('No rollback drill has been recorded.');
    }
    if (status.format !== ROLLBACK_DRILL_STATUS_FORMAT || status.version !== 1) {
        return unknown('Rollback drill status format is not recognised.');
    }
    const nowMs = now();
    const finishedMs = parseStatusTimestamp(status.finishedAt, nowMs);
    if (finishedMs === null) {
        return unknown('Rollback drill status has no trustworthy finish time.');
    }
    const age = ageHours(finishedMs, nowMs);
    const steps = Array.isArray(status.steps) ? status.steps : [];
    const failedSteps = steps
        .filter((step) => step && typeof step.name === 'string' && step.ok !== true)
        .map((step) => step.name.slice(0, 80))
        .slice(0, 10);
    const ok = status.ok === true && failedSteps.length === 0;
    return {
        state: !ok ? 'failed' : age > maxAgeHours ? 'stale' : 'ok',
        ok,
        finishedAt: new Date(finishedMs).toISOString(),
        ageHours: age,
        stepsChecked: steps.length,
        stepsPassed: steps.filter((step) => step && step.ok === true).length,
        failedSteps,
        reason: null,
    };
}

/**
 * Read a status file with a hard size cap. Returns the parsed object
 * or null (missing, oversized, unreadable, invalid JSON) — callers
 * summarize null as `unknown`, never as healthy.
 */
export function readStatusFile(path) {
    if (!path || typeof path !== 'string') return null;
    try {
        const details = statSync(path);
        if (!details.isFile() || details.size > STATUS_FILE_MAX_BYTES) return null;
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function alert(id, severity, message, action) {
    return { id, severity, message, action };
}

/**
 * Aggregate monitoring payload + deterministic local alerts.
 * Inputs are already-computed summaries (readiness from
 * server-health, metrics snapshot from server-metrics, status
 * summaries above) so this stays pure and unit-testable.
 */
export function buildMonitoringStatus({
    readiness = null,
    uptimeMs = null,
    metrics = null,
    backupVerification = null,
    rollbackDrill = null,
    capacity = null,
    thresholds = {},
    now = () => Date.now(),
} = {}) {
    const limits = { ...DEFAULT_MONITORING_THRESHOLDS, ...thresholds };
    const alerts = [];

    const checks = readiness?.checks ?? {};
    if (!readiness || readiness.ready !== true) {
        if (checks.database && checks.database.ok !== true) {
            alerts.push(alert('database-not-ready', 'critical',
                'The workspace database is not ready to serve data.',
                'Preserve the database file and restore from a verified backup; see docs/operations/LOCAL_BACKUP_AND_RECOVERY.md.'));
        }
        if (checks.runtimeModules && checks.runtimeModules.ok !== true) {
            alerts.push(alert('runtime-modules-missing', 'critical',
                'Generated dashboard runtime modules are missing.',
                'Rebuild packages and re-run prepare-calculators, then restart the server.'));
        }
        if (!checks.database && !checks.runtimeModules) {
            alerts.push(alert('readiness-unknown', 'warning',
                'Server readiness could not be determined.',
                'Check GET /api/v1/ready and the server log.'));
        }
    }

    const backup = backupVerification ?? summarizeBackupVerificationStatus(null, { now });
    if (backup.state === 'failed') {
        alerts.push(alert('backup-verification-failed', 'critical',
            `The last scheduled backup verification failed${backup.finishedAt ? ` at ${backup.finishedAt}` : ''}.`,
            'Run scripts/ops/verify-backups.mjs for detail; do not delete or rotate backups until it passes.'));
    } else if (backup.state === 'stale') {
        alerts.push(alert('backup-verification-stale', 'warning',
            `The last successful backup verification is ${backup.ageHours}h old (limit ${limits.backupVerificationMaxAgeHours}h); the schedule may have stopped.`,
            'Check the cron/systemd/Task Scheduler entry for scheduled-backup-verification.'));
    } else if (backup.state === 'unknown') {
        alerts.push(alert('backup-verification-unknown', 'warning',
            backup.reason ?? 'Backup verification status is unknown.',
            'Schedule scripts/ops/scheduled-backup-verification.mjs and point PFO_BACKUP_VERIFICATION_STATUS_PATH at its status file.'));
    }
    if (backup.newestSqliteBackupAgeHours !== null
        && backup.newestSqliteBackupAgeHours > limits.newestBackupMaxAgeHours) {
        alerts.push(alert('newest-backup-stale', 'warning',
            `The newest SQLite backup is ${Math.round(backup.newestSqliteBackupAgeHours)}h old (limit ${limits.newestBackupMaxAgeHours}h); backups may have stopped.`,
            'Create a verified SQLite file backup from the local-database panel.'));
    }
    if (backup.sqliteBackupCount === 0) {
        alerts.push(alert('no-sqlite-backups', 'warning',
            'No SQLite backups exist yet.',
            'Create a verified SQLite file backup from the local-database panel.'));
    }

    const drill = rollbackDrill ?? summarizeRollbackDrillStatus(null, { now });
    if (drill.state === 'failed') {
        alerts.push(alert('rollback-drill-failed', 'critical',
            `The last rollback drill failed${drill.failedSteps.length ? ` (${drill.failedSteps.join(', ')})` : ''}.`,
            'Re-run scripts/ops/future-schema-rollback-drill.mjs; do not upgrade until it passes.'));
    } else if (drill.state === 'stale') {
        alerts.push(alert('rollback-drill-stale', 'warning',
            `The last rollback drill is ${drill.ageHours}h old (limit ${limits.rollbackDrillMaxAgeHours}h).`,
            'Re-run the rollback drill before the next upgrade.'));
    } else if (drill.state === 'unknown') {
        alerts.push(alert('rollback-drill-unknown', 'warning',
            drill.reason ?? 'Rollback drill status is unknown.',
            'Run scripts/ops/future-schema-rollback-drill.mjs --status-file <path> and set PFO_ROLLBACK_DRILL_STATUS_PATH.'));
    }

    const requestsTotal = countOrNull(metrics?.requestsTotal) ?? 0;
    const serverErrors = countOrNull(metrics?.byStatusClass?.['5xx']) ?? 0;
    if (requestsTotal >= limits.errorRateMinRequests
        && serverErrors / requestsTotal > limits.errorRateWarn) {
        alerts.push(alert('request-error-rate', 'warning',
            `${serverErrors} of ${requestsTotal} requests since restart returned 5xx.`,
            'Check the server log for the failing route; metrics intentionally retain no paths.'));
    }
    const meanDurationMs = finiteOrNull(metrics?.durationMs?.mean);
    if (meanDurationMs !== null && meanDurationMs > limits.meanDurationWarnMs) {
        alerts.push(alert('request-latency', 'warning',
            `Mean request duration since restart is ${meanDurationMs}ms (budget ${limits.meanDurationWarnMs}ms).`,
            'See docs/operations/PERFORMANCE_AND_RELIABILITY.md for scale budgets and profiling.'));
    }

    // Ruling 5A: 80% of the 32 MiB single-payload cap warns; the cap
    // itself remains a hard refusal, never truncation.
    const capacitySummary = capacity && Number.isFinite(capacity.percent)
        ? { payloadBytes: capacity.payloadBytes ?? null, maxBytes: capacity.maxBytes ?? null,
            percent: capacity.percent, warningThresholdPercent: capacity.warningThresholdPercent ?? 80,
            state: capacity.state ?? (capacity.percent >= 80 ? 'warning' : 'ok') }
        : null;
    if (capacitySummary && capacitySummary.percent >= capacitySummary.warningThresholdPercent) {
        alerts.push(alert('payload-capacity-warning', capacitySummary.percent >= 95 ? 'critical' : 'warning',
            `Workspace payload is ${capacitySummary.percent}% of the 32 MiB single-payload capacity.`,
            'Export a verified backup; review large collections. Saves refuse (never truncate) at 100%.'));
    }

    alerts.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]
        || a.id.localeCompare(b.id));
    const status = alerts.some((entry) => entry.severity === 'critical')
        ? 'critical'
        : alerts.length > 0 ? 'degraded' : 'ok';

    return {
        status,
        generatedAt: new Date(now()).toISOString(),
        ready: readiness?.ready === true,
        uptimeMs: Number.isFinite(uptimeMs) && uptimeMs >= 0 ? uptimeMs : null,
        checks,
        metrics: metrics ?? null,
        backupVerification: backup,
        rollbackDrill: drill,
        capacity: capacitySummary,
        alerts,
    };
}
