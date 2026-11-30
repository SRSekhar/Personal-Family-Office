import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
    CorporateActionEvidence,
} from '../src/contracts.js';
import type {
    PaperPortfolioConfiguration,
    PaperPortfolioReport,
    PaperTransactionTaxConfiguration,
} from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import {
    PAPER_PORTFOLIO_SNAPSHOT_FORMAT,
    PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION,
    PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES,
    parsePaperPortfolioSnapshot,
    serializePaperPortfolioSnapshot,
    validatePaperPortfolioSnapshotRecord,
} from '../src/paper-portfolio-snapshot.js';
import * as snapshotModule from '../src/paper-portfolio-snapshot.js';
import { canonicalizeJsonValue } from '../src/run-storage.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The paper fixtures mirror packages/backtesting/tests/consolidated-holdings.test.ts
// (same synthetic bars, closes 100 / 110) so every expected figure
// below is hand-calculated in the test comments.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

function bar(
    overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string },
): BacktestBarObservation {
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
        ...overrides,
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
    pointInTimeStatus: 'per-observation' as const,
};

function dataset(overrides: Partial<BacktestDataset> = {}): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: {
            instrumentId: 'instrument-1',
            name: 'Synthetic Instrument',
            currency: Currency.INR,
            symbol: 'SYN',
            exchange: 'NSE',
        },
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
        bars: [
            bar({
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: DAY1,
                close: 100,
                availableAt: DEC1,
                recordedAt: '2026-01-01T11:00:00.000Z',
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
        ...overrides,
    };
}

function universe(overrides: Partial<BacktestUniverse> = {}): BacktestUniverse {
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
        ...overrides,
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
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
        ...overrides,
    };
}

function configuration(
    overrides: Partial<BacktestRunConfiguration> = {},
): BacktestRunConfiguration {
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
            id: 'strategy-1',
            version: '1.0.0',
            implementationDigest: digest,
            parametersDigest: digest,
            supportedIntervals: ['1d'],
        },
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
            currency: Currency.INR,
            implementationDigest: digest,
            parametersDigest: digest,
        },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
        ...overrides,
    };
}

const zeroAssumptions: SimulationExecutionAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill',
};

const zeroTax: PaperTransactionTaxConfiguration = {
    buyBasisPoints: 0,
    sellBasisPoints: 0,
    description:
        'Synthetic test tax configuration: explicit zero on buys and sells; no capital-gains tax modelled.',
};

function paperConfig(paperAccountId: string): PaperPortfolioConfiguration {
    return {
        paperAccountId,
        initialCapitalMinorUnits: 1_000_000,
        runConfiguration: configuration(),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: zeroAssumptions,
        taxConfiguration: zeroTax,
    };
}

/** Buy `quantity` at DEC1 (fills D2 open 100); at DEC2 the holding is valued at the D2 close 110. */
function buyFillReport(paperAccountId: string, quantity: number): PaperPortfolioReport {
    const portfolio = createPaperPortfolio(paperConfig(paperAccountId));
    portfolio.placeOrder({ instrumentId: 'instrument-1', side: 'buy', quantity, placedAt: DEC1 });
    portfolio.advanceTo(DEC2);
    return portfolio.getReport();
}

/** Synthetic CORP-008 dividend: INR 5.00 per share, effective 2026-01-03, evidenced 2026-01-02. */
function dividendEvent(): CorporateActionEvidence {
    return {
        id: 'evt-ca-2',
        eventId: 'ca-dividend-1',
        instrumentId: 'instrument-1',
        type: 'dividend',
        effectiveAt: '2026-01-03T00:00:00.000Z',
        availableAt: '2026-01-02T00:00:00.000Z',
        recordedAt: '2026-01-02T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'synthetic-ca-evidence-1',
        amountPerShareMinorUnits: 500,
    };
}

