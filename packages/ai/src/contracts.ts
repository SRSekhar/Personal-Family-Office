/**
 * Provider-neutral AI assistance layer.
 *
 * One `AiProvider` interface serves every model host PFO OS may ever
 * use: Amazon Bedrock, Claude (Anthropic API), other compatible hosted
 * providers, local models, Ollama and Google Gemini, Meta Muse and Anthropic Claude. Remote providers
 * are configuration-only adapters in this layer: they hold no
 * credential and make no network call, and answer `unavailable`
 * without a network attempt. The hosted Gemini/Muse/Claude adapters carry an explicit owner-approval activation
 * gate (default off) plus a required monthly spend limit, reads
 * its key transiently from a named environment variable at call
 * time, and still makes no call until both gates pass. The Ollama
 * adapter is the one genuinely callable
 * provider here, and only against a loopback server the operator
 * runs; it fails closed when no server is present.
 *
 * What this package does:
 *
 * - Provider abstraction with a single completion contract, model
 *   configuration with capability metadata, and a caller-populated
 *   model registry. No model is ever defaulted and no vendor's
 *   capability or price is invented: capabilities and per-token
 *   prices are caller-supplied, and a cost whose price is unknown
 *   is reported as unknown, never estimated.
 * - Cost and usage tracking in an append-only ledger with
 *   recomputed totals and a content digest; serialization and
 *   parsing validate the digest before anything is trusted.
 * - Request logging that records digests only — never a raw or
 *   redacted prompt excerpt, credential, token or identifier.
 * - Timeouts and retries for transient failures only, with an
 *   explicit retry policy; aborts are always honoured.
 * - Provider health checks (`checkHealth()`), user-controlled AI
 *   enablement (off by default, explicit opt-in recorded), and a
 *   fallback chain that records which provider actually answered.
 *
 * What this package does NOT do:
 *
 * - It holds no credential anywhere: any credential-like key in a
 *   provider config rejects fail-closed. A live provider
 *   integration must obtain credentials through the platform secure
 *   credential flow, which this package does not implement.
 * - It makes no outbound call to a paid service by default. The
 *   Ollama adapter's loopback HTTP request runs only when the
 *   operator configured it; the hosted adapters' HTTPS requests
 *   runs only after explicit owner approval of activation and a
 *   monthly spend limit (see docs/ai/*-provider-decision.md),
 *   with the key read transiently from the environment.
 * - It never executes a trade, never mutates a financial record,
 *   never fetches market data, and never presents model output as
 *   verified fact. Every completion is advisory, carries its
 *   provider and model identity, and is the caller's responsibility
 *   to check against source material.
 */

export type AiProviderKind =
    'local' | 'bedrock' | 'claude' | 'muse' | 'openai-compatible' | 'ollama' | 'gemini';

export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = [
    'local',
    'bedrock',
    'claude',
    'muse',
    'openai-compatible',
    'ollama',
    'gemini',
] as const;

export type AiHealthState = 'healthy' | 'degraded' | 'unavailable' | 'not-configured';

export interface AiHealthStatus {
    readonly providerKind: AiProviderKind;
    readonly modelId: string;
    readonly status: AiHealthState;
    readonly detail: string;
    readonly checkedAt: string;
    readonly latencyMs?: number;
}

export interface AiCompletionUsage {
    readonly promptTokens: number;
    readonly completionTokens: number;
}

export interface AiCompletionRequest {
    readonly prompt: string;
    readonly systemPrompt?: string;
    readonly maxTokens?: number;
    readonly temperature?: number;
}

export interface AiCompletionResponse {
    readonly text: string;
    readonly providerKind: AiProviderKind;
    readonly modelId: string;
    readonly finishReason: 'stop' | 'length' | 'unavailable' | 'error';
    readonly usage: AiCompletionUsage;
    readonly latencyMs: number;
}

/**
 * The single provider contract. `complete()` must honour `signal`
 * (abort promptly) and must never fabricate a response: when a
 * provider cannot answer, it rejects with an `AiError` instead of
 * inventing text. `checkHealth()` must not perform a completion and
 * must report `not-configured` rather than `healthy` for a provider
 * whose live wiring is absent.
 */
export interface AiProvider {
    readonly kind: AiProviderKind;
    readonly modelId: string;
    /**
     * Owner-approved monthly spend ceiling (USD) for hosted
     * providers, when configured. The client enforces it pre-call
     * against recorded usage; absent means no hosted call may pass
     * the client's spend check.
     */
    readonly monthlySpendLimitUsd?: number;
    describe(): string;
    complete(request: AiCompletionRequest, signal: AbortSignal): Promise<AiCompletionResponse>;
    checkHealth(signal?: AbortSignal): Promise<AiHealthStatus>;
}

