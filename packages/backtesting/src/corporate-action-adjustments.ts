/**
 * Corporate-action adjustment policies for the deterministic
 * backtesting simulator: split restatement and dividend cash credit
 * as explicit, caller-configured opt-ins (CORP-007–CORP-008).
 *
 * Background: CORP-002–CORP-006 (see `contracts.ts` and
 * `simulation.ts`) enforce corporate-action evidence fail-closed but
 * deliberately adjust nothing — a split never restated holdings and
 * a dividend never credited cash, because the mechanical adjustment
 * semantics were open business decisions. This module implements
 * those two adjustments ONLY as opt-ins, on the same pattern as the
 * fractional-share opt-in in `quantity-policies.ts`:
 *
 * - BOTH adjustments are DISABLED by default. A run that does not
 *   supply `corporateActionAdjustments` behaves exactly as before:
 *   no price, holding or cash is ever adjusted, and the run result
 *   records that nothing was applied.
 * - Each adjustment is enabled only by an explicit
 *   `{ enabled: true }` object. Enabling one is labelled a CALLER
 *   ASSUMPTION in every run result: neither the split semantics nor
 *   the dividend semantics below are evidenced market facts, and
 *   neither is an NSE rule. No NSE value is hardcoded here.
 * - Every application is recorded in the run result
 *   (`corporateActionAdjustmentsApplied`): event id, instrument,
 *   type, effective time, application time, quantity before/after
 *   and cash credited. Nothing is ever adjusted silently.
 *
 * Semantics (what "enabled" actually does — read before opting in):
 *
 * SPLIT RESTATEMENT (`splitRestatement`): restates HOLDING QUANTITY
 * only. When a split event becomes visible at a decision (effective
 * AND knowable under the TIME-007/UNI-007 projection), holdings in
 * that instrument held at that decision are multiplied by the
 * evidenced split factor (new shares per old share). Historical
 * bars are NEVER rewritten and no price is ever restated: restating
 * an evidenced bar would falsify the fill prices of trades that
 * executed at the pre-split price, so pre-split valuations use
 * pre-split closes and post-split valuations use post-split closes
 * exactly as evidenced. The quantity change is the whole
 * restatement. A holding whose restated quantity is not
 * representable (a non-whole-share result when fractional shares
 * are disabled, or a result beyond the configured fractional
 * precision when they are enabled) rejects the run fail-closed —
 * quantities are never rounded to fit a split.
 *
 * DIVIDEND CASH CREDIT (`dividendCashCredit`): credits cash at the
 * event's `effectiveAt`. When a dividend event becomes visible at a
 * decision, cash is credited by
 * `holdings at that decision x evidenced amountPerShareMinorUnits`.
 * There is NO pay-date modelling (the credit lands at the effective
 * time, which the evidence contract calls the ex-date semantics —
 * see `contracts.ts`), NO tax, withholding, STT or fee modelling,
 * and NO price adjustment for the ex-dividend drop: the evidenced
 * closes already reflect whatever the market did. A credit that is
 * not a whole number of paise rejects the run fail-closed.
 *
 * Application timing and ordering:
 *
 * - Adjustments apply ONCE per event, at the first decision where
 *   the event is visible in the projected view, after pending fills
 *   for that decision have settled and before the strategy sees the
 *   portfolio — so the strategy sees restated holdings and credited
 *   cash, and the decision's valuation reflects them.
 * - An event effective after the last decision time is never
 *   applied: no decision view ever makes it visible, and no
 *   adjustment is invented after the run ends.
 * - When several events are visible at the same decision they apply
 *   in deterministic order (effectiveAt, then eventId). A split and
 *   a dividend for the same instrument effective at the same time
 *   therefore apply in eventId order, and the combined result is a
 *   caller assumption: the evidence contract does not define which
 *   quantity a same-day dividend is paid on. Callers who need a
 *   specific ordering should not supply both events effective at the
 *   same time.
 * - Adjustments do NOT lift the corporate-action exclusion: under
 *   `exclude-affected-periods` / `require-complete-events` the
 *   affected instrument stays excluded from orders at/after the
 *   event, even when its holdings were restated or its dividend
 *   credited. An adjustment is a holding/cash restatement, not
 *   permission to trade the affected instrument.
 * - Enabling either adjustment under `reject-any-action` rejects
 *   the run: that policy rejects the run for any in-window event
 *   before any adjustment could apply, so the opt-in would be dead
 *   configuration. Fail-closed rejection says so explicitly.
 * - Rights, merger, spin-off and delisting events have NO
 *   adjustment semantics here and are never adjusted: under the
 *   existing policies they reject the run (CORP-006), and this
 *   module does not change that.
 *
 * Open decisions that remain open after this module (not decided
 * here): the actual split restatement convention an owner wants
 * (holding-only, as implemented, vs price restatement of historical
 * bars — the latter is deliberately NOT implemented, for the reason
 * above), dividend pay-date vs ex-date credit timing, dividend tax /
 * withholding treatment, and whether the post-action trading
 * exclusion should ever be lifted. Until the owner decides those,
 * the opt-ins above are the only adjustment behaviour available,
 * and both stay off unless a caller explicitly enables them.
 */

