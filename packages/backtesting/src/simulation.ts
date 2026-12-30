import { analyzeInvestmentDrawdownMath, calculateXirr } from '@pfo/calculators';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    CorporateActionEvidence,
    IsoTimestamp
} from './contracts.js';
import type { DecisionTimeView } from './decision-time-projection.js';
import { buildDecisionTimeViews, projectDecisionView } from './decision-time-projection.js';
import type { MetricsConfigurationProvenance, SimulationMetricsConfiguration } from './benchmark-metrics.js';
import { computeRiskMetrics, validateMetricsConfiguration } from './benchmark-metrics.js';
import type { RunTradeStatistics } from './run-metrics.js';
import { computeCagr, computeExposure, computeTradeStatistics } from './run-metrics.js';
import type {
    CorporateActionAdjustmentPolicies,
    CorporateActionAdjustmentRecord
} from './corporate-action-adjustments.js';
import {
    computeDividendCreditMinorUnits,
    computeSplitRestatedQuantityScaled,
    describeCorporateActionAdjustments,
    resolveCorporateActionAdjustments
} from './corporate-action-adjustments.js';
import type {
    SimulationLotSizeRule,
    SimulationQuantityPolicies,
    SimulationTickSizeRule
} from './quantity-policies.js';
import {
    describeSimulationQuantityPolicies,
    fromScaledQuantity,
    largestRepresentableQuantity,
    representabilityStep,
    resolveSimulationQuantityPolicies,
    roundToNearestTick,
    toScaledQuantity
} from './quantity-policies.js';
import type { TerminalValuationBreakdown } from './terminal-valuation.js';
import {
    buildCashAdjustedValuationBreakdown,
    TERMINAL_VALUATION_DISCLOSURE,
    TERMINAL_VALUATION_METHODOLOGY
} from './terminal-valuation.js';

export * from './terminal-valuation.js';

/**
 * Deterministic historical backtesting simulator — TIME-005 / TIME-006.
 *
 * The simulator's ONLY information source for decisions is the
 * TIME-007/UNI-007 decision-time projection (`buildDecisionTimeViews()`).
 * It never reads unprojected bars, memberships or datasets directly for a
 * decision: the strategy callback receives one `DecisionTimeView` per
 * decision time, and every order is checked against that view's visible
 * bars and membership. There is no parallel data-visibility
 * implementation for decisions.
 *
 * Execution model — next-eligible-trading-session open
 * (ADR-IPM-08 §2.5, acceptance TIME-006 / EXEC-001; engine version
 * `simulation-v2-next-bar-open`):
 *
 * - A decision at time T is evaluated on the projected view at T only.
 *   A signal generated from a completed bar can NEVER execute on that
 *   same bar: the earliest fill is the open of the next eligible trading
 *   session after T.
 * - The next eligible session is taken from the configured trading
 *   calendar (`expectedBarEndAt`), never inferred from weekdays, holidays
 *   or dataset gaps. A dataset bar for a date the calendar does not list
 *   is not an eligible session and is never used as a fill bar.
 * - The fill bar is the dataset bar for that next session. Its session
 *   must not yet have opened at the decision time (`startAt > T`): a
 *   decision made mid-session cannot fill at that session's open, which
 *   is already in the past, so the engine moves to the following
 *   calendar session. If the next session has no bar in the dataset, the
 *   order is rejected with an explicit reason — the engine never skips
 *   ahead to a later session to hide the missing data, never carries a
 *   stale price forward and never interpolates or invents a price.
 * - Fill-bar visibility rule (adopted here, see also ADR §2.5 and §6):
 *   (1) the fill bar's session opens strictly after the decision time,
 *   so no information from that session could have informed the
 *   decision; (2) its `endAt` is an expected session end in the
 *   configured calendar; (3) its `recordedAt` is at or before the run's
 *   `recordedAtCutoff` — the fill bar is resolved from the same run
 *   knowledge state the projection replays, so a version recorded after
 *   the cutoff is never used; (4) an `availableAt` must be present for
 *   the fill bar — availability evidence is never inferred — but it is
 *   NOT required to precede the fill, because the bar-level
 *   `availableAt` attests publication of the complete daily bar (which
 *   happens at or after the session close) while the fill consumes only
 *   the bar's `open`, which is observable by market participants at the
 *   session open; (5) among versions of the same fill bar, the latest
 *   `recordedAt` wins, then the latest `availableAt` — the same replay
 *   semantics the projection uses for decisions — so a correction
 *   recorded before the cutoff may change the fill open relative to what
 *   was observable at the open; this is disclosed in every run result
 *   and is a property of the run's fixed knowledge state, not of the
 *   decision (the decision never sees the fill bar); an exact tie with
 *   conflicting values withholds the fill and is disclosed instead of
 *   guessed; (6) only the `open` is used for the fill price — the fill
 *   bar's high, low and close are never used to inform the decision or
 *   the fill, and the close is never used as a fill price.
 * - The fill bar's realised volume is used ONLY as a retrospective
 *   volume-participation check (`floor(volume * maxVolumeParticipation)`):
 *   total session volume is knowable only after the session closes, so
 *   the cap is an ex-post liquidity constraint on the fill, never a
 *   decision-time input. This is disclosed in every run result.
 * - Membership is checked twice: at the decision time (an order for a
 *   non-member is rejected at placement) and at the fill session open
 *   (via the projection at the fill bar's `startAt`; an instrument that
 *   left the universe before its fill session opens is rejected at
 *   settlement). Late-arriving and corrected bars follow the projection's
 *   bitemporal rules for decisions; a late-arriving fill bar is still
 *   usable for its open under the fill-bar rule above, because the open
 *   was observable at the session open — what the late arrival withholds
 *   is the bar from earlier DECISIONS, never a fill for a decision that
 *   could not have seen it.
 * - Fills are settled chronologically, not at decision time. An order
 *   placed at T is pending until its fill session opens; pending fills
 *   settle before the next decision at or after their session open, in
 *   fill-time order, and any fills still pending after the last decision
 *   settle before metrics are computed. A strategy therefore never sees
 *   a pending fill in its portfolio snapshot, and a later decision made
 *   before an earlier order's fill session opens cannot spend or sell
 *   what has not yet filled. Cash/holdings affordability for a fill is
 *   evaluated at settlement time, in settlement order.
 * - If no next eligible session exists, or its bar is missing,
 *   unusable, ambiguous or outside the run knowledge state, the order
 *   is recorded as rejected/unfilled with an explicit reason and the
 *   remainder expires; it is never carried to a later decision.
 * - Optional fill-completion embargo (`fillCompletionEmbargoEndAt`,
 *   ruling 2A / DEC-0020): when the caller supplies an embargo end, an
 *   order whose resolved fill session would not complete within it —
 *   the fill bar's `endAt` is after the embargo end — is refused at
 *   fill scheduling and recorded as rejected with an explicit embargo
 *   reason; it is never executed and never merely disclosed. A fill
 *   session ending exactly at the embargo end completes within it and
 *   is allowed. Completion is judged by the session end, not the open,
 *   because the volume-participation cap consumes the fill session's
 *   realised volume, which is knowable only at that session's close:
 *   a session spilling past the embargo end would leak beyond-embargo
 *   information into the fill. When no embargo is supplied, fills are
 *   scheduled exactly as before. Walk-forward evaluation supplies the
 *   embargo for out-of-sample windows only (see `./walk-forward.ts`).
 * - Every execution record retains the signal time (`signalAt`), the
 *   execution time (`executionAt`, the fill session open), the reference
 *   (fill) bar, the fill price and rejection reasons.
 *
 * Money: the repo has no integer minor-unit convention (prices and initial
 * capital are major-unit numbers), so this simulator converts to integer
 * minor units (paise, 1/100 INR) for ALL cash accounting and never
 * accumulates floating-point cash. A major-unit amount that is not
 * representable in whole paise (within 1e-6) is rejected rather than
 * rounded silently. Rounding inside a fill is `Math.round` (half up for the
 * positive amounts involved) on the slippage-adjusted price and on the
 * proportional commission; both roundings are recorded per fill so the
 * cash movement reconciles exactly. Floating point is used only for
 * reported ratios (total return, drawdown, XIRR), never for cash.
 * Only INR is supported: it is the NSE first-release currency and the
 * only currency with a documented 1/100 minor unit here. Any other run
 * currency is rejected rather than assuming a minor-unit scale.
 *
 * Costs and slippage: the caller must configure them explicitly in
 * `SimulationExecutionAssumptions` — fixed fee, proportional commission
 * and slippage, each present even when zero. A missing field rejects the
 * run; zero is never assumed. The slippage in the assumptions must equal
 * the run configuration's `execution.slippageBasisPoints`; two different
 * slippage values would be ambiguous, so a mismatch rejects the run.
 * Slippage moves the fill price against the trader (buys pay more, sells
 * receive less) and is recorded separately from commission and fees.
 * Costs and slippage apply to the ACTUAL execution price (the fill bar's
 * open), never to the signal bar's close.
 *
 * Volume: the run configuration's `maxVolumeParticipation` caps aggregate
 * filled quantity at `floor(volume * participation)` per instrument and
 * fill bar. Buys and sells consume the same allowance in settlement order.
 * A fill bar with no volume rejects the order
 * (`missingVolumePolicy: 'reject-order'`). If the requested quantity
 * exceeds the cap, the configuration's `insufficientVolumePolicy`
 * applies: `partial-fill` caps the fill at the cap, `reject-order`
 * rejects the whole order.
 *
 * Corporate actions: ENFORCED from evidence, fail-closed (CORP-002–
 * CORP-006). The run validation context may carry corporate-action
 * evidence (`CorporateActionEvidence`: split, dividend, rights, merger,
 * spin-off, delisting, with instrument, effectiveAt, availableAt,
 * recordedAt, source evidence and the per-type numeric field — a split
 * factor or a dividend amount in integer paise — where the type defines
 * one). The run configuration's `corporateActionPolicy` is explicitly
 * required (no silent default) and is enforced by validation before any
 * decision is computed: total-return-adjusted prices are rejected
 * outright (CORP-002); a split-adjusted dataset plus a separately
 * supplied in-window split event is rejected as double counting
 * (CORP-005); `reject-any-action` rejects the run for any in-window
 * event; `exclude-affected-periods` and `require-complete-events`
 * reject the run for an in-window rights, merger, spin-off or delisting
 * event, whose semantics are not modelled and are never approximated
 * as a trade, fee, tax or cash movement (CORP-006); and
 * `require-complete-events` additionally rejects an in-window
 * split/dividend event that became knowable only after its effective
 * time (CORP-004). What the policies DO, for in-window split and
 * dividend events only, is exclude the affected instrument from
 * decisions and fills at/after the event's effective time, once the
 * event is knowable at that time (decision-time visibility from the
 * projection, re-checked at the fill session open) — orders for an
 * excluded instrument are rejected with an explicit reason naming the
 * event. By default no policy adjusts a price, a holding quantity or
 * cash: a split never restates historical bars or holdings, and a
 * dividend never credits cash in this engine. The ONLY exceptions
 * are the explicit opt-in adjustments in
 * `./corporate-action-adjustments.ts` (CORP-007–CORP-008): when the
 * caller enables `splitRestatement`, holdings are multiplied by the
 * evidenced split factor at the first decision where the split is
 * visible (bars and prices are never restated); when the caller
 * enables `dividendCashCredit`, cash is credited by holdings x the
 * evidenced dividend per share at the event's effective time (no
 * pay-date or tax modelling). Both opt-ins are disabled by default,
 * are labelled caller assumptions in every run result, apply once
 * per event, and are recorded per application in
 * `corporateActionAdjustmentsApplied`. Evidence that is absent
 * cannot be detected: a run with no corporate-action evidence
 * proceeds only with that limitation recorded. An ambiguous
 * correction (conflicting versions of one action sharing recordedAt and
 * availableAt) makes the run unavailable rather than guessed.
 * Evidence for an instrument not selected, or effective outside the run
 * window, is validated but not enforced.
 *
 * Valuation: holdings are valued at the last visible close in the
 * decision view. A holding with no visible bar in a view is valued at
 * its latest fill price (its actual transaction price — the only
 * non-fabricated price available for it) and that cost-basis valuation
 * is disclosed; a stale or later price is never substituted.
 *
 * Quantity policies (lot size, tick size, fractional shares, short
 * positions) — see `packages/backtesting/src/quantity-policies.ts`:
 * no NSE lot size, tick size, fractional-share permission or short-sale
 * rule is invented. Lot and tick sizes apply ONLY where the caller
 * supplies an explicit per-instrument rule (`SimulationQuantityPolicies`
 * on the run input); there is no per-run default and no instrument
 * without a rule is constrained. A lot rule rejects a non-multiple
 * order or rounds it down to whole lots, exactly as the rule says,
 * and a partial fill (cash, holdings or volume cap) is likewise
 * capped down to whole lots so a fill never strands an odd lot.
 * A tick rule constrains only the executed (slippage-adjusted) fill
 * price to the caller-supplied grid (anchored at zero minor units):
 * it rejects an off-grid fill price or rounds it to the nearest tick,
 * exactly as the rule says, and the rounding is recorded per fill as
 * `tickAdjustmentMinorUnits` so the slippage figure stays pure
 * slippage. Fractional shares are rejected by default; the explicit
 * opt-in (`fractionalShares: { enabled: true, maxDecimalPlaces }`) is
 * labelled a caller assumption in every run result, quantities are
 * held internally as scaled integers so no floating-point quantity
 * ever enters cash accounting, and a fill quantity is reduced to the
 * largest quantity whose fill value is representable in whole paise
 * (recorded as a partial-fill shortfall) — amounts are never rounded
 * silently. Short positions are rejected, always: borrow cost and
 * margin semantics are undecided, so no short-selling opt-in exists
 * and any other shortPositions mode rejects the run. Every policy is
 * validated fail-closed and recorded in the run result.
 *
 * Determinism: no clock, randomness or network access. Identical inputs
 * (in any input order the projection already normalises) produce
 * identical results. Inputs are never mutated. The simulated portfolio
 * is isolated: no household ledger, cash ledger, FIFO lot, valuation or
 * statement collection is touched.
 *
 * Metrics reuse the existing deterministic calculators rather than
 * inventing formulas: max drawdown via `analyzeInvestmentDrawdownMath`
 * (flow-adjusted wealth index over the per-decision portfolio values;
 * there are no external flows after initial capital, so this is the
 * peak-to-trough path of the simulated portfolio value) and XIRR via
 * `calculateXirr` (initial capital as the outflow at the run start,
 * final portfolio value — after all pending fills have settled — as the
 * inflow at the last decision time). Benchmark and risk-adjusted
 * metrics (volatility, Sharpe, Sortino, turnover, benchmark
 * comparison) are computed only under an explicit
 * `SimulationMetricsConfiguration` (see `./benchmark-metrics.ts`):
 * no benchmark or risk-free rate is ever defaulted, and a metric
 * that cannot be computed from the available data is reported as
 * unavailable with its reason, never as a partial or guessed number.
 */

