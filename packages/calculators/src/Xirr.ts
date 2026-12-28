const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const DAYS_PER_YEAR = 365;
const RATE_TOLERANCE = 1e-12;
const MAX_BISECTION_ITERATIONS = 200;
const MAX_BRACKET_EXPANSIONS = 64;

export interface XirrCashFlow {
    /** Negative for cash outflows/investments; positive for cash inflows/receipts. */
    readonly amount: number;
    /** A valid Date instance; use explicit UTC timestamps when constructing dates from strings. */
    readonly date: Date;
}

interface DatedAmount {
    readonly timestamp: number;
    readonly amount: number;
}

/**
 * Calculates an annualized money-weighted return for irregularly dated cash flows.
 *
 * The solver uses ACT/365 day fractions and bisection. A series with
 * exactly one sign change (after same-date flows are netted) has a
 * unique root and is bisected directly. A series with several sign
 * changes — the ordinary dividend-reinvestment pattern
 * (contribute, receive, reinvest, terminal value) — goes through
 * rigorous root isolation in log-rate space: interval bounds on NPV
 * and its derivative certify each sub-interval as root-free,
 * monotone with exactly one root, or neither (subdivide). The rate
 * is returned only when exactly one root is certified; zero roots,
 * several roots, or an isolation that cannot certify uniqueness
 * (e.g. a tangent/double root) throw, so an ambiguous IRR is
 * labelled unavailable by callers, never silently chosen.
 *
 * @returns A decimal rate, where 0.1 represents 10% per year.
 * @throws RangeError for invalid cash flows, ambiguous sign patterns, an
 * unbracketable root, or a solution outside the supported numeric range.
 */
export function calculateXirr(cashFlows: readonly XirrCashFlow[]): number {
    if (cashFlows.length < 2) {
        throw new RangeError('At least two cash flows are required.');
    }

    const aggregatedFlows = aggregateCashFlows(cashFlows);
    if (aggregatedFlows.length < 2) {
        throw new RangeError('At least two non-zero cash-flow dates are required.');
    }

    const hasPositive = aggregatedFlows.some((flow) => flow.amount > 0);
    const hasNegative = aggregatedFlows.some((flow) => flow.amount < 0);
    if (!hasPositive || !hasNegative) {
        throw new RangeError('Cash flows must include at least one positive and one negative amount.');
    }

    let signChanges = 0;
    for (let index = 1; index < aggregatedFlows.length; index++) {
        const previousFlow = aggregatedFlows[index - 1];
        const currentFlow = aggregatedFlows[index];

        if (previousFlow === undefined || currentFlow === undefined) {
            throw new RangeError('Unable to inspect the complete cash-flow sequence.');
        }

        if (Math.sign(previousFlow.amount) !== Math.sign(currentFlow.amount)) {
            signChanges++;
        }
    }

    const firstFlow = aggregatedFlows[0];
    if (firstFlow === undefined) {
        throw new RangeError('At least two non-zero cash-flow dates are required.');
    }

    const maxAbsoluteAmount = aggregatedFlows.reduce(
        (maximum, flow) => Math.max(maximum, Math.abs(flow.amount)),
        0
    );
    const baseTimestamp = firstFlow.timestamp;
    const normalizedFlows = aggregatedFlows.map((flow) => ({
        amount: flow.amount / maxAbsoluteAmount,
        years: (flow.timestamp - baseTimestamp) / MILLISECONDS_PER_DAY / DAYS_PER_YEAR
    }));

    if (signChanges > 1) {
        return solveUniqueRootAmongSignChanges(normalizedFlows);
    }

    const netPresentValue = (rate: number): number => {
        const growthBase = 1 + rate;
        if (!Number.isFinite(rate) || growthBase <= 0) {
            return Number.NaN;
        }

        let value = 0;
        for (const flow of normalizedFlows) {
            const discountFactor = Math.pow(growthBase, flow.years);
            value += flow.amount / discountFactor;
        }

        return value;
    };

    let lowerRate = -0.5;
    let upperRate = 0.1;
    let lowerValue = netPresentValue(lowerRate);
    let upperValue = netPresentValue(upperRate);

    if (Number.isNaN(lowerValue) || Number.isNaN(upperValue)) {
        throw new RangeError('Unable to evaluate cash flows in the supported numeric range.');
    }

    if (lowerValue === 0) {
        return lowerRate;
    }
    if (upperValue === 0) {
        return upperRate;
    }

    let bracketed = hasOppositeSigns(lowerValue, upperValue);

    // Search toward -100% for a negative root. Stop if floating-point
    // precision or discounting makes the NPV numerically indeterminate.
    for (let attempt = 0; !bracketed && attempt < MAX_BRACKET_EXPANSIONS; attempt++) {
        const candidateRate = (lowerRate - 1) / 2;
        if (candidateRate <= -1 || candidateRate === lowerRate) {
            break;
        }

        const candidateValue = netPresentValue(candidateRate);
        if (Number.isNaN(candidateValue)) {
            break;
        }

        lowerRate = candidateRate;
        lowerValue = candidateValue;

        if (lowerValue === 0) {
            return lowerRate;
        }

        bracketed = hasOppositeSigns(lowerValue, upperValue);
    }

    // Expand the positive side until the root is bracketed or the supported
    // numeric range is exhausted.
    for (let attempt = 0; !bracketed && attempt < MAX_BRACKET_EXPANSIONS; attempt++) {
        const candidateRate = (upperRate * 2) + 1;
        if (!Number.isFinite(candidateRate) || candidateRate === upperRate) {
            break;
        }

        const candidateValue = netPresentValue(candidateRate);
        if (Number.isNaN(candidateValue)) {
            break;
        }

        upperRate = candidateRate;
        upperValue = candidateValue;

        if (upperValue === 0) {
            return upperRate;
        }

        bracketed = hasOppositeSigns(lowerValue, upperValue);
    }

    if (!bracketed) {
        throw new RangeError('Unable to bracket a stable XIRR root for these cash flows.');
    }

    for (let iteration = 0; iteration < MAX_BISECTION_ITERATIONS; iteration++) {
        const midpoint = lowerRate + ((upperRate - lowerRate) / 2);
        const midpointValue = netPresentValue(midpoint);

        if (Number.isNaN(midpointValue)) {
            throw new RangeError('XIRR calculation became numerically indeterminate.');
        }

        if (midpointValue === 0 || (upperRate - lowerRate) <= RATE_TOLERANCE) {
            return midpoint;
        }

        if (hasOppositeSigns(lowerValue, midpointValue)) {
            upperRate = midpoint;
        } else {
            lowerRate = midpoint;
            lowerValue = midpointValue;
        }
    }

    throw new RangeError('XIRR did not converge within the iteration limit.');
}

