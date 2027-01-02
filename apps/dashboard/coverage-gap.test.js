import { describe, expect, it } from 'vitest';

import { analyzeCoverageGap as analyzePackage } from '@pfo/calculators';

import {
    analyzeCoverageGapForWorkspace,
    buildCoverageGapInput,
    emptyCoverageGapInputs,
    mapInsurancePoliciesToCoverageGap,
    parseCoverageGapForm,
    partitionEarmarkSelections,
    readCoverageGapInputs,
    validateCoverageGapInputs,
    COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE,
} from './coverage-gap.js';
import {
    renderCoverageGapFormHtml,
    renderCoverageGapResultHtml,
    renderCoverageGapWorkspaceHtml,
} from './coverage-gap-workspace.js';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';

const policy = (overrides = {}) => ({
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
    nominees: [{ name: 'Spouse', shareBasisPoints: 10000 }],
    ...overrides,
});

const policies = [
    policy(),
    policy({ id: 'pol-life', policyType: 'life', insuredLabel: 'Spouse', sumAssuredPaise: 100000000 }),
    policy({ id: 'pol-lapsed', status: 'lapsed', sumAssuredPaise: 500000000 }),
    policy({
        id: 'pol-health', policyType: 'health', policyName: 'Health cover',
        sumAssuredPaise: 25000000,
    }),
    policy({ id: 'pol-vehicle', policyType: 'vehicle', sumAssuredPaise: 50000000 }),
];

const assetOptions = [
    {
        id: 'asset-fd', label: 'Bank FD', valuePaise: 70000000,
        basis: 'verified', asOf: '2026-12-31',
    },
    { id: 'asset-plot', label: 'Plot', valuePaise: null },
];

// Hand-computed golden: income ₹12,00,000/yr x 10 = ₹1,20,00,000;
// liabilities ₹5,00,000; goal explicitly 0; final ₹2,00,000.
// Total needs ₹1,27,00,000 (1,270,000,000 paise). Active life cover
// ₹1,00,00,000 + ₹10,00,000 = 1,100,000,000. Earmarked FD
// ₹7,00,000 = 70,000,000. Gap = 100,000,000 paise (₹10,00,000).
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

