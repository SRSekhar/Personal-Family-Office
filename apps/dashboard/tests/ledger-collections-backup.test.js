import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { summarizeValidatedBackup, validateBackupPayload } from '../backup.js';

const validRecords = [
    { name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 1250 },
];

function template(overrides = {}) {
    return {
        templateId: 'template-1', name: 'Broker statement',
        providerId: 'broker', providerName: 'Broker',
        mapping: {
            accountId: 'acct-1', currency: 'INR', dateFormat: 'yyyy-mm-dd',
            dateColumn: 'Trade Date', instrumentColumn: 'Symbol', externalReferenceColumn: 'Reference',
            typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
            amountColumn: 'Amount', quantityColumn: 'Qty', unitPriceColumn: 'Price',
        },
        createdAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-11-10T00:00:00.000Z',
        createdBy: 'Operator',
        ...overrides,
    };
}

function queueItem(overrides = {}) {
    return {
        itemId: 'item-1', sourceName: 'Broker statement', templateId: 'template-1',
        status: 'pending', createdAt: '2026-11-10T00:00:00.000Z', createdBy: 'Operator',
        candidate: {
            id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
            cashAmountPaise: -1050000, unitPricePaise: 210000, currency: 'INR',
            quantity: 5, date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
            externalReference: 'REF-1',
        },
        history: [{ action: 'created', at: '2026-11-10T00:00:00.000Z', by: 'Operator' }],
        ...overrides,
    };
}

function historyEntry(overrides = {}) {
    return {
        entryId: 'recon-1', reportKind: 'statement-comparison',
        asOf: '2026-11-30T00:00:00.000Z', generatedAt: '2026-12-01T00:00:00.000Z',
        sourceName: 'Broker statement', status: 'reconciled', transactionCount: 1,
        mismatchCount: 0, unmatchedCount: 0, ambiguousCount: 0, findingCount: 0,
        reportDigest: createHash('sha256').update('report\n').digest('hex'),
        ...overrides,
    };
}

function v15Backup(overrides = {}) {
    return {
        schemaVersion: 15, currency: 'INR', records: validRecords,
        goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
        investmentAccounts: [], investmentInstruments: [], investmentTransactions: [],
        investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [],
        investmentCashTransfers: [], investmentCashStatements: [],
        investmentAllocationPolicies: [], investmentConcentrationPolicies: [],
        investmentExposureClassifications: [], investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
        investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [],
        familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
        ledgerImportTemplates: [template()],
        ledgerPendingReviewQueue: [queueItem()],
        ledgerReconciliationHistory: [historyEntry()],
        ...overrides,
    };
}

describe('validateBackupPayload schema v15 ledger collections', () => {
    it('accepts a v15 backup with the three collections as arrays', () => {
        const validated = validateBackupPayload(v15Backup(), 'INR');
        expect(validated.ledgerImportTemplates).toHaveLength(1);
        expect(validated.ledgerPendingReviewQueue).toHaveLength(1);
        expect(validated.ledgerReconciliationHistory).toHaveLength(1);
        expect(validated.includesLedgerImportTemplates).toBe(true);
        expect(validated.includesLedgerPendingReviewQueue).toBe(true);
        expect(validated.includesLedgerReconciliationHistory).toBe(true);
    });

    it('accepts a v15 backup with the three collections empty', () => {
        const validated = validateBackupPayload(v15Backup({
            ledgerImportTemplates: [],
            ledgerPendingReviewQueue: [],
            ledgerReconciliationHistory: [],
        }), 'INR');
        expect(validated.ledgerImportTemplates).toEqual([]);
        expect(validated.includesLedgerImportTemplates).toBe(true);
    });

    it('refuses a v15 backup missing any of the three collections', () => {
        const missing = v15Backup();
        delete missing.ledgerPendingReviewQueue;
        expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format.');
    });

    it('refuses a v15 backup whose collections are documents instead of arrays', () => {
        const documented = v15Backup({
            ledgerImportTemplates: {
                schemaVersion: 1, sourceName: 'local dashboard', createdAt: '2026-11-10T00:00:00.000Z',
                templateCount: 1, templates: [template()],
            },
        });
        expect(() => validateBackupPayload(documented, 'INR')).toThrow('Unsupported backup format.');
    });

    it('accepts a v14 backup without the three collections', () => {
        const v14 = v15Backup({ schemaVersion: 14 });
        delete v14.ledgerImportTemplates;
        delete v14.ledgerPendingReviewQueue;
        delete v14.ledgerReconciliationHistory;
        const validated = validateBackupPayload(v14, 'INR');
        expect(validated.includesLedgerImportTemplates).toBeUndefined();
        expect(validated.includesLedgerPendingReviewQueue).toBeUndefined();
        expect(validated.includesLedgerReconciliationHistory).toBeUndefined();
    });

    it('refuses a v15 backup with a duplicate template id', () => {
        const duplicated = v15Backup({
            ledgerImportTemplates: [template(), template()],
        });
        expect(() => validateBackupPayload(duplicated, 'INR')).toThrow(
            'Ledger import template IDs must be unique.',
        );
    });

    it('refuses a v15 backup whose queue candidate cash does not reconcile', () => {
        const broken = v15Backup({
            ledgerPendingReviewQueue: [queueItem({
                candidate: {
                    id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
                    cashAmountPaise: -999999, unitPricePaise: 210000, currency: 'INR',
                    quantity: 5, date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
                },
            })],
        });
        expect(() => validateBackupPayload(broken, 'INR')).toThrow(
            'cashAmountPaise must equal quantity multiplied by unitPricePaise exactly in paise.',
        );
    });

    it('refuses a v15 backup whose history entry digest is not a SHA-256 hash', () => {
        const broken = v15Backup({
            ledgerReconciliationHistory: [historyEntry({ reportDigest: 'not-a-hash' })],
        });
        expect(() => validateBackupPayload(broken, 'INR')).toThrow(
            'reportDigest must be a lowercase 64-hex SHA-256 hash.',
        );
    });
});

describe('summarizeValidatedBackup schema v15 ledger collections', () => {
    it('reports the three collection counts', () => {
        const validated = validateBackupPayload(v15Backup(), 'INR');
        const summary = summarizeValidatedBackup(validated);
        expect(summary.ledgerImportTemplateCount).toBe(1);
        expect(summary.ledgerPendingReviewItemCount).toBe(1);
        expect(summary.ledgerReconciliationHistoryEntryCount).toBe(1);
    });

    it('omits the counts for a v14 backup', () => {
        const v14 = v15Backup({ schemaVersion: 14 });
        delete v14.ledgerImportTemplates;
        delete v14.ledgerPendingReviewQueue;
        delete v14.ledgerReconciliationHistory;
        const summary = summarizeValidatedBackup(validateBackupPayload(v14, 'INR'));
        expect(summary.ledgerImportTemplateCount).toBeUndefined();
        expect(summary.ledgerPendingReviewItemCount).toBeUndefined();
        expect(summary.ledgerReconciliationHistoryEntryCount).toBeUndefined();
    });
});
