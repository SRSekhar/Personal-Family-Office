import { Currency } from '@pfo/models';

import type {
    PaperFill,
    PaperOrder,
    PaperPortfolioEvent,
    PaperPortfolioReport,
    PaperPosition,
} from './paper-portfolio.js';

/**
 * Standalone exports for the paper portfolio report (IPM-08.6).
 *
 * `renderPaperReportHtml()` and `renderPaperReportCsv()` take the
 * `PaperPortfolioReport` returned by `PaperPortfolio.getReport()` and
 * render it as a self-contained, script-free HTML document or as a
 * spreadsheet-safe CSV document. Both renderers validate the report
 * fail-closed first (`validatePaperPortfolioReport()`): a report whose
 * arithmetic does not reconcile, whose metric values and unavailable
 * reasons disagree, or whose orders/fills/events do not cohere is
 * rejected rather than rendered with wrong numbers.
 *
 * No financial formula is duplicated here. Every figure in the report
 * is produced by the paper portfolio (FIFO cost basis, realised/
 * unrealised P&L, fees, taxes, drawdown via
 * `analyzeInvestmentDrawdownMath`, benchmark comparison via the
 * simulator metrics); this module only validates, formats and escapes
 * those figures for display.
 *
 * Private-only. These exports carry paper (virtual) account data and
 * must never be published: the HTML says so on its face, both
 * documents name the paper account id (which is unrelated to any real
 * account id), and neither document contains any real household
 * record. There is no dashboard route, download action or persistence
 * in this module — the caller decides how a rendered export is stored
 * or shown, in the private workspace only.
 *
 * HTML safety: every dynamic value is HTML-escaped; the document has
 * no `<script>`, no event-handler attributes, no external stylesheet,
 * image, link or remote asset of any kind, and only inline CSS. It
 * opens offline.
 *
 * CSV safety: every text cell is quoted, internal quotes are doubled,
 * and text that would be interpreted as a spreadsheet formula (after
 * trimming, starting with `=`, `+`, `-` or `@`) is neutralized with a
 * leading apostrophe, following the dashboard CSV convention. Money is
 * integer paise (INR); ratios are raw decimal fractions, never
 * percentages, so a spreadsheet cannot misread a formatted value.
 */

const REPORT_KEYS: readonly string[] = [
    'paperAccountId',
    'currency',
    'asOf',
    'initialCapitalMinorUnits',
    'cashMinorUnits',
    'positions',
    'portfolioValueMinorUnits',
    'openOrderIds',
    'engineVersion',
    'executionTiming',
    'realizedPnlMinorUnits',
    'unrealizedPnlMinorUnits',
    'totalFeesMinorUnits',
    'totalTaxesMinorUnits',
    'totalSlippageMinorUnits',
    'totalCostsMinorUnits',
    'totalReturn',
    'xirr',
    'xirrUnavailableReason',
    'maxDrawdown',
    'maxDrawdownUnavailableReason',
    'drawdownPeakAt',
    'drawdownTroughAt',
    'drawdownRecoveryAt',
    'volatility',
    'volatilityUnavailableReason',
    'sharpeRatio',
    'sharpeRatioUnavailableReason',
    'sortinoRatio',
    'sortinoRatioUnavailableReason',
    'turnover',
    'turnoverUnavailableReason',
    'benchmarkTotalReturn',
    'benchmarkTotalReturnUnavailableReason',
    'alphaVsBenchmark',
    'alphaVsBenchmarkUnavailableReason',
    'trackingError',
    'trackingErrorUnavailableReason',
    'informationRatio',
    'informationRatioUnavailableReason',
    'metricsPendingFillNote',
    'orders',
    'fills',
    'events',
    'limitations',
];

const ORDER_STATUSES: readonly string[] = [
    'open',
    'filled',
    'partially-filled',
    'rejected',
    'expired',
    'cancelled',
];

const EVENT_KINDS: readonly string[] = [
    'account-created',
    'order-placed',
    'order-cancelled',
    'order-filled',
    'order-partially-filled',
    'order-rejected',
    'order-expired',
];

const FORMULA_PREFIX = /^\s*[=+@-]/u;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return value;
}

function requireNullableTimestamp(value: unknown, label: string): string | null {
    if (value === null) {
        return null;
    }
    return requireCanonicalTimestamp(value, label);
}

function requireSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new RangeError(`${label} must be a safe integer.`);
    }
    return value;
}

