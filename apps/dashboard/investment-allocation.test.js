import { describe, expect, it } from 'vitest';
import { analyzeInvestmentAllocation, sectorTargetOptions, selectInvestmentAllocationPolicy, validateInvestmentAllocationPolicies, validateInvestmentAllocationPolicy } from './investment-allocation.js';

const accounts = [
    { id: 'account-1', name: 'Broker A', currency: 'INR' },
    { id: 'account-2', name: 'Broker B', currency: 'INR' },
    { id: 'account-usd', name: 'Foreign broker', currency: 'USD' }
];
const instruments = [
    { id: 'equity-1', name: 'Equity One', type: 'Equity', currency: 'INR' },
    { id: 'equity-2', name: 'Equity Two', type: 'Equity', currency: 'INR' },
    { id: 'fund-1', name: 'Fund One', type: 'MutualFund', currency: 'INR' },
    { id: 'bond-usd', name: 'USD Bond', type: 'Bond', currency: 'USD' }
];
const policy = (overrides = {}) => ({
    id: 'policy-v1', policySetId: 'long-term', version: 1, name: 'Long-term allocation', currency: 'INR',
    scope: 'portfolio', groupBy: 'instrumentType', effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
    targets: [{ key: 'Equity', weightPercent: 60 }, { key: 'MutualFund', weightPercent: 40 }], ...overrides
});
const position = (accountId, instrumentId, quantity, marketValue, currency = 'INR') => ({ accountId, instrumentId, quantity, marketValue, currency });
const asOfDate = new Date('2026-11-01T23:59:59.999Z');

describe('investment allocation policy validation', () => {
    it('accepts a complete 100% portfolio policy', () => {
        expect(validateInvestmentAllocationPolicy(policy(), { accounts, instruments }).targets)
            .toEqual([{ key: 'Equity', weightPercent: 60 }, { key: 'MutualFund', weightPercent: 40 }]);
    });
    it('requires target weights to total 100%', () => {
        expect(() => validateInvestmentAllocationPolicy(policy({ targets: [{ key: 'Equity', weightPercent: 60 }] }), { accounts, instruments })).toThrow(/total 100%/);
    });
    it('rejects duplicate keys and out-of-range weights', () => {
        expect(() => validateInvestmentAllocationPolicy(policy({ targets: [{ key: 'Equity', weightPercent: 50 }, { key: 'Equity', weightPercent: 50 }] }), { accounts, instruments })).toThrow(/unique/);
        expect(() => validateInvestmentAllocationPolicy(policy({ targets: [{ key: 'Equity', weightPercent: 101 }] }), { accounts, instruments })).toThrow(/from 0 to 100/);
    });
    it('requires valid account scope and same-currency account', () => {
        expect(() => validateInvestmentAllocationPolicy(policy({ scope: 'account' }), { accounts, instruments })).toThrow(/exactly one account ID/);
        expect(() => validateInvestmentAllocationPolicy(policy({ scope: 'account', accountId: 'account-usd' }), { accounts, instruments })).toThrow(/policy currency/);
    });
    it('validates instrument-specific targets against the selected currency', () => {
        expect(validateInvestmentAllocationPolicy(policy({ groupBy: 'instrument', targets: [{ key: 'equity-1', weightPercent: 100 }] }), { accounts, instruments }).groupBy).toBe('instrument');
        expect(() => validateInvestmentAllocationPolicy(policy({ groupBy: 'instrument', targets: [{ key: 'bond-usd', weightPercent: 100 }] }), { accounts, instruments })).toThrow(/policy currency/);
    });
    it('requires real effective dates and canonical recorded timestamps', () => {
        expect(() => validateInvestmentAllocationPolicy(policy({ effectiveFrom: '2026-02-30' }), { accounts, instruments })).toThrow(/real calendar date/);
        expect(() => validateInvestmentAllocationPolicy(policy({ recordedAt: '2026-01-01' }), { accounts, instruments })).toThrow(/canonical ISO-8601/);
    });
    it('keeps currency, scope, account and grouping stable within one policy set', () => {
        expect(() => validateInvestmentAllocationPolicies([
            policy(), policy({ id: 'policy-v2', version: 2, currency: 'USD', targets: [{ key: 'Bond', weightPercent: 100 }] })
        ], { accounts, instruments })).toThrow(/retain currency, scope, account and grouping/);
    });
    it('keeps policy-set versions unique and ordered', () => {
        const values = validateInvestmentAllocationPolicies([policy({ id: 'v2', version: 2, effectiveFrom: '2026-06-01' }), policy()], { accounts, instruments });
        expect(values.map((item) => item.version)).toEqual([1, 2]);
        expect(() => validateInvestmentAllocationPolicies([policy(), policy({ id: 'duplicate-version' })], { accounts, instruments })).toThrow(/version must be unique/);
    });
});

