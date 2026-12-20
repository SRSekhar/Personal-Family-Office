import { describe, expect, it } from 'vitest';
import { createServerLogger, isSafeRequestId, logRequest, newRequestId, redactLogFields } from './server-log.mjs';

describe('server structured logging and correlation ids', () => {
    it('accepts only safe correlation ids', () => {
        expect(isSafeRequestId('abc-123_XYZ')).toBe(true);
        expect(isSafeRequestId('')).toBe(false);
        expect(isSafeRequestId('has space')).toBe(false);
        expect(isSafeRequestId('has\nnewline')).toBe(false);
        expect(isSafeRequestId('has"quote')).toBe(false);
        expect(isSafeRequestId('x'.repeat(65))).toBe(false);
        expect(isSafeRequestId(null)).toBe(false);
        expect(isSafeRequestId(42)).toBe(false);
    });

    it('honors a safe incoming request id and generates one otherwise', () => {
        expect(newRequestId({ headers: { 'x-request-id': 'operator-42' } })).toBe('operator-42');
        const generated = newRequestId({ headers: { 'x-request-id': 'bad id!' } });
        expect(generated).toMatch(/^[0-9a-f-]{36}$/u);
        expect(newRequestId({ headers: {} })).toMatch(/^[0-9a-f-]{36}$/u);
        expect(newRequestId(null)).toMatch(/^[0-9a-f-]{36}$/u);
    });

    it('writes one JSON line per event with level, message and fields only', () => {
        const lines = [];
        const logger = createServerLogger({
            output: {
                write: (text) => {
                    lines.push(text);
                },
            },
            now: () => '2026-12-01T00:00:00.000Z',
        });
        logger.info('server.started', { port: 4173 });
        logger.error('http.error', { requestId: 'r-1', status: 500 });
        expect(lines).toHaveLength(2);
        expect(JSON.parse(lines[0])).toEqual({
            ts: '2026-12-01T00:00:00.000Z',
            level: 'info',
            message: 'server.started',
            port: 4173,
        });
        expect(JSON.parse(lines[1]).level).toBe('error');
    });

    it('logs request completions without bodies, headers or payloads', () => {
        const lines = [];
        const logger = createServerLogger({
            output: {
                write: (text) => {
                    lines.push(text);
                },
            },
        });
        logRequest(logger, {
            requestId: 'r-9',
            method: 'GET',
            path: '/api/v1/health',
            status: 200,
            durationMs: 3,
        });
        const event = JSON.parse(lines[0]);
        expect(event).toEqual(
            expect.objectContaining({
                level: 'info',
                message: 'http.request',
                requestId: 'r-9',
                method: 'GET',
                path: '/api/v1/health',
                status: 200,
                durationMs: 3,
            }),
        );
        expect(Object.keys(event).sort()).toEqual(
            [
                'durationMs',
                'level',
                'message',
                'method',
                'path',
                'requestId',
                'status',
                'ts',
            ].sort(),
        );
    });

    it('redacts sensitive keys, truncates strings and bounds cycles', () => {
        const cyclic = { status: 200 };
        cyclic.self = cyclic;
        const redacted = redactLogFields({
            status: 200,
            operatorToken: 'super-secret',
            nested: { accountId: 'acct-1', balance: 12345, note: 'x'.repeat(400) },
            cyclic,
        });
        expect(redacted.status).toBe(200);
        expect(redacted.operatorToken).toBe('[redacted]');
        expect(redacted.nested.accountId).toBe('[redacted]');
        expect(redacted.nested.balance).toBe('[redacted]');
        expect(redacted.nested.note.length).toBeLessThan(300);
        expect(redacted.nested.note).toContain('[truncated]');
        expect(redacted.cyclic.self).toBe('[circular]');
        expect(JSON.stringify(redacted)).not.toContain('super-secret');
    });

    it('applies redaction inside the logger itself', () => {
        const lines = [];
        const logger = createServerLogger({ output: { write: (text) => lines.push(text) } });
        logger.info('test.event', { apiKey: 'LLM_secret', schemaVersion: 16 });
        const event = JSON.parse(lines[0]);
        expect(event.apiKey).toBe('[redacted]');
        expect(event.schemaVersion).toBe(16);
        expect(lines[0]).not.toContain('LLM_secret');
    });
});
