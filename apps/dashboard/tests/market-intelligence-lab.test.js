import { describe, expect, it } from 'vitest';

import {
    analyzeSyntheticDocument,
    appendLabIdea,
    appendLabRecord as appendLabRecordAt,
    appendLabRun,
    assertLabConsentUsable,
    attributeLabVirtualPortfolio,
    buildLabResearchDoc,
    createLabConsent,
    createLabIdea,
    effectiveLabRegistry,
    ingestLabDocument,
    labConsentState,
    labCostStatus,
    labDocumentConsentState,
    labDocumentQuarantine,
    labDocumentTickerRelevance,
    parseLabProviderGate,
    partitionLabDocumentsByTicker,
    quarantinedLabDocuments,
    parseLabRecords,
    parseLabRecordsForRestore,
    readLabRecords,
    recordLabConsent as recordLabConsentAt,
    revokeLabConsent as revokeLabConsentAt,
    runSyntheticLabAnalysis,
    serializeLabRecords,
    setLabProviderGate,
    syntheticLabDocuments,
    upsertLabRegistryEntry,
    usableLabDocuments,
} from '../market-intelligence-lab.js';

// Appends are judged at append time; pin it so fixtures stay
// deterministic regardless of the wall clock the suite runs under.
const NOW = '2026-12-23T00:00:00.000Z';
const appendLabRecord = (store, key, record, now = NOW) => appendLabRecordAt(store, key, record, now);
const recordLabConsent = (store, consent, now = NOW) => recordLabConsentAt(store, consent, now);
const revokeLabConsent = (store, args, now = NOW) => revokeLabConsentAt(store, args, now);

const filingConsent = (overrides = {}) => ({
    id: 'consent-filing', sourceKind: 'official-filing', scopeId: 'exchange-filings',
    consentedBy: 'owner', recordedAt: '2026-12-01T00:00:00.000Z',
    expiresAt: '2027-12-01T00:00:00.000Z',
    permittedUses: ['ingestion', 'research-analysis'],
    evidence: 'exchange filing reference recorded', ...overrides,
});
const filingDoc = (id, overrides = {}) => ingestLabDocument({
    id, sourceKind: 'official-filing', sourceLabel: 'exchange filing',
    publishedAt: '2026-12-20T00:00:00.000Z', title: 'Acme results',
    body: 'ACME profit growth of 12% and strong expansion.',
    permissionEvidence: 'exchange filing reference recorded',
    consentId: 'consent-filing', scopeId: 'exchange-filings',
    ingestedAt: '2026-12-20T00:00:00.000Z', ...overrides,
});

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
        // Identical retry is idempotent; same id, new thesis conflicts.
        appendLabIdea(store, createLabIdea(idea));
        expect(readLabRecords(store).ideas).toHaveLength(1);
        expect(() => appendLabIdea(store, createLabIdea({ ...idea, thesis: 'Changed thesis' })))
            .toThrow(/duplicate id/);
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
        recordLabConsent(store, filingConsent());
        const records0 = readLabRecords(store);
        const doc = filingDoc('d1');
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

