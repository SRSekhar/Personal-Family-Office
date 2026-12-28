import {
    adx,
    bollingerBands,
    ema,
    macd,
    relativeVolume,
    roc,
    rsi,
    type IndicatorBar,
    type IndicatorSeries,
} from './indicators.js';

/**
 * Indicator-driven conditions (Mission R, Day 3 slice A) — the wiring
 * between the pure indicator library (`indicators.ts`, Day 1-2) and
 * strategy evaluation (`strategy-definition.ts`).
 *
 * A condition is a named, explicit, digest-addressable comparison
 * over the LAST bar of a bar series: e.g. "RSI(14) below 30" or
 * "EMA(12) above EMA(26)". Every parameter is caller-supplied; no
 * period, threshold or deviation count is ever defaulted, and no
 * condition is a recommendation, a forecast or a market rule.
 *
 * No look-ahead, by construction: `evaluateIndicatorCondition()`
 * receives only the bars the caller passes and reads only the final
 * aligned indicator value, which the indicator library computes from
 * bars at or before that final bar. In a compiled strategy those
 * bars are exactly the decision-time projection's visible bars for
 * the instrument (complete, available and recorded within the run's
 * knowledge state), so a signal at bar t uses data at or before t
 * only; execution remains the simulator's next-bar-open fill. This
 * module never sees a dataset, a calendar or a future bar.
 *
 * Tri-state, fail-closed: evaluation returns `true`, `false`, or
 * `null` ("cannot be established"). `null` is returned — never a
 * guessed boolean — when the series is still in indicator warm-up
 * (the aligned value is `null`), when the series is empty, and, for
 * the volume-based condition, when ANY supplied bar has absent
 * volume: absent volume is never treated as zero volume, so a
 * dataset without volume cannot produce a volume signal. Callers
 * must treat `null` as "no order either way" (the compiled strategy
 * does exactly that). Malformed bars (non-positive prices,
 * `high < low`, negative or non-finite volume) are a data defect,
 * not a signal state: the indicator library's `RangeError`
 * propagates rather than being converted into a trade or a hold.
 *
 * Authoring bounds: every period is an integer from 2 to 252 bars —
 * the same explicit authoring bound the strategy-definition
 * moving-average window already uses (one trading year of daily
 * sessions as a bound, not a market claim). A longer lookback is a
 * new condition version, not a silent extension. RSI/ADX thresholds
 * lie in [0, 100] because those indicators do; a relative-volume
 * threshold is a positive multiple; an ROC threshold is a finite
 * percent and may be negative. Comparisons are strict: equality
 * with a threshold, an EMA or a band is `false`, never `true`.
 *
 * Deliberately not conditions yet: VWAP/OBV (their cumulative
 * semantics need an explicit session/window boundary a condition
 * does not carry), ATR/realised-volatility/volume-SMA/momentum
 * (thresholds in price or volume units are instrument-specific and
 * need a sizing/risk design first). Adding one is a new kind with
 * its own validation and warm-up, never a reinterpretation of an
 * existing kind.
 */

export const INDICATOR_CONDITIONS_VERSION = 'indicator-conditions-v1' as const;

const MIN_PERIOD_BARS = 2;
const MAX_PERIOD_BARS = 252;

export type IndicatorCondition =
    | { readonly kind: 'close-above-ema' | 'close-below-ema'; readonly period: number }
    | {
          readonly kind: 'ema-above-ema' | 'ema-below-ema';
          readonly fastPeriod: number;
          readonly slowPeriod: number;
      }
    | {
          readonly kind: 'rsi-below-threshold' | 'rsi-above-threshold';
          readonly period: number;
          readonly threshold: number;
      }
    | {
          readonly kind: 'macd-above-signal' | 'macd-below-signal';
          readonly fastPeriod: number;
          readonly slowPeriod: number;
          readonly signalPeriod: number;
      }
    | {
          readonly kind: 'close-above-bollinger-upper' | 'close-below-bollinger-lower';
          readonly period: number;
          readonly standardDeviations: number;
      }
    | {
          readonly kind: 'roc-above-threshold' | 'roc-below-threshold';
          readonly period: number;
          readonly threshold: number;
      }
    | {
          readonly kind: 'adx-above-threshold' | 'adx-below-threshold';
          readonly period: number;
          readonly threshold: number;
      }
    | {
          readonly kind: 'relative-volume-above-threshold';
          readonly period: number;
          readonly threshold: number;
      };

export type IndicatorConditionKind = IndicatorCondition['kind'];

