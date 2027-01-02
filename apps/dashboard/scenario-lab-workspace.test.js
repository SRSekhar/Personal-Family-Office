import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
    MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO as PACKAGE_MAX_CHANGES,
    MAX_SCENARIO_LAB_SCENARIOS as PACKAGE_MAX_SCENARIOS,
    compareScenarioLabScenarios,
} from '@pfo/calculators';

import {
    MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO,
    MAX_SCENARIO_LAB_SCENARIOS,
    SCENARIO_LAB_CHANGE_KINDS,
    SCENARIO_LAB_COPY,
    SCENARIO_LAB_ENDPOINT,
    buildScenarioLabRequest,
    formatScenarioLabDeltaPaise,
    formatScenarioLabPaise,
    mountScenarioLabWorkspace,
    scenarioLabViewModel,
    scenarioLabWorkspaceCss,
    submitScenarioLabComparison,
} from './scenario-lab-workspace.js';

// Caller-supplied fixture assumptions (test data only; the workspace
// itself ships no default return, inflation or contribution).
const baseForm = {
    asOfDate: '2027-01-01',
    currentAgeYears: '35',
    investableAssetsRupees: '5000000',
    illiquidAssetsRupees: '0',
    liabilitiesRupees: '0',
    monthlyContributionRupees: '100000',
    annualContributionGrowthPercent: '5',
    expectedAnnualReturnPercent: '10',
    annualInflationPercent: '5',
    monthlyExpensesTodayRupees: '50000',
    withdrawalRatePercent: '4',
    targetAgeYears: '50',
    lifeExpectancyAgeYears: '85',
};

function formWith(scenarios, referenceScenarioId = 'reference') {
    return { base: { ...baseForm }, referenceScenarioId, scenarios };
}

const unchanged = { id: 'reference', name: 'Reference', changes: [{ kind: 'unchanged' }] };

