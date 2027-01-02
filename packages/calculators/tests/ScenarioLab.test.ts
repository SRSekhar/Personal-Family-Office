import { describe, expect, it } from 'vitest';

import {
    MAX_SCENARIO_LAB_BASE_EVENTS,
    MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO,
    MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO,
    applyScenarioLabChanges,
    compareDebtVsInvesting,
    compareScenarioLabScenarios,
    simulateFireLifecycle,
} from '../src/index.js';
import type {
    ScenarioLabFireColumn,
    ScenarioLabLoanColumn,
    ScenarioLabRequest,
    ScenarioLabScenario,
} from '../src/ScenarioLab.js';
import type { FireSimulationInput } from '../src/FireSimulator.js';

const base: FireSimulationInput = {
    asOfDate: '2027-01-01',
    currentAgeYears: 35,
    investableAssetsPaise: 500_000_000,
    illiquidAssetsPaise: 0,
    liabilitiesPaise: 0,
    monthlyContributionPaise: 10_000_000,
    annualContributionGrowthRate: 0.05,
    expectedAnnualReturn: 0.1,
    annualInflationRate: 0.05,
    monthlyExpensesTodayPaise: 5_000_000,
    withdrawalRate: 0.04,
    targetAgeYears: 50,
    lifeExpectancyAgeYears: 85,
};

const unchanged: ScenarioLabScenario = {
    id: 'reference',
    name: 'Reference',
    changes: [{ kind: 'unchanged' }],
};

function requestWith(scenarios: readonly ScenarioLabScenario[]): ScenarioLabRequest {
    return { base, referenceScenarioId: 'reference', scenarios };
}

function fireColumn(
    result: ReturnType<typeof compareScenarioLabScenarios>,
    id: string,
): ScenarioLabFireColumn {
    const column = result.columns.find((entry) => entry.id === id);
    if (column === undefined || column.kind !== 'fire-lifecycle') {
        throw new Error(`Expected a fire-lifecycle column for ${id}.`);
    }
    return column;
}

