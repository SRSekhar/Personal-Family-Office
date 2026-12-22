const ORDER_STATUSES = ['filled', 'partially-filled', 'rejected'];
// Ruling 1A: mirror of packages/backtesting/src/terminal-valuation.ts.
// The final portfolio value is a hybrid cash-adjusted total (cash plus
// holdings at the latest visible close, or latest fill price where no
// bar is visible) — never a verified market price.
const TERMINAL_VALUATION_METHODOLOGY =
    'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price';
const TERMINAL_VALUATION_DISCLOSURE =
    'Hybrid cash-adjusted valuation (ruling 1A): the total is settled cash plus holdings, ' +
    'with each holding valued at the latest visible close in the valuation view, or at its ' +
    'latest fill price when no bar is visible for that holding (those instruments are named ' +
    'in the breakdown). The cash component is disclosed separately from the holdings ' +
    'component. This cash-adjusted total is not a verified market price and must not be ' +
    'presented as one; no stale or later price is substituted and no price is invented.';
const CORPORATE_ACTION_TYPES = ['split', 'dividend', 'rights', 'merger', 'spin-off', 'delisting'];
const CORPORATE_ACTION_POLICIES = [
    'require-complete-events',
    'exclude-affected-periods',
    'reject-any-action',
];
const REQUESTED_RISK_METRICS = [
    'volatility',
    'sharpe',
    'sortino',
    'turnover',
    'benchmark-comparison',
];
const RISK_METRICS = [
    ['volatility', 'Volatility'],
    ['sharpeRatio', 'Sharpe ratio'],
    ['sortinoRatio', 'Sortino ratio'],
    ['turnover', 'Turnover'],
    ['benchmarkTotalReturn', 'Benchmark total return'],
    ['alphaVsBenchmark', 'Alpha vs benchmark'],
    ['trackingError', 'Tracking error'],
    ['informationRatio', 'Information ratio'],
];

const escapeHtml = (value) =>
    String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');

function canonicalTimestamp(value, label) {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
    return value;
}

function finiteInt(value, label, { minimum = Number.NEGATIVE_INFINITY } = {}) {
    if (!Number.isSafeInteger(value) || value < minimum) {
        throw new RangeError(
            label +
                ' must be a safe integer' +
                (Number.isFinite(minimum) ? ' not below ' + minimum : '') +
                '.',
        );
    }
    return value;
}

function finiteNumber(value, label, { minimum = Number.NEGATIVE_INFINITY } = {}) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
        throw new RangeError(
            label +
                ' must be a finite number' +
                (Number.isFinite(minimum) ? ' not below ' + minimum : '') +
                '.',
        );
    }
    return value;
}

function nullableInt(value, label, { minimum = Number.NEGATIVE_INFINITY } = {}) {
    if (value === null) return null;
    return finiteInt(value, label, { minimum });
}

function nullableTimestamp(value, label) {
    if (value === null) return null;
    return canonicalTimestamp(value, label);
}

function nullableReason(value, label) {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.trim())
        throw new RangeError(label + ' must be non-empty text or null.');
    return value;
}

function nonEmptyText(value, label) {
    if (typeof value !== 'string' || !value.trim())
        throw new RangeError(label + ' must be non-empty text.');
    return value;
}

function textArray(value, label) {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new RangeError(label + ' must be an array of non-empty text.');
    }
    return value;
}

function validateHolding(holding, index, labelPrefix) {
    const label = labelPrefix + ' holding ' + (index + 1);
    if (
        !holding ||
        typeof holding !== 'object' ||
        typeof holding.instrumentId !== 'string' ||
        !holding.instrumentId.trim()
    ) {
        throw new RangeError(label + ' has an invalid instrument id.');
    }
    finiteNumber(holding.quantity, label + ' quantity', { minimum: 0 });
}

function validateOrder(order, index, decisionAt) {
    const label = 'Backtest order ' + (index + 1) + ' at ' + decisionAt;
    if (
        !order ||
        typeof order !== 'object' ||
        typeof order.instrumentId !== 'string' ||
        !order.instrumentId.trim() ||
        !['buy', 'sell'].includes(order.side) ||
        !ORDER_STATUSES.includes(order.status)
    ) {
        throw new RangeError(label + ' has invalid identity, side or status.');
    }
    finiteNumber(order.requestedQuantity, label + ' requested quantity', { minimum: 0 });
    if (!(order.requestedQuantity > 0))
        throw new RangeError(label + ' requested quantity must be positive.');
    finiteNumber(order.filledQuantity, label + ' filled quantity', { minimum: 0 });
    finiteNumber(order.shortfallQuantity, label + ' shortfall quantity', { minimum: 0 });
    if (Math.abs(order.filledQuantity + order.shortfallQuantity - order.requestedQuantity) > 1e-9) {
        throw new RangeError(label + ' filled plus shortfall quantity must equal requested.');
    }
    canonicalTimestamp(order.signalAt, label + ' signalAt');
    nullableTimestamp(order.executionAt, label + ' executionAt');
    nullableInt(order.referenceOpenMinorUnits, label + ' reference open', { minimum: 0 });
    nullableTimestamp(order.fillBarStartAt, label + ' fill bar start');
    nullableTimestamp(order.fillBarEndAt, label + ' fill bar end');
    nullableInt(order.executedPriceMinorUnits, label + ' executed price', { minimum: 0 });
    finiteInt(order.tickAdjustmentMinorUnits, label + ' tick adjustment');
    finiteInt(order.grossMinorUnits, label + ' gross', { minimum: 0 });
    finiteInt(order.fixedFeeMinorUnits, label + ' fixed fee', { minimum: 0 });
    finiteInt(order.proportionalCommissionMinorUnits, label + ' proportional commission', {
        minimum: 0,
    });
    finiteInt(order.slippageMinorUnits, label + ' slippage', { minimum: 0 });
    finiteInt(order.netCashMinorUnits, label + ' net cash');
    nullableInt(order.volumeCapQuantity, label + ' volume cap', { minimum: 0 });
    // A fill exists exactly when the order executed: no executed price or
    // execution time without a fill, and no fill without both.
    if ((order.filledQuantity === 0) !== (order.executedPriceMinorUnits === null)) {
        throw new RangeError(label + ' executed price must be present exactly when filled.');
    }
    if ((order.filledQuantity === 0) !== (order.executionAt === null)) {
        throw new RangeError(label + ' execution time must be present exactly when filled.');
    }
    if (
        !Array.isArray(order.shortfallReasons) ||
        order.shortfallReasons.some((item) => typeof item !== 'string')
    ) {
        throw new RangeError(label + ' shortfall reasons must be an array of text.');
    }
}

