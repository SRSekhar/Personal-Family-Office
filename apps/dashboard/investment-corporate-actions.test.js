import { describe, expect, it } from 'vitest';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';
import {
    appendStoredCorporateAction,
    checkDividendCredit,
    checkSplitRepresentability,
    corporateActionApplicationState,
    corporateActionEvidenceLabel,
    createStoredCorporateAction,
    deriveEvidenceKind,
    dividendDoubleCountWarnings,
    instrumentSymbolHistory,
    isApplicableCorporateActionType,
    openLotsForInstrument,
    partitionedCorporateActions,
    partitionStoredCorporateActionsForPortfolio,
    readStoredCorporateActions,
    resolveCorporateActionEvents,
    resolveInstrumentSymbolAsOf,
    unappliedCorporateActionListWarnings,
    unappliedCorporateActionWarnings,
    storedCorporateActionToPortfolioAction,
    transitionStoredCorporateAction,
    validateInvestmentCorporateActions,
    validateStoredCorporateAction,
    validateStoredCorporateActionCollection,
    validateStoredCorporateActionSet,
} from './investment-corporate-actions.js';

function splitInput(overrides = {}) {
    return {
        id: 'evidence-split-1',
        eventId: 'event-split-1',
        instrumentId: 'INFY',
        type: 'split',
        effectiveAt: '2026-02-01T00:00:00.000Z',
        availableAt: '2026-01-15T00:00:00.000Z',
        recordedAt: '2026-01-16T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'nse-circular-2026-0115',
        factor: 2,
        by: 'test-operator',
        ...overrides,
    };
}

function dividendInput(overrides = {}) {
    return {
        id: 'evidence-dividend-1',
        eventId: 'event-dividend-1',
        instrumentId: 'INFY',
        type: 'dividend',
        effectiveAt: '2026-03-01T00:00:00.000Z',
        availableAt: '2026-02-20T00:00:00.000Z',
        recordedAt: '2026-02-21T00:00:00.000Z',
        sourceKind: 'provider',
        sourceEvidenceId: 'provider-feed-2026-0220',
        amountPerShareMinorUnits: 500,
        by: 'test-operator',
        ...overrides,
    };
}

function bonusInput(overrides = {}) {
    return {
        id: 'evidence-bonus-1',
        eventId: 'event-bonus-1',
        instrumentId: 'INFY',
        type: 'bonus',
        effectiveAt: '2026-02-01T00:00:00.000Z',
        availableAt: '2026-01-15T00:00:00.000Z',
        recordedAt: '2026-01-16T00:00:00.000Z',
        sourceKind: 'exchange',
        sourceEvidenceId: 'nse-circular-2026-0115',
        factor: 1,
        by: 'test-operator',
        ...overrides,
    };
}

function validBonus(overrides = {}) {
    return transitionStoredCorporateAction(createStoredCorporateAction(bonusInput(overrides)), {
        to: 'valid',
        by: 'test-operator',
        at: '2026-01-17T00:00:00.000Z',
    });
}

function validSplit(overrides = {}) {
    return transitionStoredCorporateAction(createStoredCorporateAction(splitInput(overrides)), {
        to: 'valid',
        by: 'test-operator',
        at: '2026-01-17T00:00:00.000Z',
    });
}