export type AiErrorCode =
    | 'ai-disabled'
    | 'invalid-config'
    | 'provider-unavailable'
    | 'provider-timeout'
    | 'provider-error'
    | 'rate-limited'
    | 'unauthorized'
    | 'prompt-rejected'
    | 'spend-limit-exceeded';

export class AiError extends Error {
    public readonly code: AiErrorCode;
    public readonly providerKind?: AiProviderKind;

    public constructor(code: AiErrorCode, message: string, providerKind?: AiProviderKind) {
        super(message);
        this.name = 'AiError';
        this.code = code;
        if (providerKind !== undefined) {
            this.providerKind = providerKind;
        }
    }
}

export interface AiModelCapability {
    readonly modelId: string;
    readonly providerKind: AiProviderKind;
    readonly contextWindowTokens: number;
    readonly maxOutputTokens: number;
    readonly supportsTools: boolean;
    readonly supportsVision: boolean;
    readonly supportsJsonMode: boolean;
    readonly notes?: string;
}

/**
 * Caller-supplied pricing. Prices are never invented by this
 * package: a model with no registered pricing has unknown cost, and
 * usage records report `costKnown: false` rather than an estimate.
 * Rates are integer minor units of `currency` per million tokens.
 */
export interface AiPricing {
    readonly modelId: string;
    readonly inputPerMillionTokens: number;
    readonly outputPerMillionTokens: number;
    readonly currency: string;
    readonly source: string;
    readonly asOf: string;
}

export interface AiUsageRecord {
    readonly id: string;
    readonly at: string;
    readonly providerKind: AiProviderKind;
    readonly modelId: string;
    readonly purpose: string;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly costKnown: boolean;
    readonly costAmountMinor?: number;
    readonly costCurrency?: string;
    readonly requestDigest: string;
}

export type AiRequestOutcome = 'success' | 'failed' | 'fallback' | 'rejected';

export interface AiRequestLogEntry {
    readonly id: string;
    readonly at: string;
    readonly providerKind: AiProviderKind;
    readonly modelId: string;
    readonly purpose: string;
    readonly promptDigest: string;
    readonly responseDigest?: string;
    /**
     * Always empty (audit slice A): log entries carry digests only,
     * never a raw or redacted prompt excerpt. Retained in the shape
     * so older persisted entries remain readable.
     */
    readonly promptExcerpt: string;
    readonly redactedFields: readonly string[];
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly latencyMs: number;
    readonly outcome: AiRequestOutcome;
    readonly errorCode?: AiErrorCode;
}

export interface AiEnablementConfig {
    /** AI is off unless this is explicitly true. There is no opt-out path. */
    readonly enabled: boolean;
    /** Who enabled it; required when `enabled` is true. */
    readonly enabledBy?: string;
    /** When it was enabled (ISO timestamp); required when `enabled` is true. */
    readonly enabledAt?: string;
    /** Provider kinds the operator allows; empty means none. */
    readonly allowedProviders: readonly AiProviderKind[];
    /** Research/advisory purposes the operator allows; empty means none. */
    readonly allowedPurposes: readonly string[];
}

export interface AiRetryPolicy {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
}

export interface AiClientConfig {
    /** Ordered provider chain; the first provider that answers wins. */
    readonly providers: readonly AiProvider[];
    readonly enablement: AiEnablementConfig;
    /**
     * Overall deadline for one completion, across every attempt and
     * fallback. Each attempt's AbortSignal is linked to the caller
     * signal and this deadline, so a timed-out paid attempt is
     * cancelled rather than left running beside its retry.
     */
    readonly timeoutMs?: number;
    /**
     * Fallback monthly spend ceiling (USD) for hosted providers
     * that do not expose their own `monthlySpendLimitUsd`. The
     * client refuses a hosted call when no finite positive limit
     * or no USD pricing is known.
     */
    readonly monthlySpendLimitUsd?: number;
    readonly retry?: AiRetryPolicy;
}

export interface AiClientCompletion {
    readonly response: AiCompletionResponse;
    readonly providerKind: AiProviderKind;
    readonly fallbackUsed: boolean;
    readonly attempts: number;
}

export interface AiClient {
    readonly configuration: AiClientConfig;
    describe(): string;
    complete(
        request: AiCompletionRequest,
        options: { purpose: string; signal?: AbortSignal },
    ): Promise<AiClientCompletion>;
    checkHealth(signal?: AbortSignal): Promise<readonly AiHealthStatus[]>;
}
