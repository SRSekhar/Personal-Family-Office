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
    ConsolidatedAccountInput,
    ConsolidatedHoldingsReport,
    RealLedgerCurrencySummaryInput,
} from '../src/consolidated-holdings.js';
import {
    buildConsolidatedHoldingsReport,
    FAMILY_DRAWDOWN_UNAVAILABLE_REASON,
    FAMILY_XIRR_UNAVAILABLE_REASON,
    paperReportToConsolidatedAccount,
    REAL_ACCOUNT_XIRR_UNAVAILABLE_REASON,
    realLedgerCurrencyToConsolidatedAccount,
    realLedgerCurrencyToConsolidatedAccounts,
    renderConsolidatedHoldingsCsv,
    renderConsolidatedHoldingsHtml,
    validateConsolidatedHoldingsReport,
} from '../src/consolidated-holdings.js';
import type {
    PaperPortfolioConfiguration,
    PaperPortfolioReport,
    PaperTransactionTaxConfiguration,
} from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The paper fixtures mirror packages/backtesting/tests/paper-reporting.test.ts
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
function buyFillReport(paperAccountId: string, quantity: number): PaperPortfolioReport {
    const portfolio = createPaperPortfolio(paperConfig(paperAccountId));
    portfolio.placeOrder({ instrumentId: 'instrument-1', side: 'buy', quantity, placedAt: DEC1 });
    portfolio.advanceTo(DEC2);
    return portfolio.getReport();
}

/** Hand-built account input; every figure is stated explicitly so the consolidation arithmetic is pinned. */
function accountInput(overrides: Partial<ConsolidatedAccountInput> = {}): ConsolidatedAccountInput {
    return {
        accountId: 'account-1',
        kind: 'paper',
        currency: 'INR',
        asOf: DEC2,
        cashMinorUnits: 900_000,
        holdings: [
            {
                instrumentId: 'instrument-1',
                instrumentName: 'Synthetic Instrument',
                assetClass: 'Equity',
                quantity: 10,
                costBasisMinorUnits: 100_000,
                currentPriceMinorUnits: 11_000,
                valueMinorUnits: 110_000,
                unrealizedPnlMinorUnits: 10_000,
            },
        ],
        costBasisMinorUnits: 100_000,
        realizedPnlMinorUnits: 0,
        dividendIncomeMinorUnits: 0,
        interestIncomeMinorUnits: 0,
        feesMinorUnits: 0,
        taxesMinorUnits: 0,
        xirr: 0.01,
        xirrUnavailableReason: null,
        maxDrawdown: 0,
        maxDrawdownUnavailableReason: null,
        ...overrides,
    };
}

/** Real-ledger currency summary in major units, mirroring the overview test fixture: buys 10@100 + 10@120, sell 12@150, dividend 25, interest 3, fee 10, tax 5, valuation 160. */
function realSummary(
    overrides: Partial<RealLedgerCurrencySummaryInput> = {},
): RealLedgerCurrencySummaryInput {
    return {
        currency: 'INR',
        asOfDate: '2026-03-31T23:59:59.999Z',
        costBasis: 960,
        marketValue: 1280,
        realizedGain: 560,
        unrealizedGain: 320,
        dividendIncome: 25,
        interestIncome: 3,
        fees: 10,
        taxes: 5,
        cash: { status: 'available', balance: 10000, reason: null },
        performance: { status: 'available', xirr: 0.05, reason: null },
        topHoldings: [
            {
                instrumentName: 'Example equity',
                accountName: 'Brokerage',
                instrumentType: 'Equity',
                quantity: 8,
                marketValue: 1280,
                unrealizedGain: 320,
            },
        ],
        unvaluedHoldings: [],
        ...overrides,
    };
}

/** Real-ledger currency summary with a per-account breakdown: Brokerage (the holding + INR 6000 cash) and ISA (cash-only, INR 4000). Currency figures are the exact sums of the two accounts. */
function realSummaryWithAccounts(
    overrides: Partial<RealLedgerCurrencySummaryInput> = {},
): RealLedgerCurrencySummaryInput {
    return realSummary({
        accounts: [
            {
                accountId: 'a1',
                accountName: 'Brokerage',
                costBasis: 960,
                marketValue: 1280,
                realizedGain: 560,
                unrealizedGain: 320,
                dividendIncome: 25,
                interestIncome: 3,
                fees: 10,
                taxes: 5,
                cash: { status: 'available', balance: 6000, reason: null },
                topHoldings: [
                    {
                        instrumentName: 'Example equity',
                        accountId: 'a1',
                        accountName: 'Brokerage',
                        instrumentType: 'Equity',
                        quantity: 8,
                        marketValue: 1280,
                        unrealizedGain: 320,
                    },
                ],
                unvaluedHoldings: [],
            },
            {
                accountId: 'a2',
                accountName: 'ISA',
                costBasis: 0,
                marketValue: 0,
                realizedGain: 0,
                unrealizedGain: 0,
                dividendIncome: 0,
                interestIncome: 0,
                fees: 0,
                taxes: 0,
                cash: { status: 'available', balance: 4000, reason: null },
                topHoldings: [],
                unvaluedHoldings: [],
            },
        ],
        topHoldings: [
            {
                instrumentName: 'Example equity',
                accountId: 'a1',
                accountName: 'Brokerage',
                instrumentType: 'Equity',
                quantity: 8,
                marketValue: 1280,
                unrealizedGain: 320,
            },
        ],
        ...overrides,
    });
}

type Mutable<T> = {
    -readonly [K in keyof T]: T[K] extends ReadonlyArray<infer U>
        ? Array<Mutable<U>>
        : T[K] extends object | null
          ? Mutable<T[K]>
          : T[K];
};

function cloneReport(report: ConsolidatedHoldingsReport): Mutable<ConsolidatedHoldingsReport> {
    return structuredClone<ConsolidatedHoldingsReport>(
        report,
    ) as Mutable<ConsolidatedHoldingsReport>;
}

function must<T>(value: T | undefined, label: string): T {
    if (value === undefined) {
        throw new Error(`Expected ${label} to exist.`);
    }
    return value;
}

