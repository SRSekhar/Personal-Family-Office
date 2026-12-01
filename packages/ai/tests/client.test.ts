import { describe, expect, it, vi } from 'vitest';

import type { AiCompletionResponse, AiProvider } from '../src/contracts.js';
import { AiError } from '../src/contracts.js';
import { createAiClient, scanPromptForSensitiveContent } from '../src/client.js';
import { disabledAiEnablement, validateAiEnablementConfig } from '../src/enablement.js';
import { createAiRequestLogger } from '../src/logging.js';
import { createLocalAiProvider } from '../src/providers.js';
import { createUsageLedger } from '../src/usage.js';

function stubProvider(
    kind: 'local' | 'ollama',
    modelId: string,
    behavior: 'ok' | 'fail',
): AiProvider {
    return {
        kind,
        modelId,
        describe: () => `${kind} stub`,
        complete: (): Promise<AiCompletionResponse> => {
            if (behavior === 'fail') {
                return Promise.reject(new AiError('provider-unavailable', 'stub is down', kind));
            }
            return Promise.resolve({
                text: `answer from ${modelId}`,
                providerKind: kind,
                modelId,
                finishReason: 'stop',
                usage: { promptTokens: 10, completionTokens: 5 },
                latencyMs: 1,
            });
        },
        checkHealth: () =>
            Promise.resolve({
                providerKind: kind,
                modelId,
                status: 'healthy' as const,
                detail: 'stub healthy',
                checkedAt: new Date().toISOString(),
            }),
    };
}

const ENABLED = validateAiEnablementConfig({
    enabled: true,
    enabledBy: 'operator',
    enabledAt: '2026-12-01T00:00:00Z',
    allowedProviders: ['ollama', 'local'],
    allowedPurposes: ['research'],
});

describe('prompt scanning', () => {
    it('flags PAN-shaped identifiers and credential-shaped text', () => {
        expect(scanPromptForSensitiveContent('My PAN is ABCDE1234F, please analyse.')).toContain(
            'pan-shaped-identifier',
        );
        expect(scanPromptForSensitiveContent('Use password=hunter2 to log in.')).toContain(
            'credential-assignment',
        );
        expect(scanPromptForSensitiveContent('Revenue was 1,250,000 paise.')).toEqual([]);
    });
});

describe('AI client', () => {
    it('refuses completions while AI is disabled', async () => {
        const client = createAiClient({
            providers: [createLocalAiProvider()],
            enablement: disabledAiEnablement(),
        });
        await expect(
            client.complete({ prompt: 'hello' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'ai-disabled' });
        expect(client.describe()).toContain('disabled');
    });

    it('refuses disallowed purposes and sensitive prompts before any provider is called', async () => {
        const spy = stubProvider('local', 'pfo-local-stub', 'ok');
        const complete = vi.spyOn(spy, 'complete');
        const client = createAiClient({ providers: [spy], enablement: ENABLED });
        await expect(
            client.complete({ prompt: 'hello' }, { purpose: 'trading' }),
        ).rejects.toMatchObject({ code: 'ai-disabled' });
        await expect(
            client.complete({ prompt: 'My PAN is ABCDE1234F' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'prompt-rejected' });
        expect(complete).not.toHaveBeenCalled();
    });

    it('falls back to the next provider, records usage and logs the call', async () => {
        const logger = createAiRequestLogger();
        const usage = createUsageLedger();
        const client = createAiClient(
            {
                providers: [
                    stubProvider('ollama', 'llama3.2', 'fail'),
                    stubProvider('local', 'pfo-local-stub', 'ok'),
                ],
                enablement: ENABLED,
            },
            { logger, usageLedger: usage, sleep: () => Promise.resolve() },
        );
        const result = await client.complete({ prompt: 'Summarise.' }, { purpose: 'research' });
        expect(result.providerKind).toBe('local');
        expect(result.fallbackUsed).toBe(true);
        expect(result.response.text).toContain('pfo-local-stub');
        expect(usage.totals().records).toBe(1);
        // Cost is unknown: no pricing was registered for the stub model.
        expect(usage.totals().costUnknownRecords).toBe(1);
        expect(logger.entries()).toHaveLength(2);
        expect(logger.entries().map((entry) => entry.outcome)).toEqual(['failed', 'fallback']);
    });

    it('throws the last error when every provider fails', async () => {
        const client = createAiClient(
            { providers: [stubProvider('ollama', 'llama3.2', 'fail')], enablement: ENABLED },
            { sleep: () => Promise.resolve() },
        );
        await expect(
            client.complete({ prompt: 'hi' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'provider-unavailable' });
    });

    it('checks health across the chain', async () => {
        const client = createAiClient({
            providers: [createLocalAiProvider()],
            enablement: ENABLED,
        });
        const health = await client.checkHealth();
        expect(health).toHaveLength(1);
        expect(health[0]?.status).toBe('healthy');
    });

    it('isolates a throwing health check so one bad provider cannot hide the rest', async () => {
        const throwing: AiProvider = {
            ...stubProvider('ollama', 'llama3.2', 'ok'),
            checkHealth: () => Promise.reject(new Error('health endpoint is down')),
        };
        const client = createAiClient({
            providers: [throwing, createLocalAiProvider()],
            enablement: ENABLED,
        });
        const health = await client.checkHealth();
        expect(health).toHaveLength(2);
        expect(health[0]).toMatchObject({
            providerKind: 'ollama',
            status: 'unavailable',
        });
        expect(health[0]?.detail).toContain('health endpoint is down');
        expect(health[1]).toMatchObject({
            providerKind: 'local',
            status: 'healthy',
        });
    });
});
