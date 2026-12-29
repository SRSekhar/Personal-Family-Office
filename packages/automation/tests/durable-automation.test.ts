import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    createAutomationRouteHandler,
    createBuiltinAutomationHandlers,
    createDurableAutomation,
    createInMemoryDurableAutomationStore,
    createJsonFileDurableAutomationStore,
    evaluateBackupVerification,
    evaluateFailedImport,
    evaluateFreshness,
    evaluateReconciliationExceptions,
    evaluateReport,
    evaluateRiskMonitor,
    evaluateSnapshot,
    NonRetryableAutomationError,
    type AutomationHandler,
    type DurableAutomation,
    type DurableAutomationState,
    type DurableJobDefinition,
} from '../src/durable-automation.js';

const T0 = '2026-12-28T00:00:00.000Z'; // 05:30 IST

function at(minutes: number): string {
    return new Date(Date.parse(T0) + minutes * 60_000).toISOString();
}

function hourlyJob(overrides: Partial<DurableJobDefinition> = {}): DurableJobDefinition {
    return {
        jobId: 'data.freshness',
        workflowKind: 'freshness',
        schedule: { kind: 'interval', everyMinutes: 60, anchorAt: T0 },
        overlapPolicy: 'skip',
        misfirePolicy: 'run-once',
        retry: { maxAttempts: 3, baseDelayMs: 60_000, maxDelayMs: 600_000 },
        ...overrides,
    };
}

function harness(
    handlers: Partial<Record<string, AutomationHandler>>,
    startAt = at(-30),
): { automation: DurableAutomation; setNow: (iso: string) => void } {
    let nowIso = startAt;
    const automation = createDurableAutomation({
        store: createInMemoryDurableAutomationStore(),
        handlers,
        now: () => nowIso,
    });
    return {
        automation,
        setNow: (iso: string): void => {
            nowIso = iso;
        },
    };
}

const okHandler: AutomationHandler = () => ({ status: 'fresh', alert: false });

