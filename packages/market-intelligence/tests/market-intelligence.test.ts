import { describe, expect, it } from 'vitest';

import {
    analyzeSentiment,
    attributeVirtualPortfolio,
    createInvestmentIdea,
    detectWarnings,
    extractClaims,
    extractMentions,
    ingestDocument,
    labProviderGateStatus,
    requestAdvisoryCommentary,
    syntheticFixtureDocuments,
    SYNTHETIC_REGISTRY,
    verifyEvidence,
} from '../src/index.js';

const filing = (): ReturnType<typeof ingestDocument> =>
    ingestDocument({
        id: 'f1', sourceKind: 'official-filing', sourceLabel: 'Exchange filing',
        publishedAt: '2026-01-15', title: 'Acme Synthetic Industries results',
        body: 'ACME revenue growth of 12% and profit of ₹50 crore. Dividend declared.', permissionEvidence: 'exchange filing reference recorded',
    });

describe('ingestion contracts', () => {
    it('refuses scraped/private/unknown sources', () => {
        for (const sourceKind of ['scraped', 'telegram-private', 'unknown', 'x-scraped']) {
            expect(() => ingestDocument({
                id: 'x', sourceKind, sourceLabel: 's', publishedAt: '2026-01-01',
                title: 't', body: 'b',
            })).toThrow(/not permitted/);
        }
    });
    it('refuses publishedAt after ingestedAt (never falsified to ingest time)', () => {
        expect(() => ingestDocument({
            id: 'x', sourceKind: 'owner-provided', sourceLabel: 's',
            publishedAt: '2026-01-02T00:00:00.000Z', ingestedAt: '2026-01-01T00:00:00.000Z',
            title: 't', body: 'b',
        })).toThrow(/publishedAt is after ingestedAt/);
        const doc = ingestDocument({
            id: 'y', sourceKind: 'owner-provided', sourceLabel: 's',
            publishedAt: '2025-12-31T00:00:00.000Z', ingestedAt: '2026-01-01T00:00:00.000Z',
            title: 't', body: 'b',
        });
        expect(doc.publishedAt).not.toBe(doc.ingestedAt);
    });
    it('requires consent evidence for X, Telegram and licensed feeds', () => {
        for (const sourceKind of ['x-api-permitted', 'telegram-consent', 'licensed-feed']) {
            expect(() => ingestDocument({
                id: 'x', sourceKind, sourceLabel: 's', publishedAt: '2026-01-01',
                title: 't', body: 'b',
            })).toThrow(/permission\/consent evidence/);
            expect(ingestDocument({
                id: 'x', sourceKind, sourceLabel: 's', publishedAt: '2026-01-01',
                title: 't', body: 'b', permissionEvidence: 'owner-consent-record-1',
            }).permissionEvidence).toBe('owner-consent-record-1');
        }
    });
});

describe('extraction, sentiment, claims, warnings', () => {
    it('extracts ticker/company mentions from registry', () => {
        const mentions = extractMentions(filing(), SYNTHETIC_REGISTRY);
        expect(mentions[0]?.ticker).toBe('ACME');
        expect(mentions[0]?.occurrences).toBeGreaterThanOrEqual(2);
    });
    it('deterministic sentiment with disclaimer', () => {
        const s = analyzeSentiment(filing());
        expect(s.label).toBe('positive');
        expect(s.method).toBe('deterministic-lexicon-v1');
    });
    it('extracts unverified numeric claims', () => {
        const claims = extractClaims(filing());
        expect(claims.some((c) => c.kind === 'percentage' && c.valueText.includes('12'))).toBe(true);
        expect(claims.length).toBeGreaterThan(0);
    });
    it('flags manipulation, urgency, catalyst and synthetic source', () => {
        const docs = syntheticFixtureDocuments();
        const zeta = docs[1] as (typeof docs)[number];
        const warnings = detectWarnings(zeta, analyzeSentiment(zeta));
        const kinds = warnings.map((w) => w.kind);
        expect(kinds).toContain('guaranteed-return-claim');
        expect(kinds).toContain('urgency-pressure');
        expect(kinds).toContain('unverifiable-source');
    });
});

describe('evidence verification', () => {
    it('primary source verifies; synthetic never does', () => {
        const claim = extractClaims(filing())[0] as ReturnType<typeof extractClaims>[number];
        expect(verifyEvidence(claim, [filing()]).status).toBe('verified');
        expect(verifyEvidence(claim, syntheticFixtureDocuments()).status).toBe('refused');
        const blog = ingestDocument({
            id: 'b', sourceKind: 'rss-permitted', sourceLabel: 'Blog A',
            publishedAt: '2026-01-15', title: 't', body: 'ACME growth 12%', permissionEvidence: 'feed terms recorded',
        });
        expect(verifyEvidence(claim, [blog]).status).toBe('unverified');
        const blog2 = { ...blog, id: 'b2', sourceLabel: 'Blog B' };
        expect(verifyEvidence(claim, [blog, blog2]).status).toBe('corroborated');
    });
});

