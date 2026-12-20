import { analyzeBudgetVsActual, analyzeGoalPlans, forecastCashFlow } from './analytics-runtime/PlanningAnalysis.js';
import { readSavedGoals, saveSavedGoals } from './goals-storage.js';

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
    const sourceBalancesPaise = new Map();
    const conflictedSources = new Set();
    const recordBalance = (sourceId, balancePaise) => {
        if (conflictedSources.has(sourceId)) return;
        if (sourceBalancesPaise.has(sourceId) && sourceBalancesPaise.get(sourceId) !== balancePaise) {
            sourceBalancesPaise.delete(sourceId);
            conflictedSources.add(sourceId);
            warnings.push(
                `source ${sourceId}: conflicting recorded balances; `
                + 'double-count guard cannot verify this source');
            return;
        }
        sourceBalancesPaise.set(sourceId, balancePaise);
    };
    for (const goal of goals) {
        const targetPaise = rupeesToPaiseExact(goal.targetAmount);
        const currentPaise = rupeesToPaiseExact(goal.currentAmount);
        if (targetPaise === null || targetPaise <= 0 || currentPaise === null) {
            warnings.push(`goal ${goal.id}: sub-paise amount skipped`);
            continue;
        }
        const linked = Array.isArray(goal.linkedAllocations) && goal.linkedAllocations.length > 0;
        const allocations = linked
            ? goal.linkedAllocations.map((allocation) => ({
                sourceId: String(allocation.sourceId).trim(),
                label: allocation.label,
                allocatedPaise: allocation.allocatedPaise,
            }))
            : [{ sourceId: `goal-current:${goal.id}`, label: 'Recorded current amount (unlinked)', allocatedPaise: currentPaise }];
        if (linked) {
            // Supply the recorded source balance so the engine's
            // cross-goal double-count guard actually runs; allocations
            // recorded before balances existed stay unverified and are
            // surfaced as warnings, never silently trusted.
            for (const allocation of goal.linkedAllocations) {
                if (Number.isInteger(allocation.sourceBalancePaise)
                    && allocation.sourceBalancePaise >= 0) {
                    recordBalance(String(allocation.sourceId).trim(), allocation.sourceBalancePaise);
                }
            }
        } else {
            recordBalance(allocations[0].sourceId, currentPaise);
        }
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
    return { inputs, warnings, sourceBalancesPaise: Object.fromEntries(sourceBalancesPaise) };
}

export function recurringRulesFromEntries(entries) {
    const recurring = entries.filter((entry) => entry.recurring === true);
    if (recurring.length === 0) return { rules: [], basisMonth: null };
    // Latest entry per recurring identity wins, so an EMI recorded
    // this month does not silently drop last month's salary rule
    // (the previous latest-month-only basis did exactly that).
    const latestByIdentity = new Map();
    for (const entry of recurring) {
        const identity = `${entry.type}|${entry.category}|${entry.description}`;
        const existing = latestByIdentity.get(identity);
        if (!existing || entry.date > existing.date) latestByIdentity.set(identity, entry);
    }
    const basisMonth = recurring.map((entry) => entry.date.slice(0, 7)).sort().at(-1);
    const rules = [];
    for (const entry of latestByIdentity.values()) {
        const amountPaise = rupeesToPaiseExact(entry.amount);
        if (amountPaise === null || amountPaise <= 0) continue;
        const category = String(entry.category).trim().toUpperCase();
        rules.push({
            id: `recurring:${entry.id}`,
            label: `${entry.category} — ${entry.description}`,
            kind: category === 'EMI' ? 'emi' : category === 'SIP' ? 'sip' : entry.type,
            amountPaise,
            startMonth: entry.date.slice(0, 7)
        });
    }
    rules.sort((a, b) => a.label.localeCompare(b.label));
    return { rules, basisMonth };
}

