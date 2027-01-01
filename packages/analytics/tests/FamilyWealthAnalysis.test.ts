import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    FamilyAccount,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
    Money,
} from '@pfo/models';

import {
    analyzeFamilyWealth,
    type FamilyWealthAnalysisInput,
    type FamilyWealthHoldingInput,
} from '../src/FamilyWealthAnalysis.js';

const AS_OF = new Date('2026-11-30T00:00:00.000Z');

function member(id: string, name: string): FamilyMember {
    return new FamilyMember(Identifier.create(id), name);
}

function account(
    id: string,
    name: string,
    memberId: string,
    ownershipBasis: 'actual' | 'beneficial',
    type: InvestmentAccountType = InvestmentAccountType.Brokerage,
): FamilyAccount {
    return new FamilyAccount(Identifier.create(id), name, {
        memberId,
        institutionId: 'inst-1',
        type,
        currency: Currency.INR,
        ownershipBasis,
        fractionalSharesAllowed: false,
    });
}

function manual(
    id: string,
    memberId: string,
    assetClass: string,
    valueMinorUnits: number,
    valuationBasis: 'verified' | 'manual-estimate',
    accountId?: string,
): ManualAssetHolding {
    return new ManualAssetHolding(Identifier.create(id), {
        memberId,
        ...(accountId !== undefined ? { accountId } : {}),
        assetClass,
        description: `${assetClass} holding`,
        valueMinorUnits,
        ownershipBasis: 'actual',
        valuationBasis,
        valuationSource:
            valuationBasis === 'verified'
                ? 'Statement 2026-11-15'
                : 'Owner estimate, November 2026',
        asOf: AS_OF,
        recordedAt: AS_OF,
    });
}

function holding(
    overrides: Partial<FamilyWealthHoldingInput> & { accountId: string; instrumentId: string },
): FamilyWealthHoldingInput {
    return {
        quantity: 10,
        costBasisMinorUnits: 1_000_000,
        valueMinorUnits: 1_000_000,
        unrealizedPnlMinorUnits: 0,
        realizedPnlMinorUnits: 0,
        dividendIncomeMinorUnits: 0,
        interestIncomeMinorUnits: 0,
        feesMinorUnits: 0,
        taxesMinorUnits: 0,
        ownershipBasis: 'actual',
        valuationBasis: 'verified',
        ...overrides,
    };
}

