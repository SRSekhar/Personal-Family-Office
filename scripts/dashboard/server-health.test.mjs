import { describe, expect, it } from 'vitest';
import {
    HEALTH_PATH,
    READINESS_PATH,
    buildHealthStatus,
    buildReadinessStatus,
    verifyDatabaseStartup,
} from './server-health.mjs';

describe('dashboard health and readiness probes', () => {
    it('exposes stable probe paths', () => {
        expect(HEALTH_PATH).toBe('/api/v1/health');
        expect(READINESS_PATH).toBe('/api/v1/ready');
    });

    it('reports liveness without touching the database', () => {
        const status = buildHealthStatus({ startedAt: 1000, now: () => 1500 });
        expect(status).toEqual({ status: 'ok', uptimeMs: 500 });
    });

    it('is not ready without a database', () => {
        const status = buildReadinessStatus({ database: null, missingRuntimeModules: [] });
        expect(status.ready).toBe(false);
        expect(status.checks.database.ok).toBe(false);
        expect(status.checks.database.reason).toMatch(/not configured/u);
    });

    it('is not ready when the database status read fails', () => {
        const status = buildReadinessStatus({
            database: {
                getStatus: () => {
                    throw new Error('boom');
                },
            },
            missingRuntimeModules: [],
        });
        expect(status.ready).toBe(false);
        expect(status.checks.database).toEqual({
            ok: false,
            reason: 'Database status could not be read.',
        });
    });

    it('is ready with a healthy database and no missing modules', () => {
        const status = buildReadinessStatus({
            database: { getStatus: () => ({ hasWorkspace: true, schemaVersion: 13 }) },
            backtestWorkspace: { listDatasets: () => [] },
            missingRuntimeModules: [],
        });
        expect(status).toEqual({
            ready: true,
            checks: {
                database: { ok: true, hasWorkspace: true, schemaVersion: 13 },
                runtimeModules: { ok: true, missing: [] },
                backtesting: { ok: true, enabled: true },
            },
        });
    });

    it('stays ready when backtesting is disabled by configuration', () => {
        const status = buildReadinessStatus({
            database: { getStatus: () => ({ hasWorkspace: false, schemaVersion: 13 }) },
            backtestWorkspace: null,
            missingRuntimeModules: [],
        });
        expect(status.ready).toBe(true);
        expect(status.checks.backtesting).toEqual({ ok: true, enabled: false });
    });

    it('is not ready when generated runtime modules are missing', () => {
        const status = buildReadinessStatus({
            database: { getStatus: () => ({ hasWorkspace: false, schemaVersion: 13 }) },
            missingRuntimeModules: ['calculators-runtime/Cagr.js'],
        });
        expect(status.ready).toBe(false);
        expect(status.checks.runtimeModules).toEqual({
            ok: false,
            missing: ['calculators-runtime/Cagr.js'],
            reason: 'Generated dashboard runtime modules are missing.',
        });
    });

    it('startup verification passes a healthy database and logs its schema', () => {
        const logged = [];
        const logger = {
            info: (message, fields) => {
                logged.push({ message, fields });
            },
        };
        const status = verifyDatabaseStartup(
            {
                checkIntegrity: () => ({ ok: true, messages: ['ok'] }),
                getStatus: () => ({ hasWorkspace: true, schemaVersion: 13 }),
            },
            logger,
        );
        expect(status).toEqual({ hasWorkspace: true, schemaVersion: 13 });
        expect(logged).toEqual([
            { message: 'server.database.ready', fields: { schemaVersion: 13, hasWorkspace: true } },
        ]);
    });

    it('startup verification throws fail-closed with a recovery pointer', () => {
        expect(() =>
            verifyDatabaseStartup({
                checkIntegrity: () => ({ ok: false, messages: ['*** corrupt ***'] }),
                getStatus: () => {
                    throw new Error('must not run');
                },
            }),
        ).toThrow(/startup integrity check.*LOCAL_BACKUP_AND_RECOVERY\.md/u);
        expect(() =>
            verifyDatabaseStartup({
                checkIntegrity: () => {
                    throw new Error('unreadable');
                },
                getStatus: () => {
                    throw new Error('must not run');
                },
            }),
        ).toThrow(/startup integrity check/u);
    });
});
