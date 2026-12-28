import { describe, expect, it } from 'vitest';

import { createPaperPortfolio } from '../../packages/backtesting/dist/index.js';
import {
    DEC1,
    DEC2,
    DEC3,
    syntheticCalendar,
    syntheticConfiguration,
    syntheticDataset,
    syntheticUniverse,
    ZERO_ASSUMPTIONS,
} from './backtesting-run-fixture.mjs';
import {
    buildPaperPortfolioConfiguration,
    createPaperPortfolioStore,
    validateConsolidatedExportFormat,
    validateConsolidatedFamilyRequest,
    validatePaperAdvanceInput,
    validatePaperCancelInput,
    validatePaperOrderInput,
} from './paper-portfolio.mjs';

// Synthetic fixtures only; no live market data. Prices are synthetic INR
// values. The scenario mirrors the run fixture (EXEC-001 shape): buy 10
// shares at the first decision, sell 10 at the third, zero costs and
// zero tax. Hand-calculated through the real PaperPortfolio: buy fills
// at the 2026-01-02 open (INR 100) -> cash INR 9,000, holdings 10,
// valued at the 2026-01-02 close (INR 110) -> portfolio INR 10,100,
// total return +1%; sell fills at the 2026-01-04 open (INR 90) ->
// cash INR 9,900, holdings 0, total return -1%.
const ZERO_TAX = {
    buyBasisPoints: 0,
    sellBasisPoints: 0,
    description:
        'Synthetic test tax configuration: explicit zero on buys and sells; no capital-gains tax modelled.',
};

const loadDataset = async (id, version) => {
    if (id === 'dataset-1' && version === 1) return syntheticDataset();
    throw new RangeError('Backtest dataset version was not found.');
};

function syntheticCreateRequest(overrides = {}) {
    return {
        paperAccountId: 'paper-1',
        initialCapitalMinorUnits: 1_000_000,
        configuration: syntheticConfiguration(),
        universe: syntheticUniverse(),
        calendar: syntheticCalendar(),
        datasetSelections: [{ id: 'dataset-1', version: 1 }],
        decisionTimes: [DEC1, DEC2, DEC3, '2026-01-04T10:05:00.000Z'],
        executionAssumptions: { ...ZERO_ASSUMPTIONS },
        taxConfiguration: { ...ZERO_TAX },
        ...overrides,
    };
}

function createStore() {
    return createPaperPortfolioStore((configuration) =>
        Promise.resolve(createPaperPortfolio(configuration)),
    );
}

