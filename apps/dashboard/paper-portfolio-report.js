const ORDER_STATUSES = ['open', 'filled', 'partially-filled', 'rejected', 'expired', 'cancelled'];
// Ruling 1A: mirror of packages/backtesting/src/terminal-valuation.ts.
// Portfolio value is a hybrid cash-adjusted total, never a verified
// market price; cash is disclosed separately from holdings.
const VALUATION_METHODOLOGY = 'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price';
const VALUATION_DISCLOSURE =
    'Hybrid cash-adjusted valuation (ruling 1A): the total is settled cash plus holdings, ' +
    'with each holding valued at the latest visible close in the valuation view, or at its ' +
    'latest fill price when no bar is visible for that holding (those instruments are named ' +
    'in the breakdown). The cash component is disclosed separately from the holdings ' +
    'component. This cash-adjusted total is not a verified market price and must not be ' +
    'presented as one; no stale or later price is substituted and no price is invented.';
const EVENT_KINDS = [
    'account-created',
    'order-placed',
    'order-cancelled',
    'order-filled',
    'order-partially-filled',
    'order-rejected',
    'order-expired',
    'dividend-credited',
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

function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(label + ' must be a finite number.');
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

function validatePosition(position, index) {
    const label = 'Paper position ' + (index + 1);
    if (
        !position ||
        typeof position !== 'object' ||
        typeof position.instrumentId !== 'string' ||
        !position.instrumentId.trim()
    ) {
        throw new RangeError(label + ' has an invalid instrument id.');
    }
    finiteInt(position.quantity, label + ' quantity', { minimum: 0 });
    finiteInt(position.costBasisMinorUnits, label + ' cost basis', { minimum: 0 });
    finiteInt(position.currentPriceMinorUnits, label + ' current price', { minimum: 0 });
    if (typeof position.valuedAtFillPrice !== 'boolean')
        throw new RangeError(label + ' valuedAtFillPrice must be a boolean.');
    finiteInt(position.valueMinorUnits, label + ' value', { minimum: 0 });
    finiteInt(position.unrealizedPnlMinorUnits, label + ' unrealised P&L');
}

function validateOrder(order, index) {
    const label = 'Paper order ' + (index + 1);
    if (
        !order ||
        typeof order !== 'object' ||
        typeof order.id !== 'string' ||
        !order.id.trim() ||
        typeof order.instrumentId !== 'string' ||
        !order.instrumentId.trim() ||
        !['buy', 'sell'].includes(order.side) ||
        !ORDER_STATUSES.includes(order.status)
    ) {
        throw new RangeError(label + ' has invalid identity, side or status.');
    }
    finiteInt(order.requestedQuantity, label + ' requested quantity', { minimum: 1 });
    canonicalTimestamp(order.placedAt, label + ' placedAt');
    nullableTimestamp(order.cancelledAt, label + ' cancelledAt');
    finiteInt(order.filledQuantity, label + ' filled quantity', { minimum: 0 });
    finiteInt(order.shortfallQuantity, label + ' shortfall quantity', { minimum: 0 });
    if (
        !Array.isArray(order.shortfallReasons) ||
        order.shortfallReasons.some((item) => typeof item !== 'string')
    ) {
        throw new RangeError(label + ' shortfall reasons must be an array of text.');
    }
    nullableTimestamp(order.executionAt, label + ' executionAt');
    nullableInt(order.executedPriceMinorUnits, label + ' executed price', { minimum: 0 });
    finiteInt(order.grossMinorUnits, label + ' gross', { minimum: 0 });
    finiteInt(order.fixedFeeMinorUnits, label + ' fixed fee', { minimum: 0 });
    finiteInt(order.proportionalCommissionMinorUnits, label + ' proportional commission', {
        minimum: 0,
    });
    finiteInt(order.slippageMinorUnits, label + ' slippage', { minimum: 0 });
    finiteInt(order.taxMinorUnits, label + ' tax', { minimum: 0 });
    finiteInt(order.netCashMinorUnits, label + ' net cash');
    finiteInt(order.paperNetCashMinorUnits, label + ' paper net cash');
}

function validateFill(fill, index) {
    const label = 'Paper fill ' + (index + 1);
    if (
        !fill ||
        typeof fill !== 'object' ||
        typeof fill.orderId !== 'string' ||
        !fill.orderId.trim() ||
        typeof fill.instrumentId !== 'string' ||
        !fill.instrumentId.trim() ||
        !['buy', 'sell'].includes(fill.side)
    ) {
        throw new RangeError(label + ' has invalid identity or side.');
    }
    finiteInt(fill.filledQuantity, label + ' filled quantity', { minimum: 1 });
    canonicalTimestamp(fill.executionAt, label + ' executionAt');
    finiteInt(fill.executedPriceMinorUnits, label + ' executed price', { minimum: 0 });
    finiteInt(fill.grossMinorUnits, label + ' gross', { minimum: 0 });
    finiteInt(fill.fixedFeeMinorUnits, label + ' fixed fee', { minimum: 0 });
    finiteInt(fill.proportionalCommissionMinorUnits, label + ' proportional commission', {
        minimum: 0,
    });
    finiteInt(fill.slippageMinorUnits, label + ' slippage', { minimum: 0 });
    finiteInt(fill.taxMinorUnits, label + ' tax', { minimum: 0 });
    finiteInt(fill.paperNetCashMinorUnits, label + ' paper net cash');
}

function validateEvent(event, index) {
    const label = 'Paper event ' + (index + 1);
    if (
        !event ||
        typeof event !== 'object' ||
        !EVENT_KINDS.includes(event.kind) ||
        typeof event.detail !== 'string' ||
        !event.detail.trim()
    ) {
        throw new RangeError(label + ' has an invalid kind or detail.');
    }
    finiteInt(event.sequence, label + ' sequence', { minimum: 0 });
    canonicalTimestamp(event.at, label + ' at');
    if (typeof event.paperAccountId !== 'string' || !event.paperAccountId.trim()) {
        throw new RangeError(label + ' has an invalid paper account id.');
    }
    if (event.orderId !== null && typeof event.orderId !== 'string')
        throw new RangeError(label + ' order id must be text or null.');
    if (event.instrumentId !== null && typeof event.instrumentId !== 'string')
        throw new RangeError(label + ' instrument id must be text or null.');
    nullableInt(event.filledQuantity, label + ' filled quantity', { minimum: 0 });
    nullableInt(event.executedPriceMinorUnits, label + ' executed price', { minimum: 0 });
    nullableInt(event.grossMinorUnits, label + ' gross', { minimum: 0 });
    nullableInt(event.feesMinorUnits, label + ' fees', { minimum: 0 });
    nullableInt(event.taxMinorUnits, label + ' tax', { minimum: 0 });
    nullableInt(event.cashMinorUnitsAfter, label + ' cash after');
    // Dividend-credited events carry the credited income; other
    // kinds carry none. Fields absent from older reports read as null.
    const incomeMinorUnits = event.incomeMinorUnits ?? null;
    const incomeQuantityShares = event.incomeQuantityShares ?? null;
    const incomeEventId = event.incomeEventId ?? null;
    nullableInt(incomeMinorUnits, label + ' income', { minimum: 0 });
    nullableInt(incomeQuantityShares, label + ' income shares', { minimum: 0 });
    if (incomeEventId !== null && typeof incomeEventId !== 'string') {
        throw new RangeError(label + ' income event id must be text or null.');
    }
    if (event.kind === 'dividend-credited') {
        if (event.orderId !== null) {
            throw new RangeError(label + ' is a dividend event but references an order.');
        }
        if (!incomeMinorUnits || !incomeQuantityShares || !incomeEventId) {
            throw new RangeError(label + ' is a dividend event but carries no credited income.');
        }
    } else if (
        incomeMinorUnits !== null ||
        incomeQuantityShares !== null ||
        incomeEventId !== null
    ) {
        throw new RangeError(label + ' is not a dividend event but carries income fields.');
    }
}

/**
 * Validate a `PaperPortfolioReport` and check the identities the paper
 * portfolio guarantees, so an export can never silently show
 * inconsistent figures: portfolio value is cash plus holdings value,
 * unrealised P&L is the sum over positions, total costs are fees plus
 * taxes, and value minus initial capital equals realised plus
 * unrealised P&L less fees and taxes plus income (integer paise).
 * Income fields added in cycle 4 default to zero / empty for reports
 * produced before them, so older reports still validate. Every figure
 * is in integer paise (INR); no FX conversion, price lookup or
 * estimate is performed here.
 */
export function validatePaperPortfolioReport(report) {
    if (
        !report ||
        typeof report !== 'object' ||
        typeof report.paperAccountId !== 'string' ||
        !report.paperAccountId.trim() ||
        report.currency !== 'INR' ||
        typeof report.engineVersion !== 'string' ||
        !report.engineVersion.trim() ||
        report.executionTiming !== 'next-bar-open' ||
        !Array.isArray(report.positions) ||
        !Array.isArray(report.orders) ||
        !Array.isArray(report.fills) ||
        !Array.isArray(report.events) ||
        !Array.isArray(report.limitations)
    ) {
        throw new TypeError('A validated paper portfolio report (INR, next-bar-open) is required.');
    }
    canonicalTimestamp(report.asOf, 'Paper report as-of timestamp');
    finiteInt(report.initialCapitalMinorUnits, 'Paper initial capital', { minimum: 1 });
    finiteInt(report.cashMinorUnits, 'Paper cash');
    finiteInt(report.portfolioValueMinorUnits, 'Paper portfolio value', { minimum: 0 });
    finiteInt(report.realizedPnlMinorUnits, 'Paper realised P&L');
    finiteInt(report.unrealizedPnlMinorUnits, 'Paper unrealised P&L');
    finiteInt(report.totalFeesMinorUnits, 'Paper total fees', { minimum: 0 });
    finiteInt(report.totalTaxesMinorUnits, 'Paper total taxes', { minimum: 0 });
    finiteInt(report.totalSlippageMinorUnits, 'Paper total slippage', { minimum: 0 });
    finiteInt(report.totalCostsMinorUnits, 'Paper total costs', { minimum: 0 });
    finiteNumber(report.totalReturn, 'Paper total return');
    if (report.maxDrawdown !== null) finiteNumber(report.maxDrawdown, 'Paper maximum drawdown');
    nullableReason(report.maxDrawdownUnavailableReason, 'Paper drawdown unavailable reason');
    nullableTimestamp(report.drawdownPeakAt, 'Paper drawdown peak');
    nullableTimestamp(report.drawdownTroughAt, 'Paper drawdown trough');
    nullableTimestamp(report.drawdownRecoveryAt, 'Paper drawdown recovery');
    if (report.xirr !== null) finiteNumber(report.xirr, 'Paper XIRR');
    nullableReason(report.xirrUnavailableReason, 'Paper XIRR unavailable reason');
    if (
        report.metricsPendingFillNote !== null &&
        typeof report.metricsPendingFillNote !== 'string'
    ) {
        throw new RangeError('Paper pending-fill note must be text or null.');
    }
    if (
        !Array.isArray(report.openOrderIds) ||
        report.openOrderIds.some((id) => typeof id !== 'string')
    ) {
        throw new RangeError('Paper open order ids must be an array of text.');
    }
    report.positions.forEach(validatePosition);
    report.orders.forEach(validateOrder);
    report.fills.forEach(validateFill);
    report.events.forEach(validateEvent);
    for (const metric of [
        'volatility',
        'sharpeRatio',
        'sortinoRatio',
        'turnover',
        'benchmarkTotalReturn',
        'alphaVsBenchmark',
        'trackingError',
        'informationRatio',
    ]) {
        if (report[metric] !== null && report[metric] !== undefined)
            finiteNumber(report[metric], 'Paper ' + metric);
        nullableReason(
            report[metric + 'UnavailableReason'],
            'Paper ' + metric + ' unavailable reason',
        );
    }
    if (report.limitations.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new RangeError('Paper limitations must be non-empty text.');
    }
    const holdingsValue = report.positions.reduce((total, item) => total + item.valueMinorUnits, 0);
    if (report.portfolioValueMinorUnits !== report.cashMinorUnits + holdingsValue) {
        throw new RangeError('Paper portfolio value must equal cash plus holdings value.');
    }
    if (
        report.holdingsValueMinorUnits !== undefined &&
        report.holdingsValueMinorUnits !== holdingsValue
    ) {
        throw new RangeError('Paper holdings value must equal the sum of position values.');
    }
    if (report.valuationBreakdown !== undefined) {
        const breakdown = report.valuationBreakdown;
        if (!breakdown || typeof breakdown !== 'object') {
            throw new RangeError('Paper valuation breakdown must be an object.');
        }
        if (breakdown.methodology !== VALUATION_METHODOLOGY) {
            throw new RangeError(
                'Paper valuation methodology must be ' +
                    VALUATION_METHODOLOGY +
                    '; a cash-adjusted hybrid total must not be relabelled.',
            );
        }
        if (breakdown.disclosure !== VALUATION_DISCLOSURE) {
            throw new RangeError(
                'Paper valuation disclosure must be the ruling 1A disclosure verbatim.',
            );
        }
        if (breakdown.isVerifiedMarketPrice !== false) {
            throw new RangeError(
                'Paper valuation must record isVerifiedMarketPrice: false; a cash-adjusted hybrid total is not a verified market price.',
            );
        }
        if (
            breakdown.totalValueMinorUnits !== report.portfolioValueMinorUnits ||
            breakdown.cashMinorUnits !== report.cashMinorUnits ||
            breakdown.holdingsValueMinorUnits !== holdingsValue
        ) {
            throw new RangeError(
                'Paper valuation breakdown must reconcile cash plus holdings to the portfolio value.',
            );
        }
    }
    const unrealized = report.positions.reduce(
        (total, item) => total + item.unrealizedPnlMinorUnits,
        0,
    );
    if (report.unrealizedPnlMinorUnits !== unrealized) {
        throw new RangeError('Paper unrealised P&L must equal the sum over positions.');
    }
    if (report.totalCostsMinorUnits !== report.totalFeesMinorUnits + report.totalTaxesMinorUnits) {
        throw new RangeError('Paper total costs must equal fees plus taxes.');
    }
    // Income (cycle 4): dividend cash credited under the CORP-008
    // opt-in, interest always zero. Fields absent from older reports
    // read as zero / empty, so those reports still validate.
    const totalDividendIncomeMinorUnits = report.totalDividendIncomeMinorUnits ?? 0;
    const totalInterestIncomeMinorUnits = report.totalInterestIncomeMinorUnits ?? 0;
    const totalIncomeMinorUnits = report.totalIncomeMinorUnits ?? 0;
    finiteInt(totalDividendIncomeMinorUnits, 'Paper total dividend income', { minimum: 0 });
    finiteInt(totalInterestIncomeMinorUnits, 'Paper total interest income', { minimum: 0 });
    finiteInt(totalIncomeMinorUnits, 'Paper total income', { minimum: 0 });
    if (totalIncomeMinorUnits !== totalDividendIncomeMinorUnits + totalInterestIncomeMinorUnits) {
        throw new RangeError('Paper total income must equal dividend plus interest income.');
    }
    const incomeEvents = report.incomeEvents ?? [];
    const incomeByInstrument = report.incomeByInstrument ?? [];
    const cashMovements = report.cashMovements ?? [];
    if (
        !Array.isArray(incomeEvents) ||
        !Array.isArray(incomeByInstrument) ||
        !Array.isArray(cashMovements)
    ) {
        throw new RangeError(
            'Paper income events, per-instrument income and cash movements must be arrays.',
        );
    }
    const incomeTotal = incomeEvents.reduce((total, item) => {
        if (!item || typeof item !== 'object') {
            throw new RangeError('Paper income events must be objects.');
        }
        finiteInt(item.amountMinorUnits, 'Paper income amount', { minimum: 0 });
        finiteInt(item.quantityShares, 'Paper income shares', { minimum: 0 });
        finiteInt(item.amountPerShareMinorUnits, 'Paper income per share', { minimum: 0 });
        if (item.amountMinorUnits !== item.quantityShares * item.amountPerShareMinorUnits) {
            throw new RangeError(
                'Paper income amount must equal shares held x dividend per share.',
            );
        }
        return total + item.amountMinorUnits;
    }, 0);
    if (incomeTotal !== totalDividendIncomeMinorUnits) {
        throw new RangeError('Paper income events must total the reported dividend income.');
    }
    const instrumentIncomeTotal = incomeByInstrument.reduce((total, item) => {
        if (!item || typeof item !== 'object') {
            throw new RangeError('Paper per-instrument income rows must be objects.');
        }
        finiteInt(item.totalIncomeMinorUnits, 'Paper per-instrument income', { minimum: 0 });
        return total + item.totalIncomeMinorUnits;
    }, 0);
    if (instrumentIncomeTotal !== totalIncomeMinorUnits) {
        throw new RangeError('Paper per-instrument income must total the reported income.');
    }
    // Cash ledger: the movements sum exactly to virtual cash, each
    // carrying the running balance after it.
    let runningCash = 0;
    for (const item of cashMovements) {
        if (!item || typeof item !== 'object') {
            throw new RangeError('Paper cash movements must be objects.');
        }
        finiteInt(item.amountMinorUnits, 'Paper cash movement amount');
        finiteInt(item.cashMinorUnitsAfter, 'Paper cash movement cash after', { minimum: 0 });
        runningCash += item.amountMinorUnits;
        if (item.cashMinorUnitsAfter !== runningCash) {
            throw new RangeError('Paper cash movement cash after must equal the running cash sum.');
        }
    }
    if (cashMovements.length > 0 && runningCash !== report.cashMinorUnits) {
        throw new RangeError('Paper cash movements must sum to virtual cash.');
    }
    if (
        report.portfolioValueMinorUnits - report.initialCapitalMinorUnits !==
        report.realizedPnlMinorUnits +
            report.unrealizedPnlMinorUnits -
            report.totalFeesMinorUnits -
            report.totalTaxesMinorUnits +
            totalIncomeMinorUnits
    ) {
        throw new RangeError(
            'Paper portfolio identity does not hold: value minus initial capital must equal realised plus unrealised P&L less fees and taxes plus income.',
        );
    }
    return report;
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

/** Render a local-only standalone (script-free) HTML report from a validated paper portfolio report. */
export function renderPaperPortfolioReportHtml(report, generatedAt = new Date().toISOString()) {
    const data = validatePaperPortfolioReport(report);
    const generated = canonicalTimestamp(generatedAt, 'Report generation timestamp');
    const holdingsValue = data.positions.reduce((total, item) => total + item.valueMinorUnits, 0);
    const totalDividendIncomeMinorUnits = data.totalDividendIncomeMinorUnits ?? 0;
    const totalInterestIncomeMinorUnits = data.totalInterestIncomeMinorUnits ?? 0;
    const totalIncomeMinorUnits = data.totalIncomeMinorUnits ?? 0;
    const incomeEvents = data.incomeEvents ?? [];
    const incomeByInstrument = data.incomeByInstrument ?? [];
    const cashMovements = data.cashMovements ?? [];
    const valuation = data.valuationBreakdown ?? {
        methodology: VALUATION_METHODOLOGY,
        disclosure: VALUATION_DISCLOSURE,
        holdingsValuedAtLatestFillPriceInstrumentIds: data.positions
            .filter((item) => item.valuedAtFillPrice)
            .map((item) => item.instrumentId),
    };
    const metrics = [
        ['Paper account', data.paperAccountId],
        ['Cash (virtual, cash component)', money(data.cashMinorUnits)],
        ['Holdings value (holdings component)', money(holdingsValue)],
        [
            'Total portfolio value (hybrid cash-adjusted, not a verified market price)',
            money(data.portfolioValueMinorUnits),
        ],
        ['Valuation methodology', valuation.methodology],
        ['Initial virtual capital', money(data.initialCapitalMinorUnits)],
        ['Total return', percent(data.totalReturn)],
        ['Maximum drawdown', metricText(data.maxDrawdown, data.maxDrawdownUnavailableReason)],
        ['Annualised return (XIRR)', metricText(data.xirr, data.xirrUnavailableReason)],
        ['Realised P&L', money(data.realizedPnlMinorUnits)],
        ['Unrealised P&L', money(data.unrealizedPnlMinorUnits)],
        ['Fees', money(data.totalFeesMinorUnits)],
        ['Taxes', money(data.totalTaxesMinorUnits)],
        ['Total costs (fees + taxes)', money(data.totalCostsMinorUnits)],
        ['Slippage (inside executed prices)', money(data.totalSlippageMinorUnits)],
        ['Dividend income', money(totalDividendIncomeMinorUnits)],
        ['Interest income', money(totalInterestIncomeMinorUnits)],
        ['Total income', money(totalIncomeMinorUnits)],
        ['Income yield on initial capital', percent(data.incomeYieldOnInitialCapital ?? 0)],
        [
            'Income yield on portfolio value',
            data.incomeYieldOnPortfolioValue === null ||
            data.incomeYieldOnPortfolioValue === undefined
                ? 'Unavailable — ' +
                  (data.incomeYieldOnPortfolioValueUnavailableReason ?? 'no reason recorded')
                : percent(data.incomeYieldOnPortfolioValue),
        ],
    ];
    const cards = metrics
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
        data.maxDrawdown === null
            ? 'Drawdown is unavailable: ' +
              (data.maxDrawdownUnavailableReason ?? 'no reason recorded') +
              '.'
            : 'Peak ' +
              (data.drawdownPeakAt ? timestampLabel(data.drawdownPeakAt) : '—') +
              ' · trough ' +
              (data.drawdownTroughAt ? timestampLabel(data.drawdownTroughAt) : '—') +
              ' · recovery ' +
              (data.drawdownRecoveryAt
                  ? timestampLabel(data.drawdownRecoveryAt)
                  : 'not recovered by the report time') +
              '.';
    const xirrDetail =
        data.xirr === null
            ? 'XIRR is unavailable: ' + (data.xirrUnavailableReason ?? 'no reason recorded') + '.'
            : 'XIRR is the simulator money-weighted return: initial virtual capital as the outflow at the run start, hybrid cash-adjusted final portfolio value (cash plus holdings, not a verified market price) at the last settled decision.';
    const positionRows =
        data.positions
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.quantity)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.costBasisMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.currentPriceMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.valueMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.unrealizedPnlMinorUnits)) +
                    '</td><td>' +
                    escapeHtml(
                        item.valuedAtFillPrice
                            ? 'Latest fill price (no visible bar)'
                            : 'Latest visible close',
                    ) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="7">No open positions at the report time.</td></tr>';
    const orderRows =
        data.orders
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.id) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(item.side) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.requestedQuantity)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.filledQuantity)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.shortfallQuantity)) +
                    '</td><td>' +
                    escapeHtml(item.status) +
                    '</td><td>' +
                    escapeHtml(item.executionAt ? timestampLabel(item.executionAt) : '—') +
                    '</td><td class="numeric">' +
                    escapeHtml(
                        item.executedPriceMinorUnits === null
                            ? '—'
                            : money(item.executedPriceMinorUnits),
                    ) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.grossMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.taxMinorUnits)) +
                    '</td><td>' +
                    escapeHtml(item.shortfallReasons.join(' ') || '—') +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="12">No orders were placed.</td></tr>';
    const fillRows =
        data.fills
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.orderId) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(item.side) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.filledQuantity)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.executionAt)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.executedPriceMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.grossMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(
                        money(item.fixedFeeMinorUnits + item.proportionalCommissionMinorUnits),
                    ) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.slippageMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.taxMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.paperNetCashMinorUnits)) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="11">No fills have settled.</td></tr>';
    const eventRows =
        data.events
            .map(
                (item) =>
                    '<tr><td class="numeric">' +
                    escapeHtml(String(item.sequence)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.at)) +
                    '</td><td>' +
                    escapeHtml(item.kind) +
                    '</td><td>' +
                    escapeHtml(item.orderId ?? '—') +
                    '</td><td>' +
                    escapeHtml(item.instrumentId ?? '—') +
                    '</td><td>' +
                    escapeHtml(item.detail) +
                    '</td><td class="numeric">' +
                    escapeHtml(
                        item.cashMinorUnitsAfter === null ? '—' : money(item.cashMinorUnitsAfter),
                    ) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="7">No events recorded.</td></tr>';
    const limitations = data.limitations
        .map((item) => '<li>' + escapeHtml(item) + '</li>')
        .join('');
    const incomeRows =
        incomeEvents
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.eventId) +
                    '</td><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.effectiveAt)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.appliedAt)) +
                    '</td><td class="numeric">' +
                    escapeHtml(String(item.quantityShares)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.amountPerShareMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.amountMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.cashAfterMinorUnits)) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="8">No dividend income was credited.</td></tr>';
    const instrumentIncomeRows =
        incomeByInstrument
            .map(
                (item) =>
                    '<tr><td>' +
                    escapeHtml(item.instrumentId) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.dividendIncomeMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.interestIncomeMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.totalIncomeMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(
                        item.dividendYieldOnCost === null || item.dividendYieldOnCost === undefined
                            ? 'Unavailable — ' +
                                  (item.dividendYieldOnCostUnavailableReason ??
                                      'no reason recorded')
                            : percent(item.dividendYieldOnCost),
                    ) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="5">No instrument received dividend income.</td></tr>';
    const cashMovementRows =
        cashMovements
            .map(
                (item) =>
                    '<tr><td class="numeric">' +
                    escapeHtml(String(item.sequence)) +
                    '</td><td>' +
                    escapeHtml(timestampLabel(item.at)) +
                    '</td><td>' +
                    escapeHtml(item.kind) +
                    '</td><td>' +
                    escapeHtml(item.orderId ?? item.incomeEventId ?? '—') +
                    '</td><td>' +
                    escapeHtml(item.instrumentId ?? '—') +
                    '</td><td>' +
                    escapeHtml(item.detail) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.amountMinorUnits)) +
                    '</td><td class="numeric">' +
                    escapeHtml(money(item.cashMinorUnitsAfter)) +
                    '</td></tr>',
            )
            .join('') || '<tr><td colspan="8">No cash movements recorded.</td></tr>';
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>PFO OS — Paper portfolio report</title><style>' +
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
        '</style></head><body><main><header><p class="muted">PFO OS · PRIVATE LOCAL REPORT · PAPER (SIMULATED) ACCOUNT</p><h1>Paper portfolio report</h1>' +
        '<p class="muted">Paper account: ' +
        escapeHtml(data.paperAccountId) +
        ' · Engine: ' +
        escapeHtml(data.engineVersion) +
        ' · Execution: ' +
        escapeHtml(data.executionTiming) +
        '<br>As-of (paper time): ' +
        escapeHtml(timestampLabel(data.asOf)) +
        ' UTC · Generated locally: ' +
        escapeHtml(timestampLabel(generated)) +
        ' UTC · INR only; no FX conversion is performed.</p>' +
        '<p class="muted">This is an isolated in-memory simulated account. Nothing here is a real holding, a broker order, or a household record; restarting the dashboard server discards the paper account.</p></header>' +
        '<section><h2>Portfolio summary</h2><div class="summary">' +
        cards +
        '</div>' +
        '<p class="muted">' +
        escapeHtml(drawdownDetail) +
        ' ' +
        escapeHtml(xirrDetail) +
        '</p>' +
        (data.metricsPendingFillNote
            ? '<p class="muted">Pending fill: ' + escapeHtml(data.metricsPendingFillNote) + '</p>'
            : '') +
        '</section>' +
        '<section><h2>Positions</h2><div class="table-wrap"><table><thead><tr><th>Instrument</th><th class="numeric">Quantity</th><th class="numeric">Cost basis</th><th class="numeric">Current price</th><th class="numeric">Value</th><th class="numeric">Unrealised P&amp;L</th><th>Valuation</th></tr></thead><tbody>' +
        positionRows +
        '</tbody></table></div></section>' +
        '<section><h2>Orders</h2><div class="table-wrap"><table><thead><tr><th>Order</th><th>Instrument</th><th>Side</th><th class="numeric">Requested</th><th class="numeric">Filled</th><th class="numeric">Shortfall</th><th>Status</th><th>Executed</th><th class="numeric">Price</th><th class="numeric">Gross</th><th class="numeric">Tax</th><th>Shortfall reasons</th></tr></thead><tbody>' +
        orderRows +
        '</tbody></table></div></section>' +
        '<section><h2>Fills</h2><div class="table-wrap"><table><thead><tr><th>Order</th><th>Instrument</th><th>Side</th><th class="numeric">Filled</th><th>Executed</th><th class="numeric">Price</th><th class="numeric">Gross</th><th class="numeric">Fees</th><th class="numeric">Slippage</th><th class="numeric">Tax</th><th class="numeric">Net cash</th></tr></thead><tbody>' +
        fillRows +
        '</tbody></table></div></section>' +
        '<section><h2>Income</h2><p class="muted">Dividend cash credited under the CORP-008 opt-in only; interest income is always zero because no interest-bearing cash balance is modelled. Yields are cumulative over the paper window, never annualised.</p><div class="table-wrap"><table><thead><tr><th>Event</th><th>Instrument</th><th>Effective</th><th>Applied</th><th class="numeric">Shares held</th><th class="numeric">Per share</th><th class="numeric">Amount credited</th><th class="numeric">Cash after</th></tr></thead><tbody>' +
        incomeRows +
        '</tbody></table></div><div class="table-wrap"><table><thead><tr><th>Instrument</th><th class="numeric">Dividend income</th><th class="numeric">Interest income</th><th class="numeric">Total income</th><th class="numeric">Dividend yield on cost</th></tr></thead><tbody>' +
        instrumentIncomeRows +
        '</tbody></table></div></section>' +
        '<section><h2>Cash movements</h2><div class="table-wrap"><table><thead><tr><th class="numeric">#</th><th>At</th><th>Kind</th><th>Order / income event</th><th>Instrument</th><th>Detail</th><th class="numeric">Amount</th><th class="numeric">Cash after</th></tr></thead><tbody>' +
        cashMovementRows +
        '</tbody></table></div></section>' +
        '<section><h2>Event history</h2><div class="table-wrap"><table><thead><tr><th class="numeric">#</th><th>At</th><th>Kind</th><th>Order</th><th>Instrument</th><th>Detail</th><th class="numeric">Cash after</th></tr></thead><tbody>' +
        eventRows +
        '</tbody></table></div></section>' +
        '<section><h2>Limitations and disclosures</h2><ul>' +
        limitations +
        '</ul></section>' +
        '<footer><strong>Methodology and limitations</strong><p>Valuation methodology ' +
        escapeHtml(valuation.methodology) +
        ': ' +
        escapeHtml(valuation.disclosure) +
        ' Cash ' +
        escapeHtml(money(data.cashMinorUnits)) +
        ' + holdings ' +
        escapeHtml(money(holdingsValue)) +
        ' = total ' +
        escapeHtml(money(data.portfolioValueMinorUnits)) +
        '.</p><p>Cash, positions, realised and unrealised P&amp;L, fees, taxes and slippage come from the paper portfolio replay of the deterministic simulator: fills execute at the open of the next eligible trading session after each decision, with explicitly configured costs and taxes. Realised P&amp;L is gross of fees and taxes; fees and taxes are reported separately and reduce cash. Total return is portfolio value minus initial virtual capital, divided by initial virtual capital. Income is dividend cash credited under the CORP-008 opt-in only (holdings x the evidenced dividend per share at the first decision where the event is visible); interest income is always zero because no interest-bearing cash balance is modelled, and yields are cumulative over the paper window, never annualised. The cash movement ledger (initial capital, fills, dividend credits) sums exactly to virtual cash. XIRR is the simulator money-weighted return from the initial capital outflow and the final portfolio value; an unavailable XIRR stays unavailable. Drawdown is computed over the tax-adjusted per-decision paper valuation path.</p>' +
        '<p>No broker connection, live order, real market-data fetch, household-ledger read or write, FX conversion, corporate-action price adjustment, tax advice, risk score, recommendation or trading instruction is included. This standalone report contains no scripts, remote assets or network dependencies.</p></footer>' +
        '</main></body></html>'
    );
}

