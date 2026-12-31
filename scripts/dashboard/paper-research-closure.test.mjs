/* global fetch */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createPaperPortfolio } from '../../packages/backtesting/dist/index.js';
import {
    DEC1,
    DEC2,
    DEC3,
    DEC4,
    syntheticCalendar,
    syntheticConfiguration,
    syntheticDataset,
    syntheticUniverse,
    ZERO_ASSUMPTIONS,
} from './backtesting-run-fixture.mjs';
import {
    buildPaperPortfolioConfiguration,
    createPaperPortfolioStore,
    restorePaperPortfolios,
} from './paper-portfolio.mjs';
import {
    createPaperPortfolioStateFile,
    parsePaperPortfolioState,
} from './paper-portfolio-persistence.mjs';
import { createResearchWatchlistStore } from './research-provenance.mjs';
import { createDashboardServer } from './serve.mjs';

// Synthetic fixtures only; no live market data, no broker, live
// trading disabled throughout.
const ZERO_TAX = {
    buyBasisPoints: 0,
    sellBasisPoints: 0,
    description: 'Synthetic explicit-zero tax; no rate assumed.',
};
const loadDataset = async (id, version) => {
    if (id === 'dataset-1' && version === 1) return syntheticDataset();
    throw new RangeError('Backtest dataset version was not found.');
};
const createRequest = (overrides = {}) => ({
    paperAccountId: 'paper-1',
    initialCapitalMinorUnits: 1_000_000,
    configuration: syntheticConfiguration(),
    universe: syntheticUniverse(),
    calendar: syntheticCalendar(),
    datasetSelections: [{ id: 'dataset-1', version: 1 }],
    decisionTimes: [DEC1, DEC2, DEC3, DEC4],
    executionAssumptions: { ...ZERO_ASSUMPTIONS },
    taxConfiguration: { ...ZERO_TAX },
    riskLimits: { maxOrderValueMinorUnits: 200_000, maxOpenOrders: 5 },
    ...overrides,
});
const strategyDefinition = {
    id: 'synthetic-momentum',
    version: '1',
    interval: '1d',
    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
    sizing: { mode: 'fixed-quantity', quantity: 5 },
    exitOnRuleFalse: 'sell-all',
};

