// Adapter between the dashboard's saved goals / workspace records and the
// financial planning report. All dashboard money is in rupees; all planning
// arithmetic is in integer paise, converted here with an exactness check so a
// rupee amount that is not an exact number of paise is refused, never
// silently rounded away.
//
// Assumptions shown in the report come from the FIRE planner form
// (expected return and inflation), which the user can see and edit there.
// The FIRE-by-age section is included only when the caller supplies a
// current age: the FIRE planner form has no current-age field, so the
// dashboard export omits that section rather than inventing an age.
// Debt-vs-investing is omitted: workspace records carry liabilities but no
// loan interest rate or term. Concentration is included only when the caller
// supplies a threshold; no threshold is assumed here. The emergency reserve
// uses total monthly expenses from the latest cash-flow month as the
// essential-spending proxy, and is omitted when that month has no expenses.

import {
    analyzeEmergencyReserve,
    analyzePlanningSensitivity,
    analyzeRetirementAges,
    calculatePlanningSavingsRate,
    projectPlanningGoal,
    requiredMonthlyContributionForGoal,
    wholeMonthsBetween
} from './calculators-runtime/FinancialPlanning.js';
import {
    createFinancialPlanningReport,
    renderFinancialPlanningReportHtml
} from './reports-runtime/FinancialPlanningReport.js';

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
const LIQUID_CATEGORY = 'Cash & deposits';

function isCalendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseCalendarDate(value, name) {
    if (!isCalendarDate(value)) throw new RangeError(`${name} must be a valid calendar date in YYYY-MM-DD format.`);
    return new Date(`${value}T00:00:00Z`);
}

export function rupeesToPaise(value, name) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new RangeError(`${name} must be a finite non-negative number of rupees.`);
    }
    const paise = Math.round(value * 100);
    if (Math.abs(value * 100 - paise) > 1e-6) {
        throw new RangeError(`${name} must be an exact number of paise.`);
    }
    return paise;
}

function assertFiniteRate(name, value, { min = null, max = null } = {}) {
    if (typeof value !== 'number' || !Number.isFinite(value)
        || (min !== null && value < min) || (max !== null && value > max)) {
        throw new RangeError(`${name} must be a finite number${min !== null ? ` of at least ${min}` : ''}${max !== null ? ` of at most ${max}` : ''}.`);
    }
}

function latestMonth(entries) {
    let month = null;
    for (const entry of entries) {
        if (!entry || typeof entry.date !== 'string') continue;
        const entryMonth = entry.date.slice(0, 7);
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(entryMonth) && (month === null || entryMonth > month)) month = entryMonth;
    }
    return month;
}