const CONDITION_FIELDS: Readonly<Record<IndicatorConditionKind, readonly string[]>> = {
    'close-above-ema': ['kind', 'period'],
    'close-below-ema': ['kind', 'period'],
    'ema-above-ema': ['kind', 'fastPeriod', 'slowPeriod'],
    'ema-below-ema': ['kind', 'fastPeriod', 'slowPeriod'],
    'rsi-below-threshold': ['kind', 'period', 'threshold'],
    'rsi-above-threshold': ['kind', 'period', 'threshold'],
    'macd-above-signal': ['kind', 'fastPeriod', 'slowPeriod', 'signalPeriod'],
    'macd-below-signal': ['kind', 'fastPeriod', 'slowPeriod', 'signalPeriod'],
    'close-above-bollinger-upper': ['kind', 'period', 'standardDeviations'],
    'close-below-bollinger-lower': ['kind', 'period', 'standardDeviations'],
    'roc-above-threshold': ['kind', 'period', 'threshold'],
    'roc-below-threshold': ['kind', 'period', 'threshold'],
    'adx-above-threshold': ['kind', 'period', 'threshold'],
    'adx-below-threshold': ['kind', 'period', 'threshold'],
    'relative-volume-above-threshold': ['kind', 'period', 'threshold'],
};

export function isIndicatorConditionKind(kind: unknown): kind is IndicatorConditionKind {
    return typeof kind === 'string' && Object.hasOwn(CONDITION_FIELDS, kind);
}

/** Whether the condition needs volume on every bar; absent volume makes it unavailable. */
export function indicatorConditionRequiresVolume(condition: IndicatorCondition): boolean {
    return condition.kind === 'relative-volume-above-threshold';
}

/**
 * Minimum number of bars before the condition can first be
 * established (the indicator warm-up length). Fewer bars than this
 * always evaluate to `null`; this many bars can still be `null`
 * where the indicator itself is unavailable (e.g. a zero
 * relative-volume baseline).
 */
