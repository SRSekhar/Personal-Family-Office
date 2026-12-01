import type { AiModelCapability, AiPricing, AiProviderKind } from './contracts.js';
import { AiError } from './contracts.js';

/**
 * Caller-populated model registry.
 *
 * Capability metadata and prices are never invented here. The only
 * built-in entry is the local deterministic stub (`pfo-local-stub`),
 * whose capabilities are facts about this package's own code. Every
 * real model — Bedrock, Claude, Ollama, hosted — must be registered
 * by its caller with metadata and pricing the caller has verified
 * against the vendor's own documentation, including the price
 * source and date. A model with no registered pricing has unknown
 * cost: usage records report `costKnown: false` rather than an
 * estimate, and no cost figure is ever shown for it.
 */

export const LOCAL_STUB_CAPABILITY: AiModelCapability = {
    modelId: 'pfo-local-stub',
    providerKind: 'local',
    contextWindowTokens: 0,
    maxOutputTokens: 0,
    supportsTools: false,
    supportsVision: false,
    supportsJsonMode: false,
    notes: 'Deterministic local stub: performs no model call and generates no tokens.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateCapability(capability: unknown): asserts capability is AiModelCapability {
    if (!isRecord(capability)) {
        throw new AiError('invalid-config', 'Model capability must be an object.');
    }
    if (typeof capability['modelId'] !== 'string' || capability['modelId'].trim().length === 0) {
        throw new AiError('invalid-config', 'Model capability modelId must be a non-empty string.');
    }
    const entry = capability as unknown as AiModelCapability;
    if (
        !Number.isInteger(entry.contextWindowTokens) ||
        entry.contextWindowTokens < 0 ||
        !Number.isInteger(entry.maxOutputTokens) ||
        entry.maxOutputTokens < 0
    ) {
        throw new AiError(
            'invalid-config',
            'Model capability token limits must be non-negative integers.',
        );
    }
    for (const flag of ['supportsTools', 'supportsVision', 'supportsJsonMode'] as const) {
        if (typeof entry[flag] !== 'boolean') {
            throw new AiError('invalid-config', `Model capability ${flag} must be a boolean.`);
        }
    }
}

function validatePricing(pricing: unknown): asserts pricing is AiPricing {
    if (!isRecord(pricing)) {
        throw new AiError('invalid-config', 'Model pricing must be an object.');
    }
    if (typeof pricing['modelId'] !== 'string' || pricing['modelId'].trim().length === 0) {
        throw new AiError('invalid-config', 'Model pricing modelId must be a non-empty string.');
    }
    const entry = pricing as unknown as AiPricing;
    if (
        !Number.isInteger(entry.inputPerMillionTokens) ||
        entry.inputPerMillionTokens < 0 ||
        !Number.isInteger(entry.outputPerMillionTokens) ||
        entry.outputPerMillionTokens < 0
    ) {
        throw new AiError(
            'invalid-config',
            'Model pricing rates must be non-negative integer minor units per million tokens.',
        );
    }
    if (typeof entry.currency !== 'string' || entry.currency.trim().length === 0) {
        throw new AiError(
            'invalid-config',
            'Model pricing currency must be a non-empty currency code.',
        );
    }
    if (typeof entry.source !== 'string' || entry.source.trim().length === 0) {
        throw new AiError(
            'invalid-config',
            'Model pricing source must name where the price was verified (vendor documentation URL or name).',
        );
    }
    if (Number.isNaN(Date.parse(entry.asOf))) {
        throw new AiError('invalid-config', 'Model pricing asOf must be an ISO timestamp.');
    }
}

export interface AiModelRegistry {
    registerModel(capability: AiModelCapability): void;
    getModel(modelId: string): AiModelCapability | undefined;
    listModels(providerKind?: AiProviderKind): readonly AiModelCapability[];
    registerPricing(pricing: AiPricing): void;
    getPricing(modelId: string): AiPricing | undefined;
    describe(): string;
}

export function createModelRegistry(): AiModelRegistry {
    const models = new Map<string, AiModelCapability>([
        [LOCAL_STUB_CAPABILITY.modelId, LOCAL_STUB_CAPABILITY],
    ]);
    const pricing = new Map<string, AiPricing>();
    return {
        registerModel(capability: AiModelCapability): void {
            validateCapability(capability);
            models.set(capability.modelId, { ...capability });
        },
        getModel(modelId: string): AiModelCapability | undefined {
            const found = models.get(modelId);
            return found === undefined ? undefined : { ...found };
        },
        listModels(providerKind?: AiProviderKind): readonly AiModelCapability[] {
            return [...models.values()]
                .filter(
                    (entry) => providerKind === undefined || entry.providerKind === providerKind,
                )
                .map((entry) => ({ ...entry }));
        },
        registerPricing(entry: AiPricing): void {
            validatePricing(entry);
            if (!models.has(entry.modelId)) {
                throw new AiError(
                    'invalid-config',
                    `Cannot register pricing for unknown model '${entry.modelId}': register the model capability first.`,
                );
            }
            pricing.set(entry.modelId, { ...entry });
        },
        getPricing(modelId: string): AiPricing | undefined {
            const found = pricing.get(modelId);
            return found === undefined ? undefined : { ...found };
        },
        describe(): string {
            const names = [...models.values()]
                .map((entry) => `${entry.modelId} (${entry.providerKind})`)
                .join(', ');
            const priced = [...pricing.keys()].join(', ') || 'none';
            return `Model registry: ${String(models.size)} model(s) registered (${names}). Caller-supplied pricing registered for: ${priced}. Models without registered pricing have unknown cost.`;
        },
    };
}
