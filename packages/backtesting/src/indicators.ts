/**
 * Pure technical indicators (Mission R, Day 1-2).
 *
 * Every function is a pure function of the bars/values and the
 * explicit parameters the caller supplies: no parameter has a
 * default, no market rule is assumed, and nothing here fetches,
 * forecasts, recommends or executes anything. Indicators are
 * arithmetic over caller-supplied observations only; whether the
 * underlying dataset may be used at all is the dataset-eligibility
 * contract's decision, made before any bar reaches this module.
 *
 * Conventions, pinned (changing any of these is a new indicator
 * version, never a silent edit):
 *
 * - Output is aligned 1:1 with the input. Warm-up positions where
 *   the indicator cannot be established from the supplied data are
 *   `null` ("unavailable"), never zero, never back-filled and never
 *   computed from a shorter window than the caller asked for.
 * - SMA: mean of the last `period` values; first value at index
 *   `period - 1`.
 * - EMA: smoothing factor `2 / (period + 1)`, seeded at index
 *   `period - 1` with the SMA of the first `period` values.
 * - RSI: Wilder. First value at index `period`, from the simple
 *   mean gain/loss of the first `period` close-to-close changes;
 *   thereafter Wilder smoothing `(prev * (period - 1) + current) /
 *   period`. A window with gains and no losses is 100; a perfectly
 *   flat window (no gains, no losses) is 50.
 * - MACD: EMA(fast) - EMA(slow), available from index
 *   `slowPeriod - 1`; the signal line is an EMA of the MACD line
 *   seeded with the SMA of its first `signalPeriod` values, so the
 *   first signal/histogram value is at index
 *   `slowPeriod + signalPeriod - 2`.
 * - Bollinger Bands: SMA middle band plus/minus
 *   `standardDeviations` times the POPULATION standard deviation
 *   (divide by `period`, not `period - 1`) of the same window.
 * - ATR: Wilder. True range from index 1; first ATR at index
 *   `period` is the simple mean of the first `period` true ranges,
 *   thereafter Wilder smoothing.
 * - ADX: Wilder. Smoothed true range / +DM / -DM start as the sum
 *   of the first `period` values (indices 1..period), then Wilder
 *   smoothing `prev - prev / period + current`. +DI/-DI/DX are
 *   available from index `period`; ADX is the mean of the first
 *   `period` DX values at index `2 * period - 1`, thereafter Wilder
 *   smoothing. When +DI + -DI is zero, DX is 0.
 * - VWAP: cumulative over exactly the bars supplied (the caller
 *   owns session/window boundaries), typical price
 *   `(high + low + close) / 3`, volume-weighted. Available from
 *   index 0.
 * - Momentum: `close[t] - close[t - period]`. ROC:
 *   `100 * (close[t] / close[t - period] - 1)` (percent).
 * - Realised volatility: POPULATION standard deviation of the last
 *   `period` log returns, annualised by `sqrt(periodsPerYear)`,
 *   returned as a fraction (0.2 means 20%). First value at index
 *   `period` (it needs `period + 1` closes). `periodsPerYear` is
 *   explicit: this module assumes no trading calendar.
 * - Volume SMA: SMA of volume. Relative volume:
 *   `volume[t] / mean(volume[t - period .. t - 1])` — the baseline
 *   EXCLUDES the current bar, so the bar being judged never
 *   contaminates its own baseline; first value at index `period`.
 *   A zero baseline mean makes relative volume unavailable (`null`)
 *   rather than infinite.
 * - OBV: starts at 0 at index 0 (the first bar has no direction),
 *   then adds volume on an up close, subtracts on a down close and
 *   is unchanged on an equal close.
 *
 * Fail-closed validation: unknown parameter fields, a missing or
 * non-integer period, non-finite values, non-positive prices where
 * prices are required, `high < low`, negative volume, and — for
 * every volume-based indicator (VWAP, volume SMA, relative volume,
 * OBV) — a bar whose volume is ABSENT all throw `RangeError`.
 * Absent volume is never treated as zero volume: a dataset without
 * volume cannot produce a volume indicator.
 */