export const SIMULATION_ENGINE_VERSION = 'simulation-v2-next-bar-open';
export const SIMULATION_EXECUTION_TIMING = 'next-bar-open' as const;

/**
 * Prefix of the rejection reason recorded when the fill-completion
 * embargo (ruling 2A / DEC-0020) refuses an order at fill scheduling.
 * Exported so callers that impose the embargo (walk-forward
 * out-of-sample windows) can identify embargo refusals in the order
 * audit trail without matching on free text.
 */
export const FILL_EMBARGO_REJECTION_PREFIX = 'Fill-completion embargo:' as const;

/** A strategy's order intent at one decision time. Quantities are whole shares unless the run opts in to fractional shares (see `SimulationQuantityPolicies`). */
export interface SimulationOrderIntent {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    /** Whole shares by default (strictly positive); a decimal quantity only when fractional shares are explicitly opted in. */
    readonly quantity: number;
}

export interface SimulationPortfolioSnapshot {
    readonly decisionAt: IsoTimestamp;
    readonly cashMinorUnits: number;
    /** Holdings sorted by instrumentId. */
    readonly holdings: readonly SimulationHolding[];
    /** Unsettled buy quantities reserved across decisions, at no future fill price. */
    readonly pendingBuys?: readonly SimulationHolding[];
}

export interface SimulationHolding {
    readonly instrumentId: string;
    readonly quantity: number;
}

/**
 * Strategy contract. The callback receives ONLY the projected view for
 * its decision time plus the simulated portfolio snapshot — never the
 * full dataset, never a future bar, never an unprojected observation.
 * The snapshot contains only settled cash and holdings: fills for orders
 * placed at earlier decisions that have not yet reached their fill
 * session open are pending and are not in the snapshot.
 * It must be deterministic for identical inputs.
 */
export interface SimulationStrategy {
    readonly id: string;
    readonly version: string;
    readonly implementationDigest: string;
    readonly parametersDigest: string;
    evaluate(
        view: DecisionTimeView,
        portfolio: SimulationPortfolioSnapshot
    ): readonly SimulationOrderIntent[];
}

/**
 * Explicit execution assumptions. Every cost/slippage field is optional
 * in the type ONLY so that a missing field can be detected and rejected;
 * a valid run must supply all three, including an explicit zero.
 */
export interface SimulationExecutionAssumptions {
    /** Fixed fee per filled order, in minor units (paise). Explicit zero allowed; missing rejected. */
    readonly fixedFeeMinorUnits?: number;
    /** Proportional commission in basis points of gross fill value. Explicit zero allowed; missing rejected. */
    readonly proportionalCommissionBasisPoints?: number;
    /** Slippage in basis points, applied against the trader. Must equal configuration.execution.slippageBasisPoints. */
    readonly slippageBasisPoints?: number;
    /**
     * The only supported partial-fill policy. An order fills up to what
     * cash, holdings and the volume cap allow; the remainder is recorded
     * as an explicit shortfall and expires.
     */
    readonly partialFillPolicy: 'partial-fill';
}

export interface SimulationRunInput {
    readonly configuration: BacktestRunConfiguration;
    readonly context: BacktestRunValidationContext;
    /** Strictly increasing decision times, each within the backtest window. */
    readonly decisionTimes: readonly IsoTimestamp[];
    readonly strategy: SimulationStrategy;
    readonly executionAssumptions: SimulationExecutionAssumptions;
    /**
     * Optional explicit benchmark and risk-adjusted metrics
     * configuration (`./benchmark-metrics.ts`). When absent, every
     * benchmark/risk-adjusted metric is reported unavailable with a
     * "not requested" reason and the run still reports total return,
     * max drawdown and XIRR. A supplied configuration is validated
     * fail-closed before the run: Sharpe without an explicit
     * risk-free rate, Sortino without an explicit minimum acceptable
     * return, or benchmark comparison without an explicit benchmark
     * dataset rejects the run.
     */
    readonly metricsConfiguration?: SimulationMetricsConfiguration;
    /**
     * Optional lot-size / tick-size / fractional-share / short-position
     * policies. When absent, the defaults apply: whole shares, no lot or
     * tick assumption, fractional shares rejected, short positions
     * rejected. See `packages/backtesting/src/quantity-policies.ts`.
     */
    readonly quantityPolicies?: SimulationQuantityPolicies;
    /**
     * Optional corporate-action adjustment opt-ins (CORP-007–CORP-008,
     * `./corporate-action-adjustments.ts`). When absent, both
     * adjustments are disabled: no split restatement and no dividend
     * cash credit are ever applied. Enabling either is a labelled
     * caller assumption, applies once per visible event, and is
     * recorded per application in the run result.
     */
    readonly corporateActionAdjustments?: CorporateActionAdjustmentPolicies;
    /**
     * Optional fill-completion embargo end (ruling 2A / DEC-0020).
     * When supplied, an order whose resolved fill session would end
     * after this time is refused at fill scheduling and recorded as
     * rejected (reason prefixed with `FILL_EMBARGO_REJECTION_PREFIX`);
     * it is never executed. A fill session ending exactly at this
     * time completes within the embargo and is allowed. When absent —
     * the default — no embargo applies and fills are scheduled
     * exactly as before. Walk-forward evaluation supplies the window
     * end for out-of-sample windows only; in-sample windows and
     * standalone runs are unaffected unless the caller opts in here.
     */
    readonly fillCompletionEmbargoEndAt?: IsoTimestamp;
}

export type SimulationOrderStatus = 'filled' | 'partially-filled' | 'rejected';

export interface SimulationOrderResult {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly requestedQuantity: number;
    readonly filledQuantity: number;
    readonly shortfallQuantity: number;
    readonly shortfallReasons: readonly string[];
    readonly status: SimulationOrderStatus;
    /** The decision time that produced this order (the signal time). */
    readonly signalAt: IsoTimestamp;
    /** The fill session open at which the order executed; null when nothing filled. */
    readonly executionAt: IsoTimestamp | null;
    /** Fill bar's open (minor units) that the fill price derives from, when a fill bar was resolved. */
    readonly referenceOpenMinorUnits: number | null;
    readonly fillBarStartAt: IsoTimestamp | null;
    readonly fillBarEndAt: IsoTimestamp | null;
    /** Executed price per share in minor units, after slippage. Null when nothing filled. */
    readonly executedPriceMinorUnits: number | null;
    /**
     * Tick-grid adjustment applied to the slippage-adjusted fill price,
     * in minor units per share (executed price minus slippage-adjusted
     * price): zero when no tick rule applies or the price was already
     * on-grid. Kept separate so `slippageMinorUnits` stays pure slippage.
     */
    readonly tickAdjustmentMinorUnits: number;
    readonly grossMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    readonly slippageMinorUnits: number;
    /** Net cash movement: negative for a buy (cash out), positive for a sell (cash in). */
    readonly netCashMinorUnits: number;
    /** Whole-bar cap before earlier fills. The order may use only the remaining quantity. */
    readonly volumeCapQuantity: number | null;
}

export interface SimulationDecisionResult {
    readonly decisionAt: IsoTimestamp;
    readonly memberInstrumentIds: readonly string[];
    readonly survivorshipBiasStatement: string;
    readonly disclosures: readonly string[];
    readonly withheldBarCount: number;
    readonly withheldMembershipCount: number;
    /** Instruments excluded from orders at this decision by corporate-action evidence (split/dividend, effective and knowable). */
    readonly excludedByCorporateActionInstrumentIds: readonly string[];
    /** Corporate-action evidence records withheld from this decision's view. */
    readonly withheldCorporateActionCount: number;
    readonly orders: readonly SimulationOrderResult[];
    readonly cashMinorUnits: number;
    readonly holdings: readonly SimulationHolding[];
    readonly portfolioValueMinorUnits: number;
}

export interface SimulationMetrics {
    readonly initialCapitalMinorUnits: number;
    /**
     * Terminal (final) portfolio value: a hybrid cash-adjusted total
     * (settled cash plus holdings at the latest visible close, or the
     * latest fill price where no bar is visible). It is NOT a verified
     * market price — see `terminalValuation` for the methodology label
     * and the cash vs holdings breakdown (ruling 1A).
     */
    readonly finalPortfolioValueMinorUnits: number;
    /** Settled cash component of the terminal value, disclosed separately. */
    readonly finalCashMinorUnits: number;
    /** Holdings component of the terminal value (final value minus final cash). */
    readonly finalHoldingsValueMinorUnits: number;
    /** Methodology label + cash/holdings breakdown of the terminal value. */
    readonly terminalValuation: TerminalValuationBreakdown;
    readonly totalReturn: number | null;
    readonly totalReturnUnavailableReason: string | null;
    readonly totalCostsMinorUnits: number;
    readonly totalSlippageMinorUnits: number;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    readonly drawdownPeakAt: IsoTimestamp | null;
    readonly drawdownTroughAt: IsoTimestamp | null;
    readonly drawdownRecoveryAt: IsoTimestamp | null;
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    /**
     * CAGR (Mission 7, `./run-metrics.ts`): (final / initial) ^
     * (1 / years) - 1 over the run window in 365.25-day years. A
     * different annualisation of the same outcome as XIRR, reported
     * alongside it, never substituted for it.
     */
    readonly cagr: number | null;
    readonly cagrUnavailableReason: string | null;
    /** Win rate over closed trades (Mission 7, `./run-metrics.ts`). */
    readonly winRate: number | null;
    readonly winRateUnavailableReason: string | null;
    /** FIFO trade statistics (Mission 7, `./run-metrics.ts`). */
    readonly tradeStatistics: RunTradeStatistics;
    /** Average invested fraction over decisions (Mission 7). */
    readonly averageExposure: number | null;
    readonly averageExposureUnavailableReason: string | null;
    /** Largest invested fraction over decisions (Mission 7). */
    readonly maxExposure: number | null;
    readonly maxExposureUnavailableReason: string | null;
    /** Share of decisions holding at least one position (Mission 7). */
    readonly timeInMarket: number | null;
    readonly timeInMarketUnavailableReason: string | null;
    /**
     * Benchmark and risk-adjusted metrics (IPM-08.4, see
     * `./benchmark-metrics.ts`). Each is null with an explicit reason
     * when it was not requested, when its explicit configuration was
     * missing, or when the data cannot support it. Ratios are
     * floating-point reports only, never used for cash accounting.
     */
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
    /** Full provenance of the metrics configuration: what was requested, the explicit rates, and the benchmark id/version/digest. */
    readonly metricsConfiguration: MetricsConfigurationProvenance;
}

