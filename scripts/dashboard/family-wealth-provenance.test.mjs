import { beforeAll, describe, expect, it } from 'vitest';

import { buildFamilyWealthProvenance } from './family-wealth-provenance.mjs';

// Stored-record fixtures (synthetic, no household data). One member,
// one brokerage account linked to the ledger account, one equity
// purchase (10 @ ₹2,000) valued at ₹2,200 on the as-of date, cash
// opened at ₹70,000 leaving ₹50,000 after the purchase, a verified
// manual asset of ₹10,000 (1,000,000 paise) and a verified liability
// of ₹4,000 (400,000 paise).
// Hand-computed verified net worth: holdings ₹22,000 + cash ₹50,000
// + manual ₹10,000 − liability ₹4,000 = ₹78,000 = 7,800,000 paise.
function storedRecord(overrides = {}) {
    return {
        record: {
            format: 'pfo-family-wealth-record-v1',
            version: 1,
            recordId: 'family-test-1',
            recordedAt: '2026-12-01T10:00:00.000Z',
            asOf: '2026-11-30T00:00:00.000Z',
            currency: 'INR',
            members: [{ id: 'm1', name: 'Self', relationship: 'self' }],
            institutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
            accounts: [{
                id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }],
            manualHoldings: [{
                id: 'manual-1', memberId: 'm1', assetClass: 'real-estate',
                description: 'Test flat', valueMinorUnits: 1_000_000,
                ownershipBasis: 'actual', valuationBasis: 'verified',
                valuationSource: 'Synthetic test deed',
                asOf: '2026-11-30T00:00:00.000Z',
                recordedAt: '2026-12-01T10:00:00.000Z',
            }],
            liabilities: [{
                memberId: 'm1', description: 'Test loan',
                amountMinorUnits: 400_000, basis: 'verified',
            }],
            ...overrides,
        },
        updatedAt: '2026-12-01T10:00:00.000Z',
    };
}

function workspacePayload(overrides = {}) {
    return {
        schemaVersion: 16,
        currency: 'INR',
        investmentAccounts: [
            { id: 'acct-1', name: 'Brokerage', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
        ],
        investmentInstruments: [
            { id: 'inst-1', name: 'Equity', type: 'Equity', currency: 'INR' },
        ],
        investmentTransactions: [
            { id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
                cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                unitPrice: { amount: 2000, currency: 'INR' },
                date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                cashAccountId: 'cash-1' },
        ],
        investmentValuations: [
            { instrumentId: 'inst-1', price: { amount: 2200, currency: 'INR' },
                asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                sourceType: 'manual', sourceName: 'Test valuation' },
        ],
        investmentCashAccounts: [
            { id: 'cash-1', investmentAccountId: 'acct-1', name: 'Brokerage cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
        ],
        investmentCashMovements: [
            { id: 'mov-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
                amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
        ],
        investmentCashTransfers: [],
        investmentCashStatements: [],
        investmentExposureClassifications: [],
        investmentCorporateActions: [],
        familyLiabilities: [],
        accountLinks: [{
            id: '11111111-1111-4111-8111-111111111111',
            familyAccountId: 'acct-1', investmentAccountId: 'acct-1',
            linkedAt: '2026-10-01T00:00:00.000Z', linkedBy: 'operator',
            status: 'linked',
            history: [{ at: '2026-10-01T00:00:00.000Z', by: 'operator', action: 'linked' }],
        }],
        ...overrides,
    };
}

describe('family-wealth provenance serve object (WP30-08)', () => {
    // First call lazily imports the built analytics/models dist
    // graph; warm it once so no single test bears that cost.
    beforeAll(async () => {
        await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: null,
            accountLinks: [],
        });
    }, 30_000);

    it('serves present totals with canonical provenance from the stored snapshot', async () => {
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(Object.keys(provenance).sort()).toEqual([
            'asOf', 'currency', 'netWorthIncludingEstimates', 'netWorthVerified',
        ]);
        expect(provenance.currency).toBe('INR');
        expect(provenance.asOf).toBe('2026-11-30T00:00:00.000Z');
        const verified = provenance.netWorthVerified;
        expect(verified.value).toBe(7_800_000);
        expect(verified.unavailableReason).toBeNull();
        expect(verified.provenanceStatus).toBe('recorded');
        expect(verified.provenance.schemaVersion).toBe('figure-provenance-v1');
        expect(verified.provenance.origin).toBe('derived');
        expect(verified.provenance.confidence).toEqual({ kind: 'unknown' });
        expect(verified.provenance.asOf).toBe(provenance.asOf);
        // Cash origin is not recorded: incomplete, never guessed.
        expect(verified.provenance.inputProvenanceComplete).toBe(false);
        const roles = verified.provenance.inputs.map((input) => input.role);
        expect(roles).toContain('verified-holding');
        expect(roles).toContain('cash');
        expect(roles).toContain('verified-manual-asset');
        expect(roles).toContain('verified-liability');
        expect(provenance.netWorthIncludingEstimates.value).toBe(7_800_000);
        // Deterministic: same stored state, same object.
        const again = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(JSON.stringify(again)).toBe(JSON.stringify(provenance));
    });

    it('suppresses both totals with a named reason when no workspace snapshot exists', async () => {
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: null,
            accountLinks: [],
        });
        for (const figure of [provenance.netWorthVerified, provenance.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.unavailableReason).toMatch(/no saved workspace snapshot/);
            expect(figure.unavailableReason).toMatch(/not presented as net worth/);
            expect(figure.provenanceStatus).toBe('recorded');
            expect(figure.provenance.confidence).toEqual({ kind: 'unknown' });
        }
    });

    it('suppresses totals naming an excluded manual holding, never an included-only sum', async () => {
        const stored = storedRecord();
        stored.record.manualHoldings = [{
            ...stored.record.manualHoldings[0],
            assetClass: 'Real estate',
        }];
        const provenance = await buildFamilyWealthProvenance({
            stored,
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/excluded from this snapshot/);
        expect(provenance.netWorthVerified.unavailableReason).toMatch(/Test flat/);
        expect(provenance.netWorthIncludingEstimates.value).toBeNull();
    });

    it('suppresses totals naming omitted unlinked cash', async () => {
        const payload = workspacePayload();
        payload.investmentCashAccounts = [
            ...payload.investmentCashAccounts,
            { id: 'cash-2', investmentAccountId: 'acct-unlinked', name: 'Other cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
        ];
        payload.investmentAccounts = [
            ...payload.investmentAccounts,
            { id: 'acct-unlinked', name: 'Other', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
        ];
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason).toMatch(/Other cash/);
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/not linked to a family account/);
    });

    it('keeps an unavailable-cash total missing with the analysis reason, never zero', async () => {
        const payload = workspacePayload({ investmentCashMovements: [] });
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason).toBeTruthy();
        expect(provenance.netWorthVerified.value).not.toBe(0);
    });

    it('fails closed to suppressed totals when stored records cannot assemble', async () => {
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: workspacePayload(),
            accountLinks: new Error('Saved account links are invalid.'),
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/Saved account links are invalid/);
    });

    it('does not mutate the stored record or payload', async () => {
        const stored = storedRecord();
        const payload = workspacePayload();
        const before = JSON.stringify({ stored, payload });
        await buildFamilyWealthProvenance({ stored, workspacePayload: payload, accountLinks: [] });
        expect(JSON.stringify({ stored, payload })).toBe(before);
    });
});
