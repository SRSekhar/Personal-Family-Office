import { createHash } from 'node:crypto';

/**
 * Dashboard simulation-run request boundary (Workstream F).
 *
 * A run request never carries market data, a filesystem path, a CSV upload
 * or an arbitrary strategy implementation. It references already-imported
 * immutable datasets by `{ id, version }` only; the server loads each one
 * through `BacktestDatasetWorkspace.loadDataset()` and re-validates it.
 * The universe and trading calendar are supplied explicitly as JSON in
 * the request (there is no universe/calendar store yet) and are validated
 * with the same validators the simulator's own entry point uses.
 *
 * The strategy is deliberately NOT caller-supplied code. The caller
 * supplies exactly one of two deterministic strategy sources:
 * `orders` (the `explicit-orders` strategy: the caller lists the
 * order intents for each decision time, the server derives the
 * strategy descriptor digests from the canonical JSON of those
 * intents, and the strategy callback returns exactly those intents
 * for its decision time) or `strategyDefinition` (a validated
 * strategy definition compiled by the backtesting package; rules
 * read only the decision-time projected view and the settled
 * portfolio snapshot). A request that supplies its own `strategy`
 * inside `configuration` is rejected, so two different strategy
 * descriptions can never disagree about what ran. Runs are
 * deterministic: the run ID is the run configuration ID
 * (`runSimulation()` sets `runId` from it) and no run result is
 * persisted by this module — the server stores it when a run
 * workspace is configured (see `serve.mjs`).
 *
 * Loopback-only and no-auth: this module performs no authentication.
 * The dashboard server only accepts these requests from the local
 * dashboard origin (see `serve.mjs`), binds to 127.0.0.1, and must not
 * be exposed on a LAN or publicly. No fake login is added here.
 */

export const EXPLICIT_ORDERS_STRATEGY_ID = 'explicit-orders';
export const EXPLICIT_ORDERS_STRATEGY_VERSION = '1';
export const BACKTEST_RUN_BODY_LIMIT_BYTES = 16 * 1024 * 1024;
export const MAX_BACKTEST_RUN_DATASETS = 100;
export const MAX_BACKTEST_RUN_DECISION_TIMES = 1000;
export const MAX_BACKTEST_RUN_ORDERS = 10000;

// The caller supplies exactly one way to decide orders: either
// `orders` (an explicit per-decision order script) or
// `strategyDefinition` (a validated strategy definition compiled to
// a SimulationStrategy). Both at once, or neither, is rejected.
// Eligibility stays enforced by runSimulation: a dataset whose
// licence does not permit backtesting is refused before any window
// runs, whether the orders are explicit or strategy-derived.
const BASE_REQUEST_KEYS = [
    'configuration',
    'universe',
    'calendar',
    'datasetSelections',
    'decisionTimes',
    'executionAssumptions',
];
const STRATEGY_REQUEST_KEYS = ['orders', 'strategyDefinition'];
const CONFIGURATION_KEYS = [
    'id',
    'startAt',
    'endAt',
    'recordedAtCutoff',
    'currency',
    'initialCapital',
    'datasetIds',
    'universeId',
    'universeVersion',
    'universeSelection',
    'survivorshipBiasAcknowledged',
    'calendarId',
    'calendarVersion',
    'execution',
    'costModel',
    'pointInTimeRequired',
    'corporateActionPolicy',
];
const EXECUTION_ASSUMPTION_KEYS = [
    'fixedFeeMinorUnits',
    'proportionalCommissionBasisPoints',
    'slippageBasisPoints',
    'partialFillPolicy',
];

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requirePlainObject(value, label) {
    if (!isPlainObject(value)) {
        fail(`${label} must be a JSON object.`);
    }
    return value;
}

function requireExactKeys(value, keys, label) {
    const actual = Object.keys(value).sort().join(',');
    const expected = [...keys].sort().join(',');
    if (actual !== expected) {
        fail(`${label} must contain exactly these keys: ${expected}.`);
    }
}

function requireCanonicalTimestamp(value, label) {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        fail(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
}

/** Deterministic JSON: object keys sorted recursively, arrays in order. */
export function canonicalJson(value) {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
    }
    const entries = Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
}

export function sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

function validateDatasetSelections(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BACKTEST_RUN_DATASETS) {
        fail(
            `datasetSelections must be a non-empty array of at most ${MAX_BACKTEST_RUN_DATASETS} imported dataset references.`,
        );
    }
    const seen = new Set();
    for (const selection of value) {
        requirePlainObject(selection, 'Each dataset selection');
        requireExactKeys(selection, ['id', 'version'], 'Each dataset selection');
        if (typeof selection.id !== 'string' || selection.id.trim() === '') {
            fail('Each dataset selection id must be a non-empty string.');
        }
        if (!Number.isSafeInteger(selection.version) || selection.version < 1) {
            fail('Each dataset selection version must be a positive safe integer.');
        }
        const key = `${selection.id}#${selection.version}`;
        if (seen.has(key)) {
            fail('Dataset selections must be unique.');
        }
        seen.add(key);
    }
    return value;
}