import type { CorporateActionPolicy } from './contracts.js';

/** One opt-in switch. `{ enabled: true }` is a labelled caller assumption; `{ enabled: false }` (or absence) means no adjustment. */
export type CorporateActionAdjustmentSwitch =
    | { readonly enabled: false }
    | { readonly enabled: true };

export interface CorporateActionAdjustmentPolicies {
    /**
     * Split holding-quantity restatement. Disabled by default; when
     * enabled, holdings are multiplied by the evidenced split factor
     * at the first decision where the split is visible. Bars and
     * prices are never restated.
     */
    readonly splitRestatement?: CorporateActionAdjustmentSwitch;
    /**
     * Dividend cash credit. Disabled by default; when enabled, cash
     * is credited at the event's effective time by holdings x
     * evidenced amount per share. No pay-date or tax modelling.
     */
    readonly dividendCashCredit?: CorporateActionAdjustmentSwitch;
}

export interface ResolvedCorporateActionAdjustments {
    readonly splitRestatementEnabled: boolean;
    readonly dividendCashCreditEnabled: boolean;
}

export interface CorporateActionAdjustmentRecord {
    readonly eventId: string;
    readonly instrumentId: string;
    readonly type: 'split' | 'dividend';
    readonly effectiveAt: string;
    /** The decision time at which the adjustment was applied. */
    readonly appliedAt: string;
    /** Holding quantity (shares) immediately before the adjustment. */
    readonly quantityBeforeShares: number;
    /** Holding quantity (shares) immediately after the adjustment. */
    readonly quantityAfterShares: number;
    /** Cash credited by this adjustment, in minor units (paise); zero for a split. */
    readonly cashCreditMinorUnits: number;
    /** Evidenced split factor; null for a dividend. */
    readonly factor: number | null;
    /** Evidenced dividend per share in minor units (paise); null for a split. */
    readonly amountPerShareMinorUnits: number | null;
}

const CALLER_ASSUMPTION_LABEL =
    'Caller assumption: enabling a corporate-action adjustment is an explicit caller choice, not an evidenced market fact and not an NSE rule. ';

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

