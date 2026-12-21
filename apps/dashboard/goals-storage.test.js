import { describe, expect, it } from 'vitest';
import { isValidSavedGoal, readSavedGoals, saveSavedGoals } from './goals-storage.js';

function goal(overrides = {}) {
    return {
        id: 'goal-1',
        name: 'House deposit',
        targetAmount: 240000,
        currentAmount: 100000,
        targetDate: '2027-12-01',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        ...overrides,
    };
}

function memoryStorage() {
    const values = new Map();
    return {
        getItem(key) {
            return values.has(key) ? values.get(key) : null;
        },
        setItem(key, value) {
            values.set(key, value);
        },
    };
}

describe('saved goals with planning fields', () => {
    it('accepts a goal without planning fields', () => {
        expect(isValidSavedGoal(goal())).toBe(true);
    });

    it('accepts all four planning fields', () => {
        expect(
            isValidSavedGoal(
                goal({
                    priority: 'high',
                    monthlyContributionPaise: 10000,
                    annualContributionGrowthRate: 0.1,
                    ownerMemberId: 'member-1',
                }),
            ),
        ).toBe(true);
    });

    it('rejects an unknown priority', () => {
        expect(isValidSavedGoal(goal({ priority: 'urgent' }))).toBe(false);
    });

    it('rejects a fractional or negative monthly contribution', () => {
        expect(isValidSavedGoal(goal({ monthlyContributionPaise: 100.5 }))).toBe(false);
        expect(isValidSavedGoal(goal({ monthlyContributionPaise: -1 }))).toBe(false);
    });

    it('accepts a zero monthly contribution', () => {
        expect(isValidSavedGoal(goal({ monthlyContributionPaise: 0 }))).toBe(true);
    });

    it('rejects a non-finite or negative contribution growth rate', () => {
        expect(isValidSavedGoal(goal({ annualContributionGrowthRate: Number.NaN }))).toBe(false);
        expect(isValidSavedGoal(goal({ annualContributionGrowthRate: -0.1 }))).toBe(false);
    });

    it('rejects an empty owner member id', () => {
        expect(isValidSavedGoal(goal({ ownerMemberId: '  ' }))).toBe(false);
    });

    it('round-trips planning fields through local storage', () => {
        const storage = memoryStorage();
        const planned = goal({
            priority: 'medium',
            monthlyContributionPaise: 10000,
            annualContributionGrowthRate: 0.1,
            ownerMemberId: 'member-1',
        });
        expect(saveSavedGoals(storage, [planned])).toBe(true);
        const result = readSavedGoals(storage);
        expect(result.ok).toBe(true);
        expect(result.records).toEqual([planned]);
    });

    it('refuses to save a goal with an invalid planning field', () => {
        const storage = memoryStorage();
        expect(saveSavedGoals(storage, [goal({ priority: 'urgent' })])).toBe(false);
        expect(readSavedGoals(storage)).toEqual({ ok: true, records: [] });
    });
});

describe('linked allocation integrity', () => {
    it('rejects two allocations from the same source on one goal', () => {
        expect(isValidSavedGoal(goal({
            linkedAllocations: [
                { sourceId: 'acct', label: 'Account', allocatedPaise: 6000 },
                { sourceId: ' acct ', label: 'Account again', allocatedPaise: 6000 },
            ],
        }))).toBe(false);
    });

    it('rejects unsafe-integer paise amounts', () => {
        expect(isValidSavedGoal(goal({ monthlyContributionPaise: 2 ** 60 }))).toBe(false);
        expect(isValidSavedGoal(goal({
            linkedAllocations: [{ sourceId: 'acct', label: 'Account', allocatedPaise: 2 ** 60 }],
        }))).toBe(false);
        expect(isValidSavedGoal(goal({
            linkedAllocations: [{ sourceId: 'acct', label: 'Account', allocatedPaise: 1, sourceBalancePaise: 2 ** 60 }],
        }))).toBe(false);
    });
});

describe('saved goals sub-paise refusal (ruling 5B)', () => {
    it('refuses sub-paise target and current amounts', () => {
        expect(isValidSavedGoal(goal({ targetAmount: 240000.001 }))).toBe(false);
        expect(isValidSavedGoal(goal({ currentAmount: 100000.123 }))).toBe(false);
        expect(isValidSavedGoal(goal({ targetAmount: 240000.01, currentAmount: 0.29 }))).toBe(true);
    });
});
