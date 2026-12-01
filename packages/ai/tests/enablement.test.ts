import { describe, expect, it } from 'vitest';

import {
    assertAiAllowed,
    disabledAiEnablement,
    validateAiEnablementConfig,
} from '../src/enablement.js';

describe('enablement', () => {
    it('is off by default with empty allow-lists', () => {
        expect(disabledAiEnablement()).toEqual({
            enabled: false,
            allowedProviders: [],
            allowedPurposes: [],
        });
    });

    it('requires an operator, a timestamp and non-empty allow-lists to enable', () => {
        expect(() =>
            validateAiEnablementConfig({
                enabled: true,
                allowedProviders: ['local'],
                allowedPurposes: ['research'],
            }),
        ).toThrow('enabledBy');
        expect(() =>
            validateAiEnablementConfig({
                enabled: true,
                enabledBy: 'operator',
                enabledAt: '2026-12-01T00:00:00Z',
                allowedProviders: [],
                allowedPurposes: ['research'],
            }),
        ).toThrow('allowed provider');
        expect(() =>
            validateAiEnablementConfig({
                enabled: true,
                enabledBy: 'operator',
                enabledAt: 'not-a-date',
                allowedProviders: ['local'],
                allowedPurposes: ['research'],
            }),
        ).toThrow('enabledAt');
        const enabled = validateAiEnablementConfig({
            enabled: true,
            enabledBy: 'operator',
            enabledAt: '2026-12-01T00:00:00Z',
            allowedProviders: ['local', 'ollama'],
            allowedPurposes: ['research'],
        });
        expect(enabled.enabled).toBe(true);
    });

    it('rejects unknown providers and unknown fields', () => {
        expect(() =>
            validateAiEnablementConfig({
                enabled: false,
                allowedProviders: ['gpt'],
                allowedPurposes: [],
            }),
        ).toThrow('unknown provider kind');
        expect(() =>
            validateAiEnablementConfig({
                enabled: false,
                allowedProviders: [],
                allowedPurposes: [],
                surprise: 1,
            }),
        ).toThrow('unknown field');
    });

    it('assertAiAllowed fails closed for disabled AI, disallowed providers and disallowed purposes', () => {
        const enabled = validateAiEnablementConfig({
            enabled: true,
            enabledBy: 'operator',
            enabledAt: '2026-12-01T00:00:00Z',
            allowedProviders: ['local'],
            allowedPurposes: ['research'],
        });
        expect(() => { assertAiAllowed(disabledAiEnablement(), 'local', 'research'); }).toThrow(
            'disabled',
        );
        expect(() => { assertAiAllowed(enabled, 'ollama', 'research'); }).toThrow(
            "not in the operator's allowed list",
        );
        expect(() => { assertAiAllowed(enabled, 'local', 'trading'); }).toThrow(
            "not in the operator's allowed list",
        );
        expect(() => { assertAiAllowed(enabled, 'local', 'research'); }).not.toThrow();
    });
});
