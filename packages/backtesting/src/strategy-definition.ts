import { createHash } from 'node:crypto';

import type { BacktestStrategyDescriptor } from './contracts.js';
import type { DecisionTimeView } from './decision-time-projection.js';
import {
    describeIndicatorCondition,
    evaluateIndicatorCondition,
    INDICATOR_CONDITIONS_VERSION,
    isIndicatorConditionKind,
    validateIndicatorCondition,
    type IndicatorCondition,
} from './indicator-conditions.js';
import type {
    SimulationOrderIntent,
    SimulationPortfolioSnapshot,
    SimulationStrategy,
} from './simulation.js';

/**
 * General strategy authoring beyond explicit orders — a small, explicit,
 * fail-closed strategy-definition contract (cycle 4, backtesting).
 *
 * Until now a backtest strategy could only be supplied as an arbitrary
 * `evaluate` callback (`SimulationStrategy`) or as per-decision explicit
 * orders from the dashboard. Both are legitimate, but neither is
 * authorable: there was no named, reviewable, digest-addressed
 * definition of what a strategy DOES. This module adds that layer
 * without replacing either: a `StrategyDefinition` is a named set of
 * explicit rules over projected views only, compiled by
 * `compileStrategyDefinition()` into an ordinary `SimulationStrategy`
 * that runs in the existing simulator and walk-forward evaluation
 * unchanged.
 *
 * What a definition may express (nothing else):
 *
 * - One or more rules, each bound to one explicit instrument. A rule
 *   compares the latest visible close for that instrument against
 *   either the simple moving average of the last `windowBars` visible
 *   closes (`close-above-moving-average` /
 *   `close-below-moving-average`) or the previous visible close
 *   (`close-above-previous-close` / `close-below-previous-close`), or
 *   it is an indicator condition from `indicator-conditions.ts`
 *   (Mission R Day 3: EMA/RSI/MACD/Bollinger/ROC/ADX/relative-volume
 *   comparisons with every period and threshold explicit). Rules for
 *   one instrument combine with AND: every rule must hold for a buy
 *   signal. There is no OR, no weighting, no scoring and
 *   no optimisation — a definition that needs a disjunction is two
 *   definitions, each reviewed on its own. Indicator rules are
 *   tri-state: during indicator warm-up, or when a volume condition's
 *   bars carry absent volume, the rule cannot be established and the
 *   instrument receives no order either way — never a buy, and never
 *   a sell-all exit on an unestablished rule. One definitively false
 *   rule does establish that the AND no longer holds, so an exit can
 *   fire while another rule is still warming up.
 * - One explicit position sizing: a fixed whole-share quantity
 *   (`fixed-quantity`), a fixed cash amount in integer paise
 *   (`fixed-cash-minor-units`, converted to whole shares at the
 *   latest visible close, rounded DOWN, and producing no order when
 *   the amount buys less than one share), or a fraction of the
 *   settled portfolio value (`percent-of-portfolio-value`, converted
 *   to whole shares at the latest visible close, rounded DOWN, and
 *   producing no order when the fraction buys less than one share
 *   or when the portfolio cannot be valued from visible bars — see
 *   below). No leverage, no volatility sizing: those need market
 *   facts this repository does not evidence.
 * - Optional explicit risk and portfolio constraints, all caps, all
 *   enforced at order-intent time and all fail-closed: a maximum
 *   position size as a fraction of portfolio value, a maximum number
 *   of simultaneous positions, and a maximum invested (exposure)
 *   fraction. A buy that would breach a cap is skipped, never
 *   resized to fit the cap; sells are never constrained. Constraints
 *   are part of the definition and its digest.
 * - One explicit exit behaviour when the rules stop holding:
 *   `sell-all` (sell the whole settled holding) or `hold` (keep
 *   whatever is held and place no order). There is no stop-loss, no
 *   trailing stop and no time-based exit: those are execution rules
 *   the simulator does not model.
 *
 * Projection-only, by construction:
 *
 * - The compiled strategy's `evaluate` receives exactly what every
 *   `SimulationStrategy` receives — one `DecisionTimeView` plus the
 *   settled portfolio snapshot — and reads ONLY `view.bars`,
 *   `view.memberInstrumentIds` and the snapshot. It never sees the
 *   dataset, the calendar, a future bar or an unprojected
 *   observation, because the simulator never gives it one. A rule
 *   can therefore only ever be computed from bars that were
 *   complete, available and recorded within the run's knowledge
 *   state at the decision time (TIME-007/UNI-007).
 * - An instrument that is not a member at the decision time gets no
 *   order, even when its rules would otherwise hold. An instrument
 *   with too few visible bars to evaluate a rule gets no order
 *   either — neither a buy nor a sell — because the rule's truth
 *   value cannot be established without inventing data. A latest
 *   close that is not representable in whole paise produces no
 *   fixed-cash order rather than a rounded one.
 * - A buy is placed only when the settled holding is zero: the
 *   definition never accumulates a position decision after
 *   decision, so a rule that stays true does not silently pyramid.
 *   Percent-of-portfolio sizing and the constraints value the
 *   settled portfolio from visible bars only (cash plus each settled
 *   holding at its latest visible close, in whole paise). A settled
 *   holding with no visible bar, a non-paise close, or a
 *   non-positive portfolio value makes the value unknowable, and a
 *   buy that needs the value is skipped rather than sized from a
 *   guessed value.
 *   Execution stays next-bar-open (`simulation-v2-next-bar-open`):
 *   the compiled strategy only emits order intents; fills, costs,
 *   volume caps, lot/tick policies, corporate-action exclusion and
 *   settlement are the simulator's job, unchanged.
 *
 * Fail-closed validation (`validateStrategyDefinition()`): an unknown
 * field anywhere, a missing or non-`1d` interval, an empty rule set,
 * more than eight rules, a duplicate rule, a moving-average window
 * outside 2..252 bars, a window on a previous-close rule, a
 * non-positive sizing quantity or amount, a sizing fraction outside
 * (0, 1], a constraint fraction outside (0, 1], a non-positive
 * `maxPositions`, or an unknown exit mode all reject with a
 * `RangeError` before anything is compiled. There is no default
 * rule, no default sizing, no default exit and no default
 * constraint: every part of a definition is explicit. The window cap of 252 bars is one trading
 * year of NSE daily sessions as an explicit authoring bound, not a
 * market claim; a longer lookback is a new definition version, not a
 * silent extension.
 *
 * Identity and auditability: a compiled strategy's
 * `parametersDigest` is the SHA-256 of the canonical JSON of the
 * validated definition (object keys sorted, array order preserved),
 * so two definitions that differ in any field compile to different
 * digests and identical definitions compile to identical digests.
 * The `implementationDigest` is the SHA-256 of the compiler version
 * string: the implementation is the compiler, the parameters are the
 * definition. `strategyDescriptorForDefinition()` returns the
 * `BacktestStrategyDescriptor` a run configuration must carry for
 * the compiled strategy to match it; a descriptor that does not
 * match rejects the run in `runSimulation()`, exactly as for any
 * other strategy. `describeStrategyDefinition()` states the
 * definition in words, including its limitations, for run records
 * and review.
 *
 * What this module does NOT do: it does not invent a market rule, a
 * price, a forecast or a recommendation; it does not rank, select or
 * optimise definitions; it does not execute anything; and it does
 * not authorise a definition for use — a compiled definition is a
 * candidate input to a run, and the owner decides whether to run it.
 */

