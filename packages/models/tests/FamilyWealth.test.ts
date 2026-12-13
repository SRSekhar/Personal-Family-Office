import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';

import {
    buildFamilyWealthRecord,
    canonicalizeFamilyWealthJson,
    createInMemoryFamilyWealthStore,
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
    parseFamilyWealthRecord,
    registryFromFamilyWealthRecord,
    serializeFamilyWealthRecord,
    type FamilyWealthRegistry,
} from '../src/index.js';

function member(id: string, name: string, relationship?: string): FamilyMember {
    return new FamilyMember(Identifier.create(id), name, relationship);
}

function institution(id: string, name: string): FamilyInstitution {
    return new FamilyInstitution(Identifier.create(id), name, 'broker');
}

function account(
    id: string,
    name: string,
    memberId: string,
    institutionId: string,
    fractionalSharesAllowed = false,
): FamilyAccount {
    return new FamilyAccount(Identifier.create(id), name, {
        memberId,
        institutionId,
        type: InvestmentAccountType.Brokerage,
        currency: Currency.INR,
        ownershipBasis: 'actual',
        fractionalSharesAllowed,
    });
}

function manualHolding(
    id: string,
    memberId: string,
    valueMinorUnits: number,
    valuationBasis: 'verified' | 'manual-estimate',
): ManualAssetHolding {
    return new ManualAssetHolding(Identifier.create(id), {
        memberId,
        assetClass: 'real-estate',
        description: 'Family home',
        valueMinorUnits,
        ownershipBasis: 'actual',
        valuationBasis,
        valuationSource:
            valuationBasis === 'verified'
                ? 'Municipal valuation 2026-11-01'
                : 'Owner estimate, November 2026',
        asOf: new Date('2026-11-30T00:00:00.000Z'),
        recordedAt: new Date('2026-11-30T00:00:00.000Z'),
    });
}

function registry(): FamilyWealthRegistry {
    const members = [member('member-1', 'Asha', 'self'), member('member-2', 'Ravi', 'spouse')];
    const institutions = [institution('inst-1', 'Zerodha')];
    const accounts = [account('acct-1', 'Asha brokerage', 'member-1', 'inst-1')];
    const manualHoldings = [manualHolding('manual-1', 'member-1', 5_000_000_00, 'manual-estimate')];
    return {
        members,
        institutions,
        accounts,
        manualHoldings,
        asOf: new Date('2026-11-30T00:00:00.000Z'),
        currency: Currency.INR,
    };
}

describe('FamilyMember', () => {
    it('creates a member with a relationship', () => {
        const created = member('member-1', 'Asha', 'self');
        expect(created.name).toBe('Asha');
        expect(created.relationship).toBe('self');
    });

    it('rejects an empty relationship when provided', () => {
        expect(() => new FamilyMember(Identifier.create('m'), 'Asha', '  ')).toThrow(RangeError);
    });
});

describe('FamilyInstitution', () => {
    it('creates an institution with a kind', () => {
        const created = new FamilyInstitution(Identifier.create('i'), 'Zerodha', 'broker');
        expect(created.kind).toBe('broker');
    });

    it('rejects an unsupported kind', () => {
        expect(
            () => new FamilyInstitution(Identifier.create('i'), 'Zerodha', 'exchange' as never),
        ).toThrow(RangeError);
    });
});

describe('FamilyAccount', () => {
    it('creates an account linking member, institution and currency', () => {
        const created = account('acct-1', 'Asha brokerage', 'member-1', 'inst-1');
        expect(created.memberId).toBe('member-1');
        expect(created.institutionId).toBe('inst-1');
        expect(created.currency).toBe(Currency.INR);
        expect(created.fractionalSharesAllowed).toBe(false);
    });

    it('rejects an empty member id and a non-boolean fractional flag', () => {
        expect(
            () =>
                new FamilyAccount(Identifier.create('a'), 'X', {
                    memberId: ' ',
                    institutionId: 'inst-1',
                    type: InvestmentAccountType.Brokerage,
                    currency: Currency.INR,
                    ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }),
        ).toThrow(RangeError);
        expect(
            () =>
                new FamilyAccount(Identifier.create('a'), 'X', {
                    memberId: 'member-1',
                    institutionId: 'inst-1',
                    type: InvestmentAccountType.Brokerage,
                    currency: Currency.INR,
                    ownershipBasis: 'actual',
                    fractionalSharesAllowed: 'yes' as never,
                }),
        ).toThrow(RangeError);
    });
});