export interface IndicatorBar {
    readonly open: number;
    readonly high: number;
    readonly low: number;
    readonly close: number;
    /** Absent means the dataset carries no volume; volume indicators refuse. */
    readonly volume?: number;
}

export type IndicatorSeries = ReadonlyArray<number | null>;

export interface PeriodParams {
    readonly period: number;
}

export interface MacdParams {
    readonly fastPeriod: number;
    readonly slowPeriod: number;
    readonly signalPeriod: number;
}

export interface BollingerParams {
    readonly period: number;
    readonly standardDeviations: number;
}

export interface RealisedVolatilityParams {
    readonly period: number;
    readonly periodsPerYear: number;
}

export interface MacdResult {
    readonly macd: IndicatorSeries;
    readonly signal: IndicatorSeries;
    readonly histogram: IndicatorSeries;
}

export interface BollingerResult {
    readonly middle: IndicatorSeries;
    readonly upper: IndicatorSeries;
    readonly lower: IndicatorSeries;
}

export interface AdxResult {
    readonly adx: IndicatorSeries;
    readonly plusDi: IndicatorSeries;
    readonly minusDi: IndicatorSeries;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireParams(
    params: unknown,
    allowed: readonly string[],
    label: string,
): Record<string, unknown> {
    if (!isRecord(params)) {
        throw new RangeError(`${label} parameters must be an object; no parameter is defaulted.`);
    }
    for (const key of Object.keys(params)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} parameters have unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    for (const key of allowed) {
        if (params[key] === undefined) {
            throw new RangeError(
                `${label} parameter '${key}' is required; no parameter is defaulted.`,
            );
        }
    }
    return params;
}

function requirePeriod(value: unknown, label: string, minimum: number): number {
    if (!Number.isSafeInteger(value) || (value as number) < minimum) {
        throw new RangeError(
            `${label} must be an integer of at least ${String(minimum)}; no period is defaulted.`,
        );
    }
    return value as number;
}

function requirePositiveFinite(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new RangeError(`${label} must be a finite number greater than 0.`);
    }
    return value;
}

function validateValues(values: readonly number[], label: string): readonly number[] {
    if (!Array.isArray(values)) {
        throw new RangeError(`${label} input must be an array of numbers.`);
    }
    values.forEach((value, index) => {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new RangeError(
                `${label} value at index ${String(index)} must be a finite number.`,
            );
        }
    });
    return values as readonly number[];
}

function validateCloses(closes: readonly number[], label: string): readonly number[] {
    validateValues(closes, label);
    closes.forEach((close, index) => {
        if (close <= 0) {
            throw new RangeError(
                `${label} close at index ${String(index)} must be greater than 0.`,
            );
        }
    });
    return closes;
}

function validateBars(
    bars: readonly IndicatorBar[],
    label: string,
    requireVolume: boolean,
): readonly IndicatorBar[] {
    if (!Array.isArray(bars)) {
        throw new RangeError(`${label} input must be an array of bars.`);
    }
    const input = bars as readonly IndicatorBar[];
    input.forEach((bar, index) => {
        if (!isRecord(bar)) {
            throw new RangeError(`${label} bar at index ${String(index)} must be an object.`);
        }
        for (const field of ['open', 'high', 'low', 'close'] as const) {
            const value: unknown = bar[field];
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
                throw new RangeError(
                    `${label} bar ${field} at index ${String(index)} must be a finite number greater than 0.`,
                );
            }
        }
        if (bar.high < bar.low) {
            throw new RangeError(
                `${label} bar at index ${String(index)} has high below low; the bar is rejected, not repaired.`,
            );
        }
        if (bar.volume === undefined) {
            if (requireVolume) {
                throw new RangeError(
                    `${label} bar at index ${String(index)} has no volume; absent volume is never treated as zero, so this indicator is unavailable for the dataset.`,
                );
            }
        } else if (
            typeof bar.volume !== 'number' ||
            !Number.isFinite(bar.volume) ||
            bar.volume < 0
        ) {
            throw new RangeError(
                `${label} bar volume at index ${String(index)} must be a finite number of at least 0.`,
            );
        }
    });
    return input;
}