describe('investment allocation analysis', () => {
    it('aggregates instrument types and reports percentage-point and value drift', () => {
        const result = analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', 10, 600), position('account-2', 'equity-2', 5, 200), position('account-1', 'fund-1', 4, 200)], instruments, accounts, policy: policy(), asOfDate });
        expect(result.status).toBe('available');
        expect(result.totalValue).toBe(1000);
        expect(result.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'holdings')))).toEqual([
            { key: 'Equity', actualValue: 800, actualWeightPercent: 80, targetWeightPercent: 60, driftPercentagePoints: 20, driftValue: 200 },
            { key: 'MutualFund', actualValue: 200, actualWeightPercent: 20, targetWeightPercent: 40, driftPercentagePoints: -20, driftValue: -200 }
        ]);
        // Drill-down: holdings behind each category sum to the row, and
        // the reconciliation identity holds against the total.
        expect(result.rows[0].holdings.map((h) => [h.accountId, h.instrumentId, h.marketValue]))
            .toEqual([['account-1', 'equity-1', 600], ['account-2', 'equity-2', 200]]);
        expect(result.reconciliation).toMatchObject({
            totalValue: 1000, rowsActualValue: 1000, holdingsActualValue: 1000,
            difference: 0, actualWeightPercentTotal: 100, targetWeightPercentTotal: 100,
            identityHolds: true
        });
        expect(result.hhi).toBeCloseTo(0.68);
        expect(result.effectiveCategoryCount).toBeCloseTo(1 / 0.68);
    });
    it('supports account-scoped policies without mixing accounts', () => {
        const result = analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', 1, 900), position('account-2', 'fund-1', 1, 100)], instruments, accounts,
            policy: policy({ scope: 'account', accountId: 'account-1', targets: [{ key: 'Equity', weightPercent: 100 }] }), asOfDate });
        expect(result.totalValue).toBe(900);
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0].driftPercentagePoints).toBe(0);
    });
    it('supports instrument-specific targets and exposes unplanned holdings at zero target', () => {
        const result = analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', 1, 700), position('account-1', 'fund-1', 1, 300)], instruments, accounts,
            policy: policy({ groupBy: 'instrument', targets: [{ key: 'equity-1', weightPercent: 100 }] }), asOfDate });
        expect(result.rows.map((row) => [row.key, row.targetWeightPercent, row.driftPercentagePoints])).toEqual([['equity-1', 100, -30], ['fund-1', 0, 30]]);
    });
    it('suppresses partial allocations when any open position lacks valuation', () => {
        const result = analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', 1, 700), position('account-1', 'fund-1', 1, null)], instruments, accounts, policy: policy(), asOfDate });
        expect(result.status).toBe('unavailable');
        expect(result.rows).toEqual([]);
    });
    it('keeps currencies separate and returns empty for no positive holdings', () => {
        const result = analyzeInvestmentAllocation({ positions: [position('account-usd', 'bond-usd', 1, 500, 'USD')], instruments, accounts, policy: policy(), asOfDate });
        expect(result.totalValue).toBe(0);
        expect(result.status).toBe('empty');
    });
    it('rejects negative position quantities and market values', () => {
        expect(() => analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', -1, 10)], instruments, accounts, policy: policy(), asOfDate })).toThrow(/quantity/);
        expect(() => analyzeInvestmentAllocation({ positions: [position('account-1', 'equity-1', 1, -10)], instruments, accounts, policy: policy(), asOfDate })).toThrow(/market value/);
    });
});