function validateDecisionTimes(value) {
    if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.length > MAX_BACKTEST_RUN_DECISION_TIMES
    ) {
        fail(
            `decisionTimes must be a non-empty array of at most ${MAX_BACKTEST_RUN_DECISION_TIMES} decision times.`,
        );
    }
    let previous;
    for (const time of value) {
        requireCanonicalTimestamp(time, 'Decision time');
        if (previous !== undefined && time <= previous) {
            fail('Decision times must be strictly increasing.');
        }
        previous = time;
    }
    return value;
}

function validateOrders(value, decisionTimes, knownInstrumentIds) {
    requirePlainObject(value, 'orders');
    let total = 0;
    const byDecision = {};
    for (const [decisionAt, intents] of Object.entries(value)) {
        if (!decisionTimes.includes(decisionAt)) {
            fail(
                `orders may only list decision times from decisionTimes; ${decisionAt} is not one.`,
            );
        }
        if (!Array.isArray(intents)) {
            fail(`orders for ${decisionAt} must be an array of order intents.`);
        }
        total += intents.length;
        if (total > MAX_BACKTEST_RUN_ORDERS) {
            fail(`A run accepts at most ${MAX_BACKTEST_RUN_ORDERS} order intents in total.`);
        }
        byDecision[decisionAt] = intents.map((intent) => {
            requirePlainObject(intent, 'Each order intent');
            requireExactKeys(intent, ['instrumentId', 'side', 'quantity'], 'Each order intent');
            if (typeof intent.instrumentId !== 'string' || intent.instrumentId.trim() === '') {
                fail('Order instrumentId must be a non-empty string.');
            }
            if (!knownInstrumentIds.has(intent.instrumentId)) {
                fail(
                    `Order references instrument ${intent.instrumentId}, which no selected dataset covers.`,
                );
            }
            if (intent.side !== 'buy' && intent.side !== 'sell') {
                fail('Order side must be buy or sell.');
            }
            if (!Number.isSafeInteger(intent.quantity) || intent.quantity <= 0) {
                fail('Order quantity must be a positive safe integer number of whole shares.');
            }
            return {
                instrumentId: intent.instrumentId,
                side: intent.side,
                quantity: intent.quantity,
            };
        });
    }
    return byDecision;
}

function validateExecutionAssumptions(value, configuration) {
    requirePlainObject(value, 'executionAssumptions');
    requireExactKeys(value, EXECUTION_ASSUMPTION_KEYS, 'executionAssumptions');
    if (!Number.isSafeInteger(value.fixedFeeMinorUnits) || value.fixedFeeMinorUnits < 0) {
        fail(
            'Execution assumptions fixedFeeMinorUnits must be a non-negative integer number of paise.',
        );
    }
    for (const field of ['proportionalCommissionBasisPoints', 'slippageBasisPoints']) {
        if (!Number.isFinite(value[field]) || value[field] < 0 || value[field] > 10000) {
            fail(`Execution assumptions ${field} must be between zero and 10000 basis points.`);
        }
    }
    if (value.partialFillPolicy !== 'partial-fill') {
        fail('The only supported partial-fill policy is partial-fill.');
    }
    if (
        isPlainObject(configuration.execution) &&
        value.slippageBasisPoints !== configuration.execution.slippageBasisPoints
    ) {
        fail(
            'Execution-assumption slippage does not match the run configuration execution slippage; two slippage values would be ambiguous.',
        );
    }
    return {
        fixedFeeMinorUnits: value.fixedFeeMinorUnits,
        proportionalCommissionBasisPoints: value.proportionalCommissionBasisPoints,
        slippageBasisPoints: value.slippageBasisPoints,
        partialFillPolicy: 'partial-fill',
    };
}

/**
 * Build the `runSimulation()` input for a dashboard run request.
 *
 * @param body the parsed JSON request body.
 * @param loadDataset `(id, version) => Promise<BacktestDataset>`; normally
 *   `backtestWorkspace.loadDataset`. Datasets are referenced by ID/version
 *   only — no browser-supplied filesystem path is ever accepted.
 * @returns the `SimulationRunInput` for `runSimulation()`.
 * @throws an `Error` with a `statusCode` (400, or 404 when a referenced
 *   dataset version was not found). Nothing is persisted by this module.
 */