interface NormalizedFlow {
    readonly amount: number;
    readonly years: number;
}

const MAX_ISOLATION_NODES = 100_000;
const MIN_LOG_RATE_WIDTH = 1e-13;
const MAX_LOG_RATE_WIDTH = 400;

/**
 * Root isolation for multi-sign-change series, in u = ln(1 + rate)
 * space where NPV(u) = sum(amount * exp(-years * u)). Every root
 * lies inside a finite interval: far enough right the first flow
 * dominates the rest, far enough left the last flow does (bounds
 * below ensure strict dominance). Inside, recursive subdivision with term-wise
 * interval bounds on NPV and dNPV/du certifies sub-intervals.
 * Returns exp(u) - 1 only for a certified unique root.
 */
function solveUniqueRootAmongSignChanges(flows: readonly NormalizedFlow[]): number {
    const first = flows[0] as NormalizedFlow;
    const second = flows[1] as NormalizedFlow;
    const last = flows[flows.length - 1] as NormalizedFlow;
    const beforeLast = flows[flows.length - 2] as NormalizedFlow;
    const restAfterFirst = flows.slice(1).reduce((sum, flow) => sum + Math.abs(flow.amount), 0);
    const restBeforeLast = flows.slice(0, -1).reduce((sum, flow) => sum + Math.abs(flow.amount), 0);
    // The second flow bounds the discounted tail only for u >= 0.
    // The penultimate flow bounds the preceding terms only for u <= 0.
    // When an endpoint already dominates at zero, keep that half-line
    // boundary and the existing one-unit outward safety margin.
    const upperU = Math.max(0, Math.log(restAfterFirst / Math.abs(first.amount))) / second.years + 1;
    const lowerU = -(Math.max(0, Math.log(restBeforeLast / Math.abs(last.amount))) / (last.years - beforeLast.years) + 1);
    if (!Number.isFinite(lowerU) || !Number.isFinite(upperU) || upperU - lowerU > MAX_LOG_RATE_WIDTH) {
        throw new RangeError(
            'XIRR is unavailable: the cash-flow stream has multiple sign changes and its root cannot be isolated in the supported numeric range.'
        );
    }

    // Sign-preserving scaled NPV: dividing by exp(shift) > 0 keeps
    // every term within double range for any u in the interval.
    const scaledNpv = (u: number): number => {
        let shift = Number.NEGATIVE_INFINITY;
        for (const flow of flows) {shift = Math.max(shift, -flow.years * u);}
        let value = 0;
        for (const flow of flows) {value += flow.amount * Math.exp(-flow.years * u - shift);}
        return value;
    };
    // Term-wise range of sum(coeff * exp(-years * u)) over [lo, hi],
    // scaled by a common positive factor; null when 0 cannot be
    // excluded with a relative margin (floating-point honesty).
    const rangeExcludesZero = (lo: number, hi: number, derivative: boolean): boolean => {
        let shift = Number.NEGATIVE_INFINITY;
        for (const flow of flows) {shift = Math.max(shift, -flow.years * lo, -flow.years * hi);}
        let low = 0;
        let high = 0;
        let scale = 0;
        for (const flow of flows) {
            const coeff = derivative ? -flow.years * flow.amount : flow.amount;
            const atLo = coeff * Math.exp(-flow.years * lo - shift);
            const atHi = coeff * Math.exp(-flow.years * hi - shift);
            low += Math.min(atLo, atHi);
            high += Math.max(atLo, atHi);
            scale += Math.max(Math.abs(atLo), Math.abs(atHi));
        }
        const margin = 1e-12 * scale;
        return low > margin || high < -margin;
    };

    interface Interval { readonly lo: number; readonly hi: number; readonly flo: number; readonly fhi: number }
    const brackets: Array<{ lo: number; hi: number; flo: number }> = [];
    const pointRoots: number[] = [];
    const stack: Interval[] = [{ lo: lowerU, hi: upperU, flo: scaledNpv(lowerU), fhi: scaledNpv(upperU) }];
    let nodes = 0;
    while (stack.length > 0) {
        const interval = stack.pop() as Interval;
        nodes++;
        if (nodes > MAX_ISOLATION_NODES) {
            throw new RangeError(
                'XIRR is unavailable: the cash-flow stream has multiple sign changes and a unique root could not be certified.'
            );
        }
        if (rangeExcludesZero(interval.lo, interval.hi, false)) {
            continue; // Certified root-free.
        }
        if (rangeExcludesZero(interval.lo, interval.hi, true)) {
            // Monotone on the interval: at most one root, present
            // exactly when the endpoint signs straddle (or touch) 0.
            if (hasOppositeSigns(interval.flo, interval.fhi)) {
                brackets.push({ lo: interval.lo, hi: interval.hi, flo: interval.flo });
            } else if (interval.flo === 0 && !pointRoots.includes(interval.lo)) {
                pointRoots.push(interval.lo);
            } else if (interval.fhi === 0 && !pointRoots.includes(interval.hi)) {
                pointRoots.push(interval.hi);
            }
            continue;
        }
        if (interval.hi - interval.lo <= MIN_LOG_RATE_WIDTH) {
            if (hasOppositeSigns(interval.flo, interval.fhi)) {
                brackets.push({ lo: interval.lo, hi: interval.hi, flo: interval.flo });
                continue;
            }
            throw new RangeError(
                'XIRR is unavailable: the cash-flow stream has multiple sign changes and a unique root could not be certified (possible tangent or coincident roots).'
            );
        }
        const mid = interval.lo + ((interval.hi - interval.lo) / 2);
        const fmid = scaledNpv(mid);
        stack.push({ lo: interval.lo, hi: mid, flo: interval.flo, fhi: fmid });
        stack.push({ lo: mid, hi: interval.hi, flo: fmid, fhi: interval.fhi });
    }

    const rootCount = brackets.length + pointRoots.length;
    if (rootCount === 0) {
        throw new RangeError(
            'XIRR is unavailable: this cash-flow stream (multiple sign changes) has no root; receipts never cover contributions at any rate above -100%.'
        );
    }
    if (rootCount > 1) {
        throw new RangeError(
            `XIRR is unavailable: this cash-flow stream has ${String(rootCount)} distinct roots, so no single money-weighted return exists.`
        );
    }
    const toRate = (u: number): number => {
        const rate = Math.expm1(u);
        if (!Number.isFinite(rate) || rate <= -1) {
            throw new RangeError('XIRR is unavailable: the isolated root is outside the representable rate domain.');
        }
        return rate;
    };
    const point = pointRoots[0];
    if (point !== undefined) {
        return toRate(point);
    }
    let { lo, hi, flo } = brackets[0] as { lo: number; hi: number; flo: number };
    for (let iteration = 0; iteration < MAX_BISECTION_ITERATIONS && hi - lo > MIN_LOG_RATE_WIDTH; iteration++) {
        const mid = lo + ((hi - lo) / 2);
        const fmid = scaledNpv(mid);
        if (fmid === 0) {return toRate(mid);}
        if (hasOppositeSigns(flo, fmid)) {hi = mid;} else {lo = mid; flo = fmid;}
    }
    return toRate(lo + ((hi - lo) / 2));
}