export interface SimulationRunResult {
    readonly runId: string;
    readonly engineVersion: string;
    readonly executionTiming: typeof SIMULATION_EXECUTION_TIMING;
    readonly executionTimingLimitation: string;
    readonly strategy: {
        readonly id: string;
        readonly version: string;
        readonly implementationDigest: string;
        readonly parametersDigest: string;
    };
    readonly configurationId: string;
    readonly currency: Currency;
    readonly recordedAtCutoff: IsoTimestamp;
    readonly datasetVersions: ReadonlyArray<{
        readonly id: string;
        readonly version: number;
        readonly contentDigest: string;
        readonly instrumentId: string;
    }>;
    readonly universe: { readonly id: string; readonly version: number };
    readonly calendar: { readonly id: string; readonly version: number };
    readonly executionAssumptions: {
        readonly fixedFeeMinorUnits: number;
        readonly proportionalCommissionBasisPoints: number;
        readonly slippageBasisPoints: number;
        readonly partialFillPolicy: 'partial-fill';
        readonly maxVolumeParticipation: number;
        readonly insufficientVolumePolicy: 'partial-fill' | 'reject-order';
    };
    readonly corporateActionPolicy: BacktestRunConfiguration['corporateActionPolicy'];
    readonly corporateActionLimitation: string;
    /**
     * Resolved corporate-action adjustment opt-ins actually applied to
     * this run (CORP-007–CORP-008). Both are false by default; an
     * enabled adjustment is a labelled caller assumption.
     */
    readonly corporateActionAdjustments: {
        readonly splitRestatementEnabled: boolean;
        readonly dividendCashCreditEnabled: boolean;
    };
    readonly corporateActionAdjustmentLimitation: string;
    /**
     * Every corporate-action adjustment applied in this run, in
     * application order (one record per event, at most). Empty when
     * both opt-ins are disabled or no eligible event was visible
     * while a holding was held — which is not evidence that no action
     * occurred.
     */
    readonly corporateActionAdjustmentsApplied: readonly CorporateActionAdjustmentRecord[];
    /**
     * Corporate-action evidence enforced for this run: the supplied
     * records for selected instruments whose effective time falls in
     * the run window, sorted by instrumentId, effectiveAt, eventId.
     * Empty when no evidence was supplied — which is not evidence that
     * no action occurred.
     */
    readonly corporateActionEvents: readonly CorporateActionEvidence[];
    /** Resolved lot/tick/fractional/short policies actually applied to this run (sorted by instrumentId). */
    readonly quantityPolicies: {
        readonly lotSizeRules: readonly SimulationLotSizeRule[];
        readonly tickSizeRules: readonly SimulationTickSizeRule[];
        readonly fractionalSharesEnabled: boolean;
        readonly fractionalMaxDecimalPlaces: number | null;
        readonly shortPositionsMode: 'rejected';
    };
    readonly quantityPolicyLimitation: string;
    readonly survivorshipBiasStatement: string;
    readonly decisions: readonly SimulationDecisionResult[];
    readonly metrics: SimulationMetrics;
    readonly limitations: readonly string[];
    readonly disclosures: readonly string[];
}

const EXECUTION_TIMING_LIMITATION =
    'Next-bar-open execution: fills execute at the open of the next eligible trading session after the decision time, per the configured trading calendar. '
    + 'A signal computed from a bar close never executes on that same bar, so this engine satisfies ADR-IPM-08 §2.5 and acceptance TIME-006/EXEC-001. '
    + 'Fill-bar visibility: the fill bar must be for a calendar session opening strictly after the decision time, with recordedAt at or before the run recordedAt cutoff and an availableAt present; only its open is used for the fill price. '
    + 'Fill-bar versions are resolved from the run knowledge state (latest recordedAt wins), so a correction recorded before the cutoff may change the fill open relative to what was observable at the open; the decision itself never sees the fill bar. '
    + 'The volume-participation cap is a retrospective check against the fill bar realised volume, which is knowable only after the session closes. '
    + 'All orders for the same instrument and fill bar share one volume cap in settlement order across both sides. '
    + 'No intraday execution, no limit/stop orders, no order-book depth, price impact or queue priority.';

const CORPORATE_ACTION_LIMITATION =
    'Corporate actions are enforced from supplied evidence under the explicitly configured corporateActionPolicy (CORP-002–CORP-006): '
    + 'total-return-adjusted prices are rejected outright; a split-adjusted dataset plus a separately supplied in-window split event is rejected as double counting; '
    + 'reject-any-action rejects the run for any in-window event; exclude-affected-periods and require-complete-events exclude the affected instrument from decisions and fills at/after a split or dividend event once it is effective and knowable, and reject the run for a rights, merger, spin-off or delisting event, whose semantics are not modelled; '
    + 'require-complete-events additionally rejects an in-window split/dividend event knowable only after its effective time. '
    + 'No policy adjusts a price, a holding quantity or cash: a split never restates historical bars or holdings, and a dividend never credits cash — those adjustments are not implemented and remain open business decisions. '
    + 'Evidence that is absent cannot be detected: a run with no corporate-action evidence proceeds only with this limitation recorded, and absence of evidence is not evidence that no action occurred. '
    + 'An ambiguous correction to an action makes the run unavailable rather than guessed.';

/**
 * The corporate-action limitation for a run, given its resolved
 * adjustment opt-ins. With both opt-ins disabled this is exactly
 * `CORPORATE_ACTION_LIMITATION` (the pre-existing wording, which
 * existing tests assert). With an opt-in enabled, the "no policy
 * adjusts" sentence is replaced by the precise enabled-adjustment
 * wording: the base sentence would otherwise be false for that run.
 */
function corporateActionLimitationFor(resolved: {
    readonly splitRestatementEnabled: boolean;
    readonly dividendCashCreditEnabled: boolean;
}): string {
    if (!resolved.splitRestatementEnabled && !resolved.dividendCashCreditEnabled) {
        return CORPORATE_ACTION_LIMITATION;
    }
    const enabled: string[] = [];
    if (resolved.splitRestatementEnabled) {
        enabled.push('split holding-quantity restatement (CORP-007)');
    }
    if (resolved.dividendCashCreditEnabled) {
        enabled.push('dividend cash credit (CORP-008)');
    }
    return CORPORATE_ACTION_LIMITATION.replace(
        'No policy adjusts a price, a holding quantity or cash: a split never restates historical bars or holdings, and a dividend never credits cash — those adjustments are not implemented and remain open business decisions. ',
        `The only adjustments applied are the explicitly opted-in caller assumptions: ${enabled.join(' and ')}. `
        + 'No other policy adjusts a price, a holding quantity or cash: historical bars are never restated, and no adjustment other than the opted-in one(s) is applied. '
    );
}

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
}

/** Convert a major-unit amount to integer minor units (paise); reject amounts not representable in whole paise. */
function toMinorUnits(amount: number, label: string): number {
    if (!Number.isFinite(amount)) {
        throw new RangeError(label + ' must be a finite amount.');
    }
    const minor = Math.round(amount * 100);
    if (Math.abs(amount * 100 - minor) > 1e-6) {
        throw new RangeError(label + ' is not representable in whole minor units (paise).');
    }
    if (!Number.isSafeInteger(minor)) {
        throw new RangeError(label + ' exceeds the supported minor-unit range.');
    }
    return minor;
}

function validateExecutionAssumptions(
    assumptions: SimulationExecutionAssumptions,
    configuration: BacktestRunConfiguration
): {
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionBasisPoints: number;
    readonly slippageBasisPoints: number;
} {
    if (assumptions.fixedFeeMinorUnits === undefined) {
        throw new RangeError('Execution assumptions must explicitly configure a fixed fee (including zero); no cost is assumed.');
    }
    if (assumptions.proportionalCommissionBasisPoints === undefined) {
        throw new RangeError('Execution assumptions must explicitly configure a proportional commission (including zero); no cost is assumed.');
    }
    if (assumptions.slippageBasisPoints === undefined) {
        throw new RangeError('Execution assumptions must explicitly configure slippage in basis points (including zero); no slippage is assumed.');
    }
    const { fixedFeeMinorUnits, proportionalCommissionBasisPoints, slippageBasisPoints } = assumptions;
    if (!Number.isSafeInteger(fixedFeeMinorUnits) || fixedFeeMinorUnits < 0) {
        throw new RangeError('Fixed fee must be a non-negative integer number of minor units.');
    }
    if (!Number.isFinite(proportionalCommissionBasisPoints) || proportionalCommissionBasisPoints < 0
        || proportionalCommissionBasisPoints > 10_000) {
        throw new RangeError('Proportional commission must be between zero and 10000 basis points.');
    }
    if (!Number.isFinite(slippageBasisPoints) || slippageBasisPoints < 0 || slippageBasisPoints > 10_000) {
        throw new RangeError('Slippage must be between zero and 10000 basis points.');
    }
    if (slippageBasisPoints !== configuration.execution.slippageBasisPoints) {
        throw new RangeError(
            `Execution-assumption slippage (${String(slippageBasisPoints)} bps) does not match the run configuration slippage `
            + `(${String(configuration.execution.slippageBasisPoints)} bps); two slippage values would be ambiguous.`
        );
    }
    if ((assumptions.partialFillPolicy as string) !== 'partial-fill') {
        throw new RangeError('The only supported partial-fill policy is partial-fill: fill what cash, holdings and the volume cap allow and record the shortfall.');
    }
    return { fixedFeeMinorUnits, proportionalCommissionBasisPoints, slippageBasisPoints };
}

function validateStrategy(strategy: SimulationStrategy, configuration: BacktestRunConfiguration): void {
    const digestPattern = /^[a-f0-9]{64}$/u;
    if (typeof strategy.id !== 'string' || strategy.id.trim() === '') {
        throw new RangeError('Strategy ID must be a non-empty string.');
    }
    if (typeof strategy.version !== 'string' || strategy.version.trim() === '') {
        throw new RangeError('Strategy version must be a non-empty string.');
    }
    if (!digestPattern.test(strategy.implementationDigest) || !digestPattern.test(strategy.parametersDigest)) {
        throw new RangeError('Strategy implementation and parameters digests must be lowercase SHA-256 hex digests.');
    }
    const configured = configuration.strategy;
    if (strategy.id !== configured.id || strategy.version !== configured.version
        || strategy.implementationDigest !== configured.implementationDigest
        || strategy.parametersDigest !== configured.parametersDigest) {
        throw new RangeError('The supplied strategy does not match the strategy descriptor in the run configuration.');
    }
    if (typeof strategy.evaluate !== 'function') {
        throw new RangeError('Strategy must provide an evaluate function.');
    }
}

