import { describe, expect, it } from 'vitest';
import { analyzePortfolioRisk, renderPortfolioRiskHtml, riskHoldingsFromPositions } from './portfolio-risk.js';

const instruments = [
    { id: 'a', name: 'Stock A', type: 'Equity', currency: 'INR' },
    { id: 'f', name: 'Fund F', type: 'MutualFund', currency: 'INR' },
    { id: 'b', name: 'Bond B', type: 'Bond', currency: 'INR' },
];
const positions = [
    { instrumentId: 'a', instrumentName: 'Stock A', quantity: 10, marketValue: 6000, valuationAsOf: '2026-12-18', valuationSourceType: 'provider' },
    { instrumentId: 'a', instrumentName: 'Stock A', quantity: 5, marketValue: 3000, valuationAsOf: '2026-12-18', valuationSourceType: 'provider' },
    { instrumentId: 'f', instrumentName: 'Fund F', quantity: 100, marketValue: 500, valuationAsOf: '2026-10-01', valuationSourceType: 'manual' },
    { instrumentId: 'b', instrumentName: 'Bond B', quantity: 1, marketValue: null, valuationAsOf: null, valuationSourceType: null },
];
const asOf = new Date('2026-12-19T00:00:00Z');

describe('portfolio risk dashboard mapping', () => {
    it('consolidates accounts per instrument, converts rupees to paise, marks stale/unavailable', () => {
        const holdings = riskHoldingsFromPositions(positions, instruments, asOf);
        expect(holdings).toHaveLength(3);
        expect(holdings[0]).toMatchObject({ kind: 'stock', bucket: 'equity', valueMinorUnits: 900_000, valuationStatus: 'verified' });
        expect(holdings[1]).toMatchObject({ kind: 'fund', valueMinorUnits: 50_000, valuationStatus: 'stale' });
        expect(holdings[1].bucket).toBeUndefined(); // fund asset class not inferred
        expect(holdings[2]).toMatchObject({ bucket: 'debt', valueMinorUnits: null, valuationStatus: 'unavailable' });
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
        const summary = analyzePortfolioRisk(positions, instruments, asOf, { monthlyExpensesMinorUnits: 25_000 });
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
            { instrumentId: 'f1', instrumentName: 'Index Fund', quantity: 10, marketValue: 9000, valuationAsOf: '2026-12-18', valuationSourceType: 'provider' },
            { instrumentId: 'f2', instrumentName: 'Index Fund', quantity: 10, marketValue: 1000, valuationAsOf: '2026-12-18', valuationSourceType: 'provider' },
        ];
        const summary = analyzePortfolioRisk(sameNamePositions, sameNameInstruments, asOf);
        expect(summary.instrumentExposure.map((r) => [r.key, r.label, r.share]))
            .toEqual([['f1', 'Index Fund', 0.9], ['f2', 'Index Fund', 0.1]]);
        expect(summary.concentrationIndex).toBeCloseTo(0.82); // 0.9² + 0.1², not merged 1
        const html = renderPortfolioRiskHtml(summary, 'INR');
        expect(html.match(/Index Fund/g)).toHaveLength(4); // two rows + warning inline and in list
        expect(html).toContain('single-fund guardrail');
    });

    it('empty state is explicit', () => {
        const summary = analyzePortfolioRisk([], instruments, asOf);
        expect(renderPortfolioRiskHtml(summary)).toContain('No open positions');
    });
});
