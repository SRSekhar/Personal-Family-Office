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

function corporateAction(overrides = {}) {
    return {
        id: 'ca-1', eventId: 'event-ca-1', instrumentId: 'inst-1', type: 'split',
        effectiveAt: '2026-01-10T00:00:00.000Z', availableAt: '2026-01-09T00:00:00.000Z',
        recordedAt: '2026-01-09T00:00:00.000Z', sourceKind: 'user-supplied',
        sourceEvidenceId: 'scaffolding-fixture-split', factor: 2,
        validationStatus: 'valid', evidenceKind: 'caller-assumption',
        history: [
            { action: 'created', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
            { action: 'confirmed', at: '2026-01-09T00:00:00.000Z', by: 'scaffolding-fixture' },
        ],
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

function v16Backup(overrides = {}) {
    return {
        ...v15Backup({ schemaVersion: 16 }),
        investmentCorporateActions: [],
        accountLinks: [],
        ledgerCorrectionProposals: [],
        ledgerReconciliationFindings: [],
        investmentLedgerImportOutcomes: [],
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

// Mission 9 v16 scaffolding (S1): the five new collections are validated
// for array-ness only here. Per-record validators land with the owning
// workstream's first PR (C1 corporate actions, D1 links, E the three ledger
// collections), each as an additive wiring reviewed by G.
describe('validateBackupPayload schema v16 Mission 9 collections', () => {
    it('accepts a v16 backup with the five collections as arrays', () => {
        const validated = validateBackupPayload(v16Backup(), 'INR');
        expect(validated.investmentCorporateActions).toEqual([]);
        expect(validated.accountLinks).toEqual([]);
        expect(validated.ledgerCorrectionProposals).toEqual([]);
        expect(validated.ledgerReconciliationFindings).toEqual([]);
        expect(validated.investmentLedgerImportOutcomes).toEqual([]);
        expect(validated.includesInvestmentCorporateActions).toBe(true);
        expect(validated.includesAccountLinks).toBe(true);
        expect(validated.includesLedgerCorrectionProposals).toBe(true);
        expect(validated.includesLedgerReconciliationFindings).toBe(true);
        expect(validated.includesInvestmentLedgerImportOutcomes).toBe(true);
    });

    it('accepts a v16 backup with records in the five collections', () => {
        const validated = validateBackupPayload(v16Backup({
            investmentCorporateActions: [corporateAction()],
            accountLinks: [{ id: 'link-1' }],
            ledgerCorrectionProposals: [{ id: 'proposal-1' }],
            ledgerReconciliationFindings: [{ id: 'finding-1' }],
            investmentLedgerImportOutcomes: [{ id: 'outcome-1' }],
        }), 'INR');
        expect(validated.investmentCorporateActions).toHaveLength(1);
        expect(validated.accountLinks).toHaveLength(1);
        expect(validated.ledgerCorrectionProposals).toHaveLength(1);
        expect(validated.ledgerReconciliationFindings).toHaveLength(1);
        expect(validated.investmentLedgerImportOutcomes).toHaveLength(1);
    });

    it('refuses a v16 backup missing any of the five collections', () => {
        for (const key of ['investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes']) {
            const missing = Object.fromEntries(Object.entries(v16Backup()).filter(([entryKey]) => entryKey !== key));
            expect(() => validateBackupPayload(missing, 'INR')).toThrow('Unsupported backup format.');
        }
    });

    it('refuses a v16 backup whose collections are documents instead of arrays', () => {
        const documented = v16Backup({
            investmentCorporateActions: { schemaVersion: 1, actions: [] },
        });
        expect(() => validateBackupPayload(documented, 'INR')).toThrow('Unsupported backup format.');
    });

    it('accepts a v15 backup without the five collections', () => {
        const validated = validateBackupPayload(v15Backup(), 'INR');
        expect(validated.includesInvestmentCorporateActions).toBeUndefined();
        expect(validated.includesAccountLinks).toBeUndefined();
        expect(validated.includesLedgerCorrectionProposals).toBeUndefined();
        expect(validated.includesLedgerReconciliationFindings).toBeUndefined();
        expect(validated.includesInvestmentLedgerImportOutcomes).toBeUndefined();
    });

    it('keeps the v15 ledger collections validated in a v16 backup', () => {
        const validated = validateBackupPayload(v16Backup(), 'INR');
        expect(validated.ledgerImportTemplates).toHaveLength(1);
        expect(validated.ledgerPendingReviewQueue).toHaveLength(1);
        expect(validated.ledgerReconciliationHistory).toHaveLength(1);
    });
});

describe('summarizeValidatedBackup schema v16 Mission 9 collections', () => {
    it('reports the five collection counts', () => {
        const validated = validateBackupPayload(v16Backup({
            investmentCorporateActions: [corporateAction()],
            accountLinks: [{ id: 'link-1' }, { id: 'link-2' }],
        }), 'INR');
        const summary = summarizeValidatedBackup(validated);
        expect(summary.investmentCorporateActionCount).toBe(1);
        expect(summary.accountLinkCount).toBe(2);
        expect(summary.ledgerCorrectionProposalCount).toBe(0);
        expect(summary.ledgerReconciliationFindingCount).toBe(0);
        expect(summary.investmentLedgerImportOutcomeCount).toBe(0);
    });

    it('omits the counts for a v15 backup', () => {
        const summary = summarizeValidatedBackup(validateBackupPayload(v15Backup(), 'INR'));
        expect(summary.investmentCorporateActionCount).toBeUndefined();
        expect(summary.accountLinkCount).toBeUndefined();
        expect(summary.ledgerCorrectionProposalCount).toBeUndefined();
        expect(summary.ledgerReconciliationFindingCount).toBeUndefined();
        expect(summary.investmentLedgerImportOutcomeCount).toBeUndefined();
    });
});
