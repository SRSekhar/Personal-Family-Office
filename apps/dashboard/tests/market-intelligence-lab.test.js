import { describe, expect, it } from 'vitest';

import {
    analyzeSyntheticDocument,
    appendLabIdea,
    appendLabRecord,
    appendLabRun,
    attributeLabVirtualPortfolio,
    buildLabResearchDoc,
    createLabIdea,
    effectiveLabRegistry,
    ingestLabDocument,
    labCostStatus,
    parseLabProviderGate,
    parseLabRecords,
    parseLabRecordsForRestore,
    readLabRecords,
    runSyntheticLabAnalysis,
    serializeLabRecords,
    setLabProviderGate,
    syntheticLabDocuments,
    upsertLabRegistryEntry,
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
        expect(() => createLabIdea({ ...idea, ticker: 'RELIANCE' })).toThrow(/Lab registry/);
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

describe('Market Intelligence Lab operational records', () => {
    it('ingests permitted documents, refuses scraped/consent-less sources', () => {
        const doc = ingestLabDocument({
            id: 'd1', sourceKind: 'official-filing', sourceLabel: 'exchange filing',
            publishedAt: '2026-12-20T00:00:00.000Z', title: 'Acme results',
            body: 'ACME profit growth of 12%.', permissionEvidence: 'exchange filing reference recorded',
        });
        expect(doc.synthetic).toBe(false);
        const raw = { ...doc }; delete raw.synthetic;
        expect(() => ingestLabDocument({ ...raw, sourceKind: 'scraped' })).toThrow(/not permitted/);
        expect(() => ingestLabDocument({ ...raw, sourceKind: 'telegram-consent', permissionEvidence: undefined })).toThrow(/evidence/);
    });

    it('registry, research doc with critic, virtual attribution, gate and cost status persist', () => {
        const store = storage();
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        const records0 = readLabRecords(store);
        const doc = ingestLabDocument({
            id: 'd1', sourceKind: 'official-filing', sourceLabel: 'exchange filing',
            publishedAt: '2026-12-20T00:00:00.000Z', title: 'Acme results',
            body: 'ACME profit growth of 12% and strong expansion.', permissionEvidence: 'exchange filing reference recorded',
        });
        appendLabRecord(store, 'documents', doc);
        const research = buildLabResearchDoc({
            id: 'r1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [doc], registry: effectiveLabRegistry(records0),
        });
        expect(research.perspectives).toHaveLength(3);
        expect(research.criticVerdict).toBe('usable-with-caution');
        appendLabRecord(store, 'researchDocs', research);
        appendLabRecord(store, 'virtualPositions', {
            id: 'v1', ticker: 'ACME', quantity: 10, entryPricePaise: 10000, currentPricePaise: 12000, ideaId: null,
        });
        const report = attributeLabVirtualPortfolio(readLabRecords(store).virtualPositions);
        expect(report.totalGainPaise).toBe(20000);
        appendLabIdea(store, createLabIdea({ ...idea, id: 'idea-real', ticker: 'ACME' }, effectiveLabRegistry(readLabRecords(store))));
        expect(readLabRecords(store).ideas[0].syntheticOnly).toBe(false);
        setLabProviderGate(store, {
            provider: 'gemini', ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'GEMINI_API_KEY',
        });
        const records = readLabRecords(store);
        expect(labCostStatus(records.providerGate, [], 0.01, '2026-12-20').activationReady).toBe(true);
        expect(labCostStatus(records.providerGate, [{
            id: 'c1', at: '2026-12-01T00:00:00.000Z', provider: 'gemini', model: 'm',
            promptTokens: 1, completionTokens: 1, costUsd: 4.99, estimatedBeforeCallUsd: 4.99,
        }], 0.02, '2026-12-20').activationReady).toBe(false);
        // Restore forces paid activation off; a backup is not approval.
        expect(parseLabRecordsForRestore(records).providerGate.ownerApprovedActivation).toBe(false);
        expect(JSON.parse(serializeLabRecords(records))).toEqual(records);
    });
});

describe('QA regressions', () => {
    it('cost ledger appends and round-trips (promptTokens not forbidden)', () => {
        const store = storage();
        appendLabRecord(store, 'costLedger', {
            id: 'cost-1', at: '2026-12-20T00:00:00.000Z', provider: 'gemini', model: 'm',
            promptTokens: 10, completionTokens: 5, costUsd: 0.01, estimatedBeforeCallUsd: 0.02,
        });
        expect(readLabRecords(store).costLedger).toHaveLength(1);
        expect(JSON.parse(serializeLabRecords(readLabRecords(store))).costLedger[0].promptTokens).toBe(10);
    });
    it('refuses forged research, virtual NaN shape, foreign env var, credential values', () => {
        expect(() => parseLabRecords({
            version: 1, runs: [], ideas: [],
            researchDocs: [{
                id: 'r', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'SYNALPHA', syntheticOnly: false,
                advisoryOnly: true, documentIds: ['ghost'],
                perspectives: [{ perspective: 'fundamental', observations: ['x'], basis: 'b' }],
                warnings: [], evidence: [{ claimValue: '999%', status: 'verified', detail: 'x' }],
                criticVerdict: 'usable-with-caution', criticFindings: [],
            }],
        })).toThrow(/provenance|not persisted/);
        expect(() => parseLabRecords({
            version: 1, runs: [], ideas: [],
            virtualPositions: [{ id: 'v', ticker: 'SYNALPHA', quantity: 1, ideaId: { evil: 1 } }],
        })).toThrow(/entryPricePaise|ideaId/);
        expect(() => parseLabProviderGate({
            provider: 'gemini', ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'PATH',
        })).toThrow(/GEMINI_API_KEY/);
        expect(() => ingestLabDocument({
            id: 'd', sourceKind: 'owner-provided', sourceLabel: 'owner',
            publishedAt: '2026-12-20T00:00:00.000Z', title: 't',
            body: 'GEMINI_API_KEY=AIzaSyFAKEFAKEFAKE',
        })).toThrow(/credential-shaped/);
    });
});
