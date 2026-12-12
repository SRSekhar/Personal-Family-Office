import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceConflictError, WorkspaceDatabase, WorkspaceValidationError } from './workspace-database.mjs';
import {
    LedgerNotFoundError,
    appendReconciliationHistoryEntry,
    commitPendingReviewItems,
    createCorporateAction,
    createLedgerTemplate,
    createPendingReviewItem,
    getCorporateActions,
    getLedgerCollections,
    transitionCorporateAction,
    transitionPendingReviewItem,
    updateLedgerTemplate,
} from './ledger-persistence.mjs';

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