function requireNonNegativeInteger(value: unknown, label: string): number {
    const checked = requireSafeInteger(value, label);
    if (checked < 0) {
        throw new RangeError(`${label} must not be negative.`);
    }
    return checked;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireNullableNonEmptyString(value: unknown, label: string): string | null {
    if (value === null) {
        return null;
    }
    return requireNonEmptyString(value, label);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireFiniteNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${label} must be a finite number.`);
    }
    return value;
}

/**
 * A metric value and its unavailable reason must agree: a value is
 * present exactly when no reason is recorded, and a missing value
 * always carries a non-empty reason. A present value with a reason, or
 * a missing value without one, is a contradiction, not a rendering
 * choice.
 */
function requireMetricPair(
    value: unknown,
    reason: unknown,
    label: string,
    minimum: number | null,
): number | null {
    if (value === null) {
        if (typeof reason !== 'string' || reason.trim() === '') {
            throw new RangeError(
                `${label} is unavailable but carries no unavailable reason; an unavailable metric must explain why.`,
            );
        }
        return null;
    }
    if (reason !== null) {
        throw new RangeError(
            `${label} has a value but also carries an unavailable reason; a metric cannot be both available and unavailable.`,
        );
    }
    const checked = requireFiniteNumber(value, label);
    if (minimum !== null && checked < minimum) {
        throw new RangeError(`${label} must be at least ${String(minimum)}.`);
    }
    return checked;
}

function validatePosition(position: unknown, index: number): PaperPosition {
    const label = `Position ${String(index)}`;
    if (!isRecord(position)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        position,
        [
            'instrumentId',
            'quantity',
            'costBasisMinorUnits',
            'currentPriceMinorUnits',
            'valuedAtFillPrice',
            'valueMinorUnits',
            'unrealizedPnlMinorUnits',
        ],
        label,
    );
    requireNonEmptyString(position['instrumentId'], `${label} instrumentId`);
    const quantity = requireNonNegativeInteger(position['quantity'], `${label} quantity`);
    if (quantity === 0) {
        throw new RangeError(
            `${label} quantity must be positive; a zero-quantity position is not reported.`,
        );
    }
    const costBasisMinorUnits = requireNonNegativeInteger(
        position['costBasisMinorUnits'],
        `${label} costBasisMinorUnits`,
    );
    const currentPriceMinorUnits = requireNonNegativeInteger(
        position['currentPriceMinorUnits'],
        `${label} currentPriceMinorUnits`,
    );
    if (currentPriceMinorUnits === 0) {
        throw new RangeError(`${label} currentPriceMinorUnits must be positive.`);
    }
    if (typeof position['valuedAtFillPrice'] !== 'boolean') {
        throw new RangeError(`${label} valuedAtFillPrice must be a boolean.`);
    }
    const valueMinorUnits = requireNonNegativeInteger(
        position['valueMinorUnits'],
        `${label} valueMinorUnits`,
    );
    if (valueMinorUnits !== quantity * currentPriceMinorUnits) {
        throw new RangeError(
            `${label} value (${String(valueMinorUnits)} paise) does not equal quantity x current price ` +
                `(${String(quantity)} x ${String(currentPriceMinorUnits)} paise).`,
        );
    }
    const unrealizedPnlMinorUnits = requireSafeInteger(
        position['unrealizedPnlMinorUnits'],
        `${label} unrealizedPnlMinorUnits`,
    );
    if (unrealizedPnlMinorUnits !== valueMinorUnits - costBasisMinorUnits) {
        throw new RangeError(
            `${label} unrealised P&L (${String(unrealizedPnlMinorUnits)} paise) does not equal value minus cost basis ` +
                `(${String(valueMinorUnits)} - ${String(costBasisMinorUnits)} paise).`,
        );
    }
    return position as unknown as PaperPosition;
}

function validateOrder(order: unknown, index: number): PaperOrder {
    const label = `Order ${String(index)}`;
    if (!isRecord(order)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        order,
        [
            'id',
            'instrumentId',
            'side',
            'requestedQuantity',
            'placedAt',
            'status',
            'cancelledAt',
            'filledQuantity',
            'shortfallQuantity',
            'shortfallReasons',
            'executionAt',
            'executedPriceMinorUnits',
            'grossMinorUnits',
            'fixedFeeMinorUnits',
            'proportionalCommissionMinorUnits',
            'slippageMinorUnits',
            'taxMinorUnits',
            'netCashMinorUnits',
            'paperNetCashMinorUnits',
        ],
        label,
    );
    requireNonEmptyString(order['id'], `${label} id`);
    requireNonEmptyString(order['instrumentId'], `${label} instrumentId`);
    if (order['side'] !== 'buy' && order['side'] !== 'sell') {
        throw new RangeError(`${label} side must be buy or sell.`);
    }
    const side = order['side'];
    const requestedQuantity = requireNonNegativeInteger(
        order['requestedQuantity'],
        `${label} requestedQuantity`,
    );
    if (requestedQuantity === 0) {
        throw new RangeError(`${label} requestedQuantity must be positive.`);
    }
    requireCanonicalTimestamp(order['placedAt'], `${label} placedAt`);
    if (typeof order['status'] !== 'string' || !ORDER_STATUSES.includes(order['status'])) {
        throw new RangeError(`${label} status must be one of ${ORDER_STATUSES.join(', ')}.`);
    }
    const status = order['status'] as PaperOrder['status'];
    const cancelledAt = requireNullableTimestamp(order['cancelledAt'], `${label} cancelledAt`);
    if ((status === 'cancelled') !== (cancelledAt !== null)) {
        throw new RangeError(
            `${label} cancelledAt must be present exactly when the order status is cancelled.`,
        );
    }
    const filledQuantity = requireNonNegativeInteger(
        order['filledQuantity'],
        `${label} filledQuantity`,
    );
    if (filledQuantity > requestedQuantity) {
        throw new RangeError(
            `${label} filledQuantity (${String(filledQuantity)}) exceeds requestedQuantity (${String(requestedQuantity)}).`,
        );
    }
    const shortfallQuantity = requireNonNegativeInteger(
        order['shortfallQuantity'],
        `${label} shortfallQuantity`,
    );
    if (shortfallQuantity !== requestedQuantity - filledQuantity) {
        throw new RangeError(
            `${label} shortfallQuantity (${String(shortfallQuantity)}) does not equal requested minus filled ` +
                `(${String(requestedQuantity)} - ${String(filledQuantity)}).`,
        );
    }
    // Status and fill must agree: only a filled order filled everything,
    // only a partially-filled order filled some of it, and an open,
    // rejected, expired or cancelled order filled nothing.
    if (status === 'filled' && filledQuantity !== requestedQuantity) {
        throw new RangeError(
            `${label} status is filled but filledQuantity (${String(filledQuantity)}) does not equal requestedQuantity (${String(requestedQuantity)}).`,
        );
    }
    if (
        status === 'partially-filled' &&
        (filledQuantity === 0 || filledQuantity === requestedQuantity)
    ) {
        throw new RangeError(
            `${label} status is partially-filled but filledQuantity (${String(filledQuantity)}) is not strictly between 0 and requestedQuantity (${String(requestedQuantity)}).`,
        );
    }
    if (
        (status === 'open' ||
            status === 'rejected' ||
            status === 'expired' ||
            status === 'cancelled') &&
        filledQuantity !== 0
    ) {
        throw new RangeError(
            `${label} status is ${status} but filledQuantity is ${String(filledQuantity)}; an order with that status filled nothing.`,
        );
    }
    if (!Array.isArray(order['shortfallReasons'])) {
        throw new RangeError(`${label} shortfallReasons must be an array.`);
    }
    for (const reason of order['shortfallReasons'] as unknown[]) {
        requireNonEmptyString(reason, `${label} shortfall reason`);
    }
    const executionAt = requireNullableTimestamp(order['executionAt'], `${label} executionAt`);
    const executedPriceMinorUnits =
        order['executedPriceMinorUnits'] === null
            ? null
            : requireNonNegativeInteger(
                  order['executedPriceMinorUnits'],
                  `${label} executedPriceMinorUnits`,
              );
    if (
        (filledQuantity === 0) !== (executionAt === null) ||
        (filledQuantity === 0) !== (executedPriceMinorUnits === null)
    ) {
        throw new RangeError(
            `${label} execution time and executed price must be present exactly when some quantity filled.`,
        );
    }
    if (executedPriceMinorUnits !== null && executedPriceMinorUnits === 0) {
        throw new RangeError(
            `${label} executedPriceMinorUnits must be positive when a fill occurred.`,
        );
    }
    const grossMinorUnits = requireNonNegativeInteger(
        order['grossMinorUnits'],
        `${label} grossMinorUnits`,
    );
    const expectedGross =
        filledQuantity === 0 || executedPriceMinorUnits === null
            ? 0
            : filledQuantity * executedPriceMinorUnits;
    if (grossMinorUnits !== expectedGross) {
        throw new RangeError(
            `${label} gross (${String(grossMinorUnits)} paise) does not equal filled quantity x executed price ` +
                `(${String(expectedGross)} paise).`,
        );
    }
    const fixedFeeMinorUnits = requireNonNegativeInteger(
        order['fixedFeeMinorUnits'],
        `${label} fixedFeeMinorUnits`,
    );
    const proportionalCommissionMinorUnits = requireNonNegativeInteger(
        order['proportionalCommissionMinorUnits'],
        `${label} proportionalCommissionMinorUnits`,
    );
    const slippageMinorUnits = requireNonNegativeInteger(
        order['slippageMinorUnits'],
        `${label} slippageMinorUnits`,
    );
    const taxMinorUnits = requireNonNegativeInteger(
        order['taxMinorUnits'],
        `${label} taxMinorUnits`,
    );
    if (
        filledQuantity === 0 &&
        (grossMinorUnits !== 0 ||
            fixedFeeMinorUnits !== 0 ||
            proportionalCommissionMinorUnits !== 0 ||
            slippageMinorUnits !== 0 ||
            taxMinorUnits !== 0)
    ) {
        throw new RangeError(
            `${label} records costs on an unfilled order; an order with no fill has zero gross, fees, slippage and tax.`,
        );
    }
    const feesMinorUnits = fixedFeeMinorUnits + proportionalCommissionMinorUnits;
    const netCashMinorUnits = requireSafeInteger(
        order['netCashMinorUnits'],
        `${label} netCashMinorUnits`,
    );
    const expectedNetCash =
        side === 'buy' ? -(grossMinorUnits + feesMinorUnits) : grossMinorUnits - feesMinorUnits;
    if (netCashMinorUnits !== expectedNetCash) {
        throw new RangeError(
            `${label} net cash (${String(netCashMinorUnits)} paise) does not equal ` +
                `${side === 'buy' ? '-(gross + fees)' : 'gross - fees'} (${String(expectedNetCash)} paise).`,
        );
    }
    const paperNetCashMinorUnits = requireSafeInteger(
        order['paperNetCashMinorUnits'],
        `${label} paperNetCashMinorUnits`,
    );
    if (paperNetCashMinorUnits !== netCashMinorUnits - taxMinorUnits) {
        throw new RangeError(
            `${label} paper net cash (${String(paperNetCashMinorUnits)} paise) does not equal net cash minus tax ` +
                `(${String(netCashMinorUnits)} - ${String(taxMinorUnits)} paise).`,
        );
    }
    return order as unknown as PaperOrder;
}

function validateFill(
    fill: unknown,
    index: number,
    ordersById: ReadonlyMap<string, PaperOrder>,
): PaperFill {
    const label = `Fill ${String(index)}`;
    if (!isRecord(fill)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        fill,
        [
            'orderId',
            'instrumentId',
            'side',
            'filledQuantity',
            'executionAt',
            'executedPriceMinorUnits',
            'grossMinorUnits',
            'fixedFeeMinorUnits',
            'proportionalCommissionMinorUnits',
            'slippageMinorUnits',
            'taxMinorUnits',
            'paperNetCashMinorUnits',
        ],
        label,
    );
    const orderId = requireNonEmptyString(fill['orderId'], `${label} orderId`);
    const order = ordersById.get(orderId);
    if (order === undefined) {
        throw new RangeError(`${label} references unknown order ${orderId}.`);
    }
    if (order.filledQuantity === 0) {
        throw new RangeError(`${label} references order ${orderId}, which filled nothing.`);
    }
    const fields: ReadonlyArray<readonly [string, unknown, unknown]> = [
        ['instrumentId', fill['instrumentId'], order.instrumentId],
        ['side', fill['side'], order.side],
        ['filledQuantity', fill['filledQuantity'], order.filledQuantity],
        ['executionAt', fill['executionAt'], order.executionAt],
        ['executedPriceMinorUnits', fill['executedPriceMinorUnits'], order.executedPriceMinorUnits],
        ['grossMinorUnits', fill['grossMinorUnits'], order.grossMinorUnits],
        ['fixedFeeMinorUnits', fill['fixedFeeMinorUnits'], order.fixedFeeMinorUnits],
        [
            'proportionalCommissionMinorUnits',
            fill['proportionalCommissionMinorUnits'],
            order.proportionalCommissionMinorUnits,
        ],
        ['slippageMinorUnits', fill['slippageMinorUnits'], order.slippageMinorUnits],
        ['taxMinorUnits', fill['taxMinorUnits'], order.taxMinorUnits],
        ['paperNetCashMinorUnits', fill['paperNetCashMinorUnits'], order.paperNetCashMinorUnits],
    ];
    for (const [field, actual, expected] of fields) {
        if (actual !== expected) {
            throw new RangeError(
                `${label} ${field} (${String(actual)}) does not match order ${orderId} (${String(expected)}).`,
            );
        }
    }
    requireCanonicalTimestamp(fill['executionAt'], `${label} executionAt`);
    return fill as unknown as PaperFill;
}

function validateEvent(
    event: unknown,
    index: number,
    report: PaperPortfolioReport,
): PaperPortfolioEvent {
    const label = `Event ${String(index)}`;
    if (!isRecord(event)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        event,
        [
            'sequence',
            'kind',
            'at',
            'paperAccountId',
            'orderId',
            'instrumentId',
            'detail',
            'filledQuantity',
            'executedPriceMinorUnits',
            'grossMinorUnits',
            'feesMinorUnits',
            'taxMinorUnits',
            'cashMinorUnitsAfter',
        ],
        label,
    );
    const sequence = requireNonNegativeInteger(event['sequence'], `${label} sequence`);
    if (sequence !== index) {
        throw new RangeError(
            `${label} sequence is ${String(sequence)} but events must be numbered contiguously from 0 in order.`,
        );
    }
    if (typeof event['kind'] !== 'string' || !EVENT_KINDS.includes(event['kind'])) {
        throw new RangeError(`${label} kind must be one of ${EVENT_KINDS.join(', ')}.`);
    }
    const kind = event['kind'] as PaperPortfolioEvent['kind'];
    requireCanonicalTimestamp(event['at'], `${label} at`);
    if (event['paperAccountId'] !== report.paperAccountId) {
        throw new RangeError(
            `${label} paperAccountId (${String(event['paperAccountId'])}) does not match the report paper account (${report.paperAccountId}).`,
        );
    }
    if (event['orderId'] !== null) {
        const eventOrderId = requireNonEmptyString(event['orderId'], `${label} orderId`);
        if (!report.orders.some((order) => order.id === eventOrderId)) {
            throw new RangeError(`${label} references unknown order ${eventOrderId}.`);
        }
    }
    if (event['instrumentId'] !== null) {
        requireNonEmptyString(event['instrumentId'], `${label} instrumentId`);
    }
    requireNonEmptyString(event['detail'], `${label} detail`);
    const isFillKind = kind === 'order-filled' || kind === 'order-partially-filled';
    const fillFields: readonly string[] = [
        'filledQuantity',
        'executedPriceMinorUnits',
        'grossMinorUnits',
        'feesMinorUnits',
        'taxMinorUnits',
    ];
    for (const field of fillFields) {
        const value = event[field];
        if (isFillKind) {
            if (value === null) {
                throw new RangeError(`${label} is a fill event but ${field} is null.`);
            }
            requireNonNegativeInteger(value, `${label} ${field}`);
            if (
                (field === 'filledQuantity' || field === 'executedPriceMinorUnits') &&
                value === 0
            ) {
                throw new RangeError(`${label} ${field} must be positive for a fill event.`);
            }
        } else if (value !== null) {
            throw new RangeError(`${label} is not a fill event but ${field} is present.`);
        }
    }
    if (event['cashMinorUnitsAfter'] !== null) {
        requireNonNegativeInteger(event['cashMinorUnitsAfter'], `${label} cashMinorUnitsAfter`);
    }
    return event as unknown as PaperPortfolioEvent;
}

/**
 * Fail-closed validation of a paper portfolio report. Rejects unknown
 * fields, a non-INR currency, non-canonical timestamps, non-integer
 * paise, broken arithmetic (the P&L identity, position valuation,
 * order gross/net-cash identities, fill/order agreement, event
 * sequencing) and any metric whose value and unavailable reason
 * disagree. A report that passes is safe to render as-is.
 */
export function validatePaperPortfolioReport(
    report: unknown,
): asserts report is PaperPortfolioReport {
    if (!isRecord(report)) {
        throw new RangeError('Paper portfolio report must be an object.');
    }
    for (const key of Object.keys(report)) {
        if (!REPORT_KEYS.includes(key)) {
            throw new RangeError(
                `Paper portfolio report has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    requireNonEmptyString(report['paperAccountId'], 'Paper account id');
    if (report['currency'] !== Currency.INR) {
        throw new RangeError('Paper portfolio reports are INR only.');
    }
    requireCanonicalTimestamp(report['asOf'], 'Report asOf');
    const initialCapitalMinorUnits = requireNonNegativeInteger(
        report['initialCapitalMinorUnits'],
        'Initial capital',
    );
    if (initialCapitalMinorUnits === 0) {
        throw new RangeError('Initial capital must be positive.');
    }
    const cashMinorUnits = requireNonNegativeInteger(report['cashMinorUnits'], 'Virtual cash');
    const portfolioValueMinorUnits = requireNonNegativeInteger(
        report['portfolioValueMinorUnits'],
        'Portfolio value',
    );
    requireNonEmptyString(report['engineVersion'], 'Engine version');
    if (report['executionTiming'] !== 'next-bar-open') {
        throw new RangeError("Paper portfolio execution timing must be 'next-bar-open'.");
    }
    const realizedPnlMinorUnits = requireSafeInteger(
        report['realizedPnlMinorUnits'],
        'Realised P&L',
    );
    const unrealizedPnlMinorUnits = requireSafeInteger(
        report['unrealizedPnlMinorUnits'],
        'Unrealised P&L',
    );
    const totalFeesMinorUnits = requireNonNegativeInteger(
        report['totalFeesMinorUnits'],
        'Total fees',
    );
    const totalTaxesMinorUnits = requireNonNegativeInteger(
        report['totalTaxesMinorUnits'],
        'Total taxes',
    );
    const totalSlippageMinorUnits = requireNonNegativeInteger(
        report['totalSlippageMinorUnits'],
        'Total slippage',
    );
    const totalCostsMinorUnits = requireNonNegativeInteger(
        report['totalCostsMinorUnits'],
        'Total costs',
    );
    if (totalCostsMinorUnits !== totalFeesMinorUnits + totalTaxesMinorUnits) {
        throw new RangeError(
            `Total costs (${String(totalCostsMinorUnits)} paise) do not equal total fees plus total taxes ` +
                `(${String(totalFeesMinorUnits)} + ${String(totalTaxesMinorUnits)} paise).`,
        );
    }
    const totalReturn = requireFiniteNumber(report['totalReturn'], 'Total return');
    const expectedTotalReturn =
        (portfolioValueMinorUnits - initialCapitalMinorUnits) / initialCapitalMinorUnits;
    if (totalReturn !== expectedTotalReturn) {
        throw new RangeError(
            `Total return (${String(totalReturn)}) does not equal (portfolio value - initial capital) / initial capital ` +
                `(${String(expectedTotalReturn)}).`,
        );
    }
    // The P&L identity, in integer paise.
    if (
        portfolioValueMinorUnits - initialCapitalMinorUnits !==
        realizedPnlMinorUnits + unrealizedPnlMinorUnits - totalFeesMinorUnits - totalTaxesMinorUnits
    ) {
        throw new RangeError(
            'Portfolio value minus initial capital does not equal realised P&L plus unrealised P&L minus total fees minus total taxes.',
        );
    }

    if (!Array.isArray(report['positions'])) {
        throw new RangeError('Report positions must be an array.');
    }
    const positions = (report['positions'] as unknown[]).map((position, index) =>
        validatePosition(position, index),
    );
    const seenInstruments = new Set<string>();
    for (const position of positions) {
        if (seenInstruments.has(position.instrumentId)) {
            throw new RangeError(
                `Duplicate position for instrument ${position.instrumentId}; one position per instrument is reported.`,
            );
        }
        seenInstruments.add(position.instrumentId);
    }
    const positionsValue = positions.reduce((sum, position) => sum + position.valueMinorUnits, 0);
    if (cashMinorUnits + positionsValue !== portfolioValueMinorUnits) {
        throw new RangeError(
            `Virtual cash plus positions value (${String(cashMinorUnits + positionsValue)} paise) does not equal portfolio value ` +
                `(${String(portfolioValueMinorUnits)} paise).`,
        );
    }
    const positionsUnrealized = positions.reduce(
        (sum, position) => sum + position.unrealizedPnlMinorUnits,
        0,
    );
    if (positionsUnrealized !== unrealizedPnlMinorUnits) {
        throw new RangeError(
            `Positions unrealised P&L (${String(positionsUnrealized)} paise) does not equal reported unrealised P&L ` +
                `(${String(unrealizedPnlMinorUnits)} paise).`,
        );
    }

    // XIRR: available exactly when no reason is recorded. It is the
    // simulator's base XIRR for the paper portfolio's settled decisions
    // (added by the dashboard paper-portfolio work); it may be negative,
    // so no minimum applies.
    requireMetricPair(report['xirr'], report['xirrUnavailableReason'], 'XIRR', null);

    // Drawdown: available exactly when no reason is recorded. The
    // calculator returns peak/trough timestamps only for a real
    // decline (maximumDrawdown < 0); a zero drawdown has no peak or
    // trough. Recovery may still be pending (null) after a decline.
    const maxDrawdown = requireMetricPair(
        report['maxDrawdown'],
        report['maxDrawdownUnavailableReason'],
        'Maximum drawdown',
        null,
    );
    if (maxDrawdown !== null) {
        if (maxDrawdown > 0 || maxDrawdown <= -1) {
            throw new RangeError('Maximum drawdown must be greater than -1 and at most 0.');
        }
        const peakAt = requireNullableTimestamp(report['drawdownPeakAt'], 'Drawdown peak at');
        const troughAt = requireNullableTimestamp(report['drawdownTroughAt'], 'Drawdown trough at');
        const recoveryAt = requireNullableTimestamp(
            report['drawdownRecoveryAt'],
            'Drawdown recovery at',
        );
        if (maxDrawdown < 0) {
            if (peakAt === null || troughAt === null) {
                throw new RangeError(
                    'A negative maximum drawdown requires peak and trough timestamps.',
                );
            }
        } else {
            if (peakAt !== null || troughAt !== null || recoveryAt !== null) {
                throw new RangeError(
                    'A zero maximum drawdown has no peak, trough or recovery timestamp.',
                );
            }
        }
    } else {
        if (
            report['drawdownPeakAt'] !== null ||
            report['drawdownTroughAt'] !== null ||
            report['drawdownRecoveryAt'] !== null
        ) {
            throw new RangeError(
                'An unavailable maximum drawdown cannot carry peak, trough or recovery timestamps.',
            );
        }
    }

    requireMetricPair(report['volatility'], report['volatilityUnavailableReason'], 'Volatility', 0);
    requireMetricPair(
        report['sharpeRatio'],
        report['sharpeRatioUnavailableReason'],
        'Sharpe ratio',
        null,
    );
    requireMetricPair(
        report['sortinoRatio'],
        report['sortinoRatioUnavailableReason'],
        'Sortino ratio',
        null,
    );
    requireMetricPair(report['turnover'], report['turnoverUnavailableReason'], 'Turnover', 0);
    requireMetricPair(
        report['benchmarkTotalReturn'],
        report['benchmarkTotalReturnUnavailableReason'],
        'Benchmark total return',
        null,
    );
    if (
        typeof report['benchmarkTotalReturn'] === 'number' &&
        report['benchmarkTotalReturn'] <= -1
    ) {
        throw new RangeError('Benchmark total return must be greater than -1.');
    }
    requireMetricPair(
        report['alphaVsBenchmark'],
        report['alphaVsBenchmarkUnavailableReason'],
        'Alpha vs benchmark',
        null,
    );
    requireMetricPair(
        report['trackingError'],
        report['trackingErrorUnavailableReason'],
        'Tracking error',
        0,
    );
    requireMetricPair(
        report['informationRatio'],
        report['informationRatioUnavailableReason'],
        'Information ratio',
        null,
    );
    requireNullableNonEmptyString(report['metricsPendingFillNote'], 'Metrics pending-fill note');

    if (!Array.isArray(report['orders'])) {
        throw new RangeError('Report orders must be an array.');
    }
    const orders = (report['orders'] as unknown[]).map((order, index) =>
        validateOrder(order, index),
    );
    const seenOrderIds = new Set<string>();
    for (const order of orders) {
        if (seenOrderIds.has(order.id)) {
            throw new RangeError(`Duplicate order id ${order.id}.`);
        }
        seenOrderIds.add(order.id);
    }
    const ordersById = new Map(orders.map((order) => [order.id, order]));
    const orderFees = orders.reduce(
        (sum, order) =>
            sum +
            (order.filledQuantity === 0
                ? 0
                : order.fixedFeeMinorUnits + order.proportionalCommissionMinorUnits),
        0,
    );
    if (orderFees !== totalFeesMinorUnits) {
        throw new RangeError(
            `Order fees (${String(orderFees)} paise) do not equal reported total fees (${String(totalFeesMinorUnits)} paise).`,
        );
    }
    const orderTaxes = orders.reduce((sum, order) => sum + order.taxMinorUnits, 0);
    if (orderTaxes !== totalTaxesMinorUnits) {
        throw new RangeError(
            `Order taxes (${String(orderTaxes)} paise) do not equal reported total taxes (${String(totalTaxesMinorUnits)} paise).`,
        );
    }
    const orderSlippage = orders.reduce((sum, order) => sum + order.slippageMinorUnits, 0);
    if (orderSlippage !== totalSlippageMinorUnits) {
        throw new RangeError(
            `Order slippage (${String(orderSlippage)} paise) does not equal reported total slippage (${String(totalSlippageMinorUnits)} paise).`,
        );
    }

    if (!Array.isArray(report['openOrderIds'])) {
        throw new RangeError('Report openOrderIds must be an array.');
    }
    const openOrderIds = report['openOrderIds'] as unknown[];
    for (const id of openOrderIds) {
        if (typeof id !== 'string' || id === '') {
            throw new RangeError('openOrderIds entries must be non-empty strings.');
        }
        const order = ordersById.get(id);
        if (order === undefined) {
            throw new RangeError(`openOrderIds references unknown order ${id}.`);
        }
        if (order.status !== 'open') {
            throw new RangeError(
                `openOrderIds lists order ${id}, whose status is ${order.status}, not open.`,
            );
        }
    }
    for (const order of orders) {
        if (order.status === 'open' && !openOrderIds.includes(order.id)) {
            throw new RangeError(`Open order ${order.id} is missing from openOrderIds.`);
        }
    }

    if (!Array.isArray(report['fills'])) {
        throw new RangeError('Report fills must be an array.');
    }
    const fills = (report['fills'] as unknown[]).map((fill, index) =>
        validateFill(fill, index, ordersById),
    );
    const filledOrderCount = orders.filter((order) => order.filledQuantity > 0).length;
    if (fills.length !== filledOrderCount) {
        throw new RangeError(
            `Report has ${String(fills.length)} fill(s) but ${String(filledOrderCount)} order(s) filled; one fill per filled order is reported.`,
        );
    }

    if (!Array.isArray(report['events'])) {
        throw new RangeError('Report events must be an array.');
    }
    const typedReport = report as unknown as PaperPortfolioReport;
    (report['events'] as unknown[]).forEach((event, index) =>
        validateEvent(event, index, typedReport),
    );

    if (!Array.isArray(report['limitations']) || report['limitations'].length === 0) {
        throw new RangeError('Report limitations must be a non-empty array.');
    }
    for (const limitation of report['limitations'] as unknown[]) {
        requireNonEmptyString(limitation, 'Report limitation');
    }
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

/** Format integer paise as INR with two decimals, e.g. `INR 10,100.00`. */
function formatMoney(minorUnits: number): string {
    const formatted = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(minorUnits / 100);
    return `INR ${formatted}`;
}

/** Format a signed paise amount with an explicit sign, e.g. `+INR 100.00` / `−INR 119.00`. */
function formatSignedMoney(minorUnits: number): string {
    const sign = minorUnits < 0 ? '−' : minorUnits > 0 ? '+' : '';
    return `${sign}${formatMoney(Math.abs(minorUnits))}`;
}

function formatPercentage(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(value);
}

function formatRatio(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 4,
    }).format(value);
}

