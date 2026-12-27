import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    BACKUP_VERIFICATION_STATUS_FORMAT,
    ROLLBACK_DRILL_STATUS_FORMAT,
    buildMonitoringStatus,
    readStatusFile,
    sanitizeProblems,
    summarizeBackupVerificationStatus,
    summarizeRollbackDrillStatus,
} from './server-monitoring.mjs';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const now = () => NOW;
const hoursAgo = (hours) => new Date(NOW - hours * 3600000).toISOString();

function backupStatus(overrides = {}) {
    return {
        format: BACKUP_VERIFICATION_STATUS_FORMAT,
        version: 1,
        startedAt: hoursAgo(2),
        finishedAt: hoursAgo(2),
        ok: true,
        summary: { sqlite: { checked: 3, passed: 3 }, drills: { checked: 1, passed: 1 } },
        sqliteBackupCount: 3,
        newestSqliteBackupAgeHours: 5,
        stale: false,
        problems: [],
        ...overrides,
    };
}

function drillStatus(overrides = {}) {
    return {
        format: ROLLBACK_DRILL_STATUS_FORMAT,
        version: 1,
        finishedAt: hoursAgo(24),
        ok: true,
        steps: [{ name: 'save-v16-workspace', ok: true }, { name: 'rollback-payload-identical', ok: true }],
        ...overrides,
    };
}

const readyReadiness = {
    ready: true,
    checks: {
        database: { ok: true, hasWorkspace: true, schemaVersion: 16 },
        runtimeModules: { ok: true, missing: [] },
        backtesting: { ok: true, enabled: false },
    },
};

describe('backup verification status summary', () => {
    it('summarizes a fresh successful verification as ok', () => {
        const summary = summarizeBackupVerificationStatus(backupStatus(), { now });
        expect(summary).toMatchObject({
            state: 'ok', ok: true, ageHours: 2,
            sqliteChecked: 3, sqlitePassed: 3, drillsPassed: 1,
            sqliteBackupCount: 3, newestSqliteBackupAgeHours: 5,
        });
    });

    it('missing, malformed and future-dated statuses are unknown, never ok', () => {
        for (const input of [null, undefined, 'x', [], {}, backupStatus({ format: 'OTHER' }),
            backupStatus({ version: 2 }), backupStatus({ finishedAt: 'not-a-date' }),
            backupStatus({ finishedAt: hoursAgo(-2) })]) {
            const summary = summarizeBackupVerificationStatus(input, { now });
            expect(summary.state).toBe('unknown');
            expect(summary.ok).toBeNull();
        }
    });

    it('failed and stale verifications are distinguished', () => {
        expect(summarizeBackupVerificationStatus(backupStatus({ ok: false }), { now }).state)
            .toBe('failed');
        expect(summarizeBackupVerificationStatus(backupStatus({ finishedAt: hoursAgo(49) }), { now }).state)
            .toBe('stale');
    });

    it('problem strings are capped and path-redacted', () => {
        const problems = sanitizeProblems([
            'failed at /home/operator/backups/pfo.sqlite badly',
            ...Array.from({ length: 9 }, (_, i) => `problem ${i}`),
            42, '',
        ]);
        expect(problems).toHaveLength(5);
        expect(problems[0]).toContain('<path>');
        expect(problems[0]).not.toContain('/home/operator');
    });
});

describe('rollback drill status summary', () => {
    it('summarizes ok, failed (incl. ok:true with a failed step) and stale', () => {
        expect(summarizeRollbackDrillStatus(drillStatus(), { now }))
            .toMatchObject({ state: 'ok', stepsChecked: 2, stepsPassed: 2 });
        expect(summarizeRollbackDrillStatus(drillStatus({
            steps: [{ name: 'a', ok: true }, { name: 'b', ok: false }],
        }), { now })).toMatchObject({ state: 'failed', failedSteps: ['b'] });
        expect(summarizeRollbackDrillStatus(drillStatus({ finishedAt: hoursAgo(24 * 91) }), { now }).state)
            .toBe('stale');
        expect(summarizeRollbackDrillStatus(null, { now }).state).toBe('unknown');
    });
});

