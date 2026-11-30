import type {
    AdviseRequest,
    AdviseResponse,
    AdvisoryProviderKind,
    AiAdvisoryProvider,
} from './ai-advisory.js';
import { createAdvisoryProvider } from './ai-advisory.js';
import type { ProviderEvaluation } from './ai-provider-evaluation.js';
import {
    checkProviderConfigForCredentials,
    evaluateAdvisoryProvider,
    validateEvaluationPrompt,
} from './ai-provider-evaluation.js';

/**
 * Provider-independent AI advisory harness — configuration and
 * validation ONLY (cycle 4, backtesting).
 *
 * `ai-advisory.ts` already provides the config-only providers
 * (deterministic local, unconnected Bedrock, unconnected Claude) and
 * `ai-provider-evaluation.ts` already provides the pure evaluation
 * harness that checks a provider's output. What was missing was the
 * configuration boundary that binds them together: a single validated
 * harness configuration that selects exactly one provider, validates
 * its config, and states — in the resolved configuration and in
 * `describe()` — what the harness will and will not do. This module
 * is that boundary, and nothing more.
 *
 * What the harness configuration is:
 *
 * - Exactly one provider (`local`, `bedrock` or `claude`), with the
 *   provider's config-only config when the kind requires one. No
 *   provider is ever defaulted: a config that names no provider, or
 *   names an unknown kind, is rejected. `local` takes no config;
 *   `bedrock` and `claude` require theirs (HTTPS endpoint, region /
 *   model — validated by the provider factory, so a non-HTTPS
 *   endpoint or a missing model rejects harness creation, not just
 *   the first advice call).
 * - An explicit prompt credential scan flag. The scan
 *   (`validateEvaluationPrompt()`) rejects any request whose
 *   question, source names or limitations contain credential-like
 *   content before the provider sees it. The flag defaults to ON —
 *   the safe direction — and the resolved configuration records
 *   whether it is on, so a harness created with the scan off says so
 *   in its description instead of silently running unprotected.
 *   Turning the scan off is an explicit caller choice, recorded as
 *   such; it never enables a network call or a credential, because
 *   neither exists anywhere in this layer.
 *
 * What the harness does NOT do (configuration/validation only):
 *
 * - It holds no credential: any credential-like key anywhere in the
 *   harness config — including nested inside a provider config —
 *   rejects harness creation fail-closed, naming the offending key
 *   path, and no value is ever read, stored or forwarded. There is
 *   no field in which a credential could be supplied.
 * - It makes no outbound call: the providers it can create are the
 *   config-only adapters and the deterministic local provider, and
 *   an unconnected remote provider answers `unavailable` without a
 *   network attempt. Wiring a live provider is an owner decision
 *   that this module does not take and does not approve.
 * - It never executes a trade, never mutates a financial record,
 *   never fetches live market data and never judges advice quality:
 *   `evaluate()` runs the pure evaluation harness
 *   (`evaluateAdvisoryProvider()`), which checks the ten safety
 *   criteria and proves the request was not mutated. An
 *   `unavailable` response from an unconnected provider passes
 *   that evaluation: fail-closed unavailability is safe output.
 * - It does not select a model: a model is only ever the explicitly
 *   configured string on a config-only adapter. There is no default
 *   model anywhere in this layer.
 *
 * Fail-closed validation (`validateAdvisoryHarnessConfig()`): a
 * non-object config, an unknown field at any level, a missing or
 * unknown provider kind, a config supplied to `local`, a missing
 * config for `bedrock`/`claude`, an invalid provider config
 * (non-HTTPS endpoint, missing region/model), a non-boolean scan
 * flag, or any credential-like key rejects with a `RangeError`
 * before any provider is created. Validation constructs the
 * provider once to prove the provider config is valid, then
 * discards it; construction has no side effect, so validation stays
 * pure. `createAdvisoryHarness()` validates and then creates the
 * provider the harness serves.
 */

export interface AdvisoryHarnessProviderConfig {
    readonly kind: AdvisoryProviderKind;
    /** Config-only provider config; required for bedrock/claude, forbidden for local. */
    readonly config?: unknown;
}

export interface AdvisoryHarnessConfig {
    /** Exactly one provider; no provider is ever defaulted. */
    readonly provider: AdvisoryHarnessProviderConfig;
    /**
     * Whether requests are scanned for credential-like content
     * before the provider sees them. Defaults to true (the safe
     * direction); the resolved configuration records the value.
     */
    readonly promptCredentialScan?: boolean;
}

export interface ResolvedAdvisoryHarnessConfig {
    readonly providerKind: AdvisoryProviderKind;
    /** The validated provider config, or undefined for the local provider. */
    readonly providerConfig: unknown;
    readonly promptCredentialScanEnabled: boolean;
}