export function indicatorConditionWarmUpBars(condition: IndicatorCondition): number {
    switch (condition.kind) {
        case 'close-above-ema':
        case 'close-below-ema':
        case 'close-above-bollinger-upper':
        case 'close-below-bollinger-lower':
            return condition.period;
        case 'ema-above-ema':
        case 'ema-below-ema':
            return condition.slowPeriod;
        case 'rsi-below-threshold':
        case 'rsi-above-threshold':
        case 'roc-above-threshold':
        case 'roc-below-threshold':
        case 'relative-volume-above-threshold':
            return condition.period + 1;
        case 'macd-above-signal':
        case 'macd-below-signal':
            return condition.slowPeriod + condition.signalPeriod - 1;
        case 'adx-above-threshold':
        case 'adx-below-threshold':
            // First ADX value sits at index 2 * period - 1.
            return 2 * condition.period;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requirePeriod(value: unknown, label: string): number {
    if (
        !Number.isSafeInteger(value) ||
        (value as number) < MIN_PERIOD_BARS ||
        (value as number) > MAX_PERIOD_BARS
    ) {
        throw new RangeError(
            `${label} must be an integer from ${String(MIN_PERIOD_BARS)} to ${String(MAX_PERIOD_BARS)} bars; no period is defaulted.`,
        );
    }
    return value as number;
}

function requireThreshold(
    value: unknown,
    label: string,
    minimum: number,
    maximum: number,
    exclusiveMinimum: boolean,
): number {
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value > maximum ||
        (exclusiveMinimum ? value <= minimum : value < minimum)
    ) {
        throw new RangeError(
            `${label} must be a finite number ${exclusiveMinimum ? 'greater than' : 'from'} ${String(minimum)}` +
                `${Number.isFinite(maximum) ? ` to ${String(maximum)}` : ''}; no threshold is defaulted.`,
        );
    }
    return value;
}

/**
 * Validate an indicator condition fail-closed and return its
 * normalised form (fields in fixed order, so digests over
 * definitions containing conditions are stable). Unknown fields, a
 * missing or out-of-bound parameter, `fastPeriod >= slowPeriod`, or
 * an out-of-range threshold all reject with `RangeError`; nothing
 * is repaired, completed or defaulted.
 */
export function validateIndicatorCondition(
    condition: unknown,
    label = 'Indicator condition',
): IndicatorCondition {
    if (!isRecord(condition)) {
        throw new RangeError(`${label} must be an object.`);
    }
    const kind: unknown = condition['kind'];
    if (!isIndicatorConditionKind(kind)) {
        throw new RangeError(
            `${label} kind is unsupported; only the ${INDICATOR_CONDITIONS_VERSION} indicator condition kinds exist.`,
        );
    }
    const allowed = CONDITION_FIELDS[kind];
    for (const key of Object.keys(condition)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    switch (kind) {
        case 'close-above-ema':
        case 'close-below-ema':
            return { kind, period: requirePeriod(condition['period'], `${label} period`) };
        case 'ema-above-ema':
        case 'ema-below-ema': {
            const fastPeriod = requirePeriod(condition['fastPeriod'], `${label} fastPeriod`);
            const slowPeriod = requirePeriod(condition['slowPeriod'], `${label} slowPeriod`);
            if (fastPeriod >= slowPeriod) {
                throw new RangeError(`${label} fastPeriod must be smaller than slowPeriod.`);
            }
            return { kind, fastPeriod, slowPeriod };
        }
        case 'rsi-below-threshold':
        case 'rsi-above-threshold':
        case 'adx-above-threshold':
        case 'adx-below-threshold':
            return {
                kind,
                period: requirePeriod(condition['period'], `${label} period`),
                threshold: requireThreshold(
                    condition['threshold'],
                    `${label} threshold`,
                    0,
                    100,
                    false,
                ),
            };
        case 'macd-above-signal':
        case 'macd-below-signal': {
            const fastPeriod = requirePeriod(condition['fastPeriod'], `${label} fastPeriod`);
            const slowPeriod = requirePeriod(condition['slowPeriod'], `${label} slowPeriod`);
            const signalPeriod = requirePeriod(condition['signalPeriod'], `${label} signalPeriod`);
            if (fastPeriod >= slowPeriod) {
                throw new RangeError(`${label} fastPeriod must be smaller than slowPeriod.`);
            }
            return { kind, fastPeriod, slowPeriod, signalPeriod };
        }
        case 'close-above-bollinger-upper':
        case 'close-below-bollinger-lower': {
            const standardDeviations: unknown = condition['standardDeviations'];
            if (
                typeof standardDeviations !== 'number' ||
                !Number.isFinite(standardDeviations) ||
                standardDeviations <= 0
            ) {
                throw new RangeError(
                    `${label} standardDeviations must be a finite number greater than 0; it is never defaulted.`,
                );
            }
            return {
                kind,
                period: requirePeriod(condition['period'], `${label} period`),
                standardDeviations,
            };
        }
        case 'roc-above-threshold':
        case 'roc-below-threshold': {
            const threshold: unknown = condition['threshold'];
            if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
                throw new RangeError(
                    `${label} threshold must be a finite number of percent; no threshold is defaulted.`,
                );
            }
            return {
                kind,
                period: requirePeriod(condition['period'], `${label} period`),
                threshold,
            };
        }
        case 'relative-volume-above-threshold':
            return {
                kind,
                period: requirePeriod(condition['period'], `${label} period`),
                threshold: requireThreshold(
                    condition['threshold'],
                    `${label} threshold`,
                    0,
                    Number.POSITIVE_INFINITY,
                    true,
                ),
            };
    }
}

/** Human-readable statement of a condition, for run records and review. */
export function describeIndicatorCondition(condition: IndicatorCondition): string {
    const validated = validateIndicatorCondition(condition);
    switch (validated.kind) {
        case 'close-above-ema':
        case 'close-below-ema':
            return `latest visible close ${validated.kind === 'close-above-ema' ? 'above' : 'below'} the ${String(validated.period)}-bar EMA of visible closes`;
        case 'ema-above-ema':
        case 'ema-below-ema':
            return `${String(validated.fastPeriod)}-bar EMA ${validated.kind === 'ema-above-ema' ? 'above' : 'below'} the ${String(validated.slowPeriod)}-bar EMA of visible closes`;
        case 'rsi-below-threshold':
        case 'rsi-above-threshold':
            return `RSI(${String(validated.period)}) ${validated.kind === 'rsi-below-threshold' ? 'below' : 'above'} ${String(validated.threshold)}`;
        case 'macd-above-signal':
        case 'macd-below-signal':
            return `MACD(${String(validated.fastPeriod)}, ${String(validated.slowPeriod)}, ${String(validated.signalPeriod)}) line ${validated.kind === 'macd-above-signal' ? 'above' : 'below'} its signal line`;
        case 'close-above-bollinger-upper':
        case 'close-below-bollinger-lower':
            return `latest visible close ${validated.kind === 'close-above-bollinger-upper' ? 'above the upper' : 'below the lower'} Bollinger Band (${String(validated.period)} bars, ${String(validated.standardDeviations)} standard deviations)`;
        case 'roc-above-threshold':
        case 'roc-below-threshold':
            return `ROC(${String(validated.period)}) ${validated.kind === 'roc-above-threshold' ? 'above' : 'below'} ${String(validated.threshold)} percent`;
        case 'adx-above-threshold':
        case 'adx-below-threshold':
            return `ADX(${String(validated.period)}) ${validated.kind === 'adx-above-threshold' ? 'above' : 'below'} ${String(validated.threshold)}`;
        case 'relative-volume-above-threshold':
            return `relative volume (${String(validated.period)}-bar baseline excluding the latest bar) above ${String(validated.threshold)} times the baseline`;
    }
}

function lastValue(series: IndicatorSeries): number | null {
    return series.length === 0 ? null : (series[series.length - 1] ?? null);
}

function compareAbove(value: number | null, reference: number | null): boolean | null {
    return value === null || reference === null ? null : value > reference;
}

function compareBelow(value: number | null, reference: number | null): boolean | null {
    return value === null || reference === null ? null : value < reference;
}

/**
 * Evaluate a condition at the last supplied bar. Returns `null`
 * when the condition cannot be established from the supplied bars
 * (warm-up, empty series, or absent volume for a volume condition);
 * see the module header for the full contract. The condition is
 * re-validated on every call so a standalone caller cannot evaluate
 * an unvalidated condition; compiled strategies pass already
 * validated conditions.
 */
export function evaluateIndicatorCondition(
    condition: IndicatorCondition,
    bars: readonly IndicatorBar[],
): boolean | null {
    const validated = validateIndicatorCondition(condition);
    if (!Array.isArray(bars)) {
        throw new RangeError('Indicator condition bars must be an array of bars.');
    }
    const input: readonly IndicatorBar[] = bars;
    if (input.length === 0) {
        return null;
    }
    if (
        indicatorConditionRequiresVolume(validated) &&
        input.some((bar) => bar.volume === undefined)
    ) {
        return null;
    }
    const closes = input.map((bar) => bar.close);
    const latestClose = closes[closes.length - 1] as number;
    switch (validated.kind) {
        case 'close-above-ema':
            return compareAbove(latestClose, lastValue(ema(closes, { period: validated.period })));
        case 'close-below-ema':
            return compareBelow(latestClose, lastValue(ema(closes, { period: validated.period })));
        case 'ema-above-ema':
            return compareAbove(
                lastValue(ema(closes, { period: validated.fastPeriod })),
                lastValue(ema(closes, { period: validated.slowPeriod })),
            );
        case 'ema-below-ema':
            return compareBelow(
                lastValue(ema(closes, { period: validated.fastPeriod })),
                lastValue(ema(closes, { period: validated.slowPeriod })),
            );
        case 'rsi-below-threshold':
            return compareBelow(
                lastValue(rsi(closes, { period: validated.period })),
                validated.threshold,
            );
        case 'rsi-above-threshold':
            return compareAbove(
                lastValue(rsi(closes, { period: validated.period })),
                validated.threshold,
            );
        case 'macd-above-signal':
        case 'macd-below-signal': {
            const result = macd(closes, {
                fastPeriod: validated.fastPeriod,
                slowPeriod: validated.slowPeriod,
                signalPeriod: validated.signalPeriod,
            });
            return validated.kind === 'macd-above-signal'
                ? compareAbove(lastValue(result.macd), lastValue(result.signal))
                : compareBelow(lastValue(result.macd), lastValue(result.signal));
        }
        case 'close-above-bollinger-upper':
        case 'close-below-bollinger-lower': {
            const result = bollingerBands(closes, {
                period: validated.period,
                standardDeviations: validated.standardDeviations,
            });
            return validated.kind === 'close-above-bollinger-upper'
                ? compareAbove(latestClose, lastValue(result.upper))
                : compareBelow(latestClose, lastValue(result.lower));
        }
        case 'roc-above-threshold':
            return compareAbove(
                lastValue(roc(closes, { period: validated.period })),
                validated.threshold,
            );
        case 'roc-below-threshold':
            return compareBelow(
                lastValue(roc(closes, { period: validated.period })),
                validated.threshold,
            );
        case 'adx-above-threshold':
            return compareAbove(
                lastValue(adx(input, { period: validated.period }).adx),
                validated.threshold,
            );
        case 'adx-below-threshold':
            return compareBelow(
                lastValue(adx(input, { period: validated.period }).adx),
                validated.threshold,
            );
        case 'relative-volume-above-threshold':
            return compareAbove(
                lastValue(relativeVolume(input, { period: validated.period })),
                validated.threshold,
            );
    }
}
