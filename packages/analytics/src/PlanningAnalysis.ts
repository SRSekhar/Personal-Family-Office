/**
 * Goals, budgeting and cash-flow planning (Mission 10+ workstream K).
 *
 * Deterministic, integer-paise, caller-supplied inputs only. No return,
 * inflation, income or recurrence assumption is invented: a goal's required
 * contribution is plain arithmetic (remaining / months, rounded up to the
 * paise), budget actuals come only from supplied entries, and the forecast
 * applies only explicit recurring rules the caller provides (income,
 * expense, loan EMI, SIP). Missing data yields an explicit unavailable
 * reason, never a fabricated zero presented as fact.
 */

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function requireMonth(value: string, label: string): number {
    if (typeof value !== 'string' || !MONTH_PATTERN.test(value)) {
        throw new RangeError(`${label} must be a YYYY-MM month.`);
    }
    return Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
}

function monthLabel(index: number): string {
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function requirePaise(value: number, label: string, allowZero: boolean): void {
    if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
        throw new RangeError(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} integer paise amount.`);
    }
}

function requireId(value: string, label: string): void {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
}

// ---------------------------------------------------------------- goals

export interface GoalAllocation {
    /** Linked account/asset identifier the allocation is drawn from. */
    readonly sourceId: string;
    readonly label: string;
    readonly allocatedPaise: number;
}

export interface GoalPlanInput {
    readonly id: string;
    readonly name: string;
    readonly targetPaise: number;
    /** Deadline month, YYYY-MM. */
    readonly deadlineMonth: string;
    readonly allocations: readonly GoalAllocation[];
    /** Caller's planned monthly contribution; absent means unknown, not zero. */
    readonly plannedMonthlyPaise?: number;
}

export type GoalPlanStatus = 'complete' | 'on-track' | 'shortfall' | 'overdue' | 'unknown-plan';

export interface GoalPlan {
    readonly id: string;
    readonly name: string;
    readonly targetPaise: number;
    readonly currentPaise: number;
    readonly remainingPaise: number;
    /** current / target, not capped. */
    readonly progressFraction: number;
    readonly monthsRemaining: number;
    /** Exact ceil(remaining / months); null when complete (0) or overdue. */
    readonly requiredMonthlyPaise: number | null;
    readonly plannedMonthlyPaise: number | null;
    readonly status: GoalPlanStatus;
    readonly allocations: readonly GoalAllocation[];
    readonly warnings: readonly string[];
}

export interface GoalPlansResult {
    readonly asOfMonth: string;
    readonly goals: readonly GoalPlan[];
    readonly totalTargetPaise: number;
    readonly totalCurrentPaise: number;
    readonly totalRequiredMonthlyPaise: number;
    readonly warnings: readonly string[];
}

/**
 * Goal progress from linked allocations. When `sourceBalancesPaise` is
 * supplied, allocations across all goals from one source may not exceed
 * that source's balance (double-count guard, fail closed). Without it,
 * each linked source is flagged balance-not-verified.
 */
export function analyzeGoalPlans(input: {
    readonly asOfMonth: string;
    readonly goals: readonly GoalPlanInput[];
    readonly sourceBalancesPaise?: Readonly<Record<string, number>>;
}): GoalPlansResult {
    const asOf = requireMonth(input.asOfMonth, 'As-of month');
    if (!Array.isArray(input.goals)) {throw new TypeError('Goals must be an array.');}
    const seen = new Set<string>();
    const allocatedBySource = new Map<string, number>();
    const warnings: string[] = [];
    // Source identity is whitespace-insensitive: ' acct' and 'acct' are
    // the same source for the double-count guard (audit S3 finding 1).
    const sourceBalances = new Map<string, number>();
    if (input.sourceBalancesPaise !== undefined) {
        for (const [rawSourceId, balance] of Object.entries(input.sourceBalancesPaise)) {
            const sourceId = rawSourceId.trim();
            requireId(sourceId, 'Source balance id');
            requirePaise(balance, `Source balance ${sourceId}`, true);
            const existing = sourceBalances.get(sourceId);
            if (existing !== undefined && existing !== balance) {
                throw new RangeError(
                    `Conflicting balances supplied for source ${sourceId}; refusing to guess which is real.`
                );
            }
            sourceBalances.set(sourceId, balance);
        }
    }

    const goals = input.goals.map((goal: GoalPlanInput) => {
        requireId(goal.id, 'Goal id');
        if (seen.has(goal.id)) {throw new RangeError(`Duplicate goal id: ${goal.id}`);}
        seen.add(goal.id);
        requireId(goal.name, 'Goal name');
        requirePaise(goal.targetPaise, 'Goal target', false);
        if (goal.plannedMonthlyPaise !== undefined) {
            requirePaise(goal.plannedMonthlyPaise, 'Planned monthly contribution', true);
        }
        const deadline = requireMonth(goal.deadlineMonth, 'Goal deadline month');
        if (!Array.isArray(goal.allocations)) {throw new TypeError('Goal allocations must be an array.');}
        const goalWarnings: string[] = [];
        let current = 0;
        const allocations: GoalAllocation[] = [];
        for (const allocation of goal.allocations as readonly GoalAllocation[]) {
            requireId(allocation.sourceId, 'Allocation source id');
            requireId(allocation.label, 'Allocation label');
            requirePaise(allocation.allocatedPaise, 'Allocated amount', true);
            const sourceId = allocation.sourceId.trim();
            allocations.push({ ...allocation, sourceId, label: allocation.label.trim() });
            current += allocation.allocatedPaise;
            if (!Number.isSafeInteger(current)) {throw new RangeError('Goal current amount exceeds supported range.');}
            const allocatedTotal = (allocatedBySource.get(sourceId) ?? 0) + allocation.allocatedPaise;
            if (!Number.isSafeInteger(allocatedTotal)) {throw new RangeError('Allocated amount exceeds supported range.');}
            allocatedBySource.set(sourceId, allocatedTotal);
            if (!sourceBalances.has(sourceId)) {
                goalWarnings.push(`balance-not-verified:${sourceId}`);
            }
        }
        const remaining = Math.max(0, goal.targetPaise - current);
        const monthsRemaining = deadline - asOf;
        const complete = remaining === 0;
        const requiredMonthlyPaise = complete
            ? 0
            : monthsRemaining > 0 ? Math.ceil(remaining / monthsRemaining) : null;
        const planned = goal.plannedMonthlyPaise ?? null;
        const status: GoalPlanStatus = complete
            ? 'complete'
            : monthsRemaining <= 0
                ? 'overdue'
                : planned === null
                    ? 'unknown-plan'
                    : planned >= (requiredMonthlyPaise ?? 0) ? 'on-track' : 'shortfall';
        return {
            id: goal.id,
            name: goal.name,
            targetPaise: goal.targetPaise,
            currentPaise: current,
            remainingPaise: remaining,
            progressFraction: current / goal.targetPaise,
            monthsRemaining,
            requiredMonthlyPaise,
            plannedMonthlyPaise: planned,
            status,
            allocations,
            warnings: [...new Set(goalWarnings)]
        };
    });

    for (const [sourceId, allocated] of allocatedBySource) {
        const balance = sourceBalances.get(sourceId);
        if (balance !== undefined && allocated > balance) {
            throw new RangeError(
                `Allocations from ${sourceId} (${String(allocated)} paise) exceed its balance (${String(balance)} paise); refusing to double-count.`
            );
        }
    }
    if (goals.length === 0) {warnings.push('no-goals-recorded');}

    return {
        asOfMonth: input.asOfMonth,
        goals,
        totalTargetPaise: goals.reduce((sum, goal) => sum + goal.targetPaise, 0),
        totalCurrentPaise: goals.reduce((sum, goal) => sum + goal.currentPaise, 0),
        totalRequiredMonthlyPaise: goals.reduce((sum, goal) => sum + (goal.requiredMonthlyPaise ?? 0), 0),
        warnings
    };
}

// ---------------------------------------------------------------- budget

export interface BudgetLimit {
    readonly category: string;
    readonly limitPaise: number;
}

export interface BudgetEntry {
    readonly date: string;
    readonly type: 'income' | 'expense';
    readonly category: string;
    readonly amountPaise: number;
}

export interface BudgetCategoryRow {
    readonly category: string;
    readonly limitPaise: number;
    readonly actualPaise: number;
    readonly remainingPaise: number;
    readonly overBudget: boolean;
    /** actual / limit; limit is always positive. */
    readonly usedFraction: number;
}

export interface BudgetVsActualResult {
    readonly month: string;
    readonly available: boolean;
    readonly unavailableReason: string | null;
    readonly rows: readonly BudgetCategoryRow[];
    readonly totalLimitPaise: number;
    readonly totalActualPaise: number;
    /** Expense actuals in categories with no budget limit that month. */
    readonly unbudgetedActualPaise: number;
    readonly incomePaise: number;
    readonly entryCount: number;
}

/** Monthly budget vs actual from supplied entries only; nothing inferred. */
export function analyzeBudgetVsActual(input: {
    readonly month: string;
    readonly budgets: readonly BudgetLimit[];
    readonly entries: readonly BudgetEntry[];
}): BudgetVsActualResult {
    requireMonth(input.month, 'Budget month');
    if (!Array.isArray(input.budgets) || !Array.isArray(input.entries)) {
        throw new TypeError('Budgets and entries must be arrays.');
    }
    const limits = new Map<string, number>();
    for (const budget of input.budgets as readonly BudgetLimit[]) {
        requireId(budget.category, 'Budget category');
        requirePaise(budget.limitPaise, 'Budget limit', false);
        const key = budget.category.trim().toLocaleLowerCase('en-US');
        if (limits.has(key)) {throw new RangeError(`Duplicate budget category: ${budget.category}`);}
        limits.set(key, budget.limitPaise);
    }
    const actuals = new Map<string, number>();
    let incomePaise = 0;
    let entryCount = 0;
    for (const entry of input.entries as readonly BudgetEntry[]) {
        if (typeof entry.date !== 'string' || !DATE_PATTERN.test(entry.date)) {
            throw new RangeError('Budget entry date must be YYYY-MM-DD.');
        }
        requireId(entry.category, 'Entry category');
        requirePaise(entry.amountPaise, 'Entry amount', false);
        if (!['income', 'expense'].includes(entry.type)) {
            throw new RangeError('Entry type must be income or expense.');
        }
        if (entry.date.slice(0, 7) !== input.month) {continue;}
        entryCount += 1;
        if (entry.type === 'income') {
            incomePaise += entry.amountPaise;
        } else {
            const key = entry.category.trim().toLocaleLowerCase('en-US');
            actuals.set(key, (actuals.get(key) ?? 0) + entry.amountPaise);
        }
    }
    const displayCategory = new Map<string, string>();
    for (const budget of input.budgets as readonly BudgetLimit[]) {
        displayCategory.set(budget.category.trim().toLocaleLowerCase('en-US'), budget.category.trim());
    }
    const rows = [...limits.entries()].map(([key, limitPaise]) => {
        const actualPaise = actuals.get(key) ?? 0;
        return {
            category: displayCategory.get(key) ?? key,
            limitPaise,
            actualPaise,
            remainingPaise: limitPaise - actualPaise,
            overBudget: actualPaise > limitPaise,
            usedFraction: actualPaise / limitPaise
        };
    }).sort((a, b) => b.usedFraction - a.usedFraction || a.category.localeCompare(b.category));
    let unbudgetedActualPaise = 0;
    for (const [key, actual] of actuals) {
        if (!limits.has(key)) {unbudgetedActualPaise += actual;}
    }
    const available = limits.size > 0;
    return {
        month: input.month,
        available,
        unavailableReason: available ? null : 'no-budgets-recorded-for-month',
        rows,
        totalLimitPaise: rows.reduce((sum, row) => sum + row.limitPaise, 0),
        totalActualPaise: rows.reduce((sum, row) => sum + row.actualPaise, 0),
        unbudgetedActualPaise,
        incomePaise,
        entryCount
    };
}

// ---------------------------------------------------------------- forecast

export type CashFlowRuleKind = 'income' | 'expense' | 'emi' | 'sip';

export interface CashFlowRule {
    readonly id: string;
    readonly label: string;
    readonly kind: CashFlowRuleKind;
    readonly amountPaise: number;
    readonly startMonth: string;
    readonly endMonth?: string;
    /**
     * Caller-supplied annual growth (e.g. 0.05), applied every 12 months
     * from startMonth, rounded half-up to the paise. Absent = flat.
     */
    readonly annualGrowthRate?: number;
}

export interface CashFlowForecastMonth {
    readonly month: string;
    readonly incomePaise: number;
    readonly expensePaise: number;
    readonly emiPaise: number;
    readonly sipPaise: number;
    readonly netPaise: number;
    readonly cumulativePaise: number;
}

export interface CashFlowForecastResult {
    readonly available: boolean;
    readonly unavailableReason: string | null;
    readonly startMonth: string;
    readonly openingPaise: number;
    readonly months: readonly CashFlowForecastMonth[];
    readonly assumptions: readonly string[];
}

/**
 * Forecast from explicit recurring rules only. Recurrence is never inferred
 * from history here; the caller states each rule, its span and any growth.
 */
export function forecastCashFlow(input: {
    readonly startMonth: string;
    readonly monthCount: number;
    readonly openingPaise?: number;
    readonly rules: readonly CashFlowRule[];
}): CashFlowForecastResult {
    const start = requireMonth(input.startMonth, 'Forecast start month');
    if (!Number.isSafeInteger(input.monthCount) || input.monthCount < 1 || input.monthCount > 600) {
        throw new RangeError('Forecast month count must be an integer between 1 and 600.');
    }
    const openingPaise = input.openingPaise ?? 0;
    if (!Number.isSafeInteger(openingPaise)) {
        throw new RangeError('Opening balance must be integer paise.');
    }
    if (!Array.isArray(input.rules)) {throw new TypeError('Forecast rules must be an array.');}
    const seen = new Set<string>();
    const rules: Array<CashFlowRule & { ruleStart: number; ruleEnd: number; growth: number }> = input.rules.map((rule: CashFlowRule) => {
        requireId(rule.id, 'Rule id');
        if (seen.has(rule.id)) {throw new RangeError(`Duplicate rule id: ${rule.id}`);}
        seen.add(rule.id);
        requireId(rule.label, 'Rule label');
        if (!['income', 'expense', 'emi', 'sip'].includes(rule.kind)) {
            throw new RangeError('Rule kind must be income, expense, emi or sip.');
        }
        requirePaise(rule.amountPaise, 'Rule amount', false);
        const ruleStart = requireMonth(rule.startMonth, 'Rule start month');
        const ruleEnd = rule.endMonth === undefined
            ? Number.POSITIVE_INFINITY
            : requireMonth(rule.endMonth, 'Rule end month');
        if (ruleEnd < ruleStart) {throw new RangeError(`Rule ${rule.id} ends before it starts.`);}
        const growth = rule.annualGrowthRate ?? 0;
        if (!Number.isFinite(growth) || growth < -0.9 || growth > 2) {
            throw new RangeError('Annual growth rate must be finite and between -0.9 and 2.');
        }
        return { ...rule, kind: rule.kind, ruleStart, ruleEnd, growth };
    });

    const assumptions = [
        'Forecast applies only the explicit recurring rules supplied; no income, expense or growth is inferred.',
        'Growth, where supplied, compounds every 12 months from the rule start and rounds half-up to the paise.',
        'This is a deterministic projection of stated rules, not a prediction.'
    ];
    if (rules.length === 0) {
        return {
            available: false,
            unavailableReason: 'no-recurring-rules-recorded',
            startMonth: input.startMonth,
            openingPaise,
            months: [],
            assumptions
        };
    }

    let cumulative = openingPaise;
    const months: CashFlowForecastMonth[] = [];
    for (let offset = 0; offset < input.monthCount; offset += 1) {
        const index = start + offset;
        const totals: Record<CashFlowRuleKind, number> = { income: 0, expense: 0, emi: 0, sip: 0 };
        for (const rule of rules) {
            if (index < rule.ruleStart || index > rule.ruleEnd) {continue;}
            const years = Math.floor((index - rule.ruleStart) / 12);
            const amount = Math.round(rule.amountPaise * (1 + rule.growth) ** years);
            if (!Number.isSafeInteger(amount)) {throw new RangeError('Forecast amount exceeds supported range.');}
            totals[rule.kind] += amount;
        }
        const net = totals.income - totals.expense - totals.emi - totals.sip;
        cumulative += net;
        if (!Number.isSafeInteger(cumulative)) {throw new RangeError('Forecast cumulative exceeds supported range.');}
        months.push({
            month: monthLabel(index),
            incomePaise: totals.income,
            expensePaise: totals.expense,
            emiPaise: totals.emi,
            sipPaise: totals.sip,
            netPaise: net,
            cumulativePaise: cumulative
        });
    }
    return {
        available: true,
        unavailableReason: null,
        startMonth: input.startMonth,
        openingPaise,
        months,
        assumptions
    };
}
