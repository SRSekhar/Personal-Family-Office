import { describe, expect, it } from 'vitest';

import { consolidatedPerformanceDrilldown, consolidatedPerformanceLines } from './consolidated-performance.js';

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

    it('renders mixed basis, funded-only cash and warnings', () => {
        const lines = consolidatedPerformanceLines({
            cashFlowBasis: 'mixed',
            currency: 'INR',
            investedPaise: 150000,
            withdrawnPaise: 0,
            netInvestedPaise: 150000,
            currentValuePaise: 160000,
            valuedCurrentValuePaise: 160000,
            unvaluedOpenPositionCount: 0,
            cashBalancePaise: 5000,
            realizedGainPaise: 0,
            unrealizedGainPaise: 10000,
            dividendIncomePaise: 5000,
            interestIncomePaise: 0,
            feesPaise: 0,
            taxesPaise: 0,
            absoluteReturn: { value: 0.0667, unavailableReason: null },
            xirr: { value: 0.0667, unavailableReason: null },
            timeWeightedReturn: { value: null, unavailableReason: 'needs snapshots' },
            valuationQuality: 'actual',
            staleAfterDays: 30,
            contributionCadence: {
                contributionCount: 2,
                distinctContributionMonths: 1,
                averageMonthlyContributionPaise: 150000,
            },
            warnings: [
                { kind: 'unfunded-account', message: 'No funding records for account b.' },
                { kind: 'possible-dividend-double-count', message: 'Possible dividend double count.' },
            ],
        });
        const byLabel = Object.fromEntries(lines);
        expect(byLabel['Cash-flow basis']).toContain('Mixed per account');
        expect(byLabel['Ledger cash']).toContain('funded accounts only');
        expect(lines.filter(([label]) => label === 'Warning').map(([, value]) => value))
            .toEqual([
                'No funding records for account b.',
                'Possible dividend double count.',
            ]);
    });
});

describe('consolidatedPerformanceDrilldown', () => {
    it('exposes cash flows and TWR sub-periods behind the figures', () => {
        const drilldown = consolidatedPerformanceDrilldown({
            currency: 'INR',
            externalCashFlows: [
                { date: '2025-01-01T00:00:00.000Z', amountPaise: -100000, kind: 'contribution' },
                { date: '2026-01-01T00:00:00.000Z', amountPaise: 110000, kind: 'terminal-valuation' },
            ],
            timeWeightedSubPeriods: [{
                fromDate: '2025-01-01T00:00:00.000Z', toDate: '2026-01-01T00:00:00.000Z',
                startValuePaise: 100000, endValuePaise: 110000, netExternalFlowPaise: 0, periodReturn: 0.1,
            }],
        });
        expect(drilldown.flows).toHaveLength(2);
        expect(drilldown.flows[0][0]).toContain('contribution');
        expect(drilldown.subPeriods[0][1]).toContain('period return 10.00%');
    });
});