describe('investment-corporate-actions mirror (Mission 9, C1)', () => {
    it('creates a pending split record with verified evidence and an audited created entry', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(record.validationStatus).toBe('pending');
        expect(record.evidenceKind).toBe('verified');
        expect(record.history).toEqual([
            { action: 'created', at: '2026-01-16T00:00:00.000Z', by: 'test-operator' },
        ]);
        expect(validateStoredCorporateAction(record)).toEqual(record);
    });

    it('creates a dividend record with caller-assumption evidence from a user-supplied source', () => {
        const record = createStoredCorporateAction(
            dividendInput({ sourceKind: 'user-supplied', sourceEvidenceId: 'user-note-1' }),
        );
        expect(record.evidenceKind).toBe('caller-assumption');
        expect(record.amountPerShareMinorUnits).toBe(500);
        expect(record.factor).toBeUndefined();
    });

    it('derives evidence kind from the source alone', () => {
        expect(deriveEvidenceKind('exchange', 'nse-circular-1')).toBe('verified');
        expect(deriveEvidenceKind('issuer', 'notice-1')).toBe('verified');
        expect(deriveEvidenceKind('user-supplied', 'note-1')).toBe('caller-assumption');
        expect(deriveEvidenceKind('exchange', '   ')).toBe('caller-assumption');
    });

    it('labels evidence verified only when externally sourced and valid', () => {
        expect(corporateActionEvidenceLabel(validSplit())).toBe('verified');
        expect(corporateActionEvidenceLabel(createStoredCorporateAction(splitInput()))).toBe(
            'pending-validation',
        );
        const assumption = createStoredCorporateAction(
            splitInput({ sourceKind: 'user-supplied', sourceEvidenceId: 'note-1' }),
        );
        const confirmed = transitionStoredCorporateAction(assumption, {
            to: 'valid',
            by: 'test-operator',
            at: '2026-01-17T00:00:00.000Z',
        });
        expect(corporateActionEvidenceLabel(confirmed)).toBe('caller-assumption');
    });

    it('rejects a split factor of 1 and a non-integer dividend amount', () => {
        expect(() => createStoredCorporateAction(splitInput({ factor: 1 }))).toThrow(
            /not 1/,
        );
        expect(() =>
            createStoredCorporateAction(dividendInput({ amountPerShareMinorUnits: 500.5 })),
        ).toThrow(/positive integer number of paise/);
    });

    it('stores a bonus record: factor is additional shares per 1 held, 1 allowed for 1:1', () => {
        const record = createStoredCorporateAction(bonusInput());
        expect(record.type).toBe('bonus');
        expect(record.factor).toBe(1);
        expect(record.amountPerShareMinorUnits).toBeUndefined();
        expect(validateStoredCorporateAction(record)).toEqual(record);
        expect(isApplicableCorporateActionType('bonus')).toBe(true);
        expect(corporateActionApplicationState(validBonus())).toBe('applicable');
        // A fractional ratio (1 for 2 held) is equally valid evidence.
        expect(createStoredCorporateAction(bonusInput({ factor: 0.5 })).factor).toBe(0.5);
    });

    it('rejects a bonus without a finite positive factor, or with amount/symbol fields', () => {
        for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
            expect(() => createStoredCorporateAction(bonusInput({ factor }))).toThrow(
                /additional shares per 1 share held/,
            );
        }
        expect(() =>
            createStoredCorporateAction(bonusInput({ amountPerShareMinorUnits: 500 })),
        ).toThrow(/must not carry amountPerShareMinorUnits/);
        expect(() =>
            createStoredCorporateAction(bonusInput({ previousSymbol: 'INFY', newSymbol: 'INFYNEW' })),
        ).toThrow(/symbol fields belong to symbol-change/);
    });

    it('rejects numeric fields on unmodelled types and availableAt after recordedAt', () => {
        expect(() =>
            createStoredCorporateAction(splitInput({ type: 'merger' })),
        ).toThrow(/must not carry a numeric field/);
        expect(() =>
            createStoredCorporateAction(
                splitInput({ availableAt: '2026-01-17T00:00:00.000Z' }),
            ),
        ).toThrow(/must not be later than recordedAt/);
    });

    it('rejects an evidenceKind that does not match the source derivation', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(() =>
            validateStoredCorporateAction({ ...record, evidenceKind: 'caller-assumption' }),
        ).toThrow(/must be verified for its sourceKind/);
    });

    it('confirms pending to valid and refuses a transition out of invalid', () => {
        const confirmed = validSplit();
        expect(confirmed.validationStatus).toBe('valid');
        expect(confirmed.history).toHaveLength(2);
        expect(confirmed.history[1].action).toBe('confirmed');
        const invalid = transitionStoredCorporateAction(createStoredCorporateAction(splitInput()), {
            to: 'invalid',
            by: 'test-operator',
            at: '2026-01-17T00:00:00.000Z',
            note: 'No such split was announced.',
        });
        expect(() =>
            transitionStoredCorporateAction(invalid, {
                to: 'valid',
                by: 'test-operator',
                at: '2026-01-18T00:00:00.000Z',
            }),
        ).toThrow(/cannot move from invalid to valid/);
    });

    it('refuses duplicate evidence ids and exact duplicate evidence in a collection', () => {
        const first = validSplit();
        const sameId = createStoredCorporateAction(splitInput({ eventId: 'event-other' }));
        expect(() => validateStoredCorporateActionCollection([first, sameId])).toThrow(
            /duplicate evidence id/,
        );
        const duplicate = createStoredCorporateAction(splitInput({ id: 'evidence-split-2' }));
        expect(() => appendStoredCorporateAction([first], duplicate)).toThrow(
            /the same evidence twice/,
        );
    });

    it('resolves the latest correction and refuses an ambiguous tied correction', () => {
        const original = validSplit();
        const correction = transitionStoredCorporateAction(
            createStoredCorporateAction(
                splitInput({
                    id: 'evidence-split-2',
                    factor: 3,
                    recordedAt: '2026-01-20T00:00:00.000Z',
                }),
            ),
            { to: 'valid', by: 'test-operator', at: '2026-01-21T00:00:00.000Z' },
        );
        const resolved = resolveCorporateActionEvents([original, correction]);
        expect(resolved.get('event-split-1').factor).toBe(3);
        const ambiguous = createStoredCorporateAction(
            splitInput({ id: 'evidence-split-3', factor: 4 }),
        );
        expect(() =>
            resolveCorporateActionEvents([original, ambiguous]),
        ).toThrow(/ambiguous correction/);
    });

    it('resolves only the versions recorded by an as-of time', () => {
        const original = validSplit();
        const correction = transitionStoredCorporateAction(
            createStoredCorporateAction(
                splitInput({
                    id: 'evidence-split-2',
                    factor: 3,
                    recordedAt: '2026-01-20T00:00:00.000Z',
                }),
            ),
            { to: 'valid', by: 'test-operator', at: '2026-01-21T00:00:00.000Z' },
        );
        const before = resolveCorporateActionEvents([original, correction], {
            asOf: '2026-01-18T00:00:00.000Z',
        });
        expect(before.get('event-split-1').factor).toBe(2);
    });

    it('reports set defects without adjusting anything', () => {
        const report = validateStoredCorporateActionSet(
            [validSplit(), { ...splitInput({ id: 'bad' }), factor: 0 }, validSplit()],
            { knownInstrumentIds: ['INFY'], asOf: '2026-12-06T00:00:00.000Z' },
        );
        expect(report.valid).toBe(false);
        expect(report.defects.map((defect) => defect.code)).toContain('malformed-evidence');
        expect(report.defects.map((defect) => defect.code)).toContain('duplicate-evidence-id');
        expect(report.summary).toMatch(/Nothing was adjusted/);
    });

    it('validates a backup payload collection and rejects a malformed record in it', () => {
        const validated = validateInvestmentCorporateActions({
            investmentCorporateActions: [validSplit()],
        });
        expect(validated.investmentCorporateActions).toHaveLength(1);
        expect(() =>
            validateInvestmentCorporateActions({
                investmentCorporateActions: [{ ...validSplit(), factor: 1 }],
            }),
        ).toThrow(/not 1/);
        expect(() => validateInvestmentCorporateActions({ investmentCorporateActions: {} })).toThrow(
            /must be an array/,
        );
    });

    it('guards a split at the action site: whole shares and whole paise or refusal', () => {
        expect(checkSplitRepresentability([{ quantity: 10, unitCost: 100 }], 2)).toEqual({
            ok: true,
            refusals: [],
        });
        // ₹100 / 3 = ₹33.333...: the unit cost is not whole paise.
        const paise = checkSplitRepresentability([{ quantity: 10, unitCost: 100 }], 3);
        expect(paise.ok).toBe(false);
        expect(paise.refusals.join(' ')).toMatch(/residual of .* paise/);
        // 10 shares at 1/3: 3.333... shares, not whole.
        const shares = checkSplitRepresentability([{ quantity: 10, unitCost: 100 }], 1 / 3);
        expect(shares.ok).toBe(false);
        expect(shares.refusals.join(' ')).toMatch(/residual of .* shares/);
    });

    it('guards a dividend credit on the whole-paise integer path', () => {
        expect(checkDividendCredit(15, 500)).toEqual({
            ok: true,
            creditPaise: 7500,
            residualPaise: 0,
        });
        const refused = checkDividendCredit(0.5, 101);
        expect(refused.ok).toBe(false);
        // 0.5 shares x 101 paise = 50.5 paise: half a paise from a whole
        // paise (the sign depends on the rounding direction; the
        // magnitude is the residual the refusal must expose).
        expect(Math.abs(refused.residualPaise)).toBeCloseTo(0.5, 10);
    });

    it('replays open lots FIFO for the split guard', () => {
        // Buy 10 @ ₹100, buy 10 @ ₹120, sell 5: the sale consumes the
        // first lot, leaving 5 @ ₹100 and 10 @ ₹120.
        const transactions = [
            {
                instrumentId: 'INFY',
                type: 'Purchase',
                date: '2026-01-05T00:00:00.000Z',
                recordedAt: '2026-01-05T00:00:00.000Z',
                quantity: 10,
                unitPrice: { amount: 100, currency: 'INR' },
            },
            {
                instrumentId: 'INFY',
                type: 'Purchase',
                date: '2026-01-10T00:00:00.000Z',
                recordedAt: '2026-01-10T00:00:00.000Z',
                quantity: 10,
                unitPrice: { amount: 120, currency: 'INR' },
            },
            {
                instrumentId: 'INFY',
                type: 'Sale',
                date: '2026-01-15T00:00:00.000Z',
                recordedAt: '2026-01-15T00:00:00.000Z',
                quantity: 5,
                unitPrice: { amount: 130, currency: 'INR' },
            },
        ];
        const lots = openLotsForInstrument(
            transactions,
            'INFY',
            new Date('2026-11-30T00:00:00.000Z'),
        );
        expect(lots).toEqual([
            { quantity: 5, unitCost: 100 },
            { quantity: 10, unitCost: 120 },
        ]);
        // A later purchase is invisible before its date.
        const early = openLotsForInstrument(
            transactions,
            'INFY',
            new Date('2026-01-07T00:00:00.000Z'),
        );
        expect(early).toEqual([{ quantity: 10, unitCost: 100 }]);
    });
});

