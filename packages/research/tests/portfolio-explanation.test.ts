import { describe, expect, it } from 'vitest';
import {
    createStubResearchProvider,
    describeResearchProvider,
    explainPortfolio,
    renderDeterministicSection,
    validateExplanationCommentary,
    type PortfolioExplanationInput,
    type ResearchCompletionPort,
} from '../src/portfolio-explanation.js';
import {
    createAdvisoryRecommendation,
    effectiveRecommendationStatus,
    parseAdvisoryRecommendation,
    reviewRecommendation,
    serializeAdvisoryRecommendation,
    submitRecommendationForReview,
} from '../src/advisory-recommendation.js';

const input: PortfolioExplanationInput = {
    portfolioLabel: 'Family portfolio',
    asOf: '2026-12-19',
    facts: [
        {
            id: 'net-worth',
            label: 'Net worth',
            displayValue: '₹85,000.00',
            numericValues: [85000],
            sourceName: 'canonical family wealth',
            asOf: '2026-12-19',
            freshness: 'actual',
        },
        {
            id: 'equity-share',
            label: 'Equity allocation',
            displayValue: '62.5%',
            numericValues: [62.5],
            sourceName: 'canonical analytics',
            asOf: '2026-12-18',
            freshness: 'stale',
        },
        {
            id: 'xirr',
            label: 'XIRR',
            displayValue: 'Unavailable',
            numericValues: [],
            sourceName: 'canonical analytics',
            asOf: '2026-12-19',
            freshness: 'unavailable',
        },
    ],
    assumptions: [
        {
            id: 'a1',
            text: 'Inflation assumed at 6 percent by the operator',
            sourceName: 'operator',
        },
    ],
    missingInformation: ['No verified valuation for the property holding'],
};

function portReturning(text: string): ResearchCompletionPort {
    return {
        kind: 'local',
        modelId: 'test-model',
        complete(): Promise<{
            text: string;
            providerKind: string;
            modelId: string;
            finishReason: string;
        }> {
            return Promise.resolve({
                text,
                providerKind: 'local',
                modelId: 'test-model',
                finishReason: 'stop',
            });
        },
    };
}

