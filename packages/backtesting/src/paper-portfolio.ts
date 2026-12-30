import { analyzeInvestmentDrawdownMath } from '@pfo/calculators';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    IsoTimestamp,
} from './contracts.js';
import type {
    CorporateActionAdjustmentPolicies,
    CorporateActionAdjustmentRecord,
} from './corporate-action-adjustments.js';
import { resolveCorporateActionAdjustments } from './corporate-action-adjustments.js';
import type { DecisionTimeView } from './decision-time-projection.js';
import { projectDecisionView } from './decision-time-projection.js';
import type { SimulationMetricsConfiguration } from './benchmark-metrics.js';
import { validateMetricsConfiguration } from './benchmark-metrics.js';
import type { SimulationQuantityPolicies } from './quantity-policies.js';
import { resolveSimulationQuantityPolicies } from './quantity-policies.js';
import type {
    SimulationExecutionAssumptions,
    SimulationOrderIntent,
    SimulationOrderResult,
    SimulationRunResult,
    SimulationStrategy,
} from './simulation.js';
import {
    runSimulation,
    SIMULATION_ENGINE_VERSION,
    SIMULATION_EXECUTION_TIMING,
} from './simulation.js';
import type { CashAdjustedValuationBreakdown } from './terminal-valuation.js';
import { buildCashAdjustedValuationBreakdown } from './terminal-valuation.js';
import type {
    PaperRiskAccountState,
    PaperRiskAssessment,
    PaperRiskLimits,
    PaperTradingState,
} from './paper-risk.js';
import {
    assessPaperRisk,
    evaluatePaperPreTradeRisk,
    validatePaperRiskLimits,
} from './paper-risk.js';
import { validateBacktestRunConfiguration } from './validation.js';
import type { BacktestStrategyDescriptor } from './contracts.js';
import type { StrategyDefinition } from './strategy-definition.js';
import {
    compileStrategyDefinition,
    describeStrategyDefinition,
    strategyDescriptorForDefinition,
    validateStrategyDefinition,
} from './strategy-definition.js';

/**
 * Isolated paper portfolio (IPM-08.5) with paper reporting (IPM-08.6).
 *
 * A paper portfolio is an in-memory simulated account that holds virtual
 * cash (integer paise, INR only) and virtual positions. It NEVER touches
 * the real household ledger: this module imports nothing from any ledger,
 * account, transaction, FIFO-lot, cash or valuation collection, takes no
 * ledger reference in any input (unknown configuration keys are rejected
 * fail-closed), and keeps its own cash, lots and event history in private
 * in-memory state only. There is no broker connection, no live order
 * routing, no market-data fetch and no persistence: discarding the
 * `PaperPortfolio` object discards the paper account.
 *
 * Execution is NOT re-implemented here. Every fill is produced by the
 * deterministic next-bar-open simulator (`runSimulation`, engine
 * `simulation-v2-next-bar-open`) over the TIME-007/UNI-007
 * decision-time projection:
 *
 * - The caller places orders against configured decision times. A paper
 *   order is an intent for one decision time.
 * - `advanceTo(target)` replays `runSimulation()` from scratch over the
 *   configured decision times at or before `target`, with an internal
 *   scripted strategy that returns exactly the non-cancelled paper
 *   orders placed at each decision time, in placement order. The replay
 *   is pure (inputs are never mutated) and deterministic, so re-running
 *   it after placing or cancelling an order can only change outcomes
 *   the paper rules allow to change (see cancellation below).
 * - A fill therefore executes at the open of the next eligible trading
 *   session after its decision time, per the configured calendar, with
 *   the configured costs and slippage, partial fills, volume caps and
 *   lot/tick rules exactly as the simulator enforces them. Insufficient
 *   virtual cash or holdings, non-membership, missing fill bars and
 *   corporate-action exclusions are all modelled by the simulator and
 *   surface here as rejected / partially-filled / expired outcomes with
 *   the simulator's reasons — this layer adds no second execution
 *   model and never overrides a simulator outcome.
 *
 * Paper time and cancellation. Paper time is `settledThrough`, advanced
 * only by `advanceTo()`: there is no clock, so a replay is the only
 * thing that moves paper time. An order's fill is *determined* when its
 * fill session opens (or at placement, for placement rejections such as
 * no next session / no fill bar / non-member / lot rejection). An order
 * is open — and therefore cancellable — until its outcome is
 * determined. `advanceTo(target)` applies only fills whose session
 * opened at or before `target`; a fill the simulator already computed
 * for the latest included decision, whose session has not yet opened,
 * stays pending and is NOT reflected in cash, holdings or P&L until a
 * later advance reaches its session open. Cancelling such an order
 * removes it from every later replay, so it can never fill. Placing an
 * order whose fill session has already opened is rejected: a backdated
 * order would be priced with knowledge of its fill.
 *
 * Money. All cash accounting is integer paise (INR only). The paper
 * layer adds exactly one cash movement on top of the simulator: the
 * explicitly configured transaction tax (see
 * `PaperTransactionTaxConfiguration`), charged per applied fill on the
 * filled gross only, rounded half-up to whole paise. If that tax would
 * take paper cash negative, the advance fails closed (no state is
 * committed) rather than recording a negative balance.
 *
 * Cash management and income (cycle 4). Every cash movement is
 * recorded in an explicit cash-movement ledger (`getCashMovements()`,
 * `cashMovements` in the report): the initial virtual capital, one
 * signed movement per applied fill (simulator net cash minus the
 * transaction tax), and one movement per dividend cash credit. The
 * ledger reconciles exactly: the movements sum to virtual cash, each
 * movement carries the running cash balance after it, and paper cash
 * is cross-checked against the simulator's own per-decision cash at
 * every replayed decision (simulator cash minus cumulative
 * transaction tax); a mismatch fails the advance closed rather than
 * recording irreconcilable cash.
 *
 * Income is dividend income only, and only under the explicit CORP-008
 * opt-in (`corporateActionAdjustments.dividendCashCredit`, forwarded
 * to the simulator replay): when a dividend event becomes visible at
 * a decision while shares are held, the simulator credits cash by
 * holdings x the evidenced dividend per share, and the paper layer
 * records that credit as a structured income event
 * (`PaperIncomeEvent`), a `dividend-credited` event in the append-only
 * history, and a cash movement — never by recomputing the credit
 * itself, so the paper amount is always the simulator's evidenced
 * amount. A dividend visible while no shares are held credits zero:
 * it produces no income event and no cash movement, and is named in
 * the report limitations instead of being reported as income. Interest
 * income is always zero: no interest-bearing cash balance is modelled
 * and no interest rate is evidenced or assumed, so interest is never
 * estimated or accrued. Yields are cumulative over the paper window
 * (total income divided by initial capital, by current portfolio
 * value, or — per instrument — by that instrument's current cost
 * basis); they are never annualised, because annualising would assume
 * a holding period the paper window does not evidence. The P&L
 * identity therefore reads `portfolioValue - initialCapital =
 * realised + unrealised - totalFees - totalTaxes + totalIncome` in
 * integer paise.
 *
 * No deposits or withdrawals. The paper portfolio offers no API to
 * add or remove virtual cash after creation: an external cash flow
 * the simulator never saw would silently break fill affordability
 * (the simulator decides fills against its own cash), so a cash flow
 * that cannot be replayed is refused rather than recorded. Changing
 * virtual capital means creating a new paper account. Likewise a
 * split restatement (CORP-007) that would restate a held position is
 * refused at advance time: the paper layer keeps FIFO lots from fills
 * only and cannot represent a restated holding, so a restatement of
 * a non-zero holding fails closed instead of reporting wrong
 * positions; a split applied while nothing is held is a no-op and is
 * allowed.
 *
 * Cost basis and P&L. Each buy fill creates one FIFO lot whose cost
 * basis is the executed (gross) fill price per share — fees,
 * commission and tax are NOT folded into basis; they are reported
 * separately and reduce cash. A sell consumes lots FIFO, so realised
 * P&L is gross-based and integer-exact: realised = sell gross minus
 * the consumed lots' gross cost. Unrealised P&L is holdings value
 * minus remaining lots' gross cost. The exact identity
 * `portfolioValue - initialCapital = realised + unrealised
 * - totalFees - totalTaxes` holds in integer paise (fees are the
 * fixed fee plus proportional commission on applied fills). Slippage
 * is already inside the executed price, so it is reported separately
 * and is not subtracted again.
 *
 * Valuation. Holdings are valued at the latest visible close in the
 * TIME-007 projection at the report time (`settledThrough`); a holding
 * with no visible bar is valued at its latest fill price and flagged
 * `valuedAtFillPrice`. A stale or later price is never substituted.
 * The portfolio value is therefore a hybrid cash-adjusted total
 * (ruling 1A): cash plus holdings under that methodology, labelled
 * `hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price`
 * in `valuationBreakdown` with the cash component disclosed
 * separately. It is not a verified market price.
 * Drawdown reuses `analyzeInvestmentDrawdownMath` over the
 * tax-adjusted per-decision paper valuation path.
 *
 * Reporting (IPM-08.6). `getReport()` returns virtual cash, positions,
 * value, realised/unrealised P&L, fees, taxes, slippage, the cash
 * movement ledger, dividend income events and yield reporting, order
 * and fill history, drawdown, XIRR and — only when an explicit metrics
 * configuration with a benchmark was supplied — benchmark comparison.
 * No benchmark, risk-free rate or trading-days-per-year is ever
 * defaulted; unrequested or uncomputable metrics are reported
 * unavailable with reasons. Risk metrics come from the replay's
 * simulator metrics, which are computed after all pending fills of
 * the replayed decisions settle; when a fill is still pending at the
 * report time the report says so (`metricsPendingFillNote`) instead
 * of silently presenting settled metrics as as-of metrics. XIRR is
 * the simulator's base money-weighted return (initial virtual
 * capital as the outflow at the run start, final portfolio value at
 * the last settled decision); before any decision has settled it is
 * unavailable with a reason, never zero-filled.
 *
 * Whole shares only. The paper portfolio does not support fractional
 * shares: a fractional-share opt-in in the quantity policies rejects
 * account creation. Fractional NSE equity trading is not an evidenced
 * market fact, and whole-share quantities keep every FIFO cost and
 * P&L figure integer-exact. Lot and tick rules still apply where the
 * caller configures them per instrument.
 *
 * Event history. Every state change appends one frozen event to an
 * append-only in-memory list (`account-created`, `order-placed`,
 * `order-cancelled`, `order-filled`, `order-partially-filled`,
 * `order-rejected`, `order-expired`, `dividend-credited`, and the
 * risk-control events below). There is no API to edit, delete or
 * reorder events. Event timestamps are paper times (decision or
 * fill times); `sequence` gives the call order.
 *
 * Pre-trade risk and trading controls (Mission R, Day 4). Optional
 * explicit `riskLimits` (see `./paper-risk.ts`) are checked before
 * an order is accepted, against the settled account state plus the
 * projection of already-open orders at their recorded reference
 * prices: maximum order value, per-symbol and total exposure (paise
 * and basis points of portfolio value), maximum open positions and
 * open orders, maximum daily loss versus the day-start valuation
 * and maximum drawdown from the recorded peak, plus available-cash
 * and sellable-quantity guards. A refused order is not booked; the
 * refusal is appended as an `order-risk-rejected` audit event naming
 * every breach, and `placeOrder` throws. With no limits configured
 * only the trading state gates placement, exactly as before.
 * `pauseTrading` refuses new buys (sells and cancellations remain
 * allowed), `activateKillSwitch` refuses every new order and
 * cancels every open order that can still be cancelled before its
 * fill session opens (orders whose fill session already opened are
 * reported, never silently rewritten), and each transition requires
 * an explicit reason and is audit-evented; a kill switch is cleared
 * only by `resetKillSwitch`, never by resume. After each advance
 * the account is assessed against the limits: newly breached limits
 * append `risk-breach` alert events (once per continuous breach),
 * and `autoPauseOnBreach` pauses new buys when an advance settles
 * into a breach. `getRiskAssessment()` exposes exposure,
 * concentration, pending order value, daily P&L and drawdown with
 * the current breaches. An optional `clientOrderId` makes placement
 * idempotent: the same id with the same order returns the existing
 * order without booking a duplicate, and the same id with a
 * different order is refused.
 */

/** Engine this paper portfolio delegates all execution to. */
export const PAPER_PORTFOLIO_ENGINE_VERSION = SIMULATION_ENGINE_VERSION;
export const PAPER_PORTFOLIO_EXECUTION_TIMING = SIMULATION_EXECUTION_TIMING;

const PAPER_PORTFOLIO_LIMITATIONS: readonly string[] = [
    'Paper portfolio (IPM-08.5/IPM-08.6): an isolated in-memory simulated account. No broker connection, no live order routing, no real market data, no household-ledger mutation. Discarding the PaperPortfolio object discards the paper account, its positions and its event history; nothing is persisted.',
    'Execution is delegated entirely to runSimulation() (engine simulation-v2-next-bar-open) over the TIME-007/UNI-007 decision-time projection: fills execute at the open of the next eligible trading session after the decision time, per the configured calendar. No same-bar execution, no limit/stop orders, no order-book depth, price impact or queue priority.',
    'Transaction tax is the explicitly configured per-fill basis-points charge on filled gross value only (buy and sell rates configured separately, explicit zero allowed). No capital-gains tax, stamp duty, STT schedule, GST, exchange charge or broker schedule is modelled: no Indian tax rate is hardcoded or assumed, and a caller that needs a different tax must encode it in these two rates. Realised P&L is reported gross of fees and taxes; fees and taxes are reported separately.',
    'Whole shares only: fractional shares are rejected at account creation, so every quantity, FIFO cost and P&L figure is integer-exact in paise. Lot and tick rules apply only where the caller configures them per instrument; no NSE lot size or tick size is hardcoded or assumed. Short positions are rejected, always: a sell fills only settled holdings.',
    "Valuation methodology 'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price' (ruling 1A): portfolio value is virtual cash plus holdings valued at the latest visible close in the decision-time projection at the report time, or the latest fill price when no bar is visible (flagged valuedAtFillPrice). The cash component is disclosed separately from holdings in valuationBreakdown. This cash-adjusted total is not a verified market price and must not be presented as one. A stale or later price is never substituted. Drawdown is computed over the tax-adjusted per-decision paper valuation path with analyzeInvestmentDrawdownMath; it is unavailable with a reason when fewer than two valuations exist or a valuation is non-positive.",
    'Cash movements are recorded in an explicit ledger (initial capital, one signed movement per applied fill, one per dividend credit) that sums exactly to virtual cash with a running balance after every movement; paper cash is cross-checked against the simulator per-decision cash (minus cumulative transaction tax) at every replayed decision and a mismatch fails the advance closed. There is no deposit or withdrawal API: virtual capital is fixed at creation, because a cash flow the simulator never saw would silently break fill affordability.',
    'Income is dividend income only, under the explicit CORP-008 dividend-cash-credit opt-in forwarded to the simulator replay. A dividend credits cash by holdings x the evidenced dividend per share at the first decision where the event is visible; the paper layer records the simulator amount as a structured income event, a dividend-credited history event and a cash movement, and never recomputes it. A dividend visible while no shares are held credits zero and is named in the limitations, never reported as income. Interest income is always zero: no interest-bearing cash balance is modelled and no rate is evidenced or assumed. Yields are cumulative over the paper window (income divided by initial capital, current portfolio value, or per-instrument current cost basis) and are never annualised.',
    'Split restatement (CORP-007) is not represented in paper holdings: the paper layer keeps FIFO lots from fills only, so a split that would restate a non-zero holding fails the advance closed instead of reporting wrong positions. A split applied while nothing is held is a no-op.',
    'Benchmark comparison, volatility, Sharpe, Sortino and turnover are reported only under an explicit SimulationMetricsConfiguration; no benchmark, risk-free rate, minimum acceptable return or trading-days-per-year is ever defaulted. Those metrics are the simulator replay metrics for the replayed decisions, computed after all pending fills of those decisions settle.',
    'Separation: the paper account, its cash, lots, orders, fills and events live only in this object. No real investment account, transaction, FIFO lot, cash balance or valuation is read or written. The paper account id is unrelated to any real account id, and paper activity cannot reference a real account.',
    'Pre-trade risk limits are explicit caller choices checked at reference prices (latest visible close at the decision time, or latest fill price) against the settled state plus open orders; a reference price is not a fill-price guarantee and the simulator next-bar-open fill, with its partial-fill rules, remains authoritative. Daily loss is measured versus the last valuation before the current UTC day (initial capital on the first day) and drawdown versus the highest recorded valuation on the tax-adjusted valuation path. Pausing refuses new buys only; the kill switch refuses every new order and cancels open orders whose fill session has not opened. Neither control can rewrite a fill whose session already opened.',
];

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
}

