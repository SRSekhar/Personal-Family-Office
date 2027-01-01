/**
 * Smallcase basket + PPF/NPS owner-assumption what-ifs — dashboard
 * collection (WP30-07, owner ruling B).
 *
 * Browser mirror of the canonical package logic in
 * `packages/models/src/family-wealth/SmallcaseBasket.ts`,
 * `.../PpfNpsAccountRecord.ts`, and
 * `packages/calculators/src/OwnerAssumptionProjection.ts`: same
 * record shapes and fail-closed rules, pinned equal to the packages
 * by cross-check tests (the dashboard never imports TypeScript, and
 * the shell slice that would copy the built modules into the
 * dashboard runtime is WP30-07-C, after WP30-05-A/16-A).
 *
 * Boundaries: a basket is a grouping over existing holdings and
 * adds zero to wealth totals; manual constituents are excluded
 * from wealth totals until recorded as holdings. No statutory
 * PPF/NPS rate, limit, maturity, withdrawal, annuity, tier, or tax
 * logic exists here — every what-if parameter is owner-entered per
 * run, labelled "owner assumption — not a statutory rate/rule",
 * and saved runs store inputs verbatim with results recomputed on
 * validation, never trusted.
 *
 * Persistence: the collection rides the schema-v16 workspace
 * payload as the optional `smallcasePpfNpsRecords` collection
 * (absent in older backups, preserved on restore; present is
 * strict-validated in backup.js). Shell export/restore wiring in
 * app.js is WP30-07-C, so until that slice lands this collection
 * is validated and preserved by the backup layer but not yet
 * written by the shell — labelled honestly, not silently assumed.
 */

export const SMALLCASE_PPF_NPS_STORAGE_NAMESPACE = 'pfo-os.smallcase-ppf-nps.v1';
export const OWNER_ASSUMPTION_LABEL = 'owner assumption — not a statutory rate/rule';
export const MAX_SMALLCASE_CONSTITUENTS = 100;
export const MAX_PPF_NPS_CONTRIBUTIONS = 1000;
export const MAX_SAVED_WHAT_IF_RUNS = 200;
export const MAX_BASKETS = 100;
export const MAX_ACCOUNT_RECORDS = 100;

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message) {
    throw new Error(
        `The smallcase/PPF/NPS collection is invalid: ${message} No records were imported.`,
    );
}

function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) fail(`${label} has unknown field '${key}'.`);
    }
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '')
        fail(`${label} must be a non-empty string.`);
    return value.trim();
}

export function requireCalendarDate(value, label) {
    const text = requireText(value, label);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) fail(`${label} must be a calendar date in YYYY-MM-DD form.`);
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        fail(`${label} '${text}' is not a real calendar date.`);
    }
    return text;
}

function requireValuationBasis(value, label) {
    if (value !== 'verified' && value !== 'manual-estimate') {
        fail(
            `${label} must be 'verified' or 'manual-estimate'; valuation basis is never defaulted.`,
        );
    }
    return value;
}

function requirePaise(value, label, { nullable = false } = {}) {
    if (nullable && value === null) return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        fail(
            `${label} must be ${nullable ? 'null (not recorded) or ' : ''}a non-negative integer paise amount.`,
        );
    }
    return value;
}

const CONSTITUENT_KEYS = [
    'id',
    'label',
    'targetWeightBasisPoints',
    'sourceKind',
    'holdingId',
    'currentValuePaise',
    'valueAsOf',
    'valuationBasis',
    'valueStaleFlagged',
];