describe('Lab append remaining collections + registry/gate (wave C)', () => {
    const NS = 'pfo-os.market-intelligence-lab.v1';
    const doc = (id, body = 'ACME profit growth of 12%.') => filingDoc(id, { body });
    const seededStore = () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        appendLabRecord(store, 'documents', doc('d1'));
        const research = buildLabResearchDoc({
            id: 'r1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [doc('d1')], registry: effectiveLabRegistry(readLabRecords(store)),
        });
        appendLabRecord(store, 'researchDocs', research);
        appendLabRecord(store, 'virtualPositions', {
            id: 'v1', ticker: 'ACME', quantity: 10, entryPricePaise: 10000, currentPricePaise: 12000, ideaId: null,
        });
        appendLabRun(store, runSyntheticLabAnalysis({ id: 'run-1', createdAt: idea.createdAt }));
        return { store, research };
    };

    it('identical re-append is a no-op in every collection; conflicting id refused', () => {
        const { store, research } = seededStore();
        const before = store.getItem(NS);
        appendLabRecord(store, 'documents', doc('d1'));
        appendLabRecord(store, 'researchDocs', research);
        appendLabRecord(store, 'virtualPositions', {
            id: 'v1', ticker: 'ACME', quantity: 10, entryPricePaise: 10000, currentPricePaise: 12000, ideaId: null,
        });
        appendLabRun(store, runSyntheticLabAnalysis({ id: 'run-1', createdAt: idea.createdAt }));
        expect(store.getItem(NS)).toBe(before);
        expect(() => appendLabRecord(store, 'documents', doc('d1', 'ACME loss decline.')))
            .toThrow(/duplicate id "d1" with different contents/);
        expect(() => appendLabRecord(store, 'virtualPositions', {
            id: 'v1', ticker: 'ACME', quantity: 11, entryPricePaise: 10000, currentPricePaise: 12000, ideaId: null,
        })).toThrow(/duplicate id "v1" with different contents/);
        expect(() => appendLabRecord(store, 'researchDocs', { ...research, criticFindings: ['tampered'] }))
            .toThrow(/duplicate id "r1" with different contents/);
        // Id already used by another collection conflicts even if shaped alike.
        expect(() => appendLabIdea(store, createLabIdea({ ...idea, id: 'd1' })))
            .toThrow(/duplicate id "d1" in documents/);
        expect(store.getItem(NS)).toBe(before);
    });

    it('registry upsert: identical no-op, update replaces, invalid refused byte-identical', () => {
        const { store } = seededStore();
        const before = store.getItem(NS);
        upsertLabRegistryEntry(store, { ticker: 'acme', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        expect(store.getItem(NS)).toBe(before);
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries Ltd', aliases: ['Acme'], synthetic: false });
        const records = readLabRecords(store);
        expect(records.registry).toHaveLength(1);
        expect(records.registry[0].company).toBe('Acme Industries Ltd');
        expect(records.documents).toHaveLength(1);
        expect(records.researchDocs).toHaveLength(1);
        const after = store.getItem(NS);
        expect(() => upsertLabRegistryEntry(store, { ticker: 'SYNALPHA', company: 'Fake', aliases: [], synthetic: false }))
            .toThrow(/synthetic demo/);
        expect(store.getItem(NS)).toBe(after);
    });

    it('provider gate: identical no-op, change persists, invalid refused byte-identical', () => {
        const { store } = seededStore();
        const gate = { provider: 'gemini', ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: 'GEMINI_API_KEY' };
        setLabProviderGate(store, gate);
        const before = store.getItem(NS);
        setLabProviderGate(store, { ...gate });
        expect(store.getItem(NS)).toBe(before);
        setLabProviderGate(store, { ...gate, monthlySpendLimitUsd: 5 });
        expect(readLabRecords(store).providerGate.monthlySpendLimitUsd).toBe(5);
        const after = store.getItem(NS);
        expect(() => setLabProviderGate(store, { ...gate, keyEnvVar: 'PATH' })).toThrow(/GEMINI_API_KEY/);
        expect(store.getItem(NS)).toBe(after);
    });

    it('concurrent writer during registry upsert and gate set is merged, not overwritten', () => {
        for (const write of [
            (s) => upsertLabRegistryEntry(s, { ticker: 'BETA2', company: 'Beta Two', aliases: [], synthetic: false }),
            (s) => setLabProviderGate(s, { provider: 'claude', ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: 'ANTHROPIC_API_KEY' }),
        ]) {
            const inner = storage();
            recordLabConsent(inner, filingConsent());
            appendLabRecord(inner, 'documents', doc('base'));
            const preWrite = inner.getItem(NS);
            let interfered = false;
            const racing = {
                getItem: (k) => inner.getItem(k),
                setItem: (k, v) => {
                    inner.setItem(k, v);
                    if (!interfered) {
                        interfered = true;
                        // Other tab appends onto the pre-write value,
                        // overwriting ours; the write must merge onto it.
                        const other = JSON.parse(preWrite);
                        other.documents = [doc('base'), doc('other-tab')];
                        inner.setItem(k, JSON.stringify(other));
                    }
                },
            };
            write(racing);
            const records = readLabRecords(inner);
            expect(records.documents.map((d) => d.id).sort()).toEqual(['base', 'other-tab']);
            expect(records.registry?.some((e) => e.ticker === 'BETA2')
                || records.providerGate?.provider === 'claude').toBe(true);
        }
    });

    it('throwing setItem during registry upsert/gate set leaves prior value intact, retry succeeds', () => {
        const inner = storage();
        recordLabConsent(inner, filingConsent());
        appendLabRecord(inner, 'documents', doc('base'));
        const before = inner.getItem(NS);
        let failures = 2;
        const flaky = {
            getItem: (k) => inner.getItem(k),
            setItem: (k, v) => {
                if (failures > 0) { failures -= 1; throw new Error('QuotaExceededError'); }
                inner.setItem(k, v);
            },
        };
        expect(() => upsertLabRegistryEntry(flaky, { ticker: 'ACME', company: 'Acme', aliases: [], synthetic: false }))
            .toThrow(/Quota/);
        expect(inner.getItem(NS)).toBe(before);
        expect(() => setLabProviderGate(flaky, { provider: 'ollama', ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null }))
            .toThrow(/Quota/);
        expect(inner.getItem(NS)).toBe(before);
        upsertLabRegistryEntry(flaky, { ticker: 'ACME', company: 'Acme', aliases: [], synthetic: false });
        setLabProviderGate(flaky, { provider: 'ollama', ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null });
        const records = readLabRecords(inner);
        expect(records.registry).toHaveLength(1);
        expect(records.providerGate.provider).toBe('ollama');
        expect(records.documents).toHaveLength(1);
    });

    it('registry/gate writes at scale do not revalidate history (seeded 2000 cost entries)', () => {
        const store = storage();
        const cost = (id) => ({
            id, at: '2026-12-20T00:00:00.000Z', provider: 'gemini', model: 'm',
            promptTokens: 10, completionTokens: 5, costUsd: 0.01, estimatedBeforeCallUsd: 0.02,
        });
        store.setItem(NS, JSON.stringify({
            version: 1, runs: [], ideas: [],
            costLedger: Array.from({ length: 2000 }, (_, i) => cost(`seed-${i}`)),
        }));
        readLabRecords(store); // warm cache: one full parse, as on load
        const started = performance.now();
        for (let i = 0; i < 100; i += 1) {
            upsertLabRegistryEntry(store, { ticker: 'ACME', company: `Acme ${i}`, aliases: [], synthetic: false });
            setLabProviderGate(store, {
                provider: 'gemini', ownerApprovedActivation: false,
                monthlySpendLimitUsd: i + 1, keyEnvVar: 'GEMINI_API_KEY',
            });
        }
        const elapsed = performance.now() - started;
        expect(readLabRecords(store).costLedger).toHaveLength(2000);
        expect(readLabRecords(store).registry[0].company).toBe('Acme 99');
        // Full revalidation of 2000 entries x200 writes measured >10x
        // this shape; bound generous to stay non-flaky under load.
        expect(elapsed).toBeLessThan(4000);
    });

    it('cached records are deep-frozen and appends do not alias caller objects', () => {
        const { store } = seededStore();
        const records = readLabRecords(store);
        expect(() => { records.documents[0].body = 'poisoned'; }).toThrow(TypeError);
        expect(() => { records.registry[0].company = 'poisoned'; }).toThrow(TypeError);
        const run = runSyntheticLabAnalysis({ id: 'run-2', createdAt: idea.createdAt });
        appendLabRun(store, run);
        run.results[0].title = 'caller mutation after append';
        expect(readLabRecords(store).runs.find((r) => r.id === 'run-2').results[0].title)
            .not.toBe('caller mutation after append');
        // Stored history still strict-parses cleanly.
        expect(parseLabRecords(JSON.parse(store.getItem(NS))).runs).toHaveLength(2);
    });
});

describe('Lab source consent lifecycle (wave D3)', () => {
    const NS = 'pfo-os.market-intelligence-lab.v1';
    it('capture validates expiry, uses, kind and credential-shaped evidence', () => {
        expect(createLabConsent(filingConsent()).status).toBe('active');
        expect(() => createLabConsent(filingConsent({ expiresAt: '2026-12-01T00:00:00.000Z' })))
            .toThrow(/expiresAt must be after/);
        expect(() => createLabConsent(filingConsent({ permittedUses: [] }))).toThrow(/non-empty/);
        expect(() => createLabConsent(filingConsent({ permittedUses: ['redistribution'] }))).toThrow(/unknown/);
        expect(() => createLabConsent(filingConsent({ sourceKind: 'owner-provided' }))).toThrow(/invalid/);
        expect(() => createLabConsent(filingConsent({ evidence: 'api_key=AIzaSyFAKEFAKEFAKE' })))
            .toThrow(/credential-shaped/);
        expect(labConsentState(createLabConsent(filingConsent()), '2026-12-20T00:00:00.000Z')).toBe('active');
        expect(labConsentState(createLabConsent(filingConsent()), '2027-12-01T00:00:00.000Z')).toBe('expired');
        expect(labConsentState(createLabConsent(filingConsent()), '2026-11-30T00:00:00.000Z'))
            .toBe('not-yet-effective');
    });
    it('missing consent fails closed: free-text evidence alone no longer ingests', () => {
        const store = storage();
        const before = store.getItem(NS);
        expect(() => appendLabRecord(store, 'documents', ingestLabDocument({
            id: 'd-no-consent', sourceKind: 'telegram-consent', chatType: 'group', sourceLabel: 'chat',
            publishedAt: '2026-12-20T00:00:00.000Z', title: 't', body: 'ACME growth',
            permissionEvidence: 'someone said ok',
        }))).toThrow(/linked source consent/);
        expect(() => appendLabRecord(store, 'documents', filingDoc('d-ghost'))).toThrow(/not recorded/);
        expect(store.getItem(NS)).toBe(before);
        // Owner-provided needs no consent.
        appendLabRecord(store, 'documents', ingestLabDocument({
            id: 'd-owner', sourceKind: 'owner-provided', sourceLabel: 'owner note',
            publishedAt: '2026-12-20T00:00:00.000Z', title: 't', body: 'ACME growth',
        }));
        expect(readLabRecords(store).documents).toHaveLength(1);
    });
    it('expired, revoked, wrong-scope and use-not-permitted consent refuse ingestion', () => {
        const store = storage();
        // Already-expired consent is refused at capture (append time).
        expect(() => recordLabConsent(store, filingConsent({ expiresAt: '2026-12-10T00:00:00.000Z' })))
            .toThrow(/already expired/);
        const store2 = storage();
        recordLabConsent(store2, filingConsent({ permittedUses: ['research-analysis'] }));
        expect(() => appendLabRecord(store2, 'documents', filingDoc('d-use'))).toThrow(/does not permit ingestion/);
        expect(() => appendLabRecord(store2, 'documents', filingDoc('d-scope', { scopeId: 'other' })))
            .toThrow(/does not permit ingestion|does not cover/);
        const store3 = storage();
        recordLabConsent(store3, filingConsent());
        revokeLabConsent(store3, {
            consentId: 'consent-filing', revokedAt: '2026-12-15T00:00:00.000Z', reason: 'owner withdrew',
        });
        expect(() => appendLabRecord(store3, 'documents', filingDoc('d-revoked'))).toThrow(/revoked/);
        expect(readLabRecords(store3).documents ?? []).toHaveLength(0);
    });
    it('revocation quarantines ingested docs and blocks new research, never deletes', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        appendLabRecord(store, 'documents', filingDoc('d1'));
        const research = buildLabResearchDoc({
            id: 'r1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [filingDoc('d1')], registry: effectiveLabRegistry(readLabRecords(store)),
        });
        appendLabRecord(store, 'researchDocs', research);
        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'consent withdrawn',
        });
        const records = readLabRecords(store);
        expect(records.documents).toHaveLength(1);
        expect(records.researchDocs).toHaveLength(1);
        expect(labDocumentConsentState(records, records.documents[0], '2026-12-22T00:00:00.000Z').state)
            .toBe('revoked');
        expect(usableLabDocuments(records, '2026-12-22T00:00:00.000Z')).toHaveLength(0);
        const later = buildLabResearchDoc({
            id: 'r2', createdAt: '2026-12-22T00:00:00.000Z', ticker: 'ACME',
            documents: [filingDoc('d1')], registry: effectiveLabRegistry(records),
        });
        expect(() => appendLabRecord(store, 'researchDocs', later)).toThrow(/revoked/);
        // Historical records still strict-parse (research predates revocation).
        expect(parseLabRecords(JSON.parse(store.getItem(NS))).consents[0].status).toBe('revoked');
        // Idempotent re-revoke; different revocation refused.
        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'consent withdrawn',
        });
        expect(() => revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-22T00:00:00.000Z', reason: 'again',
        })).toThrow(/already revoked/);
        // Renewal after revocation is a new record.
        recordLabConsent(store, filingConsent({
            id: 'consent-filing-2', recordedAt: '2026-12-22T00:00:00.000Z',
        }));
        expect(readLabRecords(store).consents).toHaveLength(2);
    });
    it('one live consent per scope; overlapping replacement refused', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        recordLabConsent(store, filingConsent()); // identical retry no-op
        expect(readLabRecords(store).consents).toHaveLength(1);
        expect(() => recordLabConsent(store, filingConsent({ id: 'consent-other' })))
            .toThrow(/already covers/);
    });
    it('legacy unlinked documents parse but are quarantined from new research', () => {
        const legacy = {
            version: 1, runs: [], ideas: [],
            registry: [{ ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false }],
            documents: [{
                id: 'legacy-1', sourceKind: 'official-filing', sourceLabel: 'exchange filing',
                publishedAt: '2026-12-20T00:00:00.000Z', title: 'Acme results',
                body: 'ACME profit growth of 12%.', permissionEvidence: 'old note', synthetic: false,
            }],
        };
        const store = storage();
        store.setItem(NS, JSON.stringify(legacy));
        const records = readLabRecords(store);
        expect(records.documents).toHaveLength(1);
        expect(labDocumentConsentState(records, records.documents[0], '2026-12-20T00:00:00.000Z').state)
            .toBe('missing');
        expect(usableLabDocuments(records, '2026-12-20T00:00:00.000Z')).toHaveLength(0);
        const research = buildLabResearchDoc({
            id: 'r-legacy', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: records.documents, registry: effectiveLabRegistry(records),
        });
        expect(() => appendLabRecord(store, 'researchDocs', research)).toThrow(/quarantined/);
    });
    it('consent evidence persists through serialize/backup-restore; revoked stays revoked', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        appendLabRecord(store, 'documents', filingDoc('d1'));
        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'withdrawn',
        });
        const records = readLabRecords(store);
        expect(JSON.parse(serializeLabRecords(records))).toEqual(records);
        const restored = parseLabRecordsForRestore(JSON.parse(serializeLabRecords(records)));
        expect(restored.consents[0].status).toBe('revoked');
        expect(restored.consents[0].revocationReason).toBe('withdrawn');
        expect(restored.documents[0].consentId).toBe('consent-filing');
        // Tampered consent linkage is refused, never silently dropped.
        const tampered = structuredClone(records);
        tampered.documents[0].consentId = 'ghost';
        expect(() => parseLabRecords(tampered)).toThrow(/not persisted/);
        const tamperedUse = structuredClone(records);
        tamperedUse.consents[0].permittedUses = ['research-analysis'];
        expect(() => parseLabRecords(tamperedUse)).toThrow(/does not permit ingestion/);
    });
    it('assertLabConsentUsable names the permitted uses on refusal', () => {
        const consent = createLabConsent(filingConsent());
        expect(() => assertLabConsentUsable(consent, {
            sourceKind: 'official-filing', scopeId: 'exchange-filings',
            use: 'ai-commentary', at: '2026-12-20T00:00:00.000Z',
        })).toThrow(/AI commentary \(external transmission\).*ingestion into the Lab, research analysis/);
    });
});

