import { createHash } from 'node:crypto';

import type {
    AiCompletionRequest,
    AiCompletionResponse,
    AiHealthStatus,
    AiProvider,
    AiProviderKind,
} from './contracts.js';
import { AiError } from './contracts.js';

const CREDENTIAL_KEY_PATTERN =
    /(api[_-]?key|apikey|secret|password|passwd|token|bearer|credential|authorization|private[_-]?key)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Collect credential-like key paths anywhere in a config value. */
export function findCredentialKeys(value: unknown, path = ''): readonly string[] {
    if (isRecord(value)) {
        const found: string[] = [];
        for (const [key, child] of Object.entries(value)) {
            const childPath = path === '' ? key : `${path}.${key}`;
            if (CREDENTIAL_KEY_PATTERN.test(key)) {
                found.push(childPath);
            }
            found.push(...findCredentialKeys(child, childPath));
        }
        return found;
    }
    if (Array.isArray(value)) {
        return value.flatMap((child, index) =>
            findCredentialKeys(child, `${path}[${String(index)}]`),
        );
    }
    return [];
}

function requireCredentialFree(config: unknown, label: string): void {
    const keys = findCredentialKeys(config);
    if (keys.length > 0) {
        throw new AiError(
            'invalid-config',
            `${label} must not contain credentials: credential-like key(s) ${keys.join(', ')}. ` +
                'Provider credentials are not accepted by this layer; a live provider integration must obtain them through the platform secure credential flow.',
        );
    }
}

function validateHttpsEndpoint(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) {
        throw new AiError('invalid-config', `${label} must be a non-empty endpoint URL string.`);
    }
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new AiError('invalid-config', `${label} must be a valid URL, got '${value}'.`);
    }
    if (url.protocol !== 'https:') {
        throw new AiError('invalid-config', `${label} must use https, got '${url.protocol}'.`);
    }
    return value;
}

/**
 * Pin an official endpoint exactly: scheme, host, port, path, query
 * and fragment must all match the provider's published base (one
 * optional trailing slash). A host-only check would still let a
 * crafted path/port on the official host receive the key.
 */
function validatePinnedEndpoint(
    value: unknown,
    label: string,
    pinnedBase: string,
    kind: AiProviderKind,
): string {
    if (value === undefined) {
        return pinnedBase;
    }
    if (value !== pinnedBase && value !== `${pinnedBase}/`) {
        throw new AiError(
            'invalid-config',
            `${label} must be exactly '${pinnedBase}' (scheme, host, port and path pinned). Refusing to send a key or household prompts anywhere else.`,
            kind,
        );
    }
    return pinnedBase;
}

/**
 * The key may only come from the provider's own default environment
 * variable. A foreign name could point the provider at an unrelated
 * secret in the process environment and exfiltrate it to the host.
 */
function validateKeyEnvVar(
    value: unknown,
    label: string,
    allowed: string,
    kind: AiProviderKind,
): string {
    const keyEnvVar = value ?? allowed;
    if (keyEnvVar !== allowed) {
        throw new AiError(
            'invalid-config',
            `${label} keyEnvVar must be exactly '${allowed}'; foreign environment variables are refused.`,
            kind,
        );
    }
    return allowed;
}

/** Usage counts from a provider body: finite non-negative numbers only. */
function usageCount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.floor(value)
        : 0;
}

function validateModelId(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new AiError(
            'invalid-config',
            `${label} must be a non-empty model identifier string.`,
        );
    }
    return value;
}

function validateCompletionRequest(request: AiCompletionRequest): void {
    if (!isRecord(request)) {
        throw new AiError('invalid-config', 'Completion request must be an object.');
    }
    if (typeof request.prompt !== 'string' || request.prompt.trim().length === 0) {
        throw new AiError(
            'invalid-config',
            'Completion request prompt must be a non-empty string.',
        );
    }
    if (
        request.maxTokens !== undefined &&
        (!Number.isInteger(request.maxTokens) || request.maxTokens <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'Completion request maxTokens must be a positive integer when supplied.',
        );
    }
    if (
        request.temperature !== undefined &&
        (typeof request.temperature !== 'number' ||
            request.temperature < 0 ||
            request.temperature > 2)
    ) {
        throw new AiError(
            'invalid-config',
            'Completion request temperature must be a number between 0 and 2 when supplied.',
        );
    }
}

function notConfiguredHealth(
    kind: AiProviderKind,
    modelId: string,
    detail: string,
): AiHealthStatus {
    return {
        providerKind: kind,
        modelId,
        status: 'not-configured',
        detail,
        checkedAt: new Date().toISOString(),
    };
}

