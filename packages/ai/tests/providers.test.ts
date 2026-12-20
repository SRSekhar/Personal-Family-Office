import { afterEach, describe, expect, it } from 'vitest';

import {
    createAiProvider,
    createBedrockAiProvider,
    createClaudeAiProvider,
    createGeminiAiProvider,
    createLocalAiProvider,
    createOllamaAiProvider,
    createOpenAiCompatibleAiProvider,
} from '../src/providers.js';
import { AiError } from '../src/contracts.js';

const signal = new AbortController().signal;

// Hosted providers may only read their own default key env var
// (audit slice A), so tests use those names and restore any real
// values afterwards.
const ORIGINAL_KEY_ENV = {
    GEMINI_API_KEY: process.env['GEMINI_API_KEY'],
    ANTHROPIC_API_KEY: process.env['ANTHROPIC_API_KEY'],
};
afterEach(() => {
    for (const [name, value] of Object.entries(ORIGINAL_KEY_ENV)) {
        if (value === undefined) {
            Reflect.deleteProperty(process.env, name);
        } else {
            process.env[name] = value;
        }
    }
});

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
            createClaudeAiProvider({ endpoint: 'https://api.anthropic.com', model: '' }),
        ).toThrow('model');
        expect(() =>
            createOpenAiCompatibleAiProvider({
                endpoint: 'https://host.test',
                model: 'm',
                unknownField: 1,
            }),
        ).toThrow('unknown field');
        const claude = createClaudeAiProvider({
            endpoint: 'https://api.anthropic.com',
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
        return (url: unknown, init?: unknown): Promise<Response> =>
            Promise.resolve().then(() => handler(String(url), init as RequestInit));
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

describe('gemini provider (disabled by default, owner-approval gate)', () => {
    const model = 'gemini-3.1-flash-lite';
    const envName = 'GEMINI_API_KEY';

    function countingFetch(handler: (url: string, init?: RequestInit) => Response): {
        calls: Array<{ url: string; init?: RequestInit }>;
        fetchImpl: typeof fetch;
    } {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const fetchImpl = ((url: unknown, init?: unknown): Promise<Response> => {
            calls.push({ url: String(url), init: init as RequestInit });
            return Promise.resolve().then(() => handler(String(url), init as RequestInit));
        }) as typeof fetch;
        return { calls, fetchImpl };
    }

    it('makes no network call and incurs no charge without owner approval', async () => {
        const { calls, fetchImpl } = countingFetch(() => new Response('{}', { status: 200 }));
        const provider = createGeminiAiProvider({ model, fetchImpl });
        expect(provider.kind).toBe('gemini');
        expect((await provider.checkHealth()).status).toBe('not-configured');
        await expect(provider.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
        expect(calls).toHaveLength(0);
    });

    it('refuses activation without a spend limit, and without the env key', async () => {
        const { calls, fetchImpl } = countingFetch(() => new Response('{}', { status: 200 }));
        const noLimit = createGeminiAiProvider({
            model,
            ownerApprovedActivation: true,
            fetchImpl,
        });
        await expect(noLimit.complete({ prompt: 'hi' }, signal)).rejects.toThrow('spend limit');
        Reflect.deleteProperty(process.env, envName);
        const noKey = createGeminiAiProvider({
            model,
            ownerApprovedActivation: true,
            monthlySpendLimitUsd: 5,
            keyEnvVar: envName,
            fetchImpl,
        });
        await expect(noKey.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'unauthorized',
        });
        expect(calls).toHaveLength(0);
    });

    it('rejects credentials in config, non-official hosts, and unknown fields', () => {
        expect(() => createGeminiAiProvider({ model, apiKey: 'nope' })).toThrow('credential');
        expect(() =>
            createGeminiAiProvider({ model, endpoint: 'https://models.example.test/v1beta' }),
        ).toThrow('generativelanguage.googleapis.com');
        expect(() => createGeminiAiProvider({ model, surprise: 1 })).toThrow('unknown field');
        expect(() => createGeminiAiProvider({ model: '' })).toThrow('model');
        expect(() => createGeminiAiProvider({ model, monthlySpendLimitUsd: 0 })).toThrow(
            'monthlySpendLimitUsd',
        );
    });

    it('when owner-approved, sends store:false to the official host with the env key, never exposing it', async () => {
        process.env[envName] = 'test-key-not-a-real-credential';
        try {
            const { calls, fetchImpl } = countingFetch(
                () =>
                    new Response(
                        JSON.stringify({
                            candidates: [
                                {
                                    content: { parts: [{ text: 'Advisory text.' }] },
                                    finishReason: 'STOP',
                                },
                            ],
                            usageMetadata: {
                                promptTokenCount: 11,
                                candidatesTokenCount: 7,
                                thoughtsTokenCount: 3,
                            },
                        }),
                        { status: 200 },
                    ),
            );
            const provider = createGeminiAiProvider({
                model,
                ownerApprovedActivation: true,
                monthlySpendLimitUsd: 5,
                keyEnvVar: envName,
                fetchImpl,
            });
            const response = await provider.complete(
                { prompt: 'Explain.', systemPrompt: 'Cite facts.' },
                signal,
            );
            expect(response).toMatchObject({
                providerKind: 'gemini',
                modelId: model,
                text: 'Advisory text.',
                finishReason: 'stop',
                usage: { promptTokens: 11, completionTokens: 10 },
            });
            expect(calls).toHaveLength(1);
            expect(calls[0]?.url).toBe(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            );
            const headers = calls[0]?.init?.headers as Record<string, string>;
            expect(headers['x-goog-api-key']).toBe('test-key-not-a-real-credential');
            const body = JSON.parse(calls[0]?.init?.body as string) as Record<string, unknown>;
            expect(body['store']).toBe(false);
            expect(provider.describe()).not.toContain('test-key-not-a-real-credential');
            expect((await provider.checkHealth()).detail).not.toContain(
                'test-key-not-a-real-credential',
            );
        } finally {
            Reflect.deleteProperty(process.env, envName);
        }
    });

    it('maps 429 to rate-limited and empty text to provider-error', async () => {
        process.env[envName] = 'test-key-not-a-real-credential';
        try {
            const limited = createGeminiAiProvider({
                model,
                ownerApprovedActivation: true,
                monthlySpendLimitUsd: 5,
                keyEnvVar: envName,
                fetchImpl: countingFetch(() => new Response('{}', { status: 429 })).fetchImpl,
            });
            await expect(limited.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
                code: 'rate-limited',
            });
            const empty = createGeminiAiProvider({
                model,
                ownerApprovedActivation: true,
                monthlySpendLimitUsd: 5,
                keyEnvVar: envName,
                fetchImpl: countingFetch(
                    () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
                ).fetchImpl,
            });
            await expect(empty.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
                code: 'provider-error',
            });
        } finally {
            Reflect.deleteProperty(process.env, envName);
        }
    });
});

