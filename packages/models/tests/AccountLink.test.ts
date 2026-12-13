import { describe, expect, it } from 'vitest';

import {
    createAccountLink,
    findDanglingAccountLinks,
    parseAccountLinkCollection,
    relinkAccountLink,
    resolveAccountLinks,
    serializeAccountLinkCollection,
    unlinkAccountLink,
    validateAccountLink,
    validateAccountLinkCollection,
    type AccountLink,
    type AccountLinkReferences,
} from '../src/family-wealth/AccountLink.js';

const LINK_ID = '11111111-1111-4111-8111-111111111111';
const LINK_ID_2 = '22222222-2222-4222-8222-222222222222';
const LINK_ID_3 = '33333333-3333-4333-8333-333333333333';
const FAMILY_ACCT = 'fam-acct-1';
const FAMILY_ACCT_2 = 'fam-acct-2';
const LEDGER_ACCT = 'led-acct-1';
const LEDGER_ACCT_2 = 'led-acct-2';
const LINKED_AT = new Date('2026-12-06T11:30:00.000Z');

const REFERENCES: AccountLinkReferences = {
    familyAccountIds: new Set([FAMILY_ACCT, FAMILY_ACCT_2]),
    investmentAccountIds: new Set([LEDGER_ACCT, LEDGER_ACCT_2]),
};

function makeLink(overrides: Partial<Parameters<typeof createAccountLink>[0]> = {}): AccountLink {
    return createAccountLink({
        id: LINK_ID,
        familyAccountId: FAMILY_ACCT,
        investmentAccountId: LEDGER_ACCT,
        linkedAt: LINKED_AT,
        linkedBy: 'Sekhar',
        ...overrides,
    });
}

describe('createAccountLink', () => {
    it('creates a linked record with a linked history entry', () => {
        const link = makeLink();
        expect(link.status).toBe('linked');
        expect(link.linkedAt).toBe('2026-12-06T11:30:00.000Z');
        expect(link.linkedBy).toBe('Sekhar');
        expect(link.history).toEqual([
            { at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' },
        ]);
    });

    it('rejects a non-UUID id, missing ids, and a blank linkedBy', () => {
        expect(() => makeLink({ id: 'not-a-uuid' })).toThrow(RangeError);
        expect(() => makeLink({ familyAccountId: '  ' })).toThrow(RangeError);
        expect(() => makeLink({ investmentAccountId: '' })).toThrow(RangeError);
        expect(() => makeLink({ linkedBy: '' })).toThrow(RangeError);
    });

    it('rejects an invalid linkedAt and a blank note', () => {
        expect(() => makeLink({ linkedAt: new Date('not-a-date') })).toThrow(RangeError);
        expect(() => makeLink({ note: '   ' })).toThrow(RangeError);
    });

    it('records an optional note on the linked history entry', () => {
        const link = makeLink({ note: 'HDFC demat confirmed by Sekhar' });
        expect(link.history[0]).toEqual({
            at: '2026-12-06T11:30:00.000Z',
            by: 'Sekhar',
            action: 'linked',
            note: 'HDFC demat confirmed by Sekhar',
        });
    });
});

describe('unlink / relink transitions', () => {
    it('unlinks to a tombstone and keeps the original link provenance', () => {
        const link = makeLink();
        const unlinked = unlinkAccountLink(link, {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
            note: 'Account closed',
        });
        expect(unlinked.status).toBe('unlinked');
        expect(unlinked.linkedAt).toBe('2026-12-06T11:30:00.000Z');
        expect(unlinked.linkedBy).toBe('Sekhar');
        expect(unlinked.history).toHaveLength(2);
        expect(unlinked.history[1]).toEqual({
            at: '2026-12-06T12:00:00.000Z',
            by: 'Sekhar',
            action: 'unlinked',
            note: 'Account closed',
        });
        expect(link.status).toBe('linked');
        expect(link.history).toHaveLength(1);
    });

    it('re-links the same record and advances linkedAt/linkedBy', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        const relinked = relinkAccountLink(unlinked, {
            by: 'Ananya',
            at: new Date('2026-12-07T09:00:00.000Z'),
        });
        expect(relinked.id).toBe(LINK_ID);
        expect(relinked.familyAccountId).toBe(FAMILY_ACCT);
        expect(relinked.investmentAccountId).toBe(LEDGER_ACCT);
        expect(relinked.status).toBe('linked');
        expect(relinked.linkedAt).toBe('2026-12-07T09:00:00.000Z');
        expect(relinked.linkedBy).toBe('Ananya');
        expect(relinked.history).toHaveLength(3);
        expect(relinked.history[2]).toEqual({
            at: '2026-12-07T09:00:00.000Z',
            by: 'Ananya',
            action: 'linked',
        });
        // Regression: a re-linked link must pass its own validation
        // and round-trip, or it can never be saved anywhere.
        expect(() => {
            validateAccountLink(relinked);
        }).not.toThrow();
        expect(parseAccountLinkCollection(serializeAccountLinkCollection([relinked]))).toEqual([
            relinked,
        ]);
    });

    it('rejects unlinking an already-unlinked link and re-linking a linked link', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        expect(() =>
            unlinkAccountLink(unlinked, { by: 'Sekhar', at: new Date('2026-12-06T13:00:00.000Z') }),
        ).toThrow(RangeError);
        expect(() =>
            relinkAccountLink(makeLink(), { by: 'Sekhar', at: new Date('2026-12-06T13:00:00.000Z') }),
        ).toThrow(RangeError);
    });

    it('rejects a transition timestamp that precedes the last history entry', () => {
        expect(() =>
            unlinkAccountLink(makeLink(), {
                by: 'Sekhar',
                at: new Date('2026-12-06T11:00:00.000Z'),
            }),
        ).toThrow(RangeError);
    });
});

