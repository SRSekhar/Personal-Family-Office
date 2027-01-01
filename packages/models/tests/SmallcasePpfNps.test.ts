import { describe, expect, it } from 'vitest';

import {
    analyzeSmallcaseBasket,
    summarizePpfNpsAccount,
    validatePpfNpsAccountRecord,
    validateSmallcaseBasket,
} from '../src/index.js';

const basket = {
    id: 'basket-1',
    name: 'Synthetic basket',
    constituents: [
        {
            id: 'c-a',
            label: 'Synthetic A',
            targetWeightBasisPoints: 6000,
            sourceKind: 'recorded-holding',
            holdingId: 'holding-a',
            currentValuePaise: 70_000,
            valueAsOf: '2027-01-01',
            valuationBasis: 'verified',
        },
        {
            id: 'c-b',
            label: 'Synthetic B',
            targetWeightBasisPoints: 4000,
            sourceKind: 'manual',
            currentValuePaise: 30_000,
            valueAsOf: '2027-01-01',
            valuationBasis: 'manual-estimate',
        },
    ],
};

describe('smallcase basket (WP30-07)', () => {
    it('computes weights and drift, manual constituent excluded from wealth totals', () => {
        const analysis = analyzeSmallcaseBasket(basket);
        expect(analysis.targetStatus).toBe('complete');
        expect(analysis.totalCurrentValuePaise).toBe(100_000);
        expect(analysis.recordedHoldingsValuePaise).toBe(70_000);
        expect(analysis.manualExcludedValuePaise).toBe(30_000);
        expect(analysis.additionalWealthTotalsPaise).toBe(0);
        expect(analysis.constituents[0]).toMatchObject({
            currentWeightBasisPoints: 7000,
            driftBasisPoints: 1000,
            countsTowardWealthTotals: true,
        });
        expect(analysis.constituents[1]).toMatchObject({
            currentWeightBasisPoints: 3000,
            driftBasisPoints: -1000,
            countsTowardWealthTotals: false,
        });
        expect(analysis.constituents[1]?.wealthTotalsNote).toContain('excluded from wealth totals');
    });

    it('never double-counts: basket over the same holdings adds zero to wealth', () => {
        const equityTotalWithoutBasket = 70_000;
        const analysis = analyzeSmallcaseBasket(basket);
        expect(equityTotalWithoutBasket + analysis.additionalWealthTotalsPaise).toBe(70_000);
    });

    it('incomplete targets: drift cannot compute, targets never normalised', () => {
        const incomplete = {
            ...basket,
            constituents: basket.constituents.map((c) => ({
                ...c,
                targetWeightBasisPoints: 3000,
            })),
        };
        const analysis = analyzeSmallcaseBasket(incomplete);
        expect(analysis.targetStatus).toBe('incomplete-targets');
        expect(analysis.targetTotalBasisPoints).toBe(6000);
        expect(analysis.constituents[0]?.currentWeightBasisPoints).toBe(7000);
        expect(analysis.constituents[0]?.driftBasisPoints).toBeNull();
        expect(analysis.unavailableReason).toContain('incomplete-targets');
    });

    it('missing value is null drift naming the constituent, never zero', () => {
        const missing = {
            ...basket,
            constituents: [
                basket.constituents[0],
                { ...basket.constituents[1], currentValuePaise: null, valueAsOf: null },
            ],
        };
        const analysis = analyzeSmallcaseBasket(missing);
        expect(analysis.totalCurrentValuePaise).toBeNull();
        expect(analysis.constituents[0]?.currentWeightBasisPoints).toBeNull();
        expect(analysis.constituents[0]?.driftBasisPoints).toBeNull();
        expect(analysis.unavailableConstituentIds).toEqual(['c-b']);
        expect(analysis.unavailableReason).toContain('Synthetic B');
        expect(analysis.unavailableReason).toContain('missing is not zero');
    });

    it('explicit zero value is honoured and distinct from missing', () => {
        const zero = {
            ...basket,
            constituents: [
                basket.constituents[0],
                { ...basket.constituents[1], currentValuePaise: 0 },
            ],
        };
        const analysis = analyzeSmallcaseBasket(zero);
        expect(analysis.totalCurrentValuePaise).toBe(70_000);
        expect(analysis.constituents[1]?.currentWeightBasisPoints).toBe(0);
        expect(analysis.constituents[1]?.driftBasisPoints).toBe(-4000);
    });

    it('stale-flagged value cannot support weights or drift', () => {
        const stale = {
            ...basket,
            constituents: [
                { ...basket.constituents[0], valueStaleFlagged: true },
                basket.constituents[1],
            ],
        };
        const analysis = analyzeSmallcaseBasket(stale);
        expect(analysis.constituents[1]?.driftBasisPoints).toBeNull();
        expect(analysis.unavailableConstituentIds).toEqual(['c-a']);
    });

    it('largest-remainder weights sum to 10000 and are reordering-deterministic', () => {
        const thirds = {
            id: 'b3',
            name: 'Thirds',
            constituents: ['x', 'y', 'z'].map((id) => ({
                id,
                label: id.toUpperCase(),
                targetWeightBasisPoints: id === 'x' ? 3334 : 3333,
                sourceKind: 'manual',
                currentValuePaise: 100,
                valueAsOf: '2027-01-01',
                valuationBasis: 'manual-estimate',
            })),
        };
        const forward = analyzeSmallcaseBasket(thirds);
        const reversed = analyzeSmallcaseBasket({
            ...thirds,
            constituents: [...thirds.constituents].reverse(),
        });
        const weights = (a: typeof forward): Record<string, number | null> =>
            Object.fromEntries(a.constituents.map((c) => [c.id, c.currentWeightBasisPoints]));
        expect(weights(forward)).toEqual(weights(reversed));
        expect(
            forward.constituents.reduce((s, c) => s + (c.currentWeightBasisPoints ?? 0), 0),
        ).toBe(10_000);
    });

    it('refuses duplicate holdings, unknown fields, and undated values', () => {
        expect(() =>
            validateSmallcaseBasket({
                ...basket,
                constituents: [basket.constituents[0], { ...basket.constituents[0], id: 'c-c' }],
            }),
        ).toThrow('counted once');
        expect(() => validateSmallcaseBasket({ ...basket, extra: 1 })).toThrow('unknown field');
        expect(() =>
            validateSmallcaseBasket({
                ...basket,
                constituents: [{ ...basket.constituents[0], valueAsOf: null }],
            }),
        ).toThrow('undated value');
    });
});

