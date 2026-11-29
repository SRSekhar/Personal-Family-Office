import { analyzeInvestmentDrawdownMath, calculateXirr } from '@pfo/calculators';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    IsoTimestamp
} from './contracts.js';
import type { DecisionTimeView } from './decision-time-projection.js';
import { buildDecisionTimeViews } from './decision-time-projection.js';

/**
 * Deterministic historical backtesting simulator — TIME-005 / TIME-006.
 *
 * The simulator's ONLY information source is the TIME-007/UNI-007
 * decision-time projection (`buildDecisionTimeViews()`). It never reads
 * unprojected bars, memberships or datasets directly for a decision: the
 * strategy callback receives one `DecisionTimeView` per decision time, and
 * every order is checked against that view's visible bars and membership.
 * There is no parallel data-visibility implementation here.
 *
 * Execution model (chosen explicitly; see also ADR-IPM-08 §2.5 and the
 * acceptance document §D — this model DEVIATES from both):
 *
 * - A decision at time T is evaluated on the bar for the latest expected
 *   trading session ended by T (from the explicit calendar schedule).
 *   The fill price is that bar's close. That bar is complete
 *   (`endAt <= T`) and was available (`availableAt <= T`), so the close was
 *   knowable at T under the projection's market-availability semantics.
 *   If that session's bar is not visible at T — because it has not
 *   arrived, its availability is missing, or the dataset lacks it — the
 *   order is rejected: an older visible bar's close is NEVER used as an
 *   execution price, because that would execute a later decision on a
 *   stale price. (Valuation is different and is stated separately below:
 *   holdings are valued at the last visible close, as the task requires.)
 * - This is a same-bar-close fill. It is NOT the next-bar-open fill the ADR
 *   proposes (§2.5) and acceptance TIME-006 / EXEC-001 require: a signal
 *   computed from a bar's close cannot, in a real market, execute at that
 *   same close, because the close is only known once the bar has ended.
 *   This simulator therefore overstates executability relative to a
 *   next-bar model and must never be presented as satisfying TIME-006 or
 *   EXEC-001. A next-bar-open engine is a separate, still-open increment
 *   that needs a fill bar after the decision time, which the projection
 *   alone does not supply. There is no intraday execution: scope is NSE
 *   daily (`1d`) bars only.
 * - An order is only filled for an instrument that is a member in that
 *   decision's view AND has a visible bar in that view. A non-member order,
 *   an order with no visible bar, or an order whose bar has no volume is
 *   rejected (recorded, never filled at a guessed price). No later bar's
 *   price is ever used for an earlier decision, and no missing price is
 *   ever filled, carried forward or interpolated.
 * - Partial fills: the chosen policy is `partial-fill` — an order is filled
 *   up to what cash (buys), holdings (sells) and the volume-participation
 *   cap allow, and the unfilled quantity is recorded explicitly as a
 *   shortfall with its reasons. An order that fills nothing is recorded as
 *   rejected. The remainder expires; it is never carried to a later
 *   decision. No short positions, fractional quantities, lot sizes or tick
 *   sizes are assumed: quantities are whole shares, prices are used
 *   exactly as evidenced (to the paise), and no tick rounding is applied.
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
 *
 * Volume: the run configuration's `maxVolumeParticipation` caps every
 * fill at `floor(volume * participation)`. A bar with no volume rejects
 * the order (`missingVolumePolicy: 'reject-order'`). If the requested
 * quantity exceeds the cap, the configuration's
 * `insufficientVolumePolicy` applies: `partial-fill` caps the fill at the
 * cap, `reject-order` rejects the whole order.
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
 * final portfolio value as the inflow at the last decision time). A
 * metric that cannot be computed from the available data is reported as
 * unavailable with its reason, never as a partial or guessed number.
 */

