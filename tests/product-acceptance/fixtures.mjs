/**
 * Synthetic fixtures for the Mission 7 product acceptance suite.
 *
 * EVERYTHING in this file is synthetic test data, clearly labelled as such.
 * No live market data, no real household records. Figures are hand-computed
 * in the test file from the values defined here; nothing is invented at
 * runtime.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const SYNTHETIC_LABEL = 'Synthetic fixture — not live market data, not a real household record.';

export const AS_OF = new Date('2026-11-30T00:00:00.000Z');

/** Create a temp directory tracked for cleanup by the caller. */
export async function makeTempRoot(prefix) {
    return mkdtemp(join(tmpdir(), prefix));
}

export async function removeTempRoot(root) {
    await rm(root, { recursive: true, force: true });
}

/**
 * Hand-computed family-wealth fixture (all amounts in integer paise).
 *
 * Self: brokerage holding RELIANCE verified 1,200,000 + cash 1,200,000
 *       = verified net worth 2,400,000. Dividends 50,000.
 *       One manual-estimate holding (gold, 5,000,000) excluded from verified.
 * Child: brokerage holding INFY verified 600,000 + cash 0 = 600,000.
 * Kiran: beneficial brokerage holding 500,000 (legal title elsewhere).
 * Family verified net worth: 2,400,000 + 600,000 + 500,000 beneficial = 3,500,000.
 * Family including estimates: 3,500,000 + 5,000,000 = 8,500,000.
 * Ownership split: actual assets verified 3,000,000; beneficial 500,000;
 * actual + beneficial = family total, so nothing is double-counted.
 * Verified allocation total: holdings 2,300,000 + cash 1,200,000 = 3,500,000.
 */
export const FAMILY_WEALTH_EXPECTED = {
    selfNetWorthVerified: 2_400_000,
    childNetWorthVerified: 600_000,
    familyNetWorthVerified: 3_500_000,
    familyNetWorthIncludingEstimates: 8_500_000,
    actualAssetsVerified: 3_000_000,
    beneficialAssetsVerified: 500_000,
    dividends: 50_000,
    verifiedAllocationTotal: 3_500_000,
    largestInstrumentId: 'RELIANCE',
};

/** Minimal valid schema-v16 workspace payload (server snapshot shape). */
export function workspacePayload(overrides = {}) {
    return {
        schemaVersion: 16,
        currency: 'INR',
        exportedAt: '2026-11-30T00:00:00.000Z',
        records: [
            { id: 'record-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 125000 },
            { id: 'record-2', name: 'Home loan', category: 'Home loan', type: 'liability', value: 25000 },
        ],
        goals: [],
        cashFlowEntries: [],
        budgets: [],
        historicalSnapshots: [],
        investmentAccounts: [
            { id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' },
        ],
        investmentInstruments: [
            { id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' },
        ],
        investmentTransactions: [],
        investmentValuations: [],
        investmentCashAccounts: [],
        investmentCashMovements: [],
        investmentCashTransfers: [],
        investmentCashStatements: [],
        investmentAllocationPolicies: [],
        investmentConcentrationPolicies: [],
        investmentExposureClassifications: [],
        investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [],
        investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [],
        familyInstitutions: [],
        familyAccounts: [],
        familyManualHoldings: [],
        familyLiabilities: [],
        ledgerImportTemplates: [],
        ledgerPendingReviewQueue: [],
        ledgerReconciliationHistory: [],
        investmentCorporateActions: [],
        accountLinks: [],
        ledgerCorrectionProposals: [],
        ledgerReconciliationFindings: [],
        investmentLedgerImportOutcomes: [],
        ...overrides,
    };
}

/** Synthetic 3-row broker statement CSV (ORD-1 matched, ORD-2 missing, ORD-3 amount mismatch). */
export const STATEMENT_CSV = [
    'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
    '05-Jan-2026,INFY,BUY,10,1500.25,"-15,002.50",ORD-1',
    '06-Jan-2026,INFY,BUY,5,1500.00,"-7,500.00",ORD-2',
    '07-Jan-2026,INFY,SELL,4,1520.00,"6,080.00",ORD-3',
    '',
].join('\r\n');

/** Synthetic 2-bar NSE daily OHLCV CSV in the canonical PFO dataset schema. */
export const OHLCV_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1',
].join('\r\n') + '\r\n';

export function ohlcvMetadata(overrides = {}) {
    return {
        id: 'acceptance-fixture',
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
            licenseReviewedAt: '2026-01-01T00:00:00.000Z',
            pointInTimeStatus: 'per-observation',
        },
        recordedAt: '2026-01-03T12:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-02T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
        },
        ...overrides,
    };
}

/** Synthetic 4-bar NSE daily OHLCV CSV matching the EXEC-001 run fixture bars. */
export const RUN_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,100,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,100,115,100,110,1000,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1',
    '2026-01-03T00:00:00.000Z,2026-01-03T10:00:00.000Z,110,112,88,90,1000,2026-01-03T10:05:00.000Z,2026-01-03T11:00:00.000Z,SYN-1',
    '2026-01-04T00:00:00.000Z,2026-01-04T10:00:00.000Z,90,122,90,120,1000,2026-01-04T10:05:00.000Z,2026-01-04T11:00:00.000Z,SYN-1',
].join('\r\n') + '\r\n';

export function runOhlcvMetadata(overrides = {}) {
    return ohlcvMetadata({
        id: 'dataset-1',
        // Dataset snapshot after the last bar's recordedAt (2026-01-04T11:00).
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [
                '2026-01-01T10:00:00.000Z',
                '2026-01-02T10:00:00.000Z',
                '2026-01-03T10:00:00.000Z',
                '2026-01-04T10:00:00.000Z',
            ],
        },
        ...overrides,
    });
}

export { randomUUID };