describe('virtual portfolio partial pricing reconciles', () => {
    it('totals cover priced rows only and disclose unpriced cost', () => {
        const report = attributeLabVirtualPortfolio([
            { id: 'v1', ticker: 'ACME', quantity: 10, entryPricePaise: 10000, currentPricePaise: 11000, ideaId: null },
            { id: 'v2', ticker: 'BETA', quantity: 10, entryPricePaise: 10000, currentPricePaise: null, ideaId: null },
        ]);
        expect(report.totalCostPaise).toBe(100000);
        expect(report.totalValuePaise).toBe(110000);
        expect(report.totalGainPaise).toBe(10000);
        expect(report.totalCostPaise).toBe(report.totalValuePaise - report.totalGainPaise);
        expect(report.unpricedCount).toBe(1);
        expect(report.unpricedCostPaise).toBe(100000);
    });
});

describe('Lab consent bypasses closed (wave F1)', () => {
    const NS = 'pfo-os.market-intelligence-lab.v1';
    const telegramConsent = (overrides = {}) => ({
        id: 'consent-telegram', sourceKind: 'telegram-consent', scopeId: '-100123',
        chatType: 'supergroup', consentedBy: 'chat owner',
        recordedAt: '2026-12-01T00:00:00.000Z', expiresAt: '2027-12-01T00:00:00.000Z',
        permittedUses: ['ingestion', 'research-analysis'],
        evidence: 'bot added with owner consent', ...overrides,
    });
    const telegramDoc = (id, overrides = {}) => ingestLabDocument({
        id, sourceKind: 'telegram-consent', chatType: 'supergroup',
        sourceLabel: 'Telegram supergroup -100123',
        publishedAt: '2026-12-19T00:00:00.000Z', title: 'Chat message',
        body: 'ACME profit growth of 12%.',
        permissionEvidence: 'bot added with owner consent',
        consentId: 'consent-telegram', scopeId: '-100123',
        ingestedAt: '2026-12-20T00:00:00.000Z', ...overrides,
    });

    it('Telegram chat-type schema: private/missing/unknown refused at consent and ingestion', () => {
        for (const chatType of ['private', undefined, 'dm', '']) {
            expect(() => createLabConsent(telegramConsent({ chatType })))
                .toThrow(/Private Telegram|chatType must declare/);
            expect(() => telegramDoc('d-x', { chatType }))
                .toThrow(/Private Telegram|chatType must declare/);
        }
        for (const chatType of ['group', 'supergroup', 'channel']) {
            expect(createLabConsent(telegramConsent({ chatType })).chatType).toBe(chatType);
        }
        // chatType is Telegram-only provenance.
        expect(() => createLabConsent(filingConsent({ chatType: 'group' }))).toThrow(/telegram-consent only/);
        expect(() => filingDoc('d-x', { chatType: 'group' })).toThrow(/telegram-consent only/);
    });

    it('Telegram document chat type must match its consent; matching group chat is usable', () => {
        const store = storage();
        recordLabConsent(store, telegramConsent());
        expect(() => appendLabRecord(store, 'documents', telegramDoc('d-mismatch', { chatType: 'channel' })))
            .toThrow(/does not match its consent chatType/);
        appendLabRecord(store, 'documents', telegramDoc('d-ok'));
        const records = readLabRecords(store);
        expect(records.documents[0].chatType).toBe('supergroup');
        expect(records.documents[0].publishedAt).toBe('2026-12-19T00:00:00.000Z');
        expect(records.documents[0].publishedAt).not.toBe(records.documents[0].ingestedAt);
        expect(usableLabDocuments(records, NOW)).toHaveLength(1);
        expect(JSON.parse(serializeLabRecords(records))).toEqual(records);
    });

    it('legacy Telegram records without proven chat type parse but stay quarantined', () => {
        const legacy = {
            version: 1, runs: [], ideas: [],
            registry: [{ ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false }],
            consents: [{
                id: 'consent-telegram', sourceKind: 'telegram-consent', scopeId: '-100123',
                consentedBy: 'chat owner', recordedAt: '2026-12-01T00:00:00.000Z',
                expiresAt: '2027-12-01T00:00:00.000Z',
                permittedUses: ['ingestion', 'research-analysis'],
                evidence: 'bot added with owner consent',
                status: 'active', revokedAt: null, revocationReason: null,
            }],
            documents: [{
                id: 'legacy-tg', sourceKind: 'telegram-consent', sourceLabel: 'chat',
                publishedAt: '2026-12-19T00:00:00.000Z', title: 'Chat message',
                body: 'ACME profit growth of 12%.',
                permissionEvidence: 'bot added with owner consent', synthetic: false,
                consentId: 'consent-telegram', scopeId: '-100123',
                ingestedAt: '2026-12-20T00:00:00.000Z',
            }],
        };
        const store = storage();
        store.setItem(NS, JSON.stringify(legacy));
        const records = readLabRecords(store);
        expect(records.documents).toHaveLength(1);
        expect(labDocumentConsentState(records, records.documents[0], NOW).state).toBe('quarantined');
        expect(usableLabDocuments(records, NOW)).toHaveLength(0);
        const research = buildLabResearchDoc({
            id: 'r-legacy-tg', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [telegramDoc('legacy-tg')], registry: effectiveLabRegistry(records),
        });
        expect(() => appendLabRecord(store, 'researchDocs', research)).toThrow(/quarantined/);
        // New Telegram appends against the legacy consent are refused too.
        expect(() => appendLabRecord(store, 'documents', telegramDoc('d-new')))
            .toThrow(/does not match its consent chatType|does not prove/);
    });

    it('backdated appends cannot bypass revocation/expiry quarantine', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        appendLabRecord(store, 'documents', filingDoc('d1'));
        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'withdrawn',
        });
        // ingestedAt/createdAt backdated into the active window: refused at append time.
        expect(() => appendLabRecord(store, 'documents', filingDoc('d-backdated'))).toThrow(/revoked/);
        const backdatedResearch = buildLabResearchDoc({
            id: 'r-backdated', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [filingDoc('d1')], registry: effectiveLabRegistry(readLabRecords(store)),
        });
        expect(() => appendLabRecord(store, 'researchDocs', backdatedResearch)).toThrow(/revoked/);
        expect(readLabRecords(store).documents).toHaveLength(1);
        expect(readLabRecords(store).researchDocs ?? []).toHaveLength(0);

        const expiring = storage();
        recordLabConsent(expiring, filingConsent({ expiresAt: '2026-12-21T00:00:00.000Z' }),
            '2026-12-20T00:00:00.000Z');
        expect(() => appendLabRecord(expiring, 'documents', filingDoc('d-backdated-expiry')))
            .toThrow(/expired/);
    });

    it('future-dated consent, ingestion, research and revocation are refused', () => {
        const store = storage();
        expect(() => recordLabConsent(store, filingConsent({ recordedAt: '2026-12-24T00:00:00.000Z' })))
            .toThrow(/recordedAt is in the future/);
        recordLabConsent(store, filingConsent());
        expect(() => appendLabRecord(store, 'documents',
            filingDoc('d-future', { ingestedAt: '2026-12-24T00:00:00.000Z' })))
            .toThrow(/ingestedAt is in the future/);
        expect(() => appendLabRecord(store, 'documents', ingestLabDocument({
            id: 'd-future-pub', sourceKind: 'owner-provided', sourceLabel: 'owner',
            publishedAt: '2026-12-24T00:00:00.000Z', title: 't', body: 'ACME growth',
        }))).toThrow(/publishedAt is in the future/);
        expect(() => revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-24T00:00:00.000Z', reason: 'later',
        })).toThrow(/revokedAt is in the future/);
    });

    it('publishedAt after ingestedAt is refused, never falsified to ingest time', () => {
        expect(() => filingDoc('d-pub', { publishedAt: '2026-12-21T00:00:00.000Z' }))
            .toThrow(/publishedAt is after ingestedAt/);
        const doc = filingDoc('d-pub-ok', { publishedAt: '2026-12-01T00:00:00.000Z' });
        expect(doc.publishedAt).toBe('2026-12-01T00:00:00.000Z');
        expect(doc.ingestedAt).toBe('2026-12-20T00:00:00.000Z');
    });
});

