import { describe, expect, it } from 'vitest';

import {
    consolidateFamilyNetWorth,
    emptyConsolidatedFamilyWealthRecords,
} from './family-shared-ownership.js';

describe('consolidateFamilyNetWorth manual holdings (audit S4-4)', () => {
    const manual = {
        id: 'manual-1', memberId: 'self', valueMinorUnits: 100000,
        valuationBasis: 'verified', ownershipBasis: 'actual',
    };
    it('refuses duplicate manual holding ids instead of double-counting', () => {
        expect(() => consolidateFamilyNetWorth({
            memberIds: ['self'],
            manualHoldings: [manual, { ...manual }],
            records: emptyConsolidatedFamilyWealthRecords(),
        })).toThrow(/Duplicate manual holding id 'manual-1'/);
    });
    it('refuses negative/fractional values and unknown valuation basis', () => {
        for (const bad of [
            { ...manual, valueMinorUnits: -50000.5 },
            { ...manual, valuationBasis: 'garbage' },
        ]) {
            expect(() => consolidateFamilyNetWorth({
                memberIds: ['self'], manualHoldings: [bad],
                records: emptyConsolidatedFamilyWealthRecords(),
            })).toThrow(/Manual holding 'manual-1'/);
        }
    });
});
