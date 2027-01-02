/**
 * Scenario lab workspace (WP30-14, W3a UI slice).
 *
 * Form + renderer over the proposed stateless
 * `POST /api/v1/scenarios/compare` route (wiring spec §7), which wraps
 * `@pfo/calculators` `compareScenarioLabScenarios` — itself an
 * orchestration layer over the canonical `simulateFireLifecycle` /
 * `compareDebtVsInvesting` engines. This module computes no projection
 * figure itself, invents no return, inflation, contribution, label or
 * threshold, and persists nothing: scenarios are proposed state only
 * until a separate saved-scenarios slice.
 *
 * Contracts carried from the wiring spec (§1, §7):
 * - Every base assumption starts blank and is required. A blank field
 *   blocks the run with the missing inputs named; missing is never
 *   treated as zero, while an entered `0` is sent as an explicit zero
 *   and echoed back as zero. The shell slice may seed the base form
 *   from the owner's stored FIRE inputs; this module seeds nothing.
 * - Scenario names and labels are the owner's words. Words such as
 *   adverse/base/best appear only if the owner typed them; columns
 *   render in the order the owner arranged them, are never sorted by
 *   outcome, and carry no verdict, rank or recommendation. Deltas are
 *   shown as signed arithmetic with no sign-based colouring —
 *   explicitly including the loan column's
 *   invested-growth-minus-interest-saved figure, which is labelled
 *   arithmetic-only.
 * - A value that cannot be computed (financial independence not
 *   reached, a loan column measured against a lifecycle reference)
 *   renders as unknown with the reason, never as `0` or `₹0`. An
 *   exactly-zero delta between identical scenarios renders as `₹0`.
 * - The ending balance is always shown with the age the simulation
 *   actually reached beside the life-expectancy horizon, so a
 *   truncated or depleted run cannot be misread as a balance at life
 *   expectancy. Disclosures and the disclaimer render with the
 *   results, not behind a link.
 * - Money is entered in rupees and converted exactly to integer
 *   paise; sub-paise amounts are refused, never rounded. Percent
 *   fields are converted to decimals exactly once, here, except the
 *   loan interest rate, which the canonical calculator takes as a
 *   percent and which is therefore passed through unchanged and
 *   labelled as such.
 * - The comparison is all-or-nothing: one refused scenario refuses
 *   the whole request, and the UI says so before and after a refusal.
 *
 * Shell/serve discipline: this module touches no shell or server
 * file. The shell slice mounts it via a host element carrying
 * `data-scenario-lab-workspace` or `mountScenarioLabWorkspace`, and
 * the serialised server slice adds the compare route; until then the
 * pure builder/view-model functions below are the tested contract.
 * Styling is scoped under `.scenario-lab-workspace`, uses only
 * design-token variables, and keeps 320px containment (the results
 * table sits in a labelled horizontal scroll region) with a visible
 * focus ring.
 */

import { renderDesignTokenCss } from './design-tokens.js';
import {
    requiredAssumptionNumber,
    requiredAssumptionPaise,
    requiredAssumptionPercent,
} from './fire-simulator-input.js';

export const SCENARIO_LAB_ENDPOINT = '/api/v1/scenarios/compare';

/** Mirrors `MAX_SCENARIO_LAB_SCENARIOS` in `@pfo/calculators` (pinned by test). */
export const MAX_SCENARIO_LAB_SCENARIOS = 12;

/** Mirrors `MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO` in `@pfo/calculators` (pinned by test). */
export const MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO = 20;

/**
 * Change kinds the canonical scenario lab accepts, with the form
 * fields each one needs. `required: false` fields are omitted from
 * the request when left blank (the base value then applies and the
 * echoed effective input shows it); an entered `0` is sent as an
 * explicit zero. Field `unit` drives the exact conversion in
 * `buildScenarioLabRequest`: `rupees` to integer paise, `percent` to
 * a decimal, `percent-passthrough` unchanged (the loan calculator's
 * own convention), `integer`/`date` verbatim after validation.
 */
export const SCENARIO_LAB_CHANGE_KINDS = Object.freeze([
    Object.freeze({
        kind: 'unchanged',
        label: 'Unchanged (keep the base assumptions)',
        fields: Object.freeze([]),
    }),
    Object.freeze({
        kind: 'retirement-age',
        label: 'Retire / target financial independence at a different age',
        fields: Object.freeze([
            Object.freeze({
                name: 'targetAgeYears',
                label: 'Target age (years)',
                unit: 'integer',
                required: true,
            }),
        ]),
    }),
    Object.freeze({
        kind: 'contribution-change',
        label: 'Change the monthly contribution',
        fields: Object.freeze([
            Object.freeze({
                name: 'monthlyContributionRupees',
                label: 'Monthly contribution (₹)',
                unit: 'rupees',
                required: true,
            }),
            Object.freeze({
                name: 'annualContributionGrowthPercent',
                label: 'Annual contribution growth — your assumption (%); blank keeps the base rate, 0 means no growth',
                unit: 'percent',
                required: false,
            }),
        ]),
    }),
    Object.freeze({
        kind: 'income-interruption',
        label: 'Income interruption (fixed nominal monthly shortfall)',
        fields: Object.freeze([
            Object.freeze({
                name: 'startMonth',
                label: 'Starts in (whole months from the as-of date)',
                unit: 'integer',
                required: true,
            }),
            Object.freeze({
                name: 'durationMonths',
                label: 'Duration (months)',
                unit: 'integer',
                required: true,
            }),
            Object.freeze({
                name: 'monthlyShortfallRupees',
                label: 'Monthly shortfall (₹, fixed nominal — it does not grow)',
                unit: 'rupees',
                required: true,
            }),
        ]),
    }),
    Object.freeze({
        kind: 'major-expense',
        label: 'One-off major expense',
        fields: Object.freeze([
            Object.freeze({
                name: 'startMonth',
                label: 'Occurs in (whole months from the as-of date)',
                unit: 'integer',
                required: true,
            }),
            Object.freeze({
                name: 'amountRupees',
                label: 'Amount (₹)',
                unit: 'rupees',
                required: true,
            }),
        ]),
    }),
    Object.freeze({
        kind: 'assumption-change',
        label: 'Different return / inflation assumptions (your words, your numbers)',
        fields: Object.freeze([
            Object.freeze({
                name: 'expectedAnnualReturnPercent',
                label: 'Expected annual return — your assumption (%); blank keeps the base value',
                unit: 'percent',
                required: false,
            }),
            Object.freeze({
                name: 'annualInflationPercent',
                label: 'Annual inflation — your assumption (%); blank keeps the base value',
                unit: 'percent',
                required: false,
            }),
        ]),
    }),
    Object.freeze({
        kind: 'loan-prepayment-vs-invest',
        label: 'Extra monthly amount: prepay a loan versus invest it (stands alone)',
        fields: Object.freeze([
            Object.freeze({
                name: 'outstandingPrincipalRupees',
                label: 'Outstanding principal (₹)',
                unit: 'rupees',
                required: true,
            }),
            Object.freeze({
                name: 'annualInterestRatePercent',
                label: 'Loan interest rate (% per year, as stated by the lender)',
                unit: 'percent-passthrough',
                required: true,
            }),
            Object.freeze({
                name: 'currentMonthlyPaymentRupees',
                label: 'Current monthly payment (₹)',
                unit: 'rupees',
                required: true,
            }),
            Object.freeze({
                name: 'extraMonthlyRupees',
                label: 'Extra monthly amount (₹)',
                unit: 'rupees',
                required: true,
            }),
            Object.freeze({
                name: 'assumedAnnualReturnPercent',
                label: 'Assumed annual return if invested — your assumption (%)',
                unit: 'percent',
                required: true,
            }),
            Object.freeze({
                name: 'firstPaymentDate',
                label: 'First payment date (YYYY-MM-DD)',
                unit: 'date',
                required: true,
            }),
        ]),
    }),
]);