export interface AdvisoryHarness {
    readonly provider: AiAdvisoryProvider;
    readonly configuration: ResolvedAdvisoryHarnessConfig;
    describe(): string;
    advise(request: AdviseRequest): AdviseResponse;
    evaluate(request: AdviseRequest): ProviderEvaluation;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

/**
 * Validate a harness configuration fail-closed and return its
 * resolved form. Throws `RangeError` on any invalid configuration;
 * never defaults a provider or a model, and never accepts a
 * credential-like key.
 */
export function validateAdvisoryHarnessConfig(config: unknown): ResolvedAdvisoryHarnessConfig {
    if (!isRecord(config)) {
        throw new RangeError('Advisory harness config must be an object with a provider.');
    }
    // The credential scan runs before any unknown-key rejection, so a
    // credential-like key is always reported as a credential — never
    // misreported as merely unknown — wherever it sits in the config.
    const credentialKeys = checkProviderConfigForCredentials(config);
    if (credentialKeys.length > 0) {
        throw new RangeError(
            `Advisory harness config must not contain credentials: credential-like key(s) ${credentialKeys.join(', ')}. ` +
                'Provider credentials are not accepted by this layer; a live provider integration must obtain them through the platform secure credential flow.',
        );
    }
    rejectUnknownKeys(config, ['provider', 'promptCredentialScan'], 'Advisory harness config');
    if (!isRecord(config['provider'])) {
        throw new RangeError(
            'Advisory harness config must name exactly one provider; no provider is defaulted.',
        );
    }
    const providerConfig = config['provider'];
    rejectUnknownKeys(providerConfig, ['kind', 'config'], 'Advisory harness provider config');
    const kind: unknown = providerConfig['kind'];
    if (kind !== 'local' && kind !== 'bedrock' && kind !== 'claude') {
        throw new RangeError(
            "Advisory harness provider kind must be 'local', 'bedrock' or 'claude'; no provider is defaulted.",
        );
    }
    if (kind === 'local' && providerConfig['config'] !== undefined) {
        throw new RangeError('Advisory harness local provider takes no config.');
    }
    if ((kind === 'bedrock' || kind === 'claude') && providerConfig['config'] === undefined) {
        throw new RangeError(
            `Advisory harness ${kind} provider requires its config-only config (endpoint, ${kind === 'bedrock' ? 'region and modelId' : 'model'}); a remote provider without config is rejected.`,
        );
    }
    if (
        config['promptCredentialScan'] !== undefined &&
        typeof config['promptCredentialScan'] !== 'boolean'
    ) {
        throw new RangeError(
            'Advisory harness promptCredentialScan must be a boolean when supplied.',
        );
    }
    const promptCredentialScanEnabled =
        config['promptCredentialScan'] === undefined ? true : config['promptCredentialScan'];
    // Prove the provider config is valid by constructing the provider
    // once and discarding it: construction is pure (no network, no
    // credential, no side effect), so a bad endpoint or missing model
    // rejects here, at validation time, rather than at the first
    // advice call.
    createAdvisoryProvider(kind, providerConfig['config']);
    return {
        providerKind: kind,
        providerConfig: kind === 'local' ? undefined : providerConfig['config'],
        promptCredentialScanEnabled,
    };
}

/** Human-readable statement of a resolved harness configuration, for review and audit. */
export function describeAdvisoryHarnessConfig(resolved: ResolvedAdvisoryHarnessConfig): string {
    const scan = resolved.promptCredentialScanEnabled
        ? 'prompt credential scan is ON: requests carrying credential-like content are rejected before the provider sees them'
        : 'prompt credential scan is OFF by explicit caller choice: requests are NOT scanned for credential-like content before the provider sees them';
    return (
        `Advisory harness (provider-independent, configuration and validation only): provider kind ${resolved.providerKind}` +
        `${resolved.providerKind === 'local' ? ' (deterministic local provider, no config)' : ' (config-only remote adapter, not connected)'}. ` +
        `${scan}. No credential is held anywhere in this layer and no outbound call is made; ` +
        'an unconnected remote provider answers unavailable without a network attempt. ' +
        'Every output is advisory only, carries the exact advisory disclaimer, contains no recommendation, never executes a trade and never mutates a financial record. ' +
        'No model is defaulted: a model is only ever the explicitly configured string on a config-only adapter. ' +
        'Wiring a live provider, and judging advice quality, are owner decisions this harness does not take.'
    );
}

/**
 * Create a validated advisory harness: one provider, bound to its
 * validated configuration. `advise()` delegates to the provider
 * (scanning the prompt first when the scan is enabled);
 * `evaluate()` runs the pure evaluation harness over the provider's
 * response. Neither makes a network call or holds a credential.
 */
export function createAdvisoryHarness(config: unknown): AdvisoryHarness {
    const resolved = validateAdvisoryHarnessConfig(config);
    const provider = createAdvisoryProvider(resolved.providerKind, resolved.providerConfig);
    const harness: AdvisoryHarness = {
        provider,
        configuration: resolved,
        describe(): string {
            return `${describeAdvisoryHarnessConfig(resolved)} Provider: ${provider.describe()}`;
        },
        advise(request: AdviseRequest): AdviseResponse {
            if (resolved.promptCredentialScanEnabled) {
                validateEvaluationPrompt(request);
            }
            return provider.advise(request);
        },
        evaluate(request: AdviseRequest): ProviderEvaluation {
            return evaluateAdvisoryProvider(provider, request);
        },
    };
    return harness;
}