export const STRATEGY_DEFINITION_VERSION = 'strategy-definition-v1' as const;

const STRATEGY_DEFINITION_COMPILER_VERSION = 'strategy-definition-compiler-v1' as const;
const MAX_RULES = 8;
const MIN_MOVING_AVERAGE_WINDOW_BARS = 2;
const MAX_MOVING_AVERAGE_WINDOW_BARS = 252;

export type StrategyRuleKind =
    | 'close-above-moving-average'
    | 'close-below-moving-average'
    | 'close-above-previous-close'
    | 'close-below-previous-close';

export interface LegacyStrategyRule {
    readonly instrumentId: string;
    readonly kind: StrategyRuleKind;
    /**
     * Required for the moving-average kinds: the number of latest
     * visible closes averaged (2..252). Forbidden for the
     * previous-close kinds, which compare against exactly one
     * previous close.
     */
    readonly windowBars?: number;
}

/**
 * An indicator-condition rule: an `IndicatorCondition` bound to one
 * instrument. The condition's own fields (periods, thresholds) sit
 * beside `instrumentId` so a definition stays one flat, reviewable,
 * digest-addressed JSON document.
 */
export type IndicatorStrategyRule = { readonly instrumentId: string } & IndicatorCondition;

export type StrategyRule = LegacyStrategyRule | IndicatorStrategyRule;

