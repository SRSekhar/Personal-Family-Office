import { describe, expect, it } from 'vitest';

import {
    analyzeSmallcaseBasket as analyzeBasketPackage,
    summarizePpfNpsAccount as summarizeAccountPackage,
} from '@pfo/models';
import { projectOwnerAssumptionWhatIf as projectPackage } from '@pfo/calculators';

import {
    OWNER_ASSUMPTION_LABEL,
    analyzeSmallcaseBasket,
    projectOwnerAssumptionWhatIf,
    summarizePpfNpsAccount,
    validateSmallcasePpfNpsRecords,
} from './smallcase-ppf-nps.js';
import {
    parseWhatIfForm,
    renderAccountCardHtml,
    renderBasketHtml,
    renderSmallcasePpfNpsWorkspaceHtml,
    renderWhatIfFormHtml,
    renderWhatIfResultHtml,
} from './smallcase-ppf-nps-workspace.js';
import { summarizeValidatedBackup, validateBackupPayload } from './backup.js';

const basket = {
    id: 'basket-1',
    name: 'Synthetic basket',
    constituents: [
        {
            id: 'c-a',
            label: 'Synthetic A',
            targetWeightBasisPoints: 6000,
            sourceKind: 'recorded-holding',
            holdingId: 'holding-a',
            currentValuePaise: 70000,
            valueAsOf: '2027-01-01',
            valuationBasis: 'verified',
        },
        {
            id: 'c-b',
            label: 'Synthetic B',
            targetWeightBasisPoints: 4000,
            sourceKind: 'manual',
            currentValuePaise: 30000,
            valueAsOf: '2027-01-01',
            valuationBasis: 'manual-estimate',
        },
    ],
};
const record = {
    id: 'nps-1',
    schemeLabel: 'nps',
    linkedHoldingId: 'holding-nps',
    statementAsOf: null,
    contributions: [
        { id: 'k1', date: '2026-04-05', amountPaise: 100000, sourceNote: 'synthetic statement' },
    ],
};
const holding = {
    id: 'holding-nps',
    assetClass: 'nps',
    valueMinorUnits: 110000,
    valuationBasis: 'manual-estimate',
    valuationSource: 'owner estimate (synthetic)',
};
const whatIfInput = {
    openingBalancePaise: 100000,
    openingBalanceBasis: 'owner-entered',
    openingBalanceAsOf: '2027-01-01',
    contributionAmountPaise: 10000,
    contributionFrequency: 'monthly',
    contributionTiming: 'period-start',
    startDate: '2027-01-31',
    horizonMonths: 6,
    assumedAnnualRateBasisPoints: 1200,
    creditingConvention: 'quarterly',
};
const collection = {
    schemaVersion: 1,
    baskets: [basket],
    accountRecords: [record],
    savedWhatIfRuns: [
        {
            id: 'run-1',
            label: 'Synthetic run',
            schemeLabel: 'nps',
            savedAt: '2027-01-01T00:00:00.000Z',
            input: whatIfInput,
            result: (() => {
                const r = projectOwnerAssumptionWhatIf(whatIfInput);
                return {
                    finalValuePaise: r.finalValuePaise,
                    totalContributionsPaise: r.totalContributionsPaise,
                    totalInterestCreditedPaise: r.totalInterestCreditedPaise,
                    endDate: r.endDate,
                    assumptionLabel: r.assumptionLabel,
                };
            })(),
        },
    ],
};

