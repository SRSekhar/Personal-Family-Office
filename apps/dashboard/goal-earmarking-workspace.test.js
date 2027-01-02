import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    GOAL_EARMARKING_ASSUMPTIONS,
    PLANNING_GOAL_PRIORITIES,
    analyzeGoalEarmarking,
} from '@pfo/calculators';
import {
    GOAL_EARMARKING_COPY,
    GOAL_EARMARKING_ENDPOINT,
    GOAL_EARMARKING_PRIORITIES,
    MAX_EARMARKING_ASSETS,
    MAX_EARMARKING_ASSET_EARMARKS,
    MAX_EARMARKING_CONTRIBUTIONS,
    MAX_EARMARKING_GOALS,
    GOAL_EARMARKING_WORKSPACE_CSS,
    buildGoalEarmarkingRequest,
    formatEarmarkingPaise,
    goalEarmarkingAnalysisView,
    runGoalEarmarking,
} from './goal-earmarking-workspace.js';

// WP30-11 W2b: the goal earmarking workspace is a stateless form +
// renderer over the proposed analyze route wrapping the canonical
// analyzer. These tests pin the wiring-spec contracts: missing is
// distinct from explicit zero (asset value, cash flow, contribution
// plan), over-100% claims refuse by default with report mode only
// on explicit choice, sub-paise is refused, valuation provenance
// travels with each figure, pace/projected labels cannot be misread
// as additional/return figures, conflicts cross-reference onto
// goal cards, and numbers shown equal a direct package call on the
// echoed input.

function form(overrides = {}) {
    return {
        asOfDate: '2027-01-01',
        onOverAllocation: '',
        monthlyCashflow: '500',
        contributionPlan: 'known',
        goals: [
            {
                id: 'education',
                name: 'Education',
                priority: 'high',
                targetAmount: '12000',
                targetDate: '2028-01-01',
            },
            {
                id: 'travel',
                name: 'Travel',
                priority: 'low',
                targetAmount: '3000',
                targetDate: '2027-07-01',
            },
        ],
        assets: [
            {
                id: 'mutual-fund',
                label: 'Mutual fund',
                value: '10000',
                valuationBasis: 'Statement value',
                valuationAsOf: '2026-12-31',
            },
            {
                id: 'cash',
                label: '',
                value: '2000',
                valuationBasis: 'Bank balance',
                valuationAsOf: '2027-01-01',
            },
        ],
        assetEarmarks: [
            {
                assetId: 'mutual-fund',
                goalId: 'education',
                claimKind: 'basis-points',
                basisPoints: '6000',
                amount: '',
            },
            {
                assetId: 'mutual-fund',
                goalId: 'travel',
                claimKind: 'basis-points',
                basisPoints: '1000',
                amount: '',
            },
            {
                assetId: 'cash',
                goalId: 'travel',
                claimKind: 'fixed-amount',
                basisPoints: '',
                amount: '500',
            },
        ],
        contributions: [
            { goalId: 'education', monthlyAmount: '400', startDate: '', endDate: '' },
            { goalId: 'travel', monthlyAmount: '250', startDate: '', endDate: '' },
        ],
        ...overrides,
    };
}

function builtBody(overrides) {
    const built = buildGoalEarmarkingRequest(form(overrides));
    expect(built.ok).toBe(true);
    return built.body;
}

/** Run the canonical analyzer on a built body, as the route would. */
function analyzeBody(body) {
    const { asOfDate, assets, ...rest } = body;
    const analysis = analyzeGoalEarmarking({
        ...rest,
        asOfDate: new Date(`${asOfDate}T00:00:00Z`),
        assets: assets.map((asset) => {
            const { id, label, valuePaise } = asset;
            return label === undefined ? { id, valuePaise } : { id, label, valuePaise };
        }),
    });
    // The route echoes valuation provenance back onto each asset.
    const provenanceById = new Map(
        assets.map((asset) => [asset.id, asset.valuationProvenance ?? null]),
    );
    return {
        advisoryOnly: true,
        onOverAllocation: body.onOverAllocation ?? 'refuse',
        analysis: {
            ...analysis,
            assets: analysis.assets.map((asset) => ({
                ...asset,
                valuationProvenance: provenanceById.get(asset.assetId) ?? null,
            })),
        },
    };
}

