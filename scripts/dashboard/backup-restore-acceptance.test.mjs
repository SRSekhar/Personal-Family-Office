import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { BACKUP_EXCLUDED_COLLECTIONS, validateBackupPayload } from '../../apps/dashboard/backup.js';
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
