import { describe, expect, it } from 'vitest';
import {
    acknowledgeLedgerKeepReconciliation,
    attachLedgerFindingEvidence,
    buildLedgerAuditTrail,
    detectLedgerDuplicateTransactions,
    ledgerFindingEvidenceToCsv,
    planLedgerAmountDiscrepancy,
    selectLedgerDiscrepancyPath,
    validateLedgerFindingEvidenceCollection,
    withdrawLedgerDiscrepancySelection,
} from './ledger-finding-evidence.js';

const input = {
    attachmentId: 'EV-1',
    createdAt: '2026-12-19T04:00:00.000Z',
    findingRef: { runId: 'RUN-1', statementId: 'STMT-1', sourceRowId: 'row-7', transactionId: 'TX-1', findingKind: 'mismatch' },
    evidence: {
        sourceName: 'Synthetic Broker',
        statementReference: 'DEC-2026',
        documentLabel: 'December statement PDF',
        page: 3,
        rowLabel: 'Dividend credit',
        capturedAt: '2026-12-19T03:59:00.000Z',
        recordedBy: 'Operator',
    },
    discrepancy: { expectedPaise: 125050, actualPaise: 125000, currency: 'INR' },
};

describe('ledger finding evidence', () => {
    it('attaches evidence metadata append-only and refuses duplicates', () => {
        const collection = attachLedgerFindingEvidence([], input);
        expect(collection).toHaveLength(1);
        expect(collection[0].discrepancy.ownerSelection).toBeNull();
        expect(collection[0].history).toEqual([
            { at: input.createdAt, by: 'Operator', action: 'attached' },
        ]);
        expect(() => attachLedgerFindingEvidence(collection, input)).toThrow(/duplicate attachment/);
        expect(() => attachLedgerFindingEvidence(collection, { ...input, attachmentId: 'EV-2' }))
            .toThrow(/same document location/);
        const second = attachLedgerFindingEvidence(collection, {
            ...input,
            attachmentId: 'EV-2',
            evidence: { ...input.evidence, page: 4 },
        });
        expect(second).toHaveLength(2);
        expect(second[0]).toEqual(collection[0]);
    });

    it('rejects unknown fields, equal amounts and selection fields without a selection', () => {
        expect(() => validateLedgerFindingEvidenceCollection([{ ...attachLedgerFindingEvidence([], input)[0], extra: 1 }]))
            .toThrow(/unknown field/);
        expect(() => attachLedgerFindingEvidence([], {
            ...input, discrepancy: { expectedPaise: 100, actualPaise: 100, currency: 'INR' },
        })).toThrow(/must differ/);
        const [attachment] = attachLedgerFindingEvidence([], input);
        expect(() => validateLedgerFindingEvidenceCollection([{
            ...attachment,
            discrepancy: { ...attachment.discrepancy, selectedBy: 'Owner' },
        }])).toThrow(/require an ownerSelection/);
        expect(() => attachLedgerFindingEvidence([], { ...input, findingRef: { findingKind: 'mismatch' } }))
            .toThrow(/reference a check/);
    });

    it('fails closed with both paths prepared until the owner selects', () => {
        const [attachment] = attachLedgerFindingEvidence([], input);
        const plan = planLedgerAmountDiscrepancy(attachment);
        expect(plan.status).toBe('owner-selection-required');
        expect(plan.deltaPaise).toBe(50);
        expect(plan.preparedPaths.map((item) => item.path)).toEqual([
            'correct-ledger-to-statement', 'accept-ledger-with-explanation',
        ]);
        expect(plan.preparedPaths[0].correctedPaise).toBe(125050);
        expect(plan.preparedPaths[1].correctedPaise).toBe(125000);
    });

    it('records an explicit correction selection with audit history', () => {
        const collection = attachLedgerFindingEvidence([], input);
        const selected = selectLedgerDiscrepancyPath(
            collection, 'EV-1', 'correct-ledger-to-statement', 'Owner', '2026-12-19T05:00:00.000Z',
        );
        const plan = planLedgerAmountDiscrepancy(selected[0]);
        expect(plan.status).toBe('owner-selected');
        expect(plan.plan.deltaPaise).toBe(50);
        expect(selected[0].history.map((entry) => entry.action)).toEqual(['attached', 'owner-selected']);
        expect(() => selectLedgerDiscrepancyPath(
            selected, 'EV-1', 'accept-ledger-with-explanation', 'Owner', '2026-12-19T06:00:00.000Z', 'rounding',
        )).toThrow(/withdraw it before/);
    });

    it('requires an explanation to accept the ledger amount, and withdrawal reopens choice', () => {
        const collection = attachLedgerFindingEvidence([], input);
        expect(() => selectLedgerDiscrepancyPath(
            collection, 'EV-1', 'accept-ledger-with-explanation', 'Owner', '2026-12-19T05:00:00.000Z',
        )).toThrow(/explanation/);
        const selected = selectLedgerDiscrepancyPath(
            collection, 'EV-1', 'accept-ledger-with-explanation', 'Owner',
            '2026-12-19T05:00:00.000Z', 'Statement rounds to nearest rupee; ledger paise verified.',
        );
        expect(planLedgerAmountDiscrepancy(selected[0]).plan.deltaPaise).toBe(0);
        const withdrawn = withdrawLedgerDiscrepancySelection(
            selected, 'EV-1', 'Owner', '2026-12-19T06:00:00.000Z', 'Reconsidering',
        );
        expect(withdrawn[0].discrepancy.ownerSelection).toBeNull();
        expect(withdrawn[0].history.map((entry) => entry.action))
            .toEqual(['attached', 'owner-selected', 'selection-withdrawn']);
        expect(planLedgerAmountDiscrepancy(withdrawn[0]).status).toBe('owner-selection-required');
        const reselected = selectLedgerDiscrepancyPath(
            withdrawn, 'EV-1', 'correct-ledger-to-statement', 'Owner', '2026-12-19T07:00:00.000Z',
        );
        expect(reselected[0].discrepancy.ownerSelection).toBe('correct-ledger-to-statement');
    });

    it('acknowledges a keep-ledger case as a persisted evidence-bound record, terminal per case', () => {
        const collection = attachLedgerFindingEvidence([], input);
        // Unselected and correct-ledger cases fail closed.
        expect(() => acknowledgeLedgerKeepReconciliation(
            collection, 'EV-1', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        )).toThrow(/Only an explicit accept-ledger/);
        const correcting = selectLedgerDiscrepancyPath(
            collection, 'EV-1', 'correct-ledger-to-statement', 'Owner', '2026-12-19T05:00:00.000Z',
        );
        expect(planLedgerAmountDiscrepancy(correcting[0]).acknowledgementStatus).toBe('not-applicable');
        expect(() => acknowledgeLedgerKeepReconciliation(
            correcting, 'EV-1', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        )).toThrow(/Only an explicit accept-ledger/);

        const selected = selectLedgerDiscrepancyPath(
            collection, 'EV-1', 'accept-ledger-with-explanation', 'Owner',
            '2026-12-19T05:00:00.000Z', 'Statement rounds to nearest rupee; ledger paise verified.',
        );
        // A bare selection is pending, not an acknowledged state.
        const pending = planLedgerAmountDiscrepancy(selected[0]);
        expect(pending.status).toBe('owner-selected');
        expect(pending.acknowledgementStatus).toBe('pending');
        expect(selected[0].acknowledgedReconciliation).toBeUndefined();
        // Only the operator who recorded the selection acknowledges.
        expect(() => acknowledgeLedgerKeepReconciliation(
            selected, 'EV-1', 'ACK-1', 'Someone Else', '2026-12-19T06:00:00.000Z',
        )).toThrow(/must be the operator who recorded the owner selection/);

        const acknowledged = acknowledgeLedgerKeepReconciliation(
            selected, 'EV-1', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        );
        expect(acknowledged[0].acknowledgedReconciliation).toEqual({
            schemaVersion: 1,
            recordId: 'ACK-1',
            status: 'acknowledged',
            path: 'accept-ledger-with-explanation',
            attachmentId: 'EV-1',
            findingRef: input.findingRef,
            expectedPaise: 125050,
            actualPaise: 125000,
            deltaPaise: 50,
            currency: 'INR',
            explanation: 'Statement rounds to nearest rupee; ledger paise verified.',
            acknowledgedBy: 'Owner',
            acknowledgedAt: '2026-12-19T06:00:00.000Z',
        });
        expect(acknowledged[0].history.map((entry) => entry.action))
            .toEqual(['attached', 'owner-selected', 'reconciliation-acknowledged']);
        const plan = planLedgerAmountDiscrepancy(acknowledged[0]);
        expect(plan.status).toBe('acknowledged-keep-ledger');
        expect(plan.acknowledgementStatus).toBe('acknowledged');
        expect(plan.acknowledgedReconciliation.recordId).toBe('ACK-1');
        expect(plan.plan.deltaPaise).toBe(0);
        // Terminal: no re-acknowledgement, no selection withdrawal.
        expect(() => acknowledgeLedgerKeepReconciliation(
            acknowledged, 'EV-1', 'ACK-2', 'Owner', '2026-12-19T07:00:00.000Z',
        )).toThrow(/already an acknowledged/);
        expect(() => withdrawLedgerDiscrepancySelection(
            acknowledged, 'EV-1', 'Owner', '2026-12-19T07:00:00.000Z',
        )).toThrow(/acknowledgement is terminal/);
        // Audit trail and CSV surface the acknowledged record.
        const trail = buildLedgerAuditTrail({ findingEvidence: acknowledged });
        expect(trail.events.at(-1)).toMatchObject({
            action: 'reconciliation-acknowledged', by: 'Owner',
        });
        expect(trail.events.at(-1).detail).toContain('ACK-1');
        expect(ledgerFindingEvidenceToCsv(acknowledged)).toContain('"ACK-1","Owner"');
    });

    it('refuses tampered or diverged acknowledged records on read', () => {
        const selected = selectLedgerDiscrepancyPath(
            attachLedgerFindingEvidence([], input),
            'EV-1', 'accept-ledger-with-explanation', 'Owner',
            '2026-12-19T05:00:00.000Z', 'Ledger paise verified.',
        );
        const [acknowledged] = acknowledgeLedgerKeepReconciliation(
            selected, 'EV-1', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        );
        const tamper = (patch) => [{
            ...acknowledged,
            acknowledgedReconciliation: { ...acknowledged.acknowledgedReconciliation, ...patch },
        }];
        expect(() => validateLedgerFindingEvidenceCollection(tamper({ actualPaise: 1 })))
            .toThrow(/deltaPaise|does not match the evidence-bound/);
        expect(() => validateLedgerFindingEvidenceCollection(tamper({
            expectedPaise: 125051, deltaPaise: 51,
        }))).toThrow(/does not match the evidence-bound/);
        expect(() => validateLedgerFindingEvidenceCollection(tamper({ explanation: 'Other.' })))
            .toThrow(/does not match the evidence-bound/);
        expect(() => validateLedgerFindingEvidenceCollection(tamper({
            findingRef: { ...input.findingRef, transactionId: 'TX-OTHER' },
        }))).toThrow(/does not match the evidence-bound/);
        expect(() => validateLedgerFindingEvidenceCollection(tamper({ status: 'open' })))
            .toThrow(/status must be acknowledged/);
        expect(() => validateLedgerFindingEvidenceCollection(tamper({ extra: 1 })))
            .toThrow(/unknown field/);
        // Record without its history entry, and vice versa.
        expect(() => validateLedgerFindingEvidenceCollection([{
            ...acknowledged,
            history: acknowledged.history.slice(0, 2),
        }])).toThrow(/acknowledgement state must match/);
        const { acknowledgedReconciliation, ...withoutRecord } = acknowledged;
        void acknowledgedReconciliation;
        expect(() => validateLedgerFindingEvidenceCollection([withoutRecord]))
            .toThrow(/acknowledgement state must match/);
        // Duplicate record ids across cases are refused.
        const second = acknowledgeLedgerKeepReconciliation(
            selectLedgerDiscrepancyPath(
                attachLedgerFindingEvidence([], {
                    ...input,
                    attachmentId: 'EV-2',
                    evidence: { ...input.evidence, page: 4 },
                }),
                'EV-2', 'accept-ledger-with-explanation', 'Owner',
                '2026-12-19T05:00:00.000Z', 'Ledger paise verified.',
            ),
            'EV-2', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        );
        expect(() => validateLedgerFindingEvidenceCollection([acknowledged, ...second]))
            .toThrow(/duplicate acknowledged reconciliation record/);
    });

    it('exports spreadsheet-safe CSV with the exact delta', () => {
        const csv = ledgerFindingEvidenceToCsv(attachLedgerFindingEvidence([], {
            ...input,
            evidence: { ...input.evidence, documentLabel: '=HYPERLINK("x")' },
        }));
        expect(csv).toContain('"125050","125000","50"');
        expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
        expect(csv.endsWith('\r\n')).toBe(true);
    });
});