export type StrategySizing =
    | { readonly mode: 'fixed-quantity'; readonly quantity: number }
    | { readonly mode: 'fixed-cash-minor-units'; readonly amountMinorUnits: number }
    | {
          /**
           * Fraction of the settled portfolio value (cash plus settled
           * holdings at latest visible closes) spent on one buy, as a
           * decimal fraction in (0, 1]. Converted to whole shares at
           * the latest visible close, rounded down; buys less than one
           * share, or a portfolio that cannot be valued from visible
           * bars, produce no order.
           */
          readonly mode: 'percent-of-portfolio-value';
          readonly fraction: number;
      };

/**
 * Optional risk and portfolio constraints. Every field is a cap:
 * a buy that would breach any cap is skipped, never resized to fit.
 * Sells are never constrained. All fractions are decimal fractions
 * in (0, 1]; `maxPositions` is a positive safe integer count of
 * simultaneous settled positions.
 */
export interface StrategyConstraints {
    /** Maximum value of one position as a fraction of portfolio value. */
    readonly maxPositionFractionOfPortfolio?: number;
    /** Maximum number of simultaneous settled positions. */
    readonly maxPositions?: number;
    /** Maximum invested value as a fraction of portfolio value. */
    readonly maxExposureFraction?: number;
}

export type StrategyExitOnRuleFalse = 'sell-all' | 'hold';

