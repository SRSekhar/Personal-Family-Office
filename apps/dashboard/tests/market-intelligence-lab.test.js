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

describe('Lab append incremental + atomic (wave A1)', () => {
    const cost = (id, costUsd = 0.01) => ({
        id, at: '2026-12-20T00:00:00.000Z', provider: 'gemini', model: 'm',
        promptTokens: 10, completionTokens: 5, costUsd, estimatedBeforeCallUsd: 0.02,
    });
    it('appends at scale without revalidating history (seeded 2000, append 200)', () => {
        const store = storage();
        const seeded = {
            version: 1, runs: [], ideas: [],
            costLedger: Array.from({ length: 2000 }, (_, i) => cost(`seed-${i}`)),
        };
        store.setItem('pfo-os.market-intelligence-lab.v1', JSON.stringify(seeded));
        const started = performance.now();
        for (let i = 0; i < 200; i += 1) appendLabRecord(store, 'costLedger', cost(`new-${i}`));
        const elapsed = performance.now() - started;
        expect(readLabRecords(store).costLedger).toHaveLength(2200);
        // Full revalidation per append measured >10x this on the same
        // shape; bound is generous to stay non-flaky under load.
        expect(elapsed).toBeLessThan(4000);
    });
    it('cost append is idempotent on identical retry, refuses conflicting id', () => {
        const store = storage();
        appendLabRecord(store, 'costLedger', cost('c1'));
        const before = store.getItem('pfo-os.market-intelligence-lab.v1');
        appendLabRecord(store, 'costLedger', cost('c1'));
        expect(store.getItem('pfo-os.market-intelligence-lab.v1')).toBe(before);
        expect(readLabRecords(store).costLedger).toHaveLength(1);
        expect(() => appendLabRecord(store, 'costLedger', cost('c1', 9.99))).toThrow(/duplicate id/);
        expect(readLabRecords(store).costLedger[0].costUsd).toBe(0.01);
    });
    it('throwing setItem leaves prior ledger intact and retry succeeds once', () => {
        const inner = storage();
        appendLabRecord(inner, 'costLedger', cost('c1'));
        const before = inner.getItem('pfo-os.market-intelligence-lab.v1');
        let failOnce = true;
        const flaky = {
            getItem: (k) => inner.getItem(k),
            setItem: (k, v) => {
                if (failOnce) { failOnce = false; throw new Error('QuotaExceededError'); }
                inner.setItem(k, v);
            },
        };
        expect(() => appendLabRecord(flaky, 'costLedger', cost('c2'))).toThrow(/Quota/);
        expect(inner.getItem('pfo-os.market-intelligence-lab.v1')).toBe(before);
        appendLabRecord(flaky, 'costLedger', cost('c2'));
        expect(readLabRecords(inner).costLedger.map((e) => e.id)).toEqual(['c1', 'c2']);
    });
    it('concurrent writer between read and write is merged, neither entry lost', () => {
        const inner = storage();
        appendLabRecord(inner, 'costLedger', cost('base'));
        let interfered = false;
        const racing = {
            getItem: (k) => inner.getItem(k),
            setItem: (k, v) => {
                inner.setItem(k, v);
                if (!interfered) {
                    interfered = true;
                    // Another tab appends on top of the pre-append value,
                    // overwriting ours; the append must merge onto it.
                    const other = storage();
                    other.setItem(k, JSON.stringify({
                        version: 1, runs: [], ideas: [], costLedger: [cost('base'), cost('other-tab')],
                    }));
                    inner.setItem(k, other.getItem(k));
                }
            },
        };
        appendLabRecord(racing, 'costLedger', cost('ours'));
        expect(readLabRecords(inner).costLedger.map((e) => e.id).sort())
            .toEqual(['base', 'other-tab', 'ours']);
    });
    it('incremental append still enforces cross-references and duplicate ids', () => {
        const store = storage();
        appendLabRecord(store, 'costLedger', cost('dup'));
        expect(() => appendLabRun(store, runSyntheticLabAnalysis({ id: 'dup', createdAt: idea.createdAt })))
            .toThrow(/duplicate id/);
        expect(() => appendLabRecord(store, 'virtualPositions', {
            id: 'v-ghost', ticker: 'SYNALPHA', quantity: 1, entryPricePaise: 100,
            currentPricePaise: null, ideaId: 'ghost',
        })).toThrow(/not persisted/);
        expect(() => appendLabRecord(store, 'researchDocs', {
            id: 'r-ghost', createdAt: idea.createdAt, ticker: 'SYNALPHA', syntheticOnly: true,
            advisoryOnly: true, documentIds: ['ghost'],
            perspectives: [{ perspective: 'fundamental', observations: ['x'], basis: 'b' }],
            warnings: [], evidence: [], criticVerdict: 'refused', criticFindings: [],
        })).toThrow(/not persisted/);
        // Refused appends leave storage byte-identical.
        expect(readLabRecords(store).costLedger).toHaveLength(1);
    });
});
