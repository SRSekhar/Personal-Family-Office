/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compareScenarios } from './scenario-compare.mjs';
import { createDashboardServer } from './serve.mjs';

// Synthetic caller-supplied fixtures only (WP30-14 §6.1): every
// assumption is stated in the fixture, nothing is a default, and no
// figure here is a household record or a market datum.
const BASE = {
    asOfDate: '2027-01-01',
    currentAgeYears: 35,
    investableAssetsPaise: 500_000_000,
    illiquidAssetsPaise: 0,
    liabilitiesPaise: 0,
    monthlyContributionPaise: 10_000_000,
    annualContributionGrowthRate: 0.05,
    expectedAnnualReturn: 0.1,
    annualInflationRate: 0.05,
    monthlyExpensesTodayPaise: 5_000_000,
    withdrawalRate: 0.04,
    targetAgeYears: 50,
    lifeExpectancyAgeYears: 85,
};

const BODY = {
    base: BASE,
    referenceScenarioId: 'reference',
    scenarios: [
        { id: 'reference', name: 'Reference', changes: [{ kind: 'unchanged' }] },
        {
            id: 'copy',
            name: 'Identical copy',
            changes: [{ kind: 'unchanged' }],
        },
    ],
};

function bodyWith(scenarios, base = BASE) {
    return { base, referenceScenarioId: 'reference', scenarios };
}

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