describe('Lab ticker relevance + quarantine UX (wave G2)', () => {
    const NS = 'pfo-os.market-intelligence-lab.v1';
    const registry = [
        { ticker: 'SYNALPHA', company: 'Synthetic Alpha Ltd', aliases: [], synthetic: true },
        { ticker: 'SYNBETA', company: 'Synthetic Beta Ltd', aliases: [], synthetic: true },
        { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false },
        { ticker: 'ZETA', company: 'Zeta Example Limited', aliases: ['Zeta Example'], synthetic: false },
    ];
    const ownerDoc = (id, title, body) => ingestLabDocument({
        id, sourceKind: 'owner-provided', sourceLabel: 'owner note',
        publishedAt: '2026-12-20T00:00:00.000Z', title, body,
    });

    it('relevance requires an actual ticker/company/alias mention, boundary-aware', () => {
        const byTicker = ownerDoc('d1', 'Quarterly note', 'ACME profit growth of 12%.');
        const byCompany = ownerDoc('d2', 'Filing', 'Acme Industries reported profit growth of 12%.');
        const byAlias = ownerDoc('d3', 'Note', 'Acme reported profit growth of 12%.');
        const unrelated = ownerDoc('d4', 'Zeta filing', 'ZETA profit growth of 99% and strong expansion.');
        const substring = ownerDoc('d5', 'Note', 'The ACMEXYZ division reported growth of 12%.');
        for (const doc of [byTicker, byCompany, byAlias]) {
            expect(labDocumentTickerRelevance(doc, 'ACME', registry).relevant).toBe(true);
        }
        expect(labDocumentTickerRelevance(unrelated, 'ACME', registry).relevant).toBe(false);
        expect(labDocumentTickerRelevance(unrelated, 'ACME', registry).detail).toMatch(/does not mention ACME/);
        expect(labDocumentTickerRelevance(substring, 'ACME', registry).relevant).toBe(false);
        // Unregistered ticker fails closed, never assumed relevant.
        expect(labDocumentTickerRelevance(byTicker, 'NOPE', registry).relevant).toBe(false);
        const { relevant, excluded } = partitionLabDocumentsByTicker(
            [byTicker, unrelated], 'ACME', registry);
        expect(relevant.map((d) => d.id)).toEqual(['d1']);
        expect(excluded.map((e) => e.document.id)).toEqual(['d4']);
        expect(() => partitionLabDocumentsByTicker([byTicker], 'NOPE', registry)).toThrow(/not in the Lab registry/);
    });

    it('research excludes irrelevant documents and names them; claims come only from relevant ones', () => {
        const relevant = filingDoc('d-acme');
        const unrelated = filingDoc('d-zeta', {
            title: 'Zeta results', body: 'ZETA profit growth of 99% and strong expansion.',
        });
        const research = buildLabResearchDoc({
            id: 'r-mixed', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [relevant, unrelated], registry,
        });
        expect(research.documentIds).toEqual(['d-acme']);
        expect(research.evidence.map((e) => e.claimValue)).toEqual(['12%']);
        expect(research.criticVerdict).toBe('usable-with-caution');
        expect(research.criticFindings.join(' ')).toMatch(/Excluded 1 document\(s\) with no mention of ACME \("Zeta results"\)/);
    });

    it('research with no relevant document is refused, never usable-with-caution', () => {
        const unrelated = filingDoc('d-zeta', {
            title: 'Zeta results', body: 'ZETA profit growth of 99% and strong expansion.',
        });
        expect(() => buildLabResearchDoc({
            id: 'r-irrelevant', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            documents: [unrelated], registry,
        })).toThrow(/No permitted document mentions ACME[\s\S]*"Zeta results"/);
        expect(() => buildLabResearchDoc({
            id: 'r-unknown', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'NOPE',
            documents: [filingDoc('d-acme')], registry,
        })).toThrow(/not in the Lab registry/);
    });

    it('new research append citing an irrelevant source is refused; legacy stored research still parses', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        upsertLabRegistryEntry(store, { ticker: 'ZETA', company: 'Zeta Example Limited', aliases: ['Zeta Example'], synthetic: false });
        appendLabRecord(store, 'documents', filingDoc('d-acme'));
        appendLabRecord(store, 'documents', filingDoc('d-zeta', {
            title: 'Zeta results', body: 'ZETA profit growth of 99%.',
        }));
        // Hand-built research citing the irrelevant filing (the
        // pre-G2 shape) is refused at append time.
        const forged = {
            id: 'r-forged', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'ACME',
            syntheticOnly: false, advisoryOnly: true, documentIds: ['d-zeta'],
            perspectives: [{ perspective: 'fundamental', observations: ['x'], basis: 'b' }],
            warnings: [], evidence: [{ claimValue: '99%', status: 'verified', detail: 'x' }],
            criticVerdict: 'usable-with-caution', criticFindings: [],
        };
        const before = store.getItem(NS);
        expect(() => appendLabRecord(store, 'researchDocs', forged)).toThrow(/does not mention ACME/);
        expect(store.getItem(NS)).toBe(before);
        // The same shape already stored (legacy) parses for
        // provenance — flagged in the UI, never bricked/deleted.
        const legacy = JSON.parse(before);
        legacy.researchDocs = [forged];
        expect(parseLabRecords(legacy).researchDocs).toHaveLength(1);
        expect(labDocumentTickerRelevance(
            parseLabRecords(legacy).documents.find((d) => d.id === 'd-zeta'),
            'ACME', effectiveLabRegistry(parseLabRecords(legacy)),
        ).relevant).toBe(false);
    });

    it('quarantine states are distinct with reason, resolution and actions; usable is null', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        appendLabRecord(store, 'documents', filingDoc('d1'));
        const active = readLabRecords(store);
        expect(labDocumentQuarantine(active, active.documents[0], NOW)).toBeNull();
        expect(quarantinedLabDocuments(active, NOW)).toHaveLength(0);

        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'withdrawn',
        });
        const revoked = readLabRecords(store);
        const qRevoked = labDocumentQuarantine(revoked, revoked.documents[0], NOW);
        expect(qRevoked.state).toBe('revoked');
        expect(qRevoked.reason).toMatch(/revoked at 2026-12-21/);
        expect(qRevoked.resolution).toMatch(/record a new source consent[\s\S]*re-ingest[\s\S]*never deleted/);
        expect(qRevoked.actions).toEqual(['record-consent', 're-ingest-document', 'remove-from-research']);
        // Still retained, never deleted.
        expect(revoked.documents).toHaveLength(1);
        expect(usableLabDocuments(revoked, NOW)).toHaveLength(0);
        expect(quarantinedLabDocuments(revoked, NOW)).toHaveLength(1);

        const expiring = storage();
        recordLabConsent(expiring, filingConsent({ expiresAt: '2026-12-21T00:00:00.000Z' }),
            '2026-12-20T00:00:00.000Z');
        appendLabRecord(expiring, 'documents', filingDoc('d1'), '2026-12-20T12:00:00.000Z');
        const expired = readLabRecords(expiring);
        const qExpired = labDocumentQuarantine(expired, expired.documents[0], NOW);
        expect(qExpired.state).toBe('expired');
        expect(qExpired.resolution).toMatch(/Record renewed consent/);

        const noUse = storage();
        recordLabConsent(noUse, filingConsent({ permittedUses: ['ingestion'] }));
        appendLabRecord(noUse, 'documents', filingDoc('d1'));
        const noUseRecords = readLabRecords(noUse);
        const qUse = labDocumentQuarantine(noUseRecords, noUseRecords.documents[0], NOW);
        expect(qUse.state).toBe('use-not-permitted');
        expect(qUse.reason).toMatch(/not research analysis/);
        expect(qUse.resolution).toMatch(/Revoke the current consent[\s\S]*replacement consent/);
        // Ingestion use itself is not quarantined.
        expect(labDocumentQuarantine(noUseRecords, noUseRecords.documents[0], NOW, 'ingestion')).toBeNull();
    });

    it('legacy-unlinked, consent-not-recorded and Telegram chat-type quarantine resolutions', () => {
        const legacy = parseLabRecords({
            version: 1, runs: [], ideas: [],
            documents: [{
                id: 'legacy-1', sourceKind: 'official-filing', sourceLabel: 'exchange filing',
                publishedAt: '2026-12-20T00:00:00.000Z', title: 'Acme results',
                body: 'ACME profit growth of 12%.', permissionEvidence: 'old note', synthetic: false,
            }],
        });
        const qLegacy = labDocumentQuarantine(legacy, legacy.documents[0], NOW);
        expect(qLegacy.state).toBe('legacy-unlinked');
        expect(qLegacy.resolution).toMatch(/Record a source consent[\s\S]*re-ingest/);

        const ghost = labDocumentQuarantine(
            { consents: [] }, filingDoc('d-ghost'), NOW);
        expect(ghost.state).toBe('consent-not-recorded');

        const telegramLegacy = parseLabRecords({
            version: 1, runs: [], ideas: [],
            consents: [{
                id: 'consent-telegram', sourceKind: 'telegram-consent', scopeId: '-100123',
                consentedBy: 'chat owner', recordedAt: '2026-12-01T00:00:00.000Z',
                expiresAt: '2027-12-01T00:00:00.000Z',
                permittedUses: ['ingestion', 'research-analysis'],
                evidence: 'bot added with owner consent',
                status: 'active', revokedAt: null, revocationReason: null,
            }],
            documents: [{
                id: 'legacy-tg', sourceKind: 'telegram-consent', sourceLabel: 'chat',
                publishedAt: '2026-12-19T00:00:00.000Z', title: 'Chat message',
                body: 'ACME profit growth of 12%.',
                permissionEvidence: 'bot added with owner consent', synthetic: false,
                consentId: 'consent-telegram', scopeId: '-100123',
                ingestedAt: '2026-12-20T00:00:00.000Z',
            }, {
                id: 'private-tg', sourceKind: 'telegram-consent', sourceLabel: 'chat',
                chatType: 'private',
                publishedAt: '2026-12-19T00:00:00.000Z', title: 'Private message',
                body: 'ACME profit growth of 12%.',
                permissionEvidence: 'old note', synthetic: false,
                consentId: 'consent-telegram', scopeId: '-100123',
                ingestedAt: '2026-12-20T00:00:00.000Z',
            }],
        });
        const qUnproven = labDocumentQuarantine(telegramLegacy, telegramLegacy.documents[0], NOW);
        expect(qUnproven.state).toBe('telegram-chat-type-unproven');
        expect(qUnproven.resolution).toMatch(/Only if this is truly a group, supergroup or channel/);
        const qPrivate = labDocumentQuarantine(telegramLegacy, telegramLegacy.documents[1], NOW);
        expect(qPrivate.state).toBe('telegram-chat-type-unproven');
        expect(qPrivate.reason).toMatch(/private Telegram chat/);
        expect(qPrivate.resolution).toMatch(/No resolution: private Telegram content can never be used/);
        expect(qPrivate.actions).toEqual(['remove-from-research']);
        expect(usableLabDocuments(telegramLegacy, NOW)).toHaveLength(0);
    });

    it('re-consent + re-ingest resolution actually restores usability; original stays quarantined', () => {
        const store = storage();
        recordLabConsent(store, filingConsent());
        upsertLabRegistryEntry(store, { ticker: 'ACME', company: 'Acme Industries', aliases: ['Acme'], synthetic: false });
        appendLabRecord(store, 'documents', filingDoc('d1'));
        revokeLabConsent(store, {
            consentId: 'consent-filing', revokedAt: '2026-12-21T00:00:00.000Z', reason: 'withdrawn',
        });
        expect(usableLabDocuments(readLabRecords(store), NOW)).toHaveLength(0);
        // Resolution path: new consent, then re-ingest as a new record.
        recordLabConsent(store, filingConsent({
            id: 'consent-filing-2', recordedAt: '2026-12-22T00:00:00.000Z',
        }));
        appendLabRecord(store, 'documents', filingDoc('d1-reingested', {
            consentId: 'consent-filing-2', ingestedAt: '2026-12-22T12:00:00.000Z',
        }));
        const records = readLabRecords(store);
        expect(records.documents.map((d) => d.id)).toEqual(['d1', 'd1-reingested']);
        expect(usableLabDocuments(records, NOW).map((d) => d.id)).toEqual(['d1-reingested']);
        expect(labDocumentQuarantine(records, records.documents[0], NOW).state).toBe('revoked');
        const research = buildLabResearchDoc({
            id: 'r-after', createdAt: NOW, ticker: 'ACME',
            documents: usableLabDocuments(records, NOW), registry: effectiveLabRegistry(records),
        });
        appendLabRecord(store, 'researchDocs', research);
        expect(readLabRecords(store).researchDocs[0].documentIds).toEqual(['d1-reingested']);
    });
});
