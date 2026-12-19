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
    it('exact zero-return fixture: target ₹1.5cr reached in 150 months', () => {
        const r = simulateFireLifecycle(base);
        expect(r.targetCorpusTodayPaise).toBe(1_50_00_000_00);
        expect(r.monthsToFinancialIndependence).toBe(150);
        expect(r.financialIndependenceAgeYears).toBe(52.5);
        expect(r.reachedByTargetAge).toBe(false); // target age 50 = 120 months
        expect(r.balanceAtTargetAgePaise).toBe(1_20_00_000_00);
        expect(r.netWorthPaise).toBe(40_00_000_00);
        expect(r.disclaimer).toContain('not a forecast');
    });

    it('withdrawal phase depletes deterministically at zero return', () => {
        // FI at 150mo with ₹1.5cr; withdraw ₹50k/mo -> 300 months -> age 77.5 depletion
        const r = simulateFireLifecycle(base);
        expect(r.depletionAgeYears).toBeGreaterThan(77);
        expect(r.depletionAgeYears).toBeLessThan(78.5);
    });

    it('contribution growth and events change outcome in expected direction', () => {
        const grown = simulateFireLifecycle({ ...base, annualContributionGrowthRate: 0.1 });
        expect(grown.monthsToFinancialIndependence).not.toBeNull();
        expect(grown.monthsToFinancialIndependence ?? Infinity).toBeLessThan(150);
        const purchase = simulateFireLifecycle({
            ...base,
            events: [{ id: 'car', label: 'Car', kind: 'major-purchase', startMonth: 12, amountPaise: 12_00_000_00 }],
        });
        expect(purchase.monthsToFinancialIndependence).toBe(162);
        const chit = simulateFireLifecycle({
            ...base,
            events: [{ id: 'chit', label: 'Chit redirect', kind: 'chit-redirect', startMonth: 0, amountPaise: 50_000_00, durationMonths: 100 }],
        });
        expect(chit.monthsToFinancialIndependence).toBe(100);
        const loan = simulateFireLifecycle({
            ...base,
            events: [{ id: 'emi', label: 'Loan EMI', kind: 'loan-emi', startMonth: 0, amountPaise: 50_000_00, durationMonths: 120 }],
        });
        expect(loan.monthsToFinancialIndependence).not.toBeNull();
        expect(loan.monthsToFinancialIndependence ?? 0).toBeGreaterThan(150);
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
});