/** Spreadsheet-safe CSV export of the exact paper report figures (no new data). */
export function paperPortfolioReportToCsv(report) {
    const data = validatePaperPortfolioReport(report);
    const header = [
        'RecordType',
        'PaperAccountId',
        'AsOf',
        'OrderId',
        'InstrumentId',
        'Side',
        'Quantity',
        'FilledQuantity',
        'ShortfallQuantity',
        'ExecutionAt',
        'ExecutedPricePaise',
        'GrossPaise',
        'FeesPaise',
        'TaxPaise',
        'SlippagePaise',
        'PaperNetCashPaise',
        'CashPaise',
        'PortfolioValuePaise',
        'TotalReturn',
        'MaxDrawdown',
        'Xirr',
        'Status',
        'Reason',
    ];
    const rows = [];
    rows.push(
        [
            csvText('Summary'),
            csvText(data.paperAccountId),
            csvText(data.asOf),
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            csvInt(data.totalFeesMinorUnits),
            csvInt(data.totalTaxesMinorUnits),
            csvInt(data.totalSlippageMinorUnits),
            '',
            csvInt(data.cashMinorUnits),
            csvInt(data.portfolioValueMinorUnits),
            csvNumber(data.totalReturn),
            csvNumber(data.maxDrawdown),
            csvNumber(data.xirr),
            csvText('available'),
            csvText(
                'Valuation methodology ' +
                    VALUATION_METHODOLOGY +
                    ': ' +
                    VALUATION_DISCLOSURE +
                    ' Cash component ' +
                    data.cashMinorUnits +
                    ' paise; holdings component ' +
                    data.positions.reduce((total, item) => total + item.valueMinorUnits, 0) +
                    ' paise. Is verified market price: no.' +
                    (data.metricsPendingFillNote ? ' ' + data.metricsPendingFillNote : ''),
            ),
        ].join(','),
    );
    for (const item of data.positions) {
        rows.push(
            [
                csvText('Position'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                '',
                csvText(item.instrumentId),
                '',
                csvInt(item.quantity),
                '',
                '',
                '',
                csvInt(item.currentPriceMinorUnits),
                csvInt(item.valueMinorUnits),
                '',
                '',
                '',
                '',
                csvInt(data.cashMinorUnits),
                csvInt(data.portfolioValueMinorUnits),
                '',
                '',
                '',
                csvText(item.valuedAtFillPrice ? 'valued-at-fill-price' : 'available'),
                csvText(
                    item.valuedAtFillPrice
                        ? 'No visible bar at the report time; latest fill price used.'
                        : '',
                ),
            ].join(','),
        );
    }
    for (const item of data.orders) {
        rows.push(
            [
                csvText('Order'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                csvText(item.id),
                csvText(item.instrumentId),
                csvText(item.side),
                csvInt(item.requestedQuantity),
                csvInt(item.filledQuantity),
                csvInt(item.shortfallQuantity),
                csvText(item.executionAt ?? ''),
                csvInt(item.executedPriceMinorUnits),
                csvInt(item.grossMinorUnits),
                csvInt(item.fixedFeeMinorUnits + item.proportionalCommissionMinorUnits),
                csvInt(item.taxMinorUnits),
                csvInt(item.slippageMinorUnits),
                csvInt(item.paperNetCashMinorUnits),
                '',
                '',
                '',
                '',
                '',
                csvText(item.status),
                csvText(item.shortfallReasons.join(' ')),
            ].join(','),
        );
    }
    for (const item of data.fills) {
        rows.push(
            [
                csvText('Fill'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                csvText(item.orderId),
                csvText(item.instrumentId),
                csvText(item.side),
                '',
                csvInt(item.filledQuantity),
                '',
                csvText(item.executionAt),
                csvInt(item.executedPriceMinorUnits),
                csvInt(item.grossMinorUnits),
                csvInt(item.fixedFeeMinorUnits + item.proportionalCommissionMinorUnits),
                csvInt(item.taxMinorUnits),
                csvInt(item.slippageMinorUnits),
                csvInt(item.paperNetCashMinorUnits),
                '',
                '',
                '',
                '',
                '',
                csvText('filled'),
                csvText(''),
            ].join(','),
        );
    }
    for (const item of data.events) {
        rows.push(
            [
                csvText('Event'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                csvText(item.orderId ?? ''),
                csvText(item.instrumentId ?? ''),
                '',
                csvInt(item.filledQuantity),
                '',
                '',
                csvText(item.at),
                csvInt(item.executedPriceMinorUnits),
                csvInt(item.grossMinorUnits),
                csvInt(item.feesMinorUnits),
                csvInt(item.taxMinorUnits),
                '',
                '',
                csvInt(item.cashMinorUnitsAfter),
                '',
                '',
                '',
                '',
                csvText(item.kind),
                csvText(item.detail),
            ].join(','),
        );
    }
    const incomeEvents = data.incomeEvents ?? [];
    for (const item of incomeEvents) {
        rows.push(
            [
                csvText('Income'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                csvText(item.eventId),
                csvText(item.instrumentId),
                csvText('dividend'),
                csvInt(item.quantityShares),
                '',
                '',
                csvText(item.appliedAt),
                csvInt(item.amountPerShareMinorUnits),
                csvInt(item.amountMinorUnits),
                '',
                '',
                '',
                '',
                csvInt(item.cashAfterMinorUnits),
                '',
                '',
                '',
                '',
                csvText('dividend-credited'),
                csvText('Effective ' + item.effectiveAt),
            ].join(','),
        );
    }
    const cashMovements = data.cashMovements ?? [];
    for (const item of cashMovements) {
        rows.push(
            [
                csvText('CashMovement'),
                csvText(data.paperAccountId),
                csvText(data.asOf),
                csvText(item.orderId ?? item.incomeEventId ?? ''),
                csvText(item.instrumentId ?? ''),
                '',
                csvInt(item.sequence),
                '',
                '',
                csvText(item.at),
                '',
                csvInt(item.amountMinorUnits),
                '',
                '',
                '',
                '',
                csvInt(item.cashMinorUnitsAfter),
                '',
                '',
                '',
                '',
                csvText(item.kind),
                csvText(item.detail),
            ].join(','),
        );
    }
    return [header.join(','), ...rows].join('\r\n') + '\r\n';
}
