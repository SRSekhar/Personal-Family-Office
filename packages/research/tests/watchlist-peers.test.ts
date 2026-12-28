import { describe, expect, it } from 'vitest';

import { comparePeers } from '../src/peers.js';
import type { AttributedClaim } from '../src/provenance.js';
import type { ThesisInput } from '../src/thesis.js';
import {
    addWatchlistEntry,
    appendThesisRevision,
    archiveWatchlistEntry,
    emptyWatchlist,
    evaluateWatchlistEntryStaleness,
    parseWatchlist,
    serializeWatchlist,
    setWatchlistNextReviewAt,
    summarizeWatchlist,
    type Watchlist,
    type WatchlistEntry,
} from '../src/watchlist.js';

const REASON: AttributedClaim = {
    statement: 'Operator wants to follow Synthetic Co after its FY26 results.',
    attribution: {
        kind: 'user-assumption',
        sourceName: 'Operator note',
        sourceDate: '2026-12-01',
    },
    evidenceIds: [],
};

const FACT: AttributedClaim = {
    statement: 'Revenue was 10,00,000 paise in FY26.',
    attribution: {
        kind: 'verified-fact',
        sourceName: 'Synthetic Co annual report FY26',
        sourceUrl: 'https://example.test/filing',
        sourceDate: '2026-05-30',
    },
    evidenceIds: ['ev-1'],
};

function thesis(asOf: string, strengths: readonly AttributedClaim[] = [FACT]): ThesisInput {
    return {
        subjectName: 'Synthetic Co',
        asOf,
        strengths,
        risks: [],
        openQuestions: [],
        missingInformation: [],
        assumptions: [],
    };
}

function firstEntry(list: Watchlist): WatchlistEntry {
    const entry = list.entries[0];
    if (entry === undefined) {
        throw new Error('expected a watchlist entry');
    }
    return entry;
}

type JsonRecord = Record<string, unknown>;

function firstRecord(value: unknown): JsonRecord {
    const record = (value as JsonRecord[])[0];
    if (record === undefined) {
        throw new Error('expected a record');
    }
    return record;
}

function seeded(): Watchlist {
    return addWatchlistEntry(emptyWatchlist(), {
        id: 'w-1',
        instrumentId: 'inst-syn',
        name: 'Synthetic Co',
        addedAt: '2026-12-01T04:30:00.000Z',
        addedBy: 'operator',
        reason: REASON,
        nextReviewAt: '2027-01-15T04:30:00.000Z',
    });
}

function withThesis(asOf = '2026-12-01', recordedAt = '2026-12-01T05:00:00.000Z'): Watchlist {
    return appendThesisRevision(seeded(), 'w-1', {
        recordedAt,
        recordedBy: 'operator',
        changeNote: 'Initial thesis.',
        thesis: thesis(asOf),
    });
}

