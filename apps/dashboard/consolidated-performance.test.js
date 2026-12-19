import { describe, expect, it } from 'vitest';

import { consolidatedPerformanceLines } from './consolidated-performance.js';

describe('consolidatedPerformanceLines', () => {
    it('renders unavailable figures with reasons, never estimates', () => {
        const lines = Object.fromEntries(consolidatedPerformanceLines({
            cashFlowBasis: 'transaction',
            currency: 'INR',
            investedPaise: 100000,
            withdrawnPaise: 0,
            netInvestedPaise: 100000,
            currentValuePaise: null,
            valuedCurrentValuePaise: 0,
            unvaluedOpenPositionCount: 1,
            cashBalancePaise: null,
            realizedGainPaise: 0,
            unrealizedGainPaise: null,
            dividendIncomePaise: 0,
            interestIncomePaise: 0,
            feesPaise: 0,
            taxesPaise: 0,
            absoluteReturn: { value: null, unavailableReason: 'partial total' },
            xirr: { value: null, unavailableReason: 'partial total' },
            timeWeightedReturn: { value: null, unavailableReason: 'needs snapshots' },
            valuationQuality: 'unavailable',
            staleAfterDays: 30,
            contributionCadence: {
                contributionCount: 1,
                distinctContributionMonths: 1,
                averageMonthlyContributionPaise: 100000,
            },
        }));
        expect(lines['Current value (holdings)']).toContain('Unavailable');
        expect(lines['XIRR (money-weighted, annualised)']).toContain('partial total');
        expect(lines['Time-weighted return']).toContain('needs snapshots');
        expect(lines['Valuation quality']).toContain('unavailable');
    });
});
