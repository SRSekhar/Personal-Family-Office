import { persistJson, readJsonArray } from './storage.js';
import { isExactPaiseAmount } from './exact-paise.js';

export const GOALS_STORAGE_KEY = 'pfo-os.dashboard.goals.v1';

function isCalendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidSavedGoal(goal) {
    return Boolean(goal
        && typeof goal.id === 'string' && goal.id.trim()
        && typeof goal.name === 'string' && goal.name.trim() && goal.name.length <= 80
        && Number.isFinite(goal.targetAmount) && goal.targetAmount > 0 && isExactPaiseAmount(goal.targetAmount)
        && Number.isFinite(goal.currentAmount) && goal.currentAmount >= 0 && isExactPaiseAmount(goal.currentAmount)
        && Number.isFinite(goal.currentAmount / goal.targetAmount)
        && Number.isFinite(goal.targetAmount - Math.min(goal.currentAmount, goal.targetAmount))
        && isCalendarDate(goal.targetDate)
        && typeof goal.createdAt === 'string' && Number.isFinite(Date.parse(goal.createdAt))
        && typeof goal.updatedAt === 'string' && Number.isFinite(Date.parse(goal.updatedAt))
        && (goal.priority === undefined || ['high', 'medium', 'low'].includes(goal.priority))
        && (goal.monthlyContributionPaise === undefined
            || (Number.isSafeInteger(goal.monthlyContributionPaise) && goal.monthlyContributionPaise >= 0))
        && (goal.annualContributionGrowthRate === undefined
            || (typeof goal.annualContributionGrowthRate === 'number'
                && Number.isFinite(goal.annualContributionGrowthRate) && goal.annualContributionGrowthRate >= 0))
        && (goal.ownerMemberId === undefined
            || (typeof goal.ownerMemberId === 'string' && goal.ownerMemberId.trim() !== '' && goal.ownerMemberId.length <= 80))
        && (goal.linkedAllocations === undefined
            || (Array.isArray(goal.linkedAllocations) && goal.linkedAllocations.length <= 50
                && goal.linkedAllocations.every((allocation) => allocation
                    && typeof allocation.sourceId === 'string' && allocation.sourceId.trim() !== '' && allocation.sourceId.length <= 80
                    && typeof allocation.label === 'string' && allocation.label.trim() !== '' && allocation.label.length <= 80
                    && Number.isSafeInteger(allocation.allocatedPaise) && allocation.allocatedPaise >= 0
                    && (allocation.sourceBalancePaise === undefined
                        || (Number.isSafeInteger(allocation.sourceBalancePaise)
                            && allocation.sourceBalancePaise >= 0)))
                // One allocation per source per goal: a second row for the
                // same (trimmed) source would be summed into goal progress
                // while replace/remove-by-source assume uniqueness, which
                // is exactly the double-count the guard exists to prevent.
                && new Set(goal.linkedAllocations.map((allocation) => allocation.sourceId.trim())).size
                    === goal.linkedAllocations.length)));
}

export function readSavedGoals(storage) {
    const seenIds = new Set();
    const result = readJsonArray(storage, GOALS_STORAGE_KEY, (goal) => {
        if (!isValidSavedGoal(goal) || seenIds.has(goal.id)) return false;
        seenIds.add(goal.id);
        return true;
    });
    return result;
}

export function saveSavedGoals(storage, goals) {
    if (!Array.isArray(goals)) return false;
    const seenIds = new Set();
    for (const goal of goals) {
        if (!isValidSavedGoal(goal) || seenIds.has(goal.id)) return false;
        seenIds.add(goal.id);
    }
    return persistJson(storage, GOALS_STORAGE_KEY, goals, 'Saved goals');
}