export interface StrategyDefinition {
    readonly id: string;
    readonly version: string;
    /** Human-readable name; optional, never used for identity. */
    readonly name?: string;
    /** The only supported interval: NSE daily bars. */
    readonly interval: '1d';
    /** At least one rule, at most eight. Rules for one instrument combine with AND. */
    readonly rules: readonly StrategyRule[];
    /** Explicit position sizing; no sizing is ever defaulted. */
    readonly sizing: StrategySizing;
    /** Optional risk and portfolio constraints; absent means unconstrained. */
    readonly constraints?: StrategyConstraints;
    /** Explicit exit behaviour when the rules stop holding. */
    readonly exitOnRuleFalse: StrategyExitOnRuleFalse;
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Canonical JSON: object keys sorted recursively, array order preserved. */
function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        // Validated definitions contain only JSON values (strings,
        // numbers, booleans, null, arrays, objects); `undefined` never
        // reaches here, because optional fields are omitted, not set.
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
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

function requireNonEmptyText(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
}

function validateRule(rule: unknown, index: number): StrategyRule {
    const label = `Strategy rule ${String(index + 1)}`;
    if (!isRecord(rule)) {
        throw new RangeError(`${label} must be an object.`);
    }
    requireNonEmptyText(rule['instrumentId'], `${label} instrumentId`);
    const kind: unknown = rule['kind'];
    if (isIndicatorConditionKind(kind)) {
        const { instrumentId: _instrumentId, ...condition } = rule;
        return {
            instrumentId: rule['instrumentId'],
            ...validateIndicatorCondition(condition, label),
        };
    }
    rejectUnknownKeys(rule, ['instrumentId', 'kind', 'windowBars'], label);
    if (
        kind !== 'close-above-moving-average' &&
        kind !== 'close-below-moving-average' &&
        kind !== 'close-above-previous-close' &&
        kind !== 'close-below-previous-close'
    ) {
        throw new RangeError(
            `${label} kind is unsupported; only close-above/below-moving-average, close-above/below-previous-close and ${INDICATOR_CONDITIONS_VERSION} indicator rules exist.`,
        );
    }
    const isMovingAverage =
        kind === 'close-above-moving-average' || kind === 'close-below-moving-average';
    if (isMovingAverage) {
        const windowBars: unknown = rule['windowBars'];
        if (
            !Number.isSafeInteger(windowBars) ||
            (windowBars as number) < MIN_MOVING_AVERAGE_WINDOW_BARS ||
            (windowBars as number) > MAX_MOVING_AVERAGE_WINDOW_BARS
        ) {
            throw new RangeError(
                `${label} windowBars must be an integer from ${String(MIN_MOVING_AVERAGE_WINDOW_BARS)} to ${String(MAX_MOVING_AVERAGE_WINDOW_BARS)} bars; ` +
                    'a moving-average rule without an explicit window is rejected.',
            );
        }
        return {
            instrumentId: rule['instrumentId'],
            kind: kind,
            windowBars: windowBars as number,
        };
    }
    if (rule['windowBars'] !== undefined) {
        throw new RangeError(
            `${label} windowBars is forbidden for a previous-close rule, which compares against exactly one previous close.`,
        );
    }
    return { instrumentId: rule['instrumentId'], kind: kind };
}

function validateSizing(sizing: unknown): StrategySizing {
    if (!isRecord(sizing)) {
        throw new RangeError('Strategy sizing must be an object.');
    }
    rejectUnknownKeys(
        sizing,
        ['mode', 'quantity', 'amountMinorUnits', 'fraction'],
        'Strategy sizing',
    );
    if (sizing['mode'] === 'fixed-quantity') {
        const quantity: unknown = sizing['quantity'];
        if (!Number.isSafeInteger(quantity) || (quantity as number) <= 0) {
            throw new RangeError(
                'Strategy fixed-quantity sizing quantity must be a positive safe integer number of shares.',
            );
        }
        return { mode: 'fixed-quantity', quantity: quantity as number };
    }
    if (sizing['mode'] === 'fixed-cash-minor-units') {
        const amountMinorUnits: unknown = sizing['amountMinorUnits'];
        if (!Number.isSafeInteger(amountMinorUnits) || (amountMinorUnits as number) <= 0) {
            throw new RangeError(
                'Strategy fixed-cash sizing amountMinorUnits must be a positive safe integer number of minor units (paise).',
            );
        }
        return { mode: 'fixed-cash-minor-units', amountMinorUnits: amountMinorUnits as number };
    }
    if (sizing['mode'] === 'percent-of-portfolio-value') {
        const fraction: unknown = sizing['fraction'];
        if (
            typeof fraction !== 'number' ||
            !Number.isFinite(fraction) ||
            fraction <= 0 ||
            fraction > 1
        ) {
            throw new RangeError(
                'Strategy percent-of-portfolio-value sizing fraction must be a finite number greater than 0 and at most 1.',
            );
        }
        return { mode: 'percent-of-portfolio-value', fraction };
    }
    throw new RangeError(
        "Strategy sizing mode must be 'fixed-quantity', 'fixed-cash-minor-units' or 'percent-of-portfolio-value'; no sizing is defaulted.",
    );
}

function validateConstraints(constraints: unknown): StrategyConstraints {
    if (!isRecord(constraints)) {
        throw new RangeError('Strategy constraints must be an object.');
    }
    rejectUnknownKeys(
        constraints,
        ['maxPositionFractionOfPortfolio', 'maxPositions', 'maxExposureFraction'],
        'Strategy constraints',
    );
    const result: {
        maxPositionFractionOfPortfolio?: number;
        maxPositions?: number;
        maxExposureFraction?: number;
    } = {};
    for (const field of ['maxPositionFractionOfPortfolio', 'maxExposureFraction'] as const) {
        const value: unknown = constraints[field];
        if (value !== undefined) {
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
                throw new RangeError(
                    `Strategy constraints ${field} must be a finite number greater than 0 and at most 1.`,
                );
            }
            result[field] = value;
        }
    }
    const maxPositions: unknown = constraints['maxPositions'];
    if (maxPositions !== undefined) {
        if (!Number.isSafeInteger(maxPositions) || (maxPositions as number) <= 0) {
            throw new RangeError(
                'Strategy constraints maxPositions must be a positive safe integer.',
            );
        }
        result.maxPositions = maxPositions as number;
    }
    if (Object.keys(result).length === 0) {
        throw new RangeError(
            'Strategy constraints, when supplied, must set at least one cap; an empty constraints object is rejected.',
        );
    }
    return result;
}

/**
 * Validate a strategy definition fail-closed and return its
 * normalised form (fields in fixed order, unknown fields already
 * rejected). Throws `RangeError` on any invalid or incomplete
 * definition; never repairs, completes or defaults anything.
 */