describe('builtin workflow evaluators', () => {
    it('freshness / snapshot / backup: missing, stale, future and ok', () => {
        expect(
            evaluateFreshness({ subject: 'prices', observedAt: null, maxAgeHours: 24 }, T0)[
                'status'
            ],
        ).toBe('evidence-missing');
        expect(
            evaluateFreshness({ subject: 'prices', observedAt: at(-60 * 30), maxAgeHours: 24 }, T0)[
                'status'
            ],
        ).toBe('stale');
        expect(
            evaluateFreshness({ subject: 'prices', observedAt: at(60), maxAgeHours: 24 }, T0)[
                'status'
            ],
        ).toBe('future-dated');
        expect(
            evaluateFreshness({ subject: 'prices', observedAt: at(-60), maxAgeHours: 24 }, T0)[
                'alert'
            ],
        ).toBe(false);

        expect(
            evaluateSnapshot({ snapshotAt: at(-60), maxAgeHours: 24, checksumVerified: null }, T0)[
                'status'
            ],
        ).toBe('checksum-unverified');
        expect(
            evaluateSnapshot({ snapshotAt: at(-60), maxAgeHours: 24, checksumVerified: true }, T0)[
                'status'
            ],
        ).toBe('ok');
        expect(
            evaluateSnapshot({ snapshotAt: null, maxAgeHours: 24, checksumVerified: true }, T0)[
                'alert'
            ],
        ).toBe(true);

        expect(
            evaluateBackupVerification(
                { verifiedAt: at(-60), maxAgeHours: 24, status: 'verified' },
                T0,
            )['status'],
        ).toBe('verified');
        expect(
            evaluateBackupVerification(
                { verifiedAt: at(-60), maxAgeHours: 24, status: 'failed' },
                T0,
            )['status'],
        ).toBe('verification-failed');
        expect(
            evaluateBackupVerification({ verifiedAt: null, maxAgeHours: 24, status: null }, T0)[
                'status'
            ],
        ).toBe('evidence-missing');
    });

    it('failed-import / risk / report / reconciliation exceptions', () => {
        expect(
            evaluateFailedImport({ importId: 'imp-1', status: 'failed', failedRowCount: 3 }, T0)[
                'alert'
            ],
        ).toBe(true);
        expect(
            evaluateFailedImport(
                { importId: 'imp-1', status: 'mystery', failedRowCount: null },
                T0,
            )['status'],
        ).toBe('evidence-missing');
        expect(
            evaluateFailedImport({ importId: 'imp-1', status: 'succeeded', failedRowCount: 0 }, T0)[
                'alert'
            ],
        ).toBe(false);

        expect(
            evaluateRiskMonitor(
                {
                    subject: 'equity',
                    driftBps: 900,
                    maxDriftBps: 500,
                    leverageBps: null,
                    maxLeverageBps: null,
                },
                T0,
            )['status'],
        ).toBe('breach');
        expect(
            evaluateRiskMonitor(
                {
                    subject: 'equity',
                    driftBps: null,
                    maxDriftBps: 500,
                    leverageBps: null,
                    maxLeverageBps: null,
                },
                T0,
            )['status'],
        ).toBe('evidence-missing');
        expect(
            evaluateRiskMonitor(
                {
                    subject: 'equity',
                    driftBps: 100,
                    maxDriftBps: 500,
                    leverageBps: 1000,
                    maxLeverageBps: 3000,
                },
                T0,
            )['status'],
        ).toBe('ok');

        const report = evaluateReport(
            {
                periodLabel: '2026-12',
                sectionsPresent: ['wealth'],
                sectionsRequired: ['wealth', 'risk'],
            },
            T0,
        );
        expect(report['status']).toBe('incomplete');
        expect(report['missingSections']).toBe('risk');

        expect(
            evaluateReconciliationExceptions(
                {
                    exceptionCount: null,
                    maxExceptions: 0,
                    oldestExceptionAt: null,
                    maxAgeHours: null,
                },
                T0,
            )['status'],
        ).toBe('evidence-missing');
        expect(
            evaluateReconciliationExceptions(
                {
                    exceptionCount: 2,
                    maxExceptions: 0,
                    oldestExceptionAt: at(-60),
                    maxAgeHours: 24,
                },
                T0,
            )['status'],
        ).toBe('exceptions-open');
        expect(
            evaluateReconciliationExceptions(
                { exceptionCount: 0, maxExceptions: 0, oldestExceptionAt: null, maxAgeHours: 24 },
                T0,
            )['status'],
        ).toBe('ok');
        // Open exceptions with unknown age breach an age budget.
        expect(
            evaluateReconciliationExceptions(
                { exceptionCount: 1, maxExceptions: 5, oldestExceptionAt: null, maxAgeHours: 24 },
                T0,
            )['alert'],
        ).toBe(true);
    });

    it('builtin handlers: missing provider is attention, never a pass', async () => {
        const handlers = createBuiltinAutomationHandlers({});
        const outcome = await handlers['backup-verification']({
            jobId: 'j',
            runId: 'r',
            workflowKind: 'backup-verification',
            scheduledFor: T0,
            attempt: 1,
            input: {},
            asOf: T0,
        });
        expect(outcome['status']).toBe('evidence-missing');
        expect(outcome['alert']).toBe(true);
    });
});

