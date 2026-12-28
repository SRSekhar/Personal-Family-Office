import { describe, expect, it } from 'vitest';
import {
    analyzePortfolioRisk,
    classificationConflicts,
    monthlyExpensesMinorUnitsFromInput,
    renderPortfolioRiskHtml,
    riskHoldingsFromPositions,
} from './portfolio-risk.js';

const instruments = [
    { id: 'a', name: 'Stock A', type: 'Equity', currency: 'INR' },
    { id: 'f', name: 'Fund F', type: 'MutualFund', currency: 'INR' },
    { id: 'b', name: 'Bond B', type: 'Bond', currency: 'INR' },
];
const positions = [
    {
        instrumentId: 'a',
        instrumentName: 'Stock A',
        quantity: 10,
        marketValue: 6000,
        valuationAsOf: '2026-12-18',
        valuationSourceType: 'provider',
    },
    {
        instrumentId: 'a',
        instrumentName: 'Stock A',
        quantity: 5,
        marketValue: 3000,
        valuationAsOf: '2026-12-18',
        valuationSourceType: 'provider',
    },
    {
        instrumentId: 'f',
        instrumentName: 'Fund F',
        quantity: 100,
        marketValue: 500,
        valuationAsOf: '2026-10-01',
        valuationSourceType: 'manual',
    },
    {
        instrumentId: 'b',
        instrumentName: 'Bond B',
        quantity: 1,
        marketValue: null,
        valuationAsOf: null,
        valuationSourceType: null,
    },
];
const asOf = new Date('2026-12-19T00:00:00Z');

