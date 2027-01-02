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
    parseAddContributionForm,
    parseCreateAccountRecordForm,
    parseCreateBasketForm,
    parseWhatIfForm,
    renderCreateAccountRecordFormHtml,
    renderCreateBasketFormHtml,
    renderAccountCardHtml,
    renderBasketHtml,
    renderSmallcasePpfNpsWorkspaceHtml,
    renderWhatIfFormHtml,
    renderWhatIfResultHtml,
    summarizeTargetWeightInputs,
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

describe('N6 create-basket + manual PPF/NPS entry', () => {
    const recordedHoldings = [
        {
            id: 'holding-a',
            description: 'Synthetic A holding',
            assetClass: 'equity',
            valueMinorUnits: 70000,
            asOf: '2027-01-01',
            valuationBasis: 'manual-estimate',
            valuationSource: 'synthetic',
        },
        {
            id: 'holding-ppf',
            description: 'Synthetic PPF holding',
            assetClass: 'ppf',
            valueMinorUnits: 110000,
            asOf: '2027-01-01',
            valuationBasis: 'manual-estimate',
            valuationSource: 'synthetic statement',
        },
    ];

    it('create form starts blank/unselected and states incomplete + exclusion', () => {
        const html = renderCreateBasketFormHtml(recordedHoldings);
        expect(html).toContain('Create basket');
        expect(html).toContain('incomplete-targets');
        expect(html).toContain('excluded from wealth totals');
        expect(html).toContain('counted once');
        for (const input of [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0])) {
            expect(input).toContain('value=""');
        }
        for (const option of [...html.matchAll(/<option[^>]*selected[^>]*>/g)].map((m) => m[0])) {
            expect(option).toContain('value=""');
        }
        const accountHtml = renderCreateAccountRecordFormHtml(recordedHoldings);
        expect(accountHtml).toContain('as-of not recorded');
        expect(accountHtml).toContain('never auto-adjust');
    });

    it('creates a complete basket from recorded + manual; no double-count', () => {
        const created = parseCreateBasketForm(
            {
                basketName: 'Created basket',
                constituents: [
                    {
                        sourceKind: 'recorded-holding',
                        holdingId: 'holding-a',
                        // Caller-typed laundering attempts are ignored.
                        label: 'Forged',
                        value: '999999',
                        valuationBasis: 'verified',
                        targetWeightBasisPoints: '6000',
                    },
                    {
                        sourceKind: 'manual',
                        label: 'Synthetic B',
                        value: '300',
                        valueAsOf: '2027-01-01',
                        valuationBasis: 'manual-estimate',
                        targetWeightBasisPoints: '4000',
                    },
                ],
            },
            recordedHoldings,
            'basket-created',
        );
        expect(created.constituents[0]).toMatchObject({
            label: 'Synthetic A holding',
            currentValuePaise: 70000,
            valuationBasis: 'manual-estimate',
        });
        const analysis = analyzeSmallcaseBasket(created);
        expect(analysis.targetStatus).toBe('complete');
        expect(analysis.additionalWealthTotalsPaise).toBe(0);
        expect(analysis.recordedHoldingsValuePaise).toBe(70000);
        expect(analysis.manualExcludedValuePaise).toBe(30000);
        expect(analysis.constituents.map((c) => c.driftBasisPoints)).toEqual([1000, -1000]);
        // Wealth with and without the basket is identical: the
        // basket contributes exactly its additionalWealthTotalsPaise.
        const wealthWithoutBasket = 70000;
        expect(wealthWithoutBasket + analysis.additionalWealthTotalsPaise).toBe(70000);
        // Reordering constituents cannot change drift per constituent.
        const reordered = analyzeSmallcaseBasket({
            ...created,
            constituents: [...created.constituents].reverse(),
        });
        expect(
            Object.fromEntries(reordered.constituents.map((c) => [c.id, c.driftBasisPoints])),
        ).toEqual(Object.fromEntries(analysis.constituents.map((c) => [c.id, c.driftBasisPoints])));
    });

    it('incomplete targets save explicitly; drift cannot compute, never normalised', () => {
        const created = parseCreateBasketForm(
            {
                basketName: 'Incomplete basket',
                constituents: [
                    {
                        sourceKind: 'manual',
                        label: 'Only',
                        value: '100',
                        valueAsOf: '2027-01-01',
                        valuationBasis: 'manual-estimate',
                        targetWeightBasisPoints: '6000',
                    },
                ],
            },
            recordedHoldings,
            'basket-incomplete',
        );
        const analysis = analyzeSmallcaseBasket(created);
        expect(analysis.targetStatus).toBe('incomplete-targets');
        expect(analysis.targetTotalBasisPoints).toBe(6000);
        expect(analysis.constituents[0].currentWeightBasisPoints).toBe(10000);
        expect(analysis.constituents[0].driftBasisPoints).toBeNull();
        expect(analysis.unavailableReason).toContain('never normalised');
    });

    it('blank target/value are missing not zero; explicit zero honoured', () => {
        const base = {
            sourceKind: 'manual',
            label: 'M',
            value: '',
            valueAsOf: '',
            valuationBasis: 'manual-estimate',
            targetWeightBasisPoints: '0',
        };
        const created = parseCreateBasketForm(
            { basketName: 'Missing value', constituents: [base] },
            recordedHoldings,
            'basket-missing',
        );
        expect(created.constituents[0].targetWeightBasisPoints).toBe(0);
        expect(created.constituents[0].currentValuePaise).toBeNull();
        const analysis = analyzeSmallcaseBasket(created);
        expect(analysis.totalCurrentValuePaise).toBeNull();
        expect(analysis.constituents[0].driftBasisPoints).toBeNull();
        expect(analysis.unavailableReason).toContain('"M"');
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Blank target',
                    constituents: [{ ...base, targetWeightBasisPoints: '' }],
                },
                recordedHoldings,
                'basket-blank',
            ),
        ).toThrow(/missing constituent 1 target weight/);
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Undated',
                    constituents: [{ ...base, value: '10', targetWeightBasisPoints: '10000' }],
                },
                recordedHoldings,
                'basket-undated',
            ),
        ).toThrow(/no as-of date/);
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Duplicate holding',
                    constituents: [
                        {
                            sourceKind: 'recorded-holding',
                            holdingId: 'holding-a',
                            targetWeightBasisPoints: '5000',
                        },
                        {
                            sourceKind: 'recorded-holding',
                            holdingId: 'holding-a',
                            targetWeightBasisPoints: '5000',
                        },
                    ],
                },
                recordedHoldings,
                'basket-dupe',
            ),
        ).toThrow(/counted once/);
    });

    it('manual PPF record + contribution: as-of absent, balance never auto-adjusted', () => {
        const createdRecord = parseCreateAccountRecordForm(
            {
                schemeLabel: 'ppf',
                linkedHoldingId: 'holding-ppf',
                statementAsOf: '',
                firstContributionDate: '2026-04-05',
                firstContributionAmount: '1000',
                firstContributionSourceNote: 'synthetic statement',
            },
            recordedHoldings,
            'ppf-created',
            'contribution-1',
        );
        expect(createdRecord.statementAsOf).toBeNull();
        expect(createdRecord.contributions[0].amountPaise).toBe(100000);
        const card = summarizePpfNpsAccount(
            createdRecord,
            {
                id: 'holding-ppf',
                assetClass: 'ppf',
                valueMinorUnits: 110000,
                valuationBasis: 'manual-estimate',
                valuationSource: 'synthetic statement',
            },
            '2027-01-01',
        );
        expect(card.statementAsOfLabel).toBe('as-of not recorded');
        expect(card.balancePaise).toBe(110000);
        const added = parseAddContributionForm(
            {
                accountRecordId: 'ppf-created',
                addedContributionDate: '2026-05-05',
                addedContributionAmount: '0',
                addedContributionSourceNote: 'explicit zero (synthetic)',
            },
            'contribution-2',
        );
        expect(added.contribution.amountPaise).toBe(0);
        // Round-trip created records through the collection validator.
        const roundTripped = validateSmallcasePpfNpsRecords({
            schemaVersion: 1,
            baskets: [],
            accountRecords: [
                {
                    ...createdRecord,
                    contributions: [...createdRecord.contributions, added.contribution],
                },
            ],
            savedWhatIfRuns: [],
        });
        expect(roundTripped.accountRecords[0].contributions).toHaveLength(2);
        expect(() =>
            parseCreateAccountRecordForm(
                { schemeLabel: 'nps', linkedHoldingId: 'holding-ppf', statementAsOf: '' },
                recordedHoldings,
                'bad',
                'bad-c',
            ),
        ).toThrow(/does not match scheme/);
        expect(() =>
            parseCreateAccountRecordForm(
                {
                    schemeLabel: 'ppf',
                    linkedHoldingId: 'holding-ppf',
                    statementAsOf: '',
                    firstContributionDate: '2026-04-05',
                    firstContributionAmount: '',
                    firstContributionSourceNote: '',
                },
                recordedHoldings,
                'bad2',
                'bad2-c',
            ),
        ).toThrow(/together/);
    });

    it('co-rendered forms share no input name (journey strict-locator guard)', () => {
        const html = renderSmallcasePpfNpsWorkspaceHtml({
            accountRecords: [{ id: 'r1', schemeLabel: 'ppf', linkedHoldingId: 'holding-ppf' }],
            recordedHoldings,
        });
        const names = [...html.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]);
        expect(names.length).toBeGreaterThan(0);
        expect(new Set(names).size).toBe(names.length);
    });

    it('duplicate account for same linked holding refused by name; form disables it', () => {
        const existing = [
            {
                id: 'ppf-existing',
                schemeLabel: 'ppf',
                linkedHoldingId: 'holding-ppf',
                statementAsOf: null,
                contributions: [],
            },
        ];
        expect(() =>
            parseCreateAccountRecordForm(
                { schemeLabel: 'ppf', linkedHoldingId: 'holding-ppf', statementAsOf: '' },
                recordedHoldings,
                'ppf-dupe',
                'contribution-dupe',
                existing,
            ),
        ).toThrow(/already recorded as PPF account record 'ppf-existing'.*duplicate/);
        const html = renderCreateAccountRecordFormHtml(recordedHoldings, existing);
        expect(html).toContain('disabled');
        expect(html).toContain('already recorded as PPF account record ppf-existing');
        expect(html).toContain('one account record per linked holding');
        // Workspace render wires accountRecords into the form too.
        const workspaceHtml = renderSmallcasePpfNpsWorkspaceHtml({
            accountRecords: existing,
            recordedHoldings,
        });
        expect(workspaceHtml).toContain('already recorded as PPF account record ppf-existing');
    });

    it('null/missing asset class fails closed — scheme never inferred from link', () => {
        const classless = [
            {
                id: 'holding-classless',
                description: 'Classless holding',
                valueMinorUnits: 50000,
                asOf: '2027-01-01',
                valuationBasis: 'manual-estimate',
                valuationSource: 'synthetic',
            },
        ];
        expect(() =>
            parseCreateAccountRecordForm(
                { schemeLabel: 'ppf', linkedHoldingId: 'holding-classless', statementAsOf: '' },
                classless,
                'ppf-classless',
                'contribution-classless',
            ),
        ).toThrow(/no recorded asset class.*fail closed/);
        const nullClass = [{ ...classless[0], assetClass: null }];
        expect(() =>
            parseCreateAccountRecordForm(
                { schemeLabel: 'nps', linkedHoldingId: 'holding-classless', statementAsOf: '' },
                nullClass,
                'nps-classless',
                'contribution-classless-2',
            ),
        ).toThrow(/no recorded asset class/);
    });

    it('invalid target text counts invalid, never complete; missing named', () => {
        expect(summarizeTargetWeightInputs(['10000'])).toEqual({
            sum: 10000,
            missing: 0,
            invalid: 0,
            status: 'complete',
        });
        expect(summarizeTargetWeightInputs(['10000', 'abc'])).toEqual({
            sum: 10000,
            missing: 0,
            invalid: 1,
            status: 'incomplete-targets',
        });
        expect(summarizeTargetWeightInputs(['6000.5', '4000'])).toMatchObject({
            invalid: 1,
            status: 'incomplete-targets',
        });
        expect(summarizeTargetWeightInputs(['-1', '10001'])).toMatchObject({
            invalid: 1,
            status: 'incomplete-targets',
        });
        expect(summarizeTargetWeightInputs(['', '10000'])).toEqual({
            sum: 10000,
            missing: 1,
            invalid: 0,
            status: 'incomplete-targets',
        });
        expect(summarizeTargetWeightInputs(['0', '10000']).status).toBe('complete');
    });

    it('missing as-of/basis errors name the constituent', () => {
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Undated manual',
                    constituents: [
                        {
                            sourceKind: 'manual',
                            label: 'Named Manual',
                            value: '10',
                            valueAsOf: '',
                            valuationBasis: 'manual-estimate',
                            targetWeightBasisPoints: '10000',
                        },
                    ],
                },
                recordedHoldings,
                'basket-named-undated',
            ),
        ).toThrow(/constituent 1 "Named Manual" carries a manual value with no as-of/);
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Basisless manual',
                    constituents: [
                        {
                            sourceKind: 'manual',
                            label: 'Named Manual',
                            value: '10',
                            valueAsOf: '2027-01-01',
                            valuationBasis: '',
                            targetWeightBasisPoints: '10000',
                        },
                    ],
                },
                recordedHoldings,
                'basket-named-basisless',
            ),
        ).toThrow(/missing constituent 1 "Named Manual" manual valuation basis/);
        const undatedHolding = [
            {
                id: 'holding-undated',
                description: 'Undated Holding',
                assetClass: 'equity',
                valueMinorUnits: 10000,
                valuationBasis: 'manual-estimate',
            },
        ];
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Undated recorded',
                    constituents: [
                        {
                            sourceKind: 'recorded-holding',
                            holdingId: 'holding-undated',
                            targetWeightBasisPoints: '10000',
                        },
                    ],
                },
                undatedHolding,
                'basket-undated-recorded',
            ),
        ).toThrow(/constituent 1 "Undated Holding" \(holding 'holding-undated'\).*no as-of/);
        const basislessHolding = [
            {
                id: 'holding-basisless',
                description: 'Basisless Holding',
                assetClass: 'equity',
                valueMinorUnits: 10000,
                asOf: '2027-01-01',
            },
        ];
        expect(() =>
            parseCreateBasketForm(
                {
                    basketName: 'Basisless recorded',
                    constituents: [
                        {
                            sourceKind: 'recorded-holding',
                            holdingId: 'holding-basisless',
                            targetWeightBasisPoints: '10000',
                        },
                    ],
                },
                basislessHolding,
                'basket-basisless-recorded',
            ),
        ).toThrow(/constituent 1 "Basisless Holding".*no recorded valuation basis/);
    });

    it('no statutory fields in create/entry surfaces', () => {
        const html =
            renderCreateBasketFormHtml(recordedHoldings) +
            renderCreateAccountRecordFormHtml(recordedHoldings);
        for (const forbidden of [
            'contributionLimit',
            'maturityDate',
            'annuity',
            'tier1',
            'taxRate',
        ]) {
            expect(html).not.toContain(forbidden);
        }
    });
});