describe('paper portfolio request boundary', () => {
    it('builds a paper configuration with a server-derived strategy and runs the real account', async () => {
        const configuration = await buildPaperPortfolioConfiguration(
            syntheticCreateRequest(),
            loadDataset,
        );
        expect(configuration.paperAccountId).toBe('paper-1');
        expect(configuration.runConfiguration.strategy.id).toBe('paper-portfolio');
        expect(configuration.runConfiguration.strategy.version).toBe('1');
        expect(configuration.runConfiguration.strategy.implementationDigest).toMatch(
            /^[0-9a-f]{64}$/u,
        );
        expect(configuration.runConfiguration.strategy.parametersDigest).toMatch(/^[0-9a-f]{64}$/u);
        expect(configuration.taxConfiguration).toEqual(ZERO_TAX);

        const store = createStore();
        const portfolio = await store.create(configuration);
        portfolio.placeOrder({
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        portfolio.advanceTo(DEC2);
        const report = portfolio.getReport();
        expect(report.cashMinorUnits).toBe(900_000);
        expect(report.portfolioValueMinorUnits).toBe(1_010_000);
        expect(report.totalReturn).toBeCloseTo(0.01, 10);
        expect(report.realizedPnlMinorUnits).toBe(0);
        expect(report.unrealizedPnlMinorUnits).toBe(10_000);
        expect(report.xirr).not.toBeNull();
        expect(Number.isFinite(report.xirr)).toBe(true);
        expect(report.xirr).toBeGreaterThan(0);
        expect(report.xirrUnavailableReason).toBeNull();
        // The valuation path only rises (1,000,000 -> 1,010,000), so the
        // maximum drawdown is zero, not unavailable.
        expect(report.maxDrawdown).toBe(0);
        expect(report.maxDrawdownUnavailableReason).toBeNull();
        // Identity: value - initial = realised + unrealised - fees - taxes.
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits,
        );
        expect(report.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(report.limitations.join(' ')).toContain('isolated in-memory simulated account');
    });

    it('rejects caller-supplied strategy, non-INR currency, capital mismatch and missing tax, and reports unknown datasets as 404', async () => {
        const withStrategy = syntheticCreateRequest();
        withStrategy.configuration = {
            ...withStrategy.configuration,
            strategy: {
                id: 'custom',
                version: '1',
                implementationDigest: 'a'.repeat(64),
                parametersDigest: 'a'.repeat(64),
            },
        };
        await expect(
            buildPaperPortfolioConfiguration(withStrategy, loadDataset),
        ).rejects.toMatchObject({
            statusCode: 400,
        });

        const nonInr = syntheticCreateRequest({
            configuration: syntheticConfiguration({ currency: 'USD' }),
        });
        await expect(buildPaperPortfolioConfiguration(nonInr, loadDataset)).rejects.toMatchObject({
            statusCode: 400,
        });

        const mismatch = syntheticCreateRequest({ initialCapitalMinorUnits: 999_999 });
        await expect(buildPaperPortfolioConfiguration(mismatch, loadDataset)).rejects.toMatchObject(
            {
                statusCode: 400,
            },
        );

        const withoutTax = syntheticCreateRequest();
        delete withoutTax.taxConfiguration;
        await expect(
            buildPaperPortfolioConfiguration(withoutTax, loadDataset),
        ).rejects.toMatchObject({
            statusCode: 400,
        });

        const unknownKey = syntheticCreateRequest({ realLedger: { accountId: 'real-1' } });
        await expect(
            buildPaperPortfolioConfiguration(unknownKey, loadDataset),
        ).rejects.toMatchObject({
            statusCode: 400,
        });

        const unknownDataset = syntheticCreateRequest();
        unknownDataset.datasetSelections = [{ id: 'dataset-missing', version: 1 }];
        unknownDataset.configuration = syntheticConfiguration({ datasetIds: ['dataset-missing'] });
        await expect(
            buildPaperPortfolioConfiguration(unknownDataset, loadDataset),
        ).rejects.toMatchObject({
            statusCode: 404,
        });

        const badId = syntheticCreateRequest({ paperAccountId: 'paper/1' });
        await expect(buildPaperPortfolioConfiguration(badId, loadDataset)).rejects.toMatchObject({
            statusCode: 400,
        });
    });

    it('keeps paper accounts in memory only: duplicate ids conflict, unknown ids are 404, and orders cancel before they fill', async () => {
        const store = createStore();
        const configuration = await buildPaperPortfolioConfiguration(
            syntheticCreateRequest(),
            loadDataset,
        );
        await store.create(configuration);
        await expect(store.create(configuration)).rejects.toMatchObject({ statusCode: 409 });
        expect(() => store.get('paper-missing')).toThrow(/was not found/);
        expect(() => store.report('paper-missing')).toThrow(/was not found/);
        expect(store.list()).toEqual([
            {
                paperAccountId: 'paper-1',
                asOf: '2026-01-01T00:00:00.000Z',
                cashMinorUnits: 1_000_000,
                holdingsValueMinorUnits: 0,
                portfolioValueMinorUnits: 1_000_000,
                valuationBreakdown: expect.objectContaining({
                    methodology:
                        'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
                    cashMinorUnits: 1_000_000,
                    holdingsValueMinorUnits: 0,
                    isVerifiedMarketPrice: false,
                }),
                positionCount: 0,
                openOrderIds: [],
            },
        ]);

        const placed = store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        expect(placed).toMatchObject({ id: 'paper-order-1', status: 'open' });
        // Cancel after placement (10:05) but before the fill session opens
        // (2026-01-02T00:00:00.000Z): the order can never fill.
        const cancelled = store.cancelOrder('paper-1', 'paper-order-1', '2026-01-01T12:00:00.000Z');
        expect(cancelled.status).toBe('cancelled');
        const snapshot = store.advanceTo('paper-1', DEC2);
        expect(snapshot.cashMinorUnits).toBe(1_000_000);
        expect(snapshot.positions).toEqual([]);
        expect(store.report('paper-1').fills).toEqual([]);
        expect(store.report('paper-1').orders).toHaveLength(1);
    });

    it('settles a sell after the buy and reports the -1% total return with XIRR', async () => {
        const store = createStore();
        const configuration = await buildPaperPortfolioConfiguration(
            syntheticCreateRequest(),
            loadDataset,
        );
        await store.create(configuration);
        store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'sell',
            quantity: 10,
            placedAt: DEC3,
        });
        store.advanceTo('paper-1', '2026-01-04T10:05:00.000Z');
        const report = store.report('paper-1');
        expect(report.cashMinorUnits).toBe(990_000);
        expect(report.portfolioValueMinorUnits).toBe(990_000);
        expect(report.totalReturn).toBeCloseTo(-0.01, 10);
        expect(report.realizedPnlMinorUnits).toBe(-10_000);
        expect(report.unrealizedPnlMinorUnits).toBe(0);
        expect(report.fills).toHaveLength(2);
        expect(report.orders.map((order) => order.status)).toEqual(['filled', 'filled']);
        expect(report.xirr).not.toBeNull();
        expect(report.xirr).toBeLessThan(0);
        expect(report.xirrUnavailableReason).toBeNull();
    });

    it('validates order, cancel and advance action bodies fail-closed', () => {
        expect(() =>
            validatePaperOrderInput({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 0,
                placedAt: DEC1,
            }),
        ).toThrow(/positive safe integer/);
        expect(() =>
            validatePaperOrderInput({
                instrumentId: 'instrument-1',
                side: 'hold',
                quantity: 1,
                placedAt: DEC1,
            }),
        ).toThrow(/buy or sell/);
        expect(() =>
            validatePaperOrderInput({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: 'not a date',
            }),
        ).toThrow(/canonical UTC ISO-8601/);
        expect(() =>
            validatePaperOrderInput({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 1,
                placedAt: DEC1,
                price: 100,
            }),
        ).toThrow(/exactly these keys/);
        expect(() => validatePaperCancelInput({ orderId: 'paper-order-1' })).toThrow(
            /exactly these keys/,
        );
        expect(() => validatePaperCancelInput({ orderId: '', cancelledAt: DEC1 })).toThrow(
            /non-empty string/,
        );
        expect(() => validatePaperAdvanceInput({})).toThrow(/exactly these keys/);
        expect(() => validatePaperAdvanceInput({ target: 'tomorrow' })).toThrow(
            /canonical UTC ISO-8601/,
        );
        expect(validatePaperAdvanceInput({ target: DEC2 })).toEqual({ target: DEC2 });
    });

    it('consolidates two paper accounts and combines one with a real-ledger summary', async () => {
        // Hand-calculated (same figures as the library tests):
        // paper-1 buy 10 @100 → cash 900000, holding 10x11000=110000, total 1010000.
        // paper-2 buy 5 @100 → cash 950000, holding 5x11000=55000, total 1005000.
        // Paper family: cash 1850000, holdings 165000, total 2015000, net gain 15000.
        // Real summary (major units): cost 960, value 1280, realised 560,
        // unrealised 320, dividends 25, interest 3, fees 10, taxes 5, cash 10000.
        // Paper-1 + real family: cash 1900000, holdings 238000, total 2138000, net 99300.
        const realSummary = {
            currency: 'INR',
            asOfDate: '2026-03-31T23:59:59.999Z',
            costBasis: 960,
            marketValue: 1280,
            realizedGain: 560,
            unrealizedGain: 320,
            dividendIncome: 25,
            interestIncome: 3,
            fees: 10,
            taxes: 5,
            cash: { status: 'available', balance: 10000, reason: null },
            performance: { status: 'available', xirr: 0.05, reason: null },
            topHoldings: [
                {
                    instrumentName: 'Example equity',
                    accountName: 'Brokerage',
                    instrumentType: 'Equity',
                    quantity: 8,
                    marketValue: 1280,
                    unrealizedGain: 320,
                },
            ],
            unvaluedHoldings: [],
        };
        const store = createStore();
        const first = await buildPaperPortfolioConfiguration(
            syntheticCreateRequest(),
            loadDataset,
        );
        await store.create(first);
        const second = await buildPaperPortfolioConfiguration(
            syntheticCreateRequest({ paperAccountId: 'paper-2' }),
            loadDataset,
        );
        await store.create(second);
        store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        store.placeOrder('paper-2', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 5,
            placedAt: DEC1,
        });
        store.advanceTo('paper-1', DEC2);
        store.advanceTo('paper-2', DEC2);

        const paperFamily = await store.consolidated();
        expect(paperFamily.currencies).toHaveLength(1);
        expect(paperFamily.currencies[0]).toMatchObject({
            currency: 'INR',
            accountCount: 2,
            cashMinorUnits: 1_850_000,
            holdingsValueMinorUnits: 165_000,
            costBasisMinorUnits: 150_000,
            netGainMinorUnits: 15_000,
            totalValueMinorUnits: 2_015_000,
        });
        expect(paperFamily.currencies[0].xirr).toBeNull();
        expect(paperFamily.currencies[0].xirrUnavailableReason).toContain('Family XIRR is not computed');

        const combined = await store.consolidatedWithReal(['paper-1'], [realSummary]);
        expect(combined.currencies).toHaveLength(1);
        expect(combined.currencies[0]).toMatchObject({
            currency: 'INR',
            accountCount: 2,
            cashMinorUnits: 1_900_000,
            holdingsValueMinorUnits: 238_000,
            costBasisMinorUnits: 196_000,
            realizedPnlMinorUnits: 56_000,
            netGainMinorUnits: 99_300,
            totalValueMinorUnits: 2_138_000,
        });
        expect(combined.currencies[0].accounts.map((account) => account.kind).sort()).toEqual([
            'paper',
            'real',
        ]);

        await expect(store.consolidatedWithReal(['paper-missing'], [])).rejects.toMatchObject({
            statusCode: 404,
        });
        const emptyStore = createStore();
        await expect(emptyStore.consolidated()).rejects.toThrow(/at least one account/);
    });

    it('splits a real-ledger summary with a per-account breakdown into one entry per real account', async () => {
        // Same real figures as the test above, with the breakdown the
        // overview produces: Brokerage holds the equity (8 @ 160,
        // value 1280, unrealised 320, cost 960) with INR 6000 cash,
        // and ISA is cash-only with INR 4000. Family totals are
        // unchanged by the split: cash 1900000, holdings 238000,
        // total 2138000, net 99300.
        const realSummaryWithAccounts = {
            currency: 'INR',
            asOfDate: '2026-03-31T23:59:59.999Z',
            costBasis: 960,
            marketValue: 1280,
            realizedGain: 560,
            unrealizedGain: 320,
            dividendIncome: 25,
            interestIncome: 3,
            fees: 10,
            taxes: 5,
            cash: { status: 'available', balance: 10000, reason: null },
            performance: { status: 'available', xirr: 0.05, reason: null },
            topHoldings: [
                {
                    instrumentName: 'Example equity',
                    accountId: 'a1',
                    accountName: 'Brokerage',
                    instrumentType: 'Equity',
                    quantity: 8,
                    marketValue: 1280,
                    unrealizedGain: 320,
                },
            ],
            unvaluedHoldings: [],
            accounts: [
                {
                    accountId: 'a1',
                    accountName: 'Brokerage',
                    costBasis: 960,
                    marketValue: 1280,
                    realizedGain: 560,
                    unrealizedGain: 320,
                    dividendIncome: 25,
                    interestIncome: 3,
                    fees: 10,
                    taxes: 5,
                    cash: { status: 'available', balance: 6000, reason: null },
                    topHoldings: [
                        {
                            instrumentName: 'Example equity',
                            accountId: 'a1',
                            accountName: 'Brokerage',
                            instrumentType: 'Equity',
                            quantity: 8,
                            marketValue: 1280,
                            unrealizedGain: 320,
                        },
                    ],
                    unvaluedHoldings: [],
                },
                {
                    accountId: 'a2',
                    accountName: 'ISA',
                    costBasis: 0,
                    marketValue: 0,
                    realizedGain: 0,
                    unrealizedGain: 0,
                    dividendIncome: 0,
                    interestIncome: 0,
                    fees: 0,
                    taxes: 0,
                    cash: { status: 'available', balance: 4000, reason: null },
                    topHoldings: [],
                    unvaluedHoldings: [],
                },
            ],
        };
        const store = createStore();
        const first = await buildPaperPortfolioConfiguration(syntheticCreateRequest(), loadDataset);
        await store.create(first);
        store.placeOrder('paper-1', {
            instrumentId: 'instrument-1',
            side: 'buy',
            quantity: 10,
            placedAt: DEC1,
        });
        store.advanceTo('paper-1', DEC2);
        const combined = await store.consolidatedWithReal(['paper-1'], [realSummaryWithAccounts]);
        expect(combined.currencies).toHaveLength(1);
        const family = combined.currencies[0];
        expect(family).toMatchObject({
            currency: 'INR',
            accountCount: 3,
            cashMinorUnits: 1_900_000,
            holdingsValueMinorUnits: 238_000,
            costBasisMinorUnits: 196_000,
            realizedPnlMinorUnits: 56_000,
            netGainMinorUnits: 99_300,
            totalValueMinorUnits: 2_138_000,
        });
        expect(family.accounts.map((account) => account.accountId).sort()).toEqual([
            'paper-1',
            'real-ledger:INR:a1',
            'real-ledger:INR:a2',
        ]);
        const brokerage = family.accounts.find(
            (account) => account.accountId === 'real-ledger:INR:a1',
        );
        expect(brokerage).toMatchObject({
            accountName: 'Brokerage',
            kind: 'real',
            cashMinorUnits: 600_000,
            totalValueMinorUnits: 728_000,
        });
        const isa = family.accounts.find((account) => account.accountId === 'real-ledger:INR:a2');
        expect(isa).toMatchObject({
            accountName: 'ISA',
            kind: 'real',
            cashMinorUnits: 400_000,
            totalValueMinorUnits: 400_000,
        });
    });

    it('validates consolidated family request bodies fail-closed', () => {
        expect(() =>
            validateConsolidatedFamilyRequest({ paperAccountIds: 'paper-1' }),
        ).toThrow(/must be an array/);
        expect(() =>
            validateConsolidatedFamilyRequest({ paperAccountIds: ['paper-1', 'paper-1'] }),
        ).toThrow(/must be unique/);
        expect(() =>
            validateConsolidatedFamilyRequest({ realLedgerCurrencies: {} }),
        ).toThrow(/must be an array/);
        expect(() => validateConsolidatedFamilyRequest({ format: 'pdf' })).toThrow(
            /must be 'json', 'html' or 'csv'/,
        );
        expect(() => validateConsolidatedFamilyRequest({ unknown: true })).toThrow(
            /unknown field/,
        );
        expect(validateConsolidatedFamilyRequest({})).toEqual({
            paperAccountIds: undefined,
            realLedgerCurrencies: [],
            format: 'json',
        });
        expect(validateConsolidatedExportFormat('html')).toBe('html');
        expect(() => validateConsolidatedExportFormat('json')).toThrow(/must be 'html' or 'csv'/);
    });
});

