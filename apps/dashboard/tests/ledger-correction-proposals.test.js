import { describe, expect, it } from 'vitest';

import {
    approveLedgerCorrectionProposalData,
    createLedgerCorrectionProposalLogData,
    extendLedgerCorrectionProposalLog,
    ledgerCorrectionProposalCandidateSummary,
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

    it('exports candidate destination, provenance and basis columns (Wave N)', () => {
        const transfer = {
            ...candidateRecord(),
            type: 'Transfer',
            quantity: 5,
            cashAmountPaise: 0,
            destinationAccountId: '=account-2',
            notes: 'Move to demat',
            provenance: { source: 'import-session', sourceId: 'session-9' },
        };
        const flagged = proposal({
            proposalId: 'proposal-2',
            action: 'flag-for-review',
            basisTransactionId: 'tx-1',
            basisFingerprint: 'fingerprint-1',
            history: [
                { at: createdAt, by: 'operator', action: 'created', note: 'Needs review' },
            ],
        });
        delete flagged.candidate;
        const csv = ledgerCorrectionProposalsToCsv(
            log([proposal({ candidate: transfer }), flagged]),
        );
        const [header, first, second] = csv.trimEnd().split('\r\n');
        // Original columns keep their positions; new ones append.
        expect(header.startsWith('proposalId,createdAt,createdBy,sourceKind')).toBe(true);
        expect(header).toContain('candidateDestinationAccountId');
        expect(header).toContain('candidateProvenanceSource');
        expect(header).toContain('candidateProvenanceSourceId');
        expect(header).toContain('basisTransactionId');
        expect(header.split(',')).toHaveLength(first.split(',').length);
        expect(header.split(',')).toHaveLength(second.split(',').length);
        // Destination is spreadsheet-safe like every other text cell.
        expect(first).toContain(`"'=account-2"`);
        expect(first).toContain('"account-1"');
        expect(first).toContain('"import-session"');
        expect(first).toContain('"session-9"');
        expect(first).toContain('"Move to demat"');
        expect(first).toContain('"INR"');
        // Flag-for-review: candidate cells empty, basis/note present.
        expect(second).toContain('"tx-1"');
        expect(second).toContain('"fingerprint-1"');
        expect(second).toContain('"Needs review"');
        expect(second).not.toContain('account-2');
    });

    it('exports serialized flat provenance fields too (Wave N)', () => {
        const candidate = {
            ...candidateRecord(),
            provenanceSource: 'reconciliation-proposal',
            provenanceSourceId: 'proposal-0',
            correctionOfTransactionId: 'tx-0',
        };
        const csv = ledgerCorrectionProposalsToCsv(log([proposal({
            candidate, basisTransactionId: 'tx-0', basisFingerprint: 'fingerprint-0',
        })]));
        expect(csv).toContain('"reconciliation-proposal"');
        expect(csv).toContain('"proposal-0"');
        expect(csv).toContain('"tx-0"');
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

describe('Mission 9 S7 candidate types and provenance', () => {
    function transferCandidate(overrides = {}) {
        return {
            ...candidateRecord(),
            type: 'Transfer',
            quantity: 5,
            cashAmountPaise: 0,
            destinationAccountId: 'account-2',
            ...overrides,
        };
    }
    function depositCandidate(overrides = {}) {
        return {
            ...candidateRecord(),
            instrumentId: '',
            type: 'Deposit',
            cashAmountPaise: 50000,
            ...overrides,
        };
    }
    function withdrawalCandidate(overrides = {}) {
        return depositCandidate({ type: 'Withdrawal', cashAmountPaise: -50000, ...overrides });
    }
    const withCandidate = (candidate) => () =>
        validateLedgerCorrectionProposalData(proposal({ candidate }));

    it('accepts Transfer, Deposit and Withdrawal candidates and round-trips them exactly', () => {
        for (const candidate of [transferCandidate(), depositCandidate(), withdrawalCandidate()]) {
            const data = log([proposal({ candidate })]);
            expect(() => validateLedgerCorrectionProposalLogData(data)).not.toThrow();
            expect(
                parseLedgerCorrectionProposalLogJson(serializeLedgerCorrectionProposalLogData(data)),
            ).toEqual(data);
        }
    });

    it('refuses Transfer shape violations', () => {
        expect(withCandidate(transferCandidate({ destinationAccountId: undefined }))).toThrow(
            'destinationAccountId must be a non-empty string',
        );
        expect(withCandidate(transferCandidate({ destinationAccountId: 'account-1' }))).toThrow(
            'must differ from accountId',
        );
        expect(withCandidate(transferCandidate({ quantity: undefined }))).toThrow(
            'transfer transactions require a positive quantity',
        );
        expect(withCandidate(transferCandidate({ quantity: 0 }))).toThrow(
            'transfer transactions require a positive quantity',
        );
        expect(withCandidate(transferCandidate({ unitPricePaise: 10000 }))).toThrow(
            'transfer transactions cannot specify unitPricePaise',
        );
        expect(withCandidate(transferCandidate({ cashAmountPaise: 100 }))).toThrow(
            'transfer cashAmountPaise must be exactly zero',
        );
        expect(withCandidate(transferCandidate({ instrumentId: '' }))).toThrow(
            'instrumentId must be a non-empty string',
        );
    });

    it('refuses Deposit and Withdrawal shape violations', () => {
        expect(withCandidate(depositCandidate({ instrumentId: 'instrument-1' }))).toThrow(
            'cash-only and must have an empty instrumentId',
        );
        expect(withCandidate(depositCandidate({ instrumentId: undefined }))).toThrow(
            'cash-only and must have an empty instrumentId',
        );
        expect(withCandidate(depositCandidate({ quantity: 1 }))).toThrow(
            'non-trade transactions cannot specify quantity or unitPricePaise',
        );
        expect(withCandidate(depositCandidate({ unitPricePaise: 100 }))).toThrow(
            'non-trade transactions cannot specify quantity or unitPricePaise',
        );
        expect(withCandidate(depositCandidate({ destinationAccountId: 'account-2' }))).toThrow(
            'only transfer transactions may specify destinationAccountId',
        );
        expect(withCandidate(depositCandidate({ cashAmountPaise: -1 }))).toThrow(
            'deposit cash amount must be positive',
        );
        expect(withCandidate(depositCandidate({ cashAmountPaise: 0 }))).toThrow(
            'must be a non-zero integer',
        );
        expect(withCandidate(withdrawalCandidate({ cashAmountPaise: 1 }))).toThrow(
            'withdrawal cash amount must be negative',
        );
    });

    it('refuses destinationAccountId on existing types and an Other type', () => {
        expect(
            withCandidate({ ...candidateRecord(), destinationAccountId: 'account-2' }),
        ).toThrow('only transfer transactions may specify destinationAccountId');
        expect(withCandidate({ ...candidateRecord(), type: 'Other' })).toThrow(
            'type must be one of',
        );
    });

    it('preserves valid provenance through serialize/parse and log extension', () => {
        for (const provenance of [
            { source: 'manual' },
            { source: 'provider-sync', sourceId: 'provider-1' },
            { source: 'import-session', sourceId: 'session-1' },
            { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
            { source: 'pending-review', sourceId: 'item-1' },
        ]) {
            const data = log([proposal({ candidate: transferCandidate({ provenance }) })]);
            const parsed = parseLedgerCorrectionProposalLogJson(
                serializeLedgerCorrectionProposalLogData(data),
            );
            expect(parsed.proposals[0].candidate.provenance).toEqual(provenance);
            expect(extendLedgerCorrectionProposalLog(data, parsed)).toEqual(data);
        }
        // Legacy candidate without provenance stays without it.
        const legacy = parseLedgerCorrectionProposalLogJson(
            serializeLedgerCorrectionProposalLogData(log()),
        );
        expect(legacy.proposals[0].candidate).not.toHaveProperty('provenance');
        expect(legacy.proposals[0].candidate).not.toHaveProperty('destinationAccountId');
    });

    it('refuses invalid provenance', () => {
        expect(withCandidate({ ...candidateRecord(), provenance: 'manual' })).toThrow(
            'provenance must be an object',
        );
        expect(withCandidate({ ...candidateRecord(), provenance: { source: 'guess' } })).toThrow(
            'provenance source must be one of',
        );
        expect(
            withCandidate({ ...candidateRecord(), provenance: { source: 'manual', extra: 1 } }),
        ).toThrow('provenance has unknown field(s): extra');
        expect(
            withCandidate({ ...candidateRecord(), provenance: { source: 'reconciliation-proposal' } }),
        ).toThrow('requires a sourceId');
        expect(
            withCandidate({
                ...candidateRecord(),
                provenance: { source: 'import-session', sourceId: '  ' },
            }),
        ).toThrow('provenance sourceId must be a non-empty string');
    });

    it('summarizes new-type candidates without an invented instrument or price', () => {
        expect(
            ledgerCorrectionProposalCandidateSummary(proposal({ candidate: transferCandidate() })),
        ).toBe('Transfer instrument-1 × 5 → account-2 — ₹0.00 (INR)');
        expect(
            ledgerCorrectionProposalCandidateSummary(proposal({ candidate: depositCandidate() })),
        ).toBe('Deposit — ₹500.00 (INR)');
        expect(
            ledgerCorrectionProposalCandidateSummary(
                proposal({ candidate: withdrawalCandidate() }),
            ),
        ).toBe('Withdrawal — -₹500.00 (INR)');
    });
});