describe('scenario compare boundary (WP30-14 §6.1)', () => {
    it('equals a direct package run on the echoed input; identical scenarios delta exactly zero', async () => {
        const result = await compareScenarios(BODY);
        const calculators = await import('../../packages/calculators/dist/index.js');
        const direct = calculators.compareScenarioLabScenarios(BODY);
        const { advisoryOnly, persisted, ...rest } = result;
        expect(advisoryOnly).toBe(true);
        expect(persisted).toBe(false);
        expect(JSON.stringify(rest)).toBe(JSON.stringify(direct));
        expect(result.columns.map((column) => column.id)).toEqual(['reference', 'copy']);
        expect(result.columns[1].deltaVsReference).toEqual({
            balanceAtTargetAgePaise: 0,
            targetCorpusAtTargetAgePaise: 0,
            balanceAtLifeExpectancyPaise: 0,
            monthsToFinancialIndependence: 0,
            financialIndependenceAgeYears: 0,
            totalContributionsPaise: 0,
            totalWithdrawalsPaise: 0,
            netCashflowPaise: 0,
        });
        // Explicit zeros are echoed as zero, distinct from absent.
        expect(result.baseAssumptions.illiquidAssetsPaise).toBe(0);
        expect(result.baseAssumptions.liabilitiesPaise).toBe(0);
        expect(result.columns[0].summary.simulatedToAgeYears).toBeGreaterThan(0);
        expect(result.columns[0].summary.lifeExpectancyAgeYears).toBe(85);
        expect(result.disclaimer).toContain('not forecasts');
        expect(result.disclosures.length).toBeGreaterThan(0);
        assertNoForbiddenKeys(result);
    });

    it('keeps caller order and an owner-labelled worse "best" column unranked', async () => {
        const result = await compareScenarios(
            bodyWith([
                {
                    id: 'owner-best',
                    name: 'Owner words',
                    callerLabel: 'best',
                    changes: [{ kind: 'major-expense', startMonth: 12, amountPaise: 100_000_000 }],
                },
                { id: 'reference', name: 'Reference', changes: [{ kind: 'unchanged' }] },
            ]),
        );
        expect(result.columns.map((column) => column.id)).toEqual(['owner-best', 'reference']);
        expect(result.columns[0].callerLabel).toBe('best');
        expect(result.columns[0].deltaVsReference.balanceAtTargetAgePaise).toBeLessThan(0);
        assertNoForbiddenKeys(result);
    });

    it('returns null FIRE deltas with a warning when FI is not reached, never zero', async () => {
        const result = await compareScenarios(
            bodyWith([
                { id: 'reference', name: 'Reference', changes: [{ kind: 'unchanged' }] },
                {
                    id: 'stalled',
                    name: 'No contribution, no return',
                    changes: [
                        { kind: 'contribution-change', monthlyContributionPaise: 0 },
                        { kind: 'assumption-change', expectedAnnualReturn: 0 },
                    ],
                },
            ]),
        );
        const stalled = result.columns[1];
        expect(stalled.effectiveInput.monthlyContributionPaise).toBe(0);
        expect(stalled.effectiveInput.expectedAnnualReturn).toBe(0);
        expect(stalled.summary.monthsToFinancialIndependence).toBeNull();
        expect(stalled.deltaVsReference.monthsToFinancialIndependence).toBeNull();
        expect(stalled.deltaVsReference.financialIndependenceAgeYears).toBeNull();
        expect(stalled.warnings.join(' ')).toMatch(/unknown \(null\), not zero/);
    });

    it('loan column carries a null delta with its reason and no verdict', async () => {
        const result = await compareScenarios(
            bodyWith([
                { id: 'reference', name: 'Reference', changes: [{ kind: 'unchanged' }] },
                {
                    id: 'loan',
                    name: 'Prepay versus invest',
                    changes: [
                        {
                            kind: 'loan-prepayment-vs-invest',
                            outstandingPrincipalPaise: 500_000_000,
                            annualInterestRatePercent: 9,
                            currentMonthlyPaymentPaise: 5_000_000,
                            extraMonthlyPaise: 2_000_000,
                            assumedAnnualReturn: 0.1,
                            firstPaymentDate: '2027-02-01',
                        },
                    ],
                },
            ]),
        );
        const loan = result.columns[1];
        expect(loan.kind).toBe('loan-prepayment-vs-invest');
        expect(loan.deltaVsReference).toBeNull();
        expect(loan.deltaUnavailableReason).toMatch(/different basis|loan-payoff basis/);
        expect(Number.isSafeInteger(loan.investedGrowthMinusInterestSavedPaise)).toBe(true);
        assertNoForbiddenKeys(result);
    });

    it('refuses unknown fields at every level and a missing base field by name', async () => {
        await expect(compareScenarios({ ...BODY, rank: true })).rejects.toThrow(
            /exactly these keys/,
        );
        await expect(
            compareScenarios(bodyWith(BODY.scenarios, { ...BASE, futureEngineField: 1 })),
        ).rejects.toThrow(/unknown field "futureEngineField"/);
        const missingReturn = { ...BASE };
        delete missingReturn.expectedAnnualReturn;
        await expect(compareScenarios(bodyWith(BODY.scenarios, missingReturn))).rejects.toThrow(
            /expectedAnnualReturn is required/,
        );
        await expect(
            compareScenarios(
                bodyWith([
                    BODY.scenarios[0],
                    { id: 'x', name: 'X', verdict: 'go', changes: [{ kind: 'unchanged' }] },
                ]),
            ),
        ).rejects.toThrow(/unknown field "verdict"/);
        await expect(
            compareScenarios(
                bodyWith(BODY.scenarios, {
                    ...BASE,
                    events: [
                        {
                            id: 'e1',
                            label: 'Expense',
                            kind: 'major-purchase',
                            startMonth: 1,
                            amountPaise: 100,
                            surprise: true,
                        },
                    ],
                }),
            ),
        ).rejects.toThrow(/unknown field "surprise"/);
        await expect(compareScenarios(null)).rejects.toThrow(/must be a JSON object/);
        await expect(compareScenarios({ ...BODY, scenarios: {} })).rejects.toThrow(
            /scenarios must be an array/,
        );
    });

    it('refuses unknown kinds, duplicate singletons, empty changes and loan mixing', async () => {
        const reference = BODY.scenarios[0];
        await expect(
            compareScenarios(
                bodyWith([reference, { id: 'x', name: 'X', changes: [{ kind: 'moonshot' }] }]),
            ),
        ).rejects.toThrow(/unknown change kind "moonshot"/);
        await expect(
            compareScenarios(
                bodyWith([
                    reference,
                    {
                        id: 'x',
                        name: 'X',
                        changes: [
                            { kind: 'retirement-age', targetAgeYears: 55 },
                            { kind: 'retirement-age', targetAgeYears: 56 },
                        ],
                    },
                ]),
            ),
        ).rejects.toThrow(/duplicate "retirement-age"/);
        await expect(
            compareScenarios(
                bodyWith([
                    reference,
                    { id: 'x', name: 'X', changes: [{ kind: 'assumption-change' }] },
                ]),
            ),
        ).rejects.toThrow(/must supply expectedAnnualReturn/);
        await expect(
            compareScenarios(bodyWith([reference, { id: 'x', name: 'X', changes: [] }])),
        ).rejects.toThrow(/non-empty list/);
        await expect(
            compareScenarios(
                bodyWith([
                    reference,
                    {
                        id: 'x',
                        name: 'X',
                        changes: [
                            {
                                kind: 'loan-prepayment-vs-invest',
                                outstandingPrincipalPaise: 100_000,
                                annualInterestRatePercent: 9,
                                currentMonthlyPaymentPaise: 10_000,
                                extraMonthlyPaise: 5_000,
                                assumedAnnualReturn: 0.1,
                                firstPaymentDate: '2027-02-01',
                            },
                            { kind: 'major-expense', startMonth: 1, amountPaise: 100 },
                        ],
                    },
                ]),
            ),
        ).rejects.toThrow(/must be the only change/);
    });

    it('refuses beyond-horizon windows and generated/base event-id collisions', async () => {
        const reference = BODY.scenarios[0];
        await expect(
            compareScenarios(
                bodyWith([
                    reference,
                    {
                        id: 'late',
                        name: 'Late expense',
                        changes: [{ kind: 'major-expense', startMonth: 600, amountPaise: 100 }],
                    },
                ]),
            ),
        ).rejects.toThrow(/beyond the 600-month horizon/);
        await expect(
            compareScenarios(
                bodyWith(
                    [
                        reference,
                        {
                            id: 'x',
                            name: 'X',
                            changes: [{ kind: 'major-expense', startMonth: 1, amountPaise: 100 }],
                        },
                    ],
                    {
                        ...BASE,
                        events: [
                            {
                                id: 'x:major-expense:1',
                                label: 'Colliding base event',
                                kind: 'major-purchase',
                                startMonth: 2,
                                amountPaise: 100,
                            },
                        ],
                    },
                ),
            ),
        ).rejects.toThrow(/collides with a base event id/);
    });

    it('enforces scenario, change, base-event and generated-event caps', async () => {
        const manyScenarios = Array.from({ length: 13 }, (_, index) => ({
            id: index === 0 ? 'reference' : `s${index}`,
            name: `Scenario ${index}`,
            changes: [{ kind: 'unchanged' }],
        }));
        await expect(compareScenarios(bodyWith(manyScenarios))).rejects.toThrow(
            /At most 12 scenarios/,
        );
        const manyChanges = Array.from({ length: 21 }, (_, index) => ({
            kind: 'major-expense',
            startMonth: index + 1,
            amountPaise: 100,
        }));
        await expect(
            compareScenarios(
                bodyWith([BODY.scenarios[0], { id: 'x', name: 'X', changes: manyChanges }]),
            ),
        ).rejects.toThrow(/at most 20 changes/);
        const manyBaseEvents = Array.from({ length: 1201 }, (_, index) => ({
            id: `e${index}`,
            label: 'Event',
            kind: 'one-off-outflow',
            startMonth: 1,
            amountPaise: 100,
        }));
        await expect(
            compareScenarios(bodyWith(BODY.scenarios, { ...BASE, events: manyBaseEvents })),
        ).rejects.toThrow(/at most 1200 base events/);
        // Two 700-month interruptions fit the 720-month horizon to age
        // 95 individually but would generate 1400 events together.
        await expect(
            compareScenarios(
                bodyWith(
                    [
                        BODY.scenarios[0],
                        {
                            id: 'x',
                            name: 'X',
                            changes: [
                                {
                                    kind: 'income-interruption',
                                    startMonth: 0,
                                    durationMonths: 700,
                                    monthlyShortfallPaise: 100,
                                },
                                {
                                    kind: 'income-interruption',
                                    startMonth: 0,
                                    durationMonths: 700,
                                    monthlyShortfallPaise: 100,
                                },
                            ],
                        },
                    ],
                    { ...BASE, lifeExpectancyAgeYears: 95 },
                ),
            ),
        ).rejects.toThrow(/more than 1200 engine events/);
    });

    it('refuses sub-paise and out-of-range amounts instead of rounding', async () => {
        await expect(
            compareScenarios(
                bodyWith(BODY.scenarios, { ...BASE, monthlyContributionPaise: 100.5 }),
            ),
        ).rejects.toThrow(/integer paise/);
        await expect(
            compareScenarios(
                bodyWith(BODY.scenarios, {
                    ...BASE,
                    investableAssetsPaise: Number.MAX_SAFE_INTEGER,
                    expectedAnnualReturn: 1,
                }),
            ),
        ).rejects.toThrow(/outside.*range|safe/i);
    });

    it('answers 500 without leaking paths when the package build cannot load', async () => {
        await expect(
            compareScenarios(BODY, async () => {
                throw new Error('/secret/path/dist missing');
            }),
        ).rejects.toMatchObject({ statusCode: 500 });
        await expect(
            compareScenarios(BODY, async () => {
                throw new Error('/secret/path/dist missing');
            }),
        ).rejects.not.toThrow(/secret/);
    });

    it('is reachable over the local scenarios API, persists nothing, and refuses bad requests', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-scenario-compare-'));
        directories.push(directory);
        const root = join(directory, 'public');
        await mkdir(root);
        await writeFile(
            join(root, 'index.html'),
            '<!doctype html><title>Local PFO</title>',
            'utf8',
        );
        const server = createDashboardServer(root, {});
        servers.push(server);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const origin = `http://127.0.0.1:${server.address().port}`;
        const post = (body, headers = { 'Content-Type': 'application/json' }) =>
            fetch(`${origin}/api/v1/scenarios/compare`, {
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
        expect(okBody.columns.map((column) => column.id)).toEqual(['reference', 'copy']);
        assertNoForbiddenKeys(okBody);
        // Analyze endpoint: the data directory is byte-for-byte the
        // same set of files after the run — nothing was persisted.
        expect((await readdir(directory, { recursive: true })).sort()).toEqual(before);

        const bad = await post({ ...BODY, extra: true });
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toMatch(/exactly these keys/);

        const wrongType = await post(BODY, { 'Content-Type': 'text/plain' });
        expect(wrongType.status).toBe(415);

        const oversized = await post(
            JSON.stringify({
                ...BODY,
                scenarios: [
                    BODY.scenarios[0],
                    { id: 'x', name: 'x'.repeat(1024 * 1024), changes: [{ kind: 'unchanged' }] },
                ],
            }),
        );
        expect(oversized.status).toBe(413);

        const get = await fetch(`${origin}/api/v1/scenarios/compare`);
        expect(get.status).toBe(404);
        const unknown = await fetch(`${origin}/api/v1/scenarios/nope`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
        expect(unknown.status).toBe(404);
    });
});
