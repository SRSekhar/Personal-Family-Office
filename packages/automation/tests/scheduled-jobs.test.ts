import { describe, expect, it } from 'vitest';

import {
    defineScheduledJob,
    evaluateScheduledJobs,
    jobDueState,
    nextRunAfter,
    type ScheduledJob,
} from '../src/index.js';

// Daily 02:30 IST = 21:00 UTC previous day (offset +330, explicit).
const daily: ScheduledJob = {
    jobId: 'backup.verify-nightly',
    workflowId: 'nightly.housekeeping',
    schedule: { kind: 'daily-at', timeOfDay: '02:30', utcOffsetMinutes: 330 },
    enabled: true,
    overlapPolicy: 'skip',
    misfirePolicy: 'run-once',
};

const hourly: ScheduledJob = {
    jobId: 'prices.freshness-check',
    workflowId: 'data.freshness',
    schedule: { kind: 'interval', everyMinutes: 60, anchorAt: '2026-12-28T00:00:00.000Z' },
    enabled: true,
    overlapPolicy: 'fail',
    misfirePolicy: 'skip',
};

describe('scheduled jobs', () => {
    it('computes daily-at next runs at the explicit offset (IST)', () => {
        // 2026-12-28T04:00Z = 09:30 IST; next 02:30 IST is 2026-12-29 02:30 IST.
        expect(nextRunAfter(daily, '2026-12-28T04:00:00.000Z')).toBe('2026-12-28T21:00:00.000Z');
        // Exactly at a run instant, next is the following day (strictly after).
        expect(nextRunAfter(daily, '2026-12-28T21:00:00.000Z')).toBe('2026-12-29T21:00:00.000Z');
        // Just before: same instant.
        expect(nextRunAfter(daily, '2026-12-28T20:59:00.000Z')).toBe('2026-12-28T21:00:00.000Z');
    });

    it('computes interval next runs from the anchor, including before it', () => {
        expect(nextRunAfter(hourly, '2026-12-27T00:00:00.000Z')).toBe('2026-12-28T00:00:00.000Z');
        expect(nextRunAfter(hourly, '2026-12-28T00:00:00.000Z')).toBe('2026-12-28T01:00:00.000Z');
        expect(nextRunAfter(hourly, '2026-12-28T04:30:00.000Z')).toBe('2026-12-28T05:00:00.000Z');
    });

    it('due/misfire states honour policy; disabled and future evidence fail closed', () => {
        const onTime = jobDueState(daily, {
            asOf: '2026-12-28T21:00:00.000Z',
            lastRunAt: '2026-12-27T21:00:00.000Z',
        });
        expect(onTime).toMatchObject({ due: true, action: 'run' });

        const misfired = jobDueState(daily, {
            asOf: '2026-12-28T23:00:00.000Z',
            lastRunAt: '2026-12-27T21:00:00.000Z',
        });
        expect(misfired).toMatchObject({
            due: true,
            action: 'run-once-after-misfire',
            missedRunAt: '2026-12-28T21:00:00.000Z',
        });

        const skipped = jobDueState(hourly, {
            asOf: '2026-12-28T04:30:00.000Z',
            lastRunAt: '2026-12-28T01:00:00.000Z',
        });
        expect(skipped).toMatchObject({ due: false, action: 'skip-misfire' });

        const notYet = jobDueState(hourly, {
            asOf: '2026-12-27T12:00:00.000Z',
            lastRunAt: null,
        });
        expect(notYet).toMatchObject({ due: false, action: 'none', missedRunAt: null });

        const disabled = jobDueState(
            { ...daily, enabled: false },
            { asOf: '2026-12-28T23:00:00.000Z', lastRunAt: null },
        );
        expect(disabled.due).toBe(false);

        expect(() =>
            jobDueState(daily, {
                asOf: '2026-12-28T00:00:00.000Z',
                lastRunAt: '2026-12-29T00:00:00.000Z',
            }),
        ).toThrow(/after asOf/);
    });

    it('validates contracts and evaluates batches sorted, refusing duplicates', () => {
        expect(() =>
            defineScheduledJob({
                ...daily,
                schedule: { kind: 'daily-at', timeOfDay: '25:00', utcOffsetMinutes: 330 },
            }),
        ).toThrow(/HH:MM/);
        expect(() =>
            defineScheduledJob({
                ...daily,
                schedule: { kind: 'daily-at', timeOfDay: '02:30', utcOffsetMinutes: 9999 },
            }),
        ).toThrow(/utcOffsetMinutes/);
        const states = evaluateScheduledJobs([hourly, daily], {
            asOf: '2026-12-28T21:00:00.000Z',
            lastRunAtByJobId: { 'backup.verify-nightly': '2026-12-27T21:00:00.000Z' },
        });
        expect(states.map((s) => s.jobId)).toEqual([
            'backup.verify-nightly',
            'prices.freshness-check',
        ]);
        expect(() =>
            evaluateScheduledJobs([daily, daily], {
                asOf: '2026-12-28T21:00:00.000Z',
                lastRunAtByJobId: {},
            }),
        ).toThrow(/Duplicate jobId/);
    });
});
