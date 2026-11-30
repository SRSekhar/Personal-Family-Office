import { canonicalJson, sha256Hex } from './backtesting-run.mjs';

/**
 * Dashboard paper-portfolio request boundary (IPM-08.5/IPM-08.6).
 *
 * A paper portfolio is an isolated in-memory simulated account backed by
 * the real `PaperPortfolio` class in `@pfo/backtesting` — the same
 * deterministic next-bar-open simulator the run route uses
 * (`runSimulation`, engine `simulation-v2-next-bar-open`). It NEVER
 * touches the real household ledger: creation takes no ledger
 * reference, and the account's cash, lots, orders, fills and events
 * live only in the `PaperPortfolio` object held by the store below.
 *
 * Creation mirrors the run route: datasets are referenced by
 * `{ id, version }` only and loaded through the already-imported
 * immutable dataset store; the universe and trading calendar are
 * supplied explicitly as JSON and validated with the same validators
 * the simulator uses; costs, slippage and the transaction-tax rates
 * must all be configured explicitly (including zero) — no value is
 * ever assumed. The caller does NOT supply a strategy: the server
 * derives the `paper-portfolio` strategy descriptor, which identifies
 * the account's scripted strategy (it returns exactly the orders
 * placed at each decision time, in placement order). Order-level
 * provenance lives in the paper report's order/fill/event history,
 * not in these digests, because orders are placed after creation.
 *
 * In-memory only: paper portfolios are NOT persisted. Restarting the
 * dashboard server discards every paper account, its positions and
 * its event history; the report says so. Nothing here is a broker
 * connection, a live order, or a household-record mutation.
 *
 * Loopback-only and no-auth: this module performs no authentication.
 * The dashboard server only accepts these requests from the local
 * dashboard origin (see `serve.mjs`), binds to 127.0.0.1, and must
 * not be exposed on a LAN or publicly. No fake login is added here.
 */

export const PAPER_PORTFOLIO_STRATEGY_ID = 'paper-portfolio';
export const PAPER_PORTFOLIO_STRATEGY_VERSION = '1';
export const PAPER_PORTFOLIO_BODY_LIMIT_BYTES = 16 * 1024 * 1024;
export const PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES = 16 * 1024;
export const MAX_PAPER_PORTFOLIO_DATASETS = 100;
export const MAX_PAPER_PORTFOLIO_DECISION_TIMES = 1000;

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
const TAX_CONFIGURATION_KEYS = ['buyBasisPoints', 'sellBasisPoints', 'description'];
const CREATE_REQUIRED_KEYS = [
    'paperAccountId',
    'initialCapitalMinorUnits',
    'configuration',
    'universe',
    'calendar',
    'datasetSelections',
    'decisionTimes',
    'executionAssumptions',
    'taxConfiguration',
];
const CREATE_OPTIONAL_KEYS = ['quantityPolicies', 'metricsConfiguration'];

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

