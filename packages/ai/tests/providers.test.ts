import { describe, expect, it } from 'vitest';

import {
    createAiProvider,
    createBedrockAiProvider,
    createClaudeAiProvider,
    createLocalAiProvider,
    createOllamaAiProvider,
    createOpenAiCompatibleAiProvider,
} from '../src/providers.js';
import { AiError } from '../src/contracts.js';

const signal = new AbortController().signal;

describe('local provider', () => {
    it('answers deterministically with a labelled stub and no tokens', async () => {
        const provider = createLocalAiProvider();
        const response = await provider.complete({ prompt: 'Summarise this company.' }, signal);
        expect(response.providerKind).toBe('local');
        expect(response.modelId).toBe('pfo-local-stub');
        expect(response.text).toContain('no model was called');
        expect(response.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
        const health = await provider.checkHealth();
        expect(health.status).toBe('healthy');
    });

    it('rejects an empty prompt and an aborted signal', async () => {
        const provider = createLocalAiProvider();
        await expect(provider.complete({ prompt: '   ' }, signal)).rejects.toBeInstanceOf(AiError);
        const aborted = new AbortController();
        aborted.abort();
        await expect(provider.complete({ prompt: 'hello' }, aborted.signal)).rejects.toMatchObject({
            code: 'provider-timeout',
        });
    });
});

describe('config-only remote providers', () => {
    it('bedrock requires https, region and model, and never connects', async () => {
        expect(() =>
            createBedrockAiProvider({
                endpoint: 'http://example.test',
                region: 'ap-south-1',
                modelId: 'm',
            }),
        ).toThrow('https');
        expect(() =>
            createBedrockAiProvider({ endpoint: 'https://example.test', region: 'ap-south-1' }),
        ).toThrow('modelId');
        expect(() =>
            createBedrockAiProvider({
                endpoint: 'https://example.test',
                region: 'ap-south-1',
                modelId: 'm',
                apiKey: 'x',
            }),
        ).toThrow('credential');
        const provider = createBedrockAiProvider({
            endpoint: 'https://bedrock.example.test',
            region: 'ap-south-1',
            modelId: 'anthropic.claude-x',
        });
        expect((await provider.checkHealth()).status).toBe('not-configured');
        await expect(provider.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
    });

    it('claude and openai-compatible adapters validate the same way', async () => {
        expect(() =>
            createClaudeAiProvider({ endpoint: 'https://api.anthropic.test', model: '' }),
        ).toThrow('model');
        expect(() =>
            createOpenAiCompatibleAiProvider({
                endpoint: 'https://host.test',
                model: 'm',
                unknownField: 1,
            }),
        ).toThrow('unknown field');
        const claude = createClaudeAiProvider({
            endpoint: 'https://api.anthropic.test',
            model: 'claude-x',
        });
        expect((await claude.checkHealth()).status).toBe('not-configured');
        const openai = createOpenAiCompatibleAiProvider({
            endpoint: 'https://host.test/v1',
            model: 'm',
            apiVersion: '2024-01-01',
        });
        await expect(openai.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
    });

    it('createAiProvider rejects unknown kinds and config for local', () => {
        expect(() => createAiProvider('unknown-kind' as never)).toThrow('Unknown AI provider kind');
        expect(() => createAiProvider('local', {})).toThrow('takes no config');
    });
});

describe('ollama provider', () => {
    const model = 'llama3.2';

    function stubFetch(handler: (url: string, init?: RequestInit) => Response): typeof fetch {
        return ((url: unknown, init?: unknown): Promise<Response> =>
            Promise.resolve().then(() => handler(String(url), init as RequestInit)));
    }

    it('refuses non-loopback hosts and credentials in the config', () => {
        expect(() =>
            createOllamaAiProvider({ baseUrl: 'https://models.example.test', model }),
        ).toThrow('loopback');
        expect(() =>
            createOllamaAiProvider({
                baseUrl: 'http://127.0.0.1:11434',
                model,
                apiKey: 'x',
            } as never),
        ).toThrow('credential');
        expect(() => createOllamaAiProvider({ model: '' })).toThrow('model');
    });

    it('health is healthy when the model is installed, degraded when not, unavailable when the server is down', async () => {
        const healthy = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch(
                () => new Response(JSON.stringify({ models: [{ name: model }] }), { status: 200 }),
            ),
        });
        expect((await healthy.checkHealth()).status).toBe('healthy');
        const degraded = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch(
                () =>
                    new Response(JSON.stringify({ models: [{ name: 'other' }] }), { status: 200 }),
            ),
        });
        expect((await degraded.checkHealth()).status).toBe('degraded');
        const down = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch(() => {
                throw new Error('ECONNREFUSED');
            }),
        });
        const status = await down.checkHealth();
        expect(status.status).toBe('unavailable');
        expect(status.detail).toContain('could not be reached');
    });

    it('completes through the real generate endpoint and maps errors', async () => {
        const provider = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch((url) => {
                if (url.endsWith('/api/generate')) {
                    return new Response(
                        JSON.stringify({
                            response: 'Revenue grew.',
                            done: true,
                            prompt_eval_count: 12,
                            eval_count: 3,
                        }),
                        { status: 200 },
                    );
                }
                return new Response('{}', { status: 200 });
            }),
        });
        const response = await provider.complete({ prompt: 'Analyse.' }, signal);
        expect(response.text).toBe('Revenue grew.');
        expect(response.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
        const missing = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch(() => new Response('not found', { status: 404 })),
        });
        await expect(missing.complete({ prompt: 'x' }, signal)).rejects.toMatchObject({
            code: 'provider-error',
        });
        const down = createOllamaAiProvider({
            model,
            fetchImpl: stubFetch(() => {
                throw new Error('ECONNREFUSED');
            }),
        });
        await expect(down.complete({ prompt: 'x' }, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
    });
});