const tx = (id, overrides = {}) => ({
    id,
    accountId: 'ACC-1',
    instrumentId: 'INST-1',
    type: 'Dividend',
    date: '2026-12-01T00:00:00.000Z',
    cashAmount: { amount: 1250.5, currency: 'INR' },
    externalReference: 'REF-1',
    ...overrides,
});

describe('duplicate detection strengthening', () => {
    it('finds exact duplicates, reference collisions and near duplicates deterministically', () => {
        const result = detectLedgerDuplicateTransactions([
            tx('TX-1'),
            tx('TX-2'),
            tx('TX-3', { cashAmount: { amount: 999, currency: 'INR' } }),
            tx('TX-4', { date: '2026-12-03T00:00:00.000Z', externalReference: 'REF-9' }),
            tx('TX-5', { date: '2026-11-01T00:00:00.000Z', externalReference: 'REF-10' }),
        ]);
        expect(result.scannedTransactions).toBe(5);
        expect(result.counts).toEqual({ exactDuplicates: 1, referenceCollisions: 1, nearDuplicates: 1 });
        expect(result.groups[0]).toMatchObject({ kind: 'exact-duplicate', transactionIds: ['TX-1', 'TX-2'] });
        expect(result.groups[1].kind).toBe('reference-collision');
        expect(result.groups[1].transactionIds).toEqual(['TX-1', 'TX-2', 'TX-3']);
        expect(result.groups[2].kind).toBe('near-duplicate');
        expect(result.groups[2].transactionIds).toContain('TX-4');
        expect(result.groups[2].transactionIds).not.toContain('TX-5');
    });

    it('reports nothing for distinct transactions and validates the window', () => {
        expect(detectLedgerDuplicateTransactions([tx('TX-1'), tx('TX-2', {
            date: '2026-10-01T00:00:00.000Z', externalReference: 'REF-2',
        })]).groups).toEqual([]);
        expect(() => detectLedgerDuplicateTransactions([], { windowDays: 99 })).toThrow(/windowDays/);
    });
});

