/**
 * WP30-14: scenario lab v1 — side-by-side caller-defined scenarios.
 *
 * This module is an orchestration layer only. It contains NO projection
 * engine of its own: every figure comes from the canonical calculators
 * (`simulateFireLifecycle` for lifecycle scenarios and
 * `compareDebtVsInvesting` for loan-prepayment-vs-invest). A scenario is
 * a caller-defined set of changes applied to a caller-supplied base
 * `FireSimulationInput`; the effective input of every column is echoed
 * back so the assumptions behind each figure are always visible.
 *
 * Rules that are deliberate and load-bearing:
 *
 * - No default return, inflation, contribution or label exists anywhere
 *   here. A missing required field is refused (fail closed); missing is
 *   never silently treated as zero. Optional fields that are absent keep
 *   the base value and the echoed effective input shows which value was
 *   used; an explicitly supplied zero is honoured as zero.
 * - Words such as "adverse", "base" and "best" are caller labels only
 *   (`callerLabel`). This module never assigns, infers or reorders by
 *   them, never ranks columns and never emits a recommendation verdict.
 *   Columns are returned in caller order.
 * - Deltas are arithmetic differences against the caller-designated
 *   reference scenario. Where a delta cannot be computed (for example a
 *   FIRE age that was never reached, or the loan column whose basis
 *   differs from the lifecycle columns) the delta is `null` with a
 *   stated reason — never zero.
 * - Deterministic: same request, same result. No randomness, no clock,
 *   no Monte Carlo and no probability is computed in v1; uncertainty is
 *   disclosed, not quantified with an invented distribution.
 *
 * Income-interruption modelling: the canonical lifecycle engine has no
 * "pause contributions" input, so an interruption is expressed through
 * its existing event inputs as a monthly cashflow shortfall (one
 * `one-off-outflow` event per interrupted month). While accumulating,
 * the net cashflow effect is identical to reducing the contribution by
 * the shortfall; if the window extends past financial independence or
 * the target age it is a draw on the portfolio, because contributions
 * have stopped by then. Gross contributions and the interruption
 * outflow are therefore reported separately in the cashflow summary.
 * The shortfall is a fixed nominal amount: it does not grow with the
 * contribution growth rate, so a caller modelling a full contribution
 * pause under growing contributions must state the shortfall they mean.
 *
 * Loan-prepayment-vs-invest modelling: delegated unchanged to
 * `compareDebtVsInvesting`. It cannot be combined with lifecycle
 * changes in one scenario, because the interaction (for example a
 * prepayment's effect on the FIRE corpus) is not modelled by either
 * canonical calculator and inventing it here would be a second engine.
 */

import { compareDebtVsInvesting, type DebtVsInvestingComparison } from './FinancialPlanning.js';
import {
    simulateFireLifecycle,
    validateFireSimulationInput,
    type FireSimulationEvent,
    type FireSimulationInput,
    type FireSimulationResult,
} from './FireSimulator.js';

export const SCENARIO_LAB_DISCLAIMER =
    'Deterministic simulations under caller-supplied assumptions only — not forecasts, ' +
    'recommendations or guarantees. Scenario labels such as adverse, base or best are the ' +
    "caller's words, not findings of this calculation, and no column is ranked or recommended. " +
    'Excludes taxes and fees except where a caller-supplied input already reflects them.';

export const MAX_SCENARIO_LAB_SCENARIOS = 12;

/** Cap on changes per scenario (bounds generated interruption events). */
export const MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO = 20;

/**
 * Cap on engine events generated from one scenario's changes (one
 * `one-off-outflow` per interrupted month, one `major-purchase` per
 * major expense). 1200 is the lifecycle engine's simulated-month cap,
 * so a single interruption spanning the whole simulated horizon fits;
 * overlapping interruptions whose combined generated events exceed it
 * are refused rather than silently truncated (combine overlapping
 * fixed-nominal shortfalls into fewer windows). This bounds the
 * per-scenario work an API caller can request (§6.1 precondition).
 */
export const MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO = 1200;

/**
 * Cap on caller-supplied base `events` (same simulated-month bound as
 * generated events). Every caller-supplied array in the request is
 * capped: scenarios, changes per scenario, base events and generated
 * events.
 */
export const MAX_SCENARIO_LAB_BASE_EVENTS = 1200;

/** Leave the base assumptions unchanged (the usual reference column). */
export interface ScenarioLabUnchangedChange {
    readonly kind: 'unchanged';
}

/**
 * Retire / target financial independence at a different age. Maps to the
 * engine's `targetAgeYears`: contributions stop then at the latest and
 * withdrawal starts then if FI was not reached earlier.
 */
export interface ScenarioLabRetirementAgeChange {
    readonly kind: 'retirement-age';
    readonly targetAgeYears: number;
}

/**
 * Change the monthly contribution. `annualContributionGrowthRate` is
 * optional: absent keeps the base rate, an explicit 0 means no growth.
 */
export interface ScenarioLabContributionChange {
    readonly kind: 'contribution-change';
    readonly monthlyContributionPaise: number;
    readonly annualContributionGrowthRate?: number;
}

/**
 * Income interruption: a fixed nominal monthly cashflow shortfall for a
 * stated window. See the module header for the exact modelling basis.
 * All three fields are required; none has a default.
 */
