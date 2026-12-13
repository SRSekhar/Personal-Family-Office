import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentLedger,
    InvestmentTransaction,
    InvestmentTransactionType,
    Money,
} from '../src/index.js';
import {
    appendLedgerCorrectionProposalToLog,
    applyLedgerCorrectionProposal,
    approveLedgerCorrectionProposal,
    createLedgerCorrectionProposal,
    createLedgerCorrectionProposalLog,
    parseLedgerCorrectionProposalLog,
    proposeMissingStatementTransaction,
    proposeMissingSyncTransaction,
    rejectLedgerCorrectionProposal,
    serializeLedgerCorrectionProposalLog,
    validateLedgerCorrectionProposal,
    validateLedgerCorrectionProposalLog,
    withdrawLedgerCorrectionProposal,
    type LedgerCorrectionProposal,
} from '../src/investments/LedgerCorrectionProposal.js';

const createdAt = new Date('2026-03-01T09:00:00.000Z');
const approvedAt = new Date('2026-03-01T10:00:00.000Z');
const appliedAt = new Date('2026-03-01T11:00:00.000Z');
const importedAt = new Date('2026-03-01T11:00:00.000Z');

function candidate(): {
    id: Identifier;
    accountId: string;
    instrumentId: string;
    type: InvestmentTransactionType;
    cashAmount: Money;
    date: Date;
    recordedAt: Date;
    externalReference: string;
} {
    return {
        id: Identifier.create('stmt:account-1:DIV-1'),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        externalReference: 'DIV-1',
    };
}

function proposal(overrides: Record<string, unknown> = {}): LedgerCorrectionProposal {
    return createLedgerCorrectionProposal({
        proposalId: 'proposal-1',
        createdAt,
        createdBy: 'operator',
        sourceKind: 'statement-comparison',
        sourceReference: 'missing-from-ledger:stmt-1@Synthetic comparison',
        action: 'add-transaction',
        reason: 'Statement dividend DIV-1 is missing from the ledger.',
        candidate: candidate(),
        ...overrides,
    });
}

describe('createLedgerCorrectionProposal', () => {
    it('creates a proposed proposal with a created audit entry', () => {
        const created = proposal();
        expect(created.status).toBe('proposed');
        expect(created.history).toEqual([
            { at: '2026-03-01T09:00:00.000Z', by: 'operator', action: 'created' },
        ]);
    });

    it('refuses an add-transaction proposal without a candidate', () => {
        expect(() =>
            createLedgerCorrectionProposal({
                proposalId: 'proposal-1',
                createdAt,
                createdBy: 'operator',
                sourceKind: 'statement-comparison',
                sourceReference: 'missing-from-ledger:stmt-1',
                action: 'add-transaction',
                reason: 'Missing.',
            }),
        ).toThrow('requires a candidate transaction');
    });

    it('refuses a flag-for-review proposal carrying a candidate', () => {
        expect(() =>
            createLedgerCorrectionProposal({
                proposalId: 'proposal-1',
                createdAt,
                createdBy: 'operator',
                sourceKind: 'reconciliation-finding',
                sourceReference: 'cash-mismatch',
                action: 'flag-for-review',
                reason: 'Amount differs; needs a human decision.',
                candidate: candidate(),
            }),
        ).toThrow('must not carry a candidate');
    });

    it('refuses a candidate that is not a valid ledger event', () => {
        expect(() =>
            createLedgerCorrectionProposal({
                proposalId: 'proposal-1',
                createdAt,
                createdBy: 'operator',
                sourceKind: 'statement-comparison',
                sourceReference: 'missing-from-ledger:stmt-1',
                action: 'add-transaction',
                reason: 'Missing.',
                candidate: { ...candidate(), cashAmount: new Money(0, Currency.INR) },
            }),
        ).toThrow('cash amount must be a non-zero Money value');
    });
});