/** Base-assumption form fields; every one is required, none is prefilled. */
export const SCENARIO_LAB_BASE_FIELDS = Object.freeze([
    Object.freeze({ name: 'asOfDate', label: 'As-of date (YYYY-MM-DD)', unit: 'date' }),
    Object.freeze({ name: 'currentAgeYears', label: 'Current age (years)', unit: 'integer' }),
    Object.freeze({
        name: 'investableAssetsRupees',
        label: 'Investable assets (₹)',
        unit: 'rupees',
    }),
    Object.freeze({ name: 'illiquidAssetsRupees', label: 'Illiquid assets (₹)', unit: 'rupees' }),
    Object.freeze({ name: 'liabilitiesRupees', label: 'Liabilities (₹)', unit: 'rupees' }),
    Object.freeze({
        name: 'monthlyContributionRupees',
        label: 'Monthly contribution (₹)',
        unit: 'rupees',
    }),
    Object.freeze({
        name: 'annualContributionGrowthPercent',
        label: 'Annual contribution growth — your assumption (%)',
        unit: 'percent',
    }),
    Object.freeze({
        name: 'expectedAnnualReturnPercent',
        label: 'Expected annual return — your assumption (%)',
        unit: 'percent',
    }),
    Object.freeze({
        name: 'annualInflationPercent',
        label: 'Annual inflation — your assumption (%)',
        unit: 'percent',
    }),
    Object.freeze({
        name: 'monthlyExpensesTodayRupees',
        label: 'Monthly expenses today (₹)',
        unit: 'rupees',
    }),
    Object.freeze({
        name: 'withdrawalRatePercent',
        label: 'Withdrawal rate — your assumption (%)',
        unit: 'percent',
    }),
    Object.freeze({ name: 'targetAgeYears', label: 'Target FI age (years)', unit: 'integer' }),
    Object.freeze({
        name: 'lifeExpectancyAgeYears',
        label: 'Life expectancy age (years)',
        unit: 'integer',
    }),
]);

export const SCENARIO_LAB_COPY = Object.freeze({
    heading: 'Scenario lab',
    emptyState:
        'Define your own base assumptions and at least two scenarios to compare side by ' +
        'side. Nothing is prefilled by this workspace — no return, inflation or ' +
        'contribution is assumed for you — and nothing you enter here is saved. ' +
        'Scenario names and labels are your ' +
        'words; a column is only “adverse” or “best” if you named and set it that way.',
    missingNote:
        'Every base field is required: a blank field blocks the run and is named, never ' +
        'treated as zero. Enter 0 only when the value is actually zero; an entered zero ' +
        'is honoured and echoed as zero. In a change, a blank optional field keeps the ' +
        'base value and the echoed effective assumptions show which value was used.',
    allOrNothingNote:
        'The comparison is all-or-nothing: if any scenario is refused, no partial ' +
        'results are produced.',
    referenceNote:
        'Choose one lifecycle scenario as the reference; deltas are arithmetic ' +
        'differences against it (this scenario minus reference). Columns stay in the ' +
        'order you arrange them and are not ranked; no scenario is recommended.',
    unknownText: 'not reached / cannot compute — unknown, not zero',
    loanDeltaNote:
        'No delta against the reference is computed for a loan column: its basis and ' +
        'horizon differ from the lifecycle columns.',
    arithmeticOnlyNote:
        'Arithmetic difference only, between figures on different bases and horizons; ' +
        'its sign is not a verdict for either use of the money.',
});

const CHANGE_KIND_BY_ID = new Map(SCENARIO_LAB_CHANGE_KINDS.map((entry) => [entry.kind, entry]));

/** Change kinds that may appear at most once per scenario (mirrors the package). */
const SINGLETON_KINDS = new Set(['retirement-age', 'contribution-change', 'assumption-change']);

/** Request field each form field converts to, per change kind. */
const CHANGE_REQUEST_FIELDS = Object.freeze({
    'retirement-age': Object.freeze({ targetAgeYears: 'targetAgeYears' }),
    'contribution-change': Object.freeze({
        monthlyContributionRupees: 'monthlyContributionPaise',
        annualContributionGrowthPercent: 'annualContributionGrowthRate',
    }),
    'income-interruption': Object.freeze({
        startMonth: 'startMonth',
        durationMonths: 'durationMonths',
        monthlyShortfallRupees: 'monthlyShortfallPaise',
    }),
    'major-expense': Object.freeze({ startMonth: 'startMonth', amountRupees: 'amountPaise' }),
    'assumption-change': Object.freeze({
        expectedAnnualReturnPercent: 'expectedAnnualReturn',
        annualInflationPercent: 'annualInflationRate',
    }),
    'loan-prepayment-vs-invest': Object.freeze({
        outstandingPrincipalRupees: 'outstandingPrincipalPaise',
        annualInterestRatePercent: 'annualInterestRatePercent',
        currentMonthlyPaymentRupees: 'currentMonthlyPaymentPaise',
        extraMonthlyRupees: 'extraMonthlyPaise',
        assumedAnnualReturnPercent: 'assumedAnnualReturn',
        firstPaymentDate: 'firstPaymentDate',
    }),
});

function isBlank(value) {
    return value === undefined || value === null || String(value).trim() === '';
}

/** True only for a real calendar date in YYYY-MM-DD form (2027-02-31 is not). */
function isRealCalendarDate(text) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (match === null) {
        return false;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1) {
        return false;
    }
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysInMonth[month - 1];
}

function convertField(rawValue, field, problems, context) {
    const label = `${context}: ${field.label}`;
    try {
        switch (field.unit) {
            case 'rupees':
                return requiredAssumptionPaise(rawValue, label);
            case 'percent':
                return requiredAssumptionPercent(rawValue, label);
            case 'percent-passthrough':
                return requiredAssumptionNumber(rawValue, label);
            case 'integer': {
                const value = requiredAssumptionNumber(rawValue, label);
                if (!Number.isInteger(value)) {
                    throw new Error(`${label} must be a whole number.`);
                }
                return value;
            }
            case 'date': {
                const text = String(rawValue ?? '').trim();
                if (!isRealCalendarDate(text)) {
                    throw new Error(`${label} must be a real calendar date (YYYY-MM-DD).`);
                }
                return text;
            }
            default:
                throw new Error(`${label} has an unsupported unit.`);
        }
    } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
        return undefined;
    }
}

/**
 * Build the exact `compareScenarioLabScenarios` request from form
 * state (all values as entered text). Throws one Error naming every
 * missing or invalid input, so a blank assumption is reported, never
 * silently zero-filled. The returned object carries only the keys
 * the canonical package accepts.
 *
 * @param {{base?: Record<string, unknown>, referenceScenarioId?: unknown,
 *   scenarios?: Array<Record<string, unknown>>}} formState
 */