describe('portfolio risk dashboard mapping', () => {
    it('consolidates accounts per instrument, converts rupees to paise, marks stale/unavailable', () => {
        const holdings = riskHoldingsFromPositions(positions, instruments, asOf);
        expect(holdings).toHaveLength(3);
        expect(holdings[0]).toMatchObject({
            kind: 'stock',
            bucket: 'equity',
            valueMinorUnits: 900_000,
            valuationStatus: 'verified',
        });
        expect(holdings[1]).toMatchObject({
            kind: 'fund',
            valueMinorUnits: 50_000,
            valuationStatus: 'stale',
        });
        expect(holdings[1].bucket).toBeUndefined(); // fund asset class not inferred
        expect(holdings[2]).toMatchObject({
            bucket: 'debt',
            valueMinorUnits: null,
            valuationStatus: 'unavailable',
        });
    });

    it('weights stale and manual shares by value regardless of account order', () => {
        const fresh = { ...positions[0], accountId: 'one', marketValue: 300 };
        const oldManual = { ...positions[1], accountId: 'two', marketValue: 100,
            valuationAsOf: '2025-01-01', valuationSourceType: 'manual' };
        const recentManual = { ...fresh, accountId: 'three', marketValue: 100, valuationSourceType: 'manual' };
        for (const rows of [[fresh, oldManual, recentManual], [recentManual, oldManual, fresh]]) {
            expect(riskHoldingsFromPositions(rows, instruments, asOf)).toMatchObject([
                { valuationStatus: 'stale', valueMinorUnits: 50_000 },
            ]);
            expect(analyzePortfolioRisk(rows, instruments, asOf)).toMatchObject({
                staleShare: 0.2, estimatedShare: 0.4, valuedTotalMinorUnits: 50_000, holdingCount: 1,
            });
        }
        const missing = { ...oldManual, marketValue: null };
        for (const rows of [[fresh, missing], [missing, fresh]]) {
            expect(analyzePortfolioRisk(rows, instruments, asOf)).toMatchObject({
                unavailableCount: 1, valuedTotalMinorUnits: 0, staleShare: 0, estimatedShare: 0,
            });
        }
    });

    it('ignores zero-value stale components in a positive-value quality breakdown', () => {
        const fresh = positions[0];
        const zero = { ...positions[1], marketValue: 0, valuationAsOf: '2025-01-01' };
        for (const rows of [[zero, fresh], [fresh, zero]]) {
            expect(riskHoldingsFromPositions(rows, instruments, asOf)[0].valuationStatus).toBe('verified');
            expect(analyzePortfolioRisk(rows, instruments, asOf).staleShare).toBe(0);
        }
    });

    it('discloses reserved sector labels as missing in risk and classification coverage', () => {
        const classifications = [{ id: 'c1', instrumentId: 'a', sector: 'Unclassified',
            provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' }];
        const summary = analyzePortfolioRisk([positions[0]], instruments, asOf, { classifications });
        expect(summary.sectorExposure).toEqual([]);
        expect(summary.valueWithoutSectorMinorUnits).toBe(600_000);
        expect(summary.classificationCoverage.dimensions.find((row) => row.dimension === 'sector'))
            .toMatchObject({ classifiedValueMinorUnits: 0, unclassifiedValueMinorUnits: 600_000 });
    });

    it('renders warnings next to figures and explicit unavailable states', () => {
        const summary = analyzePortfolioRisk(positions, instruments, asOf);
        const html = renderPortfolioRiskHtml(summary, 'INR');
        expect(html).toContain('Asset distribution');
        expect(html).toContain('single-stock guardrail');
        expect(html).toContain('Sector exposure unavailable');
        expect(html).toContain('Market-cap exposure unavailable');
        expect(html).toContain('Bond B'); // unavailable named
        expect(html).toContain('Drawdown/volatility unavailable');
    });

    it('positions carry no cash: liquidity unavailable, no false ₹0 emergency warning', () => {
        const summary = analyzePortfolioRisk(positions, instruments, asOf, {
            monthlyExpensesMinorUnits: 25_000,
        });
        expect(summary.liquidMinorUnits).toBeNull();
        expect(summary.emergencyCoverMonths).toBeNull();
        expect(summary.warnings.map((w) => w.code)).not.toContain('emergency-fund');
        const html = renderPortfolioRiskHtml(summary, 'INR');
        expect(html).toContain('Liquidity unavailable');
        expect(html).not.toContain('below the 3-month guardrail');
        expect(html).not.toContain('covers 0.0 months');
    });

    it('same-name instruments render as distinct rows with their own warnings', () => {
        const sameNameInstruments = [
            { id: 'f1', name: 'Index Fund', type: 'MutualFund', currency: 'INR' },
            { id: 'f2', name: 'Index Fund', type: 'MutualFund', currency: 'INR' },
        ];
        const sameNamePositions = [
            {
                instrumentId: 'f1',
                instrumentName: 'Index Fund',
                quantity: 10,
                marketValue: 9000,
                valuationAsOf: '2026-12-18',
                valuationSourceType: 'provider',
            },
            {
                instrumentId: 'f2',
                instrumentName: 'Index Fund',
                quantity: 10,
                marketValue: 1000,
                valuationAsOf: '2026-12-18',
                valuationSourceType: 'provider',
            },
        ];
        const summary = analyzePortfolioRisk(sameNamePositions, sameNameInstruments, asOf);
        expect(summary.instrumentExposure.map((r) => [r.key, r.label, r.share])).toEqual([
            ['f1', 'Index Fund', 0.9],
            ['f2', 'Index Fund', 0.1],
        ]);
        expect(summary.concentrationIndex).toBeCloseTo(0.82); // 0.9² + 0.1², not merged 1
        const html = renderPortfolioRiskHtml(summary, 'INR');
        // Two rows + warning inline and in list + both names in the
        // sector fail-closed reason (no sector classification recorded).
        expect(html.match(/Index Fund/g)).toHaveLength(6);
        expect(html).toContain('Sector exposure unavailable');
        expect(html).toContain('single-fund guardrail');
    });

    it('empty state is explicit', () => {
        const summary = analyzePortfolioRisk([], instruments, asOf);
        expect(renderPortfolioRiskHtml(summary)).toContain('No open positions');
    });

    it('uses a single knowledge instant for risk exposures, conflicts and coverage', () => {
        const held = [positions[0]];
        const before = { id: 'known', instrumentId: 'a', assetClass: 'equity',
            provenance: 'user-entered', effectiveFrom: '2026-01-01', recordedAt: '2026-01-02T00:00:00.000Z' };
        const correction = { ...before, id: 'later', assetClass: 'debt', sector: 'Government',
            recordedAt: '2026-12-19T00:00:00.001Z' };
        const classifications = [before, correction];
        const historical = analyzePortfolioRisk(held, instruments, asOf, { classifications });
        expect(historical.sectorExposure).toEqual([]);
        expect(historical.classificationConflicts).toEqual([]);
        expect(historical.classificationCoverage.dimensions.find((row) => row.dimension === 'sector'))
            .toMatchObject({ classifiedValueMinorUnits: 0, unclassifiedInstrumentIds: ['a'] });
        expect(riskHoldingsFromPositions(held, instruments, asOf, classifications)[0].sector).toBeUndefined();
        expect(classificationConflicts(held, instruments, asOf, classifications)).toEqual([]);

        const recordedAtCutoff = new Date(correction.recordedAt);
        const revised = analyzePortfolioRisk(held, instruments, asOf, { classifications, recordedAtCutoff });
        expect(revised.sectorExposure).toEqual([{ key: 'Government', valueMinorUnits: 600_000, share: 1 }]);
        expect(revised.classificationConflicts).toMatchObject([{ ledgerBucket: 'equity', classificationBucket: 'debt' }]);
        expect(revised.classificationCoverage.dimensions.find((row) => row.dimension === 'sector'))
            .toMatchObject({ classifiedValueMinorUnits: 600_000, unclassifiedInstrumentIds: [] });
        const live = analyzePortfolioRisk(held, instruments, recordedAtCutoff, { classifications });
        expect(live.sectorExposure).toEqual(revised.sectorExposure);
        const replay = analyzePortfolioRisk(held, instruments, recordedAtCutoff, { classifications, recordedAtCutoff: asOf });
        expect(replay.classificationConflicts).toEqual([]);
        expect(replay.sectorExposure).toEqual([]);
    });

    it('rejects invalid risk cutoffs even with no positions or classifications', () => {
        for (const recordedAtCutoff of [null, new Date(NaN), asOf.toISOString()]) {
            expect(() => analyzePortfolioRisk([], instruments, asOf, { recordedAtCutoff }))
                .toThrow(/cutoffs/);
        }
    });

    it('consumes classification master: sector/cap filled, fund bucket from classification only', () => {
        const classifications = [
            {
                id: 'c-a',
                instrumentId: 'a',
                assetClass: 'equity',
                sector: 'Banking',
                capBand: 'small',
                provenance: 'user-entered',
                effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-02T00:00:00.000Z',
            },
            {
                id: 'c-f',
                instrumentId: 'f',
                assetClass: 'debt',
                sector: 'Government',
                provenance: 'user-entered',
                effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-02T00:00:00.000Z',
            },
        ];
        const holdings = riskHoldingsFromPositions(positions, instruments, asOf, classifications);
        expect(holdings[0]).toMatchObject({
            bucket: 'equity',
            sector: 'Banking',
            capBand: 'small',
        });
        expect(holdings[1]).toMatchObject({ bucket: 'debt', sector: 'Government' });
        const summary = analyzePortfolioRisk(positions, instruments, asOf, { classifications });
        expect(summary.sectorExposure.map((r) => r.key)).toContain('Banking');
        expect(summary.capExposure.map((r) => r.key)).toEqual(['small']);
        const html = renderPortfolioRiskHtml(summary, 'INR');
        expect(html).toContain('Sector exposure');
        expect(html).not.toContain('Sector exposure unavailable');
        // Future-effective classification does not leak into as-of.
        const future = [{ ...classifications[0], effectiveFrom: '2027-01-01' }];
        expect(
            riskHoldingsFromPositions(positions, instruments, asOf, future)[0].sector,
        ).toBeUndefined();
        // Unknown instrument classification fails closed.
        expect(() =>
            riskHoldingsFromPositions(positions, instruments, asOf, [
                { ...classifications[0], instrumentId: 'nope' },
            ]),
        ).toThrow(/unknown instrument/);
    });
});

describe('portfolio-risk monthly expenses input (ruling 5B)', () => {
    it('blank is not supplied and exact rupees convert to minor units', () => {
        expect(monthlyExpensesMinorUnitsFromInput('')).toBeUndefined();
        expect(monthlyExpensesMinorUnitsFromInput(undefined)).toBeUndefined();
        expect(monthlyExpensesMinorUnitsFromInput('45000.75')).toBe(4500075);
    });

    it('refuses sub-paise expenses instead of rounding them', () => {
        expect(() => monthlyExpensesMinorUnitsFromInput('45000.755')).toThrow(
            /Monthly expenses \(₹\) must be exact to paise; sub-paise amounts are refused/,
        );
    });
});
