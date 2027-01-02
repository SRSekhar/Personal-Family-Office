import { describe, expect, it } from 'vitest';

import { buildProtectionCoveragePrintSection } from '@pfo/reports';

import { analyzeCoverageGapForWorkspace, buildCoverageGapInput } from './coverage-gap.js';
import {
    PROTECTION_PRINT_ENDPOINT,
    buildProtectionPrintPackRequest,
    deriveProtectionPrintDataLabel,
    generateProtectionPrintPack,
    todayIstDate,
} from './coverage-gap-print.js';
import {
    renderCoverageGapPrintPanelHtml,
    renderCoverageGapResultHtml,
    renderCoverageGapWorkspaceHtml,
} from './coverage-gap-workspace.js';

const inputs = {
    needs: {
        incomeReplacementAnnualPaise: 120000000,
        incomeReplacementYears: 10,
        outstandingLiabilitiesPaise: 50000000,
        goalEducationProvisionsPaise: 0,
        finalExpensesPaise: 20000000,
    },
    ownerHealthTargetPaise: 50000000,
    earmarkedAssetIds: ['asset-fd'],
};

const insurancePolicies = [
    {
        id: 'pol-term',
        policyType: 'term-life',
        insurer: 'Example Life',
        policyName: 'Term cover',
        insuredLabel: 'Self',
        sumAssuredPaise: 1000000000,
        premiumPaise: 1200000,
        premiumFrequency: 'annual',
        nextPremiumDate: '2027-01-15',
        status: 'active',
        nominees: [],
    },
    {
        id: 'pol-lapsed',
        policyType: 'term-life',
        insurer: 'Example Life',
        policyName: 'Old cover',
        insuredLabel: 'Self',
        sumAssuredPaise: 500000000,
        premiumPaise: 0,
        premiumFrequency: 'annual',
        nextPremiumDate: '2027-01-15',
        status: 'lapsed',
        nominees: [],
    },
];

const assetOptions = [
    {
        id: 'asset-fd',
        label: 'Bank FD',
        valuePaise: 70000000,
        basis: 'verified',
        asOf: '2026-12-31',
    },
];

function requestFor(overrides = {}) {
    const result = analyzeCoverageGapForWorkspace({ inputs, insurancePolicies, assetOptions });
    return buildProtectionPrintPackRequest({
        result,
        sectionHtml: renderCoverageGapResultHtml(result),
        householdLabel: 'Example household',
        asOfDate: '2027-01-02',
        ...overrides,
    });
}