export function buildScenarioLabRequest(formState) {
    const problems = [];
    const baseForm = formState?.base ?? {};
    const base = {};
    const baseRequestFields = {
        asOfDate: 'asOfDate',
        currentAgeYears: 'currentAgeYears',
        investableAssetsRupees: 'investableAssetsPaise',
        illiquidAssetsRupees: 'illiquidAssetsPaise',
        liabilitiesRupees: 'liabilitiesPaise',
        monthlyContributionRupees: 'monthlyContributionPaise',
        annualContributionGrowthPercent: 'annualContributionGrowthRate',
        expectedAnnualReturnPercent: 'expectedAnnualReturn',
        annualInflationPercent: 'annualInflationRate',
        monthlyExpensesTodayRupees: 'monthlyExpensesTodayPaise',
        withdrawalRatePercent: 'withdrawalRate',
        targetAgeYears: 'targetAgeYears',
        lifeExpectancyAgeYears: 'lifeExpectancyAgeYears',
    };
    for (const field of SCENARIO_LAB_BASE_FIELDS) {
        if (isBlank(baseForm[field.name])) {
            problems.push(
                `Base assumptions: ${field.label} is required — enter an explicit value; ` +
                    'no default is assumed and blank is not treated as zero.',
            );
            continue;
        }
        const value = convertField(baseForm[field.name], field, problems, 'Base assumptions');
        if (value !== undefined) {
            base[baseRequestFields[field.name]] = value;
        }
    }

    const scenarioForms = Array.isArray(formState?.scenarios) ? formState.scenarios : [];
    if (scenarioForms.length < 2) {
        problems.push(
            'At least two scenarios are required for a side-by-side comparison ' +
                '(for example an unchanged reference and one changed scenario).',
        );
    }
    if (scenarioForms.length > MAX_SCENARIO_LAB_SCENARIOS) {
        problems.push(
            `At most ${MAX_SCENARIO_LAB_SCENARIOS} scenarios per comparison are supported.`,
        );
    }

    const seenIds = new Set();
    const scenarios = scenarioForms.map((scenarioForm, index) => {
        const context = `Scenario ${index + 1}`;
        const id = String(scenarioForm?.id ?? '').trim();
        const name = String(scenarioForm?.name ?? '').trim();
        if (id === '') {
            problems.push(`${context}: an id is required.`);
        } else if (seenIds.has(id)) {
            problems.push(`${context}: duplicate scenario id "${id}".`);
        }
        seenIds.add(id);
        if (name === '') {
            problems.push(`${context}: a name is required (your words).`);
        }
        const callerLabel = isBlank(scenarioForm?.callerLabel)
            ? undefined
            : String(scenarioForm.callerLabel).trim();

        const changeForms = Array.isArray(scenarioForm?.changes) ? scenarioForm.changes : [];
        if (changeForms.length === 0) {
            problems.push(
                `${context} (${name || id || 'unnamed'}): at least one change is required; ` +
                    'use “Unchanged” for a scenario that keeps the base assumptions.',
            );
        }
        if (changeForms.length > MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO) {
            problems.push(
                `${context}: at most ${MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO} changes per ` +
                    'scenario are supported.',
            );
        }
        const seenSingletons = new Set();
        const changes = changeForms.map((changeForm) => {
            const kind = String(changeForm?.kind ?? '');
            const definition = CHANGE_KIND_BY_ID.get(kind);
            if (definition === undefined) {
                problems.push(`${context}: unknown change kind "${kind}".`);
                return { kind };
            }
            if (
                (kind === 'unchanged' || kind === 'loan-prepayment-vs-invest') &&
                changeForms.length > 1
            ) {
                problems.push(
                    `${context}: “${definition.label}” must be the only change in its ` +
                        'scenario; combining it with lifecycle changes would require ' +
                        'modelling an interaction no canonical calculator provides.',
                );
            }
            if (SINGLETON_KINDS.has(kind)) {
                if (seenSingletons.has(kind)) {
                    problems.push(
                        `${context}: duplicate “${definition.label}” change; combine it ` +
                            'into one change so the effective assumption is unambiguous.',
                    );
                }
                seenSingletons.add(kind);
            }
            const change = { kind };
            let suppliedOptional = 0;
            for (const field of definition.fields) {
                const rawValue = changeForm?.[field.name];
                if (isBlank(rawValue)) {
                    if (field.required) {
                        problems.push(
                            `${context} (${definition.label}): ${field.label} is required — ` +
                                'enter an explicit value; blank is not treated as zero.',
                        );
                    }
                    continue;
                }
                suppliedOptional += 1;
                const value = convertField(rawValue, field, problems, context);
                if (value !== undefined) {
                    change[CHANGE_REQUEST_FIELDS[kind][field.name]] = value;
                }
            }
            if (kind === 'assumption-change' && suppliedOptional === 0) {
                problems.push(
                    `${context}: an assumption change must supply a return and/or an ` +
                        'inflation assumption; an empty change would silently keep the ' +
                        'base assumptions.',
                );
            }
            return change;
        });

        return {
            id,
            name,
            ...(callerLabel === undefined ? {} : { callerLabel }),
            changes,
        };
    });

    const referenceScenarioId = String(formState?.referenceScenarioId ?? '').trim();
    if (referenceScenarioId === '') {
        problems.push('Choose a reference scenario; deltas are measured against it.');
    } else {
        const reference = scenarios.find((scenario) => scenario.id === referenceScenarioId);
        if (reference === undefined) {
            problems.push(
                `The reference scenario "${referenceScenarioId}" does not match any scenario.`,
            );
        } else if (reference.changes[0]?.kind === 'loan-prepayment-vs-invest') {
            problems.push(
                'The reference scenario must be a lifecycle scenario; a ' +
                    'loan-prepayment-vs-invest column has a different basis and cannot ' +
                    'anchor lifecycle deltas.',
            );
        }
    }

    if (problems.length > 0) {
        throw new Error(problems.join('\n'));
    }
    return { base, referenceScenarioId, scenarios };
}

/** Exact rupee rendering of integer paise; paise shown when non-zero. */
export function formatScenarioLabPaise(paise) {
    if (typeof paise !== 'number' || !Number.isSafeInteger(paise)) {
        throw new Error('A paise amount must be a safe integer to render.');
    }
    const sign = paise < 0 ? '−' : '';
    const absolute = Math.abs(paise);
    const rupees = Math.floor(absolute / 100);
    const remainder = absolute % 100;
    const grouped = rupees.toLocaleString('en-IN');
    return remainder === 0
        ? `${sign}₹${grouped}`
        : `${sign}₹${grouped}.${String(remainder).padStart(2, '0')}`;
}

/** Signed delta rendering; exactly zero renders as ₹0, never blank. */
export function formatScenarioLabDeltaPaise(paise) {
    if (paise === 0) {
        return '₹0 (no difference)';
    }
    return paise > 0 ? `+${formatScenarioLabPaise(paise)}` : formatScenarioLabPaise(paise);
}

/**
 * Exact percent echo of a decimal assumption: the entered value, never
 * rounded to a display precision (8.123% stays 8.123%, 0.001% stays
 * 0.001%, neither becomes 8.12% / 0.00%). Binary floating-point noise
 * beyond 15 significant digits is trimmed so 0.08123 echoes as the
 * 8.123% that was entered, and exponent notation is expanded so the
 * echo is always a plain decimal.
 */
function formatPercent(decimal) {
    requireFiniteNumber(decimal, 'percent assumption');
    const percent = decimal * 100;
    if (percent === 0) {
        return '0%';
    }
    let text = percent.toPrecision(15);
    if (text.includes('e') || text.includes('E')) {
        const [mantissa, exponentText] = text.split(/[eE]/);
        const exponent = Number(exponentText);
        const sign = mantissa.startsWith('-') ? '-' : '';
        const digits = mantissa.replace('-', '').replace('.', '');
        const point = mantissa.replace('-', '').indexOf('.');
        const integerDigits = point === -1 ? digits.length : point;
        const newPoint = integerDigits + exponent;
        if (newPoint <= 0) {
            text = `${sign}0.${'0'.repeat(-newPoint)}${digits}`;
        } else if (newPoint >= digits.length) {
            text = `${sign}${digits}${'0'.repeat(newPoint - digits.length)}`;
        } else {
            text = `${sign}${digits.slice(0, newPoint)}.${digits.slice(newPoint)}`;
        }
    }
    if (text.includes('.')) {
        text = text.replace(/0+$/, '').replace(/\.$/, '');
    }
    return `${text}%`;
}

