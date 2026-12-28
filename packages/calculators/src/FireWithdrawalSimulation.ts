/**
 * Mission R Day 7 (slice B) — retirement withdrawal (decumulation)
 * simulation and FIRE inflation scenarios.
 *
 * The lifecycle simulator (FireSimulator) models accumulation into
 * withdrawal against a target corpus. This module models the
 * retirement phase on its own: a starting corpus at retirement,
 * monthly withdrawals, and whether/how long the corpus lasts.
 *
 * Every assumption is caller-supplied and REQUIRED: there is
 * deliberately no default expected return, inflation rate,
 * withdrawal amount/rate or timing anywhere in this module. A
 * missing or non-finite assumption is refused (fail closed) rather
 * than silently replaced. Results are simulations under the stated
 * assumptions — labelled as such in every result — not forecasts,
 * recommendations or guarantees.
 *
 * Money is integer paise throughout. The balance is rounded to
 * whole paise each month; inflation-indexed withdrawals are
 * round(monthlyToday × (1 + inflation)^(month/12)) paise. When the
 * corpus cannot cover a full withdrawal, the partial amount
 * available is paid, the shortfall is recorded, and later desired
 * withdrawals keep accruing as unmet — the balance never goes
 * negative and no borrowing cost is invented.
 */

export const RETIREMENT_WITHDRAWAL_SIMULATION_DISCLAIMER =
    'Simulation under caller-supplied assumptions only — not a forecast, recommendation or ' +
    'guarantee. No return, inflation or withdrawal assumption has a default; every figure ' +
    'depends on the assumptions recorded with the result. Excludes taxes and fees.';

export type RetirementWithdrawalMode =
    /** Fixed amount in today's money, indexed monthly by caller inflation. */
    | 'inflation-indexed-amount'
    /** Each month withdraw annualWithdrawalRate/12 of the current balance. */
    | 'percentage-of-balance';

export type RetirementWithdrawalTiming = 'start-of-month' | 'end-of-month';

export interface RetirementWithdrawalInput {
    /** Corpus at retirement, integer paise >= 0. */
    readonly startingCorpusPaise: number;
    /** Age at retirement (whole years); used only to label ages. */
    readonly retirementAgeYears: number;
    /** Whole years to simulate, 1..100. */
    readonly horizonYears: number;
    readonly withdrawalMode: RetirementWithdrawalMode;
    /**
     * Desired monthly withdrawal in today's money, integer paise > 0.
     * Required for 'inflation-indexed-amount'; must be absent otherwise.
     */
    readonly monthlyWithdrawalTodayPaise?: number;
    /**
     * Annual withdrawal rate as a decimal in (0, 1], applied monthly
     * as rate/12 of the balance. Required for
     * 'percentage-of-balance'; must be absent otherwise.
     */
    readonly annualWithdrawalRate?: number;
    /** Caller-selected nominal annual return assumption. No default exists. */
    readonly expectedAnnualReturn: number;
    /** Caller-selected annual inflation assumption. No default exists. */
    readonly annualInflationRate: number;
    /** Caller-selected withdrawal timing within each month. No default exists. */
    readonly withdrawalTiming: RetirementWithdrawalTiming;
    /**
     * Optional other monthly income in today's money (pension, rent),
     * integer paise >= 0, inflation-indexed and netted against the
     * desired withdrawal. Absent means none was supplied — the result
     * records 0 and says so; it is never estimated.
     */
    readonly monthlyOtherIncomeTodayPaise?: number;
}

export interface RetirementWithdrawalYearRow {
    readonly ageYears: number;
    readonly monthsElapsed: number;
    readonly balancePaise: number;
    /** Desired (gross) withdrawals that year, before other income. */
    readonly desiredWithdrawalsPaise: number;
    /** Amount actually paid from the corpus that year. */
    readonly withdrawalsPaidPaise: number;
    /** Desired net withdrawal not covered by corpus + other income. */
    readonly unmetWithdrawalsPaise: number;
    readonly otherIncomePaise: number;
}

