import { describe, expect, it } from 'vitest';
import {
    corporateActionsProvider,
    drillDownFilter,
    familyWealthProvider,
    filterTransactionsForDrillDown,
    fireProvider,
    householdMonthOf,
    monthlyCapitalGains,
    monthlyCashMovements,
    monthlyDataQualityExceptions,
    monthlyFireProgress,
    monthlyHouseholdCashFlow,
    monthlyLiabilitiesDetail,
    monthlyPerformanceDetail,
    monthlyRiskDetail,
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
        // A broken reconciliation identity fails closed: no headline.
        const broken = structuredClone(analysis);
        broken.reconciliation = { family: {
            verified: { identityHolds: false }, memberSumEqualsFamily: true, exceptions: [] } };
        expect(familyWealthProvider(broken).state).toBe('unavailable');
        const reconciled = structuredClone(analysis);
        reconciled.reconciliation = { family: {
            verified: { identityHolds: true }, memberSumEqualsFamily: true,
            exceptions: ['Inter-family balances are excluded from consolidation.'] } };
        expect(familyWealthProvider(reconciled).warnings.join(' ')).toMatch(/Inter-family/);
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
            { id: '1', type: 'Purchase', date: '2026-12-01' },
            { id: '2', type: 'Dividend', date: '2026-12-05' },
            { id: '3', type: 'Sale', date: '2026-11-01' },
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
        // A failed read throws so the report discloses decisions
        // unavailable instead of rendering a false "none".
        expect(() => ownerDecisionsFromAlerts(null)).toThrow(/could not be read/);
        expect(() => ownerDecisionsFromAlerts(undefined)).toThrow(/could not be read/);
        const savedRun = {
            id: 'fire-1',
            recordedAt: '2026-12-01T04:00:00.000Z',
            input: {
                asOfDate: '2026-12-01', expectedAnnualReturn: 0.1, annualInflationRate: 0.06,
                annualContributionGrowthRate: 0.05, withdrawalRate: 0.04,
            },
            result: {
                investableAssetsPaise: 250_000_000, targetCorpusTodayPaise: 1_000_000_000,
                liabilitiesPaise: 50_000_000, openingBalancePaise: 200_000_000,
                financialIndependenceDate: '2041-06-01',
            },
        };
        expect(monthlyFireProgress(savedRun, '2026-12-15T00:00:00.000Z')).toMatchObject({
            progressFraction: 0.25, valuationDate: '2026-12-01',
            openingBalanceMinorUnits: 200_000_000,
        });
        expect(monthlyFireProgress(savedRun, '2026-12-15T00:00:00.000Z').assumptionsNote)
            .toContain('return 10.00%');
        // Session-only shape, absent, stale and future-dated runs
        // are unavailable, never rendered as current progress.
        expect(monthlyFireProgress({
            investableAssetsPaise: 250_000_000, targetCorpusTodayPaise: 1_000_000_000,
            assumptionsNote: 'Simulation with owner assumptions.',
        }, '2026-12-15T00:00:00.000Z')).toBeNull();
        expect(monthlyFireProgress(null, '2026-12-15T00:00:00.000Z')).toBeNull();
        expect(monthlyFireProgress(savedRun, '2027-02-01T00:00:00.000Z')).toBeNull();
        expect(monthlyFireProgress(savedRun, '2026-11-15T00:00:00.000Z')).toBeNull();
    });
});

