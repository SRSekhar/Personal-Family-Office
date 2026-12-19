import { describe, expect, it } from 'vitest';

import { createAdvisoryRecommendation } from '../src/advisory-recommendation.js';
import {
    createStubResearchProvider,
    explainPortfolio,
    type PortfolioExplanationInput,
} from '../src/portfolio-explanation.js';
import {
    appendExplanation,
    appendRecommendation,
    emptyAiResearchRecords,
    parseAiResearchRecords,
    serializeAiResearchRecords,
    type PersistedPortfolioExplanation,
} from '../src/research-records.js';

const input: PortfolioExplanationInput = {
    portfolioLabel: 'Family portfolio (synthetic)',
    asOf: '2026-12-19T00:00:00.000Z',
    facts: [{
        id: 'net-worth',
        label: 'Net worth',
        displayValue: '₹10,00,000.00',
        numericValues: [1000000],
        sourceName: 'canonical analytics (synthetic)',
        asOf: '2026-12-19T00:00:00.000Z',
        freshness: 'actual',
    }],
    assumptions: [],
    missingInformation: ['Sector classification not recorded'],
};

async function persistedExplanation(): Promise<PersistedPortfolioExplanation> {
    const explanation = await explainPortfolio(createStubResearchProvider(), input);
    return {
        ...explanation,
        id: 'explanation-1',
        createdAt: '2026-12-19T01:00:00.000Z',
        portfolioLabel: input.portfolioLabel,
        asOf: input.asOf,
    };
}

describe('AI research records persistence (gap wave T)', () => {
    it('round-trips explanations and recommendations byte-stably', async () => {
        const explanation = await persistedExplanation();
        const recommendation = createAdvisoryRecommendation({
            id: 'recommendation-1',
            createdAt: '2026-12-19T02:00:00.000Z',
            expiresAt: '2027-01-19T02:00:00.000Z',
            title: 'Review concentration (synthetic)',
            action: 'review',
            rationale: 'Net worth rests on one recorded figure.',
            factIds: ['net-worth'],
            knownFactIds: ['net-worth'],
            assumptions: ['Figures are as recorded'],
            risks: ['Classification missing'],
        });
        const records = appendRecommendation(
            appendExplanation(emptyAiResearchRecords(), explanation), recommendation);
        const serialized = serializeAiResearchRecords(records);
        expect(serializeAiResearchRecords(parseAiResearchRecords(JSON.parse(serialized))))
            .toBe(serialized);
        expect(records.explanations[0]?.advisoryOnly).toBe(true);
        expect(records.recommendations[0]?.execution).toBe('none-advisory-only');
    });

    it('refuses tampered deterministic sections and invented commentary numbers', async () => {
        const explanation = await persistedExplanation();
        const tampered = {
            version: 1,
            explanations: [{ ...explanation, deterministicSection: 'Net worth is higher.' }],
            recommendations: [],
        };
        expect(() => parseAiResearchRecords(tampered)).toThrow(/tampered/);
        const invented = {
            version: 1,
            explanations: [{
                ...explanation,
                commentary: 'Returns will be 42 percent [fact:net-worth].',
                citations: ['net-worth'],
            }],
            recommendations: [],
        };
        expect(() => parseAiResearchRecords(invented)).toThrow(/not in the supplied facts/);
    });

    it('refuses execution fields, unknown fields, wrong version and duplicate ids', async () => {
        const explanation = await persistedExplanation();
        expect(() => parseAiResearchRecords({
            version: 1,
            explanations: [{ ...explanation, order: 'buy' }],
            recommendations: [],
        })).toThrow(/unknown field 'order'/);
        expect(() => parseAiResearchRecords({ version: 2, explanations: [], recommendations: [] }))
            .toThrow(/version must be 1/);
        expect(() => appendExplanation(
            appendExplanation(emptyAiResearchRecords(), explanation), explanation))
            .toThrow(/duplicate id/);
    });
});
