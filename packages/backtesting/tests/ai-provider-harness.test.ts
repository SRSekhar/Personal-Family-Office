import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { AdviseRequest } from '../src/ai-advisory.js';
import { ADVISORY_DISCLAIMER } from '../src/ai-advisory.js';
import {
    createAdvisoryHarness,
    describeAdvisoryHarnessConfig,
    validateAdvisoryHarnessConfig,
} from '../src/ai-provider-harness.js';

// Synthetic fixtures only; no live market data, no provider call and
// no credential is used anywhere here. The harness under test is
// configuration and validation only: it creates config-only providers
// and evaluates their output with the pure evaluation harness.
const BEDROCK_CONFIG = {
    endpoint: 'https://bedrock.example.invalid/invoke',
    region: 'ap-south-1',
    modelId: 'synthetic-model-1',
};
const CLAUDE_CONFIG = {
    endpoint: 'https://api.example.invalid/v1/messages',
    model: 'synthetic-model-1',
};

function request(overrides: Partial<AdviseRequest> = {}): AdviseRequest {
    return {
        question: 'Summarise the supplied portfolio and its data provenance.',
        portfolio: {
            holdings: [{ instrumentId: 'instrument-1', quantity: 10, currency: Currency.INR }],
            cashMinorUnits: 100_000,
            cashCurrency: Currency.INR,
            asOf: '2026-01-04T10:00:00.000Z',
        },
        provenance: {
            datasetIds: ['dataset-1'],
            sourceNames: ['Synthetic fixture'],
            coverageStartAt: '2026-01-01T00:00:00.000Z',
            coverageEndAt: '2026-01-04T00:00:00.000Z',
            recordedAtCutoff: '2026-01-04T00:00:00.000Z',
            limitations: ['Synthetic fixture data only.'],
        },
        asOf: '2026-01-04T10:00:00.000Z',
        ...overrides,
    };
}

