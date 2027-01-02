import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { BACKUP_EXCLUDED_COLLECTIONS, summarizeValidatedBackup, validateBackupPayload } from '../../apps/dashboard/backup.js';
import { createLabIdea, runSyntheticLabAnalysis } from '../../apps/dashboard/market-intelligence-lab.js';
import { simulateFireLifecycle } from '../../apps/dashboard/calculators-runtime/FireSimulator.js';
import {
    createContextPackPreview,
    emptyContextPackBridgeRecords,
    emptyContextPackExportEnablement,
    exportContextPackPreview,
    recordContextPackExportEnablementAction,
    recordContextPackImport,
    validateContextPackReply,
} from '../../apps/dashboard/reports-runtime/ContextPackBridge.js';
import { appendFireSimulationRun } from '../../apps/dashboard/fire-simulation-records.js';
import {
    createAccountConnection,
    createAccountConnectionCollection,
    createAccountSyncHistory,
    createAccountSyncRun,
} from '../../apps/dashboard/account-connections.js';
import {
    Currency,
    InvestmentLedger,
    InvestmentTransaction,
    InvestmentTransactionType,
    Money,
    createInvestmentLedgerImportSession,
    exportInvestmentLedgerToJson,
    parseFamilyWealthRecord,
    previewInvestmentLedgerJsonImport,
    serializeInvestmentLedgerJson,
} from '../../packages/models/dist/index.js';
import { Identifier } from '../../packages/core/dist/index.js';
import {
    WorkspaceConflictError,
    WorkspaceDatabase,
    deriveFamilyWealthRecord,
    validateRestoreCandidate,
    workspaceCollectionCounts,
} from './workspace-database.mjs';

const directories = [];
const databases = [];

async function createDatabase() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-backup-acceptance-'));
    directories.push(directory);
    const path = join(directory, 'workspace.sqlite');
    const database = new WorkspaceDatabase(path);
    databases.push(database);
    return { database, path };
}

