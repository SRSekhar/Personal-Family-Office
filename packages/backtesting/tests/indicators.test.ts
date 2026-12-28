import { describe, expect, it } from 'vitest';

import type { IndicatorBar, IndicatorSeries } from '../src/indicators.js';
import {
    adx,
    atr,
    bollingerBands,
    ema,
    macd,
    momentum,
    obv,
    realisedVolatility,
    relativeVolume,
    roc,
    rsi,
    sma,
    volumeSma,
    vwap,
} from '../src/indicators.js';

// Synthetic hand examples only; no live or fabricated market data.
// Every expected value below is worked by hand in the comments from
// the pinned conventions in indicators.ts.
const closes = [10, 11, 12, 11, 13, 14, 13, 15];
const bars: IndicatorBar[] = [
    { open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { open: 11, high: 13, low: 10, close: 12, volume: 150 },
    { open: 12, high: 12.5, low: 10.5, close: 11, volume: 80 },
    { open: 11, high: 14, low: 11, close: 13.5, volume: 200 },
    { open: 13.5, high: 15, low: 13, close: 14, volume: 120 },
    { open: 14, high: 14.5, low: 12, close: 12.5, volume: 90 },
];

function expectSeries(actual: IndicatorSeries, expected: ReadonlyArray<number | null>): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => {
        if (value === null) {
            expect(actual[index]).toBeNull();
        } else {
            expect(actual[index]).toBeCloseTo(value, 9);
        }
    });
}

describe('indicators: moving averages', () => {
    it('SMA(3) is null during warm-up, then the mean of the last 3 closes', () => {
        // (10+11+12)/3=11, (11+12+11)/3=34/3, (12+11+13)/3=12, ...
        expectSeries(sma(closes, { period: 3 }), [null, null, 11, 34 / 3, 12, 38 / 3, 40 / 3, 14]);
    });

    it('EMA(3) seeds with the SMA and uses factor 2/(3+1)=0.5', () => {
        // seed 11; 11*0.5+11*0.5=11; 13*0.5+11*0.5=12; 14*.5+12*.5=13; ...
        expectSeries(ema(closes, { period: 3 }), [null, null, 11, 11, 12, 13, 13, 14]);
    });

    it('returns all-null when the input is shorter than the warm-up', () => {
        expectSeries(sma([1, 2], { period: 3 }), [null, null]);
        expectSeries(ema([1, 2], { period: 3 }), [null, null]);
        expectSeries(rsi([1, 2, 3], { period: 3 }), [null, null, null]);
    });
});

describe('indicators: RSI (Wilder)', () => {
    it('matches the hand-worked Wilder RSI(3)', () => {
        // Changes: +1,+1,-1,+2,+1,-1,+2. First averages over 3 changes:
        // gain 2/3, loss 1/3 -> RS 2 -> RSI 66.67 at index 3.
        // Next change +2: gain (2/3*2+2)/3=10/9, loss (1/3*2)/3=2/9
        // -> RS 5 -> RSI 83.33. Then Wilder smoothing continues.
        expectSeries(rsi(closes, { period: 3 }), [
            null,
            null,
            null,
            200 / 3,
            250 / 3,
            87.8787878788,
            62.3655913978,
            79.8850574713,
        ]);
    });

    it('is 100 with gains only and 50 when perfectly flat', () => {
        expectSeries(rsi([1, 2, 3, 4], { period: 3 }), [null, null, null, 100]);
        expectSeries(rsi([5, 5, 5, 5], { period: 3 }), [null, null, null, 50]);
    });
});

