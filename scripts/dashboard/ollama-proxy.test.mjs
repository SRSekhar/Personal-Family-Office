import { tmpdir as fixtureTempDirectory } from 'node:os';
/* global AbortSignal, ReadableStream, Response, fetch */
import { describe, expect, it, vi } from 'vitest';

import {
    OLLAMA_PROXY_PATH,
    parseOllamaProxyConfig,
    runOllamaProxy,
    validateOllamaProxyEndpoint,
    validateOllamaProxyRequest,
} from './ollama-proxy.mjs';
import { createDashboardServer } from './serve.mjs';

const validBody = {
    endpoint: 'http://127.0.0.1:11434',
    model: 'llama3.1',
    ownerApprovedActivation: true,
    system: 'Cite facts.',
    prompt: 'Explain [fact:valued-total].',
};

function enabledConfig(overrides = {}) {
    return parseOllamaProxyConfig({ enabled: true, ...overrides });
}

describe('Ollama proxy config (ruling 6A)', () => {
    it('is disabled by default and only exact true activates', () => {
        expect(parseOllamaProxyConfig(undefined, {}).enabled).toBe(false);
        expect(parseOllamaProxyConfig(undefined, { PFO_OLLAMA_PROXY_ENABLED: 'true' }).enabled).toBe(true);
        expect(() => parseOllamaProxyConfig(undefined, { PFO_OLLAMA_PROXY_ENABLED: 'yes' }))
            .toThrow(/exactly "true" or "false"/u);
        expect(() => parseOllamaProxyConfig({ enabled: 'TRUE' })).toThrow(/exactly/u);
    });

    it('endpoint is loopback origin only, credential-free', () => {
        expect(validateOllamaProxyEndpoint('http://localhost:11434/')).toBe('http://localhost:11434');
        expect(validateOllamaProxyEndpoint('http://[::1]:11434')).toBe('http://[::1]:11434');
        for (const bad of [
            'https://models.example.com',
            'http://192.168.1.10:11434',
            'http://user:pass@127.0.0.1:11434',
            'http://127.0.0.1:11434/api',
            'http://127.0.0.1:11434?x=1',
            'ftp://127.0.0.1:11434',
            '',
        ]) {
            expect(() => validateOllamaProxyEndpoint(bad), bad).toThrow();
        }
        expect(() => parseOllamaProxyConfig({ enabled: true, endpoint: 'https://evil.example' }))
            .toThrow(/not loopback/u);
    });

    it('timeout and model pin are bounded; unknown config fields refused', () => {
        expect(enabledConfig().timeoutMs).toBe(120_000);
        expect(enabledConfig({ timeoutMs: '5000' }).timeoutMs).toBe(5000);
        for (const timeoutMs of [999, 300_001, 1.5, 'soon']) {
            expect(() => enabledConfig({ timeoutMs })).toThrow(/PFO_OLLAMA_TIMEOUT_MS/u);
        }
        expect(enabledConfig({ model: 'llama3.1' }).model).toBe('llama3.1');
        expect(() => enabledConfig({ model: 'bad model!' })).toThrow(/model id/u);
        // A resolved config re-parses cleanly (startDashboardServer
        // resolves once and passes it into createDashboardServer).
        expect(parseOllamaProxyConfig(enabledConfig())).toEqual(enabledConfig());
        expect(() => parseOllamaProxyConfig({ enabled: true, apiKey: 'x' }))
            .toThrow(/Unknown Ollama proxy configuration field/u);
    });
});

describe('Ollama proxy request validation (ruling 6A)', () => {
    it('disabled proxy refuses before any fetch', async () => {
        const fetchImpl = vi.fn();
        const config = parseOllamaProxyConfig({ enabled: false, fetchImpl });
        await expect(runOllamaProxy(validBody, config)).rejects.toMatchObject({ statusCode: 503 });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('per-request owner activation is required', () => {
        expect(() => validateOllamaProxyRequest(
            { ...validBody, ownerApprovedActivation: false }, enabledConfig(),
        )).toThrow(/explicit owner activation/u);
    });

    it('client cannot choose the endpoint or model pin (no SSRF)', () => {
        const config = enabledConfig({ model: 'llama3.1' });
        expect(() => validateOllamaProxyRequest(
            { ...validBody, endpoint: 'http://127.0.0.1:9999' }, config,
        )).toThrow(/does not match the server-configured/u);
        expect(() => validateOllamaProxyRequest(
            { ...validBody, endpoint: 'https://evil.example' }, config,
        )).toThrow(/loopback origin/u);
        expect(() => validateOllamaProxyRequest(
            { ...validBody, model: 'other-model' }, config,
        )).toThrow(/model pin/u);
    });

    it('exact field set and bounded text enforced', () => {
        const config = enabledConfig();
        expect(() => validateOllamaProxyRequest({ ...validBody, apiKey: 'x' }, config))
            .toThrow(/exactly:/u);
        const missing = { ...validBody };
        delete missing.prompt;
        expect(() => validateOllamaProxyRequest(missing, config)).toThrow(/exactly:/u);
        expect(() => validateOllamaProxyRequest({ ...validBody, prompt: '' }, config))
            .toThrow(/prompt text/u);
        expect(() => validateOllamaProxyRequest(
            { ...validBody, prompt: 'x'.repeat(131_073) }, config,
        )).toThrow(/prompt text/u);
        expect(validateOllamaProxyRequest(validBody, config).model).toBe('llama3.1');
    });
});

describe('Ollama proxy forwarding (ruling 6A)', () => {
    it('forwards to configured loopback endpoint, redirects refused, stream off', async () => {
        let seenUrl;
        let seenInit;
        const config = enabledConfig({
            fetchImpl: (url, init) => {
                seenUrl = url;
                seenInit = init;
                return Promise.resolve(new Response(
                    JSON.stringify({ response: ' ok ', done_reason: 'stop' }), { status: 200 },
                ));
            },
        });
        const result = await runOllamaProxy(validBody, config);
        expect(result).toEqual({ response: 'ok', doneReason: 'stop', model: 'llama3.1' });
        expect(seenUrl).toBe('http://127.0.0.1:11434/api/generate');
        expect(seenInit.redirect).toBe('error');
        expect(JSON.parse(seenInit.body)).toEqual({
            model: 'llama3.1', system: validBody.system, prompt: validBody.prompt, stream: false,
        });
        expect(seenInit.signal).toBeInstanceOf(AbortSignal);
    });

    it('timeout, unreachable, HTTP error, oversized and incomplete responses fail closed', async () => {
        const cases = [
            [() => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })), 504],
            [() => Promise.reject(new Error('refused')), 502],
            [() => Promise.resolve(new Response('no', { status: 500 })), 502],
            [() => Promise.resolve(new Response('x'.repeat(2_000_001), { status: 200 })), 502],
            [() => Promise.resolve(new Response(
                JSON.stringify({ response: 'partial', done_reason: 'length' }), { status: 200 },
            )), 502],
            [() => Promise.resolve(new Response('not json', { status: 200 })), 502],
        ];
        for (const [fetchImpl, statusCode] of cases) {
            await expect(runOllamaProxy(validBody, enabledConfig({ fetchImpl })))
                .rejects.toMatchObject({ statusCode });
        }
    });
});

