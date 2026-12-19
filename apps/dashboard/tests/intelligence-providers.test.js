import { describe, expect, it } from 'vitest';
import {
    corporateActionsProvider,
    drillDownFilter,
    familyWealthProvider,
    filterTransactionsForDrillDown,
    fireProvider,
    monthlyCashMovements,
    monthlyFireProgress,
    monthlyReportProvider,
    ownerDecisionsFromAlerts,
    performanceProvider,
    researchProvider,
    riskProvider,
    taxLotsProvider,
} from '../intelligence-providers.js';
import { buildIntelligenceCards } from '../financial-intelligence.js';

const asOf = new Date('2026-12-19T00:00:00Z');

describe('intelligence provider mappers (workstream P)', () => {
    it('performance: XIRR headline, unavailable reason carried', () => {
        const ready = performanceProvider({
            xirr: { value: 0.123, unavailableReason: null },
            cashFlowBasis: 'account-funding', valuationQuality: 'actual',
            assumptionsAndLimitations: [],
        }, asOf);
        expect(ready).toMatchObject({ state: 'ready', value: { kind: 'percent', amount: 0.123 }, basis: 'derived' });
        const missing = performanceProvider({
            xirr: { value: null, unavailableReason: 'no contributions' },
            valuationQuality: 'unavailable', assumptionsAndLimitations: [],
        }, asOf);
        expect(missing.state).toBe('unavailable');
        expect(missing.reason).toContain('no contributions');
    });

    it('tax lots: realised paise headline, assumption warning disclosed', () => {
        const provider = taxLotsProvider({
            summary: { realizedShortTermPaise: 10000, realizedLongTermPaise: 25000 },
            ruleSet: { status: 'assumption-requires-owner-confirmation' },
            warnings: [],
        }, asOf);
        expect(provider.value).toEqual({ kind: 'paise', amount: 35000 });
        expect(provider.warnings.join(' ')).toContain('not confirmed tax law');
    });

    it('corporate actions: unapplied count with named warnings', () => {
        const provider = corporateActionsProvider({
            unapplied: [{ type: 'rights', eventId: 'CORP-006' }],
        }, asOf);
        expect(provider.value).toEqual({ kind: 'count', amount: 1 });
        expect(provider.warnings[0]).toContain('CORP-006');
    });

    it('fire/research: honest empty, simulation/advisory labels enforced', () => {
        expect(fireProvider(null).state).toBe('empty');
        expect(fireProvider({ financialIndependenceDate: '2041-06', reachedByTargetAge: false }, asOf))
            .toMatchObject({ state: 'ready', basis: 'simulation' });
        expect(researchProvider(null).state).toBe('empty');
        expect(researchProvider({ advisoryOnly: false, headline: 'Buy' }, asOf).state).toBe('unavailable');
        expect(researchProvider({ advisoryOnly: true, headline: 'Cited summary' }, asOf).state).toBe('ready');
    });

    it('risk: warning count, unvalued holdings named', () => {
        const provider = riskProvider({
            holdingCount: 3, unavailableCount: 1, unavailableLabels: ['XYZ'],
            staleShare: 0, estimatedShare: 0,
            warnings: [{ message: 'Single-stock concentration above threshold.' }],
            historyUnavailableReason: 'Drawdown unavailable: fewer than 3 dated values.',
        }, asOf);
        expect(provider.state).toBe('ready');
        expect(provider.value.amount).toBe(3);
        expect(provider.warnings.join(' ')).toContain('XYZ');
        expect(riskProvider({ holdingCount: 0 }, asOf).state).toBe('empty');
    });

    it('family wealth: verified paise, unavailable metric fails closed', () => {
        const analysis = {
            asOf: '2026-12-19T00:00:00.000Z',
            family: {
                netWorthVerified: { value: 8500000, unavailableReason: null },
                netWorthIncludingEstimates: { value: 9000000, unavailableReason: null },
            },
        };
        const provider = familyWealthProvider(analysis);
        expect(provider).toMatchObject({ state: 'ready', value: { kind: 'paise', amount: 8500000 }, basis: 'verified' });
        expect(provider.warnings.join(' ')).toContain('estimates');
        expect(familyWealthProvider(null).state).toBe('empty');
        expect(familyWealthProvider({
            asOf: analysis.asOf,
            family: { netWorthVerified: { value: null, unavailableReason: 'cash missing' } },
        }).reason).toContain('cash missing');
    });

    it('monthly report: period headline, missing data disclosed', () => {
        const provider = monthlyReportProvider({
            period: '2026-12', valuationDate: '2026-12-19T00:00:00.000Z',
            missingData: ['FIRE progress'], riskAlerts: [{ message: 'Concentration alert.' }],
        });
        expect(provider).toMatchObject({ state: 'ready', value: { kind: 'text', text: 'Report for 2026-12' } });
        expect(provider.warnings.join(' ')).toContain('FIRE progress');
        expect(monthlyReportProvider(null).state).toBe('empty');
    });

    it('all eight providers render through the J shell contract', () => {
        const cards = buildIntelligenceCards({
            performance: performanceProvider({ xirr: { value: 0.1 }, valuationQuality: 'actual', assumptionsAndLimitations: [] }, asOf),
            'tax-lots': taxLotsProvider({ summary: { realizedShortTermPaise: 0, realizedLongTermPaise: 0 }, ruleSet: {}, warnings: [] }, asOf),
            'corporate-actions': corporateActionsProvider({ unapplied: [] }, asOf),
            fire: fireProvider(null),
            risk: riskProvider({ holdingCount: 0 }, asOf),
            'family-wealth': familyWealthProvider(null),
            research: researchProvider(null),
            'monthly-report': monthlyReportProvider(null),
        }, asOf);
        expect(cards).toHaveLength(8);
        expect(cards.filter((c) => c.state === 'ready')).toHaveLength(3);
        expect(cards.every((c) => c.valueText !== '0' || c.state === 'ready')).toBe(true);
    });

    it('drill-down filters select types and period without mutating', () => {
        const transactions = [
            { id: '1', type: 'Buy', date: '2026-12-01' },
            { id: '2', type: 'Dividend', date: '2026-12-05' },
            { id: '3', type: 'Sell', date: '2026-11-01' },
        ];
        const tax = filterTransactionsForDrillDown(transactions, drillDownFilter('tax-lots'));
        expect(tax.map((t) => t.id)).toEqual(['1', '3']);
        const monthly = filterTransactionsForDrillDown(transactions, drillDownFilter('monthly-report', '2026-12'));
        expect(monthly.map((t) => t.id)).toEqual(['1', '2']);
        expect(drillDownFilter('nope')).toBeNull();
        expect(transactions).toHaveLength(3);
    });

    it('monthly sections: funding cash movements, alert decisions, FIRE run', () => {
        const transactions = [
            { type: 'Deposit', date: '2026-12-03', cashAmount: { amount: 50000, currency: 'INR' } },
            { type: 'Withdrawal', date: '2026-12-20', cashAmount: { amount: -10000, currency: 'INR' } },
            { type: 'Purchase', date: '2026-12-05', cashAmount: { amount: -40000, currency: 'INR' } },
            { type: 'Deposit', date: '2026-11-03', cashAmount: { amount: 50000, currency: 'INR' } },
        ];
        expect(monthlyCashMovements(transactions, '2026-12')).toMatchObject({
            contributionsMinorUnits: 5_000_000,
            withdrawalsMinorUnits: 1_000_000,
            netMinorUnits: 4_000_000,
        });
        expect(monthlyCashMovements([], '2026-12')).toBeNull();
        expect(monthlyCashMovements(transactions, 'Dec')).toBeNull();
        expect(ownerDecisionsFromAlerts([
            { severity: 'high', type: 'overdue', date: '2026-12-01', label: 'EMI overdue', sourceId: 'o1' },
        ])).toEqual([{ id: 'alert-o1-overdue', title: 'high · overdue · 2026-12-01', detail: 'EMI overdue' }]);
        expect(ownerDecisionsFromAlerts([])).toEqual([]);
        expect(monthlyFireProgress({
            investableAssetsPaise: 250_000_000, targetCorpusTodayPaise: 1_000_000_000,
            assumptionsNote: 'Simulation with owner assumptions.',
        })).toMatchObject({ progressFraction: 0.25 });
        expect(monthlyFireProgress(null)).toBeNull();
        expect(monthlyFireProgress({ investableAssetsPaise: 1, targetCorpusTodayPaise: 0,
            assumptionsNote: 'x' })).toBeNull();
    });
});
