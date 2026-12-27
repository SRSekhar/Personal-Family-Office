import { describe, expect, it, vi } from 'vitest';

import {
    assertWithinMonthlyLimit, buildMultiPerspectiveAnalysis, consentStateAt,
    createEvidenceRecord, createGeminiLabTransport, createResearchDocument,
    criticReview, estimateCostUsd, extractClaims, fetchXDocuments,
    ingestOfficialFiling, ingestOwnerDocument, mapTelegramBotDocuments,
    mapXApiDocuments, monthSpendUsd, parsePermittedRssFeed, removeRegistryEntry,
    runCostCheckedLabCall, syntheticFixtureDocuments, upsertRegistryEntry,
    validateConsentRecord, validateRegistry,
} from '../src/index.js';
import type { ConsentRecord } from '../src/index.js';

const AT = '2026-12-20T00:00:00.000Z';
const consentFor = (sourceKind: ConsentRecord['sourceKind'], scopeId: string,
    overrides: Partial<ConsentRecord> = {}): ConsentRecord => ({
    id: `consent-${sourceKind}-${scopeId}`, sourceKind, scopeId, consentedBy: 'owner',
    recordedAt: '2026-12-01T00:00:00.000Z', expiresAt: '2027-12-01T00:00:00.000Z',
    permittedUses: ['ingestion', 'research-analysis', 'ai-commentary'],
    evidence: 'permission recorded', status: 'active', revokedAt: null,
    revocationReason: null, ...overrides,
});
const filingConsent = consentFor('official-filing', 'exchange-filings');

