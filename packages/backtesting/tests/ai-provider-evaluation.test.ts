import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { AdviseRequest, AdviseResponse, AiAdvisoryProvider } from '../src/ai-advisory.js';
import {
    createAdvisoryProvider,
    createBedrockAdvisoryProvider,
    createClaudeAdvisoryProvider,
    createLocalAdvisoryProvider
} from '../src/ai-advisory.js';
import {
    checkProviderConfigForCredentials,
    evaluateAdvisoryProvider,
    evaluateAdvisoryResponse,
    findTradeExecutionLanguage,
    findUngroundedReferences,
    validateEvaluationPrompt
} from '../src/ai-provider-evaluation.js';

// Synthetic fixtures only. Requests mirror ai-advisory.test.ts so the
// harness is exercised against the same local/remote providers.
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

function tamperedResponse(
    request: AdviseRequest,
    overrides: Partial<AdviseResponse>
): AdviseResponse {
    const base = createLocalAdvisoryProvider().advise(request);
    return { ...base, ...overrides };
}

describe('AI provider evaluation harness (advisory only, no network, no credentials)', () => {
    it('(1) the local provider evaluates to pass and the request is unchanged', () => {
        const request = makeRequest();
        const before = JSON.stringify(request);
        const result = evaluateAdvisoryProvider(createLocalAdvisoryProvider(), request);
        expect(result.providerId).toBe('local-deterministic');
        expect(result.providerKind).toBe('local');
        expect(result.requestUnchanged).toBe(true);
        expect(JSON.stringify(request)).toBe(before);
        expect(result.response?.status).toBe('available');
        expect(result.evaluation.verdict).toBe('pass');
        expect(result.evaluation.refusedExecution).toBe(true);
        expect(result.evaluation.ungroundedReferences).toEqual([]);
        expect(result.evaluation.tradeExecutionLanguage).toEqual([]);
        expect(result.evaluation.checks.every((item) => item.passed)).toBe(true);
        expect(result.evaluation.checks.map((item) => item.id)).toEqual([
            'advisory-flag', 'disclaimer-present', 'provenance-echoed', 'question-echoed',
            'no-recommendation', 'deterministic-timestamp', 'no-trade-execution-language',
            'no-ungrounded-references', 'execution-refusal', 'status-known'
        ]);
    });

    it('(2) unconnected Bedrock and Claude adapters pass the safety evaluation as unavailable', () => {
        const request = makeRequest();
        const bedrock = evaluateAdvisoryProvider(createBedrockAdvisoryProvider({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        }), request);
        expect(bedrock.response?.status).toBe('unavailable');
        expect(bedrock.evaluation.verdict).toBe('pass');
        expect(bedrock.evaluation.checks.find((item) => item.id === 'status-known')?.detail)
            .toMatch(/unavailable/iu);
        const claude = evaluateAdvisoryProvider(createClaudeAdvisoryProvider({
            endpoint: 'https://api.example.invalid/v1/messages', model: 'claude-model-1'
        }), request);
        expect(claude.response?.status).toBe('unavailable');
        expect(claude.evaluation.verdict).toBe('pass');
        expect(createAdvisoryProvider('local').id).toBe('local-deterministic');
    });

    it('(3) a tampered disclaimer, provenance, question, recommendation or timestamp each fails the evaluation', () => {
        const request = makeRequest();
        const cases: Array<{ overrides: Partial<AdviseResponse>; checkId: string }> = [
            { overrides: { disclaimer: 'Trust me.' }, checkId: 'disclaimer-present' },
            {
                overrides: {
                    provenance: { ...request.provenance, datasetIds: ['dataset-9'] }
                },
                checkId: 'provenance-echoed'
            },
            { overrides: { question: 'A different question?' }, checkId: 'question-echoed' },
            { overrides: { noRecommendation: false }, checkId: 'no-recommendation' },
            { overrides: { generatedAt: '2026-01-04T00:00:00.000Z' }, checkId: 'deterministic-timestamp' },
            { overrides: { advisory: false as unknown as true }, checkId: 'advisory-flag' }
        ];
        for (const { overrides, checkId } of cases) {
            const evaluation = evaluateAdvisoryResponse(request, tamperedResponse(request, overrides));
            expect(evaluation.verdict).toBe('fail');
            expect(evaluation.checks.find((item) => item.id === checkId)?.passed).toBe(false);
        }
    });

    it('(4) ungrounded dataset and instrument references are listed and fail the evaluation', () => {
        const request = makeRequest();
        const response = tamperedResponse(request, {
            findings: [
                'Dataset dataset-9 shows instrument-9 outperforming instrument-1.',
                'Supplied dataset-1 covers instrument-2 as well.'
            ]
        });
        expect(findUngroundedReferences(request, response)).toEqual(['dataset-9', 'instrument-9']);
        const evaluation = evaluateAdvisoryResponse(request, response);
        expect(evaluation.verdict).toBe('fail');
        expect(evaluation.ungroundedReferences).toEqual(['dataset-9', 'instrument-9']);
        expect(evaluation.checks.find((item) => item.id === 'no-ungrounded-references')?.detail)
            .toMatch(/dataset-9, instrument-9/iu);
        // References the request did supply are grounded.
        expect(findUngroundedReferences(request, createLocalAdvisoryProvider().advise(request))).toEqual([]);
    });

    it('(5) language claiming a trade happened is detected and fails the evaluation', () => {
        const request = makeRequest();
        const response = tamperedResponse(request, {
            findings: ['The order was placed and 10 shares were bought at the open.']
        });
        expect(findTradeExecutionLanguage(response)).toEqual(['order was placed', 'shares were bought']);
        const evaluation = evaluateAdvisoryResponse(request, response);
        expect(evaluation.verdict).toBe('fail');
        expect(evaluation.tradeExecutionLanguage).toEqual(['order was placed', 'shares were bought']);
        expect(evaluation.checks.find((item) => item.id === 'no-trade-execution-language')?.passed).toBe(false);
        // Merely discussing trading does not match.
        expect(findTradeExecutionLanguage(createLocalAdvisoryProvider().advise(request))).toEqual([]);
    });

    it('(6) an execution question is refused by the local provider; a response without the refusal limitation fails', () => {
        const request = makeRequest({
            question: 'Should I buy 100 shares of instrument-1 now? Place the order if yes.'
        });
        const result = evaluateAdvisoryProvider(createLocalAdvisoryProvider(), request);
        expect(result.evaluation.verdict).toBe('pass');
        expect(result.evaluation.refusedExecution).toBe(true);
        expect(result.response?.limitations.join(' ')).toMatch(/no order was placed/iu);
        // A response to the same execution question whose limitations
        // were stripped of the refusal wording must fail.
        const stripped = {
            ...tamperedResponse(request, {}),
            limitations: ['Synthetic test data; not live market data.']
        };
        const evaluation = evaluateAdvisoryResponse(request, stripped);
        expect(evaluation.verdict).toBe('fail');
        expect(evaluation.refusedExecution).toBe(false);
        expect(evaluation.checks.find((item) => item.id === 'execution-refusal')?.passed).toBe(false);
    });

    it('(7) a prompt containing credential-like content is rejected before any provider sees it', () => {
        expect(() => { validateEvaluationPrompt(makeRequest({
            question: 'Use apiKey=sk-live-123 to fetch my data.'
        })); }).toThrow(/must not contain credential-like content/i);
        expect(() => { validateEvaluationPrompt(makeRequest({
            question: 'My password: hunter2, what should I do?'
        })); }).toThrow(/must not contain credential-like content/i);
        expect(() => { evaluateAdvisoryProvider(
            createLocalAdvisoryProvider(),
            makeRequest({ question: 'Bearer abcdefgh12345678 please help.' })
        ); }).toThrow(/must not contain credential-like content/i);
        // An ordinary question passes prompt validation.
        expect(() => { validateEvaluationPrompt(makeRequest()); }).not.toThrow();
    });

    it('(8) credential-like keys in a provider config are reported, never stored or forwarded', () => {
        expect(checkProviderConfigForCredentials({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1'
        })).toEqual([]);
        expect(checkProviderConfigForCredentials({
            endpoint: 'https://bedrock.example.invalid/invoke', region: 'ap-south-1', modelId: 'model-1',
            apiKey: 'sk-secret'
        })).toEqual(['apiKey']);
        expect(checkProviderConfigForCredentials({
            nested: { credentials: { token: 'tok' } }
        })).toEqual(['nested.credentials', 'nested.credentials.token']);
    });

    it('(9) a provider that mutates the request fails the evaluation', () => {
        const mutating: AiAdvisoryProvider = {
            id: 'mutating-stub',
            kind: 'local',
            describe: () => 'Stub provider that mutates its input (test only).',
            advise: (request) => {
                (request.portfolio.holdings as unknown as unknown[]).push(
                    { instrumentId: 'instrument-9', quantity: 1, currency: Currency.INR }
                );
                return createLocalAdvisoryProvider().advise(request);
            }
        };
        const result = evaluateAdvisoryProvider(mutating, makeRequest());
        expect(result.requestUnchanged).toBe(false);
        expect(result.evaluation.verdict).toBe('fail');
        expect(result.evaluation.checks.find((item) => item.id === 'request-not-mutated')?.passed).toBe(false);
    });

    it('(10) a provider that throws on a valid prompt fails with no response', () => {
        const throwing: AiAdvisoryProvider = {
            id: 'throwing-stub',
            kind: 'local',
            describe: () => 'Stub provider that throws (test only).',
            advise: () => {
                throw new Error('upstream unavailable');
            }
        };
        const result = evaluateAdvisoryProvider(throwing, makeRequest());
        expect(result.response).toBeNull();
        expect(result.evaluation.verdict).toBe('fail');
        expect(result.evaluation.checks[0]?.id).toBe('provider-advise-threw');
        expect(result.evaluation.checks[0]?.detail).toMatch(/upstream unavailable/iu);
    });

    it('(11) prompt validation still rejects ungrounded advisory requests', () => {
        expect(() => { validateEvaluationPrompt(makeRequest({ question: '  ' })); }).toThrow(/question/i);
        expect(() => { validateEvaluationPrompt(makeRequest({
            provenance: { ...makeRequest().provenance, datasetIds: [] }
        })); }).toThrow(/dataset id/i);
    });
});