/** Cash-flow entry recording an explicit EMI/SIP forecast rule. */
export function forecastRuleEntry({ id, kind, label, amountRupees, startMonth }) {
    if (!['emi', 'sip'].includes(kind)) throw new Error('Rule kind must be EMI or SIP.');
    if (typeof label !== 'string' || label.trim() === '') throw new Error('Rule label is required.');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth ?? '')) throw new Error('Start month must be YYYY-MM.');
    const amountPaise = rupeesToPaiseExact(amountRupees);
    if (amountPaise === null || amountPaise <= 0) {
        throw new Error('Monthly amount must be positive and exact to paise.');
    }
    return {
        id,
        date: `${startMonth}-01`,
        type: 'expense',
        category: kind.toUpperCase(),
        description: label.trim(),
        amount: amountPaise / 100,
        recurring: true
    };
}

/** Add/replace one linked allocation on a goal; returns new goals array. */
export function applyLinkedAllocation(goals, goalId, allocation) {
    allocation = { ...allocation, sourceId: String(allocation.sourceId).trim() };
    let found = false;
    const next = goals.map((goal) => {
        if (goal.id !== goalId) return goal;
        found = true;
        const existing = Array.isArray(goal.linkedAllocations) ? goal.linkedAllocations : [];
        const linkedAllocations = existing.some((item) => item.sourceId.trim() === allocation.sourceId)
            ? existing.map((item) => (item.sourceId.trim() === allocation.sourceId ? allocation : item))
            : [...existing, allocation];
        return { ...goal, linkedAllocations, updatedAt: new Date().toISOString() };
    });
    if (!found) throw new Error(`No saved goal with id '${goalId}'.`);
    return next;
}

