import { describe, expect, it } from 'vitest';

import {
    approveLedgerCorrectionProposalData,
    createLedgerCorrectionProposalLogData,
    extendLedgerCorrectionProposalLog,
    ledgerCorrectionProposalsToCsv,
    parseLedgerCorrectionProposalLogJson,
    rejectLedgerCorrectionProposalData,
    serializeLedgerCorrectionProposalLogData,
    validateLedgerCorrectionProposalData,
    validateLedgerCorrectionProposalLogData,
    withdrawLedgerCorrectionProposalData,
} from '../ledger-correction-proposals.js';

const createdAt = '2026-03-01T09:00:00.000Z';

function candidateRecord() {
    return {
        id: 'stmt:account-1:DIV-1',
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: 'Dividend',
        date: '2026-02-01T00:00:00.000Z',
        recordedAt: '2026-02-01T00:00:00.000Z',
        cashAmountPaise: 25000,
        currency: 'INR',
        externalReference: 'DIV-1',
    };
}

function proposal(overrides = {}) {
    return {
        proposalId: 'proposal-1',
        createdAt,
        createdBy: 'operator',
        sourceKind: 'statement-comparison',
        sourceReference: 'missing-from-ledger:stmt-1@Synthetic comparison',
        action: 'add-transaction',
        status: 'proposed',
        reason: 'Statement dividend DIV-1 is missing from the ledger.',
        candidate: candidateRecord(),
        history: [{ at: createdAt, by: 'operator', action: 'created' }],
        ...overrides,
    };
}

function log(proposals = [proposal()]) {
    const counts = { proposed: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const item of proposals) counts[item.status] += 1;
    return {
        schemaVersion: 1,
        sourceName: 'Synthetic proposals',
        createdAt,
        proposalCount: proposals.length,
        proposedCount: counts.proposed,
        approvedCount: counts.approved,
        appliedCount: counts.applied,
        rejectedCount: counts.rejected,
        withdrawnCount: counts.withdrawn,
        proposals,
    };
}

describe('validateLedgerCorrectionProposalLogData', () => {
    it('accepts a well-formed log and round-trips through JSON', () => {
        const data = log();
        expect(() => validateLedgerCorrectionProposalLogData(data)).not.toThrow();
        expect(
            parseLedgerCorrectionProposalLogJson(serializeLedgerCorrectionProposalLogData(data)),
        ).toEqual(data);
    });

    it('refuses an invented status', () => {
        expect(() => validateLedgerCorrectionProposalData(proposal({ status: 'edited' }))).toThrow(
            'status is not supported',
        );
    });

    it('refuses a candidate whose trade cash disagrees with quantity x price', () => {
        const bad = candidateRecord();
        bad.type = 'Purchase';
        bad.quantity = 10;
        bad.unitPricePaise = 10000;
        bad.cashAmountPaise = -99999;
        expect(() => validateLedgerCorrectionProposalData(proposal({ candidate: bad }))).toThrow(
            'must equal quantity multiplied by unitPricePaise',
        );
    });

    it('refuses a flag-for-review proposal carrying a candidate', () => {
        expect(() =>
            validateLedgerCorrectionProposalData(
                proposal({ action: 'flag-for-review', candidate: candidateRecord() }),
            ),
        ).toThrow('must not carry a candidate');
    });

    it('refuses a history that does not start with created', () => {
        expect(() =>
            validateLedgerCorrectionProposalData(
                proposal({
                    history: [{ at: createdAt, by: 'operator', action: 'approved' }],
                    status: 'approved',
                }),
            ),
        ).toThrow('must start with a created entry');
    });

    it('refuses history with an applied entry before approval', () => {
        expect(() =>
            validateLedgerCorrectionProposalData(
                proposal({
                    status: 'applied',
                    appliedTransactionId: 'stmt:account-1:DIV-1',
                    appliedAt: '2026-03-01T11:00:00.000Z',
                    history: [
                        { at: createdAt, by: 'operator', action: 'created' },
                        { at: '2026-03-01T11:00:00.000Z', by: 'operator', action: 'applied' },
                    ],
                }),
            ),
        ).toThrow('cannot be applied before it is approved');
    });

    it('refuses a log whose counts do not match its proposals', () => {
        expect(() =>
            validateLedgerCorrectionProposalLogData({ ...log(), proposedCount: 99 }),
        ).toThrow('proposedCount does not match its proposals');
    });

    it('refuses unknown fields at the proposal level', () => {
        expect(() => validateLedgerCorrectionProposalData(proposal({ invented: true }))).toThrow(
            'unknown field(s): invented',
        );
    });
});