const record = {
    id: 'ppf-1',
    schemeLabel: 'ppf',
    linkedHoldingId: 'holding-ppf',
    statementAsOf: '2026-12-01',
    contributions: [
        { id: 'k1', date: '2026-04-05', amountPaise: 100_000, sourceNote: 'synthetic passbook' },
        { id: 'k2', date: '2026-10-05', amountPaise: 50_000, sourceNote: 'synthetic passbook' },
    ],
};
const holding = {
    id: 'holding-ppf',
    assetClass: 'ppf',
    valueMinorUnits: 160_000,
    valuationBasis: 'manual-estimate',
    valuationSource: 'owner estimate (synthetic)',
};

describe('PPF/NPS account card (WP30-07)', () => {
    it('shows balance, basis unupgraded, statement age, arithmetic-only difference', () => {
        const card = summarizePpfNpsAccount(record, holding, '2027-01-01');
        expect(card.balancePaise).toBe(160_000);
        expect(card.valuationBasis).toBe('manual-estimate');
        expect(card.statementAgeDays).toBe(31);
        expect(card.contributionsTotalPaise).toBe(150_000);
        expect(card.balanceMinusContributionsPaise).toBe(10_000);
        expect(card.differenceNote).toContain('Arithmetic only');
        expect(card.differenceNote).toContain('never');
    });

    it('absent statement-as-of is labelled, age null, no invented threshold', () => {
        const card = summarizePpfNpsAccount(
            { ...record, statementAsOf: null },
            holding,
            '2027-01-01',
        );
        expect(card.statementAsOfLabel).toBe('as-of not recorded');
        expect(card.statementAgeDays).toBeNull();
    });

    it('contribution history round-trips through validation unchanged', () => {
        expect(validatePpfNpsAccountRecord(record)).toEqual(record);
    });

    it('refuses mismatched holding, scheme relabel, future statement, statutory fields', () => {
        expect(() =>
            summarizePpfNpsAccount(record, { ...holding, id: 'other' }, '2027-01-01'),
        ).toThrow('does not match');
        expect(() =>
            summarizePpfNpsAccount(record, { ...holding, assetClass: 'nps' }, '2027-01-01'),
        ).toThrow('never relabelled');
        expect(() => summarizePpfNpsAccount(record, holding, '2026-11-01')).toThrow('future');
        expect(() =>
            validatePpfNpsAccountRecord({ ...record, maturityDate: '2040-01-01' }),
        ).toThrow('unknown field');
        expect(() => validatePpfNpsAccountRecord({ ...record, contributionLimitPaise: 1 })).toThrow(
            'unknown field',
        );
    });
});