describe('scenario lab workspace request builder', () => {
    it('mirrors the canonical caps and change kinds', () => {
        expect(MAX_SCENARIO_LAB_SCENARIOS).toBe(PACKAGE_MAX_SCENARIOS);
        expect(MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO).toBe(PACKAGE_MAX_CHANGES);
        expect(SCENARIO_LAB_CHANGE_KINDS.map((entry) => entry.kind)).toEqual([
            'unchanged',
            'retirement-age',
            'contribution-change',
            'income-interruption',
            'major-expense',
            'assumption-change',
            'loan-prepayment-vs-invest',
        ]);
        expect(SCENARIO_LAB_ENDPOINT).toBe('/api/v1/scenarios/compare');
    });

    it('converts rupees to exact paise and percents to decimals, honouring explicit zero', () => {
        const request = buildScenarioLabRequest(
            formWith([
                unchanged,
                {
                    id: 'pause-growth',
                    name: 'No contribution growth',
                    callerLabel: 'my words',
                    changes: [
                        {
                            kind: 'contribution-change',
                            monthlyContributionRupees: '0',
                            annualContributionGrowthPercent: '0',
                        },
                    ],
                },
            ]),
        );
        expect(request.base).toEqual({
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
        });
        expect(request.scenarios[1]).toEqual({
            id: 'pause-growth',
            name: 'No contribution growth',
            callerLabel: 'my words',
            changes: [
                {
                    kind: 'contribution-change',
                    monthlyContributionPaise: 0,
                    annualContributionGrowthRate: 0,
                },
            ],
        });
        // The built request is accepted by the canonical package as-is.
        expect(() => compareScenarioLabScenarios(request)).not.toThrow();
    });

    it('omits blank optional change fields so the base value applies, and omits a blank label', () => {
        const request = buildScenarioLabRequest(
            formWith([
                unchanged,
                {
                    id: 'lower-return',
                    name: 'Lower return only',
                    callerLabel: '  ',
                    changes: [{ kind: 'assumption-change', expectedAnnualReturnPercent: '6' }],
                },
            ]),
        );
        expect(request.scenarios[1]).toEqual({
            id: 'lower-return',
            name: 'Lower return only',
            changes: [{ kind: 'assumption-change', expectedAnnualReturn: 0.06 }],
        });
        const result = compareScenarioLabScenarios(request);
        expect(result.columns[1].callerLabel).toBeNull();
        expect(result.columns[1].effectiveInput.annualInflationRate).toBe(0.05);
    });

    it('passes the loan interest rate through as a percent and the assumed return as a decimal', () => {
        const request = buildScenarioLabRequest(
            formWith([
                unchanged,
                {
                    id: 'loan',
                    name: 'Prepay or invest',
                    changes: [
                        {
                            kind: 'loan-prepayment-vs-invest',
                            outstandingPrincipalRupees: '2000000',
                            annualInterestRatePercent: '9',
                            currentMonthlyPaymentRupees: '25000',
                            extraMonthlyRupees: '10000',
                            assumedAnnualReturnPercent: '10',
                            firstPaymentDate: '2027-02-01',
                        },
                    ],
                },
            ]),
        );
        expect(request.scenarios[1].changes[0]).toEqual({
            kind: 'loan-prepayment-vs-invest',
            outstandingPrincipalPaise: 200_000_000,
            annualInterestRatePercent: 9,
            currentMonthlyPaymentPaise: 2_500_000,
            extraMonthlyPaise: 1_000_000,
            assumedAnnualReturn: 0.1,
            firstPaymentDate: '2027-02-01',
        });
        expect(() => compareScenarioLabScenarios(request)).not.toThrow();
    });

    it('names every missing base input instead of treating blank as zero', () => {
        const form = formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]);
        form.base.expectedAnnualReturnPercent = '';
        form.base.annualInflationPercent = ' ';
        delete form.base.monthlyExpensesTodayRupees;
        let message = '';
        try {
            buildScenarioLabRequest(form);
        } catch (error) {
            message = error.message;
        }
        expect(message).toContain('Expected annual return');
        expect(message).toContain('Annual inflation');
        expect(message).toContain('Monthly expenses today');
        expect(message).toContain('blank is not treated as zero');
    });

    it('refuses sub-paise money, an empty assumption change and duplicate singletons', () => {
        expect(() =>
            buildScenarioLabRequest(
                formWith([
                    unchanged,
                    {
                        id: 'expense',
                        name: 'Expense',
                        changes: [
                            { kind: 'major-expense', startMonth: '12', amountRupees: '100.001' },
                        ],
                    },
                ]),
            ),
        ).toThrow(/paise/);
        expect(() =>
            buildScenarioLabRequest(
                formWith([
                    unchanged,
                    { id: 'empty', name: 'Empty', changes: [{ kind: 'assumption-change' }] },
                ]),
            ),
        ).toThrow(/must supply a return and\/or an inflation/);
        expect(() =>
            buildScenarioLabRequest(
                formWith([
                    unchanged,
                    {
                        id: 'twice',
                        name: 'Twice',
                        changes: [
                            { kind: 'retirement-age', targetAgeYears: '52' },
                            { kind: 'retirement-age', targetAgeYears: '55' },
                        ],
                    },
                ]),
            ),
        ).toThrow(/duplicate/);
    });

    it('refuses fewer than two scenarios, a loan reference and combined standalone kinds', () => {
        expect(() => buildScenarioLabRequest(formWith([unchanged]))).toThrow(
            /At least two scenarios/,
        );
        const loan = {
            id: 'loan',
            name: 'Loan',
            changes: [
                {
                    kind: 'loan-prepayment-vs-invest',
                    outstandingPrincipalRupees: '2000000',
                    annualInterestRatePercent: '9',
                    currentMonthlyPaymentRupees: '25000',
                    extraMonthlyRupees: '10000',
                    assumedAnnualReturnPercent: '10',
                    firstPaymentDate: '2027-02-01',
                },
            ],
        };
        expect(() => buildScenarioLabRequest(formWith([loan, unchanged], 'loan'))).toThrow(
            /reference scenario must be a lifecycle scenario/,
        );
        expect(() =>
            buildScenarioLabRequest(
                formWith([
                    unchanged,
                    {
                        id: 'mixed',
                        name: 'Mixed',
                        changes: [
                            { kind: 'unchanged' },
                            { kind: 'major-expense', startMonth: '1', amountRupees: '1000' },
                        ],
                    },
                ]),
            ),
        ).toThrow(/must be the only change/);
    });
});