describe('priority parity with @pfo/calculators', () => {
    it('offers exactly the canonical planning priorities', () => {
        expect([...GOAL_EARMARKING_PRIORITIES]).toEqual([...PLANNING_GOAL_PRIORITIES]);
    });

    it('caps every caller-supplied array before API exposure', () => {
        expect(MAX_EARMARKING_GOALS).toBeGreaterThan(0);
        expect(MAX_EARMARKING_ASSETS).toBeGreaterThan(0);
        expect(MAX_EARMARKING_ASSET_EARMARKS).toBeGreaterThan(0);
        expect(MAX_EARMARKING_CONTRIBUTIONS).toBeGreaterThan(0);
        const goals = Array.from({ length: MAX_EARMARKING_GOALS + 1 }, (_, index) => ({
            id: `goal-${String(index)}`,
            name: `Goal ${String(index)}`,
            priority: 'low',
            targetAmount: '100',
            targetDate: '2028-01-01',
        }));
        const built = buildGoalEarmarkingRequest(
            form({ goals, assetEarmarks: [], contributions: [] }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/At most 50 goals/);
    });
});

describe('buildGoalEarmarkingRequest', () => {
    it('builds the exact analyze body in integer paise, refuse mode omitted by default', () => {
        expect(builtBody()).toEqual({
            asOfDate: '2027-01-01',
            goals: [
                {
                    id: 'education',
                    name: 'Education',
                    priority: 'high',
                    targetAmountPaise: 1_200_000,
                    targetDate: '2028-01-01',
                },
                {
                    id: 'travel',
                    name: 'Travel',
                    priority: 'low',
                    targetAmountPaise: 300_000,
                    targetDate: '2027-07-01',
                },
            ],
            assets: [
                {
                    id: 'mutual-fund',
                    label: 'Mutual fund',
                    valuePaise: 1_000_000,
                    valuationProvenance: { basis: 'Statement value', asOfDate: '2026-12-31' },
                },
                {
                    id: 'cash',
                    valuePaise: 200_000,
                    valuationProvenance: { basis: 'Bank balance', asOfDate: '2027-01-01' },
                },
            ],
            assetEarmarks: [
                { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 6000 },
                { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 1000 },
                { assetId: 'cash', goalId: 'travel', amountPaise: 50_000 },
            ],
            contributionEarmarks: [
                { goalId: 'education', monthlyAmountPaise: 40_000 },
                { goalId: 'travel', monthlyAmountPaise: 25_000 },
            ],
            monthlyCashflowPaise: 50_000,
        });
    });

    it('sends report mode only when explicitly chosen', () => {
        expect(builtBody({ onOverAllocation: 'report' }).onOverAllocation).toBe('report');
        expect(builtBody({ onOverAllocation: 'refuse' }).onOverAllocation).toBe('refuse');
        expect(builtBody()).not.toHaveProperty('onOverAllocation');
        const built = buildGoalEarmarkingRequest(form({ onOverAllocation: 'cap-silently' }));
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/must be "refuse" or "report"/);
    });

    it('keeps missing distinct from explicit zero for value, cash flow and plan', () => {
        const unvalued = builtBody({
            assets: [
                { id: 'mutual-fund', label: '', value: '', valuationBasis: '', valuationAsOf: '' },
            ],
            assetEarmarks: [
                {
                    assetId: 'mutual-fund',
                    goalId: 'education',
                    claimKind: 'basis-points',
                    basisPoints: '6000',
                    amount: '',
                },
            ],
            monthlyCashflow: '',
            contributionPlan: 'unknown',
            contributions: [],
        });
        expect(unvalued.assets[0].valuePaise).toBeNull();
        expect(unvalued.assets[0]).not.toHaveProperty('valuationProvenance');
        expect(unvalued.monthlyCashflowPaise).toBeNull();
        expect(unvalued).not.toHaveProperty('contributionEarmarks');

        const explicitZero = builtBody({
            assets: [
                {
                    id: 'mutual-fund',
                    label: '',
                    value: '0',
                    valuationBasis: 'Statement value',
                    valuationAsOf: '2026-12-31',
                },
            ],
            assetEarmarks: [],
            monthlyCashflow: '0',
            contributionPlan: 'known',
            contributions: [],
        });
        expect(explicitZero.assets[0].valuePaise).toBe(0);
        expect(explicitZero.monthlyCashflowPaise).toBe(0);
        expect(explicitZero.contributionEarmarks).toEqual([]);
    });

    it('refuses an unstated contribution-plan choice instead of assuming zero', () => {
        const built = buildGoalEarmarkingRequest(form({ contributionPlan: '' }));
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/unknown is never treated as zero/);
    });

    it('never silently drops stated rows or the unused claim kind', () => {
        const unknownWithRows = buildGoalEarmarkingRequest(form({ contributionPlan: 'unknown' }));
        expect(unknownWithRows.ok).toBe(false);
        expect(unknownWithRows.errors.join(' ')).toMatch(/never silently dropped/);

        const bothClaims = buildGoalEarmarkingRequest(
            form({
                assetEarmarks: [
                    {
                        assetId: 'cash',
                        goalId: 'travel',
                        claimKind: 'basis-points',
                        basisPoints: '1000',
                        amount: '500',
                    },
                ],
            }),
        );
        expect(bothClaims.ok).toBe(false);
        expect(bothClaims.errors.join(' ')).toMatch(/exactly one claim kind counts/);
    });

    it('refuses sub-paise money instead of rounding it', () => {
        const built = buildGoalEarmarkingRequest(
            form({
                goals: [
                    {
                        id: 'education',
                        name: 'Education',
                        priority: 'high',
                        targetAmount: '100.001',
                        targetDate: '2028-01-01',
                    },
                ],
                assetEarmarks: [],
                contributions: [],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/sub-paise amounts are refused, not rounded/);
    });

    it('requires valuation provenance beside a value and refuses it without one', () => {
        const noBasis = buildGoalEarmarkingRequest(
            form({
                assets: [
                    { id: 'cash', label: '', value: '2000', valuationBasis: '', valuationAsOf: '' },
                ],
                assetEarmarks: [],
            }),
        );
        expect(noBasis.ok).toBe(false);
        expect(noBasis.errors.join(' ')).toMatch(/valuation basis is required/);

        const orphanProvenance = buildGoalEarmarkingRequest(
            form({
                assets: [
                    {
                        id: 'cash',
                        label: '',
                        value: '',
                        valuationBasis: 'Bank balance',
                        valuationAsOf: '2027-01-01',
                    },
                ],
                assetEarmarks: [],
            }),
        );
        expect(orphanProvenance.ok).toBe(false);
        expect(orphanProvenance.errors.join(' ')).toMatch(/value is blank \(unknown\)/);
    });

    it('names duplicate ids, duplicate pairs, unknown references and bad claims', () => {
        const built = buildGoalEarmarkingRequest(
            form({
                goals: [
                    {
                        id: ' education ',
                        name: 'Education',
                        priority: 'high',
                        targetAmount: '12000',
                        targetDate: '2028-01-01',
                    },
                    {
                        id: 'education',
                        name: 'Again',
                        priority: 'urgent',
                        targetAmount: '1',
                        targetDate: '2027-02-30',
                    },
                ],
                assetEarmarks: [
                    {
                        assetId: 'mutual-fund',
                        goalId: 'education',
                        claimKind: 'basis-points',
                        basisPoints: '10001',
                        amount: '',
                    },
                    {
                        assetId: 'mutual-fund',
                        goalId: 'education',
                        claimKind: 'fixed-amount',
                        basisPoints: '',
                        amount: '10',
                    },
                    {
                        assetId: 'nope',
                        goalId: 'ghost',
                        claimKind: 'both',
                        basisPoints: '1',
                        amount: '1',
                    },
                ],
                contributions: [
                    {
                        goalId: 'ghost',
                        monthlyAmount: '0',
                        startDate: '2027-06-01',
                        endDate: '2027-01-01',
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        const errors = built.errors.join(' ');
        expect(errors).toMatch(/goal id "education" is duplicated/);
        expect(errors).toMatch(/priority must be "high", "medium", or "low"/);
        expect(errors).toMatch(/target date must be a valid calendar date/);
        expect(errors).toMatch(/basis points must be a whole number from 1 through 10000/);
        expect(errors).toMatch(/combine them into one explicit allocation/);
        expect(errors).toMatch(/references unknown asset "nope"/);
        expect(errors).toMatch(/choose exactly one claim kind/);
        expect(errors).toMatch(/monthly amount must be greater than zero/);
        expect(errors).toMatch(/end date must not be before its start date/);
    });

    it('trims ids and names, and refuses a blank as-of date', () => {
        const body = builtBody({
            goals: [
                {
                    id: ' education ',
                    name: ' Education ',
                    priority: 'high',
                    targetAmount: '12000',
                    targetDate: '2028-01-01',
                },
            ],
            assetEarmarks: [],
            contributions: [],
        });
        expect(body.goals[0]).toMatchObject({ id: 'education', name: 'Education' });
        const built = buildGoalEarmarkingRequest(form({ asOfDate: '' }));
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/never defaulted to today/);
    });
});

describe('goalEarmarkingAnalysisView over a direct package call', () => {
    it('golden scenario: figures equal the hand-computed package result', () => {
        const view = goalEarmarkingAnalysisView(analyzeBody(builtBody()));
        expect(view.capped).toBe(false);
        expect(view.goals.map((goal) => goal.goalId)).toEqual(['education', 'travel']);
        const [education, travel] = view.goals;
        expect(education.status).toBe('shortfall');
        expect(education.earmarkedText).toBe('₹6,000.00');
        expect(education.progressText).toBe('50% of target earmarked');
        expect(education.remainingText).toBe('₹6,000.00');
        expect(education.scheduledText).toBe('₹4,800.00');
        expect(education.projectedText).toBe('₹10,800.00');
        expect(education.shortfallText).toBe('₹1,200.00');
        expect(education.paceText).toBe('₹500.00');
        expect(travel.status).toBe('on-track-by-contributions');
        expect(travel.earmarkedText).toBe('₹1,500.00');
        expect(travel.projectedText).toBe('₹3,000.00');
        expect(travel.shortfallText).toBe('₹0.00');
        expect(view.totals).toMatchObject({
            targetText: '₹15,000.00',
            earmarkedText: '₹7,500.00',
            knownUnearmarkedText: '₹4,500.00',
            unknownValuationAssetCount: 0,
            activeMonthlyContributionsText: '₹650.00',
            monthlyCashflowText: '₹500.00',
        });
        expect(view.assumptions).toEqual([...GOAL_EARMARKING_ASSUMPTIONS]);
        // Cash-flow over-commitment cross-references onto both cards
        // and appears once in the full conflict list with its period.
        expect(education.hasConflicts).toBe(true);
        expect(travel.hasConflicts).toBe(true);
        const cashflow = view.conflicts.filter(
            (conflict) => conflict.kind === 'cashflow-overcommitted',
        );
        expect(cashflow).toHaveLength(1);
        expect(cashflow[0].periodText).toBe('2027-01 to 2027-06');
        expect(cashflow[0].excessText).toBe('₹150.00');
        expect(education.cashflowText).toMatch(
            /₹400\.00 per month requested, ₹400\.00 covered by stated cash flow/,
        );
        expect(travel.cashflowText).toMatch(
            /₹250\.00 per month requested, ₹100\.00 covered by stated cash flow, ₹150\.00 not covered/,
        );
        // Valuation provenance rides beside each asset figure.
        expect(view.assets[0].provenanceText).toBe('Statement value · as of 2026-12-31');
        expect(view.assets[1].provenanceText).toBe('Bank balance · as of 2027-01-01');
    });

    it('missing valuation renders cannot-compute, never ₹0, and stays unknown', () => {
        const body = builtBody({
            assets: [
                { id: 'mutual-fund', label: '', value: '', valuationBasis: '', valuationAsOf: '' },
            ],
            assetEarmarks: [
                {
                    assetId: 'mutual-fund',
                    goalId: 'education',
                    claimKind: 'basis-points',
                    basisPoints: '6000',
                    amount: '',
                },
            ],
            monthlyCashflow: '',
            contributionPlan: 'unknown',
            contributions: [],
        });
        const view = goalEarmarkingAnalysisView(analyzeBody(body));
        const education = view.goals[0];
        expect(education.status).toBe('unknown');
        expect(education.earmarkedText).toBe('Cannot compute — missing asset valuation');
        expect(education.projectedText).toMatch(/^Cannot compute — missing asset valuation$/);
        expect(education.scheduledText).toMatch(/missing contribution plan/);
        expect(education.paceText).toMatch(/missing asset valuation/);
        expect(education.knownEarmarkedText).toBe('₹0.00');
        expect(view.assets[0].valueText).toBe('Cannot compute — missing asset valuation');
        expect(view.assets[0].provenanceText).toBe('No valuation recorded');
        expect(view.totals.earmarkedText).toMatch(/^Cannot compute/);
        expect(view.totals.monthlyCashflowText).toMatch(/missing monthly cash-flow capacity/);
        expect(view.conflicts.map((conflict) => conflict.kind)).toContain(
            'missing-asset-valuation',
        );
    });

    it('explicit zero plan and zero cash flow render as zero, distinct from missing', () => {
        const body = builtBody({
            assets: [],
            assetEarmarks: [],
            monthlyCashflow: '0',
            contributionPlan: 'known',
            contributions: [],
        });
        const view = goalEarmarkingAnalysisView(analyzeBody(body));
        expect(view.goals[0].scheduledText).toBe('₹0.00');
        expect(view.goals[0].earmarkedText).toBe('₹0.00');
        expect(view.totals.activeMonthlyContributionsText).toBe('₹0.00');
        expect(view.totals.monthlyCashflowText).toBe('₹0.00');
    });

    it('proven funded is not erased by an unknown elsewhere', () => {
        const body = builtBody({
            goals: [
                {
                    id: 'education',
                    name: 'Education',
                    priority: 'high',
                    targetAmount: '1000',
                    targetDate: '2028-01-01',
                },
            ],
            assets: [
                {
                    id: 'cash',
                    label: '',
                    value: '1000',
                    valuationBasis: 'Bank balance',
                    valuationAsOf: '2027-01-01',
                },
                { id: 'land', label: '', value: '', valuationBasis: '', valuationAsOf: '' },
            ],
            assetEarmarks: [
                {
                    assetId: 'cash',
                    goalId: 'education',
                    claimKind: 'fixed-amount',
                    basisPoints: '',
                    amount: '1000',
                },
                {
                    assetId: 'land',
                    goalId: 'education',
                    claimKind: 'basis-points',
                    basisPoints: '5000',
                    amount: '',
                },
            ],
            contributionPlan: 'unknown',
            contributions: [],
            monthlyCashflow: '',
        });
        const view = goalEarmarkingAnalysisView(analyzeBody(body));
        expect(view.goals[0].status).toBe('funded');
        expect(view.goals[0].earmarkedText).toMatch(/^Cannot compute/);
        expect(view.goals[0].knownEarmarkedText).toBe('₹1,000.00');
        expect(view.goals[0].hasConflicts).toBe(true);
    });

    it('report mode caps in priority order and is labelled capped; refuse mode throws', () => {
        const overClaim = {
            assetEarmarks: [
                {
                    assetId: 'mutual-fund',
                    goalId: 'education',
                    claimKind: 'basis-points',
                    basisPoints: '8000',
                    amount: '',
                },
                {
                    assetId: 'mutual-fund',
                    goalId: 'travel',
                    claimKind: 'basis-points',
                    basisPoints: '8000',
                    amount: '',
                },
            ],
        };
        expect(() => analyzeBody(builtBody(overClaim))).toThrow(/earmarked beyond 100%/);
        const view = goalEarmarkingAnalysisView(
            analyzeBody(builtBody({ ...overClaim, onOverAllocation: 'report' })),
        );
        expect(view.capped).toBe(true);
        expect(view.goals[0].earmarkedText).toBe('₹8,000.00');
        // Travel is recognised only up to the remaining 20% plus cash.
        expect(view.goals[1].earmarkedText).toBe('₹2,000.00');
        const over = view.conflicts.find((conflict) => conflict.kind === 'asset-over-earmarked');
        expect(over.kindLabel).toMatch(/capped in report mode/);
        expect(over.excessBasisPoints).toBe(6000);
    });

    it('mixed basis-point and fixed claims on an unvalued asset still refuse on basis points', () => {
        const body = builtBody({
            assets: [{ id: 'land', label: '', value: '', valuationBasis: '', valuationAsOf: '' }],
            assetEarmarks: [
                {
                    assetId: 'land',
                    goalId: 'education',
                    claimKind: 'basis-points',
                    basisPoints: '7000',
                    amount: '',
                },
                {
                    assetId: 'land',
                    goalId: 'travel',
                    claimKind: 'basis-points',
                    basisPoints: '7000',
                    amount: '',
                },
            ],
        });
        expect(() => analyzeBody(body)).toThrow(/14000 basis points claimed/);
    });

    it('absent provenance on a valued asset renders not recorded, never guessed', () => {
        const payload = analyzeBody(builtBody());
        payload.analysis.assets[0].valuationProvenance = null;
        const view = goalEarmarkingAnalysisView(payload);
        expect(view.assets[0].provenanceText).toBe('Provenance not recorded');
    });

    it('formatEarmarkingPaise keeps null and zero distinct', () => {
        expect(formatEarmarkingPaise(null, 'asset valuation')).toBe(
            'Cannot compute — missing asset valuation',
        );
        expect(formatEarmarkingPaise(0)).toBe('₹0.00');
        expect(formatEarmarkingPaise(123_456_789)).toBe('₹12,34,567.89');
        expect(formatEarmarkingPaise(-5)).toBe('-₹0.05');
        expect(formatEarmarkingPaise(-123_456)).toBe('-₹1,234.56');
    });

    it('formatEarmarkingPaise is exact at the safe-integer limit and refuses sub-paise', () => {
        // Float paise / 100 renders ...409.90 here; exact is ...409.91.
        expect(formatEarmarkingPaise(Number.MAX_SAFE_INTEGER)).toBe('₹9,00,71,99,25,47,409.91');
        expect(formatEarmarkingPaise(-Number.MAX_SAFE_INTEGER)).toBe('-₹9,00,71,99,25,47,409.91');
        for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, '100']) {
            expect(() => formatEarmarkingPaise(bad)).toThrow(/safe integer number of paise/);
        }
    });

    it('a missing or unknown over-allocation mode is refused, never defaulted', () => {
        const missing = analyzeBody(builtBody({ onOverAllocation: 'report' }));
        delete missing.onOverAllocation;
        expect(() => goalEarmarkingAnalysisView(missing)).toThrow(/onOverAllocation mode/);
        const unknown = analyzeBody(builtBody());
        unknown.onOverAllocation = 'cap-silently';
        expect(() => goalEarmarkingAnalysisView(unknown)).toThrow(/onOverAllocation mode/);
    });

    it('progress below 100% never renders as 100%', () => {
        const payload = analyzeBody(builtBody());
        payload.analysis.goals[0].progressPercent = 99.999;
        const view = goalEarmarkingAnalysisView(payload);
        expect(view.goals[0].progressText).toBe('99.99% of target earmarked');
    });
});

describe('runGoalEarmarking', () => {
    it('posts the exact body and maps the advisory analysis', async () => {
        const body = builtBody();
        const calls = [];
        const view = await runGoalEarmarking(body, async (url, options) => {
            calls.push([url, options]);
            return { ok: true, status: 200, json: async () => analyzeBody(body) };
        });
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe(GOAL_EARMARKING_ENDPOINT);
        expect(calls[0][1].method).toBe('POST');
        expect(JSON.parse(calls[0][1].body)).toEqual(body);
        expect(view.goals.map((goal) => goal.goalId)).toEqual(['education', 'travel']);
    });

    it('a refused analysis surfaces the server reason with no partial results', async () => {
        await expect(
            runGoalEarmarking(builtBody(), async () => ({
                ok: false,
                status: 400,
                json: async () => ({
                    error: 'Asset "mutual-fund" is earmarked beyond 100%: 16000 basis points claimed.',
                }),
            })),
        ).rejects.toThrow(/beyond 100%.*No partial analysis was produced/s);
    });

    it('refuses a response without the advisory analysis shape', async () => {
        await expect(
            runGoalEarmarking(builtBody(), async () => ({
                ok: true,
                status: 200,
                json: async () => ({ analysis: { goals: [] } }),
            })),
        ).rejects.toThrow(/advisory analysis shape/);
        await expect(
            runGoalEarmarking(builtBody(), async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    advisoryOnly: true,
                    analysis: {
                        asOfDate: '2027-01-01',
                        goals: [
                            {
                                goalId: 'x',
                                status: 'funded',
                                targetAmountPaise: 'lots',
                                earmarkedPaise: null,
                                projectedPaise: null,
                                earmarks: [],
                            },
                        ],
                        assets: [],
                        conflicts: [],
                        assumptions: [],
                        totals: {},
                    },
                }),
            })),
        ).rejects.toThrow(/advisory analysis shape/);
    });

    it('refuses missing/unknown mode, duplicate cash-flow rows and sub-paise totals', async () => {
        const body = builtBody();
        const respond = (mutate) => async () => {
            const payload = analyzeBody(body);
            mutate(payload);
            return { ok: true, status: 200, json: async () => payload };
        };
        await expect(
            runGoalEarmarking(
                body,
                respond((payload) => delete payload.onOverAllocation),
            ),
        ).rejects.toThrow(/advisory analysis shape/);
        await expect(
            runGoalEarmarking(
                body,
                respond((payload) => {
                    payload.onOverAllocation = 'cap-silently';
                }),
            ),
        ).rejects.toThrow(/advisory analysis shape/);
        await expect(
            runGoalEarmarking(
                body,
                respond((payload) => {
                    payload.analysis.cashflowAllocations.push(
                        payload.analysis.cashflowAllocations[0],
                    );
                }),
            ),
        ).rejects.toThrow(/advisory analysis shape/);
        await expect(
            runGoalEarmarking(
                body,
                respond((payload) => {
                    payload.analysis.totals.targetAmountPaise = 1.5;
                }),
            ),
        ).rejects.toThrow(/advisory analysis shape/);
    });
});

