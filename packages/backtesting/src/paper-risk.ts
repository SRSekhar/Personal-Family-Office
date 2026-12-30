/**
 * Pre-trade risk validation, exposure assessment and breach alerts
 * for the isolated paper portfolio (Mission R, Day 4).
 *
 * What already existed before this module, and is NOT re-implemented
 * here: the paper order lifecycle (open / filled / partially-filled /
 * rejected / expired / cancelled), next-bar-open execution, partial
 * fills bounded by virtual cash, holdings and volume caps, FIFO
 * realised/unrealised P&L, the cash-movement ledger and the
 * append-only event history (`./paper-portfolio.ts`); strategy-level
 * sizing caps enforced at strategy order-intent time
 * (`./strategy-definition.ts`: maximum position fraction, maximum
 * simultaneous positions, maximum invested fraction). Those strategy
 * caps do not cover orders placed directly on a paper account, and
 * nothing previously bounded a paper account's per-symbol exposure,
 * total exposure, daily loss or drawdown, paused or halted paper
 * trading, or alerted when a limit was breached after settlement.
 *
 * This module is the pure, deterministic risk layer the paper
 * portfolio consults before accepting an order and after advancing
 * paper time:
 *
 * - Every limit is an explicit caller choice. No limit, fraction,
 *   price or baseline is ever defaulted: an absent limit is
 *   unconstrained, and a configured limit whose inputs are missing
 *   (an unpriced order under a value cap, a daily-loss cap with no
 *   day-start valuation) fails closed for risk-increasing orders
 *   instead of being silently skipped.
 * - Money is integer paise (INR). Fractions are integer basis
 *   points, compared by exact cross-multiplication, never by
 *   floating-point division, so a position exactly at a cap is
 *   allowed and one paisa over it is refused.
 * - Projected exposure adds open buys at their original reference
 *   prices. An open sell reserves sellable shares but releases no
 *   exposure or position capacity until it actually fills. A
 *   reference price is evidence supplied by the caller (in the paper
 *   portfolio: the latest visible close at the decision time, or the
 *   latest fill price); it is never a forecast of the fill price,
 *   and the fill itself remains the simulator's next-bar open.
 * - Trading state is part of the decision: `paused` refuses new
 *   buys but still allows risk-reducing sells and cancellations;
 *   `kill-switch` refuses every new order. The state machine itself
 *   (who may pause, resume or reset, and the audit events) lives in
 *   `./paper-portfolio.ts`.
 * - A daily-loss or drawdown limit that is already breached refuses
 *   new buys; sells stay allowed so a position can always be
 *   reduced. `assessPaperRisk` reports the same breaches as alerts
 *   for an account at rest, together with the exposure and P&L
 *   figures a reviewer needs (holdings exposure, largest position,
 *   pending buy/sell value, daily P&L versus the day-start
 *   valuation, drawdown from the recorded peak).
 *
 * Nothing here connects to a broker, routes a live order, fetches
 * market data or moves money: it only decides whether a simulated
 * paper order may be accepted, and reports simulated exposure.
 */

export type PaperTradingState = 'active' | 'paused' | 'kill-switch';

/**
 * Explicit paper-account risk limits. Every field is optional and
 * absent means unconstrained; no value is ever defaulted. Money
 * caps are positive integer paise, fraction caps are integer basis
 * points of portfolio value in (0, 10000], counts are positive safe
 * integers. `autoPauseOnBreach`, when true, makes the paper
 * portfolio pause new buys automatically when an advance settles
 * into a breached state (see `./paper-portfolio.ts`); it is a
 * labelled caller choice, never assumed.
 */
export interface PaperRiskLimits {
    /** Fat-finger cap on one order's reference value (buy or sell). */
    readonly maxOrderValueMinorUnits?: number;
    /** Cap on projected value held in any one instrument, open orders included. */
    readonly maxPerSymbolValueMinorUnits?: number;
    /** Cap on projected per-instrument value as basis points of portfolio value. */
    readonly maxPerSymbolFractionBps?: number;
    /** Cap on projected total holdings value, open orders included. */
    readonly maxTotalExposureMinorUnits?: number;
    /** Cap on projected total holdings value as basis points of portfolio value. */
    readonly maxTotalExposureFractionBps?: number;
    /** Cap on simultaneous projected positions (held plus open buys). */
    readonly maxOpenPositions?: number;
    /** Cap on simultaneously open (unsettled) paper orders. */
    readonly maxOpenOrders?: number;
    /** Cap on loss versus the day-start valuation, in paise; breached state refuses new buys. */
    readonly maxDailyLossMinorUnits?: number;
    /** Cap on loss versus the day-start valuation, in basis points of that valuation. */
    readonly maxDailyLossFractionBps?: number;
    /** Cap on drawdown from the recorded peak valuation, in basis points of the peak. */
    readonly maxDrawdownBps?: number;
    /** Pause new buys automatically when an advance settles into a breach. */
    readonly autoPauseOnBreach?: boolean;
}

export interface PaperRiskPosition {
    readonly instrumentId: string;
    readonly quantity: number;
    readonly valueMinorUnits: number;
}

export interface PaperRiskOpenOrder {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly quantity: number;
    /** Reference price recorded at placement; null when no evidenced price existed. */
    readonly referencePriceMinorUnits: number | null;
}