describe('proposal lifecycle', () => {
    it('approves then applies through the import gate, recording the new transaction', () => {
        const approved = approveLedgerCorrectionProposal(proposal(), {
            by: 'reviewer',
            at: approvedAt,
            note: 'Checked against the statement.',
        });
        expect(approved.status).toBe('approved');
        expect(approved.history).toHaveLength(2);

        const result = applyLedgerCorrectionProposal(InvestmentLedger.empty(), approved, {
            sourceName: 'Correction proposal proposal-1',
            importedAt,
            appliedBy: 'operator',
        });
        expect(result.proposal.status).toBe('applied');
        expect(result.appliedTransactionId).toBe('stmt:account-1:DIV-1');
        expect(result.proposal.appliedTransactionId).toBe('stmt:account-1:DIV-1');
        expect(result.proposal.appliedAt).toBe('2026-03-01T11:00:00.000Z');
        expect(result.proposal.history.map((entry) => entry.action)).toEqual([
            'created',
            'approved',
            'applied',
        ]);
        expect(result.ledger.size).toBe(1);
        expect(result.ledger.transactions[0]?.externalReference).toBe('DIV-1');
    });

    it('refuses to apply a proposal that was never approved', () => {
        expect(() =>
            applyLedgerCorrectionProposal(InvestmentLedger.empty(), proposal(), {
                sourceName: 'Correction proposal proposal-1',
                importedAt,
                appliedBy: 'operator',
            }),
        ).toThrow('cannot be applied from status "proposed"');
    });

    it('refuses to apply a flag-for-review proposal even after approval', () => {
        const flagged = createLedgerCorrectionProposal({
            proposalId: 'proposal-2',
            createdAt,
            createdBy: 'operator',
            sourceKind: 'reconciliation-finding',
            sourceReference: 'cash-mismatch',
            action: 'flag-for-review',
            reason: 'Cash differs by 500 paise; needs a human decision.',
        });
        const approved = approveLedgerCorrectionProposal(flagged, {
            by: 'reviewer',
            at: approvedAt,
        });
        expect(() =>
            applyLedgerCorrectionProposal(InvestmentLedger.empty(), approved, {
                sourceName: 'Correction proposal proposal-2',
                importedAt,
                appliedBy: 'operator',
            }),
        ).toThrow('has no candidate to apply');
    });

    it('leaves the proposal approved when the ledger rejects its candidate as a duplicate', () => {
        const existing = new InvestmentLedger([
            new InvestmentTransaction({
                ...candidate(),
                id: Identifier.create('tx-existing'),
            }),
        ]);
        const approved = approveLedgerCorrectionProposal(proposal(), {
            by: 'reviewer',
            at: approvedAt,
        });
        expect(() =>
            applyLedgerCorrectionProposal(existing, approved, {
                sourceName: 'Correction proposal proposal-1',
                importedAt,
                appliedBy: 'operator',
            }),
        ).toThrow('was not accepted by the ledger import gate');
        expect(approved.status).toBe('approved');
    });

    it('rejects and withdraws only from the states the lifecycle allows', () => {
        const rejected = rejectLedgerCorrectionProposal(proposal(), {
            by: 'reviewer',
            at: approvedAt,
            note: 'Statement row was a duplicate feed.',
        });
        expect(rejected.status).toBe('rejected');
        expect(() =>
            approveLedgerCorrectionProposal(rejected, { by: 'reviewer', at: appliedAt }),
        ).toThrow('cannot be approved from status "rejected"');
        expect(() =>
            withdrawLedgerCorrectionProposal(rejected, { by: 'operator', at: appliedAt }),
        ).toThrow('cannot be withdrawn from status "rejected"');

        const approved = approveLedgerCorrectionProposal(proposal(), {
            by: 'reviewer',
            at: approvedAt,
        });
        const withdrawn = withdrawLedgerCorrectionProposal(approved, {
            by: 'operator',
            at: appliedAt,
        });
        expect(withdrawn.status).toBe('withdrawn');
        expect(() =>
            applyLedgerCorrectionProposal(InvestmentLedger.empty(), withdrawn, {
                sourceName: 'x',
                importedAt,
                appliedBy: 'operator',
            }),
        ).toThrow('cannot be applied from status "withdrawn"');
    });

    it('never mutates the original proposal object on transition', () => {
        const created = proposal();
        const approved = approveLedgerCorrectionProposal(created, {
            by: 'reviewer',
            at: approvedAt,
        });
        expect(created.status).toBe('proposed');
        expect(created.history).toHaveLength(1);
        expect(approved.history).toHaveLength(2);
    });
});

