import { describe, expect, it } from 'vitest';

import {
    FIGURE_ORIGIN_CHANNELS,
    FIGURE_PROVENANCE_SCHEMA_VERSION,
    missingFigure,
    provenancedFigure,
    readProvenancedFigure,
    validateFigureProvenance,
    type FigureProvenance,
} from '../src/common/FigureProvenance.js';

const AS_OF = '2026-11-30T00:00:00.000Z';
const RECORDED_AT = '2026-12-01T10:00:00.000Z';

function provenance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
        origin: 'manual',
        source: { id: 'household-entry', label: 'Household entry' },
        asOf: AS_OF,
        recordedAt: RECORDED_AT,
        confidence: { kind: 'unknown' },
        ...overrides,
    };
}

function derivedProvenance(): FigureProvenance {
    return validateFigureProvenance(
        provenance({
            origin: 'derived',
            source: { id: 'net-worth', label: 'Net worth', locator: 'family-wealth-v1' },
            inputs: [
                { refId: 'holding:1', role: 'verified-holding', origin: 'verified' },
                { refId: 'cash:acct-1', role: 'cash' },
            ],
            calculationPath: [
                {
                    stepId: 'total-assets',
                    label: 'Sum assets',
                    inputRefIds: ['holding:1', 'cash:acct-1'],
                },
            ],
        }),
    );
}