describe('Day 10 hardening: paper store concurrency and capacity', () => {
    const stubPortfolio = (paperAccountId) => ({
        getSnapshot: () => ({
            paperAccountId,
            asOf: DEC1,
            cashMinorUnits: 0,
            portfolioValueMinorUnits: 0,
            positions: [],
            openOrderIds: [],
        }),
    });

    it('concurrent creates with the same id cannot overwrite each other', async () => {
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const store = createPaperPortfolioStore(async (configuration) => {
            await gate;
            return stubPortfolio(configuration.paperAccountId);
        });
        const first = store.create({ paperAccountId: 'paper-race' });
        await expect(store.create({ paperAccountId: 'paper-race' }))
            .rejects.toMatchObject({ statusCode: 409 });
        release();
        await first;
        expect(store.list()).toHaveLength(1);
        await expect(store.create({ paperAccountId: 'paper-race' }))
            .rejects.toMatchObject({ statusCode: 409 });
    });

    it('a failed creation releases the id reservation for retry', async () => {
        let attempts = 0;
        const store = createPaperPortfolioStore(async (configuration) => {
            attempts += 1;
            if (attempts === 1) throw new Error('synthetic creation failure');
            return stubPortfolio(configuration.paperAccountId);
        });
        await expect(store.create({ paperAccountId: 'paper-retry' })).rejects.toThrow(/synthetic/);
        await store.create({ paperAccountId: 'paper-retry' });
        expect(store.list()).toHaveLength(1);
    });

    it('caps in-memory paper portfolios per session', async () => {
        const { MAX_PAPER_PORTFOLIOS } = await import('./paper-portfolio.mjs');
        const store = createPaperPortfolioStore(async (configuration) =>
            stubPortfolio(configuration.paperAccountId));
        for (let index = 0; index < MAX_PAPER_PORTFOLIOS; index += 1) {
            await store.create({ paperAccountId: `paper-${index}` });
        }
        await expect(store.create({ paperAccountId: 'paper-overflow' }))
            .rejects.toMatchObject({ statusCode: 429 });
        expect(store.list()).toHaveLength(MAX_PAPER_PORTFOLIOS);
    });
});