describe('validateAccountLink', () => {
    it('accepts a linked record and a tombstoned record', () => {
        expect(() => { validateAccountLink(makeLink()); }).not.toThrow();
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        expect(() => { validateAccountLink(unlinked); }).not.toThrow();
    });

    it('rejects unknown fields, a bad status, and a non-canonical timestamp', () => {
        expect(() => { validateAccountLink({ ...makeLink(), operator: 'x' }); }).toThrow(RangeError);
        expect(() => { validateAccountLink({ ...makeLink(), status: 'pending' }); }).toThrow(
            RangeError,
        );
        expect(() => { validateAccountLink({ ...makeLink(), linkedAt: '2026-12-06T11:30:00Z' }); },
        ).toThrow(RangeError);
    });

    it('rejects history that does not start with a matching linked entry', () => {
        const link = makeLink();
        expect(() => { validateAccountLink({ ...link, history: [] }); }).toThrow(RangeError);
        expect(() => { validateAccountLink({
                ...link,
                history: [{ at: '2026-12-06T11:30:00.000Z', by: 'Someone else', action: 'linked' }],
            }); },
        ).toThrow(RangeError);
    });

    it('rejects a status that disagrees with history and history that goes backwards', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        expect(() => { validateAccountLink({ ...unlinked, status: 'linked' }); }).toThrow(
            RangeError,
        );
        expect(() => { validateAccountLink({
                ...unlinked,
                history: [
                    unlinked.history[0],
                    { at: '2026-12-06T11:00:00.000Z', by: 'Sekhar', action: 'unlinked' },
                ],
            }); },
        ).toThrow(RangeError);
    });

    it('rejects a second linked entry without an intervening unlink', () => {
        const link = makeLink();
        expect(() => { validateAccountLink({
                ...link,
                history: [
                    ...link.history,
                    { at: '2026-12-06T12:00:00.000Z', by: 'Sekhar', action: 'linked' },
                ],
            }); },
        ).toThrow(RangeError);
    });
});

