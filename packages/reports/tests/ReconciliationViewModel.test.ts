import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
} from '@pfo/models';

import {
    createReconciliationViewModel,
    parseReconciliationViewModel,
    serializeReconciliationViewModel,
    validateReconciliationViewModel,
    type ReconciliationViewModelInput,
} from '../src/ReconciliationViewModel.js';

const asOf = new Date('2026-03-01T00:00:00.000Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');
const statementWindow = {
    start: new Date('2026-01-01T00:00:00.000Z'),
    end: new Date('2026-02-28T00:00:00.000Z'),
};
const declaredProvenance = {
    sourceKind: 'statement',
    sourceName: 'Synthetic broker statement',
    sourceReference: 'stmt-2026-02',
    asOf: new Date('2026-02-28T00:00:00.000Z'),
} as const;

function account(): InvestmentAccount {
    return new InvestmentAccount(
        Identifier.create('account-1'),
        'Account account-1',
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Synthetic Bank',
    );
}

function instrument(): InvestmentInstrument {
    return new InvestmentInstrument(
        Identifier.create('instrument-1'),
        'Instrument instrument-1',
        InvestmentType.Equity,
        Currency.INR,
        { symbol: 'SYNTH' },
    );
}

function purchase(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
    });
}

function dividend(
    id: string,
    externalReference?: string,
    amount = 250,
    correctionOfTransactionId?: string,
): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(amount, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        ...(externalReference === undefined ? {} : { externalReference }),
        ...(correctionOfTransactionId === undefined
            ? {}
            : {
                  correctionOfTransactionId,
                  provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
              }),
    });
}

interface TamperModel {
    status: string;
    holdingsSectionStatus: string;
    statementSectionStatus: string;
    holdings: Array<Record<string, unknown>>;
    cash: Array<Record<string, unknown>>;
    findings: unknown[];
    matchedPairs: Array<Record<string, unknown>>;
    statementRows: Array<Record<string, unknown>>;
    duplicateCandidates: Array<Record<string, unknown>>;
    summary: Record<string, unknown>;
}

function cloneModel(model: unknown): TamperModel {
    return JSON.parse(JSON.stringify(model)) as TamperModel;
}

/** Ledger: buy 10 @ 100, one 250 dividend. Cash: 500000 - 100000 + 25000. */
function baseInput(
    overrides: Partial<ReconciliationViewModelInput> = {},
): ReconciliationViewModelInput {
    return {
        asOf,
        generatedAt,
        sourceName: 'Synthetic reconciliation view',
        transactions: [purchase('tx-buy'), dividend('tx-div')],
        accounts: [account()],
        instruments: [instrument()],
        valuations: [
            {
                instrumentId: 'instrument-1',
                price: new Money(110, Currency.INR),
                asOf: new Date('2026-02-15T00:00:00.000Z'),
                recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                sourceType: 'manual',
                sourceName: 'Synthetic valuation',
            },
        ],
        declaredHoldings: [
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                quantity: 10,
                costBasisPaise: 100_000,
                currency: Currency.INR,
            },
        ],
        declaredCash: [
            {
                accountId: 'account-1',
                currency: Currency.INR,
                openingBalancePaise: 500_000,
                expectedBalancePaise: 425_000,
            },
        ],
        declaredProvenance,
        ...overrides,
    };
}

