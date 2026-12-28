/**
 * Mission R Day 9 (slice A) — home/overview visualisation geometry.
 *
 * Pure helpers that turn already-computed, validated figures into
 * chart geometry. They never invent data:
 *  - the wealth trajectory uses only recorded historical-snapshot
 *    net-worth points supplied by the caller (summarizeHistorical-
 *    Snapshots output); fewer than two points cannot draw a line,
 *    and invalid input fails closed as `unavailable` instead of
 *    rendering a plausible-looking chart;
 *  - allocation shares are exact value/total fractions of the
 *    caller's grouped asset categories; a non-positive total or a
 *    negative/non-finite value fails closed.
 * No interpolation, forecasting or smoothing is performed: a line
 * segment only connects two recorded points.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Build wealth-trajectory geometry from recorded snapshot points.
 * `points` is [{ date: 'YYYY-MM-DD', netWorth }] in any order.
 * Returns one of:
 *   { state: 'unavailable', reason }
 *   { state: 'empty', points: [] }
 *   { state: 'single', points: [point], latest }
 *   { state: 'ready', points, first, latest, change, changePercent,
 *     minNetWorth, maxNetWorth, polyline }
 * Ready/single points carry x/y in a 0–100 viewBox space (y flipped,
 * padded so dots are not clipped). Duplicate dates fail closed:
 * the snapshot store already forbids them, so a duplicate here means
 * the caller handed us something other than validated history.
 */
export function buildWealthTrajectory(points) {
    if (!Array.isArray(points)) {
        return { state: 'unavailable', reason: 'Recorded history could not be read.' };
    }
    const seenDates = new Set();
    for (const point of points) {
        if (!point || typeof point.date !== 'string' || !DATE_PATTERN.test(point.date)
            || !isFiniteNumber(point.netWorth) || seenDates.has(point.date)) {
            return { state: 'unavailable', reason: 'Recorded history could not be validated.' };
        }
        seenDates.add(point.date);
    }
    const sorted = [...points]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((point) => ({ date: point.date, netWorth: point.netWorth }));
    if (sorted.length === 0) return { state: 'empty', points: [] };

    const values = sorted.map((point) => point.netWorth);
    const minNetWorth = Math.min(...values);
    const maxNetWorth = Math.max(...values);
    // Pad the value range so extreme dots sit inside the plot; a flat
    // series gets a unit range so every point lands mid-height rather
    // than dividing by zero.
    const range = maxNetWorth - minNetWorth;
    const pad = range > 0 ? range * 0.12 : Math.max(1, Math.abs(maxNetWorth) * 0.12);
    const low = minNetWorth - pad;
    const span = (maxNetWorth + pad) - low;
    const plotted = sorted.map((point, index) => ({
        ...point,
        x: sorted.length === 1 ? 50 : 4 + (index / (sorted.length - 1)) * 92,
        y: 92 - ((point.netWorth - low) / span) * 84
    }));

    const zeroY = minNetWorth < 0 && maxNetWorth > 0
        ? 92 - ((0 - low) / span) * 84
        : null;
    if (plotted.length === 1) {
        return { state: 'single', points: plotted, latest: plotted[0], minNetWorth, maxNetWorth, zeroY };
    }
    const first = plotted[0];
    const latest = plotted[plotted.length - 1];
    const change = latest.netWorth - first.netWorth;
    return {
        state: 'ready',
        points: plotted,
        first,
        latest,
        change,
        // Percent change against a zero starting net worth is
        // undefined; disclose as null rather than inventing a figure.
        changePercent: first.netWorth === 0 ? null : (change / Math.abs(first.netWorth)) * 100,
        minNetWorth,
        maxNetWorth,
        zeroY,
        polyline: plotted.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ')
    };
}

/**
 * Exact allocation shares for grouped asset categories.
 * `entries` is [[category, value], ...] with a positive `total`.
 * Returns { state: 'unavailable' } on any invalid input, otherwise
 * { state: 'ready', shares: [{ category, value, share, start }] }
 * where share/start are fractions of the total (start is the
 * cumulative fraction before this category, for donut geometry).
 * Shares are not rounded or renormalised: if the entries do not sum
 * to the total the caller sees the true fractions.
 */
export function buildAllocationShares(entries, total) {
    if (!Array.isArray(entries) || entries.length === 0 || !isFiniteNumber(total) || total <= 0) {
        return { state: 'unavailable', shares: [] };
    }
    let start = 0;
    const shares = [];
    for (const entry of entries) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0].trim()
            || !isFiniteNumber(entry[1]) || entry[1] < 0) {
            return { state: 'unavailable', shares: [] };
        }
        const share = entry[1] / total;
        shares.push({ category: entry[0], value: entry[1], share, start });
        start += share;
    }
    return { state: 'ready', shares };
}
