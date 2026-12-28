import { describe, expect, it } from 'vitest';

import {
    buildFinancialContextFromPfoPayload,
    FinancialContextIntegrationError,
    runDeterministicFinancialWorkflows,
    runFinancialWorkflow,
    type PfoWorkspacePayload,
} from '../src/financial-context-integration.js';

// Synthetic schema-v16-shaped payload. All data is invented for tests;
// timestamps are IST. "Now" is 2026-12-28 09:00 IST, max age 7 days.
const NOW = '2026-12-28T09:00:00+05:30';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const OPTIONS = { now: NOW, maxAgeMs: SEVEN_DAYS_MS } as const;

function fullPayload(): PfoWorkspacePayload {
    return {
        schemaVersion: 16,
        currency: 'INR',
        exportedAt: '2026-12-27T09:00:00+05:30',
        records: [
            { name: 'Savings account', category: 'cash', type: 'asset', value: 250_000 },
            { name: 'Home', category: 'property', type: 'asset', value: 8_500_000 },
            { name: 'Home loan', category: 'mortgage', type: 'liability', value: 4_200_000 },
        ],
        goals: [
            {
                id: 'education',
                name: 'Child education',
                targetAmount: 2_000_000,
                currentAmount: 500_000,
                targetDate: '2030-01-01',
                createdAt: '2026-01-01T09:00:00+05:30',
                updatedAt: '2026-12-25T09:00:00+05:30',
            },
            {
                id: 'car',
                name: 'Car',
                targetAmount: 100_000,
                currentAmount: 40_000,
                targetDate: '2026-01-01',
                createdAt: '2025-01-01T09:00:00+05:30',
                updatedAt: '2026-12-25T09:00:00+05:30',
            },
        ],
        cashFlowEntries: [
            {
                id: 'cf-salary',
                date: '2026-12-24',
                type: 'income',
                category: 'salary',
                description: 'December salary',
                amount: 150_000,
                recurring: true,
            },
            {
                id: 'cf-rent',
                date: '2026-12-25',
                type: 'expense',
                category: 'housing',
                description: 'Rent',
                amount: 40_000,
                recurring: true,
            },
        ],
        familyAccounts: [
            { id: 'acc-inr', name: 'Bank INR', currency: 'INR', type: 'Other' },
            { id: 'acc-usd', name: 'Broker USD', currency: 'USD', type: 'Brokerage' },
        ],
        familyManualHoldings: [
            {
                id: 'fd-1',
                memberId: 'member-1',
                accountId: 'acc-inr',
                assetClass: 'fixed-deposit',
                description: 'Fixed deposit',
                valueMinorUnits: 10_000_000,
                valuationBasis: 'verified',
                valuationSource: 'Bank statement',
                asOf: '2026-12-26T00:00:00.000Z',
                recordedAt: '2026-12-26T01:00:00.000Z',
            },
            {
                id: 'gold-1',
                memberId: 'member-1',
                assetClass: 'gold',
                description: 'Family gold',
                valueMinorUnits: 5_000_000,
                valuationBasis: 'manual-estimate',
                valuationSource: 'Household estimate',
                asOf: '2026-12-26T00:00:00.000Z',
                recordedAt: '2026-12-26T01:00:00.000Z',
            },
            {
                id: 'usd-1',
                memberId: 'member-1',
                accountId: 'acc-usd',
                assetClass: 'equity',
                description: 'US shares',
                valueMinorUnits: 999_900,
                valuationBasis: 'verified',
                valuationSource: 'Broker statement',
                asOf: '2026-12-26T00:00:00.000Z',
                recordedAt: '2026-12-26T01:00:00.000Z',
            },
        ],
        familyLiabilities: [
            {
                memberId: 'member-1',
                description: 'Car loan',
                amountMinorUnits: 30_000_000,
                basis: 'verified',
            },
        ],
        investmentAccounts: [{ id: 'inv-acc', name: 'Broker', currency: 'INR' }],
        investmentInstruments: [
            { id: 'mf-1', name: 'Index fund', type: 'MutualFund', currency: 'INR' },
            { id: 'eq-1', name: 'Example Ltd', type: 'Equity', currency: 'INR' },
        ],
        investmentTransactions: [
            {
                id: 'tx-1',
                accountId: 'inv-acc',
                instrumentId: 'mf-1',
                type: 'Purchase',
                cashAmount: { amount: -600_000, currency: 'INR' },
                date: '2026-06-01T10:00:00+05:30',
                recordedAt: '2026-06-01T11:00:00+05:30',
                quantity: 1000,
                provenance: { source: 'import-session', sourceId: 'batch-1' },
            },
            {
                id: 'tx-2',
                accountId: 'inv-acc',
                instrumentId: 'eq-1',
                type: 'Purchase',
                cashAmount: { amount: -200_000, currency: 'INR' },
                date: '2026-06-02T10:00:00+05:30',
                recordedAt: '2026-06-02T11:00:00+05:30',
                quantity: 100,
            },
            {
                id: 'tx-3',
                accountId: 'inv-acc',
                instrumentId: 'mf-1',
                type: 'Dividend',
                cashAmount: { amount: 5_000, currency: 'INR' },
                date: '2026-12-24T10:00:00+05:30',
                recordedAt: '2026-12-24T11:00:00+05:30',
            },
        ],
        investmentValuations: [
            {
                instrumentId: 'mf-1',
                // 1000 x 720.123456 = ₹720123.456: derived, rounds to paise.
                price: { amount: 720.123456, currency: 'INR' },
                asOf: '2026-12-26T00:00:00.000Z',
                recordedAt: '2026-12-26T01:00:00.000Z',
                sourceType: 'provider',
                sourceName: 'AMC NAV',
            },
            {
                instrumentId: 'eq-1',
                price: { amount: 2_500, currency: 'INR' },
                asOf: '2026-12-26T00:00:00.000Z',
                recordedAt: '2026-12-26T01:00:00.000Z',
                sourceType: 'manual',
                sourceName: 'Manual price entry',
            },
        ],
        investmentAllocationPolicies: [
            {
                id: 'alloc-1',
                policySetId: 'alloc-set',
                version: 1,
                name: 'Household allocation',
                currency: 'INR',
                scope: 'portfolio',
                groupBy: 'instrumentType',
                effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-01T00:00:00.000Z',
                targets: [
                    { key: 'MutualFund', weightPercent: 60 },
                    { key: 'Equity', weightPercent: 40 },
                ],
            },
        ],
        investmentConcentrationPolicies: [
            {
                id: 'conc-1',
                policySetId: 'conc-set',
                version: 1,
                name: 'Household concentration',
                currency: 'INR',
                scope: 'portfolio',
                groupBy: 'instrumentType',
                effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-01T00:00:00.000Z',
                rules: [{ key: 'MutualFund', maxWeightPercent: 70, operator: '>' }],
            },
        ],
        fireSimulationRecords: {
            version: 1,
            runs: [
                {
                    id: 'fire-1',
                    recordedAt: '2026-12-01T09:00:00+05:30',
                    input: {
                        asOfDate: '2026-12-01T00:00:00+05:30',
                        investableAssetsPaise: 800_000_000,
                        liabilitiesPaise: 450_000_000,
                        monthlyContributionPaise: 10_000_000,
                        monthlyExpensesTodayPaise: 8_000_000,
                        targetAgeYears: 50,
                        currentAgeYears: 38,
                    },
                    result: {
                        targetCorpusTodayPaise: 1_000_000_000,
                        monthsToFinancialIndependence: 120,
                        financialIndependenceDate: '2036-12-01',
                        reachedByTargetAge: true,
                        warnings: [],
                    },
                },
            ],
        },
        ledgerReconciliationHistory: [
            {
                entryId: 'recon-1',
                reportKind: 'holdings-cash',
                asOf: '2026-12-20T00:00:00.000Z',
                generatedAt: '2026-12-20T01:00:00.000Z',
                sourceName: 'Broker statement',
                status: 'differences-found',
                transactionCount: 42,
                mismatchCount: 1,
                unmatchedCount: 1,
                ambiguousCount: 1,
                findingCount: 3,
            },
        ],
        ledgerPendingReviewQueue: [
            { itemId: 'pend-1', status: 'pending', createdAt: '2026-12-26T00:00:00.000Z' },
            { itemId: 'pend-2', status: 'approved', createdAt: '2026-12-26T00:00:00.000Z' },
            { itemId: 'pend-3', status: 'applied', createdAt: '2026-12-20T00:00:00.000Z' },
        ],
        budgets: [],
        mysteryCollection: [{ anything: true }],
    };
}