export const SIMULATION_ENGINE_VERSION = 'simulation-v1-visible-bar-close';
export const SIMULATION_EXECUTION_TIMING = 'visible-bar-close' as const;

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
    /** Latest visible bar close (minor units) that the fill price derives from, when a bar was visible. */
    readonly referenceCloseMinorUnits: number | null;
    readonly referenceBarStartAt: IsoTimestamp | null;
    readonly referenceBarEndAt: IsoTimestamp | null;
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
    'Same-bar-close execution: fills use the latest visible bar close at the decision time. '
    + 'This deviates from ADR-IPM-08 §2.5 and acceptance TIME-006/EXEC-001, which require the earliest fill to be the next eligible bar open; '
    + 'a signal computed from a bar close cannot execute at that same close in a real market. '
    + 'This simulator therefore overstates executability and does NOT satisfy TIME-006 or EXEC-001. '
    + 'No next-bar execution, no intraday execution, no limit/stop orders, no order-book depth, price impact or queue priority.';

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

/**
 * The execution bar for a decision: the visible bar for the latest
 * expected session ended by the decision time. An older visible bar is
 * not an execution bar — executing on it would price a later decision
 * at a stale close. Returns undefined when no session has ended yet or
 * when that session's bar is not visible.
 */
function executionBar(view: DecisionTimeView, instrumentId: string, sessionEndAt: IsoTimestamp | undefined): BacktestBarObservation | undefined {
    if (sessionEndAt === undefined) {
        return undefined;
    }
    return view.bars.find((bar) => bar.instrumentId === instrumentId && bar.endAt === sessionEndAt);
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
    totalCostsMinorUnits: number,
    totalSlippageMinorUnits: number
): SimulationMetrics {
    const finalDecision = decisions[decisions.length - 1];
    const finalPortfolioValueMinorUnits = finalDecision?.portfolioValueMinorUnits ?? initialCapitalMinorUnits;
    const finalCashMinorUnits = finalDecision?.cashMinorUnits ?? initialCapitalMinorUnits;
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
 * Run a deterministic historical simulation. The decision-time projection
 * (`buildDecisionTimeViews`) is the only source of market data and universe
 * membership; the strategy sees one projected view per decision time.
 *
 * Throws (fail-closed, no partial result) on: invalid run configuration,
 * non-increasing or empty decision times, a strategy that does not match
 * the configured descriptor, missing/negative/inconsistent execution
 * assumptions, a non-INR run currency, an amount not representable in
 * whole paise, a total-return-adjusted dataset, an unknown instrument in
 * an order intent, an invalid order quantity, or a holding that cannot be
 * valued from its decision view. Individual orders that cannot be filled
 * (non-member, no visible bar, missing volume, insufficient cash or
 * holdings) are recorded as rejected/partially-filled in the audit trail
 * and do not fail the run.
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

    // The projection is the only information source from here on: it
    // validates the run configuration first, then resolves one view per
    // decision time. No decision is ever computed from unprojected data.
    const views = buildDecisionTimeViews(configuration, context, input.decisionTimes);
    const knownInstrumentIds = new Set(context.datasets.map((dataset) => dataset.instrument.instrumentId));
    const expectedSessionEnds = [...context.calendar.coverage.expectedBarEndAt].sort();
    const latestSessionEndAt = (decisionAt: IsoTimestamp): IsoTimestamp | undefined => {
        let latest: IsoTimestamp | undefined;
        for (const endAt of expectedSessionEnds) {
            if (endAt <= decisionAt) {
                latest = endAt;
            }
        }
        return latest;
    };

    let cashMinorUnits = initialCapitalMinorUnits;
    const holdings = new Map<string, number>();
    const decisions: SimulationDecisionResult[] = [];
    let totalCostsMinorUnits = 0;
    let totalSlippageMinorUnits = 0;
    const allDisclosures: string[] = [];

    for (const view of views) {
        const snapshotHoldings: readonly SimulationHolding[] = [...holdings.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([instrumentId, quantity]) => ({ instrumentId, quantity }));
        const rawIntents: unknown = strategy.evaluate(view, {
            decisionAt: view.decisionAt,
            cashMinorUnits,
            holdings: snapshotHoldings
        });
        if (!Array.isArray(rawIntents)) {
            throw new RangeError('Strategy evaluate must return an array of order intents.');
        }
        const orderResults: SimulationOrderResult[] = [];
        for (const rawIntent of rawIntents) {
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
            const shortfallReasons: string[] = [];
            let filledQuantity = 0;
            let volumeCapQuantity: number | null = null;
            let referenceCloseMinorUnits: number | null = null;
            let referenceBarStartAt: IsoTimestamp | null = null;
            let referenceBarEndAt: IsoTimestamp | null = null;

            const isMember = view.memberInstrumentIds.includes(intent.instrumentId);
            const sessionEndAt = latestSessionEndAt(view.decisionAt);
            const bar = executionBar(view, intent.instrumentId, sessionEndAt);
            if (!isMember) {
                shortfallReasons.push(
                    `Instrument ${intent.instrumentId} is not a member of the universe at ${view.decisionAt}; non-member orders are never filled.`
                );
            }
            if (bar === undefined) {
                if (sessionEndAt === undefined) {
                    shortfallReasons.push(
                        `No trading session has ended by ${view.decisionAt}; there is no completed bar to execute against.`
                    );
                } else {
                    const latest = latestVisibleBar(view, intent.instrumentId);
                    shortfallReasons.push(
                        latest === undefined
                            ? `No visible bar for instrument ${intent.instrumentId} at ${view.decisionAt}; a missing price is never filled, carried forward or interpolated.`
                            : `No visible bar for instrument ${intent.instrumentId} for the session ending ${sessionEndAt} at ${view.decisionAt}; `
                            + `the latest visible bar ended ${latest.endAt} and a stale close is never used as an execution price.`
                    );
                }
            } else {
                referenceCloseMinorUnits = toMinorUnits(bar.close, `Bar close for ${intent.instrumentId}`);
                referenceBarStartAt = bar.startAt;
                referenceBarEndAt = bar.endAt;
                if (isMember) {
                    if (bar.volume === undefined) {
                        shortfallReasons.push(
                            `Bar for instrument ${intent.instrumentId} at ${view.decisionAt} has no volume; missing-volume orders are rejected, unlimited liquidity is never assumed.`
                        );
                    } else {
                        volumeCapQuantity = Math.floor(bar.volume * configuration.execution.maxVolumeParticipation);
                        if (volumeCapQuantity <= 0) {
                            shortfallReasons.push(
                                `Volume-participation cap for instrument ${intent.instrumentId} at ${view.decisionAt} allows zero shares.`
                            );
                        } else if (intent.quantity > volumeCapQuantity
                            && configuration.execution.insufficientVolumePolicy === 'reject-order') {
                            shortfallReasons.push(
                                `Requested quantity ${String(intent.quantity)} exceeds the volume-participation cap ${String(volumeCapQuantity)} and the insufficient-volume policy is reject-order.`
                            );
                        } else {
                            if (intent.quantity > volumeCapQuantity) {
                                shortfallReasons.push(
                                    `Requested quantity ${String(intent.quantity)} exceeds the volume-participation cap ${String(volumeCapQuantity)}; the fill is capped under the partial-fill policy.`
                                );
                            }
                            const slippageFactor = intent.side === 'buy'
                                ? 1 + assumptions.slippageBasisPoints / 10_000
                                : 1 - assumptions.slippageBasisPoints / 10_000;
                            const candidatePrice = Math.round(referenceCloseMinorUnits * slippageFactor);
                            if (candidatePrice <= 0) {
                                throw new RangeError(
                                    `Slippage-adjusted execution price for ${intent.instrumentId} is not positive at ${view.decisionAt}; the run cannot invent a fill price.`
                                );
                            }
                            if (intent.side === 'buy') {
                                const capped = Math.min(intent.quantity, volumeCapQuantity);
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
                                const held = holdings.get(intent.instrumentId) ?? 0;
                                const capped = Math.min(intent.quantity, volumeCapQuantity, held);
                                if (intent.quantity > held) {
                                    shortfallReasons.push(
                                        `Holdings of ${String(held)} share(s) are below the requested ${String(intent.quantity)}; no short position is created.`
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
                                const slippageMinorUnits = Math.abs(candidatePrice - referenceCloseMinorUnits) * filledQuantity;
                                const netCashMinorUnits = intent.side === 'buy'
                                    ? -(grossMinorUnits + fixedFeeMinorUnits + proportionalCommissionMinorUnits)
                                    : grossMinorUnits - fixedFeeMinorUnits - proportionalCommissionMinorUnits;
                                if (intent.side === 'buy') {
                                    cashMinorUnits += netCashMinorUnits;
                                    holdings.set(intent.instrumentId, (holdings.get(intent.instrumentId) ?? 0) + filledQuantity);
                                } else {
                                    cashMinorUnits += netCashMinorUnits;
                                    const remaining = (holdings.get(intent.instrumentId) ?? 0) - filledQuantity;
                                    if (remaining === 0) {
                                        holdings.delete(intent.instrumentId);
                                    } else {
                                        holdings.set(intent.instrumentId, remaining);
                                    }
                                }
                                totalCostsMinorUnits += fixedFeeMinorUnits + proportionalCommissionMinorUnits;
                                totalSlippageMinorUnits += slippageMinorUnits;
                                orderResults.push({
                                    instrumentId: intent.instrumentId,
                                    side: intent.side,
                                    requestedQuantity: intent.quantity,
                                    filledQuantity,
                                    shortfallQuantity: intent.quantity - filledQuantity,
                                    shortfallReasons,
                                    status: filledQuantity === intent.quantity ? 'filled' : 'partially-filled',
                                    referenceCloseMinorUnits,
                                    referenceBarStartAt,
                                    referenceBarEndAt,
                                    executedPriceMinorUnits,
                                    grossMinorUnits,
                                    fixedFeeMinorUnits,
                                    proportionalCommissionMinorUnits,
                                    slippageMinorUnits,
                                    netCashMinorUnits,
                                    volumeCapQuantity
                                });
                                continue;
                            }
                        }
                    }
                }
            }
            orderResults.push({
                instrumentId: intent.instrumentId,
                side: intent.side,
                requestedQuantity: intent.quantity,
                filledQuantity: 0,
                shortfallQuantity: intent.quantity,
                shortfallReasons,
                status: 'rejected',
                referenceCloseMinorUnits,
                referenceBarStartAt,
                referenceBarEndAt,
                executedPriceMinorUnits: null,
                grossMinorUnits: 0,
                fixedFeeMinorUnits: 0,
                proportionalCommissionMinorUnits: 0,
                slippageMinorUnits: 0,
                netCashMinorUnits: 0,
                volumeCapQuantity
            });
        }

        // Valuation: cash plus holdings at the last visible close in this view. A holding with no
        // visible bar cannot be valued — fail closed rather than carrying a stale price forward.
        let portfolioValueMinorUnits = cashMinorUnits;
        const decisionHoldings: readonly SimulationHolding[] = [...holdings.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([instrumentId, quantity]) => ({ instrumentId, quantity }));
        for (const holding of decisionHoldings) {
            const bar = latestVisibleBar(view, holding.instrumentId);
            if (bar === undefined) {
                throw new RangeError(
                    `Holding in ${holding.instrumentId} cannot be valued at ${view.decisionAt}: no visible bar; a stale or later price is never substituted.`
                );
            }
            portfolioValueMinorUnits += holding.quantity * toMinorUnits(bar.close, `Bar close for ${holding.instrumentId}`);
        }
        if (cashMinorUnits < 0) {
            throw new RangeError(`Simulated cash became negative at ${view.decisionAt}; accounting failed closed.`);
        }
        allDisclosures.push(...view.disclosures);
        decisions.push({
            decisionAt: view.decisionAt,
            memberInstrumentIds: [...view.memberInstrumentIds],
            survivorshipBiasStatement: view.survivorshipBiasStatement,
            disclosures: [...view.disclosures],
            withheldBarCount: view.withheldBars.length,
            withheldMembershipCount: view.withheldMemberships.length,
            orders: orderResults,
            cashMinorUnits,
            holdings: decisionHoldings,
            portfolioValueMinorUnits
        });
    }

    const metrics = computeMetrics(
        configuration, input.decisionTimes, decisions,
        initialCapitalMinorUnits, totalCostsMinorUnits, totalSlippageMinorUnits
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
