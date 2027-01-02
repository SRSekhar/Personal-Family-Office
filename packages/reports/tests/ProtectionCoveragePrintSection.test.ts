import { describe, expect, it } from 'vitest';

import { analyzeCoverageGap, type CoverageGapInput } from '@pfo/calculators';

import {
    createPrintReportPack,
    createPrintReportPackManifest,
    renderPrintReportPackHtml,
} from '../src/PrintReportPack.js';
import * as reportsIndex from '../src/index.js';
import {
    PROTECTION_PRINT_SECTION_ID,
    buildProtectionCoveragePrintSection,
    deriveProtectionPrintDataLabel,
} from '../src/ProtectionCoveragePrintSection.js';

// Hand-computed golden (same fixture family as the dashboard
// workspace tests): income ₹12,00,000/yr x 10 = ₹1,20,00,000;
// liabilities ₹5,00,000; goal explicitly 0; final ₹2,00,000.
// Total needs 1,270,000,000 paise. Active life cover
// ₹1,00,00,000 + ₹10,00,000 = 1,100,000,000. Earmarked FD
// ₹7,00,000 = 70,000,000. Gap = 100,000,000 paise = ₹10,00,000.00.
// Health recorded ₹2,50,000 vs owner target ₹5,00,000:
// difference -25,000,000 paise.
const goldenInput: CoverageGapInput = {
    needs: {
        incomeReplacementAnnualPaise: 120_000_000,
        incomeReplacementYears: 10,
        outstandingLiabilitiesPaise: 50_000_000,
        goalEducationProvisionsPaise: 0,
        finalExpensesPaise: 20_000_000,
    },
    policies: [
        {
            id: 'pol-term',
            policyType: 'term-life',
            status: 'active',
            insuredLabel: 'Self',
            sumAssuredPaise: 1_000_000_000,
            policyName: 'Term cover',
            insurer: 'Example Life',
            origin: 'verified',
        },
        {
            id: 'pol-life',
            policyType: 'life',
            status: 'active',
            insuredLabel: 'Spouse',
            sumAssuredPaise: 100_000_000,
            origin: 'verified',
        },
        {
            id: 'pol-lapsed',
            policyType: 'term-life',
            status: 'lapsed',
            insuredLabel: 'Self',
            sumAssuredPaise: 500_000_000,
            origin: 'verified',
        },
        {
            id: 'pol-health',
            policyType: 'health',
            status: 'active',
            insuredLabel: 'Self',
            sumAssuredPaise: 25_000_000,
            origin: 'verified',
        },
        {
            id: 'pol-vehicle',
            policyType: 'vehicle',
            status: 'active',
            insuredLabel: 'Self',
            sumAssuredPaise: 50_000_000,
            origin: 'verified',
        },
    ],
    earmarkedAssets: [
        {
            id: 'asset-fd',
            label: 'Bank FD',
            valuePaise: 70_000_000,
            basis: 'verified',
            asOf: '2026-12-31',
            origin: 'verified',
        },
    ],
    ownerHealthTargetPaise: 50_000_000,
};

function packHtml(input: CoverageGapInput, asOfDate?: string): string {
    const section = buildProtectionCoveragePrintSection({
        coverageGapInput: input,
        ...(asOfDate === undefined ? {} : { asOfDate }),
    });
    const pack = createPrintReportPack({
        title: 'Protection print pack',
        householdLabel: 'Example household',
        generatedAt: new Date('2027-01-02T06:00:00.000Z'),
        asOfDate: '2027-01-02',
        sections: [section],
        disclosures: ['Generated locally; missing inputs are shown, never zero-filled.'],
    });
    return renderPrintReportPackHtml(pack);
}