function formatAgeYears(ageYears) {
    return Number.isInteger(ageYears) ? String(ageYears) : ageYears.toFixed(1);
}

function malformed(what) {
    return new Error(`Scenario lab result is malformed: ${what}.`);
}

function requireRecord(value, what) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw malformed(`${what} must be an object`);
    }
    return value;
}

function requireFiniteNumber(value, what) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw malformed(`${what} must be a number`);
    }
    return value;
}

function requireInteger(value, what) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw malformed(`${what} must be a whole number`);
    }
    return value;
}

function requireNonNegativeInteger(value, what) {
    const integer = requireInteger(value, what);
    if (integer < 0) {
        throw malformed(`${what} must not be negative`);
    }
    return integer;
}

/** Integer paise, never null: a missing figure is refused, not rendered. */
function requirePaise(value, what) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw malformed(`${what} must be integer paise`);
    }
    return value;
}

function requireNonEmptyString(value, what) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw malformed(`${what} must be a non-empty string`);
    }
    return value;
}

function requireStringArray(value, what, { nonEmpty = false } = {}) {
    if (!Array.isArray(value) || (nonEmpty && value.length === 0)) {
        throw malformed(
            nonEmpty ? `${what} must be a non-empty array` : `${what} must be an array`,
        );
    }
    for (const entry of value) {
        requireNonEmptyString(entry, `${what} entry`);
    }
    return value;
}

function requireDateString(value, what) {
    if (typeof value !== 'string' || !isRealCalendarDate(value)) {
        throw malformed(`${what} must be a real calendar date (YYYY-MM-DD)`);
    }
    return value;
}

function effectiveInputLines(input) {
    requireRecord(input, 'effective assumptions');
    const lines = [
        `As of ${requireDateString(input.asOfDate, 'asOfDate')}; age ${formatAgeYears(requireFiniteNumber(input.currentAgeYears, 'currentAgeYears'))} ` +
            `→ target ${formatAgeYears(requireFiniteNumber(input.targetAgeYears, 'targetAgeYears'))} ` +
            `→ life expectancy ${formatAgeYears(requireFiniteNumber(input.lifeExpectancyAgeYears, 'lifeExpectancyAgeYears'))}`,
        `Investable ${formatScenarioLabPaise(requirePaise(input.investableAssetsPaise, 'investableAssetsPaise'))} · ` +
            `illiquid ${formatScenarioLabPaise(requirePaise(input.illiquidAssetsPaise, 'illiquidAssetsPaise'))} · ` +
            `liabilities ${formatScenarioLabPaise(requirePaise(input.liabilitiesPaise, 'liabilitiesPaise'))}`,
        `Contribution ${formatScenarioLabPaise(requirePaise(input.monthlyContributionPaise, 'monthlyContributionPaise'))}/month ` +
            `growing ${formatPercent(requireFiniteNumber(input.annualContributionGrowthRate, 'annualContributionGrowthRate'))}/yr`,
        `Return ${formatPercent(requireFiniteNumber(input.expectedAnnualReturn, 'expectedAnnualReturn'))} · ` +
            `inflation ${formatPercent(requireFiniteNumber(input.annualInflationRate, 'annualInflationRate'))} · ` +
            `expenses today ${formatScenarioLabPaise(requirePaise(input.monthlyExpensesTodayPaise, 'monthlyExpensesTodayPaise'))}/month · ` +
            `withdrawal rate ${formatPercent(requireFiniteNumber(input.withdrawalRate, 'withdrawalRate'))} ` +
            '(all caller-supplied assumptions)',
    ];
    const events = input.events === undefined ? [] : input.events;
    if (!Array.isArray(events)) {
        throw malformed('effectiveInput.events must be an array');
    }
    if (events.length > 0) {
        lines.push(
            `Events in the effective input: ${events
                .map((event) => {
                    requireRecord(event, 'effectiveInput event');
                    const label = requireNonEmptyString(event.label, 'event label');
                    const startMonth = requireNonNegativeInteger(
                        event.startMonth,
                        'event startMonth',
                    );
                    return `${label} from month ${startMonth}`;
                })
                .join('; ')}`,
        );
    }
    return lines;
}

function callerLabelText(column) {
    if (column.callerLabel === null) {
        return 'no caller label';
    }
    return `caller label: ${requireNonEmptyString(column.callerLabel, 'callerLabel')}`;
}

