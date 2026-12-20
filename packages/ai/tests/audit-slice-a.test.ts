import { describe, expect, it, vi } from 'vitest';

import type { AiCompletionResponse, AiPricing, AiProvider } from '../src/contracts.js';
import { AiError } from '../src/contracts.js';
import { createAiClient, scanPromptForSensitiveContent } from '../src/client.js';
import { validateAiEnablementConfig } from '../src/enablement.js';
import {
    aiProviderGateStatuses,
    parseAiProviderSelection,
    parseAiProviderSelectionForRestore,
} from '../src/provider-selection.js';
import {
    createClaudeAiProvider,
    createGeminiAiProvider,
    createMuseAiProvider,
    createOllamaAiProvider,
} from '../src/providers.js';
import { createUsageLedger } from '../src/usage.js';

const signal = new AbortController().signal;
// Obviously-fake credential shapes, assembled so no literal secret
// pattern sits in source for scanners to flag.
const fake = {
    anthropic: ['sk', 'ant', 'x'.repeat(16)].join('-'),
    google: `AIza${'y'.repeat(20)}`,
    github: `ghp_${'z'.repeat(24)}`,
    aws: `AKIA${'A'.repeat(16)}`,
    privateKey: ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' '),
};

describe('audit slice A: provider-selection whitelist', () => {
    it('rejects nested credentials, authorization and test seams recursively', () => {
        const bad: unknown[] = [
            { providers: { muse: { model: 'm', nested: { apiKey: 'x' } } } },
            { providers: { muse: { model: { secret: 'x' } } } },
            { providers: { claude: { model: 'm', headers: { authorization: 'Bearer x' } } } },
            { providers: { muse: { model: 'm', envImpl: { MODEL_API_KEY: 'x' } } } },
            { providers: { gemini: { model: 'm', fetchImpl: () => undefined } } },
            { providers: { ollama: { model: 'm', fetchImpl: () => undefined } } },
            { providers: { muse: { model: 'm', surprise: 1 } } },
            { providers: { local: { model: 'm' } } },
            { providers: { muse: { model: 'm', monthlySpendLimitUsd: Number.POSITIVE_INFINITY } } },
            { providers: { muse: { model: 'm', ownerApprovedActivation: 'yes' } } },
            JSON.parse('{"providers":{"muse":{"model":"m","__proto__":{"polluted":true}}}}'),
        ];
        for (const value of bad) {
            expect(() => parseAiProviderSelection(value)).toThrow(AiError);
        }
    });

    it('refuses foreign keyEnvVar names for every hosted provider', () => {
        for (const [kind, foreign] of [
            ['gemini', 'ANTHROPIC_API_KEY'],
            ['muse', 'GEMINI_API_KEY'],
            ['claude', 'MODEL_API_KEY'],
            ['gemini', 'PATH'],
        ] as const) {
            expect(() =>
                parseAiProviderSelection({
                    providers: { [kind]: { model: 'm', keyEnvVar: foreign } },
                }),
            ).toThrow(/foreign environment variables are refused/);
        }
        expect(() =>
            createGeminiAiProvider({ model: 'm', keyEnvVar: 'ANTHROPIC_API_KEY' }),
        ).toThrow(/exactly 'GEMINI_API_KEY'/);
        expect(() => createClaudeAiProvider({ model: 'm', keyEnvVar: 'GEMINI_API_KEY' })).toThrow(
            /exactly 'ANTHROPIC_API_KEY'/,
        );
        expect(() => createMuseAiProvider({ model: 'm', keyEnvVar: 'ANTHROPIC_API_KEY' })).toThrow(
            /exactly 'MODEL_API_KEY'/,
        );
    });

    it('gate ready requires approval, finite positive limit and the default key var', () => {
        const ready = aiProviderGateStatuses({
            selectedProvider: 'muse',
            providers: {
                muse: {
                    model: 'm',
                    ownerApprovedActivation: true,
                    monthlySpendLimitUsd: 5,
                    keyEnvVar: 'MODEL_API_KEY',
                },
                gemini: { model: 'm', ownerApprovedActivation: true },
                claude: { model: 'm', monthlySpendLimitUsd: 5 },
            },
        });
        expect(ready.find((s) => s.kind === 'muse')?.paidActivationReady).toBe(true);
        expect(ready.find((s) => s.kind === 'gemini')?.paidActivationReady).toBe(false);
        expect(ready.find((s) => s.kind === 'claude')?.paidActivationReady).toBe(false);
        expect(ready.find((s) => s.kind === 'bedrock')?.paidActivationReady).toBe(false);
    });

    it('restore/import forces ownerApprovedActivation off for hosted providers', () => {
        const restored = parseAiProviderSelectionForRestore({
            selectedProvider: 'gemini',
            providers: {
                gemini: { model: 'm', ownerApprovedActivation: true, monthlySpendLimitUsd: 5 },
                muse: { model: 'm', ownerApprovedActivation: true },
                bedrock: {
                    endpoint: 'https://bedrock.example.test',
                    region: 'ap-south-1',
                    modelId: 'm',
                },
                ollama: { model: 'm' },
            },
        });
        expect(restored.providers.gemini?.['ownerApprovedActivation']).toBe(false);
        expect(restored.providers.muse?.['ownerApprovedActivation']).toBe(false);
        // bedrock cannot carry the field at all; restore must not invent it
        expect(restored.providers.bedrock?.['ownerApprovedActivation']).toBeUndefined();
        expect(restored.providers.ollama?.['ownerApprovedActivation']).toBeUndefined();
        for (const status of aiProviderGateStatuses(restored)) {
            expect(status.paidActivationReady).toBe(false);
        }
    });
});