export interface RetirementWithdrawalResult {
    readonly kind: 'simulation';
    readonly disclaimer: string;
    readonly assumptions: Readonly<RetirementWithdrawalInput>;
    readonly startingCorpusPaise: number;
    readonly horizonMonths: number;
    /** Nominal ending balance, integer paise (>= 0). */
    readonly endingBalancePaise: number;
    /** Ending balance deflated to today's money at caller inflation. */
    readonly endingBalanceTodayPaise: number;
    readonly totalDesiredWithdrawalsPaise: number;
    readonly totalWithdrawalsPaidPaise: number;
    readonly totalUnmetWithdrawalsPaise: number;
    readonly totalOtherIncomePaise: number;
    /** First month (1-based) a desired withdrawal could not be paid in full, or null. */
    readonly depletionMonth: number | null;
    readonly depletionAgeYears: number | null;
    /** True iff every desired withdrawal over the horizon was paid in full. */
    readonly lastedFullHorizon: boolean;
    readonly rows: readonly RetirementWithdrawalYearRow[];
    readonly warnings: readonly string[];
}

const MAX_HORIZON_YEARS = 100;
const MAX_AGE_YEARS = 120;

function assertPaise(name: string, value: number, allowZero: boolean): void {
    if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
        throw new RangeError(
            `${name} must be an integer paise amount ${allowZero ? '>= 0' : '> 0'}.`,
        );
    }
}

export function validateRetirementWithdrawalInput(
    input: RetirementWithdrawalInput,
): RetirementWithdrawalInput {
    const candidate: unknown = input;
    if (candidate === null || typeof candidate !== 'object') {
        throw new RangeError('Retirement withdrawal input is required.');
    }
    assertPaise('startingCorpusPaise', input.startingCorpusPaise, true);
    if (
        !Number.isInteger(input.retirementAgeYears) ||
        input.retirementAgeYears < 0 ||
        input.retirementAgeYears > MAX_AGE_YEARS
    ) {
        throw new RangeError(
            `retirementAgeYears must be an integer between 0 and ${String(MAX_AGE_YEARS)}.`,
        );
    }
    if (
        !Number.isInteger(input.horizonYears) ||
        input.horizonYears < 1 ||
        input.horizonYears > MAX_HORIZON_YEARS
    ) {
        throw new RangeError(
            `horizonYears must be an integer between 1 and ${String(MAX_HORIZON_YEARS)}.`,
        );
    }
    // No assumed return or inflation: absent/non-finite is refused,
    // never defaulted. (An untyped caller omitting the field lands here.)
    if (!Number.isFinite(input.expectedAnnualReturn) || input.expectedAnnualReturn <= -1) {
        throw new RangeError(
            'expectedAnnualReturn is required (caller-supplied, no default exists) and must be ' +
                'a finite decimal greater than -1.',
        );
    }
    if (!Number.isFinite(input.annualInflationRate) || input.annualInflationRate <= -1) {
        throw new RangeError(
            'annualInflationRate is required (caller-supplied, no default exists) and must be ' +
                'a finite decimal greater than -1.',
        );
    }
    const timing: string = input.withdrawalTiming;
    if (timing !== 'start-of-month' && timing !== 'end-of-month') {
        throw new RangeError(
            'withdrawalTiming is required (caller-supplied, no default exists): ' +
                "'start-of-month' or 'end-of-month'.",
        );
    }
    const mode: string = input.withdrawalMode;
    if (mode === 'inflation-indexed-amount') {
        if (input.monthlyWithdrawalTodayPaise === undefined) {
            throw new RangeError(
                'monthlyWithdrawalTodayPaise is required for inflation-indexed-amount mode ' +
                    '(no default withdrawal exists).',
            );
        }
        assertPaise('monthlyWithdrawalTodayPaise', input.monthlyWithdrawalTodayPaise, false);
        if (input.annualWithdrawalRate !== undefined) {
            throw new RangeError(
                'annualWithdrawalRate must be absent in inflation-indexed-amount mode; ' +
                    'supplying both would leave the withdrawal basis ambiguous.',
            );
        }
    } else if (mode === 'percentage-of-balance') {
        if (
            input.annualWithdrawalRate === undefined ||
            !Number.isFinite(input.annualWithdrawalRate) ||
            input.annualWithdrawalRate <= 0 ||
            input.annualWithdrawalRate > 1
        ) {
            throw new RangeError(
                'annualWithdrawalRate is required for percentage-of-balance mode (no default ' +
                    'exists) and must be a finite decimal greater than 0 and at most 1.',
            );
        }
        if (input.monthlyWithdrawalTodayPaise !== undefined) {
            throw new RangeError(
                'monthlyWithdrawalTodayPaise must be absent in percentage-of-balance mode; ' +
                    'supplying both would leave the withdrawal basis ambiguous.',
            );
        }
    } else {
        throw new RangeError(`Unknown withdrawalMode: ${mode}.`);
    }
    if (input.monthlyOtherIncomeTodayPaise !== undefined) {
        assertPaise('monthlyOtherIncomeTodayPaise', input.monthlyOtherIncomeTodayPaise, true);
    }
    return Object.freeze({ ...input });
}