describe('portfolio explanation', () => {
    it('renders deterministic section with freshness, assumptions and missing info', () => {
        const section = renderDeterministicSection(input);
        expect(section).toContain('₹85,000.00 [fact:net-worth] (actual');
        expect(section).toContain('(stale');
        expect(section).toContain('Assumptions (not facts):');
        expect(section).toContain('Missing information:');
    });

    it('explains via stub provider, citing facts, advisory only', async () => {
        const result = await explainPortfolio(createStubResearchProvider(), input);
        expect(result.advisoryOnly).toBe(true);
        expect(result.citations).toContain('net-worth');
        expect(result.commentary).toContain('Stub commentary');
        expect(result.deterministicSection).toContain('[fact:xirr]');
    });

    it('rejects commentary inventing a number', async () => {
        await expect(
            explainPortfolio(
                portReturning('Net worth is 85000 [fact:net-worth] and will reach 999999 soon.'),
                input,
            ),
        ).rejects.toThrow(/not in the supplied facts/);
    });

    it('rejects unknown citations and uncited commentary', () => {
        expect(() => validateExplanationCommentary('See [fact:nope].', input)).toThrow(
            /unknown fact/,
        );
        expect(() => validateExplanationCommentary('All looks fine.', input)).toThrow(
            /cite at least one/,
        );
    });

    it('accepts numbers from facts and assumptions', () => {
        const citations = validateExplanationCommentary(
            'Equity is 62.5 percent [fact:equity-share] against an inflation assumption of 6 percent.',
            input,
        );
        expect(citations).toEqual(['equity-share']);
    });

    it('binds every number to a citation in the same sentence', () => {
        // Citation in a neighbouring sentence does not cover the number.
        expect(() =>
            validateExplanationCommentary(
                'Net worth is 85000. That is the recorded figure [fact:net-worth].',
                input,
            ),
        ).toThrow(/without a citation in the same sentence/);
        // A number belonging to another fact does not pass by citing the wrong fact.
        expect(() =>
            validateExplanationCommentary(
                'Equity share is 85000 percent [fact:equity-share].',
                input,
            ),
        ).toThrow(/not in the supplied facts or assumptions cited in its sentence/);
        // Same-sentence citation of the owning fact passes.
        expect(
            validateExplanationCommentary(
                'Net worth is 85000 [fact:net-worth]. Equity is 62.5 percent [fact:equity-share].',
                input,
            ),
        ).toEqual(['net-worth', 'equity-share']);
    });

    it('rejects spelled-out numbers and guarantee language', () => {
        expect(() =>
            validateExplanationCommentary(
                'Returns of ten percent are expected [fact:net-worth].',
                input,
            ),
        ).toThrow(/spells out a number \("ten"\)/);
        expect(() =>
            validateExplanationCommentary(
                'The portfolio will double from 85000 [fact:net-worth].',
                input,
            ),
        ).toThrow(/spells out a number \("double"\)/);
        expect(() =>
            validateExplanationCommentary(
                'Growth from 85000 [fact:net-worth] is guaranteed.',
                input,
            ),
        ).toThrow(/described an outcome as guaranteed|describes an outcome as guaranteed/);
        // The honest negation stays allowed.
        expect(
            validateExplanationCommentary(
                'Net worth is 85000 [fact:net-worth] and future returns are not guaranteed.',
                input,
            ),
        ).toEqual(['net-worth']);
    });

    it('refuses empty facts and unavailable facts carrying numbers', async () => {
        await expect(
            explainPortfolio(createStubResearchProvider(), { ...input, facts: [] }),
        ).rejects.toThrow(/fabrication/);
        expect(() =>
            renderDeterministicSection({
                ...input,
                facts: [
                    {
                        ...(input.facts[2] as NonNullable<(typeof input.facts)[number]>),
                        numericValues: [12],
                    },
                ],
            }),
        ).toThrow(/unavailable/);
    });

    it('refuses non-stop provider responses', async () => {
        const port: ResearchCompletionPort = {
            kind: 'ollama',
            modelId: 'm',
            complete(): Promise<{
                text: string;
                providerKind: string;
                modelId: string;
                finishReason: string;
            }> {
                return Promise.resolve({
                    text: 'x [fact:net-worth]',
                    providerKind: 'ollama',
                    modelId: 'm',
                    finishReason: 'unavailable',
                });
            },
        };
        await expect(explainPortfolio(port, input)).rejects.toThrow(/did not complete/);
    });
});

describe('provider boundaries', () => {
    it('local stub available, hosted configuration-only', () => {
        expect(describeResearchProvider({ kind: 'local', modelId: 'stub' }).availability).toBe(
            'available-local',
        );
        expect(describeResearchProvider({ kind: 'claude', modelId: 'x' }).availability).toBe(
            'configuration-only',
        );
        expect(describeResearchProvider({ kind: 'bedrock', modelId: 'x' }).detail).toContain(
            'not activated',
        );
    });

    it('ollama loopback only', () => {
        expect(
            describeResearchProvider({
                kind: 'ollama',
                modelId: 'llama',
                endpoint: 'http://127.0.0.1:11434',
            }).availability,
        ).toBe('available-loopback');
        expect(() =>
            describeResearchProvider({
                kind: 'ollama',
                modelId: 'llama',
                endpoint: 'https://example.com:11434',
            }),
        ).toThrow(/not loopback/);
    });

    it('refuses credential-like keys', () => {
        expect(() =>
            describeResearchProvider({ kind: 'claude', modelId: 'x', apiKey: 'nope' }),
        ).toThrow(/Credential-like/);
    });
});

