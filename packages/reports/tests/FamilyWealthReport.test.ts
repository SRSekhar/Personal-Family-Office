import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import { analyzeFamilyWealth, type FamilyWealthAnalysis } from '@pfo/analytics';
import {
    Currency,
    FamilyAccount,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
} from '@pfo/models';

import {
    createFamilyWealthReport,
    renderFamilyWealthReportHtml,
    type FamilyWealthReportData,
} from '../src/FamilyWealthReport.js';

const AS_OF = new Date('2026-11-30T00:00:00.000Z');
const GENERATED_AT = new Date('2026-11-30T12:00:00.000Z');

function analysis(overrides: Partial<FamilyWealthAnalysis> = {}): FamilyWealthAnalysis {
    const base = analyzeFamilyWealth({
        currency: Currency.INR,
        asOf: AS_OF,
        members: [
            new FamilyMember(Identifier.create('member-asha'), 'Asha'),
            new FamilyMember(Identifier.create('member-ravi'), 'Ravi'),
        ],
        accounts: [
            new FamilyAccount(Identifier.create('acct-asha'), 'Asha brokerage', {
                memberId: 'member-asha',
                institutionId: 'inst-1',
                type: InvestmentAccountType.Brokerage,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
            new FamilyAccount(Identifier.create('acct-ravi'), 'Ravi mutual funds', {
                memberId: 'member-ravi',
                institutionId: 'inst-1',
                type: InvestmentAccountType.MutualFund,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: true,
            }),
        ],
        holdings: [
            {
                accountId: 'acct-asha',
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
                interestIncomeMinorUnits: 0,
                feesMinorUnits: 1_000,
                taxesMinorUnits: 2_000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
            {
                accountId: 'acct-ravi',
                instrumentId: 'MF-INDEX',
                instrumentName: 'Index Fund',
                assetClass: 'mutual-fund',
                quantity: 100.5,
                costBasisMinorUnits: 1_500_000,
                valueMinorUnits: 1_800_000,
                unrealizedPnlMinorUnits: 300_000,
                realizedPnlMinorUnits: 50_000,
                dividendIncomeMinorUnits: 0,
                interestIncomeMinorUnits: 10_000,
                feesMinorUnits: 2_000,
                taxesMinorUnits: 1_000,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
        ],
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('manual-home'), {
                memberId: 'member-asha',
                assetClass: 'real-estate',
                description: 'Family home',
                valueMinorUnits: 50_000_000,
                ownershipBasis: 'actual',
                valuationBasis: 'manual-estimate',
                valuationSource: 'Owner estimate, November 2026',
                asOf: AS_OF,
                recordedAt: AS_OF,
            }),
        ],
        cash: [
            { accountId: 'acct-asha', cashMinorUnits: 100_000 },
            { accountId: 'acct-ravi', cashMinorUnits: 50_000 },
        ],
        liabilities: [
            {
                memberId: 'member-asha',
                description: 'Home loan',
                amountMinorUnits: 1_000_000,
                basis: 'verified' as const,
            },
        ],
    });
    return { ...base, ...overrides };
}

function report(overrides: Partial<FamilyWealthAnalysis> = {}): FamilyWealthReportData {
    return createFamilyWealthReport({ analysis: analysis(overrides), generatedAt: GENERATED_AT });
}

describe('createFamilyWealthReport', () => {
    it('creates a versioned report from a validated analysis', () => {
        const created = report();
        expect(created.schemaVersion).toBe(1);
        expect(created.generatedAt).toBe('2026-11-30T12:00:00.000Z');
        expect(created.analysis.family.netWorthVerified.value).toBe(3_450_000);
        expect(created.analysis.family.netWorthIncludingEstimates.value).toBe(53_450_000);
    });

    it('rejects an analysis whose verified net worth does not reconcile', () => {
        const tampered = analysis();
        const broken = {
            ...tampered,
            family: {
                ...tampered.family,
                netWorthVerified: { value: 1, unavailableReason: null },
            },
        };
        expect(() =>
            createFamilyWealthReport({ analysis: broken, generatedAt: GENERATED_AT }),
        ).toThrow(/does not reconcile/);
    });

    it('rejects a per-loan liability drill-down that does not reconcile', () => {
        const base = analysis();
        expect(base.liabilities?.length).toBeGreaterThan(0);
        const broken = {
            ...base,
            liabilities: (base.liabilities ?? []).map((row) => ({
                ...row,
                amountMinorUnits: row.amountMinorUnits + 1,
            })),
        };
        expect(() =>
            createFamilyWealthReport({ analysis: broken, generatedAt: GENERATED_AT }),
        ).toThrow(/liability drill-down rows do not reconcile/);
        // Legacy analysis without the drill-down stays readable.
        const { liabilities: _dropped, ...legacy } = base;
        expect(() =>
            createFamilyWealthReport({ analysis: legacy, generatedAt: GENERATED_AT }),
        ).not.toThrow();
    });

    it('rejects an analysis with a family XIRR value', () => {
        const tampered = analysis();
        const broken = {
            ...tampered,
            performance: {
                ...tampered.performance,
                xirr: { value: 0.1, unavailableReason: null },
            },
        };
        expect(() =>
            createFamilyWealthReport({ analysis: broken, generatedAt: GENERATED_AT }),
        ).toThrow(/Family XIRR must be unavailable/);
    });
});

describe('renderFamilyWealthReportHtml', () => {
    it('renders verified and including-estimates figures in separate, labelled sections', () => {
        const html = renderFamilyWealthReportHtml(report());
        // Verified net worth: 2_500_000 + 1_800_000 + 150_000 − 1_000_000 = 3_450_000 paise.
        expect(html).toContain('INR 34,500.00');
        // Including estimates adds the 50_000_000-paise home estimate.
        expect(html).toContain('INR 5,34,500.00');
        expect(html).toContain('including estimates');
        expect(html).toContain('Verified and estimated figures are shown separately');
        expect(html).toContain('Asha');
        expect(html).toContain('Ravi');
        expect(html).toContain('Reliance Industries');
        expect(html).toContain('Asset allocation (verified)');
        expect(html).toContain('Asset allocation (including estimates)');
        expect(html).toContain('Sector concentration');
        expect(html).toContain('Instrument concentration');
        expect(html).toContain('Net-worth reconciliation');
        expect(html).toContain(
            'Assets (holdings + manual assets + cash) minus liabilities equals net worth',
        );
        expect(html).toContain('Holdings drill-down');
        expect(html).toContain('identity holds');
        expect(html).toContain('Family XIRR is not computed');
        expect(html).not.toContain('<script');
    });

    it('escapes member names and other dynamic text', () => {
        const created = report();
        const escaped = {
            ...created,
            analysis: {
                ...created.analysis,
                members: created.analysis.members.map((item, index) =>
                    index === 0 ? { ...item, memberName: 'Asha <b>& "Singh"' } : item,
                ),
            },
        };
        const html = renderFamilyWealthReportHtml(escaped);
        expect(html).toContain('Asha &lt;b&gt;&amp; &quot;Singh&quot;');
        expect(html).not.toContain('Asha <b>');
    });

    it('renders suppressed figures as unavailable with their reason, never as zero', () => {
        const withUnvalued = analyzeFamilyWealth({
            currency: Currency.INR,
            asOf: AS_OF,
            members: [new FamilyMember(Identifier.create('member-asha'), 'Asha')],
            accounts: [
                new FamilyAccount(Identifier.create('acct-asha'), 'Asha brokerage', {
                    memberId: 'member-asha',
                    institutionId: 'inst-1',
                    type: InvestmentAccountType.Brokerage,
                    currency: Currency.INR,
                    ownershipBasis: 'actual',
                    fractionalSharesAllowed: false,
                }),
            ],
            holdings: [
                {
                    accountId: 'acct-asha',
                    instrumentId: 'UNVALUED',
                    quantity: 1,
                    costBasisMinorUnits: 100_000,
                    valueMinorUnits: null,
                    unrealizedPnlMinorUnits: null,
                    realizedPnlMinorUnits: 0,
                    dividendIncomeMinorUnits: 0,
                    interestIncomeMinorUnits: 0,
                    feesMinorUnits: 0,
                    taxesMinorUnits: 0,
                    ownershipBasis: 'actual',
                    valuationBasis: 'verified',
                },
            ],
            manualHoldings: [],
            cash: [{ accountId: 'acct-asha', cashMinorUnits: 100_000 }],
        });
        const html = renderFamilyWealthReportHtml(
            createFamilyWealthReport({ analysis: withUnvalued, generatedAt: GENERATED_AT }),
        );
        expect(html).toContain('Unavailable — ');
        expect(html).toContain('UNVALUED');
        // The suppressed verified net worth renders as unavailable, not as a zero total.
        expect(html).toContain(
            'Verified net worth</span><span class="metric-value">Unavailable — ',
        );
    });

    it('refuses to render a report whose net gain no longer reconciles', () => {
        const created = report();
        const broken = {
            ...created,
            analysis: {
                ...created.analysis,
                performance: {
                    ...created.analysis.performance,
                    netGainVerified: { value: 999, unavailableReason: null },
                },
            },
        };
        expect(() => renderFamilyWealthReportHtml(broken)).toThrow(/does not reconcile/);
    });

    it('refuses to render a report whose allocation weights no longer sum to 1', () => {
        const created = report();
        const allocation = created.analysis.allocationVerified as NonNullable<
            typeof created.analysis.allocationVerified
        >;
        const broken = {
            ...created,
            analysis: {
                ...created.analysis,
                allocationVerified: {
                    ...allocation,
                    rows: allocation.rows.map((row) => ({ ...row, weight: 0.5 })),
                },
            },
        };
        expect(() => renderFamilyWealthReportHtml(broken)).toThrow(/weights must sum to 1/);
    });
});
