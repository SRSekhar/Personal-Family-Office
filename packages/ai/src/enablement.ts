import type { AiEnablementConfig, AiProviderKind } from './contracts.js';
import { AI_PROVIDER_KINDS, AiError } from './contracts.js';

/**
 * User-controlled AI enablement.
 *
 * AI is OFF by default: there is no path in this package that
 * enables it implicitly, and no provider is ever defaulted. Turning
 * it on is an explicit, recorded operator decision — `enabledBy`
 * and `enabledAt` are required when `enabled` is true — and the
 * operator also records exactly which provider kinds and which
 * purposes are allowed. Anything outside that allowance is refused
 * fail-closed by `assertAiAllowed()`.
 *
 * The enablement record is configuration, not a credential: it
 * carries no secret and must be stored with the rest of the
 * operator's settings, never committed with household data.
 */

export function disabledAiEnablement(): AiEnablementConfig {
    return { enabled: false, allowedProviders: [], allowedPurposes: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAiEnablementConfig(config: unknown): AiEnablementConfig {
    if (!isRecord(config)) {
        throw new AiError('invalid-config', 'AI enablement config must be an object.');
    }
    for (const key of Object.keys(config)) {
        if (
            !['enabled', 'enabledBy', 'enabledAt', 'allowedProviders', 'allowedPurposes'].includes(
                key,
            )
        ) {
            throw new AiError(
                'invalid-config',
                `AI enablement config has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    if (typeof config['enabled'] !== 'boolean') {
        throw new AiError('invalid-config', 'AI enablement config enabled must be a boolean.');
    }
    if (!Array.isArray(config['allowedProviders'])) {
        throw new AiError(
            'invalid-config',
            'AI enablement config allowedProviders must be an array.',
        );
    }
    for (const kind of config['allowedProviders']) {
        if (!(AI_PROVIDER_KINDS as readonly unknown[]).includes(kind)) {
            throw new AiError(
                'invalid-config',
                `AI enablement config allowedProviders contains unknown provider kind '${String(kind)}'.`,
            );
        }
    }
    if (!Array.isArray(config['allowedPurposes'])) {
        throw new AiError(
            'invalid-config',
            'AI enablement config allowedPurposes must be an array.',
        );
    }
    for (const purpose of config['allowedPurposes']) {
        if (typeof purpose !== 'string' || purpose.trim().length === 0) {
            throw new AiError(
                'invalid-config',
                'AI enablement config allowedPurposes must contain non-empty strings.',
            );
        }
    }
    if (config['enabled']) {
        if (typeof config['enabledBy'] !== 'string' || config['enabledBy'].trim().length === 0) {
            throw new AiError(
                'invalid-config',
                'Enabling AI requires enabledBy: the operator who turned it on must be recorded.',
            );
        }
        if (
            typeof config['enabledAt'] !== 'string' ||
            Number.isNaN(Date.parse(config['enabledAt']))
        ) {
            throw new AiError(
                'invalid-config',
                'Enabling AI requires enabledAt: an ISO timestamp recording when it was turned on.',
            );
        }
        if (config['allowedProviders'].length === 0) {
            throw new AiError(
                'invalid-config',
                'Enabling AI requires at least one allowed provider kind; an empty allow-list enables nothing.',
            );
        }
        if (config['allowedPurposes'].length === 0) {
            throw new AiError(
                'invalid-config',
                'Enabling AI requires at least one allowed purpose; an empty allow-list enables nothing.',
            );
        }
    } else {
        if (config['enabledBy'] !== undefined && typeof config['enabledBy'] !== 'string') {
            throw new AiError(
                'invalid-config',
                'AI enablement config enabledBy must be a string when supplied.',
            );
        }
        if (
            config['enabledAt'] !== undefined &&
            (typeof config['enabledAt'] !== 'string' ||
                Number.isNaN(Date.parse(config['enabledAt'])))
        ) {
            throw new AiError(
                'invalid-config',
                'AI enablement config enabledAt must be an ISO timestamp when supplied.',
            );
        }
    }
    return {
        enabled: config['enabled'],
        ...(config['enabledBy'] !== undefined ? { enabledBy: config['enabledBy'] } : {}),
        ...(config['enabledAt'] !== undefined ? { enabledAt: config['enabledAt'] } : {}),
        allowedProviders: [...(config['allowedProviders'] as readonly AiProviderKind[])],
        allowedPurposes: [...(config['allowedPurposes'] as readonly string[])],
    };
}

/**
 * Fail-closed gate: throws `AiError` with code `ai-disabled` when
 * AI is off, when the provider kind is not allowed, or when the
 * purpose is not allowed. The error message names the reason so
 * the caller can report it honestly instead of silently skipping
 * the AI step.
 */
export function assertAiAllowed(
    enablement: AiEnablementConfig,
    providerKind: AiProviderKind,
    purpose: string,
): void {
    if (!enablement.enabled) {
        throw new AiError(
            'ai-disabled',
            'AI assistance is disabled: the operator has not enabled it. Enable it explicitly (with provider and purpose allow-lists) before any model call.',
        );
    }
    if (!enablement.allowedProviders.includes(providerKind)) {
        throw new AiError(
            'ai-disabled',
            `AI provider kind '${providerKind}' is not in the operator's allowed list (${enablement.allowedProviders.join(', ') || 'none'}).`,
            providerKind,
        );
    }
    if (!enablement.allowedPurposes.includes(purpose)) {
        throw new AiError(
            'ai-disabled',
            `AI purpose '${purpose}' is not in the operator's allowed list (${enablement.allowedPurposes.join(', ') || 'none'}).`,
        );
    }
}