describe('audit slice A: endpoint pinning and redirect refusal', () => {
    it('pins scheme, host, port and path exactly for Claude and Gemini', () => {
        for (const endpoint of [
            'http://api.anthropic.com',
            'https://api.anthropic.com:8443',
            'https://api.anthropic.com/v1',
            'https://api.anthropic.com/?x=1',
            'https://user:pass@api.anthropic.com',
            'https://api.anthropic.com.evil.test',
        ]) {
            expect(() => createClaudeAiProvider({ model: 'm', endpoint })).toThrow(
                /exactly 'https:\/\/api\.anthropic\.com'/,
            );
        }
        for (const endpoint of [
            'https://generativelanguage.googleapis.com',
            'https://generativelanguage.googleapis.com/v1',
            'https://generativelanguage.googleapis.com:8443/v1beta',
            'https://generativelanguage.googleapis.com/v1beta/extra',
        ]) {
            expect(() => createGeminiAiProvider({ model: 'm', endpoint })).toThrow(/exactly/);
        }
        expect(() =>
            parseAiProviderSelection({
                providers: { claude: { model: 'm', endpoint: 'https://api.anthropic.com/v1' } },
            }),
        ).toThrow(/pinned/);
    });

    it('sends redirect:error on every provider and Ollama fetch', async () => {
        const inits: RequestInit[] = [];
        const fetchImpl = ((_url: unknown, init?: unknown) => {
            inits.push(init as RequestInit);
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        content: [{ type: 'text', text: 'ok' }],
                        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
                        choices: [{ message: { content: 'ok' } }],
                        response: 'ok',
                        usage: {},
                        usageMetadata: {},
                    }),
                    { status: 200 },
                ),
            );
        }) as typeof fetch;
        const previous = {
            GEMINI_API_KEY: process.env['GEMINI_API_KEY'],
            ANTHROPIC_API_KEY: process.env['ANTHROPIC_API_KEY'],
        };
        process.env['GEMINI_API_KEY'] = 'test-key';
        process.env['ANTHROPIC_API_KEY'] = 'test-key';
        try {
            const gated = { ownerApprovedActivation: true, monthlySpendLimitUsd: 5, fetchImpl };
            await createClaudeAiProvider({ model: 'm', ...gated }).complete(
                { prompt: 'hi' },
                signal,
            );
            await createGeminiAiProvider({ model: 'm', ...gated }).complete(
                { prompt: 'hi' },
                signal,
            );
            await createMuseAiProvider({
                model: 'm',
                ...gated,
                envImpl: { MODEL_API_KEY: 'test-key' },
            }).complete({ prompt: 'hi' }, signal);
            await createOllamaAiProvider({ model: 'm', fetchImpl }).complete(
                { prompt: 'hi' },
                signal,
            );
        } finally {
            for (const [name, value] of Object.entries(previous)) {
                if (value === undefined) {
                    Reflect.deleteProperty(process.env, name);
                } else {
                    process.env[name] = value;
                }
            }
        }
        expect(inits).toHaveLength(4);
        for (const init of inits) {
            expect(init.redirect).toBe('error');
        }
    });
});