describe('readStatusFile', () => {
    it('reads a small JSON status and refuses missing/oversized/invalid files', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-monitoring-'));
        try {
            const good = join(dir, 'status.json');
            writeFileSync(good, JSON.stringify(backupStatus()));
            expect(readStatusFile(good)?.format).toBe(BACKUP_VERIFICATION_STATUS_FORMAT);
            expect(readStatusFile(join(dir, 'missing.json'))).toBeNull();
            const bad = join(dir, 'bad.json');
            writeFileSync(bad, '{not json');
            expect(readStatusFile(bad)).toBeNull();
            const big = join(dir, 'big.json');
            writeFileSync(big, JSON.stringify({ pad: 'x'.repeat(70 * 1024) }));
            expect(readStatusFile(big)).toBeNull();
            expect(readStatusFile(null)).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('buildMonitoringStatus alerts', () => {
    const healthy = {
        readiness: readyReadiness,
        metrics: { requestsTotal: 100, byStatusClass: { '5xx': 1 }, durationMs: { mean: 12 } },
        backupVerification: summarizeBackupVerificationStatus(backupStatus(), { now }),
        rollbackDrill: summarizeRollbackDrillStatus(drillStatus(), { now }),
        now,
    };

    it('healthy inputs produce ok with no alerts', () => {
        const status = buildMonitoringStatus(healthy);
        expect(status.status).toBe('ok');
        expect(status.alerts).toEqual([]);
        expect(status.ready).toBe(true);
    });

    it('carries process uptime for the operator, null when unknown (Wave K2)', () => {
        // Uptime moved here from the ungated health probe; malformed
        // values read as unknown, never as a fabricated number.
        expect(buildMonitoringStatus({ ...healthy, uptimeMs: 1234 }).uptimeMs).toBe(1234);
        expect(buildMonitoringStatus({ ...healthy, uptimeMs: 0 }).uptimeMs).toBe(0);
        expect(buildMonitoringStatus(healthy).uptimeMs).toBeNull();
        for (const malformed of [-1, Number.NaN, '1234', {}]) {
            expect(buildMonitoringStatus({ ...healthy, uptimeMs: malformed }).uptimeMs).toBeNull();
        }
    });

    it('unknown backup/drill status degrades instead of reading healthy', () => {
        const status = buildMonitoringStatus({ readiness: readyReadiness, now });
        expect(status.status).toBe('degraded');
        expect(status.alerts.map((entry) => entry.id)).toEqual(
            expect.arrayContaining(['backup-verification-unknown', 'rollback-drill-unknown']));
    });

    it('database not ready and failed verification are critical, sorted first', () => {
        const status = buildMonitoringStatus({
            ...healthy,
            readiness: { ready: false, checks: { database: { ok: false }, runtimeModules: { ok: true, missing: [] } } },
            backupVerification: summarizeBackupVerificationStatus(backupStatus({ ok: false }), { now }),
        });
        expect(status.status).toBe('critical');
        expect(status.alerts[0].severity).toBe('critical');
        expect(status.alerts.map((entry) => entry.id)).toEqual(
            expect.arrayContaining(['database-not-ready', 'backup-verification-failed']));
    });

    it('stale newest backup, zero backups, error rate and latency warn', () => {
        const status = buildMonitoringStatus({
            ...healthy,
            metrics: { requestsTotal: 100, byStatusClass: { '5xx': 20 }, durationMs: { mean: 2500 } },
            backupVerification: summarizeBackupVerificationStatus(
                backupStatus({ sqliteBackupCount: 0, newestSqliteBackupAgeHours: 200 }), { now }),
        });
        expect(status.alerts.map((entry) => entry.id)).toEqual(expect.arrayContaining(
            ['newest-backup-stale', 'no-sqlite-backups', 'request-error-rate', 'request-latency']));
    });

    it('payload capacity warns at 80% and escalates at 95% (ruling 5A)', () => {
        const warn = buildMonitoringStatus({ ...healthy, capacity: { payloadBytes: 27_000_000, maxBytes: 33554432, percent: 80.5, warningThresholdPercent: 80, state: 'warning' } });
        expect(warn.capacity.percent).toBe(80.5);
        expect(warn.alerts.find((e) => e.id === 'payload-capacity-warning')?.severity).toBe('warning');
        const crit = buildMonitoringStatus({ ...healthy, capacity: { percent: 96, warningThresholdPercent: 80 } });
        expect(crit.alerts.find((e) => e.id === 'payload-capacity-warning')?.severity).toBe('critical');
        const ok = buildMonitoringStatus({ ...healthy, capacity: { percent: 79.9, warningThresholdPercent: 80 } });
        expect(ok.alerts.map((e) => e.id)).not.toContain('payload-capacity-warning');
        expect(buildMonitoringStatus({ ...healthy }).capacity).toBeNull();
    });

    it('error rate needs a minimum sample', () => {
        const status = buildMonitoringStatus({
            ...healthy,
            metrics: { requestsTotal: 3, byStatusClass: { '5xx': 3 }, durationMs: { mean: 5 } },
        });
        expect(status.alerts.map((entry) => entry.id)).not.toContain('request-error-rate');
    });
});
