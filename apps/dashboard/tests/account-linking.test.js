import { describe, expect, it } from 'vitest';

import {
    createAccountLink,
    findDanglingAccountLinks,
    mergeAccountLinkCollections,
    parseAccountLinkCollection,
    relinkAccountLink,
    resolveAccountLinks,
    serializeAccountLinkCollection,
    unlinkAccountLink,
    validateAccountLink,
    validateAccountLinkCollection,
} from '../account-linking.js';

const LINK_ID = '11111111-1111-4111-8111-111111111111';
const LINK_ID_2 = '22222222-2222-4222-8222-222222222222';
const LINK_ID_3 = '33333333-3333-4333-8333-333333333333';
const FAMILY_ACCT = 'fam-acct-1';
const FAMILY_ACCT_2 = 'fam-acct-2';
const LEDGER_ACCT = 'led-acct-1';
const LEDGER_ACCT_2 = 'led-acct-2';
const LINKED_AT = '2026-12-06T11:30:00.000Z';

const REFERENCES = {
    familyAccountIds: new Set([FAMILY_ACCT, FAMILY_ACCT_2]),
    investmentAccountIds: new Set([LEDGER_ACCT, LEDGER_ACCT_2]),
};

function makeLink(overrides = {}) {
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
        expect(link.linkedAt).toBe(LINKED_AT);
        expect(link.history).toEqual([{ at: LINKED_AT, by: 'Sekhar', action: 'linked' }]);
    });

    it('rejects a non-UUID id, missing ids, and a blank linkedBy', () => {
        expect(() => makeLink({ id: 'not-a-uuid' })).toThrowError(Error);
        expect(() => makeLink({ familyAccountId: '  ' })).toThrowError(Error);
        expect(() => makeLink({ investmentAccountId: '' })).toThrowError(Error);
        expect(() => makeLink({ linkedBy: '' })).toThrowError(Error);
    });

    it('rejects a non-canonical timestamp and a blank note', () => {
        expect(() => makeLink({ linkedAt: '2026-12-06T11:30:00Z' })).toThrowError(Error);
        expect(() => makeLink({ note: '   ' })).toThrowError(Error);
    });
});

describe('unlink / relink transitions', () => {
    it('unlinks to a tombstone and keeps the original link provenance', () => {
        const link = makeLink();
        const unlinked = unlinkAccountLink(link, {
            by: 'Sekhar',
            at: '2026-12-06T12:00:00.000Z',
            note: 'Account closed',
        });
        expect(unlinked.status).toBe('unlinked');
        expect(unlinked.linkedAt).toBe(LINKED_AT);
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
            at: '2026-12-06T12:00:00.000Z',
        });
        const relinked = relinkAccountLink(unlinked, {
            by: 'Ananya',
            at: '2026-12-07T09:00:00.000Z',
        });
        expect(relinked.id).toBe(LINK_ID);
        expect(relinked.status).toBe('linked');
        expect(relinked.linkedAt).toBe('2026-12-07T09:00:00.000Z');
        expect(relinked.linkedBy).toBe('Ananya');
        expect(relinked.history).toHaveLength(3);
        // Regression: a re-linked link must pass its own validation
        // and round-trip, or it can never be saved anywhere.
        expect(() => validateAccountLink(relinked)).not.toThrow();
        expect(parseAccountLinkCollection(serializeAccountLinkCollection([relinked])))
            .toEqual([relinked]);
    });

    it('rejects unlinking an already-unlinked link and re-linking a linked link', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: '2026-12-06T12:00:00.000Z',
        });
        expect(() =>
            unlinkAccountLink(unlinked, { by: 'Sekhar', at: '2026-12-06T13:00:00.000Z' }),
        ).toThrowError(Error);
        expect(() =>
            relinkAccountLink(makeLink(), { by: 'Sekhar', at: '2026-12-06T13:00:00.000Z' }),
        ).toThrowError(Error);
    });

    it('rejects a transition timestamp that precedes the last history entry', () => {
        expect(() =>
            unlinkAccountLink(makeLink(), { by: 'Sekhar', at: '2026-12-06T11:00:00.000Z' }),
        ).toThrowError(Error);
    });
});

describe('validateAccountLinkCollection', () => {
    it('rejects duplicate ids, duplicate pairs, and two linked records for one ledger account', () => {
        const link = makeLink();
        expect(() => validateAccountLinkCollection([link, link])).toThrowError(Error);
        const samePair = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => validateAccountLinkCollection([link, samePair])).toThrowError(Error);
        const otherFamily = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT_2,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => validateAccountLinkCollection([link, otherFamily])).toThrowError(Error);
    });

    it('rejects a second record for a pair even when the first is tombstoned', () => {
        const tombstone = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: '2026-12-06T12:00:00.000Z',
        });
        const second = createAccountLink({
            id: LINK_ID_2,
            familyAccountId: FAMILY_ACCT,
            investmentAccountId: LEDGER_ACCT,
            linkedAt: LINKED_AT,
            linkedBy: 'Sekhar',
        });
        expect(() => validateAccountLinkCollection([tombstone, second])).toThrowError(Error);
    });

    it('rejects unknown family and ledger accounts when references are provided', () => {
        expect(() =>
            validateAccountLinkCollection(
                [createAccountLink({
                    id: LINK_ID,
                    familyAccountId: 'no-such-family',
                    investmentAccountId: LEDGER_ACCT,
                    linkedAt: LINKED_AT,
                    linkedBy: 'Sekhar',
                })],
                REFERENCES,
            ),
        ).toThrowError(/unknown family account/);
        expect(() =>
            validateAccountLinkCollection(
                [createAccountLink({
                    id: LINK_ID,
                    familyAccountId: FAMILY_ACCT,
                    investmentAccountId: 'no-such-ledger',
                    linkedAt: LINKED_AT,
                    linkedBy: 'Sekhar',
                })],
                REFERENCES,
            ),
        ).toThrowError(/unknown ledger account/);
    });

    it('rejects a status that disagrees with history', () => {
        const unlinked = unlinkAccountLink(makeLink(), {
            by: 'Sekhar',
            at: '2026-12-06T12:00:00.000Z',
        });
        expect(() => validateAccountLink({ ...unlinked, status: 'linked' })).toThrowError(Error);
    });
});