describe('WP30-09 reconciliation view-model', () => {
    it('reconciles matched declared vs calculated quantities and cash with provenance', () => {
        const model = createReconciliationViewModel(
            baseInput({
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div')],
                statementWindow,
            }),
        );
        expect(model.status).toBe('reconciled');
        expect(model.holdings).toMatchObject([
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                status: 'matched',
                declaredQuantity: 10,
                calculatedQuantity: 10,
                quantityDifference: 0,
                declaredCostBasisPaise: 100_000,
                calculatedCostBasisPaise: 100_000,
                costBasisDifferencePaise: 0,
                confidence: 'corroborated',
            },
        ]);
        expect(model.cash).toMatchObject([
            {
                status: 'matched',
                openingBalancePaise: 500_000,
                ledgerMovementPaise: -75_000,
                calculatedBalancePaise: 425_000,
                declaredBalancePaise: 425_000,
                differencePaise: 0,
                confidence: 'corroborated',
            },
        ]);
        expect(model.holdings[0]?.declaredProvenance).toEqual({
            sourceKind: 'statement',
            sourceName: 'Synthetic broker statement',
            sourceReference: 'stmt-2026-02',
            asOf: '2026-02-28T00:00:00.000Z',
            recordedAt: null,
        });
        expect(model.calculatedProvenance.sourceKind).toBe('calculated');
        expect(model.matchedPairs).toHaveLength(2);
        expect(model.duplicateCandidates).toEqual([]);
        expect(model.summary.statementMatchedPairCount).toBe(2);
        expect(model.summary.excessDuplicateCandidateCount).toBe(0);
        expect(parseReconciliationViewModel(serializeReconciliationViewModel(model))).toEqual(
            model,
        );
    });

    it('keeps a quantity difference visible with its signed difference and finding', () => {
        const model = createReconciliationViewModel(
            baseInput({
                declaredHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 9,
                        costBasisPaise: 90_000,
                        currency: Currency.INR,
                    },
                ],
            }),
        );
        expect(model.status).toBe('differences-found');
        expect(model.holdings[0]).toMatchObject({
            status: 'difference',
            declaredQuantity: 9,
            calculatedQuantity: 10,
            quantityDifference: 1,
            costBasisDifferencePaise: 10_000,
            confidence: 'conflicting',
        });
        expect(model.findings.map((finding) => finding.kind)).toContain('quantity-mismatch');
        expect(model.summary.differingHoldingCount).toBe(1);
    });

    it('keeps a cash difference visible in integer paise', () => {
        const model = createReconciliationViewModel(
            baseInput({
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 424_000,
                    },
                ],
            }),
        );
        expect(model.status).toBe('differences-found');
        expect(model.cash[0]).toMatchObject({
            status: 'difference',
            calculatedBalancePaise: 425_000,
            declaredBalancePaise: 424_000,
            differencePaise: 1_000,
            confidence: 'conflicting',
        });
        expect(model.findings.map((finding) => finding.kind)).toContain('cash-mismatch');
    });

    it('preserves two legitimate equal dividends via one-to-one consumption', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [purchase('tx-buy'), dividend('tx-div-1'), dividend('tx-div-2')],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [
                    purchase('stmt-buy'),
                    dividend('stmt-div-1'),
                    dividend('stmt-div-2'),
                ],
                statementWindow,
            }),
        );
        // Both equal dividends consumed a counterpart: no excess copy.
        expect(model.matchedPairs).toHaveLength(3);
        expect(model.matchedPairs.map((pair) => pair.ledgerTransactionId).sort()).toEqual([
            'tx-buy',
            'tx-div-1',
            'tx-div-2',
        ]);
        expect(model.summary.excessDuplicateCandidateCount).toBe(0);
        // Identical fields are suspicion only, never a confirmed
        // duplicate, and both records stay preserved for review.
        expect(model.duplicateCandidates).toMatchObject([
            {
                origin: 'within-ledger',
                classification: 'suspected-identical-fields',
                confidence: 'suspected',
                disposition: 'review-required',
                transactionIds: ['tx-div-1', 'tx-div-2'],
            },
        ]);
        expect(model.summary.confirmedDuplicateGroupCount).toBe(0);
        // Both copies were consumed by exact statement matches, so the
        // suspicion is statement-corroborated: visible, but a fully
        // corroborated ledger reconciles.
        expect(model.duplicateCandidates[0]?.statementCorroborated).toBe(true);
        expect(model.duplicateCandidates[0]?.relatedCandidateIds).toEqual([]);
        expect(model.status).toBe('reconciled');
    });

    it('flags exactly one excess copy when the ledger duplicates a statement dividend', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [purchase('tx-buy'), dividend('tx-div-1'), dividend('tx-div-2')],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div-1')],
                statementWindow,
            }),
        );
        expect(model.status).toBe('differences-found');
        const excess = model.duplicateCandidates.filter(
            (candidate) => candidate.origin === 'ledger-excess',
        );
        expect(excess).toHaveLength(1);
        expect(excess[0]).toMatchObject({
            classification: 'excess-equal-copy',
            confidence: 'suspected',
            disposition: 'review-required',
            excessCount: 1,
            amountMinorUnits: 25_000,
            statementCorroborated: false,
        });
        // The excess copy names the consumed counterpart it equals,
        // and the canonical extra-in-ledger row is never discarded.
        expect(['tx-div-1', 'tx-div-2']).toContain(excess[0]?.transactionIds[0]);
        expect(['tx-div-1', 'tx-div-2']).toContain(excess[0]?.consumedCounterpartTransactionId);
        expect(excess[0]?.transactionIds[0]).not.toBe(excess[0]?.consumedCounterpartTransactionId);
        expect(model.statementRows.map((row) => row.kind)).toContain('extra-in-ledger');
        // The within-ledger group and the excess candidate describe the
        // same copy and cross-reference each other, never double-count.
        const within = model.duplicateCandidates.find(
            (candidate) => candidate.origin === 'within-ledger',
        );
        expect(within).toBeDefined();
        expect(excess[0]?.relatedCandidateIds).toEqual([within?.candidateId]);
        expect(within?.relatedCandidateIds).toEqual([excess[0]?.candidateId]);
        expect(within?.statementCorroborated).toBe(false);
    });

    it('flags an excess statement copy when the statement duplicates a ledger dividend', () => {
        const model = createReconciliationViewModel(
            baseInput({
                statementTransactions: [
                    purchase('stmt-buy'),
                    dividend('stmt-div-1'),
                    dividend('stmt-div-2'),
                ],
                statementWindow,
            }),
        );
        const excess = model.duplicateCandidates.filter(
            (candidate) => candidate.origin === 'statement-excess',
        );
        expect(excess).toHaveLength(1);
        expect(excess[0]?.consumedCounterpartTransactionId).toBe(
            excess[0]?.transactionIds[0] === 'stmt-div-1' ? 'stmt-div-2' : 'stmt-div-1',
        );
        expect(model.statementRows.map((row) => row.kind)).toContain('missing-from-ledger');
    });

    it('confirms a true duplicate identity without removing either record', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-1', 'DIV-REF-1'),
                    dividend('tx-div-2', 'DIV-REF-1'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
            }),
        );
        expect(model.duplicateCandidates).toMatchObject([
            {
                origin: 'within-ledger',
                classification: 'duplicate-external-reference',
                confidence: 'confirmed',
                disposition: 'review-required',
                transactionIds: ['tx-div-1', 'tx-div-2'],
                excessCount: 1,
            },
        ]);
        expect(model.summary.confirmedDuplicateGroupCount).toBe(1);
        expect(model.status).toBe('differences-found');
    });

    it('treats a missing statement as incomplete with null declared values, never zero', () => {
        const model = createReconciliationViewModel(
            baseInput({
                declaredHoldings: null,
                declaredCash: null,
                declaredProvenance: null,
                statementTransactions: null,
            }),
        );
        expect(model.status).toBe('incomplete');
        expect(model.holdingsSectionStatus).toBe('declared-missing');
        expect(model.cashSectionStatus).toBe('declared-missing');
        expect(model.statementSectionStatus).toBe('statement-missing');
        expect(model.holdings[0]).toMatchObject({
            status: 'declared-missing',
            declaredQuantity: null,
            calculatedQuantity: 10,
            quantityDifference: null,
            declaredCostBasisPaise: null,
            confidence: 'unknown',
        });
        expect(model.cash[0]).toMatchObject({
            status: 'declared-missing',
            openingBalancePaise: null,
            ledgerMovementPaise: -75_000,
            calculatedBalancePaise: null,
            declaredBalancePaise: null,
            differencePaise: null,
        });
        expect(model.findings.map((finding) => finding.kind)).toEqual(
            expect.arrayContaining(['declared-holding-missing', 'declared-cash-missing']),
        );
        // Uncompared sections report null counts, not zero.
        expect(model.summary.statementMatchedPairCount).toBeNull();
        expect(model.summary.statementDifferenceCount).toBeNull();
        expect(model.summary.excessDuplicateCandidateCount).toBeNull();
        expect(model.declaredProvenance).toBeNull();
    });

    it('distinguishes an explicitly empty statement from a missing one', () => {
        const model = createReconciliationViewModel(
            baseInput({ declaredHoldings: [], declaredCash: [] }),
        );
        expect(model.status).toBe('differences-found');
        expect(model.holdings[0]).toMatchObject({
            status: 'calculated-only',
            declaredQuantity: null,
            calculatedQuantity: 10,
            quantityDifference: null,
            confidence: 'calculated-only',
        });
        expect(model.cash[0]).toMatchObject({
            status: 'calculated-only',
            declaredBalancePaise: null,
            differencePaise: null,
        });
    });

    it('shows a declared-only holding with a null calculated side, not zero', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [],
                declaredCash: [],
            }),
        );
        expect(model.holdings[0]).toMatchObject({
            status: 'declared-only',
            declaredQuantity: 10,
            calculatedQuantity: null,
            quantityDifference: null,
            declaredCostBasisPaise: 100_000,
            calculatedCostBasisPaise: null,
            confidence: 'declared-only',
        });
        expect(model.findings.map((finding) => finding.kind)).toContain(
            'unexpected-expected-holding',
        );
    });

    it('fails closed on invalid input instead of producing a partial model', () => {
        expect(() =>
            createReconciliationViewModel(
                baseInput({
                    declaredHoldings: undefined as unknown as null,
                }),
            ),
        ).toThrow(/must be supplied explicitly/);
        expect(() =>
            createReconciliationViewModel(
                baseInput({ statementTransactions: [dividend('stmt-div')] }),
            ),
        ).toThrow(/statementWindow/);
        expect(() =>
            createReconciliationViewModel(baseInput({ declaredProvenance: null })),
        ).toThrow(/declaredProvenance/);
        expect(() =>
            createReconciliationViewModel(
                baseInput({
                    declaredProvenance: {
                        sourceKind: 'carrier-pigeon' as never,
                        sourceName: 'Synthetic',
                    },
                }),
            ),
        ).toThrow(/sourceKind/);
        expect(() =>
            createReconciliationViewModel(baseInput({ asOf: new Date('not-a-date') })),
        ).toThrow(/asOf/);
        expect(() =>
            createReconciliationViewModel(
                baseInput({
                    statementTransactions: [dividend('stmt-div')],
                    statementWindow: {
                        start: new Date('2026-03-01T00:00:00.000Z'),
                        end: new Date('2026-01-01T00:00:00.000Z'),
                    },
                }),
            ),
        ).toThrow(/must not be after/);
    });

    it('rejects a tampered model that turns missing into zero or hides findings', () => {
        const model = createReconciliationViewModel(
            baseInput({
                declaredHoldings: null,
                declaredCash: null,
                declaredProvenance: null,
                statementTransactions: null,
            }),
        );
        const zeroed = JSON.parse(serializeReconciliationViewModel(model)) as {
            holdings: Array<Record<string, unknown>>;
        };
        (zeroed.holdings[0] as Record<string, unknown>)['declaredQuantity'] = 0;
        expect(() => {
            validateReconciliationViewModel(zeroed);
        }).toThrow(/missing is not zero/);

        const relabelled = JSON.parse(serializeReconciliationViewModel(model)) as Record<
            string,
            unknown
        >;
        relabelled['status'] = 'reconciled';
        expect(() => {
            validateReconciliationViewModel(relabelled);
        }).toThrow(/status/);
    });

    it('derives no excess copy from an amount-mismatch pair', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-1', 'DIV-1'),
                    dividend('tx-div-2', 'DIV-1'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div', 'DIV-1', 300)],
                statementWindow,
            }),
        );
        expect(model.matchedPairs.map((pair) => pair.kind)).toContain('amount-mismatch');
        // The consumed statement row was not equal, so the identical
        // extra ledger copy is an ordinary extra, not an excess copy.
        expect(model.summary.excessDuplicateCandidateCount).toBe(0);
        expect(model.statementRows.map((row) => row.kind)).toContain('extra-in-ledger');
    });

    it('derives no excess copy from a suspected-match pair', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-1', 'DIV-1'),
                    dividend('tx-div-2', 'DIV-1'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div', ' div-1 ')],
                statementWindow,
            }),
        );
        expect(model.matchedPairs.map((pair) => pair.kind)).toContain('suspected-match');
        expect(model.summary.excessDuplicateCandidateCount).toBe(0);
        expect(model.statementRows.map((row) => row.kind)).toContain('extra-in-ledger');
    });

    it('flags an excess copy equal only after correction netting, with correction ids', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-basis', undefined, 300),
                    dividend('tx-div-correction', undefined, -50, 'tx-div-basis'),
                    dividend('tx-div-excess'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div')],
                statementWindow,
            }),
        );
        const pair = model.matchedPairs.find(
            (candidate) =>
                candidate.kind === 'matched' && candidate.ledgerTransactionId === 'tx-div-basis',
        );
        expect(pair?.ledgerCorrectionTransactionIds).toEqual(['tx-div-correction']);
        expect(pair?.statementCorrectionTransactionIds).toEqual([]);
        const excess = model.duplicateCandidates.filter(
            (candidate) => candidate.origin === 'ledger-excess',
        );
        expect(excess).toHaveLength(1);
        expect(excess[0]?.transactionIds).toEqual(['tx-div-excess']);
        expect(excess[0]?.consumedCounterpartTransactionId).toBe('tx-div-basis');
        expect(excess[0]?.amountMinorUnits).toBe(25_000);
    });

    it('does not flag a raw-identical basis whose net unit differs', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-basis'),
                    dividend('tx-div-correction', undefined, -50, 'tx-div-basis'),
                    dividend('tx-div-extra'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 445_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div', undefined, 200)],
                statementWindow,
            }),
        );
        expect(model.summary.excessDuplicateCandidateCount).toBe(0);
        expect(model.statementRows.map((row) => row.kind)).toContain('extra-in-ledger');
    });

    it('flags a statement excess equal to a correction-netted statement unit', () => {
        const model = createReconciliationViewModel(
            baseInput({
                statementTransactions: [
                    purchase('stmt-buy'),
                    dividend('stmt-div-basis', undefined, 300),
                    dividend('stmt-div-correction', undefined, -50, 'stmt-div-basis'),
                    dividend('stmt-div-excess'),
                ],
                statementWindow,
            }),
        );
        const pair = model.matchedPairs.find(
            (candidate) => candidate.statementTransactionId === 'stmt-div-basis',
        );
        expect(pair?.statementCorrectionTransactionIds).toEqual(['stmt-div-correction']);
        const excess = model.duplicateCandidates.filter(
            (candidate) => candidate.origin === 'statement-excess',
        );
        expect(excess).toHaveLength(1);
        expect(excess[0]?.transactionIds).toEqual(['stmt-div-excess']);
        expect(excess[0]?.consumedCounterpartTransactionId).toBe('stmt-div-basis');
    });

    it('states a non-whole minor-unit candidate amount as null, never rounded', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-1', undefined, 250.001),
                    dividend('tx-div-2', undefined, 250.001),
                ],
            }),
        );
        const within = model.duplicateCandidates.find(
            (candidate) => candidate.origin === 'within-ledger',
        );
        expect(within?.amountMinorUnits).toBeNull();
        expect(model.findings.map((finding) => finding.kind)).toContain('non-whole-paise-amount');
    });

    it('rejects tampering that hides row differences behind deleted findings', () => {
        const model = createReconciliationViewModel(
            baseInput({
                declaredHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 9,
                        costBasisPaise: 90_000,
                        currency: Currency.INR,
                    },
                ],
            }),
        );
        const hidden = cloneModel(model);
        hidden.findings = [];
        hidden.summary['findingCount'] = 0;
        hidden.status = 'reconciled';
        expect((): void => {
            validateReconciliationViewModel(hidden);
        }).toThrow(/status/);

        const cashModel = createReconciliationViewModel(
            baseInput({
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 424_000,
                    },
                ],
            }),
        );
        const hiddenCash = cloneModel(cashModel);
        hiddenCash.findings = [];
        hiddenCash.summary['findingCount'] = 0;
        hiddenCash.status = 'reconciled';
        expect((): void => {
            validateReconciliationViewModel(hiddenCash);
        }).toThrow(/status/);
    });

    it('rejects row vocabulary, arithmetic and null-pattern tampering', () => {
        const model = createReconciliationViewModel(
            baseInput({
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div')],
                statementWindow,
            }),
        );
        const mutations: Array<(draft: TamperModel) => void> = [
            (draft): void => {
                draft.holdings[0]['status'] = 'banana';
            },
            (draft): void => {
                draft.holdings[0]['confidence'] = 'banana';
            },
            (draft): void => {
                draft.cash[0]['status'] = 'banana';
            },
            (draft): void => {
                draft.cash[0]['confidence'] = 'suspected';
            },
            (draft): void => {
                draft.holdings[0]['costBasisDifferencePaise'] = 1;
            },
            (draft): void => {
                draft.holdings[0]['declaredCostBasisPaise'] = 99_999;
            },
            (draft): void => {
                draft.holdings[0]['declaredQuantity'] = null;
            },
            (draft): void => {
                draft.cash[0]['declaredBalancePaise'] = null;
            },
            (draft): void => {
                draft.holdingsSectionStatus = 'banana';
            },
            (draft): void => {
                draft.statementSectionStatus = 'banana';
            },
        ];
        for (const mutate of mutations) {
            const draft = cloneModel(model);
            mutate(draft);
            expect((): void => {
                validateReconciliationViewModel(draft);
            }).toThrow(RangeError);
        }
        const declaredOnly = createReconciliationViewModel(
            baseInput({ transactions: [], declaredCash: [] }),
        );
        const zeroed = cloneModel(declaredOnly);
        zeroed.holdings[0]['calculatedQuantity'] = 0;
        expect((): void => {
            validateReconciliationViewModel(zeroed);
        }).toThrow(RangeError);
    });

    it('rejects matched-pair tampering that disagrees with statement rows', () => {
        const model = createReconciliationViewModel(
            baseInput({
                transactions: [
                    purchase('tx-buy'),
                    dividend('tx-div-basis', undefined, 300),
                    dividend('tx-div-correction', undefined, -50, 'tx-div-basis'),
                ],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 425_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div')],
                statementWindow,
            }),
        );
        const mutations: Array<(draft: TamperModel) => void> = [
            (draft): void => {
                draft.matchedPairs[1]['ledgerPaise'] = 24_000;
                draft.matchedPairs[1]['differencePaise'] = 1_000;
            },
            (draft): void => {
                draft.matchedPairs[1]['ledgerCorrectionTransactionIds'] = [];
            },
            (draft): void => {
                draft.matchedPairs[1]['kind'] = 'amount-mismatch';
            },
            (draft): void => {
                draft.matchedPairs[1]['confidence'] = 'suspected';
            },
            (draft): void => {
                draft.matchedPairs = draft.matchedPairs.slice(0, 1);
                draft.summary['statementMatchedPairCount'] = 1;
            },
            (draft): void => {
                draft.statementRows[1]['kind'] = 'banana';
            },
        ];
        for (const mutate of mutations) {
            const draft = cloneModel(model);
            mutate(draft);
            expect((): void => {
                validateReconciliationViewModel(draft);
            }).toThrow(RangeError);
        }
    });

    it('rejects corroboration and cross-reference tampering', () => {
        const corroborated = createReconciliationViewModel(
            baseInput({
                transactions: [purchase('tx-buy'), dividend('tx-div-1'), dividend('tx-div-2')],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [
                    purchase('stmt-buy'),
                    dividend('stmt-div-1'),
                    dividend('stmt-div-2'),
                ],
                statementWindow,
            }),
        );
        const downgraded = cloneModel(corroborated);
        downgraded.duplicateCandidates[0]['statementCorroborated'] = false;
        expect((): void => {
            validateReconciliationViewModel(downgraded);
        }).toThrow(/statementCorroborated/);

        const excessModel = createReconciliationViewModel(
            baseInput({
                transactions: [purchase('tx-buy'), dividend('tx-div-1'), dividend('tx-div-2')],
                declaredCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 450_000,
                    },
                ],
                statementTransactions: [purchase('stmt-buy'), dividend('stmt-div-1')],
                statementWindow,
            }),
        );
        const unlinked = cloneModel(excessModel);
        for (const candidate of unlinked.duplicateCandidates) {
            candidate['relatedCandidateIds'] = [];
        }
        expect((): void => {
            validateReconciliationViewModel(unlinked);
        }).toThrow(/relatedCandidateIds/);
        const falselyCorroborated = cloneModel(excessModel);
        for (const candidate of falselyCorroborated.duplicateCandidates) {
            candidate['statementCorroborated'] = true;
        }
        falselyCorroborated.status = 'reconciled';
        expect((): void => {
            validateReconciliationViewModel(falselyCorroborated);
        }).toThrow(RangeError);
    });

    it('is deterministic for the same inputs', () => {
        const input = baseInput({
            statementTransactions: [purchase('stmt-buy'), dividend('stmt-div')],
            statementWindow,
        });
        expect(createReconciliationViewModel(input)).toEqual(createReconciliationViewModel(input));
    });
});
