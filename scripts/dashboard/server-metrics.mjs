/**
 * In-memory request metrics for the local dashboard server.
 *
 * Deliberately aggregate-only: counts by status class and a fixed
 * duration histogram. No paths, request ids, query strings or any
 * household data are retained, so the snapshot is safe to paste into
 * a bug report. It is still operator detail (activity volume and
 * error mix since restart), so it is served only on the
 * operator-gated monitoring endpoint, never on the ungated health
 * probe (Wave K2).
 * State is per-process and resets on restart — this is an operator
 * glance ("are requests failing? getting slower?"), not a metrics
 * pipeline; nothing is persisted or transmitted.
 */

const DURATION_BUCKETS_MS = [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

export function createRequestMetrics() {
    let total = 0;
    const byStatusClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
    const durationBuckets = new Array(DURATION_BUCKETS_MS.length + 1).fill(0);
    let durationTotalMs = 0;
    let durationMaxMs = 0;

    return {
        /** Record one completed request. Non-finite inputs are ignored per-field. */
        record({ status, durationMs } = {}) {
            total += 1;
            const statusClass = Number.isInteger(status) && status >= 200 && status < 600
                ? `${Math.floor(status / 100)}xx`
                : 'other';
            byStatusClass[statusClass] += 1;
            if (Number.isFinite(durationMs) && durationMs >= 0) {
                durationTotalMs += durationMs;
                if (durationMs > durationMaxMs) durationMaxMs = durationMs;
                let bucket = DURATION_BUCKETS_MS.findIndex((limit) => durationMs <= limit);
                if (bucket === -1) bucket = DURATION_BUCKETS_MS.length;
                durationBuckets[bucket] += 1;
            }
        },
        /** Aggregate snapshot for the operator-gated monitoring endpoint. */
        snapshot() {
            const counted = durationBuckets.reduce((sum, count) => sum + count, 0);
            return {
                requestsTotal: total,
                byStatusClass: { ...byStatusClass },
                durationMs: {
                    mean: counted === 0 ? null : Math.round((durationTotalMs / counted) * 10) / 10,
                    max: counted === 0 ? null : Math.round(durationMaxMs * 10) / 10,
                    buckets: DURATION_BUCKETS_MS.map((limit, index) => ({
                        upToMs: limit,
                        count: durationBuckets[index],
                    })).concat([{ upToMs: null, count: durationBuckets[DURATION_BUCKETS_MS.length] }]),
                },
            };
        },
    };
}