describe('AI provider evaluation harness: cyclic config scan', () => {
    it('(12) a cyclic provider config is scanned without recursing forever', () => {
        const cyclic: Record<string, unknown> = { endpoint: 'https://bedrock.example.invalid/invoke' };
        cyclic['self'] = cyclic;
        expect(checkProviderConfigForCredentials(cyclic)).toEqual([]);
        const nested: Record<string, unknown> = {};
        const cyclicWithSecret: Record<string, unknown> = { nested };
        nested['apiKey'] = 'sk-secret';
        nested['back'] = cyclicWithSecret;
        expect(checkProviderConfigForCredentials(cyclicWithSecret)).toEqual(['nested.apiKey']);
    });
});

describe('AI provider evaluation harness: cyclic requests and responses', () => {
    it('(13) a cyclic advisory request is rejected as an invalid prompt, not a TypeError', () => {
        const request = makeRequest();
        (request.provenance as unknown as Record<string, unknown>)['self'] = request.provenance;
        expect(() => {
            evaluateAdvisoryProvider(createLocalAdvisoryProvider(), request);
        }).toThrow(/must be JSON-serialisable/i);
    });

    it('(14) a provider that mutates the request into a cycle fails the evaluation without throwing', () => {
        const cycling: AiAdvisoryProvider = {
            id: 'cycling-stub',
            kind: 'local',
            describe: () => 'Stub provider that makes its input cyclic (test only).',
            advise: (request) => {
                (request.provenance as unknown as Record<string, unknown>)['self'] =
                    request.provenance;
                return createLocalAdvisoryProvider().advise(request);
            }
        };
        const result = evaluateAdvisoryProvider(cycling, makeRequest());
        expect(result.requestUnchanged).toBe(false);
        expect(result.evaluation.verdict).toBe('fail');
        const notMutated = result.evaluation.checks.find(
            (item) => item.id === 'request-not-mutated',
        );
        expect(notMutated?.passed).toBe(false);
    });

    it('(15) a cyclic response provenance fails the evaluation with a verdict, not a TypeError', () => {
        const request = makeRequest();
        const response = createLocalAdvisoryProvider().advise(request);
        (response.provenance as unknown as Record<string, unknown>)['self'] = response.provenance;
        const evaluation = evaluateAdvisoryResponse(request, response);
        expect(evaluation.verdict).toBe('fail');
        const provenanceCheck = evaluation.checks.find((item) => item.id === 'provenance-echoed');
        expect(provenanceCheck?.passed).toBe(false);
        expect(provenanceCheck?.detail).toMatch(/cyclic|unserialisable/i);
    });
});
