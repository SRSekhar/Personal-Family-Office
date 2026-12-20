/**
 * Lot-size, tick-size, fractional-share and short-position policies for
 * the deterministic backtesting simulator (Workstream H).
 *
 * Nothing in this module invents a market rule. NSE lot sizes, tick
 * sizes, fractional-share availability and short-sale borrow/margin rules
 * are real market facts that this repository does not evidence, so no
 * value for any of them is hardcoded here:
 *
 * - Lot sizes and tick sizes exist ONLY when the caller supplies an
 *   explicit per-instrument rule. There is no per-run default and no
 *   exchange-wide assumption: a blanket lot or tick size would be an
 *   invented market rule. When no rule is supplied for an instrument,
 *   the simulator preserves its existing behaviour (whole shares, no lot
 *   or tick assumption) and records that limitation in every run result.
 * - Fractional shares are REJECTED by default. The only opt-in is an
 *   explicit `fractionalShares: { enabled: true, maxDecimalPlaces }`
 *   configuration, labelled in every run result as a caller assumption
 *   (fractional NSE equity trading is not an evidenced market fact).
 *   Integer-paise cash accounting is preserved: a fill quantity is
 *   reduced to the largest quantity whose fill value is representable
 *   in whole paise, recorded as an explicit partial-fill shortfall, and
 *   an order with no representable quantity is rejected — amounts are
 *   never rounded silently.
 * - Short positions are REJECTED, always. There is no opt-in: borrow
 *   cost and margin semantics cannot be modelled without inventing
 *   them, so `shortPositions` accepts only `{ mode: 'rejected' }` and
 *   any other mode rejects the run. The open decision (actual
 *   short-sale borrow/margin rules) is recorded in the limitation text,
 *   ADR §6 and acceptance §J.
 *
 * Every policy is validated fail-closed by
 * `resolveSimulationQuantityPolicies()`: a missing/invalid field, an
 * unknown instrument, a duplicate rule or an unknown key rejects the
 * run — never a silent default.
 */

/** How an order whose quantity is not a whole multiple of the lot size is handled. */
export type SimulationLotNonMultiplePolicy = 'reject-order' | 'round-down-to-lot';

export interface SimulationLotSizeRule {
    readonly instrumentId: string;
    /** Shares per lot; strictly positive safe integer, supplied by the caller. */
    readonly lotSize: number;
    readonly nonMultiplePolicy: SimulationLotNonMultiplePolicy;
}

/** How a slippage-adjusted fill price that is off the tick grid is handled. */
export type SimulationTickOffGridPolicy = 'reject-order' | 'round-to-nearest-tick';

export interface SimulationTickSizeRule {
    readonly instrumentId: string;
    /** Tick size in minor units (paise); strictly positive safe integer, supplied by the caller. */
    readonly tickSizeMinorUnits: number;
    readonly offGridPolicy: SimulationTickOffGridPolicy;
}

/**
 * Fractional-share opt-in. This is a caller assumption, not an evidenced
 * market fact: fractional NSE equity trading is not assumed anywhere.
 * `maxDecimalPlaces` bounds the quantity precision (1–6) so quantities
 * stay exactly representable as scaled integers.
 */
export type SimulationFractionalSharePolicy =
    | { readonly enabled: false }
    | { readonly enabled: true; readonly maxDecimalPlaces: number };

/**
 * Short positions. The ONLY supported mode is `'rejected'`: borrow cost
 * and margin semantics are undecided (see the limitation text), so no
 * short-selling opt-in exists. Any other mode rejects the run.
 */
export interface SimulationShortPositionPolicy {
    readonly mode: 'rejected';
}

export interface SimulationQuantityPolicies {
    /** Per-instrument lot-size rules; no per-run default exists. */
    readonly lotSizeRules?: readonly SimulationLotSizeRule[];
    /** Per-instrument tick-size rules; no per-run default exists. */
    readonly tickSizeRules?: readonly SimulationTickSizeRule[];
    /** Fractional shares: rejected unless explicitly opted in. */
    readonly fractionalShares?: SimulationFractionalSharePolicy;
    /** Short positions: only `{ mode: 'rejected' }` is supported. */
    readonly shortPositions?: SimulationShortPositionPolicy;
}