export function validateStrategyDefinition(definition: unknown): StrategyDefinition {
    if (!isRecord(definition)) {
        throw new RangeError('Strategy definition must be an object.');
    }
    rejectUnknownKeys(
        definition,
        ['id', 'version', 'name', 'interval', 'rules', 'sizing', 'constraints', 'exitOnRuleFalse'],
        'Strategy definition',
    );
    requireNonEmptyText(definition['id'], 'Strategy definition id');
    requireNonEmptyText(definition['version'], 'Strategy definition version');
    if (definition['name'] !== undefined) {
        requireNonEmptyText(definition['name'], 'Strategy definition name');
    }
    if (definition['interval'] !== '1d') {
        throw new RangeError(
            "Strategy definition interval must be '1d'; only NSE daily bars are in scope.",
        );
    }
    const rulesInput: unknown = definition['rules'];
    if (!Array.isArray(rulesInput) || rulesInput.length === 0) {
        throw new RangeError(
            'Strategy definition requires at least one rule; no rule is invented.',
        );
    }
    if (rulesInput.length > MAX_RULES) {
        throw new RangeError(
            `Strategy definition allows at most ${String(MAX_RULES)} rules; a larger rule set must be split into separate definitions.`,
        );
    }
    const rules = rulesInput.map((rule, index) => validateRule(rule, index));
    const seenRules = new Set<string>();
    for (const rule of rules) {
        const key = canonicalJson(rule);
        if (seenRules.has(key)) {
            throw new RangeError(
                `Strategy definition has a duplicate rule for instrument ${rule.instrumentId} (${rule.kind}); duplicate rules are rejected.`,
            );
        }
        seenRules.add(key);
    }
    const sizing = validateSizing(definition['sizing']);
    const constraints =
        definition['constraints'] === undefined
            ? undefined
            : validateConstraints(definition['constraints']);
    const exitOnRuleFalse: unknown = definition['exitOnRuleFalse'];
    if (exitOnRuleFalse !== 'sell-all' && exitOnRuleFalse !== 'hold') {
        throw new RangeError(
            "Strategy definition exitOnRuleFalse must be 'sell-all' or 'hold'; no exit behaviour is defaulted.",
        );
    }
    return {
        id: definition['id'],
        version: definition['version'],
        ...(definition['name'] !== undefined ? { name: definition['name'] } : {}),
        interval: '1d',
        rules,
        sizing,
        ...(constraints === undefined ? {} : { constraints }),
        exitOnRuleFalse: exitOnRuleFalse,
    };
}

function parametersDigestFor(definition: StrategyDefinition): string {
    return sha256Hex(canonicalJson(definition));
}

function implementationDigestFor(definition: StrategyDefinition): string {
    // A definition using only the original rule kinds compiles
    // through exactly the original code path, so its implementation
    // digest is unchanged and previously recorded descriptors still
    // match. A definition using indicator rules additionally binds
    // the indicator-conditions version it was evaluated with.
    const usesIndicatorRules = definition.rules.some((rule) => isIndicatorConditionKind(rule.kind));
    return sha256Hex(
        `${STRATEGY_DEFINITION_COMPILER_VERSION}:${STRATEGY_DEFINITION_VERSION}` +
            (usesIndicatorRules ? `:${INDICATOR_CONDITIONS_VERSION}` : ''),
    );
}

/**
 * The run-configuration strategy descriptor for a definition: the
 * descriptor a `BacktestRunConfiguration` must carry for a strategy
 * compiled from this definition to match it in `runSimulation()`.
 */
export function strategyDescriptorForDefinition(
    definition: StrategyDefinition,
): BacktestStrategyDescriptor {
    const validated = validateStrategyDefinition(definition);
    return {
        id: validated.id,
        version: validated.version,
        implementationDigest: implementationDigestFor(validated),
        parametersDigest: parametersDigestFor(validated),
        supportedIntervals: ['1d'],
    };
}