function aggregateCashFlows(cashFlows: readonly XirrCashFlow[]): DatedAmount[] {
    const sortedFlows = cashFlows.map((flow) => {
        if (!(flow.date instanceof Date) || !Number.isFinite(flow.date.getTime())) {
            throw new RangeError('Each cash flow must have a valid Date.');
        }

        if (!Number.isFinite(flow.amount)) {
            throw new RangeError('Each cash-flow amount must be finite.');
        }

        return {
            timestamp: flow.date.getTime(),
            amount: flow.amount
        };
    }).sort((left, right) => left.timestamp - right.timestamp);

    const aggregated: DatedAmount[] = [];

    for (const flow of sortedFlows) {
        const previous = aggregated[aggregated.length - 1];

        if (previous?.timestamp === flow.timestamp) {
            const combinedAmount = previous.amount + flow.amount;
            if (!Number.isFinite(combinedAmount)) {
                throw new RangeError('Combined cash flows on the same date exceed the numeric range.');
            }

            aggregated[aggregated.length - 1] = {
                timestamp: flow.timestamp,
                amount: combinedAmount
            };
        } else {
            aggregated.push(flow);
        }
    }

    return aggregated.filter((flow) => flow.amount !== 0);
}

function hasOppositeSigns(left: number, right: number): boolean {
    return (left < 0 && right > 0) || (left > 0 && right < 0);
}