export function simulateRetirementWithdrawal(
    rawInput: RetirementWithdrawalInput,
): RetirementWithdrawalResult {
    const input = validateRetirementWithdrawalInput(rawInput);
    const horizonMonths = input.horizonYears * 12;
    const monthlyReturn = Math.pow(1 + input.expectedAnnualReturn, 1 / 12) - 1;
    const otherIncomeToday = input.monthlyOtherIncomeTodayPaise ?? 0;
    const indexed = (todayPaise: number, month: number): number =>
        Math.round(todayPaise * Math.pow(1 + input.annualInflationRate, month / 12));

    let balance = input.startingCorpusPaise;
    const state: { depletionMonth: number | null } = { depletionMonth: null };
    let totalDesired = 0;
    let totalPaid = 0;
    let totalUnmet = 0;
    let totalOtherIncome = 0;
    const rows: RetirementWithdrawalYearRow[] = [];
    let yearDesired = 0;
    let yearPaid = 0;
    let yearUnmet = 0;
    let yearOtherIncome = 0;

    const grow = (): void => {
        // Return applies only to a positive balance; a zero balance
        // stays zero (no invented borrowing or recovery).
        if (balance > 0) {
            balance = Math.round(balance * (1 + monthlyReturn));
        }
    };
    const withdraw = (month: number): void => {
        const otherIncome = indexed(otherIncomeToday, month);
        const desiredGross =
            input.withdrawalMode === 'inflation-indexed-amount'
                ? indexed(input.monthlyWithdrawalTodayPaise as number, month)
                : Math.round(balance * ((input.annualWithdrawalRate as number) / 12)) + otherIncome;
        // In percentage mode the desired gross is defined off the
        // corpus; other income is additional spending power, so it is
        // added to desired to keep net corpus withdrawal = rate/12 ×
        // balance. In amount mode other income offsets the amount.
        const desiredNet = Math.max(0, desiredGross - otherIncome);
        const paid = Math.min(balance, desiredNet);
        const unmet = desiredNet - paid;
        balance -= paid;
        if (unmet > 0 && state.depletionMonth === null) {
            state.depletionMonth = month + 1;
        }
        totalDesired += desiredGross;
        yearDesired += desiredGross;
        totalPaid += paid;
        yearPaid += paid;
        totalUnmet += unmet;
        yearUnmet += unmet;
        totalOtherIncome += otherIncome;
        yearOtherIncome += otherIncome;
    };

    for (let month = 0; month < horizonMonths; month += 1) {
        if (input.withdrawalTiming === 'start-of-month') {
            withdraw(month);
            grow();
        } else {
            grow();
            withdraw(month);
        }
        if (!Number.isSafeInteger(balance)) {
            throw new RangeError('Simulation result outside supported numeric range.');
        }
        if ((month + 1) % 12 === 0) {
            rows.push({
                ageYears: input.retirementAgeYears + (month + 1) / 12,
                monthsElapsed: month + 1,
                balancePaise: balance,
                desiredWithdrawalsPaise: yearDesired,
                withdrawalsPaidPaise: yearPaid,
                unmetWithdrawalsPaise: yearUnmet,
                otherIncomePaise: yearOtherIncome,
            });
            yearDesired = 0;
            yearPaid = 0;
            yearUnmet = 0;
            yearOtherIncome = 0;
        }
    }

    const warnings: string[] = [];
    if (input.monthlyOtherIncomeTodayPaise === undefined) {
        warnings.push(
            'No other income (pension/rent) was supplied, so none is modelled; ' +
                'supply monthlyOtherIncomeTodayPaise to include it.',
        );
    }
    if (state.depletionMonth !== null) {
        warnings.push(
            `The corpus could not cover the full desired withdrawal from month ` +
                `${String(state.depletionMonth)}; the shortfall is reported as unmet withdrawals and ` +
                'the balance is floored at zero (no borrowing is modelled).',
        );
    }
    if (input.withdrawalMode === 'percentage-of-balance') {
        warnings.push(
            'Percentage-of-balance withdrawals shrink as the balance falls, so the corpus ' +
                'is not exhausted by construction; compare the paid amounts, not just survival.',
        );
    }

    return {
        kind: 'simulation',
        disclaimer: RETIREMENT_WITHDRAWAL_SIMULATION_DISCLAIMER,
        assumptions: input,
        startingCorpusPaise: input.startingCorpusPaise,
        horizonMonths,
        endingBalancePaise: balance,
        endingBalanceTodayPaise: Math.round(
            balance / Math.pow(1 + input.annualInflationRate, input.horizonYears),
        ),
        totalDesiredWithdrawalsPaise: totalDesired,
        totalWithdrawalsPaidPaise: totalPaid,
        totalUnmetWithdrawalsPaise: totalUnmet,
        totalOtherIncomePaise: totalOtherIncome,
        depletionMonth: state.depletionMonth,
        depletionAgeYears:
            state.depletionMonth === null
                ? null
                : input.retirementAgeYears + state.depletionMonth / 12,
        lastedFullHorizon: state.depletionMonth === null,
        rows,
        warnings,
    };
}