function nullSeries(length: number): Array<number | null> {
    return Array.from({ length }, () => null);
}

function mean(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function populationStandardDeviation(values: readonly number[]): number {
    const avg = mean(values);
    const variance = mean(values.map((value) => (value - avg) ** 2));
    return Math.sqrt(variance);
}

export function sma(values: readonly number[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'SMA')['period'],
        'SMA period',
        1,
    );
    const input = validateValues(values, 'SMA');
    const out = nullSeries(input.length);
    let windowSum = 0;
    for (let index = 0; index < input.length; index += 1) {
        windowSum += input[index] as number;
        if (index >= period) {
            windowSum -= input[index - period] as number;
        }
        if (index >= period - 1) {
            out[index] = windowSum / period;
        }
    }
    return out;
}

export function ema(values: readonly number[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'EMA')['period'],
        'EMA period',
        1,
    );
    const input = validateValues(values, 'EMA');
    const out = nullSeries(input.length);
    if (input.length < period) {
        return out;
    }
    const factor = 2 / (period + 1);
    let previous = mean(input.slice(0, period));
    out[period - 1] = previous;
    for (let index = period; index < input.length; index += 1) {
        previous = (input[index] as number) * factor + previous * (1 - factor);
        out[index] = previous;
    }
    return out;
}

export function rsi(closes: readonly number[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'RSI')['period'],
        'RSI period',
        1,
    );
    const input = validateCloses(closes, 'RSI');
    const out = nullSeries(input.length);
    if (input.length <= period) {
        return out;
    }
    let averageGain = 0;
    let averageLoss = 0;
    for (let index = 1; index <= period; index += 1) {
        const change = (input[index] as number) - (input[index - 1] as number);
        averageGain += Math.max(change, 0);
        averageLoss += Math.max(-change, 0);
    }
    averageGain /= period;
    averageLoss /= period;
    const value = (): number => {
        if (averageLoss === 0) {
            return averageGain === 0 ? 50 : 100;
        }
        return 100 - 100 / (1 + averageGain / averageLoss);
    };
    out[period] = value();
    for (let index = period + 1; index < input.length; index += 1) {
        const change = (input[index] as number) - (input[index - 1] as number);
        averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
        averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
        out[index] = value();
    }
    return out;
}

export function macd(closes: readonly number[], params: MacdParams): MacdResult {
    const checked = requireParams(params, ['fastPeriod', 'slowPeriod', 'signalPeriod'], 'MACD');
    const fastPeriod = requirePeriod(checked['fastPeriod'], 'MACD fastPeriod', 1);
    const slowPeriod = requirePeriod(checked['slowPeriod'], 'MACD slowPeriod', 1);
    const signalPeriod = requirePeriod(checked['signalPeriod'], 'MACD signalPeriod', 1);
    if (fastPeriod >= slowPeriod) {
        throw new RangeError('MACD fastPeriod must be smaller than slowPeriod.');
    }
    const input = validateCloses(closes, 'MACD');
    const fast = ema(input, { period: fastPeriod });
    const slow = ema(input, { period: slowPeriod });
    const macdLine = nullSeries(input.length);
    for (let index = 0; index < input.length; index += 1) {
        if (fast[index] !== null && slow[index] !== null) {
            macdLine[index] = (fast[index] as number) - (slow[index] as number);
        }
    }
    const signalLine = nullSeries(input.length);
    const histogram = nullSeries(input.length);
    const macdValues = macdLine.filter((value): value is number => value !== null);
    const signalValues = ema(macdValues, { period: signalPeriod });
    const offset = slowPeriod - 1;
    signalValues.forEach((value, index) => {
        if (value !== null) {
            signalLine[offset + index] = value;
            histogram[offset + index] = (macdLine[offset + index] as number) - value;
        }
    });
    return { macd: macdLine, signal: signalLine, histogram };
}