describe('bitemporal allocation policy selection', () => {
    it('does not expose a future-effective or not-yet-recorded policy version', () => {
        const versions = [
            policy(),
            policy({ id: 'policy-v2', version: 2, effectiveFrom: '2026-12-01', recordedAt: '2026-11-01T00:00:00.000Z' }),
            policy({ id: 'policy-v3', version: 3, effectiveFrom: '2026-06-01', recordedAt: '2026-12-01T00:00:00.000Z' })
        ];
        const selected = selectInvestmentAllocationPolicy(versions, {
            asOfDate: new Date('2026-11-01T23:59:59.999Z'),
            recordedAtCutoff: new Date('2026-11-15T00:00:00.000Z'),
            scope: 'portfolio', currency: 'INR'
        }, { accounts, instruments });
        expect(selected.id).toBe('policy-v1');
    });
    it('returns null when no policy is effective and known at the requested cutoffs', () => {
        expect(selectInvestmentAllocationPolicy([policy()], {
            asOfDate: new Date('2025-12-31T23:59:59.999Z'),
            recordedAtCutoff: new Date('2026-01-01T00:00:00.000Z'),
            scope: 'portfolio', currency: 'INR'
        }, { accounts, instruments })).toBeNull();
    });
});

describe('allocation analysis cutoff guards', () => {
    it('rejects a policy that is not effective and recorded by the analysis cutoffs', () => {
        expect(() => analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 100)], instruments, accounts,
            policy: policy({ effectiveFrom: '2026-12-01' }), asOfDate
        })).toThrow(/not both effective and known/);
        expect(() => analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 100)], instruments, accounts,
            policy: policy({ recordedAt: '2026-12-01T00:00:00.000Z' }), asOfDate
        })).toThrow(/not both effective and known/);
    });
    it('rejects positions whose account metadata is missing or currency-inconsistent', () => {
        expect(() => analyzeInvestmentAllocation({
            positions: [position('unknown-account', 'equity-1', 1, 100)], instruments, accounts, policy: policy(), asOfDate
        })).toThrow(/unknown account/);
        expect(() => analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 100, 'USD')], instruments, accounts,
            policy: policy({ scope: 'account', accountId: 'account-1', targets: [{ key: 'Equity', weightPercent: 100 }] }), asOfDate
        })).toThrow(/wrong-currency instrument/);
    });

});

