import { createHash } from 'node:crypto';

import type {
    AiClient,
    AiClientCompletion,
    AiClientConfig,
    AiCompletionRequest,
    AiHealthStatus,
    AiProvider,
} from './contracts.js';
import type { AiModelRegistry } from './registry.js';
import { AiError } from './contracts.js';
import { validateAiEnablementConfig } from './enablement.js';
import { createAiRequestLogger, type AiRequestLogger } from './logging.js';
import { computeCost, createUsageLedger, type AiUsageLedger } from './usage.js';
import { retryWithBackoff, withTimeout } from './retry.js';
import type { AiPricing } from './contracts.js';

/**
 * The AI client: one entry point for every model call.
 *
 * Flow for each completion, in order:
 *
 * 1. Validate the request and scan the prompt for sensitive
 *    content (credentials, PAN-shaped identifiers). A prompt that
 *    carries them is rejected before any provider sees it — the
 *    client never forwards household identifiers or secrets to a
 *    model host.
 * 2. Enforce the enablement gate for the purpose and each provider
 *    kind in turn. AI stays off unless the operator enabled it.
 * 3. Try providers in chain order. Each attempt is bounded by the
 *    configured timeout and retried on transient failures only.
 * 4. On success, record usage (with cost only when pricing is
 *    registered for the model) and a redacted log entry, and report
 *    which provider answered and whether a fallback was used.
 * 5. On failure of every provider, throw the last error. The
 *    client never invents a response and never silently substitutes
 *    the local stub for a real provider unless the stub is
 *    explicitly in the chain — in which case the response says so.
 */

const PAN_PATTERN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const CREDENTIAL_PATTERN = /(api[_-]?key|password|passwd|secret)\s*[:=]\s*\S+/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-+/=]{8,}/;
const SK_KEY_PATTERN = /\bsk-[A-Za-z0-9]{8,}\b/;

/**
 * Scan a prompt for content that must never reach a model host.
 * Returns the matched pattern names; an empty list means clean.
 * Household identifiers (PAN-shaped strings) and credential-shaped
 * text are refused outright — they are not redacted and forwarded,
 * because redaction after the fact cannot un-send them.
 */
export function scanPromptForSensitiveContent(prompt: string): readonly string[] {
    const found: string[] = [];
    if (PAN_PATTERN.test(prompt)) {
        found.push('pan-shaped-identifier');
    }
    if (CREDENTIAL_PATTERN.test(prompt)) {
        found.push('credential-assignment');
    }
    if (BEARER_PATTERN.test(prompt)) {
        found.push('bearer-token');
    }
    if (SK_KEY_PATTERN.test(prompt)) {
        found.push('api-key');
    }
    return found;
}

export interface AiClientOptions {
    readonly logger?: AiRequestLogger;
    readonly usageLedger?: AiUsageLedger;
    readonly modelRegistry?: AiModelRegistry;
    readonly pricing?: (modelId: string) => AiPricing | undefined;
    readonly sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

function validateClientConfig(config: AiClientConfig): void {
    const rawConfig: unknown = config;
    if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
        throw new AiError('invalid-config', 'AI client config must be an object.');
    }
    if (!Array.isArray(config.providers) || config.providers.length === 0) {
        throw new AiError(
            'invalid-config',
            'AI client config must name at least one provider in the chain.',
        );
    }
    for (const provider of config.providers) {
        if (
            typeof provider !== 'object' ||
            provider === null ||
            typeof (provider as AiProvider).complete !== 'function' ||
            typeof (provider as AiProvider).checkHealth !== 'function' ||
            typeof (provider as AiProvider).kind !== 'string'
        ) {
            throw new AiError(
                'invalid-config',
                'AI client provider chain entries must be AiProvider objects.',
            );
        }
    }
    validateAiEnablementConfig(config.enablement);
    if (
        config.timeoutMs !== undefined &&
        (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'AI client timeoutMs must be a positive finite number when supplied.',
        );
    }
    if (config.retry !== undefined) {
        if (!Number.isInteger(config.retry.maxAttempts) || config.retry.maxAttempts < 1) {
            throw new AiError(
                'invalid-config',
                'AI client retry maxAttempts must be an integer of at least 1.',
            );
        }
        if (config.retry.baseDelayMs < 0 || config.retry.maxDelayMs < config.retry.baseDelayMs) {
            throw new AiError(
                'invalid-config',
                'AI client retry delays must satisfy 0 <= baseDelayMs <= maxDelayMs.',
            );
        }
    }
}