describe('watchlist entries and thesis revision history', () => {
    it('adds an entry with attributed reason and appends revisions without mutating prior state', () => {
        const empty = emptyWatchlist();
        const one = seeded();
        expect(empty.entries).toHaveLength(0);
        const rev1 = withThesis();
        const rev2 = appendThesisRevision(rev1, 'w-1', {
            recordedAt: '2026-12-20T05:00:00.000Z',
            recordedBy: 'operator',
            changeNote: 'Updated after Q3 disclosure.',
            thesis: thesis('2026-12-20'),
        });
        expect(one.entries[0]?.thesisRevisions).toHaveLength(0);
        expect(rev1.entries[0]?.thesisRevisions).toHaveLength(1);
        const revisions = rev2.entries[0]?.thesisRevisions ?? [];
        expect(revisions.map((r) => r.revision)).toEqual([1, 2]);
        expect(revisions[0]?.changeNote).toBe('Initial thesis.');
        expect(revisions[1]?.thesis.asOf).toBe('2026-12-20');
        expect(parseWatchlist(JSON.parse(serializeWatchlist(rev2)))).toEqual(rev2);
    });

    it('refuses duplicate active instruments, unattributed reasons and unknown fields', () => {
        expect(() =>
            addWatchlistEntry(seeded(), {
                id: 'w-2',
                instrumentId: 'inst-syn',
                name: 'Synthetic Co',
                addedAt: '2026-12-02T04:30:00.000Z',
                addedBy: 'operator',
                reason: REASON,
            }),
        ).toThrow('already has an active entry');
        expect(() =>
            addWatchlistEntry(emptyWatchlist(), {
                id: 'w-9',
                instrumentId: 'inst-x',
                name: 'X Co',
                addedAt: '2026-12-02T04:30:00.000Z',
                addedBy: 'operator',
                reason: {
                    statement: 'Just a hunch.',
                    attribution: undefined,
                    evidenceIds: [],
                } as never,
            }),
        ).toThrow();
        const tampered = JSON.parse(serializeWatchlist(seeded())) as Record<string, unknown>;
        firstRecord(tampered['entries'])['priceTarget'] = 123;
        expect(() => parseWatchlist(tampered)).toThrow("unknown field 'priceTarget'");
    });

    it('refuses a thesis for another instrument, older-dated revisions and future-dated theses', () => {
        expect(() =>
            appendThesisRevision(seeded(), 'w-1', {
                recordedAt: '2026-12-01T05:00:00.000Z',
                recordedBy: 'operator',
                changeNote: 'Wrong company.',
                thesis: { ...thesis('2026-12-01'), subjectName: 'Other Co' },
            }),
        ).toThrow('does not match watchlist entry name');
        expect(() =>
            appendThesisRevision(withThesis('2026-12-10', '2026-12-10T05:00:00.000Z'), 'w-1', {
                recordedAt: '2026-12-20T05:00:00.000Z',
                recordedBy: 'operator',
                changeNote: 'Backdated.',
                thesis: thesis('2026-12-05'),
            }),
        ).toThrow('older-dated');
        expect(() =>
            appendThesisRevision(seeded(), 'w-1', {
                recordedAt: '2026-12-01T05:00:00.000Z',
                recordedBy: 'operator',
                changeNote: 'From the future.',
                thesis: thesis('2027-06-01'),
            }),
        ).toThrow('future-dated');
    });

    it('refuses tampered stored thesis labels and broken revision sequences', () => {
        const stored = JSON.parse(serializeWatchlist(withThesis())) as Record<string, unknown>;
        const entry = firstRecord(stored['entries']);
        const revision = firstRecord(entry['thesisRevisions']);
        (revision['thesis'] as JsonRecord)['evidenceStrength'] = 'supported';
        expect(() => parseWatchlist(stored)).toThrow('tampered thesis');
        const stored2 = JSON.parse(serializeWatchlist(withThesis())) as Record<string, unknown>;
        const entry2 = firstRecord(stored2['entries']);
        firstRecord(entry2['thesisRevisions'])['revision'] = 7;
        expect(() => parseWatchlist(stored2)).toThrow('contiguous');
    });

    it('archives keeping history, blocks new revisions, and allows re-adding after archive', () => {
        const archived = archiveWatchlistEntry(
            withThesis(),
            'w-1',
            '2026-12-25T04:30:00.000Z',
            'No longer following.',
        );
        expect(archived.entries[0]?.status).toBe('archived');
        expect(archived.entries[0]?.thesisRevisions).toHaveLength(1);
        expect(() =>
            appendThesisRevision(archived, 'w-1', {
                recordedAt: '2026-12-26T05:00:00.000Z',
                recordedBy: 'operator',
                changeNote: 'Too late.',
                thesis: thesis('2026-12-26'),
            }),
        ).toThrow('archived');
        const readded = addWatchlistEntry(archived, {
            id: 'w-2',
            instrumentId: 'inst-syn',
            name: 'Synthetic Co',
            addedAt: '2026-12-27T04:30:00.000Z',
            addedBy: 'operator',
            reason: REASON,
        });
        expect(readded.entries).toHaveLength(2);
    });
});