describe('audit trail viewer data', () => {
    it('merges append-only sources chronologically without inventing events', () => {
        const evidence = selectLedgerDiscrepancyPath(
            attachLedgerFindingEvidence([], input),
            'EV-1', 'correct-ledger-to-statement', 'Owner', '2026-12-19T05:00:00.000Z',
        );
        const trail = buildLedgerAuditTrail({
            findingEvidence: evidence,
            reconciliationRuns: [{
                runId: 'RUN-1', statementId: 'STMT-1', generatedAt: '2026-12-19T03:00:00.000Z',
                checkedBy: 'Operator', status: 'difference', counts: { matched: 4, mismatched: 1 },
            }],
            importSessions: [{
                sessionId: 'SES-1', sourceName: 'broker.csv', createdAt: '2026-12-19T02:00:00.000Z',
                counts: { totalRows: 5 },
                outcomeReports: [{ committedAt: '2026-12-19T02:30:00.000Z' }],
            }],
            correctionProposalLog: {
                proposals: [{
                    proposalId: 'PROP-1', reason: 'Amount differs by 50 paise',
                    history: [{ at: '2026-12-19T06:00:00.000Z', by: 'Operator', action: 'created' }],
                }],
            },
            findingsLog: {
                entries: [{
                    checkId: 'REC-1-abcdef12', checkedAt: '2026-12-19T03:30:00.000Z',
                    checkedBy: 'Operator', status: 'differences-found', findingCount: 1,
                    asOf: '2026-12-18T00:00:00.000Z',
                }],
            },
        });
        expect(trail.eventCount).toBe(7);
        expect(trail.events.map((event) => event.source)).toEqual([
            'import-session', 'import-session', 'reconciliation-run', 'findings-log',
            'finding-evidence', 'finding-evidence', 'correction-proposal',
        ]);
        expect(buildLedgerAuditTrail({}).events).toEqual([]);
    });
});