describe('buildFinancialContextFromPfoPayload', () => {
    it('maps real collections to all seven sections with provenance', () => {
        const integrated = buildFinancialContextFromPfoPayload(fullPayload(), OPTIONS);
        const { context } = integrated;
        expect(context.sections.map((section) => section.kind)).toEqual([
            'assets',
            'liabilities',
            'investments',
            'transactions',
            'cashflows',
            'goals',
            'allocation',
        ]);
        expect(context.missingData).toEqual([]);
        expect(integrated.currency).toBe('INR');

        const assets = context.sections.find((section) => section.kind === 'assets');
        // Records ₹87,50,000 + FD ₹1,00,000 + gold ₹50,000; USD excluded.
        expect(assets?.totals).toEqual({ totalValuePaise: 890_000_000 });
        const investments = context.sections.find((section) => section.kind === 'investments');
        expect(investments?.totals).toMatchObject({
            totalInvestedPaise: 80_000_000,
            totalCurrentValuePaise: 97_012_346,
            currentValueKnownCount: 2,
        });
        const allocation = context.sections.find((section) => section.kind === 'allocation');
        if (allocation?.kind === 'allocation') {
            expect(allocation.items.reduce((sum, item) => sum + (item.weightBps ?? 0), 0)).toBe(
                10_000,
            );
        } else {
            throw new Error('allocation section missing');
        }

        // Every provenance entry resolves to a context evidence id.
        const evidenceIds = new Set(context.evidence.map((entry) => entry.id));
        for (const entry of integrated.provenance) {
            expect(evidenceIds.has(entry.evidenceId)).toBe(true);
            expect(entry.currency).toBe('INR');
        }
        const fd = integrated.provenance.find((entry) => entry.sourceRecordId === 'fd-1');
        expect(fd).toMatchObject({
            collection: 'familyManualHoldings',
            source: 'Bank statement',
            effectiveDate: '2026-12-26T00:00:00.000Z',
            quality: 'verified',
            stale: false,
        });
        const gold = integrated.provenance.find((entry) => entry.sourceRecordId === 'gold-1');
        expect(gold?.quality).toBe('estimated');
        const savings = integrated.provenance.find((entry) => entry.itemId === 'record-asset-0');
        // Undated records: freshness unknown, never presented as fresh.
        expect(savings).toMatchObject({ effectiveDate: null, stale: null, quality: 'unverified' });
        const mf = integrated.provenance.find(
            (entry) => entry.section === 'investments' && entry.sourceRecordId === 'mf-1',
        );
        expect(mf).toMatchObject({ quality: 'verified', roundedToPaise: true });

        expect(integrated.excludedForeignCurrency).toEqual([
            {
                collection: 'familyManualHoldings',
                recordId: 'usd-1',
                label: 'US shares',
                currency: 'USD',
            },
        ]);
        expect(integrated.unconsumedCollections).toEqual(['budgets']);
        expect(integrated.unrecognisedCollections).toEqual(['mysteryCollection']);
        const codes = integrated.warnings.map((warning) => warning.code);
        expect(codes).toContain('foreign-currency-excluded');
        expect(codes).toContain('estimated-item');
        expect(codes).toContain('undated-item');
        expect(codes).toContain('sub-paise-rounded');
        expect(codes).toContain('positions-not-supplied');
        expect(codes).toContain('open-reconciliation-exceptions');
        expect(codes).toContain('pending-review-items');
        expect(Object.isFrozen(integrated)).toBe(true);
    });

    it('treats absent collections as missing, never as empty or zero', () => {
        const integrated = buildFinancialContextFromPfoPayload(
            {
                currency: 'INR',
                exportedAt: '2026-12-27T09:00:00+05:30',
                records: [{ name: 'Savings', category: 'cash', type: 'asset', value: 100_000 }],
            },
            OPTIONS,
        );
        const missing = integrated.context.missingData.map((entry) => entry.section);
        expect(missing).toContain('goals');
        expect(missing).toContain('investments');
        expect(missing).toContain('allocation');
        expect(integrated.context.emptySections).toEqual([]);

        const health = runFinancialWorkflow(integrated, 'portfolio-health');
        expect(health.metrics['recordedAssetsPaise']).toBe(10_000_000);
        expect(health.metrics['investmentsCurrentValuePaise']).toBeNull();
        expect(health.metrics['recordedNetWorthPaise']).toBeNull();
        const goals = runFinancialWorkflow(integrated, 'goal-progress');
        expect(goals.status).toBe('unavailable');
        expect(goals.metrics['totalSavedPaise']).toBeNull();
    });

    it('keeps present-but-empty collections present', () => {
        const integrated = buildFinancialContextFromPfoPayload(
            { currency: 'INR', exportedAt: '2026-12-27T09:00:00+05:30', goals: [] },
            OPTIONS,
        );
        expect(integrated.context.emptySections).toContain('goals');
        const goals = runFinancialWorkflow(integrated, 'goal-progress');
        expect(goals.status).toBe('ok');
        expect(goals.metrics['goalCount']).toBe(0);
    });

    it('flags stale sections and items instead of refreshing them', () => {
        const payload = fullPayload();
        const stale = buildFinancialContextFromPfoPayload(
            { ...payload, exportedAt: '2026-11-01T09:00:00+05:30' },
            OPTIONS,
        );
        expect(stale.context.staleSections).toContain('liabilities');
        const quality = runFinancialWorkflow(stale, 'data-quality');
        expect(quality.status).toBe('attention');
        expect(quality.metrics['staleSections']).toBeGreaterThan(0);
        expect(stale.warnings.map((warning) => warning.code)).toContain('stale-section');
    });

    it('omits undated sections when no payload date exists', () => {
        const integrated = buildFinancialContextFromPfoPayload(
            {
                currency: 'INR',
                records: [{ name: 'Savings', category: 'cash', type: 'asset', value: 100_000 }],
            },
            OPTIONS,
        );
        expect(
            integrated.context.sections.find((section) => section.kind === 'assets'),
        ).toBeUndefined();
        expect(integrated.warnings.map((warning) => warning.code)).toContain(
            'section-omitted-undated',
        );
        // No dangling provenance for the omitted section.
        expect(integrated.provenance.filter((entry) => entry.section === 'assets')).toEqual([]);
    });

    it('rejects sub-paise recorded amounts, missing currency and future export', () => {
        expect(() =>
            buildFinancialContextFromPfoPayload(
                {
                    currency: 'INR',
                    exportedAt: '2026-12-27T09:00:00+05:30',
                    records: [{ name: 'Savings', category: 'cash', type: 'asset', value: 100.001 }],
                },
                OPTIONS,
            ),
        ).toThrow(FinancialContextIntegrationError);
        expect(() => buildFinancialContextFromPfoPayload({ records: [] }, OPTIONS)).toThrow(
            /workspace currency/,
        );
        expect(() =>
            buildFinancialContextFromPfoPayload(
                { currency: 'INR', exportedAt: '2027-01-01T09:00:00+05:30', records: [] },
                OPTIONS,
            ),
        ).toThrow(/future/);
    });

    it('excludes future-dated transactions until effective', () => {
        const payload = fullPayload();
        const integrated = buildFinancialContextFromPfoPayload(
            {
                ...payload,
                investmentTransactions: [
                    ...(payload.investmentTransactions ?? []),
                    {
                        id: 'tx-future',
                        accountId: 'inv-acc',
                        instrumentId: 'mf-1',
                        type: 'Dividend',
                        cashAmount: { amount: 1_000, currency: 'INR' },
                        date: '2027-01-15T10:00:00+05:30',
                        recordedAt: '2026-12-27T10:00:00+05:30',
                    },
                ],
            },
            OPTIONS,
        );
        expect(integrated.provenance.some((entry) => entry.sourceRecordId === 'tx-future')).toBe(
            false,
        );
        expect(integrated.warnings.map((warning) => warning.code)).toContain(
            'future-dated-item-excluded',
        );
    });

    it('uses analytics positions for cost basis and keeps unvalued unknown', () => {
        const integrated = buildFinancialContextFromPfoPayload(fullPayload(), {
            ...OPTIONS,
            positions: [
                {
                    accountId: 'inv-acc',
                    instrumentId: 'mf-1',
                    instrumentName: 'Index fund',
                    currency: 'INR',
                    quantity: 1000,
                    costBasis: { amount: 590_000.123, currency: 'INR' },
                    marketValue: null,
                    valuationAsOf: null,
                    valuationSource: null,
                    valuationSourceType: null,
                },
            ],
        });
        const investments = integrated.context.sections.find(
            (section) => section.kind === 'investments',
        );
        expect(investments?.totals).toMatchObject({
            totalInvestedPaise: 59_000_012,
            totalCurrentValuePaise: null,
        });
        expect(integrated.warnings.map((warning) => warning.code)).toContain('unvalued-investment');
        expect(integrated.warnings.map((warning) => warning.code)).not.toContain(
            'positions-not-supplied',
        );
        // Partial allocation is suppressed, not renormalised.
        expect(
            integrated.context.sections.find((section) => section.kind === 'allocation'),
        ).toBeUndefined();
        const concentration = runFinancialWorkflow(integrated, 'concentration');
        expect(concentration.status).toBe('unavailable');
        expect(concentration.metrics['topHoldingBps']).toBeNull();
    });
});