export function buildFinancialPlanningReport(input) {
    if (!input || typeof input !== 'object') throw new RangeError('A planning report input is required.');
    const asOf = parseCalendarDate(input.asOfDate, 'Report as-of date');
    if (typeof input.generatedAt !== 'string' || !Number.isFinite(Date.parse(input.generatedAt))) {
        throw new RangeError('A valid report generation timestamp is required.');
    }
    if (!Array.isArray(input.goals) || input.goals.length === 0) {
        throw new RangeError('At least one saved goal is required for a financial planning report.');
    }
    if (!input.assumptions || typeof input.assumptions !== 'object') {
        throw new RangeError('Planning assumptions (expected return and inflation) are required.');
    }
    assertFiniteRate('expectedAnnualReturn', input.assumptions.expectedAnnualReturn, { min: -1 });
    assertFiniteRate('annualInflationRate', input.assumptions.annualInflationRate, { min: 0 });
    const annualReturn = input.assumptions.expectedAnnualReturn;
    const annualInflationRate = input.assumptions.annualInflationRate;

    const records = Array.isArray(input.records) ? input.records : [];
    const cashFlowEntries = Array.isArray(input.cashFlowEntries) ? input.cashFlowEntries : [];

    const goals = input.goals.map((goal) => {
        if (!goal || typeof goal.id !== 'string' || !goal.id.trim()
            || typeof goal.name !== 'string' || !goal.name.trim()) {
            throw new RangeError('Every goal requires a non-empty ID and name.');
        }
        const targetAmountPaise = rupeesToPaise(goal.targetAmount, `Goal "${goal.name}" target amount`);
        const currentAmountPaise = rupeesToPaise(goal.currentAmount, `Goal "${goal.name}" current amount`);
        if (targetAmountPaise <= 0) throw new RangeError(`Goal "${goal.name}" target amount must be greater than zero.`);
        const targetDate = parseCalendarDate(goal.targetDate, `Goal "${goal.name}" target date`);
        if (wholeMonthsBetween(asOf, targetDate) <= 0) {
            throw new RangeError(`Goal "${goal.name}" has a target date on or before the report date. Move its target date forward or delete it before exporting a planning report.`);
        }
        const monthlyContributionPaise = goal.monthlyContributionPaise ?? 0;
        if (!Number.isInteger(monthlyContributionPaise) || monthlyContributionPaise < 0) {
            throw new RangeError(`Goal "${goal.name}" monthly contribution must be an integer number of paise greater than or equal to zero.`);
        }
        const annualContributionGrowthRate = goal.annualContributionGrowthRate ?? 0;
        assertFiniteRate(`Goal "${goal.name}" annual contribution growth rate`, annualContributionGrowthRate, { min: 0 });
        const priority = goal.priority ?? 'medium';
        if (!['high', 'medium', 'low'].includes(priority)) {
            throw new RangeError(`Goal "${goal.name}" priority must be "high", "medium", or "low".`);
        }
        const planningGoal = {
            id: goal.id, name: goal.name, priority, targetAmountPaise, currentAmountPaise,
            targetDate: goal.targetDate, monthlyContributionPaise, annualContributionGrowthRate
        };
        const projection = projectPlanningGoal(planningGoal, { asOfDate: asOf, expectedAnnualReturn: annualReturn });
        const required = requiredMonthlyContributionForGoal(planningGoal, { asOfDate: asOf, expectedAnnualReturn: annualReturn });
        return {
            planningGoal,
            reportGoal: {
                id: goal.id, name: goal.name, priority, targetAmountPaise, currentAmountPaise,
                monthlyContributionPaise,
                requiredMonthlyContributionPaise: required.requiredMonthlyContributionPaise,
                projectedPaise: projection.projectedPaise, shortfallPaise: projection.shortfallPaise,
                isOnTrack: projection.isOnTrack, targetDate: goal.targetDate,
                scenariosOnTrack: projection.isOnTrack ? 1 : 0, scenarioCount: 1
            }
        };
    });

    const sensitivityEntry = [...goals].sort((a, b) =>
        PRIORITY_ORDER[a.reportGoal.priority] - PRIORITY_ORDER[b.reportGoal.priority]
        || a.reportGoal.targetDate.localeCompare(b.reportGoal.targetDate))[0];
    const sensitivity = analyzePlanningSensitivity(sensitivityEntry.planningGoal, {
        asOfDate: asOf, expectedAnnualReturn: annualReturn, annualInflationRate
    });
    sensitivityEntry.reportGoal.scenariosOnTrack = sensitivity.onTrackCount;
    sensitivityEntry.reportGoal.scenarioCount = sensitivity.scenarioCount;

    let totalAssetsPaise = 0;
    let totalLiabilitiesPaise = 0;
    let liquidAssetsPaise = 0;
    const assetByCategory = new Map();
    for (const record of records) {
        if (!record || typeof record.value !== 'number' || !Number.isFinite(record.value) || record.value < 0
            || !['asset', 'liability'].includes(record.type)) {
            throw new RangeError('Workspace records must have a non-negative finite value and a type of "asset" or "liability".');
        }
        const valuePaise = rupeesToPaise(record.value, `Record "${record.name ?? 'unnamed'}" value`);
        if (record.type === 'asset') {
            totalAssetsPaise += valuePaise;
            if (record.category === LIQUID_CATEGORY) liquidAssetsPaise += valuePaise;
            assetByCategory.set(record.category, (assetByCategory.get(record.category) ?? 0) + valuePaise);
        } else {
            totalLiabilitiesPaise += valuePaise;
        }
    }

    let monthlyIncomePaise = null;
    let monthlyExpensesPaise = null;
    const month = latestMonth(cashFlowEntries);
    if (month !== null) {
        let income = 0;
        let expenses = 0;
        for (const entry of cashFlowEntries) {
            if (typeof entry.date !== 'string' || !entry.date.startsWith(month)) continue;
            const amountPaise = rupeesToPaise(entry.amount, 'Cash-flow entry amount');
            if (entry.type === 'income') income += amountPaise;
            else if (entry.type === 'expense') expenses += amountPaise;
        }
        monthlyIncomePaise = income;
        monthlyExpensesPaise = expenses;
    }
    const savingsRate = monthlyIncomePaise === null || monthlyExpensesPaise === null
        ? null
        : calculatePlanningSavingsRate({ monthlyIncomePaise, monthlyExpensesPaise }).savingsRate;

    const targetMonths = input.emergencyReserveTargetMonths ?? 6;
    if (!Number.isInteger(targetMonths) || targetMonths < 0) {
        throw new RangeError('Emergency reserve target months must be a non-negative integer.');
    }
    let emergencyReserve = null;
    if (monthlyExpensesPaise !== null && monthlyExpensesPaise > 0) {
        const reserveAnalysis = analyzeEmergencyReserve({
            liquidCashPaise: liquidAssetsPaise, monthlyEssentialExpensesPaise: monthlyExpensesPaise, targetMonths
        });
        emergencyReserve = {
            liquidCashPaise: liquidAssetsPaise, monthlyEssentialExpensesPaise: monthlyExpensesPaise, targetMonths,
            targetReservePaise: reserveAnalysis.targetReservePaise,
            monthsCovered: reserveAnalysis.monthsCovered,
            shortfallPaise: reserveAnalysis.shortfallPaise,
            isAdequate: reserveAnalysis.isAdequate
        };
    }

    let fireByRetirementAge = null;
    if (input.currentAge !== undefined && input.currentAge !== null) {
        if (!Number.isInteger(input.currentAge) || input.currentAge <= 0) {
            throw new RangeError('Current age must be a positive integer when supplied.');
        }
        if (!input.fire || typeof input.fire !== 'object') {
            throw new RangeError('FIRE assumptions are required when a current age is supplied.');
        }
        assertFiniteRate('FIRE withdrawal rate', input.fire.withdrawalRate, { min: 0, max: 1 });
        if (input.fire.withdrawalRate <= 0) throw new RangeError('FIRE withdrawal rate must be greater than zero.');
        const retirementAges = input.retirementAges ?? [50, 55, 60];
        const rows = analyzeRetirementAges({
            currentAge: input.currentAge,
            currentPortfolioPaise: rupeesToPaise(input.fire.currentPortfolio, 'FIRE current portfolio'),
            annualContributionPaise: rupeesToPaise(input.fire.annualContribution, 'FIRE annual contribution'),
            expectedAnnualReturn: annualReturn,
            annualInflationRate,
            annualRetirementSpendingTodayPaise: rupeesToPaise(input.fire.annualRetirementSpendingToday, 'FIRE annual retirement spending'),
            withdrawalRate: input.fire.withdrawalRate,
            retirementAges
        });
        // calculateFireReadiness returns fractional paise; the report needs
        // integer paise, so round each figure and re-derive the surplus and
        // on-track status from the rounded figures to keep them reconciled.
        fireByRetirementAge = rows.map((row) => {
            const projectedPortfolioPaise = Math.round(row.result.projectedPortfolioAtRetirement);
            const targetCorpusPaise = Math.round(row.result.targetCorpusAtRetirement);
            const surplusOrShortfallPaise = projectedPortfolioPaise - targetCorpusPaise;
            return {
                retirementAge: row.retirementAge, yearsToRetirement: row.yearsToRetirement,
                projectedPortfolioPaise, targetCorpusPaise, surplusOrShortfallPaise,
                isOnTrack: surplusOrShortfallPaise >= 0,
                assumedAnnualReturn: annualReturn, assumedAnnualInflationRate: annualInflationRate,
                withdrawalRate: input.fire.withdrawalRate
            };
        });
    }

    let concentration = null;
    if (input.concentrationThreshold !== undefined && input.concentrationThreshold !== null) {
        assertFiniteRate('concentration threshold', input.concentrationThreshold, { min: 0, max: 1 });
        if (input.concentrationThreshold <= 0) throw new RangeError('Concentration threshold must be greater than zero.');
        if (totalAssetsPaise > 0) {
            let largestCategory = null;
            let largestValue = 0;
            for (const [category, value] of assetByCategory) {
                if (value > largestValue) { largestCategory = category; largestValue = value; }
            }
            concentration = {
                largestCategory, largestCategoryShare: largestValue / totalAssetsPaise,
                threshold: input.concentrationThreshold
            };
        }
    }

    const percentText = (rate) => `${(rate * 100).toFixed(2)}%`;
    const assumptions = [
        `Expected annual return ${percentText(annualReturn)} (assumption from the FIRE planner; not a guaranteed return).`,
        `Annual inflation ${percentText(annualInflationRate)}.`,
        ...goals.map((entry) =>
            `Goal "${entry.reportGoal.name}": monthly contribution ₹${(entry.reportGoal.monthlyContributionPaise / 100).toFixed(2)}`
            + `, growing ${percentText(entry.planningGoal.annualContributionGrowthRate)} per year.`),
        ...(emergencyReserve !== null
            ? [`Emergency reserve target ${String(targetMonths)} months of monthly expenses; total monthly expenses from the latest cash-flow month are used as the essential-spending proxy.`]
            : []),
        ...(fireByRetirementAge !== null
            ? [`FIRE ages use a ${percentText(input.fire.withdrawalRate)} initial withdrawal rate and annual retirement spending in today's money, inflated to retirement.`]
            : []),
        ...(concentration !== null
            ? [`Concentration review threshold ${percentText(concentration.threshold)} of total assets.`]
            : [])
    ];

    return createFinancialPlanningReport({
        currency: 'INR',
        asOfDate: asOf,
        generatedAt: new Date(input.generatedAt),
        assumptions,
        goals: goals.map((entry) => entry.reportGoal),
        fireByRetirementAge,
        sensitivity: sensitivity.scenarios.map((scenario) => ({
            label: scenario.label, projectedPaise: scenario.projectedPaise,
            targetPaise: scenario.targetPaise, shortfallPaise: scenario.shortfallPaise,
            isOnTrack: scenario.isOnTrack
        })),
        sensitivityGoalId: sensitivityEntry.reportGoal.id,
        emergencyReserve,
        debtVsInvesting: null,
        currentPosition: {
            netWorthPaise: totalAssetsPaise - totalLiabilitiesPaise,
            liquidAssetsPaise, totalLiabilitiesPaise
        },
        monthlyIncomePaise, monthlyExpensesPaise, savingsRate,
        concentration
    });
}

export function buildFinancialPlanningReportHtml(input) {
    return renderFinancialPlanningReportHtml(buildFinancialPlanningReport(input));
}
