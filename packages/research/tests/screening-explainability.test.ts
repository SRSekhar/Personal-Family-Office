import { describe, expect, it } from 'vitest';

import type { ScreenCriteriaSet, ScreenInstrumentInput } from '../src/screening-explainability.js';
import {
    MAX_SCREEN_CRITERIA,
    MAX_SCREEN_INSTRUMENTS,
    explainScreen,
    explainScreenForInstruments,
} from '../src/screening-explainability.js';

// Synthetic caller-supplied fixtures only; no market data, no
// universe, no recommendation. Hand-checked ratios:
// debt/equity 250000/500000 = 0.5; ROCE 225000/1500000 = 0.15;
// ROE 100000/500000 = 0.2; cash-flow quality 120000/100000 = 1.2;
// revenue and EPS CAGR 100 -> 121 (10 -> 12.1) over 2 years = 0.1;
// P/E 20000/1000 = 20; P/B 20000/5000 = 4; EV/EBITDA = 40;
// dividend yield 400/20000 = 0.02.
const AS_OF = '2026-12-31T00:00:00.000Z';
const SOURCE = {
    sourceName: 'Synthetic caller filing extract',
    sourceTimestamp: '2026-12-15T00:00:00.000Z',
    sourceReference: 'fixture-filing-1',
} as const;

function criteriaSet(overrides: Partial<ScreenCriteriaSet> = {}): ScreenCriteriaSet {
    return {
        id: 'synthetic-quality-screen',
        version: 1,
        criteria: [
            { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: 0.5 },
            {
                id: 'roce',
                metric: 'return-on-capital-employed',
                operator: 'at-least',
                threshold: 0.15,
            },
            { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: 0.15 },
            {
                id: 'cash-flow',
                metric: 'cash-flow-quality',
                operator: 'at-least',
                threshold: 1,
            },
            {
                id: 'growth',
                metric: 'revenue-growth-cagr',
                operator: 'at-least',
                threshold: 0.1,
            },
            { id: 'valuation', metric: 'price-to-earnings', operator: 'at-most', threshold: 20 },
        ],
        ...overrides,
    };
}

function instrument(overrides: Partial<ScreenInstrumentInput> = {}): ScreenInstrumentInput {
    return {
        instrumentId: 'synthetic-1',
        name: 'Synthetic One',
        asOf: AS_OF,
        source: SOURCE,
        financials: {
            revenuePaise: 1_000_000,
            operatingProfitPaise: 225_000,
            netProfitPaise: 100_000,
            equityPaise: 500_000,
            capitalEmployedPaise: 1_500_000,
            totalDebtPaise: 250_000,
            operatingCashFlowPaise: 120_000,
            marketPricePaise: 20_000,
            earningsPerSharePaise: 1_000,
            revenueSeries: [
                { period: 'FY24', value: 100 },
                { period: 'FY26', value: 121 },
            ],
            revenueSeriesYears: 2,
        },
        ...overrides,
    };
}

