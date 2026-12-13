import { describe, expect, it } from 'vitest';

import {
    APPLICABLE_CORPORATE_ACTION_TYPES,
    appendStoredCorporateAction,
    corporateActionApplicationState,
    corporateActionEvidenceLabel,
    createStoredCorporateAction,
    deriveEvidenceKind,
    resolveCorporateActionEvents,
    transitionStoredCorporateAction,
    unappliedCorporateActionReason,
    validateStoredCorporateAction,
    validateStoredCorporateActionCollection,
    validateStoredCorporateActionSet,
} from '../src/investments/CorporateActionCollection.js';

const by = 'test-operator';

function splitInput(overrides: Record<string, unknown> = {}): Parameters<
    typeof createStoredCorporateAction
>[0] {
    return {
        id: 'evidence-split-1',
        eventId: 'event-split-1',
        instrumentId: 'instrument-1',
        type: 'split',
        effectiveAt: new Date('2026-02-01T00:00:00.000Z'),
        availableAt: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-16T00:00:00.000Z'),
        sourceKind: 'exchange',
        sourceEvidenceId: 'nse-circular-2026-0115',
        factor: 2,
        by,
        ...overrides,
    };
}

function dividendInput(overrides: Record<string, unknown> = {}): Parameters<
    typeof createStoredCorporateAction
>[0] {
    return {
        id: 'evidence-dividend-1',
        eventId: 'event-dividend-1',
        instrumentId: 'instrument-1',
        type: 'dividend',
        effectiveAt: new Date('2026-03-01T00:00:00.000Z'),
        availableAt: new Date('2026-02-15T00:00:00.000Z'),
        recordedAt: new Date('2026-02-16T00:00:00.000Z'),
        sourceKind: 'provider',
        sourceEvidenceId: 'provider-feed-2026-0215',
        amountPerShareMinorUnits: 500,
        by,
        ...overrides,
    };
}

describe('createStoredCorporateAction', () => {
    it('creates a pending split record with derived verified evidence kind', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(record.validationStatus).toBe('pending');
        expect(record.evidenceKind).toBe('verified');
        expect(record.factor).toBe(2);
        expect(record.history).toEqual([
            { action: 'created', at: '2026-01-16T00:00:00.000Z', by },
        ]);
    });

    it('creates a pending dividend record with integer paise per share', () => {
        const record = createStoredCorporateAction(dividendInput());
        expect(record.amountPerShareMinorUnits).toBe(500);
        expect(record.evidenceKind).toBe('verified');
    });

    it('marks user-supplied evidence as a caller assumption', () => {
        const record = createStoredCorporateAction(
            splitInput({ sourceKind: 'user-supplied', sourceEvidenceId: 'my-notebook' }),
        );
        expect(record.evidenceKind).toBe('caller-assumption');
        expect(deriveEvidenceKind('other', 'x')).toBe('caller-assumption');
        expect(deriveEvidenceKind('issuer', '')).toBe('caller-assumption');
    });

    it('rejects availableAt later than recordedAt', () => {
        expect(() =>
            createStoredCorporateAction(
                splitInput({
                    availableAt: new Date('2026-01-17T00:00:00.000Z'),
                    recordedAt: new Date('2026-01-16T00:00:00.000Z'),
                }),
            ),
        ).toThrow(/availableAt must not be later than recordedAt/);
    });

    it('rejects a split without a factor, a factor of 1, and a factor on a dividend', () => {
        expect(() => createStoredCorporateAction(splitInput({ factor: undefined }))).toThrow(
            /split requires factor/,
        );
        expect(() => createStoredCorporateAction(splitInput({ factor: 1 }))).toThrow(
            /split requires factor/,
        );
        expect(() =>
            createStoredCorporateAction(dividendInput({ factor: 2 })),
        ).toThrow(/dividend must not carry factor/);
    });

    it('rejects a dividend without integer paise per share', () => {
        expect(() =>
            createStoredCorporateAction(dividendInput({ amountPerShareMinorUnits: 12.5 })),
        ).toThrow(/dividend requires amountPerShareMinorUnits/);
        expect(() =>
            createStoredCorporateAction(dividendInput({ amountPerShareMinorUnits: 0 })),
        ).toThrow(/dividend requires amountPerShareMinorUnits/);
    });

    it('rejects bonus as a stored type and forbids numerics on unmodelled types', () => {
        expect(() =>
            createStoredCorporateAction(
                splitInput({ type: 'bonus', factor: undefined }) as never,
            ),
        ).toThrow(/projection-only in v1/);
        expect(() =>
            createStoredCorporateAction(
                splitInput({ type: 'rights' }) as never,
            ),
        ).toThrow(/must not carry a numeric field/);
    });
});