export interface ScenarioLabIncomeInterruptionChange {
    readonly kind: 'income-interruption';
    /** Whole months from the base as-of date when the interruption starts (>= 0). */
    readonly startMonth: number;
    readonly durationMonths: number;
    /** Monthly shortfall, integer paise > 0. May exceed the contribution (a draw). */
    readonly monthlyShortfallPaise: number;
}

/** A one-off major expense at a stated month (engine `major-purchase` event). */
export interface ScenarioLabMajorExpenseChange {
    readonly kind: 'major-expense';
    readonly startMonth: number;
    readonly amountPaise: number;
}

/**
 * Caller-supplied return/inflation assumptions for this scenario (the
 * usual way a caller builds adverse/base/best columns). At least one
 * field must be supplied; an absent field keeps the base value and an
 * explicit zero is honoured as zero.
 */
export interface ScenarioLabAssumptionChange {
    readonly kind: 'assumption-change';
    readonly expectedAnnualReturn?: number;
    readonly annualInflationRate?: number;
}

/**
 * Use an extra monthly amount to prepay a loan versus investing it.
 * Every field is required and passed unchanged to
 * `compareDebtVsInvesting`; `firstPaymentDate` is YYYY-MM-DD (UTC).
 */
export interface ScenarioLabLoanPrepaymentVsInvestChange {
    readonly kind: 'loan-prepayment-vs-invest';
    readonly outstandingPrincipalPaise: number;
    readonly annualInterestRatePercent: number;
    readonly currentMonthlyPaymentPaise: number;
    readonly extraMonthlyPaise: number;
    readonly assumedAnnualReturn: number;
    readonly firstPaymentDate: string;
}

export type ScenarioLabChange =
    | ScenarioLabUnchangedChange
    | ScenarioLabRetirementAgeChange
    | ScenarioLabContributionChange
    | ScenarioLabIncomeInterruptionChange
    | ScenarioLabMajorExpenseChange
    | ScenarioLabAssumptionChange
    | ScenarioLabLoanPrepaymentVsInvestChange;

export interface ScenarioLabScenario {
    readonly id: string;
    readonly name: string;
    /**
     * The caller's own label, for example "adverse", "base" or "best".
     * Echoed verbatim; never inferred, checked against the outcome, or
     * used to order or rank columns. Absent is reported as `null`.
     */
    readonly callerLabel?: string;
    /** Non-empty. `unchanged` and `loan-prepayment-vs-invest` must stand alone. */
    readonly changes: readonly ScenarioLabChange[];
}

export interface ScenarioLabRequest {
    /** Complete base assumptions. No field has a default. */
    readonly base: FireSimulationInput;
    /** Id of the scenario deltas are measured against; must be a lifecycle scenario. */
    readonly referenceScenarioId: string;
    /** 2..MAX_SCENARIO_LAB_SCENARIOS scenarios, returned in this order. */
    readonly scenarios: readonly ScenarioLabScenario[];
}

/** Cashflow totals over the simulated months, integer paise. */
export interface ScenarioLabCashflowSummary {
    /** Gross contributions (engine basis; includes chit redirects). */
    readonly totalContributionsPaise: number;
    readonly totalWithdrawalsPaise: number;
    /** Net of all engine events actually reached (expenses, interruptions, ...). */
    readonly totalEventNetPaise: number;
    /** Contributions - withdrawals + event net. */
    readonly netCashflowPaise: number;
}

export interface ScenarioLabFireSummary {
    readonly targetAgeYears: number;
    readonly openingBalancePaise: number;
    readonly netWorthPaise: number;
    /** Corpus at this scenario's target age (see warnings if the run ended earlier). */
    readonly balanceAtTargetAgePaise: number;
    readonly targetCorpusAtTargetAgePaise: number;
    /** balanceAtTargetAgePaise - targetCorpusAtTargetAgePaise. */
    readonly surplusOrShortfallAtTargetAgePaise: number;
    /** Ending corpus; at life expectancy only if the full horizon simulated. */
    readonly balanceAtLifeExpectancyPaise: number;
    /** Age the simulation actually reached (depletion/month cap may end it early). */
    readonly simulatedToAgeYears: number;
    /** Life-expectancy horizon age from the effective assumptions. */
    readonly lifeExpectancyAgeYears: number;
    readonly monthsToFinancialIndependence: number | null;
    readonly financialIndependenceAgeYears: number | null;
    readonly financialIndependenceDate: string | null;
    readonly reachedByTargetAge: boolean;
    readonly depletionAgeYears: number | null;
    readonly cashflow: ScenarioLabCashflowSummary;
}

/**
 * Arithmetic differences against the reference scenario (this scenario
 * minus reference). A `null` FIRE-age delta means at least one side
 * never reached FI; it is unknown, not zero.
 */
export interface ScenarioLabDelta {
    readonly balanceAtTargetAgePaise: number;
    readonly targetCorpusAtTargetAgePaise: number;
    readonly balanceAtLifeExpectancyPaise: number;
    readonly monthsToFinancialIndependence: number | null;
    readonly financialIndependenceAgeYears: number | null;
    readonly totalContributionsPaise: number;
    readonly totalWithdrawalsPaise: number;
    readonly netCashflowPaise: number;
}

export interface ScenarioLabFireColumn {
    readonly kind: 'fire-lifecycle';
    readonly id: string;
    readonly name: string;
    readonly callerLabel: string | null;
    readonly changes: readonly ScenarioLabChange[];
    /** Effective assumptions actually simulated, echoed in full. */
    readonly effectiveInput: FireSimulationInput;
    readonly summary: ScenarioLabFireSummary;
    readonly deltaVsReference: ScenarioLabDelta;
    readonly warnings: readonly string[];
    /** Full canonical engine result, for drill-down to yearly rows. */
    readonly result: FireSimulationResult;
}

