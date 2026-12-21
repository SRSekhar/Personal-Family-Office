import { describe, expect, it, vi } from 'vitest';

import {
    assertWithinMonthlyLimit, buildMultiPerspectiveAnalysis, createEvidenceRecord,
    createGeminiLabTransport, createResearchDocument, criticReview, estimateCostUsd,
    extractClaims, fetchXDocuments, ingestOfficialFiling, ingestOwnerDocument,
    mapTelegramBotDocuments, mapXApiDocuments, monthSpendUsd, parsePermittedRssFeed,
    removeRegistryEntry, runCostCheckedLabCall, syntheticFixtureDocuments,
    upsertRegistryEntry, validateRegistry,
} from '../src/index.js';

const pricing = { inputUsdPerMillionTokens: 0.25, outputUsdPerMillionTokens: 1.5, pricingSource: 'owner-entered test price list' };
const gate = { kind: 'gemini' as const, ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'GEMINI_API_KEY' };
const doc = ingestOfficialFiling({
    id: 'filing-1', sourceLabel: 'Example exchange filing', publishedAt: '2026-12-01',
    title: 'Acme results', body: 'ACME revenue growth of 12% with dividend and strong profit.', permissionEvidence: 'exchange filing reference recorded',
});
const registry = [{ ticker: 'ACME', companyName: 'Acme Industries', aliases: ['Acme'] }];

describe('cost tracking and hard monthly limit', () => {
    it('estimates from owner-supplied pricing only', () => {
        expect(estimateCostUsd(pricing, 1_000_000, 1_000_000)).toBeCloseTo(1.75);
        expect(() => estimateCostUsd({ ...pricing, pricingSource: '' }, 1, 1)).toThrow(/pricingSource/);
    });
    it('refuses pre-call when estimate exceeds remaining limit; transport never runs', async () => {
        const ledger = [{ id: 'e1', at: '2026-12-02T00:00:00.000Z', provider: 'gemini', model: 'm', promptTokens: 1, completionTokens: 1, costUsd: 4.99, estimatedBeforeCallUsd: 4.99 }];
        expect(monthSpendUsd(ledger, '2026-12-20')).toBeCloseTo(4.99);
        expect(() => assertWithinMonthlyLimit(gate, ledger, 0.02, '2026-12-20')).toThrow(/exceeds remaining/);
        const transport = vi.fn(() => Promise.resolve({ text: 'x', promptTokens: 1, completionTokens: 1 }));
        await expect(runCostCheckedLabCall({
            id: 'c1', at: '2026-12-20T00:00:00.000Z', config: gate, model: 'm', pricing,
            ledger, documents: [doc], maxOutputTokens: 100_000, transport,
        })).rejects.toThrow(/exceeds remaining/);
        expect(transport).not.toHaveBeenCalled();
    });
    it('records actual usage when within limit; gated config refuses', async () => {
        const transport = vi.fn(() => Promise.resolve({ text: 'Advisory note.', promptTokens: 1000, completionTokens: 500 }));
        const out = await runCostCheckedLabCall({
            id: 'c2', at: '2026-12-20T00:00:00.000Z', config: gate, model: 'm', pricing,
            ledger: [], documents: [doc], maxOutputTokens: 1000, transport,
        });
        expect(out.entry.costUsd).toBeCloseTo((1000 * 0.25 + 500 * 1.5) / 1e6);
        await expect(runCostCheckedLabCall({
            id: 'c3', at: '2026-12-20T00:00:00.000Z',
            config: { ...gate, ownerApprovedActivation: false }, model: 'm', pricing,
            ledger: [], documents: [doc], maxOutputTokens: 10, transport,
        })).rejects.toThrow(/Paid activation off/);
    });
});

