import { describe, expect, it } from 'vitest';

import {
    ASSET_CLASSES,
    classIdForInstrumentType,
    filterAndSortAssetClassRows,
    groupPositionsByAssetClass,
    realEstateManualHoldings,
    summarizeAssetClassRows,
} from './asset-class-views-data.js';

const instruments = [
    { id: 'mf-1', name: 'Index Fund', type: 'MutualFund', currency: 'INR' },
    { id: 'eq-1', name: 'RELIANCE', type: 'Equity', currency: 'INR' },
    { id: 'etf-1', name: 'Nifty ETF', type: 'ETF', currency: 'INR' },
    { id: 'fd-1', name: 'Bank FD', type: 'FixedDeposit', currency: 'INR' },
    { id: 'ppf-1', name: 'PPF', type: 'PublicProvidentFund', currency: 'INR' },
    { id: 're-1', name: 'REIT', type: 'RealEstateInvestment', currency: 'INR' },
    { id: 'gold-1', name: 'Gold ETF', type: 'Gold', currency: 'INR' },
];

function position(instrumentId, overrides = {}) {
    return {
        instrumentId, instrumentName: instruments.find((item) => item.id === instrumentId).name,
        accountId: 'acct-1', accountName: 'Brokerage', currency: 'INR',
        quantity: 10, costBasis: 1000, marketValue: 1200, unrealizedGain: 200,
        realizedGain: 0, dividendIncome: 10, interestIncome: 0, ...overrides,
    };
}

describe('asset-class grouping', () => {
    it('maps every instrument type to exactly one class', () => {
        expect(classIdForInstrumentType('MutualFund')).toBe('mutual-funds');
        expect(classIdForInstrumentType('Equity')).toBe('indian-equities');
        expect(classIdForInstrumentType('ETF')).toBe('indian-equities');
        expect(classIdForInstrumentType('Bond')).toBe('fixed-income-retirement');
        expect(classIdForInstrumentType('FixedDeposit')).toBe('fixed-income-retirement');
        expect(classIdForInstrumentType('PublicProvidentFund')).toBe('fixed-income-retirement');
        expect(classIdForInstrumentType('NationalPensionSystem')).toBe('fixed-income-retirement');
        expect(classIdForInstrumentType('RealEstateInvestment')).toBe('real-estate');
        expect(classIdForInstrumentType('Gold')).toBeNull();
        expect(ASSET_CLASSES).toHaveLength(4);
    });

    it('groups positions and keeps unclassified holdings separate', () => {
        const positions = [
            position('mf-1'), position('eq-1'), position('etf-1'), position('fd-1'),
            position('ppf-1'), position('re-1'), position('gold-1'),
        ];
        const { grouped, unclassified } = groupPositionsByAssetClass(positions, instruments, [
            { instrumentId: 'eq-1', date: '2026-11-28', price: 100 },
            { instrumentId: 'eq-1', date: '2026-11-30', price: 120 },
        ]);
        expect(grouped.get('mutual-funds')).toHaveLength(1);
        expect(grouped.get('indian-equities')).toHaveLength(2);
        expect(grouped.get('fixed-income-retirement')).toHaveLength(2);
        expect(grouped.get('real-estate')).toHaveLength(1);
        expect(unclassified).toHaveLength(1);
        expect(unclassified[0].instrumentName).toBe('Gold ETF');
        expect(grouped.get('indian-equities').find((row) => row.instrumentId === 'eq-1').latestValuationDate).toBe('2026-11-30');
        expect(() => groupPositionsByAssetClass([{
            instrumentId: 'nope', instrumentName: 'Unknown', accountId: 'acct-1', accountName: 'Brokerage',
            currency: 'INR', quantity: 1, costBasis: 1, marketValue: 1, unrealizedGain: 0, realizedGain: 0,
            dividendIncome: 0, interestIncome: 0,
        }], instruments)).toThrow('unknown instrument');
    });

    it('carries unapplied corporate-action flags through grouping (Wave N)', () => {
        const unapplied = [{
            eventId: 'event-merger-1', type: 'merger', instrumentId: 'eq-1',
            effectiveAt: '2026-11-01T00:00:00.000Z', reason: 'economics unmodelled',
        }];
        const doubleCounts = [{ eventId: 'event-div-1' }];
        const { grouped } = groupPositionsByAssetClass([
            position('eq-1', {
                unappliedCorporateActions: unapplied,
                possibleDividendDoubleCounts: doubleCounts,
            }),
            position('mf-1'),
        ], instruments);
        const equity = grouped.get('indian-equities')[0];
        expect(equity.unappliedCorporateActions).toEqual(unapplied);
        expect(equity.possibleDividendDoubleCounts).toEqual(doubleCounts);
        // Copied, not aliased: mutating the row cannot rewrite the position.
        expect(equity.unappliedCorporateActions).not.toBe(unapplied);
        // Positions without flags group with empty arrays, never undefined.
        expect(grouped.get('mutual-funds')[0].unappliedCorporateActions).toEqual([]);
        expect(grouped.get('mutual-funds')[0].possibleDividendDoubleCounts).toEqual([]);
        const manual = realEstateManualHoldings([{
            assetClass: 'Property', description: 'Plot', valueMinorUnits: 200,
            valuationBasis: 'manual-estimate', valuationSource: 'Broker quote',
            asOf: '2026-11-30', memberId: 'm1',
        }]);
        expect(manual[0].unappliedCorporateActions).toEqual([]);
    });

    it('summarizes totals per currency and flags missing valuations', () => {
        const rows = [position('mf-1'), position('eq-1', { marketValue: null, unrealizedGain: null })];
        const summary = summarizeAssetClassRows(rows);
        expect(summary).toHaveLength(1);
        expect(summary[0]).toMatchObject({
            currency: 'INR', holdings: 2, costBasis: 2000, marketValue: 1200,
            marketValueKnown: false, missingValuation: 1, unrealizedGainKnown: false,
        });
    });

    it('filters by name and sorts by value or name', () => {
        const rows = [position('mf-1'), position('eq-1'), position('etf-1')];
        expect(filterAndSortAssetClassRows(rows, { query: 'etf' })).toHaveLength(1);
        expect(filterAndSortAssetClassRows(rows, { sort: 'name-asc' }).map((row) => row.instrumentName))
            .toEqual(['Index Fund', 'Nifty ETF', 'RELIANCE']);
        expect(filterAndSortAssetClassRows(rows, { sort: 'value-asc' })[0].instrumentName).toBe('Index Fund');
        expect(() => filterAndSortAssetClassRows(rows, { sort: 'nope' })).toThrow('Unsupported asset-class sort');
    });

    it('admits only explicitly real-estate manual holdings', () => {
        const holdings = [
            { assetClass: 'Real estate', description: 'Flat', valueMinorUnits: 100, valuationBasis: 'verified', valuationSource: 'Deed', asOf: '2026-11-30', memberId: 'm1' },
            { assetClass: 'Property', description: 'Plot', valueMinorUnits: 200, valuationBasis: 'manual-estimate', valuationSource: 'Broker quote', asOf: '2026-11-30', memberId: 'm1' },
            { assetClass: 'Gold', description: 'Coins', valueMinorUnits: 300, valuationBasis: 'verified', valuationSource: 'Jeweller', asOf: '2026-11-30', memberId: 'm1' },
        ];
        const rows = realEstateManualHoldings(holdings);
        expect(rows).toHaveLength(2);
        expect(rows[0].marketValue).toBe(1);
        expect(rows[1].valuationBasis).toBe('manual-estimate');
    });
});
