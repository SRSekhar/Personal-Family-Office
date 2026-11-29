import { analyzeInvestmentDrawdownMath, calculateXirr } from '@pfo/calculators';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    IsoTimestamp
} from './contracts.js';
import type { DecisionTimeView } from './decision-time-projection.js';
import { buildDecisionTimeViews, projectDecisionView } from './decision-time-projection.js';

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
 * Volume: the run configuration's `maxVolumeParticipation` caps every
 * fill at `floor(volume * participation)` against the fill bar's realised
 * volume. A fill bar with no volume rejects the order
 * (`missingVolumePolicy: 'reject-order'`). If the requested quantity
 * exceeds the cap, the configuration's `insufficientVolumePolicy`
 * applies: `partial-fill` caps the fill at the cap, `reject-order`
 * rejects the whole order.
 *
 * Corporate actions: NOT supported. The backtesting contracts carry NO
 * corporate-action event evidence — a `BacktestDataset` carries only an
 * `adjustmentBasis` and the run configuration only a
 * `corporateActionPolicy`; there is no event list to check, exclude or
 * apply. The simulator therefore cannot detect, adjust for or exclude
 * any split, dividend, rights issue, merger, spin-off or delisting. The
 * configured policy is recorded in every run result but is NOT enforced,
 * because there is no evidence to enforce it against; that gap is a
 * remaining decision, not a silent assumption. Total-return-adjusted
 * prices are rejected outright (CORP-002): they cannot be treated as
 * executable market prices. Unadjusted and split-adjusted runs proceed
 * only with this limitation recorded in the result and in the docs.
 *
 * Valuation: holdings are valued at the last visible close in the
 * decision view. A holding with no visible bar in a view is valued at
 * its latest fill price (its actual transaction price — the only
 * non-fabricated price available for it) and that cost-basis valuation
 * is disclosed; a stale or later price is never substituted.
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
 * inflow at the last decision time). A metric that cannot be computed
 * from the available data is reported as unavailable with its reason,
 * never as a partial or guessed number.
 */

export const SIMULATION_ENGINE_VERSION = 'simulation-v2-next-bar-open';
export const SIMULATION_EXECUTION_TIMING = 'next-bar-open' as const;

/** A strategy's order intent at one decision time. Quantities are whole shares. */
export interface SimulationOrderIntent {
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    /** Whole shares, strictly positive. */
    readonly quantity: number;
}

export interface SimulationPortfolioSnapshot {
    readonly decisionAt: IsoTimestamp;
    readonly cashMinorUnits: number;
    /** Holdings sorted by instrumentId. */
    readonly holdings: readonly SimulationHolding[];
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
    readonly grossMinorUnits: number;
    readonly fixedFeeMinorUnits: number;
    readonly proportionalCommissionMinorUnits: number;
    readonly slippageMinorUnits: number;
    /** Net cash movement: negative for a buy (cash out), positive for a sell (cash in). */
    readonly netCashMinorUnits: number;
    readonly volumeCapQuantity: number | null;
}

export interface SimulationDecisionResult {
    readonly decisionAt: IsoTimestamp;
    readonly memberInstrumentIds: readonly string[];
    readonly survivorshipBiasStatement: string;
    readonly disclosures: readonly string[];
    readonly withheldBarCount: number;
    readonly withheldMembershipCount: number;
    readonly orders: readonly SimulationOrderResult[];
    readonly cashMinorUnits: number;
    readonly holdings: readonly SimulationHolding[];
    readonly portfolioValueMinorUnits: number;
}