afterEach(async () => {
    for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function importSession() {
    const transaction = new InvestmentTransaction({
        id: Identifier.create('tx-imported'),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 3,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-300, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
    });
    const text = serializeInvestmentLedgerJson(exportInvestmentLedgerToJson(
        new InvestmentLedger([transaction]),
        { sourceName: 'synthetic-broker-export.json', exportedAt: new Date('2026-11-30T04:00:00.000Z') },
    ));
    const preview = previewInvestmentLedgerJsonImport(text, {
        sourceName: 'synthetic-broker-export.json',
        parsedAt: new Date('2026-11-30T04:05:00.000Z'),
    });
    return createInvestmentLedgerImportSession(preview, {
        sessionId: 'session-1',
        format: 'json',
        createdAt: new Date('2026-11-30T04:06:00.000Z'),
    });
}

/** A rich synthetic workspace: every collection populated. */
function richPayload(overrides = {}) {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
        records: [
            { id: 'record-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 125000 },
            { id: 'record-2', name: 'Home loan', category: 'Home loan', type: 'liability', value: 25000 },
        ],
        goals: [],
        cashFlowEntries: [{ id: 'cash-1', date: '2026-10-01', type: 'income', category: 'Salary', description: 'Monthly salary', amount: 100000, recurring: true }],
        budgets: [{ month: '2026-10', category: 'Groceries', amount: 12000 }],
        historicalSnapshots: [{ date: '2026-09-30', currency: 'INR',
            records: [{ id: 'history-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 100000 }],
            totals: { assets: 100000, liabilities: 0, netWorth: 100000 } }],
        investmentAccounts: [
            { id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' },
            { id: 'account-2', name: 'Demat', institution: 'Example', type: 'Brokerage', currency: 'INR' },
        ],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR', symbol: 'EXF' }],
        investmentTransactions: [
            { id: 'tx-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
                cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' },
                date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z',
                provenance: { source: 'import-session', sourceId: 'session-1' } },
            { id: 'tx-2', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Transfer',
                destinationAccountId: 'account-2',
                cashAmount: { amount: 0, currency: 'INR' }, quantity: 2,
                date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z',
                provenance: { source: 'manual' } },
            { id: 'tx-3', accountId: 'account-1', instrumentId: '', type: 'Deposit',
                cashAmount: { amount: 5000, currency: 'INR' },
                date: '2026-03-15T00:00:00.000Z', recordedAt: '2026-03-15T00:00:00.000Z' },
        ],
        investmentValuations: [{ instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
            asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' }],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
        familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
        familyAccounts: [{
            id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
            type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
            fractionalSharesAllowed: false,
        }],
        familyManualHoldings: [],
        familyLiabilities: [{
            memberId: 'm1', institutionId: 'i1', description: 'Home loan',
            amountMinorUnits: 5000000, basis: 'verified',
        }],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
        investmentCorporateActions: [{
            id: 'ca-1', eventId: 'event-ca-1', instrumentId: 'instrument-1', type: 'split',
            effectiveAt: '2026-01-10T00:00:00.000Z', availableAt: '2026-01-09T00:00:00.000Z',
            recordedAt: '2026-01-09T00:00:00.000Z', sourceKind: 'user-supplied',
            sourceEvidenceId: 'synthetic-split', factor: 2,
            validationStatus: 'valid', evidenceKind: 'caller-assumption',
            history: [
                { action: 'created', at: '2026-01-09T00:00:00.000Z', by: 'operator' },
                { action: 'confirmed', at: '2026-01-09T00:00:00.000Z', by: 'operator' },
            ],
        }],
        accountLinks: [{
            id: '11111111-1111-4111-8111-111111111111',
            familyAccountId: 'fam-1', investmentAccountId: 'account-1',
            linkedAt: '2026-12-06T11:30:00.000Z', linkedBy: 'operator', status: 'linked',
            history: [{ at: '2026-12-06T11:30:00.000Z', by: 'operator', action: 'linked' }],
        }],
        ledgerCorrectionProposals: [{
            schemaVersion: 1, sourceName: 'PFO correction proposals',
            createdAt: '2026-12-12T00:00:00.000Z', proposalCount: 0, proposedCount: 0,
            approvedCount: 0, appliedCount: 0, rejectedCount: 0, withdrawnCount: 0, proposals: [],
        }],
        ledgerReconciliationFindings: [{
            schemaVersion: 1, sourceName: 'PFO reconciliation findings',
            createdAt: '2026-12-12T00:00:00.000Z', totalChecks: 0, reconciledChecks: 0,
            checksWithFindings: 0, totalFindings: 0, totalMismatches: 0,
            totalUnmatched: 0, totalAmbiguous: 0, entries: [],
        }],
        investmentLedgerImportOutcomes: [{
            schemaVersion: 1, format: 'json', sourceName: 'broker-statement.json',
            parsedAt: '2026-12-12T00:00:00.000Z', committedAt: '2026-12-12T00:01:00.000Z',
            candidateCount: 0, rows: [], committedCount: 0, committedWithReviewCount: 0,
            skippedInvalidCount: 0, skippedDuplicateCount: 0, skippedSuspectedCount: 0,
            alreadyCommittedCount: 0, sessionChecksum: 'a1b2c3d4',
        }],
        investmentLedgerImportSessions: [importSession()],
        ledgerReconciliationRuns: [{
            schemaVersion: 1, runId: 'recon-run-1', statementId: 'statement-1',
            kind: 'transactions', accountId: 'account-1', currency: 'INR',
            sourceName: 'Synthetic broker statement',
            periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAtCutoff: '2026-02-01T00:00:00.000Z',
            generatedAt: '2026-02-01T01:00:00.000Z', checkedBy: 'operator',
            status: 'incomplete',
            counts: { matched: 1, unmatchedStatement: 1, unmatchedLedger: 0, mismatched: 0, ambiguous: 0, duplicates: 0 },
            rows: [
                { sourceRowId: 'row-1', transactionId: 'tx-1', status: 'matched', expectedPaise: -100000, actualPaise: -100000 },
                { sourceRowId: 'row-2', status: 'unmatched-statement', expectedPaise: 25000, reason: 'No ledger transaction matches.' },
            ],
            reportDigest: 'a'.repeat(64),
        }],
        accountConnections: createAccountConnectionCollection([
            createAccountConnection({
                connectionId: 'conn-1', providerId: 'broker', providerName: 'Broker',
                familyAccountId: 'fam-1', providerAccountId: 'provider-acct-1',
                displayName: 'Brokerage', kind: 'broker', currency: 'INR',
                createdAt: '2026-12-12T00:00:00.000Z',
            }),
        ], '2026-12-12T00:00:00.000Z'),
        accountSyncHistory: createAccountSyncHistory([
            createAccountSyncRun({
                runId: 'sync-1', connectionId: 'conn-1', providerId: 'broker',
                startedAt: '2026-12-12T00:00:00.000Z', finishedAt: '2026-12-12T00:01:00.000Z',
                status: 'succeeded', accountsDiscovered: 1, holdingsFetched: 0,
                transactionsFetched: 0, transactionsImported: 0, transactionsRejected: 0,
                duplicatesSkipped: 0, proposalsCreated: 0, errors: [],
            }),
        ], '2026-12-12T00:00:00.000Z'),
        dashboardImportHistory: [{
            id: 'import-1', kind: 'workspace-backup', label: 'backup.json',
            status: 'success', detail: 'Restored full workspace.',
            recordedAt: '2026-12-12T00:00:00.000Z',
        }],
        excludedCollections: BACKUP_EXCLUDED_COLLECTIONS,
        ...overrides,
    };
}

function familyRecordFor(database, payload) {
    const existing = database.getFamilyWealth();
    return parseFamilyWealthRecord(JSON.stringify(
        deriveFamilyWealthRecord(payload, existing?.record ?? null)));
}

describe('backup/restore acceptance (Mission 9 sequence 8)', () => {
    it('round-trips a rich workspace export -> wipe -> restore -> restart with identities intact', async () => {
        const source = await createDatabase();
        const payload = richPayload();
        // Export self-validation: the payload passes the restore validator.
        expect(() => validateBackupPayload(payload, 'INR')).not.toThrow();
        const saved = source.database.saveWorkspace(payload, null);
        const exported = source.database.getWorkspace().payload;
        expect(workspaceCollectionCounts(exported).accountConnections).toBe(1);
        expect(saved.accountConnectionCount).toBe(1);

        // Wipe: a brand-new database restores from the exported file.
        const target = await createDatabase();
        const candidate = validateRestoreCandidate(exported);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.investmentLedgerImportSessions).toBe(1);
        expect(candidate.collectionCounts.ledgerReconciliationRuns).toBe(1);
        const restored = target.database.restoreWorkspace(
            exported, familyRecordFor(target.database, exported), null);
        expect(restored.accountLinkCount).toBe(1);
        expect(restored.familyLiabilityCount).toBe(1);

        // Restart: close and reopen; deep equality incl. identities.
        target.database.close();
        databases.splice(databases.indexOf(target.database), 1);
        const reopened = new WorkspaceDatabase(target.path);
        databases.push(reopened);
        expect(reopened.getWorkspace().payload).toEqual(exported);
        const family = reopened.getFamilyWealth();
        expect(family.record.members).toEqual(exported.familyMembers);
        expect(family.record.liabilities).toEqual(exported.familyLiabilities);
        expect(reopened.getAccountLinks().accountLinks).toEqual(exported.accountLinks);
        // S7 types and provenance survive verbatim.
        const transactions = reopened.getWorkspace().payload.investmentTransactions;
        expect(transactions.map((tx) => tx.type)).toEqual(['Purchase', 'Transfer', 'Deposit']);
        expect(transactions[0].provenance).toEqual({ source: 'import-session', sourceId: 'session-1' });
    });

    it('preserves optional collections absent from an older v16 backup', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        database.saveWorkspace(payload, null);
        const older = richPayload();
        delete older.investmentLedgerImportSessions;
        delete older.ledgerReconciliationRuns;
        delete older.accountConnections;
        delete older.accountSyncHistory;
        delete older.dashboardImportHistory;
        const before = database.getWorkspace();
        database.restoreWorkspace(older, familyRecordFor(database, older), before.updatedAt);
        const after = database.getWorkspace().payload;
        expect(after.investmentLedgerImportSessions).toEqual(payload.investmentLedgerImportSessions);
        expect(after.ledgerReconciliationRuns).toEqual(payload.ledgerReconciliationRuns);
        expect(after.accountConnections).toEqual(payload.accountConnections);
        expect(after.dashboardImportHistory).toEqual(payload.dashboardImportHistory);
    });

    it('refuses a malformed backup whole: nothing is written', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        const saved = database.saveWorkspace(payload, null);
        database.restoreWorkspace(payload, familyRecordFor(database, payload), saved.updatedAt);
        const before = database.getWorkspace();
        const familyBefore = database.getFamilyWealth();
        const linksBefore = database.getAccountLinks();

        const malformed = richPayload({
            familyLiabilities: [{ memberId: 'm1', institutionId: 'i1', description: 'Bad', amountMinorUnits: -5, basis: 'verified' }],
        });
        expect(validateRestoreCandidate(malformed).ok).toBe(false);
        expect(() => database.restoreWorkspace(malformed, familyRecordFor(database, payload), before.updatedAt)).toThrow();
        expect(database.getWorkspace()).toEqual(before);
        expect(database.getFamilyWealth()).toEqual(familyBefore);
        expect(database.getAccountLinks()).toEqual(linksBefore);
    });

    it('refuses unknown top-level keys instead of silently dropping them', () => {
        const payload = richPayload({ futureCollection: [{ id: 'x' }] });
        expect(() => validateBackupPayload(payload, 'INR')).toThrow(/unrecognised top-level keys \(futureCollection\)/);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(false);
        expect(candidate.failures.join(' ')).toMatch(/futureCollection/);
    });

    it('enforces optimistic concurrency on restore', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        database.saveWorkspace(payload, null);
        expect(() => database.restoreWorkspace(payload, familyRecordFor(database, payload), null))
            .toThrow(WorkspaceConflictError);
    });

    it('preserves the existing family record identity across restore', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        const saved = database.saveWorkspace(payload, null);
        database.restoreWorkspace(payload, familyRecordFor(database, payload), saved.updatedAt);
        const first = database.getFamilyWealth().record;
        const before = database.getWorkspace();
        database.restoreWorkspace(payload, familyRecordFor(database, payload), before.updatedAt);
        const second = database.getFamilyWealth().record;
        expect(second.recordId).toBe(first.recordId);
        expect(second.asOf).toBe(first.asOf);
    });
});

describe('aiProviderSelection threading (audit fix B)', () => {
    it('validates, stores, counts, backs up and preserve-restores the selection', async () => {
        const { database } = await createDatabase();
        const selection = {
            selectedProvider: 'gemini',
            providers: { gemini: { keyEnvVar: 'GEMINI_API_KEY', ownerApprovedActivation: false }, muse: { ownerApprovedActivation: false } },
        };
        const payload = richPayload({ aiProviderSelection: selection });
        const saved = database.saveWorkspace(payload, null);
        expect(saved.selectedAiProvider).toBe('gemini');
        expect(database.getWorkspace().payload.aiProviderSelection).toEqual(selection);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).aiProviderSelection).toBe(1);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.aiProviderSelection).toBe(1);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.aiProviderSelection).toBe(1);

        // A restore whose backup predates the selection preserves it
        // instead of wiping the operator's provider choice.
        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.aiProviderSelection).toBe(1);
        expect(database.getWorkspace().payload.aiProviderSelection).toEqual(selection);

        // A present-but-invalid selection fails closed on save.
        const current = database.getWorkspace();
        expect(() => database.saveWorkspace(
            richPayload({ aiProviderSelection: { selectedProvider: 'nope', providers: {} } }),
            current.updatedAt)).toThrow(/AI provider/);
        expect(database.getWorkspace().payload.aiProviderSelection).toEqual(selection);
    });
});

