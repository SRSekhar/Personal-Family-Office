/**
 * Order validation for real family accounts.
 *
 * This is the real-account counterpart of the simulator's quantity
 * policies (`@pfo/backtesting` `quantity-policies.ts`): it validates a
 * proposed order against caller-supplied per-instrument rules and
 * rejects anything it cannot evidence — it never invents a market rule
 * and it never executes anything.
 *
 * Nothing here invents a market rule. NSE lot sizes, tick sizes,
 * fractional-share availability and short-sale borrow/margin rules are
 * real market facts that this repository does not evidence, so no value
 * for any of them is hardcoded:
 *
 * - Lot sizes and tick sizes exist ONLY when the caller supplies an
 *   explicit per-instrument rule, and a rule carries an `effectiveFrom`
 *   date and a `source` naming where the value was verified. A rule
 *   whose effective date is after the order date does not apply, and
 *   the result says so. When no rule is supplied for an instrument, no
 *   lot or tick assumption is made and the result records that
 *   limitation.
 * - Fractional shares are REJECTED unless two explicit capabilities
 *   agree: the account's `fractionalSharesAllowed` flag must be true
 *   AND a per-instrument capability with `enabled: true` must be
 *   supplied. Either one alone is not enough. A fractional quantity is
 *   bounded by `maxDecimalPlaces` (1–6) so quantities stay exactly
 *   representable as scaled integers, and a fill value that is not
 *   representable in whole paise is rejected — amounts are never
 *   rounded silently.
 * - Short positions are REJECTED, always. There is no opt-in: borrow
 *   cost and margin semantics cannot be modelled without inventing
 *   them, so a sell larger than the settled holding is rejected in
 *   full. There is no partial fill and no borrow.
 *
 * Malformed input (unknown fields, bad types, duplicate rules,
 * non-positive lot/tick sizes, an invalid effective date) throws a
 * `RangeError` — the caller supplied something unusable. A business
 * rejection (off-lot quantity, off-tick price, fractional quantity
 * without capability, sell exceeding the holding) never throws: it is
 * returned as `{ accepted: false, reasons }` so the caller can show
 * the household exactly why the order cannot be placed.
 */

import type { FamilyAccount } from './FamilyAccount.js';

export const ACCOUNT_ORDER_POLICY_VERSION = 'family-account-order-policy-v1';

/** How an order whose quantity is not a whole multiple of the lot size is handled. */
export type AccountLotNonMultiplePolicy = 'reject-order' | 'round-down-to-lot';

export interface AccountLotSizeRule {
    readonly instrumentId: string;
    /** Shares per lot; strictly positive safe integer, supplied by the caller. */
    readonly lotSize: number;
    readonly nonMultiplePolicy: AccountLotNonMultiplePolicy;
    /** First date the rule applies, `YYYY-MM-DD` (UTC). */
    readonly effectiveFrom: string;
    /** Where the value was verified, for example `'NSE circular 2026-10-01'`. */
    readonly source: string;
}

/** How a fill price that is off the tick grid is handled. */
export type AccountTickOffGridPolicy = 'reject-order' | 'round-to-nearest-tick';

export interface AccountTickSizeRule {
    readonly instrumentId: string;
    /** Tick size in minor units (paise); strictly positive safe integer, supplied by the caller. */
    readonly tickSizeMinorUnits: number;
    readonly offGridPolicy: AccountTickOffGridPolicy;
    /** First date the rule applies, `YYYY-MM-DD` (UTC). */
    readonly effectiveFrom: string;
    /** Where the value was verified, for example `'NSE circular 2026-10-01'`. */
    readonly source: string;
}

/**
 * Per-instrument fractional-share capability. This is a caller-stated
 * capability, not an evidenced market fact: fractional NSE equity
 * trading is not assumed anywhere.
 */
export type AccountFractionalCapability =
    | { readonly instrumentId: string; readonly enabled: false }
    | {
          readonly instrumentId: string;
          readonly enabled: true;
          /** Bounds quantity precision (1–6) so quantities stay exactly representable. */
          readonly maxDecimalPlaces: number;
      };

