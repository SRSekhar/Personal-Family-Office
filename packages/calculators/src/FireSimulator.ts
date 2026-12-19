/**
 * Mission 10 (Workstream D): monthly FIRE lifecycle simulator.
 *
 * Extends the annual FireReadiness calculator with a month-by-month
 * accumulation + withdrawal simulation in integer paise. Every
 * assumption is caller-supplied: there is deliberately NO default
 * expected return, inflation, withdrawal rate or volatility anywhere
 * in this module. Results are simulations under stated assumptions,
 * not forecasts, recommendations or guarantees.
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
    /** Caller-selected nominal annual return assumption. No default exists. */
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
    readonly targetCorpusTodayPaise: number;
    /** Months until balance first reaches the (inflating) target corpus, or null. */
    readonly monthsToFinancialIndependence: number | null;
    readonly financialIndependenceDate: string | null;
    readonly financialIndependenceAgeYears: number | null;
    readonly reachedByTargetAge: boolean;
    readonly balanceAtTargetAgePaise: number;
    readonly targetCorpusAtTargetAgePaise: number;
    /**
     * Age at which the balance is exhausted (negative) in the withdrawal
     * phase, or null if it never goes negative through life expectancy.
     * Withdrawal starts at FI or at the target age, whichever is first,
     * so a never-FI plan still gets a depletion age.
     */
    readonly depletionAgeYears: number | null;
    readonly balanceAtLifeExpectancyPaise: number;
    readonly totalContributionsPaise: number;
    readonly totalWithdrawalsPaise: number;
    readonly rows: readonly FireSimulationYearRow[];
    readonly assumptions: Readonly<FireSimulationInput>;
    readonly disclaimer: string;
}

export const FIRE_SIMULATION_DISCLAIMER =
    'Simulation under caller-supplied assumptions only — not a forecast, recommendation or guarantee. ' +
    'Excludes taxes, fees and sequence-of-returns risk except where Monte Carlo volatility is explicitly supplied.';

const MAX_MONTHS = 1200;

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

