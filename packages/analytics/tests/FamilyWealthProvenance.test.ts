import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
} from '@pfo/models';

import {
    analyzeFamilyWealth,
    type FamilyWealthAnalysisInput,
} from '../src/FamilyWealthAnalysis.js';
import {
    annotateFamilyNetWorth,
    annotatePortfolioSnapshotNetWorth,
    suppressedFamilyNetWorthProvenance,
} from '../src/FamilyWealthProvenance.js';
import type { PortfolioSnapshotInput } from '../src/PortfolioSnapshot.js';

const AS_OF = new Date('2026-11-30T00:00:00.000Z');
const RECORDED_AT = '2026-12-01T10:00:00.000Z';

function input(overrides: Partial<FamilyWealthAnalysisInput> = {}): FamilyWealthAnalysisInput {
    return {
        currency: Currency.INR,
        asOf: AS_OF,
        members: [new FamilyMember(Identifier.create('member-1'), 'Asha')],
        accounts: [
            new FamilyAccount(Identifier.create('acct-1'), 'Brokerage', {
                memberId: 'member-1',
                institutionId: 'inst-1',
                type: InvestmentAccountType.Brokerage,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
        ],
        holdings: [
            {
                accountId: 'acct-1',
                instrumentId: 'INDEX-FUND',
                quantity: 10,
                costBasisMinorUnits: 900_000,
                valueMinorUnits: 1_000_000,
                unrealizedPnlMinorUnits: 100_000,
                realizedPnlMinorUnits: 0,
                dividendIncomeMinorUnits: 0,
                interestIncomeMinorUnits: 0,
                feesMinorUnits: 0,
                taxesMinorUnits: 0,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
        ],
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('manual-home'), {
                memberId: 'member-1',
                assetClass: 'real-estate',
                description: 'Home',
                valueMinorUnits: 50_000_000,
                ownershipBasis: 'actual',
                valuationBasis: 'manual-estimate',
                valuationSource: 'Owner estimate, November 2026',
                asOf: AS_OF,
                recordedAt: AS_OF,
            }),
        ],
        cash: [{ accountId: 'acct-1', cashMinorUnits: 100_000 }],
        liabilities: [
            {
                memberId: 'member-1',
                description: 'Home loan',
                amountMinorUnits: 400_000,
                basis: 'verified',
            },
        ],
        ...overrides,
    };
}

describe('family net-worth provenance adapter (WP30-08)', () => {
    it('annotates both totals without changing any figure', () => {
        const analysisInput = input();
        const analysis = analyzeFamilyWealth(analysisInput);
        const annotated = annotateFamilyNetWorth(analysis, analysisInput, {
            recordedAt: RECORDED_AT,
        });
        expect(annotated.netWorthVerified.value).toBe(analysis.family.netWorthVerified.value);
        expect(annotated.netWorthVerified.value).toBe(700_000);
        expect(annotated.netWorthIncludingEstimates.value).toBe(
            analysis.family.netWorthIncludingEstimates.value,
        );
        expect(annotated.netWorthIncludingEstimates.value).toBe(50_700_000);
        expect(annotated.currency).toBe(Currency.INR);
        expect(annotated.asOf).toBe(AS_OF.toISOString());
    });

    it('labels totals derived, maps valuation basis onto input origins, confidence unknown', () => {
        const analysisInput = input();
        const annotated = annotateFamilyNetWorth(
            analyzeFamilyWealth(analysisInput),
            analysisInput,
            { recordedAt: RECORDED_AT },
        );
        const verified = annotated.netWorthVerified.provenance;
        expect(verified?.origin).toBe('derived');
        expect(verified?.confidence).toEqual({ kind: 'unknown' });
        expect(verified?.recordedAt).toBe(RECORDED_AT);
        // Estimated home is excluded from the verified total's inputs.
        expect(verified?.inputs?.map((ref) => ref.role)).toEqual([
            'verified-holding',
            'cash',
            'verified-liability',
        ]);
        // Cash origin is not recorded, so completeness is honestly false.
        expect(verified?.inputs?.find((ref) => ref.role === 'cash')?.origin).toBeUndefined();
        expect(verified?.inputProvenanceComplete).toBe(false);
        expect(verified?.calculationPath?.map((step) => step.stepId)).toEqual([
            'total-assets',
            'total-liabilities',
            'net-worth',
        ]);

        const including = annotated.netWorthIncludingEstimates.provenance;
        const home = including?.inputs?.find((ref) => ref.role === 'estimated-manual-asset');
        expect(home?.origin).toBe('estimated');
        expect(home?.sourceLabel).toBe('Owner estimate, November 2026');
        expect(including?.basisNote).toMatch(/manual estimates/);
        expect(including?.confidence).toEqual({ kind: 'unknown' });
    });

    it('keeps a suppressed total missing with its reason, never zero', () => {
        const analysisInput = input({ cash: [{ accountId: 'acct-1', cashMinorUnits: null }] });
        const analysis = analyzeFamilyWealth(analysisInput);
        expect(analysis.family.netWorthVerified.value).toBeNull();
        const annotated = annotateFamilyNetWorth(analysis, analysisInput, {
            recordedAt: RECORDED_AT,
        });
        expect(annotated.netWorthVerified.value).toBeNull();
        expect(annotated.netWorthVerified.unavailableReason).toBe(
            analysis.family.netWorthVerified.unavailableReason,
        );
        expect(annotated.netWorthVerified.provenanceStatus).toBe('recorded');
    });

    it('labels only-estimated verified view honestly, never empty household (review fix)', () => {
        const analysisInput = input({ holdings: [], cash: [], liabilities: [] });
        const annotated = annotateFamilyNetWorth(
            analyzeFamilyWealth(analysisInput),
            analysisInput,
            { recordedAt: RECORDED_AT },
        );
        const verified = annotated.netWorthVerified.provenance;
        expect(verified?.inputs?.map((ref) => ref.role)).toEqual([
            'no-verified-assets-estimates-excluded',
            'no-verified-liabilities-estimates-excluded',
        ]);
        expect(verified?.calculationPath?.map((step) => step.stepId)).toEqual([
            'total-assets',
            'total-liabilities',
            'net-worth',
        ]);
        // Including-estimates view still carries the estimated home.
        expect(
            annotated.netWorthIncludingEstimates.provenance?.inputs?.map((ref) => ref.role),
        ).toContain('estimated-manual-asset');
    });

    it('records an explicit zero liabilities side (review fix)', () => {
        const analysisInput = input({ liabilities: [] });
        const annotated = annotateFamilyNetWorth(
            analyzeFamilyWealth(analysisInput),
            analysisInput,
            { recordedAt: RECORDED_AT },
        );
        expect(annotated.netWorthVerified.provenance?.inputs?.map((ref) => ref.role)).toContain(
            'no-verified-liabilities-estimates-excluded',
        );
        expect(
            annotated.netWorthVerified.provenance?.calculationPath?.map((step) => step.stepId),
        ).toEqual(['total-assets', 'total-liabilities', 'net-worth']);
    });

    it('refuses a different household with same currency and as-of (review fix)', () => {
        const analysisInput = input();
        const analysis = analyzeFamilyWealth(analysisInput);
        const other = input({
            holdings: analysisInput.holdings.map((holding) => ({
                ...holding,
                valueMinorUnits: 2_000_000,
            })),
        });
        expect(() => annotateFamilyNetWorth(analysis, other, { recordedAt: RECORDED_AT })).toThrow(
            /does not correspond to the analysis/,
        );
    });

    it('refuses a mismatched analysis/input pair and non-canonical recordedAt', () => {
        const analysisInput = input();
        const analysis = analyzeFamilyWealth(analysisInput);
        expect(() =>
            annotateFamilyNetWorth(
                analysis,
                input({ asOf: new Date('2026-12-31T00:00:00.000Z') }),
                { recordedAt: RECORDED_AT },
            ),
        ).toThrow(/as-of does not match/);
        expect(() =>
            annotateFamilyNetWorth(analysis, analysisInput, {
                recordedAt: '2026-12-01',
            }),
        ).toThrow(/canonical ISO-8601/);
    });
});

describe('portfolio-snapshot net-worth provenance (WP30-08 serve object)', () => {
    function snapshotInput(): PortfolioSnapshotInput {
        const base = input();
        return {
            currency: base.currency,
            asOf: base.asOf,
            members: base.members,
            institutions: [new FamilyInstitution(Identifier.create('inst-1'), 'Broker', 'broker')],
            accounts: base.accounts,
            instruments: [],
            positions: [],
            manualHoldings: base.manualHoldings,
            cash: base.cash,
            liabilities: base.liabilities,
        };
    }

    it('annotates totals from the same snapshot the figures come from', () => {
        const annotated = annotatePortfolioSnapshotNetWorth(snapshotInput(), {
            recordedAt: RECORDED_AT,
        });
        // Cash 100,000 − verified liability 400,000; estimate excluded.
        expect(annotated.netWorthVerified.value).toBe(-300_000);
        expect(annotated.netWorthIncludingEstimates.value).toBe(49_700_000);
        expect(annotated.netWorthVerified.provenance?.origin).toBe('derived');
        expect(annotated.netWorthVerified.provenance?.confidence).toEqual({ kind: 'unknown' });
    });

    it('suppresses both totals naming exclusions, retaining provenance, never zero', () => {
        const annotated = annotatePortfolioSnapshotNetWorth(snapshotInput(), {
            recordedAt: RECORDED_AT,
            excludedReasons: ['manual-holding "Home": asset class cannot be normalized.'],
        });
        for (const figure of [annotated.netWorthVerified, annotated.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.unavailableReason).toMatch(/excluded from this snapshot/);
            expect(figure.unavailableReason).toMatch(/"Home"/);
            expect(figure.provenanceStatus).toBe('recorded');
            expect(figure.provenance?.basisNote).toMatch(/excluded from this snapshot/);
        }
        expect(() =>
            annotatePortfolioSnapshotNetWorth(snapshotInput(), {
                recordedAt: RECORDED_AT,
                excludedReasons: ['  '],
            }),
        ).toThrow(/non-empty/);
    });

    it('builds suppressed totals with recorded provenance and a named reason', () => {
        const suppressed = suppressedFamilyNetWorthProvenance({
            currency: Currency.INR,
            asOf: AS_OF.toISOString(),
            recordedAt: RECORDED_AT,
            reason: 'cannot compute — no saved workspace snapshot is available.',
        });
        expect(suppressed.currency).toBe(Currency.INR);
        expect(suppressed.asOf).toBe(AS_OF.toISOString());
        for (const figure of [suppressed.netWorthVerified, suppressed.netWorthIncludingEstimates]) {
            expect(figure.value).toBeNull();
            expect(figure.unavailableReason).toMatch(/no saved workspace snapshot/);
            expect(figure.provenance?.origin).toBe('derived');
            expect(figure.provenance?.confidence).toEqual({ kind: 'unknown' });
            expect(figure.provenance?.inputs?.[0]?.role).toBe('inputs-unavailable');
        }
        expect(() =>
            suppressedFamilyNetWorthProvenance({
                currency: Currency.INR,
                asOf: AS_OF.toISOString(),
                recordedAt: RECORDED_AT,
                reason: '',
            }),
        ).toThrow(/non-empty/);
    });
});
