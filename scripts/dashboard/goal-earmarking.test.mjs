/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
    buildGoalEarmarkingRequest,
    runGoalEarmarking,
} from '../../apps/dashboard/goal-earmarking-workspace.js';
import { analyzeGoalEarmarkingRequest } from './goal-earmarking.mjs';
import { createDashboardServer } from './serve.mjs';

// Synthetic fixtures only (WP30-11 §6.2): every figure is stated in
// the fixture, nothing is a default, and no figure here is a
// household record or a market datum. Hand-computed base scenario
// (integer paise, no returns): mutual fund 1,000,000 with 60% to
// education (600,000) and 10% to travel (100,000); cash 200,000
// with 50,000 fixed to travel; education contributions 40,000 x 12
// months, travel 25,000 x 6; cash-flow capacity 50,000/month.
const BODY = {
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
        { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 6_000 },
        { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 1_000 },
        { assetId: 'cash', goalId: 'travel', amountPaise: 50_000 },
    ],
    contributionEarmarks: [
        { goalId: 'education', monthlyAmountPaise: 40_000 },
        { goalId: 'travel', monthlyAmountPaise: 25_000 },
    ],
    monthlyCashflowPaise: 50_000,
};

const STORED_PAYLOAD = {
    goals: [
        {
            id: 'education',
            name: 'Education',
            targetAmount: 12_000,
            currentAmount: 0,
            targetDate: '2028-01-01',
            priority: 'high',
            monthlyContributionPaise: 40_000,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
            id: 'travel',
            name: 'Travel',
            targetAmount: 3_000,
            currentAmount: 0,
            targetDate: '2027-07-01',
            priority: 'low',
            monthlyContributionPaise: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    ],
    familyManualHoldings: [
        {
            id: 'mutual-fund',
            memberId: 'member-1',
            assetClass: 'mutual-fund',
            description: 'Mutual fund',
            valueMinorUnits: 1_000_000,
            ownershipBasis: 'sole',
            valuationBasis: 'statement',
            valuationSource: 'Synthetic statement',
            asOf: '2026-12-31T00:00:00.000Z',
            recordedAt: '2027-01-01T00:00:00.000Z',
        },
    ],
};

const FORBIDDEN_KEYS = ['rank', 'ranking', 'recommended', 'recommendation', 'verdict'];

function assertNoForbiddenKeys(value, path = 'response') {
    if (Array.isArray(value)) {
        value.forEach((entry, index) => assertNoForbiddenKeys(entry, `${path}[${index}]`));
        return;
    }
    if (value !== null && typeof value === 'object') {
        for (const [key, entry] of Object.entries(value)) {
            expect(FORBIDDEN_KEYS, `${path}.${key}`).not.toContain(key);
            assertNoForbiddenKeys(entry, `${path}.${key}`);
        }
    }
}

/** Direct canonical run on the echoed effective input. */
async function directOnEchoed(result) {
    const calculators = await import('../../packages/calculators/dist/index.js');
    const echoed = result.effectiveInputs;
    return calculators.analyzeGoalEarmarking({
        asOfDate: new Date(`${echoed.asOfDate}T00:00:00Z`),
        goals: echoed.goals,
        assets: echoed.assets.map((asset) =>
            asset.label === undefined
                ? { id: asset.id, valuePaise: asset.valuePaise }
                : { id: asset.id, label: asset.label, valuePaise: asset.valuePaise },
        ),
        assetEarmarks: echoed.assetEarmarks,
        ...(echoed.contributionEarmarks === null
            ? {}
            : { contributionEarmarks: echoed.contributionEarmarks }),
        monthlyCashflowPaise: echoed.monthlyCashflowPaise,
        onOverAllocation: echoed.onOverAllocation,
    });
}

function stripProvenance(analysis) {
    return {
        ...analysis,
        assets: analysis.assets.map((asset) => {
            const rest = { ...asset };
            delete rest.valuationProvenance;
            return rest;
        }),
    };
}

const servers = [];
const directories = [];
afterEach(async () => {
    await Promise.all(
        servers.splice(0).map((server) => new Promise((resolve) => server.close(() => resolve()))),
    );
    await Promise.all(
        directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

describe('goal earmarking analyze boundary (WP30-11 §6.2)', () => {
    it('equals a direct analyzer run on the echoed input, with sources and provenance', async () => {
        const result = await analyzeGoalEarmarkingRequest(BODY);
        expect(result.advisoryOnly).toBe(true);
        expect(result.persisted).toBe(false);
        expect(result.onOverAllocation).toBe('refuse');
        expect(result.cappingApplied).toBe(false);
        expect(result.effectiveInputs.sources).toEqual({
            goals: 'caller',
            assets: 'caller',
            contributionEarmarks: 'caller',
            monthlyCashflowPaise: 'caller',
        });
        expect(JSON.stringify(stripProvenance(result.analysis))).toBe(
            JSON.stringify(await directOnEchoed(result)),
        );
        const [education, travel] = result.analysis.goals;
        expect(education.earmarkedPaise).toBe(600_000);
        expect(education.scheduledContributionsPaise).toBe(480_000);
        expect(education.projectedPaise).toBe(1_080_000);
        expect(education.shortfallAtTargetPaise).toBe(120_000);
        expect(travel.earmarkedPaise).toBe(150_000);
        expect(travel.status).toBe('on-track-by-contributions');
        expect(result.analysis.assets[0].valuationProvenance).toEqual({
            basis: 'Statement value',
            asOfDate: '2026-12-31',
        });
        expect(result.analysis.assumptions.join(' ')).toMatch(/No investment return/);
        assertNoForbiddenKeys(result);
    });

    it('accepts the #689 workspace body unchanged and renders through its view', async () => {
        const built = buildGoalEarmarkingRequest({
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
            ],
            assets: [
                {
                    id: 'mutual-fund',
                    label: 'Mutual fund',
                    value: '10000',
                    valuationBasis: 'Statement value',
                    valuationAsOf: '2026-12-31',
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
            ],
            contributions: [{ goalId: 'education', monthlyAmount: '400', startDate: '', endDate: '' }],
        });
        expect(built.ok).toBe(true);
        const view = await runGoalEarmarking(built.body, async (url, init) => {
            expect(url).toBe('/api/v1/goals/earmarking/analyze');
            const payload = await analyzeGoalEarmarkingRequest(JSON.parse(init.body));
            return { ok: true, status: 200, json: async () => payload };
        });
        expect(view.capped).toBe(false);
        expect(view.goals[0].earmarkedText).toContain('6,000');
        expect(view.assets[0].provenanceText).toContain('Statement value');
    });

    it('loads stored goals, asset values and contribution plan when omitted', async () => {
        const result = await analyzeGoalEarmarkingRequest(
            {
                asOfDate: '2027-01-01',
                assetEarmarks: [
                    { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 6_000 },
                ],
            },
            { loadStoredPayload: () => STORED_PAYLOAD },
        );
        expect(result.effectiveInputs.sources).toEqual({
            goals: 'stored',
            assets: 'stored',
            contributionEarmarks: 'stored',
            monthlyCashflowPaise: 'not-recorded',
        });
        // Stored target rupees convert exactly; travel's explicit
        // zero contribution is a recorded none, not an unknown plan.
        expect(result.effectiveInputs.goals[0].targetAmountPaise).toBe(1_200_000);
        expect(result.effectiveInputs.contributionEarmarks).toEqual([
            { goalId: 'education', monthlyAmountPaise: 40_000 },
        ]);
        expect(result.effectiveInputs.assets[0]).toMatchObject({
            id: 'mutual-fund',
            valuePaise: 1_000_000,
            valuationProvenance: { basis: 'statement', asOfDate: '2026-12-31' },
        });
        // No stored capacity record exists: unknown, never derived
        // from history and never zero.
        expect(result.effectiveInputs.monthlyCashflowPaise).toBeNull();
        expect(result.analysis.totals.monthlyCashflowPaise).toBeNull();
        expect(result.analysis.conflicts.map((conflict) => conflict.kind)).toContain(
            'missing-cashflow-capacity',
        );
        expect(JSON.stringify(stripProvenance(result.analysis))).toBe(
            JSON.stringify(await directOnEchoed(result)),
        );
    });

    it('refuses stored loads that would need an invented value', async () => {
        const body = { asOfDate: '2027-01-01', assetEarmarks: [] };
        await expect(
            analyzeGoalEarmarkingRequest(body, { loadStoredPayload: () => null }),
        ).rejects.toThrow(/No stored workspace goals/);
        await expect(
            analyzeGoalEarmarkingRequest(body, {
                loadStoredPayload: () => ({ goals: [], familyManualHoldings: [] }),
            }),
        ).rejects.toThrow(/No goals are stored/);
        const noPriority = JSON.parse(JSON.stringify(STORED_PAYLOAD));
        delete noPriority.goals[0].priority;
        await expect(
            analyzeGoalEarmarkingRequest(body, { loadStoredPayload: () => noPriority }),
        ).rejects.toThrow(/no recorded priority.*never defaulted/);
        const subPaise = JSON.parse(JSON.stringify(STORED_PAYLOAD));
        subPaise.goals[0].targetAmount = 12_000.001;
        await expect(
            analyzeGoalEarmarkingRequest(body, { loadStoredPayload: () => subPaise }),
        ).rejects.toThrow(/not exact to paise/);
        // One goal without a recorded contribution makes the stored
        // plan unknown, not zero for that goal.
        const incompletePlan = JSON.parse(JSON.stringify(STORED_PAYLOAD));
        delete incompletePlan.goals[1].monthlyContributionPaise;
        const result = await analyzeGoalEarmarkingRequest(body, {
            loadStoredPayload: () => incompletePlan,
        });
        expect(result.effectiveInputs.contributionEarmarks).toBeNull();
        expect(result.effectiveInputs.sources.contributionEarmarks).toBe('unknown');
        expect(result.analysis.goals[0].scheduledContributionsPaise).toBeNull();
    });

    it('refuses unknown fields at every level and missing required keys', async () => {
        await expect(analyzeGoalEarmarkingRequest({ ...BODY, rank: true })).rejects.toThrow(
            /unknown field "rank"/,
        );
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                goals: [{ ...BODY.goals[0], verdict: 'go' }, BODY.goals[1]],
            }),
        ).rejects.toThrow(/unknown field "verdict"/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                assets: [{ ...BODY.assets[0], pricePaise: 1 }, BODY.assets[1]],
            }),
        ).rejects.toThrow(/unknown field "pricePaise"/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                assets: [
                    {
                        ...BODY.assets[0],
                        valuationProvenance: { basis: 'x', asOfDate: '2026-12-31', by: 'me' },
                    },
                    BODY.assets[1],
                ],
            }),
        ).rejects.toThrow(/unknown field "by"/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                assetEarmarks: [{ ...BODY.assetEarmarks[0], amountPaise: 1 }],
            }),
        ).rejects.toThrow(/exactly one of allocationBasisPoints and amountPaise/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                contributionEarmarks: [{ ...BODY.contributionEarmarks[0], growthRate: 0.05 }],
            }),
        ).rejects.toThrow(/unknown field "growthRate"/);
        const noAsOf = { ...BODY };
        delete noAsOf.asOfDate;
        await expect(analyzeGoalEarmarkingRequest(noAsOf)).rejects.toThrow(
            /must contain "asOfDate" and "assetEarmarks"/,
        );
        await expect(analyzeGoalEarmarkingRequest(null)).rejects.toThrow(/must be a JSON object/);
        await expect(
            analyzeGoalEarmarkingRequest({ ...BODY, onOverAllocation: 'cap-silently' }),
        ).rejects.toThrow(/must be "refuse" or "report"/);
    });

    it('enforces array caps identical to the workspace caps', async () => {
        const goals = Array.from({ length: 51 }, (_, index) => ({
            id: `goal-${String(index)}`,
            name: `Goal ${String(index)}`,
            priority: 'low',
            targetAmountPaise: 100,
            targetDate: '2028-01-01',
        }));
        await expect(analyzeGoalEarmarkingRequest({ ...BODY, goals })).rejects.toThrow(
            /At most 50 goals/,
        );
        const assets = Array.from({ length: 101 }, (_, index) => ({
            id: `asset-${String(index)}`,
            valuePaise: 0,
        }));
        await expect(analyzeGoalEarmarkingRequest({ ...BODY, assets })).rejects.toThrow(
            /At most 100 assets/,
        );
        const assetEarmarks = Array.from({ length: 501 }, () => BODY.assetEarmarks[0]);
        await expect(analyzeGoalEarmarkingRequest({ ...BODY, assetEarmarks })).rejects.toThrow(
            /At most 500 assetEarmarks/,
        );
        const contributionEarmarks = Array.from({ length: 201 }, () => BODY.contributionEarmarks[0]);
        await expect(
            analyzeGoalEarmarkingRequest({ ...BODY, contributionEarmarks }),
        ).rejects.toThrow(/At most 200 contributionEarmarks/);
    });

    it('refuses over-100% claims by default: basis points, fixed, mixed on unvalued', async () => {
        const bpOver = {
            ...BODY,
            assetEarmarks: [
                { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 7_000 },
                { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 4_000 },
            ],
        };
        await expect(analyzeGoalEarmarkingRequest(bpOver)).rejects.toThrow(/beyond 100%/);
        await expect(
            analyzeGoalEarmarkingRequest({ ...bpOver, onOverAllocation: 'refuse' }),
        ).rejects.toThrow(/11000 basis points/);
        const fixedOver = {
            ...BODY,
            assetEarmarks: [
                { assetId: 'cash', goalId: 'education', amountPaise: 150_000 },
                { assetId: 'cash', goalId: 'travel', amountPaise: 100_000 },
            ],
        };
        await expect(analyzeGoalEarmarkingRequest(fixedOver)).rejects.toThrow(/beyond 100%/);
        const mixedUnvalued = {
            ...BODY,
            assets: [{ id: 'land', valuePaise: null }],
            assetEarmarks: [
                { assetId: 'land', goalId: 'education', allocationBasisPoints: 7_000 },
                { assetId: 'land', goalId: 'travel', allocationBasisPoints: 7_000 },
            ],
        };
        await expect(analyzeGoalEarmarkingRequest(mixedUnvalued)).rejects.toThrow(
            /14000 basis points/,
        );
        const mixedFixedUnvalued = {
            ...mixedUnvalued,
            assetEarmarks: [
                { assetId: 'land', goalId: 'education', allocationBasisPoints: 7_000 },
                { assetId: 'land', goalId: 'travel', amountPaise: 100_000 },
            ],
        };
        // A fixed claim on an unvalued asset cannot be checked
        // against 100%: it is reported unverifiable, never assumed
        // to fit, and nothing is recognised from it.
        const unverifiable = await analyzeGoalEarmarkingRequest(mixedFixedUnvalued);
        expect(unverifiable.analysis.conflicts.map((conflict) => conflict.kind)).toContain(
            'unverifiable-asset-allocation',
        );
        expect(unverifiable.analysis.goals[1].earmarkedPaise).toBeNull();
    });

    it('caps only in explicit report mode, labelled, in priority order', async () => {
        const result = await analyzeGoalEarmarkingRequest({
            ...BODY,
            onOverAllocation: 'report',
            assetEarmarks: [
                { assetId: 'mutual-fund', goalId: 'travel', allocationBasisPoints: 4_000 },
                { assetId: 'mutual-fund', goalId: 'education', allocationBasisPoints: 7_000 },
            ],
        });
        expect(result.onOverAllocation).toBe('report');
        expect(result.cappingApplied).toBe(true);
        const [education, travel] = result.analysis.goals;
        // High-priority education recognises its full 700,000 first;
        // travel is capped to the remaining 300,000.
        expect(education.earmarkedPaise).toBe(700_000);
        expect(travel.earmarkedPaise).toBe(300_000);
        expect(travel.earmarks[0].excessPaise).toBe(100_000);
        expect(result.analysis.conflicts.map((conflict) => conflict.kind)).toContain(
            'asset-over-earmarked',
        );
    });

    it('keeps missing distinct from explicit zero everywhere', async () => {
        const unknown = await analyzeGoalEarmarkingRequest({
            asOfDate: '2027-01-01',
            goals: BODY.goals,
            assets: [{ id: 'land', valuePaise: null }],
            assetEarmarks: [{ assetId: 'land', goalId: 'education', allocationBasisPoints: 5_000 }],
            monthlyCashflowPaise: null,
        });
        expect(unknown.effectiveInputs.contributionEarmarks).toBeNull();
        expect(unknown.analysis.goals[0].earmarkedPaise).toBeNull();
        expect(unknown.analysis.goals[0].scheduledContributionsPaise).toBeNull();
        expect(unknown.analysis.goals[0].status).toBe('unknown');
        expect(unknown.analysis.totals.earmarkedPaise).toBeNull();

        const explicitZero = await analyzeGoalEarmarkingRequest({
            asOfDate: '2027-01-01',
            goals: BODY.goals,
            assets: [{ id: 'empty-account', valuePaise: 0 }],
            assetEarmarks: [
                { assetId: 'empty-account', goalId: 'education', allocationBasisPoints: 5_000 },
            ],
            contributionEarmarks: [],
            monthlyCashflowPaise: 0,
        });
        expect(explicitZero.effectiveInputs.contributionEarmarks).toEqual([]);
        expect(explicitZero.analysis.goals[0].earmarkedPaise).toBe(0);
        expect(explicitZero.analysis.goals[0].scheduledContributionsPaise).toBe(0);
        expect(explicitZero.analysis.totals.monthlyCashflowPaise).toBe(0);
        expect(explicitZero.analysis.totals.activeMonthlyContributionsPaise).toBe(0);
    });

    it('is deterministic under reordering of every caller array', async () => {
        const first = await analyzeGoalEarmarkingRequest(BODY);
        const reversed = await analyzeGoalEarmarkingRequest({
            ...BODY,
            goals: [...BODY.goals].reverse(),
            assets: [...BODY.assets].reverse(),
            assetEarmarks: [...BODY.assetEarmarks].reverse(),
            contributionEarmarks: [...BODY.contributionEarmarks].reverse(),
        });
        const byGoalId = (analysis) =>
            [...analysis.goals].sort((a, b) => a.goalId.localeCompare(b.goalId));
        const byAssetId = (analysis) =>
            [...analysis.assets].sort((a, b) => a.assetId.localeCompare(b.assetId));
        expect(byGoalId(reversed.analysis)).toEqual(byGoalId(first.analysis));
        expect(byAssetId(reversed.analysis)).toEqual(byAssetId(first.analysis));
        expect(reversed.analysis.conflicts).toEqual(first.analysis.conflicts);
        expect(reversed.analysis.totals).toEqual(first.analysis.totals);
    });

    it('refuses sub-paise, unsafe-integer and overflowing figures', async () => {
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                goals: [{ ...BODY.goals[0], targetAmountPaise: 100.5 }, BODY.goals[1]],
            }),
        ).rejects.toThrow(/safe integer number of paise/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                monthlyCashflowPaise: Number.MAX_SAFE_INTEGER + 1,
            }),
        ).rejects.toThrow(/safe integer number of paise/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                assets: [{ id: 'huge', valuePaise: Number.MAX_SAFE_INTEGER }],
                assetEarmarks: [
                    { assetId: 'huge', goalId: 'education', allocationBasisPoints: 10_000 },
                ],
            }),
        ).rejects.toThrow(/too large for an exact basis-point claim/);
        await expect(
            analyzeGoalEarmarkingRequest({
                ...BODY,
                goals: BODY.goals.map((goal) => ({
                    ...goal,
                    targetAmountPaise: Number.MAX_SAFE_INTEGER,
                })),
                assets: [],
                assetEarmarks: [],
                contributionEarmarks: [],
            }),
        ).rejects.toThrow(/outside the safe-integer range/);
    });

    it('answers 500 without leaking paths when the package build cannot load', async () => {
        await expect(
            analyzeGoalEarmarkingRequest(BODY, {
                loadCalculators: async () => {
                    throw new Error('/secret/path/dist missing');
                },
            }),
        ).rejects.toMatchObject({ statusCode: 500 });
        await expect(
            analyzeGoalEarmarkingRequest(BODY, {
                loadCalculators: async () => {
                    throw new Error('/secret/path/dist missing');
                },
            }),
        ).rejects.not.toThrow(/secret/);
    });

    it('is reachable over the local goals API, persists nothing, refuses bad requests', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-goal-earmarking-'));
        directories.push(directory);
        const root = join(directory, 'public');
        await mkdir(root);
        await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
        const server = createDashboardServer(root, {});
        servers.push(server);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const origin = `http://127.0.0.1:${server.address().port}`;
        const post = (body, headers = { 'Content-Type': 'application/json' }) =>
            fetch(`${origin}/api/v1/goals/earmarking/analyze`, {
                method: 'POST',
                headers,
                body: typeof body === 'string' ? body : JSON.stringify(body),
            });

        const before = (await readdir(directory, { recursive: true })).sort();
        const ok = await post(BODY);
        expect(ok.status).toBe(200);
        const okBody = await ok.json();
        expect(okBody.advisoryOnly).toBe(true);
        expect(okBody.persisted).toBe(false);
        expect(okBody.analysis.goals[0].earmarkedPaise).toBe(600_000);
        assertNoForbiddenKeys(okBody);
        expect((await readdir(directory, { recursive: true })).sort()).toEqual(before);

        // Stored load with no database configured refuses by name,
        // never invents goals.
        const stored = await post({ asOfDate: '2027-01-01', assetEarmarks: [] });
        expect(stored.status).toBe(400);
        expect((await stored.json()).error).toMatch(/No stored workspace goals/);

        const bad = await post({ ...BODY, extra: true });
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toMatch(/unknown field "extra"/);

        const wrongType = await post(BODY, { 'Content-Type': 'text/plain' });
        expect(wrongType.status).toBe(415);

        const crossOrigin = await post(BODY, {
            'Content-Type': 'application/json',
            Origin: 'https://example.invalid',
        });
        expect(crossOrigin.status).toBe(403);

        const oversized = await post(
            JSON.stringify({
                ...BODY,
                goals: [{ ...BODY.goals[0], name: 'x'.repeat(1024 * 1024) }, BODY.goals[1]],
            }),
        );
        expect(oversized.status).toBe(413);

        const get = await fetch(`${origin}/api/v1/goals/earmarking/analyze`);
        expect(get.status).toBe(404);
        const unknown = await fetch(`${origin}/api/v1/goals/nope`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
        expect(unknown.status).toBe(404);
    });

    it('stays behind the operator-token gate when it is enabled', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-goal-earmarking-auth-'));
        directories.push(directory);
        const root = join(directory, 'public');
        await mkdir(root);
        await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
        const token = 'goal-earmarking-test-token-0123456789abcdef';
        const server = createDashboardServer(root, {
            operatorAuth: { enabled: true, token },
        });
        servers.push(server);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const origin = `http://127.0.0.1:${server.address().port}`;
        const unauthenticated = await fetch(`${origin}/api/v1/goals/earmarking/analyze`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(BODY),
        });
        expect(unauthenticated.status).toBe(401);
        const authenticated = await fetch(`${origin}/api/v1/goals/earmarking/analyze`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(BODY),
        });
        expect(authenticated.status).toBe(200);
        expect((await authenticated.json()).advisoryOnly).toBe(true);
    });
});