/** Hand-computed fixture: three members, four accounts, verified + estimated values. */
function completeInput(): FamilyWealthAnalysisInput {
    return {
        currency: Currency.INR,
        asOf: AS_OF,
        members: [
            member('member-asha', 'Asha'),
            member('member-ravi', 'Ravi'),
            member('member-kiran', 'Kiran'),
        ],
        accounts: [
            account('acct-asha-broker', 'Asha brokerage', 'member-asha', 'actual'),
            account(
                'acct-ravi-mf',
                'Ravi mutual funds',
                'member-ravi',
                'actual',
                InvestmentAccountType.MutualFund,
            ),
            account(
                'acct-asha-ppf',
                'Asha PPF',
                'member-asha',
                'actual',
                InvestmentAccountType.ProvidentFund,
            ),
            account('acct-kiran', 'Kiran brokerage', 'member-kiran', 'beneficial'),
        ],
        holdings: [
            holding({
                accountId: 'acct-asha-broker',
                instrumentId: 'RELIANCE',
                instrumentName: 'Reliance Industries',
                assetClass: 'equity',
                sector: 'energy',
                quantity: 10,
                costBasisMinorUnits: 2_000_000,
                valueMinorUnits: 2_500_000,
                unrealizedPnlMinorUnits: 500_000,
                realizedPnlMinorUnits: 100_000,
                dividendIncomeMinorUnits: 50_000,
                feesMinorUnits: 1_000,
                taxesMinorUnits: 2_000,
            }),
            holding({
                accountId: 'acct-asha-broker',
                instrumentId: 'HDFCBANK',
                instrumentName: 'HDFC Bank',
                assetClass: 'equity',
                sector: 'financials',
                quantity: 5,
                costBasisMinorUnits: 1_000_000,
                valueMinorUnits: 900_000,
                unrealizedPnlMinorUnits: -100_000,
                dividendIncomeMinorUnits: 20_000,
                feesMinorUnits: 500,
            }),
            holding({
                accountId: 'acct-ravi-mf',
                instrumentId: 'MF-INDEX',
                instrumentName: 'Index Fund',
                assetClass: 'mutual-fund',
                // Caller assertion: diversified fund, no single sector.
                sectorNotApplicable: true,
                quantity: 100.5,
                costBasisMinorUnits: 1_500_000,
                valueMinorUnits: 1_800_000,
                unrealizedPnlMinorUnits: 300_000,
                realizedPnlMinorUnits: 50_000,
                interestIncomeMinorUnits: 10_000,
                feesMinorUnits: 2_000,
                taxesMinorUnits: 1_000,
            }),
            holding({
                accountId: 'acct-kiran',
                instrumentId: 'NIFTY-ETF',
                instrumentName: 'Nifty ETF',
                assetClass: 'etf',
                quantity: 20,
                costBasisMinorUnits: 500_000,
                valueMinorUnits: 600_000,
                unrealizedPnlMinorUnits: 100_000,
                dividendIncomeMinorUnits: 5_000,
                ownershipBasis: 'beneficial',
                valuationBasis: 'manual-estimate',
            }),
        ],
        manualHoldings: [
            manual('manual-ppf', 'member-asha', 'ppf', 3_000_000, 'verified', 'acct-asha-ppf'),
            manual('manual-home', 'member-asha', 'real-estate', 50_000_000, 'manual-estimate'),
            manual('manual-nps', 'member-ravi', 'nps', 2_000_000, 'verified'),
        ],
        cash: [
            { accountId: 'acct-asha-broker', cashMinorUnits: 100_000 },
            { accountId: 'acct-ravi-mf', cashMinorUnits: 50_000 },
            { accountId: 'acct-asha-ppf', cashMinorUnits: 0 },
            { accountId: 'acct-kiran', cashMinorUnits: 25_000 },
        ],
        liabilities: [
            {
                memberId: 'member-asha',
                description: 'Home loan',
                amountMinorUnits: 10_000_000,
                basis: 'verified' as const,
            },
            {
                memberId: 'member-ravi',
                description: 'Estimated credit-card balance',
                amountMinorUnits: 200_000,
                basis: 'manual-estimate' as const,
            },
        ],
        priorSnapshot: {
            asOf: new Date('2026-06-30T00:00:00.000Z'),
            verifiedNetWorthMinorUnits: 300_000,
        },
    };
}

