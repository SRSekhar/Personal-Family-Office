import { describe, expect, it } from 'vitest';

import type { AiCompletionResponse, AiProvider } from '../src/contracts.js';
import { createAiClient } from '../src/client.js';
import { disabledAiEnablement, validateAiEnablementConfig } from '../src/enablement.js';
import { createAiRequestLogger } from '../src/logging.js';
import { summarizeAiOperations } from '../src/operations.js';
import { createLocalAiProvider } from '../src/providers.js';
import { createUsageLedger, summarizeUsage } from '../src/usage.js';

function stubProvider(
    kind: 'local' | 'ollama',
    modelId: string,
    health: 'ok' | 'throw',
): AiProvider {
    return {
        kind,
        modelId,
        describe: () => `${kind} stub`,
        complete: (): Promise<AiCompletionResponse> =>
            Promise.resolve({
                text: `answer from ${modelId}`,
                providerKind: kind,
                modelId,
                finishReason: 'stop',
                usage: { promptTokens: 10, completionTokens: 5 },
                latencyMs: 1,
            }),
        checkHealth: () =>
            health === 'throw'
                ? Promise.reject(new Error('health endpoint is down'))
                : Promise.resolve({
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

describe('summarizeUsage', () => {
    it('breaks usage down per model and purpose, with cost only where pricing was registered', () => {
        const ledger = createUsageLedger();
        ledger.record({
            at: '2026-12-01T00:00:00.000Z',
            providerKind: 'local',
            modelId: 'pfo-local-stub',
            purpose: 'research',
            promptTokens: 10,
            completionTokens: 5,
            costKnown: false,
            requestDigest: 'digest-1',
        });
        ledger.record({
            at: '2026-12-01T00:01:00.000Z',
            providerKind: 'local',
            modelId: 'pfo-local-stub',
            purpose: 'research',
            promptTokens: 20,
            completionTokens: 10,
            costKnown: false,
            requestDigest: 'digest-2',
        });
        ledger.record({
            at: '2026-12-01T00:02:00.000Z',
            providerKind: 'ollama',
            modelId: 'llama3.2',
            purpose: 'research',
            promptTokens: 100,
            completionTokens: 50,
            costKnown: true,
            costAmountMinor: 25,
            costCurrency: 'USD',
            requestDigest: 'digest-3',
        });
        const summary = summarizeUsage(ledger);
        expect(summary.totals.records).toBe(3);
        expect(summary.totals.totalTokens).toBe(195);
        expect(summary.totals.costKnownRecords).toBe(1);
        expect(summary.totals.costUnknownRecords).toBe(2);
        expect(summary.totals.costByCurrency).toEqual({ USD: 25 });
        expect(summary.byModelAndPurpose).toHaveLength(2);
        const local = summary.byModelAndPurpose.find((entry) => entry.modelId === 'pfo-local-stub');
        expect(local).toMatchObject({
            purpose: 'research',
            records: 2,
            promptTokens: 30,
            completionTokens: 15,
            totalTokens: 45,
            costKnownRecords: 0,
            costUnknownRecords: 2,
            costByCurrency: {},
        });
        const ollama = summary.byModelAndPurpose.find((entry) => entry.modelId === 'llama3.2');
        expect(ollama).toMatchObject({ records: 1, costByCurrency: { USD: 25 } });
    });

    it('reports an empty ledger without inventing usage', () => {
        const summary = summarizeUsage(createUsageLedger());
        expect(summary.totals.records).toBe(0);
        expect(summary.byModelAndPurpose).toEqual([]);
    });
});

describe('summarizeAiOperations', () => {
    it('reports a disabled-by-default system with no usage and no logged requests', async () => {
        const client = createAiClient({
            providers: [createLocalAiProvider()],
            enablement: disabledAiEnablement(),
        });
        const summary = await summarizeAiOperations({
            client,
            enablement: disabledAiEnablement(),
            usageLedger: createUsageLedger(),
            logger: createAiRequestLogger(),
        });
        expect(summary.enabled).toBe(false);
        expect(summary.health).toHaveLength(1);
        expect(summary.health[0]?.status).toBe('healthy');
        expect(summary.usage.totals.records).toBe(0);
        expect(summary.loggedRequests).toBe(0);
        expect(summary.loggedOutcomes).toEqual({ success: 0, fallback: 0, failed: 0, rejected: 0 });
        expect(summary.droppedLogEntries).toBe(0);
    });

    it('isolates one throwing provider so the operator still sees the rest', async () => {
        const client = createAiClient(
            {
                providers: [
                    stubProvider('ollama', 'llama3.2', 'throw'),
                    stubProvider('local', 'pfo-local-stub', 'ok'),
                ],
                enablement: ENABLED,
            },
            { sleep: () => Promise.resolve() },
        );
        const summary = await summarizeAiOperations({
            client,
            enablement: ENABLED,
            usageLedger: createUsageLedger(),
            logger: createAiRequestLogger(),
        });
        expect(summary.health).toHaveLength(2);
        expect(summary.health[0]).toMatchObject({
            providerKind: 'ollama',
            status: 'unavailable',
        });
        expect(summary.health[0]?.detail).toContain('health endpoint is down');
        expect(summary.health[1]).toMatchObject({
            providerKind: 'local',
            status: 'healthy',
        });
    });

    it('counts logged outcomes after a real local-stub completion', async () => {
        const logger = createAiRequestLogger();
        const usage = createUsageLedger();
        const client = createAiClient(
            { providers: [createLocalAiProvider()], enablement: ENABLED },
            { logger, usageLedger: usage },
        );
        const result = await client.complete({ prompt: 'Summarise the family budget.' }, { purpose: 'research' });
        expect(result.providerKind).toBe('local');
        expect(result.response.text).toContain('no model was called');
        expect(result.response.modelId).toBe('pfo-local-stub');
        const summary = await summarizeAiOperations({ client, enablement: ENABLED, usageLedger: usage, logger });
        expect(summary.enabled).toBe(true);
        expect(summary.usage.totals.records).toBe(1);
        // No pricing is registered for the stub model: cost stays unknown, never estimated.
        expect(summary.usage.totals.costUnknownRecords).toBe(1);
        expect(summary.loggedRequests).toBe(1);
        expect(summary.loggedOutcomes.success).toBe(1);
    });
});
