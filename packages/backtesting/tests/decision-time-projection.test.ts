import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership
} from '../src/contracts.js';
import {
    buildDecisionTimeViews,
    projectDecisionTimeline,
    projectDecisionView
} from '../src/decision-time-projection.js';

// Synthetic fixtures only; no live market data is used anywhere here.
const digest = 'a'.repeat(64);

function bar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 105,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: '2026-01-01T10:05:00.000Z',
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides
    };
}

function membership(overrides: Partial<BacktestUniverseMembership> & { id: string }): BacktestUniverseMembership {
    return {
        instrumentId: 'instrument-1',
        status: 'included',
        effectiveFrom: '2025-01-01T00:00:00.000Z',
        availableAt: '2025-01-01T00:00:00.000Z',
        recordedAt: '2026-01-01T00:00:00.000Z',
        sourceEvidenceId: 'synthetic-evidence-1',
        ...overrides
    };
}

const CUTOFF = '2026-01-10T00:00:00.000Z';
const baseInput = {
    recordedAtCutoff: CUTOFF,
    universePointInTimeComplete: true,
    universeSelection: 'point-in-time' as const,
    survivorshipBiasAcknowledged: false
};

describe('decision-time projection (TIME-007/UNI-007)', () => {
    it('(1) shows bars whose availability precedes the decision time', () => {
        const view = projectDecisionView({
            ...baseInput,
            decisionAt: '2026-01-02T10:05:00.000Z',
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' }),
                bar({
                    startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z',
                    open: 110, high: 120, low: 108, close: 115,
                    availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
                })
            ],
            memberships: [membership({ id: 'm1' })]
        });
        expect(view.bars).toHaveLength(2);
        expect(view.bars.map((item) => item.close)).toEqual([105, 115]);
        expect(view.withheldBars).toEqual([]);
        expect(view.memberInstrumentIds).toEqual(['instrument-1']);
    });

    it('(2) withholds late-arriving bars from earlier decisions and shows them later', () => {
        const late = bar({
            startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z',
            availableAt: '2026-01-04T10:05:00.000Z', recordedAt: '2026-01-04T11:00:00.000Z'
        });
        const early = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-03T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' }), late],
            memberships: [membership({ id: 'm1' })]
        });
        expect(early.bars).toHaveLength(1);
        expect(early.withheldBars).toHaveLength(1);
        expect(early.withheldBars[0]?.reason).toBe('not-yet-available');
        const later = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-05T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' }), late],
            memberships: [membership({ id: 'm1' })]
        });
        expect(later.bars).toHaveLength(2);
        expect(later.withheldBars).toEqual([]);
    });

    it('(3) resolves corrected bars to the version knowable at each decision, preserving history', () => {
        const original = bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 105 });
        const corrected = bar({
            startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 107,
            availableAt: '2026-01-03T10:05:00.000Z', recordedAt: '2026-01-03T11:00:00.000Z'
        });
        const bars = [original, corrected];
        const before = projectDecisionView({ ...baseInput, decisionAt: '2026-01-02T00:00:00.000Z', bars, memberships: [membership({ id: 'm1' })] });
        expect(before.bars).toHaveLength(1);
        expect(before.bars[0]?.close).toBe(105);
        const after = projectDecisionView({ ...baseInput, decisionAt: '2026-01-04T00:00:00.000Z', bars, memberships: [membership({ id: 'm1' })] });
        expect(after.bars).toHaveLength(1);
        expect(after.bars[0]?.close).toBe(107);
        // The historical version is preserved in the input; projection never rewrites it.
        expect(bars).toHaveLength(2);
        expect(bars[0]?.close).toBe(105);
    });

    it('(4) excludes future-dated membership from earlier decisions', () => {
        const future = membership({ id: 'm1', effectiveFrom: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-20T00:00:00.000Z' });
        const early = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-15T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [future]
        });
        expect(early.memberInstrumentIds).toEqual([]);
        expect(early.unknownMembershipInstrumentIds).toEqual(['instrument-1']);
        const later = projectDecisionView({
            ...baseInput, decisionAt: '2026-02-02T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [future]
        });
        expect(later.memberInstrumentIds).toEqual(['instrument-1']);
    });

    it('(5) applies retroactive membership corrections only once they are knowable', () => {
        const original = membership({ id: 'm1', status: 'included', effectiveFrom: '2025-01-01T00:00:00.000Z' });
        const correction = membership({
            id: 'm2', status: 'excluded', effectiveFrom: '2025-06-01T00:00:00.000Z',
            availableAt: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z'
        });
        const before = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-03T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [original, correction]
        });
        expect(before.memberInstrumentIds).toEqual(['instrument-1']);
        const after = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-06T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [original, correction]
        });
        // The later-recorded correction supersedes the earlier fact without rewriting history.
        expect(after.memberInstrumentIds).toEqual([]);
        expect(after.unknownMembershipInstrumentIds).toEqual([]);
    });

    it('(6) withholds membership effective before it became known until its availability time', () => {
        const fact = membership({
            id: 'm1', effectiveFrom: '2025-12-01T00:00:00.000Z',
            availableAt: '2026-01-10T00:00:00.000Z', recordedAt: '2026-01-10T00:00:00.000Z'
        });
        const early = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-05T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [fact]
        });
        expect(early.memberInstrumentIds).toEqual([]);
        expect(early.withheldMemberships[0]?.reason).toBe('membership-not-yet-known');
        const later = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-10T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [fact]
        });
        expect(later.memberInstrumentIds).toEqual(['instrument-1']);
    });

    it('(7) treats exact timestamp boundaries inclusively for availability and half-open for effectiveness', () => {
        const view = projectDecisionView({
            ...baseInput,
            decisionAt: '2026-01-01T10:05:00.000Z',
            bars: [bar({
                startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z',
                availableAt: '2026-01-01T10:05:00.000Z', recordedAt: '2026-01-10T00:00:00.000Z'
            })],
            memberships: [
                membership({ id: 'm-in', effectiveFrom: '2026-01-01T10:05:00.000Z' }),
                membership({ id: 'm-out', instrumentId: 'instrument-2', effectiveFrom: '2025-01-01T00:00:00.000Z', effectiveTo: '2026-01-01T10:05:00.000Z' })
            ]
        });
        // availableAt == decision time is visible; recordedAt == cutoff is eligible;
        // effectiveFrom == decision time is included; effectiveTo == decision time is excluded.
        expect(view.bars).toHaveLength(1);
        expect(view.memberInstrumentIds).toEqual(['instrument-1']);
        expect(view.unknownMembershipInstrumentIds).toEqual(['instrument-2']);
    });

    it('(8) fail-closes on missing availability timestamps instead of inferring them', () => {
        const noAvailability = bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' });
        delete (noAvailability as unknown as Record<string, unknown>).availableAt;
        const noMembershipAvailability = membership({ id: 'm1' });
        delete (noMembershipAvailability as unknown as Record<string, unknown>).availableAt;
        const view = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-09T00:00:00.000Z',
            bars: [noAvailability], memberships: [noMembershipAvailability]
        });
        expect(view.bars).toEqual([]);
        expect(view.withheldBars[0]?.reason).toBe('missing-available-at');
        expect(view.memberInstrumentIds).toEqual([]);
        expect(view.withheldMemberships[0]?.reason).toBe('membership-missing-available-at');
        expect(view.disclosures.join(' ')).toMatch(/withheld/i);
    });

    it('(9) applies the recorded-time cutoff even when availability precedes it', () => {
        const recordedLate = bar({
            startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z',
            availableAt: '2026-01-01T10:05:00.000Z', recordedAt: '2026-01-11T00:00:00.000Z'
        });
        const membershipLate = membership({ id: 'm1', recordedAt: '2026-01-11T00:00:00.000Z', availableAt: '2025-01-01T00:00:00.000Z' });
        const view = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-09T00:00:00.000Z',
            bars: [recordedLate], memberships: [membershipLate]
        });
        expect(view.bars).toEqual([]);
        expect(view.withheldBars[0]?.reason).toBe('recorded-after-cutoff');
        expect(view.memberInstrumentIds).toEqual([]);
        expect(view.withheldMemberships[0]?.reason).toBe('membership-recorded-after-cutoff');
    });

    it('(10) projects multiple decisions across a timeline consistently', () => {
        const bars = [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 105 }),
            bar({
                startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 107,
                availableAt: '2026-01-03T10:05:00.000Z', recordedAt: '2026-01-03T11:00:00.000Z'
            }),
            bar({
                startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z', close: 115,
                availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
            })
        ];
        const memberships = [
            membership({ id: 'm1', effectiveFrom: '2025-01-01T00:00:00.000Z' }),
            membership({
                id: 'm2', status: 'excluded', effectiveFrom: '2026-01-02T00:00:00.000Z',
                availableAt: '2026-01-04T00:00:00.000Z', recordedAt: '2026-01-04T00:00:00.000Z'
            })
        ];
        const views = projectDecisionTimeline({ ...baseInput, bars, memberships }, [
            '2026-01-01T10:05:00.000Z',
            '2026-01-02T10:05:00.000Z',
            '2026-01-04T00:00:00.000Z'
        ]);
        expect(views).toHaveLength(3);
        expect(views[0]?.bars.map((item) => item.close)).toEqual([105]);
        expect(views[0]?.memberInstrumentIds).toEqual(['instrument-1']);
        expect(views[1]?.bars.map((item) => item.close)).toEqual([105, 115]);
        expect(views[1]?.memberInstrumentIds).toEqual(['instrument-1']);
        expect(views[2]?.bars.map((item) => item.close)).toEqual([107, 115]);
        expect(views[2]?.memberInstrumentIds).toEqual([]);
        expect(() => {
            projectDecisionTimeline({ ...baseInput, bars, memberships }, [
                '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
            ]);
        }).toThrow(/strictly increasing/i);
    });

    it('(11) discloses survivorship-bias limits explicitly for every universe mode', () => {
        const unknown = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-05T00:00:00.000Z',
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [membership({ id: 'm1', effectiveFrom: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-20T00:00:00.000Z' })]
        });
        expect(unknown.survivorshipBiasStatement).toMatch(/not a proof of survivorship-bias freedom/i);
        expect(unknown.survivorshipBiasStatement).toMatch(/instrument-1/);
        const exploratory = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-05T00:00:00.000Z',
            universeSelection: 'static-exploratory', survivorshipBiasAcknowledged: true,
            bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
            memberships: [membership({ id: 'm1' })]
        });
        expect(exploratory.survivorshipBiasStatement).toMatch(/cannot be described as survivorship-bias-free/i);
        expect(() => {
            projectDecisionView({
                ...baseInput, decisionAt: '2026-01-05T00:00:00.000Z',
                universeSelection: 'static-exploratory', survivorshipBiasAcknowledged: false,
                bars: [bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' })],
                memberships: [membership({ id: 'm1' })]
            });
        }).toThrow(/survivorship-bias acknowledgement/i);
    });

    it('(12) returns identical results for identical inputs regardless of input order', () => {
        const bars = [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 105 }),
            bar({
                startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 107,
                availableAt: '2026-01-03T10:05:00.000Z', recordedAt: '2026-01-03T11:00:00.000Z'
            }),
            bar({
                startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z', close: 115,
                availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
            })
        ];
        const memberships = [membership({ id: 'm1' })];
        const input = { ...baseInput, decisionAt: '2026-01-04T00:00:00.000Z', bars, memberships };
        const first = projectDecisionView(input);
        const second = projectDecisionView(input);
        expect(second).toEqual(first);
        const shuffled = projectDecisionView({ ...input, bars: [...bars].reverse(), memberships: [...memberships] });
        expect(shuffled).toEqual(first);
        expect(JSON.stringify(shuffled)).toBe(JSON.stringify(first));
    });

    it('withholds a bar whose visible versions conflict at the same recorded and available time', () => {
        const versionA = bar({
            startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 105,
            availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
        });
        const versionB = bar({
            startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z', close: 109,
            availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
        });
        const view = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-03T00:00:00.000Z',
            bars: [versionA, versionB], memberships: [membership({ id: 'm1' })]
        });
        expect(view.bars).toEqual([]);
        expect(view.withheldBars[0]?.reason).toBe('ambiguous-correction');
    });
});

