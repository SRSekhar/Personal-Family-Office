/**
 * Peer comparison.
 *
 * Compares the same deterministic metrics across a set of
 * instruments, using only caller-supplied metric values. A metric
 * that is missing for a peer is reported as missing — it is never
 * filled in, averaged over, or ranked. Ranks are descriptive
 * (1 = highest value for the metric) and carry no judgement: this
 * module never says which peer is "better", because that would be
 * an investment judgement, not a comparison.
 *
 * All peers must be measured as of the same date; a peer dated
 * differently is rejected rather than compared across time.
 *
 * Descriptive statistics (median, min, max, present count and each
 * value's delta versus the median) are computed only from values
 * actually present. When no peer supplies a metric they are null,
 * never zero. Non-finite metric values (NaN, Infinity) and
 * duplicate metric keys are rejected rather than ranked, because a
 * NaN would otherwise sort silently into a fabricated rank.
 */

export interface PeerMetricSet {
    readonly instrumentId: string;
    readonly name: string;
    readonly asOf: string;
    readonly metrics: Readonly<Record<string, number | null>>;
}

export interface PeerMetricComparison {
    readonly metric: string;
    readonly values: ReadonlyArray<{
        readonly instrumentId: string;
        readonly name: string;
        readonly value: number | null;
        readonly rank: number | null;
        /** Value minus the peer median; null when value or median is missing. */
        readonly deltaVsMedian: number | null;
    }>;
    readonly missingFor: readonly string[];
    /** Peers actually supplying this metric; statistics cover only these. */
    readonly presentCount: number;
    readonly median: number | null;
    readonly min: number | null;
    readonly max: number | null;
}

export interface PeerComparisonOptions {
    /** Instrument the comparison is centred on; must be one of the peers. */
    readonly subjectInstrumentId?: string;
}

export interface PeerComparison {
    readonly asOf: string;
    readonly subjectInstrumentId: string | null;
    readonly instruments: readonly string[];
    readonly metrics: readonly PeerMetricComparison[];
    readonly missingMetrics: ReadonlyArray<{ instrumentId: string; metric: string }>;
}

export function comparePeers(
    peers: readonly PeerMetricSet[],
    metricKeys: readonly string[],
    options: PeerComparisonOptions = {},
): PeerComparison {
    if (peers.length < 2) {
        throw new RangeError('Peer comparison requires at least two instruments.');
    }
    if (metricKeys.length === 0) {
        throw new RangeError('Peer comparison requires at least one metric key.');
    }
    const ids = new Set<string>();
    for (const peer of peers) {
        if (typeof peer.instrumentId !== 'string' || peer.instrumentId.trim().length === 0) {
            throw new RangeError('Peer instrumentId must be a non-empty string.');
        }
        if (ids.has(peer.instrumentId)) {
            throw new RangeError(
                `Peer comparison contains duplicate instrument '${peer.instrumentId}'.`,
            );
        }
        ids.add(peer.instrumentId);
        if (typeof peer.name !== 'string' || peer.name.trim().length === 0) {
            throw new RangeError('Peer name must be a non-empty string.');
        }
        if (Number.isNaN(Date.parse(peer.asOf))) {
            throw new RangeError('Peer asOf must be an ISO date or timestamp.');
        }
    }
    const asOf = (peers[0] as PeerMetricSet).asOf;
    for (const peer of peers.slice(1)) {
        if (peer.asOf !== asOf) {
            throw new RangeError(
                `Peer comparison requires all peers measured as of the same date: '${peer.instrumentId}' is as of ${peer.asOf}, expected ${asOf}.`,
            );
        }
    }
    const seenKeys = new Set<string>();
    for (const key of metricKeys) {
        if (typeof key !== 'string' || key.trim().length === 0) {
            throw new RangeError('Peer comparison metric keys must be non-empty strings.');
        }
        if (seenKeys.has(key)) {
            throw new RangeError(`Peer comparison metric key '${key}' is duplicated.`);
        }
        seenKeys.add(key);
        for (const peer of peers) {
            const value = peer.metrics[key];
            if (
                value !== undefined &&
                value !== null &&
                (typeof value !== 'number' || !Number.isFinite(value))
            ) {
                throw new RangeError(
                    `Peer '${peer.instrumentId}' metric '${key}' must be a finite number or null; non-finite values are refused rather than ranked.`,
                );
            }
        }
    }
    const subjectInstrumentId = options.subjectInstrumentId ?? null;
    if (subjectInstrumentId !== null && !ids.has(subjectInstrumentId)) {
        throw new RangeError(
            `Peer comparison subject '${subjectInstrumentId}' is not one of the peers.`,
        );
    }

    const metrics: PeerMetricComparison[] = [];
    const missingMetrics: Array<{ instrumentId: string; metric: string }> = [];
    for (const metric of metricKeys) {
        const present = peers
            .filter((peer) => peer.metrics[metric] !== undefined && peer.metrics[metric] !== null)
            .map((peer) => ({
                instrumentId: peer.instrumentId,
                value: peer.metrics[metric] as number,
            }))
            .sort((a, b) => b.value - a.value);
        const rankById = new Map<string, number>();
        present.forEach((entry, index) => {
            // Ties share a rank; the next rank skips accordingly.
            const previous = index > 0 ? present[index - 1] : undefined;
            rankById.set(
                entry.instrumentId,
                previous !== undefined && previous.value === entry.value
                    ? (rankById.get(previous.instrumentId) as number)
                    : index + 1,
            );
        });
        const ascending = present.map((entry) => entry.value).sort((a, b) => a - b);
        const mid = Math.floor(ascending.length / 2);
        const median =
            ascending.length === 0
                ? null
                : ascending.length % 2 === 1
                  ? (ascending[mid] as number)
                  : ((ascending[mid - 1] as number) + (ascending[mid] as number)) / 2;
        const values = peers.map((peer) => {
            const value = peer.metrics[metric] ?? null;
            if (value === null) {
                missingMetrics.push({ instrumentId: peer.instrumentId, metric });
            }
            return {
                instrumentId: peer.instrumentId,
                name: peer.name,
                value,
                rank: value === null ? null : (rankById.get(peer.instrumentId) as number),
                deltaVsMedian: value === null || median === null ? null : value - median,
            };
        });
        metrics.push({
            metric,
            values,
            missingFor: values
                .filter((entry) => entry.value === null)
                .map((entry) => entry.instrumentId),
            presentCount: ascending.length,
            median,
            min: ascending.length === 0 ? null : (ascending[0] as number),
            max: ascending.length === 0 ? null : (ascending[ascending.length - 1] as number),
        });
    }
    return {
        asOf,
        subjectInstrumentId,
        instruments: peers.map((peer) => peer.instrumentId),
        metrics,
        missingMetrics,
    };
}