export interface ScenarioLabLoanColumn {
    readonly kind: 'loan-prepayment-vs-invest';
    readonly id: string;
    readonly name: string;
    readonly callerLabel: string | null;
    readonly changes: readonly ScenarioLabChange[];
    /** Loan/investment assumptions actually used, echoed in full. */
    readonly assumptions: ScenarioLabLoanPrepaymentVsInvestChange;
    readonly comparison: DebtVsInvestingComparison;
    /**
     * investedGrowthPaise - interestSavedPaise. Arithmetic only: the two
     * sides have different bases and horizons (see warnings), so this is
     * not a verdict for either use of the money.
     */
    readonly investedGrowthMinusInterestSavedPaise: number;
    /** Always null: this column's basis differs from the lifecycle reference. */
    readonly deltaVsReference: null;
    readonly deltaUnavailableReason: string;
    readonly warnings: readonly string[];
}

export type ScenarioLabColumn = ScenarioLabFireColumn | ScenarioLabLoanColumn;

export interface ScenarioLabResult {
    readonly referenceScenarioId: string;
    /** Base assumptions every lifecycle column was derived from, echoed. */
    readonly baseAssumptions: FireSimulationInput;
    /** Columns in caller order; never ranked. */
    readonly columns: readonly ScenarioLabColumn[];
    readonly disclosures: readonly string[];
    readonly disclaimer: string;
}

const DISCLOSURES: readonly string[] = Object.freeze([
    'Every figure is a deterministic simulation under the assumptions echoed with its column. ' +
        'Changing any assumption changes the figures; no probability, confidence interval or ' +
        'expected outcome is computed or implied.',
    'Labels such as adverse, base or best are supplied by the caller and echoed verbatim. ' +
        'They are not findings, the columns are not ranked, and no scenario is recommended.',
    'A missing value is shown as null (unknown), never as zero. Deltas that cannot be ' +
        'computed are null with a stated reason.',
    "Corpus at target age is measured at each scenario's own target age; when target ages " +
        'differ, that delta compares balances at different dates. The ending-corpus delta ' +
        "uses the common life-expectancy horizon, subject to each column's warnings.",
    'Income interruption is a fixed nominal monthly cashflow shortfall expressed through ' +
        "the lifecycle engine's event inputs: netted against contributions while " +
        'accumulating and a draw on the portfolio thereafter. Gross contributions and the ' +
        'shortfall outflow are reported separately.',
    'The loan column investedGrowthMinusInterestSavedPaise is a signed arithmetic difference ' +
        'between different-basis figures; its sign is not a verdict and must never be colour-coded, ' +
        'ranked or ordered by sign in any presentation.',
    'Loan-prepayment-vs-invest figures exclude prepayment penalties, tax effects, liquidity ' +
        'and investment risk, and the invested side is a hypothetical scenario at the ' +
        'caller-supplied assumed return over the baseline payoff horizon, not a forecast.',
]);

/**
 * Exact base-input keys accepted by the scenario lab (and therefore by
 * `POST /api/v1/scenarios/compare`). Coupling is deliberate and
 * fail-closed: if `FireSimulationInput` gains a field, a request
 * carrying it is refused as an unknown field until the field is listed
 * here in the same change that teaches the lab its meaning — a new
 * engine assumption must never be silently ignored by a comparison.
 */
const BASE_KEYS: ReadonlySet<string> = new Set([
    'asOfDate',
    'currentAgeYears',
    'investableAssetsPaise',
    'illiquidAssetsPaise',
    'liabilitiesPaise',
    'monthlyContributionPaise',
    'annualContributionGrowthRate',
    'expectedAnnualReturn',
    'annualInflationRate',
    'monthlyExpensesTodayPaise',
    'withdrawalRate',
    'targetAgeYears',
    'lifeExpectancyAgeYears',
    'events',
]);

const CHANGE_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
    unchanged: new Set(['kind']),
    'retirement-age': new Set(['kind', 'targetAgeYears']),
    'contribution-change': new Set([
        'kind',
        'monthlyContributionPaise',
        'annualContributionGrowthRate',
    ]),
    'income-interruption': new Set([
        'kind',
        'startMonth',
        'durationMonths',
        'monthlyShortfallPaise',
    ]),
    'major-expense': new Set(['kind', 'startMonth', 'amountPaise']),
    'assumption-change': new Set(['kind', 'expectedAnnualReturn', 'annualInflationRate']),
    'loan-prepayment-vs-invest': new Set([
        'kind',
        'outstandingPrincipalPaise',
        'annualInterestRatePercent',
        'currentMonthlyPaymentPaise',
        'extraMonthlyPaise',
        'assumedAnnualReturn',
        'firstPaymentDate',
    ]),
};