describe('classification-grouped allocation (C→K consumption)', () => {
    const classifications = [
        { id: 'c1', instrumentId: 'equity-1', assetClass: 'equity', sector: 'Banking', capBand: 'large',
            provenance: 'user-entered', effectiveFrom: '2025-01-01', recordedAt: '2025-01-02T00:00:00.000Z' },
        { id: 'c2', instrumentId: 'fund-1', assetClass: 'equity', fundCategory: 'flexi-cap', geography: 'india',
            provenance: 'imported', sourceName: 'Statement', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' }
    ];
    const positions = [
        position('account-1', 'equity-1', 10, 60000),
        position('account-1', 'equity-2', 10, 10000),
        position('account-1', 'fund-1', 100, 30000)
    ];
    it('matches case and spacing variants across holdings and immutable sector targets', () => {
        const aliases = [
            { ...classifications[0], sector: 'private banking' },
            { ...classifications[0], id: 'c3', instrumentId: 'equity-2', sector: 'Private Banking' },
        ];
        // One target per canonical sector (review fix): spelling-variant
        // holdings match it, but variant duplicate targets are refused
        // (see the canonical-duplicate regression test below).
        const targets = [{ key: 'Private  Banking', weightPercent: 70 },
            { key: 'Unclassified', weightPercent: 30 }];
        const result = analyzeInvestmentAllocation({ positions, instruments, accounts, asOfDate,
            classifications: aliases, policy: policy({ groupBy: 'sector', targets }) });
        expect(result.rows).toHaveLength(2);
        expect(result.rows.find((row) => row.key === 'Private Banking')).toMatchObject({
            actualValue: 70000, actualWeightPercent: 70, targetWeightPercent: 70, driftValue: 0,
        });
        expect(result.rows.find((row) => row.key === 'unclassified')).toMatchObject({
            actualValue: 30000, targetWeightPercent: 30, driftValue: 0,
        });
        expect(targets[0].key).toBe('Private  Banking');
    });

    it('offers one sector target option per case-folded identity (A01-C04-03)', () => {
        expect(sectorTargetOptions([
            { sector: 'banking' }, { sector: ' Banking ' }, { sector: 'BANKING' },
            { sector: 'Energy' }, { sector: 'Unclassified' }, { sector: undefined }, {},
        ])).toEqual(['Banking', 'Energy']);
        expect(sectorTargetOptions([])).toEqual([]);
        expect(() => sectorTargetOptions([{ sector: 42 }]))
            .toThrow(new TypeError('Sector must be a non-empty string.'));
    });

    it('preserves recorded sector target keys exactly while matching canonically (WP30-02)', () => {
        const sectorPolicy = policy({ groupBy: 'sector', targets: [
            { key: '  Private   Banking ', weightPercent: 70 },
            { key: 'unclassified', weightPercent: 30 },
        ] });
        const validated = validateInvestmentAllocationPolicy(sectorPolicy, { accounts, instruments });
        expect(validated.targets[0].key).toBe('  Private   Banking ');
        // Save/reload + revalidation keeps the historical key exact.
        expect(validateInvestmentAllocationPolicy(
            JSON.parse(JSON.stringify(validated)), { accounts, instruments }).targets[0].key)
            .toBe('  Private   Banking ');
        const aliases = [
            { ...classifications[0], sector: 'private banking' },
            { ...classifications[0], id: 'c3', instrumentId: 'equity-2', sector: 'PRIVATE BANKING' },
        ];
        const result = analyzeInvestmentAllocation({ positions, instruments, accounts, asOfDate,
            classifications: aliases, policy: sectorPolicy });
        expect(result.rows.find((row) => row.key === 'Private Banking')).toMatchObject({
            actualValue: 70000, targetWeightPercent: 70, driftValue: 0,
        });
        // Drill-down keeps each recorded classification label exact.
        expect(result.rows.find((row) => row.key === 'Private Banking').holdings
            .map((holding) => holding.classification.sector.value).sort())
            .toEqual(['PRIVATE BANKING', 'private banking']);
        for (const key of [42, null, true, {}, []]) {
            expect(() => validateInvestmentAllocationPolicy(
                policy({ groupBy: 'sector', targets: [{ key, weightPercent: 100 }] }),
                { accounts, instruments }))
                .toThrow(new TypeError('Allocation target key must be a non-empty string.'));
        }
    });

    it('refuses canonical duplicate sector targets and unbounded raw labels (review fix)', () => {
        for (const targets of [
            [{ key: 'Banking', weightPercent: 50 }, { key: ' Banking ', weightPercent: 50 }],
            [{ key: 'BANKING', weightPercent: 50 }, { key: 'banking', weightPercent: 50 }],
            [{ key: 'Private  Banking', weightPercent: 50 }, { key: 'private banking', weightPercent: 50 }],
        ]) {
            expect(() => validateInvestmentAllocationPolicy(
                policy({ groupBy: 'sector', targets }), { accounts, instruments }))
                .toThrow(new RangeError('Allocation target keys must be unique within a policy.'));
        }
        expect(() => validateInvestmentAllocationPolicy(
            policy({ groupBy: 'sector', targets: [{ key: ' '.repeat(300) + 'Banking', weightPercent: 100 }] }),
            { accounts, instruments }))
            .toThrow(new RangeError('Sector target keys must be at most 256 characters as recorded.'));
    });

    it('keeps the literal missing sector in agreement with allocation coverage and drill-down', () => {
        const result = analyzeInvestmentAllocation({ positions, instruments, accounts, asOfDate,
            classifications: [{ ...classifications[0], sector: 'UNCLASSIFIED' }],
            policy: policy({ groupBy: 'sector', targets: [{ key: 'unclassified', weightPercent: 100 }] }) });
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]).toMatchObject({ key: 'unclassified', actualWeightPercent: 100 });
        expect(result.rows[0].holdings.every((item) => item.missingClassificationDimensions.includes('sector'))).toBe(true);
        expect(result.classificationCoverage.dimensions.find((row) => row.dimension === 'sector'))
            .toMatchObject({ classifiedValueMinorUnits: 0, unclassifiedValueMinorUnits: 10_000_000 });
    });

    it('groups by sector with an explicit unclassified bucket, never inferred', () => {
        const result = analyzeInvestmentAllocation({ positions, instruments, accounts, asOfDate, classifications,
            policy: policy({ groupBy: 'sector', targets: [{ key: 'Banking', weightPercent: 50 }, { key: 'unclassified', weightPercent: 50 }] }) });
        expect(result.status).toBe('available');
        expect(result.rows.find((r) => r.key === 'Banking')).toMatchObject({ actualValue: 60000, actualWeightPercent: 60 });
        expect(result.rows.find((r) => r.key === 'unclassified')).toMatchObject({ actualValue: 40000, actualWeightPercent: 40 });
        const sector = result.classificationCoverage.dimensions.find((d) => d.dimension === 'sector');
        expect(sector.unclassifiedInstrumentIds).toEqual(expect.arrayContaining(['equity-2', 'fund-1']));
        expect(sector.staleInstrumentIds).toEqual(['equity-1']); // effective 2025-01-01
    });
    it('groups by asset class and cap band; validates dimension target values', () => {
        const byAsset = analyzeInvestmentAllocation({ positions, instruments, accounts, asOfDate, classifications,
            policy: policy({ groupBy: 'assetClass', targets: [{ key: 'equity', weightPercent: 90 }, { key: 'unclassified', weightPercent: 10 }] }) });
        expect(byAsset.rows.find((r) => r.key === 'equity').actualValue).toBe(90000);
        expect(() => validateInvestmentAllocationPolicy(
            policy({ groupBy: 'capBand', targets: [{ key: 'huge', weightPercent: 100 }] }), { accounts, instruments }))
            .toThrow(/unsupported capBand/);
        expect(validateInvestmentAllocationPolicy(
            policy({ groupBy: 'geography', targets: [{ key: 'india', weightPercent: 100 }] }), { accounts, instruments }).groupBy).toBe('geography');
    });
});

