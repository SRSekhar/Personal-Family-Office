import { describe, expect, it } from 'vitest';

import { assessSourceProvenance, type ResearchSourceDocument } from '../src/source-provenance.js';

// Synthetic documents only. Policy is explicit: as of 2026-01-20,
// max age 30 days, expected currency INR.
const policy = {
    asOf: '2026-01-20T00:00:00.000Z',
    maxAgeDays: 30,
    expectedCurrency: 'INR',
};
const mappings = [
    {
        instrumentId: 'instrument-1',
        ticker: 'SYN',
        companyName: 'Synthetic Industries',
        aliases: ['Synthetic'],
    },
    {
        instrumentId: 'instrument-2',
        ticker: 'OTH',
        companyName: 'Other Synthetic',
        aliases: ['Synthetic'],
    },
];
const doc = (overrides: Partial<ResearchSourceDocument> = {}): ResearchSourceDocument => ({
    id: 'doc-1',
    sourceKind: 'owner-provided',
    sourceLabel: 'Owner upload',
    publishedAt: '2026-01-15T00:00:00.000Z',
    title: 'Synthetic Industries update',
    body: 'Synthetic Industries reported revenue of ₹100 crore.',
    ...overrides,
});

describe('research source provenance assessment (closure P1)', () => {
    it('labels duplicate, stale, future-dated, unmapped and currency states', () => {
        const result = assessSourceProvenance(
            [
                doc(),
                doc({
                    id: 'doc-2',
                    title: '  synthetic industries   update ',
                    body: 'Synthetic Industries reported revenue of ₹100 crore.',
                }),
                doc({
                    id: 'doc-3',
                    publishedAt: '2025-01-01T00:00:00.000Z',
                    title: 'SYN old note',
                    body: 'SYN revenue was $5 million.',
                }),
                doc({
                    id: 'doc-4',
                    publishedAt: '2026-02-01T00:00:00.000Z',
                    title: 'Unrelated',
                    body: 'No company or currency here.',
                }),
            ],
            mappings,
            policy,
        );
        const [first, duplicate, stale, future] = result.documents;
        expect(first?.freshness).toBe('fresh');
        expect(first?.instrumentIds).toEqual(['instrument-1']);
        expect(first?.observedCurrencies).toEqual(['INR']);
        expect(first?.currencyStatus).toBe('matches-expected');
        expect(duplicate?.duplicateOf).toBe('doc-1');
        expect(result.duplicateDocumentIds).toEqual(['doc-2']);
        expect(stale?.freshness).toBe('stale');
        expect(stale?.currencyStatus).toBe('mismatch');
        expect(result.currencyMismatchDocumentIds).toEqual(['doc-3']);
        expect(future?.freshness).toBe('future-dated');
        expect(future?.instrumentIds).toEqual([]);
        expect(future?.currencyStatus).toBe('unknown');
        expect(result.unmappedDocumentIds).toContain('doc-4');
        expect(result.staleDocumentIds).toEqual(['doc-3', 'doc-4']);
    });

    it('ambiguous aliases are reported, never guessed to an instrument', () => {
        const result = assessSourceProvenance(
            [
                doc({
                    title: 'Synthetic sector note',
                    body: 'Synthetic demand rose; amounts in INR.',
                }),
            ],
            mappings,
            policy,
        );
        expect(result.documents[0]?.ambiguousMentions).toEqual(['synthetic']);
        expect(result.documents[0]?.instrumentIds).toEqual([]);
    });

    it('fails closed on missing policy, duplicate ids and duplicate mappings', () => {
        expect(() =>
            assessSourceProvenance([doc()], mappings, { ...policy, maxAgeDays: 0 }),
        ).toThrow(/maxAgeDays/);
        expect(() => assessSourceProvenance([doc(), doc()], mappings, policy)).toThrow(
            /Duplicate research source document id/,
        );
        expect(() =>
            assessSourceProvenance(
                [doc()],
                [
                    mappings[0] as (typeof mappings)[number],
                    mappings[0] as (typeof mappings)[number],
                ],
                policy,
            ),
        ).toThrow(/Duplicate instrument mapping/);
        expect(() => assessSourceProvenance([], mappings, policy)).toThrow(/At least one/);
    });
});