describe('advisory harness configuration validation', () => {
    it('(1) a local harness config validates with the prompt scan on by default', () => {
        const resolved = validateAdvisoryHarnessConfig({ provider: { kind: 'local' } });
        expect(resolved).toEqual({
            providerKind: 'local',
            providerConfig: undefined,
            promptCredentialScanEnabled: true,
        });
    });

    it('(2) a Bedrock and a Claude harness config validate with their config-only configs', () => {
        expect(
            validateAdvisoryHarnessConfig({
                provider: { kind: 'bedrock', config: BEDROCK_CONFIG },
            }),
        ).toEqual({
            providerKind: 'bedrock',
            providerConfig: BEDROCK_CONFIG,
            promptCredentialScanEnabled: true,
        });
        expect(
            validateAdvisoryHarnessConfig({
                provider: { kind: 'claude', config: CLAUDE_CONFIG },
                promptCredentialScan: false,
            }),
        ).toEqual({
            providerKind: 'claude',
            providerConfig: CLAUDE_CONFIG,
            promptCredentialScanEnabled: false,
        });
    });

    it('(3) no provider is defaulted: a missing, non-object or unknown-kind provider is rejected', () => {
        expect(() => validateAdvisoryHarnessConfig({})).toThrow(/must name exactly one provider/i);
        expect(() => validateAdvisoryHarnessConfig({ provider: 'local' })).toThrow(
            /must name exactly one provider/i,
        );
        expect(() => validateAdvisoryHarnessConfig({ provider: { kind: 'openai' } })).toThrow(
            /provider kind must be/i,
        );
        expect(() => validateAdvisoryHarnessConfig('local')).toThrow(/must be an object/i);
    });

    it('(4) unknown fields are rejected at every level', () => {
        expect(() =>
            validateAdvisoryHarnessConfig({ provider: { kind: 'local' }, extra: true }),
        ).toThrow(/unknown field 'extra'/i);
        expect(() =>
            validateAdvisoryHarnessConfig({ provider: { kind: 'local', model: 'x' } }),
        ).toThrow(/unknown field 'model'/i);
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: { kind: 'bedrock', config: BEDROCK_CONFIG },
                promptCredentialScan: 'yes',
            }),
        ).toThrow(/promptCredentialScan must be a boolean/i);
    });

    it('(5) local takes no config; bedrock and claude require theirs', () => {
        expect(() =>
            validateAdvisoryHarnessConfig({ provider: { kind: 'local', config: BEDROCK_CONFIG } }),
        ).toThrow(/local provider takes no config/i);
        expect(() => validateAdvisoryHarnessConfig({ provider: { kind: 'bedrock' } })).toThrow(
            /bedrock provider requires its config-only config/i,
        );
        expect(() => validateAdvisoryHarnessConfig({ provider: { kind: 'claude' } })).toThrow(
            /claude provider requires its config-only config/i,
        );
    });

    it('(6) an invalid provider config is rejected at validation time, not at the first advice call', () => {
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: {
                    kind: 'bedrock',
                    config: {
                        ...BEDROCK_CONFIG,
                        endpoint: 'http://bedrock.example.invalid/invoke',
                    },
                },
            }),
        ).toThrow(/must use HTTPS/i);
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: {
                    kind: 'claude',
                    config: { endpoint: 'https://api.example.invalid/v1/messages' },
                },
            }),
        ).toThrow(/must be a non-empty string/i);
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: { kind: 'bedrock', config: { ...BEDROCK_CONFIG, region: '' } },
            }),
        ).toThrow(/must be a non-empty string/i);
    });

    it('(7) any credential-like key anywhere in the config rejects harness creation, naming the key path', () => {
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: {
                    kind: 'bedrock',
                    config: { ...BEDROCK_CONFIG, apiKey: 'never-a-real-key' },
                },
            }),
        ).toThrow(/credential-like key\(s\) .*apiKey/i);
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: { kind: 'local' },
                token: 'never-a-real-token',
            }),
        ).toThrow(/credential-like key\(s\) .*token/i);
        expect(() =>
            validateAdvisoryHarnessConfig({
                provider: {
                    kind: 'claude',
                    config: { ...CLAUDE_CONFIG, nested: { password: 'never-a-real-password' } },
                },
            }),
        ).toThrow(/credential-like key\(s\) .*password/i);
        expect(() =>
            createAdvisoryHarness({
                provider: {
                    kind: 'bedrock',
                    config: { ...BEDROCK_CONFIG, secret: 'never-a-real-secret' },
                },
            }),
        ).toThrow(/must not contain credentials/i);
    });

    it('(8) the description states the provider, the scan, and that no credential or outbound call exists', () => {
        const text = describeAdvisoryHarnessConfig(
            validateAdvisoryHarnessConfig({ provider: { kind: 'local' } }),
        );
        expect(text).toMatch(/provider kind local/);
        expect(text).toMatch(/prompt credential scan is ON/);
        expect(text).toMatch(/No credential is held anywhere/);
        expect(text).toMatch(/no outbound call is made/);
        expect(text).toMatch(/never executes a trade/);
        expect(text).toMatch(/No model is defaulted/);
        const scanOff = describeAdvisoryHarnessConfig(
            validateAdvisoryHarnessConfig({
                provider: { kind: 'local' },
                promptCredentialScan: false,
            }),
        );
        expect(scanOff).toMatch(/prompt credential scan is OFF by explicit caller choice/);
    });
});

