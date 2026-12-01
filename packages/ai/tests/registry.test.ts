import { describe, expect, it } from 'vitest';

import { createModelRegistry, LOCAL_STUB_CAPABILITY } from '../src/registry.js';

describe('model registry', () => {
    it('ships with only the local stub and no invented vendor metadata', () => {
        const registry = createModelRegistry();
        expect(registry.listModels()).toEqual([LOCAL_STUB_CAPABILITY]);
        expect(registry.getModel('claude-opus-4')).toBeUndefined();
        expect(registry.getPricing('pfo-local-stub')).toBeUndefined();
    });

    it('registers caller-supplied capabilities and pricing, and refuses pricing for unknown models', () => {
        const registry = createModelRegistry();
        registry.registerModel({
            modelId: 'llama3.2',
            providerKind: 'ollama',
            contextWindowTokens: 131072,
            maxOutputTokens: 4096,
            supportsTools: false,
            supportsVision: false,
            supportsJsonMode: true,
        });
        expect(registry.listModels('ollama')).toHaveLength(1);
        expect(() => { registry.registerPricing({
                modelId: 'not-registered',
                inputPerMillionTokens: 100,
                outputPerMillionTokens: 200,
                currency: 'USD',
                source: 'https://vendor.example.test/pricing',
                asOf: '2026-12-01T00:00:00Z',
            }); },
        ).toThrow('unknown model');
        registry.registerPricing({
            modelId: 'llama3.2',
            inputPerMillionTokens: 0,
            outputPerMillionTokens: 0,
            currency: 'INR',
            source: 'Local Ollama server: no per-token charge.',
            asOf: '2026-12-01T00:00:00Z',
        });
        expect(registry.getPricing('llama3.2')?.currency).toBe('INR');
    });

    it('rejects invalid capabilities and pricing', () => {
        const registry = createModelRegistry();
        expect(() => { registry.registerModel({
                modelId: 'x',
                providerKind: 'ollama',
                contextWindowTokens: -1,
                maxOutputTokens: 10,
                supportsTools: false,
                supportsVision: false,
                supportsJsonMode: false,
            }); },
        ).toThrow('non-negative');
        expect(() => { registry.registerPricing({
                modelId: 'pfo-local-stub',
                inputPerMillionTokens: 10,
                outputPerMillionTokens: 10,
                currency: 'USD',
                source: '',
                asOf: '2026-12-01T00:00:00Z',
            }); },
        ).toThrow('source');
    });
});
