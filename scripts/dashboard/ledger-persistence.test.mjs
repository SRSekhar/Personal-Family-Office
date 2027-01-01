import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WorkspaceConflictError, WorkspaceDatabase, WorkspaceValidationError } from './workspace-database.mjs';
import {
    LedgerNotFoundError,
    appendReconciliationHistoryEntry,
    commitImportSession,
    createImportSession,
    getImportSession,
    getImportSessionOutcomeReports,
    LedgerIntegrityError,
    listImportSessions,
    resumeImportSession,
    commitPendingReviewItems,
    createCorporateAction,
    createLedgerTemplate,
    createPendingReviewItem,
    getCorporateActions,
    getLedgerCollections,
    previewCorporateActions,
    transitionCorporateAction,
    transitionPendingReviewItem,
    updateLedgerTemplate,
    applyCorrectionProposal,
    generateAmountDiscrepancyCorrectionProposal,
    generateCorrectionProposal,
    getAccountLinks,
    getReconciliationState,
    importCorrectionProposalLog,
    listCorrectionProposals,
    recordAcknowledgedKeepLedgerReconciliation,
    runStatementReconciliation,
    saveAccountLinks,
    transitionCorrectionProposal,
} from './ledger-persistence.mjs';

// Load-sensitive timeout hardening (gap wave V): ledger-persistence
// dynamically imports the built @pfo/models and @pfo/analytics dist
// graphs on first use. Measured 2026-12-19 (IST, unloaded): the first
// test in this file took 1231ms while every later test took <=79ms —
// the difference is module loading, not assertion work. Under
// full-suite parallel load that first-test load exceeded the default
// 5s test timeout. Warm both dynamic imports in beforeAll so test
// timeouts measure the tests; assertions and test timeouts unchanged.
beforeAll(async () => {
    await import('../../packages/models/dist/index.js');
    await import('../../packages/analytics/dist/index.js');
}, 60_000);