function validateDecision(decision, index, previousAt) {
    const label = 'Backtest decision ' + (index + 1);
    if (!decision || typeof decision !== 'object') {
        throw new TypeError(label + ' is required.');
    }
    const decisionAt = canonicalTimestamp(decision.decisionAt, label + ' decisionAt');
    if (previousAt !== null && !(decisionAt > previousAt)) {
        throw new RangeError('Backtest decision times must be strictly increasing.');
    }
    if (
        !Array.isArray(decision.memberInstrumentIds) ||
        decision.memberInstrumentIds.some((item) => typeof item !== 'string' || !item.trim())
    ) {
        throw new RangeError(label + ' member instrument ids must be an array of text.');
    }
    nonEmptyText(decision.survivorshipBiasStatement, label + ' survivorship statement');
    textArray(decision.disclosures, label + ' disclosures');
    finiteInt(decision.withheldBarCount, label + ' withheld bar count', { minimum: 0 });
    finiteInt(decision.withheldMembershipCount, label + ' withheld membership count', {
        minimum: 0,
    });
    if (
        !Array.isArray(decision.excludedByCorporateActionInstrumentIds) ||
        decision.excludedByCorporateActionInstrumentIds.some(
            (item) => typeof item !== 'string' || !item.trim(),
        )
    ) {
        throw new RangeError(label + ' excluded instrument ids must be an array of text.');
    }
    finiteInt(decision.withheldCorporateActionCount, label + ' withheld corporate-action count', {
        minimum: 0,
    });
    if (!Array.isArray(decision.orders)) throw new RangeError(label + ' orders must be an array.');
    decision.orders.forEach((order, orderIndex) => validateOrder(order, orderIndex, decisionAt));
    finiteInt(decision.cashMinorUnits, label + ' cash', { minimum: 0 });
    if (!Array.isArray(decision.holdings))
        throw new RangeError(label + ' holdings must be an array.');
    decision.holdings.forEach((holding, holdingIndex) =>
        validateHolding(holding, holdingIndex, label),
    );
    finiteInt(decision.portfolioValueMinorUnits, label + ' portfolio value', { minimum: 0 });
    return decisionAt;
}

function validateAnnualRateAssumption(value, label) {
    if (value === null) return null;
    if (!value || typeof value !== 'object')
        throw new RangeError(label + ' must be an object or null.');
    finiteNumber(value.annualRate, label + ' annual rate', { minimum: -1 });
    if (!(value.annualRate > -1)) throw new RangeError(label + ' annual rate must exceed -1.');
    if (value.basis !== 'annual-compounded')
        throw new RangeError(label + ' basis must be annual-compounded.');
    canonicalTimestamp(value.appliesFrom, label + ' appliesFrom');
    canonicalTimestamp(value.appliesTo, label + ' appliesTo');
    nonEmptyText(value.sourceDescription, label + ' source description');
    return value;
}

function validateMetricsConfiguration(value, label) {
    if (!value || typeof value !== 'object') throw new TypeError(label + ' is required.');
    if (
        !Array.isArray(value.requestedMetrics) ||
        value.requestedMetrics.some((item) => !REQUESTED_RISK_METRICS.includes(item))
    ) {
        throw new RangeError(label + ' requested metrics are unsupported.');
    }
    if (value.tradingDaysPerYear !== null)
        finiteNumber(value.tradingDaysPerYear, label + ' trading days per year', { minimum: 1 });
    validateAnnualRateAssumption(value.riskFreeRate, label + ' risk-free rate');
    validateAnnualRateAssumption(
        value.minimumAcceptableReturn,
        label + ' minimum acceptable return',
    );
    if (value.benchmark !== null) {
        if (!value.benchmark || typeof value.benchmark !== 'object')
            throw new RangeError(label + ' benchmark must be an object or null.');
        nonEmptyText(value.benchmark.id, label + ' benchmark id');
        finiteInt(value.benchmark.version, label + ' benchmark version', { minimum: 1 });
        nonEmptyText(value.benchmark.contentDigest, label + ' benchmark content digest');
        nonEmptyText(value.benchmark.instrumentId, label + ' benchmark instrument id');
    }
    return value;
}

function validateMetricPair(metrics, key, label) {
    const value = metrics[key];
    const reason = metrics[key + 'UnavailableReason'];
    if (value !== null) finiteNumber(value, label);
    nullableReason(reason, label + ' unavailable reason');
    if ((value === null) === (reason === null)) {
        throw new RangeError(label + ' must carry a reason exactly when it is unavailable.');
    }
}

function validateTradeStatistics(stats) {
    if (!stats || typeof stats !== 'object')
        throw new TypeError('Backtest trade statistics are required.');
    for (const key of [
        'closedTradeCount',
        'winningTradeCount',
        'losingTradeCount',
        'breakevenTradeCount',
        'openTradeCount',
        'unmatchedSellQuantity',
    ]) {
        finiteInt(stats[key], 'Backtest trade statistics ' + key, { minimum: 0 });
    }
    finiteInt(stats.totalRealizedMinorUnits, 'Backtest total realised P&L');
    finiteInt(stats.grossWinningMinorUnits, 'Backtest gross winning P&L', { minimum: 0 });
    finiteInt(stats.grossLosingMinorUnits, 'Backtest gross losing P&L');
    finiteInt(stats.openPositionValueMinorUnits, 'Backtest open position value', { minimum: 0 });
    validateMetricPair(stats, 'winRate', 'Backtest trade win rate');
    validateMetricPair(stats, 'profitFactor', 'Backtest profit factor');
    validateMetricPair(stats, 'averageWinMinorUnits', 'Backtest average win');
    validateMetricPair(stats, 'averageLossMinorUnits', 'Backtest average loss');
    validateMetricPair(stats, 'largestWinMinorUnits', 'Backtest largest win');
    validateMetricPair(stats, 'largestLossMinorUnits', 'Backtest largest loss');
    if (
        stats.closedTradeCount !==
        stats.winningTradeCount + stats.losingTradeCount + stats.breakevenTradeCount
    ) {
        throw new RangeError(
            'Backtest closed trades must equal wins plus losses plus breakeven trades.',
        );
    }
}

