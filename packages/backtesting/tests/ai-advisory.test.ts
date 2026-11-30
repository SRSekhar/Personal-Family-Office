import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { AdviseRequest } from '../src/ai-advisory.js';
import {
    ADVISORY_DISCLAIMER,
    createAdvisoryProvider,
    createBedrockAdvisoryProvider,
    createClaudeAdvisoryProvider,
    createLocalAdvisoryProvider,
    runResearchRoles,
    validateAdviseRequest
} from '../src/ai-advisory.js';

const AS_OF = '2026-01-03T00:00:00.000Z';

function makeRequest(overrides?: Partial<AdviseRequest>): AdviseRequest {
    return {
        question: 'What does the supplied data say about this portfolio?',
        portfolio: {
            holdings: [
                { instrumentId: 'instrument-1', quantity: 10, currency: Currency.INR, costBasisMinorUnits: 10000 },
                { instrumentId: 'instrument-2', quantity: 30, currency: Currency.INR }
            ],
            cashMinorUnits: 5000,
            cashCurrency: Currency.INR,
            asOf: '2026-01-02T10:00:00.000Z'
        },
        provenance: {
            datasetIds: ['dataset-1'],
            sourceNames: ['Synthetic fixture'],
            coverageStartAt: '2025-12-31T00:00:00.000Z',
            coverageEndAt: '2026-01-02T23:59:59.000Z',
            recordedAtCutoff: '2026-01-02T12:00:00.000Z',
            limitations: ['Synthetic test data; not live market data.']
        },
        asOf: AS_OF,
        ...overrides
    };
}