describe('ManualAssetHolding', () => {
    it('creates a manually valued holding with its valuation source', () => {
        const holding = manualHolding('manual-1', 'member-1', 5_000_000_00, 'manual-estimate');
        expect(holding.valueMinorUnits).toBe(5_000_000_00);
        expect(holding.valuationBasis).toBe('manual-estimate');
        expect(holding.valuationSource).toBe('Owner estimate, November 2026');
    });

    it('rejects a negative value, an empty source and a recording before the as-of date', () => {
        expect(
            () =>
                new ManualAssetHolding(Identifier.create('h'), {
                    memberId: 'member-1',
                    assetClass: 'real-estate',
                    description: 'Home',
                    valueMinorUnits: -1,
                    ownershipBasis: 'actual',
                    valuationBasis: 'manual-estimate',
                    valuationSource: 'Owner estimate',
                    asOf: new Date('2026-11-30T00:00:00.000Z'),
                    recordedAt: new Date('2026-11-30T00:00:00.000Z'),
                }),
        ).toThrow(RangeError);
        expect(
            () =>
                new ManualAssetHolding(Identifier.create('h'), {
                    memberId: 'member-1',
                    assetClass: 'real-estate',
                    description: 'Home',
                    valueMinorUnits: 100,
                    ownershipBasis: 'actual',
                    valuationBasis: 'manual-estimate',
                    valuationSource: ' ',
                    asOf: new Date('2026-11-30T00:00:00.000Z'),
                    recordedAt: new Date('2026-11-30T00:00:00.000Z'),
                }),
        ).toThrow(RangeError);
        expect(
            () =>
                new ManualAssetHolding(Identifier.create('h'), {
                    memberId: 'member-1',
                    assetClass: 'real-estate',
                    description: 'Home',
                    valueMinorUnits: 100,
                    ownershipBasis: 'actual',
                    valuationBasis: 'manual-estimate',
                    valuationSource: 'Owner estimate',
                    asOf: new Date('2026-11-30T00:00:00.000Z'),
                    recordedAt: new Date('2026-11-29T00:00:00.000Z'),
                }),
        ).toThrow(RangeError);
    });
});