function resolveSwitch(
    value: unknown,
    label: string
): boolean {
    if (value === undefined) {
        return false;
    }
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object with an 'enabled' boolean when supplied.`);
    }
    rejectUnknownKeys(value, ['enabled'], label);
    if (typeof value['enabled'] !== 'boolean') {
        throw new RangeError(`${label} 'enabled' must be a boolean; the adjustment is disabled unless explicitly opted in.`);
    }
    return value['enabled'];
}

/**
 * Validate caller-supplied corporate-action adjustment policies
 * fail-closed and resolve them into the deterministic form the
 * simulator consumes. `undefined` resolves to both adjustments
 * disabled — the pre-existing behaviour (no price, holding or cash
 * adjustment). Enabling either adjustment under
 * `reject-any-action` rejects the run: that policy rejects any
 * in-window event before an adjustment could apply.
 */
export function resolveCorporateActionAdjustments(
    policies: CorporateActionAdjustmentPolicies | undefined,
    corporateActionPolicy: CorporateActionPolicy
): ResolvedCorporateActionAdjustments {
    if (policies === undefined) {
        return { splitRestatementEnabled: false, dividendCashCreditEnabled: false };
    }
    const unknownPolicies: unknown = policies;
    if (typeof unknownPolicies !== 'object' || unknownPolicies === null || Array.isArray(unknownPolicies)) {
        throw new RangeError('Corporate-action adjustment policies must be an object when supplied.');
    }
    rejectUnknownKeys(
        unknownPolicies as Record<string, unknown>,
        ['splitRestatement', 'dividendCashCredit'],
        'Corporate-action adjustment policies'
    );
    const splitRestatementEnabled = resolveSwitch(policies.splitRestatement, 'Split-restatement policy');
    const dividendCashCreditEnabled = resolveSwitch(policies.dividendCashCredit, 'Dividend cash-credit policy');
    if ((splitRestatementEnabled || dividendCashCreditEnabled) && corporateActionPolicy === 'reject-any-action') {
        throw new RangeError(
            'Corporate-action adjustments cannot be enabled under corporateActionPolicy \'reject-any-action\': '
            + 'that policy rejects the run for any in-window corporate-action event before an adjustment could apply, '
            + 'so an enabled adjustment would be dead configuration. Use \'exclude-affected-periods\' or '
            + '\'require-complete-events\' to apply adjustments.'
        );
    }
    return { splitRestatementEnabled, dividendCashCreditEnabled };
}

/**
 * The limitation statement recorded in every run result. It states
 * what was configured, what was NOT assumed, and which decisions
 * remain open.
 */
export function describeCorporateActionAdjustments(resolved: ResolvedCorporateActionAdjustments): string {
    const parts: string[] = [];
    if (!resolved.splitRestatementEnabled && !resolved.dividendCashCreditEnabled) {
        parts.push(
            'No corporate-action adjustment is applied: split restatement and dividend cash credit are both disabled (the default). '
            + 'A split never restates holdings, bars or prices, and a dividend never credits cash; holdings and cash are exactly as the fills left them.'
        );
    } else {
        parts.push(CALLER_ASSUMPTION_LABEL);
        if (resolved.splitRestatementEnabled) {
            parts.push(
                'Split restatement is ENABLED as an explicit caller assumption: at the first decision where a split event is visible '
                + '(effective and knowable), holdings in that instrument are multiplied by the evidenced split factor. '
                + 'Historical bars are never rewritten and no price is restated — pre-split valuations use pre-split closes and post-split valuations use post-split closes as evidenced. '
                + 'A restated quantity that is not representable (non-whole shares without the fractional-share opt-in, or beyond its precision with it) rejects the run rather than being rounded.'
            );
        } else {
            parts.push('Split restatement is disabled: a split never restates holdings, bars or prices.');
        }
        if (resolved.dividendCashCreditEnabled) {
            parts.push(
                'Dividend cash credit is ENABLED as an explicit caller assumption: at the first decision where a dividend event is visible, '
                + 'cash is credited by holdings held at that decision multiplied by the evidenced dividend per share, at the event effective time. '
                + 'There is no pay-date modelling, no tax or withholding, and no ex-dividend price adjustment; a credit that is not a whole number of paise rejects the run.'
            );
        } else {
            parts.push('Dividend cash credit is disabled: a dividend never credits cash.');
        }
        parts.push(
            'Each adjustment applies once per event, after pending fills settle and before the strategy sees the portfolio at that decision. '
            + 'An event effective after the last decision time is never applied. '
            + 'Adjustments do not lift the corporate-action exclusion: the affected instrument stays excluded from orders at/after the event under '
            + '\'exclude-affected-periods\' / \'require-complete-events\'.'
        );
    }
    parts.push(
        'Open decisions (not decided here): whether historical prices should ever be restated for a split (not implemented — restating evidenced bars would falsify fill prices), '
        + 'dividend pay-date vs ex-date credit timing, and dividend tax/withholding treatment.'
    );
    return parts.join(' ');
}

/**
 * Restated holding quantity in scaled units (1 unit = 1/`quantityScale`
 * shares) for a split of the given factor. Throws fail-closed when the
 * restated quantity is not representable in scaled units — quantities
 * are never rounded to fit a split.
 */
export function computeSplitRestatedQuantityScaled(
    quantityScaled: number,
    factor: number,
    quantityScale: number
): number {
    if (!Number.isFinite(factor) || factor <= 0) {
        throw new RangeError('A split factor must be a finite positive number; a split factor is never fabricated.');
    }
    if (!Number.isSafeInteger(quantityScaled) || quantityScaled < 0) {
        throw new RangeError('Split restatement requires a non-negative integer scaled holding quantity.');
    }
    const restated = quantityScaled * factor;
    if (Math.abs(restated - Math.round(restated)) > 1e-6 || !Number.isSafeInteger(Math.round(restated))) {
        throw new RangeError(
            `Split restatement of ${String(quantityScaled / quantityScale)} share(s) by factor ${String(factor)} `
            + `is ${String(restated / quantityScale)} share(s), which is not representable at the configured quantity precision; `
            + 'the run is rejected rather than rounding the holding to fit the split.'
        );
    }
    return Math.round(restated);
}

/**
 * Dividend cash credit in minor units (paise) for a holding of
 * `quantityScaled` scaled units at `amountPerShareMinorUnits` paise
 * per share. Throws fail-closed when the credit is not a whole
 * number of paise — cash is never rounded to fit a dividend.
 */
export function computeDividendCreditMinorUnits(
    quantityScaled: number,
    amountPerShareMinorUnits: number,
    quantityScale: number
): number {
    if (!Number.isSafeInteger(amountPerShareMinorUnits) || amountPerShareMinorUnits <= 0) {
        throw new RangeError('A dividend amount per share must be a positive integer number of minor units (paise).');
    }
    if (!Number.isSafeInteger(quantityScaled) || quantityScaled < 0) {
        throw new RangeError('Dividend cash credit requires a non-negative integer scaled holding quantity.');
    }
    const creditScaled = quantityScaled * amountPerShareMinorUnits;
    if (!Number.isSafeInteger(creditScaled)) {
        throw new RangeError(
            'Dividend cash credit exceeds the supported minor-unit range; the run is rejected rather than crediting an imprecise amount.'
        );
    }
    if (creditScaled % quantityScale !== 0) {
        throw new RangeError(
            `Dividend cash credit of ${String(quantityScaled / quantityScale)} share(s) at ${String(amountPerShareMinorUnits)} minor units per share `
            + `is ${String(creditScaled / quantityScale)} minor units, which is not a whole number of paise; `
            + 'the run is rejected rather than rounding the credit.'
        );
    }
    return creditScaled / quantityScale;
}
