import { describe, expect, it } from 'vitest';

import { assessDatasetEligibility, checkDatasetEligibility } from '../src/eligibility.js';
import {
    groupClaimsByProvenance,
    makeAttributedClaim,
    validateAttributedClaim,
} from '../src/provenance.js';

const FACT = {
    statement: 'Revenue was 10,00,000 paise in FY26.',
    attribution: {
        kind: 'verified-fact' as const,
        sourceName: 'Synthetic Co annual report FY26',
        sourceUrl: 'https://example.test/filing',
        sourceDate: '2026-05-30',
        retrievedAt: '2026-06-01T00:00:00Z',
    },
    evidenceIds: ['ev-1'],
};

describe('claim provenance', () => {
    it('accepts a fully attributed verified fact', () => {
        expect(() => { validateAttributedClaim(FACT); }).not.toThrow();
        expect(groupClaimsByProvenance([FACT])['verified-fact']).toHaveLength(1);
    });

    it('rejects claims without a source name or date', () => {
        expect(() => { validateAttributedClaim({
                ...FACT,
                attribution: { ...FACT.attribution, sourceName: '' },
            }); },
        ).toThrow('sourceName');
        expect(() => { validateAttributedClaim({
                ...FACT,
                attribution: { ...FACT.attribution, sourceDate: 'soon' },
            }); },
        ).toThrow('sourceDate');
    });

    it('requires model interpretations to name model and prompt version', () => {
        const interpretation = makeAttributedClaim(
            'Margins look resilient.',
            {
                kind: 'model-generated-interpretation',
                sourceName: 'Research model output',
                sourceDate: '2026-12-01',
                modelId: 'llama3.2',
                promptVersion: 'research.thesis v1',
            },
            [],
        );
        expect(interpretation.attribution.kind).toBe('model-generated-interpretation');
        expect(() =>
            makeAttributedClaim(
                'Margins look resilient.',
                {
                    kind: 'model-generated-interpretation',
                    sourceName: 'Research model output',
                    sourceDate: '2026-12-01',
                },
                [],
            ),
        ).toThrow('modelId');
    });

    it('requires verified facts to cite evidence and to carry a source URL', () => {
        expect(() => { validateAttributedClaim({ ...FACT, evidenceIds: [] }); }).toThrow(
            'at least one evidence ID',
        );
        expect(() => { validateAttributedClaim({
                ...FACT,
                attribution: { ...FACT.attribution, sourceUrl: undefined },
            }); },
        ).toThrow('sourceUrl');
    });

    it('records missing information as a first-class claim, never with evidence', () => {
        const missing = makeAttributedClaim(
            'Debt maturity schedule is not in the evidence.',
            {
                kind: 'missing-information',
                sourceName: 'Evidence register review',
                sourceDate: '2026-12-01',
            },
            [],
        );
        expect(missing.attribution.kind).toBe('missing-information');
        expect(() =>
            makeAttributedClaim(
                'Debt maturity schedule is not in the evidence.',
                {
                    kind: 'missing-information',
                    sourceName: 'Evidence register review',
                    sourceDate: '2026-12-01',
                },
                ['ev-1'],
            ),
        ).toThrow('must not cite evidence');
    });
});

describe('dataset eligibility', () => {
    it('refuses restricted datasets for every use', () => {
        const restricted = { datasetId: 'nse-bhavcopy', licenseStatus: 'restricted' as const };
        expect(assessDatasetEligibility(restricted).state).toBe('restricted');
        expect(() => checkDatasetEligibility(restricted, 'display')).toThrow('restricted');
        expect(() => checkDatasetEligibility(restricted, 'backtesting')).toThrow('restricted');
    });

    it('requires permission for unreviewed datasets', () => {
        const input = { datasetId: 'vendor-x', licenseStatus: 'unreviewed' as const };
        expect(assessDatasetEligibility(input).state).toBe('permission_required');
        expect(() => checkDatasetEligibility(input, 'analysis')).toThrow('permission_required');
    });

    it('does not let display permission upgrade to analysis or backtesting', () => {
        const input = {
            datasetId: 'vendor-y',
            licenseStatus: 'reviewed' as const,
            permittedUses: ['display'] as const,
        };
        expect(assessDatasetEligibility(input).state).toBe('licensed_for_display');
        expect(checkDatasetEligibility(input, 'display').state).toBe('licensed_for_display');
        expect(() => checkDatasetEligibility(input, 'analysis')).toThrow('licensed_for_display');
    });

    it('grants analysis and backtesting only when verified', () => {
        const analysis = {
            datasetId: 'vendor-z',
            licenseStatus: 'reviewed' as const,
            permittedUses: ['display', 'analysis'] as const,
        };
        expect(assessDatasetEligibility(analysis).state).toBe('licensed_for_analysis');
        expect(() => checkDatasetEligibility(analysis, 'backtesting')).toThrow(
            'licensed_for_analysis',
        );
        const backtest = {
            datasetId: 'vendor-z',
            licenseStatus: 'reviewed' as const,
            permittedUses: ['display', 'analysis', 'backtesting'] as const,
        };
        expect(checkDatasetEligibility(backtest, 'backtesting').state).toBe(
            'licensed_for_backtesting',
        );
    });

    it('treats a reviewed dataset with no verified use as unknown', () => {
        const input = { datasetId: 'vendor-w', licenseStatus: 'reviewed' as const };
        expect(assessDatasetEligibility(input).state).toBe('unknown');
        expect(() => checkDatasetEligibility(input, 'display')).toThrow('unknown');
    });
    it('intersects an explicit eligibility state with the verified permitted uses', () => {
        // Display-only state + a list claiming analysis/backtesting:
        // neither field may widen the other.
        const displayOnly = {
            datasetId: 'vendor-display',
            licenseStatus: 'reviewed' as const,
            eligibility: 'licensed_for_display' as const,
            permittedUses: ['display', 'analysis', 'backtesting'] as const,
        };
        expect(assessDatasetEligibility(displayOnly).permittedUses).toEqual(['display']);
        expect(() => checkDatasetEligibility(displayOnly, 'analysis')).toThrow(
            'licensed_for_display',
        );
        expect(() => checkDatasetEligibility(displayOnly, 'backtesting')).toThrow(
            'licensed_for_display',
        );
        // Non-granting states permit nothing whatever the list claims.
        for (const eligibility of ['permission_required', 'restricted', 'unknown'] as const) {
            const input = {
                datasetId: 'vendor-none',
                licenseStatus: 'reviewed' as const,
                eligibility,
                permittedUses: ['display', 'analysis', 'backtesting'] as const,
            };
            expect(assessDatasetEligibility(input).state).toBe(eligibility);
            expect(assessDatasetEligibility(input).permittedUses).toEqual([]);
            expect(() => checkDatasetEligibility(input, 'display')).toThrow(eligibility);
        }
        // A granting state without verified uses still grants nothing.
        const unverified = {
            datasetId: 'vendor-unverified',
            licenseStatus: 'reviewed' as const,
            eligibility: 'licensed_for_backtesting' as const,
        };
        expect(assessDatasetEligibility(unverified).state).toBe('unknown');
        expect(() => checkDatasetEligibility(unverified, 'backtesting')).toThrow('unknown');
        // Malformed explicit eligibility fails closed.
        expect(() =>
            assessDatasetEligibility({
                datasetId: 'vendor-bad',
                licenseStatus: 'reviewed' as const,
                eligibility: 'licensed_for_everything' as never,
                permittedUses: ['backtesting'] as const,
            }),
        ).toThrow(/eligibility/);
    });
});