// --- Integration: the run entry point reuses contract validation and projects decisions ---

const source = {
    kind: 'user-supplied' as const,
    name: 'Synthetic fixture',
    licenseName: 'Synthetic fixture terms',
    licenseStatus: 'reviewed' as const,
    attributionText: 'Synthetic test data; not live market data.',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    contentDigest: digest,
    licenseReviewedAt: '2026-01-01T00:00:00.000Z',
    pointInTimeStatus: 'per-observation' as const
};
const dataset: BacktestDataset = {
    id: 'dataset-1',
    version: 1,
    instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
    interval: '1d',
    adjustmentBasis: 'unadjusted',
    marketTimeZone: 'Asia/Kolkata',
    source,
    contentDigest: digest,
    recordedAt: '2026-01-02T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z',
        endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
    },
    bars: [
        bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' }),
        bar({
            startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z',
            open: 110, high: 120, low: 108, close: 115,
            availableAt: '2026-01-02T10:05:00.000Z', recordedAt: '2026-01-02T11:00:00.000Z'
        })
    ]
};
const universe: BacktestUniverse = {
    id: 'universe-1',
    version: 1,
    name: 'Synthetic universe',
    pointInTimeComplete: true,
    recordedAt: '2026-01-01T00:00:00.000Z',
    memberships: [membership({ id: 'membership-1' })]
};
const calendar: BacktestTradingCalendar = {
    id: 'calendar-1',
    version: 1,
    exchange: 'NSE',
    interval: '1d',
    marketTimeZone: 'Asia/Kolkata',
    sourceName: 'Synthetic calendar',
    sourceEvidenceId: 'synthetic-calendar-evidence',
    recordedAt: '2026-01-01T00:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z',
        endAt: '2026-01-02T23:59:59.000Z',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
    }
};
const configuration: BacktestRunConfiguration = {
    id: 'run-1',
    startAt: '2026-01-01T00:00:00.000Z',
    endAt: '2026-01-02T23:59:59.000Z',
    recordedAtCutoff: '2026-01-03T00:00:00.000Z',
    currency: Currency.INR,
    initialCapital: { amount: 1000, currency: Currency.INR },
    datasetIds: ['dataset-1'],
    universeId: 'universe-1',
    universeVersion: 1,
    universeSelection: 'point-in-time',
    survivorshipBiasAcknowledged: false,
    calendarId: 'calendar-1',
    calendarVersion: 1,
    strategy: {
        id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest, supportedIntervals: ['1d']
    },
    execution: {
        signalTiming: 'bar-close', fillTiming: 'next-bar-open', orderType: 'market', slippageBasisPoints: 0,
        maxVolumeParticipation: 0.1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire'
    },
    costModel: { id: 'costs-1', version: '1', currency: Currency.INR, implementationDigest: digest, parametersDigest: digest },
    pointInTimeRequired: true,
    corporateActionPolicy: 'reject-any-action'
};

