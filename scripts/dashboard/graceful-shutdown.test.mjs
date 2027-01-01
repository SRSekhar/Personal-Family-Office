import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { createServer, get } from 'node:http';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { URL } from 'node:url';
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
        expect(() => createGracefulShutdown(server, { signalTarget: {} })).toThrow(TypeError);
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

    it('removes exactly its signal handlers after a signal-driven shutdown completes', async () => {
        const server = createServer((request, response) => response.end('ok'));
        await listen(server);
        const signalTarget = new EventEmitter();
        let unrelatedSignals = 0;
        const unrelated = () => { unrelatedSignals += 1; };
        signalTarget.on('SIGINT', unrelated);
        let drained = false;
        const shutdown = createGracefulShutdown(server, {
            signalTarget,
            onDrained: () => { drained = true; },
        });
        expect(signalTarget.listenerCount('SIGINT')).toBe(2);
        expect(signalTarget.listenerCount('SIGTERM')).toBe(1);

        signalTarget.emit('SIGTERM');
        await expect.poll(() => shutdown.state, { timeout: 2_000 }).toBe('done');
        expect(drained).toBe(true);
        // Only the unrelated handler remains; a later signal reaches
        // it (or, on a real process, the default action) instead of
        // being swallowed by the finished shutdown.
        expect(signalTarget.listeners('SIGINT')).toEqual([unrelated]);
        expect(signalTarget.listenerCount('SIGTERM')).toBe(0);
        signalTarget.emit('SIGINT');
        expect(unrelatedSignals).toBe(1);
        expect(shutdown.state).toBe('done');
    });

    it('removes its signal handlers when the server is closed externally, idempotently', async () => {
        const server = createServer((request, response) => response.end('ok'));
        await listen(server);
        const signalTarget = new EventEmitter();
        const shutdown = createGracefulShutdown(server, { signalTarget });
        expect(signalTarget.listenerCount('SIGINT')).toBe(1);
        expect(signalTarget.listenerCount('SIGTERM')).toBe(1);

        await new Promise((resolve) => server.close(() => resolve()));
        expect(signalTarget.listenerCount('SIGINT')).toBe(0);
        expect(signalTarget.listenerCount('SIGTERM')).toBe(0);

        // Double-close and repeated removal are safe and must not
        // remove a handler registered after ours was removed — even
        // one that is `shutdown.stop` itself.
        signalTarget.on('SIGINT', shutdown.stop);
        shutdown.removeSignalHandlers();
        shutdown.removeSignalHandlers();
        await new Promise((resolve) => server.close(() => resolve()));
        expect(signalTarget.listeners('SIGINT')).toEqual([shutdown.stop]);
    });

    it('a second signal still forces the drain, then handlers are removed', async () => {
        const server = createServer(() => { /* never responds */ });
        const port = await listen(server);
        const request = get({ host: '127.0.0.1', port, agent: false }, () => {});
        request.on('error', () => {});
        await new Promise((resolve) => setTimeout(resolve, 50));
        const signalTarget = new EventEmitter();
        let forced = null;
        const shutdown = createGracefulShutdown(server, {
            drainTimeoutMs: 60_000,
            signalTarget,
            onForced: (reason) => { forced = reason; },
        });
        signalTarget.emit('SIGINT');
        expect(shutdown.state).toBe('draining');
        // Handlers stay installed while draining so this second
        // signal forces instead of killing the process abruptly.
        expect(signalTarget.listenerCount('SIGINT')).toBe(1);
        signalTarget.emit('SIGINT');
        expect(forced).toBe('second-signal');
        await expect.poll(() => shutdown.state, { timeout: 2_000 }).toBe('done');
        expect(signalTarget.listenerCount('SIGINT')).toBe(0);
        expect(signalTarget.listenerCount('SIGTERM')).toBe(0);
    });

    // POSIX only: Windows cannot deliver SIGINT to a child (see
    // scripts/tests/signal-test-preload.mjs), and process.emit()
    // would not exercise the default action this pins.
    it.skipIf(process.platform === 'win32')(
        'a later SIGINT is not swallowed after close in a real process that stays alive',
        async () => {
            const moduleUrl = new URL('./graceful-shutdown.mjs', import.meta.url).href;
            const childScript = [
                `import { createServer } from 'node:http';`,
                `import { createGracefulShutdown } from ${JSON.stringify(moduleUrl)};`,
                `const server = createServer((request, response) => response.end('ok'));`,
                `createGracefulShutdown(server, { signalTarget: process });`,
                `server.listen(0, '127.0.0.1', () => {`,
                `    server.close(() => {`,
                `        process.stdout.write('closed\\n');`,
                // Stay alive for "other work" after the server closed:
                // a leftover handler would swallow the SIGINT below
                // and this child would never exit.
                `        setInterval(() => {}, 1_000);`,
                `    });`,
                `});`,
            ].join('\n');
            const child = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stderr = '';
            child.stderr.on('data', (chunk) => { stderr += chunk; });
            try {
                await new Promise((resolve, reject) => {
                    let stdout = '';
                    child.stdout.on('data', (chunk) => {
                        stdout += chunk;
                        if (stdout.includes('closed')) resolve();
                    });
                    child.once('exit', () => reject(new Error(`child exited before close: ${stderr}`)));
                });
                child.kill('SIGINT');
                const [code, signal] = await Promise.race([
                    once(child, 'exit'),
                    new Promise((resolve, reject) => setTimeout(
                        () => reject(new Error(`later SIGINT was swallowed; child still alive. stderr: ${stderr}`)),
                        5_000,
                    )),
                ]);
                // Terminated by the signal's default action, not a
                // clean exit and not swallowed.
                expect(signal).toBe('SIGINT');
                expect(code).toBeNull();
            } finally {
                child.kill('SIGKILL');
            }
        },
        15_000,
    );
});