function validateTerminalValuation(metrics) {
    if (metrics.finalPortfolioValueMinorUnits < metrics.finalCashMinorUnits) {
        throw new RangeError('Backtest final portfolio value cannot be below final cash.');
    }
    const holdingsValue = metrics.finalPortfolioValueMinorUnits - metrics.finalCashMinorUnits;
    if (
        metrics.finalHoldingsValueMinorUnits !== undefined &&
        metrics.finalHoldingsValueMinorUnits !== holdingsValue
    ) {
        throw new RangeError(
            'Backtest final holdings value must equal final portfolio value minus final cash.',
        );
    }
    const breakdown = metrics.terminalValuation;
    if (breakdown === undefined) return; // legacy result: breakdown derived when rendering
    if (!breakdown || typeof breakdown !== 'object') {
        throw new RangeError('Backtest terminal valuation breakdown must be an object.');
    }
    if (breakdown.methodology !== TERMINAL_VALUATION_METHODOLOGY) {
        throw new RangeError(
            'Backtest terminal valuation methodology must be ' +
                TERMINAL_VALUATION_METHODOLOGY +
                '; a cash-adjusted hybrid total must not be relabelled.',
        );
    }
    if (breakdown.disclosure !== TERMINAL_VALUATION_DISCLOSURE) {
        throw new RangeError(
            'Backtest terminal valuation disclosure must be the ruling 1A disclosure verbatim.',
        );
    }
    if (breakdown.isVerifiedMarketPrice !== false) {
        throw new RangeError(
            'Backtest terminal valuation must record isVerifiedMarketPrice: false; ' +
                'a cash-adjusted hybrid total is not a verified market price.',
        );
    }
    finiteInt(breakdown.totalValueMinorUnits, 'Backtest terminal value', { minimum: 0 });
    finiteInt(breakdown.cashMinorUnits, 'Backtest terminal cash component', { minimum: 0 });
    finiteInt(breakdown.holdingsValueMinorUnits, 'Backtest terminal holdings component', {
        minimum: 0,
    });
    if (
        breakdown.totalValueMinorUnits !== metrics.finalPortfolioValueMinorUnits ||
        breakdown.cashMinorUnits !== metrics.finalCashMinorUnits ||
        breakdown.holdingsValueMinorUnits !== holdingsValue ||
        breakdown.cashMinorUnits + breakdown.holdingsValueMinorUnits !==
            breakdown.totalValueMinorUnits
    ) {
        throw new RangeError(
            'Backtest terminal valuation breakdown must reconcile cash plus holdings to the final portfolio value.',
        );
    }
    for (const key of [
        'holdingsValuedAtLatestVisibleCloseInstrumentIds',
        'holdingsValuedAtLatestFillPriceInstrumentIds',
    ]) {
        if (
            !Array.isArray(breakdown[key]) ||
            breakdown[key].some((id) => typeof id !== 'string' || !id.trim())
        ) {
            throw new RangeError('Backtest terminal valuation ' + key + ' must be instrument ids.');
        }
    }
    if (typeof breakdown.holdingsBasisRecorded !== 'boolean') {
        throw new RangeError(
            'Backtest terminal valuation holdingsBasisRecorded must be a boolean.',
        );
    }
}

function terminalValuationOf(metrics) {
    if (metrics.terminalValuation !== undefined) return metrics.terminalValuation;
    const holdingsValueMinorUnits =
        metrics.finalPortfolioValueMinorUnits - metrics.finalCashMinorUnits;
    const total = metrics.finalPortfolioValueMinorUnits;
    return {
        methodology: TERMINAL_VALUATION_METHODOLOGY,
        disclosure: TERMINAL_VALUATION_DISCLOSURE,
        totalValueMinorUnits: total,
        cashMinorUnits: metrics.finalCashMinorUnits,
        holdingsValueMinorUnits,
        cashShareOfTotal: total > 0 ? metrics.finalCashMinorUnits / total : null,
        holdingsShareOfTotal: total > 0 ? holdingsValueMinorUnits / total : null,
        holdingsValuedAtLatestVisibleCloseInstrumentIds: [],
        holdingsValuedAtLatestFillPriceInstrumentIds: [],
        holdingsBasisRecorded: false,
        isVerifiedMarketPrice: false,
    };
}

function validateMetrics(metrics) {
    if (!metrics || typeof metrics !== 'object')
        throw new TypeError('Backtest metrics are required.');
    finiteInt(metrics.initialCapitalMinorUnits, 'Backtest initial capital', { minimum: 1 });
    finiteInt(metrics.finalPortfolioValueMinorUnits, 'Backtest final portfolio value', {
        minimum: 0,
    });
    finiteInt(metrics.finalCashMinorUnits, 'Backtest final cash', { minimum: 0 });
    finiteInt(metrics.totalCostsMinorUnits, 'Backtest total costs', { minimum: 0 });
    finiteInt(metrics.totalSlippageMinorUnits, 'Backtest total slippage', { minimum: 0 });
    validateMetricPair(metrics, 'totalReturn', 'Backtest total return');
    validateMetricPair(metrics, 'maxDrawdown', 'Backtest maximum drawdown');
    validateMetricPair(metrics, 'xirr', 'Backtest XIRR');
    validateMetricPair(metrics, 'cagr', 'Backtest CAGR');
    validateMetricPair(metrics, 'winRate', 'Backtest win rate');
    validateMetricPair(metrics, 'averageExposure', 'Backtest average exposure');
    validateMetricPair(metrics, 'maxExposure', 'Backtest maximum exposure');
    validateMetricPair(metrics, 'timeInMarket', 'Backtest time in market');
    for (const [key, label] of RISK_METRICS) validateMetricPair(metrics, key, 'Backtest ' + label);
    validateTradeStatistics(metrics.tradeStatistics);
    validateTerminalValuation(metrics);
    if (metrics.totalReturn !== null) {
        const expected =
            (metrics.finalPortfolioValueMinorUnits - metrics.initialCapitalMinorUnits) /
            metrics.initialCapitalMinorUnits;
        if (Math.abs(metrics.totalReturn - expected) > 1e-12) {
            throw new RangeError(
                'Backtest total return must equal final value minus initial capital, divided by initial capital.',
            );
        }
    }
    nullableTimestamp(metrics.drawdownPeakAt, 'Backtest drawdown peak');
    nullableTimestamp(metrics.drawdownTroughAt, 'Backtest drawdown trough');
    nullableTimestamp(metrics.drawdownRecoveryAt, 'Backtest drawdown recovery');
    if (metrics.maxDrawdown === null) {
        if (
            metrics.drawdownPeakAt !== null ||
            metrics.drawdownTroughAt !== null ||
            metrics.drawdownRecoveryAt !== null
        ) {
            throw new RangeError(
                'Backtest drawdown peak, trough and recovery must be null when drawdown is unavailable.',
            );
        }
    }
    validateMetricsConfiguration(metrics.metricsConfiguration, 'Backtest metrics configuration');
}

function validateCorporateActionEvent(event, index) {
    const label = 'Corporate-action event ' + (index + 1);
    if (!event || typeof event !== 'object') throw new TypeError(label + ' is required.');
    nonEmptyText(event.id, label + ' id');
    nonEmptyText(event.eventId, label + ' event id');
    nonEmptyText(event.instrumentId, label + ' instrument id');
    if (!CORPORATE_ACTION_TYPES.includes(event.type))
        throw new RangeError(label + ' type is unsupported.');
    canonicalTimestamp(event.effectiveAt, label + ' effectiveAt');
    canonicalTimestamp(event.availableAt, label + ' availableAt');
    canonicalTimestamp(event.recordedAt, label + ' recordedAt');
    nonEmptyText(event.sourceKind, label + ' source kind');
    nonEmptyText(event.sourceEvidenceId, label + ' source evidence id');
    if (event.factor !== undefined) finiteNumber(event.factor, label + ' factor', { minimum: 0 });
    if (event.amountPerShareMinorUnits !== undefined)
        finiteInt(event.amountPerShareMinorUnits, label + ' amount per share', { minimum: 0 });
}

function validateAdjustment(record, index) {
    const label = 'Corporate-action adjustment ' + (index + 1);
    if (!record || typeof record !== 'object') throw new TypeError(label + ' is required.');
    nonEmptyText(record.eventId, label + ' event id');
    nonEmptyText(record.instrumentId, label + ' instrument id');
    if (!['split', 'dividend'].includes(record.type))
        throw new RangeError(label + ' type must be split or dividend.');
    canonicalTimestamp(record.effectiveAt, label + ' effectiveAt');
    canonicalTimestamp(record.appliedAt, label + ' appliedAt');
    finiteNumber(record.quantityBeforeShares, label + ' quantity before', { minimum: 0 });
    finiteNumber(record.quantityAfterShares, label + ' quantity after', { minimum: 0 });
    finiteInt(record.cashCreditMinorUnits, label + ' cash credit', { minimum: 0 });
    if (record.factor !== null) finiteNumber(record.factor, label + ' factor', { minimum: 0 });
    if (record.amountPerShareMinorUnits !== null)
        finiteInt(record.amountPerShareMinorUnits, label + ' amount per share', { minimum: 0 });
}