describe('Ollama proxy route (ruling 6A)', () => {
    async function withServer(options, run) {
        const server = createDashboardServer(fixtureTempDirectory(), {
            operatorAuth: { enabled: false },
            auditLogPath: '',
            ...options,
        });
        await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
        try {
            await run(`http://127.0.0.1:${server.address().port}`);
        } finally {
            await new Promise((resolvePromise) => server.close(resolvePromise));
        }
    }

    it('disabled by default: 503, upstream never called, CSP stays connect-src self', async () => {
        const fetchImpl = vi.fn();
        await withServer({ ollamaProxy: { enabled: false, fetchImpl } }, async (base) => {
            const response = await fetch(`${base}${OLLAMA_PROXY_PATH}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validBody),
            });
            expect(response.status).toBe(503);
            expect(response.headers.get('content-security-policy')).toContain("connect-src 'self'");
            expect((await response.json()).error).toContain('PFO_OLLAMA_PROXY_ENABLED=true');
        });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('enabled: same-origin POST forwards; cross-site and wrong method refused', async () => {
        const fetchImpl = vi.fn(() => Promise.resolve(new Response(
            JSON.stringify({ response: 'commentary', done_reason: 'stop' }), { status: 200 },
        )));
        await withServer({ ollamaProxy: { enabled: true, fetchImpl } }, async (base) => {
            const ok = await fetch(`${base}${OLLAMA_PROXY_PATH}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validBody),
            });
            expect(ok.status).toBe(200);
            expect((await ok.json()).response).toBe('commentary');

            const crossSite = await fetch(`${base}${OLLAMA_PROXY_PATH}`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    origin: 'http://evil.example',
                    'sec-fetch-site': 'cross-site',
                },
                body: JSON.stringify(validBody),
            });
            expect(crossSite.status).toBe(403);

            const get = await fetch(`${base}${OLLAMA_PROXY_PATH}`);
            expect(get.status).toBe(405);

            const wrongType = await fetch(`${base}${OLLAMA_PROXY_PATH}`, {
                method: 'POST',
                headers: { 'content-type': 'text/plain' },
                body: JSON.stringify(validBody),
            });
            expect(wrongType.status).toBe(415);
        });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('operator-auth gate applies when enabled', async () => {
        const fetchImpl = vi.fn();
        await withServer({
            operatorAuth: { enabled: true, token: 'ollama-gate-test-token-0123456789abcdef' },
            ollamaProxy: { enabled: true, fetchImpl },
        }, async (base) => {
            const response = await fetch(`${base}${OLLAMA_PROXY_PATH}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validBody),
            });
            expect(response.status).toBe(401);
        });
        expect(fetchImpl).not.toHaveBeenCalled();
    });
});

describe('Day 10 hardening: Ollama response handling', () => {
    const enabledConfig = (options = {}) =>
        parseOllamaProxyConfig({ enabled: true, ...options });

    it('missing done_reason is reported as null, never fabricated as stop', async () => {
        const config = enabledConfig({
            fetchImpl: () => Promise.resolve(new Response(
                JSON.stringify({ response: 'commentary', model: 'llama3.1' }), { status: 200 },
            )),
        });
        const result = await runOllamaProxy(validBody, config);
        expect(result.doneReason).toBeNull();
    });

    it('an answer from a different model than requested is refused', async () => {
        const config = enabledConfig({
            fetchImpl: () => Promise.resolve(new Response(
                JSON.stringify({ response: 'commentary', done_reason: 'stop', model: 'other' }),
                { status: 200 },
            )),
        });
        await expect(runOllamaProxy(validBody, config)).rejects.toMatchObject({ statusCode: 502 });
    });

    it('oversized streamed responses are cut off at the cap', async () => {
        let cancelled = false;
        const chunk = new Uint8Array(1_500_000).fill(120);
        const body = new ReadableStream({
            pull(controller) {
                controller.enqueue(chunk);
            },
            cancel() {
                cancelled = true;
            },
        });
        const config = enabledConfig({
            fetchImpl: () => Promise.resolve(new Response(body, { status: 200 })),
        });
        await expect(runOllamaProxy(validBody, config)).rejects.toMatchObject({ statusCode: 502 });
        expect(cancelled).toBe(true);
    });
});
