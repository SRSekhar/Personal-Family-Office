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

function storedCorporateAction(overrides = {}) {
    return {
        id: 'evidence-split-1',
        eventId: 'event-split-1',
        instrumentId: 'inst-1',
        type: 'split',
        effectiveAt: '2026-11-01T00:00:00.000Z',
        availableAt: '2026-10-15T00:00:00.000Z',
        recordedAt: '2026-10-16T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-circular-2026-1015',
        factor: 2,
        validationStatus: 'pending',
        evidenceKind: 'verified',
        history: [{ action: 'created', at: '2026-10-16T00:00:00.000Z', by: 'test-operator' }],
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
            accountLinks: new Error('Saved account links are invalid: raw-marker-123.'),
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        // Named cause, genericised: raw error text is never echoed.
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/saved account links could not be read/);
        expect(provenance.netWorthVerified.unavailableReason)
            .not.toMatch(/raw-marker-123/);
    });

    it('suppresses totals naming a workspace read failure, never hiding the record', async () => {
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: new Error('workspace unreadable: raw-marker-456'),
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/saved workspace snapshot could not be read/);
        expect(provenance.netWorthVerified.unavailableReason)
            .not.toMatch(/raw-marker-456/);
        expect(provenance.netWorthIncludingEstimates.value).toBeNull();
    });

    it('surfaces the manual/ledger overlap warning instead of dropping adapter notes', async () => {
        const stored = storedRecord();
        // Manual holding recorded against the same family account
        // that carries the linked ledger position: the adapter
        // cannot prove by key it is not the same economic holding.
        stored.record.manualHoldings = [{
            ...stored.record.manualHoldings[0],
            accountId: 'acct-1',
        }];
        const provenance = await buildFamilyWealthProvenance({
            stored,
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        for (const figure of [provenance.netWorthVerified, provenance.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.unavailableReason)
                .toMatch(/both linked ledger positions and manual holdings/);
            expect(figure.unavailableReason).toMatch(/Brokerage/);
            expect(figure.provenance?.basisNote)
                .toMatch(/both linked ledger positions and manual holdings/);
        }
    });

    it('surfaces a not-valid corporate action effective at or before the as-of', async () => {
        const payload = workspacePayload({
            investmentCorporateActions: [storedCorporateAction()],
        });
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/event-split-1/);
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/validation status is pending, not valid/);
        expect(provenance.netWorthVerified.provenance?.basisNote)
            .toMatch(/event-split-1/);
        expect(provenance.netWorthIncludingEstimates.value).toBeNull();
    });

    it('does not suppress for a not-valid corporate action effective after the as-of', async () => {
        const payload = workspacePayload({
            investmentCorporateActions: [storedCorporateAction({
                effectiveAt: '2026-12-15T00:00:00.000Z',
            })],
        });
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBe(7_800_000);
    });

    it('fails closed not-recorded when currency is not recorded, inventing no INR', async () => {
        const stored = storedRecord();
        delete stored.record.currency;
        const provenance = await buildFamilyWealthProvenance({
            stored,
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(provenance.currency).toBeNull();
        expect(provenance.asOf).toBe('2026-11-30T00:00:00.000Z');
        for (const figure of [provenance.netWorthVerified, provenance.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.provenance).toBeNull();
            expect(figure.provenanceStatus).toBe('not-recorded');
            expect(figure.unavailableReason).toMatch(/no currency/);
            expect(figure.unavailableReason).toMatch(/no anchor is invented/);
        }
    });

    it('fails closed not-recorded when as-of is not recorded, inventing no epoch', async () => {
        const stored = storedRecord();
        delete stored.record.asOf;
        const provenance = await buildFamilyWealthProvenance({
            stored,
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(provenance.currency).toBe('INR');
        expect(provenance.asOf).toBeNull();
        expect(JSON.stringify(provenance)).not.toMatch(/1970-01-01/);
        for (const figure of [provenance.netWorthVerified, provenance.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.provenance).toBeNull();
            expect(figure.provenanceStatus).toBe('not-recorded');
            expect(figure.unavailableReason).toMatch(/canonical as-of/);
        }
    });

    it('requires saved collections as arrays instead of silently defaulting to empty', async () => {
        const payload = workspacePayload();
        delete payload.investmentTransactions;
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/investmentTransactions collection is missing/);
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/not treated as empty/);

        const nonArray = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: workspacePayload({ investmentCashAccounts: 'none' }),
            accountLinks: [],
        });
        expect(nonArray.netWorthVerified.value).toBeNull();
        expect(nonArray.netWorthVerified.unavailableReason)
            .toMatch(/investmentCashAccounts collection is missing or is not an array/);
    });

    it('genericises raw assembly errors instead of echoing stored-record text', async () => {
        const payload = workspacePayload();
        payload.investmentInstruments = [{
            id: 'inst-1', name: 'raw-marker-789', type: 'NotAType', currency: 'INR',
        }];
        const provenance = await buildFamilyWealthProvenance({
            stored: storedRecord(),
            workspacePayload: payload,
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBeNull();
        expect(provenance.netWorthVerified.unavailableReason)
            .toMatch(/could not be assembled/);
        expect(provenance.netWorthVerified.unavailableReason)
            .not.toMatch(/raw-marker-789/);
    });

    it('serves an explicit zero total as present, distinguishable from missing', async () => {
        const stored = storedRecord();
        // Verified assets ₹82,000 (holdings 22,000 + cash 50,000 +
        // manual 10,000) less a verified liability of ₹82,000.
        stored.record.liabilities = [{
            memberId: 'm1', description: 'Test loan',
            amountMinorUnits: 8_200_000, basis: 'verified',
        }];
        const provenance = await buildFamilyWealthProvenance({
            stored,
            workspacePayload: workspacePayload(),
            accountLinks: [],
        });
        expect(provenance.netWorthVerified.value).toBe(0);
        expect(provenance.netWorthVerified.unavailableReason).toBeNull();
        expect(provenance.netWorthIncludingEstimates.value).toBe(0);
    });

    it('does not mutate the stored record or payload', async () => {
        const stored = storedRecord();
        const payload = workspacePayload();
        const before = JSON.stringify({ stored, payload });
        await buildFamilyWealthProvenance({ stored, workspacePayload: payload, accountLinks: [] });
        expect(JSON.stringify({ stored, payload })).toBe(before);
    });
});