describe('compareScenarioLabScenarios', () => {
    it('gives identical scenarios an exactly zero delta and preserves caller order', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                { id: 'copy', name: 'Identical copy', changes: [{ kind: 'unchanged' }] },
            ]),
        );

        expect(result.columns.map((column) => column.id)).toEqual(['reference', 'copy']);
        const copy = fireColumn(result, 'copy');
        expect(copy.callerLabel).toBeNull();
        expect(copy.summary).toEqual(fireColumn(result, 'reference').summary);
        expect(copy.deltaVsReference).toEqual({
            balanceAtTargetAgePaise: 0,
            targetCorpusAtTargetAgePaise: 0,
            balanceAtLifeExpectancyPaise: 0,
            monthsToFinancialIndependence: 0,
            financialIndependenceAgeYears: 0,
            totalContributionsPaise: 0,
            totalWithdrawalsPaise: 0,
            netCashflowPaise: 0,
        });
        expect(result.baseAssumptions).toEqual({ ...base, events: [] });
        expect(result.disclaimer).toContain('not forecasts');
        expect(result.disclosures.join(' ')).toContain('never as zero');
    });

    it('is deterministic and echoes frozen effective assumptions', () => {
        const request = requestWith([
            unchanged,
            {
                id: 'expense',
                name: 'Major expense',
                changes: [{ kind: 'major-expense', startMonth: 12, amountPaise: 100_000_000 }],
            },
        ]);
        const first = compareScenarioLabScenarios(request);
        const second = compareScenarioLabScenarios(request);
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));

        const column = fireColumn(first, 'expense');
        expect(Object.isFrozen(column.effectiveInput)).toBe(true);
        expect(Reflect.set(column.effectiveInput, 'expectedAnnualReturn', 0.5)).toBe(false);
        expect(column.effectiveInput.expectedAnnualReturn).toBe(base.expectedAnnualReturn);
        // The column is exactly the canonical engine run on the echoed input.
        expect(column.result).toEqual(simulateFireLifecycle(column.effectiveInput));
    });

    it('shows a major expense reducing corpus and cashflow by the stated amount', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                {
                    id: 'expense',
                    name: 'Major expense',
                    changes: [{ kind: 'major-expense', startMonth: 12, amountPaise: 100_000_000 }],
                },
            ]),
        );
        const reference = fireColumn(result, 'reference');
        const expense = fireColumn(result, 'expense');

        expect(expense.effectiveInput.events).toEqual([
            expect.objectContaining({
                kind: 'major-purchase',
                startMonth: 12,
                amountPaise: 100_000_000,
            }),
        ]);
        expect(expense.summary.cashflow.totalEventNetPaise).toBe(-100_000_000);
        expect(expense.summary.balanceAtTargetAgePaise).toBeLessThan(
            reference.summary.balanceAtTargetAgePaise,
        );
        // Corpus falls, but by less than the expense: FI is delayed, so
        // contributions continue for longer and partly offset it.
        expect(expense.deltaVsReference.balanceAtTargetAgePaise).toBeLessThan(0);
        expect(expense.deltaVsReference.monthsToFinancialIndependence).toBeGreaterThan(0);
        expect(expense.summary.surplusOrShortfallAtTargetAgePaise).toBe(
            expense.summary.balanceAtTargetAgePaise - expense.summary.targetCorpusAtTargetAgePaise,
        );
    });

    it('compares retirement ages and warns the target-age delta spans different dates', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                {
                    id: 'later',
                    name: 'Retire at 55',
                    changes: [{ kind: 'retirement-age', targetAgeYears: 55 }],
                },
            ]),
        );
        const later = fireColumn(result, 'later');
        expect(later.effectiveInput.targetAgeYears).toBe(55);
        expect(later.summary.targetAgeYears).toBe(55);
        expect(later.summary.targetCorpusAtTargetAgePaise).toBeGreaterThan(
            fireColumn(result, 'reference').summary.targetCorpusAtTargetAgePaise,
        );
        expect(later.warnings.join(' ')).toContain('different dates');
    });

    it('distinguishes an absent contribution growth rate from an explicit zero', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                {
                    id: 'keep-growth',
                    name: 'Higher contribution, base growth kept',
                    changes: [
                        { kind: 'contribution-change', monthlyContributionPaise: 12_000_000 },
                    ],
                },
                {
                    id: 'zero-growth',
                    name: 'Higher contribution, no growth',
                    changes: [
                        {
                            kind: 'contribution-change',
                            monthlyContributionPaise: 12_000_000,
                            annualContributionGrowthRate: 0,
                        },
                    ],
                },
            ]),
        );
        expect(fireColumn(result, 'keep-growth').effectiveInput.annualContributionGrowthRate).toBe(
            0.05,
        );
        expect(fireColumn(result, 'zero-growth').effectiveInput.annualContributionGrowthRate).toBe(
            0,
        );
        expect(
            fireColumn(result, 'keep-growth').summary.cashflow.totalContributionsPaise,
        ).toBeGreaterThan(
            fireColumn(result, 'zero-growth').summary.cashflow.totalContributionsPaise,
        );
    });

    it('models income interruption as a stated monthly shortfall, reported separately', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                {
                    id: 'interruption',
                    name: 'One year without income',
                    changes: [
                        {
                            kind: 'income-interruption',
                            startMonth: 6,
                            durationMonths: 12,
                            monthlyShortfallPaise: 10_000_000,
                        },
                    ],
                },
            ]),
        );
        const column = fireColumn(result, 'interruption');
        expect(column.summary.cashflow.totalEventNetPaise).toBe(-120_000_000);
        expect(column.summary.balanceAtTargetAgePaise).toBeLessThan(
            fireColumn(result, 'reference').summary.balanceAtTargetAgePaise,
        );
        expect(column.warnings.join(' ')).toContain('monthly cashflow shortfall');
        // Gross contributions stay visible; they are not netted away silently.
        expect(column.effectiveInput.monthlyContributionPaise).toBe(base.monthlyContributionPaise);
        expect(column.summary.cashflow.totalContributionsPaise).toBeGreaterThan(0);
    });

    it('echoes adverse/base/best as caller labels only, without ranking or a verdict', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                { ...unchanged, callerLabel: 'base' },
                {
                    id: 'labelled-best',
                    name: 'Caller calls this best',
                    callerLabel: 'best',
                    changes: [{ kind: 'assumption-change', expectedAnnualReturn: 0.04 }],
                },
                {
                    id: 'labelled-adverse',
                    name: 'Caller calls this adverse',
                    callerLabel: 'adverse',
                    changes: [{ kind: 'assumption-change', expectedAnnualReturn: 0.14 }],
                },
            ]),
        );
        expect(result.columns.map((column) => column.callerLabel)).toEqual([
            'base',
            'best',
            'adverse',
        ]);
        // The labels do not follow the outcomes and are not corrected.
        expect(fireColumn(result, 'labelled-best').summary.balanceAtTargetAgePaise).toBeLessThan(
            fireColumn(result, 'labelled-adverse').summary.balanceAtTargetAgePaise,
        );
        for (const column of result.columns) {
            expect(Object.keys(column)).not.toContain('rank');
            expect(Object.keys(column)).not.toContain('recommended');
            expect(Object.keys(column)).not.toContain('verdict');
        }
    });

    it('reports an unreached FIRE age and its delta as null, never zero', () => {
        const weakBase: FireSimulationInput = {
            ...base,
            investableAssetsPaise: 0,
            monthlyContributionPaise: 100_000,
            monthlyExpensesTodayPaise: 20_000_000,
        };
        const result = compareScenarioLabScenarios({
            base: weakBase,
            referenceScenarioId: 'reference',
            scenarios: [
                unchanged,
                {
                    id: 'expense',
                    name: 'Major expense',
                    changes: [{ kind: 'major-expense', startMonth: 0, amountPaise: 1_000_000 }],
                },
            ],
        });
        const column = fireColumn(result, 'expense');
        expect(column.summary.monthsToFinancialIndependence).toBeNull();
        expect(column.summary.financialIndependenceAgeYears).toBeNull();
        expect(column.deltaVsReference.monthsToFinancialIndependence).toBeNull();
        expect(column.deltaVsReference.financialIndependenceAgeYears).toBeNull();
        expect(column.warnings.join(' ')).toContain('not zero');
    });

    it('delegates loan prepayment vs invest to the canonical comparison, with no reference delta', () => {
        const change = {
            kind: 'loan-prepayment-vs-invest' as const,
            outstandingPrincipalPaise: 50_000_000,
            annualInterestRatePercent: 9,
            currentMonthlyPaymentPaise: 1_000_000,
            extraMonthlyPaise: 500_000,
            assumedAnnualReturn: 0.1,
            firstPaymentDate: '2027-02-01',
        };
        const result = compareScenarioLabScenarios(
            requestWith([unchanged, { id: 'loan', name: 'Prepay vs invest', changes: [change] }]),
        );
        const column = result.columns.find((entry) => entry.id === 'loan') as ScenarioLabLoanColumn;
        expect(column.kind).toBe('loan-prepayment-vs-invest');
        expect(column.comparison).toEqual(
            compareDebtVsInvesting({
                outstandingPrincipalPaise: change.outstandingPrincipalPaise,
                annualInterestRatePercent: change.annualInterestRatePercent,
                currentMonthlyPaymentPaise: change.currentMonthlyPaymentPaise,
                extraMonthlyPaise: change.extraMonthlyPaise,
                assumedAnnualReturn: change.assumedAnnualReturn,
                firstPaymentDate: new Date('2027-02-01T00:00:00.000Z'),
            }),
        );
        expect(column.comparison.interestSavedPaise).toBeGreaterThan(0);
        expect(column.comparison.monthsSaved).toBeGreaterThan(0);
        expect(column.investedGrowthMinusInterestSavedPaise).toBe(
            column.comparison.investedGrowthPaise - column.comparison.interestSavedPaise,
        );
        expect(column.deltaVsReference).toBeNull();
        expect(column.deltaUnavailableReason).toContain('loan-payoff basis');
        expect(column.assumptions).toEqual(change);
        expect(column.warnings.join(' ')).toContain('Neither side is recommended');
    });

    it('previews the effective input and refuses a lifecycle preview for the loan column', () => {
        const effective = applyScenarioLabChanges(base, {
            id: 'later',
            name: 'Retire at 55',
            changes: [
                { kind: 'retirement-age', targetAgeYears: 55 },
                { kind: 'major-expense', startMonth: 24, amountPaise: 5_000_000 },
            ],
        });
        expect(effective.targetAgeYears).toBe(55);
        expect(effective.events).toHaveLength(1);

        expect(() =>
            applyScenarioLabChanges(base, {
                id: 'loan',
                name: 'Prepay vs invest',
                changes: [
                    {
                        kind: 'loan-prepayment-vs-invest',
                        outstandingPrincipalPaise: 50_000_000,
                        annualInterestRatePercent: 9,
                        currentMonthlyPaymentPaise: 1_000_000,
                        extraMonthlyPaise: 500_000,
                        assumedAnnualReturn: 0.1,
                        firstPaymentDate: '2027-02-01',
                    },
                ],
            }),
        ).toThrow(RangeError);
    });

    it.each([
        ['a single scenario', (): unknown => compareScenarioLabScenarios(requestWith([unchanged]))],
        [
            'duplicate scenario ids',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([unchanged, { ...unchanged, name: 'Again' }]),
                ),
        ],
        [
            'an unknown reference id',
            (): unknown =>
                compareScenarioLabScenarios({
                    base,
                    referenceScenarioId: 'missing',
                    scenarios: [
                        unchanged,
                        { id: 'copy', name: 'Copy', changes: [{ kind: 'unchanged' }] },
                    ],
                }),
        ],
        [
            'empty changes',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([unchanged, { id: 'empty', name: 'Empty', changes: [] }]),
                ),
        ],
        [
            'an unknown change kind',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [{ kind: 'windfall' } as never],
                        },
                    ]),
                ),
        ],
        [
            'a misspelled change field',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [{ kind: 'major-expense', startMonth: 1, amount: 5 } as never],
                        },
                    ]),
                ),
        ],
        [
            'a missing expense amount (missing is not zero)',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [{ kind: 'major-expense', startMonth: 1 } as never],
                        },
                    ]),
                ),
        ],
        [
            'an expense at or beyond the horizon',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [
                                { kind: 'major-expense', startMonth: 600, amountPaise: 1_000 },
                            ],
                        },
                    ]),
                ),
        ],
        [
            'an interruption extending beyond the horizon',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [
                                {
                                    kind: 'income-interruption',
                                    startMonth: 595,
                                    durationMonths: 12,
                                    monthlyShortfallPaise: 1_000,
                                },
                            ],
                        },
                    ]),
                ),
        ],
        [
            'duplicate singleton changes',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [
                                { kind: 'retirement-age', targetAgeYears: 55 },
                                { kind: 'retirement-age', targetAgeYears: 60 },
                            ],
                        },
                    ]),
                ),
        ],
        [
            'unchanged combined with another change',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [
                                { kind: 'unchanged' },
                                { kind: 'major-expense', startMonth: 1, amountPaise: 1_000 },
                            ],
                        },
                    ]),
                ),
        ],
        [
            'an empty assumption change',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        { id: 'x', name: 'X', changes: [{ kind: 'assumption-change' }] },
                    ]),
                ),
        ],
        [
            'a retirement age at or before the current age',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [{ kind: 'retirement-age', targetAgeYears: 35 }],
                        },
                    ]),
                ),
        ],
        [
            'a blank caller label',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'x',
                            name: 'X',
                            callerLabel: '  ',
                            changes: [{ kind: 'unchanged' }],
                        },
                    ]),
                ),
        ],
        [
            'a missing base return assumption',
            (): unknown => {
                const { expectedAnnualReturn: _omitted, ...rest } = base;
                return compareScenarioLabScenarios({
                    base: rest as FireSimulationInput,
                    referenceScenarioId: 'reference',
                    scenarios: [
                        unchanged,
                        { id: 'copy', name: 'Copy', changes: [{ kind: 'unchanged' }] },
                    ],
                });
            },
        ],
        [
            'an unknown base field',
            (): unknown =>
                compareScenarioLabScenarios({
                    base: { ...base, expectedReturn: 0.1 } as FireSimulationInput,
                    referenceScenarioId: 'reference',
                    scenarios: [
                        unchanged,
                        { id: 'copy', name: 'Copy', changes: [{ kind: 'unchanged' }] },
                    ],
                }),
        ],
        [
            'the loan column as reference',
            (): unknown =>
                compareScenarioLabScenarios({
                    base,
                    referenceScenarioId: 'loan',
                    scenarios: [
                        unchanged,
                        {
                            id: 'loan',
                            name: 'Prepay vs invest',
                            changes: [
                                {
                                    kind: 'loan-prepayment-vs-invest',
                                    outstandingPrincipalPaise: 50_000_000,
                                    annualInterestRatePercent: 9,
                                    currentMonthlyPaymentPaise: 1_000_000,
                                    extraMonthlyPaise: 500_000,
                                    assumedAnnualReturn: 0.1,
                                    firstPaymentDate: '2027-02-01',
                                },
                            ],
                        },
                    ],
                }),
        ],
        [
            'an impossible loan first payment date',
            (): unknown =>
                compareScenarioLabScenarios(
                    requestWith([
                        unchanged,
                        {
                            id: 'loan',
                            name: 'Prepay vs invest',
                            changes: [
                                {
                                    kind: 'loan-prepayment-vs-invest',
                                    outstandingPrincipalPaise: 50_000_000,
                                    annualInterestRatePercent: 9,
                                    currentMonthlyPaymentPaise: 1_000_000,
                                    extraMonthlyPaise: 500_000,
                                    assumedAnnualReturn: 0.1,
                                    firstPaymentDate: '2027-02-31',
                                },
                            ],
                        },
                    ]),
                ),
        ],
    ])('refuses %s', (_description, run) => {
        expect(run).toThrow(RangeError);
    });
    it('summary carries simulatedToAgeYears so ending balance is not mislabelled', () => {
        const result = compareScenarioLabScenarios(
            requestWith([
                unchanged,
                { id: 'copy', name: 'Identical copy', changes: [{ kind: 'unchanged' }] },
            ]),
        );
        const column = fireColumn(result, 'reference');
        expect(column.summary.lifeExpectancyAgeYears).toBe(base.lifeExpectancyAgeYears);
        expect(column.summary.simulatedToAgeYears).toBe(column.result.simulationEndAgeYears);
        expect(column.summary.simulatedToAgeYears).toBeLessThanOrEqual(
            column.summary.lifeExpectancyAgeYears,
        );
        expect(result.disclosures.join(' ')).toMatch(/never be colour-coded/);
    });

    it('caps changes per scenario', () => {
        const changes = Array.from(
            { length: MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO + 1 },
            (_, i) => ({
                kind: 'major-expense' as const,
                startMonth: i + 1,
                amountPaise: 100_000,
            }),
        );
        expect(() =>
            compareScenarioLabScenarios(
                requestWith([unchanged, { id: 'many', name: 'Many', changes }]),
            ),
        ).toThrow(/at most 20 changes/);
    });

    it('caps generated events per scenario and base events, refusing unknown event fields', () => {
        // Each 700-month interruption fits the 720-month horizon to
        // age 95; together they would generate 1400 engine events.
        expect(() =>
            compareScenarioLabScenarios({
                base: { ...base, lifeExpectancyAgeYears: 95 },
                referenceScenarioId: 'reference',
                scenarios: [
                    unchanged,
                    {
                        id: 'interrupted',
                        name: 'Interrupted twice',
                        changes: [
                            {
                                kind: 'income-interruption',
                                startMonth: 0,
                                durationMonths: 700,
                                monthlyShortfallPaise: 100,
                            },
                            {
                                kind: 'income-interruption',
                                startMonth: 0,
                                durationMonths: 700,
                                monthlyShortfallPaise: 100,
                            },
                        ],
                    },
                ],
            }),
        ).toThrow(
            new RegExp(
                `more than ${String(MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO)} engine events`,
            ),
        );
        const manyBaseEvents = Array.from(
            { length: MAX_SCENARIO_LAB_BASE_EVENTS + 1 },
            (_, index) => ({
                id: `e${String(index)}`,
                label: 'Event',
                kind: 'one-off-outflow' as const,
                startMonth: 1,
                amountPaise: 100,
            }),
        );
        expect(() =>
            compareScenarioLabScenarios({
                base: { ...base, events: manyBaseEvents },
                referenceScenarioId: 'reference',
                scenarios: [
                    unchanged,
                    { id: 'copy', name: 'Copy', changes: [{ kind: 'unchanged' }] },
                ],
            }),
        ).toThrow(new RegExp(`at most ${String(MAX_SCENARIO_LAB_BASE_EVENTS)} base events`));
        expect(() =>
            compareScenarioLabScenarios({
                base: {
                    ...base,
                    events: [
                        {
                            id: 'e1',
                            label: 'Expense',
                            kind: 'major-purchase',
                            startMonth: 1,
                            amountPaise: 100,
                            // @ts-expect-error unknown event fields are refused at runtime
                            surprise: true,
                        },
                    ],
                },
                referenceScenarioId: 'reference',
                scenarios: [
                    unchanged,
                    { id: 'copy', name: 'Copy', changes: [{ kind: 'unchanged' }] },
                ],
            }),
        ).toThrow(/unknown field "surprise"/);
    });
});