export interface AccountOrderPolicyInput {
    readonly account: FamilyAccount;
    readonly instrumentId: string;
    readonly side: 'buy' | 'sell';
    readonly quantity: number;
    /** Limit/expected price in minor units (paise) per share/unit. */
    readonly priceMinorUnits: number;
    /** Settled holding in the account, in shares/units; a sell may not exceed it. */
    readonly heldQuantity: number;
    /** Date of the proposed order; rules effective after this date do not apply. */
    readonly orderDate: Date;
    readonly lotSizeRules?: readonly AccountLotSizeRule[];
    readonly tickSizeRules?: readonly AccountTickSizeRule[];
    readonly fractionalCapabilities?: readonly AccountFractionalCapability[];
}

export type AccountOrderValidationResult =
    | {
          readonly accepted: true;
          readonly quantity: number;
          readonly priceMinorUnits: number;
          /** Adjustments applied under a round-down / round-to-nearest rule, in application order. */
          readonly adjustments: readonly string[];
          readonly appliedLotSizeRule: AccountLotSizeRule | null;
          readonly appliedTickSizeRule: AccountTickSizeRule | null;
          readonly appliedFractionalCapability: AccountFractionalCapability | null;
          /** Rules supplied for this instrument that were not yet effective on the order date. */
          readonly inactiveRules: readonly string[];
          readonly limitations: readonly string[];
      }
    | {
          readonly accepted: false;
          readonly reasons: readonly string[];
          readonly limitations: readonly string[];
      };

export const ACCOUNT_ORDER_SHORT_DECISION =
    'Short selling is NOT supported: borrow cost, margin requirements, ' +
    'forced buy-in and settlement rules for short positions are undecided ' +
    'business decisions (no borrow/margin values are evidenced in this ' +
    'repository), so a sell larger than the settled holding is rejected in ' +
    'full. There is no partial fill and no borrow.';

export const ACCOUNT_ORDER_OPEN_DECISIONS =
    'Open decisions (not invented here): actual NSE lot sizes and tick ' +
    'sizes per instrument with effective dates and sources, whether ' +
    'fractional shares are permitted for a given instrument, and ' +
    'short-sale borrow/margin rules. Until the owner supplies evidenced ' +
    'values, lot/tick rules apply only where the caller configures them ' +
    'per instrument with an effective date and a source, fractional ' +
    'shares stay rejected unless an explicit account capability and an ' +
    'explicit per-instrument capability both allow them, and short ' +
    'positions stay rejected.';

const ACCOUNT_ORDER_LIMITATIONS: readonly string[] = [
    ACCOUNT_ORDER_OPEN_DECISIONS,
    ACCOUNT_ORDER_SHORT_DECISION,
    'This validator checks a proposed order against supplied rules; it places no order, moves no cash and changes no holding.',
];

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

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requirePositiveSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
        throw new RangeError(`${label} must be a positive safe integer.`);
    }
    return value;
}

