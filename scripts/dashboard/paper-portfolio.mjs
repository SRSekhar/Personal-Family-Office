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
 * Persistence (Mission R closure): when the server is configured
 * with a paper state file, every mutation is persisted
 * event-sourced (create request + ordered action log, checksummed,
 * atomic write — see `paper-portfolio-persistence.mjs`) and
 * accounts are rebuilt by replay on restart, so paper state
 * survives a server restart. Without a state file the store is
 * in-memory only and restarting discards every paper account.
 * Nothing here is a broker connection, a live order, or a
 * household-record mutation; live trading stays disabled.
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
/** In-memory accounts per server session; bounds session memory. */
export const MAX_PAPER_PORTFOLIOS = 100;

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
const CREATE_OPTIONAL_KEYS = ['quantityPolicies', 'metricsConfiguration', 'riskLimits'];

function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
}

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
        ...(body.riskLimits !== undefined
            ? { riskLimits: backtesting.validatePaperRiskLimits(body.riskLimits) }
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

/** Validate a trading-control action body (pause/resume/kill-switch/reset). */
export function validatePaperControlInput(body) {
    requirePlainObject(body, 'Paper trading control');
    requireExactKeys(body, ['at', 'reason'], 'Paper trading control');
    requireCanonicalTimestamp(body.at, 'Control time');
    if (typeof body.reason !== 'string' || body.reason.trim() === '') {
        fail('Control reason must be a non-empty string for the audit history.');
    }
    return { at: body.at, reason: body.reason };
}

/**
 * Validate a strategy-signals action body: one explicit strategy
 * definition evaluated at one decision time. The definition itself
 * is validated fail-closed by the backtesting package when the
 * signals are evaluated; unknown top-level fields are refused here.
 */
export function validatePaperStrategySignalsInput(body) {
    requirePlainObject(body, 'Paper strategy signals');
    requireExactKeys(body, ['definition', 'decisionAt'], 'Paper strategy signals');
    requirePlainObject(body.definition, 'Strategy definition');
    requireCanonicalTimestamp(body.decisionAt, 'Strategy decisionAt');
    return { definition: body.definition, decisionAt: body.decisionAt };
}

/**
 * Validate a consolidated family holdings request body (POST
 * `/api/v1/backtesting/paper-portfolios/consolidated`).
 *
 * `paperAccountIds` selects the in-memory paper accounts to include
 * (an empty array includes none; omitted means all accounts in this
 * server session — unknown ids are 404 when resolved). Each entry of
 * `realLedgerCurrencies` is one per-currency real-ledger overview
 * summary in major units, exactly as `buildPortfolioOverview()`
 * produces it; the library's real-ledger adapter validates and
 * converts it (whole-paise rejection, totals recomputed from
 * positions), so this boundary only checks the array shape here.
 * `format` selects the response document: `json` (default), `html`
 * or `csv`. No filesystem path, dataset reference or ledger mutation
 * is accepted here.
 */
export function validateConsolidatedFamilyRequest(body) {
    requirePlainObject(body, 'Consolidated family holdings request');
    requireAllowedKeys(
        body,
        [],
        ['paperAccountIds', 'realLedgerCurrencies', 'format'],
        'Consolidated family holdings request',
    );
    let paperAccountIds;
    if (body.paperAccountIds !== undefined) {
        if (!Array.isArray(body.paperAccountIds)) {
            fail('paperAccountIds must be an array of paper account ids when supplied.');
        }
        const seen = new Set();
        for (const id of body.paperAccountIds) {
            if (typeof id !== 'string' || id.trim() === '') {
                fail('Each paperAccountId must be a non-empty string.');
            }
            if (seen.has(id)) {
                fail('paperAccountIds must be unique.');
            }
            seen.add(id);
        }
        paperAccountIds = [...body.paperAccountIds];
    }
    let realLedgerCurrencies = [];
    if (body.realLedgerCurrencies !== undefined) {
        if (!Array.isArray(body.realLedgerCurrencies)) {
            fail(
                'realLedgerCurrencies must be an array of per-currency real-ledger overview summaries when supplied.',
            );
        }
        realLedgerCurrencies = [...body.realLedgerCurrencies];
    }
    const format = body.format === undefined ? 'json' : body.format;
    if (format !== 'json' && format !== 'html' && format !== 'csv') {
        fail("format must be 'json', 'html' or 'csv' when supplied.");
    }
    return { paperAccountIds, realLedgerCurrencies, format };
}

/** Validate a consolidated export format query value (`?format=html|csv`). */
export function validateConsolidatedExportFormat(value) {
    if (value !== 'html' && value !== 'csv') {
        fail("Consolidated export format must be 'html' or 'csv'.");
    }
    return value;
}

function summarizePaperPortfolio(portfolio) {
    const snapshot = portfolio.getSnapshot();
    return {
        paperAccountId: snapshot.paperAccountId,
        asOf: snapshot.asOf,
        cashMinorUnits: snapshot.cashMinorUnits,
        holdingsValueMinorUnits:
            snapshot.holdingsValueMinorUnits ??
            snapshot.portfolioValueMinorUnits - snapshot.cashMinorUnits,
        portfolioValueMinorUnits: snapshot.portfolioValueMinorUnits,
        valuationBreakdown: snapshot.valuationBreakdown ?? null,
        positionCount: snapshot.positions.length,
        openOrderIds: [...snapshot.openOrderIds],
    };
}

/**
 * Paper-portfolio store. One store per dashboard server process.
 * The store holds `PaperPortfolio` objects only — it never reads or
 * writes the real household ledger.
 *
 * Persistence: pass `options.persist(state)` (see
 * `paper-portfolio-persistence.mjs`) and supply each account's
 * original create request to `create(configuration, createRequest)`;
 * every mutation then appends to that account's action log and is
 * persisted before the call returns. If persisting fails, the
 * mutation is reported as failed and the store is poisoned:
 * further mutations are refused rather than diverging silently
 * from the last persisted state (restart restores that state).
 * Without `persist`, the store is in-memory only.
 *
 * @param createPortfolio `(configuration) => Promise<PaperPortfolio>`; the
 *   server supplies the built-package `createPaperPortfolio`, tests may
 *   inject a stub. Required: construction must stay explicit so this
 *   module never imports package build output at load time.
 * @param options `{ persist?: (state) => void }`.
 */
export function createPaperPortfolioStore(createPortfolio, options = {}) {
    if (typeof createPortfolio !== 'function') {
        throw new TypeError('createPaperPortfolioStore requires a createPortfolio function.');
    }
    const persist = options.persist ?? null;
    if (persist !== null && typeof persist !== 'function') {
        throw new TypeError('createPaperPortfolioStore persist option must be a function.');
    }
    const portfolios = new Map();
    // Event-sourced records for persistence: id -> { createRequest, actions }.
    const records = new Map();
    let poisoned = null;
    let persistSuspended = false;
    const pendingIds = new Set();
    function persistedState() {
        return {
            accounts: [...records.values()].map((record) => ({
                createRequest: record.createRequest,
                actions: record.actions,
            })),
        };
    }
    function commit(paperAccountId, action) {
        if (persist === null || persistSuspended) return;
        const record = records.get(paperAccountId);
        if (record === undefined) {
            poisoned = `Paper portfolio ${paperAccountId} has no persisted create request; refusing to diverge from disk.`;
            fail(poisoned, 500);
        }
        record.actions.push(action);
        try {
            persist(persistedState());
        } catch (error) {
            record.actions.pop();
            poisoned =
                'Paper portfolio state could not be persisted; further paper mutations are refused ' +
                'so in-memory state cannot diverge silently from disk. Restart the server to restore ' +
                `the last persisted state. Cause: ${error instanceof Error ? error.message : 'unknown'}`;
            fail(poisoned, 500);
        }
    }
    function requireMutable() {
        if (poisoned !== null) fail(poisoned, 500);
    }
    const store = {
        async create(configuration, createRequest = null) {
            requireMutable();
            const paperAccountId = configuration?.paperAccountId;
            if (typeof paperAccountId !== 'string' || paperAccountId.trim() === '') {
                fail('paperAccountId must be a non-empty string.');
            }
            if (persist !== null && (createRequest === null || typeof createRequest !== 'object')) {
                fail(
                    'Paper persistence is configured but no create request was supplied; the account could not be restored after restart, so creation is refused.',
                    500,
                );
            }
            if (portfolios.has(paperAccountId) || pendingIds.has(paperAccountId)) {
                fail(
                    `Paper portfolio ${paperAccountId} already exists; paper account ids must be unique.`,
                    409,
                );
            }
            if (portfolios.size + pendingIds.size >= MAX_PAPER_PORTFOLIOS) {
                fail(
                    `This server already holds ${MAX_PAPER_PORTFOLIOS} paper portfolios. Nothing was created.`,
                    429,
                );
            }
            pendingIds.add(paperAccountId);
            try {
                const portfolio = await createPortfolio(configuration);
                portfolios.set(paperAccountId, portfolio);
                if (persist !== null) {
                    records.set(paperAccountId, {
                        createRequest: cloneJson(createRequest),
                        actions: [],
                    });
                    try {
                        if (!persistSuspended) persist(persistedState());
                    } catch (error) {
                        portfolios.delete(paperAccountId);
                        records.delete(paperAccountId);
                        poisoned =
                            'Paper portfolio state could not be persisted at creation; further paper ' +
                            `mutations are refused. Cause: ${error instanceof Error ? error.message : 'unknown'}`;
                        fail(poisoned, 500);
                    }
                }
                return portfolio;
            } finally {
                pendingIds.delete(paperAccountId);
            }
        },
        get(paperAccountId) {
            const portfolio = portfolios.get(paperAccountId);
            if (portfolio === undefined) {
                fail(`Paper portfolio ${paperAccountId} was not found.`, 404);
            }
            return portfolio;
        },
        list() {
            return [...portfolios.values()].map((portfolio) => summarizePaperPortfolio(portfolio));
        },
        placeOrder(paperAccountId, input) {
            requireMutable();
            const portfolio = this.get(paperAccountId);
            try {
                const order = portfolio.placeOrder(input);
                commit(paperAccountId, { kind: 'place-order', input, outcome: 'placed' });
                return order;
            } catch (error) {
                // A risk/control refusal appends an audit event; persist
                // the attempt so replay reproduces that event. Other
                // validation failures append nothing and are not logged.
                if (error instanceof Error && /refused by pre-trade risk/i.test(error.message)) {
                    commit(paperAccountId, {
                        kind: 'place-order',
                        input,
                        outcome: 'risk-rejected',
                    });
                }
                throw error;
            }
        },
        cancelOrder(paperAccountId, orderId, cancelledAt) {
            requireMutable();
            const order = this.get(paperAccountId).cancelOrder(orderId, cancelledAt);
            commit(paperAccountId, { kind: 'cancel-order', orderId, cancelledAt });
            return order;
        },
        advanceTo(paperAccountId, target) {
            requireMutable();
            const portfolio = this.get(paperAccountId);
            portfolio.advanceTo(target);
            commit(paperAccountId, { kind: 'advance', target });
            return portfolio.getSnapshot();
        },
        pause(paperAccountId, at, reason) {
            requireMutable();
            const state = this.get(paperAccountId).pauseTrading(at, reason);
            commit(paperAccountId, { kind: 'pause', at, reason });
            return state;
        },
        resume(paperAccountId, at, reason) {
            requireMutable();
            const state = this.get(paperAccountId).resumeTrading(at, reason);
            commit(paperAccountId, { kind: 'resume', at, reason });
            return state;
        },
        killSwitch(paperAccountId, at, reason) {
            requireMutable();
            const result = this.get(paperAccountId).activateKillSwitch(at, reason);
            commit(paperAccountId, { kind: 'kill-switch', at, reason });
            return result;
        },
        resetKillSwitch(paperAccountId, at, reason) {
            requireMutable();
            const state = this.get(paperAccountId).resetKillSwitch(at, reason);
            commit(paperAccountId, { kind: 'reset-kill-switch', at, reason });
            return state;
        },
        /** Current risk assessment plus trading-control state and configured limits presence. */
        risk(paperAccountId) {
            const portfolio = this.get(paperAccountId);
            return {
                paperAccountId,
                tradingControl: portfolio.getTradingControlState(),
                assessment: portfolio.getRiskAssessment(),
                liveTradingEnabled: false,
            };
        },
        strategySignals(paperAccountId, definition, decisionAt) {
            requireMutable();
            const result = this.get(paperAccountId).placeStrategyOrders(definition, decisionAt);
            commit(paperAccountId, {
                kind: 'strategy-signals',
                definition: cloneJson(definition),
                decisionAt,
            });
            return result;
        },
        report(paperAccountId) {
            return this.get(paperAccountId).getReport();
        },
        async consolidated() {
            const backtesting = await import('../../packages/backtesting/dist/index.js');
            const accounts = [...portfolios.values()].map((portfolio) =>
                backtesting.paperReportToConsolidatedAccount(portfolio.getReport()),
            );
            return backtesting.buildConsolidatedHoldingsReport({ accounts });
        },
        async consolidatedWithReal(paperAccountIds, realLedgerCurrencies) {
            const backtesting = await import('../../packages/backtesting/dist/index.js');
            const ids = paperAccountIds === undefined ? [...portfolios.keys()] : paperAccountIds;
            const accounts = ids.map((id) =>
                backtesting.paperReportToConsolidatedAccount(this.get(id).getReport()),
            );
            for (const summary of realLedgerCurrencies) {
                accounts.push(...backtesting.realLedgerCurrencyToConsolidatedAccounts(summary));
            }
            return backtesting.buildConsolidatedHoldingsReport({ accounts });
        },
        /** Internal: replay one persisted action during restore (no re-persist). */
        _replay(paperAccountId, action) {
            const portfolio = this.get(paperAccountId);
            switch (action?.kind) {
                case 'place-order': {
                    if (action.outcome === 'risk-rejected') {
                        let refused = false;
                        try {
                            portfolio.placeOrder(action.input);
                        } catch (error) {
                            refused =
                                error instanceof Error &&
                                /refused by pre-trade risk/i.test(error.message);
                            if (!refused) throw error;
                        }
                        if (!refused) {
                            fail(
                                `Persisted risk-rejected order for ${paperAccountId} replayed as placed; state does not reproduce and startup is refused.`,
                                500,
                            );
                        }
                        return;
                    }
                    portfolio.placeOrder(action.input);
                    return;
                }
                case 'cancel-order':
                    portfolio.cancelOrder(action.orderId, action.cancelledAt);
                    return;
                case 'advance':
                    portfolio.advanceTo(action.target);
                    return;
                case 'pause':
                    portfolio.pauseTrading(action.at, action.reason);
                    return;
                case 'resume':
                    portfolio.resumeTrading(action.at, action.reason);
                    return;
                case 'kill-switch':
                    portfolio.activateKillSwitch(action.at, action.reason);
                    return;
                case 'reset-kill-switch':
                    portfolio.resetKillSwitch(action.at, action.reason);
                    return;
                case 'strategy-signals':
                    portfolio.placeStrategyOrders(action.definition, action.decisionAt);
                    return;
                default:
                    fail(
                        `Persisted paper action kind '${String(action?.kind)}' is unknown; refusing to restore partial state.`,
                        500,
                    );
            }
        },
        /** Internal: suspend persistence while restoring (the file already holds the full state). */
        _setPersistSuspended(value) {
            persistSuspended = value === true;
        },
        /** Internal: adopt a restored record without persisting again. */
        _adoptRecord(paperAccountId, record) {
            records.set(paperAccountId, cloneJson(record));
        },
    };
    return store;
}

/**
 * Restore persisted paper accounts into a store by replay.
 * `state` is the verified document from
 * `paper-portfolio-persistence.mjs`; `loadDataset(id, version)`
 * resolves the immutable datasets each create request references.
 * Any failure (missing dataset, invalid create request, action
 * that no longer replays) throws: startup must fail closed rather
 * than serve a subset of accounts.
 */
export async function restorePaperPortfolios(store, state, loadDataset) {
    if (state === null || state === undefined) return [];
    const restored = [];
    store._setPersistSuspended(true);
    try {
        for (const account of state.accounts) {
            const configuration = await buildPaperPortfolioConfiguration(
                cloneJson(account.createRequest),
                loadDataset,
            );
            // Persistence is suspended during restore: the file already
            // holds the full state and must not be rewritten with only
            // the accounts restored so far.
            await store.create(configuration, account.createRequest);
            store._adoptRecord(configuration.paperAccountId, account);
            for (const action of account.actions) {
                try {
                    store._replay(configuration.paperAccountId, cloneJson(action));
                } catch (cause) {
                    throw new Error('Paper replay refused under OD-06 A (settled-cash-v1). Preserve original history. ' + cause.message, { cause });
                }
            }
            restored.push(configuration.paperAccountId);
        }
    } finally {
        store._setPersistSuspended(false);
    }
    return restored;
}
