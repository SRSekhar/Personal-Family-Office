import { describe, expect, it } from 'vitest';

import { computeCost, createUsageLedger, parseUsageLedger } from '../src/usage.js';

const PRICING = {
    modelId: 'test-model',
    inputPerMillionTokens: 500,
    outputPerMillionTokens: 1500,
    currency: 'USD',
    source: 'https://vendor.example.test/pricing',
    asOf: '2026-12-01T00:00:00Z',
};

describe('cost computation', () => {
    it('computes integer minor-unit cost from caller-supplied pricing', () => {
        // 1,000,000 input tokens at 500 + 1,000,000 output at 1500 = 2000 minor units.
        expect(computeCost(1_000_000, 1_000_000, PRICING)).toEqual({
            known: true,
            amountMinor: 2000,
            currency: 'USD',
        });
        // 1000 input tokens at 500/million = 0.5 -> rounds half-up to 1.
        expect(computeCost(1000, 0, PRICING)).toEqual({
            known: true,
            amountMinor: 1,
            currency: 'USD',
        });
    });

    it('reports unknown cost when no pricing is registered, never an estimate', () => {
        const cost = computeCost(1000, 1000, undefined);
        expect(cost.known).toBe(false);
        expect(cost.reason).toContain('unknown');
    });
});

describe('usage ledger', () => {
    it('appends records, recomputes totals and round-trips through a digest', () => {
        const ledger = createUsageLedger();
        ledger.record({
            at: '2026-12-01T00:00:00Z',
            providerKind: 'ollama',
            modelId: 'llama3.2',
            purpose: 'research',
            promptTokens: 100,
            completionTokens: 50,
            costKnown: false,
            requestDigest: 'a'.repeat(64),
        });
        const cost = computeCost(2_000_000, 1_000_000, PRICING);
        ledger.record({
            at: '2026-12-01T01:00:00Z',
            providerKind: 'bedrock',
            modelId: 'm',
            purpose: 'research',
            promptTokens: 2_000_000,
            completionTokens: 1_000_000,
            costKnown: true,
            costAmountMinor: cost.amountMinor,
            costCurrency: cost.currency,
            requestDigest: 'b'.repeat(64),
        });
        const totals = ledger.totals();
        expect(totals.records).toBe(2);
        expect(totals.promptTokens).toBe(2_000_100);
        expect(totals.completionTokens).toBe(1_000_050);
        expect(totals.costKnownRecords).toBe(1);
        expect(totals.costUnknownRecords).toBe(1);
        expect(totals.costByCurrency).toEqual({ USD: 2500 });
        const parsed = parseUsageLedger(ledger.serialize());
        expect(parsed.totals()).toEqual(totals);
    });

    it('refuses tampered ledgers, duplicate ids and unknown-cost records carrying cost fields', () => {
        const ledger = createUsageLedger();
        const serialized = ledger.serialize();
        expect(() => parseUsageLedger({ ...serialized, digest: '0'.repeat(64) })).toThrow('digest');
        const first = ledger.record({
            id: 'fixed-id',
            at: '2026-12-01T00:00:00Z',
            providerKind: 'local',
            modelId: 'pfo-local-stub',
            purpose: 'research',
            promptTokens: 0,
            completionTokens: 0,
            costKnown: false,
            requestDigest: 'c'.repeat(64),
        });
        expect(first.id).toBe('fixed-id');
        expect(() =>
            ledger.record({
                id: 'fixed-id',
                at: '2026-12-01T00:00:00Z',
                providerKind: 'local',
                modelId: 'pfo-local-stub',
                purpose: 'research',
                promptTokens: 0,
                completionTokens: 0,
                costKnown: false,
                requestDigest: 'c'.repeat(64),
            }),
        ).toThrow('already exists');
        expect(() =>
            ledger.record({
                at: '2026-12-01T00:00:00Z',
                providerKind: 'local',
                modelId: 'pfo-local-stub',
                purpose: 'research',
                promptTokens: 0,
                completionTokens: 0,
                costKnown: false,
                costAmountMinor: 5,
                requestDigest: 'c'.repeat(64),
            }),
        ).toThrow('unknown cost');
    });
});