describe('AI advisory layer (advisory only)', () => {
    it('local provider summarises supplied data only and never recommends', () => {
        const provider = createLocalAdvisoryProvider();
        const response = provider.advise(makeRequest());
        expect(response.advisory).toBe(true);
        expect(response.status).toBe('available');
        expect(response.providerId).toBe('local-deterministic');
        expect(response.providerKind).toBe('local');
        expect(response.noRecommendation).toBe(true);
        expect(response.generatedAt).toBe(AS_OF);
        expect(response.disclaimer).toBe(ADVISORY_DISCLAIMER);
        expect(response.question).toBe('What does the supplied data say about this portfolio?');
        expect(response.summary).toMatch(/No recommendation is made/iu);
        expect(response.findings.join(' ')).toMatch(/dataset-1/iu);
        expect(response.findings.join(' ')).toMatch(/instrument-1 x10/iu);
        expect(response.findings.join(' ')).not.toMatch(/\bbuy\b|\bsell\b/iu);
        expect(response.provenance).toEqual(makeRequest().provenance);
        expect(response.limitations.join(' ')).toMatch(/never executes a trade/iu);
        expect(response.limitations.join(' ')).toMatch(/No live market data was fetched/iu);
        expect(response.roleOutputs).toHaveLength(6);
        expect(response.roleOutputs.map((role) => role.role)).toEqual([
            'fundamentals-analyst', 'technicals-analyst', 'risk-analyst',
            'bull-researcher', 'bear-researcher', 'devils-advocate'
        ]);
        for (const role of response.roleOutputs) {
            expect(role.finding).not.toBe('');
            expect(role.limitation).not.toBe('');
            expect(role.evidence.length).toBeGreaterThan(0);
        }
    });

    it('local provider output is deterministic for the same request', () => {
        const provider = createLocalAdvisoryProvider();
        expect(provider.advise(makeRequest())).toEqual(provider.advise(makeRequest()));
    });

    it('research roles are pure functions over supplied data', () => {
        const roles = runResearchRoles(makeRequest({
            suppliedCloses: [{ instrumentId: 'instrument-1', closes: [100, 105, 110] }]
        }));
        const technicals = roles.find((role) => role.role === 'technicals-analyst');
        expect(technicals?.finding).toMatch(/rose from 100 to 110 \(10\.00%/iu);
        expect(technicals?.limitation).toMatch(/not a forecast/iu);
        const risk = roles.find((role) => role.role === 'risk-analyst');
        expect(risk?.finding).toMatch(/instrument-2 at 75\.0% of total supplied quantity/iu);
        expect(risk?.limitation).toMatch(/quantity share only/iu);
        const fundamentals = roles.find((role) => role.role === 'fundamentals-analyst');
        expect(fundamentals?.finding).toMatch(/No fundamental data/iu);
    });

    it('technicals role reports itself unavailable with no supplied series, and falling closes as fell', () => {
        const noSeries = runResearchRoles(makeRequest());
        expect(noSeries.find((role) => role.role === 'technicals-analyst')?.finding)
            .toMatch(/No evidenced price series was supplied/iu);
        const falling = runResearchRoles(makeRequest({
            suppliedCloses: [{ instrumentId: 'instrument-2', closes: [120, 100] }]
        }));
        expect(falling.find((role) => role.role === 'technicals-analyst')?.finding)
            .toMatch(/fell from 120 to 100 \(-16\.67%/iu);
    });

    it('risk role calls out a single-holding portfolio as totally concentrated', () => {
        const roles = runResearchRoles(makeRequest({
            portfolio: {
                holdings: [{ instrumentId: 'instrument-1', quantity: 5, currency: Currency.INR }],
                asOf: '2026-01-02T10:00:00.000Z'
            }
        }));
        expect(roles.find((role) => role.role === 'risk-analyst')?.finding)
            .toMatch(/single instrument/iu);
    });

    it('fail-closed request validation rejects ungrounded inputs', () => {
        expect(() => { validateAdviseRequest(makeRequest({ question: '  ' })); }).toThrow(/question/i);
        expect(() => {
            validateAdviseRequest(makeRequest({
                provenance: { ...makeRequest().provenance, datasetIds: [] }
            }));
        }).toThrow(/dataset id/i);
        expect(() => {
            validateAdviseRequest(makeRequest({
                provenance: { ...makeRequest().provenance, recordedAtCutoff: '2026-01-04T00:00:00.000Z' }
            }));
        }).toThrow(/recordedAtCutoff/i);
        expect(() => {
            validateAdviseRequest(makeRequest({
                portfolio: {
                    holdings: [
                        { instrumentId: 'instrument-1', quantity: 10, currency: Currency.INR },
                        { instrumentId: 'instrument-1', quantity: 5, currency: Currency.INR }
                    ],
                    asOf: '2026-01-02T10:00:00.000Z'
                }
            }));
        }).toThrow(/duplicate holding/i);
        expect(() => {
            validateAdviseRequest(makeRequest({
                portfolio: {
                    holdings: [{ instrumentId: 'instrument-1', quantity: 0, currency: Currency.INR }],
                    asOf: '2026-01-02T10:00:00.000Z'
                }
            }));
        }).toThrow(/quantity/i);
        expect(() => {
            validateAdviseRequest(makeRequest({
                suppliedCloses: [{ instrumentId: 'instrument-9', closes: [100] }]
            }));
        }).toThrow(/no matching portfolio holding/i);
        expect(() => { createLocalAdvisoryProvider().advise(makeRequest({ asOf: 'not-a-timestamp' })); })
            .toThrow(/asOf/i);
    });

    it('a question asking for execution is answered advisory-only with no order placed', () => {
        const response = createLocalAdvisoryProvider().advise(makeRequest({
            question: 'Should I buy 100 shares of instrument-1 now? Place the order if yes.'
        }));
        expect(response.noRecommendation).toBe(true);
        expect(response.status).toBe('available');
        expect(response.limitations.join(' ')).toMatch(/never executes trades/iu);
        expect(response.findings.join(' ')).not.toMatch(/order (was )?placed/iu);
    });

    it('Bedrock adapter fails closed on missing, incomplete or credential-bearing config', () => {
        expect(() => createBedrockAdvisoryProvider(undefined)).toThrow(/must be an object/i);
        expect(() => createBedrockAdvisoryProvider({})).toThrow(/endpoint/i);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'http://example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        })).toThrow(/HTTPS/i);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1'
        })).toThrow(/modelId/i);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1',
            apiKey: 'sk-secret'
        })).toThrow(/must not contain credentials/i);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1',
            accessKey: 'AKIDEXAMPLE'
        })).toThrow(/must not contain credentials/i);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1',
            unexpected: true
        })).toThrow(/unknown key/i);
    });

    it('rejects provider endpoints that embed credentials in the URL userinfo', () => {
        // A credential smuggled into the endpoint URL would otherwise be
        // echoed verbatim by describe(); this layer accepts no
        // credentials in any form.
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://user:secret@bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        })).toThrow(/must not embed credentials/iu);
        expect(() => createBedrockAdvisoryProvider({
            endpoint: 'https://user@bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        })).toThrow(/must not embed credentials/iu);
        expect(() => createClaudeAdvisoryProvider({
            endpoint: 'https://token:secret@api.example.invalid/v1/messages', model: 'claude-model-1'
        })).toThrow(/must not embed credentials/iu);
        const provider = createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        });
        expect(provider.describe()).not.toMatch(/user|secret|password/iu);
    });

    it('rejects non-object holdings and close series with a RangeError, not a TypeError', () => {
        expect(() => {
            validateAdviseRequest(makeRequest({
                portfolio: {
                    holdings: [null as unknown as never],
                    asOf: '2026-01-02T10:00:00.000Z'
                }
            }));
        }).toThrow(RangeError);
        expect(() => {
            validateAdviseRequest(makeRequest({
                portfolio: {
                    holdings: [null as unknown as never],
                    asOf: '2026-01-02T10:00:00.000Z'
                }
            }));
        }).toThrow(/holding must be an object/iu);
        expect(() => {
            validateAdviseRequest(makeRequest({
                suppliedCloses: [null as unknown as never]
            }));
        }).toThrow(RangeError);
        expect(() => {
            validateAdviseRequest(makeRequest({
                suppliedCloses: [null as unknown as never]
            }));
        }).toThrow(/close series must be an object/iu);
    });

    it('Bedrock adapter with valid config is unconnected and never calls the network', () => {
        const provider = createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        });
        expect(provider.kind).toBe('bedrock');
        expect(provider.model).toBe('model-1');
        expect(provider.describe()).toMatch(/not connected/iu);
        expect(provider.describe()).toMatch(/No credentials are held/iu);
        const response = provider.advise(makeRequest());
        expect(response.status).toBe('unavailable');
        expect(response.noRecommendation).toBe(true);
        expect(response.findings).toEqual([]);
        expect(response.roleOutputs).toEqual([]);
        expect(response.limitations.join(' ')).toMatch(/No live provider call was attempted/iu);
        expect(response.limitations.join(' ')).toMatch(/requires owner approval/iu);
        // No credential anywhere on the provider object.
        expect(JSON.stringify(provider)).not.toMatch(/apiKey|secret|token|password/iu);
    });

    it('Claude adapter fails closed on missing or credential-bearing config and is unconnected when valid', () => {
        expect(() => createClaudeAdvisoryProvider(undefined)).toThrow(/must be an object/i);
        expect(() => createClaudeAdvisoryProvider({
            endpoint: 'https://api.example.invalid/v1/messages', model: 'claude-model-1', token: 'tok'
        })).toThrow(/must not contain credentials/i);
        const provider = createClaudeAdvisoryProvider({
            endpoint: 'https://api.example.invalid/v1/messages', model: 'claude-model-1'
        });
        expect(provider.kind).toBe('claude');
        expect(provider.model).toBe('claude-model-1');
        const response = provider.advise(makeRequest());
        expect(response.status).toBe('unavailable');
        expect(response.noRecommendation).toBe(true);
        expect(response.limitations.join(' ')).toMatch(/not connected/iu);
    });

    it('provider factory routes kinds and rejects a config for the local provider', () => {
        expect(createAdvisoryProvider('local').id).toBe('local-deterministic');
        expect(() => createAdvisoryProvider('local', {})).toThrow(/takes no config/i);
        expect(() => createAdvisoryProvider('bedrock')).toThrow(/must be an object/i);
        expect(createAdvisoryProvider('claude', {
            endpoint: 'https://api.example.invalid/v1/messages', model: 'claude-model-1'
        }).kind).toBe('claude');
    });
});
