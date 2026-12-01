import { describe, expect, it } from 'vitest';

import { comparePeers } from '../src/peers.js';
import { buildInvestmentThesis, buildScenarios } from '../src/thesis.js';
import type { ScenarioDriver } from '../src/thesis.js';
import type { AttributedClaim } from '../src/provenance.js';

const FACT: AttributedClaim = {
    statement: 'Revenue was 10,00,000 paise in FY26.',
    attribution: {
        kind: 'verified-fact',
        sourceName: 'Synthetic Co annual report FY26',
        sourceUrl: 'https://example.test/filing',
        sourceDate: '2026-05-30',
    },
    evidenceIds: ['ev-1'],
};

const ASSUMPTION: AttributedClaim = {
    statement: 'Management expects revenue growth to continue.',
    attribution: {
        kind: 'user-assumption',
        sourceName: 'Operator assumption',
        sourceDate: '2026-12-01',
    },
    evidenceIds: [],
};

describe('peer comparison', () => {
    const peers = [
        { instrumentId: 'a', name: 'Alpha', asOf: '2026-03-31', metrics: { pe: 20, roe: 0.18 } },
        { instrumentId: 'b', name: 'Beta', asOf: '2026-03-31', metrics: { pe: 15, roe: null } },
        { instrumentId: 'c', name: 'Gamma', asOf: '2026-03-31', metrics: { pe: 15, roe: 0.22 } },
    ];

    it('ranks values, shares ranks on ties and reports missing metrics', () => {
        const result = comparePeers(peers, ['pe', 'roe']);
        const pe = result.metrics.find((entry) => entry.metric === 'pe') as NonNullable<
            (typeof result.metrics)[number]
        >;
        expect(pe.values.find((entry) => entry.instrumentId === 'a')?.rank).toBe(1);
        expect(pe.values.find((entry) => entry.instrumentId === 'b')?.rank).toBe(2);
        expect(pe.values.find((entry) => entry.instrumentId === 'c')?.rank).toBe(2);
        const roe = result.metrics.find((entry) => entry.metric === 'roe') as NonNullable<
            (typeof result.metrics)[number]
        >;
        expect(roe.values.find((entry) => entry.instrumentId === 'b')?.rank).toBeNull();
        expect(roe.missingFor).toEqual(['b']);
        expect(result.missingMetrics).toEqual([{ instrumentId: 'b', metric: 'roe' }]);
    });

    it('rejects mismatched dates and duplicate instruments', () => {
        expect(() =>
            comparePeers(
                [...peers, { instrumentId: 'a', name: 'Alpha 2', asOf: '2026-03-31', metrics: {} }],
                ['pe'],
            ),
        ).toThrow('duplicate');
        expect(() =>
            comparePeers([{ ...peers[0], asOf: '2025-03-31' } as never, peers[1] as never], ['pe']),
        ).toThrow('same date');
    });
});

describe('investment thesis', () => {
    it('assembles classified claims and labels evidence strength', () => {
        const thesis = buildInvestmentThesis({
            subjectName: 'Synthetic Co',
            asOf: '2026-12-01',
            strengths: [FACT],
            risks: [ASSUMPTION],
            openQuestions: [],
            missingInformation: [
                {
                    statement: 'Debt maturity schedule is not in the evidence.',
                    attribution: {
                        kind: 'missing-information',
                        sourceName: 'Evidence register review',
                        sourceDate: '2026-12-01',
                    },
                    evidenceIds: [],
                },
            ],
            assumptions: ['Revenue grows at 10% a year (operator assumption).'],
        });
        expect(thesis.evidenceStrength).toBe('limited');
        expect(thesis.strengths).toHaveLength(1);
        expect(thesis.risks).toHaveLength(1);
        expect(thesis.disclaimer).toContain('not a recommendation');
        expect(thesis.summary).toContain('1 verified fact');
    });

    it('says plainly when no verified facts support the thesis', () => {
        const thesis = buildInvestmentThesis({
            subjectName: 'Synthetic Co',
            asOf: '2026-12-01',
            strengths: [],
            risks: [ASSUMPTION],
            openQuestions: [],
            missingInformation: [],
            assumptions: [],
        });
        expect(thesis.evidenceStrength).toBe('no-verified-facts');
        expect(thesis.summary).toContain('ungrounded');
    });
});

describe('scenarios', () => {
    const drivers = (growth: number): ScenarioDriver[] => [
        {
            name: 'revenueGrowth',
            value: growth,
            unit: 'fraction-per-year',
            source: 'Operator assumption, 2026-12-01',
        },
    ];

    it('builds bull/base/bear sets and flags a base driver outside the range', () => {
        const set = buildScenarios('Synthetic Co', '2026-12-01', [
            { name: 'bull', narrative: 'Growth accelerates.', drivers: drivers(0.15) },
            { name: 'base', narrative: 'Growth continues.', drivers: drivers(0.2) },
            { name: 'bear', narrative: 'Growth stalls.', drivers: drivers(0.05) },
        ]);
        expect(set.orderingFlags).toHaveLength(1);
        expect(set.orderingFlags[0]).toContain('outside the bull–bear range');
        expect(set.disclaimer).toContain('not forecasts');
    });

    it('accepts an ordered set and requires all three scenarios', () => {
        const set = buildScenarios('Synthetic Co', '2026-12-01', [
            { name: 'bull', narrative: 'Growth accelerates.', drivers: drivers(0.15) },
            { name: 'base', narrative: 'Growth continues.', drivers: drivers(0.1) },
            { name: 'bear', narrative: 'Growth stalls.', drivers: drivers(0.05) },
        ]);
        expect(set.orderingFlags).toEqual([]);
        expect(() =>
            buildScenarios('Synthetic Co', '2026-12-01', [
                { name: 'bull', narrative: 'x', drivers: drivers(0.15) },
                { name: 'base', narrative: 'x', drivers: drivers(0.1) },
            ]),
        ).toThrow("must include a 'bear'");
    });
});