export interface FireInflationScenario {
    readonly id: string;
    readonly name: string;
    /** Caller-supplied inflation for this scenario. No default exists. */
    readonly annualInflationRate: number;
    /**
     * Optional caller-supplied return override for this scenario.
     * Absent means the base input's caller-supplied return is held —
     * it is never replaced by an assumed/default return.
     */
    readonly expectedAnnualReturn?: number;
}

export interface FireInflationScenarioResult {
    readonly id: string;
    readonly name: string;
    readonly annualInflationRate: number;
    readonly expectedAnnualReturn: number;
    readonly result: RetirementWithdrawalResult;
}

/**
 * Caller-labelled inflation scenarios over the retirement withdrawal
 * simulation. Scenarios are returned in caller order, unranked and
 * unrecommended; each records the exact inflation/return pair used.
 */
export function compareRetirementWithdrawalInflationScenarios(
    base: RetirementWithdrawalInput,
    scenarios: readonly FireInflationScenario[],
): FireInflationScenarioResult[] {
    // Validate the base first so a missing base assumption fails
    // closed even if every scenario overrides it.
    const validatedBase = validateRetirementWithdrawalInput(base);
    if (!Array.isArray(scenarios) || scenarios.length === 0) {
        throw new RangeError('At least one inflation scenario is required.');
    }
    const seen = new Set<string>();
    return (scenarios as readonly FireInflationScenario[]).map((scenario) => {
        if (
            typeof scenario.id !== 'string' ||
            scenario.id.trim() === '' ||
            typeof scenario.name !== 'string' ||
            scenario.name.trim() === ''
        ) {
            throw new RangeError('Each inflation scenario needs a non-empty id and name.');
        }
        if (seen.has(scenario.id)) {
            throw new RangeError(`Duplicate inflation scenario id: ${scenario.id}.`);
        }
        seen.add(scenario.id);
        if (!Number.isFinite(scenario.annualInflationRate) || scenario.annualInflationRate <= -1) {
            throw new RangeError(
                `Scenario ${scenario.id}: annualInflationRate is required (caller-supplied, ` +
                    'no default exists) and must be a finite decimal greater than -1.',
            );
        }
        const expectedAnnualReturn =
            scenario.expectedAnnualReturn ?? validatedBase.expectedAnnualReturn;
        const result = simulateRetirementWithdrawal({
            ...validatedBase,
            annualInflationRate: scenario.annualInflationRate,
            expectedAnnualReturn,
        });
        return {
            id: scenario.id,
            name: scenario.name,
            annualInflationRate: scenario.annualInflationRate,
            expectedAnnualReturn,
            result,
        };
    });
}