describe('screening explainability (WP30-13)', () => {
    it('explains every criterion with actual value, threshold and source passthrough', () => {
        const report = explainScreen(criteriaSet(), instrument());
        expect(report.schemaVersion).toBe(1);
        expect(report.criteriaSetId).toBe('synthetic-quality-screen');
        expect(report.criteriaVersion).toBe(1);
        expect(report.outcome).toBe('all-criteria-pass');
        expect(report.counts).toEqual({ pass: 6, fail: 0, missing: 0, total: 6 });
        const leverage = report.criteria[0];
        expect(leverage).toMatchObject({
            criterionId: 'leverage',
            metric: 'debt-to-equity',
            operator: 'at-most',
            threshold: 0.5,
            actualValue: 0.5,
            status: 'pass',
            missingInputs: [],
            source: SOURCE,
        });
        expect(leverage?.explanation).toContain('actual 0.5');
        expect(leverage?.explanation).toContain('at most 0.5');
        expect(leverage?.explanation).toContain(SOURCE.sourceName);
        expect(leverage?.explanation).toContain(SOURCE.sourceTimestamp);
        expect(
            report.criteria.filter((_, index) => index !== 4).map((entry) => entry.actualValue),
        ).toEqual([0.5, 0.15, 0.2, 1.2, 20]);
        // CAGR comes from the canonical Math.pow computation.
        expect(report.criteria[4]?.actualValue).toBeCloseTo(0.1, 10);
        expect(report.limitations.join(' ')).toMatch(/not a recommendation/i);
    });

    it('treats boundary equality as a pass for both operators', () => {
        // Debt/equity, ROCE, growth and P/E above sit exactly on
        // their thresholds (at-most and at-least) and all pass.
        const report = explainScreen(criteriaSet(), instrument());
        expect(report.criteria.every((entry) => entry.status === 'pass')).toBe(true);
        const justBelow = explainScreen(
            criteriaSet({
                criteria: [
                    {
                        id: 'roe',
                        metric: 'return-on-equity',
                        operator: 'at-least',
                        threshold: 0.200_001,
                    },
                ],
            }),
            instrument(),
        );
        expect(justBelow.criteria[0]?.status).toBe('fail');
        expect(justBelow.outcome).toBe('criteria-not-met');
    });

    it('keeps missing data missing: null actual, named inputs, incomplete outcome', () => {
        const sparse = instrument({
            financials: { netProfitPaise: 100_000, equityPaise: 500_000 },
        });
        const report = explainScreen(criteriaSet(), sparse);
        expect(report.outcome).toBe('incomplete-missing-data');
        expect(report.counts).toEqual({ pass: 1, fail: 0, missing: 5, total: 6 });
        const leverage = report.criteria[0];
        expect(leverage?.status).toBe('missing');
        expect(leverage?.actualValue).toBeNull();
        expect(leverage?.actualValue).not.toBe(0);
        expect(leverage?.missingInputs).toEqual(['totalDebtPaise']);
        expect(leverage?.unavailableReason).toContain('totalDebtPaise not supplied');
        expect(leverage?.explanation).toMatch(/not treated as zero/i);
        const growth = report.criteria[4];
        expect(growth?.status).toBe('missing');
        expect(growth?.missingInputs).toEqual(['revenueSeries', 'revenueSeriesYears']);
    });

    it('reports a zero denominator as missing, never as a zero ratio', () => {
        const report = explainScreen(
            criteriaSet({
                criteria: [
                    { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: 0 },
                ],
            }),
            instrument({ financials: { netProfitPaise: 100_000, equityPaise: 0 } }),
        );
        expect(report.criteria[0]?.status).toBe('missing');
        expect(report.criteria[0]?.actualValue).toBeNull();
        expect(report.criteria[0]?.unavailableReason).toContain('zero');
        expect(report.outcome).toBe('incomplete-missing-data');
    });

    it('a fail alongside missing data is criteria-not-met with both counts visible', () => {
        const report = explainScreen(
            criteriaSet(),
            instrument({
                financials: {
                    netProfitPaise: 100_000,
                    equityPaise: 500_000,
                    totalDebtPaise: 400_000, // debt/equity 0.8 > 0.5: fail
                },
            }),
        );
        expect(report.outcome).toBe('criteria-not-met');
        expect(report.counts.fail).toBe(1);
        expect(report.counts.missing).toBeGreaterThan(0);
    });

    it('versioned criteria: a tightened v2 flips the row and the report carries v2', () => {
        const v2 = criteriaSet({
            version: 2,
            criteria: [
                { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: 0.4 },
            ],
        });
        const report = explainScreen(v2, instrument());
        expect(report.criteriaVersion).toBe(2);
        expect(report.criteria[0]).toMatchObject({
            threshold: 0.4,
            actualValue: 0.5,
            status: 'fail',
        });
        expect(report.outcome).toBe('criteria-not-met');
    });

    it('passes a per-metric source override through for that metric only', () => {
        const priceSource = {
            sourceName: 'Synthetic caller price note',
            sourceTimestamp: '2026-12-30T00:00:00.000Z',
        };
        const report = explainScreen(
            criteriaSet(),
            instrument({ metricSources: { 'price-to-earnings': priceSource } }),
        );
        expect(report.criteria[5]?.source).toEqual(priceSource);
        expect(report.criteria[0]?.source).toEqual(SOURCE);
    });

    it('refuses promoter-pledge and governance criteria the model cannot support', () => {
        for (const metric of ['promoter-pledge', 'governance-score']) {
            const bad = criteriaSet({
                criteria: [
                    {
                        id: 'unsupported',
                        metric: metric as ScreenCriteriaSet['criteria'][number]['metric'],
                        operator: 'at-most',
                        threshold: 0.1,
                    },
                ],
            });
            expect(() => explainScreen(bad, instrument())).toThrow(/not supported/i);
            expect(() => explainScreen(bad, instrument())).toThrow(
                /refused rather than estimated/i,
            );
        }
    });

    it('fails closed on malformed criteria, instruments and sources', () => {
        expect(() => explainScreen(criteriaSet({ criteria: [] }), instrument())).toThrow(
            /at least one criterion/i,
        );
        expect(() => explainScreen(criteriaSet({ version: 0 }), instrument())).toThrow(
            /positive integer/i,
        );
        expect(() =>
            explainScreen(
                criteriaSet({
                    criteria: [
                        {
                            id: 'x',
                            metric: 'return-on-equity',
                            operator: 'at-least',
                            threshold: 0.1,
                        },
                        {
                            id: 'x',
                            metric: 'return-on-equity',
                            operator: 'at-most',
                            threshold: 0.3,
                        },
                    ],
                }),
                instrument(),
            ),
        ).toThrow(/duplicated/i);
        expect(() =>
            explainScreen(
                criteriaSet({
                    criteria: [
                        {
                            id: 'x',
                            metric: 'return-on-equity',
                            operator: 'at-least',
                            threshold: Number.NaN,
                        },
                    ],
                }),
                instrument(),
            ),
        ).toThrow(/finite/i);
        expect(() => explainScreen(criteriaSet(), instrument({ asOf: '2026-12-31' }))).toThrow(
            /canonical ISO-8601/i,
        );
        expect(() =>
            explainScreen(
                criteriaSet(),
                instrument({
                    source: { sourceName: 'Future', sourceTimestamp: '2027-01-01T00:00:00.000Z' },
                }),
            ),
        ).toThrow(/lookahead/i);
        expect(() =>
            explainScreen(
                criteriaSet(),
                instrument({
                    financials: { netProfitPaise: Number.POSITIVE_INFINITY, equityPaise: 1 },
                }),
            ),
        ).toThrow(/finite/i);
        expect(() =>
            explainScreen(
                criteriaSet(),
                instrument({
                    financials: { promoterPledgePercent: 5 } as ScreenInstrumentInput['financials'],
                }),
            ),
        ).toThrow(/unknown field 'promoterPledgePercent'/i);
    });

    it('inherits the canonical model boundary: negative profit fails closed, not screened', () => {
        expect(() =>
            explainScreen(
                criteriaSet(),
                instrument({ financials: { netProfitPaise: -100_000, equityPaise: 500_000 } }),
            ),
        ).toThrow(/must not be negative/i);
    });

    it('is deterministic and does not mutate its inputs', () => {
        const set = criteriaSet();
        const input = instrument();
        const before = JSON.stringify({ set, input });
        const first = explainScreen(set, input);
        const second = explainScreen(set, input);
        expect(first).toEqual(second);
        expect(JSON.stringify({ set, input })).toBe(before);
    });

    it('batch: caller order preserved (never ranked), empty and duplicates refused', () => {
        const failing = instrument({
            instrumentId: 'synthetic-failing',
            financials: { netProfitPaise: 100_000, equityPaise: 500_000, totalDebtPaise: 400_000 },
        });
        const reports = explainScreenForInstruments(criteriaSet(), [failing, instrument()]);
        expect(reports.map((report) => report.instrumentId)).toEqual([
            'synthetic-failing',
            'synthetic-1',
        ]);
        expect(reports[0]?.outcome).toBe('criteria-not-met');
        expect(reports[1]?.outcome).toBe('all-criteria-pass');
        expect(() => explainScreenForInstruments(criteriaSet(), [])).toThrow(
            /no universe is invented/i,
        );
        expect(() =>
            explainScreenForInstruments(criteriaSet(), [instrument(), instrument()]),
        ).toThrow(/duplicate instrument/i);
    });
    it('growth series present but unusable: missing names the series, never empty', () => {
        const onePoint = explainScreen(
            criteriaSet(),
            instrument({
                financials: {
                    revenueSeries: [{ period: 'FY26', value: 121 }],
                    revenueSeriesYears: 2,
                },
            }),
        );
        const growth = onePoint.criteria.find((c) => c.metric === 'revenue-growth-cagr');
        expect(growth?.status).toBe('missing');
        expect(growth?.actualValue).toBeNull();
        expect(growth?.missingInputs).toEqual(['revenueSeries']);
        expect(growth?.unavailableReason).toMatch(/at least two series points/);
        expect(growth?.explanation).not.toContain('Cannot compute:  not supplied');
    });

    it('explanation never prints actual as equal to threshold when they differ', () => {
        // ROE = 100000/500000 = 0.2 exactly; threshold a hair above it
        // rounds to the same 6-significant-digit text but must fail.
        const report = explainScreen(
            criteriaSet({
                criteria: [
                    { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: 0.2000001 },
                ],
            }),
            instrument(),
        );
        expect(report.criteria[0]?.status).toBe('fail');
        expect(report.criteria[0]?.explanation).toContain('actual 0.2,');
        expect(report.criteria[0]?.explanation).toContain('0.2000001');
    });

    it('caps criteria and instruments at package level', () => {
        const manyCriteria = Array.from({ length: MAX_SCREEN_CRITERIA + 1 }, (_, i) => ({
            id: `c${String(i)}`,
            metric: 'return-on-equity' as const,
            operator: 'at-least' as const,
            threshold: 0,
        }));
        expect(() => explainScreen(criteriaSet({ criteria: manyCriteria }), instrument())).toThrow(
            /at most 50/,
        );
        const many = Array.from({ length: MAX_SCREEN_INSTRUMENTS + 1 }, (_, i) =>
            instrument({ instrumentId: `synthetic-${String(i)}` }),
        );
        expect(() => explainScreenForInstruments(criteriaSet(), many)).toThrow(/at most 100/);
    });
});