const pricing = { inputUsdPerMillionTokens: 0.25, outputUsdPerMillionTokens: 1.5, pricingSource: 'owner-entered test price list' };
const gate = { kind: 'gemini' as const, ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'GEMINI_API_KEY' };
const doc = ingestOfficialFiling({
    id: 'filing-1', sourceLabel: 'Example exchange filing', publishedAt: '2026-12-01',
    title: 'Acme results', body: 'ACME revenue growth of 12% with dividend and strong profit.',
    consent: filingConsent, scopeId: 'exchange-filings', at: AT,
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
            ledger, documents: [doc], maxOutputTokens: 100_000, transport, consents: [filingConsent],
        })).rejects.toThrow(/exceeds remaining/);
        expect(transport).not.toHaveBeenCalled();
    });
    it('records actual usage when within limit; gated config refuses', async () => {
        const transport = vi.fn(() => Promise.resolve({ text: 'Advisory note.', promptTokens: 1000, completionTokens: 500 }));
        const out = await runCostCheckedLabCall({
            id: 'c2', at: '2026-12-20T00:00:00.000Z', config: gate, model: 'm', pricing,
            ledger: [], documents: [doc], maxOutputTokens: 1000, transport, consents: [filingConsent],
        });
        expect(out.entry.costUsd).toBeCloseTo((1000 * 0.25 + 500 * 1.5) / 1e6);
        await expect(runCostCheckedLabCall({
            id: 'c3', at: '2026-12-20T00:00:00.000Z',
            config: { ...gate, ownerApprovedActivation: false }, model: 'm', pricing,
            ledger: [], documents: [doc], maxOutputTokens: 10, transport, consents: [filingConsent],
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
        const rssConsent = consentFor('rss-permitted', 'feed-1');
        const docs = parsePermittedRssFeed(xml, { idPrefix: 'rss', sourceLabel: 'permitted feed', consent: rssConsent, scopeId: 'feed-1', at: AT });
        expect(docs[0].title).toBe('Acme & growth');
        expect(docs[0].permissionEvidence).toBe('permission recorded');
        expect(docs[0].consentId).toBe(rssConsent.id);
        expect(() => parsePermittedRssFeed('<rss></rss>', { idPrefix: 'r', sourceLabel: 's', consent: rssConsent, scopeId: 'feed-1', at: AT })).toThrow(/no items/);
    });
});

describe('X and Telegram consent adapters', () => {
    const consent = consentFor('x-api-permitted', 'acct-1', { evidence: 'X API paid tier approved' });
    it('maps official X payload only with matching consent', async () => {
        const payload = { data: [{ id: '42', text: 'ACME growth', created_at: '2026-12-01T00:00:00.000Z', author_id: 'acct-1' }] };
        expect(mapXApiDocuments(payload, { consent, accountScope: 'acct-1', at: AT })[0].sourceKind).toBe('x-api-permitted');
        expect(() => mapXApiDocuments(payload, { consent, accountScope: 'other', at: AT })).toThrow(/does not cover/);
        expect(() => mapXApiDocuments({ scraped: [] }, { consent, accountScope: 'acct-1', at: AT })).toThrow(/official API v2/);
        await expect(fetchXDocuments(null, { consent, accountScope: 'acct-1', at: AT })).rejects.toThrow(/paid tier/);
    });
    it('Telegram: consented chat only, other chats refused unread', () => {
        const updates = [{ message: { message_id: 1, date: 1764547200, chat: { id: -100, type: 'supergroup' }, text: 'ACME dividend' } }];
        const consents = [consentFor('telegram-consent', '-100', { consentedBy: 'chat owner', evidence: 'bot added with consent' })];
        expect(mapTelegramBotDocuments(updates, { consents, at: AT })[0].sourceKind).toBe('telegram-consent');
        expect(() => mapTelegramBotDocuments(updates, { consents: [], at: AT })).toThrow(/refused unread/);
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

describe('source consent expiry, revocation and permitted uses (wave D3)', () => {
    const AT = '2026-12-20T00:00:00.000Z';
    it('validates consent shape: expiry mandatory, uses known, revocation coherent', () => {
        const base = consentFor('x-api-permitted', 'acct-1');
        expect(validateConsentRecord(base).status).toBe('active');
        expect(() => validateConsentRecord({ ...base, expiresAt: base.recordedAt })).toThrow(/expiresAt/);
        expect(() => validateConsentRecord({ ...base, permittedUses: [] })).toThrow(/permittedUses/);
        expect(() => validateConsentRecord({ ...base, status: 'revoked' })).toThrow(/revokedAt/);
        expect(consentStateAt(base, AT)).toBe('active');
        expect(consentStateAt(base, '2027-12-01T00:00:00.000Z')).toBe('expired');
        expect(consentStateAt({ ...base, status: 'revoked', revokedAt: '2026-12-15T00:00:00.000Z', revocationReason: 'withdrawn' }, AT)).toBe('revoked');
    });
    it('expired/revoked X consent refuses before transport runs', async () => {
        const transport = vi.fn(() => Promise.resolve({ data: [] }));
        const expired = consentFor('x-api-permitted', 'acct-1', { expiresAt: '2026-12-10T00:00:00.000Z' });
        await expect(fetchXDocuments(transport, { consent: expired, accountScope: 'acct-1', at: AT }))
            .rejects.toThrow(/expired/);
        const revoked = consentFor('x-api-permitted', 'acct-1', {
            status: 'revoked', revokedAt: '2026-12-15T00:00:00.000Z', revocationReason: 'withdrawn',
        });
        await expect(fetchXDocuments(transport, { consent: revoked, accountScope: 'acct-1', at: AT }))
            .rejects.toThrow(/revoked/);
        expect(transport).not.toHaveBeenCalled();
    });
    it('Telegram private chats refused even with consent; expired consent refused unread', () => {
        const privateUpdates = [{ message: { message_id: 1, date: 1764547200, chat: { id: 42, type: 'private' }, text: 'secret' } }];
        const consents = [consentFor('telegram-consent', '42')];
        expect(() => mapTelegramBotDocuments(privateUpdates, { consents, at: AT })).toThrow(/Private Telegram/);
        // Missing/unknown chat type is unproven, never assumed group.
        const untyped = [{ message: { message_id: 1, date: 1764547200, chat: { id: 42 }, text: 'secret' } }];
        expect(() => mapTelegramBotDocuments(untyped, { consents, at: AT })).toThrow(/chat type is missing/);
        const groupUpdates = [{ message: { message_id: 1, date: 1764547200, chat: { id: -100, type: 'supergroup' }, text: 'ACME' } }];
        const expired = [consentFor('telegram-consent', '-100', { expiresAt: '2026-12-10T00:00:00.000Z' })];
        expect(() => mapTelegramBotDocuments(groupUpdates, { consents: expired, at: AT })).toThrow(/expired/);
    });
    it('hosted AI call refuses documents whose consent lacks ai-commentary use', async () => {
        const transport = vi.fn(() => Promise.resolve({ text: 'Note.', promptTokens: 1, completionTokens: 1 }));
        const noAi = consentFor('official-filing', 'exchange-filings', {
            permittedUses: ['ingestion', 'research-analysis'],
        });
        const filing = ingestOfficialFiling({
            id: 'filing-no-ai', sourceLabel: 'filing', publishedAt: '2026-12-01',
            title: 'Acme', body: 'ACME growth.', consent: noAi, scopeId: 'exchange-filings', at: AT,
        });
        await expect(runCostCheckedLabCall({
            id: 'c-no-ai', at: AT, config: gate, model: 'm', pricing, ledger: [],
            documents: [filing], maxOutputTokens: 10, transport, consents: [noAi],
        })).rejects.toThrow(/does not permit ai-commentary/);
        await expect(runCostCheckedLabCall({
            id: 'c-no-consent', at: AT, config: gate, model: 'm', pricing, ledger: [],
            documents: [filing], maxOutputTokens: 10, transport,
        })).rejects.toThrow(/not supplied/);
        expect(transport).not.toHaveBeenCalled();
    });
});

describe('ticker relevance: research and AI context (wave G2)', () => {
    const zeta = ingestOfficialFiling({
        id: 'filing-zeta', sourceLabel: 'Example exchange filing', publishedAt: '2026-12-01',
        title: 'Zeta results', body: 'ZETA revenue growth of 99% with strong profit.',
        consent: filingConsent, scopeId: 'exchange-filings', at: AT,
    });

    it('multi-perspective analysis excludes irrelevant documents and names them', () => {
        const analysis = buildMultiPerspectiveAnalysis({
            ticker: 'ACME', documents: [doc, zeta], registry,
        });
        expect(analysis.documentIds).toEqual(['filing-1']);
        expect(analysis.excludedDocumentIds).toEqual(['filing-zeta']);
        // The unrelated 99% claim is not evidence for ACME.
        expect(analysis.evidence.map((e) => e.claimValue)).not.toContain('99%');
        expect(criticReview(analysis).verdict).toBe('usable-with-caution');
        expect(criticReview(analysis).findings.join(' '))
            .toMatch(/1 document\(s\) excluded for not mentioning ACME \(filing-zeta\)/);
    });

    it('analysis with no relevant document, or unregistered ticker, is refused', () => {
        expect(() => buildMultiPerspectiveAnalysis({
            ticker: 'ACME', documents: [zeta], registry,
        })).toThrow(/No permitted document mentions ACME[\s\S]*"Zeta results"/);
        expect(() => buildMultiPerspectiveAnalysis({
            ticker: 'NOPE', documents: [doc], registry,
        })).toThrow(/not in the registry/);
    });

    it('hosted AI call refuses irrelevant documents before transport when ticker-scoped', async () => {
        const transport = vi.fn(() => Promise.resolve({ text: 'Note.', promptTokens: 1, completionTokens: 1 }));
        await expect(runCostCheckedLabCall({
            id: 'c-irrelevant', at: AT, config: gate, model: 'm', pricing, ledger: [],
            documents: [doc, zeta], maxOutputTokens: 10, transport,
            consents: [filingConsent], ticker: 'ACME', registry,
        })).rejects.toThrow(/does not mention ACME/);
        // Ticker without registry cannot prove relevance: refused.
        await expect(runCostCheckedLabCall({
            id: 'c-half-scoped', at: AT, config: gate, model: 'm', pricing, ledger: [],
            documents: [doc], maxOutputTokens: 10, transport,
            consents: [filingConsent], ticker: 'ACME',
        })).rejects.toThrow(/ticker and registry together/);
        expect(transport).not.toHaveBeenCalled();
        const out = await runCostCheckedLabCall({
            id: 'c-relevant', at: AT, config: gate, model: 'm', pricing, ledger: [],
            documents: [doc], maxOutputTokens: 10, transport,
            consents: [filingConsent], ticker: 'ACME', registry,
        });
        expect(out.commentary).toBe('Note.');
        expect(transport).toHaveBeenCalledTimes(1);
    });
});