describe('monthly report section mappers', () => {
    it('performance detail carries XIRR/TWR unavailable reasons, never invented', () => {
        const detail = monthlyPerformanceDetail({
            xirr: { value: 0.12, unavailableReason: null },
            timeWeightedReturn: { value: null, unavailableReason: 'No snapshots.' },
            absoluteReturn: { value: 0.2, unavailableReason: null },
            valuationQuality: 'stale', cashFlowBasis: 'funded-accounts',
            investedPaise: 100000, withdrawnPaise: 10000, netInvestedPaise: 90000,
            currentValuePaise: null, unvaluedOpenPositionCount: 1,
            warnings: [{ message: 'Over-withdrawal flagged.' }],
            assumptionsAndLimitations: ['Terminal valuation at latest prices.'],
        });
        expect(detail.timeWeightedReturn).toEqual({ value: null, unavailableReason: 'No snapshots.' });
        expect(detail.warnings).toContain('Over-withdrawal flagged.');
        expect(monthlyPerformanceDetail(null)).toBeNull();
        expect(monthlyPerformanceDetail({ xirr: { value: Number.NaN } })).toBeNull();
    });

    it('capital gains stay per currency with rule-status disclosure', () => {
        const gains = monthlyCapitalGains({
            summaryByCurrency: [
                { currency: 'INR', realizedShortTermPaise: 100, realizedLongTermPaise: 50, unrealizedShortTermPaise: 10, unrealizedLongTermPaise: 20 },
                { currency: 'USD', realizedShortTermPaise: 5, realizedLongTermPaise: 0, unrealizedShortTermPaise: 0, unrealizedLongTermPaise: 0 },
            ],
            summary: { unvaluedLotCount: 2 },
            ruleSet: { status: 'assumption-requires-owner-confirmation' },
            warnings: [],
        });
        expect(gains.rows).toHaveLength(2);
        expect(gains.rows[0].realizedTotalMinorUnits).toBe(150);
        expect(gains.ruleStatusNote).toContain('not confirmed tax law');
        expect(gains.warnings.join(' ')).toContain('2 open lot(s)');
    });

    it('household cash flow converts exact paise and refuses sub-paise', () => {
        const flow = monthlyHouseholdCashFlow([
            { date: '2026-11-01', type: 'income', category: 'Salary', amount: 10000.50 },
            { date: '2026-11-05', type: 'expense', category: 'Groceries', amount: 2500.25 },
            { date: '2026-10-05', type: 'expense', category: 'Groceries', amount: 999 },
        ], '2026-11');
        expect(flow.incomeMinorUnits).toBe(1000050);
        expect(flow.netMinorUnits).toBe(750025);
        expect(flow.categories).toHaveLength(2);
        expect(monthlyHouseholdCashFlow([
            { date: '2026-11-01', type: 'income', category: 'Salary', amount: 100.001 },
        ], '2026-11')).toBeNull();
        expect(monthlyHouseholdCashFlow([], '2026-11')).toBeNull();
    });

    it('liabilities detail rows per loan reconciling to totals, and risk detail warnings', () => {
        const analysis = {
            members: [
                { memberName: 'Asha', liabilitiesVerifiedMinorUnits: 1500, liabilitiesEstimatedMinorUnits: 0 },
                { memberName: 'Ravi', liabilitiesVerifiedMinorUnits: 0, liabilitiesEstimatedMinorUnits: 500 },
            ],
            liabilities: [
                { memberId: 'asha', memberName: 'Asha', description: 'Home loan', amountMinorUnits: 1000, basis: 'verified', accountId: 'acc-1', institutionId: 'bank-1' },
                { memberId: 'asha', memberName: 'Asha', description: 'Car loan', amountMinorUnits: 500, basis: 'verified', accountId: null, institutionId: null },
                { memberId: 'ravi', memberName: 'Ravi', description: 'Personal loan', amountMinorUnits: 500, basis: 'manual-estimate', accountId: null, institutionId: null },
            ],
        };
        expect(monthlyLiabilitiesDetail(analysis).rows).toEqual([
            { label: 'Home loan — Asha', description: 'Home loan', memberId: 'asha', memberName: 'Asha', accountId: 'acc-1', institutionId: 'bank-1', amountMinorUnits: 1000, basis: 'verified' },
            { label: 'Car loan — Asha', description: 'Car loan', memberId: 'asha', memberName: 'Asha', accountId: null, institutionId: null, amountMinorUnits: 500, basis: 'verified' },
            { label: 'Personal loan — Ravi (estimated, labelled)', description: 'Personal loan', memberId: 'ravi', memberName: 'Ravi', accountId: null, institutionId: null, amountMinorUnits: 500, basis: 'estimated' },
        ]);
        // Rows that do not reconcile, and a legacy analysis with
        // totals but no per-loan drill-down, are disclosed missing
        // instead of showing aggregates as loans.
        expect(monthlyLiabilitiesDetail({
            ...analysis,
            liabilities: analysis.liabilities.slice(0, 2),
        })).toBeNull();
        expect(monthlyLiabilitiesDetail({ members: analysis.members })).toBeNull();
        expect(monthlyLiabilitiesDetail({
            members: [{ memberName: 'Asha', liabilitiesVerifiedMinorUnits: 0, liabilitiesEstimatedMinorUnits: 0 }],
        })).toEqual({ rows: [] });
        const risk = monthlyRiskDetail({
            holdingCount: 2, staleShare: 0.5, estimatedShare: 0,
            maximumDrawdown: null, annualizedVolatility: null,
            historyUnavailableReason: 'No history supplied.',
            warnings: [{ explanation: 'Sector concentration.' }],
            unavailableCount: 1, unavailableLabels: ['XYZ'],
            valueWithoutSectorMinorUnits: 100, valueWithoutCapBandMinorUnits: 0,
        });
        expect(risk.warnings.join(' ')).toContain('XYZ');
        expect(risk.historyUnavailableReason).toBe('No history supplied.');
        expect(monthlyRiskDetail({ holdingCount: 0 })).toBeNull();
    });

    it('data-quality exceptions name unapplied actions and stale snapshots', () => {
        const exceptions = monthlyDataQualityExceptions({
            unappliedCorporateActions: [{ type: 'merger', eventId: 'CA-9' }],
            performanceWarnings: [{ message: 'Dividend double-count possible.' }],
            taxWarnings: ['Rule thresholds unconfirmed.'],
            snapshotAsOf: '2026-09-01T00:00:00.000Z',
            generatedAt: '2026-12-01T00:00:00.000Z',
            householdCashFlowAvailable: false,
            fireAvailable: false,
        });
        expect(exceptions.map((e) => e.severity)).toEqual(
            ['high', 'medium', 'medium', 'medium', 'low', 'low'],
        );
        expect(exceptions[0].href).toBe('#investment-corporate-actions');
        expect(monthlyDataQualityExceptions({})).toEqual([]);
    });
});