export interface ResolvedSimulationQuantityPolicies {
    /** Lot-size rules by instrument, sorted by instrumentId. */
    readonly lotSizeRules: readonly SimulationLotSizeRule[];
    readonly lotSizeByInstrument: ReadonlyMap<string, SimulationLotSizeRule>;
    /** Tick-size rules by instrument, sorted by instrumentId. */
    readonly tickSizeRules: readonly SimulationTickSizeRule[];
    readonly tickSizeByInstrument: ReadonlyMap<string, SimulationTickSizeRule>;
    readonly fractionalSharesEnabled: boolean;
    /** Decimal places when fractional shares are enabled; null otherwise. */
    readonly fractionalMaxDecimalPlaces: number | null;
    /** 1 when fractional shares are disabled, otherwise 10^maxDecimalPlaces. */
    readonly quantityScale: number;
    readonly shortPositionsMode: 'rejected';
}

const SHORT_POSITION_OPEN_DECISION =
    'Short selling is NOT supported: borrow cost, margin requirements, '
    + 'forced buy-in and settlement rules for short positions are undecided '
    + 'business decisions (no borrow/margin values are evidenced in this '
    + 'repository), so no short-selling opt-in exists and any shortPositions '
    + 'mode other than \'rejected\' rejects the run. A sell is limited to '
    + 'settled holdings; selling more than is held fills only the held '
    + 'quantity and records the remainder as a shortfall.';

const QUANTITY_POLICY_OPEN_DECISIONS =
    'Open decisions (not invented here): actual NSE lot sizes and tick '
    + 'sizes per instrument, whether fractional shares are permitted for a '
    + 'given instrument, and short-sale borrow/margin rules. Until the '
    + 'owner supplies evidenced values, lot/tick rules apply only where '
    + 'the caller configures them per instrument, fractional shares stay '
    + 'rejected unless explicitly opted in as a labelled caller assumption, '
    + 'and short positions stay rejected.';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(record: Record<string, unknown>, allowed: readonly string[], label: string): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}

function requireKnownInstrument(instrumentId: unknown, knownInstrumentIds: ReadonlySet<string>, label: string): string {
    if (typeof instrumentId !== 'string' || instrumentId === '') {
        throw new RangeError(`${label} instrumentId must be a non-empty string.`);
    }
    if (!knownInstrumentIds.has(instrumentId)) {
        throw new RangeError(`${label} references unknown instrument ${instrumentId}; no dataset in this run covers it.`);
    }
    return instrumentId;
}

/**
 * Validate caller-supplied quantity policies fail-closed and resolve
 * them into the deterministic form the simulator consumes. `undefined`
 * resolves to the default: whole shares, no lot/tick rules, fractional
 * shares rejected, short positions rejected.
 */