describe('proposal review transitions', () => {
    it('approves a proposed proposal and appends one audit entry', () => {
        const updated = approveLedgerCorrectionProposalData(
            log(),
            'proposal-1',
            'reviewer',
            '2026-03-01T10:00:00.000Z',
            'Checked against the statement.',
        );
        expect(updated.proposals[0].status).toBe('approved');
        expect(updated.approvedCount).toBe(1);
        expect(updated.proposedCount).toBe(0);
        expect(updated.proposals[0].history).toHaveLength(2);
        expect(updated.proposals[0].history[1]).toEqual({
            at: '2026-03-01T10:00:00.000Z',
            by: 'reviewer',
            action: 'approved',
            note: 'Checked against the statement.',
        });
        // The input log is untouched.
        expect(log().proposals[0].status).toBe('proposed');
    });

    it('rejects and withdraws only from the states the lifecycle allows', () => {
        const rejected = rejectLedgerCorrectionProposalData(
            log(),
            'proposal-1',
            'reviewer',
            '2026-03-01T10:00:00.000Z',
        );
        expect(rejected.proposals[0].status).toBe('rejected');
        expect(() =>
            approveLedgerCorrectionProposalData(
                rejected,
                'proposal-1',
                'reviewer',
                '2026-03-01T11:00:00.000Z',
            ),
        ).toThrow('cannot move to "approved" from status "rejected"');
        expect(() =>
            withdrawLedgerCorrectionProposalData(
                rejected,
                'proposal-1',
                'operator',
                '2026-03-01T11:00:00.000Z',
            ),
        ).toThrow('cannot be withdrawn from status "rejected"');

        const approved = approveLedgerCorrectionProposalData(
            log(),
            'proposal-1',
            'reviewer',
            '2026-03-01T10:00:00.000Z',
        );
        const withdrawn = withdrawLedgerCorrectionProposalData(
            approved,
            'proposal-1',
            'operator',
            '2026-03-01T11:00:00.000Z',
        );
        expect(withdrawn.proposals[0].status).toBe('withdrawn');
    });

    it('refuses a transition for an unknown proposal id', () => {
        expect(() =>
            approveLedgerCorrectionProposalData(
                log(),
                'proposal-9',
                'reviewer',
                '2026-03-01T10:00:00.000Z',
            ),
        ).toThrow('has no proposal "proposal-9"');
    });
});

