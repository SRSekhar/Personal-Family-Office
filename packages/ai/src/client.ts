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
 * 3. Try providers in chain order under one overall deadline.
 *    Each attempt gets its own AbortController linked to the caller
 *    signal and that deadline, so a timed-out paid attempt is
 *    cancelled instead of running on beside its retry. Hosted
 *    providers additionally pass a pre-call spend check (below).
 *    Retries happen on transient failures only, within the deadline.
 * 4. On success, record usage (with cost only when pricing is
 *    registered for the model) and a redacted log entry, and report
 *    which provider answered and whether a fallback was used.
 * 5. On failure of every provider, throw the last error. The
 *    client never invents a response and never silently substitutes
 *    the local stub for a real provider unless the stub is
 *    explicitly in the chain — in which case the response says so.
 */

// PAN-shaped identifiers in any case: a lowercase PAN is still a PAN.
const PAN_PATTERN = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/;
// Credential assignments, including JSON form: {"api_key": "..."}.
const CREDENTIAL_PATTERN =
    /["']?(api[_-]?key|apikey|password|passwd|secret|token|authorization)["']?\s*[:=]\s*["']?[^\s"',}]{4,}/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-+/=]{8,}/;
const SK_KEY_PATTERN = /\bsk-[A-Za-z0-9][A-Za-z0-9_-]{7,}\b/;
const ANTHROPIC_KEY_PATTERN = /\bsk-ant-[A-Za-z0-9_-]{8,}/;
const GOOGLE_KEY_PATTERN = /\bAIza[A-Za-z0-9_-]{8,}/;
const GITHUB_TOKEN_PATTERN = /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/;
const AWS_KEY_PATTERN = /\bAKIA[0-9A-Z]{16}\b/;
const PRIVATE_KEY_PATTERN = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;

const SENSITIVE_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
    { name: 'pan-shaped-identifier', pattern: PAN_PATTERN },
    { name: 'credential-assignment', pattern: CREDENTIAL_PATTERN },
    { name: 'bearer-token', pattern: BEARER_PATTERN },
    { name: 'anthropic-api-key', pattern: ANTHROPIC_KEY_PATTERN },
    { name: 'google-api-key', pattern: GOOGLE_KEY_PATTERN },
    { name: 'github-token', pattern: GITHUB_TOKEN_PATTERN },
    { name: 'aws-access-key', pattern: AWS_KEY_PATTERN },
    { name: 'private-key', pattern: PRIVATE_KEY_PATTERN },
    { name: 'api-key', pattern: SK_KEY_PATTERN },
];

/**
 * Scan a prompt for content that must never reach a model host.
 * Returns the matched pattern names; an empty list means clean.
 * Household identifiers (PAN-shaped strings, any case) and
 * credential-shaped text — Anthropic `sk-ant-`, Google `AIza`,
 * GitHub `ghp_`, AWS `AKIA`, private-key blocks and JSON
 * `"api_key": ...` assignments included — are refused outright,
 * not redacted and forwarded, because redaction after the fact
 * cannot un-send them. Callers must scan the system prompt too;
 * `complete()` does.
 */