describe('buildProtectionCoveragePrintSection', () => {
    it('prints canonical analyzer figures with formula, inputs, exclusions and banner', () => {
        const direct = analyzeCoverageGap(goldenInput);
        expect(direct.gapPaise).toBe(100_000_000);
        const html = packHtml(goldenInput, '2026-12-31');
        expect(html).toContain('professional validation required');
        expect(html).toContain(
            'gapPaise = totalNeedsPaise - existingLifeCoverPaise - earmarkedAssetsPaise',
        );
        expect(html).toContain('₹12,00,000.00 × 10 years');
        expect(html).toContain('Total needs: ₹1,27,00,000.00');
        expect(html).toContain('Gap: ₹10,00,000.00');
        // Explicit owner-entered zero prints as zero, distinct from blank.
        expect(html).toContain('₹0.00');
        // Excluded policies listed with reasons, both directions of
        // life/health separation visible.
        expect(html).toContain('Status is lapsed; only active policies count.');
        expect(html).toContain('Type is vehicle');
        expect(html).toContain('Recorded health cover (active health policies only): ₹2,50,000.00');
        expect(html).toContain(
            'Difference (recorded minus target, arithmetic only): -₹2,50,000.00',
        );
        expect(html).toContain('As of <time datetime="2026-12-31">2026-12-31</time>');
        // No verdict vocabulary and no sign colouring.
        expect(html).not.toMatch(/adequately insured|under-insured|over-insured/i);
        expect(html).not.toContain('style="color');
    });

    it('blank needs line prints cannot-compute naming the line, never zero-filled', () => {
        const input: CoverageGapInput = {
            ...goldenInput,
            needs: { ...goldenInput.needs, finalExpensesPaise: null },
        };
        const html = packHtml(input);
        expect(html).toContain('cannot compute — missing Final expenses');
        expect(html).toContain('Gap: cannot compute');
        expect(html).toContain('As-of: not recorded for this section.');
        // The blank line itself must not render as ₹0.00 anywhere in
        // its row (the explicit-zero goal line still may).
        const finalRow = html.split('\n').find((line) => line.includes('Final expenses'));
        expect(finalRow).toContain('cannot compute — line not entered (blank, not zero)');
        expect(finalRow).not.toContain('₹0.00');
    });

    it('missing sum assured and absent health target cannot compute, named', () => {
        const input: CoverageGapInput = {
            ...goldenInput,
            policies: goldenInput.policies.map((policy) =>
                policy.id === 'pol-term' ? { ...policy, sumAssuredPaise: null } : policy,
            ),
            ownerHealthTargetPaise: null,
        };
        const html = packHtml(input);
        expect(html).toContain(
            'cannot compute — missing Sum assured for counted life policy &quot;pol-term&quot;',
        );
        expect(html).toContain('Owner-set target: not set');
        expect(html).toContain('cannot compute — missing Owner-set health target');
        // Recorded health cover is still shown without a target.
        expect(html).toContain('Recorded health cover (active health policies only): ₹2,50,000.00');
    });

    it('negative gap is arithmetic surplus under the same formula, no verdict', () => {
        const input: CoverageGapInput = {
            ...goldenInput,
            needs: {
                incomeReplacementAnnualPaise: 0,
                incomeReplacementYears: 0,
                outstandingLiabilitiesPaise: 0,
                goalEducationProvisionsPaise: 0,
                finalExpensesPaise: 0,
            },
            earmarkedAssets: [],
        };
        const html = packHtml(input);
        expect(html).toContain('arithmetic surplus under the same formula; not a verdict on cover');
        expect(html).not.toMatch(/adequately insured/i);
    });

    it('derives the data label from provenance; owner-entered needs can never print verified', () => {
        // Verified recorded figures beside manual needs -> mixed.
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(goldenInput))).toBe('mixed');
        const manualOnly: CoverageGapInput = {
            ...goldenInput,
            policies: goldenInput.policies.map((policy) => ({
                ...policy,
                origin: 'manual' as const,
            })),
            earmarkedAssets: goldenInput.earmarkedAssets.map((asset) => ({
                ...asset,
                origin: 'manual' as const,
            })),
        };
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(manualOnly))).toBe('estimated');
        const unrecorded: CoverageGapInput = {
            ...goldenInput,
            policies: goldenInput.policies.map(({ origin: _origin, ...policy }) => policy),
        };
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(unrecorded))).toBe('mixed');
        const demo: CoverageGapInput = {
            ...goldenInput,
            policies: goldenInput.policies.map((policy) =>
                policy.id === 'pol-term' ? { ...policy, origin: 'demo' as const } : policy,
            ),
        };
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(demo))).toBe('demo');
        const fixture: CoverageGapInput = {
            ...goldenInput,
            earmarkedAssets: goldenInput.earmarkedAssets.map((asset) => ({
                ...asset,
                origin: 'fixture' as const,
            })),
        };
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(fixture))).toBe('fixture');
        const estimated: CoverageGapInput = {
            ...goldenInput,
            earmarkedAssets: goldenInput.earmarkedAssets.map((asset) => ({
                ...asset,
                origin: 'estimated' as const,
            })),
        };
        expect(deriveProtectionPrintDataLabel(analyzeCoverageGap(estimated))).toBe('estimated');
    });

    it('refuses a free-choice data label and other unknown fields', () => {
        expect(() =>
            buildProtectionCoveragePrintSection({
                coverageGapInput: goldenInput,
                dataLabel: 'verified',
            } as never),
        ).toThrow(/unknown field "dataLabel"/);
        expect(() =>
            buildProtectionCoveragePrintSection({
                coverageGapInput: goldenInput,
                asOfDate: '2027-02-30',
            }),
        ).toThrow(/real calendar date/);
    });

    it('hostile recorded text is escaped and the pack stays self-contained', () => {
        const input: CoverageGapInput = {
            ...goldenInput,
            policies: goldenInput.policies.map((policy) =>
                policy.id === 'pol-term'
                    ? {
                          ...policy,
                          policyName: '</style><script>alert(1)</script>',
                          insurer: 'x" onload="alert(2)',
                      }
                    : policy,
            ),
        };
        const html = packHtml(input);
        expect(html).not.toContain('<script');
        expect(html).not.toMatch(/<[^>]+\sonload=/);
        expect(html).toContain('&quot; onload=&quot;');
        expect(html).not.toMatch(/https?:\/\//);
        expect(html).toContain('&lt;script&gt;');
    });

    it('manifest carries the section label, disclosures and explicit as-of absence', () => {
        const section = buildProtectionCoveragePrintSection({ coverageGapInput: goldenInput });
        expect(section.id).toBe(PROTECTION_PRINT_SECTION_ID);
        const pack = createPrintReportPack({
            title: 'Protection print pack',
            householdLabel: 'Example household',
            generatedAt: new Date('2027-01-02T06:00:00.000Z'),
            asOfDate: '2027-01-02',
            sections: [section],
            disclosures: ['Generated locally.'],
        });
        const manifest = createPrintReportPackManifest(pack);
        expect(manifest.sections[0]?.dataLabel).toBe('mixed');
        expect(manifest.sections[0]?.asOfDate).toBeNull();
        expect(manifest.sections[0]?.disclosures.join(' ')).toContain(
            'professional validation required',
        );
        // No recommend/rank/verdict field exists on the section.
        expect(Object.keys(section)).not.toEqual(
            expect.arrayContaining(['recommendation', 'rank', 'verdict']),
        );
    });

    it('deriveProtectionPrintDataLabel refuses malformed results with a named error', () => {
        for (const malformed of [
            null,
            undefined,
            'result',
            {},
            { needsLines: [], policies: [] },
            { needsLines: [null], policies: [], earmarkedAssets: [] },
            { needsLines: [{ origin: 42 }], policies: [], earmarkedAssets: [] },
        ]) {
            let thrown: unknown;
            try {
                deriveProtectionPrintDataLabel(malformed as never);
            } catch (error) {
                thrown = error;
            }
            expect(thrown).toBeInstanceOf(RangeError);
            expect(thrown).not.toBeInstanceOf(TypeError);
            expect((thrown as Error).message).toMatch(/^deriveProtectionPrintDataLabel: result/);
        }
    });

    it('the raw section renderer is not exported from the package index', () => {
        // Only buildProtectionCoveragePrintSection (which runs the
        // analyzer itself) is public; no caller can render a
        // fabricated result through the package surface.
        expect('renderProtectionCoverageHtml' in reportsIndex).toBe(false);
        expect(typeof reportsIndex.buildProtectionCoveragePrintSection).toBe('function');
    });
});