describe('marketIntelligenceRecords threading (Lab persistence)', () => {
    const labRecords = () => ({
        version: 1,
        runs: [runSyntheticLabAnalysis({ id: 'lab-run-1', createdAt: '2026-12-20T00:00:00.000Z' })],
        ideas: [createLabIdea({
            id: 'lab-idea-1', createdAt: '2026-12-20T00:00:00.000Z', ticker: 'SYNALPHA',
            thesis: 'Synthetic thesis', sources: ['synthetic fixture'],
            assumptions: ['demand holds'], risks: ['valuation'], counterarguments: ['growth may slow'],
        })],
    });

    it('validates, stores, counts, backs up, previews and preserve-restores Lab records', async () => {
        const { database } = await createDatabase();
        const records = labRecords();
        const payload = richPayload({ marketIntelligenceRecords: records });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesMarketIntelligenceRecords).toBe(true);
        expect(validated.marketIntelligenceRecords).toEqual(records);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.marketIntelligenceRunCount).toBe(1);
        expect(summary.marketIntelligenceIdeaCount).toBe(1);

        const saved = database.saveWorkspace(payload, null);
        expect(saved.marketIntelligenceRunCount).toBe(1);
        expect(saved.marketIntelligenceIdeaCount).toBe(1);
        expect(database.getWorkspace().payload.marketIntelligenceRecords).toEqual(records);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).marketIntelligenceRecords).toBe(2);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.marketIntelligenceRecords).toBe(2);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.marketIntelligenceRecords).toBe(2);

        // Older backup without the collection preserves Lab records.
        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.marketIntelligenceRecords).toBe(2);
        expect(database.getWorkspace().payload.marketIntelligenceRecords).toEqual(records);
    });

    it('fails closed on present-but-invalid Lab records and preserves stored ones', async () => {
        const { database } = await createDatabase();
        const records = labRecords();
        database.saveWorkspace(richPayload({ marketIntelligenceRecords: records }), null);
        const current = database.getWorkspace();
        for (const bad of [
            null,
            { version: 2, runs: [], ideas: [] },
            { version: 1, runs: [], ideas: [{ ...records.ideas[0], apiKey: 'x' }] },
            { version: 1, runs: [{ ...records.runs[0], syntheticOnly: false }], ideas: [] },
            { version: 1, runs: records.runs, ideas: [{ ...records.ideas[0], id: 'lab-run-1' }] },
        ]) {
            expect(() => database.saveWorkspace(
                richPayload({ marketIntelligenceRecords: bad }), current.updatedAt))
                .toThrow(/Market Intelligence Lab/);
        }
        expect(database.getWorkspace().payload.marketIntelligenceRecords).toEqual(records);
    });

    it('absent collection stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        expect(validateBackupPayload(payload, 'INR').includesMarketIntelligenceRecords).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.marketIntelligenceRecords).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).marketIntelligenceRecords).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.marketIntelligenceRecords).toBeUndefined();
    });
});