describe('watchlist staleness (fail-closed)', () => {
    const policy = { now: '2026-12-28T04:30:00.000Z', maxThesisAgeDays: 45 };

    it('flags no-thesis, stale, review-overdue and fresh entries with reasons', () => {
        const noThesis = evaluateWatchlistEntryStaleness(firstEntry(seeded()), policy);
        expect(noThesis.status).toBe('no-thesis');
        const fresh = evaluateWatchlistEntryStaleness(firstEntry(withThesis()), policy);
        expect(fresh.status).toBe('fresh');
        expect(fresh.thesisAgeDays).toBe(27);
        const stale = evaluateWatchlistEntryStaleness(firstEntry(withThesis()), {
            ...policy,
            maxThesisAgeDays: 14,
        });
        expect(stale.status).toBe('stale');
        expect(stale.reasons.join(' ')).toContain('exceeding');
        const overdueList = setWatchlistNextReviewAt(
            withThesis(),
            'w-1',
            '2026-12-10T04:30:00.000Z',
        );
        const overdue = evaluateWatchlistEntryStaleness(firstEntry(overdueList), policy);
        expect(overdue.status).toBe('review-overdue');
    });

    it('requires an explicit positive freshness policy and summarises attention ids', () => {
        expect(() =>
            evaluateWatchlistEntryStaleness(firstEntry(seeded()), {
                now: policy.now,
                maxThesisAgeDays: 0,
            }),
        ).toThrow('no default freshness window');
        const summary = summarizeWatchlist(seeded(), policy);
        expect(summary.counts['no-thesis']).toBe(1);
        expect(summary.attentionEntryIds).toEqual(['w-1']);
        expect(summary.disclaimer).toContain('not a recommendation');
    });

    it('notes a thesis with no verified facts even when fresh', () => {
        const list = appendThesisRevision(seeded(), 'w-1', {
            recordedAt: '2026-12-27T05:00:00.000Z',
            recordedBy: 'operator',
            changeNote: 'Ungrounded draft.',
            thesis: thesis('2026-12-27', []),
        });
        const result = evaluateWatchlistEntryStaleness(firstEntry(list), policy);
        expect(result.status).toBe('fresh');
        expect(result.evidenceStrength).toBe('no-verified-facts');
        expect(result.reasons.join(' ')).toContain('no verified facts');
    });
});

describe('peer comparison statistics and validation gaps', () => {
    const peers = [
        {
            instrumentId: 'a',
            name: 'Alpha',
            asOf: '2026-03-31',
            metrics: { pe: 20, roe: 0.18, debt: null },
        },
        {
            instrumentId: 'b',
            name: 'Beta',
            asOf: '2026-03-31',
            metrics: { pe: 15, roe: null, debt: null },
        },
        {
            instrumentId: 'c',
            name: 'Gamma',
            asOf: '2026-03-31',
            metrics: { pe: 10, roe: 0.22, debt: null },
        },
        {
            instrumentId: 'd',
            name: 'Delta',
            asOf: '2026-03-31',
            metrics: { pe: 25, roe: 0.1, debt: null },
        },
    ];

    it('computes median/min/max/delta only from present values; all-missing stays null', () => {
        const result = comparePeers(peers, ['pe', 'roe', 'debt'], { subjectInstrumentId: 'a' });
        expect(result.subjectInstrumentId).toBe('a');
        const pe = result.metrics.find((m) => m.metric === 'pe') as NonNullable<
            (typeof result.metrics)[number]
        >;
        expect(pe.presentCount).toBe(4);
        expect(pe.median).toBe(17.5);
        expect(pe.min).toBe(10);
        expect(pe.max).toBe(25);
        expect(pe.values.find((v) => v.instrumentId === 'a')?.deltaVsMedian).toBe(2.5);
        const roe = result.metrics.find((m) => m.metric === 'roe') as NonNullable<
            (typeof result.metrics)[number]
        >;
        expect(roe.median).toBe(0.18);
        expect(roe.values.find((v) => v.instrumentId === 'b')?.deltaVsMedian).toBeNull();
        const debt = result.metrics.find((m) => m.metric === 'debt') as NonNullable<
            (typeof result.metrics)[number]
        >;
        expect(debt.presentCount).toBe(0);
        expect(debt.median).toBeNull();
        expect(debt.min).toBeNull();
        expect(debt.missingFor).toEqual(['a', 'b', 'c', 'd']);
    });

    it('rejects non-finite values, duplicate metric keys and unknown subjects', () => {
        expect(() =>
            comparePeers(
                [
                    ...peers.slice(0, 1),
                    { ...(peers[1] as (typeof peers)[number]), metrics: { pe: Number.NaN } },
                ],
                ['pe'],
            ),
        ).toThrow('finite');
        expect(() =>
            comparePeers(
                [
                    ...peers.slice(0, 1),
                    {
                        ...(peers[1] as (typeof peers)[number]),
                        metrics: { pe: Number.POSITIVE_INFINITY },
                    },
                ],
                ['pe'],
            ),
        ).toThrow('finite');
        expect(() => comparePeers(peers, ['pe', 'pe'])).toThrow('duplicated');
        expect(() => comparePeers(peers, ['pe'], { subjectInstrumentId: 'zzz' })).toThrow(
            'not one of the peers',
        );
        expect(comparePeers(peers, ['pe']).subjectInstrumentId).toBeNull();
    });
});