const directories = [];
const databases = [];
async function createDatabase() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-ledger-persistence-test-'));
    directories.push(directory);
    const path = join(directory, 'workspace.sqlite');
    const database = new WorkspaceDatabase(path);
    databases.push(database);
    return { database, path, directory };
}
afterEach(async () => {
    for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function seedPayload() {
    return {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-01T00:00:00.000Z',
        records: [{ id: 'record-1', name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 125000 }],
        goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
        investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
        investmentTransactions: [], investmentValuations: [],
        investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
        investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
    };
}

function templateBody(overrides = {}) {
    return {
        templateId: 'template-1',
        name: 'Zerodha statement',
        providerId: 'zerodha',
        providerName: 'Zerodha',
        mapping: {
            accountId: 'account-1',
            dateColumn: 'Date',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'Order ID',
            typeColumn: 'Type',
            typeValues: { BUY: 'Purchase', SELL: 'Sale' },
            amountColumn: 'Amount',
            currency: 'INR',
            dateFormat: 'dd-mmm-yyyy',
        },
        createdBy: 'operator',
        ...overrides,
    };
}

function candidateRecord(overrides = {}) {
    return {
        id: 'tx-1',
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: 'Purchase',
        date: '2026-01-05T00:00:00.000Z',
        recordedAt: '2026-01-05T00:00:00.000Z',
        quantity: 2,
        unitPricePaise: 10000,
        cashAmountPaise: -20000,
        currency: 'INR',
        ...overrides,
    };
}

function pendingItemBody(overrides = {}) {
    return {
        itemId: 'item-1',
        sourceRowIndex: 0,
        sourceName: 'statement.csv',
        candidate: candidateRecord(),
        createdBy: 'operator',
        ...overrides,
    };
}

function historyEntryBody(overrides = {}) {
    return {
        entryId: 'entry-1',
        reportKind: 'holdings-cash',
        asOf: '2026-01-31T00:00:00.000Z',
        sourceName: 'statement.csv',
        status: 'reconciled',
        transactionCount: 1,
        findingCount: 0,
        mismatchCount: 0,
        unmatchedCount: 0,
        ambiguousCount: 0,
        reportText: 'holdings-cash reconciliation as of 2026-01-31: 1 transaction, 0 findings',
        ...overrides,
    };
}

function corporateActionBody(overrides = {}) {
    return {
        id: 'ca-split-1',
        eventId: 'event-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: '2026-02-01T00:00:00.000Z',
        availableAt: '2026-01-15T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'nse-circular-1',
        factor: 2,
        createdBy: 'tester',
        ...overrides,
    };
}

function digestOf(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function seedDatabase() {
    const { database, path, directory } = await createDatabase();
    const saved = database.saveWorkspace(seedPayload(), null);
    return { database, path, directory, updatedAt: saved.updatedAt };
}

describe('ledger persistence repository', () => {
    it('creates a template on an empty database and reads it back', async () => {
        const { database } = await createDatabase();
        const saved = await createLedgerTemplate(database, templateBody(), null);
        expect(saved.template.templateId).toBe('template-1');
        expect(saved.template.createdAt).toBe(saved.template.updatedAt);
        expect(saved.updatedAt).toBeTruthy();
        const collections = getLedgerCollections(database);
        expect(collections.templates).toHaveLength(1);
        expect(collections.pendingReviewItems).toEqual([]);
        expect(collections.reconciliationEntries).toEqual([]);
        expect(collections.investmentCorporateActions).toEqual([]);
        expect(collections.updatedAt).toBe(saved.updatedAt);
    });

    it('returns corporate-action evidence from getLedgerCollections and preserves corrections across reopen', async () => {
        const { database, path, updatedAt } = await seedDatabase();
        const split = await createCorporateAction(database, corporateActionBody(), updatedAt);
        expect(split.record.validationStatus).toBe('pending');
        expect(split.record.evidenceKind).toBe('verified');
        expect(split.record.history).toHaveLength(1);
        const dividend = await createCorporateAction(
            database,
            corporateActionBody({
                id: 'ca-dividend-1',
                eventId: 'event-dividend-1',
                type: 'dividend',
                effectiveAt: '2026-03-01T00:00:00.000Z',
                availableAt: '2026-02-20T00:00:00.000Z',
                sourceKind: 'provider',
                sourceEvidenceId: 'provider-feed-1',
                factor: undefined,
                amountPerShareMinorUnits: 500,
            }),
            split.updatedAt,
        );
        expect(dividend.record.validationStatus).toBe('pending');
        const confirmedSplit = await transitionCorporateAction(database, 'ca-split-1', 'confirm', { by: 'tester' }, dividend.updatedAt);
        expect(confirmedSplit.record.validationStatus).toBe('valid');
        expect(confirmedSplit.record.history).toHaveLength(2);
        const confirmedDividend = await transitionCorporateAction(database, 'ca-dividend-1', 'confirm', { by: 'tester' }, confirmedSplit.updatedAt);
        expect(confirmedDividend.record.validationStatus).toBe('valid');
        const collections = getLedgerCollections(database);
        expect(collections.investmentCorporateActions).toHaveLength(2);
        expect(collections.investmentCorporateActions.map((record) => record.id)).toEqual(['ca-split-1', 'ca-dividend-1']);
        expect(collections.updatedAt).toBe(confirmedDividend.updatedAt);
        expect(getCorporateActions(database).records).toEqual(collections.investmentCorporateActions);

        // A correction is a new record with the same eventId and a
        // later recordedAt; the original is never rewritten.
        const correction = await createCorporateAction(
            database,
            corporateActionBody({
                id: 'ca-split-2',
                factor: 3,
                sourceEvidenceId: 'nse-circular-1-revised',
            }),
            confirmedDividend.updatedAt,
        );
        expect(correction.record.validationStatus).toBe('pending');
        expect(new Date(correction.record.recordedAt).getTime()).toBeGreaterThan(
            new Date(split.record.recordedAt).getTime(),
        );
        const confirmedCorrection = await transitionCorporateAction(database, 'ca-split-2', 'confirm', { by: 'tester' }, correction.updatedAt);
        expect(confirmedCorrection.record.validationStatus).toBe('valid');
        const afterCorrection = getLedgerCollections(database);
        expect(afterCorrection.investmentCorporateActions).toHaveLength(3);
        const original = afterCorrection.investmentCorporateActions.find((record) => record.id === 'ca-split-1');
        expect(original.factor).toBe(2);
        expect(original.validationStatus).toBe('valid');
        expect(original.history).toEqual(confirmedSplit.record.history);

        // The evidence survives a close and reopen on the same file.
        const before = getLedgerCollections(database);
        database.close();
        databases.splice(databases.indexOf(database), 1);
        const reopened = new WorkspaceDatabase(path);
        databases.push(reopened);
        expect(getLedgerCollections(reopened)).toEqual(before);
        expect(getCorporateActions(reopened).records).toEqual(before.investmentCorporateActions);
    });

    it('previews confirmed rights as explicitly unapplied and symbol-change as identity continuity, with dividend double-count warning', async () => {
        const { database } = await createDatabase();
        const payload = seedPayload();
        payload.investmentTransactions = [
            { id: 'tx-buy', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase', date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z', quantity: 10, unitPrice: { amount: 100, currency: 'INR' }, cashAmount: { amount: -1000, currency: 'INR' }, currency: 'INR' },
            { id: 'tx-sell', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Sale', date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z', quantity: 5, unitPrice: { amount: 70, currency: 'INR' }, cashAmount: { amount: 350, currency: 'INR' }, currency: 'INR' },
            { id: 'tx-div', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Dividend', date: '2026-03-20T00:00:00.000Z', recordedAt: '2026-03-20T00:00:00.000Z', cashAmount: { amount: 75, currency: 'INR' }, currency: 'INR' },
        ];
        payload.investmentValuations = [
            { instrumentId: 'instrument-1', price: { amount: 60, currency: 'INR' }, asOf: '2026-03-31T00:00:00.000Z', recordedAt: '2026-03-31T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered' },
        ];
        let { updatedAt } = database.saveWorkspace(payload, null);
        const bodies = [
            corporateActionBody(),
            corporateActionBody({
                id: 'ca-dividend-1', eventId: 'event-dividend-1', type: 'dividend',
                effectiveAt: '2026-03-01T00:00:00.000Z', availableAt: '2026-02-20T00:00:00.000Z',
                sourceKind: 'provider', sourceEvidenceId: 'provider-feed-1',
                factor: undefined, amountPerShareMinorUnits: 500,
            }),
            corporateActionBody({
                id: 'ca-rights-1', eventId: 'event-rights-1', type: 'rights',
                effectiveAt: '2026-02-10T00:00:00.000Z', factor: undefined,
                sourceEvidenceId: 'nse-rights-1',
            }),
            corporateActionBody({
                id: 'ca-symbol-1', eventId: 'event-symbol-1', type: 'symbol-change',
                effectiveAt: '2026-04-01T00:00:00.000Z', availableAt: '2026-03-15T00:00:00.000Z',
                factor: undefined, previousSymbol: 'OLDSYM', newSymbol: 'NEWSYM',
                sourceEvidenceId: 'nse-symbol-1',
            }),
        ];
        for (const body of bodies) {
            const created = await createCorporateAction(database, body, updatedAt);
            const confirmed = await transitionCorporateAction(
                database, body.id, 'confirm', { by: 'tester' }, created.updatedAt,
            );
            updatedAt = confirmed.updatedAt;
        }
        const preview = await previewCorporateActions(database, new Date().toISOString());
        // Confirming unmodelled evidence no longer refuses the
        // whole preview (Mission 9, sequence 4).
        expect(preview.refusal).toBeNull();
        // Rights stay explicitly unapplied; the symbol-change is
        // identity continuity (Mission 10), never unapplied.
        expect(preview.unappliedActions.map((entry) => entry.type))
            .toEqual(['rights']);
        expect(preview.symbolChanges).toHaveLength(1);
        expect(preview.symbolChanges[0]).toMatchObject({
            previousSymbol: 'OLDSYM', newSymbol: 'NEWSYM',
        });
        expect(preview.after).toHaveLength(1);
        expect(preview.after[0].quantity).toBe(15);
        expect(preview.after[0].dividendIncome.amount).toBe(150);
        expect(preview.after[0].unappliedCorporateActions).toHaveLength(1);
        expect(preview.after[0].possibleDividendDoubleCounts).toHaveLength(1);
        expect(preview.after[0].possibleDividendDoubleCounts[0]).toMatchObject({
            eventId: 'event-dividend-1', transactionId: 'tx-div', amountPaise: 7500,
        });
    });

    it('updates a template by supersede and refuses duplicates and unknown ids', async () => {
        const { database, updatedAt } = await seedDatabase();
        const created = await createLedgerTemplate(database, templateBody(), updatedAt);
        const updated = await updateLedgerTemplate(
            database,
            'template-1',
            { name: 'Zerodha statement v2', updatedBy: 'reviewer' },
            created.updatedAt,
        );
        expect(updated.template.name).toBe('Zerodha statement v2');
        expect(updated.template.templateId).toBe('template-1');
        expect(updated.template.providerId).toBe('zerodha');
        expect(updated.template.createdAt).toBe(created.template.createdAt);
        expect(new Date(updated.template.updatedAt).getTime()).toBeGreaterThanOrEqual(
            new Date(created.template.createdAt).getTime(),
        );
        expect(updated.template.updatedBy).toBe('reviewer');
        const collections = getLedgerCollections(database);
        expect(collections.templates).toHaveLength(1);
        expect(collections.templates[0].name).toBe('Zerodha statement v2');
        await expect(createLedgerTemplate(database, templateBody(), updated.updatedAt)).rejects.toThrow(
            'already contains template "template-1"',
        );
        await expect(
            createLedgerTemplate(
                database,
                templateBody({ templateId: 'template-2', name: 'Second' }),
                updated.updatedAt,
            ),
        ).rejects.toThrow('already contains an identical template');
        await expect(
            updateLedgerTemplate(database, 'missing-template', { name: 'Nope' }, updated.updatedAt),
        ).rejects.toBeInstanceOf(LedgerNotFoundError);
        await expect(
            updateLedgerTemplate(database, 'missing-template', { name: 'Nope' }, updated.updatedAt),
        ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('creates, approves and commits a pending item, asserting audit history after every transition', async () => {
        const { database, updatedAt } = await seedDatabase();
        const created = await createPendingReviewItem(database, pendingItemBody(), updatedAt);
        expect(created.item.status).toBe('pending');
        expect(created.item.history).toEqual([
            { at: created.item.createdAt, by: 'operator', action: 'created' },
        ]);
        const approved = await transitionPendingReviewItem(
            database,
            'item-1',
            'approve',
            { by: 'reviewer' },
            created.updatedAt,
        );
        expect(approved.item.status).toBe('approved');
        expect(approved.item.history).toHaveLength(2);
        expect(approved.item.history[1]).toMatchObject({ by: 'reviewer', action: 'approved' });
        expect(new Date(approved.item.history[1].at).getTime()).toBeGreaterThanOrEqual(
            new Date(approved.item.history[0].at).getTime(),
        );
        const committed = await commitPendingReviewItems(
            database,
            { committedBy: 'operator' },
            approved.updatedAt,
        );
        expect(committed.committed).toEqual([{ itemId: 'item-1', transactionId: 'tx-1' }]);
        expect(committed.rejected).toEqual([]);
        const collections = getLedgerCollections(database);
        expect(collections.pendingReviewItems).toHaveLength(1);
        const item = collections.pendingReviewItems[0];
        expect(item.status).toBe('applied');
        expect(item.appliedTransactionId).toBe('tx-1');
        expect(item.appliedAt).toBeTruthy();
        expect(item.history).toHaveLength(3);
        expect(item.history.map((entry) => entry.action)).toEqual(['created', 'approved', 'applied']);
        expect(item.history[2]).toMatchObject({ by: 'operator', action: 'applied' });
        expect(item.appliedAt).toBe(item.history[2].at);
        const workspace = database.getWorkspace().payload;
        expect(workspace.investmentTransactions).toHaveLength(1);
        expect(workspace.investmentTransactions[0]).toMatchObject({
            id: 'tx-1',
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: 'Purchase',
            quantity: 2,
            unitPrice: { amount: 100, currency: 'INR' },
            cashAmount: { amount: -200, currency: 'INR' },
        });
    });

    it('rejects and withdraws items with a complete audit history, and refuses illegal transitions', async () => {
        const { database, updatedAt } = await seedDatabase();
        const first = await createPendingReviewItem(database, pendingItemBody(), updatedAt);
        const rejected = await transitionPendingReviewItem(
            database,
            'item-1',
            'reject',
            { by: 'reviewer', note: 'wrong account' },
            first.updatedAt,
        );
        expect(rejected.item.status).toBe('rejected');
        expect(rejected.item.history).toHaveLength(2);
        expect(rejected.item.history[1]).toMatchObject({
            by: 'reviewer',
            action: 'rejected',
            note: 'wrong account',
        });
        await expect(
            transitionPendingReviewItem(database, 'item-1', 'approve', { by: 'reviewer' }, rejected.updatedAt),
        ).rejects.toThrow('cannot be approved from status "rejected"');
        const second = await createPendingReviewItem(
            database,
            pendingItemBody({ itemId: 'item-2', candidate: candidateRecord({ id: 'tx-2' }) }),
            rejected.updatedAt,
        );
        const approved = await transitionPendingReviewItem(
            database,
            'item-2',
            'approve',
            { by: 'reviewer' },
            second.updatedAt,
        );
        const withdrawn = await transitionPendingReviewItem(
            database,
            'item-2',
            'withdraw',
            { by: 'reviewer' },
            approved.updatedAt,
        );
        expect(withdrawn.item.status).toBe('withdrawn');
        expect(withdrawn.item.history.map((entry) => entry.action)).toEqual([
            'created',
            'approved',
            'withdrawn',
        ]);
        await expect(
            transitionPendingReviewItem(database, 'item-2', 'withdraw', { by: 'reviewer' }, withdrawn.updatedAt),
        ).rejects.toThrow('cannot be withdrawn from status "withdrawn"');
        await expect(
            transitionPendingReviewItem(database, 'missing-item', 'approve', { by: 'reviewer' }, withdrawn.updatedAt),
        ).rejects.toBeInstanceOf(LedgerNotFoundError);
    });

    it('leaves a gate-rejected item approved with its reason and commits nothing for it', async () => {
        const { database, updatedAt } = await seedDatabase();
        const created = await createPendingReviewItem(database, pendingItemBody(), updatedAt);
        const approved = await transitionPendingReviewItem(
            database,
            'item-1',
            'approve',
            { by: 'reviewer' },
            created.updatedAt,
        );
        // The same transaction lands in the ledger by another path
        // before the commit runs, so the import gate rejects the
        // candidate as a duplicate and the item stays approved.
        const payload = database.getWorkspace().payload;
        const saved = database.saveWorkspace(
            {
                ...payload,
                investmentTransactions: [
                    {
                        id: 'tx-1',
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        type: 'Purchase',
                        date: '2026-01-05T00:00:00.000Z',
                        recordedAt: '2026-01-05T00:00:00.000Z',
                        quantity: 2,
                        unitPrice: { amount: 100, currency: 'INR' },
                        cashAmount: { amount: -200, currency: 'INR' },
                    },
                ],
            },
            approved.updatedAt,
        );
        const committed = await commitPendingReviewItems(
            database,
            { committedBy: 'operator' },
            saved.updatedAt,
        );
        expect(committed.committed).toEqual([]);
        expect(committed.rejected).toHaveLength(1);
        expect(committed.rejected[0].itemId).toBe('item-1');
        expect(committed.rejected[0].reason).toBeTruthy();
        const collections = getLedgerCollections(database);
        expect(collections.pendingReviewItems[0].status).toBe('approved');
        expect(collections.pendingReviewItems[0].history).toHaveLength(2);
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);
    });

    it('refuses a candidate whose account or instrument is unknown at creation', async () => {
        const { database, updatedAt } = await seedDatabase();
        await expect(
            createPendingReviewItem(
                database,
                pendingItemBody({ candidate: candidateRecord({ accountId: 'missing-account' }) }),
                updatedAt,
            ),
        ).rejects.toThrow('references unknown account "missing-account"');
        await expect(
            createPendingReviewItem(
                database,
                pendingItemBody({ candidate: candidateRecord({ instrumentId: 'missing-instrument' }) }),
                updatedAt,
            ),
        ).rejects.toThrow('references unknown instrument "missing-instrument"');
        expect(getLedgerCollections(database).pendingReviewItems).toEqual([]);
    });

    it('leaves an item approved when its reference disappears before commit', async () => {
        const { database, updatedAt } = await seedDatabase();
        const created = await createPendingReviewItem(database, pendingItemBody(), updatedAt);
        const approved = await transitionPendingReviewItem(
            database,
            'item-1',
            'approve',
            { by: 'reviewer' },
            created.updatedAt,
        );
        // The account is removed by a whole-workspace save after the
        // item was created; the commit must not invent the reference.
        const payload = database.getWorkspace().payload;
        const withoutAccount = { ...payload, investmentAccounts: [] };
        const saved = database.saveWorkspace(withoutAccount, approved.updatedAt);
        const committed = await commitPendingReviewItems(
            database,
            { committedBy: 'operator' },
            saved.updatedAt,
        );
        expect(committed.committed).toEqual([]);
        expect(committed.rejected).toEqual([
            {
                itemId: 'item-1',
                reason: 'Candidate references an account or instrument that is not in the workspace ledger.',
                classification: 'unknown-reference',
            },
        ]);
        expect(getLedgerCollections(database).pendingReviewItems[0].status).toBe('approved');
        expect(database.getWorkspace().payload.investmentTransactions).toEqual([]);
    });

    it('appends reconciliation history with a verified digest and refuses tampering', async () => {
        const { database, updatedAt } = await seedDatabase();
        const entry = historyEntryBody();
        const saved = await appendReconciliationHistoryEntry(database, entry, updatedAt);
        expect(saved.entry.reportDigest).toBe(digestOf(entry.reportText));
        expect(saved.entry.transactionCount).toBe(1);
        const collections = getLedgerCollections(database);
        expect(collections.reconciliationEntries).toHaveLength(1);
        expect(collections.reconciliationEntries[0].entryId).toBe('entry-1');
        await expect(
            appendReconciliationHistoryEntry(database, entry, saved.updatedAt),
        ).rejects.toThrow('already contains entry "entry-1"');
        await expect(
            appendReconciliationHistoryEntry(
                database,
                historyEntryBody({ entryId: 'entry-2' }),
                saved.updatedAt,
            ),
        ).rejects.toThrow('already contains the holdings-cash run');
        await expect(
            appendReconciliationHistoryEntry(
                database,
                historyEntryBody({ entryId: 'entry-3', findingCount: 1 }),
                saved.updatedAt,
            ),
        ).rejects.toThrow('findingCount must equal mismatchCount');
    });

    it('survives restart with all three collections identical', async () => {
        const { database, path } = await seedDatabase();
        const template = await createLedgerTemplate(database, templateBody(), database.getWorkspace().updatedAt);
        const item = await createPendingReviewItem(
            database,
            pendingItemBody(),
            template.updatedAt,
        );
        const entry = await appendReconciliationHistoryEntry(
            database,
            historyEntryBody(),
            item.updatedAt,
        );
        const before = getLedgerCollections(database);
        database.close();
        databases.splice(databases.indexOf(database), 1);
        const reopened = new WorkspaceDatabase(path);
        databases.push(reopened);
        expect(getLedgerCollections(reopened)).toEqual({
            templates: before.templates,
            pendingReviewItems: before.pendingReviewItems,
            reconciliationEntries: before.reconciliationEntries,
            investmentCorporateActions: before.investmentCorporateActions,
            ledgerCorrectionProposals: before.ledgerCorrectionProposals,
            ledgerReconciliationFindings: before.ledgerReconciliationFindings,
            ledgerReconciliationRuns: before.ledgerReconciliationRuns,
            investmentLedgerImportOutcomes: before.investmentLedgerImportOutcomes,
            investmentLedgerImportSessions: before.investmentLedgerImportSessions,
            updatedAt: entry.updatedAt,
        });
    });

    it('refuses a stale write with 409 and loses no update', async () => {
        const { database, updatedAt } = await seedDatabase();
        const first = await createLedgerTemplate(database, templateBody(), updatedAt);
        await expect(
            createLedgerTemplate(
                database,
                templateBody({ templateId: 'template-2', name: 'Second', providerId: 'groww', providerName: 'Groww' }),
                updatedAt,
            ),
        ).rejects.toBeInstanceOf(WorkspaceConflictError);
        const collections = getLedgerCollections(database);
        expect(collections.templates).toHaveLength(1);
        expect(collections.templates[0].templateId).toBe('template-1');
        expect(collections.updatedAt).toBe(first.updatedAt);
        const second = await createLedgerTemplate(
            database,
            templateBody({ templateId: 'template-2', name: 'Second', providerId: 'groww', providerName: 'Groww' }),
            first.updatedAt,
        );
        expect(getLedgerCollections(database).templates).toHaveLength(2);
        expect(second.updatedAt).not.toBe(first.updatedAt);
    });

    it('leaves the previous snapshot byte-identical when a save fails validation', async () => {
        const { database, path } = await seedDatabase();
        const reader = new DatabaseSync(path);
        const before = reader.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get().payload_json;
        reader.close();
        const payload = database.getWorkspace().payload;
        const invalid = {
            ...payload,
            ledgerImportTemplates: [
                {
                    ...templateBody({ mapping: { dateColumn: 'Date' } }),
                    createdAt: '2026-12-01T00:00:00.000Z',
                    updatedAt: '2026-12-01T00:00:00.000Z',
                },
            ],
        };
        expect(() => database.saveWorkspace(invalid, database.getWorkspace().updatedAt)).toThrow(
            WorkspaceValidationError,
        );
        const raw = new DatabaseSync(path);
        const after = raw.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get().payload_json;
        raw.close();
        expect(after).toBe(before);
        expect(getLedgerCollections(database).templates).toEqual([]);
    });
});

describe('ledger import sessions', () => {
    function importJson(transactions) {
        return JSON.stringify({
            format: 'PFO-INVESTMENT-LEDGER',
            formatVersion: 1,
            sourceName: 'synthetic-broker-export.json',
            exportedAt: '2026-12-01T00:00:00.000Z',
            transactionCount: transactions.length,
            transactions,
        });
    }

    async function seededDatabase() {
        const { database, path } = await createDatabase();
        const saved = database.saveWorkspace(seedPayload(), null);
        return { database, path, updatedAt: saved.updatedAt };
    }

    it('partially commits, survives a restart and resumes without duplicating transactions', async () => {
        const { database, path, updatedAt } = await seededDatabase();
        const content = importJson([
            candidateRecord({ id: 'tx-1' }),
            candidateRecord({ id: 'tx-2', quantity: 3, cashAmountPaise: -30000 }),
            candidateRecord({ id: 'tx-invalid', cashAmountPaise: 0 }),
        ]);
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content,
        }, updatedAt);
        expect(created.session.status).toBe('previewed');
        expect(created.session.rows.map((row) => row.state)).toEqual(['valid', 'valid', 'invalid']);
        expect(created.summary.resumable).toBe(true);

        const partial = await commitImportSession(database, 'session-1', {
            approvedRowIndexes: [0],
        }, created.updatedAt);
        expect(partial.report.rows.map((row) => row.outcome)).toEqual([
            'committed', 'skipped-not-approved', 'skipped-invalid',
        ]);
        expect(partial.session.status).toBe('partially-committed');
        expect(partial.session.counts.remainingEligibleCount).toBe(1);

        // Restart: a fresh store process over the same SQLite file.
        database.close();
        const reopened = new WorkspaceDatabase(path);
        databases.push(reopened);
        const listed = await listImportSessions(reopened);
        expect(listed.sessions).toHaveLength(1);
        expect(listed.sessions[0].status).toBe('partially-committed');
        expect(listed.sessions[0].resumable).toBe(true);
        const fetched = await getImportSession(reopened, 'session-1');
        expect(fetched.session.rows.map((row) => row.state)).toEqual([
            'committed', 'skipped-not-approved', 'skipped-invalid',
        ]);

        // Resume with a re-upload of the identical file (parsed after
        // the restart; binding is by content checksum, not parsedAt).
        const resumed = await resumeImportSession(reopened, 'session-1', { content }, fetched.updatedAt);
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed', 'committed', 'skipped-invalid',
        ]);
        expect(resumed.session.status).toBe('completed');
        expect(resumed.session.counts.remainingEligibleCount).toBe(0);
        expect(resumed.session.outcomeReports).toHaveLength(2);

        const payload = reopened.getWorkspace().payload;
        expect(payload.investmentTransactions.map((tx) => tx.id).sort()).toEqual(['tx-1', 'tx-2']);
        expect(payload.investmentLedgerImportOutcomes).toHaveLength(2);
        expect(payload.investmentLedgerImportSessions).toHaveLength(1);

        // Repeated commit creates no duplicates.
        const repeated = await commitImportSession(reopened, 'session-1', {}, resumed.updatedAt);
        expect(repeated.report.committedCount).toBe(0);
        expect(repeated.report.alreadyCommittedCount).toBe(2);
        expect(reopened.getWorkspace().payload.investmentTransactions).toHaveLength(2);
    });

    it('refuses a changed re-uploaded file and keeps the session resumable', async () => {
        const { database, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([candidateRecord({ id: 'tx-1' })]),
        }, updatedAt);
        await expect(resumeImportSession(database, 'session-1', {
            content: importJson([candidateRecord({ id: 'tx-9' })]),
        }, created.updatedAt)).rejects.toThrow('changed since');
        const fetched = await getImportSession(database, 'session-1');
        expect(fetched.session.status).toBe('previewed');
        expect(database.getWorkspace().payload.investmentTransactions).toEqual([]);
    });

    it('excludes unknown account/instrument rows until they exist, then resumes them', async () => {
        const { database, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([
                candidateRecord({ id: 'tx-1' }),
                candidateRecord({ id: 'tx-2', accountId: 'account-missing', quantity: 1, cashAmountPaise: -10000 }),
            ]),
        }, updatedAt);
        const partial = await commitImportSession(database, 'session-1', {}, created.updatedAt);
        expect(partial.report.rows.map((row) => row.outcome)).toEqual([
            'committed', 'skipped-not-approved',
        ]);
        expect(partial.session.rows[1].reason).toContain('account-missing');
        expect(partial.session.status).toBe('partially-committed');

        const payload = database.getWorkspace().payload;
        const withAccount = database.saveWorkspace({
            ...payload,
            investmentAccounts: [
                ...payload.investmentAccounts,
                { id: 'account-missing', name: 'Second brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' },
            ],
        }, partial.updatedAt);
        const resumed = await resumeImportSession(database, 'session-1', {}, withAccount.updatedAt);
        expect(resumed.report.rows.map((row) => row.outcome)).toEqual([
            'already-committed', 'committed',
        ]);
        expect(resumed.session.status).toBe('completed');
    });

    it('accounts statement mapping-error rows in the session and outcome', async () => {
        const { database, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-statement',
            sourceName: 'synthetic-statement.csv',
            format: 'statement-csv',
            content: [
                'TradeDate,Symbol,Side,Qty,Price,Amount,OrderId',
                '05-Jan-2026,instrument-1,BUY,10,1500.25,"-15,002.50",ORD-1',
                '31-Feb-2026,instrument-1,BUY,1,100.00,"-100.00",ORD-2',
                '',
            ].join('\r\n'),
            mapping: {
                accountId: 'account-1',
                currency: 'INR',
                dateColumn: 'TradeDate',
                dateFormat: 'dd-mmm-yyyy',
                instrumentColumn: 'Symbol',
                externalReferenceColumn: 'OrderId',
                sideColumn: 'Side',
                quantityColumn: 'Qty',
                unitPriceColumn: 'Price',
                amountColumn: 'Amount',
            },
        }, updatedAt);
        expect(created.session.sourceRowCount).toBe(2);
        expect(created.session.rows.map((row) => row.state)).toEqual(['valid', 'invalid']);
        const committed = await commitImportSession(database, 'session-statement', {}, created.updatedAt);
        expect(committed.report.committedCount).toBe(1);
        expect(committed.session.status).toBe('completed');
        expect(committed.session.counts.invalidCount).toBe(1);
    });

    it('previews, deduplicates, commits and resumes a statement workbook (.xlsx)', async () => {
        const { database, updatedAt } = await seededDatabase();
        // The SheetJS writer the models reader is tested against;
        // resolved through the models package that depends on it.
        const { utils: xlsxUtils, write: writeWorkbook } = await import(
            '../../packages/models/node_modules/@e965/xlsx/xlsx.mjs'
        );
        const header = ['TradeDate', 'Symbol', 'Side', 'Qty', 'Price', 'Amount', 'OrderId'];
        const workbookBase64 = (rows) => {
            const workbook = xlsxUtils.book_new();
            xlsxUtils.book_append_sheet(
                workbook,
                xlsxUtils.aoa_to_sheet([header, ...rows]),
                'Trades',
            );
            return Buffer.from(writeWorkbook(workbook, {
                bookType: 'xlsx', type: 'buffer',
            })).toString('base64');
        };
        const mapping = {
            accountId: 'account-1',
            currency: 'INR',
            dateColumn: 'TradeDate',
            dateFormat: 'yyyy-mm-dd',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId',
            sideColumn: 'Side',
            quantityColumn: 'Qty',
            unitPriceColumn: 'Price',
            amountColumn: 'Amount',
        };
        // Local-midnight Excel date cell: under Asia/Calcutta the
        // candidate date must stay 2026-01-05, never shift a day.
        const content = workbookBase64([
            [new Date(2026, 0, 5), 'instrument-1', 'BUY', 10, 100, -1000, 'ORD-1'],
            [new Date(2026, 0, 5), 'instrument-1', 'BUY', 10, 100, -1000, 'ORD-1'],
            ['not-a-date', 'instrument-1', 'BUY', 1, 100, -100, 'ORD-2'],
            ['', '', '', '', '', '', ''],
        ]);
        const created = await createImportSession(database, {
            sessionId: 'session-xlsx',
            sourceName: 'synthetic-statement.xlsx',
            format: 'statement-xlsx',
            content,
            mapping,
        }, updatedAt);
        expect(created.session.format).toBe('statement-xlsx');
        // Trailing blank sheet row is not a submitted row.
        expect(created.session.sourceRowCount).toBe(3);
        expect(created.session.rows.map((row) => row.state)).toEqual([
            'valid', 'duplicate-within-file', 'invalid',
        ]);
        expect(created.session.rows[0].reason).toContain('keeps this one copy');
        expect(created.session.rows[1].reason).toContain('Row 2 is the first occurrence');
        expect(created.session.rows[2].reason).toMatch(/^Row 4:/u);
        expect(created.session.preview.candidates[0].date).toBe('2026-01-05T00:00:00.000Z');

        const committed = await commitImportSession(database, 'session-xlsx', {
            approvedRowIndexes: [0],
        }, created.updatedAt);
        expect(committed.report.committedCount).toBe(1);
        expect(database.getWorkspace().payload.investmentTransactions.map((tx) => tx.id))
            .toEqual(['stmt:account-1:ORD-1']);

        // Resume re-uploading the identical workbook binds by
        // checksum and commits nothing twice.
        const resumed = await resumeImportSession(database, 'session-xlsx', {
            content, format: 'statement-xlsx', mapping,
        }, committed.updatedAt);
        expect(resumed.report.committedCount).toBe(0);
        expect(resumed.report.alreadyCommittedCount).toBe(1);
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);

        // A changed workbook is refused on resume, session intact.
        const changed = workbookBase64([
            [new Date(2026, 0, 6), 'instrument-1', 'BUY', 1, 100, -100, 'ORD-9'],
        ]);
        await expect(resumeImportSession(database, 'session-xlsx', {
            content: changed, format: 'statement-xlsx', mapping,
        }, resumed.updatedAt)).rejects.toThrow('changed since');

        // Re-importing the same workbook as a new session classifies
        // the committed row as a duplicate already in the ledger.
        const repeat = await createImportSession(database, {
            sessionId: 'session-xlsx-repeat',
            sourceName: 'synthetic-statement.xlsx',
            format: 'statement-xlsx',
            content,
            mapping,
        }, resumed.updatedAt);
        expect(repeat.session.rows[0].state).toBe('duplicate-in-ledger');
        expect(repeat.session.counts.duplicateCount).toBe(2);
    });

    it('fails closed on malformed, non-canonical and oversized workbook uploads', async () => {
        const { database, updatedAt } = await seededDatabase();
        const mapping = {
            accountId: 'account-1',
            currency: 'INR',
            dateColumn: 'TradeDate',
            dateFormat: 'yyyy-mm-dd',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId',
            sideColumn: 'Side',
            amountColumn: 'Amount',
        };
        const attempt = (sessionId, content, extra = {}) => createImportSession(database, {
            sessionId,
            sourceName: 'synthetic-statement.xlsx',
            format: 'statement-xlsx',
            content,
            mapping,
            ...extra,
        }, updatedAt);
        // Canonical base64, but not a workbook.
        await expect(attempt(
            'xlsx-not-workbook',
            Buffer.from('not a workbook').toString('base64'),
        )).rejects.toThrow('not a readable .xlsx workbook');
        // Non-canonical base64 (embedded whitespace) never decodes.
        await expect(attempt('xlsx-non-canonical', 'UEsDB AAAAA=='))
            .rejects.toThrow('canonical base64');
        // Encoded length beyond a 10 MiB workbook is refused before
        // decoding allocates anything.
        await expect(attempt(
            'xlsx-oversized',
            'A'.repeat(Math.ceil(10 * 1024 * 1024 * 4 / 3) + 4),
        )).rejects.toThrow('no larger than 10 MiB');
        // A workbook without its template mapping is refused.
        await expect(createImportSession(database, {
            sessionId: 'xlsx-no-mapping',
            sourceName: 'synthetic-statement.xlsx',
            format: 'statement-xlsx',
            content: Buffer.from('PK').toString('base64'),
        }, updatedAt)).rejects.toThrow('requires a field mapping');
        expect((await listImportSessions(database)).sessions).toEqual([]);
        expect(database.getWorkspace().payload.investmentTransactions).toEqual([]);
    });

    it('fails closed on a corrupted stored session and unknown session ids', async () => {
        const { database, path, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([candidateRecord({ id: 'tx-1' })]),
        }, updatedAt);
        await expect(getImportSession(database, 'missing')).rejects.toThrow(LedgerNotFoundError);
        await expect(createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([candidateRecord({ id: 'tx-2' })]),
        }, created.updatedAt)).rejects.toThrow('already exists');
        const payload = database.getWorkspace().payload;
        const corrupted = JSON.parse(JSON.stringify(payload.investmentLedgerImportSessions[0]));
        corrupted.counts.committedCount = 99;
        expect(() => database.saveWorkspace(
            { ...payload, investmentLedgerImportSessions: [corrupted] },
            created.updatedAt,
        )).toThrow();
        // A candidate corrupted at rest (below the API) fails closed at
        // commit time via the domain checksum, committing nothing.
        const raw = new DatabaseSync(path);
        const row = raw.prepare('SELECT payload_json FROM workspace_snapshot WHERE singleton = 1').get();
        const stored = JSON.parse(row.payload_json);
        stored.investmentLedgerImportSessions[0].preview.candidates[0].cashAmountPaise = -1;
        raw.prepare('UPDATE workspace_snapshot SET payload_json = ? WHERE singleton = 1')
            .run(JSON.stringify(stored));
        raw.close();
        await expect(commitImportSession(database, 'session-1', {}, created.updatedAt))
            .rejects.toThrow();
        expect(database.getWorkspace().payload.investmentTransactions).toEqual([]);
    });
    it('serves outcome-report bodies by session and by committedAt (gap wave T)', async () => {
        const { database, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([candidateRecord({ id: 'tx-1' })]),
        }, updatedAt);
        // No commits yet: empty list, unknown session 404s.
        expect((await getImportSessionOutcomeReports(database, 'session-1')).reports).toEqual([]);
        await expect(getImportSessionOutcomeReports(database, 'missing'))
            .rejects.toBeInstanceOf(LedgerNotFoundError);

        const committed = await commitImportSession(database, 'session-1', {}, created.updatedAt);
        const listed = await getImportSessionOutcomeReports(database, 'session-1');
        expect(listed.reports).toHaveLength(1);
        expect(listed.reports[0].rows.map((row) => row.outcome)).toEqual(['committed']);
        expect(listed.reports[0].sessionChecksum).toBe(committed.session.sessionChecksum);

        const single = await getImportSessionOutcomeReports(
            database, 'session-1', listed.reports[0].committedAt);
        expect(single.report).toEqual(listed.reports[0]);
        await expect(getImportSessionOutcomeReports(
            database, 'session-1', '2026-01-01T00:00:00.000Z'))
            .rejects.toBeInstanceOf(LedgerNotFoundError);
    });

    it('refuses to serve outcome history when a referenced body is missing', async () => {
        const { database, updatedAt } = await seededDatabase();
        const created = await createImportSession(database, {
            sessionId: 'session-1',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content: importJson([candidateRecord({ id: 'tx-1' })]),
        }, updatedAt);
        await commitImportSession(database, 'session-1', {}, created.updatedAt);
        // Tamper: drop the body, keep the session reference.
        const snapshot = database.getWorkspace();
        database.saveWorkspace(
            { ...snapshot.payload, investmentLedgerImportOutcomes: [] }, snapshot.updatedAt);
        await expect(getImportSessionOutcomeReports(database, 'session-1'))
            .rejects.toBeInstanceOf(LedgerIntegrityError);
    });

    it('imports a v3 correction through a session, preserving its link and proposal provenance', async () => {
        const { database, updatedAt } = await seededDatabase();
        const dividendRecord = {
            id: 'tx-div', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Dividend', date: '2026-02-01T00:00:00.000Z',
            recordedAt: '2026-02-01T00:00:00.000Z', cashAmountPaise: 25000,
            currency: 'INR', notes: 'Synthetic dividend',
        };
        const correctionRecord = {
            id: 'tx-corr', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Dividend', date: '2026-02-01T00:00:00.000Z',
            recordedAt: '2026-02-03T00:00:00.000Z', cashAmountPaise: -5000,
            currency: 'INR', notes: 'Correction of over-recorded dividend',
            provenanceSource: 'reconciliation-proposal',
            provenanceSourceId: 'proposal-1',
            correctionOfTransactionId: 'tx-div',
        };
        const content = JSON.stringify({
            format: 'PFO-INVESTMENT-LEDGER',
            formatVersion: 3,
            sourceName: 'synthetic-broker-export.json',
            exportedAt: '2026-12-01T00:00:00.000Z',
            transactionCount: 2,
            transactions: [dividendRecord, correctionRecord],
        });
        const created = await createImportSession(database, {
            sessionId: 'session-corr',
            sourceName: 'synthetic-broker-export.json',
            format: 'json',
            content,
        }, updatedAt);
        expect(created.session.rows.map((row) => row.state)).toEqual(['valid', 'valid']);
        expect(created.session.preview.candidates[1].correctionOfTransactionId).toBe('tx-div');

        const committed = await commitImportSession(database, 'session-corr', {}, created.updatedAt);
        expect(committed.report.rows.map((row) => row.outcome)).toEqual([
            'committed', 'committed',
        ]);
        const payload = database.getWorkspace().payload;
        const basis = payload.investmentTransactions.find((tx) => tx.id === 'tx-div');
        const landed = payload.investmentTransactions.find((tx) => tx.id === 'tx-corr');
        // The server import-session stamp lands on the ordinary row;
        // the correction keeps its proposal provenance and link.
        expect(basis.provenance).toEqual({ source: 'import-session', sourceId: 'session-corr' });
        expect(landed.correctionOfTransactionId).toBe('tx-div');
        expect(landed.provenance).toEqual({
            source: 'reconciliation-proposal', sourceId: 'proposal-1',
        });
        expect(landed.cashAmount).toEqual({ amount: -50, currency: 'INR' });

        // A re-upload changed only in notes no longer binds as identical.
        const changedContent = content.replace('Synthetic dividend', 'Edited dividend');
        await expect(resumeImportSession(database, 'session-corr', {
            content: changedContent,
        }, committed.updatedAt)).rejects.toThrow('changed since');

        // Repeating the commit duplicates nothing.
        const repeated = await commitImportSession(database, 'session-corr', {}, committed.updatedAt);
        expect(repeated.report.alreadyCommittedCount).toBe(2);
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(2);
    });

});

