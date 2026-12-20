import { describe, expect, it } from 'vitest';

import {
    analyzeSyntheticDocument,
    appendLabIdea,
    appendLabRun,
    createLabIdea,
    parseLabRecords,
    readLabRecords,
    runSyntheticLabAnalysis,
    serializeLabRecords,
    syntheticLabDocuments,
} from '../market-intelligence-lab.js';

const storage = () => {
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
};
const idea = {
    id: 'idea-1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'SYNALPHA',
    thesis: 'Synthetic growth thesis', sources: ['synthetic fixture'],
    assumptions: ['demand holds'], risks: ['valuation'], counterarguments: ['growth may slow'],
};

describe('Market Intelligence Lab dashboard (synthetic only)', () => {
    it('extracts mentions, sentiment and manipulation warnings deterministically', () => {
        const [alpha, beta] = syntheticLabDocuments().map(analyzeSyntheticDocument);
        expect(alpha.mentions[0].ticker).toBe('SYNALPHA');
        expect(alpha.sentiment).toBe('positive');
        expect(beta.warnings).toContain('guaranteed-return');
        expect(beta.warnings).toContain('manipulation');
        expect(beta.evidenceStatus).toMatch(/unverified/);
    });

    it('refuses non-synthetic documents and real tickers', () => {
        expect(() => analyzeSyntheticDocument({
            id: 'x', title: 't', body: 'RELIANCE up', synthetic: false, sourceKind: 'x-api',
        })).toThrow(/synthetic fixture documents only/);
        expect(() => createLabIdea({ ...idea, ticker: 'RELIANCE' })).toThrow(/synthetic registry/);
    });

    it('requires sources, assumptions, risks and counterarguments', () => {
        for (const key of ['sources', 'assumptions', 'risks', 'counterarguments']) {
            expect(() => createLabIdea({ ...idea, [key]: [] })).toThrow(/non-empty list/);
        }
    });

    it('persists runs and ideas with strict read-back', () => {
        const store = storage();
        appendLabRun(store, runSyntheticLabAnalysis({ id: 'run-1', createdAt: idea.createdAt }));
        appendLabIdea(store, createLabIdea(idea));
        const records = readLabRecords(store);
        expect(records.runs).toHaveLength(1);
        expect(records.ideas[0].advisoryOnly).toBe(true);
        expect(() => appendLabIdea(store, createLabIdea(idea))).toThrow(/duplicate id/);
    });

    it('refuses credential/execution fields and tampered provenance', () => {
        expect(() => parseLabRecords({
            version: 1, runs: [], ideas: [{ ...createLabIdea(idea), apiKey: 'x' }],
        })).toThrow(/refused/);
        expect(() => parseLabRecords({
            version: 1,
            runs: [{ id: 'r', createdAt: idea.createdAt, syntheticOnly: false, advisoryOnly: true, results: [] }],
            ideas: [],
        })).toThrow(/syntheticOnly/);
    });

    it('strict-validates nested mentions/warnings and serializes canonically', () => {
        const run = runSyntheticLabAnalysis({ id: 'run-1', createdAt: idea.createdAt });
        const records = { version: 1, runs: [run], ideas: [createLabIdea(idea)] };
        expect(JSON.parse(serializeLabRecords(records))).toEqual(records);
        const tamperedMention = structuredClone(records);
        tamperedMention.runs[0].results[0].mentions = [{ ticker: 'RELIANCE', company: 'Real Co' }];
        expect(() => parseLabRecords(tamperedMention)).toThrow(/synthetic registry/);
        const tamperedWarning = structuredClone(records);
        tamperedWarning.runs[0].results[0].warnings = ['buy-now'];
        expect(() => parseLabRecords(tamperedWarning)).toThrow(/unknown/);
        const extraField = structuredClone(records);
        extraField.runs[0].results[0].mentions[0].orderId = 'x';
        expect(() => parseLabRecords(extraField)).toThrow(/refused/);
    });
});
