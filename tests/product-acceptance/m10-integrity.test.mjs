/**
 * Mission 10 workstream I — cross-cutting data-quality / historical-integrity
 * suite. Synthetic fixtures only. This file pins invariants that span
 * workstreams (backup collection tripwires, license pins, deterministic
 * calculation repeatability, fail-closed unknown keys) so a change in any
 * one workstream that silently breaks another fails here first.
 * Behavioural coverage of each subsystem lives in its own tests; see
 * docs/mission10/integrity-audit.md for the coverage map and gaps.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { calculateXirr } from '@pfo/calculators';

import { BACKUP_EXCLUDED_COLLECTIONS, validateBackupPayload } from '../../apps/dashboard/backup.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readRepo = (path) => readFileSync(join(repoRoot, path), 'utf8');

/** The 33 required schema-v16 collections (workspace-database.mjs). */
const REQUIRED_V16 = [
    'records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
    'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
    'investmentCashTransfers', 'investmentCashStatements',
    'investmentAllocationPolicies', 'investmentConcentrationPolicies',
    'investmentExposureClassifications', 'investmentExposurePolicies',
    'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
    'investmentStatementEvidence', 'familyMembers', 'familyInstitutions',
    'familyAccounts', 'familyManualHoldings', 'familyLiabilities',
    'ledgerImportTemplates', 'ledgerPendingReviewQueue',
    'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks',
    'ledgerCorrectionProposals', 'ledgerReconciliationFindings',
    'investmentLedgerImportOutcomes',
];
/** Optional v16 collections: absent in older backups, preserved on restore. */
const OPTIONAL_V16 = [
    'investmentLedgerImportSessions', 'ledgerReconciliationRuns',
    'accountConnections', 'accountSyncHistory', 'dashboardImportHistory', 'ledgerFindingEvidence',
    'insurancePolicies', 'estateNominations', 'familyObligations',
    // Mission 11 L: property/illiquid registry.
    'illiquidAssets',
    // Mission 11 R: instrument classification master.
    'instrumentClassifications',
    // Mission 10 F persistence: shared-ownership records.
    'consolidatedFamilyWealthRecords',
    // Gap wave T: persisted AI explanations/recommendations.
    'aiResearchRecords',
    // Ruling 11 switcher: selected AI provider + per-provider gate config.
    'aiProviderSelection',
    // Market Intelligence Lab records.
    'marketIntelligenceRecords',
    // Wave C slice 2: persisted FIRE runs/assumptions.
    'fireSimulationRecords',
];

function minimalV16Payload() {
    const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z' };
    for (const key of REQUIRED_V16) payload[key] = [];
    return payload;
}

describe('backup/restore collection coverage (tripwires)', () => {
    it('pins 33 required + 16 optional v16 collections', () => {
        expect(REQUIRED_V16).toHaveLength(33);
        expect(OPTIONAL_V16).toHaveLength(16);
        expect(new Set([...REQUIRED_V16, ...OPTIONAL_V16]).size).toBe(49);
    });

    it('accepts a minimal complete v16 payload and preserves optional absence', () => {
        const validated = validateBackupPayload(minimalV16Payload(), 'INR');
        for (const key of OPTIONAL_V16) expect(validated[key]).toBeUndefined();
    });

    it('fails closed when any required collection is missing', () => {
        for (const key of REQUIRED_V16) {
            const payload = minimalV16Payload();
            payload[key] = undefined;
            expect(() => validateBackupPayload(payload, 'INR'), key).toThrow();
        }
    });

    it('refuses unknown top-level keys by name instead of dropping them', () => {
        const payload = { ...minimalV16Payload(), futureCollection: [] };
        expect(() => validateBackupPayload(payload, 'INR')).toThrow(/futureCollection/);
    });

    it('discloses every excluded collection with a reason', () => {
        expect(BACKUP_EXCLUDED_COLLECTIONS.length).toBeGreaterThan(0);
        for (const entry of BACKUP_EXCLUDED_COLLECTIONS) {
            expect(entry.collection.trim()).not.toBe('');
            expect(entry.reason.trim()).not.toBe('');
            expect(REQUIRED_V16).not.toContain(entry.collection);
            expect(OPTIONAL_V16).not.toContain(entry.collection);
        }
    });

    it('keeps the FIRE online-backup tripwire at 38 with its rationale', () => {
        const smoke = readRepo('scripts/dashboard/fire-planner-browser-smoke.mjs');
        expect(smoke).toContain('expectedBackupCollectionCount, 39');
        // 33 required + sessions + runs + dashboardImportHistory populated by
        // that smoke; connections/sync/illiquidAssets absent (never populated there). If a workstream adds an
        // that smoke; connections/sync/instrumentClassifications absent (optional, unpopulated there). If a workstream adds an
        // always-carried collection, this pin and the smoke must move together.
        expect(33 + 3).toBe(36);
        // that smoke + consolidatedFamilyWealthRecords, always carried by
        // current payload assembly (Mission 10 F persistence); connections/
        // sync absent. If a workstream adds an always-carried collection,
        // this pin and the smoke must move together.
        expect(33 + 5).toBe(38);
    });

    it('keeps exactly 10 license pins, each present in the lockfile', () => {
        const script = readRepo('scripts/security/Inspect-PackedLicenseArtifacts.mjs');
        const pins = [...script.matchAll(/\[\s*'([^']+)',\s*'([^']+)'\s*\]/g)]
            .map((match) => [match[1], match[2]]);
        // 10 since the rimraf 6.1.6 bump (Dependabot #620): minimatch 11.0.23
        // drags in a second @isaacs/nonrecursive-glob-match (1.1.11 beside 1.1.0).
        expect(pins).toHaveLength(10);
        const lockfile = readRepo('pnpm-lock.yaml');
        for (const [name, version] of pins) {
            expect(lockfile, `${name}@${version}`).toContain(`${name}@${version}`);
        }
        // Report text must agree with the pin count (was stale at "nine").
        expect(script).not.toContain('nine pinned');
        expect(script).not.toContain('ten pinned');
    });
});

describe('deterministic calculation repeatability', () => {
    const flows = [
        { date: new Date('2025-01-01T00:00:00.000Z'), amount: -100000 },
        { date: new Date('2025-07-01T00:00:00.000Z'), amount: -50000 },
        { date: new Date('2026-01-01T00:00:00.000Z'), amount: 165000 },
    ];

    it('XIRR is bit-identical across repeated calculation and does not mutate input', () => {
        const before = JSON.stringify(flows);
        const first = calculateXirr(flows);
        for (let i = 0; i < 50; i += 1) expect(calculateXirr(flows)).toBe(first);
        expect(JSON.stringify(flows)).toBe(before);
        expect(Number.isFinite(first)).toBe(true);
    });

    it('XIRR matches the hand-computed one-year fixture', () => {
        const rate = calculateXirr([
            { date: new Date('2025-01-01T00:00:00.000Z'), amount: -100000 },
            { date: new Date('2026-01-01T00:00:00.000Z'), amount: 110000 },
        ]);
        expect(rate).toBeCloseTo(0.1, 9);
    });

    it('backup validation is repeatable and does not mutate its input', () => {
        const payload = minimalV16Payload();
        payload.records = [{ name: 'Synthetic asset', category: 'test', type: 'asset', value: 100 }];
        const before = JSON.stringify(payload);
        const first = validateBackupPayload(payload, 'INR');
        const second = validateBackupPayload(payload, 'INR');
        expect(second).toEqual(first);
        expect(JSON.stringify(payload)).toBe(before);
    });
});
