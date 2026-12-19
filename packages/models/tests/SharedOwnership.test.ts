import { describe, expect, it } from 'vitest';

import {
    allocateByOwnershipShares,
    parseConsolidatedFamilyWealthRecords,
    RESIDUAL_OWNER_ID,
    serializeConsolidatedFamilyWealthRecords,
    validateInterFamilyBalance,
    validateOwnershipShares,
    validateSharedAssetHolding,
} from '../src/index.js';

const property = {
    id: 'asset-property-1',
    description: 'Family home (synthetic fixture)',
    assetClass: 'real-estate',
    valueMinorUnits: 800_000_000,
    ownershipBasis: 'actual',
    valuationBasis: 'manual-estimate',
    valuationSource: 'owner estimate, December 2026 (synthetic fixture)',
    asOf: '2026-12-01T00:00:00.000Z',
    recordedAt: '2026-12-02T00:00:00.000Z',
    illiquid: true,
    uncertainty: { lowMinorUnits: 700_000_000, highMinorUnits: 900_000_000 },
    shares: [
        { memberId: 'self', basisPoints: 5000 },
        { memberId: 'spouse', basisPoints: 5000 },
    ],
};

describe('shared ownership validation', () => {
    it('accepts shares summing to 10000 basis points', () => {
        const result = validateOwnershipShares(property.shares, undefined, 'asset');
        expect(result.residualBasisPoints).toBe(0);
    });

    it('requires a named residual when shares sum below 10000', () => {
        expect(() =>
            validateOwnershipShares([{ memberId: 'self', basisPoints: 6000 }], undefined, 'asset'),
        ).toThrow(/residualOwnerLabel/);
        const result = validateOwnershipShares(
            [{ memberId: 'self', basisPoints: 6000 }],
            'External co-owner',
            'asset',
        );
        expect(result.residualBasisPoints).toBe(4000);
        expect(result.residualOwnerLabel).toBe('External co-owner');
    });

    it('rejects shares above 10000, duplicates and non-integer basis points', () => {
        expect(() =>
            validateOwnershipShares(
                [
                    { memberId: 'self', basisPoints: 6000 },
                    { memberId: 'spouse', basisPoints: 5000 },
                ],
                undefined,
                'asset',
            ),
        ).toThrow(/above 10000/);
        expect(() =>
            validateOwnershipShares(
                [
                    { memberId: 'self', basisPoints: 5000 },
                    { memberId: 'self', basisPoints: 5000 },
                ],
                undefined,
                'asset',
            ),
        ).toThrow(/duplicate/);
        expect(() =>
            validateOwnershipShares([{ memberId: 'self', basisPoints: 3333.5 }], 'x', 'asset'),
        ).toThrow(/basisPoints/);
    });

    it('allocates paise exactly by largest remainder including the residual', () => {
        const allocation = allocateByOwnershipShares(
            101,
            [
                { memberId: 'a', basisPoints: 3333 },
                { memberId: 'b', basisPoints: 3333 },
            ],
            3334,
        );
        expect(allocation.get('a')).toBe(34);
        expect(allocation.get('b')).toBe(33);
        expect(allocation.get(RESIDUAL_OWNER_ID)).toBe(34);
        expect([...allocation.values()].reduce((sum, v) => sum + v, 0)).toBe(101);
    });
});

describe('illiquid valuation disclosure', () => {
    it('accepts an illiquid asset with evidence, date and bracketing uncertainty', () => {
        const asset = validateSharedAssetHolding(property);
        expect(asset.uncertainty).toEqual({ lowMinorUnits: 700_000_000, highMinorUnits: 900_000_000 });
    });

    it('refuses an illiquid asset without an uncertainty range', () => {
        const { uncertainty: _omitted, ...withoutUncertainty } = property;
        expect(() => validateSharedAssetHolding(withoutUncertainty)).toThrow(/uncertainty/);
    });

    it('refuses an uncertainty range that does not bracket the value', () => {
        expect(() =>
            validateSharedAssetHolding({
                ...property,
                uncertainty: { lowMinorUnits: 900_000_000, highMinorUnits: 950_000_000 },
            }),
        ).toThrow(/bracket/);
    });

    it('refuses unknown fields rather than ignoring them', () => {
        expect(() => validateSharedAssetHolding({ ...property, marketPrice: 1 })).toThrow(
            /unknown field 'marketPrice'/,
        );
    });
});

describe('inter-family balances', () => {
    it('requires distinct lender and borrower and named evidence', () => {
        expect(() =>
            validateInterFamilyBalance({
                id: 'ifb-1',
                lenderMemberId: 'self',
                borrowerMemberId: 'self',
                amountMinorUnits: 100,
                description: 'Loan',
                evidence: 'transfer record',
                asOf: '2026-12-01T00:00:00.000Z',
            }),
        ).toThrow(/different members/);
    });
});

describe('backup/restore records boundary', () => {
    const records = {
        version: 1,
        sharedAssets: [property],
        sharedLiabilities: [
            {
                id: 'liability-home-loan',
                description: 'Home loan (synthetic fixture)',
                amountMinorUnits: 30_000_000,
                valuationBasis: 'verified',
                valuationSource: 'bank statement 2026-12-01 (synthetic fixture)',
                asOf: '2026-12-01T00:00:00.000Z',
                shares: [
                    { memberId: 'self', basisPoints: 5000 },
                    { memberId: 'spouse', basisPoints: 5000 },
                ],
            },
        ],
        interFamilyBalances: [
            {
                id: 'ifb-1',
                lenderMemberId: 'self',
                borrowerMemberId: 'spouse',
                amountMinorUnits: 5_000_000,
                description: 'Household advance (synthetic fixture)',
                evidence: 'bank transfer record (synthetic fixture)',
                asOf: '2026-12-01T00:00:00.000Z',
            },
        ],
    };

    it('round-trips through JSON byte-stable', () => {
        const parsed = parseConsolidatedFamilyWealthRecords(records);
        const serialized = serializeConsolidatedFamilyWealthRecords(parsed);
        expect(JSON.stringify(serialized)).toBe(JSON.stringify(parsed));
        expect(parseConsolidatedFamilyWealthRecords(JSON.parse(JSON.stringify(serialized)))).toEqual(parsed);
    });

    it('refuses unknown versions and duplicate ids on restore', () => {
        expect(() => parseConsolidatedFamilyWealthRecords({ ...records, version: 2 })).toThrow(
            /version must be 1/,
        );
        expect(() =>
            parseConsolidatedFamilyWealthRecords({
                ...records,
                sharedAssets: [property, property],
            }),
        ).toThrow(/duplicate id/);
    });
});
