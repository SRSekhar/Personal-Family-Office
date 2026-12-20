import { describe, expect, it, vi } from 'vitest';

import { createAiProvider, createMuseAiProvider } from '../src/providers.js';

const signal = new AbortController().signal;
const request = { prompt: 'Explain [fact:net-worth].' };

describe('Muse provider (Meta Model API)', () => {
    it('is disabled by default: no approval, zero network calls', async () => {
        const fetchImpl = vi.fn();
        const provider = createMuseAiProvider({ model: 'muse-spark-1.3', fetchImpl });
        await expect(provider.complete(request, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
        expect(fetchImpl).not.toHaveBeenCalled();
        const health = await provider.checkHealth();
        expect(health.status).toBe('not-configured');
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('requires a positive spend limit and a key before any call', async () => {
        const fetchImpl = vi.fn();
        const noLimit = createMuseAiProvider({
            model: 'muse-spark-1.3',
            ownerApprovedActivation: true,
            fetchImpl,
            envImpl: { MODEL_API_KEY: 'test-key' },
        });
        await expect(noLimit.complete(request, signal)).rejects.toMatchObject({
            code: 'provider-unavailable',
        });
        const noKey = createMuseAiProvider({
            model: 'muse-spark-1.3',
            ownerApprovedActivation: true,
            monthlySpendLimitUsd: 5,
            fetchImpl,
            envImpl: {},
        });
        await expect(noKey.complete(request, signal)).rejects.toMatchObject({
            code: 'unauthorized',
        });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses contributor models and credential-bearing config', () => {
        expect(() => createMuseAiProvider({ model: 'muse-spark-1.3-contributor' })).toThrow(
            /contributor/i,
        );
        expect(() =>
            createMuseAiProvider({ model: 'muse-spark-1.3', apiKey: 'secret' }),
        ).toThrow(/credential/i);
    });

    it('calls the pinned Meta endpoint only when fully gated open (stubbed fetch)', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                new Response(
                JSON.stringify({
                    choices: [
                        { message: { content: 'Cited [fact:net-worth].' }, finish_reason: 'stop' },
                    ],
                    usage: { prompt_tokens: 10, completion_tokens: 5 },
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
                ),
            ),
        );
        const provider = createAiProvider('muse', {
            model: 'muse-spark-1.3',
            ownerApprovedActivation: true,
            monthlySpendLimitUsd: 5,
            fetchImpl,
            envImpl: { MODEL_API_KEY: 'test-key' },
        });
        const response = await provider.complete(request, signal);
        expect(response.providerKind).toBe('muse');
        expect(response.usage).toEqual({ promptTokens: 10, completionTokens: 5 });
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://api.meta.ai/v1/chat/completions');
        expect((init.headers as Record<string, string>)['authorization']).toBe(
            'Bearer test-key',
        );
    });
});