export function createAiClient(config: AiClientConfig, options: AiClientOptions = {}): AiClient {
    validateClientConfig(config);
    const enablement = validateAiEnablementConfig(config.enablement);
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const retry = config.retry ?? { maxAttempts: 2, baseDelayMs: 200, maxDelayMs: 5000 };
    const logger = options.logger ?? createAiRequestLogger();
    const usageLedger = options.usageLedger ?? createUsageLedger();
    const resolvePricing =
        options.pricing ??
        ((modelId: string): AiPricing | undefined => options.modelRegistry?.getPricing(modelId));

    const client: AiClient = {
        configuration: {
            providers: [...config.providers],
            enablement,
            timeoutMs,
            retry: { ...retry },
        },
        describe(): string {
            const chain = config.providers
                .map((provider) => `${provider.kind}:${provider.modelId}`)
                .join(' -> ');
            return (
                `AI client (chain ${chain}; timeout ${String(timeoutMs)} ms; retry up to ${String(retry.maxAttempts)} attempt(s)). ` +
                (enablement.enabled
                    ? `AI enabled by ${enablement.enabledBy ?? 'unknown operator'} at ${enablement.enabledAt ?? 'unknown time'}; allowed providers: ${enablement.allowedProviders.join(', ')}; allowed purposes: ${enablement.allowedPurposes.join(', ')}.`
                    : 'AI is disabled by the operator; completions are refused until it is explicitly enabled.')
            );
        },
        async complete(
            request: AiCompletionRequest,
            callOptions: { purpose: string; signal?: AbortSignal },
        ): Promise<AiClientCompletion> {
            const startedAt = Date.now();
            const purpose = callOptions.purpose;
            if (typeof purpose !== 'string' || purpose.trim().length === 0) {
                throw new AiError(
                    'invalid-config',
                    'AI completion purpose must be a non-empty string.',
                );
            }
            const promptValue: unknown = request.prompt;
            if (typeof promptValue !== 'string' || promptValue.trim().length === 0) {
                throw new AiError(
                    'invalid-config',
                    'AI completion prompt must be a non-empty string.',
                );
            }
            const sensitive = scanPromptForSensitiveContent(request.prompt);
            if (sensitive.length > 0) {
                throw new AiError(
                    'prompt-rejected',
                    `Prompt was rejected before any provider saw it: it contains sensitive content (${sensitive.join(', ')}). Remove credentials and household identifiers from prompts.`,
                );
            }
            // The enablement gate is checked once for the purpose
            // (against any provider) and then per provider in the
            // chain, so a chain cannot smuggle a disallowed provider
            // past the operator's allow-list.
            if (!enablement.enabled) {
                throw new AiError(
                    'ai-disabled',
                    'AI assistance is disabled: the operator has not enabled it.',
                );
            }
            if (!enablement.allowedPurposes.includes(purpose)) {
                throw new AiError(
                    'ai-disabled',
                    `AI purpose '${purpose}' is not in the operator's allowed list.`,
                );
            }

            let lastError: AiError | undefined;
            let attempts = 0;
            for (const [index, provider] of config.providers.entries()) {
                if (callOptions.signal?.aborted) {
                    throw new AiError('provider-timeout', 'Completion was aborted.');
                }
                if (!enablement.allowedProviders.includes(provider.kind)) {
                    lastError = new AiError(
                        'ai-disabled',
                        `AI provider kind '${provider.kind}' is not in the operator's allowed list.`,
                        provider.kind,
                    );
                    continue;
                }
                try {
                    const { result: response, attempts: providerAttempts } = await retryWithBackoff(
                        () =>
                            withTimeout(
                                provider.complete(
                                    request,
                                    callOptions.signal ?? new AbortController().signal,
                                ),
                                timeoutMs,
                            ),
                        {
                            maxAttempts: retry.maxAttempts,
                            baseDelayMs: retry.baseDelayMs,
                            maxDelayMs: retry.maxDelayMs,
                            ...(callOptions.signal !== undefined
                                ? { signal: callOptions.signal }
                                : {}),
                            ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
                        },
                    );
                    attempts += providerAttempts;
                    const pricing = resolvePricing(provider.modelId);
                    const cost = computeCost(
                        response.usage.promptTokens,
                        response.usage.completionTokens,
                        pricing,
                    );
                    usageLedger.record({
                        at: new Date().toISOString(),
                        providerKind: provider.kind,
                        modelId: provider.modelId,
                        purpose,
                        promptTokens: response.usage.promptTokens,
                        completionTokens: response.usage.completionTokens,
                        costKnown: cost.known,
                        ...(cost.known
                            ? { costAmountMinor: cost.amountMinor, costCurrency: cost.currency }
                            : {}),
                        requestDigest: createHash('sha256')
                            .update(request.prompt, 'utf8')
                            .digest('hex'),
                    });
                    logger.append({
                        at: new Date().toISOString(),
                        providerKind: provider.kind,
                        modelId: provider.modelId,
                        purpose,
                        prompt: request.prompt,
                        responseText: response.text,
                        promptTokens: response.usage.promptTokens,
                        completionTokens: response.usage.completionTokens,
                        latencyMs: Date.now() - startedAt,
                        outcome: index === 0 ? 'success' : 'fallback',
                    });
                    return {
                        response,
                        providerKind: provider.kind,
                        fallbackUsed: index > 0,
                        attempts,
                    };
                } catch (error) {
                    attempts += 1;
                    lastError =
                        error instanceof AiError
                            ? error
                            : new AiError(
                                  'provider-error',
                                  error instanceof Error ? error.message : 'Provider failed.',
                                  provider.kind,
                              );
                    logger.append({
                        at: new Date().toISOString(),
                        providerKind: provider.kind,
                        modelId: provider.modelId,
                        purpose,
                        prompt: request.prompt,
                        latencyMs: Date.now() - startedAt,
                        outcome: 'failed',
                        errorCode: lastError.code,
                    });
                }
            }
            throw lastError ?? new AiError('provider-unavailable', 'No AI provider answered.');
        },
        async checkHealth(signal?: AbortSignal): Promise<readonly AiHealthStatus[]> {
            // One provider's throwing health check must not fail the
            // whole report: isolate it and report that provider as
            // unavailable, so the operator still sees every other
            // provider's status.
            return Promise.all(
                config.providers.map(async (provider) => {
                    try {
                        return await provider.checkHealth(signal);
                    } catch (error) {
                        return {
                            providerKind: provider.kind,
                            modelId: provider.modelId,
                            status: 'unavailable',
                            detail: `Health check failed: ${error instanceof Error ? error.message : 'provider health check failed.'}`,
                            checkedAt: new Date().toISOString(),
                        } satisfies AiHealthStatus;
                    }
                }),
            );
        },
    };
    return client;
}