describe('validateStoredCorporateAction', () => {
    it('rejects unknown keys, non-canonical timestamps and a mismatched evidence kind', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(() => { validateStoredCorporateAction({ ...record, surprise: true }); },
        ).toThrow(/unknown field/);
        expect(() => { validateStoredCorporateAction({ ...record, effectiveAt: '2026-02-01' }); },
        ).toThrow(/canonical ISO-8601/);
        expect(() => { validateStoredCorporateAction({ ...record, evidenceKind: 'caller-assumption' }); },
        ).toThrow(/evidenceKind must be verified/);
    });

    it('rejects history that does not start with created at recordedAt or ends in the wrong status', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(() => { validateStoredCorporateAction({
                ...record,
                history: [{ action: 'confirmed', at: record.recordedAt, by }],
            }); },
        ).toThrow(/must start with created/);
        expect(() => { validateStoredCorporateAction({ ...record, validationStatus: 'valid' }); },
        ).toThrow(/ends in pending but validationStatus is valid/);
    });

    it('rejects history entries that go backwards in time', () => {
        const record = createStoredCorporateAction(splitInput());
        const confirmed = transitionStoredCorporateAction(record, {
            to: 'valid',
            by,
            at: new Date('2026-01-17T00:00:00.000Z'),
        });
        expect(() => { validateStoredCorporateAction({
                ...confirmed,
                history: [
                    ...confirmed.history,
                    {
                        action: 'marked-invalid',
                        at: '2026-01-16T00:00:00.000Z',
                        by,
                    },
                ],
            }); },
        ).toThrow(/must not go backwards/);
    });
});

describe('transitionStoredCorporateAction', () => {
    it('confirms a pending record and labels it verified only once valid', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(corporateActionEvidenceLabel(record)).toBe('pending-validation');
        const confirmed = transitionStoredCorporateAction(record, {
            to: 'valid',
            by,
            at: new Date('2026-01-17T00:00:00.000Z'),
            note: 'evidence set passed validation',
        });
        expect(confirmed.validationStatus).toBe('valid');
        expect(corporateActionEvidenceLabel(confirmed)).toBe('verified');
        expect(confirmed.history).toHaveLength(2);
        expect(confirmed.history[1]?.action).toBe('confirmed');
    });

    it('labels a valid caller-assumption record as such, never as verified', () => {
        const record = createStoredCorporateAction(
            splitInput({ sourceKind: 'user-supplied', sourceEvidenceId: 'my-notebook' }),
        );
        const confirmed = transitionStoredCorporateAction(record, {
            to: 'valid',
            by,
            at: new Date('2026-01-17T00:00:00.000Z'),
        });
        expect(corporateActionEvidenceLabel(confirmed)).toBe('caller-assumption');
    });

    it('moves pending through ambiguous back to valid, and rejects invalid as terminal', () => {
        const record = createStoredCorporateAction(splitInput());
        const ambiguous = transitionStoredCorporateAction(record, {
            to: 'ambiguous',
            by,
            at: new Date('2026-01-17T00:00:00.000Z'),
        });
        expect(ambiguous.validationStatus).toBe('ambiguous');
        const valid = transitionStoredCorporateAction(ambiguous, {
            to: 'valid',
            by,
            at: new Date('2026-01-18T00:00:00.000Z'),
        });
        const invalid = transitionStoredCorporateAction(valid, {
            to: 'invalid',
            by,
            at: new Date('2026-01-19T00:00:00.000Z'),
        });
        expect(() =>
            transitionStoredCorporateAction(invalid, {
                to: 'valid',
                by,
                at: new Date('2026-01-20T00:00:00.000Z'),
            }),
        ).toThrow(/cannot move from invalid to valid/);
        expect(() =>
            transitionStoredCorporateAction(record, {
                to: 'pending',
                by,
                at: new Date('2026-01-17T00:00:00.000Z'),
            }),
        ).toThrow(/cannot move from pending to pending/);
    });

    it('rejects a transition earlier than the last history entry', () => {
        const record = createStoredCorporateAction(splitInput());
        expect(() =>
            transitionStoredCorporateAction(record, {
                to: 'valid',
                by,
                at: new Date('2026-01-15T00:00:00.000Z'),
            }),
        ).toThrow(/must not be earlier than the last history entry/);
    });
});

describe('validateStoredCorporateActionCollection and append', () => {
    it('rejects duplicate ids and exact duplicate evidence', () => {
        const record = createStoredCorporateAction(splitInput());
        const duplicateId = createStoredCorporateAction(
            splitInput({ eventId: 'event-split-2' }),
        );
        expect(() => { validateStoredCorporateActionCollection([record, duplicateId]); },
        ).toThrow(/duplicate evidence id/);
        const sameEvidence = createStoredCorporateAction(splitInput({ id: 'evidence-split-2' }));
        expect(() => { validateStoredCorporateActionCollection([record, sameEvidence]); },
        ).toThrow(/same evidence twice/);
        expect(() => appendStoredCorporateAction([record], duplicateId)).toThrow(
            /duplicate evidence id/,
        );
    });

    it('appends without mutating the input array', () => {
        const record = createStoredCorporateAction(splitInput());
        const dividend = createStoredCorporateAction(dividendInput());
        const next = appendStoredCorporateAction([record], dividend);
        expect(next).toHaveLength(2);
        expect(next[0]).toBe(record);
    });
});

