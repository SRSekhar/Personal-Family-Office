import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    BacktestUniverseMembership,
    CorporateActionEvidence
} from '../src/contracts.js';
import { buildDecisionTimeViews, projectDecisionView } from '../src/decision-time-projection.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// All prices are synthetic INR values; every expected cash figure below
// is hand-calculated in the test comments. Corporate-action evidence is
// synthetic too: invented splits/dividends with invented dates, used
// only to exercise the evidence contract and its enforcement.
//
// Execution model under test: next-eligible-trading-session open (as in
// simulation.test.ts). A decision at 10:05 on day N fills at the NEXT
// session's open (00:00 on day N+1), never at the signal bar's close.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const OPEN2 = '2026-01-02T00:00:00.000Z';
const OPEN3 = '2026-01-03T00:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string }): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 100,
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

function dataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: { instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR, symbol: 'SYN', exchange: 'NSE' },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        contentDigest: digest,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        bars: [
            bar({ startAt: '2026-01-01T00:00:00.000Z', endAt: DAY1, close: 100, availableAt: DEC1, recordedAt: '2026-01-01T11:00:00.000Z' }),
            bar({ startAt: '2026-01-02T00:00:00.000Z', endAt: DAY2, open: 100, high: 115, low: 100, close: 110, availableAt: DEC2, recordedAt: '2026-01-02T11:00:00.000Z' }),
            bar({ startAt: '2026-01-03T00:00:00.000Z', endAt: DAY3, open: 110, high: 112, low: 88, close: 90, availableAt: DEC3, recordedAt: '2026-01-03T11:00:00.000Z' }),
            bar({ startAt: '2026-01-04T00:00:00.000Z', endAt: DAY4, open: 90, high: 122, low: 90, close: 120, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' })
        ],
        ...overrides
    };
}

function universe(overrides: Partial<BacktestUniverse> = {}): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [membership({ id: 'membership-1' })],
        ...overrides
    };
}

function calendar(overrides: Partial<BacktestTradingCalendar> = {}): BacktestTradingCalendar {
    return {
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
            endAt: '2026-01-04T23:59:59.000Z',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4]
        },
        ...overrides
    };
}

function configuration(overrides: Partial<BacktestRunConfiguration> = {}): BacktestRunConfiguration {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        recordedAtCutoff: CUTOFF,
        currency: Currency.INR,
        initialCapital: { amount: 10000, currency: Currency.INR },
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
            maxVolumeParticipation: 1, missingVolumePolicy: 'reject-order', insufficientVolumePolicy: 'partial-fill', unfilledRemainderPolicy: 'expire'
        },
        costModel: { id: 'costs-1', version: '1', currency: Currency.INR, implementationDigest: digest, parametersDigest: digest },
        pointInTimeRequired: false,
        corporateActionPolicy: 'exclude-affected-periods',
        ...overrides
    };
}

const strategyDescriptor = {
    id: 'strategy-1', version: '1.0.0', implementationDigest: digest, parametersDigest: digest
};

function scriptedStrategy(script: Readonly<Record<string, readonly SimulationOrderIntent[]>>): SimulationStrategy {
    return {
        ...strategyDescriptor,
        evaluate: (view) => script[view.decisionAt] ?? []
    };
}

const zeroAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill' as const
};

/** Synthetic split evidence: 2-for-1, effective 2026-01-03, knowable from 2026-01-02. */
function splitEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-1',
        eventId: 'ca-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: OPEN3,
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        factor: 2,
        ...overrides
    };
}

/** Synthetic dividend evidence: INR 5.00 per share, ex-date 2026-01-03, knowable from 2026-01-02. */
function dividendEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-1',
        eventId: 'ca-dividend-1',
        instrumentId: 'instrument-1',
        type: 'dividend',
        effectiveAt: OPEN3,
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        amountPerShareMinorUnits: 500,
        ...overrides
    };
}

