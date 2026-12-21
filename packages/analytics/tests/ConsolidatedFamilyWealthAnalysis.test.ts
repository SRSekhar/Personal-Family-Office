import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    Loan,
    LoanType,
    Money,
    Percentage,
    type ConsolidatedFamilyWealthRecords,
} from '@pfo/models';

import {
    analyzeConsolidatedFamilyWealth,
    summarizeLoanRepayment,
} from '../src/ConsolidatedFamilyWealthAnalysis.js';

const records: ConsolidatedFamilyWealthRecords = {
    version: 1,
    sharedAssets: [
        {
            id: 'asset-property-1',
            description: 'Family home (synthetic fixture)',
            assetClass: 'real-estate',
            valueMinorUnits: 800_000_000,
            ownershipBasis: 'actual',
            valuationBasis: 'manual-estimate',
            valuationSource: 'owner estimate, December 2026 (synthetic fixture)',
            asOf: '2026-12-01T00:00:00.000Z',
            recordedAt: '2026-12-02T00:00:00.000Z',
            illiquid: true,
            uncertainty: { lowMinorUnits: 700_000_000, highMinorUnits: 900_000_000 },
            shares: [
                { memberId: 'self', basisPoints: 5000 },
                { memberId: 'spouse', basisPoints: 5000 },
            ],
        },
        {
            id: 'asset-fd-1',
            description: 'Fixed deposit (synthetic fixture)',
            assetClass: 'fixed-deposit',
            valueMinorUnits: 10_000_000,
            ownershipBasis: 'actual',
            valuationBasis: 'verified',
            valuationSource: 'deposit receipt (synthetic fixture)',
            asOf: '2026-12-01T00:00:00.000Z',
            recordedAt: '2026-12-01T00:00:00.000Z',
            illiquid: false,
            shares: [{ memberId: 'self', basisPoints: 10000 }],
        },
    ],
    sharedLiabilities: [
        {
            id: 'liability-home-loan',
            description: 'Home loan (synthetic fixture)',
            amountMinorUnits: 30_000_000,
            valuationBasis: 'verified',
            valuationSource: 'bank statement 2026-12-01 (synthetic fixture)',
            asOf: '2026-12-01T00:00:00.000Z',
            shares: [
                { memberId: 'self', basisPoints: 5000 },
                { memberId: 'spouse', basisPoints: 5000 },
            ],
        },
    ],
    interFamilyBalances: [
        {
            id: 'ifb-1',
            lenderMemberId: 'self',
            borrowerMemberId: 'spouse',
            amountMinorUnits: 5_000_000,
            description: 'Household advance (synthetic fixture)',
            evidence: 'bank transfer record (synthetic fixture)',
            asOf: '2026-12-01T00:00:00.000Z',
        },
    ],
};