describe('reconciliation and correction lifecycle (Mission 9, sequence 3)', () => {
    function ledgerTransaction(overrides = {}) {
        return {
            id: 'tx-1', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Purchase', date: '2026-01-05T00:00:00.000Z',
            recordedAt: '2026-01-05T00:00:00.000Z', quantity: 2,
            unitPrice: { amount: 100, currency: 'INR' },
            cashAmount: { amount: -200, currency: 'INR' },
            externalReference: 'REF-1', ...overrides,
        };
    }
    function statementEvidence(rows, overrides = {}) {
        return {
            id: 'statement-1', kind: 'transactions', accountId: 'account-1',
            currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAt: '2026-02-01T00:00:00.000Z',
            sourceName: 'Synthetic broker statement',
            statementReference: 'SYN-STMT-1', rows, ...overrides,
        };
    }
    async function reconDatabase() {
        const { database, path } = await createDatabase();
        const payload = seedPayload();
        payload.investmentTransactions = [
            ledgerTransaction(),
            ledgerTransaction({
                id: 'tx-2', date: '2026-01-06T00:00:00.000Z',
                recordedAt: '2026-01-06T00:00:00.000Z', quantity: 1,
                unitPrice: { amount: 90, currency: 'INR' },
                cashAmount: { amount: -90, currency: 'INR' },
                externalReference: 'REF-2',
            }),
            ledgerTransaction({
                id: 'tx-3', type: 'Fee', date: '2026-01-07T00:00:00.000Z',
                recordedAt: '2026-01-07T00:00:00.000Z', quantity: undefined,
                unitPrice: undefined,
                cashAmount: { amount: -10, currency: 'INR' },
                externalReference: 'FEE-1',
            }),
        ];
        delete payload.investmentTransactions[2].quantity;
        delete payload.investmentTransactions[2].unitPrice;
        payload.investmentStatementEvidence = [statementEvidence([
            {
                sourceRowId: 'row-match', effectiveAt: '2026-01-05T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Purchase', quantity: 2,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -200, currency: 'INR' },
                externalReference: 'REF-1',
            },
            {
                sourceRowId: 'row-missing', effectiveAt: '2026-01-10T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Dividend',
                cashAmount: { amount: 250, currency: 'INR' },
                externalReference: 'DIV-1',
            },
            {
                sourceRowId: 'row-mismatch', effectiveAt: '2026-01-06T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Purchase', quantity: 1,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -100, currency: 'INR' },
                externalReference: 'REF-2',
            },
        ])];
        const saved = database.saveWorkspace(payload, null);
        return { database, path, updatedAt: saved.updatedAt };
    }

    it('reconciles a transactions statement despite a valid unmodelled corporate action', async () => {
        const { database, updatedAt } = await reconDatabase();
        const payload = database.getWorkspace().payload;
        payload.investmentCorporateActions = [{
            id: 'ca-rights-1', eventId: 'ca-event-rights-1', instrumentId: 'instrument-1',
            type: 'rights', effectiveAt: '2026-01-08T00:00:00.000Z',
            availableAt: '2026-01-08T00:00:00.000Z', recordedAt: '2026-01-08T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'SYN-RIGHTS-1',
            validationStatus: 'valid', evidenceKind: 'verified',
            history: [
                { action: 'created', at: '2026-01-08T00:00:00.000Z', by: 'operator' },
                { action: 'confirmed', at: '2026-01-08T00:00:00.000Z', by: 'operator' },
            ],
        }];
        const saved = database.saveWorkspace(payload, updatedAt);
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
        );
        expect(run.created).toBe(true);
        expect(run.run.counts.matched).toBe(1);
    });

    it('traces a discrepancy from statement evidence to a resolved re-run', async () => {
        const { database, path, updatedAt } = await reconDatabase();
        const first = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, updatedAt,
        );
        expect(first.created).toBe(true);
        expect(first.run.status).toBe('difference');
        expect(first.run.counts).toEqual({
            matched: 1, unmatchedStatement: 1, unmatchedLedger: 1,
            mismatched: 1, ambiguous: 0, duplicates: 0,
        });
        const missing = first.run.rows.find((row) => row.sourceRowId === 'row-missing');
        expect(missing).toMatchObject({ status: 'unmatched-statement', expectedPaise: 25000 });
        const mismatch = first.run.rows.find((row) => row.sourceRowId === 'row-mismatch');
        expect(mismatch).toMatchObject({
            status: 'mismatch', transactionId: 'tx-2',
            expectedPaise: -10000, actualPaise: -9000,
        });
        let payload = database.getWorkspace().payload;
        expect(payload.ledgerReconciliationRuns).toHaveLength(1);
        expect(payload.ledgerReconciliationHistory).toHaveLength(1);
        expect(payload.ledgerReconciliationHistory[0].entryId).toBe(first.run.runId);
        expect(payload.ledgerReconciliationHistory[0].reportDigest).toBe(first.run.reportDigest);
        expect(payload.investmentTransactions).toHaveLength(3);

        // Idempotent re-processing: identical result returns the
        // existing run and history entry, writing nothing new.
        const again = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'someone-else' }, first.updatedAt,
        );
        expect(again.created).toBe(false);
        expect(again.run.runId).toBe(first.run.runId);
        expect(database.getWorkspace().payload.ledgerReconciliationHistory).toHaveLength(1);

        const generated = await generateCorrectionProposal(
            database, first.run.runId,
            { createdBy: 'operator', sourceRowId: 'row-missing' }, again.updatedAt,
        );
        expect(generated.created).toBe(true);
        expect(generated.proposal.action).toBe('add-transaction');
        expect(generated.proposal.candidate.cashAmountPaise).toBe(25000);
        expect(generated.proposal.candidate.externalReference).toBe('DIV-1');
        expect(generated.proposal.reason).toContain('row-missing');
        const regenerated = await generateCorrectionProposal(
            database, first.run.runId,
            { createdBy: 'operator', sourceRowId: 'row-missing' }, generated.updatedAt,
        );
        expect(regenerated.created).toBe(false);
        expect(regenerated.proposal.proposalId).toBe(generated.proposal.proposalId);
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(3);

        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, regenerated.updatedAt,
        );
        expect(approved.proposal.status).toBe('approved');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(3);

        const applied = await applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, approved.updatedAt,
        );
        expect(applied.proposal.status).toBe('applied');
        expect(applied.proposal.history.map((entry) => entry.action))
            .toEqual(['created', 'approved', 'applied']);
        expect(applied.proposal.history.map((entry) => entry.by))
            .toEqual(['operator', 'reviewer', 'reviewer']);
        payload = database.getWorkspace().payload;
        expect(payload.investmentTransactions).toHaveLength(4);
        expect(payload.investmentTransactions.map((item) => item.id))
            .toContain(applied.appliedTransactionId);
        expect(payload.investmentTransactions.find((item) => item.id === 'tx-1'))
            .toMatchObject({ cashAmount: { amount: -200, currency: 'INR' } });

        await expect(applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, applied.updatedAt,
        )).rejects.toThrow('only an approved proposal can be applied');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(4);

        const rerun = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, applied.updatedAt,
        );
        expect(rerun.created).toBe(true);
        expect(rerun.run.runId).not.toBe(first.run.runId);
        expect(rerun.run.counts.matched).toBe(2);
        expect(rerun.run.rows.find((row) => row.sourceRowId === 'row-missing'))
            .toMatchObject({ status: 'matched', transactionId: applied.appliedTransactionId });

        // Runs and proposals survive a database reopen (restart).
        database.close();
        databases.splice(databases.indexOf(database), 1);
        const reopened = new WorkspaceDatabase(path);
        databases.push(reopened);
        const state = await getReconciliationState(reopened);
        expect(state.runs).toHaveLength(2);
        expect(state.proposals).toHaveLength(1);
        expect(state.proposals[0].status).toBe('applied');
    });

    it('rejects a flag proposal without changing the ledger', async () => {
        const { database, updatedAt } = await reconDatabase();
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, updatedAt,
        );
        const generated = await generateCorrectionProposal(
            database, run.run.runId,
            { createdBy: 'operator', sourceRowId: 'row-mismatch' }, run.updatedAt,
        );
        expect(generated.proposal.action).toBe('flag-for-review');
        expect(generated.proposal.basisTransactionId).toBe('tx-2');
        expect(generated.proposal.basisFingerprint).toBeTruthy();
        const rejected = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'reject',
            { by: 'reviewer', note: 'Ledger amount is correct.' }, generated.updatedAt,
        );
        expect(rejected.proposal.status).toBe('rejected');
        expect(rejected.proposal.history.at(-1)).toMatchObject({
            action: 'rejected', by: 'reviewer', note: 'Ledger amount is correct.',
        });
        await expect(applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, rejected.updatedAt,
        )).rejects.toThrow('only an approved proposal can be applied');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(3);
    });

    it('refuses a stale proposal when its basis transaction changed', async () => {
        const { database, updatedAt } = await reconDatabase();
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, updatedAt,
        );
        const generated = await generateCorrectionProposal(
            database, run.run.runId,
            { createdBy: 'operator', transactionId: 'tx-3' }, run.updatedAt,
        );
        expect(generated.proposal.basisTransactionId).toBe('tx-3');
        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, generated.updatedAt,
        );
        const payload = database.getWorkspace().payload;
        payload.investmentTransactions = payload.investmentTransactions.map((item) =>
            item.id === 'tx-3'
                ? { ...item, cashAmount: { amount: -11, currency: 'INR' } }
                : item);
        const changed = database.saveWorkspace(payload, approved.updatedAt);
        await expect(applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, changed.updatedAt,
        )).rejects.toThrow('is stale: basis transaction "tx-3" changed');
        const listed = await listCorrectionProposals(database);
        expect(listed.proposals[0].status).toBe('approved');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(3);
    });

    it('refuses to apply when the statement row was satisfied by another path', async () => {
        const { database, updatedAt } = await reconDatabase();
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, updatedAt,
        );
        const generated = await generateCorrectionProposal(
            database, run.run.runId,
            { createdBy: 'operator', sourceRowId: 'row-missing' }, run.updatedAt,
        );
        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, generated.updatedAt,
        );
        const payload = database.getWorkspace().payload;
        payload.investmentTransactions = [...payload.investmentTransactions, {
            id: 'tx-imported-elsewhere', accountId: 'account-1',
            instrumentId: 'instrument-1', type: 'Dividend',
            date: '2026-01-10T00:00:00.000Z', recordedAt: '2026-02-02T00:00:00.000Z',
            cashAmount: { amount: 250, currency: 'INR' }, externalReference: 'DIV-1',
        }];
        const changed = database.saveWorkspace(payload, approved.updatedAt);
        await expect(applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, changed.updatedAt,
        )).rejects.toThrow('is stale: external reference "DIV-1" already exists');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(4);
    });

    it('never matches one ledger transaction to two statement rows', async () => {
        const { database } = await createDatabase();
        const payload = seedPayload();
        payload.investmentTransactions = [{
            id: 'tx-div', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Dividend', date: '2026-01-10T00:00:00.000Z',
            recordedAt: '2026-01-10T00:00:00.000Z',
            cashAmount: { amount: 250, currency: 'INR' },
        }];
        const row = {
            effectiveAt: '2026-01-10T00:00:00.000Z', instrumentId: 'instrument-1',
            type: 'Dividend', cashAmount: { amount: 250, currency: 'INR' },
        };
        payload.investmentStatementEvidence = [statementEvidence([
            { sourceRowId: 'row-a', ...row },
            { sourceRowId: 'row-b', ...row },
        ])];
        const saved = database.saveWorkspace(payload, null);
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
        );
        expect(run.run.counts.matched).toBe(1);
        expect(run.run.counts.unmatchedStatement).toBe(1);
        expect(run.run.rows.find((item) => item.sourceRowId === 'row-a').status).toBe('matched');
        expect(run.run.rows.find((item) => item.sourceRowId === 'row-b'))
            .toMatchObject({ status: 'unmatched-statement', candidateTransactionIds: ['tx-div'] });
    });

    it('round-trips runs and proposals through a workspace payload and refuses malformed records', async () => {
        const { database, updatedAt } = await reconDatabase();
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, updatedAt,
        );
        await generateCorrectionProposal(
            database, run.run.runId,
            { createdBy: 'operator', sourceRowId: 'row-missing' }, run.updatedAt,
        );
        const payload = database.getWorkspace().payload;
        const { database: restored } = await createDatabase();
        restored.saveWorkspace(JSON.parse(JSON.stringify(payload)), null);
        const state = await getReconciliationState(restored);
        expect(state.runs).toEqual(payload.ledgerReconciliationRuns);
        expect(state.proposals).toEqual(payload.ledgerCorrectionProposals[0].proposals);

        const malformedRun = JSON.parse(JSON.stringify(payload));
        malformedRun.ledgerReconciliationRuns[0].counts.matched = 99;
        const { database: badRun } = await createDatabase();
        expect(() => badRun.saveWorkspace(malformedRun, null)).toThrow(/counts\.matched/);

        const malformedProposal = JSON.parse(JSON.stringify(payload));
        malformedProposal.ledgerCorrectionProposals[0].proposals[0].status = 'edited';
        const { database: badProposal } = await createDatabase();
        expect(() => badProposal.saveWorkspace(malformedProposal, null)).toThrow();
    });

    it('imports a provider-sync proposal log idempotently', async () => {
        const { database, updatedAt } = await seedDatabase();
        const log = {
            schemaVersion: 1, sourceName: 'Synthetic provider sync',
            createdAt: '2026-03-01T09:00:00.000Z', proposalCount: 1,
            proposedCount: 1, approvedCount: 0, appliedCount: 0,
            rejectedCount: 0, withdrawnCount: 0,
            proposals: [{
                proposalId: 'proposal-sync-1', createdAt: '2026-03-01T09:00:00.000Z',
                createdBy: 'provider-sync', sourceKind: 'provider-sync-reconciliation',
                sourceReference: 'missing-from-ledger:tx-sync-1@provider-1',
                action: 'add-transaction', status: 'proposed',
                reason: 'Provider trade is missing from the ledger.',
                candidate: {
                    id: 'tx-sync-1', accountId: 'account-1', instrumentId: 'instrument-1',
                    type: 'Dividend', date: '2026-02-01T00:00:00.000Z',
                    recordedAt: '2026-02-01T00:00:00.000Z', cashAmountPaise: 25000,
                    currency: 'INR', externalReference: 'DIV-1',
                },
                history: [{ at: '2026-03-01T09:00:00.000Z', by: 'provider-sync', action: 'created' }],
            }],
        };
        const imported = await importCorrectionProposalLog(database, { log }, updatedAt);
        expect(imported.added).toBe(1);
        const again = await importCorrectionProposalLog(
            database, { log }, imported.updatedAt,
        );
        expect(again.added).toBe(0);
        expect((await listCorrectionProposals(database)).proposals).toHaveLength(1);
    });
});

