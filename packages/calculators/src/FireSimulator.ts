/**
 * Mission 10 (Workstream D): monthly FIRE lifecycle simulator.
 *
 * Extends the annual FireReadiness calculator with a month-by-month
 * accumulation + withdrawal simulation in integer paise. Every
 * assumption is caller-supplied: there is deliberately NO default
 * expected return, inflation, withdrawal rate or volatility anywhere
 * in this module. Results are simulations under stated assumptions,
 * not forecasts, recommendations or guarantees.
 *
 * Balance basis: the simulated balance starts at investable assets
 * MINUS liabilities (liabilities are treated as repaid from investable
 * assets at the start, so they affect the FI date, depletion, the
 * required-contribution solver and Monte Carlo). Illiquid assets are
 * excluded from the simulated balance (they enter only via an explicit
 * property-sale event) but are included in net worth. Modelling a
 * loan-EMI event for a liability already deducted this way would
 * double-count it; results carry a warning saying so whenever
 * liabilities are non-zero.
 *
 * Horizon cap: at most MAX_MONTHS (1200) months are simulated. When
 * the life-expectancy horizon exceeds the cap the result is flagged
 * `truncated` with warnings, and the ending-balance fields are the
 * balance at the simulation end — never silently relabelled as a
 * balance at life expectancy or at the target age.
 */

export type FireEventKind =
    | 'loan-emi'
    | 'major-purchase'
    | 'property-sale'
    | 'chit-redirect'
    | 'one-off-inflow'
    | 'one-off-outflow';

export interface FireSimulationEvent {
    readonly id: string;
    readonly label: string;
    readonly kind: FireEventKind;
    /** Whole months from the as-of date when the event starts (>= 0). */
    readonly startMonth: number;
    /** Monthly amount for loan-emi/chit-redirect; one-off amount otherwise. Integer paise > 0. */
    readonly amountPaise: number;
    /** Months the monthly amount applies (loan-emi/chit-redirect). Required for those kinds. */
    readonly durationMonths?: number;
}

export interface FireSimulationInput {
    readonly asOfDate: string; // YYYY-MM-DD
    readonly currentAgeYears: number;
    readonly investableAssetsPaise: number;
    readonly illiquidAssetsPaise: number;
    readonly liabilitiesPaise: number;
    readonly monthlyContributionPaise: number;
    readonly annualContributionGrowthRate: number;
    /**
     * Caller-selected effective annual return assumption (monthly rate
     * is (1 + r)^(1/12) - 1, not r/12). No default exists.
     */
    readonly expectedAnnualReturn: number;
    readonly annualInflationRate: number;
    readonly monthlyExpensesTodayPaise: number;
    readonly withdrawalRate: number;
    /** Age by which FI is targeted; contributions stop then at the latest. */
    readonly targetAgeYears: number;
    readonly lifeExpectancyAgeYears: number;
    readonly events?: readonly FireSimulationEvent[];
}

export interface FireSimulationYearRow {
    readonly ageYears: number;
    readonly monthsElapsed: number;
    readonly phase: 'accumulation' | 'withdrawal';
    readonly balancePaise: number;
    readonly targetCorpusPaise: number;
    readonly contributionsPaise: number;
    readonly withdrawalsPaise: number;
    readonly eventNetPaise: number;
}

export interface FireSimulationResult {
    readonly netWorthPaise: number;
    readonly investableAssetsPaise: number;
    /** Liabilities deducted from investable assets to form the opening balance. */
    readonly liabilitiesPaise: number;
    /**
     * Opening simulated balance: investable assets minus liabilities.
     * Illiquid assets are excluded. May be negative when liabilities
     * exceed investable assets.
     */
    readonly openingBalancePaise: number;
    readonly targetCorpusTodayPaise: number;
    /** Months until balance first reaches the (inflating) target corpus, or null. */
    readonly monthsToFinancialIndependence: number | null;
    readonly financialIndependenceDate: string | null;
    readonly financialIndependenceAgeYears: number | null;
    readonly reachedByTargetAge: boolean;
    /**
     * Balance at the target age. When the run ended before the target
     * age (depletion, or the 1200-month cap) this is the ending balance
     * at `simulationEndAgeYears` instead, and `warnings` says so.
     */
    readonly balanceAtTargetAgePaise: number;
    readonly targetCorpusAtTargetAgePaise: number;
    /**
     * Age at which the balance is exhausted (negative) in the withdrawal
     * phase, or null if it never goes negative through the simulation
     * end (life expectancy, or the 1200-month cap when `truncated`).
     * Withdrawal starts at FI or at the target age, whichever is first,
     * so a never-FI plan still gets a depletion age.
     */
    readonly depletionAgeYears: number | null;
    /**
     * Ending balance. This is the balance at life expectancy only when
     * the full horizon was simulated without depletion; after depletion
     * or truncation it is the balance at `simulationEndAgeYears`, and
     * `warnings` says so.
     */
    readonly balanceAtLifeExpectancyPaise: number;
    /** Total contributions, including chit redirects received after FI. */
    readonly totalContributionsPaise: number;
    readonly totalWithdrawalsPaise: number;
    /** Months from current age to life expectancy. */
    readonly horizonMonths: number;
    /** Months actually simulated (<= horizonMonths, <= 1200; less after depletion). */
    readonly simulatedMonths: number;
    /** Age at the last simulated month. */
    readonly simulationEndAgeYears: number;
    /** True when the horizon exceeds the 1200-month cap and was cut short. */
    readonly truncated: boolean;
    /** Labelling warnings: liabilities basis, truncation, ending-balance caveats. */
    readonly warnings: readonly string[];
    readonly rows: readonly FireSimulationYearRow[];
    readonly assumptions: Readonly<FireSimulationInput>;
    readonly disclaimer: string;
}

