import { analyzeBudgetVsActual, analyzeGoalPlans, forecastCashFlow } from './analytics-runtime/PlanningAnalysis.js';
import { validateCashFlowBudgets, validateCashFlowEntries } from './cashflow-ledger.js';
import { GOALS_STORAGE_KEY, readSavedGoals, saveSavedGoals } from './goals-storage.js';
import { isPrivateWorkspaceAllowed } from './workspace-security.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, readStoredJson } from './workspace-snapshot.js';
import { assertRecordFormUnchanged, captureRecordFormBaseline, noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

export const PLANNING_CASH_FLOW_KEY = 'pfo-os.cash-flow.v1';
export const PLANNING_BUDGETS_KEY = 'pfo-os.cash-flow-budgets.v1';

// Goals / budget / cash-flow planning section (workstream K). All figures
// delegate to the canonical analytics engine in integer paise. Saved goals
// and budgets already persist via workspace backup; forecast rules are
// derived only from cash-flow entries the user explicitly tagged recurring
// in the latest recorded month, and are labelled as such.

export function rupeesToPaiseExact(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    const paise = Math.round(amount * 100);
    // Safe-integer only: an unsafe paise value would be refused by the
    // analytics engine and take the whole plan down with it.
    return Number.isSafeInteger(paise) && Math.abs(amount * 100 - paise) < 1e-6 ? paise : null;
}

/**
 * Saved goals, fail closed. readSavedGoals returns { ok, records };
 * treating that object as the records array (the previous bug) made
 * every render throw and every allocation save fail, and falling back
 * to [] on !ok would let a save overwrite unreadable goals.
 */
export function loadSavedGoalsOrThrow(storage) {
    const result = readSavedGoals(storage);
    if (!result.ok) {
        throw new Error('Saved goals could not be validated and were left untouched. '
            + 'Restore a valid workspace backup before editing allocations.');
    }
    return result.records;
}

/** Cash-flow entries, fail closed: never append onto unreadable data. */
export function loadCashFlowEntriesOrThrow(storage) {
    const raw = storage.getItem(PLANNING_CASH_FLOW_KEY);
    if (raw === null) return [];
    try {
        return validateCashFlowEntries(readStoredJson(storage, PLANNING_CASH_FLOW_KEY, []));
    } catch {
        throw new Error('Saved cash-flow data could not be validated and was left untouched. '
            + 'Restore a valid backup before recording a forecast rule.');
    }
}

/** Saved budgets, fail closed instead of silently reading as none. */
export function loadBudgetsOrThrow(storage) {
    const raw = storage.getItem(PLANNING_BUDGETS_KEY);
    if (raw === null) return [];
    try {
        return validateCashFlowBudgets(readStoredJson(storage, PLANNING_BUDGETS_KEY, []));
    } catch {
        throw new Error('Saved budget data could not be validated and was left untouched.');
    }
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

function formatPaise(paise) {
    return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function renderPlanningSummary(documentRef, storage, now = new Date()) {
    const host = documentRef.querySelector('#planning-summary');
    if (!host) return;
    host.replaceChildren();
    const asOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const lines = [];

    let goals = [];
    let goalsAvailable = true;
    try {
        goals = loadSavedGoalsOrThrow(storage);
    } catch (error) {
        goalsAvailable = false;
        lines.push(`Goals: unavailable — ${error instanceof Error ? error.message : 'saved goals failed validation.'}`);
    }
    const { inputs, warnings, sourceBalancesPaise } = goalPlanInputs(goals);
    if (!goalsAvailable) {
        // Already stated above; never present unreadable goals as none.
    } else if (inputs.length === 0) {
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

    let savedBudgets = null;
    try {
        savedBudgets = loadBudgetsOrThrow(storage);
    } catch (error) {
        lines.push(`Budget ${asOfMonth}: unavailable — ${error instanceof Error ? error.message : 'saved budgets failed validation.'}`);
    }
    let savedEntries = null;
    try {
        savedEntries = loadCashFlowEntriesOrThrow(storage);
    } catch (error) {
        lines.push(`Cash flow: unavailable — ${error instanceof Error ? error.message : 'saved cash-flow data failed validation.'}`);
    }
    // Sub-paise amounts cannot enter the integer-paise engine; exclude
    // them loudly instead of silently dropping a budget or an actual.
    const monthBudgets = (savedBudgets ?? []).filter((budget) => budget.month === asOfMonth);
    const budgets = monthBudgets
        .map((budget) => ({ category: budget.category, limitPaise: rupeesToPaiseExact(budget.amount) }))
        .filter((budget) => budget.limitPaise !== null && budget.limitPaise > 0);
    if (budgets.length < monthBudgets.length) {
        lines.push(`Budget ${asOfMonth}: warning — ${monthBudgets.length - budgets.length} saved budget(s) `
            + 'are not exact to paise and were excluded from this comparison.');
    }
    const entries = (savedEntries ?? [])
        .map((entry) => ({ ...entry, amountPaise: rupeesToPaiseExact(entry.amount) }))
        .filter((entry) => entry.amountPaise !== null && entry.amountPaise > 0);
    if (savedEntries !== null && entries.length < savedEntries.length) {
        const excluded = savedEntries.length - entries.length;
        lines.push(`Cash flow: warning — ${excluded} saved entr${excluded === 1 ? 'y is' : 'ies are'} `
            + `not exact to paise and ${excluded === 1 ? 'was' : 'were'} excluded `
            + 'from budget actuals and the forecast.');
    }
    const budget = analyzeBudgetVsActual({ month: asOfMonth, budgets, entries });
    if (savedBudgets === null) {
        // Already stated above; never present unreadable budgets as none.
    } else if (!budget.available) {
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
    if (savedEntries === null) {
        lines.push('Cash-flow forecast: unavailable — saved cash-flow data could not be validated.');
    } else if (!forecast.available) {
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

// Wave O2: allocations as last rendered, for remove actions. The
// remove handler fresh-reads goals, so without this a stale row
// would remove an allocation another tab changed since render.
const renderedAllocationBaselines = new Map();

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
            renderedAllocationBaselines.set(goal.id + '|' + allocation.sourceId,
                captureRecordFormBaseline(allocation));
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
    // Same boundary as the goal tracker: private data is read and
    // written only on loopback in the private workspace. The sample
    // workspace must not surface (or mutate) saved goals/budgets.
    const planningAllowed = () => isPrivateWorkspaceAllowed(window.location.hostname)
        && document.querySelector('#workspace-label')?.textContent.includes('PRIVATE') === true;
    const requirePlanningAllowed = () => {
        if (!planningAllowed()) {
            throw new Error('Switch to the loopback-only private workspace to use the goals, budget and cash-flow plan.');
        }
    };
    const setFormsEnabled = (enabled) => {
        for (const selector of ['#planning-rule-form', '#planning-allocation-form']) {
            document.querySelector(selector)?.querySelectorAll('input, select, button')
                .forEach((control) => { control.disabled = !enabled; });
        }
    };
    const run = () => {
        const host = document.querySelector('#planning-summary');
        if (!planningAllowed()) {
            setFormsEnabled(false);
            if (host) {
                host.replaceChildren();
                const item = document.createElement('li');
                item.textContent = 'Goals, budget and cash-flow plan is available only in the loopback-only private workspace.';
                host.append(item);
            }
            renderAllocationControls(document, []);
            return;
        }
        setFormsEnabled(true);
        try {
            renderPlanningSummary(document, window.localStorage);
        } catch {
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
        try { requirePlanningAllowed(); action(event); } catch (error) {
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
        // Validated load first: appending onto corrupt or invalid saved
        // entries would destroy or entrench them. The combined ledger
        // is re-validated before anything is written.
        noteCollectionBaseline(window.localStorage, PLANNING_CASH_FLOW_KEY);
        const entries = validateCashFlowEntries([...loadCashFlowEntriesOrThrow(window.localStorage), entry]);
        writeCollectionGuarded(window.localStorage, PLANNING_CASH_FLOW_KEY, JSON.stringify(entries), 'Cash-flow transactions');
        event.target.reset();
        message(`Recorded ${entry.category} rule ${entry.description}; it is a recurring cash-flow entry from ${entry.date}.`);
        // cashflow-restored makes the cash-flow editor reload from
        // storage; cashflow-updated refreshes health/autosave listeners.
        window.dispatchEvent(new Event('pfo:cashflow-restored'));
        window.dispatchEvent(new Event('pfo:cashflow-updated'));
        announceWorkspaceUpdated(window, [PLANNING_CASH_FLOW_KEY]);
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
        noteCollectionBaseline(window.localStorage, GOALS_STORAGE_KEY);
        const goals = applyLinkedAllocation(loadSavedGoalsOrThrow(window.localStorage),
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
        announceWorkspaceUpdated(window, [GOALS_STORAGE_KEY]);
    }));
    document.querySelector('#planning-allocation-rows')?.addEventListener('click', guard((event) => {
        const button = event.target.closest('[data-allocation-goal]');
        if (!button) return;
        noteCollectionBaseline(window.localStorage, GOALS_STORAGE_KEY);
        const currentGoals = loadSavedGoalsOrThrow(window.localStorage);
        const currentAllocation = currentGoals
            .find((goal) => goal.id === button.dataset.allocationGoal)
            ?.linkedAllocations?.find((allocation) => allocation.sourceId.trim()
                === button.dataset.allocationSource.trim()) ?? null;
        assertRecordFormUnchanged(
            renderedAllocationBaselines.get(button.dataset.allocationGoal + '|' + button.dataset.allocationSource),
            currentAllocation, 'This linked allocation');
        const goals = removeLinkedAllocation(currentGoals,
            button.dataset.allocationGoal, button.dataset.allocationSource);
        if (!saveSavedGoals(window.localStorage, goals)) {
            throw new Error('Allocation removal failed goal validation and was not saved.');
        }
        announceWorkspaceUpdated(window, [GOALS_STORAGE_KEY]);
    }));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
    onWorkspaceUpdated([PLANNING_CASH_FLOW_KEY, PLANNING_BUDGETS_KEY, GOALS_STORAGE_KEY], run);
    // Budget/entry CRUD in the cash-flow editor announces only this
    // event; without it the plan summary went stale until reload.
    window.addEventListener('pfo:cashflow-updated', run);
}