describe('allocation drill-down, coverage and fail-closed reconciliation (fin-intel C)', () => {
    const classification = (overrides = {}) => ({
        id: 'class-1', instrumentId: 'equity-1', assetClass: 'equity', sector: 'Banking',
        provenance: 'user-entered', effectiveFrom: '2026-01-01',
        recordedAt: '2026-01-02T00:00:00.000Z', ...overrides
    });
    it('drills classification groups to holdings and names unclassified coverage', () => {
        const result = analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 700), position('account-1', 'fund-1', 1, 300)],
            instruments, accounts,
            policy: policy({ groupBy: 'assetClass', targets: [
                { key: 'equity', weightPercent: 70 }, { key: 'unclassified', weightPercent: 30 }] }),
            asOfDate, classifications: [classification()]
        });
        const equity = result.rows.find((row) => row.key === 'equity');
        expect(equity.holdings).toHaveLength(1);
        expect(equity.holdings[0].classification.assetClass)
            .toMatchObject({ value: 'equity', provenance: 'user-entered' });
        expect(equity.holdings[0].missingClassificationDimensions).toContain('capBand');
        const unclassified = result.rows.find((row) => row.key === 'unclassified');
        expect(unclassified.holdings[0].instrumentId).toBe('fund-1');
        const coverage = result.classificationCoverage.dimensions
            .find((d) => d.dimension === 'assetClass');
        expect(coverage.classifiedShare).toBeCloseTo(0.7);
        expect(coverage.unclassifiedInstrumentIds).toEqual(['fund-1']);
        expect(result.reconciliation.exceptions.join(' ')).toMatch(/Unclassified/);
    });
    it('does not leak classifications recorded after the recorded-at cutoff', () => {
        const result = analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 100)],
            instruments, accounts,
            policy: policy({ groupBy: 'assetClass', targets: [{ key: 'unclassified', weightPercent: 100 }] }),
            asOfDate, recordedAtCutoff: new Date('2026-06-01T00:00:00.000Z'),
            classifications: [classification({ recordedAt: '2026-12-01T00:00:00.000Z' })]
        });
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0].key).toBe('unclassified');
        expect(result.rows[0].holdings[0].classification.assetClass).toBeNull();
    });
    it('names unvalued holdings in exceptions and refuses duplicate positions', () => {
        const result = analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 700), position('account-1', 'fund-1', 1, null)],
            instruments, accounts, policy: policy(), asOfDate
        });
        expect(result.status).toBe('unavailable');
        expect(result.unvaluedHoldings.map((h) => h.instrumentId)).toEqual(['fund-1']);
        expect(result.exceptions.join(' ')).toMatch(/fund-1/);
        expect(() => analyzeInvestmentAllocation({
            positions: [position('account-1', 'equity-1', 1, 100), position('account-1', 'equity-1', 1, 100)],
            instruments, accounts, policy: policy(), asOfDate
        })).toThrow(/Duplicate position/);
    });
});
