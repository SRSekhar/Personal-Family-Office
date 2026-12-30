import { createServer, get } from 'node:http';
import { setTimeout } from 'node:timers';
import { afterEach, describe, expect, it } from 'vitest';

import { createGracefulShutdown } from './graceful-shutdown.mjs';

const servers = [];

function listen(server) {
    servers.push(server);
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

afterEach(async () => {
    for (const server of servers.splice(0)) {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(() => resolve()));
    }
});

describe('createGracefulShutdown', () => {
    it('rejects a missing server and a non-positive drain bound', () => {
        expect(() => createGracefulShutdown(null)).toThrow(TypeError);
        const server = createServer(() => {});
        expect(() => createGracefulShutdown(server, { drainTimeoutMs: 0 })).toThrow(TypeError);
        expect(() => createGracefulShutdown(server, { drainTimeoutMs: Number.NaN })).toThrow(TypeError);
    });

    it('drains an idle keep-alive connection promptly instead of waiting for it', async () => {
        const server = createServer((request, response) => response.end('ok'));
        server.keepAliveTimeout = 60_000;
        const port = await listen(server);
        await new Promise((resolve, reject) => {
            const request = get({ host: '127.0.0.1', port, agent: false, headers: { connection: 'keep-alive' } }, (response) => {
                response.resume();
                response.on('end', resolve);
            });
            request.on('error', reject);
        });
        let drained = false;
        let forced = null;
        const shutdown = createGracefulShutdown(server, {
            drainTimeoutMs: 5_000,
            onDrained: () => { drained = true; },
            onForced: (reason) => { forced = reason; },
        });
        const startedAt = Date.now();
        shutdown.stop();
        await expect.poll(() => shutdown.state, { timeout: 2_000 }).toBe('done');
        expect(Date.now() - startedAt).toBeLessThan(2_000);
        expect(drained).toBe(true);
        expect(forced).toBeNull();
        // Idempotent: further stop requests are no-ops.
        shutdown.stop();
        expect(shutdown.state).toBe('done');
        expect(forced).toBeNull();
    });

    it('force-closes a hung in-flight request at the drain bound and reports it', async () => {
        const server = createServer(() => { /* never responds */ });
        const port = await listen(server);
        const request = get({ host: '127.0.0.1', port, agent: false }, () => {});
        request.on('error', () => {});
        await new Promise((resolve) => setTimeout(resolve, 50));
        let drained = false;
        let forced = null;
        const shutdown = createGracefulShutdown(server, {
            drainTimeoutMs: 100,
            onDrained: () => { drained = true; },
            onForced: (reason) => { forced = reason; },
        });
        shutdown.stop();
        expect(shutdown.state).toBe('draining');
        await expect.poll(() => shutdown.state, { timeout: 2_000 }).toBe('done');
        expect(forced).toBe('drain-timeout');
        expect(drained).toBe(false);
    });

    it('a second stop request forces the drain immediately', async () => {
        const server = createServer(() => { /* never responds */ });
        const port = await listen(server);
        const request = get({ host: '127.0.0.1', port, agent: false }, () => {});
        request.on('error', () => {});
        await new Promise((resolve) => setTimeout(resolve, 50));
        let forced = null;
        const shutdown = createGracefulShutdown(server, {
            drainTimeoutMs: 60_000,
            onForced: (reason) => { forced = reason; },
        });
        shutdown.stop();
        shutdown.stop();
        expect(forced).toBe('second-signal');
        await expect.poll(() => shutdown.state, { timeout: 2_000 }).toBe('done');
    });
});