export function resolveSimulationQuantityPolicies(
    policies: SimulationQuantityPolicies | undefined,
    knownInstrumentIds: ReadonlySet<string>
): ResolvedSimulationQuantityPolicies {
    if (policies === undefined) {
        return {
            lotSizeRules: [],
            lotSizeByInstrument: new Map(),
            tickSizeRules: [],
            tickSizeByInstrument: new Map(),
            fractionalSharesEnabled: false,
            fractionalMaxDecimalPlaces: null,
            quantityScale: 1,
            shortPositionsMode: 'rejected'
        };
    }
    // Validate the raw caller-supplied value, not the declared type:
    // a JavaScript caller can pass an array or a mistyped field, so
    // these checks must stay meaningful at runtime.
    const unknownPolicies: unknown = policies;
    if (typeof unknownPolicies !== 'object' || unknownPolicies === null || Array.isArray(unknownPolicies)) {
        throw new RangeError('Quantity policies must be an object when supplied.');
    }
    rejectUnknownKeys(unknownPolicies as Record<string, unknown>, ['lotSizeRules', 'tickSizeRules', 'fractionalShares', 'shortPositions'], 'Quantity policies');

    const lotSizeRules: SimulationLotSizeRule[] = [];
    if (policies.lotSizeRules !== undefined) {
        if (!Array.isArray(policies.lotSizeRules)) {
            throw new RangeError('lotSizeRules must be an array of per-instrument lot-size rules.');
        }
        const seen = new Set<string>();
        for (const [index, raw] of policies.lotSizeRules.entries()) {
            const label = `Lot-size rule at index ${String(index)}`;
            if (!isRecord(raw)) {
                throw new RangeError(`${label} must be an object.`);
            }
            rejectUnknownKeys(raw, ['instrumentId', 'lotSize', 'nonMultiplePolicy'], label);
            const instrumentId = requireKnownInstrument(raw['instrumentId'], knownInstrumentIds, label);
            if (seen.has(instrumentId)) {
                throw new RangeError(`${label} duplicates the lot-size rule for instrument ${instrumentId}; one rule per instrument.`);
            }
            seen.add(instrumentId);
            if (!Number.isSafeInteger(raw['lotSize']) || (raw['lotSize'] as number) <= 0) {
                throw new RangeError(`${label} lotSize must be a positive safe integer number of shares.`);
            }
            if (raw['nonMultiplePolicy'] !== 'reject-order' && raw['nonMultiplePolicy'] !== 'round-down-to-lot') {
                throw new RangeError(`${label} nonMultiplePolicy must be 'reject-order' or 'round-down-to-lot'.`);
            }
            lotSizeRules.push({
                instrumentId,
                lotSize: raw['lotSize'] as number,
                nonMultiplePolicy: raw['nonMultiplePolicy']
            });
        }
    }

    const tickSizeRules: SimulationTickSizeRule[] = [];
    if (policies.tickSizeRules !== undefined) {
        if (!Array.isArray(policies.tickSizeRules)) {
            throw new RangeError('tickSizeRules must be an array of per-instrument tick-size rules.');
        }
        const seen = new Set<string>();
        for (const [index, raw] of policies.tickSizeRules.entries()) {
            const label = `Tick-size rule at index ${String(index)}`;
            if (!isRecord(raw)) {
                throw new RangeError(`${label} must be an object.`);
            }
            rejectUnknownKeys(raw, ['instrumentId', 'tickSizeMinorUnits', 'offGridPolicy'], label);
            const instrumentId = requireKnownInstrument(raw['instrumentId'], knownInstrumentIds, label);
            if (seen.has(instrumentId)) {
                throw new RangeError(`${label} duplicates the tick-size rule for instrument ${instrumentId}; one rule per instrument.`);
            }
            seen.add(instrumentId);
            if (!Number.isSafeInteger(raw['tickSizeMinorUnits']) || (raw['tickSizeMinorUnits'] as number) <= 0) {
                throw new RangeError(`${label} tickSizeMinorUnits must be a positive safe integer number of minor units (paise).`);
            }
            if (raw['offGridPolicy'] !== 'reject-order' && raw['offGridPolicy'] !== 'round-to-nearest-tick') {
                throw new RangeError(`${label} offGridPolicy must be 'reject-order' or 'round-to-nearest-tick'.`);
            }
            tickSizeRules.push({
                instrumentId,
                tickSizeMinorUnits: raw['tickSizeMinorUnits'] as number,
                offGridPolicy: raw['offGridPolicy']
            });
        }
    }

    let fractionalSharesEnabled = false;
    let fractionalMaxDecimalPlaces: number | null = null;
    if (policies.fractionalShares !== undefined) {
        const fractional = policies.fractionalShares;
        if (!isRecord(fractional)) {
            throw new RangeError('fractionalShares must be an object when supplied.');
        }
        // Copy into a plain record so the runtime validation below is
        // not narrowed away by the declared union type.
        const fractionalFields: Record<string, unknown> = { ...fractional };
        rejectUnknownKeys(fractionalFields, ['enabled', 'maxDecimalPlaces'], 'Fractional-share policy');
        if (typeof fractionalFields['enabled'] !== 'boolean') {
            throw new RangeError('Fractional-share policy enabled must be a boolean; fractional shares are rejected unless explicitly opted in.');
        }
        if (fractionalFields['enabled']) {
            if (!Number.isSafeInteger(fractionalFields['maxDecimalPlaces'])
                || (fractionalFields['maxDecimalPlaces'] as number) < 1
                || (fractionalFields['maxDecimalPlaces'] as number) > 6) {
                throw new RangeError(
                    'Fractional-share policy maxDecimalPlaces is required when fractional shares are enabled and must be a safe integer from 1 to 6.'
                );
            }
            fractionalSharesEnabled = true;
            fractionalMaxDecimalPlaces = fractionalFields['maxDecimalPlaces'] as number;
        } else if (fractionalFields['maxDecimalPlaces'] !== undefined) {
            throw new RangeError('Fractional-share policy maxDecimalPlaces must be absent when fractional shares are disabled.');
        }
    }

    if (policies.shortPositions !== undefined) {
        const short = policies.shortPositions;
        if (!isRecord(short)) {
            throw new RangeError('shortPositions must be an object when supplied.');
        }
        // Copy into a plain record so the runtime validation below is
        // not narrowed away by the declared literal type.
        const shortFields: Record<string, unknown> = { ...short };
        rejectUnknownKeys(shortFields, ['mode'], 'Short-position policy');
        if (shortFields['mode'] !== 'rejected') {
            throw new RangeError(
                `Short-position policy mode '${String(shortFields['mode'])}' is not supported. ${SHORT_POSITION_OPEN_DECISION}`
            );
        }
    }

    // Sort by instrumentId so the resolved form (and therefore the run
    // result) is deterministic regardless of the caller's rule order.
    const byInstrumentId = <T extends { readonly instrumentId: string }>(a: T, b: T): number =>
        (a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0);
    lotSizeRules.sort(byInstrumentId);
    tickSizeRules.sort(byInstrumentId);
    return {
        lotSizeRules,
        lotSizeByInstrument: new Map(lotSizeRules.map((rule) => [rule.instrumentId, rule])),
        tickSizeRules,
        tickSizeByInstrument: new Map(tickSizeRules.map((rule) => [rule.instrumentId, rule])),
        fractionalSharesEnabled,
        fractionalMaxDecimalPlaces,
        quantityScale: fractionalSharesEnabled && fractionalMaxDecimalPlaces !== null
            ? 10 ** fractionalMaxDecimalPlaces
            : 1,
        shortPositionsMode: 'rejected'
    };
}