describe('resolveCorporateActionEvents', () => {
    it('lets the latest correction supersede the earlier record', () => {
        const original = createStoredCorporateAction(splitInput());
        const correction = createStoredCorporateAction(
            splitInput({
                id: 'evidence-split-2',
                factor: 3,
                recordedAt: new Date('2026-01-20T00:00:00.000Z'),
            }),
        );
        const resolved = resolveCorporateActionEvents([original, correction]);
        expect(resolved.size).toBe(1);
        expect(resolved.get('event-split-1')?.factor).toBe(3);
        expect(resolved.get('event-split-1')?.id).toBe('evidence-split-2');
    });

    it('throws fail-closed on an ambiguous correction with no principled winner', () => {
        const first = createStoredCorporateAction(splitInput());
        const second = createStoredCorporateAction(
            splitInput({ id: 'evidence-split-2', factor: 3 }),
        );
        expect(() => resolveCorporateActionEvents([first, second])).toThrow(
            /ambiguous correction/,
        );
    });

    it('resolves the version visible at an as-of time, ignoring later corrections', () => {
        const original = createStoredCorporateAction(splitInput());
        const correction = createStoredCorporateAction(
            splitInput({
                id: 'evidence-split-2',
                factor: 3,
                recordedAt: new Date('2026-01-20T00:00:00.000Z'),
            }),
        );
        const before = resolveCorporateActionEvents([original, correction], {
            asOf: '2026-01-18T00:00:00.000Z',
        });
        expect(before.get('event-split-1')?.factor).toBe(2);
        const after = resolveCorporateActionEvents([original, correction], {
            asOf: '2026-01-21T00:00:00.000Z',
        });
        expect(after.get('event-split-1')?.factor).toBe(3);
        const none = resolveCorporateActionEvents([original, correction], {
            asOf: '2026-01-15T00:00:00.000Z',
        });
        expect(none.size).toBe(0);
    });

    it('keeps distinct events independent', () => {
        const split = createStoredCorporateAction(splitInput());
        const dividend = createStoredCorporateAction(dividendInput());
        const resolved = resolveCorporateActionEvents([split, dividend]);
        expect(resolved.size).toBe(2);
    });
});

describe('validateStoredCorporateActionSet', () => {
    it('reports a clean set as valid with counts and a no-adjustment summary', () => {
        const split = createStoredCorporateAction(splitInput());
        const dividend = createStoredCorporateAction(dividendInput());
        const report = validateStoredCorporateActionSet([split, dividend], {
            asOf: '2026-12-06T00:00:00.000Z',
            knownInstrumentIds: ['instrument-1'],
        });
        expect(report.valid).toBe(true);
        expect(report.evidenceRecords).toBe(2);
        expect(report.distinctEvents).toBe(2);
        expect(report.supersededRecords).toBe(0);
        expect(report.defects).toEqual([]);
        expect(report.summary).toContain('Nothing was adjusted');
    });

    it('counts a superseded correction and reports every defect in one pass', () => {
        const split = createStoredCorporateAction(splitInput());
        const correction = createStoredCorporateAction(
            splitInput({
                id: 'evidence-split-2',
                factor: 3,
                recordedAt: new Date('2026-01-20T00:00:00.000Z'),
            }),
        );
        const malformed = { ...split, id: 'evidence-bad', factor: 'two' };
        const report = validateStoredCorporateActionSet(
            [split, correction, malformed, { ...split, id: 'evidence-split-1' }],
            { asOf: '2026-12-06T00:00:00.000Z', knownInstrumentIds: ['instrument-1'] },
        );
        expect(report.valid).toBe(false);
        expect(report.supersededRecords).toBe(1);
        expect(report.defects.map((defect) => defect.code)).toEqual(
            expect.arrayContaining(['malformed-evidence', 'duplicate-evidence-id']),
        );
    });

    it('flags an ambiguous correction, an unknown instrument and future-dated data', () => {
        const first = createStoredCorporateAction(splitInput());
        const second = createStoredCorporateAction(
            splitInput({ id: 'evidence-split-2', factor: 3 }),
        );
        const report = validateStoredCorporateActionSet([first, second], {
            asOf: '2026-01-15T00:00:00.000Z',
            knownInstrumentIds: ['instrument-2'],
        });
        expect(report.valid).toBe(false);
        expect(report.ambiguousEvents).toEqual(['event-split-1']);
        expect(report.defects.map((defect) => defect.code)).toEqual(
            expect.arrayContaining([
                'ambiguous-correction',
                'unknown-instrument',
                'future-dated-data',
            ]),
        );
    });

    it('treats an event outside the window as a warning, not an error', () => {
        const split = createStoredCorporateAction(splitInput());
        const report = validateStoredCorporateActionSet([split], {
            asOf: '2026-12-06T00:00:00.000Z',
            window: {
                startAt: '2026-03-01T00:00:00.000Z',
                endAt: '2026-12-31T00:00:00.000Z',
            },
        });
        expect(report.valid).toBe(true);
        expect(report.defects).toHaveLength(1);
        expect(report.defects[0]?.code).toBe('event-outside-window');
        expect(report.defects[0]?.severity).toBe('warning');
    });

    it('rejects applying a non-applicable stored type', () => {
        expect(APPLICABLE_CORPORATE_ACTION_TYPES.has('split')).toBe(true);
        expect(APPLICABLE_CORPORATE_ACTION_TYPES.has('dividend')).toBe(true);
        expect(APPLICABLE_CORPORATE_ACTION_TYPES.has('rights')).toBe(false);
        expect(APPLICABLE_CORPORATE_ACTION_TYPES.has('merger')).toBe(false);
    });
});