/** Buy 10 at DEC1, then 10 x INR 5.00 dividend credited at DEC3; the cash-movement ledger carries the credit. */
function dividendReport(paperAccountId: string): PaperPortfolioReport {
    const config = paperConfig(paperAccountId);
    const portfolio = createPaperPortfolio({
        ...config,
        runConfiguration: configuration({ corporateActionPolicy: 'exclude-affected-periods' }),
        context: { ...config.context, corporateActions: [dividendEvent()] },
        corporateActionAdjustments: { dividendCashCredit: { enabled: true } },
    });
    portfolio.placeOrder({
        instrumentId: 'instrument-1',
        side: 'buy',
        quantity: 10,
        placedAt: DEC1,
    });
    portfolio.advanceTo(DEC3);
    return portfolio.getReport();
}

describe('paper portfolio snapshot round-trip', () => {
    it('round-trips a paper report with a stable digest that is the SHA-256 of the canonical bytes', () => {
        const report = buyFillReport('paper-1', 10);
        // Buy 10 at INR 100, valued at the D2 close 110: cash 900000,
        // holding 10 x 11000 = 110000, total 1010000.
        expect(report.cashMinorUnits).toBe(900_000);
        expect(report.portfolioValueMinorUnits).toBe(1_010_000);
        const first = serializePaperPortfolioSnapshot(report);
        expect(first.record).toEqual({
            format: PAPER_PORTFOLIO_SNAPSHOT_FORMAT,
            formatVersion: PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION,
            report,
        });
        expect(Object.keys(first.record).sort()).toEqual(['format', 'formatVersion', 'report']);
        expect('savedAt' in first.record).toBe(false);
        expect(first.digest).toMatch(/^[a-f0-9]{64}$/u);
        // Independent digest check: SHA-256 of the canonical bytes.
        expect(first.digest).toBe(
            createHash('sha256').update(first.canonicalJson, 'utf8').digest('hex'),
        );
        // Serializing the same report again yields identical bytes and digest.
        const second = serializePaperPortfolioSnapshot(report);
        expect(second.canonicalJson).toBe(first.canonicalJson);
        expect(second.digest).toBe(first.digest);
        // Parsing the bytes reproduces the record exactly.
        const parsed = parsePaperPortfolioSnapshot(first.canonicalJson);
        expect(parsed).toEqual(first.record);
        expect(parsed.report).toEqual(report);
        // The record validates against its own digest and rejects a wrong one.
        expect(() => {
            validatePaperPortfolioSnapshotRecord(parsed, first.digest);
        }).not.toThrow();
        expect(() => {
            validatePaperPortfolioSnapshotRecord(parsed, 'b'.repeat(64));
        }).toThrow(/digest mismatch/);
        expect(() => {
            validatePaperPortfolioSnapshotRecord(parsed, 'not-a-digest');
        }).toThrow(/64-hex/);
    });

    it('round-trips a report carrying a CORP-008 dividend credit and its cash-movement ledger', () => {
        const report = dividendReport('paper-1');
        expect(report.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(report.cashMovements.some((movement) => movement.kind === 'dividend')).toBe(true);
        const { record, canonicalJson, digest } = serializePaperPortfolioSnapshot(report);
        const parsed = parsePaperPortfolioSnapshot(canonicalJson);
        expect(parsed).toEqual(record);
        expect(parsed.report.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(parsed.report.cashMovements).toEqual(report.cashMovements);
        expect(parsed.report.cashMinorUnits).toBe(report.cashMinorUnits);
        expect(() => {
            validatePaperPortfolioSnapshotRecord(parsed, digest);
        }).not.toThrow();
    });

    it('yields the same digest regardless of the key order of the report object', () => {
        const report = buyFillReport('paper-1', 10);
        const reordered = Object.fromEntries(
            Object.entries(report).reverse(),
        ) as PaperPortfolioReport;
        expect(serializePaperPortfolioSnapshot(reordered).digest).toBe(
            serializePaperPortfolioSnapshot(report).digest,
        );
    });

    it('rejects a tampered report: cash changed by one paise breaks the ledger reconciliation', () => {
        const report = buyFillReport('paper-1', 10);
        const { record, canonicalJson } = serializePaperPortfolioSnapshot(report);
        const tampered = structuredClone(record);
        tampered.report = {
            ...tampered.report,
            cashMinorUnits: tampered.report.cashMinorUnits + 1,
        };
        // The tampered record can never be serialized (fail-closed),
        // and its canonical bytes can never be parsed.
        expect(() => serializePaperPortfolioSnapshot(tampered.report)).toThrow(
            /does not equal portfolio value/,
        );
        expect(() => parsePaperPortfolioSnapshot(canonicalizeJsonValue(tampered))).toThrow(
            /does not equal portfolio value/,
        );
        // The untampered bytes still parse after the tamper attempt.
        expect(parsePaperPortfolioSnapshot(canonicalJson)).toEqual(record);
    });

    it('rejects non-canonical JSON: pretty-printed and key-shuffled forms are never repaired', () => {
        const { record, canonicalJson } = serializePaperPortfolioSnapshot(
            buyFillReport('paper-1', 10),
        );
        const parsed = JSON.parse(canonicalJson) as Record<string, unknown>;
        expect(() => parsePaperPortfolioSnapshot(JSON.stringify(parsed, null, 2))).toThrow(
            /not in canonical form/,
        );
        const shuffled = Object.fromEntries(Object.entries(parsed).reverse());
        expect(() => parsePaperPortfolioSnapshot(JSON.stringify(shuffled))).toThrow(
            /not in canonical form/,
        );
        expect(() => parsePaperPortfolioSnapshot(canonicalizeJsonValue(record))).not.toThrow();
    });

    it('rejects non-string, invalid and oversized snapshot inputs', () => {
        expect(() => parsePaperPortfolioSnapshot(42)).toThrow(/canonical JSON string/);
        expect(() => parsePaperPortfolioSnapshot(null)).toThrow(/canonical JSON string/);
        expect(() => parsePaperPortfolioSnapshot('{not json')).toThrow(/not valid JSON/);
        expect(() =>
            parsePaperPortfolioSnapshot('x'.repeat(PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES + 1)),
        ).toThrow(/exceeds the .* limit/);
    });

    it('rejects unknown envelope fields and a wrong format or version', () => {
        const { record, canonicalJson } = serializePaperPortfolioSnapshot(
            buyFillReport('paper-1', 10),
        );
        const withExtra = { ...record, savedAt: '2026-01-02T00:00:00.000Z' };
        expect(() => {
            validatePaperPortfolioSnapshotRecord(withExtra);
        }).toThrow(/unknown field 'savedAt'/);
        expect(() => parsePaperPortfolioSnapshot(canonicalizeJsonValue(withExtra))).toThrow(
            /unknown field 'savedAt'/,
        );
        const wrongFormat = { ...record, format: 'OTHER-FORMAT' };
        expect(() => {
            validatePaperPortfolioSnapshotRecord(wrongFormat);
        }).toThrow(/format must be/);
        const wrongVersion = { ...record, formatVersion: 2 };
        expect(() => {
            validatePaperPortfolioSnapshotRecord(wrongVersion);
        }).toThrow(/formatVersion must be 1/);
        expect(() => {
            validatePaperPortfolioSnapshotRecord(null);
        }).toThrow(/must be an object/);
        expect(parsePaperPortfolioSnapshot(canonicalJson)).toEqual(record);
    });

    it('rejects an invalid report at serialize time, including a non-object', () => {
        expect(() => serializePaperPortfolioSnapshot(null)).toThrow(/must be an object/);
        const report = buyFillReport('paper-1', 10);
        expect(() => serializePaperPortfolioSnapshot({ ...report, currency: 'USD' })).toThrow(
            /INR only/,
        );
        const noLedger = structuredClone(report);
        noLedger.cashMovements = [];
        expect(() => serializePaperPortfolioSnapshot(noLedger)).toThrow(/cashMovements/);
    });

    it('exposes no store, save, load, delete, prune, expire or retire API', () => {
        expect(Object.keys(snapshotModule).sort()).toEqual([
            'PAPER_PORTFOLIO_SNAPSHOT_FORMAT',
            'PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION',
            'PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES',
            'paperPortfolioSnapshotDigest',
            'parsePaperPortfolioSnapshot',
            'serializePaperPortfolioSnapshot',
            'validatePaperPortfolioSnapshotRecord',
        ]);
        for (const key of Object.keys(snapshotModule)) {
            expect(key).not.toMatch(/save|load|store|delete|prune|expire|retire/i);
        }
    });
});