function fireColumnViewModel(column, referenceScenarioId) {
    const summary = requireRecord(column.summary, `column ${column.id} summary`);
    const delta = requireRecord(column.deltaVsReference, `column ${column.id} deltaVsReference`);
    requireRecord(summary.cashflow, `column ${column.id} summary.cashflow`);
    const targetAgeYears = requireFiniteNumber(summary.targetAgeYears, 'targetAgeYears');
    if (typeof summary.reachedByTargetAge !== 'boolean') {
        throw malformed('reachedByTargetAge must be a boolean');
    }
    const fiAge = summary.financialIndependenceAgeYears;
    const fiDate = summary.financialIndependenceDate;
    if ((fiAge === null) !== (fiDate === null)) {
        throw malformed(
            'financialIndependenceAgeYears and financialIndependenceDate must both be ' +
                'null (unknown) or both be present',
        );
    }
    if (fiAge !== null) {
        requireFiniteNumber(fiAge, 'financialIndependenceAgeYears');
        requireDateString(fiDate, 'financialIndependenceDate');
    }
    if (summary.depletionAgeYears !== null) {
        requireFiniteNumber(summary.depletionAgeYears, 'depletionAgeYears');
    }
    const rows = [
        {
            label: 'Financial independence (simulated)',
            value:
                fiAge === null || fiDate === null
                    ? SCENARIO_LAB_COPY.unknownText
                    : `age ${formatAgeYears(requireFiniteNumber(fiAge, 'financialIndependenceAgeYears'))} on ${fiDate}` +
                      ` (${summary.reachedByTargetAge ? 'by' : 'after'} target age ${formatAgeYears(targetAgeYears)}; not a forecast)`,
        },
        {
            label: "Corpus at this scenario's own target age",
            value:
                `(age ${formatAgeYears(targetAgeYears)}) ` +
                formatScenarioLabPaise(
                    requirePaise(summary.balanceAtTargetAgePaise, 'balanceAtTargetAgePaise'),
                ),
        },
        {
            label: "Target corpus at this scenario's own target age",
            value:
                `(age ${formatAgeYears(targetAgeYears)}) ` +
                formatScenarioLabPaise(
                    requirePaise(
                        summary.targetCorpusAtTargetAgePaise,
                        'targetCorpusAtTargetAgePaise',
                    ),
                ),
        },
        {
            label: 'Surplus / shortfall at target age (corpus − target corpus)',
            value: formatScenarioLabDeltaPaise(
                requirePaise(
                    summary.surplusOrShortfallAtTargetAgePaise,
                    'surplusOrShortfallAtTargetAgePaise',
                ),
            ),
        },
        {
            label: 'Ending corpus (with the age actually simulated to)',
            value:
                formatScenarioLabPaise(
                    requirePaise(
                        summary.balanceAtLifeExpectancyPaise,
                        'balanceAtLifeExpectancyPaise',
                    ),
                ) +
                ` (simulated to age ${formatAgeYears(requireFiniteNumber(summary.simulatedToAgeYears, 'simulatedToAgeYears'))}; ` +
                `life-expectancy horizon age ${formatAgeYears(requireFiniteNumber(summary.lifeExpectancyAgeYears, 'lifeExpectancyAgeYears'))})`,
        },
        {
            label: 'Depletion age (simulated)',
            value:
                summary.depletionAgeYears === null
                    ? `not depleted by simulated age ${formatAgeYears(requireFiniteNumber(summary.simulatedToAgeYears, 'simulatedToAgeYears'))}`
                    : `age ${formatAgeYears(requireFiniteNumber(summary.depletionAgeYears, 'depletionAgeYears'))}`,
        },
        {
            label: 'Total contributions (gross, simulated months)',
            value: formatScenarioLabPaise(
                requirePaise(summary.cashflow.totalContributionsPaise, 'totalContributionsPaise'),
            ),
        },
        {
            label: 'Total withdrawals (simulated months)',
            value: formatScenarioLabPaise(
                requirePaise(summary.cashflow.totalWithdrawalsPaise, 'totalWithdrawalsPaise'),
            ),
        },
        {
            label: 'Events net (expenses, interruptions and other events actually reached)',
            value: formatScenarioLabDeltaPaise(
                requirePaise(summary.cashflow.totalEventNetPaise, 'totalEventNetPaise'),
            ),
        },
        {
            label: 'Net cashflow (contributions − withdrawals + events net)',
            value: formatScenarioLabDeltaPaise(
                requirePaise(summary.cashflow.netCashflowPaise, 'netCashflowPaise'),
            ),
        },
    ];
    // Paise deltas are always computable in the canonical result; a
    // null here is malformed, not unknown. Only the FI months/age
    // deltas below may be null (unknown, never zero).
    const deltaPaiseRow = (label, value) => ({
        label,
        value: formatScenarioLabDeltaPaise(requirePaise(value, label)),
    });
    if (delta.monthsToFinancialIndependence !== null) {
        requireInteger(delta.monthsToFinancialIndependence, 'monthsToFinancialIndependence delta');
    }
    if (delta.financialIndependenceAgeYears !== null) {
        requireFiniteNumber(
            delta.financialIndependenceAgeYears,
            'financialIndependenceAgeYears delta',
        );
    }
    const deltaRows = [
        deltaPaiseRow('Corpus at target age vs reference', delta.balanceAtTargetAgePaise),
        deltaPaiseRow(
            'Target corpus at target age vs reference',
            delta.targetCorpusAtTargetAgePaise,
        ),
        deltaPaiseRow('Ending corpus vs reference', delta.balanceAtLifeExpectancyPaise),
        {
            label: 'Months to financial independence vs reference',
            value:
                delta.monthsToFinancialIndependence === null
                    ? SCENARIO_LAB_COPY.unknownText
                    : delta.monthsToFinancialIndependence === 0
                      ? '0 months (no difference)'
                      : `${delta.monthsToFinancialIndependence > 0 ? '+' : '−'}${Math.abs(delta.monthsToFinancialIndependence)} months`,
        },
        {
            label: 'Financial independence age vs reference',
            value:
                delta.financialIndependenceAgeYears === null
                    ? SCENARIO_LAB_COPY.unknownText
                    : delta.financialIndependenceAgeYears === 0
                      ? '0 years (no difference)'
                      : `${delta.financialIndependenceAgeYears > 0 ? '+' : '−'}${Math.abs(delta.financialIndependenceAgeYears).toFixed(1)} years`,
        },
        deltaPaiseRow('Total contributions vs reference', delta.totalContributionsPaise),
        deltaPaiseRow('Total withdrawals vs reference', delta.totalWithdrawalsPaise),
        deltaPaiseRow('Net cashflow vs reference', delta.netCashflowPaise),
    ];
    return {
        id: column.id,
        name: column.name,
        callerLabelText: callerLabelText(column),
        kind: 'fire-lifecycle',
        isReference: column.id === referenceScenarioId,
        assumptionLines: effectiveInputLines(column.effectiveInput),
        rows,
        deltaRows,
        deltaUnavailableReason: null,
        warnings: [...requireStringArray(column.warnings, `column ${column.id} warnings`)],
    };
}

function loanColumnViewModel(column, referenceScenarioId) {
    const assumptions = requireRecord(column.assumptions, `column ${column.id} assumptions`);
    const comparison = requireRecord(column.comparison, `column ${column.id} comparison`);
    if (assumptions.kind !== 'loan-prepayment-vs-invest') {
        throw malformed(`column ${column.id} assumptions.kind must be "loan-prepayment-vs-invest"`);
    }
    if (column.deltaVsReference !== null) {
        throw malformed(`column ${column.id} deltaVsReference must be null for a loan column`);
    }
    const deltaUnavailableReason = requireNonEmptyString(
        column.deltaUnavailableReason,
        'deltaUnavailableReason',
    );
    const firstPaymentDate = requireDateString(assumptions.firstPaymentDate, 'firstPaymentDate');
    const baselinePayments = requireNonNegativeInteger(
        comparison.baselinePayments,
        'baselinePayments',
    );
    const withExtraPayments = requireNonNegativeInteger(
        comparison.withExtraPayments,
        'withExtraPayments',
    );
    const monthsSaved = requireInteger(comparison.monthsSaved, 'monthsSaved');
    const investmentHorizonMonths = requireNonNegativeInteger(
        comparison.investmentHorizonMonths,
        'investmentHorizonMonths',
    );
    const baselineTotalInterestPaise = requirePaise(
        comparison.baselineTotalInterestPaise,
        'baselineTotalInterestPaise',
    );
    const withExtraTotalInterestPaise = requirePaise(
        comparison.withExtraTotalInterestPaise,
        'withExtraTotalInterestPaise',
    );
    const interestSavedPaise = requirePaise(comparison.interestSavedPaise, 'interestSavedPaise');
    const investedContributionsPaise = requirePaise(
        comparison.investedContributionsPaise,
        'investedContributionsPaise',
    );
    const investedGrowthPaise = requirePaise(comparison.investedGrowthPaise, 'investedGrowthPaise');
    const investedValuePaise = requirePaise(comparison.investedValuePaise, 'investedValuePaise');
    const investedGrowthMinusInterestSavedPaise = requirePaise(
        column.investedGrowthMinusInterestSavedPaise,
        'investedGrowthMinusInterestSavedPaise',
    );
    const extraMonthlyPaise = requirePaise(assumptions.extraMonthlyPaise, 'extraMonthlyPaise');
    // Cross-check the canonical arithmetic; an inconsistent figure is
    // refused rather than rendered as if it were computed.
    const inconsistent = (what) => {
        throw malformed(`column ${column.id} ${what} is inconsistent with the loan figures`);
    };
    if (monthsSaved !== baselinePayments - withExtraPayments) {
        inconsistent('monthsSaved');
    }
    if (investmentHorizonMonths !== baselinePayments) {
        inconsistent('investmentHorizonMonths');
    }
    if (interestSavedPaise !== baselineTotalInterestPaise - withExtraTotalInterestPaise) {
        inconsistent('interestSavedPaise');
    }
    if (investedContributionsPaise !== extraMonthlyPaise * investmentHorizonMonths) {
        inconsistent('investedContributionsPaise');
    }
    if (investedGrowthPaise !== investedValuePaise - investedContributionsPaise) {
        inconsistent('investedGrowthPaise');
    }
    if (investedGrowthMinusInterestSavedPaise !== investedGrowthPaise - interestSavedPaise) {
        inconsistent('investedGrowthMinusInterestSavedPaise');
    }
    const paise = (value, what) => formatScenarioLabPaise(requirePaise(value, what));
    return {
        id: column.id,
        name: column.name,
        callerLabelText: callerLabelText(column),
        kind: 'loan-prepayment-vs-invest',
        isReference: column.id === referenceScenarioId,
        assumptionLines: [
            `Outstanding principal ${paise(assumptions.outstandingPrincipalPaise, 'outstandingPrincipalPaise')} · ` +
                `interest rate ${requireFiniteNumber(assumptions.annualInterestRatePercent, 'annualInterestRatePercent')}%/yr · ` +
                `current payment ${paise(assumptions.currentMonthlyPaymentPaise, 'currentMonthlyPaymentPaise')}/month`,
            `Extra amount ${formatScenarioLabPaise(extraMonthlyPaise)}/month · ` +
                `assumed return if invested ${formatPercent(requireFiniteNumber(assumptions.assumedAnnualReturn, 'assumedAnnualReturn'))} ` +
                `(caller-supplied) · first payment ${firstPaymentDate}`,
        ],
        rows: [
            {
                label: 'Baseline payoff (payments / total interest)',
                value: `${baselinePayments} payments · ${formatScenarioLabPaise(baselineTotalInterestPaise)}`,
            },
            {
                label: 'With the extra amount prepaid (payments / total interest)',
                value: `${withExtraPayments} payments · ${formatScenarioLabPaise(withExtraTotalInterestPaise)}`,
            },
            {
                label: 'Interest saved by prepaying (excludes penalties and tax)',
                value: formatScenarioLabPaise(interestSavedPaise),
            },
            {
                label: 'Months saved by prepaying',
                value: `${monthsSaved} months`,
            },
            {
                label:
                    `Invested instead over the baseline horizon (${investmentHorizonMonths} months): ` +
                    'contributions / growth / value (hypothetical, at the assumed return)',
                value:
                    `${formatScenarioLabPaise(investedContributionsPaise)} / ` +
                    `${formatScenarioLabPaise(investedGrowthPaise)} / ` +
                    `${formatScenarioLabPaise(investedValuePaise)}`,
            },
            {
                label: `Invested growth − interest saved (${SCENARIO_LAB_COPY.arithmeticOnlyNote})`,
                value: formatScenarioLabDeltaPaise(investedGrowthMinusInterestSavedPaise),
            },
        ],
        deltaRows: null,
        deltaUnavailableReason,
        warnings: [...requireStringArray(column.warnings, `column ${column.id} warnings`)],
    };
}