/**
 * Validate a `SimulationRunResult` exactly as the dashboard receives it
 * from `/api/v1/backtesting/runs`, and check the identities the
 * simulator guarantees, so an export can never silently show
 * inconsistent figures: total return is final value minus initial
 * capital over initial capital (integer paise), every order's filled
 * plus shortfall quantity equals its requested quantity, and a fill
 * exists exactly when an executed price and execution time are
 * recorded. Decision times are strictly increasing. Every figure is
 * in integer paise (INR); no FX conversion, price lookup or estimate
 * is performed here.
 */
export function validateBacktestRunReport(run) {
    if (
        !run ||
        typeof run !== 'object' ||
        typeof run.runId !== 'string' ||
        !run.runId.trim() ||
        typeof run.engineVersion !== 'string' ||
        !run.engineVersion.trim() ||
        run.executionTiming !== 'next-bar-open' ||
        run.currency !== 'INR' ||
        !Array.isArray(run.decisions) ||
        !Array.isArray(run.limitations) ||
        !Array.isArray(run.disclosures)
    ) {
        throw new TypeError('A validated backtest run result (INR, next-bar-open) is required.');
    }
    nonEmptyText(run.configurationId, 'Backtest configuration id');
    canonicalTimestamp(run.recordedAtCutoff, 'Backtest recorded-at cutoff');
    if (!run.strategy || typeof run.strategy !== 'object')
        throw new TypeError('Backtest strategy is required.');
    nonEmptyText(run.strategy.id, 'Backtest strategy id');
    nonEmptyText(run.strategy.version, 'Backtest strategy version');
    nonEmptyText(run.strategy.implementationDigest, 'Backtest strategy implementation digest');
    nonEmptyText(run.strategy.parametersDigest, 'Backtest strategy parameters digest');
    if (!Array.isArray(run.datasetVersions)) {
        throw new RangeError('Backtest dataset versions must be an array.');
    }
    run.datasetVersions.forEach((dataset, index) => {
        const label = 'Backtest dataset ' + (index + 1);
        if (!dataset || typeof dataset !== 'object') throw new TypeError(label + ' is required.');
        nonEmptyText(dataset.id, label + ' id');
        finiteInt(dataset.version, label + ' version', { minimum: 1 });
        nonEmptyText(dataset.contentDigest, label + ' content digest');
        nonEmptyText(dataset.instrumentId, label + ' instrument id');
    });
    for (const [key, label] of [
        ['universe', 'Backtest universe'],
        ['calendar', 'Backtest calendar'],
    ]) {
        if (!run[key] || typeof run[key] !== 'object') throw new TypeError(label + ' is required.');
        nonEmptyText(run[key].id, label + ' id');
        finiteInt(run[key].version, label + ' version', { minimum: 1 });
    }
    if (!run.executionAssumptions || typeof run.executionAssumptions !== 'object') {
        throw new TypeError('Backtest execution assumptions are required.');
    }
    finiteInt(run.executionAssumptions.fixedFeeMinorUnits, 'Backtest fixed fee', { minimum: 0 });
    finiteNumber(
        run.executionAssumptions.proportionalCommissionBasisPoints,
        'Backtest proportional commission',
        { minimum: 0 },
    );
    finiteNumber(run.executionAssumptions.slippageBasisPoints, 'Backtest slippage', {
        minimum: 0,
    });
    if (run.executionAssumptions.partialFillPolicy !== 'partial-fill') {
        throw new RangeError('Backtest partial-fill policy must be partial-fill.');
    }
    finiteNumber(
        run.executionAssumptions.maxVolumeParticipation,
        'Backtest max volume participation',
        { minimum: 0 },
    );
    if (!(run.executionAssumptions.maxVolumeParticipation <= 1)) {
        throw new RangeError('Backtest max volume participation cannot exceed 1.');
    }
    if (
        !['partial-fill', 'reject-order'].includes(
            run.executionAssumptions.insufficientVolumePolicy,
        )
    ) {
        throw new RangeError('Backtest insufficient-volume policy is unsupported.');
    }
    if (!CORPORATE_ACTION_POLICIES.includes(run.corporateActionPolicy)) {
        throw new RangeError('Backtest corporate-action policy is unsupported.');
    }
    nonEmptyText(run.corporateActionLimitation, 'Backtest corporate-action limitation');
    nonEmptyText(
        run.corporateActionAdjustmentLimitation,
        'Backtest corporate-action adjustment limitation',
    );
    if (!run.corporateActionAdjustments || typeof run.corporateActionAdjustments !== 'object') {
        throw new TypeError('Backtest corporate-action adjustments are required.');
    }
    for (const key of ['splitRestatementEnabled', 'dividendCashCreditEnabled']) {
        if (typeof run.corporateActionAdjustments[key] !== 'boolean') {
            throw new RangeError(
                'Backtest corporate-action adjustment ' + key + ' must be a boolean.',
            );
        }
    }
    if (!Array.isArray(run.corporateActionAdjustmentsApplied)) {
        throw new RangeError('Backtest corporate-action adjustments applied must be an array.');
    }
    run.corporateActionAdjustmentsApplied.forEach(validateAdjustment);
    if (!Array.isArray(run.corporateActionEvents)) {
        throw new RangeError('Backtest corporate-action events must be an array.');
    }
    run.corporateActionEvents.forEach(validateCorporateActionEvent);
    if (!run.quantityPolicies || typeof run.quantityPolicies !== 'object') {
        throw new TypeError('Backtest quantity policies are required.');
    }
    if (!Array.isArray(run.quantityPolicies.lotSizeRules)) {
        throw new RangeError('Backtest lot-size rules must be an array.');
    }
    run.quantityPolicies.lotSizeRules.forEach((rule, index) => {
        const label = 'Backtest lot-size rule ' + (index + 1);
        if (!rule || typeof rule !== 'object') throw new TypeError(label + ' is required.');
        nonEmptyText(rule.instrumentId, label + ' instrument id');
        finiteInt(rule.lotSize, label + ' lot size', { minimum: 1 });
        nonEmptyText(rule.nonMultiplePolicy, label + ' non-multiple policy');
    });
    if (!Array.isArray(run.quantityPolicies.tickSizeRules)) {
        throw new RangeError('Backtest tick-size rules must be an array.');
    }
    run.quantityPolicies.tickSizeRules.forEach((rule, index) => {
        const label = 'Backtest tick-size rule ' + (index + 1);
        if (!rule || typeof rule !== 'object') throw new TypeError(label + ' is required.');
        nonEmptyText(rule.instrumentId, label + ' instrument id');
        finiteInt(rule.tickSizeMinorUnits, label + ' tick size', { minimum: 1 });
        nonEmptyText(rule.offGridPolicy, label + ' off-grid policy');
    });
    if (typeof run.quantityPolicies.fractionalSharesEnabled !== 'boolean') {
        throw new RangeError('Backtest fractional-shares flag must be a boolean.');
    }
    nullableInt(
        run.quantityPolicies.fractionalMaxDecimalPlaces,
        'Backtest fractional max decimal places',
        { minimum: 0 },
    );
    if (run.quantityPolicies.shortPositionsMode !== 'rejected') {
        throw new RangeError('Backtest short-positions mode must be rejected.');
    }
    nonEmptyText(run.quantityPolicyLimitation, 'Backtest quantity-policy limitation');
    nonEmptyText(run.survivorshipBiasStatement, 'Backtest survivorship statement');
    nonEmptyText(run.executionTimingLimitation, 'Backtest execution-timing limitation');
    textArray(run.limitations, 'Backtest limitations');
    textArray(run.disclosures, 'Backtest disclosures');
    let previousAt = null;
    for (let index = 0; index < run.decisions.length; index += 1) {
        previousAt = validateDecision(run.decisions[index], index, previousAt);
    }
    if (!run.metrics || typeof run.metrics !== 'object') {
        throw new TypeError('Backtest metrics are required.');
    }
    validateMetrics(run.metrics);
    return run;
}