describe('extendLedgerCorrectionProposalLog', () => {
    it('accepts a log that adds a proposal and advances a status with history extended', () => {
        const stored = log();
        const advanced = approveLedgerCorrectionProposalData(
            log(),
            'proposal-1',
            'reviewer',
            '2026-03-01T10:00:00.000Z',
        );
        const next = {
            ...advanced,
            proposals: [
                ...advanced.proposals,
                proposal({ proposalId: 'proposal-2', sourceReference: 'cash-mismatch' }),
            ],
            proposalCount: 2,
            proposedCount: 1,
        };
        const merged = extendLedgerCorrectionProposalLog(stored, next);
        expect(merged.proposalCount).toBe(2);
        expect(merged.proposals[0].status).toBe('approved');
    });

    it('accepts a fresh import when nothing is stored yet', () => {
        expect(extendLedgerCorrectionProposalLog(null, log())).toEqual(log());
    });

    it('refuses an import that drops a stored proposal', () => {
        const stored = log([proposal(), proposal({ proposalId: 'proposal-2' })]);
        const next = log([proposal()]);
        expect(() => extendLedgerCorrectionProposalLog(stored, next)).toThrow(
            'drops stored proposal "proposal-2"',
        );
    });

    it('refuses an import that rewrites a stored proposal reason', () => {
        const stored = log();
        const next = log([proposal({ reason: 'Edited reason.' })]);
        expect(() => extendLedgerCorrectionProposalLog(stored, next)).toThrow(
            'rewrites stored proposal "proposal-1" field "reason"',
        );
    });

    it('refuses an import that rewrites stored audit history', () => {
        const stored = log([
            proposal({
                status: 'approved',
                history: [
                    { at: createdAt, by: 'operator', action: 'created' },
                    { at: '2026-03-01T10:00:00.000Z', by: 'reviewer', action: 'approved' },
                ],
            }),
        ]);
        const rewritten = proposal({
            status: 'approved',
            history: [
                { at: createdAt, by: 'operator', action: 'created' },
                { at: '2026-03-01T10:00:00.000Z', by: 'someone-else', action: 'approved' },
            ],
        });
        const next = log([rewritten]);
        expect(() => extendLedgerCorrectionProposalLog(stored, next)).toThrow(
            'rewrites audit history of stored proposal "proposal-1"',
        );
    });
});

describe('ledgerCorrectionProposalsToCsv', () => {
    it('exports one row per proposal with spreadsheet-safe text', () => {
        const csv = ledgerCorrectionProposalsToCsv(
            log([proposal(), proposal({ proposalId: 'proposal-2', reason: '=2+2' })]),
        );
        expect(csv).toContain('proposalId,createdAt,createdBy,sourceKind');
        expect(csv).toContain('proposal-1');
        expect(csv).toContain('proposal-2');
        expect(csv).toContain(`"'=2+2"`);
    });

    it('creates an empty log with recomputed zero counts', () => {
        const empty = createLedgerCorrectionProposalLogData('Synthetic proposals', createdAt);
        expect(empty.proposalCount).toBe(0);
        expect(() => validateLedgerCorrectionProposalLogData(empty)).not.toThrow();
    });
});

describe('provider-sync source and basis binding (Mission 9, sequence 3)', () => {
    it('accepts a provider-sync-reconciliation proposal like the canonical model', () => {
        const data = log([
            proposal({
                sourceKind: 'provider-sync-reconciliation',
                sourceReference: 'missing-from-ledger:stmt:account-1:DIV-1@provider-1',
            }),
        ]);
        expect(() => validateLedgerCorrectionProposalLogData(data)).not.toThrow();
        expect(
            parseLedgerCorrectionProposalLogJson(serializeLedgerCorrectionProposalLogData(data)),
        ).toEqual(data);
    });

    it('validates basis fields as a pair and refuses basis rewrites on extend', () => {
        const flagged = proposal({
            action: 'flag-for-review',
            candidate: undefined,
            basisTransactionId: 'tx-1',
            basisFingerprint: 'fingerprint-1',
        });
        delete flagged.candidate;
        expect(() => validateLedgerCorrectionProposalData(flagged)).not.toThrow();
        expect(() =>
            validateLedgerCorrectionProposalData({ ...flagged, basisFingerprint: undefined }),
        ).toThrow('must be provided together');
        const stored = log([flagged]);
        const rewritten = log([{ ...flagged, basisFingerprint: 'fingerprint-2' }]);
        expect(() => extendLedgerCorrectionProposalLog(stored, rewritten)).toThrow(
            'rewrites stored proposal "proposal-1" field "basisFingerprint"',
        );
    });
});
