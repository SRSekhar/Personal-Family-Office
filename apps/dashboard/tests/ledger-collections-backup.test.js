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

// Mission 9, workstream D: a valid account link (S3 shape) and the
// family/ledger accounts its references point at.
function link(overrides = {}) {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        familyAccountId: 'fam-1',
        investmentAccountId: 'led-1',
        linkedAt: '2026-12-06T11:30:00.000Z',
        linkedBy: 'Sekhar',
        status: 'linked',
        history: [{ at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' }],
        ...overrides,
    };
}

const LINK_ACCOUNTS = {
    familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
    familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
    familyAccounts: [{
        id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
        type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual',
        fractionalSharesAllowed: false,
    }],
    investmentAccounts: [
        { id: 'led-1', name: 'Brokerage', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
        { id: 'led-2', name: 'Brokerage B', institution: 'Broker', type: 'Brokerage', currency: 'INR' },
    ],
};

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

// Mission 9 v16 collections (S1): all five are validated per record by
// validateBackupPayload — corporate actions (C1), account links with
// references (D1), and the three ledger collections through the
// ledger-workspace-collections adapters.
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
            ...LINK_ACCOUNTS,
            investmentCorporateActions: [corporateAction()],
            accountLinks: [link()],
            ledgerCorrectionProposals: [{
                schemaVersion: 1, sourceName: 'PFO correction proposals',
                createdAt: '2026-12-12T00:00:00.000Z', proposalCount: 0, proposedCount: 0,
                approvedCount: 0, appliedCount: 0, rejectedCount: 0, withdrawnCount: 0,
                proposals: []
            }],
            ledgerReconciliationFindings: [{
                schemaVersion: 1, sourceName: 'PFO reconciliation findings',
                createdAt: '2026-12-12T00:00:00.000Z', totalChecks: 0, reconciledChecks: 0,
                checksWithFindings: 0, totalFindings: 0, totalMismatches: 0,
                totalUnmatched: 0, totalAmbiguous: 0, entries: []
            }],
            investmentLedgerImportOutcomes: [{
                schemaVersion: 1, format: 'json', sourceName: 'broker-statement.json',
                parsedAt: '2026-12-12T00:00:00.000Z', committedAt: '2026-12-12T00:01:00.000Z',
                candidateCount: 0, rows: [], committedCount: 0, committedWithReviewCount: 0,
                skippedInvalidCount: 0, skippedDuplicateCount: 0, skippedSuspectedCount: 0,
                alreadyCommittedCount: 0, sessionChecksum: 'a1b2c3d4'
            }],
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
            ...LINK_ACCOUNTS,
            investmentCorporateActions: [corporateAction()],
            accountLinks: [link(), link({ id: '22222222-2222-4222-8222-222222222222', investmentAccountId: 'led-2' })],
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

// Mission 9, workstream D (D1): the backup validator now validates
// account links per record, with references against the family
// registry and investment ledger in the same backup — so a backup
// carrying a malformed, dangling or duplicate link is rejected
// rather than restored.
describe('validateBackupPayload schema v16 account links', () => {
    it('accepts a valid link and preserves it through validation', () => {
        const validated = validateBackupPayload(v16Backup({
            ...LINK_ACCOUNTS,
            accountLinks: [link()],
        }), 'INR');
        expect(validated.accountLinks).toEqual([link()]);
        expect(validated.includesAccountLinks).toBe(true);
    });

    it('accepts an unlinked (tombstoned) link', () => {
        const tombstone = link({
            status: 'unlinked',
            history: [
                { at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' },
                { at: '2026-12-06T12:00:00.000Z', by: 'Sekhar', action: 'unlinked' },
            ],
        });
        const validated = validateBackupPayload(v16Backup({
            ...LINK_ACCOUNTS,
            accountLinks: [tombstone],
        }), 'INR');
        expect(validated.accountLinks).toEqual([tombstone]);
    });

    it('refuses a link record that is not a valid link', () => {
        const malformed = v16Backup({ ...LINK_ACCOUNTS, accountLinks: [{ id: 'link-1' }] });
        expect(() => validateBackupPayload(malformed, 'INR')).toThrow(/Account link/);
    });

    it('refuses a link to an unknown ledger account', () => {
        const dangling = v16Backup({
            ...LINK_ACCOUNTS,
            accountLinks: [link({ investmentAccountId: 'no-such-ledger' })],
        });
        expect(() => validateBackupPayload(dangling, 'INR')).toThrow(/unknown ledger account/);
    });

    it('refuses a link to an unknown family account', () => {
        const dangling = v16Backup({
            ...LINK_ACCOUNTS,
            accountLinks: [link({ familyAccountId: 'no-such-family' })],
        });
        expect(() => validateBackupPayload(dangling, 'INR')).toThrow(/unknown family account/);
    });

    it('refuses two linked records for one ledger account', () => {
        const duplicate = v16Backup({
            ...LINK_ACCOUNTS,
            familyAccounts: [
                ...LINK_ACCOUNTS.familyAccounts,
                { id: 'fam-2', name: 'Second brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false },
            ],
            accountLinks: [
                link(),
                link({ id: '22222222-2222-4222-8222-222222222222', familyAccountId: 'fam-2' }),
            ],
        });
        expect(() => validateBackupPayload(duplicate, 'INR')).toThrow(/already linked to a family account/);
    });

    it('refuses a second record for a pair whose first record is tombstoned', () => {
        const tombstone = link({
            status: 'unlinked',
            history: [
                { at: '2026-12-06T11:30:00.000Z', by: 'Sekhar', action: 'linked' },
                { at: '2026-12-06T12:00:00.000Z', by: 'Sekhar', action: 'unlinked' },
            ],
        });
        const second = link({ id: '22222222-2222-4222-8222-222222222222' });
        const duplicated = v16Backup({ ...LINK_ACCOUNTS, accountLinks: [tombstone, second] });
        expect(() => validateBackupPayload(duplicated, 'INR')).toThrow(/already have a link record/);
    });
});

describe('validateBackupPayload import sessions (optional v16 collection)', () => {
    function importSession(overrides = {}) {
        const base = {
            "schemaVersion": 1,
            "sessionId": "session-1",
            "format": "json",
            "sourceName": "synthetic-broker-export.json",
            "createdAt": "2026-12-01T01:01:00.000Z",
            "updatedAt": "2026-12-01T01:01:00.000Z",
            "status": "previewed",
            "sourceRowCount": 1,
            "sessionChecksum": "19a5b5d5",
            "preview": {
                "format": "json",
                "sourceName": "synthetic-broker-export.json",
                "parsedAt": "2026-12-01T01:00:00.000Z",
                "candidateCount": 1,
                "validCount": 1,
                "errorCount": 0,
                "candidates": [
                    {
                        "id": "tx-1",
                        "accountId": "account-1",
                        "instrumentId": "instrument-1",
                        "type": "Purchase",
                        "date": "2026-01-05T00:00:00.000Z",
                        "recordedAt": "2026-01-05T00:00:00.000Z",
                        "quantity": 2,
                        "unitPricePaise": 10000,
                        "cashAmountPaise": -20000,
                        "currency": "INR"
                    }
                ],
                "errors": [],
                "duplicateGroups": [],
                "duplicateGroupCount": 0,
                "duplicateCandidateCount": 0,
                "previewChecksum": "65b7ad48"
            },
            "mappingErrors": [],
            "rows": [
                {
                    "index": 0,
                    "previewIndex": 0,
                    "state": "valid",
                    "reason": "Row is valid and eligible to commit.",
                    "transactionId": "tx-1",
                    "fingerprint": "[\"account-1\",\"instrument-1\",\"Purchase\",\"2026-01-05T00:00:00.000Z\",\"INR\",-200,2,100,null]"
                }
            ],
            "outcomeReports": [],
            "counts": {
                "totalRows": 1,
                "validCount": 1,
                "invalidCount": 0,
                "duplicateCount": 0,
                "suspectedCount": 0,
                "committedCount": 0,
                "committedWithReviewCount": 0,
                "alreadyCommittedCount": 0,
                "skippedInvalidCount": 0,
                "skippedDuplicateCount": 0,
                "skippedSuspectedCount": 0,
                "skippedNotApprovedCount": 0,
                "remainingEligibleCount": 1
            }
        };
        return { ...base, ...overrides };
    }

    it('round-trips sessions and reports the count', () => {
        const validated = validateBackupPayload(v16Backup({
            investmentLedgerImportSessions: [importSession()],
        }), 'INR');
        expect(validated.includesInvestmentLedgerImportSessions).toBe(true);
        expect(validated.investmentLedgerImportSessions).toHaveLength(1);
        expect(validated.investmentLedgerImportSessions[0].sessionId).toBe('session-1');
        const summary = summarizeValidatedBackup(validated);
        expect(summary.includesInvestmentLedgerImportSessions).toBe(true);
        expect(summary.investmentLedgerImportSessionCount).toBe(1);
    });

    it('keeps older v16 backups without sessions valid and unflagged', () => {
        const validated = validateBackupPayload(v16Backup(), 'INR');
        expect(validated.includesInvestmentLedgerImportSessions).toBeUndefined();
        expect(validated.investmentLedgerImportSessions).toBeUndefined();
        const summary = summarizeValidatedBackup(validated);
        expect(summary.investmentLedgerImportSessionCount).toBeUndefined();
    });

    it('refuses malformed sessions instead of dropping them', () => {
        expect(() => validateBackupPayload(v16Backup({
            investmentLedgerImportSessions: [importSession({ status: 'completed' })],
        }), 'INR')).toThrow();
        expect(() => validateBackupPayload(v16Backup({
            investmentLedgerImportSessions: [importSession(), importSession()],
        }), 'INR')).toThrow();
        expect(() => validateBackupPayload(v16Backup({
            investmentLedgerImportSessions: 'not-an-array',
        }), 'INR')).toThrow();
    });
});

describe('validateBackupPayload reconciliation runs (optional v16 collection)', () => {
    function reconciliationRun(overrides = {}) {
        return {
            schemaVersion: 1,
            runId: 'recon-run-1',
            statementId: 'statement-1',
            kind: 'transactions',
            accountId: 'account-1',
            currency: 'INR',
            sourceName: 'Synthetic broker statement',
            statementAsOf: '2026-01-31T00:00:00.000Z',
            recordedAtCutoff: '2026-02-01T00:00:00.000Z',
            generatedAt: '2026-02-01T01:00:00.000Z',
            checkedBy: 'operator',
            status: 'reconciled',
            counts: {
                matched: 1, unmatchedStatement: 0, unmatchedLedger: 0,
                mismatched: 0, ambiguous: 0, duplicates: 0,
            },
            rows: [{
                sourceRowId: 'row-1', transactionId: 'tx-1', status: 'matched',
                expectedPaise: -20000, actualPaise: -20000,
            }],
            reportDigest: 'b'.repeat(64),
            ...overrides,
        };
    }

    it('round-trips runs and reports the count', () => {
        const validated = validateBackupPayload(v16Backup({
            ledgerReconciliationRuns: [reconciliationRun()],
        }), 'INR');
        expect(validated.includesLedgerReconciliationRuns).toBe(true);
        expect(validated.ledgerReconciliationRuns).toHaveLength(1);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.includesLedgerReconciliationRuns).toBe(true);
        expect(summary.ledgerReconciliationRunCount).toBe(1);
    });

    it('keeps older v16 backups without runs valid and unflagged', () => {
        const validated = validateBackupPayload(v16Backup(), 'INR');
        expect(validated.includesLedgerReconciliationRuns).toBeUndefined();
        expect(validated.ledgerReconciliationRuns).toBeUndefined();
    });

    it('refuses malformed runs instead of dropping them', () => {
        expect(() => validateBackupPayload(v16Backup({
            ledgerReconciliationRuns: [reconciliationRun({ status: 'incomplete' })],
        }), 'INR')).toThrow();
        expect(() => validateBackupPayload(v16Backup({
            ledgerReconciliationRuns: [reconciliationRun(), reconciliationRun()],
        }), 'INR')).toThrow();
    });
});