function formatTimestamp(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function metricCell(
    value: number | null,
    reason: string | null,
    format: (value: number) => string,
): string {
    if (value === null) {
        return `Unavailable — ${escapeHtml(reason ?? 'no reason recorded')}`;
    }
    return escapeHtml(format(value));
}

function metricRow(
    label: string,
    value: number | null,
    reason: string | null,
    format: (value: number) => string,
): string {
    return `<tr><th scope="row">${label}</th><td class="numeric">${metricCell(value, reason, format)}</td></tr>`;
}

/**
 * Renders a self-contained, script-free HTML paper portfolio report.
 * All dynamic text is HTML-escaped; the document contains no scripts,
 * no external assets and no links. Private-only: the document states
 * on its face that it is a private paper (virtual-money) report.
 */
export function renderPaperReportHtml(report: PaperPortfolioReport): string {
    validatePaperPortfolioReport(report);

    const positions = [...report.positions].sort((a, b) =>
        a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0,
    );
    const positionRows =
        positions.length === 0
            ? '<p class="empty-state">No open positions at the report time.</p>'
            : `<table>
                <caption>Open virtual positions, valued at the latest visible close in the decision-time projection (or the latest fill price where flagged).</caption>
                <thead>
                    <tr>
                        <th scope="col">Instrument</th>
                        <th scope="col" class="numeric">Quantity</th>
                        <th scope="col" class="numeric">Cost basis</th>
                        <th scope="col" class="numeric">Current price</th>
                        <th scope="col" class="numeric">Value</th>
                        <th scope="col" class="numeric">Unrealised P&amp;L</th>
                    </tr>
                </thead>
                <tbody>
                    ${positions
                        .map(
                            (position) => `<tr>
                        <th scope="row">${escapeHtml(position.instrumentId)}${position.valuedAtFillPrice ? ' <span class="flag">(valued at fill price)</span>' : ''}</th>
                        <td class="numeric">${String(position.quantity)}</td>
                        <td class="numeric">${escapeHtml(formatMoney(position.costBasisMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(position.currentPriceMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(position.valueMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatSignedMoney(position.unrealizedPnlMinorUnits))}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const orderRows =
        report.orders.length === 0
            ? '<p class="empty-state">No paper orders were placed.</p>'
            : `<table>
                <caption>Order history. Fills execute at the open of the next eligible trading session after the decision time; a fill is applied only once its session has opened.</caption>
                <thead>
                    <tr>
                        <th scope="col">Order</th>
                        <th scope="col">Instrument</th>
                        <th scope="col">Side</th>
                        <th scope="col" class="numeric">Requested</th>
                        <th scope="col">Placed at</th>
                        <th scope="col">Status</th>
                        <th scope="col" class="numeric">Filled</th>
                        <th scope="col" class="numeric">Shortfall</th>
                        <th scope="col">Execution at</th>
                        <th scope="col" class="numeric">Executed price</th>
                        <th scope="col" class="numeric">Gross</th>
                        <th scope="col" class="numeric">Fees</th>
                        <th scope="col" class="numeric">Tax</th>
                        <th scope="col" class="numeric">Paper net cash</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.orders
                        .map(
                            (order) => `<tr>
                        <th scope="row">${escapeHtml(order.id)}</th>
                        <td>${escapeHtml(order.instrumentId)}</td>
                        <td>${escapeHtml(order.side)}</td>
                        <td class="numeric">${String(order.requestedQuantity)}</td>
                        <td>${escapeHtml(formatTimestamp(order.placedAt))}</td>
                        <td>${escapeHtml(order.status)}</td>
                        <td class="numeric">${String(order.filledQuantity)}</td>
                        <td class="numeric">${String(order.shortfallQuantity)}${order.shortfallReasons.length > 0 ? ` (${escapeHtml(order.shortfallReasons.join('; '))})` : ''}</td>
                        <td>${order.executionAt === null ? '—' : escapeHtml(formatTimestamp(order.executionAt))}</td>
                        <td class="numeric">${order.executedPriceMinorUnits === null ? '—' : escapeHtml(formatMoney(order.executedPriceMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(order.grossMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(order.fixedFeeMinorUnits + order.proportionalCommissionMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(order.taxMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatSignedMoney(order.paperNetCashMinorUnits))}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const fillRows =
        report.fills.length === 0
            ? '<p class="empty-state">No fills occurred.</p>'
            : `<table>
                <caption>Fill history. One row per filled order; gross is filled quantity × executed price, before fees and tax.</caption>
                <thead>
                    <tr>
                        <th scope="col">Order</th>
                        <th scope="col">Instrument</th>
                        <th scope="col">Side</th>
                        <th scope="col" class="numeric">Filled</th>
                        <th scope="col">Execution at</th>
                        <th scope="col" class="numeric">Executed price</th>
                        <th scope="col" class="numeric">Gross</th>
                        <th scope="col" class="numeric">Fees</th>
                        <th scope="col" class="numeric">Slippage</th>
                        <th scope="col" class="numeric">Tax</th>
                        <th scope="col" class="numeric">Paper net cash</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.fills
                        .map(
                            (fill) => `<tr>
                        <th scope="row">${escapeHtml(fill.orderId)}</th>
                        <td>${escapeHtml(fill.instrumentId)}</td>
                        <td>${escapeHtml(fill.side)}</td>
                        <td class="numeric">${String(fill.filledQuantity)}</td>
                        <td>${escapeHtml(formatTimestamp(fill.executionAt))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(fill.executedPriceMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(fill.grossMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(fill.fixedFeeMinorUnits + fill.proportionalCommissionMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(fill.slippageMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(fill.taxMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatSignedMoney(fill.paperNetCashMinorUnits))}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const eventRows =
        report.events.length === 0
            ? '<p class="empty-state">No paper events were recorded.</p>'
            : `<table>
                <caption>Append-only event history, in call order. Paper time only; no event can be edited, deleted or reordered.</caption>
                <thead>
                    <tr>
                        <th scope="col" class="numeric">#</th>
                        <th scope="col">Event</th>
                        <th scope="col">At</th>
                        <th scope="col">Order</th>
                        <th scope="col">Instrument</th>
                        <th scope="col">Detail</th>
                        <th scope="col" class="numeric">Cash after</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.events
                        .map(
                            (event) => `<tr>
                        <td class="numeric">${String(event.sequence)}</td>
                        <th scope="row">${escapeHtml(event.kind)}</th>
                        <td>${escapeHtml(formatTimestamp(event.at))}</td>
                        <td>${event.orderId === null ? '—' : escapeHtml(event.orderId)}</td>
                        <td>${event.instrumentId === null ? '—' : escapeHtml(event.instrumentId)}</td>
                        <td>${escapeHtml(event.detail)}</td>
                        <td class="numeric">${event.cashMinorUnitsAfter === null ? '—' : escapeHtml(formatMoney(event.cashMinorUnitsAfter))}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const pendingNote =
        report.metricsPendingFillNote === null
            ? ''
            : `<p class="notice">Pending fill: ${escapeHtml(report.metricsPendingFillNote)}</p>`;

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Paper portfolio report — ${escapeHtml(report.paperAccountId)}</title>
    <style>
        :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
        main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
        header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
        .eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); overflow-wrap: anywhere; }
        h2 { margin-top: 0; font-size: 1.25rem; }
        .metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
        .private { margin-top: 1rem; padding: .75rem 1rem; border: 1px solid #b7791f; border-radius: 8px; background: #fef9e7; color: #7d6608; font-size: .9rem; }
        .notice { padding: .75rem 1rem; border: 1px solid #2e86c1; border-radius: 8px; background: #eaf2f8; color: #1a5276; font-size: .9rem; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
        .metric { border: 1px solid #e4e9ef; border-radius: 8px; padding: 1rem; min-width: 0; }
        .metric-label { display: block; color: #526579; font-size: .85rem; }
        .metric-value { display: block; margin-top: .35rem; font-size: clamp(1.15rem, 2.8vw, 1.55rem); font-weight: 700; overflow-wrap: anywhere; }
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .flag { color: #526579; font-size: .85rem; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p, section ul li { margin: .25rem 0; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Paper portfolio report</p>
            <h1 id="report-title">Paper portfolio — ${escapeHtml(report.paperAccountId)}</h1>
            <div class="metadata">
                <span>As of (paper time) <time datetime="${escapeHtml(report.asOf)}">${escapeHtml(formatTimestamp(report.asOf))}</time> UTC</span>
                <span>Currency: ${escapeHtml(report.currency)}</span>
                <span>Engine: ${escapeHtml(report.engineVersion)}</span>
                <span>Execution: ${escapeHtml(report.executionTiming)}</span>
            </div>
            <p class="private">Private paper-portfolio report. All amounts are virtual (simulated) money in a paper account that is unrelated to any real investment account; nothing here is a real holding, a real trade, or investment, tax or legal advice. Do not share this report.</p>
        </header>
        <section aria-labelledby="summary-heading">
            <h2 id="summary-heading">Summary</h2>
            <div class="metrics">
                <div class="metric"><span class="metric-label">Initial virtual capital</span><span class="metric-value">${escapeHtml(formatMoney(report.initialCapitalMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Virtual cash</span><span class="metric-value">${escapeHtml(formatMoney(report.cashMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Portfolio value</span><span class="metric-value">${escapeHtml(formatMoney(report.portfolioValueMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Total return</span><span class="metric-value">${escapeHtml(formatPercentage(report.totalReturn))}</span></div>
                <div class="metric"><span class="metric-label">Realised P&amp;L</span><span class="metric-value">${escapeHtml(formatSignedMoney(report.realizedPnlMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Unrealised P&amp;L</span><span class="metric-value">${escapeHtml(formatSignedMoney(report.unrealizedPnlMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Fees (fixed + commission)</span><span class="metric-value">${escapeHtml(formatMoney(report.totalFeesMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Taxes recorded</span><span class="metric-value">${escapeHtml(formatMoney(report.totalTaxesMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Slippage</span><span class="metric-value">${escapeHtml(formatMoney(report.totalSlippageMinorUnits))}</span></div>
                <div class="metric"><span class="metric-label">Total costs (fees + taxes)</span><span class="metric-value">${escapeHtml(formatMoney(report.totalCostsMinorUnits))}</span></div>
            </div>
            <p class="empty-state">Identity: portfolio value − initial capital = realised P&amp;L + unrealised P&amp;L − fees − taxes (integer paise; slippage is already inside the executed price and is not subtracted again).</p>
        </section>
        <section aria-labelledby="positions-heading">
            <h2 id="positions-heading">Positions</h2>
            ${positionRows}
        </section>
        <section aria-labelledby="risk-heading">
            <h2 id="risk-heading">Drawdown, risk and benchmark comparison</h2>
            ${pendingNote}
            <table>
                <caption>Benchmark comparison, volatility, Sharpe, Sortino and turnover are reported only under an explicit metrics configuration; unrequested or uncomputable metrics are unavailable with reasons, never defaulted.</caption>
                <tbody>
                    ${metricRow('Maximum drawdown', report.maxDrawdown, report.maxDrawdownUnavailableReason, formatPercentage)}
                    <tr><th scope="row">Drawdown peak at</th><td class="numeric">${report.drawdownPeakAt === null ? '—' : escapeHtml(formatTimestamp(report.drawdownPeakAt))}</td></tr>
                    <tr><th scope="row">Drawdown trough at</th><td class="numeric">${report.drawdownTroughAt === null ? '—' : escapeHtml(formatTimestamp(report.drawdownTroughAt))}</td></tr>
                    <tr><th scope="row">Drawdown recovery at</th><td class="numeric">${report.drawdownRecoveryAt === null ? '—' : escapeHtml(formatTimestamp(report.drawdownRecoveryAt))}</td></tr>
                    ${metricRow('XIRR', report.xirr, report.xirrUnavailableReason, formatPercentage)}
                    ${metricRow('Volatility (annualised)', report.volatility, report.volatilityUnavailableReason, formatRatio)}
                    ${metricRow('Sharpe ratio', report.sharpeRatio, report.sharpeRatioUnavailableReason, formatRatio)}
                    ${metricRow('Sortino ratio', report.sortinoRatio, report.sortinoRatioUnavailableReason, formatRatio)}
                    ${metricRow('Turnover', report.turnover, report.turnoverUnavailableReason, formatRatio)}
                    ${metricRow('Benchmark total return', report.benchmarkTotalReturn, report.benchmarkTotalReturnUnavailableReason, formatPercentage)}
                    ${metricRow('Alpha vs benchmark', report.alphaVsBenchmark, report.alphaVsBenchmarkUnavailableReason, formatPercentage)}
                    ${metricRow('Tracking error (annualised)', report.trackingError, report.trackingErrorUnavailableReason, formatRatio)}
                    ${metricRow('Information ratio', report.informationRatio, report.informationRatioUnavailableReason, formatRatio)}
                </tbody>
            </table>
        </section>
        <section aria-labelledby="orders-heading">
            <h2 id="orders-heading">Orders</h2>
            ${orderRows}
        </section>
        <section aria-labelledby="fills-heading">
            <h2 id="fills-heading">Fills</h2>
            ${fillRows}
        </section>
        <section aria-labelledby="events-heading">
            <h2 id="events-heading">Events</h2>
            ${eventRows}
        </section>
        <section aria-labelledby="limitations-heading">
            <h2 id="limitations-heading">Limitations</h2>
            <ul>
                ${report.limitations.map((limitation) => `<li>${escapeHtml(limitation)}</li>`).join('')}
            </ul>
        </section>
        <footer>
            <p>Report as of <time datetime="${escapeHtml(report.asOf)}">${escapeHtml(formatTimestamp(report.asOf))}</time> (UTC, paper time). Rendered from the paper portfolio&rsquo;s in-memory report; nothing was persisted by rendering this export.</p>
            <p>Simulated results only. Not investment, tax, or legal advice.</p>
        </footer>
    </main>
</body>
</html>`;
}

type CsvCell = string | number;

function csvTextCell(value: string): string {
    const safeText = FORMULA_PREFIX.test(value) ? `'${value}` : value;
    return `"${safeText.replaceAll('"', '""')}"`;
}

function csvCell(value: CsvCell): string {
    return typeof value === 'number' ? String(value) : csvTextCell(value);
}

function csvRows(rows: ReadonlyArray<readonly CsvCell[]>): string {
    return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function metricCsvRow(
    label: string,
    value: number | null,
    reason: string | null,
): readonly CsvCell[] {
    return [label, value === null ? '' : value, reason ?? ''];
}

/**
 * Renders a spreadsheet-safe CSV paper portfolio report. Sections are
 * separated by a blank line; money is integer paise (INR) and ratios
 * are raw decimal fractions. Every text cell is quoted and
 * formula-neutralized, so no cell can execute as a spreadsheet
 * formula. Private-only: the header block names the report private
 * and virtual-money only.
 */
export function renderPaperReportCsv(report: PaperPortfolioReport): string {
    validatePaperPortfolioReport(report);

    const sections: string[] = [];

    sections.push(
        csvRows([
            ['Paper portfolio report (private — virtual money only; do not share)'],
            ['Paper account', report.paperAccountId],
            ['As of (paper time)', report.asOf],
            ['Currency', report.currency],
            ['Engine', report.engineVersion],
            ['Execution timing', report.executionTiming],
            ['All money values are integer paise (INR); ratios are raw decimal fractions'],
        ]),
    );

    sections.push(
        csvRows([
            ['Summary'],
            ['Metric', 'Value', 'Unit'],
            ['Initial virtual capital', report.initialCapitalMinorUnits, 'paise'],
            ['Virtual cash', report.cashMinorUnits, 'paise'],
            ['Portfolio value', report.portfolioValueMinorUnits, 'paise'],
            ['Total return', report.totalReturn, 'decimal fraction'],
            ['Realised P&L', report.realizedPnlMinorUnits, 'paise'],
            ['Unrealised P&L', report.unrealizedPnlMinorUnits, 'paise'],
            ['Fees (fixed + commission)', report.totalFeesMinorUnits, 'paise'],
            ['Taxes recorded', report.totalTaxesMinorUnits, 'paise'],
            ['Slippage', report.totalSlippageMinorUnits, 'paise'],
            ['Total costs (fees + taxes)', report.totalCostsMinorUnits, 'paise'],
        ]),
    );

    const positionHeader: readonly CsvCell[] = [
        'Instrument',
        'Quantity',
        'Cost basis (paise)',
        'Current price (paise)',
        'Valued at fill price',
        'Value (paise)',
        'Unrealised P&L (paise)',
    ];
    const positionRows: ReadonlyArray<readonly CsvCell[]> =
        report.positions.length === 0
            ? [['No open positions']]
            : [...report.positions]
                  .sort((a, b) =>
                      a.instrumentId < b.instrumentId
                          ? -1
                          : a.instrumentId > b.instrumentId
                            ? 1
                            : 0,
                  )
                  .map((position) => [
                      position.instrumentId,
                      position.quantity,
                      position.costBasisMinorUnits,
                      position.currentPriceMinorUnits,
                      position.valuedAtFillPrice ? 'yes' : 'no',
                      position.valueMinorUnits,
                      position.unrealizedPnlMinorUnits,
                  ]);
    sections.push(csvRows([['Positions'], positionHeader, ...positionRows]));

    sections.push(
        csvRows([
            ['Risk and benchmark metrics'],
            ['Metric', 'Value', 'Unavailable reason'],
            metricCsvRow(
                'Maximum drawdown',
                report.maxDrawdown,
                report.maxDrawdownUnavailableReason,
            ),
            [
                'Drawdown peak at',
                report.drawdownPeakAt ?? '',
                report.drawdownPeakAt === null ? 'No drawdown computed' : '',
            ],
            [
                'Drawdown trough at',
                report.drawdownTroughAt ?? '',
                report.drawdownTroughAt === null ? 'No drawdown computed' : '',
            ],
            [
                'Drawdown recovery at',
                report.drawdownRecoveryAt ?? '',
                report.drawdownRecoveryAt === null ? 'No recovery yet' : '',
            ],
            metricCsvRow('XIRR', report.xirr, report.xirrUnavailableReason),
            metricCsvRow(
                'Volatility (annualised)',
                report.volatility,
                report.volatilityUnavailableReason,
            ),
            metricCsvRow('Sharpe ratio', report.sharpeRatio, report.sharpeRatioUnavailableReason),
            metricCsvRow(
                'Sortino ratio',
                report.sortinoRatio,
                report.sortinoRatioUnavailableReason,
            ),
            metricCsvRow('Turnover', report.turnover, report.turnoverUnavailableReason),
            metricCsvRow(
                'Benchmark total return',
                report.benchmarkTotalReturn,
                report.benchmarkTotalReturnUnavailableReason,
            ),
            metricCsvRow(
                'Alpha vs benchmark',
                report.alphaVsBenchmark,
                report.alphaVsBenchmarkUnavailableReason,
            ),
            metricCsvRow(
                'Tracking error (annualised)',
                report.trackingError,
                report.trackingErrorUnavailableReason,
            ),
            metricCsvRow(
                'Information ratio',
                report.informationRatio,
                report.informationRatioUnavailableReason,
            ),
            ['Metrics pending-fill note', report.metricsPendingFillNote ?? 'None'],
        ]),
    );

    const orderHeader: readonly CsvCell[] = [
        'Order',
        'Instrument',
        'Side',
        'Requested quantity',
        'Placed at',
        'Status',
        'Cancelled at',
        'Filled quantity',
        'Shortfall quantity',
        'Shortfall reasons',
        'Execution at',
        'Executed price (paise)',
        'Gross (paise)',
        'Fixed fee (paise)',
        'Proportional commission (paise)',
        'Slippage (paise)',
        'Tax (paise)',
        'Net cash (paise)',
        'Paper net cash (paise)',
    ];
    const orderRows: ReadonlyArray<readonly CsvCell[]> =
        report.orders.length === 0
            ? [['No orders']]
            : report.orders.map((order) => [
                  order.id,
                  order.instrumentId,
                  order.side,
                  order.requestedQuantity,
                  order.placedAt,
                  order.status,
                  order.cancelledAt ?? '',
                  order.filledQuantity,
                  order.shortfallQuantity,
                  order.shortfallReasons.join('; '),
                  order.executionAt ?? '',
                  order.executedPriceMinorUnits ?? '',
                  order.grossMinorUnits,
                  order.fixedFeeMinorUnits,
                  order.proportionalCommissionMinorUnits,
                  order.slippageMinorUnits,
                  order.taxMinorUnits,
                  order.netCashMinorUnits,
                  order.paperNetCashMinorUnits,
              ]);
    sections.push(csvRows([['Orders'], orderHeader, ...orderRows]));

    const fillHeader: readonly CsvCell[] = [
        'Order',
        'Instrument',
        'Side',
        'Filled quantity',
        'Execution at',
        'Executed price (paise)',
        'Gross (paise)',
        'Fixed fee (paise)',
        'Proportional commission (paise)',
        'Slippage (paise)',
        'Tax (paise)',
        'Paper net cash (paise)',
    ];
    const fillRows: ReadonlyArray<readonly CsvCell[]> =
        report.fills.length === 0
            ? [['No fills']]
            : report.fills.map((fill) => [
                  fill.orderId,
                  fill.instrumentId,
                  fill.side,
                  fill.filledQuantity,
                  fill.executionAt,
                  fill.executedPriceMinorUnits,
                  fill.grossMinorUnits,
                  fill.fixedFeeMinorUnits,
                  fill.proportionalCommissionMinorUnits,
                  fill.slippageMinorUnits,
                  fill.taxMinorUnits,
                  fill.paperNetCashMinorUnits,
              ]);
    sections.push(csvRows([['Fills'], fillHeader, ...fillRows]));

    const eventHeader: readonly CsvCell[] = [
        'Sequence',
        'Kind',
        'At',
        'Order',
        'Instrument',
        'Detail',
        'Filled quantity',
        'Executed price (paise)',
        'Gross (paise)',
        'Fees (paise)',
        'Tax (paise)',
        'Cash after (paise)',
    ];
    const eventRows: ReadonlyArray<readonly CsvCell[]> =
        report.events.length === 0
            ? [['No events']]
            : report.events.map((event) => [
                  event.sequence,
                  event.kind,
                  event.at,
                  event.orderId ?? '',
                  event.instrumentId ?? '',
                  event.detail,
                  event.filledQuantity ?? '',
                  event.executedPriceMinorUnits ?? '',
                  event.grossMinorUnits ?? '',
                  event.feesMinorUnits ?? '',
                  event.taxMinorUnits ?? '',
                  event.cashMinorUnitsAfter ?? '',
              ]);
    sections.push(csvRows([['Events'], eventHeader, ...eventRows]));

    sections.push(
        csvRows([
            ['Limitations'],
            ...report.limitations.map((limitation) => [limitation] as const),
        ]),
    );

    return sections.join('\r\n');
}