/**
 * Validate a compare result (package result, or the proposed route's
 * response carrying it plus `advisoryOnly: true`) and shape it for
 * rendering. Columns keep caller order; nothing is sorted, ranked or
 * coloured by sign, and no verdict field is produced. A malformed
 * result is refused rather than partially rendered.
 */
export function scenarioLabViewModel(result) {
    requireRecord(result, 'result');
    if ('advisoryOnly' in result && result.advisoryOnly !== true) {
        throw malformed('advisoryOnly must be true');
    }
    for (const forbidden of ['rank', 'ranking', 'recommended', 'recommendation', 'verdict']) {
        if (forbidden in result) {
            throw malformed(`a "${forbidden}" field must never be present`);
        }
    }
    if (
        !Array.isArray(result.columns) ||
        result.columns.length < 2 ||
        result.columns.length > MAX_SCENARIO_LAB_SCENARIOS
    ) {
        throw malformed(`between two and ${MAX_SCENARIO_LAB_SCENARIOS} columns are required`);
    }
    const disclaimer = requireNonEmptyString(result.disclaimer, 'disclaimer');
    const disclosures = requireStringArray(result.disclosures, 'disclosures', {
        nonEmpty: true,
    });
    const referenceScenarioId = requireNonEmptyString(
        result.referenceScenarioId,
        'referenceScenarioId',
    );
    const seenIds = new Set();
    const columns = result.columns.map((column) => {
        requireRecord(column, 'column');
        for (const forbidden of ['rank', 'ranking', 'recommended', 'recommendation', 'verdict']) {
            if (forbidden in column) {
                throw malformed(
                    `column ${String(column.id)} carries a "${forbidden}" field, ` +
                        'which must never be present',
                );
            }
        }
        requireNonEmptyString(column.id, 'column id');
        requireNonEmptyString(column.name, `column ${column.id} name`);
        if (seenIds.has(column.id)) {
            throw malformed(`duplicate column id "${column.id}"`);
        }
        seenIds.add(column.id);
        if (column.kind === 'fire-lifecycle') {
            return fireColumnViewModel(column, referenceScenarioId);
        }
        if (column.kind === 'loan-prepayment-vs-invest') {
            return loanColumnViewModel(column, referenceScenarioId);
        }
        throw malformed(`unknown column kind "${String(column.kind)}"`);
    });
    const reference = columns.find((column) => column.isReference);
    if (reference === undefined) {
        throw malformed('the reference column is missing');
    }
    if (reference.kind !== 'fire-lifecycle') {
        throw malformed(
            'the reference column must be a lifecycle column; a loan column ' +
                'cannot anchor lifecycle deltas',
        );
    }
    return {
        referenceScenarioId,
        advisoryOnly: true,
        disclaimer,
        disclosures: [...disclosures],
        baseAssumptionLines: effectiveInputLines(result.baseAssumptions),
        columns,
    };
}

/**
 * POST a built request to the compare route. `fetchImpl` is injected
 * for tests; in the browser it defaults to `fetch`. A refusal is
 * all-or-nothing and surfaces the server's reason verbatim.
 */
export async function submitScenarioLabComparison(request, fetchImpl) {
    const doFetch = fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') {
        throw new Error('No fetch implementation is available to run the comparison.');
    }
    const response = await doFetch(SCENARIO_LAB_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
    });
    let payload;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) {
        const reason =
            payload !== null && typeof payload === 'object' && typeof payload.error === 'string'
                ? payload.error
                : `the server refused the comparison (HTTP ${String(response.status)})`;
        throw new Error(
            `${reason}\n${SCENARIO_LAB_COPY.allOrNothingNote} No partial results were produced.`,
        );
    }
    return scenarioLabViewModel(payload);
}

const SCENARIO_LAB_CSS = `
.scenario-lab-workspace { color: var(--pfo-color-ink); font-family: var(--pfo-font-family); max-width: 100%; box-sizing: border-box; }
.scenario-lab-workspace *, .scenario-lab-workspace *::before, .scenario-lab-workspace *::after { box-sizing: border-box; }
.scenario-lab-workspace fieldset { border: 1px solid var(--pfo-color-line); border-radius: var(--pfo-radius-medium); margin: 0 0 16px; padding: 12px; min-width: 0; }
.scenario-lab-workspace legend { font-weight: 700; padding: 0 4px; }
.scenario-lab-workspace label { display: block; margin: 0 0 10px; color: var(--pfo-color-ink-soft); overflow-wrap: anywhere; }
.scenario-lab-workspace input, .scenario-lab-workspace select { display: block; width: 100%; max-width: 100%; margin-top: 4px; padding: 8px; min-height: 40px; border: 1px solid var(--pfo-color-line-strong); border-radius: var(--pfo-radius-small); background: var(--pfo-color-panel); color: var(--pfo-color-ink); }
.scenario-lab-workspace input[type="radio"] { display: inline-block; width: auto; min-height: 0; margin: 0 6px 0 0; }
.scenario-lab-workspace button { min-height: 40px; padding: 8px 14px; margin: 0 8px 8px 0; border: 1px solid var(--pfo-color-line-strong); border-radius: var(--pfo-radius-small); background: var(--pfo-color-panel); color: var(--pfo-color-ink); cursor: pointer; }
.scenario-lab-workspace button:disabled { opacity: 0.55; cursor: not-allowed; }
.scenario-lab-workspace button.scenario-lab-run { background: var(--pfo-color-accent); border-color: var(--pfo-color-accent-dark); color: var(--pfo-color-on-accent); font-weight: 700; }
.scenario-lab-workspace :focus-visible { outline: 3px solid var(--pfo-color-focus-ring); outline-offset: 2px; }
.scenario-lab-workspace .scenario-lab-note { color: var(--pfo-color-muted); overflow-wrap: anywhere; }
.scenario-lab-workspace .scenario-lab-error { border: 1px solid var(--pfo-color-danger); background: var(--pfo-color-danger-soft); color: var(--pfo-color-ink); border-radius: var(--pfo-radius-small); padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.scenario-lab-workspace .scenario-lab-table-scroll { overflow-x: auto; max-width: 100%; border: 1px solid var(--pfo-color-line); border-radius: var(--pfo-radius-medium); }
.scenario-lab-workspace table { border-collapse: collapse; min-width: 100%; }
.scenario-lab-workspace th, .scenario-lab-workspace td { border-bottom: 1px solid var(--pfo-color-line); padding: 8px 10px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.scenario-lab-workspace thead th { background: var(--pfo-color-panel-soft); }
.scenario-lab-workspace .scenario-lab-panel { border: 1px solid var(--pfo-color-line); border-radius: var(--pfo-radius-medium); padding: 12px; margin: 0 0 16px; background: var(--pfo-color-panel); }
`;