function latestVisibleBar(view: DecisionTimeView, instrumentId: string): BacktestBarObservation | undefined {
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
 * Largest quantity (in scaled units, a multiple of `step`) at or below
 * `qMaxScaled` whose total buy cost (price + fee + commission) fits in
 * `cashMinorUnits`. `qMaxScaled` must already be a multiple of `step`,
 * so every candidate quantity has a whole-paise gross at this price.
 * With scale 1 and step 1 this is the original whole-share computation.
 */
function affordableBuyQuantity(
    qMaxScaled: number,
    priceMinorUnits: number,
    fixedFeeMinorUnits: number,
    commissionBasisPoints: number,
    cashMinorUnits: number,
    scale: number,
    step: number
): number {
    if (qMaxScaled < step || cashMinorUnits <= fixedFeeMinorUnits) {
        return 0;
    }
    const grossFor = (quantityScaled: number): number => (quantityScaled * priceMinorUnits) / scale;
    const buyCost = (quantityScaled: number): number => grossFor(quantityScaled) + fixedFeeMinorUnits
        + Math.round((grossFor(quantityScaled) * commissionBasisPoints) / 10_000);
    const maxUnits = Math.floor(qMaxScaled / step);
    const grossPerStep = grossFor(step);
    const denominator = grossPerStep * (1 + commissionBasisPoints / 10_000);
    let units = Math.min(maxUnits, Math.floor((cashMinorUnits - fixedFeeMinorUnits) / denominator));
    if (units < 0) {
        units = 0;
    }
    // Rounding on commission can move the analytic estimate by at most a few steps; adjust exactly.
    while (units > 0 && buyCost(units * step) > cashMinorUnits) {
        units -= 1;
    }
    while (units < maxUnits && buyCost((units + 1) * step) <= cashMinorUnits) {
        units += 1;
    }
    return units * step;
}

function computeMetrics(
    configuration: BacktestRunConfiguration,
    decisionTimes: readonly IsoTimestamp[],
    decisions: readonly SimulationDecisionResult[],
    initialCapitalMinorUnits: number,
    finalPortfolioValueMinorUnits: number,
    finalCashMinorUnits: number,
    terminalValuation: TerminalValuationBreakdown,
    totalCostsMinorUnits: number,
    totalSlippageMinorUnits: number,
    corporateActionAdjustmentsApplied: readonly CorporateActionAdjustmentRecord[] = []
): Omit<SimulationMetrics, 'volatility' | 'volatilityUnavailableReason' | 'sharpeRatio' | 'sharpeRatioUnavailableReason' | 'sortinoRatio' | 'sortinoRatioUnavailableReason' | 'turnover' | 'turnoverUnavailableReason' | 'benchmarkTotalReturn' | 'benchmarkTotalReturnUnavailableReason' | 'alphaVsBenchmark' | 'alphaVsBenchmarkUnavailableReason' | 'trackingError' | 'trackingErrorUnavailableReason' | 'informationRatio' | 'informationRatioUnavailableReason' | 'metricsConfiguration'> {
    const totalReturn = initialCapitalMinorUnits > 0
        ? (finalPortfolioValueMinorUnits - initialCapitalMinorUnits) / initialCapitalMinorUnits
        : null;
    const totalReturnUnavailableReason = totalReturn === null ? 'Initial capital must be positive to compute total return.' : null;

    let maxDrawdown: number | null = null;
    let maxDrawdownUnavailableReason: string | null = null;
    let drawdownPeakAt: IsoTimestamp | null = null;
    let drawdownTroughAt: IsoTimestamp | null = null;
    let drawdownRecoveryAt: IsoTimestamp | null = null;
    if (decisions.length < 2) {
        maxDrawdownUnavailableReason = 'At least two decision valuations are required to compute maximum drawdown.';
    } else if (decisions.some((decision) => decision.portfolioValueMinorUnits <= 0)) {
        maxDrawdownUnavailableReason = 'A non-positive portfolio valuation cannot be used as a drawdown denominator.';
    } else {
        const firstDecisionAt = decisionTimes[0];
        const lastDecisionAt = decisionTimes[decisionTimes.length - 1];
        if (firstDecisionAt !== undefined && lastDecisionAt !== undefined) {
            const drawdown = analyzeInvestmentDrawdownMath({
                scopeId: configuration.id,
                currency: configuration.currency,
                startAt: firstDecisionAt,
                endAt: lastDecisionAt,
                recordedAtCutoff: configuration.recordedAtCutoff,
                observations: decisions.map((decision, index) => ({
                    id: `simulation-drawdown-${String(index)}`,
                    scopeId: configuration.id,
                    currency: configuration.currency,
                    kind: 'DailyClose' as const,
                    effectiveAt: decision.decisionAt,
                    recordedAt: configuration.recordedAtCutoff,
                    portfolioValue: decision.portfolioValueMinorUnits / 100,
                    complete: true
                })),
                expectedDailyCloseAt: [...decisionTimes],
                externalFlows: []
            });
            if (drawdown.status === 'available') {
                maxDrawdown = drawdown.maximumDrawdown;
                drawdownPeakAt = drawdown.peakAt;
                drawdownTroughAt = drawdown.troughAt;
                drawdownRecoveryAt = drawdown.recoveryAt;
            } else {
                maxDrawdownUnavailableReason = drawdown.reason ?? 'Maximum drawdown is unavailable for these valuations.';
            }
        }
    }

    let xirr: number | null = null;
    let xirrUnavailableReason: string | null = null;
    const lastDecisionAt = decisionTimes[decisionTimes.length - 1];
    if (lastDecisionAt === undefined || lastDecisionAt <= configuration.startAt) {
        xirrUnavailableReason = 'XIRR requires a final valuation after the run start.';
    } else if (finalPortfolioValueMinorUnits <= 0) {
        xirrUnavailableReason = 'XIRR requires a positive final portfolio value.';
    } else {
        try {
            xirr = calculateXirr([
                { amount: -initialCapitalMinorUnits / 100, date: new Date(configuration.startAt) },
                { amount: finalPortfolioValueMinorUnits / 100, date: new Date(lastDecisionAt) }
            ]);
        } catch (error) {
            xirrUnavailableReason = error instanceof Error ? error.message : 'XIRR could not be computed for these cash flows.';
        }
    }

    // Mission 7 run metrics (./run-metrics.ts): CAGR over the run
    // window, FIFO trade statistics and per-decision exposure. Each
    // is null with a reason when it cannot be computed; none of them
    // changes the cash accounting.
    const cagrResult = computeCagrResult(
        configuration,
        decisionTimes,
        initialCapitalMinorUnits,
        finalPortfolioValueMinorUnits
    );
    const tradeStatistics = computeTradeStatistics({
        decisions,
        finalPortfolioValueMinorUnits,
        finalCashMinorUnits,
        corporateActionAdjustmentsApplied
    });
    const exposureResult = computeExposure({ decisions });

    return {
        initialCapitalMinorUnits,
        finalPortfolioValueMinorUnits,
        finalCashMinorUnits,
        finalHoldingsValueMinorUnits: terminalValuation.holdingsValueMinorUnits,
        terminalValuation,
        totalReturn,
        totalReturnUnavailableReason,
        totalCostsMinorUnits,
        totalSlippageMinorUnits,
        maxDrawdown,
        maxDrawdownUnavailableReason,
        drawdownPeakAt,
        drawdownTroughAt,
        drawdownRecoveryAt,
        xirr,
        xirrUnavailableReason,
        ...cagrResult,
        winRate: tradeStatistics.winRate,
        winRateUnavailableReason: tradeStatistics.winRateUnavailableReason,
        tradeStatistics,
        ...exposureResult
    };
}

function computeCagrResult(
    configuration: BacktestRunConfiguration,
    decisionTimes: readonly IsoTimestamp[],
    initialCapitalMinorUnits: number,
    finalPortfolioValueMinorUnits: number
): { readonly cagr: number | null; readonly cagrUnavailableReason: string | null } {
    const lastDecisionAt = decisionTimes[decisionTimes.length - 1];
    if (lastDecisionAt === undefined) {
        return { cagr: null, cagrUnavailableReason: 'CAGR requires at least one decision valuation.' };
    }
    return computeCagr({
        initialCapitalMinorUnits,
        finalPortfolioValueMinorUnits,
        startAt: configuration.startAt,
        endAt: lastDecisionAt
    });
}

/**
 * Resolve the fill bar for an order placed at `decisionAt`: the bar of the
 * next eligible trading session after the decision, taken from the
 * configured calendar. Returns the bar, or a rejection reason when no
 * fill bar may be used. Sessions are walked in calendar order; a session
 * that had already opened by the decision time is skipped (its open is in
 * the past), but a missing or unusable bar for the next session that had
 * not yet opened rejects the order outright — the engine never skips
 * ahead to hide missing data.
 */
function resolveFillBar(
    barsForInstrument: readonly BacktestBarObservation[],
    decisionAt: IsoTimestamp,
    calendarEnds: readonly IsoTimestamp[],
    recordedAtCutoff: IsoTimestamp,
    instrumentId: string
): { readonly bar: BacktestBarObservation } | { readonly rejectionReason: string } {
    for (const sessionEndAt of calendarEnds) {
        if (sessionEndAt <= decisionAt) {
            continue;
        }
        const versions = barsForInstrument.filter((bar) => bar.endAt === sessionEndAt);
        if (versions.length === 0) {
            return {
                rejectionReason:
                    `No fill bar for instrument ${instrumentId} for the next eligible trading session ending ${sessionEndAt} `
                    + `at decision time ${decisionAt}; a missing price is never filled, carried forward or interpolated, and no later session is substituted.`
            };
        }
        const inCutoff = versions.filter((bar) => bar.recordedAt <= recordedAtCutoff);
        if (inCutoff.length === 0) {
            return {
                rejectionReason:
                    `Fill bar for instrument ${instrumentId} for the session ending ${sessionEndAt} was recorded after the run recordedAt cutoff ${recordedAtCutoff}; no version in the run knowledge state exists, so the order is not filled.`
            };
        }
        const evidenced = inCutoff.filter((bar) => bar.availableAt !== undefined);
        if (evidenced.length === 0) {
            return {
                rejectionReason:
                    `Fill bar for instrument ${instrumentId} for the session ending ${sessionEndAt} has no availableAt evidence, so its provenance cannot be established; the order is not filled.`
            };
        }
        const sorted = [...evidenced].sort((a, b) => {
            if (a.recordedAt !== b.recordedAt) {
                return a.recordedAt < b.recordedAt ? 1 : -1;
            }
            if ((a.availableAt ?? '') !== (b.availableAt ?? '')) {
                return (a.availableAt ?? '') < (b.availableAt ?? '') ? 1 : -1;
            }
            return 0;
        });
        const winner = sorted[0];
        if (!winner) {
            return { rejectionReason: `No fill bar version could be resolved for instrument ${instrumentId} for the session ending ${sessionEndAt}.` };
        }
        const tied = sorted.filter((bar) => bar.recordedAt === winner.recordedAt
            && (bar.availableAt ?? '') === (winner.availableAt ?? ''));
        // The fingerprint must cover every field the fill consumes,
        // including startAt (the execution time): tied versions that
        // disagree on the session open are conflicting versions, not
        // interchangeable ones to pick between by input order.
        const fingerprints = new Set(tied.map((bar) => JSON.stringify([
            bar.startAt, bar.open, bar.high, bar.low, bar.close, bar.volume ?? null,
            bar.adjustmentBasis, bar.currency
        ])));
        if (fingerprints.size > 1) {
            return {
                rejectionReason:
                    `Fill bar for instrument ${instrumentId} for the session ending ${sessionEndAt} has ${String(tied.length)} conflicting versions sharing recordedAt ${winner.recordedAt} and availableAt ${winner.availableAt ?? 'unknown'}; no version can be chosen without guessing, so the order is not filled.`
            };
        }
        if (winner.startAt <= decisionAt) {
            // This session had already opened before the decision; its
            // open is in the past, so it cannot be the fill session.
            continue;
        }
        if (!Number.isFinite(winner.open) || winner.open <= 0) {
            return {
                rejectionReason:
                    `Fill bar for instrument ${instrumentId} for the session ending ${sessionEndAt} has no positive open price; a fill price is never invented.`
            };
        }
        return { bar: winner };
    }
    return {
        rejectionReason:
            `No next eligible trading session exists after decision time ${decisionAt} in the configured calendar; the order remains unfilled and expires.`
    };
}

interface WorkingDecision {
    readonly decisionAt: IsoTimestamp;
    readonly memberInstrumentIds: readonly string[];
    readonly survivorshipBiasStatement: string;
    readonly disclosures: readonly string[];
    readonly withheldBarCount: number;
    readonly withheldMembershipCount: number;
    readonly excludedByCorporateActionInstrumentIds: readonly string[];
    readonly withheldCorporateActionCount: number;
    /** One slot per order intent, in intent order; filled in at placement (rejected) or settlement. */
    readonly orderSlots: Array<SimulationOrderResult | null>;
    readonly cashMinorUnits: number;
    readonly holdings: readonly SimulationHolding[];
    readonly portfolioValueMinorUnits: number;
}

interface PendingFill {
    readonly decisionIndex: number;
    readonly intentIndex: number;
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    /** Requested quantity in scaled units (1 unit = 1/`quantityScale` shares). */
    readonly requestedQuantityScaled: number;
    /** Effective quantity in scaled units after lot-size rounding (equals the requested quantity when no rounding applied). */
    readonly quantityScaled: number;
    /** Placement-time notices (e.g. lot-size rounding) carried into the final order result's shortfall reasons. */
    readonly placementNotices: readonly string[];
    readonly fillBar: BacktestBarObservation;
    readonly referenceOpenMinorUnits: number;
}

/**
 * Run a deterministic historical simulation with next-bar-open execution.
 * The decision-time projection (`buildDecisionTimeViews`) is the only
 * source of market data and universe membership for decisions; the
 * strategy sees one projected view per decision time. Fill bars are
 * resolved separately from the dataset evidence under the documented
 * fill-bar visibility rule (calendar session opening after the decision,
 * recordedAt within the run cutoff, availableAt present, only the open
 * used) — a fill bar is never shown to a strategy.
 *
 * Throws (fail-closed, no partial result) on: invalid run configuration,
 * non-increasing or empty decision times, a strategy that does not match
 * the configured descriptor, missing/negative/inconsistent execution
 * assumptions, a non-INR run currency, an amount not representable in
 * whole paise, a total-return-adjusted dataset, an unknown instrument in
 * an order intent, an invalid order quantity, a slippage-adjusted fill
 * price that is not positive, invalid quantity policies (unknown
 * instrument, duplicate or malformed lot/tick rule, fractional shares
 * opted in without a valid precision, or any short-position mode other
 * than 'rejected'), a holding that cannot be valued in whole paise, or
 * negative simulated cash. Corporate-action
 * evidence also throws here (via run validation): malformed or unknown
 * action evidence, evidence recorded after the run cutoff, a missing or
 * unknown corporate-action policy, double counting (split-adjusted prices
 * plus a separately supplied split event), any in-window event under
 * `reject-any-action`, an unhandled action type under the other policies,
 * a late-known action under `require-complete-events`, or an ambiguous
 * correction to an action. Individual
 * orders that cannot be filled (non-member, corporate-action-excluded,
 * no next session, no/missing/
 * ambiguous fill bar, missing volume, insufficient cash or holdings,
 * non-member or corporate-action-excluded at fill time, off-lot quantity,
 * off-tick fill price, no paise-representable fill quantity, or a fill
 * session spilling past a supplied fill-completion embargo end) are recorded as rejected/partially-filled in
 * the audit trail and do not fail the run. Enabling a corporate-action
 * adjustment under `reject-any-action`, a malformed adjustment policy,
 * a split restatement that is not representable at the configured
 * quantity precision, or a dividend credit that is not a whole number
 * of paise also rejects the run fail-closed.
 */
export function runSimulation(input: SimulationRunInput): SimulationRunResult {
    const { configuration, context, strategy } = input;
    if (configuration.currency !== Currency.INR) {
        throw new RangeError('The simulator supports INR only: paise are the documented minor unit and no other minor-unit scale is assumed.');
    }
    if (!Array.isArray(input.decisionTimes) || input.decisionTimes.length === 0) {
        throw new RangeError('A simulation requires at least one decision time.');
    }
    let previousDecisionTime: IsoTimestamp | undefined;
    for (const time of input.decisionTimes) {
        requireTimestamp(time, 'Decision time');
        if (previousDecisionTime !== undefined && time <= previousDecisionTime) {
            throw new RangeError('Decision times must be strictly increasing.');
        }
        previousDecisionTime = time;
    }
    if (input.fillCompletionEmbargoEndAt !== undefined) {
        requireTimestamp(input.fillCompletionEmbargoEndAt, 'Fill-completion embargo end');
    }
    validateStrategy(strategy, configuration);
    const assumptions = validateExecutionAssumptions(input.executionAssumptions, configuration);
    if (input.metricsConfiguration !== undefined) {
        validateMetricsConfiguration(input.metricsConfiguration, configuration);
    }
    const initialCapitalMinorUnits = toMinorUnits(configuration.initialCapital.amount, 'Initial capital');
    if (initialCapitalMinorUnits <= 0) {
        throw new RangeError('Initial capital must be positive.');
    }
    for (const dataset of context.datasets) {
        if (dataset.adjustmentBasis === 'total-return-adjusted') {
            throw new RangeError(
                `Dataset ${dataset.id} uses total-return-adjusted prices, which cannot be treated as executable market prices (CORP-002).`
            );
        }
    }
    // Quantity policies are validated fail-closed before any decision is
    // projected: an invalid lot/tick/fractional/short configuration
    // rejects the run rather than running with a silent default.
    const knownInstrumentIds = new Set(context.datasets.map((dataset) => dataset.instrument.instrumentId));
    const quantityPolicies = resolveSimulationQuantityPolicies(input.quantityPolicies, knownInstrumentIds);
    const quantityScale = quantityPolicies.quantityScale;
    const quantityPolicyLimitation = describeSimulationQuantityPolicies(quantityPolicies);

    // Corporate-action adjustment opt-ins (CORP-007–CORP-008) are
    // validated fail-closed before any decision is projected:
    // malformed policies, or an enabled adjustment under
    // `reject-any-action`, reject the run rather than running with a
    // silent default. Both default to disabled.
    const corporateActionAdjustments = resolveCorporateActionAdjustments(
        input.corporateActionAdjustments, configuration.corporateActionPolicy
    );
    const corporateActionLimitation = corporateActionLimitationFor(corporateActionAdjustments);
    const corporateActionAdjustmentLimitation = describeCorporateActionAdjustments(corporateActionAdjustments);
    const appliedAdjustmentEventIds = new Set<string>();
    const corporateActionAdjustmentsApplied: CorporateActionAdjustmentRecord[] = [];

    // The projection is the only information source for decisions: it
    // validates the run configuration first, then resolves one view per
    // decision time. No decision is ever computed from unprojected data.
    const views = buildDecisionTimeViews(configuration, context, input.decisionTimes);
    const allBars = context.datasets.flatMap((dataset) => dataset.bars);
    const barsByInstrument = new Map<string, BacktestBarObservation[]>();
    for (const bar of allBars) {
        const group = barsByInstrument.get(bar.instrumentId) ?? [];
        group.push(bar);
        barsByInstrument.set(bar.instrumentId, group);
    }
    const calendarEnds = [...context.calendar.coverage.expectedBarEndAt].sort();
    const fillTimeViewCache = new Map<IsoTimestamp, DecisionTimeView>();
    const viewAt = (at: IsoTimestamp): DecisionTimeView => {
        const cached = fillTimeViewCache.get(at);
        if (cached !== undefined) {
            return cached;
        }
        const fillView = projectDecisionView({
            decisionAt: at,
            recordedAtCutoff: configuration.recordedAtCutoff,
            bars: allBars,
            memberships: context.universe.memberships,
            corporateActions: context.corporateActions ?? [],
            universePointInTimeComplete: context.universe.pointInTimeComplete,
            universeSelection: configuration.universeSelection,
            survivorshipBiasAcknowledged: configuration.survivorshipBiasAcknowledged
        });
        fillTimeViewCache.set(at, fillView);
        return fillView;
    };
    const membersAt = (fillStartAt: IsoTimestamp): readonly string[] => viewAt(fillStartAt).memberInstrumentIds;

    /**
     * Instruments excluded by corporate-action evidence at a view's time.
     * Only split and dividend events exclude: their visible versions are
     * already effective and knowable at the view's time (the projection
     * guarantees both), and the policy has already passed validation —
     * under `reject-any-action` no in-window event can exist at all, so
     * this returns empty there. Unhandled types never reach this helper:
     * validation rejects the run for them. The `effectiveAt` check is
     * repeated here as defence in depth. Exclusion blocks ORDERS only;
     * it never adjusts a price, a holding or cash.
     */
    const corporateActionExcludedIds = (view: DecisionTimeView): readonly string[] => {
        if (configuration.corporateActionPolicy === 'reject-any-action') {
            return [];
        }
        const excluded = new Set<string>();
        for (const event of view.corporateActions) {
            if ((event.type === 'split' || event.type === 'dividend') && event.effectiveAt <= view.decisionAt) {
                excluded.add(event.instrumentId);
            }
        }
        return [...excluded].sort();
    };
    const corporateActionExclusionReasons = (view: DecisionTimeView, instrumentId: string): readonly string[] => {
        const reasons: string[] = [];
        for (const event of view.corporateActions) {
            if (event.instrumentId === instrumentId && (event.type === 'split' || event.type === 'dividend')) {
                reasons.push(
                    `Instrument ${instrumentId} is excluded by a ${event.type} corporate action (event ${event.eventId}, effective ${event.effectiveAt}) under policy '${configuration.corporateActionPolicy}'; no price, holding or cash adjustment is applied, so orders for the affected instrument are not filled.`
                );
            }
        }
        return reasons;
    };

    let cashMinorUnits = initialCapitalMinorUnits;
    const holdings = new Map<string, number>();
    const lastFillPriceMinorUnits = new Map<string, number>();
    const workingDecisions: WorkingDecision[] = [];
    const pendingFills: PendingFill[] = [];
    let totalCostsMinorUnits = 0;
    let totalSlippageMinorUnits = 0;
    /** Fills that actually executed, for corporate-action basis checks. */
    const settledFills: Array<{ readonly instrumentId: string; readonly executionAt: IsoTimestamp }> = [];
    const allDisclosures: string[] = [];

    /**
     * Value holdings at the last visible close (or latest fill price).
     * Holding quantities are scaled integers (1 unit = 1/`quantityScale`
     * shares), so a holding's value is `quantityScaled * price / scale`
     * minor units; a value that is not a whole number of paise rejects
     * the run rather than being rounded — with whole shares (scale 1)
     * this can never trigger.
     */
    const valueHoldings = (
        view: DecisionTimeView,
        holdingEntries: ReadonlyArray<readonly [string, number]>
    ): {
        readonly valueMinorUnits: number;
        readonly holdingsValueMinorUnits: number;
        readonly visibleCloseInstrumentIds: readonly string[];
        readonly fillPriceInstrumentIds: readonly string[];
    } => {
        let holdingsValue = 0;
        const visibleClose: string[] = [];
        const fillPrice: string[] = [];
        for (const [instrumentId, quantityScaled] of holdingEntries) {
            const bar = latestVisibleBar(view, instrumentId);
            const priceMinorUnits = bar !== undefined
                ? toMinorUnits(bar.close, `Bar close for ${instrumentId}`)
                : lastFillPriceMinorUnits.get(instrumentId);
            if (priceMinorUnits === undefined) {
                throw new RangeError(
                    `Holding in ${instrumentId} cannot be valued at ${view.decisionAt}: no visible bar and no fill price; a stale or later price is never substituted.`
                );
            }
            const valueScaled = quantityScaled * priceMinorUnits;
            if (valueScaled % quantityScale !== 0) {
                throw new RangeError(
                    `Holding in ${instrumentId} of ${String(fromScaledQuantity(quantityScaled, quantityScale))} share(s) cannot be valued in whole minor units (paise) `
                    + `at ${view.decisionAt}: the holding value is not representable in whole paise, and no rounding is applied.`
                );
            }
            if (bar === undefined) {
                fillPrice.push(instrumentId);
            } else {
                visibleClose.push(instrumentId);
            }
            holdingsValue += valueScaled / quantityScale;
        }
        return {
            valueMinorUnits: cashMinorUnits + holdingsValue,
            holdingsValueMinorUnits: holdingsValue,
            visibleCloseInstrumentIds: visibleClose,
            fillPriceInstrumentIds: fillPrice
        };
    };

    const sortedHoldings = (): readonly SimulationHolding[] => [...holdings.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([instrumentId, quantityScaled]) => ({ instrumentId, quantity: fromScaledQuantity(quantityScaled, quantityScale) }));

    // Accumulate executed quantities in scaled units so fractional fills
    // consume exactly their share, even across different signal times.
    const consumedVolumeScaled = new Map<string, number>();

    /**
     * Settle one pending fill at its session open, in settlement order.
     * Affordability (cash for buys, holdings for sells) is evaluated
     * against the simulated state at settlement time. The completed
     * order result is written into its decision's order slot.
     */
    const settleFill = (pending: PendingFill): void => {
        const decision = workingDecisions[pending.decisionIndex];
        if (!decision) {
            throw new RangeError('Pending fill references a decision that does not exist; the run cannot continue.');
        }
        const { fillBar } = pending;
        const shortfallReasons: string[] = [];
        let filledQuantityScaled = 0;
        let volumeCapQuantity: number | null = null;
        let tickAdjustmentMinorUnits = 0;

        const isMemberAtFill = membersAt(fillBar.startAt).includes(pending.instrumentId);
        if (!isMemberAtFill) {
            shortfallReasons.push(
                `Instrument ${pending.instrumentId} is not a member of the universe at the fill session open ${fillBar.startAt}; an order for an instrument that left the universe before its fill is never filled.`
            );
        } else if (corporateActionExcludedIds(viewAt(fillBar.startAt)).includes(pending.instrumentId)) {
            // Re-checked at the fill session open, not just at the
            // decision: an order placed before a split/dividend took
            // effect must not fill at a post-action open.
            shortfallReasons.push(...corporateActionExclusionReasons(viewAt(fillBar.startAt), pending.instrumentId));
        } else if (fillBar.volume === undefined) {
            shortfallReasons.push(
                `Fill bar for instrument ${pending.instrumentId} at ${fillBar.startAt} has no volume; missing-volume orders are rejected, unlimited liquidity is never assumed.`
            );
        } else {
            volumeCapQuantity = Math.floor(fillBar.volume * configuration.execution.maxVolumeParticipation);
            const barKey = JSON.stringify([pending.instrumentId, fillBar.startAt, fillBar.endAt]);
            const consumedScaled = consumedVolumeScaled.get(barKey) ?? 0;
            const volumeCapScaled = volumeCapQuantity * quantityScale - consumedScaled;
            if (!Number.isSafeInteger(volumeCapScaled) || volumeCapScaled < 0) {
                throw new RangeError('Remaining volume-participation cap is outside the safe scaled quantity range.');
            }
            const availableQuantity = fromScaledQuantity(volumeCapScaled, quantityScale);
            if (volumeCapScaled === 0) {
                shortfallReasons.push(
                    `Volume-participation cap for instrument ${pending.instrumentId} at ${fillBar.startAt} allows zero shares after prior fills.`
                );
            } else if (pending.quantityScaled > volumeCapScaled
                && configuration.execution.insufficientVolumePolicy === 'reject-order') {
                shortfallReasons.push(
                    `Requested quantity ${String(fromScaledQuantity(pending.quantityScaled, quantityScale))} exceeds the remaining volume-participation cap ${String(availableQuantity)} and the insufficient-volume policy is reject-order.`
                );
            } else {
                if (pending.quantityScaled > volumeCapScaled) {
                    shortfallReasons.push(
                        `Requested quantity ${String(fromScaledQuantity(pending.quantityScaled, quantityScale))} exceeds the remaining volume-participation cap ${String(availableQuantity)}; the fill is capped under the partial-fill policy.`
                    );
                }
                const slippageFactor = pending.side === 'buy'
                    ? 1 + assumptions.slippageBasisPoints / 10_000
                    : 1 - assumptions.slippageBasisPoints / 10_000;
                const slippageAdjustedPrice = Math.round(pending.referenceOpenMinorUnits * slippageFactor);
                if (slippageAdjustedPrice <= 0) {
                    throw new RangeError(
                        `Slippage-adjusted execution price for ${pending.instrumentId} is not positive at ${fillBar.startAt}; the run cannot invent a fill price.`
                    );
                }
                // Tick size constrains only the executed fill price, never
                // the evidenced fill-bar open. The grid is anchored at
                // zero minor units.
                let executedPriceMinorUnits = slippageAdjustedPrice;
                let tickRejected = false;
                const tickRule = quantityPolicies.tickSizeByInstrument.get(pending.instrumentId);
                if (tickRule !== undefined && slippageAdjustedPrice % tickRule.tickSizeMinorUnits !== 0) {
                    if (tickRule.offGridPolicy === 'reject-order') {
                        tickRejected = true;
                        shortfallReasons.push(
                            `Slippage-adjusted fill price ${String(slippageAdjustedPrice)} minor units for instrument ${pending.instrumentId} at ${fillBar.startAt} `
                            + `is not a multiple of the configured tick size ${String(tickRule.tickSizeMinorUnits)} minor units, and the tick-size policy is reject-order.`
                        );
                    } else {
                        executedPriceMinorUnits = roundToNearestTick(slippageAdjustedPrice, tickRule.tickSizeMinorUnits);
                        if (executedPriceMinorUnits <= 0) {
                            tickRejected = true;
                            shortfallReasons.push(
                                `Slippage-adjusted fill price ${String(slippageAdjustedPrice)} minor units for instrument ${pending.instrumentId} at ${fillBar.startAt} `
                                + `rounds to zero on the configured tick size ${String(tickRule.tickSizeMinorUnits)} minor units; no fill price is invented.`
                            );
                        } else {
                            tickAdjustmentMinorUnits = executedPriceMinorUnits - slippageAdjustedPrice;
                        }
                    }
                }
                if (!tickRejected) {
                    // Integer-paise accounting: a fill quantity must have
                    // a whole-paise value at the executed price, at the
                    // reference open (so the slippage figure is whole
                    // paise) and at the slippage-adjusted price. The step
                    // below is the smallest quantity with that property;
                    // the fill is reduced to a multiple of it and the
                    // reduction is recorded, never rounded silently.
                    const step = representabilityStep(
                        [executedPriceMinorUnits, pending.referenceOpenMinorUnits, slippageAdjustedPrice],
                        quantityScale
                    );
                    if (pending.side === 'buy') {
                        const cappedScaled = Math.min(pending.quantityScaled, volumeCapScaled);
                        const representableCapped = largestRepresentableQuantity(cappedScaled, step);
                        if (representableCapped < cappedScaled) {
                            shortfallReasons.push(
                                `Fill quantity is reduced to ${String(fromScaledQuantity(representableCapped, quantityScale))} share(s): `
                                + `no larger quantity up to ${String(fromScaledQuantity(cappedScaled, quantityScale))} has a fill value representable in whole minor units (paise) at the fill price.`
                            );
                        }
                        filledQuantityScaled = affordableBuyQuantity(
                            representableCapped, executedPriceMinorUnits, assumptions.fixedFeeMinorUnits,
                            assumptions.proportionalCommissionBasisPoints, cashMinorUnits, quantityScale, step
                        );
                        if (filledQuantityScaled < representableCapped) {
                            shortfallReasons.push(
                                `Cash after costs allows only ${String(fromScaledQuantity(filledQuantityScaled, quantityScale))} of ${String(fromScaledQuantity(representableCapped, quantityScale))} share(s); the remainder is recorded as a shortfall and expires.`
                            );
                        }
                    } else {
                        const heldScaled = holdings.get(pending.instrumentId) ?? 0;
                        const cappedScaled = Math.min(pending.quantityScaled, volumeCapScaled, heldScaled);
                        if (pending.quantityScaled > heldScaled) {
                            shortfallReasons.push(
                                `Holdings of ${String(fromScaledQuantity(heldScaled, quantityScale))} share(s) are below the requested ${String(fromScaledQuantity(pending.quantityScaled, quantityScale))}; no short position is created.`
                            );
                        }
                        const representableCapped = largestRepresentableQuantity(cappedScaled, step);
                        if (representableCapped < cappedScaled) {
                            shortfallReasons.push(
                                `Fill quantity is reduced to ${String(fromScaledQuantity(representableCapped, quantityScale))} share(s): `
                                + `no larger quantity up to ${String(fromScaledQuantity(cappedScaled, quantityScale))} has a fill value representable in whole minor units (paise) at the fill price.`
                            );
                        }
                        // Selling must not take cash negative: net proceeds after costs must cover any cash deficit.
                        const grossFor = (quantityScaled: number): number =>
                            (quantityScaled * executedPriceMinorUnits) / quantityScale;
                        const netFor = (quantityScaled: number): number => grossFor(quantityScaled)
                            - assumptions.fixedFeeMinorUnits
                            - Math.round((grossFor(quantityScaled) * assumptions.proportionalCommissionBasisPoints) / 10_000);
                        if (representableCapped > 0 && cashMinorUnits + netFor(representableCapped) < 0) {
                            shortfallReasons.push(
                                'Sale proceeds after costs would take cash negative; the order is not filled.'
                            );
                        } else {
                            filledQuantityScaled = representableCapped;
                        }
                    }
                }
                // A partial fill must also respect the lot rule: capping
                // by cash, holdings or volume alone could fill a
                // non-multiple quantity and strand an odd lot that no
                // later lot-multiple order could fully close. Cap down
                // to whole lots (recorded); a cap below one lot fills
                // nothing. Rounding down preserves paise
                // representability: a lot is a whole number of shares,
                // hence a multiple of the representability step.
                const lotRule = quantityPolicies.lotSizeByInstrument.get(pending.instrumentId);
                if (lotRule !== undefined && filledQuantityScaled > 0) {
                    const lotScaled = lotRule.lotSize * quantityScale;
                    const lotCappedScaled = Math.floor(filledQuantityScaled / lotScaled) * lotScaled;
                    if (lotCappedScaled < filledQuantityScaled) {
                        shortfallReasons.push(
                            `Fill quantity is capped to ${String(fromScaledQuantity(lotCappedScaled, quantityScale))} share(s) to make whole lots of ${String(lotRule.lotSize)} share(s) under the lot-size policy; a partial fill never strands an odd lot.`
                        );
                        filledQuantityScaled = lotCappedScaled;
                        if (pending.side === 'sell' && filledQuantityScaled > 0) {
                            // The smaller sale must still not take cash
                            // negative after costs (the fixed fee is
                            // unchanged, so net proceeds only shrink).
                            const grossMinorUnits = (filledQuantityScaled * executedPriceMinorUnits) / quantityScale;
                            const netMinorUnits = grossMinorUnits - assumptions.fixedFeeMinorUnits
                                - Math.round((grossMinorUnits * assumptions.proportionalCommissionBasisPoints) / 10_000);
                            if (cashMinorUnits + netMinorUnits < 0) {
                                shortfallReasons.push(
                                    'Sale proceeds after costs at the whole-lot quantity would take cash negative; the order is not filled.'
                                );
                                filledQuantityScaled = 0;
                            }
                        }
                    }
                }
                if (filledQuantityScaled > 0) {
                    const executedPrice = executedPriceMinorUnits;
                    const grossMinorUnits = (filledQuantityScaled * executedPrice) / quantityScale;
                    const fixedFeeMinorUnits = assumptions.fixedFeeMinorUnits;
                    const proportionalCommissionMinorUnits = Math.round(
                        (grossMinorUnits * assumptions.proportionalCommissionBasisPoints) / 10_000
                    );
                    const slippageMinorUnits = (Math.abs(slippageAdjustedPrice - pending.referenceOpenMinorUnits) * filledQuantityScaled) / quantityScale;
                    const netCashMinorUnits = pending.side === 'buy'
                        ? -(grossMinorUnits + fixedFeeMinorUnits + proportionalCommissionMinorUnits)
                        : grossMinorUnits - fixedFeeMinorUnits - proportionalCommissionMinorUnits;
                    if (pending.side === 'buy') {
                        cashMinorUnits += netCashMinorUnits;
                        holdings.set(pending.instrumentId, (holdings.get(pending.instrumentId) ?? 0) + filledQuantityScaled);
                    } else {
                        cashMinorUnits += netCashMinorUnits;
                        const remaining = (holdings.get(pending.instrumentId) ?? 0) - filledQuantityScaled;
                        if (remaining === 0) {
                            holdings.delete(pending.instrumentId);
                        } else {
                            holdings.set(pending.instrumentId, remaining);
                        }
                    }
                    consumedVolumeScaled.set(barKey, consumedScaled + filledQuantityScaled);
                    lastFillPriceMinorUnits.set(pending.instrumentId, executedPrice);
                    settledFills.push({ instrumentId: pending.instrumentId, executionAt: fillBar.startAt });
                    totalCostsMinorUnits += fixedFeeMinorUnits + proportionalCommissionMinorUnits;
                    totalSlippageMinorUnits += slippageMinorUnits;
                    decision.orderSlots[pending.intentIndex] = {
                        instrumentId: pending.instrumentId,
                        side: pending.side,
                        requestedQuantity: fromScaledQuantity(pending.requestedQuantityScaled, quantityScale),
                        filledQuantity: fromScaledQuantity(filledQuantityScaled, quantityScale),
                        shortfallQuantity: fromScaledQuantity(pending.requestedQuantityScaled - filledQuantityScaled, quantityScale),
                        shortfallReasons: [...pending.placementNotices, ...shortfallReasons],
                        status: filledQuantityScaled === pending.requestedQuantityScaled ? 'filled' : 'partially-filled',
                        signalAt: decision.decisionAt,
                        executionAt: fillBar.startAt,
                        referenceOpenMinorUnits: pending.referenceOpenMinorUnits,
                        fillBarStartAt: fillBar.startAt,
                        fillBarEndAt: fillBar.endAt,
                        executedPriceMinorUnits: executedPrice,
                        tickAdjustmentMinorUnits,
                        grossMinorUnits,
                        fixedFeeMinorUnits,
                        proportionalCommissionMinorUnits,
                        slippageMinorUnits,
                        netCashMinorUnits,
                        volumeCapQuantity
                    };
                    if (cashMinorUnits < 0) {
                        throw new RangeError(`Simulated cash became negative at fill ${fillBar.startAt}; accounting failed closed.`);
                    }
                    return;
                }
            }
        }
        decision.orderSlots[pending.intentIndex] = {
            instrumentId: pending.instrumentId,
            side: pending.side,
            requestedQuantity: fromScaledQuantity(pending.requestedQuantityScaled, quantityScale),
            filledQuantity: 0,
            shortfallQuantity: fromScaledQuantity(pending.requestedQuantityScaled, quantityScale),
            shortfallReasons: [...pending.placementNotices, ...shortfallReasons],
            status: 'rejected',
            signalAt: decision.decisionAt,
            executionAt: null,
            referenceOpenMinorUnits: pending.referenceOpenMinorUnits,
            fillBarStartAt: fillBar.startAt,
            fillBarEndAt: fillBar.endAt,
            executedPriceMinorUnits: null,
            tickAdjustmentMinorUnits: 0,
            grossMinorUnits: 0,
            fixedFeeMinorUnits: 0,
            proportionalCommissionMinorUnits: 0,
            slippageMinorUnits: 0,
            netCashMinorUnits: 0,
            volumeCapQuantity
        };
    };

    const settleDueFills = (upToAt: IsoTimestamp): void => {
        const due = pendingFills
            .filter((pending) => pending.fillBar.startAt <= upToAt)
            .sort((a, b) => {
                if (a.fillBar.startAt !== b.fillBar.startAt) {
                    return a.fillBar.startAt < b.fillBar.startAt ? -1 : 1;
                }
                if (a.decisionIndex !== b.decisionIndex) {
                    return a.decisionIndex - b.decisionIndex;
                }
                return a.intentIndex - b.intentIndex;
            });
        for (const pending of due) {
            settleFill(pending);
            const index = pendingFills.indexOf(pending);
            if (index >= 0) {
                pendingFills.splice(index, 1);
            }
        }
    };

    for (const [decisionIndex, view] of views.entries()) {
        // Settle every pending fill whose session has opened by this
        // decision time, before the strategy sees the portfolio.
        settleDueFills(view.decisionAt);

        // Corporate-action adjustments (CORP-007–CORP-008, opt-in
        // only): at the first decision where a split/dividend event is
        // visible (effective and knowable), apply it once — after
        // pending fills settle, before the strategy sees the portfolio,
        // so the strategy sees restated holdings and credited cash.
        // Events are applied in deterministic order (effectiveAt, then
        // eventId); a split and a dividend for the same instrument
        // effective at the same time therefore apply in eventId order,
        // which is a documented caller assumption. Adjustments never
        // lift the corporate-action exclusion below.
        const visibleAdjustableEvents = [...view.corporateActions]
            .filter((event) => (event.type === 'split' || event.type === 'dividend')
                && event.effectiveAt <= view.decisionAt
                && !appliedAdjustmentEventIds.has(event.eventId))
            .sort((a, b) => {
                if (a.effectiveAt !== b.effectiveAt) {
                    return a.effectiveAt < b.effectiveAt ? -1 : 1;
                }
                return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
            });
        const adjustmentDisclosures: string[] = [];
        for (const event of visibleAdjustableEvents) {
            const adjustmentEnabled = event.type === 'split'
                ? corporateActionAdjustments.splitRestatementEnabled
                : corporateActionAdjustments.dividendCashCreditEnabled;
            if (adjustmentEnabled) {
                // The adjustment basis is holdings at the effective
                // time. A fill that executed at/after the effective
                // time but before the event became knowable (so the
                // fill-time exclusion could not block it) has already
                // changed holdings in post-action terms: restating or
                // crediting the current holding would multiply
                // post-split shares again / credit dividend on
                // ex-dividend purchases (or miss a seller's
                // entitlement). Fail closed rather than misapply.
                const postEffectiveFill = settledFills.find(
                    (fill) => fill.instrumentId === event.instrumentId
                        && fill.executionAt >= event.effectiveAt,
                );
                if (postEffectiveFill !== undefined) {
                    throw new RangeError(
                        `Corporate-action adjustment for event ${event.eventId} (${event.type}, effective ${event.effectiveAt}) cannot be applied: a fill for ${event.instrumentId} executed at ${postEffectiveFill.executionAt}, at or after the effective time but before the event became knowable, so current holdings are not the effective-time basis; the run is unavailable rather than restating/crediting the wrong holding.`,
                    );
                }
            }
            if (event.type === 'split' && corporateActionAdjustments.splitRestatementEnabled) {
                if (event.factor === undefined) {
                    throw new RangeError(
                        `Split event ${event.eventId} for ${event.instrumentId} carries no evidenced factor; a split factor is never fabricated.`
                    );
                }
                const quantityBeforeScaled = holdings.get(event.instrumentId) ?? 0;
                const quantityAfterScaled = computeSplitRestatedQuantityScaled(
                    quantityBeforeScaled, event.factor, quantityScale
                );
                if (quantityAfterScaled === 0) {
                    holdings.delete(event.instrumentId);
                } else {
                    holdings.set(event.instrumentId, quantityAfterScaled);
                }
                appliedAdjustmentEventIds.add(event.eventId);
                corporateActionAdjustmentsApplied.push({
                    eventId: event.eventId,
                    instrumentId: event.instrumentId,
                    type: 'split',
                    effectiveAt: event.effectiveAt,
                    appliedAt: view.decisionAt,
                    quantityBeforeShares: fromScaledQuantity(quantityBeforeScaled, quantityScale),
                    quantityAfterShares: fromScaledQuantity(quantityAfterScaled, quantityScale),
                    cashCreditMinorUnits: 0,
                    factor: event.factor,
                    amountPerShareMinorUnits: null
                });
                adjustmentDisclosures.push(
                    `Split restatement applied at ${view.decisionAt} for ${event.instrumentId} (event ${event.eventId}, factor ${String(event.factor)}, effective ${event.effectiveAt}): `
                    + `holdings ${String(fromScaledQuantity(quantityBeforeScaled, quantityScale))} -> ${String(fromScaledQuantity(quantityAfterScaled, quantityScale))} share(s); `
                    + 'historical bars and prices were not restated (caller assumption, CORP-007).'
                );
            } else if (event.type === 'dividend' && corporateActionAdjustments.dividendCashCreditEnabled) {
                if (event.amountPerShareMinorUnits === undefined) {
                    throw new RangeError(
                        `Dividend event ${event.eventId} for ${event.instrumentId} carries no evidenced dividend per share; a dividend amount is never fabricated.`
                    );
                }
                const quantityBeforeScaled = holdings.get(event.instrumentId) ?? 0;
                const creditMinorUnits = computeDividendCreditMinorUnits(
                    quantityBeforeScaled, event.amountPerShareMinorUnits, quantityScale
                );
                cashMinorUnits += creditMinorUnits;
                appliedAdjustmentEventIds.add(event.eventId);
                corporateActionAdjustmentsApplied.push({
                    eventId: event.eventId,
                    instrumentId: event.instrumentId,
                    type: 'dividend',
                    effectiveAt: event.effectiveAt,
                    appliedAt: view.decisionAt,
                    quantityBeforeShares: fromScaledQuantity(quantityBeforeScaled, quantityScale),
                    quantityAfterShares: fromScaledQuantity(quantityBeforeScaled, quantityScale),
                    cashCreditMinorUnits: creditMinorUnits,
                    factor: null,
                    amountPerShareMinorUnits: event.amountPerShareMinorUnits
                });
                adjustmentDisclosures.push(
                    `Dividend cash credit applied at ${view.decisionAt} for ${event.instrumentId} (event ${event.eventId}, effective ${event.effectiveAt}): `
                    + `${String(fromScaledQuantity(quantityBeforeScaled, quantityScale))} share(s) x ${String(event.amountPerShareMinorUnits)} minor units = ${String(creditMinorUnits)} minor units credited; `
                    + 'no pay-date or tax modelling (caller assumption, CORP-008).'
                );
            }
        }

        const snapshotHoldings = sortedHoldings();
        // The strategy receives a sanitized copy of the view, never
        // the audit view itself: withheld bars/memberships/corporate
        // actions and the disclosures naming them describe information
        // that was NOT knowable at the decision time (a future
        // dividend's type and effective date, a future membership),
        // so handing them to the strategy would be look-ahead
        // leakage contradicting the projection's visibility rule.
        // Visible bars/actions are copied and frozen so a strategy
        // cannot mutate the engine's evidence (valuation, fill bars
        // and later views share those objects) or later decisions.
        const strategyView: DecisionTimeView = Object.freeze({
            decisionAt: view.decisionAt,
            recordedAtCutoff: view.recordedAtCutoff,
            bars: Object.freeze(view.bars.map((bar) => Object.freeze({ ...bar }))),
            memberInstrumentIds: Object.freeze([...view.memberInstrumentIds]),
            withheldBars: Object.freeze([]),
            withheldMemberships: Object.freeze([]),
            unknownMembershipInstrumentIds: Object.freeze([]),
            corporateActions: Object.freeze(
                view.corporateActions.map((event) => Object.freeze({ ...event })),
            ),
            withheldCorporateActions: Object.freeze([]),
            disclosures: Object.freeze([]),
            survivorshipBiasStatement:
                'Survivorship-bias statement is recorded in the run result; withheld-evidence details are not exposed to the strategy at decision time.',
        });
        const rawIntents: unknown = strategy.evaluate(strategyView, {
            decisionAt: view.decisionAt,
            cashMinorUnits,
            holdings: snapshotHoldings,
            pendingBuys: pendingFills
                .filter((pending) => pending.side === 'buy')
                .map((pending) => ({
                    instrumentId: pending.instrumentId,
                    quantity: fromScaledQuantity(pending.quantityScaled, quantityScale),
                })),
        });
        if (!Array.isArray(rawIntents)) {
            throw new RangeError('Strategy evaluate must return an array of order intents.');
        }
        const orderSlots: Array<SimulationOrderResult | null> = [];
        const decisionDisclosures = [...view.disclosures, ...adjustmentDisclosures];
        const excludedByCorporateAction = corporateActionExcludedIds(view);
        if (excludedByCorporateAction.length > 0) {
            decisionDisclosures.push(
                `Instrument(s) excluded from orders at ${view.decisionAt} by corporate-action evidence under policy '${configuration.corporateActionPolicy}': ${excludedByCorporateAction.join(', ')}; no price, holding or cash adjustment is applied.`
            );
        }
        const placementRejectedOrder = (
            intent: SimulationOrderIntent,
            requestedQuantityScaled: number,
            shortfallReasons: readonly string[]
        ): SimulationOrderResult => ({
            instrumentId: intent.instrumentId,
            side: intent.side,
            requestedQuantity: fromScaledQuantity(requestedQuantityScaled, quantityScale),
            filledQuantity: 0,
            shortfallQuantity: fromScaledQuantity(requestedQuantityScaled, quantityScale),
            shortfallReasons,
            status: 'rejected',
            signalAt: view.decisionAt,
            executionAt: null,
            referenceOpenMinorUnits: null,
            fillBarStartAt: null,
            fillBarEndAt: null,
            executedPriceMinorUnits: null,
            tickAdjustmentMinorUnits: 0,
            grossMinorUnits: 0,
            fixedFeeMinorUnits: 0,
            proportionalCommissionMinorUnits: 0,
            slippageMinorUnits: 0,
            netCashMinorUnits: 0,
            volumeCapQuantity: null
        });
        for (const [intentIndex, rawIntent] of rawIntents.entries()) {
            if (typeof rawIntent !== 'object' || rawIntent === null) {
                throw new RangeError('Every order intent must be an object.');
            }
            // Validate the intent's fields as unknown values before
            // narrowing to SimulationOrderIntent: casting first would
            // make the side check a tautology (the type already says
            // 'buy' | 'sell'), so an invalid side would slip through.
            const rawFields = rawIntent as { instrumentId?: unknown; side?: unknown; quantity?: unknown };
            if (typeof rawFields.instrumentId !== 'string' || rawFields.instrumentId === '') {
                throw new RangeError('Order instrumentId must be a non-empty string.');
            }
            if (rawFields.side !== 'buy' && rawFields.side !== 'sell') {
                throw new RangeError('Order side must be buy or sell.');
            }
            const requestedQuantityScaled = toScaledQuantity(
                rawFields.quantity, quantityScale, quantityPolicies.fractionalMaxDecimalPlaces
            );
            const intent: SimulationOrderIntent = {
                instrumentId: rawFields.instrumentId,
                side: rawFields.side,
                quantity: rawFields.quantity as number
            };
            if (!knownInstrumentIds.has(intent.instrumentId)) {
                throw new RangeError(`Order references unknown instrument ${intent.instrumentId}; no dataset in this run covers it.`);
            }
            const isMember = view.memberInstrumentIds.includes(intent.instrumentId);
            if (!isMember) {
                orderSlots[intentIndex] = placementRejectedOrder(intent, requestedQuantityScaled, [
                    `Instrument ${intent.instrumentId} is not a member of the universe at ${view.decisionAt}; non-member orders are never filled.`
                ]);
                continue;
            }
            if (excludedByCorporateAction.includes(intent.instrumentId)) {
                orderSlots[intentIndex] = {
                    instrumentId: intent.instrumentId,
                    side: intent.side,
                    requestedQuantity: intent.quantity,
                    filledQuantity: 0,
                    shortfallQuantity: intent.quantity,
                    shortfallReasons: corporateActionExclusionReasons(view, intent.instrumentId),
                    status: 'rejected',
                    signalAt: view.decisionAt,
                    executionAt: null,
                    referenceOpenMinorUnits: null,
                    fillBarStartAt: null,
                    fillBarEndAt: null,
                    executedPriceMinorUnits: null,
                    tickAdjustmentMinorUnits: 0,
                    grossMinorUnits: 0,
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionMinorUnits: 0,
                    slippageMinorUnits: 0,
                    netCashMinorUnits: 0,
                    volumeCapQuantity: null
                };
                continue;
            }
            // Lot size is an order property, so it is enforced at
            // placement, before any fill bar is resolved. A non-multiple
            // is rejected or rounded down to whole lots, exactly as the
            // configured rule says; a rounding that leaves zero lots
            // rejects the order. The rounding is carried as a placement
            // notice into the final order result.
            let effectiveQuantityScaled = requestedQuantityScaled;
            const placementNotices: string[] = [];
            const lotRule = quantityPolicies.lotSizeByInstrument.get(intent.instrumentId);
            if (lotRule !== undefined) {
                const lotScaled = lotRule.lotSize * quantityScale;
                if (requestedQuantityScaled % lotScaled !== 0) {
                    if (lotRule.nonMultiplePolicy === 'reject-order') {
                        orderSlots[intentIndex] = placementRejectedOrder(intent, requestedQuantityScaled, [
                            `Order quantity ${String(fromScaledQuantity(requestedQuantityScaled, quantityScale))} for instrument ${intent.instrumentId} `
                            + `is not a whole multiple of the configured lot size ${String(lotRule.lotSize)} share(s), and the lot-size policy is reject-order.`
                        ]);
                        continue;
                    }
                    const roundedScaled = Math.floor(requestedQuantityScaled / lotScaled) * lotScaled;
                    if (roundedScaled <= 0) {
                        orderSlots[intentIndex] = placementRejectedOrder(intent, requestedQuantityScaled, [
                            `Order quantity ${String(fromScaledQuantity(requestedQuantityScaled, quantityScale))} for instrument ${intent.instrumentId} `
                            + `is below one whole lot of ${String(lotRule.lotSize)} share(s) and rounds down to zero under the lot-size policy.`
                        ]);
                        continue;
                    }
                    effectiveQuantityScaled = roundedScaled;
                    placementNotices.push(
                        `Order quantity ${String(fromScaledQuantity(requestedQuantityScaled, quantityScale))} for instrument ${intent.instrumentId} `
                        + `rounded down to ${String(fromScaledQuantity(roundedScaled, quantityScale))} share(s) to make whole lots of ${String(lotRule.lotSize)} share(s) under the lot-size policy.`
                    );
                }
            }
            const barsForInstrument = barsByInstrument.get(intent.instrumentId) ?? [];
            const resolved = resolveFillBar(
                barsForInstrument, view.decisionAt, calendarEnds, configuration.recordedAtCutoff, intent.instrumentId
            );
            if ('rejectionReason' in resolved) {
                orderSlots[intentIndex] = placementRejectedOrder(intent, requestedQuantityScaled, [resolved.rejectionReason]);
                continue;
            }
            // Fill-completion embargo (ruling 2A / DEC-0020): when the
            // caller supplied an embargo end, a fill session that would
            // not complete within it (fill bar endAt after the embargo
            // end) is refused here, at fill scheduling — the order is
            // recorded rejected and never becomes a pending fill, so
            // no beyond-embargo price or realised volume can enter the
            // run. A session ending exactly at the embargo end
            // completes within it and proceeds.
            if (input.fillCompletionEmbargoEndAt !== undefined
                && resolved.bar.endAt > input.fillCompletionEmbargoEndAt) {
                orderSlots[intentIndex] = placementRejectedOrder(intent, requestedQuantityScaled, [
                    `${FILL_EMBARGO_REJECTION_PREFIX} order for instrument ${intent.instrumentId} decided at ${view.decisionAt} `
                    + `would fill in the session [${resolved.bar.startAt}, ${resolved.bar.endAt}], which does not complete within `
                    + `the embargo end ${input.fillCompletionEmbargoEndAt}; fill spillover beyond the embargo end is refused, `
                    + 'not executed.'
                ]);
                continue;
            }
            // The order is pending until its fill session opens. Its slot
            // is completed by settleFill() at settlement time.
            orderSlots[intentIndex] = null;
            pendingFills.push({
                decisionIndex,
                intentIndex,
                instrumentId: intent.instrumentId,
                side: intent.side,
                requestedQuantityScaled,
                quantityScaled: effectiveQuantityScaled,
                placementNotices,
                fillBar: resolved.bar,
                referenceOpenMinorUnits: toMinorUnits(resolved.bar.open, `Fill bar open for ${intent.instrumentId}`)
            });
        }

        // Valuation at the decision time: cash plus settled holdings at
        // the last visible close in this view (or, with disclosure, at
        // the latest fill price when no bar is visible). This decision's
        // own orders are still pending and are not in this valuation.
        const holdingEntries: ReadonlyArray<readonly [string, number]> = [...holdings.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        const valuation = valueHoldings(view, holdingEntries);
        if (valuation.fillPriceInstrumentIds.length > 0) {
            decisionDisclosures.push(
                `Holding(s) in ${valuation.fillPriceInstrumentIds.join(', ')} valued at latest fill price at ${view.decisionAt}: no visible bar; no stale or later price was substituted.`
            );
        }
        if (cashMinorUnits < 0) {
            throw new RangeError(`Simulated cash became negative at ${view.decisionAt}; accounting failed closed.`);
        }
        allDisclosures.push(...decisionDisclosures);
        workingDecisions.push({
            decisionAt: view.decisionAt,
            memberInstrumentIds: [...view.memberInstrumentIds],
            survivorshipBiasStatement: view.survivorshipBiasStatement,
            disclosures: decisionDisclosures,
            withheldBarCount: view.withheldBars.length,
            withheldMembershipCount: view.withheldMemberships.length,
            excludedByCorporateActionInstrumentIds: excludedByCorporateAction,
            withheldCorporateActionCount: view.withheldCorporateActions.length,
            orderSlots,
            cashMinorUnits,
            holdings: sortedHoldings(),
            portfolioValueMinorUnits: valuation.valueMinorUnits
        });
    }

    // Fills still pending after the last decision settle now, in
    // fill-time order, before metrics are computed.
    const settledAtLastDecision = settledFills.length;
    settleDueFills('9999-12-31T23:59:59.999Z');
    if (pendingFills.length > 0) {
        throw new RangeError('Pending fills remain after final settlement; the run cannot produce a complete audit trail.');
    }
    for (const decision of workingDecisions) {
        if (decision.orderSlots.some((slot) => slot === null)) {
            throw new RangeError(`Decision at ${decision.decisionAt} has an order with no recorded outcome; the run cannot produce a complete audit trail.`);
        }
    }

    // Final (terminal) valuation after all fills have settled: a hybrid
    // cash-adjusted total — settled cash plus holdings at the last
    // visible close in the final decision view (or, with disclosure, at
    // the latest fill price when no bar is visible). Ruling 1A: the
    // result labels this methodology, discloses the cash component
    // separately from holdings, and never presents the cash-adjusted
    // total as a verified market price.
    const lastView = views[views.length - 1];
    let finalPortfolioValueMinorUnits: number;
    const finalCashMinorUnits = cashMinorUnits;
    let terminalValuation: TerminalValuationBreakdown;
    if (lastView === undefined) {
        finalPortfolioValueMinorUnits = initialCapitalMinorUnits;
        terminalValuation = buildCashAdjustedValuationBreakdown({
            totalValueMinorUnits: finalPortfolioValueMinorUnits,
            cashMinorUnits: finalCashMinorUnits,
            holdingsValueMinorUnits: finalPortfolioValueMinorUnits - finalCashMinorUnits
        });
    } else {
        const finalHoldingEntries: ReadonlyArray<readonly [string, number]> = [...holdings.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        const finalValuation = valueHoldings(lastView, finalHoldingEntries);
        finalPortfolioValueMinorUnits = finalValuation.valueMinorUnits;
        terminalValuation = buildCashAdjustedValuationBreakdown({
            totalValueMinorUnits: finalPortfolioValueMinorUnits,
            cashMinorUnits: finalCashMinorUnits,
            holdingsValueMinorUnits: finalValuation.holdingsValueMinorUnits,
            holdingsValuedAtLatestVisibleCloseInstrumentIds: finalValuation.visibleCloseInstrumentIds,
            holdingsValuedAtLatestFillPriceInstrumentIds: finalValuation.fillPriceInstrumentIds
        });
        if (finalValuation.fillPriceInstrumentIds.length > 0) {
            allDisclosures.push(
                `Final holding(s) in ${finalValuation.fillPriceInstrumentIds.join(', ')} valued at latest fill price: no visible bar in the final decision view; no stale or later price was substituted.`
            );
        }
    }
    // ADR-0005 retains the last decision's marks and return dates. Make
    // any later settlement visible even for a sale that leaves only cash.
    const terminalWarnings: string[] = [];
    const lastFill = settledFills[settledFills.length - 1];
    if (lastView && lastFill && settledFills.length > settledAtLastDecision) {
        const lateInstruments = new Set(settledFills.slice(settledAtLastDecision).map((fill) => fill.instrumentId));
        const preFillMarks = terminalValuation.holdingsValuedAtLatestVisibleCloseInstrumentIds
            .filter((id) => lateInstruments.has(id));
        terminalWarnings.push(
            `Terminal timing mismatch: the final decision was at ${lastView.decisionAt}, but terminal cash and holdings include fills through ${lastFill.executionAt}. `
            + (preFillMarks.length > 0
                ? `The closing prices for ${preFillMarks.join(', ')} predate their final fills. An opening price gap can therefore appear as a gain or loss. `
                : '')
            + 'Total return, XIRR and CAGR can be distorted. Do not use these figures for strategy ranking without a matching valuation period.'
        );
        allDisclosures.push(...terminalWarnings);
    }
    allDisclosures.push(
        `Terminal valuation methodology '${TERMINAL_VALUATION_METHODOLOGY}': final portfolio value `
        + `${String(terminalValuation.totalValueMinorUnits)} paise comprises cash `
        + `${String(terminalValuation.cashMinorUnits)} paise plus holdings `
        + `${String(terminalValuation.holdingsValueMinorUnits)} paise. ${TERMINAL_VALUATION_DISCLOSURE}`
    );
    if (finalCashMinorUnits < 0) {
        throw new RangeError('Simulated cash became negative after final settlement; accounting failed closed.');
    }

    const decisions: SimulationDecisionResult[] = workingDecisions.map((decision) => ({
        decisionAt: decision.decisionAt,
        memberInstrumentIds: decision.memberInstrumentIds,
        survivorshipBiasStatement: decision.survivorshipBiasStatement,
        disclosures: decision.disclosures,
        withheldBarCount: decision.withheldBarCount,
        withheldMembershipCount: decision.withheldMembershipCount,
        excludedByCorporateActionInstrumentIds: decision.excludedByCorporateActionInstrumentIds,
        withheldCorporateActionCount: decision.withheldCorporateActionCount,
        orders: decision.orderSlots as SimulationOrderResult[],
        cashMinorUnits: decision.cashMinorUnits,
        holdings: decision.holdings,
        portfolioValueMinorUnits: decision.portfolioValueMinorUnits
    }));
    // The evidence this run enforced: supplied records for selected
    // instruments effective inside the run window, deterministically
    // sorted. Records for unselected instruments or outside the window
    // were validated but not enforced, so they are not listed here.
    const corporateActionEvents: readonly CorporateActionEvidence[] = [...(context.corporateActions ?? [])]
        .filter((event) => knownInstrumentIds.has(event.instrumentId)
            && event.effectiveAt >= configuration.startAt && event.effectiveAt <= configuration.endAt)
        .sort((a, b) => {
            if (a.instrumentId !== b.instrumentId) {
                return a.instrumentId < b.instrumentId ? -1 : 1;
            }
            if (a.effectiveAt !== b.effectiveAt) {
                return a.effectiveAt < b.effectiveAt ? -1 : 1;
            }
            if (a.eventId !== b.eventId) {
                return a.eventId < b.eventId ? -1 : 1;
            }
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
    // Benchmark and risk-adjusted metrics (IPM-08.4): computed from the
    // per-decision valuations and filled orders above, under the
    // explicit metrics configuration. A missing or insufficient input
    // reports the metric unavailable with a reason; it never changes
    // the cash accounting.
    const baseMetrics = computeMetrics(
        configuration, input.decisionTimes, decisions,
        initialCapitalMinorUnits, finalPortfolioValueMinorUnits, finalCashMinorUnits, terminalValuation,
        totalCostsMinorUnits, totalSlippageMinorUnits,
        corporateActionAdjustmentsApplied
    );
    const riskMetrics = computeRiskMetrics({
        configuration,
        decisionTimes: input.decisionTimes,
        decisions,
        totalReturn: baseMetrics.totalReturn,
        totalReturnUnavailableReason: baseMetrics.totalReturnUnavailableReason,
        metricsConfiguration: input.metricsConfiguration
    });
    const metrics: SimulationMetrics = {
        ...baseMetrics,
        volatility: riskMetrics.volatility,
        volatilityUnavailableReason: riskMetrics.volatilityUnavailableReason,
        sharpeRatio: riskMetrics.sharpeRatio,
        sharpeRatioUnavailableReason: riskMetrics.sharpeRatioUnavailableReason,
        sortinoRatio: riskMetrics.sortinoRatio,
        sortinoRatioUnavailableReason: riskMetrics.sortinoRatioUnavailableReason,
        turnover: riskMetrics.turnover,
        turnoverUnavailableReason: riskMetrics.turnoverUnavailableReason,
        benchmarkTotalReturn: riskMetrics.benchmarkTotalReturn,
        benchmarkTotalReturnUnavailableReason: riskMetrics.benchmarkTotalReturnUnavailableReason,
        alphaVsBenchmark: riskMetrics.alphaVsBenchmark,
        alphaVsBenchmarkUnavailableReason: riskMetrics.alphaVsBenchmarkUnavailableReason,
        trackingError: riskMetrics.trackingError,
        trackingErrorUnavailableReason: riskMetrics.trackingErrorUnavailableReason,
        informationRatio: riskMetrics.informationRatio,
        informationRatioUnavailableReason: riskMetrics.informationRatioUnavailableReason,
        metricsConfiguration: riskMetrics.provenance
    };
    const survivorshipBiasStatement = [...new Set(views.map((view) => view.survivorshipBiasStatement))].join(' ');
    const limitations: readonly string[] = [
        EXECUTION_TIMING_LIMITATION,
        ...terminalWarnings,
        corporateActionLimitation,
        corporateActionAdjustmentLimitation,
        quantityPolicyLimitation,
        `Terminal valuation methodology '${TERMINAL_VALUATION_METHODOLOGY}': ${TERMINAL_VALUATION_DISCLOSURE} `
        + 'Total return, XIRR and CAGR are computed from this hybrid cash-adjusted terminal value, '
        + 'so they inherit its methodology and are not returns on a verified market price.',
        'Scope is NSE daily (1d) OHLCV only: no BSE, no intraday, no broker, no live trading, no household-ledger mutation, no fabricated prices and no look-ahead beyond the projection.',
        'Costs are limited to the explicitly configured fixed fee and proportional commission; no tax, stamp duty, STT, GST, exchange charge or broker schedule is modelled unless the caller encodes it in those two fields, and the result does not claim otherwise.',
        input.metricsConfiguration === undefined
            ? 'Benchmark and risk-adjusted metrics were not requested for this run: volatility, Sharpe, Sortino, turnover and benchmark comparison are reported unavailable, and no benchmark or risk-free rate was assumed.'
            : 'Benchmark and risk-adjusted metrics (IPM-08.4): daily simple returns over the per-decision portfolio valuations; volatility is the annualised sample standard deviation (divisor n-1) scaled by sqrt(tradingDaysPerYear); Sharpe and Sortino annualise the mean daily excess return over the explicitly supplied risk-free rate / minimum acceptable return (annual rates converted to daily rates by compounding) divided by the daily volatility / downside deviation below the target; turnover is total gross traded value (buys plus sells, before costs) divided by the average decision valuation, per run and not annualised; benchmark total return is the change in the latest visible benchmark close between the first and last decisions, alpha is the arithmetic difference between the strategy and benchmark total returns (no regression alpha or beta is estimated), tracking error is the annualised sample standard deviation of daily active returns and the information ratio is the annualised mean active return divided by it. The benchmark is the explicitly supplied named, versioned dataset only — it is never shown to the strategy, no order can reference it, and its bars are subject to the same point-in-time visibility rules as strategy bars (a bar not yet available at a decision time is never used). A metric that cannot be computed is reported unavailable with its reason, never guessed. Ratios are floating-point reports only, never used for cash accounting.',
        `Survivorship: ${survivorshipBiasStatement}`
    ];
    return {
        runId: configuration.id,
        engineVersion: SIMULATION_ENGINE_VERSION,
        executionTiming: SIMULATION_EXECUTION_TIMING,
        executionTimingLimitation: EXECUTION_TIMING_LIMITATION,
        strategy: {
            id: strategy.id,
            version: strategy.version,
            implementationDigest: strategy.implementationDigest,
            parametersDigest: strategy.parametersDigest
        },
        configurationId: configuration.id,
        currency: configuration.currency,
        recordedAtCutoff: configuration.recordedAtCutoff,
        datasetVersions: [...context.datasets]
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
            .map((dataset) => ({
                id: dataset.id,
                version: dataset.version,
                contentDigest: dataset.contentDigest,
                instrumentId: dataset.instrument.instrumentId
            })),
        universe: { id: context.universe.id, version: context.universe.version },
        calendar: { id: context.calendar.id, version: context.calendar.version },
        executionAssumptions: {
            fixedFeeMinorUnits: assumptions.fixedFeeMinorUnits,
            proportionalCommissionBasisPoints: assumptions.proportionalCommissionBasisPoints,
            slippageBasisPoints: assumptions.slippageBasisPoints,
            partialFillPolicy: 'partial-fill',
            maxVolumeParticipation: configuration.execution.maxVolumeParticipation,
            insufficientVolumePolicy: configuration.execution.insufficientVolumePolicy
        },
        corporateActionPolicy: configuration.corporateActionPolicy,
        corporateActionLimitation,
        corporateActionAdjustments: {
            splitRestatementEnabled: corporateActionAdjustments.splitRestatementEnabled,
            dividendCashCreditEnabled: corporateActionAdjustments.dividendCashCreditEnabled
        },
        corporateActionAdjustmentLimitation,
        corporateActionAdjustmentsApplied,
        corporateActionEvents,
        quantityPolicies: {
            lotSizeRules: quantityPolicies.lotSizeRules,
            tickSizeRules: quantityPolicies.tickSizeRules,
            fractionalSharesEnabled: quantityPolicies.fractionalSharesEnabled,
            fractionalMaxDecimalPlaces: quantityPolicies.fractionalMaxDecimalPlaces,
            shortPositionsMode: 'rejected'
        },
        quantityPolicyLimitation,
        survivorshipBiasStatement,
        decisions,
        metrics,
        limitations,
        disclosures: [...new Set(allDisclosures)]
    };
}