describe('deterministic workflows', () => {
    it('computes all seven workflows from the full fixture', () => {
        const integrated = buildFinancialContextFromPfoPayload(fullPayload(), OPTIONS);
        const results = runDeterministicFinancialWorkflows(integrated);
        expect(results.map((result) => result.kind)).toEqual([
            'portfolio-health',
            'allocation-drift',
            'concentration',
            'fire-readiness',
            'goal-progress',
            'data-quality',
            'reconciliation-exceptions',
        ]);
        const byKind = new Map(results.map((result) => [result.kind, result]));

        const health = byKind.get('portfolio-health');
        expect(health?.metrics['recordedAssetsPaise']).toBe(875_000_000);
        expect(health?.metrics['manualHoldingsPaise']).toBe(15_000_000);
        expect(health?.metrics['recordedNetWorthPaise']).toBe(455_000_000);
        expect(health?.metrics['investmentsUnrealisedGainPaise']).toBe(17_012_346);

        const drift = byKind.get('allocation-drift');
        expect(drift?.status).toBe('attention');
        expect(drift?.metrics['bucketsBeyondTolerance']).toBe(2);
        expect(drift?.metrics['toleranceBps']).toBe(500);
        expect(drift?.findings.some((finding) => finding.code === 'allocation-drift')).toBe(true);

        const concentration = byKind.get('concentration');
        expect(concentration?.status).toBe('attention');
        expect(concentration?.metrics['policyBreaches']).toBe(1);
        expect(concentration?.metrics['topHoldingBps']).toBeGreaterThan(7_000);

        const fire = byKind.get('fire-readiness');
        expect(fire?.status).toBe('ok');
        expect(fire?.metrics['corpusCoverageBps']).toBe(8_000);
        expect(fire?.metrics['monthsToFinancialIndependence']).toBe(120);

        const goals = byKind.get('goal-progress');
        expect(goals?.status).toBe('attention');
        expect(goals?.metrics['goalsPastTargetDate']).toBe(1);
        expect(goals?.metrics['remainingPaise']).toBe(156_000_000);

        const quality = byKind.get('data-quality');
        expect(quality?.metrics['missingSections']).toBe(0);
        expect(quality?.metrics['estimatedItems']).toBeGreaterThan(0);
        expect(quality?.metrics['undatedItems']).toBeGreaterThan(0);

        const reconciliation = byKind.get('reconciliation-exceptions');
        expect(reconciliation?.status).toBe('attention');
        expect(reconciliation?.metrics).toMatchObject({
            latestFindingCount: 3,
            mismatchCount: 1,
            pendingReviewCount: 2,
        });

        // Deterministic and frozen: same input, same output.
        const again = runDeterministicFinancialWorkflows(integrated);
        expect(again).toEqual(results);
        expect(Object.isFrozen(results)).toBe(true);
    });

    it('reports drift/concentration without inventing a policy', () => {
        const payload = fullPayload();
        const {
            investmentAllocationPolicies: _a,
            investmentConcentrationPolicies: _c,
            ...rest
        } = payload;
        const integrated = buildFinancialContextFromPfoPayload(rest, OPTIONS);
        const drift = runFinancialWorkflow(integrated, 'allocation-drift');
        expect(drift.status).toBe('unavailable');
        expect(drift.metrics['maxAbsDriftBps']).toBeNull();
        const concentration = runFinancialWorkflow(integrated, 'concentration');
        expect(concentration.status).toBe('ok');
        expect(concentration.metrics['policyBreaches']).toBeNull();
        expect(concentration.warnings.join(' ')).toMatch(/no concentration policy/i);
    });

    it('flags a stale FIRE run and unavailable FIRE without a run', () => {
        const payload = fullPayload();
        const staleFire = buildFinancialContextFromPfoPayload(
            {
                ...payload,
                fireSimulationRecords: {
                    version: 1,
                    runs: (payload.fireSimulationRecords?.runs ?? []).map((run) => ({
                        ...run,
                        recordedAt: '2026-09-01T09:00:00+05:30',
                        input: { ...run.input, asOfDate: '2026-09-01T00:00:00+05:30' },
                    })),
                },
            },
            OPTIONS,
        );
        const fire = runFinancialWorkflow(staleFire, 'fire-readiness');
        expect(fire.status).toBe('attention');
        expect(fire.findings.map((finding) => finding.code)).toContain('stale-fire-run');

        const { fireSimulationRecords: _f, ...rest } = payload;
        const noFire = buildFinancialContextFromPfoPayload(rest, OPTIONS);
        const unavailable = runFinancialWorkflow(noFire, 'fire-readiness');
        expect(unavailable.status).toBe('unavailable');
        expect(unavailable.metrics['corpusCoverageBps']).toBeNull();
    });
});