describe('copy and shell discipline audit', () => {
    it('copy states missing-never-zero, no returns, priority and pace semantics', () => {
        expect(GOAL_EARMARKING_COPY.missingNote).toMatch(/never treated as zero/);
        expect(GOAL_EARMARKING_COPY.noReturns).toMatch(/not a return projection/);
        expect(GOAL_EARMARKING_COPY.priorityNote).toMatch(/not a recommendation/);
        expect(GOAL_EARMARKING_COPY.paceNote).toMatch(/not an additional amount/);
        expect(GOAL_EARMARKING_COPY.refuseNote).toMatch(/refused by default/);
        expect(GOAL_EARMARKING_COPY.emptyState).toMatch(/nothing you enter here is saved/);
    });

    it('module source carries no verdict vocabulary, no innerHTML sink, no hard-coded colour', async () => {
        const source = await readFile(
            new URL('./goal-earmarking-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
        expect(source).not.toMatch(/#[0-9a-fA-F]{6}\b/);
        const flat = source.replace(/\s+/g, ' ');
        for (const match of flat.matchAll(/\brecommendation\b/gi)) {
            const before = flat.slice(Math.max(0, match.index - 120), match.index);
            expect(before).toMatch(/not a|never|no verdict/i);
        }
        expect(source).not.toMatch(/\b(top pick|best|buy|sell|score|winner|ranked|ranking)\b/i);
        expect(source).toContain('minmax(min(100%,220px),1fr)');
        expect(source).toContain(':focus-visible');
        expect(source).toContain('overflow-x:auto');
        expect(source).toContain('data-goal-earmarking-workspace');
        expect(source).not.toMatch(/app\.js|index\.html|styles\.css|serve\.mjs/);
    });

    it('shell stylesheet mirrors the scoped CSS and the module injects no style element', async () => {
        const source = await readFile(
            new URL('./goal-earmarking-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toContain("element('style')");
        const shellCss = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
        for (const line of GOAL_EARMARKING_WORKSPACE_CSS.trim().split('\n')) {
            expect(shellCss).toContain(line.trim());
        }
        expect(shellCss).toContain('.goal-earmarking-panel');
    });
});
