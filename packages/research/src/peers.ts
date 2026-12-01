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
    }>;
    readonly missingFor: readonly string[];
}

export interface PeerComparison {
    readonly asOf: string;
    readonly instruments: readonly string[];
    readonly metrics: readonly PeerMetricComparison[];
    readonly missingMetrics: ReadonlyArray<{ instrumentId: string; metric: string }>;
}

export function comparePeers(
    peers: readonly PeerMetricSet[],
    metricKeys: readonly string[],
): PeerComparison {
    if (peers.length < 2) {
        throw new RangeError('Peer comparison requires at least two instruments.');
    }
    if (metricKeys.length === 0) {
        throw new RangeError('Peer comparison requires at least one metric key.');
    }
    const ids = new Set<string>();
    for (const peer of peers) {
        if (typeof peer.instrumentId !== 'string' || peer.instrumentId.length === 0) {
            throw new RangeError('Peer instrumentId must be a non-empty string.');
        }
        if (ids.has(peer.instrumentId)) {
            throw new RangeError(
                `Peer comparison contains duplicate instrument '${peer.instrumentId}'.`,
            );
        }
        ids.add(peer.instrumentId);
        if (typeof peer.name !== 'string' || peer.name.length === 0) {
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
    for (const key of metricKeys) {
        if (typeof key !== 'string' || key.length === 0) {
            throw new RangeError('Peer comparison metric keys must be non-empty strings.');
        }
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
            };
        });
        metrics.push({
            metric,
            values,
            missingFor: values
                .filter((entry) => entry.value === null)
                .map((entry) => entry.instrumentId),
        });
    }
    return {
        asOf,
        instruments: peers.map((peer) => peer.instrumentId),
        metrics,
        missingMetrics,
    };
}