describe('analyzeFamilyWealth', () => {
    it('computes verified and including-estimates family totals without mixing them', () => {
        const result = analyzeFamilyWealth(completeInput());
        const family = result.family;

        expect(family.holdingsVerifiedValue.value).toBe(5_200_000);
        expect(family.holdingsEstimatedValueMinorUnits).toBe(600_000);
        expect(family.manualAssetsVerifiedValueMinorUnits).toBe(5_000_000);
        expect(family.manualAssetsEstimatedValueMinorUnits).toBe(50_000_000);
        expect(family.cash.value).toBe(175_000);
        expect(family.liabilitiesVerifiedMinorUnits).toBe(10_000_000);
        expect(family.liabilitiesEstimatedMinorUnits).toBe(200_000);
        // Verified: 5_200_000 + 5_000_000 + 175_000 − 10_000_000.
        expect(family.netWorthVerified.value).toBe(375_000);
        // Including estimates: 375_000 + 600_000 + 50_000_000 − 200_000.
        expect(family.netWorthIncludingEstimates.value).toBe(50_775_000);
    });

    it('carries a per-loan liability drill-down reconciling to member and family totals', () => {
        const input = completeInput();
        const result = analyzeFamilyWealth({
            ...input,
            liabilities: [
                ...(input.liabilities ?? []),
                {
                    memberId: 'member-asha',
                    description: 'Home loan',
                    amountMinorUnits: 10_000_000,
                    basis: 'verified' as const,
                    accountId: 'acct-asha-broker',
                    institutionId: 'bank-1',
                },
            ],
        });
        // Identical rows are two loans, never merged.
        expect(result.liabilities).toHaveLength(3);
        expect(result.liabilities?.[2]).toEqual({
            memberId: 'member-asha',
            memberName: 'Asha',
            description: 'Home loan',
            amountMinorUnits: 10_000_000,
            basis: 'verified',
            accountId: 'acct-asha-broker',
            institutionId: 'bank-1',
        });
        const verified = (result.liabilities ?? [])
            .filter((row) => row.basis === 'verified')
            .reduce((sum, row) => sum + row.amountMinorUnits, 0);
        const estimated = (result.liabilities ?? [])
            .filter((row) => row.basis === 'manual-estimate')
            .reduce((sum, row) => sum + row.amountMinorUnits, 0);
        expect(verified).toBe(result.family.liabilitiesVerifiedMinorUnits);
        expect(estimated).toBe(result.family.liabilitiesEstimatedMinorUnits);
        expect(() =>
            analyzeFamilyWealth({
                ...input,
                liabilities: [
                    {
                        memberId: 'member-asha',
                        description: 'Ghost loan',
                        amountMinorUnits: 1,
                        basis: 'verified' as const,
                        accountId: 'acct-missing',
                    },
                ],
            }),
        ).toThrow(/unknown account/);
    });

    it('splits actual and beneficial ownership into separate subtotals', () => {
        const result = analyzeFamilyWealth(completeInput());
        const { actual, beneficial } = result.family.ownershipSplit;

        expect(actual.holdingsVerifiedValue.value).toBe(5_200_000);
        expect(actual.manualAssetsVerifiedValueMinorUnits).toBe(5_000_000);
        expect(actual.cash.value).toBe(150_000);
        expect(actual.assetsVerifiedTotal.value).toBe(10_350_000);
        expect(actual.holdingsEstimatedValueMinorUnits).toBe(0);
        expect(actual.manualAssetsEstimatedValueMinorUnits).toBe(50_000_000);

        expect(beneficial.holdingsVerifiedValue.value).toBe(0);
        expect(beneficial.cash.value).toBe(25_000);
        expect(beneficial.assetsVerifiedTotal.value).toBe(25_000);
        expect(beneficial.holdingsEstimatedValueMinorUnits).toBe(600_000);
    });

    it('computes per-member net worth, verified and including estimates', () => {
        const result = analyzeFamilyWealth(completeInput());
        const byId = new Map(result.members.map((item) => [item.memberId, item]));

        const asha = byId.get('member-asha') as NonNullable<ReturnType<typeof byId.get>>;
        expect(asha.holdingsVerifiedValue.value).toBe(3_400_000);
        expect(asha.netWorthVerified.value).toBe(-3_500_000);
        expect(asha.netWorthIncludingEstimates.value).toBe(46_500_000);

        const ravi = byId.get('member-ravi') as NonNullable<ReturnType<typeof byId.get>>;
        expect(ravi.netWorthVerified.value).toBe(3_850_000);
        expect(ravi.netWorthIncludingEstimates.value).toBe(3_650_000);

        const kiran = byId.get('member-kiran') as NonNullable<ReturnType<typeof byId.get>>;
        expect(kiran.holdingsVerifiedValue.value).toBe(0);
        expect(kiran.netWorthVerified.value).toBe(25_000);
        expect(kiran.netWorthIncludingEstimates.value).toBe(625_000);
    });

    it('builds verified and including-estimates allocations with caller-supplied classes only', () => {
        const result = analyzeFamilyWealth(completeInput());
        expect(result.allocationVerified?.totalValueMinorUnits).toBe(10_375_000);
        const verifiedRows = new Map(
            (result.allocationVerified?.rows ?? []).map((row) => [row.assetClass, row]),
        );
        expect(verifiedRows.get('equity')?.valueMinorUnits).toBe(3_400_000);
        expect(verifiedRows.get('equity')?.weight).toBeCloseTo(3_400_000 / 10_375_000, 12);
        expect(verifiedRows.get('ppf')?.valueMinorUnits).toBe(3_000_000);
        expect(verifiedRows.get('cash')?.valueMinorUnits).toBe(175_000);
        expect(verifiedRows.has('etf')).toBe(false);
        expect(verifiedRows.has('real-estate')).toBe(false);

        expect(result.allocationIncludingEstimates?.totalValueMinorUnits).toBe(60_975_000);
        const includingRows = new Map(
            (result.allocationIncludingEstimates?.rows ?? []).map((row) => [row.assetClass, row]),
        );
        expect(includingRows.get('real-estate')?.valueMinorUnits).toBe(50_000_000);
        expect(includingRows.get('etf')?.valueMinorUnits).toBe(600_000);
    });

    it('computes sector and instrument concentration over verified holdings', () => {
        const result = analyzeFamilyWealth(completeInput());

        const sector = result.sectorConcentration as NonNullable<typeof result.sectorConcentration>;
        expect(sector.sectorCount).toBe(2);
        expect(sector.largestSector).toBe('energy');
        expect(sector.largestSectorShare).toBeCloseTo(2_500_000 / 3_400_000, 12);
        expect(sector.valueWithoutSectorMinorUnits).toBe(1_800_000);
        expect(sector.concentrationIndex).toBeCloseTo(
            (2_500_000 / 3_400_000) ** 2 + (900_000 / 3_400_000) ** 2,
            12,
        );

        const instrument = result.instrumentConcentration as NonNullable<
            typeof result.instrumentConcentration
        >;
        expect(instrument.instrumentCount).toBe(3);
        expect(instrument.totalValueMinorUnits).toBe(5_200_000);
        const topInstrument = instrument.topInstruments[0];
        expect(topInstrument?.instrumentId).toBe('RELIANCE');
        expect(topInstrument?.share).toBeCloseTo(2_500_000 / 5_200_000, 12);
        expect(instrument.largestInstrumentShare).toBeCloseTo(2_500_000 / 5_200_000, 12);
        expect(instrument.concentrationIndex).toBeCloseTo(
            (2_500_000 / 5_200_000) ** 2 +
                (900_000 / 5_200_000) ** 2 +
                (1_800_000 / 5_200_000) ** 2,
            12,
        );
    });

    it('groups sector case/whitespace variants as one sector (A01-C04-03)', () => {
        const input = completeInput();
        const result = analyzeFamilyWealth({
            ...input,
            holdings: input.holdings.map((h) =>
                h.instrumentId === 'RELIANCE'
                    ? { ...h, sector: 'Banking' }
                    : h.instrumentId === 'HDFCBANK'
                        ? { ...h, sector: '  banking ' }
                        : h,
            ),
        });
        const sector = result.sectorConcentration as NonNullable<typeof result.sectorConcentration>;
        // 25% + 25% style split must not evade concentration: one
        // sector row carrying the combined verified value.
        expect(sector.sectorCount).toBe(1);
        expect(sector.largestSector).toBe('Banking');
        expect(sector.largestSectorShare).toBe(1);
        expect(sector.sectors[0]?.valueMinorUnits).toBe(3_400_000);
        expect(sector.sectors[0]?.holdings.map((h) => h.instrumentId).sort())
            .toEqual(['HDFCBANK', 'RELIANCE']);
        expect(sector.reconciliation.identityHolds).toBe(true);
        // Concentration groups canonically and displays one label,
        // while each drill-down line keeps its recorded sector
        // spelling exactly (WP30-02).
        expect(Object.fromEntries(
            sector.sectors[0]?.holdings.map((h) => [h.instrumentId, h.sector]) ?? [],
        )).toEqual({ HDFCBANK: '  banking ', RELIANCE: 'Banking' });
    });

    it('rejects non-string sector input gracefully in the existing error style (WP30-02)', () => {
        const input = completeInput();
        for (const sector of [42, null, true, {}, []]) {
            expect(() => analyzeFamilyWealth({
                ...input,
                holdings: input.holdings.map((h) => h.instrumentId === 'RELIANCE'
                    ? { ...h, sector: sector as unknown as string }
                    : h),
            })).toThrow(/sector must be a non-empty string/);
        }
    });

    it('treats the unclassified sector marker as unclassified, failing closed', () => {
        const input = completeInput();
        const result = analyzeFamilyWealth({
            ...input,
            holdings: input.holdings.map((h) =>
                h.instrumentId === 'MF-INDEX'
                    ? { ...h, sector: ' Unclassified ', sectorNotApplicable: undefined }
                    : h,
            ),
        });
        expect(result.sectorConcentration).toBeNull();
        expect(result.sectorConcentrationUnavailableReason).toMatch(/MF-INDEX/);
    });

    it('sector concentration fails closed when a verified holding is sector-unclassified', () => {
        const input = completeInput();
        const result = analyzeFamilyWealth({
            ...input,
            holdings: input.holdings.map((h) =>
                h.instrumentId === 'MF-INDEX' ? { ...h, sectorNotApplicable: undefined } : h,
            ),
        });
        expect(result.sectorConcentration).toBeNull();
        expect(result.sectorConcentrationUnavailableReason).toMatch(
            /suppressed: 1800000 minor units.*MF-INDEX/,
        );
        expect(result.sectorConcentrationUnavailableReason).toMatch(
            /classified subset alone would overstate/,
        );
        // Ambiguous sector + sectorNotApplicable refuses.
        expect(() =>
            analyzeFamilyWealth({
                ...input,
                holdings: input.holdings.map((h) =>
                    h.instrumentId === 'RELIANCE' ? { ...h, sectorNotApplicable: true } : h,
                ),
            }),
        ).toThrow(/ambiguous/);
    });

    it('computes performance with the net-gain identity in both views', () => {
        const result = analyzeFamilyWealth(completeInput());
        const performance = result.performance;

        expect(performance.costBasisMinorUnits).toBe(5_000_000);
        expect(performance.costBasisVerifiedMinorUnits).toBe(4_500_000);
        expect(performance.realizedPnlMinorUnits).toBe(150_000);
        expect(performance.unrealizedPnlVerified.value).toBe(700_000);
        expect(performance.unrealizedPnlIncludingEstimates.value).toBe(800_000);
        expect(performance.dividendsMinorUnits).toBe(75_000);
        expect(performance.interestMinorUnits).toBe(10_000);
        expect(performance.feesMinorUnits).toBe(3_500);
        expect(performance.taxesMinorUnits).toBe(3_000);
        // 150_000 + 700_000 + 75_000 + 10_000 − 3_500 − 3_000.
        expect(performance.netGainVerified.value).toBe(928_500);
        // 150_000 + 800_000 + 75_000 + 10_000 − 3_500 − 3_000.
        expect(performance.netGainIncludingEstimates.value).toBe(1_028_500);
        expect(performance.totalReturnOnOpenCostVerified.value).toBeCloseTo(
            928_500 / 4_500_000,
            12,
        );
        expect(performance.totalReturnOnOpenCostIncludingEstimates.value).toBeCloseTo(
            1_028_500 / 5_000_000,
            12,
        );
        expect(performance.xirr.value).toBeNull();
        expect(performance.xirr.unavailableReason).toMatch(/Family XIRR is not computed/);
        expect(result.income.totalMinorUnits).toBe(85_000);
    });

    it('computes the two-point change since a prior snapshot', () => {
        const result = analyzeFamilyWealth(completeInput());
        expect(result.changeSincePrior?.verifiedNetWorthChangeMinorUnits).toBe(75_000);
        expect(result.changeSincePrior?.verifiedNetWorthChangePercent).toBeCloseTo(0.25, 12);
        expect(result.changeSincePrior?.priorVerifiedNetWorthMinorUnits).toBe(300_000);
    });

    it('computes per-account XIRR only where a dated cash-flow series is supplied', () => {
        const base = completeInput();
        const input = {
            ...base,
            accountCashFlows: {
                'acct-asha-broker': [
                    {
                        amount: new Money(-30_000, Currency.INR),
                        date: new Date('2026-01-01T00:00:00.000Z'),
                    },
                    {
                        amount: new Money(35_000, Currency.INR),
                        date: new Date('2026-11-30T00:00:00.000Z'),
                    },
                ],
            },
        };
        const result = analyzeFamilyWealth(input);
        const byId = new Map(result.accounts.map((item) => [item.accountId, item]));
        const ashaXirr = byId.get('acct-asha-broker')?.xirr;
        expect(ashaXirr?.value).not.toBeNull();
        expect(ashaXirr?.value as number).toBeGreaterThan(0.15);
        expect(ashaXirr?.value as number).toBeLessThan(0.22);
        expect(byId.get('acct-ravi-mf')?.xirr.value).toBeNull();
        expect(byId.get('acct-ravi-mf')?.xirr.unavailableReason).toMatch(
            /No dated cash-flow series was supplied/,
        );
    });

    it('suppresses value-dependent figures when a verified holding is unvalued, but keeps transaction facts', () => {
        const base = completeInput();
        const unvalued = holding({
            accountId: 'acct-asha-broker',
            instrumentId: 'UNVALUED',
            quantity: 1,
            costBasisMinorUnits: 100_000,
            valueMinorUnits: null,
            unrealizedPnlMinorUnits: null,
            realizedPnlMinorUnits: 7_000,
        });
        const input = { ...base, holdings: [...base.holdings, unvalued] };

        const result = analyzeFamilyWealth(input);
        expect(result.family.holdingsVerifiedValue.value).toBeNull();
        expect(result.family.holdingsVerifiedValue.unavailableReason).toMatch(/UNVALUED/);
        expect(result.family.netWorthVerified.value).toBeNull();
        expect(result.allocationVerified).toBeNull();
        expect(result.sectorConcentration).toBeNull();
        expect(result.instrumentConcentration).toBeNull();
        expect(result.performance.unrealizedPnlVerified.value).toBeNull();
        expect(result.performance.netGainVerified.value).toBeNull();
        // Transaction facts still sum: realised 150_000 + 7_000.
        expect(result.performance.realizedPnlMinorUnits).toBe(157_000);
        expect(result.performance.costBasisMinorUnits).toBe(5_100_000);
        // The unaffected member keeps its verified net worth.
        const ravi = result.members.find((item) => item.memberId === 'member-ravi') as NonNullable<
            ReturnType<typeof result.members.find>
        >;
        expect(ravi.netWorthVerified.value).toBe(3_850_000);
        const asha = result.members.find((item) => item.memberId === 'member-asha') as NonNullable<
            ReturnType<typeof result.members.find>
        >;
        expect(asha.netWorthVerified.value).toBeNull();
    });

    it('suppresses value-dependent figures when an account has no cash entry', () => {
        const base = completeInput();
        const input = {
            ...base,
            cash: base.cash.filter((entry) => entry.accountId !== 'acct-ravi-mf'),
        };
        const result = analyzeFamilyWealth(input);
        expect(result.family.cash.value).toBeNull();
        expect(result.family.netWorthVerified.value).toBeNull();
        expect(result.allocationVerified).toBeNull();
        const ravi = result.members.find((item) => item.memberId === 'member-ravi') as NonNullable<
            ReturnType<typeof result.members.find>
        >;
        expect(ravi.cash.value).toBeNull();
        expect(ravi.netWorthVerified.value).toBeNull();
    });

    it('keeps the verified net worth when only an estimated holding is unvalued', () => {
        const base = completeInput();
        const unvaluedEstimate = holding({
            accountId: 'acct-kiran',
            instrumentId: 'UNVALUED-EST',
            quantity: 1,
            costBasisMinorUnits: 10_000,
            valueMinorUnits: null,
            unrealizedPnlMinorUnits: null,
            ownershipBasis: 'beneficial',
            valuationBasis: 'manual-estimate',
        });
        const input = { ...base, holdings: [...base.holdings, unvaluedEstimate] };
        const result = analyzeFamilyWealth(input);
        expect(result.family.netWorthVerified.value).toBe(375_000);
        expect(result.family.holdingsEstimatedComplete).toBe(false);
        expect(result.family.netWorthIncludingEstimates.value).toBeNull();
        expect(result.family.netWorthIncludingEstimates.unavailableReason).toMatch(/UNVALUED-EST/);
    });

    it('reports sector concentration as unavailable when no holding carries a sector', () => {
        const base = completeInput();
        const input = {
            ...base,
            holdings: base.holdings.map((item) => {
                const { sector: _sector, ...rest } = item;
                return rest;
            }),
        };
        const result = analyzeFamilyWealth(input);
        expect(result.sectorConcentration).toBeNull();
        expect(result.sectorConcentrationUnavailableReason).toMatch(
            /suppressed: 3400000 minor units.*RELIANCE, HDFCBANK/,
        );
        expect(result.instrumentConcentration).not.toBeNull();
    });

    it('throws for malformed input: unknown keys, unknown accounts, value/unrealised mismatch, duplicate cash', () => {
        expect(() => analyzeFamilyWealth({ ...completeInput(), surprise: true } as never)).toThrow(
            /unknown field/,
        );
        expect(() =>
            analyzeFamilyWealth({
                ...completeInput(),
                holdings: [holding({ accountId: 'acct-unknown', instrumentId: 'X' })],
            }),
        ).toThrow(/unknown account/);
        expect(() =>
            analyzeFamilyWealth({
                ...completeInput(),
                holdings: [
                    holding({
                        accountId: 'acct-asha-broker',
                        instrumentId: 'X',
                        valueMinorUnits: 100,
                        unrealizedPnlMinorUnits: null,
                    }),
                ],
            }),
        ).toThrow(/must agree/);
        expect(() =>
            analyzeFamilyWealth({
                ...completeInput(),
                cash: [
                    { accountId: 'acct-asha-broker', cashMinorUnits: 1 },
                    { accountId: 'acct-asha-broker', cashMinorUnits: 2 },
                ],
            }),
        ).toThrow(/Duplicate cash entry/);
        expect(() =>
            analyzeFamilyWealth({
                ...completeInput(),
                priorSnapshot: { asOf: AS_OF, verifiedNetWorthMinorUnits: 1 },
            }),
        ).toThrow(/must be before the analysis as-of date/);
    });

    it('carries its limitations, including the XIRR and return-on-cost notes', () => {
        const result = analyzeFamilyWealth(completeInput());
        expect(result.limitations.join(' ')).toMatch(/Family XIRR is not computed/);
        expect(result.limitations.join(' ')).toMatch(
            /descriptive ratio, not a time-weighted return/,
        );
        expect(result.limitations.join(' ')).toMatch(
            /never presented as a verified holding|exclude manual estimates/,
        );
    });
});