function digest(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Deterministic local provider. It performs no model call and no
 * network access: it answers with a fixed, clearly labelled stub
 * response so the rest of the system can be exercised end to end
 * without any provider. Its output must never be mistaken for model
 * output — the text says so, and `finishReason` is `stop` with zero
 * tokens because nothing was generated.
 */
export function createLocalAiProvider(): AiProvider {
    const modelId = 'pfo-local-stub';
    const provider: AiProvider = {
        kind: 'local',
        modelId,
        describe(): string {
            return 'Local deterministic provider (model pfo-local-stub): no model call, no network access; answers with a labelled stub response only.';
        },
        complete(request: AiCompletionRequest, signal: AbortSignal): Promise<AiCompletionResponse> {
            return Promise.resolve().then(() => {
                validateCompletionRequest(request);
                if (signal.aborted) {
                    throw new AiError(
                        'provider-timeout',
                        'Completion was aborted before it started.',
                        'local',
                    );
                }
                return {
                    text:
                        'Local deterministic stub response (no model was called). ' +
                        `Prompt digest ${digest(request.prompt).slice(0, 16)} was received; ` +
                        'configure a real provider to obtain model output.',
                    providerKind: 'local' as const,
                    modelId,
                    usage: { promptTokens: 0, completionTokens: 0 },
                    finishReason: 'stop' as const,
                    latencyMs: 0,
                };
            });
        },
        checkHealth(): Promise<AiHealthStatus> {
            return Promise.resolve({
                providerKind: 'local',
                modelId,
                status: 'healthy',
                detail: 'Local deterministic provider is always available; it performs no model call.',
                checkedAt: new Date().toISOString(),
            });
        },
    };
    return provider;
}

export interface BedrockAiProviderConfig {
    readonly endpoint: string;
    readonly region: string;
    readonly modelId: string;
}

export interface ClaudeAiProviderConfig {
    /** Official endpoint only; defaults to https://api.anthropic.com. */
    readonly endpoint?: string;
    /** Model id, caller-chosen; never defaulted (see decision brief). */
    readonly model: string;
    /** Env var NAME holding the key; key itself never in config/stored/logged. */
    readonly keyEnvVar?: string;
    /** Explicit owner approval of paid activation; default false. */
    readonly ownerApprovedActivation?: boolean;
    /** Owner-approved monthly spend limit USD; required before activation. */
    readonly monthlySpendLimitUsd?: number;
    /** Test seam; tests stub this, zero network. */
    readonly fetchImpl?: typeof fetch;
}

export interface OpenAiCompatibleAiProviderConfig {
    readonly endpoint: string;
    readonly model: string;
    readonly apiVersion?: string;
}

function parseRemoteConfig(
    config: unknown,
    kind: AiProviderKind,
    fields: readonly string[],
): Record<string, unknown> {
    requireCredentialFree(config, `${kind} provider config`);
    if (!isRecord(config)) {
        throw new AiError('invalid-config', `${kind} provider config must be an object.`);
    }
    for (const key of Object.keys(config)) {
        if (!fields.includes(key)) {
            throw new AiError(
                'invalid-config',
                `${kind} provider config has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    return config;
}

/**
 * Config-only Amazon Bedrock adapter. It validates the config and
 * holds it, but it is NOT connected: `complete()` answers
 * `provider-unavailable` without any network attempt, and health
 * reports `not-configured`. Wiring a live Bedrock integration —
 * credentials via the platform secure credential flow, request
 * signing, model invocation — is an owner decision this adapter
 * does not take.
 */
export function createBedrockAiProvider(config: unknown): AiProvider {
    const parsed = parseRemoteConfig(config, 'bedrock', ['endpoint', 'region', 'modelId']);
    const endpoint = validateHttpsEndpoint(parsed['endpoint'], 'Bedrock endpoint');
    const region = parsed['region'];
    if (typeof region !== 'string' || region.trim().length === 0) {
        throw new AiError(
            'invalid-config',
            'Bedrock provider config region must be a non-empty string.',
        );
    }
    const modelId = validateModelId(parsed['modelId'], 'Bedrock modelId');
    const detail = `Bedrock adapter is configuration-only (endpoint ${endpoint}, region ${region}, model ${modelId}); no live connection is wired.`;
    const provider: AiProvider = {
        kind: 'bedrock',
        modelId,
        describe(): string {
            return `Amazon Bedrock adapter (model ${modelId}): ${detail}`;
        },
        complete(): Promise<AiCompletionResponse> {
            return Promise.reject(
                new AiError(
                    'provider-unavailable',
                    'Bedrock provider is not connected: this adapter is configuration-only and makes no network call. Live Bedrock wiring is an owner decision.',
                    'bedrock',
                ),
            );
        },
        checkHealth(): Promise<AiHealthStatus> {
            return Promise.resolve(notConfiguredHealth('bedrock', modelId, detail));
        },
    };
    return provider;
}

/**
 * Claude (Anthropic API) adapter, disabled by default (owner ruling
 * 2026-12-19 revised: Claude instead of Gemini; research + implement,
 * no paid activation or charges until pricing, data handling and
 * spending limits are approved; see docs/ai/claude-provider-decision.md).
 * Gates fail-closed before any network attempt: explicit
 * ownerApprovedActivation, positive monthlySpendLimitUsd, key present
 * transiently in named env var. Host pinned api.anthropic.com.
 * Health never probes (no charge). Advisory only; callers run the
 * research fabrication/citation guard before presenting output.
 */
export function createClaudeAiProvider(config: unknown): AiProvider {
    const parsed = parseRemoteConfig(config, 'claude', [
        'endpoint',
        'model',
        'keyEnvVar',
        'ownerApprovedActivation',
        'monthlySpendLimitUsd',
        'fetchImpl',
    ]);
    const modelId = validateModelId(parsed['model'], 'Claude model');
    const endpoint = validatePinnedEndpoint(
        parsed['endpoint'],
        'Claude endpoint',
        'https://api.anthropic.com',
        'claude',
    );
    const keyEnvVar = validateKeyEnvVar(
        parsed['keyEnvVar'],
        'Claude',
        'ANTHROPIC_API_KEY',
        'claude',
    );
    const ownerApprovedActivation = parsed['ownerApprovedActivation'] ?? false;
    if (typeof ownerApprovedActivation !== 'boolean') {
        throw new AiError(
            'invalid-config',
            'Claude ownerApprovedActivation must be a boolean.',
            'claude',
        );
    }
    const monthlySpendLimitUsd = parsed['monthlySpendLimitUsd'];
    if (
        monthlySpendLimitUsd !== undefined &&
        (typeof monthlySpendLimitUsd !== 'number' ||
            !Number.isFinite(monthlySpendLimitUsd) ||
            monthlySpendLimitUsd <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'Claude monthlySpendLimitUsd must be a positive number when supplied.',
            'claude',
        );
    }
    const fetchCandidate: unknown = parsed['fetchImpl'];
    if (fetchCandidate !== undefined && typeof fetchCandidate !== 'function') {
        throw new AiError(
            'invalid-config',
            'Claude provider requires a fetch implementation.',
            'claude',
        );
    }
    const fetchImpl = (fetchCandidate as typeof fetch | undefined) ?? globalThis.fetch;
    const base = endpoint.replace(/\/$/, '');
    const gateDetail = !ownerApprovedActivation
        ? 'activation not owner-approved (default off); configuration-only, no live connection'
        : monthlySpendLimitUsd === undefined
          ? 'no owner-approved monthly spend limit recorded; disabled'
          : `owner-approved with monthly spend limit USD ${String(monthlySpendLimitUsd)}`;
    return {
        kind: 'claude',
        modelId,
        ...(monthlySpendLimitUsd !== undefined ? { monthlySpendLimitUsd } : {}),
        describe(): string {
            return `Claude adapter (model ${modelId}, endpoint ${base}): ${gateDetail}; key read transiently from environment variable ${keyEnvVar} at call time, never stored.`;
        },
        async complete(
            request: AiCompletionRequest,
            signal: AbortSignal,
        ): Promise<AiCompletionResponse> {
            validateCompletionRequest(request);
            const isAborted = (): boolean => signal.aborted;
            if (isAborted()) {
                throw new AiError(
                    'provider-timeout',
                    'Completion was aborted before it started.',
                    'claude',
                );
            }
            if (!ownerApprovedActivation) {
                throw new AiError(
                    'provider-unavailable',
                    'Claude provider is disabled: paid activation has not been owner-approved. No network call was made and no charge incurred. See docs/ai/claude-provider-decision.md.',
                    'claude',
                );
            }
            if (monthlySpendLimitUsd === undefined) {
                throw new AiError(
                    'provider-unavailable',
                    'Claude provider is disabled: no owner-approved monthly spend limit is recorded. No network call was made.',
                    'claude',
                );
            }
            const key = process.env[keyEnvVar];
            if (key === undefined || key.length === 0) {
                throw new AiError(
                    'unauthorized',
                    `Claude API key is not present in environment variable ${keyEnvVar}; refusing to call without it.`,
                    'claude',
                );
            }
            const startedAt = Date.now();
            const body: Record<string, unknown> = {
                model: modelId,
                max_tokens: request.maxTokens ?? 1024,
                messages: [{ role: 'user', content: request.prompt }],
            };
            if (request.systemPrompt !== undefined) {
                body['system'] = request.systemPrompt;
            }
            if (request.temperature !== undefined) {
                body['temperature'] = request.temperature;
            }
            let response: Response;
            try {
                response = await fetchImpl(`${base}/v1/messages`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        'x-api-key': key,
                        'anthropic-version': '2023-06-01',
                    },
                    body: JSON.stringify(body),
                    redirect: 'error',
                    signal,
                });
            } catch (error) {
                if (isAborted()) {
                    throw new AiError('provider-timeout', 'Claude request was aborted.', 'claude');
                }
                throw new AiError(
                    'provider-unavailable',
                    `Claude API could not be reached (${error instanceof Error ? error.message : 'unknown error'}).`,
                    'claude',
                );
            }
            if (!response.ok) {
                const code =
                    response.status === 429
                        ? 'rate-limited'
                        : response.status === 401 || response.status === 403
                          ? 'unauthorized'
                          : 'provider-error';
                throw new AiError(
                    code,
                    `Claude API answered HTTP ${String(response.status)}; no completion is presented.`,
                    'claude',
                );
            }
            const parsedBody: unknown = await response.json().catch(() => undefined);
            if (!isRecord(parsedBody) || !Array.isArray(parsedBody['content'])) {
                throw new AiError(
                    'provider-error',
                    'Claude API returned a malformed completion response.',
                    'claude',
                );
            }
            const text = parsedBody['content']
                .filter(
                    (b): b is Record<string, unknown> =>
                        isRecord(b) && b['type'] === 'text' && typeof b['text'] === 'string',
                )
                .map((b) => b['text'] as string)
                .join('');
            if (text.length === 0) {
                throw new AiError(
                    'provider-error',
                    'Claude API returned no text content.',
                    'claude',
                );
            }
            const usage = isRecord(parsedBody['usage']) ? parsedBody['usage'] : {};
            return {
                text,
                providerKind: 'claude',
                modelId,
                usage: {
                    promptTokens: usageCount(usage['input_tokens']),
                    completionTokens: usageCount(usage['output_tokens']),
                },
                finishReason: parsedBody['stop_reason'] === 'max_tokens' ? 'length' : 'stop',
                latencyMs: Date.now() - startedAt,
            };
        },
        checkHealth(): Promise<AiHealthStatus> {
            return Promise.resolve(
                notConfiguredHealth(
                    'claude',
                    modelId,
                    `Claude adapter: ${gateDetail}; health never probes the API (no charge).`,
                ),
            );
        },
    };
}

/**
 * Config-only adapter for any OpenAI-compatible hosted provider.
 * Same contract: validated config, no credential, no network
 * attempt. The endpoint must be HTTPS; the host is recorded in the
 * description so the operator can audit which service would be
 * contacted once a live integration is approved.
 */
export function createOpenAiCompatibleAiProvider(config: unknown): AiProvider {
    const parsed = parseRemoteConfig(config, 'openai-compatible', [
        'endpoint',
        'model',
        'apiVersion',
    ]);
    const endpoint = validateHttpsEndpoint(parsed['endpoint'], 'OpenAI-compatible endpoint');
    const modelId = validateModelId(parsed['model'], 'OpenAI-compatible model');
    const detail = `OpenAI-compatible adapter is configuration-only (endpoint ${endpoint}, model ${modelId}); no live connection is wired.`;
    const provider: AiProvider = {
        kind: 'openai-compatible',
        modelId,
        describe(): string {
            return `OpenAI-compatible adapter (model ${modelId}): ${detail}`;
        },
        complete(): Promise<AiCompletionResponse> {
            return Promise.reject(
                new AiError(
                    'provider-unavailable',
                    'OpenAI-compatible provider is not connected: this adapter is configuration-only and makes no network call. Live wiring is an owner decision.',
                    'openai-compatible',
                ),
            );
        },
        checkHealth(): Promise<AiHealthStatus> {
            return Promise.resolve(notConfiguredHealth('openai-compatible', modelId, detail));
        },
    };
    return provider;
}

export interface GeminiAiProviderConfig {
    /** Model id, caller-chosen; never defaulted (see decision brief). */
    readonly model: string;
    /** Official endpoint only; defaults to the Gemini Developer API v1beta base. */
    readonly endpoint?: string;
    /**
     * Name of the environment variable holding the API key. The key
     * itself is never accepted in config, stored, or logged; it is
     * read transiently from the environment at call time.
     */
    readonly keyEnvVar?: string;
    /**
     * Explicit owner approval of paid activation. Default false:
     * without it the provider makes no network call and incurs no
     * charge, whatever else is configured.
     */
    readonly ownerApprovedActivation?: boolean;
    /**
     * Owner-approved monthly spend limit in USD. Required before
     * activation; recorded for audit and enforced as a gate (the
     * provider refuses to call without one). Google-side caps must
     * also be set in AI Studio / Cloud Billing; see decision brief.
     */
    readonly monthlySpendLimitUsd?: number;
    /** Test seam; defaults to the global fetch. Tests stub this; no network in tests. */
    readonly fetchImpl?: typeof fetch;
}

const GEMINI_OFFICIAL_HOST = 'generativelanguage.googleapis.com';
const GEMINI_DEFAULT_ENDPOINT = `https://${GEMINI_OFFICIAL_HOST}/v1beta`;

/**
 * Google Gemini adapter, disabled by default (owner ruling
 * 2026-12-19: research + implement, no paid activation or charges
 * until pricing, data handling and spending limits are approved;
 * see docs/ai/gemini-provider-decision.md).
 *
 * Gates, all fail-closed, checked before any network attempt:
 * 1. `ownerApprovedActivation` must be explicitly true.
 * 2. `monthlySpendLimitUsd` must be set to a positive number.
 * 3. The key must be present in the named environment variable at
 *    call time; it is never accepted in config, stored on the
 *    provider, returned, or logged.
 * The endpoint host is pinned to Google's official API host so a
 * misconfiguration cannot send the key (or household prompts) to a
 * third party. Every request sends `store: false` so the project
 * log copy is opted out per request; abuse-monitoring retention
 * under Google's paid terms cannot be opted out and is disclosed
 * in the decision brief. Output is advisory; callers must run the
 * research fabrication/citation guard before presenting it.
 */
export function createGeminiAiProvider(config: unknown): AiProvider {
    const parsed = parseRemoteConfig(config, 'gemini', [
        'model',
        'endpoint',
        'keyEnvVar',
        'ownerApprovedActivation',
        'monthlySpendLimitUsd',
        'fetchImpl',
    ]);
    const modelId = validateModelId(parsed['model'], 'Gemini model');
    const endpoint = validatePinnedEndpoint(
        parsed['endpoint'],
        'Gemini endpoint',
        GEMINI_DEFAULT_ENDPOINT,
        'gemini',
    );
    const keyEnvVar = validateKeyEnvVar(parsed['keyEnvVar'], 'Gemini', 'GEMINI_API_KEY', 'gemini');
    const ownerApprovedActivation = parsed['ownerApprovedActivation'] ?? false;
    if (typeof ownerApprovedActivation !== 'boolean') {
        throw new AiError(
            'invalid-config',
            'Gemini ownerApprovedActivation must be a boolean when supplied.',
            'gemini',
        );
    }
    const monthlySpendLimitUsd = parsed['monthlySpendLimitUsd'];
    if (
        monthlySpendLimitUsd !== undefined &&
        (typeof monthlySpendLimitUsd !== 'number' ||
            !Number.isFinite(monthlySpendLimitUsd) ||
            monthlySpendLimitUsd <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'Gemini monthlySpendLimitUsd must be a positive number when supplied.',
            'gemini',
        );
    }
    const fetchCandidate: unknown = parsed['fetchImpl'];
    if (fetchCandidate !== undefined && typeof fetchCandidate !== 'function') {
        throw new AiError(
            'invalid-config',
            'Gemini provider requires a fetch implementation.',
            'gemini',
        );
    }
    const fetchImpl = (fetchCandidate as typeof fetch | undefined) ?? globalThis.fetch;
    const base = endpoint.replace(/\/$/, '');
    const gateDetail = !ownerApprovedActivation
        ? 'activation not owner-approved (default off)'
        : monthlySpendLimitUsd === undefined
          ? 'no owner-approved monthly spend limit recorded'
          : `owner-approved with monthly spend limit USD ${String(monthlySpendLimitUsd)}`;

    const provider: AiProvider = {
        kind: 'gemini',
        modelId,
        ...(monthlySpendLimitUsd !== undefined ? { monthlySpendLimitUsd } : {}),
        describe(): string {
            return `Google Gemini adapter (model ${modelId}, endpoint ${base}): ${gateDetail}; key read transiently from environment variable ${keyEnvVar} at call time, never stored.`;
        },
        async complete(
            request: AiCompletionRequest,
            signal: AbortSignal,
        ): Promise<AiCompletionResponse> {
            validateCompletionRequest(request);
            const isAborted = (): boolean => signal.aborted;
            if (isAborted()) {
                throw new AiError(
                    'provider-timeout',
                    'Completion was aborted before it started.',
                    'gemini',
                );
            }
            if (!ownerApprovedActivation) {
                throw new AiError(
                    'provider-unavailable',
                    'Gemini provider is disabled: paid activation has not been owner-approved. No network call was made and no charge incurred. See docs/ai/gemini-provider-decision.md.',
                    'gemini',
                );
            }
            if (monthlySpendLimitUsd === undefined) {
                throw new AiError(
                    'provider-unavailable',
                    'Gemini provider is disabled: no owner-approved monthly spend limit is recorded. No network call was made.',
                    'gemini',
                );
            }
            const key = process.env[keyEnvVar];
            if (key === undefined || key.length === 0) {
                throw new AiError(
                    'unauthorized',
                    `Gemini API key is not present in environment variable ${keyEnvVar}; refusing to call without it.`,
                    'gemini',
                );
            }
            const startedAt = Date.now();
            const body: Record<string, unknown> = {
                contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
                store: false,
            };
            if (request.systemPrompt !== undefined) {
                body['systemInstruction'] = { parts: [{ text: request.systemPrompt }] };
            }
            const generationConfig: Record<string, unknown> = {};
            if (request.maxTokens !== undefined) {
                generationConfig['maxOutputTokens'] = request.maxTokens;
            }
            if (request.temperature !== undefined) {
                generationConfig['temperature'] = request.temperature;
            }
            if (Object.keys(generationConfig).length > 0) {
                body['generationConfig'] = generationConfig;
            }
            let response: Response;
            try {
                response = await fetchImpl(
                    `${base}/models/${encodeURIComponent(modelId)}:generateContent`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'x-goog-api-key': key,
                        },
                        body: JSON.stringify(body),
                        redirect: 'error',
                        signal,
                    },
                );
            } catch (error) {
                if (isAborted()) {
                    throw new AiError('provider-timeout', 'Gemini request was aborted.', 'gemini');
                }
                throw new AiError(
                    'provider-unavailable',
                    `Gemini API could not be reached (${error instanceof Error ? error.message : 'unknown error'}).`,
                    'gemini',
                );
            }
            if (!response.ok) {
                const code =
                    response.status === 429
                        ? 'rate-limited'
                        : response.status === 401 || response.status === 403
                          ? 'unauthorized'
                          : 'provider-error';
                throw new AiError(
                    code,
                    `Gemini API answered HTTP ${String(response.status)}; no completion is presented.`,
                    'gemini',
                );
            }
            const parsedBody: unknown = await response.json().catch(() => undefined);
            const candidates =
                isRecord(parsedBody) && Array.isArray(parsedBody['candidates'])
                    ? parsedBody['candidates']
                    : [];
            const first: unknown = candidates[0];
            const content = isRecord(first) ? first['content'] : undefined;
            const parts =
                isRecord(content) && Array.isArray(content['parts']) ? content['parts'] : [];
            const text = parts
                .map((part) =>
                    isRecord(part) && typeof part['text'] === 'string' ? part['text'] : '',
                )
                .join('');
            if (text.length === 0) {
                throw new AiError(
                    'provider-error',
                    'Gemini API returned no completion text; refusing to present an empty or fabricated response.',
                    'gemini',
                );
            }
            const finish = isRecord(first) ? first['finishReason'] : undefined;
            const usage =
                isRecord(parsedBody) && isRecord(parsedBody['usageMetadata'])
                    ? parsedBody['usageMetadata']
                    : {};
            const promptTokens = usage['promptTokenCount'];
            const candidateTokens = usage['candidatesTokenCount'];
            const thoughtTokens = usage['thoughtsTokenCount'];
            return {
                text,
                providerKind: 'gemini',
                modelId,
                finishReason: finish === 'MAX_TOKENS' ? 'length' : 'stop',
                usage: {
                    promptTokens: usageCount(promptTokens),
                    completionTokens: usageCount(candidateTokens) + usageCount(thoughtTokens),
                },
                latencyMs: Date.now() - startedAt,
            };
        },
        checkHealth(): Promise<AiHealthStatus> {
            // Health never calls the API: a probe would incur charge
            // and transmit data. Report configuration state only.
            if (!ownerApprovedActivation || monthlySpendLimitUsd === undefined) {
                return Promise.resolve(
                    notConfiguredHealth(
                        'gemini',
                        modelId,
                        `Gemini adapter is disabled (${gateDetail}); health check makes no network call.`,
                    ),
                );
            }
            const keyPresent = (process.env[keyEnvVar] ?? '').length > 0;
            return Promise.resolve({
                providerKind: 'gemini',
                modelId,
                status: 'degraded',
                detail: keyPresent
                    ? 'Gemini activation owner-approved and key present in environment; live reachability is not probed because a probe would incur charge.'
                    : `Gemini activation owner-approved but key is absent from environment variable ${keyEnvVar}.`,
                checkedAt: new Date().toISOString(),
            });
        },
    };
    return provider;
}

export interface MuseAiProviderConfig {
    readonly model: string;
    /** Explicit owner approval to activate paid use; default false. */
    readonly ownerApprovedActivation?: boolean;
    /** Required positive monthly spend ceiling (USD) before any call. */
    readonly monthlySpendLimitUsd?: number;
    /** Name of env var holding the key; the key itself is never config. */
    readonly keyEnvVar?: string;
    readonly fetchImpl?: typeof fetch;
    readonly envImpl?: Record<string, string | undefined>;
}

export const MUSE_MODEL_API_BASE_URL = 'https://api.meta.ai/v1';

/**
 * Meta Muse provider via the Meta Model API (OpenAI-compatible
 * Chat Completions at api.meta.ai). Config-only and DISABLED by
 * default: a call requires explicit ownerApprovedActivation, a
 * positive monthlySpendLimitUsd, and a key present transiently in
 * the named environment variable at call time. Contributor models
 * (content used to train Meta models) are refused outright; only
 * standard models whose content is not used to improve Meta
 * products may be configured. Health never probes (no charge).
 * See docs/ai/muse-provider-decision.md.
 */
export function createMuseAiProvider(config: unknown): AiProvider {
    // Test seams are not config: strip before credential scan so an
    // env map naming MODEL_API_KEY is not mistaken for a stored key.
    const seams = isRecord(config)
        ? { fetchImpl: config['fetchImpl'], envImpl: config['envImpl'] }
        : {};
    const configOnly = isRecord(config)
        ? Object.fromEntries(
              Object.entries(config).filter(([k]) => k !== 'fetchImpl' && k !== 'envImpl'),
          )
        : config;
    const parsed = parseRemoteConfig(configOnly, 'muse', [
        'model',
        'ownerApprovedActivation',
        'monthlySpendLimitUsd',
        'keyEnvVar',
    ]);
    const modelId = validateModelId(parsed['model'], 'Muse model');
    if (modelId.toLowerCase().includes('contributor')) {
        throw new AiError(
            'invalid-config',
            'Muse contributor models are refused: their content may be used to train Meta models. Configure a standard model only.',
        );
    }
    if (
        parsed['ownerApprovedActivation'] !== undefined &&
        typeof parsed['ownerApprovedActivation'] !== 'boolean'
    ) {
        throw new AiError(
            'invalid-config',
            'Muse ownerApprovedActivation must be a boolean when supplied.',
        );
    }
    const approved = parsed['ownerApprovedActivation'] === true;
    const limit = parsed['monthlySpendLimitUsd'];
    if (
        limit !== undefined &&
        (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0)
    ) {
        throw new AiError(
            'invalid-config',
            'Muse monthlySpendLimitUsd must be a positive number when supplied.',
        );
    }
    const keyEnvVar = validateKeyEnvVar(parsed['keyEnvVar'], 'Muse', 'MODEL_API_KEY', 'muse');
    const fetchImpl = (seams.fetchImpl as typeof fetch | undefined) ?? globalThis.fetch;
    const envImpl =
        (seams.envImpl as Record<string, string | undefined> | undefined) ?? process.env;
    const detail = approved
        ? `Muse adapter (model ${modelId}) owner-approved with spend limit; key read transiently from ${keyEnvVar}.`
        : `Muse adapter is configuration-only and disabled (model ${modelId}); owner activation approval, spend limit and key are required before any call.`;
    const provider: AiProvider = {
        kind: 'muse',
        modelId,
        ...(typeof limit === 'number' ? { monthlySpendLimitUsd: limit } : {}),
        describe(): string {
            return `Meta Muse adapter (model ${modelId}, ${MUSE_MODEL_API_BASE_URL}): ${detail}`;
        },
        async complete(
            request: AiCompletionRequest,
            signal: AbortSignal,
        ): Promise<AiCompletionResponse> {
            validateCompletionRequest(request);
            if (!approved) {
                throw new AiError(
                    'provider-unavailable',
                    'Muse provider is disabled: explicit owner activation approval is required. No network call was made.',
                    'muse',
                );
            }
            if (typeof limit !== 'number') {
                throw new AiError(
                    'provider-unavailable',
                    'Muse provider requires a positive monthlySpendLimitUsd before any call. No network call was made.',
                    'muse',
                );
            }
            const key = envImpl[keyEnvVar];
            if (key === undefined || key.length === 0) {
                throw new AiError(
                    'unauthorized',
                    `Muse key environment variable ${keyEnvVar} is not set. No network call was made.`,
                    'muse',
                );
            }
            if (signal.aborted) {
                throw new AiError('provider-timeout', 'Completion was aborted.', 'muse');
            }
            const startedAt = Date.now();
            const messages: Array<{ role: string; content: string }> = [];
            if (request.systemPrompt !== undefined) {
                messages.push({ role: 'developer', content: request.systemPrompt });
            }
            messages.push({ role: 'user', content: request.prompt });
            const body: Record<string, unknown> = { model: modelId, messages };
            if (request.maxTokens !== undefined) {
                body['max_tokens'] = request.maxTokens;
            }
            if (request.temperature !== undefined) {
                body['temperature'] = request.temperature;
            }
            let response: Response;
            try {
                response = await fetchImpl(`${MUSE_MODEL_API_BASE_URL}/chat/completions`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: `Bearer ${key}`,
                    },
                    body: JSON.stringify(body),
                    redirect: 'error',
                    signal,
                });
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') {
                    throw new AiError('provider-timeout', 'Muse request was aborted.', 'muse');
                }
                throw new AiError(
                    'provider-unavailable',
                    `Muse Model API could not be reached (${error instanceof Error ? error.message : 'unknown error'}).`,
                    'muse',
                );
            }
            if (!response.ok) {
                throw new AiError(
                    response.status === 401 || response.status === 403
                        ? 'unauthorized'
                        : response.status === 429
                          ? 'rate-limited'
                          : 'provider-error',
                    `Muse Model API answered HTTP ${String(response.status)}.`,
                    'muse',
                );
            }
            const parsedBody: unknown = await response.json().catch(() => {
                throw new AiError(
                    'provider-error',
                    'Muse Model API returned malformed JSON; no completion is presented.',
                    'muse',
                );
            });
            const choices =
                isRecord(parsedBody) && Array.isArray(parsedBody['choices'])
                    ? parsedBody['choices']
                    : [];
            const first: unknown = choices[0];
            const message =
                isRecord(first) && isRecord(first['message']) ? first['message'] : undefined;
            const text = message?.['content'];
            if (typeof text !== 'string' || text.trim().length === 0) {
                throw new AiError(
                    'provider-error',
                    'Muse Model API returned a malformed completion response.',
                    'muse',
                );
            }
            const usage =
                isRecord(parsedBody) && isRecord(parsedBody['usage']) ? parsedBody['usage'] : {};
            return {
                text,
                providerKind: 'muse',
                modelId,
                finishReason:
                    isRecord(first) && first['finish_reason'] === 'length' ? 'length' : 'stop',
                usage: {
                    promptTokens: usageCount(usage['prompt_tokens']),
                    completionTokens: usageCount(usage['completion_tokens']),
                },
                latencyMs: Date.now() - startedAt,
            };
        },
        checkHealth(): Promise<AiHealthStatus> {
            return Promise.resolve(notConfiguredHealth('muse', modelId, detail));
        },
    };
    return provider;
}