/** Change kinds that may appear at most once per scenario. */
const SINGLETON_KINDS: ReadonlySet<string> = new Set([
    'retirement-age',
    'contribution-change',
    'assumption-change',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertOnlyKeys(
    value: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    what: string,
): void {
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${what}: unknown field "${key}". Unknown fields are refused rather than ` +
                    'ignored, so a misspelled assumption cannot silently drop out.',
            );
        }
    }
}

function requireField(value: Record<string, unknown>, field: string, what: string): unknown {
    const fieldValue = value[field];
    if (fieldValue === undefined) {
        throw new RangeError(
            `${what}: ${field} is required (caller-supplied; missing is not treated as zero).`,
        );
    }
    return fieldValue;
}

function assertPaiseField(value: unknown, field: string, what: string, allowZero: boolean): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
        throw new RangeError(
            `${what}: ${field} must be an integer paise amount ${allowZero ? '>= 0' : '> 0'}.`,
        );
    }
    return value;
}

function assertMonthField(value: unknown, field: string, what: string, allowZero: boolean): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < (allowZero ? 0 : 1)) {
        throw new RangeError(`${what}: ${field} must be an integer ${allowZero ? '>= 0' : '> 0'}.`);
    }
    return value;
}

function assertFiniteField(value: unknown, field: string, what: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${what}: ${field} must be a finite number.`);
    }
    return value;
}

function freezeInput(input: FireSimulationInput): FireSimulationInput {
    return Object.freeze({
        ...input,
        events: Object.freeze((input.events ?? []).map((event) => Object.freeze({ ...event }))),
    });
}

const EVENT_KEYS: ReadonlySet<string> = new Set([
    'id',
    'label',
    'kind',
    'startMonth',
    'amountPaise',
    'durationMonths',
]);

function validateBase(base: FireSimulationInput): FireSimulationInput {
    const candidate: unknown = base;
    if (!isRecord(candidate)) {
        throw new RangeError('base assumptions are required.');
    }
    assertOnlyKeys(candidate, BASE_KEYS, 'base');
    for (const field of BASE_KEYS) {
        if (field !== 'events') {
            requireField(candidate, field, 'base');
        }
    }
    if (candidate['events'] !== undefined) {
        if (!Array.isArray(candidate['events'])) {
            throw new RangeError('base: events must be a list of engine events.');
        }
        if (candidate['events'].length > MAX_SCENARIO_LAB_BASE_EVENTS) {
            throw new RangeError(
                `base: at most ${String(MAX_SCENARIO_LAB_BASE_EVENTS)} base events are supported.`,
            );
        }
        for (const event of candidate['events'] as unknown[]) {
            if (!isRecord(event)) {
                throw new RangeError('base: each event must be an object.');
            }
            assertOnlyKeys(event, EVENT_KEYS, 'base event');
        }
    }
    // Canonical validation (ages, paise, rates, events) stays in the engine.
    return freezeInput(validateFireSimulationInput(base));
}

function validateScenarioShape(scenario: ScenarioLabScenario): void {
    const candidate: unknown = scenario;
    if (!isRecord(candidate)) {
        throw new RangeError('Each scenario must be an object with id, name and changes.');
    }
    assertOnlyKeys(candidate, new Set(['id', 'name', 'callerLabel', 'changes']), 'scenario');
    if (typeof scenario.id !== 'string' || scenario.id.trim().length === 0) {
        throw new RangeError('Each scenario must have a non-empty id.');
    }
    if (typeof scenario.name !== 'string' || scenario.name.trim().length === 0) {
        throw new RangeError(`Scenario ${scenario.id}: name must be non-empty.`);
    }
    if (
        scenario.callerLabel !== undefined &&
        (typeof scenario.callerLabel !== 'string' || scenario.callerLabel.trim().length === 0)
    ) {
        throw new RangeError(
            `Scenario ${scenario.id}: callerLabel, when supplied, must be a non-empty string.`,
        );
    }
    if (!Array.isArray(scenario.changes) || scenario.changes.length === 0) {
        throw new RangeError(
            `Scenario ${scenario.id}: changes must be a non-empty list; use ` +
                '{ kind: "unchanged" } for a scenario that keeps the base assumptions.',
        );
    }
    if (scenario.changes.length > MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO) {
        throw new RangeError(
            `Scenario ${scenario.id}: at most ${String(MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO)} changes per scenario are supported.`,
        );
    }
    const seenSingletons = new Set<string>();
    for (const change of scenario.changes) {
        const raw: unknown = change;
        if (!isRecord(raw) || typeof raw['kind'] !== 'string') {
            throw new RangeError(`Scenario ${scenario.id}: each change needs a kind.`);
        }
        const kind = raw['kind'];
        const allowed = CHANGE_KEYS[kind];
        if (allowed === undefined) {
            throw new RangeError(`Scenario ${scenario.id}: unknown change kind "${kind}".`);
        }
        assertOnlyKeys(raw, allowed, `Scenario ${scenario.id} change "${kind}"`);
        if (SINGLETON_KINDS.has(kind)) {
            if (seenSingletons.has(kind)) {
                throw new RangeError(
                    `Scenario ${scenario.id}: duplicate "${kind}" change; combine it into one ` +
                        'change so the effective assumption is unambiguous.',
                );
            }
            seenSingletons.add(kind);
        }
        if (
            (kind === 'unchanged' || kind === 'loan-prepayment-vs-invest') &&
            scenario.changes.length > 1
        ) {
            throw new RangeError(
                `Scenario ${scenario.id}: "${kind}" must be the only change in its scenario; ` +
                    'combining it with lifecycle changes would require modelling an ' +
                    'interaction no canonical calculator provides.',
            );
        }
    }
}

interface DerivedInput {
    readonly input: FireSimulationInput;
    readonly notes: readonly string[];
    readonly eventWindows: ReadonlyArray<{ label: string; startMonth: number; endMonth: number }>;
}