describe('protection print pack request (N5, generate-on-demand)', () => {
    it('builds the exact API body with protection + explicit unavailable sections', () => {
        const request = requestFor();
        expect(Object.keys(request).sort()).toEqual([
            'asOfDate',
            'disclosures',
            'householdLabel',
            'sections',
            'title',
        ]);
        expect(request.sections).toHaveLength(2);
        const [protection, other] = request.sections;
        expect(protection.id).toBe('protection-coverage-gap');
        expect(protection.html).toContain('professional validation required');
        expect(protection.html).toContain('Gap: ₹20,00,000.00');
        expect(protection.html).toContain('Status is lapsed; only active policies count.');
        expect(protection.html).toContain('As-of: not recorded for this section.');
        expect(protection.disclosures.join(' ')).toContain('professional validation required');
        expect(other.html).toBeNull();
        expect(other.unavailableReason).toContain(
            'not wired into this protection print action yet',
        );
        expect(request.disclosures.join(' ')).toContain('nothing was persisted');
        expect(JSON.stringify(request)).not.toMatch(/adequately insured/i);
    });

    it('label derivation matches the reports-package builder on the same input', () => {
        const result = analyzeCoverageGapForWorkspace({ inputs, insurancePolicies, assetOptions });
        const calculatorInput = buildCoverageGapInput({ inputs, insurancePolicies, assetOptions });
        const reportsSection = buildProtectionCoveragePrintSection({
            coverageGapInput: calculatorInput,
        });
        // Register policies carry no recorded origin, so provenance is
        // incomplete: mixed, never verified.
        expect(deriveProtectionPrintDataLabel(result)).toBe('mixed');
        expect(deriveProtectionPrintDataLabel(result)).toBe(reportsSection.dataLabel);
        expect(requestFor().sections[0].dataLabel).toBe(reportsSection.dataLabel);
    });

    it('blank needs line prints cannot-compute naming the line, never zero', () => {
        const blankInputs = {
            ...inputs,
            needs: { ...inputs.needs, finalExpensesPaise: null },
        };
        const result = analyzeCoverageGapForWorkspace({
            inputs: blankInputs,
            insurancePolicies,
            assetOptions,
        });
        const request = buildProtectionPrintPackRequest({
            result,
            sectionHtml: renderCoverageGapResultHtml(result),
            householdLabel: 'Example household',
            asOfDate: '2027-01-02',
        });
        expect(request.sections[0].html).toContain('cannot compute — missing Final expenses');
        expect(request.sections[0].html).toContain('Gap: cannot compute');
    });

    it('refuses free-choice label, blank household label and bad dates', () => {
        expect(() => requestFor({ dataLabel: 'verified' })).toThrow(/unknown field "dataLabel"/);
        expect(() => requestFor({ householdLabel: '  ' })).toThrow(/Household label/);
        expect(() => requestFor({ asOfDate: '2027-02-30' })).toThrow(/real calendar date/);
        expect(() => requestFor({ sectionAsOfDate: '02-01-2027' })).toThrow(/YYYY-MM-DD/);
    });

    it('todayIstDate uses the IST calendar date at the UTC boundary', () => {
        // 2027-01-02T20:00Z is 2027-01-03 01:30 IST.
        expect(todayIstDate(new Date('2027-01-02T20:00:00.000Z'))).toBe('2027-01-03');
        expect(todayIstDate(new Date('2027-01-02T10:00:00.000Z'))).toBe('2027-01-02');
    });

    it('generate posts to the existing route and requires persisted:false', async () => {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push([url, init]);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    manifest: { sectionCount: 2 },
                    html: '<!doctype html><html><body>pack</body></html>',
                    persisted: false,
                }),
            };
        };
        const pack = await generateProtectionPrintPack(requestFor(), fetchImpl);
        expect(pack.persisted).toBe(false);
        expect(calls[0][0]).toBe(PROTECTION_PRINT_ENDPOINT);
        expect(calls[0][1].method).toBe('POST');
        expect(JSON.parse(calls[0][1].body).sections).toHaveLength(2);

        const persistedFetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ manifest: {}, html: '<p>x</p>', persisted: true }),
        });
        await expect(generateProtectionPrintPack(requestFor(), persistedFetch)).rejects.toThrow(
            /unexpected response shape/,
        );

        const errorFetch = async () => ({
            ok: false,
            status: 400,
            json: async () => ({ error: 'Print report pack body must contain exactly these keys' }),
        });
        await expect(generateProtectionPrintPack(requestFor(), errorFetch)).rejects.toThrow(
            /exactly these keys/,
        );
    });

    it('workspace renders the print panel with unavailable disclosure and no label choice', () => {
        const panel = renderCoverageGapPrintPanelHtml('2027-01-02');
        expect(panel).toContain('Generate print pack preview');
        expect(panel).toContain('Other report sections: unavailable');
        expect(panel).toContain('nothing is persisted');
        expect(panel).toContain('Pack as-of date: 2027-01-02 (today, IST)');
        expect(panel).not.toMatch(/<select[^>]*dataLabel|name="dataLabel"/);
        const workspace = renderCoverageGapWorkspaceHtml({
            inputs,
            insurancePolicies,
            assetOptions,
        });
        expect(workspace).toContain('data-coverage-gap-print');
        expect(workspace).toContain('data-coverage-gap-print-preview');
    });
});
