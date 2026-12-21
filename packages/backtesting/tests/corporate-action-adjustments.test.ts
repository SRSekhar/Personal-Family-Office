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
import type {
    CorporateActionAdjustmentPolicies,
    CorporateActionAdjustmentSwitch
} from '../src/corporate-action-adjustments.js';
import {
    computeDividendCreditMinorUnits,
    computeSplitRestatedQuantityScaled,
    resolveCorporateActionAdjustments
} from '../src/corporate-action-adjustments.js';
import type { SimulationQuantityPolicies } from '../src/quantity-policies.js';
import { validateBacktestRunResult } from '../src/run-storage.js';
import type { SimulationOrderIntent, SimulationRunResult, SimulationStrategy } from '../src/simulation.js';
import { runSimulation } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Fixture prices and dates mirror corporate-actions.test.ts (same
// synthetic instrument, calendar and bars) so expectations can be
// checked against that file: D1 close 100, D2 open 100 / close 110,
// D3 open 110 / close 90, D4 open 90 / close 120 (INR). Capital
// INR 10,000 = 1,000,000 paise; zero fees, commission and slippage.
// A decision at 10:05 on day N fills at the NEXT session's open
// (00:00 on day N+1), never at the signal bar's close. A split or
// dividend effective 2026-01-03T00:00:00Z (OPEN3) and knowable from
// 2026-01-02 is first visible at the DEC3 decision.
//
// Hand-computed expectations:
// - Buy 10 at DEC1 fills D2 open 100 -> cash 900,000 paise, 10 shares.
// - Split 2:1 at DEC3 -> 20 shares. Final value 900,000 + 20 x 12,000
//   (D4 close 120) = 1,140,000 paise, total return +14%.
// - Dividend INR 5.00/share at DEC3 on 10 shares -> +5,000 paise.
//   Final value 905,000 + 10 x 12,000 = 1,025,000, return +2.5%.
// - Reverse split 1:2 (factor 0.5) at DEC3 -> 5 shares. Final value
//   900,000 + 5 x 12,000 = 960,000, return -4%.
// - Both enabled, same effective time: application order is by eventId,
//   so 'ca-dividend-1' credits first (10 x 500 = 5,000) and then
//   'ca-split-1' restates 10 -> 20. Final cash 905,000, holdings 20,
//   final value 905,000 + 20 x 12,000 = 1,145,000.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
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

function dividendEvent(overrides: Partial<CorporateActionEvidence> = {}): CorporateActionEvidence {
    return {
        id: 'evt-ca-2',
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
    corporateActions?: readonly CorporateActionEvidence[];
    decisionTimes?: readonly string[];
    strategy?: SimulationStrategy;
    adjustments?: CorporateActionAdjustmentPolicies;
    quantityPolicies?: SimulationQuantityPolicies;
} = {}): SimulationRunResult {
    return runSimulation({
        configuration: overrides.config ?? configuration(),
        context: {
            datasets: [dataset()],
            universe: universe(),
            calendar: calendar(),
            corporateActions: overrides.corporateActions ?? []
        },
        decisionTimes: overrides.decisionTimes ?? [DEC1, DEC2, DEC3, DEC4],
        strategy: overrides.strategy ?? scriptedStrategy({}),
        executionAssumptions: zeroAssumptions,
        corporateActionAdjustments: overrides.adjustments,
        quantityPolicies: overrides.quantityPolicies
    });
}

const buyTenAtDec1 = scriptedStrategy({
    [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
});

describe('corporate-action adjustment opt-ins (CORP-007 split restatement, CORP-008 dividend cash credit)', () => {
    it('(1) default (no opt-in): a split never restates holdings and no adjustment is recorded', () => {
        const result = run({ corporateActions: [splitEvent()], strategy: buyTenAtDec1 });
        expect(result.corporateActionAdjustments).toEqual({
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false
        });
        expect(result.corporateActionAdjustmentsApplied).toEqual([]);
        expect(result.corporateActionAdjustmentLimitation).toMatch(/both disabled/i);
        expect(result.corporateActionLimitation).toMatch(/no policy adjusts a price/i);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
    });

    it('(2) split opt-in: holdings 10 -> 20 at DEC3, bars never restated, final value 1,140,000 (+14%)', () => {
        const result = run({
            corporateActions: [splitEvent()],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC3]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }]
            }),
            adjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.corporateActionAdjustments.splitRestatementEnabled).toBe(true);
        expect(result.corporateActionAdjustments.dividendCashCreditEnabled).toBe(false);
        expect(result.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(result.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-split-1',
            instrumentId: 'instrument-1',
            type: 'split',
            effectiveAt: OPEN3,
            appliedAt: DEC3,
            quantityBeforeShares: 10,
            quantityAfterShares: 20,
            cashCreditMinorUnits: 0,
            factor: 2,
            amountPerShareMinorUnits: null
        });
        // The split applies once: DEC4 still holds 20, not 40.
        expect(result.decisions[2]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 20 }]);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 20 }]);
        // A buy after the split is still excluded: the adjustment does
        // not lift the corporate-action exclusion.
        expect(result.decisions[2]?.orders[0]?.status).toBe('rejected');
        expect(result.decisions[2]?.orders[0]?.shortfallReasons.join(' ')).toMatch(/split corporate action/i);
        // DEC3 valuation uses the post-split close 90 on 20 shares:
        // 900,000 cash + 20 x 9,000 = 1,080,000. Final: D4 close 120.
        expect(result.decisions[2]?.portfolioValueMinorUnits).toBe(1_080_000);
        expect(result.metrics.finalCashMinorUnits).toBe(900_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_140_000);
        expect(result.metrics.totalReturn).toBeCloseTo(0.14, 12);
        expect(result.corporateActionAdjustmentLimitation).toMatch(/caller assumption/i);
        expect(result.corporateActionAdjustmentLimitation).toMatch(/historical bars are never rewritten/i);
        expect(result.corporateActionLimitation).toMatch(/only adjustments applied are the explicitly opted-in/i);
        expect(result.decisions[2]?.disclosures.join(' ')).toMatch(/split restatement applied/i);
    });

    it('(3) dividend opt-in: 10 shares x 500 paise = 5,000 credited at DEC3, final value 1,025,000 (+2.5%)', () => {
        const result = run({
            corporateActions: [dividendEvent()],
            strategy: buyTenAtDec1,
            adjustments: { dividendCashCredit: { enabled: true } }
        });
        expect(result.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(result.corporateActionAdjustmentsApplied[0]).toEqual({
            eventId: 'ca-dividend-1',
            instrumentId: 'instrument-1',
            type: 'dividend',
            effectiveAt: OPEN3,
            appliedAt: DEC3,
            quantityBeforeShares: 10,
            quantityAfterShares: 10,
            cashCreditMinorUnits: 5000,
            factor: null,
            amountPerShareMinorUnits: 500
        });
        expect(result.decisions[1]?.cashMinorUnits).toBe(900_000);
        expect(result.decisions[2]?.cashMinorUnits).toBe(905_000);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.metrics.finalCashMinorUnits).toBe(905_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_025_000);
        expect(result.metrics.totalReturn).toBeCloseTo(0.025, 12);
        expect(result.corporateActionAdjustmentLimitation).toMatch(/no pay-date modelling/i);
    });

    it('(4) reverse split (factor 0.5) opt-in: holdings 10 -> 5, final value 960,000 (-4%)', () => {
        const result = run({
            corporateActions: [splitEvent({ factor: 0.5 })],
            strategy: buyTenAtDec1,
            adjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.corporateActionAdjustmentsApplied[0]?.quantityAfterShares).toBe(5);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(960_000);
        expect(result.metrics.totalReturn).toBeCloseTo(-0.04, 12);
    });

    it('(5) both opt-ins, same effective time: dividend credits first (eventId order), then the split restates', () => {
        const result = run({
            // Supplied split-first to prove application order follows
            // eventId, not input order.
            corporateActions: [splitEvent(), dividendEvent()],
            strategy: buyTenAtDec1,
            adjustments: { splitRestatement: { enabled: true }, dividendCashCredit: { enabled: true } }
        });
        expect(result.corporateActionAdjustmentsApplied.map((record) => record.type)).toEqual(['dividend', 'split']);
        expect(result.corporateActionAdjustmentsApplied[0]?.cashCreditMinorUnits).toBe(5000);
        expect(result.corporateActionAdjustmentsApplied[1]?.quantityAfterShares).toBe(20);
        expect(result.metrics.finalCashMinorUnits).toBe(905_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_145_000);
    });

    it('(6) split opt-in with no holding: a zero-quantity record is still applied once, cash unchanged', () => {
        const result = run({
            corporateActions: [splitEvent()],
            adjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.corporateActionAdjustmentsApplied).toHaveLength(1);
        expect(result.corporateActionAdjustmentsApplied[0]?.quantityBeforeShares).toBe(0);
        expect(result.corporateActionAdjustmentsApplied[0]?.quantityAfterShares).toBe(0);
        expect(result.metrics.finalCashMinorUnits).toBe(1_000_000);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_000_000);
    });

    it('(7) an event effective after the last decision is never applied', () => {
        const lateSplit = splitEvent({
            effectiveAt: '2026-01-04T12:00:00.000Z',
            availableAt: '2026-01-02T00:00:00.000Z',
            recordedAt: '2026-01-02T00:00:00.000Z'
        });
        const result = run({
            corporateActions: [lateSplit],
            strategy: buyTenAtDec1,
            adjustments: { splitRestatement: { enabled: true } }
        });
        expect(result.corporateActionAdjustmentsApplied).toEqual([]);
        expect(result.decisions[3]?.holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);
    });

    it('(8) a split restatement that is not representable rejects the run instead of rounding', () => {
        expect(() => { run({
            corporateActions: [splitEvent({ factor: 0.5 })],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 9 }]
            }),
            adjustments: { splitRestatement: { enabled: true } }
        }); }).toThrow(/not representable/i);
    });

    it('(9) a dividend credit that is not a whole number of paise rejects the run instead of rounding', () => {
        // 0.1 shares (fractional opt-in, 1 decimal place) at 501 paise
        // per share credits 50.1 paise — not representable in paise.
        expect(() => { run({
            corporateActions: [dividendEvent({ amountPerShareMinorUnits: 501 })],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 0.1 }]
            }),
            adjustments: { dividendCashCredit: { enabled: true } },
            quantityPolicies: { fractionalShares: { enabled: true, maxDecimalPlaces: 1 } }
        }); }).toThrow(/whole number of paise/i);
    });

    it('(10) policy validation fails closed: unknown keys, non-boolean switches, and opt-ins under reject-any-action', () => {
        expect(resolveCorporateActionAdjustments(undefined, 'exclude-affected-periods')).toEqual({
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false
        });
        expect(resolveCorporateActionAdjustments({}, 'exclude-affected-periods')).toEqual({
            splitRestatementEnabled: false,
            dividendCashCreditEnabled: false
        });
        expect(resolveCorporateActionAdjustments(
            { splitRestatement: { enabled: true } }, 'require-complete-events'
        )).toEqual({ splitRestatementEnabled: true, dividendCashCreditEnabled: false });
        expect(() => resolveCorporateActionAdjustments(
            { splitRestatement: { enabled: true }, unknown: true } as unknown as CorporateActionAdjustmentPolicies,
            'exclude-affected-periods'
        )).toThrow(/unknown field/i);
        expect(() => resolveCorporateActionAdjustments(
            { splitRestatement: { enabled: 'yes' } as unknown as CorporateActionAdjustmentSwitch },
            'exclude-affected-periods'
        )).toThrow(/boolean/i);
        expect(() => resolveCorporateActionAdjustments(
            { splitRestatement: { enabled: true } }, 'reject-any-action'
        )).toThrow(/reject-any-action/i);
        expect(() => resolveCorporateActionAdjustments(
            { dividendCashCredit: { enabled: true } }, 'reject-any-action'
        )).toThrow(/reject-any-action/i);
        // The same rejection surfaces through runSimulation.
        expect(() => run({
            config: configuration({ corporateActionPolicy: 'reject-any-action' }),
            corporateActions: [splitEvent()],
            adjustments: { splitRestatement: { enabled: true } }
        })).toThrow(/reject-any-action/i);
    });

    it('(11) pure adjustment arithmetic: split restatement and dividend credit', () => {
        expect(computeSplitRestatedQuantityScaled(10, 2, 1)).toBe(20);
        expect(computeSplitRestatedQuantityScaled(10, 0.5, 1)).toBe(5);
        expect(() => computeSplitRestatedQuantityScaled(9, 0.5, 1)).toThrow(/not representable/i);
        expect(computeDividendCreditMinorUnits(10, 500, 1)).toBe(5000);
        expect(computeDividendCreditMinorUnits(0, 500, 1)).toBe(0);
        expect(() => computeDividendCreditMinorUnits(1, 501, 10)).toThrow(/whole number of paise/i);
    });

    it('(12) an adjusted run verifies in run storage, and a tampered dividend credit fails verification', () => {
        const config = configuration();
        const result = run({
            corporateActions: [splitEvent(), dividendEvent()],
            strategy: buyTenAtDec1,
            adjustments: { splitRestatement: { enabled: true }, dividendCashCredit: { enabled: true } }
        });
        const provenance = result.datasetVersions.map((version) => ({
            id: version.id,
            version: version.version,
            contentDigest: version.contentDigest
        }));
        expect(() => { validateBacktestRunResult(result, config, provenance); }).not.toThrow();
        const tampered = JSON.parse(JSON.stringify(result)) as SimulationRunResult;
        const tamperedRecord = tampered.corporateActionAdjustmentsApplied[0];
        if (tamperedRecord === undefined || tamperedRecord.type !== 'dividend') {
            throw new Error('Expected the first applied adjustment to be the dividend credit.');
        }
        (tamperedRecord as { cashCreditMinorUnits: number }).cashCreditMinorUnits += 1;
        expect(() => { validateBacktestRunResult(tampered, config, provenance); })
            .toThrow(/does not equal quantity before/i);
        const tamperedCash = JSON.parse(JSON.stringify(result)) as SimulationRunResult;
        (tamperedCash.metrics as { finalCashMinorUnits: number }).finalCashMinorUnits += 1;
        expect(() => { validateBacktestRunResult(tamperedCash, config, provenance); }).toThrow(/reconcile/i);
    });
});

describe('late-known adjustment basis (QA calc audit)', () => {
    it('fails closed when a fill executed at/after the effective time before the split was knowable', () => {
        // Buy signalled DEC2 fills at OPEN3, the split effective
        // instant, but the split only becomes knowable later that
        // morning, so fill-time exclusion could not block it. The
        // bought shares are already in post-split terms; restating
        // current holdings at DEC3 would multiply them again.
        const lateKnownSplit = splitEvent({
            availableAt: '2026-01-03T05:00:00.000Z',
            recordedAt: '2026-01-03T05:00:00.000Z',
        });
        expect(() => run({
            corporateActions: [lateKnownSplit],
            strategy: scriptedStrategy({
                [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                [DEC2]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
            }),
            adjustments: { splitRestatement: { enabled: true } },
        })).toThrow(/not the effective-time basis/);
    });
});
