import { describe, expect, it } from 'vitest';

import {
    explanationFactsFromPositions,
    generateAndPersistExplanation,
    validateOllamaEndpoint,
} from './ai-explanation-producer.js';
import { readAiResearchRecords } from './ai-research-records.js';
import {
    addIlliquidImprovement,
    addIlliquidIncomeExpenseEvent,
    clearIlliquidDisposal,
    removeIlliquidImprovement,
    setIlliquidDisposal,
    setIlliquidLinkedLoans,
    summarizeIlliquidAssets,
} from './illiquid-assets.js';
import { formatNomineesText, parseNomineesText } from './obligations-register.js';
import { analyzePortfolioRisk, renderPortfolioRiskHtml } from './portfolio-risk.js';
import { researchProvider, riskProvider } from './intelligence-providers.js';

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
    };
}

const positions = [
    { instrumentId: 'a', quantity: 10, marketValue: 6000 },
    { instrumentId: 'b', quantity: 1, marketValue: null },
];

describe('AI explanation producer (wave U)', () => {
    it('stub generation persists via T append helpers and populates the G slot honestly', async () => {
        const storage = memoryStorage();
        const explanation = await generateAndPersistExplanation(storage, {
            positions,
            provider: { kind: 'local' },
            id: 'exp-1',
            createdAt: '2026-12-19T10:00:00.000Z',
        });
        expect(explanation.providerKind).toBe('local');
        expect(explanation.commentary).toContain('no model was called');
        expect(explanation.citations).toContain('valued-total');
        const stored = readAiResearchRecords(storage);
        expect(stored.explanations).toHaveLength(1);
        const slot = researchProvider(stored.explanations.at(-1), stored.explanations.at(-1).asOf);
        expect(slot.state).toBe('ready');
        expect(slot.warnings.join(' ')).toContain('local deterministic stub');
        expect(slot.warnings.join(' ')).toContain('Missing information');
    });

    it('facts mark unvalued holdings unavailable with no number; empty portfolio refused', () => {
        const { facts, missingInformation } = explanationFactsFromPositions(positions, '2026-12-19T10:00:00.000Z');
        const unvalued = facts.find((fact) => fact.id === 'unvalued-holdings');
        expect(unvalued.freshness).toBe('unavailable');
        expect(unvalued.numericValues).toEqual([]);
        expect(missingInformation).toHaveLength(1);
        expect(() => explanationFactsFromPositions([], '2026-12-19T10:00:00.000Z'))
            .toThrow(/fabrication/);
    });

    it('ollama is loopback-only, credential-free; hosted kinds refused', async () => {
        expect(validateOllamaEndpoint('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
        expect(() => validateOllamaEndpoint('https://models.example.com')).toThrow(/not loopback/);
        expect(() => validateOllamaEndpoint('http://user:pass@127.0.0.1:11434')).toThrow(/credentials/);
        const storage = memoryStorage();
        await expect(generateAndPersistExplanation(storage, {
            positions, provider: { kind: 'claude' }, id: 'x', createdAt: '2026-12-19T10:00:00.000Z',
        })).rejects.toThrow(/configuration-only/);
        expect(readAiResearchRecords(storage).explanations).toHaveLength(0);
    });

    it('ollama commentary inventing a number is refused and never stored', async () => {
        const storage = memoryStorage();
        const fetchImpl = async () => ({
            ok: true,
            json: async () => ({ response: 'You hold 999999 rupees [fact:valued-total].', done_reason: 'stop' }),
        });
        await expect(generateAndPersistExplanation(storage, {
            positions,
            provider: { kind: 'ollama', endpoint: 'http://localhost:11434', modelId: 'llama3.1' },
            id: 'exp-2', createdAt: '2026-12-19T10:00:00.000Z', fetchImpl,
        })).rejects.toThrow(/not in the supplied facts/);
        expect(readAiResearchRecords(storage).explanations).toHaveLength(0);
    });

    it('ollama loopback commentary citing facts persists', async () => {
        const storage = memoryStorage();
        const fetchImpl = async (url, init) => {
            expect(url).toBe('/api/v1/ai/ollama/generate');
            const sent = JSON.parse(init.body);
            expect(sent.model).toBe('llama3.1');
            expect(sent.endpoint).toBe('http://127.0.0.1:11434');
            expect(sent.ownerApprovedActivation).toBe(true);
            return {
                ok: true,
                json: async () => ({
                    response: 'The valued total is 6000 rupees [fact:valued-total]; review the unvalued holding [fact:unvalued-holdings].',
                    done_reason: 'stop',
                }),
            };
        };
        const explanation = await generateAndPersistExplanation(storage, {
            positions,
            provider: { kind: 'ollama', endpoint: 'http://127.0.0.1:11434', modelId: 'llama3.1' },
            id: 'exp-3', createdAt: '2026-12-19T10:00:00.000Z', fetchImpl,
        });
        expect(explanation.providerKind).toBe('ollama');
        expect(readAiResearchRecords(storage).explanations).toHaveLength(1);
    });
});

const property = {
    id: 'prop-1', kind: 'property', name: 'Synthetic flat', currency: 'INR',
    ownershipBasis: 'actual',
    shares: [{ memberId: 'self', basisPoints: 10000 }],
    acquisition: {
        date: '2020-01-15T00:00:00.000Z', purchaseCostMinorUnits: 800_000_000,
        registrationCostMinorUnits: 0, otherAcquisitionCostMinorUnits: 0,
        evidence: 'Synthetic sale deed',
    },
    improvements: [], linkedLoanIds: [], incomeExpenseEvents: [], valuations: [],
};

describe('illiquid subcollection editing (wave U)', () => {
    it('adds/removes improvements and events, sets loans and disposal, revalidating', () => {
        let assets = addIlliquidImprovement([property], 'prop-1', {
            id: 'imp-1', date: '2024-06-01', amountMinorUnits: 5_000_000,
            description: 'Kitchen', evidence: 'Invoice', capitalised: true,
        });
        assets = addIlliquidIncomeExpenseEvent(assets, 'prop-1', {
            id: 'rent-1', date: '2026-12-01', kind: 'rental-income',
            amountMinorUnits: 2_500_000, description: 'Rent', evidence: 'Receipt',
        });
        assets = setIlliquidLinkedLoans(assets, 'prop-1', 'loan-1, loan-2');
        expect(assets[0].linkedLoanIds).toEqual(['loan-1', 'loan-2']);
        const summary = summarizeIlliquidAssets(assets, '2026-12-19T00:00:00.000Z');
        expect(summary.costBasisMinorUnits).toBe(805_000_000);
        expect(summary.netIncomeMinorUnits).toBe(2_500_000);
        assets = removeIlliquidImprovement(assets, 'prop-1', 'imp-1');
        expect(assets[0].improvements).toHaveLength(0);
        assets = setIlliquidDisposal(assets, 'prop-1', {
            date: '2026-12-15', proceedsMinorUnits: 900_000_000,
            disposalCostMinorUnits: 1_000_000, evidence: 'Sale deed',
        });
        expect(assets[0].disposal.proceedsMinorUnits).toBe(900_000_000);
        assets = clearIlliquidDisposal(assets, 'prop-1');
        expect(assets[0].disposal).toBeUndefined();
    });

    it('fails closed: unknown asset/item, pre-acquisition and post-disposal dates, duplicate loans', () => {
        expect(() => addIlliquidImprovement([property], 'nope', {
            id: 'i', date: '2024-01-01', amountMinorUnits: 1,
            description: 'x', evidence: 'y', capitalised: false,
        })).toThrow(/not recorded/);
        expect(() => removeIlliquidImprovement([property], 'prop-1', 'ghost'))
            .toThrow(/not recorded/);
        expect(() => addIlliquidIncomeExpenseEvent([property], 'prop-1', {
            id: 'e', date: '2019-01-01', kind: 'expense', amountMinorUnits: 1,
            description: 'x', evidence: 'y',
        })).toThrow();
        expect(() => setIlliquidLinkedLoans([property], 'prop-1', 'loan-1, loan-1')).toThrow();
        const disposed = setIlliquidDisposal([property], 'prop-1', {
            date: '2026-01-01', proceedsMinorUnits: 1, disposalCostMinorUnits: 0, evidence: 'Deed',
        });
        expect(() => addIlliquidImprovement(disposed, 'prop-1', {
            id: 'late', date: '2026-06-01', amountMinorUnits: 1,
            description: 'x', evidence: 'y', capitalised: true,
        })).toThrow(/postdates disposal/);
    });
});

describe('multi-nominee share editing (wave U)', () => {
    it('parses and formats multiple nominees with relationships', () => {
        const nominees = parseNomineesText('Spouse | 6000 | spouse\nChild | 4000 | daughter');
        expect(nominees).toEqual([
            { name: 'Spouse', shareBasisPoints: 6000, relationship: 'spouse' },
            { name: 'Child', shareBasisPoints: 4000, relationship: 'daughter' },
        ]);
        expect(parseNomineesText(formatNomineesText(nominees))).toEqual(nominees);
        expect(parseNomineesText('')).toEqual([]);
    });

    it('refuses over-100% totals and malformed lines', () => {
        expect(() => parseNomineesText('A | 7000\nB | 4000')).toThrow(/more than 10000/);
        expect(() => parseNomineesText('A sixty percent')).toThrow(/must look like/);
    });
});

describe('classification conflict surfacing (wave U)', () => {
    const instruments = [{ id: 'a', name: 'Stock A', type: 'Equity', currency: 'INR' }];
    const riskPositions = [{
        instrumentId: 'a', instrumentName: 'Stock A', quantity: 10,
        marketValue: 6000, valuationAsOf: '2026-12-18', valuationSourceType: 'provider',
    }];
    const asOf = new Date('2026-12-19T00:00:00Z');
    const classifications = [{
        id: 'c-a', instrumentId: 'a', assetClass: 'debt', sector: 'Banking',
        provenance: 'user-entered', effectiveFrom: '2026-01-01',
        recordedAt: '2026-01-02T00:00:00.000Z',
    }];

    it('surfaces conflict in summary, HTML and intelligence slot; ledger type keeps precedence', () => {
        const summary = analyzePortfolioRisk(riskPositions, instruments, asOf, { classifications });
        expect(summary.classificationConflicts).toHaveLength(1);
        expect(summary.classificationConflicts[0]).toMatchObject({
            ledgerBucket: 'equity', classificationBucket: 'debt',
        });
        expect(summary.distribution.map((row) => row.key)).toContain('equity');
        const html = renderPortfolioRiskHtml(summary, 'INR');
        expect(html).toContain('Classification conflicts');
        expect(html).toContain('correct whichever record is wrong');
        const slot = riskProvider(summary, asOf);
        expect(slot.warnings.join(' ')).toContain('ledger type Equity counts as equity');
    });

    it('no conflict when classification agrees or is absent', () => {
        const agreeing = [{ ...classifications[0], assetClass: 'equity', capBand: 'large' }];
        expect(analyzePortfolioRisk(riskPositions, instruments, asOf,
            { classifications: agreeing }).classificationConflicts).toEqual([]);
        expect(analyzePortfolioRisk(riskPositions, instruments, asOf)
            .classificationConflicts).toEqual([]);
    });
});
