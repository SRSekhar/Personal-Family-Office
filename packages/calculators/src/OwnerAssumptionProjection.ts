/**
 * Owner-assumption what-if projection (WP30-07, owner ruling B).
 *
 * A generic deterministic projection reused for PPF and NPS
 * what-ifs. It is deliberately **not** a PPF/NPS statutory
 * calculator: no scheme rate, limit, maturity, withdrawal,
 * annuity, tier, or tax constant or field exists anywhere in this
 * module, and the result type carries none of those fields.
 *
 * Every parameter is owner-entered per run and none is defaulted:
 * opening balance (with basis and as-of echoed), contribution
 * amount and frequency, contribution timing, start date, horizon,
 * assumed annual rate, and compounding/crediting convention. A
 * missing parameter is a refusal naming the missing input; an
 * explicit owner-entered zero (contribution or rate) is a valid
 * scenario and is honoured. Every output carries the full
 * assumption set and the label
 * "owner assumption — not a statutory rate/rule", so a saved run
 * stores its inputs verbatim beside its result.
 *
 * Arithmetic (generic, stated so it can be hand-checked):
 *
 * - Time advances in steps of the shorter of the contribution
 *   interval and the crediting interval (monthly = 1, quarterly =
 *   3, annual = 12 months; a one-off contribution has no interval,
 *   so the crediting interval is the step).
 * - Contributions fall due every contribution interval: at the
 *   start of the due step (`period-start`, first contribution on
 *   the start date, none on the horizon end date) or at the end
 *   (`period-end`, first after one interval, last on the horizon
 *   end date when it falls due there). A one-off contribution
 *   falls on the start date (`period-start`) or the horizon end
 *   date (`period-end`).
 * - Interest is credited at the end of each crediting interval on
 *   the balance at that moment, at the assumed nominal annual rate
 *   pro-rated by interval months / 12, rounded to integer paise
 *   with the codebase convention (Math.round semantics: half up),
 *   computed on exact integer rationals so no float drift hides.
 * - Step dates are calendar dates anchored on the start day of
 *   month (31 Jan + 1 month = 28/29 Feb, + 2 months = 31 Mar),
 *   computed as plain YYYY-MM-DD dates with no timezone shift, so
 *   IST boundaries cannot move a contribution to another day.
 */

export const OWNER_ASSUMPTION_LABEL = 'owner assumption — not a statutory rate/rule';

export const MAX_OWNER_ASSUMPTION_HORIZON_MONTHS = 1200;
/** Input-validation bound only (1000% p.a.); not guidance or a scheme rule. */
export const MAX_OWNER_ASSUMPTION_RATE_BASIS_POINTS = 100_000;

export type OwnerAssumptionContributionFrequency = 'monthly' | 'quarterly' | 'annual' | 'one-off';
export type OwnerAssumptionCreditingConvention = 'monthly' | 'quarterly' | 'annual';
export type OwnerAssumptionContributionTiming = 'period-start' | 'period-end';
export type OwnerAssumptionOpeningBasis = 'verified' | 'manual-estimate' | 'owner-entered';

export interface OwnerAssumptionProjectionInput {
    readonly openingBalancePaise: number;
    readonly openingBalanceBasis: OwnerAssumptionOpeningBasis;
    /** Calendar date (YYYY-MM-DD) the opening balance is as of. */
    readonly openingBalanceAsOf: string;
    readonly contributionAmountPaise: number;
    readonly contributionFrequency: OwnerAssumptionContributionFrequency;
    readonly contributionTiming: OwnerAssumptionContributionTiming;
    /** Calendar date (YYYY-MM-DD) the projection starts. */
    readonly startDate: string;
    readonly horizonMonths: number;
    /** Owner-entered assumed annual rate, integer basis points. */
    readonly assumedAnnualRateBasisPoints: number;
    readonly creditingConvention: OwnerAssumptionCreditingConvention;
}

export interface OwnerAssumptionProjectionRow {
    readonly periodIndex: number;
    /** Calendar date (YYYY-MM-DD) this step ends. */
    readonly periodEndDate: string;
    readonly contributionPaise: number;
    readonly interestCreditedPaise: number;
    readonly closingBalancePaise: number;
}

export interface OwnerAssumptionProjectionResult {
    /** The exact owner-entered input, echoed verbatim for saving. */
    readonly assumptions: OwnerAssumptionProjectionInput;
    readonly assumptionLabel: typeof OWNER_ASSUMPTION_LABEL;
    readonly advisoryOnly: true;
    readonly endDate: string;
    readonly periods: readonly OwnerAssumptionProjectionRow[];
    readonly totalContributionsPaise: number;
    readonly totalInterestCreditedPaise: number;
    readonly finalValuePaise: number;
}

const INPUT_KEYS = new Set([
    'openingBalancePaise',
    'openingBalanceBasis',
    'openingBalanceAsOf',
    'contributionAmountPaise',
    'contributionFrequency',
    'contributionTiming',
    'startDate',
    'horizonMonths',
    'assumedAnnualRateBasisPoints',
    'creditingConvention',
]);