/** Scoped stylesheet: design tokens plus workspace rules; no hard-coded colours. */
export function scenarioLabWorkspaceCss() {
    return renderDesignTokenCss('.scenario-lab-workspace') + SCENARIO_LAB_CSS;
}

function element(doc, tag, text) {
    const node = doc.createElement(tag);
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

function labelledInput(doc, labelText, value, inputType = 'text') {
    const label = element(doc, 'label', labelText);
    const input = doc.createElement('input');
    input.type = inputType;
    input.value = value ?? '';
    if (inputType === 'number') {
        input.step = 'any';
    }
    label.append(input);
    return { label, input };
}

function blankScenario(idNumber, kind = 'assumption-change') {
    return {
        id: `scenario-${idNumber}`,
        name: '',
        callerLabel: '',
        changes: [{ kind }],
    };
}

/**
 * Mount the scenario lab form + results into `root`. Options:
 * `fetchImpl` (defaults to `fetch`), `initialBase` (owner-supplied
 * base field text, e.g. seeded by the shell from stored FIRE inputs;
 * absent fields stay blank — this module invents no seed values).
 * Returns a handle with `readFormState` for the shell/tests.
 */
export function mountScenarioLabWorkspace(root, options = {}) {
    const doc = root.ownerDocument ?? globalThis.document;
    root.classList.add('scenario-lab-workspace');
    root.replaceChildren();

    // No injected style element: the shell CSP (style-src 'self',
    // no unsafe-inline) blocks it, so the scoped rules are carried
    // by the shell stylesheet, pinned by test. Recorded mount
    // defect, fixed in WP30-05B-5.
    root.append(element(doc, 'h2', SCENARIO_LAB_COPY.heading));
    const emptyNote = element(doc, 'p', SCENARIO_LAB_COPY.emptyState);
    emptyNote.className = 'scenario-lab-note';
    root.append(emptyNote);
    const missingNote = element(doc, 'p', SCENARIO_LAB_COPY.missingNote);
    missingNote.className = 'scenario-lab-note';
    root.append(missingNote);
    const referenceNote = element(doc, 'p', SCENARIO_LAB_COPY.referenceNote);
    referenceNote.className = 'scenario-lab-note';
    root.append(referenceNote);
    const allOrNothingNote = element(doc, 'p', SCENARIO_LAB_COPY.allOrNothingNote);
    allOrNothingNote.className = 'scenario-lab-note';
    root.append(allOrNothingNote);

    const state = {
        base: { ...(options.initialBase ?? {}) },
        referenceScenarioId: 'scenario-1',
        scenarios: [blankScenario(1, 'unchanged'), blankScenario(2)],
        // Monotonic id source: ids are never reused within a mount, so
        // remove-then-add can never duplicate a surviving scenario id
        // (ids are not editable in the UI).
        nextScenarioIdNumber: 3,
    };

    const baseFieldset = element(doc, 'fieldset');
    baseFieldset.append(element(doc, 'legend', 'Base assumptions (all required)'));
    const baseInputs = new Map();
    for (const field of SCENARIO_LAB_BASE_FIELDS) {
        const { label, input } = labelledInput(
            doc,
            field.label,
            state.base[field.name] ?? '',
            field.unit === 'date' ? 'date' : 'number',
        );
        input.dataset.baseField = field.name;
        baseInputs.set(field.name, input);
        baseFieldset.append(label);
    }
    root.append(baseFieldset);

    const scenariosHost = element(doc, 'div');
    root.append(scenariosHost);

    const addScenarioButton = element(doc, 'button', 'Add scenario');
    addScenarioButton.type = 'button';
    root.append(addScenarioButton);

    const runButton = element(doc, 'button', 'Compare scenarios');
    runButton.type = 'button';
    runButton.className = 'scenario-lab-run';
    root.append(runButton);

    const errorBox = element(doc, 'p');
    errorBox.className = 'scenario-lab-error';
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;
    root.append(errorBox);

    const results = element(doc, 'section');
    results.setAttribute('aria-live', 'polite');
    results.hidden = true;
    root.append(results);

    function readFormState() {
        const base = {};
        for (const [name, input] of baseInputs) {
            base[name] = input.value;
        }
        return {
            base,
            referenceScenarioId: state.referenceScenarioId,
            scenarios: state.scenarios.map((scenario) => ({
                id: scenario.id,
                name: scenario.name,
                callerLabel: scenario.callerLabel,
                changes: scenario.changes.map((change) => ({ ...change })),
            })),
        };
    }

    function syncFromDom() {
        const formState = readFormState();
        state.base = formState.base;
        // Scenario text inputs write through to state on input events,
        // so only the base form needs reading back here.
    }

    function renderScenarios() {
        scenariosHost.replaceChildren();
        state.scenarios.forEach((scenario, scenarioIndex) => {
            const fieldset = element(doc, 'fieldset');
            fieldset.append(
                element(doc, 'legend', `Scenario ${scenarioIndex + 1} (your name, your order)`),
            );

            const nameField = labelledInput(doc, 'Scenario name (your words)', scenario.name);
            nameField.input.addEventListener('input', () => {
                scenario.name = nameField.input.value;
            });
            fieldset.append(nameField.label);

            const labelField = labelledInput(
                doc,
                'Caller label (optional, your words — echoed verbatim, never checked against the outcome)',
                scenario.callerLabel,
            );
            labelField.input.addEventListener('input', () => {
                scenario.callerLabel = labelField.input.value;
            });
            fieldset.append(labelField.label);

            const referenceLabel = element(doc, 'label');
            const referenceRadio = doc.createElement('input');
            referenceRadio.type = 'radio';
            referenceRadio.name = 'scenario-lab-reference';
            referenceRadio.checked = state.referenceScenarioId === scenario.id;
            referenceRadio.addEventListener('change', () => {
                state.referenceScenarioId = scenario.id;
            });
            referenceLabel.append(
                referenceRadio,
                doc.createTextNode('Reference scenario (deltas are measured against this one)'),
            );
            fieldset.append(referenceLabel);

            scenario.changes.forEach((change, changeIndex) => {
                const changeFieldset = element(doc, 'fieldset');
                changeFieldset.append(element(doc, 'legend', `Change ${changeIndex + 1}`));
                const kindLabel = element(doc, 'label', 'Change kind');
                const kindSelect = doc.createElement('select');
                for (const definition of SCENARIO_LAB_CHANGE_KINDS) {
                    const option = element(doc, 'option', definition.label);
                    option.value = definition.kind;
                    option.selected = definition.kind === change.kind;
                    kindSelect.append(option);
                }
                kindSelect.addEventListener('change', () => {
                    scenario.changes[changeIndex] = { kind: kindSelect.value };
                    renderScenarios();
                });
                kindLabel.append(kindSelect);
                changeFieldset.append(kindLabel);

                const definition = CHANGE_KIND_BY_ID.get(change.kind);
                for (const field of definition?.fields ?? []) {
                    const { label, input } = labelledInput(
                        doc,
                        field.label,
                        change[field.name] ?? '',
                        field.unit === 'date' ? 'date' : 'number',
                    );
                    input.addEventListener('input', () => {
                        change[field.name] = input.value;
                    });
                    changeFieldset.append(label);
                }

                const removeChange = element(doc, 'button', 'Remove this change');
                removeChange.type = 'button';
                removeChange.addEventListener('click', () => {
                    scenario.changes.splice(changeIndex, 1);
                    renderScenarios();
                });
                changeFieldset.append(removeChange);
                fieldset.append(changeFieldset);
            });

            const addChange = element(doc, 'button', 'Add change');
            addChange.type = 'button';
            addChange.addEventListener('click', () => {
                scenario.changes.push({ kind: 'major-expense' });
                renderScenarios();
            });
            fieldset.append(addChange);

            const moveUp = element(doc, 'button', 'Move scenario earlier');
            moveUp.type = 'button';
            moveUp.disabled = scenarioIndex === 0;
            moveUp.addEventListener('click', () => {
                const [moved] = state.scenarios.splice(scenarioIndex, 1);
                state.scenarios.splice(scenarioIndex - 1, 0, moved);
                renderScenarios();
            });
            fieldset.append(moveUp);

            const moveDown = element(doc, 'button', 'Move scenario later');
            moveDown.type = 'button';
            moveDown.disabled = scenarioIndex === state.scenarios.length - 1;
            moveDown.addEventListener('click', () => {
                const [moved] = state.scenarios.splice(scenarioIndex, 1);
                state.scenarios.splice(scenarioIndex + 1, 0, moved);
                renderScenarios();
            });
            fieldset.append(moveDown);

            const removeScenario = element(doc, 'button', 'Remove scenario');
            removeScenario.type = 'button';
            removeScenario.addEventListener('click', () => {
                const [removed] = state.scenarios.splice(scenarioIndex, 1);
                if (state.referenceScenarioId === removed.id) {
                    state.referenceScenarioId = state.scenarios[0]?.id ?? '';
                }
                renderScenarios();
            });
            fieldset.append(removeScenario);

            scenariosHost.append(fieldset);
        });
    }

    function renderResults(viewModel) {
        results.replaceChildren();
        results.append(element(doc, 'h3', 'Comparison (caller order; not ranked)'));
        const basePanel = element(doc, 'div');
        basePanel.className = 'scenario-lab-panel';
        basePanel.append(element(doc, 'h4', 'Base assumptions echoed'));
        for (const line of viewModel.baseAssumptionLines) {
            basePanel.append(element(doc, 'p', line));
        }
        results.append(basePanel);

        const fireColumns = viewModel.columns.filter((column) => column.kind === 'fire-lifecycle');
        if (fireColumns.length > 0) {
            const scroll = element(doc, 'div');
            scroll.className = 'scenario-lab-table-scroll';
            scroll.setAttribute(
                'aria-label',
                'Scenario comparison table; scroll horizontally to see every column',
            );
            scroll.tabIndex = 0;
            const table = element(doc, 'table');
            const thead = element(doc, 'thead');
            const headRow = element(doc, 'tr');
            headRow.append(element(doc, 'th', 'Measure'));
            for (const column of fireColumns) {
                const th = element(
                    doc,
                    'th',
                    `${column.name} (${column.callerLabelText})${column.isReference ? ' — reference' : ''}`,
                );
                th.scope = 'col';
                headRow.append(th);
            }
            thead.append(headRow);
            table.append(thead);
            const tbody = element(doc, 'tbody');
            const measureCount = fireColumns[0].rows.length;
            for (let rowIndex = 0; rowIndex < measureCount; rowIndex += 1) {
                const tr = element(doc, 'tr');
                const th = element(doc, 'th', fireColumns[0].rows[rowIndex].label);
                th.scope = 'row';
                tr.append(th);
                for (const column of fireColumns) {
                    tr.append(element(doc, 'td', column.rows[rowIndex].value));
                }
                tbody.append(tr);
            }
            const deltaHeader = element(doc, 'tr');
            const deltaTh = element(
                doc,
                'th',
                'Deltas vs reference (this scenario − reference; signed arithmetic, no colouring by sign)',
            );
            deltaTh.scope = 'row';
            deltaHeader.append(deltaTh);
            for (const column of fireColumns) {
                deltaHeader.append(
                    element(doc, 'td', column.isReference ? 'reference column' : ''),
                );
            }
            tbody.append(deltaHeader);
            const deltaCount = fireColumns[0].deltaRows.length;
            for (let rowIndex = 0; rowIndex < deltaCount; rowIndex += 1) {
                const tr = element(doc, 'tr');
                const th = element(doc, 'th', fireColumns[0].deltaRows[rowIndex].label);
                th.scope = 'row';
                tr.append(th);
                for (const column of fireColumns) {
                    tr.append(element(doc, 'td', column.deltaRows[rowIndex].value));
                }
                tbody.append(tr);
            }
            table.append(tbody);
            scroll.append(table);
            results.append(scroll);
        }

        for (const column of viewModel.columns) {
            const panel = element(doc, 'div');
            panel.className = 'scenario-lab-panel';
            panel.append(
                element(
                    doc,
                    'h4',
                    `${column.name} (${column.callerLabelText})${column.isReference ? ' — reference' : ''}`,
                ),
            );
            panel.append(element(doc, 'p', 'Effective assumptions echoed:'));
            for (const line of column.assumptionLines) {
                panel.append(element(doc, 'p', line));
            }
            if (column.kind === 'loan-prepayment-vs-invest') {
                for (const row of column.rows) {
                    panel.append(element(doc, 'p', `${row.label}: ${row.value}`));
                }
                panel.append(
                    element(doc, 'p', `Delta vs reference: ${column.deltaUnavailableReason}`),
                );
            }
            for (const warning of column.warnings) {
                panel.append(element(doc, 'p', `Warning: ${warning}`));
            }
            results.append(panel);
        }

        const disclosuresPanel = element(doc, 'div');
        disclosuresPanel.className = 'scenario-lab-panel';
        disclosuresPanel.append(element(doc, 'h4', 'Disclosures'));
        for (const disclosure of viewModel.disclosures) {
            disclosuresPanel.append(element(doc, 'p', disclosure));
        }
        disclosuresPanel.append(element(doc, 'p', viewModel.disclaimer));
        results.append(disclosuresPanel);
        results.hidden = false;
    }

    addScenarioButton.addEventListener('click', () => {
        syncFromDom();
        state.scenarios.push(blankScenario(state.nextScenarioIdNumber));
        state.nextScenarioIdNumber += 1;
        renderScenarios();
    });

    runButton.addEventListener('click', async () => {
        if (runButton.disabled) {
            return;
        }
        runButton.disabled = true;
        errorBox.hidden = true;
        results.hidden = true;
        try {
            syncFromDom();
            const request = buildScenarioLabRequest(readFormState());
            const viewModel = await submitScenarioLabComparison(request, options.fetchImpl);
            renderResults(viewModel);
        } catch (error) {
            errorBox.textContent = error instanceof Error ? error.message : String(error);
            errorBox.hidden = false;
        } finally {
            runButton.disabled = false;
        }
    });

    renderScenarios();
    return { readFormState };
}

if (typeof document !== 'undefined') {
    for (const host of document.querySelectorAll('[data-scenario-lab-workspace]')) {
        mountScenarioLabWorkspace(host);
    }
}
