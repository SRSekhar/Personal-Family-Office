import { describe, expect, it } from 'vitest';

import { summarizeValidatedBackup, validateBackupPayload } from '../backup.js';
import { simulateFireLifecycle } from '../calculators-runtime/FireSimulator.js';
import {
    appendFireSimulationRun,
    latestUsableFireRun,
    parseFireSimulationRecords,
    readFireSimulationRecords,
    serializeFireSimulationRecords,
} from '../fire-simulation-records.js';

const input = {
    asOfDate: '2026-12-01',
    currentAgeYears: 40,
    investableAssetsPaise: 250_000_000,
    illiquidAssetsPaise: 100_000_000,
    liabilitiesPaise: 50_000_000,
    monthlyContributionPaise: 5_000_000,
    annualContributionGrowthRate: 0.05,
    expectedAnnualReturn: 0.1,
    annualInflationRate: 0.06,
    monthlyExpensesTodayPaise: 10_000_000,
    withdrawalRate: 0.04,
    targetAgeYears: 55,
    lifeExpectancyAgeYears: 85,
    events: [],
};

const REQUIRED = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
    'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
    'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies',
    'investmentConcentrationPolicies', 'investmentExposureClassifications',
    'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
    'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts',
    'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates',
    'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentCorporateActions',
    'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings',
    'investmentLedgerImportOutcomes'];

function minimalV16(extra = {}) {
    const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z', ...extra };
    for (const key of REQUIRED) payload[key] = [];
    return payload;
}

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
    };
}

function savedRecords() {
    const storage = memoryStorage();
    const { records, run } = appendFireSimulationRun(storage, {
        input,
        result: simulateFireLifecycle(input),
        recordedAt: '2026-12-01T04:00:00.000Z',
    });
    return { storage, records, run };
}

describe('persisted FIRE simulation records (Wave C slice 2)', () => {
    it('persists assumptions and result, reads back, and dedupes identical re-runs', () => {
        const { storage, records, run } = savedRecords();
        expect(run.input.expectedAnnualReturn).toBe(0.1);
        expect(run.result.openingBalancePaise).toBe(200_000_000);
        expect(readFireSimulationRecords(storage)).toEqual(records);
        const again = appendFireSimulationRun(storage, {
            input,
            result: simulateFireLifecycle(input),
            recordedAt: '2026-12-02T04:00:00.000Z',
        });
        expect(again.appended).toBe(false);
        expect(again.records.runs).toHaveLength(1);
        const changed = appendFireSimulationRun(storage, {
            input: { ...input, expectedAnnualReturn: 0.09 },
            result: simulateFireLifecycle({ ...input, expectedAnnualReturn: 0.09 }),
            recordedAt: '2026-12-02T04:00:00.000Z',
        });
        expect(changed.appended).toBe(true);
        expect(changed.records.runs).toHaveLength(2);
    });

    it('refuses tampered results, missing assumptions and unknown fields', () => {
        const { records } = savedRecords();
        const tampered = JSON.parse(serializeFireSimulationRecords(records));
        tampered.runs[0].result.targetCorpusTodayPaise = 1;
        expect(() => parseFireSimulationRecords(tampered)).toThrow(/does not match/);
        const missing = JSON.parse(serializeFireSimulationRecords(records));
        delete missing.runs[0].input.expectedAnnualReturn;
        expect(() => parseFireSimulationRecords(missing)).toThrow(/never defaulted/);
        const unknown = JSON.parse(serializeFireSimulationRecords(records));
        unknown.runs[0].input.assumedReturn = 0.12;
        expect(() => parseFireSimulationRecords(unknown)).toThrow(/unknown field/);
        expect(() => parseFireSimulationRecords({ version: 1, runs: [records.runs[0], records.runs[0]] }))
            .toThrow(/duplicate id/);
    });

    it('latest usable run: absent, stale and future-dated are unavailable with reasons', () => {
        const { records } = savedRecords();
        expect(latestUsableFireRun({ version: 1, runs: [] }, '2026-12-15T00:00:00.000Z').run)
            .toBeNull();
        expect(latestUsableFireRun(records, '2026-12-15T00:00:00.000Z').run.input.asOfDate)
            .toBe('2026-12-01');
        // 45 days after 2026-12-01 is 2027-01-15: still usable; day 46 is stale.
        expect(latestUsableFireRun(records, '2027-01-15T00:00:00.000Z').run).not.toBeNull();
        const stale = latestUsableFireRun(records, '2027-01-16T00:00:00.000Z');
        expect(stale.run).toBeNull();
        expect(stale.unavailableReason).toContain('stale');
        expect(stale.unavailableReason).toContain('threshold pending owner ruling');
        const future = latestUsableFireRun(records, '2026-11-15T00:00:00.000Z');
        expect(future.run).toBeNull();
        expect(future.unavailableReason).toContain('after the report valuation date');
    });

    it('backup: optional v16 collection, absent preserved, present strict-validated', () => {
        const { records } = savedRecords();
        const absent = validateBackupPayload(minimalV16(), 'INR');
        expect(absent.fireSimulationRecords).toBeUndefined();
        expect(absent.includesFireSimulationRecords).toBeUndefined();
        const present = validateBackupPayload(
            minimalV16({ fireSimulationRecords: records }), 'INR',
        );
        expect(present.includesFireSimulationRecords).toBe(true);
        expect(present.fireSimulationRecords).toEqual(records);
        const summary = summarizeValidatedBackup(present);
        expect(summary.fireSimulationRunCount).toBe(1);
        expect(summary.latestFireSimulationAsOfDate).toBe('2026-12-01');
        expect(() => validateBackupPayload(
            minimalV16({ fireSimulationRecords: null }), 'INR',
        )).toThrow(/FIRE simulation records are invalid/);
        const tampered = JSON.parse(serializeFireSimulationRecords(records));
        tampered.runs[0].result.investableAssetsPaise += 100;
        expect(() => validateBackupPayload(
            minimalV16({ fireSimulationRecords: tampered }), 'INR',
        )).toThrow(/FIRE simulation records are invalid/);
    });
});