describe('symbol-change records and application state (Mission 9, sequence 4)', () => {
    function symbolChangeInput(overrides: Record<string, unknown> = {}): Parameters<
        typeof createStoredCorporateAction
    >[0] {
        return {
            id: 'evidence-symbol-1',
            eventId: 'event-symbol-1',
            instrumentId: 'instrument-1',
            type: 'symbol-change',
            effectiveAt: new Date('2026-04-01T00:00:00.000Z'),
            availableAt: new Date('2026-03-15T00:00:00.000Z'),
            recordedAt: new Date('2026-03-16T00:00:00.000Z'),
            sourceKind: 'exchange',
            sourceEvidenceId: 'nse-circular-symbol-2026',
            previousSymbol: 'OLDSYM',
            newSymbol: 'NEWSYM',
            by,
            ...overrides,
        };
    }

    it('records a symbol change with evidence, provenance and review', () => {
        const created = createStoredCorporateAction(symbolChangeInput());
        expect(created.validationStatus).toBe('pending');
        expect(created.previousSymbol).toBe('OLDSYM');
        expect(created.newSymbol).toBe('NEWSYM');
        expect(corporateActionApplicationState(created)).toBe('not-valid');
        const confirmed = transitionStoredCorporateAction(created, {
            to: 'valid',
            by,
            at: new Date('2026-03-17T00:00:00.000Z'),
        });
        expect(corporateActionApplicationState(confirmed)).toBe('unapplied-unmodelled');
        expect(unappliedCorporateActionReason('symbol-change'))
            .toMatch(/identity continuity/);
        expect(() => { validateStoredCorporateActionCollection([confirmed]); }).not.toThrow();
    });

    it('refuses symbol fields on other types and numerics on symbol-change', () => {
        expect(() => createStoredCorporateAction(
            splitInput({ previousSymbol: 'OLDSYM', newSymbol: 'NEWSYM' }),
        )).toThrow(/symbol fields belong to symbol-change/);
        expect(() => createStoredCorporateAction(
            symbolChangeInput({ factor: 2 }),
        )).toThrow(/must not carry a numeric field/);
        expect(() => createStoredCorporateAction(
            symbolChangeInput({ newSymbol: 'OLDSYM' }),
        )).toThrow(/differ from previousSymbol/);
        expect(() => createStoredCorporateAction(
            symbolChangeInput({ previousSymbol: undefined }),
        )).toThrow(/previousSymbol must be a non-empty string/);
    });

    it('classifies applicable, unapplied-unmodelled and not-valid records', () => {
        const split = transitionStoredCorporateAction(
            createStoredCorporateAction(splitInput()),
            { to: 'valid', by, at: new Date('2026-01-17T00:00:00.000Z') },
        );
        expect(corporateActionApplicationState(split)).toBe('applicable');
        const rights = transitionStoredCorporateAction(
            createStoredCorporateAction(splitInput({
                id: 'evidence-rights-1',
                eventId: 'event-rights-1',
                type: 'rights',
                factor: undefined,
            })),
            { to: 'valid', by, at: new Date('2026-01-17T00:00:00.000Z') },
        );
        expect(corporateActionApplicationState(rights)).toBe('unapplied-unmodelled');
        expect(unappliedCorporateActionReason('rights')).toMatch(/CORP-006/);
        expect(corporateActionApplicationState(createStoredCorporateAction(splitInput())))
            .toBe('not-valid');
    });
});