describe('coverage-gap workspace analysis (WP30-12-B)', () => {
    it('matches the hand-computed golden and the canonical package call', () => {
        const result = analyzeCoverageGapForWorkspace({ inputs, insurancePolicies: policies, assetOptions });
        expect(result.totalNeedsPaise).toBe(1270000000);
        expect(result.existingLifeCoverPaise).toBe(1100000000);
        expect(result.earmarkedAssetsPaise).toBe(70000000);
        expect(result.gapPaise).toBe(100000000);
        expect(result.canComputeLifeGap).toBe(true);
        expect(result.health.recordedHealthCoverPaise).toBe(25000000);
        expect(result.health.differencePaise).toBe(-25000000);
        // No mirrored engine: identical to a direct package call on
        // the echoed input.
        expect(result).toEqual(analyzePackage(
            buildCoverageGapInput({ inputs, insurancePolicies: policies, assetOptions }),
        ));
    });

    it('counts only active life/health and lists every exclusion with a reason', () => {
        const result = analyzeCoverageGapForWorkspace({ inputs, insurancePolicies: policies, assetOptions });
        const byId = new Map(result.policies.map((entry) => [entry.id, entry]));
        expect(byId.get('pol-term').countedToward).toBe('life');
        expect(byId.get('pol-health').countedToward).toBe('health');
        expect(byId.get('pol-lapsed').countedToward).toBeNull();
        expect(byId.get('pol-lapsed').exclusionReason).toMatch(/lapsed/);
        expect(byId.get('pol-vehicle').countedToward).toBeNull();
        expect(byId.get('pol-vehicle').exclusionReason).toMatch(/vehicle/);
        // Health never nets the life gap; life never nets health.
        expect(result.existingLifeCoverPaise).not.toBe(1100000000 + 25000000);
        expect(result.coverByInsuredLabel).toEqual([
            {
                insuredLabel: 'Self', lifeCoverPaise: 1000000000,
                healthCoverPaise: 25000000,
                lifePolicyIds: ['pol-term'], healthPolicyIds: ['pol-health'],
            },
            {
                insuredLabel: 'Spouse', lifeCoverPaise: 100000000,
                healthCoverPaise: 0, lifePolicyIds: ['pol-life'], healthPolicyIds: [],
            },
        ]);
        // Register records no origin: reported not recorded, never upgraded.
        expect(byId.get('pol-term').origin).toBeNull();
        expect(mapInsurancePoliciesToCoverageGap(policies)[0]).not.toHaveProperty('origin');
    });

    it('blank lines cannot compute and are named; explicit zero is honoured', () => {
        const blank = analyzeCoverageGapForWorkspace({
            inputs: emptyCoverageGapInputs(), insurancePolicies: policies, assetOptions,
        });
        expect(blank.gapPaise).toBeNull();
        expect(blank.totalNeedsPaise).toBeNull();
        expect(blank.lifeMissingInputs.map((missing) => missing.field)).toEqual([
            'incomeReplacementAnnualPaise', 'incomeReplacementYears',
            'outstandingLiabilitiesPaise', 'goalEducationProvisionsPaise',
            'finalExpensesPaise',
        ]);
        // Absent health target: recorded cover shown, comparison cannot compute.
        expect(blank.health.recordedHealthCoverPaise).toBe(25000000);
        expect(blank.health.differencePaise).toBeNull();
        expect(blank.health.missingInputs.map((missing) => missing.code))
            .toContain('health-target-missing');

        const zeros = analyzeCoverageGapForWorkspace({
            inputs: {
                needs: {
                    incomeReplacementAnnualPaise: 0, incomeReplacementYears: 0,
                    outstandingLiabilitiesPaise: 0, goalEducationProvisionsPaise: 0,
                    finalExpensesPaise: 0,
                },
                ownerHealthTargetPaise: 0,
                earmarkedAssetIds: [],
            },
            insurancePolicies: [],
            assetOptions,
        });
        expect(zeros.totalNeedsPaise).toBe(0);
        expect(zeros.gapPaise).toBe(0);
        expect(zeros.health.differencePaise).toBe(0);
    });

    it('unvalued selected asset and stale selection cannot compute, never zero/dropped', () => {
        const unvalued = analyzeCoverageGapForWorkspace({
            inputs: { ...inputs, earmarkedAssetIds: ['asset-plot'] },
            insurancePolicies: policies,
            assetOptions,
        });
        expect(unvalued.gapPaise).toBeNull();
        expect(unvalued.earmarkedAssetsPaise).toBeNull();
        expect(unvalued.lifeMissingInputs.map((missing) => missing.code))
            .toContain('earmarked-asset-value-missing');

        const stale = { ...inputs, earmarkedAssetIds: ['asset-gone'] };
        expect(partitionEarmarkSelections(stale, assetOptions).missingIds).toEqual(['asset-gone']);
        expect(() => analyzeCoverageGapForWorkspace({
            inputs: stale, insurancePolicies: policies, assetOptions,
        })).toThrow(/asset-gone.*not silently dropped/);
        const html = renderCoverageGapWorkspaceHtml({
            inputs: stale, insurancePolicies: policies, assetOptions,
        });
        expect(html).toContain('no longer matches a recorded asset');
        expect(html).toContain('cannot compute');
    });

    it('negative gap is arithmetic surplus with no verdict fields', () => {
        const result = analyzeCoverageGapForWorkspace({
            inputs: {
                needs: {
                    incomeReplacementAnnualPaise: 0, incomeReplacementYears: 0,
                    outstandingLiabilitiesPaise: 0, goalEducationProvisionsPaise: 0,
                    finalExpensesPaise: 0,
                },
                ownerHealthTargetPaise: null,
                earmarkedAssetIds: [],
            },
            insurancePolicies: policies,
            assetOptions,
        });
        expect(result.gapPaise).toBe(-1100000000);
        expect(result).not.toHaveProperty('recommendation');
        expect(result).not.toHaveProperty('verdict');
        expect(result).not.toHaveProperty('rank');
        const html = renderCoverageGapResultHtml(result);
        expect(html).toContain('arithmetic surplus');
        expect(html).not.toMatch(/adequately insured|under-?insured|well covered/i);
    });

    it('is deterministic under policy and asset reordering', () => {
        const forward = analyzeCoverageGapForWorkspace({ inputs, insurancePolicies: policies, assetOptions });
        const reversed = analyzeCoverageGapForWorkspace({
            inputs,
            insurancePolicies: [...policies].reverse(),
            assetOptions: [...assetOptions].reverse(),
        });
        expect(reversed).toEqual(forward);
    });
});