/**
 * Applies one lifecycle scenario's changes to the validated base and
 * returns the effective engine input. Exported so callers can preview
 * the exact assumptions a column will simulate. Refuses
 * loan-prepayment-vs-invest scenarios, which have no lifecycle input.
 */
export function applyScenarioLabChanges(
    base: FireSimulationInput,
    scenario: ScenarioLabScenario,
): FireSimulationInput {
    return deriveInput(validateBase(base), scenario).input;
}

function deriveInput(base: FireSimulationInput, scenario: ScenarioLabScenario): DerivedInput {
    validateScenarioShape(scenario);
    const what = `Scenario ${scenario.id}`;
    const horizonMonths = (base.lifeExpectancyAgeYears - base.currentAgeYears) * 12;
    const patch: {
        targetAgeYears?: number;
        monthlyContributionPaise?: number;
        annualContributionGrowthRate?: number;
        expectedAnnualReturn?: number;
        annualInflationRate?: number;
    } = {};
    const addedEvents: FireSimulationEvent[] = [];
    const notes: string[] = [];
    const eventWindows: Array<{ label: string; startMonth: number; endMonth: number }> = [];
    let expenseIndex = 0;
    let interruptionIndex = 0;
    const assertGeneratedEventCapacity = (additional: number): void => {
        if (addedEvents.length + additional > MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO) {
            throw new RangeError(
                `${what}: changes would generate more than ` +
                    `${String(MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO)} engine events; ` +
                    'combine overlapping interruptions into fewer windows. The comparison ' +
                    'is refused rather than silently truncated.',
            );
        }
    };

    for (const change of scenario.changes) {
        const raw = change as unknown as Record<string, unknown>;
        switch (change.kind) {
            case 'unchanged':
                break;
            case 'retirement-age': {
                const targetAgeYears = requireField(raw, 'targetAgeYears', what);
                if (typeof targetAgeYears !== 'number' || !Number.isInteger(targetAgeYears)) {
                    throw new RangeError(`${what}: targetAgeYears must be an integer age.`);
                }
                patch.targetAgeYears = targetAgeYears;
                break;
            }
            case 'contribution-change': {
                patch.monthlyContributionPaise = assertPaiseField(
                    requireField(raw, 'monthlyContributionPaise', what),
                    'monthlyContributionPaise',
                    what,
                    true,
                );
                if (change.annualContributionGrowthRate !== undefined) {
                    patch.annualContributionGrowthRate = assertFiniteField(
                        change.annualContributionGrowthRate,
                        'annualContributionGrowthRate',
                        what,
                    );
                }
                break;
            }
            case 'assumption-change': {
                if (
                    change.expectedAnnualReturn === undefined &&
                    change.annualInflationRate === undefined
                ) {
                    throw new RangeError(
                        `${what}: assumption-change must supply expectedAnnualReturn and/or ` +
                            'annualInflationRate; an empty change would silently keep the ' +
                            'base assumptions.',
                    );
                }
                if (change.expectedAnnualReturn !== undefined) {
                    patch.expectedAnnualReturn = assertFiniteField(
                        change.expectedAnnualReturn,
                        'expectedAnnualReturn',
                        what,
                    );
                }
                if (change.annualInflationRate !== undefined) {
                    patch.annualInflationRate = assertFiniteField(
                        change.annualInflationRate,
                        'annualInflationRate',
                        what,
                    );
                }
                break;
            }
            case 'major-expense': {
                const startMonth = assertMonthField(
                    requireField(raw, 'startMonth', what),
                    'startMonth',
                    what,
                    true,
                );
                const amountPaise = assertPaiseField(
                    requireField(raw, 'amountPaise', what),
                    'amountPaise',
                    what,
                    false,
                );
                if (startMonth >= horizonMonths) {
                    throw new RangeError(
                        `${what}: major-expense startMonth ${String(startMonth)} is at or beyond ` +
                            `the ${String(horizonMonths)}-month horizon to life expectancy; it ` +
                            'would never apply and is refused rather than silently dropped.',
                    );
                }
                assertGeneratedEventCapacity(1);
                expenseIndex += 1;
                addedEvents.push({
                    id: `${scenario.id}:major-expense:${String(expenseIndex)}`,
                    label: `Major expense (${scenario.name})`,
                    kind: 'major-purchase',
                    startMonth,
                    amountPaise,
                });
                eventWindows.push({
                    label: 'major expense',
                    startMonth,
                    endMonth: startMonth + 1,
                });
                break;
            }
            case 'income-interruption': {
                const startMonth = assertMonthField(
                    requireField(raw, 'startMonth', what),
                    'startMonth',
                    what,
                    true,
                );
                const durationMonths = assertMonthField(
                    requireField(raw, 'durationMonths', what),
                    'durationMonths',
                    what,
                    false,
                );
                const monthlyShortfallPaise = assertPaiseField(
                    requireField(raw, 'monthlyShortfallPaise', what),
                    'monthlyShortfallPaise',
                    what,
                    false,
                );
                if (startMonth + durationMonths > horizonMonths) {
                    throw new RangeError(
                        `${what}: income-interruption window months ${String(startMonth)}..` +
                            `${String(startMonth + durationMonths)} extends beyond the ` +
                            `${String(horizonMonths)}-month horizon to life expectancy; the ` +
                            'part beyond the horizon would never apply, so the window is ' +
                            'refused rather than silently truncated.',
                    );
                }
                assertGeneratedEventCapacity(durationMonths);
                interruptionIndex += 1;
                for (let offset = 0; offset < durationMonths; offset += 1) {
                    addedEvents.push({
                        id:
                            `${scenario.id}:income-interruption:${String(interruptionIndex)}:` +
                            String(offset),
                        label: `Income interruption shortfall (${scenario.name})`,
                        kind: 'one-off-outflow',
                        startMonth: startMonth + offset,
                        amountPaise: monthlyShortfallPaise,
                    });
                }
                eventWindows.push({
                    label: 'income interruption',
                    startMonth,
                    endMonth: startMonth + durationMonths,
                });
                notes.push(
                    `Income interruption of ${String(monthlyShortfallPaise)} paise/month for ` +
                        `${String(durationMonths)} months from month ${String(startMonth)} is ` +
                        'modelled as a monthly cashflow shortfall outflow; gross contributions ' +
                        'are unchanged in the effective input and reported separately.',
                );
                break;
            }
            case 'loan-prepayment-vs-invest':
                throw new RangeError(
                    `${what}: loan-prepayment-vs-invest has no lifecycle input; it is evaluated ` +
                        'by compareDebtVsInvesting in compareScenarioLabScenarios.',
                );
            default:
                throw new RangeError(`${what}: unknown change kind.`);
        }
    }

    const baseEventIds = new Set((base.events ?? []).map((event) => event.id));
    for (const event of addedEvents) {
        if (baseEventIds.has(event.id)) {
            throw new RangeError(
                `${what}: generated event id "${event.id}" collides with a base event id; ` +
                    'rename the base event so the scenario change stays unambiguous.',
            );
        }
    }

    const effective: FireSimulationInput = {
        ...base,
        ...patch,
        events: [...(base.events ?? []), ...addedEvents],
    };
    try {
        return { input: freezeInput(validateFireSimulationInput(effective)), notes, eventWindows };
    } catch (error) {
        if (error instanceof RangeError) {
            throw new RangeError(`${what}: ${error.message}`, { cause: error });
        }
        throw error;
    }
}