describe('FamilyWealthStore record', () => {
    it('round-trips a registry through serialize and parse', () => {
        const record = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        const text = serializeFamilyWealthRecord(record);
        const parsed = parseFamilyWealthRecord(text);
        expect(parsed).toEqual(record);
        expect(parsed.manualHoldings[0]?.valuationBasis).toBe('manual-estimate');
    });

    it('round-trips liabilities and keeps an absent liabilities key absent', () => {
        const withLiabilities = buildFamilyWealthRecord(
            {
                ...registry(),
                liabilities: [
                    {
                        memberId: 'member-1',
                        accountId: 'acct-1',
                        institutionId: 'inst-1',
                        description: 'Home loan',
                        amountMinorUnits: 1_450_000_00,
                        basis: 'verified',
                    },
                    {
                        memberId: 'member-2',
                        description: 'Credit card',
                        amountMinorUnits: 25_000_00,
                        basis: 'manual-estimate',
                    },
                ],
            },
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        const parsed = parseFamilyWealthRecord(serializeFamilyWealthRecord(withLiabilities));
        expect(parsed.liabilities).toHaveLength(2);
        expect(parsed.liabilities?.[0]?.amountMinorUnits).toBe(1_450_000_00);
        expect(registryFromFamilyWealthRecord(withLiabilities).liabilities).toHaveLength(2);

        // Older record without the key: parses, stays absent, and
        // re-serializes byte-identically (no silent shape change).
        const older = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        expect('liabilities' in older).toBe(false);
        const olderText = serializeFamilyWealthRecord(older);
        expect(olderText).not.toContain('liabilities');
        const olderParsed = parseFamilyWealthRecord(olderText);
        expect('liabilities' in olderParsed).toBe(false);
        expect(serializeFamilyWealthRecord(olderParsed)).toBe(olderText);

        // A present-but-empty list is authoritative and preserved.
        const emptied = parseFamilyWealthRecord(
            JSON.stringify({ ...older, liabilities: [] }),
        );
        expect(emptied.liabilities).toEqual([]);
        expect(serializeFamilyWealthRecord(emptied)).toContain('"liabilities":[]');
    });

    it('rejects malformed liabilities and dangling liability references', () => {
        const base = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        const liability = {
            memberId: 'member-1',
            description: 'Home loan',
            amountMinorUnits: 100_00,
            basis: 'verified',
        };
        expect(() =>
            parseFamilyWealthRecord(JSON.stringify({ ...base, liabilities: 'none' })),
        ).toThrow(/liabilities must be an array/);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, surprise: 1 }] }),
            ),
        ).toThrow(/unknown field/);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, amountMinorUnits: -1 }] }),
            ),
        ).toThrow(RangeError);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, amountMinorUnits: 1.5 }] }),
            ),
        ).toThrow(RangeError);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, basis: 'guessed' }] }),
            ),
        ).toThrow(/basis is not supported/);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, memberId: 'member-99' }] }),
            ),
        ).toThrow(/unknown member/);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({ ...base, liabilities: [{ ...liability, accountId: 'acct-99' }] }),
            ),
        ).toThrow(/unknown account/);
        expect(() =>
            parseFamilyWealthRecord(
                JSON.stringify({
                    ...base,
                    liabilities: [{ ...liability, institutionId: 'inst-99' }],
                }),
            ),
        ).toThrow(/unknown institution/);
        expect(() =>
            buildFamilyWealthRecord(
                { ...registry(), liabilities: [{ ...liability, memberId: 'member-99' }] },
                'record-1',
                new Date('2026-11-30T10:00:00.000Z'),
            ),
        ).toThrow(/unknown member/);
    });

    it('rebuilds live registry objects from a record', () => {
        const record = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        const rebuilt = registryFromFamilyWealthRecord(record);
        expect(rebuilt.members).toHaveLength(2);
        expect(rebuilt.accounts[0]).toBeInstanceOf(FamilyAccount);
        expect(rebuilt.manualHoldings[0]).toBeInstanceOf(ManualAssetHolding);
        expect(rebuilt.manualHoldings[0]?.valueMinorUnits).toBe(5_000_000_00);
        expect(rebuilt.currency).toBe(Currency.INR);
    });

    it('canonical JSON is stable regardless of key order', () => {
        expect(canonicalizeFamilyWealthJson({ b: 1, a: { d: 4, c: 3 } })).toBe(
            '{"a":{"c":3,"d":4},"b":1}',
        );
        expect(canonicalizeFamilyWealthJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    });

    it('rejects unknown fields, duplicate ids and dangling references', () => {
        const record = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        const withUnknownField = { ...record, surprise: true };
        expect(() => parseFamilyWealthRecord(JSON.stringify(withUnknownField))).toThrow(RangeError);

        expect(() =>
            buildFamilyWealthRecord(
                {
                    ...registry(),
                    members: [member('member-1', 'Asha'), member('member-1', 'Asha')],
                },
                'record-1',
                new Date('2026-11-30T10:00:00.000Z'),
            ),
        ).toThrow(/Duplicate member id/);

        expect(() =>
            buildFamilyWealthRecord(
                { ...registry(), accounts: [account('acct-9', 'Orphan', 'member-99', 'inst-1')] },
                'record-1',
                new Date('2026-11-30T10:00:00.000Z'),
            ),
        ).toThrow(/unknown member/);
    });

    it('rejects a manual holding valued after the registry as-of date', () => {
        const late = new ManualAssetHolding(Identifier.create('manual-9'), {
            memberId: 'member-1',
            assetClass: 'real-estate',
            description: 'Home',
            valueMinorUnits: 100,
            ownershipBasis: 'actual',
            valuationBasis: 'manual-estimate',
            valuationSource: 'Owner estimate',
            asOf: new Date('2026-12-01T00:00:00.000Z'),
            recordedAt: new Date('2026-12-01T00:00:00.000Z'),
        });
        expect(() =>
            buildFamilyWealthRecord(
                { ...registry(), manualHoldings: [late] },
                'record-1',
                new Date('2026-12-01T00:00:00.000Z'),
            ),
        ).toThrow(/after the registry as-of date/);
    });
});

describe('createInMemoryFamilyWealthStore', () => {
    it('saves, loads, lists and verifies a record', () => {
        const store = createInMemoryFamilyWealthStore();
        const record = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        expect(store.save(record)).toBe('record-1');
        expect(store.save(record)).toBe('record-1');
        expect(store.listIds()).toEqual(['record-1']);
        expect(store.load('record-1')).toEqual(record);
        expect(store.load('missing')).toBeNull();
        expect(store.verify('record-1')).toEqual({ ok: true });
        expect(store.verify('missing').ok).toBe(false);
    });

    it('refuses to overwrite a record id with a different record', () => {
        const store = createInMemoryFamilyWealthStore();
        const first = buildFamilyWealthRecord(
            registry(),
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        store.save(first);
        const different = buildFamilyWealthRecord(
            {
                ...registry(),
                manualHoldings: [
                    manualHolding('manual-1', 'member-1', 6_000_000_00, 'manual-estimate'),
                ],
            },
            'record-1',
            new Date('2026-11-30T10:00:00.000Z'),
        );
        expect(() => store.save(different)).toThrow(/never overwritten/);
    });
});