function run(overrides: {
    config?: BacktestRunConfiguration;
    datasets?: readonly BacktestDataset[];
    universeValue?: BacktestUniverse;
    calendarValue?: BacktestTradingCalendar;
    corporateActions?: readonly CorporateActionEvidence[];
    decisionTimes?: readonly string[];
    strategy?: SimulationStrategy;
    assumptions?: typeof zeroAssumptions | Record<string, unknown>;
} = {}): SimulationRunResult {
    return runSimulation({
        configuration: overrides.config ?? configuration(),
        context: {
            datasets: overrides.datasets ?? [dataset()],
            universe: overrides.universeValue ?? universe(),
            calendar: overrides.calendarValue ?? calendar(),
            corporateActions: overrides.corporateActions ?? []
        },
        decisionTimes: overrides.decisionTimes ?? [DEC1, DEC2, DEC3, DEC4],
        strategy: overrides.strategy ?? scriptedStrategy({}),
        executionAssumptions: (overrides.assumptions ?? zeroAssumptions) as never
    });
}

describe('corporate-action evidence contract and enforcement (CORP-002–CORP-006)', () => {
    it('(1) split evidence under exclude-affected-periods: orders fill before the split, are rejected after it, and holdings are never restated', () => {
        // Buy 10 at D1: fills D2 open 100 -> cash 9000, holdings 10.
        // Buy 10 at D3 (after the 2-for-1 split effective D3 00:00): rejected,
        // the instrument is excluded. Holdings stay 10 shares — the split
        // never restates them to 20 — valued at the D4 close 120.
        // Final value: cash 9000 + 10 * 120 = 10200.
        const result = run({
            corporateActions: [splitEvent()],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executionAt).toBe(OPEN2);
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(10_000);
        expect(result.decisions[0]?.excludedByCorporateActionInstrumentIds).toEqual([]);
        expect(result.decisions[0]?.withheldCorporateActionCount).toBe(1);
        expect(result.decisions[1]?.excludedByCorporateActionInstrumentIds).toEqual([]);
        expect(result.decisions[1]?.withheldCorporateActionCount).toBe(1);
        expect(result.decisions[2]?.excludedByCorporateActionInstrumentIds).toEqual(['instrument-1']);
        expect(result.decisions[2]?.withheldCorporateActionCount).toBe(0);
        const excluded = result.decisions[2]?.orders[0];
        expect(excluded?.status).toBe('rejected');
        expect(excluded?.filledQuantity).toBe(0);
        expect(excluded?.executionAt).toBeNull();
        expect(excluded?.shortfallReasons.join(' ')).toMatch(/split corporate action/i);
        expect(excluded?.shortfallReasons.join(' ')).toMatch(/ca-split-1/);
        expect(excluded?.shortfallReasons.join(' ')).toMatch(/exclude-affected-periods/);
        expect(result.decisions[2]?.disclosures.join(' ')).toMatch(/excluded from orders.*corporate-action evidence/i);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.decisions[3]?.cashMinorUnits).toBe(900_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
        expect(result.metrics.finalCashMinorUnits).toBe(900_000);
        expect(result.corporateActionEvents).toHaveLength(1);
        expect(result.corporateActionEvents[0]?.eventId).toBe('ca-split-1');
        expect(result.corporateActionEvents[0]?.factor).toBe(2);
        expect(result.corporateActionLimitation).toMatch(/no policy adjusts a price/i);
        // Deterministic rerun with the same evidence.
        const again = run({
            corporateActions: [splitEvent()],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(again).toEqual(result);
    });

    it('(2) split evidence under reject-any-action rejects the whole run', () => {
        expect(() => run({
            config: configuration({ corporateActionPolicy: 'reject-any-action' }),
            corporateActions: [splitEvent()],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 1 }] })
        })).toThrow(/reject-any-action/i);
    });

    it('(3) dividend evidence under exclude-affected-periods: orders after the ex-date are rejected and no dividend cash is ever credited', () => {
        // Buy 10 at D1: fills D2 open 100 -> cash 9000. The INR 5.00/share
        // dividend (10 shares = INR 50) is evidenced but never credited:
        // final cash stays 9000, not 9050. Buy at D3 is rejected (excluded).
        const result = run({
            corporateActions: [dividendEvent()],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[2]?.excludedByCorporateActionInstrumentIds).toEqual(['instrument-1']);
        const excluded = result.decisions[2]?.orders[0];
        expect(excluded?.status).toBe('rejected');
        expect(excluded?.shortfallReasons.join(' ')).toMatch(/dividend corporate action/i);
        expect(result.metrics.finalCashMinorUnits).toBe(900_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
        expect(result.corporateActionEvents[0]?.amountPerShareMinorUnits).toBe(500);
    });

    it('(4) an unknown action type fails closed instead of being approximated', () => {
        const unknown = splitEvent({ type: 'bonus' as unknown as CorporateActionEvidence['type'] });
        delete (unknown as unknown as Record<string, unknown>).factor;
        expect(() => run({ corporateActions: [unknown] })).toThrow(/unknown or unsupported/i);
        const returnOfCapital = splitEvent({ type: 'return-of-capital' as unknown as CorporateActionEvidence['type'] });
        delete (returnOfCapital as unknown as Record<string, unknown>).factor;
        expect(() => run({ corporateActions: [returnOfCapital] })).toThrow(/unknown or unsupported/i);
    });

    it('(5) total-return-adjusted prices with no evidence are still rejected (CORP-002, existing behaviour preserved)', () => {
        const totalReturn = dataset({
            adjustmentBasis: 'total-return-adjusted',
            bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'total-return-adjusted' as const }))
        });
        expect(() => run({ datasets: [totalReturn] })).toThrow(/total-return-adjusted/i);
    });

    it('(6) an action effective after a decision is not visible to that decision (projection)', () => {
        // Split announced 2026-01-02, effective 2026-01-03: the D2 decision
        // sees no event even though it was announced — an action that has
        // not yet taken effect is not exposed to the decision. The D3
        // decision sees it.
        const views = buildDecisionTimeViews(
            configuration(),
            { datasets: [dataset()], universe: universe(), calendar: calendar(), corporateActions: [splitEvent()] },
            [DEC1, DEC2, DEC3, DEC4]
        );
        expect(views[0]?.corporateActions).toEqual([]);
        expect(views[0]?.withheldCorporateActions[0]?.reason).toBe('corporate-action-not-yet-available');
        expect(views[1]?.corporateActions).toEqual([]);
        expect(views[1]?.withheldCorporateActions[0]?.reason).toBe('corporate-action-not-yet-effective');
        expect(views[2]?.corporateActions).toHaveLength(1);
        expect(views[2]?.corporateActions[0]?.factor).toBe(2);
        expect(views[2]?.corporateActions[0]?.effectiveAt).toBe(OPEN3);
        expect(views[3]?.corporateActions).toHaveLength(1);
        expect(views[2]?.disclosures.join(' ')).toMatch(/corporate-action event\(s\) visible/i);
    });

    it('(7) an action effective before a decision and knowable is visible, and orders at that decision are rejected', () => {
        // Split effective D2 00:00, knowable from D1: the D1 decision sees
        // nothing (not yet effective); the D2 decision sees it and the
        // D2 buy is rejected.
        const earlySplit = splitEvent({
            effectiveAt: OPEN2, availableAt: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-01T00:00:00.000Z'
        });
        const views = buildDecisionTimeViews(
            configuration(),
            { datasets: [dataset()], universe: universe(), calendar: calendar(), corporateActions: [earlySplit] },
            [DEC1, DEC2, DEC3]
        );
        expect(views[0]?.corporateActions).toEqual([]);
        expect(views[1]?.corporateActions).toHaveLength(1);
        expect(views[1]?.corporateActions[0]?.factor).toBe(2);
        const result = run({
            corporateActions: [earlySplit],
            decisionTimes: [DEC1, DEC2, DEC3],
            strategy: scriptedStrategy({ [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(result.decisions[1]?.excludedByCorporateActionInstrumentIds).toEqual(['instrument-1']);
        expect(result.decisions[1]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[1]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/split corporate action/i);
    });

    it('(8) an action known only after its effective date does not affect earlier decisions (CORP-004, exclude policy tolerates it)', () => {
        // Split effective D3, announced only at D4 10:05. The D2 buy fills
        // at the D3 open 110 and the D3 buy fills at the D4 open 90 — at
        // both fills the announcement had not happened yet. Only the D4
        // buy, placed after the announcement, is rejected.
        const lateSplit = splitEvent({ availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z' });
        const views = buildDecisionTimeViews(
            configuration(),
            { datasets: [dataset()], universe: universe(), calendar: calendar(), corporateActions: [lateSplit] },
            [DEC2, DEC3, DEC4]
        );
        expect(views[0]?.corporateActions).toEqual([]);
        expect(views[1]?.corporateActions).toEqual([]);
        expect(views[2]?.corporateActions).toHaveLength(1);
        const result = run({
            corporateActions: [lateSplit],
            decisionTimes: [DEC2, DEC3, DEC4],
            strategy: scriptedStrategy({
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC4]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(11_000);
        expect(result.decisions[1]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[1]?.orders[0]?.executedPriceMinorUnits).toBe(9000);
        expect(result.decisions[2]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[2]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/split corporate action/i);
        // Cash 10000 - 10*110 - 10*90 = 8000; holdings 20 valued at the
        // D4 close 120: final value 8000 + 20*120 = 10400.
        expect(result.metrics.finalCashMinorUnits).toBe(800_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_040_000);
    });

    it('(9) a retroactive correction supersedes the original factor without rewriting history', () => {
        // Original: factor 2, knowable from D2, effective D3. Correction:
        // same eventId, factor 3, knowable from D4. The D2 decision sees
        // no event (not yet effective); the D3 decision sees factor 2;
        // the D4 decision sees factor 3; the original record still says 2.
        const original = splitEvent();
        const correction = splitEvent({
            id: 'evt-ca-2', factor: 3, availableAt: DEC4, recordedAt: '2026-01-04T11:00:00.000Z'
        });
        const views = buildDecisionTimeViews(
            configuration(),
            { datasets: [dataset()], universe: universe(), calendar: calendar(), corporateActions: [original, correction] },
            [DEC2, DEC3, DEC4]
        );
        expect(views[0]?.corporateActions).toEqual([]);
        expect(views[1]?.corporateActions[0]?.factor).toBe(2);
        expect(views[2]?.corporateActions[0]?.factor).toBe(3);
        expect(original.factor).toBe(2);
        expect(correction.factor).toBe(3);
        // Input order must not matter.
        const shuffled = buildDecisionTimeViews(
            configuration(),
            { datasets: [dataset()], universe: universe(), calendar: calendar(), corporateActions: [correction, original] },
            [DEC2, DEC3, DEC4]
        );
        expect(shuffled).toEqual(views);
    });

    it('(10) invalid ratios, timestamps and misplaced numeric fields are rejected', () => {
        const cases: Array<{ readonly label: string; readonly event: CorporateActionEvidence }> = [
            { label: 'zero factor', event: splitEvent({ factor: 0 }) },
            { label: 'unit factor', event: splitEvent({ factor: 1 }) },
            { label: 'negative factor', event: splitEvent({ factor: -2 }) },
            { label: 'non-finite factor', event: splitEvent({ factor: Number.NaN }) },
            { label: 'missing factor', event: ((): CorporateActionEvidence => { const e = splitEvent(); delete (e as unknown as Record<string, unknown>).factor; return e; })() },
            { label: 'zero dividend', event: dividendEvent({ amountPerShareMinorUnits: 0 }) },
            { label: 'negative dividend', event: dividendEvent({ amountPerShareMinorUnits: -100 }) },
            { label: 'fractional-paise dividend', event: dividendEvent({ amountPerShareMinorUnits: 150.5 }) },
            { label: 'missing dividend amount', event: ((): CorporateActionEvidence => { const e = dividendEvent(); delete (e as unknown as Record<string, unknown>).amountPerShareMinorUnits; return e; })() },
            { label: 'non-canonical effectiveAt', event: splitEvent({ effectiveAt: '2026-01-03' }) },
            { label: 'non-canonical availableAt', event: splitEvent({ availableAt: '2026-01-02' }) },
            { label: 'recorded before available', event: splitEvent({ availableAt: '2026-01-03T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' }) },
            { label: 'split carrying a dividend amount', event: splitEvent({ amountPerShareMinorUnits: 500 }) },
            { label: 'dividend carrying a split factor', event: dividendEvent({ factor: 2 }) },
            { label: 'rights carrying a factor', event: splitEvent({ type: 'rights', factor: 2 }) },
            { label: 'merger carrying a dividend amount', event: splitEvent({ type: 'merger', amountPerShareMinorUnits: 500 }) },
            { label: 'duplicate evidence id', event: splitEvent({ id: 'evt-ca-1', eventId: 'ca-split-2' }) },
            { label: 'recorded after the run cutoff', event: splitEvent({ recordedAt: '2026-01-15T00:00:00.000Z' }) }
        ];
        for (const { label, event } of cases) {
            const events = label === 'duplicate evidence id' ? [splitEvent(), event] : [event];
            expect(() => run({ corporateActions: events }), label).toThrow(RangeError);
        }
    });

    it('(11) a run with no corporate-action policy configured is rejected — there is no silent default', () => {
        const noPolicy = configuration() as unknown as Record<string, unknown>;
        delete noPolicy.corporateActionPolicy;
        expect(() => run({
            config: noPolicy as unknown as BacktestRunConfiguration,
            corporateActions: [splitEvent()]
        })).toThrow(/explicitly selected/i);
        // An invented policy value is rejected the same way, even with no events.
        expect(() => run({ config: configuration({ corporateActionPolicy: 'adjust-with-evidence' as never }) }))
            .toThrow(/explicitly selected/i);
    });

    it('(12) CORP-005: split-adjusted prices plus a separately supplied split event are rejected as double counting', () => {
        const splitAdjusted = dataset({
            adjustmentBasis: 'split-adjusted',
            bars: dataset().bars.map((item) => ({ ...item, adjustmentBasis: 'split-adjusted' as const }))
        });
        expect(() => run({ datasets: [splitAdjusted], corporateActions: [splitEvent()] }))
            .toThrow(/double counting/i);
        // A dividend event is not double counting against split-adjusted
        // prices (split adjustment does not include dividends), so the
        // dividend policy still applies instead of rejecting the run.
        const dividendOnly = run({ datasets: [splitAdjusted], corporateActions: [dividendEvent()] });
        expect(dividendOnly.decisions[2]?.excludedByCorporateActionInstrumentIds).toEqual(['instrument-1']);
    });

    it('(13) rights, merger, spin-off and delisting fail closed under exclude-affected-periods (CORP-006)', () => {
        for (const type of ['rights', 'merger', 'spin-off', 'delisting'] as const) {
            const event = splitEvent({ type, eventId: `ca-${type}-1` });
            delete (event as unknown as Record<string, unknown>).factor;
            expect(() => run({ corporateActions: [event] }), type).toThrow(/CORP-006/);
            expect(() => run({ corporateActions: [event] }), type).toThrow(new RegExp(type));
        }
        const delisting = splitEvent({ type: 'delisting', eventId: 'ca-delisting-1' });
        delete (delisting as unknown as Record<string, unknown>).factor;
        expect(() => run({
            config: configuration({ corporateActionPolicy: 'require-complete-events' }),
            corporateActions: [delisting]
        })).toThrow(/CORP-006/);
    });

    it('(14) require-complete-events rejects an action knowable only after its effective time (CORP-004)', () => {
        const lateSplit = splitEvent({ availableAt: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' });
        expect(() => run({
            config: configuration({ corporateActionPolicy: 'require-complete-events' }),
            corporateActions: [lateSplit]
        })).toThrow(/after its effective time/i);
        // The same late-known action is tolerated under
        // exclude-affected-periods (test 8): only the strict policy rejects it.
        const tolerated = run({ corporateActions: [lateSplit], decisionTimes: [DEC1] });
        expect(tolerated.decisions).toHaveLength(1);
    });

    it('(15) an ambiguous correction — conflicting versions sharing recordedAt and availableAt — makes the run unavailable', () => {
        const first = splitEvent({ id: 'evt-ca-1', factor: 2 });
        const second = splitEvent({ id: 'evt-ca-2', factor: 3 });
        expect(() => run({ corporateActions: [first, second] })).toThrow(/ambiguous/i);
        // Identical duplicate versions (same values) are not ambiguous:
        // they resolve to the same evidence.
        const twin = run({ corporateActions: [first, splitEvent({ id: 'evt-ca-2' })] });
        expect(twin.corporateActionEvents).toHaveLength(2);
        expect(twin.decisions[2]?.excludedByCorporateActionInstrumentIds).toEqual(['instrument-1']);
    });

    it('(16) evidence outside the run window, or for an unselected instrument, is validated but not enforced', () => {
        const afterWindow = splitEvent({ effectiveAt: '2026-01-05T00:00:00.000Z', availableAt: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' });
        const proceeded = run({
            corporateActions: [afterWindow],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(proceeded.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(proceeded.corporateActionEvents).toEqual([]);

        const unselected = splitEvent({ instrumentId: 'instrument-2', eventId: 'ca-split-2' });
        const alsoProceeded = run({
            corporateActions: [unselected],
            strategy: scriptedStrategy({ [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] })
        });
        expect(alsoProceeded.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(alsoProceeded.corporateActionEvents).toEqual([]);
    });

    it('(17) an order placed before a split takes effect is rejected at its fill session open, not filled at the post-split open', () => {
        // Buy 10 at D1 fills at the D2 open 100 (before the split).
        // Buy 10 at D2 is placed before the split (effective D3 00:00)
        // but its fill session opens exactly at the split: the fill is
        // rejected with a corporate-action reason, never filled at the
        // post-split open.
        const result = run({
            corporateActions: [splitEvent()],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            })
        });
        expect(result.decisions[0]?.orders[0]?.status).toBe('filled');
        expect(result.decisions[0]?.orders[0]?.executedPriceMinorUnits).toBe(10_000);
        expect(result.decisions[1]?.excludedByCorporateActionInstrumentIds).toEqual([]);
        const rejected = result.decisions[1]?.orders[0];
        expect(rejected?.status).toBe('rejected');
        expect(rejected?.filledQuantity).toBe(0);
        expect(rejected?.executionAt).toBeNull();
        expect(rejected?.shortfallReasons.join(' ')).toMatch(/split corporate action/i);
        expect(rejected?.shortfallReasons.join(' ')).toMatch(/ca-split-1/);
        expect(rejected?.fillBarStartAt).toBe(OPEN3);
        expect(result.decisions[1]?.cashMinorUnits).toBe(900_000);
        expect(result.decisions[1]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.metrics.finalCashMinorUnits).toBe(900_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
    });

    it('(18) evidence recorded after the run cutoff is withheld from decisions (projection, direct call)', () => {
        // Direct projection call (no run validation): a record whose
        // recordedAt is after the cutoff is withheld, never visible.
        const lateRecorded = splitEvent({ recordedAt: '2026-01-15T00:00:00.000Z' });
        const view = projectDecisionView({
            decisionAt: DEC3,
            recordedAtCutoff: CUTOFF,
            bars: dataset().bars,
            memberships: universe().memberships,
            corporateActions: [lateRecorded],
            universePointInTimeComplete: true,
            universeSelection: 'point-in-time',
            survivorshipBiasAcknowledged: false
        });
        expect(view.corporateActions).toEqual([]);
        expect(view.withheldCorporateActions).toHaveLength(1);
        expect(view.withheldCorporateActions[0]?.reason).toBe('corporate-action-recorded-after-cutoff');
        // The same record is rejected outright by run validation, which
        // requires evidence to be recorded by the run cutoff.
        expect(() => run({ corporateActions: [lateRecorded] })).toThrow(/after the run recordedAt cutoff/i);
    });
});

describe('strategy view look-ahead hygiene (QA calc audit)', () => {
    it('never exposes withheld future corporate actions/bars or disclosures to the strategy', () => {
        const seen: string[] = [];
        let mutationError: unknown = null;
        const strategy: SimulationStrategy = {
            ...strategyDescriptor,
            evaluate: (view) => {
                seen.push(JSON.stringify(view));
                try {
                    (view.bars[0] as { close: number }).close = 99999;
                } catch (error) {
                    mutationError = error;
                }
                return [];
            },
        };
        const result = run({ corporateActions: [dividendEvent()], strategy });
        // At DEC1 the dividend (effective OPEN3) is not knowable: the
        // audit result still counts it withheld, but the strategy's
        // view must not name it (or any withheld evidence).
        expect(result.decisions[0]?.withheldCorporateActionCount).toBeGreaterThan(0);
        expect(seen[0]).not.toContain('ca-dividend-1');
        expect(seen[0]).toContain('"withheldCorporateActions":[]');
        expect(seen[0]).toContain('"disclosures":[]');
        expect(mutationError).toBeInstanceOf(TypeError);
    });
});