describe('in-process dispatch and cancellation', () => {
    function deferredHandler(fail = false): {
        handler: AutomationHandler;
        release: () => void;
        calls: () => number;
    } {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let calls = 0;
        const handler: AutomationHandler = async () => {
            calls += 1;
            if (calls === 1) {
                await gate;
            }
            if (fail) {
                throw new Error('deferred synthetic failure');
            }
            return { status: 'attention', alert: true };
        };
        return { handler, release, calls: (): number => calls };
    }

    it('rejects overlapping ticks and manual dispatch before live orphan recovery', async () => {
        for (const trigger of ['manual', 'tick'] as const) {
            const slow = deferredHandler();
            const { automation } = harness({ freshness: slow.handler });
            const job = hourlyJob({ retry: { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 1000 } });
            automation.defineJob(job);
            const pending = trigger === 'manual'
                ? automation.runNow(job.jobId, { at: T0 })
                : automation.tick({ asOf: T0 });
            const handle = createAutomationRouteHandler(automation);
            const during = automation.auditLog();
            expect(slow.calls()).toBe(1);
            expect((await handle({
                method: 'POST', path: '/api/v1/automation/tick', body: { asOf: at(1) },
            })).status).toBe(409);
            await expect(automation.tick({ asOf: at(2) })).rejects.toMatchObject({ code: 'job-conflict' });
            await expect(automation.runNow(job.jobId, { at: at(2) })).rejects.toMatchObject({ code: 'job-conflict' });
            expect(automation.auditLog()).toEqual(during);
            expect(automation.listRuns()).toMatchObject([{ status: 'running' }]);
            slow.release();
            await pending;
            expect(slow.calls()).toBe(1);
            expect(automation.listRuns()).toMatchObject([
                { status: 'succeeded', attempts: [{ attempt: 1, status: 'succeeded' }] },
            ]);
            // An exceptional dispatch must release its own guard as well.
            await expect(automation.runNow('unknown')).rejects.toMatchObject({ code: 'unknown-job' });
            expect((await automation.runNow(job.jobId, { at: at(3) })).status).toBe('succeeded');
        }
    });

    it('keeps run and job cancellation terminal across late resolution, rejection and restart', async () => {
        for (const cancel of ['job', 'run'] as const) {
            for (const fail of [false, true]) {
                const slow = deferredHandler(fail);
                const store = createInMemoryDurableAutomationStore();
                const automation = createDurableAutomation({
                    store, handlers: { freshness: slow.handler }, now: () => T0,
                });
                const job = hourlyJob({ externalConsent: {
                    channel: 'email', consentedBy: 'synthetic', consentedAt: at(-60),
                } });
                automation.defineJob(job, { at: at(-30) });
                const pending = automation.runNow(job.jobId, { at: T0 });
                const runId = automation.listRuns()[0]?.runId as string;
                if (cancel === 'job') {
                    automation.cancelJob(job.jobId, { at: at(1) });
                } else {
                    automation.cancelRun(runId, 'operator cancelled', { at: at(1) });
                }
                const cancelled = automation.getRun(runId);
                expect(cancelled).toMatchObject({
                    status: 'cancelled', updatedAt: at(1),
                    attempts: [{ status: 'cancelled', finishedAt: at(1) }],
                });
                const audit = automation.auditLog();
                expect(audit.at(-1)?.action).toBe('run.cancelled');
                slow.release();
                expect(await pending).toEqual(cancelled);
                expect(automation.auditLog()).toEqual(audit);
                expect(automation.listNotifications()).toEqual([]);
                const restarted = createDurableAutomation({
                    store, handlers: { freshness: okHandler }, now: () => at(2),
                });
                expect(restarted.getRun(runId)).toEqual(cancelled);
                expect(restarted.listDeadLetter()).toEqual([]);
            }
        }
    });

    it('rechecks later jobs after a rolled-back edit and cancellation during a tick', async () => {
        const slow = deferredHandler();
        const { automation } = harness({ freshness: slow.handler });
        automation.defineJob(hourlyJob());
        automation.defineJob(hourlyJob({ jobId: 'later' }));
        const pending = automation.tick({ asOf: T0 });
        expect(() => automation.cancelRun('unknown', 'test rollback')).toThrow();
        automation.cancelJob('later', { at: at(1) });
        slow.release();
        await pending;
        expect(automation.listRuns('later')).toEqual([]);
        expect(slow.calls()).toBe(1);
    });

    it('rejects re-entrant dispatch from inside a handler and releases the guard', async () => {
        const holder: { automation?: DurableAutomation } = {};
        const reentrant: AutomationHandler = async (context) => {
            await expect(holder.automation?.tick({ asOf: at(1) })).rejects.toMatchObject({
                code: 'job-conflict',
            });
            await expect(
                holder.automation?.runNow(context.jobId, { at: at(1) }),
            ).rejects.toMatchObject({
                code: 'job-conflict',
            });
            return { status: 'fresh', alert: false };
        };
        const automation = harness({ freshness: reentrant }).automation;
        holder.automation = automation;
        automation.defineJob(hourlyJob());
        expect((await automation.runNow('data.freshness', { at: T0 })).status).toBe('succeeded');
        expect(automation.listRuns()).toHaveLength(1);
        expect((await automation.runNow('data.freshness', { at: at(2) })).status).toBe(
            'succeeded',
        );
    });

    it('keeps cancellation during a tick terminal and still runs later jobs', async () => {
        for (const fail of [false, true]) {
            const slow = deferredHandler(fail);
            const { automation } = harness({ freshness: slow.handler });
            const consent = {
                externalConsent: {
                    channel: 'email' as const,
                    consentedBy: 'synthetic',
                    consentedAt: at(-60),
                },
            };
            automation.defineJob(hourlyJob(consent));
            automation.defineJob(hourlyJob({ jobId: 'later' }));
            const pending = automation.tick({ asOf: T0 });
            const runId = automation.listRuns('data.freshness')[0]?.runId as string;
            automation.cancelRun(runId, 'operator cancelled during tick', { at: at(1) });
            const cancelled = automation.getRun(runId);
            slow.release();
            const result = await pending;
            expect(automation.getRun(runId)).toEqual(cancelled);
            expect(result.executedRunIds).toContain(runId);
            // The later job's handler call is not gated; a failing
            // handler queues its retry instead of resurrecting the first.
            expect(automation.listRuns('later')).toMatchObject([
                { status: fail ? 'queued' : 'succeeded' },
            ]);
            expect(automation.listNotifications()).toEqual([]);
            expect(
                automation
                    .auditLog()
                    .filter(
                        (entry) =>
                            entry.runId === runId &&
                            (entry.action === 'run.succeeded' ||
                                entry.action === 'run.retry-queued' ||
                                entry.action === 'run.dead-lettered'),
                    ),
            ).toEqual([]);
        }
    });

    it('pausing during a tick skips a due queued retry until resume', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const calls = new Map<string, number>();
        const handler: AutomationHandler = async (context) => {
            const count = (calls.get(context.jobId) ?? 0) + 1;
            calls.set(context.jobId, count);
            if (count === 1) {
                throw new Error('synthetic first-attempt failure');
            }
            if (context.jobId === 'first') {
                await gate;
            }
            return { status: 'fresh', alert: false };
        };
        const { automation } = harness({ freshness: handler });
        const future = { kind: 'interval' as const, everyMinutes: 60, anchorAt: at(600) };
        automation.defineJob(hourlyJob({ jobId: 'first', schedule: future }));
        automation.defineJob(hourlyJob({ jobId: 'second', schedule: future }));
        expect((await automation.runNow('first', { at: T0 })).status).toBe('queued');
        expect((await automation.runNow('second', { at: T0 })).status).toBe('queued');
        // Both retries are due at at(1) (60s base backoff).
        const pending = automation.tick({ asOf: at(2) });
        expect(calls.get('first')).toBe(2);
        automation.pauseJob('second', { at: at(2) });
        release();
        await pending;
        expect(calls.get('second')).toBe(1);
        expect(automation.listRuns('first')).toMatchObject([{ status: 'succeeded' }]);
        expect(automation.listRuns('second')).toMatchObject([{ status: 'queued' }]);
        automation.resumeJob('second', { at: at(3) });
        await automation.tick({ asOf: at(4) });
        expect(calls.get('second')).toBe(2);
        expect(automation.listRuns('second')).toMatchObject([{ status: 'succeeded' }]);
    });

    it('keeps a handler cancelling its own run terminal on return and on throw', async () => {
        for (const fail of [false, true]) {
            const holder: { automation?: DurableAutomation } = {};
            const selfCancelling: AutomationHandler = (context) => {
                holder.automation?.cancelRun(context.runId, 'handler cancelled itself', {
                    at: at(1),
                });
                if (fail) {
                    throw new Error('synthetic failure after self-cancellation');
                }
                return { status: 'attention', alert: true };
            };
            const automation = createDurableAutomation({
                store: createInMemoryDurableAutomationStore(),
                handlers: { freshness: selfCancelling },
                now: () => T0,
            });
            holder.automation = automation;
            automation.defineJob(
                hourlyJob({
                    externalConsent: {
                        channel: 'email',
                        consentedBy: 'synthetic',
                        consentedAt: at(-60),
                    },
                }),
                { at: at(-30) },
            );
            const run = await automation.runNow('data.freshness', { at: T0 });
            expect(run).toMatchObject({
                status: 'cancelled',
                cancelReason: 'handler cancelled itself',
                attempts: [{ status: 'cancelled', finishedAt: at(1) }],
            });
            expect(automation.listNotifications()).toEqual([]);
            expect(automation.listDeadLetter()).toEqual([]);
        }
    });

    it('holds the dispatch guard through notification delivery', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let markStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            markStarted = resolve;
        });
        let deliveries = 0;
        const automation = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: () => ({ status: 'attention', alert: true }) },
            now: () => T0,
            notificationAdapter: {
                deliver: async (): Promise<void> => {
                    deliveries += 1;
                    markStarted();
                    await gate;
                },
            },
        });
        automation.defineJob(
            hourlyJob({
                externalConsent: {
                    channel: 'email',
                    consentedBy: 'synthetic',
                    consentedAt: at(-60),
                },
            }),
            { at: at(-30) },
        );
        const pending = automation.runNow('data.freshness', { at: T0 });
        await started;
        const runId = automation.listRuns()[0]?.runId as string;
        expect(automation.getRun(runId)).toMatchObject({ status: 'succeeded' });
        await expect(automation.tick({ asOf: at(1) })).rejects.toMatchObject({
            code: 'job-conflict',
        });
        await expect(automation.runNow('data.freshness', { at: at(1) })).rejects.toMatchObject({
            code: 'job-conflict',
        });
        expect(() => automation.cancelRun(runId, 'too late', { at: at(1) })).toThrow(
            expect.objectContaining({ code: 'invalid-state' }) as Error,
        );
        release();
        expect((await pending).status).toBe('succeeded');
        expect(deliveries).toBe(1);
        expect(automation.listNotifications()).toMatchObject([{ status: 'delivered' }]);
        expect((await automation.runNow('data.freshness', { at: at(2) })).status).toBe(
            'succeeded',
        );
    });

    it('cancelling a queued retry preserves its failed attempt and blocks the tick', async () => {
        let calls = 0;
        const failing: AutomationHandler = () => {
            calls += 1;
            throw new Error('synthetic retryable failure');
        };
        const { automation } = harness({ freshness: failing });
        automation.defineJob(
            hourlyJob({
                schedule: { kind: 'interval', everyMinutes: 60, anchorAt: at(600) },
            }),
        );
        const queued = await automation.runNow('data.freshness', { at: T0 });
        expect(queued).toMatchObject({
            status: 'queued',
            attempts: [{ attempt: 1, status: 'failed' }],
        });
        const cancelled = automation.cancelRun(queued.runId, 'no longer needed', { at: at(1) });
        expect(cancelled).toMatchObject({
            status: 'cancelled',
            attempts: [{ attempt: 1, status: 'failed' }],
        });
        const result = await automation.tick({ asOf: at(120) });
        expect(result.executedRunIds).not.toContain(queued.runId);
        expect(calls).toBe(1);
        expect(automation.getRun(queued.runId)).toEqual(cancelled);
    });
});