function validateConstituent(value, index) {
    const label = `constituent ${index}`;
    if (!isRecord(value)) fail(`${label} must be an object.`);
    rejectUnknownKeys(value, CONSTITUENT_KEYS, label);
    const target = value.targetWeightBasisPoints;
    if (!Number.isSafeInteger(target) || target < 0 || target > 10000) {
        fail(`${label} targetWeightBasisPoints must be an integer from 0 to 10000.`);
    }
    if (value.sourceKind !== 'recorded-holding' && value.sourceKind !== 'manual') {
        fail(`${label} sourceKind must be 'recorded-holding' or 'manual'; it is never defaulted.`);
    }
    let holdingId;
    if (value.sourceKind === 'recorded-holding') {
        holdingId = requireText(value.holdingId, `${label} holdingId`);
    } else if (value.holdingId !== undefined) {
        fail(`${label} is a manual constituent and must not carry a holdingId.`);
    }
    if (!('currentValuePaise' in value))
        fail(`${label} must carry currentValuePaise; missing is null, never absent or zero.`);
    if (!('valueAsOf' in value))
        fail(`${label} must carry valueAsOf; not recorded is null, never absent.`);
    const currentValuePaise = requirePaise(value.currentValuePaise, `${label} currentValuePaise`, {
        nullable: true,
    });
    const valueAsOf =
        value.valueAsOf === null
            ? null
            : requireCalendarDate(value.valueAsOf, `${label} valueAsOf`);
    if (currentValuePaise !== null && valueAsOf === null) {
        fail(
            `${label} carries a value with no as-of date; an undated value cannot support weights or drift.`,
        );
    }
    if (value.valueStaleFlagged !== undefined && typeof value.valueStaleFlagged !== 'boolean') {
        fail(`${label} valueStaleFlagged must be a boolean when present.`);
    }
    return {
        id: requireText(value.id, `${label} id`),
        label: requireText(value.label, `${label} label`),
        targetWeightBasisPoints: target,
        sourceKind: value.sourceKind,
        ...(holdingId === undefined ? {} : { holdingId }),
        currentValuePaise,
        valueAsOf,
        valuationBasis: requireValuationBasis(value.valuationBasis, `${label} valuationBasis`),
        ...(value.valueStaleFlagged === undefined
            ? {}
            : { valueStaleFlagged: value.valueStaleFlagged }),
    };
}

export function validateSmallcaseBasket(value) {
    if (!isRecord(value)) fail('a smallcase basket must be an object.');
    rejectUnknownKeys(value, ['id', 'name', 'constituents'], 'smallcase basket');
    if (!Array.isArray(value.constituents) || value.constituents.length === 0) {
        fail('a smallcase basket must carry at least one constituent.');
    }
    if (value.constituents.length > MAX_SMALLCASE_CONSTITUENTS) {
        fail(`a smallcase basket may carry at most ${MAX_SMALLCASE_CONSTITUENTS} constituents.`);
    }
    const constituents = value.constituents.map(validateConstituent);
    const seenIds = new Set();
    const seenHoldings = new Set();
    for (const constituent of constituents) {
        if (seenIds.has(constituent.id)) fail(`constituent id '${constituent.id}' is duplicated.`);
        seenIds.add(constituent.id);
        if (constituent.holdingId !== undefined) {
            if (seenHoldings.has(constituent.holdingId)) {
                fail(
                    `holding '${constituent.holdingId}' appears twice in one basket; a holding is counted once.`,
                );
            }
            seenHoldings.add(constituent.holdingId);
        }
    }
    return {
        id: requireText(value.id, 'smallcase basket id'),
        name: requireText(value.name, 'smallcase basket name'),
        constituents,
    };
}