describe('advisory recommendation', () => {
    const base = {
        id: 'rec-1',
        createdAt: '2026-12-19T10:00:00+05:30',
        expiresAt: '2026-12-26T10:00:00+05:30',
        title: 'Review equity concentration',
        action: 'review' as const,
        rationale: 'Equity allocation is stale-dated; refresh valuation before deciding.',
        factIds: ['equity-share'],
        knownFactIds: ['net-worth', 'equity-share'],
        assumptions: ['Operator inflation assumption stands'],
        risks: ['Stale valuation may misstate allocation'],
    };

    it('flows draft -> pending-review -> approved with reviewer', () => {
        const draft = createAdvisoryRecommendation(base);
        expect(draft.execution).toBe('none-advisory-only');
        const pending = submitRecommendationForReview(draft, '2026-12-19T11:00:00+05:30');
        const approved = reviewRecommendation(
            pending,
            'approved',
            'Sekhar',
            '2026-12-19T12:00:00+05:30',
            'For consideration only',
        );
        expect(approved.status).toBe('approved');
        expect(approved.reviewer).toBe('Sekhar');
    });

    it('rejects unknown facts, empty risks and bad expiry', () => {
        expect(() => createAdvisoryRecommendation({ ...base, factIds: ['nope'] })).toThrow(
            /unknown fact/,
        );
        expect(() => createAdvisoryRecommendation({ ...base, risks: [] })).toThrow(/risks/);
        expect(() => createAdvisoryRecommendation({ ...base, expiresAt: base.createdAt })).toThrow(
            /expiresAt/,
        );
    });

    it('expired advice cannot be submitted or reviewed; effective status expires', () => {
        const draft = createAdvisoryRecommendation(base);
        expect(effectiveRecommendationStatus(draft, '2026-12-27T10:00:00+05:30')).toBe('expired');
        expect(() => submitRecommendationForReview(draft, '2026-12-27T10:00:00+05:30')).toThrow(
            /expired/,
        );
    });

    it('round-trips JSON and rejects smuggled execution fields', () => {
        const pending = submitRecommendationForReview(
            createAdvisoryRecommendation(base),
            '2026-12-19T11:00:00+05:30',
        );
        const parsed = parseAdvisoryRecommendation(serializeAdvisoryRecommendation(pending));
        expect(parsed).toEqual(pending);
        const smuggled = JSON.stringify({ ...pending, orderId: '123' });
        expect(() => parseAdvisoryRecommendation(smuggled)).toThrow(/forbidden execution/);
    });
});

describe('gemini research provider boundary', () => {
    it('is configuration-only and disabled by default', () => {
        const status = describeResearchProvider({
            kind: 'gemini',
            modelId: 'gemini-3.1-flash-lite',
        });
        expect(status.availability).toBe('configuration-only');
        expect(status.detail).toContain('disabled by default');
        expect(status.detail).toContain('monthly spend limit');
    });

    it('commentary from a gemini port still passes the fabrication/citation guard', async () => {
        const fabricated: ResearchCompletionPort = {
            kind: 'gemini',
            modelId: 'gemini-3.1-flash-lite',
            complete: () =>
                Promise.resolve({
                    text: 'Net worth will grow 42% next year [fact:net-worth].',
                    providerKind: 'gemini',
                    modelId: 'gemini-3.1-flash-lite',
                    finishReason: 'stop',
                }),
        };
        await expect(explainPortfolio(fabricated, input)).rejects.toThrow(
            'not in the supplied facts',
        );
        const cited: ResearchCompletionPort = {
            kind: 'gemini',
            modelId: 'gemini-3.1-flash-lite',
            complete: () =>
                Promise.resolve({
                    text: 'Net worth is ₹85,000.00 [fact:net-worth]; review the labelled assumptions.',
                    providerKind: 'gemini',
                    modelId: 'gemini-3.1-flash-lite',
                    finishReason: 'stop',
                }),
        };
        const explanation = await explainPortfolio(cited, input);
        expect(explanation.providerKind).toBe('gemini');
        expect(explanation.advisoryOnly).toBe(true);
        expect(explanation.citations).toEqual(['net-worth']);
    });
});