export function bollingerBands(
    closes: readonly number[],
    params: BollingerParams,
): BollingerResult {
    const checked = requireParams(params, ['period', 'standardDeviations'], 'Bollinger Bands');
    const period = requirePeriod(checked['period'], 'Bollinger Bands period', 1);
    const standardDeviations = requirePositiveFinite(
        checked['standardDeviations'],
        'Bollinger Bands standardDeviations',
    );
    const input = validateCloses(closes, 'Bollinger Bands');
    const middle = nullSeries(input.length);
    const upper = nullSeries(input.length);
    const lower = nullSeries(input.length);
    for (let index = period - 1; index < input.length; index += 1) {
        const window = input.slice(index - period + 1, index + 1);
        const avg = mean(window);
        const deviation = populationStandardDeviation(window) * standardDeviations;
        middle[index] = avg;
        upper[index] = avg + deviation;
        lower[index] = avg - deviation;
    }
    return { middle, upper, lower };
}

function trueRange(bars: readonly IndicatorBar[], index: number): number {
    const bar = bars[index] as IndicatorBar;
    const previousClose = (bars[index - 1] as IndicatorBar).close;
    return Math.max(
        bar.high - bar.low,
        Math.abs(bar.high - previousClose),
        Math.abs(bar.low - previousClose),
    );
}

export function atr(bars: readonly IndicatorBar[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'ATR')['period'],
        'ATR period',
        1,
    );
    const input = validateBars(bars, 'ATR', false);
    const out = nullSeries(input.length);
    if (input.length <= period) {
        return out;
    }
    let previous = 0;
    for (let index = 1; index <= period; index += 1) {
        previous += trueRange(input, index);
    }
    previous /= period;
    out[period] = previous;
    for (let index = period + 1; index < input.length; index += 1) {
        previous = (previous * (period - 1) + trueRange(input, index)) / period;
        out[index] = previous;
    }
    return out;
}

export function adx(bars: readonly IndicatorBar[], params: PeriodParams): AdxResult {
    const period = requirePeriod(
        requireParams(params, ['period'], 'ADX')['period'],
        'ADX period',
        1,
    );
    const input = validateBars(bars, 'ADX', false);
    const adxLine = nullSeries(input.length);
    const plusDi = nullSeries(input.length);
    const minusDi = nullSeries(input.length);
    if (input.length <= period) {
        return { adx: adxLine, plusDi, minusDi };
    }
    let smoothedTrueRange = 0;
    let smoothedPlusDm = 0;
    let smoothedMinusDm = 0;
    const dxValues: number[] = [];
    for (let index = 1; index < input.length; index += 1) {
        const bar = input[index] as IndicatorBar;
        const previousBar = input[index - 1] as IndicatorBar;
        const upMove = bar.high - previousBar.high;
        const downMove = previousBar.low - bar.low;
        const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
        const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
        const range = trueRange(input, index);
        if (index <= period) {
            smoothedTrueRange += range;
            smoothedPlusDm += plusDm;
            smoothedMinusDm += minusDm;
        } else {
            smoothedTrueRange = smoothedTrueRange - smoothedTrueRange / period + range;
            smoothedPlusDm = smoothedPlusDm - smoothedPlusDm / period + plusDm;
            smoothedMinusDm = smoothedMinusDm - smoothedMinusDm / period + minusDm;
        }
        if (index >= period) {
            const plus = smoothedTrueRange === 0 ? 0 : (100 * smoothedPlusDm) / smoothedTrueRange;
            const minus = smoothedTrueRange === 0 ? 0 : (100 * smoothedMinusDm) / smoothedTrueRange;
            plusDi[index] = plus;
            minusDi[index] = minus;
            dxValues.push(plus + minus === 0 ? 0 : (100 * Math.abs(plus - minus)) / (plus + minus));
        }
    }
    if (dxValues.length >= period) {
        let previous = mean(dxValues.slice(0, period));
        adxLine[2 * period - 1] = previous;
        for (let index = period; index < dxValues.length; index += 1) {
            previous = (previous * (period - 1) + (dxValues[index] as number)) / period;
            adxLine[period + index] = previous;
        }
    }
    return { adx: adxLine, plusDi, minusDi };
}