/** A real calendar date in `YYYY-MM-DD` form; rejects impossible dates such as 2026-02-30. */
function requireEffectiveDate(value: unknown, label: string): string {
    const checked = requireNonEmptyString(value, label);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(checked)) {
        throw new RangeError(`${label} must be a calendar date in YYYY-MM-DD form.`);
    }
    const parsed = new Date(`${checked}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== checked) {
        throw new RangeError(`${label} must be a real calendar date.`);
    }
    return checked;
}

function ruleAppliesOn(effectiveFrom: string, orderDate: Date): boolean {
    return effectiveFrom <= orderDate.toISOString().slice(0, 10);
}

function validateLotSizeRule(raw: unknown, label: string): AccountLotSizeRule {
    if (!isRecord(raw)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        raw,
        ['instrumentId', 'lotSize', 'nonMultiplePolicy', 'effectiveFrom', 'source'],
        label,
    );
    const instrumentId = requireNonEmptyString(raw['instrumentId'], `${label} instrumentId`);
    const lotSize = requirePositiveSafeInteger(raw['lotSize'], `${label} lotSize`);
    if (
        raw['nonMultiplePolicy'] !== 'reject-order' &&
        raw['nonMultiplePolicy'] !== 'round-down-to-lot'
    ) {
        throw new RangeError(
            `${label} nonMultiplePolicy must be 'reject-order' or 'round-down-to-lot'.`,
        );
    }
    const effectiveFrom = requireEffectiveDate(raw['effectiveFrom'], `${label} effectiveFrom`);
    const source = requireNonEmptyString(raw['source'], `${label} source`);
    return {
        instrumentId,
        lotSize,
        nonMultiplePolicy: raw['nonMultiplePolicy'],
        effectiveFrom,
        source,
    };
}

function validateTickSizeRule(raw: unknown, label: string): AccountTickSizeRule {
    if (!isRecord(raw)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        raw,
        ['instrumentId', 'tickSizeMinorUnits', 'offGridPolicy', 'effectiveFrom', 'source'],
        label,
    );
    const instrumentId = requireNonEmptyString(raw['instrumentId'], `${label} instrumentId`);
    const tickSizeMinorUnits = requirePositiveSafeInteger(
        raw['tickSizeMinorUnits'],
        `${label} tickSizeMinorUnits`,
    );
    if (
        raw['offGridPolicy'] !== 'reject-order' &&
        raw['offGridPolicy'] !== 'round-to-nearest-tick'
    ) {
        throw new RangeError(
            `${label} offGridPolicy must be 'reject-order' or 'round-to-nearest-tick'.`,
        );
    }
    const effectiveFrom = requireEffectiveDate(raw['effectiveFrom'], `${label} effectiveFrom`);
    const source = requireNonEmptyString(raw['source'], `${label} source`);
    return {
        instrumentId,
        tickSizeMinorUnits,
        offGridPolicy: raw['offGridPolicy'],
        effectiveFrom,
        source,
    };
}

function validateFractionalCapability(raw: unknown, label: string): AccountFractionalCapability {
    if (!isRecord(raw)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(raw, ['instrumentId', 'enabled', 'maxDecimalPlaces'], label);
    const instrumentId = requireNonEmptyString(raw['instrumentId'], `${label} instrumentId`);
    if (typeof raw['enabled'] !== 'boolean') {
        throw new RangeError(`${label} enabled must be a boolean.`);
    }
    if (raw['enabled']) {
        if (
            typeof raw['maxDecimalPlaces'] !== 'number' ||
            !Number.isSafeInteger(raw['maxDecimalPlaces']) ||
            raw['maxDecimalPlaces'] < 1 ||
            raw['maxDecimalPlaces'] > 6
        ) {
            throw new RangeError(
                `${label} maxDecimalPlaces must be an integer from 1 to 6 when fractional shares are enabled.`,
            );
        }
        return { instrumentId, enabled: true, maxDecimalPlaces: raw['maxDecimalPlaces'] };
    }
    if (raw['maxDecimalPlaces'] !== undefined) {
        throw new RangeError(
            `${label} maxDecimalPlaces must be absent when fractional shares are disabled.`,
        );
    }
    return { instrumentId, enabled: false };
}

function findRule<T extends { readonly instrumentId: string }>(
    rules: readonly T[],
    instrumentId: string,
    label: string,
): T | undefined {
    const matches = rules.filter((rule) => rule.instrumentId === instrumentId);
    if (matches.length > 1) {
        throw new RangeError(
            `Duplicate ${label} for instrument '${instrumentId}'; one rule per instrument.`,
        );
    }
    return matches[0];
}

/**
 * Validates a proposed order for a real family account against the
 * supplied per-instrument rules. Never throws for a business rejection;
 * throws `RangeError` only for malformed input. The input is validated
 * from `unknown`: a caller can pass anything, and only a well-formed
 * order is validated against the rules.
 */
export function validateFamilyAccountOrder(input: unknown): AccountOrderValidationResult {
    if (!isRecord(input)) {
        throw new RangeError('Account order input must be an object.');
    }
    rejectUnknownKeys(
        input,
        [
            'account',
            'instrumentId',
            'side',
            'quantity',
            'priceMinorUnits',
            'heldQuantity',
            'orderDate',
            'lotSizeRules',
            'tickSizeRules',
            'fractionalCapabilities',
        ],
        'Account order input',
    );
    const account = input['account'];
    if (
        account === null ||
        typeof account !== 'object' ||
        typeof (account as { readonly fractionalSharesAllowed?: unknown })[
            'fractionalSharesAllowed'
        ] !== 'boolean' ||
        typeof (account as { readonly id?: unknown })['id'] !== 'object'
    ) {
        throw new RangeError('Account order input requires a FamilyAccount.');
    }
    const familyAccount = account as FamilyAccount;
    const instrumentId = requireNonEmptyString(input['instrumentId'], 'Account order instrumentId');
    if (input['side'] !== 'buy' && input['side'] !== 'sell') {
        throw new RangeError("Account order side must be 'buy' or 'sell'.");
    }
    const side = input['side'];
    if (
        typeof input['quantity'] !== 'number' ||
        !Number.isFinite(input['quantity']) ||
        input['quantity'] <= 0
    ) {
        throw new RangeError('Account order quantity must be a positive finite number.');
    }
    const quantityInput = input['quantity'];
    const priceMinorUnits = requirePositiveSafeInteger(
        input['priceMinorUnits'],
        'Account order priceMinorUnits',
    );
    if (
        typeof input['heldQuantity'] !== 'number' ||
        !Number.isFinite(input['heldQuantity']) ||
        input['heldQuantity'] < 0
    ) {
        throw new RangeError('Account order heldQuantity must be a non-negative finite number.');
    }
    const heldQuantity = input['heldQuantity'];
    if (!(input['orderDate'] instanceof Date) || !Number.isFinite(input['orderDate'].getTime())) {
        throw new RangeError('Account order orderDate must be a valid date.');
    }
    const orderDate = input['orderDate'];

    const lotSizeRulesRaw: unknown = input['lotSizeRules'] ?? [];
    if (!Array.isArray(lotSizeRulesRaw)) {
        throw new RangeError('Account order lotSizeRules must be an array.');
    }
    const lotSizeRules = lotSizeRulesRaw.map((rule, index) =>
        validateLotSizeRule(rule, `Lot size rule ${String(index)}`),
    );
    const tickSizeRulesRaw: unknown = input['tickSizeRules'] ?? [];
    if (!Array.isArray(tickSizeRulesRaw)) {
        throw new RangeError('Account order tickSizeRules must be an array.');
    }
    const tickSizeRules = tickSizeRulesRaw.map((rule, index) =>
        validateTickSizeRule(rule, `Tick size rule ${String(index)}`),
    );
    const fractionalCapabilitiesRaw: unknown = input['fractionalCapabilities'] ?? [];
    if (!Array.isArray(fractionalCapabilitiesRaw)) {
        throw new RangeError('Account order fractionalCapabilities must be an array.');
    }
    const fractionalCapabilities = fractionalCapabilitiesRaw.map((rule, index) =>
        validateFractionalCapability(rule, `Fractional capability ${String(index)}`),
    );

    const lotRule = findRule(lotSizeRules, instrumentId, 'lot size rule');
    const tickRule = findRule(tickSizeRules, instrumentId, 'tick size rule');
    const fractionalCapability = findRule(
        fractionalCapabilities,
        instrumentId,
        'fractional capability',
    );

    const reasons: string[] = [];
    const adjustments: string[] = [];
    const inactiveRules: string[] = [];

    let quantity = quantityInput;
    let price = priceMinorUnits;

    // Fractional capability: both gates must agree before any fractional
    // quantity is considered, and the quantity must be exactly
    // representable at the stated precision.
    let quantityScale = 1;
    let fractionalEnabled = false;
    if (!Number.isInteger(quantity)) {
        if (!familyAccount.fractionalSharesAllowed) {
            reasons.push(
                `Fractional quantity ${String(quantity)} is rejected: account '${familyAccount.id.toString()}' does not allow fractional shares.`,
            );
        } else if (fractionalCapability === undefined || !fractionalCapability.enabled) {
            reasons.push(
                `Fractional quantity ${String(quantity)} is rejected: no fractional-share capability is evidenced for instrument '${instrumentId}'.`,
            );
        } else {
            const scale = 10 ** fractionalCapability.maxDecimalPlaces;
            const scaled = quantity * scale;
            if (
                !Number.isSafeInteger(Math.round(scaled)) ||
                Math.abs(scaled - Math.round(scaled)) > 1e-9
            ) {
                reasons.push(
                    `Fractional quantity ${String(quantity)} is rejected: it is not exactly representable at ${String(fractionalCapability.maxDecimalPlaces)} decimal places.`,
                );
            } else {
                fractionalEnabled = true;
                quantityScale = scale;
            }
        }
    } else if (fractionalCapability !== undefined && fractionalCapability.enabled) {
        fractionalEnabled = true;
        quantityScale = 10 ** fractionalCapability.maxDecimalPlaces;
    }

    // Tick grid: applied before the lot check so a rounded price is the
    // price every later check sees.
    let appliedTickRule: AccountTickSizeRule | null = null;
    if (tickRule !== undefined) {
        if (!ruleAppliesOn(tickRule.effectiveFrom, orderDate)) {
            inactiveRules.push(
                `Tick size rule for '${instrumentId}' (tick ${String(tickRule.tickSizeMinorUnits)} paise, effective ${tickRule.effectiveFrom}) is not yet effective on the order date and was not applied.`,
            );
        } else {
            appliedTickRule = tickRule;
            if (price % tickRule.tickSizeMinorUnits !== 0) {
                if (tickRule.offGridPolicy === 'reject-order') {
                    reasons.push(
                        `Price ${String(price)} paise is rejected: it is not on the ${String(tickRule.tickSizeMinorUnits)}-paise tick grid for instrument '${instrumentId}'.`,
                    );
                } else {
                    const rounded =
                        Math.round(price / tickRule.tickSizeMinorUnits) *
                        tickRule.tickSizeMinorUnits;
                    if (rounded <= 0) {
                        reasons.push(
                            `Price ${String(price)} paise is rejected: rounding to the ${String(tickRule.tickSizeMinorUnits)}-paise tick grid leaves no positive price.`,
                        );
                    } else {
                        adjustments.push(
                            `Price rounded from ${String(price)} to ${String(rounded)} paise to the ${String(tickRule.tickSizeMinorUnits)}-paise tick grid for instrument '${instrumentId}'.`,
                        );
                        price = rounded;
                    }
                }
            }
        }
    }

    // Lot multiple: checked on scaled integers so fractional quantities
    // compare exactly.
    let appliedLotRule: AccountLotSizeRule | null = null;
    if (lotRule !== undefined) {
        if (!ruleAppliesOn(lotRule.effectiveFrom, orderDate)) {
            inactiveRules.push(
                `Lot size rule for '${instrumentId}' (lot ${String(lotRule.lotSize)}, effective ${lotRule.effectiveFrom}) is not yet effective on the order date and was not applied.`,
            );
        } else {
            appliedLotRule = lotRule;
            const scaledQuantity = Math.round(quantity * quantityScale);
            const scaledLot = lotRule.lotSize * quantityScale;
            if (scaledQuantity % scaledLot !== 0) {
                if (lotRule.nonMultiplePolicy === 'reject-order') {
                    reasons.push(
                        `Quantity ${String(quantity)} is rejected: it is not a whole multiple of the lot size ${String(lotRule.lotSize)} for instrument '${instrumentId}'.`,
                    );
                } else {
                    const roundedDown =
                        (Math.floor(scaledQuantity / scaledLot) * scaledLot) / quantityScale;
                    if (roundedDown <= 0) {
                        reasons.push(
                            `Quantity ${String(quantity)} is rejected: rounding down to the lot size ${String(lotRule.lotSize)} for instrument '${instrumentId}' leaves no quantity.`,
                        );
                    } else {
                        adjustments.push(
                            `Quantity rounded down from ${String(quantity)} to ${String(roundedDown)} to a whole multiple of the lot size ${String(lotRule.lotSize)} for instrument '${instrumentId}'.`,
                        );
                        quantity = roundedDown;
                    }
                }
            }
        }
    }

    // Whole-paise fill value: a quantity whose value is not representable
    // in whole paise is rejected rather than rounded silently.
    const fillValue = quantity * price;
    if (
        !Number.isSafeInteger(Math.round(fillValue)) ||
        Math.abs(fillValue - Math.round(fillValue)) > 1e-9
    ) {
        reasons.push(
            `Quantity ${String(quantity)} at ${String(price)} paise is rejected: the fill value is not representable in whole paise.`,
        );
    }

    // No shorts: a sell may not exceed the settled holding, and the
    // excess is never partially filled or borrowed.
    if (side === 'sell' && quantity > heldQuantity) {
        reasons.push(
            `Sell of ${String(quantity)} is rejected: the settled holding is ${String(heldQuantity)} and short positions are not supported.`,
        );
    }

    if (reasons.length > 0) {
        return { accepted: false, reasons, limitations: ACCOUNT_ORDER_LIMITATIONS };
    }

    return {
        accepted: true,
        quantity,
        priceMinorUnits: price,
        adjustments,
        appliedLotSizeRule: appliedLotRule,
        appliedTickSizeRule: appliedTickRule,
        appliedFractionalCapability: fractionalEnabled ? (fractionalCapability ?? null) : null,
        inactiveRules,
        limitations: ACCOUNT_ORDER_LIMITATIONS,
    };
}