describe('decision-time run entry point', () => {
    it('projects validated run decisions from the contract-validated context', () => {
        const views = buildDecisionTimeViews(configuration, { datasets: [dataset], universe, calendar }, [
            '2026-01-01T10:05:00.000Z',
            '2026-01-02T10:05:00.000Z'
        ]);
        expect(views).toHaveLength(2);
        expect(views[0]?.bars.map((item) => item.close)).toEqual([105]);
        expect(views[1]?.bars.map((item) => item.close)).toEqual([105, 115]);
        expect(views[1]?.memberInstrumentIds).toEqual(['instrument-1']);
        expect(views[1]?.withheldBars).toEqual([]);
    });

    it('refuses to validate an invalid run configuration instead of projecting it', () => {
        expect(() => {
            buildDecisionTimeViews(
                { ...configuration, universeSelection: 'static-exploratory', survivorshipBiasAcknowledged: true },
                { datasets: [dataset], universe, calendar },
                ['2026-01-02T10:05:00.000Z']
            );
        }).toThrow(/point-in-time-required runs cannot use a static exploratory universe/i);
    });

    it('fail-closes a point-in-time run when a decision-time bar is not yet available', () => {
        const lateBar = bar({
            startAt: '2026-01-02T00:00:00.000Z', endAt: '2026-01-02T10:00:00.000Z',
            open: 110, high: 120, low: 108, close: 115,
            availableAt: '2026-01-02T12:00:00.000Z', recordedAt: '2026-01-02T13:00:00.000Z'
        });
        const lateDataset: BacktestDataset = {
            ...dataset,
            recordedAt: '2026-01-02T14:00:00.000Z',
            bars: [
                bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T10:00:00.000Z' }),
                lateBar
            ]
        };
        expect(() => {
            buildDecisionTimeViews(configuration, { datasets: [lateDataset], universe, calendar }, [
                '2026-01-02T10:05:00.000Z'
            ]);
        }).toThrow(/not visible/i);
    });

    it('rejects decision times outside the backtest window', () => {
        expect(() => {
            buildDecisionTimeViews(configuration, { datasets: [dataset], universe, calendar }, [
                '2026-01-03T00:00:00.000Z'
            ]);
        }).toThrow(/within the backtest window/i);
    });
});

describe('decision-time projection determinism (audit probe)', () => {
    it('produces identical withheld disclosures regardless of membership input order', () => {
        const facts = [
            membership({ id: 'm-b', availableAt: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T01:00:00.000Z' }),
            membership({ id: 'm-a', availableAt: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T01:00:00.000Z' })
        ];
        const forward = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-02T00:00:00.000Z', bars: [], memberships: facts
        });
        const reversed = projectDecisionView({
            ...baseInput, decisionAt: '2026-01-02T00:00:00.000Z', bars: [], memberships: [...facts].reverse()
        });
        expect(reversed.withheldMemberships).toEqual(forward.withheldMemberships);
        expect(reversed.disclosures).toEqual(forward.disclosures);
    });
});