export async function buildBacktestRunInput(body, loadDataset) {
    requirePlainObject(body, 'Run request');
    const strategyKeys = STRATEGY_REQUEST_KEYS.filter((key) => Object.hasOwn(body, key));
    if (strategyKeys.length !== 1) {
        fail(
            'Run request must contain exactly one of orders or strategyDefinition: the explicit order script or a validated strategy definition.',
        );
    }
    requireExactKeys(body, [...BASE_REQUEST_KEYS, strategyKeys[0]], 'Run request');

    const configuration = requirePlainObject(body.configuration, 'configuration');
    if (Object.hasOwn(configuration, 'strategy')) {
        fail(
            'configuration.strategy must not be supplied: the server derives the strategy descriptor from the orders or strategy definition in this request, so a caller-supplied descriptor could disagree with what ran.',
        );
    }
    requireExactKeys(configuration, CONFIGURATION_KEYS, 'configuration');
    if (configuration.currency !== 'INR') {
        fail(
            'The first backtesting release supports INR runs only: paise are the documented minor unit.',
        );
    }
    if (!Array.isArray(configuration.datasetIds) || configuration.datasetIds.length === 0) {
        fail('configuration.datasetIds must be a non-empty array.');
    }

    const datasetSelections = validateDatasetSelections(body.datasetSelections);
    const selectionIds = datasetSelections.map((selection) => selection.id);
    if (
        selectionIds.length !== configuration.datasetIds.length ||
        selectionIds.some((id, index) => id !== configuration.datasetIds[index])
    ) {
        fail(
            'configuration.datasetIds must list exactly the datasetSelections ids, in the same order.',
        );
    }

    const decisionTimes = validateDecisionTimes(body.decisionTimes);
    const universe = requirePlainObject(body.universe, 'universe');
    const calendar = requirePlainObject(body.calendar, 'calendar');

    const datasets = [];
    for (const selection of datasetSelections) {
        let dataset;
        try {
            dataset = await loadDataset(selection.id, selection.version);
        } catch (error) {
            if (/was not found/i.test(error instanceof Error ? error.message : '')) {
                fail(
                    `Backtest dataset ${selection.id} version ${selection.version} was not found. Import it first; runs only use already-imported immutable datasets.`,
                    404,
                );
            }
            throw error;
        }
        datasets.push(dataset);
    }
    const knownInstrumentIds = new Set(datasets.map((dataset) => dataset.instrument.instrumentId));
    const executionAssumptions = validateExecutionAssumptions(
        body.executionAssumptions,
        configuration,
    );

    // Validators and the simulator itself are loaded from the built
    // package output on demand, matching serve.mjs: importing this
    // module must not require a build to exist.
    const backtesting = await import('../../packages/backtesting/dist/index.js');

    let strategy;
    let strategyDescriptor;
    if (Object.hasOwn(body, 'strategyDefinition')) {
        // A validated definition is compiled, never executed as
        // caller code: the compiled strategy reads only the projected
        // decision-time view and the settled portfolio snapshot.
        const definition = backtesting.validateStrategyDefinition(body.strategyDefinition);
        const compiled = backtesting.compileStrategyDefinition(definition);
        strategyDescriptor = backtesting.strategyDescriptorForDefinition(definition);
        strategy = compiled;
    } else {
        const ordersByDecision = validateOrders(body.orders, decisionTimes, knownInstrumentIds);
        // The strategy descriptor is derived from the orders
        // themselves, so the digest in the run result always
        // describes exactly what ran.
        const implementationDigest = sha256Hex(
            canonicalJson({
                id: EXPLICIT_ORDERS_STRATEGY_ID,
                version: EXPLICIT_ORDERS_STRATEGY_VERSION,
                orders: ordersByDecision,
            }),
        );
        const parametersDigest = sha256Hex(canonicalJson(ordersByDecision));
        strategyDescriptor = {
            id: EXPLICIT_ORDERS_STRATEGY_ID,
            version: EXPLICIT_ORDERS_STRATEGY_VERSION,
            implementationDigest,
            parametersDigest,
            supportedIntervals: ['1d'],
        };
        strategy = {
            ...strategyDescriptor,
            evaluate: (view) => [...(ordersByDecision[view.decisionAt] ?? [])],
        };
    }
    const fullConfiguration = { ...configuration, strategy: strategyDescriptor };

    backtesting.validateBacktestUniverse(universe);
    backtesting.validateBacktestTradingCalendar(calendar);
    const context = { datasets, universe, calendar };
    backtesting.validateBacktestRunConfiguration(fullConfiguration, context);

    return {
        configuration: fullConfiguration,
        context,
        decisionTimes: [...decisionTimes],
        strategy,
        executionAssumptions,
    };
}

/**
 * Build the run input and execute it with the real simulator.
 * Convenience wrapper for the dashboard server; tests may inject a
 * different runner through `serve.mjs` instead.
 */
export async function runBacktestFromRequest(body, loadDataset) {
    const backtesting = await import('../../packages/backtesting/dist/index.js');
    const input = await buildBacktestRunInput(body, loadDataset);
    return backtesting.runSimulation(input);
}