/**
 * The limitation statement recorded in every run result. It states what
 * was configured, what was NOT assumed, and which decisions remain open.
 */
export function describeSimulationQuantityPolicies(resolved: ResolvedSimulationQuantityPolicies): string {
    const parts: string[] = [];
    if (resolved.lotSizeRules.length === 0) {
        parts.push(
            'No lot-size rule was configured: no lot size is assumed for any instrument, and orders are accepted in whole shares '
            + 'without a lot-multiple check.'
        );
    } else {
        parts.push(
            `Lot sizes are caller-supplied per instrument (${resolved.lotSizeRules.map((rule) => `${rule.instrumentId}: ${String(rule.lotSize)} shares, ${rule.nonMultiplePolicy}`).join('; ')}); `
            + 'no lot size is assumed for an instrument without a rule, and no NSE lot size is hardcoded. '
            + 'A partial fill is likewise capped down to whole lots, so a fill never strands an odd lot.'
        );
    }
    if (resolved.tickSizeRules.length === 0) {
        parts.push(
            'No tick-size rule was configured: no tick grid is assumed for any instrument, and fill prices are not constrained to a tick size.'
        );
    } else {
        parts.push(
            `Tick sizes are caller-supplied per instrument (${resolved.tickSizeRules.map((rule) => `${rule.instrumentId}: ${String(rule.tickSizeMinorUnits)} minor units (paise), ${rule.offGridPolicy}`).join('; ')}); `
            + 'the tick grid is anchored at zero minor units and constrains only the executed (slippage-adjusted) fill price, never the evidenced fill-bar open; '
            + 'no tick size is assumed for an instrument without a rule, and no NSE tick size is hardcoded.'
        );
    }
    if (resolved.fractionalSharesEnabled) {
        parts.push(
            `Fractional shares are ENABLED as an explicit caller assumption (up to ${String(resolved.fractionalMaxDecimalPlaces)} decimal places); `
            + 'this is not an evidenced market fact. Cash accounting stays in integer minor units (paise): a fill quantity is reduced to the '
            + 'largest quantity whose fill value is representable in whole paise (recorded as a partial-fill shortfall), and an order with no '
            + 'representable quantity is rejected rather than rounded silently.'
        );
    } else {
        parts.push(
            'Fractional shares are rejected: quantities are whole shares, and a non-integer quantity rejects the run.'
        );
    }
    parts.push(SHORT_POSITION_OPEN_DECISION);
    parts.push(QUANTITY_POLICY_OPEN_DECISIONS);
    return parts.join(' ');
}