describe('validateAccountLinkCollection', () => {
    it('accepts an empty collection and a mixed linked/unlinked collection', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        expect(() => { validateAccountLinkCollection([], REFERENCES); }).not.toThrow();
        expect(() => { validateAccountLinkCollection([unlinked], REFERENCES); }).not.toThrow();
    });

    it('rejects a non-array', () => {
        expect(() => { validateAccountLinkCollection({}); }).toThrow(RangeError);
    });

    it('rejects duplicate ids and duplicate pairs', () => {
        const link = makeLink();
        expect(() => { validateAccountLinkCollection([link, link]); }).toThrow(RangeError);
        const samePair = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => { validateAccountLinkCollection([link, samePair]); }).toThrow(RangeError);
    });

    it('rejects two linked records for the same ledger account (double-counting guard)', () => {
        const first = makeLink();
        const second = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT_2,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => { validateAccountLinkCollection([first, second]); }).toThrow(RangeError);
    });

    it('allows the same ledger account in a tombstoned record and a new linked record only via re-link, not a second record', () => {
        const tombstone = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: new Date('2026-12-06T12:00:00.000Z'),
        });
        // A second record for the same pair is rejected even when the first is tombstoned.
        const second = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => { validateAccountLinkCollection([tombstone, second]); }).toThrow(RangeError);
    });

    it('rejects unknown family and ledger accounts when references are provided', () => {
        expect(() => { validateAccountLinkCollection(
                [createAccountLink({
                    id: LINK_ID,
                    familyAccountId: 'no-such-family',
                    investmentAccountId: LEDGER_ACCT,
                    linkedAt: LINKED_AT,
                    linkedBy: 'Sekhar',
                })],
                REFERENCES,
            ); },
        ).toThrow(/unknown family account/);
        expect(() => { validateAccountLinkCollection(
                [createAccountLink({
                    id: LINK_ID,
                    familyAccountId: FAMILY_ACCT,
                    investmentAccountId: 'no-such-ledger',
                    linkedAt: LINKED_AT,
                    linkedBy: 'Sekhar',
                })],
                REFERENCES,
            ); },
        ).toThrow(/unknown ledger account/);
    });
});

describe('resolveAccountLinks', () => {
    it('maps ledger accounts to family accounts for linked records only', () => {
        const tombstone = unlinkAccountLink(
            createAccountLink({
                id: LINK_ID_2,
                familyAccountId: FAMILY_ACCT,
                investmentAccountId: LEDGER_ACCT_2,
                linkedAt: LINKED_AT,
                linkedBy: 'Sekhar',
            }),
            { by: 'Sekhar', at: new Date('2026-12-06T12:00:00.000Z') },
        );
        const resolved = resolveAccountLinks([makeLink(), tombstone]);
        expect(resolved.familyAccountIdByLedgerAccountId.get(LEDGER_ACCT)).toBe(FAMILY_ACCT);
        expect(resolved.familyAccountIdByLedgerAccountId.has(LEDGER_ACCT_2)).toBe(false);
        expect(resolved.ledgerAccountIdsByFamilyAccountId.get(FAMILY_ACCT)).toEqual([LEDGER_ACCT]);
        expect(resolved.linkedLedgerAccountIds.has(LEDGER_ACCT)).toBe(true);
        expect(resolved.linkedLedgerAccountIds.has(LEDGER_ACCT_2)).toBe(false);
    });
});

describe('findDanglingAccountLinks', () => {
    it('reports links whose accounts no longer exist and ignores linked ones', () => {
        const dangling = createAccountLink({
            id: LINK_ID_3,
            familyAccountId: 'deleted-family',
            investmentAccountId: LEDGER_ACCT_2,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        const found = findDanglingAccountLinks([makeLink(), dangling], REFERENCES);
        expect(found).toHaveLength(1);
        expect(found[0].link.id).toBe(LINK_ID_3);
        expect(found[0].reason).toContain('deleted-family');
    });
});

describe('collection serialization', () => {
    it('round-trips a collection and rejects oversized input', () => {
        const links = [makeLink()];
        const text = serializeAccountLinkCollection(links);
        expect(parseAccountLinkCollection(text)).toEqual(links);
        expect(() => parseAccountLinkCollection('not json')).toThrow(RangeError);
        expect(() => parseAccountLinkCollection('x'.repeat(10 * 1024 * 1024 + 1))).toThrow(
            RangeError,
        );
    });
});