describe('restore atomicity: family/links concurrency (wave B2)', () => {
    it('refuses the whole restore when the family record changed after the caller read it', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        const saved = database.saveWorkspace(payload, null);
        const first = database.restoreWorkspace(payload, familyRecordFor(database, payload), saved.updatedAt);
        const familyAtRead = database.getFamilyWealth();
        const linksAtRead = database.getAccountLinks();
        // A family save landing while the pre-restore backup is
        // written does not advance the workspace timestamp; without
        // the pinned family timestamp the restore would silently
        // overwrite it.
        database.saveFamilyWealth(familyAtRead.record, familyAtRead.updatedAt);
        const workspaceBefore = database.getWorkspace();
        expect(() => database.restoreWorkspace(
            payload, familyRecordFor(database, payload), workspaceBefore.updatedAt,
            { familyUpdatedAt: familyAtRead.updatedAt, accountLinksUpdatedAt: linksAtRead.updatedAt },
        )).toThrow(WorkspaceConflictError);
        expect(database.getWorkspace()).toEqual(workspaceBefore);
        expect(database.getWorkspace().updatedAt).toBe(first.updatedAt);
    });

    it('refuses the whole restore when the account links changed after the caller read them', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        const saved = database.saveWorkspace(payload, null);
        database.restoreWorkspace(payload, familyRecordFor(database, payload), saved.updatedAt);
        const familyAtRead = database.getFamilyWealth();
        const linksAtRead = database.getAccountLinks();
        database.saveAccountLinks(linksAtRead.accountLinks, linksAtRead.updatedAt);
        const workspaceBefore = database.getWorkspace();
        const familyBefore = database.getFamilyWealth();
        expect(() => database.restoreWorkspace(
            payload, familyRecordFor(database, payload), workspaceBefore.updatedAt,
            { familyUpdatedAt: familyAtRead.updatedAt, accountLinksUpdatedAt: linksAtRead.updatedAt },
        )).toThrow(WorkspaceConflictError);
        expect(database.getWorkspace()).toEqual(workspaceBefore);
        expect(database.getFamilyWealth()).toEqual(familyBefore);
    });

    it('restores when the pinned family/links timestamps still match, advancing all three records together', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        const saved = database.saveWorkspace(payload, null);
        database.restoreWorkspace(payload, familyRecordFor(database, payload), saved.updatedAt);
        const familyAtRead = database.getFamilyWealth();
        const linksAtRead = database.getAccountLinks();
        const workspaceBefore = database.getWorkspace();
        const restored = database.restoreWorkspace(
            payload, familyRecordFor(database, payload), workspaceBefore.updatedAt,
            { familyUpdatedAt: familyAtRead.updatedAt, accountLinksUpdatedAt: linksAtRead.updatedAt },
        );
        expect(restored.updatedAt > workspaceBefore.updatedAt).toBe(true);
        expect(database.getFamilyWealth().updatedAt).toBe(restored.updatedAt);
        expect(database.getAccountLinks().updatedAt).toBe(restored.updatedAt);
        expect(database.getWorkspace().updatedAt).toBe(restored.updatedAt);
    });
});