describe('smallcase/PPF/NPS dashboard mirror (WP30-07)', () => {
    it('mirror equals the canonical packages on the same input', () => {
        expect(analyzeSmallcaseBasket(basket)).toEqual(analyzeBasketPackage(basket));
        expect(summarizePpfNpsAccount(record, holding, '2027-01-01')).toEqual(
            summarizeAccountPackage(record, holding, '2027-01-01'),
        );
        expect(projectOwnerAssumptionWhatIf(whatIfInput)).toEqual(projectPackage(whatIfInput));
    });

    it('renders drift, exclusion, as-of-not-recorded, and unupgraded basis', () => {
        const basketHtml = renderBasketHtml(basket);
        expect(basketHtml).toContain('+1000 bp');
        expect(basketHtml).toContain('excluded from wealth totals');
        expect(basketHtml).toContain('adds ₹0.00 to wealth totals');
        const cardHtml = renderAccountCardHtml(record, holding, '2027-01-01');
        expect(cardHtml).toContain('as-of not recorded');
        expect(cardHtml).toContain('manual-estimate');
        expect(cardHtml).not.toContain('verified —');
        expect(cardHtml).toContain('Arithmetic only');
    });

    it('what-if form has no prefill and no preselected option', () => {
        const html = renderWhatIfFormHtml();
        expect(html).toContain(OWNER_ASSUMPTION_LABEL);
        const inputs = [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]);
        expect(inputs.length).toBeGreaterThan(0);
        for (const input of inputs) expect(input).toContain('value=""');
        const selected = [...html.matchAll(/<option[^>]*selected[^>]*>/g)].map((m) => m[0]);
        expect(selected.length).toBeGreaterThan(0);
        for (const option of selected) expect(option).toContain('value=""');
        expect(html).not.toMatch(/7\.1|8\.25|150000|1,50,000/);
    });

    it('blank form fields refuse by name; entered zero is honoured; sub-paise refused', () => {
        expect(() => parseWhatIfForm({})).toThrow('missing openingBalance');
        expect(() => parseWhatIfForm({})).toThrow('assumedAnnualRatePercent');
        const parsed = parseWhatIfForm({
            openingBalance: '1000',
            openingBalanceBasis: 'owner-entered',
            openingBalanceAsOf: '2027-01-01',
            contributionAmount: '0',
            contributionFrequency: 'monthly',
            contributionTiming: 'period-start',
            startDate: '2027-01-01',
            horizonMonths: '12',
            assumedAnnualRatePercent: '0',
            creditingConvention: 'annual',
        });
        expect(parsed.contributionAmountPaise).toBe(0);
        expect(parsed.assumedAnnualRateBasisPoints).toBe(0);
        expect(projectOwnerAssumptionWhatIf(parsed).finalValuePaise).toBe(100000);
        expect(() =>
            parseWhatIfForm({
                openingBalance: '1000.001',
                openingBalanceBasis: 'owner-entered',
                openingBalanceAsOf: '2027-01-01',
                contributionAmount: '0',
                contributionFrequency: 'monthly',
                contributionTiming: 'period-start',
                startDate: '2027-01-01',
                horizonMonths: '12',
                assumedAnnualRatePercent: '0',
                creditingConvention: 'annual',
            }),
        ).toThrow(/sub-paise|exact to paise/);
    });

    it('result shows full assumptions beside figures with the label', () => {
        const html = renderWhatIfResultHtml(projectOwnerAssumptionWhatIf(whatIfInput));
        expect(html).toContain(OWNER_ASSUMPTION_LABEL);
        expect(html).toContain('12.00% (1200 bp)');
        expect(html).toContain('Advisory only');
        for (const forbidden of ['maturity', 'annuity', 'withdrawal limit']) {
            expect(html.toLowerCase()).not.toContain(forbidden);
        }
    });

    it('workspace render includes baskets, cards, form, and saved runs', () => {
        const html = renderSmallcasePpfNpsWorkspaceHtml({
            baskets: [basket],
            accountCards: [{ record, holding, today: '2027-01-01' }],
            savedWhatIfRuns: collection.savedWhatIfRuns,
        });
        expect(html).toContain('Synthetic basket');
        expect(html).toContain('NPS account');
        expect(html).toContain('Synthetic run');
        expect(html).toContain(OWNER_ASSUMPTION_LABEL);
    });

    it('escapes owner-entered labels in rendered HTML (sink review)', () => {
        const hostile = {
            ...basket,
            name: '<script>alert(1)</script>',
            constituents: basket.constituents.map((c) => ({
                ...c,
                label: '<img src=x onerror=alert(1)>',
            })),
        };
        const html = renderBasketHtml(hostile);
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;script&gt;');
    });

    it('collection validation recomputes saved runs and refuses tampering', () => {
        expect(validateSmallcasePpfNpsRecords(collection)).toEqual(collection);
        const tampered = structuredClone(collection);
        tampered.savedWhatIfRuns[0].result.finalValuePaise += 1;
        expect(() => validateSmallcasePpfNpsRecords(tampered)).toThrow('recomputation');
        expect(() => validateSmallcasePpfNpsRecords({ ...collection, extra: 1 })).toThrow(
            'unknown field',
        );
    });

    it('round-trips through the optional v16 backup collection; absence preserved', () => {
        const required = [
            'records',
            'goals',
            'cashFlowEntries',
            'budgets',
            'historicalSnapshots',
            'investmentAccounts',
            'investmentInstruments',
            'investmentTransactions',
            'investmentValuations',
            'investmentCashAccounts',
            'investmentCashMovements',
            'investmentCashTransfers',
            'investmentCashStatements',
            'investmentAllocationPolicies',
            'investmentConcentrationPolicies',
            'investmentExposureClassifications',
            'investmentExposurePolicies',
            'investmentDrawdownSnapshots',
            'investmentDrawdownCalendars',
            'investmentStatementEvidence',
            'familyMembers',
            'familyInstitutions',
            'familyAccounts',
            'familyManualHoldings',
            'familyLiabilities',
            'ledgerImportTemplates',
            'ledgerPendingReviewQueue',
            'ledgerReconciliationHistory',
            'investmentCorporateActions',
            'accountLinks',
            'ledgerCorrectionProposals',
            'ledgerReconciliationFindings',
            'investmentLedgerImportOutcomes',
        ];
        const payload = {
            schemaVersion: 16,
            currency: 'INR',
            exportedAt: '2027-01-01T00:00:00.000Z',
        };
        for (const key of required) payload[key] = [];
        const absent = validateBackupPayload(payload, 'INR');
        expect(absent.smallcasePpfNpsRecords).toBeUndefined();
        expect(absent.includesSmallcasePpfNpsRecords).toBeUndefined();
        const present = validateBackupPayload(
            { ...payload, smallcasePpfNpsRecords: collection },
            'INR',
        );
        expect(present.includesSmallcasePpfNpsRecords).toBe(true);
        expect(present.smallcasePpfNpsRecords).toEqual(collection);
        const summary = summarizeValidatedBackup(present);
        expect(summary.smallcaseBasketCount).toBe(1);
        expect(summary.ppfNpsAccountRecordCount).toBe(1);
        expect(summary.savedWhatIfRunCount).toBe(1);
        expect(() =>
            validateBackupPayload({ ...payload, smallcasePpfNpsRecords: null }, 'INR'),
        ).toThrow(/smallcase\/PPF\/NPS/);
    });
});