describe('scenario lab workspace view model', () => {
    it('renders identical scenarios with an exactly-zero delta, in caller order', () => {
        const request = buildScenarioLabRequest(
            formWith(
                [{ id: 'zeta', name: 'Zeta first', changes: [{ kind: 'unchanged' }] }, unchanged],
                'reference',
            ),
        );
        const viewModel = scenarioLabViewModel(compareScenarioLabScenarios(request));
        expect(viewModel.columns.map((column) => column.id)).toEqual(['zeta', 'reference']);
        expect(viewModel.columns[1].isReference).toBe(true);
        const zeta = viewModel.columns[0];
        expect(zeta.callerLabelText).toBe('no caller label');
        for (const row of zeta.deltaRows) {
            expect(row.value).toContain('no difference');
        }
        expect(viewModel.advisoryOnly).toBe(true);
        expect(viewModel.disclaimer).toContain('not forecasts');
        expect(viewModel.disclosures.join(' ')).toContain('never as zero');
        expect(viewModel.baseAssumptionLines.join(' ')).toContain('caller-supplied');
    });

    it('shows an unreached FI and its delta as unknown, never zero, with warnings visible', () => {
        const request = buildScenarioLabRequest(
            formWith([
                unchanged,
                {
                    id: 'no-return',
                    name: 'Zero return, zero contribution',
                    callerLabel: 'best',
                    changes: [
                        {
                            kind: 'assumption-change',
                            expectedAnnualReturnPercent: '0',
                            annualInflationPercent: '0',
                        },
                        { kind: 'contribution-change', monthlyContributionRupees: '0' },
                    ],
                },
            ]),
        );
        const viewModel = scenarioLabViewModel(compareScenarioLabScenarios(request));
        // The caller's "best" label stays in place, uncoloured, even
        // though this column never reaches FI.
        const column = viewModel.columns[1];
        expect(column.callerLabelText).toBe('caller label: best');
        const fiRow = column.rows.find((row) => row.label.startsWith('Financial independence'));
        expect(fiRow.value).toBe(SCENARIO_LAB_COPY.unknownText);
        const fiDelta = column.deltaRows.find((row) =>
            row.label.startsWith('Financial independence age'),
        );
        expect(fiDelta.value).toBe(SCENARIO_LAB_COPY.unknownText);
        expect(column.warnings.join(' ')).toContain('unknown (null), not zero');
        const ending = column.rows.find((row) => row.label.startsWith('Ending corpus'));
        expect(ending.value).toContain('simulated to age');
        expect(ending.value).toContain('life-expectancy horizon age 85');
    });

    it('renders the loan column with a null delta reason and arithmetic-only labelling', () => {
        const request = buildScenarioLabRequest(
            formWith([
                unchanged,
                {
                    id: 'loan',
                    name: 'Prepay or invest',
                    changes: [
                        {
                            kind: 'loan-prepayment-vs-invest',
                            outstandingPrincipalRupees: '2000000',
                            annualInterestRatePercent: '9',
                            currentMonthlyPaymentRupees: '25000',
                            extraMonthlyRupees: '10000',
                            assumedAnnualReturnPercent: '10',
                            firstPaymentDate: '2027-02-01',
                        },
                    ],
                },
            ]),
        );
        const viewModel = scenarioLabViewModel(compareScenarioLabScenarios(request));
        const loan = viewModel.columns[1];
        expect(loan.deltaRows).toBeNull();
        expect(loan.deltaUnavailableReason).toContain('loan-payoff basis');
        const arithmetic = loan.rows.find((row) =>
            row.label.startsWith('Invested growth − interest saved'),
        );
        expect(arithmetic.label).toContain('not a verdict');
        expect(loan.warnings.join(' ')).toContain('Neither side is recommended');
        expect(loan.assumptionLines.join(' ')).toContain('caller-supplied');
    });

    it('produces no verdict/rank/recommendation keys anywhere in the view model', () => {
        const request = buildScenarioLabRequest(
            formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]),
        );
        const viewModel = scenarioLabViewModel(compareScenarioLabScenarios(request));
        const keys = [];
        const walk = (value) => {
            if (value !== null && typeof value === 'object') {
                for (const [key, entry] of Object.entries(value)) {
                    keys.push(key);
                    walk(entry);
                }
            }
        };
        walk(viewModel);
        for (const forbidden of ['rank', 'ranking', 'recommended', 'recommendation', 'verdict']) {
            expect(keys).not.toContain(forbidden);
        }
    });

    it('refuses a malformed result instead of partially rendering it', () => {
        const request = buildScenarioLabRequest(
            formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]),
        );
        const result = compareScenarioLabScenarios(request);
        expect(() => scenarioLabViewModel({ ...result, verdict: 'copy' })).toThrow(/verdict/);
        expect(() => scenarioLabViewModel({ ...result, advisoryOnly: false })).toThrow(
            /advisoryOnly/,
        );
        expect(() => scenarioLabViewModel({ ...result, disclaimer: '' })).toThrow(/disclaimer/);
        expect(() =>
            scenarioLabViewModel({
                ...result,
                columns: [{ ...result.columns[0], kind: 'mystery' }, result.columns[1]],
            }),
        ).toThrow(/unknown column kind/);
    });

    it('formats paise exactly, including explicit zero and negative deltas', () => {
        expect(formatScenarioLabPaise(0)).toBe('₹0');
        expect(formatScenarioLabPaise(123_456_789)).toBe('₹12,34,567.89');
        expect(formatScenarioLabPaise(-50_000)).toBe('−₹500');
        expect(formatScenarioLabDeltaPaise(0)).toBe('₹0 (no difference)');
        expect(formatScenarioLabDeltaPaise(100)).toBe('+₹1');
        expect(formatScenarioLabDeltaPaise(-100)).toBe('−₹1');
        expect(() => formatScenarioLabPaise(1.5)).toThrow(/safe integer/);
    });
});