describe('proposeMissingStatementTransaction', () => {
    it('builds an add-transaction proposal from the statement transaction itself', () => {
        const statement = new InvestmentTransaction(candidate());
        const created = proposeMissingStatementTransaction({
            proposalId: 'proposal-9',
            createdAt,
            createdBy: 'operator',
            statementTransaction: statement,
            comparisonSourceName: 'Synthetic comparison',
            reason: 'Statement row missing from ledger.',
        });
        expect(created.action).toBe('add-transaction');
        expect(created.sourceKind).toBe('statement-comparison');
        expect(created.candidate?.id.toString()).toBe('stmt:account-1:DIV-1');
        expect(created.candidate?.cashAmount.amount).toBe(250);
    });
});

describe('proposeMissingSyncTransaction', () => {
    it('builds an add-transaction proposal from a provider transaction', () => {
        const statement = new InvestmentTransaction({
            id: Identifier.create('sync:kite-connect:kite:AB1234:T-1001'),
            accountId: 'account-1',
            instrumentId: 'NSE:SBIN',
            type: InvestmentTransactionType.Purchase,
            cashAmount: new Money(-7505, Currency.INR),
            quantity: 10,
            unitPrice: new Money(750.5, Currency.INR),
            date: new Date('2026-11-20T10:15:30.000Z'),
            recordedAt: new Date('2026-12-01T10:00:00.000Z'),
            externalReference: 'sync:kite-connect:kite:AB1234:T-1001',
        });
        const created = proposeMissingSyncTransaction({
            proposalId: 'proposal-sync-1',
            createdAt,
            createdBy: 'operator',
            candidate: statement,
            providerId: 'kite-connect',
            reason: 'Provider reports a holding the ledger does not have.',
        });
        expect(created.action).toBe('add-transaction');
        expect(created.sourceKind).toBe('provider-sync-reconciliation');
        expect(created.sourceReference).toBe(
            'missing-from-ledger:sync:kite-connect:kite:AB1234:T-1001@kite-connect',
        );
        expect(created.candidate?.id.toString()).toBe('sync:kite-connect:kite:AB1234:T-1001');
    });
});

describe('correction proposal log', () => {
    it('appends proposals, recomputes counts, and round-trips through JSON', () => {
        let log = createLedgerCorrectionProposalLog({
            sourceName: 'Synthetic proposals',
            createdAt,
        });
        log = appendLedgerCorrectionProposalToLog(log, proposal());
        const flagged = createLedgerCorrectionProposal({
            proposalId: 'proposal-2',
            createdAt,
            createdBy: 'operator',
            sourceKind: 'reconciliation-finding',
            sourceReference: 'cash-mismatch',
            action: 'flag-for-review',
            reason: 'Cash differs; needs a human decision.',
        });
        log = appendLedgerCorrectionProposalToLog(log, flagged);
        expect(log.proposalCount).toBe(2);
        expect(log.proposedCount).toBe(2);

        const parsed = parseLedgerCorrectionProposalLog(serializeLedgerCorrectionProposalLog(log));
        expect(parsed.proposalCount).toBe(2);
        expect(parsed.proposals[0]?.candidate?.cashAmount.amount).toBe(250);
        expect(parsed.proposals[0]?.candidate?.id.toString()).toBe('stmt:account-1:DIV-1');
        expect(parsed.proposals[1]?.candidate).toBeUndefined();
    });

    it('refuses a duplicate proposal id in the log', () => {
        const log = appendLedgerCorrectionProposalToLog(
            createLedgerCorrectionProposalLog({ sourceName: 'Synthetic proposals', createdAt }),
            proposal(),
        );
        expect(() => appendLedgerCorrectionProposalToLog(log, proposal())).toThrow(
            'already contains proposal "proposal-1"',
        );
    });

    it('refuses a log whose counts do not match its proposals', () => {
        const log = appendLedgerCorrectionProposalToLog(
            createLedgerCorrectionProposalLog({ sourceName: 'Synthetic proposals', createdAt }),
            proposal(),
        );
        expect(() => {
            validateLedgerCorrectionProposalLog({ ...log, proposedCount: 99 });
        }).toThrow('proposedCount does not match its proposals');
    });

    it('refuses a proposal whose audit history was rewritten', () => {
        const created = proposal();
        const tampered: LedgerCorrectionProposal = {
            ...created,
            history: [
                { at: '2026-03-01T09:00:00.000Z', by: 'operator', action: 'created' },
                { at: '2026-03-01T10:00:00.000Z', by: 'someone-else', action: 'approved' },
            ],
        };
        expect(() => {
            validateLedgerCorrectionProposal(tampered);
        }).toThrow('status does not match the last entry');
    });

    it('refuses history with an applied entry before approval', () => {
        const created = proposal();
        const tampered: LedgerCorrectionProposal = {
            ...created,
            status: 'applied',
            appliedTransactionId: 'stmt:account-1:DIV-1',
            appliedAt: '2026-03-01T11:00:00.000Z',
            history: [
                { at: '2026-03-01T09:00:00.000Z', by: 'operator', action: 'created' },
                { at: '2026-03-01T11:00:00.000Z', by: 'operator', action: 'applied' },
            ],
        };
        expect(() => {
            validateLedgerCorrectionProposal(tampered);
        }).toThrow('cannot be applied before it is approved');
    });

    it('refuses history entries after a terminal action', () => {
        const created = proposal();
        const tampered: LedgerCorrectionProposal = {
            ...created,
            status: 'approved',
            history: [
                { at: '2026-03-01T09:00:00.000Z', by: 'operator', action: 'created' },
                { at: '2026-03-01T10:00:00.000Z', by: 'reviewer', action: 'rejected' },
                { at: '2026-03-01T11:00:00.000Z', by: 'reviewer', action: 'approved' },
            ],
        };
        expect(() => {
            validateLedgerCorrectionProposal(tampered);
        }).toThrow('entries after a terminal action');
    });
});