describe('analyzeFamilyWealth audit S4-3/S4-4 regressions', () => {
    it('refuses negative holding values', () => {
        const input = completeInput();
        expect(() =>
            analyzeFamilyWealth({
                ...input,
                holdings: [
                    holding({
                        accountId: 'acct-asha-broker',
                        instrumentId: 'X',
                        costBasisMinorUnits: 100000,
                        valueMinorUnits: -50000,
                        unrealizedPnlMinorUnits: -150000,
                    }),
                ],
            }),
        ).toThrow(/valueMinorUnits/);
    });
    it('refuses unrealised P&L that does not equal value minus cost', () => {
        const input = completeInput();
        expect(() =>
            analyzeFamilyWealth({
                ...input,
                holdings: [
                    holding({
                        accountId: 'acct-asha-broker',
                        instrumentId: 'X',
                        costBasisMinorUnits: 100000,
                        valueMinorUnits: 100000,
                        unrealizedPnlMinorUnits: 999999,
                    }),
                ],
            }),
        ).toThrow(/unreconciled/);
    });
    it('refuses the same manual holding passed twice', () => {
        const input = completeInput();
        const dup = manual('manual-dup', 'member-asha', 'ppf', 500000, 'verified');
        expect(() =>
            analyzeFamilyWealth({
                ...input,
                manualHoldings: [dup, dup],
            }),
        ).toThrow(/Duplicate manual holding id 'manual-dup'/);
    });
});

