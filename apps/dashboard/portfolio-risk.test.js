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

    it('empty state is explicit', () => {
        const summary = analyzePortfolioRisk([], instruments, asOf);
        expect(renderPortfolioRiskHtml(summary)).toContain('No open positions');
    });
});