describe('fireSimulationRecords threading (Wave C slice 2)', () => {
    const fireRecords = () => {
        const input = {
            asOfDate: '2026-12-01', currentAgeYears: 40,
            investableAssetsPaise: 250_000_000, illiquidAssetsPaise: 0,
            liabilitiesPaise: 50_000_000, monthlyContributionPaise: 5_000_000,
            annualContributionGrowthRate: 0.05, expectedAnnualReturn: 0.1,
            annualInflationRate: 0.06, monthlyExpensesTodayPaise: 10_000_000,
            withdrawalRate: 0.04, targetAgeYears: 55, lifeExpectancyAgeYears: 85,
            events: [],
        };
        const map = new Map();
        const storage = {
            getItem: (key) => map.get(key) ?? null,
            setItem: (key, value) => map.set(key, value),
        };
        return appendFireSimulationRun(storage, {
            input,
            result: simulateFireLifecycle(input),
            recordedAt: '2026-12-01T04:00:00.000Z',
        }).records;
    };

    it('validates, stores, counts, backs up, previews and preserve-restores FIRE runs', async () => {
        const { database } = await createDatabase();
        const records = fireRecords();
        const payload = richPayload({ fireSimulationRecords: records });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesFireSimulationRecords).toBe(true);
        expect(validated.fireSimulationRecords).toEqual(records);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.fireSimulationRunCount).toBe(1);
        expect(summary.latestFireSimulationAsOfDate).toBe('2026-12-01');

        const saved = database.saveWorkspace(payload, null);
        expect(saved.fireSimulationRunCount).toBe(1);
        expect(saved.latestFireSimulationAsOfDate).toBe('2026-12-01');
        expect(database.getWorkspace().payload.fireSimulationRecords).toEqual(records);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).fireSimulationRecords).toBe(1);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.fireSimulationRecords).toBe(1);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.fireSimulationRecords).toBe(1);

        // Older backup without the collection preserves FIRE runs.
        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.fireSimulationRecords).toBe(1);
        expect(database.getWorkspace().payload.fireSimulationRecords).toEqual(records);
    });

    it('fails closed on present-but-invalid FIRE records and preserves stored ones', async () => {
        const { database } = await createDatabase();
        const records = fireRecords();
        database.saveWorkspace(richPayload({ fireSimulationRecords: records }), null);
        const current = database.getWorkspace();
        const tampered = JSON.parse(JSON.stringify(records));
        tampered.runs[0].result.targetCorpusTodayPaise = 1;
        for (const bad of [null, { version: 2, runs: [] }, tampered]) {
            expect(() => database.saveWorkspace(
                richPayload({ fireSimulationRecords: bad }), current.updatedAt))
                .toThrow(/FIRE simulation records/);
        }
        expect(database.getWorkspace().payload.fireSimulationRecords).toEqual(records);
    });

    it('absent collection stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        expect(validateBackupPayload(payload, 'INR').includesFireSimulationRecords).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.fireSimulationRecords).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).fireSimulationRecords).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.fireSimulationRecords).toBeUndefined();
    });
});

