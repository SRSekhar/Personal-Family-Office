import { analyzeBudgetVsActual, analyzeGoalPlans, forecastCashFlow } from './analytics-runtime/PlanningAnalysis.js';
import { readSavedGoals } from './goals-storage.js';

// Goals / budget / cash-flow planning section (workstream K). All figures
// delegate to the canonical analytics engine in integer paise. Saved goals
// and budgets already persist via workspace backup; forecast rules are
// derived only from cash-flow entries the user explicitly tagged recurring
// in the latest recorded month, and are labelled as such.

export function rupeesToPaiseExact(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    const paise = Math.round(amount * 100);
    return Math.abs(amount * 100 - paise) < 1e-6 ? paise : null;
}

export function goalPlanInputs(goals) {
    const inputs = [];
    const warnings = [];
    for (const goal of goals) {
        const targetPaise = rupeesToPaiseExact(goal.targetAmount);
        const currentPaise = rupeesToPaiseExact(goal.currentAmount);
        if (targetPaise === null || targetPaise <= 0 || currentPaise === null) {
            warnings.push(`goal ${goal.id}: sub-paise amount skipped`);
            continue;
        }
        const allocations = Array.isArray(goal.linkedAllocations) && goal.linkedAllocations.length > 0
            ? goal.linkedAllocations
            : [{ sourceId: `goal-current:${goal.id}`, label: 'Recorded current amount (unlinked)', allocatedPaise: currentPaise }];
        inputs.push({
            id: goal.id,
            name: goal.name,
            targetPaise,
            deadlineMonth: goal.targetDate.slice(0, 7),
            allocations,
            ...(goal.monthlyContributionPaise !== undefined
                ? { plannedMonthlyPaise: goal.monthlyContributionPaise } : {})
        });
    }
    return { inputs, warnings };
}

export function recurringRulesFromEntries(entries) {
    const recurring = entries.filter((entry) => entry.recurring === true);
    if (recurring.length === 0) return { rules: [], basisMonth: null };
    const basisMonth = recurring.map((entry) => entry.date.slice(0, 7)).sort().at(-1);
    const rules = [];
    for (const entry of recurring.filter((item) => item.date.slice(0, 7) === basisMonth)) {
        const amountPaise = rupeesToPaiseExact(entry.amount);
        if (amountPaise === null || amountPaise <= 0) continue;
        rules.push({
            id: `recurring:${entry.id}`,
            label: `${entry.category} — ${entry.description}`,
            kind: entry.type,
            amountPaise,
            startMonth: basisMonth
        });
    }
    return { rules, basisMonth };
}

function readJsonArray(storage, key) {
    try {
        const parsed = JSON.parse(storage.getItem(key) ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function formatPaise(paise) {
    return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function render(documentRef, storage) {
    const host = documentRef.querySelector('#planning-summary');
    if (!host) return;
    host.replaceChildren();
    const now = new Date();
    const asOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const lines = [];

    const goals = readSavedGoals(storage);
    const { inputs, warnings } = goalPlanInputs(goals);
    if (inputs.length === 0) {
        lines.push('Goals: none recorded yet — add goals in the Goal tracker.');
    } else {
        const result = analyzeGoalPlans({ asOfMonth, goals: inputs });
        for (const goal of result.goals) {
            lines.push(
                `${goal.name}: ${formatPaise(goal.currentPaise)} of ${formatPaise(goal.targetPaise)}`
                + ` (${(goal.progressFraction * 100).toFixed(1)}%), status ${goal.status}`
                + (goal.requiredMonthlyPaise === null
                    ? ', deadline passed'
                    : `, required ${formatPaise(goal.requiredMonthlyPaise)}/month (arithmetic, no return assumed)`)
            );
        }
    }
    lines.push(...warnings);

    const budgets = readJsonArray(storage, 'pfo-os.cash-flow-budgets.v1')
        .filter((budget) => budget && budget.month === asOfMonth)
        .map((budget) => ({ category: budget.category, limitPaise: rupeesToPaiseExact(budget.amount) }))
        .filter((budget) => budget.limitPaise !== null && budget.limitPaise > 0);
    const entries = readJsonArray(storage, 'pfo-os.cash-flow.v1')
        .map((entry) => ({ ...entry, amountPaise: rupeesToPaiseExact(entry.amount) }))
        .filter((entry) => entry.amountPaise !== null && entry.amountPaise > 0
            && typeof entry.date === 'string' && typeof entry.category === 'string');
    const budget = analyzeBudgetVsActual({ month: asOfMonth, budgets, entries });
    if (!budget.available) {
        lines.push(`Budget ${asOfMonth}: unavailable — no budgets recorded for this month.`);
    } else {
        lines.push(
            `Budget ${asOfMonth}: ${formatPaise(budget.totalActualPaise)} spent of `
            + `${formatPaise(budget.totalLimitPaise)} budgeted; unbudgeted ${formatPaise(budget.unbudgetedActualPaise)}.`
        );
        for (const row of budget.rows.filter((item) => item.overBudget)) {
            lines.push(`${row.category} over budget by ${formatPaise(-row.remainingPaise)}.`);
        }
    }

    const { rules, basisMonth } = recurringRulesFromEntries(entries);
    const forecast = forecastCashFlow({ startMonth: asOfMonth, monthCount: 12, rules });
    if (!forecast.available) {
        lines.push('Cash-flow forecast: unavailable — tag recurring income/expenses in Cash flow to enable it.');
    } else {
        const last = forecast.months.at(-1);
        lines.push(
            `Forecast (rules from recurring-tagged ${basisMonth} entries, flat, no growth assumed): `
            + `12-month net ${formatPaise(last.cumulativePaise)}. EMI/SIP rules are supported by the engine `
            + 'when recorded explicitly.'
        );
    }

    for (const line of lines) {
        const item = documentRef.createElement('li');
        item.textContent = line;
        host.append(item);
    }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const run = () => {
        try {
            render(document, window.localStorage);
        } catch {
            const host = document.querySelector('#planning-summary');
            if (host) {
                host.replaceChildren();
                const item = document.createElement('li');
                item.textContent = 'Planning summary unavailable: saved data failed validation.';
                host.append(item);
            }
        }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
    window.addEventListener('pfo:workspace-updated', run);
}