/**
 * The account state a risk decision is made against. Positions must
 * reconcile exactly: their values sum to portfolio value minus
 * cash. `dayStartValueMinorUnits` is the last valuation before the
 * current trading day (or the initial capital on the first day);
 * `peakValueMinorUnits` is the highest recorded valuation. Either
 * is null when no such valuation exists, which fails closed for
 * buys under the corresponding limit.
 */
export interface PaperRiskAccountState {
    readonly tradingState: PaperTradingState;
    readonly cashMinorUnits: number;
    readonly portfolioValueMinorUnits: number;
    readonly positions: readonly PaperRiskPosition[];
    readonly openOrders: readonly PaperRiskOpenOrder[];
    readonly dayStartValueMinorUnits: number | null;
    readonly peakValueMinorUnits: number | null;
}

export interface PaperRiskOrderIntent {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly quantity: number;
    /** Evidenced reference price (latest visible close or fill price); null when none exists. */
    readonly referencePriceMinorUnits: number | null;
}

export type PaperRiskBreachCode =
    | 'trading-paused'
    | 'kill-switch-active'
    | 'risk-state-unavailable'
    | 'order-value-limit'
    | 'per-symbol-value-limit'
    | 'per-symbol-fraction-limit'
    | 'total-exposure-limit'
    | 'total-exposure-fraction-limit'
    | 'max-open-positions'
    | 'max-open-orders'
    | 'daily-loss-limit'
    | 'drawdown-limit'
    | 'insufficient-cash'
    | 'sell-exceeds-holdings';

export interface PaperRiskBreach {
    readonly code: PaperRiskBreachCode;
    readonly detail: string;
    readonly instrumentId: string | null;
    /** The configured cap in paise, when the breach is a money cap; otherwise null. */
    readonly limitMinorUnits: number | null;
    /** The projected or observed figure in paise, when computable; otherwise null. */
    readonly observedMinorUnits: number | null;
}

export interface PaperPreTradeRiskDecision {
    readonly allowed: boolean;
    readonly breaches: readonly PaperRiskBreach[];
    /** Reference value of the intent; null when the intent is unpriced. */
    readonly orderValueMinorUnits: number | null;
    /** Projected per-instrument value including open orders and this intent; null when uncomputable. */
    readonly projectedPerSymbolValueMinorUnits: number | null;
    /** Projected total holdings value including open orders and this intent; null when uncomputable. */
    readonly projectedTotalExposureMinorUnits: number | null;
    readonly projectedOpenPositions: number;
}

export interface PaperRiskAssessment {
    readonly tradingState: PaperTradingState;
    readonly cashMinorUnits: number;
    readonly portfolioValueMinorUnits: number;
    readonly holdingsValueMinorUnits: number;
    /** Holdings value as basis points of portfolio value (floored); null when portfolio value is zero. */
    readonly exposureFractionBps: number | null;
    readonly largestPositionInstrumentId: string | null;
    readonly largestPositionValueMinorUnits: number;
    /** Largest position as basis points of portfolio value (floored); null when portfolio value is zero. */
    readonly largestPositionFractionBps: number | null;
    readonly openPositionCount: number;
    readonly openOrderCount: number;
    /** Reference value of open buys; null when any open buy is unpriced. */
    readonly pendingBuyValueMinorUnits: number | null;
    /** Reference value of open sells; null when any open sell is unpriced. */
    readonly pendingSellValueMinorUnits: number | null;
    readonly buyingPowerPolicy: 'settled-cash-v1';
    readonly contingentProceedsMinorUnits: number | null;
    /** Holdings plus pending buys, without credit for unfilled sells; null when any open order is unpriced. */
    readonly projectedExposureMinorUnits: number | null;
    /** Portfolio value minus the day-start valuation; null when no day-start valuation exists. */
    readonly dailyPnlMinorUnits: number | null;
    /** Peak minus portfolio value; null when no peak valuation exists. */
    readonly drawdownMinorUnits: number | null;
    /** Drawdown as basis points of the peak (floored); null when no positive peak exists. */
    readonly drawdownBps: number | null;
    /** Breaches of the configured limits in the current (projected, for exposure) state. */
    readonly breaches: readonly PaperRiskBreach[];
}