describe('drilldown/report gap fixes (Wave D slice 2)', () => {
    it('buckets canonical UTC timestamps by Asia/Kolkata month', () => {
        // 00:30 IST on 1 Dec 2026 is 19:00 UTC on 30 Nov.
        expect(householdMonthOf('2026-11-30T19:00:00.000Z')).toBe('2026-12');
        expect(householdMonthOf('2026-12-01')).toBe('2026-12');
        expect(householdMonthOf('not-a-date')).toBeNull();
        const movements = monthlyCashMovements([
            { type: 'Deposit', date: '2026-11-30T19:00:00.000Z', cashAmount: { amount: 1000, currency: 'INR' } },
        ], '2026-12');
        expect(movements.contributionsMinorUnits).toBe(100_000);
    });

    it('period scopes only the monthly-report drill-down', () => {
        expect(drillDownFilter('performance', '2026-12').period).toBeNull();
        expect(drillDownFilter('monthly-report', '2026-12').period).toBe('2026-12');
        expect(drillDownFilter('monthly-report', '2026-13').period).toBeNull();
        const transactions = [
            { id: 'old', type: 'Purchase', date: '2025-01-01T00:00:00.000Z' },
            { id: 'ist-dec', type: 'Purchase', date: '2026-11-30T19:00:00.000Z' },
        ];
        expect(filterTransactionsForDrillDown(transactions, drillDownFilter('performance', '2026-12'))
            .map((t) => t.id)).toEqual(['old', 'ist-dec']);
        expect(filterTransactionsForDrillDown(transactions, drillDownFilter('monthly-report', '2026-12'))
            .map((t) => t.id)).toEqual(['ist-dec']);
        expect(drillDownFilter('risk').types).toContain('Transfer');
    });

    it('cash movements refuse foreign currency and mis-signed funding', () => {
        const base = { type: 'Deposit', date: '2026-12-03T00:00:00.000Z' };
        expect(monthlyCashMovements([
            { ...base, cashAmount: { amount: 100, currency: 'USD' } },
        ], '2026-12')).toBeNull();
        expect(monthlyCashMovements([
            { ...base, cashAmount: { amount: -100, currency: 'INR' } },
        ], '2026-12')).toBeNull();
        expect(monthlyCashMovements([
            { type: 'Withdrawal', date: '2026-12-03', cashAmount: { amount: 100, currency: 'INR' } },
        ], '2026-12')).toBeNull();
        expect(monthlyCashMovements([
            { ...base, date: 'garbage', cashAmount: { amount: 100, currency: 'INR' } },
        ], '2026-12')).toBeNull();
    });

    it('owner-decision truncation and missing sections are disclosed', () => {
        const alerts = Array.from({ length: 12 }, (_, i) => ({
            severity: 'low', type: 'due', label: `Alert ${i}`, sourceId: `s${i}`,
        }));
        const decisions = ownerDecisionsFromAlerts(alerts);
        expect(decisions).toHaveLength(11);
        expect(decisions.at(-1).detail).toContain('2 further alert(s)');
        const exceptions = monthlyDataQualityExceptions({
            cashMovementsAvailable: false, performanceAvailable: false,
            capitalGainsAvailable: false, liabilitiesAvailable: false, riskAvailable: false,
        });
        expect(exceptions.map((e) => e.href)).toEqual([
            '#investment-cash-ledger', '#consolidated-performance', '#tax-lots',
            '#family-setup', '#portfolio-risk',
        ]);
    });
});