// NOTE: this exact string is part of every persisted FIRE run summary
// (fire-simulation-records re-runs the simulator and compares), so
// changing it would invalidate previously saved runs as stale-engine
// records. Additional disclosure (effective-annual conversion,
// sensitivity/MC model) travels in result fields and UI text instead.
export const FIRE_SIMULATION_DISCLAIMER =
    'Simulation under caller-supplied assumptions only — not a forecast, recommendation or guarantee. ' +
    'Liabilities are deducted from investable assets at the start; illiquid assets are excluded from the simulated balance. ' +
    'Excludes taxes, fees and sequence-of-returns risk except where Monte Carlo volatility is explicitly supplied.';

const MAX_MONTHS = 1200;
/** Ages are bounded so a horizon is a human lifespan, not an unbounded projection. */
const MAX_AGE_YEARS = 120;

function assertPaise(name: string, value: number, allowZero = true): void {
    if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
        throw new RangeError(`${name} must be an integer paise amount ${allowZero ? '>= 0' : '> 0'}.`);
    }
}
function assertRate(name: string, value: number, minExclusive: number): void {
    if (!Number.isFinite(value) || value <= minExclusive) {
        throw new RangeError(`${name} must be a finite decimal greater than ${String(minExclusive)}.`);
    }
}

function daysInMonth(year: number, month: number): number {
    // month is 1-12. Day 0 of the following month is this month's last day.
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Strict calendar-date check. `Date.parse` alone rolls impossible
 * dates over (2026-02-31 parses as 2026-03-03), so the components are
 * checked against the real calendar, including leap years.
 */
function isRealCalendarDate(value: unknown): value is string {
    if (typeof value !== 'string') {return false;}
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match === null) {return false;}
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function validateFireSimulationInput(input: FireSimulationInput): FireSimulationInput {
    // Widen to unknown so an untyped caller passing null gets a
    // RangeError instead of a raw TypeError dereferencing asOfDate.
    const candidate: unknown = input;
    if (candidate === null || typeof candidate !== 'object' || !isRealCalendarDate(input.asOfDate)) {
        throw new RangeError('asOfDate must be a valid YYYY-MM-DD calendar date.');
    }
    if (!Number.isInteger(input.currentAgeYears) || input.currentAgeYears < 0 || input.currentAgeYears > MAX_AGE_YEARS) {
        throw new RangeError(`currentAgeYears must be an integer between 0 and ${String(MAX_AGE_YEARS)}.`);
    }
    if (!Number.isInteger(input.targetAgeYears) || input.targetAgeYears <= input.currentAgeYears ||
        input.targetAgeYears > MAX_AGE_YEARS) {
        throw new RangeError(
            `targetAgeYears must be an integer greater than currentAgeYears and at most ${String(MAX_AGE_YEARS)}.`,
        );
    }
    if (!Number.isInteger(input.lifeExpectancyAgeYears) || input.lifeExpectancyAgeYears <= input.targetAgeYears ||
        input.lifeExpectancyAgeYears > MAX_AGE_YEARS) {
        throw new RangeError(
            `lifeExpectancyAgeYears must be an integer greater than targetAgeYears and at most ${String(MAX_AGE_YEARS)}.`,
        );
    }
    assertPaise('investableAssetsPaise', input.investableAssetsPaise);
    assertPaise('illiquidAssetsPaise', input.illiquidAssetsPaise);
    assertPaise('liabilitiesPaise', input.liabilitiesPaise);
    assertPaise('monthlyContributionPaise', input.monthlyContributionPaise);
    assertPaise('monthlyExpensesTodayPaise', input.monthlyExpensesTodayPaise, false);
    assertRate('expectedAnnualReturn', input.expectedAnnualReturn, -1);
    if (!Number.isFinite(input.annualInflationRate) || input.annualInflationRate < 0) {
        throw new RangeError('annualInflationRate must be a finite non-negative decimal.');
    }
    if (!Number.isFinite(input.annualContributionGrowthRate) || input.annualContributionGrowthRate <= -1) {
        throw new RangeError('annualContributionGrowthRate must be a finite decimal greater than -1.');
    }
    if (!Number.isFinite(input.withdrawalRate) || input.withdrawalRate <= 0 || input.withdrawalRate > 1) {
        throw new RangeError('withdrawalRate must be a finite decimal greater than 0 and at most 1.');
    }
    const ids = new Set<string>();
    for (const event of input.events ?? []) {
        if (!event.id.trim() || !event.label.trim()) {throw new RangeError('Each event needs a non-empty id and label.');}
        if (ids.has(event.id)) {throw new RangeError(`Duplicate event id: ${event.id}.`);}
        ids.add(event.id);
        if (!Number.isInteger(event.startMonth) || event.startMonth < 0) {
            throw new RangeError(`Event ${event.id}: startMonth must be a non-negative integer.`);
        }
        assertPaise(`Event ${event.id} amountPaise`, event.amountPaise, false);
        // Widen to string so an unknown kind from an untyped caller is
        // refused below instead of being silently ignored.
        const kind: string = event.kind;
        if (kind === 'loan-emi' || kind === 'chit-redirect') {
            if (!Number.isInteger(event.durationMonths) || (event.durationMonths ?? 0) <= 0) {
                throw new RangeError(`Event ${event.id}: durationMonths must be a positive integer.`);
            }
        } else if (kind === 'major-purchase' || kind === 'property-sale' ||
            kind === 'one-off-inflow' || kind === 'one-off-outflow') {
            // One-off events apply exactly once; a duration would silently
            // repeat them monthly, so refuse it instead of guessing.
            if (event.durationMonths !== undefined) {
                throw new RangeError(
                    `Event ${event.id}: durationMonths is not allowed for one-off kind ${kind}.`,
                );
            }
        } else {
            throw new RangeError(`Event ${event.id}: unknown kind ${kind}.`);
        }
    }
    return Object.freeze({ ...input, events: Object.freeze([...(input.events ?? [])]) });
}

function addMonths(asOfDate: string, months: number): string {
    const [y = 1970, m = 1, d = 1] = asOfDate.split('-').map(Number);
    // Clamp the day to the target month's last day instead of letting
    // Date.UTC roll over (2026-01-31 + 1 month is 2026-02-28, not
    // 2026-03-03). The clamp is from the original day, so +2 months
    // from Jan 31 is Mar 31, not Mar 28.
    const monthIndex = (m - 1) + months;
    const targetYear = y + Math.floor(monthIndex / 12);
    const targetMonth = (monthIndex % 12) + 1;
    const targetDay = Math.min(d, daysInMonth(targetYear, targetMonth));
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${String(targetYear).padStart(4, '0')}-${pad(targetMonth)}-${pad(targetDay)}`;
}

interface MonthFlows { contribution: number; eventNet: number }

function flowsForMonth(input: FireSimulationInput, month: number, accumulating: boolean): MonthFlows {
    let contribution = 0;
    if (accumulating) {
        const years = Math.floor(month / 12);
        contribution = Math.round(
            input.monthlyContributionPaise * Math.pow(1 + input.annualContributionGrowthRate, years),
        );
    }
    let eventNet = 0;
    for (const event of input.events ?? []) {
        const active = month >= event.startMonth &&
            month < event.startMonth + (event.durationMonths ?? 1);
        if (!active) {continue;}
        switch (event.kind) {
            case 'loan-emi': eventNet -= event.amountPaise; break;
            // A chit redirect is money that arrives on its own schedule
            // regardless of FI status, so it counts in every phase —
            // after FI it offsets withdrawals instead of vanishing.
            // (The regular monthly contribution, by contrast, stops
            // once accumulation ends.)
            case 'chit-redirect': contribution += event.amountPaise; break;
            case 'major-purchase': case 'one-off-outflow': eventNet -= event.amountPaise; break;
            case 'property-sale': case 'one-off-inflow': eventNet += event.amountPaise; break;
            default: throw new RangeError(`Event ${event.id}: unknown kind ${String(event.kind)}.`);
        }
    }
    return { contribution, eventNet };
}

function targetCorpusAt(input: FireSimulationInput, month: number): number {
    const inflatedMonthly = input.monthlyExpensesTodayPaise *
        Math.pow(1 + input.annualInflationRate, month / 12);
    return Math.round((inflatedMonthly * 12) / input.withdrawalRate);
}

function liabilitiesWarning(input: FireSimulationInput): string | null {
    if (input.liabilitiesPaise === 0) {return null;}
    return `Liabilities of ${String(input.liabilitiesPaise)} paise are deducted from investable assets ` +
        'at the start (opening balance = investable assets - liabilities); illiquid assets are excluded ' +
        'from the simulated balance. Modelling a loan-EMI event for the same liability would double-count it.';
}

function truncationWarning(input: FireSimulationInput, horizonMonths: number): string {
    const capAge = input.currentAgeYears + MAX_MONTHS / 12;
    return `Simulation truncated at the ${String(MAX_MONTHS)}-month cap: the ${String(horizonMonths)}-month ` +
        `horizon to life expectancy age ${String(input.lifeExpectancyAgeYears)} was simulated only to age ` +
        `${String(capAge)}. Ending balances are at the simulation end, not at life expectancy, and ` +
        'survival to life expectancy is unknown.';
}

/**
 * Core lifecycle run. `monthlyReturnAt` lets Monte Carlo inject seeded
 * stochastic returns; the deterministic path uses the constant
 * caller-supplied assumption. Balance is rounded to whole paise monthly.
 */
function runLifecycle(
    input: FireSimulationInput,
    monthlyReturnAt: (month: number) => number,
): FireSimulationResult {
    const horizonMonths = (input.lifeExpectancyAgeYears - input.currentAgeYears) * 12;
    const totalMonths = Math.min(MAX_MONTHS, horizonMonths);
    const truncated = horizonMonths > MAX_MONTHS;
    const targetMonth = (input.targetAgeYears - input.currentAgeYears) * 12;
    // Liabilities are repaid from investable assets at the start, so
    // they move the FI date, depletion, solver and Monte Carlo alike.
    const openingBalance = input.investableAssetsPaise - input.liabilitiesPaise;
    let balance = openingBalance;
    const state: { monthsToFI: number | null; depletionMonth: number | null } = {
        monthsToFI: balance >= targetCorpusAt(input, 0) ? 0 : null,
        depletionMonth: null,
    };
    let balanceAtTargetAge = balance;
    let balanceAtTargetAgeCaptured = false;
    let totalContributions = 0;
    let totalWithdrawals = 0;
    let simulatedMonths = 0;
    let wentNegative = balance < 0;
    const rows: FireSimulationYearRow[] = [];
    let yearContrib = 0; let yearWithdraw = 0; let yearEvents = 0;

    for (let month = 0; month < totalMonths; month += 1) {
        // Accumulation ends at FI or at the target age, whichever comes
        // first. A plan that never reaches FI therefore still enters
        // withdrawal at the target age: contributions stop and expenses
        // are drawn, so depletion is evaluated instead of contributions
        // running to life expectancy and masking an exhausted balance.
        const accumulating = state.monthsToFI === null && month < targetMonth;
        const { contribution, eventNet } = flowsForMonth(input, month, accumulating);
        // Return applies only to a positive balance. A negative balance
        // (e.g. liabilities exceeding investable assets) is a shortfall,
        // not an investment: compounding it at the portfolio return
        // would invent a borrowing cost no caller supplied. It is
        // carried at 0% and labelled in `warnings`.
        balance = (balance > 0 ? Math.round(balance * (1 + monthlyReturnAt(month))) : balance) +
            contribution + eventNet;
        totalContributions += contribution; yearContrib += contribution; yearEvents += eventNet;
        if (!accumulating) {
            const withdrawal = Math.round(
                input.monthlyExpensesTodayPaise * Math.pow(1 + input.annualInflationRate, month / 12),
            );
            balance -= withdrawal; totalWithdrawals += withdrawal; yearWithdraw += withdrawal;
        }
        simulatedMonths = month + 1;
        if (balance < 0) {wentNegative = true;}
        if (state.monthsToFI === null && balance >= targetCorpusAt(input, month + 1)) {state.monthsToFI = month + 1;}
        if (month + 1 === targetMonth) {
            balanceAtTargetAge = balance;
            balanceAtTargetAgeCaptured = true;
        }
        // Depletion is a negative balance once withdrawal has started.
        // A negative balance in the final simulated month also counts
        // (e.g. the month cap ends the run before the target age), so a
        // negative ending balance is never reported as surviving. A
        // mid-accumulation dip below zero is not depletion: later
        // contributions may still recover it before withdrawal starts.
        if (state.depletionMonth === null && balance < 0 &&
            (!accumulating || month + 1 === totalMonths)) {
            state.depletionMonth = month + 1;
        }
        if ((month + 1) % 12 === 0 || month + 1 === totalMonths) {
            rows.push({
                ageYears: input.currentAgeYears + (month + 1) / 12,
                monthsElapsed: month + 1,
                phase: accumulating ? 'accumulation' : 'withdrawal',
                balancePaise: balance,
                targetCorpusPaise: targetCorpusAt(input, month + 1),
                contributionsPaise: yearContrib,
                withdrawalsPaise: yearWithdraw,
                eventNetPaise: yearEvents,
            });
            yearContrib = 0; yearWithdraw = 0; yearEvents = 0;
        }
        if (state.depletionMonth !== null) {break;}
    }
    if (!balanceAtTargetAgeCaptured) {
        // The run ended (depletion or the month cap) before the target
        // age; report the ending balance rather than the opening one,
        // and label it as such in `warnings` below.
        balanceAtTargetAge = balance;
    }
    if (!Number.isSafeInteger(balance)) {throw new RangeError('Simulation result outside supported numeric range.');}
    const simulationEndAgeYears = input.currentAgeYears + simulatedMonths / 12;
    const warnings: string[] = [];
    const liabilityNote = liabilitiesWarning(input);
    if (liabilityNote !== null) {warnings.push(liabilityNote);}
    if (wentNegative) {
        warnings.push(
            'The balance went negative; no return or borrowing cost is applied to a negative balance ' +
            'because no borrowing rate was supplied.',
        );
    }
    if (truncated) {warnings.push(truncationWarning(input, horizonMonths));}
    if (!balanceAtTargetAgeCaptured) {
        warnings.push(
            `balanceAtTargetAgePaise is the ending balance at age ${String(simulationEndAgeYears)} ` +
            `(the run ended before the target age ${String(input.targetAgeYears)}), not a balance at the target age.`,
        );
    }
    if (simulatedMonths < horizonMonths) {
        warnings.push(
            `balanceAtLifeExpectancyPaise is the ending balance at age ${String(simulationEndAgeYears)} ` +
            `(depletion or the month cap), not a balance at life expectancy age ` +
            `${String(input.lifeExpectancyAgeYears)}.`,
        );
    }
    return {
        netWorthPaise: input.investableAssetsPaise + input.illiquidAssetsPaise - input.liabilitiesPaise,
        investableAssetsPaise: input.investableAssetsPaise,
        liabilitiesPaise: input.liabilitiesPaise,
        openingBalancePaise: openingBalance,
        targetCorpusTodayPaise: targetCorpusAt(input, 0),
        monthsToFinancialIndependence: state.monthsToFI,
        financialIndependenceDate: state.monthsToFI === null ? null : addMonths(input.asOfDate, state.monthsToFI),
        financialIndependenceAgeYears: state.monthsToFI === null ? null : input.currentAgeYears + state.monthsToFI / 12,
        reachedByTargetAge: state.monthsToFI !== null && state.monthsToFI <= targetMonth,
        balanceAtTargetAgePaise: balanceAtTargetAge,
        targetCorpusAtTargetAgePaise: targetCorpusAt(input, targetMonth),
        depletionAgeYears: state.depletionMonth === null ? null : input.currentAgeYears + state.depletionMonth / 12,
        balanceAtLifeExpectancyPaise: balance,
        totalContributionsPaise: totalContributions,
        totalWithdrawalsPaise: totalWithdrawals,
        horizonMonths,
        simulatedMonths,
        simulationEndAgeYears,
        truncated,
        warnings,
        rows,
        assumptions: input,
        disclaimer: FIRE_SIMULATION_DISCLAIMER,
    };
}

export function simulateFireLifecycle(rawInput: FireSimulationInput): FireSimulationResult {
    const input = validateFireSimulationInput(rawInput);
    const monthly = Math.pow(1 + input.expectedAnnualReturn, 1 / 12) - 1;
    return runLifecycle(input, () => monthly);
}

/** Required constant starting monthly contribution to reach FI by target age (binary search, paise). */
export function requiredMonthlyContributionForFire(rawInput: FireSimulationInput): number {
    const input = validateFireSimulationInput(rawInput);
    const reaches = (monthly: number): boolean =>
        simulateFireLifecycle({ ...input, monthlyContributionPaise: monthly }).reachedByTargetAge;
    if (reaches(0)) {return 0;}
    let lo = 0; let hi = Math.max(1, input.monthlyExpensesTodayPaise * 12);
    while (!reaches(hi)) {
        hi *= 2;
        if (hi > Number.MAX_SAFE_INTEGER / 4) {throw new RangeError('Required contribution outside supported range.');}
    }
    while (lo + 1 < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (reaches(mid)) {hi = mid;} else {lo = mid;}
    }
    return hi;
}

export interface FireSensitivityRow {
    /** Directional label with the absolute assumption it produces; never "adverse"/"best". */
    readonly label: string;
    readonly expectedAnnualReturn: number;
    readonly annualInflationRate: number;
    readonly monthlyContributionPaise: number;
    readonly financialIndependenceAgeYears: number | null;
    readonly balanceAtTargetAgePaise: number;
    /**
     * True when the run ended before the target age, so
     * `balanceAtTargetAgePaise` is the ending balance at
     * `simulationEndAgeYears`, not a balance at the target age.
     */
    readonly balanceAtTargetAgeIsEndingBalance: boolean;
    readonly simulationEndAgeYears: number;
    readonly depletionAgeYears: number | null;
    /**
     * True when this row's run hit the 1200-month cap before life
     * expectancy: a null `depletionAgeYears` then means "not depleted
     * by `simulationEndAgeYears`", not "not depleted", and a null
     * `financialIndependenceAgeYears` means "not reached by
     * `simulationEndAgeYears`", with survival/reach beyond the cap
     * unknown.
     */
    readonly simulationTruncated: boolean;
    /**
     * Variations omitted from this table because they would leave the
     * valid assumption range (return at or below -100%, inflation
     * below 0%), each named with the value it would have taken. The
     * same list on every row; empty when the table is symmetric.
     * Omitted rows are never clamped to a substituted value, so a
     * consumer must not read an asymmetric table as symmetric.
     */
    readonly omittedVariations: readonly string[];
}

/**
 * One-at-a-time sensitivity around the caller's base assumptions.
 * Deltas are caller-supplied and every row carries the absolute
 * return/inflation/contribution it used. Rows are directional
 * variations only: they are not adverse/base/best cases, not bounds
 * on outcomes, and not a combined stress (no row moves two
 * assumptions at once). A variation that would leave the valid
 * assumption range (return at or below -100%, inflation below 0%) is
 * omitted rather than clamped to a substituted value, so the table
 * may be asymmetric near those bounds; every omitted variation is
 * named in each row's `omittedVariations` so the asymmetry is
 * disclosed in the result, not only inferable from the label set.
 */
export function fireSensitivityTable(
    rawInput: FireSimulationInput,
    deltas: { returnDelta: number; inflationDelta: number; contributionDeltaRate: number },
): FireSensitivityRow[] {
    const input = validateFireSimulationInput(rawInput);
    for (const [name, value] of Object.entries(deltas)) {
        if (!Number.isFinite(value) || value < 0) {throw new RangeError(`${name} must be a non-negative decimal.`);}
    }
    if (deltas.contributionDeltaRate > 1) {
        throw new RangeError(
            'contributionDeltaRate must be at most 1: a larger delta would make the lowered ' +
            'contribution negative, which is not a sensitivity scenario.',
        );
    }
    const pct = (rate: number): string => `${(rate * 100).toFixed(2)}%`;
    const pp = (delta: number): string => `${(delta * 100).toFixed(2)}pp`;
    const variants: Array<[string, Partial<FireSimulationInput>]> = [
        [`Base assumptions (yours): return ${pct(input.expectedAnnualReturn)}, ` +
            `inflation ${pct(input.annualInflationRate)}`, {}],
        [`Return +${pp(deltas.returnDelta)} (to ${pct(input.expectedAnnualReturn + deltas.returnDelta)})`,
            { expectedAnnualReturn: input.expectedAnnualReturn + deltas.returnDelta }],
    ];
    const omittedVariations: string[] = [];
    if (input.expectedAnnualReturn - deltas.returnDelta > -1) {
        variants.push([`Return -${pp(deltas.returnDelta)} (to ${pct(input.expectedAnnualReturn - deltas.returnDelta)})`,
            { expectedAnnualReturn: input.expectedAnnualReturn - deltas.returnDelta }]);
    } else {
        omittedVariations.push(
            `Return -${pp(deltas.returnDelta)} omitted: it would be ` +
            `${pct(input.expectedAnnualReturn - deltas.returnDelta)} (at or below -100%), ` +
            'which is not a scenario; it was not clamped.',
        );
    }
    variants.push([`Inflation +${pp(deltas.inflationDelta)} (to ${pct(input.annualInflationRate + deltas.inflationDelta)})`,
        { annualInflationRate: input.annualInflationRate + deltas.inflationDelta }]);
    if (input.annualInflationRate - deltas.inflationDelta >= 0) {
        variants.push([`Inflation -${pp(deltas.inflationDelta)} (to ${pct(input.annualInflationRate - deltas.inflationDelta)})`,
            { annualInflationRate: input.annualInflationRate - deltas.inflationDelta }]);
    } else {
        omittedVariations.push(
            `Inflation -${pp(deltas.inflationDelta)} omitted: it would be ` +
            `${pct(input.annualInflationRate - deltas.inflationDelta)} (below 0%); ` +
            'it was not clamped to 0%.',
        );
    }
    const contributionUp = Math.round(input.monthlyContributionPaise * (1 + deltas.contributionDeltaRate));
    const contributionDown = Math.round(input.monthlyContributionPaise * (1 - deltas.contributionDeltaRate));
    variants.push(
        [`Contribution +${pct(deltas.contributionDeltaRate)} (to ${String(contributionUp)} paise/month)`,
            { monthlyContributionPaise: contributionUp }],
        [`Contribution -${pct(deltas.contributionDeltaRate)} (to ${String(contributionDown)} paise/month)`,
            { monthlyContributionPaise: contributionDown }],
    );
    return variants.map(([label, patch]) => {
        const merged = { ...input, ...patch };
        const result = simulateFireLifecycle(merged);
        const targetMonth = (input.targetAgeYears - input.currentAgeYears) * 12;
        return {
            label,
            expectedAnnualReturn: merged.expectedAnnualReturn,
            annualInflationRate: merged.annualInflationRate,
            monthlyContributionPaise: merged.monthlyContributionPaise,
            financialIndependenceAgeYears: result.financialIndependenceAgeYears,
            balanceAtTargetAgePaise: result.balanceAtTargetAgePaise,
            balanceAtTargetAgeIsEndingBalance: result.simulatedMonths < targetMonth,
            simulationEndAgeYears: result.simulationEndAgeYears,
            depletionAgeYears: result.depletionAgeYears,
            simulationTruncated: result.truncated,
            omittedVariations,
        };
    });
}

/** Caller-labelled return/inflation scenarios; no scenario is ranked or recommended. */
export function compareFireSimulationScenarios(
    base: FireSimulationInput,
    scenarios: ReadonlyArray<{ id: string; name: string; expectedAnnualReturn: number; annualInflationRate: number }>,
): Array<{ id: string; name: string; result: FireSimulationResult }> {
    const seen = new Set<string>();
    return scenarios.map((scenario) => {
        if (!scenario.id.trim() || !scenario.name.trim()) {throw new RangeError('Each scenario needs id and name.');}
        if (seen.has(scenario.id)) {throw new RangeError(`Duplicate scenario id: ${scenario.id}.`);}
        seen.add(scenario.id);
        return {
            id: scenario.id, name: scenario.name,
            result: simulateFireLifecycle({ ...base, expectedAnnualReturn: scenario.expectedAnnualReturn, annualInflationRate: scenario.annualInflationRate }),
        };
    });
}

export interface FireMonteCarloResult {
    readonly trials: number;
    readonly seed: number;
    readonly annualVolatility: number;
    /**
     * Caller-supplied effective annual return. The monthly draws use
     * it as an arithmetic mean (see `returnModel`), not as a
     * geometric/compound (CAGR-style) growth rate.
     */
    readonly expectedAnnualReturn: number;
    /** Caller-supplied inflation; expenses/target follow it deterministically in every path. */
    readonly annualInflationRate: number;
    /** Exact return model, including the -99%/month floor and its bias. */
    readonly returnModel: string;
    /** Exact definition of the median / 10th-percentile fields below. */
    readonly percentileMethod: string;
    /** Monthly return draws actually made (paths stop early on depletion). */
    readonly totalMonthlyDraws: number;
    /** Draws truncated by the -99%/month floor; > 0 also raises a warning. */
    readonly flooredMonthlyDraws: number;
    /**
     * Share of simulated paths not depleted by the simulation end.
     * That end is life expectancy only when `truncated` is false; when
     * the 1200-month cap binds it is the cap age, and survival to life
     * expectancy is unknown (see `warnings`). A simulation share, not a
     * probability of real outcomes.
     */
    readonly survivedShare: number;
    /**
     * Median ending balance across paths (at depletion or simulation
     * end, whichever came first per path). A balance at life
     * expectancy only for paths that simulated the full horizon.
     */
    readonly medianBalanceAtLifeExpectancyPaise: number;
    /** Nearest-rank 10th percentile of ending balances (see `percentileMethod`). */
    readonly tenthPercentileBalancePaise: number;
    /** Months from current age to life expectancy. */
    readonly horizonMonths: number;
    /** Months each path simulated at most (<= horizonMonths, <= 1200). */
    readonly simulatedMonths: number;
    /** Age at the last simulated month (the cap age when truncated). */
    readonly simulationEndAgeYears: number;
    /** True when the horizon exceeds the 1200-month cap and was cut short. */
    readonly truncated: boolean;
    /** Labelling warnings: liabilities basis and truncation caveats. */
    readonly warnings: readonly string[];
    readonly disclaimer: string;
}

function mulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Deterministic-seeded Monte Carlo. Volatility is caller-supplied (no
 * default); same seed + inputs always reproduce the same result.
 * Monthly returns are independent normal draws whose arithmetic
 * mean is the monthly rate from the effective-annual return
 * assumption — an arithmetic mean, not a geometric/compound
 * (CAGR-style) rate, so with volatility above zero the median path
 * is expected to lag the deterministic path at the same return
 * (volatility drag); inflation, expenses and
 * contributions are deterministic (not stochastic) in every path.
 * Draws are floored at -99%/month, which truncates the left tail and
 * raises the effective mean above the assumed return whenever the
 * floor binds — that is counted (`flooredMonthlyDraws`) and warned,
 * never hidden. Percentiles are nearest-rank over sorted ending
 * balances; the median averages the two middle balances for an even
 * trial count. A share of simulated paths is not a probability of
 * real outcomes.
 */
export function simulateFireMonteCarlo(
    rawInput: FireSimulationInput,
    options: { trials: number; seed: number; annualVolatility: number },
): FireMonteCarloResult {
    const input = validateFireSimulationInput(rawInput);
    if (!Number.isInteger(options.trials) || options.trials < 1 || options.trials > 5000) {
        throw new RangeError('trials must be an integer between 1 and 5000.');
    }
    if (!Number.isInteger(options.seed)) {throw new RangeError('seed must be an integer.');}
    if (!Number.isFinite(options.annualVolatility) || options.annualVolatility < 0) {
        throw new RangeError('annualVolatility must be a caller-supplied non-negative decimal.');
    }
    const monthlyMean = Math.pow(1 + input.expectedAnnualReturn, 1 / 12) - 1;
    const monthlyVol = options.annualVolatility / Math.sqrt(12);
    const finals: number[] = [];
    let survived = 0;
    let totalMonthlyDraws = 0;
    let flooredMonthlyDraws = 0;
    for (let trial = 0; trial < options.trials; trial += 1) {
        const random = mulberry32(options.seed + trial);
        let spare: number | null = null;
        const normal = (): number => {
            if (spare !== null) { const v = spare; spare = null; return v; }
            let u: number; let v: number; let s: number;
            do { u = random() * 2 - 1; v = random() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
            const mul = Math.sqrt((-2 * Math.log(s)) / s);
            spare = v * mul;
            return u * mul;
        };
        const result = runLifecycle(input, () => {
            const drawn = monthlyMean + monthlyVol * normal();
            totalMonthlyDraws += 1;
            if (drawn < -0.99) {flooredMonthlyDraws += 1;}
            return Math.max(-0.99, drawn);
        });
        finals.push(result.balanceAtLifeExpectancyPaise);
        // Survival requires both no depletion and a non-negative ending
        // balance; a negative balance must never count as survived even
        // if no depletion month was recorded.
        if (result.depletionAgeYears === null && result.balanceAtLifeExpectancyPaise >= 0) {survived += 1;}
    }
    finals.sort((a, b) => a - b);
    const horizonMonths = (input.lifeExpectancyAgeYears - input.currentAgeYears) * 12;
    const simulatedMonths = Math.min(MAX_MONTHS, horizonMonths);
    const truncated = horizonMonths > MAX_MONTHS;
    const warnings: string[] = [];
    const liabilityNote = liabilitiesWarning(input);
    if (liabilityNote !== null) {warnings.push(liabilityNote);}
    if (truncated) {
        warnings.push(truncationWarning(input, horizonMonths));
        warnings.push(
            'survivedShare is the share of paths not depleted by the simulation cap, not by life expectancy.',
        );
    }
    if (flooredMonthlyDraws > 0) {
        warnings.push(
            `${String(flooredMonthlyDraws)} of ${String(totalMonthlyDraws)} monthly return draws hit the ` +
            '-99%/month floor: the left tail was truncated, so the effective mean return of the ' +
            'simulated paths is higher than the assumed return. Lower the volatility assumption ' +
            'or treat these results as optimistic-biased.',
        );
    }
    const middle = Math.floor(finals.length / 2);
    const median = finals.length % 2 === 1
        ? (finals[middle] ?? 0)
        : Math.round(((finals[middle - 1] ?? 0) + (finals[middle] ?? 0)) / 2);
    // Nearest-rank: the ceil(0.10 * trials)-th smallest ending balance.
    const tenthPercentile = finals[Math.max(0, Math.ceil(finals.length * 0.1) - 1)] ?? 0;
    return {
        trials: options.trials,
        seed: options.seed,
        annualVolatility: options.annualVolatility,
        expectedAnnualReturn: input.expectedAnnualReturn,
        annualInflationRate: input.annualInflationRate,
        returnModel:
            'Independent normal monthly returns: arithmetic mean ' +
            '(1 + expectedAnnualReturn)^(1/12) - 1 (effective annual conversion), ' +
            'standard deviation annualVolatility/sqrt(12), floored at -99% per month. ' +
            'The mean is arithmetic, not geometric/compound: if expectedAnnualReturn ' +
            'is a CAGR-style assumption, volatility drag means the median simulated ' +
            'path is expected to lag the deterministic path at the same return. ' +
            'Inflation, expenses and contributions are deterministic in every path; ' +
            'taxes and fees are excluded.',
        percentileMethod:
            'Ending balances sorted ascending; median is the middle balance (mean of the ' +
            'two middle balances, rounded to paise, for an even trial count); 10th ' +
            'percentile is the nearest-rank ceil(0.10 * trials)-th smallest balance.',
        totalMonthlyDraws,
        flooredMonthlyDraws,
        survivedShare: survived / options.trials,
        medianBalanceAtLifeExpectancyPaise: median,
        tenthPercentileBalancePaise: tenthPercentile,
        horizonMonths,
        simulatedMonths,
        simulationEndAgeYears: input.currentAgeYears + simulatedMonths / 12,
        truncated,
        warnings,
        disclaimer: FIRE_SIMULATION_DISCLAIMER,
    };
}