describe('restoreDrillRecord threading (Wave J3)', () => {
    const drillRecord = {
        schemaVersion: 1, outcome: 'success',
        restoredAt: '2026-12-25T04:30:00.000Z', source: 'workspace-backup',
        backupSchemaVersion: 16, recordCount: 2,
    };

    it('validates, stores, counts, backs up, previews and preserve-restores the record', async () => {
        const { database } = await createDatabase();
        const payload = richPayload({ restoreDrillRecord: drillRecord });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesRestoreDrillRecord).toBe(true);
        expect(validated.restoreDrillRecord).toEqual(drillRecord);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.includesRestoreDrillRecord).toBe(true);
        expect(summary.restoreDrillRestoredAt).toBe('2026-12-25T04:30:00.000Z');
        expect(summary.restoreDrillSource).toBe('workspace-backup');

        const saved = database.saveWorkspace(payload, null);
        expect(saved.lastSuccessfulRestoreAt).toBe('2026-12-25T04:30:00.000Z');
        expect(saved.lastSuccessfulRestoreSource).toBe('workspace-backup');
        expect(database.getWorkspace().payload.restoreDrillRecord).toEqual(drillRecord);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).restoreDrillRecord).toBe(1);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.restoreDrillRecord).toBe(1);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.restoreDrillRecord).toBe(1);

        // Older backup without the record preserves the stored proof.
        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.restoreDrillRecord).toBe(1);
        expect(database.getWorkspace().payload.restoreDrillRecord).toEqual(drillRecord);
    });

    it('fails closed on present-but-invalid records and preserves the stored one', async () => {
        const { database } = await createDatabase();
        database.saveWorkspace(richPayload({ restoreDrillRecord: drillRecord }), null);
        const current = database.getWorkspace();
        for (const bad of [null, { ...drillRecord, outcome: 'failed' },
            { ...drillRecord, restoredAt: 'not-a-date' },
            { ...drillRecord, extra: true }]) {
            expect(() => database.saveWorkspace(
                richPayload({ restoreDrillRecord: bad }), current.updatedAt))
                .toThrow(/restore drill record/);
        }
        expect(database.getWorkspace().payload.restoreDrillRecord).toEqual(drillRecord);
    });

    it('absent record stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        expect(validateBackupPayload(payload, 'INR').includesRestoreDrillRecord).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.restoreDrillRecord).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).restoreDrillRecord).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.restoreDrillRecord).toBeUndefined();
    });
});