describe('coverage-gap form and rendering', () => {
    it('parses blank as missing and 0 as explicit zero; refuses sub-paise/negative', () => {
        const parsed = parseCoverageGapForm({
            incomeReplacementAnnual: '1200000',
            incomeReplacementYears: '10',
            outstandingLiabilities: '',
            goalEducationProvisions: '0',
            finalExpenses: '200000.50',
            ownerHealthTarget: '',
            earmarkedAssetIds: ['asset-fd'],
        });
        expect(parsed.needs.incomeReplacementAnnualPaise).toBe(120000000);
        expect(parsed.needs.outstandingLiabilitiesPaise).toBeNull();
        expect(parsed.needs.goalEducationProvisionsPaise).toBe(0);
        expect(parsed.needs.finalExpensesPaise).toBe(20000050);
        expect(parsed.ownerHealthTargetPaise).toBeNull();
        expect(() => parseCoverageGapForm({ finalExpenses: '1.001' })).toThrow(/sub-paise/);
        expect(() => parseCoverageGapForm({ finalExpenses: '-5' })).toThrow(/0 or more/);
        expect(() => parseCoverageGapForm({ incomeReplacementYears: '2.5' })).toThrow(/whole number/);
        expect(() => parseCoverageGapForm({ incomeReplacementYears: '101' })).toThrow(/between 0 and 100/);
    });

    it('form starts blank, saved zero shows as 0.00, picker echoes value/basis/as-of', () => {
        const blank = renderCoverageGapFormHtml(emptyCoverageGapInputs(), assetOptions);
        expect(blank).not.toMatch(/value="[0-9]/);
        expect(blank).toContain('Bank FD — ₹7,00,000.00 (verified, as of 2026-12-31)');
        expect(blank).toContain('Plot — value not recorded');
        const saved = renderCoverageGapFormHtml(inputs, assetOptions);
        expect(saved).toContain('value="1200000.00"');
        expect(saved).toContain('value="0.00"');
        expect(saved).toContain('value="asset-fd" checked');
    });

    it('result shows banner, formula, inputs, excluded list; escapes recorded text', () => {
        const html = renderCoverageGapWorkspaceHtml({
            inputs,
            insurancePolicies: [...policies, policy({
                id: 'pol-xss', policyName: '<script>alert(1)</script>', status: 'closed',
            })],
            assetOptions,
        });
        expect(html).toContain('professional validation required');
        expect(html).toContain('gapPaise = totalNeedsPaise - existingLifeCoverPaise - earmarkedAssetsPaise');
        expect(html).toContain('₹12,00,000.00 × 10 years');
        expect(html).toContain('Gap: ₹10,00,000.00');
        expect(html).toContain('Excluded policies');
        expect(html).toContain('Status is lapsed; only active policies count.');
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&lt;script&gt;');
        // Copy audit: no verdict/recommendation vocabulary outside
        // the canonical disclaimer and assumptions, which state the
        // negations ("does not recommend", "not a verdict that cover
        // is adequate") verbatim from the calculator.
        const audited = html
            .replace(/<p role="note"><strong>[\s\S]*?<\/strong><\/p>/, '')
            .replace(/<h4>Assumptions<\/h4>[\s\S]*?<\/ul>/, '');
        expect(audited).not.toMatch(/\brecommend/i);
        expect(audited).not.toMatch(/adequate|sufficient cover|buy (a|more)/i);
    });

    it('blank workspace renders cannot-compute naming lines, not zeros', () => {
        const html = renderCoverageGapWorkspaceHtml({
            inputs: emptyCoverageGapInputs(), insurancePolicies: policies, assetOptions,
        });
        expect(html).toContain('cannot compute — missing Income replacement — annual need');
        expect(html).toContain('cannot compute — missing Owner-set health target');
        expect(html).toContain('Recorded health cover');
        expect(html).toContain('₹2,50,000.00');
    });
});

describe('coverage-gap inputs persistence', () => {
    it('validates strictly: absent preserved, unknown/missing/duplicate refused', () => {
        expect(validateCoverageGapInputs(undefined)).toBeUndefined();
        expect(validateCoverageGapInputs(inputs)).toEqual(inputs);
        expect(validateCoverageGapInputs(emptyCoverageGapInputs())).toEqual(emptyCoverageGapInputs());
        expect(() => validateCoverageGapInputs(null)).toThrow(/coverage-gap inputs/);
        expect(() => validateCoverageGapInputs({ ...inputs, note: 'x' })).toThrow(/note/);
        expect(() => validateCoverageGapInputs({ needs: inputs.needs })).toThrow(/required/);
        expect(() => validateCoverageGapInputs({
            ...inputs, earmarkedAssetIds: ['asset-fd', 'asset-fd'],
        })).toThrow(/duplicate/);
        expect(() => validateCoverageGapInputs({
            ...inputs,
            needs: { ...inputs.needs, finalExpensesPaise: 1.5 },
        })).toThrow(/integer number of paise/);
    });

    it('reads storage: absent is blank, corrupt throws and is left untouched', () => {
        const store = new Map();
        const storage = {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
        };
        expect(readCoverageGapInputs(storage)).toEqual(emptyCoverageGapInputs());
        store.set(COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE, JSON.stringify(inputs));
        expect(readCoverageGapInputs(storage)).toEqual(inputs);
        store.set(COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE, '{broken');
        expect(() => readCoverageGapInputs(storage)).toThrow(/left untouched/);
        expect(store.get(COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE)).toBe('{broken');
    });

    it('rides the schema-v16 backup as an optional collection (preserve-if-absent)', () => {
        const required = [
            'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
            'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
            'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
            'investmentCashTransfers', 'investmentCashStatements',
            'investmentAllocationPolicies', 'investmentConcentrationPolicies',
            'investmentExposureClassifications', 'investmentExposurePolicies',
            'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
            'investmentStatementEvidence', 'familyMembers', 'familyInstitutions',
            'familyAccounts', 'familyManualHoldings', 'familyLiabilities',
            'ledgerImportTemplates', 'ledgerPendingReviewQueue',
            'ledgerReconciliationHistory', 'investmentCorporateActions',
            'accountLinks', 'ledgerCorrectionProposals',
            'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes',
        ];
        const payload = {
            schemaVersion: 16, currency: 'INR',
            exportedAt: '2027-01-02T00:00:00.000Z', records: [],
        };
        for (const key of required) payload[key] = [];

        const absent = validateBackupPayload(payload, 'INR');
        expect(absent.coverageGapInputs).toBeUndefined();
        expect(absent.includesCoverageGapInputs).toBeUndefined();

        const present = validateBackupPayload({ ...payload, coverageGapInputs: inputs }, 'INR');
        expect(present.includesCoverageGapInputs).toBe(true);
        expect(present.coverageGapInputs).toEqual(inputs);
        const summary = summarizeValidatedBackup(present);
        expect(summary.includesCoverageGapInputs).toBe(true);
        expect(summary.coverageGapNeedsLinesEntered).toBe(5);
        expect(summary.coverageGapEarmarkedAssetCount).toBe(1);
        expect(summary.coverageGapHealthTargetSet).toBe(true);

        expect(() => validateBackupPayload({ ...payload, coverageGapInputs: null }, 'INR'))
            .toThrow(/coverage-gap inputs/);
        expect(() => validateBackupPayload(
            { ...payload, coverageGapInputs: { ...inputs, ownerHealthTargetPaise: -1 } }, 'INR',
        )).toThrow(/coverage-gap inputs/);
    });
});