export function scanPromptForSensitiveContent(prompt: string): readonly string[] {
    return SENSITIVE_PATTERNS.filter(({ pattern }) => pattern.test(prompt)).map(({ name }) => name);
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
    if (
        config.monthlySpendLimitUsd !== undefined &&
        (!Number.isFinite(config.monthlySpendLimitUsd) || config.monthlySpendLimitUsd <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'AI client monthlySpendLimitUsd must be a finite positive number when supplied.',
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

const HOSTED_PROVIDER_KINDS: ReadonlySet<string> = new Set([
    'gemini',
    'muse',
    'claude',
    'bedrock',
    'openai-compatible',
]);

/**
 * Pre-call spend enforcement for hosted (paid) providers, using the
 * recorded usage ledger and caller-supplied pricing:
 *
 * - No finite positive monthly limit (provider's own, else the
 *   client's) or no USD pricing for the model: refuse. Unknown
 *   pricing is never estimated, so an unpriced hosted call cannot
 *   be shown to be inside any limit.
 * - Recorded spend for this provider kind in the current UTC
 *   calendar month is summed from the ledger. A same-month record
 *   with unknown cost, or in a non-USD currency, also refuses:
 *   cumulative spend cannot be proven under the limit.
 * - Recorded spend at/over the limit refuses. When the request
 *   caps output (`maxTokens`), the priced worst-case output cost
 *   must also fit under the limit.
 *
 * Residual (documented, not hidden): input-token cost of the
 * in-flight call and any charge a provider levies for an aborted
 * or failed attempt are not in the ledger, so one call can still
 * carry cumulative spend past the limit. The provider-side billing
 * cap remains the hard ceiling; this check stops repeat calls once
 * recorded spend reaches the limit.
 */
function assertHostedSpendWithinLimit(args: {
    provider: AiProvider;
    clientLimitUsd: number | undefined;
    pricing: AiPricing | undefined;
    usageLedger: AiUsageLedger;
    maxTokens: number | undefined;
    now: Date;
}): void {
    const { provider } = args;
    if (!HOSTED_PROVIDER_KINDS.has(provider.kind)) {
        return;
    }
    const refuse = (message: string): never => {
        throw new AiError('spend-limit-exceeded', message, provider.kind);
    };
    const limitUsd = provider.monthlySpendLimitUsd ?? args.clientLimitUsd;
    if (typeof limitUsd !== 'number' || !Number.isFinite(limitUsd) || limitUsd <= 0) {
        refuse(
            `Hosted provider '${provider.kind}' has no finite positive monthly spend limit; refusing the call before any charge.`,
        );
    }
    const pricing = args.pricing;
    if (pricing === undefined) {
        refuse(
            `No pricing is registered for hosted model '${provider.modelId}'; refusing the call rather than estimating its cost.`,
        );
    }
    if ((pricing as AiPricing).currency !== 'USD') {
        refuse(
            `Pricing for hosted model '${provider.modelId}' is in ${(pricing as AiPricing).currency}, not USD; refusing rather than converting at an invented rate.`,
        );
    }
    const month = args.now.toISOString().slice(0, 7);
    let recordedMinor = 0;
    for (const record of args.usageLedger.records()) {
        if (record.providerKind !== provider.kind || record.at.slice(0, 7) !== month) {
            continue;
        }
        if (!record.costKnown || record.costAmountMinor === undefined) {
            refuse(
                `Recorded ${provider.kind} usage this month includes a call with unknown cost; cumulative spend cannot be proven under the limit, so the call is refused.`,
            );
        }
        if (record.costCurrency !== 'USD') {
            refuse(
                `Recorded ${provider.kind} usage this month is in ${String(record.costCurrency)}, not USD; cumulative spend cannot be proven under the limit, so the call is refused.`,
            );
        }
        recordedMinor += record.costAmountMinor as number;
    }
    const limitMinor = Math.round((limitUsd as number) * 100);
    const projectedOutputMinor =
        args.maxTokens !== undefined
            ? (computeCost(0, args.maxTokens, pricing).amountMinor ?? 0)
            : 0;
    if (recordedMinor + projectedOutputMinor >= limitMinor) {
        refuse(
            `Recorded ${provider.kind} spend this month (USD ${(recordedMinor / 100).toFixed(2)}) is at or over the monthly limit of USD ${(limitUsd as number).toFixed(2)}; refusing the call before any further charge.`,
        );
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
            ...(config.monthlySpendLimitUsd !== undefined
                ? { monthlySpendLimitUsd: config.monthlySpendLimitUsd }
                : {}),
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
            if (request.systemPrompt !== undefined && typeof request.systemPrompt !== 'string') {
                throw new AiError(
                    'invalid-config',
                    'AI completion systemPrompt must be a string when supplied.',
                );
            }
            // The system prompt reaches the model host exactly like
            // the prompt, so it is scanned with the same patterns.
            const sensitive = [
                ...new Set([
                    ...scanPromptForSensitiveContent(request.prompt),
                    ...(request.systemPrompt !== undefined
                        ? scanPromptForSensitiveContent(request.systemPrompt)
                        : []),
                ]),
            ];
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

            // One overall deadline for the whole completion. The
            // deadline controller is linked to the caller signal;
            // every attempt gets its own controller linked to it, so
            // timeout/abort cancels the in-flight provider call
            // (including its fetch) instead of leaving a paid attempt
            // running beside a retry or fallback.
            const deadlineController = new AbortController();
            const onCallerAbort = (): void => {
                deadlineController.abort();
            };
            if (callOptions.signal?.aborted) {
                deadlineController.abort();
            } else {
                callOptions.signal?.addEventListener('abort', onCallerAbort, { once: true });
            }
            const deadlineTimer = setTimeout(() => {
                deadlineController.abort();
            }, timeoutMs);
            const deadlineAt = startedAt + timeoutMs;
            let lastError: AiError | undefined;
            let attempts = 0;
            try {
                for (const [index, provider] of config.providers.entries()) {
                    if (deadlineController.signal.aborted) {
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
                        assertHostedSpendWithinLimit({
                            provider,
                            clientLimitUsd: config.monthlySpendLimitUsd,
                            pricing: resolvePricing(provider.modelId),
                            usageLedger,
                            maxTokens: request.maxTokens,
                            now: new Date(),
                        });
                        const { result: response, attempts: providerAttempts } =
                            await retryWithBackoff(
                                async () => {
                                    const remainingMs = deadlineAt - Date.now();
                                    if (remainingMs <= 0 || deadlineController.signal.aborted) {
                                        throw new AiError(
                                            'provider-timeout',
                                            'Completion deadline exceeded before the attempt started.',
                                            provider.kind,
                                        );
                                    }
                                    const attemptController = new AbortController();
                                    const onDeadlineAbort = (): void => {
                                        attemptController.abort();
                                    };
                                    deadlineController.signal.addEventListener(
                                        'abort',
                                        onDeadlineAbort,
                                        { once: true },
                                    );
                                    try {
                                        return await withTimeout(
                                            provider.complete(request, attemptController.signal),
                                            remainingMs,
                                            attemptController.signal,
                                        );
                                    } finally {
                                        deadlineController.signal.removeEventListener(
                                            'abort',
                                            onDeadlineAbort,
                                        );
                                        // Cancel anything the provider left
                                        // running past this attempt.
                                        attemptController.abort();
                                    }
                                },
                                {
                                    maxAttempts: retry.maxAttempts,
                                    baseDelayMs: retry.baseDelayMs,
                                    maxDelayMs: retry.maxDelayMs,
                                    signal: deadlineController.signal,
                                    ...(options.sleep !== undefined
                                        ? { sleep: options.sleep }
                                        : {}),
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
                                .update(
                                    `${request.systemPrompt ?? ''}\u0000${request.prompt}`,
                                    'utf8',
                                )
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
            } finally {
                clearTimeout(deadlineTimer);
                callOptions.signal?.removeEventListener('abort', onCallerAbort);
            }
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