export function vwap(bars: readonly IndicatorBar[]): IndicatorSeries {
    const input = validateBars(bars, 'VWAP', true);
    const out = nullSeries(input.length);
    let cumulativeValue = 0;
    let cumulativeVolume = 0;
    input.forEach((bar, index) => {
        const typicalPrice = (bar.high + bar.low + bar.close) / 3;
        cumulativeValue += typicalPrice * (bar.volume as number);
        cumulativeVolume += bar.volume as number;
        out[index] = cumulativeVolume === 0 ? null : cumulativeValue / cumulativeVolume;
    });
    return out;
}

export function momentum(closes: readonly number[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'Momentum')['period'],
        'Momentum period',
        1,
    );
    const input = validateCloses(closes, 'Momentum');
    const out = nullSeries(input.length);
    for (let index = period; index < input.length; index += 1) {
        out[index] = (input[index] as number) - (input[index - period] as number);
    }
    return out;
}

export function roc(closes: readonly number[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'ROC')['period'],
        'ROC period',
        1,
    );
    const input = validateCloses(closes, 'ROC');
    const out = nullSeries(input.length);
    for (let index = period; index < input.length; index += 1) {
        out[index] = 100 * ((input[index] as number) / (input[index - period] as number) - 1);
    }
    return out;
}

export function realisedVolatility(
    closes: readonly number[],
    params: RealisedVolatilityParams,
): IndicatorSeries {
    const checked = requireParams(params, ['period', 'periodsPerYear'], 'Realised volatility');
    const period = requirePeriod(checked['period'], 'Realised volatility period', 2);
    const periodsPerYear = requirePositiveFinite(
        checked['periodsPerYear'],
        'Realised volatility periodsPerYear',
    );
    const input = validateCloses(closes, 'Realised volatility');
    const out = nullSeries(input.length);
    const logReturns: number[] = [];
    for (let index = 1; index < input.length; index += 1) {
        logReturns.push(Math.log((input[index] as number) / (input[index - 1] as number)));
    }
    for (let index = period; index < input.length; index += 1) {
        const window = logReturns.slice(index - period, index);
        out[index] = populationStandardDeviation(window) * Math.sqrt(periodsPerYear);
    }
    return out;
}

export function volumeSma(bars: readonly IndicatorBar[], params: PeriodParams): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'Volume SMA')['period'],
        'Volume SMA period',
        1,
    );
    const input = validateBars(bars, 'Volume SMA', true);
    return sma(
        input.map((bar) => bar.volume as number),
        { period },
    );
}

export function relativeVolume(
    bars: readonly IndicatorBar[],
    params: PeriodParams,
): IndicatorSeries {
    const period = requirePeriod(
        requireParams(params, ['period'], 'Relative volume')['period'],
        'Relative volume period',
        1,
    );
    const input = validateBars(bars, 'Relative volume', true);
    const volumes = input.map((bar) => bar.volume as number);
    const out = nullSeries(input.length);
    for (let index = period; index < input.length; index += 1) {
        const baseline = mean(volumes.slice(index - period, index));
        out[index] = baseline === 0 ? null : (volumes[index] as number) / baseline;
    }
    return out;
}

export function obv(bars: readonly IndicatorBar[]): IndicatorSeries {
    const input = validateBars(bars, 'OBV', true);
    const out = nullSeries(input.length);
    let cumulative = 0;
    input.forEach((bar, index) => {
        if (index > 0) {
            const previousClose = (input[index - 1] as IndicatorBar).close;
            if (bar.close > previousClose) {
                cumulative += bar.volume as number;
            } else if (bar.close < previousClose) {
                cumulative -= bar.volume as number;
            }
        }
        out[index] = cumulative;
    });
    return out;
}
