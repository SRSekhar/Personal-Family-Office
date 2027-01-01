/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { explainResearchScreen } from './research-screening.mjs';
import { createDashboardServer } from './serve.mjs';

// Synthetic caller-supplied fixtures only (WP30-13): no market
// data, no invented universe, no recommendation.
const BODY = {
    criteriaSet: {
        id: 'synthetic-quality-screen',
        version: 1,
        criteria: [
            { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: 0.5 },
            { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: 0.15 },
        ],
    },
    instruments: [
        {
            instrumentId: 'synthetic-1',
            asOf: '2026-12-31T00:00:00.000Z',
            source: {
                sourceName: 'Synthetic caller filing extract',
                sourceTimestamp: '2026-12-15T00:00:00.000Z',
            },
            // Debt/equity exactly 0.5 (boundary pass); ROE 0.2.
            financials: { totalDebtPaise: 250_000, equityPaise: 500_000, netProfitPaise: 100_000 },
        },
        {
            instrumentId: 'synthetic-sparse',
            asOf: '2026-12-31T00:00:00.000Z',
            source: {
                sourceName: 'Synthetic caller filing extract',
                sourceTimestamp: '2026-12-15T00:00:00.000Z',
            },
            financials: { equityPaise: 500_000 },
        },
    ],
};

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

describe('research screen explainability boundary (WP30-13)', () => {
    it('explains caller-supplied instruments; missing stays missing', async () => {
        const result = await explainResearchScreen(BODY);
        expect(result.advisoryOnly).toBe(true);
        expect(result.screenReports).toHaveLength(2);
        expect(result.screenReports[0].outcome).toBe('all-criteria-pass');
        expect(result.screenReports[0].criteria[0]).toMatchObject({
            actualValue: 0.5,
            threshold: 0.5,
            status: 'pass',
        });
        expect(result.screenReports[1].outcome).toBe('incomplete-missing-data');
        expect(result.screenReports[1].criteria[0].actualValue).toBeNull();
        expect(result.screenReports[1].criteria[0].missingInputs).toEqual(['totalDebtPaise']);
    });

    it('refuses extra keys, an empty universe and unsupported criteria', async () => {
        await expect(explainResearchScreen({ ...BODY, universe: 'nifty' })).rejects.toThrow(
            /exactly these keys/i,
        );
        await expect(
            explainResearchScreen({ criteriaSet: BODY.criteriaSet, instruments: [] }),
        ).rejects.toThrow(/no universe is invented/i);
        await expect(
            explainResearchScreen({
                criteriaSet: {
                    id: 'bad',
                    version: 1,
                    criteria: [
                        {
                            id: 'pledge',
                            metric: 'promoter-pledge',
                            operator: 'at-most',
                            threshold: 0.1,
                        },
                    ],
                },
                instruments: BODY.instruments,
            }),
        ).rejects.toThrow(/not supported/i);
    });

    it('is reachable over the local research API and refuses bad bodies', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-screen-'));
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
            fetch(`${origin}/api/v1/research/screen-explainability`, {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
            });

        const ok = await post(BODY);
        expect(ok.status).toBe(200);
        const okBody = await ok.json();
        expect(okBody.advisoryOnly).toBe(true);
        expect(okBody.screenReports[0].criteriaVersion).toBe(1);
        expect(okBody.screenReports[1].criteria[0].status).toBe('missing');

        const bad = await post({ criteriaSet: BODY.criteriaSet, instruments: [] });
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toMatch(/no universe is invented/i);

        const wrongType = await post(BODY, { 'Content-Type': 'text/plain' });
        expect(wrongType.status).toBe(415);
    });
});