describe('indicators: MACD and Bollinger Bands', () => {
    it('MACD(2,3,2): EMA difference, signal seeded by SMA of MACD values', () => {
        // EMA2: -,10.5,11.5,11.1667,12.3889,... EMA3: -,-,11,11,12,...
        // MACD from index 2: 0.5, 1/6, 0.3889, 0.4630, 0.1543, 0.3848.
        // Signal(2) seeds at index 3 with (0.5+1/6)/2=1/3, factor 2/3.
        const result = macd(closes, { fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 });
        expectSeries(result.macd, [
            null,
            null,
            0.5,
            1 / 6,
            0.3888888889,
            0.462962963,
            0.1543209877,
            0.3847736626,
        ]);
        expectSeries(result.signal, [
            null,
            null,
            null,
            1 / 3,
            0.3703703704,
            0.4320987654,
            0.2469135802,
            0.3388203018,
        ]);
        expectSeries(result.histogram, [
            null,
            null,
            null,
            1 / 6 - 1 / 3,
            0.3888888889 - 0.3703703704,
            0.462962963 - 0.4320987654,
            0.1543209877 - 0.2469135802,
            0.3847736626 - 0.3388203018,
        ]);
    });

    it('Bollinger(3, 2) uses population standard deviation', () => {
        // Window 10,11,12: mean 11, population variance 2/3,
        // sd 0.8164965809, bands 11 +/- 1.6329931619. A sample sd
        // (divide by 2) would give +/- 2 instead: this pins population.
        const result = bollingerBands(closes, { period: 3, standardDeviations: 2 });
        expectSeries(result.middle, [null, null, 11, 34 / 3, 12, 38 / 3, 40 / 3, 14]);
        expect(result.upper[2]).toBeCloseTo(12.6329931619, 10);
        expect(result.lower[2]).toBeCloseTo(9.3670068381, 10);
        expect(result.upper[7]).toBeCloseTo(15.6329931619, 10);
        expect(result.lower[7]).toBeCloseTo(12.3670068381, 10);
    });
});

describe('indicators: ATR and ADX (Wilder)', () => {
    it('ATR(3) is the mean of the first 3 true ranges, then Wilder', () => {
        // True ranges from index 1: 3, 2, 3, 2, 2.5.
        // ATR at index 3: (3+2+3)/3=8/3; then (8/3*2+2)/3=22/9;
        // then (22/9*2+2.5)/3=2.4629629630.
        expectSeries(atr(bars, { period: 3 }), [null, null, null, 8 / 3, 22 / 9, 2.462962963]);
    });

    it('ADX(3): DI from index 3, ADX is the mean of the first 3 DX values', () => {
        // Smoothed TR/+DM/-DM at index 3: sums 8 / 2.5 / 0
        // -> +DI 31.25, -DI 0, DX 100. Index 4: Wilder smoothing
        // -> +DI 36.3636, -DI 0, DX 100. Index 5: +DI 24.0602,
        // -DI 13.5338, DX 28. ADX at index 5: (100+100+28)/3=76.
        const result = adx(bars, { period: 3 });
        expectSeries(result.plusDi, [null, null, null, 31.25, 36.3636363636, 24.0601503759]);
        expectSeries(result.minusDi, [null, null, null, 0, 0, 13.5338345865]);
        expectSeries(result.adx, [null, null, null, null, null, 76]);
    });
});

describe('indicators: VWAP, momentum, ROC, realised volatility', () => {
    it('VWAP is cumulative typical-price volume weighting over supplied bars', () => {
        // Typical prices: 32/3, 35/3, 34/3, 38.5/3, 14, 13.
        // Index 0: 32/3. Index 1: (32/3*100 + 35/3*150)/250 = 11.2667.
        expectSeries(vwap(bars), [
            32 / 3,
            11.2666666667,
            11.2828282828,
            11.8679245283,
            12.2615384615,
            12.3513513514,
        ]);
    });

    it('momentum(3) and ROC(3) compare against the close 3 bars ago', () => {
        expectSeries(momentum(closes, { period: 3 }), [null, null, null, 1, 2, 2, 2, 2]);
        // 11/10-1=10%, 13/11-1=18.1818%, 14/12-1=16.6667%, ...
        expectSeries(roc(closes, { period: 3 }), [
            null,
            null,
            null,
            10,
            200 / 11,
            50 / 3,
            200 / 11,
            200 / 13,
        ]);
    });

    it('realised volatility(3, 252) is population sd of log returns annualised', () => {
        // Log returns: ln(1.1), ln(12/11), ln(11/12), ln(13/11), ...
        // First value at index 3 over the first 3 returns.
        expectSeries(realisedVolatility(closes, { period: 3, periodsPerYear: 252 }), [
            null,
            null,
            null,
            1.3344025985,
            1.6836627801,
            1.6661738002,
            1.5765311102,
            1.4385458837,
        ]);
    });
});