export function validateFireSimulationInput(input: FireSimulationInput): FireSimulationInput {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOfDate) || Number.isNaN(Date.parse(input.asOfDate))) {
        throw new RangeError('asOfDate must be a valid YYYY-MM-DD date.');
    }
    if (!Number.isInteger(input.currentAgeYears) || input.currentAgeYears < 0 || input.currentAgeYears > 120) {
        throw new RangeError('currentAgeYears must be an integer between 0 and 120.');
    }
    if (!Number.isInteger(input.targetAgeYears) || input.targetAgeYears <= input.currentAgeYears) {
        throw new RangeError('targetAgeYears must be an integer greater than currentAgeYears.');
    }
    if (!Number.isInteger(input.lifeExpectancyAgeYears) || input.lifeExpectancyAgeYears <= input.targetAgeYears) {
        throw new RangeError('lifeExpectancyAgeYears must be an integer greater than targetAgeYears.');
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
    const date = new Date(Date.UTC(y, m - 1 + months, d));
    return date.toISOString().slice(0, 10);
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
            case 'chit-redirect': if (accumulating) {contribution += event.amountPaise;} break;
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

/**
 * Core lifecycle run. `monthlyReturnAt` lets Monte Carlo inject seeded
 * stochastic returns; the deterministic path uses the constant
 * caller-supplied assumption. Balance is rounded to whole paise monthly.
 */
function runLifecycle(
    input: FireSimulationInput,
    monthlyReturnAt: (month: number) => number,
): FireSimulationResult {
    const totalMonths = Math.min(MAX_MONTHS, (input.lifeExpectancyAgeYears - input.currentAgeYears) * 12);
    const targetMonth = (input.targetAgeYears - input.currentAgeYears) * 12;
    let balance = input.investableAssetsPaise;
    const state: { monthsToFI: number | null; depletionMonth: number | null } = {
        monthsToFI: balance >= targetCorpusAt(input, 0) ? 0 : null,
        depletionMonth: null,
    };
    let balanceAtTargetAge = balance;
    let balanceAtTargetAgeCaptured = false;
    let totalContributions = 0;
    let totalWithdrawals = 0;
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
        balance = Math.round(balance * (1 + monthlyReturnAt(month))) + contribution + eventNet;
        totalContributions += contribution; yearContrib += contribution; yearEvents += eventNet;
        if (!accumulating) {
            const withdrawal = Math.round(
                input.monthlyExpensesTodayPaise * Math.pow(1 + input.annualInflationRate, month / 12),
            );
            balance -= withdrawal; totalWithdrawals += withdrawal; yearWithdraw += withdrawal;
        }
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
        // age; report the ending balance rather than the opening one.
        balanceAtTargetAge = balance;
    }
    if (!Number.isSafeInteger(balance)) {throw new RangeError('Simulation result outside supported numeric range.');}
    return {
        netWorthPaise: input.investableAssetsPaise + input.illiquidAssetsPaise - input.liabilitiesPaise,
        investableAssetsPaise: input.investableAssetsPaise,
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
    readonly label: string;
    readonly expectedAnnualReturn: number;
    readonly annualInflationRate: number;
    readonly monthlyContributionPaise: number;
    readonly financialIndependenceAgeYears: number | null;
    readonly balanceAtTargetAgePaise: number;
    readonly depletionAgeYears: number | null;
}

/** One-at-a-time sensitivity around the caller's base assumptions. Deltas are caller-supplied. */
export function fireSensitivityTable(
    rawInput: FireSimulationInput,
    deltas: { returnDelta: number; inflationDelta: number; contributionDeltaRate: number },
): FireSensitivityRow[] {
    const input = validateFireSimulationInput(rawInput);
    for (const [name, value] of Object.entries(deltas)) {
        if (!Number.isFinite(value) || value < 0) {throw new RangeError(`${name} must be a non-negative decimal.`);}
    }
    const variants: Array<[string, Partial<FireSimulationInput>]> = [
        ['Base assumptions (yours)', {}],
        [`Return +${(deltas.returnDelta * 100).toFixed(1)}pp`, { expectedAnnualReturn: input.expectedAnnualReturn + deltas.returnDelta }],
        [`Inflation +${(deltas.inflationDelta * 100).toFixed(1)}pp`, { annualInflationRate: input.annualInflationRate + deltas.inflationDelta }],
        [`Contribution +${String(Math.round(deltas.contributionDeltaRate * 100))}%`, { monthlyContributionPaise: Math.round(input.monthlyContributionPaise * (1 + deltas.contributionDeltaRate)) }],
        [`Contribution -${String(Math.round(deltas.contributionDeltaRate * 100))}%`, { monthlyContributionPaise: Math.round(input.monthlyContributionPaise * (1 - deltas.contributionDeltaRate)) }],
    ];
    if (input.expectedAnnualReturn - deltas.returnDelta > -1) {
        variants.splice(2, 0, [`Return -${(deltas.returnDelta * 100).toFixed(1)}pp`,
            { expectedAnnualReturn: input.expectedAnnualReturn - deltas.returnDelta }]);
    }
    return variants.map(([label, patch]) => {
        const merged = { ...input, ...patch };
        const result = simulateFireLifecycle(merged);
        return {
            label,
            expectedAnnualReturn: merged.expectedAnnualReturn,
            annualInflationRate: merged.annualInflationRate,
            monthlyContributionPaise: merged.monthlyContributionPaise,
            financialIndependenceAgeYears: result.financialIndependenceAgeYears,
            balanceAtTargetAgePaise: result.balanceAtTargetAgePaise,
            depletionAgeYears: result.depletionAgeYears,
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
    /** Share of simulated paths not depleted before life expectancy. A simulation share, not a probability of real outcomes. */
    readonly survivedShare: number;
    readonly medianBalanceAtLifeExpectancyPaise: number;
    readonly tenthPercentileBalancePaise: number;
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
        const result = runLifecycle(input, () => Math.max(-0.99, monthlyMean + monthlyVol * normal()));
        finals.push(result.balanceAtLifeExpectancyPaise);
        // Survival requires both no depletion and a non-negative ending
        // balance; a negative balance must never count as survived even
        // if no depletion month was recorded.
        if (result.depletionAgeYears === null && result.balanceAtLifeExpectancyPaise >= 0) {survived += 1;}
    }
    finals.sort((a, b) => a - b);
    return {
        trials: options.trials,
        seed: options.seed,
        annualVolatility: options.annualVolatility,
        survivedShare: survived / options.trials,
        medianBalanceAtLifeExpectancyPaise: finals[Math.floor(finals.length / 2)] ?? 0,
        tenthPercentileBalancePaise: finals[Math.floor(finals.length * 0.1)] ?? 0,
        disclaimer: FIRE_SIMULATION_DISCLAIMER,
    };
}