describe('investment-corporate-actions backup round-trip (Mission 9, C1)', () => {
    // The acceptance ledger in dashboard form (buy 10 @ ₹100, sell 5 @
    // ₹70, valued at ₹60) plus the two valid evidence records. A v16
    // backup must carry the evidence through validation unchanged,
    // and a malformed record must reject the whole backup — never a
    // partial import.
    function v16Payload(overrides = {}) {
        return {
            schemaVersion: 16,
            currency: 'INR',
            exportedAt: '2026-11-30T00:00:00.000Z',
            records: [],
            goals: [],
            cashFlowEntries: [],
            budgets: [],
            historicalSnapshots: [],
            investmentAccounts: [
                {
                    id: 'account-1',
                    name: 'Brokerage',
                    institution: 'Example',
                    type: 'Brokerage',
                    currency: 'INR',
                },
            ],
            investmentInstruments: [
                {
                    id: 'INFY',
                    name: 'Example Equity',
                    type: 'Equity',
                    currency: 'INR',
                    symbol: 'EXAMPLE',
                    exchange: 'NSE',
                },
            ],
            investmentTransactions: [
                {
                    id: 'tx-buy',
                    accountId: 'account-1',
                    instrumentId: 'INFY',
                    type: 'Purchase',
                    date: '2026-01-05T00:00:00.000Z',
                    recordedAt: '2026-01-05T00:00:00.000Z',
                    cashAmount: { amount: -1000, currency: 'INR' },
                    quantity: 10,
                    unitPrice: { amount: 100, currency: 'INR' },
                },
                {
                    id: 'tx-sell',
                    accountId: 'account-1',
                    instrumentId: 'INFY',
                    type: 'Sale',
                    date: '2026-02-15T00:00:00.000Z',
                    recordedAt: '2026-02-15T00:00:00.000Z',
                    cashAmount: { amount: 350, currency: 'INR' },
                    quantity: 5,
                    unitPrice: { amount: 70, currency: 'INR' },
                },
            ],
            investmentValuations: [
                {
                    instrumentId: 'INFY',
                    price: { amount: 60, currency: 'INR' },
                    asOf: '2026-11-30T00:00:00.000Z',
                    recordedAt: '2026-11-30T00:00:00.000Z',
                    sourceType: 'manual',
                    sourceName: 'User-entered valuation',
                },
            ],
            investmentCashAccounts: [],
            investmentCashMovements: [],
            investmentCashTransfers: [],
            investmentCashStatements: [],
            investmentAllocationPolicies: [],
            investmentConcentrationPolicies: [],
            investmentExposureClassifications: [],
            investmentExposurePolicies: [],
            investmentDrawdownSnapshots: [],
            investmentDrawdownCalendars: [],
            investmentStatementEvidence: [],
            familyMembers: [],
            familyInstitutions: [],
            familyAccounts: [],
            familyManualHoldings: [],
            familyLiabilities: [],
            ledgerImportTemplates: [],
            ledgerPendingReviewQueue: [],
            ledgerReconciliationHistory: [],
            investmentCorporateActions: [
                validSplit(),
                transitionStoredCorporateAction(
                    createStoredCorporateAction(dividendInput()),
                    { to: 'valid', by: 'test-operator', at: '2026-02-22T00:00:00.000Z' },
                ),
            ],
            accountLinks: [],
            ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [],
            investmentLedgerImportOutcomes: [],
            ...overrides,
        };
    }

    it('carries valid evidence through a v16 backup unchanged', () => {
        const validated = validateBackupPayload(v16Payload(), 'INR');
        expect(validated.investmentCorporateActions).toHaveLength(2);
        expect(validated.investmentCorporateActions.map((record) => record.id)).toEqual([
            'evidence-split-1',
            'evidence-dividend-1',
        ]);
        expect(validated.investmentCorporateActions[0].validationStatus).toBe('valid');
        expect(validated.investmentCorporateActions[1].amountPerShareMinorUnits).toBe(500);
        const summary = summarizeValidatedBackup(validated);
        expect(summary.investmentCorporateActionCount).toBe(2);
        expect(summary.includesInvestmentCorporateActions).toBe(true);
    });

    it('rejects a v16 backup carrying a malformed evidence record', () => {
        expect(() =>
            validateBackupPayload(
                v16Payload({
                    investmentCorporateActions: [{ ...validSplit(), factor: 1 }],
                }),
                'INR',
            ),
        ).toThrow(/not 1/);
        expect(() =>
            validateBackupPayload(
                v16Payload({
                    investmentCorporateActions: [validSplit(), validSplit()],
                }),
                'INR',
            ),
        ).toThrow(/duplicate evidence id/);
    });
});