function money(minorUnits) {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(minorUnits / 100);
}

function percent(value) {
    return new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 }).format(
        value,
    );
}

function metricText(value, reason) {
    return value === null || value === undefined
        ? 'Unavailable — ' + (reason ?? 'no reason recorded')
        : percent(value);
}

function timestampLabel(value) {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function csvText(value) {
    let text = String(value ?? '');
    if (/^\s*[=+\-@]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
}

function csvNumber(value) {
    return value === null || value === undefined
        ? ''
        : String(finiteNumber(value, 'CSV numeric value'));
}

function csvInt(value) {
    return value === null || value === undefined
        ? ''
        : String(finiteInt(value, 'CSV integer value'));
}

/** Render a local-only standalone (script-free) HTML report from a validated backtest run result. */
export function renderBacktestRunReportHtml(run, generatedAt = new Date().toISOString()) {
    const data = validateBacktestRunReport(run);
    const generated = canonicalTimestamp(generatedAt, 'Report generation timestamp');
    const metrics = data.metrics;
    const terminalValuation = terminalValuationOf(metrics);
    const summaryItems = [
        ['Run ID', data.runId],
        ['Configuration', data.configurationId],
        ['Initial capital', money(metrics.initialCapitalMinorUnits)],
        [
            'Final portfolio value (hybrid cash-adjusted, not a verified market price)',
            money(metrics.finalPortfolioValueMinorUnits),
        ],
        ['Final cash (cash component)', money(metrics.finalCashMinorUnits)],
        [
            'Final holdings value (holdings component)',
            money(terminalValuation.holdingsValueMinorUnits),
        ],
        ['Terminal valuation methodology', terminalValuation.methodology],
        ['Total return', metricText(metrics.totalReturn, metrics.totalReturnUnavailableReason)],
        ['Maximum drawdown', metricText(metrics.maxDrawdown, metrics.maxDrawdownUnavailableReason)],
        ['Annualised return (XIRR)', metricText(metrics.xirr, metrics.xirrUnavailableReason)],
        [
            'Annualised return (CAGR, run start to last decision)',
            metricText(metrics.cagr, metrics.cagrUnavailableReason),
        ],
        ['Win rate', metricText(metrics.winRate, metrics.winRateUnavailableReason)],
        [
            'Average exposure',
            metricText(metrics.averageExposure, metrics.averageExposureUnavailableReason),
        ],
        ['Maximum exposure', metricText(metrics.maxExposure, metrics.maxExposureUnavailableReason)],
        ['Time in market', metricText(metrics.timeInMarket, metrics.timeInMarketUnavailableReason)],
        ['Closed trades', String(metrics.tradeStatistics.closedTradeCount)],
        ['Total realised P&L', money(metrics.tradeStatistics.totalRealizedMinorUnits)],
        ['Total costs', money(metrics.totalCostsMinorUnits)],
        ['Total slippage', money(metrics.totalSlippageMinorUnits)],
    ];
    const cards = summaryItems
        .map(
            ([label, value]) =>
                '<article class="metric"><span>' +
                escapeHtml(label) +
                '</span><strong>' +
                escapeHtml(value) +
                '</strong></article>',
        )
        .join('');
    const drawdownDetail =
        metrics.maxDrawdown === null
            ? 'Drawdown is unavailable: ' +
              (metrics.maxDrawdownUnavailableReason ?? 'no reason recorded') +
              '.'
            : 'Peak ' +
              (metrics.drawdownPeakAt ? timestampLabel(metrics.drawdownPeakAt) : '—') +
              ' · trough ' +
              (metrics.drawdownTroughAt ? timestampLabel(metrics.drawdownTroughAt) : '—') +
              ' · recovery ' +
              (metrics.drawdownRecoveryAt
                  ? timestampLabel(metrics.drawdownRecoveryAt)
                  : 'not recovered by the final decision') +
              '.';
    const xirrDetail =
        metrics.xirr === null
            ? 'XIRR is unavailable: ' +
              (metrics.xirrUnavailableReason ?? 'no reason recorded') +
              '.'
            : 'XIRR is the simulator money-weighted return: initial capital as the outflow at the run start, hybrid cash-adjusted final portfolio value (cash plus holdings, not a verified market price) at the last decision.';
    const riskRows = RISK_METRICS.map(([key, label]) => {
        const value = metrics[key];
        const reason = metrics[key + 'UnavailableReason'];
        return (
            '<tr><td>' +
            escapeHtml(label) +
            '</td><td class="numeric">' +
            escapeHtml(value === null ? '—' : percent(value)) +
            '</td><td>' +
            escapeHtml(
                value === null ? 'Unavailable — ' + (reason ?? 'no reason recorded') : 'Available',
            ) +
            '</td></tr>'
        );
    }).join('');
    const datasetRows =
        data.datasetVersions
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.id) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.version)) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(item.contentDigest) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="4">No datasets were selected for this run.</td></tr>';
    const assumptions = data.executionAssumptions;
    const provenanceRows = [
        ['Strategy', data.strategy.id + ' · version ' + data.strategy.version],
        ['Strategy implementation digest', data.strategy.implementationDigest],
        ['Strategy parameters digest', data.strategy.parametersDigest],
        ['Universe', data.universe.id + ' · version ' + data.universe.version],
        ['Calendar', data.calendar.id + ' · version ' + data.calendar.version],
        ['Recorded-at cutoff', timestampLabel(data.recordedAtCutoff) + ' UTC'],
        ['Fixed fee per filled order', money(assumptions.fixedFeeMinorUnits)],
        [
            'Proportional commission',
            String(assumptions.proportionalCommissionBasisPoints) + ' basis points',
        ],
        ['Slippage', String(assumptions.slippageBasisPoints) + ' basis points'],
        ['Partial-fill policy', assumptions.partialFillPolicy],
        ['Max volume participation', String(assumptions.maxVolumeParticipation)],
        ['Insufficient-volume policy', assumptions.insufficientVolumePolicy],
        ['Corporate-action policy', data.corporateActionPolicy],
        [
            'Corporate-action adjustments',
            'split restatement ' +
                (data.corporateActionAdjustments.splitRestatementEnabled ? 'enabled' : 'disabled') +
                ' · dividend cash credit ' +
                (data.corporateActionAdjustments.dividendCashCreditEnabled
                    ? 'enabled'
                    : 'disabled'),
        ],
        [
            'Quantity policies',
            'fractional shares ' +
                (data.quantityPolicies.fractionalSharesEnabled ? 'enabled' : 'rejected') +
                ' · short positions rejected' +
                (data.quantityPolicies.lotSizeRules.length
                    ? ' · ' + data.quantityPolicies.lotSizeRules.length + ' lot-size rule(s)'
                    : '') +
                (data.quantityPolicies.tickSizeRules.length
                    ? ' · ' + data.quantityPolicies.tickSizeRules.length + ' tick-size rule(s)'
                    : ''),
        ],
        [
            'Requested risk metrics',
            metrics.metricsConfiguration.requestedMetrics.length
                ? metrics.metricsConfiguration.requestedMetrics.join(', ')
                : 'none — benchmark and risk-adjusted metrics were not requested',
        ],
    ]
        .map(
            ([label, value]) =>
                '<tr><td>' + escapeHtml(label) + '</td><td>' + escapeHtml(value) + '</td></tr>',
        )
        .join('');
    const decisionRows =
        data.decisions
            .map((decision) => {
                const holdings = decision.holdings.length
                    ? decision.holdings
                          .map((item) => item.instrumentId + ' × ' + item.quantity)
                          .join(', ')
                    : '—';
                const orders = decision.orders.length
                    ? decision.orders
                          .map(
                              (order) =>
                                  order.side +
                                  ' ' +
                                  order.instrumentId +
                                  ' ' +
                                  order.filledQuantity +
                                  '/' +
                                  order.requestedQuantity +
                                  ' · ' +
                                  order.status,
                          )
                          .join(' | ')
                    : 'No orders';
                return (
                    '<tr><td>' +
                    escapeHtml(timestampLabel(decision.decisionAt)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(decision.cashMinorUnits)) +
                    '</td><td>' +
                    escapeHtml(holdings) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(decision.portfolioValueMinorUnits)) +
                    '</td><td>' +
                    escapeHtml(orders) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(decision.withheldBarCount)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(decision.withheldMembershipCount)) +
                    '</td></tr>'
                );
            })
            .join('') || '<tr><td colspan="7">No decisions were evaluated.</td></tr>';
    const allOrders = data.decisions.flatMap((decision) =>
        decision.orders.map((order) => ({ decisionAt: decision.decisionAt, order })),
    );
    const orderRows =
        allOrders
            .map(({ decisionAt, order }) => {
                const fees = order.fixedFeeMinorUnits + order.proportionalCommissionMinorUnits;
                return (
                    '<tr><td>' +
                    escapeHtml(timestampLabel(decisionAt)) +
                    '</td><td>' +
                    escapeHtml(order.instrumentId) +
                    '</td><td>' +
                    escapeHtml(order.side) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(order.requestedQuantity)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(order.filledQuantity)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(order.shortfallQuantity)) +
                    '</td><td>' +
                    escapeHtml(order.status) +
                    '</td><td>' +
                    escapeHtml(order.executionAt ? timestampLabel(order.executionAt) : '—') +
                    '</td><td class="numeric">' +
                    escapeHtml(
                        order.executedPriceMinorUnits === null
                            ? '—'
                            : money(order.executedPriceMinorUnits),
                    ) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(order.grossMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(fees)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(order.slippageMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(order.netCashMinorUnits)) +
                    '</td><td>' +
                    escapeHtml(order.shortfallReasons.join(' ') || '—') +
                    '</td></tr>'
                );
            })
            .join('') || '<tr><td colspan="14">No orders were placed.</td></tr>';
    const adjustmentRows =
        data.corporateActionAdjustmentsApplied
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.eventId) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(item.type) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.effectiveAt)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.appliedAt)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.quantityBeforeShares)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.quantityAfterShares)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.cashCreditMinorUnits)) +
                    '</td></tr>',
            )
            .join('') ||
        '<tr><td colspan="8">No corporate-action adjustment was applied in this run.</td></tr>';
    const eventRows =
        data.corporateActionEvents
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.eventId) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(item.type) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.effectiveAt)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.availableAt)) +
                    '</td><td>' +
                    escapeHtml(item.sourceKind) +
                    '</td><td>' +
                    escapeHtml(item.sourceEvidenceId) +
                    '</td></tr>',
            )
            .join('') ||
        '<tr><td colspan="7">No corporate-action evidence was enforced for this run. Absence of evidence is not evidence that no action occurred.</td></tr>';
    const limitations = [...data.limitations, ...data.disclosures]
        .map((item) => '<li>' + escapeHtml(item) + '</li>')
        .join('');
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>PFO OS — Backtest run report</title><style>' +
        ':root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#182b25;background:#f5f8f6}*{box-sizing:border-box}' +
        'body{margin:0;padding:clamp(1rem,4vw,2.5rem);line-height:1.5}main{max-width:1400px;margin:0 auto}' +
        'header,section,footer{background:#fff;border:1px solid #d6e0da;border-radius:12px;padding:clamp(1rem,3vw,1.5rem);margin-bottom:1rem}' +
        'h1{font-size:clamp(1.5rem,4vw,2.25rem);margin:.2rem 0}h2{font-size:1.15rem;margin-top:0}.muted{color:#52645d;font-size:.9rem;overflow-wrap:anywhere}' +
        '.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.7rem;margin:1rem 0}' +
        '.metric{background:#f5f8f6;border:1px solid #e0e8e2;border-radius:8px;padding:.85rem;min-width:0}.metric span{display:block;color:#52645d;font-size:.82rem}' +
        '.metric strong{display:block;margin-top:.35rem;font-size:1.08rem;overflow-wrap:anywhere}.table-wrap{overflow-x:auto}' +
        'table{width:100%;border-collapse:collapse;min-width:900px}th,td{text-align:left;padding:.65rem .5rem;border-bottom:1px solid #dce5df;vertical-align:top;overflow-wrap:anywhere}' +
        'th{background:#f5f8f6;font-size:.8rem}.numeric{text-align:right;font-variant-numeric:tabular-nums}footer,ul{font-size:.88rem;color:#52645d}' +
        '@page{margin:12mm}@media print{body{padding:0;background:#fff}header,section,footer{break-inside:avoid;border-radius:0}.table-wrap{overflow:visible}table{font-size:7pt;min-width:0}tr{break-inside:avoid}}' +
        '</style></head><body><main><header><p class="muted">PFO OS · PRIVATE LOCAL REPORT · HISTORICAL SIMULATION (NOT A LIVE ACCOUNT)</p><h1>Backtest run report</h1>' +
        '<p class="muted">Run: ' +
        escapeHtml(data.runId) +
        ' · Engine: ' +
        escapeHtml(data.engineVersion) +
        ' · Execution: ' +
        escapeHtml(data.executionTiming) +
        '<br>Generated locally: ' +
        escapeHtml(timestampLabel(generated)) +
        ' UTC · INR only; no FX conversion is performed. Run results are not persisted by the dashboard — export this report to keep the result.</p>' +
        '<p class="muted">This is a historical simulation over imported NSE daily OHLCV data. It is not a live account, a broker order, a forecast, or investment advice. Past simulated performance does not predict future results.</p></header>' +
        '<section><h2>Run summary</h2><div class="summary">' +
        cards +
        '</div>' +
        '<p class="muted">Terminal valuation: ' +
        escapeHtml(terminalValuation.disclosure) +
        ' Final value ' +
        escapeHtml(money(terminalValuation.totalValueMinorUnits)) +
        ' = cash ' +
        escapeHtml(money(terminalValuation.cashMinorUnits)) +
        ' + holdings ' +
        escapeHtml(money(terminalValuation.holdingsValueMinorUnits)) +
        (terminalValuation.holdingsValuedAtLatestFillPriceInstrumentIds.length
            ? '; holding(s) valued at latest fill price (no visible bar): ' +
              escapeHtml(terminalValuation.holdingsValuedAtLatestFillPriceInstrumentIds.join(', '))
            : '') +
        '.</p>' +
        '<p class="muted">' +
        escapeHtml(drawdownDetail) +
        ' ' +
        escapeHtml(xirrDetail) +
        '</p>' +
        '<p class="muted">Survivorship: ' +
        escapeHtml(data.survivorshipBiasStatement) +
        '</p></section>' +
        '<section><h2>Benchmark and risk-adjusted metrics</h2><div class="table-wrap"><table><thead><tr><th>Metric</th><th class="numeric">Value</th><th>Status</th></tr></thead><tbody>' +
        riskRows +
        '</tbody></table></div>' +
        '<p class="muted">Each metric is reported only when its explicit configuration was supplied and the data supports it; otherwise it stays unavailable with its reason. Ratios are descriptive reports only and are never used for cash accounting.</p></section>' +
        '<section><h2>Run provenance</h2><div class="table-wrap"><table><thead><tr><th>Item</th><th>Detail</th></tr></thead><tbody>' +
        provenanceRows +
        '</tbody></table></div></section>' +
        '<section><h2>Dataset versions</h2><div class="table-wrap"><table><thead><tr><th>Dataset</th><th class="numeric">Version</th><th>Instrument</th><th>Content digest</th></tr></thead><tbody>' +
        datasetRows +
        '</tbody></table></div></section>' +
        '<section><h2>Per-decision audit trail</h2><div class="table-wrap"><table><thead><tr><th>Decision</th><th class="numeric">Cash</th><th>Holdings</th><th class="numeric">Portfolio value</th><th>Orders</th><th class="numeric">Withheld bars</th><th class="numeric">Withheld memberships</th></tr></thead><tbody>' +
        decisionRows +
        '</tbody></table></div>' +
        '<p class="muted">A decision’s own orders are pending until their fill session opens, so cash and holdings at that decision reflect earlier fills only.</p></section>' +
        '<section><h2>Orders</h2><div class="table-wrap"><table><thead><tr><th>Decision</th><th>Instrument</th><th>Side</th><th class="numeric">Requested</th><th class="numeric">Filled</th><th class="numeric">Shortfall</th><th>Status</th><th>Executed</th><th class="numeric">Price</th><th class="numeric">Gross</th><th class="numeric">Fees</th><th class="numeric">Slippage</th><th class="numeric">Net cash</th><th>Shortfall reasons</th></tr></thead><tbody>' +
        orderRows +
        '</tbody></table></div></section>' +
        '<section><h2>Corporate actions</h2><p class="muted">' +
        escapeHtml(data.corporateActionLimitation) +
        '</p><p class="muted">' +
        escapeHtml(data.corporateActionAdjustmentLimitation) +
        '</p><h3>Adjustments applied</h3><div class="table-wrap"><table><thead><tr><th>Event</th><th>Instrument</th><th>Type</th><th>Effective</th><th>Applied</th><th class="numeric">Quantity before</th><th class="numeric">Quantity after</th><th class="numeric">Cash credit</th></tr></thead><tbody>' +
        adjustmentRows +
        '</tbody></table></div>' +
        '<h3>Evidence enforced</h3><div class="table-wrap"><table><thead><tr><th>Event</th><th>Instrument</th><th>Type</th><th>Effective</th><th>Available</th><th>Source kind</th><th>Source evidence</th></tr></thead><tbody>' +
        eventRows +
        '</tbody></table></div></section>' +
        '<section><h2>Limitations and disclosures</h2><ul>' +
        limitations +
        '</ul><p class="muted">' +
        escapeHtml(data.executionTimingLimitation) +
        '</p><p class="muted">' +
        escapeHtml(data.quantityPolicyLimitation) +
        '</p></section>' +
        '<footer><strong>Methodology and limitations</strong><p>Terminal valuation methodology ' +
        escapeHtml(terminalValuation.methodology) +
        ': ' +
        escapeHtml(terminalValuation.disclosure) +
        '</p><p>Cash, holdings, costs and slippage come from the deterministic simulator: fills execute at the open of the next eligible trading session after each decision, with explicitly configured costs and taxes. Total return is final portfolio value minus initial capital, divided by initial capital. XIRR is the simulator money-weighted return from the initial capital outflow at the run start and the final portfolio value at the last decision; an unavailable XIRR stays unavailable. Drawdown is computed over the per-decision portfolio valuation path.</p>' +
        '<p>No broker connection, live order, real-time market-data fetch, household-ledger read or write, FX conversion, corporate-action price adjustment beyond the recorded opt-ins, tax advice, risk score, recommendation or trading instruction is included. This standalone report contains no scripts, remote assets or network dependencies.</p></footer>' +
        '</main></body></html>'
    );
}

