// Shared synthetic fixtures for the dashboard simulation-run tests.
//
// Synthetic fixtures only; no live market data. Prices are synthetic INR
// values. The scenario mirrors the EXEC-001 shape in
// `packages/backtesting/tests/simulation.test.ts` (test 1): buy 10 shares
// at the first decision, sell 10 at the third, zero costs/slippage.
// Hand-calculated: buy fills at the 2026-01-02 open (INR 100) -> cash
// INR 9,000, holdings 10; sell fills at the 2026-01-04 open (INR 90) ->
// cash INR 9,900, holdings 0; final portfolio value 990,000 paise,
// total return -0.01.
export const DIGEST = 'a'.repeat(64);
export const DAY1 = '2026-01-01T10:00:00.000Z';
export const DAY2 = '2026-01-02T10:00:00.000Z';
export const DAY3 = '2026-01-03T10:00:00.000Z';
export const DAY4 = '2026-01-04T10:00:00.000Z';
export const DEC1 = '2026-01-01T10:05:00.000Z';
export const DEC2 = '2026-01-02T10:05:00.000Z';
export const DEC3 = '2026-01-03T10:05:00.000Z';
export const DEC4 = '2026-01-04T10:05:00.000Z';
export const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(overrides) {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 100,
        currency: 'INR',
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: '2026-01-01T10:05:00.000Z',
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides,
    };
}

export function syntheticDataset() {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: {
            instrumentId: 'instrument-1',
            name: 'Synthetic Instrument',
            currency: 'INR',
            symbol: 'SYN',
            exchange: 'NSE',
        },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source: {
            kind: 'user-supplied',
            name: 'Synthetic fixture',
            licenseName: 'Synthetic fixture terms',
            licenseStatus: 'reviewed',
            attributionText: 'Synthetic test data; not live market data.',
            retrievedAt: '2026-01-01T00:00:00.000Z',
            contentDigest: DIGEST,
            licenseReviewedAt: '2026-01-01T00:00:00.000Z',
            pointInTimeStatus: 'per-observation',
        },
        contentDigest: DIGEST,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
        bars: [
            bar({
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: DAY1,
                close: 100,
                availableAt: DEC1,
            }),
            bar({
                startAt: '2026-01-02T00:00:00.000Z',
                endAt: DAY2,
                open: 100,
                high: 115,
                low: 100,
                close: 110,
                availableAt: DEC2,
                recordedAt: '2026-01-02T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-03T00:00:00.000Z',
                endAt: DAY3,
                open: 110,
                high: 112,
                low: 88,
                close: 90,
                availableAt: DEC3,
                recordedAt: '2026-01-03T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-04T00:00:00.000Z',
                endAt: DAY4,
                open: 90,
                high: 122,
                low: 90,
                close: 120,
                availableAt: DEC4,
                recordedAt: '2026-01-04T11:00:00.000Z',
            }),
        ],
    };
}

export function syntheticUniverse() {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [
            {
                id: 'membership-1',
                instrumentId: 'instrument-1',
                status: 'included',
                effectiveFrom: '2025-01-01T00:00:00.000Z',
                availableAt: '2025-01-01T00:00:00.000Z',
                recordedAt: '2026-01-01T00:00:00.000Z',
                sourceEvidenceId: 'synthetic-evidence-1',
            },
        ],
    };
}

export function syntheticCalendar() {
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
    };
}

/** Run configuration WITHOUT `strategy`: the server derives it from `orders`. */
export function syntheticConfiguration(overrides = {}) {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        recordedAtCutoff: CUTOFF,
        currency: 'INR',
        initialCapital: { amount: 10000, currency: 'INR' },
        datasetIds: ['dataset-1'],
        universeId: 'universe-1',
        universeVersion: 1,
        universeSelection: 'point-in-time',
        survivorshipBiasAcknowledged: false,
        calendarId: 'calendar-1',
        calendarVersion: 1,
        execution: {
            signalTiming: 'bar-close',
            fillTiming: 'next-bar-open',
            orderType: 'market',
            slippageBasisPoints: 0,
            maxVolumeParticipation: 1,
            missingVolumePolicy: 'reject-order',
            insufficientVolumePolicy: 'partial-fill',
            unfilledRemainderPolicy: 'expire',
        },
        costModel: {
            id: 'costs-1',
            version: '1',
            currency: 'INR',
            implementationDigest: DIGEST,
            parametersDigest: DIGEST,
        },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
        ...overrides,
    };
}

export const ZERO_ASSUMPTIONS = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill',
};

export function syntheticRunRequest(overrides = {}) {
    return {
        configuration: syntheticConfiguration(overrides.configuration ?? {}),
        universe: syntheticUniverse(),
        calendar: syntheticCalendar(),
        datasetSelections: [{ id: 'dataset-1', version: 1 }],
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        orders: {
            [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
            [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }],
        },
        executionAssumptions: { ...ZERO_ASSUMPTIONS },
        ...overrides.request,
    };
}