describe('stored corporate actions resolve to portfolio projection inputs (Mission 9, C1/S2)', () => {
    function validDividend(overrides = {}) {
        return transitionStoredCorporateAction(createStoredCorporateAction(dividendInput(overrides)), {
            to: 'valid',
            by: 'test-operator',
            at: '2026-02-22T00:00:00.000Z',
        });
    }

    function rightsInput(overrides = {}) {
        return {
            id: 'evidence-rights-1',
            eventId: 'event-rights-1',
            instrumentId: 'INFY',
            type: 'rights',
            effectiveAt: '2026-02-01T00:00:00.000Z',
            availableAt: '2026-01-15T00:00:00.000Z',
            recordedAt: '2026-01-16T00:00:00.000Z',
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-2026-0115',
            by: 'test-operator',
            ...overrides,
        };
    }

    it('maps a valid split and a valid dividend to mirror actions', () => {
        expect(storedCorporateActionToPortfolioAction(validSplit())).toEqual({
            instrumentId: 'INFY',
            kind: 'split',
            ratio: 2,
            date: '2026-02-01T00:00:00.000Z',
            recordedAt: '2026-01-16T00:00:00.000Z',
            eventId: 'event-split-1',
            evidenceId: 'evidence-split-1',
        });
        expect(storedCorporateActionToPortfolioAction(validDividend())).toEqual({
            instrumentId: 'INFY',
            kind: 'dividend',
            amountPerShareMinorUnits: 500,
            date: '2026-03-01T00:00:00.000Z',
            recordedAt: '2026-02-21T00:00:00.000Z',
            eventId: 'event-dividend-1',
            evidenceId: 'evidence-dividend-1',
        });
    });

    it('maps a valid bonus to a zero-cost-lot portfolio action and partitions it', () => {
        expect(storedCorporateActionToPortfolioAction(validBonus())).toEqual({
            instrumentId: 'INFY',
            kind: 'bonus',
            ratio: 1,
            date: '2026-02-01T00:00:00.000Z',
            recordedAt: '2026-01-16T00:00:00.000Z',
            eventId: 'event-bonus-1',
            evidenceId: 'evidence-bonus-1',
        });
        const { actions, unapplied, symbolChanges } =
            partitionStoredCorporateActionsForPortfolio(
                [validBonus({ effectiveAt: '2026-02-15T00:00:00.000Z' }), validSplit()],
                '2026-11-30T00:00:00.000Z',
            );
        expect(actions.map((action) => action.kind)).toEqual(['split', 'bonus']);
        expect(unapplied).toEqual([]);
        expect(symbolChanges).toEqual([]);
    });

    it('refuses a pending record and an unmodelled type instead of applying them', () => {
        expect(() =>
            storedCorporateActionToPortfolioAction(createStoredCorporateAction(splitInput())),
        ).toThrow(/only valid evidence is applied/);
        const rights = transitionStoredCorporateAction(createStoredCorporateAction(rightsInput()), {
            to: 'valid',
            by: 'test-operator',
            at: '2026-01-17T00:00:00.000Z',
        });
        expect(() => storedCorporateActionToPortfolioAction(rights)).toThrow(/complete exercise evidence/);
    });

    it('resolves valid split and dividend records in timeline order, excluding pending ones', () => {
        const pending = createStoredCorporateAction(splitInput({ id: 'evidence-split-2', eventId: 'event-split-2' }));
        const { actions: resolved, unapplied, symbolChanges } =
            partitionStoredCorporateActionsForPortfolio(
                [validDividend(), pending, validSplit()],
                '2026-11-30T00:00:00.000Z',
            );
        expect(unapplied).toEqual([]);
        expect(symbolChanges).toEqual([]);
        expect(resolved).toHaveLength(2);
        expect(resolved[0].kind).toBe('split');
        expect(resolved[0].date).toBe('2026-02-01T00:00:00.000Z');
        expect(resolved[1].kind).toBe('dividend');
        expect(resolved[1].date).toBe('2026-03-01T00:00:00.000Z');
    });

    it('fails closed on an ambiguous correction; a valid unmodelled type partitions as unapplied', () => {
        const tiedA = createStoredCorporateAction(splitInput({ factor: 2 }));
        const tiedB = createStoredCorporateAction(splitInput({ id: 'evidence-split-3', factor: 3 }));
        expect(() =>
            partitionStoredCorporateActionsForPortfolio([tiedA, tiedB], '2026-11-30T00:00:00.000Z'),
        ).toThrow(/ambiguous correction/);
        const rights = transitionStoredCorporateAction(createStoredCorporateAction(rightsInput()), {
            to: 'valid',
            by: 'test-operator',
            at: '2026-01-17T00:00:00.000Z',
        });
        // Confirming a rights issue no longer bricks resolution
        // (Mission 9, sequence 4): it is explicitly unapplied with
        // the CORP-006 reason, never silently omitted.
        const partitioned = partitionStoredCorporateActionsForPortfolio(
            [rights], '2026-11-30T00:00:00.000Z',
        );
        expect(partitioned.actions).toEqual([]);
        expect(partitioned.unapplied).toHaveLength(1);
        expect(partitioned.unapplied[0]).toMatchObject({
            eventId: 'event-rights-1',
            type: 'rights',
            instrumentId: 'INFY',
        });
        expect(partitioned.unapplied[0].reason).toMatch(/ruling 3A/);
        expect(partitioned.symbolChanges).toEqual([]);
        expect(corporateActionApplicationState(rights)).toBe('unapplied-unmodelled');
        expect(unappliedCorporateActionListWarnings(partitioned.unapplied)[0])
            .toMatch(/Unapplied corporate action: rights event "event-rights-1"/);
    });

    it('rejects an invalid as-of date', () => {
        expect(() => partitionStoredCorporateActionsForPortfolio([validSplit()], 'not-a-date')).toThrow(
            /valid as-of date/,
        );
    });

    it('resolves the latest correction for an event and never applies the superseded version', () => {
        const corrected = transitionStoredCorporateAction(
            createStoredCorporateAction(splitInput({ id: 'evidence-split-2', factor: 3, recordedAt: '2026-01-20T00:00:00.000Z' })),
            { to: 'valid', by: 'test-operator', at: '2026-01-21T00:00:00.000Z' },
        );
        const { actions: resolved } = partitionStoredCorporateActionsForPortfolio(
            [validSplit(), corrected],
            '2026-11-30T00:00:00.000Z',
        );
        expect(resolved).toHaveLength(1);
        expect(resolved[0]).toMatchObject({ kind: 'split', ratio: 3, evidenceId: 'evidence-split-2' });
    });

    it('excludes records recorded after the as-of date', () => {
        expect(partitionStoredCorporateActionsForPortfolio(
            [validSplit()],
            '2026-01-15T23:59:59.999Z',
        )).toEqual({ actions: [], unapplied: [], symbolChanges: [] });
    });

    it('reads an empty collection where there is no browser storage', () => {
        // The suite runs in Node: no localStorage exists, so there is
        // no stored evidence to read. The browser path is covered by
        // the product journey, which seeds evidence through the UI.
        expect(readStoredCorporateActions()).toEqual([]);
        expect(partitionedCorporateActions('2026-11-30T00:00:00.000Z')).toEqual({
            corporateActions: [],
            unappliedCorporateActions: [],
            symbolChanges: [],
        });
    });
});