/** Greatest common divisor of two non-negative safe integers. */
export function greatestCommonDivisor(a: number, b: number): number {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
        const remainder = x % y;
        x = y;
        y = remainder;
    }
    return x;
}

/**
 * Smallest positive scaled-quantity step (in 1/`scale` shares) such that
 * `step * priceMinorUnits` is divisible by `scale` for every price in
 * `pricesMinorUnits` — i.e. a quantity that is a multiple of this step
 * has a whole-paise value at each of those prices. With `scale` 1 the
 * step is always 1, so whole-share runs are unaffected.
 */
export function representabilityStep(pricesMinorUnits: readonly number[], scale: number): number {
    let step = 1;
    for (const price of pricesMinorUnits) {
        const divisor = greatestCommonDivisor(price, scale);
        const priceStep = scale / divisor;
        // Least common multiple of step and priceStep.
        step = (step * priceStep) / greatestCommonDivisor(step, priceStep);
    }
    return step;
}

/** Largest quantity at or below `quantityScaled` that is a multiple of `step`. */
export function largestRepresentableQuantity(quantityScaled: number, step: number): number {
    return Math.floor(quantityScaled / step) * step;
}

/** Round a minor-unit price to the nearest multiple of `tickSizeMinorUnits` (ties round up). */
export function roundToNearestTick(priceMinorUnits: number, tickSizeMinorUnits: number): number {
    return Math.round(priceMinorUnits / tickSizeMinorUnits) * tickSizeMinorUnits;
}

/**
 * Convert a caller-supplied decimal quantity to scaled integer units
 * (1 unit = 1/`scale` shares). Rejects non-finite, non-positive and
 * over-precise quantities. With `scale` 1 this is the whole-share check
 * (the error message is kept identical to the simulator's previous one).
 */
export function toScaledQuantity(quantity: unknown, scale: number, maxDecimalPlaces: number | null): number {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
        if (scale === 1) {
            throw new RangeError('Order quantity must be a positive safe integer number of whole shares.');
        }
        throw new RangeError('Order quantity must be a positive finite number of shares.');
    }
    const scaled = quantity * scale;
    if (Math.abs(scaled - Math.round(scaled)) > 1e-6 || !Number.isSafeInteger(Math.round(scaled))) {
        if (scale === 1) {
            throw new RangeError('Order quantity must be a positive safe integer number of whole shares.');
        }
        throw new RangeError(
            `Order quantity must have at most ${String(maxDecimalPlaces)} decimal place(s) under the configured fractional-share policy; `
            + 'a more precise quantity is rejected rather than rounded.'
        );
    }
    return Math.round(scaled);
}

/** Convert scaled integer units back to a decimal share quantity. */
export function fromScaledQuantity(quantityScaled: number, scale: number): number {
    return quantityScaled / scale;
}
