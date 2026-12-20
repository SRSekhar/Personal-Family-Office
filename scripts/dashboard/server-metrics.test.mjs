import { describe, expect, it } from 'vitest';
import { createRequestMetrics } from './server-metrics.mjs';

describe('request metrics (aggregate only, no PII)', () => {
    it('starts empty with null duration stats', () => {
        const snapshot = createRequestMetrics().snapshot();
        expect(snapshot.requestsTotal).toBe(0);
        expect(snapshot.byStatusClass).toEqual({ '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 });
        expect(snapshot.durationMs.mean).toBeNull();
        expect(snapshot.durationMs.max).toBeNull();
    });

    it('counts by status class and buckets durations', () => {
        const metrics = createRequestMetrics();
        metrics.record({ status: 200, durationMs: 5 });
        metrics.record({ status: 204, durationMs: 40 });
        metrics.record({ status: 404, durationMs: 900 });
        metrics.record({ status: 500, durationMs: 20000 });
        metrics.record({ status: 'weird', durationMs: Number.NaN });
        const snapshot = metrics.snapshot();
        expect(snapshot.requestsTotal).toBe(5);
        expect(snapshot.byStatusClass).toEqual({ '2xx': 2, '3xx': 0, '4xx': 1, '5xx': 1, other: 1 });
        expect(snapshot.durationMs.max).toBe(20000);
        const buckets = Object.fromEntries(snapshot.durationMs.buckets.map((b) => [String(b.upToMs), b.count]));
        expect(buckets['10']).toBe(1);
        expect(buckets['50']).toBe(1);
        expect(buckets['1000']).toBe(1);
        expect(buckets['null']).toBe(1);
    });

    it('retains no paths, ids or payload data', () => {
        const metrics = createRequestMetrics();
        metrics.record({ status: 200, durationMs: 1, path: '/api/v1/workspace', requestId: 'secret-id' });
        const serialized = JSON.stringify(metrics.snapshot());
        expect(serialized).not.toContain('workspace');
        expect(serialized).not.toContain('secret-id');
    });
});