export function removeLinkedAllocation(goals, goalId, sourceId) {
    sourceId = String(sourceId).trim();
    let found = false;
    const next = goals.map((goal) => {
        if (goal.id !== goalId) return goal;
        const existing = Array.isArray(goal.linkedAllocations) ? goal.linkedAllocations : [];
        if (!existing.some((item) => item.sourceId.trim() === sourceId)) return goal;
        found = true;
        const linkedAllocations = existing.filter((item) => item.sourceId.trim() !== sourceId);
        const rest = { ...goal };
        delete rest.linkedAllocations;
        return {
            ...rest,
            ...(linkedAllocations.length > 0 ? { linkedAllocations } : {}),
            updatedAt: new Date().toISOString()
        };
    });
    if (!found) throw new Error(`Goal '${goalId}' has no allocation from '${sourceId}'.`);
    return next;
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
    const { inputs, warnings, sourceBalancesPaise } = goalPlanInputs(goals);
    if (inputs.length === 0) {
        lines.push('Goals: none recorded yet — add goals in the Goal tracker.');
    } else {
        try {
            const result = analyzeGoalPlans({ asOfMonth, goals: inputs, sourceBalancesPaise });
            for (const goal of result.goals) {
                lines.push(
                    `${goal.name}: ${formatPaise(goal.currentPaise)} of ${formatPaise(goal.targetPaise)}`
                    + ` (${(goal.progressFraction * 100).toFixed(1)}%), status ${goal.status}`
                    + (goal.requiredMonthlyPaise === null
                        ? ', deadline passed'
                        : `, required ${formatPaise(goal.requiredMonthlyPaise)}/month (arithmetic, no return assumed)`)
                );
                for (const warning of goal.warnings) {
                    lines.push(warning.startsWith('balance-not-verified:')
                        ? `${goal.name}: warning — source '${warning.slice('balance-not-verified:'.length)}' `
                            + 'has no recorded balance, so double-counting across goals cannot be ruled out. '
                            + 'Re-save the allocation with its source balance to verify it.'
                        : `${goal.name}: warning — ${warning}`);
                }
            }
            for (const warning of result.warnings) lines.push(`Goals: warning — ${warning}`);
        } catch (error) {
            lines.push(
                'Goals: plan refused — '
                + (error instanceof Error ? error.message : 'allocations failed validation.'));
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
        lines.push('Cash-flow forecast: unavailable — tag recurring income/expenses in Cash flow, or record an EMI/SIP rule below.');
    } else {
        const last = forecast.months.at(-1);
        lines.push(
            `Forecast (latest recurring-tagged entry per item, basis ${basisMonth}, flat, no growth assumed): `
            + `12-month net ${formatPaise(last.cumulativePaise)}.`
        );
    }

    for (const line of lines) {
        const item = documentRef.createElement('li');
        item.textContent = line;
        host.append(item);
    }
    renderAllocationControls(documentRef, goals);
}

function renderAllocationControls(documentRef, goals) {
    const select = documentRef.querySelector('#planning-allocation-goal');
    const rows = documentRef.querySelector('#planning-allocation-rows');
    if (!select || !rows) return;
    const selected = select.value;
    select.replaceChildren();
    for (const goal of goals) {
        const option = documentRef.createElement('option');
        option.value = goal.id;
        option.textContent = goal.name;
        select.append(option);
    }
    if (goals.some((goal) => goal.id === selected)) select.value = selected;
    rows.replaceChildren();
    for (const goal of goals) {
        for (const allocation of goal.linkedAllocations ?? []) {
            const item = documentRef.createElement('li');
            const text = documentRef.createElement('span');
            text.textContent = `${goal.name}: ${allocation.label} (${allocation.sourceId}) `
                + `${formatPaise(allocation.allocatedPaise)} `;
            const button = documentRef.createElement('button');
            button.type = 'button';
            button.textContent = 'Remove';
            button.dataset.allocationGoal = goal.id;
            button.dataset.allocationSource = allocation.sourceId;
            item.append(text, button);
            rows.append(item);
        }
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
    const message = (text) => {
        const box = document.querySelector('#planning-message');
        if (box) { box.hidden = false; box.textContent = text; }
    };
    const guard = (action) => (event) => {
        event.preventDefault();
        try { action(event); } catch (error) {
            message(error instanceof Error ? error.message : 'Could not save planning record.');
        }
    };
    document.querySelector('#planning-rule-form')?.addEventListener('submit', guard((event) => {
        const entry = forecastRuleEntry({
            id: `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            kind: document.querySelector('#planning-rule-kind').value,
            label: document.querySelector('#planning-rule-label').value,
            amountRupees: Number(document.querySelector('#planning-rule-amount').value),
            startMonth: document.querySelector('#planning-rule-start-month').value
        });
        const entries = readJsonArray(window.localStorage, 'pfo-os.cash-flow.v1');
        window.localStorage.setItem('pfo-os.cash-flow.v1', JSON.stringify([...entries, entry]));
        event.target.reset();
        message(`Recorded ${entry.category} rule ${entry.description}; it is a recurring cash-flow entry from ${entry.date}.`);
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    }));
    document.querySelector('#planning-allocation-form')?.addEventListener('submit', guard((event) => {
        const amountPaise = rupeesToPaiseExact(
            Number(document.querySelector('#planning-allocation-amount').value));
        if (amountPaise === null || amountPaise < 0) {
            throw new Error('Allocated amount must be exact to paise.');
        }
        const sourceBalancePaise = rupeesToPaiseExact(
            Number(document.querySelector('#planning-allocation-balance').value));
        if (sourceBalancePaise === null || sourceBalancePaise < 0) {
            throw new Error('Source balance must be exact to paise; it is what stops the same money completing two goals.');
        }
        const goals = applyLinkedAllocation(readSavedGoals(window.localStorage),
            document.querySelector('#planning-allocation-goal').value, {
                sourceId: document.querySelector('#planning-allocation-source').value.trim(),
                label: document.querySelector('#planning-allocation-label').value.trim(),
                allocatedPaise: amountPaise,
                sourceBalancePaise
            });
        if (!saveSavedGoals(window.localStorage, goals)) {
            throw new Error('Allocation failed goal validation and was not saved.');
        }
        event.target.reset();
        message('Linked allocation saved.');
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    }));
    document.querySelector('#planning-allocation-rows')?.addEventListener('click', guard((event) => {
        const button = event.target.closest('[data-allocation-goal]');
        if (!button) return;
        const goals = removeLinkedAllocation(readSavedGoals(window.localStorage),
            button.dataset.allocationGoal, button.dataset.allocationSource);
        if (!saveSavedGoals(window.localStorage, goals)) {
            throw new Error('Allocation removal failed goal validation and was not saved.');
        }
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    }));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
    window.addEventListener('pfo:workspace-updated', run);
}