describe('family net-worth reconciliation and drill-down (fin-intel C)', () => {
    it('proves assets − liabilities = net worth per member and family, both views', () => {
        const result = analyzeFamilyWealth(completeInput());
        for (const member of result.reconciliation.members) {
            expect(member.verified.identityHolds).toBe(true);
            expect(member.verified.differenceMinorUnits).toBe(0);
            expect(member.includingEstimates.identityHolds).toBe(true);
            expect(member.verified.assetsMinorUnits).toBe(
                (member.verified.components.holdingsMinorUnits ?? 0) +
                    member.verified.components.manualAssetsMinorUnits +
                    (member.verified.components.cashMinorUnits ?? 0),
            );
        }
        expect(result.reconciliation.family.verified.identityHolds).toBe(true);
        expect(result.reconciliation.family.includingEstimates.identityHolds).toBe(true);
        expect(result.reconciliation.family.memberSumEqualsFamily).toBe(true);
        expect(result.reconciliation.family.memberSumVerifiedMinorUnits).toBe(
            result.family.netWorthVerified.value,
        );
        expect(result.reconciliation.family.exceptions.join(' ')).toMatch(
            /Shared-ownership residual/,
        );
    });

    it('drills allocation rows to holdings/manual/cash that sum to each row', () => {
        const result = analyzeFamilyWealth(completeInput());
        const allocation = result.allocationVerified;
        expect(allocation).not.toBeNull();
        for (const row of allocation?.rows ?? []) {
            expect(row.holdings.reduce((sum, h) => sum + h.valueMinorUnits, 0)).toBe(
                row.valueMinorUnits,
            );
        }
        expect(allocation?.reconciliation.identityHolds).toBe(true);
        const cashRow = allocation?.rows.find((row) => row.assetClass === 'cash');
        expect(cashRow?.holdings.every((h) => h.source === 'cash')).toBe(true);
        expect(cashRow?.holdings.map((h) => h.accountId)).toContain('acct-asha-broker');
        const equityRow = allocation?.rows.find((row) => row.assetClass === 'equity');
        expect(equityRow?.holdings.map((h) => h.instrumentId).sort()).toEqual([
            'HDFCBANK',
            'RELIANCE',
        ]);
        expect(equityRow?.holdings[0]?.memberId).toBe('member-asha');
    });

    it('reconciles sector coverage and drills concentration to holdings', () => {
        const result = analyzeFamilyWealth(completeInput());
        expect(result.sectorConcentration?.reconciliation.identityHolds).toBe(true);
        expect(result.sectorConcentration?.reconciliation.sectorValueMinorUnits).toBe(3_400_000);
        for (const sector of result.sectorConcentration?.sectors ?? []) {
            expect(sector.holdings.reduce((sum, h) => sum + h.valueMinorUnits, 0)).toBe(
                sector.valueMinorUnits,
            );
        }
        for (const instrument of result.instrumentConcentration?.topInstruments ?? []) {
            expect(instrument.holdings.reduce((sum, h) => sum + h.valueMinorUnits, 0)).toBe(
                instrument.valueMinorUnits,
            );
        }
    });

    it('does not assert the identity when cash is unavailable', () => {
        const base = completeInput();
        const result = analyzeFamilyWealth({
            ...base,
            cash: base.cash.map((entry) =>
                entry.accountId === 'acct-asha-broker' ? { ...entry, cashMinorUnits: null } : entry,
            ),
        });
        expect(result.reconciliation.family.verified.identityHolds).toBeNull();
        expect(result.reconciliation.family.verified.assetsMinorUnits).toBeNull();
        expect(result.reconciliation.family.memberSumEqualsFamily).toBeNull();
        const asha = result.reconciliation.members.find((m) => m.memberId === 'member-asha');
        expect(asha?.exceptions.join(' ')).toMatch(/Cash is unavailable/);
    });
});