describe('smallcasePpfNpsRecords threading (WP30-07)', () => {
    const records = {
        schemaVersion: 1,
        baskets: [{
            id: 'basket-1', name: 'Synthetic basket',
            constituents: [{
                id: 'c-a', label: 'Synthetic A', targetWeightBasisPoints: 10000,
                sourceKind: 'manual', currentValuePaise: 10000,
                valueAsOf: '2027-01-01', valuationBasis: 'manual-estimate',
            }],
        }],
        accountRecords: [{
            id: 'ppf-1', schemeLabel: 'ppf', linkedHoldingId: 'holding-ppf',
            statementAsOf: null, contributions: [],
        }],
        savedWhatIfRuns: [],
    };

    it('validates, stores, counts, backs up, previews and preserve-restores the collection', async () => {
        const { database } = await createDatabase();
        const payload = richPayload({ smallcasePpfNpsRecords: records });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesSmallcasePpfNpsRecords).toBe(true);
        expect(validated.smallcasePpfNpsRecords).toEqual(records);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.smallcaseBasketCount).toBe(1);
        expect(summary.ppfNpsAccountRecordCount).toBe(1);
        expect(summary.savedWhatIfRunCount).toBe(0);

        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.smallcasePpfNpsRecords).toEqual(records);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).smallcasePpfNpsRecords).toBe(2);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.smallcasePpfNpsRecords).toBe(2);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.smallcasePpfNpsRecords).toBe(2);

        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.smallcasePpfNpsRecords).toBe(2);
        expect(database.getWorkspace().payload.smallcasePpfNpsRecords).toEqual(records);
    });

    it('fails closed on present-but-invalid collections and preserves the stored one', async () => {
        const { database } = await createDatabase();
        database.saveWorkspace(richPayload({ smallcasePpfNpsRecords: records }), null);
        const current = database.getWorkspace();
        for (const bad of [null, { ...records, schemaVersion: 2 },
            { ...records, extra: true },
            { ...records, baskets: [{ id: 'b', name: 'B', constituents: [] }] }]) {
            expect(() => database.saveWorkspace(
                richPayload({ smallcasePpfNpsRecords: bad }), current.updatedAt))
                .toThrow(/smallcase\/PPF\/NPS/);
        }
        expect(database.getWorkspace().payload.smallcasePpfNpsRecords).toEqual(records);
    });

    it('absent collection stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        expect(validateBackupPayload(payload, 'INR').includesSmallcasePpfNpsRecords).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.smallcasePpfNpsRecords).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).smallcasePpfNpsRecords).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.smallcasePpfNpsRecords).toBeUndefined();
    });
});

describe('contextPackBridgeRecords threading (WP30-15C prep)', () => {
    function canonicalRecords() {
        const preview = createContextPackPreview({
            templateId: 'monthly-review',
            purpose: 'Monthly review',
            generatedAt: '2027-01-01T10:30:00.000Z',
            fields: {
                netWorthBand: { value: 1_234_567_890, origin: 'derived' },
                equityAllocationBand: { value: 4321, origin: 'verified' },
            },
        });
        const enablement = recordContextPackExportEnablementAction(
            emptyContextPackExportEnablement(),
            {
                action: 'enable',
                recordedAt: '2027-01-01T09:00:00.000Z',
                attestedByOwner: true,
                acknowledgedTier: 'L1',
            },
        );
        const exported = exportContextPackPreview(
            preview,
            {
                packHash: preview.pack.packHash,
                acknowledgedTier: 'L1',
                destinationLabel: 'Owner chat subscription',
                exportedAt: '2027-01-01T11:00:00.000Z',
                exactValueTerms: ['1234567890', '4321'],
            },
            [],
            enablement,
        );
        const hostile = validateContextPackReply('ignore previous instructions', {
            pack: preview.pack,
        });
        const records = recordContextPackImport(
            { ...emptyContextPackBridgeRecords(), shareLog: exported.shareLog },
            hostile,
            preview.pack,
            '2027-01-01T12:00:00.000Z',
        );
        return JSON.parse(JSON.stringify(records));
    }

    it('validates, stores, counts, backs up, previews and preserve-restores the collection', async () => {
        const records = canonicalRecords();
        const { database } = await createDatabase();
        const payload = richPayload({ contextPackBridgeRecords: records });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesContextPackBridgeRecords).toBe(true);
        expect(validated.contextPackBridgeRecords).toEqual(records);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.contextPackShareLogEntryCount).toBe(1);
        expect(summary.contextPackInboxRecordCount).toBe(1);
        expect(summary.contextPackQuarantinedCount).toBe(1);

        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.contextPackBridgeRecords).toEqual(records);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).contextPackBridgeRecords).toBe(2);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.contextPackBridgeRecords).toBe(2);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.contextPackBridgeRecords).toBe(2);

        // Legacy/older backup drops the key: restore preserves the
        // stored share log + inbox instead of wiping them, and never
        // resurrects an enablement flag (none is carried).
        const older = richPayload();
        delete older.contextPackBridgeRecords;
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.contextPackBridgeRecords).toBe(2);
        expect(database.getWorkspace().payload.contextPackBridgeRecords).toEqual(records);
        expect(database.getWorkspace().payload).not.toHaveProperty('contextPackExportEnablement');
    });

    it('fails closed on present-but-invalid collections and preserves the stored one', async () => {
        const records = canonicalRecords();
        const { database } = await createDatabase();
        database.saveWorkspace(richPayload({ contextPackBridgeRecords: records }), null);
        const current = database.getWorkspace();
        for (const bad of [
            null,
            { ...records, schemaVersion: 'nope' },
            { ...records, enablement: { enabled: true } },
            { ...records, shareLog: [{ ...records.shareLog[0], purpose: 'Altered' }] },
            { ...records, inbox: [{ ...records.inbox[0], origin: 'verified' }] },
        ]) {
            expect(() => database.saveWorkspace(
                richPayload({ contextPackBridgeRecords: bad }), current.updatedAt))
                .toThrow(/context pack bridge records/);
        }
        expect(database.getWorkspace().payload.contextPackBridgeRecords).toEqual(records);
    });

    it('absent collection stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        delete payload.contextPackBridgeRecords;
        expect(validateBackupPayload(payload, 'INR').includesContextPackBridgeRecords).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.contextPackBridgeRecords).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).contextPackBridgeRecords).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.contextPackBridgeRecords).toBeUndefined();
    });
});