describe('claude provider gates (ruling 11 revised)', () => {
    it('disabled by default: zero fetch calls, health not-configured, no probe', async () => {
        let calls = 0;
        const fetchImpl = (() => {
            calls += 1;
            return Promise.reject(new Error('must not be called'));
        }) as typeof fetch;
        const provider = createClaudeAiProvider({ model: 'claude-sonnet-5-5', fetchImpl });
        await expect(provider.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
        expect((await provider.checkHealth()).status).toBe('not-configured');
        expect(calls).toBe(0);
        expect(provider.describe()).toContain('default off');
    });
    it('approved without spend limit or key still makes zero calls', async () => {
        let calls = 0;
        const fetchImpl = (() => {
            calls += 1;
            return Promise.reject(new Error('x'));
        }) as typeof fetch;
        const noLimit = createClaudeAiProvider({
            model: 'm',
            ownerApprovedActivation: true,
            fetchImpl,
        });
        await expect(noLimit.complete({ prompt: 'hi' }, signal)).rejects.toThrow('spend limit');
        delete process.env['ANTHROPIC_API_KEY'];
        const noKey = createClaudeAiProvider({
            model: 'm',
            ownerApprovedActivation: true,
            monthlySpendLimitUsd: 5,
            keyEnvVar: 'ANTHROPIC_API_KEY',
            fetchImpl,
        });
        await expect(noKey.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
            code: 'unauthorized',
        });
        expect(calls).toBe(0);
    });
    it('pins official host and refuses credentials in config', () => {
        expect(() =>
            createClaudeAiProvider({ model: 'm', endpoint: 'https://evil.example.test' }),
        ).toThrow('api.anthropic.com');
        expect(() => createClaudeAiProvider({ model: 'm', monthlySpendLimitUsd: 0 })).toThrow(
            'positive',
        );
    });
    it('stubbed approved call posts Messages shape, key in header only', async () => {
        process.env['ANTHROPIC_API_KEY'] = 'test-key-not-real';
        let seenUrl = '';
        let seenInit: RequestInit | undefined;
        const fetchImpl = ((url: unknown, init?: unknown) => {
            seenUrl = String(url);
            seenInit = init as RequestInit;
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        content: [{ type: 'text', text: 'Advisory summary [fact-1].' }],
                        usage: { input_tokens: 12, output_tokens: 7 },
                        stop_reason: 'end_turn',
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } },
                ),
            );
        }) as typeof fetch;
        const provider = createClaudeAiProvider({
            model: 'claude-sonnet-5-5',
            ownerApprovedActivation: true,
            monthlySpendLimitUsd: 5,
            keyEnvVar: 'ANTHROPIC_API_KEY',
            fetchImpl,
        });
        const res = await provider.complete(
            { prompt: 'Explain.', systemPrompt: 'Cite facts.', maxTokens: 256 },
            signal,
        );
        expect(res.text).toContain('Advisory');
        expect(res.usage).toEqual({ promptTokens: 12, completionTokens: 7 });
        expect(seenUrl).toBe('https://api.anthropic.com/v1/messages');
        const headers = seenInit?.headers as Record<string, string>;
        expect(headers['x-api-key']).toBe('test-key-not-real');
        expect(headers['anthropic-version']).toBe('2023-06-01');
        const body = JSON.parse(seenInit?.body as string) as Record<string, unknown>;
        expect(body['model']).toBe('claude-sonnet-5-5');
        expect(body['max_tokens']).toBe(256);
        expect(JSON.stringify(body)).not.toContain('test-key-not-real');
        delete process.env['ANTHROPIC_API_KEY'];
    });
});
