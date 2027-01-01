import { describe, expect, it } from 'vitest';

import {
    buildBulkInstrumentClassifications,
    canonicalSectorIdentity,
    resolveInstrumentClassification,
    toRiskHoldingClassification,
    validateInstrumentClassifications,
} from './instrument-classification.js';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';

const instruments = [{ id: 'eq-1' }, { id: 'fund-1' }];

describe('dashboard instrument classification mirror', () => {
    it('validates against known instruments and resolves with provenance', () => {
        const records = validateInstrumentClassifications([
            { id: 'c1', instrumentId: 'fund-1', assetClass: 'equity', fundCategory: 'index', geography: 'india',
                provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ], { instruments });
        const resolved = resolveInstrumentClassification(records, 'fund-1', '2026-06-01');
        expect(resolved.fundCategory.value).toBe('index');
        expect(resolved.missingDimensions).toEqual(['sector', 'capBand']);
        expect(toRiskHoldingClassification(resolved)).toEqual({ bucket: 'equity' });
        expect(() => validateInstrumentClassifications([
            { id: 'c2', instrumentId: 'nope', assetClass: 'equity', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ], { instruments })).toThrow(/unknown instrument/);
    });

    it('groups sector variants under one identity without relabelling records (A01-C04-03, WP30-02)', () => {
        expect(canonicalSectorIdentity('  Private   Banking ')).toBe('private banking');
        const records = validateInstrumentClassifications([
            { id: 'c1', instrumentId: 'eq-1', sector: 'banking', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
            { id: 'c2', instrumentId: 'fund-1', sector: ' Banking ', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ], { instruments });
        // Canonical identity groups them; recorded labels are exact.
        expect(records.map((record) => record.sector)).toEqual(['banking', ' Banking ']);
        expect(canonicalSectorIdentity(records[0].sector)).toBe(canonicalSectorIdentity(records[1].sector));
        expect(resolveInstrumentClassification(records, 'eq-1', '2026-06-01').sector.value).toBe('banking');
        // Save/reload (JSON) + revalidation is a fixed point.
        const reloaded = validateInstrumentClassifications(
            JSON.parse(JSON.stringify(records)), { instruments });
        expect(reloaded).toEqual(records);
    });

    it('rejects non-string sector input gracefully (WP30-02)', () => {
        for (const sector of [42, null, true, {}, []]) {
            expect(() => validateInstrumentClassifications([
                { id: 'c1', instrumentId: 'eq-1', sector, provenance: 'user-entered',
                    effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
            ], { instruments })).toThrow(new TypeError('Sector must be a non-empty string.'));
            expect(() => canonicalSectorIdentity(sector))
                .toThrow(new TypeError('Sector must be a non-empty string.'));
        }
    });

    it('bounds the raw recorded sector label (review fix)', () => {
        expect(() => validateInstrumentClassifications([
            { id: 'c1', instrumentId: 'eq-1', sector: ' '.repeat(300) + 'Banking', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ], { instruments })).toThrow(new RangeError('Sector must be at most 256 characters as recorded.'));
    });

    it('uses an explicit missing-sector update only from its recorded cutoff', () => {
        const records = validateInstrumentClassifications([
            { id: 'first', instrumentId: 'eq-1', sector: 'Banking', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
            { id: 'second', instrumentId: 'eq-1', sector: 'uNcLaSsIfIeD', provenance: 'user-entered',
                effectiveFrom: '2026-02-01', recordedAt: '2026-03-01T00:00:00.000Z' },
        ], { instruments });
        expect(resolveInstrumentClassification(records, 'eq-1', '2026-04-01').sector).toBeUndefined();
        expect(resolveInstrumentClassification(records, 'eq-1', '2026-04-01',
            { recordedAtCutoff: '2026-02-15T00:00:00.000Z' }).sector.value).toBe('Banking');
        expect(records.find((record) => record.id === 'second').sector).toBe('uNcLaSsIfIeD');
    });

    it('bulk-assigns explicit values to listed instruments only', () => {
        const records = buildBulkInstrumentClassifications({
            instrumentIds: ['eq-1', 'fund-1'], assetClass: 'equity', sector: 'Banking',
            provenance: 'imported', sourceName: 'Broker export',
            effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z',
        }, { instruments });
        expect(records).toHaveLength(2);
        expect(records.every((r) => r.sector === 'Banking' && r.provenance === 'imported')).toBe(true);
    });
});


describe('instrument classifications in backup/restore', () => {
    const required = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
        'investmentAccounts', 'investmentTransactions', 'investmentValuations', 'investmentCashAccounts',
        'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements',
        'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications',
        'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
        'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts',
        'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue',
        'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks',
        'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];
    const payload = () => {
        const base = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z',
            investmentInstruments: [{ id: 'eq-1', name: 'Synthetic equity', type: 'Equity', currency: 'INR' }] };
        for (const key of required) base[key] = [];
        return base;
    };

    it('preserves absence in older v16 backups and round-trips when present', () => {
        const absent = validateBackupPayload(payload(), 'INR');
        expect(absent.instrumentClassifications).toBeUndefined();
        expect(absent.includesInstrumentClassifications).toBeUndefined();
        const withClassifications = payload();
        withClassifications.instrumentClassifications = [
            { id: 'c1', instrumentId: 'eq-1', assetClass: 'equity', sector: '  BANKING ', capBand: 'large',
                provenance: 'user-entered', effectiveFrom: '2020-01-01', recordedAt: '2020-01-02T00:00:00.000Z' },
            { id: 'c2', instrumentId: 'eq-1', sector: 'Banking',
                provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ];
        const validated = validateBackupPayload(withClassifications, 'INR');
        expect(validated.includesInstrumentClassifications).toBe(true);
        expect(validated.instrumentClassifications).toHaveLength(2);
        // Historical sector spelling survives backup validation and a
        // JSON save/reload + revalidation cycle exactly (WP30-02).
        expect(validated.instrumentClassifications.map((record) => record.sector))
            .toEqual(['  BANKING ', 'Banking']);
        const reloadedPayload = payload();
        reloadedPayload.instrumentClassifications = JSON.parse(
            JSON.stringify(validated.instrumentClassifications));
        expect(validateBackupPayload(reloadedPayload, 'INR').instrumentClassifications
            .map((record) => record.sector)).toEqual(['  BANKING ', 'Banking']);
        expect(summarizeValidatedBackup(validated).instrumentClassificationCount).toBe(2);
    });

    it('refuses classifications referencing instruments absent from the backup', () => {
        const bad = payload();
        bad.instrumentClassifications = [
            { id: 'c1', instrumentId: 'ghost', assetClass: 'equity', provenance: 'user-entered',
                effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' },
        ];
        expect(() => validateBackupPayload(bad, 'INR')).toThrow(/unknown instrument/);
    });
});