describe('durable scheduler', () => {
    it('defines, ticks on schedule (IST daily), persists across restart', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-automation-'));
        const path = join(dir, 'automation.json');
        let nowIso = '2026-12-28T20:00:00.000Z'; // 01:30 IST next day
        const make = (): DurableAutomation =>
            createDurableAutomation({
                store: createJsonFileDurableAutomationStore(path),
                handlers: { 'backup-verification': okHandler },
                now: () => nowIso,
            });
        const automation = make();
        const job = automation.defineJob(
            {
                jobId: 'backup.verify-nightly',
                workflowKind: 'backup-verification',
                schedule: { kind: 'daily-at', timeOfDay: '02:30', utcOffsetMinutes: 330 },
                overlapPolicy: 'skip',
                misfirePolicy: 'run-once',
                retry: { maxAttempts: 2, baseDelayMs: 1000, maxDelayMs: 5000 },
            },
            { at: nowIso },
        );
        expect(job.nextRunAt).toBe('2026-12-28T21:00:00.000Z'); // 02:30 IST
        // Idempotent re-define; different definition conflicts.
        expect(automation.defineJob(job.definition, { at: nowIso }).definition.jobId).toBe(
            job.definition.jobId,
        );
        expect(() =>
            automation.defineJob({ ...job.definition, misfirePolicy: 'skip' }, { at: nowIso }),
        ).toThrow(/different definition/);

        nowIso = '2026-12-28T21:00:00.000Z';
        const tick = await automation.tick({ asOf: nowIso });
        expect(tick.executedRunIds).toHaveLength(1);
        expect(automation.listRuns()[0]?.status).toBe('succeeded');

        const restarted = make();
        expect(restarted.listJobs()).toHaveLength(1);
        expect(restarted.listRuns()).toHaveLength(1);
        expect(restarted.auditLog().length).toBeGreaterThan(0);
        // No double-fire for the same instant after restart.
        const tick2 = await restarted.tick({ asOf: nowIso });
        expect(tick2.executedRunIds).toEqual([]);
    });

    it('missed-run recovery: run-once collapses, skip records skipped-misfire', async () => {
        const { automation } = harness({ freshness: okHandler });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        const tick = await automation.tick({ asOf: at(210) }); // 3.5h late
        expect(tick.executedRunIds).toHaveLength(1);
        const run = automation.listRuns()[0];
        expect(run?.trigger).toBe('missed-recovery');
        expect(run?.scheduledFor).toBe(at(180));
        expect(run?.missedCount).toBe(4);

        const skipped = harness({ freshness: okHandler });
        skipped.automation.defineJob(hourlyJob({ misfirePolicy: 'skip' }), { at: at(-30) });
        const tick2 = await skipped.automation.tick({ asOf: at(210) });
        expect(tick2.executedRunIds).toEqual([]);
        expect(tick2.skippedRunIds).toHaveLength(1);
        expect(skipped.automation.listRuns()[0]?.status).toBe('skipped-misfire');
        // Next on-time instant fires normally.
        const tick3 = await skipped.automation.tick({ asOf: at(240) });
        expect(tick3.executedRunIds).toHaveLength(1);
    });

    it('retry with durable backoff, then success; dead-letter and requeue', async () => {
        let calls = 0;
        const flaky: AutomationHandler = () => {
            calls += 1;
            if (calls < 3) {
                throw new Error('provider down');
            }
            return { status: 'fresh', alert: false };
        };
        const { automation, setNow } = harness({ freshness: flaky });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        setNow(at(0));
        await automation.tick({ asOf: at(0) });
        let run = automation.listRuns()[0];
        expect(run?.status).toBe('queued');
        expect(run?.availableAt).toBe(new Date(Date.parse(at(0)) + 60_000).toISOString());
        // Tick before backoff expires: nothing executes.
        await automation.tick({ asOf: at(0) });
        expect(calls).toBe(1);
        setNow(at(1));
        await automation.tick({ asOf: at(1) });
        run = automation.listRuns()[0];
        expect(run?.attempts).toHaveLength(2);
        expect(run?.availableAt).toBe(new Date(Date.parse(at(1)) + 120_000).toISOString());
        setNow(at(3));
        await automation.tick({ asOf: at(3) });
        run = automation.listRuns()[0];
        expect(run?.status).toBe('succeeded');
        expect(run?.attempts.map((a) => a.status)).toEqual(['failed', 'failed', 'succeeded']);

        // Exhaustion -> dead-letter with local alert; requeue preserves history.
        const failing = harness({
            freshness: () => {
                throw new Error('always down');
            },
        });
        failing.automation.defineJob(
            hourlyJob({ retry: { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 1000 } }),
            { at: at(-30) },
        );
        failing.setNow(at(0));
        await failing.automation.tick({ asOf: at(0) });
        const dead = failing.automation.listDeadLetter();
        expect(dead).toHaveLength(1);
        expect(dead[0]?.failureAlert?.channel).toBe('local-record');
        const requeued = failing.automation.requeueRun(dead[0]?.runId as string, { at: at(5) });
        expect(requeued.status).toBe('queued');
        expect(requeued.requeueOf).toBe(dead[0]?.runId);
        expect(failing.automation.listRuns()).toHaveLength(2);
    });

    it('non-retryable failure dead-letters immediately', async () => {
        const { automation, setNow } = harness({
            freshness: () => {
                throw new NonRetryableAutomationError('bad input');
            },
        });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        setNow(at(0));
        await automation.tick({ asOf: at(0) });
        expect(automation.listRuns()[0]?.status).toBe('dead-letter');
        expect(automation.listRuns()[0]?.attempts).toHaveLength(1);
    });

    it('pause blocks firing, resume applies misfire policy; cancel is terminal', async () => {
        const { automation } = harness({ freshness: okHandler });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        automation.pauseJob('data.freshness', { at: at(-10) });
        const tick = await automation.tick({ asOf: at(120) });
        expect(tick.executedRunIds).toEqual([]);
        await expect(automation.runNow('data.freshness', { at: at(120) })).rejects.toThrow(
            /paused/,
        );
        automation.resumeJob('data.freshness', { at: at(120) });
        const tick2 = await automation.tick({ asOf: at(125) });
        expect(tick2.executedRunIds).toHaveLength(1);
        expect(automation.listRuns()[0]?.trigger).toBe('missed-recovery');
        expect(automation.listRuns()[0]?.missedCount).toBe(3);

        automation.cancelJob('data.freshness', { at: at(130) });
        expect(() => automation.resumeJob('data.freshness', { at: at(131) })).toThrow(/cancelled/);
        const tick3 = await automation.tick({ asOf: at(300) });
        expect(tick3.executedRunIds).toEqual([]);
    });

    it('overlap skip and fail while a retry is pending', async () => {
        for (const overlapPolicy of ['skip', 'fail'] as const) {
            const { automation, setNow } = harness({
                freshness: () => {
                    throw new Error('down');
                },
            });
            automation.defineJob(
                hourlyJob({
                    overlapPolicy,
                    retry: { maxAttempts: 5, baseDelayMs: 7_200_000, maxDelayMs: 7_200_000 },
                }),
                { at: at(-30) },
            );
            setNow(at(0));
            await automation.tick({ asOf: at(0) }); // fails, retry at +2h
            setNow(at(61));
            const tick = await automation.tick({ asOf: at(61) }); // next instant due
            expect(tick.skippedRunIds).toHaveLength(1);
            const overlapRun = automation.listRuns()[1];
            expect(overlapRun?.status).toBe(
                overlapPolicy === 'skip' ? 'skipped-overlap' : 'dead-letter',
            );
        }
    });

    it('cancelRun cancels queued runs; terminal runs refuse', async () => {
        const { automation, setNow } = harness({
            freshness: () => {
                throw new Error('down');
            },
        });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        setNow(at(0));
        await automation.tick({ asOf: at(0) });
        const run = automation.listRuns()[0];
        const cancelled = automation.cancelRun(run?.runId as string, 'owner cancelled', {
            at: at(1),
        });
        expect(cancelled.status).toBe('cancelled');
        expect(() => automation.cancelRun(run?.runId as string, 'again', { at: at(2) })).toThrow(
            /cannot be cancelled/,
        );
    });

    it('crash mid-handler: orphaned running run is recovered on restart', async () => {
        const store = createInMemoryDurableAutomationStore();
        let snapshot: DurableAutomationState | null = null;
        const crashing: AutomationHandler = () => {
            // Capture persisted state exactly as a crash would leave it:
            // run persisted as running, handler never returned.
            snapshot = store.load();
            throw new Error('simulated crash after capture');
        };
        const first = createDurableAutomation({
            store,
            handlers: { freshness: crashing },
            now: () => at(0),
        });
        first.defineJob(hourlyJob(), { at: at(-30) });
        await first.tick({ asOf: at(0) });
        expect(snapshot).not.toBeNull();
        const crashedState = snapshot as DurableAutomationState;
        expect(crashedState.runs[0]?.status).toBe('running');

        const restarted = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(crashedState),
            handlers: { freshness: okHandler },
            now: () => at(10),
        });
        const recovered = restarted.listRuns()[0];
        expect(recovered?.status).toBe('queued');
        expect(recovered?.attempts[0]?.status).toBe('recovered');
        expect(restarted.auditLog().some((e) => e.action === 'run.recovered')).toBe(true);
        const tick = await restarted.tick({ asOf: at(30) });
        expect(tick.executedRunIds).toHaveLength(1);
        expect(restarted.listRuns()[0]?.status).toBe('succeeded');
    });

    it('unknown handler refuses to fire; tampered store refused', async () => {
        const { automation } = harness({});
        automation.defineJob(hourlyJob({ workflowKind: 'report' }), { at: at(-30) });
        await expect(automation.tick({ asOf: at(0) })).rejects.toThrow(/No handler/);
        expect(automation.listRuns()).toEqual([]);

        const dir = mkdtempSync(join(tmpdir(), 'pfo-automation-tamper-'));
        const path = join(dir, 'automation.json');
        const store = createJsonFileDurableAutomationStore(path);
        const durable = createDurableAutomation({
            store,
            handlers: { freshness: okHandler },
            now: () => at(-30),
        });
        durable.defineJob(hourlyJob(), { at: at(-30) });
        writeFileSync(path, readFileSync(path, 'utf8').replace('freshness', 'report'), 'utf8');
        expect(() => createJsonFileDurableAutomationStore(path).load()).toThrow(/corrupt/);
    });

    it('attention outcomes raise local alerts; audit is append-only and ordered', async () => {
        const { automation, setNow } = harness({
            freshness: () => ({ status: 'stale', alert: true }),
        });
        automation.defineJob(hourlyJob(), { at: at(-30) });
        setNow(at(0));
        await automation.tick({ asOf: at(0) });
        const run = automation.listRuns()[0];
        expect(run?.status).toBe('succeeded');
        expect(run?.failureAlert?.channel).toBe('local-record');
        const audit = automation.auditLog();
        expect(audit.map((e) => e.seq)).toEqual(audit.map((_, i) => i + 1));
        expect(audit.some((e) => e.action === 'run.succeeded')).toBe(true);
        expect(automation.listNotifications()).toEqual([]);
    });
});