function requireAllowedKeys(value, requiredKeys, optionalKeys, label) {
    const allowed = new Set([...requiredKeys, ...optionalKeys]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            fail(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    for (const key of requiredKeys) {
        if (!Object.hasOwn(value, key)) {
            fail(`${label} is missing required field '${key}'.`);
        }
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

function validateDatasetSelections(value) {
    if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.length > MAX_PAPER_PORTFOLIO_DATASETS
    ) {
        fail(
            `datasetSelections must be a non-empty array of at most ${MAX_PAPER_PORTFOLIO_DATASETS} imported dataset references.`,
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
        value.length > MAX_PAPER_PORTFOLIO_DECISION_TIMES
    ) {
        fail(
            `decisionTimes must be a non-empty array of at most ${MAX_PAPER_PORTFOLIO_DECISION_TIMES} decision times.`,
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

function validateTaxConfiguration(value) {
    requirePlainObject(value, 'taxConfiguration');
    requireExactKeys(value, TAX_CONFIGURATION_KEYS, 'taxConfiguration');
    for (const field of ['buyBasisPoints', 'sellBasisPoints']) {
        if (!Number.isFinite(value[field]) || value[field] < 0 || value[field] > 10000) {
            fail(
                `Transaction-tax ${field} must be explicitly configured between zero and 10000 basis points; no tax rate is assumed.`,
            );
        }
    }
    if (typeof value.description !== 'string' || value.description.trim() === '') {
        fail(
            'Transaction-tax description must be a non-empty string naming the rule the caller encoded.',
        );
    }
    return {
        buyBasisPoints: value.buyBasisPoints,
        sellBasisPoints: value.sellBasisPoints,
        description: value.description,
    };
}

/**
 * Build the `PaperPortfolio` configuration for a dashboard create
 * request.
 *
 * @param body the parsed JSON request body.
 * @param loadDataset `(id, version) => Promise<BacktestDataset>`; normally
 *   `backtestWorkspace.loadDataset`. Datasets are referenced by ID/version
 *   only — no browser-supplied filesystem path is ever accepted.
 * @returns the `PaperPortfolioConfiguration` for `createPaperPortfolio()`.
 * @throws an `Error` with a `statusCode` (400, or 404 when a referenced
 *   dataset version was not found). Nothing is persisted.
 */
export async function buildPaperPortfolioConfiguration(body, loadDataset) {
    requirePlainObject(body, 'Paper portfolio request');
    requireAllowedKeys(body, CREATE_REQUIRED_KEYS, CREATE_OPTIONAL_KEYS, 'Paper portfolio request');

    if (typeof body.paperAccountId !== 'string' || body.paperAccountId.trim() === '') {
        fail('paperAccountId must be a non-empty string.');
    }
    if (/[/\\?#]/u.test(body.paperAccountId)) {
        fail(
            'paperAccountId must not contain a path separator, query or fragment character; it appears in the paper-portfolio URL.',
        );
    }
    if (
        !Number.isSafeInteger(body.initialCapitalMinorUnits) ||
        body.initialCapitalMinorUnits <= 0
    ) {
        fail('initialCapitalMinorUnits must be a positive safe integer number of paise.');
    }

    const configuration = requirePlainObject(body.configuration, 'configuration');
    if (Object.hasOwn(configuration, 'strategy')) {
        fail(
            'configuration.strategy must not be supplied: the server derives the paper-portfolio strategy descriptor, so a caller-supplied descriptor could disagree with what ran.',
        );
    }
    requireExactKeys(configuration, CONFIGURATION_KEYS, 'configuration');
    if (configuration.currency !== 'INR') {
        fail(
            'The first paper-portfolio release supports INR accounts only: paise are the documented minor unit.',
        );
    }
    if (!Array.isArray(configuration.datasetIds) || configuration.datasetIds.length === 0) {
        fail('configuration.datasetIds must be a non-empty array.');
    }
    if (
        !isPlainObject(configuration.initialCapital) ||
        typeof configuration.initialCapital.amount !== 'number' ||
        !Number.isFinite(configuration.initialCapital.amount) ||
        Math.round(configuration.initialCapital.amount * 100) !== body.initialCapitalMinorUnits ||
        Math.abs(configuration.initialCapital.amount * 100 - body.initialCapitalMinorUnits) > 1e-6
    ) {
        fail(
            'initialCapitalMinorUnits must equal the run configuration initial capital in whole paise; two capital figures would be ambiguous.',
        );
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
                    `Backtest dataset ${selection.id} version ${selection.version} was not found. Import it first; paper portfolios only use already-imported immutable datasets.`,
                    404,
                );
            }
            throw error;
        }
        datasets.push(dataset);
    }
    const executionAssumptions = validateExecutionAssumptions(
        body.executionAssumptions,
        configuration,
    );
    const taxConfiguration = validateTaxConfiguration(body.taxConfiguration);

    // The strategy descriptor is derived from the account skeleton, not
    // from caller-supplied code: the scripted strategy returns exactly
    // the orders placed at each decision time. Order-level provenance
    // lives in the paper report's order/fill/event history.
    const implementationDigest = sha256Hex(
        canonicalJson({
            id: PAPER_PORTFOLIO_STRATEGY_ID,
            version: PAPER_PORTFOLIO_STRATEGY_VERSION,
            paperAccountId: body.paperAccountId,
            decisionTimes,
        }),
    );
    const parametersDigest = sha256Hex(canonicalJson({ decisionTimes }));
    const fullConfiguration = {
        ...configuration,
        strategy: {
            id: PAPER_PORTFOLIO_STRATEGY_ID,
            version: PAPER_PORTFOLIO_STRATEGY_VERSION,
            implementationDigest,
            parametersDigest,
            supportedIntervals: ['1d'],
        },
    };

    // Validators live in the built package output and are loaded on
    // demand, matching backtesting-run.mjs: importing this module must
    // not require a build to exist.
    const backtesting = await import('../../packages/backtesting/dist/index.js');
    backtesting.validateBacktestUniverse(universe);
    backtesting.validateBacktestTradingCalendar(calendar);
    const context = { datasets, universe, calendar };
    backtesting.validateBacktestRunConfiguration(fullConfiguration, context);

    return {
        paperAccountId: body.paperAccountId,
        initialCapitalMinorUnits: body.initialCapitalMinorUnits,
        runConfiguration: fullConfiguration,
        context,
        decisionTimes: [...decisionTimes],
        executionAssumptions,
        taxConfiguration,
        ...(body.quantityPolicies !== undefined ? { quantityPolicies: body.quantityPolicies } : {}),
        ...(body.metricsConfiguration !== undefined
            ? { metricsConfiguration: body.metricsConfiguration }
            : {}),
    };
}

/** Validate a place-order action body: exactly one order at one decision time. */
export function validatePaperOrderInput(body) {
    requirePlainObject(body, 'Paper order');
    requireExactKeys(body, ['instrumentId', 'side', 'quantity', 'placedAt'], 'Paper order');
    if (typeof body.instrumentId !== 'string' || body.instrumentId.trim() === '') {
        fail('Order instrumentId must be a non-empty string.');
    }
    if (body.side !== 'buy' && body.side !== 'sell') {
        fail('Order side must be buy or sell.');
    }
    if (!Number.isSafeInteger(body.quantity) || body.quantity <= 0) {
        fail('Order quantity must be a positive safe integer number of whole shares.');
    }
    requireCanonicalTimestamp(body.placedAt, 'Order placedAt');
    return {
        instrumentId: body.instrumentId,
        side: body.side,
        quantity: body.quantity,
        placedAt: body.placedAt,
    };
}

/** Validate a cancel-order action body. */
export function validatePaperCancelInput(body) {
    requirePlainObject(body, 'Paper order cancellation');
    requireExactKeys(body, ['orderId', 'cancelledAt'], 'Paper order cancellation');
    if (typeof body.orderId !== 'string' || body.orderId.trim() === '') {
        fail('Order id must be a non-empty string.');
    }
    requireCanonicalTimestamp(body.cancelledAt, 'Cancellation time');
    return { orderId: body.orderId, cancelledAt: body.cancelledAt };
}

/** Validate an advance action body. */
export function validatePaperAdvanceInput(body) {
    requirePlainObject(body, 'Paper portfolio advance');
    requireExactKeys(body, ['target'], 'Paper portfolio advance');
    requireCanonicalTimestamp(body.target, 'Advance target');
    return { target: body.target };
}

function summarizePaperPortfolio(portfolio) {
    const snapshot = portfolio.getSnapshot();
    return {
        paperAccountId: snapshot.paperAccountId,
        asOf: snapshot.asOf,
        cashMinorUnits: snapshot.cashMinorUnits,
        portfolioValueMinorUnits: snapshot.portfolioValueMinorUnits,
        positionCount: snapshot.positions.length,
        openOrderIds: [...snapshot.openOrderIds],
    };
}

/**
 * In-memory paper-portfolio store. One store per dashboard server
 * process; restarting the server discards every paper account. The
 * store holds `PaperPortfolio` objects only — it never reads or
 * writes the real household ledger, and it never persists anything.
 *
 * @param createPortfolio `(configuration) => Promise<PaperPortfolio>`; the
 *   server supplies the built-package `createPaperPortfolio`, tests may
 *   inject a stub. Required: construction must stay explicit so this
 *   module never imports package build output at load time.
 */
export function createPaperPortfolioStore(createPortfolio) {
    if (typeof createPortfolio !== 'function') {
        throw new TypeError('createPaperPortfolioStore requires a createPortfolio function.');
    }
    const portfolios = new Map();
    return {
        async create(configuration) {
            if (portfolios.has(configuration.paperAccountId)) {
                fail(
                    `Paper portfolio ${configuration.paperAccountId} already exists in this server session; paper account ids must be unique until the server restarts.`,
                    409,
                );
            }
            const portfolio = await createPortfolio(configuration);
            portfolios.set(configuration.paperAccountId, portfolio);
            return portfolio;
        },
        get(paperAccountId) {
            const portfolio = portfolios.get(paperAccountId);
            if (portfolio === undefined) {
                fail(
                    `Paper portfolio ${paperAccountId} was not found in this server session.`,
                    404,
                );
            }
            return portfolio;
        },
        list() {
            return [...portfolios.values()].map((portfolio) => summarizePaperPortfolio(portfolio));
        },
        placeOrder(paperAccountId, input) {
            return this.get(paperAccountId).placeOrder(input);
        },
        cancelOrder(paperAccountId, orderId, cancelledAt) {
            return this.get(paperAccountId).cancelOrder(orderId, cancelledAt);
        },
        advanceTo(paperAccountId, target) {
            const portfolio = this.get(paperAccountId);
            portfolio.advanceTo(target);
            return portfolio.getSnapshot();
        },
        report(paperAccountId) {
            return this.get(paperAccountId).getReport();
        },
    };
}