/** Spreadsheet-safe CSV export of the exact run figures (no new data). */
export function backtestRunReportToCsv(run) {
    const data = validateBacktestRunReport(run);
    const header = [
        'RecordType',
        'RunId',
        'EngineVersion',
        'ExecutionTiming',
        'ConfigurationId',
        'Currency',
        'DecisionAt',
        'InstrumentId',
        'Side',
        'RequestedQuantity',
        'FilledQuantity',
        'ShortfallQuantity',
        'ExecutionAt',
        'ExecutedPricePaise',
        'GrossPaise',
        'FeesPaise',
        'SlippagePaise',
        'NetCashPaise',
        'CashPaise',
        'PortfolioValuePaise',
        'InitialCapitalPaise',
        'TotalReturn',
        'MaxDrawdown',
        'Xirr',
        'MetricName',
        'MetricValue',
        'Status',
        'Reason',
    ];
    const columnCount = header.length;
    const metrics = data.metrics;
    const blank = () => Array.from({ length: columnCount }, () => '');
    const runColumns = (row) => {
        row[1] = csvText(data.runId);
        row[2] = csvText(data.engineVersion);
        row[3] = csvText(data.executionTiming);
        row[4] = csvText(data.configurationId);
        row[5] = csvText(data.currency);
        return row;
    };
    const rows = [];
    const summary = runColumns(blank());
    summary[0] = csvText('Summary');
    summary[18] = csvInt(metrics.finalCashMinorUnits);
    summary[19] = csvInt(metrics.finalPortfolioValueMinorUnits);
    summary[20] = csvInt(metrics.initialCapitalMinorUnits);
    summary[21] = csvNumber(metrics.totalReturn);
    summary[22] = csvNumber(metrics.maxDrawdown);
    summary[23] = csvNumber(metrics.xirr);
    summary[26] = csvText('available');
    summary[27] = csvText('');
    rows.push(summary.join(','));
    const terminalValuation = terminalValuationOf(metrics);
    for (const [label, value, status, reason] of [
        ['Final cash (paise)', terminalValuation.cashMinorUnits, 'cash component', ''],
        [
            'Final holdings value (paise)',
            terminalValuation.holdingsValueMinorUnits,
            'holdings component',
            '',
        ],
        ['Cash share of final value', terminalValuation.cashShareOfTotal, 'available', ''],
        ['Holdings share of final value', terminalValuation.holdingsShareOfTotal, 'available', ''],
        [
            'Terminal valuation methodology',
            null,
            terminalValuation.methodology,
            terminalValuation.disclosure +
                ' Holdings valued at latest fill price (no visible bar): ' +
                (terminalValuation.holdingsValuedAtLatestFillPriceInstrumentIds.join(' ') ||
                    'none recorded') +
                '. Is verified market price: no.',
        ],
    ]) {
        const row = runColumns(blank());
        row[0] = csvText('Metric');
        row[24] = csvText(label);
        row[25] = csvNumber(value);
        row[26] = csvText(status);
        row[27] = csvText(reason);
        rows.push(row.join(','));
    }
    for (const [key, label] of RISK_METRICS) {
        const row = runColumns(blank());
        row[0] = csvText('Metric');
        row[24] = csvText(label);
        row[25] = csvNumber(metrics[key]);
        row[26] = csvText(metrics[key] === null ? 'unavailable' : 'available');
        row[27] = csvText(metrics[key + 'UnavailableReason'] ?? '');
        rows.push(row.join(','));
    }
    // CAGR, win rate and exposure are proportions like the risk
    // metrics above; trade statistics are counts and paise amounts.
    for (const [key, label] of [
        ['cagr', 'CAGR'],
        ['winRate', 'Win rate'],
        ['averageExposure', 'Average exposure'],
        ['maxExposure', 'Maximum exposure'],
        ['timeInMarket', 'Time in market'],
    ]) {
        const row = runColumns(blank());
        row[0] = csvText('Metric');
        row[24] = csvText(label);
        row[25] = csvNumber(metrics[key]);
        row[26] = csvText(metrics[key] === null ? 'unavailable' : 'available');
        row[27] = csvText(metrics[key + 'UnavailableReason'] ?? '');
        rows.push(row.join(','));
    }
    const tradeStatistics = metrics.tradeStatistics;
    for (const [label, value] of [
        ['Closed trades', tradeStatistics.closedTradeCount],
        ['Winning trades', tradeStatistics.winningTradeCount],
        ['Losing trades', tradeStatistics.losingTradeCount],
        ['Breakeven trades', tradeStatistics.breakevenTradeCount],
        ['Total realised P&L (paise)', tradeStatistics.totalRealizedMinorUnits],
        ['Gross winning P&L (paise)', tradeStatistics.grossWinningMinorUnits],
        ['Gross losing P&L (paise)', tradeStatistics.grossLosingMinorUnits],
        ['Profit factor', tradeStatistics.profitFactor],
        ['Average win (paise)', tradeStatistics.averageWinMinorUnits],
        ['Average loss (paise)', tradeStatistics.averageLossMinorUnits],
        ['Largest win (paise)', tradeStatistics.largestWinMinorUnits],
        ['Largest loss (paise)', tradeStatistics.largestLossMinorUnits],
        ['Open trades', tradeStatistics.openTradeCount],
        ['Open position value (paise)', tradeStatistics.openPositionValueMinorUnits],
        ['Unmatched sell quantity', tradeStatistics.unmatchedSellQuantity],
    ]) {
        const row = runColumns(blank());
        row[0] = csvText('Metric');
        row[24] = csvText(label);
        row[25] = csvNumber(value);
        row[26] = csvText(value === null ? 'unavailable' : 'available');
        rows.push(row.join(','));
    }
    for (const dataset of data.datasetVersions) {
        const row = runColumns(blank());
        row[0] = csvText('Dataset');
        row[7] = csvText(dataset.instrumentId);
        row[26] = csvText('version ' + dataset.version);
        row[27] = csvText(dataset.id + ' · ' + dataset.contentDigest);
        rows.push(row.join(','));
    }
    for (const decision of data.decisions) {
        const row = runColumns(blank());
        row[0] = csvText('Decision');
        row[6] = csvText(decision.decisionAt);
        row[18] = csvInt(decision.cashMinorUnits);
        row[19] = csvInt(decision.portfolioValueMinorUnits);
        row[26] = csvText('available');
        row[27] = csvText(
            'withheld-bars ' +
                decision.withheldBarCount +
                ' withheld-memberships ' +
                decision.withheldMembershipCount +
                ' withheld-corporate-actions ' +
                decision.withheldCorporateActionCount +
                (decision.excludedByCorporateActionInstrumentIds.length
                    ? ' excluded ' + decision.excludedByCorporateActionInstrumentIds.join(' ')
                    : ''),
        );
        rows.push(row.join(','));
        for (const holding of decision.holdings) {
            const holdingRow = runColumns(blank());
            holdingRow[0] = csvText('Holding');
            holdingRow[6] = csvText(decision.decisionAt);
            holdingRow[7] = csvText(holding.instrumentId);
            holdingRow[9] = csvNumber(holding.quantity);
            holdingRow[26] = csvText('held');
            rows.push(holdingRow.join(','));
        }
        for (const order of decision.orders) {
            const orderRow = runColumns(blank());
            orderRow[0] = csvText('Order');
            orderRow[6] = csvText(decision.decisionAt);
            orderRow[7] = csvText(order.instrumentId);
            orderRow[8] = csvText(order.side);
            orderRow[9] = csvNumber(order.requestedQuantity);
            orderRow[10] = csvNumber(order.filledQuantity);
            orderRow[11] = csvNumber(order.shortfallQuantity);
            orderRow[12] = csvText(order.executionAt ?? '');
            orderRow[13] = csvInt(order.executedPriceMinorUnits);
            orderRow[14] = csvInt(order.grossMinorUnits);
            orderRow[15] = csvInt(
                order.fixedFeeMinorUnits + order.proportionalCommissionMinorUnits,
            );
            orderRow[16] = csvInt(order.slippageMinorUnits);
            orderRow[17] = csvInt(order.netCashMinorUnits);
            orderRow[26] = csvText(order.status);
            orderRow[27] = csvText(order.shortfallReasons.join(' '));
            rows.push(orderRow.join(','));
        }
    }
    for (const item of [...data.limitations, ...data.disclosures]) {
        const row = runColumns(blank());
        row[0] = csvText('Disclosure');
        row[27] = csvText(item);
        rows.push(row.join(','));
    }
    return [header.join(','), ...rows].join('\r\n') + '\r\n';
}