describe('indicators: volume', () => {
    it('volume SMA(3), relative volume vs prior-3 baseline, and OBV', () => {
        expectSeries(volumeSma(bars, { period: 3 }), [null, null, 110, 430 / 3, 400 / 3, 410 / 3]);
        // Baseline excludes the current bar: index 3 is
        // 200 / mean(100,150,80) = 200/110 = 1.8182.
        expectSeries(relativeVolume(bars, { period: 3 }), [
            null,
            null,
            null,
            20 / 11,
            0.8372093023,
            0.675,
        ]);
        // OBV: 0, +150 (up), -80 (down), +200, +120, -90.
        expectSeries(obv(bars), [0, 150, 70, 270, 390, 300]);
    });

    it('relative volume is null, not infinite, on a zero baseline', () => {
        const zeroVolume: IndicatorBar[] = [
            { open: 1, high: 1, low: 1, close: 1, volume: 0 },
            { open: 1, high: 1, low: 1, close: 1, volume: 0 },
            { open: 1, high: 1, low: 1, close: 1, volume: 10 },
        ];
        expectSeries(relativeVolume(zeroVolume, { period: 2 }), [null, null, null]);
        expectSeries(vwap(zeroVolume.slice(0, 2)), [null, null]);
    });

    it('absent volume fails closed for every volume indicator', () => {
        const noVolume: IndicatorBar[] = bars.map(({ volume: _volume, ...rest }) => rest);
        expect(() => vwap(noVolume)).toThrow(/absent volume is never treated as zero/);
        expect(() => volumeSma(noVolume, { period: 3 })).toThrow(/no volume/);
        expect(() => relativeVolume(noVolume, { period: 3 })).toThrow(/no volume/);
        expect(() => obv(noVolume)).toThrow(/no volume/);
        // Non-volume indicators do not require volume.
        expect(atr(noVolume, { period: 3 })[3]).toBeCloseTo(8 / 3, 10);
    });
});

describe('indicators: fail-closed validation', () => {
    it('rejects missing, unknown and invalid parameters; nothing is defaulted', () => {
        expect(() => sma(closes, {} as never)).toThrow(/required/);
        expect(() => sma(closes, { period: 3, extra: 1 } as never)).toThrow(/unknown field/);
        expect(() => sma(closes, { period: 0 })).toThrow(/at least 1/);
        expect(() => sma(closes, { period: 2.5 })).toThrow(/integer/);
        expect(() => macd(closes, { fastPeriod: 3, slowPeriod: 3, signalPeriod: 2 })).toThrow(
            /smaller than slowPeriod/,
        );
        expect(() => bollingerBands(closes, { period: 3, standardDeviations: 0 })).toThrow(
            /greater than 0/,
        );
        expect(() => realisedVolatility(closes, { period: 1, periodsPerYear: 252 })).toThrow(
            /at least 2/,
        );
        expect(() => realisedVolatility(closes, { period: 3, periodsPerYear: 0 })).toThrow(
            /greater than 0/,
        );
    });

    it('rejects non-finite values, non-positive closes and inverted bars', () => {
        expect(() => sma([1, Number.NaN], { period: 1 })).toThrow(/finite/);
        expect(() => rsi([1, 0, 2, 3], { period: 2 })).toThrow(/greater than 0/);
        expect(() => atr([{ open: 1, high: 1, low: 2, close: 1 }], { period: 1 })).toThrow(
            /high below low/,
        );
        expect(() => obv([{ open: 1, high: 1, low: 1, close: 1, volume: -5 }])).toThrow(
            /at least 0/,
        );
    });
});