describe('external notifications require consent', () => {
    const failing: AutomationHandler = () => {
        throw new Error('down');
    };
    const oneShot = { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 1000 };

    it('external channel without consent is refused at definition', () => {
        const { automation } = harness({ freshness: failing });
        expect(() =>
            automation.defineJob({ ...hourlyJob(), notificationChannel: 'email' }, { at: at(-30) }),
        ).toThrow(/no consent/);
    });

    it('expired consent: no intent, refusal audited, local alert stands', async () => {
        const { automation, setNow } = harness({ freshness: failing });
        automation.defineJob(
            hourlyJob({
                retry: oneShot,
                externalConsent: {
                    channel: 'email',
                    consentedBy: 'owner',
                    consentedAt: at(-60 * 24),
                    expiresAt: at(-60),
                },
            }),
            { at: at(-30) },
        );
        setNow(at(0));
        await automation.tick({ asOf: at(0) });
        expect(automation.listNotifications()).toEqual([]);
        expect(
            automation.auditLog().some((e) => e.action === 'notification.external-refused'),
        ).toBe(true);
        expect(automation.listDeadLetter()[0]?.failureAlert?.channel).toBe('local-record');
    });

    it('active consent without adapter is blocked; with adapter delivers once', async () => {
        const consent = {
            channel: 'email',
            consentedBy: 'owner',
            consentedAt: at(-60),
        };
        const blocked = harness({ freshness: failing });
        blocked.automation.defineJob(hourlyJob({ retry: oneShot, externalConsent: consent }), {
            at: at(-30),
        });
        blocked.setNow(at(0));
        await blocked.automation.tick({ asOf: at(0) });
        expect(blocked.automation.listNotifications()[0]?.status).toBe(
            'blocked-no-delivery-adapter',
        );

        const delivered: string[] = [];
        const withAdapter = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: failing },
            now: () => at(0),
            notificationAdapter: {
                deliver: (intent) => {
                    delivered.push(`${intent.channel}:${intent.jobId}`);
                },
            },
        });
        withAdapter.defineJob(hourlyJob({ retry: oneShot, externalConsent: consent }), {
            at: at(-30),
        });
        await withAdapter.tick({ asOf: at(0) });
        expect(delivered).toEqual(['email:data.freshness']);
        expect(withAdapter.listNotifications()[0]?.status).toBe('delivered');
    });
});