describe('account links server record (Mission 9 sequence 5)', () => {
    const link = (overrides = {}) => ({
        id: '11111111-1111-4111-8111-111111111111',
        familyAccountId: 'family-account-1',
        investmentAccountId: 'account-1',
        linkedAt: '2026-12-12T00:00:00.000Z',
        linkedBy: 'operator',
        status: 'linked',
        history: [{ at: '2026-12-12T00:00:00.000Z', by: 'operator', action: 'linked' }],
        ...overrides,
    });
    const tombstone = () => ({
        ...link(),
        status: 'unlinked',
        history: [
            { at: '2026-12-12T00:00:00.000Z', by: 'operator', action: 'linked' },
            { at: '2026-12-12T01:00:00.000Z', by: 'operator', action: 'unlinked' },
        ],
    });

    it('starts empty, persists across restart, and keeps tombstones', async () => {
        const { database, path } = await createDatabase();
        expect(getAccountLinks(database)).toEqual({ accountLinks: [], updatedAt: null });
        const saved = saveAccountLinks(database, [link()], null);
        expect(saved.accountLinkCount).toBe(1);
        expect(saved.linkedCount).toBe(1);
        const unlinked = saveAccountLinks(database, [tombstone()], saved.updatedAt);
        expect(unlinked.linkedCount).toBe(0);
        expect(unlinked.accountLinks[0].status).toBe('unlinked');
        expect(unlinked.accountLinks[0].history).toHaveLength(2);
        database.close();
        const reopened = new WorkspaceDatabase(path);
        databases.push(reopened);
        const read = getAccountLinks(reopened);
        expect(read.accountLinks).toEqual([tombstone()]);
        expect(read.updatedAt).toBe(unlinked.updatedAt);
    });

    it('is extend-only: a stale save cannot drop a tombstone or transition', async () => {
        const { database } = await createDatabase();
        const saved = saveAccountLinks(database, [tombstone()], null);
        // A stale browser that only ever saw the linked state saves
        // it back; the stored tombstone history wins by merge.
        const stale = saveAccountLinks(database, [link()], saved.updatedAt);
        expect(stale.accountLinks).toEqual([tombstone()]);
        // An empty collection from a new origin drops nothing.
        const emptied = saveAccountLinks(database, [], stale.updatedAt);
        expect(emptied.accountLinks).toEqual([tombstone()]);
    });

    it('rejects duplicate pairs, duplicate ledger accounts and malformed links', async () => {
        const { database } = await createDatabase();
        const samePair = link({ id: '22222222-2222-4222-8222-222222222222' });
        expect(() => saveAccountLinks(database, [link(), samePair], null))
            .toThrow('already have a link record');
        const sameLedger = link({
            id: '22222222-2222-4222-8222-222222222222', familyAccountId: 'family-account-2',
        });
        expect(() => saveAccountLinks(database, [link(), sameLedger], null))
            .toThrow('already linked to a family account');
        expect(() => saveAccountLinks(database, [{ id: 'not-a-uuid' }], null)).toThrow(Error);
        expect(() => saveAccountLinks(database, 'links', null)).toThrow('must be an array');
        expect(getAccountLinks(database).accountLinks).toEqual([]);
    });

    it('validates family references against the server family record', async () => {
        const { database } = await createDatabase();
        database.saveFamilyWealth({
            format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'family-1',
            recordedAt: '2026-12-12T00:00:00.000Z', asOf: '2026-12-12T00:00:00.000Z',
            currency: 'INR',
            members: [{ id: 'member-1', name: 'Self' }],
            institutions: [{ id: 'institution-1', name: 'Bank', kind: 'bank' }],
            accounts: [{
                id: 'family-account-1', name: 'Savings', memberId: 'member-1',
                institutionId: 'institution-1', type: 'Other', currency: 'INR',
                ownershipBasis: 'actual', fractionalSharesAllowed: false,
            }],
            manualHoldings: [],
            liabilities: [{
                memberId: 'member-1', description: 'Home loan',
                amountMinorUnits: 145000000, basis: 'verified',
            }],
        }, null);
        expect(saveAccountLinks(database, [link()], null).linkedCount).toBe(1);
        const dangling = link({
            id: '22222222-2222-4222-8222-222222222222',
            familyAccountId: 'family-account-missing', investmentAccountId: 'account-2',
        });
        expect(() => saveAccountLinks(database, [dangling], getAccountLinks(database).updatedAt))
            .toThrow('references unknown family account "family-account-missing"');
        // The same pair as an unlinked tombstone is audit history and
        // is preserved, so resolving a dangling link always works.
        const danglingTombstone = {
            ...dangling, status: 'unlinked',
            history: [
                ...dangling.history,
                { at: '2026-12-12T01:00:00.000Z', by: 'operator', action: 'unlinked' },
            ],
        };
        const saved = saveAccountLinks(
            database, [danglingTombstone], getAccountLinks(database).updatedAt,
        );
        expect(saved.accountLinkCount).toBe(2);
        expect(saved.linkedCount).toBe(1);
    });

    it('enforces optimistic concurrency', async () => {
        const { database } = await createDatabase();
        const saved = saveAccountLinks(database, [link()], null);
        expect(() => saveAccountLinks(database, [tombstone()], null))
            .toThrow(WorkspaceConflictError);
        expect(() => saveAccountLinks(database, [tombstone()], '2026-01-01T00:00:00.000Z'))
            .toThrow(WorkspaceConflictError);
        expect(saveAccountLinks(database, [tombstone()], saved.updatedAt).linkedCount).toBe(0);
    });
});