describe('scenario lab workspace submission and styling', () => {
    it('posts JSON to the compare endpoint and shapes the response', async () => {
        const request = buildScenarioLabRequest(
            formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]),
        );
        const result = compareScenarioLabScenarios(request);
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push({ url, init });
            return {
                ok: true,
                status: 200,
                json: async () => ({ ...result, advisoryOnly: true }),
            };
        };
        const viewModel = await submitScenarioLabComparison(request, fetchImpl);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe(SCENARIO_LAB_ENDPOINT);
        expect(calls[0].init.method).toBe('POST');
        expect(calls[0].init.headers['content-type']).toBe('application/json');
        expect(JSON.parse(calls[0].init.body)).toEqual(request);
        expect(viewModel.columns.map((column) => column.id)).toEqual(['reference', 'copy']);
    });

    it('surfaces a refusal verbatim with the all-or-nothing note', async () => {
        const fetchImpl = async () => ({
            ok: false,
            status: 400,
            json: async () => ({ error: 'Scenario loan: unknown field "x".' }),
        });
        await expect(submitScenarioLabComparison({}, fetchImpl)).rejects.toThrow(
            /unknown field "x"[\s\S]*all-or-nothing[\s\S]*No partial results/,
        );
    });

    it('styles only from design tokens, with 320px containment and a focus ring', () => {
        const css = scenarioLabWorkspaceCss();
        expect(css).toContain('--pfo-color-ink');
        expect(css).toContain('.scenario-lab-workspace .scenario-lab-table-scroll');
        expect(css).toContain('overflow-x: auto');
        expect(css).toContain(':focus-visible');
        // No hard-coded hex colours in the workspace rules themselves
        // (token definitions are the registry's own values).
        const workspaceRules = css.slice(css.indexOf('.scenario-lab-workspace { color:'));
        expect(workspaceRules).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        // No sign-based colouring hooks for deltas.
        expect(workspaceRules).not.toMatch(/positive|negative|delta-up|delta-down/);
    });

    it('ships no prefilled assumption, default label or outcome sorting in the module', () => {
        const source = readFileSync(
            new URL('./scenario-lab-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toMatch(/\.sort\(/);
        expect(source).not.toMatch(/callerLabel:\s*'(adverse|base|best)'/);
        expect(source).not.toMatch(/expectedAnnualReturnPercent:\s*'\d/);
        expect(SCENARIO_LAB_COPY.emptyState).toContain('Nothing is prefilled by this workspace');
    });

    it('shell stylesheet mirrors the scoped CSS and the module injects no style element', () => {
        const source = readFileSync(
            new URL('./scenario-lab-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toContain("element(doc, 'style'");
        const shellCss = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
        const workspaceRules = scenarioLabWorkspaceCss().slice(
            scenarioLabWorkspaceCss().indexOf('.scenario-lab-workspace { color:'),
        );
        for (const line of workspaceRules.trim().split('\n')) {
            expect(shellCss).toContain(line.trim());
        }
        expect(shellCss).toContain('.scenario-lab-panel');
    });
});

describe('scenario lab workspace review fixes (#694)', () => {
    const loanScenario = {
        id: 'loan',
        name: 'Prepay or invest',
        changes: [
            {
                kind: 'loan-prepayment-vs-invest',
                outstandingPrincipalRupees: '2000000',
                annualInterestRatePercent: '9.125',
                currentMonthlyPaymentRupees: '25000',
                extraMonthlyRupees: '10000',
                assumedAnnualReturnPercent: '8.123',
                firstPaymentDate: '2027-02-01',
            },
        ],
    };

    function loanResult() {
        const request = buildScenarioLabRequest(formWith([unchanged, loanScenario]));
        return structuredClone(compareScenarioLabScenarios(request));
    }

    it('echoes percent assumptions exactly, never rounded to two decimals', () => {
        const form = formWith([unchanged, loanScenario]);
        form.base.expectedAnnualReturnPercent = '8.123';
        form.base.annualInflationPercent = '0.001';
        form.base.annualContributionGrowthPercent = '0.00001';
        form.base.withdrawalRatePercent = '4.125';
        const request = buildScenarioLabRequest(form);
        const viewModel = scenarioLabViewModel(compareScenarioLabScenarios(request));
        const base = viewModel.baseAssumptionLines.join(' ');
        expect(base).toContain('Return 8.123%');
        expect(base).toContain('inflation 0.001%');
        expect(base).toContain('growing 0.00001%/yr');
        expect(base).toContain('withdrawal rate 4.125%');
        expect(base).not.toContain('8.12%');
        expect(base).not.toContain('0.00%');
        const loan = viewModel.columns[1].assumptionLines.join(' ');
        expect(loan).toContain('interest rate 9.125%/yr');
        expect(loan).toContain('assumed return if invested 8.123%');
        expect(loan).toContain('first payment 2027-02-01');
    });

    it('refuses malformed loan figures instead of coercing them to text', () => {
        const mutations = [
            (result) => delete result.columns[1].comparison.baselinePayments,
            (result) => {
                result.columns[1].comparison.withExtraPayments = 'many';
            },
            (result) => {
                result.columns[1].comparison.monthsSaved = 1.5;
            },
            (result) => delete result.columns[1].comparison.investmentHorizonMonths,
            (result) => delete result.columns[1].assumptions.firstPaymentDate,
            (result) => {
                result.columns[1].assumptions.firstPaymentDate = '2027-02-31';
            },
            (result) => {
                result.columns[1].comparison.monthsSaved += 1;
            },
            (result) => {
                result.columns[1].comparison.interestSavedPaise += 100;
            },
            (result) => {
                result.columns[1].deltaVsReference = {};
            },
            (result) => {
                result.columns[1].deltaUnavailableReason = '';
            },
            (result) => {
                result.columns[1].warnings = [42];
            },
            (result) => {
                result.columns[1].warnings = 'a warning';
            },
        ];
        for (const mutate of mutations) {
            const result = loanResult();
            mutate(result);
            expect(() => scenarioLabViewModel(result)).toThrow(/malformed/);
        }
        // The unmutated canonical result still renders.
        expect(() => scenarioLabViewModel(loanResult())).not.toThrow();
    });

    it('refuses duplicate column ids, a loan reference and empty disclosures', () => {
        const duplicate = loanResult();
        duplicate.columns[1].id = 'reference';
        expect(() => scenarioLabViewModel(duplicate)).toThrow(/duplicate column id/);

        const loanReference = loanResult();
        loanReference.referenceScenarioId = 'loan';
        expect(() => scenarioLabViewModel(loanReference)).toThrow(/reference column must be/);

        const noDisclosures = loanResult();
        noDisclosures.disclosures = [];
        expect(() => scenarioLabViewModel(noDisclosures)).toThrow(/disclosures/);

        const blankDisclosure = loanResult();
        blankDisclosure.disclosures = [''];
        expect(() => scenarioLabViewModel(blankDisclosure)).toThrow(/disclosures/);

        const badLabel = loanResult();
        badLabel.columns[0].callerLabel = 42;
        expect(() => scenarioLabViewModel(badLabel)).toThrow(/callerLabel/);

        const badName = loanResult();
        badName.columns[0].name = '  ';
        expect(() => scenarioLabViewModel(badName)).toThrow(/name/);
    });

    it('refuses malformed lifecycle figures instead of rendering them', () => {
        const request = buildScenarioLabRequest(
            formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]),
        );
        const mutations = [
            (result) => delete result.columns[0].summary.targetAgeYears,
            (result) => {
                result.columns[0].summary.financialIndependenceDate = '2027-02-31';
            },
            (result) => {
                result.columns[0].summary.financialIndependenceAgeYears = null;
            },
            (result) => {
                result.columns[0].deltaVsReference.balanceAtTargetAgePaise = null;
            },
            (result) => {
                result.columns[0].deltaVsReference.monthsToFinancialIndependence = 'soon';
            },
            (result) => {
                result.columns[0].effectiveInput.asOfDate = 'not-a-date';
            },
            (result) => {
                result.columns[0].summary.cashflow = null;
            },
        ];
        for (const mutate of mutations) {
            const result = structuredClone(compareScenarioLabScenarios(request));
            mutate(result);
            expect(() => scenarioLabViewModel(result)).toThrow(/malformed/);
        }
    });

    it('refuses unreal calendar dates in the builder', () => {
        const form = formWith([unchanged, { ...unchanged, id: 'copy', name: 'Copy' }]);
        form.base.asOfDate = '2027-02-31';
        expect(() => buildScenarioLabRequest(form)).toThrow(/real calendar date/);
        const loanForm = formWith([
            unchanged,
            {
                ...loanScenario,
                changes: [{ ...loanScenario.changes[0], firstPaymentDate: '2027-04-31' }],
            },
        ]);
        expect(() => buildScenarioLabRequest(loanForm)).toThrow(/real calendar date/);
    });

    it('never reuses a scenario id after remove-then-add in the mount', () => {
        const makeElement = (tag) => ({
            tag,
            children: [],
            dataset: {},
            classList: { add() {} },
            listeners: {},
            textContent: '',
            value: '',
            append(...nodes) {
                this.children.push(...nodes);
            },
            replaceChildren() {
                this.children = [];
            },
            addEventListener(type, handler) {
                this.listeners[type] = handler;
            },
            setAttribute() {},
            click() {
                this.listeners.click?.();
            },
        });
        const doc = {
            createElement: (tag) => makeElement(tag),
            createTextNode: (text) => ({ textContent: text, children: [] }),
        };
        const root = makeElement('div');
        root.ownerDocument = doc;
        const handle = mountScenarioLabWorkspace(root);
        const buttons = (label) => {
            const found = [];
            const walk = (node) => {
                if (node.tag === 'button' && node.textContent === label) {
                    found.push(node);
                }
                for (const child of node.children ?? []) {
                    walk(child);
                }
            };
            walk(root);
            return found;
        };
        const ids = () => handle.readFormState().scenarios.map((scenario) => scenario.id);
        expect(ids()).toEqual(['scenario-1', 'scenario-2']);
        buttons('Add scenario')[0].click();
        expect(ids()).toEqual(['scenario-1', 'scenario-2', 'scenario-3']);
        // Remove the middle scenario, then add: the new id must not
        // collide with the surviving scenario-3.
        buttons('Remove scenario')[1].click();
        expect(ids()).toEqual(['scenario-1', 'scenario-3']);
        buttons('Add scenario')[0].click();
        expect(ids()).toEqual(['scenario-1', 'scenario-3', 'scenario-4']);
        buttons('Remove scenario')[0].click();
        buttons('Add scenario')[0].click();
        expect(ids()).toEqual(['scenario-3', 'scenario-4', 'scenario-5']);
        expect(new Set(ids()).size).toBe(ids().length);
    });
});