/** Human-readable statement of a definition, including its limitations, for run records and review. */
export function describeStrategyDefinition(definition: StrategyDefinition): string {
    const validated = validateStrategyDefinition(definition);
    const ruleText = validated.rules
        .map((rule) => {
            if (isIndicatorConditionKind(rule.kind)) {
                const { instrumentId: _instrumentId, ...condition } = rule;
                return `${rule.instrumentId}: ${describeIndicatorCondition(condition as IndicatorCondition)}`;
            }
            if (
                rule.kind === 'close-above-moving-average' ||
                rule.kind === 'close-below-moving-average'
            ) {
                const direction = rule.kind === 'close-above-moving-average' ? 'above' : 'below';
                return `${rule.instrumentId}: latest visible close ${direction} the ${String(rule.windowBars)}-bar moving average of visible closes`;
            }
            const direction = rule.kind === 'close-above-previous-close' ? 'above' : 'below';
            return `${rule.instrumentId}: latest visible close ${direction} the previous visible close`;
        })
        .join('; ');
    const sizingText =
        validated.sizing.mode === 'fixed-quantity'
            ? `fixed quantity of ${String(validated.sizing.quantity)} share(s) per buy`
            : validated.sizing.mode === 'fixed-cash-minor-units'
              ? `fixed cash of ${String(validated.sizing.amountMinorUnits)} minor units (paise) per buy, converted to whole shares at the latest visible close rounded down`
              : `fraction ${String(validated.sizing.fraction)} of the settled portfolio value per buy, converted to whole shares at the latest visible close rounded down`;
    const constraintsText =
        validated.constraints === undefined
            ? 'No risk or portfolio constraints.'
            : 'Constraints: ' +
              [
                  validated.constraints.maxPositionFractionOfPortfolio !== undefined
                      ? `no position above ${String(validated.constraints.maxPositionFractionOfPortfolio * 100)}% of portfolio value`
                      : null,
                  validated.constraints.maxPositions !== undefined
                      ? `at most ${String(validated.constraints.maxPositions)} simultaneous position(s)`
                      : null,
                  validated.constraints.maxExposureFraction !== undefined
                      ? `invested value at most ${String(validated.constraints.maxExposureFraction * 100)}% of portfolio value`
                      : null,
              ]
                  .filter((part): part is string => part !== null)
                  .join('; ') +
              '. A buy that would breach a cap is skipped, never resized; sells are never constrained.';
    const exitText =
        validated.exitOnRuleFalse === 'sell-all'
            ? 'sell the whole settled holding when the rules stop holding'
            : 'hold the settled holding and place no order when the rules stop holding';
    return (
        `Strategy definition ${validated.id} version ${validated.version} (${STRATEGY_DEFINITION_VERSION})` +
        `${validated.name !== undefined ? ` "${validated.name}"` : ''}: rules over projected views only (NSE daily, 1d) — ${ruleText}. ` +
        `Sizing: ${sizingText}. ${constraintsText} Exit: ${exitText}. ` +
        'Rules are computed only from bars visible in the TIME-007/UNI-007 decision-time projection at the decision time; ' +
        'a non-member instrument or an instrument with too few visible bars to evaluate a rule receives no order, and a buy is placed only when the settled holding is zero. ' +
        'Execution is next-bar-open in the simulator; this definition emits order intents only and never executes, forecasts or recommends anything. ' +
        'No rule, sizing or exit is a market fact or an NSE rule: every part of the definition is an explicit caller choice.'
    );
}

/**
 * Compile a validated strategy definition into an ordinary
 * `SimulationStrategy` for the existing simulator and walk-forward
 * evaluation. The compiled strategy reads only the projected view
 * and the settled portfolio snapshot its `evaluate` is given.
 */