export interface SimulationMetrics {
    readonly initialCapitalMinorUnits: number;
    readonly finalPortfolioValueMinorUnits: number;
    readonly finalCashMinorUnits: number;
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
    + 'No intraday execution, no limit/stop orders, no order-book depth, price impact or queue priority.';

const CORPORATE_ACTION_LIMITATION =
    'Corporate actions are NOT supported: the backtesting contracts carry no corporate-action event evidence '
    + '(no event list on any dataset or in the run validation context), so the simulator cannot detect, adjust for, or exclude any split, dividend, '
    + 'rights issue, merger, spin-off or delisting, and the configured corporateActionPolicy is recorded but cannot be enforced from the available evidence. '
    + 'Total-return-adjusted prices are rejected outright because they cannot be treated as executable market prices. '
    + 'Unadjusted and split-adjusted runs proceed only with this limitation recorded; prices and holdings are used exactly as evidenced, with no adjustment invented.';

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

/** Largest quantity q <= qMax whose total buy cost (price + fee + commission) fits in `cashMinorUnits`. */
function affordableBuyQuantity(
    qMax: number,
    priceMinorUnits: number,
    fixedFeeMinorUnits: number,
    commissionBasisPoints: number,
    cashMinorUnits: number
): number {
    if (qMax <= 0 || cashMinorUnits <= fixedFeeMinorUnits) {
        return 0;
    }
    const buyCost = (quantity: number): number => quantity * priceMinorUnits + fixedFeeMinorUnits
        + Math.round((quantity * priceMinorUnits * commissionBasisPoints) / 10_000);
    const denominator = priceMinorUnits * (1 + commissionBasisPoints / 10_000);
    let quantity = Math.min(qMax, Math.floor((cashMinorUnits - fixedFeeMinorUnits) / denominator));
    if (quantity < 0) {
        quantity = 0;
    }
    // Rounding on price/commission can move the analytic estimate by at most a few shares; adjust exactly.
    while (quantity > 0 && buyCost(quantity) > cashMinorUnits) {
        quantity -= 1;
    }
    while (quantity < qMax && buyCost(quantity + 1) <= cashMinorUnits) {
        quantity += 1;
    }
    return quantity;
}

function computeMetrics(
    configuration: BacktestRunConfiguration,
    decisionTimes: readonly IsoTimestamp[],
    decisions: readonly SimulationDecisionResult[],
    initialCapitalMinorUnits: number,
    finalPortfolioValueMinorUnits: number,
    finalCashMinorUnits: number,
    totalCostsMinorUnits: number,
    totalSlippageMinorUnits: number
): SimulationMetrics {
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

    return {
        initialCapitalMinorUnits,
        finalPortfolioValueMinorUnits,
        finalCashMinorUnits,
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
        xirrUnavailableReason
    };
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
        const fingerprints = new Set(tied.map((bar) => JSON.stringify([
            bar.open, bar.high, bar.low, bar.close, bar.volume ?? null, bar.adjustmentBasis, bar.currency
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
    readonly quantity: number;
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
 * price that is not positive, or negative simulated cash. Individual
 * orders that cannot be filled (non-member, no next session, no/missing/
 * ambiguous fill bar, missing volume, insufficient cash or holdings,
 * non-member at fill time) are recorded as rejected/partially-filled in
 * the audit trail and do not fail the run.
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
    validateStrategy(strategy, configuration);
    const assumptions = validateExecutionAssumptions(input.executionAssumptions, configuration);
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

    // The projection is the only information source for decisions: it
    // validates the run configuration first, then resolves one view per
    // decision time. No decision is ever computed from unprojected data.
    const views = buildDecisionTimeViews(configuration, context, input.decisionTimes);
    const knownInstrumentIds = new Set(context.datasets.map((dataset) => dataset.instrument.instrumentId));
    const allBars = context.datasets.flatMap((dataset) => dataset.bars);
    const barsByInstrument = new Map<string, BacktestBarObservation[]>();
    for (const bar of allBars) {
        const group = barsByInstrument.get(bar.instrumentId) ?? [];
        group.push(bar);
        barsByInstrument.set(bar.instrumentId, group);
    }
    const calendarEnds = [...context.calendar.coverage.expectedBarEndAt].sort();
    const fillTimeMembersCache = new Map<IsoTimestamp, readonly string[]>();
    const membersAt = (fillStartAt: IsoTimestamp): readonly string[] => {
        const cached = fillTimeMembersCache.get(fillStartAt);
        if (cached !== undefined) {
            return cached;
        }
        const fillView = projectDecisionView({
            decisionAt: fillStartAt,
            recordedAtCutoff: configuration.recordedAtCutoff,
            bars: allBars,
            memberships: context.universe.memberships,
            universePointInTimeComplete: context.universe.pointInTimeComplete,
            universeSelection: configuration.universeSelection,
            survivorshipBiasAcknowledged: configuration.survivorshipBiasAcknowledged
        });
        fillTimeMembersCache.set(fillStartAt, fillView.memberInstrumentIds);
        return fillView.memberInstrumentIds;
    };

    let cashMinorUnits = initialCapitalMinorUnits;
    const holdings = new Map<string, number>();
    const lastFillPriceMinorUnits = new Map<string, number>();
    const workingDecisions: WorkingDecision[] = [];
    const pendingFills: PendingFill[] = [];
    let totalCostsMinorUnits = 0;
    let totalSlippageMinorUnits = 0;
    const allDisclosures: string[] = [];

    const valueHoldings = (
        view: DecisionTimeView,
        holdingEntries: ReadonlyArray<readonly [string, number]>
    ): { readonly valueMinorUnits: number; readonly costBasisInstrumentIds: readonly string[] } => {
        let value = cashMinorUnits;
        const costBasis: string[] = [];
        for (const [instrumentId, quantity] of holdingEntries) {
            const bar = latestVisibleBar(view, instrumentId);
            if (bar !== undefined) {
                value += quantity * toMinorUnits(bar.close, `Bar close for ${instrumentId}`);
            } else {
                const fillPrice = lastFillPriceMinorUnits.get(instrumentId);
                if (fillPrice === undefined) {
                    throw new RangeError(
                        `Holding in ${instrumentId} cannot be valued at ${view.decisionAt}: no visible bar and no fill price; a stale or later price is never substituted.`
                    );
                }
                costBasis.push(instrumentId);
                value += quantity * fillPrice;
            }
        }
        return { valueMinorUnits: value, costBasisInstrumentIds: costBasis };
    };

    const sortedHoldings = (): readonly SimulationHolding[] => [...holdings.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([instrumentId, quantity]) => ({ instrumentId, quantity }));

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
        let filledQuantity = 0;
        let volumeCapQuantity: number | null = null;

        const isMemberAtFill = membersAt(fillBar.startAt).includes(pending.instrumentId);
        if (!isMemberAtFill) {
            shortfallReasons.push(
                `Instrument ${pending.instrumentId} is not a member of the universe at the fill session open ${fillBar.startAt}; an order for an instrument that left the universe before its fill is never filled.`
            );
        } else if (fillBar.volume === undefined) {
            shortfallReasons.push(
                `Fill bar for instrument ${pending.instrumentId} at ${fillBar.startAt} has no volume; missing-volume orders are rejected, unlimited liquidity is never assumed.`
            );
        } else {
            volumeCapQuantity = Math.floor(fillBar.volume * configuration.execution.maxVolumeParticipation);
            if (volumeCapQuantity <= 0) {
                shortfallReasons.push(
                    `Volume-participation cap for instrument ${pending.instrumentId} at ${fillBar.startAt} allows zero shares.`
                );
            } else if (pending.quantity > volumeCapQuantity
                && configuration.execution.insufficientVolumePolicy === 'reject-order') {
                shortfallReasons.push(
                    `Requested quantity ${String(pending.quantity)} exceeds the volume-participation cap ${String(volumeCapQuantity)} and the insufficient-volume policy is reject-order.`
                );
            } else {
                if (pending.quantity > volumeCapQuantity) {
                    shortfallReasons.push(
                        `Requested quantity ${String(pending.quantity)} exceeds the volume-participation cap ${String(volumeCapQuantity)}; the fill is capped under the partial-fill policy.`
                    );
                }
                const slippageFactor = pending.side === 'buy'
                    ? 1 + assumptions.slippageBasisPoints / 10_000
                    : 1 - assumptions.slippageBasisPoints / 10_000;
                const candidatePrice = Math.round(pending.referenceOpenMinorUnits * slippageFactor);
                if (candidatePrice <= 0) {
                    throw new RangeError(
                        `Slippage-adjusted execution price for ${pending.instrumentId} is not positive at ${fillBar.startAt}; the run cannot invent a fill price.`
                    );
                }
                if (pending.side === 'buy') {
                    const capped = Math.min(pending.quantity, volumeCapQuantity);
                    filledQuantity = affordableBuyQuantity(
                        capped, candidatePrice, assumptions.fixedFeeMinorUnits,
                        assumptions.proportionalCommissionBasisPoints, cashMinorUnits
                    );
                    if (filledQuantity < capped) {
                        shortfallReasons.push(
                            `Cash after costs allows only ${String(filledQuantity)} of ${String(capped)} share(s); the remainder is recorded as a shortfall and expires.`
                        );
                    }
                } else {
                    const held = holdings.get(pending.instrumentId) ?? 0;
                    const capped = Math.min(pending.quantity, volumeCapQuantity, held);
                    if (pending.quantity > held) {
                        shortfallReasons.push(
                            `Holdings of ${String(held)} share(s) are below the requested ${String(pending.quantity)}; no short position is created.`
                        );
                    }
                    // Selling must not take cash negative: net proceeds after costs must cover any cash deficit.
                    const netFor = (quantity: number): number => quantity * candidatePrice
                        - assumptions.fixedFeeMinorUnits
                        - Math.round((quantity * candidatePrice * assumptions.proportionalCommissionBasisPoints) / 10_000);
                    if (capped > 0 && cashMinorUnits + netFor(capped) < 0) {
                        shortfallReasons.push(
                            'Sale proceeds after costs would take cash negative; the order is not filled.'
                        );
                    } else {
                        filledQuantity = capped;
                    }
                }
                if (filledQuantity > 0) {
                    const executedPriceMinorUnits = candidatePrice;
                    const grossMinorUnits = filledQuantity * candidatePrice;
                    const fixedFeeMinorUnits = assumptions.fixedFeeMinorUnits;
                    const proportionalCommissionMinorUnits = Math.round(
                        (grossMinorUnits * assumptions.proportionalCommissionBasisPoints) / 10_000
                    );
                    const slippageMinorUnits = Math.abs(candidatePrice - pending.referenceOpenMinorUnits) * filledQuantity;
                    const netCashMinorUnits = pending.side === 'buy'
                        ? -(grossMinorUnits + fixedFeeMinorUnits + proportionalCommissionMinorUnits)
                        : grossMinorUnits - fixedFeeMinorUnits - proportionalCommissionMinorUnits;
                    if (pending.side === 'buy') {
                        cashMinorUnits += netCashMinorUnits;
                        holdings.set(pending.instrumentId, (holdings.get(pending.instrumentId) ?? 0) + filledQuantity);
                    } else {
                        cashMinorUnits += netCashMinorUnits;
                        const remaining = (holdings.get(pending.instrumentId) ?? 0) - filledQuantity;
                        if (remaining === 0) {
                            holdings.delete(pending.instrumentId);
                        } else {
                            holdings.set(pending.instrumentId, remaining);
                        }
                    }
                    lastFillPriceMinorUnits.set(pending.instrumentId, executedPriceMinorUnits);
                    totalCostsMinorUnits += fixedFeeMinorUnits + proportionalCommissionMinorUnits;
                    totalSlippageMinorUnits += slippageMinorUnits;
                    decision.orderSlots[pending.intentIndex] = {
                        instrumentId: pending.instrumentId,
                        side: pending.side,
                        requestedQuantity: pending.quantity,
                        filledQuantity,
                        shortfallQuantity: pending.quantity - filledQuantity,
                        shortfallReasons,
                        status: filledQuantity === pending.quantity ? 'filled' : 'partially-filled',
                        signalAt: decision.decisionAt,
                        executionAt: fillBar.startAt,
                        referenceOpenMinorUnits: pending.referenceOpenMinorUnits,
                        fillBarStartAt: fillBar.startAt,
                        fillBarEndAt: fillBar.endAt,
                        executedPriceMinorUnits,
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
            requestedQuantity: pending.quantity,
            filledQuantity: 0,
            shortfallQuantity: pending.quantity,
            shortfallReasons,
            status: 'rejected',
            signalAt: decision.decisionAt,
            executionAt: null,
            referenceOpenMinorUnits: pending.referenceOpenMinorUnits,
            fillBarStartAt: fillBar.startAt,
            fillBarEndAt: fillBar.endAt,
            executedPriceMinorUnits: null,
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
        const snapshotHoldings = sortedHoldings();
        const rawIntents: unknown = strategy.evaluate(view, {
            decisionAt: view.decisionAt,
            cashMinorUnits,
            holdings: snapshotHoldings
        });
        if (!Array.isArray(rawIntents)) {
            throw new RangeError('Strategy evaluate must return an array of order intents.');
        }
        const orderSlots: Array<SimulationOrderResult | null> = [];
        const decisionDisclosures = [...view.disclosures];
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
            if (!Number.isSafeInteger(rawFields.quantity) || (rawFields.quantity as number) <= 0) {
                throw new RangeError('Order quantity must be a positive safe integer number of whole shares.');
            }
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
                orderSlots[intentIndex] = {
                    instrumentId: intent.instrumentId,
                    side: intent.side,
                    requestedQuantity: intent.quantity,
                    filledQuantity: 0,
                    shortfallQuantity: intent.quantity,
                    shortfallReasons: [
                        `Instrument ${intent.instrumentId} is not a member of the universe at ${view.decisionAt}; non-member orders are never filled.`
                    ],
                    status: 'rejected',
                    signalAt: view.decisionAt,
                    executionAt: null,
                    referenceOpenMinorUnits: null,
                    fillBarStartAt: null,
                    fillBarEndAt: null,
                    executedPriceMinorUnits: null,
                    grossMinorUnits: 0,
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionMinorUnits: 0,
                    slippageMinorUnits: 0,
                    netCashMinorUnits: 0,
                    volumeCapQuantity: null
                };
                continue;
            }
            const barsForInstrument = barsByInstrument.get(intent.instrumentId) ?? [];
            const resolved = resolveFillBar(
                barsForInstrument, view.decisionAt, calendarEnds, configuration.recordedAtCutoff, intent.instrumentId
            );
            if ('rejectionReason' in resolved) {
                orderSlots[intentIndex] = {
                    instrumentId: intent.instrumentId,
                    side: intent.side,
                    requestedQuantity: intent.quantity,
                    filledQuantity: 0,
                    shortfallQuantity: intent.quantity,
                    shortfallReasons: [resolved.rejectionReason],
                    status: 'rejected',
                    signalAt: view.decisionAt,
                    executionAt: null,
                    referenceOpenMinorUnits: null,
                    fillBarStartAt: null,
                    fillBarEndAt: null,
                    executedPriceMinorUnits: null,
                    grossMinorUnits: 0,
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionMinorUnits: 0,
                    slippageMinorUnits: 0,
                    netCashMinorUnits: 0,
                    volumeCapQuantity: null
                };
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
                quantity: intent.quantity,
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
        if (valuation.costBasisInstrumentIds.length > 0) {
            decisionDisclosures.push(
                `Holding(s) in ${valuation.costBasisInstrumentIds.join(', ')} valued at latest fill price at ${view.decisionAt}: no visible bar; no stale or later price was substituted.`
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
            orderSlots,
            cashMinorUnits,
            holdings: sortedHoldings(),
            portfolioValueMinorUnits: valuation.valueMinorUnits
        });
    }

    // Fills still pending after the last decision settle now, in
    // fill-time order, before metrics are computed.
    settleDueFills('9999-12-31T23:59:59.999Z');
    if (pendingFills.length > 0) {
        throw new RangeError('Pending fills remain after final settlement; the run cannot produce a complete audit trail.');
    }
    for (const decision of workingDecisions) {
        if (decision.orderSlots.some((slot) => slot === null)) {
            throw new RangeError(`Decision at ${decision.decisionAt} has an order with no recorded outcome; the run cannot produce a complete audit trail.`);
        }
    }

    // Final valuation after all fills have settled: cash plus holdings
    // at the last visible close in the final decision view (or, with
    // disclosure, at the latest fill price when no bar is visible).
    const lastView = views[views.length - 1];
    let finalPortfolioValueMinorUnits: number;
    const finalCashMinorUnits = cashMinorUnits;
    if (lastView === undefined) {
        finalPortfolioValueMinorUnits = initialCapitalMinorUnits;
    } else {
        const finalHoldingEntries: ReadonlyArray<readonly [string, number]> = [...holdings.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        const finalValuation = valueHoldings(lastView, finalHoldingEntries);
        finalPortfolioValueMinorUnits = finalValuation.valueMinorUnits;
        if (finalValuation.costBasisInstrumentIds.length > 0) {
            allDisclosures.push(
                `Final holding(s) in ${finalValuation.costBasisInstrumentIds.join(', ')} valued at latest fill price: no visible bar in the final decision view; no stale or later price was substituted.`
            );
        }
    }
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
        orders: decision.orderSlots as SimulationOrderResult[],
        cashMinorUnits: decision.cashMinorUnits,
        holdings: decision.holdings,
        portfolioValueMinorUnits: decision.portfolioValueMinorUnits
    }));
    const metrics = computeMetrics(
        configuration, input.decisionTimes, decisions,
        initialCapitalMinorUnits, finalPortfolioValueMinorUnits, finalCashMinorUnits,
        totalCostsMinorUnits, totalSlippageMinorUnits
    );
    const survivorshipBiasStatement = [...new Set(views.map((view) => view.survivorshipBiasStatement))].join(' ');
    const limitations: readonly string[] = [
        EXECUTION_TIMING_LIMITATION,
        CORPORATE_ACTION_LIMITATION,
        'Scope is NSE daily (1d) OHLCV only: no BSE, no intraday, no broker, no live trading, no household-ledger mutation, no fabricated prices, no look-ahead beyond the projection, and no fractional shares, short positions, lot sizes or tick sizes.',
        'Costs are limited to the explicitly configured fixed fee and proportional commission; no tax, stamp duty, STT, GST, exchange charge or broker schedule is modelled unless the caller encodes it in those two fields, and the result does not claim otherwise.',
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
        corporateActionLimitation: CORPORATE_ACTION_LIMITATION,
        survivorshipBiasStatement,
        decisions,
        metrics,
        limitations,
        disclosures: [...new Set(allDisclosures)]
    };
}