describe('analyzeConsolidatedFamilyWealth', () => {
    it('reports individual and consolidated net worth without double counting inter-family balances', () => {
        const analysis = analyzeConsolidatedFamilyWealth(['self', 'spouse'], records);
        const [self, spouse] = analysis.members;

        // Self: verified FD 10,000,000 + receivable 5,000,000 − half loan 15,000,000.
        expect(self?.netWorthVerifiedMinorUnits).toBe(0);
        // Spouse: − half loan 15,000,000 − payable 5,000,000.
        expect(spouse?.netWorthVerifiedMinorUnits).toBe(-20_000_000);
        // Consolidated excludes the inter-family balance entirely.
        expect(analysis.family.netWorthVerifiedMinorUnits).toBe(-20_000_000);
        expect(analysis.family.interFamilyExcludedMinorUnits).toBe(5_000_000);
        // Sum of individuals equals consolidated exactly.
        expect(
            analysis.members.reduce((sum, m) => sum + m.netWorthVerifiedMinorUnits, 0),
        ).toBe(analysis.family.netWorthVerifiedMinorUnits);
    });

    it('keeps estimates out of verified totals and discloses the illiquid band', () => {
        const analysis = analyzeConsolidatedFamilyWealth(['self', 'spouse'], records);
        expect(analysis.family.sharedAssetsVerifiedMinorUnits).toBe(10_000_000);
        expect(analysis.family.sharedAssetsEstimatedMinorUnits).toBe(800_000_000);
        expect(analysis.family.netWorthIncludingEstimatesMinorUnits).toBe(780_000_000);
        expect(analysis.family.illiquidUncertainty).toEqual({
            lowMinorUnits: 700_000_000,
            recordedMinorUnits: 800_000_000,
            highMinorUnits: 900_000_000,
        });
    });

    it('excludes named residual shares from family totals and discloses them', () => {
        const withResidual: ConsolidatedFamilyWealthRecords = {
            version: 1,
            sharedAssets: [
                {
                    id: 'asset-plot',
                    description: 'Co-owned plot (synthetic fixture)',
                    assetClass: 'real-estate',
                    valueMinorUnits: 1_000_000,
                    ownershipBasis: 'actual',
                    valuationBasis: 'verified',
                    valuationSource: 'registered deed (synthetic fixture)',
                    asOf: '2026-12-01T00:00:00.000Z',
                    recordedAt: '2026-12-01T00:00:00.000Z',
                    illiquid: true,
                    uncertainty: { lowMinorUnits: 900_000, highMinorUnits: 1_100_000 },
                    shares: [{ memberId: 'self', basisPoints: 6000 }],
                    residualOwnerLabel: 'External co-owner',
                },
            ],
            sharedLiabilities: [],
            interFamilyBalances: [],
        };
        const analysis = analyzeConsolidatedFamilyWealth(['self'], withResidual);
        expect(analysis.family.sharedAssetsVerifiedMinorUnits).toBe(600_000);
        expect(analysis.family.residualAssetsMinorUnits).toBe(400_000);
        expect(analysis.family.residualOwnerLabels).toEqual(['External co-owner']);
        expect(analysis.family.illiquidUncertainty?.recordedMinorUnits).toBe(600_000);
    });

    it('fails closed on unknown members and invalid records', () => {
        expect(() => analyzeConsolidatedFamilyWealth(['self'], records)).toThrow(
            /unknown family member 'spouse'/,
        );
        expect(() =>
            analyzeConsolidatedFamilyWealth(['self', 'spouse'], {
                ...records,
                sharedAssets: records.sharedAssets.map((asset, index) =>
                    index === 0
                        ? { ...asset, shares: [{ memberId: 'self', basisPoints: 6000 }] }
                        : asset,
                ),
            }),
        ).toThrow(/residualOwnerLabel/);
    });
});

describe('summarizeLoanRepayment', () => {
    it('summarises the canonical amortization schedule', () => {
        const loan = new Loan(
            Identifier.create('loan-1'),
            'Home loan (synthetic fixture)',
            LoanType.HomeLoan,
            new Money(1_000_000, Currency.INR),
            new Money(1_000_000, Currency.INR),
            new Percentage(8.5),
            new Money(15_000, Currency.INR),
            new Date('2026-01-01T00:00:00.000Z'),
            new Date('2046-01-01T00:00:00.000Z'),
            'Example Bank',
        );
        const summary = summarizeLoanRepayment(loan, new Date('2026-02-01T00:00:00.000Z'));
        expect(summary.paidOff).toBe(true);
        expect(summary.paymentCount).toBe(91);
        expect(summary.remainingBalance).toBe(0);
        expect(summary.totalInterest).toBeGreaterThan(0);
        expect(summary.firstDueDate).toBe('2026-02-01T00:00:00.000Z');
        expect(summary.assumptions).toMatch(/Not a lender statement/);
    });
});

describe('beneficial-vs-legal-title split (gap wave T)', () => {
    it('reports actual and beneficial separately and sums to the shared total', () => {
        const withBeneficial: ConsolidatedFamilyWealthRecords = {
            ...records,
            sharedAssets: [
                ...records.sharedAssets,
                {
                    id: 'asset-beneficial-1',
                    description: 'Shares held beneficially (synthetic fixture)',
                    assetClass: 'equity',
                    valueMinorUnits: 20_000_000,
                    ownershipBasis: 'beneficial',
                    valuationBasis: 'verified',
                    valuationSource: 'demat statement (synthetic fixture)',
                    asOf: '2026-12-01T00:00:00.000Z',
                    recordedAt: '2026-12-01T00:00:00.000Z',
                    illiquid: false,
                    shares: [
                        { memberId: 'self', basisPoints: 2500 },
                        { memberId: 'spouse', basisPoints: 7500 },
                    ],
                },
            ],
        };
        const result = analyzeConsolidatedFamilyWealth(['self', 'spouse'], withBeneficial);
        const split = result.family.ownershipSplit;
        // Actual (legal title): FD verified 10,000,000; home estimated 800,000,000.
        expect(split.actual.sharedAssetsVerifiedMinorUnits).toBe(10_000_000);
        expect(split.actual.sharedAssetsEstimatedMinorUnits).toBe(800_000_000);
        // Beneficial: verified 20,000,000, never merged into actual.
        expect(split.beneficial.sharedAssetsVerifiedMinorUnits).toBe(20_000_000);
        expect(split.beneficial.sharedAssetsEstimatedMinorUnits).toBe(0);
        expect(split.actual.sharedAssetsVerifiedMinorUnits
            + split.beneficial.sharedAssetsVerifiedMinorUnits)
            .toBe(result.family.sharedAssetsVerifiedMinorUnits);
        // Member split allocates by shares.
        const self = result.members.find((m) => m.memberId === 'self');
        expect(self?.ownershipSplit.beneficial.sharedAssetsVerifiedMinorUnits).toBe(5_000_000);
        expect(self?.ownershipSplit.actual.sharedAssetsVerifiedMinorUnits).toBe(10_000_000);
        // Liabilities disclosed un-split (no basis recorded).
        expect(result.family.liabilitiesOwnershipBasisNotRecorded.verifiedMinorUnits)
            .toBe(result.family.sharedLiabilitiesVerifiedMinorUnits);
        expect(result.limitations.join(' ')).toMatch(/legal title/);
    });
});