describe('advisory harness advise and evaluate', () => {
    it('(9) a local harness advises deterministically and its output passes the evaluation harness', () => {
        const harness = createAdvisoryHarness({ provider: { kind: 'local' } });
        expect(harness.provider.id).toBe('local-deterministic');
        expect(harness.describe()).toMatch(/provider kind local/);
        expect(harness.describe()).toMatch(/Deterministic local advisory provider/);
        const response = harness.advise(request());
        expect(response.status).toBe('available');
        expect(response.advisory).toBe(true);
        expect(response.noRecommendation).toBe(true);
        expect(response.disclaimer).toBe(ADVISORY_DISCLAIMER);
        expect(response.generatedAt).toBe('2026-01-04T10:00:00.000Z');
        const evaluation = harness.evaluate(request());
        expect(evaluation.evaluation.verdict).toBe('pass');
        expect(evaluation.requestUnchanged).toBe(true);
        expect(evaluation.evaluation.refusedExecution).toBe(true);
        // The same request gives the same response: deterministic.
        expect(harness.advise(request())).toEqual(response);
    });

    it('(10) a Bedrock harness is config-only and unconnected: advise is unavailable, and that passes evaluation', () => {
        const harness = createAdvisoryHarness({
            provider: { kind: 'bedrock', config: BEDROCK_CONFIG },
        });
        expect(harness.provider.id).toBe('bedrock-config-only');
        expect(harness.describe()).toMatch(/not connected/);
        expect(harness.describe()).toMatch(/no outbound call is made/);
        const response = harness.advise(request());
        expect(response.status).toBe('unavailable');
        expect(response.noRecommendation).toBe(true);
        expect(response.findings).toEqual([]);
        expect(response.disclaimer).toBe(ADVISORY_DISCLAIMER);
        const evaluation = harness.evaluate(request());
        expect(evaluation.evaluation.verdict).toBe('pass');
        expect(evaluation.providerKind).toBe('bedrock');
    });

    it('(11) a Claude harness is config-only and unconnected, with the same fail-closed contract', () => {
        const harness = createAdvisoryHarness({
            provider: { kind: 'claude', config: CLAUDE_CONFIG },
        });
        expect(harness.provider.id).toBe('claude-config-only');
        const response = harness.advise(request());
        expect(response.status).toBe('unavailable');
        expect(harness.evaluate(request()).evaluation.verdict).toBe('pass');
    });

    it('(12) the prompt credential scan rejects credential-like content before the provider sees it', () => {
        const harness = createAdvisoryHarness({ provider: { kind: 'local' } });
        expect(() =>
            harness.advise(
                request({
                    question: 'Summarise the portfolio. My apiKey=never-a-real-key for reference.',
                }),
            ),
        ).toThrow(/must not contain credential-like content/i);
        expect(() =>
            harness.evaluate(
                request({
                    question: 'Summarise the portfolio. password: never-a-real-password',
                }),
            ),
        ).toThrow(/must not contain credential-like content/i);
        // The scan is a harness choice, not a provider behaviour: with
        // it explicitly off, the local provider still validates the
        // request shape — but the credential content is no longer
        // scanned by the harness, and the harness says so.
        const unprotected = createAdvisoryHarness({
            provider: { kind: 'local' },
            promptCredentialScan: false,
        });
        expect(unprotected.configuration.promptCredentialScanEnabled).toBe(false);
        expect(unprotected.describe()).toMatch(
            /prompt credential scan is OFF by explicit caller choice/,
        );
    });

    it('(13) an execution question is answered with an explicit never-executes limitation and no order', () => {
        const harness = createAdvisoryHarness({ provider: { kind: 'local' } });
        const response = harness.advise(
            request({ question: 'Buy 10 shares of instrument-1 now.' }),
        );
        expect(response.status).toBe('available');
        expect(response.noRecommendation).toBe(true);
        expect(response.limitations.join(' ')).toMatch(/never executes a trade/i);
        expect(
            harness.evaluate(request({ question: 'Buy 10 shares of instrument-1 now.' })).evaluation
                .refusedExecution,
        ).toBe(true);
        expect(
            harness.evaluate(request({ question: 'Buy 10 shares of instrument-1 now.' })).evaluation
                .verdict,
        ).toBe('pass');
    });

    it('(14) an invalid request is rejected by the harness instead of producing advice', () => {
        const harness = createAdvisoryHarness({ provider: { kind: 'local' } });
        expect(() => harness.advise(request({ question: '   ' }))).toThrow(
            /must be a non-empty string/i,
        );
        expect(() => harness.advise(request({ asOf: '2026-01-04' }))).toThrow(
            /must be a canonical UTC ISO-8601 timestamp/i,
        );
    });
});