describe('resolveAccountLinks / findDanglingAccountLinks', () => {
    it('maps ledger accounts to family accounts for linked records only', () => {
        const tombstone = unlinkAccountLink(
            createAccountLink({
                id: LINK_ID_2,
                familyAccountId: FAMILY_ACCT,
                investmentAccountId: LEDGER_ACCT_2,
                linkedAt: LINKED_AT,
                linkedBy: 'Sekhar',
            }),
            { by: 'Sekhar', at: '2026-12-06T12:00:00.000Z' },
        );
        const resolved = resolveAccountLinks([makeLink(), tombstone]);
        expect(resolved.familyAccountIdByLedgerAccountId.get(LEDGER_ACCT)).toBe(FAMILY_ACCT);
        expect(resolved.familyAccountIdByLedgerAccountId.has(LEDGER_ACCT_2)).toBe(false);
        expect(resolved.ledgerAccountIdsByFamilyAccountId.get(FAMILY_ACCT)).toEqual([LEDGER_ACCT]);
    });

    it('reports links whose accounts no longer exist', () => {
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
    it('round-trips a collection and rejects invalid JSON', () => {
        const links = [makeLink()];
        expect(parseAccountLinkCollection(serializeAccountLinkCollection(links))).toEqual(links);
        expect(() => parseAccountLinkCollection('not json')).toThrowError(Error);
        expect(() => parseAccountLinkCollection('x'.repeat(10 * 1024 * 1024 + 1))).toThrowError(Error);
    });
});

describe('mergeAccountLinkCollections', () => {
    it('unions links from both sides and keeps tombstones', () => {
        const linked = makeLink();
        const other = createAccountLink({
            id: LINK_ID_2, familyAccountId: FAMILY_ACCT_2,
            investmentAccountId: LEDGER_ACCT_2, linkedAt: LINKED_AT, linkedBy: 'Sekhar',
        });
        const tombstone = unlinkAccountLink(other, {
            by: 'Sekhar', at: '2026-12-07T11:30:00.000Z',
        });
        const merged = mergeAccountLinkCollections([linked], [tombstone]);
        expect(merged).toHaveLength(2);
        expect(merged.find((link) => link.id === LINK_ID_2).status).toBe('unlinked');
        expect(mergeAccountLinkCollections([], [])).toEqual([]);
        expect(mergeAccountLinkCollections([linked], [])).toEqual([linked]);
        expect(mergeAccountLinkCollections([], [linked])).toEqual([linked]);
    });

    it('takes the longer history when one side extends the other', () => {
        const linked = makeLink();
        const unlinked = unlinkAccountLink(linked, {
            by: 'Sekhar', at: '2026-12-07T11:30:00.000Z',
        });
        const relinked = relinkAccountLink(unlinked, {
            by: 'Sekhar', at: '2026-12-08T11:30:00.000Z',
        });
        expect(mergeAccountLinkCollections([linked], [unlinked])).toEqual([unlinked]);
        expect(mergeAccountLinkCollections([unlinked], [linked])).toEqual([unlinked]);
        expect(mergeAccountLinkCollections([relinked], [unlinked])).toEqual([relinked]);
        expect(mergeAccountLinkCollections([linked], [linked])).toEqual([linked]);
    });

    it('refuses divergent histories, different pairs and duplicate pairs', () => {
        const linked = makeLink();
        const unlinkedByA = unlinkAccountLink(linked, {
            by: 'Asha', at: '2026-12-07T11:30:00.000Z',
        });
        const unlinkedByB = unlinkAccountLink(linked, {
            by: 'Ravi', at: '2026-12-07T12:30:00.000Z',
        });
        expect(() => mergeAccountLinkCollections([unlinkedByA], [unlinkedByB]))
            .toThrow('divergent histories');
        const differentPair = createAccountLink({
            id: LINK_ID, familyAccountId: FAMILY_ACCT_2,
            investmentAccountId: LEDGER_ACCT, linkedAt: LINKED_AT, linkedBy: 'Sekhar',
        });
        expect(() => mergeAccountLinkCollections([linked], [differentPair]))
            .toThrow('different account pairs');
        const samePairOtherId = createAccountLink({
            id: LINK_ID_2, familyAccountId: FAMILY_ACCT,
            investmentAccountId: LEDGER_ACCT, linkedAt: LINKED_AT, linkedBy: 'Sekhar',
        });
        expect(() => mergeAccountLinkCollections([linked], [samePairOtherId]))
            .toThrow('already have a link record');
    });
});