export function compileStrategyDefinition(definition: StrategyDefinition): SimulationStrategy {
    const validated = validateStrategyDefinition(definition);
    const descriptor = strategyDescriptorForDefinition(validated);
    const rulesByInstrument = new Map<string, readonly StrategyRule[]>();
    for (const rule of validated.rules) {
        const group = rulesByInstrument.get(rule.instrumentId) ?? [];
        rulesByInstrument.set(rule.instrumentId, [...group, rule]);
    }
    const instrumentIds = [...rulesByInstrument.keys()].sort();
    const strategy: SimulationStrategy = {
        id: validated.id,
        version: validated.version,
        implementationDigest: descriptor.implementationDigest,
        parametersDigest: descriptor.parametersDigest,
        evaluate: (
            view: DecisionTimeView,
            portfolio: SimulationPortfolioSnapshot,
        ): readonly SimulationOrderIntent[] => {
            const intents: SimulationOrderIntent[] = [];
            const holdings = new Map(
                portfolio.holdings.map((holding) => [holding.instrumentId, holding.quantity]),
            );
            // Reserve buys as they are accepted. Pending sells do not release
            // capacity before settlement. The snapshot remains unchanged.
            const projectedHoldings = new Map(holdings);
            for (const buy of portfolio.pendingBuys ?? []) {
                projectedHoldings.set(
                    buy.instrumentId,
                    (projectedHoldings.get(buy.instrumentId) ?? 0) + buy.quantity,
                );
            }
            // Latest visible close per instrument, in whole paise.
            // A latest close that is not representable in whole paise
            // leaves the instrument unpriced: percent sizing and
            // constraint checks treat the portfolio value as unknown
            // rather than sizing from a rounded price.
            const latestCloseMinorUnits = new Map<string, number>();
            const latestEndAt = new Map<string, string>();
            for (const bar of view.bars) {
                const previousEnd = latestEndAt.get(bar.instrumentId);
                if (previousEnd !== undefined && bar.endAt <= previousEnd) {
                    continue;
                }
                latestEndAt.set(bar.instrumentId, bar.endAt);
                const minorUnits = bar.close * 100;
                if (Math.abs(minorUnits - Math.round(minorUnits)) > 1e-6) {
                    latestCloseMinorUnits.delete(bar.instrumentId);
                    continue;
                }
                latestCloseMinorUnits.set(bar.instrumentId, Math.round(minorUnits));
            }
            // Settled portfolio value in paise from visible bars only:
            // cash plus each settled holding at its latest visible
            // close. Null when any settled holding cannot be priced.
            const portfolioValueMinorUnits = (): number | null => {
                let value = portfolio.cashMinorUnits;
                for (const holding of portfolio.holdings) {
                    const closeMinorUnits = latestCloseMinorUnits.get(holding.instrumentId);
                    if (closeMinorUnits === undefined) {
                        return null;
                    }
                    value += holding.quantity * closeMinorUnits;
                }
                return value;
            };
            // Caps are enforced as written: a buy that would breach
            // any cap is skipped, never resized to fit. Sells are
            // never constrained.
            const buyWithinConstraints = (
                instrumentId: string,
                quantity: number,
                closeMinorUnits: number,
                portfolioValue: number,
            ): boolean => {
                const constraints = validated.constraints;
                if (constraints === undefined) {
                    return true;
                }
                const buyValueMinorUnits = quantity * closeMinorUnits;
                if (constraints.maxPositionFractionOfPortfolio !== undefined) {
                    const heldQuantity = projectedHoldings.get(instrumentId) ?? 0;
                    const heldValueMinorUnits = heldQuantity * closeMinorUnits;
                    if (
                        (heldValueMinorUnits + buyValueMinorUnits) / portfolioValue >
                        constraints.maxPositionFractionOfPortfolio
                    ) {
                        return false;
                    }
                }
                if (constraints.maxPositions !== undefined) {
                    const positionCount = [...projectedHoldings.values()].filter(
                        (quantityHeld) => quantityHeld > 0,
                    ).length;
                    if (
                        (projectedHoldings.get(instrumentId) ?? 0) === 0 &&
                        positionCount >= constraints.maxPositions
                    ) {
                        return false;
                    }
                }
                if (constraints.maxExposureFraction !== undefined) {
                    let investedMinorUnits = 0;
                    for (const [id, heldQuantity] of projectedHoldings) {
                        if (heldQuantity === 0) {
                            continue;
                        }
                        const price = latestCloseMinorUnits.get(id);
                        if (price === undefined) {
                            return false;
                        }
                        investedMinorUnits += heldQuantity * price;
                    }
                    if (
                        (investedMinorUnits + buyValueMinorUnits) / portfolioValue >
                        constraints.maxExposureFraction
                    ) {
                        return false;
                    }
                }
                return true;
            };
            for (const instrumentId of instrumentIds) {
                if (!view.memberInstrumentIds.includes(instrumentId)) {
                    continue;
                }
                const rules = rulesByInstrument.get(instrumentId) ?? [];
                const bars = view.bars
                    .filter((bar) => bar.instrumentId === instrumentId)
                    .sort((a, b) => {
                        if (a.endAt !== b.endAt) {
                            return a.endAt < b.endAt ? -1 : 1;
                        }
                        return a.startAt < b.startAt ? -1 : 1;
                    });
                const latest = bars[bars.length - 1];
                if (latest === undefined) {
                    continue;
                }
                // AND over tri-state rules: one definitively false
                // rule establishes the AND is false (an exit may
                // fire); otherwise one unestablishable rule (warm-up,
                // absent volume, too few bars) leaves the AND
                // unestablished and the instrument gets no order.
                let allRulesHold: boolean | undefined = true;
                for (const rule of rules) {
                    let holds: boolean | undefined;
                    if (isIndicatorConditionKind(rule.kind)) {
                        const { instrumentId: _instrumentId, ...condition } = rule;
                        const evaluated = evaluateIndicatorCondition(
                            condition as IndicatorCondition,
                            bars.map((bar) => ({
                                open: bar.open,
                                high: bar.high,
                                low: bar.low,
                                close: bar.close,
                                ...(bar.volume !== undefined ? { volume: bar.volume } : {}),
                            })),
                        );
                        holds = evaluated === null ? undefined : evaluated;
                    } else if (
                        rule.kind === 'close-above-moving-average' ||
                        rule.kind === 'close-below-moving-average'
                    ) {
                        const windowBars = rule.windowBars ?? 0;
                        if (bars.length < windowBars) {
                            holds = undefined;
                        } else {
                            const window = bars.slice(bars.length - windowBars);
                            const average =
                                window.reduce((sum, bar) => sum + bar.close, 0) / window.length;
                            holds =
                                rule.kind === 'close-above-moving-average'
                                    ? latest.close > average
                                    : latest.close < average;
                        }
                    } else {
                        if (bars.length < 2) {
                            holds = undefined;
                        } else {
                            const previous = bars[bars.length - 2];
                            if (previous === undefined) {
                                holds = undefined;
                            } else {
                                holds =
                                    rule.kind === 'close-above-previous-close'
                                        ? latest.close > previous.close
                                        : latest.close < previous.close;
                            }
                        }
                    }
                    if (holds === false) {
                        allRulesHold = false;
                        break;
                    }
                    if (holds === undefined) {
                        allRulesHold = undefined;
                    }
                }
                if (allRulesHold === undefined) {
                    continue;
                }
                const holdingQuantity = holdings.get(instrumentId) ?? 0;
                if (allRulesHold) {
                    if ((projectedHoldings.get(instrumentId) ?? 0) !== 0) {
                        continue;
                    }
                    const closeMinorUnits = latestCloseMinorUnits.get(instrumentId);
                    if (closeMinorUnits === undefined) {
                        continue;
                    }
                    let quantity: number;
                    if (validated.sizing.mode === 'fixed-quantity') {
                        quantity = validated.sizing.quantity;
                    } else if (validated.sizing.mode === 'fixed-cash-minor-units') {
                        quantity = Math.floor(validated.sizing.amountMinorUnits / closeMinorUnits);
                    } else {
                        const portfolioValue = portfolioValueMinorUnits();
                        if (portfolioValue === null || portfolioValue <= 0) {
                            continue;
                        }
                        quantity = Math.floor(
                            (validated.sizing.fraction * portfolioValue) / closeMinorUnits,
                        );
                    }
                    if (quantity < 1) {
                        continue;
                    }
                    if (validated.constraints !== undefined) {
                        const portfolioValue = portfolioValueMinorUnits();
                        if (portfolioValue === null || portfolioValue <= 0) {
                            continue;
                        }
                        if (
                            !buyWithinConstraints(
                                instrumentId,
                                quantity,
                                closeMinorUnits,
                                portfolioValue,
                            )
                        ) {
                            continue;
                        }
                    }
                    intents.push({ instrumentId, side: 'buy', quantity });
                    projectedHoldings.set(instrumentId, quantity);
                } else if (validated.exitOnRuleFalse === 'sell-all' && holdingQuantity > 0) {
                    intents.push({ instrumentId, side: 'sell', quantity: holdingQuantity });
                }
            }
            return intents;
        },
    };
    return strategy;
}