describe('consolidated reconciliation drill-down (fin-intel C)', () => {
    it('proves the identity and drills every record to member allocations', () => {
        const analysis = analyzeConsolidatedFamilyWealth(['self', 'spouse'], records);
        expect(analysis.reconciliation.verified).toEqual({
            assetsMinorUnits: 10_000_000,
            liabilitiesMinorUnits: 30_000_000,
            netWorthMinorUnits: -20_000_000,
            differenceMinorUnits: 0,
            identityHolds: true,
        });
        expect(analysis.reconciliation.includingEstimates.identityHolds).toBe(true);
        expect(analysis.reconciliation.memberSumEqualsFamily).toBe(true);
        expect(analysis.reconciliation.exceptions.join(' ')).toMatch(/Inter-family/);
        expect(analysis.reconciliation.exceptions.join(' ')).toMatch(/illiquid/i);

        const home = analysis.drillDown.find((line) => line.id === 'asset-property-1');
        expect(home).toMatchObject({
            kind: 'shared-asset', illiquid: true, countedInFamilyNetWorth: true,
            familyShareMinorUnits: 800_000_000, residualMinorUnits: 0,
        });
        expect(home?.memberAllocations).toEqual([
            { memberId: 'self', amountMinorUnits: 400_000_000 },
            { memberId: 'spouse', amountMinorUnits: 400_000_000 },
        ]);
        const loan = analysis.drillDown.find((line) => line.id === 'liability-home-loan');
        expect(loan?.familyShareMinorUnits).toBe(30_000_000);
        const interFamily = analysis.drillDown.find((line) => line.id === 'ifb-1');
        expect(interFamily?.countedInFamilyNetWorth).toBe(false);
        expect(interFamily?.exclusionReason).toMatch(/nets to zero/);
        // Counted drill-down lines reconstruct the family totals.
        const countedAssets = analysis.drillDown
            .filter((line) => line.kind === 'shared-asset' && line.countedInFamilyNetWorth
                && line.valuationBasis === 'verified')
            .reduce((sum, line) => sum + line.familyShareMinorUnits, 0);
        expect(countedAssets).toBe(analysis.family.sharedAssetsVerifiedMinorUnits);
    });

    it('discloses residual shares in drill-down without counting them', () => {
        const analysis = analyzeConsolidatedFamilyWealth(['self'], {
            version: 1,
            sharedAssets: [{
                id: 'asset-plot', description: 'Co-owned plot (synthetic)',
                assetClass: 'real-estate', valueMinorUnits: 1_000_001,
                ownershipBasis: 'beneficial', valuationBasis: 'verified',
                valuationSource: 'deed (synthetic)', asOf: '2026-12-01T00:00:00.000Z',
                recordedAt: '2026-12-01T00:00:00.000Z', illiquid: true,
                uncertainty: { lowMinorUnits: 900_000, highMinorUnits: 1_100_000 },
                shares: [{ memberId: 'self', basisPoints: 6000 }],
                residualOwnerLabel: 'External co-owner',
            }],
            sharedLiabilities: [],
            interFamilyBalances: [],
        });
        const line = analysis.drillDown[0];
        expect(line?.familyShareMinorUnits).toBe(600_001);
        expect(line?.residualMinorUnits).toBe(400_000);
        expect((line?.familyShareMinorUnits ?? 0) + (line?.residualMinorUnits ?? 0))
            .toBe(line?.totalMinorUnits);
        expect(analysis.reconciliation.exceptions.join(' ')).toMatch(/residual/);
    });
});
