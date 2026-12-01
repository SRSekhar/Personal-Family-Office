import { describe, expect, it } from 'vitest';

import { runSimulation } from '../../packages/backtesting/dist/index.js';
import {
    buildBacktestRunInput,
    canonicalJson,
    runBacktestFromRequest,
    sha256Hex,
} from './backtesting-run.mjs';
import {
    CUTOFF,
    DEC1,
    DEC2,
    DEC3,
    DEC4,
    DIGEST,
    syntheticCalendar,
    syntheticConfiguration,
    syntheticDataset,
    syntheticRunRequest,
    syntheticUniverse,
    ZERO_ASSUMPTIONS,
} from './backtesting-run-fixture.mjs';

// Synthetic fixtures only; no live market data. Hand-calculated
// expectations mirror simulation.test.ts test 1 (buy 10 at DEC1 fills at
// the 2026-01-02 open of INR 100; sell 10 at DEC3 fills at the
// 2026-01-04 open of INR 90; final value 990,000 paise / INR 9,900).
const loadDataset = async (id, version) => {
    if (id === 'dataset-1' && version === 1) {
        return syntheticDataset();
    }
    throw new RangeError('Backtest dataset version was not found.');
};

describe('dashboard simulation-run request boundary', () => {
    it('builds a run input whose result matches runSimulation() with the same explicit orders', async () => {
        const input = await buildBacktestRunInput(syntheticRunRequest(), loadDataset);
        expect(input.strategy.id).toBe('explicit-orders');
        expect(input.strategy.version).toBe('1');
        expect(input.configuration.strategy.id).toBe('explicit-orders');
        expect(input.configuration.strategy.implementationDigest).toBe(
            input.strategy.implementationDigest,
        );
        expect(input.configuration.strategy.supportedIntervals).toEqual(['1d']);

        const viaRoute = runSimulation(input);
        expect(viaRoute.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(viaRoute.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(viaRoute.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(viaRoute.decisions[0].orders[0]).toMatchObject({
            status: 'filled',
            signalAt: DEC1,
            executionAt: '2026-01-02T00:00:00.000Z',
            executedPriceMinorUnits: 10000,
        });
        expect(viaRoute.decisions[3].cashMinorUnits).toBe(990_000);

        // The same orders through runSimulation() directly (scripted
        // strategy with the same intents) must produce identical metrics
        // and per-decision audit trails; only the strategy descriptor
        // differs, because the route derives it from the orders.
        const direct = runSimulation({
            configuration: {
                ...syntheticConfiguration(),
                strategy: {
                    id: 'strategy-1',
                    version: '1.0.0',
                    implementationDigest: DIGEST,
                    parametersDigest: DIGEST,
                    supportedIntervals: ['1d'],
                },
            },
            context: {
                datasets: [syntheticDataset()],
                universe: syntheticUniverse(),
                calendar: syntheticCalendar(),
            },
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy: {
                id: 'strategy-1',
                version: '1.0.0',
                implementationDigest: DIGEST,
                parametersDigest: DIGEST,
                evaluate: (view) => syntheticRunRequest().orders[view.decisionAt] ?? [],
            },
            executionAssumptions: ZERO_ASSUMPTIONS,
        });
        expect(viaRoute.metrics).toEqual(direct.metrics);
        expect(viaRoute.decisions).toEqual(direct.decisions);
        expect(viaRoute.limitations).toEqual(direct.limitations);
        expect(viaRoute.survivorshipBiasStatement).toBe(direct.survivorshipBiasStatement);
    });

    it('runs end to end through runBacktestFromRequest with deterministic digests', async () => {
        const first = await runBacktestFromRequest(syntheticRunRequest(), loadDataset);
        const second = await runBacktestFromRequest(syntheticRunRequest(), loadDataset);
        expect(first).toEqual(second);
        expect(first.runId).toBe('run-1');
        expect(first.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(first.corporateActionLimitation).toContain('Corporate actions are enforced from supplied evidence');
        expect(first.corporateActionLimitation).toContain('No policy adjusts a price');
        expect(first.limitations.join(' ')).toContain('Corporate actions');
        expect(first.survivorshipBiasStatement.length).toBeGreaterThan(0);
        expect(
            first.decisions.every((decision) => decision.survivorshipBiasStatement.length > 0),
        ).toBe(true);
    });

    it('derives strategy digests from the canonical orders JSON', () => {
        expect(sha256Hex(canonicalJson({ b: 1, a: { d: 2, c: 3 } }))).toBe(
            sha256Hex('{"a":{"c":3,"d":2},"b":1}'),
        );
    });

    it('rejects a caller-supplied strategy descriptor in the configuration', async () => {
        const request = syntheticRunRequest();
        request.configuration.strategy = {
            id: 'strategy-1',
            version: '1.0.0',
            implementationDigest: DIGEST,
            parametersDigest: DIGEST,
            supportedIntervals: ['1d'],
        };
        await expect(buildBacktestRunInput(request, loadDataset)).rejects.toThrow(
            /must not be supplied/,
        );
    });

    it('rejects extra top-level keys, including any filesystem-path field', async () => {
        const request = syntheticRunRequest();
        request.datasetPath = '/tmp/evil.csv';
        await expect(buildBacktestRunInput(request, loadDataset)).rejects.toThrow(
            /must contain exactly these keys/,
        );
        const withPathInConfig = syntheticRunRequest();
        withPathInConfig.configuration.filePath = '/tmp/evil.csv';
        await expect(buildBacktestRunInput(withPathInConfig, loadDataset)).rejects.toThrow(
            /must contain exactly these keys/,
        );
    });

    it('returns 404 for a dataset version that was never imported', async () => {
        const request = syntheticRunRequest();
        request.datasetSelections = [{ id: 'dataset-missing', version: 1 }];
        request.configuration.datasetIds = ['dataset-missing'];
        await expect(buildBacktestRunInput(request, loadDataset)).rejects.toMatchObject({
            statusCode: 404,
        });
    });

    it('rejects datasetIds that do not match the dataset selections', async () => {
        const request = syntheticRunRequest();
        request.configuration.datasetIds = ['dataset-1', 'dataset-1'];
        await expect(buildBacktestRunInput(request, loadDataset)).rejects.toThrow(
            /must list exactly the datasetSelections/,
        );
    });

    it('rejects non-INR currency, slippage mismatch and orders outside the decision times', async () => {
        const nonInr = syntheticRunRequest();
        nonInr.configuration.currency = 'USD';
        nonInr.configuration.initialCapital.currency = 'USD';
        await expect(buildBacktestRunInput(nonInr, loadDataset)).rejects.toThrow(/INR runs only/);

        const slippage = syntheticRunRequest();
        slippage.executionAssumptions = { ...ZERO_ASSUMPTIONS, slippageBasisPoints: 5 };
        await expect(buildBacktestRunInput(slippage, loadDataset)).rejects.toThrow(
            /does not match the run configuration/,
        );

        const outside = syntheticRunRequest();
        outside.orders = {
            '2026-01-05T10:05:00.000Z': [
                { instrumentId: 'instrument-1', side: 'buy', quantity: 1 },
            ],
        };
        await expect(buildBacktestRunInput(outside, loadDataset)).rejects.toThrow(
            /only list decision times/,
        );

        const unknownInstrument = syntheticRunRequest();
        unknownInstrument.orders = {
            [DEC1]: [{ instrumentId: 'instrument-9', side: 'buy', quantity: 1 }],
        };
        await expect(buildBacktestRunInput(unknownInstrument, loadDataset)).rejects.toThrow(
            /no selected dataset covers/,
        );
    });

    it('rejects non-increasing decision times and non-canonical timestamps', async () => {
        const request = syntheticRunRequest();
        request.decisionTimes = [DEC2, DEC1, DEC3, DEC4];
        await expect(buildBacktestRunInput(request, loadDataset)).rejects.toThrow(
            /strictly increasing/,
        );
        const sloppy = syntheticRunRequest();
        sloppy.decisionTimes = [DEC1, '2026-01-02 10:05:00', DEC3, DEC4];
        await expect(buildBacktestRunInput(sloppy, loadDataset)).rejects.toThrow(
            /canonical UTC ISO-8601/,
        );
    });

    it('rejects an unreviewed-license dataset through the run-configuration validator', async () => {
        const unreviewed = syntheticDataset();
        unreviewed.source = { ...unreviewed.source, licenseStatus: 'unreviewed' };
        const loadUnreviewed = async () => unreviewed;
        await expect(buildBacktestRunInput(syntheticRunRequest(), loadUnreviewed)).rejects.toThrow(
            /license must be reviewed/,
        );
    });

    it('exposes the run cutoff in the result for reproducibility', async () => {
        const result = await runBacktestFromRequest(syntheticRunRequest(), loadDataset);
        expect(result.recordedAtCutoff).toBe(CUTOFF);
        expect(result.executionTiming).toBe('next-bar-open');
        expect(result.currency).toBe('INR');
    });

    it('runs a validated strategy definition: close-above-previous-close buys and sells on the synthetic bars', async () => {
        // Closes 100, 110, 90, 120. DEC1 has one visible bar, so no
        // order. DEC2: 110 above 100, buy 10 fills DEC3 open 110
        // (cash 890,000). DEC3: 90 below 110, sell-all 10 fills DEC4
        // open 90 (cash 980,000). DEC4: 120 above 90, buy 10 is
        // pending after the last decision, so the final value stays
        // 980,000 paise.
        const definition = {
            id: 'strategy-ma-2',
            version: '1.0.0',
            interval: '1d',
            rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
            sizing: { mode: 'fixed-quantity', quantity: 10 },
            exitOnRuleFalse: 'sell-all',
        };
        const request = syntheticRunRequest({ request: { strategyDefinition: definition } });
        delete request.orders;
        const result = await runBacktestFromRequest(request, loadDataset);
        expect(result.strategy.id).toBe('strategy-ma-2');
        expect(result.metrics.finalPortfolioValueMinorUnits).toBe(980_000);
        expect(result.decisions[1].orders[0]).toMatchObject({
            side: 'buy', status: 'filled', executedPriceMinorUnits: 11000,
        });
        expect(result.decisions[2].orders[0]).toMatchObject({
            side: 'sell', status: 'filled', executedPriceMinorUnits: 9000,
        });
    });

    it('rejects a request with both orders and a strategy definition, or with neither', async () => {
        const both = syntheticRunRequest({
            request: {
                strategyDefinition: {
                    id: 'strategy-ma-2',
                    version: '1.0.0',
                    interval: '1d',
                    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
                    sizing: { mode: 'fixed-quantity', quantity: 10 },
                    exitOnRuleFalse: 'sell-all',
                },
            },
        });
        await expect(buildBacktestRunInput(both, loadDataset)).rejects.toThrow(
            /exactly one of orders or strategyDefinition/,
        );
        const neither = syntheticRunRequest();
        delete neither.orders;
        await expect(buildBacktestRunInput(neither, loadDataset)).rejects.toThrow(
            /exactly one of orders or strategyDefinition/,
        );
    });

    it('rejects an invalid strategy definition instead of running it', async () => {
        const invalid = syntheticRunRequest({
            request: {
                strategyDefinition: {
                    id: 'strategy-pct',
                    version: '1.0.0',
                    interval: '1d',
                    rules: [{ instrumentId: 'instrument-1', kind: 'close-above-previous-close' }],
                    sizing: { mode: 'percent-of-portfolio-value', fraction: 2 },
                    exitOnRuleFalse: 'sell-all',
                },
            },
        });
        delete invalid.orders;
        await expect(buildBacktestRunInput(invalid, loadDataset)).rejects.toThrow(
            /fraction must be a finite number greater than 0 and at most 1/,
        );
    });
});