describe('basis binding and suspected-duplicate apply (Mission 9, sequence 3)', () => {
    it('binds a proposal to its basis transaction and round-trips it', () => {
        const flagged = createLedgerCorrectionProposal({
            proposalId: 'proposal-basis',
            createdAt,
            createdBy: 'operator',
            sourceKind: 'reconciliation-finding',
            sourceReference: 'run:recon-run-1:row:row-1',
            action: 'flag-for-review',
            reason: 'Amount differs from the statement.',
            basisTransactionId: 'tx-1',
            basisFingerprint: '["account-1","instrument-1"]',
        });
        expect(flagged.basisTransactionId).toBe('tx-1');
        const log = appendLedgerCorrectionProposalToLog(
            createLedgerCorrectionProposalLog({ sourceName: 'Synthetic proposals', createdAt }),
            flagged,
        );
        const parsed = parseLedgerCorrectionProposalLog(serializeLedgerCorrectionProposalLog(log));
        expect(parsed.proposals[0]?.basisTransactionId).toBe('tx-1');
        expect(parsed.proposals[0]?.basisFingerprint).toBe('["account-1","instrument-1"]');
    });

    it('refuses a basis id without its fingerprint and vice versa', () => {
        expect(() =>
            createLedgerCorrectionProposal({
                proposalId: 'proposal-basis',
                createdAt,
                createdBy: 'operator',
                sourceKind: 'reconciliation-finding',
                sourceReference: 'run:recon-run-1:row:row-1',
                action: 'flag-for-review',
                reason: 'Amount differs.',
                basisTransactionId: 'tx-1',
            }),
        ).toThrow('must be provided together');
        expect(() => {
            validateLedgerCorrectionProposal({
                ...proposal(),
                basisFingerprint: 'fingerprint-without-id',
            });
        }).toThrow('must be provided together');
    });

    it('applies a suspected duplicate accepted with explicit review', () => {
        const existing = new InvestmentTransaction({
            ...candidate(),
            id: Identifier.create('tx-existing'),
            externalReference: 'div-1',
        });
        const ledger = new InvestmentLedger([existing]);
        const approved = approveLedgerCorrectionProposal(proposal(), {
            by: 'reviewer',
            at: approvedAt,
        });
        expect(() =>
            applyLedgerCorrectionProposal(ledger, approved, {
                sourceName: 'Synthetic proposals',
                importedAt,
                appliedBy: 'reviewer',
            }),
        ).toThrow('not accepted by the ledger import gate');
        const result = applyLedgerCorrectionProposal(ledger, approved, {
            sourceName: 'Synthetic proposals',
            importedAt,
            appliedBy: 'reviewer',
            allowSuspectedDuplicates: true,
            reviewedBy: 'reviewer',
        });
        expect(result.proposal.status).toBe('applied');
        expect(result.appliedTransactionId).toBe('stmt:account-1:DIV-1');
        expect(result.ledger.transactions).toHaveLength(2);
    });
});