function allocateWeights(constituents, totalPaise) {
    const total = BigInt(totalPaise);
    const rows = constituents.map((constituent) => {
        const scaled = BigInt(constituent.currentValuePaise ?? 0) * 10000n;
        return { id: constituent.id, floor: scaled / total, remainder: scaled % total };
    });
    let remaining = 10000n - rows.reduce((sum, row) => sum + row.floor, 0n);
    const weights = new Map(rows.map((row) => [row.id, Number(row.floor)]));
    const byRemainder = [...rows].sort((a, b) => {
        if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    for (const row of byRemainder) {
        if (remaining <= 0n) break;
        weights.set(row.id, weights.get(row.id) + 1);
        remaining -= 1n;
    }
    return weights;
}

export function analyzeSmallcaseBasket(value) {
    const basket = validateSmallcaseBasket(value);
    const targetTotalBasisPoints = basket.constituents.reduce(
        (sum, c) => sum + c.targetWeightBasisPoints,
        0,
    );
    const targetStatus = targetTotalBasisPoints === 10000 ? 'complete' : 'incomplete-targets';
    const unavailable = basket.constituents.filter(
        (c) => c.currentValuePaise === null || c.valueAsOf === null || c.valueStaleFlagged === true,
    );
    let totalCurrentValuePaise = null;
    let recordedHoldingsValuePaise = null;
    let manualExcludedValuePaise = null;
    let weights = null;
    let unavailableReason = null;
    if (unavailable.length > 0) {
        unavailableReason =
            'cannot compute — missing, undated, or stale-flagged value for ' +
            unavailable.map((c) => `"${c.label}" (${c.id})`).join(', ') +
            '; missing is not zero';
    } else {
        totalCurrentValuePaise = basket.constituents.reduce((s, c) => s + c.currentValuePaise, 0);
        recordedHoldingsValuePaise = basket.constituents
            .filter((c) => c.sourceKind === 'recorded-holding')
            .reduce((s, c) => s + c.currentValuePaise, 0);
        manualExcludedValuePaise = basket.constituents
            .filter((c) => c.sourceKind === 'manual')
            .reduce((s, c) => s + c.currentValuePaise, 0);
        if (totalCurrentValuePaise === 0) {
            unavailableReason =
                'cannot compute — basket total is an explicit zero, so weights are undefined';
        } else {
            weights = allocateWeights(basket.constituents, totalCurrentValuePaise);
        }
    }
    if (weights !== null && targetStatus === 'incomplete-targets') {
        unavailableReason =
            `cannot compute drift — target weights sum to ${targetTotalBasisPoints} bp, ` +
            'not 10000 bp (incomplete-targets); targets are never normalised silently';
    }
    return {
        basketId: basket.id,
        name: basket.name,
        targetStatus,
        targetTotalBasisPoints,
        constituents: basket.constituents.map((c) => {
            const currentWeightBasisPoints = weights === null ? null : weights.get(c.id);
            const countsTowardWealthTotals = c.sourceKind === 'recorded-holding';
            return {
                id: c.id,
                label: c.label,
                sourceKind: c.sourceKind,
                holdingId: c.holdingId ?? null,
                targetWeightBasisPoints: c.targetWeightBasisPoints,
                currentValuePaise: c.currentValuePaise,
                valueAsOf: c.valueAsOf,
                valuationBasis: c.valuationBasis,
                currentWeightBasisPoints,
                driftBasisPoints:
                    currentWeightBasisPoints === null || targetStatus !== 'complete'
                        ? null
                        : currentWeightBasisPoints - c.targetWeightBasisPoints,
                countsTowardWealthTotals,
                wealthTotalsNote: countsTowardWealthTotals
                    ? 'Counted once where the recorded holding sits; the basket adds nothing to wealth totals.'
                    : 'Manual constituent — excluded from wealth totals until also recorded as a holding.',
            };
        }),
        totalCurrentValuePaise,
        recordedHoldingsValuePaise,
        manualExcludedValuePaise,
        additionalWealthTotalsPaise: 0,
        unavailableConstituentIds: unavailable.map((c) => c.id),
        unavailableReason,
    };
}

export function validatePpfNpsAccountRecord(value) {
    if (!isRecord(value)) fail('a PPF/NPS account record must be an object.');
    rejectUnknownKeys(
        value,
        ['id', 'schemeLabel', 'linkedHoldingId', 'statementAsOf', 'contributions'],
        'PPF/NPS account record',
    );
    if (value.schemeLabel !== 'ppf' && value.schemeLabel !== 'nps') {
        fail("PPF/NPS account record schemeLabel must be 'ppf' or 'nps'; it is never inferred.");
    }
    if (!('statementAsOf' in value))
        fail('PPF/NPS account record must carry statementAsOf; not recorded is null.');
    if (!Array.isArray(value.contributions)) fail('PPF/NPS contributions must be an array.');
    if (value.contributions.length > MAX_PPF_NPS_CONTRIBUTIONS) {
        fail(
            `a PPF/NPS account record may carry at most ${MAX_PPF_NPS_CONTRIBUTIONS} contributions.`,
        );
    }
    const contributions = value.contributions.map((entry, index) => {
        const label = `contribution ${index}`;
        if (!isRecord(entry)) fail(`${label} must be an object.`);
        rejectUnknownKeys(entry, ['id', 'date', 'amountPaise', 'sourceNote'], label);
        return {
            id: requireText(entry.id, `${label} id`),
            date: requireCalendarDate(entry.date, `${label} date`),
            amountPaise: requirePaise(entry.amountPaise, `${label} amountPaise`),
            sourceNote: requireText(entry.sourceNote, `${label} sourceNote`),
        };
    });
    const seen = new Set();
    for (const contribution of contributions) {
        if (seen.has(contribution.id)) fail(`contribution id '${contribution.id}' is duplicated.`);
        seen.add(contribution.id);
    }
    return {
        id: requireText(value.id, 'PPF/NPS account record id'),
        schemeLabel: value.schemeLabel,
        linkedHoldingId: requireText(value.linkedHoldingId, 'PPF/NPS linkedHoldingId'),
        statementAsOf:
            value.statementAsOf === null
                ? null
                : requireCalendarDate(value.statementAsOf, 'PPF/NPS statementAsOf'),
        contributions,
    };
}

function calendarDayNumber(date) {
    const [year, month, day] = date.split('-').map(Number);
    return Math.round(Date.UTC(year, month - 1, day) / 86400000);
}

export function summarizePpfNpsAccount(recordValue, holdingValue, todayValue) {
    const record = validatePpfNpsAccountRecord(recordValue);
    if (!isRecord(holdingValue)) fail('the linked holding must be an object.');
    rejectUnknownKeys(
        holdingValue,
        ['id', 'assetClass', 'valueMinorUnits', 'valuationBasis', 'valuationSource'],
        'linked holding',
    );
    const holdingId = requireText(holdingValue.id, 'linked holding id');
    if (holdingId !== record.linkedHoldingId) {
        fail(
            `linked holding '${holdingId}' does not match linkedHoldingId '${record.linkedHoldingId}'.`,
        );
    }
    const assetClass = requireText(holdingValue.assetClass, 'linked holding assetClass');
    if (assetClass !== record.schemeLabel) {
        fail(
            `linked holding asset class '${assetClass}' does not match scheme label '${record.schemeLabel}'.`,
        );
    }
    const balancePaise = requirePaise(
        holdingValue.valueMinorUnits,
        'linked holding valueMinorUnits',
    );
    const today = requireCalendarDate(todayValue, 'account card today');
    let statementAgeDays = null;
    if (record.statementAsOf !== null) {
        statementAgeDays = calendarDayNumber(today) - calendarDayNumber(record.statementAsOf);
        if (statementAgeDays < 0)
            fail(`statement-as-of ${record.statementAsOf} is after today ${today}.`);
    }
    const contributionsTotalPaise = record.contributions.reduce((s, c) => s + c.amountPaise, 0);
    return {
        recordId: record.id,
        schemeLabel: record.schemeLabel,
        linkedHoldingId: record.linkedHoldingId,
        balancePaise,
        valuationBasis: requireValuationBasis(
            holdingValue.valuationBasis,
            'linked holding valuationBasis',
        ),
        valuationSource: requireText(
            holdingValue.valuationSource,
            'linked holding valuationSource',
        ),
        statementAsOf: record.statementAsOf,
        statementAsOfLabel: record.statementAsOf ?? 'as-of not recorded',
        statementAgeDays,
        contributions: record.contributions,
        contributionCount: record.contributions.length,
        contributionsTotalPaise,
        balanceMinusContributionsPaise: balancePaise - contributionsTotalPaise,
        differenceNote:
            'Arithmetic only (recorded balance minus recorded contributions). ' +
            'It is not interest, growth, or a return, and contributions never ' +
            'auto-adjust the recorded balance.',
    };
}

const WHAT_IF_KEYS = [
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
];

function requireChoice(value, allowed, label) {
    if (value === undefined || value === null || value === '') {
        fail(`cannot compute — missing ${label}; no option is preselected or defaulted.`);
    }
    if (!allowed.includes(value)) fail(`${label} must be one of: ${allowed.join(', ')}.`);
    return value;
}

export function validateOwnerAssumptionInput(value) {
    if (!isRecord(value)) fail('owner-assumption projection input must be an object.');
    rejectUnknownKeys(value, WHAT_IF_KEYS, 'owner-assumption projection input');
    for (const key of ['openingBalancePaise', 'contributionAmountPaise']) {
        if (value[key] === undefined || value[key] === null) {
            fail(
                `cannot compute — missing ${key}; every assumption is owner-entered, none is defaulted. An explicit zero is honoured.`,
            );
        }
    }
    if (value.horizonMonths === undefined || value.horizonMonths === null) {
        fail(
            'cannot compute — missing horizonMonths; every assumption is owner-entered, none is defaulted.',
        );
    }
    if (
        !Number.isSafeInteger(value.horizonMonths) ||
        value.horizonMonths < 1 ||
        value.horizonMonths > 1200
    ) {
        fail('horizonMonths must be an integer from 1 to 1200.');
    }
    if (
        value.assumedAnnualRateBasisPoints === undefined ||
        value.assumedAnnualRateBasisPoints === null
    ) {
        fail(
            'cannot compute — missing assumedAnnualRateBasisPoints; no rate is prefilled or presented as a current statutory rate.',
        );
    }
    const rate = value.assumedAnnualRateBasisPoints;
    if (!Number.isSafeInteger(rate) || rate <= -10000 || rate > 100000) {
        fail(
            'assumedAnnualRateBasisPoints must be an integer greater than -10000 and at most 100000 (input-validation bound only).',
        );
    }
    return {
        openingBalancePaise: requirePaise(value.openingBalancePaise, 'openingBalancePaise'),
        openingBalanceBasis: requireChoice(
            value.openingBalanceBasis,
            ['verified', 'manual-estimate', 'owner-entered'],
            'openingBalanceBasis',
        ),
        openingBalanceAsOf: requireCalendarDate(value.openingBalanceAsOf, 'openingBalanceAsOf'),
        contributionAmountPaise: requirePaise(
            value.contributionAmountPaise,
            'contributionAmountPaise',
        ),
        contributionFrequency: requireChoice(
            value.contributionFrequency,
            ['monthly', 'quarterly', 'annual', 'one-off'],
            'contributionFrequency',
        ),
        contributionTiming: requireChoice(
            value.contributionTiming,
            ['period-start', 'period-end'],
            'contributionTiming',
        ),
        startDate: requireCalendarDate(value.startDate, 'startDate'),
        horizonMonths: value.horizonMonths,
        assumedAnnualRateBasisPoints: rate,
        creditingConvention: requireChoice(
            value.creditingConvention,
            ['monthly', 'quarterly', 'annual'],
            'creditingConvention',
        ),
    };
}

function addMonthsAnchored(startDate, months) {
    const [year, month, day] = startDate.split('-').map(Number);
    const totalMonths = year * 12 + (month - 1) + months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const pad = (n) => String(n).padStart(2, '0');
    return `${String(targetYear).padStart(4, '0')}-${pad(targetMonth)}-${pad(Math.min(day, lastDay))}`;
}

function interestForInterval(balancePaise, rateBasisPoints, intervalMonths) {
    const numerator = BigInt(balancePaise) * BigInt(rateBasisPoints) * BigInt(intervalMonths);
    const denominator = 120000n;
    const scaled = 2n * numerator + denominator;
    const divisor = 2n * denominator;
    let quotient = scaled / divisor;
    if (scaled % divisor !== 0n && scaled < 0n) quotient -= 1n;
    return Number(quotient);
}

export function projectOwnerAssumptionWhatIf(value) {
    const input = validateOwnerAssumptionInput(value);
    const creditingMonths = { monthly: 1, quarterly: 3, annual: 12 }[input.creditingConvention];
    const contributionMonths =
        input.contributionFrequency === 'one-off'
            ? null
            : { monthly: 1, quarterly: 3, annual: 12 }[input.contributionFrequency];
    const stepMonths =
        contributionMonths === null
            ? creditingMonths
            : Math.min(contributionMonths, creditingMonths);
    if (input.horizonMonths % stepMonths !== 0) {
        fail(
            `horizonMonths ${input.horizonMonths} is not a whole number of ${stepMonths}-month steps; the horizon is never silently truncated.`,
        );
    }
    const stepCount = input.horizonMonths / stepMonths;
    let balance = input.openingBalancePaise;
    let totalContributionsPaise = 0;
    let totalInterestCreditedPaise = 0;
    const periods = [];
    for (let step = 1; step <= stepCount; step += 1) {
        let contributionPaise = 0;
        const dueAtStart =
            contributionMonths === null
                ? input.contributionTiming === 'period-start' && step === 1
                : input.contributionTiming === 'period-start' &&
                  ((step - 1) * stepMonths) % contributionMonths === 0;
        const dueAtEnd =
            contributionMonths === null
                ? input.contributionTiming === 'period-end' && step === stepCount
                : input.contributionTiming === 'period-end' &&
                  (step * stepMonths) % contributionMonths === 0;
        if (dueAtStart) {
            contributionPaise += input.contributionAmountPaise;
            balance += input.contributionAmountPaise;
        }
        let interestCreditedPaise = 0;
        if ((step * stepMonths) % creditingMonths === 0) {
            interestCreditedPaise = interestForInterval(
                balance,
                input.assumedAnnualRateBasisPoints,
                creditingMonths,
            );
            balance += interestCreditedPaise;
        }
        if (dueAtEnd) {
            contributionPaise += input.contributionAmountPaise;
            balance += input.contributionAmountPaise;
        }
        if (!Number.isSafeInteger(balance) || balance < 0) {
            fail('projected balance exceeds the supported numeric range or falls below zero.');
        }
        totalContributionsPaise += contributionPaise;
        totalInterestCreditedPaise += interestCreditedPaise;
        periods.push({
            periodIndex: step,
            periodEndDate: addMonthsAnchored(input.startDate, step * stepMonths),
            contributionPaise,
            interestCreditedPaise,
            closingBalancePaise: balance,
        });
    }
    return {
        assumptions: input,
        assumptionLabel: OWNER_ASSUMPTION_LABEL,
        advisoryOnly: true,
        endDate: addMonthsAnchored(input.startDate, input.horizonMonths),
        periods,
        totalContributionsPaise,
        totalInterestCreditedPaise,
        finalValuePaise: balance,
    };
}

function validateSavedWhatIfRun(value, index) {
    const label = `saved what-if run ${index}`;
    if (!isRecord(value)) fail(`${label} must be an object.`);
    rejectUnknownKeys(value, ['id', 'label', 'schemeLabel', 'savedAt', 'input', 'result'], label);
    if (
        value.schemeLabel !== 'ppf' &&
        value.schemeLabel !== 'nps' &&
        value.schemeLabel !== 'owner-labelled'
    ) {
        fail(`${label} schemeLabel must be 'ppf', 'nps', or 'owner-labelled'.`);
    }
    const savedAt = requireText(value.savedAt, `${label} savedAt`);
    if (!Number.isFinite(Date.parse(savedAt)) || new Date(savedAt).toISOString() !== savedAt) {
        fail(`${label} savedAt must be a canonical ISO-8601 timestamp.`);
    }
    if (!isRecord(value.result)) fail(`${label} result must be an object.`);
    rejectUnknownKeys(
        value.result,
        [
            'finalValuePaise',
            'totalContributionsPaise',
            'totalInterestCreditedPaise',
            'endDate',
            'assumptionLabel',
        ],
        `${label} result`,
    );
    // Recompute from the verbatim owner inputs; a stored result that
    // disagrees is tampering or drift and is refused, never trusted.
    const recomputed = projectOwnerAssumptionWhatIf(value.input);
    const result = {
        finalValuePaise: requirePaise(
            value.result.finalValuePaise,
            `${label} result finalValuePaise`,
        ),
        totalContributionsPaise: requirePaise(
            value.result.totalContributionsPaise,
            `${label} result totalContributionsPaise`,
        ),
        totalInterestCreditedPaise: value.result.totalInterestCreditedPaise,
        endDate: requireCalendarDate(value.result.endDate, `${label} result endDate`),
        assumptionLabel: value.result.assumptionLabel,
    };
    if (!Number.isSafeInteger(result.totalInterestCreditedPaise)) {
        fail(`${label} result totalInterestCreditedPaise must be an integer.`);
    }
    if (
        result.finalValuePaise !== recomputed.finalValuePaise ||
        result.totalContributionsPaise !== recomputed.totalContributionsPaise ||
        result.totalInterestCreditedPaise !== recomputed.totalInterestCreditedPaise ||
        result.endDate !== recomputed.endDate ||
        result.assumptionLabel !== OWNER_ASSUMPTION_LABEL
    ) {
        fail(`${label} result disagrees with recomputation from its saved owner assumptions.`);
    }
    return {
        id: requireText(value.id, `${label} id`),
        label: requireText(value.label, `${label} label`),
        schemeLabel: value.schemeLabel,
        savedAt,
        input: recomputed.assumptions,
        result,
    };
}

/**
 * Validate the whole optional v16 collection. Absent is handled by
 * the caller (preserve existing); present-but-invalid is refused.
 */
export function validateSmallcasePpfNpsRecords(value) {
    if (!isRecord(value)) fail('smallcasePpfNpsRecords must be an object.');
    rejectUnknownKeys(
        value,
        ['schemaVersion', 'baskets', 'accountRecords', 'savedWhatIfRuns'],
        'smallcasePpfNpsRecords',
    );
    if (value.schemaVersion !== 1) fail('smallcasePpfNpsRecords schemaVersion must be 1.');
    for (const [key, cap] of [
        ['baskets', MAX_BASKETS],
        ['accountRecords', MAX_ACCOUNT_RECORDS],
        ['savedWhatIfRuns', MAX_SAVED_WHAT_IF_RUNS],
    ]) {
        if (!Array.isArray(value[key])) fail(`smallcasePpfNpsRecords ${key} must be an array.`);
        if (value[key].length > cap)
            fail(`smallcasePpfNpsRecords ${key} may carry at most ${cap} entries.`);
    }
    const baskets = value.baskets.map((entry) => validateSmallcaseBasket(entry));
    const accountRecords = value.accountRecords.map((entry) => validatePpfNpsAccountRecord(entry));
    const savedWhatIfRuns = value.savedWhatIfRuns.map(validateSavedWhatIfRun);
    for (const [entries, label] of [
        [baskets, 'basket'],
        [accountRecords, 'account record'],
        [savedWhatIfRuns, 'saved what-if run'],
    ]) {
        const seen = new Set();
        for (const entry of entries) {
            if (seen.has(entry.id)) fail(`${label} id '${entry.id}' is duplicated.`);
            seen.add(entry.id);
        }
    }
    return { schemaVersion: 1, baskets, accountRecords, savedWhatIfRuns };
}

export function emptySmallcasePpfNpsRecords() {
    return { schemaVersion: 1, baskets: [], accountRecords: [], savedWhatIfRuns: [] };
}
