import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIT_EVENTS, createAuditLogger, resolveAuditLogPath } from './server-audit.mjs';

const temporaryDirectories = [];
afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

describe('audit logging', () => {
    it('appends JSONL events to the audit file with identifiers only', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-'));
        temporaryDirectories.push(directory);
        const filePath = join(directory, 'audit.jsonl');
        const audit = createAuditLogger({ filePath, now: () => '2026-12-01T00:00:00.000Z' });
        expect(audit.fileReady).toBe(true);
        audit.record(AUDIT_EVENTS.LOGIN_SUCCESS, { method: 'session' }, 'req-1');
        audit.record(
            AUDIT_EVENTS.WORKSPACE_SAVE,
            { updatedAt: '2026-12-01T00:00:00.000Z', recordCount: 3 },
            'req-2',
        );
        const lines = (await readFile(filePath, 'utf8'))
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
        expect(lines).toHaveLength(2);
        expect(lines[0]).toEqual({
            ts: '2026-12-01T00:00:00.000Z',
            event: 'auth.login.success',
            requestId: 'req-1',
            method: 'session',
        });
        expect(lines[1].event).toBe('workspace.save');
        expect(lines[1].recordCount).toBe(3);
        // No token, session id, body or financial payload is ever recorded.
        expect(JSON.stringify(lines)).not.toContain('operator-token');
        if (process.platform !== 'win32') {
            expect((await stat(filePath)).mode & 0o777).toBe(0o600);
        }
    });

    it('falls back to the structured logger when no file sink is configured', () => {
        const lines = [];
        const audit = createAuditLogger({
            output: {
                info: (message, fields) => {
                    lines.push({ message, fields });
                },
            },
        });
        audit.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'invalid credential' }, 'req-7');
        expect(lines).toHaveLength(1);
        expect(lines[0].message).toBe('audit.event');
        expect(lines[0].fields).toMatchObject({
            audit: true,
            event: 'auth.login.failure',
            requestId: 'req-7',
        });
    });

    it('falls back to the logger when the file sink cannot be created', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-audit-'));
        temporaryDirectories.push(directory);
        const lines = [];
        // A directory as the file path: appends always fail.
        const audit = createAuditLogger({
            filePath: directory,
            output: {
                info: (message, fields) => {
                    lines.push({ message, fields });
                },
            },
        });
        expect(audit.fileReady).toBe(false);
        expect(() => audit.record(AUDIT_EVENTS.LOGOUT, {}, 'req-8')).not.toThrow();
        expect(lines).toHaveLength(1);
        expect(lines[0].fields.event).toBe('auth.logout');
    });

    it('resolves the audit file path from the environment', () => {
        expect(resolveAuditLogPath({})).toBeNull();
        expect(resolveAuditLogPath({ PFO_AUDIT_LOG_PATH: '  ' })).toBeNull();
        expect(resolveAuditLogPath({ PFO_AUDIT_LOG_PATH: ' /var/log/pfo/audit.jsonl ' })).toBe(
            '/var/log/pfo/audit.jsonl',
        );
    });
});

describe('audit record never fails the audited operation', () => {
    it('does not throw when the logger sink throws', () => {
        const audit = createAuditLogger({
            output: { info: () => { throw new Error('logger unavailable'); } },
        });
        // Callers record after commit (e.g. workspace restore): a
        // throwing sink would report a committed restore as failed.
        expect(() => audit.record(AUDIT_EVENTS.WORKSPACE_RESTORE, { recordCount: 1 }, 'req-9')).not.toThrow();
    });

    it('does not throw on unserializable detail', () => {
        const audit = createAuditLogger({ output: { info: () => {} } });
        const detail = {};
        detail.self = detail;
        expect(() => audit.record(AUDIT_EVENTS.WORKSPACE_RESTORE, detail, 'req-10')).not.toThrow();
    });
});