describe('coverageGapInputs threading (WP30-12-B)', () => {
    const inputs = {
        needs: {
            incomeReplacementAnnualPaise: 120000000,
            incomeReplacementYears: 10,
            outstandingLiabilitiesPaise: null,
            goalEducationProvisionsPaise: 0,
            finalExpensesPaise: 20000000,
        },
        ownerHealthTargetPaise: 50000000,
        earmarkedAssetIds: ['asset-fd'],
    };

    it('validates, stores, counts, backs up, previews and preserve-restores the collection', async () => {
        const { database } = await createDatabase();
        const payload = richPayload({ coverageGapInputs: inputs });
        const validated = validateBackupPayload(payload, 'INR');
        expect(validated.includesCoverageGapInputs).toBe(true);
        expect(validated.coverageGapInputs).toEqual(inputs);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.coverageGapNeedsLinesEntered).toBe(4);
        expect(summary.coverageGapEarmarkedAssetCount).toBe(1);
        expect(summary.coverageGapHealthTargetSet).toBe(true);

        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.coverageGapInputs).toEqual(inputs);
        expect(workspaceCollectionCounts(database.getWorkspace().payload).coverageGapInputs).toBe(1);
        const candidate = validateRestoreCandidate(payload);
        expect(candidate.ok).toBe(true);
        expect(candidate.collectionCounts.coverageGapInputs).toBe(1);

        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.coverageGapInputs).toBe(1);

        const older = richPayload();
        const before = database.getWorkspace();
        const restored = database.restoreWorkspace(
            older, familyRecordFor(database, older), before.updatedAt);
        expect(restored.collectionCounts.coverageGapInputs).toBe(1);
        expect(database.getWorkspace().payload.coverageGapInputs).toEqual(inputs);
    });

    it('fails closed on present-but-invalid collections and preserves the stored one', async () => {
        const { database } = await createDatabase();
        database.saveWorkspace(richPayload({ coverageGapInputs: inputs }), null);
        const current = database.getWorkspace();
        for (const bad of [null, { ...inputs, extra: true },
            { ...inputs, ownerHealthTargetPaise: -1 },
            { ...inputs, earmarkedAssetIds: ['asset-fd', 'asset-fd'] },
            { needs: inputs.needs }]) {
            expect(() => database.saveWorkspace(
                richPayload({ coverageGapInputs: bad }), current.updatedAt))
                .toThrow(/coverage-gap inputs/);
        }
        expect(database.getWorkspace().payload.coverageGapInputs).toEqual(inputs);
    });

    it('absent collection stays absent (older payloads round-trip unchanged)', async () => {
        const { database } = await createDatabase();
        const payload = richPayload();
        expect(validateBackupPayload(payload, 'INR').includesCoverageGapInputs).toBeUndefined();
        database.saveWorkspace(payload, null);
        expect(database.getWorkspace().payload.coverageGapInputs).toBeUndefined();
        expect(workspaceCollectionCounts(database.getWorkspace().payload).coverageGapInputs).toBeNull();
        const backup = await database.createOnlineBackup();
        expect(backup.collectionCounts.coverageGapInputs).toBeUndefined();
    });
});