function assertSafePaise(value: number, label: string): number {
    if (!Number.isSafeInteger(value)) {
        throw new RangeError(`Scenario ${label} is outside the supported numeric range.`);
    }
    return value;
}

function summarize(result: FireSimulationResult): ScenarioLabFireSummary {
    let totalEventNetPaise = 0;
    for (const row of result.rows) {
        totalEventNetPaise += row.eventNetPaise;
    }
    assertSafePaise(totalEventNetPaise, 'cashflow totals');
    return {
        targetAgeYears: result.assumptions.targetAgeYears,
        openingBalancePaise: assertSafePaise(result.openingBalancePaise, 'opening balance'),
        netWorthPaise: assertSafePaise(result.netWorthPaise, 'net worth'),
        balanceAtTargetAgePaise: assertSafePaise(
            result.balanceAtTargetAgePaise,
            'balance at target age',
        ),
        targetCorpusAtTargetAgePaise: assertSafePaise(
            result.targetCorpusAtTargetAgePaise,
            'target corpus at target age',
        ),
        surplusOrShortfallAtTargetAgePaise: assertSafePaise(
            result.balanceAtTargetAgePaise - result.targetCorpusAtTargetAgePaise,
            'surplus/shortfall at target age',
        ),
        balanceAtLifeExpectancyPaise: assertSafePaise(
            result.balanceAtLifeExpectancyPaise,
            'ending balance',
        ),
        simulatedToAgeYears: result.simulationEndAgeYears,
        lifeExpectancyAgeYears: result.assumptions.lifeExpectancyAgeYears,
        monthsToFinancialIndependence: result.monthsToFinancialIndependence,
        financialIndependenceAgeYears: result.financialIndependenceAgeYears,
        financialIndependenceDate: result.financialIndependenceDate,
        reachedByTargetAge: result.reachedByTargetAge,
        depletionAgeYears: result.depletionAgeYears,
        cashflow: {
            totalContributionsPaise: assertSafePaise(
                result.totalContributionsPaise,
                'total contributions',
            ),
            totalWithdrawalsPaise: assertSafePaise(
                result.totalWithdrawalsPaise,
                'total withdrawals',
            ),
            totalEventNetPaise,
            netCashflowPaise: assertSafePaise(
                result.totalContributionsPaise - result.totalWithdrawalsPaise + totalEventNetPaise,
                'net cashflow',
            ),
        },
    };
}