const temporaryDirectories = [];
const servers = [];
async function tempDir() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-closure-c-'));
    temporaryDirectories.push(directory);
    return directory;
}
afterEach(async () => {
    await Promise.all(
        servers.splice(0).map(
            (server) =>
                new Promise((resolve) => {
                    server.close(() => resolve());
                }),
        ),
    );
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

function persistentStore(stateFile) {
    return createPaperPortfolioStore(
        (configuration) => Promise.resolve(createPaperPortfolio(configuration)),
        { persist: (state) => stateFile.persist(state) },
    );
}

describe('paper persistence across restart (closure P1)', () => {
    it('restores cash, positions, orders, risk state and audit events by replay', async () => {
        const directory = await tempDir();
        const stateFile = createPaperPortfolioStateFile(join(directory, 'paper.json'));
        const store = persistentStore(stateFile);
        const request = createRequest();
        await store.create(await buildPaperPortfolioConfiguration(request, loadDataset), request);
        // Risk-refused attempt (reference value 100 x 10,000 > cap).
        expect(() =>
            store.placeOrder('paper-1', {
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 100,
                placedAt: DEC1,
            }),
        ).toThrow(/order-value-limit/);
        store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        store.advanceTo('paper-1', DEC2);
        store.pause('paper-1', DEC2, 'Synthetic pause before restart.');
        const before = store.report('paper-1');
        const riskBefore = store.risk('paper-1');

        // Simulated restart: brand-new store, state only from disk.
        const restoredStore = persistentStore(stateFile);
        const restored = await restorePaperPortfolios(restoredStore, stateFile.load(), loadDataset);
        expect(restored).toEqual(['paper-1']);
        expect(restoredStore.report('paper-1')).toEqual(before);
        expect(restoredStore.risk('paper-1')).toEqual(riskBefore);
        expect(restoredStore.risk('paper-1').tradingControl.tradingState).toBe('paused');
        expect(restoredStore.report('paper-1').events.map((e) => e.kind)).toContain(
            'order-risk-rejected',
        );
        // Paused state still gates buys after restart; resume works.
        expect(() =>
            restoredStore.placeOrder('paper-1', {
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: DEC3,
            }),
        ).toThrow(/trading-paused/);
        restoredStore.resume('paper-1', DEC3, 'Synthetic resume after restart.');
        expect(restoredStore.risk('paper-1').tradingControl.tradingState).toBe('active');
    });

    it('tampered state file fails closed instead of discarding accounts', async () => {
        const directory = await tempDir();
        const path = join(directory, 'paper.json');
        const stateFile = createPaperPortfolioStateFile(path);
        const store = persistentStore(stateFile);
        const request = createRequest();
        await store.create(await buildPaperPortfolioConfiguration(request, loadDataset), request);
        const raw = await readFile(path, 'utf8');
        await writeFile(path, raw.replace('paper-1', 'paper-9'), 'utf8');
        expect(() => stateFile.load()).toThrow(/checksum mismatch/);
        expect(() =>
            parsePaperPortfolioState('{"version":99,"accounts":[],"checksum":"x"}'),
        ).toThrow(/not supported/);
    });

    it('strategy signals persist and replay without duplicating orders', async () => {
        const directory = await tempDir();
        const stateFile = createPaperPortfolioStateFile(join(directory, 'paper.json'));
        const store = persistentStore(stateFile);
        const request = createRequest();
        await store.create(await buildPaperPortfolioConfiguration(request, loadDataset), request);
        const result = store.strategySignals('paper-1', strategyDefinition, DEC2);
        expect(result.orders).toHaveLength(1);
        const restoredStore = persistentStore(stateFile);
        await restorePaperPortfolios(restoredStore, stateFile.load(), loadDataset);
        expect(restoredStore.report('paper-1').orders).toHaveLength(1);
        expect(restoredStore.report('paper-1')).toEqual(store.report('paper-1'));
    });
});

describe('paper + research server routes (closure P1)', () => {
    async function startOrigin() {
        const directory = await tempDir();
        const root = join(directory, 'public');
        await mkdir(root);
        await writeFile(
            join(root, 'index.html'),
            '<!doctype html><title>Local PFO</title>',
            'utf8',
        );
        const workspace = {
            listDatasets: () => [{ id: 'dataset-1', version: 1 }],
            checkIntegrity: async () => ({ ok: true }),
            importCsv: async () => ({}),
            loadDataset,
            close: () => {},
        };
        const stateFile = createPaperPortfolioStateFile(join(directory, 'paper.json'));
        const server = createDashboardServer(root, {
            backtestWorkspace: workspace,
            paperPortfolioStore: persistentStore(stateFile),
            paperPortfolioStateFile: stateFile,
            researchWatchlistStore: createResearchWatchlistStore(join(directory, 'watchlist.json')),
        });
        servers.push(server);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        return `http://127.0.0.1:${server.address().port}`;
    }
    const post = (origin, path, body) =>
        fetch(`${origin}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

    it('risk limits, pause/kill/assessment and strategy signals are reachable', async () => {
        const origin = await startOrigin();
        const created = await post(origin, '/api/v1/backtesting/paper-portfolios', createRequest());
        expect(created.status).toBe(201);

        const signals = await post(
            origin,
            '/api/v1/backtesting/paper-portfolios/paper-1/strategy-signals',
            { definition: strategyDefinition, decisionAt: DEC2 },
        );
        expect(signals.status).toBe(201);
        const signalsBody = await signals.json();
        expect(signalsBody.liveTradingEnabled).toBe(false);
        expect(signalsBody.strategySignals.orders).toHaveLength(1);

        const risk = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/paper-1/risk`);
        expect(risk.status).toBe(200);
        const riskBody = await risk.json();
        expect(riskBody.paperRisk.tradingControl.tradingState).toBe('active');
        expect(riskBody.paperRisk.assessment.openOrderCount).toBe(1);
        expect(riskBody.paperRisk.liveTradingEnabled).toBe(false);

        const paused = await post(origin, '/api/v1/backtesting/paper-portfolios/paper-1/pause', {
            at: DEC2,
            reason: 'Synthetic route pause.',
        });
        expect(paused.status).toBe(200);
        expect((await paused.json()).tradingControl.tradingState).toBe('paused');

        const killed = await post(
            origin,
            '/api/v1/backtesting/paper-portfolios/paper-1/kill-switch',
            {
                at: DEC2,
                reason: 'Synthetic route kill switch.',
            },
        );
        expect(killed.status).toBe(200);
        const killedBody = await killed.json();
        expect(killedBody.tradingControl.tradingState).toBe('kill-switch');
        expect(killedBody.tradingControl.cancelledOrderIds).toHaveLength(1);

        const refused = await post(origin, '/api/v1/backtesting/paper-portfolios/paper-1/orders', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 1,
            placedAt: DEC3,
        });
        expect(refused.status).toBe(400);
        expect((await refused.json()).error).toMatch(/kill-switch/);

        const reset = await post(
            origin,
            '/api/v1/backtesting/paper-portfolios/paper-1/reset-kill-switch',
            {
                at: DEC3,
                reason: 'Synthetic route reset.',
            },
        );
        expect(reset.status).toBe(200);
        expect((await reset.json()).tradingControl.tradingState).toBe('active');
    });

    it('source adapters, provenance assessment and thesis/watchlist are reachable', async () => {
        const origin = await startOrigin();
        const uploaded = await post(origin, '/api/v1/research/source-documents', {
            adapter: 'owner-document',
            document: {
                id: 'doc-1',
                sourceLabel: 'Owner upload',
                publishedAt: '2026-01-15T00:00:00.000Z',
                title: 'Synthetic Industries update',
                body: 'Synthetic Industries reported revenue of ₹100 crore.',
            },
        });
        expect(uploaded.status).toBe(201);
        const documents = (await uploaded.json()).documents;
        expect(documents[0].sourceKind).toBe('owner-provided');

        const scraped = await post(origin, '/api/v1/research/source-documents', {
            adapter: 'scraped-web',
            document: {},
        });
        expect(scraped.status).toBe(400);

        const assessed = await post(origin, '/api/v1/research/provenance-assessment', {
            documents,
            instrumentMappings: [
                {
                    instrumentId: 'instrument-1',
                    ticker: 'SYN',
                    companyName: 'Synthetic Industries',
                    aliases: [],
                },
            ],
            policy: { asOf: '2026-01-20T00:00:00.000Z', maxAgeDays: 30, expectedCurrency: 'INR' },
        });
        expect(assessed.status).toBe(200);
        const assessment = (await assessed.json()).provenanceAssessment;
        expect(assessment.documents[0].instrumentIds).toEqual(['instrument-1']);
        expect(assessment.documents[0].freshness).toBe('fresh');

        const reason = {
            statement: 'Watching synthetic disclosure quality.',
            attribution: {
                kind: 'user-assumption',
                sourceName: 'Owner',
                sourceDate: '2026-01-20',
            },
            evidenceIds: [],
        };
        const added = await post(origin, '/api/v1/research/watchlist/entries', {
            id: 'watch-1',
            instrumentId: 'instrument-1',
            name: 'Synthetic Industries',
            addedAt: '2026-01-20T00:00:00.000Z',
            addedBy: 'owner',
            reason,
            nextReviewAt: '2026-02-20T00:00:00.000Z',
        });
        expect(added.status).toBe(201);

        const thesis = await post(
            origin,
            '/api/v1/research/watchlist/entries/watch-1/thesis-revisions',
            {
                recordedAt: '2026-01-20T01:00:00.000Z',
                recordedBy: 'owner',
                changeNote: 'Initial synthetic thesis.',
                thesis: {
                    subjectName: 'Synthetic Industries',
                    asOf: '2026-01-20T00:00:00.000Z',
                    strengths: [
                        {
                            statement: 'Revenue was ₹100 crore in the uploaded update.',
                            attribution: {
                                kind: 'verified-fact',
                                sourceName: 'Owner upload',
                                sourceUrl: 'local://doc-1',
                                sourceDate: '2026-01-15',
                            },
                            evidenceIds: ['doc-1'],
                        },
                    ],
                    risks: [],
                    openQuestions: [],
                    missingInformation: [],
                    assumptions: ['Synthetic fixture only.'],
                },
            },
        );
        expect(thesis.status).toBe(201);
        const watchlist = (await thesis.json()).watchlist;
        expect(watchlist.entries[0].thesisRevisions).toHaveLength(1);
        expect(watchlist.entries[0].thesisRevisions[0].thesis.evidenceStrength).toBe('limited');

        const summary = await post(origin, '/api/v1/research/watchlist/summary', {
            now: '2026-01-21T00:00:00.000Z',
            maxThesisAgeDays: 30,
        });
        expect(summary.status).toBe(200);
        expect((await summary.json()).watchlistSummary.entries[0].status).toBe('fresh');
        const path = '/api/v1/research/watchlist/entries/watch-1/';
        const archived = await post(origin, path + 'archive', {
            archivedAt: '2026-01-22T00:00:00.000Z', archiveReason: 'Synthetic closure',
        });
        expect(archived.status).toBe(201);
        expect((await archived.json()).watchlist.entries[0].thesisRevisions)
            .toEqual(watchlist.entries[0].thesisRevisions);
        const refused = await post(origin, path + 'thesis-revisions', {
            recordedAt: '2026-01-23T00:00:00.000Z', recordedBy: 'owner', changeNote: 'Synthetic edit',
            thesis: watchlist.entries[0].thesisRevisions[0].thesis,
        });
        expect(refused.status).toBe(400);

    });
});