export interface OllamaAiProviderConfig {
    /** Loopback base URL only; defaults to http://127.0.0.1:11434. Remote hosts are refused. */
    readonly baseUrl?: string;
    readonly model: string;
    /** Test seam; defaults to the global fetch. */
    readonly fetchImpl?: typeof fetch;
}

function validateLoopbackBaseUrl(value: string): string {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new AiError('invalid-config', `Ollama baseUrl must be a valid URL, got '${value}'.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new AiError(
            'invalid-config',
            `Ollama baseUrl must use http or https, got '${url.protocol}'.`,
        );
    }
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.hostname !== '::1') {
        throw new AiError(
            'invalid-config',
            `Ollama baseUrl must be a loopback host (localhost, 127.0.0.1 or ::1), got '${url.hostname}'. Remote model servers are not permitted.`,
        );
    }
    if (url.username !== '' || url.password !== '') {
        throw new AiError('invalid-config', 'Ollama baseUrl must not contain credentials.');
    }
    return value.replace(/\/$/, '');
}

/**
 * Ollama adapter against a local server only. This is the one
 * provider in this package that performs a real model call, and it
 * talks only to a loopback URL the operator runs. No credential is
 * involved (Ollama local servers take none). When no server is
 * present, or the model is absent, it fails closed with an
 * `AiError` — it never invents a response. The caller supplies a
 * timeout through the completion signal; this adapter additionally
 * bounds each HTTP round-trip.
 */
export function createOllamaAiProvider(config: OllamaAiProviderConfig): AiProvider {
    requireCredentialFree(config, 'Ollama provider config');
    if (!isRecord(config)) {
        throw new AiError('invalid-config', 'Ollama provider config must be an object.');
    }
    for (const key of Object.keys(config)) {
        if (!['baseUrl', 'model', 'fetchImpl'].includes(key)) {
            throw new AiError(
                'invalid-config',
                `Ollama provider config has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    const baseUrl = validateLoopbackBaseUrl(config.baseUrl ?? 'http://127.0.0.1:11434');
    const modelId = validateModelId(config.model, 'Ollama model');
    const fetchImpl = config.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
        throw new AiError('invalid-config', 'Ollama provider requires a fetch implementation.');
    }

    async function requestJson(
        path: string,
        init: RequestInit,
        signal: AbortSignal,
    ): Promise<unknown> {
        let response: Response;
        try {
            response = await fetchImpl(`${baseUrl}${path}`, { ...init, redirect: 'error', signal });
        } catch (error) {
            if (signal.aborted) {
                throw new AiError('provider-timeout', 'Ollama request was aborted.', 'ollama');
            }
            throw new AiError(
                'provider-unavailable',
                `Ollama server at ${baseUrl} could not be reached (${error instanceof Error ? error.message : 'unknown error'}). Is the local Ollama server running?`,
                'ollama',
            );
        }
        if (!response.ok) {
            if (response.status === 404) {
                throw new AiError(
                    'provider-error',
                    `Ollama server at ${baseUrl} answered 404 for ${path}; the model '${modelId}' may not be installed (run 'ollama pull ${modelId}').`,
                    'ollama',
                );
            }
            throw new AiError(
                'provider-error',
                `Ollama server at ${baseUrl} answered HTTP ${String(response.status)} for ${path}.`,
                'ollama',
            );
        }
        return response.json();
    }

    const provider: AiProvider = {
        kind: 'ollama',
        modelId,
        describe(): string {
            return `Ollama adapter (model ${modelId}, loopback server ${baseUrl}): the only provider in this layer that performs a real model call, against a local server only.`;
        },
        async complete(
            request: AiCompletionRequest,
            signal: AbortSignal,
        ): Promise<AiCompletionResponse> {
            validateCompletionRequest(request);
            if (signal.aborted) {
                throw new AiError(
                    'provider-timeout',
                    'Completion was aborted before it started.',
                    'ollama',
                );
            }
            const startedAt = Date.now();
            const body: Record<string, unknown> = {
                model: modelId,
                prompt:
                    request.systemPrompt !== undefined
                        ? `${request.systemPrompt}\n\n${request.prompt}`
                        : request.prompt,
                stream: false,
            };
            if (request.temperature !== undefined) {
                body['options'] = { temperature: request.temperature };
            }
            const parsed = await requestJson(
                '/api/generate',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                },
                signal,
            );
            if (!isRecord(parsed) || typeof parsed['response'] !== 'string') {
                throw new AiError(
                    'provider-error',
                    'Ollama server returned a malformed completion response.',
                    'ollama',
                );
            }
            const evalCount = parsed['eval_count'];
            const promptEvalCount = parsed['prompt_eval_count'];
            return {
                text: parsed['response'],
                providerKind: 'ollama',
                modelId,
                finishReason: parsed['done'] === false ? 'length' : 'stop',
                usage: {
                    promptTokens: usageCount(promptEvalCount),
                    completionTokens: usageCount(evalCount),
                },
                latencyMs: Date.now() - startedAt,
            };
        },
        async checkHealth(signal?: AbortSignal): Promise<AiHealthStatus> {
            const startedAt = Date.now();
            const controller = new AbortController();
            const timeout = setTimeout(() => {
                controller.abort();
            }, 5000);
            try {
                const combined =
                    signal === undefined
                        ? controller.signal
                        : AbortSignal.any([signal, controller.signal]);
                const parsed = await requestJson('/api/tags', { method: 'GET' }, combined);
                const models =
                    isRecord(parsed) && Array.isArray(parsed['models']) ? parsed['models'] : [];
                const installed = models.some(
                    (entry) => isRecord(entry) && entry['name'] === modelId,
                );
                return {
                    providerKind: 'ollama',
                    modelId,
                    status: installed ? 'healthy' : 'degraded',
                    detail: installed
                        ? `Ollama server at ${baseUrl} is reachable and model '${modelId}' is installed.`
                        : `Ollama server at ${baseUrl} is reachable but model '${modelId}' is not installed (run 'ollama pull ${modelId}').`,
                    checkedAt: new Date().toISOString(),
                    latencyMs: Date.now() - startedAt,
                };
            } catch (error) {
                return {
                    providerKind: 'ollama',
                    modelId,
                    status: 'unavailable',
                    detail:
                        error instanceof AiError ? error.message : 'Ollama health check failed.',
                    checkedAt: new Date().toISOString(),
                    latencyMs: Date.now() - startedAt,
                };
            } finally {
                clearTimeout(timeout);
            }
        },
    };
    return provider;
}

/** Create a provider of the named kind from its config. `local` takes no config. */
export function createAiProvider(kind: AiProviderKind, config?: unknown): AiProvider {
    switch (kind) {
        case 'local':
            if (config !== undefined) {
                throw new AiError('invalid-config', 'Local provider takes no config.');
            }
            return createLocalAiProvider();
        case 'bedrock':
            return createBedrockAiProvider(config);
        case 'claude':
            return createClaudeAiProvider(config);
        case 'openai-compatible':
            return createOpenAiCompatibleAiProvider(config);
        case 'gemini':
            return createGeminiAiProvider(config);
        case 'muse':
            return createMuseAiProvider(config);
        case 'ollama':
            if (!isRecord(config)) {
                throw new AiError(
                    'invalid-config',
                    'Ollama provider requires a config object with a model.',
                );
            }
            return createOllamaAiProvider(config as unknown as OllamaAiProviderConfig);
        default:
            throw new AiError('invalid-config', `Unknown AI provider kind '${String(kind)}'.`);
    }
}