function deltaAgainst(
    summary: ScenarioLabFireSummary,
    reference: ScenarioLabFireSummary,
): ScenarioLabDelta {
    const monthsDelta =
        summary.monthsToFinancialIndependence === null ||
        reference.monthsToFinancialIndependence === null
            ? null
            : summary.monthsToFinancialIndependence - reference.monthsToFinancialIndependence;
    const ageDelta =
        summary.financialIndependenceAgeYears === null ||
        reference.financialIndependenceAgeYears === null
            ? null
            : summary.financialIndependenceAgeYears - reference.financialIndependenceAgeYears;
    return {
        balanceAtTargetAgePaise: assertSafePaise(
            summary.balanceAtTargetAgePaise - reference.balanceAtTargetAgePaise,
            'delta balanceAtTargetAgePaise',
        ),
        targetCorpusAtTargetAgePaise: assertSafePaise(
            summary.targetCorpusAtTargetAgePaise - reference.targetCorpusAtTargetAgePaise,
            'delta targetCorpusAtTargetAgePaise',
        ),
        balanceAtLifeExpectancyPaise: assertSafePaise(
            summary.balanceAtLifeExpectancyPaise - reference.balanceAtLifeExpectancyPaise,
            'delta balanceAtLifeExpectancyPaise',
        ),
        monthsToFinancialIndependence: monthsDelta,
        financialIndependenceAgeYears: ageDelta,
        totalContributionsPaise: assertSafePaise(
            summary.cashflow.totalContributionsPaise - reference.cashflow.totalContributionsPaise,
            'delta totalContributionsPaise',
        ),
        totalWithdrawalsPaise: assertSafePaise(
            summary.cashflow.totalWithdrawalsPaise - reference.cashflow.totalWithdrawalsPaise,
            'delta totalWithdrawalsPaise',
        ),
        netCashflowPaise: assertSafePaise(
            summary.cashflow.netCashflowPaise - reference.cashflow.netCashflowPaise,
            'delta netCashflowPaise',
        ),
    };
}

