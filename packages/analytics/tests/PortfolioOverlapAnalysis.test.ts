import { describe, expect, it } from 'vitest';
import { analyzePortfolioOverlap } from '../src/PortfolioOverlapAnalysis.js';

// Synthetic fixtures, paise. A: X 60% / Y 40%. B: X 25% / Z 75%.
// C: same weights as A at twice the size. D: X unvalued.
const portfolios = [
    {
        id: 'a',
        label: 'Asha broker',
        holdings: [
            { instrumentId: 'X', label: 'Stock X', valueMinorUnits: 100_000 },
            { instrumentId: 'X', label: 'Stock X', valueMinorUnits: 500_000 },
            { instrumentId: 'Y', label: 'Stock Y', valueMinorUnits: 400_000 },
        ],
    },
    {
        id: 'b',
        label: 'Ravi broker',
        holdings: [
            { instrumentId: 'X', label: 'Stock X', valueMinorUnits: 250_000 },
            { instrumentId: 'Z', label: 'Stock Z', valueMinorUnits: 750_000 },
        ],
    },
    {
        id: 'c',
        label: 'Asha demat 2',
        holdings: [
            { instrumentId: 'X', valueMinorUnits: 1_200_000 },
            { instrumentId: 'Y', valueMinorUnits: 800_000 },
        ],
    },
    {
        id: 'd',
        label: 'Kiran broker',
        holdings: [
            { instrumentId: 'X', valueMinorUnits: null },
            { instrumentId: 'Y', valueMinorUnits: 100_000 },
        ],
    },
];

describe('analyzePortfolioOverlap', () => {
    it('weighted overlap is Σ min weights, paise-exact exclusives, duplicates consolidated', () => {
        const r = analyzePortfolioOverlap({ portfolios: portfolios.slice(0, 3) });
        const ab = r.pairs[0] as NonNullable<(typeof r.pairs)[0]>;
        expect(ab.status).toBe('available');
        expect(ab.weightedOverlapShare).toBeCloseTo(0.25, 12); // min(0.6, 0.25)
        expect(ab.commonInstrumentCount).toBe(1);
        expect(ab.unionInstrumentCount).toBe(3);
        expect(ab.jaccardCountShare).toBeCloseTo(1 / 3, 12);
        expect(ab.exclusiveValueAMinorUnits).toBe(400_000);
        expect(ab.exclusiveValueBMinorUnits).toBe(750_000);
        expect(ab.commonInstruments).toEqual([
            {
                instrumentId: 'X',
                label: 'Stock X',
                valueAMinorUnits: 600_000,
                valueBMinorUnits: 250_000,
                combinedValueMinorUnits: 850_000,
                weightA: 0.6,
                weightB: 0.25,
                overlapContributionShare: 0.25,
            },
        ]);
        const ac = r.pairs[1] as NonNullable<(typeof r.pairs)[1]>;
        expect(ac.weightedOverlapShare).toBeCloseTo(1, 12); // identical weights
        expect(r.notes.join(' ')).toMatch(/consolidated/);
        expect(r.notes.join(' ')).toMatch(/never inferred/);
    });

    it('disjoint portfolios overlap zero; multi-portfolio instruments ranked by combined value', () => {
        const r = analyzePortfolioOverlap({
            portfolios: [
                { id: 'p', label: 'P', holdings: [{ instrumentId: 'X', valueMinorUnits: 100 }] },
                { id: 'q', label: 'Q', holdings: [{ instrumentId: 'Y', valueMinorUnits: 100 }] },
            ],
        });
        expect(r.pairs[0]?.weightedOverlapShare).toBe(0);
        expect(r.multiPortfolioInstruments).toEqual([]);

        const all = analyzePortfolioOverlap({ portfolios });
        expect(all.multiPortfolioInstruments.map((m) => m.instrumentId)).toEqual(['X', 'Y']);
        const x = all.multiPortfolioInstruments[0] as NonNullable<
            (typeof all.multiPortfolioInstruments)[0]
        >;
        expect(x.portfolioIds).toEqual(['a', 'b', 'c', 'd']);
        expect(x.combinedValueMinorUnits).toBe(600_000 + 250_000 + 1_200_000);
        expect(x.combinedValueIsFloor).toBe(true); // D's X is unvalued
    });

    it('fails closed: unvalued or zero-total portfolio makes its pairs unavailable, others compute', () => {
        const r = analyzePortfolioOverlap({ portfolios });
        const withD = r.pairs.filter((pair) => pair.portfolioBId === 'd');
        expect(withD).toHaveLength(3);
        for (const pair of withD) {
            expect(pair.status).toBe('unavailable');
            expect(pair.weightedOverlapShare).toBeNull();
            expect(pair.unavailableReason).toMatch(/unvalued holding\(s\) \(X\)/);
        }
        expect(r.pairs.filter((pair) => pair.status === 'available')).toHaveLength(3);

        const zero = analyzePortfolioOverlap({
            portfolios: [
                { id: 'p', label: 'P', holdings: [{ instrumentId: 'X', valueMinorUnits: 0 }] },
                { id: 'q', label: 'Q', holdings: [{ instrumentId: 'X', valueMinorUnits: 100 }] },
            ],
        });
        expect(zero.pairs[0]?.status).toBe('unavailable');
        expect(zero.pairs[0]?.unavailableReason).toMatch(/zero valued total/);
    });

    it('caller-set warning threshold only; malformed input throws', () => {
        const warned = analyzePortfolioOverlap({
            portfolios: portfolios.slice(0, 2),
            warnAboveOverlapShare: 0.2,
        });
        expect(warned.warnings).toHaveLength(1);
        expect(warned.warnings[0]?.explanation).toMatch(/not a recommendation/);
        const silent = analyzePortfolioOverlap({ portfolios: portfolios.slice(0, 2) });
        expect(silent.warnings).toEqual([]);

        expect(() => analyzePortfolioOverlap({ portfolios: portfolios.slice(0, 1) })).toThrow(
            /at least two/,
        );
        expect(() =>
            analyzePortfolioOverlap({
                portfolios: [portfolios[0] as never, portfolios[0] as never],
            }),
        ).toThrow(/Duplicate portfolio id/);
        expect(() =>
            analyzePortfolioOverlap({
                portfolios: [
                    {
                        id: 'p',
                        label: 'P',
                        holdings: [{ instrumentId: 'X', valueMinorUnits: 1.5 }],
                    },
                    {
                        id: 'q',
                        label: 'Q',
                        holdings: [{ instrumentId: 'X', valueMinorUnits: 100 }],
                    },
                ],
            }),
        ).toThrow(/integer minor units/);
        expect(() =>
            analyzePortfolioOverlap({
                portfolios: portfolios.slice(0, 2),
                warnAboveOverlapShare: 1.5,
            }),
        ).toThrow(/between 0 and 1/);
    });
});