describe('symbol-change identity continuity and unapplied surfacing (Mission 10)', () => {
    function symbolChangeInput(overrides = {}) {
        return {
            id: 'evidence-symbol-1',
            eventId: 'event-symbol-1',
            instrumentId: 'INFY',
            type: 'symbol-change',
            effectiveAt: '2026-04-01T00:00:00.000Z',
            availableAt: '2026-03-15T00:00:00.000Z',
            recordedAt: '2026-03-16T00:00:00.000Z',
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-symbol-2026',
            previousSymbol: 'INFY',
            newSymbol: 'INFYNEW',
            by: 'test-operator',
            ...overrides,
        };
    }

    function validSymbolChange(overrides = {}) {
        return transitionStoredCorporateAction(
            createStoredCorporateAction(symbolChangeInput(overrides)),
            { to: 'valid', by: 'test-operator', at: '2026-03-17T00:00:00.000Z' },
        );
    }

    it('records, reviews and partitions a symbol change as identity continuity, not unapplied', () => {
        const created = createStoredCorporateAction(symbolChangeInput());
        expect(validateStoredCorporateAction(created)).toEqual(created);
        expect(corporateActionApplicationState(created)).toBe('not-valid');
        const confirmed = validSymbolChange();
        expect(corporateActionApplicationState(confirmed)).toBe('identity-continuity');
        const { actions, unapplied, symbolChanges } =
            partitionStoredCorporateActionsForPortfolio(
                [confirmed, validSplit()],
                '2026-11-30T00:00:00.000Z',
            );
        expect(actions.map((action) => action.kind)).toEqual(['split']);
        expect(unapplied).toEqual([]);
        expect(symbolChanges).toEqual([{
            eventId: 'event-symbol-1',
            evidenceId: 'evidence-symbol-1',
            instrumentId: 'INFY',
            effectiveAt: '2026-04-01T00:00:00.000Z',
            previousSymbol: 'INFY',
            newSymbol: 'INFYNEW',
        }]);
        // Identity continuity is not a portfolio action.
        expect(() => storedCorporateActionToPortfolioAction(confirmed))
            .toThrow(/identity continuity/);
    });

    it('excludes a symbol change effective after the as-of date and sorts by effective date', () => {
        const later = validSymbolChange({
            id: 'evidence-symbol-2',
            eventId: 'event-symbol-2',
            effectiveAt: '2026-06-01T00:00:00.000Z',
            previousSymbol: 'INFYNEW',
            newSymbol: 'INFY2',
        });
        const confirmed = validSymbolChange();
        const before = partitionStoredCorporateActionsForPortfolio(
            [later, confirmed],
            '2026-03-31T23:59:59.999Z',
        );
        expect(before.symbolChanges).toEqual([]);
        expect(before.unapplied).toEqual([]);
        const after = partitionStoredCorporateActionsForPortfolio(
            [later, confirmed],
            '2026-11-30T00:00:00.000Z',
        );
        expect(after.symbolChanges.map((change) => change.newSymbol))
            .toEqual(['INFYNEW', 'INFY2']);
    });

    it('resolves the symbol in force as of a date, point-in-time', () => {
        const confirmed = validSymbolChange();
        const later = validSymbolChange({
            id: 'evidence-symbol-2',
            eventId: 'event-symbol-2',
            effectiveAt: '2026-06-01T00:00:00.000Z',
            previousSymbol: 'INFYNEW',
            newSymbol: 'INFY2',
        });
        const records = [later, confirmed];
        expect(resolveInstrumentSymbolAsOf(records, 'INFY', '2026-03-31T00:00:00.000Z', 'INFY'))
            .toEqual({ symbol: 'INFY' });
        expect(resolveInstrumentSymbolAsOf(records, 'INFY', '2026-04-01T00:00:00.000Z', 'INFY'))
            .toEqual({
                symbol: 'INFYNEW',
                eventId: 'event-symbol-1',
                effectiveAt: '2026-04-01T00:00:00.000Z',
            });
        expect(resolveInstrumentSymbolAsOf(records, 'INFY', '2026-11-30T00:00:00.000Z'))
            .toMatchObject({ symbol: 'INFY2', eventId: 'event-symbol-2' });
        // No change for another instrument: base symbol, or null.
        expect(resolveInstrumentSymbolAsOf(records, 'TCS', '2026-11-30T00:00:00.000Z', 'TCS'))
            .toEqual({ symbol: 'TCS' });
        expect(resolveInstrumentSymbolAsOf(records, 'TCS', '2026-11-30T00:00:00.000Z'))
            .toEqual({ symbol: null });
        // Recorded after the as-of time: not visible yet.
        expect(resolveInstrumentSymbolAsOf(records, 'INFY', '2026-03-15T00:00:00.000Z', 'INFY'))
            .toEqual({ symbol: 'INFY' });
        expect(instrumentSymbolHistory(records, 'INFY')
            .map((change) => change.newSymbol)).toEqual(['INFYNEW', 'INFY2']);
        expect(instrumentSymbolHistory(records, 'TCS')).toEqual([]);
    });

    it('refuses symbol fields on other types and identical symbols', () => {
        expect(() => createStoredCorporateAction(
            splitInput({ previousSymbol: 'INFY', newSymbol: 'INFYNEW' }),
        )).toThrow(/symbol fields belong to symbol-change/);
        expect(() => createStoredCorporateAction(
            symbolChangeInput({ newSymbol: 'INFY' }),
        )).toThrow(/differ from previousSymbol/);
        expect(() => createStoredCorporateAction(
            symbolChangeInput({ factor: 2 }),
        )).toThrow(/must not carry a numeric field/);
    });

    it('formats position warnings for unapplied actions and dividend double-counts', () => {
        const positions = [{
            accountName: 'Brokerage',
            instrumentName: 'Infosys',
            unappliedCorporateActions: [{
                eventId: 'event-rights-1',
                evidenceId: 'evidence-rights-1',
                instrumentId: 'INFY',
                type: 'rights',
                effectiveAt: '2026-02-10T00:00:00.000Z',
                reason: 'the economics of a rights are not modelled (CORP-006)',
            }],
            possibleDividendDoubleCounts: [{
                eventId: 'event-dividend-1',
                transactionId: 'tx-div-1',
                amountPaise: 7500,
                corporateActionDate: '2026-03-01T00:00:00.000Z',
                transactionDate: '2026-03-20T00:00:00.000Z',
            }],
        }];
        expect(unappliedCorporateActionWarnings(positions)[0])
            .toMatch(/Unapplied corporate action: rights event "event-rights-1"/);
        expect(dividendDoubleCountWarnings(positions)[0])
            .toMatch(/Possible dividend double-count: corporate action event "event-dividend-1"/);
        expect(dividendDoubleCountWarnings(positions)[0]).toMatch(/₹75\.00/);
    });
});
