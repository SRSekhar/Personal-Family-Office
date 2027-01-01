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
    // ₹10L of liabilities are deducted from investable assets, so the
    // opening simulated balance is -₹10L in every fixture below.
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
    it('exact zero-return fixture: target ₹1.5cr reached in 160 months when target age allows', () => {
        // Opening balance -₹10L (liabilities) + ₹1L/month must cover the
        // ₹1.5cr target plus the ₹10L liability: ₹1.6cr / ₹1L = 160 months.
        const r = simulateFireLifecycle({ ...base, targetAgeYears: 55 });
        expect(r.targetCorpusTodayPaise).toBe(1_50_00_000_00);
        expect(r.openingBalancePaise).toBe(-10_00_000_00);
        expect(r.liabilitiesPaise).toBe(10_00_000_00);
        expect(r.monthsToFinancialIndependence).toBe(160);
        expect(r.financialIndependenceAgeYears).toBeCloseTo(40 + 160 / 12, 10);
        expect(r.reachedByTargetAge).toBe(true);
        expect(r.balanceAtTargetAgePaise).toBeGreaterThan(0);
        expect(r.netWorthPaise).toBe(40_00_000_00);
        expect(r.disclaimer).toContain('not a forecast');
    });

    it('never-FI plan: accumulation ends at target age, then withdrawal depletes', () => {
        // ₹1L/mo for 120 months to target age 50 = ₹1.2cr, minus the
        // ₹10L liability deducted at the start = ₹1.1cr < ₹1.5cr target,
        // so FI is never reached. Contributions must stop at the target
        // age (not run to life expectancy) and ₹50k/mo withdrawal from
        // ₹1.1cr exhausts the balance 221 months later (age ~68.4).
        const r = simulateFireLifecycle(base);
        expect(r.monthsToFinancialIndependence).toBeNull();
        expect(r.financialIndependenceDate).toBeNull();
        expect(r.reachedByTargetAge).toBe(false);
        expect(r.balanceAtTargetAgePaise).toBe(1_10_00_000_00);
        expect(r.totalContributionsPaise).toBe(1_20_00_000_00);
        expect(r.totalWithdrawalsPaise).toBe(221 * 50_000_00);
        expect(r.depletionAgeYears).toBeCloseTo(40 + 341 / 12, 10);
        expect(r.balanceAtLifeExpectancyPaise).toBe(-50_000_00);
        const postTargetRows = r.rows.filter((row) => row.monthsElapsed > 120);
        expect(postTargetRows.length).toBeGreaterThan(0);
        expect(postTargetRows.every((row) => row.phase === 'withdrawal')).toBe(true);
        expect(postTargetRows.every((row) => row.contributionsPaise === 0)).toBe(true);
        expect(postTargetRows.every((row) => row.withdrawalsPaise > 0)).toBe(true);
    });

    it('withdrawal phase depletes deterministically at zero return', () => {
        // FI at 160mo with ₹1.5cr; withdraw ₹50k/mo -> 301st withdrawal
        // takes the balance negative at month 461, age ~78.4.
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
        // ₹1.2cr of contributions minus the ₹12L purchase and the ₹10L
        // liability never reaches the ₹1.5cr target by the target age,
        // and withdrawal after it only draws the balance down.
        expect(purchase.monthsToFinancialIndependence).toBeNull();
        expect(purchase.balanceAtTargetAgePaise).toBe(98_00_000_00);
        expect(purchase.depletionAgeYears).not.toBeNull();
        const chit = simulateFireLifecycle({
            ...base,
            events: [{ id: 'chit', label: 'Chit redirect', kind: 'chit-redirect', startMonth: 0, amountPaise: 50_000_00, durationMonths: 100 }],
        });
        // ₹1.5L/mo (contribution + chit) for 100 months = ₹1.5cr, minus
        // the ₹10L liability = ₹1.4cr; ₹1L/mo thereafter needs 10 more
        // months to reach the ₹1.5cr target.
        expect(chit.monthsToFinancialIndependence).toBe(110);
        const loan = simulateFireLifecycle({
            ...base,
            events: [{ id: 'emi', label: 'Loan EMI', kind: 'loan-emi', startMonth: 0, amountPaise: 50_000_00, durationMonths: 120 }],
        });
        // Net +₹50k/mo to the target age = ₹60L, minus the ₹10L
        // liability = ₹50L, never FI; withdrawal of ₹50k/mo then
        // depletes it at month 221 (age ~58.4).
        expect(loan.monthsToFinancialIndependence).toBeNull();
        expect(loan.balanceAtTargetAgePaise).toBe(50_00_000_00);
        expect(loan.depletionAgeYears).toBeCloseTo(40 + 221 / 12, 10);
        const sale = simulateFireLifecycle({
            ...base,
            events: [{ id: 'flat', label: 'Property sale', kind: 'property-sale', startMonth: 0, amountPaise: 1_50_00_000_00 }],
        });
        // Sale ₹1.5cr + first ₹1L contribution - ₹10L liability = ₹1.41cr
        // after month 1; ₹1L/mo needs 9 more months to reach ₹1.5cr.
        expect(sale.monthsToFinancialIndependence).toBe(10);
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
        // Need ₹1.5cr target + ₹10L liability in 120 months from 0
        // -> ceil(₹1.6cr / 120) = 13,333,334 paise/month. Debt-free it
        // would be exactly ₹1,25,000/month.
        expect(requiredMonthlyContributionForFire(base)).toBe(13_333_334);
        expect(requiredMonthlyContributionForFire({ ...base, liabilitiesPaise: 0 })).toBe(1_25_000_00);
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

    it('sensitivity rows carry absolute assumptions, symmetric inflation, no adverse/best labels', () => {
        const rows = fireSensitivityTable(
            { ...base, expectedAnnualReturn: 0.08, annualInflationRate: 0.05 },
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 },
        );
        expect(rows.map((r) => r.label)).toEqual([
            'Base assumptions (yours): return 8.00%, inflation 5.00%',
            'Return +1.00pp (to 9.00%)',
            'Return -1.00pp (to 7.00%)',
            'Inflation +1.00pp (to 6.00%)',
            'Inflation -1.00pp (to 4.00%)',
            'Contribution +10.00% (to 11000000 paise/month)',
            'Contribution -10.00% (to 9000000 paise/month)',
        ]);
        expect(rows.map((r) => r.label).join(' ')).not.toMatch(/adverse|best|worst/i);
        // One-at-a-time: each row moves exactly one assumption from base.
        for (const row of rows.slice(1)) {
            const moved = [
                row.expectedAnnualReturn !== 0.08,
                row.annualInflationRate !== 0.05,
                row.monthlyContributionPaise !== base.monthlyContributionPaise,
            ].filter(Boolean).length;
            expect(moved).toBe(1);
        }
        // Inflation below 0% is omitted, never clamped: asymmetry disclosed by absence + label set.
        const lowInflation = fireSensitivityTable(
            { ...base, annualInflationRate: 0.005 },
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 },
        );
        expect(lowInflation.some((r) => r.label.startsWith('Inflation -'))).toBe(false);
        expect(lowInflation.some((r) => r.label.startsWith('Inflation +'))).toBe(true);
        // Omission is disclosed in the result, not only by absence:
        // every row names the omitted variation and its would-be value.
        for (const row of lowInflation) {
            expect(row.omittedVariations).toEqual([
                'Inflation -1.00pp omitted: it would be -0.50% (below 0%); it was not clamped to 0%.',
            ]);
        }
        expect(rows.every((r) => r.omittedVariations.length === 0)).toBe(true);
        // A lowered return at/below -100% is likewise named, not clamped.
        const lowReturn = fireSensitivityTable(
            { ...base, expectedAnnualReturn: -0.995 },
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 },
        );
        expect(lowReturn.some((r) => r.label.startsWith('Return -'))).toBe(false);
        expect(lowReturn[0].omittedVariations.join(' '))
            .toMatch(/Return -1\.00pp omitted: it would be -100\.50% \(at or below -100%\)/);
        expect(() => fireSensitivityTable(base,
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 1.5 }))
            .toThrow(/contributionDeltaRate must be at most 1/);
        // Ending balance is flagged, not presented as a target-age balance:
        // age 0, target 110 (1320 months) exceeds the 1200-month cap.
        const capped = fireSensitivityTable(
            { ...base, currentAgeYears: 0, targetAgeYears: 110, lifeExpectancyAgeYears: 120,
                investableAssetsPaise: 1_50_00_000_00, illiquidAssetsPaise: 0, liabilitiesPaise: 0,
                monthlyContributionPaise: 0, monthlyExpensesTodayPaise: 100_00 },
            { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 },
        );
        expect(capped.every((r) => r.balanceAtTargetAgeIsEndingBalance)).toBe(true);
        expect(capped[0].simulationEndAgeYears).toBe(100);
        expect(rows.every((r) => !r.balanceAtTargetAgeIsEndingBalance)).toBe(true);
        // Truncation is flagged per row so a null depletion/FI age is
        // labelled "not depleted/reached by the cap age", never plain
        // "not depleted" (survival to life expectancy is unknown).
        expect(capped.every((r) => r.simulationTruncated)).toBe(true);
        expect(rows.every((r) => !r.simulationTruncated)).toBe(true);
    });

    it('Monte Carlo discloses model, seed inputs, percentile method and floor bias', () => {
        const input = { ...base, expectedAnnualReturn: 0.09, annualInflationRate: 0.05 };
        const mc = simulateFireMonteCarlo(input, { trials: 100, seed: 42, annualVolatility: 0.15 });
        expect(mc.seed).toBe(42);
        expect(mc.expectedAnnualReturn).toBe(0.09);
        expect(mc.annualInflationRate).toBe(0.05);
        expect(mc.returnModel).toMatch(/normal monthly returns/);
        // Arithmetic-vs-geometric is explicit: a CAGR-style return
        // assumption does not make the median path compound at it.
        expect(mc.returnModel).toMatch(/arithmetic mean/);
        expect(mc.returnModel).toMatch(/not geometric\/compound/);
        expect(mc.returnModel).toMatch(/volatility drag/);
        expect(mc.returnModel).toMatch(/median simulated path is expected to lag/);
        expect(mc.returnModel).toMatch(/floored at -99% per month/);
        expect(mc.returnModel).toMatch(/deterministic in every path/);
        expect(mc.percentileMethod).toMatch(/nearest-rank ceil\(0\.10 \* trials\)-th smallest/);
        expect(mc.tenthPercentileBalancePaise).toBeLessThanOrEqual(mc.medianBalanceAtLifeExpectancyPaise);
        expect(mc.totalMonthlyDraws).toBeGreaterThan(0);
        expect(mc.flooredMonthlyDraws).toBeLessThanOrEqual(mc.totalMonthlyDraws);
        // Extreme volatility (audit probe): the -99% floor binds and must
        // be counted and warned, not silently raise the effective mean.
        const extreme = simulateFireMonteCarlo(input, { trials: 50, seed: 7, annualVolatility: 3 });
        expect(extreme.flooredMonthlyDraws).toBeGreaterThan(0);
        expect(extreme.warnings.join(' ')).toMatch(/hit the -99%\/month floor/);
        expect(extreme.warnings.join(' ')).toMatch(/effective mean return/);
        // Single trial: median and 10th percentile are that path's ending balance.
        const single = simulateFireMonteCarlo(input, { trials: 1, seed: 5, annualVolatility: 0 });
        expect(single.medianBalanceAtLifeExpectancyPaise)
            .toBe(single.tenthPercentileBalancePaise);
        expect(single.flooredMonthlyDraws).toBe(0);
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

    it('liabilities move FI, depletion, solver and Monte Carlo, labelled', () => {
        // Audit probe: investable = target corpus ₹1.5cr, liabilities
        // ₹15cr (10x), no contributions. Previously FI at month 0 as if
        // debt-free; now the opening balance is ₹1.5cr - ₹15cr = -₹13.5cr.
        const indebted: FireSimulationInput = {
            ...base,
            investableAssetsPaise: 1_50_00_000_00,
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 150 * 10_00_000_00, // ₹15cr
            monthlyContributionPaise: 0,
        };
        const r = simulateFireLifecycle(indebted);
        expect(r.openingBalancePaise).toBe(-135 * 10_00_000_00); // -₹13.5cr
        expect(r.monthsToFinancialIndependence).toBeNull();
        expect(r.reachedByTargetAge).toBe(false);
        expect(r.balanceAtTargetAgePaise).toBe(-135 * 10_00_000_00);
        // Withdrawal from the target age (month 120) depletes at once.
        expect(r.depletionAgeYears).toBeCloseTo(40 + 121 / 12, 10);
        expect(r.warnings.join(' ')).toMatch(/Liabilities of \d+ paise are deducted/);
        expect(r.warnings.join(' ')).toMatch(/double-count/);
        expect(r.disclaimer).toMatch(/Liabilities are deducted/);
        // Debt-free twin: FI immediately, ₹50k/mo from ₹1.5cr depletes
        // on the 301st withdrawal (age ~65.1).
        const debtFree = simulateFireLifecycle({ ...indebted, liabilitiesPaise: 0 });
        expect(debtFree.monthsToFinancialIndependence).toBe(0);
        expect(debtFree.depletionAgeYears).toBeCloseTo(40 + 301 / 12, 10);
        expect(debtFree.warnings.join(' ')).not.toMatch(/Liabilities of/);
        // Solver: ₹10L of liabilities on a ₹1.5cr portfolio needs
        // ceil(₹10L / 120 months) = 833,334 paise/month; debt-free, 0.
        const solverInput = { ...indebted, liabilitiesPaise: 10_00_000_00 };
        expect(requiredMonthlyContributionForFire(solverInput)).toBe(833_334);
        expect(requiredMonthlyContributionForFire({ ...solverInput, liabilitiesPaise: 0 })).toBe(0);
        // Monte Carlo (zero volatility = deterministic path): ₹30L
        // investable, ₹10k/mo expenses (target corpus ₹30L), life 60.
        // Debt-free: withdraw ₹10k x 240 = ₹24L, ending ₹6L, survived.
        // With ₹20L liabilities: opening ₹10L < target, withdrawal from
        // age 50 exhausts it on the 101st withdrawal, survived share 0.
        const mcInput: FireSimulationInput = {
            ...base,
            investableAssetsPaise: 30_00_000_00,
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 0,
            monthlyContributionPaise: 0,
            monthlyExpensesTodayPaise: 10_000_00,
            lifeExpectancyAgeYears: 60,
        };
        const mcFree = simulateFireMonteCarlo(mcInput, { trials: 5, seed: 1, annualVolatility: 0 });
        expect(mcFree.survivedShare).toBe(1);
        expect(mcFree.medianBalanceAtLifeExpectancyPaise).toBe(6_00_000_00);
        const mcIndebted = simulateFireMonteCarlo(
            { ...mcInput, liabilitiesPaise: 20_00_000_00 },
            { trials: 5, seed: 1, annualVolatility: 0 },
        );
        expect(mcIndebted.survivedShare).toBe(0);
        expect(mcIndebted.medianBalanceAtLifeExpectancyPaise).toBe(-10_000_00);
        expect(mcIndebted.warnings.join(' ')).toMatch(/Liabilities of \d+ paise are deducted/);
        // A negative opening balance is not compounded at the portfolio
        // return: -₹10L at a 12% assumed return is still -₹10L at the
        // target age (no borrowing rate was supplied), and labelled.
        const negative = simulateFireLifecycle({
            ...base,
            illiquidAssetsPaise: 0,
            monthlyContributionPaise: 0,
            expectedAnnualReturn: 0.12,
        });
        expect(negative.balanceAtTargetAgePaise).toBe(-10_00_000_00);
        expect(negative.warnings.join(' ')).toMatch(/no return or borrowing cost/);
    });

    it('1200-month cap is flagged truncated with warnings; ages are bounded', () => {
        // Audit probe: age 0 to life expectancy 120 is a 1440-month
        // horizon. ₹100/mo expenses, ₹1.5cr, 0% return: after the 1200
        // simulated months the balance is ₹1.5cr - 1200 x ₹100, at age
        // 100 — not a balance at life expectancy 120.
        const long: FireSimulationInput = {
            ...base,
            currentAgeYears: 0,
            targetAgeYears: 50,
            lifeExpectancyAgeYears: 120,
            investableAssetsPaise: 1_50_00_000_00,
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 0,
            monthlyContributionPaise: 0,
            monthlyExpensesTodayPaise: 100_00,
        };
        const r = simulateFireLifecycle(long);
        expect(r.truncated).toBe(true);
        expect(r.horizonMonths).toBe(1440);
        expect(r.simulatedMonths).toBe(1200);
        expect(r.simulationEndAgeYears).toBe(100);
        expect(r.rows[r.rows.length - 1]?.ageYears).toBe(100);
        expect(r.balanceAtLifeExpectancyPaise).toBe(148_80_000_00);
        expect(r.depletionAgeYears).toBeNull();
        expect(r.warnings.join(' ')).toMatch(/truncated at the 1200-month cap/);
        expect(r.warnings.join(' ')).toMatch(/not a balance at life expectancy age 120/);
        expect(r.warnings.join(' ')).toMatch(/survival to life expectancy is unknown/);
        // Monte Carlo must not claim survival to life expectancy either:
        // the share is explicitly "not depleted by the simulation cap".
        const mc = simulateFireMonteCarlo(long, { trials: 5, seed: 1, annualVolatility: 0 });
        expect(mc.truncated).toBe(true);
        expect(mc.horizonMonths).toBe(1440);
        expect(mc.simulatedMonths).toBe(1200);
        expect(mc.simulationEndAgeYears).toBe(100);
        expect(mc.survivedShare).toBe(1);
        expect(mc.warnings.join(' ')).toMatch(/not depleted by the simulation cap, not by life expectancy/);
        // Target age beyond the cap: balanceAtTargetAgePaise is the
        // ending balance at the cap age, labelled as such.
        const beyondCap = simulateFireLifecycle({ ...long, targetAgeYears: 110 });
        expect(beyondCap.truncated).toBe(true);
        expect(beyondCap.balanceAtTargetAgePaise).toBe(148_80_000_00);
        expect(beyondCap.warnings.join(' ')).toMatch(
            /balanceAtTargetAgePaise is the ending balance at age 100/,
        );
        // A normal horizon is not truncated and carries no such warning.
        const normal = simulateFireLifecycle(base);
        expect(normal.truncated).toBe(false);
        expect(normal.horizonMonths).toBe(480);
        expect(normal.warnings.join(' ')).not.toMatch(/truncated/);
        // Ages are bounded at 120: life expectancy 200 is refused, not
        // silently simulated to the cap and mislabelled.
        expect(() => simulateFireLifecycle({ ...base, lifeExpectancyAgeYears: 200 }))
            .toThrow(/lifeExpectancyAgeYears.*at most 120/);
        expect(() => simulateFireLifecycle({ ...base, lifeExpectancyAgeYears: 121 }))
            .toThrow(/lifeExpectancyAgeYears.*at most 120/);
        expect(() => simulateFireLifecycle({ ...base, targetAgeYears: 121, lifeExpectancyAgeYears: 122 }))
            .toThrow(/targetAgeYears.*at most 120/);
    });

    it('chit redirect still arrives after FI and after the target age', () => {
        // Already FI (₹1.5cr = target), ₹10k/mo chit for 12 months:
        // previously identical to no chit. Now it offsets withdrawals:
        // net -₹40k/mo for 12 months, then -₹50k/mo; depletion moves
        // from the 301st to the 303rd month, ending at -₹30k.
        const alreadyFi: FireSimulationInput = {
            ...base,
            investableAssetsPaise: 1_50_00_000_00,
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 0,
            monthlyContributionPaise: 0,
            events: [{
                id: 'chit', label: 'Chit redirect', kind: 'chit-redirect',
                startMonth: 0, amountPaise: 10_000_00, durationMonths: 12,
            }],
        };
        const withChit = simulateFireLifecycle(alreadyFi);
        expect(withChit.monthsToFinancialIndependence).toBe(0);
        expect(withChit.totalContributionsPaise).toBe(1_20_000_00);
        expect(withChit.depletionAgeYears).toBeCloseTo(40 + 303 / 12, 10);
        expect(withChit.balanceAtLifeExpectancyPaise).toBe(-30_000_00);
        const withoutChit = simulateFireLifecycle({ ...alreadyFi, events: [] });
        expect(withoutChit.totalContributionsPaise).toBe(0);
        expect(withoutChit.depletionAgeYears).toBeCloseTo(40 + 301 / 12, 10);
        // Chit starting at the target age in a never-FI plan: ₹50k/mo
        // for 12 months exactly offsets ₹50k/mo withdrawal, so
        // depletion moves from month 121 to month 133.
        const lateChit = simulateFireLifecycle({
            ...base,
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 0,
            monthlyContributionPaise: 0,
            events: [{
                id: 'chit', label: 'Chit redirect', kind: 'chit-redirect',
                startMonth: 120, amountPaise: 50_000_00, durationMonths: 12,
            }],
        });
        expect(lateChit.totalContributionsPaise).toBe(6_00_000_00);
        expect(lateChit.depletionAgeYears).toBeCloseTo(40 + 133 / 12, 10);
    });

    it('impossible as-of dates are refused; month addition clamps, never rolls over', () => {
        for (const asOfDate of ['2026-02-31', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', 'junk']) {
            expect(() => simulateFireLifecycle({ ...base, asOfDate })).toThrow(/asOfDate.*calendar date/);
        }
        expect(() => simulateFireLifecycle(
            { ...base, asOfDate: null } as unknown as FireSimulationInput,
        )).toThrow(/asOfDate.*calendar date/);
        // 2024 is a leap year: Feb 29 is a real date.
        expect(() => simulateFireLifecycle({ ...base, asOfDate: '2024-02-29' })).not.toThrow();
        // FI in 1 month from Jan 31 is Feb 28 (2026), not Mar 3; FI in
        // 2 months is Mar 31 (clamped from the original day, not Mar 28).
        const nearFi: FireSimulationInput = {
            ...base,
            asOfDate: '2026-01-31',
            investableAssetsPaise: 149_00_000_00, // ₹1.49cr, target ₹1.5cr
            illiquidAssetsPaise: 0,
            liabilitiesPaise: 0,
        };
        const oneMonth = simulateFireLifecycle(nearFi);
        expect(oneMonth.monthsToFinancialIndependence).toBe(1);
        expect(oneMonth.financialIndependenceDate).toBe('2026-02-28');
        const twoMonths = simulateFireLifecycle({ ...nearFi, investableAssetsPaise: 148_00_000_00 });
        expect(twoMonths.monthsToFinancialIndependence).toBe(2);
        expect(twoMonths.financialIndependenceDate).toBe('2026-03-31');
        const leap = simulateFireLifecycle({ ...nearFi, asOfDate: '2024-01-31' });
        expect(leap.financialIndependenceDate).toBe('2024-02-29');
        const april = simulateFireLifecycle({ ...nearFi, asOfDate: '2026-03-31' });
        expect(april.financialIndependenceDate).toBe('2026-04-30');
    });
});