const LIMIT_KEYS: readonly string[] = [
    'maxOrderValueMinorUnits',
    'maxPerSymbolValueMinorUnits',
    'maxPerSymbolFractionBps',
    'maxTotalExposureMinorUnits',
    'maxTotalExposureFractionBps',
    'maxOpenPositions',
    'maxOpenOrders',
    'maxDailyLossMinorUnits',
    'maxDailyLossFractionBps',
    'maxDrawdownBps',
    'autoPauseOnBreach',
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate explicit risk limits fail-closed: unknown fields,
 * non-integer or non-positive caps and out-of-range basis points
 * are rejected rather than ignored or repaired. Returns a frozen
 * copy containing only the configured fields.
 */
export function validatePaperRiskLimits(value: unknown): PaperRiskLimits {
    if (!isRecord(value)) {
        throw new RangeError('Paper risk limits must be an object of explicit caps.');
    }
    for (const key of Object.keys(value)) {
        if (!LIMIT_KEYS.includes(key)) {
            throw new RangeError(
                `Paper risk limits has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    const moneyFields = [
        'maxOrderValueMinorUnits',
        'maxPerSymbolValueMinorUnits',
        'maxTotalExposureMinorUnits',
        'maxDailyLossMinorUnits',
    ] as const;
    const bpsFields = [
        'maxPerSymbolFractionBps',
        'maxTotalExposureFractionBps',
        'maxDailyLossFractionBps',
        'maxDrawdownBps',
    ] as const;
    const countFields = ['maxOpenPositions', 'maxOpenOrders'] as const;
    const result: { -readonly [K in keyof PaperRiskLimits]: PaperRiskLimits[K] } = {};
    for (const field of moneyFields) {
        const fieldValue = value[field];
        if (fieldValue === undefined) {
            continue;
        }
        if (
            typeof fieldValue !== 'number' ||
            !Number.isSafeInteger(fieldValue) ||
            fieldValue <= 0
        ) {
            throw new RangeError(
                `Paper risk limit ${field} must be a positive safe integer number of minor units (paise).`,
            );
        }
        result[field] = fieldValue;
    }
    for (const field of bpsFields) {
        const fieldValue = value[field];
        if (fieldValue === undefined) {
            continue;
        }
        if (
            typeof fieldValue !== 'number' ||
            !Number.isSafeInteger(fieldValue) ||
            fieldValue <= 0 ||
            fieldValue > 10_000
        ) {
            throw new RangeError(
                `Paper risk limit ${field} must be an integer number of basis points greater than 0 and at most 10000.`,
            );
        }
        result[field] = fieldValue;
    }
    for (const field of countFields) {
        const fieldValue = value[field];
        if (fieldValue === undefined) {
            continue;
        }
        if (
            typeof fieldValue !== 'number' ||
            !Number.isSafeInteger(fieldValue) ||
            fieldValue <= 0
        ) {
            throw new RangeError(`Paper risk limit ${field} must be a positive safe integer.`);
        }
        result[field] = fieldValue;
    }
    if (value['autoPauseOnBreach'] !== undefined) {
        if (typeof value['autoPauseOnBreach'] !== 'boolean') {
            throw new RangeError('Paper risk limit autoPauseOnBreach must be a boolean.');
        }
        result.autoPauseOnBreach = value['autoPauseOnBreach'];
    }
    return Object.freeze(result);
}

function requireNonNegativeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
    return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
    const checked = requireNonNegativeInteger(value, label);
    if (checked === 0) {
        throw new RangeError(`${label} must be positive.`);
    }
    return checked;
}

function validateState(state: PaperRiskAccountState): void {
    // Validate through unknown-typed locals: the declared types
    // already claim these shapes, so checking the typed fields
    // directly would be a tautology and a malformed JavaScript
    // caller would slip through.
    const rawState: unknown = state;
    if (!isRecord(rawState)) {
        throw new RangeError('Paper risk account state must be an object.');
    }
    if (
        rawState['tradingState'] !== 'active' &&
        rawState['tradingState'] !== 'paused' &&
        rawState['tradingState'] !== 'kill-switch'
    ) {
        throw new RangeError("Paper trading state must be 'active', 'paused' or 'kill-switch'.");
    }
    const cashMinorUnits = requireNonNegativeInteger(rawState['cashMinorUnits'], 'Paper risk cash');
    const portfolioValueMinorUnits = requireNonNegativeInteger(
        rawState['portfolioValueMinorUnits'],
        'Paper risk portfolio value',
    );
    if (cashMinorUnits > portfolioValueMinorUnits) {
        throw new RangeError(
            'Paper risk cash exceeds portfolio value; the state does not reconcile and is rejected rather than repaired.',
        );
    }
    const rawPositions: unknown = rawState['positions'];
    const rawOpenOrders: unknown = rawState['openOrders'];
    if (!Array.isArray(rawPositions) || !Array.isArray(rawOpenOrders)) {
        throw new RangeError('Paper risk positions and open orders must be arrays.');
    }
    const seen = new Set<string>();
    let holdingsValueMinorUnits = 0;
    for (const rawPosition of rawPositions as readonly unknown[]) {
        if (!isRecord(rawPosition)) {
            throw new RangeError('Paper risk position must be an object.');
        }
        const instrumentId: unknown = rawPosition['instrumentId'];
        if (typeof instrumentId !== 'string' || instrumentId === '') {
            throw new RangeError('Paper risk position instrumentId must be a non-empty string.');
        }
        if (seen.has(instrumentId)) {
            throw new RangeError(
                `Paper risk state has duplicate positions for instrument ${instrumentId}; one position per instrument is reported.`,
            );
        }
        seen.add(instrumentId);
        requirePositiveInteger(
            rawPosition['quantity'],
            `Paper risk position quantity for ${instrumentId}`,
        );
        holdingsValueMinorUnits += requireNonNegativeInteger(
            rawPosition['valueMinorUnits'],
            `Paper risk position value for ${instrumentId}`,
        );
    }
    if (holdingsValueMinorUnits !== portfolioValueMinorUnits - cashMinorUnits) {
        throw new RangeError(
            `Paper risk positions value (${String(holdingsValueMinorUnits)} minor units) does not equal portfolio value minus cash ` +
                `(${String(portfolioValueMinorUnits - cashMinorUnits)} minor units); the state does not reconcile and is rejected rather than repaired.`,
        );
    }
    for (const rawOrder of rawOpenOrders as readonly unknown[]) {
        if (!isRecord(rawOrder)) {
            throw new RangeError('Paper risk open order must be an object.');
        }
        if (typeof rawOrder['instrumentId'] !== 'string' || rawOrder['instrumentId'] === '') {
            throw new RangeError('Paper risk open order instrumentId must be a non-empty string.');
        }
        if (rawOrder['side'] !== 'buy' && rawOrder['side'] !== 'sell') {
            throw new RangeError('Paper risk open order side must be buy or sell.');
        }
        requirePositiveInteger(rawOrder['quantity'], 'Paper risk open order quantity');
        if (rawOrder['referencePriceMinorUnits'] !== null) {
            requirePositiveInteger(
                rawOrder['referencePriceMinorUnits'],
                'Paper risk open order reference price',
            );
        }
    }
    if (rawState['dayStartValueMinorUnits'] !== null) {
        requirePositiveInteger(rawState['dayStartValueMinorUnits'], 'Paper risk day-start value');
    }
    if (rawState['peakValueMinorUnits'] !== null) {
        requirePositiveInteger(rawState['peakValueMinorUnits'], 'Paper risk peak value');
    }
}

/** Exact check: is `observed` strictly above `bps` basis points of `denominator`? */
function exceedsBps(
    observedMinorUnits: number,
    bps: number,
    denominatorMinorUnits: number,
): boolean {
    return BigInt(observedMinorUnits) * 10_000n > BigInt(bps) * BigInt(denominatorMinorUnits);
}

function bpsOf(observedMinorUnits: number, denominatorMinorUnits: number): number {
    return Number((BigInt(observedMinorUnits) * 10_000n) / BigInt(denominatorMinorUnits));
}

interface Projection {
    readonly quantityByInstrument: ReadonlyMap<string, number>;
    /** Projected value per instrument; null for an instrument with an unpriced open order. */
    readonly valueByInstrument: ReadonlyMap<string, number | null>;
    readonly totalValueMinorUnits: number | null;
    readonly openPositions: number;
}

function project(state: PaperRiskAccountState, intent: PaperRiskOrderIntent | null): Projection {
    const quantityByInstrument = new Map<string, number>();
    const valueByInstrument = new Map<string, number | null>();
    for (const position of state.positions) {
        quantityByInstrument.set(position.instrumentId, position.quantity);
        valueByInstrument.set(position.instrumentId, position.valueMinorUnits);
    }
    const apply = (
        instrumentId: string,
        side: 'buy' | 'sell',
        quantity: number,
        referencePriceMinorUnits: number | null,
    ): void => {
        // Cancellation, rejection or a partial fill can leave the position
        // open. Only settled holdings may reflect a reduction. Preserve
        // the existing fail-closed value check for any unpriced order.
        if (side === 'sell') {
            if (referencePriceMinorUnits === null) {
                valueByInstrument.set(instrumentId, null);
            }
            return;
        }
        quantityByInstrument.set(
            instrumentId,
            (quantityByInstrument.get(instrumentId) ?? 0) + quantity,
        );
        const storedValue = valueByInstrument.get(instrumentId);
        const currentValue: number | null = storedValue === undefined ? 0 : storedValue;
        if (currentValue === null || referencePriceMinorUnits === null) {
            valueByInstrument.set(instrumentId, null);
            return;
        }
        valueByInstrument.set(instrumentId, currentValue + quantity * referencePriceMinorUnits);
    };
    for (const order of state.openOrders) {
        apply(order.instrumentId, order.side, order.quantity, order.referencePriceMinorUnits);
    }
    if (intent !== null) {
        apply(intent.instrumentId, intent.side, intent.quantity, intent.referencePriceMinorUnits);
    }
    let totalValueMinorUnits: number | null = 0;
    for (const value of valueByInstrument.values()) {
        if (value === null) {
            totalValueMinorUnits = null;
            break;
        }
        totalValueMinorUnits += value;
    }
    let openPositions = 0;
    for (const quantity of quantityByInstrument.values()) {
        if (quantity > 0) {
            openPositions += 1;
        }
    }
    return { quantityByInstrument, valueByInstrument, totalValueMinorUnits, openPositions };
}

function dailyLossBreaches(
    limits: PaperRiskLimits,
    state: PaperRiskAccountState,
): PaperRiskBreach[] {
    const breaches: PaperRiskBreach[] = [];
    const hasDailyLimit =
        limits.maxDailyLossMinorUnits !== undefined || limits.maxDailyLossFractionBps !== undefined;
    if (hasDailyLimit) {
        if (state.dayStartValueMinorUnits === null) {
            breaches.push({
                code: 'risk-state-unavailable',
                detail: 'A daily-loss limit is configured but no day-start valuation exists, so the daily loss cannot be measured; risk-increasing orders fail closed.',
                instrumentId: null,
                limitMinorUnits: limits.maxDailyLossMinorUnits ?? null,
                observedMinorUnits: null,
            });
        } else {
            const dailyLossMinorUnits =
                state.dayStartValueMinorUnits - state.portfolioValueMinorUnits;
            if (
                limits.maxDailyLossMinorUnits !== undefined &&
                dailyLossMinorUnits > limits.maxDailyLossMinorUnits
            ) {
                breaches.push({
                    code: 'daily-loss-limit',
                    detail:
                        `Daily loss ${String(dailyLossMinorUnits)} minor units exceeds the configured maximum daily loss ` +
                        `${String(limits.maxDailyLossMinorUnits)} minor units (day-start value ${String(state.dayStartValueMinorUnits)}, ` +
                        `current value ${String(state.portfolioValueMinorUnits)} minor units).`,
                    instrumentId: null,
                    limitMinorUnits: limits.maxDailyLossMinorUnits,
                    observedMinorUnits: dailyLossMinorUnits,
                });
            }
            if (
                limits.maxDailyLossFractionBps !== undefined &&
                dailyLossMinorUnits > 0 &&
                exceedsBps(
                    dailyLossMinorUnits,
                    limits.maxDailyLossFractionBps,
                    state.dayStartValueMinorUnits,
                )
            ) {
                breaches.push({
                    code: 'daily-loss-limit',
                    detail:
                        `Daily loss ${String(dailyLossMinorUnits)} minor units is ${String(bpsOf(dailyLossMinorUnits, state.dayStartValueMinorUnits))} bps ` +
                        `of the day-start value ${String(state.dayStartValueMinorUnits)} minor units, above the configured maximum ` +
                        `${String(limits.maxDailyLossFractionBps)} bps.`,
                    instrumentId: null,
                    limitMinorUnits: null,
                    observedMinorUnits: dailyLossMinorUnits,
                });
            }
        }
    }
    if (limits.maxDrawdownBps !== undefined) {
        if (state.peakValueMinorUnits === null) {
            breaches.push({
                code: 'risk-state-unavailable',
                detail: 'A drawdown limit is configured but no peak valuation exists, so drawdown cannot be measured; risk-increasing orders fail closed.',
                instrumentId: null,
                limitMinorUnits: null,
                observedMinorUnits: null,
            });
        } else {
            const drawdownMinorUnits = state.peakValueMinorUnits - state.portfolioValueMinorUnits;
            if (
                drawdownMinorUnits > 0 &&
                exceedsBps(drawdownMinorUnits, limits.maxDrawdownBps, state.peakValueMinorUnits)
            ) {
                breaches.push({
                    code: 'drawdown-limit',
                    detail:
                        `Drawdown ${String(drawdownMinorUnits)} minor units is ${String(bpsOf(drawdownMinorUnits, state.peakValueMinorUnits))} bps ` +
                        `of the peak value ${String(state.peakValueMinorUnits)} minor units, above the configured maximum ` +
                        `${String(limits.maxDrawdownBps)} bps.`,
                    instrumentId: null,
                    limitMinorUnits: null,
                    observedMinorUnits: drawdownMinorUnits,
                });
            }
        }
    }
    return breaches;
}

function exposureBreaches(
    limits: PaperRiskLimits,
    state: PaperRiskAccountState,
    projection: Projection,
    focusInstrumentId: string | null,
): PaperRiskBreach[] {
    const breaches: PaperRiskBreach[] = [];
    const hasPerSymbolLimit =
        limits.maxPerSymbolValueMinorUnits !== undefined ||
        limits.maxPerSymbolFractionBps !== undefined;
    const hasTotalLimit =
        limits.maxTotalExposureMinorUnits !== undefined ||
        limits.maxTotalExposureFractionBps !== undefined;
    if (hasPerSymbolLimit) {
        for (const [instrumentId, valueMinorUnits] of [
            ...projection.valueByInstrument.entries(),
        ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
            if (focusInstrumentId !== null && instrumentId !== focusInstrumentId) {
                continue;
            }
            if (valueMinorUnits === null) {
                breaches.push({
                    code: 'risk-state-unavailable',
                    detail:
                        `A per-symbol limit is configured but the projected value of ${instrumentId} cannot be measured ` +
                        '(an open order or the new order has no evidenced reference price); risk-increasing orders fail closed.',
                    instrumentId,
                    limitMinorUnits: limits.maxPerSymbolValueMinorUnits ?? null,
                    observedMinorUnits: null,
                });
                continue;
            }
            if (
                limits.maxPerSymbolValueMinorUnits !== undefined &&
                valueMinorUnits > limits.maxPerSymbolValueMinorUnits
            ) {
                breaches.push({
                    code: 'per-symbol-value-limit',
                    detail:
                        `Projected value of ${instrumentId} ${String(valueMinorUnits)} minor units exceeds the configured per-symbol maximum ` +
                        `${String(limits.maxPerSymbolValueMinorUnits)} minor units.`,
                    instrumentId,
                    limitMinorUnits: limits.maxPerSymbolValueMinorUnits,
                    observedMinorUnits: valueMinorUnits,
                });
            }
            if (
                limits.maxPerSymbolFractionBps !== undefined &&
                state.portfolioValueMinorUnits > 0 &&
                exceedsBps(
                    valueMinorUnits,
                    limits.maxPerSymbolFractionBps,
                    state.portfolioValueMinorUnits,
                )
            ) {
                breaches.push({
                    code: 'per-symbol-fraction-limit',
                    detail:
                        `Projected value of ${instrumentId} ${String(valueMinorUnits)} minor units is ` +
                        `${String(bpsOf(valueMinorUnits, state.portfolioValueMinorUnits))} bps of portfolio value ` +
                        `${String(state.portfolioValueMinorUnits)} minor units, above the configured per-symbol maximum ` +
                        `${String(limits.maxPerSymbolFractionBps)} bps.`,
                    instrumentId,
                    limitMinorUnits: null,
                    observedMinorUnits: valueMinorUnits,
                });
            }
        }
    }
    if (hasTotalLimit) {
        if (projection.totalValueMinorUnits === null) {
            breaches.push({
                code: 'risk-state-unavailable',
                detail:
                    'A total-exposure limit is configured but projected exposure cannot be measured ' +
                    '(an open order or the new order has no evidenced reference price); risk-increasing orders fail closed.',
                instrumentId: null,
                limitMinorUnits: limits.maxTotalExposureMinorUnits ?? null,
                observedMinorUnits: null,
            });
        } else {
            if (
                limits.maxTotalExposureMinorUnits !== undefined &&
                projection.totalValueMinorUnits > limits.maxTotalExposureMinorUnits
            ) {
                breaches.push({
                    code: 'total-exposure-limit',
                    detail:
                        `Projected total exposure ${String(projection.totalValueMinorUnits)} minor units exceeds the configured maximum ` +
                        `${String(limits.maxTotalExposureMinorUnits)} minor units.`,
                    instrumentId: null,
                    limitMinorUnits: limits.maxTotalExposureMinorUnits,
                    observedMinorUnits: projection.totalValueMinorUnits,
                });
            }
            if (
                limits.maxTotalExposureFractionBps !== undefined &&
                state.portfolioValueMinorUnits > 0 &&
                exceedsBps(
                    projection.totalValueMinorUnits,
                    limits.maxTotalExposureFractionBps,
                    state.portfolioValueMinorUnits,
                )
            ) {
                breaches.push({
                    code: 'total-exposure-fraction-limit',
                    detail:
                        `Projected total exposure ${String(projection.totalValueMinorUnits)} minor units is ` +
                        `${String(bpsOf(projection.totalValueMinorUnits, state.portfolioValueMinorUnits))} bps of portfolio value ` +
                        `${String(state.portfolioValueMinorUnits)} minor units, above the configured maximum ` +
                        `${String(limits.maxTotalExposureFractionBps)} bps.`,
                    instrumentId: null,
                    limitMinorUnits: null,
                    observedMinorUnits: projection.totalValueMinorUnits,
                });
            }
        }
    }
    return breaches;
}

/**
 * Decide whether a paper order may be accepted. With no limits
 * configured only the trading state gates the order, preserving the
 * paper portfolio's previous behaviour exactly (affordability and
 * holdings shortfalls remain the simulator's partial-fill rules).
 * With limits configured, every configured cap is checked against
 * the projection that includes open orders; a breached daily-loss
 * or drawdown limit, a pause and an unmeasurable configured cap
 * refuse buys, while sells remain allowed to reduce risk (a sell
 * is still refused by the kill switch, the order-value cap, the
 * open-order cap and the sell-exceeds-holdings check).
 */
export function evaluatePaperPreTradeRisk(
    limits: PaperRiskLimits | undefined,
    state: PaperRiskAccountState,
    intent: PaperRiskOrderIntent,
): PaperPreTradeRiskDecision {
    validateState(state);
    const rawIntent: unknown = intent;
    if (!isRecord(rawIntent)) {
        throw new RangeError('Paper risk order must be an object.');
    }
    if (typeof rawIntent['instrumentId'] !== 'string' || rawIntent['instrumentId'] === '') {
        throw new RangeError('Paper risk order instrumentId must be a non-empty string.');
    }
    if (rawIntent['side'] !== 'buy' && rawIntent['side'] !== 'sell') {
        throw new RangeError('Paper risk order side must be buy or sell.');
    }
    requirePositiveInteger(rawIntent['quantity'], 'Paper risk order quantity');
    if (rawIntent['referencePriceMinorUnits'] !== null) {
        requirePositiveInteger(
            rawIntent['referencePriceMinorUnits'],
            'Paper risk order reference price',
        );
    }
    const checkedLimits = limits === undefined ? undefined : validatePaperRiskLimits(limits);
    const projection = project(state, intent);
    const orderValueMinorUnits =
        intent.referencePriceMinorUnits === null
            ? null
            : intent.quantity * intent.referencePriceMinorUnits;
    const breaches: PaperRiskBreach[] = [];
    if (state.tradingState === 'kill-switch') {
        breaches.push({
            code: 'kill-switch-active',
            detail: 'The paper kill switch is active: every new paper order is refused until it is explicitly reset.',
            instrumentId: intent.instrumentId,
            limitMinorUnits: null,
            observedMinorUnits: orderValueMinorUnits,
        });
    } else if (state.tradingState === 'paused' && intent.side === 'buy') {
        breaches.push({
            code: 'trading-paused',
            detail: 'Paper trading is paused: new buys are refused; sells and cancellations remain allowed.',
            instrumentId: intent.instrumentId,
            limitMinorUnits: null,
            observedMinorUnits: orderValueMinorUnits,
        });
    }
    if (checkedLimits !== undefined) {
        if (checkedLimits.maxOrderValueMinorUnits !== undefined) {
            if (orderValueMinorUnits === null) {
                breaches.push({
                    code: 'risk-state-unavailable',
                    detail: 'A maximum order value is configured but this order has no evidenced reference price, so its value cannot be measured; the order fails closed.',
                    instrumentId: intent.instrumentId,
                    limitMinorUnits: checkedLimits.maxOrderValueMinorUnits,
                    observedMinorUnits: null,
                });
            } else if (orderValueMinorUnits > checkedLimits.maxOrderValueMinorUnits) {
                breaches.push({
                    code: 'order-value-limit',
                    detail:
                        `Order reference value ${String(orderValueMinorUnits)} minor units exceeds the configured maximum order value ` +
                        `${String(checkedLimits.maxOrderValueMinorUnits)} minor units.`,
                    instrumentId: intent.instrumentId,
                    limitMinorUnits: checkedLimits.maxOrderValueMinorUnits,
                    observedMinorUnits: orderValueMinorUnits,
                });
            }
        }
        if (
            checkedLimits.maxOpenOrders !== undefined &&
            state.openOrders.length + 1 > checkedLimits.maxOpenOrders
        ) {
            breaches.push({
                code: 'max-open-orders',
                detail:
                    `Accepting this order would leave ${String(state.openOrders.length + 1)} open paper orders, above the configured maximum ` +
                    `${String(checkedLimits.maxOpenOrders)}.`,
                instrumentId: intent.instrumentId,
                limitMinorUnits: null,
                observedMinorUnits: null,
            });
        }
        if (intent.side === 'buy') {
            breaches.push(
                ...exposureBreaches(checkedLimits, state, projection, intent.instrumentId),
            );
            if (
                checkedLimits.maxOpenPositions !== undefined &&
                projection.openPositions > checkedLimits.maxOpenPositions
            ) {
                breaches.push({
                    code: 'max-open-positions',
                    detail:
                        `Accepting this buy would leave ${String(projection.openPositions)} projected open positions, above the configured maximum ` +
                        `${String(checkedLimits.maxOpenPositions)}.`,
                    instrumentId: intent.instrumentId,
                    limitMinorUnits: null,
                    observedMinorUnits: null,
                });
            }
            breaches.push(...dailyLossBreaches(checkedLimits, state));
            if (orderValueMinorUnits !== null) {
                let pendingBuyValueMinorUnits = 0;
                let pendingSellValueMinorUnits = 0;
                let pendingUnpriced = false;
                for (const order of state.openOrders) {
                    if (order.referencePriceMinorUnits === null) {
                        pendingUnpriced = true;
                        continue;
                    }
                    const value = order.quantity * order.referencePriceMinorUnits;
                    if (order.side === 'buy') {
                        pendingBuyValueMinorUnits += value;
                    } else {
                        pendingSellValueMinorUnits += value;
                    }
                }
                const availableCashMinorUnits =
                    state.cashMinorUnits - pendingBuyValueMinorUnits;
                if (pendingUnpriced) {
                    breaches.push({
                        code: 'risk-state-unavailable',
                        detail: 'OD-06 A: unpriced pending order prevents verifying cash. Pending sales are contingent.',
                        instrumentId: intent.instrumentId,
                        limitMinorUnits: null,
                        observedMinorUnits: null,
                    });
                } else if (orderValueMinorUnits > availableCashMinorUnits) {
                    breaches.push({
                        code: 'insufficient-cash',
                        detail:
                            `Order reference value ${String(orderValueMinorUnits)} minor units exceeds available virtual cash ` +
                            `${String(availableCashMinorUnits)} minor units (cash ${String(state.cashMinorUnits)} excluding contingent pending sells ` +
                            `${String(pendingSellValueMinorUnits)} minus pending buys ${String(pendingBuyValueMinorUnits)} minor units) ` +
                            'at reference prices; the fill price may differ, so this is a pre-trade guard, not a fill guarantee.',
                        instrumentId: intent.instrumentId,
                        limitMinorUnits: availableCashMinorUnits,
                        observedMinorUnits: orderValueMinorUnits,
                    });
                }
            }
        } else {
            const heldQuantity =
                state.positions.find((position) => position.instrumentId === intent.instrumentId)
                    ?.quantity ?? 0;
            const openSellQuantity = state.openOrders
                .filter(
                    (order) => order.instrumentId === intent.instrumentId && order.side === 'sell',
                )
                .reduce((sum, order) => sum + order.quantity, 0);
            const openBuyQuantity = state.openOrders
                .filter(
                    (order) => order.instrumentId === intent.instrumentId && order.side === 'buy',
                )
                .reduce((sum, order) => sum + order.quantity, 0);
            const sellableQuantity = heldQuantity + openBuyQuantity - openSellQuantity;
            if (intent.quantity > sellableQuantity) {
                breaches.push({
                    code: 'sell-exceeds-holdings',
                    detail:
                        `Sell quantity ${String(intent.quantity)} exceeds the projected sellable quantity ${String(Math.max(0, sellableQuantity))} ` +
                        `for ${intent.instrumentId} (held ${String(heldQuantity)} plus open buys ${String(openBuyQuantity)} minus open sells ` +
                        `${String(openSellQuantity)}); short positions are never opened.`,
                    instrumentId: intent.instrumentId,
                    limitMinorUnits: null,
                    observedMinorUnits: orderValueMinorUnits,
                });
            }
        }
    }
    return {
        allowed: breaches.length === 0,
        breaches,
        orderValueMinorUnits,
        projectedPerSymbolValueMinorUnits:
            projection.valueByInstrument.get(intent.instrumentId) ?? null,
        projectedTotalExposureMinorUnits: projection.totalValueMinorUnits,
        projectedOpenPositions: projection.openPositions,
    };
}

/**
 * Assess an account at rest: exposure, concentration, pending order
 * value, daily P&L and drawdown, plus every configured limit the
 * current state already breaches (exposure limits are assessed on
 * the projection including open orders, so a pending buy that
 * would breach a cap alerts before it settles). Figures that
 * cannot be measured are null, never estimated.
 */
export function assessPaperRisk(
    limits: PaperRiskLimits | undefined,
    state: PaperRiskAccountState,
): PaperRiskAssessment {
    validateState(state);
    const checkedLimits = limits === undefined ? undefined : validatePaperRiskLimits(limits);
    const holdingsValueMinorUnits = state.portfolioValueMinorUnits - state.cashMinorUnits;
    const largest = [...state.positions].sort((a, b) => {
        if (a.valueMinorUnits !== b.valueMinorUnits) {
            return b.valueMinorUnits - a.valueMinorUnits;
        }
        return a.instrumentId < b.instrumentId ? -1 : 1;
    })[0];
    let pendingBuyValueMinorUnits: number | null = 0;
    let pendingSellValueMinorUnits: number | null = 0;
    for (const order of state.openOrders) {
        if (order.referencePriceMinorUnits === null) {
            if (order.side === 'buy') {
                pendingBuyValueMinorUnits = null;
            } else {
                pendingSellValueMinorUnits = null;
            }
            continue;
        }
        const value = order.quantity * order.referencePriceMinorUnits;
        if (order.side === 'buy' && pendingBuyValueMinorUnits !== null) {
            pendingBuyValueMinorUnits += value;
        }
        if (order.side === 'sell' && pendingSellValueMinorUnits !== null) {
            pendingSellValueMinorUnits += value;
        }
    }
    const projection = project(state, null);
    const breaches: PaperRiskBreach[] = [];
    if (checkedLimits !== undefined) {
        breaches.push(...exposureBreaches(checkedLimits, state, projection, null));
        if (
            checkedLimits.maxOpenPositions !== undefined &&
            projection.openPositions > checkedLimits.maxOpenPositions
        ) {
            breaches.push({
                code: 'max-open-positions',
                detail:
                    `Projected open positions ${String(projection.openPositions)} exceed the configured maximum ` +
                    `${String(checkedLimits.maxOpenPositions)}.`,
                instrumentId: null,
                limitMinorUnits: null,
                observedMinorUnits: null,
            });
        }
        if (
            checkedLimits.maxOpenOrders !== undefined &&
            state.openOrders.length > checkedLimits.maxOpenOrders
        ) {
            breaches.push({
                code: 'max-open-orders',
                detail:
                    `Open paper orders ${String(state.openOrders.length)} exceed the configured maximum ` +
                    `${String(checkedLimits.maxOpenOrders)}.`,
                instrumentId: null,
                limitMinorUnits: null,
                observedMinorUnits: null,
            });
        }
        breaches.push(...dailyLossBreaches(checkedLimits, state));
    }
    return {
        tradingState: state.tradingState,
        cashMinorUnits: state.cashMinorUnits,
        portfolioValueMinorUnits: state.portfolioValueMinorUnits,
        holdingsValueMinorUnits,
        exposureFractionBps:
            state.portfolioValueMinorUnits > 0
                ? bpsOf(holdingsValueMinorUnits, state.portfolioValueMinorUnits)
                : null,
        largestPositionInstrumentId: largest?.instrumentId ?? null,
        largestPositionValueMinorUnits: largest?.valueMinorUnits ?? 0,
        largestPositionFractionBps:
            largest !== undefined && state.portfolioValueMinorUnits > 0
                ? bpsOf(largest.valueMinorUnits, state.portfolioValueMinorUnits)
                : null,
        openPositionCount: state.positions.length,
        openOrderCount: state.openOrders.length,
        pendingBuyValueMinorUnits,
        pendingSellValueMinorUnits,
        buyingPowerPolicy: 'settled-cash-v1',
        contingentProceedsMinorUnits: pendingSellValueMinorUnits,
        projectedExposureMinorUnits: projection.totalValueMinorUnits,
        dailyPnlMinorUnits:
            state.dayStartValueMinorUnits === null
                ? null
                : state.portfolioValueMinorUnits - state.dayStartValueMinorUnits,
        drawdownMinorUnits:
            state.peakValueMinorUnits === null
                ? null
                : Math.max(0, state.peakValueMinorUnits - state.portfolioValueMinorUnits),
        drawdownBps:
            state.peakValueMinorUnits === null
                ? null
                : bpsOf(
                      Math.max(0, state.peakValueMinorUnits - state.portfolioValueMinorUnits),
                      state.peakValueMinorUnits,
                  ),
        breaches,
    };
}