/** Convert a major-unit amount to integer minor units (paise); reject amounts not representable in whole paise. */
function toMinorUnits(amount: number, label: string): number {
    if (!Number.isFinite(amount)) {
        throw new RangeError(`${label} must be a finite amount.`);
    }
    const minor = Math.round(amount * 100);
    if (Math.abs(amount * 100 - minor) > 1e-6) {
        throw new RangeError(`${label} is not representable in whole minor units (paise).`);
    }
    if (!Number.isSafeInteger(minor)) {
        throw new RangeError(`${label} exceeds the supported minor-unit range.`);
    }
    return minor;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function latestVisibleBar(
    view: DecisionTimeView,
    instrumentId: string,
): BacktestBarObservation | undefined {
    const bars = view.bars.filter((bar) => bar.instrumentId === instrumentId);
    if (bars.length === 0) {
        return undefined;
    }
    return [...bars].sort((a, b) => {
        if (a.endAt !== b.endAt) {
            return a.endAt < b.endAt ? 1 : -1;
        }
        return a.startAt < b.startAt ? 1 : -1;
    })[0];
}

/**
 * Explicit transaction-tax configuration. Both rates are required —
 * an absent rate is rejected, an explicit zero is allowed — and both
 * are basis points on the filled gross value of a fill (buy rate on
 * buys, sell rate on sells). The rates are caller-supplied: no Indian
 * STT, stamp-duty or capital-gains rate is evidenced in this
 * repository, so none is hardcoded or assumed. `description` names the
 * rule the caller encoded (for example 'Caller-encoded 10 bps sell-side
 * transaction tax; no capital-gains tax modelled'); it implies no rate.
 */
export interface PaperTransactionTaxConfiguration {
    readonly buyBasisPoints: number;
    readonly sellBasisPoints: number;
    readonly description: string;
}

export interface PaperPortfolioConfiguration {
    /** Paper-account id. Unrelated to any real investment account id; must be a non-empty string. */
    readonly paperAccountId: string;
    /** Explicit initial virtual capital, in integer paise (INR). Must equal runConfiguration.initialCapital. */
    readonly initialCapitalMinorUnits: number;
    /** The backtest run configuration the replay uses (strategy descriptor, execution policy, calendar, currency). */
    readonly runConfiguration: BacktestRunConfiguration;
    /** Datasets, universe, calendar and corporate-action evidence the replay uses. */
    readonly context: BacktestRunValidationContext;
    /** Strictly increasing decision times, each within the run window. Paper orders may only be placed at these times. */
    readonly decisionTimes: readonly IsoTimestamp[];
    /** Explicit execution assumptions (fixed fee, commission, slippage). Every field is required; zero is never assumed. */
    readonly executionAssumptions: SimulationExecutionAssumptions;
    /** Explicit transaction-tax configuration (both rates required; explicit zero allowed). */
    readonly taxConfiguration: PaperTransactionTaxConfiguration;
    /** Optional lot/tick policies (fractional shares rejected; see module docs). */
    readonly quantityPolicies?: SimulationQuantityPolicies;
    /**
     * Optional corporate-action adjustment opt-ins (CORP-007–CORP-008),
     * forwarded to the simulator replay. Dividend cash credit
     * (`dividendCashCredit`) is the only income source: when enabled,
     * dividends held through credit cash and are tracked as income
     * events. Split restatement (`splitRestatement`) is validated at
     * creation but a split that would restate a held position fails
     * the advance closed (paper holdings are kept from fills only).
     * Both are disabled by default; enabling either is a labelled
     * caller assumption. An opt-in enabled under a `reject-any-action`
     * corporate-action policy rejects account creation.
     */
    readonly corporateActionAdjustments?: CorporateActionAdjustmentPolicies;
    /** Optional explicit metrics configuration (benchmark only when supplied here; never defaulted). */
    readonly metricsConfiguration?: SimulationMetricsConfiguration;
    /**
     * Optional explicit pre-trade risk limits (see `./paper-risk.ts`).
     * Absent means no value/count/loss cap is applied and placement
     * behaves exactly as before; a configured cap whose inputs
     * cannot be measured fails closed for buys.
     */
    readonly riskLimits?: PaperRiskLimits;
}

export interface PaperOrderInput {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly quantity: number;
    /** The decision time this order is placed at; must be one of the configured decision times. */
    readonly placedAt: IsoTimestamp;
    /**
     * Optional caller idempotency key. Re-placing the same
     * clientOrderId with the identical order returns the existing
     * order instead of booking a duplicate; reusing it for a
     * different order is refused.
     */
    readonly clientOrderId?: string;
}

/** Trading-control state of a paper account, with the audit reason for the last transition. */
export interface PaperTradingControlState {
    readonly tradingState: PaperTradingState;
    /** Paper time of the last transition; null while the account has never left `active`. */
    readonly changedAt: IsoTimestamp | null;
    readonly reason: string | null;
}

/** Result of activating the kill switch: what was cancelled and what could no longer be cancelled. */
export interface PaperKillSwitchResult extends PaperTradingControlState {
    readonly cancelledOrderIds: readonly string[];
    /** Open orders whose fill session already opened; they settle on the next advance and are never rewritten. */
    readonly uncancellableOrderIds: readonly string[];
}

export interface PaperStrategySignalResult {
    readonly strategy: BacktestStrategyDescriptor;
    readonly description: string;
    readonly decisionAt: IsoTimestamp;
    /** Intents the compiled definition emitted from the decision-time projection only. */
    readonly intents: readonly SimulationOrderIntent[];
    /** Paper orders booked (or idempotently returned) for those intents. */
    readonly orders: readonly PaperOrder[];
    /** Intents refused by pre-trade risk / trading controls, with the refusal detail. No order was booked for these. */
    readonly rejectedIntents: ReadonlyArray<{
        readonly intent: SimulationOrderIntent;
        readonly detail: string;
    }>;
    readonly limitations: readonly string[];
}

export type PaperOrderStatus =
    'open' | 'filled' | 'partially-filled' | 'rejected' | 'expired' | 'cancelled';

export interface PaperOrder {
    readonly id: string;
    /** Caller idempotency key supplied at placement; null when none was supplied. */
    readonly clientOrderId: string | null;
    /**
     * Evidenced reference price recorded at placement for pre-trade
     * risk (latest visible close at the decision time, or latest
     * fill price); null when no evidenced price existed. It is not
     * the fill price.
     */
    readonly referencePriceMinorUnits: number | null;
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly requestedQuantity: number;
    readonly placedAt: IsoTimestamp;
    readonly status: PaperOrderStatus;
    readonly cancelledAt: IsoTimestamp | null;
    readonly filledQuantity: number;
    readonly shortfallQuantity: number;
    readonly shortfallReasons: readonly string[];
    /** Fill session open; null when nothing filled. */
    readonly executionAt: IsoTimestamp | null;
    readonly executedPriceMinorUnits: number | null;
    readonly grossMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    readonly slippageMinorUnits: number;
    /** Transaction tax charged on this fill (0 when nothing filled). */
    readonly taxMinorUnits: number;
    /** Simulator net cash movement (before tax): negative for a buy, positive for a sell. */
    readonly netCashMinorUnits: number;
    /** Paper net cash movement (simulator net cash minus tax). */
    readonly paperNetCashMinorUnits: number;
}

export interface PaperFill {
    readonly orderId: string;
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly filledQuantity: number;
    readonly executionAt: IsoTimestamp;
    readonly executedPriceMinorUnits: number;
    readonly grossMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    readonly slippageMinorUnits: number;
    readonly taxMinorUnits: number;
    readonly paperNetCashMinorUnits: number;
}

export interface PaperPosition {
    readonly instrumentId: string;
    readonly quantity: number;
    /** Gross cost basis: sum over FIFO lots of quantity x executed (gross) fill price. Fees, commission and tax excluded. */
    readonly costBasisMinorUnits: number;
    readonly currentPriceMinorUnits: number;
    /** True when no visible bar existed at the report time and the latest fill price was used instead. */
    readonly valuedAtFillPrice: boolean;
    readonly valueMinorUnits: number;
    readonly unrealizedPnlMinorUnits: number;
}

/**
 * One dividend cash credit applied to the paper account (CORP-008).
 * The amount is the simulator's evidenced credit — holdings held at
 * the credit decision multiplied by the evidenced dividend per share
 * — recorded here, never recomputed by the paper layer. `appliedAt`
 * is the decision time where the event first became visible;
 * `effectiveAt` is the evidenced dividend effective time. A dividend
 * visible while no shares were held credits zero and produces no
 * `PaperIncomeEvent` (it is named in the report limitations instead).
 */
export interface PaperIncomeEvent {
    readonly eventId: string;
    readonly instrumentId: string;
    readonly type: 'dividend';
    readonly effectiveAt: IsoTimestamp;
    readonly appliedAt: IsoTimestamp;
    /** Shares held at the credit decision, as the simulator measured them. */
    readonly quantityShares: number;
    /** Evidenced dividend per share in minor units (paise). */
    readonly amountPerShareMinorUnits: number;
    /** Cash credited, in minor units (paise): quantityShares x amountPerShareMinorUnits. Always positive. */
    readonly amountMinorUnits: number;
    /** Paper cash after this credit. */
    readonly cashAfterMinorUnits: number;
}

/** One entry in the paper cash-movement ledger. Amounts are signed: negative for a buy fill's net cash, positive for a sell fill, a dividend credit and the initial capital. */
export interface PaperCashMovement {
    readonly sequence: number;
    /** Paper time of the movement: run start for initial capital, fill session open for a fill, credit decision for a dividend. */
    readonly at: IsoTimestamp;
    readonly kind: 'initial-capital' | 'fill' | 'dividend';
    readonly amountMinorUnits: number;
    /** Paper cash after this movement; the movements sum exactly to virtual cash. */
    readonly cashMinorUnitsAfter: number;
    /** The filled order, for a fill movement; null otherwise. */
    readonly orderId: string | null;
    /** The dividend event id, for a dividend movement; null otherwise. */
    readonly incomeEventId: string | null;
    readonly instrumentId: string | null;
    readonly detail: string;
}

/** Dividend income for one instrument, with its cumulative yield on current cost basis. */
export interface PaperInstrumentIncome {
    readonly instrumentId: string;
    readonly dividendIncomeMinorUnits: number;
    /** Always zero: no interest-bearing cash balance is modelled and no interest rate is evidenced. */
    readonly interestIncomeMinorUnits: number;
    readonly totalIncomeMinorUnits: number;
    /** Cumulative dividend income divided by the instrument's current cost basis; null with a reason when no position is currently held. Never annualised. */
    readonly dividendYieldOnCost: number | null;
    readonly dividendYieldOnCostUnavailableReason: string | null;
}

export interface PaperPortfolioSnapshot {
    readonly paperAccountId: string;
    readonly currency: Currency;
    readonly asOf: IsoTimestamp;
    readonly initialCapitalMinorUnits: number;
    /** Virtual cash component of the portfolio value, disclosed separately (ruling 1A). */
    readonly cashMinorUnits: number;
    readonly positions: readonly PaperPosition[];
    /** Holdings component of the portfolio value (portfolio value minus cash). */
    readonly holdingsValueMinorUnits: number;
    /**
     * Hybrid cash-adjusted portfolio value (cash plus holdings at the
     * latest visible close, or latest fill price where no bar is
     * visible). Not a verified market price — see `valuationBreakdown`.
     */
    readonly portfolioValueMinorUnits: number;
    /** Methodology label + cash/holdings breakdown of the portfolio value. */
    readonly valuationBreakdown: CashAdjustedValuationBreakdown;
    readonly openOrderIds: readonly string[];
}

export type PaperPortfolioEventKind =
    | 'account-created'
    | 'order-placed'
    | 'order-cancelled'
    | 'order-filled'
    | 'order-partially-filled'
    | 'order-rejected'
    | 'order-expired'
    | 'dividend-credited'
    | 'order-risk-rejected'
    | 'trading-paused'
    | 'trading-resumed'
    | 'kill-switch-activated'
    | 'kill-switch-reset'
    | 'risk-breach'
    | 'strategy-signals-evaluated';

export interface PaperPortfolioEvent {
    readonly sequence: number;
    readonly kind: PaperPortfolioEventKind;
    /** Paper time of the event (decision time, fill session open, or cancellation time). */
    readonly at: IsoTimestamp;
    readonly paperAccountId: string;
    readonly orderId: string | null;
    readonly instrumentId: string | null;
    readonly detail: string;
    readonly filledQuantity: number | null;
    readonly executedPriceMinorUnits: number | null;
    readonly grossMinorUnits: number | null;
    /** Fixed fee plus proportional commission for a fill; null for non-fill events. */
    readonly feesMinorUnits: number | null;
    readonly taxMinorUnits: number | null;
    /** Paper cash after this event's cash movement (unchanged for placed/cancelled/rejected/expired events). */
    readonly cashMinorUnitsAfter: number | null;
    /** Dividend cash credited, in minor units; non-null only for a `dividend-credited` event. */
    readonly incomeMinorUnits: number | null;
    /** Shares the dividend was paid on; non-null only for a `dividend-credited` event. */
    readonly incomeQuantityShares: number | null;
    /** Corporate-action event id of the dividend; non-null only for a `dividend-credited` event. */
    readonly incomeEventId: string | null;
}

export interface PaperPortfolioReport extends PaperPortfolioSnapshot {
    readonly engineVersion: string;
    readonly executionTiming: typeof SIMULATION_EXECUTION_TIMING;
    /** Gross-based realised P&L: sell gross minus consumed FIFO lots' gross cost. Fees and taxes excluded (reported separately). */
    readonly realizedPnlMinorUnits: number;
    readonly unrealizedPnlMinorUnits: number;
    /** Fixed fee plus proportional commission on applied fills. */
    readonly totalFeesMinorUnits: number;
    readonly totalTaxesMinorUnits: number;
    readonly totalSlippageMinorUnits: number;
    /** Fees plus taxes on applied fills. */
    readonly totalCostsMinorUnits: number;
    /** Dividend cash credited under the CORP-008 opt-in (integer paise); zero when the opt-in is disabled or no dividend was held through. */
    readonly totalDividendIncomeMinorUnits: number;
    /** Always zero: no interest-bearing cash balance is modelled and no interest rate is evidenced or assumed. */
    readonly totalInterestIncomeMinorUnits: number;
    /** Dividend plus interest income (integer paise). */
    readonly totalIncomeMinorUnits: number;
    /** Dividend cash credits applied, in application order; empty when none was credited. */
    readonly incomeEvents: readonly PaperIncomeEvent[];
    /** Income per instrument, one row per instrument with dividend income, sorted by instrumentId. */
    readonly incomeByInstrument: readonly PaperInstrumentIncome[];
    /** Every cash movement (initial capital, applied fills, dividend credits) in timeline order, with the running cash balance after each. The movements sum exactly to virtual cash. */
    readonly cashMovements: readonly PaperCashMovement[];
    /** Cumulative total income divided by initial virtual capital. Always available (initial capital is positive); zero when no income was credited. Never annualised. */
    readonly incomeYieldOnInitialCapital: number;
    /** Cumulative total income divided by current portfolio value; null with a reason when the portfolio value is zero. Never annualised. */
    readonly incomeYieldOnPortfolioValue: number | null;
    readonly incomeYieldOnPortfolioValueUnavailableReason: string | null;
    readonly totalReturn: number;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    readonly drawdownPeakAt: IsoTimestamp | null;
    readonly drawdownTroughAt: IsoTimestamp | null;
    readonly drawdownRecoveryAt: IsoTimestamp | null;
    /** Simulator base XIRR (initial capital outflow at the run start, final value at the last settled decision). Null with a reason before any decision settles or when the simulator cannot compute it. */
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    readonly volatility: number | null;
    readonly volatilityUnavailableReason: string | null;
    readonly sharpeRatio: number | null;
    readonly sharpeRatioUnavailableReason: string | null;
    readonly sortinoRatio: number | null;
    readonly sortinoRatioUnavailableReason: string | null;
    readonly turnover: number | null;
    readonly turnoverUnavailableReason: string | null;
    readonly benchmarkTotalReturn: number | null;
    readonly benchmarkTotalReturnUnavailableReason: string | null;
    readonly alphaVsBenchmark: number | null;
    readonly alphaVsBenchmarkUnavailableReason: string | null;
    readonly trackingError: number | null;
    readonly trackingErrorUnavailableReason: string | null;
    readonly informationRatio: number | null;
    readonly informationRatioUnavailableReason: string | null;
    /** Non-null when the latest replay settled a fill after the report time; the simulator metrics then reflect that settlement. */
    readonly metricsPendingFillNote: string | null;
    readonly orders: readonly PaperOrder[];
    readonly fills: readonly PaperFill[];
    readonly events: readonly PaperPortfolioEvent[];
    readonly limitations: readonly string[];
}

interface PaperOrderState {
    readonly id: string;
    readonly clientOrderId: string | null;
    readonly referencePriceMinorUnits: number | null;
    readonly sequence: number;
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly requestedQuantity: number;
    readonly placedAt: IsoTimestamp;
    cancelledAt: IsoTimestamp | null;
    status: PaperOrderStatus;
    outcome: SimulationOrderResult | null;
    outcomeDeterminedAt: IsoTimestamp | null;
    outcomeCashAfterMinorUnits: number | null;
    taxMinorUnits: number;
    outcomeEventEmitted: boolean;
    pendingOutcome: SimulationOrderResult | null;
}

interface PaperLotState {
    readonly instrumentId: string;
    quantity: number;
    readonly executedPriceMinorUnits: number;
}

interface PaperFillRecord extends PaperFill {
    readonly cashAfterMinorUnits: number;
}

interface PaperValuationPoint {
    readonly at: IsoTimestamp;
    readonly valueMinorUnits: number;
}

interface PaperTimelineEntry {
    readonly order: PaperOrderState;
    readonly derivation: OrderDerivation;
}

interface DerivedPaperState {
    readonly cashMinorUnits: number;
    readonly lots: readonly PaperLotState[];
    readonly realizedPnlMinorUnits: number;
    readonly totalFeesMinorUnits: number;
    readonly totalTaxesMinorUnits: number;
    readonly totalSlippageMinorUnits: number;
    readonly appliedFills: readonly PaperFillRecord[];
    readonly valuationPath: readonly PaperValuationPoint[];
    readonly positions: readonly PaperPosition[];
    readonly portfolioValueMinorUnits: number;
    readonly hasPendingOutcome: boolean;
    readonly incomeEvents: readonly PaperIncomeEvent[];
    /** Dividend records visible while no shares were held (zero credit): no income event and no cash movement, named in the report limitations. */
    readonly zeroHoldingDividends: readonly CorporateActionAdjustmentRecord[];
    readonly cashMovements: readonly PaperCashMovement[];
    readonly totalDividendIncomeMinorUnits: number;
    readonly incomeByInstrument: readonly PaperInstrumentIncome[];
    readonly incomeYieldOnInitialCapital: number;
    readonly incomeYieldOnPortfolioValue: number | null;
    readonly incomeYieldOnPortfolioValueUnavailableReason: string | null;
}

interface OrderDerivation {
    readonly status: PaperOrderStatus;
    readonly outcome: SimulationOrderResult | null;
    readonly outcomeDeterminedAt: IsoTimestamp | null;
    readonly outcomeCashAfterMinorUnits: number | null;
    readonly taxMinorUnits: number;
    readonly pendingOutcome: SimulationOrderResult | null;
    /** Timeline position for event emission; null when the outcome is not yet determined. */
    readonly sortTime: IsoTimestamp | null;
    readonly decisionIndex: number;
    readonly intentIndex: number;
}

interface DerivationResult {
    readonly state: DerivedPaperState;
    readonly derivations: ReadonlyMap<PaperOrderState, OrderDerivation>;
    /** Newly determined outcomes in determination order (for event emission). */
    readonly timeline: readonly PaperTimelineEntry[];
}

function validateExecutionAssumptions(
    assumptions: SimulationExecutionAssumptions,
    configuration: BacktestRunConfiguration,
): void {
    if (assumptions.fixedFeeMinorUnits === undefined) {
        throw new RangeError(
            'Execution assumptions must explicitly configure a fixed fee (including zero); no cost is assumed.',
        );
    }
    if (assumptions.proportionalCommissionBasisPoints === undefined) {
        throw new RangeError(
            'Execution assumptions must explicitly configure a proportional commission (including zero); no cost is assumed.',
        );
    }
    if (assumptions.slippageBasisPoints === undefined) {
        throw new RangeError(
            'Execution assumptions must explicitly configure slippage in basis points (including zero); no slippage is assumed.',
        );
    }
    if (
        !Number.isSafeInteger(assumptions.fixedFeeMinorUnits) ||
        assumptions.fixedFeeMinorUnits < 0
    ) {
        throw new RangeError('Fixed fee must be a non-negative integer number of minor units.');
    }
    if (
        !Number.isFinite(assumptions.proportionalCommissionBasisPoints) ||
        assumptions.proportionalCommissionBasisPoints < 0 ||
        assumptions.proportionalCommissionBasisPoints > 10_000
    ) {
        throw new RangeError(
            'Proportional commission must be between zero and 10000 basis points.',
        );
    }
    if (
        !Number.isFinite(assumptions.slippageBasisPoints) ||
        assumptions.slippageBasisPoints < 0 ||
        assumptions.slippageBasisPoints > 10_000
    ) {
        throw new RangeError('Slippage must be between zero and 10000 basis points.');
    }
    if (assumptions.slippageBasisPoints !== configuration.execution.slippageBasisPoints) {
        throw new RangeError(
            `Execution-assumption slippage (${String(assumptions.slippageBasisPoints)} bps) does not match the run configuration slippage ` +
                `(${String(configuration.execution.slippageBasisPoints)} bps); two slippage values would be ambiguous.`,
        );
    }
    if ((assumptions.partialFillPolicy as string) !== 'partial-fill') {
        throw new RangeError(
            'The only supported partial-fill policy is partial-fill: fill what cash, holdings and the volume cap allow and record the shortfall.',
        );
    }
}

function validateTaxConfiguration(value: unknown): PaperTransactionTaxConfiguration {
    if (!isRecord(value)) {
        throw new RangeError(
            'Transaction-tax configuration must be an object with explicit buy and sell basis-points rates (including zero).',
        );
    }
    rejectUnknownKeys(
        value,
        ['buyBasisPoints', 'sellBasisPoints', 'description'],
        'Transaction-tax configuration',
    );
    const buy = value['buyBasisPoints'];
    const sell = value['sellBasisPoints'];
    const description = value['description'];
    if (typeof buy !== 'number' || !Number.isFinite(buy) || buy < 0 || buy > 10_000) {
        throw new RangeError(
            'Transaction-tax buyBasisPoints must be explicitly configured between zero and 10000 basis points; no tax rate is assumed.',
        );
    }
    if (typeof sell !== 'number' || !Number.isFinite(sell) || sell < 0 || sell > 10_000) {
        throw new RangeError(
            'Transaction-tax sellBasisPoints must be explicitly configured between zero and 10000 basis points; no tax rate is assumed.',
        );
    }
    if (typeof description !== 'string' || description.trim() === '') {
        throw new RangeError(
            'Transaction-tax description must be a non-empty string naming the rule the caller encoded.',
        );
    }
    return { buyBasisPoints: buy, sellBasisPoints: sell, description };
}

/** An order rejected because no fill session exists is expired, not rejected at settlement. */
function isExpiryRejection(reasons: readonly string[]): boolean {
    const joined = reasons.join(' ');
    return /no next eligible trading session/i.test(joined) || /no fill bar/i.test(joined);
}

/**
 * Isolated paper portfolio. Create with `createPaperPortfolio()`; the
 * constructor validates the same configuration fail-closed.
 */
export class PaperPortfolio {
    private readonly paperAccountId: string;
    private readonly initialCapitalMinorUnits: number;
    private readonly runConfiguration: BacktestRunConfiguration;
    private readonly context: BacktestRunValidationContext;
    private readonly decisionTimes: readonly IsoTimestamp[];
    private readonly executionAssumptions: SimulationExecutionAssumptions;
    private readonly taxConfiguration: PaperTransactionTaxConfiguration;
    private readonly quantityPolicies: SimulationQuantityPolicies | undefined;
    private readonly corporateActionAdjustments: CorporateActionAdjustmentPolicies | undefined;
    private readonly dividendCashCreditEnabled: boolean;
    private readonly splitRestatementEnabled: boolean;
    private readonly metricsConfiguration: SimulationMetricsConfiguration | undefined;
    private readonly riskLimits: PaperRiskLimits | undefined;
    private tradingState: PaperTradingState = 'active';
    private tradingStateChangedAt: IsoTimestamp | null = null;
    private tradingStateReason: string | null = null;
    /** Breach keys (code + instrument) alerted and still breached; re-alerted only after clearing. */
    private readonly activeBreachKeys = new Set<string>();
    private readonly knownInstrumentIds: ReadonlySet<string>;
    private readonly allBars: readonly BacktestBarObservation[];
    private readonly maxAdvanceAt: IsoTimestamp;
    private settledThrough: IsoTimestamp;
    private readonly orders: PaperOrderState[] = [];
    private nextOrderSequence = 1;
    private readonly events: PaperPortfolioEvent[] = [];
    /** Corporate-action event ids whose dividend-credited history event was already emitted. */
    private readonly emittedIncomeEventIds = new Set<string>();
    private lastReplay: SimulationRunResult | null = null;
    private derived: DerivedPaperState;

    public constructor(configuration: PaperPortfolioConfiguration) {
        const rawConfiguration: unknown = configuration;
        if (!isRecord(rawConfiguration)) {
            throw new RangeError('Paper portfolio configuration must be an object.');
        }
        rejectUnknownKeys(
            rawConfiguration,
            [
                'paperAccountId',
                'initialCapitalMinorUnits',
                'runConfiguration',
                'context',
                'decisionTimes',
                'executionAssumptions',
                'taxConfiguration',
                'quantityPolicies',
                'corporateActionAdjustments',
                'metricsConfiguration',
                'riskLimits',
            ],
            'Paper portfolio configuration',
        );
        if (
            typeof configuration.paperAccountId !== 'string' ||
            configuration.paperAccountId.trim() === ''
        ) {
            throw new RangeError('Paper account id must be a non-empty string.');
        }
        if (
            !Number.isSafeInteger(configuration.initialCapitalMinorUnits) ||
            configuration.initialCapitalMinorUnits <= 0
        ) {
            throw new RangeError(
                'Initial virtual capital must be a positive safe integer number of minor units (paise).',
            );
        }
        if (!isRecord(configuration.runConfiguration) || !isRecord(configuration.context)) {
            throw new RangeError(
                'Paper portfolio configuration requires a run configuration and a validation context.',
            );
        }
        const runConfiguration = configuration.runConfiguration;
        const context = configuration.context;
        if (runConfiguration.currency !== Currency.INR) {
            throw new RangeError(
                'The paper portfolio supports INR only: paise are the documented minor unit and no other minor-unit scale is assumed.',
            );
        }
        const configuredCapitalMinorUnits = toMinorUnits(
            runConfiguration.initialCapital.amount,
            'Run configuration initial capital',
        );
        if (configuredCapitalMinorUnits !== configuration.initialCapitalMinorUnits) {
            throw new RangeError(
                `Initial virtual capital (${String(configuration.initialCapitalMinorUnits)} minor units) does not match the run configuration initial capital ` +
                    `(${String(configuredCapitalMinorUnits)} minor units); two capital figures would be ambiguous.`,
            );
        }
        if (runConfiguration.initialCapital.currency !== Currency.INR) {
            throw new RangeError('Run configuration initial capital must be INR.');
        }
        validateBacktestRunConfiguration(runConfiguration, context);
        // Validate the decision times through an unknown-typed local:
        // Array.isArray() would narrow configuration.decisionTimes to
        // any[] for the rest of this scope if applied to it directly.
        const rawDecisionTimes: unknown = configuration.decisionTimes;
        if (!Array.isArray(rawDecisionTimes) || rawDecisionTimes.length === 0) {
            throw new RangeError('A paper portfolio requires at least one decision time.');
        }
        let previous: IsoTimestamp | undefined;
        for (const time of configuration.decisionTimes) {
            requireTimestamp(time, 'Decision time');
            if (time < runConfiguration.startAt || time > runConfiguration.endAt) {
                throw new RangeError(
                    `Decision time ${time} is outside the run window ${runConfiguration.startAt} to ${runConfiguration.endAt}.`,
                );
            }
            if (previous !== undefined && time <= previous) {
                throw new RangeError('Decision times must be strictly increasing.');
            }
            previous = time;
        }
        validateExecutionAssumptions(configuration.executionAssumptions, runConfiguration);
        const taxConfiguration = validateTaxConfiguration(configuration.taxConfiguration);
        const knownInstrumentIds = new Set(
            context.datasets.map((dataset) => dataset.instrument.instrumentId),
        );
        const resolvedQuantityPolicies = resolveSimulationQuantityPolicies(
            configuration.quantityPolicies,
            knownInstrumentIds,
        );
        if (resolvedQuantityPolicies.fractionalSharesEnabled) {
            throw new RangeError(
                'The paper portfolio supports whole shares only: fractional shares are rejected at account creation, so every quantity, FIFO cost and P&L figure stays integer-exact in paise. ' +
                    'Fractional-share fills are not modelled here.',
            );
        }
        if (configuration.metricsConfiguration !== undefined) {
            validateMetricsConfiguration(configuration.metricsConfiguration, runConfiguration);
        }
        // Corporate-action adjustment opt-ins are validated fail-closed
        // at creation (unknown fields, and either opt-in under a
        // reject-any-action policy, reject here rather than at the
        // first advance), and forwarded unchanged to every replay.
        const resolvedAdjustments = resolveCorporateActionAdjustments(
            configuration.corporateActionAdjustments,
            runConfiguration.corporateActionPolicy,
        );

        this.paperAccountId = configuration.paperAccountId;
        this.initialCapitalMinorUnits = configuration.initialCapitalMinorUnits;
        this.runConfiguration = runConfiguration;
        this.context = context;
        this.decisionTimes = [...configuration.decisionTimes];
        this.executionAssumptions = configuration.executionAssumptions;
        this.taxConfiguration = taxConfiguration;
        this.quantityPolicies = configuration.quantityPolicies;
        this.corporateActionAdjustments = configuration.corporateActionAdjustments;
        this.dividendCashCreditEnabled = resolvedAdjustments.dividendCashCreditEnabled;
        this.splitRestatementEnabled = resolvedAdjustments.splitRestatementEnabled;
        this.metricsConfiguration = configuration.metricsConfiguration;
        this.riskLimits =
            configuration.riskLimits === undefined
                ? undefined
                : validatePaperRiskLimits(configuration.riskLimits);
        this.knownInstrumentIds = knownInstrumentIds;
        this.allBars = context.datasets.flatMap((dataset) => dataset.bars);
        const calendarEnds = [...context.calendar.coverage.expectedBarEndAt].sort();
        const lastCalendarEnd = calendarEnds[calendarEnds.length - 1];
        this.maxAdvanceAt =
            lastCalendarEnd !== undefined && lastCalendarEnd > runConfiguration.endAt
                ? lastCalendarEnd
                : runConfiguration.endAt;
        this.settledThrough = runConfiguration.startAt;
        this.derived = {
            cashMinorUnits: configuration.initialCapitalMinorUnits,
            lots: [],
            realizedPnlMinorUnits: 0,
            totalFeesMinorUnits: 0,
            totalTaxesMinorUnits: 0,
            totalSlippageMinorUnits: 0,
            appliedFills: [],
            valuationPath: [
                {
                    at: runConfiguration.startAt,
                    valueMinorUnits: configuration.initialCapitalMinorUnits,
                },
            ],
            positions: [],
            portfolioValueMinorUnits: configuration.initialCapitalMinorUnits,
            hasPendingOutcome: false,
            incomeEvents: [],
            zeroHoldingDividends: [],
            cashMovements: [
                {
                    sequence: 0,
                    at: runConfiguration.startAt,
                    kind: 'initial-capital',
                    amountMinorUnits: configuration.initialCapitalMinorUnits,
                    cashMinorUnitsAfter: configuration.initialCapitalMinorUnits,
                    orderId: null,
                    incomeEventId: null,
                    instrumentId: null,
                    detail: `Initial virtual capital ${String(configuration.initialCapitalMinorUnits)} minor units (INR) funded at account creation.`,
                },
            ],
            totalDividendIncomeMinorUnits: 0,
            incomeByInstrument: [],
            incomeYieldOnInitialCapital: 0,
            incomeYieldOnPortfolioValue: 0,
            incomeYieldOnPortfolioValueUnavailableReason: null,
        };
        this.appendEvent({
            kind: 'account-created',
            at: runConfiguration.startAt,
            orderId: null,
            instrumentId: null,
            detail:
                `Paper account ${configuration.paperAccountId} created with initial virtual capital ${String(configuration.initialCapitalMinorUnits)} minor units (INR). ` +
                'Isolated from every real investment account, transaction, FIFO lot, cash balance and valuation.',
            filledQuantity: null,
            executedPriceMinorUnits: null,
            grossMinorUnits: null,
            feesMinorUnits: null,
            taxMinorUnits: null,
            cashMinorUnitsAfter: configuration.initialCapitalMinorUnits,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
    }

    private appendEvent(event: Omit<PaperPortfolioEvent, 'sequence' | 'paperAccountId'>): void {
        const full: PaperPortfolioEvent = Object.freeze({
            ...event,
            sequence: this.events.length,
            paperAccountId: this.paperAccountId,
        });
        this.events.push(full);
    }

    /**
     * StartAt of the fill session for an order placed at `placedAt`:
     * the bar of the next calendar session after the decision, resolved
     * the same way the simulator resolves its fill bar (latest recorded
     * version within the cutoff). Null when no bar exists for that
     * session — the simulator will reject the order, so no timing gate
     * can be computed and the simulator remains authoritative.
     */
    private nextFillSessionOpen(instrumentId: string, placedAt: IsoTimestamp): IsoTimestamp | null {
        const calendarEnds = [...this.context.calendar.coverage.expectedBarEndAt].sort();
        for (const sessionEndAt of calendarEnds) {
            if (sessionEndAt <= placedAt) {
                continue;
            }
            // Mirror the simulator's fill-bar resolution exactly: only
            // versions recorded within the cutoff with availability
            // evidence, latest recordedAt then latest availableAt, and
            // a conflicting tie means the simulator rejects the order.
            const versions = this.allBars
                .filter(
                    (bar) =>
                        bar.instrumentId === instrumentId &&
                        bar.endAt === sessionEndAt &&
                        bar.recordedAt <= this.runConfiguration.recordedAtCutoff &&
                        bar.availableAt !== undefined,
                )
                .sort((a, b) => {
                    if (a.recordedAt !== b.recordedAt) {
                        return a.recordedAt < b.recordedAt ? 1 : -1;
                    }
                    return (a.availableAt ?? '') < (b.availableAt ?? '') ? 1 : -1;
                });
            const winner = versions[0];
            if (winner === undefined) {
                // No usable fill bar for the next session: the
                // simulator rejects the order, so there is no fill
                // session to gate placement or cancellation on.
                return null;
            }
            const tied = versions.filter(
                (bar) =>
                    bar.recordedAt === winner.recordedAt &&
                    (bar.availableAt ?? '') === (winner.availableAt ?? ''),
            );
            const fingerprints = new Set(
                tied.map((bar) =>
                    JSON.stringify([
                        bar.startAt,
                        bar.open,
                        bar.high,
                        bar.low,
                        bar.close,
                        bar.volume ?? null,
                        bar.adjustmentBasis,
                        bar.currency,
                    ]),
                ),
            );
            if (fingerprints.size > 1) {
                return null;
            }
            if (winner.startAt <= placedAt) {
                // This session had already opened when the order was
                // placed (a mid-session decision): its open is in the
                // past, so the simulator fills at the following
                // session. Gating on this session's open would refuse
                // placements and cancellations that are still before
                // the actual fill.
                continue;
            }
            return winner.startAt;
        }
        return null;
    }

    private publicOrder(order: PaperOrderState): PaperOrder {
        const outcome = order.outcome;
        const filledQuantity = outcome === null ? 0 : outcome.filledQuantity;
        const shortfallQuantity =
            outcome === null ? order.requestedQuantity : outcome.shortfallQuantity;
        const gross = outcome === null ? 0 : outcome.grossMinorUnits;
        const tax =
            order.status === 'filled' || order.status === 'partially-filled'
                ? order.taxMinorUnits
                : 0;
        const netCash = outcome === null ? 0 : outcome.netCashMinorUnits;
        return {
            id: order.id,
            clientOrderId: order.clientOrderId,
            referencePriceMinorUnits: order.referencePriceMinorUnits,
            instrumentId: order.instrumentId,
            side: order.side,
            requestedQuantity: order.requestedQuantity,
            placedAt: order.placedAt,
            status: order.status,
            cancelledAt: order.cancelledAt,
            filledQuantity,
            shortfallQuantity,
            shortfallReasons: outcome === null ? [] : [...outcome.shortfallReasons],
            executionAt: outcome === null ? null : outcome.executionAt,
            executedPriceMinorUnits: outcome === null ? null : outcome.executedPriceMinorUnits,
            grossMinorUnits: gross,
            fixedFeeMinorUnits: outcome === null ? 0 : outcome.fixedFeeMinorUnits,
            proportionalCommissionMinorUnits:
                outcome === null ? 0 : outcome.proportionalCommissionMinorUnits,
            slippageMinorUnits: outcome === null ? 0 : outcome.slippageMinorUnits,
            taxMinorUnits: tax,
            netCashMinorUnits: netCash,
            paperNetCashMinorUnits: netCash - tax,
        };
    }

    /**
     * Evidenced reference price for pre-trade risk at a decision
     * time: the latest visible close in the decision-time projection
     * at `placedAt`, else the latest applied fill price for the
     * instrument, else null. Never a later or stale-substituted
     * price, and never a forecast of the fill.
     */
    private referencePriceMinorUnits(instrumentId: string, placedAt: IsoTimestamp): number | null {
        const view = projectDecisionView({
            decisionAt: placedAt,
            recordedAtCutoff: this.runConfiguration.recordedAtCutoff,
            bars: this.allBars,
            memberships: this.context.universe.memberships,
            corporateActions: this.context.corporateActions ?? [],
            universePointInTimeComplete: this.context.universe.pointInTimeComplete,
            universeSelection: this.runConfiguration.universeSelection,
            survivorshipBiasAcknowledged: this.runConfiguration.survivorshipBiasAcknowledged,
        });
        const visibleBar = latestVisibleBar(view, instrumentId);
        if (visibleBar !== undefined) {
            return toMinorUnits(visibleBar.close, `Visible bar close for ${instrumentId}`);
        }
        const fills = this.derived.appliedFills.filter(
            (fill) => fill.instrumentId === instrumentId,
        );
        return fills[fills.length - 1]?.executedPriceMinorUnits ?? null;
    }

    /** Settled account state the risk layer decides against (open orders projected at reference prices). */
    private riskAccountState(): PaperRiskAccountState {
        const dayStartAt = `${this.settledThrough.slice(0, 10)}T00:00:00.000Z`;
        const beforeDay = this.derived.valuationPath.filter((point) => point.at < dayStartAt);
        const dayStartValueMinorUnits =
            beforeDay[beforeDay.length - 1]?.valueMinorUnits ??
            (this.runConfiguration.startAt.slice(0, 10) === this.settledThrough.slice(0, 10)
                ? this.initialCapitalMinorUnits
                : null);
        const peakValueMinorUnits = Math.max(
            this.derived.portfolioValueMinorUnits,
            ...this.derived.valuationPath.map((point) => point.valueMinorUnits),
        );
        return {
            tradingState: this.tradingState,
            cashMinorUnits: this.derived.cashMinorUnits,
            portfolioValueMinorUnits: this.derived.portfolioValueMinorUnits,
            positions: this.derived.positions.map((position) => ({
                instrumentId: position.instrumentId,
                quantity: position.quantity,
                valueMinorUnits: position.valueMinorUnits,
            })),
            openOrders: this.orders
                .filter((order) => order.status === 'open')
                .map((order) => ({
                    instrumentId: order.instrumentId,
                    side: order.side,
                    quantity: order.requestedQuantity,
                    referencePriceMinorUnits: order.referencePriceMinorUnits,
                })),
            dayStartValueMinorUnits,
            peakValueMinorUnits,
        };
    }

    /** Current exposure, concentration, daily P&L, drawdown and limit breaches. */
    public getRiskAssessment(): PaperRiskAssessment {
        return assessPaperRisk(this.riskLimits, this.riskAccountState());
    }

    public getTradingControlState(): PaperTradingControlState {
        return {
            tradingState: this.tradingState,
            changedAt: this.tradingStateChangedAt,
            reason: this.tradingStateReason,
        };
    }

    private requireControlTransition(at: IsoTimestamp, reason: string, action: string): void {
        requireTimestamp(at, `${action} time`);
        if (typeof reason !== 'string' || reason.trim() === '') {
            throw new RangeError(`${action} requires a non-empty reason for the audit history.`);
        }
        if (at < this.settledThrough) {
            throw new RangeError(
                `${action} time ${at} is before the current paper time ${this.settledThrough}; trading controls cannot be backdated.`,
            );
        }
    }

    private appendControlEvent(
        kind: PaperPortfolioEventKind,
        at: IsoTimestamp,
        detail: string,
    ): void {
        this.appendEvent({
            kind,
            at,
            orderId: null,
            instrumentId: null,
            detail,
            filledQuantity: null,
            executedPriceMinorUnits: null,
            grossMinorUnits: null,
            feesMinorUnits: null,
            taxMinorUnits: null,
            cashMinorUnitsAfter: this.derived.cashMinorUnits,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
    }

    /** Pause new buys; sells and cancellations remain allowed. */
    public pauseTrading(at: IsoTimestamp, reason: string): PaperTradingControlState {
        this.requireControlTransition(at, reason, 'Pause');
        if (this.tradingState !== 'active') {
            throw new RangeError(
                `Paper trading cannot be paused from state '${this.tradingState}'; only an active account can be paused.`,
            );
        }
        this.tradingState = 'paused';
        this.tradingStateChangedAt = at;
        this.tradingStateReason = reason;
        this.appendControlEvent(
            'trading-paused',
            at,
            `Paper trading paused at ${at}: ${reason} New buys are refused; sells and cancellations remain allowed.`,
        );
        return this.getTradingControlState();
    }

    /** Resume from a pause. A kill switch is never cleared by resume. */
    public resumeTrading(at: IsoTimestamp, reason: string): PaperTradingControlState {
        this.requireControlTransition(at, reason, 'Resume');
        if (this.tradingState === 'kill-switch') {
            throw new RangeError(
                'Paper trading cannot be resumed while the kill switch is active; reset the kill switch explicitly.',
            );
        }
        if (this.tradingState !== 'paused') {
            throw new RangeError('Paper trading is not paused, so it cannot be resumed.');
        }
        this.tradingState = 'active';
        this.tradingStateChangedAt = at;
        this.tradingStateReason = reason;
        this.appendControlEvent('trading-resumed', at, `Paper trading resumed at ${at}: ${reason}`);
        return this.getTradingControlState();
    }

    /**
     * Activate the kill switch: refuse every new order and cancel
     * every open order whose fill session has not opened. Open
     * orders whose fill session already opened cannot be rewritten;
     * they are reported in `uncancellableOrderIds` and settle on
     * the next advance.
     */
    public activateKillSwitch(at: IsoTimestamp, reason: string): PaperKillSwitchResult {
        this.requireControlTransition(at, reason, 'Kill switch');
        if (this.tradingState === 'kill-switch') {
            throw new RangeError('The paper kill switch is already active.');
        }
        const cancelledOrderIds: string[] = [];
        const uncancellableOrderIds: string[] = [];
        for (const order of this.orders) {
            if (order.status !== 'open' || order.cancelledAt !== null) {
                continue;
            }
            const fillOpen = this.nextFillSessionOpen(order.instrumentId, order.placedAt);
            if (fillOpen !== null && fillOpen <= at) {
                uncancellableOrderIds.push(order.id);
                continue;
            }
            order.cancelledAt = at > order.placedAt ? at : order.placedAt;
            order.status = 'cancelled';
            cancelledOrderIds.push(order.id);
            this.appendEvent({
                kind: 'order-cancelled',
                at: order.cancelledAt,
                orderId: order.id,
                instrumentId: order.instrumentId,
                detail: `Order ${order.id} cancelled by the kill switch at ${at} before its fill session opened; it will never fill.`,
                filledQuantity: null,
                executedPriceMinorUnits: null,
                grossMinorUnits: null,
                feesMinorUnits: null,
                taxMinorUnits: null,
                cashMinorUnitsAfter: this.derived.cashMinorUnits,
                incomeMinorUnits: null,
                incomeQuantityShares: null,
                incomeEventId: null,
            });
        }
        this.tradingState = 'kill-switch';
        this.tradingStateChangedAt = at;
        this.tradingStateReason = reason;
        this.appendControlEvent(
            'kill-switch-activated',
            at,
            `Paper kill switch activated at ${at}: ${reason} Every new paper order is refused until an explicit reset. ` +
                `Cancelled open orders: ${cancelledOrderIds.join(', ') || 'none'}. ` +
                `Open orders whose fill session already opened and could not be cancelled: ${uncancellableOrderIds.join(', ') || 'none'}.`,
        );
        return {
            ...this.getTradingControlState(),
            cancelledOrderIds,
            uncancellableOrderIds,
        };
    }

    /** Reset an active kill switch back to active trading, with an audit reason. */
    public resetKillSwitch(at: IsoTimestamp, reason: string): PaperTradingControlState {
        this.requireControlTransition(at, reason, 'Kill-switch reset');
        if (this.tradingState !== 'kill-switch') {
            throw new RangeError('The paper kill switch is not active, so it cannot be reset.');
        }
        this.tradingState = 'active';
        this.tradingStateChangedAt = at;
        this.tradingStateReason = reason;
        this.appendControlEvent(
            'kill-switch-reset',
            at,
            `Paper kill switch reset at ${at}: ${reason} New paper orders are accepted again, subject to the configured risk limits.`,
        );
        return this.getTradingControlState();
    }

    /**
     * Place a simulated order at a configured decision time. Placement
     * validates shape, instrument and timing fail-closed, but does NOT
     * decide the fill: affordability, volume, membership and session
     * constraints are decided by the simulator when the portfolio is
     * next advanced past the fill session open. Placing an order whose
     * fill session has already opened is rejected (backdated pricing).
     */
    public placeOrder(input: PaperOrderInput): PaperOrder {
        const rawInput: unknown = input;
        if (!isRecord(rawInput)) {
            throw new RangeError('Paper order must be an object.');
        }
        rejectUnknownKeys(
            rawInput,
            ['instrumentId', 'side', 'quantity', 'placedAt', 'clientOrderId'],
            'Paper order',
        );
        if (
            rawInput['clientOrderId'] !== undefined &&
            (typeof rawInput['clientOrderId'] !== 'string' ||
                rawInput['clientOrderId'].trim() === '')
        ) {
            throw new RangeError('Order clientOrderId must be a non-empty string when supplied.');
        }
        // Validate the fields as unknown values before narrowing to
        // PaperOrderInput: casting first would make the side check a
        // tautology (the type already says 'buy' | 'sell'), so an
        // invalid side from a JavaScript caller would slip through.
        if (typeof rawInput['instrumentId'] !== 'string' || rawInput['instrumentId'] === '') {
            throw new RangeError('Order instrumentId must be a non-empty string.');
        }
        if (rawInput['side'] !== 'buy' && rawInput['side'] !== 'sell') {
            throw new RangeError('Order side must be buy or sell.');
        }
        if (
            typeof rawInput['quantity'] !== 'number' ||
            !Number.isSafeInteger(rawInput['quantity']) ||
            rawInput['quantity'] <= 0
        ) {
            throw new RangeError(
                'Order quantity must be a positive safe integer number of whole shares; fractional shares are not supported by the paper portfolio.',
            );
        }
        requireTimestamp(rawInput['placedAt'], 'Order placedAt');
        if (!this.decisionTimes.includes(input.placedAt)) {
            throw new RangeError(
                `Order placedAt ${input.placedAt} is not a configured decision time; paper orders may only be placed at decision times.`,
            );
        }
        if (!this.knownInstrumentIds.has(input.instrumentId)) {
            throw new RangeError(
                `Order references unknown instrument ${input.instrumentId}; no dataset in this run covers it.`,
            );
        }
        const clientOrderId = input.clientOrderId ?? null;
        if (clientOrderId !== null) {
            const existing = this.orders.find(
                (candidate) => candidate.clientOrderId === clientOrderId,
            );
            if (existing !== undefined) {
                if (
                    existing.instrumentId === input.instrumentId &&
                    existing.side === input.side &&
                    existing.requestedQuantity === input.quantity &&
                    existing.placedAt === input.placedAt
                ) {
                    // Idempotent re-placement: return the booked
                    // order; no duplicate is created and no event is
                    // appended, because nothing changed.
                    return this.publicOrder(existing);
                }
                throw new RangeError(
                    `clientOrderId '${clientOrderId}' was already used for order ${existing.id} ` +
                        `(${existing.side} ${String(existing.requestedQuantity)} share(s) of ${existing.instrumentId} at ${existing.placedAt}); ` +
                        'reusing it for a different order is refused rather than booking a second order under one id.',
                );
            }
        }
        const fillOpen = this.nextFillSessionOpen(input.instrumentId, input.placedAt);
        if (fillOpen !== null && fillOpen <= this.settledThrough) {
            throw new RangeError(
                `Order for ${input.instrumentId} placed at ${input.placedAt} cannot be placed: its fill session opened at ${fillOpen}, ` +
                    `which the portfolio has already settled past (${this.settledThrough}); a backdated order would be priced with knowledge of its fill.`,
            );
        }
        const referencePriceMinorUnits = this.referencePriceMinorUnits(
            input.instrumentId,
            input.placedAt,
        );
        const riskDecision = evaluatePaperPreTradeRisk(this.riskLimits, this.riskAccountState(), {
            instrumentId: input.instrumentId,
            side: input.side,
            quantity: input.quantity,
            referencePriceMinorUnits,
        });
        if (!riskDecision.allowed) {
            const detail =
                `Order refused by pre-trade risk validation: ${input.side} ${String(input.quantity)} share(s) of ` +
                `${input.instrumentId} at ${input.placedAt}` +
                `${clientOrderId === null ? '' : ` (clientOrderId '${clientOrderId}')`}: ` +
                riskDecision.breaches
                    .map((breach) => `[${breach.code}] ${breach.detail}`)
                    .join(' ');
            this.appendEvent({
                kind: 'order-risk-rejected',
                at: input.placedAt,
                orderId: null,
                instrumentId: input.instrumentId,
                detail,
                filledQuantity: null,
                executedPriceMinorUnits: null,
                grossMinorUnits: null,
                feesMinorUnits: null,
                taxMinorUnits: null,
                cashMinorUnitsAfter: this.derived.cashMinorUnits,
                incomeMinorUnits: null,
                incomeQuantityShares: null,
                incomeEventId: null,
            });
            throw new RangeError(detail);
        }
        const order: PaperOrderState = {
            id: `paper-order-${String(this.nextOrderSequence)}`,
            clientOrderId,
            referencePriceMinorUnits,
            sequence: this.nextOrderSequence,
            instrumentId: input.instrumentId,
            side: input.side,
            requestedQuantity: input.quantity,
            placedAt: input.placedAt,
            cancelledAt: null,
            status: 'open',
            outcome: null,
            outcomeDeterminedAt: null,
            outcomeCashAfterMinorUnits: null,
            taxMinorUnits: 0,
            outcomeEventEmitted: false,
            pendingOutcome: null,
        };
        this.nextOrderSequence += 1;
        this.orders.push(order);
        this.appendEvent({
            kind: 'order-placed',
            at: input.placedAt,
            orderId: order.id,
            instrumentId: input.instrumentId,
            detail: `Order ${order.id} placed: ${input.side} ${String(input.quantity)} share(s) of ${input.instrumentId} at ${input.placedAt}. Fill executes at the next eligible session open, if any; outcome decided by the simulator on advance.`,
            filledQuantity: null,
            executedPriceMinorUnits: null,
            grossMinorUnits: null,
            feesMinorUnits: null,
            taxMinorUnits: null,
            cashMinorUnitsAfter: this.derived.cashMinorUnits,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
        return this.publicOrder(order);
    }

    /**
     * Evaluate a validated strategy definition at one configured
     * decision time and book its signals as paper orders. The
     * compiled definition sees ONLY the TIME-007/UNI-007
     * decision-time projection at `decisionAt` plus the settled
     * cash/holdings snapshot — never a future bar — so a signal
     * cannot look ahead, and fills remain next-bar-open through the
     * ordinary paper order path (pre-trade risk, pause/kill-switch
     * and partial-fill rules all apply unchanged). Each intent is
     * placed with a deterministic clientOrderId derived from the
     * strategy descriptor digests, decision time, instrument and
     * side, so re-evaluating the same definition at the same
     * decision returns the existing orders instead of duplicating
     * them. An intent refused by risk/controls is reported in
     * `rejectedIntents` (and audit-evented by `placeOrder`) rather
     * than silently dropped or resized. This never routes a live
     * order: paper orders are simulated intents only.
     */
    public placeStrategyOrders(
        definition: StrategyDefinition,
        decisionAt: IsoTimestamp,
    ): PaperStrategySignalResult {
        const validated = validateStrategyDefinition(definition);
        requireTimestamp(decisionAt, 'Strategy decision time');
        if (!this.decisionTimes.includes(decisionAt)) {
            throw new RangeError(
                `Strategy decisionAt ${decisionAt} is not a configured decision time; strategy signals may only be evaluated at decision times.`,
            );
        }
        for (const rule of validated.rules) {
            if (!this.knownInstrumentIds.has(rule.instrumentId)) {
                throw new RangeError(
                    `Strategy rule references unknown instrument ${rule.instrumentId}; no dataset in this run covers it. Refused before any order was placed.`,
                );
            }
        }
        const descriptor = strategyDescriptorForDefinition(validated);
        const view = projectDecisionView({
            decisionAt,
            recordedAtCutoff: this.runConfiguration.recordedAtCutoff,
            bars: this.allBars,
            memberships: this.context.universe.memberships,
            corporateActions: this.context.corporateActions ?? [],
            universePointInTimeComplete: this.context.universe.pointInTimeComplete,
            universeSelection: this.runConfiguration.universeSelection,
            survivorshipBiasAcknowledged: this.runConfiguration.survivorshipBiasAcknowledged,
        });
        const strategy = compileStrategyDefinition(validated);
        const clientOrderPrefix =
            `strategy:${descriptor.id}@${descriptor.version}:` +
            `${descriptor.parametersDigest.slice(0, 16)}:${decisionAt}:`;
        const snapshot = {
            decisionAt,
            cashMinorUnits: this.derived.cashMinorUnits,
            holdings: this.derived.positions
                .map((position) => ({
                    instrumentId: position.instrumentId,
                    quantity: position.quantity,
                }))
                .sort((a, b) => (a.instrumentId < b.instrumentId ? -1 : 1)),
            // Re-evaluation of this exact signal returns its existing orders
            // through clientOrderId; other open buys reserve portfolio capacity.
            pendingBuys: this.orders
                .filter(
                    (order) =>
                        order.status === 'open' &&
                        order.side === 'buy' &&
                        !(order.clientOrderId?.startsWith(clientOrderPrefix) ?? false),
                )
                .map((order) => ({
                    instrumentId: order.instrumentId,
                    quantity: order.requestedQuantity,
                })),
        };
        const intents = strategy.evaluate(view, snapshot);
        const orders: PaperOrder[] = [];
        const rejectedIntents: Array<{ intent: SimulationOrderIntent; detail: string }> = [];
        for (const intent of intents) {
            const clientOrderId =
                `strategy:${descriptor.id}@${descriptor.version}:` +
                `${descriptor.parametersDigest.slice(0, 16)}:${decisionAt}:` +
                `${intent.instrumentId}:${intent.side}`;
            try {
                orders.push(
                    this.placeOrder({
                        instrumentId: intent.instrumentId,
                        side: intent.side,
                        quantity: intent.quantity,
                        placedAt: decisionAt,
                        clientOrderId,
                    }),
                );
            } catch (error) {
                rejectedIntents.push({
                    intent,
                    detail: error instanceof Error ? error.message : 'Paper order was refused.',
                });
            }
        }
        this.appendEvent({
            kind: 'strategy-signals-evaluated',
            at: decisionAt,
            orderId: null,
            instrumentId: null,
            detail:
                `Strategy ${descriptor.id} version ${descriptor.version} ` +
                `(parametersDigest ${descriptor.parametersDigest}) evaluated at ${decisionAt} ` +
                `from the decision-time projection only: ${String(intents.length)} signal intent(s), ` +
                `${String(orders.length)} paper order(s) booked or returned idempotently, ` +
                `${String(rejectedIntents.length)} refused by pre-trade risk or trading controls. ` +
                'Paper only: no live order was routed.',
            filledQuantity: null,
            executedPriceMinorUnits: null,
            grossMinorUnits: null,
            feesMinorUnits: null,
            taxMinorUnits: null,
            cashMinorUnitsAfter: this.derived.cashMinorUnits,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
        return {
            strategy: descriptor,
            description: describeStrategyDefinition(validated),
            decisionAt,
            intents,
            orders,
            rejectedIntents,
            limitations: [
                'Strategy signals are evaluated only from bars visible in the decision-time projection at the decision time; no future bar, fill price or later-recorded version is used (no look-ahead).',
                'Booked paper orders fill, partially fill, expire or reject under the ordinary next-bar-open simulator rules on advance; a signal is not a fill guarantee and never a live order.',
                'Re-evaluating the same definition at the same decision time is idempotent via deterministic clientOrderIds; a changed definition has a different parameters digest and books new orders.',
            ],
        };
    }

    /**
     * Cancel an open order. The cancellation time must be after
     * placement and before the fill session opens; an order whose
     * outcome is already determined (filled, partially filled,
     * rejected or expired) cannot be cancelled. A cancelled order is
     * removed from every later replay, so it can never fill.
     */
    public cancelOrder(orderId: string, cancelledAt: IsoTimestamp): PaperOrder {
        requireTimestamp(cancelledAt, 'Cancellation time');
        const order = this.orders.find((candidate) => candidate.id === orderId);
        if (order === undefined) {
            throw new RangeError(`Unknown paper order ${orderId}.`);
        }
        if (order.cancelledAt !== null) {
            throw new RangeError(`Paper order ${orderId} is already cancelled.`);
        }
        if (order.outcomeDeterminedAt !== null) {
            throw new RangeError(
                `Paper order ${orderId} cannot be cancelled: its outcome (${order.status}) was already determined at ${order.outcomeDeterminedAt}.`,
            );
        }
        if (cancelledAt <= order.placedAt) {
            throw new RangeError(
                `Cancellation time ${cancelledAt} must be after the order placement time ${order.placedAt}.`,
            );
        }
        const fillOpen = this.nextFillSessionOpen(order.instrumentId, order.placedAt);
        if (fillOpen !== null && cancelledAt >= fillOpen) {
            throw new RangeError(
                `Paper order ${orderId} cannot be cancelled at ${cancelledAt}: its fill session opened at ${fillOpen}.`,
            );
        }
        order.cancelledAt = cancelledAt;
        order.status = 'cancelled';
        this.appendEvent({
            kind: 'order-cancelled',
            at: cancelledAt,
            orderId: order.id,
            instrumentId: order.instrumentId,
            detail: `Order ${order.id} cancelled at ${cancelledAt} before its fill session opened; it will never fill.`,
            filledQuantity: null,
            executedPriceMinorUnits: null,
            grossMinorUnits: null,
            feesMinorUnits: null,
            taxMinorUnits: null,
            cashMinorUnitsAfter: this.derived.cashMinorUnits,
            incomeMinorUnits: null,
            incomeQuantityShares: null,
            incomeEventId: null,
        });
        return this.publicOrder(order);
    }

    private replayFor(includedDecisionTimes: readonly IsoTimestamp[]): SimulationRunResult {
        const strategy: SimulationStrategy = {
            id: this.runConfiguration.strategy.id,
            version: this.runConfiguration.strategy.version,
            implementationDigest: this.runConfiguration.strategy.implementationDigest,
            parametersDigest: this.runConfiguration.strategy.parametersDigest,
            evaluate: (view): readonly SimulationOrderIntent[] => {
                const intents: SimulationOrderIntent[] = [];
                for (const order of this.orders) {
                    if (order.cancelledAt !== null || order.placedAt !== view.decisionAt) {
                        continue;
                    }
                    intents.push({
                        instrumentId: order.instrumentId,
                        side: order.side,
                        quantity: order.requestedQuantity,
                    });
                }
                return intents;
            },
        };
        return runSimulation({
            configuration: this.runConfiguration,
            context: this.context,
            decisionTimes: includedDecisionTimes,
            strategy,
            executionAssumptions: this.executionAssumptions,
            ...(this.metricsConfiguration !== undefined
                ? { metricsConfiguration: this.metricsConfiguration }
                : {}),
            ...(this.quantityPolicies !== undefined
                ? { quantityPolicies: this.quantityPolicies }
                : {}),
            ...(this.corporateActionAdjustments !== undefined
                ? { corporateActionAdjustments: this.corporateActionAdjustments }
                : {}),
        });
    }

    private computeTax(result: SimulationOrderResult): number {
        if (result.filledQuantity === 0) {
            return 0;
        }
        const basisPoints =
            result.side === 'buy'
                ? this.taxConfiguration.buyBasisPoints
                : this.taxConfiguration.sellBasisPoints;
        return Math.round((result.grossMinorUnits * basisPoints) / 10_000);
    }

    /**
     * Derive the full paper state from a replay at `target`. Pure
     * computation: it mutates nothing, so a failure (for example a
     * transaction tax that would take cash negative) leaves the stored
     * state untouched and `advanceTo()` throws without committing.
     */
    private deriveState(
        replay: SimulationRunResult | null,
        target: IsoTimestamp,
    ): DerivationResult {
        const derivations = new Map<PaperOrderState, OrderDerivation>();
        for (const order of this.orders) {
            if (order.cancelledAt !== null) {
                continue;
            }
            derivations.set(order, {
                status: 'open',
                outcome: null,
                outcomeDeterminedAt: null,
                outcomeCashAfterMinorUnits: null,
                taxMinorUnits: 0,
                pendingOutcome: null,
                sortTime: null,
                decisionIndex: -1,
                intentIndex: -1,
            });
        }

        interface TimelineItem {
            readonly order: PaperOrderState;
            readonly result: SimulationOrderResult;
            readonly sortTime: IsoTimestamp;
            readonly decisionIndex: number;
            readonly intentIndex: number;
        }
        const timeline: TimelineItem[] = [];
        if (replay !== null) {
            for (const [decisionIndex, decision] of replay.decisions.entries()) {
                const placedHere = this.orders.filter(
                    (order) => order.cancelledAt === null && order.placedAt === decision.decisionAt,
                );
                if (placedHere.length !== decision.orders.length) {
                    throw new RangeError(
                        `Internal paper-portfolio error: replay for decision ${decision.decisionAt} returned ${String(decision.orders.length)} order outcome(s) ` +
                            `for ${String(placedHere.length)} non-cancelled paper order(s); the replay and the paper order book disagree.`,
                    );
                }
                for (const [intentIndex, result] of decision.orders.entries()) {
                    const order = placedHere[intentIndex];
                    if (order === undefined) {
                        throw new RangeError(
                            'Internal paper-portfolio error: replay order outcome has no matching paper order.',
                        );
                    }
                    if (result.fillBarStartAt === null) {
                        // Placement rejection: determined at the decision time itself.
                        const status: PaperOrderStatus = isExpiryRejection(result.shortfallReasons)
                            ? 'expired'
                            : 'rejected';
                        derivations.set(order, {
                            status,
                            outcome: result,
                            outcomeDeterminedAt: order.placedAt,
                            outcomeCashAfterMinorUnits: null,
                            taxMinorUnits: 0,
                            pendingOutcome: null,
                            sortTime: order.placedAt,
                            decisionIndex,
                            intentIndex,
                        });
                        timeline.push({
                            order,
                            result,
                            sortTime: order.placedAt,
                            decisionIndex,
                            intentIndex,
                        });
                    } else if (result.fillBarStartAt <= target) {
                        // Fill session has opened by the target: outcome determined.
                        const status: PaperOrderStatus =
                            result.status === 'filled' || result.status === 'partially-filled'
                                ? result.status
                                : 'rejected';
                        derivations.set(order, {
                            status,
                            outcome: result,
                            outcomeDeterminedAt: result.fillBarStartAt,
                            outcomeCashAfterMinorUnits: null,
                            taxMinorUnits: 0,
                            pendingOutcome: null,
                            sortTime: result.fillBarStartAt,
                            decisionIndex,
                            intentIndex,
                        });
                        timeline.push({
                            order,
                            result,
                            sortTime: result.fillBarStartAt,
                            decisionIndex,
                            intentIndex,
                        });
                    } else {
                        // Fill session has not opened yet: outcome pending, not applied.
                        derivations.set(order, {
                            status: 'open',
                            outcome: null,
                            outcomeDeterminedAt: null,
                            outcomeCashAfterMinorUnits: null,
                            taxMinorUnits: 0,
                            pendingOutcome: result,
                            sortTime: null,
                            decisionIndex,
                            intentIndex,
                        });
                    }
                }
            }
        }
        timeline.sort((a, b) => {
            if (a.sortTime !== b.sortTime) {
                return a.sortTime < b.sortTime ? -1 : 1;
            }
            if (a.decisionIndex !== b.decisionIndex) {
                return a.decisionIndex - b.decisionIndex;
            }
            return a.intentIndex - b.intentIndex;
        });

        // Corporate-action adjustments applied by the replay
        // (CORP-007–CORP-008). Dividend credits are taken from the
        // simulator's records as-is — never recomputed — and enter
        // the cash timeline below. A split that would restate a
        // non-zero holding fails closed: paper lots come from fills
        // only and cannot represent a restatement.
        const dividendRecords: CorporateActionAdjustmentRecord[] = [];
        const zeroHoldingDividends: CorporateActionAdjustmentRecord[] = [];
        if (replay !== null) {
            for (const record of replay.corporateActionAdjustmentsApplied) {
                if (record.type === 'split') {
                    if (record.quantityBeforeShares > 0) {
                        throw new RangeError(
                            `Paper portfolio does not support split restatement (CORP-007): split event ${record.eventId} for ${record.instrumentId} ` +
                                `would restate ${String(record.quantityBeforeShares)} held share(s); paper holdings are kept from fills only, so the advance is rejected rather than reporting restated positions. ` +
                                `Disable the splitRestatement opt-in or close the position before the split becomes visible.`,
                        );
                    }
                    continue;
                }
                requireTimestamp(
                    record.effectiveAt,
                    `Dividend event ${record.eventId} effectiveAt`,
                );
                requireTimestamp(record.appliedAt, `Dividend event ${record.eventId} appliedAt`);
                if (
                    record.amountPerShareMinorUnits === null ||
                    !Number.isSafeInteger(record.amountPerShareMinorUnits) ||
                    record.amountPerShareMinorUnits <= 0
                ) {
                    throw new RangeError(
                        `Internal paper-portfolio error: dividend event ${record.eventId} for ${record.instrumentId} carries no positive evidenced dividend per share.`,
                    );
                }
                if (
                    !Number.isSafeInteger(record.quantityBeforeShares) ||
                    record.quantityBeforeShares < 0
                ) {
                    throw new RangeError(
                        `Internal paper-portfolio error: dividend event ${record.eventId} for ${record.instrumentId} carries a non-integer holding quantity.`,
                    );
                }
                if (
                    record.cashCreditMinorUnits !==
                    record.quantityBeforeShares * record.amountPerShareMinorUnits
                ) {
                    throw new RangeError(
                        `Internal paper-portfolio error: dividend credit for event ${record.eventId} (${String(record.cashCreditMinorUnits)} minor units) ` +
                            `does not equal holdings x dividend per share (${String(record.quantityBeforeShares)} x ${String(record.amountPerShareMinorUnits)} minor units).`,
                    );
                }
                if (record.appliedAt > target) {
                    throw new RangeError(
                        `Internal paper-portfolio error: dividend event ${record.eventId} was applied at ${record.appliedAt}, after the advance target ${target}.`,
                    );
                }
                if (record.cashCreditMinorUnits === 0) {
                    zeroHoldingDividends.push(record);
                } else {
                    dividendRecords.push(record);
                }
            }
            dividendRecords.sort((a, b) => {
                if (a.appliedAt !== b.appliedAt) {
                    return a.appliedAt < b.appliedAt ? -1 : 1;
                }
                if (a.effectiveAt !== b.effectiveAt) {
                    return a.effectiveAt < b.effectiveAt ? -1 : 1;
                }
                return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
            });
        }

        // Unified cash timeline: fills in settlement order and
        // dividend credits at their credit decision, fills first at
        // an equal time (the simulator settles due fills before
        // applying adjustments within a decision).
        type CashTimelineItem =
            | {
                  readonly kind: 'fill';
                  readonly at: IsoTimestamp;
                  readonly order: PaperOrderState;
                  readonly result: SimulationOrderResult;
                  readonly decisionIndex: number;
                  readonly intentIndex: number;
              }
            | {
                  readonly kind: 'dividend';
                  readonly at: IsoTimestamp;
                  readonly record: CorporateActionAdjustmentRecord;
              };
        const cashTimeline: CashTimelineItem[] = [
            ...timeline.map((item) => ({
                kind: 'fill' as const,
                at: item.sortTime,
                order: item.order,
                result: item.result,
                decisionIndex: item.decisionIndex,
                intentIndex: item.intentIndex,
            })),
            ...dividendRecords.map((record) => ({
                kind: 'dividend' as const,
                at: record.appliedAt,
                record,
            })),
        ];
        cashTimeline.sort((a, b) => {
            if (a.at !== b.at) {
                return a.at < b.at ? -1 : 1;
            }
            if (a.kind !== b.kind) {
                return a.kind === 'fill' ? -1 : 1;
            }
            if (a.kind === 'fill' && b.kind === 'fill') {
                if (a.decisionIndex !== b.decisionIndex) {
                    return a.decisionIndex - b.decisionIndex;
                }
                return a.intentIndex - b.intentIndex;
            }
            if (a.kind === 'dividend' && b.kind === 'dividend') {
                return a.record.eventId < b.record.eventId
                    ? -1
                    : a.record.eventId > b.record.eventId
                      ? 1
                      : 0;
            }
            return 0;
        });

        // Walk the cash timeline in settlement order, applying fills
        // and dividend credits, and recording every cash movement.
        let cashMinorUnits = this.initialCapitalMinorUnits;
        const lots: PaperLotState[] = [];
        let realizedPnlMinorUnits = 0;
        let totalFeesMinorUnits = 0;
        let totalTaxesMinorUnits = 0;
        let totalSlippageMinorUnits = 0;
        const appliedFills: PaperFillRecord[] = [];
        const lastFillPriceMinorUnits = new Map<string, number>();
        const derivationCashAfter = new Map<PaperOrderState, number>();
        const incomeEvents: PaperIncomeEvent[] = [];
        const cashMovements: PaperCashMovement[] = [
            {
                sequence: 0,
                at: this.runConfiguration.startAt,
                kind: 'initial-capital',
                amountMinorUnits: this.initialCapitalMinorUnits,
                cashMinorUnitsAfter: this.initialCapitalMinorUnits,
                orderId: null,
                incomeEventId: null,
                instrumentId: null,
                detail: `Initial virtual capital ${String(this.initialCapitalMinorUnits)} minor units (INR) funded at account creation.`,
            },
        ];
        /** Settled fill cash, for the per-decision simulator reconciliation below. */
        const settledFillCash: Array<{
            readonly at: IsoTimestamp;
            readonly paperNetCashMinorUnits: number;
            readonly taxMinorUnits: number;
        }> = [];
        for (const item of cashTimeline) {
            if (item.kind === 'dividend') {
                const { record } = item;
                const amountPerShareMinorUnits = record.amountPerShareMinorUnits;
                if (amountPerShareMinorUnits === null) {
                    throw new RangeError(
                        `Internal paper-portfolio error: dividend event ${record.eventId} carries no evidenced dividend per share.`,
                    );
                }
                cashMinorUnits += record.cashCreditMinorUnits;
                incomeEvents.push({
                    eventId: record.eventId,
                    instrumentId: record.instrumentId,
                    type: 'dividend',
                    effectiveAt: record.effectiveAt,
                    appliedAt: record.appliedAt,
                    quantityShares: record.quantityBeforeShares,
                    amountPerShareMinorUnits,
                    amountMinorUnits: record.cashCreditMinorUnits,
                    cashAfterMinorUnits: cashMinorUnits,
                });
                cashMovements.push({
                    sequence: cashMovements.length,
                    at: record.appliedAt,
                    kind: 'dividend',
                    amountMinorUnits: record.cashCreditMinorUnits,
                    cashMinorUnitsAfter: cashMinorUnits,
                    orderId: null,
                    incomeEventId: record.eventId,
                    instrumentId: record.instrumentId,
                    detail:
                        `Dividend cash credit for ${record.instrumentId} (event ${record.eventId}, effective ${record.effectiveAt}): ` +
                        `${String(record.quantityBeforeShares)} share(s) x ${String(amountPerShareMinorUnits)} minor units = ${String(record.cashCreditMinorUnits)} minor units credited (CORP-008).`,
                });
                continue;
            }
            const { order, result } = item;
            if (result.filledQuantity === 0) {
                derivationCashAfter.set(order, cashMinorUnits);
                continue;
            }
            const executedPriceMinorUnits = result.executedPriceMinorUnits;
            if (executedPriceMinorUnits === null) {
                throw new RangeError(
                    `Internal paper-portfolio error: fill for order ${order.id} has no executed price.`,
                );
            }
            const taxMinorUnits = this.computeTax(result);
            const paperNetCashMinorUnits = result.netCashMinorUnits - taxMinorUnits;
            cashMinorUnits += paperNetCashMinorUnits;
            if (cashMinorUnits < 0) {
                throw new RangeError(
                    `Paper cash would become negative (${String(cashMinorUnits)} minor units) after the transaction tax of ${String(taxMinorUnits)} minor units ` +
                        `on the fill for order ${order.id}; the advance is rejected rather than recording a negative paper balance.`,
                );
            }
            totalFeesMinorUnits +=
                result.fixedFeeMinorUnits + result.proportionalCommissionMinorUnits;
            totalTaxesMinorUnits += taxMinorUnits;
            totalSlippageMinorUnits += result.slippageMinorUnits;
            lastFillPriceMinorUnits.set(order.instrumentId, executedPriceMinorUnits);
            if (result.side === 'buy') {
                lots.push({
                    instrumentId: order.instrumentId,
                    quantity: result.filledQuantity,
                    executedPriceMinorUnits,
                });
            } else {
                let remaining = result.filledQuantity;
                let consumedCostMinorUnits = 0;
                for (const lot of lots) {
                    if (remaining === 0) {
                        break;
                    }
                    if (lot.instrumentId !== order.instrumentId || lot.quantity === 0) {
                        continue;
                    }
                    const consumed = Math.min(lot.quantity, remaining);
                    consumedCostMinorUnits += consumed * lot.executedPriceMinorUnits;
                    lot.quantity -= consumed;
                    remaining -= consumed;
                }
                // Remove emptied lots, preserving FIFO order.
                for (let index = lots.length - 1; index >= 0; index -= 1) {
                    if (lots[index]?.quantity === 0) {
                        lots.splice(index, 1);
                    }
                }
                if (remaining !== 0) {
                    throw new RangeError(
                        `Internal paper-portfolio error: sell fill for order ${order.id} consumed ${String(result.filledQuantity - remaining)} of ` +
                            `${String(result.filledQuantity)} share(s) from paper lots; the simulator filled more than the paper holdings, so the derivation diverged.`,
                    );
                }
                realizedPnlMinorUnits += result.grossMinorUnits - consumedCostMinorUnits;
            }
            appliedFills.push({
                orderId: order.id,
                instrumentId: order.instrumentId,
                side: result.side,
                filledQuantity: result.filledQuantity,
                executionAt: result.executionAt ?? item.at,
                executedPriceMinorUnits,
                grossMinorUnits: result.grossMinorUnits,
                fixedFeeMinorUnits: result.fixedFeeMinorUnits,
                proportionalCommissionMinorUnits: result.proportionalCommissionMinorUnits,
                slippageMinorUnits: result.slippageMinorUnits,
                taxMinorUnits,
                paperNetCashMinorUnits,
                cashAfterMinorUnits: cashMinorUnits,
            });
            derivationCashAfter.set(order, cashMinorUnits);
            const derivation = derivations.get(order);
            if (derivation !== undefined) {
                derivations.set(order, {
                    ...derivation,
                    taxMinorUnits,
                    outcomeCashAfterMinorUnits: cashMinorUnits,
                });
            }
            cashMovements.push({
                sequence: cashMovements.length,
                at: item.at,
                kind: 'fill',
                amountMinorUnits: paperNetCashMinorUnits,
                cashMinorUnitsAfter: cashMinorUnits,
                orderId: order.id,
                incomeEventId: null,
                instrumentId: order.instrumentId,
                detail:
                    `Fill for order ${order.id}: ${result.side} ${String(result.filledQuantity)} share(s) of ${order.instrumentId} ` +
                    `at ${String(executedPriceMinorUnits)} minor units; gross ${String(result.grossMinorUnits)}, ` +
                    `fees ${String(result.fixedFeeMinorUnits + result.proportionalCommissionMinorUnits)}, tax ${String(taxMinorUnits)}, ` +
                    `paper net cash ${String(paperNetCashMinorUnits)} minor units.`,
            });
            settledFillCash.push({
                at: item.at,
                paperNetCashMinorUnits,
                taxMinorUnits,
            });
        }
        for (const item of timeline) {
            const cashAfter = derivationCashAfter.get(item.order);
            if (cashAfter === undefined) {
                continue;
            }
            const derivation = derivations.get(item.order);
            if (derivation !== undefined && derivation.outcomeCashAfterMinorUnits === null) {
                derivations.set(item.order, {
                    ...derivation,
                    outcomeCashAfterMinorUnits: cashAfter,
                });
            }
        }

        // Reconcile paper cash against the simulator's own cash at
        // every replayed decision: paper cash at a decision is the
        // simulator cash at that decision minus the transaction tax
        // on fills settled by then (the tax is paper-only; dividend
        // credits are already inside the simulator cash). Any
        // mismatch means the derivation diverged from the replay and
        // fails the advance closed.
        if (replay !== null) {
            for (const decision of replay.decisions) {
                let paperCashAtDecision = this.initialCapitalMinorUnits;
                let taxesAtDecision = 0;
                for (const settled of settledFillCash) {
                    if (settled.at <= decision.decisionAt) {
                        paperCashAtDecision += settled.paperNetCashMinorUnits;
                        taxesAtDecision += settled.taxMinorUnits;
                    }
                }
                for (const income of incomeEvents) {
                    if (income.appliedAt <= decision.decisionAt) {
                        paperCashAtDecision += income.amountMinorUnits;
                    }
                }
                const expectedCashMinorUnits = decision.cashMinorUnits - taxesAtDecision;
                if (paperCashAtDecision !== expectedCashMinorUnits) {
                    throw new RangeError(
                        `Internal paper-portfolio error: paper cash (${String(paperCashAtDecision)} minor units) does not reconcile to simulator cash ` +
                            `(${String(decision.cashMinorUnits)} minor units minus ${String(taxesAtDecision)} minor units of transaction tax) at decision ${decision.decisionAt}; ` +
                            `the advance is rejected rather than recording irreconcilable cash.`,
                    );
                }
            }
        }

        // Valuation at the target from the TIME-007 projection.
        const view = projectDecisionView({
            decisionAt: target,
            recordedAtCutoff: this.runConfiguration.recordedAtCutoff,
            bars: this.allBars,
            memberships: this.context.universe.memberships,
            corporateActions: this.context.corporateActions ?? [],
            universePointInTimeComplete: this.context.universe.pointInTimeComplete,
            universeSelection: this.runConfiguration.universeSelection,
            survivorshipBiasAcknowledged: this.runConfiguration.survivorshipBiasAcknowledged,
        });
        const aggregated = new Map<string, { quantity: number; costBasisMinorUnits: number }>();
        for (const lot of lots) {
            const current = aggregated.get(lot.instrumentId) ?? {
                quantity: 0,
                costBasisMinorUnits: 0,
            };
            current.quantity += lot.quantity;
            current.costBasisMinorUnits += lot.quantity * lot.executedPriceMinorUnits;
            aggregated.set(lot.instrumentId, current);
        }
        const positions: PaperPosition[] = [...aggregated.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([instrumentId, holding]) => {
                const visibleBar = latestVisibleBar(view, instrumentId);
                let currentPriceMinorUnits: number;
                let valuedAtFillPrice: boolean;
                if (visibleBar !== undefined) {
                    currentPriceMinorUnits = toMinorUnits(
                        visibleBar.close,
                        `Visible bar close for ${instrumentId}`,
                    );
                    valuedAtFillPrice = false;
                } else {
                    const fillPrice = lastFillPriceMinorUnits.get(instrumentId);
                    if (fillPrice === undefined) {
                        throw new RangeError(
                            `Paper holding in ${instrumentId} cannot be valued at ${target}: no visible bar and no fill price; a stale or later price is never substituted.`,
                        );
                    }
                    currentPriceMinorUnits = fillPrice;
                    valuedAtFillPrice = true;
                }
                const valueMinorUnits = holding.quantity * currentPriceMinorUnits;
                return {
                    instrumentId,
                    quantity: holding.quantity,
                    costBasisMinorUnits: holding.costBasisMinorUnits,
                    currentPriceMinorUnits,
                    valuedAtFillPrice,
                    valueMinorUnits,
                    unrealizedPnlMinorUnits: valueMinorUnits - holding.costBasisMinorUnits,
                };
            });
        const portfolioValueMinorUnits =
            cashMinorUnits + positions.reduce((sum, position) => sum + position.valueMinorUnits, 0);

        // Tax-adjusted per-decision valuation path for drawdown.
        const valuationPath: PaperValuationPoint[] = [];
        if (replay !== null) {
            for (const decision of replay.decisions) {
                const taxAtOrBefore = appliedFills
                    .filter((fill) => fill.executionAt <= decision.decisionAt)
                    .reduce((sum, fill) => sum + fill.taxMinorUnits, 0);
                valuationPath.push({
                    at: decision.decisionAt,
                    valueMinorUnits: decision.portfolioValueMinorUnits - taxAtOrBefore,
                });
            }
        }
        const lastPathAt = valuationPath[valuationPath.length - 1]?.at;
        if (lastPathAt === undefined || lastPathAt < target) {
            valuationPath.push({ at: target, valueMinorUnits: portfolioValueMinorUnits });
        }

        // Income by instrument and cumulative yields. Yield on cost
        // uses the instrument's current cost basis; an instrument
        // sold out after receiving dividends has no current cost
        // basis, so its yield is unavailable with a reason rather
        // than divided by zero or by a stale basis.
        const totalDividendIncomeMinorUnits = incomeEvents.reduce(
            (sum, income) => sum + income.amountMinorUnits,
            0,
        );
        const costBasisByInstrument = new Map(
            [...aggregated.entries()].map(([instrumentId, holding]) => [
                instrumentId,
                holding.costBasisMinorUnits,
            ]),
        );
        const dividendsByInstrument = new Map<string, number>();
        for (const income of incomeEvents) {
            dividendsByInstrument.set(
                income.instrumentId,
                (dividendsByInstrument.get(income.instrumentId) ?? 0) + income.amountMinorUnits,
            );
        }
        const incomeByInstrument: PaperInstrumentIncome[] = [...dividendsByInstrument.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([instrumentId, dividendIncomeMinorUnits]) => {
                const costBasisMinorUnits = costBasisByInstrument.get(instrumentId) ?? 0;
                return {
                    instrumentId,
                    dividendIncomeMinorUnits,
                    interestIncomeMinorUnits: 0,
                    totalIncomeMinorUnits: dividendIncomeMinorUnits,
                    dividendYieldOnCost:
                        costBasisMinorUnits > 0
                            ? dividendIncomeMinorUnits / costBasisMinorUnits
                            : null,
                    dividendYieldOnCostUnavailableReason:
                        costBasisMinorUnits > 0
                            ? null
                            : `No current position in ${instrumentId} (cost basis is zero at the report time), so the dividend yield on cost is unavailable; the ${String(dividendIncomeMinorUnits)} minor units of dividend income already credited are still reported above.`,
                };
            });
        const incomeYieldOnInitialCapital =
            totalDividendIncomeMinorUnits / this.initialCapitalMinorUnits;
        const incomeYieldOnPortfolioValue =
            portfolioValueMinorUnits > 0
                ? totalDividendIncomeMinorUnits / portfolioValueMinorUnits
                : null;
        const incomeYieldOnPortfolioValueUnavailableReason =
            portfolioValueMinorUnits > 0
                ? null
                : 'Portfolio value is zero at the report time, so the income yield on portfolio value is unavailable.';

        const hasPendingOutcome = [...derivations.values()].some(
            (derivation) => derivation.pendingOutcome !== null,
        );
        const state: DerivedPaperState = {
            cashMinorUnits,
            lots,
            realizedPnlMinorUnits,
            totalFeesMinorUnits,
            totalTaxesMinorUnits,
            totalSlippageMinorUnits,
            appliedFills,
            valuationPath,
            positions,
            portfolioValueMinorUnits,
            hasPendingOutcome,
            incomeEvents,
            zeroHoldingDividends,
            cashMovements,
            totalDividendIncomeMinorUnits,
            incomeByInstrument,
            incomeYieldOnInitialCapital,
            incomeYieldOnPortfolioValue,
            incomeYieldOnPortfolioValueUnavailableReason,
        };
        const orderedTimeline = timeline
            .filter((item) => {
                const derivation = derivations.get(item.order);
                return derivation !== undefined && derivation.outcome !== null;
            })
            .map((item) => ({
                order: item.order,
                derivation: derivations.get(item.order) as OrderDerivation,
            }));
        return { state, derivations, timeline: orderedTimeline };
    }

    /**
     * Advance paper time to `target`, replaying the simulator over the
     * decision times at or before it and applying every fill whose
     * session opened at or before it. Monotonic: the target must not be
     * before the current paper time and must not be after the run window
     * (or the last calendar session end, when that is later). A failed
     * advance commits nothing. Returns the snapshot at the new time.
     */
    public advanceTo(target: IsoTimestamp): PaperPortfolioSnapshot {
        requireTimestamp(target, 'Advance target');
        if (target < this.settledThrough) {
            throw new RangeError(
                `Cannot advance paper time backwards from ${this.settledThrough} to ${target}.`,
            );
        }
        if (target > this.maxAdvanceAt) {
            throw new RangeError(
                `Cannot advance paper time to ${target}: beyond the run window end ${this.runConfiguration.endAt} and the last calendar session end.`,
            );
        }
        const included = this.decisionTimes.filter((time) => time <= target);
        const replay = included.length === 0 ? null : this.replayFor(included);
        // Derive first (pure): a failure here throws before anything is committed.
        const { state, derivations, timeline } = this.deriveState(replay, target);
        for (const [order, derivation] of derivations) {
            order.status = derivation.status;
            order.outcome = derivation.outcome;
            order.outcomeDeterminedAt = derivation.outcomeDeterminedAt;
            order.outcomeCashAfterMinorUnits = derivation.outcomeCashAfterMinorUnits;
            order.taxMinorUnits = derivation.taxMinorUnits;
            order.pendingOutcome = derivation.pendingOutcome;
        }
        this.lastReplay = replay;
        this.derived = state;
        this.settledThrough = target;
        // Emit newly determined outcome events and newly applied
        // dividend credits in paper-time order (fills before a
        // dividend credit at an equal time, matching the simulator's
        // within-decision order). Each is emitted once: an outcome
        // is stable once determined (a determined order cannot be
        // cancelled), and a dividend credit is stable once applied
        // (it depends only on fills settled by its credit decision,
        // which are determined by then).
        type EmissionItem =
            | {
                  readonly kind: 'order';
                  readonly at: IsoTimestamp;
                  readonly order: PaperOrderState;
                  readonly derivation: OrderDerivation;
              }
            | {
                  readonly kind: 'dividend';
                  readonly at: IsoTimestamp;
                  readonly income: PaperIncomeEvent;
              };
        const emissions: EmissionItem[] = [];
        for (const { order, derivation } of timeline) {
            if (
                order.outcomeEventEmitted ||
                derivation.outcome === null ||
                derivation.outcomeDeterminedAt === null
            ) {
                continue;
            }
            emissions.push({
                kind: 'order',
                at: derivation.outcomeDeterminedAt,
                order,
                derivation,
            });
        }
        for (const income of state.incomeEvents) {
            if (income.appliedAt <= target && !this.emittedIncomeEventIds.has(income.eventId)) {
                emissions.push({ kind: 'dividend', at: income.appliedAt, income });
            }
        }
        emissions.sort((a, b) => {
            if (a.at !== b.at) {
                return a.at < b.at ? -1 : 1;
            }
            if (a.kind !== b.kind) {
                return a.kind === 'order' ? -1 : 1;
            }
            if (a.kind === 'order' && b.kind === 'order') {
                return a.order.sequence - b.order.sequence;
            }
            if (a.kind === 'dividend' && b.kind === 'dividend') {
                return a.income.eventId < b.income.eventId
                    ? -1
                    : a.income.eventId > b.income.eventId
                      ? 1
                      : 0;
            }
            return 0;
        });
        for (const emission of emissions) {
            if (emission.kind === 'dividend') {
                const income = emission.income;
                this.emittedIncomeEventIds.add(income.eventId);
                this.appendEvent({
                    kind: 'dividend-credited',
                    at: income.appliedAt,
                    orderId: null,
                    instrumentId: income.instrumentId,
                    detail:
                        `Dividend cash credit for ${income.instrumentId} (event ${income.eventId}, effective ${income.effectiveAt}, applied ${income.appliedAt}): ` +
                        `${String(income.quantityShares)} share(s) x ${String(income.amountPerShareMinorUnits)} minor units = ${String(income.amountMinorUnits)} minor units credited to virtual cash (CORP-008).`,
                    filledQuantity: null,
                    executedPriceMinorUnits: null,
                    grossMinorUnits: null,
                    feesMinorUnits: null,
                    taxMinorUnits: null,
                    cashMinorUnitsAfter: income.cashAfterMinorUnits,
                    incomeMinorUnits: income.amountMinorUnits,
                    incomeQuantityShares: income.quantityShares,
                    incomeEventId: income.eventId,
                });
                continue;
            }
            const { order, derivation } = emission;
            const result = derivation.outcome;
            if (result === null || derivation.outcomeDeterminedAt === null) {
                continue;
            }
            const kind: PaperPortfolioEventKind =
                derivation.status === 'filled'
                    ? 'order-filled'
                    : derivation.status === 'partially-filled'
                      ? 'order-partially-filled'
                      : derivation.status === 'expired'
                        ? 'order-expired'
                        : 'order-rejected';
            const fees = result.fixedFeeMinorUnits + result.proportionalCommissionMinorUnits;
            const detail =
                result.filledQuantity > 0
                    ? `Order ${order.id} ${derivation.status}: ${String(result.filledQuantity)} of ${String(result.requestedQuantity)} share(s) of ${order.instrumentId} ` +
                      `at ${String(result.executedPriceMinorUnits)} minor units at ${derivation.outcomeDeterminedAt}; gross ${String(result.grossMinorUnits)}, ` +
                      `fees ${String(fees)}, tax ${String(derivation.taxMinorUnits)}, shortfall ${String(result.shortfallQuantity)} (${result.shortfallReasons.join('; ') || 'none'}).`
                    : `Order ${order.id} ${derivation.status}: no fill (${result.shortfallReasons.join('; ') || 'no reason recorded'}).`;
            order.outcomeEventEmitted = true;
            this.appendEvent({
                kind,
                at: derivation.outcomeDeterminedAt,
                orderId: order.id,
                instrumentId: order.instrumentId,
                detail,
                filledQuantity: result.filledQuantity > 0 ? result.filledQuantity : null,
                executedPriceMinorUnits: result.executedPriceMinorUnits,
                grossMinorUnits: result.filledQuantity > 0 ? result.grossMinorUnits : null,
                feesMinorUnits: result.filledQuantity > 0 ? fees : null,
                taxMinorUnits: result.filledQuantity > 0 ? derivation.taxMinorUnits : null,
                cashMinorUnitsAfter: derivation.outcomeCashAfterMinorUnits,
                incomeMinorUnits: null,
                incomeQuantityShares: null,
                incomeEventId: null,
            });
        }
        // Breach alerts: assess the settled state against the
        // configured limits and append one alert per newly breached
        // limit (a continuously breached limit alerts once, and
        // again only after it has cleared). autoPauseOnBreach pauses
        // new buys when an advance settles into a breach.
        if (this.riskLimits !== undefined) {
            const assessment = this.getRiskAssessment();
            const currentKeys = new Set<string>();
            for (const breach of assessment.breaches) {
                const key = `${breach.code}:${breach.instrumentId ?? ''}`;
                currentKeys.add(key);
                if (!this.activeBreachKeys.has(key)) {
                    this.appendEvent({
                        kind: 'risk-breach',
                        at: target,
                        orderId: null,
                        instrumentId: breach.instrumentId,
                        detail: `Risk limit breached at ${target}: [${breach.code}] ${breach.detail}`,
                        filledQuantity: null,
                        executedPriceMinorUnits: null,
                        grossMinorUnits: null,
                        feesMinorUnits: null,
                        taxMinorUnits: null,
                        cashMinorUnitsAfter: this.derived.cashMinorUnits,
                        incomeMinorUnits: null,
                        incomeQuantityShares: null,
                        incomeEventId: null,
                    });
                }
            }
            this.activeBreachKeys.clear();
            for (const key of currentKeys) {
                this.activeBreachKeys.add(key);
            }
            if (
                assessment.breaches.length > 0 &&
                this.riskLimits.autoPauseOnBreach === true &&
                this.tradingState === 'active'
            ) {
                this.tradingState = 'paused';
                this.tradingStateChangedAt = target;
                this.tradingStateReason =
                    'Automatically paused: an advance settled into a configured risk-limit breach (autoPauseOnBreach).';
                this.appendControlEvent(
                    'trading-paused',
                    target,
                    `Paper trading automatically paused at ${target}: an advance settled into a configured risk-limit breach ` +
                        `(${assessment.breaches.map((breach) => breach.code).join(', ')}) and autoPauseOnBreach is enabled. ` +
                        'New buys are refused; sells and cancellations remain allowed.',
                );
            }
        }
        return this.getSnapshot();
    }

    public getSnapshot(): PaperPortfolioSnapshot {
        const positions = this.derived.positions.map((position) => ({ ...position }));
        const holdingsValueMinorUnits = positions.reduce(
            (sum, position) => sum + position.valueMinorUnits,
            0,
        );
        return {
            paperAccountId: this.paperAccountId,
            currency: Currency.INR,
            asOf: this.settledThrough,
            initialCapitalMinorUnits: this.initialCapitalMinorUnits,
            cashMinorUnits: this.derived.cashMinorUnits,
            positions,
            holdingsValueMinorUnits,
            portfolioValueMinorUnits: this.derived.portfolioValueMinorUnits,
            valuationBreakdown: buildCashAdjustedValuationBreakdown({
                totalValueMinorUnits: this.derived.portfolioValueMinorUnits,
                cashMinorUnits: this.derived.cashMinorUnits,
                holdingsValueMinorUnits,
                holdingsValuedAtLatestVisibleCloseInstrumentIds: positions
                    .filter((position) => !position.valuedAtFillPrice)
                    .map((position) => position.instrumentId),
                holdingsValuedAtLatestFillPriceInstrumentIds: positions
                    .filter((position) => position.valuedAtFillPrice)
                    .map((position) => position.instrumentId),
            }),
            openOrderIds: this.orders
                .filter((order) => order.status === 'open')
                .map((order) => order.id),
        };
    }

    public getOrders(): readonly PaperOrder[] {
        return this.orders.map((order) => this.publicOrder(order));
    }

    public getOrder(orderId: string): PaperOrder {
        const order = this.orders.find((candidate) => candidate.id === orderId);
        if (order === undefined) {
            throw new RangeError(`Unknown paper order ${orderId}.`);
        }
        return this.publicOrder(order);
    }

    /** Append-only event history, newest last. Returned copies are frozen; there is no API to change history. */
    public getEvents(): readonly PaperPortfolioEvent[] {
        return this.events.map((event) => Object.freeze({ ...event }));
    }

    /** Dividend cash credits applied, in application order. Returned copies are frozen. */
    public getIncomeEvents(): readonly PaperIncomeEvent[] {
        return this.derived.incomeEvents.map((income) => Object.freeze({ ...income }));
    }

    /** Every cash movement in timeline order, with the running cash balance after each. Returned copies are frozen. */
    public getCashMovements(): readonly PaperCashMovement[] {
        return this.derived.cashMovements.map((movement) => Object.freeze({ ...movement }));
    }

    private computeDrawdown(): {
        readonly maxDrawdown: number | null;
        readonly maxDrawdownUnavailableReason: string | null;
        readonly drawdownPeakAt: IsoTimestamp | null;
        readonly drawdownTroughAt: IsoTimestamp | null;
        readonly drawdownRecoveryAt: IsoTimestamp | null;
    } {
        const path = this.derived.valuationPath;
        if (path.length < 2) {
            return {
                maxDrawdown: null,
                maxDrawdownUnavailableReason:
                    'At least two valuations are required to compute maximum drawdown.',
                drawdownPeakAt: null,
                drawdownTroughAt: null,
                drawdownRecoveryAt: null,
            };
        }
        if (path.some((point) => point.valueMinorUnits <= 0)) {
            return {
                maxDrawdown: null,
                maxDrawdownUnavailableReason:
                    'A non-positive portfolio valuation cannot be used as a drawdown denominator.',
                drawdownPeakAt: null,
                drawdownTroughAt: null,
                drawdownRecoveryAt: null,
            };
        }
        const result = analyzeInvestmentDrawdownMath({
            scopeId: this.paperAccountId,
            currency: Currency.INR,
            startAt: this.runConfiguration.startAt,
            endAt: this.settledThrough,
            recordedAtCutoff: this.runConfiguration.recordedAtCutoff,
            observations: path.map((point, index) => ({
                id: `paper-drawdown-${String(index)}`,
                scopeId: this.paperAccountId,
                currency: Currency.INR,
                kind: 'DailyClose' as const,
                effectiveAt: point.at,
                recordedAt: this.runConfiguration.recordedAtCutoff,
                portfolioValue: point.valueMinorUnits / 100,
                complete: true,
            })),
            expectedDailyCloseAt: path.map((point) => point.at),
            externalFlows: [],
        });
        if (result.status === 'available') {
            return {
                maxDrawdown: result.maximumDrawdown,
                maxDrawdownUnavailableReason: null,
                drawdownPeakAt: result.peakAt,
                drawdownTroughAt: result.troughAt,
                drawdownRecoveryAt: result.recoveryAt,
            };
        }
        return {
            maxDrawdown: null,
            maxDrawdownUnavailableReason:
                result.reason ?? 'Maximum drawdown is unavailable for these valuations.',
            drawdownPeakAt: null,
            drawdownTroughAt: null,
            drawdownRecoveryAt: null,
        };
    }

    /**
     * Full paper report (IPM-08.6) at the current paper time: virtual
     * cash, positions, value, realised/unrealised P&L, fees, taxes,
     * slippage, the cash movement ledger, dividend income events and
     * yield reporting, order/fill history, drawdown and benchmark
     * comparison (only when explicitly configured). The identity
     * `portfolioValue - initialCapital = realised + unrealised
     * - totalFees - totalTaxes + totalIncome` holds in integer paise.
     */
    public getReport(): PaperPortfolioReport {
        const snapshot = this.getSnapshot();
        const drawdown = this.computeDrawdown();
        const metrics = this.lastReplay?.metrics;
        const limitations: string[] = [...PAPER_PORTFOLIO_LIMITATIONS];
        if (this.dividendCashCreditEnabled) {
            limitations.push(
                'Dividend cash credit (CORP-008) is ENABLED for this paper account as an explicit caller assumption: dividends held through credit cash by holdings x the evidenced dividend per share at the first decision where the event is visible, with no pay-date or tax modelling and no ex-dividend price adjustment.',
            );
        } else {
            limitations.push(
                'Dividend cash credit (CORP-008) is disabled for this paper account: no dividend ever credits cash or appears as income, even when dividend evidence is visible in the run window.',
            );
        }
        for (const record of this.derived.zeroHoldingDividends) {
            limitations.push(
                `Dividend event ${record.eventId} for ${record.instrumentId} (effective ${record.effectiveAt}, applied ${record.appliedAt}) was visible while no shares were held, so no cash was credited and no income is reported for it.`,
            );
        }
        if (this.riskLimits === undefined) {
            limitations.push(
                'No pre-trade risk limits are configured for this paper account: order value, per-symbol and total exposure, open positions/orders, daily loss and drawdown are not capped at placement (the trading-state controls still apply), and affordability/holdings shortfalls remain the simulator partial-fill rules.',
            );
        } else {
            limitations.push(
                `Pre-trade risk limits are configured for this paper account as an explicit caller choice: ${JSON.stringify(this.riskLimits)}. ` +
                    `Trading state at the report time: ${this.tradingState}. Breaches settled into on advance are recorded as risk-breach events; ` +
                    'getRiskAssessment() reports current exposure, daily P&L, drawdown and breaches.',
            );
        }
        const noReplayReason =
            this.metricsConfiguration === undefined
                ? 'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.'
                : 'No decision has been settled yet, so no simulator metrics exist for this paper portfolio.';
        // A null reason means "available" and must survive: only a
        // missing replay substitutes the fallback reason.
        const reasonFor = (value: string | null | undefined): string | null =>
            value === undefined ? noReplayReason : value;
        const pendingNote = this.derived.hasPendingOutcome
            ? 'The latest replay settled a fill after the report time: the simulator risk/benchmark metrics below reflect that settlement, while cash, holdings and P&L reflect only fills executed at or before the report time. Advance past the fill session open for the metrics and the paper state to agree.'
            : null;
        const unrealizedPnlMinorUnits = snapshot.positions.reduce(
            (sum, position) => sum + position.unrealizedPnlMinorUnits,
            0,
        );
        return {
            ...snapshot,
            engineVersion: PAPER_PORTFOLIO_ENGINE_VERSION,
            executionTiming: PAPER_PORTFOLIO_EXECUTION_TIMING,
            realizedPnlMinorUnits: this.derived.realizedPnlMinorUnits,
            unrealizedPnlMinorUnits,
            totalFeesMinorUnits: this.derived.totalFeesMinorUnits,
            totalTaxesMinorUnits: this.derived.totalTaxesMinorUnits,
            totalSlippageMinorUnits: this.derived.totalSlippageMinorUnits,
            totalCostsMinorUnits:
                this.derived.totalFeesMinorUnits + this.derived.totalTaxesMinorUnits,
            totalDividendIncomeMinorUnits: this.derived.totalDividendIncomeMinorUnits,
            totalInterestIncomeMinorUnits: 0,
            totalIncomeMinorUnits: this.derived.totalDividendIncomeMinorUnits,
            incomeEvents: this.getIncomeEvents(),
            incomeByInstrument: this.derived.incomeByInstrument.map((row) =>
                Object.freeze({ ...row }),
            ),
            cashMovements: this.getCashMovements(),
            incomeYieldOnInitialCapital: this.derived.incomeYieldOnInitialCapital,
            incomeYieldOnPortfolioValue: this.derived.incomeYieldOnPortfolioValue,
            incomeYieldOnPortfolioValueUnavailableReason:
                this.derived.incomeYieldOnPortfolioValueUnavailableReason,
            totalReturn:
                (snapshot.portfolioValueMinorUnits - this.initialCapitalMinorUnits) /
                this.initialCapitalMinorUnits,
            maxDrawdown: drawdown.maxDrawdown,
            maxDrawdownUnavailableReason: drawdown.maxDrawdownUnavailableReason,
            drawdownPeakAt: drawdown.drawdownPeakAt,
            drawdownTroughAt: drawdown.drawdownTroughAt,
            drawdownRecoveryAt: drawdown.drawdownRecoveryAt,
            xirr: this.lastReplay?.metrics.xirr ?? null,
            xirrUnavailableReason:
                this.lastReplay === null
                    ? 'No decision has been settled yet, so no simulator XIRR exists for this paper portfolio.'
                    : this.lastReplay.metrics.xirrUnavailableReason,
            volatility: metrics?.volatility ?? null,
            volatilityUnavailableReason: reasonFor(metrics?.volatilityUnavailableReason),
            sharpeRatio: metrics?.sharpeRatio ?? null,
            sharpeRatioUnavailableReason: reasonFor(metrics?.sharpeRatioUnavailableReason),
            sortinoRatio: metrics?.sortinoRatio ?? null,
            sortinoRatioUnavailableReason: reasonFor(metrics?.sortinoRatioUnavailableReason),
            turnover: metrics?.turnover ?? null,
            turnoverUnavailableReason: reasonFor(metrics?.turnoverUnavailableReason),
            benchmarkTotalReturn: metrics?.benchmarkTotalReturn ?? null,
            benchmarkTotalReturnUnavailableReason: reasonFor(
                metrics?.benchmarkTotalReturnUnavailableReason,
            ),
            alphaVsBenchmark: metrics?.alphaVsBenchmark ?? null,
            alphaVsBenchmarkUnavailableReason: reasonFor(
                metrics?.alphaVsBenchmarkUnavailableReason,
            ),
            trackingError: metrics?.trackingError ?? null,
            trackingErrorUnavailableReason: reasonFor(metrics?.trackingErrorUnavailableReason),
            informationRatio: metrics?.informationRatio ?? null,
            informationRatioUnavailableReason: reasonFor(
                metrics?.informationRatioUnavailableReason,
            ),
            metricsPendingFillNote: pendingNote,
            orders: this.getOrders(),
            fills: this.derived.appliedFills.map((fill) => ({
                orderId: fill.orderId,
                instrumentId: fill.instrumentId,
                side: fill.side,
                filledQuantity: fill.filledQuantity,
                executionAt: fill.executionAt,
                executedPriceMinorUnits: fill.executedPriceMinorUnits,
                grossMinorUnits: fill.grossMinorUnits,
                fixedFeeMinorUnits: fill.fixedFeeMinorUnits,
                proportionalCommissionMinorUnits: fill.proportionalCommissionMinorUnits,
                slippageMinorUnits: fill.slippageMinorUnits,
                taxMinorUnits: fill.taxMinorUnits,
                paperNetCashMinorUnits: fill.paperNetCashMinorUnits,
            })),
            events: this.getEvents(),
            limitations,
        };
    }
}

/** Create an isolated paper portfolio. See `PaperPortfolio` for the full contract. */
export function createPaperPortfolio(configuration: PaperPortfolioConfiguration): PaperPortfolio {
    return new PaperPortfolio(configuration);
}