describe('figure provenance schema (WP30-08)', () => {
    it('exposes the canonical origin channels', () => {
        expect(FIGURE_ORIGIN_CHANNELS).toEqual([
            'manual',
            'imported',
            'derived',
            'estimated',
            'demo',
            'fixture',
            'verified',
            'external',
        ]);
    });

    it('accepts each origin channel with its required evidence', () => {
        const cases: Array<Record<string, unknown>> = [
            provenance({ origin: 'manual' }),
            provenance({
                origin: 'imported',
                source: { id: 'session-1', label: 'Import session' },
            }),
            provenance({ origin: 'estimated', basisNote: 'Owner estimate of property value' }),
            provenance({ origin: 'demo' }),
            provenance({ origin: 'fixture' }),
            provenance({ origin: 'verified', evidenceReference: 'Bank statement 2026-11-15' }),
            provenance({
                origin: 'external',
                source: { id: 'provider', label: 'Provider', locator: 'provider-account-1' },
            }),
        ];
        for (const candidate of cases) {
            expect(validateFigureProvenance(candidate).origin).toBe(candidate['origin']);
        }
        expect(derivedProvenance().origin).toBe('derived');
    });

    it('refuses unknown or missing origin instead of defaulting', () => {
        expect(() => validateFigureProvenance(provenance({ origin: 'guessed' }))).toThrow(
            /never defaulted/,
        );
        const noOrigin = provenance();
        delete noOrigin['origin'];
        expect(() => validateFigureProvenance(noOrigin)).toThrow(/never defaulted/);
    });

    it('keeps confidence explicitly unknown unless a basis is declared', () => {
        expect(validateFigureProvenance(provenance()).confidence).toEqual({ kind: 'unknown' });
        expect(() =>
            validateFigureProvenance(
                provenance({
                    confidence: { kind: 'declared', basisPoints: 9000 },
                }),
            ),
        ).toThrow(/basis/);
        expect(() =>
            validateFigureProvenance(
                provenance({
                    confidence: { kind: 'declared', basisPoints: 10_001, basis: 'reconciled' },
                }),
            ),
        ).toThrow(/basisPoints/);
        expect(() =>
            validateFigureProvenance(
                provenance({
                    confidence: { kind: 'unknown', basisPoints: 5000 },
                }),
            ),
        ).toThrow(/unknown field/);
        expect(
            validateFigureProvenance(
                provenance({
                    confidence: {
                        kind: 'declared',
                        basisPoints: 9500,
                        basis: '95% of value reconciled to statements',
                    },
                }),
            ).confidence,
        ).toEqual({
            kind: 'declared',
            basisPoints: 9500,
            basis: '95% of value reconciled to statements',
        });
    });

    it('refuses declared confidence for demo/fixture and incomplete inputs', () => {
        const declared = { kind: 'declared', basisPoints: 9000, basis: 'stated' };
        expect(() =>
            validateFigureProvenance(provenance({ origin: 'demo', confidence: declared })),
        ).toThrow(/may not carry declared confidence/);
        expect(() =>
            validateFigureProvenance(provenance({ origin: 'fixture', confidence: declared })),
        ).toThrow(/may not carry declared confidence/);
        // derivedProvenance has a cash input with no recorded origin.
        expect(derivedProvenance().inputProvenanceComplete).toBe(false);
        expect(() =>
            validateFigureProvenance({
                ...derivedProvenance(),
                confidence: declared,
            }),
        ).toThrow(/complete input provenance/);
    });

    it('refuses synthetic-input laundering and full confidence over estimates (review P1)', () => {
        const declared = { kind: 'declared', basisPoints: 9000, basis: 'stated' };
        for (const origin of ['demo', 'fixture']) {
            expect(() =>
                validateFigureProvenance(
                    provenance({
                        origin: 'derived',
                        confidence: declared,
                        inputs: [
                            { refId: 'a', role: 'holding', origin: 'verified' },
                            { refId: 'b', role: 'seed', origin },
                        ],
                        calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['a', 'b'] }],
                    }),
                ),
            ).toThrow(/may not carry declared confidence/);
        }
        // Unknown confidence over a synthetic input remains honest.
        expect(
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs: [{ refId: 'b', role: 'seed', origin: 'demo' }],
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['b'] }],
                }),
            ).confidence,
        ).toEqual({ kind: 'unknown' });
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    confidence: { kind: 'declared', basisPoints: 10_000, basis: 'certain' },
                    inputs: [{ refId: 'a', role: 'holding', origin: 'estimated' }],
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['a'] }],
                }),
            ),
        ).toThrow(/Full declared confidence/);
    });

    it('requires the calculation path to consume every input and step exactly once (review fix)', () => {
        const inputs = [
            { refId: 'a', role: 'holding', origin: 'verified' },
            { refId: 'b', role: 'cash', origin: 'manual' },
        ];
        // Unconsumed input.
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs,
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['a'] }],
                }),
            ),
        ).toThrow(/consume input "b" exactly once/);
        // Double-counted input.
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs,
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['a', 'b', 'b'] }],
                }),
            ),
        ).toThrow(/consume input "b" exactly once/);
        // Non-final step never consumed.
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs,
                    calculationPath: [
                        { stepId: 's1', label: 'Sum', inputRefIds: ['a'] },
                        { stepId: 's2', label: 'Total', inputRefIds: ['b'] },
                    ],
                }),
            ),
        ).toThrow(/consume step "s1"/);
    });

    it('enforces per-origin requirements fail-closed', () => {
        expect(() => validateFigureProvenance(provenance({ origin: 'derived' }))).toThrow(
            /reference the inputs/,
        );
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs: [{ refId: 'a', role: 'holding', origin: 'verified' }],
                }),
            ),
        ).toThrow(/calculation path/);
        expect(() => validateFigureProvenance(provenance({ origin: 'verified' }))).toThrow(
            /evidence/,
        );
        expect(() => validateFigureProvenance(provenance({ origin: 'external' }))).toThrow(
            /source\.locator/,
        );
        expect(() => validateFigureProvenance(provenance({ origin: 'estimated' }))).toThrow(
            /basis of the estimate/,
        );
    });

    it('refuses dangling calculation references and duplicate ids', () => {
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs: [{ refId: 'a', role: 'holding', origin: 'verified' }],
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['missing'] }],
                }),
            ),
        ).toThrow(/dangling/);
        expect(() =>
            validateFigureProvenance(
                provenance({
                    origin: 'derived',
                    inputs: [
                        { refId: 'a', role: 'holding', origin: 'verified' },
                        { refId: 'a', role: 'cash', origin: 'manual' },
                    ],
                    calculationPath: [{ stepId: 's1', label: 'Sum', inputRefIds: ['a'] }],
                }),
            ),
        ).toThrow(/duplicated/);
    });

    it('refuses tampered records: unknown fields, wrong version, completeness lies', () => {
        expect(() => validateFigureProvenance(provenance({ trusted: true }))).toThrow(
            /unknown field "trusted"/,
        );
        expect(() =>
            validateFigureProvenance(provenance({ schemaVersion: 'figure-provenance-v99' })),
        ).toThrow(/schemaVersion/);
        expect(() =>
            validateFigureProvenance({
                ...derivedProvenance(),
                inputProvenanceComplete: true,
            }),
        ).toThrow(/disagrees/);
        expect(() => validateFigureProvenance(provenance({ asOf: '2026-11-30' }))).toThrow(
            /canonical ISO-8601/,
        );
        expect(() =>
            validateFigureProvenance(
                provenance({
                    source: { id: 'x', label: 'X', apiKey: 'nope' },
                }),
            ),
        ).toThrow(/unknown field "apiKey"/);
    });

    it('preserves legacy payloads without provenance exactly, zero included', () => {
        const legacyZero = readProvenancedFigure({ value: 0, unavailableReason: null });
        expect(legacyZero).toEqual({
            value: 0,
            unavailableReason: null,
            provenance: null,
            provenanceStatus: 'not-recorded',
        });
        const legacyMissing = readProvenancedFigure({
            value: null,
            unavailableReason: 'Cash unavailable for acct-1',
        });
        expect(legacyMissing.value).toBeNull();
        expect(legacyMissing.provenanceStatus).toBe('not-recorded');
        // Legacy payloads that predate unavailableReason too.
        expect(readProvenancedFigure({ value: 123_00 }).value).toBe(123_00);
    });

    it('missing is not zero: contradictions are refused', () => {
        expect(() => readProvenancedFigure({ value: null, unavailableReason: null })).toThrow(
            /missing is not zero/,
        );
        expect(() => readProvenancedFigure({ value: 0, unavailableReason: 'unavailable' })).toThrow(
            /must not carry an unavailableReason/,
        );
        expect(() => readProvenancedFigure({ unavailableReason: null })).toThrow(/value field/);
        expect(() => readProvenancedFigure({ value: Number.NaN, unavailableReason: null })).toThrow(
            /finite number or null/,
        );
    });

    it('refuses a provenance status claim that disagrees with the record', () => {
        expect(() =>
            readProvenancedFigure({
                value: 100,
                unavailableReason: null,
                provenanceStatus: 'recorded',
            }),
        ).toThrow(/disagrees/);
        expect(() =>
            readProvenancedFigure({
                value: 100,
                unavailableReason: null,
                provenance: provenance(),
                provenanceStatus: 'not-recorded',
            }),
        ).toThrow(/disagrees/);
    });

    it('round-trips a provenanced figure through JSON unchanged', () => {
        const figure = provenancedFigure(0, derivedProvenance());
        expect(figure.value).toBe(0);
        expect(readProvenancedFigure(JSON.parse(JSON.stringify(figure)) as unknown)).toEqual(
            figure,
        );
        const missing = missingFigure('Holding unvalued', derivedProvenance());
        expect(missing.value).toBeNull();
        expect(missing.provenanceStatus).toBe('recorded');
        expect(Object.isFrozen(figure)).toBe(true);
        expect(Object.isFrozen(figure.provenance)).toBe(true);
    });
});
