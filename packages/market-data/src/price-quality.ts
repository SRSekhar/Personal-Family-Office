import type { HistoricalBar, IsoTimestamp } from './contracts.js';

/**
 * Price-quality checks for provider bars (IPM-06).
 *
 * A reporting check only: it inspects bars a provider returned and
 * lists every defect it can evidence. It never repairs, fills,
 * deduplicates or reorders a bar — a defective series is reported
 * and the caller decides what to do with it. This complements the
 * backtesting dataset validator (`validateHistoricalDataset` in
 * `@pfo/backtesting`), which works on imported datasets with an
 * explicit expected schedule; this module works on raw provider
 * output, before any dataset exists.
 *
 * Defect codes mirror the dataset validator's vocabulary where the
 * meaning is identical (`invalid-ohlc`, `invalid-bar-window`,
 * `invalid-volume`, `duplicate-session`, `unsorted-bars`), so a
 * defect found here names the same problem it would name there.
 */

export type ProviderBarDefectCode =
    | 'invalid-ohlc'
    | 'invalid-bar-window'
    | 'invalid-volume'
    | 'duplicate-session'
    | 'unsorted-bars'
    | 'bar-outside-range';

export interface ProviderBarDefect {
    readonly code: ProviderBarDefectCode;
    readonly message: string;
    readonly instrumentId?: string;
    readonly barStartAt?: IsoTimestamp;
    readonly barEndAt?: IsoTimestamp;
}

export interface ProviderBarQualityReport {
    readonly valid: boolean;
    readonly checkedBars: number;
    readonly defects: readonly ProviderBarDefect[];
    readonly summary: string;
}

export interface CheckProviderBarsOptions {
    /** Inclusive range the bars must fall inside; bars outside it are defects, never dropped. */
    readonly from?: IsoTimestamp;
    readonly to?: IsoTimestamp;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

/** Check provider bars and report every defect. Never throws for defective bars. */
export function checkProviderBars(
    bars: readonly HistoricalBar[],
    options?: CheckProviderBarsOptions,
): ProviderBarQualityReport {
    const defects: ProviderBarDefect[] = [];
    // The `Array.isArray` guard runs on an `unknown` alias: calling it
    // on the typed array would narrow `bars` to `any[]` for the rest
    // of the function.
    const rawBars: unknown = bars;
    if (!Array.isArray(rawBars)) {
        return {
            valid: false,
            checkedBars: 0,
            defects: [
                {
                    code: 'invalid-ohlc',
                    message:
                        'Provider bars are not an array; no bars could be checked and none were synthesised.',
                },
            ],
            summary:
                'Provider bars are malformed (1 defect). No prices or sessions were synthesised.',
        };
    }
    if (
        (options?.from !== undefined && !isCanonicalTimestamp(options.from)) ||
        (options?.to !== undefined && !isCanonicalTimestamp(options.to))
    ) {
        throw new RangeError(
            'Provider bar check range bounds must be canonical UTC ISO-8601 timestamps.',
        );
    }
    const seenEndAt = new Set<string>();
    let previousStartAt: string | undefined;
    for (const bar of bars) {
        const extra = {
            ...(typeof bar.instrumentId === 'string' ? { instrumentId: bar.instrumentId } : {}),
            ...(isCanonicalTimestamp(bar.startAt) ? { barStartAt: bar.startAt } : {}),
            ...(isCanonicalTimestamp(bar.endAt) ? { barEndAt: bar.endAt } : {}),
        };
        if (isCanonicalTimestamp(bar.endAt)) {
            if (seenEndAt.has(bar.endAt)) {
                defects.push({
                    code: 'duplicate-session',
                    message: `Session ending ${bar.endAt} is observed more than once; duplicates are reported, never deduplicated.`,
                    ...extra,
                });
            }
            seenEndAt.add(bar.endAt);
        }
        if (
            previousStartAt !== undefined &&
            isCanonicalTimestamp(bar.startAt) &&
            bar.startAt <= previousStartAt
        ) {
            defects.push({
                code: 'unsorted-bars',
                message: `Bars must be strictly ordered by startAt; bar starting ${bar.startAt} does not follow ${previousStartAt}.`,
                ...extra,
            });
        }
        if (isCanonicalTimestamp(bar.startAt)) {
            previousStartAt = bar.startAt;
        }
        const prices: ReadonlyArray<readonly [string, number]> = [
            ['open', bar.open],
            ['high', bar.high],
            ['low', bar.low],
            ['close', bar.close],
        ];
        let priceInvalid = false;
        for (const [name, value] of prices) {
            if (!Number.isFinite(value) || value <= 0) {
                defects.push({
                    code: 'invalid-ohlc',
                    message: `Bar ${name} must be a positive finite price; got ${String(value)}.`,
                    ...extra,
                });
                priceInvalid = true;
            }
        }
        if (
            !priceInvalid &&
            (bar.high < Math.max(bar.open, bar.close, bar.low) ||
                bar.low > Math.min(bar.open, bar.close, bar.high) ||
                bar.high < bar.low)
        ) {
            defects.push({
                code: 'invalid-ohlc',
                message: `Bar OHLC values are impossible: open ${String(bar.open)}, high ${String(bar.high)}, low ${String(bar.low)}, close ${String(bar.close)} (high must be >= open/close/low and low <= open/close/high).`,
                ...extra,
            });
        }
        if (
            isCanonicalTimestamp(bar.startAt) &&
            isCanonicalTimestamp(bar.endAt) &&
            bar.endAt <= bar.startAt
        ) {
            defects.push({
                code: 'invalid-bar-window',
                message: `Bar endAt (${bar.endAt}) must be later than startAt (${bar.startAt}).`,
                ...extra,
            });
        }
        if (bar.volume !== undefined && (!Number.isFinite(bar.volume) || bar.volume < 0)) {
            defects.push({
                code: 'invalid-volume',
                message: `Bar volume must be a non-negative finite number when supplied; got ${String(bar.volume)}.`,
                ...extra,
            });
        }
        if (
            options?.from !== undefined &&
            isCanonicalTimestamp(bar.endAt) &&
            bar.endAt < options.from
        ) {
            defects.push({
                code: 'bar-outside-range',
                message: `Bar ending ${bar.endAt} is before the requested range start ${options.from}.`,
                ...extra,
            });
        }
        if (
            options?.to !== undefined &&
            isCanonicalTimestamp(bar.endAt) &&
            bar.endAt > options.to
        ) {
            defects.push({
                code: 'bar-outside-range',
                message: `Bar ending ${bar.endAt} is after the requested range end ${options.to}.`,
                ...extra,
            });
        }
    }
    return {
        valid: defects.length === 0,
        checkedBars: bars.length,
        defects,
        summary: `${String(bars.length)} provider bar(s) checked, ${String(defects.length)} defect(s). No prices or sessions were synthesised.`,
    };
}