describe('Gemini adapter', () => {
    it('pins host, sends store:false, reads key from env only', async () => {
        const fetchImpl = vi.fn(() => Promise.resolve(new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Note.' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }), { status: 200 })));
        const transport = createGeminiLabTransport({ model: 'gemini-test', fetchImpl: fetchImpl, envImpl: { GEMINI_API_KEY: 'test-key' } });
        await expect(transport('prompt', { maxOutputTokens: 100 })).resolves.toEqual({ text: 'Note.', promptTokens: 10, completionTokens: 5 });
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toContain('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
        expect((JSON.parse(init.body as string) as { store: boolean }).store).toBe(false);
        expect(() => createGeminiLabTransport({ model: 'm', keyEnvVar: 'OTHER' })).toThrow(/GEMINI_API_KEY/);
        const noKey = createGeminiLabTransport({ model: 'm', fetchImpl: fetchImpl, envImpl: {} });
        await expect(noKey('p', { maxOutputTokens: 10 })).rejects.toThrow(/absent/);
    });
});

describe('permitted ingestion', () => {
    it('owner and official documents ingest with provenance', () => {
        expect(ingestOwnerDocument({ id: 'o1', sourceLabel: 'owner file', publishedAt: '2026-12-01', title: 'Note', body: 'ACME note.' }).synthetic).toBe(false);
        expect(doc.sourceKind).toBe('official-filing');
    });
    it('parses permitted RSS with evidence; empty feed refused', () => {
        const xml = '<rss><channel><item><title>Acme &amp; growth</title><description>ACME profit growth 10%</description><pubDate>Mon, 01 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>';
        const docs = parsePermittedRssFeed(xml, { idPrefix: 'rss', sourceLabel: 'permitted feed', permissionEvidence: 'feed terms recorded' });
        expect(docs[0].title).toBe('Acme & growth');
        expect(docs[0].permissionEvidence).toBe('feed terms recorded');
        expect(() => parsePermittedRssFeed('<rss></rss>', { idPrefix: 'r', sourceLabel: 's', permissionEvidence: 'e' })).toThrow(/no items/);
    });
});

describe('X and Telegram consent adapters', () => {
    const consent = { scopeId: 'acct-1', consentedBy: 'owner', recordedAt: '2026-12-01', evidence: 'X API paid tier approved' };
    it('maps official X payload only with matching consent', async () => {
        const payload = { data: [{ id: '42', text: 'ACME growth', created_at: '2026-12-01T00:00:00.000Z', author_id: 'acct-1' }] };
        expect(mapXApiDocuments(payload, { consent, accountScope: 'acct-1' })[0].sourceKind).toBe('x-api-permitted');
        expect(() => mapXApiDocuments(payload, { consent, accountScope: 'other' })).toThrow(/does not cover/);
        expect(() => mapXApiDocuments({ scraped: [] }, { consent, accountScope: 'acct-1' })).toThrow(/official API v2/);
        await expect(fetchXDocuments(null, { consent, accountScope: 'acct-1' })).rejects.toThrow(/paid tier/);
    });
    it('Telegram: consented chat only, other chats refused unread', () => {
        const updates = [{ message: { message_id: 1, date: 1764547200, chat: { id: -100 }, text: 'ACME dividend' } }];
        const consents = [{ scopeId: '-100', consentedBy: 'chat owner', recordedAt: '2026-12-01', evidence: 'bot added with consent' }];
        expect(mapTelegramBotDocuments(updates, { consents })[0].sourceKind).toBe('telegram-consent');
        expect(() => mapTelegramBotDocuments(updates, { consents: [] })).toThrow(/refused unread/);
    });
});

describe('registry, evidence, perspectives, critic, research doc', () => {
    it('registry upsert/remove with duplicate refusal', () => {
        const next = upsertRegistryEntry(registry, { ticker: 'zeta', companyName: 'Zeta Ltd', aliases: [] });
        expect(next.map((e) => e.ticker)).toEqual(['ACME', 'ZETA']);
        expect(removeRegistryEntry(next, 'ZETA')).toHaveLength(1);
        expect(() => validateRegistry([...registry, ...registry])).toThrow(/Duplicate/);
    });
    it('evidence record carries provenance; filing verifies claim', () => {
        const claim = extractClaims(doc)[0];
        const record = createEvidenceRecord('ev-1', claim, [doc]);
        expect(record.status).toBe('verified');
        expect(record.provenance[0].sourceKind).toBe('official-filing');
    });
    it('multi-perspective + critic; synthetic refused for ideas', () => {
        const analysis = buildMultiPerspectiveAnalysis({ ticker: 'ACME', documents: [doc], registry });
        expect(analysis.perspectives.map((p) => p.perspective)).toEqual(['fundamental', 'technical', 'contrarian']);
        expect(criticReview(analysis).verdict).toBe('usable-with-caution');
        const research = createResearchDocument({ id: 'rd-1', createdAt: '2026-12-20T00:00:00.000Z', analysis });
        expect(research.advisoryOnly).toBe(true);
        const synthetic = buildMultiPerspectiveAnalysis({
            ticker: 'ACME', documents: syntheticFixtureDocuments(),
            registry: [{ ticker: 'ACME', companyName: 'Acme Synthetic Industries', aliases: [] }],
        });
        expect(criticReview(synthetic).verdict).toBe('refused');
        expect(() => createResearchDocument({
            id: 'rd-2', createdAt: '2026-12-20T00:00:00.000Z', analysis: synthetic,
            idea: {
                id: 'i1', ticker: 'ACME', thesis: 't', sources: ['s'], assumptions: ['a'],
                risks: ['r'], counterarguments: ['c'], evidenceStatus: 'unverified',
            },
        })).toThrow(/Critic refused/);
    });
});