import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';
import {
    persistLedgerWorkspaceCollections,
    readLedgerWorkspaceCollections,
    validateLedgerWorkspaceCollections,
} from './ledger-workspace-collections.js';

describe('finding evidence backup/restore', () => {
    const minimalV16 = () => {
        const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z' };
        for (const key of [
            'records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
            'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
            'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
            'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies',
            'investmentConcentrationPolicies', 'investmentExposureClassifications',
            'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
            'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts',
            'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates',
            'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentCorporateActions',
            'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings',
            'investmentLedgerImportOutcomes',
        ]) payload[key] = [];
        return payload;
    };

    it('round-trips through backup validation and summary; absence is preserved', () => {
        const evidence = attachLedgerFindingEvidence([], input);
        const validated = validateBackupPayload(
            { ...minimalV16(), ledgerFindingEvidence: evidence }, 'INR',
        );
        expect(validated.includesLedgerFindingEvidence).toBe(true);
        expect(validated.ledgerFindingEvidence).toEqual(evidence);
        expect(summarizeValidatedBackup(validated).ledgerFindingEvidenceCount).toBe(1);
        const older = validateBackupPayload(minimalV16(), 'INR');
        expect(older.ledgerFindingEvidence).toBeUndefined();
        expect(older.includesLedgerFindingEvidence).toBeUndefined();
        expect(() => validateBackupPayload(
            { ...minimalV16(), ledgerFindingEvidence: [{ bogus: true }] }, 'INR',
        )).toThrow();
    });

    it('round-trips an acknowledged keep-ledger record through backup and storage', () => {
        const evidence = acknowledgeLedgerKeepReconciliation(
            selectLedgerDiscrepancyPath(
                attachLedgerFindingEvidence([], input),
                'EV-1', 'accept-ledger-with-explanation', 'Owner',
                '2026-12-19T05:00:00.000Z', 'Ledger paise verified.',
            ),
            'EV-1', 'ACK-1', 'Owner', '2026-12-19T06:00:00.000Z',
        );
        const validated = validateBackupPayload(
            { ...minimalV16(), ledgerFindingEvidence: evidence }, 'INR',
        );
        expect(validated.ledgerFindingEvidence).toEqual(evidence);
        expect(validated.ledgerFindingEvidence[0].acknowledgedReconciliation.recordId).toBe('ACK-1');
        const store = new Map();
        const storage = {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: (key) => store.delete(key),
        };
        persistLedgerWorkspaceCollections(storage, {
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
            ledgerFindingEvidence: evidence,
        });
        expect(readLedgerWorkspaceCollections(storage).ledgerFindingEvidence).toEqual(evidence);
    });

    it('persists and reads back through workspace collections storage', () => {
        const store = new Map();
        const storage = {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: (key) => store.delete(key),
        };
        expect(readLedgerWorkspaceCollections(storage).ledgerFindingEvidence).toBeUndefined();
        const evidence = attachLedgerFindingEvidence([], input);
        persistLedgerWorkspaceCollections(storage, {
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
            ledgerFindingEvidence: evidence,
        });
        expect(readLedgerWorkspaceCollections(storage).ledgerFindingEvidence).toEqual(evidence);
        // A backup without the collection preserves stored evidence.
        persistLedgerWorkspaceCollections(storage, {
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
        });
        expect(readLedgerWorkspaceCollections(storage).ledgerFindingEvidence).toEqual(evidence);
        expect(validateLedgerWorkspaceCollections({
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
        }).ledgerFindingEvidence).toBeUndefined();
    });
});