describe('automation route handler', () => {
    it('jobs, tick, runs, pause, dead-letter, audit and errors', async () => {
        const { automation, setNow } = harness({ freshness: okHandler });
        const handle = createAutomationRouteHandler(automation);
        const created = await handle({
            method: 'POST',
            path: '/api/v1/automation/jobs',
            body: { definition: hourlyJob(), at: at(-30) },
        });
        expect(created.status).toBe(201);
        setNow(at(0));
        const tick = await handle({
            method: 'POST',
            path: '/api/v1/automation/tick',
            body: { asOf: at(0) },
        });
        expect(tick.status).toBe(200);
        const runs = await handle({ method: 'GET', path: '/api/v1/automation/runs' });
        expect((runs.body as { runs: unknown[] }).runs).toHaveLength(1);
        const runId = automation.listRuns()[0]?.runId as string;
        expect(
            (
                await handle({
                    method: 'GET',
                    path: `/api/v1/automation/runs/${encodeURIComponent(runId)}`,
                })
            ).status,
        ).toBe(200);
        expect(
            (
                await handle({
                    method: 'POST',
                    path: '/api/v1/automation/jobs/data.freshness/pause',
                    body: { at: at(1) },
                })
            ).status,
        ).toBe(200);
        expect(
            (await handle({ method: 'GET', path: '/api/v1/automation/dead-letter' })).status,
        ).toBe(200);
        expect((await handle({ method: 'GET', path: '/api/v1/automation/audit' })).status).toBe(
            200,
        );
        expect(
            (await handle({ method: 'POST', path: '/api/v1/automation/jobs/nope/pause', body: {} }))
                .status,
        ).toBe(404);
        expect(
            (
                await handle({
                    method: 'POST',
                    path: '/api/v1/automation/jobs',
                    body: { definition: { jobId: 'Bad Id' } },
                })
            ).status,
        ).toBe(400);
        expect((await handle({ method: 'GET', path: '/api/v1/other' })).status).toBe(404);
    });
});