describe('consolidated family holdings', () => {
    it('(1) consolidates two paper accounts with hand-computed family totals', () => {
        // paper-1: buy 10 @100 → cash 900000, holding 10x11000=110000, cost 100000, unrealised +10000, total 1010000.
        // paper-2: buy 5 @100 → cash 950000, holding 5x11000=55000, cost 50000, unrealised +5000, total 1005000.
        // Family: cash 1850000, holdings 165000, cost 150000, realised 0, unrealised 15000, net 15000, total 2015000, return 0.10.
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                paperReportToConsolidatedAccount(buyFillReport('paper-1', 10)),
                paperReportToConsolidatedAccount(buyFillReport('paper-2', 5)),
            ],
        });
        expect(report.version).toBe('consolidated-holdings-v1');
        expect(report.asOf).toBe(DEC2);
        expect(report.currencies).toHaveLength(1);
        const family = must(report.currencies[0], 'INR family');
        expect(family.currency).toBe('INR');
        expect(family.accountCount).toBe(2);
        expect(family.cashMinorUnits).toBe(1_850_000);
        expect(family.holdingsValueMinorUnits).toBe(165_000);
        expect(family.costBasisMinorUnits).toBe(150_000);
        expect(family.realizedPnlMinorUnits).toBe(0);
        expect(family.unrealizedPnlMinorUnits).toBe(15_000);
        expect(family.netGainMinorUnits).toBe(15_000);
        expect(family.totalValueMinorUnits).toBe(2_015_000);
        expect(family.totalReturnOnCost).toBeCloseTo(0.1, 12);
        expect(family.xirr).toBeNull();
        expect(family.xirrUnavailableReason).toBe(FAMILY_XIRR_UNAVAILABLE_REASON);
        expect(family.maxDrawdown).toBeNull();
        expect(family.maxDrawdownUnavailableReason).toBe(FAMILY_DRAWDOWN_UNAVAILABLE_REASON);
        expect(family.accounts).toHaveLength(2);
        expect(family.accounts[0]?.accountId).toBe('paper-1');
        expect(family.accounts[0]?.totalValueMinorUnits).toBe(1_010_000);
        expect(family.accounts[1]?.totalValueMinorUnits).toBe(1_005_000);
        // Instrument allocation: one instrument, weight 1, two accounts.
        expect(family.allocationByInstrument).toHaveLength(1);
        expect(family.allocationByInstrument[0]).toMatchObject({
            key: 'instrument-1',
            quantity: 15,
            costBasisMinorUnits: 150_000,
            valueMinorUnits: 165_000,
            weight: 1,
            accountCount: 2,
        });
        expect(family.allocationByInstrument[0]?.assetClass).toBe('unclassified');
        // Asset-class allocation: no class supplied anywhere → unclassified only.
        expect(family.allocationByAssetClass).toHaveLength(1);
        expect(family.allocationByAssetClass[0]).toMatchObject({
            key: 'unclassified',
            valueMinorUnits: 165_000,
            weight: 1,
        });
        // Account allocation weights sum to 1.
        expect(family.allocationByAccount).toHaveLength(2);
        const weights = family.allocationByAccount.reduce((sum, row) => sum + (row.weight ?? 0), 0);
        expect(weights).toBeCloseTo(1, 12);
        expect(family.unvaluedHoldings).toHaveLength(0);
        validateConsolidatedHoldingsReport(report);
    });

    it('(2) the paper adapter validates the report first and reports zero income when no dividend was credited', () => {
        const report = buyFillReport('paper-1', 10);
        const account = paperReportToConsolidatedAccount(report, (id) =>
            id === 'instrument-1' ? 'Equity' : undefined,
        );
        expect(account.accountId).toBe('paper-1');
        expect(account.kind).toBe('paper');
        expect(account.dividendIncomeMinorUnits).toBe(0);
        expect(account.interestIncomeMinorUnits).toBe(0);
        expect(account.holdings[0]?.assetClass).toBe('Equity');
        expect(account.costBasisMinorUnits).toBe(100_000);
        const mutated = structuredClone(report) as unknown as Record<string, unknown>;
        mutated['cashMinorUnits'] = 1;
        expect(() =>
            paperReportToConsolidatedAccount(mutated as unknown as PaperPortfolioReport),
        ).toThrow(/does not equal/);
    });

    it('(3) the real adapter converts major units to paise and recomputes totals', () => {
        // Open 8 @120 = 960 cost; value 8x16000=128000; unrealised +32000; realised +56000;
        // dividends 2500, interest 300, fees 1000, taxes 500; net 89300; total 1128000; return 89300/96000.
        const account = realLedgerCurrencyToConsolidatedAccount(realSummary());
        expect(account.accountId).toBe('real-ledger:INR');
        expect(account.kind).toBe('real');
        expect(account.cashMinorUnits).toBe(1_000_000);
        expect(account.costBasisMinorUnits).toBe(96_000);
        expect(account.realizedPnlMinorUnits).toBe(56_000);
        expect(account.dividendIncomeMinorUnits).toBe(2_500);
        expect(account.interestIncomeMinorUnits).toBe(300);
        expect(account.feesMinorUnits).toBe(1_000);
        expect(account.taxesMinorUnits).toBe(500);
        expect(account.holdings).toHaveLength(1);
        expect(account.holdings[0]).toMatchObject({
            instrumentId: 'Example equity (Equity)',
            assetClass: 'Equity',
            quantity: 8,
            costBasisMinorUnits: 96_000,
            currentPriceMinorUnits: 16_000,
            valueMinorUnits: 128_000,
            unrealizedPnlMinorUnits: 32_000,
        });
        const report = buildConsolidatedHoldingsReport({ accounts: [account] });
        const family = must(report.currencies[0], 'INR family');
        expect(family.holdingsValueMinorUnits).toBe(128_000);
        expect(family.netGainMinorUnits).toBe(89_300);
        expect(family.totalValueMinorUnits).toBe(1_128_000);
        expect(family.totalReturnOnCost).toBeCloseTo(89300 / 96000, 12);
        validateConsolidatedHoldingsReport(report);
    });

    it('(4) the real adapter aggregates one instrument held in two real accounts', () => {
        // Brokerage 8 @160 (value 1280, unrealised 320, cost 960) + ISA 2 @160 (value 320, unrealised 40, cost 280):
        // aggregated quantity 10, value 1600, cost 1240, unrealised 360.
        const account = realLedgerCurrencyToConsolidatedAccount(
            realSummary({
                costBasis: 1240,
                marketValue: 1600,
                unrealizedGain: 360,
                topHoldings: [
                    {
                        instrumentName: 'Example equity',
                        accountName: 'Brokerage',
                        instrumentType: 'Equity',
                        quantity: 8,
                        marketValue: 1280,
                        unrealizedGain: 320,
                    },
                    {
                        instrumentName: 'Example equity',
                        accountName: 'ISA',
                        instrumentType: 'Equity',
                        quantity: 2,
                        marketValue: 320,
                        unrealizedGain: 40,
                    },
                ],
            }),
        );
        expect(account.holdings).toHaveLength(1);
        expect(account.holdings[0]).toMatchObject({
            quantity: 10,
            costBasisMinorUnits: 124_000,
            valueMinorUnits: 160_000,
            unrealizedPnlMinorUnits: 36_000,
        });
    });

    it('(5) paper + real combine into one family view with per-account rows', () => {
        // Family: cash 900000+1000000=1900000; holdings 110000+128000=238000; cost 196000;
        // realised 56000; unrealised 42000; dividends 2500; interest 300; fees 1000; taxes 500;
        // net 99300; total 2138000; return 99300/196000.
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                paperReportToConsolidatedAccount(buyFillReport('paper-1', 10), () => 'Equity'),
                realLedgerCurrencyToConsolidatedAccount(realSummary()),
            ],
        });
        expect(report.asOf).toBe('2026-03-31T23:59:59.999Z');
        expect(report.limitations.join(' ')).toContain('different dates');
        const family = must(report.currencies[0], 'INR family');
        expect(family.accountCount).toBe(2);
        expect(family.cashMinorUnits).toBe(1_900_000);
        expect(family.holdingsValueMinorUnits).toBe(238_000);
        expect(family.costBasisMinorUnits).toBe(196_000);
        expect(family.realizedPnlMinorUnits).toBe(56_000);
        expect(family.unrealizedPnlMinorUnits).toBe(42_000);
        expect(family.dividendIncomeMinorUnits).toBe(2_500);
        expect(family.interestIncomeMinorUnits).toBe(300);
        expect(family.netGainMinorUnits).toBe(99_300);
        expect(family.totalValueMinorUnits).toBe(2_138_000);
        expect(family.totalReturnOnCost).toBeCloseTo(99300 / 196000, 12);
        // Two different instrument ids → two instrument rows; Equity class aggregates both.
        expect(family.allocationByInstrument).toHaveLength(2);
        expect(family.allocationByAssetClass).toHaveLength(1);
        expect(family.allocationByAssetClass[0]).toMatchObject({
            key: 'Equity',
            valueMinorUnits: 238_000,
            weight: 1,
            accountCount: 2,
        });
        expect(family.accounts.map((account) => account.kind).sort()).toEqual(['paper', 'real']);
        validateConsolidatedHoldingsReport(report);
    });

    it('(6) an unvalued real holding suppresses value-dependent family totals but not valuation-independent sums', () => {
        const account = realLedgerCurrencyToConsolidatedAccount(
            realSummary({
                marketValue: null,
                unrealizedGain: null,
                unvaluedHoldings: [{ instrumentName: 'Unvalued fund', accountName: 'Brokerage' }],
            }),
        );
        const report = buildConsolidatedHoldingsReport({ accounts: [account] });
        const family = must(report.currencies[0], 'INR family');
        expect(family.holdingsValueMinorUnits).toBeNull();
        expect(family.unrealizedPnlMinorUnits).toBeNull();
        expect(family.netGainMinorUnits).toBeNull();
        expect(family.totalValueMinorUnits).toBeNull();
        expect(family.totalValueUnavailableReason).toMatch(/no eligible valuation/);
        expect(family.totalReturnOnCost).toBeNull();
        // Valuation-independent sums are still reported.
        expect(family.costBasisMinorUnits).toBe(96_000);
        expect(family.realizedPnlMinorUnits).toBe(56_000);
        expect(family.dividendIncomeMinorUnits).toBe(2_500);
        expect(family.cashMinorUnits).toBe(1_000_000);
        expect(family.unvaluedHoldings).toHaveLength(1);
        expect(family.unvaluedHoldings[0]).toMatchObject({
            accountId: 'real-ledger:INR',
            instrumentName: 'Unvalued fund',
        });
        expect(family.accounts[0]?.complete).toBe(false);
        expect(family.allocationByInstrument[0]?.weight).toBeNull();
        validateConsolidatedHoldingsReport(report);
    });

    it('(7) unavailable real cash suppresses only the family total value', () => {
        const account = realLedgerCurrencyToConsolidatedAccount(
            realSummary({
                cash: {
                    status: 'unavailable',
                    balance: null,
                    reason: 'Cash could not be reconciled: a statement is missing.',
                },
            }),
        );
        const report = buildConsolidatedHoldingsReport({ accounts: [account] });
        const family = must(report.currencies[0], 'INR family');
        expect(family.cashMinorUnits).toBeNull();
        expect(family.holdingsValueMinorUnits).toBe(128_000);
        expect(family.netGainMinorUnits).toBe(89_300);
        expect(family.totalValueMinorUnits).toBeNull();
        expect(family.totalValueUnavailableReason).toMatch(/reconciled cash is unavailable/);
        expect(family.accounts[0]?.complete).toBe(false);
        validateConsolidatedHoldingsReport(report);
    });

    it('(8) family as-of defaults to the latest account as-of and rejects an earlier supplied as-of', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({ asOf: DEC2 }),
                accountInput({ accountId: 'account-2', asOf: DEC3 }),
            ],
        });
        expect(report.asOf).toBe(DEC3);
        expect(() =>
            buildConsolidatedHoldingsReport({
                asOf: DEC2,
                accounts: [
                    accountInput({ asOf: DEC2 }),
                    accountInput({ accountId: 'account-2', asOf: DEC3 }),
                ],
            }),
        ).toThrow(/precedes the latest account as-of/);
    });

    it('(9) rejects duplicate account ids, duplicate holdings, unknown fields and non-integer paise', () => {
        expect(() =>
            buildConsolidatedHoldingsReport({
                accounts: [accountInput(), accountInput()],
            }),
        ).toThrow(/Duplicate account id/);
        expect(() =>
            buildConsolidatedHoldingsReport({
                accounts: [
                    accountInput({
                        holdings: [
                            {
                                instrumentId: 'instrument-1',
                                quantity: 10,
                                costBasisMinorUnits: 100_000,
                                currentPriceMinorUnits: 11_000,
                                valueMinorUnits: 110_000,
                                unrealizedPnlMinorUnits: 10_000,
                            },
                            {
                                instrumentId: 'instrument-1',
                                quantity: 1,
                                costBasisMinorUnits: 11_000,
                                currentPriceMinorUnits: 11_000,
                                valueMinorUnits: 11_000,
                                unrealizedPnlMinorUnits: 0,
                            },
                        ],
                    }),
                ],
            }),
        ).toThrow(/duplicate holdings/);
        expect(() =>
            buildConsolidatedHoldingsReport({
                accounts: [
                    accountInput({
                        unknownField: true,
                    } as unknown as Partial<ConsolidatedAccountInput>),
                ],
            }),
        ).toThrow(/unknown field/);
        expect(() => buildConsolidatedHoldingsReport({ accounts: [] })).toThrow(
            /at least one account/,
        );
        expect(() =>
            realLedgerCurrencyToConsolidatedAccount(realSummary({ costBasis: 960.005 })),
        ).toThrow(/not representable in whole minor units/);
    });

    it('(10) rejects a real summary whose totals disagree with its positions', () => {
        expect(() =>
            realLedgerCurrencyToConsolidatedAccount(realSummary({ marketValue: 9999 })),
        ).toThrow(/does not equal the holdings value recomputed/);
        expect(() =>
            realLedgerCurrencyToConsolidatedAccount(realSummary({ unrealizedGain: 1 })),
        ).toThrow(/does not equal the holdings unrealised gain recomputed/);
        // Same instrument at different per-unit prices across accounts: ambiguous, rejected.
        expect(() =>
            realLedgerCurrencyToConsolidatedAccount(
                realSummary({
                    costBasis: 1240,
                    marketValue: 1700,
                    unrealizedGain: 460,
                    topHoldings: [
                        {
                            instrumentName: 'Example equity',
                            accountName: 'Brokerage',
                            instrumentType: 'Equity',
                            quantity: 8,
                            marketValue: 1280,
                            unrealizedGain: 320,
                        },
                        {
                            instrumentName: 'Example equity',
                            accountName: 'ISA',
                            instrumentType: 'Equity',
                            quantity: 2,
                            marketValue: 420,
                            unrealizedGain: 140,
                        },
                    ],
                }),
            ),
        ).toThrow(/different per-unit prices/);
    });

    it('(11) rejects an account cost basis below its holdings, and one above it when everything is valued', () => {
        expect(() =>
            buildConsolidatedHoldingsReport({
                accounts: [accountInput({ costBasisMinorUnits: 99_999 })],
            }),
        ).toThrow(/less than the holdings cost-basis sum/);
        expect(() =>
            buildConsolidatedHoldingsReport({
                accounts: [accountInput({ costBasisMinorUnits: 100_001 })],
            }),
        ).toThrow(/does not equal the holdings cost-basis sum/);
    });

    it('(12) the validator rejects broken family sums, a family XIRR value and non-summing weights', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                paperReportToConsolidatedAccount(buyFillReport('paper-1', 10)),
                paperReportToConsolidatedAccount(buyFillReport('paper-2', 5)),
            ],
        });
        const brokenSum = cloneReport(report);
        must(brokenSum.currencies[0], 'INR family').cashMinorUnits = 1;
        expect(() => {
            validateConsolidatedHoldingsReport(brokenSum);
        }).toThrow(/does not equal the sum of account cash/);
        const brokenXirr = cloneReport(report);
        must(brokenXirr.currencies[0], 'INR family').xirr = 0.05;
        expect(() => {
            validateConsolidatedHoldingsReport(brokenXirr);
        }).toThrow(/never computes a family XIRR/);
        const brokenWeights = cloneReport(report);
        must(
            must(brokenWeights.currencies[0], 'INR family').allocationByInstrument[0],
            'instrument row',
        ).weight = 0.5;
        expect(() => {
            validateConsolidatedHoldingsReport(brokenWeights);
        }).toThrow(/weights sum to/);
        const brokenNet = cloneReport(report);
        must(brokenNet.currencies[0], 'INR family').netGainMinorUnits = 1;
        expect(() => {
            validateConsolidatedHoldingsReport(brokenNet);
        }).toThrow(/net gain does not equal/);
        const brokenVersion = cloneReport(report);
        brokenVersion.version = 'something-else';
        expect(() => {
            validateConsolidatedHoldingsReport(brokenVersion);
        }).toThrow(/version must be/);
    });

    it('(13) renders exact hand-computed HTML values for the two-paper family', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                paperReportToConsolidatedAccount(buyFillReport('paper-1', 10)),
                paperReportToConsolidatedAccount(buyFillReport('paper-2', 5)),
            ],
        });
        const html = renderConsolidatedHoldingsHtml(report);
        expect(html).toContain('Consolidated family holdings');
        expect(html).toContain('INR 20,150.00');
        expect(html).toContain('INR 18,500.00');
        expect(html).toContain('INR 1,650.00');
        expect(html).toContain('+INR 150.00');
        expect(html).toContain('10.00%');
        expect(html).toContain('paper-1');
        expect(html).toContain('paper-2');
        expect(html).toContain('Family XIRR is not computed');
        expect(html).toContain('Family drawdown is not computed');
    });

    it('(14) HTML is standalone and script-free, states it is private, and escapes hostile text', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({
                    accountId: 'paper-hostile',
                    accountName: 'Paper <script>alert(1)</script> <img src=x onerror=alert(2)>',
                }),
            ],
        });
        const html = renderConsolidatedHoldingsHtml(report);
        expect(html.startsWith('<!doctype html>')).toBe(true);
        expect(html).toContain('<style>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('href=');
        expect(html).not.toContain('<link');
        expect(html).not.toContain('http://');
        expect(html).not.toContain('https://');
        expect(html).toContain('Private consolidated report');
        expect(html).toContain('Do not share this report');
        expect(html).toContain('&lt;script&gt;');
        expect(html).toContain('&lt;img src=x');
    });

    it('(15) CSV carries family, account and allocation rows in integer paise and neutralizes formulas', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                paperReportToConsolidatedAccount(buyFillReport('paper-1', 10)),
                realLedgerCurrencyToConsolidatedAccount(realSummary()),
            ],
        });
        const csv = renderConsolidatedHoldingsCsv(report);
        const lines = csv.split('\r\n');
        expect(lines[0]).toContain('RecordType,Currency,AsOf,AccountId');
        expect(csv).toContain('"FamilySummary","INR"');
        expect(csv).toContain('"Account","INR"');
        expect(csv).toContain('"paper-1"');
        expect(csv).toContain('"real-ledger:INR"');
        expect(csv).toContain('"AllocationByInstrument"');
        expect(csv).toContain('"AllocationByAssetClass"');
        expect(csv).toContain('"AllocationByAccount"');
        expect(csv).toContain('"Limitation"');
        // Family row: total value 2138000, net gain 99300.
        const familyLine = must(
            lines.find((line) => line.startsWith('"FamilySummary"')),
            'family line',
        );
        expect(familyLine).toContain(',2138000,');
        expect(familyLine).toContain(',99300,');
        // Formula-like instrument text is neutralized.
        const hostile = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({
                    holdings: [
                        {
                            instrumentId: '=2+2',
                            quantity: 1,
                            costBasisMinorUnits: 100,
                            currentPriceMinorUnits: 100,
                            valueMinorUnits: 100,
                            unrealizedPnlMinorUnits: 0,
                        },
                    ],
                    costBasisMinorUnits: 100,
                    cashMinorUnits: 0,
                }),
            ],
        });
        const hostileCsv = renderConsolidatedHoldingsCsv(hostile);
        expect(hostileCsv).toContain('"\'=2+2"');
        expect(hostileCsv).not.toContain(',"=2+2"');
    });

    it('(16) mixed asset classes report "mixed" for the instrument and keep class rows exact', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({ accountId: 'account-1' }),
                accountInput({
                    accountId: 'account-2',
                    holdings: [
                        {
                            instrumentId: 'instrument-1',
                            instrumentName: 'Synthetic Instrument',
                            assetClass: 'Debt',
                            quantity: 10,
                            costBasisMinorUnits: 100_000,
                            currentPriceMinorUnits: 11_000,
                            valueMinorUnits: 110_000,
                            unrealizedPnlMinorUnits: 10_000,
                        },
                    ],
                }),
            ],
        });
        const family = must(report.currencies[0], 'INR family');
        expect(family.allocationByInstrument).toHaveLength(1);
        expect(family.allocationByInstrument[0]?.assetClass).toBe('mixed');
        expect(family.allocationByInstrument[0]?.quantity).toBe(20);
        expect(family.allocationByInstrument[0]?.valueMinorUnits).toBe(220_000);
        expect(family.allocationByAssetClass).toHaveLength(2);
        const equity = must(
            family.allocationByAssetClass.find((row) => row.key === 'Equity'),
            'Equity row',
        );
        const debt = must(
            family.allocationByAssetClass.find((row) => row.key === 'Debt'),
            'Debt row',
        );
        expect(equity.valueMinorUnits).toBe(110_000);
        expect(debt.valueMinorUnits).toBe(110_000);
        expect(equity.weight).toBeCloseTo(0.5, 12);
        expect(debt.weight).toBeCloseTo(0.5, 12);
        expect(report.limitations.join(' ')).toContain('"mixed"');
        validateConsolidatedHoldingsReport(report);
    });

    it('(17) currencies stay separate: a USD account forms its own family with no FX', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({ accountId: 'inr-1', currency: 'INR' }),
                accountInput({
                    accountId: 'usd-1',
                    currency: 'USD',
                    cashMinorUnits: 500_00,
                    holdings: [
                        {
                            instrumentId: 'instrument-us',
                            quantity: 2,
                            costBasisMinorUnits: 20_000,
                            currentPriceMinorUnits: 12_000,
                            valueMinorUnits: 24_000,
                            unrealizedPnlMinorUnits: 4_000,
                        },
                    ],
                    costBasisMinorUnits: 20_000,
                }),
            ],
        });
        expect(report.currencies).toHaveLength(2);
        expect(report.currencies.map((family) => family.currency)).toEqual(['INR', 'USD']);
        const usd = must(
            report.currencies.find((family) => family.currency === 'USD'),
            'USD family',
        );
        expect(usd.totalValueMinorUnits).toBe(74_000);
        expect(usd.netGainMinorUnits).toBe(4_000);
        validateConsolidatedHoldingsReport(report);
    });

    it('(18) a zero-cost-basis family reports total return on open cost as unavailable with a reason', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                accountInput({
                    cashMinorUnits: 100_000,
                    holdings: [],
                    costBasisMinorUnits: 0,
                    xirr: null,
                    xirrUnavailableReason: 'No positions were held.',
                    maxDrawdown: null,
                    maxDrawdownUnavailableReason: 'No valuations exist.',
                }),
            ],
        });
        const family = must(report.currencies[0], 'INR family');
        expect(family.totalValueMinorUnits).toBe(100_000);
        expect(family.netGainMinorUnits).toBe(0);
        expect(family.totalReturnOnCost).toBeNull();
        expect(family.totalReturnOnCostUnavailableReason).toMatch(/no open cost basis/);
        validateConsolidatedHoldingsReport(report);
    });

    it('(20) the plural adapter splits one real currency into one entry per real account with exact per-account cash', () => {
        // Brokerage: holding 8x16000=128000, cost 96000, unrealised +32000, realised +56000, cash 600000 → total 728000, net 89300.
        // ISA (cash-only): cash 400000 → total 400000, net 0, no cost basis so total return on open cost is unavailable.
        // Family totals are identical to the unsplit entry in test (3): cash 1000000, holdings 128000, total 1128000, net 89300.
        const accounts = realLedgerCurrencyToConsolidatedAccounts(realSummaryWithAccounts());
        expect(accounts).toHaveLength(2);
        const brokerage = must(
            accounts.find((account) => account.accountId === 'real-ledger:INR:a1'),
            'Brokerage entry',
        );
        const isa = must(
            accounts.find((account) => account.accountId === 'real-ledger:INR:a2'),
            'ISA entry',
        );
        expect(brokerage).toMatchObject({
            accountName: 'Brokerage',
            kind: 'real',
            currency: 'INR',
            cashMinorUnits: 600_000,
            costBasisMinorUnits: 96_000,
            realizedPnlMinorUnits: 56_000,
            dividendIncomeMinorUnits: 2_500,
            interestIncomeMinorUnits: 300,
            feesMinorUnits: 1_000,
            taxesMinorUnits: 500,
            xirr: null,
            xirrUnavailableReason: REAL_ACCOUNT_XIRR_UNAVAILABLE_REASON,
            maxDrawdown: null,
        });
        expect(brokerage.holdings).toHaveLength(1);
        expect(brokerage.maxDrawdownUnavailableReason).toMatch(/dated series of portfolio values/);
        expect(brokerage.holdings[0]).toMatchObject({
            instrumentId: 'Example equity (Equity)',
            quantity: 8,
            costBasisMinorUnits: 96_000,
            valueMinorUnits: 128_000,
            unrealizedPnlMinorUnits: 32_000,
        });
        expect(isa).toMatchObject({
            accountName: 'ISA',
            kind: 'real',
            cashMinorUnits: 400_000,
            costBasisMinorUnits: 0,
            realizedPnlMinorUnits: 0,
            xirr: null,
            xirrUnavailableReason: REAL_ACCOUNT_XIRR_UNAVAILABLE_REASON,
        });
        expect(isa.holdings).toHaveLength(0);
        const report = buildConsolidatedHoldingsReport({ accounts });
        const family = must(report.currencies[0], 'INR family');
        expect(family.accountCount).toBe(2);
        expect(family.cashMinorUnits).toBe(1_000_000);
        expect(family.holdingsValueMinorUnits).toBe(128_000);
        expect(family.costBasisMinorUnits).toBe(96_000);
        expect(family.netGainMinorUnits).toBe(89_300);
        expect(family.totalValueMinorUnits).toBe(1_128_000);
        expect(family.totalReturnOnCost).toBeCloseTo(89300 / 96000, 12);
        expect(family.accounts[0]?.totalValueMinorUnits).toBe(728_000);
        expect(family.accounts[0]?.netGainMinorUnits).toBe(89_300);
        expect(family.accounts[1]?.totalValueMinorUnits).toBe(400_000);
        expect(family.accounts[1]?.netGainMinorUnits).toBe(0);
        expect(family.accounts[1]?.totalReturnOnCost).toBeNull();
        expect(family.accounts[1]?.complete).toBe(true);
        expect(family.allocationByAccount).toHaveLength(2);
        const weights = family.allocationByAccount.reduce((sum, row) => sum + (row.weight ?? 0), 0);
        expect(weights).toBeCloseTo(1, 12);
        validateConsolidatedHoldingsReport(report);
    });

    it('(21) split and unsplit family totals agree when one instrument is held in two real accounts', () => {
        // Brokerage 8 @160 (value 1280, unrealised 320, cost 960) + ISA 2 @160 (value 320, unrealised 40, cost 280):
        // family holdings 1600, cost 1240, unrealised 360, net 933, total 11600 — the same totals test (4) reports unsplit.
        const splitSummary = realSummaryWithAccounts({
            costBasis: 1240,
            marketValue: 1600,
            unrealizedGain: 360,
            accounts: [
                {
                    accountId: 'a1',
                    accountName: 'Brokerage',
                    costBasis: 960,
                    marketValue: 1280,
                    realizedGain: 560,
                    unrealizedGain: 320,
                    dividendIncome: 25,
                    interestIncome: 3,
                    fees: 10,
                    taxes: 5,
                    cash: { status: 'available', balance: 6000, reason: null },
                    topHoldings: [
                        {
                            instrumentName: 'Example equity',
                            accountId: 'a1',
                            accountName: 'Brokerage',
                            instrumentType: 'Equity',
                            quantity: 8,
                            marketValue: 1280,
                            unrealizedGain: 320,
                        },
                    ],
                    unvaluedHoldings: [],
                },
                {
                    accountId: 'a2',
                    accountName: 'ISA',
                    costBasis: 280,
                    marketValue: 320,
                    realizedGain: 0,
                    unrealizedGain: 40,
                    dividendIncome: 0,
                    interestIncome: 0,
                    fees: 0,
                    taxes: 0,
                    cash: { status: 'available', balance: 4000, reason: null },
                    topHoldings: [
                        {
                            instrumentName: 'Example equity',
                            accountId: 'a2',
                            accountName: 'ISA',
                            instrumentType: 'Equity',
                            quantity: 2,
                            marketValue: 320,
                            unrealizedGain: 40,
                        },
                    ],
                    unvaluedHoldings: [],
                },
            ],
            topHoldings: [
                {
                    instrumentName: 'Example equity',
                    accountId: 'a1',
                    accountName: 'Brokerage',
                    instrumentType: 'Equity',
                    quantity: 8,
                    marketValue: 1280,
                    unrealizedGain: 320,
                },
                {
                    instrumentName: 'Example equity',
                    accountId: 'a2',
                    accountName: 'ISA',
                    instrumentType: 'Equity',
                    quantity: 2,
                    marketValue: 320,
                    unrealizedGain: 40,
                },
            ],
        });
        const splitAccounts = realLedgerCurrencyToConsolidatedAccounts(splitSummary);
        expect(splitAccounts).toHaveLength(2);
        expect(splitAccounts[1]?.holdings[0]).toMatchObject({
            quantity: 2,
            costBasisMinorUnits: 28_000,
            valueMinorUnits: 32_000,
            unrealizedPnlMinorUnits: 4_000,
        });
        const splitReport = buildConsolidatedHoldingsReport({ accounts: splitAccounts });
        const splitFamily = must(splitReport.currencies[0], 'INR family');
        expect(splitFamily.holdingsValueMinorUnits).toBe(160_000);
        expect(splitFamily.costBasisMinorUnits).toBe(124_000);
        expect(splitFamily.unrealizedPnlMinorUnits).toBe(36_000);
        expect(splitFamily.netGainMinorUnits).toBe(93_300);
        expect(splitFamily.totalValueMinorUnits).toBe(1_160_000);
        expect(splitFamily.allocationByInstrument).toHaveLength(1);
        expect(splitFamily.allocationByInstrument[0]).toMatchObject({
            key: 'Example equity (Equity)',
            quantity: 10,
            valueMinorUnits: 160_000,
            accountCount: 2,
        });
        const unsplitReport = buildConsolidatedHoldingsReport({
            accounts: [realLedgerCurrencyToConsolidatedAccount(splitSummary)],
        });
        const unsplitFamily = must(unsplitReport.currencies[0], 'INR family');
        expect(splitFamily.cashMinorUnits).toBe(unsplitFamily.cashMinorUnits);
        expect(splitFamily.holdingsValueMinorUnits).toBe(unsplitFamily.holdingsValueMinorUnits);
        expect(splitFamily.costBasisMinorUnits).toBe(unsplitFamily.costBasisMinorUnits);
        expect(splitFamily.netGainMinorUnits).toBe(unsplitFamily.netGainMinorUnits);
        expect(splitFamily.totalValueMinorUnits).toBe(unsplitFamily.totalValueMinorUnits);
        validateConsolidatedHoldingsReport(splitReport);
    });

    it('(22) without a breakdown the plural adapter returns the single currency-level entry unchanged', () => {
        const plural = realLedgerCurrencyToConsolidatedAccounts(realSummary());
        const singular = realLedgerCurrencyToConsolidatedAccount(realSummary());
        expect(plural).toHaveLength(1);
        expect(plural[0]).toEqual(singular);
    });

    it('(23) when a breakdown account cash is unavailable the currency-level entry is kept and the limitation is stated', () => {
        const reason =
            'Cash account "ISA cash" has no statement on or before the selected as-of date.';
        const accounts = realLedgerCurrencyToConsolidatedAccounts(
            realSummaryWithAccounts({
                cash: { status: 'unavailable', balance: null, reason },
                accounts: [
                    {
                        accountId: 'a1',
                        accountName: 'Brokerage',
                        costBasis: 960,
                        marketValue: 1280,
                        realizedGain: 560,
                        unrealizedGain: 320,
                        dividendIncome: 25,
                        interestIncome: 3,
                        fees: 10,
                        taxes: 5,
                        cash: { status: 'available', balance: 6000, reason: null },
                        topHoldings: [
                            {
                                instrumentName: 'Example equity',
                                accountId: 'a1',
                                accountName: 'Brokerage',
                                instrumentType: 'Equity',
                                quantity: 8,
                                marketValue: 1280,
                                unrealizedGain: 320,
                            },
                        ],
                        unvaluedHoldings: [],
                    },
                    {
                        accountId: 'a2',
                        accountName: 'ISA',
                        costBasis: 0,
                        marketValue: 0,
                        realizedGain: 0,
                        unrealizedGain: 0,
                        dividendIncome: 0,
                        interestIncome: 0,
                        fees: 0,
                        taxes: 0,
                        cash: { status: 'unavailable', balance: null, reason },
                        topHoldings: [],
                        unvaluedHoldings: [],
                    },
                ],
            }),
        );
        expect(accounts).toHaveLength(1);
        expect(accounts[0]?.accountId).toBe('real-ledger:INR');
        expect(accounts[0]?.cashMinorUnits).toBeNull();
        expect(accounts[0]?.notes?.join(' ')).toContain(
            'Per-account cash splitting was not applied',
        );
        expect(accounts[0]?.notes?.join(' ')).toContain('a2: ' + reason);
        expect(accounts[0]?.notes?.join(' ')).toContain('no cash was allocated between accounts');
        const report = buildConsolidatedHoldingsReport({ accounts });
        expect(report.limitations.join(' ')).toContain(
            'Per-account cash splitting was not applied',
        );
        validateConsolidatedHoldingsReport(report);
    });

    it('(24) an unvalued holding in one split account suppresses only that account and the family value-dependent totals', () => {
        const accounts = realLedgerCurrencyToConsolidatedAccounts(
            realSummaryWithAccounts({
                marketValue: null,
                unrealizedGain: null,
                unvaluedHoldings: [
                    {
                        instrumentName: 'Unvalued fund',
                        accountId: 'a1',
                        accountName: 'Brokerage',
                    },
                ],
                accounts: [
                    {
                        accountId: 'a1',
                        accountName: 'Brokerage',
                        costBasis: 960,
                        marketValue: null,
                        realizedGain: 560,
                        unrealizedGain: null,
                        dividendIncome: 25,
                        interestIncome: 3,
                        fees: 10,
                        taxes: 5,
                        cash: { status: 'available', balance: 6000, reason: null },
                        topHoldings: [
                            {
                                instrumentName: 'Example equity',
                                accountId: 'a1',
                                accountName: 'Brokerage',
                                instrumentType: 'Equity',
                                quantity: 8,
                                marketValue: 1280,
                                unrealizedGain: 320,
                            },
                        ],
                        unvaluedHoldings: [
                            {
                                instrumentName: 'Unvalued fund',
                                accountId: 'a1',
                                accountName: 'Brokerage',
                            },
                        ],
                    },
                    {
                        accountId: 'a2',
                        accountName: 'ISA',
                        costBasis: 0,
                        marketValue: 0,
                        realizedGain: 0,
                        unrealizedGain: 0,
                        dividendIncome: 0,
                        interestIncome: 0,
                        fees: 0,
                        taxes: 0,
                        cash: { status: 'available', balance: 4000, reason: null },
                        topHoldings: [],
                        unvaluedHoldings: [],
                    },
                ],
            }),
        );
        expect(accounts).toHaveLength(2);
        const report = buildConsolidatedHoldingsReport({ accounts });
        const family = must(report.currencies[0], 'INR family');
        expect(family.holdingsValueMinorUnits).toBeNull();
        expect(family.netGainMinorUnits).toBeNull();
        expect(family.totalValueMinorUnits).toBeNull();
        expect(family.cashMinorUnits).toBe(1_000_000);
        expect(family.costBasisMinorUnits).toBe(96_000);
        expect(family.unvaluedHoldings).toHaveLength(1);
        expect(family.unvaluedHoldings[0]).toMatchObject({
            accountId: 'real-ledger:INR:a1',
            instrumentName: 'Unvalued fund',
        });
        // The cash-only account stays complete with its own total value.
        expect(family.accounts[1]?.complete).toBe(true);
        expect(family.accounts[1]?.totalValueMinorUnits).toBe(400_000);
        expect(family.accounts[0]?.complete).toBe(false);
        validateConsolidatedHoldingsReport(report);
    });

    it('(25) rejects a breakdown that disagrees with its currency summary, a mis-attributed holding and a duplicate account', () => {
        // Per-account cost basis sums to 961, not the currency 960.
        expect(() =>
            realLedgerCurrencyToConsolidatedAccounts(
                realSummaryWithAccounts({
                    accounts: [
                        {
                            accountId: 'a1',
                            accountName: 'Brokerage',
                            costBasis: 961,
                            marketValue: 1280,
                            realizedGain: 560,
                            unrealizedGain: 320,
                            dividendIncome: 25,
                            interestIncome: 3,
                            fees: 10,
                            taxes: 5,
                            cash: { status: 'available', balance: 6000, reason: null },
                            topHoldings: [
                                {
                                    instrumentName: 'Example equity',
                                    accountId: 'a1',
                                    accountName: 'Brokerage',
                                    instrumentType: 'Equity',
                                    quantity: 8,
                                    marketValue: 1280,
                                    unrealizedGain: 320,
                                },
                            ],
                            unvaluedHoldings: [],
                        },
                        {
                            accountId: 'a2',
                            accountName: 'ISA',
                            costBasis: 0,
                            marketValue: 0,
                            realizedGain: 0,
                            unrealizedGain: 0,
                            dividendIncome: 0,
                            interestIncome: 0,
                            fees: 0,
                            taxes: 0,
                            cash: { status: 'available', balance: 4000, reason: null },
                            topHoldings: [],
                            unvaluedHoldings: [],
                        },
                    ],
                }),
            ),
        ).toThrow(/does not equal the currency summary figure/);
        // Per-account cash sums to 10001, not the currency 10000.
        const cashMismatch = structuredClone(
            realSummaryWithAccounts(),
        ) as Mutable<RealLedgerCurrencySummaryInput>;
        must(cashMismatch.accounts?.[0], 'Brokerage breakdown').cash = {
            status: 'available',
            balance: 6001,
            reason: null,
        };
        expect(() => realLedgerCurrencyToConsolidatedAccounts(cashMismatch)).toThrow(
            /does not equal the currency summary figure/,
        );
        // A holding attributed to the wrong account id.
        const misattributed = structuredClone(
            realSummaryWithAccounts(),
        ) as Mutable<RealLedgerCurrencySummaryInput>;
        must(
            must(misattributed.accounts?.[0], 'Brokerage breakdown').topHoldings[0],
            'Brokerage holding',
        ).accountId = 'a2';
        expect(() => realLedgerCurrencyToConsolidatedAccounts(misattributed)).toThrow(/not to a1/);
        // Per-account holdings that are self-consistent and sum to the
        // currency figures, but cover different instruments than the
        // currency summary: Brokerage holds 7 of the equity (value
        // 1120, cost 800) and ISA holds 1 of another equity (value
        // 160, cost 160) — sums still 960/1280/320, coverage differs.
        const extraHolding = structuredClone(
            realSummaryWithAccounts(),
        ) as Mutable<RealLedgerCurrencySummaryInput>;
        const brokerageExtra = must(extraHolding.accounts?.[0], 'Brokerage breakdown');
        brokerageExtra.costBasis = 800;
        brokerageExtra.marketValue = 1120;
        const brokerageHolding = must(brokerageExtra.topHoldings[0], 'Brokerage holding');
        brokerageHolding.quantity = 7;
        brokerageHolding.marketValue = 1120;
        const isaExtra = must(extraHolding.accounts?.[1], 'ISA breakdown');
        isaExtra.costBasis = 160;
        isaExtra.marketValue = 160;
        isaExtra.topHoldings = [
            {
                instrumentName: 'Other equity',
                accountId: 'a2',
                accountName: 'ISA',
                instrumentType: 'Equity',
                quantity: 1,
                marketValue: 160,
                unrealizedGain: 0,
            },
        ];
        expect(() => realLedgerCurrencyToConsolidatedAccounts(extraHolding)).toThrow(
            /do not cover the currency summary holdings/,
        );
        // Duplicate breakdown account ids.
        const duplicated = structuredClone(
            realSummaryWithAccounts(),
        ) as Mutable<RealLedgerCurrencySummaryInput>;
        duplicated.accounts = [
            must(duplicated.accounts?.[0], 'Brokerage breakdown'),
            must(duplicated.accounts?.[0], 'Brokerage breakdown'),
        ];
        expect(() => realLedgerCurrencyToConsolidatedAccounts(duplicated)).toThrow(
            /duplicates investment account/,
        );
        // An empty breakdown evidences no account.
        expect(() =>
            realLedgerCurrencyToConsolidatedAccounts(realSummaryWithAccounts({ accounts: [] })),
        ).toThrow(/non-empty array/);
    });

    it('(26) the validator rejects a family mixing the unsplit real entry with split real entries', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: [
                realLedgerCurrencyToConsolidatedAccount(realSummary()),
                ...realLedgerCurrencyToConsolidatedAccounts(realSummaryWithAccounts()),
            ],
        });
        expect(() => {
            validateConsolidatedHoldingsReport(report);
        }).toThrow(/both the unsplit real-ledger entry/);
    });

    it('(27) HTML and CSV render one row per split real account', () => {
        const report = buildConsolidatedHoldingsReport({
            accounts: realLedgerCurrencyToConsolidatedAccounts(realSummaryWithAccounts()),
        });
        const html = renderConsolidatedHoldingsHtml(report);
        expect(html).toContain('real-ledger:INR:a1');
        expect(html).toContain('real-ledger:INR:a2');
        expect(html).toContain('Brokerage');
        expect(html).toContain('ISA');
        expect(html).toContain('one entry per real account');
        expect(html).toContain('INR 6,000.00');
        expect(html).toContain('INR 4,000.00');
        const csv = renderConsolidatedHoldingsCsv(report);
        const accountLines = csv.split('\r\n').filter((line) => line.startsWith('"Account","INR"'));
        expect(accountLines).toHaveLength(2);
        expect(csv).toContain('"real-ledger:INR:a1"');
        expect(csv).toContain('"real-ledger:INR:a2"');
        expect(csv).toContain(',600000,');
        expect(csv).toContain(',400000,');
    });

    it('(19) forwards a paper CORP-008 dividend credit into the consolidated account and family income', () => {
        const config = paperConfig('paper-1');
        const portfolio = createPaperPortfolio({
            ...config,
            runConfiguration: configuration({
                corporateActionPolicy: 'exclude-affected-periods',
            }),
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
        const report = portfolio.getReport();
        // Buy 10 at INR 100, then 10 x INR 5.00 credited at DEC3.
        expect(report.totalDividendIncomeMinorUnits).toBe(5_000);
        expect(report.totalInterestIncomeMinorUnits).toBe(0);
        const account = paperReportToConsolidatedAccount(report);
        expect(account.dividendIncomeMinorUnits).toBe(5_000);
        expect(account.interestIncomeMinorUnits).toBe(0);
        const familyReport = buildConsolidatedHoldingsReport({ accounts: [account] });
        const family = must(familyReport.currencies[0], 'INR family');
        expect(family.dividendIncomeMinorUnits).toBe(5_000);
        expect(family.interestIncomeMinorUnits).toBe(0);
        validateConsolidatedHoldingsReport(familyReport);
    });

    it('(20) NUL-containing names and types that collide under a separator-joined key stay separate holdings', () => {
        // 'A\u0000B' + NUL + 'C' collides with 'A' + NUL + 'B\u0000C'
        // under a separator-joined aggregation key (the F1 class):
        // the two instruments must stay two holdings — each 8 @160
        // (value 1280, unrealised 320, cost 960) — not merge into
        // one holding of 16. Summary totals are the two holdings'
        // sums: cost 1920, value 2560, unrealised 640.
        const account = realLedgerCurrencyToConsolidatedAccount(
            realSummary({
                costBasis: 1920,
                marketValue: 2560,
                unrealizedGain: 640,
                topHoldings: [
                    {
                        instrumentName: 'A\u0000B',
                        accountName: 'Brokerage',
                        instrumentType: 'C',
                        quantity: 8,
                        marketValue: 1280,
                        unrealizedGain: 320,
                    },
                    {
                        instrumentName: 'A',
                        accountName: 'Brokerage',
                        instrumentType: 'B\u0000C',
                        quantity: 8,
                        marketValue: 1280,
                        unrealizedGain: 320,
                    },
                ],
            }),
        );
        expect(account.holdings).toHaveLength(2);
        expect(account.holdings.map((holding) => holding.instrumentId).sort()).toEqual([
            'A\u0000B (C)',
            'A (B\u0000C)',
        ]);
        expect(account.holdings.map((holding) => holding.quantity)).toEqual([8, 8]);
        expect(account.holdings.map((holding) => holding.valueMinorUnits)).toEqual([
            128_000, 128_000,
        ]);
    });
});
