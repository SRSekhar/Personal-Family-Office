import { describe, expect, it, vi } from 'vitest';

import { MarketDataProviderError } from '../src/execution.js';
import { createFetchTransport, mapHttpStatusToProviderError } from '../src/transport.js';

describe('HTTP status mapping', () => {
    it('maps statuses to provider error codes without surfacing bodies or URLs', () => {
        expect(mapHttpStatusToProviderError(404).code).toBe('not-found');
        expect(mapHttpStatusToProviderError(429).code).toBe('rate-limited');
        expect(mapHttpStatusToProviderError(429).retryable).toBe(true);
        expect(mapHttpStatusToProviderError(401).code).toBe('unauthorized');
        expect(mapHttpStatusToProviderError(403).code).toBe('forbidden');
        expect(mapHttpStatusToProviderError(400).code).toBe('invalid-request');
        expect(mapHttpStatusToProviderError(503).code).toBe('unavailable');
        expect(mapHttpStatusToProviderError(503).retryable).toBe(true);
        expect(mapHttpStatusToProviderError(200).code).toBe('unknown');
        expect(mapHttpStatusToProviderError(404).message).not.toContain('http');
    });
});

describe('fetch transport', () => {
    it('returns the body for a 200 response', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            text: () => Promise.resolve('a,b\n1,2'),
        });
        const transport = createFetchTransport(fetchImpl);
        const result = await transport.fetchText(
            'https://example.test/file.csv',
            AbortSignal.timeout(1000),
        );
        expect(result).toEqual({ status: 200, body: 'a,b\n1,2' });
        expect(fetchImpl).toHaveBeenCalledWith(
            'https://example.test/file.csv',
            expect.objectContaining({ method: 'GET', redirect: 'error' }),
        );
    });

    it('maps HTTP failures and network failures to provider errors', async () => {
        const failing = vi
            .fn()
            .mockResolvedValue({ ok: false, status: 404, text: () => Promise.resolve('') });
        const transport = createFetchTransport(failing);
        await expect(
            transport.fetchText('https://example.test/missing.csv', AbortSignal.timeout(1000)),
        ).rejects.toMatchObject({ code: 'not-found' });

        const offline = vi.fn().mockRejectedValue(new Error('socket hang up'));
        const offlineTransport = createFetchTransport(offline);
        await expect(
            offlineTransport.fetchText('https://example.test/file.csv', AbortSignal.timeout(1000)),
        ).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('propagates cancellation', async () => {
        const fetchImpl = vi
            .fn()
            .mockImplementation((_url: string, init: { signal: AbortSignal }) => {
                return new Promise((_resolve, reject) => {
                    init.signal.addEventListener('abort', () => {
                        const error = new Error('aborted');
                        error.name = 'AbortError';
                        reject(error);
                    });
                });
            });
        const transport = createFetchTransport(fetchImpl);
        const controller = new AbortController();
        const pending = transport.fetchText('https://example.test/file.csv', controller.signal);
        controller.abort();
        await expect(pending).rejects.toBeInstanceOf(MarketDataProviderError);
        await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    });

    it('streams the body under a byte cap and cancels past it', async () => {
        let cancelled = false;
        const stream = new ReadableStream<Uint8Array>({
            pull(controller): void {
                controller.enqueue(new TextEncoder().encode('x'.repeat(64)));
            },
            cancel(): void {
                cancelled = true;
            },
        });
        const fetchImpl = vi
            .fn()
            .mockResolvedValue(
                new Response(stream, { status: 200, headers: { 'content-type': 'text/csv' } }),
            );
        const transport = createFetchTransport(fetchImpl, 16);
        await expect(
            transport.fetchText('https://example.test/file.csv', AbortSignal.timeout(1000)),
        ).rejects.toMatchObject({ code: 'unknown' });
        expect(cancelled).toBe(true);
    });

    it('refuses a declared Content-Length over the cap before reading', async () => {
        const fetchImpl = vi
            .fn()
            .mockResolvedValue(
                new Response('a,b', { status: 200, headers: { 'content-length': '999999999' } }),
            );
        const transport = createFetchTransport(fetchImpl, 16);
        await expect(
            transport.fetchText('https://example.test/file.csv', AbortSignal.timeout(1000)),
        ).rejects.toMatchObject({ code: 'unknown' });
    });

    it('decodes multi-byte text split across streamed chunks', async () => {
        const bytes = new TextEncoder().encode('symbol,₹\nINFY,10');
        const stream = new ReadableStream<Uint8Array>({
            start(controller): void {
                // Split inside the 3-byte rupee sign.
                controller.enqueue(bytes.slice(0, 8));
                controller.enqueue(bytes.slice(8));
                controller.close();
            },
        });
        const fetchImpl = vi.fn().mockResolvedValue(new Response(stream, { status: 200 }));
        const transport = createFetchTransport(fetchImpl);
        const result = await transport.fetchText(
            'https://example.test/file.csv',
            AbortSignal.timeout(1000),
        );
        expect(result.body).toBe('symbol,₹\nINFY,10');
    });

    it('requires a fetch implementation', () => {
        expect(() => createFetchTransport(42 as unknown as typeof fetch)).toThrow(
            /fetch implementation/i,
        );
    });
});