const FREQUENCY_MONTHS: Readonly<
    Record<Exclude<OwnerAssumptionContributionFrequency, 'one-off'>, number>
> = { monthly: 1, quarterly: 3, annual: 12 };
const CREDITING_MONTHS: Readonly<Record<OwnerAssumptionCreditingConvention, number>> = {
    monthly: 1,
    quarterly: 3,
    annual: 12,
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireCalendarDate(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(
            `cannot compute — missing ${label}; every assumption is owner-entered, none is defaulted.`,
        );
    }
    const text = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (match === null) {
        throw new RangeError(`${label} must be a calendar date in YYYY-MM-DD form.`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        throw new RangeError(`${label} "${text}" is not a real calendar date.`);
    }
    return text;
}

function requirePaise(value: unknown, label: string): number {
    if (value === undefined || value === null) {
        throw new RangeError(
            `cannot compute — missing ${label}; every assumption is owner-entered, none is defaulted. ` +
                'An explicit zero is honoured.',
        );
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative integer paise amount.`);
    }
    return value;
}

function requireChoice<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
    if (value === undefined || value === null || value === '') {
        throw new RangeError(
            `cannot compute — missing ${label}; no option is preselected or defaulted.`,
        );
    }
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
        throw new RangeError(`${label} must be one of: ${allowed.join(', ')}.`);
    }
    return value as T;
}

/** Validate untrusted what-if input fail-closed; returns a frozen copy. */
export function validateOwnerAssumptionProjectionInput(
    value: unknown,
): OwnerAssumptionProjectionInput {
    if (!isRecord(value)) {
        throw new RangeError('Owner-assumption projection input must be an object.');
    }
    for (const key of Object.keys(value)) {
        if (!INPUT_KEYS.has(key)) {
            throw new RangeError(
                `Owner-assumption projection input has unknown field "${key}"; ` +
                    'unknown fields are refused, never dropped.',
            );
        }
    }
    const horizonMonths = value['horizonMonths'];
    if (horizonMonths === undefined || horizonMonths === null) {
        throw new RangeError(
            'cannot compute — missing horizonMonths; every assumption is owner-entered, none is defaulted.',
        );
    }
    if (
        typeof horizonMonths !== 'number' ||
        !Number.isSafeInteger(horizonMonths) ||
        horizonMonths < 1 ||
        horizonMonths > MAX_OWNER_ASSUMPTION_HORIZON_MONTHS
    ) {
        throw new RangeError(
            `horizonMonths must be an integer from 1 to ${String(MAX_OWNER_ASSUMPTION_HORIZON_MONTHS)}.`,
        );
    }
    const rate = value['assumedAnnualRateBasisPoints'];
    if (rate === undefined || rate === null) {
        throw new RangeError(
            'cannot compute — missing assumedAnnualRateBasisPoints; ' +
                'no rate is prefilled or presented as a current statutory rate.',
        );
    }
    if (
        typeof rate !== 'number' ||
        !Number.isSafeInteger(rate) ||
        rate <= -10_000 ||
        rate > MAX_OWNER_ASSUMPTION_RATE_BASIS_POINTS
    ) {
        throw new RangeError(
            'assumedAnnualRateBasisPoints must be an integer greater than -10000 and at most ' +
                `${String(MAX_OWNER_ASSUMPTION_RATE_BASIS_POINTS)} (input-validation bound only).`,
        );
    }
    return Object.freeze({
        openingBalancePaise: requirePaise(value['openingBalancePaise'], 'openingBalancePaise'),
        openingBalanceBasis: requireChoice(
            value['openingBalanceBasis'],
            ['verified', 'manual-estimate', 'owner-entered'],
            'openingBalanceBasis',
        ),
        openingBalanceAsOf: requireCalendarDate(value['openingBalanceAsOf'], 'openingBalanceAsOf'),
        contributionAmountPaise: requirePaise(
            value['contributionAmountPaise'],
            'contributionAmountPaise',
        ),
        contributionFrequency: requireChoice(
            value['contributionFrequency'],
            ['monthly', 'quarterly', 'annual', 'one-off'],
            'contributionFrequency',
        ),
        contributionTiming: requireChoice(
            value['contributionTiming'],
            ['period-start', 'period-end'],
            'contributionTiming',
        ),
        startDate: requireCalendarDate(value['startDate'], 'startDate'),
        horizonMonths,
        assumedAnnualRateBasisPoints: rate,
        creditingConvention: requireChoice(
            value['creditingConvention'],
            ['monthly', 'quarterly', 'annual'],
            'creditingConvention',
        ),
    });
}

function addMonthsAnchored(startDate: string, months: number): string {
    const [yearText, monthText, dayText] = startDate.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const totalMonths = year * 12 + (month - 1) + months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const targetDay = Math.min(day, lastDay);
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${String(targetYear).padStart(4, '0')}-${pad(targetMonth)}-${pad(targetDay)}`;
}

/**
 * Interest for one crediting interval on exact integer rationals:
 * round-half-up (Math.round semantics) of
 * balance * rateBp * intervalMonths / (10000 * 12).
 */
function interestForInterval(
    balancePaise: number,
    rateBasisPoints: number,
    intervalMonths: number,
): number {
    const numerator = BigInt(balancePaise) * BigInt(rateBasisPoints) * BigInt(intervalMonths);
    const denominator = 120_000n;
    // floor((2n + d) / 2d) is round-half-up for either sign.
    const scaled = 2n * numerator + denominator;
    const divisor = 2n * denominator;
    let quotient = scaled / divisor;
    if (scaled % divisor !== 0n && scaled < 0n) {quotient -= 1n;}
    const interest = Number(quotient);
    if (!Number.isSafeInteger(interest)) {
        throw new RangeError('Projected interest exceeds the supported numeric range.');
    }
    return interest;
}

/**
 * Run the owner-assumption projection. The horizon must be a whole
 * number of steps (the shorter interval); a horizon that would cut
 * a contribution or crediting interval in half is refused with the
 * step size named, never silently truncated.
 */
export function projectOwnerAssumptionWhatIf(value: unknown): OwnerAssumptionProjectionResult {
    const input = validateOwnerAssumptionProjectionInput(value);
    const creditingMonths = CREDITING_MONTHS[input.creditingConvention];
    const contributionMonths =
        input.contributionFrequency === 'one-off'
            ? null
            : FREQUENCY_MONTHS[input.contributionFrequency];
    const stepMonths =
        contributionMonths === null
            ? creditingMonths
            : Math.min(contributionMonths, creditingMonths);
    if (input.horizonMonths % stepMonths !== 0) {
        throw new RangeError(
            `horizonMonths ${String(input.horizonMonths)} is not a whole number of ` +
                `${String(stepMonths)}-month steps for the chosen frequency/convention; ` +
                'the horizon is never silently truncated.',
        );
    }
    const stepCount = input.horizonMonths / stepMonths;
    const contributionDueAtStepStart = (stepIndex: number): boolean => {
        // Step indices are 1-based; step k starts at (k-1)*stepMonths.
        if (contributionMonths === null) {
            return input.contributionTiming === 'period-start' && stepIndex === 1;
        }
        if (input.contributionTiming !== 'period-start') {return false;}
        return ((stepIndex - 1) * stepMonths) % contributionMonths === 0;
    };
    const contributionDueAtStepEnd = (stepIndex: number): boolean => {
        if (contributionMonths === null) {
            return input.contributionTiming === 'period-end' && stepIndex === stepCount;
        }
        if (input.contributionTiming !== 'period-end') {return false;}
        return (stepIndex * stepMonths) % contributionMonths === 0;
    };

    let balance = input.openingBalancePaise;
    let totalContributionsPaise = 0;
    let totalInterestCreditedPaise = 0;
    const periods: OwnerAssumptionProjectionRow[] = [];
    for (let stepIndex = 1; stepIndex <= stepCount; stepIndex += 1) {
        let contributionPaise = 0;
        if (contributionDueAtStepStart(stepIndex)) {
            contributionPaise += input.contributionAmountPaise;
            balance += input.contributionAmountPaise;
        }
        let interestCreditedPaise = 0;
        if ((stepIndex * stepMonths) % creditingMonths === 0) {
            interestCreditedPaise = interestForInterval(
                balance,
                input.assumedAnnualRateBasisPoints,
                creditingMonths,
            );
            balance += interestCreditedPaise;
        }
        if (contributionDueAtStepEnd(stepIndex)) {
            contributionPaise += input.contributionAmountPaise;
            balance += input.contributionAmountPaise;
        }
        if (!Number.isSafeInteger(balance) || balance < 0) {
            throw new RangeError(
                'Projected balance exceeds the supported numeric range or falls below zero.',
            );
        }
        totalContributionsPaise += contributionPaise;
        totalInterestCreditedPaise += interestCreditedPaise;
        periods.push(
            Object.freeze({
                periodIndex: stepIndex,
                periodEndDate: addMonthsAnchored(input.startDate, stepIndex * stepMonths),
                contributionPaise,
                interestCreditedPaise,
                closingBalancePaise: balance,
            }),
        );
    }
    if (
        !Number.isSafeInteger(totalContributionsPaise) ||
        !Number.isSafeInteger(totalInterestCreditedPaise)
    ) {
        throw new RangeError('Projection totals exceed the supported numeric range.');
    }
    return Object.freeze({
        assumptions: input,
        assumptionLabel: OWNER_ASSUMPTION_LABEL,
        advisoryOnly: true as const,
        endDate: addMonthsAnchored(input.startDate, input.horizonMonths),
        periods: Object.freeze(periods),
        totalContributionsPaise,
        totalInterestCreditedPaise,
        finalValuePaise: balance,
    });
}