describe('audit slice A: Muse response validation', () => {
    const gated = {
        model: 'muse-spark-1.3',
        ownerApprovedActivation: true,
        monthlySpendLimitUsd: 5,
        envImpl: { MODEL_API_KEY: 'test-key' },
    };
    const respond =
        (body: string): typeof fetch =>
        () =>
            Promise.resolve(
                new Response(body, {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                }),
            );

    it('rejects an infinite spend limit at construction', () => {
        expect(() =>
            createMuseAiProvider({ ...gated, monthlySpendLimitUsd: Number.POSITIVE_INFINITY }),
        ).toThrow(AiError);
    });

    it('rejects malformed JSON and empty content as AiError', async () => {
        await expect(
            createMuseAiProvider({ ...gated, fetchImpl: respond('not json{') }).complete(
                { prompt: 'hi' },
                signal,
            ),
        ).rejects.toMatchObject({ code: 'provider-error' });
        await expect(
            createMuseAiProvider({
                ...gated,
                fetchImpl: respond(JSON.stringify({ choices: [{ message: { content: '' } }] })),
            }).complete({ prompt: 'hi' }, signal),
        ).rejects.toMatchObject({ code: 'provider-error' });
    });

    it('never surfaces infinite usage counts', async () => {
        const response = await createMuseAiProvider({
            ...gated,
            fetchImpl: respond(
                '{"choices":[{"message":{"content":"ok"}}],"usage":{"prompt_tokens":1e999,"completion_tokens":-3}}',
            ),
        }).complete({ prompt: 'hi' }, signal);
        expect(response.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
    });
});

describe('audit slice A: prompt scanning', () => {
    it('flags the added credential shapes and lowercase PAN', () => {
        expect(scanPromptForSensitiveContent(`key ${fake.anthropic}`)).toContain(
            'anthropic-api-key',
        );
        expect(scanPromptForSensitiveContent(`key ${fake.google}`)).toContain('google-api-key');
        expect(scanPromptForSensitiveContent(`token ${fake.github}`)).toContain('github-token');
        expect(scanPromptForSensitiveContent(`id ${fake.aws}`)).toContain('aws-access-key');
        expect(scanPromptForSensitiveContent(fake.privateKey)).toContain('private-key');
        expect(scanPromptForSensitiveContent('{"api_key": "some-value-here"}')).toContain(
            'credential-assignment',
        );
        expect(scanPromptForSensitiveContent('pan abcde1234f here')).toContain(
            'pan-shaped-identifier',
        );
        expect(scanPromptForSensitiveContent('Revenue grew 12 percent in FY26.')).toEqual([]);
    });

    it('scans the system prompt before any provider is called', async () => {
        const complete = vi.fn(() => Promise.reject(new Error('must not be called')));
        const provider: AiProvider = {
            kind: 'local',
            modelId: 'stub',
            describe: () => 'stub',
            complete,
            checkHealth: () =>
                Promise.resolve({
                    providerKind: 'local' as const,
                    modelId: 'stub',
                    status: 'healthy' as const,
                    detail: 'ok',
                    checkedAt: new Date().toISOString(),
                }),
        };
        const client = createAiClient({
            providers: [provider],
            enablement: validateAiEnablementConfig({
                enabled: true,
                enabledBy: 'operator',
                enabledAt: '2026-12-01T00:00:00Z',
                allowedProviders: ['local'],
                allowedPurposes: ['research'],
            }),
        });
        await expect(
            client.complete(
                { prompt: 'Summarise.', systemPrompt: `use ${fake.google}` },
                { purpose: 'research' },
            ),
        ).rejects.toMatchObject({ code: 'prompt-rejected' });
        expect(complete).not.toHaveBeenCalled();
    });
});

const ENABLED_HOSTED = validateAiEnablementConfig({
    enabled: true,
    enabledBy: 'operator',
    enabledAt: '2026-12-01T00:00:00Z',
    allowedProviders: ['muse', 'local'],
    allowedPurposes: ['research'],
});

function hostedStub(overrides: Partial<AiProvider> = {}): AiProvider & { calls: number } {
    const stub = {
        kind: 'muse' as const,
        modelId: 'muse-test',
        monthlySpendLimitUsd: 5,
        calls: 0,
        describe: (): string => 'hosted stub',
        complete(): Promise<AiCompletionResponse> {
            stub.calls += 1;
            return Promise.resolve({
                text: 'ok',
                providerKind: 'muse' as const,
                modelId: 'muse-test',
                finishReason: 'stop' as const,
                usage: { promptTokens: 1000, completionTokens: 1000 },
                latencyMs: 1,
            });
        },
        checkHealth: (): Promise<{
            providerKind: 'muse';
            modelId: string;
            status: 'healthy';
            detail: string;
            checkedAt: string;
        }> =>
            Promise.resolve({
                providerKind: 'muse' as const,
                modelId: 'muse-test',
                status: 'healthy' as const,
                detail: 'ok',
                checkedAt: new Date().toISOString(),
            }),
        ...overrides,
    };
    return stub;
}

const PRICING: AiPricing = {
    modelId: 'muse-test',
    inputPerMillionTokens: 100,
    outputPerMillionTokens: 100,
    currency: 'USD',
    source: 'test fixture',
    asOf: '2026-12-01T00:00:00Z',
};

describe('audit slice A: client deadline and spend enforcement', () => {
    it('aborts a timed-out attempt and does not retry it into a second paid call', async () => {
        let calls = 0;
        let attemptAborted = false;
        const hanging: AiProvider = {
            kind: 'muse',
            modelId: 'muse-test',
            monthlySpendLimitUsd: 5,
            describe: () => 'hanging stub',
            complete: (_request, attemptSignal) => {
                calls += 1;
                return new Promise<AiCompletionResponse>((_resolve, reject) => {
                    attemptSignal.addEventListener('abort', () => {
                        attemptAborted = true;
                        reject(new AiError('provider-timeout', 'aborted', 'muse'));
                    });
                });
            },
            checkHealth: () =>
                Promise.resolve({
                    providerKind: 'muse' as const,
                    modelId: 'muse-test',
                    status: 'healthy' as const,
                    detail: 'ok',
                    checkedAt: new Date().toISOString(),
                }),
        };
        const client = createAiClient(
            {
                providers: [hanging],
                enablement: ENABLED_HOSTED,
                timeoutMs: 1000,
                retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 1 },
            },
            { pricing: () => PRICING, sleep: () => Promise.resolve() },
        );
        await expect(
            client.complete({ prompt: 'hi' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'provider-timeout' });
        expect(calls).toBe(1);
        expect(attemptAborted).toBe(true);
    });

    it('refuses a hosted call with unknown pricing before any call', async () => {
        const stub = hostedStub();
        const client = createAiClient(
            { providers: [stub], enablement: ENABLED_HOSTED },
            { sleep: () => Promise.resolve() },
        );
        await expect(
            client.complete({ prompt: 'hi' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'spend-limit-exceeded' });
        expect(stub.calls).toBe(0);
    });

    it('refuses when recorded monthly spend reaches the limit or cost is unknown', async () => {
        const atLimit = createUsageLedger();
        atLimit.record({
            at: new Date().toISOString(),
            providerKind: 'muse',
            modelId: 'muse-test',
            purpose: 'research',
            promptTokens: 1,
            completionTokens: 1,
            costKnown: true,
            costAmountMinor: 500,
            costCurrency: 'USD',
            requestDigest: 'd1',
        });
        const stubA = hostedStub();
        await expect(
            createAiClient(
                { providers: [stubA], enablement: ENABLED_HOSTED },
                { pricing: () => PRICING, usageLedger: atLimit },
            ).complete({ prompt: 'hi' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'spend-limit-exceeded' });
        expect(stubA.calls).toBe(0);

        const unknownCost = createUsageLedger();
        unknownCost.record({
            at: new Date().toISOString(),
            providerKind: 'muse',
            modelId: 'muse-test',
            purpose: 'research',
            promptTokens: 1,
            completionTokens: 1,
            costKnown: false,
            requestDigest: 'd2',
        });
        const stubB = hostedStub();
        await expect(
            createAiClient(
                { providers: [stubB], enablement: ENABLED_HOSTED },
                { pricing: () => PRICING, usageLedger: unknownCost },
            ).complete({ prompt: 'hi' }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'spend-limit-exceeded' });
        expect(stubB.calls).toBe(0);
    });

    it('allows a priced hosted call under the limit and records its cost', async () => {
        const ledger = createUsageLedger();
        const stub = hostedStub();
        const client = createAiClient(
            { providers: [stub], enablement: ENABLED_HOSTED },
            { pricing: () => PRICING, usageLedger: ledger },
        );
        const result = await client.complete({ prompt: 'hi' }, { purpose: 'research' });
        expect(result.providerKind).toBe('muse');
        expect(stub.calls).toBe(1);
        expect(ledger.totals().costByCurrency).toEqual({ USD: 0 });
        expect(ledger.records()[0]?.costKnown).toBe(true);
    });

    it('refuses when the priced worst-case output alone busts the limit', async () => {
        const stub = hostedStub();
        const client = createAiClient(
            { providers: [stub], enablement: ENABLED_HOSTED },
            {
                pricing: () => ({ ...PRICING, outputPerMillionTokens: 100_000 }),
            },
        );
        await expect(
            client.complete({ prompt: 'hi', maxTokens: 100_000 }, { purpose: 'research' }),
        ).rejects.toMatchObject({ code: 'spend-limit-exceeded' });
        expect(stub.calls).toBe(0);
    });
});