describe('amount discrepancy correction proposals (owner ruling 1C)', () => {
    function discrepancyAttachment(overrides = {}) {
        const { discrepancy: discrepancyOverrides, findingRef: findingRefOverrides, ...rest } = overrides;
        return {
            schemaVersion: 1,
            attachmentId: 'EV-1',
            createdAt: '2026-02-02T00:00:00.000Z',
            findingRef: {
                statementId: 'statement-1', sourceRowId: 'row-div',
                transactionId: 'tx-div', findingKind: 'mismatch',
                ...findingRefOverrides,
            },
            evidence: {
                sourceName: 'Synthetic broker statement',
                documentLabel: 'January statement',
                capturedAt: '2026-02-02T00:00:00.000Z',
                recordedBy: 'operator',
            },
            discrepancy: {
                expectedPaise: 24000, actualPaise: 25000, currency: 'INR',
                ownerSelection: 'correct-ledger-to-statement',
                selectedBy: 'operator', selectedAt: '2026-02-02T01:00:00.000Z',
                ...discrepancyOverrides,
            },
            history: [
                { at: '2026-02-02T00:00:00.000Z', by: 'operator', action: 'attached' },
                { at: '2026-02-02T01:00:00.000Z', by: 'operator', action: 'owner-selected', note: 'correct-ledger-to-statement' },
            ],
            ...rest,
        };
    }
    async function discrepancyDatabase() {
        const { database } = await createDatabase();
        const payload = seedPayload();
        payload.investmentCashAccounts = [{
            id: 'cash-1', investmentAccountId: 'account-1', name: 'Broker cash',
            currency: 'INR', createdAt: '2026-01-01T00:00:00.000Z',
        }];
        payload.investmentTransactions = [{
            id: 'tx-div', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Dividend', date: '2026-01-10T00:00:00.000Z',
            recordedAt: '2026-01-10T00:00:00.000Z',
            cashAccountId: 'cash-1',
            cashAccountLinkedAt: '2026-01-11T00:00:00.000Z',
            cashAmount: { amount: 250, currency: 'INR' },
            externalReference: 'DIV-1',
        }];
        payload.investmentStatementEvidence = [{
            id: 'statement-1', kind: 'transactions', accountId: 'account-1',
            currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAt: '2026-02-01T00:00:00.000Z',
            sourceName: 'Synthetic broker statement',
            rows: [{
                sourceRowId: 'row-div', effectiveAt: '2026-01-10T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Dividend',
                cashAmount: { amount: 240, currency: 'INR' },
                externalReference: 'DIV-1',
            }],
        }];
        const saved = database.saveWorkspace(payload, null);
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
        );
        return { database, run };
    }

    it('generates, approves and applies a same-type delta; rerun matches and original is preserved', async () => {
        const { database, run } = await discrepancyDatabase();
        expect(run.run.rows[0]).toMatchObject({
            status: 'mismatch', transactionId: 'tx-div',
            expectedPaise: 24000, actualPaise: 25000,
        });
        const attachment = discrepancyAttachment({
            findingRef: { runId: run.run.runId },
        });
        const generated = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment }, run.updatedAt,
        );
        expect(generated.created).toBe(true);
        expect(generated.proposal.action).toBe('add-transaction');
        expect(generated.proposal.basisTransactionId).toBe('tx-div');
        expect(generated.proposal.candidate).toMatchObject({
            type: 'Dividend', cashAmountPaise: -1000, currency: 'INR',
            correctionOfTransactionId: 'tx-div',
            provenanceSource: 'reconciliation-proposal',
            // The candidate carries the basis cash-account link; the
            // link timestamp is the correction's own recordedAt (a
            // link cannot predate the record carrying it).
            cashAccountId: 'cash-1',
            cashAccountLinkedAt: generated.proposal.candidate.recordedAt,
        });
        // Generating changes no ledger transaction; evidence persisted.
        let payload = database.getWorkspace().payload;
        expect(payload.investmentTransactions).toHaveLength(1);
        expect(payload.ledgerFindingEvidence).toHaveLength(1);
        expect(payload.ledgerFindingEvidence[0].discrepancy.ownerSelection)
            .toBe('correct-ledger-to-statement');

        const regenerated = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment }, generated.updatedAt,
        );
        expect(regenerated.created).toBe(false);
        expect(regenerated.proposal.proposalId).toBe(generated.proposal.proposalId);

        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, regenerated.updatedAt,
        );
        const applied = await applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, approved.updatedAt,
        );
        payload = database.getWorkspace().payload;
        expect(payload.investmentTransactions).toHaveLength(2);
        expect(payload.investmentTransactions.find((item) => item.id === 'tx-div'))
            .toMatchObject({ cashAmount: { amount: 250, currency: 'INR' } });
        const correction = payload.investmentTransactions
            .find((item) => item.id === applied.appliedTransactionId);
        expect(correction).toMatchObject({
            type: 'Dividend', cashAmount: { amount: -10, currency: 'INR' },
            correctionOfTransactionId: 'tx-div',
            cashAccountId: 'cash-1',
            cashAccountLinkedAt: correction.recordedAt,
        });

        const rerun = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, applied.updatedAt,
        );
        expect(rerun.run.counts.matched).toBe(1);
        expect(rerun.run.rows[0]).toMatchObject({
            status: 'matched', transactionId: 'tx-div', actualPaise: 24000,
            correctionTransactionIds: [applied.appliedTransactionId],
        });
    });

    it('fails closed with no selection and on the accept-ledger path', async () => {
        const { database, run } = await discrepancyDatabase();
        const unselected = discrepancyAttachment({
            findingRef: { runId: run.run.runId },
            discrepancy: { ownerSelection: null, selectedBy: undefined, selectedAt: undefined },
            history: [{ at: '2026-02-02T00:00:00.000Z', by: 'operator', action: 'attached' }],
        });
        delete unselected.discrepancy.selectedBy;
        delete unselected.discrepancy.selectedAt;
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment: unselected }, run.updatedAt,
        )).rejects.toThrow('no owner selection');
        const accepted = discrepancyAttachment({
            findingRef: { runId: run.run.runId },
            discrepancy: {
                ownerSelection: 'accept-ledger-with-explanation',
                explanation: 'Statement omits a documented dividend component.',
            },
            history: [
                { at: '2026-02-02T00:00:00.000Z', by: 'operator', action: 'attached' },
                { at: '2026-02-02T01:00:00.000Z', by: 'operator', action: 'owner-selected', note: 'accept-ledger-with-explanation' },
            ],
        });
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment: accepted }, run.updatedAt,
        )).rejects.toThrow('accept-ledger-with-explanation');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);
        expect(database.getWorkspace().payload.ledgerCorrectionProposals).toEqual([]);
    });

    function acknowledgedAttachment(runId, overrides = {}) {
        const attachment = discrepancyAttachment({
            findingRef: { runId },
            discrepancy: {
                ownerSelection: 'accept-ledger-with-explanation',
                explanation: 'Statement omits a documented dividend component.',
            },
            history: [
                { at: '2026-02-02T00:00:00.000Z', by: 'operator', action: 'attached' },
                { at: '2026-02-02T01:00:00.000Z', by: 'operator', action: 'owner-selected', note: 'accept-ledger-with-explanation' },
                { at: '2026-02-02T02:00:00.000Z', by: 'operator', action: 'reconciliation-acknowledged', note: 'ACK-1' },
            ],
            ...overrides,
        });
        attachment.acknowledgedReconciliation = {
            schemaVersion: 1,
            recordId: 'ACK-1',
            status: 'acknowledged',
            path: 'accept-ledger-with-explanation',
            attachmentId: 'EV-1',
            findingRef: attachment.findingRef,
            expectedPaise: 24000,
            actualPaise: 25000,
            deltaPaise: -1000,
            currency: 'INR',
            explanation: 'Statement omits a documented dividend component.',
            acknowledgedBy: 'operator',
            acknowledgedAt: '2026-02-02T02:00:00.000Z',
        };
        return attachment;
    }

    it('records an acknowledged keep-ledger reconciliation durably and idempotently, ledger unchanged', async () => {
        const { database, run } = await discrepancyDatabase();
        const attachment = acknowledgedAttachment(run.run.runId);
        const recorded = await recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment }, run.updatedAt,
        );
        expect(recorded.created).toBe(true);
        expect(recorded.acknowledgedReconciliation).toMatchObject({
            recordId: 'ACK-1', status: 'acknowledged',
            expectedPaise: 24000, actualPaise: 25000, deltaPaise: -1000,
        });
        const payload = database.getWorkspace().payload;
        // Persisted in the workspace payload (backup-threaded via the
        // finding-evidence collection); no transaction, no proposal.
        expect(payload.ledgerFindingEvidence).toHaveLength(1);
        expect(payload.ledgerFindingEvidence[0].acknowledgedReconciliation.recordId).toBe('ACK-1');
        expect(payload.investmentTransactions).toHaveLength(1);
        expect(payload.investmentTransactions[0].cashAmount).toEqual({ amount: 250, currency: 'INR' });
        expect(payload.ledgerCorrectionProposals).toEqual([]);
        // Identical re-record is idempotent; a different record for
        // the acknowledged case is refused, never rewritten.
        const again = await recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment }, recorded.updatedAt,
        );
        expect(again.created).toBe(false);
        expect(again.updatedAt).toBe(recorded.updatedAt);
        const rewritten = acknowledgedAttachment(run.run.runId);
        rewritten.acknowledgedReconciliation = {
            ...rewritten.acknowledgedReconciliation, recordId: 'ACK-2',
        };
        rewritten.history = rewritten.history.map((entry) => (
            entry.action === 'reconciliation-acknowledged' ? { ...entry, note: 'ACK-2' } : entry
        ));
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment: rewritten }, recorded.updatedAt,
        )).rejects.toThrow(/already an acknowledged keep-ledger reconciliation/);
        expect(database.getWorkspace().payload.ledgerFindingEvidence[0]
            .acknowledgedReconciliation.recordId).toBe('ACK-1');
    });

    it('fails closed acknowledging without selection, record, binding or current ledger amount', async () => {
        const { database, run } = await discrepancyDatabase();
        // Bare accept selection, no acknowledged record.
        const bare = discrepancyAttachment({
            findingRef: { runId: run.run.runId },
            discrepancy: {
                ownerSelection: 'accept-ledger-with-explanation',
                explanation: 'Statement omits a documented dividend component.',
            },
            history: [
                { at: '2026-02-02T00:00:00.000Z', by: 'operator', action: 'attached' },
                { at: '2026-02-02T01:00:00.000Z', by: 'operator', action: 'owner-selected', note: 'accept-ledger-with-explanation' },
            ],
        });
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment: bare }, run.updatedAt,
        )).rejects.toThrow(/selection alone is not an acknowledged state/);
        // Correct-ledger selection cannot be acknowledged keep-ledger.
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1',
            { acknowledgedBy: 'operator', attachment: discrepancyAttachment({ findingRef: { runId: run.run.runId } }) },
            run.updatedAt,
        )).rejects.toThrow(/correct-ledger-to-statement/);
        // Wrong actor.
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1',
            { acknowledgedBy: 'someone-else', attachment: acknowledgedAttachment(run.run.runId) },
            run.updatedAt,
        )).rejects.toThrow(/must be the operator who recorded the owner selection/);
        // Operator-asserted expected amount: no run binding.
        const unbound = acknowledgedAttachment(undefined);
        delete unbound.findingRef.runId;
        unbound.acknowledgedReconciliation = {
            ...unbound.acknowledgedReconciliation, findingRef: unbound.findingRef,
        };
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment: unbound }, run.updatedAt,
        )).rejects.toThrow(/not bound to statement evidence/);
        // Ledger moved since the discrepancy: actualPaise diverged.
        const diverged = acknowledgedAttachment(run.run.runId);
        diverged.discrepancy = { ...diverged.discrepancy, actualPaise: 26000 };
        diverged.acknowledgedReconciliation = {
            ...diverged.acknowledgedReconciliation, actualPaise: 26000, deltaPaise: -2000,
        };
        await expect(recordAcknowledgedKeepLedgerReconciliation(
            database, 'EV-1', { acknowledgedBy: 'operator', attachment: diverged }, run.updatedAt,
        )).rejects.toThrow(/does not match the current ledger amount|no longer evidences/);
        const payload = database.getWorkspace().payload;
        expect(payload.ledgerFindingEvidence ?? []).toEqual([]);
        expect(payload.investmentTransactions).toHaveLength(1);
    });

    it('refuses an operator-asserted expected amount without statement-evidence binding', async () => {
        const { database, run } = await discrepancyDatabase();
        // No runId: expectedPaise is merely operator-typed.
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1',
            { createdBy: 'operator', attachment: discrepancyAttachment() },
            run.updatedAt,
        )).rejects.toThrow('not bound to statement evidence');
        // Run bound but statement amount diverged from expectedPaise.
        const diverged = discrepancyAttachment({
            findingRef: { runId: run.run.runId },
            discrepancy: { expectedPaise: 23000 },
        });
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment: diverged }, run.updatedAt,
        )).rejects.toThrow(/no longer evidences|does not evidence/);
        // Wrong statement id for the run.
        const wrongStatement = discrepancyAttachment({
            findingRef: { runId: run.run.runId, statementId: 'statement-other' },
        });
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment: wrongStatement }, run.updatedAt,
        )).rejects.toThrow('does not match its reconciliation run statement');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);
        expect(database.getWorkspace().payload.ledgerCorrectionProposals).toEqual([]);
    });

    it('refuses a trade unit-price discrepancy instead of inventing cost basis', async () => {
        const { database } = await createDatabase();
        const payload = seedPayload();
        payload.investmentTransactions = [{
            id: 'tx-buy', accountId: 'account-1', instrumentId: 'instrument-1',
            type: 'Purchase', date: '2026-01-06T00:00:00.000Z',
            recordedAt: '2026-01-06T00:00:00.000Z', quantity: 1,
            unitPrice: { amount: 90, currency: 'INR' },
            cashAmount: { amount: -90, currency: 'INR' },
            externalReference: 'REF-2',
        }];
        payload.investmentStatementEvidence = [{
            id: 'statement-1', kind: 'transactions', accountId: 'account-1',
            currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAt: '2026-02-01T00:00:00.000Z',
            sourceName: 'Synthetic broker statement',
            rows: [{
                sourceRowId: 'row-buy', effectiveAt: '2026-01-06T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Purchase', quantity: 1,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -100, currency: 'INR' },
                externalReference: 'REF-2',
            }],
        }];
        const saved = database.saveWorkspace(payload, null);
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
        );
        const attachment = discrepancyAttachment({
            findingRef: { runId: run.run.runId, sourceRowId: 'row-buy', transactionId: 'tx-buy' },
            discrepancy: { expectedPaise: -10000, actualPaise: -9000 },
        });
        await expect(generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment }, run.updatedAt,
        )).rejects.toThrow('unit-price discrepancy cannot be corrected');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);
    });

    it('refuses a second apply for the same discrepancy instead of double-correcting', async () => {
        const { database, run } = await discrepancyDatabase();
        // Two evidence attachments for the same discrepancy each
        // generate their own proposal while the net ledger amount
        // still matches actualPaise.
        const first = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1',
            { createdBy: 'operator', attachment: discrepancyAttachment({ findingRef: { runId: run.run.runId } }) },
            run.updatedAt,
        );
        const secondAttachment = discrepancyAttachment({
            attachmentId: 'EV-2',
            findingRef: { runId: run.run.runId },
            evidence: {
                sourceName: 'Synthetic broker statement',
                documentLabel: 'January statement (duplicate copy)',
                capturedAt: '2026-02-02T00:00:00.000Z',
                recordedBy: 'operator',
            },
        });
        const second = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-2', { createdBy: 'operator', attachment: secondAttachment },
            first.updatedAt,
        );
        expect(second.proposal.proposalId).not.toBe(first.proposal.proposalId);
        let approved = await transitionCorrectionProposal(
            database, first.proposal.proposalId, 'approve', { by: 'reviewer' }, second.updatedAt,
        );
        approved = await transitionCorrectionProposal(
            database, second.proposal.proposalId, 'approve', { by: 'reviewer' }, approved.updatedAt,
        );
        const applied = await applyCorrectionProposal(
            database, first.proposal.proposalId, { appliedBy: 'reviewer' }, approved.updatedAt,
        );
        // Net basis + corrections is now the statement amount, not
        // the discrepancy actualPaise: the second apply is refused.
        await expect(applyCorrectionProposal(
            database, second.proposal.proposalId, { appliedBy: 'reviewer' }, applied.updatedAt,
        )).rejects.toThrow('double-correct');
        const payload = database.getWorkspace().payload;
        expect(payload.investmentTransactions).toHaveLength(2);
        const { proposals } = await listCorrectionProposals(database);
        expect(proposals.find((item) => item.proposalId === second.proposal.proposalId).status)
            .toBe('approved');
    });

    it('refuses apply when the owner selection was withdrawn after generation', async () => {
        const { database, run } = await discrepancyDatabase();
        const generated = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1',
            { createdBy: 'operator', attachment: discrepancyAttachment({ findingRef: { runId: run.run.runId } }) },
            run.updatedAt,
        );
        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, generated.updatedAt,
        );
        // The owner withdraws the selection in the finding evidence
        // before apply; apply must consult the stored evidence.
        const payload = JSON.parse(JSON.stringify(database.getWorkspace().payload));
        const attachment = payload.ledgerFindingEvidence[0];
        attachment.discrepancy = {
            expectedPaise: 24000, actualPaise: 25000, currency: 'INR', ownerSelection: null,
        };
        attachment.history.push({
            at: '2026-02-03T00:00:00.000Z', by: 'operator', action: 'selection-withdrawn',
        });
        const saved = database.saveWorkspace(payload, approved.updatedAt);
        await expect(applyCorrectionProposal(
            database, generated.proposal.proposalId, { appliedBy: 'reviewer' }, saved.updatedAt,
        )).rejects.toThrow('no longer correct-ledger-to-statement');
        expect(database.getWorkspace().payload.investmentTransactions).toHaveLength(1);
        const { proposals } = await listCorrectionProposals(database);
        expect(proposals[0].status).toBe('approved');
    });

    it('generates and applies Deposit and Withdrawal corrections with instrumentId empty', async () => {
        for (const { type, basisAmount, statementAmount } of [
            { type: 'Deposit', basisAmount: 500, statementAmount: 450 },
            { type: 'Withdrawal', basisAmount: -200, statementAmount: -180 },
        ]) {
            const { database } = await createDatabase();
            const payload = seedPayload();
            payload.investmentTransactions = [{
                id: 'tx-cash', accountId: 'account-1', instrumentId: '',
                type, date: '2026-01-10T00:00:00.000Z',
                recordedAt: '2026-01-10T00:00:00.000Z',
                cashAmount: { amount: basisAmount, currency: 'INR' },
                externalReference: 'CASH-1',
            }];
            payload.investmentStatementEvidence = [{
                id: 'statement-1', kind: 'transactions', accountId: 'account-1',
                currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
                periodEnd: '2026-01-31T00:00:00.000Z',
                statementAsOf: '2026-01-31T00:00:00.000Z',
                recordedAt: '2026-02-01T00:00:00.000Z',
                sourceName: 'Synthetic broker statement',
                rows: [{
                    sourceRowId: 'row-cash', effectiveAt: '2026-01-10T00:00:00.000Z',
                    instrumentId: '', type,
                    cashAmount: { amount: statementAmount, currency: 'INR' },
                    externalReference: 'CASH-1',
                }],
            }];
            const saved = database.saveWorkspace(payload, null);
            const run = await runStatementReconciliation(
                database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
            );
            expect(run.run.rows[0]).toMatchObject({
                status: 'mismatch', transactionId: 'tx-cash',
                expectedPaise: statementAmount * 100, actualPaise: basisAmount * 100,
            });
            const attachment = discrepancyAttachment({
                findingRef: { runId: run.run.runId, sourceRowId: 'row-cash', transactionId: 'tx-cash' },
                discrepancy: {
                    expectedPaise: statementAmount * 100, actualPaise: basisAmount * 100,
                },
            });
            const generated = await generateAmountDiscrepancyCorrectionProposal(
                database, 'EV-1', { createdBy: 'operator', attachment }, run.updatedAt,
            );
            expect(generated.proposal.candidate).toMatchObject({
                type, instrumentId: '',
                cashAmountPaise: (statementAmount - basisAmount) * 100,
                correctionOfTransactionId: 'tx-cash',
            });
            const approved = await transitionCorrectionProposal(
                database, generated.proposal.proposalId, 'approve',
                { by: 'reviewer' }, generated.updatedAt,
            );
            const applied = await applyCorrectionProposal(
                database, generated.proposal.proposalId,
                { appliedBy: 'reviewer' }, approved.updatedAt,
            );
            const correction = database.getWorkspace().payload.investmentTransactions
                .find((item) => item.id === applied.appliedTransactionId);
            expect(correction).toMatchObject({
                type, instrumentId: '',
                cashAmount: { amount: statementAmount - basisAmount, currency: 'INR' },
                correctionOfTransactionId: 'tx-cash',
            });
        }
    });

    it('allows an excess-purchase correction with earlier lots, folded into the basis lot', async () => {
        const { database } = await createDatabase();
        const payload = seedPayload();
        payload.investmentTransactions = [
            {
                id: 'tx-earlier', accountId: 'account-1', instrumentId: 'instrument-1',
                type: 'Purchase', date: '2026-01-02T00:00:00.000Z',
                recordedAt: '2026-01-02T00:00:00.000Z', quantity: 5,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -500, currency: 'INR' },
                externalReference: 'REF-0',
            },
            {
                id: 'tx-buy', accountId: 'account-1', instrumentId: 'instrument-1',
                type: 'Purchase', date: '2026-01-06T00:00:00.000Z',
                recordedAt: '2026-01-06T00:00:00.000Z', quantity: 2,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -200, currency: 'INR' },
                externalReference: 'REF-2',
            },
        ];
        payload.investmentStatementEvidence = [{
            id: 'statement-1', kind: 'transactions', accountId: 'account-1',
            currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-01-31T00:00:00.000Z',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAt: '2026-02-01T00:00:00.000Z',
            sourceName: 'Synthetic broker statement',
            rows: [{
                sourceRowId: 'row-buy', effectiveAt: '2026-01-06T00:00:00.000Z',
                instrumentId: 'instrument-1', type: 'Purchase', quantity: 1,
                unitPrice: { amount: 100, currency: 'INR' },
                cashAmount: { amount: -100, currency: 'INR' },
                externalReference: 'REF-2',
            }],
        }];
        const saved = database.saveWorkspace(payload, null);
        const run = await runStatementReconciliation(
            database, { statementId: 'statement-1', checkedBy: 'operator' }, saved.updatedAt,
        );
        const attachment = discrepancyAttachment({
            findingRef: { runId: run.run.runId, sourceRowId: 'row-buy', transactionId: 'tx-buy' },
            discrepancy: { expectedPaise: -10000, actualPaise: -20000 },
        });
        const generated = await generateAmountDiscrepancyCorrectionProposal(
            database, 'EV-1', { createdBy: 'operator', attachment }, run.updatedAt,
        );
        expect(generated.proposal.candidate).toMatchObject({
            type: 'Sale', quantity: 1, unitPricePaise: 10000, cashAmountPaise: 10000,
            correctionOfTransactionId: 'tx-buy',
        });
        const approved = await transitionCorrectionProposal(
            database, generated.proposal.proposalId, 'approve',
            { by: 'reviewer' }, generated.updatedAt,
        );
        const applied = await applyCorrectionProposal(
            database, generated.proposal.proposalId,
            { appliedBy: 'reviewer' }, approved.updatedAt,
        );
        const transactions = database.getWorkspace().payload.investmentTransactions;
        expect(transactions).toHaveLength(3);
        expect(transactions.find((item) => item.id === 'tx-earlier'))
            .toMatchObject({ quantity: 5, cashAmount: { amount: -500, currency: 'INR' } });
        // Folding: the correction shrinks the basis lot to quantity 1
        // instead of booking a disposal against the earlier lot.
        const models = await import('../../packages/models/dist/index.js');
        const analytics = await import('../../packages/analytics/dist/index.js');
        const { Identifier } = await import('../../packages/core/dist/index.js');
        const ledgerTransactions = transactions.map((item) => new models.InvestmentTransaction({
            id: Identifier.create(item.id),
            accountId: item.accountId,
            instrumentId: item.instrumentId,
            type: item.type,
            cashAmount: new models.Money(item.cashAmount.amount, item.cashAmount.currency),
            date: new Date(item.date),
            recordedAt: new Date(item.recordedAt),
            quantity: item.quantity,
            unitPrice: new models.Money(item.unitPrice.amount, item.unitPrice.currency),
            externalReference: item.externalReference,
            ...(item.provenance === undefined ? {} : { provenance: item.provenance }),
            ...(item.correctionOfTransactionId === undefined
                ? {} : { correctionOfTransactionId: item.correctionOfTransactionId }),
        }));
        // recordedAtCutoff must be wall-clock now: the correction's
        // recordedAt is stamped at apply time, so a hardcoded cutoff
        // becomes a calendar time bomb once real time passes it.
        const folded = analytics.resolveTradeCorrections(
            ledgerTransactions, new Date('2026-12-31T00:00:00.000Z'),
            new Date(),
        );
        expect(folded.byBasisId.get('tx-buy')?.correctedQuantity).toBe(1);
        expect(folded.correctionTransactionIds.has(applied.appliedTransactionId)).toBe(true);
        expect(folded.byBasisId.has('tx-earlier')).toBe(false);
    });
});
