import { describe, expect, it } from 'vitest';
import {
    compareFireSimulationScenarios,
    fireSensitivityTable,
    requiredMonthlyContributionForFire,
    simulateFireLifecycle,
    simulateFireMonteCarlo,
    type FireSimulationInput,
} from '../src/FireSimulator.js';

const base: FireSimulationInput = {
    asOfDate: '2026-12-19',
    currentAgeYears: 40,
    investableAssetsPaise: 0,
    illiquidAssetsPaise: 50_00_000_00,
    liabilitiesPaise: 10_00_000_00,
    monthlyContributionPaise: 1_00_000_00, // ₹1,00,000/month
    annualContributionGrowthRate: 0,
    expectedAnnualReturn: 0,
    annualInflationRate: 0,
    monthlyExpensesTodayPaise: 50_000_00, // ₹50,000/month
    withdrawalRate: 0.04,
    targetAgeYears: 50,
    lifeExpectancyAgeYears: 80,
};

describe('simulateFireLifecycle', () => {
    it('exact zero-return fixture: target ₹1.5cr reached in 150 months when target age allows', () => {
        const r = simulateFireLifecycle({ ...base, targetAgeYears: 55 });
        expect(r.targetCorpusTodayPaise).toBe(1_50_00_000_00);
        expect(r.monthsToFinancialIndependence).toBe(150);
        expect(r.financialIndependenceAgeYears).toBe(52.5);
        expect(r.reachedByTargetAge).toBe(true);
        expect(r.balanceAtTargetAgePaise).toBeGreaterThan(0);
        expect(r.netWorthPaise).toBe(40_00_000_00);
        expect(r.disclaimer).toContain('not a forecast');
    });

    it('never-FI plan: accumulation ends at target age, then withdrawal depletes', () => {
        // ₹1L/mo for 120 months to target age 50 = ₹1.2cr < ₹1.5cr target,
        // so FI is never reached. Contributions must stop at the target
        // age (not run to life expectancy) and ₹50k/mo withdrawal from
        // ₹1.2cr exhausts the balance 241 months later (age ~70.1).
        const r = simulateFireLifecycle(base);
        expect(r.monthsToFinancialIndependence).toBeNull();
        expect(r.financialIndependenceDate).toBeNull();
        expect(r.reachedByTargetAge).toBe(false);
        expect(r.balanceAtTargetAgePaise).toBe(1_20_00_000_00);
        expect(r.totalContributionsPaise).toBe(1_20_00_000_00);
        expect(r.totalWithdrawalsPaise).toBe(241 * 50_000_00);
        expect(r.depletionAgeYears).toBeCloseTo(40 + 361 / 12, 10);
        expect(r.balanceAtLifeExpectancyPaise).toBe(-50_000_00);
        const postTargetRows = r.rows.filter((row) => row.monthsElapsed > 120);
        expect(postTargetRows.length).toBeGreaterThan(0);
        expect(postTargetRows.every((row) => row.phase === 'withdrawal')).toBe(true);
        expect(postTargetRows.every((row) => row.contributionsPaise === 0)).toBe(true);
        expect(postTargetRows.every((row) => row.withdrawalsPaise > 0)).toBe(true);
    });

    it('withdrawal phase depletes deterministically at zero return', () => {
        // FI at 150mo with ₹1.5cr; withdraw ₹50k/mo -> 301st withdrawal
        // takes the balance negative at month 451, age ~77.6.
        const r = simulateFireLifecycle({ ...base, targetAgeYears: 55 });
        expect(r.depletionAgeYears).toBeGreaterThan(77);
        expect(r.depletionAgeYears).toBeLessThan(78.5);
    });

    it('contribution growth and events change outcome in expected direction', () => {
        const grown = simulateFireLifecycle({ ...base, annualContributionGrowthRate: 0.1 });
        expect(grown.monthsToFinancialIndependence).not.toBeNull();
        expect(grown.monthsToFinancialIndependence ?? Infinity).toBeLessThanOrEqual(120);
        const purchase = simulateFireLifecycle({
            ...base,
            events: [{ id: 'car', label: 'Car', kind: 'major-purchase', startMonth: 12, amountPaise: 12_00_000_00 }],
        });
        // ₹1.2cr of contributions minus the ₹12L purchase never reaches
        // the ₹1.5cr target by the target age, and withdrawal after it
        // only draws the balance down.
        expect(purchase.monthsToFinancialIndependence).toBeNull();
        expect(purchase.balanceAtTargetAgePaise).toBe(1_08_00_000_00);
        expect(purchase.depletionAgeYears).not.toBeNull();
        const chit = simulateFireLifecycle({
            ...base,
            events: [{ id: 'chit', label: 'Chit redirect', kind: 'chit-redirect', startMonth: 0, amountPaise: 50_000_00, durationMonths: 100 }],
        });
        expect(chit.monthsToFinancialIndependence).toBe(100);
        const loan = simulateFireLifecycle({
            ...base,
            events: [{ id: 'emi', label: 'Loan EMI', kind: 'loan-emi', startMonth: 0, amountPaise: 50_000_00, durationMonths: 120 }],
        });
        // Net +₹50k/mo to the target age = ₹60L, never FI; withdrawal
        // of ₹50k/mo then depletes it at month 241 (age ~60.1).
        expect(loan.monthsToFinancialIndependence).toBeNull();
        expect(loan.balanceAtTargetAgePaise).toBe(60_00_000_00);
        expect(loan.depletionAgeYears).toBeCloseTo(40 + 241 / 12, 10);
        const sale = simulateFireLifecycle({
            ...base,
            events: [{ id: 'flat', label: 'Property sale', kind: 'property-sale', startMonth: 0, amountPaise: 1_50_00_000_00 }],
        });
        expect(sale.monthsToFinancialIndependence).toBe(1);
    });

    it('inflation raises target corpus; return assumption is caller-supplied', () => {
        const r = simulateFireLifecycle({ ...base, annualInflationRate: 0.06, expectedAnnualReturn: 0.1 });
        expect(r.targetCorpusAtTargetAgePaise).toBeGreaterThan(r.targetCorpusTodayPaise);
        expect(() => simulateFireLifecycle({ ...base, expectedAnnualReturn: Number.NaN })).toThrow(RangeError);
        expect(() => simulateFireLifecycle({ ...base, monthlyExpensesTodayPaise: 0 })).toThrow(RangeError);
        expect(() => simulateFireLifecycle({
            ...base,
            events: [{ id: 'x', label: 'X', kind: 'loan-emi', startMonth: 0, amountPaise: 100 }],
        })).toThrow(RangeError);
    });

    it('required monthly contribution solves exactly at zero return', () => {
        // Need ₹1.5cr in 120 months from 0 -> ₹1,25,000/month
        expect(requiredMonthlyContributionForFire(base)).toBe(1_25_000_00);
        expect(requiredMonthlyContributionForFire({ ...base, investableAssetsPaise: 2_00_00_000_00 })).toBe(0);
    });

    it('sensitivity and scenarios are labelled, unranked, directional', () => {
        const rows = fireSensitivityTable(
            { ...base, expectedAnnualReturn: 0.08, annualInflationRate: 0.05 },
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 },
        );
        expect(rows[0].label).toContain('Base');
        const retUp = rows.find((r) => r.label.startsWith('Return +'));
        const retDown = rows.find((r) => r.label.startsWith('Return -'));
        expect(retUp?.balanceAtTargetAgePaise).toBeGreaterThan(retDown?.balanceAtTargetAgePaise ?? Infinity);
        const scenarios = compareFireSimulationScenarios(base, [
            { id: 'a', name: 'My low case', expectedAnnualReturn: 0.04, annualInflationRate: 0.06 },
            { id: 'b', name: 'My high case', expectedAnnualReturn: 0.11, annualInflationRate: 0.04 },
        ]);
        expect(scenarios.map((s) => s.name)).toEqual(['My low case', 'My high case']);
        expect(scenarios[1].result.balanceAtTargetAgePaise)
            .toBeGreaterThan(scenarios[0].result.balanceAtTargetAgePaise);
    });

    it('Monte Carlo is deterministic for a seed and needs explicit volatility', () => {
        const input = { ...base, expectedAnnualReturn: 0.09, annualInflationRate: 0.05 };
        const a = simulateFireMonteCarlo(input, { trials: 100, seed: 42, annualVolatility: 0.15 });
        const b = simulateFireMonteCarlo(input, { trials: 100, seed: 42, annualVolatility: 0.15 });
        expect(a).toEqual(b);
        expect(a.survivedShare).toBeGreaterThanOrEqual(0);
        expect(a.survivedShare).toBeLessThanOrEqual(1);
        const zeroVol = simulateFireMonteCarlo(input, { trials: 10, seed: 1, annualVolatility: 0 });
        expect(zeroVol.medianBalanceAtLifeExpectancyPaise)
            .toBe(simulateFireLifecycle(input).balanceAtLifeExpectancyPaise);
        expect(() => simulateFireMonteCarlo(input, { trials: 10, seed: 1, annualVolatility: -1 }))
            .toThrow(RangeError);
    });

    it('unknown event kind and one-off duration are refused, not ignored or repeated', () => {
        expect(() => simulateFireLifecycle({
            ...base,
            events: [{
                id: 'mystery', label: 'Mystery', kind: 'lottery-win',
                startMonth: 0, amountPaise: 100,
            } as unknown as NonNullable<FireSimulationInput['events']>[number]],
        })).toThrow(/unknown kind/);
        // A property sale with a 12-month duration must not silently
        // credit the sale price twelve times.
        expect(() => simulateFireLifecycle({
            ...base,
            events: [{
                id: 'flat', label: 'Property sale', kind: 'property-sale',
                startMonth: 0, amountPaise: 1_00_000_00, durationMonths: 12,
            }],
        })).toThrow(/durationMonths is not allowed for one-off/);
        expect(() => simulateFireLifecycle({
            ...base,
            events: [{
                id: 'gift', label: 'Gift', kind: 'one-off-inflow',
                startMonth: 0, amountPaise: 100, durationMonths: 1,
            }],
        })).toThrow(/durationMonths is not allowed for one-off/);
    });

    it('Monte Carlo: a negative-balance plan never reports survivedShare 1', () => {
        // No assets, no contributions: withdrawal from the target age
        // drives every path negative immediately.
        const broke: FireSimulationInput = { ...base, monthlyContributionPaise: 0 };
        const deterministic = simulateFireLifecycle(broke);
        expect(deterministic.monthsToFinancialIndependence).toBeNull();
        expect(deterministic.depletionAgeYears).toBeCloseTo(40 + 121 / 12, 10);
        expect(deterministic.balanceAtLifeExpectancyPaise).toBeLessThan(0);
        const mc = simulateFireMonteCarlo(broke, { trials: 50, seed: 7, annualVolatility: 0.15 });
        expect(mc.survivedShare).toBe(0);
        expect(mc.medianBalanceAtLifeExpectancyPaise).toBeLessThan(0);
        // Same for a plan driven negative during accumulation by an EMI
        // larger than the contribution.
        const emi = simulateFireMonteCarlo({
            ...base,
            events: [{
                id: 'emi', label: 'Loan EMI', kind: 'loan-emi',
                startMonth: 0, amountPaise: 2_00_000_00, durationMonths: 480,
            }],
        }, { trials: 50, seed: 7, annualVolatility: 0.15 });
        expect(emi.survivedShare).toBe(0);
    });

    it('negative balance at the simulation cap is depletion, not survival', () => {
        // Target age beyond the 1200-month cap: withdrawal never starts
        // inside the run, but a negative ending balance still depletes.
        const r = simulateFireLifecycle({
            ...base,
            currentAgeYears: 0,
            targetAgeYears: 110,
            lifeExpectancyAgeYears: 120,
            monthlyContributionPaise: 0,
            events: [{
                id: 'debt', label: 'Debt', kind: 'one-off-outflow',
                startMonth: 0, amountPaise: 1_00_000_00,
            }],
        });
        expect(r.balanceAtLifeExpectancyPaise).toBeLessThan(0);
        expect(r.depletionAgeYears).toBe(100);
        const mc = simulateFireMonteCarlo({
            ...base,
            currentAgeYears: 0,
            targetAgeYears: 110,
            lifeExpectancyAgeYears: 120,
            monthlyContributionPaise: 0,
            events: [{
                id: 'debt', label: 'Debt', kind: 'one-off-outflow',
                startMonth: 0, amountPaise: 1_00_000_00,
            }],
        }, { trials: 10, seed: 3, annualVolatility: 0 });
        expect(mc.survivedShare).toBe(0);
    });
});