describe('ideas', () => {
    it('requires sources, assumptions, risks, counterarguments', () => {
        const base = {
            id: 'i1', ticker: 'ACME', thesis: 'Growth thesis',
            sources: ['filing f1'], assumptions: ['demand holds'],
            risks: ['valuation'], counterarguments: ['growth may slow'],
            evidenceStatus: 'verified' as const,
        };
        expect(createInvestmentIdea(base).advisoryOnly).toBe(true);
        for (const field of ['sources', 'assumptions', 'risks', 'counterarguments'] as const) {
            expect(() => createInvestmentIdea({ ...base, [field]: [] })).toThrow(/requires non-empty/);
        }
        expect(() => createInvestmentIdea({ ...base, evidenceStatus: 'refused' })).toThrow(/refused/);
    });
});

describe('virtual portfolio attribution', () => {
    it('attributes gains in paise; unpriced stays unavailable', () => {
        const report = attributeVirtualPortfolio(
            [
                { ticker: 'ACME', quantity: 10, entryPricePaise: 10000, ideaId: 'i1' },
                { ticker: 'ZETA', quantity: 5, entryPricePaise: 20000, ideaId: null },
            ],
            { ACME: 12000 },
        );
        expect(report.simulation).toBe(true);
        expect(report.rows[0]?.gainPaise).toBe(20000);
        expect(report.rows[0]?.contributionFraction).toBe(1);
        expect(report.rows[1]?.valuePaise).toBeNull();
        expect(report.unpricedPositions).toBe(1);
    });
    it('refuses non-integer paise', () => {
        expect(() => attributeVirtualPortfolio(
            [{ ticker: 'ACME', quantity: 1, entryPricePaise: 10.5, ideaId: null }], {},
        )).toThrow(/integer paise/);
    });
});

describe('provider gates', () => {
    it('hosted providers gated until all three gates pass; ollama local', () => {
        for (const kind of ['gemini', 'muse', 'claude'] as const) {
            expect(labProviderGateStatus({
                kind, ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null,
            }).activationReady).toBe(false);
            const pinned = { gemini: 'GEMINI_API_KEY', muse: 'MODEL_API_KEY', claude: 'ANTHROPIC_API_KEY' }[kind];
            expect(labProviderGateStatus({
                kind, ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: pinned,
            }).activationReady).toBe(true);
            expect(labProviderGateStatus({
                kind, ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'PATH',
            }).activationReady).toBe(false);
            // A credential value in place of an env-var name fails the gate.
            expect(labProviderGateStatus({
                kind, ownerApprovedActivation: true, monthlySpendLimitUsd: 5, keyEnvVar: 'sk-live-secret',
            }).activationReady).toBe(false);
        }
        expect(labProviderGateStatus({
            kind: 'ollama', ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null,
        }).activationReady).toBe(true);
    });
    it('commentary refuses without gates or transport; advisory only with both', async () => {
        const gated = { kind: 'muse' as const, ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null };
        await expect(requestAdvisoryCommentary(gated, [filing()], () => Promise.resolve('x'))).rejects.toThrow(/Paid activation off/);
        const open = { kind: 'ollama' as const, ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null };
        await expect(requestAdvisoryCommentary(open, [filing()], null)).rejects.toThrow(/no network calls/);
        const result = await requestAdvisoryCommentary(open, [filing()], () => Promise.resolve('advisory text'));
        expect(result.advisoryOnly).toBe(true);
    });
    it('ticker-scoped commentary refuses irrelevant documents before transport (wave G2)', async () => {
        const open = { kind: 'ollama' as const, ownerApprovedActivation: false, monthlySpendLimitUsd: null, keyEnvVar: null };
        const unrelated = ingestDocument({
            id: 'f2', sourceKind: 'official-filing', sourceLabel: 'Exchange filing',
            publishedAt: '2026-01-15', title: 'Zeta Example Limited results',
            body: 'ZETA revenue growth of 99%.', permissionEvidence: 'exchange filing reference recorded',
        });
        let called = false;
        const transport = (): Promise<string> => { called = true; return Promise.resolve('advisory text'); };
        await expect(requestAdvisoryCommentary(open, [filing(), unrelated], transport, {
            ticker: 'ACME', registry: SYNTHETIC_REGISTRY,
        })).rejects.toThrow(/does not mention ACME/);
        expect(called).toBe(false);
        const result = await requestAdvisoryCommentary(open, [filing()], transport, {
            ticker: 'ACME', registry: SYNTHETIC_REGISTRY,
        });
        expect(result.advisoryOnly).toBe(true);
        expect(called).toBe(true);
    });
});