function parseFirstPaymentDate(value: unknown, what: string): Date {
    if (typeof value !== 'string') {
        throw new RangeError(`${what}: firstPaymentDate must be a YYYY-MM-DD string.`);
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match === null) {
        throw new RangeError(`${what}: firstPaymentDate must be a YYYY-MM-DD calendar date.`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new RangeError(`${what}: firstPaymentDate must be a real calendar date.`);
    }
    return date;
}

function loanColumn(scenario: ScenarioLabScenario): ScenarioLabLoanColumn {
    const change = scenario.changes[0] as ScenarioLabLoanPrepaymentVsInvestChange;
    const what = `Scenario ${scenario.id}`;
    const raw = change as unknown as Record<string, unknown>;
    const assumptions: ScenarioLabLoanPrepaymentVsInvestChange = Object.freeze({
        kind: 'loan-prepayment-vs-invest',
        outstandingPrincipalPaise: assertPaiseField(
            requireField(raw, 'outstandingPrincipalPaise', what),
            'outstandingPrincipalPaise',
            what,
            false,
        ),
        annualInterestRatePercent: assertFiniteField(
            requireField(raw, 'annualInterestRatePercent', what),
            'annualInterestRatePercent',
            what,
        ),
        currentMonthlyPaymentPaise: assertPaiseField(
            requireField(raw, 'currentMonthlyPaymentPaise', what),
            'currentMonthlyPaymentPaise',
            what,
            false,
        ),
        extraMonthlyPaise: assertPaiseField(
            requireField(raw, 'extraMonthlyPaise', what),
            'extraMonthlyPaise',
            what,
            false,
        ),
        assumedAnnualReturn: assertFiniteField(
            requireField(raw, 'assumedAnnualReturn', what),
            'assumedAnnualReturn',
            what,
        ),
        firstPaymentDate: change.firstPaymentDate,
    });
    const firstPaymentDate = parseFirstPaymentDate(
        requireField(raw, 'firstPaymentDate', what),
        what,
    );
    let comparison: DebtVsInvestingComparison;
    try {
        comparison = compareDebtVsInvesting({
            outstandingPrincipalPaise: assumptions.outstandingPrincipalPaise,
            annualInterestRatePercent: assumptions.annualInterestRatePercent,
            currentMonthlyPaymentPaise: assumptions.currentMonthlyPaymentPaise,
            extraMonthlyPaise: assumptions.extraMonthlyPaise,
            assumedAnnualReturn: assumptions.assumedAnnualReturn,
            firstPaymentDate,
        });
    } catch (error) {
        if (error instanceof RangeError) {
            throw new RangeError(`${what}: ${error.message}`, { cause: error });
        }
        throw error;
    }
    return {
        kind: 'loan-prepayment-vs-invest',
        id: scenario.id,
        name: scenario.name,
        callerLabel: scenario.callerLabel ?? null,
        changes: Object.freeze(scenario.changes.map((entry) => Object.freeze({ ...entry }))),
        assumptions,
        comparison,
        investedGrowthMinusInterestSavedPaise: assertSafePaise(
            comparison.investedGrowthPaise - comparison.interestSavedPaise,
            'invested-growth-minus-interest-saved',
        ),
        deltaVsReference: null,
        deltaUnavailableReason:
            'Loan-prepayment-vs-invest figures use a loan-payoff basis and horizon, not the ' +
            'lifecycle reference scenario, so no delta against the reference is computed.',
        warnings: Object.freeze([
            'Interest saved excludes prepayment penalties and tax effects; invested figures ' +
                'are a hypothetical scenario at the caller-supplied assumed return over the ' +
                'baseline payoff horizon and exclude investment risk, tax and fees. Neither ' +
                'side is recommended.',
        ]),
    };
}

/**
 * Evaluates caller-defined scenarios side by side against a
 * caller-designated reference scenario. Columns preserve caller order
 * and are never ranked; every column echoes its effective assumptions.
 *
 * @throws RangeError when the request, base assumptions or any scenario
 * is invalid, incomplete, ambiguous or outside the supported range.
 */
export function compareScenarioLabScenarios(request: ScenarioLabRequest): ScenarioLabResult {
    const candidate: unknown = request;
    if (!isRecord(candidate)) {
        throw new RangeError(
            'A scenario lab request with base, referenceScenarioId and scenarios is required.',
        );
    }
    assertOnlyKeys(candidate, new Set(['base', 'referenceScenarioId', 'scenarios']), 'request');
    const base = validateBase(request.base);
    if (
        typeof request.referenceScenarioId !== 'string' ||
        request.referenceScenarioId.trim().length === 0
    ) {
        throw new RangeError('referenceScenarioId is required and must be a non-empty string.');
    }
    if (!Array.isArray(candidate['scenarios'])) {
        throw new RangeError('scenarios must be a list of caller-defined scenarios.');
    }
    if (request.scenarios.length < 2) {
        throw new RangeError(
            'At least two scenarios are required for a side-by-side comparison (for example ' +
                'an unchanged reference and one changed scenario).',
        );
    }
    if (request.scenarios.length > MAX_SCENARIO_LAB_SCENARIOS) {
        throw new RangeError(
            `At most ${String(MAX_SCENARIO_LAB_SCENARIOS)} scenarios per comparison are supported.`,
        );
    }

    const seenIds = new Set<string>();
    for (const scenario of request.scenarios) {
        validateScenarioShape(scenario);
        if (seenIds.has(scenario.id)) {
            throw new RangeError(`Duplicate scenario id: ${scenario.id}.`);
        }
        seenIds.add(scenario.id);
    }
    const referenceScenario = request.scenarios.find(
        (scenario) => scenario.id === request.referenceScenarioId,
    );
    if (referenceScenario === undefined) {
        throw new RangeError(
            `referenceScenarioId "${request.referenceScenarioId}" does not match any scenario id.`,
        );
    }
    if (referenceScenario.changes[0]?.kind === 'loan-prepayment-vs-invest') {
        throw new RangeError(
            'The reference scenario must be a lifecycle scenario; a loan-prepayment-vs-invest ' +
                'column has a different basis and cannot anchor lifecycle deltas.',
        );
    }

    interface PendingFire {
        scenario: ScenarioLabScenario;
        derived: DerivedInput;
        result: FireSimulationResult;
        summary: ScenarioLabFireSummary;
    }
    const pending = new Map<string, PendingFire>();
    for (const scenario of request.scenarios) {
        if (scenario.changes[0]?.kind === 'loan-prepayment-vs-invest') {
            continue;
        }
        const derived = deriveInput(base, scenario);
        let result: FireSimulationResult;
        try {
            result = simulateFireLifecycle(derived.input);
        } catch (error) {
            if (error instanceof RangeError) {
                throw new RangeError(`Scenario ${scenario.id}: ${error.message}`, { cause: error });
            }
            throw error;
        }
        pending.set(scenario.id, { scenario, derived, result, summary: summarize(result) });
    }
    const reference = pending.get(request.referenceScenarioId);
    if (reference === undefined) {
        throw new RangeError('The reference scenario could not be evaluated.');
    }

    const columns: ScenarioLabColumn[] = request.scenarios.map((scenario) => {
        if (scenario.changes[0]?.kind === 'loan-prepayment-vs-invest') {
            return loanColumn(scenario);
        }
        const entry = pending.get(scenario.id);
        if (entry === undefined) {
            throw new RangeError(`Scenario ${scenario.id} could not be evaluated.`);
        }
        const warnings: string[] = [...entry.result.warnings, ...entry.derived.notes];
        for (const window of entry.derived.eventWindows) {
            if (window.startMonth >= entry.result.simulatedMonths) {
                warnings.push(
                    `The ${window.label} starting at month ${String(window.startMonth)} was ` +
                        `never reached: the simulation ended at month ` +
                        `${String(entry.result.simulatedMonths)} (depletion or the month cap), ` +
                        'so its figures exclude that change.',
                );
            } else if (window.endMonth > entry.result.simulatedMonths) {
                warnings.push(
                    `The ${window.label} window months ${String(window.startMonth)}..` +
                        `${String(window.endMonth)} was only partially simulated: the ` +
                        `simulation ended at month ${String(entry.result.simulatedMonths)}.`,
                );
            }
        }
        if (entry.summary.targetAgeYears !== reference.summary.targetAgeYears) {
            warnings.push(
                `Corpus at target age is measured at age ${String(entry.summary.targetAgeYears)} ` +
                    `for this scenario versus age ${String(reference.summary.targetAgeYears)} ` +
                    'for the reference; that delta compares balances at different dates.',
            );
        }
        if (
            entry.summary.monthsToFinancialIndependence === null ||
            reference.summary.monthsToFinancialIndependence === null
        ) {
            warnings.push(
                'Financial independence was not reached in this scenario and/or the reference ' +
                    'within the simulated horizon, so the FIRE-age delta is unknown (null), ' +
                    'not zero.',
            );
        }
        return {
            kind: 'fire-lifecycle',
            id: scenario.id,
            name: scenario.name,
            callerLabel: scenario.callerLabel ?? null,
            changes: Object.freeze(scenario.changes.map((change) => Object.freeze({ ...change }))),
            effectiveInput: entry.derived.input,
            summary: entry.summary,
            deltaVsReference: deltaAgainst(entry.summary, reference.summary),
            warnings: Object.freeze(warnings),
            result: entry.result,
        };
    });

    return {
        referenceScenarioId: request.referenceScenarioId,
        baseAssumptions: base,
        columns: Object.freeze(columns),
        disclosures: DISCLOSURES,
        disclaimer: SCENARIO_LAB_DISCLAIMER,
    };
}
